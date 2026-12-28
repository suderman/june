import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fauxProvider } from "@earendil-works/pi-ai";
import { Boards, loadAgenda, type Task } from "../src/board.ts";
import { headingOf, type TaskEdit, TaskEdits } from "../src/board-edit.ts";
import { Client } from "../src/protocol.ts";
import { RunnerUnavailable } from "../src/runners.ts";
import { fromHome } from "../src/document.ts";
import { createLogger } from "../src/runtime.ts";
import { Herdr, runProcess } from "../src/tools/herdr.ts";
import { openTestDaemon, tempDir, testConfig, until } from "./helpers.ts";

const task = (extra: Partial<Task> = {}): Task => ({ key: "id:t1", id: "t1", file: "projects/demo/demo.org", line: 3, level: 1, title: "Hand off", state: "LOOK", tags: [], path: [], project: "Demo", sessions: [], ...extra });

test("each board edit is one org-edit call that names the task and expects the state the board showed", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir, { dispatch: { hosts: ["kit", "cog"], host: "kit", agent: "pi", agents: ["pi", "claude"] } });
	const calls: string[][] = [];
	const edits = new TaskEdits(config, async (argv) => {
		assert.deepEqual(argv.slice(0, 4), ["env", "ORG_EDIT_PROTECTED=feeds/asana.org", "ORG_EDIT_WAIT=25", "bash"], "it waits its turn behind a dispatcher pass");
		calls.push(argv.slice(5));
		return "ok\n";
	});
	const file = join(config.org.root, "projects/demo/demo.org");
	await edits.apply(task(), { action: "state", state: "DONE" }, "r1");
	await edits.apply(task(), { action: "assign", agent: "claude", host: "cog" }, "r2");
	await edits.apply(task({ sessions: ["herdr:kit/claude:abc@t1"] }), { action: "reply", text: " Always kit. ", resume: true, expect: "LOOK" }, "r3");
	await edits.apply(task({ id: undefined, path: ["Parent"] }), { action: "schedule", when: "fri 9:00" }, "r4");
	assert.deepEqual(await edits.apply(task({ revision: "a".repeat(64) }), { action: "title", title: " Hand it off " }, "r5"), { text: "ok\n", key: "id:t1" });
	assert.deepEqual(await edits.apply(task({ id: undefined, path: ["P"], revision: "b".repeat(64) }), { action: "title", title: "New" }, "r6"), { text: "ok\n", key: "projects/demo/demo.org::*P/New" }, "a rename moves an outline key");
	await edits.apply(task({ state: "TODO" }), { action: "assign", agent: "pi", when: "sat 9:00" }, "r7");
	await edits.apply(task({ file: "feeds/asana.org", protected: true, state: "TODO" }), { action: "state", state: "DONE" }, "r8");
	await edits.apply(task({ state: "AUTO", revision: "c".repeat(64) }), { action: "schedule", when: "2026-11-30 09:00" }, "r9");
	await edits.apply(task({ state: "DONE" }), { action: "state", state: "WORK", undo: true }, "r10");
	await edits.apply(task(), { action: "reply", text: "Biggs finished it.", close: true, expect: "LOOK" }, "r11");
	await edits.apply(task({ state: undefined }), { action: "state", state: "TODO" }, "r12");
	await edits.apply(task({ state: "HOLD" }), { action: "state", state: "" }, "r13");
	await edits.apply(task({ state: "LOOK" }), { action: "checkbox", line: 6, text: "Sticks", checked: true, revision: "d".repeat(64) }, "r14");
	await edits.apply(task({ state: "DONE" }), { action: "archive" }, "r15");
	// Back and forward: the state the change left, and the task's revision as it is now for a tick put back.
	await edits.apply(task({ state: "DONE" }), { action: "state", state: "LOOK", undo: true, expect: "DONE" }, "r16");
	await edits.apply(task({ revision: "e".repeat(64) }), { action: "checkbox", line: 6, text: "Sticks", checked: false, revision: "d".repeat(64), undo: true }, "r17");
	await edits.restore("projects/demo/archive.org", "id:t1");
	await edits.apply(task({ state: "TODO" }), { action: "trash" }, "r18");
	await edits.restore("projects/demo/trash.org", "id:t1");
	await edits.restore("projects/demo/archive/2026-11.org", "id:t1");
	assert.deepEqual(calls, [
		["todo", file, "id:t1", "DONE", "--expect", "LOOK"],
		["todo", file, "id:t1", "AUTO", "--expect", "LOOK", "--request", "r2", "--host", "cog", "--agent", "claude", "--who", "Alex", "--note", "Handed to claude on cog from June's board."],
		["reply", file, "id:t1", JSON.stringify({ who: "Alex", text: "Always kit.", expect: "LOOK" })],
		["todo", file, "id:t1", "AUTO", "--expect", "LOOK", "--request", "r3", "--host", "kit", "--agent", "claude", "--who", "Alex", "--note", "Resumed with claude on kit from June's board."],
		["schedule", file, "Parent / Hand off", "fri 9:00"],
		["update-task", file, "id:t1", JSON.stringify({ revision: "a".repeat(64), request: "r5", note: "Alex renamed it from June's board.", title: "Hand it off" })],
		["update-task", file, "P / Hand off", JSON.stringify({ revision: "b".repeat(64), request: "r6", note: "Alex renamed it from June's board.", title: "New" })],
		["schedule", file, "id:t1", "sat 9:00"],
		["todo", file, "id:t1", "AUTO", "--expect", "TODO", "--request", "r7", "--host", "kit", "--agent", "pi", "--who", "Alex", "--note", "Handed to pi on kit from June's board."],
		["todo", join(config.org.root, "feeds/asana.org"), "id:t1", "DONE", "--expect", "TODO", "--protected"],
		["reschedule-task", file, "id:t1", "2026-11-30 09:00", JSON.stringify({ revision: "c".repeat(64), request: "r9", note: "Moved from June's board.", who: "Alex" })],
		["todo", file, "id:t1", "WORK", "--expect", "DONE"],
		["reply", file, "id:t1", JSON.stringify({ who: "Alex", text: "Biggs finished it.", expect: "LOOK" })],
		["todo", file, "id:t1", "DONE", "--expect", "LOOK"],
		["todo", file, "id:t1", "TODO", "--expect", "NONE"],
		["todo", file, "id:t1", "NONE", "--expect", "HOLD"],
		["checkbox", file, "id:t1", JSON.stringify({ revision: "d".repeat(64), line: 6, text: "Sticks", checked: true })],
		["archive", file, "id:t1"],
		["todo", file, "id:t1", "LOOK", "--expect", "DONE"],
		["checkbox", file, "id:t1", JSON.stringify({ revision: "e".repeat(64), line: 6, text: "Sticks", checked: false })],
		["restore", join(config.org.root, "projects/demo/archive.org"), "id:t1"],
		["trash", file, "id:t1"],
		["restore", join(config.org.root, "projects/demo/trash.org"), "id:t1"],
		["restore", join(config.org.root, "projects/demo/archive/2026-11.org"), "id:t1"],
	]);
	assert.equal(headingOf(task({ id: undefined, path: ["A", "B"] })), "A / B / Hand off");
	const refused: [TaskEdit, Partial<Task>, RegExp][] = [
		[{ action: "state", state: "AUTO" as never }, {}, /assign a clanker for AUTO/],
		[{ action: "state", state: "WORK" }, { state: undefined }, /no state does not go to WORK; its next states are TODO, HOLD, DONE/],
		[{ action: "state", state: "" }, { state: "WORK" }, /WORK does not go to no state/],
		[{ action: "state", state: "LOOK", undo: true, expect: "DONE" }, { state: "WORK" }, /It is WORK now, so it is left as it is/],
		[{ action: "state", state: "DONE", undo: true, expect: "NONE" }, { state: "TODO" }, /It is TODO now, so it is left as it is/],
		[{ action: "state", state: "" }, { state: "TODO", protected: true, file: "feeds/asana.org" }, /only TODO or DONE/],
		[{ action: "checkbox", line: 0, text: "x", checked: true, revision: "d".repeat(64) }, {}, /A tick needs/],
		[{ action: "checkbox", line: 3, text: "x", checked: true, revision: "stale" }, {}, /A tick needs/],
		[{ action: "checkbox", line: 3, text: "x", checked: true, revision: "d".repeat(64) }, { protected: true, file: "feeds/asana.org" }, /only TODO or DONE/],
		[{ action: "assign", agent: "codex" }, {}, /Agent must be one of/],
		[{ action: "assign", agent: "pi", host: "lux" }, {}, /Host must be one of/],
		[{ action: "assign", agent: "pi" }, { state: "WORK" }, /Only a TODO, LOOK or HOLD/],
		[{ action: "reply", text: "  " }, {}, /needs words/],
		[{ action: "reply", text: "x", files: [{ name: "a.png", mimeType: "image/png", data: "not base64!" }] }, {}, /not valid base64/],
		[{ action: "reply", text: "x", files: Array.from({ length: 11 }, (_, i) => ({ name: `${i}.txt`, mimeType: "text/plain", data: "eA==" })) }, {}, /at most 10 files/],
		[{ action: "deadline", when: "fri\nSCHEDULED: <x>" }, {}, /Give a date/],
		[{ action: "nope" } as never, {}, /Unknown edit/],
		[{ action: "title", title: "two\nlines" }, { revision: "a".repeat(64) }, /one line/],
		[{ action: "title", title: "Fine" }, {}, /no revision/],
		[{ action: "state", state: "HOLD" }, { protected: true, file: "feeds/asana.org" }, /only TODO or DONE/],
		[{ action: "reply", text: "Hi" }, { protected: true, file: "feeds/asana.org" }, /only TODO or DONE/],
		[{ action: "assign", agent: "pi", when: "x".repeat(61) }, {}, /Give a date/],
		[{ action: "reply", text: "Back to you", resume: true, expect: "WORK" }, { state: "WORK" }, /Only a TODO, LOOK or HOLD/],
		// Resume and close only from the state the page showed: none given, or not the state the board now has.
		[{ action: "reply", text: "Back to you", resume: true }, {}, /Reply & resume needs the state the page showed/],
		[{ action: "reply", text: "Done here", close: true, expect: "" }, {}, /Reply & close needs the state the page showed/],
		[{ action: "reply", text: "Back to you", resume: true, expect: "LOOK" }, { state: "HOLD" }, /expected LOOK, found HOLD; read the task again/],
		[{ action: "reply", text: "Done here", close: true, expect: "LOOK" }, { state: "HOLD" }, /expected LOOK, found HOLD; read the task again/],
		[{ action: "reply", text: "Back to you", resume: true, expect: "NONE" }, {}, /expected NONE, found LOOK/],
		[{ action: "schedule", when: "fri 9:00" }, { state: "AUTO", revision: "c".repeat(64) }, /Pick a date and time/],
		[{ action: "schedule", when: "2026-11-30" }, { state: "AUTO", id: undefined }, /once the board has its ID/],
		[{ action: "state", state: "LOOK" }, { state: "TODO" }, /TODO does not go to LOOK; its next states are WORK, HOLD, DONE/],
		[{ action: "state", state: "WORK" }, { state: "AUTO" }, /AUTO does not go to WORK/],
		[{ action: "state", state: "WORK" }, { state: "DONE" }, /DONE does not go to WORK/, ],
		[{ action: "reply", text: "x", close: true, resume: true }, {}, /resumes the task or closes it/],
		[{ action: "reply", text: "x", close: true, expect: "DONE" }, { state: "DONE" }, /DONE does not go to DONE/],
		[{ action: "archive" }, { state: "LOOK" }, /Only a DONE task is archived/],
		[{ action: "archive" }, { state: "DONE", protected: true, file: "feeds/asana.org" }, /only TODO or DONE/],
	];
	for (const [edit, extra, error] of refused) await assert.rejects(edits.apply(task(extra), edit, "r"), error);
	await assert.rejects(edits.restore("projects/demo/demo.org", "id:t1"), /an archive.org, archive\/YYYY-MM.org or trash.org under the Org root/);
	await assert.rejects(edits.restore("../elsewhere/archive.org", "id:t1"), /under the Org root/);
	await assert.rejects(edits.restore("projects/demo/archive/notes.org", "id:t1"), /under the Org root/);
	await assert.rejects(edits.restore("projects/demo/archive.org", "a\nb"), /needs the task's heading/);
	assert.equal(calls.length, 24, "a refused edit runs nothing; undoing WORK to DONE goes back");
});

test("a board edit reports org-edit's own words, and says when the dispatcher held the file too long", async () => {
	const tmp = await tempDir();
	const config = testConfig(tmp.dir, { dispatch: { hosts: ["kit"], host: "kit" } });
	const busy = new TaskEdits(config, async () => { throw Object.assign(new Error("env ...: Command failed"), { exitCode: 75, stderr: "dispatcher or task edit busy; read the task again before retrying\n" }); });
	await assert.rejects(busy.apply(task(), { action: "state", state: "DONE" }, "r"), /held the file for over 25 s/);
	const silent = new TaskEdits(config, async () => { throw Object.assign(new Error("env ...: Command failed"), { exitCode: 1, stderr: "" }); });
	await assert.rejects(silent.apply(task(), { action: "state", state: "DONE" }, "r"), /without saying why/);
	const refuses = new TaskEdits(config, async () => { throw Object.assign(new Error("env ...: long command"), { exitCode: 255, stderr: "Loading x\nexpected LOOK, found AUTO; read the task again\n" }); });
	await assert.rejects(refuses.apply(task(), { action: "state", state: "DONE" }, "r"), (e: Error) => e.message === "expected LOOK, found AUTO; read the task again");
	await tmp.cleanup();
});

test("a reply that saved but could not resume or close says so, and a heading's new ID becomes its key", async () => {
	const tmp = await tempDir();
	const config = testConfig(tmp.dir, { dispatch: { hosts: ["kit"], host: "kit", agent: "pi", agents: ["pi"] } });
	const calls: string[][] = [];
	// The reply saves; the state change after it finds the task moved meanwhile.
	const edits = new TaskEdits(config, async (argv) => {
		const args = argv.slice(5);
		calls.push(args);
		if (args[0] === "todo") throw Object.assign(new Error("env ...: Command failed"), { exitCode: 255, stderr: "expected LOOK, found HOLD; read the task again\n" });
		return "* LOOK Hand off\n";
	});
	assert.deepEqual(await edits.apply(task(), { action: "reply", text: "Back to you", resume: true, expect: "LOOK" }, "r1"), { text: "* LOOK Hand off\n", key: "id:t1", warning: "Reply saved, but not resumed: expected LOOK, found HOLD; read the task again" });
	assert.deepEqual(await edits.apply(task(), { action: "reply", text: "Done here", close: true, expect: "LOOK" }, "r2"), { text: "* LOOK Hand off\n", key: "id:t1", warning: "Reply saved, but not closed: expected LOOK, found HOLD; read the task again" });
	assert.equal(calls.length, 4, "each reply is written once, its state change tried once");
	// Refused before the reply is written: an error, as any refusal, with nothing saved.
	const refused = new TaskEdits(config, async () => { throw Object.assign(new Error("env ...: Command failed"), { exitCode: 255, stderr: "expected LOOK, found HOLD; read the task again\n" }); });
	await assert.rejects(refused.apply(task(), { action: "reply", text: "Back to you", resume: true, expect: "LOOK" }, "r3"), /expected LOOK, found HOLD/);
	// A heading without an ID gains one from its files (org-edit prints it), or from a resume (its JSON).
	const printed: string[] = [];
	const ids = new TaskEdits(config, async (argv) => { const args = argv.slice(5); printed.push(args[2]!); return args[0] === "reply" ? "* LOOK Hand off\nid:9f0e-new\n" : `{"id":"9f0e-new","title":"Hand off","host":"kit","depends":[],"written":true}\n`; });
	const bare = task({ id: undefined, key: "projects/demo/demo.org::*Hand off" });
	assert.equal((await ids.apply(bare, { action: "reply", text: "x", files: [{ name: "a.txt", mimeType: "text/plain", data: "eA==" }] }, "r4")).key, "id:9f0e-new");
	assert.equal((await ids.apply(bare, { action: "reply", text: "x", files: [{ name: "a.txt", mimeType: "text/plain", data: "eA==" }], resume: true, expect: "LOOK" }, "r5")).key, "id:9f0e-new");
	assert.deepEqual(printed.slice(1), ["Hand off", "id:9f0e-new"], "the resume after it names the heading by its new ID");
	const resumedOnly = new TaskEdits(config, async (argv) => argv[5] === "reply" ? "* LOOK Hand off\n" : `{"id":"7a7a","title":"Hand off","host":"kit","depends":[],"written":true}\n`);
	assert.equal((await resumedOnly.apply(bare, { action: "reply", text: "x", resume: true, expect: "LOOK" }, "r6")).key, "id:7a7a");
	assert.equal((await resumedOnly.apply(task(), { action: "reply", text: "x" }, "r7")).key, "id:t1", "a heading with an ID keeps its key");
	await tmp.cleanup();
});

let hasEmacs = false;
try { execFileSync("emacs", ["--version"], { stdio: "ignore" }); hasEmacs = true; } catch { /* The org-edit test needs Emacs. */ }

test("through this checkout's org-edit, a board edits a task, refuses a stale state, replies and resumes", { skip: !hasEmacs }, async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const root = join(tmp.dir, "org");
	await mkdir(join(root, "projects", "demo"), { recursive: true });
	await mkdir(join(tmp.dir, "run"));
	const file = join(root, "projects", "demo", "demo.org");
	await writeFile(file, "#+TITLE: Demo\n\n* LOOK Hand off\n:PROPERTIES:\n:ID: 5b0c6c4e-1111-4222-8333-444455556666\n:HOST: kit\n:AGENT: pi\n:REVIEW: agent\n:ASKED: [2026-11-21 Sat 01:00]\n:END:\nBody.\n\n** Dialog\n- Agent [2026-11-18 Wed 15:40]: Kit or cog?\n\n* TODO Plain\n\n* TODO Rename me\n:PROPERTIES:\n:ID: 6c1d7d5f-2222-4333-8444-555566667777\n:END:\n");
	// Its own lock, state and Org root, never the live dispatcher's.
	const env = { ...process.env, HC_TERMINAL_ID: undefined, HOME: tmp.dir, XDG_RUNTIME_DIR: join(tmp.dir, "run"), XDG_STATE_HOME: join(tmp.dir, "state"), ORG_DISPATCH_HOST: "kit", ORG_DISPATCH_ROOT: root, ORG_DISPATCH_EMACS_INIT: join(tmp.dir, "none"), JUNE_CONFIG_DIR: join(tmp.dir, "june"), TZDIR: process.env.TZDIR ?? "/etc/zoneinfo" };
	const run = (argv: readonly string[], timeoutMs: number) => runProcess(["env", "-u", "HC_TERMINAL_ID", "-u", "CLAUDECODE", "-u", "PI_SESSION_ID", ...Object.entries(env).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`), ...argv], timeoutMs);
	const config = testConfig(tmp.dir, { org: { root, agendaFiles: join(tmp.dir, "agenda"), people: join(root, "areas/people.org") }, dispatch: { hosts: ["kit", "cog"], host: "kit", agent: "pi", agents: ["pi", "claude"] } });
	const edits = new TaskEdits(config, run);
	const handOff = task({ id: "5b0c6c4e-1111-4222-8333-444455556666", file: "projects/demo/demo.org", host: "kit", agent: "pi" });
	await edits.apply(handOff, { action: "reply", text: "Always kit.\nCog only launches what kit hands it.", resume: true, expect: "LOOK" }, "board:r1");
	let text = await readFile(file, "utf8");
	assert.match(text, /^\* AUTO Hand off/m, "reply and resume sets AUTO");
	assert.match(text, /^:LOGBOOK:\n(?:- .*\n)*- Alex \[.+\]: Always kit\. Cog only launches what kit hands it\.\n(?:- .*\n)*:END:$/m);
	assert.match(text, /^- Alex \[.+\]: Resumed with pi on kit from June's board\.$/m, "the resume is the user's, not June's");
	assert.match(text, /:REVIEW: +agent/, "the user's own resume keeps the heading's review");
	assert.doesNotMatch(text, /:DEPLOY:|June \[/);
	assert.doesNotMatch(text, /:ASKED:/, "leaving LOOK answers the question");
	await assert.rejects(edits.apply(handOff, { action: "state", state: "HOLD" }, "r2"), /expected LOOK, found AUTO/, "the board's stale state is refused");
	const plain = task({ id: undefined, title: "Plain", state: "TODO", file: "projects/demo/demo.org" });
	await edits.apply(plain, { action: "schedule", when: "2026-11-28 09:30" }, "r3");
	await edits.apply(plain, { action: "state", state: "WORK" }, "r4");
	text = await readFile(file, "utf8");
	assert.match(text, /^\* WORK Plain\nSCHEDULED: <2026-11-28 Sat 09:30>$/m);
	// The export's revision is the one update-task checks, so a rename from the board goes through.
	const list = join(tmp.dir, "agenda-files");
	await writeFile(list, `${file}\n`);
	const agenda = await loadAgenda(list, root, run, {});
	const exported = agenda.tasks["id:6c1d7d5f-2222-4333-8444-555566667777"]!;
	assert.match(exported.revision ?? "", /^[0-9a-f]{64}$/);
	await edits.apply(exported, { action: "title", title: "Renamed" }, "board:r5");
	text = await readFile(file, "utf8");
	assert.match(text, /^\* TODO Renamed$/m);
	await edits.apply(agenda.tasks["id:5b0c6c4e-1111-4222-8333-444455556666"]!, { action: "title", title: "Handed off" }, "board:r7");
	assert.match(await readFile(file, "utf8"), /^\* AUTO Handed off$/m, "a queued task can be renamed");
	const running = Object.values(agenda.tasks).find((t) => t.title === "Plain")!;
	await assert.rejects(edits.apply(running, { action: "title", title: "No" }, "board:r8"), /never running work/);
	await assert.rejects(edits.apply(exported, { action: "title", title: "Again" }, "board:r6"), /revision changed/, "a stale revision is refused");
	// A plain heading and back, and a tick at the revision the page read (Org.page), through the real org-edit.
	const boxed = join(root, "projects", "demo", "boxes.org");
	await writeFile(boxed, "* Reading list\nSCHEDULED: <2026-12-09 Wed>\n:PROPERTIES:\n:ID: 7d2e8e60-3333-4444-8555-666677778888\n:END:\n** Checklist [0/2]\n- [ ] One\n- [ ] Two\n* TODO After\n");
	const reading = task({ id: "7d2e8e60-3333-4444-8555-666677778888", file: "projects/demo/boxes.org", state: undefined, title: "Reading list" });
	await edits.apply(reading, { action: "state", state: "TODO" }, "r9");
	assert.match(await readFile(boxed, "utf8"), /^\* TODO Reading list\nSCHEDULED: <2026-12-09 Wed>$/m);
	await edits.apply({ ...reading, state: "TODO" }, { action: "state", state: "" }, "r10");
	assert.match(await readFile(boxed, "utf8"), /^\* Reading list\nSCHEDULED: <2026-12-09 Wed>$/m, "back to no state, planning kept");
	const { Org } = await import("../src/tools/org.ts");
	// A plain JavaScript module without types, shared with QML and the phone.
	const heading = "../desktop/heading.mjs";
	const { readHeading } = await import(heading);
	const read = await new Org(root).page("projects/demo/boxes.org", "id:7d2e8e60-3333-4444-8555-666677778888");
	const item = readHeading(read.text).sections[0].blocks[0].items[1];
	await edits.apply(reading, { action: "checkbox", line: item.line, text: item.text, checked: true, revision: read.revision }, "r11");
	assert.match(await readFile(boxed, "utf8"), /^\*\* Checklist \[1\/2\]\n- \[ \] One\n- \[X\] Two$/m, "the item the page drew is ticked and its cookie counts it");
	await assert.rejects(edits.apply(reading, { action: "checkbox", line: item.line, text: item.text, checked: false, revision: read.revision }, "r12"), /revision changed/, "a page read before the tick is refused");
	// A protected file takes the user's TODO or DONE and nothing else; org-edit refuses any other write to it.
	const asana = join(root, "feeds/asana.org");
	await mkdir(join(root, "feeds"), { recursive: true });
	await writeFile(asana, "* TODO Mirrored task\n:PROPERTIES:\n:ID: asana-1\n:ASANA_COMPLETED: false\n:END:\n");
	const mirrored = task({ id: "asana-1", key: "id:asana-1", file: "feeds/asana.org", title: "Mirrored task", state: "TODO", protected: true });
	await edits.apply(mirrored, { action: "state", state: "DONE" }, "board:r8");
	assert.match(await readFile(asana, "utf8"), /^\* DONE Mirrored task\nCLOSED: \[/m);
	await assert.rejects(run(["bash", join(import.meta.dirname, "../org/edit/org-edit"), "todo", asana, "id:asana-1", "TODO"], 60_000), /rebuilt by another program/, "without --protected, org-edit refuses");
	await assert.rejects(run(["bash", join(import.meta.dirname, "../org/edit/org-edit"), "todo", asana, "id:asana-1", "HOLD", "--protected"], 60_000), /only TODO or DONE/);
	const fresha = join(root, "feeds/fresha.org");
	await writeFile(fresha, "* TODO Appointment\n");
	await assert.rejects(run(["bash", join(import.meta.dirname, "../org/edit/org-edit"), "todo", fresha, "Appointment", "DONE"], 60_000), /generated by another program/, "nothing else in feeds/ is edited");
	await assert.rejects(run(["bash", join(import.meta.dirname, "../org/edit/org-edit"), "todo", file, "id:6c1d7d5f-2222-4333-8444-555566667777", "DONE", "--protected"], 60_000), /not a protected file/);
});

test("through this checkout's org-edit, a reply's files go to the heading's folder beside its Org file and are linked, never to its DIR", { skip: !hasEmacs }, async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const root = join(tmp.dir, "org");
	const repo = join(tmp.dir, "repo");
	await mkdir(join(root, "projects", "demo"), { recursive: true });
	await mkdir(join(tmp.dir, "run"));
	await mkdir(repo);
	const file = join(root, "projects", "demo", "demo.org");
	await writeFile(file, `* LOOK Hand off\n:PROPERTIES:\n:ID: 5b0c6c4e-1111-4222-8333-444455556666\n:HOST: kit\n:AGENT: pi\n:DIR: ${repo}\n:END:\n** Dialog\n- Agent [2026-11-18 Wed 15:40]: Look?\n`);
	const env = { ...process.env, HC_TERMINAL_ID: undefined, HOME: tmp.dir, XDG_RUNTIME_DIR: join(tmp.dir, "run"), XDG_STATE_HOME: join(tmp.dir, "state"), ORG_DISPATCH_HOST: "kit", ORG_DISPATCH_ROOT: root, ORG_DISPATCH_EMACS_INIT: join(tmp.dir, "none"), JUNE_CONFIG_DIR: join(tmp.dir, "june"), TZDIR: process.env.TZDIR ?? "/etc/zoneinfo" };
	const run = (argv: readonly string[], timeoutMs: number) => runProcess(["env", "-u", "HC_TERMINAL_ID", "-u", "CLAUDECODE", "-u", "PI_SESSION_ID", ...Object.entries(env).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`), ...argv], timeoutMs);
	const config = testConfig(tmp.dir, { org: { root, agendaFiles: join(tmp.dir, "agenda"), people: join(root, "areas/people.org") }, dispatch: { hosts: ["kit"], host: "kit", agent: "pi", agents: ["pi"] } });
	const data = join(tmp.dir, "data");
	const edits = new TaskEdits(config, run, undefined, data);
	const handOff = task({ id: "5b0c6c4e-1111-4222-8333-444455556666", file: "projects/demo/demo.org", host: "kit", agent: "pi" });
	const shot = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
	await edits.apply(handOff, { action: "reply", text: "This one.", files: [{ name: "../screen shot.png", mimeType: "image/png", data: shot.toString("base64") }] }, "board:a1");
	const folder = join(root, "projects", "demo", "data", "5b", "0c6c4e-1111-4222-8333-444455556666");
	assert.deepEqual(await readFile(join(folder, "screen shot.png")), shot, "the file's bytes, under its safe name, in the heading's folder");
	const text = await readFile(file, "utf8");
	assert.match(text, /^- Alex \[.+\]: This one\. Attached: \[\[file:data\/5b\/0c6c4e-1111-4222-8333-444455556666\/screen shot\.png\]\[screen shot\.png\]\]$/m);
	assert.match(text, /^\* LOOK Hand off/m, "a plain reply leaves the state");
	assert.deepEqual(await readdir(repo), [], "nothing goes to the heading's DIR");
	assert.deepEqual(await readdir(join(data, "attach-staging")), [], "the staged copy is gone");
	// Refused (a stale state for a resume here): no file, no entry, and nothing staged is left.
	const before = await readFile(file, "utf8");
	await assert.rejects(edits.apply({ ...handOff, state: "WORK" }, { action: "reply", text: "x", resume: true, expect: "WORK", files: [{ name: "late.txt", mimeType: "text/plain", data: "eA==" }] }, "board:a2"), /Only a TODO, LOOK or HOLD/);
	await assert.rejects(edits.apply({ ...handOff, file: "projects/demo/gone.org" }, { action: "reply", text: "x", files: [{ name: "late.txt", mimeType: "text/plain", data: "eA==" }] }, "board:a3"));
	assert.equal(await readFile(file, "utf8"), before);
	assert.deepEqual((await readdir(folder)).sort(), ["screen shot.png"]);
	assert.deepEqual(await readdir(join(data, "attach-staging")), []);
	// Reply & resume to a task that went to HOLD after the board read it LOOK: refused before the reply is written.
	await writeFile(file, before.replace("* LOOK Hand off", "* HOLD Hand off"));
	const held = await readFile(file, "utf8");
	await assert.rejects(edits.apply(handOff, { action: "reply", text: "Go on.", resume: true, expect: "LOOK", files: [{ name: "go.txt", mimeType: "text/plain", data: "eA==" }] }, "board:a4"), /expected LOOK, found HOLD/);
	assert.equal(await readFile(file, "utf8"), held, "no entry");
	assert.deepEqual((await readdir(folder)).sort(), ["screen shot.png"], "no file");
	// The board already read it HOLD while the page still showed LOOK (the page is the one pressed): refused the same.
	for (const edit of [{ resume: true }, { close: true }]) {
		await assert.rejects(edits.apply({ ...handOff, state: "HOLD" }, { action: "reply", text: "Go on.", expect: "LOOK", ...edit, files: [{ name: "go.txt", mimeType: "text/plain", data: "eA==" }] }, "board:a4b"), /expected LOOK, found HOLD/);
		await assert.rejects(edits.apply({ ...handOff, state: "HOLD" }, { action: "reply", text: "Go on.", ...edit, files: [{ name: "go.txt", mimeType: "text/plain", data: "eA==" }] }, "board:a4c"), /needs the state the page showed/);
	}
	assert.equal(await readFile(file, "utf8"), held, "still no entry");
	assert.deepEqual((await readdir(folder)).sort(), ["screen shot.png"], "still no file");
	assert.deepEqual(await readdir(join(data, "attach-staging")), [], "nothing staged");
	await writeFile(file, before);
	// Moved to HOLD in the moment between the reply and its resume: the reply stays, once, and the answer says so.
	const racing = new TaskEdits(config, async (argv, ms) => {
		const out = await run(argv, ms);
		if (argv.includes("reply")) await writeFile(file, (await readFile(file, "utf8")).replace("* LOOK Hand off", "* HOLD Hand off"));
		return out;
	}, undefined, data);
	const raced = await racing.apply(handOff, { action: "reply", text: "Go on.", resume: true, expect: "LOOK", files: [{ name: "go.txt", mimeType: "text/plain", data: "eA==" }] }, "board:a5");
	assert.match(raced.warning ?? "", /^Reply saved, but not resumed: expected LOOK, found HOLD/);
	const after = await readFile(file, "utf8");
	assert.equal(after.match(/Go on\./g)?.length, 1, "one entry");
	assert.match(after, /^\* HOLD Hand off/m, "not resumed");
	assert.deepEqual((await readdir(folder)).sort(), ["go.txt", "screen shot.png"], "one file");
	assert.deepEqual(await readdir(join(data, "attach-staging")), []);
	// A heading without an ID gets one for its files, and the answer's key is that ID's.
	await writeFile(file, `${after}* TODO Loose end\n`);
	const loose = task({ id: undefined, key: "projects/demo/demo.org::*Loose end", title: "Loose end", state: "TODO", file: "projects/demo/demo.org" });
	const done = await edits.apply(loose, { action: "reply", text: "", files: [{ name: "note.txt", mimeType: "text/plain", data: "eA==" }] }, "board:a6");
	const id = /^\* TODO Loose end\n:PROPERTIES:\n:ID: +(\S+)$/m.exec(await readFile(file, "utf8"))?.[1];
	assert.ok(id, "it has an ID now");
	assert.equal(done.key, `id:${id}`);
});

test("a client edits a task by key, and the boards refresh at once", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	const raw = { today: "2026-11-21", days: [{ date: "2026-11-21", entries: [] }], tasks: { "id:t1": { file: join(tmp.dir, "org", "w.org"), line: 1, level: 1, title: "Hand off", state: "LOOK", id: "t1", tags: [], path: [], sessions: [] } } };
	let exports = 0;
	const boards = new Boards({ config: { ...config, org: { ...config.org, root: join(tmp.dir, "org") } }, herdr: new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] })), seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), run: async () => { exports++; return JSON.stringify(raw); } });
	const applied: unknown[] = [];
	await openTestDaemon({ ...tmp, faux: fauxProvider(), boards, edits: { apply: async (task, edit, request) => { applied.push([task.key, edit, request.startsWith("board:")]); return edit.action === "reply" ? { text: "* LOOK Hand off\nid:t9\n", key: "id:t9", warning: "Reply saved, but not resumed: expected LOOK, found HOLD" } : { text: "* WORK Hand off\n", key: task.key }; } } });
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	const reply = await client.request({ op: "task", requestId: randomUUID(), key: "id:t1", edit: { action: "state", state: "WORK" } });
	assert.deepEqual(reply.type === "task" ? [reply.key, reply.text] : reply, ["id:t1", "* WORK Hand off"]);
	assert.deepEqual(applied, [["id:t1", { action: "state", state: "WORK" }, true]]);
	await until(async () => exports >= 2, 10_000);
	// A reply saved without its resume, to a heading that gained an ID: the answer says both.
	const saved = await client.request({ op: "task", requestId: randomUUID(), key: "id:t1", edit: { action: "reply", text: "x", resume: true, expect: "LOOK" } });
	assert.deepEqual(saved.type === "task" ? [saved.key, saved.from, saved.warning] : saved, ["id:t9", "id:t1", "Reply saved, but not resumed: expected LOOK, found HOLD"]);
	const missing = await client.request({ op: "task", requestId: randomUUID(), key: "id:gone", edit: { action: "state", state: "DONE" } });
	assert.equal(missing.type, "error");
});

test("the watch star starts June's follow of a task by its ID, and a task without one is refused", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	const raw = { today: "2026-12-14", days: [{ date: "2026-12-14", entries: [] }], tasks: {
		"id:t1": { file: join(tmp.dir, "org", "w.org"), line: 1, level: 1, title: "Hand off", state: "LOOK", id: "t1", host: "kit", tags: [], path: [], sessions: [] },
		"w.org::*Loose": { file: join(tmp.dir, "org", "w.org"), line: 3, level: 1, title: "Loose", state: "TODO", tags: [], path: [], sessions: [] },
	} };
	const boards = new Boards({ config: { ...config, org: { ...config.org, root: join(tmp.dir, "org") } }, herdr: new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] })), seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), run: async () => JSON.stringify(raw) });
	const followed: unknown[] = [];
	await openTestDaemon({ ...tmp, faux: fauxProvider(), boards, watcher: { follow: async (_tx, input) => { followed.push(input); return 1; } } });
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	const on = await client.request({ op: "watch", requestId: randomUUID(), key: "id:t1", on: true });
	assert.deepEqual(on.type === "watch" ? [on.key, on.on] : on, ["id:t1", true]);
	assert.equal(followed.length, 1);
	const input = followed[0] as { id: string; title: string; host: string; adopted: boolean; request: string };
	assert.deepEqual([input.id, input.title, input.host, input.adopted, input.request.startsWith("watch:")], ["t1", "Hand off", "kit", true, true]);
	// Stopping a task June never followed is no error.
	const off = await client.request({ op: "watch", requestId: randomUUID(), key: "id:t1", on: false });
	assert.deepEqual(off.type === "watch" ? [off.key, off.on] : off, ["id:t1", false]);
	const loose = await client.request({ op: "watch", requestId: randomUUID(), key: "w.org::*Loose", on: true });
	assert.equal(loose.type, "error");
	assert.equal(followed.length, 1);
});

test("a folder under the home folder is written from ~", () => {
	assert.equal(fromHome("/home/a/org/projects", "/home/a"), "~/org/projects");
	assert.equal(fromHome("/home/a", "/home/a"), "~");
	assert.equal(fromHome("/home/ab/org", "/home/a"), "/home/ab/org");
	assert.equal(fromHome("/srv/org", "/home/a"), "/srv/org");
});

test("a client reads a task's whole heading by key, with the boards' revision, and learns when it is stale", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	const root = join(tmp.dir, "org");
	await mkdir(root, { recursive: true });
	const file = join(root, "w.org");
	const heading = "* LOOK Prototype a helper :research:\n:PROPERTIES:\n:ID: t1\n:AGENT: pax\n:END:\n** Scope\nOne process.\n** Dialog\n- Pax [2026-12-04 Fri 22:02]: Ready.\n";
	await writeFile(file, `#+TITLE: Fixture\n\n${heading}* TODO Next\n`);
	const { createHash } = await import("node:crypto");
	const revision = createHash("sha256").update(heading.replace(/\n+$/, "")).digest("hex");
	const raw = () => ({ today: "2026-12-05", days: [{ date: "2026-12-05", entries: [] }], tasks: { "id:t1": { file, line: 3, level: 1, title: "Prototype a helper", state: "LOOK", id: "t1", tags: ["research"], path: [], sessions: [], revision } } });
	const boards = new Boards({ config: { ...config, org: { ...config.org, root } }, herdr: new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] })), seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), run: async () => JSON.stringify(raw()) });
	await openTestDaemon({ ...tmp, config: { org: { ...config.org, root } }, faux: fauxProvider(), boards });
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	const reply = await client.request({ op: "heading", requestId: randomUUID(), key: "id:t1" });
	assert.deepEqual(reply.type === "heading" ? [reply.line, reply.text, reply.revision, reply.stale] : reply, [3, heading.trimEnd(), revision, undefined]);
	// Where its relative file: links start: its Org file's folder, from ~ when under the home folder.
	assert.equal(reply.type === "heading" ? reply.dir : "", fromHome(root));
	// The file changed after the boards read it: the page shows the newer text and says the board is behind.
	await writeFile(file, `#+TITLE: Fixture\n\n${heading}- Jon [2026-12-05 Sat 09:00]: Thanks.\n* TODO Next\n`);
	const newer = await client.request({ op: "heading", requestId: randomUUID(), key: "id:t1" });
	assert.ok(newer.type === "heading" && newer.stale === true && newer.text.endsWith("Thanks."));
	assert.equal((await client.request({ op: "heading", requestId: randomUUID(), key: "id:gone" })).type, "error");
	// Nothing was written.
	assert.match(await readFile(file, "utf8"), /Thanks\.\n\* TODO Next\n$/);
});

test("a client reads a document a task links, with the Editor's link and the boards' task when it is one", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	const root = join(tmp.dir, "org");
	await mkdir(root, { recursive: true });
	const file = join(root, "w.org");
	const id = "11111111-2222-3333-4444-555555555555";
	const old = "99999999-2222-3333-4444-555555555555";
	await writeFile(file, `#+TITLE: Fixture\n\n* LOOK Prototype\n:PROPERTIES:\n:ID: ${id}\n:END:\nBody.\n* Plain\n`);
	await writeFile(join(root, "archive.org"), `* DONE Long gone\n:PROPERTIES:\n:ID: ${old}\n:END:\nOld.\n`);
	const raw = () => ({ today: "2026-12-05", days: [{ date: "2026-12-05", entries: [] }], tasks: { [`id:${id}`]: { file, line: 3, level: 1, title: "Prototype", state: "LOOK", id, tags: [], path: [], sessions: [], revision: "r" } } });
	const boards = new Boards({ config: { ...config, org: { ...config.org, root } }, herdr: new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] })), seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), run: async () => JSON.stringify(raw()) });
	await openTestDaemon({ ...tmp, config: { org: { ...config.org, root } }, faux: fauxProvider(), boards });
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	const ask = async (link: string) => { const r = await client.request({ op: "document", requestId: randomUUID(), link }); return r.type === "document" ? r : { error: r.type === "error" ? r.message : r.type }; };
	const at = `file:${fromHome(file)}`;
	const whole = await ask(at);
	assert.ok(!("error" in whole));
	assert.deepEqual([whole.link, whole.edit, whole.task, whole.format], [at, at, undefined, "org"]);
	for (const link of [`id:${id}`, `${at}::*Prototype`]) {
		const one = await ask(link);
		assert.ok(!("error" in one));
		assert.deepEqual([one.line, one.task, one.edit, one.text.split("\n")[0]], [3, `id:${id}`, `${at}::3`, "* LOOK Prototype"], link);
	}
	const plain = await ask(`${at}::*Plain`);
	assert.ok(!("error" in plain) && plain.line === 8 && plain.task === undefined, "a heading that is no task");
	// Finished tasks move to the archive beside their file; a link to one still reads.
	for (const link of [`id:${old}`, `${at}::*Long gone`]) {
		const gone = await ask(link);
		assert.ok(!("error" in gone));
		assert.deepEqual([gone.path.split("/").at(-1), gone.line], ["archive.org", 1], link);
	}
	assert.match(String(((await ask("id:00000000-2222-3333-4444-555555555555")) as { error: string }).error), /No Org heading has that ID/);
	assert.match(String(((await ask(`file:${root}/gone.org`)) as { error: string }).error), /Couldn't find gone\.org/);
	assert.match(String(((await ask("file:/etc/passwd")) as { error: string }).error), /Only an Org or Markdown/);
});

test("a client finds tasks by their words, each with its board key when the agenda has it", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	const root = join(tmp.dir, "org");
	await mkdir(root, { recursive: true });
	const file = join(root, "w.org");
	await writeFile(file, "#+TITLE: Fixture\n\n* LOOK Prototype a helper\n:PROPERTIES:\n:ID: t1\n:END:\n** Scope\nOne helper process.\n* TODO Next helper\n");
	const raw = () => ({ today: "2026-12-05", days: [{ date: "2026-12-05", entries: [] }], tasks: { "id:t1": { file, line: 3, level: 1, title: "Prototype a helper", state: "LOOK", id: "t1", tags: [], path: [], sessions: [], fileTitle: "Fixture" } } });
	const boards = new Boards({ config: { ...config, org: { ...config.org, root } }, herdr: new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] })), seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), run: async () => JSON.stringify(raw()) });
	await openTestDaemon({ ...tmp, config: { org: { ...config.org, root } }, faux: fauxProvider(), boards });
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	const reply = await client.request({ op: "find", requestId: randomUUID(), query: "process" });
	assert.deepEqual(reply.type === "find" ? [reply.results.map((r) => [r.key, r.title, r.state, r.match, r.project]), reply.more] : reply, [[["id:t1", "Prototype a helper", "LOOK", "One helper process.", "Fixture"]], false]);
	const both = await client.request({ op: "find", requestId: randomUUID(), query: "helper" });
	assert.deepEqual(both.type === "find" ? both.results.map((r) => [r.key, r.title, r.project]) : both, [["id:t1", "Prototype a helper", "Fixture"], [undefined, "Next helper", "Fixture"]], "one the agenda lacks has no key, and its project from its file's title");
	const one = await client.request({ op: "find", requestId: randomUUID(), query: "helper", limit: 1 });
	assert.deepEqual(one.type === "find" ? [one.results.length, one.more] : one, [1, true]);
	assert.equal((await client.request({ op: "find", requestId: randomUUID(), query: 3 as never })).type, "error");
});

test("a heading read right after an edit gave its task a new key waits for the boards to have it", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	const root = join(tmp.dir, "org");
	await mkdir(root, { recursive: true });
	const file = join(root, "w.org");
	await writeFile(file, "* TODO Loose end\nBody.\n");
	let id: string | undefined;
	const raw = () => ({ today: "2026-12-06", days: [{ date: "2026-12-06", entries: [] }], tasks: { [id ? `id:${id}` : "w.org::*Loose end"]: { file, line: 1, level: 1, title: "Loose end", state: "TODO", ...(id ? { id } : {}), tags: [], path: [], sessions: [] } } });
	// The export after the edit takes a while, as a real one does.
	const boards = new Boards({ config: { ...config, org: { ...config.org, root } }, herdr: new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] })), seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), run: async () => { if (id) await new Promise((r) => setTimeout(r, 400)); return JSON.stringify(raw()); } });
	const edits = { apply: async () => { id = "5e1f-new"; await writeFile(file, `* TODO Loose end\n:PROPERTIES:\n:ID: ${id}\n:END:\nBody.\n** Dialog\n- Jon [2026-12-06 Sun 12:00]: x\n  Attached: [[file:data/5e/1f-new/a.txt][a.txt]]\n`); return { text: "* TODO Loose end\nid:5e1f-new\n", key: `id:${id}` }; } };
	await openTestDaemon({ ...tmp, config: { org: { ...config.org, root } }, faux: fauxProvider(), boards, edits });
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	const answer = await client.request({ op: "task", requestId: randomUUID(), key: "w.org::*Loose end", edit: { action: "reply", text: "x", files: [{ name: "a.txt", mimeType: "text/plain", data: "eA==" }] } });
	assert.deepEqual(answer.type === "task" ? [answer.key, answer.from] : answer, ["id:5e1f-new", "w.org::*Loose end"]);
	const read = await client.request({ op: "heading", requestId: randomUUID(), key: "id:5e1f-new" });
	assert.ok(read.type === "heading" && read.text.includes("Attached: [[file:data/5e/1f-new/a.txt]"), JSON.stringify(read));
});

test("a heading without an ID is read by its title, not a line that shifted since the boards read it", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	const root = join(tmp.dir, "org");
	await mkdir(root, { recursive: true });
	const file = join(root, "w.org");
	await writeFile(file, "#+TITLE: Fixture\n\n* TODO Plain task\nIts body.\n* TODO Other\n");
	// The boards read it as written here, with the revision the agenda export gives (its subtree's SHA-256).
	const revision = createHash("sha256").update("* TODO Plain task\nIts body.").digest("hex");
	const raw = () => ({ today: "2026-12-05", days: [{ date: "2026-12-05", entries: [] }], tasks: { "w.org:3": { file, line: 3, level: 1, title: "Plain task", state: "TODO", revision, tags: [], path: [], sessions: [] } } });
	const boards = new Boards({ config: { ...config, org: { ...config.org, root } }, herdr: new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] })), seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), run: async () => JSON.stringify(raw()) });
	await openTestDaemon({ ...tmp, config: { org: { ...config.org, root } }, faux: fauxProvider(), boards });
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	const agenda = await client.request({ op: "agenda", requestId: randomUUID() });
	const key = agenda.type === "agenda" ? Object.keys(agenda.agenda.tasks)[0]! : "";
	assert.match(key, /Plain task/);
	// Edited elsewhere: a new heading above puts another one on line 3 before the boards read the file again.
	await writeFile(file, "#+TITLE: Fixture\n\n* TODO Different secret task\n* TODO Plain task\nIts body.\n* TODO Other\n");
	const reply = await client.request({ op: "heading", requestId: randomUUID(), key });
	assert.deepEqual(reply.type === "heading" ? [reply.line, reply.text] : reply, [4, "* TODO Plain task\nIts body."]);
	// Two headings by that title: the one at the boards' line is read only while it is exactly what they read.
	await writeFile(file, "#+TITLE: Fixture\n\n* TODO Plain task\nIts body.\n* TODO Plain task\n");
	const twin = await client.request({ op: "heading", requestId: randomUUID(), key });
	assert.deepEqual(twin.type === "heading" ? [twin.line, twin.text] : twin, [3, "* TODO Plain task\nIts body."]);
	// Anything else at that line is refused, never sent under this task's key: another heading there, one whose title
	// merely contains this one's, or this very heading edited since (it cannot be told from its twin).
	for (const text of [
		"* TODO Other\n* TODO Plain task\n* TODO Plain task\n",
		"* TODO Plain task two\nAnother task's private body.\n* TODO Plain task\nIts body.\n* TODO Plain task\n",
		"* TODO Plain task\nIts body, edited.\n* TODO Plain task\n",
		"* TODO Plain task\n* TODO Plain task\nIts body.\n",
	]) {
		await writeFile(file, `#+TITLE: Fixture\n\n${text}`);
		const reply = await client.request({ op: "heading", requestId: randomUUID(), key });
		assert.equal(reply.type, "error", `refused for ${JSON.stringify(text)}: ${JSON.stringify(reply)}`);
		assert.equal("text" in reply, false);
	}
});

test("an ID-less heading that shares its title is refused when the boards gave no revision to tell it by", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	const root = join(tmp.dir, "org");
	await mkdir(root, { recursive: true });
	const file = join(root, "w.org");
	await writeFile(file, "#+TITLE: Fixture\n\n* TODO Plain task\nIts body.\n* TODO Plain task\n");
	const raw = () => ({ today: "2026-12-05", days: [{ date: "2026-12-05", entries: [] }], tasks: { "w.org:3": { file, line: 3, level: 1, title: "Plain task", state: "TODO", tags: [], path: [], sessions: [] } } });
	const boards = new Boards({ config: { ...config, org: { ...config.org, root } }, herdr: new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] })), seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), run: async () => JSON.stringify(raw()) });
	await openTestDaemon({ ...tmp, config: { org: { ...config.org, root } }, faux: fauxProvider(), boards });
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	const agenda = await client.request({ op: "agenda", requestId: randomUUID() });
	const key = agenda.type === "agenda" ? Object.keys(agenda.agenda.tasks)[0]! : "";
	assert.equal((await client.request({ op: "heading", requestId: randomUUID(), key })).type, "error");
});

test("a task's next edit waits for the agenda to be read again, so it sees what the last one wrote", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	let state = "TODO";
	const raw = () => ({ today: "2026-11-21", days: [{ date: "2026-11-21", entries: [] }], tasks: { "id:t1": { file: join(tmp.dir, "org", "w.org"), line: 1, level: 1, title: "Hand off", state, id: "t1", tags: [], path: [], sessions: [] } } });
	// The export is slow, as it is on kit; the answer to an edit must not wait for it.
	const boards = new Boards({ config: { ...config, org: { ...config.org, root: join(tmp.dir, "org") } }, herdr: new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] })), seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }),
		run: async () => { await new Promise((r) => setTimeout(r, 300)); return JSON.stringify(raw()); } });
	const saw: string[] = [];
	await openTestDaemon({ ...tmp, faux: fauxProvider(), boards, edits: { apply: async (task, edit) => { saw.push(task.state ?? ""); state = (edit as { state: string }).state; return { text: "", key: task.key }; } } });
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	await client.request({ op: "agenda", requestId: randomUUID() });
	const started = Date.now();
	const first = await client.request({ op: "task", requestId: randomUUID(), key: "id:t1", edit: { action: "state", state: "WORK" } });
	assert.equal(first.type, "task");
	assert.ok(Date.now() - started < 250, "answered before the agenda is read again");
	const second = await client.request({ op: "task", requestId: randomUUID(), key: "id:t1", edit: { action: "state", state: "DONE" } });
	assert.equal(second.type, "task");
	assert.deepEqual(saw, ["TODO", "WORK"], "the second edit saw the first one's state");
});

test("a task with no HOST runs on its clanker's host, and an unnamed harness's reply goes to its session's", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const data = join(tmp.dir, "data");
	await mkdir(join(data, "clankers", "pax"), { recursive: true });
	await writeFile(join(data, "clankers", "pax", "CARD.org"), "* Pax\n:PROPERTIES:\n:HOST: kit\n:HARNESS: claude\n:END:\nCareful.\n");
	const calls: string[][] = [];
	const edits = new TaskEdits(testConfig(tmp.dir, { dispatch: { hosts: ["kit", "cog", "bot"], host: "bot", agent: "pi", agents: ["pi", "claude"] } }), async (argv) => { calls.push(argv.slice(5)); return "ok\n"; }, undefined, data);
	const reply = { action: "reply", text: "Go on.", resume: true, expect: "LOOK" } as const;
	const sessions = ["herdr:cog/claude:abc@t1"];
	await edits.apply(task({ agent: "pax", sessions }), reply, "r1");
	await edits.apply(task({ sessions }), reply, "r2");
	await edits.apply(task({ host: "bot", agent: "claude", sessions }), reply, "r3");
	await edits.apply(task({ agent: "pi" }), reply, "r4");
	await edits.apply(task(), { action: "assign", agent: "pax" }, "r5");
	assert.deepEqual(calls.filter((c) => c.includes("AUTO")).map((c) => c[c.indexOf("--host") + 1]), ["kit", "cog", "bot", "bot", "kit"]);
});

test("TaskEdits.create writes a direct task, implies AUTO when assigned, and refuses invalid inputs", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const data = join(tmp.dir, "data");
	await mkdir(join(data, "clankers", "pax"), { recursive: true });
	await writeFile(join(data, "clankers", "pax", "CARD.org"), "* Pax\n:PROPERTIES:\n:HOST: cog\n:HARNESS: claude\n:END:\n");
	const calls: string[][] = [];
	const config = testConfig(tmp.dir, {
		org: { root: join(tmp.dir, "org"), agendaFiles: join(tmp.dir, "agenda-files"), people: join(tmp.dir, "org/areas/people.org"), protected: ["feeds/asana.org"] },
		dispatch: { hosts: ["kit", "cog"], host: "kit", agent: "pi", agents: ["pi", "claude"] },
	});
	const edits = new TaskEdits(config, async (argv) => {
		const args = argv.slice(5);
		calls.push(args);
		const spec = JSON.parse(args[2]!);
		return JSON.stringify({ id: "new-uuid-1", heading: spec.title, state: spec.state, written: true }) + "\n";
	}, undefined, data);

	const res1 = await edits.create({ file: "todo.org", title: "Buy coffee", scheduled: "2026-12-22 09:00" }, "board:req-1");
	assert.deepEqual(res1, { key: "id:new-uuid-1", id: "new-uuid-1", file: "todo.org", title: "Buy coffee", state: "TODO", written: true });
	assert.equal(calls[0]![0], "create-task");
	assert.deepEqual(JSON.parse(calls[0]![2]!), { title: "Buy coffee", state: "TODO", request: "board:req-1", scheduled: "2026-12-22 09:00" });

	// Assigning a clanker implies AUTO and resolves its card's host automatically.
	const res2 = await edits.create({ file: "projects/june/june.org", title: "Fix scroll", state: "TODO", agent: "pax" }, "board:req-2");
	assert.equal(res2.state, "AUTO");
	assert.deepEqual(JSON.parse(calls[1]![2]!), { title: "Fix scroll", state: "AUTO", request: "board:req-2", agent: "pax", host: "cog" });

	await assert.rejects(edits.create({ file: "feeds/asana.org", title: "Blocked" }, "r"), /rebuilt by another program/);
	await assert.rejects(edits.create({ file: "../escape.org", title: "Bad" }, "r"), /writable \.org/);
	await assert.rejects(edits.create({ file: "todo.org", title: "  " }, "r"), /one line/);
	await assert.rejects(edits.create({ file: "todo.org", title: "No agent", state: "AUTO" }, "r"), /Assign a clanker or harness/);
	await assert.rejects(edits.create({ file: "todo.org", title: "Bad host", state: "AUTO", agent: "pi", host: "mars" }, "r"), /Host must be one of/);
	assert.equal(calls.length, 2);
});

test("TaskEdits defaults an unassigned owned-file task's agent and host to its file owner", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const data = join(tmp.dir, "data");
	const config = testConfig(tmp.dir, { dispatch: { hosts: ["kit", "cog", "bot"], host: "kit", agent: "pi", agents: ["pi", "claude"] } });
	await mkdir(join(data, "clankers", "tally"), { recursive: true });
	await writeFile(
		join(data, "clankers", "tally", "CARD.org"),
		`* Tally\n:PROPERTIES:\n:HOST: bot\n:HARNESS: claude\n:OWNS: ${join(config.org.root, "finance")}\n:END:\nFinance.\n`,
	);
	const calls: string[][] = [];
	const edits = new TaskEdits(config, async (argv) => { calls.push(argv.slice(5)); return "ok\n"; }, undefined, data);
	const owned = task({ file: "finance/finance.org" });
	assert.equal(edits.agentOf(owned), "tally");
	assert.equal(edits.hostOf(owned), "bot");
	// Reply & resume hands an unassigned owned-file task to its owner on its owner's host.
	await edits.apply(owned, { action: "reply", text: "Check statement.", resume: true, expect: "LOOK" }, "r1");
	const autoCall = calls.find((c) => c.includes("AUTO"))!;
	assert.equal(autoCall[autoCall.indexOf("--agent") + 1], "tally");
	assert.equal(autoCall[autoCall.indexOf("--host") + 1], "bot");
	// A harness tag keeps the default host and agent instead of the file owner.
	const tagged = task({ file: "finance/finance.org", tags: ["claude"] });
	assert.equal(edits.agentOf(tagged), "pi");
	assert.equal(edits.hostOf(tagged), "kit");
});

test("Boards infers an owned-file task's host and watch follows it on that host", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const data = join(tmp.dir, "data");
	const root = join(tmp.dir, "org");
	await mkdir(join(data, "clankers", "tally"), { recursive: true });
	await writeFile(
		join(data, "clankers", "tally", "CARD.org"),
		`* Tally\n:PROPERTIES:\n:HOST: bot\n:HARNESS: claude\n:OWNS: ${join(root, "finance")}\n:END:\nFinance.\n`,
	);
	const config = testConfig(tmp.dir, {
		org: { root, agendaFiles: join(tmp.dir, "agenda-files"), people: join(root, "areas/people.org"), protected: ["feeds/asana.org"] },
		dispatch: { hosts: ["kit", "bot"], host: "kit", agent: "pi", agents: ["pi", "claude"] },
	});
	const raw = {
		today: "2026-12-28",
		days: [{ date: "2026-12-28", entries: [] }],
		tasks: {
			"id:owned1": { file: join(root, "finance/finance.org"), line: 1, level: 1, title: "File statement", state: "TODO", id: "owned1", tags: [], path: [], sessions: [] },
			"id:tagged1": { file: join(root, "finance/finance.org"), line: 5, level: 1, title: "Harness override", state: "TODO", id: "tagged1", tags: ["claude"], path: [], sessions: [] },
		},
	};
	const boards = new Boards({ config, herdr: new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] })), seenFile: join(tmp.dir, "seen.json"), log: createLogger(), run: async () => JSON.stringify(raw), dataDir: data });
	const followed: { id: string; host: string }[] = [];
	const edits = new TaskEdits(config, async () => "ok\n", undefined, data);
	await openTestDaemon({ ...tmp, config: { org: config.org, dispatch: config.dispatch }, faux: fauxProvider(), boards, edits, watcher: { follow: async (_tx, input) => { followed.push({ id: input.id, host: input.host }); return 1; } } });
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	const agenda = await client.request({ op: "agenda", requestId: randomUUID() });
	assert.equal(agenda.type, "agenda");
	assert.equal(agenda.agenda.tasks["id:owned1"]?.host, "bot");
	assert.equal(agenda.agenda.tasks["id:tagged1"]?.host, undefined);
	await client.request({ op: "watch", requestId: randomUUID(), key: "id:owned1", on: true });
	await client.request({ op: "watch", requestId: randomUUID(), key: "id:tagged1", on: true });
	assert.deepEqual(followed, [{ id: "owned1", host: "bot" }, { id: "tagged1", host: "kit" }]);
});

test("TaskEdits routes queued AUTO reschedules to a remote runner and keeps local ones local", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir, {
		herdr: { host: "bot", hosts: { kit: {}, cog: {} }, allowPrompt: false },
		dispatch: { hosts: ["bot", "kit", "cog"], host: "bot", agent: "pi", agents: ["pi", "claude"] },
	});
	const localCalls: string[][] = [];
	const routed: unknown[] = [];
	let unavailable = false;
	const runners = {
		async command(host: string, op: string, request: Record<string, unknown>) {
			if (unavailable) throw new RunnerUnavailable(`${host}'s runner is not connected.`);
			routed.push({ host, op, request });
			return { id: "t1", state: "AUTO", scheduled: "<2026-12-30 Wed 09:00>", written: true };
		},
	};
	const edits = new TaskEdits(config, async (argv) => { localCalls.push(argv.slice(5)); return "ok\n"; }, undefined, undefined, undefined, runners);
	const rev = "a".repeat(64);

	// Remote AUTO task (kit) routes via runners instead of running org-edit locally on bot.
	const remoteRes = await edits.apply(task({ state: "AUTO", host: "kit", revision: rev }), { action: "schedule", when: "2026-12-30 09:00" }, "r-remote");
	assert.equal(localCalls.length, 0);
	assert.deepEqual(routed, [{
		host: "kit",
		op: "reschedule-task",
		request: { file: "projects/demo/demo.org", heading: "id:t1", revision: rev, scheduled: "2026-12-30 09:00", note: "Moved from June's board.", key: "r-remote" },
	}]);
	assert.match(remoteRes.text, /"written":true/);

	// Local AUTO task (bot) still uses local org-edit reschedule-task.
	await edits.apply(task({ state: "AUTO", host: "bot", revision: rev }), { action: "schedule", when: "2026-12-30 10:00" }, "r-local");
	assert.equal(localCalls.length, 1);
	assert.equal(localCalls[0]![0], "reschedule-task");

	// Offline runner is refused without touching bot's synced copy.
	unavailable = true;
	await assert.rejects(
		edits.apply(task({ state: "AUTO", host: "cog", revision: rev }), { action: "schedule", when: "2026-12-30 11:00" }, "r-down"),
		/cog's runner is not connected.*awake and connected/,
	);
	assert.equal(localCalls.length, 1);
});
