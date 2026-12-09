import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { exportArgv, loadAgenda, type Task } from "../src/board.ts";
import { TaskEdits } from "../src/board-edit.ts";
import { OrgEditError, OrgWorker, OrgWorkerDown } from "../src/org-worker.ts";
import { TaskCommands } from "../src/task-commands.ts";
import { createLogger } from "../src/runtime.ts";
import { runProcess } from "../src/tools/herdr.ts";
import { tempDir, testConfig } from "./helpers.ts";

let hasEmacs = false;
try { execFileSync("emacs", ["--version"], { stdio: "ignore" }); hasEmacs = true; } catch { /* These tests need Emacs. */ }

/** A fixture Org tree with its own HOME, lock and dispatcher state, never the live ones. */
async function fixture(overrides: NodeJS.ProcessEnv = {}) {
	const tmp = await tempDir();
	const root = join(tmp.dir, "org");
	await mkdir(join(root, "work", "demo"), { recursive: true });
	await mkdir(join(tmp.dir, "run"));
	const file = join(root, "work", "demo", "demo.org");
	await writeFile(file, "#+TITLE: Demo\n\n* TODO Plan the party\nSCHEDULED: <2026-11-21 Sat 09:00>\n:PROPERTIES:\n:ID: 7d2e8f90-1111-4222-8333-444455556666\n:END:\n\n* TODO Davy’s cake\n");
	const list = join(tmp.dir, "agenda-files");
	await writeFile(list, `${file}\n`);
	const env: NodeJS.ProcessEnv = { HOME: tmp.dir, XDG_RUNTIME_DIR: join(tmp.dir, "run"), XDG_STATE_HOME: join(tmp.dir, "state"), ORG_DISPATCH_ROOT: join(root, "work"), ORG_DISPATCH_EMACS_INIT: join(tmp.dir, "none"), JUNE_CONFIG_DIR: join(tmp.dir, "june"), HC_TERMINAL_ID: "", CLAUDECODE: "", PI_SESSION_ID: "", ...overrides };
	const clean = Object.fromEntries(Object.entries({ ...process.env, ...env }).filter(([k, v]) => v !== "" || !["HC_TERMINAL_ID", "CLAUDECODE", "PI_SESSION_ID"].includes(k))) as NodeJS.ProcessEnv;
	for (const k of ["HC_TERMINAL_ID", "CLAUDECODE", "PI_SESSION_ID"]) delete clean[k];
	const worker = new OrgWorker({ log: createLogger({ sink: () => {} }), env: clean, timeoutMs: 20_000 });
	const run = (argv: readonly string[], ms: number) => runProcess(["env", "-u", "HC_TERMINAL_ID", "-u", "CLAUDECODE", "-u", "PI_SESSION_ID", ...Object.entries(env).filter(([, v]) => v !== "").map(([k, v]) => `${k}=${v}`), ...argv], ms);
	return { tmp, root, file, list, worker, run, clean, cleanup: async () => { worker.stop(); await tmp.cleanup(); } };
}

test("the long-running Emacs reads the agenda as the one-off export does, and sees files changed behind its back", { skip: !hasEmacs }, async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const once = JSON.parse((await f.run(exportArgv(f.list), 60_000)).trimEnd().split("\n").pop()!);
	const warm = JSON.parse((await f.worker.agenda(f.list, 14)).trimEnd().split("\n").pop()!);
	assert.deepEqual(warm.days, once.days);
	assert.deepEqual(Object.keys(warm.tasks).sort(), Object.keys(once.tasks).sort());
	// Another writer changes the file; the next read has it, and Emacs never stops to ask.
	await writeFile(f.file, (await readFile(f.file, "utf8")).replace("* TODO Plan the party", "* PROG Plan the party"));
	const after = await loadAgenda(f.list, f.root, f.run, undefined, Date.now(), f.worker);
	assert.equal(after.tasks["id:7d2e8f90-1111-4222-8333-444455556666"]?.state, "PROG");
	assert.ok(Object.values(after.tasks).some((task) => task.title === "Davy’s cake"), "UTF-8 survives the round trip");
});

test("one Org worker follows changes to fleet hosts and explicit dispatch defaults", { skip: !hasEmacs }, async (t) => {
	const f = await fixture({ ORG_DISPATCH_HOST: "kit", ORG_DISPATCH_HOSTS: "", ORG_DISPATCH_SETTLE: "0" });
	t.after(f.cleanup);
	const dir = f.clean.JUNE_CONFIG_DIR!;
	await mkdir(dir);
	const writeConfig = async (hosts: string[], host?: string) => {
		const next = join(dir, "next.json");
		await writeFile(next, JSON.stringify({
			topology: { hosts: Object.fromEntries(hosts.map((name) => [name, {}])) },
			dispatch: host ? { host } : {},
		}));
		await rename(next, join(dir, "config.json"));
	};
	const shared = ":PROPERTIES:\n:SHARE_DIR: yes\n";
	const text = `* AUTO Untagged\n${shared}:END:\n* AUTO New tag :ridge:\n${shared}:END:\n` +
		`* AUTO Conflict :kit:ridge:\n${shared}:END:\n* AUTO Drawer :ridge:\n${shared}:HOST: kit\n:END:\n` +
		`* AUTO New drawer :kit:\n${shared}:HOST: ridge\n:END:\n`;
	await writeFile(f.file, text);
	const routes = (out: string) => {
		const { tasks } = JSON.parse(out.trimEnd().split("\n").pop()!) as {
			tasks: Record<string, Pick<Task, "title" | "host" | "problem">>;
		};
		return Object.fromEntries(Object.values(tasks).map(({ title, host, problem }) => [title, { host, problem }]));
	};
	const dispatcher = join(import.meta.dirname, "../org/dispatch/org-dispatch");
	let pid: number | undefined;
	for (const [hosts, explicit, owner] of [
		[[], undefined, "kit"],
		[["ridge"], undefined, null],
		[["ridge"], "kit", "kit"],
		[["ridge"], "ridge", "ridge"],
		[["ridge"], undefined, null],
		[["ridge", "kit"], undefined, "kit"],
		[[], undefined, "kit"],
	] as const) {
		await writeConfig([...hosts], explicit);
		const warm = routes(await f.worker.agenda(f.list, 14));
		pid ??= f.worker.pid;
		assert.ok(pid);
		assert.equal(f.worker.pid, pid);
		const opts = { env: f.clean, encoding: "utf8" as const };
		const [command, ...args] = exportArgv(f.list);
		assert.deepEqual(warm, routes(execFileSync(command!, args, opts)));
		assert.equal(warm.Untagged!.host, owner);
		if (owner === null) assert.match(warm.Untagged!.problem!, /Set dispatch\.host/);
		else assert.equal(warm.Untagged!.problem, null);
		const knowsRidge = hosts.length > 0;
		assert.equal(warm["New tag"]!.host, knowsRidge ? "ridge" : owner);
		assert.equal(warm["New drawer"]!.host, knowsRidge ? "ridge" : null);
		assert.equal(warm.Conflict!.host, knowsRidge ? null : "kit");
		if (knowsRidge) assert.match(warm.Conflict!.problem!, /tagged for/);
		else assert.match(warm["New drawer"]!.problem!, /HOST ridge is not one of/);
		assert.equal(warm.Drawer!.host, "kit");
		const scan = execFileSync("bash", [dispatcher, "scan"], opts);
		assert.deepEqual(scan.split("\n").filter((line) => line.includes("\t")).map((line) => line.split("\t")[0]).sort(),
			Object.entries(warm).filter(([, route]) => route.host === "kit" && !route.problem).map(([title]) => title).sort());
		if (owner === null) assert.match(scan, /skipped Untagged: .*Set dispatch\.host/);
	}
	await writeFile(join(dir, "config.json"), '{"topology":{"hosts":false}}');
	await assert.rejects(f.worker.agenda(f.list, 14), (e: Error) => e instanceof OrgEditError && /topology\.hosts must map/.test(e.message));
	await writeConfig(["ridge"], "ridge");
	assert.equal(routes(await f.worker.agenda(f.list, 14)).Untagged!.host, "ridge");
	assert.equal(f.worker.pid, pid);
	assert.equal(await readFile(f.file, "utf8"), text);
});

test("the long-running Emacs edits under the dispatcher's lock, waits for it, and says when it was held too long", { skip: !hasEmacs }, async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	assert.match(await f.worker.edit(["todo", f.file, "Davy’s cake", "PROG", "--expect", "TODO"], 5), /^\* PROG Davy’s cake/);
	await assert.rejects(f.worker.edit(["todo", f.file, "Davy’s cake", "DONE", "--expect", "TODO"], 5), (e: Error) => e instanceof OrgEditError && /expected TODO, found PROG/.test(e.message));
	assert.match(await f.worker.edit(["date", "mon 9am"], 5), /^<\d{4}-\d{2}-\d{2} Mon 09:00>/);
	// The dispatcher holds the lock for a moment: the edit waits its turn.
	const lock = join(f.tmp.dir, "run", "org-dispatch.lock");
	const holder = spawn("flock", [lock, "sleep", "1.5"]);
	await new Promise((r) => setTimeout(r, 200));
	const started = Date.now();
	assert.match(await f.worker.edit(["todo", f.file, "Davy’s cake", "TODO", "--expect", "PROG"], 10), /^\* TODO Davy’s cake/);
	assert.ok(Date.now() - started > 900, "it waited for the lock");
	if (holder.exitCode === null) await new Promise((r) => holder.on("exit", r));
	// Held past the wait: refused as busy, with the wrapper's exit code.
	const long = spawn("flock", [lock, "sleep", "3"]);
	await new Promise((r) => setTimeout(r, 200));
	await assert.rejects(f.worker.edit(["todo", f.file, "Davy’s cake", "PROG"], 1), (e: Error) => e instanceof OrgEditError && e.exitCode === 75);
	long.kill();
	assert.match(await readFile(f.file, "utf8"), /^\* TODO Davy’s cake$/m);
});

test("a dead worker is replaced on the next request, and board edits fall back to the one-off command when it cannot start", { skip: !hasEmacs }, async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	assert.match(await f.worker.edit(["date", "fri"], 5), /Fri>/);
	// Kill it under a request: that one fails as down, the next starts a new Emacs.
	const slow = f.worker.agenda(f.list, 14);
	process.kill(f.worker.pid!);
	await slow.then(() => {}, (e: Error) => assert.ok(e instanceof OrgWorkerDown, e.message));
	assert.match(await f.worker.edit(["date", "fri"], 5), /Fri>/);
	// No Emacs at all: TaskEdits still edits, through the wrapper.
	const broken = new OrgWorker({ log: createLogger({ sink: () => {} }), env: f.clean, argv: ["/nonexistent/emacs"] });
	t.after(() => broken.stop());
	const config = testConfig(f.tmp.dir, { org: { root: f.root, agendaFiles: f.list, people: join(f.root, "people.org") } });
	const edits = new TaskEdits(config, f.run, broken);
	// An ASCII title: the one-off command reads its arguments in the locale, and the Nix sandbox has no UTF-8 one.
	const party: Task = { key: "id:7d2e8f90-1111-4222-8333-444455556666", id: "7d2e8f90-1111-4222-8333-444455556666", file: "work/demo/demo.org", line: 3, level: 1, title: "Plan the party", state: "TODO", tags: [], path: [], project: "Demo", sessions: [] };
	await edits.apply(party, { action: "state", state: "HOLD" }, "r1");
	assert.match(await readFile(f.file, "utf8"), /^\* HOLD Plan the party$/m);
});

test("the worker and CLI share the authoring lock and replay receipts", { skip: !hasEmacs }, async (t) => {
	const f = await fixture({ ORG_DISPATCH_HOSTS: "kit cog" });
	t.after(f.cleanup);
	const config = f.clean.JUNE_CONFIG_DIR!;
	await mkdir(config);
	const init = f.clean.ORG_DISPATCH_EMACS_INIT!;
	await writeFile(init, `(require 'org)\n(setq org-agenda-files (directory-files-recursively ${JSON.stringify(f.root)} "\\\\.org\\\\'"))\n`);
	await writeFile(join(config, "config.json"), JSON.stringify({ org: { root: f.root, agendaFiles: f.list } }));
	const edit = join(import.meta.dirname, "../org/edit/org-edit");
	const dispatch = join(import.meta.dirname, "../org/dispatch/org-dispatch");
	const runEdit = (args: readonly string[], ms: number) => f.run(["bash", edit, ...args.slice(1)], ms);
	const warm = new TaskCommands(runEdit, f.worker);
	const cli = new TaskCommands(runEdit);

	const queue = ["queue-task", f.file, JSON.stringify({ request: "fixture:1", host: "cog", title: "Warm queue" })];
	const task = ["add-task", f.file, JSON.stringify({ request: "fixture:1", title: "Warm TODO", scheduled: "2026-10-01", deadline: "2026-10-02" })];
	const heading = ["add-heading", f.file, JSON.stringify({ request: "fixture:1", title: "Warm heading" })];
	const note = ["add-note", f.file, JSON.stringify({ request: "fixture:1", heading: "Warm heading", text: "First note." })];
	const project = ["create-project", JSON.stringify({ domain: "demo", project: "from-worker", title: "Project" })];
	const spec = join(f.tmp.dir, "plan.json");
	await writeFile(spec, JSON.stringify({ key: "fixture-plan", title: "Fixture plan", file: f.file, tasks: [
		{ key: "a", file: f.file, host: "kit", title: "Planned action", body: "Work." },
	] }));

	const lock = join(f.tmp.dir, "run", "org-dispatch.lock");
	const holder = spawn("flock", ["--close", lock, "sh", "-c", "echo locked; exec cat >/dev/null"], { stdio: ["pipe", "pipe", "ignore"] });
	t.after(() => holder.stdin.end());
	await once(holder.stdout, "data");
	try {
		const before = await readFile(f.file, "utf8");
		for (const args of [queue, task, heading, note, project, ["plan", spec]])
			await assert.rejects(warm.author(...args), (error: Error) => error instanceof OrgEditError && error.exitCode === 75);
		await assert.rejects(f.run(["bash", dispatch, "plan", spec], 10_000), { exitCode: 75 });
		assert.equal(await readFile(f.file, "utf8"), before);
	} finally {
		holder.stdin.end();
		await once(holder, "exit");
	}

	assert.equal((await warm.author<{ written: boolean }>(...queue)).written, true);
	assert.equal((await warm.author<{ written: boolean }>(...task)).written, true);
	assert.equal((await warm.author<{ written: boolean }>(...heading)).written, true);
	assert.equal((await warm.author<{ written: boolean }>(...note)).written, true);
	assert.equal((await warm.author<{ created: boolean }>(...project)).created, true);
	const planned = await warm.author("plan", spec);
	const settled = await readFile(f.file, "utf8");
	assert.match(settled, /^:HOST: cog$/m);
	assert.match(settled, /^DEADLINE: <2026-10-02 Fri> SCHEDULED: <2026-10-01 Thu>$/m);
	assert.deepEqual(JSON.parse((await f.run(["bash", dispatch, "plan", spec], 10_000)).trim().split("\n").at(-1)!), planned);
	// User changes after a lost reply. Replays find the write even when title, dates and text changed.
	const edited = settled.replace("Warm TODO", "Renamed TODO").replace("2026-10-02 Fri", "2026-10-03 Sat").replace("First note.", "Edited note.");
	await writeFile(f.file, edited);
	for (const args of [queue, task, heading, note])
		assert.equal((await cli.author<{ written: boolean }>(...args)).written, false);
	assert.equal((await cli.author<{ created: boolean }>(...project)).created, false);
	assert.equal(await readFile(f.file, "utf8"), edited);
});

test("queue and capture receipts refuse a different request in resident and batch Emacs", { skip: !hasEmacs }, async (t) => {
	const f = await fixture({ ORG_DISPATCH_HOSTS: "kit cog", ORG_DISPATCH_JUNE: "/nonexistent" });
	t.after(f.cleanup);
	await mkdir(f.clean.JUNE_CONFIG_DIR!);
	await writeFile(join(f.clean.JUNE_CONFIG_DIR!, "config.json"), JSON.stringify({ org: { root: f.root, agendaFiles: f.list } }));
	const edit = join(import.meta.dirname, "../org/edit/org-edit");
	const cli = (...args: string[]) => f.run(["bash", edit, ...args], 60_000);
	const warm = (...args: string[]) => f.worker.edit(args, 5);
	const legacyId = "066b73ce-76f5-49ec-9977-248441f9456d";
	const legacyTitles = [
		["legacy:priority", "1b52f74a-389d-4ae3-aaac-4f801181e3d2", "[#A] Check priority", ["Check priority", "[#B] Check priority"]],
		["legacy:spaces", "c710f760-27cd-41ac-8d5f-79d3c4b3f195", "[#A]  Check spacing", ["[#A] Check spacing"]],
		["legacy:tab", "c1f96196-cb11-4a6e-88bf-c21ce0061dc7", "[#A]\tCheck tab", ["[#A] Check tab"]],
		["legacy:comment", "a50e9857-6cf1-4798-9465-fcb93c1d30e9", "COMMENT Check marker", ["Check marker"]],
		["legacy:priority-comment", "a5515122-86fe-44c8-9047-146bbee84917", "[#A] COMMENT Check marker", ["[#A] Check marker"]],
		["legacy:taglike-title", "0a5337ce-e87f-4888-b570-478c85292a54", ":cue:", ["cue"]],
	] as const;
	const original = (await readFile(f.file, "utf8")) + `
* AUTO Legacy queue
SCHEDULED: <2000-01-01 Sat 06:00>
:PROPERTIES:
:ID: ${legacyId}
:AGENT: pi
:HOST: kit
:JUNE_REQUEST: legacy
:END:
Original legacy body.

` + legacyTitles.map(([key, id, title]) => `* AUTO ${title}
:PROPERTIES:
:ID: ${id}
:AGENT: pi
:HOST: kit
:JUNE_REQUEST: ${key}
:END:
Original queue body.
`).join("\n");
	await writeFile(f.file, original);
	for (const run of [warm, cli]) {
		for (const [request, id, title, altered] of legacyTitles) {
			// Without a fingerprint, neither the exact retry nor a changed one can be verified.
			const spec = { request, title, host: "kit", body: "Original queue body." };
			for (const changed of [title, ...altered]) {
				await assert.rejects(run("queue-task", f.file, JSON.stringify({ ...spec, title: changed })), new RegExp(`cannot verify request key: task ${id} `));
				assert.equal(await readFile(f.file, "utf8"), original);
			}
		}
	}
	const legacySpec = { request: "legacy", title: "Legacy queue", host: "kit", body: "Original legacy body.", scheduled: "2000-01-01 06:00" };
	await assert.rejects(warm("queue-task", f.file, JSON.stringify(legacySpec)), /cannot verify request key/);
	await assert.rejects(cli("queue-task", f.file, JSON.stringify({ ...legacySpec, body: "Different body." })), /cannot verify request key/);
	assert.equal(await readFile(f.file, "utf8"), original);
	await cli("todo", f.file, `id:${legacyId}`, "HOLD", "--expect", "AUTO");
	await cli("todo", f.file, `id:${legacyId}`, "AUTO", "--expect", "HOLD", "--request", "resume-key", "--host", "kit", "--who", "Alex", "--note", "Resume this fixture.");
	const resumed = await readFile(f.file, "utf8");
	await assert.rejects(warm("queue-task", f.file, JSON.stringify({ ...legacySpec, request: "resume-key" })), /request key.*different|cannot verify/i);
	assert.equal(await readFile(f.file, "utf8"), resumed);

	const cases = [
		["queue-task", { request: "same", title: "Queued work", host: "kit", body: "Queue body." }, { title: "Different task", host: "cog", body: "Wrong body." }],
		["add-task", { request: "same", under: "Plan the party", title: "Captured TODO", deadline: "2026-10-02" }, { deadline: "2026-10-03" }],
		["add-heading", { request: "same", title: "Capture heading", body: "Original body." }, { under: "Davy’s cake" }],
		["add-note", { request: "same", heading: "Plan the party", text: "First note." }, { heading: "Davy’s cake", text: "Other note." }],
	] as const;
	for (const [command, spec, change] of cases) {
		assert.equal(JSON.parse(await warm(command, f.file, JSON.stringify(spec))).written, true);
		const before = await readFile(f.file, "utf8");
		for (const run of [warm, cli])
			await assert.rejects(run(command, f.file, JSON.stringify({ ...spec, ...change })), /request key.*different/i);
		const reordered = Object.fromEntries(Object.entries(spec).reverse());
		assert.equal(JSON.parse(await cli(command, f.file, JSON.stringify(reordered))).written, false);
		assert.equal(await readFile(f.file, "utf8"), before);
	}
	// A receipt an older org-edit left in the drawer still decides its request's replay.
	const receipts = join(f.clean.XDG_STATE_HOME!, "org-dispatch", "receipts");
	const path = await realpath(f.file);
	const ledger = (command: string, request: string) =>
		join(receipts, `${createHash("sha256").update([command, path, request].join("\0")).digest("hex")}.json`);
	const legacy = { request: "legacy:note", heading: "Davy’s cake", text: "Legacy note." };
	assert.equal(JSON.parse(await warm("add-note", f.file, JSON.stringify(legacy))).written, true);
	const { fingerprint } = JSON.parse(await readFile(ledger("add-note", legacy.request), "utf8"));
	await rm(ledger("add-note", legacy.request));
	const property = `:JUNE_AUTHOR_NOTE_${createHash("sha256").update(legacy.request).digest("hex")}:`;
	const inDrawer = (await readFile(f.file, "utf8")).replace("* TODO Davy’s cake\n", `* TODO Davy’s cake\n:PROPERTIES:\n${property} ${fingerprint}\n:END:\n`);
	await writeFile(f.file, inDrawer.replace("Legacy note.", "Jon reworded the legacy note."));
	for (const run of [warm, cli]) {
		assert.equal(JSON.parse(await run("add-note", f.file, JSON.stringify(legacy))).written, false);
		await assert.rejects(run("add-note", f.file, JSON.stringify({ ...legacy, text: "Other." })), /request key reused with different content/);
	}
	assert.equal(await readFile(f.file, "utf8"), inDrawer.replace("Legacy note.", "Jon reworded the legacy note."));
	const unhashed = inDrawer.replace(`${property} ${fingerprint}`, `${property} yes`);
	await writeFile(f.file, unhashed);
	await assert.rejects(warm("add-note", f.file, JSON.stringify(legacy)), /cannot verify request key/);
	assert.equal(await readFile(f.file, "utf8"), unhashed);
});

test("an unfingerprinted queue key refuses every retry without writing", { skip: !hasEmacs }, async (t) => {
	const f = await fixture({ ORG_DISPATCH_HOSTS: "kit", ORG_DISPATCH_JUNE: "/nonexistent" });
	t.after(f.cleanup);
	await mkdir(f.clean.JUNE_CONFIG_DIR!);
	await writeFile(join(f.clean.JUNE_CONFIG_DIR!, "config.json"), JSON.stringify({ org: { root: f.root, agendaFiles: f.list } }));
	const edit = join(import.meta.dirname, "../org/edit/org-edit");
	const cli = (...args: string[]) => f.run(["bash", edit, ...args], 60_000);
	const warm = (...args: string[]) => f.worker.edit(args, 5);
	const request = "legacy:any";
	const id = "066b73ce-76f5-49ec-9977-248441f9456d";
	const body = "** Scope\nCheck the fixture.\n\n** Checklist\n- [ ] Inspect.";
	const sessions = "** Sessions\n- [[herdr:kit/pi:00000000-0000-4000-8000-000000000005@t901][pi@kit/2026-12-01T1300]]";
	const record = (heading: string, text = body, { planning = "", agents = ":AGENT: pi", preamble = "" } = {}) =>
		`${preamble}* ${heading}\n${planning}:PROPERTIES:\n:ID:       ${id}\n${agents}\n:HOST: kit\n:JUNE_REQUEST: ${request}\n:END:\n${text}\n`;
	type Spec = { title: string; body?: string; scheduled?: string; agents?: string[] };
	// Each stored record could come from either request after ordinary Org edits or a claim.
	const cases: [string, Spec, Spec][] = [
		[record("AUTO Inspect fixture"), { title: "Inspect fixture", body }, { title: "Inspect fixture", body: "Other body." }],
		[record("AUTO [#B] Check priority"), { title: "[#A] Check priority", body }, { title: "[#B] Check priority", body }],
		[record("AUTO Inspect fixture", body.replace("[ ]", "[X]")), { title: "Inspect fixture", body }, { title: "Inspect fixture", body: body.replace("[ ]", "[X]") }],
		[record("AUTO Inspect date", body, { planning: "SCHEDULED: <2030-01-08 Tue 09:30>\n" }), { title: "Inspect date", body, scheduled: "2030-01-07 09:30" }, { title: "Inspect date", body, scheduled: "2030-01-08 09:30" }],
		[record("PROG Inspect fixture :auto:", body + "\n\n" + sessions, { agents: ":AGENTS: pi codex\n:AGENT:    codex" }), { title: "Inspect fixture", body, agents: ["pi", "codex"] }, { title: "Inspect fixture", body: body + "\n\n" + sessions, agents: ["pi", "codex"] }],
		[record("AUTO VERIFY Check literal title", body, { preamble: "#+TODO: AUTO VERIFY | DONE\n" }), { title: "VERIFY Check literal title", body }, { title: "Check literal title", body }],
		[record("Check cleared state"), { title: "Check cleared state", body }, { title: "Changed state", body }],
	];
	for (const [original, ...specs] of cases) {
		await writeFile(f.file, original);
		const before = await stat(f.file);
		for (const run of [warm, cli]) for (const spec of specs) {
			await assert.rejects(run("queue-task", f.file, JSON.stringify({ request, host: "kit", ...spec })), new RegExp(`cannot verify request key: task ${id} has no request fingerprint`));
			const after = await stat(f.file);
			assert.equal(await readFile(f.file, "utf8"), original);
			assert.deepEqual([after.ino, after.mtimeMs], [before.ino, before.mtimeMs]);
		}
	}
});

test("a fingerprinted queue request replays after a claim and ordinary Org edits", { skip: !hasEmacs }, async (t) => {
	const f = await fixture({ ORG_DISPATCH_HOSTS: "kit", ORG_DISPATCH_JUNE: "/nonexistent" });
	t.after(f.cleanup);
	await mkdir(f.clean.JUNE_CONFIG_DIR!);
	await writeFile(join(f.clean.JUNE_CONFIG_DIR!, "config.json"), JSON.stringify({ org: { root: f.root, agendaFiles: f.list } }));
	const edit = join(import.meta.dirname, "../org/edit/org-edit");
	const cli = (...args: string[]) => f.run(["bash", edit, ...args], 60_000);
	const warm = (...args: string[]) => f.worker.edit(args, 5);
	const title = "[#A] Inspect fixture";
	const body = "** Scope\nCheck the fixture.\n\n** Checklist\n- [ ] Inspect.";
	const sessions = "** Sessions\n- [[herdr:kit/pi:00000000-0000-4000-8000-000000000005@t901][pi@kit/2026-12-01T1300]]";
	await writeFile(f.file, "");
	const spec = { request: "current:claimed", title, host: "kit", agents: ["pi", "codex"], body, scheduled: "2030-01-07 09:30" };
	const created = JSON.parse(await warm("queue-task", f.file, JSON.stringify(spec)));
	assert.equal(created.written, true);
	const edited = (await readFile(f.file, "utf8")).replace(`* AUTO ${title}`, "* PROG [#B] Inspect fixture :auto:")
		.replace("<2030-01-07 Mon 09:30>", "<2030-01-08 Tue 09:30>").replace("- [ ] Inspect.", "- [X] Inspect.")
		.replace(":END:", ":AGENT:    codex\n:END:") + "\n" + sessions + "\n";
	await writeFile(f.file, edited);
	for (const run of [warm, cli]) {
		const replay = JSON.parse(await run("queue-task", f.file, JSON.stringify(spec)));
		assert.deepEqual(replay, { id: created.id, written: false, heading: "PROG [#B] Inspect fixture :auto:", scheduled: "<2030-01-08 Tue 09:30>" });
		for (const change of [{ title: "[#B] Inspect fixture" }, { body: body.replace("[ ]", "[X]") }, { scheduled: "2030-01-08 09:30" }, { body: body + "\n\n" + sessions }])
			await assert.rejects(run("queue-task", f.file, JSON.stringify({ ...spec, ...change })), /request key reused with different content/);
		assert.equal(await readFile(f.file, "utf8"), edited);
	}
});

test("receipts live in the dispatcher's state, and a killed write replays from the file's side of the publish", { skip: !hasEmacs }, async (t) => {
	const f = await fixture({ ORG_DISPATCH_HOSTS: "kit", ORG_DISPATCH_JUNE: "/nonexistent" });
	t.after(f.cleanup);
	await mkdir(f.clean.JUNE_CONFIG_DIR!);
	await writeFile(join(f.clean.JUNE_CONFIG_DIR!, "config.json"), JSON.stringify({ org: { root: f.root, agendaFiles: f.list } }));
	const edit = join(import.meta.dirname, "../org/edit/org-edit");
	const cli = async (...args: string[]) => JSON.parse((await f.run(["bash", edit, ...args], 60_000)).trimEnd().split("\n").at(-1)!);
	const warm = async (...args: string[]) => JSON.parse((await f.worker.edit(args, 5)).trimEnd().split("\n").at(-1)!);
	const receipts = join(f.clean.XDG_STATE_HOME!, "org-dispatch", "receipts");
	const path = await realpath(f.file);
	const receiptFile = (command: string, request: string) =>
		join(receipts, `${createHash("sha256").update([command, path, request].join("\0")).digest("hex")}.json`);
	const sha = (text: string) => createHash("sha256").update(text).digest("hex");

	// Nothing June keeps for a replay reaches the drawer.
	assert.equal((await warm("queue-task", f.file, JSON.stringify({ request: "r:queue", title: "Queued work", host: "kit", body: "Body." }))).written, true);
	assert.equal((await warm("add-task", f.file, JSON.stringify({ request: "r:task", title: "Captured TODO", deadline: "2026-10-02" }))).written, true);
	assert.equal((await cli("add-heading", f.file, JSON.stringify({ request: "r:heading", title: "Meeting notes", body: "Who came." }))).written, true);
	const beforeNote = await readFile(f.file, "utf8");
	assert.equal((await cli("add-note", f.file, JSON.stringify({ request: "r:note", heading: "Plan the party", text: "Balloons." }))).written, true);
	const written = await readFile(f.file, "utf8");
	assert.doesNotMatch(written, /JUNE_AUTHOR_|JUNE_QUEUE_HASH/);
	assert.match(written, /^\* Meeting notes\nWho came\.$/m, "a plain heading needs no drawer");
	assert.match(written, /^\* TODO Captured TODO\nDEADLINE: <2026-10-02 Fri>\n:PROPERTIES:\n:ID: {7}[0-9a-f-]{36}\n:END:$/m);
	assert.equal((await stat(receipts)).mode & 0o777, 0o700);
	assert.deepEqual((await readdir(receipts)).sort(), ["add-heading:r:heading", "add-note:r:note", "add-task:r:task", "queue-task:r:queue"]
		.map((key) => { const [command, ...rest] = key.split(":"); return receiptFile(command!, rest.join(":")).split("/").at(-1)!; }).sort());
	const note = JSON.parse(await readFile(receiptFile("add-note", "r:note"), "utf8"));
	assert.equal((await stat(receiptFile("add-note", "r:note"))).mode & 0o777, 0o600);
	assert.equal(note.status, "written");
	assert.equal(note.before, sha(beforeNote));
	assert.equal(note.after, sha(written));

	// A note whose text is already there is recorded without touching the file.
	const unchanged = await stat(f.file);
	assert.equal((await warm("add-note", f.file, JSON.stringify({ request: "r:again", heading: "Plan the party", text: "Balloons." }))).written, false);
	assert.deepEqual([(await stat(f.file)).ino, (await stat(f.file)).mtimeMs], [unchanged.ino, unchanged.mtimeMs]);
	await assert.rejects(warm("add-note", f.file, JSON.stringify({ request: "r:again", heading: "Plan the party", text: "Other." })), /request key reused with different content/);

	// Killed after the publish, before the receipt said so: the file shows the write happened.
	await writeFile(receiptFile("add-note", "r:note"), JSON.stringify({ ...note, status: "writing" }));
	for (const run of [warm, cli]) assert.equal((await run("add-note", f.file, JSON.stringify({ request: "r:note", heading: "Plan the party", text: "Balloons." }))).written, false);
	assert.equal(JSON.parse(await readFile(receiptFile("add-note", "r:note"), "utf8")).status, "written");
	assert.equal(await readFile(f.file, "utf8"), written);

	// Killed before the publish: the file is still as it was, so the write happens now, once.
	const withoutNote = written.replace("\nBalloons.\n", "\n");
	assert.notEqual(withoutNote, written);
	await writeFile(f.file, withoutNote);
	await writeFile(receiptFile("add-note", "r:note"), JSON.stringify({ ...note, status: "writing", before: sha(withoutNote), after: sha(written) }));
	assert.equal((await cli("add-note", f.file, JSON.stringify({ request: "r:note", heading: "Plan the party", text: "Balloons." }))).written, true);
	assert.equal(await readFile(f.file, "utf8"), written);
	assert.equal((await warm("add-note", f.file, JSON.stringify({ request: "r:note", heading: "Plan the party", text: "Balloons." }))).written, false);

	// Killed, and the file changed before the rerun: neither side can be shown, so nothing is written.
	const elsewhere = written.replace("* TODO Davy’s cake", "* TODO Davy’s cake\nJon added this.");
	await writeFile(f.file, elsewhere);
	await writeFile(receiptFile("add-note", "r:note"), JSON.stringify({ ...note, status: "writing", before: sha(withoutNote), after: sha(written) }));
	for (const run of [warm, cli])
		await assert.rejects(run("add-note", f.file, JSON.stringify({ request: "r:note", heading: "Plan the party", text: "Balloons." })), /cannot tell whether request r:note was written/);
	assert.equal(await readFile(f.file, "utf8"), elsewhere);

	// A replay after the heading was removed reports it and writes nothing again.
	const removed = elsewhere.replace(/^\* AUTO Queued work\n(?:.*\n)*?Body\.\n\n/m, "").replace("* Meeting notes\nWho came.\n\n", "");
	assert.doesNotMatch(removed, /Queued work|Meeting notes/);
	await writeFile(f.file, removed);
	assert.deepEqual(await warm("queue-task", f.file, JSON.stringify({ request: "r:queue", title: "Queued work", host: "kit", body: "Body." })),
		{ id: JSON.parse(await readFile(receiptFile("queue-task", "r:queue"), "utf8")).id, written: false, heading: "AUTO Queued work" });
	assert.deepEqual(await cli("add-heading", f.file, JSON.stringify({ request: "r:heading", title: "Meeting notes", body: "Who came." })), { heading: "Meeting notes", written: false });
	assert.equal(await readFile(f.file, "utf8"), removed);
	// A renamed TODO is still found by its ID.
	const renamed = removed.replace("* TODO Captured TODO", "* TODO Renamed TODO");
	await writeFile(f.file, renamed);
	const { id, ...replayed } = await cli("add-task", f.file, JSON.stringify({ request: "r:task", title: "Captured TODO", deadline: "2026-10-02" }));
	// The replay still says the request created this TODO, so June can record it as hers.
	assert.deepEqual(replayed, { heading: "Renamed TODO", written: false, created: true, planning: "* TODO Renamed TODO\nDEADLINE: <2026-10-02 Fri>" });
	assert.match(String(id), /^[0-9a-f-]{36}$/);
	assert.equal(await readFile(f.file, "utf8"), renamed);
});

test("one resident author follows changed, invalid and removed Org zones", { skip: !hasEmacs }, async (t) => {
	const f = await fixture({ TZ: "Etc/UTC", ORG_DISPATCH_HOSTS: "kit", ORG_DISPATCH_JUNE: "/nonexistent" });
	t.after(f.cleanup);
	const settings = f.clean.JUNE_CONFIG_DIR!;
	await mkdir(settings);
	const setZone = async (zone?: string) => {
		const next = join(settings, "next.json");
		await writeFile(next, JSON.stringify({ topology: { zone }, org: { root: f.root, agendaFiles: f.list } }));
		await rename(next, join(settings, "config.json"));
	};
	const edit = join(import.meta.dirname, "../org/edit/org-edit");
	const cli = (...args: string[]) => f.run(["bash", edit, ...args], 60_000);
	const warm = (...args: string[]) => f.worker.edit(args, 5);
	const add = (request: string) => ["add-task", f.file, JSON.stringify({ request, title: request, scheduled: "today" })];
	const wall = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 16).replace("T", " ");
	const queue = (request: string) => ["queue-task", f.file, JSON.stringify({ request, title: request, host: "kit", scheduled: wall })];

	await setZone("Pacific/Kiritimati");
	const first = (await warm("date", "today")).trim();
	const pid = f.worker.pid;
	await assert.rejects(warm(...queue("past-in-startup-zone")), /has already passed/);

	await setZone("Etc/GMT+12");
	const current = (await cli("date", "today")).trim();
	assert.notEqual(current, first);
	assert.match(JSON.parse(await warm(...add("Resident today"))).planning, new RegExp(current.replace(/[<>]/g, "")));
	assert.match(JSON.parse(await cli(...add("Batch today"))).planning, new RegExp(current.replace(/[<>]/g, "")));
	assert.equal(JSON.parse(await warm(...queue("resident-future"))).scheduled, JSON.parse(await cli(...queue("batch-future"))).scheduled);

	await setZone("Etc/MissingFixtureZone");
	const before = await readFile(f.file, "utf8");
	await assert.rejects(warm(...add("Invalid zone")), /No zone data/);
	assert.equal(await readFile(f.file, "utf8"), before);

	await setZone();
	assert.equal(await warm("date", "today 1pm"), await cli("date", "today 1pm"));
	const relative = (await warm("date", "+3h")).trim();
	const time = Date.parse(relative.replace(/^<(\d{4}-\d{2}-\d{2}) [A-Za-z]+ (\d{2}:\d{2})>$/, "$1T$2:00Z"));
	assert.ok(Math.abs(time - (Date.now() + 3 * 3_600_000)) < 120_000, "relative hours use inherited UTC");
	assert.equal(f.worker.pid, pid);
});
