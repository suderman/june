import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, type TranscriptContext } from "@earendil-works/pi-ai";
import { within } from "../src/heartbeat.ts";
import { createCodingExtension } from "../src/tools/coding.ts";
import { ask, attachView, lines, openTestDaemon, tempDir, until } from "./helpers.ts";

test("the heartbeat window may cross midnight", () => {
	const day = { start: "05:00", end: "22:00" };
	assert.equal(within(new Date(2026, 9, 28, 4, 59), day), false);
	assert.equal(within(new Date(2026, 9, 28, 5, 0), day), true);
	assert.equal(within(new Date(2026, 9, 28, 21, 59), day), true);
	assert.equal(within(new Date(2026, 9, 28, 22, 0), day), false, "quiet means quiet, even if Alex is up");
	const night = { start: "01:00", end: "05:00" };
	assert.equal(within(new Date(2026, 9, 28, 3, 0), night), true);
	assert.equal(within(new Date(2026, 9, 28, 12, 0), night), false);
	const wrapped = { start: "22:00", end: "02:00" };
	assert.equal(within(new Date(2026, 9, 28, 23, 0), wrapped), true);
	assert.equal(within(new Date(2026, 9, 28, 1, 0), wrapped), true);
});

test("a heartbeat looks privately, stays quiet or messages Alex, and never shows itself", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	await writeFile(join(tmp.dir, "SOUL.org"), "* June\nBe observant.\n");
	await writeFile(join(tmp.dir, "HEARTBEAT.org"), "* Worth a nudge\n- The clinic heater, an hour ahead when it is cold.\n");
	const calendar = join(tmp.dir, "clinic.org");
	await writeFile(calendar, "");
	// Tomorrow at 10:00, so Alex's real message from a moment ago is not "chatting". Until that message is answered the
	// clock stands at 03:00, before the day's wake, so no check can take the reply meant for it (CI, 2026-12-11).
	const base = new Date();
	let clock = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, 3, 0);
	const day = `${clock.getFullYear()}-${String(clock.getMonth() + 1).padStart(2, "0")}-${String(clock.getDate()).padStart(2, "0")}`;
	const asked: string[] = [];
	const heard = (ctx: TranscriptContext) => {
		// The now section may have changed too, which appends a system update after the input.
		const last = ctx.messages.findLast((m) => m.role === "user")!;
		asked.push(typeof last.content === "string" ? last.content : JSON.stringify(last.content));
	};
	const faux = fauxProvider();
	faux.setResponses([
		fauxAssistantMessage("hello"),
		(ctx) => {
			heard(ctx);
			return fauxAssistantMessage([fauxToolCall("bash", { command: "echo checking" })], { stopReason: "toolUse" });
		},
		fauxAssistantMessage("QUIET"),
		(ctx) => {
			heard(ctx);
			return fauxAssistantMessage("Clinic at 13:00 and it's cold: *heater* on soon?");
		},
	]);
	// Mail from a person lands between the first and second looks.
	let inbox: string[] = [];
	const mailRun = async (argv: readonly string[]) => {
		if (argv[1] === "config") return "";
		if (argv[1] === "search") return JSON.stringify(inbox);
		if (argv[1] === "count") return "0";
		return JSON.stringify([[[{ id: "m1", filename: [], headers: { From: "Kim Park <kim@client.test>", Subject: "Can we move Friday?" } }, []]]]);
	};
	// Recall finds Sam waiting on Alex by the second look.
	let waiting: object[] = [];
	const recallRun = async (argv: readonly string[]) => {
		assert.deepEqual(argv.slice(0, 3), ["recall", "waiting", "--json"]);
		return JSON.stringify(waiting);
	};
	const daemon = await openTestDaemon({
		...tmp,
		faux,
		extensions: [createCodingExtension()],
		config: {
			soulFile: join(tmp.dir, "SOUL.org"),
			memoryFile: join(tmp.dir, "MEMORY.org"),
			heartbeatFile: join(tmp.dir, "HEARTBEAT.org"),
			heartbeat: { enabled: true, everyMinutes: 60, chattingMinutes: 15 },
			mail: { enabled: true, query: "tag:inbox", accounts: {} },
			recall: { enabled: true, command: "recall", root: join(tmp.dir, "archive"), days: 2 },
			situation: { calendars: [calendar], homeAssistant: { people: [], pollSeconds: 300 } },
		},
		heartbeatClock: { now: () => clock, tickMs: 50 },
		mailRun,
		recallRun,
	});
	t.after(() => daemon.close());
	// The terminal shows Alex's chat and June's one real message; never the heartbeats, her tools, or QUIET.
	const view = await attachView(tmp.paths.socket);
	t.after(() => view.close());
	assert.equal((await ask(tmp.paths.socket, "hi", "hi", "kitty")).text, "hello");
	clock = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, 10, 0);

	// The first check, quiet, even after a tool call.
	await until(() => faux.state.callCount >= 3, 10_000);
	await until(() => existsSync(join(tmp.paths.state, "heartbeat.json")));
	assert.match(asked[0]!, /^\[heartbeat\] A private heartbeat/);
	assert.match(asked[0]!, /not chatting with you right now/);
	assert.match(asked[0]!, /first check today/);
	assert.match(asked[0]!, /The clinic heater, an hour ahead/, "her standing instructions come from HEARTBEAT.org");
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(faux.state.callCount, 3, "one look per hour");
	assert.deepEqual(lines(view.items()), ["alex: hi", "june: hello"], "a quiet look shows nothing, nor its tools");

	// Later, inside the hour: nothing. An hour on, with a clinic on the calendar: a message to Alex.
	clock = new Date(clock.getTime() + 30 * 60_000);
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(faux.state.callCount, 3);
	await writeFile(calendar, `* Clinic on ${day}\n<${day} Thu 13:00-17:00>\n`);
	inbox = ["m1"];
	waiting = [{ source: "telegram", conversation: "Sam Lee", direct: true, reason: "direct", sender: "Sam Lee", timestamp: new Date(clock.getTime() + 20 * 60_000).toISOString(), text: "Can you grab milk?", unanswered: 1, evidence: "/r/telegram.jsonl:4", message_id: null }];
	clock = new Date(clock.getTime() + 31 * 60_000);
	await until(() => view.items().length === 3, 10_000);
	assert.match(asked[1]!, /Since your last check:\n- Today: 13:00–17:00 Clinic/, "what changed since the last check");
	assert.doesNotMatch(asked[0]!, /New mail/, "no mail, no mail section");
	assert.doesNotMatch(asked[0]!, /waiting view/, "nothing waiting, no Recall section");
	assert.match(asked[1]!, /Conversations waiting on Alex, from Recall's waiting view .*\nNew or with new messages since your last check:\n- \[Telegram\] Sam Lee, \d\d:\d\d: Can you grab milk\? \[evidence \/r\/telegram\.jsonl:4\]/s);
	assert.ok(asked[1]!.indexOf("New mail") < asked[1]!.indexOf("waiting view"), "Recall's section follows the mail");
	assert.match(asked[1]!, /New mail in Alex's inboxes since your last check\. .*\nFrom people:\n- Kim Park <kim@client\.test>: Can we move Friday\?/s);

	// Quiet hours: no check at all.
	clock = new Date(clock.getFullYear(), clock.getMonth(), clock.getDate(), 22, 30);
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(faux.state.callCount, 4, "no heartbeat after quiet");

	assert.deepEqual(lines(view.items()), ["alex: hi", "june: hello", "june: Clinic at 13:00 and it's cold: *heater* on soon?"]);
	const reattached = await attachView(tmp.paths.socket);
	t.after(() => reattached.close());
	assert.deepEqual(reattached.items(), view.items(), "a reconnect shows the same");
});
