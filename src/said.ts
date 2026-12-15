// A session's last reply: what an agent said when its latest turn ended, read from the session file its harness writes,
// not its screen, so the whole message comes without tool calls or thinking. The boards carry it on each live worker
// for the floor, the terminal and the task sheet to show, copy and (later) speak. Read only when a session's status
// changes, in one call per host that greps each file for its turn-ending lines.

/** What a session said at the end of its latest finished turn, and when. */
export type Said = { text: string; at?: number };

/** One session to read: KEY names it in the output; Claude's PID finds its current session when /clear or a resume moved it. */
export type SaidAsk = { key: string; agent: string; session?: string; pid?: number };

/** Harnesses whose session files this reads. */
export const SAID_AGENTS: ReadonlySet<string> = new Set(["claude", "codex", "pi", "agy", "opencode"]);

/** The most of a reply the boards carry. */
export const SAID_MAX = 16_000;

const KEY = /^[A-Za-z0-9_.:/-]{1,64}$/;
/** A session ID: a UUID (Claude, Codex, pi, agy), or OpenCode's ses_ and letters and digits. */
export const SESSION_ID = /^(?:[0-9a-f-]{36}|ses_[0-9A-Za-z]{20,40})$/;
const SESSION = SESSION_ID;

/**
 * Shell lines that set f to the file of session $s of agent $a (claude, codex, pi, agy or opencode), or to nothing,
 * looked for in the harnesses' own folders and in June's account folders, which on some hosts keep their own. OpenCode
 * keeps every session in one database, which all its accounts share; f is that file when it holds anything. The program $p (its
 * PID, or 0) names its current session, so /clear, a resume or a session started by hand without a label still finds
 * its file: Claude's in sessions/PID.json, Codex's and agy's in the files it holds open.
 * A session of - finds nothing unless $p does. No single quote, for SSH's shell.
 */
export const SESSION_FILE = [
	"A=\"$HOME/.local/state/june/accounts\"",
	"f=",
	"if [ \"$a\" = claude ]; then",
	"for j in \"$HOME/.claude/sessions/$p.json\" \"$A\"/claude*/sessions/\"$p.json\"; do",
	"[ -f \"$j\" ] || continue",
	"c=$(sed -n \"s/.*\\\"sessionId\\\":\\\"\\([0-9a-f-]*\\)\\\".*/\\1/p\" \"$j\")",
	"[ -n \"$c\" ] && s=$c && break",
	"done",
	"fi",
	// Codex and agy name their session nowhere a terminal shows; their program does in the files it holds open. Codex
	// keeps its rollout open; agy its log, which names each conversation the user writes to. A label can be stale
	// when either starts a new session, so the program wins, as Claude's does.
	"if [ \"$p\" != 0 ] && [ -d /proc/$p/fd ]; then",
	"c=",
	"case $a in",
	"codex) c=$(ls -l /proc/$p/fd 2>/dev/null | sed -n \"s/.*rollout-.*-\\([0-9a-f]\\{8\\}-[0-9a-f]\\{4\\}-[0-9a-f]\\{4\\}-[0-9a-f]\\{4\\}-[0-9a-f]\\{12\\}\\)\\.jsonl$/\\1/p\" | head -n 1);;",
	"agy) l=$(ls -l /proc/$p/fd 2>/dev/null | sed -n \"s/.* -> \\(.*\\/cli-[0-9_]*\\.log\\)$/\\1/p\" | head -n 1)",
	"[ -n \"$l\" ] && c=$(grep -o \"Sending user message to conversation [0-9a-f-]\\{36\\}\" \"$l\" | tail -n 1 | sed \"s/.* //\");;",
	"esac",
	"[ -n \"$c\" ] && s=$c",
	"fi",
	"if [ \"$s\" != - ]; then",
	"case $a in",
	"claude) f=$(ls -t \"$HOME\"/.claude/projects/*/\"$s\".jsonl \"$A\"/claude*/projects/*/\"$s\".jsonl 2>/dev/null | head -n 1);;",
	"codex) f=$(ls -t \"$HOME\"/.codex/sessions/*/*/*/rollout-*-\"$s\".jsonl \"$A\"/codex*/sessions/*/*/*/rollout-*-\"$s\".jsonl 2>/dev/null | head -n 1);;",
	"agy) f=$(ls -t \"$HOME\"/.gemini/antigravity-cli/conversations/\"$s\".db \"$A\"/agy*/conversations/\"$s\".db 2>/dev/null | head -n 1);;",
	"opencode) [ -s \"$HOME/.local/share/opencode/opencode.db\" ] && f=$HOME/.local/share/opencode/opencode.db;;",
	"pi) f=$(ls -t \"$HOME\"/.pi/agent/sessions/*/*_\"$s\".jsonl \"$HOME\"/.local/state/pi/sessions/*/*_\"$s\".jsonl \"$A\"/pi*/sessions/*/*_\"$s\".jsonl 2>/dev/null | head -n 1);;",
	"esac",
	"fi",
];

/**
 * For each KEY AGENT SESSION PID argument group, "== KEY" and then the last few lines of that session's file
 * (SESSION_FILE) marking a turn's end; an agy conversation's steps come through `june agy-steps` (agy.ts), an OpenCode
 * session's through `june opencode-steps` (opencode.ts). Runs as
 * `sh -c SCRIPT sh ARGS...` here, under hc exec, or over SSH.
 */
export const SAID_SCRIPT = [
	"while [ $# -ge 4 ]; do",
	"k=$1; a=$2; s=$3; p=$4; shift 4",
	"echo \"== $k\"",
	...SESSION_FILE,
	"case $a in",
	"claude) m=\"\\\"stop_reason\\\":\\\"end_turn\\\"\";;",
	"codex) m=\"\\\"type\\\":\\\"task_complete\\\"\";;",
	"agy|opencode) m=\"\\\"final\\\":true\";;",
	"*) m=\"\\\"stopReason\\\":\\\"stop\\\"\";;",
	"esac",
	"if [ -z \"$f\" ]; then :; elif [ \"$a\" = agy ]; then june agy-steps \"$f\" --said 2>/dev/null | grep -F \"$m\" | tail -n 6; elif [ \"$a\" = opencode ]; then june opencode-steps \"$f\" \"$s\" --said 2>/dev/null | grep -F \"$m\" | tail -n 6; else grep -F \"$m\" \"$f\" | tail -n 6; fi",
	"done",
	"exit 0",
].join("\n");

/** The script's arguments for ASKS; one that is not safe to pass is left out. */
export function saidArgs(asks: readonly SaidAsk[]): string[] {
	return asks.filter((a) => KEY.test(a.key) && SAID_AGENTS.has(a.agent)).flatMap((a) => [
		a.key,
		a.agent,
		a.session !== undefined && SESSION.test(a.session) ? a.session : "-",
		a.pid !== undefined && Number.isInteger(a.pid) && a.pid > 0 ? String(a.pid) : "0",
	]);
}

/** The script's output read back: each key asked for, with its reply or undefined when its file holds none yet. */
export function parseSaid(output: string, agents: ReadonlyMap<string, string>): Map<string, Said | undefined> {
	const out = new Map<string, Said | undefined>();
	let key: string | undefined;
	let lines: string[] = [];
	const flush = () => { if (key !== undefined) out.set(key, lastSaid(agents.get(key) ?? "", lines)); };
	for (const line of output.split("\n")) {
		if (line.startsWith("== ")) { flush(); key = line.slice(3).trim(); lines = []; }
		else if (line.startsWith("{")) lines.push(line);
	}
	flush();
	return out;
}

const time = (value: unknown): number | undefined => {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	const t = typeof value === "string" ? Date.parse(value) : NaN;
	return Number.isFinite(t) ? t : undefined;
};

const texts = (content: unknown): string[] =>
	Array.isArray(content) ? content.filter((c) => c?.type === "text" && typeof c.text === "string").map((c) => c.text as string) : [];

const cut = (text: string): string => (text.length > SAID_MAX ? `${text.slice(0, SAID_MAX - 1)}…` : text);

/** AGENT's latest finished reply among a session file's turn-ending LINES, oldest first. */
export function lastSaid(agent: string, lines: readonly string[]): Said | undefined {
	const entries = lines.map((l) => { try { return JSON.parse(l); } catch { return undefined; } }).filter((e) => e && typeof e === "object");
	if (agent === "codex") {
		for (let i = entries.length - 1; i >= 0; i--) {
			const e = entries[i];
			const text = e.payload?.type === "task_complete" ? e.payload.last_agent_message : undefined;
			if (typeof text === "string" && text.trim() !== "") return { text: cut(text.trim()), ...withAt(time(e.timestamp)) };
		}
		return undefined;
	}
	if (agent === "claude") {
		// One message's blocks come as one line each; its words are the text blocks of the lines with its id.
		const ends = entries.filter((e) => e.type === "assistant" && e.isSidechain !== true && e.message?.stop_reason === "end_turn" && texts(e.message.content).length > 0);
		const last = ends.at(-1);
		if (last === undefined) return undefined;
		const id = last.message.id;
		const parts = id === undefined ? texts(last.message.content) : ends.filter((e) => e.message.id === id).flatMap((e) => texts(e.message.content));
		const text = parts.join("\n\n").trim();
		return text === "" ? undefined : { text: cut(text), ...withAt(time(last.timestamp)) };
	}
	if (agent === "agy" || agent === "opencode") {
		const last = entries.findLast((e) => e.type === agent && e.kind === "said" && e.final === true && typeof e.text === "string" && e.text.trim() !== "");
		return last === undefined ? undefined : { text: cut(last.text.trim()), ...withAt(time(last.at)) };
	}
	if (agent === "pi") {
		for (let i = entries.length - 1; i >= 0; i--) {
			const e = entries[i];
			if (e.type !== "message" || e.message?.role !== "assistant" || e.message.stopReason !== "stop") continue;
			const text = texts(e.message.content).join("\n\n").trim();
			if (text !== "") return { text: cut(text), ...withAt(time(e.timestamp) ?? time(e.message.timestamp)) };
		}
	}
	return undefined;
}

const withAt = (at: number | undefined) => (at !== undefined ? { at } : {});
