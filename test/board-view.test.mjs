// The boards as the clients draw them (desktop/board.mjs), shared by the desktop client and the phone.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as Board from "../desktop/board.mjs";
import { HARNESS, actOf, applyEntry, canRevert, revertEdit, agoWords, HARNESS_TONES, CLANKER_HARNESSES, deskView, captureWhere, agentsView, boardLayout, colours, dayHeading, dayWord, dialogBlocks, dialogKind, ticketNo, entryMeta, findTask, harnessOf, lastReply, taskPage, taskThreads, threadRows, threadFold, threadHtml, looksOrg, threadBlocks, loadout, monthDays, pendingTask, pickerStart, quickDays, resetIn, clankersView, serviceNo, stampOf, stampShort, startOf, startsAt, stateRows, taskDetail, taskLink, undoOf, quotaWhy, batteryView, heatOf, loadTone, accountCaptions, railFit } from "../desktop/board.mjs";
import { HARNESSES as HARNESS_TABLE, HARNESS_NAMES, LAUNCHABLE_HARNESSES } from "../shared/harnesses.mjs";

/** A quota line with its no-break spaces (kept phrases) read as plain ones. */
const plain = (s) => String(s).replace(/\u00a0/g, " ");

test("three columns start at 1200 px, grow together toward comfortable caps, and fall back to tabs below", () => {
	assert.deepEqual(boardLayout(1200), { columns: true, side: 368, gap: 20, strip: 384 });
	assert.deepEqual(boardLayout(1199), { columns: false, side: 0, gap: 20, strip: 820 });
	// A 1400 px window on the portrait monitor, at June's 1.15 (Jon, 2026-12-14).
	assert.equal(boardLayout(Math.floor(1400 / 1.15)).columns, true);
	assert.equal(boardLayout(390).strip, 390);
	// Middling (1400 px) and laptop wide (1660 px) grow both the strip and the side columns.
	const at1400 = boardLayout(1400);
	assert.equal(at1400.columns, true);
	assert.ok(at1400.side > 368 && at1400.side < 460);
	assert.ok(at1400.strip > 480 && at1400.strip < 820);
	assert.ok(2 * at1400.side + at1400.strip + 4 * at1400.gap <= 1400);
	// Wide windows cap both the strip (820) and side columns (460) so sidebars never stretch too wide.
	assert.deepEqual(boardLayout(1820), { columns: true, side: 460, gap: 20, strip: 820 });
	assert.deepEqual(boardLayout(2560), { columns: true, side: 460, gap: 20, strip: 820 });
	// Monotonic growth without overflow across the full transition range.
	let prev = boardLayout(1200);
	for (let w = 1201; w <= 2200; w++) {
		const cur = boardLayout(w);
		assert.ok(cur.side >= prev.side && cur.strip >= prev.strip, `monotonic at ${w}`);
		assert.ok(2 * cur.side + cur.strip + 4 * cur.gap <= w, `fits within ${w}`);
		prev = cur;
	}
	// Overlay side boards also scale between MIN_SIDE and MAX_SIDE.
});

const task = (key, extra = {}) => ({ key, file: "projects/demo/demo.org", line: 7, level: 1, title: key, tags: [], path: [], project: "Demo", sessions: [], ...extra });

test("the desk's agenda starts today with what needs you: reviews and questions by state, not date, but for snoozed and agent-reviewed ones", () => {
	const agenda = {
		generatedAt: 0, today: "2026-12-19", overdue: [], days: [{ date: "2026-12-19", entries: [] }, { date: "2026-12-20", entries: [] }],
		tasks: {
			old: task("old", { state: "LOOK", headline: { text: "done", at: 1000 } }),
			fresh: task("fresh", { state: "LOOK", headline: { text: "done too", at: 5000 } }),
			asks: task("asks", { state: "HOLD", asked: "2026-12-19 Sat 08:00", headline: { text: "which?", at: 3000 } }),
			held: task("held", { state: "HOLD" }),
			asleep: task("asleep", { state: "LOOK", scheduled: "<2026-12-21 Mon 09:00>" }),
			agentsLook: task("agentsLook", { state: "LOOK" }),
			todo: task("todo", { state: "TODO" }),
		},
		counts: {}, projects: [],
	};
	const agents = { workers: [], needs: [], snoozed: ["asleep"], reviewing: ["agentsLook"] };
	const v = deskView(agenda, { agents });
	assert.equal(v.sections[0].label, "NEEDS YOU · 3");
	assert.deepEqual(v.sections[0].rows.map((r) => [r.task, r.state, r.meta]), [["fresh", "LOOK", "Demo · for review"], ["asks", "HOLD", "Demo · asks you"], ["old", "LOOK", "Demo · for review"]]);
	assert.ok(v.sections[0].alert);
	assert.deepEqual(deskView(agenda, { agents, day: 1 }).sections.map((s) => s.id), ["day|2026-12-20"], "only from today");
	assert.equal(deskView(agenda, { agents: null }).sections[0].rows.length, 5, "without the agents board, every review and question");
	assert.deepEqual([v.sections[0].more, v.sections[0].pick], ["", ""], "a short list has nothing to fold");
	// A long one shows the newest five and opens the rest in place.
	for (let i = 0; i < 6; i++) agenda.tasks[`more${i}`] = task(`more${i}`, { state: "LOOK" });
	const long = deskView(agenda, { agents });
	assert.deepEqual([long.sections[0].label, long.sections[0].rows.length, long.sections[0].more, long.sections[0].pick], ["NEEDS YOU · 9", 5, "all 9 ›", "needs:all"]);
	assert.equal(long.sections[0].rows[0].task, "fresh", "newest first");
	const all = deskView(agenda, { agents, needsAll: true });
	assert.deepEqual([all.sections[0].rows.length, all.sections[0].more], [9, "fewer"]);
});

test("the desk's agenda reads as overdue, then a section for every day of the week from the one picked, in plain words", () => {
	const agenda = {
		generatedAt: 0, today: "2026-11-21",
		overdue: [{ task: "a", type: "past-scheduled", extra: "Sched. 3x:", date: "2026-11-18" }],
		days: [
			{ date: "2026-11-21", entries: [{ task: "b", type: "scheduled", time: "04:30", extra: "Scheduled:" }, { task: "c", type: "timestamp", time: "10:00" }] },
			{ date: "2026-11-22", entries: [{ task: "d", type: "deadline", extra: "Deadline:" }, { task: "e", type: "block", extra: "(2/5):" }] },
			{ date: "2026-11-23", entries: [] },
		],
		tasks: { a: task("a", { state: "TODO" }), b: task("b", { state: "AUTO", agent: "pi", host: "kit" }), c: task("c"), d: task("d", { state: "TODO" }), e: task("e") },
		counts: { TODO: 2, AUTO: 1, WORK: 0 }, projects: [{ file: "projects/demo/demo.org", title: "Demo", counts: { TODO: 2, AUTO: 1 } }],
	};
	const v = deskView(agenda);
	assert.deepEqual(v.sections.map((s) => [s.id, s.label, s.rows.length, s.more]), [["overdue", "OVERDUE · 1", 1, ""], ["day|2026-11-21", "TODAY · SAT NOV 21", 2, ""], ["day|2026-11-22", "TOMORROW · SUN NOV 22", 2, ""], ["day|2026-11-23", "MON NOV 23", 0, "nothing scheduled"]]);
	assert.deepEqual(v.summary, { open: 2, overdue: 1 }, "AUTO is the floor's; the rest of the open states count");
	assert.equal(v.sections[0].rows[0].meta, "scheduled 3 days ago · Demo");
	assert.equal(v.sections[0].rows[0].lead, "−3 d");
	assert.deepEqual(v.sections[1].rows.map((r) => [r.state, r.showKey, r.lead]), [["AUTO", true, "04:30"], ["", true, "10:00"]], "a calendar entry shows the asterisk");
	assert.deepEqual(v.sections[2].rows.map((r) => r.lead), ["all day", "all day"]);
	// The week rail: a cell a day, today's marked, a dot per entry by state; picking a day starts the list there.
	assert.deepEqual(v.rail.map((c) => [c.id, c.top, c.big, c.on, c.today, c.dots]), [["day:0", "SAT", "21", true, true, ["AUTO", ""]], ["day:1", "SUN", "22", false, false, ["TODO", ""]], ["day:2", "MON", "23", false, false, []]]);
	assert.deepEqual(deskView(agenda, { day: 2 }).sections.map((s) => s.id), ["overdue", "day|2026-11-23"]);
	assert.equal(v.sections[1].rows[0].meta, "scheduled · Pi on kit · Demo", "an AUTO task says who runs it and where");
	assert.deepEqual(v.sections[2].rows.map((r) => [r.allDay, r.meta]), [[true, "due · Demo"], [true, "day 2 of 5 · Demo"]]);
	assert.deepEqual(v.sections[1].rows.map((r) => [r.allDay, r.time]), [[undefined, "04:30"], [undefined, "10:00"]]);
	const mixed = deskView({ ...agenda, days: [{ date: "2026-11-21", entries: [{ task: "c", type: "timestamp", time: "10:30" }, { task: "e", type: "block", extra: "(2/5):" }] }] });
	assert.deepEqual(mixed.sections[1].rows.map((r) => [r.title, r.allDay === true]), [["e", true], ["c", false]], "an all-day entry comes first in its day");
	assert.equal(v.sections[1].rows[0].link, "file:~/org/projects/demo/demo.org::7");
	const empty = deskView(agenda, { lens: "tasks", state: "NONE" });
	assert.equal(empty.rail[0].on, true);
	assert.equal(empty.rail[0].big, "2");
	assert.deepEqual(empty.sections.map((s) => s.rows.map((r) => [r.title, r.state])), [[["c", ""], ["e", ""]]]);
	assert.equal(empty.summary.open, v.summary.open);
	assert.deepEqual(stateRows(agenda, "TODO").map((r) => r.title), ["a", "d"]);
	assert.deepEqual(deskView(null).sections, []);
});

test("the desk's projects lens lists projects by last change, filtered by area, with where they live and their counts", () => {
	const agenda = { generatedAt: 0, today: "2026-11-21", overdue: [], days: [{ date: "2026-11-21", entries: [] }], tasks: {}, counts: {},
		projects: [
			{ file: "areas/finance.org", title: "Finance", area: "areas", counts: { TODO: 4 }, changed: 1000 },
			{ file: "projects/finance/finance.org", title: "Finance", area: "projects", counts: {}, changed: 5000 },
			{ file: "projects/demo/demo.org", title: "Demo", area: "projects", counts: { WORK: 3, LOOK: 2, TODO: 41 }, changed: 9000 },
		] };
	const now = 9000 + 2 * 3600000;
	const v = deskView(agenda, { lens: "projects", now });
	assert.deepEqual(v.sections.map((s) => s.label), ["BY LAST CHANGE · 3"]);
	assert.deepEqual(v.sections[0].rows.map((r) => [r.title, r.lead, r.showKey, r.meta]), [
		["Demo", "2 h", false, "projects/demo · 3 in progress · 2 review · 41 to do"],
		["Finance", "2 h", false, "projects/finance/finance.org"],
		["Finance", "2 h", false, "areas/finance.org · 4 to do"],
	], "newest first; two projects with one title say which file each is");
	assert.equal(v.sections[0].rows[0].link, "file:~/org/projects/demo/demo.org");
	assert.deepEqual(v.rail.map((c) => [c.id, c.top, c.big]), [["area:projects", "PROJECTS", "2"], ["area:areas", "AREAS", "1"], ["area:finance", "FINANCE", "0"], ["area:todo", "TODO.ORG", "0"]], "OTHER only when something is there");
	const work = deskView(agenda, { lens: "projects", area: "projects", now });
	assert.deepEqual([work.sections[0].label, work.sections[0].rows.length, work.rail[0].on], ["PROJECTS · BY LAST CHANGE · 2", 2, true]);
});

test("the desk's find overrides the lens: what the daemon found, DONE too, then the words to capture", () => {
	const agenda = { generatedAt: 0, today: "2026-11-21", overdue: [], days: [{ date: "2026-11-21", entries: [] }], tasks: { "id:q": task("id:q", { state: "WORK", title: "Read quota" }) }, counts: {}, projects: [] };
	const asked = deskView(agenda, { lens: "projects", query: " quota " });
	assert.deepEqual([asked.searching, asked.waiting, asked.sections[0].label, asked.sections[0].more], [true, true, "TASKS", "looking…"], "until the answer for these words comes");
	assert.deepEqual(asked.rail.map((c) => c.kind), ["area", "area", "area", "area"], "the rail stays the lens's");
	const found = { query: "quota", more: true, results: [
		{ key: "id:q", file: "projects/demo/demo.org", line: 7, state: "WORK", title: "Read quota", tags: [], outline: "", match: "Read quota", project: "Demo" },
		{ file: "projects/demo/archive.org", line: 3, state: "DONE", title: "Old work", tags: [], outline: "", match: "the quota reset", project: "Demo" },
	] };
	const v = deskView(agenda, { query: "quota", found, agents: { workers: [{ taskKey: "id:q", status: "working", agent: "claude" }] } });
	assert.deepEqual([v.waiting, v.sections.length, v.sections[0].label], [false, 1, "TASKS · 2+"]);
	assert.deepEqual(v.sections[0].rows.map((r) => [r.task, r.state, r.meta, r.link, r.harness ?? ""]), [
		["id:q", "WORK", "Demo", "file:~/org/projects/demo/demo.org::7", "claude"],
		["", "DONE", "Demo · “the quota reset”", "file:~/org/projects/demo/archive.org::3", ""],
	], "a task the board holds opens its sheet, one it does not opens in Emacs; a session at work on it shows its clanker");
	assert.equal(deskView(agenda, { query: "other", found }).waiting, true, "an answer for other words is not shown");
	// What the desk showed goes with a capture, for June to place it.
	assert.equal(captureWhere(v, agenda), "the desk, agenda lens, 2+ found");
	assert.equal(captureWhere(deskView(agenda, { query: "zzz", found: { query: "zzz", results: [], more: false } }), agenda), "the desk, agenda lens, nothing found");
	assert.equal(captureWhere(deskView(agenda, { lens: "tasks", state: "WORK", query: "zzz" }), agenda), "the desk, tasks lens: WORK", "still looking: nothing said about results");
	assert.equal(captureWhere(deskView(agenda, { lens: "projects", area: "projects" }), agenda), "the desk, projects lens: projects");
	const week = { ...agenda, days: [{ date: "2026-11-21", entries: [] }, { date: "2026-11-22", entries: [] }] };
	assert.equal(captureWhere(deskView(week, { day: 1 }), week), "the desk, agenda lens: Sun Nov 22");
	assert.equal(captureWhere(deskView(week, { day: 0 }), week), "the desk, agenda lens", "today is the lens's own start");
	assert.equal(captureWhere(null), "the desk");
});

test("small words: days, links, prefixes, start times and harnesses", () => {
	assert.equal(dayHeading("2026-11-22"), "SUN NOV 22");
	assert.equal(taskLink(undefined), null);
	assert.equal(entryMeta({ extra: "In   7 d.:", type: "upcoming-deadline" }, task("x")), "due in 7 days · Demo");
	assert.equal(entryMeta({ extra: "1 d. ago:", type: "deadline" }, task("x")), "deadline 1 day ago · Demo");
	assert.equal(startOf("<2026-11-21 Sat 04:30 ++1d>", "2026-11-21"), "today 04:30");
	assert.equal(startOf("<2026-11-27 Fri>", "2026-11-21"), "Fri");
	assert.deepEqual([harnessOf("pi"), harnessOf("claude-code"), harnessOf("codex"), harnessOf("antigravity"), harnessOf("opencode"), harnessOf("custom")], ["pi", "claude", "codex", "agy", "opencode", "other"]);
});

test("the roster shapes each card with its battery tone, status label, spec line and host list", () => {
	const agents = {
		generatedAt: 0,
		hosts: [{ host: "kit", ok: true }, { host: "cog", ok: true }],
		workers: [], needs: [], queued: [], reviewing: [], recent: [], tasks: {},
		roster: [
			{ card: { slug: "bolt", name: "Bolt", host: "kit", harness: "claude", model: "claude-opus-4-7", effort: "high", instructions: "Careful.", problems: [] }, status: "busy (working)", terminal: "kit/t2", battery: { account: "claude1", weekly: 78, hours: 48, rate: 1.6 }, stats: { rank: 2, runs: 3, completed: 2, handoffs: 1, parked: 0, avgDurationMs: 240_000 }, recentRuns: [{ taskId: "id:1", taskTitle: "Fix auth", outcome: "done", startedAt: 1000, durationMs: 180_000 }] },
			{ card: { slug: "rivet", name: "Rivet", host: "cog", harness: "codex", effort: "medium", instructions: "", problems: [] }, status: "idle", battery: { account: "codex2", weekly: 40, hours: 10, rate: 4 }, stats: { rank: 1, runs: 4, completed: 4, handoffs: 0, parked: 0, avgDurationMs: 90_000 } },
			{ card: { slug: "gyro", name: "Gyro", host: "kit", harness: "agy", instructions: "", problems: [] }, status: "idle", battery: { account: "agy1", weekly: 12, hours: 3, rate: 4 } },
			{ card: { slug: "broken", name: "Broken", host: "", instructions: "", problems: ["no :HOST:"] }, status: "invalid", battery: { reason: "no login" } },
		],
	};
	const rv = clankersView(agents);
	assert.deepEqual(rv.hosts, ["kit", "cog"]);
	assert.equal(rv.hasStats, true);
	assert.deepEqual(rv.leaderboard.map((c) => c.slug), ["rivet", "bolt", "gyro", "broken"]);
	assert.equal(rv.cards[0].statsLine, "#2 · 3 runs · 2 ok · 4m avg");
	assert.deepEqual(rv.cards[0].recentRuns.map((r) => [r.taskTitle, r.outcome, r.duration]), [["Fix auth", "done", "3m"]]);
	assert.deepEqual(rv.cards.map((c) => [c.slug, c.statusLabel, c.busy, c.batteryLevel, c.batteryTone, c.batteryText, c.specLine]), [
		["bolt", "WORKING", true, 78, "high", "78% · 2d", "kit · claude · claude-opus-4-7 · high"],
		["rivet", "IDLE", false, 40, "mid", "40% · 10h", "cog · codex · medium"],
		["gyro", "IDLE", false, 12, "low", "12% · 3h", "kit · agy"],
		["broken", "INVALID", false, -1, "unknown", "no login", ""],
	]);
	assert.deepEqual(rv.cards.map((c) => [c.stamp, c.loadout, plain(c.energyText), c.gauge]), [
		["WORKING", "opus-4-7 · high", "78% · resets 2d", "[########--]"],
		["", "medium", "40% · resets 10h", "[####------]"],
		["", "", "12% · resets 3h", "[#---------]"],
		["INVALID", "", "quota unread", ""],
	]);
	assert.match(rv.cards[0].serviceNo, /^KIT-\d{3}$/);
	assert.equal(rv.cards[0].serviceNo, serviceNo("kit", "bolt"), "a service number is steady for its slug");
	assert.match(rv.cards[3].serviceNo, /^NONE-\d{3}$/, "a clanker with no host says so in its ID");
	const av = agentsView(agents, 0, "2026-11-21", "Alex");
	assert.equal(av.roster.length, 4);
	assert.equal(av.clankerHasStats, true);
	assert.deepEqual(av.clankerLeaderboard.map((c) => c.slug), ["rivet", "bolt", "gyro", "broken"]);
	assert.deepEqual(av.clankerHosts, ["kit", "cog"]);
});

test("the agents board puts what needs the user first, in its own words, and links each card where it opens", () => {
	const now = Date.UTC(2026, 10, 21, 8);
	const agents = {
		generatedAt: now, hosts: [{ host: "kit", ok: true, load: { cpu: 15, mem: 10.7, memTotal: 31.1 } }, { host: "cog", ok: false, error: "down", seenAt: now - 7_200_000 }],
		accounts: [
			{ harness: "claude", accounts: [{ account: "claude1", label: "home", usable: true, weekly: 62, hours: 48, next: true }, { account: "claude2", usable: true, weekly: 15, hours: 100 }] },
			{ harness: "pi", accounts: [{ account: "pi1", usable: true }, { account: "pi2", usable: false, reason: "not signed in" }] },
		],
		roster: [{ card: { slug: "bolt", name: "Bolt", host: "kit", harness: "claude", problems: [] }, status: "idle" }],
		harnesses: [{ harness: "claude", battery: { account: "claude1", weekly: 80, hours: 30, rate: 1 } }],
		workers: [
			{ host: "kit", terminal: "t7", agent: "pi", status: "blocked", cwd: "/w", title: "Allow: systemctl stop?", herdrLink: "herdr:kit/pi:s@t7", taskKey: "id:run" },
			{ host: "kit", terminal: "t9", agent: "claude", status: "working", cwd: "/home/jon/src/demo", taskKey: "id:build", line: "Types check. Now the display side.", tail: ["● Bash(npm test)", "✻ Working…"], changedAt: now - 540_000 },
			{ host: "kit", terminal: "t2", agent: "pi", status: "idle", cwd: "/home/jon/org" },
		],
		needs: [
			{ level: 1, kind: "blocked", task: "id:run", worker: { host: "kit", terminal: "t7" } },
			{ level: 2, kind: "asks", task: "id:ask" },
			{ level: 2, kind: "review", task: "id:done" },
		],
		queued: ["id:later"], reviewing: ["id:rev"], recent: ["id:old"],
		tasks: {
			"id:run": task("id:run", { title: "Validate stopping", state: "WORK" }),
			"id:build": task("id:build", { title: "Build it", state: "WORK" }),
			"id:ask": task("id:ask", { title: "Hand off", state: "LOOK", host: "cog", sessions: ["herdr:cog/claude:abc@t2"], dialog: [{ who: "Agent", text: "Kit or cog?\nSecond line." }, { who: "Alex", text: "Thinking." }] }),
			"id:done": task("id:done", { title: "Serve it", state: "LOOK", headline: { text: "Feeds are live.", state: "LOOK", at: now - 60_000 } }),
			"id:later": task("id:later", { title: "Steady", state: "AUTO", agent: "pi", host: "kit", scheduled: "<2026-11-21 Sat 23:30>" }),
			"id:rev": task("id:rev", { title: "Reviewed", state: "LOOK" }),
			"id:old": task("id:old", { title: "Report", state: "DONE", headline: { text: "All green.", state: "DONE", at: now - 7_200_000 } }),
		},
	};
	const v = agentsView(agents, now, "2026-11-21", "Alex");
	assert.deepEqual(v.needs.map((n) => [n.label, n.title, n.line, n.harness, n.where, n.link]), [
		["NEEDS PERMISSION", "Validate stopping", "Allow: systemctl stop?", "pi", "kit · t7", "herdr:kit/pi:s@t7"],
		["ASKS YOU", "Hand off", "Kit or cog?", "claude", "cog · LOOK", "file:~/org/projects/demo/demo.org::7"],
		["READY FOR YOUR REVIEW", "Serve it", "Feeds are live.", "other", "LOOK", "file:~/org/projects/demo/demo.org::7"],
	]);
	assert.deepEqual(v.working.map((w) => [w.title, w.harness]), [["Build it", "claude"]]);
	assert.deepEqual(v.idle.map((w) => [w.title, w.link]), [["org", null]], "a blocked worker is a need, not idle; a bare terminal names its directory");
	assert.deepEqual(v.queued.map((q) => [q.title, q.who, q.when]), [["Steady", "Pi on kit", "today 23:30"]]);
	assert.deepEqual(v.recent.map((r) => [r.title, r.when]), [["Report", "2 h"]]);
	assert.equal(v.summary, "1 at work · 3 need you · cog out of reach");
	assert.equal(v.brief, "cog out of reach", "a host gone is what the short line keeps");
	assert.deepEqual(v.working.map((w) => [w.line, w.tail, w.age, w.state]), [["Types check. Now the display side.", ["● Bash(npm test)", "✻ Working…"], "9 min", "WORK"]], "the floor's tile: its own words, its screen's last lines, how long, its task's state");
	assert.deepEqual(v.needs.map((n) => [n.tag, n.mark]), [["ALLOW?", "!"], ["ASKS", "?"], ["REVIEW", "?"]]);
	assert.equal(v.needs[0].answer, undefined, "only Claude Code's permission prompt is answered from the floor");
	// Claude Code's permission prompt, as hc reads it, is answered here and says what it asks to do.
	const claude = { ...agents, workers: [{ ...agents.workers[0], agent: "claude", dialog: { app: "claude-code", kind: "permission", msg: "approve Bash: date > now.txt" } }, ...agents.workers.slice(1)] };
	const asked = agentsView(claude, now, "2026-11-21", "Alex").needs[0];
	assert.deepEqual([asked.line, asked.answer], ["Bash: date > now.txt", { host: "kit", terminal: "t7", expect: "approve Bash: date > now.txt" }]);
	// A long command, which hc does not name, is shown from its screen and answered by its id.
	const long = { ...agents, workers: [{ ...claude.workers[0], dialog: { app: "claude-code", kind: "permission", msg: "permission prompt" }, ask: { id: "f00", text: "touch a b c" } }, ...agents.workers.slice(1)] };
	const longAsked = agentsView(long, now, "2026-11-21", "Alex").needs[0];
	assert.deepEqual([longAsked.line, longAsked.answer], ["touch a b c", { host: "kit", terminal: "t7", expect: "permission prompt", prompt: "f00" }]);
	const question = { ...agents, workers: [{ ...agents.workers[0], agent: "claude", dialog: { app: "claude-code", kind: "question", msg: "answer: Tea or coffee?" } }, ...agents.workers.slice(1)] };
	assert.equal(agentsView(question, now, "2026-11-21", "Alex").needs[0].answer, undefined, "a question still opens its terminal");
	assert.deepEqual([v.rail.move.map((h) => h.mood), v.rail.walk.map((h) => [h.harness, h.mood, h.link]), v.rail.rest.map((h) => [h.harness, h.mood, h.terminal])], [["alert", "alert", "alert"], [["claude", "work", ""]], [["pi", "rest", "t2"]]], "the rail: who wants the user, who works, and who rests");
	const pair = ["a", "b"].map(terminal => ({ host: "kit", terminal, agent: "pi", taskKey: "id:" + terminal, status: "working" }));
	const patrol = (workers, needs = []) => agentsView({ ...agents, workers, needs }, now, "2026-11-21", "Alex").rail;
	const [a, b] = patrol(pair).walk;
	assert.equal(a.name, b.name);
	assert.notEqual(a.figure, b.figure);
	assert.deepEqual(patrol(pair.slice().reverse()).walk.map(h => h.figure), [b.figure, a.figure]);
	const off = patrol(pair.map(w => ({ ...w, status: "idle" })), [{ kind: "asks", task: "id:a" }]);
	assert.equal(off.move[0].figure, a.figure);
	assert.notEqual(off.rest[0].figure, a.figure);
	assert.equal(off.rest[1].figure, b.figure);
	assert.equal(patrol([], [{ kind: "blocked", worker: pair[0] }]).move[0].figure, patrol([{ ...pair[0], taskKey: "" }]).walk[0].figure);
	assert.ok(v.rail.walk.every((h) => h.host !== "" && h.terminal !== ""), "a working head without a link still has its address");
	assert.ok(v.rail.move.every((h) => {
		if (h.key.startsWith("blocked|")) return h.terminal !== "";
		return !h.key.includes("|id:") || h.terminal === "";
	}), "a blocked head has its address; a task's need has none");
	assert.deepEqual(v.down, ["cog"]);
	assert.deepEqual(v.crew.hosts.map((h) => [h.host, h.state, h.sessions, h.memText, h.memLevel]), [
		["kit", "online", "1 working · 1 waiting · 3 live", "10.7/31.1 GB", 34],
		["cog", "last reply · 2 h", "no answer", "", -1],
	], "the crew sheet's hosts: a blocked session counts as waiting, and a host out of reach says since when");
	assert.equal(v.crew.title, "HOSTS · 1 UP · 1 OUT OF REACH");
	assert.deepEqual(v.crew.accounts.map((r) => [r.harness, r.note, r.spare, r.accounts.map((a) => [a.account, a.level, a.tone, a.next])]), [
		["claude", "home resets 2d", "then 1 more account with 15%", [["claude1", 62, "high", true], ["claude2", 15, "low", false]]],
		["pi", "quota unread", "", [["pi1", -1, "unknown", false], ["pi2", -1, "unknown", false]]],
	], "each harness's accounts with their weekly level, the next one ringed");
	assert.deepEqual([v.roster[0].accounts.harness, v.roster[0].accounts.spare], ["claude", "then 1 more account with 15%"], "a clanker's card carries its harness's accounts");
	assert.deepEqual([v.hosts[0].harnesses[0].accounts.spare, v.hosts[0].harnesses[0].batteryAccount], ["then 1 more account with 15%", "home"], "so does a host's harness, its account named by its label");
	assert.deepEqual(v.hosts.map((h) => [h.host, h.ok, h.meta, h.error, h.sessions.map((w) => w.key)]), [
		["kit", true, "1 working · 2 terminals · cpu 15%", "", ["kit|t9", "kit|t2"]],
		["cog", false, "offline", "down", []],
	], "each host with its sessions; a blocked worker is a need, not one of them");
	assert.equal(v.hosts[0].loadText, "cpu 15% · 10.7 of 31.1 GB");
	assert.deepEqual(v.hosts[0].harnesses.map((x) => [x.harness, x.batteryLevel, plain(x.energyText)]), [["claude", 80, "80% · resets 30h"]]);
	assert.deepEqual([v.hosts[1].harnesses, v.hosts[1].cpu, v.hosts[1].loadText], [[], -1, ""], "an offline host has no load or harnesses");
	assert.deepEqual(heatOf({ usable: true, five: 70 }), { heat: 30, heatTone: "cool", cooling: "" });
	assert.deepEqual(heatOf({ usable: true, five: 25 }), { heat: 75, heatTone: "warm", cooling: "" });
	assert.deepEqual(heatOf({ usable: false, five: 0, fiveHours: 1.4, reason: "5 hour at 0%" }), { heat: 100, heatTone: "hot", cooling: "cooling · 1h" }, "overheated: it waits for the five-hour reset");
	assert.deepEqual(heatOf({ usable: false, five: 40, reason: "weekly at 0%" }).cooling, "", "out of weekly quota is not heat");
	// A cooling account's caption gives up its level, then letters of its name, but never a known wait (Jon, 2026-12-27).
	assert.deepEqual(accountCaptions("work", 49, "cooling · 1h"), ["work 49% · cooling 1h", "work 49% · 1h", "work · 1h", "work 1h", "wo… 1h", "1h"]);
	assert.deepEqual(accountCaptions("studio", 7, "cooling · 45m").slice(2), ["studio · 45m", "studio 45m", "stud… 45m", "stu… 45m", "st… 45m", "45m"], "a longer name whole, then cut, the time always whole");
	assert.deepEqual(accountCaptions("me", -1, "cooling · 1h"), ["me ? · cooling 1h", "me ? · 1h", "me · 1h", "me 1h", "1h"]);
	assert.deepEqual(accountCaptions("work", 49, "cooling"), ["work 49% · cooling", "work 49%"]);
	assert.deepEqual(accountCaptions("home", -1, ""), ["home ?"]);
	assert.deepEqual(accountCaptions("home", 90, "", "12 min"), ["home 90% · read 12 min ago", "home 90%"]);
	// A host's meters: green when light, red near full.
	assert.deepEqual([loadTone(-1), loadTone(0), loadTone(30), loadTone(70), loadTone(89), loadTone(90), loadTone(100)], ["", "light", "light", "busy", "busy", "full", "full"]);
	assert.deepEqual(heatOf({ usable: true }), { heat: -1, heatTone: "", cooling: "" });
});

test("crew host cards carry GPU utilisation and VRAM when available, keeping zero distinct from unavailable", () => {
	const now = Date.UTC(2026, 11, 28, 3);
	const agents = {
		generatedAt: now, workers: [], needs: [], queued: [], reviewing: [], recent: [], tasks: {},
		hosts: [
			{ host: "kit", ok: true, load: { cpu: 20, mem: 18.4, memTotal: 62.5, gpu: 95, vram: 14.1, vramTotal: 16 } },
			{ host: "idle", ok: true, load: { cpu: 5, mem: 4.2, memTotal: 31.1, gpu: 0, vram: 0, vramTotal: 16 } },
			{ host: "partial", ok: true, load: { cpu: 10, mem: 8.0, memTotal: 31.1, vram: 8.3, vramTotal: 16 } },
			{ host: "gpuonly", ok: true, load: { cpu: 10, mem: 8.0, memTotal: 31.1, gpu: 45 } },
			{ host: "cog", ok: true, load: { cpu: 15, mem: 10.7, memTotal: 31.1 } },
			{ host: "bot", ok: false, error: "down", seenAt: now - 600_000 },
		],
		roster: [
			{ card: { slug: "neon", name: "Neon", host: "kit", harness: "agy", problems: [] }, status: "idle" },
			{ card: { slug: "pax", name: "Pax", host: "idle", harness: "claude", problems: [] }, status: "idle" },
		],
	};
	const v = agentsView(agents, now, "2026-12-28", "Jon");
	assert.deepEqual(v.crew.hosts.map((h) => [h.host, h.gpu, h.gpuTone, h.vramLevel, h.vramText, h.vramTone]), [
		["kit", 95, "full", 88, "14.1/16 GB", "busy"],
		["idle", 0, "light", 0, "0/16 GB", "light"],
		["partial", -1, "", 52, "8.3/16 GB", "light"],
		["gpuonly", 45, "light", -1, "", ""],
		["cog", -1, "", -1, "", ""],
		["bot", -1, "", -1, "", ""],
	], "zero GPU/VRAM gets 0/light while unavailable readings stay -1/empty");
	assert.deepEqual(v.hosts.map((h) => [h.host, h.meta, h.loadText]), [
		["kit", "0 working · 0 terminals · cpu 20% · gpu 95%", "cpu 20% · 18.4 of 62.5 GB · gpu 95% · vram 14.1 of 16 GB"],
		["idle", "0 working · 0 terminals · cpu 5% · gpu 0%", "cpu 5% · 4.2 of 31.1 GB · gpu 0% · vram 0 of 16 GB"],
		["partial", "0 working · 0 terminals · cpu 10%", "cpu 10% · 8 of 31.1 GB · vram 8.3 of 16 GB"],
		["gpuonly", "0 working · 0 terminals · cpu 10% · gpu 45%", "cpu 10% · 8 of 31.1 GB · gpu 45%"],
		["cog", "0 working · 0 terminals · cpu 15%", "cpu 15% · 10.7 of 31.1 GB"],
		["bot", "offline", ""],
	]);
	assert.deepEqual(v.roster.map((c) => [c.slug, c.hostLoad]), [
		["neon", "cpu 20% · 18.4 of 62.5 GB · gpu 95% · vram 14.1 of 16 GB"],
		["pax", "cpu 5% · 4.2 of 31.1 GB · gpu 0% · vram 0 of 16 GB"],
	]);
});

test("a host's own harness batteries replace the shared ones; a pool shown without a known launch model is named, and a missing reset is unknown", () => {
	const now = Date.UTC(2026, 10, 30, 12);
	const shared = [{ harness: "agy", battery: { account: "agy1", weekly: 100, hours: 168, rate: 0.6, resetUnknown: true, pool: "Claude and GPT models" } }];
	const agents = {
		generatedAt: now, workers: [], needs: [], queued: [], reviewing: [], recent: [], tasks: {}, harnesses: shared,
		hosts: [
			{ host: "kit", ok: true, harnesses: [{ harness: "agy", battery: { account: "agy1", weekly: 15.1, hours: 61, rate: 0.25 } }] },
			{ host: "cog", ok: true, harnesses: shared },
			{ host: "bot", ok: true },
		],
	};
	const v = agentsView(agents, now, "2026-11-30", "Alex");
	assert.deepEqual(v.hosts.map((h) => h.harnesses.map((x) => [x.key, x.batteryLevel, plain(x.energyText), x.batteryText, x.batteryAccount])), [
		[["kit|agy", 15, "15% · resets 3d", "15% · 3d", "agy1"]],
		[["cog|agy", 100, "Claude and GPT models: 100% · reset unknown", "Claude and GPT models: 100% · reset unknown", "agy1"]],
		[["bot|agy", 100, "Claude and GPT models: 100% · reset unknown", "Claude and GPT models: 100% · reset unknown", "agy1"]],
	], "kit's pinned Gemini quota; cog's unknown default shows the named pool; a daemon without host rows falls back to the shared list");
	const stale = batteryView({ account: "agy1", weekly: 100, hours: 168, rate: 0.6, resetUnknown: true, pool: "Claude and GPT models", stale: true, fetched: now / 1000 - 720 }, now);
	assert.deepEqual([plain(stale.energyText), stale.batteryTone], ["Claude and GPT models: 100% · read 12 min ago", "stale"]);
	assert.equal(plain(batteryView({ account: "claude1", weekly: 40, hours: 168, rate: 0.2, resetUnknown: true }, now).energyText), "40% · reset unknown", "a clanker's card says so too");
	assert.equal(plain(batteryView({ reason: "agy1: no fresh quota" }, now).energyText), "quota unread");
});

test("with no weekly window reported, the weekly quota reads unread, though scoring kept the 5 hour figures", () => {
	const now = Date.UTC(2026, 11, 9, 12);
	const gated = { account: "agy1", weekly: 3, hours: 2, rate: 1.5, weeklyUnread: true, reason: "agy1: 5 hour at 3%", wait: "5 hour at 3%" };
	const g = batteryView(gated, now);
	assert.deepEqual([g.batteryLevel, g.batteryTone, g.gauge, plain(g.energyText), g.batteryText, g.batteryAccount, g.energyDetail], [-1, "unknown", "", "weekly unread · waiting: 5 hour at 3%", "weekly unread · waiting: 5 hour at 3%", "agy1", "agy1: 5 hour at 3%"]);
	const open = batteryView({ account: "agy1", weekly: 80, hours: 5, rate: 16, weeklyUnread: true, pool: "Gemini Models" }, now);
	assert.deepEqual([open.batteryLevel, plain(open.energyText), open.energyDetail], [-1, "Gemini Models: weekly unread", "the provider reported no weekly window"]);
	// The roster's available flag still follows routing: the 5 hour figures stand in for scoring.
	const rv = clankersView({ hosts: [], roster: [
		{ card: { slug: "gated", name: "Gated", host: "kit", harness: "agy", problems: [] }, status: "idle", battery: gated },
		{ card: { slug: "open", name: "Open", host: "kit", harness: "agy", problems: [] }, status: "idle", battery: { account: "agy1", weekly: 80, hours: 5, rate: 16, weeklyUnread: true } },
	] }, now);
	assert.deepEqual(rv.cards.map((c) => [c.slug, c.available, c.batteryLevel]), [["gated", false, -1], ["open", true, -1]]);
});

test("a quota line keeps each phrase whole, so a narrow row wraps only between phrases", () => {
	const b = { account: "agy1", weekly: 100, hours: 168, rate: 0.6, resetUnknown: true, pool: "Claude and GPT models", reason: "agy1: 5 hour at 3%", wait: "5 hour at 3%" };
	assert.equal(batteryView(b, 0).energyText, "Claude\u00a0and\u00a0GPT\u00a0models: 100%\u00a0· reset\u00a0unknown\u00a0· waiting:\u00a05\u00a0hour\u00a0at\u00a03%");
	assert.equal(batteryView({ account: "c", weekly: 40, hours: 30, rate: 1 }, 0).batteryText, "40% · 30h", "batteryText stays plain");
});

test("a known weekly level that cannot be spent now still shows, with its reset and why it waits, and its clanker is not available", () => {
	const now = Date.UTC(2026, 11, 9, 12);
	const gated = { account: "agy1", weekly: 40, hours: 50, rate: 0.8, reason: "agy1: 5 hour at 3%", wait: "5 hour at 3%" };
	const empty = { account: "agy1", weekly: 0, hours: 50, rate: 0, reason: "agy1: weekly at 0%", wait: "weekly at 0%" };
	const g = batteryView(gated, now);
	assert.deepEqual([g.batteryLevel, plain(g.energyText), g.batteryText, g.batteryAccount, g.batteryWaiting, g.energyDetail], [40, "40% · resets 2d · waiting: 5 hour at 3%", "40% · 2d · waiting: 5 hour at 3%", "agy1", true, "agy1: 5 hour at 3%"]);
	const e = batteryView(empty, now);
	assert.deepEqual([e.batteryLevel, e.batteryTone, plain(e.energyText), e.gauge], [0, "low", "0% · resets 2d · waiting: weekly at 0%", "[----------]"]);
	assert.equal(plain(batteryView({ ...gated, pool: "Gemini Models", resetUnknown: true }, now).energyText), "Gemini Models: 40% · reset unknown · waiting: 5 hour at 3%");
	assert.equal(batteryView({ account: "agy1", weekly: 40, hours: 50, rate: 0.8 }, now).batteryWaiting, false);
	const rv = clankersView({ hosts: [], roster: [
		{ card: { slug: "gyro", name: "Gyro", host: "kit", harness: "agy", problems: [] }, status: "idle", battery: gated },
		{ card: { slug: "nova", name: "Nova", host: "kit", harness: "agy", problems: [] }, status: "idle", battery: empty },
		{ card: { slug: "bolt", name: "Bolt", host: "kit", harness: "claude", problems: [] }, status: "idle", battery: { account: "claude1", weekly: 70, hours: 20, rate: 3.5 } },
	] }, now);
	assert.deepEqual(rv.cards.map((c) => [c.slug, c.available, c.batteryLevel]), [["gyro", false, 40], ["nova", false, 0], ["bolt", true, 70]]);
});

test("a task's page names who works it, what it waits on, and draws its Dialog by who wrote each entry", () => {
	const t = task("id:ask", {
		title: "Hand off", state: "LOOK", host: "cog", review: "agent", scheduled: "<2026-11-22 Sun 09:00>", path: ["Parent"],
		sessions: ["herdr:kit/pi:a@t1", "herdr:cog/claude:b@t2"], headline: { text: "Kit or cog?", state: "LOOK" }, asked: "[2026-11-21 Sat 01:00]",
		dialog: [{ who: "Dispatcher", at: "[2026-11-18 Wed 14:02]", text: "started claude on cog" }, { who: "Agent", at: "[2026-11-18 Wed 15:40]", text: "Kit or cog?" }, { who: "June", at: "[2026-11-18 Wed 15:41]", text: "It's yours." }, { who: "Alex", at: "[2026-11-19 Thu]", text: "Thinking." }],
	});
	const d = taskDetail(t, "Alex", "2026-11-21");
	assert.equal(d.facts, "Claude on cog · scheduled tomorrow 09:00 · agent review");
	assert.equal(d.herdr, "herdr:cog/claude:b@t2");
	assert.equal(d.emacs, "file:~/org/projects/demo/demo.org::7");
	assert.equal(d.path, "Parent");
	assert.equal(d.asked, true);
	assert.deepEqual(d.dialog.map((e) => [e.kind, e.at]), [["dispatcher", "Nov 18 14:02"], ["agent", "Nov 18 15:40"], ["june", "Nov 18 15:41"], ["user", "Nov 19"]]);
	assert.equal(taskDetail(undefined, "Alex", ""), null);
	assert.equal(dialogKind("Pi", "Alex"), "agent");
	const sat = new Date(2026, 10, 21, 8, 0).getTime();
	assert.equal(taskDetail(t, "Alex", "2026-11-21", sat).starts, "tomorrow 09:00", "a schedule still ahead is when it would start");
	assert.equal(startsAt(task("x", { scheduled: "<2026-11-21 Sat 07:30>" }), "2026-11-21", sat), "now");
	assert.equal(startsAt(task("x", { scheduled: "<2026-11-21 Sat 9:30>" }), "2026-11-21", sat), "today 9:30");
	assert.equal(startsAt(task("x"), "2026-11-21", sat), "now");
	assert.deepEqual([d.host, d.agent, d.protected, d.file], ["cog", "claude", false, "projects/demo/demo.org"]);
	assert.equal(stampShort("nonsense"), "");
});

test("the floor's composer answers the session: a live one directly, a question or an ended one by handing the task back", () => {
	const S = "0a1b2c3d-0000-4000-8000-000000000001";
	const live = [{ host: "kit", terminal: "t2", agent: "claude", session: S, taskKey: "id:t", status: "idle", changedAt: 1 }];
	const plan = (extra, workers) => taskDetail(task("id:t", { agent: "pax", host: "kit", sessions: [`herdr:kit/claude:${S}@t2`], ...extra }), "Alex", "2026-11-21", 0, undefined, workers ?? []).answer;
	assert.deepEqual(plan({ state: "LOOK" }, live), { how: "say", who: "", hint: "" });
	assert.equal(plan({ state: "WORK" }, live).how, "say");
	// Typing at a worker that asked would leave the question standing, so the dispatcher types it and takes the task back.
	assert.deepEqual(plan({ state: "LOOK", asked: "[2026-11-21 Sat 01:00]" }, live), { how: "resume", who: "pax", hint: "Sending hands the task back to Pax on kit." });
	for (const state of ["TODO", "LOOK", "HOLD"]) assert.equal(plan({ state }).how, "resume", state);
	// A failed launch asks with no session; an interactive session's link names the agent and host the task does not.
	assert.equal(plan({ state: "LOOK", sessions: [], asked: "[2026-11-21 Sat 01:00]" }).how, "resume");
	assert.match(plan({ state: "LOOK", agent: undefined, host: undefined }).hint, /back to Claude on kit\.$/);
	// Nothing to answer, or a state that takes no handoff: kept, and nothing runs.
	assert.equal(plan({ state: "TODO", sessions: [] }).how, "note");
	for (const [state, says] of [["AUTO", /pax reads it when it starts/], ["WORK", /session has ended/], ["DONE", /done/]]) { const p = plan({ state }); assert.equal(p.how, "note"); assert.match(p.hint, says); }
	assert.equal(plan({ state: "LOOK", protected: true }).how, "note");
	// A resume on its way has settled the question.
	const sent = taskDetail(task("id:t", { state: "LOOK", agent: "pax", host: "kit", asked: "[2026-11-21 Sat 01:00]", dialog: [{ who: "Pax", text: "A or B?" }] }), "Alex", "2026-11-21", 0, { change: { action: "reply", text: "B", resume: true } });
	assert.deepEqual([sent.asked, sent.ask, sent.state, sent.waiting], [false, "", "AUTO", ["1"]]);
});

test("the user's unread words stand by the composer, and a dispatcher that gave up is what asks", () => {
	const said = [{ who: "Alex", text: "Go." }, { who: "Pax", text: "Done." }, { who: "Alex", text: "One more." }, { who: "Alex", text: "Resumed with pax on kit from June's board." }];
	const of = (state, dialog, extra) => taskDetail(task("id:t", { state, dialog, ...extra }), "Alex", "2026-11-21");
	assert.deepEqual(of("AUTO", said).waiting, ["2"]);
	assert.deepEqual(of("WORK", said).waiting, []);
	assert.deepEqual(of("DONE", said).waiting, []);
	assert.deepEqual(of("LOOK", said.slice(0, 2)).waiting, []);
	assert.deepEqual(of("WORK", said.slice(0, 2).concat([{ who: "Alex", text: "Now", sending: true }])).waiting, ["2"]);
	assert.equal(of("LOOK", [{ who: "Pax", text: "Started." }, { who: "Dispatcher", text: "No longer running." }], { asked: "[2026-11-21 Sat 01:00]" }).ask, "1");
});

test("a page follows its task when the dispatcher gives it an ID", () => {
	const claimed = task("id:new", { title: "Set up forwarding", path: ["Clinic"], file: "projects/c/c.org" });
	const tasks = { "id:new": claimed, "id:other": task("id:other") };
	assert.equal(findTask(tasks, "id:new"), claimed);
	assert.equal(findTask(tasks, "projects/c/c.org::*Clinic/Set up forwarding"), claimed);
	assert.equal(findTask(tasks, "projects/c/c.org::*Gone"), null);
	assert.equal(findTask(null, "x"), null);
});

test("dates are named so they cannot be read as the wrong week", () => {
	const today = "2026-11-21";
	assert.deepEqual(["2026-11-21", "2026-11-22", "2026-11-20", "2026-11-23", "2026-11-27", "2026-11-28", "2026-11-16", "2027-01-04"].map((d) => dayWord(d, today)),
		["today", "tomorrow", "yesterday", "Mon", "Fri", "Nov 28", "Nov 16", "Jan 4 2027"]);
	assert.equal(startOf("<2026-11-16 Mon>", today), "Nov 16", "last Monday is not this Monday");
	assert.equal(startOf("<2026-11-23 Mon 09:00>", today), "Mon 09:00");
});

test("a picker starts from a task's date, offers quick days, and writes what org-edit reads", () => {
	assert.deepEqual(pickerStart("<2026-11-23 Mon 9:00 ++1w>", "2026-11-21"), { date: "2026-11-23", time: "09:00" });
	assert.deepEqual(pickerStart(undefined, "2026-11-21"), { date: "2026-11-21", time: "" });
	assert.deepEqual(quickDays("2026-11-21").map((q) => [q.label, q.date]), [["today", "2026-11-21"], ["tomorrow", "2026-11-22"], ["Mon", "2026-11-23"], ["in a week", "2026-11-28"]]);
	assert.deepEqual(quickDays("2026-11-22").map((q) => q.label), ["today", "tomorrow", "in a week"], "on Sunday, tomorrow is Monday");
	const nov = monthDays(2026, 11, "2026-11-21");
	assert.equal(nov.title, "Nov 2026");
	assert.equal(nov.weeks[0][0].date, "2026-11-01", "November 2026 starts on a Sunday");
	assert.deepEqual(nov.weeks[2].filter((d) => d.today).map((d) => d.date), ["2026-11-21"]);
	assert.equal(nov.weeks[0][0].past, true);
	assert.ok(nov.weeks.every((w) => w.length === 7));
	assert.equal(stampOf("2026-11-23 9:00"), "<2026-11-23 Mon 09:00>");
	assert.equal(stampOf("2026-11-23"), "<2026-11-23 Mon>");
	assert.equal(stampOf("fri"), undefined);
});

test("a weekday-free stamp's time or range is read as its time, not taken for the weekday", () => {
	// Org accepts a stamp with no weekday; its time must reach the picker, the start words and a day-only edit.
	const today = "2026-12-07";
	assert.deepEqual(pickerStart("<2026-12-08 09:00-10:30 +1y -2d>", today), { date: "2026-12-08", time: "09:00" });
	assert.deepEqual(pickerStart("<2026-12-15 09:00-10:30 -3d>", today), { date: "2026-12-15", time: "09:00" });
	assert.deepEqual(pickerStart("<2026-12-08 9:00>", today), { date: "2026-12-08", time: "09:00" });
	assert.deepEqual(pickerStart("<2026-12-08 +1w --2d>", today), { date: "2026-12-08", time: "" }, "a cookie is not a time");
	assert.deepEqual(pickerStart("<2026-12-08>", today), { date: "2026-12-08", time: "" });
	assert.deepEqual(pickerStart("<2026-12-08 Tue 09:00-10:30>", today), { date: "2026-12-08", time: "09:00" }, "with a weekday as before");
	assert.equal(startOf("<2026-12-08 09:00-10:30 +1y -2d>", today), "tomorrow 09:00");
	assert.equal(stampShort("<2026-12-15 09:00-10:30 -3d>"), "Dec 15 09:00");
	assert.equal(startsAt({ scheduled: "<2026-12-08 09:00>" }, today, Date.parse("2026-12-01T00:00:00Z")), "tomorrow 09:00");
	assert.equal(startsAt({ scheduled: "<2026-12-08 09:00>" }, today, Date.parse("2026-12-10T00:00:00Z")), "now");
	const task = { key: "k", title: "T", scheduled: "<2026-12-08 09:00-10:30 +1y -2d>", deadline: "<2026-12-15 09:00-10:30 -3d>" };
	const d = taskDetail(task, "Jon", today, 0);
	assert.deepEqual([d.scheduled, d.deadline], [{ date: "2026-12-08", time: "09:00" }, { date: "2026-12-15", time: "09:00" }]);
	// A day-only edit sends the stored time with the new day, and the page shows what org-edit keeps.
	const when = `2026-12-09 ${d.scheduled.time}`;
	assert.equal(pendingTask(task, { action: "schedule", when }).scheduled, "<2026-12-09 Wed 09:00-10:30 +1y -2d>");
	assert.equal(pendingTask(task, { action: "deadline", when: `2026-12-16 ${d.deadline.time}` }).deadline, "<2026-12-16 Wed 09:00-10:30 -3d>");
});

test("an edit on its way shows as made, and the page takes no other until it lands", () => {
	const t = task("id:p", { title: "Party", state: "TODO", scheduled: "<2026-11-22 Sun 15:00 ++1w>", dialog: [] });
	assert.equal(pendingTask(t, { action: "state", state: "DONE" }).state, "DONE");
	const handed = pendingTask(t, { action: "assign", agent: "pi", host: "cog", when: "2026-11-23 09:00" });
	// The start keeps the stamp's repeater, as org-edit schedule writes it.
	assert.deepEqual([handed.state, handed.agent, handed.host, handed.scheduled], ["AUTO", "pi", "cog", "<2026-11-23 Mon 09:00 ++1w>"]);
	assert.equal(pendingTask(t, { action: "deadline", when: "none" }).deadline, undefined);
	const replied = taskDetail(t, "Alex", "2026-11-21", 0, { change: { action: "reply", text: "On it", resume: true } });
	assert.deepEqual([replied.state, replied.busy, replied.dialog[0].who, replied.dialog[0].at], ["AUTO", true, "Alex", "sending…"]);
	assert.equal(taskDetail(t, "Alex", "2026-11-21", 0).busy, false);
	// A reply's files show by name, as org-edit lists them: the desktop's own files, or the phone's names alone.
	const withFiles = taskDetail(t, "Alex", "2026-11-21", 0, { change: { action: "reply", text: "See these", files: [{ name: "shot.jpg", mimeType: "image/jpeg", data: "AAAA" }] } });
	assert.equal(withFiles.dialog[0].text, "See these\nAttached: shot.jpg");
	const filesOnly = taskDetail(t, "Alex", "2026-11-21", 0, { change: { action: "reply", text: "", filesRef: "files:x", fileNames: ["a.pdf", "b.txt"] } });
	assert.equal(filesOnly.dialog[0].text, "Attached: a.pdf, b.txt");
	const agenda = { generatedAt: 0, today: "2026-11-21", overdue: [{ task: "id:p", type: "deadline", date: "2026-11-20" }], days: [{ date: "2026-11-21", entries: [] }], tasks: { "id:p": t }, counts: {}, projects: [] };
	assert.equal(deskView(agenda, { pending: { "id:p": { change: { action: "state", state: "DONE" } } } }).sections[0].rows[0].state, "DONE");
	assert.equal(agenda.tasks["id:p"].state, "TODO", "the board itself is left as the daemon sent it");
	assert.deepEqual(stateRows(agenda, "LOOK", { "id:p": { change: { action: "state", state: "LOOK" } } }).map((r) => r.key), ["id:p"]);
	const agents = { generatedAt: 0, user: "Alex", hosts: [], workers: [], needs: [{ level: 2, kind: "review", task: "id:p" }], queued: [], reviewing: [], recent: [], tasks: { "id:p": { ...t, state: "LOOK" } } };
	assert.equal(agentsView(agents, 0, "2026-11-21", "Alex").needs.length, 1);
	assert.equal(agentsView(agents, 0, "2026-11-21", "Alex", { seen: ["id:p"] }).needs.length, 0, "a review opened is seen at once");
});

test("the desk's open lens lists tasks by state, dated or not, newest-touched projects first, with the rest a pick away", () => {
	const tasks = {};
	const add = (key, extra) => { tasks[key] = task(key, extra); };
	for (let i = 0; i < 7; i++) add(`old${i}`, { state: "TODO", file: "old.org", line: i, project: "Old" });
	add("new", { state: "TODO", file: "new.org", line: 3, project: "Uptime" });
	add("dated", { state: "TODO", file: "new.org", line: 9, project: "Uptime", deadline: "<2026-11-20 Fri>", scheduled: "<2026-11-23 Mon 09:00>" });
	add("work", { state: "WORK", file: "old.org", line: 20, project: "Old" });
	add("queued", { state: "AUTO", file: "old.org", line: 30, project: "Old", agent: "pi", host: "bot", scheduled: "<2026-11-22 Sun 04:30>" });
	add("waiting", { state: "AUTO", file: "old.org", line: 31, project: "Old", agent: "claude", host: "kit", dependency: { kind: "waiting", reason: "the floor" } });
	add("done1", { state: "DONE", file: "old.org", line: 40, project: "Old", closed: "[2026-11-19 Thu 10:00]" });
	add("done2", { state: "DONE", file: "new.org", line: 41, project: "Uptime", closed: "[2026-11-21 Sat 08:00]" });
	const agenda = { generatedAt: 0, today: "2026-11-21", overdue: [], days: [{ date: "2026-11-21", entries: [] }], tasks, counts: {},
		projects: [{ file: "old.org", title: "Old", counts: {}, changed: 100 }, { file: "new.org", title: "Uptime", counts: {}, changed: 900 }] };
	const v = deskView(agenda, { lens: "tasks", now: new Date(2026, 10, 21, 10, 0).getTime() });
	assert.deepEqual(v.sections.map((s) => [s.label, s.rows.length, s.more, s.pick]), [["TO DO · 9", 3, "all 9 ›", "key:TODO"], ["QUEUED · 2", 2, "", ""], ["IN PROGRESS · 1", 1, "", ""], ["DONE THIS WEEK · 2", 2, "", ""]], "empty states are left out, the rest in Jon's order");
	assert.deepEqual(v.rail.map((c) => [c.id, c.state, c.word, c.big]), [["key:NONE", "", "note", "0"], ["key:TODO", "TODO", "todo", "9"], ["key:AUTO", "AUTO", "auto", "2"], ["key:WORK", "WORK", "work", "1"], ["key:LOOK", "LOOK", "look", "0"], ["key:HOLD", "HOLD", "hold", "0"], ["key:DONE", "DONE", "done", "2"]]);
	assert.equal(v.queued, 2);
	assert.deepEqual(v.sections[1].rows.map((r) => [r.key, r.meta, r.lead]), [["queued", "Old · Pi on bot", "tomorrow 04:30"], ["waiting", "Old · Claude on kit · waits on the floor", ""]], "queued: who, and when or what it waits on");
	assert.deepEqual(v.sections[3].rows.map((r) => [r.key, r.meta, r.lead]), [["done2", "Uptime", "2 h ago"], ["done1", "Old", "2 days ago"]], "done: the last first, with how long ago");
	assert.deepEqual(v.sections[0].rows.map((r) => r.key), ["new", "dated", "old0"], "a file just changed comes first, in its own order");
	assert.equal(v.sections[0].rows[0].meta, "Uptime", "a task without dates says only its project");
	assert.equal(v.sections[0].rows[1].meta, "Uptime · due yesterday · scheduled Mon 09:00");
	assert.equal(v.sections[0].rows[1].overdue, true);
	const todo = deskView(agenda, { lens: "tasks", state: "TODO" });
	assert.deepEqual(todo.sections.map((s) => [s.label, s.rows.length, s.more]), [["TO DO · 9", 9, ""]], "a state picked shows all of it alone");
	assert.equal(todo.rail[1].on, true);
	assert.deepEqual(deskView(agenda, { lens: "tasks", pending: { new: { change: { action: "state", state: "WORK" } } } }).sections.map((s) => s.label), ["TO DO · 8", "QUEUED · 2", "IN PROGRESS · 2", "DONE THIS WEEK · 2"], "an edit on its way moves its row");
	// Where the daemon archives, ARCHIVED ends the lens, a pick away; picked, the archived tasks the daemon sent.
	const now = new Date(2026, 10, 21, 10, 0).getTime();
	const shelf = deskView(agenda, { lens: "tasks", archive: true, now });
	assert.deepEqual(shelf.sections.at(-1), { id: "archived", label: "ARCHIVED", alert: false, more: "show ›", pick: "key:ARCHIVED", rows: [] });
	assert.equal(deskView(agenda, { lens: "tasks", archive: true, state: "TODO" }).sections.some((s) => s.id === "archived"), false, "not under another pick");
	const asking = deskView(agenda, { lens: "tasks", archive: true, state: "ARCHIVED", archived: null, now });
	assert.deepEqual(asking.sections.map((s) => [s.label, s.more, s.rows.length]), [["ARCHIVED", "looking…", 0]]);
	assert.ok(asking.rail.every((c) => !c.on));
	const archived = [{ file: "projects/site/archive.org", line: 2, heading: "id:a1", state: "DONE", title: "Ship the page", from: "projects/site/site.org", category: "site", project: "Site", archivedAt: now - 3 * 86400000 }];
	const shown = deskView(agenda, { lens: "tasks", archive: true, state: "ARCHIVED", archived, now }).sections;
	assert.deepEqual(shown.map((s) => [s.label, s.more, s.pick]), [["ARCHIVED · 1", "close", "key:ARCHIVED"]]);
	assert.deepEqual(shown[0].rows[0], { key: "archived|projects/site/archive.org|2", task: "", state: "DONE", showKey: true, title: "Ship the page", meta: "Site", lead: "3 days ago",
		link: "file:~/org/projects/site/archive.org::2", restore: { file: "projects/site/archive.org", heading: "id:a1" } }, "it opens in Emacs and restores by how org-edit names it");
	// Where it has a trash, TRASH follows ARCHIVED; picked, the deleted tasks, never the archived list still held.
	assert.deepEqual(deskView(agenda, { lens: "tasks", archive: true, trash: true, now }).sections.slice(-2).map((s) => [s.id, s.label, s.pick]), [["archived", "ARCHIVED", "key:ARCHIVED"], ["trash", "TRASH", "key:TRASH"]]);
	assert.deepEqual(deskView(agenda, { lens: "tasks", archive: true, trash: true, state: "TRASH", archived, shelf: "archive", now }).sections.map((s) => [s.label, s.more]), [["TRASH", "looking…"]]);
	const trashed = [{ ...archived[0], file: "projects/site/trash.org", state: "TODO", title: "Duplicate" }];
	const bin = deskView(agenda, { lens: "tasks", trash: true, state: "TRASH", archived: trashed, shelf: "trash", now }).sections;
	assert.deepEqual(bin.map((s) => [s.id, s.label, s.pick]), [["trash", "TRASH · 1", "key:TRASH"]]);
	assert.deepEqual([bin[0].rows[0].key, bin[0].rows[0].state, bin[0].rows[0].restore], ["trash|projects/site/trash.org|2", "TODO", { file: "projects/site/trash.org", heading: "id:a1" }]);
});

test("a task repeating every day has a row on each day, each with its own key", () => {
	const daily = task("id:mail", { title: "Check school mail", state: "AUTO", scheduled: "<2026-11-22 Sun 04:30 ++1d>" });
	const entry = { task: "id:mail", type: "scheduled", time: "04:30", date: "2026-11-22" };
	const agenda = { generatedAt: 0, today: "2026-11-21", overdue: [], tasks: { "id:mail": daily }, counts: {}, projects: [],
		days: [{ date: "2026-11-21", entries: [] }, { date: "2026-11-22", entries: [entry] }, { date: "2026-11-23", entries: [entry] }, { date: "2026-11-24", entries: [entry] }] };
	const days = deskView(agenda).sections.filter((s) => s.id.indexOf("day|") === 0 && s.rows.length > 0);
	assert.deepEqual(days.map((s) => s.label), ["TOMORROW · SUN NOV 22", "MON NOV 23", "TUE NOV 24"]);
	assert.equal(new Set(days.map((s) => s.id + s.rows[0].key)).size, 3);
});

test("taps while an edit is on its way queue behind it, the same kind settling on the last", async () => {
	const { enqueue, nextQueued, applyEntry } = await import("../desktop/board.mjs");
	let q = enqueue([], { action: "state", state: "TODO" });
	q = enqueue(q, { action: "state", state: "WORK" });
	q = enqueue(q, { action: "reply", text: "a" });
	q = enqueue(q, { action: "reply", text: "b" });
	assert.deepEqual(q.map((c) => c.state ?? c.text), ["WORK", "a", "b"]);
	assert.deepEqual(nextQueued({ action: "state", state: "WORK" }, [{ action: "state", state: "WORK" }]), [], "back where it already is: nothing to send");
	assert.deepEqual(nextQueued({ action: "state", state: "WORK" }, [{ action: "state", state: "DONE" }]).map((c) => c.state), ["DONE"]);
	const t = task("id:x", { state: "TODO", dialog: [] });
	const shown = applyEntry(t, { applied: [{ action: "state", state: "WORK" }], change: { action: "title", title: "New" }, queue: [{ action: "state", state: "DONE" }] }, "Alex");
	assert.deepEqual([shown.state, shown.title, shown.pending], ["DONE", "New", true]);
	assert.equal(applyEntry(t, { change: { action: "state", state: "LOOK" }, done: true }).pending, false);
});

test("the boards show the week of an agenda that carries a fortnight, for the phone's widget", () => {
	const days = [];
	for (let i = 0; i < 14; i++) days.push({ date: `2026-11-${String(21 + i).padStart(2, "0")}`.replace("2026-11-31", "2026-12-01").replace("2026-11-32", "2026-12-02").replace("2026-11-33", "2026-12-03").replace("2026-11-34", "2026-12-04"), entries: [{ task: "id:e", type: "timestamp", date: "x" }] });
	const agenda = { generatedAt: 0, today: "2026-11-21", overdue: [], days, tasks: { "id:e": task("id:e", { title: "Every day" }) }, counts: {}, projects: [] };
	const v = deskView(agenda);
	assert.equal(v.sections.filter((s) => s.id.indexOf("day|") === 0).length, 7, "today through six days on");
	assert.equal(v.rail.length, 7);
});

test("a task's page offers the states its state flows to, and a protected file's only TODO and DONE", async () => {
	const { nextStates } = await import("../desktop/board.mjs");
	// "" is no state: TODO, HOLD and DONE go back to none, and a plain heading takes them.
	assert.deepEqual(nextStates("TODO"), ["", "AUTO", "WORK", "HOLD", "DONE"]);
	assert.deepEqual(nextStates("WORK"), ["TODO", "LOOK", "HOLD", "DONE"]);
	assert.deepEqual(nextStates("LOOK"), ["TODO", "AUTO", "WORK", "HOLD", "DONE"]);
	assert.deepEqual(nextStates("AUTO"), ["TODO", "HOLD", "DONE"]);
	assert.deepEqual(nextStates("HOLD"), ["", "TODO", "AUTO", "WORK", "DONE"]);
	assert.deepEqual(nextStates("DONE"), ["", "TODO"]);
	assert.deepEqual([nextStates("TODO", true), nextStates("DONE", true), nextStates("", true), nextStates("")], [["DONE"], ["TODO"], [], ["TODO", "HOLD", "DONE"]]);
	assert.deepEqual(taskDetail(task("id:x", { state: "HOLD" }), "Alex", "2026-11-21").next, ["", "TODO", "AUTO", "WORK", "DONE"]);
	assert.equal(taskDetail(task("id:4f2a9c00-1111", { id: "4f2a9c00-1111" }), "Alex", "2026-11-21").id, "4f2a9c00-1111", "the page has the full ID the short number copies");
});

test("clanker card words: resets, loadouts, ticket numbers", () => {
	assert.deepEqual([resetIn(0.4), resetIn(0.001), resetIn(1), resetIn(47), resetIn(72), resetIn(undefined)], ["24m", "1m", "1h", "47h", "3d", ""]);
	assert.equal(loadout("claude", "claude-opus-5-5", "high"), "opus-5-5 · high");
	assert.equal(loadout("pi", "gpt-6.2-sol", ""), "gpt-6.2-sol");
	assert.equal(ticketNo("id:4f2a9c00-1111"), "4F2A");
	assert.match(ticketNo("projects/demo.org::*A/B"), /^[0-9A-F]{4}$/);
	assert.equal(ticketNo("projects/demo.org::*A/B"), ticketNo("projects/demo.org::*A/B"));
});

test("a Dialog entry's numbered points become list items, even run together on one line", () => {
	assert.deepEqual(dialogBlocks("Three things. 1. Which numbers? 2. Menu first (1 Jen, 2 Cori), or not? 3. May I edit it?").map((b) => [b.kind, b.mark, b.text]), [
		["para", "", "Three things."],
		["item", "1.", "Which numbers?"],
		["item", "2.", "Menu first (1 Jen, 2 Cori), or not?"],
		["item", "3.", "May I edit it?"],
	]);
	assert.deepEqual(dialogBlocks("Version 2. of this is fine.\n- one\n* two").map((b) => [b.kind, b.mark, b.text]), [
		["para", "", "Version 2. of this is fine."],
		["item", "•", "one"],
		["item", "•", "two"],
	]);
	assert.deepEqual(dialogBlocks(""), []);
});

test("a task's page leads with the agent's latest entry when it asks", () => {
	const t = task("id:ab12", { state: "LOOK", asked: "[2026-11-21 Sat 01:00]", dialog: [{ who: "Agent", text: "First?" }, { who: "Alex", text: "Yes." }, { who: "Pi", text: "Second?" }, { who: "June", text: "Noted." }] });
	const d = taskDetail(t, "Alex", "2026-11-21");
	assert.equal(d.ask, "2");
	assert.equal(d.ticketNo, "AB12");
	const page = (file) => taskDetail(task("id:x", { file }), "Alex", "2026-11-21").projectFile;
	assert.deepEqual(["projects/demo/demo.org", "areas/house.org", "finance/finance.org", "todo.org", "feeds/asana.org", ""].map(page),
		["projects/demo/demo.org", "areas/house.org", "finance/finance.org", "", "", ""], "only a project, area or finance file has a page to open");
	assert.equal(taskDetail(task("id:x", { dialog: [{ who: "Agent", text: "Done." }] }), "Alex", "2026-11-21").ask, "", "only a task that asks leads with a question");
});

test("an edit's undo returns the task to how the board showed it, a queued task to its clanker", () => {
	assert.deepEqual(undoOf({ action: "state", state: "DONE" }, task("x", { state: "WORK" })), { action: "state", state: "WORK", undo: true, expect: "DONE" });
	assert.deepEqual(undoOf({ action: "state", state: "TODO" }, task("x", { state: "AUTO", agent: "pi", host: "kit" })), { action: "assign", agent: "pi", host: "kit", undo: true });
	assert.equal(undoOf({ action: "state", state: "DONE" }, task("x", { state: "AUTO", agent: "pi", host: "kit" })), null, "done is not put back to the queue");
	assert.equal(undoOf({ action: "state", state: "TODO" }, task("x", { state: "AUTO" })), null, "a queued task with no clanker named has none to return to");
	assert.deepEqual(undoOf({ action: "assign", agent: "bolt", host: "kit" }, task("x", { state: "TODO" })), { action: "state", state: "TODO", undo: true, expect: "AUTO" });
	assert.equal(undoOf({ action: "reply", text: "x" }, task("x", { state: "TODO" })), null);
	assert.deepEqual(undoOf({ action: "state", state: "TODO" }, task("x", { state: undefined })), { action: "state", state: "", undo: true, expect: "TODO" }, "a plain heading's new state goes back to none");
	assert.deepEqual(undoOf({ action: "state", state: "" }, task("x", { state: "HOLD" })), { action: "state", state: "HOLD", undo: true, expect: "NONE" });
});

test("a change is kept with what puts it back and what makes it again, unless the task has moved on", () => {
	const of = (change, more) => actOf(change, task("id:x", { title: "Fix it", state: "LOOK", file: "projects/june.org", id: "x", ...more }), "id:x", 7);
	const done = of({ action: "state", state: "DONE" });
	assert.deepEqual([done.id, done.key, done.title, done.did, done.was, done.now], [7, "id:x", "Fix it", "DONE", "LOOK", "DONE"]);
	assert.deepEqual(revertEdit(done, false), { action: "state", state: "LOOK", undo: true, expect: "DONE" });
	assert.deepEqual(revertEdit(done, true), { action: "state", state: "DONE", expect: "LOOK", again: true, undo: true });
	assert.deepEqual(["DONE", "LOOK", "WORK"].map((state) => canRevert(done, { state }, false)), ["go", "there", "moved"]);
	assert.deepEqual(["DONE", "LOOK", "WORK"].map((state) => canRevert(done, { state }, true)), ["there", "go", "moved"]);
	assert.equal(canRevert(done, null, false), "moved");
	// Closed while June had it in WORK for its agent's turn: back is to the state it had.
	assert.deepEqual([undoOf({ action: "state", state: "DONE" }, { state: "WORK", liveFrom: "LOOK [2026-12-14 Mon]" }).state, actOf({ action: "state", state: "DONE" }, { title: "T", state: "WORK", liveFrom: "LOOK" }, "k", 6).was], ["LOOK", "LOOK"]);
	// The phone asks for both at once, with what is on its way drawn in (Acts.kt).
	const sent = { applied: [], change: { action: "state", state: "DONE" }, queue: [], done: false };
	const shown = { key: "k", title: "T", state: "LOOK" };
	assert.deepEqual(Board.revertNow(Board.actNow(sent.change, shown, null, "k", 4), shown, sent, false), { can: "go", edit: { action: "state", state: "LOOK", undo: true, expect: "DONE" } });
	assert.equal(Board.actNow({ action: "state", state: "WORK" }, shown, sent, "k", 5).was, "DONE");
	// A handoff until a worker takes it.
	const hand = of({ action: "assign", agent: "pax", host: "kit" });
	assert.deepEqual([hand.did, canRevert(hand, { state: "AUTO" }, false), canRevert(hand, { state: "WORK" }, false)], ["handed to pax", "go", "moved"]);
	// Dates go back whole, their time, range and repeater with them, whatever the weekday is called.
	const due = of({ action: "deadline", when: "2026-12-18" }, { deadline: "<2026-12-14 Mon 09:00-10:30 +1w -2d>" });
	assert.equal(due.did, "due 2026-12-18");
	assert.deepEqual(due.undo, { action: "deadline", when: "2026-12-14 09:00-10:30 +1w -2d", stamp: "<2026-12-14 Mon 09:00-10:30 +1w -2d>", undo: true });
	assert.equal(canRevert(due, { deadline: "<2026-12-18 Fri +1w -2d>" }, false), "go");
	assert.equal(canRevert(due, { deadline: "<2026-12-20 Sun +1w -2d>" }, false), "moved");
	assert.equal(applyEntry({ deadline: "<2026-12-18 Fri +1w -2d>" }, { change: due.undo }, "").deadline, "<2026-12-14 Mon 09:00-10:30 +1w -2d>");
	const first = of({ action: "schedule", when: "2026-12-18 09:00" });
	assert.deepEqual([first.undo.when, first.was, first.now], ["none", "", "<2026-12-18 Fri 09:00>"]);
	assert.equal(of({ action: "schedule", when: "none" }, { scheduled: "<2026-12-14 Mon .+1d/3d>" }), null, "a habit's span, which org-edit does not take");
	assert.equal(of({ action: "schedule", when: "2026-12-18 09:00" }, { state: "AUTO" }), null, "a queued start cannot be cleared");
	assert.equal(of({ action: "state", state: "DONE" }, { scheduled: "<2026-12-14 Mon +1w>" }), null, "finishing a repeating task moves it on");
	// A tick, unless its children half ticked it; the star; an archived task; never a reply, nor an undo itself.
	const tick = { action: "checkbox", line: 4, text: "Save", checked: true, revision: "r" };
	assert.deepEqual(of(tick).undo, { ...tick, checked: false, undo: true });
	assert.equal(of({ ...tick, partial: true }), null);
	assert.deepEqual(of({ action: "watch", on: true }).undo, { action: "watch", on: false, undo: true });
	assert.deepEqual(of({ action: "archive" }, { state: "DONE" }).undo, { action: "restore", file: "projects/archive.org", heading: "id:x", undo: true });
	assert.deepEqual(of({ action: "trash" }, { state: "TODO" }).undo, { action: "restore", file: "projects/trash.org", heading: "id:x", undo: true }, "a deleted task comes back from the trash");
	assert.equal(of({ action: "trash" }, { state: "TODO" }).did, "deleted");
	assert.equal(of({ action: "reply", text: "x" }), null);
	assert.equal(of(done.undo), null);
});

test("a quota that could not be read says so, rather than reading as empty", () => {
	assert.equal(quotaWhy("claude1: claude1: usage endpoint rate limited; claude2: claude2: usage endpoint rate limited"), "quota unread (rate limited)");
	assert.equal(quotaWhy("quota is read on cog"), "quota read on cog");
	assert.equal(quotaWhy("no claude login here"), "no claude login here");
	assert.equal(quotaWhy(""), "quota unread");
	const rv = clankersView({ hosts: [], roster: [{ card: { slug: "bolt", name: "Bolt", host: "kit", harness: "claude", problems: [] }, status: "idle", battery: { reason: "claude1: claude1: usage endpoint rate limited" } }] });
	assert.deepEqual([rv.cards[0].batteryTone, plain(rv.cards[0].energyText), rv.cards[0].energyDetail], ["unknown", "quota unread (rate limited)", "claude1: usage endpoint rate limited"]);
});

test("a quota level kept from the last good read is greyed and says how old it is", () => {
	const now = Date.UTC(2026, 10, 23, 12);
	const rv = clankersView({ hosts: [], roster: [{ card: { slug: "bolt", name: "Bolt", host: "kit", harness: "claude", problems: [] }, status: "idle", battery: { account: "claude1", weekly: 4, hours: 0.4, rate: 1, stale: true, fetched: now / 1000 - 720 } }] }, now);
	assert.deepEqual([rv.cards[0].batteryLevel, rv.cards[0].batteryTone, plain(rv.cards[0].energyText), rv.cards[0].batteryStale], [4, "stale", "4% · read 12 min ago", true]);
});

test("board harness colours and roster list come from shared/harnesses.mjs", () => {
	assert.deepEqual(CLANKER_HARNESSES, LAUNCHABLE_HARNESSES);
	assert.ok(!CLANKER_HARNESSES.includes("opencode"), "a clanker cannot be given a harness the dispatcher does not start");
	assert.deepEqual(colours().harnessTones, HARNESS_TONES);
	assert.equal(colours().aliases.antigravity, "agy");
	for (const name of HARNESS_NAMES) {
		assert.deepEqual(HARNESS[name], { eye: HARNESS_TABLE[name].colours.eye, band: HARNESS_TABLE[name].colours.band });
		assert.equal(HARNESS_TONES.paper[name], HARNESS_TABLE[name].colours.paper);
		assert.equal(HARNESS_TONES.neon[name], HARNESS_TABLE[name].colours.neon);
	}
});

test("agentsView names a worker by its clanker from terminal match or rosterAgent even once idle", () => {
	const agents = {
		generatedAt: 0,
		hosts: [{ host: "kit", ok: true }],
		workers: [
			{ host: "kit", terminal: "t2", agent: "claude", status: "working", cwd: "/w", rosterAgent: "bolt" },
			{ host: "kit", terminal: "t9", agent: "codex", status: "idle", cwd: "/w", rosterAgent: "rivet" },
		],
		needs: [], queued: [], reviewing: [], recent: [], tasks: {},
		roster: [
			{ card: { slug: "bolt", name: "Bolt", host: "kit", harness: "claude", problems: [] }, status: "busy (working)", terminal: "kit/t2" },
			{ card: { slug: "rivet", name: "Rivet", host: "kit", harness: "codex", problems: [] }, status: "idle" },
		],
	};
	const av = agentsView(agents, 0, "2026-11-25", "Alex");
	assert.equal(av.roster[0].stamp, "WORKING");
	assert.equal(av.roster[1].stamp, "");
	assert.equal(av.working[0].name, "Bolt");
	assert.equal(av.working[0].where, "Bolt · claude · kit/t2");
	assert.equal(av.idle[0].name, "Rivet");
	assert.equal(av.idle[0].where, "Rivet · codex · kit/t9");

	agents.workers[1].changedAt = 20;
	agents.workers.push(
		{ host: "kit", terminal: "t3", agent: "pi", status: "idle" },
		{ host: "kit", terminal: "t4", agent: "claude", status: "idle", changedAt: 10 },
		{ host: "kit", terminal: "t5", agent: "pi", status: "idle", changedAt: 30 },
	);
	const recent = agentsView(agents, 40, "2026-11-25", "Alex");
	assert.deepEqual(recent.idle.map(w => w.terminal), ["t5", "t9", "t4", "t3"]);
	assert.deepEqual(recent.rail.rest.map(h => [h.name, h.harness]), [["Pi", "pi"], ["Rivet", "codex"], ["Claude", "claude"]]);
});

test("roster host choices use board data and an empty board leaves the host unnamed", () => {
	assert.deepEqual(clankersView({ dispatch: { hosts: ["ridge"] }, hosts: [{ host: "relay" }], roster: [{ card: { host: "archive" } }] }, 0).hosts, ["ridge", "relay", "archive"]);
	assert.deepEqual(clankersView({}, 0).hosts, []);
	assert.deepEqual(agentsView(null, 0).clankerHosts, []);
});

test("a daemon's scheduled epoch wins over the desktop or phone's local clock", () => {
	const task = { scheduled: "<2026-11-07 Sat 09:30>", scheduledAt: Date.parse("2026-11-07T00:30:00Z") };
	assert.notEqual(startsAt(task, "2026-11-07", task.scheduledAt - 1), "now");
	assert.equal(startsAt(task, "2026-11-07", task.scheduledAt), "now");
	const edited = pendingTask(task, { action: "schedule", when: "2026-12-01" }, "Alex");
	assert.equal(edited.scheduledAt, undefined);
	assert.notEqual(startsAt(edited, "2026-11-07", task.scheduledAt), "now");
});

test("a page names the clanker a task names, not the harness its session ran, and says how old its question is", () => {
	const t = task("id:pax", {
		title: "Stage 3", state: "LOOK", host: "kit", agent: "pax", sessions: ["herdr:kit/claude:b@t2"], asked: "[2026-11-29 Sun 23:02]",
		dialog: [{ who: "Pax", at: "[2026-11-29 Sun 23:02]", text: "Biggs or Pax?" }],
	});
	const now = new Date(2026, 11, 4, 21, 0).getTime();
	const d = taskDetail(t, "Alex", "2026-12-04", now);
	assert.deepEqual([d.agent, d.agents, d.harness], ["pax", ["pax"], "claude"], "the harness still colours its notes");
	assert.equal(d.facts, "Pax on kit");
	assert.equal(d.askedAgo, "5 days ago");
	assert.equal(d.ask, "0", "a clanker's signed question leads the page");
	const fallback = taskDetail(task("id:f", { state: "TODO", agent: "bolt pi", host: "kit" }), "Alex", "2026-12-04", now);
	assert.deepEqual([fallback.agent, fallback.agents], ["bolt", ["bolt", "pi"]]);
	const bare = taskDetail(task("id:b", { state: "TODO", agent: "pi", sessions: ["herdr:kit/claude:c@t3"] }), "Alex", "2026-12-04", now);
	assert.deepEqual(bare.agents, ["claude"], "a bare harness task shows what its newest session ran, as before");
	assert.equal(taskDetail(task("id:n", { state: "LOOK" }), "Alex", "2026-12-04", now).askedAgo, "");
	assert.equal(agoWords(now - 3 * 3600_000, now), "3 h ago");
	assert.equal(agoWords(now - 26 * 3600_000, now), "1 day ago");
	assert.equal(pendingTask(t, { action: "reply", text: "Moot now", close: true }).state, "DONE");
});

test("a task an edit just gave an ID is found by the key it had and named by the new one, until the boards read it again", async () => {
	const { movedTask, taskPage } = await import("../desktop/board.mjs");
	const tasks = { "projects/demo/demo.org::*Loose end": { key: "projects/demo/demo.org::*Loose end", file: "projects/demo/demo.org", path: [], title: "Loose end", state: "TODO", tags: [], sessions: [] } };
	const pending = { "id:new": { change: { action: "reply", text: "x" }, done: true, from: "projects/demo/demo.org::*Loose end" } };
	assert.equal(movedTask(tasks, "id:new", pending).key, "id:new");
	const moved = taskPage(tasks, "id:new", pending, "Jon", "2026-12-06", Date.now());
	assert.deepEqual([moved.key, moved.movedFrom], ["id:new", "projects/demo/demo.org::*Loose end"], "the page stays open under the new key, knowing the one it had");
	assert.equal(taskPage(tasks, "projects/demo/demo.org::*Loose end", pending, "Jon", "2026-12-06", Date.now()).movedFrom, undefined, "found by its own key: no move");
	assert.equal(taskPage(tasks, "id:new", {}, "Jon", "2026-12-06", Date.now()), null, "without the edit's note it is not guessed");
	assert.equal(movedTask(tasks, "id:new", { "id:new": { from: "id:new" } }), null);
	assert.equal(tasks["projects/demo/demo.org::*Loose end"].key, "projects/demo/demo.org::*Loose end", "the board's own copy is untouched");
});

test("the boards may read a reply's new ID before its answer comes; the page moves the same way", async () => {
	const { taskPage, replying } = await import("../desktop/board.mjs");
	const outline = "projects/demo/demo.org::*Loose end";
	// The refreshed board already names the heading by its ID; the page still asks by the outline it opened under.
	// Its Dialog holds the reply: the save that gave the ID wrote it.
	const tasks = { "id:new": { key: "id:new", id: "new", file: "projects/demo/demo.org", path: [], title: "Loose end", state: "TODO", tags: [], sessions: [], dialog: [{ who: "Jon", at: "2026-12-06 Sun 13:00", text: "x\nAttached: [[file:data/a.txt][a.txt]]" }] } };
	const sending = { [outline]: { change: { action: "reply", text: "x", files: [{ name: "a.txt" }] }, queue: [], done: false } };
	const page = taskPage(tasks, outline, sending, "Jon", "2026-12-06", Date.now());
	assert.deepEqual([page.key, page.movedFrom], ["id:new", outline], "the same page, moved from the key it opened under");
	assert.equal(page.busy, true, "its answer is still on its way");
	assert.deepEqual(page.dialog.map((e) => e.at), ["Dec 6 13:00"], "the reply the boards read, once, not again as sending");
	// The answer moves the edit to the new key with FROM: still drawn once until it settles.
	const answered = { "id:new": { change: sending[outline].change, queue: [], done: true, from: outline } };
	assert.deepEqual(taskPage(tasks, "id:new", answered, "Jon", "2026-12-06", Date.now()).dialog.length, 1, "answered, still once");
	// The answer first: the boards have the heading only by its outline, without the reply yet, so it shows as sending.
	const before = { [outline]: Object.assign({}, tasks["id:new"], { key: outline, id: undefined, dialog: [] }) };
	const early = taskPage(before, "id:new", answered, "Jon", "2026-12-06", Date.now());
	assert.deepEqual([early.key, early.dialog.map((e) => e.at)], ["id:new", ["sending…"]], "not yet on the boards: drawn as sending");
	// A heading that had its ID all along: its reply on its way shows as sending, as before.
	const own = { "id:new": { change: { action: "reply", text: "y" }, queue: [], done: false } };
	assert.deepEqual(taskPage(tasks, "id:new", own, "Jon", "2026-12-06", Date.now()).dialog.map((e) => e.at), ["Dec 6 13:00", "sending…"]);
	const queued = { [outline]: { change: { action: "state", state: "WORK" }, queue: [{ action: "reply", text: "x" }], done: false } };
	assert.equal(taskPage(tasks, outline, queued, "Jon", "2026-12-06", Date.now()).movedFrom, outline, "a reply queued behind another edit counts");
	// Without a reply on its way (a dispatcher's claim gave the ID), it opens afresh, as before.
	assert.equal(taskPage(tasks, outline, {}, "Jon", "2026-12-06", Date.now()).movedFrom, undefined);
	assert.equal(taskPage(tasks, outline, { [outline]: { change: { action: "state", state: "WORK" }, done: false } }, "Jon", "2026-12-06", Date.now()).movedFrom, undefined);
	assert.equal(taskPage(tasks, "id:new", sending, "Jon", "2026-12-06", Date.now()).movedFrom, undefined, "asked by its own key: no move");
	assert.equal(replying({ change: { action: "reply" }, done: true }), false, "an answered reply moved with its answer");
});

test("the floor's find matches every word across sessions, clankers, hosts and the day's tasks", async () => {
	const { floorFind } = await import("../desktop/board.mjs");
	const view = {
		working: [{ key: "kit|t2n", title: "Bring the floor to the phone", where: "pax · claude · kit/t2n", line: "Building", project: "june", harness: "claude", age: "7 min", task: "a", link: "", host: "kit", terminal: "t2n" }],
		idle: [{ key: "kit|t2p", title: "recall", where: "agy · kit/t2p", line: "", project: "", harness: "agy", status: "idle", task: "", link: "herdr:kit/agy:x", host: "kit", terminal: "t2p" }],
		crew: { clankers: [{ slug: "pax", name: "pax", where: "claude · kit", harness: "claude", mood: "work" }], hosts: [{ host: "kit", state: "online", sessions: "2 working" }, { host: "bot", state: "online", sessions: "1 session" }] },
		needs: [{ task: "a", title: "Bring the floor to the phone", name: "pax", line: "", label: "READY FOR YOUR REVIEW", state: "LOOK" }],
		recent: [{ task: "b", title: "Five pages", name: "pax", line: "Alt keys", state: "LOOK", when: "49 min", link: "" }],
		reviewing: [],
	};
	assert.deepEqual(floorFind(view, " "), [], "no words, no rows");
	assert.deepEqual(floorFind(view, "kit").map((r) => r.key), ["find:session:kit|t2n", "find:session:kit|t2p", "find:clanker:pax", "find:host:kit"]);
	assert.deepEqual(floorFind(view, "PAX phone").map((r) => [r.kind, r.group, r.key]), [["working", "sessions", "find:session:kit|t2n"], ["task", "tasks", "find:task:a"]], "every word, any case; a task once");
	const s = floorFind(view, "recall")[0];
	assert.deepEqual([s.link, s.host, s.terminal, s.mood, s.meta], ["herdr:kit/agy:x", "kit", "t2p", "rest", "agy · kit/t2p · idle"], "a session opens by its link or address");
	assert.deepEqual(floorFind(view, "alt keys").map((r) => [r.task, r.meta, r.stamp]), [["b", "49 min ago", "LOOK"]]);
});

test("a harness that spends another's accounts is that one's row again, left out of the accounts card", () => {
	const acct = (account, spends, weekly) => ({ account, spends, usable: true, weekly, hours: 20 });
	const agents = {
		workers: [], hosts: [], tasks: {}, needs: [], queued: [], recent: [], reviewing: [], roster: [],
		accounts: [
			{ harness: "codex", accounts: [acct("codex1", "openai 1", 49), acct("codex2", "openai 2", 50)] },
			{ harness: "pi", accounts: [acct("pi1", "openai 1", 49), acct("pi2", "openai 2", 50)] },
			{ harness: "agy", accounts: [acct("agy1", "google 1", 39)] },
			{ harness: "claude", accounts: [acct("claude1", undefined, 90)] },
		],
	};
	const v = agentsView(agents, Date.UTC(2026, 11, 11, 12), "2026-12-11", "Alex");
	assert.deepEqual(v.crew.accounts.map((r) => [r.harness, r.repeats ?? ""]), [["codex", ""], ["pi", "codex"], ["agy", ""], ["claude", ""]], "pi spends codex's; an older daemon's rows without spends are each kept");
});

test("the accounts card keeps an account's last good level, greyed with its age, when its quota could not be read", () => {
	const now = Date.UTC(2026, 11, 23, 15);
	const row = (a) => {
		const agents = { workers: [], hosts: [], tasks: {}, needs: [], queued: [], recent: [], reviewing: [], roster: [], accounts: [{ harness: "agy", accounts: [{ account: "agy1", label: "home", weekly: 90, hours: 120, five: 100, fiveHours: 5, stale: true, ...a }] }] };
		const r = agentsView(agents, now, "2026-12-23", "Alex").crew.accounts[0];
		const x = r.accounts[0];
		return [r.note, x.level, x.tone, x.captions[0], x.why];
	};
	assert.deepEqual(row({ usable: true, next: true, fetched: now / 1000 - 300 }), ["home resets 5d", 90, "stale", "home 90% · read 5 min ago", ""]);
	assert.deepEqual(row({ usable: false, fetched: now / 1000 - 1800, reason: "agy1: agy usage failed 3 times: timed out after 8 s" }), ["quota unread", 90, "stale", "home 90% · read 30 min ago", "quota unread"]);
	assert.equal(row({ usable: false, five: 3, fetched: now / 1000 - 300, reason: "5 hour at 3%" })[4], "5 hour at 3%", "its own limit is still why it waits");
});

test("with no account to spend, a harness's row says how long until the soonest is back", () => {
	const now = Date.UTC(2026, 11, 27, 15);
	const names = ["home", "work", "spare", "studio"];
	const cooling = (fiveHours, more) => ({ usable: false, weekly: 84, hours: 60, five: 0, fiveHours, reason: "5 hour at 0%", ...more });
	const spent = (hours, more) => ({ usable: false, weekly: 0, hours, five: 60, fiveHours: 3, reason: "weekly at 0%", ...more });
	const row = (...accounts) => {
		const agents = { workers: [], hosts: [], tasks: {}, needs: [], queued: [], recent: [], reviewing: [], roster: [], accounts: [{ harness: "codex", accounts: accounts.map((a, i) => ({ account: `codex${i + 1}`, label: names[i], ...a })) }] };
		return agentsView(agents, now, "2026-12-27", "Alex").crew.accounts[0];
	};
	const note = (...accounts) => row(...accounts).note;
	assert.equal(note(cooling(4.2), cooling(2.6), cooling(0.75), cooling(3.1)), "cooling · 45m until spare resets", "four cooling: the soonest wins");
	assert.equal(note(cooling(1.4), cooling(3)), "cooling · 1h until home resets");
	assert.equal(note(cooling(1.4)), "cooling · 1h until home resets");
	assert.equal(note(cooling(1.4), { usable: true, next: true, weekly: 40, hours: 50, five: 70, fiveHours: 2 }), "work resets 2d", "one to spend: its own reset, as before");
	assert.notEqual(note(cooling(1.4), { usable: true, weekly: 40, hours: 50 }).slice(0, 7), "cooling", "one usable though none is picked: no wait to claim");
	// A week that is spent, alone, beside cooling accounts, and on an account out of both windows.
	assert.equal(note(spent(50), spent(20)), "weekly at 0% · 20h until work resets");
	assert.equal(note(spent(50), cooling(2)), "cooling · 2h until work resets");
	assert.equal(note(spent(0.5), cooling(2)), "weekly at 0% · 30m until home resets");
	assert.equal(note(cooling(1, { weekly: 0, hours: 60 }), cooling(4)), "cooling · 4h until work resets", "home's week is spent, so its five-hour reset does not bring it back");
	assert.deepEqual(row(cooling(1, { weekly: 0, hours: 60 })).accounts[0].captions, ["home 0%"], "nor does its caption say 1h");
	assert.equal(note(cooling(2, { weekly: 0, hours: 2, weeklyUnread: true })), "cooling · 2h until home resets", "five-hour figures standing in for an unread week");
	// A reset time missing or already past is never given as a wait.
	assert.equal(note(cooling(undefined), cooling(0)), "5 hour at 0%");
	assert.equal(note(cooling(undefined), cooling(3)), "cooling · 3h until work resets");
	assert.deepEqual(row(cooling(0)).accounts[0].captions, ["home 84% · cooling", "home 84%"]);
	assert.equal(note(spent(168, { resetUnknown: true })), "weekly at 0%");
	assert.equal(note({ usable: false, reason: "no fresh quota" }), "quota unread");
	assert.equal(note({ usable: false, reason: "no fresh quota" }, cooling(3)), "cooling · 3h until work resets");
});

test("the crew rail fans its sides together when crowded so walkers keep a lane, and walkers without one stand", () => {
	const roomy = railFit({ width: 700, head: 46, gap: 4, move: 2, walk: 2, rest: 2 });
	assert.deepEqual([roomy.step, roomy.named, roomy.pace, roomy.walkNamed], [48, true, true, true], "half gaps give walkers more room");
	const crowded = railFit({ width: 360, head: 46, gap: 4, move: 3, walk: 2, rest: 3 });
	assert.ok(crowded.step < 50 && crowded.step >= 46 * 0.45, "three either side fan together");
	assert.ok(crowded.restStep < crowded.step, "the resting ones closest: the waiting ones hold a hand up");
	assert.equal(crowded.named, false, "fanned, their names go");
	assert.equal(crowded.pace, true, "so the two walkers each keep a lane");
	assert.ok(crowded.lane >= 46 * 1.6 && crowded.walkNamed, "with room for their names");
	const packed = railFit({ width: 340, head: 46, gap: 4, move: 4, walk: 3, rest: 4 });
	assert.equal(packed.pace, false, "too few lanes: the walkers stand");
	assert.ok(packed.walkStart >= packed.laneStart && packed.walkStart + 46 + 2 * packed.walkStep <= packed.laneEnd + 1, "side by side within the middle");
	assert.equal(railFit({ width: 300, head: 46, gap: 4, walk: 1 }).pace, true, "one walker alone paces the whole rail");
});

test("a task's last reply is the newest its live sessions gave, by the boards' join or its Sessions links", () => {
	const S1 = "0a1b2c3d-0000-4000-8000-000000000001";
	const S2 = "0a1b2c3d-0000-4000-8000-000000000002";
	const task = { key: "id:t", title: "Fix it", state: "WORK", sessions: [`herdr:kit/codex:${S2}@t9`], dialog: [] };
	const now = Date.parse("2026-12-13T12:00:00Z");
	const workers = [
		{ host: "kit", terminal: "t1", agent: "claude", status: "done", taskKey: "id:t", session: S1, rosterAgent: "bolt", herdrLink: `herdr:kit/claude:${S1}@t1`, said: { text: "Older.", at: now - 3_600_000 } },
		{ host: "kit", terminal: "t9", agent: "codex", status: "working", session: S2, said: { text: "Newer, **with** markdown.", at: now - 120_000 } },
		{ host: "kit", terminal: "t3", agent: "pi", status: "done", taskKey: "id:other", said: { text: "Another task's.", at: now } },
		{ host: "kit", terminal: "t4", agent: "pi", status: "done", taskKey: "id:t" },
	];
	assert.deepEqual(lastReply(workers, task, now), { text: "Newer, **with** markdown.", at: now - 120_000, ago: "2 min ago", who: "codex", harness: "codex", host: "kit", terminal: "t9", working: true, link: "" });
	assert.equal(lastReply(workers.slice(0, 1), task, now)?.who, "bolt", "a clanker is named for itself");
	assert.equal(lastReply([], task, now), null);
	assert.equal(lastReply(undefined, task, now), null, "an older daemon's board has no replies");
	assert.equal(taskPage({ "id:t": task }, "id:t", {}, "Jon", "2026-12-13", now, workers)?.reply?.text, "Newer, **with** markdown.");
	assert.equal(taskPage({ "id:t": task }, "id:t", {}, "Jon", "2026-12-13", now)?.reply, null);
});

test("a task's sessions are its live ones, newest change first, then the ones its links name that ended", () => {
	const s1 = "0a1b2c3d-0000-4000-8000-000000000001";
	const s2 = "0a1b2c3d-0000-4000-8000-000000000002";
	const s3 = "0a1b2c3d-0000-4000-8000-000000000003";
	const task = { key: "id:t", sessions: [`herdr:bot/pi:${s3}@t3`, `herdr:kit/claude:${s1}@t47`, "file:~/notes.org"] };
	const workers = [
		{ host: "kit", terminal: "t47", agent: "claude", status: "done", changedAt: 1, session: s1, said: { at: 9 }, suggestion: "push it" },
		{ host: "cog", terminal: "t2", agent: "codex", rosterAgent: "biggs", status: "working", changedAt: 5, line: "Reading", taskKey: "id:t", session: s2, suggestion: "stale" },
		{ host: "kit", terminal: "t9", agent: "claude", status: "done", taskKey: "id:other" },
	];
	const threads = taskThreads(workers, task);
	assert.deepEqual(threads.map((t) => [t.key, t.label, t.live, t.working, t.readable]), [
		["cog/t2", "biggs@cog · t2", true, true, true],
		["kit/t47", "claude@kit · t47", true, false, true],
		[`bot/pi:${s3}`, "pi@bot · ended", false, false, true],
	]);
	assert.equal(threads[1].stamp, `done:1::9:${s1}`);
	assert.deepEqual(threads.map((t) => t.suggestion), ["", "push it", ""], "a resting session's suggestion; none at work or ended");
	assert.equal(threads[1].followUp, "");
	assert.equal(taskThreads(workers, { ...task, state: "DONE" })[1].followUp, task.key);
	assert.equal(threads[2].link, `herdr:bot/pi:${s3}@t3`);
	assert.deepEqual(taskThreads(undefined, { key: "x", sessions: [`herdr:kit/agy:${s1}@t1`, "herdr:kit/opencode:ses_d88d0e851ffeuEasHBqY7kvS9o@t2", `herdr:kit/hermes:0a1b2c3d-0000-4000-8000-0000000000ff@t3`] }).map((t) => [t.label, t.readable]), [["hermes@kit · ended", false], ["opencode@kit · ended", true], ["agy@kit · ended", true]], "agy and OpenCode, whose IDs are not UUIDs, are read; a harness June cannot read is not");
	assert.deepEqual(taskThreads([], null), []);
	// The run bar stands for a linked session; only a link it cannot match is shown as one.
	const strays = [{ target: `herdr:kit/agy:${s1}@t1` }, { target: "file:~/notes.org" }];
	assert.deepEqual(Board.strayLinks(strays, taskThreads([], { key: "x", sessions: [strays[0].target] })), [strays[1]]);
	assert.deepEqual(Board.strayLinks(strays, []), strays);
	assert.deepEqual(Board.strayLinks(undefined, undefined), []);
});

test("a thread's rows go a turn at a time: the user's words, the work folded, then the answer", () => {
	const now = Date.parse("2026-12-13T12:00:00Z");
	const items = [
		{ kind: "you", text: "Fix it", at: now - 300_000 },
		{ kind: "said", text: "Looking.", at: now - 290_000 },
		{ kind: "tools", count: 1, names: ["Bash"] },
		{ kind: "tools", count: 6, names: ["Bash", "Edit", "Read", "Grep", "Write"] },
		{ kind: "said", text: "Fixed.", at: now - 240_000, final: true },
		{ kind: "you", text: "And this?", at: now - 180_000 },
		{ kind: "tools", count: 2, names: ["Read"] },
		{ kind: "said", text: "Also fixed.", at: now - 120_000 },
		{ kind: "you", text: "Thanks", at: now - 60_000 },
		{ kind: "said", text: "Checking once more.", at: now - 30_000 },
		{ kind: "tools", count: 1, names: ["Bash"] },
	];
	const all = threadRows({ items, earlier: true }, now, 40);
	assert.deepEqual(all.rows.map((r) => [r.kind, r.text, r.final, r.ago, r.live]), [
		["you", "Fix it", false, "5 min ago", undefined],
		["work", "1 note · 7 tool calls · Bash, Edit, Read, Grep, …", false, "5 min ago", false],
		["said", "Fixed.", true, "4 min ago", undefined],
		["you", "And this?", false, "3 min ago", undefined],
		// Closed by the user's next words without marked final words: its last words answer the turn.
		["work", "2 tool calls · Read", false, "", false],
		["said", "Also fixed.", true, "2 min ago", undefined],
		["you", "Thanks", false, "1 min ago", undefined],
		// Still going: its work, live, with its latest note.
		["work", "1 note · 1 tool call · Bash", false, "1 min ago", true],
	]);
	assert.deepEqual(all.rows[1].steps, [{ kind: "note", text: "Looking." }, { kind: "tools", text: "ran Bash" }, { kind: "tools", text: "6 tool calls · Bash, Edit, Read, Grep, Write" }]);
	assert.equal(all.rows[7].last, "Checking once more.");
	assert.equal(all.hidden, 0);
	assert.equal(all.earlier, true);
	const two = threadRows({ items }, now, 2);
	assert.deepEqual(two.rows.map((r) => r.kind), ["you", "work"]);
	assert.equal(two.hidden, 6);
	assert.deepEqual(threadRows(null, now), { rows: [], hidden: 0, earlier: false, empty: "Nothing said in this session yet." });
	// A session June could not find or read is not called a quiet one.
	assert.match(threadRows({ items: [], missing: "file", host: "cog" }, now).empty, /no saved session on cog/);
	assert.match(threadRows({ items: [], missing: "words" }, now).empty, /could read nothing in it/);
	assert.match(threadRows({ items: [], earlier: true }, now).empty, /further back/);
	assert.equal(all.empty, "");
});

test("an agent's Markdown becomes escaped rich text with spaced paragraphs and lists", () => {
	assert.equal(threadHtml("Hi **there** and `a<b>`, [site](https://e.com), [bad](javascript:x), /home/a_b_c/, *it*"),
		'<p style="margin-top:0px; margin-bottom:0px">Hi <b>there</b> and <code style="font-family:monospace">a&lt;b&gt;</code>, <a href="https://e.com">site</a>, bad, /home/a_b_c/, <i>it</i></p>');
	const html = threadHtml("Still open:\n- **Desk:** one\n  more\n  - nested\n\n1. a\n2. b\n\n```\nx <y>\n```\n# Head");
	assert.match(html, /^<p [^>]*>Still open:<\/p><ul [^>]*><li [^>]*><b>Desk:<\/b> one more<\/li><ul [^>]*><li [^>]*>nested<\/li><\/ul><\/ul><ol [^>]*><li [^>]*>a<\/li><li [^>]*>b<\/li><\/ol><pre [^>]*>x &lt;y&gt;<\/pre>/);
	assert.match(html, /<b>Head<\/b><\/p>$/);
	assert.equal(threadHtml("see [site](https://e.com) and `<a href=`", "", "#3fe0f0"), '<p style="margin-top:0px; margin-bottom:0px">see <a style="color:#3fe0f0" href="https://e.com">site</a> and <code style="font-family:monospace">&lt;a href=</code></p>');
	assert.doesNotMatch(threadHtml("[site](https://e.com)", "", "red;x"), /style="color/, "only a plain colour is used");
	assert.equal(threadHtml("<script>alert(1)</script>"), '<p style="margin-top:0px; margin-bottom:0px">&lt;script&gt;alert(1)&lt;/script&gt;</p>');
});

// The desktop screenshot of 2026-12-13: a Claude reply's pipe table showed as raw | rows, monospaced and wrapping.
test("a Markdown reply's pipe table becomes a real table with a header row", () => {
	const reply = "Agreed. Here's every character sorted by what it would cost to build and what it adds to\nthe game.\n\n"
		+ "**Build fully: model, rig, voice and acting**\n\n| Character | Why it's worth the cost |\n|---|---|\n| Rainbow Bear | He's the game |\n"
		+ "| Percy Pengelli | Only if he gets a real set piece. A `<tightrope>` entrance \\| a pipe |\n\n**Shared models, no voices**\n\n- **The reindeer:** one model\n- **The geese.**";
	assert.equal(looksOrg(reply), false);
	assert.deepEqual(threadBlocks(reply, false).map((b) => b.kind), ["para", "para", "table", "para", "list"]);
	const html = threadHtml(reply);
	assert.match(html, /^<p [^>]*>Agreed\. Here's every character sorted by what it would cost to build and what it adds to the game\.<\/p>/);
	assert.match(html, /<table [^>]*><tr><th [^>]*>Character<\/th><th [^>]*>Why it's worth the cost<\/th><\/tr><tr><td [^>]*>Rainbow Bear<\/td><td [^>]*>He's the game<\/td><\/tr>/);
	assert.match(html, /<td [^>]*>Only if he gets a real set piece\. A <code [^>]*>&lt;tightrope&gt;<\/code> entrance \| a pipe<\/td><\/tr><\/table>/);
	assert.doesNotMatch(html, /\|---|font-family:monospace">\|/);
	assert.match(html, /<ul style="margin-top:0px; margin-bottom:0px"><li [^>]*><b>The reindeer:<\/b> one model<\/li><li [^>]*><b>The geese\.<\/b><\/li><\/ul>$/);
});

// The phone screenshot of 2026-12-13: a dispatch prompt in Org kept its stars and = marks, and broke at each wrapped line.
test("an Org dispatch prompt reads as Org: headings, joined lines and items, verbatim and an Org table", () => {
	const prompt = "* Autonomous task\n\nYou are working unattended for Jon on the Org task below. Keep working until it\nis finished or you need Jon.\n\n"
		+ "- Task: Check Trinity school mail\n- Org file: ~/org/areas/trinity.org\n\n\n\n** Rules\n\n"
		+ "- Load and follow =project-org-tasks= for the task record. These rules take\n  precedence where they differ.\n"
		+ "- The dispatcher already set the heading to WORK and linked this session. Do\n  not change the TODO state by editing the file; use the commands below.\n"
		+ "  - [X] a /path/name/ and *bold* /it/ [[https://e.com][site]] [[notmuch:id:x][mail]] [[ftp://e.com][raw]] <b>\n\n"
		+ "#+begin_src sh\n  org-dispatch finish ID LOOK \"a <b>\"\n#+end_src\n\n|---+---|\n| a | b |\n|---+---|\n| 1 | =2= |\n|---+---|\n| 3 | 4 |";
	assert.equal(looksOrg(prompt), true);
	assert.deepEqual(threadBlocks(prompt, true).map((b) => b.kind), ["heading", "para", "list", "heading", "list", "code", "table"]);
	const rules = threadBlocks(prompt, true)[4].items;
	assert.deepEqual(rules.map((i) => [i.depth, i.check]), [[1, ""], [1, ""], [2, "done"]]);
	assert.equal(rules[0].text, "Load and follow =project-org-tasks= for the task record. These rules take precedence where they differ.");
	const html = threadHtml(prompt);
	assert.match(html, /^<p [^>]*><b>Autonomous task<\/b><\/p><p [^>]*>You are working unattended for Jon on the Org task below\. Keep working until it is finished or you need Jon\.<\/p>/);
	assert.match(html, /<p [^>]*><b>Rules<\/b><\/p>/);
	assert.match(html, /<li [^>]*>Load and follow <code [^>]*>project-org-tasks<\/code> for the task record\. These rules take precedence where they differ\.<\/li>/);
	assert.match(html, /<li [^>]*>☑ a \/path\/name\/ and <b>bold<\/b> <i>it<\/i> <a href="https:\/\/e\.com">site<\/a> <a href="notmuch:id:x">mail<\/a> raw &lt;b&gt;<\/li>/);
	assert.match(html, /<pre [^>]*>org-dispatch finish ID LOOK &quot;a &lt;b&gt;&quot;<\/pre>/);
	assert.match(html, /<table [^>]*><tr><th [^>]*>a<\/th><th [^>]*>b<\/th><\/tr><tr><td [^>]*>1<\/td><td [^>]*><code [^>]*>2<\/code><\/td><\/tr><tr><td [^>]*>3<\/td><td [^>]*>4<\/td><\/tr><\/table>$/);
	assert.doesNotMatch(html, /\*|=project|\|/);
	// Org's own markup stays punctuation in a Markdown reply, and a tie between the two reads as Markdown.
	assert.equal(looksOrg("Run `npm test` and see **this**, a = b and c = d."), false);
	assert.equal(threadHtml("a /path/ and +x+ =y= in `z`"), '<p style="margin-top:0px; margin-bottom:0px">a /path/ and +x+ =y= in <code style="font-family:monospace">z</code></p>');
});

test("a long thread keeps its first and last rows, and its middle opens in growing steps", () => {
	const rows = (n, you = []) => Array.from({ length: n }, (_, i) => ({ key: String(i), kind: i === 0 || you.includes(i) ? "you" : "said", text: i === 0 ? "Fix the older thread" : "x" }));
	const at = (f) => [f.from, f.to, f.hidden, f.at, f.left, f.step];
	// Too little to be worth folding: all of it shows.
	for (const n of [0, 1, 3, 8, 11]) assert.equal(threadFold(rows(n)).hidden, 0, `${n} rows`);
	assert.equal(threadFold(undefined).hidden, 0);
	assert.deepEqual(at(threadFold(rows(12))), [3, 8, 5, 3, 5, 5]);
	assert.equal(threadFold(rows(12)).label, "⋯ show all 5");
	assert.equal(threadFold(rows(12)).words, 4);
	// The end reaches back to the user's last words.
	assert.deepEqual(at(threadFold(rows(30, [20]))), [3, 20, 17, 3, 17, 10]);
	// Ten, then as many again as are open, and never a remainder too small to be worth a click.
	const long = rows(200), seen = [];
	let opened = 0, f = threadFold(long, opened);
	assert.equal(f.label, "⋯ show 10 of 193");
	while (f.left > 0) { seen.push(f.step); assert.ok(f.step <= Math.max(10, opened) || f.step === f.left); opened += f.step; f = threadFold(long, opened); }
	assert.deepEqual(seen, [10, 10, 20, 40, 80, 33]);
	assert.deepEqual([f.at, f.to, f.left, f.label], [196, 196, 0, ""]);
	assert.equal(threadFold(rows(21)).step, 14, "ten and a remainder of four are one step");
	// Its end is held as rows come, so nothing folds under the reader; nor does a thread that was short when it opened.
	assert.deepEqual(at(threadFold(rows(40), 0, threadFold(rows(30)).hold)), at(threadFold(rows(30))));
	assert.equal(threadFold(rows(40), 0, threadFold(rows(8)).hold).hidden, 0);
	assert.equal(threadFold(rows(40), 1e6, threadFold(rows(30)).hold).left, 0);
});

test("the live line says what a session is doing from the moment words go to it until its answer", () => {
	const s = { key: "kit/t1", who: "pax", live: true, readable: true, status: "idle", working: false };
	const now = 1_000_000_000;
	const busy = { ...s, status: "working", working: true };
	const a = (o) => ({ status: "working", at: now - 42_000, count: 2, ended: false, steps: [{ kind: "tool", text: "Read it" }, { kind: "tool", text: "Run the tests" }], ...o });
	assert.equal(Board.liveLine(s, undefined, 0, now), null, "an idle session has none");
	assert.deepEqual([Board.liveLine(s, undefined, now - 1000, now).head, Board.liveLine(s, a({ at: now - 500_000, status: "idle", ended: true }), now - 1000, now).head], ["has your message", "has your message"]);
	assert.equal(Board.liveLine(s, undefined, now - 121_000, now), null, "words nothing took up stop waiting");
	const line = Board.liveLine(s, a(), now - 43_000, now);
	assert.deepEqual([`${line.who} ${line.head}`, line.text, line.count, Board.liveClock(line.since, now), line.steps.length], ["pax is working", "Run the tests", "2 steps so far", "0:42", 2], "the daemon's status is newer than the board's");
	assert.equal(Board.liveLine(busy, a({ steps: [], count: 0 }), 0, now).text, "thinking");
	assert.equal(Board.liveLine(busy, a({ count: 1, partial: true }), 0, now).count, "1+ steps so far");
	assert.deepEqual([Board.liveLine(s, a({ status: "blocked" }), 0, now).blocked, Board.liveLine(s, a({ status: "idle", ended: true }), now - 43_000, now)], [true, null], "its answer ends it");
	assert.equal(Board.liveLine({ ...busy, live: false }, undefined, now, now), null);
	assert.deepEqual([Board.watchesActivity(busy, a({ status: "working", ended: true }), 0, now), Board.watchesActivity(s, a({ status: "idle", ended: true }), 0, now)], [true, false]);
	assert.equal(Board.liveClock(now - 3_725_000, now), "1:02:05");
	const thread = { items: [{ kind: "you", text: "Go" }, { kind: "tools", count: 2, names: ["Bash"] }] };
	assert.deepEqual([Board.threadRows(thread, now).rows.length, Board.threadRows(thread, now, 40, true).rows.length], [2, 1], "the line stands for the turn still going");
});

test("the pictures the user sent an agent show under their words, as the agent's do", () => {
	const thread = { items: [
		{ kind: "you", text: "logged in, see ~/shots/a.png", pictures: ["/tmp/claude-1000/p/s/images/2.jpg", "/tmp/claude-1000/p/s/images/notes.txt"] },
		{ kind: "you", text: "", pictures: ["/tmp/claude-1000/p/s/images/3.png"] },
	] };
	const [one, two] = threadRows(thread, 0).rows;
	assert.deepEqual(one.media.map((m) => [m.path, m.kind, m.name]), [["/tmp/claude-1000/p/s/images/2.jpg", "picture", "Image #2"], ["~/shots/a.png", "picture", "a.png"]]);
	assert.deepEqual([two.text, two.media.length], ["", 1], "pictures alone");
});

test("a quoted draft keeps its own lines on the sheet, where a paragraph's are joined", async () => {
	const { threadBlocks, threadHtml } = await import("../desktop/board.mjs");
	const text = "A wrapped\nparagraph.\n\n> Hi Robin,\n>\n> The plan:\n> • January: **first**\n> 1. Billed?";
	assert.deepEqual(threadBlocks(text, false), [{ kind: "para", text: "A wrapped paragraph." }, { kind: "quote", text: "Hi Robin,\n\nThe plan:\n• January: **first**\n1. Billed?" }]);
	assert.match(threadHtml(text), /<i>Hi Robin,<br\/><br\/>The plan:<br\/>• January: <b>first<\/b><br\/>1\. Billed\?<\/i>/);
});

test("an agent's words are cut where they name pictures, so each shows under the words that name it (mediaSegments)", () => {
	const text = [
		"Intro with no picture.",
		"",
		"Key shots:",
		"",
		"- Desktop top: ~/x/before-top.png | ~/x/after-top.png",
		"- Phone bottom: ~/x/phone.png",
		"  continued line",
		"  - nested ~/x/nested.png",
		"- Last bullet",
		"",
		"1. First ~/x/one.png",
		"2. Second",
		"",
		"| a | ~/x/cell.png |",
		"| b | c |",
		"",
		"```",
		"code ~/x/code.png",
		"",
		"more code",
		"```",
		"Closing words, ~/x/after-top.png again.",
	].join("\n");
	const segs = Board.mediaSegments(text);
	assert.equal(segs.map((s) => s.text).join("\n"), text, "the segments joined are the words again");
	assert.deepEqual(segs.map((s) => [s.text.split("\n")[0], s.media.map((m) => m.name)]), [
		["Intro with no picture.", ["before-top.png", "after-top.png"]],
		// A nested item's picture waits for its parent item to end; the indented lines never start a segment.
		["- Phone bottom: ~/x/phone.png", ["phone.png", "nested.png"]],
		// An ordered list stays whole, so its numbers do not restart; a table too.
		["- Last bullet", ["one.png"]],
		["| a | ~/x/cell.png |", ["cell.png"]],
		// Inside a fence nothing is cut, and a picture named again shows only where it was first named.
		["```", ["code.png"]],
	]);
	assert.deepEqual(Board.mediaSegments("No pictures here.\n\nNone at all.").map((s) => s.media.length), [0], "no picture, one segment");
	assert.deepEqual(Board.mediaSegments("All at the end: ~/x/a.png").length, 1);
	const rows = Board.threadRows({ items: [{ kind: "said", text: "See ~/x/a.png\n\nand then ~/x/b.png", final: true, at: 0 }] }, 0, 5).rows;
	assert.deepEqual(rows[0].segments.map((s) => s.media.map((m) => m.name)), [["a.png"], ["b.png"]]);
	assert.deepEqual(rows[0].media.map((m) => m.name), ["a.png", "b.png"], "the whole message's media stay for older clients");
});

test("snooze offers three hours, this evening before five, tomorrow and Monday, as SCHEDULED takes them", () => {
	const at = (s) => new Date(s).getTime();
	assert.deepEqual(Board.snoozeChoices(at("2026-12-16T10:02:00")), [
		{ label: "3 hours", until: "2026-12-16 13:05" },
		{ label: "this evening", until: "2026-12-16 19:00" },
		{ label: "tomorrow 9:00", until: "2026-12-17 09:00" },
		{ label: "Monday 9:00", until: "2026-12-21 09:00" },
	], "a Wednesday morning");
	assert.deepEqual(Board.snoozeChoices(at("2026-12-20T18:30:00")).map((c) => c.label), ["3 hours", "tomorrow 9:00"], "a Sunday evening: tomorrow is Monday");
	assert.equal(Board.snoozeChoices(at("2026-12-21T08:00:00")).at(-1).until, "2026-12-28 09:00", "on a Monday, the next one");
	assert.deepEqual(undoOf({ action: "snooze", until: "2026-12-17 09:00" }, { key: "k", state: "LOOK" }), { action: "snooze", until: "none", undo: true });
	assert.equal(undoOf({ action: "snooze", until: "none" }, { key: "k", state: "LOOK" }), null, "waking has no way back");
});

test("the floor lists what is snoozed with when it wakes, and offers to settle only a resting session", () => {
	const now = Date.UTC(2026, 11, 18, 20);
	const agents = {
		generatedAt: now, user: "Jon", hosts: [{ host: "kit", ok: true }], needs: [], queued: [], reviewing: [], recent: [], snoozed: ["id:s"],
		workers: [
			{ host: "kit", terminal: "t1", agent: "claude", status: "done", cwd: "/w", changedAt: now - 60_000 },
			{ host: "kit", terminal: "t2", agent: "claude", status: "unknown", cwd: "/w", changedAt: now - 120_000 },
		],
		tasks: { "id:s": { key: "id:s", file: "w.org", line: 1, title: "Check the report", state: "LOOK", tags: [], path: [], sessions: [], scheduled: "<2026-12-19 Sat 09:00>" } },
	};
	const v = agentsView(agents, now, "2026-12-18", "Jon");
	assert.deepEqual(v.snoozed.map((r) => [r.task, r.title, r.meta]), [["id:s", "Check the report", "wakes tomorrow 09:00"]]);
	assert.deepEqual(v.idle.map((r) => [r.terminal, r.settles]), [["t1", true], ["t2", false]]);
	assert.deepEqual(agentsView(null).snoozed, []);
});

test("a quoted passage goes after the draft, each line after >, with an empty line for the comment", () => {
	assert.equal(Board.quoteReply("", "Use the cache.\n\nThen retry."), "> Use the cache.\n>\n> Then retry.\n\n");
	assert.equal(Board.quoteReply("Two things.  \n", "\n  first line  \n\n"), "Two things.\n\n>   first line\n\n");
	assert.equal(Board.quoteReply("keep", " \n "), "keep", "an empty passage leaves the draft");
	assert.equal(Board.quoteReply("", "a\u2029b\r\nc"), "> a\n> b\n> c\n\n", "Qt's paragraph separator and CRLF are line breaks");
});

test("the next need after one answered is the floor's next review or question, never a permission or the same task", () => {
	const view = { needs: [{ task: "a", kind: "review" }, { task: "p", kind: "blocked" }, { task: "b", kind: "asked" }] };
	assert.equal(Board.nextNeed(view, "a"), "b");
	assert.equal(Board.nextNeed(view, "b"), "a");
	assert.equal(Board.nextNeed({ needs: [{ task: "a", kind: "review" }] }, "a"), "", "none left");
	assert.equal(Board.nextNeed(null, "a"), "");
});

test("Up recalls what the user said on a task, newest first, from its kept replies and its session, each once", () => {
	const dialog = [
		{ kind: "user", text: "first reply", when: 1000 },
		{ kind: "agent", text: "agent words", when: 1500 },
		{ kind: "user", text: "same words", when: 2000 },
	];
	const thread = { items: [{ kind: "you", text: "said in the session", at: 3000 }, { kind: "said", text: "ok", at: 3100 }, { kind: "you", text: "same words ", at: 4000 }, { kind: "you", text: "  ", at: 5000 }] };
	assert.deepEqual(Board.replyHistory(dialog, thread), ["same words", "said in the session", "first reply"]);
	assert.deepEqual(Board.replyHistory([], null), []);
	// A thread whose turns carry no time: the later the newer.
	assert.deepEqual(Board.replyHistory([], { items: [{ kind: "you", text: "one" }, { kind: "said", text: "ok" }, { kind: "you", text: "two" }] }), ["two", "one"]);
});

test("a session waiting on its limit's reset says when it resumes on the floor", () => {
	const now = new Date(2026, 11, 19, 12, 0).getTime();
	const at = (h, m, days = 0) => new Date(2026, 11, 19 + days, h, m).getTime();
	assert.deepEqual(Board.resumeLine({ agent: "claude", status: "done", limit: { until: at(15, 10) } }, now), { waits: "hit its limit · resumes 15:10", resumes: at(15, 10) });
	assert.equal(Board.resumeLine({ agent: "codex", status: "idle", limit: { until: at(19, 0, 3) } }, now).waits, "hit its limit · resumes Tue 19:00");
	assert.deepEqual(Board.resumeLine({ agent: "claude", status: "done", dispatched: true, limit: { until: at(15, 10) } }, now), {}, "the dispatcher's own");
	assert.deepEqual(Board.resumeLine({ agent: "pi", status: "done", limit: { until: at(15, 10) } }, now), {});
	assert.deepEqual(Board.resumeLine({ agent: "claude", status: "done", limit: {} }, now), {}, "no reset time, nothing said");
	assert.deepEqual(Board.resumeLine({ agent: "claude", status: "working", limit: { until: at(15, 10) } }, now), {});
});

test("createFiles pins todo.org and active projects, excludes protected/inbox, and filters by tokens", () => {
	const agenda = {
		today: "2026-12-20",
		overdue: [],
		days: [{ date: "2026-12-20", entries: [] }, { date: "2026-12-21", entries: [] }],
		tasks: {},
		counts: { TODO: 1 },
		projects: [
			{ file: "projects/june/june.org", title: "June", area: "projects", counts: { TODO: 2 }, changed: 200 },
		],
		files: [
			{ file: "feeds/asana.org", title: "Asana", area: "other", changed: 500, protected: true },
			{ file: "feeds/fresha.org", title: "Fresha", area: "other", changed: 450 },
			{ file: "inbox.org", title: "Inbox", area: "other", changed: 400 },
			{ file: "areas/house.org", title: "House", area: "areas", changed: 300 },
			{ file: "projects/june/june.org", title: "June", area: "projects", changed: 200 },
			{ file: "todo.org", title: "Todo", area: "todo", changed: 100 },
		],
	};
	const all = Board.createFiles(agenda, "");
	assert.deepEqual(all.map((f) => f.file), ["todo.org", "projects/june/june.org", "areas/house.org"]);
	assert.deepEqual(Board.createFiles(agenda, "house").map((f) => f.file), ["areas/house.org"]);
	assert.deepEqual(Board.createFiles(agenda, "projects june").map((f) => f.file), ["projects/june/june.org"]);

	const dayView = deskView(agenda, { lens: "agenda", day: 1, canCreate: true });
	const defs = Board.createDefaults(dayView, agenda, "");
	assert.equal(defs.file, "todo.org");
	assert.equal(defs.scheduled, "2026-12-21", "viewing tomorrow prefills scheduled");
	assert.equal(defs.state, "TODO");
});

test("projects lens drills into a project's tasks grouped by state and prefills createDefaults to that project", () => {
	const agenda = {
		today: "2026-12-20",
		overdue: [],
		days: [{ date: "2026-12-20", entries: [] }],
		tasks: {
			"id:1": { key: "id:1", id: "1", file: "projects/june/june.org", line: 10, level: 1, title: "Review PR", state: "LOOK", tags: [], path: [], project: "June", sessions: [] },
			"id:2": { key: "id:2", id: "2", file: "projects/june/june.org", line: 20, level: 1, title: "Add create button", state: "TODO", tags: [], path: [], project: "June", sessions: [] },
			"id:3": { key: "id:3", id: "3", file: "todo.org", line: 5, level: 1, title: "Other file task", state: "TODO", tags: [], path: [], project: "Todo", sessions: [] },
		},
		counts: { LOOK: 1, TODO: 2 },
		projects: [
			{ file: "projects/june/june.org", title: "June", area: "projects", counts: { LOOK: 1, TODO: 1 }, changed: 200 },
			{ file: "todo.org", title: "Todo", area: "todo", counts: { TODO: 1 }, changed: 100 },
		],
		files: [
			{ file: "projects/june/june.org", title: "June", area: "projects", changed: 200 },
			{ file: "todo.org", title: "Todo", area: "todo", changed: 100 },
		],
	};
	const list = deskView(agenda, { lens: "projects" });
	assert.equal(list.project, null);
	assert.equal(list.sections[0].rows[0].projectFile, "projects/june/june.org");

	const inside = deskView(agenda, { lens: "projects", project: "projects/june/june.org", canCreate: true });
	assert.deepEqual(inside.project, { file: "projects/june/june.org", title: "June", area: "projects", link: "file:~/org/projects/june/june.org", protected: false });
	assert.deepEqual(inside.sections.map((s) => [s.id, s.rows.map((r) => r.title)]), [
		["proj|LOOK", ["Review PR"]],
		["proj|TODO", ["Add create button"]],
	]);
	assert.equal(Board.createDefaults(inside, agenda, "todo.org").file, "projects/june/june.org");
});

test("Capacity ages service checks even on a frozen board and omits them for older daemons", () => {
	const now = 1800000000000;
	const agents = { generatedAt: now, workers: [], hosts: [], needs: [], queued: [], reviewing: [], recent: [], tasks: {} };
	const rows = (linked, clock) => agentsView(agents, now, "", "", {}, linked, clock).crew.services;
	assert.deepEqual(rows(true, now), []);
	const check = { name: "Browser", status: "healthy", detail: "DevTools reachable", at: now, until: now + 60000 };
	agents.services = [check, { ...check, name: "Mail", status: "down" }];
	assert.deepEqual(rows(true, now).map(r => r.status), ["down", "healthy"]);
	assert.ok(rows(false, now).every(r => r.status === "unknown"));
	assert.ok(rows(true, now + 60000).every(r => r.status === "unknown" && r.detail.startsWith("Stale")));
	assert.equal(rows(false, now + 180000)[0].age, "3 min ago");
	agents.services = [null, { ...check, at: undefined }, { ...check, until: undefined }, { ...check, at: now + 120000 }];
	assert.ok(rows(true, now).every(r => r.status === "unknown"));
});

test("Capacity ages Tailnet and measured uptime separately from runner availability", () => {
	const now = 1800000000000;
	const sample = { at: now, hosts: [
		{ host: "kit", online: true, uptime: 91100 },
		{ host: "dot", online: true },
		{ host: "wit", online: false, seenAt: now - 7200000 },
		{ host: "eve", online: false },
		{ host: "cog", uptime: 30 },
	] };
	const agents = { generatedAt: now, workers: [], hosts: [{ host: "kit", ok: true }], fleet: sample, needs: [], queued: [], reviewing: [], recent: [], tasks: {} };
	const view = agentsView(agents, now, "", "");
	assert.equal(view.crew.title, "RUNNERS · 1 UP");
	assert.deepEqual(view.crew.hosts.map(h => h.host), ["kit"]);
	assert.equal(Board.fleetView(undefined, now, true), null);
	assert.deepEqual(Board.fleetView(sample, now, true).rows.map(r => [r.presence, r.uptime]), [
		["online", "1 d 1 h"], ["online", "—"], ["last seen 2 h ago", "—"], ["offline", "—"], ["unknown", "<1 min"],
	]);
	for (const [clock, linked] of [[now + 180000, true], [now, false], [now - 120000, true]]) {
		assert.ok(Board.fleetView(sample, clock, linked).rows.every(r => !r.online && r.presence === "unknown" && r.uptime === "—"));
	}
});
