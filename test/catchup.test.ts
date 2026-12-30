import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createCatchUp, groupChats, type Note, notesFrom, shutOf, type Chat } from "../src/catchup.ts";
import type { Mail } from "../src/mail.ts";
import { bumpOf, Desk, further } from "../src/radio-desk.ts";
import { dated, lifeMore, type Lives, lifeOf, noteId, reminders } from "../src/radio-life.ts";
import { asksFor, rulesOf, STRICT } from "../src/radio-rules.ts";
import { createRadio } from "../src/radio.ts";
import { type Ask, gistOf, sayable, Writer } from "../src/radio-script.ts";
import { tempDir, until } from "./helpers.ts";

const NOW = new Date(2026, 9, 14, 15, 0).getTime(), MINUTE = 60_000, HOUR = 60 * MINUTE;
const none = { agenda: { tasks: {}, days: [], overdue: [] }, agents: { workers: [], hosts: [] }, jobs: [], waiting: [], since: NOW - HOUR, now: NOW } as unknown as Lives;
const chat = (lines: Chat["lines"], more: Partial<Chat> = {}): Chat => ({ key: "aaaa", source: "telegram", label: "Fernside family", lines, ...more });
const says = (who: string, text: string, ago: number) => ({ who, text, at: NOW - ago * MINUTE });
const card = (l: Partial<Lives>, kind = "chat") => lifeOf({ ...none, ...l }).filter((c) => c.key.startsWith(`life:${kind}:`));

test("a group chat is what others wrote since the listener last did, by name, from the days Recall keeps", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const root = join(tmp.dir, "archive"), put = (replay: string, file: string, rows: object[]) => { const at = join(tmp.dir, "replays", replay, file); mkdirSync(join(at, ".."), { recursive: true }); writeFileSync(at, `${rows.map((r) => JSON.stringify(r)).join("\n")}\nnot json\n`); };
	const event = (id: string, minutes: number, more: object = {}) => ({ event_id: id, kind: "message", source: "telegram", conversation_id: "c1", conversation_label: "Fernside family", sender_identity_id: "p", text: id, timestamp: new Date(NOW - minutes * MINUTE).toISOString(), tags: ["group"], ...more });
	const today = "data/normalized/2026/2026-10-14.jsonl", yesterday = "data/normalized/2026/2026-10-13.jsonl";
	put("telegram", yesterday, [event("before", 26 * 60), event("mine", 25 * 60, { tags: ["group", "from_me"] })]);
	put("telegram", today, [event("late", 20, { sender_identity_id: "a" }), event("early", 90), event("dot", 50, { sender_identity_id: "d" }), event("thumb", 10, { tags: ["group", "reaction"] }), event("alone", 5, { conversation_id: "c2", tags: ["direct"] }), event("robot", 4, { conversation_id: "c2", tags: ["direct", "automated"] }), event("call", 5, { kind: "call" })]);
	put("telegram-history", today, [event("early", 90)]);
	mkdirSync(join(root, "data/state"), { recursive: true });
	const db = new DatabaseSync(join(root, "data/state/recall.sqlite3"));
	db.exec("create table persons (person_id, display_name); create table identities (identity_id, person_id); insert into persons values ('1', 'Dot Hill'); insert into identities values ('p', null), ('d', '1')");
	db.close();
	put("telegram", "data/state/rebuild/identity-labels.jsonl", [{ identity_id: "p", labels: ["555123", "priya_h", "Priya Hill"] }, { identity_id: "a", labels: ["+1 555 0100", "BlueBubbles phone"] }, { identity_id: "d", labels: ["Dotty H"] }]);
	put("texts", today, [event("seen", 60, { conversation_id: "c3" }), event("liked", 30, { conversation_id: "c3", tags: ["group", "from_me", "reaction"] })]);
	const got = await groupChats(root, NOW);
	assert.deepEqual(got.map((c) => [c.source, c.label, c.lines.map((l) => [l.who, l.text]), c.mine]), [["telegram", "Fernside family", [["Priya Hill", "early"], ["Dot Hill", "dot"], ["", "late"]], NOW - 25 * HOUR]]);
	assert.deepEqual(await groupChats(join(tmp.dir, "nowhere", "archive"), NOW), []);
	// For a reminder everything counts: what they have seen, what they wrote, and what was said to them alone.
	assert.deepEqual((await notesFrom(root, NOW)).map((n) => [n.text, n.who, n.mine, n.direct]), [["before", "Priya Hill", undefined, undefined], ["mine", "Priya Hill", true, undefined], ["early", "Priya Hill", undefined, undefined], ["seen", "Priya Hill", undefined, undefined], ["dot", "Dot Hill", undefined, undefined], ["late", "", undefined, undefined], ["alone", "Priya Hill", undefined, true]]);
	const both = await createCatchUp({ root, read: async (from) => { assert.equal(from.getTime(), NOW - 72 * HOUR); return { people: [{ account: "home", from: "Dot", address: "dot@example.com", subject: "The lease", at: NOW - 30 * HOUR }], automated: [], bulk: 0 }; }, warn: (e) => { throw e; } })(NOW);
	assert.deepEqual([both.notes![0]!.text, both.notes![0]!.source, both.notes!.length, both.post], ["The lease", "email", 8, undefined]);
	const warned: Error[] = [], from = createCatchUp({ root, mail: async () => { throw new Error("locked"); }, warn: (e) => warned.push(e) });
	assert.deepEqual([(await from(NOW)).chats.length, (await from(NOW)).post, warned.length], [1, undefined, 2]);
});

const sled = { shows: "Two children on a sled in the snow.", people: ["Dot Hill", "Fern Hill"], place: "Fernside" };
test("a picture in a message is what it shows, who the photo library names in it and where, from Recall's notes on it", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const root = join(tmp.dir, "archive"), put = (replay: string, rows: object[]) => { const at = join(tmp.dir, "replays", replay, "data/normalized/2026/2026-10-14.jsonl"); mkdirSync(join(at, ".."), { recursive: true }); writeFileSync(at, rows.map((r) => JSON.stringify(r)).join("\n")); };
	const event = (id: string, minutes: number, more: object = {}) => ({ event_id: id, kind: "message", source: "bluebubbles", conversation_id: "c1", conversation_label: "Fernside family", text: "", timestamp: new Date(NOW - minutes * MINUTE).toISOString(), tags: ["group"], artifact_ids: ["x"], ...more });
	const photo = (of: string, text: string, more: object = {}) => ({ event_id: `photo-${of}`, kind: "photo", source: "message-photo", text, timestamp: new Date(NOW).toISOString(), tags: ["photo"], raw_fragment: { parent_event_id: of, ...more } });
	put("texts", [event("a", 90), event("b", 80, { text: "Look at this" }), event("c", 70), event("d", 60, { source: "telegram", tags: ["group", "animation"] }), event("e", 50, { source: "telegram", tags: ["group", "photo"] })]);
	assert.deepEqual((await groupChats(root, NOW)).flatMap((c) => c.lines.map((l) => l.blank)).filter(Boolean), [], "without a describer nothing is waited for");
	put("photos", [photo("a", "Photo sent in Fernside family. Taken 2026-10-14 13:30 local time in Fernside, Alberta, Canada. Shows (described by a local model): The photo shows two children on a sled.", { place: "Fernside, Alberta, Canada", people: ["Dot Hill"] }), photo("b", "Photo sent in Fernside family. Taken 2026-10-14 13:40 local time.")]);
	const lines = (await groupChats(root, NOW)).flatMap((c) => c.lines).sort((x, y) => x.at - y.at);
	assert.deepEqual(lines.map((l) => [l.text, l.seen, l.blank]), [["", { shows: "two children on a sled.", people: ["Dot Hill"], place: "Fernside" }, undefined], ["Look at this", { people: [] }, undefined], ["", undefined, true], ["", undefined, undefined], ["", undefined, true]]);
	assert.deepEqual((await notesFrom(root, NOW)).map((n) => n.seen?.people ?? n.blank), [["Dot Hill"], [], true, true]);
});

test("June tells what a picture shows, and only who the card names in it", async () => {
	const lines = [{ ...says("Priya Hill", "", 50), seen: sled }, { ...says("Alex", "The new shed", 40), seen: { people: [] } }], [c] = card({ missed: { chats: [chat(lines)] } });
	assert.deepEqual(c!.facts.slice(1, 3), ["Those writing: Priya Hill and Alex.", "One picture came with them."]);
	assert.equal(c!.message, "Priya Hill sent a picture. It shows: Two children on a sled in the snow. In it: Dot and Fern. Taken in Fernside. Alex wrote: The new shed.");
	const off = (rules: string) => card({ rules: rulesOf(rules), missed: { chats: [chat(lines)] } })[0]!;
	assert.equal(off("* Off the air\n- photos\n").message, "Alex wrote: The new shed.");
	assert.match(off("* Off the air\n- =x/=\n* Places\n- Fernside :: around home\n").message!, /In it: Dot and Fern\. Taken around home\./);
	assert.match(off("* Off the air\n- photos\n").facts.join(" "), /One of them is a picture or the like, without words/);
	assert.doesNotMatch(off("* Off the air\n- \"Dot\"\n").message ?? "", /Dot/);
	const of = (l: object) => card({ missed: { chats: [chat([{ ...says("Priya", "", 50), ...l }])] } })[0]!.message;
	assert.equal(of({ seen: { ...sled, shows: "A naked man in a sauna." } }), "Priya sent a picture. It shows: What it shows is not known. In it: Dot and Fern. Taken in Fernside.");
	assert.equal(of({ seen: sled, shut: true }), undefined);
	// Ten at once are three to tell of.
	const album = card({ missed: { chats: [chat(Array.from({ length: 10 }, (_, i) => ({ ...says("Priya", "", 50 - i), seen: { shows: `Sled number ${"abcdefghij"[i]}.`, people: [] } })))] } })[0]!;
	assert.equal(album.message!.match(/sent a picture/g)!.length, 3);
	assert.ok(album.facts.includes("Ten pictures came with them."), album.facts.join());
	const told: string[] = [], writer = (line: string) => new Writer({ names: () => [], ask: async (_role, _system, words) => { told.push(words); return line; } });
	assert.equal((await writer("Priya's sent the family a picture of Dot and Fern on a sled, out in Fernside.").write(c!)).lines.length, 1);
	assert.match(told.join(), /Two children on a sled/);
	// What it shows are nobody's words, unlike what was written beside it.
	const beside = card({ missed: { chats: [chat([{ ...says("Priya", "", 50), seen: sled }, says("Alex", "The new shed will need a door by Sunday", 40)])] } })[0]!;
	for (const [line, n] of [["Priya's sent two children on a sled in the snow, over in Fernside.", 1], ["Alex says the new shed will need a door by Sunday.", 0]] as const) assert.equal((await writer(line).write(beside)).lines.some((l) => l.text === line), n === 1, line);
	assert.equal((await writer("Priya's sent a picture of a sled. \u041f\u0440\u0438\u0432\u0435\u0442").write(c!)).lines.some((l) => /\p{Script=Cyrillic}/u.test(l.text)), false, "a stray word of another alphabet");
	assert.doesNotMatch((await writer("Priya's sent a picture of Wren on a sled.").write(c!)).lines.map((l) => l.text).join(" "), /Wren/, "a guess at who is in it");
});

test("a new picture is given time to be described, and what came before it is told meanwhile", () => {
	const at = (ago: number, more: object = {}) => ({ ...says("Priya", "", ago), blank: true as const, ...more }), told = (lines: Chat["lines"], l: Partial<Lives> = {}) => card({ missed: { chats: [chat(lines)] }, ...l });
	assert.deepEqual(told([at(10)]), []);
	const [c] = told([says("Alex", "Ten at the rink.", 20), at(10), says("Alex", "Ha!", 5)]);
	assert.equal(c!.message, "Alex wrote: Ten at the rink.");
	const heard = new Map([[c!.key, NOW]]);
	assert.equal(told([says("Alex", "Ten at the rink.", 20), { ...says("Priya", "", 10), seen: sled }, says("Alex", "Ha!", 5)], { told: heard })[0]!.message, "Priya sent a picture. It shows: Two children on a sled in the snow. In it: Dot and Fern. Taken in Fernside. Alex wrote: Ha!");
	assert.match(told([at(40)])[0]!.facts.join(" "), /One of them is a picture or the like/);
	assert.equal(told([at(10, { text: "Look!" })])[0]!.message, "Priya wrote: Look!");
});

test("one who waits for an answer to a picture is told of with what it shows, and a reminder has it beside the words", () => {
	const waits = { source: "telegram", conversation: "Priya", direct: true, reason: "direct", sender: "Priya", timestamp: new Date(NOW - 20 * MINUTE).toISOString(), text: "", unanswered: 1, evidence: null, message_id: null } as unknown as Lives["waiting"][number];
	const pic = (more: Partial<Note> = {}): Note => ({ talk: "p", source: "telegram", label: "Priya", direct: true, who: "Priya", text: "", at: NOW - 20 * MINUTE, seen: sled, ...more });
	const of = (notes: Note[]) => card({ waiting: [waits], missed: { chats: [], notes } }, "msg")[0]!;
	assert.equal(of([pic()]).message, "They sent a picture. It shows: Two children on a sled in the snow. In it: Dot and Fern. Taken in Fernside.");
	assert.doesNotMatch(of([pic()]).facts.join(" "), /no words/);
	assert.match(lifeMore(of([pic()]).key, { ...none, waiting: [waits], missed: { chats: [], notes: [pic()] } }).message!, /Two children/);
	for (const other of [pic({ label: "Alex" }), pic({ mine: true }), pic({ shut: true }), pic({ at: NOW - 5 * HOUR })]) assert.match(of([other]).facts.join(" "), /no words/);
	assert.deepEqual(card({ waiting: [waits], missed: { chats: [], notes: [pic({ seen: undefined, blank: true })] } }, "msg"), [], "it is given time to be described");
	assert.equal(card({ now: NOW + 20 * MINUTE, waiting: [waits], missed: { chats: [], notes: [pic({ seen: undefined, blank: true })] } }, "msg").length, 1);
	const words = pic({ text: "Bring the sleds on Saturday", at: NOW - 20 * HOUR }), alone = pic({ at: NOW - 20 * HOUR + MINUTE }), l = { ...none, missed: { chats: [], notes: [words, alone] } };
	assert.deepEqual(reminders(l).map((r) => r.wrote), ["Bring the sleds on Saturday"]);
	assert.equal(lifeOf({ ...l, picked: new Set([noteId(words)]) }).find((c) => c.key.startsWith("life:again:"))!.message!.match(/sent a picture/g)!.length, 2);
	const close = pic({ text: "I am naked in it", at: NOW - 20 * HOUR + 2 * MINUTE }), beside = { ...none, missed: { chats: [], notes: [words, alone, close] } };
	assert.equal(lifeOf({ ...beside, picked: new Set([noteId(words)]) }).find((c) => c.key.startsWith("life:again:"))!.message!.match(/sent a picture/g)!.length, 1);
});

test("a catch-up names the chat and who wrote, each message stays with its writer, and what is off the air is left out", () => {
	const [c] = card({ missed: { chats: [chat([says("Priya Hill", "My rent went up. Skating on Saturday at ten?", 50), says("", "I can bring the sleds", 40), says("Alex", "Grandpa is in hospital.", 30), says("Alex", "", 20), says("Dr. Moss Clinic", "See https://example.com/x", 10)])] } });
	assert.deepEqual(c!.facts, ["There are five new messages in the Fernside family chat, on Telegram, in the last two days.", "Those writing: Priya Hill and Alex.", "One of them is a picture or the like, without words.", "The last came about ten minutes ago."]);
	assert.equal(c!.message, "Priya Hill wrote: Skating on Saturday at ten? Somebody wrote: I can bring the sleds. Somebody wrote: See.");
	assert.deepEqual(card({ missed: { chats: [chat([says("Alex", "hi", 5)], { label: "Fernside Fertility" })] } }), []);
	assert.deepEqual(card({ rules: rulesOf("* Off the air\n- \"Fernside\"\n"), missed: { chats: [chat([says("Alex", "hi", 5)])] } }), []);
	assert.match(card({ missed: { chats: [chat([says("Alex", "hi", 5)], { label: "+1 555 0100, +1 555 0101", source: "bluebubbles" })] } })[0]!.facts[0]!, /^There is one new message in a group chat, by text,/);
	const named = (label: string, source = "slack") => card({ missed: { chats: [chat([says("Alex", "hi", 5)], { label, source })] } })[0]!.title;
	assert.deepEqual(["#shop-floor", "mpdm-alex--priya--moss-1", "Alex Moss, Priya Hill, Dot"].map((l) => named(l)), ["What has been going on in the shop floor channel", "What has been going on in a group chat", "What has been going on in a group chat"]);
	// The one that waits for an answer is told as that.
	assert.deepEqual(card({ missed: { chats: [chat([says("Alex", "hi", 5)])] }, waiting: [{ source: "telegram", conversation: "Fernside family", direct: false, reason: "mention", sender: "Alex", timestamp: new Date(NOW).toISOString(), text: "hi", unanswered: 1, evidence: null, message_id: null }] }), []);
});

test("what was told of a chat is not told again, what came since is, and more goes over all of it", () => {
	const lines = [says("Priya", "Skating on Saturday?", 90), says("Alex", "Ten at the rink.", 80)], desk = new Desk(), at = (l: Chat["lines"], now = NOW): Partial<Lives> => ({ missed: { chats: [chat(l)] }, told: desk.told, now });
	const first = card(at(lines))[0]!; desk.tell(first, NOW);
	assert.deepEqual(card(at(lines)), []);
	// It came in late, and was written before that was told.
	const late = [...lines, says("Moss", "I have skates to lend.", 70)], next = card(at(late))[0]!;
	assert.match(next.facts[0]!, /one new message in the Fernside family chat, on Telegram, since you last heard of it here/);
	assert.equal(next.message, "Moss wrote: I have skates to lend.");
	const due = (now: number) => { desk.scan([], now, lifeOf({ ...none, ...at(late, now) })); return desk.deck(now).some((c) => c.key === next.key); };
	assert.deepEqual([due(NOW + 30 * MINUTE), due(NOW + 61 * MINUTE)], [false, true], "not at every line");
	assert.match(lifeMore(first.key, { ...none, ...at(late) }).message!, /Skating on Saturday\? Alex wrote: Ten at the rink\. Moss wrote:/);
	desk.untell(first.key);
	assert.match(card(at(lines))[0]!.message!, /Skating/, "let go before it was heard");
});

test("unread mail from people is told by who and what about, and the rest is a number", () => {
	const mail = (from: string, subject: string, ago: number, known?: true): Mail => ({ account: "home", from, address: "a@example.com", subject, at: NOW - ago * MINUTE, ...(known ? { known } : {}) });
	const missed = { chats: [], post: { people: [mail("Priya Hill", "Snacks for Friday", 60, true), mail("Abbott Dental", "Your cleaning", 50), mail("The Tea Shop", "Invoice overdue", 40)], rest: 31 } };
	const [c] = card({ missed }, "mail");
	assert.deepEqual(c!.facts, ["Three emails are unread since yesterday, newsletters aside.", "From people you know: Priya Hill.", "From others: The Tea Shop.", "Another 31 came from newsletters and machines."]);
	assert.equal(c!.message!.includes("Invoice"), false);
	assert.match(c!.message!, /^Priya Hill wrote: Subject, Snacks for Friday\. Somebody wrote: Subject, Your cleaning\.$/);
	assert.deepEqual(c!.show, { look: "list", rows: [{ when: "Priya Hill", what: "Snacks for Friday" }, { when: "The Tea Shop", what: "An email" }, { when: "Somebody", what: "Your cleaning" }] });
	assert.deepEqual(card({ missed, told: new Map([[c!.key, NOW]]) }, "mail"), []);
	assert.deepEqual(card({ missed: { chats: [], post: { people: [], rest: 9 } } }, "mail"), []);
});

test("June tells a catch-up from what they wrote, reads none of it out and says of nobody that they can wait", async () => {
	const [c] = card({ missed: { chats: [chat([says("Priya", "Shall we all go skating on Saturday at ten?", 50), says("Alex", "I can bring four pairs of skates and a flask", 40)])] } });
	const tell = async (line: string) => { let seen = "", system = ""; const ask: Ask = async (_, s, words) => { system = s; seen = words; return line; }; const { lines } = await new Writer({ ask, names: () => [], rules: () => STRICT }).write(c!); return { seen, system, said: lines.map((l) => l.text).join(" ") }; };
	const good = await tell("The Fernside lot are off skating on Saturday, and Alex is bringing the skates. Priya's asking if you'll come.");
	assert.match(good.said, /off skating on Saturday/);
	assert.match(good.seen, /"catch-up"/); assert.match(good.seen, /Priya wrote: Shall we all go/); assert.match(good.system, /A "catch-up" is a group chat/);
	for (const bad of ["Priya said: shall we all go skating on Saturday at ten?", "Skating's on Saturday, and it needs no answer.", "Skating with Wren on Saturday."]) assert.match((await tell(bad)).said, /^There are two new messages/, bad);
});

test("a service that went down is news once, and in a lull she looks at the forecast, the machines and the rest", () => {
	const service = (name: string, status: string, detail = "Fine") => ({ name, status, detail, at: NOW, until: NOW + HOUR });
	const agents = (...services: object[]) => ({ workers: [], hosts: [], services, fleet: { at: NOW, hosts: [{ host: "oak", uptime: 19 * 86_400, online: true }, { host: "elm", uptime: 3 * 3600, online: true }, { host: "ash", online: false, seenAt: NOW - 2 * 24 * HOUR }] } }) as unknown as Lives["agents"];
	const ill = agents(service("Mail", "down", "Last sync failed · data may lag"), service("Speech", "idle"), service("Photos", "unknown"));
	const desk = new Desk([], true); desk.scan([], NOW, lifeOf({ ...none, agents: ill }));
	const news = desk.take()!; assert.deepEqual([news.key, news.facts], ["life:down:mail", ["Mail is down: Last sync failed, data may lag."]]);
	desk.tell(news, NOW); desk.scan([], NOW + HOUR / 2, lifeOf({ ...none, now: NOW + HOUR / 2, agents: ill })); assert.equal(desk.take(), undefined);
	const day = (date: string, more: object = {}) => ({ date, condition: "snowy", high: -2, low: -9.4, precipitation: 60, ...more });
	const ahead = { days: [day("2026-10-14", { precipitation: 0, condition: "sunny", high: 0, low: -5 }), day("2026-10-15"), day("2026-10-16")], sun: { up: true, rising: NOW, setting: new Date(2026, 9, 14, 18, 40).getTime() } };
	const look = (key: string, a = ill, now = NOW) => desk.look({ key, kind: "aside", title: "", facts: [], at: now }, { agenda: none.agenda, agents: a, jobs: [], ahead, now });
	assert.deepEqual(look("forecast").facts, ["Today: sunny, a high of zero, a low of minus five.", "Tomorrow: snowing, a high of minus two, a low of minus nine.", "Tomorrow there is a 60 percent chance of rain or snow.", "The sun goes down at 20 to seven in the evening."]);
	assert.match(look("forecast", ill, NOW + 5 * HOUR).facts[0]!, /^Tomorrow/);
	assert.deepEqual(look("machines").facts, ["Oak has been running the longest without a restart, 19 days.", "Elm was started last, three hours ago.", "Not to be reached just now: Ash."]);
	assert.deepEqual(look("services").facts, ["One of two services are well.", "Mail is down: Last sync failed, data may lag."]);
	assert.deepEqual(look("services", agents(service("Mail", "healthy"), service("Speech", "idle"), service("Photos", "healthy"))).facts, ["All three services are well.", "That is Mail, Speech and Photos."]);
	assert.deepEqual(look("services", agents()).facts, []);
	assert.match(further("forecast", { agenda: none.agenda, agents: ill, jobs: [], ahead, now: NOW }).join(" "), /On Friday: snowing/);
	assert.deepEqual(new Desk([], true).look({ key: "forecast", kind: "aside", title: "", facts: [], at: NOW }, { agenda: none.agenda, agents: ill, jobs: [], now: NOW }).facts, []);
});

test("a day in a message is the one its writer meant", () => {
	const at = (days: number) => NOW - days * 24 * HOUR, say = "Zoo tomorrow, not today. Call me tonight, as you said yesterday morning.";
	assert.equal(dated(say, NOW - HOUR, NOW), say);
	assert.equal(dated(say, at(1), NOW), "Zoo today, not yesterday. Call me last night, as you said on Monday morning.");
	assert.equal(dated("Tomorrow afternoon, or this evening?", at(2), NOW), "yesterday afternoon, or on Monday evening?");
	const [c] = card({ missed: { chats: [chat([{ who: "Alex", text: "The zoo tomorrow!", at: at(1) }])] } });
	assert.equal(c!.message, "Alex wrote: The zoo today!");
});

test("the answer to who asks for a password is not told, whoever asked, however plain it looks", async (t) => {
	const texts = (...words: string[]) => shutOf(words).map((is, i) => (is ? "" : words[i])).filter(Boolean);
	assert.deepEqual(texts("Skating on Saturday?", "Ten it is then.", "What is the wifi password at the cabin?", "Bluebird42", "Thanks!", "See you all there."), ["Skating on Saturday?"]);
	assert.deepEqual(texts("What's the garage code again?", "one sec", "hang on a minute, I am driving", "let me look for it now", "Bring the sleds on Saturday, would you?", "four eight two one"), ["Bring the sleds on Saturday, would you?"]);
	assert.deepEqual(texts("Skating on Saturday?", "Ten."), ["Skating on Saturday?", "Ten."]);
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const event = (id: string, minutes: number, more: object = {}) => ({ event_id: id, kind: "message", source: "slack", conversation_id: "c", conversation_label: "Shed", text: id, timestamp: new Date(NOW - minutes * MINUTE).toISOString(), tags: ["group"], ...more });
	const file = join(tmp.dir, "replays/slack/data/normalized/2026/2026-10-14.jsonl"); mkdirSync(join(file, ".."), { recursive: true });
	const put = (...rows: object[]) => writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n")), read = () => groupChats(join(tmp.dir, "archive"), NOW);
	// The user's own question is not among what they missed, but what comes after is its answer.
	put(event("What is the door code?", 30, { tags: ["group", "from_me"] }), event("quarter to one", 20));
	assert.deepEqual((await read())[0]!.lines.map((l) => [l.text, l.shut]), [["quarter to one", true]]);
	assert.equal(card({ missed: { chats: await read() } })[0]!.message, undefined);
	// Recall marks what the user has put a thumb to, and has no word of theirs for it.
	put(event("The sleds are here.", 30, { tags: ["group", "acknowledged"] }));
	assert.deepEqual(await read(), []);
	put(event("The sleds are here.", 30, { tags: ["group", "acknowledged"] }), event("And the skates.", 10));
	assert.deepEqual((await read())[0]!.lines.map((l) => l.text), ["And the skates."]);
	// Between two people it is the same.
	const asked = (words: string): Lives["waiting"] => [{ source: "telegram", conversation: "Priya", direct: true, reason: "question", sender: "Priya", timestamp: new Date(NOW).toISOString(), text: "bluebird is what it is", unanswered: 1, context: [{ from_me: true, reaction: false, sender: "Me", text: words, timestamp: new Date(NOW - MINUTE).toISOString() }] }] as never;
	const from = (words: string) => lifeOf({ ...none, waiting: asked(words) }).find((c) => c.key.startsWith("life:msg"))!;
	assert.equal(from("Which password was it?").message, undefined); assert.doesNotMatch(from("Which password was it?").facts.join(" "), /no words/);
	assert.match(from("Which bird was it?").message!, /bluebird/);
	assert.deepEqual(["It is Bluebird42.", "Try four eight two one."].map((x) => gistOf(x)), ["", ""]);
});

test("where money may be spoken of a bill is news without its sum, and where it may not nothing is said of it", () => {
	const on = rulesOf("* Off the air\n- =:private:=\n"), off = rulesOf("* Off the air\n- Money\n");
	const texts = ["The card bill is due on Monday, $1,243.18.", "A refund of $500 came in.", "You owe $48.50 for the skates.", "$20k went to the shed."];
	assert.deepEqual(texts.map((t) => gistOf(t, on)), ["The card bill is due on Monday.", "A refund came in.", "You owe some money for the skates.", "Some money went to the shed."]);
	assert.deepEqual(texts.map((t) => sayable(t, false, on)), texts.map((t) => gistOf(t, on)));
	assert.deepEqual([...texts.map((t) => gistOf(t, off)), sayable(texts[0]!, false, off)], ["", "", "", "", ""]);
});

test("signs in a message never take its neighbour's name or words", () => {
	const [c] = card({ missed: { chats: [chat([says("Priya", "Love you all <3", 30), says("Alex", "I crashed the sled.", 20), says("Dot", "go home -> then call me", 10)])] } });
	assert.equal(c!.message, "Priya wrote: Love you all 3. Alex wrote: I crashed the sled. Dot wrote: go home - then call me.");
	assert.equal(gistOf(c!.message!), c!.message);
	assert.equal(gistOf("Ask <@U0123> or <https://shed.example|the page> now"), "Ask or now");
});

test("more on a visit to a person's own job or on a service that is down is nothing of today's calendar", () => {
	const l = { ...none, agenda: { tasks: { h: { key: "h", title: "Haircut", tags: [], file: "calendar/family.org", project: "Family", path: [] } }, days: [{ date: "2026-10-14", entries: [{ task: "h", type: "timestamp", date: "2026-10-14", at: NOW + 3 * HOUR }] }], overdue: [] } } as unknown as Lives;
	assert.match(lifeMore("life:today:2026-10-14", l).facts!.join(), /Haircut/);
	for (const key of ["life:work:gate", "life:down:mail"]) assert.deepEqual(lifeMore(key, l).facts, [], key);
});

test("ordinary talk of code, pins and logins empties neither a chat, a message nor the notes", () => {
	const chatter = ["The code review for the menu is up", "Client wants the launch moved to Thursday afternoon", "Launch call is 3 pm Thursday", "ok", "I pinned the plan", "The login page looks better", "The secret is butter"];
	assert.deepEqual(shutOf(chatter), chatter.map(() => false));
	assert.deepEqual(["door code?", "what's the pin", "The combination for the shed door", "pass phrase", "wifi key", "The code is 4417"].map((t) => shutOf([t])[0]), [true, true, true, true, true, true]);
	const long = ["What is the gate code?", ...Array.from({ length: 12 }, () => "See you there then, at ten or so."), "Yes!"];
	assert.deepEqual(shutOf(long).map((is, i) => (is ? i : -1)).filter((i) => i >= 0), [0, 1, 2, 3], "and it does not last for days");
	assert.deepEqual(["Got a new iPhone15 today. It is lovely. Come see.", "Bus leaves at 6:07, 7:05 and 8:10."].map((x) => gistOf(x)), ["Got a new i Phone15 today. It is lovely. Come see.", "Bus leaves at six oh seven, seven oh five and ten past eight."]);
	for (const t of ["Are you free 11/11 for dinner?", "Party is 12/12 at our place.", "The recital is 7/7."]) assert.doesNotMatch(gistOf(t), /\ball\b/, t);
	// A name with a number or a picture in it is still whose words they are.
	const [c] = card({ missed: { chats: [chat([says("Mike 2", "Practice moved to Tuesday", 9), says("Ana 🏒", "I can bring snacks", 5)])] } });
	assert.match(c!.message!, /^Mike 2 wrote: Practice moved to Tuesday\. Ana .*wrote: I can bring snacks\.$/u);
	const many = card({ missed: { chats: [chat(Array.from({ length: 24 }, (_, i) => says("Priya", `Word ${"on and on ".repeat(30)}`, 50 - i)))] } })[0]!.message!;
	assert.ok(many.length < 3000 && many.startsWith("Priya wrote: Word"));
});

test("a bare code, login or wifi asked for or given is a secret, and talk of work on one is not", () => {
	for (const ask of ["Can you send me the code?","What's the wifi?","netflix login?","Do you have the combination to the shed?","What code do I use for the lockbox?","lockbox code?","need the pin for the tablet","PIN please","what are the login details","What's the wifi at the cabin?","what's the wifi? mine is down","can you text me the code, the button is stuck","what's the wifi? internet is not working","do you have the wifi, need to test something","whats the pin","hey what is the code again","anyone know the combo?","remind me of the login","What was the gate code","code?","Could you share the login for the streaming thing?","send wifi plz","Do we have the wifi there?","what's your pin number","I forgot the wifi, can you send it? what's the wifi"]) { assert.equal(asksFor(ask), true, ask); assert.deepEqual(shutOf([ask, "maple river boathouse"]), [true, true], ask); }
	for (const talk of ["Can you review the code?","I pushed the code for the menu","Is the login page better?","The wifi is down again","The code is ready","The code is up for review","Is the wifi working?","The code review for the menu is up","text me when the code is done","Is the code ready?","I need to push the code tonight","Did you fix the login?","What changed in the code base?","I pinned the plan","Who has the login page open?","We need to finish the code","What is the code review about?","Dinner at six then?","tell Wren the code works","The code is passing now"]) { assert.equal(asksFor(talk), false, talk); assert.deepEqual(shutOf([talk, "Launch is on Thursday"]), [false, false], talk); }
	for (const given of ["The cabin wifi is bluebird42 by the way.","The wifi is Maple2024 at the cabin okay.","wifi: maple river","The code for the shed is maple river.","The wifi is now walrus","The code is just walrus","The wifi is fast-otter-lamp","The wifi is new-orleans-9","The pin is four seven two nine.","The combo is left nine right four.","Login: priya / walrus","The code is walrus.","try Maple2024 at the cabin okay then","the wifi's walrus lamp","The combination to the shed is walrus."]) assert.equal(gistOf(given), "", given);
	for (const told of ["The login is failing for everyone on the staging site.","Fixed it: the login was redirecting to the wrong page.","The code is complete and all tests pass.","The wifi is acting up.","The wifi is spotty.","The code is passing.","The code was refactored.","The wifi is down again.","The code is ready.","Added base64 decoding to the attachment parser.","The checksum is now sha256 for every release file.","I will bring the pins for the board.","Work on the login is nearly done."]) assert.notEqual(gistOf(told), "", told);
	// One given away says nothing of the next line.
	assert.deepEqual(shutOf(["The wifi is maple river", "Dinner at six then?"]), [true, false]);
	assert.equal(gistOf("The wifi is down again. The code is ready."), "The wifi is down again. The code is ready.");
	// What only stands in a link or an address is no secret of its neighbours'.
	assert.equal(gistOf("Look at this! https://example.com/photo2024 So good."), "Look at this! So good.");
	assert.match(gistOf("Mail lina2019@example.com. Then come over."), /Then come over\.$/);
	for (const long of ["the wifi is ", "code for ", "send ", "wifi at a b "]) { const at = performance.now(); gistOf(long.repeat(500)); asksFor(long.repeat(500)); assert.ok(performance.now() - at < 500, long); }
});

test("sums of money go without breaking what is said, and hide no password", () => {
	const on = rulesOf("* Off the air\n- =:private:=\n");
	assert.deepEqual(["I will not pay, $500 is too much.", "He would trade it for $500 and a bike.", "We went up, $50 a month from May.", "Budget is C$500.", "It is $1,500/month from May.", "I owe you 85 dollars.", "It costs 85$ each.", "Somewhere from $500 to $600.", "It is $50-60 a seat.", "A $20-an-hour job."].map((t) => gistOf(t, on)),
		["I will not pay, some money is too much.", "He would trade it for some money and a bike.", "We went up, some money a month from May.", "Budget is some money.", "It is some money a month from May.", "I owe you some money.", "It costs some money each.", "Somewhere from some money.", "It is some money a seat.", "Some money an-hour job."]);
	assert.equal(gistOf("try Blue$42fish!9 on that one please", on), "");
	assert.equal(sayable("Moved the bill to account 88213.", false, on), "Moved the bill to account.");
	assert.deepEqual(["The card 1000 people used.", "The policy 2026 changes.", "The card ending 4520 is paid."].map((t) => sayable(t, false, on)), ["The card 1000 people used.", "The policy 2026 changes.", "The card is paid."]);
});

const note = (talk: string, who: string, text: string, hours: number, more: Partial<Note> = {}): Note => ({ talk, source: "telegram", label: "Fernside family", who, text, at: NOW - hours * HOUR, ...more });
const mine = { mine: true as const }, alone = { direct: true as const, label: "Dot Hill" };
const SLED = [note("t1", "Dot Hill", "Can you bring the sled on Friday?", 27, alone), note("t1", "Alex", "Yes, I'll bring it.", 26.9, { ...alone, ...mine })];

test("a reminder may come of anything said in the last days, but of nothing new, waiting, about to be told, secret, intimate or off the air", () => {
	const ids = (notes: Note[], more: Partial<Lives> = {}) => reminders({ ...none, ...more, missed: { chats: [], notes, ...more.missed } }).filter((n) => n.id !== undefined).map((n) => n.wrote), all = (notes: Note[], more: Partial<Lives> = {}) => reminders({ ...none, ...more, missed: { chats: [], notes } }).map((n) => n.wrote);
	assert.deepEqual(reminders({ ...none, missed: { chats: [], notes: SLED } }), [{ id: noteId(SLED[0]!), when: "Tuesday, noon", where: "with Dot Hill", who: "Dot Hill", wrote: "Can you bring the sled on Friday?" }, { id: noteId(SLED[1]!), when: "Tuesday, five past twelve in the afternoon", where: "with Dot Hill", who: "the listener", wrote: "Yes, I'll bring it." }]);
	// The newest are there to judge by, and cannot be picked.
	const fresh = note("t1", "Dot Hill", "Never mind the sled.", 1, alone);
	assert.deepEqual([ids([...SLED, fresh]).length, all([...SLED, fresh]).length], [2, 3]);
	assert.deepEqual(ids(SLED, { waiting: [{ source: "telegram", conversation: "Dot Hill", direct: true, reason: "direct", sender: "Dot Hill", timestamp: new Date(NOW).toISOString(), text: "?", unanswered: 1, evidence: null, message_id: null }] }), []);
	const lot = note("t2", "Priya", "Skating at ten on Saturday.", 20), untold = { chats: [chat([{ who: "Priya", text: lot.text, at: lot.at }], { key: "t2" })], notes: [lot] };
	assert.deepEqual(ids([lot], { missed: untold }), [], "the catch-up tells it first");
	const told = (ago: number) => new Map([[`life:chat:t2:${lot.at}`, NOW - ago * HOUR], ["life:chat:t2", NOW - ago * HOUR]]);
	assert.deepEqual([ids([lot], { missed: untold, told: told(2) }), ids([lot], { missed: untold, told: told(8) })], [[], [lot.text]]);
	assert.deepEqual(ids(SLED, { told: new Map([[`life:again:t1:${NOW - 26 * HOUR}`, NOW]]) }), [], "one talk is one reminder");
	assert.deepEqual(all([note("t3", "Dot", "blue-heron", 30, { shut: true }), note("t3", "Dot", "See you Friday.", 29)]), ["See you Friday."]);
	assert.deepEqual(all([note("t3", "Dot", "Bring milk.", 31), note("t3", "Dot", "I want to kiss you.", 30), note("t3", "Dot", "Tonight then.", 29), note("t3", "Dot", "The bus is at eight.", 28)]), ["The bus is at eight."]);
	assert.deepEqual(all([note("t4", "Fernside Fertility", "Come on Friday.", 30, { direct: true })]), []);
	assert.deepEqual([all([note("t5", "Dot", "The rent is due Friday.", 30)]), all([note("t5", "Dot", "The rent is due Friday.", 30)], { rules: rulesOf("* Off the air\n- Health\n") })], [[], ["The rent is due Friday."]]);
	assert.deepEqual(all([note("t5", "Dot", "The quince is ripe.", 30)], { rules: rulesOf('* Off the air\n- "quince"\n') }), []);
});

test("a reminder says from when it is, with what was said around it, and is told once", () => {
	const again = (notes: Note[], picked: Note[], more: Partial<Lives> = {}) => lifeOf({ ...none, missed: { chats: [], notes }, picked: new Set(picked.map(noteId)), ...more }).filter((c) => c.key.startsWith("life:again:"));
	assert.deepEqual(again(SLED, []), []);
	const [c] = again(SLED, [SLED[1]!]);
	assert.deepEqual(c!.facts, ["From yesterday: what was said with Dot Hill, on Telegram.", "The part to remember is what you wrote."]);
	assert.equal(c!.message, "Dot Hill wrote: Can you bring the sled on Friday? You wrote: Yes, I'll bring it.");
	assert.deepEqual([c!.weight, c!.show, bumpOf(c!, NOW)!.name], [undefined, { look: "letter", from: "Dot Hill", by: "on Telegram", at: SLED[1]!.at }, "Don't forget"]);
	const desk = new Desk(); desk.tell(c!, NOW);
	assert.deepEqual(again(SLED, SLED, { told: desk.told }), []);
	assert.equal(lifeMore(c!.key, { ...none, missed: { chats: [], notes: [...SLED, note("t1", "Dot Hill", "The hill by the mill.", 20, alone)] }, told: desk.told }).message, `${c!.message} Dot Hill wrote: The hill by the mill.`);
	assert.deepEqual(lifeMore(c!.key, { ...none, missed: { chats: [], notes: SLED }, told: desk.told }).facts, [], "all of a short talk was told");
	const mail = note("m1", "Priya Hill", "The lease, by Friday", 30, { source: "email", label: "", direct: true }), [m] = again([mail], [mail]);
	assert.deepEqual([m!.facts, m!.message, lifeMore(m!.key, { ...none, missed: { chats: [], notes: [mail] } }).facts], [["From yesterday: an email to you from Priya Hill, which you have opened."], "Subject: The lease, by Friday.", []]);
	assert.match(again([note("t2", "Priya", "Skating tomorrow at ten.", 26)], [note("t2", "Priya", "", 26)])[0]!.message!, /Skating today at ten/);
});

const reminderOf = (notes: Note[]) => lifeOf({ ...none, missed: { chats: [], notes }, picked: new Set(notes.map(noteId)) }).find((c) => c.key.startsWith("life:again:"))!;
test("whoever picks the reminders can only name what may be told, and June claims nothing of what came of it", async () => {
	const seen: string[] = [], ask = (line: string): Ask => async (_, __, words) => { seen.push(words); return line; }, writer = (line: string) => new Writer({ ask: ask(line), names: () => [], rules: () => STRICT });
	const list = reminders({ ...none, missed: { chats: [], notes: [...SLED, note("t1", "Dot Hill", "Ta.", 1, alone)] } });
	assert.deepEqual(await writer('["m1", "m2", "m9", "m1"]').remind(list, NOW), [noteId(SLED[1]!)]);
	assert.match(seen[0]!, /"now":"Wednesday, October 14/); assert.doesNotMatch(seen[0]!, /t1:/);
	assert.deepEqual([await writer("[]").remind(list, NOW), await writer("").remind(list, NOW), await new Writer({ names: () => [] }).remind(list, NOW)], [[], undefined, undefined]);
	assert.deepEqual(await writer('["m0"]').remind(list.slice(2), NOW), []); assert.equal(seen.length, 3, "nothing to pick from is not asked about");
	const c = lifeOf({ ...none, missed: { chats: [], notes: SLED }, picked: new Set([noteId(SLED[0]!)]) }).find((x) => x.key.startsWith("life:again:"))!, say = async (line: string) => (await writer(line).write(c)).lines.map((l) => l.text);
	const good = "Yesterday you told Dot you'd be the one with the sled on Friday. Best find out where it lives before then.";
	assert.deepEqual(await say(good), [good]); assert.match(seen.at(-1)!, /"reminder"/);
	let go = 0; const twice: Ask = async (_, __, words) => (assert.equal(/thrown away/.test(words), go === 1), go++ === 0 ? "Dot wants the sled, and so does Wren." : good);
	const asked = reminderOf([note("t6", "Priya", "Is the shed all complete now?", 20)]);
	for (const [line, n] of [["Yesterday Priya asked whether the shed was finished.", 1], ["Yesterday Priya said the shed was finished.", 0], ["The shed is finished, and Priya asked if you like it.", 0]] as const) assert.equal((await writer(line).write(asked)).lines.length, n, line);
	const deep = (line: string) => writer(line).deepen({ ...c, key: `more:${c.key}` }, []);
	assert.deepEqual([(await deep(good)).length, (await deep("Dot wrote: can you bring the sled on Friday?")).length], [1, 0]);
	assert.deepEqual([(await new Writer({ ask: twice, names: () => [], rules: () => STRICT }).write(c)).lines.length, go], [1, 2], "a line that will not do is written once more");
	for (const bad of ["Dot's after the sled for Friday, and you haven't answered.", "A new message from Dot: she's after the sled for Friday.", "Dot wants to know: can you bring the sled on Friday?", "Dot wants the sled on Friday, and Wren wants it too."]) assert.deepEqual(await say(bad), [], bad);
});

test("the station has the last days gone through for a reminder, tells it once, and asks again only later and when something was said", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	let clock = NOW, notes = SLED, picks = 0, answer = '["m1"]', looked = 0; const words: string[] = [];
	const ask: Ask = async (role, system, seen) => { if (/should be reminded of/.test(system)) { picks++; assert.equal(role, "producer"); return answer; } if (/"reminder"/.test(seen)) { words.push(seen); return /Priya/.test(seen) ? "Yesterday Priya said the skating is at ten on Saturday, and the flask is yours to bring." : "Yesterday you told Dot you'd be the one with the sled on Friday."; } return ""; };
	const radio = createRadio({ file: join(tmp.dir, "radio.json"), log: { info() {}, warn() {} }, now: () => clock, random: () => 0, everyMs: 20, ask, rules: () => STRICT,
		sources: { agenda: async () => { looked++; return none.agenda; }, agents: async () => none.agents, page: async () => "", steps: async () => [], sky: () => undefined, names: () => new Map(), watch: () => () => {}, missed: async () => ({ chats: [], notes }) } });
	const replies: { next?: { id: string; text: string; radio: { look?: string } }[] }[] = [], me = radio.session((r) => replies.push(r as never), "desk"); t.after(() => me.close());
	const looks = async (n: number) => { const from = looked; await until(() => looked >= from + n); };
	// Each line is said as it comes.
	const heard = new Map<string, string>(), say = () => { const next = replies.at(-1)?.next?.[0]; if (next && !heard.has(next.id)) { heard.set(next.id, `${next.radio.look ?? ""} ${next.text}`); me.handle({ op: "radio", requestId: next.id, action: "at", item: next.id }); } }, of = () => [...heard.values()].filter((x) => x.startsWith("life:again:"));
	const player = setInterval(say, 5); t.after(() => clearInterval(player));
	me.handle({ op: "radio", requestId: "on", action: "on" }); t.after(() => me.handle({ op: "radio", requestId: "off", action: "off" }));
	await until(() => of().length === 1);
	assert.match(of()[0]!, /with the sled on Friday/); assert.match(words[0]!, /You wrote: Yes, I'll bring it/);
	await looks(4); assert.deepEqual([picks, of().length], [1, 1], "it is not gone through at every look");
	clock += 3 * HOUR; await looks(6); assert.equal(picks, 1, "nothing is left to pick from: one talk is one reminder");
	notes = [...SLED, note("t2", "Priya", "Skating at ten on Saturday, bring the flask.", 20)]; answer = '["m2"]';
	clock += 11 * MINUTE; await until(() => picks === 2 && of().length === 2);
	notes = [...notes, note("t3", "Alex", "The ladder has to go back on Sunday.", 21)]; clock += 11 * MINUTE; await looks(6); assert.equal(picks, 2, "not within two hours");
	// Where the model does not answer it is asked before long, and what is told meanwhile goes on.
	answer = ""; clock += 2 * HOUR; await until(() => picks === 3); await looks(4); assert.equal(picks, 3);
	clock += 11 * MINUTE; await until(() => picks === 4);
});
