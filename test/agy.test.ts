import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { agySteps, protoFields } from "../src/agy.ts";
import { lastLimit, lastSaid, parseSaid, resetTime, SAID_SCRIPT, saidArgs } from "../src/said.ts";
import { parseActivity, parseThread, THREAD_SCRIPT, threadArgs } from "../src/thread.ts";
import { tempDir } from "./helpers.ts";

const AGY = "0a1b2c3d-0000-4000-8000-0000000000a9";

// A protobuf encoder for fixtures in the shape antigravity-cli 1.5 writes (agy.ts names the fields).
type Value = number | string | Uint8Array | Value[][];
const varint = (n: number): number[] => { const out: number[] = []; do { let b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 128; out.push(b); } while (n > 0); return out; };
function msg(...fields: [number, Value][]): Uint8Array {
	const out: number[] = [];
	for (const [f, v] of fields) {
		if (typeof v === "number") { out.push(...varint(f * 8), ...varint(v)); continue; }
		const bytes = typeof v === "string" ? new TextEncoder().encode(v) : v instanceof Uint8Array ? v : msg(...(v as [number, Value][]));
		out.push(...varint(f * 8 + 2), ...varint(bytes.length), ...bytes);
	}
	return Uint8Array.from(out);
}
const at = (s: number): [number, Value] => [5, [[1, [[1, s], [2, 500_000_000]]], [12, "a-step-id"]] as Value[][]];
const you = (s: number, text: string) => msg([1, 14], at(s), [19, [[3, [[1, text]]]] as Value[][]]);
const model = (s: number, text?: string) => msg([1, 15], at(s), [20, [...(text === undefined ? [] : [[1, text]]), [15, "response-id"]] as Value[][]]);
const tool = (s: number, call: [number, Value][]) => msg([1, 132], at(s), [140, [[2, [[3, call]]]] as Value[][]]);

async function conversation(dir: string): Promise<string> {
	const file = join(dir, `${AGY}.db`);
	const db = new DatabaseSync(file);
	db.exec("CREATE TABLE steps (idx integer, step_type integer NOT NULL DEFAULT 0, status integer NOT NULL DEFAULT 0, has_subtrajectory numeric NOT NULL DEFAULT false, metadata blob, error_details blob, permissions blob, task_details blob, render_info blob, step_payload blob, step_format integer NOT NULL DEFAULT 0, PRIMARY KEY (idx))");
	const add = db.prepare("INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, ?, ?)");
	const steps: [number, number, Uint8Array | null][] = [
		[14, 5, you(1000, "Check the mail for Taza.")],
		[15, 5, model(1001)],
		[132, 5, tool(1002, [[5, "Ran"], [6, "terminal"], [7, "terminal"], [9, [[1, "check recent Taza emails"]]], [10, [[3, [[1, "notmuch search taza"], [2, "/work"], [4, "thread:1 Robert"]]]]]])],
		[132, 5, tool(1003, [[5, "Analyzed"], [6, "description"], [7, "files"], [9, [[2, [[1, "file:///work/taza%20rfq.org"], [2, 1]]]]]])],
		[23, 3, msg([1, 23], at(1004))],
		[15, 5, model(1005, "Robert forwarded the **RFQ** on Friday.")],
		[14, 3, you(1010, "And the deadline?")],
		[15, 3, model(1011)],
		[132, 7, tool(1012, [[5, "Ran"], [7, "terminal"], [10, [[3, [[1, "rg deadline"]]]]]])],
		[15, 3, model(1013, "Tuesday at noon.")],
		[101, 5, msg([1, 101], at(1014))],
		[14, 5, Uint8Array.from([0xff, 0xff, 0xff])],
		[14, 5, null],
		[14, 5, you(1020, "Draft the reply.")],
		[15, 2, model(1021, "Drafting…")],
	];
	steps.forEach(([type, status, payload], idx) => add.run(idx, type, status, payload));
	db.close();
	return file;
}

test("protobuf fields read as written, and anything else is not a message", () => {
	assert.deepEqual(protoFields(msg([1, 300], [2, "hi"]))?.map(([f, v]) => [f, typeof v === "number" ? v : new TextDecoder().decode(v)]), [[1, 300], [2, "hi"]]);
	for (const bad of [[0xff], [0x0a, 0x05, 0x61], [0x0b]]) assert.equal(protoFields(Uint8Array.from(bad)), undefined);
});

test("an agy conversation reads into the user's words, agy's and its tool calls, leaving out what it cannot read", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const file = await conversation(tmp.dir);
	const lines = agySteps(file);
	assert.deepEqual(lines.map((l) => l.kind === "tool" ? `tool ${l.name} ${JSON.stringify(l.input)}` : `${l.kind} ${l.text}${l.kind === "said" ? ` ${l.final}` : ""}`), [
		"you Check the mail for Taza.",
		'tool terminal {"description":"check recent Taza emails","command":"notmuch search taza"}',
		'tool read {"file_path":"/work/taza rfq.org"}',
		"said Robert forwarded the **RFQ** on Friday. true",
		"you And the deadline?",
		'tool terminal {"command":"rg deadline"}',
		"said Tuesday at noon. true",
		"you Draft the reply.",
		"said Drafting… false",
	]);
	assert.equal(lines[0]!.at, 1_000_500, "when each step was made, in milliseconds");
	assert.deepEqual(agySteps(file, true).map((l) => l.kind === "said" && l.text), ["Robert forwarded the **RFQ** on Friday.", "Tuesday at noon."], "only finished turns' words");
	const output = [`== ${file} 0`, ...lines.map((l) => JSON.stringify(l))].join("\n");
	const thread = parseThread("agy", output);
	assert.equal(thread.session, AGY);
	assert.deepEqual(thread.items.map((i) => i.kind === "tools" ? `tools ${i.count} ${i.names.join(",")}` : `${i.kind} ${i.text}`), [
		"you Check the mail for Taza.", "tools 2 terminal,read", "said Robert forwarded the **RFQ** on Friday.", "you And the deadline?", "tools 1 terminal", "said Tuesday at noon.", "you Draft the reply.", "said Drafting…",
	]);
	const activity = parseActivity("agy", output);
	assert.deepEqual([activity.ended, activity.count, activity.steps.map((s) => s.text)], [false, 0, ["Drafting…"]], "the newest turn is still being written");
	const before = parseActivity("agy", [`== ${file} 0`, ...lines.slice(0, 7).map((l) => JSON.stringify(l))].join("\n"));
	assert.deepEqual([before.ended, before.count, before.steps.map((s) => s.text)], [true, 1, ["Running rg deadline"]]);
	assert.deepEqual(lastSaid("agy", lines.map((l) => JSON.stringify(l))), { text: "Tuesday at noon.", at: 1_013_500 });
	assert.equal(lastSaid("agy", ["not json", JSON.stringify({ type: "agy", kind: "said", text: "x", final: false })]), undefined);
	// A file that is not a conversation gives nothing rather than failing.
	await writeFile(join(tmp.dir, "junk.db"), "not sqlite");
	assert.throws(() => agySteps(join(tmp.dir, "junk.db")));
});

test("the session scripts find an agy conversation in its account folder and read it through june agy-steps", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const folder = join(home, ".local/state/june/accounts/agy1/conversations");
	await mkdir(folder, { recursive: true });
	await conversation(folder);
	// The june on the session's host, here this checkout's CLI.
	const bin = join(home, "bin");
	await mkdir(bin);
	await writeFile(join(bin, "june"), `#!/bin/sh\nexec ${process.execPath} --disable-warning=ExperimentalWarning ${join(process.cwd(), "src/cli.ts")} "$@"\n`);
	await chmod(join(bin, "june"), 0o755);
	const env = { PATH: `${bin}:${process.env.PATH}`, HOME: home };
	const out = execFileSync("sh", ["-c", THREAD_SCRIPT, "sh", ...threadArgs("agy", AGY, undefined)!], { encoding: "utf8", env });
	assert.match(out.split("\n")[0]!, new RegExp(`^== .*/agy1/conversations/${AGY}\\.db 0$`), "its size says nothing about what it holds");
	const thread = parseThread("agy", out);
	assert.deepEqual([thread.items.length, thread.earlier, (() => { const last = thread.items.at(-1); return last?.kind === "said" ? last.text : undefined; })()], [8, false, "Drafting…"]);
	const asks = [{ key: "t1", agent: "agy", session: AGY }, { key: "t2", agent: "agy", session: "0a1b2c3d-0000-4000-8000-000000000000" }];
	const said = parseSaid(execFileSync("sh", ["-c", SAID_SCRIPT, "sh", ...saidArgs(asks)], { encoding: "utf8", env }), new Map(asks.map((a) => [a.key, a.agent])));
	assert.deepEqual([...said].map(([k, v]) => [k, v?.text]), [["t1", "Tuesday at noon."], ["t2", undefined]]);
});

test("a Codex or agy session with no label is found by its program, from the files it holds open", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const CODEX = "0a1b2c3d-0000-4000-8000-00000000c0de";
	const rollout = join(home, `.codex/sessions/2026/12/14/rollout-2026-12-14T10-00-00-${CODEX}.jsonl`);
	await mkdir(join(home, ".codex/sessions/2026/12/14"), { recursive: true });
	await writeFile(rollout, JSON.stringify({ timestamp: "2026-12-14T10:00:00Z", type: "event_msg", payload: { type: "task_complete", last_agent_message: "Codex, found by its process." } }) + "\n");
	const conversations = join(home, ".gemini/antigravity-cli/conversations");
	await mkdir(conversations, { recursive: true });
	await conversation(conversations);
	// agy's log names each conversation the user writes to; the newest is its own.
	const log = join(home, ".gemini/antigravity-cli/cli-20261214_100000.log");
	await writeFile(log, `I1214 Sending user message to conversation 0a1b2c3d-0000-4000-8000-000000000001\nI1214 Sending user message to conversation ${AGY}\n`);
	const { spawn } = await import("node:child_process");
	const hold = (file: string) => spawn("sh", ["-c", "exec 3<\"$1\"; exec sleep 30", "sh", file], { stdio: "ignore" });
	const codex = hold(rollout);
	const agy = hold(log);
	t.after(() => { codex.kill(); agy.kill(); });
	await new Promise((r) => setTimeout(r, 300));
	const bin = join(home, "bin");
	await mkdir(bin);
	await writeFile(join(bin, "june"), `#!/bin/sh\nexec ${process.execPath} --disable-warning=ExperimentalWarning ${join(process.cwd(), "src/cli.ts")} "$@"\n`);
	await chmod(join(bin, "june"), 0o755);
	const asks = [
		{ key: "t1", agent: "codex", pid: codex.pid },
		{ key: "t2", agent: "agy", pid: agy.pid },
		{ key: "t3", agent: "codex", pid: agy.pid },
		{ key: "t4", agent: "agy", session: "0a1b2c3d-0000-4000-8000-000000000002", pid: agy.pid },
	];
	const out = execFileSync("sh", ["-c", SAID_SCRIPT, "sh", ...saidArgs(asks)], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, HOME: home } });
	assert.deepEqual([...parseSaid(out, new Map(asks.map((a) => [a.key, a.agent])))].map(([k, v]) => [k, v?.text]), [
		["t1", "Codex, found by its process."],
		["t2", "Tuesday at noon."],
		["t3", undefined],
		["t4", "Tuesday at noon."],
	], "a program that holds no rollout finds nothing, and the program beats a stale label");
});

test("a Codex that hides its open files is found by the lock it holds, in its own account's store, past a made-up label", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const [OWN, CHILD, STALE] = ["01a27abc-8e20-7700-b1a3-7a98a13280f4", "01a27abd-0000-7000-8000-00000000c41d", "b645268c-7e00-45a3-a1dc-f2e0881f0c52"];
	// As on cog (2026-12-15): codex2 ran before ~/.codex had sessions to share, so it keeps its own.
	const account = join(home, ".local/state/june/accounts/codex2");
	const day = join(account, "sessions/2026/12/15");
	const locks = join(account, "thread-writer-locks");
	await mkdir(day, { recursive: true });
	await mkdir(locks);
	const j = (o: unknown) => JSON.stringify(o) + "\n";
	const rollout = async (id: string, words: string, meta: object) => writeFile(join(day, `rollout-2026-12-15T11-25-07-${id}.jsonl`),
		j({ type: "session_meta", payload: { id, ...meta } }) + j({ timestamp: "2026-12-15T17:31:00Z", type: "event_msg", payload: { type: "task_complete", last_agent_message: words } }));
	await rollout(OWN, "Ready for review on cog.", {});
	// A subagent's rollout, written since, is not the session on the screen.
	await rollout(CHILD, "A subagent's answer.", { parent_thread_id: OWN });
	const { utimes } = await import("node:fs/promises");
	await utimes(join(day, `rollout-2026-12-15T11-25-07-${OWN}.jsonl`), new Date(1_000_000), new Date(1_000_000));
	for (const id of [OWN, CHILD]) await writeFile(join(locks, `${id}.lock`), "");
	const { spawn } = await import("node:child_process");
	const codex = spawn("flock", ["-F", join(locks, `${CHILD}.lock`), "flock", "-F", join(locks, `${OWN}.lock`), "sleep", "30"], { stdio: "ignore" });
	t.after(() => { codex.kill(); });
	await new Promise((r) => setTimeout(r, 300));
	const asks = [{ key: "t1", agent: "codex", session: STALE, pid: codex.pid }, { key: "t2", agent: "codex", session: STALE }, { key: "t3", agent: "codex", session: OWN }];
	const env = { PATH: process.env.PATH, HOME: home };
	const said = parseSaid(execFileSync("sh", ["-c", SAID_SCRIPT, "sh", ...saidArgs(asks)], { encoding: "utf8", env }), new Map(asks.map((a) => [a.key, a.agent])));
	assert.deepEqual([...said].map(([k, v]) => [k, v?.text]), [["t1", "Ready for review on cog."], ["t2", undefined], ["t3", "Ready for review on cog."]]);
	const read = (session: string, pid?: number) => parseThread("codex", execFileSync("sh", ["-c", THREAD_SCRIPT, "sh", ...threadArgs("codex", session, pid)!], { encoding: "utf8", env }));
	assert.equal(read(STALE, codex.pid).session, OWN);
	assert.equal(read(STALE).missing, "file", "a session with no file says so");
	assert.ok(!THREAD_SCRIPT.includes("'") && !SAID_SCRIPT.includes("'"), "SSH passes the scripts in single quotes");
});

test("a turn that ended on the account's usage limit says so, with when it resets", () => {
	const at = Date.parse("2026-12-19T06:50:00Z");
	const reply = JSON.stringify({ type: "assistant", timestamp: new Date(at - 60_000).toISOString(), message: { id: "m1", stop_reason: "end_turn", content: [{ type: "text", text: "Done." }] } });
	const hit = JSON.stringify({ type: "assistant", timestamp: new Date(at).toISOString(), isApiErrorMessage: true, error: "rate_limit", message: { stop_reason: "stop_sequence", content: [{ type: "text", text: "You've hit your 5-hour limit · resets 3:10am (Asia/Tokyo)" }] } });
	assert.deepEqual(lastLimit("claude", [reply, hit]), { at, text: "You've hit your 5-hour limit · resets 3:10am (Asia/Tokyo)", until: Date.parse("2026-12-20T03:10:00+09:00") });
	const later = JSON.stringify({ type: "assistant", timestamp: new Date(at + 60_000).toISOString(), message: { id: "m2", stop_reason: "end_turn", content: [{ type: "text", text: "Carrying on." }] } });
	assert.equal(lastLimit("claude", [hit, later]), undefined, "a reply after it means it went on");
	assert.deepEqual(lastSaid("claude", [reply, hit]), { text: "Done.", at: at - 60_000 }, "the reply before it is still what it said");
	const codex = JSON.stringify({ timestamp: new Date(at).toISOString(), type: "event_msg", payload: { type: "task_complete", last_agent_message: null, error: { message: "You’ve hit your usage limit. Upgrade to Pro or try again in 2 hours 5 minutes.", codex_error_info: "usage_limit_exceeded" } } });
	assert.equal(lastLimit("codex", [codex])?.until, at + 7_500_000);
	assert.equal(lastLimit("pi", [codex]), undefined);
});

test("reset times read from Claude's and Codex's words, a bare time being its next", () => {
	const at = Date.parse("2026-12-19T06:50:00Z");
	assert.equal(resetTime("resets 3:10pm (Asia/Tokyo)", at), Date.parse("2026-12-20T15:10:00+09:00"), "past today, so tomorrow");
	assert.equal(resetTime("resets 11:55pm (Asia/Tokyo)", at), Date.parse("2026-12-19T23:55:00+09:00"), "later today");
	assert.equal(resetTime("resets Dec 21, 7pm (Asia/Tokyo)", at), Date.parse("2026-12-21T19:00:00+09:00"));
	assert.equal(resetTime("resets Jan 2, 7pm (Asia/Tokyo)", at), Date.parse("2027-01-02T19:00:00+09:00"), "a date in January is next year's");
	assert.equal(resetTime("resets Jul 2, 7am (America/New_York)", at), Date.parse("2027-07-02T07:00:00-04:00"), "across daylight saving");
	assert.equal(resetTime("resets 9am (Europe/London)", at), Date.parse("2026-12-19T09:00:00Z"));
	assert.equal(resetTime("try again in 3 days 1 hour", at), at + 3 * 86_400_000 + 3_600_000);
	assert.equal(resetTime("You've hit your limit", at), undefined);
	for (const message of ["try again at 25:99 PM", "try again at 13:00 PM", "resets 0am", "resets Apr 31, 3pm (UTC)", "resets Jan 0, 7am (UTC)"])
		assert.equal(resetTime(message, at), undefined, message);
	const local = resetTime("try again at Dec 20th, 2026 3:05 PM.", at)!;
	assert.equal(new Date(local).getHours(), 15, "Codex's times are this machine's");
});
