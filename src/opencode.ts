// OpenCode keeps every session in one SQLite file, ~/.local/share/opencode/opencode.db, which all of June's OpenCode
// accounts share (shared/harnesses.json); its session_message table holds a JSON row a message, the same JSON
// `opencode session export` prints. This reads one session's rows into JSON lines that the session readers (thread.ts,
// said.ts) take like the others' (Jon, 2026-12-14: show OpenCode sessions on the floor). Runs on the session's host as
// `june opencode-steps DB SESSION [--said]`, from their shell scripts. The file is many gigabytes; the rows are read by
// their (session_id, seq) index, so only that session's are touched.
//
// Read from OpenCode 2.5: a user row has text (and files it was given); an assistant row has content parts (text,
// reasoning, tool with name and state.input) and finish, "stop" when its words end the turn and "tool-calls" when they
// lead to tools. A row it cannot read is left out.
import { DatabaseSync } from "node:sqlite";

/** One message part as the session readers take it: the user's words, the model's, or a tool call. */
export type OpencodeLine =
	| { type: "opencode"; kind: "you"; text: string; at?: number }
	| { type: "opencode"; kind: "said"; text: string; at?: number; final: boolean; id: string }
	| { type: "opencode"; kind: "tool"; name: string; input: Record<string, string>; at?: number };

/** The most rows read from a session's end; older turns are left to its terminal. */
export const OPENCODE_ROWS = 4000;

// What of a tool's input says what it did (thread.ts stepWords): no patches, file contents or to-do lists.
const INPUT: Record<string, string> = { description: "description", filePath: "file_path", path: "path", pattern: "pattern", query: "query", command: "command", url: "url" };
const INPUT_TEXT = 400;

/** ROW, one of session_message's, as lines. */
export function opencodeLines(row: { seq: number; type: string; time: number; data: string }): OpencodeLine[] {
	let d: any;
	try {
		d = JSON.parse(row.data);
	} catch {
		return [];
	}
	if (d === null || typeof d !== "object") return [];
	const at = typeof d.time?.created === "number" ? d.time.created : row.time;
	const when = Number.isFinite(at) ? { at } : {};
	if (row.type === "user") {
		const files = Array.isArray(d.files) ? d.files.length : 0;
		const words = typeof d.text === "string" ? d.text : "";
		const text = words + (files > 0 ? `${words.trim() ? "\n\n" : ""}[${files === 1 ? "a file" : `${files} files`}]` : "");
		return text.trim() === "" ? [] : [{ type: "opencode", kind: "you", text, ...when }];
	}
	if (row.type !== "assistant" || !Array.isArray(d.content)) return [];
	const parts: any[] = d.content.filter((p: any) => p && typeof p === "object");
	const lastText = parts.findLastIndex((p) => p.type === "text" && typeof p.text === "string" && p.text.trim() !== "");
	return parts.flatMap((p, i): OpencodeLine[] => {
		if (p.type === "text" && typeof p.text === "string" && p.text.trim() !== "") return [{ type: "opencode", kind: "said", text: p.text, ...when, final: d.finish === "stop" && i === lastText, id: String(row.seq) }];
		if (p.type !== "tool") return [];
		const given = p.state?.input && typeof p.state.input === "object" ? p.state.input : {};
		const input: Record<string, string> = {};
		for (const [from, to] of Object.entries(INPUT)) if (typeof given[from] === "string" && given[from] !== "") input[to] = given[from].slice(0, INPUT_TEXT);
		return [{ type: "opencode", kind: "tool", name: typeof p.name === "string" && p.name !== "" ? p.name : "tool", input, ...when }];
	});
}

/** SESSION's messages in DB as lines, oldest first: its newest OPENCODE_ROWS, or with SAID only its last few turn-ending words. */
export function opencodeSteps(db: string, session: string, said = false): OpencodeLine[] {
	const store = new DatabaseSync(db, { readOnly: true });
	try {
		const rows = (said
			? store.prepare("SELECT seq, type, time_created AS time, data FROM session_message WHERE session_id = ? AND type = 'assistant' ORDER BY seq DESC LIMIT 40").all(session)
			: store.prepare("SELECT seq, type, time_created AS time, data FROM session_message WHERE session_id = ? ORDER BY seq DESC LIMIT ?").all(session, OPENCODE_ROWS)) as { seq: number; type: string; time: number; data: string }[];
		const lines = rows.reverse().flatMap((row) => (typeof row.data === "string" ? opencodeLines(row) : []));
		return said ? lines.filter((l) => l.kind === "said" && l.final).slice(-6) : lines;
	} finally {
		store.close();
	}
}

/** `june opencode-steps DB SESSION [--said]`: the session's messages, a JSON line each. Prints nothing when it cannot read them. */
export function opencodeStepsCommand(args: readonly string[]): number {
	const [db, session] = args.filter((a) => !a.startsWith("--"));
	if (db === undefined || session === undefined) {
		console.error("usage: june opencode-steps DB SESSION [--said]");
		return 2;
	}
	let lines: OpencodeLine[];
	try {
		lines = opencodeSteps(db, session, args.includes("--said"));
	} catch {
		return 0;
	}
	process.stdout.write(lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
	return 0;
}
