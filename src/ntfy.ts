// June's replies reach the phone through ntfy when the app is not open: a reply meant for the phone (its view item
// alerts `app`, as one answering a phone message or a notice routed there does) is posted to the user's ntfy topic,
// once, unless the June app has the conversation open, where it already shows. A tap opens the app on it. The watcher
// reads the same folded view clients do; a receipt of the newest entry it has seen keeps a restart from sending again.
//
// A phone whose app makes June's notifications itself, with her prepared answers as buttons (answers.ts), is told only the
// reply's id (push.ts) and asks for the rest; the topic gets the reply only when no phone asked.
import { readFileSync } from "node:fs";
import { writeAtomic } from "./harness/files.ts";
import { orgToMarkdown } from "./org.ts";
import type { Reply } from "./protocol.ts";
import type { Logger } from "./runtime.ts";
import { speechEligible } from "./speech.ts";
import { applyChanges, type ViewItem } from "./transcript.ts";

/** What a tap on the notification opens: June's app, on the conversation (its ConversationActivity takes june://). */
export const OPEN_APP = "june://conversation";
const LIMIT = 400;

/** Order key matching speech.ts: entry number, with worker headlines (12#w0) directly after their notice. */
function itemOrder(id: string): number {
	const match = /^(\d+)(?:#w(\d+))?$/.exec(id);
	return match ? Number(match[1]) + (match[2] ? (Number(match[2]) + 1) / 1000 : 0) : NaN;
}

/** A finished reply meant for the phone, with words or an error to say. */
export function pushable(item: ViewItem): item is Extract<ViewItem, { kind: "assistant" }> {
	return item.kind === "assistant" && !item.streaming && item.alert === "app" && (item.text.trim() !== "" || item.error !== undefined);
}

/** Whether an item should be spoken while the phone app is closed: June's balloons and clanker reports ("reply"), or patter ("patter"). */
export function speakable(item: ViewItem): "reply" | "patter" | undefined {
	if (item.kind === "worker") return item.surface === "app" && item.text.trim() !== "" ? "reply" : undefined;
	if (item.kind === "patter") return item.surface === "app" && item.text.trim() !== "" ? "patter" : undefined;
	if (item.kind === "assistant" && speechEligible(item) && item.text.trim() !== "" && (item.alert === "app" || item.surface === "app")) return "reply";
	return undefined;
}

/** A reply's words for a notification: her Org as plain text, links as their labels, cut short. */
export function notificationText(item: Extract<ViewItem, { kind: "assistant" }>): string {
	const words = orgToMarkdown(item.text.trim())
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/\*\*|~~|`/g, "")
		.replace(/(^|[\s(])\*([^*\s](?:[^*]*[^*\s])?)\*(?=[\s.,;:!?)]|$)/g, "$1$2")
		.replace(/^#+\s*/gm, "")
		.trim();
	const said = words || `⚠ ${item.error ?? ""}`;
	return said.length > LIMIT ? `${said.slice(0, LIMIT - 1)}…` : said;
}

export function createNtfy(options: {
	url: string;
	/** Where the receipt of the newest entry seen is kept. */
	state: string;
	/** Whether the June app has the conversation open on a phone, where the reply already shows. */
	viewing: () => boolean;
	/**
	 * Tells the phones that show June's replies as notifications of their own (push.ts) of reply ITEM; true when there is
	 * one. The reply goes to the ntfy topic only if none has asked for it within `noticeMs`.
	 */
	notice?: (item: string) => boolean;
	noticeMs?: number;
	/** Told the id of each reply or clanker report to speak while the phone app is closed (push.ts). */
	posted?: (item: string) => void;
	/** Told the id of each patter item routed to the phone, spoken only when patter is enabled on the phone (push.ts). */
	patter?: (item: string) => void;
	observed?: (ok: boolean) => void;
	log: Logger;
	post?: (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number }>;
}): {
	onView(reply: Reply): void;
	/** A phone asks for reply ID to notify of: the reply, or undefined when it is gone or already went to ntfy. */
	take(id: string): Extract<ViewItem, { kind: "assistant" }> | undefined;
	stop(): void;
} {
	const post = options.post ?? ((url, init) => fetch(url, init));
	let seen: number | undefined;
	try {
		seen = Number(JSON.parse(readFileSync(options.state, "utf8")).seen) || undefined;
	} catch {}
	let items: ViewItem[] = [];
	/** Replies a phone was told of and has not asked for, and those one has. */
	const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; send: () => void }>();
	const taken = new Set<string>();
	const save = () => writeAtomic(options.state, `${JSON.stringify({ seen })}\n`);
	const send = (item: Extract<ViewItem, { kind: "assistant" }>) =>
		post(options.url, { method: "POST", body: notificationText(item), headers: { Title: "June", Click: OPEN_APP, Tags: "speech_balloon" } }).then(
			(r) => {
				options.observed?.(r.ok);
				if (r.ok) options.log.info("ntfy_sent", { item: item.id });
				else options.log.warn("ntfy_refused", { item: item.id, status: r.status });
			},
			(error: Error) => {
				options.observed?.(false);
				options.log.warn("ntfy_failed", { item: item.id, error: error.message });
			},
		);
	return {
		onView(reply) {
			if (reply.type !== "view") return;
			items = "reset" in reply ? reply.items : applyChanges(items, reply.changes);
			const numbered = items.map((item) => ({ item, order: itemOrder(item.id) })).filter((entry) => Number.isFinite(entry.order));
			// A first start sends nothing it finds, as the Telegram bridge does.
			if (seen === undefined) {
				seen = Math.max(0, ...numbered.map((entry) => entry.order));
				return save();
			}
			for (const { item, order } of numbered) {
				if (order <= seen) continue;
				// A streaming reply is not past yet: it is looked at again when it finishes.
				if (item.kind === "assistant" && item.streaming) break;
				seen = order;
				if (options.viewing()) continue;
				if (pushable(item)) {
					if (options.notice?.(item.id)) {
						const late = () => { pending.delete(item.id); void send(item); };
						pending.set(item.id, { timer: setTimeout(late, options.noticeMs ?? 20_000), send: late });
					} else void send(item);
				}
				const voice = speakable(item);
				if (voice === "reply") options.posted?.(item.id);
				else if (voice === "patter") options.patter?.(item.id);
			}
			save();
		},
		take(id) {
			const waiting = pending.get(id);
			if (waiting) { clearTimeout(waiting.timer); pending.delete(id); taken.add(id); }
			const item = items.find((i) => i.id === id);
			return taken.has(id) && item && pushable(item) ? item : undefined;
		},
		stop() {
			// Nothing is lost to a restart: what no phone took goes to ntfy now.
			for (const { timer, send } of [...pending.values()]) { clearTimeout(timer); send(); }
		},
	};
}
