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
		for (const args of [queue, task, heading, note, project, ["plan", spec]]) { console.error("STEP locked", args[0]);
			await assert.rejects(warm.author(...args), (error: Error) => error instanceof OrgEditError && error.exitCode === 75); }
		console.error("STEP cli plan"); await assert.rejects(f.run(["bash", dispatch, "plan", spec], 10_000), { exitCode: 75 });
		assert.equal(await readFile(f.file, "utf8"), before);
	} finally {
		holder.stdin.end();
		await once(holder, "exit");
	}

	console.error("STEP after-release"); assert.equal((await warm.author<{ written: boolean }>(...queue)).written, true); console.error("STEP queue ok");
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
