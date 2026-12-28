// The runner channel (Migration Step 6) between two isolated host fixtures: "kit" runs the daemon's WebSocket listener
// and June's Dispatch, "cog" runs a runner link whose commands run the real org-edit against cog's own copy of Org.
// Each host has its own Org root, state, runtime and hc stub; nothing reaches a real host, service or Org file.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { WebSocket } from "ws";
import { savedQuotas, save } from "../src/accounts.ts";
import { taskOwnerHost } from "../src/clankers.ts";
import { Devices } from "../src/devices.ts";
import { hostRequest, startHost } from "../src/host.ts";
import { startRemote } from "../src/remote.ts";
import { ownerCommands, runnerUrl, startRunnerLink } from "../src/runner-link.ts";
import { createRunnerHub, NOT_A_RUNNER, RunnerLost, RunnerUnavailable } from "../src/runners.ts";
import { appendRunEvent, mirrorFile, mirrorRunEvents, readRunLog, runLogFile } from "../src/runlog.ts";
import type { Logger } from "../src/runtime.ts";
import { clankerCards, Dispatch } from "../src/tools/dispatch.ts";
import type { Herdr } from "../src/tools/herdr.ts";
import { OrgWrites } from "../src/tools/write.ts";
import { Org } from "../src/tools/org.ts";
import { tempDir, testConfig, until } from "./helpers.ts";

const hasEmacs = (() => {
	try {
		execFileSync("emacs", ["--version"], { stdio: "ignore" });
		return true;
	} catch {
		return false;
	}
})();
const ORG_EDIT = fileURLToPath(new URL("../org/edit/org-edit", import.meta.url));
const FILE = "projects/portal/portal.org";
const SESSION = "01a1176c-3aa6-7717-a4c6-eaa0aa0a0833";
const idleHerdr = { agents: async () => [] } as unknown as Herdr;

/** A queued (or STATE) task that cog's dispatcher owns, with a prerequisite to drop and one to keep. */
const cogTask = (state = "AUTO", host = "cog") => `#+TITLE: Portal

* ${state} Existing thread
SCHEDULED: <2036-11-20 Thu 23:38>
:PROPERTIES:
:ID: resume123
:HOST: ${host}
:AGENT: claude
:DEPENDS: id:drop id:keep
:END:
:SESSIONS:
- [[herdr:${host}/claude:${SESSION}@w9:p1][old run]]
:END:
Keep this scope. Wait for Drop before making art.

** Dialog
- Jon [2026-11-07 Sat 22:00] Wait for Drop.

* TODO Keep
:PROPERTIES:
:ID: keep
:END:
* TODO Drop
:PROPERTIES:
:ID: drop
:END:
`;

type Line = { level: string; event: string; fields?: Record<string, unknown> };
const logger = (lines: Line[] = []): Logger & { lines: Line[] } => {
	const at = (level: string) => (event: string, fields?: Record<string, unknown>) => void lines.push({ level, event, ...(fields ? { fields } : {}) });
	return { lines, debug: at("debug"), info: at("info"), warn: at("warn"), error: at("error") } as unknown as Logger & { lines: Line[] };
};

/** One host: its own Org copy, agenda init, state, runtime and an hc stub, with org-edit run as that host. */
async function host(dir: string, name: string) {
	const root = join(dir, name, "org");
	const project = join(root, FILE);
	await mkdir(join(root, "projects/portal"), { recursive: true });
	const bin = join(dir, name, "bin");
	await mkdir(bin, { recursive: true });
	await writeFile(join(bin, "hc"), '#!/bin/sh\nprintf \'%s\\n\' \'{"terminals":[]}\'\n', { mode: 0o755 });
	const runtime = join(dir, name, "runtime");
	await mkdir(runtime, { recursive: true });
	const init = join(dir, name, "init.el");
	await writeFile(init, `(require 'org)\n(setq org-agenda-files (list ${JSON.stringify(project)}))\n`);
	const state = join(dir, name, "state");
	await writeFile(join(dir, name, "agenda"), `${project}\n`);
	const env = {
		...process.env, HC_TERMINAL_ID: undefined, HOME: join(dir, name), PATH: `${bin}:${process.env.PATH}`, ORG_DISPATCH_HOST: name, ORG_DISPATCH_ROOT: root,
		ORG_DISPATCH_HOSTS: "kit cog", ORG_DISPATCH_EMACS_INIT: init, ORG_EDIT_EL: fileURLToPath(new URL("../org/edit/org-edit.el", import.meta.url)),
		ORG_DISPATCH_EL: fileURLToPath(new URL("../org/dispatch/org-dispatch.el", import.meta.url)),
		XDG_STATE_HOME: state, XDG_CONFIG_HOME: join(dir, name, "config"), XDG_RUNTIME_DIR: runtime, JUNE_CONFIG_DIR: join(dir, name, "config", "june"),
	};
	const calls: string[][] = [];
	const run = async (argv: readonly string[]) => {
		calls.push([...argv]);
		return execFileSync("bash", [ORG_EDIT, ...argv.slice(1)], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env });
	};
	const base = testConfig(dir);
	const config = { ...base, org: { root, agendaFiles: join(dir, name, "agenda"), people: join(root, "people.org") }, dispatch: { hosts: ["kit", "cog"], host: "kit", agents: ["pi", "claude"] }, herdr: { ...base.herdr, host: name } };
	const org = new Org(root);
	const revision = async () => (await org.read(FILE, "id:resume123")).revision;
	return { name, root, project, bin, runtime, state, env, calls, run, config, org, revision };
}

/** kit's daemon side (listener, hub and Dispatch) and cog's runner (link and owner commands), each on its own fixture. */
async function twoHosts(options: { commands?: boolean; quota?: (refresh: boolean) => Promise<unknown[]> } = {}) {
	const tmp = await tempDir();
	const kit = await host(tmp.dir, "kit");
	const cog = await host(tmp.dir, "cog");
	const devices = new Devices(join(kit.state, "devices.json"));
	const tokens = Object.fromEntries(["cog", "kit", "gem"].map((n) => [n, devices.add(n).token]));
	const tokenFile = join(cog.state, "token");
	await mkdir(cog.state, { recursive: true });
	await writeFile(tokenFile, `${tokens.cog}\n`);
	const kitLog = logger();
	const quotaCalls: boolean[] = [];
	const hub = createRunnerHub({ host: "kit", hosts: ["kit", "cog"], state: kit.state, log: kitLog, pingMs: 1_000, quota: options.quota ?? (async (refresh) => (quotaCalls.push(refresh), [{ provider: "openai", number: 1, windows: [], fetched: Date.now() / 1000, refresh }])) });
	const remote = await startRemote({ port: 0, devices, log: kitLog, session: () => ({ handle() {}, close() {} }), runner: (hello, device, socket) => hub.accept(hello, device, socket), helloMs: 2_000, pingMs: 60_000 });
	const kitDispatch = new Dispatch(kit.org, kit.config, kit.run, undefined, hub);
	const cogDispatch = new Dispatch(cog.org, cog.config, cog.run);
	const commands = ownerCommands({
		dispatch: { updateTask: (r) => cogDispatch.updateTask(r), stop: (r) => cogDispatch.stop(r), pause: (r) => cogDispatch.pause(r), reassign: (r) => cogDispatch.reassign(r), reschedule: (r) => cogDispatch.reschedule(r), removeDependencies: (r) => cogDispatch.removeDependencies(r, idleHerdr) },
		read: (file, heading) => cog.org.read(file, heading),
		host: "cog",
		defaultHost: "kit",
		ownerHost: (text, file) => taskOwnerHost({
			text,
			file: isAbsolute(file) ? file : join(cog.config.org.root, file),
			cards: clankerCards(cog.config),
			allowedHosts: cog.config.dispatch.hosts,
			defaultHost: "kit",
		}),
	});
	const cogLog = logger();
	const url = `ws://127.0.0.1:${remote.port}/runner`;
	const connect = () => startRunnerLink({ url, tokenFile, host: "cog", health: async () => ({ pass: { at: 123, ok: true } }), log: cogLog, runLog: runLogFile(cog.state), quotaFile: join(cog.state, "quota.json"), ...(options.commands === false ? {} : { commands }), retryMs: [50], runLogMs: 50 });
	let link = connect();
	/** Syncthing, by hand: copy cog's file over kit's. */
	const sync = () => copyFile(cog.project, kit.project);
	const write = async (text: string) => {
		await writeFile(cog.project, text);
		await writeFile(kit.project, text);
	};
	await until(async () => hub.connected("cog") !== undefined, 5_000);
	return {
		tmp, kit, cog, devices, tokens, hub, remote, kitDispatch, cogDispatch, commands, kitLog, cogLog, quotaCalls, url, tokenFile, sync, write,
		get link() {
			return link;
		},
		async reconnect() {
			await link.close();
			await until(async () => hub.connected("cog") === undefined, 5_000);
			link = connect();
			await until(async () => hub.connected("cog") !== undefined, 5_000);
		},
		async cleanup() {
			await link.close();
			hub.close();
			await remote.close();
			await tmp.cleanup();
		},
	};
}

const base = { file: FILE, heading: "id:resume123", key: "inst:remote1" };

test("only the owner changes a paused task's Scope, under the same revision and replay guards", { skip: !hasEmacs }, async (t) => {
	const f = await twoHosts();
	t.after(f.cleanup);
	const writes = new OrgWrites(f.kit.org, f.kit.config, f.kit.run, undefined, undefined, f.hub);
	const before = cogTask("HOLD").replace(/:SESSIONS:[\s\S]*?:END:\n/, "");
	await f.write(before);
	const request = { ...base, revision: await f.kit.revision(), note: "Correct the brief.", scope: "Check access.\n- Keep permissions.", title: "Verify access" };
	const result = await writes.updateTask(request);
	assert.deepEqual([result.state, result.written, result.host, result.via], ["HOLD", true, "cog", "runner"]);
	const after = await readFile(f.cog.project, "utf8");
	assert.match(after, /^\* HOLD Verify access\nSCHEDULED:/m);
	assert.ok(after.includes("** Scope\n" + request.scope));
	assert.match(after, /Previous content .*Keep this scope/);
	assert.match(after, /^:DEPENDS: id:drop id:keep$/m);
	assert.equal((await writes.updateTask(request)).written, false);
	await assert.rejects(writes.updateTask({ ...request, scope: "Other." }), /key reused with different content/);
	await assert.rejects(writes.updateTask({ ...request, key: "inst:stale" }), /cog: [\s\S]*revision changed/);
	assert.equal(await readFile(f.cog.project, "utf8"), after);
	assert.equal(await readFile(f.kit.project, "utf8"), before);
	await f.write(cogTask());
	await assert.rejects(writes.updateTask({ ...request, revision: await f.kit.revision(), key: "inst:queued" }), /pause a queued task/);
	assert.equal(await readFile(f.cog.project, "utf8"), cogTask());
	assert.deepEqual(f.kit.calls, []);
});

test("a queued cog task is reassigned, rescheduled and freed of a prerequisite by cog's runner, in cog's copy alone", { skip: !hasEmacs }, async (t) => {
	const f = await twoHosts();
	t.after(f.cleanup);
	await f.write(cogTask());
	const before = await readFile(f.kit.project, "utf8");

	const reassigned = await f.kitDispatch.reassign({ ...base, revision: await f.kit.revision(), agents: ["pi"], note: "Jon asked for pi instead." });
	assert.deepEqual([reassigned.state, reassigned.agents, reassigned.written, reassigned.host, reassigned.via], ["AUTO", ["pi"], true, "cog", "runner"]);
	assert.match(await readFile(f.cog.project, "utf8"), /^:AGENTS: *pi$/m);
	assert.equal(await readFile(f.kit.project, "utf8"), before, "kit's synced copy is never written");
	assert.deepEqual(f.kit.calls, [], "kit runs no org-edit for a cog task");
	assert.equal(f.cog.calls[0]![1], "reassign-task");

	// The same request again (a tool replay) is recognised by cog's org-edit and writes nothing.
	await f.sync();
	const replay = await f.kitDispatch.reassign({ ...base, revision: (await f.cog.revision()), agents: ["pi"], note: "Jon asked for pi instead." });
	assert.equal(replay.written, false);

	// A read older than cog's copy is refused there, and nothing changes.
	await writeFile(f.kit.project, before);
	const stale = await f.kit.revision();
	const cogText = await readFile(f.cog.project, "utf8");
	await assert.rejects(f.kitDispatch.reschedule({ ...base, key: "inst:remote2", revision: stale, scheduled: "2036-11-20 11:38", note: "Jon meant the morning." }), /cog: [\s\S]*revision changed/);
	assert.equal(await readFile(f.cog.project, "utf8"), cogText);

	await f.sync();
	const moved = await f.kitDispatch.reschedule({ ...base, key: "inst:remote2", revision: await f.kit.revision(), scheduled: "2036-11-20 11:38", note: "Jon meant the morning." });
	assert.deepEqual([moved.state, moved.scheduled, moved.written, moved.host], ["AUTO", "<2036-11-20 Thu 11:38>", true, "cog"]);

	await f.sync();
	const removed = await f.kitDispatch.removeDependencies({ ...base, key: "inst:remote3", expected: "AUTO", revision: await f.kit.revision(), remove: ["id:drop"], note: "Jon asked to drop Drop and lift its Dialog wait." }, idleHerdr);
	assert.deepEqual([removed.state, removed.depends, removed.host], ["HOLD", ["id:keep"], "cog"]);
	const after = await readFile(f.cog.project, "utf8");
	assert.match(after, /^\* HOLD Existing thread$/m, "removing a gate never launches work");
	assert.match(after, /^:DEPENDS: *id:keep$/m);
	assert.deepEqual(f.kit.calls, []);
	assert.ok(f.kitLog.lines.filter((l) => l.event === "runner_command").length >= 4);
});

test("a stop for a running cog task interrupts exactly its labelled worker on cog, once, and parks it there", { skip: !hasEmacs }, async (t) => {
	const f = await twoHosts();
	t.after(f.cleanup);
	await f.write(cogTask("WORK"));
	const stateDir = join(f.cog.state, "org-dispatch");
	await mkdir(stateDir, { recursive: true });
	const stateFile = join(stateDir, "resume123.json");
	await writeFile(stateFile, JSON.stringify({ id: "resume123", file: f.cog.project, heading: "Existing thread", dir: f.tmp.dir, status: "running", agent: "claude", host: "cog", terminal: "t1", run: "run-1", session: SESSION }));
	const statusFile = join(f.tmp.dir, "status");
	const callsFile = join(f.tmp.dir, "hc-calls");
	await writeFile(statusFile, "working\n");
	await writeFile(join(f.cog.bin, "hc"), `#!/bin/sh
set -eu
read -r status < ${JSON.stringify(statusFile)}
case "$1 $*" in
  "ls "*org.session=${SESSION}*) printf '{"terminals":[{"address":"t1","state":"live","status":"%s"}]}\\n' "$status";;
  "get "*) printf '{"address":"t1","state":"live","status":{"state":"%s"},"labels":{"org.task":"resume123","org.run":"run-1","org.agent":"claude","org.session":"${SESSION}"}}\\n' "$status";;
  "interrupt "*)
    grep -q '^\\* HOLD ' ${JSON.stringify(f.cog.project)}
    printf '%s\\n' "$*" >> ${JSON.stringify(callsFile)}
    printf 'idle\\n' > ${JSON.stringify(statusFile)}
    printf '{"outcome":"stopped"}\\n';;
  *) exit 66;;
esac
`, { mode: 0o755 });
	// kit's hc would answer for a kit session; it must never be asked.
	await writeFile(join(f.kit.bin, "hc"), "#!/bin/sh\nexit 99\n", { mode: 0o755 });
	const stop = { ...base, key: "inst:stop1", note: "Jon asked to stop it." };
	await assert.rejects(f.kitDispatch.stop({ ...stop, revision: "0".repeat(64) }), /cog: [\s\S]*revision changed/);
	assert.equal(existsSync(callsFile), false, "a stale stop touches no worker");
	const result = await f.kitDispatch.stop({ ...stop, revision: await f.kit.revision() });
	assert.deepEqual([result.state, result.stopped, result.replay, result.host], ["HOLD", true, false, "cog"]);
	assert.equal((await readFile(callsFile, "utf8")).trim(), "interrupt --json t1", "one stop key, to exactly the run's terminal on cog");
	assert.match(await readFile(f.cog.project, "utf8"), /^\* HOLD Existing thread$/m);
	assert.match(await readFile(f.kit.project, "utf8"), /^\* WORK Existing thread$/m, "kit's copy waits for Syncthing");
	assert.equal(JSON.parse(await readFile(stateFile, "utf8")).status, "stopped");
	// A replay of the same stop is recognised on cog and sends nothing.
	const again = await f.kitDispatch.stop({ ...stop, revision: await f.kit.revision() });
	assert.equal(again.replay, true);
	assert.equal((await readFile(callsFile, "utf8")).trim().split("\n").length, 1);
	assert.deepEqual(f.kit.calls, []);
});

test("with cog disconnected, asleep or older, every command is refused with nothing sent or changed anywhere", { skip: !hasEmacs }, async (t) => {
	const f = await twoHosts();
	t.after(f.cleanup);
	await f.write(cogTask());
	const text = await readFile(f.cog.project, "utf8");
	const revision = await f.kit.revision();
	const all = () => [
		() => f.kitDispatch.updateTask({ ...base, revision, title: "New title", note: "Rename it." }),
		() => f.kitDispatch.reassign({ ...base, revision, agents: ["pi"], note: "Jon asked for pi." }),
		() => f.kitDispatch.reschedule({ ...base, revision, scheduled: "2036-11-20 11:38", note: "Morning." }),
		() => f.kitDispatch.removeDependencies({ ...base, expected: "AUTO", revision, remove: ["id:drop"], note: "Drop Drop." }, idleHerdr),
		() => f.kitDispatch.stop({ ...base, revision, note: "Stop it." }),
		() => f.kitDispatch.pause({ ...base, revision, note: "Pause it." }),
	];
	await f.link.close();
	await until(async () => f.hub.connected("cog") === undefined, 5_000);
	for (const attempt of all()) await assert.rejects(attempt(), /cog's runner is not connected.*Nothing was sent or changed.*only cog may change it: do not apply this to this host's copy, queue it for later or retry it on a timer/);

	// Asleep: a connection that looks open but answers no ping.
	const sleeper = new WebSocket(f.url, { autoPong: false });
	await new Promise<void>((resolve) => sleeper.on("open", () => resolve()));
	sleeper.send(JSON.stringify({ op: "hello", protocol: 1, runnerProtocol: 1, token: f.tokens.cog, runner: { host: "cog", capabilities: ["reassign-task", "stop-task", "reschedule-task", "remove-dependencies"] } }));
	let commanded = 0;
	sleeper.on("message", (data) => {
		if (JSON.parse(String(data)).type === "command") commanded++;
	});
	await until(async () => f.hub.connected("cog") !== undefined, 5_000);
	await assert.rejects(f.kitDispatch.reassign({ ...base, revision, agents: ["pi"], note: "Jon asked for pi." }), /cog did not answer within 1 s; it may be asleep\. Nothing was sent or changed/);
	assert.equal(commanded, 0);
	assert.equal(f.hub.connected("cog"), undefined, "an unanswered ping drops the connection");
	sleeper.terminate();

	// An older June on cog: connected, but without the commands.
	const old = new WebSocket(f.url);
	await new Promise<void>((resolve) => old.on("open", () => resolve()));
	old.send(JSON.stringify({ op: "hello", protocol: 1, runnerProtocol: 1, token: f.tokens.cog, runner: { host: "cog", capabilities: ["run-log"] } }));
	await until(async () => f.hub.connected("cog") !== undefined, 5_000);
	for (const attempt of all()) await assert.rejects(attempt(), /cog's runner does not support .* \(its June is older\)\. Nothing was sent or changed/);
	old.terminate();

	assert.equal(await readFile(f.cog.project, "utf8"), text);
	assert.equal(await readFile(f.kit.project, "utf8"), text);
	assert.deepEqual([f.kit.calls, f.cog.calls], [[], []]);
});

test("a command whose answer is lost is reported as uncertain and never sent again or applied on kit", async (t) => {
	const f = await twoHosts({ commands: false });
	t.after(f.cleanup);
	await f.write(cogTask());
	await f.link.close();
	await until(async () => f.hub.connected("cog") === undefined, 5_000);
	const runner = new WebSocket(f.url);
	await new Promise<void>((resolve) => runner.on("open", () => resolve()));
	const received: unknown[] = [];
	runner.on("message", (data) => {
		const value = JSON.parse(String(data));
		if (value.type !== "command") return;
		received.push(value);
		// Takes it, then the network goes before any answer.
		runner.terminate();
	});
	runner.send(JSON.stringify({ op: "hello", protocol: 1, runnerProtocol: 1, token: f.tokens.cog, runner: { host: "cog", capabilities: ["reassign-task"] } }));
	await until(async () => f.hub.connected("cog") !== undefined, 5_000);
	const text = await readFile(f.kit.project, "utf8");
	await assert.rejects(f.kitDispatch.reassign({ ...base, revision: await f.kit.revision(), agents: ["pi"], note: "Jon asked for pi." }),
		/may or may not have been applied there\. Do not send it again blindly: read the task again once cog's copy has synced/);
	assert.equal(received.length, 1, "sent once, never resent");
	assert.equal(await readFile(f.kit.project, "utf8"), text);
	assert.deepEqual(f.kit.calls, []);
	// And at the hub, the same as a typed error.
	const again = new WebSocket(f.url);
	await new Promise<void>((resolve) => again.on("open", () => resolve()));
	again.on("message", (data) => {
		if (JSON.parse(String(data)).type === "command") again.close();
	});
	again.send(JSON.stringify({ op: "hello", protocol: 1, runnerProtocol: 1, token: f.tokens.cog, runner: { host: "cog", capabilities: ["stop-task"] } }));
	await until(async () => f.hub.connected("cog") !== undefined, 5_000);
	await assert.rejects(f.hub.command("cog", "stop-task", {}), RunnerLost);
	await assert.rejects(f.hub.command("lux", "stop-task", {}), RunnerUnavailable);
});

test("only the paired device of a runner host's own name may be its runner; others are refused before anything is asked", async (t) => {
	const f = await twoHosts();
	t.after(f.cleanup);
	const attempt = (hello: Record<string, unknown>) => new Promise<{ code: number; frames: unknown[] }>((resolve) => {
		const ws = new WebSocket(f.url);
		const frames: unknown[] = [];
		ws.on("message", (data) => frames.push(JSON.parse(String(data))));
		ws.on("open", () => ws.send(JSON.stringify({ op: "hello", protocol: 1, runnerProtocol: 1, ...hello })));
		ws.on("close", (code) => resolve({ code, frames }));
	});
	const before = f.hub.connected("cog")!.since;
	const wrong = await attempt({ token: "not-a-token", runner: { host: "cog", capabilities: ["stop-task"] } });
	assert.deepEqual([wrong.code, wrong.frames], [4401, []], "a bad token is closed with no frame and no welcome");
	assert.equal((await attempt({ token: f.tokens.gem, runner: { host: "cog" } })).code, NOT_A_RUNNER, "a phone cannot claim cog");
	assert.equal((await attempt({ token: f.tokens.gem, runner: { host: "gem" } })).code, NOT_A_RUNNER, "gem is no dispatch host");
	assert.equal((await attempt({ token: f.tokens.kit, runner: { host: "kit" } })).code, NOT_A_RUNNER, "the daemon's own host has no runner here");
	assert.equal((await attempt({ token: f.tokens.cog, runner: { host: "cog" }, runnerProtocol: 99 })).code, NOT_A_RUNNER);
	assert.equal(f.hub.connected("cog")!.since, before, "the real runner kept its connection");
	// The client protocol's socket carries no runner commands at all.
	assert.equal(f.hub.status().length, 1);

	// The owner's checks: only the supported commands and their own fields, and only for a task its copy says is its own.
	await assert.rejects(f.commands("reassign-task", { ...base, revision: "x", note: "n", agents: ["pi"], argv: ["rm"] }), /takes no field argv/);
	await assert.rejects(f.commands("stop-task", { ...base, heading: "Existing thread", revision: "x", note: "n" }), /id:UUID/);
	const update = { ...base, revision: "a".repeat(64), note: "Change it.", scope: "Check access." };
	await assert.rejects(f.commands("update-task", { ...update, state: "AUTO" }), /takes no field state/);
	await assert.rejects(f.commands("update-task", { ...update, heading: "Existing thread" }), /id:UUID/);
	await assert.rejects(f.commands("exec" as never, {}), /not a runner command: exec/);
	await f.write(cogTask("AUTO", "kit"));
	await assert.rejects(f.commands("update-task", update), /cannot prove it owns it/);
	await assert.rejects(f.commands("reassign-task", { ...base, revision: "x", note: "n", agents: ["pi"] }), /cog's copy of the task says it runs on kit, so cog cannot prove it owns it; nothing was changed/);
	await assert.rejects(f.commands("reassign-task", { ...base, heading: "id:missing1", revision: "x", note: "n", agents: ["pi"] }), /cog cannot read the task in its own copy of Org/);
});

test("kit's own tasks keep the local path unchanged with the runner channel present", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const root = join(tmp.dir, "org");
	await mkdir(join(root, "projects/portal"), { recursive: true });
	await writeFile(join(root, FILE), cogTask("AUTO", "kit"));
	await writeFile(join(tmp.dir, "agenda"), `${join(root, FILE)}\n`);
	const base0 = testConfig(tmp.dir);
	const config = { ...base0, org: { ...base0.org, root }, dispatch: { hosts: ["kit", "cog"], host: "kit", agents: ["pi", "claude"] } };
	const sent: string[] = [];
	const hub = { command: async (host: string, op: string) => (sent.push(`${host} ${op}`), {}) };
	const calls: string[][] = [];
	const dispatch = new Dispatch(new Org(root), config, async (argv) => {
		calls.push([...argv]);
		return JSON.stringify({ id: "resume123", state: "AUTO", agents: ["pi"], scheduled: "<2036-11-20 Thu 11:38>", written: true });
	}, undefined, hub);
	const revision = (await new Org(root).read(FILE, "id:resume123")).revision;
	const result = await dispatch.reassign({ ...base, revision, agents: ["pi"], note: "Jon asked for pi." });
	assert.equal((result as { via?: string }).via, undefined);
	await dispatch.reschedule({ ...base, revision, scheduled: "2036-11-20 11:38", note: "Morning." });
	assert.deepEqual(calls.map((c) => c[1]), ["reassign-task", "reschedule-task"]);
	assert.deepEqual(sent, [], "nothing goes to a runner for kit's own task");
	// A task this host cannot read keeps its old error path too.
	await assert.rejects(dispatch.reschedule({ ...base, heading: "id:nothere1", revision, scheduled: "2036-11-20 11:38", note: "Morning." }));
	assert.deepEqual(sent, []);
	// Without a hub, a cog task is refused exactly as before Step 6.
	await writeFile(join(root, FILE), cogTask());
	const plain = new Dispatch(new Org(root), config, async () => "");
	await assert.rejects(plain.reassign({ ...base, revision: (await new Org(root).read(FILE, "id:resume123")).revision, agents: ["pi"], note: "Jon asked for pi." }), /The task runs on cog; only that host's June/);
});

test("cog's run log is carried to kit's mirror under its own ID and numbers, once across a reconnect, and a new log starts it again", async (t) => {
	const f = await twoHosts();
	t.after(f.cleanup);
	const file = runLogFile(f.cog.state);
	const first = appendRunEvent(file, { kind: "launched", host: "cog", task: "task-aaaa-0001", run: "r1", started: 1_000, title: "One" });
	appendRunEvent(file, { kind: "finished", host: "cog", task: "task-aaaa-0001", run: "r1", started: 1_000, outcome: "look" });
	// A forwarded record of another host's, as an older runner might have left, is not carried.
	appendRunEvent(file, { kind: "finished", host: "kit", task: "task-aaaa-0002", run: "r2", outcome: "done" });
	const mirror = mirrorFile(f.kit.state, "cog");
	await until(async () => (f.link.status().runLog?.acked ?? 0) >= 3, 5_000);
	const page = readRunLog(mirror, 0)!;
	assert.equal(page.log, first.log);
	assert.deepEqual(page.events.map((e) => [e.seq, e.kind, e.host]), [[1, "launched", "cog"], [2, "finished", "cog"]]);
	await f.reconnect();
	appendRunEvent(file, { kind: "status", host: "cog", task: "task-aaaa-0003", run: "r3", status: "blocked" });
	await until(async () => (readRunLog(mirror, 0)?.last ?? 0) >= 4, 5_000);
	assert.deepEqual(readRunLog(mirror, 0)!.events.map((e) => e.seq), [1, 2, 4], "nothing twice after a reconnect");
	assert.equal(f.hub.connected("cog")!.runLog!.seq, 4);
	// A page sent again changes nothing; one naming another host is refused whole.
	assert.equal(mirrorRunEvents(mirror, "cog", first.log, readRunLog(file, 0)!.events.filter((e) => e.host === "cog")), 4);
	assert.throws(() => mirrorRunEvents(mirror, "cog", first.log, [{ seq: 9, at: 1, host: "kit", kind: "finished", task: "task-aaaa-0009" }]), /names kit/);
	assert.deepEqual(readRunLog(mirror, 0)!.events.map((e) => e.seq), [1, 2, 4]);
	// cog's log replaced (a new state directory): the mirror follows the new ID from its start.
	await f.link.close();
	await until(async () => f.hub.connected("cog") === undefined, 5_000);
	const { rmSync } = await import("node:fs");
	rmSync(file, { force: true });
	rmSync(`${file}-wal`, { force: true });
	rmSync(`${file}-shm`, { force: true });
	const fresh = appendRunEvent(file, { kind: "launched", host: "cog", task: "task-bbbb-0001", run: "n1", title: "New" });
	assert.notEqual(fresh.log, first.log);
	await f.reconnect().catch(() => {});
	await until(async () => readRunLog(mirror, 0)?.log === fresh.log, 5_000);
	assert.deepEqual(readRunLog(mirror, 0)!.events.map((e) => [e.seq, e.task]), [[1, "task-bbbb-0001"]]);
});

test("quota comes down the channel: saved rows marked stale before the first snapshot, then live, and a refresh on demand", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const quotaFile = join(tmp.dir, "quota.json");
	save(quotaFile, [{ provider: "openai", number: 1, windows: [], fetched: 1 } as never], 5_000);
	const log = logger();
	// No daemon at all yet: the runner keeps trying, and uses its saved file meanwhile.
	const link = startRunnerLink({ url: "ws://127.0.0.1:9/runner", tokenFile: join(tmp.dir, "token"), host: "cog", log, quotaFile, retryMs: [50] });
	t.after(() => link.close());
	const before = link.quota();
	assert.equal(before.live, false);
	assert.deepEqual(before.quotas.map((q) => [q.stale, q.error]), [[true, "no live quota snapshot from the daemon yet"]]);
	assert.ok(log.lines.some((l) => l.event === "runner_quota_saved"), "it says it is using the saved file");
	await assert.rejects(link.refreshQuota(500), /not connected/);

	const f = await twoHosts();
	t.after(f.cleanup);
	await until(async () => f.link.quota().live, 5_000);
	assert.deepEqual(f.quotaCalls, [false], "a snapshot on connect");
	const fresh = await f.link.refreshQuota(5_000);
	assert.equal((fresh.quotas[0] as { refresh?: boolean }).refresh, true);
	assert.deepEqual(f.quotaCalls, [false, true]);
	assert.equal((savedQuotas(join(f.cog.state, "quota.json"))!.quotas[0] as { refresh?: boolean }).refresh, true, "kept where june accounts reads it");

	// Through the host runner's socket, as june accounts check --refresh asks on cog.
	const socket = join(tmp.dir, "host.sock");
	const engine = { edit: async () => "", agenda: async () => "", stop() {} };
	const runner = await startHost({ socket, engine, expect: { configDir: "c", protected: "p" }, log: logger(), lockFile: join(tmp.dir, "h.lock"), link: { current: f.link } });
	t.after(() => runner.close());
	const live = await hostRequest(socket, { op: "quota" }, 5_000);
	assert.equal((live.quota as { live: boolean }).live, true);
	const refreshed = await hostRequest(socket, { op: "quota-refresh" }, 10_000);
	assert.equal(refreshed.ok, true);
	assert.equal(f.quotaCalls.length, 3);
	assert.equal(((await hostRequest(socket, { op: "status" }, 5_000)).status as { runner?: { connected: boolean } }).runner?.connected, true);
});

test("against an older daemon, which takes /runner for an ordinary client, the runner closes and waits rather than act as one", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const { WebSocketServer } = await import("ws");
	const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
	await new Promise<void>((resolve) => server.on("listening", () => resolve()));
	t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
	const seen: string[] = [];
	server.on("connection", (ws) => {
		ws.on("message", (data) => {
			const value = JSON.parse(String(data));
			seen.push(value.op ?? value.type);
			if (value.op === "hello") ws.send(JSON.stringify({ type: "hello", requestId: "runner", device: "cog", protocol: 1, features: [] }));
		});
	});
	const address = server.address() as { port: number };
	await writeFile(join(tmp.dir, "token"), "t\n");
	const file = runLogFile(join(tmp.dir, "state"));
	appendRunEvent(file, { kind: "launched", host: "cog", task: "task-aaaa-0001", run: "r1" });
	const log = logger();
	const link = startRunnerLink({ url: `ws://127.0.0.1:${address.port}/runner`, tokenFile: join(tmp.dir, "token"), host: "cog", log, runLog: file, retryMs: [50, 60_000], runLogMs: 20 });
	t.after(() => link.close());
	await until(async () => /older June/.test(link.status().lastError ?? ""), 5_000);
	await new Promise((r) => setTimeout(r, 200));
	assert.equal(link.status().connected, false);
	assert.deepEqual(seen, ["hello"], "nothing but the hello, and no retry storm");
});

test("the runner dials the daemon by host name when the daemon host is an SSH destination", () => {
	assert.equal(runnerUrl("kit", undefined, {}), "wss://june.kit/runner");
	assert.equal(runnerUrl("jon@kit", undefined, {}), "wss://june.kit/runner", "a user in the destination is not part of the listener's name");
	assert.equal(runnerUrl("jon@kit", "wss://june.example.net/", {}), "wss://june.example.net/runner", "topology.daemonUrl still wins");
});

test("only authenticated kit may offer speech, even with two advertisers or kit offline", async t => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const hub = createRunnerHub({ host: "bot", hosts: ["kit", "cog"], state: tmp.paths.state, log: logger() });
	const sent: string[] = [];
	function connect(device: string, host = device) {
		return hub.accept({ runnerProtocol: 1, runner: { host, capabilities: ["speech"] } }, device, {
			end() {}, async ping() { return true; },
			send(frame) { if ((frame as { type: string }).type === "command") sent.push(device); },
		});
	}
	assert.equal(connect("cog", "kit"), undefined);
	const cog = connect("cog")!, kit = connect("kit")!;
	assert.deepEqual(hub.connected("kit")?.capabilities, ["speech"]);
	await assert.rejects(hub.command("cog", "speech", {}), RunnerUnavailable);
	kit.close();
	await assert.rejects(hub.command("kit", "speech", {}), RunnerUnavailable);
	await assert.rejects(hub.command("cog", "speech", {}), RunnerUnavailable);
	assert.deepEqual(sent, []);
	cog.close();
	hub.close();
});

test("runner commands route and verify tasks owned by a clanker card or file owner even with no :HOST:", { skip: !hasEmacs }, async (t) => {
	const f = await twoHosts();
	t.after(f.cleanup);
	const data = join(f.tmp.dir, "data");
	const soul = join(data, "SOUL.org");
	await mkdir(join(data, "clankers", "cid"), { recursive: true });
	await writeFile(soul, "#+TITLE: Soul\n");
	// cid works on cog and owns portal.org on both hosts' roots (relative match via both roots).
	await writeFile(
		join(data, "clankers", "cid", "CARD.org"),
		`* Cid\n:PROPERTIES:\n:HOST: cog\n:HARNESS: claude\n:OWNS: ${f.kit.project} ${f.cog.project}\n:END:\nOwns portal.\n`,
	);
	// Hermetic june stub on cog's PATH so org-edit's Emacs sees the same clanker host and file owner as TypeScript.
	await writeFile(
		join(f.cog.bin, "june"),
		`#!/bin/sh
case "$1 $2" in
  "agents hosts") printf '%s\\n' '{"cid":"cog"}' ;;
  "agents owners") printf '%s\\n' ${JSON.stringify(JSON.stringify([{ slug: "cid", host: "cog", owns: [f.cog.project] }]))} ;;
  *) exit 1 ;;
esac
`,
		{ mode: 0o755 },
	);
	f.kit.config.soulFile = soul;
	f.cog.config.soulFile = soul;

	// Case 1: no :HOST:, named clanker :AGENT: cid -> routes to cog and cog's ownerCommands accepts it.
	const clankerTask = `#+TITLE: Portal\n\n* AUTO Existing thread\nSCHEDULED: <2036-11-20 Thu 23:38>\n:PROPERTIES:\n:ID: resume123\n:AGENT: cid\n:END:\nKeep this.\n`;
	await f.write(clankerTask);
	const moved1 = await f.kitDispatch.reschedule({ ...base, key: "inst:implied1", revision: await f.kit.revision(), scheduled: "2036-11-21 10:00", note: "Move clanker task." });
	assert.deepEqual([moved1.state, moved1.host, moved1.via, moved1.written], ["AUTO", "cog", "runner", true]);
	assert.deepEqual(f.kit.calls, [], "kit never edits cog's task locally");

	// Case 2: no :HOST: and no :AGENT: in a file owned by cid -> also routes to cog and succeeds there.
	const ownedTask = `#+TITLE: Portal\n\n* AUTO Existing thread\nSCHEDULED: <2036-11-20 Thu 23:38>\n:PROPERTIES:\n:ID: resume123\n:END:\nOwned file task.\n`;
	await f.write(ownedTask);
	const moved2 = await f.kitDispatch.reschedule({ ...base, key: "inst:implied2", revision: await f.kit.revision(), scheduled: "2036-11-22 09:30", note: "Move owned-file task." });
	assert.deepEqual([moved2.state, moved2.host, moved2.via, moved2.written], ["AUTO", "cog", "runner", true]);
	assert.deepEqual(f.kit.calls, [], "kit never edits cog's owned-file task locally");
});

test("a queued cog task is paused to HOLD on cog's copy alone, with replay and stale-revision protection", { skip: !hasEmacs }, async (t) => {
	const f = await twoHosts();
	t.after(f.cleanup);
	await f.write(cogTask());
	const before = await readFile(f.kit.project, "utf8");

	await assert.rejects(f.kitDispatch.pause({ ...base, key: "inst:pause1", revision: "0".repeat(64), note: "Amend scope." }), /cog: [\s\S]*revision changed/);
	assert.equal(await readFile(f.cog.project, "utf8"), before);

	const paused = await f.kitDispatch.pause({ ...base, key: "inst:pause1", revision: await f.kit.revision(), note: "Amend scope." });
	assert.deepEqual([paused.state, paused.written, paused.host, paused.via], ["HOLD", true, "cog", "runner"]);
	assert.match(await readFile(f.cog.project, "utf8"), /^\* HOLD Existing thread$/m);
	assert.equal(await readFile(f.kit.project, "utf8"), before, "kit's synced copy is never written");
	assert.deepEqual(f.kit.calls, [], "kit runs no org-edit for a cog pause");

	// Replay with the same request key is recognised on cog and writes nothing.
	await f.sync();
	const replay = await f.kitDispatch.pause({ ...base, key: "inst:pause1", revision: await f.cog.revision(), note: "Amend scope." });
	assert.equal(replay.written, false);
});

test("a runner reports a completed pass independently of task commands", async t => {
	const f = await twoHosts({ commands: false });
	t.after(f.cleanup);
	assert.deepEqual(await f.hub.command("cog", "service-status", {}), { pass: { at: 123, ok: true } });
});
