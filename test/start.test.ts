import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { reopener, startAgent, startDir } from "../src/start.ts";
import { Herdr } from "../src/tools/herdr.ts";
import { tempDir } from "./helpers.ts";

/** A fake hc: cog is an added machine, lux only over SSH. RUNS records each hc run; LIVE lists terminals per host. */
function fakeHc(live: Record<string, any[]> = {}) {
	const runs: string[][] = [];
	const herdr = new Herdr({ host: "kit", hosts: { cog: {}, lux: {} }, allowPrompt: false }, async (argv) => {
		if (argv[1] === "machine") return JSON.stringify({ machines: [{ name: "cog", state: "connected" }] });
		if (argv[1] === "run") {
			runs.push([...argv]);
			const on = argv.indexOf("--on");
			const host = on >= 0 ? argv[on + 1]! : "kit";
			const name = argv[argv.indexOf("--name") + 1]!;
			const address = `${host === "kit" ? "" : host + "/"}t9`;
			const labels: Record<string, string> = { name };
			argv.forEach((a, i) => { if (a === "--label") { const [k, v] = argv[i + 1]!.split("="); labels[k!] = v!; } });
			(live[host] ??= []).push({ address, state: "live", agent: argv.at(-1) === "start" || argv.at(-2) === "start" ? "claude" : argv.at(-1), status: { state: "idle" }, labels });
			return JSON.stringify({ address });
		}
		if (argv.includes("herdr-link")) {
			runs.push([...argv]);
			await new Promise((resolve) => setTimeout(resolve, 20));
			const host = /^herdr:([a-z]+)\//.exec(argv.at(-1)!)![1]!;
			if (argv.at(-1)!.includes("dead")) throw Object.assign(new Error("hc exec: failed"), { stderr: `herdr-link: session claude:dead not found on ${host}; it may have been deleted\n` });
			const terminal = argv.at(-1)!.includes("ends") ? "t8" : "t9";
			(live[host] ??= []).push({ address: `${host === "kit" ? "" : host + "/"}${terminal}`, state: terminal === "t8" ? "finished" : "live", agent: "claude-code", status: { state: "idle" }, labels: { "org.session": "s" } });
			return `${terminal}\n`;
		}
		if (argv[1] === "read") return "No conversation found\n";
		if (argv[1] === "ls") {
			const all = Object.values(live).flat();
			const label = argv.indexOf("--label") >= 0 ? argv[argv.indexOf("--label") + 1]!.split("=") : undefined;
			return JSON.stringify({ terminals: label ? all.filter((t) => t.labels?.[label[0]!] === label[1]) : all });
		}
		if (argv[1] === "get") return JSON.stringify(Object.values(live).flat().find((t) => t.address === argv[2]) ?? {});
		return "";
	});
	return { herdr, runs };
}

test("a start folder is the host's home, a path under it, or an absolute path", () => {
	assert.equal(startDir("", "/home/j"), undefined);
	assert.equal(startDir(" ~ ", "/home/j"), undefined);
	assert.equal(startDir("~/src/suderman/june", "/home/j"), "/home/j/src/suderman/june");
	assert.equal(startDir("/srv/x", "/home/j"), "/srv/x");
	assert.throws(() => startDir("src/x", "/home/j"), /must start with/);
	assert.throws(() => startDir("/x\n/y", "/home/j"), /one line/);
});

/** Terminals the Herdr app shows: cog's june space, and kit's main one. */
const shown = () => ({
	cog: [{ address: "cog/t1", state: "live", agent: "zsh", where: "june / 1", labels: { "herdr.space": "spJune" } }],
	kit: [{ address: "t2", state: "live", agent: "zsh", where: "[2] main / 1", labels: { "herdr.space": "spMain" } }],
});

test("a raw harness starts on its host as typed, in the folder, labelled, and waits until hc lists it", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const { herdr, runs } = fakeHc();
	const now = new Date(2026, 10, 26, 17, 5, 9);
	assert.deepEqual(await startAgent(herdr, tmp.dir, { host: "cog", harness: "codex", dir: "~/src/x" }, { now, home: "/home/j", waitMs: 0 }), { host: "cog", terminal: "t9", listed: true });
	assert.deepEqual(runs[0], ["hc", "run", "--json", "--bg", "--no-parent", "--name", "codex-170509", "--on", "cog", "--cwd", "/home/j/src/x", "--label", "june.deploy=codex", "--", "codex"]);
	await startAgent(herdr, tmp.dir, { host: "kit", harness: "pi" }, { now, waitMs: 0 });
	assert.deepEqual(runs[1], ["hc", "run", "--json", "--bg", "--no-parent", "--name", "pi-170509", "--label", "june.deploy=pi", "--", "pi"], "here, at home: no --on, no --cwd");
	await assert.rejects(startAgent(herdr, tmp.dir, { host: "lux", harness: "pi" }, { waitMs: 0 }), /has not added lux/);
	for (const harness of ["gemini", "constructor"])
		await assert.rejects(startAgent(herdr, tmp.dir, { host: "cog", harness }, { waitMs: 0 }), /Harness must be one of/);
	await assert.rejects(startAgent(herdr, tmp.dir, { host: "mars", harness: "pi" }, { waitMs: 0 }), /Host must be one of/);
});

test("a raw harness on a named account runs that account's wrapper", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const { herdr, runs } = fakeHc();
	const now = new Date(2026, 10, 26, 17, 5, 9);
	await startAgent(herdr, tmp.dir, { host: "cog", harness: "claude", account: "claude2", dir: "~/src/x" }, { now, home: "/home/j", waitMs: 0 });
	assert.deepEqual(runs[0], ["hc", "run", "--json", "--bg", "--no-parent", "--name", "claude2-170509", "--on", "cog", "--cwd", "/home/j/src/x", "--label", "june.deploy=claude", "--", "env", "JUNE_USE_RESERVED=claude2", "claude2"], "naming the account is the user's word for that run");
	await assert.rejects(startAgent(herdr, tmp.dir, { host: "cog", harness: "claude", account: "codex2" }, { waitMs: 0 }), /Account must be one of claude's/);
	await assert.rejects(startAgent(herdr, tmp.dir, { host: "cog", harness: "claude", account: "claude2; rm -rf ~" }, { waitMs: 0 }), /Account must be one of claude's/);
	await assert.rejects(startAgent(herdr, tmp.dir, { host: "cog", harness: "claude", account: "claude0" }, { waitMs: 0 }), /Account must be one of claude's/);
});

test("a clanker starts with june start on its own host, and one at work is visited instead", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	await mkdir(join(tmp.dir, "clankers", "cid"), { recursive: true });
	await writeFile(join(tmp.dir, "clankers", "cid", "CARD.org"), "* cid\n:PROPERTIES:\n:HOST: cog\n:HARNESS: claude\n:END:\nWrites code.\n");
	const { herdr, runs } = fakeHc();
	const now = new Date(2026, 10, 26, 9, 0, 0);
	assert.deepEqual(await startAgent(herdr, tmp.dir, { clanker: "cid", host: "kit" }, { now, waitMs: 0 }), { host: "cog", terminal: "t9", listed: true });
	assert.deepEqual(runs[0], ["hc", "run", "--json", "--bg", "--no-parent", "--name", "cid-090000", "--on", "cog", "--label", "june.agent=cid", "--label", "june.deploy=cid", "--", "june", "start", "cid"], "its own host, not the one asked");
	const again = await startAgent(herdr, tmp.dir, { clanker: "cid" }, { now, waitMs: 0 });
	assert.deepEqual(again, { host: "cog", terminal: "t9", existing: true, listed: true });
	assert.equal(runs.length, 1, "nothing new starts for a clanker at work");
	await assert.rejects(startAgent(herdr, tmp.dir, { clanker: "nobody" }, { waitMs: 0 }), /No clanker called nobody/);
});

/** cid on HOST, with one terminal there already: ROW over a live terminal carrying his label. */
async function withCid(t: { after: (f: () => Promise<void>) => void }, host: string, row: Record<string, unknown>) {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	await mkdir(join(tmp.dir, "clankers", "cid"), { recursive: true });
	await writeFile(join(tmp.dir, "clankers", "cid", "CARD.org"), `* cid\n:PROPERTIES:\n:HOST: ${host}\n:HARNESS: claude\n:END:\nWrites code.\n`);
	const { labels, ...rest } = row as { labels?: Record<string, string> };
	const live = { [host]: [{ address: host === "kit" ? "t2" : `${host}/t2`, state: "live", labels: { "june.agent": "cid", ...labels }, ...rest }] };
	const { herdr, runs } = fakeHc(live);
	return { runs, start: (now = new Date()) => startAgent(herdr, tmp.dir, { clanker: "cid" }, { now, waitMs: 0 }) };
}

test("a clanker's label on a terminal that is not his session at work does not stop a new start", async (t) => {
	const task = { "org.task": "start-test-no-such-task", "org.session": "s" };
	const stale: [string, Record<string, unknown>][] = [
		["a shell hc left where it recovered his terminal", { agent: "zsh", status: null, argv: ["/bin/zsh"], created_ms: Date.now(), labels: { "june.deploy": "cid", ...task } }],
		["a finished task's session, still open", { agent: "claude", status: { state: "done" }, labels: task }],
		["a june start that never became an agent", { agent: "june", status: null, argv: ["june", "start", "cid"], created_ms: Date.now() - 3_600_000, labels: { "june.deploy": "cid" } }],
	];
	for (const host of ["kit", "cog"])
		for (const [what, row] of stale) {
			const { runs, start } = await withCid(t, host, row);
			assert.deepEqual(await start(), { host, terminal: "t9", listed: true }, `${what}, on ${host}`);
			assert.equal(runs.length, 1, `${what}, on ${host}`);
		}
});

test("a clanker at work, in a dialog, at rest in a session started by hand, or still starting is visited", async (t) => {
	const task = { "org.task": "start-test-no-such-task", "org.session": "s" };
	const live: [string, Record<string, unknown>, boolean][] = [
		["working on a task", { agent: "claude", status: { state: "working" }, labels: task }, true],
		["blocked on a dialog", { agent: "claude", status: { state: "blocked" }, labels: task }, true],
		["at rest, started by hand", { agent: "claude", status: { state: "done" } }, true],
		["started a moment ago", { agent: "june", status: null, argv: ["june", "start", "cid"], created_ms: Date.now() - 2_000, labels: { "june.deploy": "cid" } }, false],
	];
	for (const host of ["kit", "cog"])
		for (const [what, row, listed] of live) {
			const { runs, start } = await withCid(t, host, row);
			assert.deepEqual(await start(), { host, terminal: "t2", existing: true, listed }, `${what}, on ${host}`);
			assert.equal(runs.length, 0, `${what}, on ${host}`);
		}
});

test("a session that ends at once is an error with its last words", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const herdr = new Herdr({ host: "kit", hosts: {}, allowPrompt: false }, async (argv) => {
		if (argv[1] === "run") return JSON.stringify({ address: "t4" });
		if (argv[1] === "ls") return JSON.stringify({ terminals: [] });
		if (argv[1] === "get") return JSON.stringify({ address: "t4", state: "finished" });
		if (argv[1] === "read") return "hc: no such directory: /nope\n";
		return "";
	});
	await assert.rejects(startAgent(herdr, tmp.dir, { host: "kit", harness: "pi", dir: "/nope" }, { waitMs: 0 }), /ended at once: hc: no such directory: \/nope/);
});

test("a program hc cannot start, as in a folder that is not there, is said plainly with where", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const herdr = new Herdr({ host: "kit", hosts: {}, allowPrompt: false }, async (argv) => {
		if (argv[1] === "run") throw new Error('hc run --json --bg: {"error":{"hint":"check the program name and cwd","kind":"spawn_failed","message":"cannot start \\"pi\\": No such file or directory (os error 2)"}}');
		return "";
	});
	await assert.rejects(startAgent(herdr, tmp.dir, { host: "kit", harness: "pi", dir: "/nope" }, { waitMs: 0 }), /^Error: Could not start pi on kit in \/nope: No such file or directory \(os error 2\)$/);
});

test("a start joins the Herdr app space named after its folder, else the host's main one, else none", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const { herdr, runs } = fakeHc(shown());
	const now = new Date(2026, 10, 26, 18, 0, 0);
	await startAgent(herdr, tmp.dir, { host: "cog", harness: "pi", dir: "~/src/suderman/june" }, { now, home: "/home/j", waitMs: 0 });
	await startAgent(herdr, tmp.dir, { host: "kit", harness: "pi", dir: "~" }, { now, home: "/home/j", waitMs: 0 });
	await startAgent(herdr, tmp.dir, { host: "cog", harness: "pi", dir: "~/notes" }, { now, home: "/home/j", waitMs: 0 });
	const space = (argv: string[]) => argv.find((a, i) => argv[i - 1] === "--label" && a.startsWith("herdr.space="));
	assert.deepEqual(runs.map(space), ["herdr.space=spJune", "herdr.space=spMain", undefined], "june's folder, kit's home in main, and cog with no main stays hidden");
});

test("a host without a main space gets one made through the Herdr app when a start needs it", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const asked: string[][] = [];
	const started: string[][] = [];
	const live: any[] = [];
	const herdr = new Herdr({ host: "kit", hosts: { lux: {} }, allowPrompt: false }, async (argv) => {
		if (argv[0] === "herdr-app") { asked.push([...argv]); return JSON.stringify({ space: "lux/spNew", tab: "lux/tb1" }); }
		if (argv[1] === "machine") return JSON.stringify({ machines: [{ name: "lux", state: "connected" }] });
		if (argv[1] === "run") { started.push([...argv]); live.push({ address: "lux/t3", state: "live", agent: "pi" }); return JSON.stringify({ address: "lux/t3" }); }
		if (argv[1] === "ls") return JSON.stringify({ terminals: live });
		return "{}";
	});
	await startAgent(herdr, tmp.dir, { host: "lux", harness: "pi", dir: "~" }, { home: "/home/j", waitMs: 0 });
	assert.deepEqual(asked, [["herdr-app", "do", "space.new", "--name", "main", "--folder", "/home/j", "--machine", "lux", "--focus", "false"]]);
	assert.ok(started[0]!.includes("herdr.space=spNew"), "the session joins the space just made, its machine prefix dropped");
	const none = new Herdr({ host: "kit", hosts: {}, allowPrompt: false }, async (argv) => {
		if (argv[0] === "herdr-app") throw new Error("herdr-app: no window");
		if (argv[1] === "run") { assert.ok(!argv.some((a) => a.startsWith("herdr.space=")), "no app to ask: no space"); return JSON.stringify({ address: "t5" }); }
		if (argv[1] === "ls") return JSON.stringify({ terminals: [{ address: "t5", state: "live", agent: "pi" }] });
		return "{}";
	});
	assert.equal((await startAgent(none, tmp.dir, { host: "kit", harness: "pi" }, { waitMs: 0 })).terminal, "t5");

	// Headless daemon host (bot) with no local herdr-app falls back to hc exec on the desktop host (kit).
	const remoteAsked: string[][] = [];
	const remoteStarted: string[][] = [];
	const remoteLive: any[] = [];
	const headless = new Herdr({ host: "bot", hosts: { kit: {} }, allowPrompt: false }, async (argv) => {
		if (argv[0] === "herdr-app") throw new Error("herdr-app: ENOENT");
		if (argv[1] === "machine") return JSON.stringify({ machines: [{ name: "kit", state: "connected" }] });
		if (argv[1] === "exec") { remoteAsked.push([...argv]); return JSON.stringify({ space: "spRemote", tab: "tb1" }); }
		if (argv[1] === "run") { remoteStarted.push([...argv]); remoteLive.push({ address: "kit/t8", state: "live", agent: "pi" }); return JSON.stringify({ address: "kit/t8" }); }
		if (argv[1] === "ls") return JSON.stringify({ terminals: remoteLive });
		return "{}";
	});
	await startAgent(headless, tmp.dir, { host: "kit", harness: "pi", dir: "~" }, { home: "/home/j", waitMs: 0 });
	assert.deepEqual(remoteAsked, [["hc", "exec", "--on", "kit", "--timeout", "15", "herdr-app", "do", "space.new", "--name", "main", "--folder", "/home/j", "--machine", "", "--focus", "false"]]);
	assert.ok(remoteStarted[0]!.includes("herdr.space=spRemote"), "headless daemon falls back to hc exec on the target host");
});

test("a closed session reopens on its own host through herdr-link, once however many ask, and says why when it cannot", async () => {
	const { herdr, runs } = fakeHc();
	const reopen = reopener(herdr, 0);
	const both = await Promise.all([reopen("cog", "herdr:cog/claude:abc@t2"), reopen("cog", "herdr:cog/claude:abc@t7")]);
	assert.deepEqual(both.map((a) => [a.host, a.terminal, a.agent]), [["cog", "t9", "claude"], ["cog", "t9", "claude"]]);
	assert.deepEqual(runs, [["hc", "exec", "--on", "cog", "--timeout", "40", "herdr-link", "open", "herdr:cog/claude:abc@t2"]], "two asks, one start");
	await reopen("kit", "herdr:kit/claude:abc");
	assert.deepEqual(runs[1], ["herdr-link", "open", "herdr:kit/claude:abc"], "here, without hc exec");
	await assert.rejects(reopen("cog", "herdr:cog/claude:dead"), /^Error: session claude:dead not found on cog; it may have been deleted$/);
	await assert.rejects(reopen("cog", "herdr:cog/claude:ends"), /ended at once: No conversation found/);
	await assert.rejects(reopen("lux", "herdr:lux/claude:abc"), /lux is not connected/);
	await reopen("cog", "herdr:cog/claude:abc");
	assert.equal(runs.length, 5, "a later ask looks again");
});
