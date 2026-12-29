// June's page as both clients draw it (desktop/june-page.mjs): the status line and the tabs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ago, presence, rail, tabs, when } from "../desktop/june-page.mjs";

const now = new Date(2026, 11, 4, 14, 0).getTime();
const page = {
	at: now,
	briefs: [{ brief: "Check Kinsta's cache headers\nfor the Canalta staging site", started: now - 12 * 60000 }],
	promised: [
		{ id: "a", title: "Book the furnace service", waiting: "june", next: "Call Monday", opened: now - 3 * 3600000, updated: now, tried: 0, lookAt: now + 90 * 60000 },
		{ id: "b", title: "Find the warranty", waiting: "user", next: "Look up the serial", question: "Which fridge?", asked: now - 2 * 3600000, opened: now - 86400000, updated: now, tried: 0 },
	],
	following: [{ id: "ID-1", title: "Fix the bridge", host: "kit", signal: "WORK", queuedAt: now - 3600000, since: now - 30 * 60000 }],
	schedule: [{ name: "heartbeat", at: now + 30 * 60000, note: "a private check" }],
	files: [{ name: "soul", label: "SOUL", note: "who she is", editable: true, size: 10, changed: now - 86400000 }, { name: "mood", label: "MOOD", note: "how she feels", editable: false }],
};

test("the status line says who is waiting on whom", () => {
	const items = [{ kind: "user", id: "u1", text: "can you check the cache?" }];
	assert.deepEqual(presence(items, { running: true, queued: 1 }, page), {
		text: "replying to you · your next message waits its turn · on 1 thing in the background · needs you about «Find the warranty» · watching 1",
		you: true,
	});
	assert.equal(presence([], {}, { briefs: [], promised: [], following: page.following }).text, "keeping an eye on 1 task");
	assert.equal(presence([], {}, null).text, "free");
});

test("the tabs list her work, promises, follows, schedule and files", () => {
	const t = tabs([{ kind: "user", id: "u1", text: "check it" }, { kind: "tool", id: "t1", name: "bash", summary: "reading june.org", status: "running" }], { running: true }, page, now);
	assert.deepEqual(t.map((x) => [x.id, x.rows.length]), [["now", 2], ["promised", 2], ["watching", 1], ["schedule", 1], ["identity", 2]]);
	assert.deepEqual(t[0].rows[0], { title: "Replying to you", detail: "«check it»", meta: "reading june.org", tone: "work", open: null });
	assert.equal(t[0].rows[1].title, "Check Kinsta's cache headers");
	assert.equal(t[0].rows[1].meta, "in the background · started 12 min ago");
	assert.equal(t[1].rows[0].title, "Find the warranty", "what waits on the user comes first");
	assert.equal(t[1].rows[0].tone, "you");
	assert.equal(t[1].rows[0].detail, "Question: Which fridge?\nNext: Look up the serial");
	assert.match(t[1].rows[1].meta, /^hers to move · she checks again 15:30/);
	assert.deepEqual(t[2].rows[0].open, { task: "id:ID-1" });
	assert.equal(t[2].rows[0].meta, "in progress · on kit · since 13:30");
	assert.equal(t[4].rows[1].meta, "not written yet · read-only");
	assert.equal(tabs([], {}, null, now)[0].empty, "Nothing right now. She is free.");
});

test("the header's rail counts her promises, shows the tasks she watches by state and her next look", () => {
	const watched = Object.assign({}, page, {
		following: [
			{ id: "ID-1", title: "Fix the bridge", host: "kit", signal: "WORK", queuedAt: now },
			{ id: "ID-2", title: "Answer the dialog", host: "bot", signal: "asks", queuedAt: now },
			{ id: "ID-3", title: "Wait on upstream", host: "bot", signal: "HOLD", queuedAt: now },
		],
		schedule: [{ name: "reflection", at: now + 5 * 60000, note: "" }, { name: "promises", at: now + 90 * 60000, note: "" }, { name: "heartbeat", at: now + 30 * 60000, note: "" }],
	});
	// The floor has a clanker on the first: it is drawn as the floor draws it.
	const floor = { move: [], walk: [{ key: "w1", task: "id:ID-1", harness: "claude", mood: "work", mark: "" }], rest: [] };
	const r = rail(watched, floor, now);
	assert.deepEqual([r.promised, r.you, r.following, r.more], [2, 1, 3, 0]);
	assert.deepEqual(r.watching.map((h) => [h.task, h.state, h.harness, h.mood, h.mark]), [["id:ID-2", "LOOK", "other", "alert", "?"], ["id:ID-1", "WORK", "claude", "work", ""], ["id:ID-3", "HOLD", "other", "rest", ""]]);
	assert.equal(r.nextCheck, "14:30", "the heartbeat or her pass over promises, not reflection");
	assert.deepEqual(rail(null, null, now), { promised: 0, you: 0, watching: [], following: 0, more: 0, nextCheck: "", lastSaid: "" });
	assert.deepEqual([rail(null, null, now, now - 60000).lastSaid, rail(null, null, now, now - 2 * 864e5).lastSaid.length], ["13:59", 9], "with its weekday once it is another day");
	const many = Object.assign({}, page, { following: Array.from({ length: 9 }, (_, i) => ({ id: "M" + i, title: "t", host: "kit", signal: "WORK", queuedAt: now })) });
	assert.deepEqual([rail(many, null, now).watching.length, rail(many, null, now).more], [6, 3]);
	// The sheet's watching rows carry the task's state for its key.
	assert.deepEqual(tabs([], {}, watched, now)[2].rows.map((row) => row.state), ["WORK", "LOOK", "HOLD"]);
});

test("times read as a person says them", () => {
	assert.equal(when(now + 15 * 3600000, now), "tomorrow 05:00");
	assert.equal(when(now - 86400000, now), "yesterday 14:00");
	assert.equal(ago(now - 30000, now), "just now");
	assert.equal(ago(now - 3 * 86400000, now), "3 days ago");
});
