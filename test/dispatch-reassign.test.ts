import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { Dispatch } from "../src/tools/dispatch.ts";
import { Org } from "../src/tools/org.ts";
import { fixture, request, removableTask, idleHerdr, hasEmacs, scheduledTask, reassign, reassignFixture } from "./dispatch-fixture.ts";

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
	const progressed = changed.replace("* AUTO ", "* WORK ");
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
		[original.replace("* AUTO ", "* WORK "), /only an AUTO task/, {}],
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
	const claimed = original.replace("* AUTO ", "* WORK ");
	const race = new Dispatch(new Org(f.root), f.config, async (argv) => { await writeFile(f.project, claimed); return f.run(argv); });
	await assert.rejects(race.reassign({ ...reassign, agents: ["pi"], revision }), /only an AUTO task|revision changed/);
	assert.equal(await readFile(f.project, "utf8"), claimed);
});
