import assert from "node:assert/strict";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { HARNESSES as HARNESS_TABLE, HARNESS_NAMES, LAUNCHABLE_HARNESSES } from "../shared/harnesses.mjs";
import { HARNESSES as ACCOUNT_HARNESSES, rank } from "../src/accounts.ts";
import { accountBatteries, agyLaunchModel, assignClankers, batteryOf, choose, computeStanding, DEFAULT_TASKS, editClanker, familyOf, findCard, ownersOf, formatCard, harnessBatteries, impliedHost, launchArgs, launchInstructions, MEMORY_CHARS, memoryFor, NOTES_CHARS, parseAgySettings, parseCards, pickAgent, projectOf, readClankers, taskOwnerHost } from "../src/clankers.ts";
import { LAUNCHABLE } from "../src/tools/dispatch.ts";
import { activeRunsByTask, leaderboard, listRuns, recordRunEnd, recordRunStart, statsByAgent } from "../src/runs.ts";
import { tempDir } from "./helpers.ts";

const ROSTER = `#+TITLE: Roster

* Bolt
:PROPERTIES:
:HOST: kit
:HARNESS: claude
:MODEL: claude-opus-5-5
:EFFORT: high
:END:
Careful and thorough.

** Habits
Reads before editing.

* Rivet Jr :fast:
:PROPERTIES:
:HOST: kit
:HARNESS: codex
:EFFORT: max
:END:
Quick fixes.

* Broken
:PROPERTIES:
:HARNESS: gemini
:EFFORT: huge
:END:
`;

test("cards take their properties, keep child headings as instructions, and report what is missing", () => {
	const [bolt, rivet, broken] = parseCards(ROSTER);
	assert.deepEqual(bolt, {
		name: "Bolt",
		slug: "bolt",
		host: "kit",
		harness: "claude",
		model: "claude-opus-5-5",
		effort: "high",
		instructions: "Careful and thorough.\n\n** Habits\nReads before editing.",
		problems: [],
	});
	assert.deepEqual([rivet!.name, rivet!.slug, rivet!.harness, rivet!.model, rivet!.problems], ["Rivet Jr", "rivet-jr", "codex", undefined, []]);
	assert.deepEqual(broken!.problems, [":HARNESS: gemini is not one of claude, codex, pi, opencode, agy", "no :HOST:", ":EFFORT: huge is not one of low, medium, high, xhigh, max"]);
	assert.equal(parseCards(ROSTER.replace("gemini", "constructor"))[2]!.harness, undefined);
	assert.equal(findCard(parseCards(ROSTER), "RIVET JR")?.slug, "rivet-jr");
});

test("each harness starts with the card's model, effort and instructions in its own flags", () => {
	const card = (harness: string, extra = {}) => ({ name: "Bolt", slug: "bolt", host: "kit", harness: harness as any, model: "m-1", effort: "max", instructions: "Be careful.", problems: [], ...extra });
	assert.deepEqual(launchArgs(card("claude"), "go"), ["--model", "m-1", "--effort", "max", "--append-system-prompt", "Be careful.", "--name", "Bolt", "go"]);
	assert.deepEqual(launchArgs(card("codex")), ["--model", "m-1", "-c", 'model_reasoning_effort="xhigh"', "-c", 'developer_instructions="Be careful."']);
	assert.deepEqual(launchArgs(card("pi", { model: "gpt-6.2-sol" })), ["--model", "openai-codex/gpt-6.2-sol", "--thinking", "max", "--append-system-prompt", "Be careful.", "--name", "Bolt"]);
	assert.deepEqual(launchArgs(card("pi", { model: "cliproxyapi/gpt-6.2-sol", effort: undefined, instructions: "" })), ["--model", "cliproxyapi/gpt-6.2-sol", "--name", "Bolt"]);
	assert.deepEqual(launchArgs(card("opencode", { model: "gpt-6.2-sol" }), "go"), ["--model", "openai/gpt-6.2-sol", "--prompt", "Be careful.\n\ngo"]);
	assert.deepEqual(launchArgs(card("agy"), "go"), ["--model", "m-1", "--effort", "max", "--prompt-interactive", "Be careful.\n\ngo"]);
	assert.deepEqual(launchArgs(card("agy")), ["--model", "m-1", "--effort", "max"]);
});

test("the first available candidate wins unless a later one would otherwise lose quota at a reset within hours", () => {
	const bolt = { name: "bolt", available: true, reason: "idle", weekly: 60, hours: 90, rate: 0.67 };
	const gyro = { name: "gyro", available: true, reason: "idle", weekly: 40, hours: 3, rate: 13.3 };
	const rivet = { name: "rivet", available: true, reason: "idle", weekly: 20, hours: 5, rate: 4 };
	assert.deepEqual(choose([bolt, rivet]), { chosen: "rivet", why: "rivet goes ahead of bolt: 20% would be lost at its reset in 5h" });
	assert.equal(choose([bolt, rivet, gyro]).chosen, "gyro", "the fastest-expiring later candidate goes");
	assert.equal(choose([{ ...bolt, hours: 2 }, gyro]).chosen, "bolt", "the first keeps its turn when it is expiring too");
	assert.equal(choose([bolt, { ...gyro, weekly: 3 }]).chosen, "bolt", "a few percent is not worth jumping the order");
	assert.equal(choose([bolt, { ...gyro, hours: 8 }]).chosen, "bolt", "eight hours away is not yet expiring");
	assert.equal(choose([{ ...bolt, available: false, reason: "busy (working)" }, { name: "sprocket", available: true, reason: "idle" }]).chosen, "sprocket");
	assert.deepEqual(choose([{ name: "x", available: false, reason: "busy (working)" }]), { why: "x: busy (working)" });
	const card = { name: "Gyro", slug: "gyro", harness: "agy" as const, model: "gemini-4-neon", instructions: "", problems: [] };
	assert.match("Gemini Models", familyOf(card)!);
	assert.equal(familyOf({ ...card, harness: "claude" }), undefined);
});

test("clankers are folders: the folder is the slug, CARD.org the card, and a bad folder says what is wrong", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const card = (slug: string, text: string) => mkdir(join(tmp.dir, "clankers", slug), { recursive: true }).then(() => writeFile(join(tmp.dir, "clankers", slug, "CARD.org"), text));
	assert.deepEqual(readClankers(tmp.dir), [], "no clankers folder, no clankers");
	await card("pax", "#+TITLE: Pax\n\n* Pax\n:PROPERTIES:\n:HOST: kit\n:HARNESS: claude\n:EFFORT: high\n:END:\nWrites code.\n");
	await card("odd", "* Someone Else\n:PROPERTIES:\n:HOST: kit\n:HARNESS: pi\n:END:\n");
	await mkdir(join(tmp.dir, "clankers", "empty"));
	await mkdir(join(tmp.dir, "clankers", ".destroyed", "old-2026-01-01"), { recursive: true });
	const [empty, odd, pax] = readClankers(tmp.dir);
	assert.deepEqual([pax!.name, pax!.slug, pax!.host, pax!.harness, pax!.effort, pax!.instructions, pax!.dir, pax!.problems], ["Pax", "pax", "kit", "claude", "high", "Writes code.", join(tmp.dir, "clankers", "pax"), []]);
	assert.deepEqual([odd!.slug, odd!.problems], ["odd", ["its heading names Someone Else, but its folder is odd"]]);
	assert.deepEqual([empty!.slug, empty!.problems], ["empty", ["CARD.org has no heading"]]);
	assert.equal(readClankers(tmp.dir).length, 3, "dot folders are not clankers");
});

test("a clanker's memory follows its directives at launch, newest lessons kept when it grows long", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const dir = join(tmp.dir, "clankers", "pax");
	await mkdir(dir, { recursive: true });
	const card = { name: "Pax", slug: "pax", host: "kit", harness: "claude" as const, instructions: "Writes code.", dir, problems: [] };
	assert.equal(launchInstructions({ ...card, dir: undefined }), "Writes code.", "a card without a folder has only its directives");
	assert.match(launchInstructions(card), /^Writes code\.\n\nYour memory is .*clankers\/pax\/MEMORY\.org\. It holds nothing yet\.\n\nBefore you finish, keep each lesson/);
	assert.match(launchInstructions(card), /Other sessions of you may be working other tasks at the same time/, "a card that may multitask is told so");
	await writeFile(join(dir, "MEMORY.org"), "#+TITLE: Pax's memory\n\n- Run the typecheck before tests.\n");
	const text = launchInstructions(card);
	assert.match(text, /holds what you learned in earlier sessions:\n\n#\+TITLE: Pax's memory\n\n- Run the typecheck before tests\.\n\nBefore you finish/);
	assert.equal(launchArgs(card, "go")[launchArgs(card, "go").indexOf("--append-system-prompt") + 1], text, "the harness gets directives and memory");
	await writeFile(join(dir, "MEMORY.org"), `- first lesson\n${"- filler lesson\n".repeat(MEMORY_CHARS / 10)}- newest lesson\n`);
	const long = launchInstructions(card);
	assert.ok(long.includes("- newest lesson") && !long.includes("- first lesson") && long.includes("[older lessons left out"), "the oldest end is left out");
	assert.match(long, /over its 8000-character limit[^\n]*Before you finish, read the whole file and bring it under the limit/, "and the clanker is told to trim it");
	assert.ok(!text.includes("over its"), "a memory within the limit gets no such request");
});

test("a task in a project folder gives the clanker that project's notes and its own lessons for it, and where to keep new ones", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const dir = join(tmp.dir, "clankers", "nit");
	const project = join(tmp.dir, "projects", "portal");
	await mkdir(dir, { recursive: true });
	await mkdir(project, { recursive: true });
	await writeFile(join(project, "portal.org"), "#+TITLE: Portal\n");
	await writeFile(join(tmp.dir, "projects", "northwind.org"), "#+TITLE: Northwind\n");
	await writeFile(join(tmp.dir, "projects", "projects.org"), "#+TITLE: Stray\n");
	const card = { name: "Nit", slug: "nit", host: "kit", harness: "codex" as const, instructions: "Checks work.", dir, problems: [] };
	await writeFile(join(dir, "MEMORY.org"), "#+TITLE: Nit's memory\n\n- Run long checks in the background.\n\n* General\n- Read the diff before testing.\n\n* portal\n- Portal's staging needs the VPN.\n\n* other\n- Other's cache is slow.\n");
	assert.deepEqual(projectOf(join(project, "checkout.org")), { dir: project, slug: "portal", notes: join(project, "notes.org") }, "a feature file belongs to its folder's project");
	assert.equal(projectOf(join(tmp.dir, "projects", "northwind.org")), undefined, "an owner file belongs to no project, even beside a stray same-named file");
	const memory = memoryFor(await readFile(join(dir, "MEMORY.org"), "utf8"), "portal");
	assert.ok(memory.includes("background") && memory.includes("Read the diff") && memory.includes("staging needs the VPN") && !memory.includes("Other's cache"), memory);
	assert.ok(!memoryFor(await readFile(join(dir, "MEMORY.org"), "utf8")).includes("VPN"), "a project heading stays out of other launches");

	const missing = launchInstructions(card, join(project, "portal.org"));
	assert.match(missing, new RegExp(`Its notes, ${join(project, "notes.org")}, do not exist yet\\.`));
	assert.match(missing, /goes in its notes under a fitting heading; if the file is missing, create it with a #\+TITLE line/);
	assert.match(missing, /under a heading "\* portal" when it only holds for this project/);
	assert.match(missing, /"Lesson:"/);
	await writeFile(join(project, "notes.org"), `#+TITLE: Portal notes\n\n* Hosting\n- Purge the CDN after asset changes.\n${"- filler note\n".repeat(NOTES_CHARS / 10)}\n* Testing\n- last note\n`);
	const text = launchInstructions(card, join(project, "portal.org"));
	assert.ok(text.includes("Purge the CDN") && !text.includes("- last note"), "notes keep their start");
	assert.match(text, /\[the notes continue in the file, under Testing; read the parts that bear on this task\]/, "and name the headings left out");
	assert.ok(text.indexOf("Portal's staging") < text.indexOf("Purge the CDN"), "memory comes before the project's notes");
	const outside = launchInstructions(card, join(tmp.dir, "projects", "northwind.org"));
	assert.ok(!outside.includes("notes") && !outside.includes("VPN") && outside.includes('"Lesson:"'), "a task outside a project gets only the clanker's memory");
});

test("clanker edits create, update, rename and destroy folders, keeping memory and archiving instead of deleting", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const root = join(tmp.dir, "clankers");
	assert.deepEqual(editClanker(tmp.dir, { action: "save", name: "cid", host: "cog", harness: "claude", model: "claude-opus-5-5", effort: "high", instructions: "Writes code.\n\n** Notes\nKeep it short." }), { slug: "cid" });
	assert.equal(await readFile(join(root, "cid", "CARD.org"), "utf8"), "* cid\n:PROPERTIES:\n:HOST: cog\n:HARNESS: claude\n:MODEL: claude-opus-5-5\n:EFFORT: high\n:END:\nWrites code.\n\n** Notes\nKeep it short.\n");
	assert.match(await readFile(join(root, "cid", "MEMORY.org"), "utf8"), /^#\+TITLE: cid's memory\n/);
	await writeFile(join(root, "cid", "MEMORY.org"), "- a lesson\n");
	await writeFile(join(root, "cid", "CARD.org"), "#+TITLE: Cid\n\n" + (await readFile(join(root, "cid", "CARD.org"), "utf8")));

	assert.deepEqual(editClanker(tmp.dir, { action: "save", original: "cid", name: "sid", host: "kit", harness: "pi", instructions: "Updated." }), { slug: "sid" });
	assert.equal(await readFile(join(root, "sid", "CARD.org"), "utf8"), "#+TITLE: Cid\n\n* sid\n:PROPERTIES:\n:HOST: kit\n:HARNESS: pi\n:END:\nUpdated.\n", "text above the heading is kept");
	assert.equal(await readFile(join(root, "sid", "MEMORY.org"), "utf8"), "- a lesson\n", "a rename keeps the clanker's memory");
	assert.deepEqual(readClankers(tmp.dir).map((c) => c.slug), ["sid"]);

	editClanker(tmp.dir, { action: "save", name: "pax", host: "kit", harness: "claude" });
	assert.throws(() => editClanker(tmp.dir, { action: "save", name: "Pax", host: "kit", harness: "claude" }), /already called/);
	assert.throws(() => editClanker(tmp.dir, { action: "save", original: "pax", name: "sid", host: "kit", harness: "claude" }), /already called/);
	assert.throws(() => editClanker(tmp.dir, { action: "save", name: "Bad", host: "kit", harness: "bogus" }), /harness/);
	assert.throws(() => editClanker(tmp.dir, { action: "save", name: "Bad", host: "kit", harness: "claude", instructions: "* Top heading" }), /top-level/);
	assert.throws(() => editClanker(tmp.dir, { action: "save", name: "", host: "kit", harness: "claude" }), /name is required/);

	const day = new Date(2026, 10, 26);
	assert.deepEqual(editClanker(tmp.dir, { action: "delete", slug: "sid" }, day), {});
	editClanker(tmp.dir, { action: "save", name: "sid", host: "kit", harness: "pi" });
	editClanker(tmp.dir, { action: "delete", slug: "sid" }, day);
	assert.deepEqual((await readdir(join(root, ".destroyed"))).sort(), ["sid-2026-11-26", "sid-2026-11-26-2"]);
	assert.equal(await readFile(join(root, ".destroyed", "sid-2026-11-26", "MEMORY.org"), "utf8"), "- a lesson\n", "a destroyed clanker's folder is archived whole");
	assert.deepEqual(readClankers(tmp.dir).map((c) => c.slug), ["pax"]);
	assert.throws(() => editClanker(tmp.dir, { action: "delete", slug: "nope" }), /no clanker/);
	assert.match(formatCard({ name: "Solo", host: "kit", harness: "claude", effort: "high", instructions: "" }), /^\* Solo\n:PROPERTIES:\n:HOST: kit\n:HARNESS: claude\n:EFFORT: high\n:END:$/);
});

test("a card's :OWNS: names its files, edits keep it, and ownersOf finds a file's usable owners", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const [ledger, odd] = parseCards("* Ledger\n:PROPERTIES:\n:HOST: kit\n:HARNESS: claude\n:OWNS: ~/org/finance/ /srv/notes.org\n:END:\n* Odd\n:PROPERTIES:\n:HOST: kit\n:HARNESS: pi\n:OWNS: org/house\n:END:\n");
	assert.deepEqual(ledger!.owns, ["~/org/finance/", "/srv/notes.org"]);
	assert.deepEqual(odd!.problems, [":OWNS: org/house is not an absolute or ~/ path"]);
	const home = process.env.HOME!;
	assert.deepEqual(ownersOf([ledger!, odd!], `${home}/org/finance/finance.org`).map((c) => c.slug), ["ledger"]);
	assert.deepEqual(ownersOf([ledger!], "~/org/finance").map((c) => c.slug), ["ledger"], "the directory itself");
	assert.deepEqual(ownersOf([ledger!], "/srv/notes.org").map((c) => c.slug), ["ledger"], "a file");
	assert.deepEqual(ownersOf([ledger!], `${home}/org/finance-old/x.org`), [], "a sibling with the same prefix is not inside");

	editClanker(tmp.dir, { action: "save", name: "Ledger", host: "kit", harness: "claude", owns: "~/org/finance/", instructions: "Counts." });
	editClanker(tmp.dir, { action: "save", original: "ledger", name: "Ledger", host: "kit", harness: "claude", effort: "high", instructions: "Counts carefully." });
	const card = readClankers(tmp.dir)[0]!;
	assert.deepEqual([card.owns, card.effort], [["~/org/finance/"], "high"], "an editor that leaves owns out keeps it");
	assert.match(await readFile(join(tmp.dir, "clankers", "ledger", "CARD.org"), "utf8"), /^:EFFORT: high\n:OWNS: ~\/org\/finance\/\n:END:$/m);
	editClanker(tmp.dir, { action: "save", original: "ledger", name: "Ledger", host: "kit", harness: "claude", owns: "" });
	assert.equal(readClankers(tmp.dir)[0]!.owns, undefined, "an empty owns clears it");
	assert.throws(() => editClanker(tmp.dir, { action: "save", name: "Bad", host: "kit", harness: "pi", owns: "relative/path" }), /owns relative\/path is not an absolute or ~\/ path/);
});

test("computeStanding combines roster cards, live workers, and account battery", () => {
	const [bolt, rivet] = parseCards(ROSTER);
	const now = Date.UTC(2026, 10, 23, 12);
	const hosts = new Map([
		["kit", [{ host: "kit", terminal: "t3", agent: "claude", status: "working", cwd: "/w", task: "t1", rosterAgent: "bolt" }]],
	]);
	const logins = [
		{ name: "claude1", harness: "claude" as const, provider: "anthropic" as const, number: 1, label: "home", loggedIn: true, problems: [] },
		{ name: "codex1", harness: "codex" as const, provider: "openai" as const, number: 1, label: "home", loggedIn: true, problems: [] },
	];
	const quotas = [
		{ provider: "anthropic" as const, number: 1, fetched: Math.floor(now / 1000), windows: [{ name: "weekly", remaining: 75, resetAt: Math.floor((now + 7_200_000) / 1000) }] },
		{ provider: "openai" as const, number: 1, fetched: Math.floor(now / 1000), windows: [{ name: "weekly", remaining: 40, resetAt: Math.floor((now + 36_000_000) / 1000) }] },
	];
	const cid = { ...bolt!, name: "cid", slug: "cid", host: "cog" };
	hosts.set("cog", []);
	const standing = computeStanding([bolt!, rivet!, cid], hosts, logins, quotas, "kit", () => true, now);
	assert.deepEqual(standing.map((s) => [s.card.slug, s.status, s.terminal, s.battery && "account" in s.battery ? [s.battery.account, s.battery.weekly] : undefined]), [
		["bolt", "busy (working)", "kit/t3", ["claude1", 75]],
		["rivet-jr", "idle", undefined, ["codex1", 40]],
		["cid", "idle", undefined, ["claude1", 75]],
	], "a clanker on another host shows the daemon's reading of the same accounts");
});

test("computeStanding shares Antigravity pools across same-group specialists and isolates Antigravity Claude from native Claude", () => {
	const now = Date.UTC(2026, 10, 23, 12);
	const cards = parseCards(`
* NativeClaude
:PROPERTIES:
:HOST: kit
:HARNESS: claude
:MODEL: claude-opus-5-5
:END:

* Neon
:PROPERTIES:
:HOST: kit
:HARNESS: agy
:MODEL: gemini-4-neon
:END:

* Argon
:PROPERTIES:
:HOST: kit
:HARNESS: agy
:MODEL: argon
:END:

* AgyClaude
:PROPERTIES:
:HOST: kit
:HARNESS: agy
:MODEL: claude-opus-5-5
:END:

* VanishedPool
:PROPERTIES:
:HOST: kit
:HARNESS: agy
:MODEL: mystery-promo
:END:
`);
	const hosts = new Map([["kit", []]]);
	const logins = [
		{ name: "claude1", harness: "claude" as const, provider: "anthropic" as const, number: 1, loggedIn: true, problems: [] },
		{ name: "agy1", harness: "agy" as const, provider: "google" as const, number: 1, loggedIn: true, problems: [] },
	];
	const quotas = [
		{
			provider: "anthropic" as const,
			number: 1,
			fetched: Math.floor(now / 1000),
			windows: [{ name: "Weekly", remaining: 0, seconds: 604800, resetAt: Math.floor((now + 48 * 3600_000) / 1000) }],
		},
		{
			provider: "google" as const,
			number: 1,
			fetched: Math.floor(now / 1000),
			groups: [
				{ name: "Gemini Models", models: ["Gemini 4 Neon", "Gemini 4 Argon"] },
				{ name: "Claude and GPT models", models: ["Claude Opus 5.5", "GPT-OSS 120B"] },
			],
			windows: [
				{ name: "Weekly", remaining: 0, seconds: 604800, resetAt: Math.floor((now + 48 * 3600_000) / 1000), group: "Gemini Models" },
				{ name: "Weekly", remaining: 58, seconds: 604800, resetAt: Math.floor((now + 48 * 3600_000) / 1000), group: "Claude and GPT models" },
			],
		},
	];
	const standing = computeStanding(cards, hosts, logins, quotas, "kit", () => false, now);
	const bySlug = new Map(standing.map((s) => [s.card.slug, s.battery]));
	// Native Claude spent does not affect Antigravity Claude; its known 0% still shows, with why it waits.
	assert.deepEqual(bySlug.get("nativeclaude"), { account: "claude1", weekly: 0, hours: 48, rate: 0, reason: "claude1: weekly at 0%", wait: "weekly at 0%" });
	assert.equal((bySlug.get("agyclaude") as { account: string; weekly: number }).weekly, 58);
	// Neon and Argon share the exhausted Gemini Models pool.
	const spentGemini = { account: "agy1", weekly: 0, hours: 48, rate: 0, reason: "agy1: weekly at 0%", wait: "weekly at 0%" };
	assert.deepEqual(bySlug.get("neon"), spentGemini);
	assert.deepEqual(bySlug.get("argon"), spentGemini);
	// Unknown model fails closed rather than borrowing Antigravity Claude's 58%.
	assert.deepEqual(bySlug.get("vanishedpool"), { reason: "agy1: no quota group for mystery-promo" });
});

test("run history records starts and endings in june.sqlite and ranks agents on the leaderboard", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const db = join(tmp.dir, "june.sqlite");
	assert.deepEqual(leaderboard(db), [], "missing db returns empty leaderboard");
	assert.deepEqual(listRuns(db), []);

	const t0 = Date.UTC(2026, 10, 23, 10, 0);
	recordRunStart(db, { run: "r1", taskId: "id:1", taskTitle: "Fix login", agent: "bolt", harness: "claude", host: "kit", model: "opus", startedAt: t0 });
	recordRunEnd(db, { run: "r1", outcome: "done", endedAt: t0 + 120_000, note: "All green" });
	recordRunStart(db, { run: "r2", taskId: "id:2", taskTitle: "Write docs", agent: "bolt", harness: "claude", host: "kit", startedAt: t0 + 200_000 });
	recordRunEnd(db, { run: "r2", outcome: "handoff", endedAt: t0 + 260_000, switches: 1, note: "out of quota" });
	recordRunStart(db, { run: "r3", taskId: "id:2", taskTitle: "Write docs", agent: "rivet", harness: "codex", host: "kit", startedAt: t0 + 270_000 });
	recordRunEnd(db, { run: "r3", outcome: "look", endedAt: t0 + 390_000 });
	// An end without a prior start still records when taskId and agent are given.
	recordRunEnd(db, { run: "r4", taskId: "id:3", taskTitle: "Legacy finish", agent: "rivet", outcome: "done", startedAt: t0 + 400_000, endedAt: t0 + 460_000 });

	const board = leaderboard(db);
	assert.deepEqual(board.map((b) => [b.rank, b.agent, b.runs, b.completed, b.handoffs, b.avgDurationMs]), [
		[1, "rivet", 2, 2, 0, 90_000],
		[2, "bolt", 2, 1, 1, 90_000],
	]);
	assert.deepEqual(listRuns(db, { agent: "bolt" }).map((r) => [r.id, r.outcome, r.switches]), [["r2", "handoff", 1], ["r1", "done", 0]]);
	const { stats, recent } = statsByAgent(db, 2);
	assert.equal(stats.get("rivet")!.rank, 1);
	assert.equal(recent.get("rivet")!.length, 2);
});

test("shared harness data drives the QML, accounts and dispatch tables", async () => {
	const text = await readFile(new URL("../shared/harnesses.mjs", import.meta.url), "utf8");
	const m = /^export const HARNESSES = (\{[\s\S]*?\n\});/m.exec(text);
	assert.ok(m, "HARNESSES export must remain a strict JSON object literal for the QML bundle");
	const json = JSON.parse(await readFile(new URL("../shared/harnesses.json", import.meta.url), "utf8"));
	assert.deepEqual(JSON.parse(m[1]!), json);
	assert.deepEqual(json, HARNESS_TABLE);
	assert.deepEqual(Object.keys(ACCOUNT_HARNESSES), HARNESS_NAMES);
	assert.deepEqual(LAUNCHABLE, LAUNCHABLE_HARNESSES);
});

test("assignClankers and activeRunsByTask link unlabelled dispatched workers without claiming plain harness runs", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const db = join(tmp.dir, "june.sqlite");
	recordRunStart(db, { run: "r1", taskId: "task-bolt", taskTitle: "Fix auth", agent: "bolt", harness: "claude", host: "kit", startedAt: 1000 });
	recordRunStart(db, { run: "r2", taskId: "task-done", taskTitle: "Old task", agent: "rivet-jr", harness: "codex", host: "kit", startedAt: 2000 });
	recordRunEnd(db, { run: "r2", outcome: "done", endedAt: 3000 });
	const running = activeRunsByTask(db);
	assert.equal(running.get("task-bolt")?.agent, "bolt");
	assert.equal(running.get("task-done"), undefined);

	const cards = parseCards(`${ROSTER}\n* CogBot\n:PROPERTIES:\n:HOST: cog\n:HARNESS: pi\n:END:\n`);
	const workers = [
		{ host: "kit", terminal: "t1", agent: "claude", status: "working", cwd: "/w", task: "task-bolt" },
		{ host: "kit", terminal: "t2", agent: "codex", status: "working", cwd: "/w", task: "task-rivet" },
		{ host: "kit", terminal: "t3", agent: "pi", status: "working", cwd: "/w", task: "task-plain" },
		{ host: "cog", terminal: "t4", agent: "claude", status: "working", cwd: "/w", task: "task-bolt" },
		{ host: "cog", terminal: "t5", agent: "pi", status: "done", cwd: "/w", task: "task-cog", rosterAgent: "cogbot" },
	];
	const enriched = assignClankers(cards, workers, {
		taskAgent: (w) => (w.task === "task-rivet" ? "rivet-jr" : w.task === "task-plain" ? "pi" : undefined),
		runAgent: (id) => running.get(id)?.agent,
	});
	assert.deepEqual(enriched.map((w) => [w.terminal, w.rosterAgent]), [
		["t1", "bolt"],
		["t2", "rivet-jr"],
		["t3", undefined],
		["t4", undefined],
		["t5", "cogbot"],
	]);
	// On a remote host (cog), a finished terminal (status "done") does not keep CogBot WORKING.
	const byHost = new Map([["kit", enriched.filter((w) => w.host === "kit")], ["cog", enriched.filter((w) => w.host === "cog")]]);
	const standing = computeStanding(cards, byHost, [], [], "kit", (id, host, status) => (host === "kit" ? id === "task-bolt" || id === "task-rivet" : status === "working"));
	const bySlug = new Map(standing.map((s) => [s.card.slug, [s.status, s.terminal]]));
	assert.deepEqual(bySlug.get("bolt"), ["busy (working)", "kit/t1"]);
	assert.deepEqual(bySlug.get("rivet-jr"), ["busy (working)", "kit/t2"]);
	assert.deepEqual(bySlug.get("cogbot"), ["idle", undefined]);
});

test("each harness with a login gets the battery a raw session would spend, in the shared table's order", () => {
	const now = Date.UTC(2026, 10, 23, 12);
	const logins = [
		{ name: "codex1", harness: "codex" as const, provider: "openai" as const, number: 1, label: "home", loggedIn: true, problems: [] },
		{ name: "claude1", harness: "claude" as const, provider: "anthropic" as const, number: 1, label: "home", loggedIn: true, problems: [] },
		{ name: "pi1", harness: "pi" as const, provider: "openai" as const, number: 2, label: "home", loggedIn: false, problems: [] },
	];
	const quotas = [{ provider: "anthropic" as const, number: 1, fetched: Math.floor(now / 1000), windows: [{ name: "weekly", remaining: 75, resetAt: Math.floor((now + 7_200_000) / 1000) }] }];
	const rows = harnessBatteries(logins, quotas, now);
	assert.deepEqual(rows.map((r) => r.harness), ["claude", "codex"], "signed-in harnesses only, claude first as the table lists it");
	assert.deepEqual("account" in rows[0]!.battery ? [rows[0]!.battery.account, rows[0]!.battery.weekly] : rows[0]!.battery, ["claude1", 75]);
	assert.ok("reason" in rows[1]!.battery, "a harness whose quota is unread says why");
	assert.deepEqual(batteryOf("agy", logins, quotas, now), { reason: "no agy login here" });
});

test("a host's agy battery is its pinned launch model's group; unpinned, the best group, named, with its reset unknown when the provider gave none", () => {
	// As agy reported on 2026-11-30: Gemini 15.1% weekly with a real reset; Claude/GPT full with no reset time at all.
	const now = Date.UTC(2026, 10, 30, 12);
	const s = Math.floor(now / 1000);
	const logins = [{ name: "agy1", harness: "agy" as const, provider: "google" as const, number: 1, label: "home", loggedIn: true, problems: [] }];
	const quotas = [{
		provider: "google" as const, number: 1, fetched: s,
		groups: [{ name: "Gemini Models", models: ["Gemini 4 Neon", "Gemini 4 Carbon"] }, { name: "Claude and GPT models", models: ["Claude Opus 5.5", "Claude Sonnet 5.5"] }],
		windows: [
			{ name: "Weekly", remaining: 15.1, resetAt: s + 61 * 3600, seconds: 604800, group: "Gemini Models" },
			{ name: "5 hour", remaining: 100, resetAt: s + 3600, seconds: 18000, group: "Gemini Models" },
			{ name: "Weekly", remaining: 100, seconds: 604800, group: "Claude and GPT models" },
			{ name: "5 hour", remaining: 100, seconds: 18000, group: "Claude and GPT models" },
		],
	}];
	const agy = (models?: Record<string, string>) => harnessBatteries(logins, quotas, now, models).find((r) => r.harness === "agy")!.battery;
	// Unpinned (cog): the pool scoring picks, named, and no 7-day reset passed off as the provider's.
	assert.deepEqual(agy(), { account: "agy1", weekly: 100, hours: 168, rate: 100 / 168, resetUnknown: true, pool: "Claude and GPT models" });
	// Pinned to Gemini 4 Neon (kit): that group's quota and its real reset, no pool label needed.
	assert.deepEqual(agy({ agy: "Gemini 4 Neon (High)" }), { account: "agy1", weekly: 15.1, hours: 61, rate: 15.1 / 61 });
	// A named clanker's model draws the same group, as before.
	assert.deepEqual(batteryOf("agy", logins, quotas, now, "gemini-4-neon"), agy({ agy: "Gemini 4 Neon (High)" }));
	// Ranking is unchanged: the battery's rate is the score rank gives, with and without a model.
	assert.equal(rank([{ slot: logins[0]!, quota: quotas[0]! }], now)[0]!.score, 100 / 168);
	assert.equal(rank([{ slot: logins[0]!, quota: quotas[0]! }], now, "gemini-4-neon")[0]!.score, 15.1 / 61);
	// A provider with account-wide windows names no pool.
	const claude = [{ name: "claude1", harness: "claude" as const, provider: "anthropic" as const, number: 1, label: "home", loggedIn: true, problems: [] }];
	const claudeQuota = [{ provider: "anthropic" as const, number: 1, fetched: s, windows: [{ name: "Weekly", remaining: 70, resetAt: s + 7200, seconds: 604800 }, { name: "Opus weekly", remaining: 40, seconds: 604800, group: "Opus" }] }];
	assert.deepEqual(harnessBatteries(claude, claudeQuota, now)[0]!.battery, { account: "claude1", weekly: 70, hours: 2, rate: 35 });
});

test("a known weekly balance shows with its reset while the 5 hour gate or an empty week keeps routing from it", () => {
	const now = Date.UTC(2026, 11, 9, 12);
	const s = Math.floor(now / 1000);
	const logins = [{ name: "agy1", harness: "agy" as const, provider: "google" as const, number: 1, label: "home", loggedIn: true, problems: [] }];
	const quota = (geminiWeekly: number, geminiFive: number) => [{
		provider: "google" as const, number: 1, fetched: s,
		groups: [{ name: "Gemini Models", models: ["Gemini 4 Neon"] }, { name: "Claude and GPT models", models: ["Claude Opus 5.5"] }],
		windows: [
			{ name: "Weekly", remaining: geminiWeekly, resetAt: s + 50 * 3600, seconds: 604800, group: "Gemini Models" },
			{ name: "5 hour", remaining: geminiFive, resetAt: s + 2 * 3600, seconds: 18000, group: "Gemini Models" },
			{ name: "Weekly", remaining: 100, seconds: 604800, group: "Claude and GPT models" },
			{ name: "5 hour", remaining: 100, seconds: 18000, group: "Claude and GPT models" },
		],
	}];
	const cards = parseCards("* Gyro\n:PROPERTIES:\n:HOST: kit\n:HARNESS: agy\n:MODEL: gemini-4-neon\n:END:\n");
	const route = (quotas: ReturnType<typeof quota>) => pickAgent(computeStanding(cards, new Map([["kit", []]]), logins, quotas, "kit", () => false, now), ["gyro"]);

	// Gemini behind its 5 hour gate (3%, two hours off): kit's host card shows 40% weekly and its reset, and why it waits.
	const gated = quota(40, 3);
	assert.deepEqual(harnessBatteries(logins, gated, now, { agy: "Gemini 4 Neon (High)" })[0]!.battery, { account: "agy1", weekly: 40, hours: 50, rate: 0.8, reason: "agy1: 5 hour at 3%", wait: "5 hour at 3%" });
	const gatedRoute = route(gated);
	assert.equal(gatedRoute.result.chosen, undefined, "the 5 hour gate still keeps a task from it");
	assert.deepEqual([gatedRoute.options[0]!.available, gatedRoute.options[0]!.reason], [false, "agy1: 5 hour at 3%"]);
	assert.equal(gatedRoute.options[0]!.weekly, undefined, "a waiting level is not offered as quota to spend");

	// A known 0% week: shown as 0% with its reset, never as unread, and still not routed to.
	const empty = quota(0, 100);
	assert.deepEqual(harnessBatteries(logins, empty, now, { agy: "Gemini 4 Neon (High)" })[0]!.battery, { account: "agy1", weekly: 0, hours: 50, rate: 0, reason: "agy1: weekly at 0%", wait: "weekly at 0%" });
	assert.equal(route(empty).result.chosen, undefined);

	// Unpinned, with Gemini gated, the usable Claude/GPT pool is shown and named as before.
	assert.deepEqual(harnessBatteries(logins, gated, now)[0]!.battery, { account: "agy1", weekly: 100, hours: 168, rate: 100 / 168, resetUnknown: true, pool: "Claude and GPT models" });
	// A 5 hour window resetting within a quarter hour lets it through, as before.
	const soon = quota(40, 3).map((q) => ({ ...q, windows: q.windows.map((w) => (w.name === "5 hour" && w.group === "Gemini Models" ? { ...w, resetAt: s + 600 } : w)) }));
	assert.equal(route(soon).result.chosen, "gyro");
	// Quota that could not be read stays unread: no level is invented.
	assert.deepEqual(batteryOf("agy", logins, [{ ...gated[0]!, fetched: s - 3600 }], now, "gemini-4-neon"), { reason: "agy1: no fresh quota" });
});

test("a reading with only a 5 hour window is weekly unread for display, while scoring and routing keep its 5 hour figures", () => {
	const now = Date.UTC(2026, 11, 9, 12);
	const s = Math.floor(now / 1000);
	const logins = [{ name: "agy1", harness: "agy" as const, provider: "google" as const, number: 1, label: "home", loggedIn: true, problems: [] }];
	const only5h = (remaining: number) => [{ provider: "google" as const, number: 1, fetched: s, groups: [{ name: "Gemini Models", models: ["Gemini 4 Neon"] }], windows: [{ name: "5 hour", remaining, resetAt: s + 2 * 3600, seconds: 18000, group: "Gemini Models" }] }];
	const cards = parseCards("* Gyro\n:PROPERTIES:\n:HOST: kit\n:HARNESS: agy\n:MODEL: gemini-4-neon\n:END:\n");
	const route = (quotas: ReturnType<typeof only5h>) => pickAgent(computeStanding(cards, new Map([["kit", []]]), logins, quotas, "kit", () => false, now), ["gyro"]);
	// At 3% the 5 hour gate blocks it; the battery says so and marks the weekly figures as not weekly.
	assert.deepEqual(batteryOf("agy", logins, only5h(3), now, "gemini-4-neon"), { account: "agy1", weekly: 3, hours: 2, rate: 1.5, weeklyUnread: true, reason: "agy1: 5 hour at 3%", wait: "5 hour at 3%" });
	assert.equal(route(only5h(3)).result.chosen, undefined);
	// At 80% it routes and scores as before, on the 5 hour figures.
	assert.deepEqual(batteryOf("agy", logins, only5h(80), now, "gemini-4-neon"), { account: "agy1", weekly: 80, hours: 2, rate: 40, weeklyUnread: true });
	assert.equal(rank([{ slot: logins[0]!, quota: only5h(80)[0]! }], now, "gemini-4-neon")[0]!.score, 40);
	assert.equal(route(only5h(80)).result.chosen, "gyro");
	assert.equal(route(only5h(80)).options[0]!.weekly, 80, "pickAgent still sees the scoring figures");
	// With a weekly window there is nothing to flag.
	assert.equal("weeklyUnread" in batteryOf("agy", logins, [{ ...only5h(80)[0]!, windows: [...only5h(80)[0]!.windows, { name: "Weekly", remaining: 50, resetAt: s + 90_000, seconds: 604800, group: "Gemini Models" }] }], now, "gemini-4-neon"), false);
});

test("plain agy's launch model on a host is the one every signed-in agy account pins, else unknown", () => {
	const login = (name: string, loggedIn = true) => ({ name, harness: "agy" as const, provider: "google" as const, number: Number(name.slice(3)), label: "", loggedIn, problems: [] });
	const dump = '== agy1\n{\n  "allowNonWorkspaceAccess": true,\n  "model": "Gemini 4 Neon (High)",\n  "trustedWorkspaces": ["/w"]\n}\n\n== agy2\n{"pickerGrouping": "grouped"}\n\n== agy3\n\n== agy4\n{broken\n\n== agy5\n{"model": "  "}\n';
	assert.deepEqual(parseAgySettings(dump), { agy1: "Gemini 4 Neon (High)", agy2: null, agy3: null, agy4: null, agy5: null });
	assert.deepEqual(parseAgySettings(""), {}, "no account folders");
	assert.deepEqual(parseAgySettings(JSON.stringify({ terminals: [] })), {}, "not a settings dump");
	const kit = { agy1: "Gemini 4 Neon (High)" };
	assert.equal(agyLaunchModel([login("agy1")], kit), "Gemini 4 Neon (High)", "kit pins Gemini 4 Neon");
	assert.equal(agyLaunchModel([login("agy1")], { agy1: null }), undefined, "cog pins nothing");
	assert.equal(agyLaunchModel([login("agy1")], undefined), undefined, "settings unread");
	assert.equal(agyLaunchModel([login("agy1")], {}), undefined, "no account folder there");
	assert.equal(agyLaunchModel([login("agy1"), login("agy2")], { ...kit, agy2: "Claude Opus 5.5" }), undefined, "accounts disagree, and the wrapper may pick either");
	assert.equal(agyLaunchModel([login("agy1"), login("agy2")], { ...kit, agy2: null }), undefined, "one account unpinned");
	assert.equal(agyLaunchModel([login("agy1"), login("agy2", false)], { ...kit, agy2: null }), "Gemini 4 Neon (High)", "a signed-out account is not launched");
	assert.equal(agyLaunchModel([], kit), undefined, "no agy login");
});

test("a clanker works up to its :TASKS: at once, and an idle candidate goes ahead of a working one", () => {
	const cards = parseCards(`* Pax
:PROPERTIES:
:HOST: kit
:HARNESS: pi
:TASKS: 2
:END:

* Nit
:PROPERTIES:
:HOST: kit
:HARNESS: pi
:END:

* Odd
:PROPERTIES:
:HOST: kit
:HARNESS: pi
:TASKS: none
:END:
`);
	assert.deepEqual(cards.map((c) => c.tasks), [2, undefined, undefined]);
	assert.deepEqual(cards[2]!.problems, [":TASKS: none is not a whole number of at least 1"]);
	const worker = (terminal: string, task: string, rosterAgent: string) => ({ host: "kit", terminal, agent: "pi", status: "working", cwd: "/w", task, rosterAgent });
	const logins = [{ name: "pi1", harness: "pi" as const, provider: "openai" as const, number: 1, label: "home", loggedIn: true, problems: [] }];
	const now = Date.UTC(2026, 10, 23, 12);
	const quotas = [{ provider: "openai" as const, number: 1, fetched: Math.floor(now / 1000), windows: [{ name: "weekly", remaining: 60, resetAt: Math.floor((now + 100 * 3_600_000) / 1000) }] }];
	const standing = (workers: ReturnType<typeof worker>[]) => computeStanding(cards.slice(0, 2), new Map([["kit", workers]]), logins, quotas, "kit", () => true, now);

	const one = standing([worker("t1", "a", "pax")]);
	assert.deepEqual(one.map((r) => [r.card.slug, r.status, r.running, r.tasks, r.terminal]), [
		["pax", "busy (working)", 1, 2, "kit/t1"],
		["nit", "idle", 0, DEFAULT_TASKS, undefined],
	]);
	assert.ok(one[0]!.battery, "a clanker with room for a task still shows its battery");
	assert.equal(pickAgent(one, ["pax", "nit"]).result.chosen, "nit", "idle nit goes ahead of pax at work");
	assert.equal(pickAgent(one, ["pax"]).result.chosen, "pax", "pax takes a second task when no one idle is named");
	assert.equal(pickAgent(one, ["pax", "nit"], { taken: new Map([["nit", 1]]) }).result.chosen, "pax", "nit given a task this pass is no longer idle");
	const full = pickAgent(one, ["pax"], { taken: new Map([["pax", 1]]) });
	assert.equal(full.result.chosen, undefined, "a task given this pass counts against the limit");
	assert.match(full.result.why, /pax: working 2 of its 2 tasks/);
	assert.equal(pickAgent(one, ["pax", "nit"], { skipped: new Set(["nit"]) }).result.chosen, "pax", "a skipped agent is out altogether");
	assert.equal(pickAgent(standing([worker("t1", "a", "pax"), worker("t2", "b", "pax")]), ["pax", "pi"]).result.chosen, "pi", "a full clanker falls through to an unnamed worker");
});

test("editClanker keeps a card's :TASKS: when the editor does not send it", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	editClanker(tmp.dir, { action: "save", name: "Pax", host: "kit", harness: "pi", tasks: "2" });
	assert.equal(readClankers(tmp.dir)[0]!.tasks, 2);
	editClanker(tmp.dir, { action: "save", original: "pax", name: "Pax", host: "kit", harness: "pi", instructions: "Careful." });
	assert.equal(readClankers(tmp.dir)[0]!.tasks, 2);
	assert.throws(() => editClanker(tmp.dir, { action: "save", original: "pax", name: "Pax", host: "kit", harness: "pi", tasks: 0 }), /tasks must be/);
});

test("the crew sheet lists every signed-in account in order with its own level, marking the one a new session would spend", () => {
	const now = Date.UTC(2026, 11, 10, 12);
	const s = Math.floor(now / 1000);
	const login = (n: number, problems: string[] = [], loggedIn = true) => ({ name: `codex${n}`, harness: "codex" as const, provider: "openai" as const, number: n, label: n === 1 ? "home" : undefined, loggedIn, problems });
	const logins = [login(1), login(2), login(3), login(4, ["no wrapper on PATH; run june accounts apply"]), login(5), login(6, [], false)];
	const weekly = (remaining: number, hours: number) => ({ name: "Weekly", remaining, resetAt: s + hours * 3600, seconds: 604800 });
	const five = (remaining: number) => ({ name: "5 hour", remaining, resetAt: s + 3 * 3600, seconds: 18000 });
	const quotas = [
		{ provider: "openai" as const, number: 1, fetched: s, windows: [weekly(70, 48), five(90)] },
		{ provider: "openai" as const, number: 2, fetched: s, windows: [weekly(20, 2), five(80)] },
		{ provider: "openai" as const, number: 3, fetched: s, windows: [weekly(60, 100), five(3)] },
	];
	const rows = accountBatteries(logins, quotas, now);
	assert.deepEqual(rows.map((r) => r.harness), ["codex"], "harnesses with a signed-in account only");
	const [a1, a2, a3, a4, a5] = rows[0]!.accounts;
	assert.deepEqual(rows[0]!.accounts.map((a) => a.account), ["codex1", "codex2", "codex3", "codex4", "codex5"], "configured order, signed-out accounts left off");
	assert.deepEqual(a1, { account: "codex1", label: "home", spends: "openai 1", usable: true, weekly: 70, hours: 48, five: 90, fiveHours: 3, fiveResetAt: s + 10800 }, "with when its five-hour window resets");
	assert.deepEqual(a2, { account: "codex2", spends: "openai 2", usable: true, weekly: 20, hours: 2, five: 80, fiveHours: 3, fiveResetAt: s + 10800, next: true }, "the best rate is the one a new session spends");
	assert.equal(a3!.usable, false);
	assert.match(a3!.reason!, /5 hour/, "a gated account says why, and keeps its level for display");
	assert.equal(a3!.weekly, 60);
	assert.equal(a3!.fiveResetAt, s + 10800);
	const unknown = { ...quotas[0]!, windows: [weekly(70, 48), { name: "5 hour", seconds: 18000, remaining: 90 }] };
	assert.equal(accountBatteries(logins, [unknown], now)[0]!.accounts[0]!.fiveResetAt, undefined);
	assert.deepEqual(a4, { account: "codex4", spends: "openai 4", usable: false, reason: "no wrapper on PATH; run june accounts apply" });
	assert.deepEqual(a5, { account: "codex5", spends: "openai 5", usable: false, reason: "no fresh quota" }, "an unread account is listed, unread");
});

test("a task's host is the first usable clanker's it names; a harness or a broken card has none", () => {
	const card = (slug: string, host?: string, problems: string[] = []) => ({ name: slug, slug, ...(host ? { host } : {}), instructions: "", problems });
	const cards = [card("pax", "kit"), card("cid", "cog"), card("bad", "bot", ["no harness"])];
	assert.equal(impliedHost(cards, ["pi", "Pax", "cid"]), "kit");
	assert.equal(impliedHost(cards, ["bad", "cid"]), "cog");
	assert.equal(impliedHost(cards, ["claude", undefined, ""]), undefined);
});

test("taskOwnerHost matches org-dispatch: explicit HOST, host tag, clanker card, file owner, then default", () => {
	const cards = [
		{ name: "Tally", slug: "tally", host: "bot", owns: ["/org/finance"], instructions: "", problems: [] },
		{ name: "Cid", slug: "cid", host: "cog", owns: ["/org/projects/demo/demo.org"], instructions: "", problems: [] },
		{ name: "Away", slug: "away", host: "lux", owns: ["/org/away.org"], instructions: "", problems: [] },
	];
	const hosts = ["kit", "cog", "bot"];
	const resolve = (text: string, file = "/org/finance/finance.org") =>
		taskOwnerHost({ text, file, cards, allowedHosts: hosts, defaultHost: "kit" });

	// Explicit :HOST: beats clanker and file owner.
	assert.equal(resolve("* AUTO Pay bill\n:PROPERTIES:\n:HOST: kit\n:AGENT: tally\n:END:\n"), "kit");
	// Host tag on the heading beats clanker and file owner.
	assert.equal(resolve("* AUTO Pay bill :cog:\n:PROPERTIES:\n:AGENT: tally\n:END:\n"), "cog");
	// Clanker in :AGENT: or :AGENTS: chooses that clanker's host over file owner.
	assert.equal(resolve("* AUTO Pay bill\n:PROPERTIES:\n:AGENT: cid\n:END:\n"), "cog");
	assert.equal(resolve("* AUTO Pay bill\n:PROPERTIES:\n:AGENTS: pi cid\n:END:\n"), "cog");
	// Harness in :AGENT: does NOT fall through to file owner.
	assert.equal(resolve("* AUTO Pay bill\n:PROPERTIES:\n:AGENT: pi\n:END:\n"), "kit");
	// Unassigned task in an owned file takes its first owner's host.
	assert.equal(resolve("* AUTO Pay bill\n:PROPERTIES:\n:ID: t1\n:END:\n"), "bot");
	// Harness tag on the heading prevents file owner from choosing the host.
	assert.equal(resolve("* AUTO Pay bill :claude:\n:PROPERTIES:\n:ID: t1\n:END:\n"), "kit");
	// A colon inside the title without preceding whitespace is not a tag.
	assert.equal(resolve("* AUTO Check 12:30:claude:\n:PROPERTIES:\n:ID: t1\n:END:\n"), "bot");
	// Owner or clanker on a host outside allowedHosts falls back to defaultHost.
	assert.equal(resolve("* AUTO Away task\n:PROPERTIES:\n:ID: t2\n:END:\n", "/org/away.org"), "kit");
	assert.equal(resolve("* AUTO Away clanker\n:PROPERTIES:\n:AGENT: away\n:END:\n", "/org/todo.org"), "kit");
	// A child heading's :HOST: never overrides the parent heading.
	assert.equal(resolve("* AUTO Parent\n:PROPERTIES:\n:ID: t3\n:END:\n** Child\n:PROPERTIES:\n:HOST: cog\n:END:\n"), "bot");
});

test("Crew shows an account's last good level, with its age, when its newest read failed", () => {
	const now = Date.UTC(2026, 11, 23);
	const slot = { name: "agy1", harness: "agy" as const, provider: "google" as const, number: 1, loggedIn: true, problems: [] };
	const row = (age: number) => ({ provider: slot.provider, number: 1, fetched: now / 1000 - age, stale: true, error: "agy1: agy usage failed 3 times: timed out after 8 s", windows: [{ group: "Gemini Models", name: "Weekly", remaining: 90, resetAt: now / 1000 + 360000 }] });
	const account = (age: number) => accountBatteries([slot], [row(age)], now)[0]!.accounts[0]!;
	assert.deepEqual(account(300), { account: "agy1", spends: "google 1", usable: true, next: true, weekly: 90, hours: 100, stale: true, fetched: now / 1000 - 300 });
	assert.deepEqual([account(1800).usable, account(1800).weekly, account(1800).fetched], [false, 90, now / 1000 - 1800]);
	const battery = batteryOf("agy", [slot], [row(1800)], now) as { weekly: number; stale: boolean; wait: string };
	assert.deepEqual([battery.weekly, battery.stale, battery.wait], [90, true, "quota unread"]);
	const gated = { ...row(300), windows: [...row(300).windows, { group: "Gemini Models", name: "5 hour", remaining: 3, resetAt: now / 1000 + 7200 }] };
	assert.equal((batteryOf("agy", [slot], [gated], now) as { wait: string }).wait, "5 hour at 3%", "a stale reading's own limit is still the reason");
});

test("Crew keeps agy's Gemini windows together even when another pool wins routing", () => {
	const now = Date.UTC(2026, 11, 14);
	const slot = { name: "agy1", harness: "agy" as const, provider: "google" as const, number: 1, loggedIn: true, problems: [] };
	const pool = (group: string, week: number, hours: number, five: number, fiveHours: number) => [
		{ group, name: "Weekly", remaining: week, resetAt: now / 1000 + hours * 3600 },
		{ group, name: "5 hour", remaining: five, resetAt: now / 1000 + fiveHours * 3600 },
	];
	const other = pool("Claude and GPT models", 94, 12, 62, 1);
	const gemini = pool("Gemini Models", 71, 155, 37, 4);
	const quota = { provider: slot.provider, number: 1, fetched: now / 1000, windows: [...gemini, ...other] };
	const row = (windows: typeof quota.windows) => accountBatteries([slot], [{ ...quota, windows }], now)[0]!.accounts[0]!;
	const expected = { account: "agy1", spends: "google 1", usable: true, next: true, weekly: 71, hours: 155, five: 37, fiveHours: 4, fiveResetAt: now / 1000 + 14400 };
	assert.deepEqual(row(quota.windows), expected);
	assert.deepEqual(row([...other, ...gemini]), expected);
	for (const [weekly, five, reason] of [[0, 37, "weekly at 0%"], [71, 3, "5 hour at 3%"]] as const) {
		const blocked = row([...other, ...pool("Gemini Models", weekly, 155, five, 4)]);
		assert.deepEqual(blocked, { account: "agy1", spends: "google 1", usable: false, weekly, hours: 155, five, fiveHours: 4, fiveResetAt: now / 1000 + 14400, reason });
	}
	assert.deepEqual(row(other), { account: "agy1", spends: "google 1", usable: false, reason: "Gemini quota unavailable" });
	assert.deepEqual(row([...other, gemini[1]!]), { account: "agy1", spends: "google 1", usable: true, next: true, weeklyUnread: true, five: 37, fiveHours: 4, fiveResetAt: now / 1000 + 14400 });
	assert.equal(row([...other, gemini[0]!]).five, undefined);
	assert.equal(rank([{ slot, quota }], now)[0]!.budget?.weekly, 94);
	// The ring follows the actual login choice even when the second account has the better Gemini rate.
	const second = { ...slot, name: "agy2", number: 2 };
	const rows = accountBatteries([slot, second], [quota, { ...quota, number: 2, windows: pool("Gemini Models", 89, 24, 90, 2) }], now);
	assert.deepEqual(rows[0]!.accounts.map((a) => [a.weekly, a.next]), [[71, true], [89, undefined]]);
});

test("June's reserved account gives no clanker a battery, and the crew sheet still shows its level", () => {
	const now = Date.UTC(2026, 11, 27);
	const login = (n: number) => ({ name: `codex${n}`, harness: "codex" as const, provider: "openai" as const, number: n, loggedIn: true, problems: [], ...(n === 1 ? { reserved: true as const } : {}) });
	const quota = (n: number, five: number, weekly: number) => ({ provider: "openai" as const, number: n, fetched: now / 1000, windows: [{ name: "5 hour", remaining: five, seconds: 18000, resetAt: now / 1000 + 7200 }, { name: "Weekly", remaining: weekly, seconds: 604800, resetAt: now / 1000 + 86400 }] });
	assert.equal((batteryOf("codex", [login(1), login(2)], [quota(1, 90, 90), quota(2, 90, 20)], now) as any).account, "codex2");
	const out = batteryOf("codex", [login(1), login(2)], [quota(1, 90, 90), quota(2, 0, 20)], now) as any;
	assert.deepEqual([out.account, out.weekly, out.reason], ["codex2", 20, "codex2: 5 hour at 0%"], "the level shown is not June's");
	assert.deepEqual(batteryOf("codex", [login(1)], [quota(1, 90, 90)], now), { reason: "codex1 is reserved for June" });
	const [mine, other] = accountBatteries([login(1), login(2)], [quota(1, 90, 90), quota(2, 90, 20)], now)[0]!.accounts;
	assert.deepEqual([mine!.usable, mine!.reason, mine!.weekly, mine!.next, other!.next], [false, "reserved for June", 90, undefined, true]);
});
