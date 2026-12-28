import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as BG } from "@earendil-works/chord/context";
import { defineExtension } from "@earendil-works/pi-durable";
import { fauxAssistantMessage, fauxProvider, type TranscriptContext } from "@earendil-works/pi-ai";
import { editClanker } from "../src/clankers.ts";
import type { Config } from "../src/config.ts";
import { compareParity, type ParityRecord, parityFile, readParity, RunNews, Subscriptions, tell } from "../src/run-news.ts";
import { appendRunEvent, mirrorFile, mirrorRunEvents, readRunLog, type RunEvent, type RunEventDraft, runLogFile } from "../src/runlog.ts";
import { subscriptionsDoc } from "../src/subscriptions.ts";
import { createFollowTask, follow, type FollowSubscriptions } from "../src/tools/follow.ts";
import { Herdr } from "../src/tools/herdr.ts";
import { Org } from "../src/tools/org.ts";
import { hcStatus, openTestDaemon, orgReport, tempDir, testConfig, until } from "./helpers.ts";

const cli = join(import.meta.dirname, "..", "src", "cli.ts");
const SESSION = "01234567-89ab-cdef-0123-456789abcdef";

const heading = (state: string, title: string, id: string, extra = "", log = "") =>
	`* ${state} ${title} :kit:\n:PROPERTIES:\n:ID: ${id}\n:AGENT: ada\n${extra}:END:\n${log}** Sessions\n- [[herdr:kit/pi:${SESSION}@t1][worker]]\n`;
const replace = (file: string, text: string) => {
	writeFileSync(`${file}.tmp`, text);
	renameSync(`${file}.tmp`, file);
};

test("the run log numbers every event once, keeps its ID, refuses what is not an event, and forgets only old rows", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const file = runLogFile(tmp.paths.state);
	assert.equal(readRunLog(file, 0), undefined, "no log until the first event");
	const base: RunEventDraft = { kind: "launched", host: "kit", task: "task-aaaa-0001", run: "run-1", started: 1_000, title: "One", at: 10_000 };
	const first = appendRunEvent(file, base);
	const second = appendRunEvent(file, { ...base, kind: "finished", outcome: "look", note: "done", at: 11_000 });
	assert.equal(second.log, first.log);
	assert.equal(second.seq, first.seq + 1);
	const page = readRunLog(file, 0)!;
	assert.equal(page.log, first.log);
	assert.deepEqual(page.events.map((e) => [e.seq, e.kind, e.outcome, e.started, e.title]), [[1, "launched", undefined, 1_000, "One"], [2, "finished", "look", 1_000, "One"]]);
	assert.deepEqual(readRunLog(file, 1)!.events.map((e) => e.seq), [2], "after a cursor only what follows it");
	assert.throws(() => appendRunEvent(file, { ...base, kind: "bogus" as never }), /not a run event/);
	assert.throws(() => appendRunEvent(file, { ...base, task: "../x" }), /not a task ID/);
	// Thirty-one days later both rows go, but their numbers are never used again.
	const later = appendRunEvent(file, { ...base, at: 10_000 + 31 * 24 * 3600_000 });
	assert.equal(later.seq, 3);
	assert.deepEqual(readRunLog(file, 0)!.events.map((e) => e.seq), [3]);
	assert.equal(readRunLog(file, 0)!.last, 3);
});

test("june agents record writes this host's run log once, the forwarded copy does not, and run-log append takes worker states", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const env = { PATH: process.env.PATH, HOME: tmp.dir, JUNE_LOCAL: "1", JUNE_STATE_DIR: tmp.paths.state, JUNE_CONFIG_DIR: tmp.dir, JUNE_RUNTIME_DIR: join(tmp.dir, "run"), ICU_TIMEZONE_FILES_DIR: process.env.ICU_TIMEZONE_FILES_DIR ?? "" };
	const june = (...args: string[]) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", cli, ...args], { env, encoding: "utf8" });
	const common = ["--run", "run-1", "--task", "task-bbbb-0001", "--agent", "pi", "--title", "Two", "--harness", "pi", "--host", "kit", "--model", "", "--started", "1700000000.250"];
	assert.equal(june("agents", "record", "start", ...common).status, 0);
	assert.equal(june("agents", "record", "end", ...common, "--outcome", "look", "--switches", "0", "--note", "ok", "--forwarded").status, 0, "the copy a remote host forwards");
	assert.equal(june("agents", "record", "end", ...common, "--outcome", "look", "--switches", "0", "--note", "ok").status, 0);
	const status = june("run-log", "append", "status", "--task", "task-bbbb-0001", "--host", "kit", "--run", "run-1", "--started", "1700000000.250", "--status", "blocked", "--json");
	assert.equal(status.status, 0, status.stderr);
	assert.deepEqual(JSON.parse(status.stdout), { seq: 3 });
	assert.equal(june("run-log", "append", "nonsense", "--task", "task-bbbb-0001").status, 2);
	const listed = JSON.parse(june("run-log", "--json").stdout) as { events: { kind: string; outcome?: string; status?: string; started?: number }[] };
	assert.deepEqual(listed.events.map((e) => [e.kind, e.outcome ?? e.status, e.started]), [["launched", undefined, 1_700_000_000_250], ["finished", "look", 1_700_000_000_250], ["status", "blocked", 1_700_000_000_250]]);
	// The run history is still written as before, once per call that reached it.
	const leaderboard = JSON.parse(june("agents", "leaderboard", "--json").stdout) as { agent: string; runs: number; look: number }[];
	assert.deepEqual(leaderboard.map((a) => [a.agent, a.runs, a.look]), [["pi", 1, 1]]);
	assert.match(june("run-log").stdout, /1\t.*\tkit\tlaunched\ttask-bbbb-0001\tTwo/);
});

test("concurrent writers each get their own sequence number", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const env = { ...process.env, JUNE_LOCAL: "1", JUNE_STATE_DIR: tmp.paths.state, JUNE_CONFIG_DIR: tmp.dir };
	const runs = Array.from({ length: 8 }, (_, i) => new Promise<string>((resolve) => {
		const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", cli, "run-log", "append", "status", "--task", `task-cccc-000${i}`, "--host", "kit", "--status", "working"], { env, stdio: ["ignore", "ignore", "pipe"] });
		let err = "";
		child.stderr.on("data", (chunk) => (err += chunk));
		child.on("exit", (code, signal) => resolve(code === 0 ? "" : `exit ${code ?? signal}: ${err.trim()}`));
	}));
	// Each writer's error says why, as "set wal: database is locked" once did, one run in about a thousand under load.
	assert.deepEqual((await Promise.all(runs)).filter(Boolean), []);
	const page = readRunLog(runLogFile(tmp.paths.state), 0)!;
	const db = new DatabaseSync(runLogFile(tmp.paths.state), { readOnly: true });
	assert.equal((db.prepare("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode, "wal", "a writer still switches the log to WAL");
	db.close();
	assert.deepEqual(page.events.map((e) => e.seq), [1, 2, 3, 4, 5, 6, 7, 8]);
	assert.equal(new Set(page.events.map((e) => e.task)).size, 8);
});

test("parity pairs the two paths' lines within the tolerance, keeps the follow's own news apart, and waits on recent lines", () => {
	const line = (path: ParityRecord["path"], task: string, signal: string, seenAt: number, extra: Partial<ParityRecord> = {}): ParityRecord =>
		({ path, via: "follow", host: "kit", task, signal, seenAt, requestId: `${path}-${task}`, ...extra });
	const now = 100 * 60_000;
	const report = compareParity([
		line("legacy", "a", "LOOK", 10 * 60_000, { subscribed: true, covered: true }),
		line("subscription", "a", "LOOK", 10 * 60_000 + 50_000),
		line("legacy", "b", "HOLD", 20 * 60_000, { subscribed: true, covered: true }),
		line("subscription", "c", "DONE", 30 * 60_000),
		line("legacy", "d", "LOOK", 40 * 60_000, { subscribed: true, covered: false }),
		line("legacy", "e", "LOOK", 40 * 60_000, { subscribed: false }),
		line("legacy", "f", "blocked", 99 * 60_000, { subscribed: true, covered: true }),
		line("subscription", "a", "LOOK", 50 * 60_000),
	], now);
	assert.equal(report.matched, 1);
	assert.deepEqual(report.missing.map((r) => r.task), ["b"]);
	assert.deepEqual(report.extra.map((r) => [r.task, r.seenAt]), [["c", 30 * 60_000], ["a", 50 * 60_000]], "a second line for the same change is extra");
	assert.deepEqual([report.kept, report.ignored, report.recent], [1, 1, 1]);
});

const ALL_DAY: Config["rhythm"] = { wake: "00:00", quiet: "23:59", sleep: "01:00" };
/** Waking hours that start two hours from now, so the watch's batch is held until a test changes them. */
const notYet = (): Config["rhythm"] => {
	const at = (hours: number) => {
		const d = new Date(Date.now() + hours * 3600_000);
		return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
	};
	return { wake: at(2), quiet: at(3), sleep: at(4) };
};

/** A daemon with the run-log subscriptions in MODE and a follow task that shares news with them. */
async function subscribed(t: { after(fn: () => unknown): void }, mode: "shadow" | "on", options: { watch?: Partial<Config["watch"]>; followMs?: number; launchMs?: number; deferMs?: number; watchClock?: { now: () => Date; tickMs: number; home: string; run: (argv: readonly string[]) => Promise<string> }; beforeOpen?: (fixture: { file: string; log: string }) => void; rhythm?: Config["rhythm"]; hosts?: string[] } = {}) {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const root = join(tmp.dir, "org");
	await mkdir(root, { recursive: true });
	const file = join(root, "work.org");
	const log = runLogFile(tmp.paths.state);
	const parity = parityFile(tmp.paths.state);
	const hc: string[][] = [];
	const subscriptions: FollowSubscriptions = { mode, host: "kit", parity };
	const followTask = createFollowTask(new Org(root), new Herdr(testConfig(tmp.dir).herdr, hcStatus("blocked", hc)), { intervalMs: options.followMs ?? 60, launchMs: options.launchMs ?? 60_000, maxMs: 3_600_000, ...(options.deferMs !== undefined ? { deferMs: options.deferMs } : {}) }, subscriptions);
	const extensions = [defineExtension({ name: "subscriptions-test", tasks: [followTask] })];
	const faux = fauxProvider();
	const heard: string[] = [];
	const answer = (ctx: TranscriptContext) => {
		const last = ctx.messages.findLast((m) => m.role === "user")!;
		heard.push(typeof last.content === "string" ? last.content : last.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(""));
		return fauxAssistantMessage("noted");
	};
	faux.setResponses(Array.from({ length: 40 }, () => answer));
	const config: Partial<Config> & { subscriptions: { mode: "off" | "shadow" | "on" }; rhythm: Config["rhythm"] } = {
		dispatch: { hosts: options.hosts ?? ["kit"] },
		subscriptions: { mode },
		watch: { enabled: false, gapMinutes: 0, ...options.watch },
		rhythm: options.rhythm ?? ALL_DAY,
	};
	// An enabled watch never reads this host's real receipts: a fixture home with none, unless the test brings its own.
	const watchClock = options.watchClock ?? (options.watch?.enabled ? { now: () => new Date(), tickMs: 40, home: join(tmp.dir, "watch-home"), run: async () => "" } : undefined);
	editClanker(tmp.paths.data, { action: "save", name: "Ada", host: "kit", harness: "pi" });
	const open = () => openTestDaemon({ ...tmp, faux, config, extensions, subscriptionsClock: { now: () => new Date(), tickMs: 30 }, ...(watchClock ? { watchClock } : {}) });
	options.beforeOpen?.({ file, log });
	let daemon = await open();
	t.after(() => daemon.close());
	const inputs = async (source?: string) =>
		(await daemon.root.context(BG)).entries.filter((e) => e.kind === "june.input" && (source === undefined || (e.data as { source?: string }).source === source));
	const doc = async () => (await daemon.harness.snapshot(Subscriptions, BG))!;
	const quiet = async () => !(await daemon.status()).busy && (await daemon.status()).queued === 0;
	const append = (draft: Omit<RunEventDraft, "host"> & { host?: string }) => appendRunEvent(log, { host: "kit", ...draft });
	const followIt = (id: string, title: string) =>
		daemon.harness.commit((tx) => follow(tx, followTask, { id, title, host: "kit", queuedAt: Date.now() }, Number(daemon.root.id)), BG);
	return {
		tmp, root, file, log, parity, hc, heard, faux, inputs, doc, quiet, append, followIt,
		get daemon() {
			return daemon;
		},
		config,
		/** Reopen the daemon, with the subscriptions switched to NEXT when given, after BETWEEN runs while it is closed. */
		async restart(next?: "off" | "shadow" | "on", between?: () => void) {
			await daemon.close();
			if (next) config.subscriptions = { mode: subscriptions.mode = next };
			between?.();
			daemon = await open();
		},
	};
}

/** Wait until the subscriptions' cursor reaches SEQ. */
const caughtUp = (s: Awaited<ReturnType<typeof subscribed>>, seq: number) => until(async () => ((await s.doc())?.cursor ?? -1) >= seq, 8000);

test("with the subscriptions on, a followed run's finish is told once from the run log, in the follow's words, across duplicate, late and replayed events and a restart", async (t) => {
	const s = await subscribed(t, "on");
	const id = "task-dddd-0001";
	replace(s.file, heading("AUTO", "Ship the site", id));
	// Events before the subscriptions first look are not news.
	s.append({ kind: "finished", task: "task-old0-0001", run: "old", outcome: "look" });
	await caughtUp(s, 1);
	await s.followIt(id, "Ship the site");
	const started = Date.now();
	replace(s.file, heading("WORK", "Ship the site", id));
	const launched = s.append({ kind: "launched", task: id, run: "run-a", started, title: "Ship the site" });
	await caughtUp(s, launched.seq);
	// A running dispatcher run: once the log has it, the follow takes its worker state from there, never from hc. Before
	// then, between WORK and the launch event, as with the real dispatcher, it may still ask hc, and a check already
	// under way may finish doing so; the checks that begin after it do not.
	const checks = async () => ((await s.daemon.harness.inspect(BG)).tasks.find((task) => task.record.kind === "june.follow")?.record.state as { checkpoint?: { checks?: number } } | undefined)?.checkpoint?.checks ?? 0;
	const begun = await checks();
	await until(async () => (await checks()) >= begun + 2);
	const asked = s.hc.length;
	await until(async () => (await checks()) >= begun + 5);
	assert.equal(s.hc.length, asked, "no hc reads for a running dispatcher run");
	s.append({ kind: "status", task: id, run: "run-a", started, status: "blocked" });
	await until(async () => (await s.inputs("follow")).length === 1 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /^\[follow\] The agent working on the task «Ship the site» \(work\.org\) you queued is blocked/);
	s.append({ kind: "status", task: id, run: "run-a", started, status: "working" });
	replace(s.file, heading("LOOK", "Ship the site", id, "", orgReport("LOOK", Date.now() / 1000, "Shipped it.")));
	const finished = s.append({ kind: "finished", task: id, run: "run-a", started, outcome: "look", note: "Shipped it." });
	// The same finish twice, and a late worker state after it.
	s.append({ kind: "finished", task: id, run: "run-a", started, outcome: "look" });
	const late = s.append({ kind: "status", task: id, run: "run-a", started, status: "blocked" });
	await caughtUp(s, late.seq);
	// Under load this once never settled at two: say what June was told.
	await until(async () => (await s.inputs("follow")).length === 2 && (await s.quiet()), 8000).catch(async () => {
		throw new Error(`not settled at two follow notices: ${JSON.stringify({ follow: (await s.inputs("follow")).map((x) => x.data), status: await s.daemon.status(), heard: s.heard })}`);
	});
	const reports = await s.inputs("follow");
	assert.match(s.heard.at(-1)!, /is now LOOK\. Read it with org_read_task[\s\S]*\nThe pi worker's clanker already said this itself, in the panel beside you: «Shipped it\.»\n[\s\S]*don't repeat it/);
	assert.deepEqual((reports[1]!.data as { follow?: unknown }).follow, { title: "Ship the site", signal: "LOOK", headline: "Shipped it.", agent: "pi", session: SESSION, clanker: "ada" });
	const told = (await s.daemon.harness.snapshot(RunNews, BG))!.told;
	assert.equal(told[`${id}:LOOK`]!.requestId, `run:kit:${(await s.doc()).log}:${finished.seq}`, "the request ID is the host, the log and the sequence number");
	// The follow sees LOOK itself, says nothing more and ends.
	await until(async () => (await s.daemon.harness.inspect(BG)).tasks.every((task) => task.record.kind !== "june.follow" || task.record.state.status === "terminal"), 8000);
	// Replay: the cursor moves back over the finish, and a restart reads it again.
	await s.daemon.harness.commit(async (tx) => void ((await tx.doc(Subscriptions)).cursor = launched.seq), BG);
	await s.restart();
	await caughtUp(s, late.seq);
	await new Promise((r) => setTimeout(r, 300));
	// Seen once under load in a Nix check (3 told), never reproduced: say which notice came again if it does.
	const replayed = await s.inputs("follow");
	assert.equal(replayed.length, 2, `a replayed event is told once: ${JSON.stringify(replayed.map((e) => e.data))}`);
	assert.equal((await s.inputs()).length, 2);
});

test("with the subscriptions on, news of a task June does not follow waits for the watch's batch, and a restart keeps it", async (t) => {
	const s = await subscribed(t, "on", { watch: { enabled: true, gapMinutes: 0 } });
	replace(s.file, heading("WORK", "Fix the build", "task-eeee-0001") + heading("WORK", "Tidy notes", "task-eeee-0002"));
	s.append({ kind: "launched", task: "task-old0-0001", run: "warm", title: "Warm up" });
	await caughtUp(s, 1);
	const started = Date.now();
	s.append({ kind: "launched", task: "task-eeee-0001", run: "r1", started, title: "Fix the build" });
	s.append({ kind: "launched", task: "task-eeee-0002", run: "r2", started, title: "Tidy notes" });
	replace(s.file, heading("HOLD", "Fix the build", "task-eeee-0001") + heading("LOOK", "Tidy notes", "task-eeee-0002", ":ASKED: [2026-12-03 Thu 12:00]\n"));
	s.append({ kind: "finished", task: "task-eeee-0001", run: "r1", started, outcome: "hold" });
	const last = s.append({ kind: "finished", task: "task-eeee-0002", run: "r2", started, outcome: "ask" });
	await until(async () => (await s.inputs("watch")).length === 1 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /^\[watch\] Dispatched tasks you did not queue changed since you last heard:\n- «Fix the build» \(work\.org\) on kit is on HOLD[^\n]*\n- «Tidy notes» \(work\.org\) on kit is at LOOK with a question/);
	const told = (await s.daemon.harness.snapshot(RunNews, BG))!.told;
	assert.equal(told["task-eeee-0002:asks"]!.requestId, `runs:kit:${(await s.doc()).log}:${last.seq}`);
	await s.restart();
	await new Promise((r) => setTimeout(r, 300));
	assert.equal((await s.inputs("watch")).length, 1, "nothing is told again after a restart");
	// An event from another host in this log (an older runner's forwarded record) is not this host's news.
	const foreign = s.append({ kind: "finished", host: "cog", task: "task-eeee-0001", run: "r9", started, outcome: "done" });
	await caughtUp(s, foreign.seq);
	await new Promise((r) => setTimeout(r, 200));
	assert.equal((await s.inputs()).length, 1);
});

test("an event of an older run, a finish before its start, and a review's verdict are each read the way the follow and watch would", async (t) => {
	const s = await subscribed(t, "on");
	const id = "task-ffff-0001";
	replace(s.file, heading("WORK", "Review me", id, ":REVIEW: agent\n"));
	s.append({ kind: "launched", task: "task-old0-0001", run: "warm" });
	await caughtUp(s, 1);
	const started = Date.now();
	// The subscriptions know the run before the follow's first look, or that look asks hc and hears "blocked".
	const launched = s.append({ kind: "launched", task: id, run: "new", started, title: "Review me" });
	await caughtUp(s, launched.seq);
	await s.followIt(id, "Review me");
	// A late finish of a run before this one changes nothing.
	const stale = s.append({ kind: "finished", task: id, run: "older", started: started - 60_000, outcome: "done" });
	await caughtUp(s, stale.seq);
	assert.equal((await s.doc()).runs[id]!.run, "new");
	assert.equal((await s.doc()).runs[id]!.ended, undefined);
	// LOOK under the standing agent review is not news; the verdict is.
	replace(s.file, heading("LOOK", "Review me", id, ":REVIEW: agent\n:REVIEW_PHASE: review\n"));
	const reviewing = s.append({ kind: "finished", task: id, run: "new", started, outcome: "look" });
	await caughtUp(s, reviewing.seq);
	await new Promise((r) => setTimeout(r, 200));
	assert.equal((await s.inputs()).length, 0);
	assert.equal((await s.doc()).runs[id]!.signal, "reviewing");
	replace(s.file, heading("DONE", "Review me", id, ":REVIEW: agent\n"));
	s.append({ kind: "task-changed", task: id, note: "agent review: accepted" });
	await until(async () => (await s.inputs("follow")).length === 1 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /«Review me» \(work\.org\) you queued is now DONE/);
	// A finish logged before its start: the start that comes after does not reopen the run.
	const other = "task-ffff-0002";
	replace(s.file, heading("DONE", "Review me", id, ":REVIEW: agent\n") + heading("LOOK", "Quick one", other));
	s.append({ kind: "finished", task: other, run: "quick", started, outcome: "look", title: "Quick one" });
	const start = s.append({ kind: "launched", task: other, run: "quick", started, title: "Quick one" });
	await caughtUp(s, start.seq);
	assert.ok((await s.doc()).runs[other]!.ended !== undefined, "still ended");
});

test("shadow mode tells nothing more, and its parity record pairs the follow's news with the subscriptions'", async (t) => {
	const s = await subscribed(t, "shadow");
	const id = "task-gggg-0001";
	replace(s.file, heading("AUTO", "Shadow me", id));
	s.append({ kind: "launched", task: "task-old0-0001", run: "warm" });
	await caughtUp(s, 1);
	await s.followIt(id, "Shadow me");
	const started = Date.now();
	replace(s.file, heading("WORK", "Shadow me", id));
	s.append({ kind: "launched", task: id, run: "s1", started, title: "Shadow me" });
	// In shadow the follow still asks hc and tells the blocked agent itself.
	await until(async () => (await s.inputs("follow")).length === 1 && (await s.quiet()), 8000);
	assert.ok(s.hc.length > 0);
	const blocked = s.append({ kind: "status", task: id, run: "s1", started, status: "blocked" });
	await caughtUp(s, blocked.seq);
	replace(s.file, heading("LOOK", "Shadow me", id));
	const done = s.append({ kind: "finished", task: id, run: "s1", started, outcome: "look" });
	await caughtUp(s, done.seq);
	await until(async () => (await s.inputs("follow")).length === 2 && (await s.quiet()), 8000);
	await new Promise((r) => setTimeout(r, 300));
	assert.equal((await s.inputs()).length, 2, "only the follow told June");
	const lines = readParity(s.parity);
	assert.deepEqual(lines.map((l) => [l.path, l.via, l.signal]).sort(), [["legacy", "follow", "LOOK"], ["legacy", "follow", "blocked"], ["subscription", "follow", "LOOK"], ["subscription", "follow", "blocked"]]);
	const report = compareParity(lines, Date.now() + 10 * 60_000);
	assert.deepEqual([report.matched, report.missing.length, report.extra.length], [2, 0, 0]);
	const listed = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", cli, "subscriptions", "parity", "--json"], { env: { ...process.env, JUNE_LOCAL: "1", JUNE_STATE_DIR: s.tmp.paths.state, JUNE_CONFIG_DIR: s.tmp.dir }, encoding: "utf8" });
	assert.equal(JSON.parse(listed.stdout).matched, 2);
});

test("switched on from shadow, a finish the shadow already read is still told by the follow; switched back off, nothing is told twice", async (t) => {
	const s = await subscribed(t, "shadow", { followMs: 400 });
	const id = "task-hhhh-0001";
	replace(s.file, heading("WORK", "Switch me", id));
	s.append({ kind: "launched", task: "task-old0-0001", run: "warm" });
	await caughtUp(s, 1);
	await s.followIt(id, "Switch me");
	const started = Date.now();
	s.append({ kind: "launched", task: id, run: "w1", started, title: "Switch me" });
	replace(s.file, heading("HOLD", "Switch me", id));
	const hold = s.append({ kind: "finished", task: id, run: "w1", started, outcome: "hold" });
	await caughtUp(s, hold.seq);
	// The shadow read the HOLD before the follow polled; the daemon restarts with the subscriptions on, so the
	// HOLD is neither the subscriptions' (they only shadowed it) nor lost: the follow tells it.
	await s.restart("on");
	await until(async () => (await s.inputs("follow")).length === 1 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /is on HOLD/);
	await new Promise((r) => setTimeout(r, 600));
	assert.equal((await s.inputs()).length, 1);
	// Back to work, then LOOK told by the subscriptions.
	const second = Date.now();
	replace(s.file, heading("WORK", "Switch me", id));
	const relaunch = s.append({ kind: "launched", task: id, run: "w2", started: second, title: "Switch me" });
	await caughtUp(s, relaunch.seq);
	replace(s.file, heading("LOOK", "Switch me", id));
	const finished = s.append({ kind: "finished", task: id, run: "w2", started: second, outcome: "look" });
	await until(async () => (await s.inputs("follow")).length === 2 && (await s.quiet()), 8000);
	const told = (await s.daemon.harness.snapshot(RunNews, BG))!.told[`${id}:LOOK`]!;
	assert.deepEqual([told.via, told.requestId], ["subscription", `run:kit:${(await s.doc()).log}:${finished.seq}`]);
	// Rolled back to off before the follow polled again: it sees LOOK itself, and leaves it, already told.
	await s.restart("off");
	await until(async () => (await s.daemon.harness.inspect(BG)).tasks.every((task) => task.record.kind !== "june.follow" || task.record.state.status === "terminal"), 8000);
	await new Promise((r) => setTimeout(r, 300));
	assert.equal((await s.inputs()).length, 2, "nothing told twice across the rollback");
	assert.equal((await s.doc()).mode, "off", "the subscriptions' state says they were off");
});

test("with the subscriptions on, the follow keeps its launch alarm and tells what has no dispatcher run behind it", async (t) => {
	const s = await subscribed(t, "on", { launchMs: 250 });
	const id = "task-iiii-0001";
	replace(s.file, heading("AUTO", "Never launched", id));
	s.append({ kind: "launched", task: "task-old0-0001", run: "warm" });
	await caughtUp(s, 1);
	await s.followIt(id, "Never launched");
	await until(async () => (await s.inputs("follow")).length === 1 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /has not launched/);
	// Worked by hand: no run in the log, so the follow asks hc and tells the blocked agent and the LOOK itself.
	replace(s.file, heading("WORK", "Never launched", id));
	await until(async () => (await s.inputs("follow")).length === 2 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /is blocked, waiting for a person/);
	assert.ok(s.hc.length > 0);
	replace(s.file, heading("LOOK", "Never launched", id));
	await until(async () => (await s.inputs("follow")).length === 3 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /is now LOOK/);
	assert.equal((await s.daemon.harness.snapshot(RunNews, BG))!.told[`${id}:LOOK`]!.via, "follow");
});

test("with the subscriptions on, the watch takes one last look at this host and leaves it; rolled back, it tells nothing already told", async (t) => {
	const home = await tempDir();
	t.after(home.cleanup);
	const records = join(home.dir, ".local/state/org-dispatch");
	await mkdir(records, { recursive: true });
	const reads: string[] = [];
	const run = async (argv: readonly string[]) => {
		reads.push(argv.join(" "));
		if (argv[0] === "hc" && argv[1] === "machine") return JSON.stringify({ machines: [] });
		return JSON.stringify({ address: "t1", state: "live", status: { state: "working" } });
	};
	const s = await subscribed(t, "on", { watch: { enabled: true, gapMinutes: 0 }, watchClock: { now: () => new Date(), tickMs: 40, home: home.dir, run } });
	const id = "task-jjjj-0001";
	const startedS = Math.floor(Date.now() / 1000);
	replace(s.file, heading("WORK", "Not followed", id));
	writeFileSync(join(records, `${id}.json`), JSON.stringify({ id, heading: "Not followed", status: "running", started: startedS, terminal: "t1" }));
	s.append({ kind: "launched", task: id, run: "nf", started: startedS * 1000, title: "Not followed" });
	await caughtUp(s, 1);
	const ledger = join(s.tmp.paths.state, "watch.json");
	await until(() => { try { return readFileSync(ledger, "utf8").includes(id); } catch { return false; } }, 8000);
	await new Promise((r) => setTimeout(r, 200));
	const looked = reads.length;
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(reads.length, looked, "after its last look the watch reads nothing on this host");
	replace(s.file, heading("LOOK", "Not followed", id));
	const finished = s.append({ kind: "finished", task: id, run: "nf", started: startedS * 1000, outcome: "look" });
	await until(async () => (await s.inputs("watch")).length === 1 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /«Not followed» \(work\.org\) on kit is now LOOK/);
	assert.equal((await s.daemon.harness.snapshot(RunNews, BG))!.told[`${id}:LOOK`]!.requestId, `runs:kit:${(await s.doc()).log}:${finished.seq}`);
	// Rolled back: the watch looks at this host again, finds the LOOK its ledger never saw, and leaves it, told.
	await s.restart("off");
	await until(async () => JSON.parse(readFileSync(ledger, "utf8")).runs[`kit:${id}:${startedS}`]?.signal === "LOOK", 8000);
	await new Promise((r) => setTimeout(r, 300));
	assert.equal((await s.inputs()).length, 1, "the LOOK is told once across the rollback");
	assert.deepEqual(JSON.parse(readFileSync(ledger, "utf8")).pending, {});
});

// Round 1 review (Null): regressions for findings 1-8.

/** Hold the subscriptions' watch batch (AT now) or let it go (0). */
const notifiedAt = (s: Awaited<ReturnType<typeof subscribed>>, at: number) =>
	s.daemon.harness.commit(async (tx) => void ((await tx.doc(Subscriptions)).notified = at), BG);
const followState = async (s: Awaited<ReturnType<typeof subscribed>>) =>
	(await s.daemon.harness.inspect(BG)).tasks.find((task) => task.record.kind === "june.follow")!.record.state as { status: string; checkpoint?: { last: string; deferred?: { signal: string } } };

test("shadow parity counts a launched run's news the log never had as missing, and only news before any launch as kept", async (t) => {
	const s = await subscribed(t, "shadow");
	const [run, byHand] = ["task-kkkk-0001", "task-kkkk-0002"];
	const text = (a: string, b: string) => heading(a, "Ran", run) + heading(b, "By hand", byHand);
	replace(s.file, text("AUTO", "AUTO"));
	await s.followIt(run, "Ran");
	await s.followIt(byHand, "By hand");
	// The dispatcher launches and finishes the first, but its run log is never written.
	replace(s.file, text("WORK", "AUTO"));
	await until(async () => (await s.inputs("follow")).length === 1 && (await s.quiet()), 8000);
	replace(s.file, text("LOOK", "HOLD"));
	await until(async () => (await s.inputs("follow")).length === 3 && (await s.quiet()), 8000);
	const report = compareParity(readParity(s.parity), Date.now() + 3600_000);
	assert.deepEqual(report.missing.map((r) => [r.task, r.signal]).sort(), [[run, "LOOK"], [run, "blocked"]]);
	assert.equal(report.kept, 1, "a HOLD before any launch stays the follow's");
});

test("shadow watch news waits for the batch like the watch's, and a worker back at work before it cancels it", async (t) => {
	const s = await subscribed(t, "shadow", { watch: { enabled: true, gapMinutes: 10 } });
	const [done, unblocked] = ["task-llll-0001", "task-llll-0002"];
	replace(s.file, heading("WORK", "Done one", done) + heading("WORK", "Blocked one", unblocked));
	s.append({ kind: "launched", task: "task-old0-0001", run: "warm" });
	await caughtUp(s, 1);
	await notifiedAt(s, Date.now());
	const started = Date.now();
	s.append({ kind: "launched", task: done, run: "d1", started });
	s.append({ kind: "launched", task: unblocked, run: "u1", started });
	s.append({ kind: "status", task: unblocked, run: "u1", started, status: "blocked" });
	s.append({ kind: "status", task: unblocked, run: "u1", started, status: "working" });
	replace(s.file, heading("LOOK", "Done one", done) + heading("WORK", "Blocked one", unblocked));
	const finished = s.append({ kind: "finished", task: done, run: "d1", started, outcome: "look" });
	await caughtUp(s, finished.seq);
	await new Promise((r) => setTimeout(r, 200));
	assert.deepEqual(readParity(s.parity).filter((l) => l.path === "subscription"), [], "nothing before the batch is due");
	assert.deepEqual(Object.keys((await s.doc()).pending), [done]);
	await notifiedAt(s, 0);
	await until(() => readParity(s.parity).some((l) => l.path === "subscription"), 8000);
	assert.deepEqual(readParity(s.parity).map((l) => [l.path, l.via, l.task, l.signal]), [["subscription", "watch", done, "LOOK"]]);
	assert.equal((await s.inputs()).length, 0);
});

test("with the watch disabled, the subscriptions keep no watch news, on or in shadow", async (t) => {
	const s = await subscribed(t, "on");
	const [one, two] = ["task-mmmm-0001", "task-mmmm-0002"];
	replace(s.file, heading("LOOK", "One", one) + heading("LOOK", "Two", two));
	s.append({ kind: "launched", task: one, run: "o1" });
	const a = s.append({ kind: "finished", task: one, run: "o1", outcome: "look" });
	await caughtUp(s, a.seq);
	await new Promise((r) => setTimeout(r, 200));
	assert.deepEqual([(await s.inputs()).length, Object.keys((await s.doc()).pending).length], [0, 0]);
	await s.restart("shadow");
	await until(async () => (await s.doc()).mode === "shadow", 8000);
	s.append({ kind: "launched", task: two, run: "t1" });
	const b = s.append({ kind: "finished", task: two, run: "t1", outcome: "look" });
	await caughtUp(s, b.seq);
	await new Promise((r) => setTimeout(r, 200));
	assert.deepEqual(readParity(s.parity), []);
});

test("a run log made after the daemon started is read from its start", async (t) => {
	const s = await subscribed(t, "on", { watch: { enabled: true, gapMinutes: 0 } });
	const id = "task-nnnn-0001";
	await new Promise((r) => setTimeout(r, 200));
	assert.equal((await s.doc())?.log, undefined, "no log yet");
	replace(s.file, heading("LOOK", "First ever", id));
	s.append({ kind: "launched", task: id, run: "f1", title: "First ever" });
	s.append({ kind: "finished", task: id, run: "f1", outcome: "look" });
	await until(async () => (await s.inputs("watch")).length === 1 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /«First ever» \(work\.org\) on kit is now LOOK/);
});

test("at a first look, runs already open are learned, so their later news is told", async (t) => {
	const id = "task-oooo-0001";
	const started = Date.now() - 60_000;
	const s = await subscribed(t, "on", { watch: { enabled: true, gapMinutes: 0 }, beforeOpen: ({ file, log }) => {
		writeFileSync(file, heading("WORK", "Open run", id));
		appendRunEvent(log, { kind: "launched", host: "kit", task: id, run: "o1", started, title: "Open run", at: started });
	} });
	await caughtUp(s, 1);
	assert.equal((await s.doc()).runs[id]?.run, "o1");
	assert.ok((await s.doc()).learnUntil !== undefined);
	s.append({ kind: "status", task: id, run: "o1", started, status: "blocked" });
	await until(async () => (await s.inputs("watch")).length === 1 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /«Open run» \(work\.org\) on kit/);
});

test("a backlog longer than one page stays learned past its first page", async (t) => {
	const old = "task-pppp-0001";
	const fresh = "task-pppp-0002";
	const s = await subscribed(t, "on", { watch: { enabled: true, gapMinutes: 0 }, beforeOpen: ({ file, log }) => {
		writeFileSync(file, heading("LOOK", "Old news", old) + heading("WORK", "New news", fresh));
		const at = Date.now() - 60_000;
		for (let i = 0; i < 203; i++) appendRunEvent(log, { kind: "launched", host: "kit", task: `task-fill-${String(i).padStart(4, "0")}`, run: `f${i}`, at });
		appendRunEvent(log, { kind: "launched", host: "kit", task: old, run: "o1", at });
		appendRunEvent(log, { kind: "finished", host: "kit", task: old, run: "o1", outcome: "look", at });
	} });
	await caughtUp(s, 205);
	await new Promise((r) => setTimeout(r, 300));
	assert.equal((await s.inputs()).length, 0, "the backlog's last page is learned too");
	s.append({ kind: "launched", task: fresh, run: "n1" });
	replace(s.file, heading("LOOK", "Old news", old) + heading("LOOK", "New news", fresh));
	s.append({ kind: "finished", task: fresh, run: "n1", outcome: "look" });
	await until(async () => (await s.inputs("watch")).length === 1 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /«New news»/);
	assert.ok(!s.heard.at(-1)!.includes("Old news"));
});

test("a stop ends the run, so a later change by hand is the follow's to tell", async (t) => {
	const s = await subscribed(t, "on");
	const id = "task-qqqq-0001";
	replace(s.file, heading("WORK", "Stop me", id));
	s.append({ kind: "launched", task: "task-old0-0001", run: "warm" });
	await caughtUp(s, 1);
	const started = Date.now();
	// The subscriptions know the run before the follow's first look, or that look asks hc and hears "blocked".
	const launched = s.append({ kind: "launched", task: id, run: "s1", started, title: "Stop me" });
	await caughtUp(s, launched.seq);
	await s.followIt(id, "Stop me");
	replace(s.file, heading("HOLD", "Stop me", id));
	s.append({ kind: "task-changed", task: id, run: "s1", started, state: "HOLD", note: "stopped" });
	await until(async () => (await s.inputs("follow")).length === 1 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /is on HOLD/);
	assert.ok((await s.doc()).runs[id]!.ended !== undefined, "the stop ended the run");
	replace(s.file, heading("DONE", "Stop me", id));
	await until(async () => (await s.inputs("follow")).length === 2 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /is now DONE/);
});

test("a change the follow left to the subscriptions is still told after a rollback to off", async (t) => {
	const s = await subscribed(t, "on");
	const id = "task-rrrr-0001";
	replace(s.file, heading("WORK", "Roll back", id));
	s.append({ kind: "launched", task: "task-old0-0001", run: "warm" });
	await caughtUp(s, 1);
	const started = Date.now();
	// The subscriptions know the run before the follow's first look, or that look asks hc and hears "blocked".
	const launched = s.append({ kind: "launched", task: id, run: "r1", started, title: "Roll back" });
	await caughtUp(s, launched.seq);
	await s.followIt(id, "Roll back");
	// LOOK in Org before its finish reaches the log: the follow waits for it, without moving on or ending.
	replace(s.file, heading("LOOK", "Roll back", id));
	await until(async () => (await followState(s)).checkpoint?.deferred?.signal === "LOOK", 8000);
	assert.notEqual((await followState(s)).status, "terminal");
	assert.equal((await s.inputs()).length, 0);
	await s.restart("off");
	await until(async () => (await s.inputs("follow")).length === 1 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /is now LOOK/);
	// Back on, the finish that comes late is already told.
	await s.restart("on");
	const finished = s.append({ kind: "finished", task: id, run: "r1", started, outcome: "look" });
	await caughtUp(s, finished.seq);
	await new Promise((r) => setTimeout(r, 300));
	assert.equal((await s.inputs()).length, 1);
});

test("a change the log never brings is told by the follow once its deferral runs out", async (t) => {
	const s = await subscribed(t, "on", { deferMs: 400 });
	const id = "task-ssss-0001";
	replace(s.file, heading("WORK", "No finish", id));
	s.append({ kind: "launched", task: "task-old0-0001", run: "warm" });
	await caughtUp(s, 1);
	const started = Date.now();
	// The subscriptions know the run before the follow's first look, or that look asks hc and hears "blocked".
	const launched = s.append({ kind: "launched", task: id, run: "n1", started, title: "No finish" });
	await caughtUp(s, launched.seq);
	await s.followIt(id, "No finish");
	replace(s.file, heading("LOOK", "No finish", id));
	await until(async () => (await followState(s)).checkpoint?.deferred?.signal === "LOOK", 8000);
	await until(async () => (await s.inputs("follow")).length === 1 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /is now LOOK/);
	assert.equal((await s.daemon.harness.snapshot(RunNews, BG))!.told[`${id}:LOOK`]!.via, "follow");
	const finished = s.append({ kind: "finished", task: id, run: "n1", started, outcome: "look" });
	await caughtUp(s, finished.seq);
	await new Promise((r) => setTimeout(r, 300));
	assert.equal((await s.inputs()).length, 1, "the late finish is not told again");
});

test("news waiting while the run log is replaced goes out under each log's own ID", async (t) => {
	const s = await subscribed(t, "on", { watch: { enabled: true, gapMinutes: 10 } });
	const [a, b] = ["task-tttt-0001", "task-tttt-0002"];
	replace(s.file, heading("LOOK", "Before", a) + heading("LOOK", "After", b));
	s.append({ kind: "launched", task: "task-old0-0001", run: "warm" });
	await caughtUp(s, 1);
	await notifiedAt(s, Date.now());
	s.append({ kind: "launched", task: a, run: "a1" });
	const first = s.append({ kind: "finished", task: a, run: "a1", outcome: "look" });
	await caughtUp(s, first.seq);
	for (const suffix of ["", "-wal", "-shm"]) rmSync(`${s.log}${suffix}`, { force: true });
	s.append({ kind: "launched", task: "task-old0-0002", run: "warm2" });
	s.append({ kind: "launched", task: b, run: "b1" });
	const second = s.append({ kind: "finished", task: b, run: "b1", outcome: "look" });
	assert.equal(second.seq, first.seq, "the new log reuses the old one's numbers");
	await until(async () => (await s.doc()).log === second.log && (await s.doc()).pending[b] !== undefined, 8000);
	await notifiedAt(s, 0);
	await until(async () => (await s.inputs("watch")).length === 2 && (await s.quiet()), 8000);
	const told = (await s.daemon.harness.snapshot(RunNews, BG))!.told;
	assert.deepEqual([told[`${a}:LOOK`]!.requestId, told[`${b}:LOOK`]!.requestId], [`runs:kit:${first.log}:${first.seq}`, `runs:kit:${second.log}:${second.seq}`]);
});

test("an empty run log file is no log yet, and a batch another path already told leaves no gap", async (t) => {
	const empty = await tempDir();
	t.after(empty.cleanup);
	writeFileSync(join(empty.dir, "runlog.sqlite"), "");
	assert.equal(readRunLog(join(empty.dir, "runlog.sqlite"), 0), undefined);
	const s = await subscribed(t, "on", { watch: { enabled: true, gapMinutes: 10 } });
	const [a, b] = ["task-uuuu-0001", "task-uuuu-0002"];
	replace(s.file, heading("LOOK", "Told", a) + heading("LOOK", "Next", b));
	s.append({ kind: "launched", task: "task-old0-0001", run: "warm" });
	await caughtUp(s, 1);
	await notifiedAt(s, Date.now());
	s.append({ kind: "launched", task: a, run: "a1" });
	const done = s.append({ kind: "finished", task: a, run: "a1", outcome: "look" });
	await caughtUp(s, done.seq);
	await s.daemon.harness.commit((tx) => tell(tx, a, "LOOK", { seenAt: Date.now(), via: "watch", requestId: "watch:test" }), BG);
	await notifiedAt(s, 0);
	await until(async () => Object.keys((await s.doc()).pending).length === 0, 8000);
	assert.equal((await s.doc()).notified, 0, "no notice, so no gap");
	s.append({ kind: "launched", task: b, run: "b1" });
	s.append({ kind: "finished", task: b, run: "b1", outcome: "look" });
	await until(async () => (await s.inputs("watch")).length === 1 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /«Next»/);
	assert.ok(!s.heard.at(-1)!.includes("«Told»"));
});

test("a watch line written at its batch waits out the settle time before its missing pair counts", () => {
	const seenAt = 10 * 60_000;
	const line: ParityRecord = { path: "legacy", via: "watch", host: "kit", task: "task-vvvv-0001", signal: "LOOK", seenAt, requestId: "watch:1", subscribed: true, covered: true, toldAt: seenAt + 20 * 60_000 };
	const now = seenAt + 30 * 60_000;
	assert.deepEqual([compareParity([line], now).missing.length, compareParity([line], now, 5 * 60_000, 15 * 60_000).recent], [1, 1]);
});

// Round 2 review (Null): regressions for findings 1-3.

test("a batch waits until the backlog is read, so a change back to work on a later page cancels it", async (t) => {
	const s = await subscribed(t, "on", { watch: { enabled: true, gapMinutes: 0 }, rhythm: notYet() });
	const [unblocked, still] = ["task-wwww-0001", "task-wwww-0002"];
	replace(s.file, heading("WORK", "Unblocked later", unblocked) + heading("WORK", "Still blocked", still));
	const started = Date.now();
	s.append({ kind: "launched", task: unblocked, run: "u1", started });
	s.append({ kind: "launched", task: still, run: "b1", started });
	s.append({ kind: "status", task: unblocked, run: "u1", started, status: "blocked" });
	const held = s.append({ kind: "status", task: still, run: "b1", started, status: "blocked" });
	await until(async () => ((await s.doc())?.cursor ?? 0) >= held.seq && Object.keys((await s.doc()).pending).length === 2, 8000);
	// Closed overnight: 200 other events, then the first worker is back at work; morning comes.
	let last = 0;
	await s.restart(undefined, () => {
		for (let i = 0; i < 200; i++) appendRunEvent(s.log, { kind: "launched", host: "kit", task: `task-fill-${String(i).padStart(4, "0")}`, run: `f${i}` });
		last = appendRunEvent(s.log, { kind: "status", host: "kit", task: unblocked, run: "u1", started, status: "working" }).seq;
		s.config.rhythm = ALL_DAY;
	});
	await until(async () => (await s.inputs("watch")).length === 1 && (await s.quiet()), 8000);
	assert.ok(((await s.doc()).cursor) >= last);
	assert.match(s.heard.at(-1)!, /«Still blocked»/);
	assert.ok(!s.heard.at(-1)!.includes("Unblocked later"), "the change back to work on page 2 cancelled it");
	await new Promise((r) => setTimeout(r, 300));
	assert.equal((await s.inputs()).length, 1);
});

test("news another mode left waiting is dropped when the mode changes", async (t) => {
	const s = await subscribed(t, "shadow", { watch: { enabled: true, gapMinutes: 0 }, rhythm: notYet() });
	const id = "task-xxxx-0001";
	replace(s.file, heading("WORK", "Left waiting", id));
	const started = Date.now();
	s.append({ kind: "launched", task: id, run: "x1", started });
	const blocked = s.append({ kind: "status", task: id, run: "x1", started, status: "blocked" });
	await until(async () => ((await s.doc())?.cursor ?? 0) >= blocked.seq && (await s.doc()).pending[id] !== undefined, 8000);
	await s.restart("off", () => replace(s.file, heading("TODO", "Left waiting", id)));
	await until(async () => (await s.doc()).mode === "off", 8000);
	assert.deepEqual((await s.doc()).pending, {}, "switched off, nothing waits");
	await s.restart("on", () => (s.config.rhythm = ALL_DAY));
	await until(async () => (await s.doc()).mode === "on", 8000);
	await new Promise((r) => setTimeout(r, 300));
	assert.equal((await s.inputs()).length, 0);
	assert.deepEqual(readParity(s.parity), []);
	// Straight from shadow to on, too.
	await s.restart("shadow", () => (s.config.rhythm = notYet()));
	replace(s.file, heading("WORK", "Left waiting", id));
	const again = Date.now();
	s.append({ kind: "launched", task: id, run: "x2", started: again });
	const reblocked = s.append({ kind: "status", task: id, run: "x2", started: again, status: "blocked" });
	await until(async () => ((await s.doc())?.cursor ?? 0) >= reblocked.seq && (await s.doc()).pending[id] !== undefined, 8000);
	await s.restart("on", () => (s.config.rhythm = ALL_DAY));
	await until(async () => (await s.doc()).mode === "on", 8000);
	await new Promise((r) => setTimeout(r, 300));
	assert.deepEqual([(await s.inputs()).length, Object.keys((await s.doc()).pending).length], [0, 0]);
});

test("learned runs take their state from Org, not from an ignored late event, so a review's verdict is still news", async (t) => {
	const id = "task-yyyy-0001";
	const started = Date.now() - 120_000;
	const s = await subscribed(t, "on", { followMs: 60_000, beforeOpen: ({ file, log }) => {
		writeFileSync(file, heading("LOOK", "Reviewed", id, ":REVIEW: agent\n:REVIEW_PHASE: review\n"));
		const at = started;
		appendRunEvent(log, { kind: "launched", host: "kit", task: id, run: "r1", started, at });
		appendRunEvent(log, { kind: "finished", host: "kit", task: id, run: "r1", started, outcome: "look", at: at + 1 });
		// A late worker state after the finish, and another host's record: both ignored.
		appendRunEvent(log, { kind: "status", host: "kit", task: id, run: "r1", started, status: "working", at: at + 2 });
		appendRunEvent(log, { kind: "status", host: "cog", task: id, run: "r9", started, status: "blocked", at: at + 3 });
	} });
	await s.followIt(id, "Reviewed");
	await caughtUp(s, 4);
	const learned = (await s.doc()).runs[id]!;
	assert.deepEqual([learned.signal, learned.unsettled], ["reviewing", undefined], "Org's reading as the finish was read, not its outcome");
	// The verdict at once, with no pause after the learned events: Org's change belongs to its own event.
	replace(s.file, heading("LOOK", "Reviewed", id, ":REVIEW: agent\n:REVIEW_PHASE: human\n"));
	s.append({ kind: "task-changed", task: id, note: "agent review: human" });
	await until(async () => (await s.inputs("follow")).length === 1 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /«Reviewed» \(work\.org\) you queued is now LOOK/);
	assert.equal((await s.daemon.harness.snapshot(RunNews, BG))!.told[`${id}:LOOK`]!.via, "subscription");
});

test("cog's run log, carried into the daemon's mirror, is told under cog's own host and log, once across a re-sent page and a restart", async (t) => {
	const s = await subscribed(t, "on", { hosts: ["kit", "cog"], watch: { enabled: true, gapMinutes: 0 } });
	const cogHeading = (state: string, title: string, id: string) =>
		`* ${state} ${title} :cog:\n:PROPERTIES:\n:ID: ${id}\n:HOST: cog\n:END:\n** Sessions\n- [[herdr:cog/pi:${SESSION}@t1][worker]]\n`;
	const mirror = mirrorFile(s.tmp.paths.state, "cog");
	const LOG = "0f1e2d3c-4b5a-4968-8776-655443322110";
	const events: RunEvent[] = [];
	const carry = (draft: Omit<RunEvent, "seq" | "host" | "at">) => {
		const event = { ...draft, host: "cog", seq: events.length + 1, at: Date.now() } as RunEvent;
		events.push(event);
		mirrorRunEvents(mirror, "cog", LOG, [event]);
		return event;
	};
	const cogDoc = async () => (await s.daemon.harness.snapshot(subscriptionsDoc("cog", "kit"), BG)) as { cursor?: number; log?: string } | undefined;
	replace(s.file, cogHeading("WORK", "Sand the deck", "task-ffff-0001"));
	// What was in cog's log before the daemon first read it is learned, not told.
	carry({ kind: "launched", task: "task-old0-0009", run: "warm", title: "Warm up" });
	await until(async () => ((await cogDoc())?.cursor ?? 0) >= 1, 8000);
	const started = Date.now();
	carry({ kind: "launched", task: "task-ffff-0001", run: "c1", started, title: "Sand the deck" });
	replace(s.file, cogHeading("HOLD", "Sand the deck", "task-ffff-0001"));
	const last = carry({ kind: "finished", task: "task-ffff-0001", run: "c1", started, outcome: "hold" });
	await until(async () => (await s.inputs("watch")).length === 1 && (await s.quiet()), 8000);
	assert.match(s.heard.at(-1)!, /^\[watch\] [^\n]*\n- «Sand the deck» \(work\.org\) on cog is on HOLD/);
	const told = (await s.daemon.harness.snapshot(RunNews, BG))!.told;
	assert.equal(told["task-ffff-0001:HOLD"]!.requestId, `runs:cog:${LOG}:${last.seq}`, "the request ID names cog, its log and its sequence number");
	assert.equal((await cogDoc())!.log, LOG);
	assert.equal((await s.doc())?.log, undefined, "kit's own subscription state never read cog's log");
	// A reconnect sends the same page again, and the daemon restarts: nothing is told twice.
	mirrorRunEvents(mirror, "cog", LOG, events);
	await s.restart();
	await new Promise((r) => setTimeout(r, 400));
	assert.equal((await s.inputs("watch")).length, 1);
	assert.equal((await s.inputs()).length, 1);
});
