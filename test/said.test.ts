import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { Boards } from "../src/board.ts";
import { createLogger } from "../src/runtime.ts";
import { lastSaid, parseSaid, SAID_MAX, SAID_SCRIPT, saidArgs } from "../src/said.ts";
import { Herdr } from "../src/tools/herdr.ts";
import { tempDir, testConfig } from "./helpers.ts";

const CLAUDE = "0a1b2c3d-0000-4000-8000-00000000c1a0";
const CODEX = "0a1b2c3d-0000-4000-8000-00000000c0de";
const PI = "0a1b2c3d-0000-4000-8000-0000000000b1";

const j = (value: unknown) => JSON.stringify(value);
const claudeLine = (id: string, stop: string, content: unknown[], extra: object = {}, model?: string) =>
	j({ type: "assistant", timestamp: "2026-12-13T18:00:00.000Z", message: { id, stop_reason: stop, content, ...(model ? { model } : {}) }, ...extra });

test("a Claude session's last reply is its last finished message's words, without thinking, tools or subagents", () => {
	const lines = [
		claudeLine("m1", "end_turn", [{ type: "text", text: "Earlier answer." }]),
		claudeLine("m2", "end_turn", [{ type: "thinking", thinking: "hmm" }]),
		claudeLine("m2", "end_turn", [{ type: "text", text: "First paragraph." }]),
		claudeLine("m2", "end_turn", [{ type: "text", text: "Second paragraph." }]),
		claudeLine("m3", "end_turn", [{ type: "text", text: "A subagent's report." }], { isSidechain: true }),
		j({ type: "api-request-blob", message: { stop_reason: "end_turn", content: [{ type: "text", text: "not a message" }] } }),
	];
	assert.deepEqual(lastSaid("claude", lines), { text: "First paragraph.\n\nSecond paragraph.", at: Date.parse("2026-12-13T18:00:00.000Z") });
	assert.equal(lastSaid("claude", [claudeLine("m4", "end_turn", [{ type: "tool_use" }])]), undefined);
	assert.equal(lastSaid("claude", [claudeLine("m5", "end_turn", [{ type: "text", text: "Hi." }], {}, "claude-sonnet-5-5")])?.model, "claude-sonnet-5-5", "the model that did the turn");
	assert.equal(lastSaid("claude", [claudeLine("m6", "end_turn", [{ type: "text", text: "Hi." }], {}, "$(rm -rf /)")])?.model, undefined, "never a strange name");
});

test("a Codex session's last reply is its last completed turn's message, skipping a turn that ended without one", () => {
	const done = (message: string | null, at: string) => j({ timestamp: at, type: "event_msg", payload: { type: "task_complete", last_agent_message: message } });
	assert.deepEqual(lastSaid("codex", [done("Fixed and **deployed**.", "2026-12-13T15:00:00Z"), done(null, "2026-12-13T16:00:00Z")]),
		{ text: "Fixed and **deployed**.", at: Date.parse("2026-12-13T15:00:00Z") });
	const context = (model: string) => j({ type: "turn_context", payload: { model } });
	assert.equal(lastSaid("codex", [context("gpt-6.1-terra"), done("One.", "2026-12-13T15:00:00Z"), context("gpt-6.3-astra"), done("Two.", "2026-12-13T16:00:00Z"), context("gpt-6-luna")])?.model, "gpt-6.3-astra", "the turn's own context, not a later one");
});

test("a pi session's last reply is its last assistant message that stopped, not one that called a tool", () => {
	const msg = (stopReason: string, text: string, timestamp: unknown) => j({ type: "message", timestamp, message: { role: "assistant", stopReason, content: [{ type: "thinking" }, { type: "text", text }] } });
	assert.deepEqual(lastSaid("pi", [msg("stop", "Done.", "2026-12-10T16:33:33.823Z"), msg("toolUse", "Checking", "2026-12-10T16:34:00Z")]),
		{ text: "Done.", at: Date.parse("2026-12-10T16:33:33.823Z") });
	const long = lastSaid("pi", [msg("stop", "x".repeat(SAID_MAX + 10), 5)]);
	assert.equal(long?.text.length, SAID_MAX);
	assert.equal(long?.at, 5);
});

test("the script finds each session's file, a Claude session by its process, and leaves out unsafe arguments", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const accounts = join(home, ".local/state/june/accounts");
	// Claude through an account folder, found by its program's process even though the label names an older session.
	await mkdir(join(accounts, "claude2/sessions"), { recursive: true });
	await mkdir(join(accounts, "claude2/projects/-work"), { recursive: true });
	await writeFile(join(accounts, "claude2/sessions/4242.json"), j({ pid: 4242, sessionId: CLAUDE }));
	await writeFile(join(accounts, `claude2/projects/-work/${CLAUDE}.jsonl`), [j({ type: "user", message: { content: "hi" } }), claudeLine("m1", "end_turn", [{ type: "text", text: "Hello from Claude's file." }], {}, "claude-opus-5-5")].join("\n") + "\n");
	await mkdir(join(home, ".codex/sessions/2026/12/13"), { recursive: true });
	await writeFile(join(home, `.codex/sessions/2026/12/13/rollout-2026-12-13T10-00-00-${CODEX}.jsonl`), [j({ timestamp: "2026-12-13T09:59:00Z", type: "turn_context", payload: { model: "gpt-6.3-astra", effort: "medium" } }), j({ timestamp: "2026-12-13T10:00:00Z", type: "event_msg", payload: { type: "task_complete", last_agent_message: "Codex's reply, with 'quotes'." } })].join("\n") + "\n");
	await mkdir(join(home, ".pi/agent/sessions/--work--"), { recursive: true });
	await writeFile(join(home, `.pi/agent/sessions/--work--/2026-12-13T10-00-00-000Z_${PI}.jsonl`), j({ type: "message", timestamp: "2026-12-13T10:00:00Z", message: { role: "assistant", provider: "openai-codex", model: "gpt-6.1-terra", stopReason: "stop", content: [{ type: "text", text: "Pi's reply." }] } }) + "\n");
	assert.ok(!SAID_SCRIPT.includes("'"), "no single quote, for SSH's shell");
	const asks = [
		{ key: "t1", agent: "claude", session: "0a1b2c3d-0000-4000-8000-000000000000", pid: 4242 },
		{ key: "t2", agent: "codex", session: CODEX },
		{ key: "t3", agent: "pi", session: PI },
		{ key: "t4", agent: "claude" },
		{ key: "t5; rm -rf /", agent: "pi", session: PI },
		{ key: "t6", agent: "hermes", session: PI },
		{ key: "t7", agent: "pi", session: "$(touch x)" },
	];
	const args = saidArgs(asks);
	assert.deepEqual(args, ["t1", "claude", asks[0]!.session, "4242", "t2", "codex", CODEX, "0", "t3", "pi", PI, "0", "t4", "claude", "-", "0", "t7", "pi", "-", "0"]);
	const out = execFileSync("sh", ["-c", SAID_SCRIPT, "sh", ...args], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home } });
	const read = parseSaid(out, new Map(asks.map((a) => [a.key, a.agent])));
	assert.deepEqual([...read].map(([k, v]) => [k, v?.text, v?.model]), [
		["t1", "Hello from Claude's file.", "claude-opus-5-5"],
		["t2", "Codex's reply, with 'quotes'.", "gpt-6.3-astra"],
		["t3", "Pi's reply.", "openai-codex/gpt-6.1-terra"],
		["t4", undefined, undefined],
		["t7", undefined, undefined],
	], "each with the model that did the turn");
});

test("the agents board gives each live session its last reply, read again only when its status changes", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	let status = "done";
	let changedAt = 1_000;
	const reads: string[][] = [];
	const herdr = new Herdr(config.herdr, async (argv) => {
		if (argv[0] === "sh" && argv[2] === SAID_SCRIPT) {
			reads.push(argv.slice(4));
			return `== t7\n${claudeLine(`m${changedAt}`, "end_turn", [{ type: "text", text: `Reply ${changedAt}` }])}\n`;
		}
		if (argv[0] === "sh") return "";
		if (argv.includes("ls")) return j({ terminals: [{ address: "t7", agent: "claude-code", state: "live", status }] });
		if (argv.includes("read")) return "";
		if (argv.includes("get")) return j({ address: "t7", state: "live", status: { state: status }, status_ms: changedAt, labels: { "org.session": CLAUDE }, foreground: { pid: 99 } });
		return "";
	});
	const boards = new Boards({ config: { ...config, org: { ...config.org, root: "/o" } }, herdr, seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), run: async () => j({ today: "2026-12-13", days: [], tasks: {} }), agentsMs: 600_000, agendaMs: 600_000 });
	const said = async () => (await boards.agents(0)).value.workers.find((w) => w.terminal === "t7")?.said?.text;
	assert.equal(await said(), "Reply 1000");
	assert.deepEqual(reads, [["t7", "claude", CLAUDE, "99"]]);
	assert.equal(await said(), "Reply 1000", "unchanged: not read again");
	assert.equal(reads.length, 1);
	status = "working"; changedAt = 2_000;
	assert.equal(await said(), "Reply 1000", "mid-turn keeps the last reply without reading");
	assert.equal(reads.length, 1);
	status = "done"; changedAt = 3_000;
	assert.equal(await said(), "Reply 3000", "a finished turn is read");
	assert.equal(reads.length, 2);
});
