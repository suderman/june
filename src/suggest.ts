// Suggestions: when an agent's turn ends, the model that did the turn guesses what the user will most likely say to it
// next, from the agent's last reply and the user's own earlier words in the session (Jon, 2026-12-21: the same model
// that did the work, not a cheap one). The boards carry the guess on the resting
// worker; the task sheet and the terminal page offer it above their reply box, to send as is, edit, or ignore (Jon,
// 2026-12-21, from T3 Code's prompt suggestions). The box itself is never filled, so starting blank costs nothing.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Context as ModelContext, Message, Models } from "@earendil-works/pi-ai";
import { DIRECT_PROVIDER } from "./models.ts";
import type { AgentSummary } from "./tools/herdr.ts";
import type { ThreadItem } from "./thread.ts";

/**
 * What the model reads: the task the session works on, if any, and the session's recent turns, oldest first. MODEL is
 * the one that did the turn, as the session's harness names it (said.ts). SAID is empty while a turn is under way. ASKED
 * when the user pressed for suggestions, with those he has seen, which are not to come again.
 */
export type SuggestInput = { user: string; task?: string; items: readonly ThreadItem[]; said: string; model: string; asked?: { seen: readonly string[]; working: boolean } };

/** Guesses the user's next message for INPUT, likeliest first: one, up to three different ones when the agent asked something, none when there is no clear one. */
export type Suggest = (input: SuggestInput, signal?: AbortSignal) => Promise<string[]>;

/** The most a suggestion carries; longer is not one message the user would type. */
export const SUGGESTION_MAX = 240;
/** The most answers to one question. */
export const SUGGESTIONS = 3;
/** The turns before the last reply the model reads. */
const TURNS = 12;
/** The most of each earlier turn, and of the last reply, the model reads. */
const TURN_CHARS = 1_500;
const SAID_CHARS = 8_000;

export function suggestRules(user: string): string {
	return `You guess the next message ${user} will type to a coding agent, right after the agent's turn ended. ${user} reads the agent's last reply and answers it.
Write the single message ${user} is most likely to send, in their own words: match the length, tone, casing and punctuation of their earlier messages in this session. Most often that is the obvious next step: going ahead with what the agent proposed or offered, answering the agent's question the way ${user} most likely would, or asking for the check or fix that is plainly still missing.
Keep it under 25 words. When the agent asks ${user} something or offers choices, write up to ${SUGGESTIONS} different answers instead, one per line, the likeliest first, each a whole message that decides something else and says what it agrees to; never invent a fact only ${user} would know. Otherwise write one message on one line. When there is no clear next message, reply with nothing at all.
Never write as the agent, never imitate automatic notices or system messages, and never thank or praise. Never ask to close, snooze or approve; ${user} has buttons for those. Output only what ${user} would type, without quotation marks.`;
}

/** The rules when USER asks for suggestions himself: always several, whatever was said last, also while the agent works. */
export function askedRules(user: string, working: boolean): string {
	return `${user} is about to write to a coding agent and asked for suggestions of what to say. Write ${SUGGESTIONS} different messages ${user} could send it now, one per line, the likeliest first, and nothing else.
${working ? "The agent is still working and reads the message when it next can: correct its course, add what it should know or do as well, or ask where it stands." : "When the agent's last reply asks something or offers choices, each answers it with another decision, declining or waiting included. Otherwise each takes the work on in another way: the next step it named, a check or fix that is plainly still missing, or a question about what it did."}
Each is a whole message in ${user}'s own words, under 30 words, clear on its own about what it means: match the length, tone, casing and punctuation of their earlier messages in this session. Never invent a fact only ${user} would know, and never ask for what the conversation already says.
Never write as the agent, never imitate automatic notices or system messages, and never merely thank or praise. Never ask to close, snooze or approve; ${user} has buttons for those. No numbering, bullets or quotation marks.`;
}

/** The model's request: the rules, then the session's recent turns as one transcript, ending on the agent's last reply. */
export function suggestRequest(input: SuggestInput, now = Date.now()): ModelContext {
	const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
	const turns = input.items.filter((i): i is Extract<ThreadItem, { text: string }> => i.kind === "you" || i.kind === "said").slice(-TURNS);
	// The last reply is the boards' own when the thread has not caught up with it.
	const last = turns.at(-1);
	if (input.said && !(last?.kind === "said" && last.text.trim() === input.said.trim())) turns.push({ kind: "said", text: input.said });
	const lines = turns.map((t, i) => `${t.kind === "you" ? input.user : "Agent"}: ${clip(t.text.trim(), i === turns.length - 1 ? SAID_CHARS : TURN_CHARS)}`);
	const seen = input.asked?.seen.length ? `\n\nAlready suggested, and passed over. Write something else:\n${input.asked.seen.map((s) => `- ${s}`).join("\n")}` : "";
	const task = input.task ? `The session works on the task "${input.task}".\n\n` : "";
	return {
		messages: [
			{ role: "system", content: input.asked ? askedRules(input.user, input.asked.working) : suggestRules(input.user), timestamp: now } as Message,
			{ role: "user", content: `${task}${lines.join("\n\n")}${seen}\n\nWhat ${input.asked ? "could" : "will"} ${input.user} type next?`, timestamp: now } as Message,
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

/** The messages worth offering from the model's TEXT, one a line: all different, numbers and bullets dropped. */
export function offerables(text: string): string[] {
	const lines = text.split(/\n+/).map((l) => offerable(l.replace(/^\s*(?:[-*•]|\d[.)])\s+/, ""))).filter((l) => l !== undefined);
	return lines.filter((l, i) => lines.findIndex((o) => o.toLowerCase() === l.toLowerCase()) === i).slice(0, SUGGESTIONS);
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

/** A Claude model's answer to SYSTEM and PROMPT, as headless Claude Code gives it. */
export type AskClaude = (model: string, system: string, prompt: string, signal: AbortSignal) => Promise<string>;

/** How a session's MODEL is reached: Claude's through Claude Code; any other through June's own models, a bare one (Codex's) as ChatGPT's. */
export function suggestRoute(model: string): { via: "claude"; model: string } | { via: "models"; provider: string; model: string } {
	if (/^claude-/.test(model)) return { via: "claude", model };
	const slash = model.indexOf("/");
	return slash > 0 ? { via: "models", provider: model.slice(0, slash), model: model.slice(slash + 1) } : { via: "models", provider: DIRECT_PROVIDER, model };
}

/**
 * Headless Claude Code on this host through June's wrapper, which picks the Claude account by quota: the model asked
 * for at low effort, no tools, MCP servers, hooks or settings, nothing saved, run from a folder of its own so the
 * wrapper trusts one folder. The prompt goes in on stdin.
 */
export function claudeCode(dir: string): AskClaude {
	const wrapper = join(homedir(), ".local/state/june/bin/claude");
	const program = existsSync(wrapper) ? wrapper : "claude";
	return (model, system, prompt, signal) => new Promise((resolve, reject) => {
		mkdirSync(dir, { recursive: true, mode: 0o700 });
		const child = execFile(program, ["--print", "--model", model, "--effort", "low", "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence", "--disable-slash-commands", "--system-prompt", system],
			{ cwd: dir, signal, timeout: 90_000, maxBuffer: 1 << 20 }, (error, stdout) => (error ? reject(new Error(`claude: ${error.message.split("\n")[0]!.slice(0, 160)}`)) : resolve(stdout)));
		child.stdin?.end(prompt);
	});
}

/** The model call: the session's own model, at low effort. Throws when June has no way to reach it. */
export function createSuggest(options: { models: Models; claude: AskClaude; timeoutMs?: number }): Suggest {
	const { models } = options;
	return async (input, signal) => {
		const timeout = AbortSignal.timeout(options.timeoutMs ?? 90_000);
		const both = signal ? AbortSignal.any([signal, timeout]) : timeout;
		const request = suggestRequest(input);
		const [system, ask] = request.messages.map((m) => String((m as { content: unknown }).content));
		const route = suggestRoute(input.model);
		if (route.via === "claude") return offerables(await options.claude(route.model, system!, ask!, both));
		const model = models.getModel(route.provider, route.model);
		if (model === undefined) throw new Error(`June cannot reach ${input.model}`);
		const answer = await models.completeSimple(model, request, { signal: both, cacheRetention: "none", maxTokens: 2000, reasoning: "low" as never });
		if (answer.stopReason === "error" || answer.stopReason === "aborted") throw new Error(answer.errorMessage ?? answer.stopReason);
		const text = answer.content.find((block) => block.type === "text")?.text ?? "";
		return offerables(text);
	};
}
