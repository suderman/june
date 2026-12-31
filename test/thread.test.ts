import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { parseActivity, parseThread, stepWords, THREAD_SCRIPT, threadArgs, yourWords } from "../src/thread.ts";
import { Herdr } from "../src/tools/herdr.ts";
import { tempDir } from "./helpers.ts";

const CLAUDE = "0a1b2c3d-0000-4000-8000-00000000c1a0";
const CODEX = "0a1b2c3d-0000-4000-8000-00000000c0de";
const PI = "0a1b2c3d-0000-4000-8000-0000000000b1";
const j = (value: unknown) => JSON.stringify(value);
const T = "2026-12-13T18:00:00.000Z";
const head = (file: string, size = 100) => `== ${file} ${size}`;

test("a Claude thread keeps the user's words and the agent's, folding tools and leaving out what the harness adds", () => {
	const lines = [
		j({ type: "user", timestamp: T, message: { content: "\n<pasted_content id=\"a\">\nFix the mic.\n</pasted_content>\n" } }),
		j({ type: "user", timestamp: T, isMeta: true, message: { content: [{ type: "text", text: "Base directory for this skill" }] } }),
		j({ type: "assistant", timestamp: T, message: { id: "m1", content: [{ type: "text", text: "Looking." }] } }),
		j({ type: "assistant", timestamp: T, message: { id: "m2", content: [{ type: "tool_use", name: "Bash", input: {} }] } }),
		j({ type: "assistant", timestamp: T, message: { id: "m3", content: [{ type: "tool_use", name: "Edit", input: {} }] } }),
		j({ type: "assistant", timestamp: T, message: { id: "m4", content: [{ type: "tool_use", name: "Bash", input: {} }] } }),
		j({ type: "assistant", timestamp: T, message: { id: "m5", stop_reason: "end_turn", content: [{ type: "text", text: "Fixed." }] } }),
		j({ type: "assistant", timestamp: T, message: { id: "m5", stop_reason: "end_turn", content: [{ type: "text", text: "Reload the tab." }] } }),
		j({ type: "assistant", timestamp: T, isSidechain: true, message: { id: "m6", content: [{ type: "text", text: "A subagent." }] } }),
		j({ type: "user", timestamp: T, message: { content: "<task-notification>\n<task-id>x</task-id>" } }),
		j({ type: "user", timestamp: T, isCompactSummary: true, message: { content: "This session is being continued" } }),
		j({ type: "user", timestamp: T, message: { content: [{ type: "text", text: "[Image #2] Still raw <system-reminder>noise</system-reminder>" }, { type: "image", source: { data: "" } }] } }),
		j({ type: "user", timestamp: T, message: { content: "<command-name>/model</command-name>\n<command-args>opus</command-args>" } }),
	];
	const t = parseThread("claude", [head(`/h/.claude/projects/p/${CLAUDE}.jsonl`), ...lines].join("\n"));
	const at = Date.parse(T);
	assert.equal(t.session, CLAUDE);
	assert.equal(t.earlier, false);
	assert.deepEqual(t.items, [
		{ kind: "you", text: "Fix the mic.", at },
		{ kind: "said", text: "Looking.", at },
		{ kind: "tools", count: 3, names: ["Bash", "Edit"], at },
		{ kind: "said", text: "Fixed.\n\nReload the tab.", at, final: true },
		{ kind: "you", text: "Still raw\n\n[a picture]", at },
		{ kind: "you", text: "/model opus", at },
	]);
});

test("the pictures the user sent Claude are its kept copies, and a copy gone stays a word", () => {
	const user = (text: string, n: number) => j({ type: "user", timestamp: T, message: { content: [{ type: "text", text }, ...Array.from({ length: n }, () => ({ type: "image", source: { media_type: "image/jpeg", data: "" } }))] } });
	const out = [
		head(`/h/.claude/projects/p/${CLAUDE}.jsonl`),
		`== pictures /tmp/claude-1000/p/${CLAUDE}/images 2.jpg 3.png 9.txt`,
		user("[Image #2] logged in", 1),
		user("[Image #3]", 1),
		user("[Image #4] [Image #2] gone and one kept", 2),
		j({ type: "attachment", timestamp: T, attachment: { type: "queued_command", commandMode: "prompt", prompt: [{ type: "text", text: "[Image #3] queued" }, { type: "image", source: { data: "" } }] } }),
		user("I typed [Image #2] myself", 0),
	].join("\n");
	const dir = `/tmp/claude-1000/p/${CLAUDE}/images`;
	const at = Date.parse(T);
	assert.deepEqual(parseThread("claude", out).items, [
		{ kind: "you", text: "logged in", at, pictures: [`${dir}/2.jpg`] },
		{ kind: "you", text: "", at, pictures: [`${dir}/3.png`] },
		{ kind: "you", text: "gone and one kept\n\n[a picture]", at, pictures: [`${dir}/2.jpg`] },
		{ kind: "you", text: "queued", at, pictures: [`${dir}/3.png`] },
		{ kind: "you", text: "I typed myself", at },
	]);
});

test("the pictures Claude read are named with its tool calls, each once", () => {
	const read = (file_path: unknown) => ({ type: "tool_use", name: "Read", input: { file_path } });
	const out = [head(`/h/.claude/projects/p/${CLAUDE}.jsonl`), j({ type: "assistant", timestamp: T, message: { id: "a", content: [read("/src/a.png"), read("/src/a.ts"), read("/src/a.png"), read("b.png"), read("/src/c.JPG"), { type: "tool_use", name: "Write", input: { file_path: "/src/w.png" } }] } })].join("\n");
	assert.deepEqual(parseThread("claude", out).items, [{ kind: "tools", count: 6, names: ["Read", "Write"], at: Date.parse(T), pictures: ["/src/a.png", "/src/c.JPG"] }]);
});

test("a Codex thread takes messages and tool calls, its final answers marked, its injected context left out", () => {
	const msg = (role: string, text: string, phase?: string) =>
		j({ timestamp: T, type: "response_item", payload: { type: "message", id: `m-${text}`, role, ...(phase ? { phase } : {}), content: [{ type: role === "user" ? "input_text" : "output_text", text }] } });
	const lines = [
		msg("user", "<environment_context>\n<cwd>/x</cwd>\n</environment_context>"),
		msg("user", "# AGENTS.md instructions for /x"),
		msg("developer", "<permissions instructions>"),
		msg("user", "Did I type nerd guns?"),
		msg("assistant", "Checking the plans.", "commentary"),
		j({ timestamp: T, type: "response_item", payload: { type: "custom_tool_call", name: "exec", input: "..." } }),
		j({ timestamp: T, type: "response_item", payload: { type: "function_call", name: "wait", arguments: "{}" } }),
		msg("assistant", "Yes; corrected.", "final_answer"),
	];
	const t = parseThread("codex", [head(`/h/.codex/sessions/2026/12/13/rollout-2026-12-13T10-00-00-${CODEX}.jsonl`, 200_000_000), ...lines].join("\n"));
	const at = Date.parse(T);
	assert.equal(t.session, CODEX);
	assert.equal(t.earlier, true, "a file bigger than what was read has earlier turns");
	assert.deepEqual(t.items, [
		{ kind: "you", text: "Did I type nerd guns?", at },
		{ kind: "said", text: "Checking the plans.", at },
		{ kind: "tools", count: 2, names: ["exec", "wait"], at },
		{ kind: "said", text: "Yes; corrected.", at, final: true },
	]);
});

test("a pi thread reads each message's blocks in order, without thinking", () => {
	const lines = [
		j({ type: "message", id: "u1", timestamp: T, message: { role: "user", content: [{ type: "text", text: "fix my mic please" }] } }),
		j({ type: "message", id: "a1", timestamp: T, message: { role: "assistant", stopReason: "toolUse", content: [{ type: "thinking", thinking: "hmm" }, { type: "text", text: "Checking." }, { type: "toolCall", name: "bash" }] } }),
		j({ type: "message", id: "a2", timestamp: T, message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "Fixed." }] } }),
	];
	const at = Date.parse(T);
	assert.deepEqual(parseThread("pi", [head(`/h/.pi/agent/sessions/x/2026_${PI}.jsonl`), ...lines].join("\n")).items, [
		{ kind: "you", text: "fix my mic please", at },
		{ kind: "said", text: "Checking.", at },
		{ kind: "tools", count: 1, names: ["bash"], at },
		{ kind: "said", text: "Fixed.", at, final: true },
	]);
	assert.deepEqual(parseThread("pi", "== none"), { items: [], earlier: false, missing: "file" });
	// A new session is quiet; a long one with no words June knows is one she misreads.
	assert.equal(parseThread("pi", head(`/h/.pi/agent/sessions/x/2026_${PI}.jsonl`, 900)).missing, undefined);
	assert.equal(parseThread("pi", head(`/h/.pi/agent/sessions/x/2026_${PI}.jsonl`, 4_000_000)).missing, "words");
});

test("the user's words lose only what a harness wraps around them", () => {
	assert.equal(yourWords("Plain words."), "Plain words.");
	assert.equal(yourWords("<local-command-stdout>ok</local-command-stdout>"), "");
	assert.equal(yourWords("a <b>tag</b> stays"), "a <b>tag</b> stays");
});

test("the thread script finds a session in an account folder and sends only the lines that matter, from the file's end", async (t) => {
	const tmp = await tempDir();
	t.after(() => tmp.cleanup());
	const home = tmp.dir;
	const claudeDir = join(home, ".local/state/june/accounts/claude1/projects/p");
	await mkdir(claudeDir, { recursive: true });
	const big = "x".repeat(3000);
	await writeFile(join(claudeDir, `${CLAUDE}.jsonl`), [
		j({ type: "user", message: { content: `old ${big}` } }),
		j({ type: "user", message: { content: [{ type: "tool_result", content: big }] } }),
		j({ type: "attachment", attachment: { type: "queued_command", commandMode: "task-notification", prompt: "<task-notification>done</task-notification>" } }),
		j({ type: "attachment", attachment: { type: "queued_command", commandMode: "prompt", prompt: [{ type: "text", text: "And this too" }] } }),
		j({ type: "assistant", message: { content: [{ type: "thinking", thinking: "hmm" }] } }),
		j({ type: "user", message: { content: [{ type: "text", text: "Look" }, { type: "image", source: { data: "A".repeat(500) } }] } }),
		j({ type: "assistant", message: { stop_reason: "end_turn", content: [{ type: "text", text: "Done." }] } }),
		"",
	].join("\n"));
	assert.ok(!THREAD_SCRIPT.includes("'"), "no single quote, for SSH's shell");
	const run = (args: string[]) => execFileSync("sh", ["-c", THREAD_SCRIPT, "sh", ...args], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home } });
	const out = run(threadArgs("claude", CLAUDE, undefined, 2000)!);
	const lines = out.trim().split("\n");
	assert.match(lines[0]!, new RegExp(`^== .*/${CLAUDE}\\.jsonl \\d+$`));
	assert.equal(lines.length, 5, "the tool result, the thinking and the line cut by the byte limit stay out");
	assert.ok(lines[3]!.includes('"data":""'), "a picture's data is emptied");
	const thread = parseThread("claude", out, 2000, 2000);
	assert.deepEqual(thread.items.map((i) => [i.kind, i.kind === "tools" ? "" : i.text.slice(0, 12)]), [["you", "And this too"], ["you", "Look\n\n[a pic"], ["said", "Done."]], "words sent while a turn ran are the user's too");
	assert.equal(thread.earlier, true);
	// A busy session's end is tool results: the words are looked for further back than what is sent.
	const back = run(threadArgs("claude", CLAUDE, undefined, 4000, 100_000)!);
	const all = parseThread("claude", back, 4000, 100_000);
	assert.deepEqual([all.items.length, all.earlier], [4, false]);
	const some = parseThread("claude", run(threadArgs("claude", CLAUDE, undefined, 1500, 100_000)!), 1500, 100_000);
	assert.deepEqual([some.items.length, some.earlier], [3, true], "the line cut by what is sent stays out");
	assert.equal(run(threadArgs("claude", "not-a-session", undefined)!).trim(), "== none");
	// The pictures Claude kept, by their number beside the session, are shown in the user's words' place.
	const uid = execFileSync("id", ["-u"], { encoding: "utf8" }).trim();
	const images = join(home, "tmp", `claude-${uid}`, "p", CLAUDE, "images");
	await mkdir(images, { recursive: true });
	await writeFile(join(images, "2.jpg"), "jpeg");
	await writeFile(join(images, "notes.txt"), "");
	const shown = execFileSync("sh", ["-c", THREAD_SCRIPT, "sh", ...threadArgs("claude", CLAUDE, undefined, 4000, 100_000)!], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home, TMPDIR: join(home, "tmp") } });
	assert.match(shown.split("\n")[1]!, /^== pictures \/.*\/images 2\.jpg notes\.txt$/);
	assert.equal(parseThread("claude", shown, 4000, 100_000).items.find((i) => i.kind === "you" && i.text === "Look"), undefined, "a picture without its marker stays a word");
	assert.equal(threadArgs("hermes", CLAUDE, undefined), undefined);
	assert.deepEqual(threadArgs("pi", "$(touch x)", -1, 5), ["pi", "-", "0", "1000", "1000"]);
});

test("say types into a terminal on another hc machine, and never into June's own client", async () => {
	const calls: string[][] = [];
	const herdr = new Herdr({ host: "kit", hosts: {}, allowPrompt: false }, async (argv) => {
		calls.push([...argv]);
		if (argv[1] === "machine") return JSON.stringify({ machines: [{ name: "bot", state: "connected" }] });
		if (argv[1] === "get") return JSON.stringify({ address: argv[2] === "helper" ? "t47" : argv[2], state: "live", status: { app: argv[2] === "bot/t9" ? "june" : "claude-code", state: "idle" } });
		if (argv[1] === "ls") return JSON.stringify({ terminals: [
			...["bot/t3", "t47"].map((address) => ({ address, state: "live", agent: "claude-code", status: "idle" })),
			{ address: "t5", state: "live", agent: "codex" }, { address: "t3", state: "live", agent: "zsh" }, { address: "bot/t4", state: "live", agent: "vim" },
		] });
		return JSON.stringify({ ok: true });
	});
	await herdr.say("bot", "t3", "Keep going\nwith both lines");
	assert.deepEqual(calls.at(-1), ["hc", "send", "bot/t3", "Keep going\nwith both lines", "--json"]);
	await herdr.say("kit", "t47", "Here");
	assert.deepEqual(calls.at(-1), ["hc", "send", "t47", "Here", "--json"]);
	await herdr.say("kit", "helper", "By name");
	assert.deepEqual(calls.at(-1), ["hc", "send", "helper", "By name", "--json"]);
	await herdr.say("kit", "t5", "An agent that reports no status");
	// A shell an agent left behind keeps its labels, and would run the words.
	const sent = calls.filter((argv) => argv[1] === "send").length;
	await assert.rejects(herdr.say("kit", "t3", "rm -r x"), /^Error: t3 on kit has no agent in it now, only zsh, so nothing was sent$/);
	await assert.rejects(herdr.say("bot", "t4", "Hi"), /only vim, so nothing was sent/);
	assert.equal(calls.filter((argv) => argv[1] === "send").length, sent);
	await assert.rejects(herdr.say("bot", "t9", "Hi"), /June's own terminal client/);
	await assert.rejects(herdr.say("cog", "t1", "Hi"), /not on hc's network/);
	await assert.rejects(herdr.say("bot", "t3; rm", "Hi"));
});

test("put sends a file beside a terminal on another hc machine and says where it landed", async () => {
	const calls: string[][] = [];
	const herdr = new Herdr({ host: "kit", hosts: {}, allowPrompt: false }, async (argv) => {
		calls.push([...argv]);
		if (argv[1] === "machine") return JSON.stringify({ machines: [{ name: "bot", state: "connected" }] });
		return JSON.stringify({ bytes: 5, path: "/home/jon/.local/state/herdr-core/default/files/t3/shot.png" });
	});
	assert.equal(await herdr.put("bot", "t3", "/tmp/x/0-shot.png"), "/home/jon/.local/state/herdr-core/default/files/t3/shot.png");
	assert.deepEqual(calls.at(-1), ["hc", "put", "bot/t3", "/tmp/x/0-shot.png", "--json"]);
	await assert.rejects(herdr.put("cog", "t1", "/tmp/x"), /not on hc's network/);
});

test("a session's activity is its newest turn: when it began, its steps in words, and whether its answer has come", () => {
	const at = (s: number) => new Date(Date.parse(T) + s * 1000).toISOString();
	const tool = (s: number, name: string, input: object) => j({ type: "assistant", timestamp: at(s), message: { id: `t${s}`, content: [{ type: "tool_use", name, input }] } });
	const words = (s: number, text: string, end = false) => j({ type: "assistant", timestamp: at(s), message: { id: `w${s}`, ...(end ? { stop_reason: "end_turn" } : {}), content: [{ type: "text", text }] } });
	const you = (s: number, text: string) => j({ type: "user", timestamp: at(s), message: { content: text } });
	const read = (lines: string[], size = 100) => parseActivity("claude", [head(`/h/.claude/projects/p/${CLAUDE}.jsonl`, size), ...lines].join("\n"));
	const before = [you(0, "Earlier."), tool(1, "Bash", { command: "ls" }), words(2, "Done.", true)];
	const going = [...before, you(10, "Run the tests."), words(11, "Running them.\nThen a fix."), tool(12, "Bash", { command: "npm test", description: "Run the desktop tests" }), tool(13, "Edit", { file_path: "/a/b/board.mjs" })];
	assert.deepEqual(read(going), {
		at: Date.parse(at(10)), count: 2, ended: false,
		steps: [{ kind: "note", text: "Running them." }, { kind: "tool", text: "Run the desktop tests" }, { kind: "tool", text: "Editing board.mjs" }],
	});
	assert.deepEqual([read([...before, you(10, "Hi")]).steps, read([...before, you(10, "Hi")]).ended], [[], false], "its words taken up, nothing done yet");
	const ended = read([...going, words(20, "All pass.", true)]);
	assert.deepEqual([ended.ended, ended.at, ended.count], [true, Date.parse(at(10)), 2]);
	// A turn the harness began itself, as when a background command ends, starts after the last answer.
	assert.deepEqual([read([...before, tool(30, "Bash", {})]).at, read([...before, tool(30, "Bash", {})]).steps], [Date.parse(at(30)), [{ kind: "tool", text: "Using Bash" }]]);
	const long = read([tool(12, "Bash", {}), tool(13, "Bash", {})], 9_000_000);
	assert.deepEqual([long.partial, long.at, long.moved], [true, undefined, Date.parse(at(12))], "a turn longer than what was read had more, its start unknown");
	assert.deepEqual(parseActivity("claude", "== none"), { count: 0, steps: [], ended: false });
	assert.equal(stepWords("bash", { command: "rg -n foo\nls" }), "Running rg -n foo");
	assert.equal(stepWords("Grep", { pattern: "liveLine", path: "/a" }), "Searching for liveLine");
	assert.equal(stepWords("mcp__chrome-devtools__take_snapshot", {}), "Using chrome-devtools take snapshot");
	assert.equal(stepWords("wait", "{bad"), "Using wait");
});
