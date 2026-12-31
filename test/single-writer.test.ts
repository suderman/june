import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
const execFileAsync = promisify(execFile);
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Boards } from "../src/board.ts";
import { TaskEdits } from "../src/board-edit.ts";
import type { Config } from "../src/config.ts";
import { Devices } from "../src/devices.ts";
import { hostRequest, startHost } from "../src/host.ts";
import { LiveTags } from "../src/live.ts";
import { OrgAuthority, type OrgCaller, type OrgRequest } from "../src/org-authority.ts";
import { sendOrgRequest } from "../src/org-cli.ts";
import { checkClaudeHook, checkFileWrite, checkShellCommand } from "../src/org-guard.ts";
import { OrgJournal } from "../src/org-journal.ts";
import { OrgWorker } from "../src/org-worker.ts";
import { startRemote } from "../src/remote.ts";
import { startRunnerLink, workerControlCommands } from "../src/runner-link.ts";
import { createRunnerHub, RunnerLost, RunnerUnavailable } from "../src/runners.ts";
import { createLogger } from "../src/runtime.ts";
import { TaskCommands } from "../src/task-commands.ts";
import { Dispatch } from "../src/tools/dispatch.ts";
import { Org } from "../src/tools/org.ts";

const REPO = join(import.meta.dirname, "..");
const quiet = createLogger({ level: "error", sink: () => {} });

function makeFixture(t: test.TestContext) {
	// Keep path short for Unix socket 108-byte limit.
	const dir = mkdtempSync(join(tmpdir(), "jorg-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const orgRoot = join(dir, "org");
	const projDir = join(orgRoot, "projects", "demo");
	const configDir = join(dir, "config");
	const stateDir = join(dir, "state");
	const runtimeDir = join(dir, "run");
	const dataDir = join(dir, "data");
	for (const d of [projDir, configDir, stateDir, runtimeDir, dataDir]) mkdirSync(d, { recursive: true, mode: 0o700 });
	const demoOrg = join(projDir, "demo.org");
	const notesOrg = join(projDir, "notes.org");
	const agendaList = join(stateDir, "agenda-files");
	const taskA = "11111111-1111-4111-8111-111111111111";
	const taskB = "22222222-2222-4222-8222-222222222222";
	const taskAuto = "33333333-3333-4333-8333-333333333333";
	writeFileSync(
		demoOrg,
		[
			"#+TITLE: Demo",
			"#+CATEGORY: demo",
			"",
			"* WORK Task A",
			":PROPERTIES:",
			`:ID:       ${taskA}`,
			":HOST:     kit",
			":AGENT:    pi",
			":END:",
			"** Scope",
			"Original scope A.",
			"",
			"** Checklist",
			"- [ ] Step A1",
			"",
			"* WORK Task B",
			":PROPERTIES:",
			`:ID:       ${taskB}`,
			":HOST:     kit",
			":AGENT:    pi",
			":END:",
			"** Scope",
			"Original scope B.",
			"",
			"** Checklist",
			"- [ ] Step B1",
			"",
			"* AUTO Queued Task",
			":PROPERTIES:",
			`:ID:       ${taskAuto}`,
			":HOST:     kit",
			":AGENT:    pi",
			":END:",
			"** Scope",
			"Queued work for kit.",
			"",
		].join("\n"),
	);
	writeFileSync(notesOrg, "#+TITLE: Demo notes\n\n* Setup\n- Initial fact.\n");
	writeFileSync(agendaList, `${demoOrg}\n`);
	writeFileSync(
		join(configDir, "config.json"),
		JSON.stringify({
			user: { name: "Jon" },
			model: { chat: { provider: "test", modelId: "test" } },
			org: { root: orgRoot, agendaFiles: agendaList },
			herdr: { host: "bot", hosts: { kit: {} } },
			dispatch: { hosts: ["bot", "kit", "cog"], host: "bot", agent: "pi", agents: ["pi", "claude"] },
			topology: { zone: "UTC" },
		}),
	);
	const config = {
		user: { name: "Jon" },
		org: { root: orgRoot, agendaFiles: agendaList, people: join(orgRoot, "people.org"), protected: ["feeds/asana.org"] },
		herdr: { host: "bot", hosts: { kit: {} }, allowPrompt: false },
		dispatch: { hosts: ["bot", "kit", "cog"], host: "bot", agent: "pi", agents: ["pi", "claude"] },
		topology: { zone: "UTC" },
	} as unknown as Config;

	const env: NodeJS.ProcessEnv = {
		...process.env,
		HOME: dir,
		XDG_STATE_HOME: stateDir,
		XDG_RUNTIME_DIR: runtimeDir,
		JUNE_CONFIG_DIR: configDir,
		JUNE_DATA_DIR: dataDir,
		ORG_DISPATCH_ROOT: orgRoot,
		ORG_EDIT_PROTECTED: "feeds/asana.org",
	};
	const worker = new OrgWorker({ log: quiet, env });
	t.after(() => worker.stop());
	const commands = new TaskCommands(undefined, worker, [`JUNE_CONFIG_DIR=${configDir}`, "ORG_EDIT_PROTECTED=feeds/asana.org"]);
	const journal = new OrgJournal(join(stateDir, "june.sqlite"));
	const authority = new OrgAuthority({ config, commands, journal, log: quiet });
	return { dir, orgRoot, demoOrg, notesOrg, agendaList, configDir, stateDir, runtimeDir, dataDir, config, env, worker, commands, journal, authority, taskA, taskB, taskAuto };
}

test("parallel heading-scoped set-section edits succeed on different headings and refuse stale revisions on the same heading", async (t) => {
	const f = makeFixture(t);
	const caller: OrgCaller = { host: "kit", worker: true, session: "[[herdr:kit/claude:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa@t1][claude@kit/2026-12-30T2100]]" };

	// Two parallel clankers read Task A and Task B from bot before either writes.
	const readA = (await f.authority.handle({ action: "read", file: "projects/demo/demo.org", heading: `id:${f.taskA}` }, caller)) as { revision: string; sections: string[] };
	const readB = (await f.authority.handle({ action: "read", file: "projects/demo/demo.org", heading: `id:${f.taskB}` }, caller)) as { revision: string; sections: string[] };
	assert.deepEqual(readA.sections, ["Scope", "Checklist"]);
	assert.deepEqual(readB.sections, ["Scope", "Checklist"]);

	// Both write concurrently to different headings in the SAME file using their initial heading revisions.
	const [resA, resB] = await Promise.all([
		f.authority.handle({
			action: "set-section",
			file: "projects/demo/demo.org",
			heading: `id:${f.taskA}`,
			section: "Outcome",
			revision: readA.revision,
			text: "Task A outcome written from kit.",
		}, caller),
		f.authority.handle({
			action: "set-section",
			file: "projects/demo/demo.org",
			heading: `id:${f.taskB}`,
			section: "Checklist",
			revision: readB.revision,
			text: "- [X] Step B1",
		}, caller),
	]);
	assert.equal((resA as { created: boolean }).created, true);
	assert.equal((resB as { created: boolean }).created, false);

	// A stale revision on Task A is refused without modifying the file.
	const beforeStale = readFileSync(f.demoOrg, "utf8");
	await assert.rejects(
		() => f.authority.handle({
			action: "set-section",
			file: "projects/demo/demo.org",
			heading: `id:${f.taskA}`,
			section: "Outcome",
			revision: readA.revision,
			text: "Stale overwrite attempt.",
		}, caller),
		/heading revision changed/,
	);
	assert.equal(readFileSync(f.demoOrg, "utf8"), beforeStale, "stale set-section writes nothing");
	assert.match(beforeStale, /Task A outcome written from kit\./);
	assert.match(beforeStale, /- \[X\] Step B1/);
});

test("file-CAS patch enforces baseSha256, unique match, worker access controls, and conflict guards", async (t) => {
	const f = makeFixture(t);
	const workerCaller: OrgCaller = { host: "kit", worker: true };
	const readNotes = (await f.authority.handle({ action: "read", file: "projects/demo/notes.org" }, workerCaller)) as { sha256: string; text: string };

	// Valid patch succeeds.
	const patched = (await f.authority.handle({
		action: "patch",
		file: "projects/demo/notes.org",
		baseSha256: readNotes.sha256,
		oldText: "- Initial fact.",
		newText: "- Initial fact.\n- Added via single-writer CAS.",
	}, workerCaller)) as { sha256: string };
	assert.notEqual(patched.sha256, readNotes.sha256);

	// Stale baseSha256 is refused.
	await assert.rejects(
		() => f.authority.handle({
			action: "patch",
			file: "projects/demo/notes.org",
			baseSha256: readNotes.sha256,
			oldText: "- Initial fact.",
			newText: "- Clobber.",
		}, workerCaller),
		/file revision changed/,
	);

	// Worker access control: coding worker cannot inject AUTO or :REVIEW: or edit :LOGBOOK: via patch.
	const demoRead = (await f.authority.handle({ action: "read", file: "projects/demo/demo.org" }, workerCaller)) as { sha256: string };
	await assert.rejects(
		() => f.authority.handle({
			action: "patch",
			file: "projects/demo/demo.org",
			baseSha256: demoRead.sha256,
			oldText: "* WORK Task A",
			newText: "* AUTO Task A",
		}, workerCaller),
		/coding workers cannot grant AUTO/,
	);
	await assert.rejects(
		() => f.authority.handle({
			action: "patch",
			file: "projects/demo/demo.org",
			baseSha256: demoRead.sha256,
			oldText: `:ID:       ${f.taskA}\n:HOST:     kit\n:AGENT:    pi`,
			newText: `:ID:       ${f.taskA}\n:HOST:     kit\n:AGENT:    pi\n:REVIEW:   no`,
		}, workerCaller),
		/cannot set review, approval, or stop properties/,
	);

	// Worker access control on routed org-edit: worker cannot pass --protected or --who Jon.
	await assert.rejects(
		() => f.authority.handle({
			action: "edit",
			args: ["todo", "projects/demo/demo.org", `id:${f.taskA}`, "DONE", "--protected"],
		}, workerCaller),
		/--protected is the user['’]s, not a coding worker['’]s/,
	);

	// Syncthing conflict copy beside target refuses writes.
	const conflict = join(f.orgRoot, "projects/demo/notes.sync-conflict-20261230-210000-ABC.org");
	writeFileSync(conflict, "stale copy\n");
	await assert.rejects(
		() => f.authority.handle({
			action: "patch",
			file: "projects/demo/notes.org",
			baseSha256: patched.sha256,
			oldText: "- Initial fact.",
			newText: "- Should fail.",
		}, workerCaller),
		/Syncthing conflict/,
	);
	rmSync(conflict);
});

test("atomic dispatch claim prevents double claims under concurrent requests and preserves idempotency for the same runId", async (t) => {
	const f = makeFixture(t);
	const kitCaller: OrgCaller = { host: "kit" };
	const cogCaller: OrgCaller = { host: "cog" };

	// Two concurrent claims for the same AUTO task: strictly one wins.
	const [r1, r2] = await Promise.allSettled([
		f.authority.handle({
			action: "dispatch",
			subcommand: "claim",
			payload: { file: "projects/demo/demo.org", id: f.taskAuto, heading: "Queued Task", host: "kit", agent: "pi", runId: "run-1" },
		}, kitCaller),
		f.authority.handle({
			action: "dispatch",
			subcommand: "claim",
			payload: { file: "projects/demo/demo.org", id: f.taskAuto, heading: "Queued Task", host: "kit", agent: "pi", runId: "run-2" },
		}, kitCaller),
	]);
	const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
	const rejected = [r1, r2].filter((r) => r.status === "rejected");
	assert.equal(fulfilled.length, 1, "exactly one claim succeeds");
	assert.equal(rejected.length, 1, "second concurrent claim is refused");
	assert.match(String((rejected[0] as PromiseRejectedResult).reason), /expected AUTO, found WORK; cannot claim/);

	// Replaying with the winning runId (e.g. after transient disconnect to attach terminal/session) is idempotent.
	const winnerRunId = r1.status === "fulfilled" ? "run-1" : "run-2";
	const replay = (await f.authority.handle({
		action: "dispatch",
		subcommand: "claim",
		payload: {
			file: "projects/demo/demo.org",
			id: f.taskAuto,
			heading: "Queued Task",
			host: "kit",
			agent: "pi",
			terminal: "t99",
			session: "44444444-4444-4444-8444-444444444444",
			runId: winnerRunId,
		},
	}, kitCaller)) as { written: boolean; state: string };
	assert.equal(replay.written, false);
	assert.equal(replay.state, "WORK");
	const after = readFileSync(f.demoOrg, "utf8");
	assert.match(after, /herdr:kit\/pi:44444444-4444-4444-8444-444444444444@t99/);

	// Wrong host cannot claim a task owned by kit (fresh AUTO task).
	const taskCog = "55555555-5555-4555-8555-555555555555";
	const base = (await f.authority.handle({ action: "read", file: "projects/demo/demo.org" }, kitCaller)) as { sha256: string };
	await f.authority.handle({
		action: "patch",
		file: "projects/demo/demo.org",
		baseSha256: base.sha256,
		oldText: "Queued work for kit.",
		newText: `Queued work for kit.\n\n* AUTO Kit-only task\n:PROPERTIES:\n:ID:       ${taskCog}\n:HOST:     kit\n:AGENT:    pi\n:END:\n`,
	}, kitCaller);
	await assert.rejects(
		() => f.authority.handle({
			action: "dispatch",
			subcommand: "claim",
			payload: { file: "projects/demo/demo.org", id: taskCog, heading: "Kit-only task", host: "cog", agent: "pi", runId: "run-cog" },
		}, cogCaller),
		/belongs to kit, not cog/,
	);
});

test("runner channel forwards org requests to bot, links caller session, and fails closed on disconnect with zero local writes", async (t) => {
	const f = makeFixture(t);
	const devices = new Devices(join(f.stateDir, "devices.json"));
	const { token } = devices.add("kit");
	const tokenFile = join(f.stateDir, "kit-token");
	writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 });

	const hub = createRunnerHub({
		host: "bot",
		hosts: ["bot", "kit"],
		state: f.stateDir,
		log: quiet,
		pingMs: 1000,
		org: (req, host, caller) => f.authority.handle(req, { ...(caller ?? {}), host }),
	});
	t.after(() => hub.close());

	const remote = await startRemote({
		port: 0,
		devices,
		log: quiet,
		session: () => ({ handle() {}, close() {} }),
		runner: (hello, device, socket) => hub.accept(hello, device, socket),
		org: (req, device, caller) => f.authority.handle(req as OrgRequest, { ...(caller && typeof caller === "object" ? (caller as Partial<OrgCaller>) : {}), host: device }),
	});
	t.after(() => remote.close());

	const kitStateDir = join(f.dir, "kit-dispatch-state");
	const link = startRunnerLink({
		url: `ws://127.0.0.1:${remote.port}/runner`,
		tokenFile,
		host: "kit",
		log: quiet,
		retryMs: [50],
		workerControl: workerControlCommands({
			host: "kit",
			dispatchStateDir: kitStateDir,
			run: async () => JSON.stringify({ terminals: [] }),
		}),
	});
	t.after(() => link.close());

	for (let i = 0; i < 40 && !link.status().connected; i++) await new Promise((r) => setTimeout(r, 25));
	assert.equal(link.status().connected, true, "kit runner connected to bot");

	// Start a local host.sock on kit backed by the runner link.
	const kitSock = join(f.runtimeDir, "kit-host.sock");
	const kitHost = await startHost({
		socket: kitSock,
		engine: { edit: async () => { throw new Error("must not run local engine"); }, agenda: async () => "", stop() {} },
		expect: { configDir: f.configDir, protected: "feeds/asana.org" },
		lockFile: join(f.runtimeDir, "kit-host.lock"),
		log: quiet,
		link: { current: link },
	});
	t.after(() => kitHost.close());

	// 1. Call `org-edit todo` over host.sock -> /runner -> bot, preserving kit caller session identity.
	const sessionLink = "[[herdr:kit/claude:66666666-6666-4666-8666-666666666666@t42][claude@kit/2026-12-30T2105]]";
	const editReply = await hostRequest(kitSock, {
		op: "org",
		org: { action: "edit", args: ["todo", "projects/demo/demo.org", `id:${f.taskA}`, "LOOK", "--expect", "WORK", "--report", "Finished on kit via bot."] },
		caller: { host: "spoofed-host", worker: true, session: sessionLink },
	}, 30_000);
	assert.equal(editReply.ok, true);
	const demoText = readFileSync(f.demoOrg, "utf8");
	assert.match(demoText, /^\* LOOK Task A/m);
	assert.match(demoText, /Finished on kit via bot\./);
	assert.ok(demoText.includes(sessionLink), "caller session link from kit recorded in :SESSIONS: on bot");

	// Verify bot bound caller host to authenticated device 'kit' (ignoring spoofed-host) in the write journal.
	const entries = f.journal.list({ file: "projects/demo/demo.org", limit: 5 });
	assert.equal(entries[0]!.host, "kit");
	assert.equal(entries[0]!.session, sessionLink);

	// 2. Verify June's Dispatch on bot runs pause-task on bot after checking kit's worker via check-worker (zero Org writes on kit!).
	const botOrg = new Org(f.orgRoot, undefined, "UTC");
	const dispatch = new Dispatch(botOrg, f.config, undefined, f.commands, hub);
	const autoRead = await botOrg.read("projects/demo/demo.org", `id:${f.taskAuto}`);
	// First confirm pause-task refuses when kit has an active run state file.
	mkdirSync(kitStateDir, { recursive: true });
	writeFileSync(join(kitStateDir, `${f.taskAuto}.json`), JSON.stringify({ id: f.taskAuto, status: "running", terminal: "t7", session: "77777777-7777-4777-8777-777777777777" }));
	await assert.rejects(
		() => dispatch.pause({ file: "projects/demo/demo.org", heading: `id:${f.taskAuto}`, revision: autoRead.revision, note: "Need update.", key: "pause-1" }),
		/active or uncertain dispatcher state/,
	);
	// Clear kit's run state: now pause-task succeeds ON BOT without kit writing Org!
	rmSync(join(kitStateDir, `${f.taskAuto}.json`));
	const paused = await dispatch.pause({ file: "projects/demo/demo.org", heading: `id:${f.taskAuto}`, revision: autoRead.revision, note: "Need update.", key: "pause-1" });
	assert.equal(paused.state, "HOLD");
	assert.match(readFileSync(f.demoOrg, "utf8"), /^\* HOLD Queued Task/m);

	// 3. Direct POST /org fallback works when host.sock is absent, and fails closed when bot is down (zero local fallback!).
	const kitLocalOrg = join(f.dir, "kit-local-org");
	mkdirSync(join(kitLocalOrg, "projects/demo"), { recursive: true });
	const kitDemoCopy = join(kitLocalOrg, "projects/demo/demo.org");
	writeFileSync(kitDemoCopy, "* WORK Stale local copy\n");
	const kitEnv: NodeJS.ProcessEnv = {
		...process.env,
		HOME: f.dir,
		JUNE_DAEMON_HOST: "bot",
		JUNE_DAEMON_URL: `http://127.0.0.1:${remote.port}`,
		JUNE_RUNNER_TOKEN_FILE: tokenFile,
		JUNE_HOST_SOCKET: join(f.runtimeDir, "missing-host.sock"),
		JUNE_CONFIG_DIR: f.configDir,
	};
	const httpRead = (await sendOrgRequest({ action: "read", file: "projects/demo/demo.org" }, { host: "kit" }, { env: kitEnv })) as { text: string };
	assert.match(httpRead.text, /^\* HOLD Queued Task/m, "POST /org returns bot's authoritative copy, not kit's stale replica");

	// Shut down remote & runner link: kit MUST fail closed with zero local writes!
	await link.close();
	await remote.close();
	await assert.rejects(
		() => link.orgRequest({ action: "read", file: "projects/demo/demo.org" }),
		RunnerUnavailable,
	);
	await assert.rejects(
		() => sendOrgRequest(
			{ action: "edit", args: ["todo", "projects/demo/demo.org", `id:${f.taskB}`, "DONE"] },
			{ host: "kit" },
			{ env: kitEnv, timeoutMs: 2_000 },
		),
		/Cannot reach Org writer bot.*nothing was written locally/,
	);
	assert.equal(readFileSync(kitDemoCopy, "utf8"), "* WORK Stale local copy\n", "local replica untouched when bot is unreachable");
});

test("mid-flight disconnect rejects with RunnerLost so callers know delivery is uncertain", async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "jorg-drop-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const devices = new Devices(join(dir, "devices.json"));
	const { token } = devices.add("kit");
	const tokenFile = join(dir, "token");
	writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 });

	let releaseOrg!: () => void;
	const reachedBot = new Promise<void>((resolve) => {
		releaseOrg = resolve;
	});
	const hub = createRunnerHub({
		host: "bot",
		hosts: ["bot", "kit"],
		state: dir,
		log: quiet,
		pingMs: 1000,
		org: async () => {
			releaseOrg();
			return await new Promise(() => {}); // Hang until dropped
		},
	});
	t.after(() => hub.close());

	const remote = await startRemote({
		port: 0,
		devices,
		log: quiet,
		session: () => ({ handle() {}, close() {} }),
		runner: (hello, device, socket) => hub.accept(hello, device, socket),
	});
	t.after(() => remote.close());

	const link = startRunnerLink({
		url: `ws://127.0.0.1:${remote.port}/runner`,
		tokenFile,
		host: "kit",
		log: quiet,
		retryMs: [5000],
	});
	t.after(() => link.close());
	for (let i = 0; i < 40 && !link.status().connected; i++) await new Promise((r) => setTimeout(r, 25));
	assert.equal(link.status().connected, true);

	const inFlight = link.orgRequest({ action: "edit", args: ["todo", "demo.org", "Task", "DONE"] }, { host: "kit" }, 10_000);
	await reachedBot;
	// Drop the daemon abruptly mid-flight.
	hub.close();
	await assert.rejects(() => inFlight, RunnerLost);
});

test("monotonic write journal detects out-of-band writes and silent data loss across restart, while ignoring archived tasks", async (t) => {
	const f = makeFixture(t);
	const caller: OrgCaller = { host: "bot" };

	// Bot writes a state transition and a new task with an ID.
	await f.authority.handle({
		action: "edit",
		args: ["todo", "projects/demo/demo.org", `id:${f.taskA}`, "LOOK", "--expect", "WORK", "--report", "Important verified result."],
	}, caller);
	const beforeOob = readFileSync(f.demoOrg, "utf8");
	assert.equal(f.journal.verify(f.orgRoot).ok, true);
	assert.equal(f.journal.verify(f.orgRoot).outOfBand.length, 0);

	// Benign offline Emacs edit adding a user note: out-of-band is noted, zero silent data loss!
	writeFileSync(f.demoOrg, `${beforeOob}\n* TODO Jon's offline Emacs note\nAdded on plane.\n`);
	const benign = f.journal.verify(f.orgRoot);
	assert.equal(benign.ok, true, "benign offline Emacs edit has zero missing artifacts");
	assert.equal(benign.outOfBand.length, 1, "live drift detected");
	assert.equal(benign.missing.length, 0);

	// Simulate silent data loss: stale overwrite drops the bot-written State/LOGBOOK entry and taskA ID!
	writeFileSync(f.demoOrg, "#+TITLE: Demo\n\n* WORK Task B\n");
	// Re-open OrgJournal from disk (simulating bot daemon restart) and verify!
	const reopened = new OrgJournal(join(f.stateDir, "june.sqlite"));
	const loss = reopened.verify(f.orgRoot);
	assert.equal(loss.ok, false, "silent data loss detected after restart");
	assert.ok(loss.missing.some((m) => m.kind === "id" && m.value === f.taskA), "missing task ID reported");
	assert.ok(loss.missing.some((m) => m.kind === "state" && m.value.includes('State "LOOK"')), "missing State transition reported");

	// Restoring and archiving Task A cleanly to archive.org produces zero false positives.
	writeFileSync(f.demoOrg, beforeOob);
	await f.authority.handle({
		action: "edit",
		args: ["todo", "projects/demo/demo.org", `id:${f.taskA}`, "DONE", "--expect", "LOOK"],
	}, caller);
	await f.authority.handle({
		action: "edit",
		args: ["archive", "projects/demo/demo.org", `id:${f.taskA}`],
	}, caller);
	const afterArchive = reopened.verify(f.orgRoot);
	assert.equal(afterArchive.ok, true, "archived task moved to archive.org is not flagged as silent data loss");
});

test("non-bot write guards block direct writes to ~/org/**/*.org on kit/cog while allowing bot, reads, and routed commands", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "jorg-guard-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const orgRoot = join(dir, "org");
	mkdirSync(join(orgRoot, "projects/june"), { recursive: true });
	const ctxKit = { env: { HOME: dir, JUNE_DAEMON_HOST: "bot" }, here: "kit", orgRoot, cwd: dir, home: dir };
	const ctxBot = { env: { HOME: dir, JUNE_DAEMON_HOST: "bot" }, here: "bot", orgRoot, cwd: dir, home: dir };
	const ctxOff = { env: { HOME: dir, JUNE_DAEMON_HOST: "bot", JUNE_ORG_SINGLE_WRITER: "off" }, here: "kit", orgRoot, cwd: dir, home: dir };

	// File tool writes blocked on kit, allowed on bot, allowed when toggled off, allowed outside ~/org.
	assert.equal(checkFileWrite(join(orgRoot, "projects/june/june.org"), ctxKit).allowed, false);
	assert.equal(checkFileWrite("~/org/projects/june/notes.org", ctxKit).allowed, false);
	assert.equal(checkFileWrite(join(orgRoot, "projects/june/june.org"), ctxBot).allowed, true);
	assert.equal(checkFileWrite(join(orgRoot, "projects/june/june.org"), ctxOff).allowed, true);
	assert.equal(checkFileWrite(join(dir, "src/app.ts"), ctxKit).allowed, true);
	assert.equal(checkFileWrite(join(orgRoot, "projects/june/2026-12-30/shot.png"), ctxKit).allowed, true);

	// Shell writes blocked on kit, read-only and routed june org / org-edit / org-dispatch allowed.
	assert.equal(checkShellCommand(`python3 -c 'open("${orgRoot}/projects/june/june.org","w").write("x")'`, ctxKit).allowed, false);
	assert.equal(checkShellCommand(`sed -i 's/a/b/' ~/org/projects/june/june.org`, ctxKit).allowed, false);
	assert.equal(checkShellCommand(`echo hi >> ~/org/todo.org`, ctxKit).allowed, false);
	assert.equal(checkShellCommand(`cd ~/org/projects/june && python3 -c 'open("june.org","w")'`, ctxKit).allowed, false);
	assert.equal(checkShellCommand(`june org set-section projects/june/june.org id:abc Outcome --revision deadbeef --text hi`, ctxKit).allowed, true);
	assert.equal(checkShellCommand(`org-edit todo ~/org/projects/june/june.org id:abc DONE`, ctxKit).allowed, true);
	assert.equal(checkShellCommand(`rg "foo" ~/org/projects/june/june.org`, ctxKit).allowed, true);

	// Claude PreToolUse hook payload check.
	assert.equal(checkClaudeHook({ tool_name: "Edit", tool_input: { file_path: "~/org/projects/june/june.org" } }, ctxKit).allowed, false);
	assert.equal(checkClaudeHook({ tool_name: "Bash", tool_input: { command: "echo x > ~/org/todo.org" } }, ctxKit).allowed, false);
	assert.equal(checkClaudeHook({ tool_name: "Read", tool_input: { file_path: "~/org/projects/june/june.org" } }, ctxKit).allowed, true);
});

test("org-dispatch--edit refuses local Org disk writes on non-writer hosts", (t) => {
	const f = makeFixture(t);
	const before = readFileSync(f.demoOrg, "utf8");
	let failed = false;
	try {
		execFileSync(
			"emacs",
			[
				"-Q", "--batch",
				"-l", join(REPO, "org/dispatch/org-dispatch.el"),
				"--eval",
				`(org-dispatch--edit ${JSON.stringify(f.demoOrg)} ${JSON.stringify(f.taskA)} (lambda () (org-todo "DONE")))`,
			],
			{
				env: { ...f.env, ORG_DISPATCH_WRITER_HOST: "bot", JUNE_DAEMON_HOST: "bot" },
				encoding: "utf8",
				stdio: ["ignore", "pipe", "pipe"],
			},
		);
	} catch (error) {
		failed = true;
		assert.match(String((error as { stderr?: string }).stderr ?? ""), /refusing local Org write/);
	}
	assert.equal(failed, true, "non-writer host refuses local org-dispatch--edit save");
	assert.equal(readFileSync(f.demoOrg, "utf8"), before, "local file untouched after refusal");
});

test("Boards + LiveTags overlay + TaskEdits: overlaid WORK task edits cleanly against disk state and settles overlay", async (t) => {
	const f = makeFixture(t);
	// Set Task A to LOOK on disk first.
	await f.authority.handle({
		action: "edit",
		args: ["todo", "projects/demo/demo.org", `id:${f.taskA}`, "LOOK", "--expect", "WORK"],
	}, { host: "bot" });
	const diskBeforeOverlay = readFileSync(f.demoOrg, "utf8");

	let workerStatus: "idle" | "working" = "idle";
	const fakeHerdr = {
		hosts: () => ["kit"],
		agents: async () => [{ host: "kit", terminal: "t1", agent: "claude", status: workerStatus, task: f.taskA, session: "88888888-8888-4888-8888-888888888888" }],
		read: async () => "",
		load: async () => "",
		agySettings: async () => "",
		sessionEnds: async () => ({ said: new Map(), limits: new Map() }),
	} as unknown as import("../src/tools/herdr.ts").Herdr;

	const boards = new Boards({
		config: f.config,
		seenFile: join(f.stateDir, "seen.json"),
		log: quiet,
		herdr: fakeHerdr,
		org: f.worker,
		autoSettle: false,
		autoResume: false,
	});
	t.after(() => boards.stop());

	let now = 1000;
	const live = new LiveTags({
		boards,
		onOverlay: (o) => boards.setLiveOverlay(o),
		stateFile: join(f.stateDir, "live-overlay.json"),
		log: quiet,
		now: () => now,
	});
	await live.tick(0);
	workerStatus = "working";
	now += 1_000;
	await live.tick(0);
	now += 21_000;
	await live.tick(0);

	// Board shows Task A as WORK + :live: + liveFrom=LOOK, while disk file is 100% unchanged (still LOOK)!
	const shown = (await boards.agenda()).value.tasks[`id:${f.taskA}`]!;
	const disk = boards.diskTask(`id:${f.taskA}`)!;
	assert.equal(shown.state, "WORK");
	assert.equal(shown.liveFrom, "LOOK");
	assert.ok(shown.tags.includes("live"));
	assert.equal(disk.state, "LOOK");
	assert.equal(readFileSync(f.demoOrg, "utf8"), diskBeforeOverlay, "zero disk writes from LiveTags overlay");

	// User clicks Done from June's board while overlaid as WORK -> TaskEdits translates --expect to disk state LOOK!
	const edits = new TaskEdits(f.config, undefined, f.worker, f.dataDir, f.commands);
	await edits.apply(shown, { action: "state", state: "DONE", expect: "WORK" }, "board:1", disk);
	live.settle(`id:${f.taskA}`);
	await boards.refresh();
	assert.equal((await boards.agenda()).value.tasks[`id:${f.taskA}`]!.state, "DONE");
	assert.match(readFileSync(f.demoOrg, "utf8"), /^\* DONE Task A/m);
});

test("org-edit and org-dispatch finish wrappers route from non-bot hosts to bot and fail closed without local writes", async (t) => {
	const f = makeFixture(t);
	const devices = new Devices(join(f.stateDir, "devices.json"));
	const { token } = devices.add("kit");
	const tokenFile = join(f.stateDir, "kit-token");
	writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 });

	const remote = await startRemote({
		port: 0,
		devices,
		log: quiet,
		session: () => ({ handle() {}, close() {} }),
		org: (req, device, caller) => f.authority.handle(req as OrgRequest, { ...(caller && typeof caller === "object" ? (caller as Partial<OrgCaller>) : {}), host: device }),
	});
	t.after(() => remote.close());

	// Wrapper binary pointing ORG_EDIT_JUNE / ORG_DISPATCH_JUNE at this worktree's src/cli.ts.
	const binDir = join(f.dir, "bin");
	mkdirSync(binDir, { recursive: true });
	const juneBin = join(binDir, "june");
	writeFileSync(
		juneBin,
		`#!/bin/sh\nexec ${JSON.stringify(process.execPath)} --disable-warning=ExperimentalWarning ${JSON.stringify(join(REPO, "src/cli.ts"))} "$@"\n`,
		{ mode: 0o755 },
	);

	// Separate stale replica and runtime dir on "kit" to prove wrappers never write locally
	// and never share bot's local XDG_RUNTIME_DIR flock.
	const kitOrg = join(f.dir, "kit-org");
	const kitState = join(f.dir, "kit-state");
	const kitRuntime = join(f.dir, "kit-run");
	mkdirSync(join(kitOrg, "projects/demo"), { recursive: true });
	mkdirSync(join(kitState, "org-dispatch"), { recursive: true });
	mkdirSync(kitRuntime, { recursive: true, mode: 0o700 });
	const kitDemo = join(kitOrg, "projects/demo/demo.org");
	writeFileSync(kitDemo, "* WORK Local kit replica that must never be touched\n");
	const runFile = join(kitState, "org-dispatch", `${f.taskB}.json`);
	writeFileSync(runFile, JSON.stringify({
		id: f.taskB, file: kitDemo, heading: "Task B", agent: "pi", host: "kit",
		terminal: "t77", session: "99999999-9999-4999-8999-999999999999", status: "running",
	}));

	const remoteEnv: NodeJS.ProcessEnv = {
		...process.env,
		HOME: f.dir,
		XDG_STATE_HOME: kitState,
		XDG_RUNTIME_DIR: kitRuntime,
		JUNE_CONFIG_DIR: f.configDir,
		JUNE_DAEMON_HOST: "bot",
		JUNE_DAEMON_URL: `http://127.0.0.1:${remote.port}`,
		JUNE_RUNNER_TOKEN_FILE: tokenFile,
		JUNE_HOST_SOCKET: join(kitRuntime, "no-host.sock"),
		ORG_EDIT_JUNE: juneBin,
		ORG_DISPATCH_JUNE: juneBin,
		ORG_DISPATCH_ROOT: kitOrg,
		HC_TERMINAL_ID: "t77",
		PI_SESSION_ID: "99999999-9999-4999-8999-999999999999",
		ORG_EDIT_SESSION: "[[herdr:kit/pi:99999999-9999-4999-8999-999999999999@t77][pi@kit/2026-12-30T2110]]",
	};

	// 1. org-edit todo routes through june org edit -> bot, updating bot's Org + linking session, leaving kit's replica untouched!
	await execFileAsync("bash", [join(REPO, "org/edit/org-edit"), "todo", "projects/demo/demo.org", `id:${f.taskA}`, "HOLD", "--expect", "WORK", "--report", "Waiting from kit wrapper."], {
		env: remoteEnv,
		encoding: "utf8",
	});
	const botAfterEdit = readFileSync(f.demoOrg, "utf8");
	assert.match(botAfterEdit, /^\* HOLD Task A/m);
	assert.match(botAfterEdit, /Waiting from kit wrapper\./);
	assert.ok(botAfterEdit.includes("herdr:kit/pi:99999999-9999-4999-8999-999999999999@t77"));
	assert.equal(readFileSync(kitDemo, "utf8"), "* WORK Local kit replica that must never be touched\n");

	// 2. org-dispatch finish routes through june org dispatch finish -> bot, leaving kit's replica untouched and marking kit run finished!
	const { stdout: finishOut } = await execFileAsync("bash", [join(REPO, "org/dispatch/org-dispatch"), "finish", f.taskB, "LOOK", "Done from kit.", "--report", "Finished Task B remotely."], {
		env: remoteEnv,
		encoding: "utf8",
	});
	assert.match(finishOut, /is now LOOK/);
	assert.match(readFileSync(f.demoOrg, "utf8"), /^\* LOOK Task B/m);
	assert.match(readFileSync(f.demoOrg, "utf8"), /Finished Task B remotely\./);
	assert.equal(JSON.parse(readFileSync(runFile, "utf8")).status, "finished");
	assert.equal(readFileSync(kitDemo, "utf8"), "* WORK Local kit replica that must never be touched\n");

	// 3. Wrong terminal is refused locally BEFORE reaching bot!
	writeFileSync(runFile, JSON.stringify({
		id: f.taskB, file: kitDemo, heading: "Task B", agent: "pi", host: "kit",
		terminal: "t88", session: "99999999-9999-4999-8999-999999999999", status: "running",
	}));
	let wrongTerm = false;
	try {
		await execFileAsync("bash", [join(REPO, "org/dispatch/org-dispatch"), "finish", f.taskB, "DONE", "Should fail."], {
			env: remoteEnv,
			encoding: "utf8",
		});
	} catch (error) {
		wrongTerm = true;
		assert.match(String((error as { stderr?: string }).stderr ?? ""), /not the task['’]s current dispatcher terminal/);
	}
	assert.equal(wrongTerm, true);

	// 4. When bot is down, org-edit fails closed with exit 3 and zero local writes!
	await remote.close();
	let exitCode = 0;
	try {
		await execFileAsync("bash", [join(REPO, "org/edit/org-edit"), "todo", "projects/demo/demo.org", `id:${f.taskA}`, "DONE"], {
			env: remoteEnv,
			encoding: "utf8",
		});
	} catch (error) {
		exitCode = (error as { code?: number }).code ?? 1;
		assert.match(String((error as { stderr?: string }).stderr ?? ""), /nothing was written locally/);
	}
	assert.equal(exitCode, 3);
	assert.equal(readFileSync(kitDemo, "utf8"), "* WORK Local kit replica that must never be touched\n");
});

test("remote stop-task parks on bot, interrupts on kit via stop-worker with zero Org writes on kit, and confirms on bot", async (t) => {
	const f = makeFixture(t);
	const devices = new Devices(join(f.stateDir, "devices.json"));
	const { token } = devices.add("kit");
	const tokenFile = join(f.stateDir, "kit-token");
	writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 });

	const kitStateDir = join(f.dir, "kit-stop-state");
	mkdirSync(kitStateDir, { recursive: true });
	const runFile = join(kitStateDir, `${f.taskA}.json`);
	const session = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
	writeFileSync(runFile, JSON.stringify({
		id: f.taskA, file: "projects/demo/demo.org", heading: "Task A", agent: "pi", host: "kit",
		terminal: "t55", session, status: "running",
	}));

	let interruptCalled = 0;
	const hub = createRunnerHub({
		host: "bot",
		hosts: ["bot", "kit"],
		state: f.stateDir,
		log: quiet,
		pingMs: 1000,
	});
	t.after(() => hub.close());

	const remote = await startRemote({
		port: 0,
		devices,
		log: quiet,
		session: () => ({ handle() {}, close() {} }),
		runner: (hello, device, socket) => hub.accept(hello, device, socket),
	});
	t.after(() => remote.close());

	const baseControl = workerControlCommands({
		host: "kit",
		dispatchStateDir: kitStateDir,
		run: async (argv) => {
			if (argv[0] === "emacs") {
				interruptCalled++;
				return "interrupted\n";
			}
			return JSON.stringify({ terminals: [] });
		},
	});
	const link = startRunnerLink({
		url: `ws://127.0.0.1:${remote.port}/runner`,
		tokenFile,
		host: "kit",
		log: quiet,
		retryMs: [50],
		workerControl: baseControl,
	});
	t.after(() => link.close());
	for (let i = 0; i < 40 && !link.status().connected; i++) await new Promise((r) => setTimeout(r, 25));
	assert.equal(link.status().connected, true);

	const botOrg = new Org(f.orgRoot, undefined, "UTC");
	const dispatch = new Dispatch(botOrg, f.config, undefined, f.commands, hub);
	const read = await botOrg.read("projects/demo/demo.org", `id:${f.taskA}`);
	const stopped = await dispatch.stop({
		file: "projects/demo/demo.org",
		heading: `id:${f.taskA}`,
		revision: read.revision,
		note: "Jon asked to stop it.",
		key: "stop-req-1",
	});
	assert.equal(stopped.stopped, true);
	assert.equal(stopped.state, "HOLD");
	assert.equal(stopped.outcome, "interrupted");
	assert.equal(interruptCalled, 1);
	assert.equal(JSON.parse(readFileSync(runFile, "utf8")).status, "stopped");
	const demoAfter = readFileSync(f.demoOrg, "utf8");
	assert.match(demoAfter, /^\* HOLD Task A/m);
	assert.match(demoAfter, /:JUNE_STOP_REQUEST: stop-req-1/);
	assert.match(demoAfter, /:JUNE_STOPPED: stop-req-1/);
});
