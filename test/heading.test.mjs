// One Org heading read for its task page (desktop/heading.mjs), shared by the desktop client and the phone.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkStats, dialogThread, documentLink, documentName, documentPage, fromHeadingFile, headingLine, inlineRuns, markdownRuns, orgRows, parseDialog, participant, propertyGroup, readBlocks, readHeading, runsHtml, secretProperty, taskPage } from "../desktop/heading.mjs";
import { parseDialog as boardParseDialog } from "../src/board.ts";
import { sessionOriginals, sharpened, terminalOriginals, threadPictures, keptStamp, pendingTask, stampLabel, taskDetail } from "../desktop/board.mjs";

const DELEGATED = `* LOOK [#A] Prototype a privacy-limited research helper :research:june:
SCHEDULED: <2026-12-08 Tue 09:00 +1w> DEADLINE: <2026-12-19 Sat -2d>
:PROPERTIES:
:ID:       7c41e0b2-5d1a-4f3e-9a2b-1c9d8e7f6a52
:AGENTS:   pax
:AGENT:    pax
:HOST:     kit
:JUNE_REQUEST: board:apk-43b60091
:DISPATCH_FINISH: The helper runs against fakes.
:RESTIC_PASSWORD_FILE: /run/secrets/x
:MY_OWN:
:END:
:LOGBOOK:
- Pax [2026-12-04 Fri 22:03]: And one more.
- Pax [2026-12-04 Fri 22:02]: Three things before a real trial: 1. Where should it live?
- State "LOOK"       from "WORK"       [2026-12-04 Fri 22:02]
- June [2026-12-04 Fri 21:48]: Pax has it on kit.
- State "WORK"       from "AUTO"       [2026-12-04 Fri 21:48]
- Jon [2026-12-04 Fri 21:47]: Handed to pax on kit from June's board.
- Agent [2026-12-03 Thu 11:58]: Read the SDK and its terms.
- Dispatcher [2026-12-03 Thu 10:40]: pi ran out of quota (5 hour at 0%); the session continues on another account.
- Jon [2026-12-03 Thu 10:06]: Handed to gist on cog from June's board.
- Jon [2026-12-03 Thu 10:05]: Can you look at the SDK?
:END:
:SESSIONS:
- [[herdr:cog/pi:01a1176c-3aa6-7717-a4c6-eaa0aa0a0833@t9][pi@cog/2026-12-03T1012]]
- [[herdr:kit/claude:8419644e-636d-490b-bec0-3c28856a68a5@t2q][claude@kit/2026-12-04T2148]]
:END:
Jon's idea: hand bounded research to an outside helper.
See the [[https://example.com/sdk][SDK guide]].

** Scope
Build a one-process prototype.

** Checklist [2/4]
- [X] Read the SDK.
- [X] Prototype =helper_chat.py=.
  It keeps one process.
- [ ] Jon: decide where it lives.
  - [-] Nested, partly done.
- [ ] Try it for real.
** Findings
*** What the SDK allows
- Text in, text out.
**** Still open
Whether transcripts are kept.
** Prototype
#+begin_src python
def turn(session, text):
,* not a heading
    return session.send(text)
#+end_src
| host | last good |
|------+-----------|
| kit  | Nov 29    |
: fixed width
# a comment
#+RESULTS:
`;
const ROSTER = [{ slug: "pax", name: "Pax", harness: "claude" }, { slug: "gist", name: "Gist", harness: "pi" }];

test("a heading line gives its stars, keyword, priority, title and tags, and only known keywords count", () => {
	assert.deepEqual(headingLine("** TODO [#B] Fix it :a:b:"), { level: 2, state: "TODO", priority: "B", title: "Fix it", tags: ["a", "b"] });
	assert.deepEqual(headingLine("* Winter reading list"), { level: 1, state: "", priority: "", title: "Winter reading list", tags: [] });
	// A word in capitals is part of the title unless the workflow knows it.
	assert.equal(headingLine("* NOTE to self").state, "");
	assert.equal(headingLine("* NOTE to self").title, "NOTE to self");
	assert.equal(headingLine("- not a heading"), null);
	assert.equal(headingLine("*bold* text"), null);
});

test("a delegated heading reads into planning, drawer, LOGBOOK, body, sections and what was said, each once", () => {
	const h = readHeading(DELEGATED);
	assert.equal(h.state, "LOOK");
	assert.equal(h.priority, "A");
	assert.equal(h.title, "Prototype a privacy-limited research helper");
	assert.deepEqual(h.tags, ["research", "june"]);
	// Timestamps stay whole, repeaters and warnings included, for an editor that must not lose them.
	assert.deepEqual(h.planning, { scheduled: "<2026-12-08 Tue 09:00 +1w>", deadline: "<2026-12-19 Sat -2d>" });
	assert.deepEqual(h.properties.map((p) => [p.name, p.group]), [
		["ID", "identifier"], ["AGENTS", "ticket"], ["AGENT", "ticket"], ["HOST", "ticket"], ["JUNE_REQUEST", "identifier"],
		["DISPATCH_FINISH", "managed"], ["RESTIC_PASSWORD_FILE", "setting"], ["MY_OWN", "setting"],
	]);
	assert.equal(h.properties.find((p) => p.name === "MY_OWN").value, "");
	assert.equal(h.properties.find((p) => p.name === "RESTIC_PASSWORD_FILE").secret, true);
	assert.deepEqual(h.logbook, [{ to: "LOOK", from: "WORK", at: "[2026-12-04 Fri 22:02]" }, { to: "WORK", from: "AUTO", at: "[2026-12-04 Fri 21:48]" }]);
	assert.deepEqual(h.body.map((b) => b.kind), ["para"]);
	assert.equal(h.body[0].text, "Jon's idea: hand bounded research to an outside helper.\nSee the [[https://example.com/sdk][SDK guide]].");
	// The drawer and LOGBOOK never show as body text.
	assert.deepEqual(h.sections.map((s) => s.title), ["Scope", "Checklist [2/4]", "Findings", "Prototype"]);
	assert.equal(JSON.stringify(h.sections).includes(":PROPERTIES:"), false);
	assert.equal(h.dialog.length, 8);
	assert.equal(h.dialog[0].text, "Can you look at the SDK?", "oldest first");
	assert.equal(h.dialog[6].text, "Three things before a real trial: 1. Where should it live?");
	assert.deepEqual(h.sessions.map((s) => [s.host, s.harness, s.started]), [["cog", "pi", "2026-12-03 10:12"], ["kit", "claude", "2026-12-04 21:48"]]);
});

test("what was said reads as the boards read it, so the page and the board agree", () => {
	const h = readHeading(DELEGATED);
	// The agenda export gives the boards the LOGBOOK's words oldest first, a line each (june-agenda--said).
	const said = DELEGATED.split("\n").filter((l) => /^- [A-Z]\w* \[/.test(l)).reverse().join("\n");
	assert.deepEqual(h.dialog, boardParseDialog(said).map((e) => ({ who: e.who, at: e.at ?? "", text: e.text })));
	assert.deepEqual(parseDialog("- loose note\n  more"), [{ who: "", at: "", text: "loose note\nmore" }]);
});

test("nested sections keep their order and depth, with checklists, continuation lines and nested items", () => {
	const h = readHeading(DELEGATED);
	const checklist = h.sections[1];
	const items = checklist.blocks[0].items;
	assert.deepEqual(items.map((i) => [i.check, i.depth]), [[true, 0], [true, 0], [false, 0], ["partial", 1], [false, 0]]);
	assert.equal(items[1].text, "Prototype =helper_chat.py=.\nIt keeps one process.");
	// Each item names its line in the subtree, for a later checkbox edit.
	assert.equal(DELEGATED.split("\n")[items[2].line], "- [ ] Jon: decide where it lives.");
	assert.deepEqual(checkStats(checklist.blocks, checklist.children), { done: 2, all: 4 });
	const findings = h.sections[2];
	assert.equal(findings.children[0].title, "What the SDK allows");
	assert.equal(findings.children[0].level, 3);
	assert.equal(findings.children[0].children[0].title, "Still open");
	assert.equal(findings.children[0].children[0].blocks[0].text, "Whether transcripts are kept.");
});

test("blocks: source with its language and comma escapes undone, tables, fixed width and keywords; comments are left to Emacs", () => {
	const prototype = readHeading(DELEGATED).sections[3];
	assert.deepEqual(prototype.blocks.map((b) => b.kind), ["src", "table", "example", "keyword"]);
	assert.equal(prototype.blocks[0].lang, "python");
	assert.equal(prototype.blocks[0].text, "def turn(session, text):\n* not a heading\n    return session.send(text)");
	assert.deepEqual(prototype.blocks[1].rows, [["host", "last good"], ["kit", "Nov 29"]]);
	assert.equal(prototype.blocks[2].text, "fixed width");
	// An unclosed block is ordinary text, as Org reads it.
	assert.deepEqual(readBlocks([{ text: "#+begin_src sh", n: 1 }, { text: "echo hi", n: 2 }]).map((b) => b.kind), ["para"]);
	// Two blank lines end a list; one before another item does not.
	const lines = (t) => t.split("\n").map((text, n) => ({ text, n }));
	assert.equal(readBlocks(lines("- a\n\n- b")).length, 1);
	assert.deepEqual(readBlocks(lines("- a\n\nAfter.")).map((b) => b.kind), ["list", "para"]);
	// A custom drawer stays a drawer, not loose text.
	assert.deepEqual(readBlocks(lines(":NOTES:\nkept\n:END:\nText")).map((b) => b.kind), ["drawer", "para"]);
});

test("a plain heading or a personal TODO without Dialog, drawer or body reads without empty parts", () => {
	const plain = readHeading("* Winter reading list\n** Fiction\n*** Long ones\n- /The Overstory/");
	assert.equal(plain.state, "");
	assert.equal(plain.dialog, null);
	assert.deepEqual(plain.properties, []);
	assert.deepEqual(plain.body, []);
	assert.equal(plain.sections[0].children[0].blocks[0].items[0].text, "/The Overstory/");
	const bare = readHeading("* TODO Book the furnace\nSCHEDULED: <2026-12-09 Wed 10:00>\n");
	assert.deepEqual(bare.planning, { scheduled: "<2026-12-09 Wed 10:00>" });
	assert.deepEqual([bare.body, bare.sections, bare.sessions], [[], [], []]);
	assert.equal(readHeading("no heading here"), null);
	// A section titled Dialog is a section like any other: what was said is in LOGBOOK.
	const old = readHeading("* TODO A\n** Dialog\n- Jon [2026-12-01 Tue 10:00]: hi");
	assert.equal(old.dialog, null);
	assert.deepEqual(old.sections.map((s) => s.title), ["Dialog"]);
});

test("CRLF text and a drawer without :END: read safely", () => {
	const h = readHeading("* TODO A\r\n:PROPERTIES:\r\n:ID: x\r\n:END:\r\nBody\r\n");
	assert.deepEqual(h.properties.map((p) => p.value), ["x"]);
	assert.equal(h.body[0].text, "Body");
	const broken = readHeading("* TODO A\n:PROPERTIES:\n:ID: x\nBody");
	assert.deepEqual(broken.properties, []);
	assert.ok(broken.body.length > 0);
});

test("inline runs: links, bare URLs and Org's emphasis only where its markers may sit", () => {
	assert.deepEqual(inlineRuns("See =a b= and [[id:x][the task]]."), [
		{ kind: "text", text: "See " }, { kind: "verbatim", text: "a b" }, { kind: "text", text: " and " }, { kind: "link", text: "the task", target: "id:x" }, { kind: "text", text: "." },
	]);
	assert.deepEqual(inlineRuns("[[https://example.com]]"), [{ kind: "link", text: "https://example.com", target: "https://example.com" }]);
	assert.deepEqual(inlineRuns("(https://example.com/a.)"), [{ kind: "text", text: "(" }, { kind: "link", text: "https://example.com/a", target: "https://example.com/a" }, { kind: "text", text: ".)" }]);
	// Inside words, in paths and in arithmetic, the markers are only characters.
	for (const s of ["x*y*z", "a/b/c", "2+2+2", "snake_case_name", "~/src/x", "* bullet"]) assert.deepEqual(inlineRuns(s), [{ kind: "text", text: s }], s);
	assert.deepEqual(inlineRuns("*bold [[id:x][link]]*"), [{ kind: "bold", text: "bold " }, { kind: "link", text: "link", target: "id:x" }], "a link keeps its target inside emphasis");
	assert.deepEqual(inlineRuns(""), []);
});

test("active timestamps read as stamps: a calendar entry's time in words, and under its title", () => {
	assert.deepEqual(inlineRuns("<2026-12-15 Tue 08:30-16:30> and <2026-12-20 Sun>"), [
		{ kind: "stamp", text: "Tue Dec 15, 08:30–16:30", target: "<2026-12-15 Tue 08:30-16:30>" },
		{ kind: "text", text: " and " },
		{ kind: "stamp", text: "Sun Dec 20", target: "<2026-12-20 Sun>" },
	]);
	// Angle brackets that are not a timestamp stay as they are.
	for (const s of ["a <b> c", "<2026-1-1>", "x < y > z"]) assert.deepEqual(inlineRuns(s), [{ kind: "text", text: s }], s);
	assert.equal(runsHtml(inlineRuns("<2026-12-15 Tue 09:00>")), "<b>Tue Dec 15, 09:00</b>");
	const page = taskPage("* Day shift\n<2026-12-15 Tue 08:30-16:30>\nWard 4\n", "Jon", ROSTER, "2026-12-15", "");
	assert.deepEqual(page.when, { stamp: "<2026-12-15 Tue 08:30-16:30>", label: "today 08:30–16:30" });
	assert.equal(taskPage("* Plain\nNo time here.\n", "Jon", ROSTER, "2026-12-15", "").when, null);
});

test("Dialog's writers: the user's words, board notices, the dispatcher, June, and agents named only by the entry", () => {
	assert.deepEqual(participant({ who: "Jon", text: "hi" }, "Jon", ROSTER), { kind: "user", name: "Jon" });
	assert.deepEqual(participant({ who: "Jon", text: "Handed to pax on kit from June's board." }, "Jon", ROSTER), { kind: "event", event: "handoff", agent: "pax", host: "kit" });
	assert.deepEqual(participant({ who: "Jon", text: "Resumed with pi on cog from June's board." }, "Jon", ROSTER), { kind: "event", event: "resume", agent: "pi", host: "cog" });
	assert.equal(participant({ who: "Dispatcher", text: "x" }, "Jon", ROSTER).kind, "event");
	assert.equal(participant({ who: "June", text: "x" }, "Jon", ROSTER).kind, "june");
	assert.deepEqual(participant({ who: "Pax", text: "x" }, "Jon", ROSTER), { kind: "agent", name: "Pax", slug: "pax", harness: "claude" });
	assert.deepEqual(participant({ who: "Claude", text: "x" }, "Jon", ROSTER), { kind: "agent", name: "Claude", slug: "", harness: "claude" });
	// "Agent" is never pinned on whoever is assigned now.
	assert.deepEqual(participant({ who: "Agent", text: "x" }, "Jon", ROSTER), { kind: "agent", name: "Agent", slug: "", harness: "other" });
	// Another person's words are not the user's.
	assert.equal(participant({ who: "Ariel", text: "x" }, "Jon", ROSTER).kind, "agent");
});

test("the thread: day separators, notices, LOGBOOK changes at their times, and messages grouped by writer", () => {
	const h = readHeading(DELEGATED);
	const thread = dialogThread(h.dialog, h.logbook, "Jon", ROSTER);
	const shape = thread.map((x) => x.kind === "day" ? `day ${x.day}` : x.kind === "event" ? `event ${x.event}` : `${x.who.kind}:${x.who.name}${x.first ? " first" : ""}${x.last ? " last" : ""}`);
	assert.deepEqual(shape, [
		"day 2026-12-03", "user:Jon first last", "event handoff", "event dispatcher", "agent:Agent first last",
		"day 2026-12-04", "event handoff", "event state", "june:June first last", "event state", "agent:Pax first", "agent:Pax last",
	]);
	// The logged change sits at its time: WORK at 21:48 comes before June's 21:48 note, LOOK at 22:02 before Pax's 22:02.
	assert.deepEqual(thread.filter((x) => x.event === "state").map((x) => x.to), ["WORK", "LOOK"]);
	assert.deepEqual(dialogThread([], [], "Jon", ROSTER), []);
	// Without timestamps, entries keep their order and no day separator is invented.
	assert.deepEqual(dialogThread([{ who: "", at: "", text: "a" }, { who: "", at: "", text: "b" }], [], "Jon", []).map((x) => x.kind), ["message", "message"]);
});

test("every thread item has its own key, even the same change twice in a minute or a day come back to", () => {
	const logbook = [{ from: "TODO", to: "WORK", at: "[2026-12-05 Sat 09:00]" }, { from: "WORK", to: "TODO", at: "[2026-12-05 Sat 09:00]" }, { from: "TODO", to: "WORK", at: "[2026-12-05 Sat 09:00]" }];
	const entries = [{ who: "Jon", at: "[2026-12-05 Sat 10:00]", text: "a" }, { who: "Pax", at: "[2026-12-04 Fri 10:00]", text: "b" }, { who: "Jon", at: "[2026-12-05 Sat 11:00]", text: "c" }];
	const keys = dialogThread(entries, logbook, "Jon", ROSTER).map((x) => x.kind + "|" + x.key);
	assert.equal(new Set(keys).size, keys.length, keys.join(" "));
	assert.ok(keys.includes("day|day:2026-12-05#2"), keys.join(" "));
});

test("a message's links are all found", () => {
	const text = "* TODO T\n:LOGBOOK:\n- Pax [2026-12-05 Sat 10:00]: Done: [[file:~/a.org][the notes]], [[herdr:kit/claude:abc@t1][the session]] and [[https://example.com][site]].\n:END:\n";
	const page = taskPage(text, "Jon", ROSTER);
	const message = page.thread.find((x) => x.kind === "message");
	assert.deepEqual(message.links.map((l) => l.target), ["file:~/a.org", "herdr:kit/claude:abc@t1", "https://example.com"]);
});

test("property groups and secrets by name", () => {
	assert.equal(propertyGroup("id"), "identifier");
	assert.equal(propertyGroup("HEADLINE_AT"), "managed");
	assert.equal(propertyGroup("REVIEW"), "setting");
	assert.equal(propertyGroup("REVIEW_PHASE"), "managed");
	assert.equal(propertyGroup("DEPENDS"), "identifier");
	assert.equal(secretProperty("API_KEY"), true);
	assert.equal(secretProperty("KEYWORDS"), false);
});

test("planning stamps read as words, keeping times, ranges, repeats and warnings, while the Org text stays as it is", () => {
	const today = "2026-12-05";
	assert.equal(stampLabel("<2026-12-05 Sat>", today), "today");
	assert.equal(stampLabel("<2026-12-06 Sun 09:00-10:30 +1w>", today), "tomorrow 09:00–10:30 · every week");
	assert.equal(stampLabel("<2026-12-12 Sat .+2d -3d>", today), "Dec 12 · every 2 days after done · warns 3 days ahead");
	assert.equal(stampLabel("<2027-01-04 Mon ++1m>", today), "Jan 4 2027 · every month, missed ones skipped");
	assert.equal(stampLabel("[2026-12-04 Fri 14:03]", today), "yesterday 14:03");
	assert.equal(stampLabel("<2026-12-09 Wed 8:15 +1y --1d>", today), "Wed 8:15 · every year · warns 1 day ahead");
	for (const none of ["", "soon", undefined, null]) assert.equal(stampLabel(none, today), "");
	const page = taskPage(DELEGATED, "Jon", ROSTER, "2026-12-07");
	assert.deepEqual(page.planning, { scheduled: "<2026-12-08 Tue 09:00 +1w>", deadline: "<2026-12-19 Sat -2d>" });
	assert.deepEqual(page.planningLabels, { scheduled: "tomorrow 09:00 · every week", deadline: "Dec 19 · warns 2 days ahead" });
	// Without the boards' day the date still reads, by its weekday.
	assert.equal(taskPage(DELEGATED, "Jon", ROSTER).planningLabels.scheduled, "Tue 09:00 · every week");
	// The :SESSIONS: drawer goes to the sessions view; the Task view keeps the sections, keyed by title.
	assert.deepEqual(page.sections.map((s) => s.title), ["Scope", "Checklist [2/4]", "Findings", "Prototype"]);
	assert.deepEqual(page.sections.map((s) => s.key), ["Scope", "Checklist", "Findings", "Prototype"]);
	// A key is its titles from the top, numbered when repeated, so it stays when a section is added above.
	const keyed = (text) => { const out = []; const walk = (s) => { out.push(s.key); s.children.forEach(walk); }; taskPage(text, "Jon", ROSTER).sections.forEach(walk); return out; };
	assert.deepEqual(keyed("* TODO A\n** Plan [1/2]\n*** Notes\n** Notes\n** Notes\n"), ["Plan", "Plan\nNotes", "Notes", "Notes\t2"]);
	assert.deepEqual(keyed("* TODO A\n** New\n** Plan [2/2]\n*** Notes\n"), ["New", "Plan", "Plan\nNotes"]);
	assert.equal(page.sessionSection.title, "Sessions");
	assert.deepEqual(page.sessionLinks.map((l) => [l.text, l.target]), [["pi@cog/2026-12-03T1012", "herdr:cog/pi:01a1176c-3aa6-7717-a4c6-eaa0aa0a0833@t9"], ["claude@kit/2026-12-04T2148", "herdr:kit/claude:8419644e-636d-490b-bec0-3c28856a68a5@t2q"]]);
	// Only the heading's own drawer, after its other drawers; a section titled Sessions, as tasks had, stays a section.
	const kept = taskPage("* TODO A\n** Sessions\n- [[herdr:kit/pi:x][pi@kit/2026-12-07T1000]]\n** Notes\n*** B\n:SESSIONS:\n- [[herdr:kit/pi:y][pi@kit/2026-12-07T1100]]\n:END:\n", "Jon", ROSTER);
	assert.equal(kept.sessionSection, null);
	assert.deepEqual(kept.sessionLinks, []);
	assert.deepEqual(kept.sections.map((s) => s.title), ["Sessions", "Notes"]);
	assert.equal(kept.sessionDrawer, undefined, "the page carries the section, not the raw drawer");
	// Org puts a new LOGBOOK before an existing :SESSIONS:, but either order reads, and neither shows in the body.
	const swapped = taskPage("* LOOK A\n:SESSIONS:\n- [[herdr:kit/pi:z][pi@kit/2026-12-07T1200]]\n:END:\n:LOGBOOK:\n- State \"LOOK\"       from \"WORK\"       [2026-12-07 Mon 12:30]\n:END:\nBody.\n", "Jon", ROSTER);
	assert.deepEqual(swapped.sessionLinks.map((l) => l.text), ["pi@kit/2026-12-07T1200"]);
	assert.deepEqual(swapped.logbook.map((e) => e.to), ["LOOK"]);
	assert.deepEqual(swapped.body.map((b) => b.kind), ["para"]);
	// The ticket's fields carry the same words; the picker keeps the stored date, time and repeat flag.
	const detail = taskDetail({ key: "k", title: "T", project: "p", file: "f.org", scheduled: "<2026-12-08 Tue 09:00 +1w>", deadline: "<2026-12-19 Sat -2d>" }, "Jon", today, Date.parse("2026-12-05T12:00:00Z"));
	assert.equal(detail.scheduledLabel, "Tue 09:00 · every week");
	assert.equal(detail.deadlineLabel, "Dec 19 · warns 2 days ahead");
	assert.deepEqual(detail.scheduled, { date: "2026-12-08", time: "09:00" });
	assert.equal(detail.repeats, true);
});

test("a scheduled -N or --N is a delay before the agenda shows it, a deadline's a warning", () => {
	const today = "2026-12-07";
	assert.equal(stampLabel("<2026-12-08 Tue 09:00-10:30 +1y -2d>", today, "scheduled"), "tomorrow 09:00–10:30 · every year · shows 2 days later");
	assert.equal(stampLabel("<2026-12-08 Tue +1w --2d>", today, "scheduled"), "tomorrow · every week · shows 2 days later, first time only");
	// Without a repeat there is only a first time.
	assert.equal(stampLabel("<2026-12-08 Tue --2d>", today, "scheduled"), "tomorrow · shows 2 days later");
	assert.equal(stampLabel("<2026-12-19 Sat -2d>", today, "deadline"), "Dec 19 · warns 2 days ahead");
	const text = "* TODO Both\nSCHEDULED: <2026-12-08 Tue +1w --2d> DEADLINE: <2026-12-19 Sat -2d>\n";
	assert.deepEqual(taskPage(text, "Jon", ROSTER, today).planningLabels, { scheduled: "tomorrow · every week · shows 2 days later, first time only", deadline: "Dec 19 · warns 2 days ahead" });
	const detail = taskDetail({ key: "k", title: "T", project: "p", file: "f.org", scheduled: "<2026-12-08 Tue 09:00-10:30 +1y -2d>", deadline: "<2026-12-19 Sat -2d>" }, "Jon", today, Date.parse("2026-12-07T12:00:00Z"));
	assert.equal(detail.scheduledLabel, "tomorrow 09:00–10:30 · every year · shows 2 days later");
	assert.equal(detail.deadlineLabel, "Dec 19 · warns 2 days ahead");
});

test("a picked day keeps the stamp's range, repeater and cookies while the edit is on its way, as org-edit writes it", () => {
	// The same cases as org/tests/test-org-edit's kept.org.
	assert.equal(keptStamp("<2026-12-08 Tue 09:00-10:30 +1y -2d>", "2026-12-09 09:00"), "<2026-12-09 Wed 09:00-10:30 +1y -2d>");
	assert.equal(keptStamp("<2026-12-15 Tue 09:00-10:30 -3d>", "2026-12-16 09:00"), "<2026-12-16 Wed 09:00-10:30 -3d>");
	assert.equal(keptStamp("<2026-12-09 Wed 09:00-10:30 +1y -2d>", "2026-12-09 14:00"), "<2026-12-09 Wed 14:00-15:30 +1y -2d>");
	assert.equal(keptStamp("<2026-12-08 Tue +1w --2d>", "2026-12-09"), "<2026-12-09 Wed +1w --2d>");
	assert.equal(keptStamp("<2026-12-08 Tue>", "2026-12-09"), "<2026-12-09 Wed>");
	assert.equal(keptStamp("<2026-12-08 Tue .+1d/3d>", "2026-12-09"), "<2026-12-09 Wed .+1d/3d>");
	assert.equal(keptStamp("<2026-12-08 Tue 20:00-23:00>", "2026-12-08 22:00"), undefined);
	assert.equal(keptStamp("<2026-12-08 Tue>--<2026-12-10 Thu>", "2026-12-09"), undefined);
	assert.equal(keptStamp(undefined, "2026-12-09 9:00"), "<2026-12-09 Wed 09:00>");
	const task = { key: "k", title: "T", scheduled: "<2026-12-08 Tue +1w --2d>", deadline: "<2026-12-15 Tue 09:00-10:30 -3d>" };
	assert.equal(pendingTask(task, { action: "schedule", when: "2026-12-09" }).scheduled, "<2026-12-09 Wed +1w --2d>");
	assert.equal(pendingTask(task, { action: "deadline", when: "2026-12-16 09:00" }).deadline, "<2026-12-16 Wed 09:00-10:30 -3d>");
	// A move org-edit refuses shows the stamp as it is until the refusal comes back.
	assert.equal(pendingTask({ key: "k", scheduled: "<2026-12-08 Tue 20:00-23:00>" }, { action: "schedule", when: "2026-12-08 22:00" }).scheduled, "<2026-12-08 Tue 20:00-23:00>");
});

test("a relative file: link starts from its heading's Org file folder, so a reply's attachment opens on both clients", () => {
	const dir = "~/org/projects/demo";
	assert.equal(fromHeadingFile("file:data/11/1/a b.png", dir), "file:~/org/projects/demo/data/11/1/a b.png");
	assert.equal(fromHeadingFile("file:./notes.txt", dir), "file:~/org/projects/demo/notes.txt");
	assert.equal(fromHeadingFile("file:../b.org", dir), "file:~/org/projects/b.org");
	assert.equal(fromHeadingFile("file:../../../../x", "~/a"), "file:~/../../../x", "never above ~ by popping it; the rest stays for the opener to refuse");
	for (const kept of ["file:/etc/hosts", "file:~/org/x.org", "https://x.y/data/a", "id:abc", "file:"]) assert.equal(fromHeadingFile(kept, dir), kept);
	assert.equal(fromHeadingFile("file:data/a", ""), "file:data/a", "with no folder it is left as written");
	const text = "* LOOK Hand off\nSee [[file:notes/a.txt][a]].\n** Scope\nAlso [[file:../b.org][b]].\n** Notes\nNone.\n";
	const said = text.replace("* LOOK Hand off\n", "* LOOK Hand off\n:LOGBOOK:\n- Jon [2026-12-06 Sun 10:00]: Here. Attached: [[file:data/11/1/a b.png][a b.png]]\n:END:\n");
	const targets = (page) => JSON.stringify(page).match(/"target":"[^"]*"/g);
	assert.deepEqual(targets(taskPage(said, "Jon", [], "2026-12-06", dir)), ['"target":"file:~/org/projects/demo/notes/a.txt"', '"target":"file:~/org/projects/b.org"', '"target":"file:~/org/projects/demo/data/11/1/a b.png"', '"target":"file:~/org/projects/demo/data/11/1/a b.png"']);
	assert.deepEqual(targets(taskPage(said, "Jon", [], "2026-12-06")), ['"target":"file:notes/a.txt"', '"target":"file:../b.org"', '"target":"file:data/11/1/a b.png"', '"target":"file:data/11/1/a b.png"'], "the Org text itself is unchanged");
});

test("a clanker's directives read as Org: headings at their own level, blocks under them, markup as styled text", () => {
	const rows = orgRows("You are *wrench*.\n\n- one\n- two\n\n** Voice\nA drawl.\n* Top\n#+begin_src sh\nls\n#+end_src\n** Dialog\nnot a Dialog here");
	assert.deepEqual(rows.map((r) => r.kind === "heading" ? `${r.level}:${r.title}` : r.block.kind), ["para", "list", "2:Voice", "para", "1:Top", "src", "2:Dialog", "para"]);
	assert.deepEqual(orgRows(""), []);
	assert.deepEqual(rows[0].block.runs, [{ kind: "text", text: "You are " }, { kind: "bold", text: "wrench" }, { kind: "text", text: "." }], "with runs, as the phone draws them");
	assert.equal(runsHtml(inlineRuns("=a<b= *b* /c/ _d_ [[https://x.org][x]]")), "<tt>a&lt;b</tt> <b>b</b> <i>c</i> <u>d</u> <a href=\"https://x.org\">x</a>");
});

test("the terminal page's media: what the last reply named, and the path a tap or Ctrl+click lands on", async () => {
	const Board = await import("../desktop/board.mjs");
	const said = Board.saidMedia({ cwd: "/home/jon/rba", said: { at: 5, text: "Before: ~/shots/a.png, after: [b](out/b.jpg)." } });
	assert.deepEqual(said.refs.map((r) => r.path), ["/home/jon/rba/out/b.jpg", "~/shots/a.png"]);
	assert.equal(said.key, "5|/home/jon/rba/out/b.jpg|~/shots/a.png");
	assert.notEqual(Board.saidMedia({ cwd: "/home/jon/rba", said: { at: 9, text: "Now ~/shots/c.png" } }).key, said.key, "a later reply with other media brings the strip back");
	assert.deepEqual(Board.saidMedia({ said: { at: 5, text: "No pictures." } }), { key: "", refs: [] });
	assert.deepEqual(Board.saidMedia(null), { key: "", refs: [] });
	const line = "see /home/a/shot.png, [x](~/r/c.jpg) or [[file:data/d.pdf][d]] then clip.mp4:12 and notes.org";
	const at = (w) => Board.mediaAt(line, line.indexOf(w), "/w/rba")?.path ?? null;
	assert.equal(at("shot"), "/home/a/shot.png", "a bare path, without the comma after it");
	assert.equal(at("c.jpg"), "~/r/c.jpg", "a Markdown link's target");
	assert.equal(at("d.pdf"), "/w/rba/data/d.pdf", "an Org file: link, from the terminal's folder");
	assert.equal(at("clip"), "/w/rba/clip.mp4", "a line number is not part of it");
	assert.equal(at("notes"), null, "not media");
	assert.equal(at("see"), null);
	assert.equal(Board.mediaAt(line, line.indexOf(" then"), "/w"), null, "a space");
	assert.equal(Board.mediaAt("clip.mp4", 0), null, "relative, with no folder");
	assert.deepEqual(Board.mediaAt("/x/y.webm", 0), { path: "/x/y.webm", kind: "video", name: "y.webm" });
});

test("media a message or a desk paragraph names: Org and Markdown links, bare paths, relative links from the heading's folder", async () => {
	const Board = await import("../desktop/board.mjs");
	const Heading = await import("../desktop/heading.mjs");
	const text = "see [[file:shots/a.png][the shot]], /home/jon/clip.mp4, ~/org/b.pdf. [c](/tmp/c.ogg) and ![](rel.png), https://x.com/y.png, [[file:notes.org]] and [[file:a.png::2]]";
	assert.deepEqual(Board.mediaRefs(text, "~/org/projects/p").map((r) => [r.path, r.kind]), [
		["~/org/projects/p/shots/a.png", "picture"],
		["~/org/projects/p/a.png", "picture"],
		["/tmp/c.ogg", "audio"],
		["~/org/projects/p/rel.png", "picture"],
		["/home/jon/clip.mp4", "video"],
		["~/org/b.pdf", "pdf"],
	]);
	assert.deepEqual(Board.mediaRefs("[[file:shots/a.png]] ![](rel.png) /x/y.webm").map((r) => r.path), ["/x/y.webm"], "relative links need the folder");
	assert.equal(Board.mediaRefs(Array.from({ length: 12 }, (_, i) => `/m/${i}.png`).join(" ")).length, 8, "at most eight");
	assert.equal(Board.mediaUrl("https://june.bot/media/K/", "cog", "~/org/b c.pdf"), "https://june.bot/media/K/cog/~%2Forg%2Fb%20c.pdf");
	assert.equal(Board.mediaUrl("https://june.bot/media/K/", "", "/a.png"), "https://june.bot/media/K/any/%2Fa.png", "no host: wherever it is");
	assert.equal(Board.mediaUrl("", "cog", "/a.png"), "", "no base yet");
	assert.equal(Heading.fromHeadingFile("file:x.png", "~/org/w"), "file:~/org/w/x.png", "still read from heading.mjs");
	const page = Heading.taskPage("* WORK Task\nThe result: [[file:out/r.png]]\n- the clip /tmp/c.mp4\n", "Jon", [], "2026-12-14", "~/org/projects/p");
	assert.deepEqual(page.body[0].media.map((r) => r.path), ["~/org/projects/p/out/r.png"]);
	assert.deepEqual(page.body[1].items[0].media.map((r) => r.kind), ["video"]);
	const rows = Board.threadRows({ items: [{ kind: "you", text: "show me", at: 1 }, { kind: "said", text: "Here: /home/jon/org/x.png", final: true, at: 2 }] }, 3, 40).rows;
	assert.deepEqual(rows.map((r) => r.media.map((m) => m.path)), [[], ["/home/jon/org/x.png"]]);
});

const words = (runs) => runs.map((r) => (r.kind === "text" ? r.text : r.kind + ":" + r.text + (r.target ? "@" + r.target : "")));

test("a link to an Org or Markdown document, or an Org ID, is one the sheet reads; any other is not", () => {
	for (const link of ["file:~/org/a/b.org", "file:/home/a/x.md::#set-up", "file:~/a b/C.ORG::*A/B :: c", "id:16c9cb10-9615-4ee8-8976-f33d008c123f"]) assert.equal(documentLink(link), link);
	assert.equal(documentLink("file:///home/a/x.org"), "file:/home/a/x.org");
	for (const link of ["edit:file:~/org/a.org", "file:~/src/june/", "file:~/a/x.png", "file:x.org", "https://example.com/README.md", "herdr:kit/pi:1", "", null]) assert.equal(documentLink(link), "", String(link));
	assert.equal(documentName("file:~/org/a/b.org::*X"), "b.org");
	assert.equal(documentName("id:16c9cb10-9615-4ee8-8976-f33d008c123f"), "");
});

test("a whole Org file reads as a page: its title, its words, its sections open, and links that start from it", () => {
	const page = documentPage({ format: "org", path: "~/org/p/t/review.org", dir: "~/org/p/t", text: "#+TITLE: The [[id:aaaaaaaa][big]] review\n#+CATEGORY: x\n\nSee [[file:../notes.org::*Keys][notes]], [[*Second][below]] and *[[./more.md][more]] too*.\n\n* DONE First [1/2]\n:PROPERTIES:\n:ID: 1\n:END:\n- [X] a\n- [ ] b\n** Dialog\n- Jon [2026-12-14 Mon]: hi\n* Second\n#+begin_quote\nSaid [[https://e.com][there]].\n#+end_quote\n" });
	assert.deepEqual([page.title, page.state, page.name, page.note, page.done, page.all], ["The big review", "", "review.org", "", 1, 2]);
	assert.deepEqual(page.body.map((b) => b.kind), ["para"], "no settings lines");
	assert.deepEqual(words(page.body[0].runs), ["See ", "link:notes@file:~/org/p/notes.org::*Keys", ", ", "link:below@file:~/org/p/t/review.org::*Second", " and ", "link:more@file:~/org/p/t/more.md", "bold: too", "."]);
	assert.deepEqual(page.sections.map((s) => [s.state, s.label, s.blocks.map((b) => b.kind), s.children.map((c) => c.label)]), [["DONE", "First", ["list"], ["Dialog"]], ["", "Second", ["quote"], []]], "no drawers, and Dialog a section like any other");
	assert.deepEqual(words(page.sections[1].blocks[0].runs), ["Said ", "link:there@https://e.com", "."]);
	assert.deepEqual(page.start, ["First", "First\nDialog", "Second"]);
});

test("one heading of an Org file reads as a page of its own, and a long file opens folded", () => {
	const page = documentPage({ format: "org", path: "~/org/p/p.org", dir: "~/org/p", line: 12, text: "** LOOK Fix it :ui:\nSCHEDULED: <2026-12-14 Mon>\n:PROPERTIES:\n:ID: 1\n:END:\nBody.\n*** Scope\nAll.\n" });
	assert.deepEqual([page.title, page.state, page.body.length, page.sections.map((s) => s.label)], ["Fix it", "LOOK", 1, ["Scope"]]);
	const long = "word ".repeat(6000);
	const folded = documentPage({ format: "org", path: "~/x.org", dir: "~", text: `* A\n${long}\n* B\n`, missing: "*Gone", outlined: true });
	assert.deepEqual(folded.start, []);
	assert.equal(folded.title, "x.org");
	assert.equal(folded.note, "“Gone” is not in x.org now; this is all of it. Too long to show whole: pick a heading.");
	assert.deepEqual(documentPage({ format: "org", path: "~/x.org", dir: "~", text: `* A\n${long}\n** In\n` }).start, ["A"], "one section over everything opens");
	assert.deepEqual(documentPage({ format: "org", path: "~/x.org", dir: "~", text: "" }).sections, []);
});

test("Markdown's inline markup reads as Org's runs do", () => {
	assert.deepEqual(words(markdownRuns("A **bold** and *it* _too_, `a*b*` ~~no~~ snake_case_name 2*3*4 \\*x\\*<br>y")), ["A ", "bold:bold", " and ", "italic:it", " ", "italic:too", ", ", "code:a*b*", " ", "strike:no", " snake_case_name 2*3*4 *x*\ny"]);
	assert.deepEqual(words(markdownRuns("[a `b`](c.md#d \"t\") ![pic](p.png) <https://e.com/x> https://e.com/y. **[l](m.md) n**")), ["link:a b@c.md#d", " ", "link:pic@p.png", " ", "link:https://e.com/x@https://e.com/x", " ", "link:https://e.com/y@https://e.com/y", ". ", "link:l@m.md", "bold: n"]);
	assert.deepEqual(words(markdownRuns("[![badge](b.svg)](https://ci)")), ["link:badge@https://ci"]);
	assert.deepEqual(words(markdownRuns("``a ` b`` <b>x</b> 1 < 2 > 0")), ["code:a ` b", " x 1 < 2 > 0"]);
});

test("a Markdown file reads as the same page: its one title lifted, sections nested, and its blocks the desk's", () => {
	const page = documentPage({ format: "md", path: "~/src/r/README.md", dir: "~/src/r", text: "---\nname: x\n---\nThe *Tool*\n=====\n\nRead [the guide](docs/guide%20a.md#set-up), [below](#use) and [ref][r].\n\n<!-- hid -->\n## Set up\n\n1. one\n   - [x] in\n2. two\n\n```sh\n# no heading\n```\n\n| a | b |\n|---|---|\n| `1` | [x](y.md) |\n\n### Deeper\n> quoted **it**\n\n## Use\n\n[r]: https://e.com/r\n" });
	assert.deepEqual([page.title, page.name], ["The Tool", "README.md"]);
	assert.deepEqual(page.body.map((b) => b.kind), ["drawer", "para"]);
	assert.deepEqual(words(page.body[1].runs), ["Read ", "link:the guide@file:~/src/r/docs/guide a.md::#set-up", ", ", "link:below@file:~/src/r/README.md::#use", " and ", "link:ref@https://e.com/r", "."]);
	assert.deepEqual(page.sections.map((s) => [s.label, s.children.map((c) => c.label)]), [["Set up", ["Deeper"]], ["Use", []]]);
	const [list, code, table] = page.sections[0].blocks;
	assert.deepEqual(list.items.map((i) => [i.mark, i.depth, i.check, i.text]), [["1.", 0, null, "one"], ["•", 1, true, "in"], ["2.", 0, null, "two"]]);
	assert.deepEqual([code.kind, code.lang, code.text], ["src", "sh", "# no heading"]);
	assert.deepEqual(table.cells.map((r) => r.map((c) => words(c).join(""))), [["a", "b"], ["code:1", "link:x@file:~/src/r/y.md"]]);
	assert.deepEqual(words(page.sections[0].children[0].blocks[0].runs), ["quoted ", "bold:it"]);
	assert.equal(documentPage({ format: "md", path: "~/a.md", dir: "~", text: "Plain.\n\n# One\n\n# Two\n" }).title, "a.md");
});

test("what LOGBOOK records as said is the thread, and a quoted change is not a change", () => {
	const text = `* LOOK Record in LOGBOOK
:PROPERTIES:
:ID:       0b5d9a52-1111-4222-8333-444455556666
:END:
:LOGBOOK:
- Jon [2026-12-14 Mon 11:00]: No, keep "- State "DONE" from "LOOK" [2026-12-14 Mon 10:00]" out of it.
- Pax [2026-12-14 Mon 10:30]: Done? See State "DONE" from "LOOK" [2026-12-14 Mon 10:00] in the log.
- State "LOOK"       from "WORK"       [2026-12-14 Mon 10:30] \\\\
  Asked whether it is done.
- Note taken on [2026-12-14 Mon 09:00] \\\\
  An Org note, not words.
:END:
Body.

** Dialog
- Agent [2026-12-13 Sun 09:00]: Not read any more.
`;
	const h = readHeading(text);
	assert.deepEqual(h.logbook, [{ to: "LOOK", from: "WORK", at: "[2026-12-14 Mon 10:30]" }]);
	assert.deepEqual(h.dialog.map((e) => `${e.who} ${e.at}`), ["Pax [2026-12-14 Mon 10:30]", "Jon [2026-12-14 Mon 11:00]"]);
	assert.equal(h.dialog[0].text, 'Done? See State "DONE" from "LOOK" [2026-12-14 Mon 10:00] in the log.');
	// An old Dialog section is only a section now, and the body reads as before.
	assert.deepEqual(h.sections.map((s) => s.title), ["Dialog"]);
	assert.equal(h.body.length, 1);
	const thread = taskPage(text, "Jon", ROSTER, "2026-12-14", "").thread;
	assert.deepEqual(thread.filter((x) => x.kind !== "day").map((x) => x.kind === "event" ? `state ${x.to}` : x.who.name), ["state LOOK", "Pax", "Jon"]);
	// Nothing said: null.
	assert.equal(readHeading("* TODO Plain\n:LOGBOOK:\n- State \"TODO\"       from \"WORK\"       [2026-12-14 Mon 10:30]\n:END:\n").dialog, null);
	// A linked document is read whole, with no dialog taken out of it.
	assert.equal(readHeading(text, true).dialog, null);
});

test("terminal pictures use only unambiguous matches in the reply strip, in terminal order", () => {
	const sample = (color, aspect = 1.85) => ({ aspect, pixels: Array(1024).fill(color) });
	const menu = sample(0xfffefefe);
	menu.pixels.fill(0xff223344, 0, 150);
	const reduced = { aspect: 502 / 272, pixels: menu.pixels.map(p => p - 0x010101) };
	const controls = sample(0xff333333, 0.5);
	const changed = { ...menu, pixels: menu.pixels.slice() };
	changed.pixels[12] = 0xffffffff;
	assert.deepEqual(terminalOriginals([controls, reduced], [menu, controls]), [1, 0]);
	assert.deepEqual(terminalOriginals([reduced], [changed]), [-1], "a local edit on a mostly white screenshot");
	assert.deepEqual(terminalOriginals([reduced], [menu, reduced]), [-1], "two plausible originals");
	assert.deepEqual(terminalOriginals([menu, reduced], [menu]), [-1, -1], "two tiles cannot both claim one file");
	assert.deepEqual(terminalOriginals([menu], [{ ...menu, aspect: 1 }]), [-1]);
	assert.deepEqual(terminalOriginals([menu], [menu, null]), [-1]);
	assert.deepEqual(terminalOriginals([menu], []), [-1]);
	// Among the session's own pictures one that cannot be read is passed over, and a copy of one is not a second one.
	assert.deepEqual(sessionOriginals([reduced], [null, controls, menu, { ...menu }]), [2]);
	const grey = sample(0xff808080);
	const off = (by, pixels = grey.pixels) => ({ aspect: grey.aspect, pixels: pixels.map((p) => p + by) });
	assert.deepEqual(sessionOriginals([grey], [off(0x040404), off(-0x040404)]), [-1], "two as near as each other");
	assert.deepEqual(sessionOriginals([grey], [off(-0x080808)]), [-1], "none near");
	const patched = grey.pixels.map((p, i) => (i < 20 ? p + 0x303030 : p));
	assert.deepEqual(sessionOriginals([grey], [off(-0x020202, patched), off(-0x020202)]), [1], "not the screenshot from before a small change");
	assert.deepEqual(sessionOriginals([grey], [off(-0x040404)], true), [-1], "a nearer one may still come");
	assert.deepEqual(sessionOriginals([grey], [off(-0x040404)]), [0]);
	assert.deepEqual(sessionOriginals([reduced], [null]), [-1]);
});

test("a session's pictures are the ones sent, read and named, newest first, and one found takes its small copy's place", () => {
	const thread = { items: [
		{ kind: "you", text: "look at ~/shots/a.png", pictures: ["/tmp/s/images/2.png", "/tmp/s/images/3.png"] },
		{ kind: "tools", count: 2, names: ["Read"], pictures: ["/src/read.png"] },
		{ kind: "said", text: "See /src/after.png and /src/film.mp4, beside /src/read.png." },
		{ kind: "you", text: "", pictures: ["/tmp/s/images/7.png"] },
	] };
	assert.deepEqual(threadPictures(thread, "/src").map((p) => p.path), ["/tmp/s/images/7.png", "/src/after.png", "/src/read.png", "/tmp/s/images/3.png", "/tmp/s/images/2.png", "~/shots/a.png"]);
	assert.equal(threadPictures(thread)[0].name, "Image #7");
	assert.deepEqual(threadPictures(null), []);
	const one = { terminalKey: "1", url: "data:1" }, two = { terminalKey: "2", url: "data:2" };
	const better = sharpened({ ...one, at: 0, set: [one, two] }, "2", "https://x/2.png", "Image #2");
	assert.equal(better.originalUrl, undefined);
	assert.deepEqual(better.set, [one, { ...two, originalUrl: "https://x/2.png", name: "Image #2" }]);
	assert.equal(sharpened(two, "2", "u", "n").originalUrl, "u");
});
