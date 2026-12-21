import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, type TranscriptContext } from "@earendil-works/pi-ai";
import { prompt as loosePrompt } from "../src/loose.ts";
import { heldNow, holdNights } from "../src/notify.ts";
import { createOpenExtension, due, type Item, parse, passPrompt, render, stamp, summary } from "../src/open.ts";
import { setUser } from "../src/user.ts";
import { ask, attachView, lines, openTestDaemon, tempDir, until } from "./helpers.ts";

setUser("Alex");

const config = { enabled: true, settleMinutes: 5, everyMinutes: 60, outsideHours: 4, maxTries: 3 };
const at = (h: number, m = 0) => new Date(2026, 11, 3, h, m).getTime();
const item = (over: Partial<Item> = {}): Item => ({ id: "a1b2c3", title: "Recipient list for the card", waiting: "june", next: "Find Donna and Ross", opened: at(14), updated: at(14), tried: 0, notes: [], ...over });

test("OPEN.org keeps each item, its drawer and its lines, and what else the user wrote, through a round trip", () => {
	const text = `#+TITLE: Open items\n\nMy list.\n\n* Recipient list for the card\n:PROPERTIES:\n:ID:       a1b2c3\n:FOR:      Alex, for Ness\n:WAITING:  user\n:OPENED:   ${stamp(at(14, 5))}\n:UPDATED:  ${stamp(at(15, 10))}\n:ASKED:    ${stamp(at(15, 12))}\n:TRIED:    2\n:END:\nNext: Re-check the older addresses\nQuestion: Which Robb?\nSource: [[file:~/org/projects/card.org][card]]\nAlex added this note.\n`;
	const { preamble, items } = parse(text);
	assert.equal(items.length, 1);
	const [i] = items;
	assert.deepEqual(
		{ id: i!.id, for: i!.for, waiting: i!.waiting, next: i!.next, question: i!.question, source: i!.source, tried: i!.tried, notes: i!.notes },
		{ id: "a1b2c3", for: "Alex, for Ness", waiting: "user", next: "Re-check the older addresses", question: "Which Robb?", source: "[[file:~/org/projects/card.org][card]]", tried: 2, notes: ["Alex added this note."] },
	);
	assert.equal(i!.opened, at(14, 5));
	assert.equal(i!.asked, at(15, 12));
	assert.equal(render(preamble, items), text, "rendering what was read writes it back unchanged");
	assert.doesNotMatch(render(preamble, items), /^\* (TODO|DONE|AUTO|PROG|LOOK|HOLD)\b/m, "no TODO keywords, so Alex's agenda never shows her items");
});

test("an item is looked at once it settles, then hourly; one waiting outside every few hours; one on the user only to ask, and only by day", () => {
	assert.equal(due(item(), config, true), at(14, 5), "a new or changed item settles first");
	assert.equal(due(item({ tried: 1, triedAt: at(15) }), config, false), at(16), "then hourly, night or day");
	assert.equal(due(item({ tried: 3, triedAt: at(15) }), config, true), undefined, "stuck after maxTries without progress");
	assert.equal(due(item({ waiting: "outside" }), config, true), at(18), "outside: every outsideHours");
	assert.equal(due(item({ waiting: "user" }), config, true), undefined, "waiting on the user with nothing to ask");
	assert.equal(due(item({ waiting: "user", question: "Which Robb?" }), config, true), at(14, 5), "an unasked question, by day");
	assert.equal(due(item({ waiting: "user", question: "Which Robb?" }), config, false), undefined, "never at night: it waits for the morning");
	assert.equal(due(item({ waiting: "user", question: "Which Robb?", asked: at(15) }), config, true), undefined, "asked once, then left alone");
});

test("the pass moves items, pins questions instead of stopping, and at night never messages", () => {
	const day = passPrompt({ due: [item({ question: "Which Robb?" })], rest: [item({ id: "d4e5f6", title: "Check the furnace quote", waiting: "outside" })], night: false, now: at(15) });
	assert.match(day, /^\[heartbeat\] A private check of your promises/);
	assert.match(day, /Do its next step yourself with your tools, or hand a longer step to work/);
	assert.match(day, /A question for Alex does not stop an item: pin it and do every step that does not depend on the answer/);
	assert.match(day, /nothing goes out on Alex's behalf, such as mail, messages to others, purchases, or deploys, without their approval/);
	assert.match(day, /These questions for Alex are not asked yet\. Ask only the ones that block an item, together in one short message/);
	assert.match(day, /Items to move now:\n- \[a1b2c3\] Recipient list for the card: yours to move\. Next: Find Donna and Ross; question for Alex \(not asked yet\): Which Robb\?/);
	assert.match(day, /for context only:\n- \[d4e5f6\] Check the furnace quote: waits on something outside/);
	const night = passPrompt({ due: [item({ question: "Which Robb?" })], rest: [], night: true, now: at(2) });
	assert.match(night, /It is night and Alex is asleep\. Do not message them: keep any question pinned on its item, unasked, for your first check in the morning, and answer QUIET/);
	assert.doesNotMatch(night, /not asked yet\. Ask/);
});

test("the morning summary says what she closed overnight and what is still open, and is empty when there is nothing", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const file = join(tmp.dir, "OPEN.org");
	await mkdir(tmp.paths.state, { recursive: true });
	assert.equal(summary(file, tmp.paths.state, config, at(0), at(6)), "");
	await writeFile(file, render("#+TITLE: Open items\n", [item({ waiting: "user", question: "Which Robb?" }), item({ id: "x9", title: "Furnace quote", tried: 3 })]));
	await writeFile(join(tmp.paths.state, "open-closed.json"), JSON.stringify([{ title: "Old thing", outcome: "done", at: at(0) - 86_400_000 }, { title: "Donna's address", outcome: "found it in people.org", at: at(2) }]));
	const text = summary(file, tmp.paths.state, config, at(0), at(6));
	assert.match(text, /^Closed since \[2026-12-03 Thu 00:00\]:\n- Donna's address: found it in people\.org\n/);
	assert.doesNotMatch(text, /Old thing/, "only since the last check");
	assert.match(text, /Still open:\n- \[a1b2c3\] Recipient list for the card: waits on Alex\. Next: Find Donna and Ross; question for Alex \(not asked yet\): Which Robb\?/);
	assert.match(text, /\[x9\] Furnace quote: yours to move; stuck after 3 checks without progress/);
});

test("the night hold keeps June's notices from alerting while the user sleeps, unless they spoke within the hour", () => {
	let now = new Date(2026, 11, 3, 2, 0);
	const release = holdNights("c-test" as never, { window: { start: "05:00", end: "22:00" }, awakeMinutes: 60, now: () => now });
	try {
		assert.equal(heldNow("c-test" as never, now.getTime() - 3 * 3_600_000), true, "night, asleep");
		assert.equal(heldNow("c-test" as never, now.getTime() - 20 * 60_000), false, "night, but they wrote 20 minutes ago");
		now = new Date(2026, 11, 3, 9, 0);
		assert.equal(heldNow("c-test" as never, 0), false, "waking hours");
		assert.equal(heldNow("c-other" as never, 0), false, "another conversation has no hold");
	} finally {
		release();
	}
	assert.equal(heldNow("c-test" as never, 0), false, "released with its daemon");
});

test("June opens an item for a promise, a pass moves and closes it by day, and at night her answer waits for the morning without alerting", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	await writeFile(join(tmp.dir, "SOUL.org"), "* June\nBe helpful.\n");
	const file = join(tmp.dir, "OPEN.org");
	// Tomorrow at 10:00, so Alex's real messages from a moment ago are not "chatting".
	const base = new Date();
	let clock = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, 10, 0);
	const asked: string[] = [];
	const heard = (ctx: TranscriptContext) => {
		const last = ctx.messages.findLast((m) => m.role === "user")!;
		asked.push(typeof last.content === "string" ? last.content : JSON.stringify(last.content));
	};
	const idOf = () => parse(readFileSync(file, "utf8")).items[0]!.id;
	const faux = fauxProvider();
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("make_promise", { title: "Recipient list for the card", next: "Find Donna and Ross", question: "Which Robb?" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("I'll put the list together."),
		(ctx) => {
			heard(ctx);
			return fauxAssistantMessage([fauxToolCall("close_promise", { id: idOf(), outcome: "Found Donna and Ross; Robb is Robb Grundy" })], { stopReason: "toolUse" });
		},
		fauxAssistantMessage("QUIET"),
		(ctx) => {
			heard(ctx);
			return fauxAssistantMessage("Found the furnace quote; it is in your inbox.");
		},
	]);
	const daemon = await openTestDaemon({
		...tmp,
		faux,
		config: {
			soulFile: join(tmp.dir, "SOUL.org"),
			memoryFile: join(tmp.dir, "MEMORY.org"),
			openFile: file,
			open: { enabled: true, settleMinutes: 5, everyMinutes: 60, outsideHours: 4, maxTries: 3 },
		},
		openClock: { now: () => clock, tickMs: 50 },
	});
	t.after(() => daemon.close());
	const view = await attachView(tmp.paths.socket);
	t.after(() => view.close());

	assert.equal((await ask(tmp.paths.socket, "can you put together the card list?", "q1", "gui")).text, "I'll put the list together.");
	const opened = parse(readFileSync(file, "utf8")).items;
	assert.equal(opened.length, 1, "her promise is on her list before she replies");
	assert.equal(opened[0]!.waiting, "june");
	assert.equal(opened[0]!.question, "Which Robb?");

	// Before it settles, nothing; once it has, a private check, and the item closes.
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(faux.state.callCount, 2, "not before it settles");
	clock = new Date(clock.getTime() + 6 * 60_000);
	await until(() => faux.state.callCount >= 4, 10_000);
	assert.match(asked[0]!, /^\[heartbeat\] A private check of your promises/);
	assert.match(asked[0]!, /These questions for Alex are not asked yet/);
	await until(() => parse(readFileSync(file, "utf8")).items.length === 0);
	assert.match(readFileSync(join(tmp.paths.state, "open-closed.json"), "utf8"), /Robb is Robb Grundy/);
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(faux.state.callCount, 4, "nothing left to move, so no model is asked");
	assert.deepEqual(lines(view.items()), ["alex: can you put together the card list?", "tool: make_promise done", "june: I'll put the list together."], "the check, its tools and its quiet answer stay private");

	// At 02:00, an item of hers is due: she works, and her message shows without alerting Alex.
	await writeFile(file, render("#+TITLE: Open items\n", [item({ id: "f00d01", title: "Furnace quote", next: "Find the quote in mail", opened: clock.getTime(), updated: clock.getTime() })]));
	clock = new Date(clock.getFullYear(), clock.getMonth(), clock.getDate() + 1, 2, 0);
	await until(() => faux.state.callCount >= 5, 10_000);
	assert.match(asked[1]!, /It is night and Alex is asleep\. Do not message them/);
	assert.match(asked[1]!, /what you write now shows in the conversation in the morning without alerting them/, "the hold tells her it is night");
	await until(() => view.items().length === 4, 10_000);
	const night = view.items().at(-1)!;
	assert.equal(night.kind === "assistant" && night.text, "Found the furnace quote; it is in your inbox.");
	assert.equal(night.kind === "assistant" ? night.alert : "none", undefined, "held for the morning: no alert");
	assert.equal(parse(readFileSync(file, "utf8")).items[0]!.tried, 1, "a check without progress is counted");
	assert.ok(existsSync(file));
});

test("the first heartbeat of the day carries the morning note, and the open pass waits for it", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	await writeFile(join(tmp.dir, "SOUL.org"), "* June\n");
	const file = join(tmp.dir, "OPEN.org");
	const base = new Date();
	let clock = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, 6, 0);
	// One item of hers is due and one asks Alex a question; she closed another overnight.
	await writeFile(file, render("#+TITLE: Open items\n", [
		item({ id: "aa0001", title: "Card list", opened: clock.getTime() - 3_600_000, updated: clock.getTime() - 3_600_000 }),
		item({ id: "aa0002", title: "Which Robb", waiting: "user", question: "Which Robb?", opened: clock.getTime() - 3_600_000, updated: clock.getTime() - 3_600_000 }),
	]));
	await mkdir(tmp.paths.state, { recursive: true });
	await writeFile(join(tmp.paths.state, "open-closed.json"), JSON.stringify([{ title: "Donna's address", outcome: "found it", at: clock.getTime() - 4 * 3_600_000 }]));
	const asked: string[] = [];
	const faux = fauxProvider();
	const answer = (text: string) => (ctx: TranscriptContext) => {
		const last = ctx.messages.findLast((m) => m.role === "user")!;
		asked.push(typeof last.content === "string" ? last.content : JSON.stringify(last.content));
		return fauxAssistantMessage(text);
	};
	faux.setResponses([answer("Morning! Overnight I found Donna's address. Which Robb did you mean?"), answer("QUIET")]);
	const daemon = await openTestDaemon({
		...tmp,
		faux,
		config: {
			soulFile: join(tmp.dir, "SOUL.org"),
			openFile: file,
			heartbeat: { enabled: true, everyMinutes: 60, chattingMinutes: 15 },
			open: { enabled: true, settleMinutes: 5, everyMinutes: 60, outsideHours: 4, maxTries: 3 },
		},
		heartbeatClock: { now: () => clock, tickMs: 50 },
		openClock: { now: () => clock, tickMs: 50 },
	});
	t.after(() => daemon.close());
	await until(() => asked.length >= 2, 10_000);
	assert.match(asked[0]!, /^\[heartbeat\] A private heartbeat/, "the heartbeat goes first");
	assert.match(asked[0]!, /Your promises, as your first check today finds them:\nClosed since .*:\n- Donna's address: found it/);
	assert.match(asked[0]!, /\[aa0002\] Which Robb.*question for Alex \(not asked yet\): Which Robb\?/);
	assert.match(asked[0]!, /tell Alex in one short morning note what you moved or closed overnight, and ask the questions/);
	assert.match(asked[1]!, /^\[heartbeat\] A private check of your promises/, "then the pass");
});

test("the evening check sees her promises for the day's account, but does not ask about them as loose ends", () => {
	const text = loosePrompt({ day: "2026-12-03", chatting: false, journal: undefined, open: "Still open:\n- [a1] Card list: yours to move. Next: Find Ross", instructions: "" });
	assert.match(text, /Your promises, what you told Alex you would do, so the day's account knows what is still open:\nStill open:\n- \[a1\] Card list/);
	assert.match(text, /They are not loose ends to ask about\. Mention one only if it has waited on Alex for more than a day, or is stuck/);
	assert.doesNotMatch(loosePrompt({ day: "2026-12-03", chatting: false, journal: undefined, instructions: "" }), /promises/);
});

test("make_promise can mark its question asked as it opens", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const file = join(tmp.dir, "OPEN.org");
	const extension = createOpenExtension({ files: () => ({ openFile: file }) as never, state: tmp.dir, maxTries: () => 3, now: () => new Date(at(18, 58)) });
	const open = extension.tools!.find((tool) => tool.name === "make_promise")!;
	await (open.execute as (args: unknown) => Promise<unknown>)({ title: "Schedule the watch", next: "Queue it", question: "Publish or only alert?", waiting: "user", asked: true });
	const [opened] = parse(readFileSync(file, "utf8")).items;
	assert.equal(opened!.asked, at(18, 58));
	assert.equal(due(opened!, config, true), undefined, "an asked question is not asked again");
});
