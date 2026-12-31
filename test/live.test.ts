import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Agenda, Agents, Task } from "../src/board.ts";
import { applyLiveOverlay, EMPTY_LIVE_OVERLAY, liveChanges, LiveTags, type LiveOverlay } from "../src/live.ts";
import { createLogger } from "../src/runtime.ts";

const task = (key: string, state: string | undefined, extra: Partial<Task> = {}): Task =>
	({ key, file: "projects/demo/demo.org", line: 1, level: 1, title: key, ...(state ? { state } : {}), tags: [], path: [], project: "Demo", sessions: [], ...extra }) as Task;
const worker = (taskKey: string, status = "working") => ({ host: "kit", terminal: "t1", agent: "claude", status, taskKey }) as unknown as Agents["workers"][number];
const tasks = (...list: Task[]) => Object.fromEntries(list.map((t) => [t.key, t]));
const kit = [{ host: "kit", ok: true }, { host: "cog", ok: false }] as Agents["hosts"];
const mkAgenda = (...list: Task[]): Agenda => ({
	generatedAt: 0,
	today: "2026-12-30",
	overdue: [],
	days: [],
	tasks: tasks(...list),
	counts: {},
	projects: [{ file: "projects/demo/demo.org", title: "Demo", area: "projects", counts: {} }],
});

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

test("Layer 1 overlay toggles :live: in memory after settleMs with zero Org disk writes and no flapping", async () => {
	let now = 0;
	let raw = mkAgenda(task("held", "WORK"), task("gone", "WORK", { tags: ["live"] }), task("mirror", "WORK", { protected: true }));
	let overlay: LiveOverlay = EMPTY_LIVE_OVERLAY;
	let workers = [worker("held"), worker("mirror")];
	const diskWrites: string[] = [];
	const boards = {
		agents: async () => ({ value: { workers, hosts: kit } as Agents, revision: "a", at: now }),
		agenda: async () => ({ value: applyLiveOverlay(raw, overlay), revision: "g", at: now }),
		rawAgenda: async () => ({ value: raw, revision: "r", at: now }),
		onChange: () => () => {},
		watchAgenda: () => () => {},
	};
	const edits = {
		live: async (t: Task, on: boolean) => { diskWrites.push(`live:${t.key}:${on}`); return "ok"; },
		turn: async (t: Task, w: boolean) => { diskWrites.push(`turn:${t.key}:${w}`); return "ok"; },
	};
	const live = new LiveTags({ boards, edits, onOverlay: (o) => { overlay = o; }, log: createLogger({ sink: () => {} }), now: () => now });
	await live.tick();
	assert.deepEqual(overlay.tags.size, 0, "a change first seen waits");
	now = 30_000;
	await live.tick();
	assert.deepEqual(overlay.tags.size, 0, "half a minute is not enough");
	now = 61_000;
	await live.tick();
	const effective = applyLiveOverlay(raw, overlay);
	assert.ok(effective.tasks.held!.tags.includes("live"), "held gains :live: in board overlay");
	assert.ok(!effective.tasks.gone!.tags.includes("live"), "gone loses legacy :live: in board overlay");
	assert.ok(!effective.tasks.mirror!.tags.includes("live"), "protected task is never overlaid");
	assert.deepEqual(diskWrites, [], "Layer 1 writes zero :live: updates to synced .org files");
	// Session closes briefly and returns within settleMs: tag does not flap.
	workers = [worker("mirror")];
	now = 130_000;
	await live.tick();
	workers = [worker("held"), worker("mirror")];
	now = 170_000;
	await live.tick();
	assert.ok(applyLiveOverlay(raw, overlay).tasks.held!.tags.includes("live"), "a session that comes back within the minute does not flap its tag");
	assert.deepEqual(diskWrites, []);
});

test("only a delivered reply on the completed heading reopens it in the overlay for that session's turn", async () => {
	let now = 0;
	const session = "040bd076-128e-42de-86a9-7e68de752c32";
	const target = task("answered", "DONE", { closed: "[2026-12-15 Tue 07:00]", sessions: [`herdr:kit/claude:${session}@t1`] });
	const raw = mkAgenda(target, task("other", "DONE"), task("unlinked", "DONE"));
	let overlay: LiveOverlay = EMPTY_LIVE_OVERLAY;
	const w = { ...worker("other", "idle"), session };
	const diskWrites: string[] = [];
	const live = new LiveTags({
		boards: {
			agents: async () => ({ value: { workers: [w], hosts: kit } as Agents, revision: "a", at: now }),
			agenda: async () => ({ value: applyLiveOverlay(raw, overlay), revision: "g", at: now }),
			rawAgenda: async () => ({ value: raw, revision: "r", at: now }),
			onChange: () => () => {}, watchAgenda: () => () => {},
		},
		edits: { live: async () => { diskWrites.push("live"); return "ok"; }, turn: async () => { diskWrites.push("turn"); return "ok"; } },
		onOverlay: (o) => { overlay = o; },
		now: () => now, log: createLogger({ sink: () => {} }),
	});
	const tick = async (s: number) => { now = s * 1000; await live.tick(); };
	live.followUp(w, target.key);
	await tick(0);
	w.status = "working";
	await tick(1);
	await tick(22);
	let eff = applyLiveOverlay(raw, overlay);
	assert.equal(eff.tasks.answered!.state, "WORK");
	assert.equal(eff.tasks.answered!.liveFrom, "DONE [2026-12-15 Tue 07:00]");
	assert.equal(eff.tasks.answered!.closed, undefined, "reopened DONE hides closed while working");
	assert.ok(eff.tasks.answered!.tags.includes("live"));
	await tick(50);
	assert.equal(applyLiveOverlay(raw, overlay).tasks.answered!.state, "WORK", "the shared session is still working on the selected task");
	w.status = "idle";
	await tick(51);
	await tick(72);
	eff = applyLiveOverlay(raw, overlay);
	assert.equal(eff.tasks.answered!.state, "DONE");
	assert.equal(eff.tasks.answered!.liveFrom, undefined);
	assert.equal(eff.tasks.answered!.closed, "[2026-12-15 Tue 07:00]");
	// Another turn in the same terminal without a new reply does not reopen DONE.
	w.status = "working";
	await tick(80);
	await tick(300);
	assert.equal(applyLiveOverlay(raw, overlay).tasks.answered!.state, "DONE");
	// Unrelated headings and replacement sessions cannot reopen DONE.
	live.followUp(w, "unlinked");
	await tick(301);
	await tick(325);
	assert.equal(applyLiveOverlay(raw, overlay).tasks.unlinked!.state, "DONE");
	live.followUp(w, target.key);
	w.session = "replacement";
	await tick(330);
	await tick(360);
	assert.equal(applyLiveOverlay(raw, overlay).tasks.answered!.state, "DONE");
	assert.deepEqual(diskWrites, [], "zero Org disk writes for followUp reopen/rest");
});

test("a task an agent is at is WORK in the overlay until its turn ends, survives restart, and yields to disk changes", async () => {
	const dir = mkdtempSync(join(tmpdir(), "june-live-overlay-"));
	try {
		const stateFile = join(dir, "live-overlay.json");
		let now = 0;
		let list: Task[] = [];
		let workers: Agents["workers"] = [];
		let overlay: LiveOverlay = EMPTY_LIVE_OVERLAY;
		const diskWrites: string[] = [];
		const boards = {
			agents: async () => ({ value: { workers, hosts: kit } as Agents, revision: "a", at: now }),
			agenda: async () => ({ value: applyLiveOverlay(mkAgenda(...list), overlay), revision: "g", at: now }),
			rawAgenda: async () => ({ value: mkAgenda(...list), revision: "r", at: now }),
			onChange: () => () => {},
			watchAgenda: () => () => {},
		};
		const edits = { live: async () => { diskWrites.push("live"); return "ok"; }, turn: async (t: Task, w: boolean) => { diskWrites.push(`${t.key}:${w ? "working" : "rest"}`); return "ok"; } };
		const live = new LiveTags({ boards, edits, onOverlay: (o) => { overlay = o; }, stateFile, log: createLogger({ sink: () => {} }), now: () => now });
		const at = async (seconds: number) => { now = seconds * 1000; await live.tick(); };

		list = [
			task("look", "LOOK", { asked: "[2026-12-30 Wed 12:00]" }),
			task("done", "DONE"),
			task("auto", "AUTO"),
			task("loop", "LOOK", { devReview: true }),
			task("mirror", "TODO", { protected: true }),
		];
		workers = list.map((t) => worker(t.key, "idle"));
		await at(0);
		workers = list.map((t) => worker(t.key));
		await at(10);
		await at(25);
		assert.equal(overlay.turns.size, 0, "a short turn moves nothing");
		await at(31);
		let eff = applyLiveOverlay(mkAgenda(...list), overlay);
		assert.equal(eff.tasks.look!.state, "WORK");
		assert.equal(eff.tasks.look!.liveFrom, "LOOK [2026-12-30 Wed 12:00]");
		assert.equal(eff.counts.WORK, 1);
		assert.equal(eff.counts.LOOK, 1, "only loop stays LOOK; look moved to WORK in counts");
		assert.equal(eff.tasks.done!.state, "DONE");
		assert.equal(eff.tasks.auto!.state, "AUTO");
		assert.equal(eff.tasks.loop!.state, "LOOK");
		assert.equal(eff.tasks.mirror!.state, "TODO");

		// Daemon restart mid-turn: a new LiveTags instance loads stateFile and keeps the overlay seamlessly.
		let restartedOverlay: LiveOverlay = EMPTY_LIVE_OVERLAY;
		const restarted = new LiveTags({ boards, edits, onOverlay: (o) => { restartedOverlay = o; }, stateFile, log: createLogger({ sink: () => {} }), now: () => now });
		restartedOverlay = restarted.overlay();
		assert.equal(applyLiveOverlay(mkAgenda(...list), restartedOverlay).tasks.look!.state, "WORK", "restart restores active turn overlay from stateFile");
		workers = [worker("look", "blocked")];
		now = 100_000;
		await restarted.tick();
		assert.equal(applyLiveOverlay(mkAgenda(...list), restartedOverlay).tasks.look!.state, "WORK", "blocked dialog stays in turn across restart");
		// Worker rests: returns to LOOK after turnMs.
		workers = [worker("look", "idle")];
		now = 200_000; await restarted.tick();
		now = 210_000; await restarted.tick();
		assert.equal(applyLiveOverlay(mkAgenda(...list), restartedOverlay).tasks.look!.state, "WORK");
		now = 221_000; await restarted.tick();
		assert.equal(applyLiveOverlay(mkAgenda(...list), restartedOverlay).tasks.look!.state, "LOOK");
		assert.equal(applyLiveOverlay(mkAgenda(...list), restartedOverlay).tasks.look!.liveFrom, undefined);

		// Durable disk state change while overlaid immediately drops the overlay so disk state wins.
		workers = [worker("look", "working")];
		now = 300_000; await restarted.tick();
		now = 325_000; await restarted.tick();
		assert.equal(applyLiveOverlay(mkAgenda(...list), restartedOverlay).tasks.look!.state, "WORK");
		list = [task("look", "HOLD")];
		now = 326_000; await restarted.tick();
		assert.equal(applyLiveOverlay(mkAgenda(...list), restartedOverlay).tasks.look!.state, "HOLD");
		assert.equal(restartedOverlay.turns.has("look"), false);

		// Legacy pre-Layer-1 disk LIVE_FROM is still retired once when its turn ends.
		assert.deepEqual(diskWrites, [], "no disk writes for any overlay turn");
		list = [task("legacy", "WORK", { liveFrom: "LOOK" })];
		workers = [worker("legacy", "idle")];
		now = 400_000; await restarted.tick();
		now = 421_000; await restarted.tick();
		assert.deepEqual(diskWrites, ["legacy:rest"], "legacy disk LIVE_FROM is cleaned up once");

		// Cold daemon start mid-turn (no stateFile) uses lateMs so a just-set LOOK is not flipped back immediately.
		let coldOverlay: LiveOverlay = EMPTY_LIVE_OVERLAY;
		const cold = new LiveTags({ boards, edits, onOverlay: (o) => { coldOverlay = o; }, log: createLogger({ sink: () => {} }), now: () => now });
		list = [task("look", "LOOK")];
		workers = [worker("look")];
		now = 900_000; await cold.tick();
		now = 1_000_000; await cold.tick();
		assert.equal(coldOverlay.turns.size, 0);
		now = 1_081_000; await cold.tick();
		assert.equal(applyLiveOverlay(mkAgenda(...list), coldOverlay).tasks.look!.state, "WORK");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
