import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync } from "node:fs";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { fauxProvider } from "@earendil-works/pi-ai";
import { areaOf, Boards, dueToResume, dueToSettle, RESUME_AFTER_MS, RESUME_PROMPT, RESUME_WINDOW_MS, SETTLE_DONE_MS, SETTLE_RESTED_MS, snoozeWrote, loadAgenda, narration, sessionTasks, nextMidnight, parseDialog, parseLoad, reviewKey, shapeAgenda, shapeAgents, type Agenda, type Task, startPlaces } from "../src/board.ts";
import { Client } from "../src/protocol.ts";
import { recordRunEnd, recordRunStart } from "../src/runs.ts";
import { createLogger } from "../src/runtime.ts";
import { Herdr } from "../src/tools/herdr.ts";
import { Org, orgTime } from "../src/tools/org.ts";
import { attachView, openTestDaemon, tempDir, testConfig, until } from "./helpers.ts";

const SESSION = "0a1b2c3d-0000-4000-8000-000000000001";

function task(key: string, extra: Partial<Task> = {}): Task {
	return { key, file: "projects/demo/demo.org", line: 1, level: 1, title: key, tags: [], path: [], project: "Demo", sessions: [], ...extra };
}

function agenda(tasks: Task[]): Agenda {
	return { generatedAt: 0, today: "2026-11-20", overdue: [], days: [], tasks: Object.fromEntries(tasks.map((t) => [t.key, t])), counts: {}, projects: [] };
}

test("Dialog entries keep who wrote them, their timestamp, and continuation lines", () => {
	assert.deepEqual(parseDialog("- Agent [2026-11-18 Wed 15:40]: Which branch?\n  Main or release.\n- Alex [2026-11-19 Thu]: Main.\n- a loose item"), [
		{ who: "Agent", at: "[2026-11-18 Wed 15:40]", text: "Which branch?\nMain or release." },
		{ who: "Alex", at: "[2026-11-19 Thu]", text: "Main." },
		{ who: "", text: "a loose item" },
	]);
});

test("the agenda splits today's overdue items from today, and shows a deadline this week on its own day", () => {
	const raw = {
		today: "2026-11-20",
		days: [
			{ date: "2026-11-20", entries: [
				{ task: "/o/a.org::3", type: "past-scheduled", extra: "Sched. 2x:", date: "2026-11-18" },
				{ task: "/o/a.org::5", type: "deadline", extra: "2 d. ago:", date: "2026-11-18" },
				{ task: "/o/a.org::9", type: "upcoming-deadline", extra: "In 3 d.:", date: "2026-11-23" },
				{ task: "/o/a.org::11", type: "upcoming-deadline", extra: "In 12 d.:", date: "2026-12-02" },
				{ task: "/o/a.org::7", type: "scheduled", time: "09:30", date: "2026-11-20" },
				{ task: "/o/a.org::13", type: "past-scheduled", extra: "Sched. 3x:", date: "2026-11-17" },
			] },
			{ date: "2026-11-23", entries: [{ task: "/o/a.org::9", type: "deadline", date: "2026-11-23" }] },
		],
		tasks: Object.fromEntries([3, 5, 7, 9, 11, 13].map((line) => [`/o/a.org::${line}`, { file: "/o/a.org", line, level: 2, title: line === 11 ? "t9" : `t${line}`, state: line === 7 ? "WORK" : line === 13 ? null : "TODO", fileTitle: "A", tags: [], path: ["P"], sessions: [], id: null, dialog: null }])),
	};
	const a = shapeAgenda(raw, "/o", 0, (file) => (file === "/o/a.org" ? 1234 : undefined));
	assert.deepEqual(a.overdue.map((e) => e.task), ["a.org::*P/t3", "a.org::*P/t5"], "a past event without a state is not overdue");
	assert.equal(a.projects[0]?.changed, 1234, "a project says when its file last changed");
	assert.deepEqual(a.days[0]!.entries.map((e) => e.task), ["a.org::*P/t7", "a.org::*P/t9::11"], "the deadline on the 23rd waits for its day; timed items first; a repeated path adds its line");
	assert.deepEqual(a.days[1]!.entries.map((e) => [e.task, e.type]), [["a.org::*P/t9", "deadline"]]);
	assert.equal(a.tasks["a.org::*P/t7"]!.file, "a.org");
	assert.deepEqual(a.counts, { TODO: 4, WORK: 1 });
	assert.deepEqual(a.projects, [{ file: "a.org", title: "A", area: "other", counts: { TODO: 4, WORK: 1 }, changed: 1234 }]);
	assert.deepEqual(["projects/june/june.org", "projects/canalta.org", "areas/house.org", "finance/finance.org", "todo.org", "calendar/family.org", "feeds/asana.org", "projects.org"].map(areaOf), ["projects", "projects", "areas", "finance", "todo", "other", "other", "other"]);
});

test("a session linked from several tasks is the one in progress, else one still open, never one already done first", () => {
	const link = "herdr:kit/claude:040bd076-128e-42de-86a9-7e68de752c32@t2g";
	const t = (key: string, state?: string) => ({ key, file: "w.org", line: 1, title: key, ...(state ? { state } : {}), tags: [], path: [], sessions: [link] }) as unknown as Task;
	const pick = (...tasks: Task[]) => sessionTasks({ tasks: Object.fromEntries(tasks.map((x) => [x.key, x])) }).get("040bd076-128e-42de-86a9-7e68de752c32")?.key;
	assert.equal(pick(t("design", "DONE"), t("floor", "LOOK"), t("crew", "WORK")), "crew");
	assert.equal(pick(t("crew", "WORK"), t("design", "DONE")), "crew");
	assert.equal(pick(t("design", "DONE"), t("floor", "LOOK")), "floor");
	assert.equal(pick(t("design", "DONE")), "design", "a closed task is still its task when it has no other");
});

test("agents join their tasks and rank what needs the user: a blocked worker, then a new review; HOLD and agent reviews are not theirs", () => {
	const now = Date.UTC(2026, 10, 20, 20);
	const tasks = [
		task("id:run", { id: "run", state: "WORK" }),
		task("id:asks", { id: "asks", state: "HOLD", dialog: [{ who: "Agent", at: "[x]", text: "Which branch?" }], sessions: [`herdr:cog/claude:${SESSION}@t4`] }),
		task("id:dev", { id: "dev", state: "LOOK", devReview: true }),
		task("id:rev", { id: "rev", state: "AUTO", reviewParent: "dev" }),
		task("id:checked", { id: "checked", state: "LOOK", reviewParent: "other" }),
		task("id:standing", { state: "LOOK", review: "agent" }),
		task("id:human", { state: "LOOK", review: "agent", reviewPhase: "human" }),
		task("id:question", { state: "LOOK", review: "agent", asked: "[2026-11-20 Fri 12:00]" }),
		task("id:stuck", { state: "HOLD", reviewParent: "elsewhere", asked: "[2026-11-21 Sat 00:17]" }),
		task("id:review", { state: "LOOK", headline: { text: "Done, check it.", state: "LOOK", at: now - 60_000 } }),
		task("id:seen", { state: "LOOK", headline: { text: "Old.", state: "LOOK", at: now - 3_600_000 } }),
		task("id:later", { state: "AUTO", scheduled: "<2026-11-22 Sun 09:00>", host: "kit", agent: "pi" }),
		task("id:sooner", { state: "AUTO", scheduled: "<2026-11-21 Sat 04:30>", host: "kit", agent: "pi" }),
		task("id:finished", { state: "DONE", headline: { text: "All green.", state: "DONE", at: now - 7_200_000 } }),
		task("id:stale", { state: "DONE", headline: { text: "Last week.", state: "DONE", at: now - 8 * 86_400_000 } }),
		task("id:answered", { id: "answered", state: "LOOK", asked: "[2026-11-20 Fri 13:00]", headline: { text: "Which way?", state: "LOOK", at: now - 60_000 } }),
	];
	const board = agenda(tasks);
	const workers = [
		{ host: "kit", terminal: "t7", agent: "pi", status: "blocked", cwd: "/w", task: "run" },
		{ host: "cog", terminal: "t4", agent: "claude", status: "idle", cwd: "/w", session: SESSION },
		{ host: "kit", terminal: "t9", agent: "claude", status: "working", cwd: "/w" },
		// Answered in its own terminal, so working again with the task still at LOOK: not the user's move, nor recent.
		{ host: "kit", terminal: "t2", agent: "claude", status: "working", cwd: "/w", task: "answered" },
	];
	const seen = new Set([reviewKey(board.tasks["id:seen"]!)]);
	const a = shapeAgents({ workers, hosts: [{ host: "kit", ok: true }], agenda: board, seen, now });
	assert.deepEqual(a.workers.map((w) => w.taskKey), ["id:run", "id:asks", undefined, "id:answered"]);
	// A HOLD with an agent's question waits on the outside world; a standing review before its verdict is the agents';
	// after it, the user's checks are theirs, and a question is always theirs.
	assert.deepEqual(a.needs.map((n) => [n.level, n.kind, n.task]), [[1, "blocked", "id:run"], [2, "review", "id:review"], [2, "review", "id:human"], [2, "asks", "id:question"], [2, "asks", "id:stuck"]]);
	assert.deepEqual(a.reviewing, ["id:dev", "id:checked", "id:standing"]);
	assert.deepEqual(a.needs[0]!.worker, { host: "kit", terminal: "t7" });
	assert.deepEqual(a.queued, ["id:rev", "id:sooner", "id:later"]);
	assert.deepEqual(a.recent, ["id:seen", "id:finished"], "a review already in needs is not repeated; last week is gone");
	assert.deepEqual(Object.keys(a.tasks).sort(), ["id:answered", "id:asks", "id:checked", "id:dev", "id:finished", "id:human", "id:later", "id:question", "id:rev", "id:review", "id:run", "id:seen", "id:sooner", "id:standing", "id:stuck"]);
});

test("a snoozed review stays off needs you until its SCHEDULED time, then comes back even if seen; a new report wakes it", () => {
	const now = Date.UTC(2026, 11, 18, 20);
	const report = (at: number) => ({ text: "Ready.", state: "LOOK", at });
	const tasks = [
		task("id:asleep", { state: "LOOK", headline: report(now - 60_000), scheduledAt: now + 3_600_000, scheduled: "<2026-12-19 Sat 09:00>" }),
		task("id:later", { state: "LOOK", headline: report(now - 60_000), scheduledAt: now + 7_200_000, scheduled: "<2026-12-19 Sat 10:00>" }),
		task("id:woke", { state: "LOOK", headline: report(now - 7_200_000), scheduledAt: now - 60_000, scheduled: "<2026-12-18 Fri 12:59>" }),
		task("id:asked", { state: "LOOK", headline: report(now - 60_000), asked: "[2026-12-18 Fri 12:59]", scheduledAt: now + 3_600_000 }),
	];
	const board = agenda(tasks);
	// id:asked was snoozed before its question came: its mark then had no ASKED, so the question wakes it.
	const snoozed = new Set([reviewKey(board.tasks["id:asleep"]!), reviewKey(board.tasks["id:later"]!), reviewKey(board.tasks["id:woke"]!), reviewKey({ ...board.tasks["id:asked"]!, asked: undefined })]);
	const seen = new Set([reviewKey(board.tasks["id:woke"]!), reviewKey(board.tasks["id:asleep"]!)]);
	const a = shapeAgents({ workers: [], hosts: [], agenda: board, seen, snoozed, now });
	assert.deepEqual(a.needs.map((n) => [n.kind, n.task, n.since]).sort(), [["asks", "id:asked", now - 60_000], ["review", "id:woke", now - 60_000]], "woken at its time, it sorts as new");
	assert.deepEqual(a.snoozed, ["id:asleep", "id:later"], "soonest to wake first");
	assert.ok(a.tasks["id:later"], "the board carries a snoozed task");
	assert.deepEqual(shapeAgents({ workers: [], hosts: [], agenda: board, seen: new Set(), now }).snoozed, [], "nothing snoozed by default");
});

test("June settles a dispatched session a full quarter hour after its work is DONE and it rests, and any session after three days", () => {
	const zone = "America/Edmonton";
	const at = (stamp: string) => orgTime(stamp, zone)!;
	const DONE_AT = "[2026-12-21 Mon 19:18]";
	const link = (n: number) => `herdr:kit/claude:${SESSION.replace(/1$/, String(n))}@t${n}`;
	const mine = { status: "done", session: SESSION, task: "own", taskKey: "id:own", dispatched: true, ownTerminal: true };
	const rested = at("[2026-12-21 Mon 17:47]");
	const own = (extra: Partial<Task> = {}) => task("id:own", { id: "own", state: "DONE", closed: DONE_AT, sessions: [link(1)], ...extra });
	const due = (now: number, extra: object = {}, tasks: Task[] = [own()]) =>
		dueToSettle([{ host: "kit", terminal: "t1", agent: "claude", cwd: "/w", changedAt: rested, ...mine, ...extra } as never], agenda(tasks).tasks, now, zone)[0]?.reason;
	// The stamp has no seconds, so the quarter hour counts from the end of its minute.
	const end = at(DONE_AT) + 60_000 + SETTLE_DONE_MS;

	// t7k, 2026-12-21: at rest since 17:47, its task DONE at 19:18:16, closed 14 seconds later.
	assert.equal(due(at(DONE_AT) + 30_000), undefined, "DONE starts the quarter hour of a session already at rest");
	assert.equal(due(end - 1), undefined);
	assert.equal(due(end), "done");
	assert.equal(due(end, { status: "idle" }), "done");
	// A turn after DONE starts it again.
	const later = at(DONE_AT) + 40 * 60_000;
	assert.equal(due(later + SETTLE_DONE_MS - 1, { changedAt: later }), undefined);
	assert.equal(due(later + SETTLE_DONE_MS, { changedAt: later }), "done");

	// t7h, 2026-12-21: started by hand in a shell, linked from finished tasks, its last turn at 18:52:15.
	const days = rested + SETTLE_RESTED_MS;
	for (const [why, extra] of Object.entries({
		"started by hand": { dispatched: undefined, ownTerminal: undefined, task: undefined },
		"a shell of the user's the dispatcher adopted": { ownTerminal: undefined },
		"another session than its task links": { session: SESSION.replace(/1$/, "2") },
	})) {
		assert.equal(due(days - 1, extra), undefined, why);
		assert.equal(due(days, extra), "rested", `${why}: three days still apply`);
	}

	const other = (extra: Partial<Task>) => task("id:other", { id: "other", sessions: [link(1)], ...extra });
	for (const state of ["TODO", "AUTO", "WORK", "LOOK", "HOLD"]) {
		assert.equal(due(days - 1, {}, [own({ state })]), undefined, state);
		assert.equal(due(days - 1, {}, [own(), other({ state })]), undefined, `another task linking it is ${state}`);
	}
	assert.equal(due(days - 1, {}, []), undefined, "its task is not on the board");
	const last = "[2026-12-21 Mon 20:05]";
	assert.equal(due(end, {}, [own(), other({ state: "DONE", closed: last })]), undefined, "the last task to finish counts");
	assert.equal(due(at(last) + 60_000 + SETTLE_DONE_MS, {}, [own(), other({ state: "DONE", closed: last })]), "done");
	assert.equal(due(end, {}, [own(), other({})]), "done", "a heading without a state is no open work");
	for (const closed of [undefined, "[2026-12-21 Mon]", "19:18", "soon"]) {
		assert.equal(due(days - 1, {}, [own({ closed })]), undefined, `CLOSED ${closed}`);
		assert.equal(due(days - 1, {}, [own(), other({ state: "DONE", closed })]), undefined, `another's CLOSED ${closed}`);
		assert.equal(due(days, {}, [own({ closed })]), "rested");
	}
});

test("a terminal is the dispatcher's own with every label it gives a worker and the agent as its program", async () => {
	const labels = { "org.dispatch": "kit", "org.task": "t", "org.run": "r", "org.agent": "claude", "org.session": SESSION, "org.launch": "r" };
	const without = (label: string) => ({ labels: Object.fromEntries(Object.entries(labels).filter(([k]) => k !== label)) });
	const own = async (extra: object = {}) => {
		const record = { address: "t1", agent: "claude", state: "live", status: { state: "done" }, pid: 100, foreground: { pid: 100 }, labels, ...extra };
		const herdr = new Herdr(testConfig("/w").herdr, async (argv) => JSON.stringify(argv.includes("ls") ? { terminals: [{ ...record, status: "done" }] } : record));
		return (await herdr.agents("kit"))[0]!.ownTerminal === true;
	};
	assert.equal(await own(), true);
	for (const label of ["org.dispatch", "org.task", "org.run", "org.session", "org.launch"]) assert.equal(await own(without(label)), false, label);
	for (const extra of [{ foreground: { pid: 101 } }, { foreground: null }, { pid: undefined }, { pid: undefined, foreground: null }]) assert.equal(await own(extra), false, JSON.stringify(extra));
});

test("three days at rest settle any session June can resume, and none at work, on a dialog or without a time", () => {
	const now = Date.UTC(2026, 11, 18, 20);
	const tasks = agenda([task("id:done", { state: "DONE" }), task("id:open", { state: "LOOK" })]).tasks;
	const w = (terminal: string, extra: object) => ({ host: "kit", terminal, agent: "claude", status: "done", cwd: "/w", session: SESSION, ...extra });
	const workers = [
		w("t3", { taskKey: "id:open", changedAt: now - SETTLE_RESTED_MS }),
		w("t4", { taskKey: "id:open", changedAt: now - SETTLE_RESTED_MS + 60_000 }),
		w("t5", { status: "idle", changedAt: now - SETTLE_RESTED_MS }),
		w("t6", { status: "working", taskKey: "id:done", changedAt: now - SETTLE_RESTED_MS }),
		w("t7", { status: "blocked", changedAt: now - SETTLE_RESTED_MS }),
		w("t8", { session: undefined, taskKey: "id:done", changedAt: now - SETTLE_RESTED_MS }),
		w("t9", { agent: "opencode", changedAt: now - SETTLE_RESTED_MS }),
		w("ta", { taskKey: "id:done" }),
	];
	assert.deepEqual(dueToSettle(workers, tasks, now).map((d) => [d.worker.terminal, d.reason]), [["t3", "rested"], ["t5", "rested"]]);
});

test("settling closes a resting session's terminal and refuses one at work; June settles only the dispatcher's own once DONE", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const zone = "America/Edmonton";
	const base = testConfig(tmp.dir);
	const config = { ...base, topology: { ...base.topology, zone } } as typeof base;
	const old = Date.now() - 60 * 60_000;
	const session = (address: string) => SESSION.replace(/1$/, address.slice(1));
	const stamp = (ms: number) => `[${new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short" }).format(ms)} Mon ${new Intl.DateTimeFormat("sv-SE", { timeZone: zone, timeStyle: "short" }).format(ms)}]`;
	// t3 is the dispatcher's own; t4 the same, but DONE only now; t5 a shell of the user's it adopted; t6 started by
	// hand; t7 the dispatcher's own, which answers a follow-up between June's look and her settling it; t8 a session the
	// user reopened from its link, so the agent is its terminal's program, and the dispatcher then adopted.
	const live: Record<string, { status: string; at: number; run?: true; shell?: true; opened?: true; june?: true }> = {
		t1: { status: "done", at: Date.now() }, t2: { status: "working", at: old },
		t3: { status: "done", at: old, run: true }, t4: { status: "done", at: old, run: true },
		t5: { status: "done", at: old, run: true, shell: true }, t6: { status: "done", at: old, shell: true }, t7: { status: "done", at: old, run: true },
		t8: { status: "done", at: old, run: true, opened: true },
	};
	const killed: string[] = [];
	const gets: Record<string, number> = {};
	const record = (address: string) => {
		const l = live[address]!;
		return { address, state: "live", status: { state: l.status, ...(l.june ? { app: "june" } : {}) }, status_ms: address === "t7" && gets[address]! > 1 ? Date.now() : l.at, pid: 100, foreground: { pid: l.shell ? 101 : 100 },
			labels: { "org.session": session(address), ...(l.run ? { "org.dispatch": "kit", "org.run": "r", "org.task": address, ...(l.opened ? {} : { "org.launch": "r" }) } : {}) } };
	};
	const herdr = new Herdr(config.herdr, async (argv) => {
		if (argv.includes("ls")) return JSON.stringify({ terminals: Object.keys(live).map((address) => ({ address, agent: "claude-code", state: "live", status: live[address]!.status })) });
		if (argv.includes("kill")) { const address = argv[argv.indexOf("kill") + 1]!; killed.push(address); delete live[address]; return "{}"; }
		if (argv.includes("get")) { const address = argv[argv.indexOf("get") + 1]!; gets[address] = (gets[address] ?? 0) + 1; return live[address] ? JSON.stringify(record(address)) : ""; }
		return "";
	});
	const tasks = Object.fromEntries(["t3", "t4", "t5", "t6", "t7", "t8"].map((id, line) => [`id:${id}`, { file: "/o/w.org", line, level: 1, title: id, id, state: "DONE", tags: [], path: [],
		closed: stamp(id === "t4" ? Date.now() : old), sessions: [`herdr:kit/claude:${session(id)}@${id}`] }]));
	const boards = new Boards({ config: { ...config, org: { ...config.org, root: "/o" } }, herdr, seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), run: exportRun(() => tasks) });
	t.after(() => boards.stop());
	const first = await boards.agents(0);
	assert.deepEqual(first.value.workers.filter((w) => w.ownTerminal).map((w) => w.terminal), ["t3", "t4", "t7"]);
	assert.equal(first.value.workers.find((w) => w.terminal === "t5")?.dispatched, true, "an adopted shell is still the dispatcher's run");
	await until(() => killed.includes("t3") && gets.t7! > 1);
	await new Promise((resolve) => setTimeout(resolve, 100));
	assert.deepEqual(killed, ["t3"], "only the dispatcher's own, at rest and DONE a quarter hour");
	await assert.rejects(boards.settle("kit", "t2"), /working; only a resting session is settled/);
	for (const terminal of ["t1", "t5", "t6"]) await boards.settle("kit", terminal);
	await assert.rejects(boards.settle("kit", "t1"), /kit\/t1 is already closed/, "a second settle says so");
	assert.deepEqual(killed, ["t3", "t1", "t5", "t6"], "the user settles any session at rest, at once");
	live.t9 = { status: "blocked", at: old };
	live.ta = { status: "done", at: old, june: true };
	await assert.rejects(boards.settle("kit", "ta", true), /June's own/, "never June herself");
	await boards.settle("kit", "t9", true);
	await boards.settle("kit", "t2", true);
	assert.deepEqual(killed.slice(4), ["t9", "t2"], "one waiting or at work, once the user said so");
	live.t2 = { status: "working", at: old };
	delete live.ta;
	assert.deepEqual((await boards.agents(0)).value.workers.map((w) => w.terminal).sort(), ["t2", "t4", "t7", "t8"]);
});

test("June resumes a hand-started session once its account's limit resets, and leaves it to settle until then", () => {
	const now = Date.UTC(2026, 11, 19, 20);
	const limit = (until: number | undefined) => ({ at: now - 3_600_000, text: "You've hit your 5-hour limit", ...(until !== undefined ? { until } : {}) });
	const w = (terminal: string, extra: object) => ({ host: "kit", terminal, agent: "claude", status: "done", cwd: "/w", session: SESSION, changedAt: now - SETTLE_RESTED_MS, ...extra });
	const workers = [
		w("t1", { limit: limit(now - RESUME_AFTER_MS) }),
		w("t2", { limit: limit(now - RESUME_AFTER_MS + 60_000) }),
		w("t3", { limit: limit(now - RESUME_AFTER_MS - RESUME_WINDOW_MS) }),
		w("t4", { limit: limit(now - 3_600_000), dispatched: true }),
		w("t5", { limit: limit(now - 3_600_000), status: "working" }),
		w("t6", { limit: limit(undefined) }),
		w("t7", { limit: limit(now - 3_600_000), agent: "pi" }),
		w("t8", { limit: limit(now - 3_600_000), agent: "codex", status: "idle" }),
		w("t9", {}),
	];
	assert.deepEqual(dueToResume(workers, now).map((x) => x.terminal), ["t1", "t8"],
		"two minutes past its reset and under twelve hours; never a dispatched run, one at work, one with no reset time, or a harness June cannot read");
	assert.deepEqual(dueToSettle(workers, {}, now).map((d) => d.worker.terminal), ["t3", "t4", "t6", "t7", "t9"], "one waiting on its reset is not settled meanwhile");
});

test("a resting session whose latest turn hit its limit is told to go on once it resets, once", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	const at = Date.now() - 3_600_000;
	const reset = Date.now() - RESUME_AFTER_MS - 60_000;
	const hhmm = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(reset)).replace(" ", "").toLowerCase();
	const line = JSON.stringify({ type: "assistant", timestamp: new Date(at).toISOString(), isApiErrorMessage: true, error: "rate_limit", message: { stop_reason: "stop_sequence", content: [{ type: "text", text: `You've hit your 5-hour limit · resets ${hhmm} (UTC)` }] } });
	const sent: string[][] = [];
	const live: Record<string, string> = { t1: "done", t2: "done" };
	const herdr = new Herdr(config.herdr, async (argv) => {
		if (argv[0] === "sh") return `== t1\n${line}\n== t2\n`;
		if (argv.includes("ls")) return JSON.stringify({ terminals: Object.keys(live).map((address) => ({ address, agent: "claude-code", state: "live", status: live[address] })) });
		if (argv.includes("get")) { const address = argv[argv.indexOf("get") + 1]!; return JSON.stringify({ address, state: "live", status: { state: live[address] }, status_ms: at, labels: { "org.session": SESSION } }); }
		if (argv.includes("send")) { sent.push(argv.slice(argv.indexOf("send") + 1, argv.indexOf("send") + 3)); return "{}"; }
		return "";
	});
	const boards = new Boards({ config: { ...config, org: { ...config.org, root: "/o" } }, herdr, seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), run: exportRun(() => ({})) });
	t.after(() => boards.stop());
	const first = await boards.agents(0);
	assert.equal(first.value.workers.find((w) => w.terminal === "t1")?.limit?.until !== undefined, true, "the limit and its reset are on the worker");
	await until(() => sent.length > 0);
	assert.deepEqual(sent, [["t1", RESUME_PROMPT]], "only the one whose limit reset");
	await boards.agents(0);
	await new Promise((r) => setTimeout(r, 50));
	assert.equal(sent.length, 1, "once per limit");
});

test("a resting session gets a suggestion for its latest turn, once; one at work or a dispatched run not waiting on the user does not", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	const at = Date.now() - 60_000;
	const reply = (text: string, when: number) => JSON.stringify({ type: "assistant", timestamp: new Date(when).toISOString(), message: { id: `m${when}`, model: "claude-opus-5-5", stop_reason: "end_turn", content: [{ type: "text", text }] } });
	let said = reply("Tests pass. Push to main?", at);
	let changed = at;
	const live: Record<string, { status: string; labels: Record<string, string> }> = {
		t1: { status: "done", labels: { "org.session": SESSION } },
		t2: { status: "working", labels: {} },
		t3: { status: "done", labels: { "org.dispatch": "1", "org.task": "run" } },
	};
	const herdr = new Herdr(config.herdr, async (argv) => {
		if (argv[0] === "sh") return Object.keys(live).map((k) => `== ${k}\n${said}\n`).join("");
		if (argv.includes("ls")) return JSON.stringify({ terminals: Object.entries(live).map(([address, l]) => ({ address, agent: "claude-code", state: "live", status: l.status })) });
		if (argv.includes("get")) { const address = argv[argv.indexOf("get") + 1]!; return JSON.stringify({ address, state: "live", status: { state: live[address]!.status }, status_ms: changed, labels: live[address]!.labels }); }
		return "";
	});
	const asked: string[] = [];
	const suggest = async (input: { said: string; user: string; model: string }) => { assert.equal(input.model, "claude-opus-5-5", "the model that did the turn"); asked.push(input.said); return [`yes, push it (${asked.length})`]; };
	const boards = new Boards({ config: { ...config, user: { name: "Jon" }, org: { ...config.org, root: "/o" } }, herdr, suggest, seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), run: exportRun(() => ({ "id:run": { ...evalTask("A dispatched run", 1_000), id: "run", state: "WORK" } })) });
	t.after(() => boards.stop());
	await boards.agents(0);
	await until(async () => (await boards.agents()).value.workers.some((w) => w.suggestion));
	const workers = (await boards.agents()).value.workers;
	assert.deepEqual(workers.map((w) => [w.terminal, w.suggestion]), [["t1", "yes, push it (1)"], ["t2", undefined], ["t3", undefined]]);
	assert.deepEqual(asked, ["Tests pass. Push to main?"], "asked once, for the resting session only");
	await boards.agents(0);
	await new Promise((r) => setTimeout(r, 50));
	assert.equal(asked.length, 1, "once per turn");
	// It works again: the suggestion goes; its next reply gets a new one.
	live.t1!.status = "working";
	assert.equal((await boards.agents(0)).value.workers.find((w) => w.terminal === "t1")!.suggestion, undefined, "none while it works");
	live.t1!.status = "done";
	changed = at + 30_000;
	said = reply("Pushed. Anything else?", at + 30_000);
	await boards.agents(0);
	await until(async () => (await boards.agents()).value.workers.find((w) => w.terminal === "t1")?.suggestion === "yes, push it (2)");
	assert.deepEqual(asked, ["Tests pass. Push to main?", "Pushed. Anything else?"]);
	const host = config.herdr.host;
	// Asked for, a session gets one whatever it is at; what was seen does not come again.
	live.t1!.status = "working";
	await boards.agents(0);
	assert.deepEqual(await boards.suggestFor({ host: host, terminal: "t1" }, []), ["yes, push it (3)"]);
	assert.equal(asked[2], "", "at work, its last reply is not what is answered");
	live.t1!.status = "done";
	await boards.agents(0);
	assert.deepEqual(await boards.suggestFor({ host: host, terminal: "t1" }, ["something else"]), ["yes, push it (4)"]);
	assert.deepEqual(await boards.suggestFor({ host: host, terminal: "t1" }, ["Yes, push it (5)"]), []);
	await assert.rejects(boards.suggestFor({ host: host, terminal: "t9" }, []), /no longer running/);
});

/** A fake export: the tasks given, as june-agenda.el prints them, on its last line after a log line. */
function exportRun(tasks: () => Record<string, object>) {
	return async (argv: readonly string[]) => {
		if (argv.includes("june-agenda-export")) return `org-dispatch: a log line\n${JSON.stringify({ today: "2026-11-20", days: [{ date: "2026-11-20", entries: [] }], tasks: tasks() })}\n`;
		throw new Error(`unexpected ${argv.join(" ")}`);
	};
}

const evalTask = (title: string, at: number) => ({ file: "/o/w.org", line: 1, level: 1, title, state: "LOOK", tags: [], path: [], sessions: [], headline: title, headlineState: "LOOK", headlineAt: String(at / 1000) });

test("reviews present when marks start count as seen; a new one is a need until it is seen", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	let tasks: Record<string, object> = { "id:old": evalTask("Old review", 1_000_000) };
	const herdr = new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] }));
	const seenFile = join(tmp.dir, "seen.json");
	const boards = new Boards({ config: { ...config, org: { ...config.org, root: "/o" } }, herdr, seenFile, log: createLogger({ sink: () => {} }), run: exportRun(() => tasks) });
	t.after(() => boards.stop());
	assert.deepEqual((await boards.agents()).value.needs, []);
	tasks = { ...tasks, "id:new": evalTask("New review", 2_000_000) };
	const changed = (await boards.agents(0));
	await boards.agenda(0);
	const after = await boards.agents(0);
	assert.ok(changed.revision);
	assert.deepEqual(after.value.needs.map((n) => n.task), ["id:new"]);
	const marked = await boards.seen(["id:new"]);
	assert.deepEqual(marked.value.needs, []);
	assert.notEqual(marked.revision, after.revision);
	assert.equal(JSON.parse(await readFile(seenFile, "utf8")).length, 2);
});

test("a host out of reach says when it last answered", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	let down = false;
	const herdr = new Herdr(config.herdr, async () => { if (down) throw new Error("no route to host"); return JSON.stringify({ terminals: [] }); });
	const boards = new Boards({ config: { ...config, org: { ...config.org, root: "/o" } }, herdr, seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), run: exportRun(() => ({})) });
	t.after(() => boards.stop());
	const before = Date.now();
	const up = (await boards.agents(0)).value.hosts;
	assert.ok(up.length > 0 && up.every((h) => h.ok && h.seenAt === undefined), "a host in reach carries no time");
	down = true;
	const out = (await boards.agents(0)).value.hosts;
	assert.ok(out.every((h) => !h.ok && typeof h.seenAt === "number" && h.seenAt >= before && h.seenAt <= Date.now()));
});

test("a client asks for the boards, and its view state then carries their revisions", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	const herdr = new Herdr(config.herdr, async (argv) =>
		argv.includes("ls") ? JSON.stringify({ terminals: [{ address: "t7", agent: "pi", state: "live", status: "blocked" }] })
		: argv.includes("read") ? `● Push to main or open a branch?\n Allow git push origin main?\n${"─".repeat(40)}\n❯ \n${"─".repeat(40)}\n`
		: JSON.stringify({ address: "t7", state: "live", labels: { "org.task": "w" } }));
	const boards = new Boards({ config: { ...config, org: { ...config.org, root: "/o" } }, herdr, seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), run: exportRun(() => ({ "id:w": { ...evalTask("Worker task", 1_000_000), id: "w", state: "WORK" } })), agentsMs: 50 });
	await openTestDaemon({ ...tmp, faux: fauxProvider(), boards });
	const view = await attachView(tmp.paths.socket);
	t.after(() => view.close());
	assert.equal(view.state().boards, undefined, "no revisions before anyone asks");
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	const agendaReply = await client.request({ op: "agenda", requestId: randomUUID() });
	assert.equal(agendaReply.type, "agenda");
	const agentsReply = await client.request({ op: "agents", requestId: randomUUID() });
	assert.ok(agentsReply.type === "agents");
	assert.deepEqual(agentsReply.agents.needs.map((n) => [n.kind, n.task]), [["blocked", "id:w"]]);
	assert.deepEqual([agentsReply.agents.workers[0]!.line, agentsReply.agents.workers[0]!.tail], ["Push to main or open a branch?", ["● Push to main or open a branch?", " Allow git push origin main?"]], "a blocked session's screen is read for the floor");
	await until(() => view.state().boards?.agents === agentsReply.revision);
	assert.equal(view.state().boards?.agenda, agendaReply.type === "agenda" ? agendaReply.revision : "");
	const refused = await client.request({ op: "seen", requestId: randomUUID(), keys: "id:w" as never });
	assert.equal(refused.type, "error");
});

let hasEmacs = false;
try { execFileSync("emacs", ["--version"], { stdio: "ignore" }); hasEmacs = true; } catch { /* The export test needs Emacs. */ }

/** Today as the export's Emacs sees it, from the system's zone data rather than Node's bundled copy. */
function orgToday(): string {
	const el = fileURLToPath(new URL("../org/dispatch/org-dispatch.el", import.meta.url));
	return execFileSync("emacs", ["-Q", "--batch", "-l", el, "--eval", '(princ (format-time-string "%F"))'], { encoding: "utf8", env: { ...process.env, TZDIR: process.env.TZDIR ?? "/etc/zoneinfo" }, stdio: ["ignore", "pipe", "ignore"] }).trim();
}

/** An Org date `days` from today, as Org writes it, with an optional time. */
function stamp(days: number, time = "", open = "<", close = ">"): string {
	const at = new Date(`${orgToday()}T12:00:00Z`);
	at.setUTCDate(at.getUTCDate() + days);
	const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][at.getUTCDay()];
	return `${open}${at.toISOString().slice(0, 10)} ${weekday}${time ? ` ${time}` : ""}${close}`;
}

test("the Emacs export follows Org's agenda and reads tasks, AUTO defaults, what was said and sessions", { skip: !hasEmacs }, async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const root = join(tmp.dir, "org");
	await mkdir(join(root, "projects", "demo"), { recursive: true });
	await mkdir(join(tmp.dir, "june"));
	await writeFile(join(tmp.dir, "june", "config.json"), JSON.stringify({ dispatch: { hosts: ["kit", "cog"], host: "cog", agent: "claude" } }));
	const file = join(root, "projects", "demo", "demo.org");
	await writeFile(file, `#+TITLE: Demo

* TODO Overdue thing
DEADLINE: ${stamp(-2)}

* TODO Today thing
SCHEDULED: ${stamp(0, "09:30")}
:PROPERTIES:
:SUGGEST: no
:END:

* Weekly planning
${stamp(0, "14:00")}

* TODO [#A] Due soon :work:
DEADLINE: ${stamp(3)}
:PROPERTIES:
:REPEAT_TO_STATE: TODO
:SUGGEST: yes
:END:

* AUTO Queued work
SCHEDULED: ${stamp(1, "23:30")}
:PROPERTIES:
:REPEAT_TO_STATE: AUTO
:END:

* HOLD Waiting for Alex
:PROPERTIES:
:ID: 5b0c6c4e-1111-4222-8333-444455556666
:END:
:LOGBOOK:
- Agent [2026-11-18 Wed 15:40]: Which branch? Main or release.
- State "HOLD"       from "WORK"       [2026-11-18 Wed 15:40] \\\\
  Which branch should it use?
:END:
** Sessions
- [[herdr:kit/claude:${SESSION}@t9][claude@kit]]

* LOOK Review of the waiting task
:PROPERTIES:
:REVIEW: yes
:REVIEW_PARENT: 5b0c6c4e-1111-4222-8333-444455556666
:END:

* DONE Finished recently
CLOSED: ${stamp(-1, "10:00", "[", "]")}

* DONE Finished long ago
CLOSED: [2026-01-01 Thu 10:00]

* Plain note
`);
	const list = join(tmp.dir, "agenda-files");
	await writeFile(list, `${file}\n${join(root, "missing.org")}\n`);
	const a = await loadAgenda(list, root, undefined, { JUNE_CONFIG_DIR: join(tmp.dir, "june"), ORG_DISPATCH_HOSTS: "kit cog" });
	const titles = (entries: { task: string }[]) => entries.map((e) => a.tasks[e.task]!.title);
	assert.deepEqual(titles(a.overdue), ["Overdue thing"]);
	assert.deepEqual(titles(a.days[0]!.entries).sort(), ["Today thing", "Weekly planning"]);
	assert.equal(a.days[0]!.entries.find((e) => a.tasks[e.task]!.title === "Today thing")!.time, "09:30");
	assert.deepEqual(a.days.map((d) => titles(d.entries).includes("Due soon")), [false, false, false, true, false, false, false, false, false, false, false, false, false, false]);
	assert.deepEqual(titles(a.days[1]!.entries), ["Queued work"]);
	const byTitle = Object.fromEntries(Object.values(a.tasks).map((t) => [t.title, t]));
	assert.deepEqual(Object.keys(byTitle).sort(), ["Due soon", "Finished recently", "Overdue thing", "Queued work", "Review of the waiting task", "Today thing", "Waiting for Alex", "Weekly planning"]);
	assert.deepEqual([byTitle["Review of the waiting task"]!.review, byTitle["Review of the waiting task"]!.reviewParent], ["jon", "5b0c6c4e-1111-4222-8333-444455556666"]);
	assert.deepEqual([byTitle["Due soon"]!.priority, byTitle["Due soon"]!.tags], ["A", ["work"]]);
	assert.deepEqual([byTitle["Queued work"]!.host, byTitle["Queued work"]!.agent], ["cog", "claude"]);
	// Suggestions: off by SUGGEST: no, or for a repeating task unless SUGGEST says yes.
	assert.deepEqual(["Today thing", "Queued work", "Due soon", "Waiting for Alex"].map((t) => byTitle[t]!.noSuggestion), [true, true, undefined, undefined]);
	const hold = byTitle["Waiting for Alex"]!;
	assert.equal(hold.key, "id:5b0c6c4e-1111-4222-8333-444455556666");
	assert.deepEqual(hold.dialog, [{ who: "Agent", at: "[2026-11-18 Wed 15:40]", text: "Which branch? Main or release." }]);
	assert.deepEqual(hold.sessions, [`herdr:kit/claude:${SESSION}@t9`]);
	assert.equal(byTitle["Finished recently"]!.closed, stamp(-1, "10:00", "[", "]"), "CLOSED comes through with its time, for dueToSettle");
	// The time of its LOGBOOK entry; its zone is Emacs's, whose tzdata may differ from Node's.
	const { at: heldAt, ...held } = hold.headline!;
	assert.deepEqual(held, { text: "Which branch should it use?", state: "HOLD" });
	assert.ok(Math.abs(heldAt! - new Date(2026, 10, 18, 15, 40).getTime()) <= 3_600_000);
	assert.equal(byTitle["Today thing"]!.key, "projects/demo/demo.org::*Today thing");
	assert.equal(byTitle["Today thing"]!.line, 6);
	assert.equal(byTitle["Today thing"]!.project, "Demo");
	assert.deepEqual(a.counts, { TODO: 3, AUTO: 1, HOLD: 1, LOOK: 1, DONE: 1 });
});

test("a file the agenda list adds is watched from then on, though the list is not written again", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	const list = join(tmp.dir, "agenda-files");
	const first = join(tmp.dir, "one", "a.org"), added = join(tmp.dir, "two", "b.org");
	for (const file of [first, added]) { await mkdir(dirname(file), { recursive: true }); await writeFile(file, "* TODO Task\n"); }
	await writeFile(list, first);
	let exports = 0;
	const boards = new Boards({ config: { ...config, org: { ...config.org, root: tmp.dir, agendaFiles: list } }, herdr: new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] })),
		seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), run: exportRun(() => { exports++; return {}; }), agendaMs: 600_000 });
	t.after(() => boards.stop());
	boards.watchAgenda();
	await until(() => exports === 1);
	// The dispatcher writes the list once when it gains a file, and leaves it alone after that.
	await writeFile(list, `${first}\n${added}`);
	await until(() => exports === 2, 8_000);
	await writeFile(added, "* HOLD Task\n");
	await until(() => exports === 3, 8_000);
});

/** Boards over one real agenda file whose export reports the file's text as its state, and can be held mid-export. */
async function liveFile(t: { after: (fn: () => unknown) => void }) {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	// The list sits elsewhere, as it does in the dispatcher's state, so nothing watches the project's parent for it.
	const list = join(tmp.dir, "state", "agenda-files");
	const file = join(tmp.dir, "org", "project", "tasks.org");
	await mkdir(dirname(list), { recursive: true });
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, "TODO");
	await writeFile(list, file);
	const f = { exports: 0, hold: undefined as Promise<void> | undefined, reading: () => {} };
	const boards = new Boards({ config: { ...config, org: { ...config.org, root: tmp.dir, agendaFiles: list } }, herdr: new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] })),
		seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), agendaMs: 600_000,
		run: async () => {
			f.exports++;
			const state = await readFile(file, "utf8");
			f.reading();
			await f.hold;
			return JSON.stringify({ today: "2026-12-09", days: [], tasks: { "id:t": { file, line: 1, level: 1, title: "Fixture", state, id: "t", tags: [], path: [], sessions: [] } } });
		} });
	t.after(() => boards.stop());
	const unwatch = boards.watchAgenda();
	const state = async () => (await boards.agenda()).value.tasks["id:t"]?.state;
	await until(async () => (await state()) === "TODO");
	return { f, file, boards, state, unwatch };
}

/** Start an export and hold it after it has read the file; call the result to let it finish. */
async function holdExport(f: { hold: Promise<void> | undefined; reading: () => void }, boards: Boards) {
	let release = () => {};
	f.hold = new Promise<void>((r) => { release = r; });
	const reading = new Promise<void>((r) => { f.reading = r; });
	const slow = boards.refresh();
	await reading;
	f.reading = () => {};
	return async () => {
		release();
		f.hold = undefined;
		await slow;
	};
}

test("a directory two levels above an agenda file, replaced, is watched again at once", async (t) => {
	const { f, file, state } = await liveFile(t);
	const org = dirname(dirname(file));
	await rename(org, `${org}-old`);
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, "HOLD");
	await until(async () => (await state()) === "HOLD", 4_000);
	const exports = f.exports;
	await writeFile(file, "LOOK");
	await until(async () => (await state()) === "LOOK", 4_000);
	assert.ok(f.exports > exports);
});

test("a directory replaced around an agenda file's own moved-back directory is watched again", async (t) => {
	const { file, state } = await liveFile(t);
	const project = dirname(file), org = dirname(project);
	// The project directory keeps its inode; only the one above it is new. Done at once, as a sync tool would, so every
	// event about it arrives after the project directory is back.
	renameSync(org, `${org}-old`);
	mkdirSync(org);
	renameSync(join(`${org}-old`, "project"), project);
	await new Promise((r) => setTimeout(r, 2_500));
	// Only a watcher on the new directory above can see this one go.
	await rename(project, `${project}-old`);
	await mkdir(project);
	await writeFile(file, "HOLD");
	await until(async () => (await state()) === "HOLD", 4_000);
});

test("an Org root of / still watches the agenda files", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	const list = join(tmp.dir, "state", "agenda-files"), file = join(tmp.dir, "org", "project", "tasks.org");
	await mkdir(dirname(list), { recursive: true });
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, "TODO");
	await writeFile(list, file);
	const boards = new Boards({ config: { ...config, org: { ...config.org, root: "/", agendaFiles: list } }, herdr: new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] })),
		seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), agendaMs: 600_000,
		run: async () => JSON.stringify({ today: "2026-12-10", days: [], tasks: { "id:t": { file, line: 1, level: 1, title: "Fixture", state: await readFile(file, "utf8"), id: "t", tags: [], path: [], sessions: [] } } }) });
	t.after(() => boards.stop());
	boards.watchAgenda();
	const state = async () => (await boards.agenda()).value.tasks["id:t"]?.state;
	await until(async () => (await state()) === "TODO");
	await writeFile(file, "HOLD");
	await until(async () => (await state()) === "HOLD", 4_000);
});

test("the next midnight is found across clock changes and in any zone", () => {
	assert.equal(new Date(nextMidnight(Date.parse("2026-12-09T15:00:00Z"), "UTC")).toISOString(), "2026-12-10T00:00:00.000Z");
	// Chicago springs forward at 02:00 on March 8 and falls back at 02:00 on November 1: 23- and 25-hour days.
	assert.equal(new Date(nextMidnight(Date.parse("2026-03-08T07:30:00Z"), "America/Chicago")).toISOString(), "2026-03-09T05:00:00.000Z");
	assert.equal(new Date(nextMidnight(Date.parse("2026-11-01T06:30:00Z"), "America/Chicago")).toISOString(), "2026-11-02T06:00:00.000Z");
	// Santiago's clocks skip from midnight to 01:00 on September 6: the day starts at 01:00.
	assert.equal(new Date(nextMidnight(Date.parse("2026-09-05T12:00:00Z"), "America/Santiago")).toISOString(), "2026-09-06T04:00:00.000Z");
});

test("the agenda is read again just after midnight, though no file changed", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	const list = join(tmp.dir, "state", "agenda-files"), file = join(tmp.dir, "org", "tasks.org");
	await mkdir(dirname(list), { recursive: true });
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, "TODO");
	await writeFile(list, file);
	// Half a second before the local midnight.
	const realNow = Date.now.bind(Date), offset = nextMidnight(realNow()) - realNow() - 500;
	t.mock.method(Date, "now", () => realNow() + offset);
	const day = () => new Date(Date.now()).toLocaleDateString("en-CA");
	const boards = new Boards({ config: { ...config, org: { ...config.org, root: tmp.dir, agendaFiles: list } }, herdr: new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] })),
		seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), agendaMs: 600_000,
		run: async () => JSON.stringify({ today: day(), days: [], tasks: {} }) });
	t.after(() => boards.stop());
	boards.watchAgenda();
	const before = (await boards.agenda()).value.today;
	await until(async () => (await boards.agenda()).value.today !== before, 4_000);
	assert.equal((await boards.agenda()).value.today, day());
});

test("a watch begun while an export is under way reads the files again after it", async (t) => {
	const { f, file, boards, state, unwatch } = await liveFile(t);
	const finish = await holdExport(f, boards);
	// Nothing watches the file while it changes, and the export in flight read it before.
	unwatch();
	await writeFile(file, "HOLD");
	boards.watchAgenda();
	await finish();
	await until(async () => (await state()) === "HOLD", 3_000);
});

test("a refresh a file event queued does not export once the boards have stopped", async (t) => {
	const { f, file, boards } = await liveFile(t);
	const finish = await holdExport(f, boards);
	await writeFile(file, "HOLD");
	// Past the debounce: the queued refresh now waits on the export in flight.
	await new Promise((r) => setTimeout(r, 2_500));
	boards.stop();
	const exports = f.exports;
	await finish();
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(f.exports, exports);
});

test("an edit made while an export is under way is read by another export after it", async (t) => {
	const { f, file, boards, state } = await liveFile(t);
	let release = () => {};
	f.hold = new Promise<void>((r) => { release = r; });
	const reading = new Promise<void>((r) => { f.reading = r; });
	const slow = boards.refresh();
	await reading;
	f.reading = () => {};
	await writeFile(file, "HOLD");
	// The edit's event fires while the slow export, which read TODO, still runs.
	await new Promise((r) => setTimeout(r, 2_500));
	release();
	f.hold = undefined;
	await slow;
	await until(async () => (await state()) === "HOLD", 6_000);
});

test("a project directory replaced under the boards is watched again, for this edit and the next", async (t) => {
	const { f, file, state } = await liveFile(t);
	await rename(dirname(file), `${dirname(file)}-old`);
	await mkdir(dirname(file));
	await writeFile(file, "HOLD");
	await until(async () => (await state()) === "HOLD", 6_000);
	const exports = f.exports;
	await writeFile(file, "LOOK");
	await until(async () => (await state()) === "LOOK", 6_000);
	assert.ok(f.exports > exports);
});

test("a replaced directory no watcher reported is watched again after the next refresh", async (t) => {
	// Without read access to its parent, nothing reports the replacement; a poll's refresh must find it.
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	const parent = join(tmp.dir, "sealed"), file = join(parent, "project", "tasks.org"), list = join(tmp.dir, "state", "agenda-files");
	await mkdir(dirname(list), { recursive: true });
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, "TODO");
	await writeFile(list, file);
	await chmod(parent, 0o300);
	const boards = new Boards({ config: { ...config, org: { ...config.org, root: tmp.dir, agendaFiles: list } }, herdr: new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] })),
		seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), agendaMs: 600_000,
		run: async () => JSON.stringify({ today: "2026-12-09", days: [], tasks: { "id:t": { file, line: 1, level: 1, title: "Fixture", state: await readFile(file, "utf8"), id: "t", tags: [], path: [], sessions: [] } } }) });
	t.after(() => boards.stop());
	try {
		boards.watchAgenda();
		const state = async () => (await boards.agenda()).value.tasks["id:t"]?.state;
		await until(async () => (await state()) === "TODO");
		await rename(dirname(file), `${dirname(file)}-old`);
		await mkdir(dirname(file));
		await writeFile(file, "HOLD");
		await boards.refresh();
		assert.equal(await state(), "HOLD");
		await writeFile(file, "LOOK");
		await until(async () => (await state()) === "LOOK", 6_000);
	} finally {
		boards.stop();
		await chmod(parent, 0o700);
	}
});

test("a change to the agenda alone tells clients, and a refresh after an edit reads the file again", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir, { dispatch: { hosts: ["kit", "cog"], host: "cog", agents: ["pi", "claude"] } });
	let state = "TODO";
	let release: (() => void) | undefined;
	let slow = false;
	const run = exportRun(() => ({ "/o/feeds/asana.org::1": { file: "/o/feeds/asana.org", line: 1, level: 1, title: "Mirrored", state, tags: [], path: [], sessions: [] }, "/o/w.org::1": { file: "/o/w.org", line: 1, level: 1, title: "Party", state, tags: [], path: [], sessions: [] } }));
	const herdr = new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] }));
	const boards = new Boards({ config: { ...config, org: { ...config.org, root: "/o" } }, herdr, seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }),
		run: async (argv) => { const out = await run(argv); if (slow) await new Promise<void>((r) => { release = r; }); return out; } });
	t.after(() => boards.stop());
	const agents = await boards.agents();
	assert.deepEqual(agents.value.dispatch, { hosts: ["kit", "cog"], host: "cog", agents: ["pi", "claude"] }, "the agents board says who a task can go to");
	assert.equal(agents.value.tasks["feeds/asana.org::*Mirrored"], undefined);
	assert.equal((await boards.agenda()).value.tasks["feeds/asana.org::*Mirrored"]?.protected, true, "feeds/asana.org is protected without config");
	assert.equal((await boards.agenda()).value.tasks["w.org::*Party"]?.protected, undefined);
	assert.deepEqual((await boards.agenda()).value.reminders, { dateOnly: "09:00" }, "the phone learns when a deadline without a time reminds");
	let told = 0;
	boards.onChange(() => told++);
	// An export already under way read the file before the edit; the refresh waits for it and reads again.
	slow = true;
	const inFlight = boards.agenda(0);
	await until(() => release !== undefined);
	state = "DONE";
	slow = false;
	const refreshed = boards.refresh();
	release!();
	await inFlight;
	await refreshed;
	assert.equal((await boards.agenda()).value.tasks["w.org::*Party"]?.state, "DONE");
	assert.ok(told >= 1, "a task on no agent's list changed, and listeners heard");
});

test("the agents board serves clanker cards and the roster request creates, edits and destroys them", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	await mkdir(tmp.paths.data, { recursive: true });
	await mkdir(join(tmp.paths.data, "clankers", "bolt"), { recursive: true });
	await writeFile(join(tmp.paths.data, "clankers", "bolt", "CARD.org"), "* Bolt\n:PROPERTIES:\n:HOST: kit\n:HARNESS: claude\n:EFFORT: high\n:END:\nCareful.\n");
	recordRunStart(tmp.paths.database, { run: "r-1", taskId: "id:t1", taskTitle: "Test task", agent: "bolt", harness: "claude", host: "kit", startedAt: 1_000_000 });
	recordRunEnd(tmp.paths.database, { run: "r-1", outcome: "done", endedAt: 1_120_000 });
	const herdr = new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] }));
	const boards = new Boards({
		config: { ...config, org: { ...config.org, root: "/o" } },
		herdr,
		seenFile: join(tmp.dir, "seen.json"),
		dataDir: tmp.paths.data,
		stateDir: tmp.paths.state,
		configFile: join(tmp.paths.config, "config.json"),
		here: "kit",
		log: createLogger({ sink: () => {} }),
		run: exportRun(() => ({})),
	});
	await openTestDaemon({ ...tmp, faux: fauxProvider(), boards });
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());

	const first = await client.request({ op: "agents", requestId: randomUUID() });
	assert.equal(first.type, "agents");
	assert.deepEqual(first.agents.roster?.map((r) => [r.card.slug, r.card.host, r.card.harness, r.card.effort]), [["bolt", "kit", "claude", "high"]]);
	assert.deepEqual([first.agents.roster?.[0]?.stats?.rank, first.agents.roster?.[0]?.stats?.completed, first.agents.roster?.[0]?.recentRuns?.[0]?.taskTitle], [1, 1, "Test task"]);

	const added = await client.request({ op: "roster", requestId: randomUUID(), edit: { action: "save", name: "Rivet", host: "kit", harness: "codex", effort: "medium", instructions: "Quick." } });
	assert.deepEqual([added.type, added.type === "roster" ? added.slug : ""], ["roster", "rivet"]);
	const second = await client.request({ op: "agents", requestId: randomUUID() });
	assert.equal(second.type, "agents");
	assert.notEqual(second.revision, first.revision);
	assert.deepEqual(second.agents.roster?.map((r) => r.card.slug), ["bolt", "rivet"]);

	const deleted = await client.request({ op: "roster", requestId: randomUUID(), edit: { action: "delete", slug: "rivet" } });
	assert.equal(deleted.type, "roster");
	const third = await client.request({ op: "agents", requestId: randomUUID() });
	assert.equal(third.type, "agents");
	assert.deepEqual(third.agents.roster?.map((r) => r.card.slug), ["bolt"]);

	const bad = await client.request({ op: "roster", requestId: randomUUID(), edit: { action: "save", name: "", host: "kit", harness: "claude" } });
	assert.equal(bad.type, "error");
});

test("a host's agy settings are read here, through hc, or over SSH, and the script lists each account folder's settings", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const accounts = join(tmp.dir, ".local/state/june/accounts");
	await mkdir(join(accounts, "agy1"), { recursive: true });
	await mkdir(join(accounts, "agy2"), { recursive: true });
	await mkdir(join(accounts, "claude1"), { recursive: true });
	await writeFile(join(accounts, "agy1", "settings.json"), '{\n  "model": "Gemini 4 Neon (High)"\n}');
	const calls: string[][] = [];
	const herdr = new Herdr({ host: "kit", hosts: { cog: {}, lux: { ssh: "lux.lan" } }, allowPrompt: false }, async (argv) => {
		calls.push([...argv]);
		if (argv[0] === "hc" && argv[1] === "machine") return JSON.stringify({ machines: [{ name: "cog", state: "connected" }] });
		return "";
	});
	await herdr.agySettings("kit");
	await herdr.agySettings("cog");
	await herdr.agySettings("lux");
	const [local, hc, ssh] = calls.filter((c) => !(c[0] === "hc" && c[1] === "machine"));
	assert.deepEqual(local!.slice(0, 2), ["sh", "-c"]);
	assert.deepEqual(hc!.slice(0, 7), ["hc", "exec", "--on", "cog", "--timeout", "5", "sh"]);
	assert.deepEqual(ssh!.slice(0, 6), ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "lux.lan"]);
	const script = local![2]!;
	assert.equal(hc![8], script);
	assert.equal(ssh![6], `sh -c '${script}'`, "one quoted word for the remote shell");
	const env = { ...process.env, HOME: tmp.dir };
	const expected = '== agy1\n{\n  "model": "Gemini 4 Neon (High)"\n}\n== agy2\n\n';
	assert.equal(execFileSync("sh", ["-c", script], { encoding: "utf8", env }), expected);
	assert.equal(execFileSync("sh", ["-c", ssh![6]!], { encoding: "utf8", env }), expected, "the same through SSH's remote shell");
	assert.equal(execFileSync("sh", ["-c", script], { encoding: "utf8", env: { ...env, HOME: join(tmp.dir, "none") } }), "", "no accounts folder");
});

test("a host's load is the CPU it spent since the last look and the memory in use, rounded", () => {
	const text = (user: number, idle: number, extra = "") => `cpu  ${user} 0 100 ${idle} 50 0 0 0 0 0\ncpu0 1 2 3 4\nMemTotal:       32000000 kB\nMemFree:  1 kB\nMemAvailable:   20000000 kB\n${extra}`;
	const first = parseLoad(text(1000, 8000));
	assert.deepEqual(first.load, { mem: 11.4, memTotal: 30.5 }, "no CPU on the first look");
	const second = parseLoad(text(1300, 8600), first.sample);
	assert.deepEqual(second.load, { cpu: 35, mem: 11.4, memTotal: 30.5 }, "300 of 900 ticks busy is 33%, shown as 35");
	assert.deepEqual(parseLoad(text(1300, 8600, "GpuNvidia: 29, 8469, 16376\n"), first.sample).load, {
		cpu: 35, mem: 11.4, memTotal: 30.5, gpu: 30, vram: 8.3, vramTotal: 16,
	}, "NVIDIA GPU utilisation rounds to 5% and VRAM converts MiB to tenths of GiB");
	assert.deepEqual(parseLoad(text(1300, 8600, "GpuNvidia: 0, 0, 16376\n"), first.sample).load, {
		cpu: 35, mem: 11.4, memTotal: 30.5, gpu: 0, vram: 0, vramTotal: 16,
	}, "explicit zero GPU utilisation and zero used VRAM are preserved, not omitted");
	assert.deepEqual(parseLoad(text(1300, 8600, "GpuNvidia: [N/A], 8469, 16376\n"), first.sample).load, {
		cpu: 35, mem: 11.4, memTotal: 30.5, vram: 8.3, vramTotal: 16,
	}, "unavailable GPU utilisation is omitted rather than zero");
	assert.deepEqual(parseLoad(text(1300, 8600, "GpuNvidia: 45, [Not Supported], [Not Supported]\n"), first.sample).load, {
		cpu: 35, mem: 11.4, memTotal: 30.5, gpu: 45,
	}, "unavailable VRAM is omitted rather than zero");
	assert.deepEqual(parseLoad(text(1300, 8600, "GpuNvidia: 50, 4096, 0\nGpuNvidia: 105, , 16376\n"), first.sample).load, {
		cpu: 35, mem: 11.4, memTotal: 30.5, gpu: 50,
	}, "zero VRAM capacity, missing used VRAM, and out-of-range GPU % are ignored");
	assert.deepEqual(parseLoad(text(1300, 8600, "GpuDrm: 42, 2147483648, 8589934592\n"), first.sample).load, {
		cpu: 35, mem: 11.4, memTotal: 30.5, gpu: 40, vram: 2, vramTotal: 8,
	}, "DRM/amdgpu sysfs bytes convert to GiB");
	assert.deepEqual(parseLoad(text(1300, 8600, "GpuDrm: , 1073741824, 8589934592\n"), first.sample).load, {
		cpu: 35, mem: 11.4, memTotal: 30.5, vram: 1, vramTotal: 8,
	}, "empty DRM gpu_busy_percent is unavailable, not zero");
	assert.deepEqual(parseLoad(text(1300, 8600, "GpuNvidia: 10, 2048, 8192\nGpuNvidia: 90, 6144, 16384\n"), first.sample).load, {
		cpu: 35, mem: 11.4, memTotal: 30.5, gpu: 90, vram: 8, vramTotal: 24,
	}, "multi-GPU keeps peak utilisation and sums VRAM");
	assert.deepEqual(parseLoad("nonsense"), {});
});

test("a host's load script runs here, through hc, or over SSH, and handles nvidia-smi present, zero, partial, and failing", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const calls: string[][] = [];
	const herdr = new Herdr({ host: "kit", hosts: { cog: {}, lux: { ssh: "lux.lan" } }, allowPrompt: false }, async (argv) => {
		calls.push([...argv]);
		if (argv[0] === "hc" && argv[1] === "machine") return JSON.stringify({ machines: [{ name: "cog", state: "connected" }] });
		return "";
	});
	await herdr.load("kit");
	await herdr.load("cog");
	await herdr.load("lux");
	const [local, hc, ssh] = calls.filter((c) => !(c[0] === "hc" && c[1] === "machine"));
	assert.deepEqual(local!.slice(0, 2), ["sh", "-c"]);
	assert.deepEqual(hc!.slice(0, 7), ["hc", "exec", "--on", "cog", "--timeout", "5", "sh"]);
	assert.deepEqual(ssh!.slice(0, 6), ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "lux.lan"]);
	const script = local![2]!;
	assert.equal(hc![8], script);
	assert.equal(ssh![6], `sh -c '${script}'`, "one quoted word for the remote shell");

	const bin = join(tmp.dir, "bin");
	await mkdir(bin, { recursive: true });
	const smi = join(bin, "nvidia-smi");
	const env = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}` };

	await writeFile(smi, '#!/bin/sh\necho "0, 0, 16376"\n');
	await chmod(smi, 0o755);
	const zeroOut = execFileSync("sh", ["-c", script], { encoding: "utf8", env });
	const zero = parseLoad(zeroOut).load;
	assert.ok(zero && zero.memTotal > 0, "reads host /proc/meminfo alongside stub nvidia-smi");
	assert.deepEqual([zero.gpu, zero.vram, zero.vramTotal], [0, 0, 16], "zero GPU load and VRAM survive the shell probe");

	await writeFile(smi, '#!/bin/sh\necho "[N/A], 8469, 16376"\n');
	const partial = parseLoad(execFileSync("sh", ["-c", ssh![6]!], { encoding: "utf8", env })).load;
	assert.deepEqual([partial?.gpu, partial?.vram, partial?.vramTotal], [undefined, 8.3, 16], "same through SSH shell, omitting N/A GPU %");

	await writeFile(smi, '#!/bin/sh\necho "NVIDIA-SMI has failed" >&2\nexit 9\n');
	const failedOut = execFileSync("sh", ["-c", script], { encoding: "utf8", env });
	const failed = parseLoad(failedOut).load;
	assert.ok(failed && failed.memTotal > 0, "failing nvidia-smi leaves CPU and memory intact");
	assert.deepEqual([failed.gpu, failed.vram, failed.vramTotal], [undefined, undefined, undefined], "failing nvidia-smi leaves GPU unavailable, not zero");
});

test("start places are where sessions work now, the busiest first, then each checkout under ~/src", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	for (const d of ["src/suderman/june", "src/suderman/nixos", "src/nonfiction/site", "src/.cache/x"]) await mkdir(join(home, d), { recursive: true });
	const workers = [{ cwd: `${home}/org` }, { cwd: `${home}/src/suderman/june` }, { cwd: `${home}/src/suderman/june` }, { cwd: home }, {}];
	assert.deepEqual(startPlaces(workers, home), ["~/src/suderman/june", "~/org", "~/src/nonfiction/site", "~/src/suderman/nixos"]);
	assert.deepEqual(startPlaces([], join(home, "none")), [], "no ~/src, no checkouts");
});

test("the agenda, Org lookup and dispatcher resolve an overlap independently of entry order and type", { skip: !hasEmacs }, async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const zone = "Europe/Berlin";
	await writeFile(join(tmp.dir, "config.json"), JSON.stringify({ topology: { zone } }));
	const file = join(tmp.dir, "overlap.org");
	const list = join(tmp.dir, "agenda");
	await writeFile(list, file + "\n");
	const scheduled = "<2027-10-31 Sun 02:30>";
	const entries = [
		`* AUTO Repeated hour\nSCHEDULED: ${scheduled}\n:PROPERTIES:\n:ID: overlap\n:END:\n`,
		`* TODO Deadline\nDEADLINE: ${scheduled}\n`,
		`* TODO Timestamp\n${scheduled}\n`,
	];
	const unrelated = "* TODO Preceding summer task\nSCHEDULED: <2027-10-30 Sat 12:00>\n";
	const env = { JUNE_CONFIG_DIR: tmp.dir, TZ: "UTC", ORG_DISPATCH_JUNE: join(tmp.dir, "no-june") };
	const at = Date.parse("2027-10-31T01:30:00Z");
	for (const heads of [entries, [unrelated, ...entries], [unrelated, ...entries.toReversed()]]) {
		await writeFile(file, heads.join("\n"));
		const a = await loadAgenda(list, tmp.dir, async (argv) => {
			const exportAt = argv.indexOf("-f");
			const clock = ["--eval", "(advice-add 'calendar-current-date :override (lambda (&rest _) '(10 31 2027)))"];
			return execFileSync(argv[0]!, [...argv.slice(1, exportAt), ...clock, ...argv.slice(exportAt)], { encoding: "utf8" });
		}, env);
		assert.equal(a.tasks["id:overlap"]!.scheduledAt, at);
		assert.equal((await new Org(tmp.dir, undefined, zone).byHeading("overlap.org", "Repeated hour"))?.scheduledAt, at);
		const replacements = a.days[0]!.entries.filter((item) => item.time === "02:30");
		assert.deepEqual(replacements.map((item) => item.type).sort(), ["deadline", "scheduled", "timestamp"]);
		assert.ok(replacements.every((item) => item.at === at), JSON.stringify(replacements));

		const el = fileURLToPath(new URL("../org/dispatch/org-dispatch.el", import.meta.url));
		const read = `(with-current-buffer (find-file-noselect ${JSON.stringify(file)})
			(goto-char (point-min))
			(search-forward "* AUTO Repeated hour")
			(beginning-of-line)
			(princ (time-convert (plist-get (org-dispatch--task) :scheduled) 'integer)))`;
		const got = execFileSync("emacs", ["-Q", "--batch", "-l", el, "--eval", read], {
			env: { ...process.env, ...env, TZDIR: process.env.TZDIR ?? "/etc/zoneinfo" }, encoding: "utf8",
		});
		assert.equal(Number(got) * 1000, at);
	}
});

test("Org wall time keeps normal times and handles one-hour and half-hour DST transitions", () => {
	for (const [zone, stamp, instant] of [
		["Europe/Berlin", "<2027-10-30 Sat 02:30>", "2027-10-30T00:30:00Z"],
		["Europe/Berlin", "<2027-10-31 Sun 02:30>", "2027-10-31T01:30:00Z"],
		["Europe/Berlin", "<2027-11-01 Mon 02:30>", "2027-11-01T01:30:00Z"],
		["America/New_York", "<2027-03-14 Sun 02:30>", "2027-03-14T07:30:00Z"],
		["Australia/Lord_Howe", "<2027-04-04 Sun 01:45>", "2027-04-03T15:15:00Z"],
		["Australia/Lord_Howe", "<2027-10-03 Sun 02:15>", "2027-10-02T15:45:00Z"],
	]) assert.equal(orgTime(stamp!, zone), Date.parse(instant!), `${zone} ${stamp}`);
});

test("a session's screen gives the floor its latest narration and the last lines above its input box", () => {
	const rule = "─".repeat(60);
	const claude = [
		"● Read(src/board.ts)", "  ⎿  Read 40 lines",
		"● The finding holds: batteryOf drops the weekly level when an", "  account waits on its five-hour gate.", "  - first point", "",
		"● Bash(npm test)", "  ⎿  Running…", "",
		"\x1b[2m✻ Working… (esc to interrupt)\x1b[0m", "",
		"                                                    new task? /clear to save 12k tokens",
		" queued words from the user ─", "❯ ", rule, "  ⏵⏵ bypass permissions on", "",
	].join("\n");
	assert.deepEqual(narration(claude), {
		line: "The finding holds: batteryOf drops the weekly level when an account waits on its five-hour gate.",
		tail: ["  - first point", "● Bash(npm test)", "  ⎿  Running…", "✻ Working… (esc to interrupt)"],
	}, "tool calls are not narration; a list under it is not joined; the input box, hint and status line are cut");
	const codex = ["• Explored", "  └ Read board.ts", "• I'll add the weekly level beside the reason.", "", "› Ask Codex", rule].join("\n");
	assert.equal(narration(codex).line, "I'll add the weekly level beside the reason.");
	const pi = [" Reviewed 11 emails.", " Next check December 11.", "", rule, "", rule, " pi-lens", "░▒▓ gpt ctx 11%"].join("\n");
	assert.deepEqual(narration(pi), { tail: [" Reviewed 11 emails.", " Next check December 11."] }, "pi marks no narration: a tail only");
	assert.deepEqual(narration("just output\nno box at all"), { tail: ["just output", "no box at all"] });
	assert.equal(narration(`● ${"x".repeat(300)}`).line!.length, 240, "a long narration is cut");
	assert.equal(narration("● Pushed to main.\n\n● How is Claude doing this session? (optional)\n  1: Bad 2: Fine 3: Good 0: Dismiss").line, "Pushed to main.", "Claude's feedback survey is not narration");
	const described = `● Checking the cache.\n\n● Note the tail fix and CI repair in june.org\n  ⎿  $ F=~/org/june.org; python3 - "$F" <<'EOF'\n     import sys\n${"─".repeat(40)}\n❯ \n${"─".repeat(40)}\n`;
	assert.equal(narration(described).line, "Checking the cache.", "a command Claude heads with its description is a tool call, not narration");
	assert.equal(narration("• I'll look at the log.\n\n• Looking up the tag\n  └ 0.9.4 tagged upstream\n").line, "I'll look at the log.", "so is one of Codex's");
});

test("a snooze's SCHEDULED lasts only while it sleeps: it goes when the task leaves LOOK or the time passes, unless changed since", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	const task = { file: join(tmp.dir, "w.org"), line: 3, level: 1, title: "Review it", state: "LOOK", id: "t1", tags: [], path: [], sessions: [], revision: "r" } as Record<string, unknown>;
	const raw = () => ({ today: "2026-12-19", days: [{ date: "2026-12-19", entries: [] }], tasks: { "id:t1": task } });
	const cleared: string[] = [];
	const boards = new Boards({ config, herdr: new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] })), seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), run: async () => JSON.stringify(raw()), clearSchedule: async (t) => { cleared.push(`${t.key} ${t.state} ${t.scheduled}`); } });
	// Snoozed until 2040: it sleeps, and its date stays.
	task.scheduled = "<2040-01-09 Mon 09:00>";
	await boards.snooze("id:t1", true, "2040-01-09 09:00");
	assert.deepEqual(cleared, []);
	// Taken back to TODO: the snooze is over, and its date goes.
	task.state = "TODO";
	await boards.refresh();
	assert.deepEqual(cleared, ["id:t1 TODO <2040-01-09 Mon 09:00>"]);
	await boards.refresh();
	assert.equal(cleared.length, 1, "once");
	// A date the user set since stays.
	task.state = "LOOK";
	await boards.snooze("id:t1", true, "2040-01-09 09:00");
	task.scheduled = "<2040-02-01 Wed 10:00>";
	task.state = "TODO";
	await boards.refresh();
	assert.equal(cleared.length, 1, "a changed date is the user's");
	// Its time passed while still in LOOK: back in needs you, and the date goes.
	task.state = "LOOK";
	task.scheduled = "<2020-01-06 Mon 09:00>";
	await boards.snooze("id:t1", true, "2020-01-06 09:00");
	assert.deepEqual(cleared.slice(1), ["id:t1 LOOK <2020-01-06 Mon 09:00>"]);
	// Woken by hand, the daemon clears it there; nothing is left to clear here.
	task.scheduled = "<2040-01-09 Mon 09:00>";
	await boards.snooze("id:t1", true, "2040-01-09 09:00");
	await boards.snooze("id:t1", false);
	task.state = "TODO";
	await boards.refresh();
	assert.equal(cleared.length, 2);
});

test("only the SCHEDULED a snooze wrote counts as its own: same day and time, and no repeat", () => {
	assert.equal(snoozeWrote("<2026-12-21 Mon 09:00>", "2026-12-21 09:00"), true);
	assert.equal(snoozeWrote("<2026-12-21 Mon>", "2026-12-21"), true);
	assert.equal(snoozeWrote("<2026-12-21 Mon 09:00>", "2026-12-21"), false);
	assert.equal(snoozeWrote("<2026-12-21 Mon 09:00 +1w>", "2026-12-21 09:00"), false);
	assert.equal(snoozeWrote("<2026-12-22 Tue 09:00>", "2026-12-21 09:00"), false);
	assert.equal(snoozeWrote(undefined, "2026-12-21 09:00"), false);
});

test("a slow service check never holds up the floor and publishes its own revision", async t => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = testConfig(tmp.dir);
	const herdr = new Herdr(config.herdr, async () => JSON.stringify({ terminals: [] }));
	let release!: () => void;
	const gate = new Promise<void>(resolve => { release = resolve; });
	let finish!: () => void;
	const done = new Promise<void>(resolve => { finish = resolve; });
	let ready = false;
	const boards = new Boards({
		config: { ...config, org: { ...config.org, root: "/o" } }, herdr,
		seenFile: join(tmp.dir, "seen.json"), log: createLogger({ sink: () => {} }), run: exportRun(() => ({})),
		services: {
			fleet: () => ready ? { at: 123, hosts: [{ host: "dot", online: true }] } : undefined,
			rows: () => ready ? [{ name: "Mail", status: "unknown", detail: "No job status", at: 0, until: 0 }] : [],
			async refresh(hosts, changed) {
				await gate;
				ready = hosts.length > 0;
				changed();
				finish();
			},
		},
	});
	t.after(() => boards.stop());
	const before = await boards.agents(0);
	assert.deepEqual(before.value.services, []);
	release();
	await done;
	const after = await boards.agents();
	assert.notEqual(after.revision, before.revision);
	assert.equal(after.value.services?.[0].name, "Mail");
	assert.equal(after.value.fleet?.hosts[0]?.host, "dot");
	assert.ok(!after.value.hosts.some(h => h.host === "dot"));
});
