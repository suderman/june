// What June hears on her own initiative, such as a brief's report or news of a task she follows, is an ordinary input queued
// behind whatever she is doing. The commit that admits it also records where the user last spoke, as `surface` in its
// june.input data, so the view can alert that surface when she answers and the Telegram bridge knows to send it.
import { isClientSource, isJuneInputText, sourceName, type Surface } from "../shared/sources.ts";
import type { ConversationHandle, ConversationId, SubmissionId, Tx } from "@earendil-works/pi-durable";
import { within } from "./heartbeat.ts";
import { user } from "./user.ts";

export type WorkerHeadline = { title: string; signal: string; headline: string; agent?: string; session?: string; /** The clanker it was, by its folder. */ clanker?: string };

/**
 * What June reads of a worker's own headline (Jon, 2026-12-11): its clanker has already said it in her panel, in its own
 * balloon, so she reacts to it rather than relaying it (clankerNote).
 */
export function clankerSaid(report: WorkerHeadline, indent = ""): string {
	return `\n${indent}${report.agent ? `The ${report.agent} worker's` : "The worker's"} clanker already said this itself, in the panel beside you: «${report.headline}»`;
}

/** How June answers a clanker's line: in her own voice, to it as much as about it, adding only what it leaves out. */
export function clankerNote(): string {
	return `\n${user()} reads each clanker's line in its own balloon, so don't repeat it. React to the clanker and its news in your own voice (a line at the clanker itself is welcome: it is a clunky little robot, capable at its job), then add only what its line leaves out and what, if anything, needs ${user()}.`;
}

export type Notice = {
	readonly requestId: string;
	/** What June reads, starting with its tag, such as "[work] …". */
	readonly content: string;
	/** For the terminal: the june.input source and the short line it shows. */
	readonly source: string;
	readonly label: string;
	/** Worker-authored news for a task state change; absent on legacy notices. */
	readonly follow?: WorkerHeadline;
	/** The same worker reports, batched by the existing general watch. */
	readonly watch?: WorkerHeadline[];
};

/** How far back to look for the user's latest message before falling back to the terminal. */
const SCAN_LIMIT = 2000;
const PAGE = 200;

/**
 * Where a notice admitted now should alert: `tgm` or `app` (the phone app, through ntfy) when the user's latest own
 * message came from there, otherwise `gui`, the terminal surface. Reads in `tx`, so call it before the commit's first table write.
 */
export async function surfaceFor(tx: Tx, conversationId: ConversationId): Promise<Surface> {
	return (await lastOwn(tx, conversationId)).surface;
}

/** The surface of the user's latest own message, and when they sent it (0 when none is found). */
async function lastOwn(tx: Tx, conversationId: ConversationId): Promise<{ surface: Surface; at: number }> {
	let cursor: Parameters<Tx["scanEntries"]>[2];
	for (let seen = 0; seen < SCAN_LIMIT; ) {
		const page = await tx.scanEntries({ conversationId, order: "descending" }, PAGE, cursor);
		for (const entry of page.items) {
			const from = sourceOf(entry);
			if (from !== undefined) return { surface: from === "tgm" || from === "app" ? from : "gui", at: Number(entry.model?.[0]?.timestamp ?? 0) };
		}
		seen += page.items.length;
		if (page.next === undefined || page.items.length === 0) break;
		cursor = page.next;
	}
	return { surface: "gui", at: 0 };
}

/**
 * The night hold: outside `window` (the user's waking hours), unless they wrote within `awakeMinutes`, a notice is
 * admitted without a surface, so June's answer shows in the conversation but alerts nothing, and she is told it is
 * night. Set per conversation by the daemon; without one, notices alert at any hour.
 */
export type NightHold = { window: { start: string; end: string }; awakeMinutes: number; now?: () => Date };
const holds = new Map<string, NightHold>();

export function holdNights(conversationId: ConversationId, hold: NightHold): () => void {
	holds.set(String(conversationId), hold);
	return () => {
		if (holds.get(String(conversationId)) === hold) holds.delete(String(conversationId));
	};
}

/** Whether a notice admitted now would be held for the morning. */
export function heldNow(conversationId: ConversationId, spoke: number): boolean {
	const hold = holds.get(String(conversationId));
	if (hold === undefined) return false;
	const now = hold.now?.() ?? new Date();
	return !within(now, hold.window) && now.getTime() - spoke >= hold.awakeMinutes * 60_000;
}

/** Whether the night hold is on for this conversation, so news may reach June at any hour. */
export function holdsNights(conversationId: ConversationId): boolean {
	return holds.has(String(conversationId));
}

const NIGHT = () =>
	`It is night and ${user()} is asleep: what you write now shows in the conversation in the morning without alerting them. Do what can be done for them now, keep your promises current, and leave anything for them to your first check in the morning; answering QUIET is fine.`;

/** The client a user's own message came from, or undefined for anything else. */
function sourceOf(entry: { kind: string; data?: unknown; model?: readonly any[] }): string | undefined {
	if (entry.kind === "june.input") {
		const source = sourceName(String((entry.data as { source?: unknown } | undefined)?.source ?? ""));
		return isClientSource(source) ? source : undefined;
	}
	if (entry.kind !== "pi.user") return undefined;
	// Before the bridge, Telegram messages were untagged pi.user entries.
	const content = entry.model?.[0]?.content;
	const text = typeof content === "string" ? content : Array.isArray(content) ? content.flatMap((b: any) => (b?.type === "text" ? [b.text] : [])).join(" ") : "";
	if (isJuneInputText(text)) return undefined;
	const tag = /^\[(\w+)\]/.exec(text)?.[1];
	return tag !== undefined && isClientSource(sourceName(tag)) ? sourceName(tag) : "tgm";
}

/**
 * Admit a notice inside the caller's commit, routed to the surface the user last used. Call it before the commit's first
 * table write. Its request id makes a rerun admit it once.
 */
export async function admitNotice(tx: Tx, conversation: Pick<ConversationHandle, "admit">, conversationId: ConversationId, notice: Notice): Promise<SubmissionId> {
	const { surface, at } = await lastOwn(tx, conversationId);
	const held = heldNow(conversationId, at);
	return conversation.admit(tx, {
		type: "input",
		requestId: notice.requestId,
		content: held ? `${notice.content}\n\n${NIGHT()}` : notice.content,
		whenBusy: "followUp",
		entry: { kind: "june.input", data: { source: notice.source, text: notice.label, ...(held ? { held: true } : { surface }), ...(notice.follow ? { follow: notice.follow } : {}), ...(notice.watch ? { watch: notice.watch } : {}) } },
	});
}
