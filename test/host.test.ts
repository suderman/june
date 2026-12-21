import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { createInterface } from "node:readline";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { HostOwned, hostRequest, HostUnavailable, PreferredEngine, startHost, type DispatchOptions } from "../src/host.ts";
import { OrgEditError, OrgWorker, OrgWorkerDown, type OrgEngine } from "../src/org-worker.ts";
import { createLogger } from "../src/runtime.ts";
import { tempDir } from "./helpers.ts";

let hasEmacs = false;
try { execFileSync("emacs", ["--version"], { stdio: "ignore" }); hasEmacs = true; } catch { /* Some tests need Emacs. */ }
const hasFlock = spawnSync("flock", ["--version"], { stdio: "ignore" }).status === 0;

const quiet = createLogger({ sink: () => {} });
/** PROMISE, or a failure after MS, so a broken step fails the test instead of hanging the whole suite. */
const within = <T>(promise: Promise<T>, ms: number, what: string): Promise<T> => Promise.race([promise, sleep(ms).then((): never => assert.fail(`timed out: ${what}`))]);
const expect = { configDir: "/cfg", protected: "feeds/asana.org" };
const DISPATCHER = join(import.meta.dirname, "../org/dispatch/org-dispatch");

/** A scripted engine that records what reached it. */
function fakeEngine(): OrgEngine & { calls: string[][]; stopped: boolean } {
	const calls: string[][] = [];
	return {
		calls,
		stopped: false,
		async edit(args: readonly string[]) {
			calls.push(["edit", ...args]);
			if (args[0] === "busy") throw new OrgEditError("dispatcher or task edit busy; read the task again before retrying", 75);
			if (args[0] === "refuse") throw new OrgEditError("only an AUTO task can take reassign-task; found PROG");
			if (args[0] === "down") throw new OrgWorkerDown("June's Org worker exited (9)");
			return `edited ${args.join(" ")}\n`;
		},
		async agenda(list: string, days: number) {
			calls.push(["agenda", list, String(days)]);
			return `{"days":${days}}\n`;
		},
		stop() {
			this.stopped = true;
		},
	};
}

async function scratch() {
	const tmp = await tempDir();
	const run = join(tmp.dir, "run");
	await mkdir(run, { recursive: true });
	return { ...tmp, run, socket: join(run, "host.sock"), lock: join(run, "june-host.lock"), dispatchLock: join(run, "june-host-dispatch.lock") };
}

test("one runner owns a host: a second refuses, a stale socket is replaced, and the lock goes with the runner", { skip: !hasFlock }, async (t) => {
	const s = await scratch();
	t.after(s.cleanup);
	// A socket file left by a runner that died: the lock says nobody owns it.
	await writeFile(s.socket, "");
	const engine = fakeEngine();
	const first = await startHost({ socket: s.socket, lockFile: s.lock, dispatchLockFile: s.dispatchLock, engine, expect, log: quiet });
	assert.equal((await hostRequest(s.socket, { op: "ping" }, 5_000)).out, "pong");
	await assert.rejects(startHost({ socket: s.socket, lockFile: s.lock, dispatchLockFile: s.dispatchLock, engine: fakeEngine(), expect, log: quiet }), HostOwned);
	assert.equal((await hostRequest(s.socket, { op: "ping" }, 5_000)).out, "pong", "the refused runner left the owner's socket alone");
	await first.close();
	assert.ok(engine.stopped, "closing the runner stops its engine");
	assert.ok(!existsSync(s.socket), "closing removes the socket");
	const again = await startHost({ socket: s.socket, lockFile: s.lock, dispatchLockFile: s.dispatchLock, engine: fakeEngine(), expect, log: quiet });
	await again.close();
});

test("the daemon's engine uses the runner when it answers with the same settings, and its own engine otherwise", { skip: !hasFlock }, async (t) => {
	const s = await scratch();
	t.after(s.cleanup);
	const remote = fakeEngine();
	const local = fakeEngine();
	const preferred = new PreferredEngine({ socket: s.socket, local, expect, log: quiet });
	// No runner: today's behaviour, the daemon's own resident Emacs.
	assert.equal(await preferred.edit(["todo", "f.org", "Task", "DONE"], 0), "edited todo f.org Task DONE\n");
	assert.equal(preferred.using, "local");
	const host = await startHost({ socket: s.socket, lockFile: s.lock, dispatchLockFile: s.dispatchLock, engine: remote, expect, log: quiet });
	t.after(() => host.close());
	assert.equal(await preferred.edit(["todo", "f.org", "Task", "PROG"], 3), "edited todo f.org Task PROG\n");
	assert.equal(await preferred.agenda("/list", 14), '{"days":14}\n');
	assert.equal(preferred.using, "host");
	assert.deepEqual(remote.calls, [["edit", "todo", "f.org", "Task", "PROG"], ["agenda", "/list", "14"]]);
	// The engine's refusals keep their exit codes, so callers read busy (75) as before.
	await assert.rejects(preferred.edit(["busy"], 0), (error: unknown) => error instanceof OrgEditError && error.exitCode === 75);
	await assert.rejects(preferred.edit(["refuse"], 0), (error: unknown) => error instanceof OrgEditError && error.exitCode === 1 && /only an AUTO task/.test(error.message));
	// An engine that died after taking the request is OrgWorkerDown, so callers fall back to the one-off command.
	await assert.rejects(preferred.edit(["down"], 0), OrgWorkerDown);
	assert.equal(local.calls.length, 1, "nothing the runner took also ran locally");
	// A runner with another config or protected list is never used for edits.
	const other = new PreferredEngine({ socket: s.socket, local, expect: { ...expect, protected: "feeds/asana.org:feeds/mirror.org" }, log: quiet });
	await other.edit(["todo", "g.org", "Other", "DONE"], 0);
	assert.equal(other.using, "local");
	assert.equal(remote.calls.length, 5, "the mismatched runner ran nothing");
	// Unknown requests and stray text are refused without reaching the engine.
	assert.match((await hostRequest(s.socket, { op: "stop-task" }, 5_000)).error!, /not a host runner request/);
	assert.match((await hostRequest(s.socket, { op: "edit", args: "todo", expect }, 5_000)).error!, /list of strings/);
	assert.equal(remote.calls.length, 5);
});

test("a runner that drops a request it took gives OrgWorkerDown, never a second run on the daemon's engine", async (t) => {
	const s = await scratch();
	t.after(s.cleanup);
	const server = createServer((conn) => conn.once("data", () => conn.destroy()));
	await new Promise<void>((resolve) => server.listen(s.socket, resolve));
	t.after(() => server.close());
	const local = fakeEngine();
	const preferred = new PreferredEngine({ socket: s.socket, local, expect, log: quiet });
	await assert.rejects(preferred.edit(["todo", "f.org", "Task", "DONE"], 0), OrgWorkerDown);
	assert.equal(local.calls.length, 0);
});

/** A dispatcher pass that logs its start, end and environment to LOG, and sleeps SECONDS. */
async function fakePass(dir: string, seconds: number, extra = ""): Promise<{ argv: string[]; log: string }> {
	const log = join(dir, "passes.log");
	const script = join(dir, "pass.sh");
	await writeFile(script, `#!/usr/bin/env bash\necho "start $$ $JUNE_HOST_PASS $(date +%s%N)" >>${JSON.stringify(log)}\n${extra}\nsleep ${seconds}\necho "end $$ $(date +%s%N)" >>${JSON.stringify(log)}\n`);
	await chmod(script, 0o755);
	// Run through bash: the Nix build sandbox has no /usr/bin/env for a shebang.
	return { argv: ["bash", script, "run"], log };
}

test("passes start on the interval and never overlap; a slow one is skipped over, a failed one does not stop the next", { skip: !hasFlock }, async (t) => {
	const s = await scratch();
	t.after(s.cleanup);
	const pass = await fakePass(s.dir, 0.7, `if [[ -e "$0.fail" ]]; then rm "$0.fail"; echo "end $$ failed" >>${JSON.stringify(join(s.dir, "passes.log"))}; exit 3; fi`);
	const events: string[] = [];
	const log = createLogger({ sink: (_level, line) => events.push(line) });
	const dispatch: DispatchOptions = { argv: pass.argv, everyMs: 250, output: "ignore" };
	const host = await startHost({ socket: s.socket, lockFile: s.lock, dispatchLockFile: s.dispatchLock, engine: fakeEngine(), expect, log, dispatch });
	await sleep(2_400);
	await writeFile(`${pass.argv[1]}.fail`, "");
	await sleep(1_300);
	await host.close();
	const lines = (await readFile(pass.log, "utf8")).trim().split("\n").map((l) => l.split(" "));
	let open = 0;
	for (const [kind] of lines) {
		open += kind === "start" ? 1 : kind === "end" ? -1 : 0;
		assert.ok(open <= 1, "two passes never run at once");
	}
	assert.ok(lines.filter(([k]) => k === "start").length >= 3, "passes kept starting");
	assert.ok(lines.filter(([k]) => k === "start").every((l) => l[2] === "1"), "each pass knows the runner started it");
	const status = host.status();
	assert.ok(status.skipped > 0, "ticks during a pass were skipped, not queued");
	assert.ok(events.some((e) => /dispatch_pass_failed exit=3/.test(e)), "the failed pass was logged");
	assert.ok(lines.filter(([k]) => k === "start").length >= 4, "a pass ran after the failed one");
});

test("a pass command that cannot start is logged and does not block the next pass", { skip: !hasFlock }, async (t) => {
	const s = await scratch();
	t.after(s.cleanup);
	const events: string[] = [];
	const host = await startHost({ socket: s.socket, lockFile: s.lock, dispatchLockFile: s.dispatchLock, engine: fakeEngine(), expect, log: createLogger({ sink: (_l, line) => events.push(line) }), dispatch: { argv: [join(s.dir, "missing")], everyMs: 3_600_000, output: "ignore" } });
	t.after(() => host.close());
	assert.equal((await host.pass())?.exit, null);
	assert.equal((await host.pass())?.exit, null, "a second pass starts after the failed one");
	assert.equal(host.status().passes, 2);
	assert.equal(events.filter((e) => /dispatch_pass_unstarted/.test(e)).length, 2);
});

test("a hung pass is stopped with its children, and closing waits for a running pass", { skip: !hasFlock }, async (t) => {
	const s = await scratch();
	t.after(s.cleanup);
	// The pass holds the dispatcher lock through a child, as the Lisp does.
	const lockFile = join(s.run, "org-dispatch.lock");
	const pass = await fakePass(s.dir, 30, `flock --close ${JSON.stringify(lockFile)} sleep 60 &`);
	const host = await startHost({ socket: s.socket, lockFile: s.lock, dispatchLockFile: s.dispatchLock, engine: fakeEngine(), expect, log: quiet, dispatch: { argv: pass.argv, everyMs: 3_600_000, timeoutMs: 1_000, output: "ignore" } });
	t.after(() => host.close());
	const record = await host.pass();
	assert.equal(record?.timedOut, true);
	assert.equal(record?.signal, "SIGTERM");
	await sleep(200);
	assert.equal(spawnSync("flock", ["-n", lockFile, "true"]).status, 0, "the stopped pass's lock holder went with it");

	const slow = await fakePass(s.dir, 1);
	const other = await scratch();
	t.after(other.cleanup);
	const second = await startHost({ socket: other.socket, lockFile: other.lock, dispatchLockFile: other.dispatchLock, engine: fakeEngine(), expect, log: quiet, dispatch: { argv: slow.argv, everyMs: 3_600_000, output: "ignore" } });
	void second.pass();
	await sleep(200);
	const started = Date.now();
	await second.close();
	assert.ok(Date.now() - started >= 600, "close waited for the pass to end");
	assert.match(await readFile(slow.log, "utf8"), /^end /m, "the pass finished rather than being killed");
});

test("org-dispatch run started any other way skips while a runner owns the host, and runs once it is gone", { skip: !hasFlock }, async (t) => {
	const s = await scratch();
	t.after(s.cleanup);
	// A missing Lisp file makes Emacs fail at once, which shows the wrapper got past its check.
	const env = { ...process.env, XDG_RUNTIME_DIR: s.run, ORG_DISPATCH_EL: join(s.dir, "missing.el"), JUNE_HOST_PASS: "" };
	const timer = () => spawnSync("bash", [DISPATCHER, "run"], { env, encoding: "utf8" });
	assert.notEqual(timer().status, 0, "with no runner the timer's pass runs");
	// A runner without passes leaves the timer's pass alone.
	const idle = await startHost({ socket: s.socket, lockFile: s.lock, dispatchLockFile: s.dispatchLock, engine: fakeEngine(), expect, log: quiet });
	assert.notEqual(timer().status, 0, "a runner that starts no passes does not stop the timer's");
	assert.doesNotMatch(timer().stderr, /skipping/);
	await idle.close();
	const host = await startHost({ socket: s.socket, lockFile: s.lock, dispatchLockFile: s.dispatchLock, engine: fakeEngine(), expect, log: quiet, dispatch: { argv: ["true"], everyMs: 3_600_000, output: "ignore" } });
	const skipped = timer();
	assert.equal(skipped.status, 0);
	assert.match(skipped.stderr, /june host starts this host's dispatcher passes; skipping/);
	const own = spawnSync("bash", [DISPATCHER, "run"], { env: { ...env, JUNE_HOST_PASS: "1" }, encoding: "utf8" });
	assert.notEqual(own.status, 0, "the runner's own pass is not skipped");
	assert.doesNotMatch(own.stderr, /skipping/);
	// scan stays read-only and unaffected.
	assert.doesNotMatch(spawnSync("bash", [DISPATCHER, "scan"], { env, encoding: "utf8" }).stderr, /skipping/);
	await host.close();
	assert.notEqual(timer().status, 0, "after rollback the timer's pass runs again");
	// A lock that cannot be checked stops the pass with an error instead of skipping it quietly.
	await writeFile(s.dispatchLock, "");
	await chmod(s.dispatchLock, 0o000);
	const unchecked = timer();
	if (process.getuid?.() !== 0) {
		assert.notEqual(unchecked.status, 0);
		assert.match(unchecked.stderr, /could not check .*june-host-dispatch\.lock/);
		await assert.rejects(startHost({ socket: s.socket, lockFile: s.lock, dispatchLockFile: s.dispatchLock, engine: fakeEngine(), expect, log: quiet, dispatch: { argv: ["true"] } }), (error: Error) => !(error instanceof HostOwned) && /flock could not hold .*june-host-dispatch\.lock/.test(error.message));
		assert.equal(spawnSync("flock", ["-n", s.lock, "true"]).status, 0, "the runner lock taken first was given back");
	}
});

test("a killed runner frees the host: its lock goes, and the next runner replaces its socket", { skip: !hasFlock }, async (t) => {
	const s = await scratch();
	t.after(s.cleanup);
	const env = { ...process.env, XDG_RUNTIME_DIR: s.run, JUNE_RUNTIME_DIR: s.run, JUNE_CONFIG_DIR: join(s.dir, "cfg"), JUNE_STATE_DIR: join(s.dir, "state"), JUNE_HOST_DISPATCH: "" };
	const cli = join(import.meta.dirname, "../src/cli.ts");
	const start = () => {
		const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", cli, "host"], { env, stdio: ["ignore", "pipe", "pipe"] });
		return { child, up: once(child.stdout!, "data") };
	};
	const first = start();
	await within(first.up, 15_000, "the first runner started");
	assert.equal((await hostRequest(s.socket, { op: "status" }, 5_000)).status?.pid, first.child.pid);
	first.child.kill("SIGKILL");
	await once(first.child, "exit");
	assert.ok(existsSync(s.socket), "a killed runner leaves its socket");
	await sleep(300);
	assert.equal(spawnSync("flock", ["-n", s.lock, "true"]).status, 0, "but not its lock");
	const second = start();
	await within(second.up, 15_000, "the second runner started");
	assert.equal((await hostRequest(s.socket, { op: "status" }, 5_000)).status?.pid, second.child.pid);
	second.child.kill("SIGTERM");
	assert.equal((await once(second.child, "exit"))[0], 0, "SIGTERM stops a runner cleanly");
	assert.ok(!existsSync(s.socket));
});

/** A fixture Org tree, runtime and config for the runner's real resident Emacs. */
async function orgFixture() {
	const s = await scratch();
	const root = join(s.dir, "org");
	await mkdir(join(root, "projects", "demo"), { recursive: true });
	const config = join(s.dir, "june");
	await mkdir(config);
	await writeFile(join(config, "config.json"), JSON.stringify({ topology: { hosts: { kit: {}, cog: {} } } }));
	const file = join(root, "projects", "demo", "demo.org");
	const list = join(s.dir, "agenda-files");
	await writeFile(list, `${file}\n`);
	const env: NodeJS.ProcessEnv = { ...process.env, HOME: s.dir, XDG_RUNTIME_DIR: s.run, XDG_STATE_HOME: join(s.dir, "state"), ORG_DISPATCH_ROOT: root, ORG_DISPATCH_EMACS_INIT: join(s.dir, "none"), ORG_DISPATCH_HOST: "kit", ORG_DISPATCH_SETTLE: "0", JUNE_CONFIG_DIR: config };
	for (const key of ["HC_TERMINAL_ID", "CLAUDECODE", "PI_SESSION_ID", "JUNE_SOURCE"]) delete env[key];
	const worker = new OrgWorker({ log: quiet, env: { ...env, ORG_EDIT_PROTECTED: "feeds/asana.org" }, timeoutMs: 20_000 });
	const engineExpect = { configDir: config, protected: "feeds/asana.org" };
	return { ...s, root, file, list, env, worker, engineExpect };
}

const queued = (host: string) => `* AUTO Queued work\n:PROPERTIES:\n:ID:       5b0f5e1a-1111-4222-8333-444455556666\n:HOST:     ${host}\n:AGENT:    pi\n:SHARE_DIR: yes\n:END:\nDo the work.\n`;
const revisionOf = (text: string) => createHash("sha256").update(text.replace(/\n+$/, "")).digest("hex");

test("the runner's resident Emacs answers reads during a slow pass, refuses slow commands and queued cog edits, and edits under the lock", { skip: !hasEmacs || !hasFlock }, async (t) => {
	const f = await orgFixture();
	t.after(f.cleanup);
	const lockFile = join(f.run, "org-dispatch.lock");
	const marker = join(f.dir, "pass-holding");
	const pass = await fakePass(f.dir, 3, `exec 9>${JSON.stringify(lockFile)}; flock 9; touch ${JSON.stringify(marker)}`);
	const host = await startHost({ socket: f.socket, lockFile: f.lock, dispatchLockFile: f.dispatchLock, engine: f.worker, expect: f.engineExpect, log: quiet, dispatch: { argv: pass.argv, everyMs: 3_600_000, output: "ignore", env: f.env } });
	t.after(() => host.close());
	const daemon = new PreferredEngine({ socket: f.socket, local: fakeEngine(), expect: f.engineExpect, log: quiet });
	await writeFile(f.file, "* TODO Plan the party\n:PROPERTIES:\n:ID:       7d2e8f90-1111-4222-8333-444455556666\n:END:\n");
	await daemon.agenda(f.list, 14); // Start Emacs before timing anything.
	assert.equal(daemon.using, "host");

	const running = host.pass();
	for (const until = Date.now() + 10_000; !existsSync(marker); await sleep(50)) assert.ok(Date.now() < until, "the pass took the dispatcher lock");
	let started = Date.now();
	const agenda = JSON.parse((await daemon.agenda(f.list, 14)).trimEnd().split("\n").pop()!);
	assert.ok(Date.now() - started < 2_000, `a read answered during the pass (${Date.now() - started} ms)`);
	assert.equal(agenda.tasks["id:7d2e8f90-1111-4222-8333-444455556666"]?.state, "TODO");
	started = Date.now();
	await assert.rejects(daemon.edit(["todo", f.file, "Plan the party", "PROG"], 0), (error: unknown) => error instanceof OrgEditError && error.exitCode === 75);
	assert.ok(Date.now() - started < 2_000, "an edit that does not wait refuses at once while the pass holds the lock");
	assert.match(await readFile(f.file, "utf8"), /^\* TODO Plan the party/);
	await running;
	await daemon.edit(["todo", f.file, "Plan the party", "PROG", "--expect", "TODO"], 0);
	assert.match(await readFile(f.file, "utf8"), /^\* PROG Plan the party/);

	// Slow commands never run in the resident engine; they stay batch org-edit commands.
	for (const args of [["stop-task", f.file, "id:7d2e8f90-1111-4222-8333-444455556666", "--revision", "x", "--request", "k", "--note", "n"], ["review", "start", f.file, "id:x", "{}"]])
		await assert.rejects(daemon.edit(args, 0), /not a resident Org command/);

	// The desk's Delete runs in the resident engine too (Jon, 2026-12-18: the phone answered "not a resident Org command: trash").
	await daemon.edit(["trash", f.file, "Plan the party"], 0);
	assert.doesNotMatch(await readFile(f.file, "utf8"), /Plan the party/);
	assert.match(await readFile(join(dirname(f.file), "trash.org"), "utf8"), /^\* PROG Plan the party/m);

	// Queued tasks on another runner host keep refusing reassign; this host's own still take it.
	await writeFile(f.file, queued("cog"));
	const spec = (text: string) => JSON.stringify({ revision: revisionOf(text), request: "inst:reassign", note: "Jon asked for pi.", agents: ["pi"] });
	await assert.rejects(daemon.edit(["reassign-task", f.file, "id:5b0f5e1a-1111-4222-8333-444455556666", spec(queued("cog"))], 0), /dispatcher host/);
	assert.equal(await readFile(f.file, "utf8"), queued("cog"));
	await writeFile(f.file, queued("kit"));
	await daemon.edit(["reassign-task", f.file, "id:5b0f5e1a-1111-4222-8333-444455556666", spec(queued("kit"))], 0);
	assert.match(await readFile(f.file, "utf8"), /:AGENTS: +pi/);

	// A queued task can be parked at HOLD to change it, keeping its schedule; a replay writes nothing more.
	const scheduled = queued("kit").replace("* AUTO Queued work\n", "* AUTO Queued work\nSCHEDULED: <2099-01-02 Fri 05:00>\n");
	await writeFile(f.file, scheduled);
	const pause = (revision: string) => JSON.stringify({ revision, request: "inst:pause", note: "Jon approved publishing once both signals arrive." });
	await assert.rejects(daemon.edit(["pause-task", f.file, "id:5b0f5e1a-1111-4222-8333-444455556666", pause("0".repeat(64))], 0), /revision changed/);
	const paused = JSON.parse((await daemon.edit(["pause-task", f.file, "id:5b0f5e1a-1111-4222-8333-444455556666", pause(revisionOf(scheduled))], 0)).trim().split("\n").at(-1)!);
	assert.deepEqual([paused.state, paused.written], ["HOLD", true]);
	const after = await readFile(f.file, "utf8");
	assert.match(after, /^\* HOLD Queued work\nSCHEDULED: <2099-01-02 Fri 05:00>/);
	assert.match(after, /Paused the queued task at HOLD before it started\. Jon approved publishing/);
	const replay = JSON.parse((await daemon.edit(["pause-task", f.file, "id:5b0f5e1a-1111-4222-8333-444455556666", pause(revisionOf(scheduled))], 0)).trim().split("\n").at(-1)!);
	assert.equal(replay.written, false);
	assert.equal(await readFile(f.file, "utf8"), after);
	await assert.rejects(daemon.edit(["pause-task", f.file, "id:5b0f5e1a-1111-4222-8333-444455556666", JSON.stringify({ revision: revisionOf(after), request: "inst:again", note: "n" })], 0), /only an AUTO task/);
});

/** An Org tree, runtime and inert hc for one real dispatcher pass, as test-org-dispatch builds them. */
async function passFixture() {
	const s = await scratch();
	const env: NodeJS.ProcessEnv = { ...process.env, HOME: join(s.dir, "home"), XDG_STATE_HOME: join(s.dir, "state"), XDG_CONFIG_HOME: join(s.dir, "home", ".config"), XDG_RUNTIME_DIR: s.run, ORG_DISPATCH_EMACS_INIT: join(s.dir, "none"), ORG_DISPATCH_ROOT: join(s.dir, "org"), ORG_DISPATCH_HOST: "kit", ORG_DISPATCH_HOSTS: "kit cog", ORG_DISPATCH_SETTLE: "0", ORG_DISPATCH_JUNE: join(s.dir, "bin", "no-june"), PATH: `${join(s.dir, "bin")}:${process.env.PATH}` };
	for (const key of ["JUNE_CONFIG_DIR", "HC_TERMINAL_ID", "CLAUDECODE", "PI_SESSION_ID", "JUNE_HOST_PASS"]) delete env[key];
	await mkdir(join(s.dir, "home"), { recursive: true });
	await mkdir(join(s.dir, "org", "a"), { recursive: true });
	await mkdir(join(s.dir, "bin"));
	// A failing hc keeps every lookup away from any real core.
	await writeFile(join(s.dir, "bin", "hc"), "#!/bin/sh\nexit 1\n");
	await chmod(join(s.dir, "bin", "hc"), 0o755);
	const org = join(s.dir, "org", "a", "a.org");
	await writeFile(org, "* AUTO Launch me :kit:\n* AUTO The other host :cog:\n* TODO Jon's own :kit:\n");
	const out = join(s.dir, "pass.out");
	const argv = ["bash", "-c", `exec bash ${JSON.stringify(DISPATCHER)} run >${JSON.stringify(out)} 2>&1`];
	const result = async () => ({
		org: await readFile(org, "utf8"),
		log: (await readFile(out, "utf8")).replaceAll(s.dir, "FIXTURE").replace(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d /gm, ""),
		// What the pass recorded about each task it saw, without when.
		pending: existsSync(join(s.dir, "state", "org-dispatch", "pending.json"))
			? JSON.parse((await readFile(join(s.dir, "state", "org-dispatch", "pending.json"), "utf8")).replaceAll(s.dir, "FIXTURE").replace(/"seen":[0-9.]+/g, '"seen":0'))
			: undefined,
	});
	return { ...s, env, argv, result };
}

test("a pass the runner starts does what the timer's pass did on the same fixture, and waits out a timer pass in flight", { skip: !hasEmacs || !hasFlock }, async (t) => {
	const direct = await passFixture();
	t.after(direct.cleanup);
	assert.equal(spawnSync(direct.argv[0]!, direct.argv.slice(1), { env: direct.env }).status, 0);
	const timer = await direct.result();
	assert.match(timer.log, /launch failed for Launch me/, "the fixture reaches a launch");

	const runner = await passFixture();
	t.after(runner.cleanup);
	const host = await startHost({ socket: runner.socket, lockFile: runner.lock, dispatchLockFile: runner.dispatchLock, engine: fakeEngine(), expect, log: quiet, dispatch: { argv: runner.argv, everyMs: 3_600_000, output: "ignore", env: runner.env } });
	t.after(() => host.close());
	assert.equal((await host.pass())?.exit, 0);
	assert.deepEqual(await runner.result(), timer);

	// A timer pass still running when the runner starts holds the dispatcher lock; the runner's pass waits, then skips.
	const holder = spawn("flock", [join(runner.run, "org-dispatch.lock"), "sleep", "30"], { stdio: "ignore" });
	t.after(() => holder.kill());
	await sleep(200);
	await writeFile(join(runner.dir, "org", "a", "a.org"), "* AUTO Launch me later :kit:\n");
	assert.equal((await host.pass())?.exit, 0);
	assert.equal((await runner.result()).org, "* AUTO Launch me later :kit:\n");
	assert.doesNotMatch((await runner.result()).log, /Launch me later/, "nothing was read or launched while the other pass held the lock");
});

test("the socket is private from the start and edits or reads without the caller's settings are refused", { skip: !hasFlock }, async (t) => {
	const s = await scratch();
	t.after(s.cleanup);
	const engine = fakeEngine();
	const before = process.umask(0o022);
	try {
		const host = await startHost({ socket: s.socket, lockFile: s.lock, dispatchLockFile: s.dispatchLock, engine, expect, log: quiet });
		t.after(() => host.close());
		assert.equal((await stat(s.socket)).mode & 0o777, 0o600);
		assert.equal(process.umask(0o022), 0o022, "the umask is given back after listen");
	} finally {
		process.umask(before);
	}
	for (const request of [{ op: "edit", args: ["todo", "f.org", "Task", "DONE"] }, { op: "agenda", args: ["/list", "14"] }, { op: "edit", args: ["todo"], expect: "x" }, { op: "agenda", args: [], expect: { configDir: "/cfg" } }])
		await assert.rejects(hostRequest(s.socket, request, 5_000), HostUnavailable);
	assert.equal(engine.calls.length, 0, "nothing reached the engine");
	assert.equal((await hostRequest(s.socket, { op: "edit", args: ["todo"], expect }, 5_000)).ok, true);
});

test("stopping ends idle connections at once, answers a request in flight, and refuses one that arrives meanwhile", { skip: !hasFlock }, async (t) => {
	const s = await scratch();
	t.after(s.cleanup);
	const engine = fakeEngine();
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	engine.edit = async (args: readonly string[]) => {
		engine.calls.push(["edit", ...args]);
		if (args[0] === "slow") await gate;
		return "done\n";
	};
	const host = await startHost({ socket: s.socket, lockFile: s.lock, dispatchLockFile: s.dispatchLock, engine, expect, log: quiet });
	// A client that connects and never sends.
	const idle = createConnection(s.socket);
	idle.on("error", () => {});
	await once(idle, "connect");
	const idleClosed = once(idle, "close");
	// A client with a request the engine is still answering, which then sends another.
	const busy = createConnection(s.socket);
	busy.on("error", () => {});
	await once(busy, "connect");
	const answers: Record<string, unknown>[] = [];
	createInterface({ input: busy }).on("line", (line) => answers.push(JSON.parse(line)));
	busy.write(`${JSON.stringify({ id: 1, op: "edit", args: ["slow"], expect })}\n`);
	for (const until = Date.now() + 5_000; engine.calls.length === 0; await sleep(10)) assert.ok(Date.now() < until, "the request reached the engine");
	const closed = host.close();
	await idleClosed;
	busy.write(`${JSON.stringify({ id: 2, op: "edit", args: ["late"], expect })}\n`);
	await sleep(100);
	release();
	await closed;
	assert.deepEqual(answers.find((a) => a.id === 1), { id: 1, ok: true, out: "done\n" });
	assert.deepEqual(answers.find((a) => a.id === 2), { id: 2, ok: false, closing: true, error: "the host runner is stopping" });
	assert.deepEqual(engine.calls, [["edit", "slow"]], "the late request never ran");
	assert.ok(engine.stopped && !existsSync(s.socket));
});

test("a runner that lost its lock leaves the next runner's socket in place when it stops", { skip: !hasFlock }, async (t) => {
	const s = await scratch();
	t.after(s.cleanup);
	const pass = await fakePass(s.dir, 1.5);
	const a = await startHost({ socket: s.socket, lockFile: s.lock, dispatchLockFile: s.dispatchLock, engine: fakeEngine(), expect, log: quiet, dispatch: { argv: pass.argv, everyMs: 3_600_000, output: "ignore" } });
	const running = a.pass();
	// Something outside takes the lock away, as a kill of its flock would. /proc, since the build sandbox has no pkill.
	const holders = readdirSync("/proc").filter((pid) => /^\d+$/.test(pid)).filter((pid) => {
		try {
			return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").slice(0, 7).join(" ") === `flock --close -n -E 75 ${s.lock} /bin/sh`;
		} catch {
			return false;
		}
	});
	assert.equal(holders.length, 1, "the runner's lock holder was found");
	process.kill(Number(holders[0]), "SIGKILL");
	await within(a.lost, 5_000, "the runner noticed its lost lock");
	const b = await startHost({ socket: s.socket, lockFile: s.lock, dispatchLockFile: join(s.run, "other-dispatch.lock"), engine: fakeEngine(), expect, log: quiet });
	t.after(() => b.close());
	assert.equal(await a.pass(), undefined, "a runner without its lock starts no pass");
	await a.close();
	await running;
	assert.equal((await hostRequest(s.socket, { op: "status" }, 5_000)).status?.pid, process.pid);
	assert.equal((await hostRequest(s.socket, { op: "ping" }, 5_000)).out, "pong", "the new runner's socket is still served");
});

test("a runner started with a loose umask still writes private project files and socket", { skip: !hasEmacs || !hasFlock }, async (t) => {
	const f = await orgFixture();
	t.after(f.cleanup);
	await writeFile(join(f.engineExpect.configDir, "config.json"), JSON.stringify({ topology: { hosts: { kit: {}, cog: {} } }, org: { root: f.root, agendaFiles: f.list } }));
	const cli = join(import.meta.dirname, "../src/cli.ts");
	const env = { ...f.env, JUNE_RUNTIME_DIR: f.run, JUNE_STATE_DIR: join(f.dir, "state", "june"), JUNE_HOST_DISPATCH: "" };
	const child = spawn("sh", ["-c", `umask 022; exec "$0" --disable-warning=ExperimentalWarning "$1" host`, process.execPath, cli], { env, stdio: ["ignore", "pipe", "pipe"] });
	t.after(() => child.kill());
	await within(once(child.stdout!, "data"), 15_000, "the runner started");
	assert.equal((await stat(f.socket)).mode & 0o777, 0o600);
	const daemon = new PreferredEngine({ socket: f.socket, local: fakeEngine(), expect: f.engineExpect, log: quiet });
	await daemon.edit(["create-project", JSON.stringify({ project: "private", title: "Private" })], 0);
	assert.equal(daemon.using, "host");
	const project = join(f.root, "projects", "private");
	assert.equal((await stat(join(project, "private.org"))).mode & 0o077, 0, "no group or other bits on the new file");
	assert.equal((await stat(project)).mode & 0o077, 0, "nor on its new directory");
	child.kill("SIGTERM");
	assert.equal((await once(child, "exit"))[0], 0);
});
