import assert from "node:assert/strict";
import { test } from "node:test";
import type { Agenda, Agents, Task } from "../src/board.ts";
import { liveChanges, LiveTags } from "../src/live.ts";
import { createLogger } from "../src/runtime.ts";

const task = (key: string, state: string | undefined, extra: Partial<Task> = {}): Task =>
	({ key, file: "work/demo/demo.org", line: 1, level: 1, title: key, ...(state ? { state } : {}), tags: [], path: [], project: "Demo", sessions: [], ...extra }) as Task;
const worker = (taskKey: string, status = "working") => ({ host: "kit", terminal: "t1", agent: "claude", status, taskKey }) as unknown as Agents["workers"][number];
const tasks = (...list: Task[]) => Object.fromEntries(list.map((t) => [t.key, t]));
const kit = [{ host: "kit", ok: true }, { host: "cog", ok: false }] as Agents["hosts"];

test("a PROG task a session holds is live; one whose session ended, or that left PROG, is not", () => {
	const changes = liveChanges(
		{ tasks: tasks(
			task("held", "PROG"),
			task("idle", "PROG"),
			task("ended", "PROG", { tags: ["live"] }),
			task("closed", "DONE", { tags: ["june", "live"] }),
			task("mine", "PROG"),
			task("waiting", "TODO"),
			task("asleep", "PROG", { tags: ["live"], sessions: ["herdr:cog/claude:040bd076-128e-42de-86a9-7e68de752c32@t2"] }),
			task("mirror", "PROG", { protected: true }),
		) },
		{ workers: [worker("held"), worker("idle", "idle"), worker("waiting"), worker("mirror")], hosts: kit },
	);
	assert.deepEqual(changes.map((c) => [c.task.key, c.on]), [["held", true], ["idle", true], ["ended", false], ["closed", false]],
		"an idle session still holds its task; a TODO is never live; a session on a host out of reach cannot be seen ended; a rebuilt file is left alone");
});

test("a tag changes once its change has held for a minute, once, and a refusal is not tried again", async () => {
	let now = 0;
	let agenda = { tasks: tasks(task("held", "PROG"), task("gone", "PROG", { tags: ["live"] }), task("bad", "PROG")) } as Agenda;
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
	agenda = { tasks: tasks(task("held", "PROG", { tags: ["live"] }), task("gone", "PROG"), task("bad", "PROG")) } as Agenda;
	workers = [worker("bad")];
	now = 130_000;
	await live.tick();
	workers = [worker("held"), worker("bad")];
	now = 200_000;
	await live.tick();
	assert.deepEqual(made.length, 2, "a session that comes back within the minute does not flap its tag");
});
