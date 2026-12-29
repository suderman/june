import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { BACKGROUND_CONTEXT as BG } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import type { Agenda, Agents, Task } from "../src/board.ts";
import { Client, type Reply } from "../src/protocol.ts";
import { ago, boxesOf, type Card, changed, count, Desk, doing, jobOf, oclock, onAir, type Job, visit } from "../src/radio-desk.ts";
import { type Ask, numbers, sayable, setPhrases, short, unsupported, Writer } from "../src/radio-script.ts";
import { createRadio, type RadioItem } from "../src/radio.ts";
import { speechHub } from "../src/speech.ts";
import type { ViewItem } from "../src/transcript.ts";
import { ask as askJune, openTestDaemon, tempDir, until } from "./helpers.ts";

const NOW = new Date(2026, 11, 29, 14, 2).getTime(), MINUTE = 60_000;
const task = (key: string, more: Partial<Task> = {}): Task => ({ key, file: "projects/shed/shed.org", line: 1, level: 1, title: `Mend the ${key} hinge`, state: "WORK", tags: [], path: [], project: "Shed", agent: "moss", sessions: [], revision: "1", ...more });
const agendaOf = (...tasks: Task[]): Agenda => ({ generatedAt: NOW, today: "2026-12-29", overdue: [], days: [{ date: "2026-12-29", entries: [] }], tasks: Object.fromEntries(tasks.map((t) => [t.key, t])), counts: {}, projects: [] });
const agentsOf = (more: Partial<Agents> = {}) => ({ generatedAt: NOW, user: "Alex", hosts: [], workers: [], needs: [], queued: [], reviewing: [], recent: [], snoozed: [], tasks: {}, ...more }) as Agents;
const CREW = new Map([["moss", "Moss"], ["dot", "Dot"]]);
const quiet = { info() {}, warn() {} };
const cardOf = (more: Partial<Card> = {}): Card => ({ key: "k", kind: "recap", title: "Mend the gate hinge", facts: ["The clanker finished about 20 minutes ago."], who: "Moss", report: "The hinge is oiled and 33 screws are tight.", state: "LOOK", at: NOW, ...more });

test("times and counts are words, whatever the hour", () => {
	assert.equal(ago(NOW - 21 * MINUTE, NOW), "about 20 minutes ago");
	assert.equal(ago(NOW - 26 * 60 * MINUTE, NOW), "yesterday afternoon");
	assert.equal(oclock(NOW), "about two o'clock");
	assert.equal(oclock(new Date(2026, 11, 29, 23, 58).getTime()), "about twelve o'clock");
	assert.equal(oclock(new Date(2026, 11, 29, 0, 45).getTime()), "about quarter to one");
	assert.equal(count(1, "job is", "jobs are"), "one job is");
	assert.equal(count(40, "gig"), "40 gigs");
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

test("a checklist is read from its own heading alone", () => {
	const text = "* WORK Mend it\n- [ ] Not this one\n** Checklist\n- [X] Find the oil.\n- [-] Oil it.\n** Notes\n- [ ] Nor this\n";
	assert.deepEqual(boxesOf(text), [{ done: true, words: "Find the oil." }, { done: false, words: "Oil it." }]);
	assert.deepEqual(boxesOf("* WORK x\n** Checklist\n- [ ] Last"), [{ done: false, words: "Last" }]);
	assert.deepEqual(boxesOf("* WORK x\nwords"), []);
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
	assert.equal(why("And doesn't that please Robin no end."), "name unknown");
	assert.equal(why("Nearly half of it is rust."), "number half");
	assert.equal(why("See https://example.com now"), "markup");
	assert.equal(why("Hm."), "length");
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
function station(dir: string, tasks: Task[], options: { ask?: Ask; pages?: Record<string, string> } = {}) {
	let agenda = agendaOf(...tasks), subscribed = 0, clock = NOW;
	const watchers = new Set<() => void>();
	const file = join(dir, "radio.json");
	const radio = createRadio({
		file, log: quiet, now: () => clock, random: () => 0, everyMs: 1e6, ...(options.ask ? { ask: options.ask } : {}),
		sources: {
			agenda: async () => agenda, agents: async () => agentsOf(), page: async (t) => options.pages?.[t.key] ?? "", steps: async () => [], sky: () => undefined, names: () => CREW,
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
			do: (action: "get" | "on" | "at" | "skip" | "pause" | "resume" | "off", more: { item?: string; cut?: boolean; back?: boolean } = {}) => session.handle({ op: "radio", requestId: `q${++n}`, action, ...more }),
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
	assert.ok(mine.at().next!.every((i) => i.radio.kind !== "opening"), "without another opening");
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
	assert.equal(now.filter((i) => i.radio.kind === "bridge").length, 1);
	assert.equal(now.filter((i) => i.radio.kind === "question" && i.radio.cut).length, 1);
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
			tasks.set(key, random(3) === 0 ? task(key, { state: "LOOK", asked: "[x]" }) : random(2) === 0 ? told(key, "LOOK", NOW + i * 1000) : task(key));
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
	const daemon = await openTestDaemon({ ...tmp, faux, radio: { sources: { agenda: async () => agenda, agents: async () => agentsOf(), page: async () => "", steps: async () => [], sky: () => undefined, names: () => CREW, watch: () => () => {} }, ask: async () => "" } });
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
	assert.match(system, /Workshop Radio[^"]*on now/);
	assert.match(system, /Moss's own report, on .{0,3}Mend the gate hinge.{0,3} \(task gate\): The gate is mended/);
	assert.match(system, /cheaper model's performance, not information/);
	// What her own prompt is told is kept beside the chat, as every note to her is.
	const chat = JSON.stringify((await daemon.root.context(BG)).entries.map((e) => ({ kind: e.kind, data: e.data, said: e.model?.filter((m) => m.role !== "system") })));
	assert.match(chat, /what was that about the gate/);
	assert.doesNotMatch(chat, /is mended/, "nothing of the programme joined the chat");
});
