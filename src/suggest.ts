// Suggestions: when an agent's turn ends, a cheap model guesses what the user will most likely say to it next, from
// the agent's last reply and the user's own earlier words in the session. The boards carry the guess on the resting
// worker; the task sheet and the terminal page offer it above their reply box, to send as is, edit, or ignore (Jon,
// 2026-12-21, from T3 Code's prompt suggestions). The box itself is never filled, so starting blank costs nothing.
import type { Context as ModelContext, Message, Models } from "@earendil-works/pi-ai";
import type { ModelChoice } from "./config.ts";
import type { AgentSummary } from "./tools/herdr.ts";
import type { ThreadItem } from "./thread.ts";

/** What the model reads: the task the session works on, if any, and the session's recent turns, oldest first. */
export type SuggestInput = { user: string; task?: string; items: readonly ThreadItem[]; said: string };

/** Guesses the user's next message for INPUT; undefined when there is no clear one. */
export type Suggest = (input: SuggestInput, signal?: AbortSignal) => Promise<string | undefined>;

/** The most a suggestion carries; longer is not one message the user would type. */
export const SUGGESTION_MAX = 240;
/** The turns before the last reply the model reads. */
const TURNS = 12;
/** The most of each earlier turn, and of the last reply, the model reads. */
const TURN_CHARS = 1_500;
const SAID_CHARS = 8_000;

export function suggestRules(user: string): string {
	return `You guess the next message ${user} will type to a coding agent, right after the agent's turn ended. ${user} reads the agent's last reply and answers it.
Write the single message ${user} is most likely to send, in their own words: match the length, tone, casing and punctuation of their earlier messages in this session. Most often that is the obvious next step: going ahead with what the agent proposed or offered, answering the agent's question the way ${user} most likely would, or asking for the check or fix that is plainly still missing.
Keep it under 25 words. When the agent offers choices, pick the one ${user} would pick. When there is no clear next message, reply with nothing at all.
Never write as the agent, never imitate automatic notices or system messages, and never thank or praise. Never ask to close, snooze or approve; ${user} has buttons for those. Output only the message, without quotation marks.`;
}

/** The model's request: the rules, then the session's recent turns as one transcript, ending on the agent's last reply. */
export function suggestRequest(input: SuggestInput, now = Date.now()): ModelContext {
	const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
	const turns = input.items.filter((i): i is Extract<ThreadItem, { text: string }> => i.kind === "you" || i.kind === "said").slice(-TURNS);
	// The last reply is the boards' own when the thread has not caught up with it.
	const last = turns.at(-1);
	if (!(last?.kind === "said" && last.text.trim() === input.said.trim())) turns.push({ kind: "said", text: input.said });
	const lines = turns.map((t, i) => `${t.kind === "you" ? input.user : "Agent"}: ${clip(t.text.trim(), i === turns.length - 1 ? SAID_CHARS : TURN_CHARS)}`);
	const task = input.task ? `The session works on the task "${input.task}".\n\n` : "";
	return {
		messages: [
			{ role: "system", content: suggestRules(input.user), timestamp: now } as Message,
			{ role: "user", content: `${task}${lines.join("\n\n")}\n\nWhat will ${input.user} type next?`, timestamp: now } as Message,
		],
	};
}

/** The suggestion worth offering from the model's TEXT, or undefined. */
export function offerable(text: string): string | undefined {
	const line = text.replace(/\s+/g, " ").trim().replace(/^(["'“”])(.*)\1$/, "$2").replace(/^[“"](.*)[”"]$/, "$1").trim();
	// Asked to reply with nothing, models sometimes send a dash, an ellipsis or "nothing" instead.
	if (!/[\p{L}\p{N}]/u.test(line) || /^\(?(nothing|none|no message|n\/a)\)?\.?$/i.test(line)) return undefined;
	if (/^(agent|assistant|system)\s*:/i.test(line)) return undefined;
	if (line.length > SUGGESTION_MAX) return undefined;
	return line;
}

/** Whether the user's task wants suggestions; the agenda export reads SUGGEST, and a repeating task's REPEAT_TO_STATE. */
export type SuggestTask = { state?: string; asked?: string; noSuggestion?: boolean; title?: string };

/**
 * Whether a resting WORKER gets a suggestion. Not while it works, waits on a prompt (which has its own answers) or has
 * stopped on its account's limit. A task can turn them off (SUGGEST: no, or a repeating task without SUGGEST: yes).
 * A session the dispatcher started gets one only while its task waits on the user: in review, or with a question.
 */
export function wantsSuggestion(worker: Pick<AgentSummary, "status" | "said" | "limit" | "dispatched">, task: SuggestTask | undefined): boolean {
	if (worker.status === "working" || worker.status === "blocked" || worker.status === "unknown") return false;
	if (!worker.said?.text.trim()) return false;
	if (worker.limit && (worker.said.at === undefined || worker.limit.at >= worker.said.at)) return false;
	if (task?.noSuggestion) return false;
	if (worker.dispatched) return task !== undefined && (task.state === "LOOK" || (task.state === "HOLD" && task.asked !== undefined));
	return true;
}

/** The turn a suggestion answers: a new reply or another session in the terminal makes a new one. */
export function suggestionKey(worker: Pick<AgentSummary, "host" | "terminal" | "session" | "said">): string {
	return `${worker.host}/${worker.terminal}:${worker.session ?? ""}:${worker.said?.at ?? ""}:${worker.said?.text.length ?? 0}`;
}

/** What the user did with a SUGGESTION when they sent WORDS: sent it as is, edited it, or wrote something else. */
export function suggestionOutcome(suggestion: string, words: string): "sent" | "edited" | "other" {
	const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
	const a = norm(suggestion), b = norm(words);
	if (a === b) return "sent";
	const ws = (s: string) => new Set(s.split(/[^\p{L}\p{N}]+/u).filter(Boolean));
	const sa = ws(a), sb = ws(b);
	let shared = 0;
	for (const w of sa) if (sb.has(w)) shared++;
	// Most of the suggestion's words kept: an edit of it, not a new message.
	return sa.size > 0 && shared / sa.size >= 0.6 ? "edited" : "other";
}

/** The model call, with the cheap model chosen for suggestions. */
export function createSuggest(options: { models: Models; model: ModelChoice; timeoutMs?: number }): Suggest {
	const { models } = options;
	return async (input, signal) => {
		const model = models.getModel(options.model.provider, options.model.modelId);
		if (model === undefined) throw new Error(`Unknown suggestion model ${options.model.provider}/${options.model.modelId}`);
		const thinking = options.model.thinkingLevel === "off" ? {} : { reasoning: options.model.thinkingLevel as never };
		const timeout = AbortSignal.timeout(options.timeoutMs ?? 30_000);
		const answer = await models.completeSimple(model, suggestRequest(input), { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, cacheRetention: "none", maxTokens: 2000, ...thinking });
		if (answer.stopReason === "error" || answer.stopReason === "aborted") throw new Error(answer.errorMessage ?? answer.stopReason);
		const text = answer.content.find((block) => block.type === "text")?.text ?? "";
		return offerable(text);
	};
}
