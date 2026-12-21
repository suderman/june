import assert from "node:assert/strict";
import { test } from "node:test";
import type { Agenda, Agents, Task } from "../src/board.ts";
import { liveChanges, LiveTags } from "../src/live.ts";
import { createLogger } from "../src/runtime.ts";

const task = (key: string, state: string | undefined, extra: Partial<Task> = {}): Task =>
	({ key, file: "projects/demo/demo.org", line: 1, level: 1, title: key, ...(state ? { state } : {}), tags: [], path: [], project: "Demo", sessions: [], ...extra }) as Task;
const worker = (taskKey: string, status = "working") => ({ host: "kit", terminal: "t1", agent: "claude", status, taskKey }) as unknown as Agents["workers"][number];
const tasks = (...list: Task[]) => Object.fromEntries(list.map((t) => [t.key, t]));
const kit = [{ host: "kit", ok: true }, { host: "cog", ok: false }] as Agents["hosts"];

test("a WORK task a session holds is live; one whose session ended, or that left WORK, is not", () => {
	const changes = liveChanges(
		{ tasks: tasks(
			task("held", "WORK"),
			task("idle", "WORK"),
			task("ended", "WORK", { tags: ["live"] }),
			task("closed", "DONE", { tags: ["june", "live"] }),
			task("mine", "WORK"),
			task("waiting", "TODO"),
			task("asleep", "WORK", { tags: ["live"], sessions: ["herdr:cog/claude:040bd076-128e-42de-86a9-7e68de752c32@t2"] }),
			task("mirror", "WORK", { protected: true }),
		) },
		{ workers: [worker("held"), worker("idle", "idle"), worker("waiting"), worker("mirror")], hosts: kit },
	);
	assert.deepEqual(changes.map((c) => [c.task.key, c.on]), [["held", true], ["idle", true], ["ended", false], ["closed", false]],
		"an idle session still holds its task; a TODO is never live; a session on a host out of reach cannot be seen ended; a rebuilt file is left alone");
});

test("a tag changes once its change has held for a minute, once, and a refusal is not tried again", async () => {
	let now = 0;
	let agenda = { tasks: tasks(task("held", "WORK"), task("gone", "WORK", { tags: ["live"] }), task("bad", "WORK")) } as Agenda;
	let workers = [worker("held"), worker("bad")];
	const made: string[] = [];
	const boards = {
		agents: async () => ({ value: { workers, hosts: kit } as Agents, revision: "a", at: now }),
		agenda: async () => ({ value: agenda, revision: "g", at: now }),
		onChange: () => () => {},
		watchAgenda: () => () => {},
	};
	const edits = {
		live: async (t: Task, on: boolean) => {
			if (t.key === "bad") throw new Error("not a writable live Org file");
			made.push(`${t.key}:${on ? "on" : "off"}`);
			return "ok";
		},
		turn: async () => "ok",
	};
	const live = new LiveTags({ boards, edits, log: createLogger({ sink: () => {} }), now: () => now });
	await live.tick();
	assert.deepEqual(made, [], "a change first seen waits");
	now = 30_000;
	await live.tick();
	assert.deepEqual(made, [], "half a minute is not enough");
	now = 61_000;
	await live.tick();
	assert.deepEqual(made.sort(), ["gone:off", "held:on"]);
	now = 120_000;
	await live.tick();
	assert.deepEqual(made.length, 2, "a change made is not made again before the agenda shows it, and a refused one is not retried");
	// The agenda catches up; then the session closes and comes back within the minute: the tag stays.
	agenda = { tasks: tasks(task("held", "WORK", { tags: ["live"] }), task("gone", "WORK"), task("bad", "WORK")) } as Agenda;
	workers = [worker("bad")];
	now = 130_000;
	await live.tick();
	workers = [worker("held"), worker("bad")];
	now = 200_000;
	await live.tick();
	assert.deepEqual(made.length, 2, "a session that comes back within the minute does not flap its tag");
});

test("only a delivered reply on the completed heading reopens it for that session's turn", async () => {
	let now = 0;
	const session = "040bd076-128e-42de-86a9-7e68de752c32";
	const target = task("answered", "DONE", { sessions: [`herdr:kit/claude:${session}@t1`] });
	const agenda = { tasks: tasks(target, task("other", "DONE"), task("unlinked", "DONE")) } as Agenda;
	const w = { ...worker("other", "idle"), session };
	const edits: string[] = [];
	const live = new LiveTags({
		boards: {
			agents: async () => ({ value: { workers: [w], hosts: kit } as Agents, revision: "a", at: now }),
			agenda: async () => ({ value: agenda, revision: "g", at: now }),
			onChange: () => () => {}, watchAgenda: () => () => {},
		},
		edits: { live: async () => "ok", turn: async (t, working) => { edits.push(`${t.key}:${working}`); return "ok"; } },
		now: () => now, log: createLogger({ sink: () => {} }),
	});
	const tick = async (s: number) => { now = s * 1000; await live.tick(); };
	live.followUp(w, target.key);
	await tick(0);
	w.status = "working";
	await tick(1);
	await tick(22);
	assert.deepEqual(edits, ["answered:true"]);
	target.state = "WORK";
	target.liveFrom = "DONE [2026-12-15 Tue 07:00]";
	await tick(25);
	await tick(50);
	assert.deepEqual(edits, ["answered:true"], "the shared session is still working on the selected task");
	w.status = "idle";
	await tick(51);
	await tick(72);
	assert.deepEqual(edits, ["answered:true", "answered:false"]);
	target.state = "DONE";
	delete target.liveFrom;
	w.status = "working";
	await tick(80);
	await tick(300);
	assert.equal(edits.length, 2, "another turn in the same terminal is not a new reply");
	live.followUp(w, "unlinked");
	await tick(301);
	await tick(325);
	live.followUp(w, target.key);
	w.session = "replacement";
	await tick(330);
	await tick(360);
	assert.equal(edits.length, 2, "unrelated headings and replacement sessions cannot reopen the task");
});

test("a task an agent is at is WORK until its turn ends, then what it was, unless the agent said otherwise", async () => {
	let now = 0;
	let list: Task[] = [];
	let workers: Agents["workers"] = [];
	const made: string[] = [];
	const boards = {
		agents: async () => ({ value: { workers, hosts: kit } as Agents, revision: "a", at: now }),
		agenda: async () => ({ value: { tasks: tasks(...list) } as Agenda, revision: "g", at: now }),
		onChange: () => () => {},
		watchAgenda: () => () => {},
	};
	const edits = { live: async () => "ok", turn: async (t: Task, working: boolean) => { made.push(`${t.key}:${working ? "working" : "rest"}`); return "ok"; } };
	const live = new LiveTags({ boards, edits, log: createLogger({ sink: () => {} }), now: () => now });
	const at = async (seconds: number) => { now = seconds * 1000; await live.tick(); };
	list = [task("look", "LOOK"), task("done", "DONE"), task("auto", "AUTO"), task("loop", "LOOK", { devReview: true }), task("mirror", "TODO", { protected: true })];
	workers = list.map((t) => worker(t.key, "idle"));
	await at(0);
	// Words typed to the session: it works, and a moment later the task follows. The rest are not June's to move.
	workers = list.map((t) => worker(t.key));
	await at(10);
	await at(25);
	assert.deepEqual(made, [], "a short turn moves nothing");
	await at(31);
	assert.deepEqual(made, ["look:working"]);
	await at(40);
	assert.equal(made.length, 1, "asked once, until the agenda shows it");
	// Its own dialog is still its turn; then it stops, with nothing said about the task.
	list = [task("look", "WORK", { liveFrom: "LOOK" })];
	workers = [worker("look", "blocked")];
	await at(100);
	workers = [worker("look", "idle")];
	await at(200);
	await at(210);
	assert.equal(made.length, 1);
	await at(221);
	assert.deepEqual(made.slice(1), ["look:rest"]);
	// The agent's own LOOK, and its last words after it: left alone, unless it goes on for minutes.
	made.length = 0;
	list = [task("look", "WORK")];
	workers = [worker("look")];
	await at(300);
	list = [task("look", "LOOK")];
	await at(400);
	await at(500);
	assert.deepEqual(made, []);
	await at(581);
	assert.deepEqual(made, ["look:working"]);
	// Finishing one task, a session linked from another too is at that one, still in the same turn.
	made.length = 0;
	list = [task("look", "LOOK"), task("second", "LOOK")];
	workers = [worker("second")];
	await at(583);
	await at(604);
	assert.deepEqual(made, []);
	// A state set meanwhile by an org-edit that does not know LIVE_FROM is kept, and the note taken off.
	made.length = 0;
	list = [task("look", "HOLD", { liveFrom: "LOOK" })];
	workers = [worker("look", "idle")];
	await at(605);
	await at(626);
	assert.deepEqual(made, ["look:rest"]);
	// A session on a host out of reach cannot be seen to stop.
	made.length = 0;
	list = [task("far", "WORK", { liveFrom: "LOOK", sessions: ["herdr:cog/claude:040bd076-128e-42de-86a9-7e68de752c32@t2"] })];
	workers = [];
	await at(700);
	await at(800);
	assert.deepEqual(made, []);
	// A daemon started in the middle of a turn cannot tell a LOOK just set from one the turn began in.
	const later = new LiveTags({ boards, edits, log: createLogger({ sink: () => {} }), now: () => now });
	list = [task("look", "LOOK")];
	workers = [worker("look")];
	now = 900_000; await later.tick();
	now = 1_000_000; await later.tick();
	assert.deepEqual(made, []);
	now = 1_081_000; await later.tick();
	assert.deepEqual(made, ["look:working"]);
});
