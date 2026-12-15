// Antigravity (agy) keeps each conversation as SQLite, conversations/ID.db, one protobuf row a step, not as JSON lines
// the way Claude, Codex and pi do. This reads its steps into JSON lines that the session readers (thread.ts, said.ts)
// take like the others' (Jon, 2026-12-14: show agy sessions on the floor). Runs on the session's host as
// `june agy-steps FILE [--said]`, from their shell scripts.
//
// The field numbers are agy's own and undocumented, read from its conversations (antigravity-cli 1.5): a step's type
// is field 1; 5.1 holds when it was made, as seconds (1) and nanoseconds (2). Type 14 is the user's words, at 19.3.1;
// type 15 the model's turn, whose words, when it has any, are at 20.1 and end the turn (a turn's other model steps
// only lead to tool calls); type 132 a tool call, at 140.2.3: its verb (5), tool (7), agy's own line for it (9.1), the
// file it read (9.2.1) and the command it ran (10.3.1). A step it cannot read is left out, so a change in agy's format
// leaves the floor with less to show, never wrong words.
import { DatabaseSync } from "node:sqlite";

/** One step as the session readers take it: the user's words, the model's, or a tool call. */
export type AgyLine =
	| { type: "agy"; kind: "you"; text: string; at?: number }
	| { type: "agy"; kind: "said"; text: string; at?: number; final: boolean; id: string }
	| { type: "agy"; kind: "tool"; name: string; input: { description?: string; file_path?: string; command?: string }; at?: number };

type Field = number | Uint8Array;

/** The fields of one protobuf message, in order; undefined when BYTES is not one. */
export function protoFields(bytes: Uint8Array): [number, Field][] | undefined {
	const out: [number, Field][] = [];
	let i = 0;
	const varint = (): number | undefined => {
		let value = 0;
		let scale = 1;
		for (let n = 0; n < 10; n++) {
			if (i >= bytes.length) return undefined;
			const b = bytes[i++]!;
			value += (b & 0x7f) * scale;
			if (b < 0x80) return value;
			scale *= 128;
		}
		return undefined;
	};
	while (i < bytes.length) {
		const key = varint();
		if (key === undefined || key < 8) return undefined;
		const field = Math.floor(key / 8);
		switch (key % 8) {
			case 0: {
				const v = varint();
				if (v === undefined) return undefined;
				out.push([field, v]);
				break;
			}
			case 1: i += 8; break;
			case 5: i += 4; break;
			case 2: {
				const n = varint();
				if (n === undefined || i + n > bytes.length) return undefined;
				out.push([field, bytes.subarray(i, i + n)]);
				i += n;
				break;
			}
			default: return undefined;
		}
		if (i > bytes.length) return undefined;
	}
	return out;
}

/** The first value at PATH, a field number at each level, in BYTES. */
export function protoAt(bytes: Uint8Array, ...path: number[]): Field | undefined {
	let at: Field = bytes;
	for (const field of path) {
		if (typeof at === "number") return undefined;
		const found: [number, Field] | undefined = protoFields(at)?.find(([f]) => f === field);
		if (found === undefined) return undefined;
		at = found[1];
	}
	return at;
}

const decoder = new TextDecoder("utf-8", { fatal: true });

/** The text at PATH in BYTES, or undefined when there is none or it is not UTF-8. */
export function protoText(bytes: Uint8Array, ...path: number[]): string | undefined {
	const at = protoAt(bytes, ...path);
	if (at === undefined || typeof at === "number") return undefined;
	try {
		return decoder.decode(at);
	} catch {
		return undefined;
	}
}

/** When a step was made, in Unix milliseconds. */
function madeAt(payload: Uint8Array): number | undefined {
	const seconds = protoAt(payload, 5, 1, 1);
	const nanos = protoAt(payload, 5, 1, 2);
	return typeof seconds === "number" ? seconds * 1000 + (typeof nanos === "number" ? Math.floor(nanos / 1e6) : 0) : undefined;
}

/** A finished step's statuses; others are still being written. */
const DONE = new Set([3, 5]);

/** STEP, a row of the steps table, as a line, or undefined when it holds nothing the readers show. */
export function agyLine(step: { idx: number; type: number; status: number; payload: Uint8Array }): AgyLine | undefined {
	const at = madeAt(step.payload);
	const when = at === undefined ? {} : { at };
	if (step.type === 14) {
		const text = protoText(step.payload, 19, 3, 1);
		return text === undefined || text.trim() === "" ? undefined : { type: "agy", kind: "you", text, ...when };
	}
	if (step.type === 15) {
		const text = protoText(step.payload, 20, 1);
		return text === undefined || text.trim() === "" ? undefined : { type: "agy", kind: "said", text, ...when, final: DONE.has(step.status), id: String(step.idx) };
	}
	if (step.type === 132) {
		const call = protoAt(step.payload, 140, 2, 3);
		if (call === undefined || typeof call === "number") return undefined;
		const name = protoText(call, 7) || protoText(call, 5) || "tool";
		const description = protoText(call, 9, 1);
		const file = protoText(call, 9, 2, 1)?.replace(/^file:\/\//, "");
		const command = protoText(call, 10, 3, 1);
		const input = {
			...(description ? { description } : {}),
			...(file ? { file_path: decodeURIComponent(file) } : {}),
			...(command ? { command } : {}),
		};
		return { type: "agy", kind: "tool", name: name === "files" && file ? "read" : name, input, ...when };
	}
	return undefined;
}

/** The most steps read from a conversation's end; older turns are left to its terminal. */
export const AGY_STEPS = 4000;

/**
 * FILE's steps as lines, oldest first: its newest AGY_STEPS, or with SAID only its last few turn-ending words. Opened
 * read-only beside agy, which keeps writing it.
 */
export function agySteps(file: string, said = false): AgyLine[] {
	const db = new DatabaseSync(file, { readOnly: true });
	try {
		const rows = (said
			? db.prepare("SELECT idx, step_type AS type, status, step_payload AS payload FROM steps WHERE step_type = 15 ORDER BY idx DESC LIMIT 40").all()
			: db.prepare("SELECT idx, step_type AS type, status, step_payload AS payload FROM steps WHERE step_type IN (14, 15, 132) ORDER BY idx DESC LIMIT ?").all(AGY_STEPS)) as { idx: number; type: number; status: number; payload: Uint8Array | null }[];
		const lines: AgyLine[] = [];
		for (const row of rows.reverse()) {
			if (!(row.payload instanceof Uint8Array)) continue;
			const line = agyLine({ idx: row.idx, type: row.type, status: row.status, payload: row.payload });
			if (line !== undefined && (!said || (line.kind === "said" && line.final))) lines.push(line);
		}
		return said ? lines.slice(-6) : lines;
	} finally {
		db.close();
	}
}

/** `june agy-steps FILE [--said]`: FILE's steps, a JSON line each. Prints nothing for a file it cannot read. */
export function agyStepsCommand(args: readonly string[]): number {
	const file = args.find((a) => !a.startsWith("--"));
	if (file === undefined) {
		console.error("usage: june agy-steps FILE [--said]");
		return 2;
	}
	let lines: AgyLine[];
	try {
		lines = agySteps(file, args.includes("--said"));
	} catch {
		return 0;
	}
	process.stdout.write(lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
	return 0;
}
