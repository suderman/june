// A session's thread for the task sheet: what the user asked and what the agent said back, read from the session file
// its harness writes, the way the task sheet reads the Org file Emacs edits (Jon, 2026-12-13). Tool calls fold into a
// count with their names, and thinking stays out. The live terminal stays the one place the session runs; the sheet
// answers it by typing into that terminal (Herdr.say).
import { SAID_AGENTS, SESSION_FILE } from "./said.ts";

export type ThreadItem =
	| { kind: "you"; text: string; at?: number }
	| { kind: "said"; text: string; at?: number; final?: true }
	| { kind: "tools"; count: number; names: string[]; at?: number };

export type Thread = { session?: string; items: ThreadItem[]; earlier: boolean };

/** The most of a session file read from its end; turns before it are left to the terminal. */
export const THREAD_BYTES = 4_000_000;
/** The most items and characters an item a thread carries. */
export const THREAD_ITEMS = 400;
export const THREAD_TEXT = 16_000;

const SESSION = /^[0-9a-f-]{36}$/;

/**
 * Given AGENT SESSION PID BYTES: "== FILE SIZE" (or "== none") and then the lines of the session file's last BYTES
 * that can hold the user's words, the agent's words or a tool call, each picture's data emptied. Runs as
 * `sh -c SCRIPT sh ARGS...` here, under hc exec, or over SSH, so it holds no single quote.
 */
export const THREAD_SCRIPT = [
	"a=$1; s=$2; p=$3; b=$4",
	...SESSION_FILE,
	"[ -n \"$f\" ] || { echo \"== none\"; exit 0; }",
	"n=$(wc -c < \"$f\")",
	"echo \"== $f $n\"",
	"if [ \"$n\" -gt \"$b\" ]; then tail -c \"$b\" \"$f\" | sed 1d; else cat \"$f\"; fi | case $a in",
	"claude) grep -F -e \"\\\"type\\\":\\\"user\\\"\" -e \"\\\"type\\\":\\\"assistant\\\"\" | grep -v -F -e \"\\\"type\\\":\\\"tool_result\\\"\" -e \"\\\"isSidechain\\\":true\" -e \"\\\"type\\\":\\\"thinking\\\"\";;",
	"codex) grep -F -e \"\\\"payload\\\":{\\\"type\\\":\\\"message\\\"\" -e \"\\\"type\\\":\\\"custom_tool_call\\\",\" -e \"\\\"type\\\":\\\"function_call\\\",\";;",
	"*) grep -F \"\\\"type\\\":\\\"message\\\"\" | grep -v -F \"\\\"role\\\":\\\"toolResult\\\"\";;",
	"esac | sed \"s/\\\"data\\\":\\\"[A-Za-z0-9+\\/=]\\{200,\\}\\\"/\\\"data\\\":\\\"\\\"/g\"",
	"exit 0",
].join("\n");

/** The script's arguments, or undefined when AGENT is not one this reads. */
export function threadArgs(agent: string, session: string | undefined, pid: number | undefined, bytes = THREAD_BYTES): string[] | undefined {
	if (!SAID_AGENTS.has(agent)) return undefined;
	return [agent, session !== undefined && SESSION.test(session) ? session : "-", pid !== undefined && Number.isInteger(pid) && pid > 0 ? String(pid) : "0", String(Math.max(1000, Math.floor(bytes)))];
}

const time = (value: unknown): number | undefined => {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	const t = typeof value === "string" ? Date.parse(value) : NaN;
	return Number.isFinite(t) ? t : undefined;
};

const cut = (text: string): string => (text.length > THREAD_TEXT ? `${text.slice(0, THREAD_TEXT - 1)}…` : text);

// What a harness adds to the user's turn: Claude's reminders, notices and command echoes, Codex's context and instructions.
const INJECTED = /^\s*(?:<(?:task-notification|local-command-stdout|local-command-stderr|local-command-caveat|environment_context|user_instructions|permissions[^>]*|turn_aborted|user_shell_command)>|# AGENTS\.md instructions|Caveat: The messages below)/;

/** The user's words in TEXT, or "" when it is only what the harness added. */
export function yourWords(text: string): string {
	if (INJECTED.test(text)) return "";
	let t = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "");
	const command = /<command-name>([^<]*)<\/command-name>/.exec(t);
	if (command) return [command[1]!.trim(), /<command-args>([^<]*)<\/command-args>/.exec(t)?.[1]?.trim() ?? ""].filter((s) => s !== "").join(" ");
	t = t.replace(/<\/?pasted_content[^>]*>/g, "").replace(/[ \t]+\n/g, "\n");
	return t.trim();
}

/** The script's output for AGENT read back; BYTES is how much of the file's end it read. */
export function parseThread(agent: string, output: string, bytes = THREAD_BYTES): Thread {
	const lines = output.split("\n");
	const head = lines.find((l) => l.startsWith("== "));
	if (head === undefined || head === "== none") return { items: [], earlier: false };
	const [, file = "", size = "0"] = /^== (.*) (\d+)$/.exec(head) ?? [];
	const session = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/.exec(file)?.[1];
	const entries = lines.filter((l) => l.startsWith("{")).map((l) => { try { return JSON.parse(l); } catch { return undefined; } }).filter((e) => e && typeof e === "object");
	const items: ThreadItem[] = [];
	// Words of one message (Claude writes a block a line) join; tool calls in a row fold into one count.
	let said: string | undefined;
	const you = (text: string, at: number | undefined) => { said = undefined; const t = yourWords(text); if (t !== "") items.push({ kind: "you", text: t, ...withAt(at) }); };
	const say = (text: string, at: number | undefined, final: boolean, id?: string) => {
		if (text.trim() === "") return;
		const last = items.at(-1);
		if (last?.kind === "said" && id !== undefined && said === id) { last.text += `\n\n${text.trim()}`; if (final) last.final = true; return; }
		said = id;
		items.push({ kind: "said", text: text.trim(), ...withAt(at), ...(final ? { final: true as const } : {}) });
	};
	const tool = (name: unknown, at: number | undefined) => {
		said = undefined;
		const last = items.at(-1);
		const n = typeof name === "string" && name !== "" ? name : "tool";
		if (last?.kind === "tools") { last.count++; if (!last.names.includes(n)) last.names.push(n); return; }
		items.push({ kind: "tools", count: 1, names: [n], ...withAt(at) });
	};
	for (const e of entries) {
		const at = time(e.timestamp);
		if (agent === "claude") {
			if (e.isSidechain === true || e.isMeta === true || e.isCompactSummary === true) continue;
			const content = e.message?.content;
			if (e.type === "user") {
				if (typeof content === "string") you(content, at);
				else if (Array.isArray(content)) {
					const words = content.filter((b) => b?.type === "text").map((b) => String(b.text ?? "")).join("\n\n");
					const pictures = content.filter((b) => b?.type === "image").length;
					if (words.trim() !== "" || pictures > 0) you(words.replace(/\[Image #\d+\]\s*/g, "") + (pictures > 0 ? `${words.trim() ? "\n\n" : ""}[${pictures === 1 ? "a picture" : `${pictures} pictures`}]` : ""), at);
				}
			} else if (e.type === "assistant" && Array.isArray(content)) {
				for (const b of content) {
					if (b?.type === "text") say(String(b.text ?? ""), at, e.message?.stop_reason === "end_turn", e.message?.id);
					else if (b?.type === "tool_use") tool(b.name, at);
				}
			}
		} else if (agent === "codex") {
			const p = e.payload;
			if (p?.type === "message" && Array.isArray(p.content)) {
				const text = p.content.filter((c: any) => c?.type === "input_text" || c?.type === "output_text").map((c: any) => String(c.text ?? "")).join("\n\n");
				if (p.role === "user") you(text, at);
				else if (p.role === "assistant") say(text, at, p.phase === "final_answer", p.id);
			} else if (p?.type === "custom_tool_call" || p?.type === "function_call") tool(p.name, at);
		} else if (agent === "pi" && e.type === "message") {
			const m = e.message;
			const when = at ?? time(m?.timestamp);
			const content = Array.isArray(m?.content) ? m.content : typeof m?.content === "string" ? [{ type: "text", text: m.content }] : [];
			if (m?.role === "user") you(content.filter((b: any) => b?.type === "text").map((b: any) => String(b.text ?? "")).join("\n\n"), when);
			else if (m?.role === "assistant") {
				const lastText = content.findLastIndex((b: any) => b?.type === "text");
				content.forEach((b: any, i: number) => {
					if (b?.type === "text") say(String(b.text ?? ""), when, m.stopReason === "stop" && i === lastText, e.id);
					else if (b?.type === "toolCall") tool(b.name, when);
				});
			}
		}
	}
	const kept = items.slice(-THREAD_ITEMS).map((i) => (i.kind === "tools" ? i : { ...i, text: cut(i.text) }));
	return { ...(session ? { session } : {}), items: kept, earlier: Number(size) > bytes || items.length > THREAD_ITEMS };
}

const withAt = (at: number | undefined) => (at !== undefined ? { at } : {});
