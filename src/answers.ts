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
}): { stop(): Promise<void>; settled(id: string, ms: number): Promise<Offer[]> } {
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
	const prepare = async (said: string, reply: string, earlier: readonly Exchange[]): Promise<Offer[]> => {
		const model = models.getModel(options.model.provider, options.model.modelId);
		if (model === undefined) throw new Error(`Unknown model ${options.model.provider}/${options.model.modelId}`);
		const now = Date.now();
		const request: ModelContext = {
			messages: [
				{ role: "system", content: offerRules(), timestamp: now } as Message,
				{ role: "user", content: offerRequest(said, reply, earlier), timestamp: now } as Message,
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
			offers = await prepare(next.said, next.reply.text, next.earlier);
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
