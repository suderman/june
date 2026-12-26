import { randomUUID } from "node:crypto";
import { orgToMarkdown } from "./org.ts";
import type { Reply, Request } from "./protocol.ts";
import type { ViewItem } from "./transcript.ts";

export function spoken(text: string): string {
	// Decline the whole message if it looks sensitive, before stripping any delimiters.
	if (text.length > 32000) return "";
	const visible = text.replace(/\[\[[^\]\n]+\]\[([^\]\n]+)\]\]/g, "$1").replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, "$1");
	if (/password|passphrase|secret|credential|bearer|authorization|private.key|api[ _-]?key|token|\b(?:pin|otp|passcode|access key|auth code|verification code|access code|recovery code)\b|\b\d{6,}\b|[a-z0-9_+-]{24,}|(?:sk-|gh[pousr]_|AKIA)[\w-]+/i.test(visible) || /(?:^|\s)(?=\S*\d)(?=\S*[A-Z])(?=\S*[a-z])(?=\S*[^\w\s.])\S{8,}/.test(visible)) return "";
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

function eligible(item: ViewItem): item is Extract<ViewItem, { kind: "assistant" | "patter" }> {
	return item.kind === "patter" || (item.kind === "assistant" && !item.streaming && !item.private && !item.error && !/^\s*QUIET\.?\s*$/i.test(item.text));
}

// One explicit listener across all mirrors. A new choice revokes the previous one.
// Only a committed put above the snapshot watermark can trigger automatic playback.
export function speechHub(render: (text: string, signal: AbortSignal) => Promise<unknown>) {
	let owner: { release(): void; offline(): void; device?: string; auto: boolean } | undefined;
	let last = 0;
	return {
		offline: () => owner?.offline(),
		listening: (device: string) => owner?.auto && owner.device === device,
		session(send: (reply: Reply) => void, device?: string) {
			const items = new Map<string, string>();
			const queue: { text: string; until: number }[] = [];
			let high = 0;
			let generation = "";
			let ticket = "";
			let abort: AbortController | undefined;
			let timer: NodeJS.Timeout | undefined;
			const listener = { device, auto: false, release, offline() { if (ticket) failed(); } };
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
			function failed() {
				flush();
				send({ type: "speech", generation, state: "unavailable" });
			}
			async function next() {
				if (ticket) return;
				while (queue.length && queue[0]!.until < Date.now()) queue.shift();
				const job = queue.shift();
				if (!job) {
					send({ type: "speech", generation, state: "idle" });
					return;
				}
				const id = ticket = randomUUID();
				send({ type: "speech", generation, state: "loading" });
				try {
					abort = new AbortController();
					const pcm = await render(job.text, abort.signal);
					if (ticket !== id) return;
					abort = undefined;
					if (typeof pcm !== "string" || !pcm || pcm.length > 1920000 || Date.now() > job.until) return failed();
					timer = setTimeout(failed, 36000);
					send({ type: "speech", generation, state: "audio", ticket, pcm });
				} catch {
					if (ticket === id) failed();
				}
			}
			function enqueue(text: string) {
				let words = spoken(text);
				if (!words) return false;
				const until = Date.now() + 90000;
				while (words && queue.length < 12) {
					const end = words.length <= 240 ? words.length : words.lastIndexOf(" ", 240);
					if (end <= 0) { words = words.slice(240); continue; }
					queue.push({ text: words.slice(0, end), until });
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
				if (!eligible(item)) { items.delete(item.id); return; }
				items.set(item.id, item.text);
				if (items.size > 3000) items.delete(items.keys().next().value!);
				if (fresh && listener.auto) {
					last = n;
					enqueue(item.text);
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
				control(req: Extract<Request, { op: "speech" }>) {
					const { requestId, mode } = req;
					if (mode === "ended") {
						if (ticket && req.ticket === ticket) {
							clearTimeout(timer);
							ticket = "";
							void next();
						}
					} else {
						flush();
						if (owner === listener) owner = undefined;
						generation = requestId;
						listener.auto = mode === "auto";
						if (listener.auto || (mode === "manual" && req.item)) {
							owner?.release();
							owner = listener;
						}
					}
					send({ type: "speech", requestId, generation, state: "ack" });
					if ((mode === "manual" || mode === "auto") && req.item && !enqueue(items.get(req.item) ?? "")) failed();
				},
				close() { generation = ""; release(); },
			};
		},
	};
}
