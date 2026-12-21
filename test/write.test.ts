import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { runProcess } from "../src/tools/herdr.ts";
import { Org } from "../src/tools/org.ts";
import { OrgWrites } from "../src/tools/write.ts";
import { orgFixture, tempDir, testConfig } from "./helpers.ts";

const SCHOOL = `#+TITLE: School

* Pickup
Doors open at 15:30.

** Contacts
- Office: 555-0100

* Field trip
:PROPERTIES:
:ID: trip-1
:END:
`;

const PROJECT = `#+TITLE: Garden
#+CATEGORY: garden

* PROG Build the raised beds
Cedar, not pine.
`;

async function fixture(run?: (argv: readonly string[]) => Promise<string>) {
	const tmp = await tempDir();
	const root = join(tmp.dir, "org");
	await mkdir(join(root, "areas"), { recursive: true });
	await mkdir(join(root, "projects/garden"), { recursive: true });
	const school = join(root, "areas/school.org");
	const garden = join(root, "projects/garden/garden.org");
	await writeFile(school, SCHOOL);
	await writeFile(garden, PROJECT);
	await mkdir(join(root, "feeds"), { recursive: true });
	await writeFile(join(root, "feeds/asana.org"), "* TODO mirrored\n");
	await writeFile(join(root, "feeds/fresha.org"), "* Appointment\n");
	await writeFile(join(root, "inbox.org"), "* captured\n");
	await writeFile(join(root, "elsewhere.org"), "* TODO off the agenda\n");
	const agenda = join(tmp.dir, "agenda");
	await writeFile(agenda, [school, garden, join(root, "feeds/asana.org"), join(root, "feeds/fresha.org"), join(root, "inbox.org")].join("\n"));
	const config = { ...testConfig(tmp.dir), org: { root, agendaFiles: agenda, people: join(root, "areas/people.org") } };
	const edit = await orgFixture(config, tmp.dir);
	const runs: string[][] = [];
	const writes = new OrgWrites(new Org(root), config, async (argv) => {
		runs.push([...argv]);
		if (run) return run(argv);
		if (["add-task", "add-heading", "add-note"].includes(argv[1]!)) return edit(argv, 60_000);
		return `** TODO ${argv[3]}\n`;
	});
	return { ...tmp, root, school, garden, writes, runs, config, edit };
}

test("a TODO goes last under the heading it concerns, written once, with dates set by Org", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const task = { file: "areas/school.org", under: "Pickup", title: "Leave to pick up the kids", scheduled: "2026-10-30 15:00", deadline: "2026-10-30 15:25" };
	const first = await f.writes.addTask(task, "same-request");
	assert.deepEqual([first.heading, first.written], ["Pickup / Leave to pick up the kids", true]);
	const written = await readFile(f.school, "utf8");
	const id = /^:ID: {7}([0-9a-f-]{36})$/m.exec(written)?.[1];
	assert.ok(id, "a new task gets an ID as org-id writes it");
	assert.equal(
		written,
		SCHOOL.replace("- Office: 555-0100\n\n", `- Office: 555-0100\n\n** TODO Leave to pick up the kids\nDEADLINE: <2026-10-30 Fri 15:25> SCHEDULED: <2026-10-30 Fri 15:00>\n:PROPERTIES:\n:ID:       ${id}\n:END:\n`),
		"both dates are written with the heading",
	);
	assert.deepEqual(f.runs.map((argv) => argv.slice(0, 3)), [["org-edit", "add-task", f.school]]);
	const again = await f.writes.addTask(task, "same-request");
	assert.equal(again.written, false, "a replay finds the open TODO");
	assert.equal(await readFile(f.school, "utf8"), written, "a replay doesn't save");
	assert.equal((await f.writes.addTask(task, "another-request")).written, false, "a second ask finds the open TODO");

	const beforeBadDate = await readFile(f.school, "utf8");
	await assert.rejects(f.writes.addTask({ ...task, title: "Pack lunches", deadline: "next tuesday" }), /not a date/);
	await assert.rejects(f.writes.addTask({ ...task, title: "Pack lunches", deadline: "2026-10-30 25:00" }), /no such time 25:00/);
	assert.equal(await readFile(f.school, "utf8"), beforeBadDate, "an invalid deadline leaves the entire file alone");
});

test("without a parent, a TODO is a first heading after the preamble, newest first", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	await f.writes.addTask({ file: "projects/garden/garden.org", title: "Order soil", body: "Twelve bags.\n- topsoil\n- compost" });
	assert.equal(
		(await readFile(f.garden, "utf8")).replace(/^:ID: {7}[0-9a-f-]{36}\n/m, ""),
		"#+TITLE: Garden\n#+CATEGORY: garden\n\n* TODO Order soil\n:PROPERTIES:\n:END:\nTwelve bags.\n- topsoil\n- compost\n\n* PROG Build the raised beds\nCedar, not pine.\n",
	);
	assert.deepEqual(f.runs.map((argv) => argv.slice(0, 3)), [["org-edit", "add-task", f.garden]]);
});

test("a plain heading has no keyword, sits where a TODO would, and is written once", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const meeting = { file: "projects/garden/garden.org", title: "Garden planning meeting", body: "- [[file:2026-10-30-planning/notes.txt][Transcript]]", todo: false };
	assert.equal((await f.writes.addTask(meeting)).written, true);
	assert.equal((await f.writes.addTask(meeting)).written, false);
	assert.equal(
		await readFile(f.garden, "utf8"),
		"#+TITLE: Garden\n#+CATEGORY: garden\n\n* Garden planning meeting\n- [[file:2026-10-30-planning/notes.txt][Transcript]]\n\n* PROG Build the raised beds\nCedar, not pine.\n",
	);
});

test("June writes only agenda files that are hers to write, and only text that keeps their shape", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const add = (over: object) => f.writes.addTask({ file: "areas/school.org", title: "Pack lunches", ...over });
	await assert.rejects(add({ file: "feeds/asana.org" }), /does not write feeds\/asana.org/);
	await assert.rejects(add({ file: "feeds/fresha.org" }), /does not write feeds\/fresha.org/, "a generated feed on the agenda is still not June's to write");
	await assert.rejects(add({ file: "inbox.org" }), /does not write inbox.org/);
	await assert.rejects(add({ file: "elsewhere.org" }), /not an agenda file/);
	await writeFile(f.school.replace(".org", ".sync-conflict-x.org"), "");
	await assert.rejects(add({}), /conflict copy/);
	const g = await fixture();
	t.after(g.cleanup);
	const add2 = (over: object) => g.writes.addTask({ file: "areas/school.org", title: "Pack lunches", ...over });
	await assert.rejects(add2({ title: "TODO Pack lunches" }), /state or tags/);
	await assert.rejects(add2({ title: "Pack lunches :kit:" }), /state or tags/);
	await assert.rejects(add2({ under: "Pickup", body: "** Sneaky sibling" }), /heading of level 2/);
	await assert.rejects(add2({ body: "DEADLINE: <2026-10-30 Fri>" }), /Dates go in/);
	await assert.rejects(add2({ under: "Nowhere" }), /No heading "Nowhere"/);
	assert.equal(await readFile(g.school, "utf8"), SCHOOL);
});

test("a note joins the end of a heading's own text, once, and keeps the Org layout", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	await f.writes.addNote("areas/school.org", "Pickup", "From Monday, doors open at 15:20.");
	await f.writes.addNote("areas/school.org", "Pickup", "From Monday, doors open at 15:20.");
	await f.writes.addNote("areas/school.org", "id:trip-1", "Permission slip due Friday.");
	assert.equal(
		await readFile(f.school, "utf8"),
		SCHOOL.replace("Doors open at 15:30.\n", "Doors open at 15:30.\n\nFrom Monday, doors open at 15:20.\n").replace(":END:\n", ":END:\nPermission slip due Friday.\n"),
		"before the subheading, with no blank line after a drawer",
	);
});

test("states change through Org with the state just read; AUTO is not June's to set or take", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	await assert.rejects(f.writes.setState("projects/garden/garden.org", "Build the raised beds", "DONE", "TODO"), /Expected TODO, found PROG/);
	assert.equal(f.runs.length, 0);
	await f.writes.setState("projects/garden/garden.org", "Build the raised beds", "DONE", "PROG");
	assert.deepEqual(f.runs.at(-1), ["org-edit", "todo", f.garden, "Build the raised beds", "DONE", "--expect", "PROG"]);
	await f.writes.setState("areas/school.org", "Pickup", "TODO", "");
	assert.deepEqual(f.runs.at(-1), ["org-edit", "todo", f.school, "Pickup", "TODO"], "a heading with no state is expected as empty");
	await assert.rejects(f.writes.setState("projects/garden/garden.org", "Build the raised beds", "AUTO" as never, "PROG"), /AUTO has its own tools/);
	await writeFile(f.garden, PROJECT.replace("PROG", "AUTO"));
	await assert.rejects(f.writes.setState("projects/garden/garden.org", "Build the raised beds", "DONE", "AUTO"), /belongs to the dispatcher/);
	await writeFile(f.garden, PROJECT.replace("PROG", "DONE"));
	const runs = f.runs.length;
	assert.equal((await f.writes.setState("projects/garden/garden.org", "Build the raised beds", "DONE", "PROG")).written, false, "already there is a replay");
	assert.equal(f.runs.length, runs);
	await f.writes.setDate("areas/school.org", "School / Pickup".replace("School / ", ""), "scheduled", "none");
	assert.deepEqual(f.runs.at(-1), ["org-edit", "schedule", f.school, "Pickup", "none"]);
});

test("task content updates use the guarded backend, never direct writes or a dispatcher kick", async (t) => {
	const f = await fixture(async () => 'loading agenda\n{"id":"trip-1","title":"Verify access","state":"TODO","written":true}\n');
	t.after(f.cleanup);
	const request = { file: "areas/school.org", heading: "id:trip-1", revision: "a".repeat(64), title: "Verify access", scope: "Check access.\n- Keep permissions.", note: "Alex approved the new wording.", key: "fixture:1" };
	assert.deepEqual(await f.writes.updateTask(request), { file: request.file, id: "trip-1", title: request.title, state: "TODO", written: true });
	assert.deepEqual(f.runs, [["org-edit", "update-task", f.school, request.heading, JSON.stringify({ revision: request.revision, title: request.title, scope: request.scope, note: request.note, request: request.key })]]);
	assert.equal(await readFile(f.school, "utf8"), SCHOOL, "only the backend writes");
	await assert.rejects(f.writes.updateTask({ ...request, file: "feeds/asana.org" }), /does not write feeds\/asana.org/);
	await assert.rejects(f.writes.updateTask({ ...request, file: "elsewhere.org" }), /not an agenda file/);
	assert.equal(f.runs.length, 1);
	const old = await fixture(async () => { throw new Error("usage: org-edit todo|schedule|deadline FILE HEADING ARG, org-edit date WHEN"); });
	t.after(old.cleanup);
	await assert.rejects(old.writes.updateTask(request), /installed org-edit cannot update task content yet and wrote nothing/);
	await assert.rejects(old.writes.addTask({ file: request.file, title: "Do not partially file" }), /installed org-edit cannot run add-task and wrote nothing/);
	assert.equal(await readFile(old.school, "utf8"), SCHOOL);
});

test("task content edits round-trip org_read_task revisions through the real private Emacs backend", async (t) => {
	try {
		execFileSync("sh", ["-c", "command -v emacs"]);
	} catch {
		t.skip("emacs is not installed");
		return;
	}
	const f = await fixture();
	t.after(f.cleanup);
	await mkdir(f.paths.runtime, { recursive: true });
	const script = fileURLToPath(new URL("../org/edit/org-edit", import.meta.url));
	const org = new Org(f.root);
	const writes = new OrgWrites(org, f.config, (argv) => runProcess([
		"env", "-u", "HC_TERMINAL_ID", "-u", "CLAUDECODE", "-u", "PI_SESSION_ID",
		`HOME=${f.dir}`, `XDG_RUNTIME_DIR=${f.paths.runtime}`, `XDG_STATE_HOME=${f.paths.state}`,
		`ORG_DISPATCH_ROOT=${f.root}`, `ORG_DISPATCH_EMACS_INIT=${join(f.dir, "no-init.el")}`,
		"bash", script, ...argv.slice(1),
	], 60_000));
	await writeFile(f.garden, PROJECT.replace("Cedar, not pine.", "The estimate is approved. 🌲\n\n** Scope\nOld scope.\n\n** Checklist\n- [X] Approve estimate.\n\n** Dialog\n- Alex: Keep earlier evidence."));
	const before = await org.read("projects/garden/garden.org", "Build the raised beds");
	// This is a manual PROG task, still deliberately refused until it is paused.
	await assert.rejects(writes.updateTask({ file: before.file, heading: "Build the raised beds", revision: before.revision, title: "Verify access", note: "Alex asked.", key: "fixture:blocked" }), /only plain, TODO, HOLD or LOOK/);
	await writeFile(f.garden, (await readFile(f.garden, "utf8")).replace("* PROG", "* HOLD"));
	const paused = await org.read("projects/garden/garden.org", "Build the raised beds");
	const request = { file: paused.file, heading: "Build the raised beds", revision: paused.revision, title: "Verify access 🌲", scope: "Check access.\n- Do not deploy.", note: "Alex approved the estimate; access is next.", key: "fixture:edit" };
	const result = await writes.updateTask(request);
	assert.equal(result.written, true);
	const after = await org.read(paused.file, `id:${result.id}`);
	assert.match(after.text, /^\* HOLD Verify access 🌲\n/);
	assert.match(after.text, /The estimate is approved. 🌲/);
	assert.match(after.text, /\*\* Scope\nCheck access.\n- Do not deploy.\n\n\*\* Checklist\n- \[X\] Approve estimate./);
	assert.match(after.text, /\*\* Dialog\n- Alex: Keep earlier evidence./);
	assert.match(after.text, /Previous content \(JSON\): .*Old scope/);
	assert.equal((await writes.updateTask(request)).written, false, "replay finds its receipt after a title-only selector has changed");
	assert.equal((await org.read(paused.file, `id:${result.id}`)).revision, after.revision);
	await assert.rejects(writes.updateTask({ ...request, heading: `id:${result.id}`, key: "fixture:stale", scope: "Different scope." }), /task revision changed/);
});

test("through this checkout's org-edit, a TODO gets its deadline and later closes as Emacs would", async (t) => {
	try {
		execFileSync("sh", ["-c", "command -v emacs"]);
	} catch {
		t.skip("emacs is not installed");
		return;
	}
	const script = fileURLToPath(new URL("../org/edit/org-edit", import.meta.url));
	// Its own lock, never the live dispatcher's, which the timer holds every minute.
	const runtime = await mkdtemp(join(tmpdir(), "june-lock-"));
	t.after(() => rm(runtime, { recursive: true, force: true }));
	const f = await fixture();
	t.after(f.cleanup);
	const writes = new OrgWrites(new Org(f.root), f.config, f.edit);
	const added = await writes.addTask({ file: "areas/school.org", under: "Pickup", title: "Leave to pick up the kids", deadline: "2026-10-28 15:25" });
	assert.match(added.planning ?? "", /DEADLINE: <2026-10-28 Wed 15:25>/);
	await writes.setState("areas/school.org", "Pickup / Leave to pick up the kids", "DONE", "TODO");
	const text = await readFile(f.school, "utf8");
	assert.match(text, /\n\*\* DONE Leave to pick up the kids\nCLOSED: \[[^\]]+\] DEADLINE: <2026-10-28 Wed 15:25>\n/);
	assert.match(text, /\n\* Field trip\n/, "the rest of the file is untouched");
	// Org reads the ID June wrote as the task's own, and org-edit id gives a hand-written heading one, once.
	const written = /^:ID: {7}(\S+)$/m.exec(text)![1]!;
	const id = (heading: string) => runProcess(["env", "-u", "HC_TERMINAL_ID", "-u", "CLAUDECODE", "-u", "PI_SESSION_ID", `XDG_RUNTIME_DIR=${runtime}`, "bash", script, "id", f.school, heading], 60_000);
	assert.equal((await id(`id:${written}`)).trim(), written);
	assert.equal((await id("Field trip")).trim(), "trip-1", "an existing ID is kept");
	const own = (await id("Pickup / Contacts")).trim();
	assert.match(own, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
	assert.equal((await id("Contacts")).trim(), own, "a second call keeps it");
	assert.match(await readFile(f.school, "utf8"), new RegExp(`\\n\\*\\* Contacts\\n:PROPERTIES:\\n:ID: {7}${own}\\n:END:\\n- Office`));
});
