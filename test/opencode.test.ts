import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { opencodeSteps } from "../src/opencode.ts";
import { lastSaid, parseSaid, SAID_SCRIPT, saidArgs, SESSION_ID } from "../src/said.ts";
import { parseActivity, parseThread, THREAD_SCRIPT, threadArgs } from "../src/thread.ts";
import { tempDir } from "./helpers.ts";

const SES = "ses_0a1b2c3d4e5fRG6zjm8p9O5Roc";
const OTHER = "ses_ffffffffffffRG6zjm8p9O5Roc";

// A store in the shape OpenCode 2.5 writes: one database, a JSON row a message (opencode.ts).
function store(file: string): void {
	const db = new DatabaseSync(file);
	db.exec("CREATE TABLE session_message (id text PRIMARY KEY, session_id text NOT NULL, type text NOT NULL, seq integer NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)");
	const add = db.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, ?, ?, ?)");
	const rows: [string, string, unknown][] = [
		[SES, "system", { text: "The available tools have changed.", time: { created: 900 } }],
		[SES, "user", { text: "Commit what is staged.", time: { created: 1000 } }],
		[SES, "assistant", { finish: "tool-calls", time: { created: 1001 }, content: [
			{ type: "reasoning", text: "Thinking it over." },
			{ type: "text", text: "I'll look first." },
			{ type: "tool", name: "bash", state: { status: "completed", input: { command: "git status", workdir: "/work" } } },
			{ type: "tool", name: "read", state: { status: "completed", input: { filePath: "/work/notes.org", limit: 40 } } },
		] }],
		[SES, "assistant", { finish: "tool-calls", time: { created: 1002 }, content: [{ type: "tool", name: "apply_patch", state: { status: "error", input: { patchText: "*** a very long patch" } } }] }],
		[SES, "assistant", { finish: "stop", time: { created: 1003 }, content: [{ type: "text", text: "Committed." }, { type: "text", text: "One file changed." }] }],
		[OTHER, "assistant", { finish: "stop", time: { created: 1004 }, content: [{ type: "text", text: "Another session's words." }] }],
		[SES, "user", { text: "Push it.", files: [{ url: "data:image/png;base64,AAAA" }], time: { created: 1010 } }],
		[SES, "assistant", { time: { created: 1011 }, error: { type: "provider.error", message: "expired" }, content: [] }],
		[SES, "assistant", "not json"],
		[SES, "assistant", { finish: "tool-calls", time: { created: 1012 }, content: [{ type: "text", text: "Pushing now." }, { type: "tool", name: "bash", state: { status: "running", input: { command: "git push" } } }] }],
	];
	const seq = new Map<string, number>();
	rows.forEach(([session, type, data], i) => {
		const n = seq.get(session) ?? 0;
		seq.set(session, n + 1);
		add.run(`msg_${i}`, session, type, n, 1000 + i, 1000 + i, typeof data === "string" ? data : JSON.stringify(data));
	});
	db.close();
}

test("a session ID is a UUID or OpenCode's ses_ and letters, and nothing a shell would act on", () => {
	for (const ok of ["0a1b2c3d-0000-4000-8000-0000000000a9", SES]) assert.ok(SESSION_ID.test(ok), ok);
	for (const bad of ["ses_x;rm", "ses_short", "$(touch x)", "SES_0a1b2c3d4e5fRG6zjm8p9O5Roc"]) assert.ok(!SESSION_ID.test(bad), bad);
	assert.deepEqual(threadArgs("opencode", SES, undefined, 5), ["opencode", SES, "0", "1000", "1000"]);
	assert.deepEqual(threadArgs("opencode", "ses_x;rm", undefined, 5), ["opencode", "-", "0", "1000", "1000"]);
});

test("an OpenCode session reads into the user's words, OpenCode's and its tool calls, and no other session's", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const file = join(tmp.dir, "opencode.db");
	store(file);
	const lines = opencodeSteps(file, SES);
	assert.deepEqual(lines.map((l) => l.kind === "tool" ? `tool ${l.name} ${JSON.stringify(l.input)}` : `${l.kind} ${l.text}${l.kind === "said" ? ` ${l.final}` : ""}`), [
		"you Commit what is staged.",
		"said I'll look first. false",
		'tool bash {"command":"git status"}',
		'tool read {"file_path":"/work/notes.org"}',
		"tool apply_patch {}",
		"said Committed. false",
		"said One file changed. true",
		"you Push it.\n\n[a file]",
		"said Pushing now. false",
		'tool bash {"command":"git push"}',
	]);
	assert.equal(lines[0]!.at, 1000, "when each message was made, in milliseconds");
	assert.deepEqual(opencodeSteps(file, SES, true).map((l) => l.kind === "said" && l.text), ["One file changed."], "only the words that end a turn");
	const output = [`== ${file}#${SES} 0`, ...lines.map((l) => JSON.stringify(l))].join("\n");
	const thread = parseThread("opencode", output);
	assert.equal(thread.session, SES);
	assert.deepEqual(thread.items.map((i) => i.kind === "tools" ? `tools ${i.count} ${i.names.join(",")}` : `${i.kind}${"final" in i && i.final ? "!" : ""} ${i.text}`), [
		"you Commit what is staged.",
		"said I'll look first.",
		"tools 3 bash,read,apply_patch",
		"said! Committed.\n\nOne file changed.",
		"you Push it.\n\n[a file]",
		"said Pushing now.",
		"tools 1 bash",
	]);
	const activity = parseActivity("opencode", output);
	assert.deepEqual([activity.at, activity.count, activity.ended, activity.steps.map((s) => s.text)], [1010, 1, false, ["Pushing now.", "Running git push"]]);
	assert.deepEqual(lastSaid("opencode", lines.map((l) => JSON.stringify(l))), { text: "One file changed.", at: 1003 });
	assert.deepEqual(opencodeSteps(file, "ses_nothingHere000000000000"), []);
	assert.throws(() => opencodeSteps(join(tmp.dir, "missing.db"), SES));
});

test("the session scripts read an OpenCode session from its shared database through june opencode-steps", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	await mkdir(join(home, ".local/share/opencode"), { recursive: true });
	store(join(home, ".local/share/opencode/opencode.db"));
	const bin = join(home, "bin");
	await mkdir(bin);
	await writeFile(join(bin, "june"), `#!/bin/sh\nexec ${process.execPath} --disable-warning=ExperimentalWarning ${join(process.cwd(), "src/cli.ts")} "$@"\n`);
	await chmod(join(bin, "june"), 0o755);
	const env = { PATH: `${bin}:${process.env.PATH}`, HOME: home };
	const out = execFileSync("sh", ["-c", THREAD_SCRIPT, "sh", ...threadArgs("opencode", SES, undefined)!], { encoding: "utf8", env });
	assert.match(out.split("\n")[0]!, new RegExp(`^== .*/opencode\\.db#${SES} 0$`), "the one database names the session it was read for");
	assert.deepEqual([parseThread("opencode", out).session, parseThread("opencode", out).items.length], [SES, 7]);
	const asks = [{ key: "t1", agent: "opencode", session: SES }, { key: "t2", agent: "opencode", session: OTHER }, { key: "t3", agent: "opencode" }];
	const said = execFileSync("sh", ["-c", SAID_SCRIPT, "sh", ...saidArgs(asks)], { encoding: "utf8", env });
	assert.deepEqual([...parseSaid(said, new Map(asks.map((a) => [a.key, a.agent])))].map(([k, v]) => [k, v?.text]), [
		["t1", "One file changed."],
		["t2", "Another session's words."],
		["t3", undefined],
	]);
	const none = execFileSync("sh", ["-c", THREAD_SCRIPT, "sh", ...threadArgs("opencode", SES, undefined)!], { encoding: "utf8", env: { ...env, HOME: join(home, "nowhere") } });
	assert.equal(none.trim(), "== none", "a host without OpenCode has nothing to read");
});
