import assert from "node:assert/strict";
import { copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { BACKGROUND_CONTEXT as BG } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import type { Agenda, Agents, Task } from "../src/board.ts";
import { Client, type Reply } from "../src/protocol.ts";
import { ago, boxesOf, type Card, changed, count, crawl, deeper, Desk, doing, further, jobOf, JOKES, oclock, onAir, type Job, visit } from "../src/radio-desk.ts";
import { approval, notesOf, reportsOf } from "../src/radio-notes.ts";
import { type Rules, rulesOf } from "../src/radio-rules.ts";
import { setUser } from "../src/user.ts";
import { type Ask, gistOf, numbers, sayable, setPhrases, short, unsupported, Writer } from "../src/radio-script.ts";
import { createRadio, type RadioItem } from "../src/radio.ts";
// @ts-expect-error Plain JavaScript, shared with QML and the phone.
import * as Player from "../desktop/radio.mjs";
import { speechHub } from "../src/speech.ts";
import type { ViewItem } from "../src/transcript.ts";
import { ask as askJune, openTestDaemon, tempDir, until } from "./helpers.ts";

const NOW = new Date(2026, 11, 29, 14, 2).getTime(), MINUTE = 60_000;
const task = (key: string, more: Partial<Task> = {}): Task => ({ key, file: "projects/shed/shed.org", line: 1, level: 1, title: `Mend the ${key} hinge`, state: "WORK", tags: ["live"], path: [], project: "Shed", agent: "moss", sessions: [], revision: "1", ...more });
const agendaOf = (...tasks: Task[]): Agenda => ({ generatedAt: NOW, today: "2026-12-29", overdue: [], days: [{ date: "2026-12-29", entries: [] }], tasks: Object.fromEntries(tasks.map((t) => [t.key, t])), counts: {}, projects: [] });
const agentsOf = (more: Partial<Agents> = {}) => ({ generatedAt: NOW, user: "Alex", hosts: [], workers: [], needs: [], queued: [], reviewing: [], recent: [], snoozed: [], tasks: {}, ...more }) as Agents;
const CREW = new Map([["moss", "Moss"], ["dot", "Dot"]]);
const quiet = { info() {}, warn() {} };
const cardOf = (more: Partial<Card> = {}): Card => ({ key: "k", kind: "recap", title: "Mend the gate hinge", facts: ["The clanker finished about 20 minutes ago."], who: "Moss", report: "The hinge is oiled and 33 screws are tight.", state: "LOOK", at: NOW, ...more });

test("times and counts are words, whatever the hour", () => {
	assert.equal(ago(NOW - 21 * MINUTE, NOW), "about 20 minutes ago");
	assert.equal(ago(NOW - 26 * 60 * MINUTE, NOW), "yesterday afternoon");
	const at = (hour: number, minute: number) => oclock(new Date(2026, 11, 29, hour, minute).getTime());
	assert.equal(oclock(NOW), "about two o'clock in the afternoon");
	assert.equal(at(23, 58), "about midnight");
	assert.equal(at(0, 2), "about midnight");
	assert.equal(at(0, 4), "about five past twelve at night");
	assert.equal(at(0, 45), "about quarter to one at night");
	assert.equal(at(2, 45), "about quarter to three in the dead of night");
	assert.equal(at(4, 58), "about five o'clock in the morning");
	assert.equal(at(10, 45), "about quarter to eleven in the morning");
	assert.equal(at(11, 58), "about noon");
	assert.equal(at(12, 0), "about noon");
	assert.equal(at(12, 15), "about quarter past twelve in the afternoon");
	assert.equal(at(18, 0), "about six o'clock in the evening");
	assert.equal(at(22, 45), "about quarter to eleven at night");
	assert.equal(count(1, "job is", "jobs are"), "one job is");
	assert.equal(count(40, "gig"), "40 gigs");
});

test("June does not greet the wrong part of the day", async () => {
	const opening = (hour: number): Card => { const now = new Date(2026, 11, 29, hour, 45).getTime(); return { key: "opening", kind: "opening", title: "", at: now, facts: [`It is ${oclock(now)}.`, "Five jobs on the go."] }; };
	const why = (text: string, hour: number) => unsupported(text, opening(hour), []);
	assert.equal(why("Morning, you. It's about quarter to eleven, with five jobs on the go.", 22), "time of day");
	assert.equal(why("Morning, you. It's about quarter to eleven, with five jobs on the go.", 10), "");
	for (const line of ["Evening, you. Five jobs on the go.", "Five jobs on the go tonight.", "Quarter to eleven at night, and five jobs on the go."]) assert.equal(why(line, 22), "", line);
	assert.equal(why("Evening, you. Five jobs on the go.", 14), "time of day");
	assert.equal(why("Five jobs on the go this arvo.", 14), "");
	assert.equal(unsupported("Moss had a go at the hinge this morning.", cardOf({ facts: ["The clanker finished yesterday evening."] }), ["Moss"]), "time of day");
	const { lines } = await new Writer({ names: () => [], ask: async () => "Morning, you. Five jobs on the go." }).write(opening(22));
	assert.match(lines.map((l) => l.text).join(" "), /quarter to eleven at night/);
	assert.doesNotMatch(lines.map((l) => l.text).join(" "), /Morning, you/);
});

test("only work of the projects is on the air", () => {
	assert.equal(onAir(task("a")), true);
	assert.equal(onAir(task("a", { file: "areas/health.org" })), false);
	assert.equal(onAir(task("a", { file: "finance/finance.org" })), false);
	assert.equal(onAir(task("a", { file: "projects/finance/finance.org" })), false, "nor when they are kept as a project");
	assert.equal(onAir(task("a", { file: "projects/health/notes.org" })), false);
	assert.equal(onAir(task("a", { file: "projects/family-christmas-gifts/family-christmas-gifts.org" })), false);
	assert.equal(onAir(task("a", { file: "projects/taxi-app/taxi-app.org" })), true);
	assert.equal(onAir(task("a", { tags: ["Private"] })), false);
	assert.equal(onAir(task("a", { protected: true })), false);
	const { agent: _, ...nobodys } = task("a");
	assert.equal(onAir(nobodys), false, "a task no worker had is Alex's own");
});

test("work in a file, a folder or under a tag that RADIO.org keeps off the air is not told, in no place", async (t) => {
	const secret = task("treehouse", { file: "projects/shed-surprise/shed-surprise.org" }), hushed = task("cake", { tags: ["Quiet"] });
	const rules = () => rulesOf("* Off the air\n- Health\n- =projects/shed-surprise/=\n- =:quiet:=\n- \"Project Merlin\"\n");
	assert.deepEqual([secret, hushed, task("door")].map((x) => onAir(x, rules())), [false, false, true]);
	assert.equal(onAir(task("a", { file: "projects/salon/bookings.org" }), rulesOf("* Bookings\n- =projects/salon/bookings.org= :: clinic\n")), false, "nor in a diary of bookings");
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const s = station(tmp.dir, [secret, hushed, task("merlin", { title: "Paint Project_Merlin" }), task("door"), told("gate")], { rules }), me = s.join("desk");
	me.do("on"); await me.ready(3);
	for (let i = 0; i < 12 && me.at().next!.length > 0; i++) { me.say(); await sleep(5); }
	assert.doesNotMatch(JSON.stringify(me.replies), /treehouse|shed-surprise|cake|merlin/i); assert.match(JSON.stringify(me.replies), /door hinge/);
	assert.deepEqual(me.at().headlines!.map((h) => h.text), ["Mend the door hinge"]);
	me.do("off"); await s.move(); me.replies.length = 0; me.do("on");
	assert.deepEqual(me.replies[0]!.headlines, [], "nor are the last programme's headlines the first of the next");
});

test("every joke gets on the air, and a headline keeps its count", async () => {
	for (const joke of JOKES) assert.notEqual(sayable(joke), "", joke);
	const job = jobOf(task("review", { title: "Review the code for the gate" }), CREW, [{ done: true, words: "a" }, { done: false, words: "b" }]);
	assert.deepEqual(new Writer({ names: () => [] }).headlines(crawl([job], NOW)), [{ tag: "Moss", text: "Review the code for the gate, 1 of 2 done" }]);
});

test("a checklist is read from its own heading alone", () => {
	const text = "* WORK Mend it\n- [ ] Not this one\n** Checklist\n- [X] Find the oil.\n- [-] Oil it.\n** Notes\n- [ ] Nor this\n";
	assert.deepEqual(boxesOf(text), [{ done: true, words: "Find the oil." }, { done: false, words: "Oil it." }]);
	assert.deepEqual(boxesOf("* WORK x\n** Checklist\n- [ ] Last"), [{ done: false, words: "Last" }]);
	assert.deepEqual(boxesOf("* WORK x\nwords"), []);
	const child = "** TODO Settle with the neighbour :private:\n*** Checklist\n- [ ] Ring the solicitor.\n";
	assert.deepEqual(boxesOf(`* LOOK x\nwords\n${child}`), [], "a child's is the child's own, which may be private");
	assert.deepEqual(boxesOf(`** LOOK x\n${child.replaceAll("** ", "*** ")}*** Checklist\n- [X] Oil it.\n`), [{ done: true, words: "Oil it." }]);
});

test("a move on the board is news, once and of the right kind", () => {
	const job = (state: string, more: Partial<Task> = {}) => jobOf(task("gate", { state, ...more }), CREW);
	assert.equal(changed(job("AUTO"), job("WORK"), NOW)?.facts[0], "Work on this has just started.");
	assert.equal(changed(job("LOOK"), job("WORK"), NOW)?.facts[0], "Work on this is under way again.");
	assert.equal(changed(job("WORK"), job("LOOK", { asked: "[x]" }), NOW)?.kind, "question");
	const done = changed(job("WORK"), job("LOOK", { headline: { text: "It swings.", state: "LOOK", at: NOW } }), NOW)!;
	assert.deepEqual([done.kind, done.report, done.who], ["finish", "It swings.", "Moss"]);
	const asks = (at: number) => changed(job("WORK"), job("LOOK", { asked: "[x]", headline: { text: "Should it squeak?", state: "LOOK", at } }), NOW)!;
	assert.deepEqual([asks(NOW).kind, asks(NOW).report], ["question", "Should it squeak?"], "a question comes in the clanker's own words");
	assert.equal(asks(NOW - 60 * MINUTE).report, undefined, "but not with what it last said of something else");
	assert.equal(changed(undefined, job("DONE"), NOW), undefined);
	assert.equal(changed(job("WORK"), job("WORK"), NOW), undefined);
	const steps = (n: number): Job => { const { unread: _, ...read } = job("WORK"); return { ...read, boxes: [0, 1, 2].map((i) => ({ done: i < n, words: `step ${i}` })) }; };
	assert.deepEqual(changed(steps(1), steps(2), NOW)?.facts, ["Just ticked off: step 1", "That makes two of three steps done."]);
	assert.equal(changed(steps(2), steps(1), NOW), undefined, "a step taken back is no news");
	assert.deepEqual([visit(steps(0), NOW).facts, visit(steps(1), NOW).facts], [["None of three steps are done.", "The first: step 0"], ["One of three steps are done.", "The step after that: step 1"]]);
	assert.equal(changed(job("WORK"), steps(2), NOW), undefined, "nor are those done before its list could be read");
	const again = [job("LOOK", { asked: "[1]" }), job("WORK", { asked: "[1]" }), job("LOOK", { asked: "[1]" }), job("LOOK", { asked: "[2]" })];
	assert.equal(changed(again[1], again[2]!, NOW + 1)!.key, changed(undefined, again[0]!, NOW)!.key, "a question put back after a turn is the same one");
	assert.notEqual(changed(again[1], again[3]!, NOW)!.key, changed(undefined, again[0]!, NOW)!.key);
	assert.equal(jobOf(task("gate", { agent: "claude" }), CREW).who, undefined, "a harness is nobody's name");
	assert.equal(jobOf(task("gate", { sessions: ["herdr:kit/codex:abc@t1"] }), CREW).harness, "codex");
});

test("of a session only the kind of each step is told", () => {
	const steps = ["Bash npm test -- SECRET-THING", "Bash npm test", "Read /home/alex/private.txt"].map((text) => ({ kind: "tool" as const, text }));
	const facts = doing([...steps, { kind: "note", text: "I read private.txt" }]);
	assert.deepEqual(facts, ["Lately it has mostly been running tests.", "The latest was reading and checking."]);
	assert.deepEqual(doing(steps.slice(0, 2)), []);
});

test("what a model says must be on the card", () => {
	assert.deepEqual([...numbers("thirty-three and 12, twenty")], [33, 12, 20]);
	assert.deepEqual([...numbers("at noon")], [12], "noon is a time, which has to be on the card like any other");
	const why = (text: string, card = cardOf()) => unsupported(text, card, ["Moss", "Dot", "Ångström"]);
	assert.equal(why("Moss has had thirty-three screws to deal with."), "");
	assert.equal(why("Moss has had forty screws to deal with."), "number 40");
	assert.equal(why("Dot had a go at it as well."), "name Dot");
	assert.equal(why("Ångström had a go at it as well."), "name Ångström");
	assert.equal(why("A dot of oil goes a long way."), "", "a word is not a name");
	assert.equal(why("It crashed on the way in, poor thing."), "claim crash");
	assert.equal(why("All finished, that one."), "", "its state says so");
	assert.equal(why("All finished, that one.", cardOf({ state: "WORK", report: "It turns.", facts: [] })), "claim finish");
	const busy = cardOf({ kind: "visit", state: "WORK", title: "Fix the gate and deploy it", facts: ["Two of five steps are done."], report: undefined as never });
	assert.equal(why("Moss is fixing the gate, and it looks like a long one.", busy), "");
	assert.equal(why("Moss has fixed the gate, lovely.", busy), "claim fix", "a title says what is to be done, not that it was");
	assert.equal(why("It works perfectly now, that gate.", busy), "claim over");
	assert.equal(why("The gate is live for everyone.", busy), "claim over");
	assert.equal(why("Turns out it was the cold all along.", busy), "claim over");
	assert.equal(why("It's solved, two of five steps in.", busy), "claim solv");
	assert.equal(why("So it's deployed, then. Nice.", cardOf({ report: "Nothing was deployed." })), "claim deploy");
	assert.equal(why("Not deployed yet, then. Fair enough.", cardOf({ report: "Nothing was deployed." })), "");
	const deep = cardOf({ kind: "visit", state: "LOOK", facts: ["Two of three steps are done."], did: ["Oil it."], ahead: ["Hang it."], report: undefined as never });
	for (const text of ["There's no step left to do, so it's yours.", "Nothing's left but a look from you.", "That's all three steps, then."]) assert.equal(why(text, deep), "claim nothing left", text);
	assert.equal(why("The oil's in. What's left is hanging it.", deep), "");
	assert.equal(why("There's nothing left to do but look.", { ...deep, ahead: [] }), "");
	assert.equal(why("And doesn't that please Robin no end."), "name unknown");
	assert.equal(why("Nearly half of it is rust."), "number half");
	assert.equal(why("See https://example.com now"), "markup");
	assert.equal(why("Hm."), "length");
});

test("a step still to do is never told as done, however it is put", () => {
	const card = { ...cardOf({ kind: "visit", state: "WORK", title: "Mend the gate", facts: ["It is being worked on right now.", "One of three steps is done."], did: ["Fix the hinge."], ahead: ["Add the tests.", "Fix the latch.", "Try it in the rain."] }), report: "" };
	const why = (text: string) => unsupported(text, card, ["Moss"]);
	for (const no of ["Moss has already added the tests, so that bit is behind them.", "Moss wrote the tests this morning.", "The latch is fixed, and it swings.", "Moss fixed the latch first.", "What's left is the rain, and the latch is on.", "They tried it in the rain, and it held."]) assert.equal(why(no), "claim ahead", no);
	for (const yes of ["The hinge is fixed, and that was the hard part.", "Next up is the latch, then the tests, and a spin in the rain.", "Nobody's added the tests yet.", "Moss still has to fix the latch, and then somebody stands in the rain.", "Once the latch is on, it's off out into the rain.", "Then you look over the tests, and the latch goes on.", "The last bit is adding the tests."]) assert.equal(why(yes), "", yes);
});

test("a report that looks like it holds a secret is never told, with models or without", async () => {
	const asked: string[] = [];
	const writer = new Writer({ names: () => ["Moss"], ask: async (_role, _system, words) => { asked.push(words); return "Now, the gate."; } });
	assert.deepEqual((await writer.write(cardOf({ report: "The password is swordfish." }))).lines, []);
	assert.deepEqual((await writer.write(cardOf({ title: "Rotate token sk-abcdef123456" }))).lines, []);
	assert.deepEqual(asked, []);
	assert.equal(sayable("Fixed in 0a1b2c3d4e, see [[https://x.example/y][the page]]"), "Fixed in that commit, see the page");
	assert.equal(sayable("One\u202e two\u0007 three"), "One two three");
});

test("the household's own business is never told, whatever project it is in", async () => {
	for (const text of ["Your weight is down to 91 kg.", "The blood pressure chart is up.", "The chequing account is short.", "It comes to $412.", "Paid 40 dollars for it."]) assert.equal(sayable(text), "", text);
	for (const text of ["The font weight is lighter.", "It took 40 minutes.", "The account page is done."]) assert.equal(sayable(text), text);
	const writer = new Writer({ names: () => ["Moss"] });
	assert.deepEqual((await writer.write(cardOf({ report: "The mortgage page is ready." }))).lines, []);
	const long = await writer.write(cardOf({ kind: "visit", report: undefined as never, title: "Mend the gate ".repeat(40), facts: ["Compare every hinge against the list ".repeat(30)] }));
	assert.ok(long.lines.length > 0 && long.lines.every((l) => l.text.length < 460), "nor is a whole paragraph of a checklist");
	assert.ok(long.card.title.length <= 141 && long.card.facts.every((f) => f.length <= 201));
});

test("the lead-in is written without the report, and what fails the check falls back to set phrases", async () => {
	const seen: { system: string; words: string }[] = [];
	const replies = ["Now, that gate. Go on, Moss.", "All that for a hinge."];
	const writer = new Writer({ names: () => [...CREW.values()], ask: async (_role, system, words) => { seen.push({ system, words }); return replies[seen.length - 1] ?? "It passed all 900 tests."; } });
	const first = await writer.write(cardOf());
	assert.deepEqual(first.lines.map((l) => l.who), ["june", "clanker", "june"]);
	assert.equal(first.lines[1]!.text, "The hinge is oiled and 33 screws are tight.");
	assert.doesNotMatch(seen.find((s) => s.system.includes("lead-in"))!.words, /oiled/);
	assert.match(seen.find((s) => s.system.includes("reaction"))!.words, /oiled/);
	const second = await writer.write(cardOf());
	assert.doesNotMatch(JSON.stringify(second.lines), /900/);
	assert.equal(second.lines.filter((l) => l.who === "clanker").length, 1);
});

test("a model that fails is left alone a while, and a question waits for none", async () => {
	let calls = 0;
	const writer = new Writer({ names: () => [], ask: async () => { calls++; throw new Error("down"); } });
	assert.ok((await writer.write(cardOf({ kind: "visit", report: undefined as never }))).lines.length > 0);
	const before = calls;
	assert.ok((await writer.write(cardOf())).lines.length > 0);
	assert.equal(calls, before);
	const slow = new Writer({ names: () => [], ask: () => new Promise(() => {}) });
	const { report: _, ...question } = cardOf({ kind: "question", state: "ASK", facts: ["It has a question for you."] });
	assert.match((await slow.write(question)).lines.at(-1)!.text, /Moss has a question for you, on the job to mend the gate hinge\./);
	assert.deepEqual((await slow.write({ ...question, report: "Should it squeak?" })).lines.filter((l) => l.who === "clanker").map((l) => l.text), ["Should it squeak?"]);
	const secret = (await slow.write({ ...question, report: "Is the password hunter2-Xk93-pQz7?" })).lines;
	assert.ok(secret.length === 2 && !secret.some((l) => /hunter2/.test(l.text)), "one that may not be read out is still announced");
	assert.ok(short("word ".repeat(100)).length <= 231);
	assert.equal(setPhrases(cardOf()).filter((l) => l.who === "clanker").length, 1);
	const visit = cardOf({ kind: "visit", report: undefined as never }), said: string[] = [];
	for (let i = 0; i < 3; i++) said.push(setPhrases(visit, said, () => 0)[0]!.text);
	assert.equal(new Set(said.map((l) => l.split(".")[0])).size, 3, "she does not open two visits in a row alike");
});

test("a lull has visits, stories and looks around, each once", () => {
	const desk = new Desk(), report = (key: string, hours: number) => task(key, { state: "LOOK", headline: { text: `The ${key} is mended.`, state: "LOOK", at: NOW - hours * 60 * MINUTE } });
	const jobs = [task("door"), report("gate", 2), report("shed", 1), report("barn", 60)].map((t) => jobOf(t, CREW));
	desk.scan(jobs, NOW);
	const opening = desk.take()!;
	assert.equal(opening.kind, "opening");
	assert.match(opening.facts.join(" "), /One job on the go\. Moss is on a job to mend the door hinge\./);
	const deck = desk.deck(NOW);
	assert.deepEqual(deck.slice(0, 3).map((c) => c.key), ["visit:door", `report:shed:${NOW - 60 * MINUTE}`, `report:gate:${NOW - 120 * MINUTE}`]);
	assert.ok(!deck.some((c) => c.task === "barn"), "two days on, it is old");
	for (const c of deck) desk.tell(c, NOW);
	assert.deepEqual(desk.deck(NOW + MINUTE), []);
	assert.deepEqual(new Desk(desk.told).deck(NOW), [], "nor again after a restart");
	const weather = (sky: { latitude: number; longitude: number; condition?: string; temperature?: number }) => desk.look({ key: "weather", kind: "aside", title: "", facts: [], at: NOW }, { agenda: agendaOf(), agents: agentsOf(), jobs, now: NOW, sky }).facts;
	assert.deepEqual(weather({ latitude: 0, longitude: 0, condition: "snowy", temperature: -4.2 }), ["Outside it is snowing and minus four degrees."]);
	assert.deepEqual(weather({ latitude: 0, longitude: 0 }), []);
	const busy = desk.look({ key: "capacity", kind: "aside", title: "", facts: [], at: NOW }, { agenda: agendaOf(), agents: agentsOf({ hosts: [{ host: "shed", ok: true, load: { cpu: 95, mem: 50, memTotal: 64 } }] as never }), jobs, now: NOW }).facts;
	assert.deepEqual(busy, ["The busiest machine is shed, and it is flat out.", "It has 14 gigs of memory free, out of 64."]);
});

// The programme, with a board that moves by hand and a listener that says each line when told to.
type RadioReply = Extract<Reply, { type: "radio" }>;
function station(dir: string, tasks: Task[], options: { ask?: Ask; pages?: Record<string, string>; page?: (key: string) => Promise<string>; agents?: Partial<Agents>; steps?: () => Promise<[]>; rules?: () => Rules } = {}) {
	let agenda = agendaOf(...tasks), subscribed = 0, clock = NOW;
	const watchers = new Set<() => void>();
	const file = join(dir, "radio.json");
	const radio = createRadio({
		file, log: quiet, now: () => clock, random: () => 0, everyMs: 1e6, ...(options.ask ? { ask: options.ask } : {}), ...(options.rules ? { rules: options.rules } : {}),
		sources: {
			agenda: async () => agenda, agents: async () => agentsOf(options.agents), page: async (t) => options.page ? options.page(t.key) : (options.pages?.[t.key] ?? ""), steps: options.steps ?? (async () => []), sky: () => undefined, names: () => CREW,
			watch(changed) { subscribed++; watchers.add(changed); return () => { subscribed--; watchers.delete(changed); }; },
		},
	});
	let n = 0;
	const join_ = (name: string) => {
		const replies: RadioReply[] = [];
		const session = radio.session((r) => replies.push(r as RadioReply), name);
		const at = () => replies.at(-1)!;
		return {
			replies, at, close: () => session.close(),
			do: (action: "get" | "on" | "at" | "skip" | "more" | "pause" | "resume" | "off", more: { item?: string; cut?: boolean; back?: boolean } = {}) => session.handle({ op: "radio", requestId: `q${++n}`, action, ...more }),
			ready: (many = 1) => until(() => (at()?.next?.length ?? 0) >= many),
			/** Say the next line. */
			say(cut = false) { const line = at().next![0]!; session.handle({ op: "radio", requestId: `q${++n}`, action: "at", item: line.id, cut }); return line; },
		};
	};
	return { radio, file, join: join_, pass: (ms: number) => { clock += ms; }, get subscribed() { return subscribed; }, async move(...next: Task[]) { agenda = agendaOf(...next); for (const w of watchers) w(); await sleep(20); } };
}
const told = (key: string, state = "LOOK", at = NOW - 60 * MINUTE) => task(key, { state, headline: { text: `The ${key} is mended. It took a while, and the oil is gone.`, state, at } });

test("nothing is made until someone listens, and only lines that began are history", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	let asked = 0;
	const s = station(tmp.dir, [task("door"), told("gate")], { ask: async () => { asked++; return ""; } });
	const desk = s.join("desk"), phone = s.join("phone");
	phone.do("get");
	assert.deepEqual([phone.at().on, phone.at().reset, phone.at().items], [false, true, []]);
	await sleep(20);
	assert.deepEqual([asked, s.subscribed], [0, 0]);
	desk.do("on");
	await desk.ready(3);
	assert.equal(s.subscribed, 1);
	assert.equal(phone.at().next, undefined, "what is still to be said is the listener's alone");
	assert.deepEqual(s.radio.history(), []);
	const line = desk.say();
	assert.equal(line.radio.kind, "opening");
	assert.match(line.text, /Radio June/);
	assert.deepEqual(phone.at().items.map((i) => i.id), [line.id]);
	assert.deepEqual([phone.at().at, phone.at().on, phone.at().mine, phone.at().device], [line.id, true, false, "desk"]);
	phone.do("skip"); phone.do("at", { item: desk.at().next![0]!.id }); phone.do("pause");
	assert.deepEqual([s.radio.history().length, desk.at().paused], [1, false], "only the listener has the controls");
	desk.do("off");
	assert.deepEqual([desk.at().on, desk.at().next, s.subscribed, phone.at().on], [false, undefined, 0, false]);
	const kept = JSON.parse(readFileSync(s.file, "utf8"));
	assert.equal(kept.history.length, 1);
	assert.ok(!kept.told.some(([key]: [string]) => key.startsWith("report:gate")), "a story nobody heard can still be told");
});

test("a question breaks in, and the story goes on from the line it cut", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const s = station(tmp.dir, [told("gate"), task("door")]);
	const me = s.join("desk");
	me.do("on");
	await me.ready(3);
	while (me.at().next![0]!.radio.kind !== "recap") me.say();
	const cut = me.say(), rest = me.at().next!.filter((i) => i.radio.story === cut.radio.story).map((i) => i.id);
	assert.ok(rest.length > 0);
	await s.move(told("gate"), task("door", { state: "LOOK", asked: "[x]" }));
	const next = me.at().next!;
	assert.deepEqual([next[0]!.radio.kind, next[0]!.radio.cut], ["question", true]);
	assert.match(next[1]!.text, /Moss has a question for you/);
	assert.deepEqual([next[2]!.radio.kind, next[3]!.text, next[3]!.radio.again], ["bridge", cut.text, cut.id]);
	assert.ok(cut.radio.bump); assert.deepEqual([next[2]!, next[3]!].map((i) => [i.radio.bump, i.radio.after]), [[undefined, undefined], [undefined, undefined]], "announced once, the way back to it is not");
	assert.deepEqual(next.slice(4, 4 + rest.length).map((i) => i.id), rest);
	me.say(true); me.say(); me.say();
	assert.ok(s.radio.history().some((i) => i.id === cut.id));
	const again = me.say();
	assert.deepEqual(me.replies.at(-2)!.gone ?? me.at().gone, [cut.id]);
	assert.deepEqual(s.radio.history().filter((i) => i.text === cut.text).map((i) => i.id), [again.id], "said again, it is in the history once");
});

test("a question that comes between two lines repeats nothing", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const s = station(tmp.dir, [task("door"), task("lock")]);
	const me = s.join("desk");
	me.do("on");
	await me.ready(3);
	let line = me.say();
	while (me.at().next![0]!.radio.story === line.radio.story) line = me.say();
	await s.move(task("door", { state: "LOOK", asked: "[x]" }), task("lock", { state: "LOOK", asked: "[y]" }));
	assert.equal(me.at().next!.filter((i) => i.radio.kind === "bridge").length, 1, "two questions, one way back");
	assert.equal(me.at().next!.filter((i) => i.radio.kind === "question").length, 4);
	me.say(false);
	assert.deepEqual(me.at().next!.filter((i) => i.radio.kind === "bridge" || i.radio.again !== undefined), []);
});

test("skip leaves the story, pause makes nothing more, and a story just in goes next", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const s = station(tmp.dir, [told("gate"), told("shed"), task("door")]);
	const me = s.join("desk");
	me.do("on");
	// Two stories, however many lines each has.
	await until(() => new Set(me.at().next!.map((i) => i.radio.story)).size >= 2);
	const first = me.say();
	me.do("skip");
	assert.ok(me.at().next!.every((i) => i.radio.story !== first.radio.story));
	me.do("pause");
	// The story being written then is still finished.
	await sleep(20);
	const waiting = me.at().next!.length;
	await s.move(told("gate"), told("shed"), told("door", "LOOK", NOW));
	assert.equal(me.at().next!.length, waiting);
	me.do("resume");
	const now = me.say();
	await until(() => me.at().next!.some((i) => i.radio.kind === "finish"));
	const at = me.at().next!.findIndex((i) => i.radio.kind === "finish"), ahead = me.at().next!.slice(0, at);
	assert.ok(ahead.every((i) => i.radio.story === now.radio.story), "after the story under way, before what was only waiting");
	assert.equal(me.at().next![at]!.radio.title, "Mend the door hinge");
});

test("told everything, she says so once and is quiet until something moves", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const s = station(tmp.dir, [told("gate"), task("door")]);
	const me = s.join("desk");
	me.do("on");
	const kinds: string[] = [];
	for (let i = 0; i < 40 && kinds.at(-1) !== "signoff"; i++) { await me.ready(); kinds.push(me.say().radio.kind); await sleep(5); }
	assert.equal(kinds.filter((k) => k === "signoff").length, 1);
	await sleep(30);
	assert.deepEqual(me.at().next, []);
	await s.move(told("gate"), told("door", "LOOK", NOW));
	assert.equal(me.at().next![0]!.radio.kind, "finish");
	const lines = s.radio.history().map((i) => i.text).filter((x) => x.includes("gate is mended"));
	assert.equal(lines.length, 1);
});

test("another device takes the programme over where it is, and a lost one finds it waiting", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const s = station(tmp.dir, [told("gate"), task("door")]);
	const desk = s.join("desk"), phone = s.join("phone");
	desk.do("on"); phone.do("get");
	await desk.ready(3);
	const line = desk.say();
	phone.do("on");
	assert.deepEqual([desk.at().mine, desk.at().next, phone.at().mine, phone.at().device], [false, undefined, true, "phone"]);
	assert.deepEqual([phone.at().next![0]!.text, phone.at().next![0]!.radio.again], [line.text, line.id]);
	const now = phone.say(), next = phone.at().next!.map((i) => i.id);
	phone.close();
	const back = s.join("phone");
	back.do("on", { item: now.id, back: true });
	assert.deepEqual(back.at().next!.slice(0, next.length).map((i) => i.id), next, "nothing begins again");
	assert.equal(back.at().items.at(-1)!.id, now.id);
	// A line that began while the network was away.
	back.close();
	const later = s.join("phone");
	later.do("on", { item: next[0]!, back: true });
	assert.equal(later.at().at, next[0]);
});

test("a device that comes back goes on only with what is still its own", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const s = station(tmp.dir, [told("gate"), task("door")]);
	const desk = s.join("desk"), phone = s.join("phone");
	phone.do("on"); desk.do("get");
	await phone.ready(3);
	phone.say(); phone.close();
	desk.do("on");
	const later = s.join("phone");
	later.do("on", { back: true });
	assert.deepEqual([later.at().mine, later.at().on, desk.at().mine], [false, true, true], "it was moved meanwhile");
	desk.do("off");
	later.do("on", { back: true });
	assert.deepEqual([later.at().on, later.at().mine], [false, false], "or turned off");
	later.do("on");
	assert.equal(later.at().mine, true, "asked for afresh it comes on");
	await later.ready(1);
	later.say(); later.do("pause");
	s.radio.stop();
	// The daemon was restarted.
	const next = station(tmp.dir, [told("shed"), task("door")]), other = next.join("desk"), mine = next.join("phone");
	other.do("on", { back: true });
	assert.equal(other.at().on, false);
	mine.do("on", { back: true });
	assert.deepEqual([mine.at().mine, mine.at().paused], [true, true], "as it was left");
	mine.do("resume");
	await mine.ready(1);
	assert.ok(mine.at().next!.every((i) => i.radio.bump?.sting !== "open"), "with what was left of the story, and without another opening");
	next.radio.stop();
	const last = station(tmp.dir, [told("shed")]), much = last.join("phone");
	last.pass(20 * MINUTE);
	much.do("on", { back: true });
	assert.equal(much.at().on, false, "but not long after");
});

test("after a long pause nothing stale is told, and an open question still is", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const s = station(tmp.dir, [task("door"), told("gate"), told("shed")]), me = s.join("desk");
	me.do("on");
	await until(() => new Set(me.at()?.next?.map((i) => i.radio.story)).size >= 2);
	const line = me.say(), rest = me.at().next!.filter((i) => i.radio.story === line.radio.story).map((i) => i.id);
	await s.move(task("door", { state: "LOOK", asked: "[1]" }), told("gate"), told("shed"));
	await until(() => me.at().next!.some((i) => i.radio.kind === "question"));
	me.do("pause");
	const old = me.at().next!.map((i) => i.id);
	s.pass(2 * MINUTE); me.do("resume");
	assert.deepEqual(me.at().next!.slice(0, old.length).map((i) => i.id), old, "a short one changes nothing");
	me.do("pause");
	s.pass(5 * 60 * MINUTE); me.do("resume");
	await until(() => me.at().next!.some((i) => i.radio.kind === "question"));
	const now = me.at().next!;
	assert.deepEqual(now.filter((i) => old.includes(i.id)).map((i) => i.id), rest);
	// It waits for the story they left, and for word of how long they were gone.
	assert.deepEqual(now.slice(rest.length).map((i) => i.radio.bump?.name).filter((n) => n !== undefined).slice(0, 2), ["While you were away", "Breaking news"]);
	assert.match(now.slice(rest.length).map((i) => i.text).join(" "), /You are back after about five hours, and the programme waited\. It is about \S+ past seven in the evening\. No job has reported in since then\. One clanker has a question for you\./);
	assert.ok(now.every((i) => i.radio.kind !== "bridge" && !i.radio.cut));
	s.radio.off();
});

test("whatever is pressed and whatever moves, each line is said once and no story is torn", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	let seed = 7;
	const random = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
	const s = station(tmp.dir, ["a", "b", "c", "d"].map((k) => task(k)));
	const me = s.join("desk");
	me.do("on");
	const tasks = new Map(["a", "b", "c", "d"].map((k) => [k, task(k)]));
	const said: RadioItem[] = [], skipped = new Set<number>();
	for (let i = 0; i < 400; i++) {
		const next = me.at().next ?? [];
		const what = random(10);
		if (what < 6 && next.length > 0) said.push(me.say(next[0]!.radio.cut === true && random(2) === 0));
		else if (what === 6 && said.length > 0) { skipped.add(said.at(-1)!.radio.story); me.do("skip"); }
		else if (what === 7) { me.do("pause"); me.do("resume"); }
		else {
			const key = "abcd"[random(4)]!;
			s.pass(MINUTE);
			tasks.set(key, random(3) === 0 ? task(key, { state: "LOOK", asked: "[x]" }) : random(2) === 0 ? { ...told(key), headline: { text: `The ${key} is mended, on try ${i}.`, state: "LOOK", at: NOW + i * 1000 } } : task(key));
			await s.move(...tasks.values());
		}
		await sleep(1);
	}
	assert.ok(said.length > 100, String(said.length));
	assert.equal(new Set(said.map((l) => l.id)).size, said.length);
	// Leaving a story is for a question, a skip, or its end. What was cut comes back whole.
	for (const [i, line] of said.entries()) {
		const after = said[i + 1];
		if (!after || after.radio.story === line.radio.story || line.radio.rest !== undefined || skipped.has(line.radio.story)) continue;
		assert.equal(after.radio.kind, "question", `${line.id} (${line.radio.kind}) then ${after.id} (${after.radio.kind})`);
		const comes = said.slice(i + 1).some((l) => l.radio.story === line.radio.story) || me.at().next!.some((l) => l.radio.story === line.radio.story);
		assert.ok(comes, `the rest of story ${line.radio.story}`);
	}
});

// ---- "Tell me more" ----
const list = (done: number, ...words: string[]) => `* LOOK Mend it\n** Scope\nThe NOTES are nobody's business.\n** Checklist\n${words.map((w, i) => `- [${i < done ? "X" : " "}] ${w}`).join("\n")}\n** Outcome\nNor are THESE.\n`;
/** A listener who has just heard the report on the gate begin, with what is left of its story. */
async function atTheGate(dir: string, options: Parameters<typeof station>[2] = {}, ...others: Task[]) {
	const s = station(dir, [told("gate"), ...(others.length > 0 ? others : [task("door")])], options), me = s.join("desk");
	me.do("on");
	await me.ready(3);
	while (me.at().next![0]!.radio.title !== "Mend the gate hinge") { me.say(); await me.ready(1); }
	const line = me.say();
	await until(() => me.at().next!.some((i) => i.radio.story !== line.radio.story));
	return { s, me, line, rest: () => me.at().next!.filter((i) => i.radio.story === line.radio.story).map((i) => i.id), more: async (item = line.id) => { me.do("more", { item }); const now = me.at().next!; await until(() => me.at().next!.some((i) => i.radio.kind === "more" && !i.radio.ack)); return now; } };
}

test("more of a job is its checklist as it stands now, a few steps at a time and none twice", () => {
	const { unread: _, ...read } = jobOf(task("gate", { state: "LOOK", headline: { text: "Done.", state: "LOOK", at: NOW - 20 * MINUTE } }), CREW);
	const job = { ...read, boxes: [1, 2, 3, 4, 5, 6].map((n) => ({ done: n < 6, words: `step ${n}` })) }, told = new Set<string>();
	assert.deepEqual(deeper(job, told, [], NOW), { facts: ["The clanker finished about 20 minutes ago, and it is yours to look at.", "Five of six steps are done."], did: ["step 2", "step 3", "step 4", "step 5"], ahead: ["step 6"] });
	assert.deepEqual(deeper(job, told, [], NOW).did, ["step 1"]);
	assert.deepEqual(deeper(job, told, [], NOW), { facts: [] });
	assert.deepEqual(deeper({ ...job, boxes: [] }, new Set(), [], NOW), { facts: [] }, "how it stands alone is not more");
	const does = ["Lately it has mostly been building."];
	assert.deepEqual(deeper({ ...job, state: "WORK", live: true, boxes: [] }, new Set(), does, NOW).facts, ["It is being worked on right now.", ...does]);
	assert.equal(deeper({ ...job, state: "WORK" }, new Set(), [], NOW).facts[0], "It is under way, and no clanker is on it just now.");
	assert.deepEqual([job, { ...job, boxes: [{ done: false, words: "step 1" }] }].map((j) => deeper({ ...j, state: "AUTO" }, new Set(), [], NOW).facts[0]), ["It is queued to be taken up again.", "It is queued, and has not started."]);
	const around = { agenda: agendaOf(), agents: agentsOf(), jobs: [{ ...job, state: "WORK", live: true as const }, ...["a", "b"].map((k) => jobOf(task(k, { state: "AUTO" }), CREW))], now: NOW };
	assert.deepEqual(further("opening", around), ["Moss is on a job to mend the gate hinge, with five of six steps done."]);
	assert.deepEqual(further("queue", around), ["Also waiting: Mend the b hinge, for Moss."]);
	assert.deepEqual(further("weather", around), []);
});

test("asked for more, June says so, tells it after the story under way, and the programme goes on", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const { me, line, rest, more } = await atTheGate(tmp.dir, { pages: { gate: list(2, "Find the oil.", "Oil it.", "Hang it.") } });
	const left = rest(), before = me.at().next!.filter((i) => i.radio.story !== line.radio.story).map((i) => i.id);
	assert.ok(left.length > 0 && before.length > 0);
	const first = await more();
	assert.deepEqual(first.slice(0, -1).map((i) => i.id), left, "nothing past it until it is there");
	assert.deepEqual([first.at(-1)!.radio.kind, first.at(-1)!.radio.ack, first.at(-1)!.radio.of, first.at(-1)!.radio.title], ["more", true, line.radio.story, "Mend the gate hinge"]);
	const now = me.at().next!, tells = now.filter((i) => i.radio.kind === "more" && !i.radio.ack);
	assert.match(tells.map((i) => i.text).join(" "), /yours to look at\. Two of three steps are done\. Done so far\. Find the oil\. Oil it\. Still to come\. Hang it\./);
	assert.deepEqual([tells.at(-1)!.radio.rest, tells[0]!.radio.steps], [1500, 3]);
	assert.deepEqual(now.slice(now.indexOf(tells.at(-1)!) + 1).map((i) => i.id).slice(0, before.length), before);
	// Asked again of what was just told: there is no more, and she says that.
	while (me.at().next![0]!.radio.kind !== "more") me.say();
	me.say(); const deep = me.say();
	me.do("more", { item: deep.id });
	await until(() => me.at().next!.some((i) => i.radio.of === deep.radio.story && !i.radio.ack));
	assert.match(me.at().next!.filter((i) => i.radio.of === deep.radio.story).map((i) => i.text).join(" "), /all I've got on that one/);
});

test("more of the story before cuts into the one that has just begun, which then comes back", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const { me, line, more } = await atTheGate(tmp.dir, { pages: { gate: list(1, "Find the oil.", "Oil it.") } }, task("door"), told("shed"));
	let now = line;
	while (now.radio.story === line.radio.story) { await me.ready(1); now = me.say(); }
	const after = me.at().next!.filter((i) => i.radio.story === now.radio.story).map((i) => i.id);
	const ack = (await more())[0]!;
	assert.deepEqual([ack.radio.kind, ack.radio.cut, ack.radio.of, ack.radio.title], ["more", true, line.radio.story, "Mend the gate hinge"]);
	const kinds = me.at().next!, back = kinds.findIndex((i) => i.radio.kind === "bridge");
	assert.ok(kinds.slice(0, back).every((i) => i.radio.kind === "more"));
	assert.deepEqual([kinds[back + 1]!.radio.again, ...kinds.slice(back + 2, back + 2 + after.length).map((i) => i.id)], [now.id, ...after]);
});

test("nothing but the checklist is told, what may not be said is not, and no step still to do is told as done", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const asked: string[] = [];
	const ask: Ask = async (_role, system, words) => { if (!system.includes("asked to be told more")) return ""; asked.push(words); return "It has the oil, and that's the hard part.\nMoss has fixed the latch as well.\nNext is the latch, which nobody is looking forward to."; };
	const { me, more } = await atTheGate(tmp.dir, { ask, pages: { gate: list(2, "Find the oil.", "The password is swordfish.", "Fix the latch.", "Pay the $412 bill.") } });
	await more();
	const said = me.at().next!.filter((i) => i.radio.kind === "more" && !i.radio.ack).map((i) => i.text);
	assert.deepEqual(said, ["It has the oil, and that's the hard part.", "Next is the latch, which nobody is looking forward to."]);
	assert.equal(asked.length, 1);
	assert.match(asked[0]!, /Find the oil/);
	assert.match(asked[0]!, /The gate is mended/, "with what was heard, not to say it again");
	assert.doesNotMatch(asked[0]!, /swordfish|412|NOTES|THESE/);
	const writer = new Writer({ names: () => ["Moss"] }), card = (ahead: string[], did = ["Oil it."]) => cardOf({ kind: "visit", task: "gate", state: "WORK", facts: ["One of two steps is done."], did, ahead, report: undefined as never });
	assert.match((await writer.deepen(card(["Pay the $412 bill."]), [])).map((l) => l.text).join(" "), /Still to come\. Something that is not for the air\.$/, "that there is more is said, and not what");
	assert.deepEqual(await writer.deepen(card(["Pay the $412 bill."], []), []), []);
	const wrong = new Writer({ names: () => ["Moss"], ask: async () => "The oil is in.\nMoss fixed the latch this morning." });
	assert.deepEqual((await wrong.deepen(card(["Fix the latch. It broke in May."]), [])).map((l) => l.text), ["The oil is in.", "Still to come. Fix the latch. It broke in May."], "what is left is told when what the model said of it is dropped");
});

test("more is told of how things are when it is asked for, and of nothing that has since left the air", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const { s, me, more } = await atTheGate(tmp.dir, { pages: { gate: list(1, "Find the oil.", "Oil it.") } });
	await s.move(task("gate", { state: "WORK", revision: "2" }), task("door"));
	await more();
	const said = () => me.at().next!.filter((i) => i.radio.kind === "more" && !i.radio.ack);
	assert.match(said()[0]!.text, /being worked on right now/);
	assert.equal(said()[0]!.radio.state, "WORK");
	const other = await tempDir(); t.after(other.cleanup);
	const b = await atTheGate(other.dir, { pages: { gate: list(1, "Find the oil.") } });
	await b.s.move({ ...told("gate"), tags: ["private"] }, task("door"));
	await b.more();
	assert.match(b.me.at().next!.filter((i) => i.radio.kind === "more").at(-1)!.text, /all I've got/);
	assert.doesNotMatch(JSON.stringify(b.me.at().next), /Find the oil/);
	const third = await tempDir(); t.after(third.cleanup);
	const c = await atTheGate(third.dir, { page: async (key) => { if (key === "gate") throw new Error("gone"); return ""; } });
	await c.more();
	assert.match(c.me.at().next!.filter((i) => i.radio.kind === "more").at(-1)!.text, /can't get at the details/);
	assert.ok(c.me.at().next!.some((i) => i.radio.kind !== "more"), "and the programme goes on");
});

test("asked twice it is told once, a question still goes first, and a skip or off ends it", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	let give = (_: string) => {};
	const page = (key: string) => key === "gate" ? new Promise<string>((done) => { give = done; }) : Promise.resolve("");
	const { s, me, line } = await atTheGate(tmp.dir, { page });
	me.do("more", { item: line.id }); me.do("more", { item: line.id });
	assert.equal(me.at().next!.filter((i) => i.radio.ack).length, 1);
	assert.equal(me.at().more, line.id, "and the device knows that it was heard");
	while (!me.at().next![0]!.radio.ack) me.say();
	const ack = me.say();
	assert.deepEqual(me.at().next, []);
	me.do("more", { item: ack.id });
	assert.deepEqual(me.at().next, [], "her word that she will is not asked about");
	await s.move(told("gate"), task("door", { state: "LOOK", asked: "[x]" }));
	assert.deepEqual(me.at().next!.map((i) => i.radio.kind), ["question", "question", "bridge", "more"], "with the way back to her word, and no further");
	// Her word had ended, so there is no way back to it to be made.
	me.say(); me.say();
	assert.deepEqual(me.at().next, []);
	give(list(1, "Find the oil."));
	await until(() => me.at().next!.length > 0);
	assert.deepEqual([me.at().next![0]!.radio.kind, me.at().next![0]!.radio.of], ["more", line.radio.story]);
	// Skipped while it is being found out, it never comes.
	const other = await tempDir(); t.after(other.cleanup);
	const b = await atTheGate(other.dir, { page });
	b.me.do("more", { item: b.line.id });
	while (!b.me.at().next![0]!.radio.ack) b.me.say();
	b.me.say(); b.me.do("skip");
	await until(() => b.me.at().next!.length > 0);
	give(list(1, "Find the oil."));
	await sleep(20);
	assert.doesNotMatch(JSON.stringify(b.me.at().next), /Find the oil/);
	const c = await tempDir(); t.after(c.cleanup);
	const d = await atTheGate(c.dir, { page });
	d.me.do("more", { item: d.line.id }); d.me.do("off");
	give(list(1, "Find the oil."));
	await sleep(20);
	assert.deepEqual([d.me.at().on, d.me.at().next], [false, undefined]);
});

test("more that was asked for outlives a long pause, a session nobody can read, and a look that comes round again", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const { s, me, line, more } = await atTheGate(tmp.dir, { pages: { gate: list(1, "Find the oil.", "Oil it.") } });
	const content = () => me.at().next!.filter((i) => i.radio.kind === "more" && !i.radio.ack);
	await more();
	const first = content()[0]!.id;
	me.do("pause"); s.pass(6 * MINUTE); me.do("resume");
	await until(() => content().length > 0);
	assert.notEqual(content()[0]!.id, first, "told afresh, as things are now");
	assert.match(JSON.stringify(content()), /Find the oil/, "and none of it counts as told before it was heard");
	assert.equal(me.at().next!.filter((i) => i.radio.ack).length, 1);
	assert.equal(content()[0]!.radio.of, line.radio.story);
	s.radio.off();
	const other = await tempDir(); t.after(other.cleanup);
	const b = await atTheGate(other.dir, { pages: { gate: list(1, "Find the oil.") }, agents: { workers: [{ taskKey: "gate", host: "kit" }] as never }, steps: async () => { throw new Error("no such session"); } });
	await b.s.move(task("gate", { revision: "2" }), task("door"));
	await b.more();
	assert.match(JSON.stringify(b.me.at().next!.filter((i) => i.radio.kind === "more")), /being worked on.*Find the oil/);
	b.s.radio.off();
	const third = await tempDir(); t.after(third.cleanup);
	const load = (cpu: number) => ({ ok: true, load: { cpu, mem: 10, memTotal: 64 } });
	const c = station(third.dir, [], { agents: { hosts: [{ host: "shed", ...load(90) }, { host: "barn", ...load(20) }] as never } }), it = c.join("desk");
	it.do("on");
	for (let round = 0; round < 2; round++) {
		let line: RadioItem | undefined;
		for (let i = 0; i < 60 && !(line?.radio.look === "capacity" && line.radio.kind === "aside"); i++) { await it.ready(); line = it.say(); await sleep(2); }
		assert.deepEqual([line?.radio.look, line?.radio.kind], ["capacity", "aside"]);
		it.do("more", { item: line!.id });
		await until(() => it.at().next!.some((i) => i.radio.of === line!.radio.story && !i.radio.ack));
		assert.match(it.at().next!.filter((i) => i.radio.of === line!.radio.story).map((i) => i.text).join(" "), /Barn is at/, `round ${round}: it has new figures each time`);
		c.pass(50 * MINUTE); await c.move();
	}
	c.radio.off();
});

test("what breaks in twice before it begins has one way back, and one that crossed on the wire is not lost", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const { s, me, line } = await atTheGate(tmp.dir, { pages: { gate: list(1, "Find the oil.") } });
	let now = me.say();
	while (now.radio.story === line.radio.story) { await me.ready(); now = me.say(); }
	me.do("more", { item: line.id });
	await until(() => me.at().next!.some((i) => i.radio.kind === "more" && !i.radio.ack));
	await s.move(told("gate"), task("door", { state: "LOOK", asked: "[x]" }));
	const next = me.at().next!, kinds = next.map((i) => i.radio.kind);
	assert.deepEqual([kinds[0], kinds.indexOf("more") < kinds.indexOf("bridge")], ["question", true]);
	assert.equal(kinds.filter((k) => k === "bridge").length, 1);
	assert.equal(next.filter((i) => i.radio.again !== undefined).length, 1);
	assert.deepEqual(next.filter((i) => i.radio.cut).map((i) => i.id), [next[0]!.id], "only what goes first breaks in");
	s.radio.off();
	const other = await tempDir(); t.after(other.cleanup);
	const b = await atTheGate(other.dir), after = b.me.at().next![0]!;
	await b.s.move(told("gate"), task("door", { state: "LOOK", asked: "[x]" }));
	b.me.do("at", { item: after.id });
	assert.deepEqual(b.me.at().next!.slice(0, 4).map((i) => i.radio.kind), ["question", "question", "bridge", after.radio.kind]);
	assert.equal(b.me.at().next![3]!.radio.again, after.id);
	b.s.radio.off();
});

test("another daemon can still tell more of what was heard from the last", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const { s, me, line } = await atTheGate(tmp.dir);
	me.do("more", { item: line.id });
	s.radio.stop();
	const next = station(tmp.dir, [told("gate"), task("door")], { pages: { gate: list(1, "Find the oil.") } }), mine = next.join("desk");
	mine.do("on", { back: true, item: line.id });
	mine.do("more", { item: line.id });
	assert.ok(mine.at().next!.some((i) => i.radio.of === line.radio.story));
	await until(() => /Find the oil/.test(JSON.stringify(mine.at().next)));
	next.radio.off();
});

test("the device's rules and the daemon's together: whatever is pressed, more comes before anything new, and nothing is said twice", async (t) => {
	let seed = 11;
	const random = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
	let asks = 0, before = 0;
	for (let round = 0; round < 8; round++) {
		const tmp = await tempDir(); t.after(tmp.cleanup);
		const pages = Object.fromEntries(["a", "b", "c", "d"].map((k) => [k, list(2, `Oil ${k}.`, `Turn ${k}.`, `Hang ${k}.`)]));
		const tasks = new Map(["a", "b", "c", "d"].map((k) => [k, k < "c" ? task(k) : told(k)]));
		const s = station(tmp.dir, [...tasks.values()], { page: async (key) => { await sleep(random(4)); return pages[key]!; } });
		let p = Player.start(), now = NOW, n = 0, wake = 0;
		const wire: RadioReply[] = [], said: RadioItem[] = [], whole = new Set<string>(), skips = new Set<number>(), session = s.radio.session((r) => wire.push(r as RadioReply), "desk");
		const carry = (after: typeof p) => {
			p = after;
			for (const todo of p.todo) {
				// As each first begins: one said again is no news.
				if (todo.send?.action === "at") said.push(p.heard.find((l: RadioItem) => l.id === todo.send.item));
				if (todo.wake !== undefined) wake = now + todo.wake;
				if (todo.send) session.handle({ op: "radio", requestId: `q${++n}`, ...todo.send });
			}
		};
		const hear = () => { while (wire.length > 0) carry(Player.take(p, wire.shift(), now)); };
		carry(Player.tune(p));
		let wants: { story: number; from: number } | undefined;
		for (let i = 0; i < 160; i++) {
			await sleep(1); hear();
			now += 500 + random(3000);
			const what = random(13);
			if (what < 7) { if (p.phase === "saying") { if (!p.line.replayed) whole.add(p.line.id); carry(Player.ended(p, now)); } else if (now >= wake) carry(Player.tick(p, now)); }
			else if (what < 9 && p.line) {
				const meant = Player.meant(p, now), was = p.asked;
				carry(Player.more(p, now));
				if (p.asked === was || p.asked === null) continue;
				if (meant.radio.story !== p.line.radio.story) before++;
				wants = { story: meant.radio.story, from: said.length }; asks++;
			} else if (what === 9) { carry(Player.press(p, now)); carry(Player.press(p, now)); }
			else if (what === 10) { if (random(2) && p.line) carry(Player.back(p, now)); else { skips.add(said.length); carry(Player.skip(p, now)); } wants = undefined; }
			else if (what === 11) { carry(Player.replay(p, p.heard[random(p.heard.length)]?.id, now)); }
			else { const key = "abcd"[random(4)]!; tasks.set(key, random(3) === 0 ? task(key, { state: "LOOK", asked: `[${i}]` }) : task(key)); await s.move(...tasks.values()); }
			if (wants) {
				const since = said.slice(wants.from), told = since.findIndex((l) => l.radio.of === wants!.story && !l.radio.ack);
				const early = (told < 0 ? since : since.slice(0, told)).find((l) => l.radio.story !== said[wants!.from - 1]?.radio.story && l.radio.kind !== "question" && l.radio.kind !== "bridge" && l.radio.kind !== "more");
				assert.equal(early, undefined, `round ${round}, step ${i}: ${early?.id} before more of story ${wants.story}`);
				if (told >= 0) wants = undefined;
			}
		}
		assert.equal(new Set(said.map((l) => l.id)).size, said.length, "each line once");
		for (const [i, l] of said.entries()) {
			assert.ok(l.radio.again === undefined || !whole.has(l.radio.again), `round ${round}: ${l.id} says ${l.radio.again} again, which was heard to its end`);
			assert.ok(l.radio.kind !== "bridge" || skips.has(i) || said[i - 1]?.radio.kind !== "bridge", `round ${round}: ${l.id} is a second way back`);
		}
		// Left alone, what was asked for comes.
		for (let i = 0; i < 80 && wants; i++) { await sleep(2); hear(); now += 12_000; carry(p.phase === "saying" ? Player.ended(p, now) : Player.tick(p, now)); if (said.some((l) => l.radio.of === wants!.story && !l.radio.ack)) wants = undefined; }
		assert.equal(wants, undefined);
		// And after it the programme goes on, whatever was asked for and when.
		tasks.set("a", told("a", "LOOK", NOW + 1e6 + round)); await s.move(...tasks.values());
		for (let i = 0; i < 120 && !said.some((l) => l.radio.kind === "finish" && l.radio.task === "a"); i++) { await sleep(1); hear(); now += 12_000; carry(p.phase === "saying" ? Player.ended(p, now) : p.paused ? Player.press(p, now) : Player.tick(p, now)); }
		assert.ok(said.some((l) => l.radio.kind === "finish" && l.radio.task === "a"), `round ${round} stands still`);
		s.radio.off();
	}
	assert.ok(asks > 40 && before > 3, `${asks} asked, ${before} of the story before`);
});

test("a story skipped while it is announced is left by the daemon too, and the programme goes on", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const s = station(tmp.dir, ["a", "b", "c", "d"].map((k) => told(k)));
	const wire: RadioReply[] = [], said: string[] = [], session = s.radio.session((r) => wire.push(r as RadioReply), "desk");
	let p = Player.start(), now = NOW, n = 0, wake = 0, skipped = 0;
	const carry = (after: typeof p) => {
		p = after;
		for (const todo of p.todo) {
			if (todo.wake !== undefined) wake = now + todo.wake;
			if (todo.send?.action === "at") said.push(todo.send.item);
			if (todo.send) session.handle({ op: "radio", requestId: `q${++n}`, ...todo.send });
		}
	};
	carry(Player.tune(p));
	for (let i = 0; i < 200 && (skipped === 0 || said.length < 8); i++) {
		await sleep(1);
		while (wire.length > 0) carry(Player.take(p, wire.shift(), now));
		if (p.bumper && said.length > 2 && skipped === 0) {
			skipped = p.bumper.story;
			carry(Player.skip(p, now));
			assert.ok(wire.length > 0 && !wire.at(-1)!.next?.some((l) => l.radio.story === skipped), "no longer on its way");
			continue;
		}
		now = Math.max(now + 1000, wake);
		carry(p.phase === "saying" ? Player.ended(p, now) : Player.tick(p, now));
	}
	assert.ok(skipped > 0, "one was announced");
	assert.ok(said.length >= 8, `it stands still after ${said.length} lines`);
	s.radio.off();
});

test("a radio line is said when asked for, and gives way to a reply on Automatic", async () => {
	const out: Extract<Reply, { type: "speech" }>[] = [];
	const hub = speechHub(async () => "AAAA", (w) => w, (item) => (item.kind === "worker" ? ["robot"] : undefined));
	const me = hub.session((r) => { if (r.type === "speech") out.push(r); }, "desk");
	const radio = { story: 1, kind: "recap" as const, title: "", facts: [] };
	const line = (id: string, text: string): RadioItem => ({ kind: "assistant", id, text, streaming: false, answers: "", radio });
	const report: RadioItem = { kind: "worker", id: "r3", text: "It swings.", harness: "codex", title: "", signal: "LOOK", radio };
	const june = (id: string): ViewItem => ({ kind: "assistant", id, text: `Reply ${id}`, answers: "app", streaming: false });
	const put = (item: ViewItem): Reply => ({ type: "view", changes: [{ op: "put", item, after: null }] });
	me.control({ op: "speech", requestId: "a", mode: "auto", local: true, cast: true });
	me.observe({ type: "radio", on: true, mine: true, paused: false, items: [], next: [line("r1", "One."), line("r2", "Two."), report] });
	assert.deepEqual(out.map((o) => o.state), ["ack"], "it never starts by itself");
	const say = (...items: string[]) => me.control({ op: "speech", requestId: "s", mode: "auto", local: true, cast: true, items });
	say("r1", "r3");
	assert.deepEqual(out.at(-1)?.text, "One.");
	assert.deepEqual(out.at(-1)?.next, { text: "It swings.", voices: ["robot"] });
	out.length = 0;
	me.observe(put(june("5")));
	assert.deepEqual(out.map((o) => o.state), ["idle", "loading", "text"]);
	assert.equal(out.at(-1)!.text, "Reply 5");
	const ticket = out.at(-1)!.ticket;
	say("r2");
	// The listener let go of her voice as it asked, so she is heard from the beginning, under the new request.
	assert.deepEqual(out.slice(3).map((o) => [o.state, o.generation]), [["ack", "s"], ["loading", "s"], ["text", "s"]]);
	assert.deepEqual([out.at(-3)!.said, out.at(-1)!.text, out.at(-1)!.ticket === ticket], [[], "Reply 5", false], "nor does it cut her off");
	const now = out.at(-1)!.ticket;
	out.length = 0;
	me.control({ op: "speech", requestId: "e", mode: "ended", ticket: now! });
	assert.deepEqual(out.map((o) => o.state), ["idle", "ack"]);
	// What nobody here can say, or may be said by nobody, takes nothing from the radio.
	say("r2");
	out.length = 0;
	me.observe(put({ kind: "assistant", id: "6", text: "The password is swordfish.", answers: "app", streaming: false }));
	assert.equal(out.length, 0);
	// A fresh view forgets the chat's lines, not the programme's.
	me.observe({ type: "view", reset: true, items: [], earlier: false, state: { running: false, queued: 0, background: 0, compacting: false, expression: "", model: "" } });
	say("r2");
	assert.equal(out.at(-1)!.text, "Two.");
});

test("June's own note of it stands still until the user writes to her", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const s = station(tmp.dir, [told("gate"), task("door")]), me = s.join("desk");
	const [note] = s.radio.extension(() => true, () => "alex").sections!, says = () => note!.render({ conversationId: "root" } as never, BG as never) as Promise<string | undefined>;
	assert.equal(await says(), undefined);
	me.do("on"); await me.ready(3);
	const first = me.say();
	assert.equal(await says(), undefined, "a run under way is told nothing new");
	s.radio.asked();
	const was = await says();
	assert.ok(was!.includes(first.text));
	const second = me.say();
	assert.equal(await says(), was);
	s.radio.asked();
	assert.ok((await says())!.includes(second.text));
	s.radio.off();
});

test("the daemon carries the programme apart from the chat, and June's chat knows what was heard", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const faux = fauxProvider();
	let system = "";
	faux.setResponses([(ctx) => { system = JSON.stringify(ctx.messages.filter((m) => m.role === "system")); return fauxAssistantMessage("The gate one."); }]);
	const agenda = agendaOf(told("gate"));
	const daemon = await openTestDaemon({ ...tmp, faux, radio: { now: () => NOW, sources: { agenda: async () => agenda, agents: async () => agentsOf(), page: async () => "", steps: async () => [], sky: () => undefined, names: () => CREW, watch: () => () => {} }, ask: async () => "" } });
	t.after(() => daemon.close());
	const replies: Reply[] = [];
	const client = await Client.open(tmp.paths.socket);
	client.on((r) => replies.push(r));
	t.after(() => client.close());
	const radio = () => replies.filter((r): r is RadioReply => r.type === "radio");
	void client.request({ op: "radio", requestId: "1", action: "on" });
	await until(() => radio().some((r) => (r.next?.length ?? 0) > 3));
	for (let i = 0; i < 5; i++) {
		const next = radio().at(-1)!.next![0];
		if (!next) break;
		void client.request({ op: "radio", requestId: `a${i}`, action: "at", item: next.id });
		await until(() => radio().at(-1)!.at === next.id);
	}
	assert.ok(radio().flatMap((r) => r.items).some((i) => i.text.includes("The gate is mended")));
	assert.equal((await askJune(tmp.paths.socket, "what was that about the gate?")).text, "The gate one.");
	assert.match(system, /Radio June[^"]*on now/);
	assert.match(system, /Moss's own report, on .{0,3}Mend the gate hinge.{0,3} \(task gate\): The gate is mended/);
	assert.match(system, /cheaper model's performance, not information/);
	// What her own prompt is told is kept beside the chat, as every note to her is.
	const chat = JSON.stringify((await daemon.root.context(BG)).entries.map((e) => ({ kind: e.kind, data: e.data, said: e.model?.filter((m) => m.role !== "system") })));
	assert.match(chat, /what was that about the gate/);
	assert.doesNotMatch(chat, /is mended/, "nothing of the programme joined the chat");
});

// ---- What a task's own page has ----
const page = `* DONE Mend the gate hinge
CLOSED: [2026-12-29 Tue 13:40]
:PROPERTIES:
:ID:       abc
:END:
:LOGBOOK:
- State "DONE"       from "LOOK"       [2026-12-29 Tue 13:40] \\\\
  Alex has used it and says it is fine.
- Alex [2026-12-29 Tue 13:00]: Did you oil the SECRETHANDSHAKE?
- State "LOOK"       from "WORK"       [2026-12-29 Tue 11:30] \\\\
  The hinge turns again, and nothing squeaks.
- State "LOOK"       from "WORK"       [2026-12-28 Mon 09:05] \\\\
  A first try, which still squeaked.
:END:
** Why
The squeak was never the hinge. The post had sunk on one side, so the whole gate leaned on its lowest screw.
A longer screw would have held for a month, so the post was set straight instead, on gravel that lets the water out.
The bank account for the gravel is overdrawn.
#+begin_src sh
echo CODEBLOCK
#+end_src
| a | TABLE |
** Checklist
- [X] Lift the post.
- [ ] Paint it before the frost.
** TODO Another job
ANOTHERS notes.
*** Deeper
ANOTHERS too.
** Kept :private:
PRIVATE words.
** Outcome
The gate swings by its own weight.
`;
test("a task's reports are read with their times, and a bare word of thanks is told from a report", () => {
	assert.deepEqual(reportsOf(page).map((r) => [r.state, r.text, new Date(r.at).getHours(), new Date(r.at).getMinutes()]), [
		["DONE", "Alex has used it and says it is fine.", 13, 40], ["LOOK", "The hinge turns again, and nothing squeaks.", 11, 30], ["LOOK", "A first try, which still squeaked.", 9, 5]]);
	assert.deepEqual(reportsOf("* LOOK X\n** Child\n:LOGBOOK:\n- State \"LOOK\" from \"WORK\" [2026-12-29 Tue 11:30] \\\\\n  Not its own.\n:END:\n"), []);
	setUser("Alex");
	for (const t of ["Alex has used it and says it is fine.", "Alex approved the latch.", "Alex tried it and it works.", "Alex closed this on 2026-12-29. It is in use."]) assert.equal(approval(t), true, t);
	for (const t of ["The hinge is oiled.", "Alex says it is fine. The gate now has four latches, one of them for the dog, and a bell that rings in the kitchen when it opens.", "Alex tried it; it squeaks when it rains.", "Alex tried it and is still waiting for paint.", "Alexandra approved it.", "Alex wants a bell."]) assert.equal(approval(t), false, t);
});

test("of a job's notes the reader gets the work's own, and nothing said to a clanker, private, another's or kept off the air", () => {
	const rules = rulesOf("* Off the air\n- Money\n- \"swings\"\n"), { notes, ahead } = notesOf(page, rules, (t) => sayable(t, false, rules)), all = notes.join("\n");
	assert.match(all, /The clanker reported: The hinge turns again/); assert.match(all, /The post had sunk/); assert.match(all, /Lift the post/);
	assert.deepEqual(ahead, ["Paint it before the frost."]);
	assert.doesNotMatch(all, /SECRET|CODEBLOCK|TABLE|ANOTHERS|PRIVATE|overdrawn|swings|:ID:|CLOSED|says it is fine/);
	const long = notesOf(`* LOOK X\n${"A line of notes that says a little. \n".repeat(2000)}`, rules, (t) => t);
	assert.ok(long.notes.join("").length <= 20_000 && long.notes.length > 400);
});

const FINDINGS = ["The post had sunk on one side, so the gate leaned on its lowest screw.", "A longer screw would have held for a month, so the post was set straight instead.", "The post stands on gravel that lets the water out.", "The hinge turns again.", "The whole gate leaned.", "It took 412 screws."];
const seenBy = (role: string, more: Record<string, string> = {}) => { const calls: string[][] = []; const ask: Ask = async (r, system, words) => { calls.push([r, system, words]); return r === role ? JSON.stringify(FINDINGS) : more[r] ?? ""; }; return { ask, calls, of: (r: string) => calls.filter(([x]) => x === r) }; };

test("asked for more, June tells the quick of it, the programme goes on, and she comes back with what the notes say", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	let give = () => {}; const slow = new Promise<void>((done) => { give = done; }), { ask, of } = seenBy("reader");
	const { me, line, more } = await atTheGate(tmp.dir, { ask: async (...a) => { if (a[0] === "reader") await slow; return ask(...a); }, pages: { gate: page.replace("* DONE", "* LOOK") } }, task("door"), told("shed"));
	await more();
	const kinds = me.at().next!.map((i) => i.radio.kind);
	assert.match(me.at().next!.filter((i) => i.radio.kind === "more" && !i.radio.ack).map((i) => i.text).join(" "), /Done so far\. Lift the post/);
	assert.ok(kinds.some((k) => !["more", "recap"].includes(k)) || new Set(me.at().next!.map((i) => i.radio.story)).size > 2, "the programme does not wait for it");
	me.do("more", { item: line.id });
	assert.equal(me.at().next!.filter((i) => i.radio.ack).length, 1, "asked again while the notes are read, it is on its way");
	give();
	const deep = () => me.at().next!.filter((i) => i.radio.bump?.name === "The deep dive" || i.radio.kind === "more" && i.text === FINDINGS[1]);
	await until(() => deep().length > 1);
	const next = me.at().next!, first = next.findIndex((i) => i.radio.bump?.name === "The deep dive");
	assert.equal(next[first - 1]!.radio.kind, "more", "straight after the quick of it when that has not been told yet");
	assert.match(next[first]!.text, /reading up on the job to mend the gate hinge/);
	assert.deepEqual(next.slice(first + 1, first + 5).map((i) => i.text), FINDINGS.slice(0, 4));
	assert.equal(of("reader").length, 1);
	assert.doesNotMatch(of("reader")[0]![2]!, /SECRET|ANOTHERS|PRIVATE|overdrawn/);
	me.do("more", { item: line.id });
	assert.equal(me.at().next!.filter((i) => i.radio.ack).length, 1, "nor is it asked for twice while it waits to be told");
	// Heard, and asked for more yet: the rest of what the notes said, with no more reading.
	let said = me.say(); while (said.text !== FINDINGS[3]) { await me.ready(1); said = me.say(); }
	me.do("more", { item: said.id });
	await until(() => me.at().next!.some((i) => i.text === FINDINGS[4]));
	assert.ok(!me.at().next!.some((i) => FINDINGS.slice(0, 4).includes(i.text) || /412/.test(i.text)), "none twice, and none that the notes do not bear out");
	assert.equal(of("reader").length, 1);
});

test("with nothing on its checklist she goes to read the notes, and says so when they have nothing; skipped or off, it never comes", async (t) => {
	const bare = "* LOOK Mend it\nThe post had sunk on one side. ".padEnd(400, "It leaned a good deal more than it should. "), dirs = await Promise.all([1, 2, 3].map(() => tempDir())); for (const d of dirs) t.after(d.cleanup);
	const none = await atTheGate(dirs[0]!.dir, { ask: async (r) => (r === "reader" ? "[]" : ""), pages: { gate: bare } });
	await none.more();
	const more = (s: typeof none) => s.me.at().next?.filter((i) => i.radio.kind === "more" && !i.radio.ack).map((i) => i.text) ?? [];
	await until(() => more(none).length === 2);
	assert.match(more(none).join(" "), /read up on it\. No, I've been through the notes/);
	for (const [n, end] of (["skip", "off"] as const).entries()) {
		let give = () => {}; const slow = new Promise<void>((done) => { give = done; });
		const s = await atTheGate(dirs[n + 1]!.dir, { ask: async (r) => { if (r === "reader") { await slow; return JSON.stringify(["The post had sunk on one side."]); } return ""; }, pages: { gate: bare } });
		await s.more();
		while (s.me.at().next![0]!.radio.kind !== "more") s.me.say();
		s.me.say(); s.me.do(end); give(); await sleep(30);
		assert.doesNotMatch(JSON.stringify(s.me.at().next ?? []), /post had sunk/, end);
		s.s.radio.off();
	}
});

test("work the listener has said they are happy with is told by its clanker's own report, and no report is read twice", async (t) => {
	setUser("Alex");
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const nodded = (key: string) => task(key, { state: "DONE", headline: { text: "Alex has used it and says it is fine.", state: "DONE", at: new Date(2026, 11, 29, 13, 40).getTime() } });
	const s = station(tmp.dir, [nodded("gate"), nodded("shed")], { pages: { gate: page, shed: "* DONE Shed\n" } }), me = s.join("desk"), all: RadioItem[] = [];
	const hear = async () => { for (let i = 0; i < 40; i++) { await sleep(4); if (me.at().next?.length) all.push(me.say()); } };
	me.do("on"); await hear();
	assert.deepEqual(all.filter((i) => i.kind === "worker").map((i) => i.text), ["The hinge turns again, and nothing squeaks."]);
	const gate = all.filter((i) => i.radio.task === "gate");
	assert.match(gate.at(-1)!.text, /nod|blessing|happy with/); assert.doesNotMatch(JSON.stringify(all), /says it is fine/);
	assert.ok(!all.some((i) => i.radio.task === "shed"), "one of which nothing else is known is left out");
	// Heard first, and then approved: that is news, and its report is not.
	all.length = 0;
	const was = task("latch", { state: "LOOK", headline: { text: "The latch clicks.", state: "LOOK", at: NOW - 5 * MINUTE } });
	await s.move(was); await hear();
	assert.equal(all.filter((i) => i.text === "The latch clicks.").length, 1);
	await s.move({ ...was, state: "DONE", headline: { text: "Alex approved the latch.", state: "DONE", at: NOW } }); await hear();
	assert.equal(all.filter((i) => i.kind === "worker").length, 1);
	assert.match(all.at(-1)!.text + all.map((i) => i.text).join(" "), /You gave it the nod just now, so it is closed\./);
	s.radio.off();
});

// ---- Coming back ----
test("back after a long pause the story goes on from where it was, then how long it was, and what came of the work since, as old as it is", async (t) => {
	for (const how of ["resume", "given up", "restarted"] as const) {
		const tmp = await tempDir(); t.after(tmp.cleanup);
		let s = station(tmp.dir, [task("door"), told("gate"), task("lock"), told("shed")]), me = s.join("phone");
		me.do("on"); await me.ready(3);
		while (me.at().next![0]!.radio.kind !== "recap") { me.say(); await me.ready(3); }
		const line = me.say(), rest = me.at().next!.filter((i) => i.radio.story === line.radio.story).map((i) => i.text), stale = me.at().next!.filter((i) => i.radio.story !== line.radio.story);
		me.do("pause");
		const later = [task("door", { state: "LOOK", headline: { text: "The door shuts.", state: "LOOK", at: NOW + 20 * MINUTE } }), told("gate"), task("lock", { state: "LOOK", headline: { text: "The lock turns.", state: "LOOK", at: NOW + 40 * MINUTE } }), told("shed"), task("bell")];
		if (how === "restarted") { s.radio.stop(); s = station(tmp.dir, later); me = s.join("phone"); }
		else await s.move(...later);
		s.pass(60 * MINUTE);
		if (how === "given up") { me.do("off"); me = s.join("desk"); }
		me.do(how === "resume" ? "resume" : "on");
		await until(() => (me.at().next?.length ?? 0) > rest.length + 3);
		const said: RadioItem[] = []; for (let i = 0; i < 16; i++) { await sleep(4); if (me.at().next?.length) said.push(me.say()); }
		const texts = said.map((i) => i.text), names = said.flatMap((i) => i.radio.bump?.name ?? []);
		assert.deepEqual(texts.slice(0, rest.length + 1), how === "resume" ? [...rest, texts[rest.length]] : [line.text, ...rest], how);
		assert.equal(names[0], "While you were away", `${how}: ${names}`);
		assert.match(texts.join(" "), /You are back after about an hour, and the programme waited\. .* Two jobs have reported in since then\./, how);
		assert.ok(texts.indexOf("The lock turns.") > 0 && texts.indexOf("The lock turns.") < texts.indexOf("The door shuts."), `${how}: the newest first`);
		assert.doesNotMatch(names.slice(0, 3).join(), /Just in/, how);
		assert.doesNotMatch(texts.join(" "), /has just started/, how);
		assert.ok(stale.every((i) => !said.some((x) => x.id === i.id)), how);
		assert.equal(said.filter((i) => i.radio.bump?.sting === "open").length, 0, `${how}: no second opening`);
		s.radio.off();
	}
});

test("a programme that was ended is over, and a place is not kept for ever", async (t) => {
	const [a, b] = [await tempDir(), await tempDir()]; t.after(a.cleanup); t.after(b.cleanup);
	for (const [dir, before, after] of [[a.dir, 1, 60], [b.dir, 30, 13 * 60]] as const) {
		const s = station(dir, [task("door"), told("gate")]), me = s.join("phone");
		me.do("on"); await me.ready(3); me.say(); me.do("pause"); s.pass(before * MINUTE); me.do("off"); s.pass(after * MINUTE);
		me.do("on"); await me.ready(1);
		assert.equal(me.at().next![0]!.radio.bump?.sting, "open"); s.radio.off();
	}
});

test("only work with a clanker on it is told as going on, and a job that has got no further is not looked in on again and again", async (t) => {
	const mine = task("film", { title: "Cut the holiday film", tags: [] }), job = (x: Task, done = 1): Job => ({ ...jobOf(x, CREW, []), boxes: [1, 2, 3].map((n) => ({ done: n <= done, words: `step ${n}` })) });
	const live = [task("door"), task("lock", { tags: [], liveFrom: "LOOK" })];
	assert.deepEqual([mine, ...live].map((x) => jobOf(x, CREW).live), [undefined, true, true]);
	const jobs = [mine, ...live].map((x) => job(x)), desk = new Desk(); desk.scan(jobs, NOW);
	assert.match(desk.take()!.facts.join(" "), /Two jobs on the go/);
	assert.deepEqual(crawl(jobs, NOW).filter((h) => /film/.test(h.text)), []);
	assert.equal(changed(undefined, jobs[0]!, NOW), undefined);
	const visits = (at: number) => desk.deck(at).filter((c) => c.kind === "visit").map((c) => c.task);
	assert.deepEqual(visits(NOW), ["door", "lock"]);
	for (const c of desk.deck(NOW)) desk.tell(c, NOW);
	assert.deepEqual(visits(NOW + 15 * MINUTE), []);
	desk.scan([job(mine), job(live[0]!, 2), job(live[1]!)], NOW + 16 * MINUTE); desk.tell(desk.take()!, NOW + 16 * MINUTE);
	assert.deepEqual(visits(NOW + 25 * MINUTE), [], "that was told as it was ticked");
	desk.scan([job(mine), job(live[0]!, 3), job(live[1]!)], NOW + 26 * MINUTE); desk.take();
	assert.deepEqual(visits(NOW + 26 * MINUTE), ["door"], "sooner when it got further");
	assert.deepEqual(visits(NOW + 41 * MINUTE).includes("lock"), true);
	// Spoken with, a clanker is on it and off it at every turn.
	const turn = (state: string, at: number) => { desk.scan([job(mine), job(live[0]!, 3), { ...job(live[1]!), state, ...(state === "WORK" ? {} : { live: undefined as never }) }], at); return [...desk.news.values()].filter((c) => c.kind === "start").length; };
	desk.tell(desk.deck(NOW + 41 * MINUTE).find((c) => c.task === "lock")!, NOW + 41 * MINUTE);
	assert.deepEqual([turn("LOOK", NOW + 43 * MINUTE), turn("WORK", NOW + 45 * MINUTE), turn("LOOK", NOW + 80 * MINUTE), turn("WORK", NOW + 90 * MINUTE)], [0, 0, 0, 1]);
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const s = station(tmp.dir, [mine], { pages: { film: list(2, "Sort it.", "Trim it.", "Score it.") } }), me = s.join("desk"), said: RadioItem[] = [];
	me.do("on"); for (let i = 0; i < 60; i++) { await sleep(3); if (me.at().next?.length) said.push(me.say()); if (i % 10 === 9) { s.pass(15 * MINUTE); await s.move(mine); } }
	const film = said.filter((i) => /film/i.test(i.text)); assert.equal(film.length, 1, JSON.stringify(said.map((i) => i.text)));
	assert.match(film[0]!.text, /You have this under way: Cut the holiday film\. Two of three steps are done\./);
	assert.equal(film[0]!.radio.kind, "aside"); s.radio.off();
});

test("a date, a time or a full count in figures does not keep a report off the air, and what may be a code still does", () => {
	assert.equal(sayable("You closed this on 2026-12-29. It is in the version running now."), "You closed this on December 29. It is in the version running now.");
	assert.equal(sayable("Review the 12:41 screencast."), "Review the twelve forty-one screencast.");
	assert.deepEqual(["6:30", "6:30 pm", "18:30", "10:00", "9:15am"].map((x) => sayable(`Dinner at ${x}.`)), ["Dinner at half past six.", "Dinner at half past six in the evening.", "Dinner at half past six in the evening.", "Dinner at ten o'clock.", "Dinner at quarter past nine in the morning."]);
	assert.equal(sayable("The suite passes, 524/524."), "The suite passes, all 524.");
	for (const text of ["The gate is 12:41.", "Your code: 2026-12-29", "PIN 04:29", "Call 555-01-2026", "It is 1.4.0 (6) and 3965880.", "Dial 2026-12-291", "Say 04:29:11"]) assert.equal(sayable(text), "", text);
	assert.equal(gistOf("Dinner is at 6:30. Bring the sled."), "Dinner is at half past six. Bring the sled.");
	assert.equal(gistOf("The keypad is 12:41. Bring the sled."), "");
});
test("jobs closed with the same words each still have their turn", () => {
	const desk = new Desk([], true), said = "The user closed this on 2026-10-14. It is in the version running now.";
	desk.scan(["door", "gate", "lock"].map((k) => jobOf(task(k, { state: "DONE", headline: { text: said, state: "DONE", at: NOW - 60 * MINUTE } }), CREW)), NOW);
	assert.deepEqual(desk.deck(NOW).filter((c) => c.kind === "recap").map((c) => c.task).sort(), ["door", "gate", "lock"]);
});

test("figures are read as they stand where they may be no time, date or count", () => {
	const reads = (text: string) => sayable(text);
	assert.deepEqual(["The 9:16 cut is in.", "The 0:30 teaser is in.", "It leaves at 7:23.", "It leaves at 7:05 pm.", "A 50/50 split.", "All steps: 12/12 passed."].map(reads),
		["The nine sixteen cut is in.", "The zero thirty teaser is in.", "It leaves at seven twenty-three.", "It leaves at five past seven in the evening.", "A fifty-fifty split.", "All steps: all 12 passed."]);
	assert.doesNotMatch(reads("Released on 12/12."), /all/);
	const day = (years: number) => `${new Date().getFullYear() - years}-03-05`;
	assert.equal(reads(`A backup from ${day(2)}.`), `A backup from March 5, twenty ${["twenty-four", "twenty-five", "twenty-six"][new Date().getFullYear() - 2026]}.`);
});

test("only words that the work is good count as the listener's nod", () => {
	for (const t of ["Alex tried it and it doesn't work.", "Alex said the hinge is broken.", "Alex closed this as a duplicate.", "Alex tried it and it didn’t shut.", "Alex said the oil goes on Friday.", "Alex used the old latch.", "Alex tried it and it works but the hinge squeaks.", "Alex said the good latch is broken.", "Alex checked it: works on the gate, slow on the door.", "Alex approved the design, the colours look off."]) assert.equal(approval(t), false, t);
	for (const t of ["Alex closed this on 2026-10-14. It is in the version running now.", "Alex has heard it and likes it, it is fine.", "Alex said it works."]) assert.equal(approval(t), true, t);
});

test("what stands under a word for a password in the notes is not read, and work on such a thing is", () => {
	const rules = rulesOf(""), read = (page: string) => { const { notes, ahead } = notesOf(page, rules, (t) => sayable(t, false, rules)); return [...notes, ...ahead].join(" | "); };
	const page = "* LOOK Mend it\n** Notes\nThe hinge was dry.\n** Passwords\n- Router: Bluebird42\n*** Shed\n- Cabin: Wren\n** Later\nThe oil is in.\nThe wifi password:\n- Bluebird\n- Sparrow\n\nThe latch holds.\nWhat changed in the code:\n- The spring\n- The bolt\n** Password reset page\nThe form has a new button.\n";
	assert.equal(read(page), "The hinge was dry. | The oil is in. | The latch holds. | What changed in the code: | The spring | The bolt | The form has a new button.");
});

test("two jobs with the same words in their reports are each told", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const s = station(tmp.dir, [task("door"), task("lock")]), me = s.join("desk"), said: RadioItem[] = [];
	const same = (key: string) => task(key, { state: "LOOK", headline: { text: "Reviewed. No findings.", state: "LOOK", at: NOW } });
	const hear = async () => { for (let i = 0; i < 12; i++) { await sleep(4); if (me.at().next?.length) said.push(me.say()); } };
	me.do("on"); await hear();
	await s.move(same("door"), task("lock")); await hear();
	await s.move(same("door"), same("lock")); await hear();
	assert.deepEqual(said.filter((i) => i.text === "Reviewed. No findings.").map((i) => i.radio.task), ["door", "lock"]);
	s.radio.off();
});

test("a question put while the daemon was down, or written and not yet heard, is told when it is back", async (t) => {
	for (const how of ["down", "unheard", "crashed"]) {
		const tmp = await tempDir(); t.after(tmp.cleanup);
		let dir = tmp.dir;
		const asked = task("door", { state: "LOOK", asked: new Date(NOW + 5 * MINUTE).toISOString() });
		let s = station(tmp.dir, [task("door"), task("lock")]), me = s.join("phone");
		me.do("on"); await me.ready(1); me.say();
		if (how !== "down") { await s.move(asked, task("lock")); await until(() => me.at().next!.some((i) => i.radio.kind === "question")); if (how === "unheard") me.do("pause"); }
		if (how === "crashed") {
			// The next line begins, which is kept, and the question behind it is never heard.
			me.say(); await s.move(asked, task("lock", { state: "LOOK", asked: new Date(NOW + 6 * MINUTE).toISOString() })); await until(() => me.at().next!.some((i) => i.radio.kind === "question" && i.radio.task === "lock"));
			me.do("at", { item: me.at().next![0]!.id });
			const other = await tempDir(); t.after(other.cleanup); dir = other.dir; copyFileSync(s.file, join(dir, "radio.json"));
		}
		s.radio.stop();
		s = station(dir, [how === "crashed" ? task("door") : asked, how === "crashed" ? task("lock", { state: "LOOK", asked: new Date(NOW + 6 * MINUTE).toISOString() }) : task("lock")]); me = s.join("phone"); s.pass(20 * MINUTE);
		me.do("on");
		const want = how === "crashed" ? "lock" : "door";
		for (let i = 0; i < 100 && !me.at().next?.some((q) => q.radio.kind === "question" && q.radio.task === want); i++) await sleep(5);
		assert.ok(me.at().next?.some((q) => q.radio.kind === "question" && q.radio.task === want), how);
		s.radio.off();
	}
});

test("notes that could not be read are not called empty, and are read again once they change", async (t) => {
	const dirs = [await tempDir(), await tempDir()]; for (const d of dirs) t.after(d.cleanup);
	const bare = "* LOOK Mend it\nThe post had sunk on one side. ".padEnd(400, "It leaned a good deal more than it should. ");
	const talk = (me: Awaited<ReturnType<typeof atTheGate>>["me"]) => me.at().next!.filter((i) => i.radio.kind === "more" && !i.radio.ack).map((i) => i.text).join(" ");
	const past = async (me: Awaited<ReturnType<typeof atTheGate>>["me"]) => { for (let i = 0; i < 20 && me.at().next!.some((x) => x.radio.kind === "more"); i++) { me.say(); await sleep(3); } };
	const bad = await atTheGate(dirs[0]!.dir, { ask: async (r) => { if (r === "reader") throw new Error("timed out"); return ""; }, pages: { gate: bare } });
	await bad.more(); await until(() => /just now/.test(talk(bad.me)));
	assert.doesNotMatch(talk(bad.me), /been through the notes/);
	await past(bad.me); await bad.more();
	assert.match(talk(bad.me), /can't get at the details just now/, "nor while the reader has a rest");
	bad.s.radio.off();
	let page = bare, reads = 0;
	const s = await atTheGate(dirs[1]!.dir, { ask: async (r) => { if (r !== "reader") return ""; reads++; return JSON.stringify([page === bare ? "The post had sunk on one side." : "The post stands level now."]); }, page: async () => page });
	await s.more(); await until(() => /post had sunk/.test(talk(s.me))); await past(s.me);
	await s.more(); await past(s.me);
	assert.equal(reads, 1, "the same page is read once");
	page += " The post stands level now.";
	await s.more(); await until(() => /stands level now/.test(talk(s.me)));
	assert.equal(reads, 2);
	s.s.radio.off();
});

test("a long pause in a question that broke into a story keeps the rest of that story", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const s = station(tmp.dir, [task("door"), told("gate"), told("shed")]), me = s.join("desk");
	me.do("on"); await me.ready(3);
	while (me.at().next![0]!.radio.kind !== "recap") { me.say(); await me.ready(3); }
	const line = me.say(), rest = me.at().next!.filter((i) => i.radio.story === line.radio.story).map((i) => i.text);
	assert.ok(rest.length > 0);
	await s.move(task("door", { state: "LOOK", asked: new Date(NOW).toISOString() }), told("gate"), told("shed"));
	await until(() => me.at().next![0]?.radio.kind === "question");
	const ask = me.at().next![0]!; me.do("at", { item: ask.id, cut: true });
	me.do("pause"); s.pass(6 * MINUTE); me.do("resume");
	await until(() => me.at().next!.length > rest.length);
	const next = me.at().next!.filter((i) => i.radio.story === line.radio.story).map((i) => [i.radio.kind === "bridge", i.text]);
	assert.deepEqual(next.slice(1).map(([, x]) => x), [line.text, ...rest]); assert.equal(next[0]![0], true);
	s.radio.off();
});

test("who had heard it all does not hear the last of it again, and no goodbye comes out of a long silence", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const s = station(tmp.dir, [told("gate")]), me = s.join("desk"), said: RadioItem[] = [];
	me.do("on");
	for (let i = 0; i < 80 && said.at(-1)?.radio.kind !== "signoff"; i++) { await sleep(4); if (me.at().next?.length) said.push(me.say()); }
	assert.equal(said.at(-1)!.radio.kind, "signoff");
	s.pass(50 * MINUTE); await s.move(told("gate")); await sleep(20);
	const next = me.at().next!;
	assert.ok(next[0]?.radio.kind !== "signoff", "not twice with nothing between");
	const last = said.at(-1)!.text;
	me.do("pause"); s.pass(60 * MINUTE); me.do("off"); me.do("on"); await me.ready(1);
	assert.match(me.at().next!.map((i) => i.text).join(" "), /You are back after/);
	assert.ok(me.at().next!.every((i) => i.text !== last));
	s.radio.off();
});

test("what a label in the notes names a secret for is not read, and what else speaks of code is", () => {
	const rules = rulesOf(""), read = (page: string) => { const { notes, ahead } = notesOf(page, rules, (t) => sayable(t, false, rules)); return [...notes, ...ahead].join(" | "); };
	for (const label of ["Lockbox combination:", "Wi-Fi:", "Pin:", "- The code:", "Login:"]) assert.match(read(`* WORK Mend the shed\n${label}\nleft nine right four\n\nThe hinge holds.\n`), /^(?!.*nine).*The hinge holds\.$/, label);
	assert.equal(read("* WORK Mend the shed\nThe wifi is maple river.\nThe hinge holds.\nThe code is ready.\n"), "The hinge holds. | The code is ready.");
	assert.equal(read("* WORK Mend the shed\n- Code:\n- The spring is new.\n- The bolt is oiled.\nIt all holds.\n"), "Code: | The spring is new. | The bolt is oiled. | It all holds.");
});

test("phone announcements require a fresh, eligible need and yield even to paused Radio", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const s = station(tmp.dir, [], { rules: () => rulesOf("* Off the air\n- =shed2/=\n- =:quiet:=\n") });
	t.after(() => s.radio.stop());
	const board = (more: Partial<Task> = {}, since = NOW) => agentsOf({
		tasks: { door: task("door", more) }, needs: [{ level: 2, kind: "asks", task: "door", since }],
	});
	const [event] = s.radio.announcements(board());
	assert.match(event!.id, /^[a-f0-9]{64}$/);
	assert.deepEqual(event, { kind: "asks", at: NOW, id: event!.id });
	assert.deepEqual(s.radio.announcements(board()), [event]);
	assert.notEqual(s.radio.announcements(board({}, NOW - 1))[0]?.id, event!.id);
	for (const more of [{ protected: true as const }, { tags: ["private"] }, { tags: ["quiet"] }, { file: "projects/shed2/task.org" }])
		assert.deepEqual(s.radio.announcements(board(more)), []);
	for (const time of [NOW + 1, NOW - 120000]) assert.deepEqual(s.radio.announcements(board({}, time)), []);
	const worker = { host: "kit", terminal: "t1" };
	const blocked = agentsOf({ tasks: board().tasks, needs: [{ level: 1, kind: "blocked", task: "door", worker }],
		workers: [{ ...worker, status: "blocked", agent: "codex", cwd: "", changedAt: NOW, ask: { id: "a", text: "secret" } }] });
	assert.equal(s.radio.announcements(blocked)[0]?.kind, "blocked");
	const desk = s.join("desk");
	desk.do("on");
	assert.deepEqual(s.radio.announcements(board()), []);
	desk.do("pause");
	assert.deepEqual(s.radio.announcements(board()), []);
});
