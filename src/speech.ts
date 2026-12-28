import { randomUUID } from "node:crypto";
import { orgToMarkdown } from "./org.ts";
import type { Reply, Request } from "./protocol.ts";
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

/** How long queued words wait while nothing is heard, in ms. */
const EXPIRY = 90_000;

// One explicit listener across all mirrors. A new choice revokes the previous one.
// Only a committed put above the snapshot watermark can trigger automatic playback.
// SAY respells what a voice would misread (glossary.ts), whichever voice it is.
export function speechHub(render: (text: string, signal: AbortSignal) => Promise<unknown>, say = (words: string) => words) {
	let owner: { release(): void; offline(): void; away(on: boolean): void; device?: string; app: boolean; auto: boolean } | undefined;
	let last = 0;
	return {
		offline: () => owner?.offline(),
		listening: (device: string) => owner?.auto && owner.device === device,
		session(send: (reply: Reply) => void, device?: string) {
			const items = new Map<string, string>();
			const queue: { item: string; text: string; until: number }[] = [];
			let high = 0;
			let generation = "";
			let filtered = true;
			let local = false;
			let patter = true;
			let resume = false;
			let ticket = "";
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
				send({ type: "speech", generation, state: "loading", item: job.item });
				if (local) {
					// The listener speaks these words itself. It has as long as it would to play finished audio.
					timer = setTimeout(failed, 36000);
					send({ type: "speech", generation, state: "text", ticket, pausable: true, text: job.text });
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
			function enqueue(item: string, text: string, filter: boolean) {
				let words = say(spoken(text, filter));
				if (!words) return false;
				const until = Date.now() + EXPIRY;
				// Reserve a place for fresh replies even behind a truncated long answer.
				if (queue.length === 12) queue.pop();
				while (words && queue.length < 12) {
					const end = words.length <= 240 ? words.length : words.lastIndexOf(" ", 240);
					if (end <= 0) { words = words.slice(240); continue; }
					queue.push({ item, text: words.slice(0, end), until });
					words = words.slice(end).trimStart();
				}
				void next();
				return true;
			}
			function remember(item: ViewItem, live: boolean) {
				const n = Number(item.id);
				if (!Number.isSafeInteger(n)) return;
				const fresh = live && n > high && n > last;
				high = Math.max(high, n);
				if (!speechEligible(item)) { items.delete(item.id); return; }
				items.set(item.id, item.text);
				if (items.size > 3000) items.delete(items.keys().next().value!);
				if (fresh && listener.auto && (patter || item.kind !== "patter")) {
					last = n;
					enqueue(item.id, item.text, filtered);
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
					if (mode === "pause" || mode === "resume") {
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
					} else {
						flush();
						resume = false;
						if (owner === listener) owner = undefined;
						generation = requestId;
						const automatic = !req.arrived && (mode === "auto" || mode === "all");
						if (automatic && req.restore && app && owner?.app && owner.device === device) owner.away(true);
						if (automatic && req.restore && owner) {
							release();
							send({ type: "speech", requestId, generation: requestId, state: "ack" });
							return;
						}
						listener.auto = automatic;
						filtered = mode !== "all";
						local = req.local === true;
						patter = req.patter !== false;
						if (listener.auto || (mode === "manual" && req.item && !req.arrived)) {
							owner?.release();
							owner = listener;
						}
					}
					send({ type: "speech", requestId, generation, state: "ack" });
					// Explicit Play authorizes just this eligible item. Never replay an item on restore or completion.
					if (!req.restore && (mode === "manual" || mode === "auto" || mode === "all") && req.item &&
						!enqueue(req.item, items.get(req.item) ?? "", req.arrived === true && filtered)) {
						// Nothing in an arrived reply that may be read aloud is no failure.
						if (req.arrived) send({ type: "speech", generation, state: "idle" });
						else failed();
					}
				},
				away,
				close() { generation = ""; release(); },
			};
		},
	};
}
