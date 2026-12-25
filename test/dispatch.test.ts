import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { Dispatch, taskBody } from "../src/tools/dispatch.ts";
import { Herdr } from "../src/tools/herdr.ts";
import { Org } from "../src/tools/org.ts";
import { orgFixture } from "./helpers.ts";
import { PROJECT, fixture, request, body, hasDispatcher, planTask, removableTask, removal, idleHerdr, stopping } from "./dispatch-fixture.ts";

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
		/Repositories:\n- portal: \[\[file:~\/src\/studio\/portal\/\]\[local\]\]\n\n\* AUTO Investigate the flaky login test\n:PROPERTIES:\n:ID: [0-9a-f-]{36}\n:AGENT: pi\n:HOST: kit\n:JUNE_REQUEST: inst:7\n:END:\nJune queued this because Alex asked for it.\n\n\*\* Scope\nFind why login fails one run in ten.\n\n\* WORK Existing thread\n/,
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
	assert.equal(await readFile(f.project, "utf8"), PROJECT.replace("* WORK", (
		`* AUTO ${request.title}\nSCHEDULED: <2036-01-01 Tue 06:00>\n:PROPERTIES:\n:ID: ${queued.id}\n:AGENT: claude\n` +
		":HOST: kit\n:JUNE_REQUEST: inst:7\n:SHARE_DIR: yes\n:REVIEW: agent\n:END:\nBody.\n\n* WORK"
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
	await writeFile(f.project, PROJECT.replace("* WORK Existing thread", "* HOLD Existing thread"));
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
	for (const state of ["WORK", "HOLD", "TODO"]) {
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
	assert.match(done, /\* WORK Existing thread\nBody\./);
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
	await writeFile(f.project, written.replace("* WORK Existing", "* AUTO Due already\nSCHEDULED: <2000-01-01 Sat 06:00>\n:PROPERTIES:\n:JUNE_REQUEST: inst:31\n:SHARE_DIR: yes\n:END:\n\n* WORK Existing"));
	const held = execFileSync("org-dispatch", ["scan"], options);
	assert.doesNotMatch(held, /^Wait for the future\t/m, "a future SCHEDULED holds June's task");
	assert.match(held, /^Due already\t.*\tnew$/m, "once its time has passed, June's task launches without settling");
});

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
	for (const invalid of [{ remove: [] }, { remove: ["drop"] }, { heading: "Existing thread" }, { expected: "WORK" }, { note: "" }, { note: "a\nb" }])
		await assert.rejects(f.dispatch.removeDependencies({ ...removal, revision, ...invalid } as Parameters<Dispatch["removeDependencies"]>[0], idleHerdr));
	await assert.rejects(f.dispatch.removeDependencies({ ...removal, file: "feeds/asana.org", revision }, idleHerdr), /does not write feeds\/asana/);
	assert.equal(f.runs.length, 0);
});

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
