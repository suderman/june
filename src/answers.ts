// One-tap answers: when June's reply asks the user something, a short model call prepares up to three whole answers they
// might give (Jon, 2026-12-28, from Muse). A display-only `june.offers` entry names the reply, as its face does
// (expression.ts), so no model context or memory review ever sees them; the folded view carries the newest reply's as
// `state.offers` until the user says something. The clients stack them over the compose bar and the phone puts them on
// its notification; one tap sends the words as the user's own. Typing anything else is never harder for them being there.
import type { Context as ModelContext, Message, Models } from "@earendil-works/pi-ai";
import { BACKGROUND_CONTEXT as BG } from "@earendil-works/chord/context";
import type { Conversation } from "@earendil-works/pi-durable";
import type { ModelChoice } from "./config.ts";
import { type Exchange, exchangesBefore, saidBefore } from "./expression.ts";
import type { Reply } from "./protocol.ts";
import type { Logger } from "./runtime.ts";
import { brief } from "../desktop/flags.mjs";
import { applyChanges, type Offer, type ViewItem, type ViewState } from "./transcript.ts";
import { user } from "./user.ts";

export const OFFERS = "june.offers";
/** At most this many answers, each at most TEXT_MAX long, under a label a watch's button can hold. */
export const MOST = 3;
export const TEXT_MAX = 200;
export const LABEL_MAX = 24;
/** The earlier exchanges the pass reads, for what is being talked about and how the user writes. */
const EARLIER = 5;

type Assistant = Extract<ViewItem, { kind: "assistant" }>;

/** Whether TEXT, a reply in Org, asks anything: a question mark ending a word, outside code, links and blocks. */
export function asks(text: string): boolean {
	const words = text
		.replace(/^[ \t]*#\+begin_(\w+)[\s\S]*?^[ \t]*#\+end_\1.*$/gim, "")
		.replace(/\[\[[^\]]*\](?:\[([^\]]*)\])?\]/g, "$1")
		.replace(/(^|[\s(])([=~])\S(?:[^\n]*?\S)?\2(?=[\s.,;:!?)]|$)/g, "$1")
		.replace(/https?:\/\/\S+/g, "");
	return /[\p{L}\p{N}"'”’)*_/][?？](?=["'”’)*_/]*(\s|$))/u.test(words);
}

export function offerRules(): string {
	const name = user();
	return `June, ${name}'s assistant, just asked ${name} something. You prepare the answers ${name} could give with one tap: whole messages from ${name} to June, sent exactly as written.

Rules:
- Up to ${MOST} answers that differ in what they decide, the likeliest first. When June named choices, those are the answers. Include declining, waiting or doing it themselves when that is a real answer here.
- Each reads as ${name} types: match the length, tone, casing and punctuation of their earlier messages. One or two short sentences, at most ${TEXT_MAX - 40} characters, clear on its own about what is being agreed to.
- Never make up a fact, date, time, amount, name or reason that only ${name} would know. If a real answer needs one, leave that answer out.
- When she asks several things, answer them together where that stays short, or the main one.
- A question she only muses over, answers herself, or asks in jest with nothing to decide needs none: give an empty list. So does one only ${name}'s own words can answer.
- "label" is the answer in one to three words, at most ${LABEL_MAX} characters, for a watch's button. No two alike.

Reply with JSON only: {"answers": [{"label": "...", "text": "..."}]}`;
}

export function offerRequest(said: string, reply: string, earlier: readonly Exchange[]): string {
	const before = earlier.map((e) => `${user()}: ${e.said}\nJune: ${e.replied}`).join("\n\n");
	return `${before ? `Earlier:\n${before}\n\n` : ""}Now.\n${user()}: ${said}\nJune: ${reply}`;
}

/** A message the user has marked to answer (desktop/flags.mjs): who said it, when, and its words. */
export type Marked = { name: string; at: string; text: string };
/** What the user asks suggestions for: the messages MARKED, if any, and not again those he has SEEN. */
export type Ask = { marked: readonly Marked[]; seen: readonly string[] };
/** The latest messages read for suggestions, and the most of each; the last one is read further. */
const LATEST = 16;
const EACH = 700;
const LAST = 4000;

/** What a client sent as an Ask: only what it should hold, and no more than an answer takes. */
export function askOf(request: { flags?: unknown; not?: unknown }): Ask {
	const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
	const list = (value: unknown, max: number) => (Array.isArray(value) ? value.slice(0, max) : []);
	return {
		marked: list(request.flags, 12).map((f) => ({ name: text(f?.name, 60), at: text(f?.at, 20), text: text(f?.text, 800) })).filter((f) => f.text !== ""),
		seen: list(request.not, 12).map((t) => text(t, TEXT_MAX)).filter(Boolean),
	};
}

export function suggestRules(marked: boolean): string {
	const name = user();
	return `${name} is about to write to June, their assistant, and asked for suggestions of what to say. You write ${MOST} messages ${name} could send now with one tap: whole messages from ${name} to June, sent exactly as written.

Rules:
${marked
	? `- ${name} marked one or more earlier messages to answer. Every suggestion answers those, all of them together when there are several, whatever was said after them; June sees the marked messages quoted above the answer, so never quote or describe them. The rest of the conversation is only background: use it to know what has been settled since.
- When a marked message asks something, the suggestions are the real answers to it, declining or waiting included. When it only tells something, they are what ${name} would do about it: follow it up, ask for the detail that matters, change it, or hand it on. "Me" marks ${name}'s own words: there they take it further, correct it or ask how it went.`
	: `- When June's last message asks something, the suggestions answer it. Otherwise they take the conversation on: the next step in what is under way, something June named and left open, or a question ${name} would likely have.
- With no conversation yet, they are ways ${name} might begin the day with her.`}
- They differ in what they decide or ask for, the likeliest first. Only what an assistant like June could act on or answer from here.
- Each reads as ${name} types: match the length, tone, casing and punctuation of their own messages. One or two short sentences, at most ${TEXT_MAX - 40} characters, clear on its own about what is meant.
- Never ask for something the conversation already says.
- Never make up a fact, date, time, amount, name or reason that only ${name} would know. Never merely thank or praise.
- "label" is the message in one to three words, at most ${LABEL_MAX} characters. No two alike.

Reply with JSON only: {"answers": [{"label": "...", "text": "..."}]}`;
}

/** The latest of ITEMS as a script, then what is MARKED and what was SEEN already. */
export function suggestRequest(items: readonly ViewItem[], { marked, seen }: Ask): string {
	const lines = items.flatMap((item) => {
		if ("private" in item && item.private) return [];
		if (item.kind === "user") return [{ who: user(), text: brief(item.text) }];
		if (item.kind === "assistant" && !item.error) return [{ who: "June", text: item.text }];
		if (item.kind === "worker") return [{ who: `${item.clanker || item.harness || "a"} (an agent, reporting)`, text: item.text }];
		return [];
	}).filter((l) => l.text.trim() !== "").slice(-LATEST);
	const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
	const script = lines.map((l, i) => `${l.who}: ${cut(l.text.trim(), i === lines.length - 1 ? LAST : EACH)}`).join("\n\n");
	return [
		script ? `The conversation, up to now:\n${script}` : "Nothing has been said yet today.",
		...(marked.length > 0 ? [`Marked to answer:\n${marked.map((m) => `${m.name}, ${m.at}: ${m.text}`).join("\n\n")}`] : []),
		...(seen.length > 0 ? [`Already suggested, and passed over. Suggest something else:\n${seen.map((t) => `- ${t}`).join("\n")}`] : []),
	].join("\n\n---\n\n");
}

/** The answers worth offering from the model's TEXT: whole, short, all different. */
export function parseOffers(text: string): Offer[] {
	const start = text.indexOf("{"), end = text.lastIndexOf("}");
	if (start < 0 || end < start) return [];
	let list: unknown;
	try {
		list = (JSON.parse(text.slice(start, end + 1)) as { answers?: unknown }).answers;
	} catch {
		return [];
	}
	const out: Offer[] = [];
	for (const one of Array.isArray(list) ? list : []) {
		const line = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
		const words = line(one?.text);
		if (!/[\p{L}\p{N}]/u.test(words) || words.length > TEXT_MAX) continue;
		if (out.some((o) => o.text.toLowerCase() === words.toLowerCase())) continue;
		out.push({ label: labelFor(line(one?.label) || words, out.map((o) => o.label)), text: words });
		if (out.length === MOST) break;
	}
	return out;
}

/** A button's words: cut at a word, and told apart from those TAKEN. */
export function labelFor(words: string, taken: readonly string[] = []): string {
	const cut = (max: number) => {
		if (words.length <= max) return words;
		const at = words.slice(0, max - 1);
		const space = at.lastIndexOf(" ");
		return `${(space > max / 2 ? at.slice(0, space) : at).replace(/[\s,;:.]+$/, "")}…`;
	};
	const label = cut(LABEL_MAX);
	return taken.some((t) => t.toLowerCase() === label.toLowerCase()) ? `${taken.length + 1} ${cut(LABEL_MAX - 2)}` : label;
}

/**
 * The reply whose answers are wanted now: the newest visible one, settled, that asks something, once the run has ended
 * and before the user says anything more. Null otherwise.
 */
export function replyToOffer(items: readonly ViewItem[], state: Pick<ViewState, "running" | "compacting">): { reply: Assistant; said: string; earlier: Exchange[] } | null {
	if (state.running || state.compacting) return null;
	for (let i = items.length - 1; i >= 0; i--) {
		const item = items[i]!;
		if (item.kind === "user" && !item.private) return null;
		if (item.kind !== "assistant" || item.private || !item.text.trim()) continue;
		if (item.streaming || item.error || !asks(item.text)) return null;
		const { said, j } = saidBefore(items, i);
		return { reply: item, said, earlier: exchangesBefore(items, j, EARLIER) };
	}
	return null;
}

/** Prepares answers for each reply that settles from now on and asks something. `attach` opens a view as a client's. */
export function startOffers(options: {
	root: Pick<Conversation, "submit">;
	models: Models;
	model: ModelChoice;
	attach: (send: (reply: Reply) => void) => Promise<{ stop(): Promise<unknown> }>;
	log: Logger;
	timeoutMs?: number;
}): { stop(): Promise<void>; settled(id: string, ms: number): Promise<Offer[]>; suggest(ask: Ask): Promise<Offer[]> } {
	const { models, log } = options;
	let items: ViewItem[] = [];
	let state: ViewState | undefined;
	let asking = false;
	let stopped = false;
	/** Replies looked at, with what was prepared for each; the ones there at the start get none. */
	const made = new Map<string, Offer[]>();
	const waiting = new Map<string, Set<() => void>>();
	const finish = (id: string, offers: Offer[]) => {
		made.set(id, offers);
		for (const go of waiting.get(id) ?? []) go();
		waiting.delete(id);
	};
	const write = async (rules: string, words: string): Promise<Offer[]> => {
		const model = models.getModel(options.model.provider, options.model.modelId);
		if (model === undefined) throw new Error(`Unknown model ${options.model.provider}/${options.model.modelId}`);
		const now = Date.now();
		const request: ModelContext = {
			messages: [
				{ role: "system", content: rules, timestamp: now } as Message,
				{ role: "user", content: words, timestamp: now } as Message,
			],
		};
		// Little to work out, and the user may be looking at the question already.
		const thinking = options.model.thinkingLevel === "off" ? {} : { reasoning: "low" as never };
		const answer = await models.completeSimple(model, request, { signal: AbortSignal.timeout(options.timeoutMs ?? 20_000), cacheRetention: "short", maxTokens: 2000, ...thinking });
		if (answer.stopReason === "error" || answer.stopReason === "aborted") throw new Error(answer.errorMessage ?? answer.stopReason);
		return parseOffers(answer.content.find((block) => block.type === "text")?.text ?? "");
	};
	const consider = async (): Promise<void> => {
		if (asking || stopped || state === undefined) return;
		const next = replyToOffer(items, state);
		if (next === null || made.has(next.reply.id)) return;
		asking = true;
		const { id } = next.reply;
		const started = Date.now();
		let offers: Offer[] = [];
		try {
			offers = await write(offerRules(), offerRequest(next.said, next.reply.text, next.earlier));
			// Answered meanwhile: nothing to offer any more.
			const still = state && replyToOffer(items, state)?.reply;
			if (stopped || still?.id !== id || still.text !== next.reply.text) offers = [];
			if (offers.length > 0) await options.root.submit({ type: "write", entry: { kind: OFFERS, data: { for: id, offers } } }, BG);
			log.info("offers_made", { reply: id, offers: offers.length, ms: Date.now() - started });
		} catch (error) {
			offers = [];
			log.warn("offers_failed", { reply: id, error: (error as Error).message.slice(0, 200) });
		} finally {
			asking = false;
			finish(id, offers);
			void consider();
		}
	};
	const view = options.attach((reply) => {
		if (reply.type !== "view") return;
		if ("reset" in reply && reply.reset) {
			items = [...reply.items];
			if (state === undefined) for (const item of items) if (item.kind === "assistant" && !item.streaming) made.set(item.id, []);
			state = reply.state;
		} else if ("changes" in reply) {
			items = applyChanges(items, reply.changes);
			if (reply.state) state = reply.state;
		}
		void consider();
	});
	return {
		/** What the user might say to June now, whenever he asks. Nothing is kept: only who asked sees it. */
		async suggest(ask) {
			await view;
			const started = Date.now();
			const seen = new Set(ask.seen.map((t) => t.toLowerCase()));
			const offers = (await write(suggestRules(ask.marked.length > 0), suggestRequest(items, ask))).filter((o) => !seen.has(o.text.toLowerCase()));
			log.info("suggestions_made", { offers: offers.length, marked: ask.marked.length, again: ask.seen.length > 0, ms: Date.now() - started });
			return offers;
		},
		/** What was prepared for reply ID, waiting up to MS while it is still being looked at. */
		async settled(id, ms) {
			if (made.has(id)) return made.get(id)!;
			const reply = items.find((i): i is Assistant => i.kind === "assistant" && i.id === id);
			if (reply && !reply.streaming && !asks(reply.text)) return [];
			await new Promise<void>((resolve) => {
				const go = () => { clearTimeout(timer); resolve(); };
				const timer = setTimeout(() => { waiting.get(id)?.delete(go); resolve(); }, ms);
				waiting.set(id, (waiting.get(id) ?? new Set()).add(go));
			});
			return made.get(id) ?? [];
		},
		async stop() {
			stopped = true;
			for (const gos of waiting.values()) for (const go of gos) go();
			await (await view).stop();
		},
	};
}
