import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createCatchUp, groupChats, type Chat } from "../src/catchup.ts";
import type { Mail } from "../src/mail.ts";
import { Desk, further } from "../src/radio-desk.ts";
import { dated, lifeMore, type Lives, lifeOf } from "../src/radio-life.ts";
import { rulesOf, STRICT } from "../src/radio-rules.ts";
import { type Ask, Writer } from "../src/radio-script.ts";
import { tempDir } from "./helpers.ts";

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
	put("telegram", today, [event("late", 20, { sender_identity_id: "a" }), event("early", 90), event("dot", 50, { sender_identity_id: "d" }), event("thumb", 10, { tags: ["group", "reaction"] }), event("alone", 5, { conversation_id: "c2", tags: ["direct"] }), event("call", 5, { kind: "call" })]);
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
	const warned: Error[] = [], from = createCatchUp({ root, mail: async () => { throw new Error("locked"); }, warn: (e) => warned.push(e) });
	assert.deepEqual([(await from(NOW)).chats.length, (await from(NOW)).post, warned.length], [1, undefined, 2]);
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
