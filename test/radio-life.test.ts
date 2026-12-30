// The human stories on Workshop Radio: what is on, what is due, who waits, and accounts running low. All of it invented.
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Agenda, AgendaEntry, Agents, Task } from "../src/board.ts";
import { type Card, Desk, type Job, clock } from "../src/radio-desk.ts";
import { createRadio, type RadioItem } from "../src/radio.ts";
import { headlines, type Lives, lifeMore, lifeOf, nextUp } from "../src/radio-life.ts";
import { banned, kept, type Rules, rulesFrom, rulesOf, STRICT } from "../src/radio-rules.ts";
import { type Ask, gistOf, sayable, unsupported, Writer } from "../src/radio-script.ts";
import type { Waiting } from "../src/recall.ts";
import { tempDir } from "./helpers.ts";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** A Tuesday afternoon, ten past four. */
const NOW = new Date(2026, 11, 29, 16, 10).getTime();
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const task = (key: string, title: string, more: Partial<Task> = {}): Task => ({ key, file: "calendar/family.org", line: 1, level: 1, title, tags: [], path: [], project: "Family calendar", sessions: [], revision: "1", ...more });
const chore = (key: string, title: string, more: Partial<Task> = {}) => task(key, title, { file: "areas/house.org", project: "House", state: "TODO", ...more });
const on = (t: Task, day: number, when?: number, type = "timestamp") => ({ t, day, entry: { task: t.key, type, ...(when === undefined ? {} : { at: when }) } as AgendaEntry });
function lives(entries: ReturnType<typeof on>[], more: Partial<Lives> & { overdue?: { t: Task; date: string }[] } = {}): Lives {
	const { overdue = [], ...rest } = more;
	const days = Array.from({ length: 9 }, (_, n) => { const d = new Date(2026, 11, 29 + n); return { date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`, entries: entries.filter((e) => e.day === 29 + n).map((e) => e.entry) }; });
	const tasks = Object.fromEntries([...entries.map((e) => e.t), ...overdue.map((o) => o.t)].map((t) => [t.key, t]));
	const agenda = { generatedAt: NOW, today: "2026-12-29", overdue: overdue.map((o) => ({ task: o.t.key, type: "deadline", date: o.date })), days, tasks, counts: {}, projects: [] } as Agenda;
	return { agenda, agents: { hosts: [], workers: [] } as unknown as Agents, jobs: [], waiting: [], since: NOW - 10 * MINUTE, now: NOW, ...rest };
}
const waits = (more: Partial<Waiting> = {}): Waiting => ({ source: "slack", conversation: "Priya", direct: true, reason: "direct", sender: "Priya", timestamp: new Date(NOW - 2 * HOUR).toISOString(), text: "Could you look at the greenhouse quote before Friday? The glass has gone up again.", unanswered: 1, evidence: null, message_id: null, ...more });
const find = (cards: Card[], start: string) => cards.find((c) => c.key.startsWith(`life:${start}`));
const said = (card?: Card) => card?.facts.join(" ");

test("what is about to begin is news, and the rest of the day is a story", () => {
	const l = lives([on(task("swim", "Swimming lesson"), 29, at(29, 16, 50)), on(task("dinner", "Dinner with the Ferns"), 29, at(29, 18, 30)), on(task("gone", "Haircut"), 29, at(29, 9)), on(task("bins", "Blue bin"), 30)]);
	const cards = lifeOf(l), soon = find(cards, "soon")!;
	assert.equal(said(soon), "Coming up in about 40 minutes, at ten to five in the afternoon: Swimming lesson. It is on the family calendar.");
	assert.ok(soon.weight);
	assert.equal(said(find(cards, "today")), "Still to come for you today. At half past six in the evening: Dinner with the Ferns, on the family calendar.");
	assert.equal(said(find(cards, "tomorrow")), "On for you tomorrow. Blue bin, on the family calendar.");
	assert.equal(nextUp(l), undefined, "a story of its own already");
	assert.equal(nextUp({ ...l, now: NOW - 60 * MINUTE }), "Next on your calendar, at ten to five in the afternoon: Swimming lesson.");
	assert.doesNotMatch(JSON.stringify(cards), /Haircut/);
	assert.equal(clock(at(29, 15, 15)), "quarter past three in the afternoon");
});

test("only the user's own things are told: no worker's queue, nothing private, no money, no health", () => {
	const cards = lifeOf(lives([
		on(chore("a", "Read the school mail", { state: "AUTO" }), 29, at(29, 18), "scheduled"),
		on(chore("b", "Oil the hinge", { agent: "moss" }), 29, at(29, 18), "scheduled"),
		on(chore("c", "Buy the surprise", { tags: ["private"] }), 29, at(29, 18), "scheduled"),
		on(chore("d", "Pay the piper", { file: "finance/finance.org" }), 29, at(29, 18), "scheduled"),
		on(chore("e", "Take the tablets", { file: "health/health.org" }), 29, at(29, 18), "scheduled"),
		on(chore("f", "Sealed", { protected: true } as Partial<Task>), 29, at(29, 18), "scheduled"),
		on(chore("g", "Done already", { state: "DONE" }), 29, at(29, 18), "scheduled"),
		on(chore("h", "Ring the school about the bus"), 29, undefined, "deadline"),
	]));
	assert.deepEqual(cards.map((c) => c.key.split(":")[1]), ["duty"], "once");
	assert.equal(said(find(cards, "duty")), "Due today: Ring the school about the bus. It is on your house list.");
	assert.doesNotMatch(JSON.stringify(cards), /mail|hinge|surprise|piper|tablets|Sealed|Done already/);
});

test("of other people's bookings she tells whether there are any today and from when, by the name they have in RADIO.org", () => {
	const booked = (key: string, day: number, when: number) => on(task(key, `Wren Hollis at ${key}`, { file: "feeds/salon.org", project: "Salon" }), day, when);
	const entries = [booked("x", 29, at(29, 17)), booked("y", 29, at(29, 13)), booked("z", 30, at(30, 9)), on(task("bins", "Blue bin"), 30)];
	const l = lives(entries, { rules: rulesOf("* Bookings\n- =feeds/salon.org= :: clinic\n") });
	assert.equal(said(find(lifeOf(l), "booked")), "There is clinic today. It started at one o'clock in the afternoon.");
	assert.equal(said(find(lifeOf({ ...l, now: at(29, 9) }), "booked")), "There is clinic today. It starts at one o'clock in the afternoon.");
	assert.equal(find(lifeOf({ ...l, now: at(29, 17, 30) }), "booked"), undefined, "the last has begun");
	assert.equal(said(find(lifeOf(lives(entries)), "booked")), "There are bookings today. The first was at one o'clock in the afternoon.", "with no name for them");
	assert.doesNotMatch(said(find(lifeOf(l), "tomorrow"))!, /clinic|booking/i, "tomorrow's are not told");
	assert.equal(find(lifeOf(lives([booked("z", 30, at(30, 9))], { rules: l.rules! })), "booked"), undefined, "nor said of a day without");
	const key = find(lifeOf(l), "booked")!.key;
	assert.doesNotMatch(JSON.stringify([lifeOf(l), lifeMore(key, l), lifeMore("life:tomorrow:2026-12-30", l), nextUp(l)]), /Wren|Hollis/);
});

test("a message is who, where and since when, with its words kept for the writer", () => {
	const job = { key: "j", state: "WORK", live: true, title: "Mend the greenhouse door", who: "Moss", boxes: [] } as Job, base = lives([on(task("j", "Mend the greenhouse door", { project: "Greenhouse", file: "projects/greenhouse.org", state: "WORK" }), 40)]);
	const l = { ...base, jobs: [job], waiting: [waits()] }, card = find(lifeOf(l), "msg")!;
	assert.equal(said(card), "Priya is waiting to hear from you, on Slack. They wrote earlier this afternoon. Moss is on a job for the same project right now, to mend the greenhouse door.");
	assert.match(card.message!, /glass has gone up/);
	assert.equal(card.weight, undefined, "it was there before the programme began");
	assert.equal(find(lifeOf({ ...l, waiting: [waits({ timestamp: new Date(NOW - MINUTE).toISOString() })] }), "msg")!.weight, 1);
	const late = find(lifeOf({ ...l, waiting: [waits({ timestamp: new Date(NOW - 2 * DAY).toISOString() })] }), "msg")!;
	assert.match(late.key, /:late$/); assert.match(said(late)!, /still waiting/);
	// Email has its words in the conversation, and only theirs count.
	const mail = find(lifeOf({ ...l, waiting: [waits({ source: "email", sender: "Alex <alex@example.org>", conversation: "The shed roof", text: "", context: [{ from_me: true, sender: "me", text: "My own words.", timestamp: "" }, { from_me: false, sender: "Alex", text: "Is Thursday any good?", timestamp: "" }] })] }), "msg")!;
	assert.equal(mail.message, "Subject: The shed roof. Is Thursday any good?");
	assert.doesNotMatch(said(mail)!, /example|shed/);
	assert.equal(find(lifeOf({ ...l, waiting: [waits({ timestamp: "never" })] }), "msg"), undefined);
});

test("June covers a message and does not read it out, nor anything in it about money or health", async () => {
	const l = lives([], { waiting: [waits()] }), card = find(lifeOf(l), "msg")!;
	assert.equal(unsupported("Priya's after you on Slack about a greenhouse quote, and they'd like it before Friday.", card, []), "");
	const day = lives([on(task("swim", "Pick up the kids from swimming"), 29, at(29, 16, 50))]), opening = { ...card, key: "opening", kind: "opening" as const, message: "", facts: ["One job on the go.", nextUp({ ...day, now: NOW - 60 * MINUTE })!] };
	delete (opening as Partial<Card>).own;
	for (const c of [find(lifeOf(day), "soon")!, opening]) {
		assert.equal(unsupported("At ten to five I'm picking up the kids from swimming.", c, []), "claim mine");
		assert.equal(unsupported("At ten to five you're picking up the kids from swimming.", c, []), "");
	}
	assert.equal(unsupported("Priya says could you look at the greenhouse quote before Friday.", card, []), "quote");
	const thanks = find(lifeOf(lives([], { waiting: [waits({ text: "Thanks for confirming, see you there." })] })), "msg")!, bare = find(lifeOf(lives([], { waiting: [waits({ text: "" })] })), "msg")!;
	for (const claim of ["Priya's on Slack, but there's no message to answer.", "Priya's on Slack, and it doesn't need an answer.", "Priya's on Slack, and that one can wait."]) assert.deepEqual([card, thanks, bare].map((c) => unsupported(claim, c, [])), ["claim no answer", "", "claim no answer"], claim);
	const asked: string[] = [], ask: Ask = async (_role, _system, words) => { asked.push(words); return "Priya wants a word about a quote on Slack."; };
	const { lines } = await new Writer({ names: () => [], ask }).write(card);
	assert.deepEqual(lines, [{ who: "june", text: "Priya wants a word about a quote on Slack." }]);
	assert.match(asked[0]!, /human story.*what they wrote.*glass has gone up/);
	for (const text of ["Your credit card was declined at the shop.", "Here is the door passcode 4471.", "The new prescription is ready."]) {
		asked.length = 0;
		const out = await new Writer({ names: () => [], ask }).write(find(lifeOf(lives([], { waiting: [waits({ text })] })), "msg")!);
		assert.doesNotMatch(asked.join(), /credit|4471|prescription/, text);
		assert.doesNotMatch(JSON.stringify(out.lines), /credit|4471|prescription/, text);
	}
	const plain = await new Writer({ names: () => [] }).write(card);
	assert.equal(plain.lines[0]!.text, "Priya is waiting to hear from you, on Slack. They wrote earlier this afternoon.", "with no model the words of it stay out");
});

test("what may be known of a message leaves out links, numbers, secrets and what stands beside them", () => {
	assert.equal(gistOf("Hi Alex. See https://example.org/a/b?token=abc for the plan/map. Call 403-555-0100 or moss@example.org. Thursday?"), "Hi Alex. See for the plan or map. Call or Thursday?");
	assert.doesNotMatch(gistOf("The shed is open. The door code is 4471. Then 2093 for the gate. Bring gloves. Mind the step."), /\d/);
	assert.match(gistOf("The door code is 4471. Bring gloves. Mind the step."), /Mind the step/);
	assert.equal(gistOf("The mortgage is due. Can you bring the ladder?"), "Can you bring the ladder?");
});

test("numbers, slashes and capitals in the real world", async () => {
	const msg = (sender: string, more: Partial<Waiting> = {}) => find(lifeOf(lives([], { waiting: [waits({ sender, conversation: sender, ...more })] })), "msg");
	assert.equal(msg("112"), undefined);
	assert.match(said(msg("+14035550100"))!, /^Somebody who is not in your contacts is waiting/);
	assert.doesNotMatch(JSON.stringify(msg("+14035550100")), /555/);
	assert.match(said(msg("Priya", { text: "", context: [] }))!, /no words in it/);
	const l = lives([on(task("a", "Blue/Green Cart"), 29), on(task("b", "SHOP CLOSED FOR HOLIDAYS"), 29)]);
	assert.equal((await new Writer({ names: () => [] }).write(find(lifeOf(l), "today")!)).lines[0]!.text, "Still to come for you today. Blue and Green Cart, on the family calendar. Shop closed for holidays, on the family calendar.");
	// A line that may not be said is not a story lost.
	const { lines } = await new Writer({ names: () => [], ask: async () => "The keypad code is on the calendar, 4471 or so." }).write({ ...find(lifeOf(l), "today")!, facts: ["The number 4471."] });
	assert.equal(lines.length, 1);
});

test("the user's own titles are said as they are, but never a secret", async () => {
	const write = async (title: string) => (await new Writer({ names: () => [] }).write(find(lifeOf(lives([on(chore("t", title), 29, undefined, "deadline")])), "duty")!)).lines.map((l) => l.text).join(" ");
	assert.match(await write("Renew the mortgage"), /Renew the mortgage/);
	assert.doesNotMatch(await write("Change the password to hunter2"), /hunter2/);
});

test("an account is told of only when it matters", () => {
	const agents = (more: object) => ({ hosts: [], workers: [], accounts: [{ harness: "claude", accounts: [{ account: "claude1", label: "home", spends: "anthropic 1", usable: true, weekly: 60, hours: 60, five: 80, fiveHours: 3, ...more }] }, { harness: "pi", accounts: [{ account: "pi1", spends: "anthropic 1", usable: true, weekly: 1, hours: 60, fiveHours: 3 }] }] }) as unknown as Agents;
	const cards = (more: object) => lifeOf(lives([], { agents: agents(more) })).filter((c) => c.key.startsWith("life:quota"));
	assert.deepEqual(cards({}), [], "and one account is one, whoever spends it");
	assert.equal(said(cards({ weekly: 8 })[0]), "The home Claude account has eight percent left of its week. It fills up again in about three days. At this rate it runs dry in about nine hours.");
	assert.match(said(cards({ weekly: 30, hours: 120 })[0])!, /30 percent left.*runs dry in about 21 hours/);
	assert.deepEqual(cards({ weekly: 30, hours: 20 }), [], "it will last");
	assert.deepEqual(cards({ weekly: 80, hours: 160 }), [], "too early to say");
	assert.match(said(cards({ five: 5, fiveHours: 3 })[0])!, /five percent left of its five hours/);
	assert.deepEqual(cards({ five: 5, fiveHours: 0.5 }), [], "soon over");
	assert.match(said(cards({ weekly: 0 })[0])!, /has nothing left/);
	assert.deepEqual(cards({ weekly: 3, stale: true }), []);
	const desk = new Desk([], true), low = lifeOf(lives([], { agents: agents({ weekly: 8 }) }));
	desk.scan([], NOW, low); desk.tell(desk.take()!, NOW);
	desk.scan([], NOW + HOUR, low); assert.equal(desk.take(), undefined, "not every hour");
	desk.scan([], NOW + 25 * HOUR, low); assert.ok(desk.take(), "but the next day");
	assert.ok(cards({ weekly: 30, hours: 120 })[0]!.key !== cards({ weekly: 9, hours: 120 })[0]!.key, "nearly gone is news again");
});

test("the work comes first, with a human story between, and they fill the quiet after it", () => {
	const jobs = ["a", "b", "c"].map((key) => ({ key, state: "WORK", live: true, title: `Mend the ${key} hinge`, boxes: [] }) as Job);
	const l = lives([on(task("bins", "Blue bin"), 30), on(task("swim", "Swimming gala"), 32)], { waiting: [waits()] }), desk = new Desk([], true);
	desk.scan(jobs, NOW, lifeOf(l));
	const kinds = (cards: Card[]) => cards.map((c) => (c.own ? "life" : c.kind));
	const deck = desk.deck(NOW);
	assert.deepEqual(kinds(deck).slice(0, 6), ["visit", "life", "aside", "visit", "life", "aside"]);
	assert.equal(kinds(deck).filter((k) => k === "life").length, 3);
	for (const card of deck.filter((c) => c.own)) desk.tell(card, NOW);
	assert.equal(desk.deck(NOW).filter((c) => c.own).length, 0, "each is told once");
	assert.deepEqual(desk.deck(NOW + 5 * HOUR).filter((c) => c.own).map((c) => c.key.split(":")[1]), ["tomorrow"], "but for the day, which comes round again");
});

test("what presses comes as news after the opening, once, and goes when it no longer holds", () => {
	const swim = on(task("swim", "Swimming lesson"), 29, at(29, 16, 50)), l = lives([swim]), desk = new Desk();
	desk.scan([], NOW, lifeOf(l), nextUp(l));
	const opening = desk.take()!;
	assert.equal(opening.kind, "opening"); assert.doesNotMatch(said(opening)!, /Swimming/, "it is told on its own, next");
	const soon = desk.take()!;
	assert.match(soon.key, /^life:soon/); desk.tell(soon, NOW);
	desk.scan([], NOW + MINUTE, lifeOf({ ...l, now: NOW + MINUTE }));
	assert.equal(desk.take(), undefined);
	const fresh = { ...l, waiting: [waits({ timestamp: new Date(NOW - MINUTE).toISOString() })] };
	desk.scan([], NOW, lifeOf(fresh)); desk.scan([], NOW, lifeOf(l));
	assert.equal(desk.take(), undefined, "it was answered first");
});

test("asked for more, she has more", () => {
	const l = lives([on(chore("a", "Ring the school"), 29), ...[1, 2, 3, 4, 5, 6].map((n) => on(task(`d${n}`, `Thing number ${"abcdef"[n - 1]}`), 32))], { waiting: [waits({ unanswered: 3 }), waits({ sender: "Alex", conversation: "Alex" })], overdue: [{ t: chore("o", "Fix the tap"), date: "2026-12-20" }, { t: chore("p", "Clear the gutter"), date: "2026-12-10" }] });
	const cards = lifeOf(l), more = (start: string) => lifeMore(find(cards, start)!.key, l);
	assert.match(more("msg").facts!.join(" "), /Three messages from them have had no answer\. Also waiting: Alex, on Slack\.$/);
	assert.match(more("msg").message!, /greenhouse/);
	assert.equal(more("week").facts!.length, 6);
	assert.match(said(find(cards, "late"))!, /Two things on your lists are past their day\. Fix the tap, which was for nine days ago\./);
	assert.match(more("late").facts!.join(" "), /Clear the gutter/);
	assert.deepEqual(lifeMore("life:msg:0123456789abcdef", l).facts, []);
});

test("on the programme: a message is told once, with more to tell, and Recall failing or slow holds nothing up", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const l = lives([on(task("bins", "Blue bin"), 30)]), until = async (what: () => boolean) => { for (let i = 0; i < 400 && !what(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(what()); };
	let clock = NOW, asked = 0, list: Waiting[] | undefined, look = () => {};
	const warned: string[] = [];
	const radio = createRadio({
		file: `${tmp.dir}/radio.json`, log: { info() {}, warn: (e: string) => void warned.push(e) }, now: () => clock, random: () => 0, everyMs: 1e6,
		sources: { agenda: async () => l.agenda, agents: async () => l.agents, page: async () => "", steps: async () => [], sky: () => undefined, names: () => new Map(), watch(changed) { look = changed; return () => {}; }, waiting: async () => { asked++; if (!list) throw new Error("no archive"); return list; } },
	});
	let next: RadioItem[] = [], n = 0;
	const me = radio.session((r) => { if (r.type === "radio") next = r.next ?? next; }, "phone");
	const send = (action: "on" | "at" | "more" | "off", item?: string) => me.handle({ op: "radio", requestId: `q${++n}`, action, ...(item ? { item } : {}) });
	const say = () => { const line = next[0]!; send("at", line.id); return line; };
	assert.equal(asked, 0, "nothing is asked while nobody listens");
	send("on");
	await until(() => next.length > 0 && warned.includes("radio_waiting_failed"));
	assert.equal(say().radio.kind, "opening", "it goes on without");
	const heard: RadioItem[] = [];
	const hear = async (what: (i: RadioItem) => boolean) => { for (let i = 0; i < 40; i++) { await until(() => next.length > 0); heard.push(say()); if (what(heard.at(-1)!)) return heard.at(-1)!; } throw new Error("never came"); };
	list = [waits({ timestamp: new Date(NOW + 5 * MINUTE).toISOString() })];
	clock += 6 * MINUTE; look();
	await until(() => next.some((i) => i.text.startsWith("Priya")) || asked > 1);
	const line = await hear((i) => i.text.startsWith("Priya"));
	assert.equal(asked, 2, "and not again at every look");
	assert.deepEqual([line.radio.kind, line.radio.title], ["aside", "Priya, on Slack"]);
	assert.doesNotMatch(JSON.stringify(line), /glass|quote/, "nor do its words reach a screen");
	send("more", line.id);
	const more = await hear((i) => i.radio.kind === "more" && !i.radio.ack);
	assert.match(more.text, /Priya is waiting to hear from you/);
	look(); await new Promise((r) => setTimeout(r, 30));
	assert.equal(heard.filter((i) => i.radio.kind === "aside" && i.text.startsWith("Priya")).length, 1);
	send("off");
});

test("of two things that press, the one that presses more is told first, however they came", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const swim = on(task("swim", "Swimming lesson"), 29, at(29, 16, 50)), l = lives([swim]);
	const agents = { hosts: [], workers: [], accounts: [{ harness: "claude", accounts: [{ account: "claude1", label: "home", spends: "anthropic 1", usable: true, weekly: 5, hours: 60 }] }] } as unknown as Agents;
	const radio = createRadio({ file: `${tmp.dir}/radio.json`, log: { info() {}, warn() {} }, now: () => NOW, random: () => 0, everyMs: 1e6, sources: { agenda: async () => l.agenda, agents: async () => agents, page: async () => "", steps: async () => [], sky: () => undefined, names: () => new Map(), watch: () => () => {} } });
	let next: RadioItem[] = [];
	const me = radio.session((r) => { if (r.type === "radio") next = r.next ?? next; }, "phone");
	me.handle({ op: "radio", requestId: "1", action: "on" });
	for (let i = 0; i < 400 && new Set(next.map((i) => i.radio.story)).size < 3; i++) await new Promise((r) => setTimeout(r, 5));
	assert.deepEqual([...new Set(next.map((i) => i.radio.title))].slice(0, 3), ["", "Swimming lesson", "An account running low"]);
	me.handle({ op: "radio", requestId: "2", action: "off" });
});

test("a project's name may have any marks in it", () => {
	for (const project of ["nf-wordpress", "June's site", "R&D tools", "a/b (c) [d] {e}|^$.*+?"]) assert.ok(find(lifeOf(lives([on(task("t", "Mend it", { state: "WORK", agent: "moss", project }), 29)], { waiting: [waits()] })), "msg"), project);
});

test("what somebody wrote gives away no code, no money and no health, whatever they call it", async () => {
	const card = (text: string) => find(lifeOf(lives([], { waiting: [waits({ text })] })), "msg")!;
	for (const text of ["It's 4471, same as last year.", "The biopsy came back and it is cancer.", "You still owe me for the deck, e-transfer is fine.", "Mum is in hospital after her surgery.", "The psychiatrist upped my dose."]) assert.doesNotMatch(gistOf(card(text).message!), /4471|biopsy|cancer|owe|transfer|hospital|surgery|psychiatrist|dose/, text);
	assert.match(gistOf("Bring the ladder on Saturday. The rent is late."), /^Bring the ladder on Saturday\.\s*$/);
	const guess = await new Writer({ log: { info() {}, warn() {} }, ask: async () => JSON.stringify({ lines: [{ who: "june", text: "Priya wants to talk mortgage and salary with you on Slack." }] }), names: () => [] } as never).write(card("Shall we talk?"));
	assert.doesNotMatch(JSON.stringify(guess.lines), /mortgage|salary/, "nor does June guess at it"); assert.match(JSON.stringify(guess.lines), /Priya/);
	const please = card("Please send me the keys by noon tomorrow. Thanks");
	assert.equal(unsupported("Priya's on Slack, and it doesn't need an answer.", please, []), "claim no answer");
	assert.equal(unsupported("Priya says I'm late, don't wait, I'll eat there.", card("I\u2019m late, don\u2019t wait, I\u2019ll eat there."), []) !== "", true, "curly marks are the same words");
	assert.equal(unsupported("Priya's on Slack: bring the blue drill.", card("Bring the blue drill"), []), "quote", "all of a short one");
});

test("an address is nobody's name", () => {
	for (const sender of ["sam.lee@example.org", ""]) {
		const c = find(lifeOf(lives([], { waiting: [waits({ source: "email", sender, conversation: "Re: overdue renewal" })] })), "msg")!;
		assert.doesNotMatch(JSON.stringify([c.title, c.facts]), /sam|example|renewal/); assert.match(said(c)!, /^Somebody/);
	}
});

test("an account is told of only as far as it is known, and when it matters", () => {
	const quota = (account: object) => lifeOf({ ...lives([]), agents: { hosts: [], workers: [], accounts: [{ harness: "claude", accounts: [{ account: "claude1", label: "home", spends: "anthropic 1", usable: true, ...account }] }] } as unknown as Agents }).filter((c) => c.key.startsWith("life:quota")).map((c) => said(c));
	assert.equal(quota({ weekly: 8, hours: 2, weeklyUnread: true }).length, 0, "not the week's");
	assert.doesNotMatch(quota({ weekly: 8, hours: 168, resetUnknown: true }).join(), /fills up/);
	assert.equal(quota({ weekly: 8, hours: 168, resetUnknown: true }).length, 1);
	assert.equal(quota({ weekly: 9, hours: 1 }).length, 0, "it fills up first");
});

test("each thing is told once, on its day, and as what it is", () => {
	const far = lifeOf(lives([on(chore("p", "Renew the passport"), 29, undefined, "upcoming-deadline")]));
	assert.equal(far.length, 0, "a far deadline is not today's");
	const camp = task("camp", "Hockey camp"), week = find(lifeOf(lives([on(camp, 31), on(task("gala", "Swimming gala"), 32)].concat([on(camp, 32)]))), "week")!;
	assert.equal(said(week)!.match(/Hockey camp/g)!.length, 1); assert.match(said(week)!, /Swimming gala/);
	const timed = lifeOf(lives([on(chore("call", "Ring the school"), 29, at(29, 16, 50))]));
	assert.deepEqual(timed.map((c) => c.key.split(":")[1]), ["soon"]);
	const busy = new Desk(), told = (minute: number) => { const now = NOW + minute * MINUTE; busy.scan([], now, lifeOf({ ...lives([], { waiting: [waits({ timestamp: new Date(now - 1000).toISOString() })] }), now, since: NOW - MINUTE } as Lives)); const c = busy.take(); if (c) busy.tell(c, now); return c?.key.split(":").slice(0, 2).join(":"); };
	assert.equal(told(0), "opening");
	assert.deepEqual([1, 5, 10, 30].map(told).filter(Boolean), ["life:msg"], "a busy thread is one story an hour");
});

test("other people's bookings are nowhere named: not soon, not next, not in the week", () => {
	const feed = (key: string, date: number, when: number) => on(task(key, "Wren Hollis cut", { file: "feeds/salon.org", project: "Salon" }), date, when);
	const l = lives([feed("a", 29, at(29, 16, 40)), feed("b", 32, at(32, 12)), feed("c", 30, at(30, 9))]);
	assert.doesNotMatch(JSON.stringify([lifeOf(l), nextUp(l), nextUp({ ...l, now: NOW - 4 * HOUR })]), /Wren|Hollis/);
	const early = lifeOf({ ...lives([on(task("bins", "Blue bin"), 30)]), now: at(29, 14, 50) });
	assert.equal(find(early, "tomorrow"), undefined, "tomorrow waits for the afternoon");
});

test("RADIO.org: the template keeps off what the code does without one, and a list that is gone opens nothing", async (t) => {
	const template = rulesFrom(() => join(import.meta.dirname, "../templates/RADIO.org"))(), { taste, bookings, places, ...held } = template, { taste: _, bookings: __, places: ___, ...strict } = STRICT;
	assert.deepEqual({ ...held, tags: [...new Set(held.tags)] }, strict);
	assert.match(taste, /morning zoo/); assert.doesNotMatch(taste, /finance|clinic/, "only taste goes to the writer as it stands");
	assert.deepEqual([...bookings], [["feeds/bookings.org", "clinic"]]);
	assert.deepEqual([...places], [["old mill flats", "around home"]]);
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const file = join(tmp.dir, "RADIO.org"), rules = rulesFrom(() => file);
	assert.equal(rules(), STRICT);
	writeFileSync(file, "* How it sounds\n- Slowly.\n* Off the air\n");
	assert.deepEqual([rules().money, rules().health, rules().files, rules().taste], [true, true, STRICT.files, "* How it sounds\n- Slowly."]);
	writeFileSync(file, "* Off the air\n- money\n- =projects/secret.org=\n- :surprise:\n- \"Project Walrus\"\n- The party in June\n");
	assert.deepEqual(rules(), { taste: "", money: true, health: false, files: ["projects/secret.org"], tags: ["private", "surprise"], words: ["Project Walrus", "party in June"], also: ["The party in June"], bookings: new Map(), places: new Map() } satisfies Rules);
	rmSync(file); assert.equal(rules(), STRICT);
});

test("RADIO.org says it in the user's words, and none of them lets something on by accident", () => {
	const off = (...items: string[]) => rulesOf(`* Off the air\n${items.join("\n")}\n`), both = (r: Rules) => [r.health, r.money];
	for (const list of [['- Health, such as "blood test" results.', '- Money ("invoice", "rent").'], ["- Health/money"], ["- *Health* and *money*"], ["- [ ] Health", "- [X] Money"], ["- Anything about my health", "- Finances"], ["1. Health", "2) Money"], ["** Health", "** Money", "- =areas/x.org="], ["Health and money.", "- =areas/x.org="], ['- "Health", in messages', '- "Money", in messages'], ["- =Health=", "- =Money="], ["- Healthcare", "- Taxes and debts"], ["- Medication", "- Invoices"]]) assert.deepEqual(both(off(...list)), [true, true], list.join(" "));
	assert.deepEqual(both(off("- =finance/=", "- =health/=")), [false, false], "taken off the list, only the files are left");
	for (const item of ["=areas/salon=", "=Areas/Salon/=", "~areas/salon.org~", "=~/org/areas/salon.org=", "[[file:~/org/areas/salon.org][the salon]]", "[[file:/home/alex/org/areas/salon.org::*Bookings]]", "areas/salon.org", "=salon.org=", "=areas/kids.org=, and =areas/salon.org=", "areas/kids.org and areas/salon.org", "=areas/*=", "=org/areas/salon.org=", '"areas/salon.org"', "Files: =areas/salon.org=", "The =areas/salon.org= file, always"]) {
		const r = off(`- ${item}`); assert.ok(kept("areas/salon.org", [], r), item); assert.ok(!kept("projects/saloon.org", [], r), item); for (const title of ["Salt and pepper", "Rename the config files", "Always on top", "Move it to the shared folder"]) assert.ok(!banned(title, r), `${title}: ${item}`);
	}
	assert.ok(kept("projects/a/a.org", ["loud"], off("- =:quiet:= and =:loud:=")));
	for (const line of ["- =journal/=, but projects/ is fine", "- =journal/=\n\nMy projects/ are fine to talk about.", "- =journal/=, except =projects/="]) { const r = off(line); assert.ok(kept("journal/x.org", [], r) && !kept("projects/gate/gate.org", [], r), line); }
	const prose = off("- Money", "", "Never mention Sarah.", "- Anything about my sister's divorce and the", "  custody hearing", "# A note to myself");
	assert.deepEqual([prose.words, prose.also], [["Sarah"], ["Never mention Sarah.", "Anything about my sister's divorce and the custody hearing"]], "nothing in the section is lost");
	for (const [item, title] of [["Grades", "Batch upgrades for Nix"], ["Names", "Fix hostnames in the docs"], ["Grace", "Shut down gracefully"], ["Heart", "Open the art library"]]) { assert.ok(!banned(title!, off(`- ${item}`)), title); assert.ok(banned(`About ${item}.`, off(`- ${item}`)), item); }
	const r = off("- 'Merlin'", "- \"Sam\"", "- The in-laws", "- =Osprey=");
	for (const text of ["Ask Merlin", "Mer*lin*", "TheMerlinPlan", "merlin_plan", "Sam's coat", "Dinner with the in-laws", "In laws", "the osprey"]) assert.ok(banned(text, r), text);
	for (const text of ["The same coat", "Don't mind the user's 'gate'", "Law books"]) assert.ok(!banned(text, r), text);
	for (const text of ["* TODO Off the air\n- \"Merlin\"", "*  Off the air\r\n- \"Merlin\"\r\n", "* Radio\n** Off the air\n- \"Merlin\"\n* More", "* Off the air\n- Money\n* Else\n* Off the air :x:\n- \"Merlin\""]) { const r = rulesOf(text); assert.deepEqual(r.words, ["Merlin"], text); assert.doesNotMatch(r.taste, /Merlin/); }
	const empty = off("Nothing from =areas/salon.org=."); assert.deepEqual([...both(empty), kept("areas/salon.org", [], empty), kept("finance/x.org", [], empty)], [true, true, true, true]);
	assert.ok(kept("areas/house-insurance.org", [], off("- Money")) && kept("projects/medical/x.org", [], off("- Health")), "with the files that are about them");
	assert.ok(!kept("areas/house-insurance.org", [], off("- Health")) && !kept("projects/medical/x.org", [], off("- Money")));
});

test("a diary of bookings stays one wherever it is and whatever is in it, unless its file is off the air", () => {
	const l = (rules: string, file: string, more: Partial<Task> = {}) => { const t = task("w", "Wren Hollis cut", { file, ...more }); return lives([on(t, 29, at(29, 16, 50)), on(t, 30, at(30, 9))], { rules: rulesOf(rules), overdue: [{ t, date: "2026-12-20" }] }); };
	for (const [file, more] of [["calendar/salon.org", {}], ["feeds/salon.org", { state: "TODO" }], ["feeds/salon.org", { state: "HOLD" }]] as const) {
		const x = l(`* Bookings\n- =${file}= :: clinic\n`, file, more);
		assert.equal(said(find(lifeOf(x), "booked")), "There is clinic today. It starts at ten to five in the afternoon.");
		assert.doesNotMatch(JSON.stringify([lifeOf(x), headlines(x), headlines({ ...x, now: at(29, 9) }), nextUp({ ...x, now: at(29, 9) }), lifeMore("life:late", x), lifeMore("life:week", x), lifeMore("life:tomorrow:2026-12-30", x)]), /Wren|Hollis/, file);
	}
	assert.deepEqual(lifeOf(l("* Off the air\n- =feeds/salon.org=\n* Bookings\n- =feeds/salon.org= :: clinic\n", "feeds/salon.org")), []);
	assert.deepEqual(lifeOf(l("", "areas/legal/x.org")), [], "nor is anything told of the law");
});

test("a clinic's or a bank's name says as much as its message, and marks in one hide nothing", () => {
	const from = (sender: string, rules?: Rules) => (find(lifeOf(lives([], { waiting: [waits({ sender })], ...(rules ? { rules } : {}) })), "msg")!.show as { from: string }).from;
	for (const name of ["Fernside Fertility Clinic", "Alberta Health Services", "Fernside Mental Health", "Moss Pharmacy", "Fern Dental", "TD Visa", "Royal Bank"]) assert.equal(from(name), "Somebody", name);
	for (const name of ["Priya", "Wren Hollis", "The Greenhouse", "Dr. Moss"]) assert.equal(from(name), name);
	assert.equal(from("Fern Dental", rulesOf("* Off the air\n- Money\n")), "Fern Dental", "unless health may be told");
	for (const text of ["The _biopsy_ came back, ring me.", "The *biopsy* came back, ring me.", "That _invoice_ is late."]) assert.equal(gistOf(text).trim(), "", text);
});

test("a sender whose name gives it away is somebody, in words, on the card and when more is asked for", async () => {
	const clinic = waits({ sender: "Fernside Cancer Clinic", conversation: "Fernside Cancer Clinic", source: "gmessages", text: "Please come at nine on Friday." }), l = lives([], { waiting: [clinic, waits()] });
	const cards = lifeOf(l), hers = cards.find((c) => c.title.startsWith("Priya"))!, seen: string[] = [];
	assert.doesNotMatch(JSON.stringify([cards, lifeMore(hers.key, l)]), /Fernside|Cancer/); assert.match(JSON.stringify(lifeMore(hers.key, l)), /Also waiting: Somebody/);
	const w = new Writer({ names: () => [], ask: async (_, __, card) => { seen.push(card); return "It can wait, they say."; } });
	const told = await w.deepen({ ...hers, ...lifeMore(hers.key, l), key: `more:${hers.key}`, facts: ["Priya is waiting to hear from you.", "The doctor rang too."] }, []);
	assert.doesNotMatch(JSON.stringify([told, seen]), /can wait, they say[^\]]*$|doctor/); assert.match(told[0]!.text, /Priya is waiting/);
	const { card } = await w.write({ ...hers, facts: [...hers.facts, "Moss is on a job for the same project right now, to print the invoice."] });
	assert.match(card.facts.join(" "), /Priya is waiting/); assert.doesNotMatch(JSON.stringify([card, seen]), /invoice/, "nor by a job that is for the same project");
});

test("what RADIO.org keeps off the air is kept off by the code", async () => {
	const rules = rulesOf("* How it sounds\n- Like the shipping forecast.\n* Off the air\n- money\n- =areas/party.org=\n- :surprise:\n- \"Project Walrus\"\n- The trip to the coast\n");
	const cards = lifeOf(lives([on(chore("a", "Buy balloons", { file: "areas/party.org" }), 29), on(chore("b", "Hide the cake", { tags: ["Surprise"] }), 29), on(chore("c", "Ring about project walrus"), 29), on(chore("d", "Oil the gate"), 29)], { rules }));
	assert.doesNotMatch(JSON.stringify(cards), /balloons|cake/);
	const seen: string[] = [], writer = new Writer({ names: () => [], rules: () => rules, ask: async (_, system) => { seen.push(system); return ""; } });
	const lines = await Promise.all(cards.map((c) => writer.write(c)));
	assert.doesNotMatch(JSON.stringify(lines), /walrus/i, "not in a line, nor in what the screen draws"); assert.match(JSON.stringify(lines), /Oil the gate/);
	assert.match(seen[0]!, /shipping forecast[\s\S]*Never touch on.*trip to the coast.*Project Walrus/);
	assert.equal(gistOf("The doctor rang.", rules).trim(), "The doctor rang.", "health was taken off the list");
	assert.equal(gistOf("You owe me ten.", rules).trim(), ""); assert.equal(gistOf("The door code is hunter22, keep it.", rules).trim(), "", "a secret never was on it");
	assert.equal(gistOf("Here it is. The password is hunter22. Use it twice. The gate is oiled.").trim(), "The gate is oiled.", "nor what stands beside one");
	assert.equal(sayable("Paint the walrus for Project Walrus", false, rules), ""); assert.equal(sayable("The walrus is painted", false, rules), "The walrus is painted");
	assert.equal(sayable("It went on the `credit` card.", false, rules), "", "marks do not hide it");
});

test("a graphic shows no more than may be said", async () => {
	const write = async (l: Lives, start: string) => (await new Writer({ names: () => [] }).write(find(lifeOf(l), start)!)).card.show;
	assert.deepEqual(await write(lives([on(task("s", "Swimming lesson"), 29, at(29, 16, 50))]), "soon"), { look: "clock", at: at(29, 16, 50), time: "16:50", what: "Swimming lesson" });
	assert.deepEqual(await write(lives([on(task("s", "Dinner with the Ferns"), 29, at(29, 18, 30)), on(task("k", "The password is hunter22"), 29, at(29, 19))]), "today"), { look: "list", rows: [{ when: "18:30", what: "Dinner with the Ferns" }] });
	assert.deepEqual(await write(lives([], { waiting: [waits()] }), "msg"), { look: "letter", from: "Priya", by: "on Slack", at: NOW - 2 * HOUR });
});
