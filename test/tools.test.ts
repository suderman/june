import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { Client } from "../src/protocol.ts";
import { createHerdrExtension, Herdr, runProcess } from "../src/tools/herdr.ts";
import { around, locate, Org, outline, parseHeading } from "../src/tools/org.ts";
import { ask, openTestDaemon, tempDir, testConfig, until } from "./helpers.ts";

const PROJECT = `#+TITLE: Portal
#+CATEGORY: portal

* WORK Fix duplicate webhook delivery :kit:
:PROPERTIES:
:ID: 1111-aaaa
:END:
** Scope
Prevent retries from applying the same delivery twice.

** Sessions
- [[herdr:kit/pi:01a1176c-3aa6-7717-a4c6-eaa0aa0a0833@w9:p1][pi@kit/2026-10-12T0910]]

* LOOK Review the selector change
Webhook docs need a look.

* TODO Fix duplicate webhook delivery
`;

async function orgFixture() {
	const tmp = await tempDir();
	const root = join(tmp.dir, "org");
	await mkdir(join(root, "projects/portal"), { recursive: true });
	await mkdir(join(root, "projects/archive"), { recursive: true });
	await writeFile(join(root, "projects/portal/portal.org"), PROJECT);
	await writeFile(join(root, "projects/archive.org"), "* DONE Old webhook work\n");
	await writeFile(join(tmp.dir, "secret.org"), "* TODO outside\n");
	return { ...tmp, root, org: new Org(root) };
}

test("a command June runs finds its input ended, so one that reads it does not wait", async () => {
	assert.equal(await runProcess(["cat"], 5000), "");
});

test("a command June runs can be given its input, and need not read it", async () => {
	assert.equal(await runProcess(["wc", "-c"], 5000, Buffer.alloc(3_000_000)).then((n) => n.trim()), "3000000");
	await assert.rejects(runProcess(["sh", "-c", "echo no model >&2; exit 1"], 5000, Buffer.alloc(3_000_000)), /no model/);
	assert.equal(await runProcess(["true"], 5000, Buffer.alloc(3_000_000)), "");
});

test("headings parse with state, title, and tags", () => {
	assert.deepEqual(parseHeading("** AUTO Check mail :kit:", 3), { line: 3, level: 2, state: "AUTO", title: "Check mail", tags: ["kit"] });
	assert.deepEqual(parseHeading("* Plain [#A] heading", 1), { line: 1, level: 1, title: "Plain [#A] heading", tags: [] });
	assert.equal(parseHeading("not a heading", 1), undefined);
	assert.equal(parseHeading("* EVAL Read it", 1)?.state, undefined, "EVAL, LOOK's old word, is no state");
	const lines = PROJECT.split("\n");
	assert.deepEqual(outline(lines, 9).map((h) => h.title), ["Fix duplicate webhook delivery", "Scope"]);
});

test("an Org ID matches literally, including punctuation", () => {
	const lines = ["* One", ":ID: ab", "* Two", ":ID: a.b"];
	assert.equal(locate(lines, "id:A.B", "file.org"), 3);
	assert.throws(() => locate(lines, "id:a+b", "file.org"), /No heading/);
});

test("org search groups matches by heading and skips archives", async (t) => {
	const { org, cleanup } = await orgFixture();
	t.after(cleanup);
	const results = await org.search("webhook", "all", 10);
	assert.deepEqual(
		results.map((r) => [r.file, r.heading, r.state]),
		[
			["projects/portal/portal.org", "Fix duplicate webhook delivery", "WORK"],
			["projects/portal/portal.org", "Review the selector change", "LOOK"],
			["projects/portal/portal.org", "Fix duplicate webhook delivery", "TODO"],
		],
	);
	assert.deepEqual(await org.search("no such words", "all", 10), []);
	const active = await org.tasks(["WORK", "LOOK"], "projects", 10);
	assert.deepEqual(active.map((t) => t.state), ["WORK", "LOOK"]);
});

test("task search lifts each hit to its task, once, with open tasks and title matches first, and skips archives", async (t) => {
	const { org, root, cleanup } = await orgFixture();
	t.after(cleanup);
	await mkdir(join(root, "areas"), { recursive: true });
	await writeFile(join(root, "areas/home.org"), "* DONE Fix the webhook relay\nCLOSED: [2026-12-01 Tue 10:00]\n* Webhook notes\nplain\n");
	const open = ["TODO", "AUTO", "WORK", "LOOK", "HOLD"];
	const { results, more } = await org.findTasks("webhook", open, 10);
	assert.deepEqual(results.map((r) => [r.file, r.state ?? "", r.title, r.match]), [
		["projects/portal/portal.org", "WORK", "Fix duplicate webhook delivery", ""],
		["projects/portal/portal.org", "TODO", "Fix duplicate webhook delivery", ""],
		["projects/portal/portal.org", "LOOK", "Review the selector change", "Webhook docs need a look."],
		["areas/home.org", "DONE", "Fix the webhook relay", ""],
		["areas/home.org", "", "Webhook notes", ""],
	]);
	assert.equal(more, false);
	const body = await org.findTasks("retries", open, 10);
	assert.deepEqual(body.results.map((r) => [r.title, r.line, r.outline, r.match]), [["Fix duplicate webhook delivery", 4, "", "Prevent retries from applying the same delivery twice."]], "a hit under a task's Scope is that task's");
	const cut = await org.findTasks("webhook", open, 2);
	assert.deepEqual([cut.results.length, cut.more], [2, true]);
	assert.deepEqual(await org.findTasks("  ", open, 10), { results: [], more: false });
	const long = `${"word ".repeat(60)}the transport keys land here`;
	assert.match(around(long, "transport keys"), /^…word .*the transport keys land here$/, "a match deep in a long line is in view");
	assert.equal(around("short transport keys", "transport keys"), "short transport keys");
});

test("a find whose matches overflow ripgrep's output keeps the ones read before the cut", async (t) => {
	const { root, cleanup } = await orgFixture();
	t.after(cleanup);
	const file = join(root, "projects/portal/portal.org");
	const match = (line: number, text: string) => JSON.stringify({ type: "match", data: { path: { text: file }, line_number: line, lines: { text } } });
	const lines = (await readFile(file, "utf8")).split("\n");
	const at = lines.findIndex((l) => /webhook/i.test(l)) + 1;
	const stdout = `${match(at, lines[at - 1]!)}\n${match(at, lines[at - 1]!).slice(0, 40)}`;
	const overflowing = new Org(root, async () => { throw Object.assign(new Error("rg --json --ignore-case --max-count: stdout maxBuffer length exceeded"), { truncated: true, stdout }); });
	const { results } = await overflowing.findTasks("webhook", ["TODO", "WORK"], 10);
	assert.equal(results.length, 1, "the whole match is found; the line cut short is skipped");
	const failing = new Org(root, async () => { throw Object.assign(new Error("rg: broken"), { exitCode: 2, stdout: "" }); });
	await assert.rejects(failing.findTasks("webhook", ["TODO"], 10), /rg: broken/);
});

test("project discovery uses preambles, repository links, and task headings, archived ones too, best match first", async (t) => {
	const { org, root, cleanup } = await orgFixture();
	t.after(cleanup);
	const file = "projects/portal/portal.org";
	await writeFile(join(root, file), PROJECT.replace("#+CATEGORY: portal", "#+CATEGORY: portal\n\nRepositories:\n- secondary: [[https://github.com/elsewhere/secondary][GitHub]]"));
	await mkdir(join(root, "projects/portal/2026-10-26-notes"));
	await writeFile(join(root, "projects/portal/2026-10-26-notes/notes.org"), "#+TITLE: Not a project");
	// An owner file, a retired project, and hidden or conflict folders are not projects.
	await writeFile(join(root, "projects/canalta.org"), "#+TITLE: Canalta");
	await writeFile(join(root, "projects/archive/archive.org"), "#+TITLE: Old project");
	for (const dir of [".hidden", "stale.sync-conflict-20261025-ABC"]) {
		await mkdir(join(root, "projects", dir));
		await writeFile(join(root, "projects", dir, `${dir}.org`), "#+TITLE: Not a project");
	}
	const all = await org.projects();
	assert.equal(all.total, 1);
	assert.equal(all.projects[0]!.file, file);
	assert.match(all.projects[0]!.preamble, /secondary/);
	assert.doesNotMatch(all.projects[0]!.preamble, /Fix duplicate/);
	assert.deepEqual(await org.projects("ELSEWHERE/secondary"), all);
	assert.deepEqual((await org.projects("webhook")).projects.map((p) => p.headings), [["Fix duplicate webhook delivery"]], "a topic finds the project by its headings");
	assert.deepEqual(await org.projects("retries"), { projects: [], total: 0 }, "task text is searched with org_search instead");
	assert.deepEqual(await org.projects("", 0), { projects: [], total: 1 });
	await mkdir(join(root, "projects/hooks"));
	await writeFile(join(root, "projects/hooks/hooks.org"), "#+TITLE: Hooks\n\n* TODO Tidy\n");
	await writeFile(join(root, "projects/hooks/archive.org"), "* DONE Retry webhook delivery\n* DONE Webhook signatures\n");
	assert.deepEqual(
		(await org.projects("webhook")).projects.map((p) => [p.file, p.headings]),
		[
			["projects/hooks/hooks.org", ["Retry webhook delivery (archived)", "Webhook signatures (archived)"]],
			[file, ["Fix duplicate webhook delivery"]],
		],
		"more history ranks first",
	);
	assert.equal((await org.projects("hooks webhook")).projects[0]!.file, "projects/hooks/hooks.org", "a name match outranks headings");
	assert.deepEqual(await new Org(join(root, "absent")).projects(), { projects: [], total: 0 }, "no projects/ folder is no projects");
});

test("org read returns the subtree and its Herdr sessions without touching the file", async (t) => {
	const { org, root, cleanup } = await orgFixture();
	t.after(cleanup);
	const file = "projects/portal/portal.org";
	const before = await readFile(join(root, file), "utf8");
	const task = await org.read(file, "id:1111-aaaa");
	assert.equal(task.line, 4);
	assert.match(task.text, /^\* WORK Fix duplicate webhook delivery :kit:\n/);
	assert.doesNotMatch(task.text, /Review the selector/);
	assert.deepEqual(task.herdrSessions, [
		{ link: "herdr:kit/pi:01a1176c-3aa6-7717-a4c6-eaa0aa0a0833@w9:p1", host: "kit", agent: "pi", session: "01a1176c-3aa6-7717-a4c6-eaa0aa0a0833", pane: "w9:p1" },
	]);
	await assert.rejects(org.read(file, "Fix duplicate webhook delivery"), /matches 2 headings/);
	assert.equal((await org.read(file, "review the selector change")).line, 14);
	assert.deepEqual(await org.sessionTasks("01a1176c-3aa6-7717-a4c6-eaa0aa0a0833"), [
		{ file, line: 12, task: "Fix duplicate webhook delivery", state: "WORK" },
	]);
	assert.equal(await readFile(join(root, file), "utf8"), before);
});

test("org revisions cover full Unicode subtrees even when displayed text is truncated", async (t) => {
	const { org, root, cleanup } = await orgFixture();
	t.after(cleanup);
	const file = "projects/portal/portal.org";
	const text = `* AUTO Café 🌲\n:PROPERTIES:\n:ID: large-task\n:END:\n${"scope ".repeat(6000)}\n** Dialog\n- Jon: Keep waiting.\n`;
	await writeFile(join(root, file), text);
	const first = await org.read(file, "id:large-task");
	assert.match(first.revision, /^[0-9a-f]{64}$/);
	assert.match(first.text, /\[truncated; \d+ lines\]$/);
	assert.equal((await org.read(file, "id:large-task")).revision, first.revision);
	await writeFile(join(root, file), text.replace("Keep waiting.", "Lift this specific gate."));
	const second = await org.read(file, "id:large-task");
	assert.equal(second.text, first.text, "the changed Dialog is beyond the displayed slice");
	assert.notEqual(second.revision, first.revision, "the revision still detects its change");
});

test("org paths cannot leave the Org root", async (t) => {
	const { org, cleanup } = await orgFixture();
	t.after(cleanup);
	await assert.rejects(org.read("../secret.org", 1), /not an Org file under/);
	await assert.rejects(org.read("/etc/passwd", 1), /not an Org file under/);
});

const config = { host: "kit", hosts: { cog: {}, lux: {} }, allowPrompt: false };

/** An hc failure as the CLI reports it: nonzero exit with a JSON error on stderr. */
const hcError = (kind: string, message: string) =>
	Object.assign(new Error(`hc: ${message}`), { stderr: JSON.stringify({ error: { kind, message } }) });

test("herdr runs hc argv without a shell and summarizes agents from their labels", async () => {
	const calls: string[][] = [];
	const herdr = new Herdr(config, async (argv) => {
		calls.push([...argv]);
		if (argv[1] === "machine") return JSON.stringify({ machines: [{ name: "lux", state: "connected" }, { name: "cog", state: "needs_login" }] });
		if (argv.includes("ls")) return JSON.stringify({
			terminals: [
				{ address: "t2", agent: "pi", state: "live", status: "blocked", cwd: "/src/june", where: "june / 2" },
				{ address: "t3", agent: "zsh", state: "live", cwd: "/home" },
				{ address: "t4", agent: "claude-code", state: "live", cwd: "/src/x" },
				// June's own terminal client reports itself; she does not list herself.
				{ address: "t5", agent: "june", state: "live", status: "done", cwd: "/home" },
				{ address: "lux/t1", agent: "pi", state: "live", status: "idle", cwd: "/srv" },
			],
		});
		const address = argv[argv.indexOf("get") + 1];
		return JSON.stringify(address === "t2"
			? { address: "t2", state: "live", status: { state: "blocked" }, status_ms: 1796083661589, title: "π - june", foreground: { cwd: "/src/june/sub" },
				labels: { "org.agent": "pi", "org.session": "01a1176c-3aa6-7717-a4c6-eaa0aa0a0833", "org.task": "task-1" } }
			: { address, state: "live", status: null, labels: {} });
	});
	assert.deepEqual(await herdr.agents("kit"), [
		{
			host: "kit", terminal: "t2", agent: "pi", status: "blocked", where: "june / 2", cwd: "/src/june/sub",
			session: "01a1176c-3aa6-7717-a4c6-eaa0aa0a0833",
			herdrLink: "herdr:kit/pi:01a1176c-3aa6-7717-a4c6-eaa0aa0a0833@t2",
			task: "task-1", title: "π - june", changedAt: 1796083661589,
		},
		// A live agent that reports no status is unknown, never idle.
		{ host: "kit", terminal: "t4", agent: "claude", status: "unknown", cwd: "/src/x" },
	]);
	assert.deepEqual(calls[0], ["hc", "ls", "--json"]);
	// An added, connected machine is read natively through this core's hc, by its HOST/t address.
	calls.length = 0;
	const lux = await herdr.agents("lux");
	assert.deepEqual(lux.map((a) => [a.host, a.terminal, a.status]), [["lux", "t1", "idle"]]);
	assert.ok(calls.every((argv) => argv[0] === "hc"));
	assert.ok(calls.some((argv) => argv.join(" ") === "hc get lux/t1 --json"));
	// A machine this core cannot reach goes over SSH, with its own hc.
	calls.length = 0;
	await herdr.agents("cog");
	assert.deepEqual(calls.find((argv) => argv[0] === "ssh")!.slice(0, 8), ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "cog", "hc", "ls"]);
});

test("herdr finds a session's terminal by label and refuses ambiguity", async () => {
	let rows = [{ address: "t5", state: "live" }];
	const herdr = new Herdr(config, async (argv) => {
		if (argv.includes("ls")) {
			assert.deepEqual(argv, ["hc", "ls", "--json", "--label", "org.session=01a1176c-3aa6-7717-a4c6-eaa0aa0a0833"]);
			return JSON.stringify({ terminals: rows });
		}
		return JSON.stringify({ address: argv[2], state: "live", status: { state: "working" }, labels: {} });
	});
	assert.equal((await herdr.session("kit", "01a1176c-3aa6-7717-a4c6-eaa0aa0a0833"))?.address, "t5");
	rows = [];
	assert.equal(await herdr.session("kit", "01a1176c-3aa6-7717-a4c6-eaa0aa0a0833"), undefined);
	rows = [{ address: "t5", state: "live" }, { address: "t6", state: "live" }];
	await assert.rejects(herdr.session("kit", "01a1176c-3aa6-7717-a4c6-eaa0aa0a0833"), /runs in 2 terminals/);
});

test("herdr status is unknown without a report and undefined once the terminal is gone", async () => {
	let record: unknown = { address: "t1", state: "live", status: null };
	const herdr = new Herdr(config, async () => {
		if (record === undefined) throw hcError("not_found", "no terminal t1");
		return JSON.stringify(record);
	});
	assert.equal(await herdr.status("kit", "t1"), "unknown");
	record = { address: "t1", state: "live", status: { state: "done" } };
	assert.equal(await herdr.status("kit", "t1"), "done");
	record = { address: "t1", state: "finished", status: null };
	assert.equal(await herdr.status("kit", "t1"), undefined);
	record = undefined;
	assert.equal(await herdr.status("kit", "t1"), undefined);
});

test("herdr submits a follow-up as one local argument and propagates blocked errors without retrying", async () => {
	const calls: string[][] = [];
	let blocked = false;
	let app = "pi";
	const herdr = new Herdr(config, async (argv) => {
		calls.push([...argv]);
		if (argv[1] === "get") return JSON.stringify({ address: argv[2], state: "live", status: { state: "idle", app }, labels: {} });
		if (argv[1] === "ls") return JSON.stringify({ terminals: [{ address: "t2", state: "live", agent: "pi", status: "idle" }] });
		if (blocked) throw hcError("blocked", "t2 is blocked (permission)");
		return JSON.stringify({ started: true, status: "working", turn: 3 });
	});
	const text = "--leave deployment out\nKeep the user's helper; $(touch /tmp/nope)";
	assert.deepEqual(await herdr.prompt("t2", text), { started: true, status: "working", turn: 3 });
	assert.deepEqual(calls, [["hc", "get", "t2", "--json"], ["hc", "ls", "--json"], ["hc", "send", "t2", text, "--json"]]);
	blocked = true;
	await assert.rejects(herdr.prompt("t2", "continue"), /blocked.*permission/);
	assert.equal(calls.filter((argv) => argv[1] === "send").length, 2, "one attempt, no fallback to terminal keys");
	calls.length = 0;
	await assert.rejects(herdr.prompt("-bad-target", text), /Invalid hc terminal/);
	assert.equal(calls.length, 0, "invalid targets never reach hc");
	// June's own terminal client reports app june; she never types into it.
	app = "june";
	await assert.rejects(herdr.prompt("t2", "continue"), /June's own terminal client/);
	assert.ok(!calls.some((argv) => argv[1] === "send"));
});

test("the follow-up tool is optional, returns submission only, and lets June read the worker's response", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const cfg = testConfig(tmp.dir, { herdr: { ...config, allowPrompt: true } });
	const calls: string[][] = [];
	const herdr = new Herdr(cfg.herdr, async (argv) => {
		calls.push([...argv]);
		if (argv[1] === "get") return JSON.stringify({ address: "t2", state: "live", status: { state: "idle", app: "pi" }, labels: {} });
		if (argv[1] === "ls") return JSON.stringify({ terminals: [{ address: "t2", state: "live", agent: "pi", status: "idle" }] });
		return argv.includes("send") ? JSON.stringify({ started: true }) : "I'll leave deployment out.";
	});
	const extension = createHerdrExtension(cfg, herdr);
	assert.equal(createHerdrExtension({ ...cfg, herdr: config }, herdr).tools!.some((tool) => tool.name === "herdr_prompt_agent"), false);
	const faux = fauxProvider();
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("herdr_prompt_agent", { target: "t2", text: "Leave deployment out." })], { stopReason: "toolUse" }),
		(ctx) => {
			assert.match(JSON.stringify(ctx.messages.at(-1)), /started/);
			return fauxAssistantMessage([fauxToolCall("herdr_read_agent", { target: "t2" })], { stopReason: "toolUse" });
		},
		(ctx) => {
			assert.match(JSON.stringify(ctx.messages.at(-1)), /leave deployment out/);
			return fauxAssistantMessage("The worker agreed to leave deployment out.");
		},
	]);
	const daemon = await openTestDaemon({ ...tmp, faux, config: cfg, extensions: [extension] });
	t.after(() => daemon.close());
	assert.equal((await ask(tmp.paths.socket, "Tell the worker to leave deployment out.")).text, "The worker agreed to leave deployment out.");
	assert.equal(calls.filter((argv) => argv.includes("send")).length, 1);
	assert.equal(calls.filter((argv) => argv.includes("read")).length, 1);
});

test("herdr_prompt_agent reaches remote machines on hc's network when host is given", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const cfg = testConfig(tmp.dir, { herdr: { host: "bot", hosts: { kit: {} }, allowPrompt: true } });
	const calls: string[][] = [];
	const herdr = new Herdr(cfg.herdr, async (argv) => {
		calls.push([...argv]);
		if (argv[1] === "machine") return JSON.stringify({ machines: [{ name: "kit", state: "connected" }] });
		if (argv[1] === "get") return JSON.stringify({ address: argv[2], state: "live", status: { state: "idle", app: "claude" }, labels: {} });
		if (argv[1] === "ls") return JSON.stringify({ terminals: [{ address: "kit/t7", state: "live", agent: "claude-code", status: "idle" }] });
		return JSON.stringify({ started: true });
	});
	const extension = createHerdrExtension(cfg, herdr);
	const faux = fauxProvider();
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("herdr_prompt_agent", { host: "kit", target: "t7", text: "Go ahead." })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Sent to kit/t7."),
	]);
	const daemon = await openTestDaemon({ ...tmp, faux, config: cfg, extensions: [extension] });
	t.after(() => daemon.close());
	assert.equal((await ask(tmp.paths.socket, "Tell kit t7 to go ahead.")).text, "Sent to kit/t7.");
	assert.deepEqual(
		calls.filter((argv) => argv[1] === "get" || argv[1] === "send"),
		[["hc", "get", "kit/t7", "--json"], ["hc", "send", "kit/t7", "Go ahead.", "--json"]],
	);
});

test("reading an agent says how its terminal stands, and where a finished one's work went", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const cfg = testConfig(tmp.dir, { herdr: { host: "bot", hosts: { kit: {} }, allowPrompt: false } });
	const task = "b619a150-9930-43bc-9183-bec823ec2445";
	const session = "01a28f6c-d7d1-7ec2-8759-2d5b2720b1d4";
	const labels = { "org.task": task, "org.session": session };
	const terminals: Record<string, unknown> = {
		"kit/t62": { address: "kit/t62", state: "finished", status: null, labels },
		"kit/t66": { address: "kit/t66", state: "live", status: { state: "working" }, labels },
		"kit/t70": { address: "kit/t70", state: "finished", status: null, labels: {} },
	};
	const herdr = new Herdr(cfg.herdr, async (argv) => {
		if (argv[1] === "machine") return JSON.stringify({ machines: [{ name: "kit", state: "connected" }] });
		if (argv[1] === "read") return "You've hit your usage limit.";
		if (argv[1] === "ls") return JSON.stringify({ terminals: argv.some((arg) => arg === `org.task=${task}` || arg === `org.session=${session}`) ? [{ address: "kit/t66", state: "live" }] : [] });
		if (argv[2] === "kit/t71") throw new Error("hc went away");
		return JSON.stringify(terminals[argv[2]!]);
	});
	const faux = fauxProvider();
	const read = (target: string) => fauxAssistantMessage([fauxToolCall("herdr_read_agent", { host: "kit", target })], { stopReason: "toolUse" });
	const seen: string[] = [];
	const then = (next: ReturnType<typeof read>) => (ctx: { messages: unknown[] }) => { seen.push(JSON.stringify(ctx.messages.at(-1))); return next; };
	faux.setResponses([read("t62"), then(read("t66")), then(read("t70")), then(read("t71")), then(fauxAssistantMessage("Read."))]);
	const daemon = await openTestDaemon({ ...tmp, faux, config: cfg, extensions: [createHerdrExtension(cfg, herdr)] });
	t.after(() => daemon.close());
	await ask(tmp.paths.socket, "How is Biggs?");
	assert.match(seen[0]!, /t62 on kit has finished, so this is an old screen.*now in t66 \(working\); read that instead.*usage limit/);
	assert.match(seen[1]!, /t66 on kit is live; status now: working.*usage limit/);
	assert.match(seen[2]!, /t70 on kit has finished.*No live terminal was found/);
	assert.match(seen[3]!, /usage limit/, "a failed lookup does not lose the screen");
	assert.doesNotMatch(seen[3]!, /t71 on kit/);
});

test("an hc prompt interrupted after submission is not sent again on restart", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const cfg = testConfig(tmp.dir, { herdr: { ...config, allowPrompt: true } });
	let submissions = 0;
	const extension = () => createHerdrExtension(cfg, new Herdr(cfg.herdr, async (argv) => {
		if (argv[1] === "get") return JSON.stringify({ address: "t2", state: "live", status: { state: "idle", app: "pi" }, labels: {} });
		if (argv[1] === "ls") return JSON.stringify({ terminals: [{ address: "t2", state: "live", agent: "pi", status: "idle" }] });
		submissions++;
		await new Promise((resolve) => setTimeout(resolve, 100));
		throw new Error("hc connection lost after submission");
	}));
	const faux = fauxProvider();
	faux.setResponses([fauxAssistantMessage([fauxToolCall("herdr_prompt_agent", { target: "t2", text: "Leave deployment out." })], { stopReason: "toolUse" })]);
	let daemon = await openTestDaemon({ ...tmp, faux, config: cfg, extensions: [extension()] });
	t.after(() => daemon.close());
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	await client.request({ op: "submit", requestId: "proxy", text: "Tell the worker to leave deployment out.", source: "kitty" });
	await until(() => submissions === 1);
	await daemon.close();
	client.close();
	const next = fauxProvider();
	next.setResponses([(ctx) => {
		assert.match(JSON.stringify(ctx.messages.at(-1)), /interrupted/i);
		return fauxAssistantMessage("Delivery is uncertain; I'll inspect the worker before retrying.");
	}]);
	daemon = await openTestDaemon({ ...tmp, faux: next, config: cfg, extensions: [extension()] });
	assert.match((await ask(tmp.paths.socket, "Tell the worker to leave deployment out.", "proxy", "kitty")).text!, /inspect the worker/);
	assert.equal(submissions, 1);
});

test("herdr rejects bad targets, unknown hosts, and reports hc errors", async () => {
	const herdr = new Herdr(config, async (argv) => {
		if (argv[1] === "machine") return JSON.stringify({ machines: [] });
		throw hcError("unavailable", "no core is running");
	});
	await assert.rejects(herdr.agents("kit"), /hc on kit: unavailable: no core is running/);
	await assert.rejects(herdr.read("kit", "t1; rm -rf ~", 10), /Invalid hc terminal/);
	await assert.rejects(herdr.agents("nowhere"), /Unknown host/);
});
