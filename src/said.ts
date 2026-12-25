// A session's last reply: what an agent said when its latest turn ended, read from the session file its harness writes,
// not its screen, so the whole message comes without tool calls or thinking. The boards carry it on each live worker
// for the floor, the terminal and the task sheet to show, copy and (later) speak. Read only when a session's status
// changes, in one call per host that greps each file for its turn-ending lines.

import { readFileSync } from "node:fs";

/**
 * What a session said at the end of its latest finished turn, and when; MODEL is the one that did the turn, as its
 * harness names it (Claude's "claude-opus-5-5", Codex's "gpt-6.3-astra", pi's "openai-codex/gpt-6.1-terra").
 */
export type Said = { text: string; at?: number; model?: string };

/**
 * A session's latest turn that ended on its account's usage limit rather than a reply: when (AT), what the harness said
 * (TEXT), and UNTIL, when it says the limit resets, where it says so (Claude's "resets 3:10pm (America/Edmonton)",
 * Codex's "try again at 11:40 PM").
 */
export type Limit = { at: number; until?: number; text: string };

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
 * Shell lines that set f to the file of session $s of agent $a, or to nothing, and $s to the session the program $p (its
 * PID, or 0) is at now: org/bin/session-file.sh, the lookup herdr-link and the dispatcher use too. Without its
 * comments, so it holds no single quote, for SSH's shell.
 */
export const SESSION_FILE = readFileSync(new URL("../org/bin/session-file.sh", import.meta.url), "utf8").split("\n").filter((l) => l !== "" && !l.startsWith("#"));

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
	"l=",
	"case $a in",
	"claude) m=\"\\\"stop_reason\\\":\\\"end_turn\\\"\"; l=\"\\\"error\\\":\\\"rate_limit\\\"\";;",
	"codex) m=\"\\\"type\\\":\\\"task_complete\\\"\"; l=\"\\\"type\\\":\\\"turn_context\\\"\";;",
	"agy|opencode) m=\"\\\"final\\\":true\";;",
	"*) m=\"\\\"stopReason\\\":\\\"stop\\\"\";;",
	"esac",
	// Claude's usage limit ends a turn without end_turn: its lines come too, so the last turn's end says which it was.
	// Codex's turn context comes with its turn ends, for the model that did the turn.
	"[ -n \"$l\" ] || l=$m",
	"if [ -z \"$f\" ]; then :; elif [ \"$a\" = agy ]; then june agy-steps \"$f\" --said 2>/dev/null | grep -F \"$m\" | tail -n 6; elif [ \"$a\" = opencode ]; then june opencode-steps \"$f\" \"$s\" --said 2>/dev/null | grep -F \"$m\" | tail -n 6; else grep -F -e \"$m\" -e \"$l\" \"$f\" | tail -n 6; fi",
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

/** The script's output split by key: each key asked for, with its file's turn-ending lines, oldest first. */
function sections(output: string): Map<string, string[]> {
	const out = new Map<string, string[]>();
	let lines: string[] | undefined;
	for (const line of output.split("\n")) {
		if (line.startsWith("== ")) out.set(line.slice(3).trim(), (lines = []));
		else if (lines !== undefined && line.startsWith("{")) lines.push(line);
	}
	return out;
}

/** The script's output read back: each key asked for, with its reply or undefined when its file holds none yet. */
export function parseSaid(output: string, agents: ReadonlyMap<string, string>): Map<string, Said | undefined> {
	return new Map([...sections(output)].map(([key, lines]) => [key, lastSaid(agents.get(key) ?? "", lines)]));
}

/** The script's output read back for limits: each key whose session's latest turn ended on its usage limit. */
export function parseLimits(output: string, agents: ReadonlyMap<string, string>): Map<string, Limit> {
	const out = new Map<string, Limit>();
	for (const [key, lines] of sections(output)) {
		const limit = lastLimit(agents.get(key) ?? "", lines);
		if (limit) out.set(key, limit);
	}
	return out;
}

/** A session file's timestamp in ms, from a number or a date string. */
export const time = (value: unknown): number | undefined => {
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
			if (typeof text === "string" && text.trim() !== "") {
				const model = entries.slice(0, i).findLast((c) => c.type === "turn_context")?.payload?.model;
				return { text: cut(text.trim()), ...withAt(time(e.timestamp)), ...withModel(model) };
			}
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
		return text === "" ? undefined : { text: cut(text), ...withAt(time(last.timestamp)), ...withModel(last.message.model) };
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
			const model = typeof e.message.provider === "string" && typeof e.message.model === "string" ? `${e.message.provider}/${e.message.model}` : undefined;
			if (text !== "") return { text: cut(text), ...withAt(time(e.timestamp) ?? time(e.message.timestamp)), ...withModel(model) };
		}
	}
	return undefined;
}

const withAt = (at: number | undefined) => (at !== undefined ? { at } : {});
const withModel = (model: unknown) => (typeof model === "string" && /^[A-Za-z0-9._:/@-]{1,100}$/.test(model) ? { model } : {});

/** AGENT's latest turn among LINES, oldest first, when it ended on the account's usage limit; undefined otherwise. */
export function lastLimit(agent: string, lines: readonly string[]): Limit | undefined {
	const entries = lines.map((l) => { try { return JSON.parse(l); } catch { return undefined; } }).filter((e) => e && typeof e === "object");
	if (agent === "claude") {
		const ends = entries.filter((e) => e.type === "assistant" && e.isSidechain !== true && ((e.message?.stop_reason === "end_turn" && texts(e.message.content).length > 0) || (e.isApiErrorMessage === true && e.error === "rate_limit")));
		const last = ends.at(-1);
		if (last === undefined || last.isApiErrorMessage !== true) return undefined;
		const text = texts(last.message?.content).join(" ").trim();
		const at = time(last.timestamp);
		if (!/hit your .*limit/i.test(text) || at === undefined) return undefined;
		const until = resetTime(text, at);
		return { at, text: text.slice(0, 300), ...(until !== undefined ? { until } : {}) };
	}
	if (agent === "codex") {
		const last = entries.findLast((e) => e.payload?.type === "task_complete");
		const error = last?.payload?.error;
		if (error?.codex_error_info !== "usage_limit_exceeded" || typeof error.message !== "string") return undefined;
		const at = time(last.timestamp);
		if (at === undefined) return undefined;
		const until = resetTime(error.message, at);
		return { at, text: error.message.slice(0, 300), ...(until !== undefined ? { until } : {}) };
	}
	return undefined;
}

const MONTH = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** The wall-clock parts of epoch AT in time zone ZONE (undefined: this machine's). */
function partsIn(at: number, zone: string | undefined): { y: number; mo: number; d: number; h: number; mi: number } {
	const f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
	const p = Object.fromEntries(f.formatToParts(new Date(at)).map((x) => [x.type, Number(x.value)]));
	return { y: p.year!, mo: p.month! - 1, d: p.day!, h: p.hour! % 24, mi: p.minute! };
}

/** Epoch of wall-clock Y-MO(0-based)-D H:MI in ZONE; days past a month's end roll over, as Date.UTC does. */
function zoned(y: number, mo: number, d: number, h: number, mi: number, zone: string | undefined): number {
	const want = Date.UTC(y, mo, d, h, mi);
	let at = want;
	for (let i = 0; i < 3; i++) {
		const p = partsIn(at, zone);
		const shown = Date.UTC(p.y, p.mo, p.d, p.h, p.mi);
		if (shown === want) return at;
		at += want - shown;
	}
	return at;
}

/**
 * When a usage-limit message written at AT says the limit resets, or undefined when it does not say. Claude names a
 * clock time, with a date when it is not today, and its zone: "resets 3:10pm (America/Edmonton)", "resets Dec 14,
 * 7pm (America/Edmonton)". Codex names one in this machine's zone, "try again at 11:40 PM" or "at Dec 20th, 2026
 * 3:05 PM", or a wait, "try again in 2 days 3 hours 5 minutes". A time with no date is its next after AT.
 */
export function resetTime(text: string, at: number): number | undefined {
	const claude = /resets (?:([A-Za-z]{3})[a-z]* (\d{1,2}), )?(\d{1,2})(?::(\d{2}))?\s*([ap]m)\b(?:\s*\(([^)]+)\))?/i.exec(text);
	const codex = /try again at (?:([A-Za-z]{3})[a-z]* (\d{1,2})(?:st|nd|rd|th)?,? (\d{4}),? )?(\d{1,2}):(\d{2})\s*([ap]m)\b/i.exec(text);
	const wait = /try again in ((?:\d+ (?:days?|hours?|minutes?|seconds?)[ ,and]*)+)/i.exec(text);
	if (wait) {
		const unit: Record<string, number> = { day: 86_400_000, hour: 3_600_000, minute: 60_000, second: 1_000 };
		let ms = 0;
		for (const [, n, u] of wait[1]!.matchAll(/(\d+) (day|hour|minute|second)/gi)) ms += Number(n) * unit[u!.toLowerCase()]!;
		return ms > 0 ? at + ms : undefined;
	}
	const found = claude ? { month: claude[1], day: claude[2], year: undefined, hour: claude[3]!, minute: claude[4] ?? "0", half: claude[5]!, zone: claude[6] } : codex ? { month: codex[1], day: codex[2], year: codex[3], hour: codex[4]!, minute: codex[5]!, half: codex[6]!, zone: undefined } : undefined;
	if (!found) return undefined;
	let zone = found.zone?.trim() || undefined;
	try { if (zone) new Intl.DateTimeFormat("en-US", { timeZone: zone }); } catch { zone = undefined; }
	const clock = Number(found.hour);
	const minute = Number(found.minute);
	if (clock < 1 || clock > 12 || minute > 59) return undefined;
	const hour = clock % 12 + (found.half.toLowerCase() === "pm" ? 12 : 0);
	const now = partsIn(at, zone);
	if (found.month !== undefined) {
		const month = MONTH.indexOf(found.month.slice(0, 3).toLowerCase());
		if (month < 0) return undefined;
		let year = found.year !== undefined ? Number(found.year) : now.y;
		const day = Number(found.day);
		let when = zoned(year, month, day, hour, minute, zone);
		if (found.year === undefined && when < at - 86_400_000) when = zoned(++year, month, day, hour, minute, zone);
		// Only a time without a date can roll into the next month.
		return day >= 1 && day <= new Date(Date.UTC(year, month + 1, 0)).getUTCDate() ? when : undefined;
	}
	const today = zoned(now.y, now.mo, now.d, hour, minute, zone);
	return today > at - 60_000 ? today : zoned(now.y, now.mo, now.d + 1, hour, minute, zone);
}
