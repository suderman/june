// Folds a Pi Durable conversation view into the display items every client renders. The daemon runs it, one fold per
// connection, over `Conversation.watch()` and a `ConversationTranscript`; clients only render. It is a pure function of
// the view, so a reconnect, a reset, and a live update all show the same thing.
import { isNoticeSource, isPrivateSource, matchLegacyNotice, sourceName, surfaceName, type Surface } from "../shared/sources.ts";
import type { Sky } from "./situation.ts";
import type { TaskbarState } from "./taskbar.ts";
import type { ConversationView, LiveState } from "@earendil-works/pi-durable";
import { plain } from "./plain.ts";
import { replyParts, type ReplyPart } from "./artifact.ts";
import { shownFiles } from "./shown.ts";
import { cutSlides, type Slide } from "./slides.ts";
import { type Written, writtenLabel, writtenOf } from "./written.ts";

/** A heartbeat's whole answer when nothing is worth raising; the view shows nothing for it. */
export const QUIET = "QUIET";
export const isQuiet = (text: string) => /^\s*QUIET\.?\s*$/i.test(text);

export type { Surface } from "../shared/sources.ts";

/** An absent expression restores a legacy panel's original, deterministic stand-in. */
export type ArtTake = { take: number; previous?: number; expression?: string; pose?: string; side?: "left" | "right"; selectedAt?: number };
export type ArtContext = { said: string; earlier: { said: string; replied: string }[] };

/** An answer the user can give with one tap (answers.ts): `text` is sent as it is, `label` names it on a small button. */
export type Offer = { label: string; text: string };

export type ViewItem =
	/** `private` marks June's own check, shown only in detail. */
	/** `files` are those the message brought to June's inbox, with where they were saved. */
	/** `at`, on a user or assistant item, is when its message was written, in epoch milliseconds, when the log has it. */
	/** `written`, on a user item a client sent with its clock, is when the user wrote it and when June received it; `ref` is the client's request id. */
	/** `writtenLabel` is the display stamp for a late or uncertain written time. */
	| { kind: "user"; id: string; source: string; text: string; imageCount?: number; files?: { name: string; size: number; path: string; mimeType?: string }[]; private?: true; at?: number; written?: Written; writtenLabel?: string; captureLabel?: string; ref?: string }
	/**
	 * `text` is what June wrote, in Org; the terminal and Telegram convert it to Markdown themselves. `thinking` holds one flattened line per thinking block, or in detail the full text. `answers` is
	 * the source of the input the reply follows, empty when that input is before the transcript. `alert` names the client
	 * kind that should interrupt the user, on a finished reply only. `slides` are the pictures her words bring up (slides.ts).
	 */
	| { kind: "assistant"; id: string; text: string; slides?: Slide[]; parts?: ReplyPart[]; streaming: boolean; answers: string; alert?: Surface; surface?: Surface; error?: string; thinking?: string; private?: true; expression?: string; pose?: string; side?: "left" | "right"; expressionAt?: number; artVersion?: string; take?: number; takes?: ArtTake[]; artRequests?: string[]; artContext?: ArtContext; at?: number }
	/** `error` is the first line of a failed call's output; `output`, in detail only, is all of what the call kept. */
	| { kind: "tool"; id: string; name: string; summary: string; status: "running" | "done" | "error"; error?: string; output?: string; private?: true }
	/** What June showed with her show tool, after the call: each file's name, size and type, served at `<id>/file/<n>`. */
	| { kind: "shown"; id: string; files: { name: string; size: number; mimeType: string; language?: string }[]; private?: true }
	/**
	 * A worker's own report (Jon, 2026-11-05 and 2026-12-11): the one-line headline a dispatched worker left when its task
	 * reached LOOK, DONE or HOLD, carried by a follow or watch notice. It shows even though the notice is June's private
	 * check, so the comic can bring the worker's clanker in to say it; `text` is the headline, exactly as the worker wrote
	 * it. `harness` names the agent from the task's Herdr link (empty when none), `clanker` the one it was, by its folder, `signal` the task's state.
	 */
	| { kind: "worker"; id: string; text: string; harness: string; clanker?: string; session?: string; title: string; signal: string; surface?: Surface; at?: number }
	| { kind: "note"; id: string; text: string }
	| { kind: "patter"; id: string; text: string; surface?: Surface };

export type ViewState = {
	running: boolean;
	/**
	 * The run is one of June's private checks (a heartbeat, watch, work report, or follow-up), which adds nothing to a
	 * panel until she sends a message, so clients leave the settled panel as it is. Absent otherwise.
	 */
	looking?: true;
	/** Briefs running in June's working context in the background. */
	background: number;
	queued: number;
	model: string;
	notice?: string;
	compacting: boolean;
	/** The face June shows for her newest reply that has one (see expression.ts), "idle" when none in the view has. */
	expression: string;
	/** Answers prepared for her newest reply, `for`, when it asks something (answers.ts), until the user says anything. */
	offers?: { for: string; answers: Offer[] };
	/** Where home is and the weather now, from Home Assistant (see situation.ts); added by the daemon, not the fold. */
	sky?: Sky;
	/** How many dispatched tasks June is following and that are still going; added by the daemon, not the fold. */
	following?: number;
	/** Those tasks by title, with each follow's last signal (see listFollowing); present while any is. */
	follows?: { id: string; title: string; signal: string }[];
	/**
	 * What June is doing, the first that holds: thinking (a run is busy or compacting), working (briefs in the
	 * background), watching (following tasks). Absent when none does. Clients add their own offline and voice states
	 * (see "Activities" in docs/interfaces.org). Added by the daemon, not the fold.
	 */
	activity?: "thinking" | "working" | "watching";
	/**
	 * Revisions of the agenda and agents boards (see board.ts), once a client has asked for one; a client that shows a
	 * board asks again when its revision changes. Added by the daemon, not the fold.
	 */
	boards?: { agenda?: string; agents?: string };
	/**
	 * The revision of the user's hidden entry ranges (see Hidden in timeline.ts). When it moves the daemon sends a reset
	 * without the newly hidden items, and a client drops what it cached from before. Added by the daemon, not the fold.
	 */
	hidden?: string;
	/** Synced upper-taskbar items across all clients (src/taskbar.ts). */
	taskbar?: TaskbarState;
};

export type Change = { op: "put"; item: ViewItem; after: string | null } | { op: "drop"; id: string };

/** Apply a display-only choice. Navigation reuses saved takes; new takes keep their creation provenance. */
export function applyArt(reply: Extract<ViewItem, { kind: "assistant" }>, data: Partial<ArtTake> & { revision?: string; requestId?: string; context?: ArtContext }, id: string): void {
	delete reply.expression;
	if (typeof data.expression === "string") reply.expression = data.expression;
	delete reply.pose;
	delete reply.side;
	delete reply.expressionAt;
	if (typeof data.pose === "string") reply.pose = data.pose;
	if (data.side === "left" || data.side === "right") reply.side = data.side;
	if (typeof data.selectedAt === "number" && Number.isFinite(data.selectedAt)) reply.expressionAt = data.selectedAt;
	reply.artVersion = data.revision ?? id;
	if (data.context) reply.artContext = data.context;
	if (Number.isInteger(data.take)) {
		const take: ArtTake = { take: data.take!, expression: data.expression, ...(data.pose ? { pose: data.pose } : {}), ...(data.side ? { side: data.side } : {}), ...(data.selectedAt !== undefined ? { selectedAt: data.selectedAt } : {}), ...(data.previous !== undefined ? { previous: data.previous } : {}) };
		if (!reply.takes?.some((t) => t.take === take.take)) reply.takes = [...(reply.takes ?? []), take];
		reply.take = take.take;
	}
	if (data.requestId) reply.artRequests = [...(reply.artRequests ?? []), data.requestId];
}

/** One value of the view as a client sees it: the transcript the client holds, then the conversation's documents. */
export type Folded = { items: ViewItem[]; state: ViewState; earlier: boolean };

/** `detail` is the complete view: full thinking, tool output, and June's private checks, marked private. */
export type FoldOptions = { readonly detail?: boolean };

type Entry = { readonly id: unknown; readonly kind: string; readonly data?: any; readonly model?: readonly any[] };
type Block = { type: string; text?: string; thinking?: string; name?: string; arguments?: unknown; id?: string };

/**
 * Fold the entries a client holds and the view's documents into items. Inside one of June's private checks (a heartbeat,
 * a watch or work report, a followed task) only her final words show, and only when they are a message rather than the
 * quiet answer. Explicitly shown files are public too; her tools, thinking, and streaming reply stay out, unless
 * `detail` asks for them, marked private.
 */
export function fold(entries: readonly Entry[], docs: Readonly<Record<string, unknown>>, earlier = false, options: FoldOptions = {}): Folded {
	const detail = options.detail === true;
	const items: ViewItem[] = [];
	const tools = new Map<string, Extract<ViewItem, { kind: "tool" }>>();
	const background = new Set<string>();
	let hidden = false;
	let offers: ViewState["offers"];
	/** The source of the input being answered, and where a notice was routed. */
	let answering = "";
	let surface: Surface | undefined;
	const mark = (shown: boolean) => (shown ? {} : { private: true as const });
	const text = (raw: string) => plain(raw);
	const alert = (): Surface | undefined => (answering === "gui" || answering === "app" ? answering : isNoticeSource(answering) ? surface : undefined);
	/**
	 * An assistant item. A finished one that ends its turn alerts; one in the middle of a tool round does not, nor does a
	 * private one. In a check, only real words are a message to the user; the rest is private.
	 */
	const assistant = (id: string, content: readonly Block[], options: { streaming?: boolean; error?: string; final?: boolean; shown?: boolean; at?: number } = {}) => {
		const { streaming = false, error, final = true, at } = options;
		const { text: words, slides } = cutSlides(content.filter((b) => b.type === "text" && b.text).map((b) => b.text!).join("\n\n"), streaming);
		const blocks = content.filter((b) => b.type === "thinking" && b.thinking?.trim());
		const thinking = detail ? blocks.map((b) => b.thinking!.trim()).join("\n\n") : blocks.map((b) => flatten(b.thinking!)).join("\n");
		const shown = options.shown ?? (!hidden || (words.trim() !== "" && !isQuiet(words)));
		if (!shown && !detail) return;
		if (words === "" && thinking === "" && !error && !streaming) return;
		const routed = shown && !streaming && (words.trim() !== "" || error !== undefined) ? alert() : undefined;
		const notify = final ? routed : undefined;
		const intermediate = !final ? routed : undefined;
		const parts = replyParts(words);
		items.push({
			kind: "assistant",
			id,
			text: text(words),
			...(slides.length > 0 ? { slides } : {}),
			...(parts.some((p) => p.artifact) ? { parts } : {}),
			streaming,
			answers: answering,
			...(notify ? { alert: notify } : {}),
			...(intermediate ? { surface: intermediate } : {}),
			...(error ? { error } : {}),
			...(thinking ? { thinking } : {}),
			...mark(shown),
			...(at !== undefined ? { at } : {}),
		});
	};

	for (const entry of entries) {
		const id = String(entry.id);
		const message = entry.model?.[0];
		const at = typeof message?.timestamp === "number" ? { at: message.timestamp as number } : {};
		switch (entry.kind) {
			case "june.input": {
				const source = sourceName(String(entry.data?.source ?? "?"));
				hidden = isPrivateSource(source);
				answering = source;
				surface = surfaceName(entry.data?.surface);
				const said = hidden ? textOf(message?.content) || (entry.data?.text ?? "") : (entry.data?.text ?? "");
				const written = writtenOf(entry.data?.written);
				const label = writtenLabel(written);
				const ref = typeof entry.data?.ref === "string" ? { ref: entry.data.ref as string } : {};
				// A TODO the user captured (the phone's widget, the desk's field), and where the desk said it was made.
				const captured = entry.data?.capture === true
					? { captureLabel: typeof entry.data.where === "string" && entry.data.where ? `TODO capture · ${entry.data.where as string}` : "TODO capture" }
					: {};
				if (!hidden || detail) items.push({
					kind: "user", id, source, text: said,
					...(entry.data?.imageCount ? { imageCount: entry.data.imageCount } : {}),
					...(Array.isArray(entry.data?.files) && entry.data.files.length ? { files: entry.data.files } : {}),
					...mark(!hidden), ...at, ...(written ? { written } : {}), ...(label ? { writtenLabel: label } : {}), ...captured, ...ref,
				});
				// The workers' own headlines on a follow or watch notice, each as itself, after the notice.
				const reports = [entry.data?.follow, ...(Array.isArray(entry.data?.watch) ? entry.data.watch : [])];
				reports.forEach((report, i) => {
					const worker = workerItem(report, `${id}#w${i}`, at, surface);
					if (worker) items.push(worker);
				});
				break;
			}
			case "june.patter": {
				const routed = alert();
				items.push({ kind: "patter", id, text: entry.data?.text ?? "", ...(routed ? { surface: routed } : {}) });
				break;
			}
			case "june.expression": {
				// The face picked for a reply, after it settled; it rides on the reply's item.
				const reply = items.findLast((item) => item.kind === "assistant" && item.id === String(entry.data?.for));
				if (reply?.kind === "assistant" && (typeof entry.data?.expression === "string" || Number.isInteger(entry.data?.take))) applyArt(reply, entry.data, id);
				break;
			}
			case "june.offers": {
				const newest = items.findLast((item) => (item.kind === "assistant" || item.kind === "user") && !item.private);
				const answers = Array.isArray(entry.data?.offers) ? entry.data.offers.filter((o: any) => typeof o?.text === "string" && typeof o.label === "string") : [];
				if (newest?.kind === "assistant" && newest.id === String(entry.data?.for) && answers.length > 0) offers = { for: newest.id, answers };
				break;
			}
			case "june.work":
				if (entry.data?.state === "started") background.add(String(entry.data.id));
				else background.delete(String(entry.data?.id));
				break;
			case "pi.user": {
				const words = textOf(message?.content);
				const tag = /^\[(\w+)\]/.exec(words)?.[1] ?? "";
				// /stop, from either surface, writes this boundary so queued messages can be placed.
				if (words.startsWith("[/stop]")) {
					hidden = false;
					items.push({ kind: "note", id, text: "stopped" });
					break;
				}
				hidden = isPrivateSource(tag);
				surface = undefined;
				if (hidden) {
					answering = tag;
					if (detail) items.push({ kind: "user", id, source: tag, text: words, private: true });
					break;
				}
				// Untagged user entries came from Telegram before the bridge, and so did notices relayed there.
				const own = matchLegacyNotice(words);
				answering = own ? own[1]! : "tgm";
				items.push({ kind: "user", id, source: answering, text: own ? clip(words.slice(own[0].length), 80) : words, ...at });
				break;
			}
			case "pi.assistant": {
				const content: readonly Block[] = message?.content ?? [];
				const error = message?.stopReason === "error" || message?.stopReason === "aborted" ? String(message.errorMessage ?? message.stopReason) : undefined;
				if (hidden && !detail) {
					assistant(id, content.filter((b) => b.type === "text"), { final: message?.stopReason !== "toolUse", ...at });
					break;
				}
				assistant(id, content, { ...(error ? { error } : {}), final: message?.stopReason !== "toolUse", ...at });
				for (const b of content) {
					if (b.type !== "toolCall" || !b.id) continue;
					// Prefixed, so a provider's call id never collides with an entry's; a repeated one also takes the entry's.
					const item: Extract<ViewItem, { kind: "tool" }> = { kind: "tool", id: tools.has(b.id) ? `call:${id}:${b.id}` : `call:${b.id}`, name: b.name ?? "tool", summary: summarize(b.arguments), status: "running", ...mark(!hidden) };
					tools.set(b.id, item);
					items.push(item);
				}
				break;
			}
			case "pi.tool-result": {
				const output = textOf(message?.content);
				if (!hidden || detail) {
					const callId = String(message?.toolCallId ?? id);
					const status = message?.isError ? ("error" as const) : ("done" as const);
					const error = message?.isError ? output.split("\n")[0] : undefined;
					const done = { status, ...(error ? { error } : {}), ...(detail ? { output } : {}) };
					const known = tools.get(callId);
					if (known !== undefined) Object.assign(known, done);
					// The call itself is before the transcript the client holds.
					else items.push({ kind: "tool", id: `call:${callId}`, name: message?.toolName ?? "tool", summary: "", ...done, ...mark(!hidden) });
				}
				// Show explicitly sends a file to the user, even when called while answering a private work report.
				const shown = message?.toolName === "show" && !message?.isError ? shownFiles(output) : [];
				if (shown.length > 0) items.push({ kind: "shown", id, files: shown.map((f) => ({ name: f.name, size: f.size, mimeType: f.mimeType, ...(f.language ? { language: f.language } : {}) })) });
				break;
			}
			case "pi.reset":
				items.push({ kind: "note", id, text: "new context" });
				break;
			case "pi.compaction":
				items.push({ kind: "note", id, text: "earlier conversation compacted" });
				break;
		}
	}

	const live = (docs["pi.live"] ?? {}) as LiveState;
	const running = live.run !== undefined;
	if (!hidden || detail) {
		const message = live.generation?.message as { content?: Block[] } | undefined;
		// A check's reply is private until it is committed and shows whether it is a message.
		if (message !== undefined) assistant("live", message.content ?? [], { streaming: true, shown: !hidden });
		for (const slot of live.tools ?? []) {
			const known = tools.get(slot.callId);
			if (detail && known !== undefined && slot.status !== "done" && slot.output !== undefined) known.output = slot.output;
			if (slot.status === "done" || known !== undefined) continue;
			items.push({ kind: "tool", id: `call:${slot.callId}`, name: slot.name, summary: "", status: "running", ...(detail && slot.output !== undefined ? { output: slot.output } : {}), ...mark(!hidden) });
		}
		// A run that ended without an answer says why, unless the user stopped it or started afresh.
		const failure = live.runFailure;
		if (!running && failure !== undefined && !["aborted", "reset", "nothing_to_answer"].includes(failure.reason)) {
			const last = items.at(-1);
			// In a check, a failure is never a message to the user.
			if (!(last?.kind === "assistant" && last.error))
				assistant(`failure:${String(failure.taskId)}`, [], { error: [failure.reason.replace(/_/g, " "), failure.detail].filter(Boolean).join(": "), shown: !hidden });
		}
	}
	// A call without a result once its run has ended was cut off.
	if (!running)
		for (const tool of tools.values())
			if (tool.status === "running") Object.assign(tool, { status: "error", error: "interrupted" });

	const agent = docs["pi.agent"] as { model?: { modelId?: string }; thinkingLevel?: string } | undefined;
	const retry = live.generation?.retry;
	// Retaking an older panel must not put its face on live June instead of the newest reply's.
	const face = items.findLast((item): item is Extract<ViewItem, { kind: "assistant" }> => item.kind === "assistant" && !item.private && !!item.expression);
	const state: ViewState = {
		running,
		// The newest input is the run's: queued ones are not placed yet, and a steer from the user ends the check.
		...(running && hidden ? { looking: true as const } : {}),
		background: background.size,
		queued: ((docs["pi.inbox"] as { items?: unknown[] } | undefined)?.items ?? []).length,
		model: agent?.model?.modelId ? `${agent.model.modelId}${agent.thinkingLevel ? `:${agent.thinkingLevel}` : ""}` : "",
		compacting: (live.compactions?.length ?? 0) > 0,
		expression: face?.expression ?? "idle",
		...(offers && items.findLast((item) => (item.kind === "assistant" || item.kind === "user") && !item.private)?.id === offers.for ? { offers } : {}),
		...(retry ? { notice: `retrying: ${retry.error}` } : live.compactionFailure ? { notice: `compaction failed: ${live.compactionFailure.error}` } : {}),
	};
	return { items, state, earlier };
}

/** The items of a view the daemon holds through a `ConversationTranscript`: its entries, in order, and whether more precede them. */
export function foldView(view: Omit<ConversationView, "entries" | "before"> & { readonly items: readonly { kind: string; entry?: unknown }[] }, options: FoldOptions = {}): Folded {
	const entries = view.items.flatMap((item) => (item.kind === "entry" ? [item.entry as Entry] : []));
	return fold(entries, view.docs, view.items[0]?.kind === "earlier", options);
}

/**
 * The changes that turn `before` into `after`: a drop for each item gone, then a put for each item that is new, changed,
 * or now follows a different item, in order. Applied in order with `applyChanges`, they give `after` exactly.
 */
export function diff(before: readonly ViewItem[], after: readonly ViewItem[], sent: Map<string, string>): Change[] {
	const changes: Change[] = [];
	const ids = new Set(after.map((item) => item.id));
	const previous = new Map<string, string | null>();
	before.forEach((item, i) => previous.set(item.id, i === 0 ? null : before[i - 1]!.id));
	for (const item of before) if (!ids.has(item.id)) {
		changes.push({ op: "drop", id: item.id });
		sent.delete(item.id);
	}
	after.forEach((item, i) => {
		const placed = i === 0 ? null : after[i - 1]!.id;
		const json = JSON.stringify(item);
		if (sent.get(item.id) === json && previous.get(item.id) === placed) return;
		sent.set(item.id, json);
		changes.push({ op: "put", item, after: placed });
	});
	return changes;
}

/** A client's side of `diff`: apply drops and puts to the items it holds. */
export function applyChanges(items: ViewItem[], changes: readonly Change[]): ViewItem[] {
	let next = items;
	for (const change of changes) {
		next = next.filter((item) => item.id !== (change.op === "drop" ? change.id : change.item.id));
		if (change.op === "put") {
			const at = change.after === null ? 0 : next.findIndex((item) => item.id === change.after) + 1;
			next.splice(at === 0 && change.after !== null ? next.length : at, 0, change.item);
		}
	}
	return next;
}

/** One line per thinking block, with Markdown emphasis removed, so a reasoning summary reads "Finding project heading". */
function flatten(thinking: string): string {
	return thinking.replace(/\*\*|__/g, "").replace(/\s+/g, " ").trim();
}

/** A worker item from a notice's headline: none without the headline's words. */
function workerItem(report: unknown, id: string, at: { at?: number }, surface?: Surface): Extract<ViewItem, { kind: "worker" }> | undefined {
	if (typeof report !== "object" || report === null) return undefined;
	const r = report as Record<string, unknown>;
	const text = typeof r.headline === "string" ? r.headline.trim() : "";
	if (text === "") return undefined;
	return {
		kind: "worker", id, text, harness: typeof r.agent === "string" ? r.agent : "",
		...(typeof r.clanker === "string" && r.clanker ? { clanker: r.clanker } : {}),
		...(typeof r.session === "string" && r.session ? { session: r.session } : {}),
		title: typeof r.title === "string" ? r.title : "", signal: typeof r.signal === "string" ? r.signal : "",
		...(surface ? { surface } : {}), ...at,
	};
}

export function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((block) => (block.type === "text" ? block.text : block.type === "image" ? "[image]" : "")).join("");
}

export function summarize(args: unknown): string {
	if (args === null || typeof args !== "object") return "";
	const values = Object.entries(args as Record<string, unknown>)
		.filter(([, v]) => typeof v === "string" || typeof v === "number")
		.map(([k, v]) => `${k}=${String(v).replace(/\s+/g, " ").slice(0, 60)}`);
	return values.join(" ");
}

export function clip(text: string, max: number): string {
	const flat = text.replace(/\s+/g, " ").trim();
	return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
