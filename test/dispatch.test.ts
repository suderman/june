import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { Dispatch, taskBody, hostFor, strangersIn } from "../src/tools/dispatch.ts";
import { Herdr } from "../src/tools/herdr.ts";
import { Org } from "../src/tools/org.ts";
import { OrgWrites } from "../src/tools/write.ts";
import { CreatedTasks } from "../src/created.ts";
import { orgFixture, tempDir, testConfig } from "./helpers.ts";

const PROJECT = `#+TITLE: Portal
#+CATEGORY: portal

Repositories:
- portal: [[file:~/src/studio/portal/][local]]

* PROG Existing thread
Body.
`;

async function fixture() {
	const tmp = await tempDir();
	const root = join(tmp.dir, "org");
	const project = join(root, "projects/portal/portal.org");
	await mkdir(join(root, "projects/portal"), { recursive: true });
	await writeFile(project, PROJECT);
	await mkdir(join(root, "feeds"), { recursive: true });
	await writeFile(join(root, "feeds/asana.org"), "* TODO mirrored\n");
	await writeFile(join(root, "other.org"), "* TODO not on the agenda\n");
	const agenda = join(tmp.dir, "agenda");
	await writeFile(agenda, `${project}\n${join(root, "feeds/asana.org")}\n`);
	const config = { ...testConfig(tmp.dir), org: { root, agendaFiles: agenda, people: join(root, "areas/people.org") }, dispatch: { hosts: ["kit", "cog"], agents: ["pi", "claude"] } };
	const init = join(tmp.dir, "init.el");
	await writeFile(init, `(require 'org)\n(setq org-agenda-files (directory-files-recursively ${JSON.stringify(join(root, "projects"))} "\\\\.org\\\\'"))\n`);
	const edit = await orgFixture(config, tmp.dir, [`ORG_DISPATCH_EMACS_INIT=${init}`]);
	const runs: string[][] = [];
	const dispatch = new Dispatch(new Org(root), config, async (argv, ms) => {
		runs.push([...argv]);
		if (argv[0] === "org-edit" && ["queue-task", "create-project"].includes(argv[1]!)) {
			const out = await edit(argv, ms);
			if (argv[1] === "create-project")
				await writeFile(agenda, await readFile(join(tmp.dir, "org-state/org-dispatch/agenda-files")));
			return out;
		}
		if (argv[0] === "org-edit" && argv[1] === "stop-task") return JSON.stringify({ id: "resume123", title: "Existing thread", state: "HOLD", stopped: true, replay: false });
		if (argv[0] === "org-edit" && argv[1] === "receipt") return JSON.stringify({ written: false });
		if (argv[0] === "org-edit" && argv[1] === "remove-dependencies") return JSON.stringify({ id: "resume123", title: "Existing thread", state: "HOLD", depends: ["id:keep"], written: true });
		if (argv[0] === "org-edit") return JSON.stringify({ id: "resume123", title: "Existing thread", host: "kit", written: true });
		if (argv[0] === "org-dispatch") {
			const { projects } = await new Org(root).projects();
			await writeFile(agenda, projects.map(({ file }) => join(root, file)).join("\n"));
		}
		return "Queued task\t~/src/studio/portal\tsettling\n";
	});
	return { ...tmp, root, project, dispatch, runs, config, edit };
}

const request = { file: "projects/portal/portal.org", title: "Investigate the flaky login test", host: "kit", review: true, key: "inst:7" };
const body = "June queued this because Alex asked for it.\n\n** Scope\nFind why login fails one run in ten.";

test("a queued task is a new first heading with its agent and host in the drawer, written once per key", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const first = await f.dispatch.queue({ ...request, body });
	assert.equal(first.written, true);
	const again = await f.dispatch.queue({ ...request, body });
	assert.equal(again.written, false, "a replay finds the heading it wrote");
	assert.equal(again.id, first.id);
	const text = await readFile(f.project, "utf8");
	assert.equal(text.match(/^\* AUTO /gm)?.length, 1);
	assert.match(
		text,
		/Repositories:\n- portal: \[\[file:~\/src\/studio\/portal\/\]\[local\]\]\n\n\* AUTO Investigate the flaky login test\n:PROPERTIES:\n:ID: [0-9a-f-]{36}\n:AGENT: pi\n:HOST: kit\n:JUNE_REQUEST: inst:7\n:END:\nJune queued this because Alex asked for it.\n\n\*\* Scope\nFind why login fails one run in ten.\n\n\* PROG Existing thread\n/,
	);
});

test("June can choose the agent for a queued task", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	await f.dispatch.queue({ ...request, body, agent: "claude" });
	assert.match(await readFile(f.project, "utf8"), /^:AGENT: claude\n:HOST: kit$/m);
	await assert.rejects(f.dispatch.queue({ ...request, body, key: "inst:8", agent: "cobol" }), /agent is one of pi, claude/);
	const only = new Dispatch(new Org(f.root), { ...f.config, dispatch: { hosts: ["kit"], agent: "pi" } }, async () => "");
	await assert.rejects(only.queue({ ...request, body, key: "inst:9", agent: "claude" }), /can run claude, but June's config does not enable it: dispatch\.agents allows only pi\./,
		"without dispatch.agents, only the default agent, and the refusal says why");
	await assert.rejects(only.queue({ ...request, body, key: "inst:9", agent: "cobol" }), /agent is one of pi$/);
	assert.doesNotMatch(await readFile(f.project, "utf8"), /:claude:|:pi:/, "the agent is never written as a tag");
});

test("June can give a task to roster agents in order, with a harness as the unnamed fallback", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const soulFile = join(f.root, "june-data", "SOUL.org");
	await mkdir(join(f.root, "june-data"), { recursive: true });
	for (const [slug, card] of [["bolt", "* Bolt\n:PROPERTIES:\n:HOST: kit\n:HARNESS: claude\n:END:\n"], ["broken", "* Broken\n:PROPERTIES:\n:HARNESS: gemini\n:END:\n"]]) {
		await mkdir(join(f.root, "june-data", "clankers", slug!), { recursive: true });
		await writeFile(join(f.root, "june-data", "clankers", slug!, "CARD.org"), card!);
	}
	const dispatch = new Dispatch(new Org(f.root), { ...f.config, soulFile }, f.edit);
	await dispatch.queue({ ...request, body, agents: ["bolt", "pi"] });
	const text = await readFile(f.project, "utf8");
	assert.match(text, /^:ID: .+\n:AGENTS: bolt pi\n:HOST: kit$/m);
	assert.doesNotMatch(text, /^:AGENT:/m, "AGENTS stands in for AGENT");
	await assert.rejects(dispatch.queue({ ...request, body, key: "inst:30", agents: ["nobody"] }), /nobody is neither a clanker \(bolt, broken\) nor one of pi, claude/);
	await assert.rejects(dispatch.queue({ ...request, body, key: "inst:31", agents: ["broken"] }), /Broken's card has problems/);
	await assert.rejects(dispatch.queue({ ...request, body, key: "inst:32", agents: [] }), /at least one/);
	await assert.rejects(dispatch.queue({ ...request, body, key: "inst:33", agents: ["bolt", "bolt"] }), /each agent once/);
});

test("a queued task naming no agent goes to the clankers that own its file", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const soulFile = join(f.root, "june-data", "SOUL.org");
	for (const [slug, owns] of [["ledger", join(f.root, "projects/portal")], ["other", join(f.root, "elsewhere")]]) {
		await mkdir(join(f.root, "june-data", "clankers", slug!), { recursive: true });
		await writeFile(join(f.root, "june-data", "clankers", slug!, "CARD.org"), `* ${slug}\n:PROPERTIES:\n:HOST: kit\n:HARNESS: claude\n:OWNS: ${owns}\n:END:\n`);
	}
	const dispatch = new Dispatch(new Org(f.root), { ...f.config, soulFile }, f.edit);
	const first = await dispatch.queue({ ...request, body });
	assert.match(await readFile(f.project, "utf8"), /^:ID: .+\n:AGENTS: ledger\n:HOST: kit$/m);
	await writeFile(join(f.root, "june-data", "clankers", "ledger", "CARD.org"), "* Ledger\n:PROPERTIES:\n:HOST: kit\n:HARNESS: claude\n:END:\n");
	const replay = await dispatch.queue({ ...request, body });
	assert.equal(replay.id, first.id);
	assert.equal(replay.written, false, "a later ownership change does not change the original request");
	assert.match(await readFile(f.project, "utf8"), /^:AGENTS: ledger$/m);
	await dispatch.queue({ ...request, body, key: "inst:40", title: "Named", agent: "pi" });
	assert.match(await readFile(f.project, "utf8"), /^\* AUTO Named\n:PROPERTIES:\n:ID: .+\n:AGENT: pi\n/m, "a named agent wins over the owner");
});

test("a scheduled task is written with its SCHEDULED line in the one save, and a replay finds it after the time passes", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const first = await f.dispatch.queue({ ...request, body, scheduled: "2036-01-01 06:00" });
	assert.deepEqual([first.written, first.scheduled], [true, "<2036-01-01 Tue 06:00>"]);
	assert.deepEqual(f.runs.filter((argv) => argv[0] !== "org-edit"), [], "queueing alone starts nothing");
	const text = await readFile(f.project, "utf8");
	assert.match(text, /^\* AUTO Investigate the flaky login test\nSCHEDULED: <2036-01-01 Tue 06:00>\n:PROPERTIES:\n:ID: [0-9a-f-]{36}\n:AGENT: pi\n:HOST: kit\n:JUNE_REQUEST: inst:7\n:END:\n/m);
	// A later resume can replace JUNE_REQUEST. The deterministic ID still finds the original creation.
	const resumed = text.replace(":JUNE_REQUEST: inst:7", ":JUNE_REQUEST: new-resume");
	await writeFile(f.project, resumed);
	await assert.rejects(f.dispatch.queue({ ...request, body, scheduled: "2000-01-01 06:00" }), /request key reused with different content/);
	const again = await f.dispatch.queue({ ...request, body, scheduled: "2036-01-01 06:00" });
	assert.deepEqual([again.written, again.id, again.scheduled], [false, first.id, "<2036-01-01 Tue 06:00>"]);
	assert.equal(await readFile(f.project, "utf8"), resumed);
	// A date alone is midnight in the Org zone; an empty string from the model means unscheduled.
	await f.dispatch.queue({ ...request, title: "Date only", body, key: "inst:20", scheduled: "2036-01-01" });
	assert.match(await readFile(f.project, "utf8"), /^\* AUTO Date only\nSCHEDULED: <2036-01-01 Tue>\n:PROPERTIES:$/m);
	const now = await f.dispatch.queue({ ...request, title: "Right away", body, key: "inst:21", scheduled: "" });
	assert.equal(now.scheduled, undefined);
	assert.match(await readFile(f.project, "utf8"), /^\* AUTO Right away\n:PROPERTIES:$/m);
});

test("scheduling refuses a past time, ranges, repeaters, and bad dates without writing anything", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const before = await readFile(f.project, "utf8");
	await assert.rejects(f.dispatch.queue({ ...request, body, scheduled: "2000-01-01 06:00" }), /<2000-01-01 Sat 06:00> has already passed in the Org zone; omit scheduled to start now/);
	await assert.rejects(f.dispatch.queue({ ...request, body, scheduled: "2036-01-01 9:00-10:30" }), /without a range or repeater/);
	await assert.rejects(f.dispatch.queue({ ...request, body, scheduled: "2036-01-01 06:00 +1w" }), /without a range or repeater/);
	await assert.rejects(f.dispatch.queue({ ...request, body, scheduled: "someday" }), /not a date/);
	await assert.rejects(f.dispatch.queue({ ...request, body, scheduled: "<2036-01-01 Tue 06:00>" }), /without brackets/);
	await assert.rejects(f.dispatch.queue({ ...request, body, scheduled: "2036-01-01\nSCHEDULED: <2000-01-01>" }), /one line/);
	assert.equal(await readFile(f.project, "utf8"), before);
});

test("queue renders its scheduling and approval metadata in dispatcher layout", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const queued = await f.dispatch.queue({ ...request, body: "Body.", review: "agent", shareDir: true, agent: "claude", scheduled: "2036-01-01 06:00" });
	assert.equal(await readFile(f.project, "utf8"), PROJECT.replace("* PROG", (
		`* AUTO ${request.title}\nSCHEDULED: <2036-01-01 Tue 06:00>\n:PROPERTIES:\n:ID: ${queued.id}\n:AGENT: claude\n` +
		":HOST: kit\n:JUNE_REQUEST: inst:7\n:SHARE_DIR: yes\n:REVIEW: agent\n:END:\nBody.\n\n* PROG"
	)));
});
test("queueing refuses files and requests the dispatcher should not get", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	await assert.rejects(f.dispatch.queue({ ...request, body, file: "feeds/asana.org" }), /does not write feeds\/asana.org/);
	await writeFile(join(f.root, "feeds/fresha.org"), "* Appointment\n");
	await assert.rejects(f.dispatch.queue({ ...request, body, file: "feeds/fresha.org" }), /does not write feeds\/fresha.org/, "nothing in feeds/ is June's to write");
	await assert.rejects(f.dispatch.queue({ ...request, body, file: "other.org" }), /not an agenda file/);
	await assert.rejects(f.dispatch.queue({ ...request, body, host: "lux" }), /only for kit, cog/);
	await assert.rejects(f.dispatch.queue({ ...request, body: "* Sneaky\nsplit" }), /first-level heading/);
	await assert.rejects(f.dispatch.queue({ ...request, body, title: "Fix it :cog:" }), /keyword or tags/);
	await writeFile(join(f.root, "projects/portal/portal.sync-conflict-20261025-ABC.org"), "");
	await assert.rejects(f.dispatch.queue({ ...request, body }), /conflict copy/);
	assert.equal(await readFile(f.project, "utf8"), PROJECT);
});

test("new GitHub projects and one-offs get discoverable records without overwriting metadata", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const project = { project: "new-repo", title: "New repo", github: "https://github.com/studio/new-repo", dir: f.dir };
	const created = await f.dispatch.createProject(project);
	assert.equal(created.file, "projects/new-repo/new-repo.org");
	assert.equal(created.created, true);
	const path = join(f.root, created.file);
	const before = await readFile(path, "utf8");
	assert.equal(before, `#+TITLE: New repo\n#+CATEGORY: new-repo\n\nRepositories:\n- new-repo: [[file:${f.dir}/][local]] | [[https://github.com/studio/new-repo][GitHub]]\n`);
	assert.equal((await f.dispatch.createProject({ ...project, title: "Do not replace" })).created, false);
	assert.equal(await readFile(path, "utf8"), before);
	const queued = await f.dispatch.queue({ ...request, body, file: created.file });
	assert.equal(queued.written, true);
	assert.equal((await f.dispatch.queue({ ...request, body, file: created.file })).id, queued.id);
	const oneoff = await f.dispatch.createProject({ project: "check-disk-space", title: "Check disk space", github: "", dir: "" });
	assert.equal(await readFile(join(f.root, oneoff.file), "utf8"), "#+TITLE: Check disk space\n#+CATEGORY: check-disk\n");
	await f.dispatch.queue({ ...request, body, file: oneoff.file });
	const text = await readFile(join(f.root, oneoff.file), "utf8");
	assert.doesNotMatch(text, /:DIR:|Repositories:/);
	assert.doesNotMatch(text, /^:REVIEW: no$/m, "a lookup still needs review, even when June is the reviewer");
});

test("project creation refuses bad paths, metadata, conflicts, and symlink escapes", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const project = { project: "check-disk", title: "Disk check" };
	for (const bad of ["../outside", "archive", ".hidden", "disk.sync-conflict-ABC", "a/b"])
		await assert.rejects(f.dispatch.createProject({ ...project, project: bad }), /plain directory name/);
	await assert.rejects(f.dispatch.createProject({ ...project, title: "title\n* AUTO Surprise" }), /one nonempty line/);
	await assert.rejects(f.dispatch.createProject({ ...project, github: "https://example.com/a/b" }), /github must/);
	await assert.rejects(f.dispatch.createProject({ ...project, dir: join(f.dir, "absent") }), /not (an existing absolute or ~\/|a) directory/);
	await mkdir(join(f.root, "projects/check-disk"), { recursive: true });
	await writeFile(join(f.root, "projects/check-disk/check-disk.sync-conflict-ABC.org"), "conflict");
	await assert.rejects(f.dispatch.createProject(project), /conflict copy/);
	await writeFile(join(f.root, "projects/canalta.org"), "#+TITLE: Canalta\n");
	await assert.rejects(f.dispatch.createProject({ ...project, project: "canalta" }), /owner file/);
	await assert.rejects(readFile(join(f.root, "projects/canalta/canalta.org")), /ENOENT/);
	await symlink(f.dir, join(f.root, "projects/escape"));
	await assert.rejects(f.dispatch.createProject({ ...project, project: "escape" }), /leaves the Org root/);
	await assert.rejects(readFile(join(f.dir, "check-disk/check-disk.org")), /ENOENT/);
	assert.equal(await readFile(f.project, "utf8"), PROJECT);
});

test("an undiscovered new record stays empty and can be retried after agenda refresh", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const stale = new Dispatch(new Org(f.root), f.config, await orgFixture(f.config, f.dir, [
		`ORG_DISPATCH_EMACS_INIT=${join(f.dir, "stale.el")}`,
	]));
	await writeFile(join(f.dir, "stale.el"), `(require 'org)\n(setq org-agenda-files (list ${JSON.stringify(f.project)}))\n`);
	const project = { project: "check-disk", title: "Disk check" };
	await assert.rejects(stale.createProject(project), /not a writable agenda file/i);
	const file = "projects/check-disk/check-disk.org";
	assert.doesNotMatch(await readFile(join(f.root, file), "utf8"), /^\* /m);
	await assert.rejects(stale.queue({ ...request, body, file }), /not an agenda file/);
	assert.equal((await f.dispatch.createProject(project)).created, false);
	assert.equal((await f.dispatch.queue({ ...request, body, file })).written, true);
});

test("resume uses the shared org-edit command with an expected state and request key", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	await writeFile(f.project, PROJECT.replace("* PROG Existing thread", "* HOLD Existing thread"));
	const herdr = new Herdr(f.config.herdr, async () => "{}");
	const result = await f.dispatch.resume({ file: request.file, heading: "Existing thread", expected: "HOLD", host: "kit", note: "Alex chose option A.", key: "inst:8" }, herdr);
	assert.equal(result.id, "resume123");
	assert.deepEqual(f.runs.at(-1), ["org-edit", "todo", f.project, "Existing thread", "AUTO", "--expect", "HOLD", "--request", "inst:8", "--host", "kit", "--note", "Alex chose option A."]);
	assert.equal((await readFile(f.project, "utf8")).match(/^\* /gm)?.length, 1, "no duplicate heading written by June");
	await assert.rejects(f.dispatch.resume({ file: request.file, heading: "Existing thread", expected: "TODO", host: "lux", note: "Alex asked.", key: "inst:9" }, herdr), /No allowed dispatcher/);
	await f.dispatch.resume({ file: request.file, heading: "Existing thread", expected: "HOLD", host: "cog", agent: "claude", note: "Alex asked for Claude.", key: "inst:10" }, herdr);
	assert.deepEqual(f.runs.at(-1)!.slice(-6), ["--host", "cog", "--agent", "claude", "--note", "Alex asked for Claude."]);
	await assert.rejects(f.dispatch.resume({ file: request.file, heading: "Existing thread", expected: "HOLD", host: "kit", agent: "cobol", note: "Alex asked.", key: "inst:11" }, herdr), /agent is one of/);
	await assert.rejects(f.dispatch.resume({ file: "feeds/asana.org", heading: "mirrored", expected: "TODO", host: "kit", note: "Alex asked.", key: "inst:9" }, herdr), /does not write/);
	const waits = await f.dispatch.resume({ file: request.file, heading: "Existing thread", expected: "HOLD", host: "kit", agent: "claude", depends: ["id:pre-1", "id:pre-2"], note: "Alex asked it to wait.", key: "inst:12" }, herdr);
	assert.deepEqual(f.runs.at(-1)!.slice(-8), ["--host", "kit", "--agent", "claude", "--depends", "id:pre-1 id:pre-2", "--note", "Alex asked it to wait."]);
	assert.deepEqual(waits.depends, [], "an org-edit result without depends reads as none");
	const count = f.runs.length;
	for (const bad of ["pre-1", "id:", "id:a b", "id:x\n"])
		await assert.rejects(f.dispatch.resume({ file: request.file, heading: "Existing thread", expected: "HOLD", host: "kit", depends: [bad], note: "Alex asked.", key: "inst:13" }, herdr), /depends takes id:UUID/);
	assert.equal(f.runs.length, count, "a malformed prerequisite never reaches org-edit");
	const logged = new Dispatch(new Org(f.root), f.config, async () => `2026-11-06 15:33:43 could not read org-agenda-files; using the cached list\n${JSON.stringify({ id: "resume123", title: "Existing thread", host: "kit", depends: ["id:pre-1"], written: true })}\n`);
	assert.deepEqual((await logged.resume({ file: request.file, heading: "Existing thread", expected: "HOLD", host: "kit", depends: ["id:pre-1"], note: "Alex asked.", key: "inst:15" }, herdr)).depends, ["pre-1"], "a log line before the result is skipped");
	const old = new Dispatch(new Org(f.root), f.config, async (argv) => { throw new Error(`${argv.slice(0, 4).join(" ")}: unknown option --depends`); });
	await assert.rejects(old.resume({ file: request.file, heading: "Existing thread", expected: "HOLD", host: "kit", depends: ["id:pre-1"], note: "Alex asked.", key: "inst:14" }, herdr), /cannot add dependencies yet and wrote nothing/);
});

test("resume refuses a working or blocked linked agent, but allows idle and a replay", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const session = "12345678-abcd-abcd-abcd-123456789abc";
	await writeFile(f.project, `* HOLD Existing thread\n:PROPERTIES:\n:ID: resume123\n:END:\n:SESSIONS:\n- [[herdr:kit/pi:${session}@w1:p1][worker]]\n:END:\n`);
	const resume = { file: request.file, heading: "id:resume123", expected: "HOLD" as const, host: "kit", note: "Alex answered.", key: "inst:8" };
	let status = "working";
	const herdr = new Herdr(f.config.herdr, async (args) => args.includes("ls")
		? JSON.stringify({ terminals: [{ address: "t1", agent: "pi", state: "live", status }] })
		: JSON.stringify({ address: "t1", state: "live", status: { state: status }, labels: { "org.agent": "pi", "org.session": session } }));
	await assert.rejects(f.dispatch.resume(resume, herdr), /active agent/);
	status = "blocked";
	await assert.rejects(f.dispatch.resume(resume, herdr), /active agent/);
	// A live agent that reports no status may be working; it is never taken for idle.
	status = "unknown";
	await assert.rejects(f.dispatch.resume(resume, herdr), /active agent/);
	assert.equal(f.runs.length, 0, "no edit while an agent needs attention");
	status = "idle";
	await f.dispatch.resume(resume, herdr);
	assert.equal(f.runs.length, 1);
	status = "working";
	await writeFile(f.project, (await readFile(f.project, "utf8")).replace(":ID: resume123", ":ID: resume123\n:JUNE_REQUEST: inst:8"));
	await f.dispatch.resume(resume, herdr);
	assert.equal(f.runs.length, 2, "a replay still reaches org-edit to recover its saved result");
});

test("completion closes only June-created LOOK tasks, refuses stale states, and leaves DONE unchanged", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const parts = taskBody({ reason: "Alex asked for a lookup.", scope: "Check uptime.", checklist: ["Verify answer"] });
	const queued = await f.dispatch.queue({ ...request, body: parts });
	const original = await readFile(f.project, "utf8");
	const evalText = original.replace("* AUTO Investigate", "* LOOK Investigate");
	const calls: string[][] = [];
	const dispatch = new Dispatch(new Org(f.root), f.config, async (args) => {
		calls.push([...args]);
		const text = await readFile(f.project, "utf8");
		if (!text.includes("* LOOK Investigate")) throw new Error("Expected LOOK, found HOLD");
		await writeFile(f.project, text.replace("* LOOK Investigate", "* DONE Investigate"));
		return "* DONE Investigate the flaky login test\n";
	});
	await assert.rejects(dispatch.complete(request.file, `id:${queued.id}`), /Expected LOOK, found AUTO/);
	await writeFile(f.project, evalText);
	const result = await dispatch.complete(request.file, request.title);
	assert.equal(result.written, true);
	assert.equal(result.id, queued.id);
	assert.deepEqual(calls[0], ["org-edit", "todo", f.project, `id:${queued.id}`, "DONE", "--expect", "LOOK"]);
	const done = await readFile(f.project, "utf8");
	assert.equal(done, evalText.replace("* LOOK Investigate", "* DONE Investigate"), "no unrelated content is changed");
	assert.equal((await dispatch.complete(request.file, `id:${queued.id}`)).written, false);
	assert.equal(calls.length, 1, "replay makes no second edit");
	assert.equal(await readFile(f.project, "utf8"), done);
	for (const state of ["PROG", "HOLD", "TODO"]) {
		await writeFile(f.project, original.replace("* AUTO Investigate", `* ${state} Investigate`));
		await assert.rejects(dispatch.complete(request.file, request.title), /Expected LOOK/);
	}
	// A resume adds JUNE_REQUEST to Alex's task. That alone does not transfer ownership.
	await writeFile(f.project, evalText.replace(/^Queued by June: .+\n/m, ""));
	await assert.rejects(dispatch.complete(request.file, request.title), /only tasks she created/);
	await assert.rejects(dispatch.complete("feeds/asana.org", "mirrored"), /does not write/);
});

test("completion recognizes Org property spacing but still requires creation evidence on the task", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const id = "11111111-2222-4333-8444-555555555555";
	for (const spacing of [" ", "       ", "\t"]) {
		for (const property of ["JUNE_REQUEST: inst:7", "PLAN_REQUEST: june-inst-3"]) {
			const text = `* LOOK Reviewed task\n:PROPERTIES:\n:ID:${spacing}${id}${spacing}\n:${property.replace(": ", `:${spacing}`)}\n:END:\nQueued by June: Alex asked.\n\n** Outcome\nVerified.\n`;
			await writeFile(f.project, text);
			assert.deepEqual(await f.dispatch.complete(request.file, "Reviewed task"), { file: request.file, id, state: "DONE", written: true });
			assert.deepEqual(f.runs.at(-1), ["org-edit", "todo", f.project, `id:${id}`, "DONE", "--expect", "LOOK"]);
			const calls = f.runs.length;
			await writeFile(f.project, text.replace("* LOOK", "* DONE"));
			assert.equal((await f.dispatch.complete(request.file, `id:${id}`)).written, false);
			assert.equal(f.runs.length, calls, "aligned DONE replay writes nothing");

			for (const unowned of [
				text.replace("Queued by June: Alex asked.\n", ""),
				text.replace(`:${property.replace(": ", `:${spacing}`)}\n`, ""),
				text.replace(":ID:", ":OTHER_ID:"),
				text.replace(/\n:(JUNE_REQUEST|PLAN_REQUEST):[^\n]+/, "") + `\n** Child\n:PROPERTIES:\n:${property}\n:END:\nQueued by June: Alex asked.\n`,
			]) {
				await writeFile(f.project, unowned);
				await assert.rejects(f.dispatch.complete(request.file, "Reviewed task"), /only tasks she created/);
				assert.equal(f.runs.length, calls, "missing task-owned creation evidence never edits Org");
				assert.equal(await readFile(f.project, "utf8"), unowned);
			}
		}
	}
});

test("completion reads creation properties only from the task's own drawer", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const base = "* LOOK Reviewed task\n:PROPERTIES:\n:ID:       resume123\n:JUNE_REQUEST: inst:7\n:END:\nNo ownership claim.\n";
	for (const unowned of [
		base,
		base.replace(":END:", ":JUNE_CREATED: no\n:END:"),
		base + ":JUNE_CREATED: yes\n",
		base + ":PROPERTIES:\n:JUNE_CREATED: yes\n:END:\n",
		base + "\n** Child\n:PROPERTIES:\n:JUNE_CREATED: yes\n:END:\n",
		base.replace(":JUNE_REQUEST: inst:7", ":PLAN_REQUEST: june-").replace(":END:", ":JUNE_CREATED: yes\n:END:"),
	]) {
		await writeFile(f.project, unowned);
		await assert.rejects(f.dispatch.complete(request.file, "Reviewed task"), /only tasks she created/);
		assert.equal(await readFile(f.project, "utf8"), unowned);
	}
	assert.equal(f.runs.length, 0);
	await writeFile(f.project, base.replace(":END:", ":JUNE_CREATED:    yes \t\n:END:"));
	assert.equal((await f.dispatch.complete(request.file, "Reviewed task")).written, true);
});

test("the nudge starts the dispatcher unit and reports its scan", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	assert.match(await f.dispatch.nudge(), /settling/);
	assert.deepEqual(f.runs[0], ["systemctl", "--user", "start", "org-dispatch.service"]);
	await f.dispatch.kick();
	assert.deepEqual(f.runs.at(-1), ["systemctl", "--user", "start", "--no-block", "org-dispatch.service"], "queueing does not wait for the launch");
});

test("the body always has the same shape, whatever the model sends", () => {
	assert.equal(
		taskBody({ reason: "Alex asked for a docs check.", scope: "Check the docs.\n\n\n\nReport only.", checklist: ["Compare docs", "- [ ] Report findings", "- Leave files alone"] }),
		"Queued by June: Alex asked for a docs check.\n\n** Scope\nCheck the docs.\n\nReport only.\n\n** Checklist\n- [ ] Compare docs\n- [ ] Report findings\n- [ ] Leave files alone",
	);
	assert.throws(() => taskBody({ reason: "two\nlines", scope: "x", checklist: ["a"] }), /reason is one non-empty line/);
	assert.throws(() => taskBody({ reason: "r", scope: "x", checklist: [] }), /at least one item/);
});

test("queueing refuses a working directory that does not exist", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	await assert.rejects(f.dispatch.queue({ ...request, body, dir: join(f.dir, "nope") }), /not (an existing absolute or ~\/|a) directory/);
	assert.equal((await f.dispatch.queue({ ...request, body, dir: f.dir })).written, true);
});

const hasDispatcher = (() => {
	try {
		execFileSync("sh", ["-c", "command -v org-dispatch"]);
		return true;
	} catch {
		return false;
	}
})();

test("completion through installed org-edit writes CLOSED and refuses a concurrent state change", async (t) => {
	try { execFileSync("sh", ["-c", "command -v org-edit"]); }
	catch { t.skip("org-edit is not installed"); return; }
	const f = await fixture();
	t.after(f.cleanup);
	await f.dispatch.queue({ ...request, body: taskBody({ reason: "Alex asked.", scope: "Read only.", checklist: ["Verify"] }) });
	const evalText = (await readFile(f.project, "utf8")).replace("* AUTO Investigate", "* LOOK Investigate");
	await writeFile(f.project, evalText);
	let race = false;
	const dispatch = new Dispatch(new Org(f.root), f.config, async (args) => {
		if (race) await writeFile(f.project, evalText.replace("* LOOK Investigate", "* HOLD Investigate"));
		// Its own lock and state, never the live dispatcher's, which the timer holds every minute.
		return execFileSync(args[0]!, args.slice(1), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HC_TERMINAL_ID: undefined, XDG_RUNTIME_DIR: f.dir, XDG_STATE_HOME: join(f.dir, "state") } });
	});
	await dispatch.complete(request.file, request.title);
	const done = await readFile(f.project, "utf8");
	assert.match(done, /^\* DONE Investigate.+\nCLOSED: \[.+\]/m);
	assert.match(done, /Queued by June: Alex asked\./);
	assert.match(done, /\* PROG Existing thread\nBody\./);
	assert.equal((await dispatch.complete(request.file, request.title)).written, false);
	assert.equal(await readFile(f.project, "utf8"), done);
	await writeFile(f.project, evalText);
	race = true;
	await assert.rejects(dispatch.complete(request.file, request.title), /expected LOOK.*found HOLD/i);
	assert.equal(await readFile(f.project, "utf8"), evalText.replace("* LOOK Investigate", "* HOLD Investigate"));
});

test("org-dispatch itself sees the task June wrote", { skip: !hasDispatcher && "org-dispatch is not installed" }, async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	await f.dispatch.queue({ ...request, body });
	const init = join(f.dir, "init.el");
	await writeFile(init, `(require 'org)\n(setq org-agenda-files (directory-files-recursively ${JSON.stringify(join(f.root, "projects"))} "\\\\.org\\\\'"))\n`);
	const options = {
		encoding: "utf8" as const,
		env: {
			...process.env,
			ORG_DISPATCH_HOST: "kit",
			ORG_DISPATCH_ROOT: f.root,
			ORG_DISPATCH_EMACS_INIT: init,
			XDG_STATE_HOME: join(f.dir, "state"),
			XDG_CONFIG_HOME: join(f.dir, "config"),
			// Its own lock, never the live dispatcher's.
			XDG_RUNTIME_DIR: f.dir,
			JUNE_CONFIG_DIR: join(f.dir, "config", "june"),
		},
	};
	const out = execFileSync("org-dispatch", ["scan"], options);
	assert.match(out, /^Investigate the flaky login test\t.*\tnew$/m, "June's complete request skips settling");
	const actual = new Dispatch(new Org(f.root), { ...f.config, org: { ...f.config.org, root: f.root, agendaFiles: join(f.dir, "state/org-dispatch/agenda-files") } },
		async (argv) => execFileSync("bash", [join(import.meta.dirname, "../org/edit/org-edit"), ...argv.slice(1)], { ...options, env: { ...options.env, ORG_EDIT_EL: undefined, ORG_DISPATCH_EL: undefined } }));
	const project = await actual.createProject({ project: "new-oneoff", title: "New one-off" });
	await actual.queue({ ...request, file: project.file, title: "Check free disk space", body, key: "inst:9" });
	const scan = execFileSync("org-dispatch", ["scan"], options);
	assert.match(scan, new RegExp(`^Check free disk space\\t${join(f.root, "projects/new-oneoff")}\\tnew$`, "m"), "a one-off uses its own project directory, without a DIR override");

	// Through the installed org-edit: a task scheduled ahead is held, and June's heading whose time has come launches
	// at once, without settling. A Claude task is selected by its drawer alone.
	// Org reads years only up to 2037.
	const next = `${new Date().getFullYear() + 1}-01-01`;
	await actual.queue({ ...request, title: "Wait for the future", body, key: "inst:30", agent: "claude", scheduled: `${next} 06:00` });
	const written = await readFile(f.project, "utf8");
	assert.match(written, new RegExp(`^\\* AUTO Wait for the future\\nSCHEDULED: <${next} [A-Z][a-z]{2} 06:00>\\n:PROPERTIES:\\n:ID: [0-9a-f-]{36}\\n:AGENT: claude\\n`, "m"));
	await assert.rejects(actual.queue({ ...request, title: "Nonexistent day", body, key: "inst:32", scheduled: "2027-02-30 06:00" }), /2027-02-30/);
	assert.doesNotMatch(await readFile(f.project, "utf8"), /Nonexistent day/);
	await writeFile(f.project, written.replace("* PROG Existing", "* AUTO Due already\nSCHEDULED: <2000-01-01 Sat 06:00>\n:PROPERTIES:\n:JUNE_REQUEST: inst:31\n:SHARE_DIR: yes\n:END:\n\n* PROG Existing"));
	const held = execFileSync("org-dispatch", ["scan"], options);
	assert.doesNotMatch(held, /^Wait for the future\t/m, "a future SCHEDULED holds June's task");
	assert.match(held, /^Due already\t.*\tnew$/m, "once its time has passed, June's task launches without settling");
});

const planTask = (key: string, extra: object = {}) => ({ key, file: request.file, title: `Task ${key}`, body: taskBody({ reason: "Alex asked for a plan.", scope: `Do ${key}.`, checklist: ["Do it"] }), ...extra });

test("a plan is checked before org-dispatch plan sees it, and its tasks are June's to close", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const plan = { key: "june-inst-3", title: "Portal launch", file: request.file };
	await assert.rejects(f.dispatch.plan({ ...plan, tasks: [planTask("a"), planTask("a")] }), /unique plain name/);
	await assert.rejects(f.dispatch.plan({ ...plan, tasks: [planTask("a", { depends: ["nope"] })] }), /neither a task key in this plan nor id:UUID/);
	await assert.rejects(f.dispatch.plan({ ...plan, tasks: [planTask("a", { host: "lux" })] }), /only for kit, cog/);
	await assert.rejects(f.dispatch.plan({ ...plan, tasks: [planTask("a", { file: "feeds/asana.org" })] }), /does not write feeds\/asana.org/);
	assert.equal(f.runs.length, 0, "nothing reached the dispatcher");

	const ids = ["11111111-0000-5000-a000-000000000001", "11111111-0000-5000-a000-000000000002"];
	let spec: { tasks: { key: string; depends?: string[]; host: string; agent: string; shareDir?: boolean }[] } | undefined;
	const dispatch = new Dispatch(new Org(f.root), f.config, async (argv) => {
		if (argv[1] !== "plan") return "";
		spec = JSON.parse(await readFile(argv[2]!, "utf8"));
		const text = await readFile(f.project, "utf8");
		// What org-dispatch plan writes, here with the first task already reviewed down to LOOK.
		await writeFile(f.project, `${text}\n* LOOK Task a\n:PROPERTIES:\n:ID: ${ids[0]}\n:PLAN_REQUEST: june-inst-3\n:END:\n${planTask("a").body}\n`);
		return `could not read org-agenda-files; using the cache\n${JSON.stringify(ids.map((id) => ({ id, file: f.project })))}\n`;
	});
	const planned = await dispatch.plan({ ...plan, tasks: [planTask("a"), planTask("b", { depends: ["a", "id:22222222-0000-5000-a000-000000000009"], shareDir: true })] });
	assert.deepEqual(spec!.tasks.map((task) => [task.key, task.depends, task.host, task.agent, task.shareDir]), [["a", undefined, "kit", "pi", undefined], ["b", ["a", "id:22222222-0000-5000-a000-000000000009"], "kit", "pi", true]]);
	assert.deepEqual(planned.map((task) => [task.key, task.id, task.file, task.depends]), [
		["a", ids[0], request.file, []],
		["b", ids[1], request.file, [ids[0], "22222222-0000-5000-a000-000000000009"]],
	]);
	await dispatch.complete(request.file, `id:${ids[0]}`);

	// A plan someone else queued is not June's, even with her body line.
	await writeFile(f.project, (await readFile(f.project, "utf8")).replace(":PLAN_REQUEST: june-inst-3", ":PLAN_REQUEST: launch"));
	await assert.rejects(dispatch.complete(request.file, `id:${ids[0]}`), /only tasks she created/);
});

test("org-dispatch writes June's plan and holds the later task until the first is DONE", { skip: !hasDispatcher && "org-dispatch is not installed" }, async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const init = join(f.dir, "init.el");
	await writeFile(init, `(require 'org)\n(setq org-agenda-files (directory-files-recursively ${JSON.stringify(join(f.root, "projects"))} "\\\\.org\\\\'"))\n`);
	const options = {
		encoding: "utf8" as const,
		env: {
			...process.env,
			ORG_DISPATCH_HOST: "kit",
			ORG_DISPATCH_ROOT: f.root,
			ORG_DISPATCH_EMACS_INIT: init,
			XDG_STATE_HOME: join(f.dir, "state"),
			XDG_CONFIG_HOME: join(f.dir, "config"),
			// Its own lock, never the live dispatcher's.
			XDG_RUNTIME_DIR: f.dir,
			JUNE_CONFIG_DIR: join(f.dir, "config", "june"),
		},
	};
	const actual = new Dispatch(new Org(f.root), { ...f.config, org: { ...f.config.org, agendaFiles: join(f.dir, "agenda") } },
		async (argv) => execFileSync("bash", [join(import.meta.dirname, "../org/edit/org-edit"), ...argv.slice(1)], { ...options, env: { ...options.env, ORG_EDIT_EL: undefined, ORG_DISPATCH_EL: undefined } }));
	const plan = { key: "june-inst-4", title: "Portal launch", file: request.file, tasks: [planTask("a"), planTask("b", { depends: ["a"] })] };
	const planned = await actual.plan(plan);
	const written = await readFile(f.project, "utf8");
	assert.match(written, new RegExp(`^:DEPENDS: id:${planned[0]!.id}$`, "m"));
	assert.match(written, /^:PLAN_REQUEST: june-inst-4$/m);
	assert.deepEqual(await actual.plan(plan), planned, "a replay finds the same tasks");
	assert.equal(await readFile(f.project, "utf8"), written, "and writes nothing");
	const scan = execFileSync("org-dispatch", ["scan"], options);
	assert.match(scan, /^Task a\t.*\tnew$/m);
	assert.match(scan, /^Task b\t.*\twaiting on Task a \(AUTO\)$/m);
});

const removableTask = (state = "AUTO", depends = "id:drop id:keep") => `* ${state} Existing thread
SCHEDULED: <2026-11-10 Tue>
:PROPERTIES:
:ID: resume123
:HOST: kit
:AGENT: pi
:DEPENDS: ${depends}
:END:
:SESSIONS:
- [[herdr:kit/pi:01a1176c-3aa6-7717-a4c6-eaa0aa0a0833@w9:p1][old run]]
:END:
Keep this scope. Wait for Drop before making art.

** Dialog
- Jon [2026-11-07 Sat 22:00] Wait for Drop.
- Agent [2026-11-07 Sat 22:01] Paused for Drop.

* TODO Keep
:PROPERTIES:
:ID: keep
:END:
* TODO Drop
:PROPERTIES:
:ID: drop
:END:
`;

const removal = { file: request.file, heading: "id:resume123", expected: "AUTO" as const, remove: ["id:drop"], note: "Jon asked to remove Drop and lift the earlier Dialog wait for Drop; keep the remaining scope.", key: "inst:remove1" };
const idleHerdr = { agents: async () => [] } as unknown as Herdr;

test("selected removal passes a fresh revision and approval to org-edit, without kicking or resuming", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	await writeFile(f.project, removableTask());
	const task = await new Org(f.root).read(request.file, "id:resume123");
	const result = await f.dispatch.removeDependencies({ ...removal, revision: task.revision }, idleHerdr);
	assert.deepEqual([result.state, result.depends], ["HOLD", ["id:keep"]]);
	assert.deepEqual(f.runs, [["org-edit", "remove-dependencies", f.project, "id:resume123", "--expect", "AUTO", "--revision", task.revision, "--remove", "id:drop", "--request", removal.key, "--note", removal.note]]);
	await writeFile(f.project, removableTask().replace("Wait for Drop.", "Wait for both prerequisites."));
	await assert.rejects(f.dispatch.removeDependencies({ ...removal, revision: task.revision }, idleHerdr), /revision changed/);
	assert.deepEqual(f.runs.slice(1), [["org-edit", "receipt", "remove-dependencies", f.project, removal.key]], "a stale revision only asks the ledger");
});

test("removal refuses active linked workers and malformed requests before org-edit", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	await writeFile(f.project, removableTask());
	const { revision } = await new Org(f.root).read(request.file, removal.heading);
	for (const status of ["working", "blocked"]) {
		const busy = { agents: async () => [{ status, session: "01a1176c-3aa6-7717-a4c6-eaa0aa0a0833" }] } as unknown as Herdr;
		await assert.rejects(f.dispatch.removeDependencies({ ...removal, revision }, busy), /active agent/);
	}
	for (const invalid of [{ remove: [] }, { remove: ["drop"] }, { heading: "Existing thread" }, { expected: "PROG" }, { note: "" }, { note: "a\nb" }])
		await assert.rejects(f.dispatch.removeDependencies({ ...removal, revision, ...invalid } as Parameters<Dispatch["removeDependencies"]>[0], idleHerdr));
	await assert.rejects(f.dispatch.removeDependencies({ ...removal, file: "feeds/asana.org", revision }, idleHerdr), /does not write feeds\/asana/);
	assert.equal(f.runs.length, 0);
});

const stopping = { file: request.file, heading: "id:resume123", revision: "a".repeat(64), note: "Jon asked to stop this run and use pi.", key: "inst:stop1" };

test("stop uses the narrow supported operation with no kick or follow", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const result = await f.dispatch.stop(stopping);
	assert.equal(result.stopped, true);
	assert.deepEqual(f.runs, [["org-edit", "stop-task", f.project, stopping.heading, "--revision", stopping.revision, "--request", stopping.key, "--note", stopping.note]]);
	for (const invalid of [{ revision: "wrong" }, { heading: "title" }, { note: "" }, { note: "a\nb" }])
		await assert.rejects(f.dispatch.stop({ ...stopping, ...invalid }));
	await assert.rejects(f.dispatch.stop({ ...stopping, file: "feeds/asana.org" }), /does not write feeds\/asana/);
	await assert.rejects(f.dispatch.stop({ ...stopping, file: "other.org" }), /not an agenda file/);
	assert.equal(f.runs.length, 1);
	for (const [out, error] of [["{}", /did not confirm/], ["partial", /did not confirm/]] as const) {
		const dispatch = new Dispatch(new Org(f.root), f.config, async () => out);
		await assert.rejects(dispatch.stop(stopping), error);
	}
	const old = new Dispatch(new Org(f.root), f.config, async () => { throw new Error("usage: org-edit todo|schedule|deadline"); });
	await assert.rejects(old.stop(stopping), /installed org-edit cannot stop tasks yet and wrote nothing/);
	const failed = new Dispatch(new Org(f.root), f.config, async () => { throw new Error("transport failed"); });
	await assert.rejects(failed.stop(stopping), /may already have parked.*do not reassign/);
});

test("review tool forwards exact revision and scopes, maps human checks and refuses old commands", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const calls: string[][] = [];
	const result = { id: "resume123", state: "LOOK", review: { phase: "human", review: "review123", commit: "a".repeat(40), round: 1, host: "kit", agent: "pi" } };
	const dispatch = new Dispatch(new Org(f.root), f.config, async (argv) => { calls.push([...argv]); return `Org log\n${JSON.stringify(result)}\n`; });
	const request = { file: "projects/portal/portal.org", heading: "id:resume123", revision: "b".repeat(64), commit: "a".repeat(40) };
	assert.deepEqual(await dispatch.review({ ...request, action: "start", authorization: "Alex delegated fixes.", permissions: "Local tests; no deployment.", checks: "Agent tests.", human: ["Phone"], agent: "pi" }), result);
	assert.deepEqual(calls[0]!.slice(0, 5), ["org-edit", "review", "start", f.project, request.heading]);
	const spec = JSON.parse(calls[0]![5]!);
	assert.deepEqual([spec.revision, spec.commit, spec.permissions, spec.human], [request.revision, request.commit, "Local tests; no deployment.", ["Phone"]]);
	await dispatch.review({ ...request, action: "human", human: ["Phone"], note: "Alex confirmed this commit." });
	assert.deepEqual(JSON.parse(calls[1]![5]!).checks, ["Phone"]);
	await assert.rejects(dispatch.review({ ...request, action: "advance", commit: "short" }), /full Git SHA/);
	await assert.rejects(dispatch.review({ ...request, action: "advance", revision: "stale" }), /org_read_task/);
	const old = new Dispatch(new Org(f.root), f.config, async () => { throw new Error("usage: org-edit todo|schedule|deadline"); });
	await assert.rejects(old.review({ ...request, action: "advance" }), /lacks review handoffs and wrote nothing/);
});

let hasEmacs = false;
try { execFileSync("emacs", ["--version"], { stdio: "ignore" }); hasEmacs = true; } catch { /* Real-org tests need Emacs; the tool-contract tests above do not. */ }

// Always use this checkout and private state. No service, live Org file or real hc call is involved.
async function removalFixture() {
	const f = await fixture();
	const init = join(f.dir, "init.el");
	await writeFile(init, `(require 'org)\n(setq org-agenda-files (list ${JSON.stringify(f.project)}))\n`);
	const bin = join(f.dir, "bin");
	await mkdir(bin);
	await writeFile(join(bin, "hc"), '#!/bin/sh\nprintf \'%s\\n\' \'{"terminals":[]}\'\n', { mode: 0o755 });
	const runtime = join(f.dir, "runtime");
	await mkdir(runtime);
	const options = { encoding: "utf8" as const, stdio: ["ignore", "pipe", "pipe"] as ["ignore", "pipe", "pipe"], env: {
		...process.env, HC_TERMINAL_ID: undefined, HOME: f.dir, PATH: `${bin}:${process.env.PATH}`, ORG_DISPATCH_HOST: "kit", ORG_DISPATCH_ROOT: f.root,
		ORG_DISPATCH_EMACS_INIT: init, ORG_EDIT_EL: fileURLToPath(new URL("../org/edit/org-edit.el", import.meta.url)),
		ORG_DISPATCH_EL: fileURLToPath(new URL("../org/dispatch/org-dispatch.el", import.meta.url)),
		XDG_STATE_HOME: join(f.dir, "state"), XDG_CONFIG_HOME: join(f.dir, "config"), XDG_RUNTIME_DIR: runtime,
		JUNE_CONFIG_DIR: join(f.dir, "config", "june"),
	} };
	const edit = fileURLToPath(new URL("../org/edit/org-edit", import.meta.url));
	const run = (argv: readonly string[]) => execFileSync("bash", [edit, ...argv.slice(1)], options);
	const dispatch = new Dispatch(new Org(f.root), f.config, async (argv) => run(argv));
	const revision = async () => (await new Org(f.root).read(request.file, removal.heading)).revision;
	const remove = async (extra: Partial<Parameters<Dispatch["removeDependencies"]>[0]> = {}) => dispatch.removeDependencies({ ...removal, revision: await revision(), ...extra }, idleHerdr);
	return { ...f, dispatch, options, run, remove, revision, init, runtime, bin };
}

test("queue cutoff and lookup use the Emacs schedule instant in a spring gap", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	const zone = "America/New_York";
	await mkdir(f.options.env.JUNE_CONFIG_DIR, { recursive: true });
	await writeFile(join(f.options.env.JUNE_CONFIG_DIR, "config.json"), JSON.stringify({ topology: { zone }, org: f.config.org }));
	const org = new Org(f.root, undefined, zone);
	const config = { ...f.config, topology: { zone } };
	const gap = { ...request, body, scheduled: "2027-03-14 02:30" };
	const at = Date.parse("2027-03-14T07:30:00Z");
	let now = at - 30 * 60 * 1000;

	assert.equal(f.run(["org-edit", "date", gap.scheduled]).trim(), "<2027-03-14 Sun 02:30>");
	const dispatch = new Dispatch(org, config, async (argv) => execFileSync("flock", ["--close", "-n",
		join(f.runtime, "org-dispatch.lock"), "emacs", "-Q", "--batch", "-L", join(import.meta.dirname, "../org/edit"),
		"-L", join(import.meta.dirname, "../org/dispatch"), "-l", "org-edit", "--eval",
		`(let ((command-line-args-left (list ${argv.slice(2).map((value) => JSON.stringify(value)).join(" ")})))
		   (cl-letf (((symbol-function 'float-time) (lambda (&optional _) ${now / 1000})))
		     (org-edit-queue-task)))`,
	], f.options));
	const result = await dispatch.queue(gap);
	assert.equal(result.written, true);
	assert.equal((await org.byHeading(request.file, `id:${result.id}`))?.scheduledAt, at);

	const el = fileURLToPath(new URL("../org/dispatch/org-dispatch.el", import.meta.url));
	const read = `(with-current-buffer (find-file-noselect ${JSON.stringify(f.project)})
		(goto-char (point-min))
		(search-forward "* AUTO ")
		(beginning-of-line)
		(princ (time-convert (plist-get (org-dispatch--task) :scheduled) 'integer)))`;
	const instant = execFileSync("emacs", ["-Q", "--batch", "-l", el, "--eval", read], f.options);
	assert.equal(Number(instant) * 1000, at);

	now = at;
	assert.equal((await dispatch.queue(gap)).written, false, "a replay still finds its original heading");
	await assert.rejects(dispatch.queue({ ...gap, key: "inst:gap-cutoff" }), /has already passed in the Org zone/);
});

const liveContent = {
	target: "https://example.invalid/records/ and six new Elementor section templates",
	actions: "Back up, reconcile current content, split the three tables into English/Français tabs, publish and verify; regenerate affected CSS/cache",
	limits: "Preserve records, downloads and surrounding content; targeted rollback only; no staging, theme/plugin deploy, database push or client mail",
};

test("a queued task is paused, then resumed with live-content approval and its schedule kept", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	const original = "* AUTO Watch for the release\nSCHEDULED: <2099-01-02 Fri 05:00>\n:PROPERTIES:\n:ID: resume123\n:HOST: kit\n:AGENTS: pi\n:END:\n** Scope\nWatch only.\n";
	await writeFile(f.project, original);
	const pause = { file: request.file, heading: "id:resume123", note: "Alex approved publishing once both signals arrive.", key: "inst:pause1" };
	await assert.rejects(f.dispatch.pause({ ...pause, revision: "x" }), /revision must be the SHA256/);
	const paused = await f.dispatch.pause({ ...pause, revision: await f.revision() });
	assert.deepEqual([paused.state, paused.written, paused.file], ["HOLD", true, request.file]);
	assert.equal((await f.dispatch.pause({ ...pause, revision: await f.revision() })).written, false, "a replay writes nothing");
	await f.dispatch.resume({ file: request.file, heading: "id:resume123", expected: "HOLD", host: "kit", note: "Alex approved publishing once both signals arrive.", key: "inst:pause2", liveContent, revision: await f.revision() }, idleHerdr);
	const auto = await readFile(f.project, "utf8");
	assert.match(auto, /^\* AUTO Watch for the release\nSCHEDULED: <2099-01-02 Fri 05:00>/);
	assert.deepEqual(JSON.parse(/^:LIVE_CONTENT: +(.+)$/m.exec(auto)![1]!), liveContent);
	assert.match(auto, /- June .*Paused the queued task at HOLD before it started/);
	await assert.rejects(f.dispatch.pause({ ...pause, key: "inst:pause3", revision: "0".repeat(64) }), /revision changed/);
});

test("a legacy task's Scope update lets a dated TODO be armed with live-content approval", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	// The shape org_add_task writes: prose under the heading, no Scope section.
	await writeFile(f.project, "* TODO Take down the campaign\nSCHEDULED: <2099-01-03 Sat 23:59>\n:PROPERTIES:\n:ID: resume123\n:END:\nConfirm the live actions before unattended changes.\n");
	const resume = { file: request.file, heading: "id:resume123", expected: "TODO" as const, host: "kit", note: "Alex approved the scheduled takedown.", key: "inst:legacy2", liveContent };
	await assert.rejects(f.dispatch.resume({ ...resume, revision: await f.revision() }, idleHerdr), /one non-empty Scope section/);
	f.run(["org-edit", "update-task", f.project, "id:resume123", JSON.stringify({ revision: await f.revision(), request: "inst:legacy1", note: "Alex approved the takedown.", scope: "Take down the campaign at the scheduled time." })]);
	const scoped = await readFile(f.project, "utf8");
	assert.match(scoped, /^:LOGBOOK:\n- June .*Previous content \(JSON\): .*Confirm the live actions.*\n:END:\n\*\* Scope\nTake down the campaign at the scheduled time\.\n/m);
	await f.dispatch.resume({ ...resume, revision: await f.revision() }, idleHerdr);
	const auto = await readFile(f.project, "utf8");
	assert.match(auto, /^\* AUTO Take down the campaign\nSCHEDULED: <2099-01-03 Sat 23:59>/);
	assert.deepEqual(JSON.parse(/^:LIVE_CONTENT: +(.+)$/m.exec(auto)![1]!), liveContent);
	assert.match(auto, /^:LIVE_CONTENT_SCOPE: +[0-9a-f]{64}$/m);
});

test("scoped live-content approval crosses real resume and prompt rendering without granting deploy", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	const original = `* HOLD Live records\nSCHEDULED: <2026-11-10 Tue>\n:PROPERTIES:\n:ID: resume123\n:HOST: kit\n:AGENT: pi\n:DIR: ${f.dir}\n:END:\nHistorical manual-only publication gate.\n\n** Scope\nSplit the three live tables into language tabs.\n\n** Checklist\n- [ ] Back up and verify.\n\n** Dialog\n- Agent [2026-11-10 Tue 14:25]: Production access conflicts with the run policy.\n`;
	await writeFile(f.project, original);
	const resume = { file: request.file, heading: "id:resume123", expected: "HOLD" as const, host: "kit", note: "Alex approved this targeted live content edit, superseding the old manual-only gate, not a code deployment.", key: "inst:live1", liveContent };
	await f.dispatch.resume({ ...resume, revision: await f.revision() }, idleHerdr);
	const auto = await readFile(f.project, "utf8");
	assert.doesNotMatch(auto, /^:(DEPLOY|REVIEW):/m, "review on and deploy off are the defaults");
	assert.match(auto, /^SCHEDULED: <2026-11-10 Tue>$/m);
	assert.deepEqual(JSON.parse(/^:LIVE_CONTENT: +(.+)$/m.exec(auto)![1]!), liveContent);
	assert.match(auto, /Historical manual-only publication gate/);
	assert.match(auto, /- Agent .*Production access conflicts/);
	assert.match(auto, /- June .*Scoped live-content approval.*example.invalid.*English\/Français/);
	const render = () => execFileSync("emacs", ["-Q", "--batch", "-l", f.options.env.ORG_DISPATCH_EL, "--eval",
		`(progn (find-file ${JSON.stringify(f.project)}) (org-mode) (goto-char (point-min)) (let ((task (org-dispatch--task))) (princ (org-dispatch--render "task" task (list (cons "DIALOG" (org-dispatch--dialog-block task t)))))))`,
	], { ...f.options, env: { ...f.options.env, ORG_DISPATCH_PROMPTS: fileURLToPath(new URL("../org/prompts", import.meta.url)) } });
	const prompt = render();
	assert.match(prompt, /Scoped live-content authorization/);
	for (const text of Object.values(liveContent)) assert.ok(prompt.includes(text));
	assert.match(prompt, /Do not deploy code, push a database, activate, or install anything system-wide/);
	assert.match(prompt, /already approved.*do not ask again/);
	assert.match(prompt, /unless a scoped authorization above explicitly covers that action/);
	assert.doesNotMatch(prompt, /Deploying is allowed/);
	assert.doesNotMatch(prompt, /\{\{[A-Z]+\}\}/);
	for (const altered of [
		auto.replace("Live records", "Other records"),
		auto.replace("resume123", "different-task"),
		auto.replace(`:DIR: ${f.dir}`, ":DIR: /tmp"),
		auto.replace(/^:LIVE_CONTENT_SCOPE:.*\n/m, ""),
		auto.replace(/^:LIVE_CONTENT:.*$/m, ":LIVE_CONTENT: broken"),
	]) {
		await writeFile(f.project, altered);
		assert.throws(render, /live-content/i);
	}
	await writeFile(f.project, auto);
	// A replay after work finishes cannot regrant AUTO or overwrite newer scope/history.
	f.run(["org-edit", "todo", f.project, resume.heading, "LOOK"]);
	const evaluated = await readFile(f.project, "utf8");
	await f.dispatch.resume({ ...resume, revision: "0".repeat(64) }, idleHerdr);
	assert.equal(await readFile(f.project, "utf8"), evaluated);
	// A fresh object/process preserves the grant for the same scope, with a fresh read.
	await new Dispatch(new Org(f.root), f.config, async (argv) => f.run(argv)).resume({ ...resume, expected: "LOOK", liveContent: undefined, key: "inst:live2", revision: await f.revision() }, idleHerdr);
	assert.ok(render().includes(liveContent.target));
	f.run(["org-edit", "todo", f.project, resume.heading, "HOLD"]);
	await writeFile(f.project, (await readFile(f.project, "utf8")).replace("Split the three live tables", "Replace all live tables"));
	const changed = await readFile(f.project, "utf8");
	await assert.rejects(f.dispatch.resume({ ...resume, liveContent: undefined, key: "inst:live3", revision: await f.revision() }, idleHerdr), /live-content.*scope changed/i);
	assert.equal(await readFile(f.project, "utf8"), changed);
	assert.throws(render, /live-content.*scope changed/i);
	await f.dispatch.resume({ ...resume, key: "inst:live4", revision: await f.revision() }, idleHerdr);
	assert.ok(render().includes(liveContent.target), "explicit reconfirmation binds approval to the new scope");
	f.run(["org-edit", "todo", f.project, resume.heading, "HOLD"]);
	await assert.rejects(f.dispatch.resume({ ...resume, liveContent: undefined, key: "inst:live5" }, idleHerdr), /revision/);
	await f.dispatch.resume({ ...resume, liveContent: "none", key: "inst:live5", revision: await f.revision() }, idleHerdr);
	const revoked = await readFile(f.project, "utf8");
	assert.doesNotMatch(revoked, /^:LIVE_CONTENT/m);
	assert.match(revoked, /Scoped live-content approval revoked/);
	assert.match(render(), /Do not deploy, activate, or install anything system-wide/);
	assert.doesNotMatch(render(), /Scoped live-content authorization/);
});

test("live-content resume fails closed for stale reads, bad grants and older installed commands", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	const original = `* HOLD Live records\n:PROPERTIES:\n:ID: resume123\n:END:\n\n** Scope\nSplit tables.\n`;
	await writeFile(f.project, original);
	const resume = { file: request.file, heading: "id:resume123", expected: "HOLD" as const, host: "kit", note: "Alex approved only this targeted content edit.", key: "inst:live", liveContent };
	for (const revision of [undefined, "bad", "0".repeat(64)]) {
		await assert.rejects(f.dispatch.resume({ ...resume, revision }, idleHerdr), /revision|org_read_task/);
		assert.equal(await readFile(f.project, "utf8"), original);
	}
	const revision = await f.revision();
	for (const field of ["target", "actions", "limits"] as const) {
		for (const bad of ["", "two\nlines", " ", "x\ry", "x\ty", "x".repeat(4001)]) {
			await assert.rejects(f.dispatch.resume({ ...resume, revision, liveContent: { ...liveContent, [field]: bad } }, idleHerdr), /liveContent/);
			assert.equal(await readFile(f.project, "utf8"), original);
		}
	}
	// Exercise the protected CLI boundary directly, not just TypeScript validation.
	const args = ["org-edit", "todo", f.project, resume.heading, "AUTO", "--expect", "HOLD", "--request", "cli:live", "--host", "kit", "--note", resume.note];
	for (const value of ['{}', 'null', '[1,2,3]', '{"target":"x","actions":"y","limits":"z","deploy":true}', '{"target":"x","actions":"y","limits":"two\\nlines"}']) {
		assert.throws(() => f.run([...args, "--revision", revision, "--live-content", value]), /live-content/);
		assert.equal(await readFile(f.project, "utf8"), original);
	}
	assert.throws(() => f.run([...args, "--live-content", JSON.stringify(liveContent)]), /revision/);
	assert.equal(await readFile(f.project, "utf8"), original);
	assert.throws(() => f.run([...args, "--revision", "0".repeat(64), "--live-content", JSON.stringify(liveContent)]), /revision changed/);
	assert.equal(await readFile(f.project, "utf8"), original);
	const concurrent = `${original}\n** Dialog\n- Alex [2026-11-10 Tue 15:00]: Keep the newest record.\n`;
	const racing = new Dispatch(new Org(f.root), f.config, async (argv) => {
		await writeFile(f.project, concurrent);
		return f.run(argv);
	});
	await assert.rejects(racing.resume({ ...resume, revision }, idleHerdr), /revision changed/);
	assert.equal(await readFile(f.project, "utf8"), concurrent);
	await writeFile(f.project, original);
	const old = new Dispatch(new Org(f.root), f.config, async () => { throw new Error("unknown option --live-content"); });
	await assert.rejects(old.resume({ ...resume, revision }, idleHerdr), /installed org-edit.*live-content.*wrote nothing/i);
	assert.equal(await readFile(f.project, "utf8"), original);
});

const deployment = {
	target: "The test host's June user daemon and the test handset's APK",
	actions: "Update the pinned revision, restart the named idle user service, install the signed APK in place, and verify the pair",
	limits: "Keep both prior revisions for rollback and wait for both targets to be idle. Preserve app data and system configuration.",
};

test("explicit deployment approval crosses the real resume and dispatcher prompt for one run", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	const original = `* HOLD Paired rollout\n:PROPERTIES:\n:ID: resume123\n:HOST: kit\n:AGENT: pi\n:DIR: ${f.dir}\n:DEPLOY: yes\n:END:\n\n** Scope\nUpdate the matched release.\n\n** Dialog\n- Alex: Start when the second target is available.\n`;
	await writeFile(f.project, original);
	const resume = { file: request.file, heading: "id:resume123", expected: "HOLD" as const, host: "kit", note: "Alex approved the named paired rollout.", key: "inst:deploy", deployment };
	await f.dispatch.resume({ ...resume, revision: await f.revision() }, idleHerdr);
	const queued = await readFile(f.project, "utf8");
	assert.match(queued, /^\* AUTO Paired rollout$/m);
	assert.doesNotMatch(queued, /^:(DEPLOY|REVIEW):/m, "the resume drops DEPLOY yes, leaving review on and deploy off");
	assert.match(queued, /Scoped deployment approval/);
	assert.match(queued, /Alex: Start when the second target is available/);
	const emacs = (form: string) => execFileSync("emacs", ["-Q", "--batch", "-l", f.options.env.ORG_DISPATCH_EL, "--eval",
		`(progn (find-file ${JSON.stringify(f.project)}) (org-mode) (goto-char (point-min)) ${form})`,
	], { ...f.options, env: { ...f.options.env, ORG_DISPATCH_PROMPTS: fileURLToPath(new URL("../org/prompts", import.meta.url)) } }).toString();
	const render = () => emacs('(princ (org-dispatch--render "task" (org-dispatch--task) (list (cons "DIALOG" ""))))');
	const prompt = render();
	assert.match(prompt, /Scoped deployment authorization/);
	for (const text of Object.values(deployment)) assert.ok(prompt.includes(text));
	assert.match(prompt, /unless a scoped authorization above explicitly covers that action/);
	assert.match(prompt, /general =DEPLOY= flag is off/);
	assert.match(prompt, /system-wide activation and installation are forbidden/i);
	assert.doesNotMatch(prompt, /Deploying is allowed/);
	assert.match(prompt, /Finish with LOOK/);
	assert.doesNotMatch(prompt, /\{\{[A-Z]+\}\}/);
	for (const altered of [
		queued.replace("Update the matched release.", "Update a different release."),
		queued.replace(/^:HOST: +kit$/m, ":HOST: cog"),
		queued.replace(/^:DIR: .*$/m, ":DIR: /tmp"),
		queued.replace(/^:JUNE_REQUEST: .*$/m, ":JUNE_REQUEST: other-run"),
		queued.replace(":END:", ":REVIEW_PARENT: review-fixture\n:END:"),
		queued.replace(/^:SCOPED_DEPLOY_SCOPE:.*\n/m, ""),
		queued.replace("signed APK in place", "different APK in place"),
	]) {
		await writeFile(f.project, altered);
		assert.throws(render, /scoped deployment/i);
	}
	await writeFile(f.project, queued);
	// Change Dialog after eligibility but before launch. The candidate must be
	// discarded before any worker checks or starts, even if the grant still parses.
	const edit = JSON.stringify(queued.replace("Start when the second target is available.", "Wait for a new build."));
	assert.equal(emacs(`(let ((task (org-dispatch--task)))
	  (with-temp-file ${JSON.stringify(f.project)} (insert ${edit}))
	  (kill-buffer (current-buffer))
	  (cl-letf (((symbol-function 'org-dispatch--dependencies)
	             (lambda (&rest _) (error "stale candidate was not discarded"))))
	    (princ (org-dispatch--launch task))))`), "nil");
	await writeFile(f.project, queued);
	emacs('(org-dispatch--claim (org-dispatch--task) nil nil)');
	const claimed = await readFile(f.project, "utf8");
	assert.doesNotMatch(claimed, /^:SCOPED_DEPLOY/m);
	f.run(["org-edit", "todo", f.project, resume.heading, "LOOK"]);
	const evaluated = await readFile(f.project, "utf8");
	await f.dispatch.resume({ ...resume, revision: "0".repeat(64) }, idleHerdr);
	assert.equal(await readFile(f.project, "utf8"), evaluated, "replay cannot regrant permission");
	await f.dispatch.resume({ ...resume, expected: "LOOK", deployment: undefined, key: "inst:plain-resume" }, idleHerdr);
	assert.match(render(), /Do not deploy, activate, or install anything system-wide/);
	assert.doesNotMatch(render(), /Scoped deployment authorization/);
});

test("deployment approval refuses stale reads and invalid grants before saving", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	const original = `* HOLD Paired rollout\n:PROPERTIES:\n:ID: resume123\n:END:\n\n** Scope\nUpdate the matched release.\n`;
	await writeFile(f.project, original);
	const resume = { file: request.file, heading: "id:resume123", expected: "HOLD" as const, host: "kit", note: "Alex approved this paired rollout.", key: "inst:deploy", deployment };
	for (const revision of [undefined, "0".repeat(64)]) {
		await assert.rejects(f.dispatch.resume({ ...resume, revision }, idleHerdr), /revision/);
		assert.equal(await readFile(f.project, "utf8"), original);
	}
	const revision = await f.revision();
	await assert.rejects(f.dispatch.resume({ ...resume, revision, deployment: { ...deployment, actions: "  " } }, idleHerdr), /deployment.actions/);
	await assert.rejects(f.dispatch.resume({ ...resume, revision, liveContent }, idleHerdr), /both|combine/);
	const args = ["org-edit", "todo", f.project, resume.heading, "AUTO", "--expect", "HOLD", "--request", "cli:deploy", "--host", "kit", "--note", resume.note];
	assert.throws(() => f.run([...args, "--deployment", JSON.stringify(deployment)]), /revision/);
	assert.throws(() => f.run([...args, "--deployment", "{}", "--revision", revision]), /deployment/);
	assert.throws(() => f.run([...args.slice(0, -1), "  ", "--deployment", JSON.stringify(deployment), "--revision", revision]), /note recording/);
	assert.throws(() => f.run([...args, "--deployment", JSON.stringify(deployment), "--revision", "0".repeat(64)]), /revision changed/);
	const concurrent = `${original}\n** Dialog\n- Alex: Wait for a replacement build.\n`;
	const racing = new Dispatch(new Org(f.root), f.config, async (argv) => {
		await writeFile(f.project, concurrent);
		return f.run(argv);
	});
	await assert.rejects(racing.resume({ ...resume, revision }, idleHerdr), /revision changed/);
	assert.equal(await readFile(f.project, "utf8"), concurrent);
	for (const [changed, error] of [
		[original.replace("** Scope", "** Context"), /one non-empty Scope/],
		[original.replace(":END:", ":REVIEW_PHASE: fixes\n:END:"), /review contract/],
	] as const) {
		await writeFile(f.project, changed);
		await assert.rejects(f.dispatch.resume({ ...resume, revision: await f.revision() }, idleHerdr), error);
		assert.equal(await readFile(f.project, "utf8"), changed);
	}
	await writeFile(f.project, original);
	const old = new Dispatch(new Org(f.root), f.config, async () => { throw new Error("unknown option --deployment"); });
	await assert.rejects(old.resume({ ...resume, revision }, idleHerdr), /installed org-edit.*scoped deployment.*wrote nothing/i);
	assert.equal(await readFile(f.project, "utf8"), original);
});

test("June-created TODO ownership survives real resume, repeated runs and completion without claiming reused tasks", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	const org = new Org(f.root);
	const database = join(f.dir, "june.sqlite");
	const writes = new OrgWrites(org, f.config, f.edit, undefined, new CreatedTasks(database));
	const task = { file: request.file, title: "Build review loop", body: "Alex asked for an independently reviewed change." };
	assert.equal((await writes.addTask(task, "inst:create")).written, true);
	const id = /^:ID: +(\S+)$/m.exec((await org.read(task.file, task.title)).text)![1]!;
	assert.ok(new CreatedTasks(database).has(id), "June remembers the TODO she created");
	assert.doesNotMatch(await readFile(f.project, "utf8"), /JUNE_CREATED/, "and the drawer does not say so");
	assert.equal((await writes.addTask(task, "inst:create")).written, false, "creation replay writes nothing");
	const stopped = join(f.dir, "stopped.sqlite");
	await new OrgWrites(org, f.config, f.edit, undefined, new CreatedTasks(stopped)).addTask(task, "inst:create");
	assert.ok(new CreatedTasks(stopped).has(id), "a replay records it too, in case the first run stopped before June did");
	const resume = { file: task.file, heading: task.title, expected: "TODO" as const, host: "kit", note: "Alex asked to queue this task.", key: "inst:create1" };
	const queued = await f.dispatch.resume(resume, idleHerdr);
	const auto = await readFile(f.project, "utf8");
	assert.match(auto, /^:ID: {2,}\S+$/m, "org-id-get-create pads the new ID");
	await f.dispatch.resume(resume, idleHerdr);
	assert.equal(await readFile(f.project, "utf8"), auto, "resume replay changes neither provenance nor history");
	for (let round = 0; round < 2; round++) {
		f.run(["org-edit", "todo", f.project, `id:${queued.id}`, "LOOK", "--expect", "AUTO"]);
		// A new Dispatch object has no creation history in memory; June's database has it.
		const dispatch = new Dispatch(org, f.config, async (argv) => f.run(argv), undefined, undefined, new CreatedTasks(database));
		assert.equal((await dispatch.complete(task.file, `id:${queued.id}`)).written, true);
		const done = await readFile(f.project, "utf8");
		assert.match(done, /^CLOSED: \[.+\]$/m);
		assert.doesNotMatch(done, /JUNE_CREATED/);
		assert.doesNotMatch(done, /Queued by June:/, "TODO authorship does not depend on a queue authorship line");
		assert.equal((await dispatch.complete(task.file, `id:${queued.id}`)).written, false);
		assert.equal(await readFile(f.project, "utf8"), done);
		if (round === 0) {
			f.run(["org-edit", "todo", f.project, `id:${queued.id}`, "HOLD", "--expect", "DONE"]);
			await dispatch.resume({ ...resume, heading: `id:${queued.id}`, expected: "HOLD", key: "inst:create2" }, idleHerdr);
		}
	}
	const before = await readFile(f.project, "utf8");
	assert.equal((await writes.addTask({ file: task.file, title: "Existing thread" })).written, false);
	assert.equal(await readFile(f.project, "utf8"), before, "a reused task is left as it was");
	f.run(["org-edit", "todo", f.project, "Existing thread", "HOLD", "--expect", "PROG"]);
	await f.dispatch.resume({ ...resume, heading: "Existing thread", expected: "HOLD", key: "inst:alex" }, idleHerdr);
	f.run(["org-edit", "todo", f.project, "Existing thread", "LOOK", "--expect", "AUTO"]);
	const mine = new Dispatch(org, f.config, async (argv) => f.run(argv), undefined, undefined, new CreatedTasks(database));
	await assert.rejects(mine.complete(task.file, "Existing thread"), /only tasks she created/, "a reused task is not recorded as hers");
	assert.equal((await mine.complete(task.file, `id:${queued.id}`)).written, false);
	await assert.rejects(f.dispatch.complete(task.file, `id:${queued.id}`), /only tasks she created/, "without June's record, a TODO with no marker is not hers");
});

test("real review wrapper creates one isolated exact-hash task and refuses ordinary completion", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	const source = join(f.dir, "source");
	await mkdir(source);
	const git = (...args: string[]) => execFileSync("git", ["-C", source, ...args], f.options).trim();
	git("init", "-b", "main");
	git("config", "user.name", "Fixture");
	git("config", "user.email", "fixture@example.invalid");
	await writeFile(join(source, "source.txt"), "source stays\n");
	git("add", "."); git("commit", "-m", "fixture");
	const commit = git("rev-parse", "HEAD");
	await writeFile(f.project, `* LOOK Build app\n:PROPERTIES:\n:ID: resume123\n:AGENT: pi\n:HOST: kit\n:DIR: ${source}\n:REVIEW: yes\n:DEPLOY: no\n:END:\nKeep scope.\n`);
	const start = { file: request.file, heading: "id:resume123", action: "start" as const, revision: await f.revision(), commit,
		authorization: "Alex delegated bounded fixes and independent review.", permissions: "Local tests only; no deployment.", checks: "Agent checks requirements.", human: ["Phone"], agent: "pi" };
	const first = await f.dispatch.review(start);
	assert.equal(first.state, "LOOK");
	assert.equal(first.review.phase, "review");
	const text = await readFile(f.project, "utf8");
	assert.equal(text.match(/^\* AUTO Review /gm)?.length, 1);
	assert.ok(text.includes(`:REVIEW_COMMIT: ${commit}`));
	const parent = await new Org(f.root).read(request.file, "id:resume123");
	// The live state is plain properties; the snapshot is named in the Reviews section.
	assert.doesNotMatch(parent.text, /DEV_REVIEW|^:[A-Z_]+: *\{/m);
	assert.match(parent.text, /^:REVIEW_PHASE: +review$/m);
	const metadata = { snapshot: /snapshot =kit:([^=]+)=/.exec(parent.text)![1]! };
	assert.notEqual(metadata.snapshot, source);
	assert.equal(execFileSync("git", ["-C", metadata.snapshot, "rev-parse", "HEAD"], f.options).trim(), commit);
	assert.equal(execFileSync("git", ["-C", metadata.snapshot, "remote"], f.options).trim(), "");
	assert.deepEqual(await f.dispatch.review(start), first, "a new Emacs process replays from Org");
	assert.equal(await readFile(f.project, "utf8"), text);
	assert.throws(() => f.run(["org-edit", "todo", f.project, "id:resume123", "DONE"]), /review contract/);
	assert.equal(await readFile(f.project, "utf8"), text);
	const reviewHeading = `id:${first.review.review}`;
	const reviewAtEval = text.replace(/^\* AUTO Review /m, "* LOOK Review ");
	await writeFile(f.project, reviewAtEval);
	await assert.rejects(f.dispatch.complete(request.file, reviewHeading), /review contract/);
	await assert.rejects(f.dispatch.resume({ file: request.file, heading: reviewHeading, expected: "LOOK", host: "kit", agent: "claude", note: "Bypass attempt.", key: "bypass" }, idleHerdr), /review contract/);
	assert.equal(await readFile(f.project, "utf8"), reviewAtEval, "generic tools cannot close or reassign a linked review");
	assert.equal(git("status", "--porcelain"), "");
});

const reschedule = { file: request.file, heading: "id:resume123", scheduled: "2036-11-20 11:38", note: "Jon meant 11:38 a.m., not 11:38 p.m.", key: "inst:reschedule1" };
const scheduledTask = () => removableTask().replace("SCHEDULED: <2026-11-10 Tue>", "DEADLINE: <2036-11-21 Fri> SCHEDULED: <2036-11-20 Thu 23:38>").replace(":AGENT: pi\n", ":AGENT: pi\n:JUNE_REQUEST: original:1\n:RETRY: 2\n:REVIEW: no\n:DEPLOY: yes\n");

test("reschedule reports an outdated org-edit without a fallback write", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const calls: string[][] = [];
	const old = new Dispatch(new Org(f.root), f.config, async (argv) => {
		calls.push([...argv]);
		throw new Error("org-edit reschedule-task /project id:resume123: usage: org-edit todo|schedule|deadline");
	});
	const revision = "a".repeat(64);
	await assert.rejects(old.reschedule({ ...reschedule, revision }), /installed org-edit cannot reschedule AUTO tasks and wrote nothing/);
	assert.deepEqual(calls, [["org-edit", "reschedule-task", f.project, reschedule.heading, reschedule.scheduled,
		JSON.stringify({ revision, request: reschedule.key, note: reschedule.note })]]);
});

test("reschedule changes only the queued start and records the correction; replay cannot requeue or undo it", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	const original = scheduledTask();
	await writeFile(f.project, original);
	const revision = await f.revision();
	const input = { ...reschedule, revision };
	const result = await f.dispatch.reschedule(input);
	assert.deepEqual(result, { file: reschedule.file, id: "resume123", state: "AUTO", scheduled: "<2036-11-20 Thu 11:38>", written: true });
	const changed = await readFile(f.project, "utf8");
	assert.ok(changed.includes("DEADLINE: <2036-11-21 Fri>"));
	assert.match(changed, /^- June .*Rescheduled from <2036-11-20 Thu 23:38> to <2036-11-20 Thu 11:38>\. Jon meant 11:38 a\.m\., not 11:38 p\.m\.$/m);
	assert.equal(changed.replace(/^.*SCHEDULED:.*$/m, original.split("\n")[1]!).replace(/^:JUNE_RESCHEDULE:.*\n/m, "").replace(/^:LOGBOOK:\n- June .*\n:END:\n/m, ""), original);

	const eligibility = (when: string) => execFileSync("emacs", ["-Q", "--batch", "-l", f.options.env.ORG_DISPATCH_EL, "--eval", `(let* ((now (org-time-string-to-time ${JSON.stringify(when)}))
		(real-float-time (symbol-function 'float-time)))
		(cl-letf (((symbol-function 'float-time) (lambda (&optional time) (funcall real-float-time (or time now)))))
			(prin1 (mapcar (lambda (task) (or (plist-get task :dependency) (plist-get task :id)))
				(org-dispatch--eligible (org-dispatch--tasks (list ${JSON.stringify(f.project)})) nil t)))))`], f.options).trim();
	assert.match(eligibility("<2036-11-20 Thu 11:38>"), /waiting on/, "the new time does not bypass prerequisites");
	const ready = changed.replaceAll("* TODO ", "* DONE ");
	await writeFile(f.project, ready);
	assert.equal(eligibility("<2036-11-20 Thu 11:37>"), "nil");
	assert.equal(eligibility("<2036-11-20 Thu 11:38>"), '("resume123")', "the old evening time no longer holds the task");

	const later = await f.dispatch.reschedule({ ...input, revision: await f.revision(), key: "inst:reschedule2", scheduled: "2036-11-20 13:00" });
	assert.equal(later.scheduled, "<2036-11-20 Thu 13:00>");
	assert.equal(eligibility("<2036-11-20 Thu 11:38>"), "nil", "a delay takes effect at the old due time");
	const delayed = await readFile(f.project, "utf8");
	assert.equal((await f.dispatch.reschedule(input)).written, false, "an older request replays without undoing a newer one");
	assert.equal(await readFile(f.project, "utf8"), delayed);
	const progressed = delayed.replace("* AUTO ", "* PROG ");
	await writeFile(f.project, progressed);
	assert.equal((await f.dispatch.reschedule({ ...input, key: "inst:reschedule2", scheduled: "2036-11-20 13:00" })).written, false);
	assert.equal(await readFile(f.project, "utf8"), progressed);

	const unscheduled = original.replace(" SCHEDULED: <2036-11-20 Thu 23:38>", "");
	await writeFile(f.project, unscheduled);
	assert.equal((await f.dispatch.reschedule({ ...input, revision: await f.revision(), key: "inst:reschedule3", scheduled: "2036-11-21" })).scheduled, "<2036-11-21 Fri>");
	assert.match(await readFile(f.project, "utf8"), /Rescheduled from no scheduled start to <2036-11-21 Fri>/);
});

test("a weekday-free queued start keeps its time when a picker moves only its day, under the same guards", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	// Org reads <2036-11-20 23:38> as a start at 23:38; the picker starts from that time, not from no time.
	await writeFile(f.project, scheduledTask().replace("SCHEDULED: <2036-11-20 Thu 23:38>", "SCHEDULED: <2036-11-20 23:38>"));
	// A plain JavaScript module without types, shared with QML and the phone.
	const board = "../desktop/board.mjs";
	const { pickerStart } = await import(board);
	const start = pickerStart("<2036-11-20 23:38>", "2036-11-01");
	assert.deepEqual(start, { date: "2036-11-20", time: "23:38" });
	const revision = await f.revision();
	const moved = await f.dispatch.reschedule({ ...reschedule, revision, scheduled: `2036-11-21 ${start.time}` });
	assert.equal(moved.scheduled, "<2036-11-21 Fri 23:38>");
	assert.match(await readFile(f.project, "utf8"), /Rescheduled from <2036-11-20 23:38> to <2036-11-21 Fri 23:38>/);
	await assert.rejects(f.dispatch.reschedule({ ...reschedule, revision, key: "inst:reschedule2", scheduled: "2036-11-22 23:38" }), /revision changed/);
});

test("reschedule refuses unsafe states and dates without writing, even when a claim wins the race", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	// The historical spring gap only exists in a zone with that transition.
	await mkdir(f.options.env.JUNE_CONFIG_DIR, { recursive: true });
	await writeFile(join(f.options.env.JUNE_CONFIG_DIR, "config.json"), JSON.stringify({ topology: { zone: "America/Edmonton" } }));
	const original = scheduledTask();
	const move = async (scheduled = reschedule.scheduled) => f.dispatch.reschedule({ ...reschedule, scheduled, revision: await f.revision() });
	for (const [text, error] of [
		[original.replace("* AUTO ", "* PROG "), /only an AUTO task/],
		[original.replace("* AUTO ", "* HOLD "), /only an AUTO task/],
		[original.replace(":HOST: kit", ":HOST: cog"), /dispatcher host/],
		[original.replace("23:38>", "23:38 +1w>"), /existing SCHEDULED/],
		[original.replace("23:38>", "23:38-23:59>"), /existing SCHEDULED/],
		[original.replace("23:38>", "23:38 -2d>"), /existing SCHEDULED/],
		[original.replace(":ID: keep", ":ID: resume123"), /unique task ID/],
		[original.replace(":RETRY: 2", ":JUNE_STOP_REQUEST: pending"), /stop is pending/],
		[original.replace(":RETRY: 2", ":REVIEW_PARENT: a-parent"), /review contract/],
		[original.replace("herdr:kit/", "herdr:cog/"), /remote session/],
	] as const) {
		await writeFile(f.project, text);
		await assert.rejects(move(), error);
		assert.equal(await readFile(f.project, "utf8"), text);
	}
	await writeFile(f.project, original);
	const writes = new OrgWrites(new Org(f.root), f.config, async (argv) => f.run(argv));
	await assert.rejects(writes.setDate(request.file, reschedule.heading, "scheduled", "none"), /Use org_reschedule_task/);
	assert.throws(() => f.run(["org-edit", "schedule", f.project, reschedule.heading, "none"]), /use reschedule-task/);
	for (const [when, error] of [
		["none", /YYYY-MM-DD/], ["2036-11-20 24:30", /YYYY-MM-DD/], ["2036-11-20 11:38 +1w", /YYYY-MM-DD/],
		["2036-02-30", /no such date/], ["2026-03-08 02:30", /does not occur/], ["2000-01-01 11:38", /future/],
	] as const) await assert.rejects(move(when), error);
	const revision = await f.revision();
	const locked = new Dispatch(new Org(f.root), f.config, async (argv) => execFileSync("flock", ["-n", join(f.runtime, "org-dispatch.lock"), "bash", fileURLToPath(new URL("../org/edit/org-edit", import.meta.url)), ...argv.slice(1)], f.options));
	await assert.rejects(locked.reschedule({ ...reschedule, revision }), /dispatcher or task edit busy/);
	const stateDir = join(f.dir, "state/org-dispatch");
	await mkdir(stateDir, { recursive: true });
	for (const status of ["starting", "running", "launch-uncertain", "stopping"]) {
		await writeFile(join(stateDir, "resume123.json"), JSON.stringify({ status }));
		await assert.rejects(move(), /active or uncertain dispatcher state|launch ownership is uncertain|stop is pending/);
	}
	await writeFile(join(stateDir, "resume123.json"), JSON.stringify({ status: "finished" }));
	await writeFile(join(f.bin, "hc"), `#!/bin/sh
case "$1" in
  ls) echo '{"terminals":[{"address":"t1","state":"live"}]}' ;;
  get) echo '{"address":"t1","state":"live","status":{"state":"working"},"labels":{"org.agent":"pi","org.session":"01a1176c-3aa6-7717-a4c6-eaa0aa0a0833"}}' ;;
  *) exit 66 ;;
esac
`, { mode: 0o755 });
	await assert.rejects(move(), /worker t1 is working/);
	assert.equal(await readFile(f.project, "utf8"), original);
	const claimed = original.replace("* AUTO ", "* PROG ");
	const race = new Dispatch(new Org(f.root), f.config, async (argv) => { await writeFile(f.project, claimed); return f.run(argv); });
	await assert.rejects(race.reschedule({ ...reschedule, revision }), /only an AUTO task|revision changed/);
	assert.equal(await readFile(f.project, "utf8"), claimed);
});

const reassign = { file: request.file, heading: "id:resume123", agents: ["pax"], note: "Jon asked for pax, the named clanker, instead of pi.", key: "inst:reassign1" };

/** A removal fixture with clanker cards both org-edit and June read: pax on kit, cid on cog. */
async function reassignFixture() {
	const f = await removalFixture();
	const data = join(f.root, "june-data");
	for (const [slug, host] of [["pax", "kit"], ["cid", "cog"]] as const) {
		await mkdir(join(data, "clankers", slug), { recursive: true });
		await writeFile(join(data, "clankers", slug, "CARD.org"), `* ${slug}\n:PROPERTIES:\n:HOST: ${host}\n:HARNESS: claude\n:END:\nWrites code.\n`);
	}
	// Stands in for June's pick: the dispatcher asks it which roster agent takes the task.
	const picks = join(f.dir, "picks.log");
	await writeFile(join(f.bin, "june"), `#!/bin/sh
[ "$1 $2" = "agents pick" ] || exit 0
printf '%s\\n' "$*" >> ${picks}
echo '{"chosen":"pax","why":"named","card":{"slug":"pax","name":"pax","host":"kit","harness":"claude"}}'
`, { mode: 0o755 });
	const options = { ...f.options, env: { ...f.options.env, JUNE_DATA_DIR: data } };
	const edit = fileURLToPath(new URL("../org/edit/org-edit", import.meta.url));
	const run = (argv: readonly string[]) => execFileSync("bash", [edit, ...argv.slice(1)], options);
	const config = { ...f.config, soulFile: join(data, "SOUL.org"), herdr: { ...f.config.herdr, host: "kit" } };
	const dispatch = new Dispatch(new Org(f.root), config, async (argv) => run(argv));
	const move = async (extra: Partial<Parameters<Dispatch["reassign"]>[0]> = {}) => dispatch.reassign({ ...reassign, revision: await f.revision(), ...extra });
	return { ...f, options, run, config, dispatch, move, picks };
}

test("reassign passes the read revision and agents to org-edit and refuses other hosts before writing", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const data = join(f.root, "june-data");
	for (const [slug, host] of [["pax", "kit"], ["cid", "cog"]] as const) {
		await mkdir(join(data, "clankers", slug), { recursive: true });
		await writeFile(join(data, "clankers", slug, "CARD.org"), `* ${slug}\n:PROPERTIES:\n:HOST: ${host}\n:HARNESS: claude\n:END:\n`);
	}
	await writeFile(f.project, removableTask());
	const calls: string[][] = [];
	const config = { ...f.config, soulFile: join(data, "SOUL.org"), herdr: { ...f.config.herdr, host: "kit" } };
	const dispatch = new Dispatch(new Org(f.root), config, async (argv) => {
		calls.push([...argv]);
		return JSON.stringify({ id: "resume123", state: "AUTO", agents: ["pax"], scheduled: "<2026-11-10 Tue>", written: true });
	});
	const revision = (await new Org(f.root).read(request.file, "id:resume123")).revision;
	const result = await dispatch.reassign({ ...reassign, revision });
	assert.deepEqual(result, { id: "resume123", state: "AUTO", agents: ["pax"], scheduled: "<2026-11-10 Tue>", written: true, file: request.file });
	assert.deepEqual(calls, [["org-edit", "reassign-task", f.project, "id:resume123", JSON.stringify({ revision, request: reassign.key, note: reassign.note, agents: ["pax"] })]]);
	await assert.rejects(dispatch.reassign({ ...reassign, revision, agents: ["cid"] }), /cid works on cog, not kit/);
	await assert.rejects(dispatch.reassign({ ...reassign, revision, agents: ["nobody"] }), /nobody is neither a clanker/);
	await assert.rejects(dispatch.reassign({ ...reassign, revision, agents: [] }), /at least one/);
	await writeFile(f.project, removableTask().replace(":HOST: kit", ":HOST: cog"));
	await assert.rejects(dispatch.reassign({ ...reassign, revision }), /runs on cog; only that host's June/);
	assert.equal(calls.length, 1, "refusals never reach org-edit");
	const old = new Dispatch(new Org(f.root), config, async () => { throw new Error("usage: org-edit todo|schedule|deadline"); });
	await writeFile(f.project, removableTask());
	await assert.rejects(old.reassign({ ...reassign, revision }), /installed org-edit cannot reassign AUTO tasks and wrote nothing/);
});

test("reassign changes only who runs a queued task: a future one cannot launch early, duplicate, or be undone by replay", { skip: !hasEmacs }, async (t) => {
	const f = await reassignFixture();
	t.after(f.cleanup);
	const original = scheduledTask();
	await writeFile(f.project, original);
	const result = await f.move();
	assert.deepEqual(result, { file: request.file, id: "resume123", state: "AUTO", agents: ["pax"], scheduled: "<2036-11-20 Thu 23:38>", written: true });
	const changed = await readFile(f.project, "utf8");
	assert.match(changed, /^- June .*Reassigned from pi to pax\. Jon asked for pax, the named clanker, instead of pi\.$/m);
	// Everything else, including SCHEDULED, DEADLINE, DEPENDS, RETRY, REVIEW, DEPLOY, sessions and Dialog, is byte for byte the same; June's note is the LOGBOOK's one entry.
	assert.equal(changed.replace(/^:AGENTS: +pax\n/m, "").replace(/^:JUNE_REASSIGN:.*\n/m, "").replace(/^:JUNE_STOP_SESSIONS: +01a1176c-3aa6-7717-a4c6-eaa0aa0a0833\n/m, "").replace(/^:LOGBOOK:\n- June .*\n:END:\n/m, ""), original.replace(":AGENT: pi\n", ""));
	assert.match(changed, /^:AGENTS: +pax$/m);
	assert.doesNotMatch(changed, /^:AGENT:/m, "AGENTS stands in for AGENT, as on a newly queued roster task");
	assert.equal(changed.match(/^:ID: +resume123$/gm)?.length, 1, "the same task, not a copy");
	assert.equal(changed.match(/^\* AUTO /gm)?.length, 1);

	const dispatcher = (when: string, form: string) => execFileSync("emacs", ["-Q", "--batch", "-l", f.options.env.ORG_DISPATCH_EL, "--eval", `(let* ((now (org-time-string-to-time ${JSON.stringify(when)}))
		(real-float-time (symbol-function 'float-time)))
		(cl-letf (((symbol-function 'float-time) (lambda (&optional time) (funcall real-float-time (or time now)))))
			(prin1 ${form})))`], f.options).trim();
	const tasks = `(org-dispatch--tasks (list ${JSON.stringify(f.project)}))`;
	const eligible = (when: string) => dispatcher(when, `(mapcar (lambda (task) (or (plist-get task :dependency) (plist-get task :id))) (org-dispatch--eligible ${tasks} nil t))`);
	assert.equal(dispatcher("<2036-11-20 Thu 23:38>", `(mapcar (lambda (task) (plist-get task :roster)) ${tasks})`), '(("pax"))', "the dispatcher picks among the new agents");
	assert.equal(dispatcher("<2036-11-20 Thu 23:38>", `(mapcar (lambda (task) (org-dispatch--session-for (plist-get task :sessions) "pi" (plist-get task :stopped))) ${tasks})`), "(nil)",
		"the new worker starts fresh rather than reopening the earlier session, which stays linked");
	assert.match(changed, /^- \[\[herdr:kit\/pi:01a1176c-3aa6-7717-a4c6-eaa0aa0a0833@w9:p1\]\[old run\]\]$/m);
	assert.match(eligible("<2036-11-20 Thu 23:38>"), /waiting on/, "prerequisites still hold it");
	await writeFile(f.project, changed.replaceAll("* TODO ", "* DONE "));
	assert.equal(eligible("<2036-11-20 Thu 23:37>"), "nil", "it cannot launch before its start");
	assert.equal(eligible("<2036-11-20 Thu 23:38>"), '("resume123")', "and launches once, at the unchanged start");
	assert.match(await readFile(f.picks, "utf8"), /^agents pick --json --host kit --harnesses \S+ --file \S+\/portal\.org pax$/m, "for pax, not pi, with the task's file");
	await writeFile(f.project, changed);

	await assert.rejects(f.move({ key: "inst:reassign2", revision: "0".repeat(64) }), /revision changed/);
	assert.equal(await readFile(f.project, "utf8"), changed);
	const progressed = changed.replace("* AUTO ", "* PROG ");
	await writeFile(f.project, progressed);
	assert.equal((await f.dispatch.reassign({ ...reassign, revision: "f".repeat(64) })).written, false, "a replay after the claim writes nothing");
	assert.equal(await readFile(f.project, "utf8"), progressed);

	await writeFile(f.project, changed);
	const back = await f.move({ key: "inst:reassign3", agents: ["claude", "pi"] });
	assert.deepEqual(back.agents, ["claude", "pi"]);
	assert.match(await readFile(f.project, "utf8"), /Reassigned from pax to claude pi\./);
});

test("resuming with a new agent replaces the whole worker list, so the dispatcher wakes that agent and starts it fresh", { skip: !hasEmacs }, async (t) => {
	const f = await reassignFixture();
	t.after(f.cleanup);
	const original = removableTask("LOOK").replace(":AGENT: pi\n", ":AGENTS: pi pax\n:AGENT: pax\n");
	await writeFile(f.project, original);
	const resume = { file: request.file, heading: "id:resume123", expected: "LOOK" as const, host: "kit" };
	const result = await f.dispatch.resume({ ...resume, agent: "pax", note: "Jon asked Pax to take over from pi.", key: "inst:handoff1" }, idleHerdr);
	assert.deepEqual([result.written, result.agents], [true, ["pax"]], "the result names who will run it");
	const changed = await readFile(f.project, "utf8");
	assert.doesNotMatch(changed, /^:AGENTS:/m, "the stale list no longer outranks the chosen agent");
	assert.match(changed, /^:AGENT: +pax$/m);
	assert.match(changed, /^:JUNE_STOP_SESSIONS: +01a1176c-3aa6-7717-a4c6-eaa0aa0a0833$/m, "the new worker does not reopen the earlier session");
	assert.match(changed, /^- \[\[herdr:kit\/pi:01a1176c-3aa6-7717-a4c6-eaa0aa0a0833@w9:p1\]\[old run\]\]$/m, "which stays linked");
	const roster = execFileSync("emacs", ["-Q", "--batch", "-l", f.options.env.ORG_DISPATCH_EL, "--eval",
		`(prin1 (mapcar (lambda (task) (plist-get task :roster)) (org-dispatch--tasks (list ${JSON.stringify(f.project)}))))`], f.options).trim();
	assert.equal(roster, '(("pax"))');

	await writeFile(f.project, removableTask("LOOK"));
	const same = await f.dispatch.resume({ ...resume, agent: "pi", note: "Jon asked pi to continue.", key: "inst:handoff2" }, idleHerdr);
	assert.deepEqual(same.agents, ["pi"]);
	assert.doesNotMatch(await readFile(f.project, "utf8"), /^:JUNE_STOP_SESSIONS:/m, "the same agent may resume its own session");
});

test("reassign refuses claimed, active, remote, stale and unknown cases without writing", { skip: !hasEmacs }, async (t) => {
	const f = await reassignFixture();
	t.after(f.cleanup);
	const original = scheduledTask();
	for (const [text, error, extra] of [
		[original.replace("* AUTO ", "* PROG "), /only an AUTO task/, {}],
		[original.replace("* AUTO ", "* HOLD "), /only an AUTO task/, {}],
		[original.replace("* AUTO ", "* LOOK "), /only an AUTO task/, {}],
		[original.replace(":ID: keep", ":ID: resume123"), /unique task ID/, {}],
		[original.replace(":RETRY: 2", ":JUNE_STOP_REQUEST: pending"), /stop is pending/, {}],
		[original.replace(":RETRY: 2", ":REVIEW_PARENT: a-parent"), /review contract/, {}],
		[original.replace("herdr:kit/", "herdr:cog/"), /remote session/, {}],
		[original, /unknown agent nobody/, { agents: ["nobody"] }],
		[original, /each agent once/, { agents: ["pax", "pax"] }],
	] as const) {
		await writeFile(f.project, text);
		const revision = await f.revision();
		assert.throws(() => f.run(["org-edit", "reassign-task", f.project, "id:resume123", JSON.stringify({ revision, request: "inst:bad", note: reassign.note, agents: reassign.agents, ...extra })]), error);
		assert.equal(await readFile(f.project, "utf8"), text);
	}
	await writeFile(f.project, original.replace(":HOST: kit", ":HOST: cog"));
	assert.throws(() => f.run(["org-edit", "reassign-task", f.project, "id:resume123", JSON.stringify({ revision: "a".repeat(64), request: "r", note: "n", agents: ["pi"] })]), /revision changed|dispatcher host/);
	await writeFile(f.project, original);
	const revision = await f.revision();
	const edit = fileURLToPath(new URL("../org/edit/org-edit", import.meta.url));
	const locked = new Dispatch(new Org(f.root), f.config, async (argv) => execFileSync("flock", ["-n", join(f.runtime, "org-dispatch.lock"), "bash", edit, ...argv.slice(1)], f.options));
	await assert.rejects(locked.reassign({ ...reassign, agents: ["pi"], revision }), /dispatcher or task edit busy/);
	const stateDir = join(f.dir, "state/org-dispatch");
	await mkdir(stateDir, { recursive: true });
	for (const status of ["starting", "running", "launch-uncertain", "stopping"]) {
		await writeFile(join(stateDir, "resume123.json"), JSON.stringify({ status }));
		await assert.rejects(f.move(), /active or uncertain dispatcher state|launch ownership is uncertain|stop is pending/);
	}
	await writeFile(join(stateDir, "resume123.json"), JSON.stringify({ status: "finished" }));
	await writeFile(join(f.bin, "hc"), `#!/bin/sh
case "$1" in
  ls) echo '{"terminals":[{"address":"t1","state":"live"}]}' ;;
  get) echo '{"address":"t1","state":"live","status":{"state":"working"},"labels":{"org.agent":"pi","org.session":"01a1176c-3aa6-7717-a4c6-eaa0aa0a0833"}}' ;;
  *) exit 66 ;;
esac
`, { mode: 0o755 });
	await assert.rejects(f.move(), /worker t1 is working/);
	assert.equal(await readFile(f.project, "utf8"), original);
	const claimed = original.replace("* AUTO ", "* PROG ");
	const race = new Dispatch(new Org(f.root), f.config, async (argv) => { await writeFile(f.project, claimed); return f.run(argv); });
	await assert.rejects(race.reassign({ ...reassign, agents: ["pi"], revision }), /only an AUTO task|revision changed/);
	assert.equal(await readFile(f.project, "utf8"), claimed);
});

test("real org-edit pauses AUTO in one save, preserves other edges and history, and replays without touching later work", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	for (const state of ["TODO", "LOOK", "HOLD", "AUTO"] as const) {
		await writeFile(f.project, removableTask(state));
		const rev = await f.revision();
		// Each fixture is a new request: the ledger remembers every key it applied.
		const key = `${removal.key}:${state}`;
		const result = await f.remove({ expected: state, key });
		assert.equal(result.state, state === "AUTO" ? "HOLD" : state);
		assert.deepEqual(result.depends, ["id:keep"]);
		const text = await readFile(f.project, "utf8");
		assert.match(text, /^SCHEDULED: <2026-11-10 Tue>$/m);
		assert.match(text, /^:ID: *resume123$/m);
		assert.match(text, /^:DEPENDS: *id:keep$/m);
		assert.ok(text.includes("Keep this scope. Wait for Drop before making art."), "prose is not silently rewritten");
		assert.ok(text.includes("- Jon [2026-11-07 Sat 22:00] Wait for Drop.\n- Agent [2026-11-07 Sat 22:01] Paused for Drop."));
		assert.ok(text.includes(removal.note), "correction is a new Dialog entry");
		assert.ok(text.endsWith(removableTask().split("* TODO Keep")[1]!.replace(/^/, "* TODO Keep")), "prerequisites stay byte-for-byte");
		// A replay of a successful edit must not pause a subsequently resumed task or rewrite its newer Dialog.
		const later = text.replace(/^\* (?:TODO|LOOK|HOLD) /, "* AUTO ").replace("** Dialog\n", "** Dialog\n- Jon: New instruction.\n");
		await writeFile(f.project, later);
		assert.equal((await f.remove({ expected: state, revision: rev, key })).written, false);
		assert.equal(await readFile(f.project, "utf8"), later);
	}
	await writeFile(f.project, removableTask("AUTO", "id:drop").replace("Keep this scope.", "Keep this scope. Café 🌲."));
	assert.deepEqual((await f.remove()).depends, []);
	assert.doesNotMatch(await readFile(f.project, "utf8"), /^:DEPENDS:/m);
});

test("real removal refuses stale or unsafe tasks and repairs only explicitly selected dangling edges", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	for (const [text, error] of [
		[removableTask("PROG"), /expected AUTO, found PROG/],
		[removableTask("DONE"), /expected AUTO, found DONE/],
		[removableTask().replace(":HOST: kit", ":HOST: cog"), /dispatcher host/],
		[removableTask(), /edge id:absent is absent/],
		[removableTask("AUTO", "id:drop id:missing"), /Missing dependency ID missing/],
		[removableTask().replace(":ID: keep", ":ID: resume123"), /duplicate task ID/],
		[removableTask() + "* TODO Duplicate\n:PROPERTIES:\n:ID: keep\n:END:\n", /Duplicate dependency ID keep/],
		[removableTask().replace(":ID: keep\n", ":ID: keep\n:DEPENDS: id:resume123\n"), /Dependency cycle/],
	] as const) {
		await writeFile(f.project, text);
		await assert.rejects(f.remove({ remove: /absent/.test(error.source) ? ["id:absent"] : ["id:drop"] }), error);
		assert.equal(await readFile(f.project, "utf8"), text);
	}
	await writeFile(f.project, removableTask("AUTO", "id:missing id:keep"));
	assert.deepEqual((await f.remove({ remove: ["id:missing"], key: "inst:missing" })).depends, ["id:keep"]);
	await writeFile(f.project, removableTask());
	await assert.rejects(f.remove({ heading: "id:gone" }), /heading/);
	assert.equal(await readFile(f.project, "utf8"), removableTask());
	const revision = await f.revision();
	const edited = removableTask().replace(":DEPENDS: id:drop id:keep", ":DEPENDS: id:drop id:keep id:new");
	const race = new Dispatch(new Org(f.root), f.config, async (argv) => { await writeFile(f.project, edited); return f.run(argv); });
	await assert.rejects(race.removeDependencies({ ...removal, revision }, idleHerdr), /revision changed/);
	assert.equal(await readFile(f.project, "utf8"), edited, "a concurrent edge edit is not overwritten");
});

test("real removal serializes against dispatch, refuses active state and agents, and detects writes during save", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	await writeFile(f.project, removableTask().replace("** Dialog", "- [[herdr:kit/pi:01a1176c-3aa6-7717-a4c6-eaa0aa0a0088@w9:p2][newer idle run]]\n\n** Dialog"));
	const before = await readFile(f.project, "utf8");
	const locked = new Dispatch(new Org(f.root), f.config, async (argv) => execFileSync("flock", ["-n", join(f.runtime, "org-dispatch.lock"), "bash", fileURLToPath(new URL("../org/edit/org-edit", import.meta.url)), ...argv.slice(1)], f.options));
	await assert.rejects(locked.removeDependencies({ ...removal, revision: await f.revision() }, idleHerdr), /dispatcher or task edit busy/);
	assert.equal(await readFile(f.project, "utf8"), before);
	const stateDir = join(f.dir, "state/org-dispatch");
	await mkdir(stateDir, { recursive: true });
	for (const status of ["starting", "running"]) {
		await writeFile(join(stateDir, "resume123.json"), JSON.stringify({ status }));
		await assert.rejects(f.remove(), /active dispatcher run/);
		assert.equal(await readFile(f.project, "utf8"), before);
	}
	await writeFile(join(stateDir, "resume123.json"), JSON.stringify({ status: "finished" }));
	// One live terminal carries the task's session and reports working.
	await writeFile(join(f.bin, "hc"), `#!/bin/sh
case "$1 $*" in
  "ls "*org.session=01a1176c-3aa6-7717-a4c6-eaa0aa0a0833*) echo '{"terminals":[{"address":"t1","state":"live","status":"working"}]}';;
  "ls "*) echo '{"terminals":[]}';;
  "get "*) echo '{"address":"t1","state":"live","status":{"state":"working"},"labels":{"org.agent":"pi","org.session":"01a1176c-3aa6-7717-a4c6-eaa0aa0a0833"}}';;
  *) exit 66;;
esac
`, { mode: 0o755 });
	await assert.rejects(f.remove(), /active agent/);
	assert.equal(await readFile(f.project, "utf8"), before);
	const history = before.replace(/:SESSIONS:\n(- [^\n]*)\n:END:\n([^]*?)\n\n\*\* Dialog/, "$2\n\n** Previous runs\n$1\n\n** Dialog");
	assert.notEqual(history, before);
	await writeFile(f.project, history);
	await assert.rejects(f.remove(), /active agent/, "a live historical session is still a worker, even outside :SESSIONS:");
	assert.equal(await readFile(f.project, "utf8"), history);
	await writeFile(f.project, before);
	await writeFile(join(f.bin, "hc"), '#!/bin/sh\nprintf \'%s\\n\' \'{"terminals":[]}\'\n', { mode: 0o755 });
	// Agenda discovery runs in a separate Emacs after the revision check. Simulate an external autosave there.
	await writeFile(f.init, `(require 'org)\n(setq org-agenda-files (list ${JSON.stringify(f.project)}))\n(write-region "\\n* TODO Concurrent autosave\\n" nil ${JSON.stringify(f.project)} t 'silent)\n`);
	await assert.rejects(f.remove(), /changed on disk/);
	assert.equal(await readFile(f.project, "utf8"), `${before}\n* TODO Concurrent autosave\n`);
});

test("real stop parks first, interrupts only its own worker, blocks late todo writes, and reassigns", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	await writeFile(f.project, removableTask("PROG").replace(":AGENT: pi", ":AGENT: claude").replace("herdr:kit/pi:", "herdr:kit/claude:"));
	const stateDir = join(f.dir, "state/org-dispatch");
	await mkdir(stateDir, { recursive: true });
	const stateFile = join(stateDir, "resume123.json");
	await writeFile(stateFile, JSON.stringify({ id: "resume123", file: f.project, heading: "Existing thread", dir: f.dir, status: "running", agent: "claude", host: "kit", terminal: "t1", run: "run-1", session: "01a1176c-3aa6-7717-a4c6-eaa0aa0a0833" }));
	const statusFile = join(f.dir, "status");
	const callsFile = join(f.dir, "calls");
	await writeFile(statusFile, "working\n");
	// The worker t1 carries the run's labels. Interrupting it checks that the task was parked first.
	await writeFile(join(f.bin, "hc"), `#!/bin/sh
set -eu
read -r status < ${JSON.stringify(statusFile)}
case "$1 $*" in
  "ls "*org.session=01a1176c-3aa6-7717-a4c6-eaa0aa0a0833*) printf '{"terminals":[{"address":"t1","state":"live","status":"%s"}]}\\n' "$status";;
  "get "*) printf '{"address":"t1","state":"live","status":{"state":"%s"},"labels":{"org.task":"resume123","org.run":"run-1","org.agent":"claude","org.session":"01a1176c-3aa6-7717-a4c6-eaa0aa0a0833"}}\\n' "$status";;
  "interrupt "*)
    grep -q '^\\* HOLD ' ${JSON.stringify(f.project)}
    grep -q '"status":"stopping"' ${JSON.stringify(stateFile)}
    printf '%s\\n' "$*" >> ${JSON.stringify(callsFile)}
    printf 'idle\\n' > ${JSON.stringify(statusFile)}
    printf '{"outcome":"stopped"}\\n';;
  *) exit 66;;
esac
`, { mode: 0o755 });
	const revision = await f.revision();
	const locked = new Dispatch(new Org(f.root), f.config, async (argv) => execFileSync("flock", ["-n", join(f.runtime, "org-dispatch.lock"), "bash", fileURLToPath(new URL("../org/edit/org-edit", import.meta.url)), ...argv.slice(1)], f.options));
	await assert.rejects(locked.stop({ ...stopping, revision }), /dispatcher or task edit busy/);
	await assert.rejects(f.dispatch.stop({ ...stopping, revision: "0".repeat(64) }), /revision changed/);
	const result = await f.dispatch.stop({ ...stopping, revision });
	assert.deepEqual([result.state, result.stopped, result.replay], ["HOLD", true, false]);
	assert.equal((await readFile(callsFile, "utf8")).trim(), "interrupt --json t1", "one stop key, to exactly the run's terminal");
	const parked = await readFile(f.project, "utf8");
	assert.match(parked, /^\* HOLD Existing thread$/m);
	assert.match(parked, /^:JUNE_STOPPED:/m);
	assert.match(parked, /Worker t1 stopped its turn at the interrupt\./);
	assert.match(parked, /^:AGENT: *claude$/m);
	assert.match(parked, /^:DEPENDS: *id:drop id:keep$/m);
	assert.ok(parked.includes("Keep this scope. Wait for Drop before making art."));
	assert.ok(parked.includes("- Jon [2026-11-07 Sat 22:00] Wait for Drop.\n- Agent [2026-11-07 Sat 22:01] Paused for Drop."));
	assert.equal(JSON.parse(await readFile(stateFile, "utf8")).status, "stopped");
	for (const state of ["LOOK", "HOLD", "DONE", "TODO", "PROG", "AUTO"]) {
		assert.throws(() => execFileSync("bash", [fileURLToPath(new URL("../org/edit/org-edit", import.meta.url)), "todo", f.project, stopping.heading, state], {
			...f.options, env: { ...f.options.env, HC_TERMINAL_ID: "t1", CLAUDECODE: "1" },
		}), /task stop is pending or completed/);
		assert.equal(await readFile(f.project, "utf8"), parked, "late writes from the stopped worker leave the task untouched");
	}
	assert.equal((await f.dispatch.stop({ ...stopping, revision })).replay, true);
	assert.equal((await readFile(callsFile, "utf8")).trim().split("\n").length, 1, "a replay sends nothing");
	const resumed = await f.dispatch.resume({ file: request.file, heading: stopping.heading, expected: "HOLD", note: "Jon asked to use pi.", agent: "pi", host: "kit", key: "inst:resume2" }, idleHerdr);
	assert.equal(resumed.written, true);
	const later = await readFile(f.project, "utf8");
	assert.match(later, /^\* AUTO Existing thread$/m);
	assert.match(later, /^:AGENT: *pi$/m);
	assert.equal((await f.dispatch.stop({ ...stopping, revision })).state, "AUTO", "old stop replay never parks a new run");
	assert.equal(await readFile(f.project, "utf8"), later);
});

test("a queued task runs on its clanker's host when none of its candidates works on the host asked for", () => {
	const card = (slug: string, host: string) => ({ name: slug, slug, host, harness: "claude" as const, instructions: "", problems: [] });
	const roster = [card("tally", "bot"), card("pax", "kit"), card("cid", "cog")];
	const hosts = ["kit", "cog", "bot"];
	assert.equal(hostFor("kit", ["tally"], roster, hosts), "bot", "the owner works on bot");
	assert.equal(hostFor("kit", ["tally", "pax"], roster, hosts), "kit", "pax can take it on kit");
	assert.equal(hostFor("kit", ["tally", "pi"], roster, hosts), "kit", "a plain harness runs anywhere");
	assert.equal(hostFor("kit", ["cid", "tally"], roster, hosts), "cog", "the first clanker's host");
	assert.equal(hostFor("kit", [], roster, hosts), "kit");
	assert.equal(hostFor("kit", ["tally"], roster, ["kit", "cog"]), "kit", "never a host June may not queue for");
});

test("strangersIn finds clankers a note hands the work to, unless it also names the task's own", () => {
	const roster = [{ name: "Pax", slug: "pax", problems: [] }, { name: "Biggs", slug: "biggs", problems: [] }, { name: "Null", slug: "null", problems: [] }] as never;
	assert.deepEqual(strangersIn("Alex asked Biggs to take over the remaining work.", roster, ["pax"]), ["Biggs"]);
	assert.deepEqual(strangersIn("Alex asked Pax to fix Null's findings.", roster, ["pax"]), [], "naming its own agent too is a plain resume");
	assert.deepEqual(strangersIn("Fix the null pointer; Paxton approved.", roster, ["pax"]), [], "case and word boundaries count");
	assert.deepEqual(strangersIn("Biggs and Null both.", roster, ["claude"]), ["Biggs", "Null"]);
});

test("resume refuses a note that hands the task to another clanker without passing agent", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const soulFile = join(f.root, "june-data", "SOUL.org");
	for (const name of ["Pax", "Biggs"]) {
		await mkdir(join(f.root, "june-data", "clankers", name.toLowerCase()), { recursive: true });
		await writeFile(join(f.root, "june-data", "clankers", name.toLowerCase(), "CARD.org"), `* ${name}\n:PROPERTIES:\n:HOST: kit\n:HARNESS: claude\n:END:\n`);
	}
	const dispatch = new Dispatch(new Org(f.root), { ...f.config, soulFile }, async (argv) => {
		f.runs.push([...argv]);
		return JSON.stringify({ id: "resume123", title: "Existing thread", host: "kit", written: true });
	});
	await writeFile(f.project, PROJECT.replace("* PROG Existing thread", "* LOOK Existing thread\n:PROPERTIES:\n:AGENT: pax\n:END:"));
	const herdr = new Herdr(f.config.herdr, async () => "{}");
	const resume = { file: request.file, heading: "Existing thread", expected: "LOOK" as const, host: "kit" };
	const before = f.runs.length;
	await assert.rejects(dispatch.resume({ ...resume, note: "Alex asked Biggs to take over the remaining work.", key: "inst:40" }, herdr),
		/names Biggs, but the task runs as pax.*pass agent/);
	assert.equal(f.runs.length, before, "nothing was written");
	await dispatch.resume({ ...resume, agent: "biggs", note: "Alex asked Biggs to take over the remaining work.", key: "inst:41" }, herdr);
	assert.deepEqual(f.runs.at(-1)!.slice(-4), ["--agent", "biggs", "--note", "Alex asked Biggs to take over the remaining work."]);
	await dispatch.resume({ ...resume, note: "Alex asked Pax to finish after Biggs's review.", key: "inst:42" }, herdr);
	assert.ok(!f.runs.at(-1)!.includes("--agent"), "a note naming the task's own clanker resumes it as before");
});

test("withdraw sends org-edit withdraw-question with the revision, request key and note", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const revision = "a".repeat(64);
	const result = await f.dispatch.withdraw({ file: request.file, heading: "id:resume123", revision, note: " Alex had Biggs finish it in other tasks. ", key: "inst:50" });
	assert.equal(result.written, true);
	assert.deepEqual(f.runs.at(-1), ["org-edit", "withdraw-question", f.project, "id:resume123", JSON.stringify({ revision, request: "inst:50", note: "Alex had Biggs finish it in other tasks." })]);
	await assert.rejects(f.dispatch.withdraw({ file: request.file, heading: "Existing thread", revision, note: "x", key: "inst:51" }), /id:UUID/);
	await assert.rejects(f.dispatch.withdraw({ file: request.file, heading: "id:resume123", revision, note: "two\nlines", key: "inst:52" }), /one non-empty line/);
});
