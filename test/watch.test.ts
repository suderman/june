import assert from "node:assert/strict";
import { existsSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as BG } from "@earendil-works/chord/context";
import { defineExtension } from "@earendil-works/pi-durable";
import { fauxAssistantMessage, fauxProvider, type TranscriptContext } from "@earendil-works/pi-ai";
import { createFollowTask, follow } from "../src/tools/follow.ts";
import { Herdr } from "../src/tools/herdr.ts";
import { Org } from "../src/tools/org.ts";
import { createWatch, message } from "../src/watch.ts";
import { createLogger } from "../src/runtime.ts";
import { openTestDaemon, orgReport, tempDir, testConfig, until } from "./helpers.ts";

// A report is its LOGBOOK entry; one without a state or time is only a line in the body.
const task = (state: string, title: string, id: string, report?: { line: string; state?: string; at?: number }) =>
	`* ${state} ${title} :kit:\n:PROPERTIES:\n:ID: ${id}\n:END:\n${report?.state && report.at ? orgReport(report.state, report.at, report.line) : ""}${report && !(report.state && report.at) ? `${report.line}\n` : ""}Body.\n`;
// The watch reads Org through ripgrep, another process, which can catch a file mid-write; replace it whole instead.
const replace = (file: string, text: string) => {
	writeFileSync(`${file}.tmp`, text);
	renameSync(`${file}.tmp`, file);
};
const lastInput = (ctx: TranscriptContext) => JSON.stringify(ctx.messages.filter((m) => m.role === "user").at(-1));

test("the watch learns what is there, then gathers dispatched news into one notice, in waking hours, at most every gap", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const org = join(tmp.dir, "org");
	const home = join(tmp.dir, "home");
	const records = join(home, ".local/state/org-dispatch");
	await mkdir(org, { recursive: true });
	await mkdir(records, { recursive: true });
	const tasks = join(org, "work.org");
	let mine = "PROG";
	let tidy = "PROG";
	const text = (a: string, c: string) => [task(a, "Ship the site", "task-ship-0001"), task("DONE", "Old audit", "task-old-0002"), task(c, "Fix the build", "task-build-0003"), task(mine, "June's own", "task-mine-0004"), task(tidy, "Tidy notes", "task-tidy-0005")].join("\n");
	const write = async (a: string, c: string) => replace(tasks, text(a, c));
	await write("PROG", "PROG");
	await writeFile(join(records, "task-mine-0004.json"), JSON.stringify({ id: "task-mine-0004", heading: "June's own", status: "running", started: 100 }));
	await writeFile(join(records, "task-ship-0001.json"), JSON.stringify({ id: "task-ship-0001", heading: "Ship the site", status: "running", started: 100, terminal: "t1" }));
	await writeFile(join(records, "task-old-0002.json"), JSON.stringify({ id: "task-old-0002", heading: "Old audit", status: "finished", started: 50 }));
	await writeFile(join(records, "broken.json"), "{not json");
	let cog: object[] | undefined = [];
	let lux: object[] | undefined;
	let blocked = false;
	const run = async (argv: readonly string[]) => {
		const last = argv.at(-1)!;
		if (argv[0] === "ssh" && last.includes("org-dispatch")) {
			const runs = argv.includes("lux") ? lux : cog;
			if (runs === undefined) throw new Error("ssh: connect to host: Connection timed out");
			return runs.map((r) => JSON.stringify(r)).join("\n");
		}
		// This core has no machines added, so cog's worker is read with cog's own hc over SSH.
		if (argv[0] === "hc" && argv[1] === "machine") return JSON.stringify({ machines: [] });
		if (argv.includes("get")) {
			const address = argv[argv.indexOf("get") + 1];
			return JSON.stringify({ address, state: "live", status: { state: address === "t9" && blocked ? "blocked" : "working" } });
		}
		throw new Error(`unexpected ${argv.join(" ")}`);
	};
	let clock = new Date(2026, 9, 28, 12, 0).getTime();
	let polls = 0;
	const notices: string[] = [];
	const faux = fauxProvider();
	const answer = (ctx: TranscriptContext) => {
		notices.push(lastInput(ctx));
		return fauxAssistantMessage("noted");
	};
	faux.setResponses([answer, answer, answer, answer, answer]);
	const daemon = await openTestDaemon({
		...tmp,
		faux,
		config: { dispatch: { hosts: ["kit", "cog", "lux"] }, herdr: { host: "kit", hosts: { cog: {}, lux: {} }, allowPrompt: false }, watch: { enabled: true, gapMinutes: 10 } },
		watchClock: { now: () => (polls++, new Date(clock)), tickMs: 20, home, run },
	});
	t.after(() => daemon.close());
	// Each poll reads the clock once as it starts, and polls never overlap, so two more starts mean a whole poll has
	// run since a change.
	const settled = async () => {
		const from = polls;
		await until(() => polls >= from + 2);
	};
	// June queued this one herself, so her follow reports it and the watch must not.
	await daemon.harness.commit((tx) => follow(tx, createFollowTask({} as never, {} as never), { id: "task-mine-0004", title: "June's own", host: "kit", queuedAt: Date.now() }, Number(daemon.root.id)), BG);
	const ledger = join(tmp.paths.state, "watch.json");
	const pending = async () => Object.keys(JSON.parse(await readFile(ledger, "utf8").catch(() => '{"pending":{}}')).pending).length;
	await until(async () => (await readFile(ledger, "utf8").catch(() => "")).includes("task-ship-0001"));
	await new Promise((r) => setTimeout(r, 100));
	assert.equal(notices.length, 0, "the first look raises nothing, not even an old DONE");

	// One run reaches LOOK on kit while a new one on cog blocks: one notice carries both. They change before waking
	// hours, since one look reads kit and then cog and could otherwise see the second change without the first.
	clock = new Date(2026, 9, 28, 4, 0).getTime();
	await settled();
	mine = "LOOK";
	await write("LOOK", "PROG");
	cog = [{ id: "task-build-0003", heading: "Fix the build", status: "running", started: 200, terminal: "t9" }];
	blocked = true;
	await until(async () => (await pending()) === 2);
	assert.equal(notices.length, 0, "news waits for waking hours");
	clock = new Date(2026, 9, 28, 12, 0).getTime();
	await until(() => notices.length === 1);
	assert.match(notices[0]!, /\[watch\] Dispatched tasks you did not queue changed/);
	assert.match(notices[0]!, /«Ship the site» \(work\.org\) on kit is now LOOK/);
	assert.match(notices[0]!, /«Fix the build» \(work\.org\) on cog has an agent blocked/);
	assert.match(notices[0]!, /leave their states alone/);
	assert.doesNotMatch(notices[0]!, /June's own/, "a task June follows is hers to report");

	// The blocked one moves to HOLD within the gap: it waits, then goes once the gap has passed.
	await write("LOOK", "HOLD");
	await until(async () => (await pending()) === 1);
	await new Promise((r) => setTimeout(r, 100));
	assert.equal(notices.length, 1, "nothing more inside the gap");
	clock += 11 * 60_000;
	await until(() => notices.length === 2);
	assert.match(notices[1]!, /«Fix the build».*is on HOLD/);
	assert.doesNotMatch(notices[1]!, /Ship the site/, "news already told is not told again");

	// At night news waits for the morning.
	clock = new Date(2026, 9, 28, 23, 0).getTime();
	cog = [{ id: "task-build-0003", heading: "Fix the build", status: "running", started: 300, terminal: "t9" }];
	blocked = false;
	await write("LOOK", "PROG");
	await until(async () => (await readFile(ledger, "utf8")).includes(":300"));
	await write("LOOK", "DONE");
	await until(async () => (await pending()) === 1);
	await new Promise((r) => setTimeout(r, 100));
	assert.equal(notices.length, 2, "not at 23:00");
	clock = new Date(2026, 9, 29, 5, 30).getTime();
	await until(() => notices.length === 3);
	assert.match(notices[2]!, /«Fix the build».*is DONE/);

	// A host asleep keeps what is known of it, and one first reached later only learns what is there.
	cog = undefined;
	await until(async () => (await readFile(ledger, "utf8")).includes('"hosts":["kit","cog"]'));
	await new Promise((r) => setTimeout(r, 100));
	cog = [{ id: "task-build-0003", heading: "Fix the build", status: "finished", started: 300 }];
	lux = [{ id: "task-ship-0001", heading: "Ship the site", status: "finished", started: 400 }];
	await until(async () => (await readFile(ledger, "utf8")).includes('"lux"'));
	clock += 60 * 60_000;
	await new Promise((r) => setTimeout(r, 150));
	assert.equal(notices.length, 3, "nothing is news after cog wakes or lux is first reached");
	assert.ok((await readFile(ledger, "utf8")).includes("cog:task-build-0003:300"), "cog's run was kept while it slept");

	// org-dispatch drops a run's record as soon as its task leaves PROG; the watch still hears how it ended.
	await writeFile(join(records, "task-tidy-0005.json"), JSON.stringify({ id: "task-tidy-0005", heading: "Tidy notes", status: "running", started: 600 }));
	await until(async () => (await readFile(ledger, "utf8")).includes("kit:task-tidy-0005:600"));
	tidy = "LOOK";
	replace(tasks, text("LOOK", "DONE"));
	rmSync(join(records, "task-tidy-0005.json"));
	await until(() => notices.length === 4);
	assert.match(notices[3]!, /«Tidy notes» \(work\.org\) on kit is now LOOK/);
	await until(async () => !(await readFile(ledger, "utf8")).includes("task-tidy-0005"));
});

test("the watch carries fresh headlines in a batch, but not missing, unbound or stale ones", async (t) => {
	const tmp = await tempDir();
	const org = join(tmp.dir, "org");
	const home = join(tmp.dir, "home");
	const records = join(home, ".local/state/org-dispatch");
	await mkdir(org);
	await mkdir(records, { recursive: true });
	const file = join(org, "work.org");
	const ids = ["task-fresh-0001", "task-none-0002", "task-old-0003", "task-state-0004", "task-unbound-0005"];
	const fresh = { line: "I checked it.  Docs match!", state: "LOOK", at: 6060 };
	const stale = { line: "Old run, do not quote me.", state: "LOOK", at: 3000 };
	const wrongState = { line: "Old HOLD, not DONE.", state: "HOLD", at: 6060 };
	const unbound = { line: "No freshness data, do not quote me." };
	const session = "01234567-89ab-cdef-0123-456789abcdef";
	const text = (state: string, first = fresh) => [task(state, "Fresh", ids[0]!, first), `** Sessions\n- [[herdr:kit/pi:${session}][worker]]\n`, task(state, "Legacy", ids[1]!), task(state, "Old run", ids[2]!, stale), task(state === "LOOK" ? "DONE" : state, "Old state", ids[3]!, wrongState), task(state, "Unbound", ids[4]!, unbound)].join("\n");
	await writeFile(file, text("PROG", { ...fresh, at: 5400 }));
	for (const id of ids) await writeFile(join(records, `${id}.json`), JSON.stringify({ id, status: "running", started: 6000 }));
	let clock = new Date(2026, 10, 5, 23).getTime();
	const heard: string[] = [];
	const faux = fauxProvider();
	const answer = (ctx: TranscriptContext) => { heard.push(lastInput(ctx)); return fauxAssistantMessage("noted"); };
	faux.setResponses([answer, answer, answer, answer]);
	const daemon = await openTestDaemon({ ...tmp, faux, config: { dispatch: { hosts: ["kit"] }, watch: { enabled: true, gapMinutes: 1 } }, watchClock: { now: () => new Date(clock), tickMs: 20, home, run: async () => "" } });
	t.after(async () => { await daemon.close(); await tmp.cleanup(); });
	const ledger = join(tmp.paths.state, "watch.json");
	await until(async () => (await readFile(ledger, "utf8").catch(() => "")).includes(ids[0]!));
	replace(file, text("LOOK"));
	await until(async () => Object.keys(JSON.parse(await readFile(ledger, "utf8")).pending).length === ids.length);
	assert.equal(heard.length, 0, "the existing waking-hours gate still applies");
	clock = new Date(2026, 10, 6, 5, 30).getTime();
	await until(async () => heard.length === 1 && !(await daemon.status()).busy);
	assert.ok(heard[0]!.includes(fresh.line));
	for (const line of [stale.line, wrongState.line, unbound.line]) assert.ok(!heard[0]!.includes(line));
	const reports = async () => (await daemon.root.context(BG)).entries.filter((entry) => entry.kind === "june.input" && (entry.data as { source?: string })?.source === "watch");
	assert.deepEqual((await reports())[0]!.data, { source: "watch", text: "5 dispatched tasks changed", surface: "gui", watch: [{ title: "Fresh", signal: "LOOK", headline: fresh.line, agent: "pi", session }] });

	// Clearing and restoring an old line does not make it new on the next state change.
	replace(file, text("PROG").replace(/^:LOGBOOK:\n(?:.*\n)*?:END:\n/gm, ""));
	await until(async () => JSON.parse(await readFile(ledger, "utf8")).runs[`kit:${ids[0]}:6000`]?.signal === "PROG");
	replace(file, text("LOOK"));
	clock += 2 * 60_000;
	await until(async () => heard.length === 2 && !(await daemon.status()).busy);
	assert.ok(!heard[1]!.includes(fresh.line));
	assert.deepEqual((await reports())[1]!.data, { source: "watch", text: "5 dispatched tasks changed", surface: "gui" });

	// A new run is not allowed to inherit the old line, even if PROG was missed.
	for (const id of ids) writeFileSync(join(records, `${id}.json`), JSON.stringify({ id, status: "running", started: 12000 }));
	clock += 2 * 60_000;
	await until(async () => heard.length === 3 && !(await daemon.status()).busy);
	assert.ok(!heard[2]!.includes(fresh.line));
	assert.deepEqual((await reports())[2]!.data, { source: "watch", text: "5 dispatched tasks changed", surface: "gui" });

	// The worker may freshly author the same words on a later run.
	replace(file, text("PROG"));
	await until(async () => JSON.parse(await readFile(ledger, "utf8")).runs[`kit:${ids[0]}:12000`]?.signal === "PROG");
	replace(file, text("LOOK", { ...fresh, at: 12060 }));
	clock += 2 * 60_000;
	await until(async () => heard.length === 4 && !(await daemon.status()).busy);
	assert.ok(heard[3]!.includes(fresh.line));
	assert.deepEqual((await reports())[3]!.data, (await reports())[0]!.data);
});

test("a delayed watch report keeps its old state news but drops a headline after resume or repeat", async (t) => {
	for (const state of ["PROG", "AUTO", "LOOK"]) await t.test(state, async (t) => {
		const tmp = await tempDir();
		const org = join(tmp.dir, "org");
		const home = join(tmp.dir, "home");
		const records = join(home, ".local/state/org-dispatch");
		await mkdir(org);
		await mkdir(records, { recursive: true });
		const file = join(org, "work.org");
		const id = "task-delay-0001";
		const record = join(records, `${id}.json`);
		const line = "This was the previous round's headline.";
		const text = (state: string, at: number) => task(state, "Delayed", id, { line, state: "LOOK", at });
		await writeFile(file, text("PROG", 5400));
		await writeFile(record, JSON.stringify({ id, status: "running", started: 6000 }));
		let clock = new Date(2026, 10, 5, 23).getTime();
		const heard: string[] = [];
		const faux = fauxProvider();
		faux.setResponses([(ctx) => { heard.push(lastInput(ctx)); return fauxAssistantMessage("noted"); }]);
		const daemon = await openTestDaemon({ ...tmp, faux, config: { dispatch: { hosts: ["kit"] }, watch: { enabled: true, gapMinutes: 1 } }, watchClock: { now: () => new Date(clock), tickMs: 20, home, run: async () => "" } });
		t.after(async () => { await daemon.close(); await tmp.cleanup(); });
		const ledger = join(tmp.paths.state, "watch.json");
		await until(async () => (await readFile(ledger, "utf8").catch(() => "")).includes(id));
		// Exercise the last read after the dispatcher removes the run record.
		replace(file, text("LOOK", 6060));
		rmSync(record);
		await until(async () => Object.keys(JSON.parse(await readFile(ledger, "utf8")).pending).length === 1);
		assert.deepEqual(JSON.parse(await readFile(ledger, "utf8")).pending[`kit:${id}:6000`].report, { title: "Delayed", signal: "LOOK", headline: line });
		replace(file, text(state, 6060));
		writeFileSync(record, JSON.stringify({ id, status: "running", started: 12000 }));
		await until(async () => (await readFile(ledger, "utf8")).includes(`kit:${id}:12000`));
		clock = new Date(2026, 10, 6, 5, 30).getTime();
		await until(async () => heard.length === 1 && !(await daemon.status()).busy);
		assert.match(heard[0]!, /«Delayed».*is now LOOK/);
		assert.ok(!heard[0]!.includes(line));
		const entry = (await daemon.root.context(BG)).entries.find((entry) => entry.kind === "june.input" && (entry.data as { source?: string })?.source === "watch")!;
		assert.ok(!("watch" in (entry.data as object)), "no structured headline survives either");
	});
});

test("daemon close waits for the watch before closing the harness or removing its files", async (t) => {
	const tmp = await tempDir();
	let enter!: () => void;
	let release!: () => void;
	const entered = new Promise<void>((resolve) => { enter = resolve; });
	const released = new Promise<void>((resolve) => { release = resolve; });
	let polls = 0;
	const daemon = await openTestDaemon({
		...tmp, faux: fauxProvider(),
		config: { dispatch: { hosts: ["cog"] }, watch: { enabled: true, gapMinutes: 1 } },
		watchClock: { now: () => new Date(2026, 10, 5, 23), tickMs: 20, home: tmp.dir, run: async () => {
			polls++;
			enter();
			await released;
			return "";
		} },
	});
	t.after(async () => {
		release();
		await daemon.close();
		await until(() => existsSync(join(tmp.paths.state, "watch.json")));
		await tmp.cleanup();
	});
	await entered;
	const closeHarness = daemon.harness.close.bind(daemon.harness);
	const harnessClose = t.mock.method(daemon.harness, "close", (context: Parameters<typeof closeHarness>[0]) => closeHarness(context));
	const closing = daemon.close();
	assert.equal(daemon.close(), closing, "concurrent closes share the same shutdown");
	// Let socket close and the synchronous stoppers run, without releasing the poll's I/O.
	await new Promise<void>((resolve) => setImmediate(resolve));
	assert.equal(harnessClose.mock.callCount(), 0, "the harness stays open for the held poll");
	release();
	await closing;
	assert.ok(existsSync(join(tmp.paths.state, "watch.json")), "the poll saves its ledger before shutdown returns");
	assert.equal(harnessClose.mock.callCount(), 1);
	assert.equal(polls, 1);
});

test("stopping the watch drains an in-flight poll before its files can be removed", async (t) => {
	for (const fails of [false, true]) await t.test(fails ? "failed poll" : "ledger save", async (t) => {
		const tmp = await tempDir();
		const home = join(tmp.dir, "home");
		const records = join(home, ".local/state/org-dispatch");
		await mkdir(records, { recursive: true });
		await writeFile(join(records, "task-drain-0001.json"), JSON.stringify({ id: "task-drain-0001", started: 100 }));
		const daemon = await openTestDaemon({ ...tmp, faux: fauxProvider() });
		let enter!: () => void;
		let release!: () => void;
		const entered = new Promise<void>((resolve) => { enter = resolve; });
		const released = new Promise<void>((resolve) => { release = resolve; });
		const errors: string[] = [];
		let reads = 0;
		t.mock.timers.enable({ apis: ["setInterval"] });
		const stop = createWatch({
			config: { enabled: true, gapMinutes: 1 }, hosts: ["kit"], host: "kit", ssh: {},
			window: { start: "05:00", end: "22:00" }, home, state: tmp.paths.state,
			org: { byId: async () => {
				reads++;
				enter();
				await released;
				if (fails) throw new Error("fixture Org read failed");
				return undefined;
			} },
			registry: { snapshot: () => { throw new Error("unused"); } },
			herdr: { status: async () => undefined }, run: async () => "",
			log: createLogger({ sink: (_level, line) => errors.push(line) }), tickMs: 20,
		}).start(daemon.harness, daemon.root);
		t.after(async () => {
			release();
			await stop();
			if (existsSync(tmp.dir)) await until(() => fails ? errors.some((line) => line.includes("watch_failed")) : existsSync(join(tmp.paths.state, "watch.json")));
			t.mock.timers.reset();
			await daemon.close();
			await tmp.cleanup();
		});
		t.mock.timers.tick(20);
		await entered;
		t.mock.timers.tick(100);
		assert.equal(reads, 1, "polls do not overlap while I/O is held");
		let stopped = false;
		const closing = Promise.resolve(stop()).then(() => { stopped = true; });
		const closingAgain = Promise.resolve(stop());
		await Promise.resolve();
		assert.equal(stopped, false, "stop must not return while the poll can still save its ledger");
		release();
		await Promise.all([closing, closingAgain]);
		if (fails) {
			assert.equal(errors.filter((line) => line.includes("watch_failed")).length, 1);
			assert.match(errors[0]!, /fixture Org read failed/);
		} else assert.ok(existsSync(join(tmp.paths.state, "watch.json")), "the ledger save is complete when stop returns");
		t.mock.timers.tick(100);
		await stop();
		assert.equal(reads, 1, "no poll starts after stop, including repeated stop calls");
		t.mock.timers.reset();
		await daemon.close();
		await tmp.cleanup();
		await stop();
		assert.equal(existsSync(tmp.dir), false, "no late writer recreates the removed fixture");
	});
});

test("a task missing for one look keeps its news; only a second miss in a row makes it missing", async (t) => {
	const tmp = await tempDir();
	const home = join(tmp.dir, "home");
	const records = join(home, ".local/state/org-dispatch");
	await mkdir(records, { recursive: true });
	const id = "task-blink-0001";
	await writeFile(join(records, `${id}.json`), JSON.stringify({ id, heading: "Blink", status: "running", started: 100 }));
	const faux = fauxProvider();
	faux.setResponses(Array.from({ length: 4 }, () => fauxAssistantMessage("noted")));
	const daemon = await openTestDaemon({ ...tmp, faux });
	// What each look finds: undefined is a moment when the file is being saved, or the task is really gone.
	const looks: (string | undefined)[] = ["PROG", "LOOK", undefined, "LOOK", undefined, undefined, "LOOK"];
	let reads = 0;
	// A minute a poll: notices are keyed by their poll's time.
	let minute = 0;
	t.mock.timers.enable({ apis: ["setInterval"] });
	const stop = createWatch({
		config: { enabled: true, gapMinutes: 0 }, hosts: ["kit"], host: "kit", ssh: {},
		window: { start: "00:00", end: "23:59" }, home, state: tmp.paths.state, now: () => new Date(2026, 10, 6, 12, minute++),
		org: { byId: async () => {
			const state = looks[reads++];
			return state === undefined ? undefined : { state, title: "Blink", file: "work.org", herdrSessions: [] } as never;
		} },
		registry: { snapshot: () => { throw new Error("unused"); } },
		herdr: { status: async () => undefined }, run: async () => "",
		log: createLogger({ sink: () => {} }), tickMs: 20,
	}).start(daemon.harness, daemon.root);
	// Stop this watch before the daemon it polls is closed and its directory removed.
	t.after(async () => { await stop(); t.mock.timers.reset(); await tmp.cleanup(); });
	const ledger = join(tmp.paths.state, "watch.json");
	const run = async () => JSON.parse(await readFile(ledger, "utf8")).runs[`kit:${id}:100`];
	const notices = async () => (await daemon.root.context(BG)).entries.filter((e) => e.kind === "june.input" && (e.data as { source?: string })?.source === "watch").length;
	const look = async (n: number) => {
		t.mock.timers.tick(20);
		await until(async () => reads === n && (await readFile(ledger, "utf8").catch(() => "")).includes(id) && !(await daemon.status()).busy);
		// The ledger is saved after the read; give the poll its last turn.
		await new Promise((r) => setTimeout(r, 30));
	};
	await look(1);
	await look(2);
	await until(async () => (await notices()) === 1);
	await look(3);
	assert.deepEqual([(await run()).signal, (await run()).missed], ["LOOK", true], "one miss keeps what was seen");
	await look(4);
	assert.equal((await run()).missed, undefined);
	assert.equal(await notices(), 1, "LOOK is not told again when the task reappears");
	await look(5);
	await look(6);
	assert.equal((await run()).signal, "missing", "a second miss in a row confirms it");
	await look(7);
	await until(async () => (await notices()) === 2);
	assert.equal(await notices(), 2, "a task that was really gone and comes back at LOOK is news again");
});

test("the notice names each task once, with where it lives and what it needs", () => {
	const text = message([
		{ signal: "LOOK", title: "Ship", host: "kit", file: "projects/a.org" },
		{ signal: "missing", title: "Gone", host: "cog" },
	]);
	assert.match(text, /- «Ship» \(projects\/a\.org\) on kit is now LOOK, ready for review\.\n- «Gone» on cog is missing\./);
});

test("the watch says a question needs the user and HOLD does not", () => {
	const text = message([{ title: "Fix the build", host: "kit", signal: "asks" }, { title: "Renew the cert", host: "kit", signal: "HOLD" }] as never);
	assert.match(text, /«Fix the build» on kit is at LOOK with a question or a problem for them/);
	assert.match(text, /«Renew the cert» on kit is on HOLD, waiting on something outside; nothing for them to do yet/);
});

test("watch stays quiet when a followed task finishes and its follow ends, but still reports a later manual run", async (t) => {
	const tmp = await tempDir();
	const orgDir = join(tmp.dir, "org");
	const home = join(tmp.dir, "home");
	const records = join(home, ".local/state/org-dispatch");
	await mkdir(orgDir, { recursive: true });
	await mkdir(records, { recursive: true });
	const file = join(orgDir, "work.org");
	const id1 = "task-followed-0001";
	const id2 = "task-fast-0002";
	const nowSec = Date.now() / 1000;
	const render = (s1: string, s2: string) => [
		task(s1, "Followed task", id1, s1 === "LOOK" ? { line: "Done by wrench.", state: "LOOK", at: Math.floor(nowSec) + 1 } : undefined),
		task(s2, "Fast task", id2, s2 === "LOOK" ? { line: "Quick fix.", state: "LOOK", at: Math.floor(nowSec) + 1 } : undefined),
	].join("\n");
	await writeFile(file, render("PROG", "LOOK"));
	await writeFile(join(records, `${id1}.json`), JSON.stringify({ id: id1, heading: "Followed task", status: "running", started: nowSec }));
	let polls = 0;
	const followTask = createFollowTask(new Org(orgDir), new Herdr(testConfig(tmp.dir).herdr, async () => "{}"), { intervalMs: 30, launchMs: 60_000, maxMs: 3_600_000 });
	const faux = fauxProvider();
	faux.setResponses(Array.from({ length: 6 }, () => fauxAssistantMessage("noted")));
	const daemon = await openTestDaemon({
		...tmp,
		faux,
		config: { dispatch: { hosts: ["kit"] }, watch: { enabled: true, gapMinutes: 0 } },
		extensions: [defineExtension({ name: "watch-follow-race-test", tasks: [followTask] })],
		watchClock: { now: () => (polls++, new Date(2026, 10, 27, 13, 0, polls)), tickMs: 20, home, run: async () => "" },
	});
	t.after(async () => { await daemon.close(); await tmp.cleanup(); });
	const ledger = join(tmp.paths.state, "watch.json");
	const entriesBySource = async (source: string) =>
		(await daemon.root.context(BG)).entries.filter((e) => e.kind === "june.input" && (e.data as { source?: string })?.source === source);

	// Register follow for id1 while it is PROG and let watch learn the run.
	await daemon.harness.commit((tx) => follow(tx, followTask, { id: id1, title: "Followed task", host: "kit", queuedAt: Date.now() }, Number(daemon.root.id)), BG);
	await until(async () => (await readFile(ledger, "utf8").catch(() => "")).includes(`"hosts":["kit"]`));
	const waitPolls = async (n = 3) => {
		const from = polls;
		await until(() => polls >= from + n);
	};
	await waitPolls(2);

	// 1. Followed task reaches LOOK and org-dispatch removes its run record; follow reports it and becomes terminal.
	replace(file, render("LOOK", "LOOK"));
	rmSync(join(records, `${id1}.json`));
	await until(async () => (await entriesBySource("follow")).length === 1 && !(await daemon.status()).busy);
	await until(async () => (await daemon.harness.inspect(BG)).tasks.filter((t) => t.record.kind === "june.follow").length === 0);
	await waitPolls(4);
	assert.equal((await entriesBySource("watch")).length, 0, "watch must not re-report a run whose follow just completed");

	// 2. Fast task: follow completes BEFORE watch ever sees its finished run record.
	await daemon.harness.commit((tx) => follow(tx, followTask, { id: id2, title: "Fast task", host: "kit", queuedAt: Date.now() }, Number(daemon.root.id)), BG);
	await until(async () => (await entriesBySource("follow")).length === 2 && !(await daemon.status()).busy);
	await writeFile(join(records, `${id2}.json`), JSON.stringify({ id: id2, heading: "Fast task", status: "finished", started: nowSec }));
	await waitPolls(4);
	assert.equal((await entriesBySource("watch")).length, 0, "watch must not report a finished run covered by a completed follow");

	// 3. Later manual resume on id1 (started after the follow ended): watch DOES report it.
	const manualStart = Date.now() / 1000 + 60;
	replace(file, render("PROG", "LOOK"));
	await writeFile(join(records, `${id1}.json`), JSON.stringify({ id: id1, heading: "Followed task", status: "running", started: manualStart }));
	await until(async () => (await readFile(ledger, "utf8")).includes(`kit:${id1}:${manualStart}`));
	replace(file, render("DONE", "LOOK"));
	rmSync(join(records, `${id1}.json`));
	await until(async () => (await entriesBySource("watch")).length === 1 && !(await daemon.status()).busy);
	const watchNotice = (await entriesBySource("watch"))[0]!;
	assert.match(JSON.stringify(watchNotice), /Followed task.*DONE|is DONE/);
});

test("with June's promises on, news reaches her at night, held so her answer alerts no one until morning", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const org = join(tmp.dir, "org");
	const home = join(tmp.dir, "home");
	const records = join(home, ".local/state/org-dispatch");
	await mkdir(org, { recursive: true });
	await mkdir(records, { recursive: true });
	const tasks = join(org, "work.org");
	replace(tasks, task("PROG", "Ship the site", "task-ship-0001"));
	await writeFile(join(records, "task-ship-0001.json"), JSON.stringify({ id: "task-ship-0001", heading: "Ship the site", status: "running", started: 100, terminal: "t1" }));
	const run = async (argv: readonly string[]) => {
		if (argv[0] === "hc" && argv[1] === "machine") return JSON.stringify({ machines: [] });
		if (argv.includes("get")) return JSON.stringify({ address: argv[argv.indexOf("get") + 1], state: "live", status: { state: "working" } });
		throw new Error(`unexpected ${argv.join(" ")}`);
	};
	const clock = new Date(2026, 9, 28, 2, 0).getTime();
	const notices: string[] = [];
	const faux = fauxProvider();
	faux.setResponses([(ctx) => (notices.push(lastInput(ctx)), fauxAssistantMessage("Queued the review of the site for the morning."))]);
	await writeFile(join(tmp.dir, "SOUL.org"), "* June\n");
	const daemon = await openTestDaemon({
		...tmp,
		faux,
		config: {
			soulFile: join(tmp.dir, "SOUL.org"),
			openFile: join(tmp.dir, "OPEN.org"),
			open: { enabled: true, settleMinutes: 5, everyMinutes: 60, outsideHours: 4, maxTries: 3 },
			dispatch: { hosts: ["kit"] },
			watch: { enabled: true, gapMinutes: 10 },
		},
		watchClock: { now: () => new Date(clock), tickMs: 20, home, run },
		openClock: { now: () => new Date(clock), tickMs: 1_000_000 },
	});
	t.after(() => daemon.close());
	const ledger = join(tmp.paths.state, "watch.json");
	await until(async () => (await readFile(ledger, "utf8").catch(() => "")).includes("task-ship-0001"));
	replace(tasks, task("LOOK", "Ship the site", "task-ship-0001"));
	await until(() => notices.length === 1, 10_000);
	assert.match(notices[0]!, /«Ship the site» \(work\.org\) on kit is now LOOK/, "at 02:00, not held for waking hours");
	assert.match(notices[0]!, /It is night and Alex is asleep/);
	const entries = await daemon.root.entries({ kinds: ["june.input"] } as never, 50, undefined, BG);
	const input = (entries.items as unknown as { data?: { source?: string; held?: boolean; surface?: string } }[]).find((e) => e.data?.source === "watch");
	assert.equal(input?.data?.held, true);
	assert.equal(input?.data?.surface, undefined, "no surface, so her answer alerts nothing");
});

test("a ledger from when LOOK was EVAL brings no news of a task still in review", async (t) => {
	const tmp = await tempDir();
	const org = join(tmp.dir, "org");
	const home = join(tmp.dir, "home");
	const records = join(home, ".local/state/org-dispatch");
	await mkdir(org);
	await mkdir(records, { recursive: true });
	await mkdir(tmp.paths.state, { recursive: true });
	await writeFile(join(org, "work.org"), [task("LOOK", "Still in review", "task-same-0001"), task("LOOK", "Just in", "task-news-0002")].join("\n"));
	for (const id of ["task-same-0001", "task-news-0002"]) await writeFile(join(records, `${id}.json`), JSON.stringify({ id, status: "running", started: 6000 }));
	const ledger = join(tmp.paths.state, "watch.json");
	const seen = (signal: string, title: string) => ({ signal, title, host: "kit", file: "work.org" });
	await writeFile(ledger, JSON.stringify({ runs: { "kit:task-same-0001:6000": seen("EVAL", "Still in review"), "kit:task-news-0002:6000": seen("PROG", "Just in") }, pending: {}, notified: 0, hosts: ["kit"] }));
	const clock = new Date(2026, 10, 5, 23).getTime();
	const daemon = await openTestDaemon({ ...tmp, faux: fauxProvider(), config: { dispatch: { hosts: ["kit"] }, watch: { enabled: true, gapMinutes: 1 } }, watchClock: { now: () => new Date(clock), tickMs: 20, home, run: async () => "" } });
	t.after(async () => { await daemon.close(); await tmp.cleanup(); });
	const pending = async () => Object.keys(JSON.parse(await readFile(ledger, "utf8")).pending);
	await until(async () => (await pending()).length > 0);
	assert.deepEqual(await pending(), ["kit:task-news-0002:6000"]);
});
