// A session's thread for the task sheet: what the user asked and what the agent said back, read from the session file
// its harness writes, the way the task sheet reads the Org file Emacs edits (Jon, 2026-12-13). Tool calls fold into a
// count with their names, and thinking stays out. The live terminal stays the one place the session runs; the sheet
// answers it by typing into that terminal (Herdr.say).
import { SAID_AGENTS, SESSION_FILE, SESSION_ID, time } from "./said.ts";

export type ThreadItem =
	| { kind: "you"; text: string; at?: number; pictures?: string[] }
	| { kind: "said"; text: string; at?: number; final?: true }
	| { kind: "tools"; count: number; names: string[]; at?: number; pictures?: string[] };

/**
 * MISSING says why ITEMS is empty when that is June's failing, not a quiet session: "file" when no file of the session
 * was found, "words" when one far too big to hold nothing gave none, as after a harness changes its format.
 */
export type Thread = { session?: string; items: ThreadItem[]; earlier: boolean; missing?: "file" | "words" };

/** A session file larger than this with no words June can read is one she misreads: a new session's is mostly its instructions. */
const WORDLESS_BYTES = 300_000;

/**
 * The most of a session's lines that matter taken from its end, and the most of its file they are looked for in; turns
 * before it are left to the terminal. Tool results and pictures are most of a busy session's file, so its last 4 MB
 * can hold no word of the user's at all (Jon, 2026-12-14: "Nothing said" for a session hours long).
 */
export const THREAD_BYTES = 4_000_000;
export const THREAD_RAW_BYTES = 128_000_000;
/** The most items and characters an item a thread carries. */
export const THREAD_ITEMS = 400;
export const THREAD_TEXT = 16_000;

/** One step of a turn: a tool call in words, or the first line of what the agent said between them. */
export type Step = { kind: "tool" | "note"; text: string };

/**
 * A session's newest turn as it goes (Jon, 2026-12-14: what the agent is doing while he waits for its answer): when it
 * started, how many tool calls it has made, its newest STEPS, and whether the words that end a turn have come. PARTIAL
 * when the turn began before what was read, so there were more; then when it started is unknown, and MOVED is when its
 * newest words or step came.
 */
export type Activity = { at?: number; moved?: number; count: number; steps: Step[]; ended: boolean; partial?: true };

/** The most of a session file read from its end for its activity, and the most steps it carries. */
export const ACTIVITY_BYTES = 600_000;
export const ACTIVITY_STEPS = 60;
const STEP_TEXT = 160;

const SESSION = SESSION_ID;

/**
 * Given AGENT SESSION PID BYTES RAW: "== FILE SIZE" (or "== none"), for Claude "== pictures DIR NAME..." when it kept
 * the user's pictures, and then, of the session file's last RAW bytes, the
 * lines that can hold the user's words, the agent's words or a tool call, each picture's data emptied, the last BYTES
 * of them, the first perhaps cut. Runs as `sh -c SCRIPT sh ARGS...` here, under hc exec, or over SSH, so it holds no
 * single quote.
 */
export const THREAD_SCRIPT = [
	"a=$1; s=$2; p=$3; b=$4; r=$5",
	...SESSION_FILE,
	"[ -n \"$f\" ] || { echo \"== none\"; exit 0; }",
	// agy's and OpenCode's sessions are SQLite, read into lines by `june agy-steps` (agy.ts) and `june opencode-steps`
	// (opencode.ts); their file size says nothing. OpenCode's file holds every session, so its line names the session.
	"n=$(wc -c < \"$f\"); case $a in agy|opencode) n=0;; esac",
	"if [ \"$a\" = opencode ]; then echo \"== $f#$s $n\"; else echo \"== $f $n\"; fi",
	// The pictures the user sent Claude, which it keeps by their number beside the session until the temporary folder is
	// cleared: the session file holds only their data.
	"if [ \"$a\" = claude ]; then for t in ${TMPDIR:-/tmp} /tmp; do d=$t/claude-$(id -u)/$(basename \"$(dirname \"$f\")\")/$(basename \"$f\" .jsonl)/images; if [ -d \"$d\" ]; then echo \"== pictures $d\" $(ls \"$d\"); break; fi; done; fi",
	"if [ \"$a\" = agy ]; then june agy-steps \"$f\" 2>/dev/null; elif [ \"$a\" = opencode ]; then june opencode-steps \"$f\" \"$s\" 2>/dev/null; elif [ \"$n\" -gt \"$r\" ]; then tail -c \"$r\" \"$f\" | sed 1d; else cat \"$f\"; fi | case $a in",
	"claude) grep -F -e \"\\\"type\\\":\\\"user\\\"\" -e \"\\\"type\\\":\\\"assistant\\\"\" -e \"\\\"type\\\":\\\"queued_command\\\"\" | grep -v -F -e \"\\\"type\\\":\\\"tool_result\\\"\" -e \"\\\"isSidechain\\\":true\" -e \"\\\"type\\\":\\\"thinking\\\"\";;",
	"codex) grep -F -e \"\\\"payload\\\":{\\\"type\\\":\\\"message\\\"\" -e \"\\\"type\\\":\\\"custom_tool_call\\\",\" -e \"\\\"type\\\":\\\"function_call\\\",\";;",
	"agy|opencode) cat;;",
	"*) grep -F \"\\\"type\\\":\\\"message\\\"\" | grep -v -F \"\\\"role\\\":\\\"toolResult\\\"\";;",
	"esac | sed \"s/\\\"data\\\":\\\"[A-Za-z0-9+\\/=]\\{200,\\}\\\"/\\\"data\\\":\\\"\\\"/g\" | tail -c \"$b\"",
	"exit 0",
].join("\n");

/** The script's arguments, or undefined when AGENT is not one this reads. Only BYTES of the file's end, unless RAW is more. */
export function threadArgs(agent: string, session: string | undefined, pid: number | undefined, bytes = THREAD_BYTES, raw = bytes): string[] | undefined {
	if (!SAID_AGENTS.has(agent)) return undefined;
	const most = (n: number) => String(Math.max(1000, Math.floor(n)));
	return [agent, session !== undefined && SESSION.test(session) ? session : "-", pid !== undefined && Number.isInteger(pid) && pid > 0 ? String(pid) : "0", most(bytes), most(raw)];
}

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

const firstLine = (value: unknown): string => {
	const line = (typeof value === "string" ? value : "").split("\n").map((l) => l.trim()).find((l) => l !== "") ?? "";
	return line.length > STEP_TEXT ? `${line.slice(0, STEP_TEXT - 1)}…` : line;
};

/** A tool call in words: what the agent itself called it, else its file, pattern or command, else the tool's name. */
export function stepWords(name: unknown, input: unknown): string {
	const tool = typeof name === "string" && name !== "" ? name : "tool";
	let args: any = input;
	if (typeof input === "string") try { args = JSON.parse(input); } catch { args = {}; }
	if (args === null || typeof args !== "object") args = {};
	const said = firstLine(args.description);
	if (said !== "") return said;
	const path = args.file_path ?? args.notebook_path ?? args.path;
	const file = typeof path === "string" ? path.split("/").filter(Boolean).at(-1) ?? "" : "";
	const kind = tool.toLowerCase();
	if (file !== "" && /^(read|edit|multiedit|write|notebookedit)$/.test(kind)) return `${kind === "read" ? "Reading" : kind === "write" ? "Writing" : "Editing"} ${firstLine(file)}`;
	const pattern = firstLine(args.pattern ?? args.query);
	if (pattern !== "") return `Searching for ${pattern}`;
	const command = firstLine(Array.isArray(args.command) ? args.command.join(" ") : args.command ?? args.cmd);
	if (command !== "") return `Running ${command}`;
	const message = firstLine(args.message);
	return message !== "" ? message : `Using ${tool.replace(/^mcp__/, "").replace(/__/g, " ").replace(/_/g, " ")}`;
}

/** The script's output for AGENT read back; BYTES and RAW are the most it gave and read. */
export function parseThread(agent: string, output: string, bytes = THREAD_BYTES, raw = THREAD_RAW_BYTES): Thread {
	const { session, size, found, items } = readItems(agent, output);
	const missing = !found ? "file" : items.length === 0 && size > WORDLESS_BYTES && size <= raw ? "words" : undefined;
	const kept = items.slice(-THREAD_ITEMS).map((i): ThreadItem => {
		if (i.kind !== "tools") return { ...i, text: cut(i.text) };
		const { steps: _, ...rest } = i;
		return rest;
	});
	return { ...(session ? { session } : {}), items: kept, earlier: size > raw || Buffer.byteLength(output) - output.indexOf("\n") > bytes || items.length > THREAD_ITEMS, ...(missing ? { missing } : {}) };
}

/** The newest turn in the script's output: what came after the user's last words, or after the last finished answer. */
export function parseActivity(agent: string, output: string, bytes = ACTIVITY_BYTES): Activity {
	const { size, items } = readItems(agent, output);
	const last = items.at(-1);
	const ended = last?.kind === "said" && last.final === true;
	const upTo = ended ? items.slice(0, -1) : items;
	const start = upTo.findLastIndex((i) => i.kind === "you" || (i.kind === "said" && i.final === true));
	const turn = upTo.slice(start + 1);
	const from = start >= 0 && upTo[start]!.kind === "you" ? upTo[start]! : turn[0] ?? last;
	const steps = turn.flatMap((i): Step[] => i.kind === "tools" ? i.steps.map((text) => ({ kind: "tool", text })) : i.kind === "said" ? [{ kind: "note", text: firstLine(i.text) }] : []);
	const partial = start < 0 && size > bytes;
	return {
		...(partial ? (last?.at === undefined ? {} : { moved: last.at }) : withAt(from?.at)), count: turn.reduce((n, i) => n + (i.kind === "tools" ? i.count : 0), 0), steps: steps.slice(-ACTIVITY_STEPS), ended,
		...(partial ? { partial: true as const } : {}),
	};
}

type ReadItem = Exclude<ThreadItem, { kind: "tools" }> | (Extract<ThreadItem, { kind: "tools" }> & { steps: string[] });

function readItems(agent: string, output: string): { session?: string; size: number; found: boolean; items: ReadItem[] } {
	const lines = output.split("\n");
	const head = lines.find((l) => l.startsWith("== "));
	if (head === undefined || head === "== none") return { size: 0, found: false, items: [] };
	const [, file = "", size = "0"] = /^== (.*) (\d+)$/.exec(head) ?? [];
	const session = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(?:jsonl|db)$/.exec(file)?.[1] ?? /#(ses_[0-9A-Za-z]+)$/.exec(file)?.[1];
	// Claude's copies of the user's pictures by number ([Image #N] is N.png or N.jpg).
	const [, dir = "", names = ""] = /^== pictures (\/\S+)((?: \S+)*)$/.exec(lines.find((l) => l.startsWith("== pictures ")) ?? "") ?? [];
	const kept = new Map(names.split(" ").map((n) => /^(\d{1,6})\.(?:png|jpe?g|webp)$/i.exec(n)).filter((m) => m !== null).map((m) => [m![1]!, `${dir}/${m![0]}`]));
	const entries = lines.filter((l) => l.startsWith("{")).map((l) => { try { return JSON.parse(l); } catch { return undefined; } }).filter((e) => e && typeof e === "object");
	const items: ReadItem[] = [];
	// Words of one message (Claude writes a block a line) join; tool calls in a row fold into one count.
	let said: string | undefined;
	const you = (text: string, at: number | undefined, pictures: string[] = []) => {
		said = undefined;
		const t = yourWords(text);
		if (t !== "" || pictures.length > 0) items.push({ kind: "you", text: t, ...withAt(at), ...(pictures.length > 0 ? { pictures } : {}) });
	};
	const say = (text: string, at: number | undefined, final: boolean, id?: string) => {
		if (text.trim() === "") return;
		const last = items.at(-1);
		if (last?.kind === "said" && id !== undefined && said === id) { last.text += `\n\n${text.trim()}`; if (final) last.final = true; return; }
		said = id;
		items.push({ kind: "said", text: text.trim(), ...withAt(at), ...(final ? { final: true as const } : {}) });
	};
	const tool = (name: unknown, input: unknown, at: number | undefined) => {
		said = undefined;
		let last = items.at(-1);
		const n = typeof name === "string" && name !== "" ? name : "tool";
		if (last?.kind === "tools") { last.count++; last.steps.push(stepWords(name, input)); if (!last.names.includes(n)) last.names.push(n); }
		else items.push(last = { kind: "tools", count: 1, names: [n], steps: [stepWords(name, input)], ...withAt(at) });
		// A picture the agent read, of which its terminal shows a small copy.
		const read = n === "Read" ? (input as { file_path?: unknown } | undefined)?.file_path : undefined;
		if (typeof read === "string" && read.startsWith("/") && /\.(png|jpe?g|gif|webp)$/i.test(read)) last.pictures = [...(last.pictures ?? []).filter((p) => p !== read), read].slice(-8);
	};
	const user = (content: any, at: number | undefined) => {
		if (typeof content === "string") you(content, at);
		else if (Array.isArray(content)) {
			const words = content.filter((b) => b?.type === "text").map((b) => String(b.text ?? "")).join("\n\n");
			// A picture shown by its kept copy; one gone (the temporary folder cleared) stays a word.
			const images = content.filter((b) => b?.type === "image").length;
			const shown = [...words.matchAll(/\[Image #(\d+)\]/g)].slice(0, images).map((m) => kept.get(m[1]!)).filter((p): p is string => p !== undefined);
			const pictures = images - shown.length;
			const left = words.replace(/\[Image #\d+\]\s*/g, "");
			if (left.trim() !== "" || pictures > 0 || shown.length > 0) you(left + (pictures > 0 ? `${left.trim() ? "\n\n" : ""}[${pictures === 1 ? "a picture" : `${pictures} pictures`}]` : ""), at, shown);
		}
	};
	for (const e of entries) {
		const at = time(e.timestamp);
		if (agent === "claude") {
			if (e.isSidechain === true || e.isMeta === true || e.isCompactSummary === true) continue;
			const content = e.message?.content;
			// Words sent while a turn runs reach the agent inside it, and are kept only as this.
			if (e.type === "attachment" && e.attachment?.type === "queued_command") {
				if (e.attachment.commandMode === "prompt") user(e.attachment.prompt, at);
			} else if (e.type === "user") user(content, at);
			else if (e.type === "assistant" && Array.isArray(content)) {
				for (const b of content) {
					if (b?.type === "text") say(String(b.text ?? ""), at, e.message?.stop_reason === "end_turn", e.message?.id);
					else if (b?.type === "tool_use") tool(b.name, b.input, at);
				}
			}
		} else if (agent === "codex") {
			const p = e.payload;
			if (p?.type === "message" && Array.isArray(p.content)) {
				const text = p.content.filter((c: any) => c?.type === "input_text" || c?.type === "output_text").map((c: any) => String(c.text ?? "")).join("\n\n");
				if (p.role === "user") you(text, at);
				else if (p.role === "assistant") say(text, at, p.phase === "final_answer", p.id);
			} else if (p?.type === "custom_tool_call" || p?.type === "function_call") tool(p.name, p.arguments ?? p.input, at);
		} else if ((agent === "agy" || agent === "opencode") && e.type === agent) {
			// agy.ts and opencode.ts have already read their steps: the user's words, the model's (final when they end the
			// turn), tool calls.
			if (e.kind === "you" && typeof e.text === "string") you(e.text, at ?? time(e.at));
			else if (e.kind === "said" && typeof e.text === "string") say(e.text, time(e.at), e.final === true, typeof e.id === "string" ? e.id : undefined);
			else if (e.kind === "tool") tool(e.name, e.input, time(e.at));
		} else if (agent === "pi" && e.type === "message") {
			const m = e.message;
			const when = at ?? time(m?.timestamp);
			const content = Array.isArray(m?.content) ? m.content : typeof m?.content === "string" ? [{ type: "text", text: m.content }] : [];
			if (m?.role === "user") you(content.filter((b: any) => b?.type === "text").map((b: any) => String(b.text ?? "")).join("\n\n"), when);
			else if (m?.role === "assistant") {
				const lastText = content.findLastIndex((b: any) => b?.type === "text");
				content.forEach((b: any, i: number) => {
					if (b?.type === "text") say(String(b.text ?? ""), when, m.stopReason === "stop" && i === lastText, e.id);
					else if (b?.type === "toolCall") tool(b.name, b.arguments, when);
				});
			}
		}
	}
	return { ...(session ? { session } : {}), size: Number(size), found: true, items };
}

const withAt = (at: number | undefined) => (at !== undefined ? { at } : {});
