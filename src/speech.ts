import { randomUUID } from "node:crypto";
import { orgToMarkdown } from "./org.ts";
import type { Reply, Request } from "./protocol.ts";
import type { Logger } from "./runtime.ts";
import type { ViewItem } from "./transcript.ts";

function sensitive(visible: string): boolean {
	const normalized = visible.normalize("NFKC").replace(/\p{Cf}/gu, "");
	// Check the entire reply before splitting it. Labels may follow the value or be on another line.
	const words = normalized.replace(/[\p{P}\p{S}\s]+/gu, " ");
	if (/\b(?:door|gate|keypad|one ?time|log ?in|entry|security|sign ?in|unlock|confirmation|two ?factor|backup|authenticator|access|verification|recovery|auth) ?(?:codes?|combinations?)\b/i.test(words)) return true;
	if (/\b(?:codes?|combinations?|combos?|keypad|pass ?codes?|pin|otp)\b/i.test(words) && /\p{Nd}/u.test(words)) return true;
	// Access instructions often omit the label entirely ("0429 opens the gate").
	if (/\b(?:doors?|gates?|locks?|unlock|entry|access|safe|garage|intercom)\b/i.test(words) && /\p{Nd}{3,}/u.test(words)) return true;
	// Suppress six digits, or four or more grouped digits in any partition, including Unicode dashes.
	const groups = visible.normalize("NFKC").replace(/[\p{P}\p{S}\p{Cf}\s]+/gu, " ");
	for (const [number] of groups.matchAll(/\p{Nd}+(?: \p{Nd}+)*/gu)) {
		const digits = [...number.replaceAll(" ", "")].length;
		if (digits >= 6 || (digits >= 4 && number.includes(" "))) return true;
	}
	if (/password|passphrase|secret|credential|bearer|authorization|private.key|api[ _-]?key|token|\b(?:pin|otp|passcode|access key|auth code|verification code|access code|recovery code)\b|\b\d{6,}\b|[a-z0-9_+-]{24,}|(?:sk-|gh[pousr]_|AKIA)[\w-]+/i.test(normalized) || /(?:^|\s)(?=\S*\d)(?=\S*[A-Z])(?=\S*[a-z])(?=\S*[^\w\s.])\S{8,}/.test(normalized)) return true;
	return false;
}

export function spoken(text: string, filtered = true): string {
	if (text.length > 32000) return "";
	const visible = text.replace(/\[\[[^\]\n]+\]\[([^\]\n]+)\]\]/g, "$1").replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, "$1");
	if (filtered && sensitive(visible)) return "";
	return orgToMarkdown(visible)
		.replace(/^[ \t]*```[^\n]*\n[\s\S]*?(?:^[ \t]*```.*$|(?![\s\S]))/gm, " There's code on screen. ")
		.replace(/(?:^[ \t]*\|.*(?:\n|$))+/gm, " There's a table on screen. ")
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/\[\[([^\]]+)\](?:\[([^\]]+)\])?\]/g, (_, _url, label) => label || "a link")
		.replace(/(?:https?:\/\/|file:|herdr:|id:|notmuch:)\S+/gi, "a link")
		.replace(/(?:~?\/|\b[\w.-]+\/)[^\s`]+/g, "the file on screen")
		.replace(/`([^`\n]+)`/g, (_, body) => body === "the file on screen" ? body : /[\s();{}]/.test(body) ? "the code on screen" : body)
		.replace(/^\s*(?:#+|[-+*>]|\d+[.)])\s+/gm, "")
		.replace(/[*~`_=]/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2")
		.replace(/\s+/g, " ").replace(/ +([.,!?])/g, "$1").trim();
}

export function speechEligible(item: ViewItem): item is Extract<ViewItem, { kind: "assistant" | "patter" }> {
	return item.kind === "patter" || (item.kind === "assistant" && !item.streaming && !item.private && !item.error && !/^\s*QUIET\.?\s*$/i.test(item.text));
}

/** How many parts wait to be said: of June's replies, and of an agent's that is read on request, which is read whole. */
const WAITING = 12, READING = 140;

/** Where the first part of WORDS ends: at its last whole sentence that fits, or its last whole word, or 0 without either. */
function partEnd(words: string): number {
	if (words.length <= 240) return words.length;
	const fits = words.slice(0, 241), end = [...fits.matchAll(/[.!?]["”)]?(?= )/g)].at(-1);
	return end ? end.index + end[0].length : fits.lastIndexOf(" ");
}

/** How long queued words wait while nothing is heard, in ms. */
const EXPIRY = 90_000;

// One explicit listener across all mirrors. A new choice revokes the previous one.
// Only a committed put above the snapshot watermark can trigger automatic playback.
// SAY respells what a voice would misread (glossary.ts), whichever voice it is.
// VOICES gives the recordings another speaker's words are said with (src/cast.ts), on a listener that can: a clanker's
// report as it comes in or on Play, the user's own words only on Play. June never says either in her own voice.
export function speechHub(render: (text: string, signal: AbortSignal) => Promise<unknown>, say = (words: string) => words, voices: (item: ViewItem) => string[] | undefined = () => undefined, log?: Pick<Logger, "info">) {
	let owner: { release(): void; offline(): void; away(on: boolean): void; device?: string; app: boolean; auto: boolean } | undefined;
	let last = 0;
	return {
		offline: () => owner?.offline(),
		listening: (device: string) => owner?.auto && owner.device === device,
		session(send: (reply: Reply) => void, device?: string) {
			const items = new Map<string, { text: string; parts?: string[]; from?: ViewItem }>();
			/** Radio June's lines, which are said only when asked for and give way to June's own. */
			const radio = new Map<string, { text: string; parts?: undefined; from?: ViewItem }>();
			/** An agent's reply, sent with the request to read it. */
			let read: { item: string; text: string; from: ViewItem } | undefined;
			const queue: { item: string; text: string; shown?: string; voices?: string[]; until: number }[] = [];
			let high = 0;
			let generation = "";
			let filtered = true;
			let local = false;
			let cast = false;
			// It asks for each line itself (`own`), and for several at once (`lines`).
			let own = false;
			let lines = false;
			let patter = true;
			let resume = false;
			let ticket = "";
			/** The item TICKET is for. */
			let saying = "";
			let abort: AbortController | undefined;
			let timer: NodeJS.Timeout | undefined;
			const listener = { device, app: false, auto: false, release, away, offline() { if (ticket && !local) failed(); } };
			function flush() {
				abort?.abort();
				abort = undefined;
				clearTimeout(timer);
				queue.length = 0;
				ticket = "";
			}
			function release() {
				flush();
				if (owner === listener) owner = undefined;
				if (generation) send({ type: "speech", generation, state: "quiet" });
				generation = "";
				listener.auto = false;
			}
			/** The listener's screen closed: what is queued is finished, and others may listen meanwhile. Back again, it listens as before. */
			function away(on: boolean) {
				if (on) {
					if (owner !== listener) return;
					owner = undefined;
					resume = listener.auto;
					listener.auto = false;
				} else if (resume) {
					resume = false;
					if (owner) return release();
					owner = listener;
					listener.auto = true;
				}
			}
			function failed() {
				if (!listener.auto && owner === listener) owner = undefined;
				flush();
				send({ type: "speech", generation, state: "unavailable" });
			}
			/** What a listener that asked for lines hears about a part beside its words. */
			function ahead(job: (typeof queue)[number]) {
				const after = queue[0];
				return {
					...(job.shown !== undefined ? { shown: job.shown } : {}), ...(after?.item === job.item ? { more: true } : {}),
					...(after ? { next: { text: after.text, ...(after.voices ? { voices: after.voices } : {}) } } : {}),
				};
			}
			async function next() {
				if (ticket) return;
				while (queue.length && queue[0]!.until <= Date.now()) queue.shift();
				const job = queue.shift();
				if (!job) {
					if (!listener.auto && owner === listener) owner = undefined;
					send({ type: "speech", generation, state: "idle" });
					return;
				}
				const id = ticket = randomUUID();
				saying = job.item;
				send({ type: "speech", generation, state: "loading", item: job.item });
				if (local) {
					// The listener speaks these words itself. It has as long as it would to play finished audio.
					timer = setTimeout(failed, 36000);
					send({ type: "speech", generation, state: "text", ticket, pausable: true, text: job.text, ...(job.voices ? { voices: job.voices } : {}), ...(lines ? ahead(job) : {}) });
					return;
				}
				abort = new AbortController();
				const expire = () => {
					if (ticket !== id) return;
					clearTimeout(timer);
					abort?.abort();
					abort = undefined;
					ticket = "";
					void next();
				};
				timer = setTimeout(expire, Math.max(0, job.until - Date.now()));
				try {
					const pcm = await render(job.text, abort.signal);
					if (ticket !== id) return;
					clearTimeout(timer);
					abort = undefined;
					if (Date.now() >= job.until) return expire();
					if (typeof pcm !== "string" || !pcm || pcm.length > 1920000) return failed();
					timer = setTimeout(failed, 36000);
					send({ type: "speech", generation, state: "audio", ticket, pausable: true, pcm });
				} catch {
					if (Date.now() >= job.until) expire();
					else if (ticket === id) failed();
				}
			}
			/** A line of several, up to its last whole sentence that fits: its parts are captions too. */
			function line(item: string, filter: boolean) {
				const [, id = item, part] = /^(.+)#(\d+)$/.exec(item) ?? [];
				const { text = "", parts, from } = items.get(items.has(item) ? item : id) ?? radio.get(item) ?? {};
				const as = from && voices(from);
				// The filter reads the whole reply, whichever part is asked for.
				let words = spoken(text, filter) && spoken(items.has(item) || radio.has(item) ? parts?.[0] ?? text : parts?.[Number(part)] ?? "", false);
				if (!words || (from && !(cast && as?.length))) return false;
				while (words && queue.length < 40) {
					const end = partEnd(words);
					if (end <= 0) { words = words.slice(240); continue; }
					const shown = words.slice(0, end), text = say(shown);
					queue.push({ item, text, ...(text !== shown ? { shown } : {}), ...(as ? { voices: as } : {}), until: Date.now() + EXPIRY });
					words = words.slice(end).trimStart();
				}
				return true;
			}
			/** What is said of ITEM and in whose voices, or none when nothing of it may be, or nobody can. */
			function heard(item: string, filter: boolean) {
				const { text = "", from } = (read?.item === item ? read : items.get(item)) ?? {};
				const as = from && voices(from), words = say(spoken(text, filter));
				return !words || (from && !(cast && as?.length)) ? undefined : { words, as };
			}
			function enqueue(item: string, filter: boolean) {
				const found = heard(item, filter);
				if (!found) return false;
				const { as } = found;
				let { words } = found;
				const until = Date.now() + EXPIRY;
				const reading = read?.item === item, most = reading ? READING : WAITING;
				// What is read on request leaves June's own replies their places behind it.
				let waiting = queue.filter((job) => (job.item === read?.item) === reading).length;
				// Reserve a place for fresh replies even behind a truncated long answer.
				if (waiting === most) { queue.pop(); waiting--; }
				while (words && waiting < most) {
					const end = reading ? partEnd(words) : words.length <= 240 ? words.length : words.lastIndexOf(" ", 240);
					if (end <= 0) { words = words.slice(240); continue; }
					queue.push({ item, text: words.slice(0, end), ...(as ? { voices: as } : {}), until });
					waiting++;
					words = words.slice(end).trimStart();
				}
				void next();
				return true;
			}
			function remember(item: ViewItem, live: boolean) {
				// A notice's clankers follow it, each in its turn (`12#w0`, src/transcript.ts).
				const id = /^(\d+)(?:#w(\d+))?$/.exec(item.id);
				const n = id ? Number(id[1]) + (id[2] ? (Number(id[2]) + 1) / 1000 : 0) : NaN;
				if (!(n <= Number.MAX_SAFE_INTEGER)) return;
				const fresh = live && n > high && n > last;
				high = Math.max(high, n);
				const june = speechEligible(item);
				if (!june && item.kind !== "worker" && voices(item) === undefined) { items.delete(item.id); return; }
				// A reply in several parts, as the living comic shows them (desktop/stage-history.mjs beatsOf).
				const parts = item.kind === "assistant" ? item.parts?.filter((p) => p.text.trim() !== "").map((p) => p.artifact ? `\`\`\`\n${p.text}\n\`\`\`` : p.text) : undefined;
				items.set(item.id, { text: (item as { text: string }).text, ...(parts ? { parts } : {}), ...(june ? {} : { from: item }) });
				if (items.size > 3000) items.delete(items.keys().next().value!);
				if (fresh && listener.auto && !own && (patter || item.kind !== "patter") && item.kind !== "user") {
					last = n;
					if (radio.has(saying) && (ticket || queue.length > 0) && heard(item.id, filtered)) {
						flush();
						send({ type: "speech", generation, state: "idle" });
					}
					enqueue(item.id, filtered);
				}
			}
			return {
				listening: () => listener.auto,
				observe(reply: Reply) {
					if (reply.type === "day") {
						const liveHigh = high;
						for (const item of reply.items) remember(item, false);
						high = liveHigh;
					}
					if (reply.type === "radio") for (const item of [...reply.items, ...(reply.next ?? [])]) {
						radio.set(item.id, { text: item.text, ...(item.kind === "worker" ? { from: item } : {}) });
						if (radio.size > 600) radio.delete(radio.keys().next().value!);
					}
					if (reply.type !== "view") return;
					if ("reset" in reply) {
						if (ticket) {
							flush();
							send({ type: "speech", generation, state: "idle" });
						}
						items.clear();
						for (const item of reply.items) remember(item, false);
					} else for (const change of reply.changes) {
						if (change.op === "put") remember(change.item, true);
						else items.delete(change.id);
					}
				},
				/** APP: from a screen of the phone's app. Its newest screen listens, and the one before finishes what it says. */
				control(req: Extract<Request, { op: "speech" }>, app = false) {
					const { requestId, mode } = req;
					listener.app = app;
					if (mode === "own") own = req.own === true;
					else if (mode === "pause" || mode === "resume") {
						// Keep the same section and queue, but bound an abandoned pause.
						if (ticket && req.ticket === ticket) {
							clearTimeout(timer);
							timer = setTimeout(failed, mode === "pause" ? 303000 : 36000);
						}
					} else if (mode === "ended") {
						if (ticket && req.ticket === ticket) {
							clearTimeout(timer);
							ticket = "";
							// Heard to its end: what waits behind it has its time afresh, so a long answer is read whole and
							// a reply after it is not dropped. Only a voice that is stuck lets the queue expire.
							for (const job of queue) job.until = Date.now() + EXPIRY;
							void next();
						}
					} else if (ticket && !radio.has(saying) && req.items?.length && req.items.every((id) => radio.has(id))) {
						// June is saying something of her own, begun as this was asked: the radio waits for it. The listener let go
						// of her voice as it asked, so what she was saying is said to it again, from its beginning.
						const item = saying;
						flush();
						generation = requestId;
						local = req.local === true;
						cast = local && req.cast === true;
						lines = false;
						send({ type: "speech", requestId, generation, state: "ack", said: [] });
						if (!enqueue(item.replace(/#\d+$/, ""), filtered)) send({ type: "speech", generation, state: "idle" });
						return;
					} else {
						flush();
						resume = false;
						if (owner === listener) owner = undefined;
						generation = requestId;
						own = req.own === true;
						const automatic = (own || app || !req.arrived) && (mode === "auto" || mode === "all");
						if (automatic && req.restore && app && owner?.app && owner.device === device) owner.away(true);
						listener.auto = automatic;
						filtered = mode !== "all";
						local = req.local === true;
						cast = local && req.cast === true;
						patter = req.patter !== false;
						read = req.item && typeof req.read?.text === "string" ? {
							item: req.item, text: req.read.text,
							from: { kind: "worker", id: req.item, text: "", harness: String(req.read.harness ?? ""), ...(req.read.clanker ? { clanker: String(req.read.clanker) } : {}), title: "", signal: "" },
						} : undefined;
						lines = local && req.items !== undefined && (own || !req.arrived);
						let replaced: string | undefined;
						// The radio has one listener of its own (src/radio.ts), so its lines take June's voice from no other screen.
						const programme = lines && req.items!.length > 0 && req.items!.every((id) => radio.has(id));
						if (listener.auto || (mode === "manual" && (req.item || lines) && !req.arrived && !programme)) {
							if (owner && owner !== listener) replaced = owner.device ?? "local";
							owner?.release();
							owner = listener;
						}
						log?.info("speech_control", {
							device: device ?? "local",
							mode,
							restore: req.restore === true,
							arrived: req.arrived === true,
							app,
							auto: listener.auto,
							...(req.item ? { item: req.item } : {}),
							...(req.items ? { items: req.items.length } : {}),
							...(replaced ? { replaced } : {}),
						});
					}
					if (lines && req.items && !req.restore && (mode === "manual" || mode === "auto" || mode === "all")) {
						const said = req.items.slice(0, 40).filter((item) => line(item, req.arrived === true && filtered));
						send({ type: "speech", requestId, generation, state: "ack", said });
						void next();
						return;
					}
					send({ type: "speech", requestId, generation, state: "ack" });
					// Explicit Play authorizes just this eligible item. Never replay an item on restore or completion.
					const batch = req.items ? req.items.slice(0, 40) : req.item ? [req.item] : [];
					if (!req.restore && (mode === "manual" || mode === "auto" || mode === "all") && batch.length > 0) {
						let queued = false;
						for (const id of batch) if (enqueue(id, req.arrived === true && filtered)) queued = true;
						// Nothing in an arrived reply that may be read aloud is no failure.
						if (!queued) {
							if (req.arrived) send({ type: "speech", generation, state: "idle" });
							else failed();
						}
					}
				},
				away,
				close() { generation = ""; release(); },
			};
		},
	};
}
