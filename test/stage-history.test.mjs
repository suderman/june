import assert from "node:assert/strict";
import { test } from "node:test";
import * as History from "../desktop/stage-history.mjs";
import * as Talk from "../desktop/stage-talk.mjs";

const at = (h, m) => new Date(2026, 11, 26, h, m).getTime();
const user = (id, h, m, more = {}) => ({ kind: "user", id, source: "gui", text: `ask ${id}`, at: at(h, m), ...more });
const june = (id, h, m, text = `say ${id}`, more = {}) => ({ kind: "assistant", id, text, streaming: false, answers: "gui", at: at(h, m), ...more });
const tool = (id) => ({ kind: "tool", id, name: "read", summary: "notes", status: "done" });
const day = (items, date = "2026-12-26") => [{ date, items }];
const short = (beats) => beats.map((b) => `${b.who} ${b.id} ${b.time}`);

test("words, reports and notes are lines; tools, patter, empty turns and private items are not", () => {
	const items = [
		user("1", 9, 5), tool("2"), { kind: "patter", id: "3", text: "looking" }, june("4", 9, 5, ""), june("5", 9, 6),
		{ kind: "note", id: "6", text: "model changed" }, user("7", 9, 7, { private: true }), june("8", 9, 7, "a quiet look", { private: true }),
		{ kind: "worker", id: "9", text: "Shelf built.", harness: "claude", clanker: "bolt", title: "Build a shelf", signal: "LOOK", at: at(9, 30) },
		june("10", 9, 31, "", { error: "the model did not answer" }),
	];
	const beats = History.beatsOf(day(items));
	assert.deepEqual(short(beats), ["user 1 9:05", "june 5 9:06", "note 6 9:06", "clanker 9 9:30", "note 10 9:31"]);
	assert.deepEqual([beats[3].name, beats[3].harness, beats[3].signal, beats[4].failed], ["bolt", "claude", "LOOK", true]);
	assert.ok(!JSON.stringify(beats).includes("quiet look"));
});

test("a report from before names were stored goes by its harness", () => {
	const [beat] = History.beatsOf(day([{ kind: "worker", id: "1", text: "Done.", harness: "codex", title: "x", signal: "DONE", at: at(9, 0) }]));
	assert.equal(beat.name, "codex");
});

test("files stand with the words they came with, and hers with what she says next", () => {
	const items = [
		user("1", 9, 0, { imageCount: 2, files: [{ name: "plan.pdf", size: 2048, path: "/x", mimeType: "application/pdf" }] }),
		{ kind: "shown", id: "2", files: [{ name: "shelf.png", size: 10, mimeType: "image/png" }] }, june("3", 9, 1),
		{ kind: "shown", id: "4", files: [{ name: "last.png", size: 10, mimeType: "image/png" }] }, user("5", 9, 9),
	];
	const beats = History.beatsOf(day(items), { attached: "http://h/a/" });
	assert.deepEqual(beats[0].files.map((f) => f.url), ["http://h/a/1/0", "http://h/a/1/1", "http://h/a/1/file/0"]);
	assert.deepEqual([beats[1].id, beats[1].files[0].name, beats[1].files[0].url], ["3", "shelf.png", "http://h/a/2/file/0"]);
	assert.deepEqual([beats[2].id, beats[2].text, beats[2].files[0].name, beats[3].id], ["4:shown", "", "last.png", "5"]);
	assert.equal(History.beatsOf(day(items))[0].files[0].url, "");
});

test("code inside a reply is a line of its own in the same exchange", () => {
	const parts = [{ text: "Run this:\n\n" }, { text: "ls -l", artifact: true, language: "sh" }, { text: "Then look." }];
	const beats = History.beatsOf(day([user("1", 9, 0), june("2", 9, 0, "all", { parts })]));
	assert.deepEqual(beats.map((b) => b.id), ["1", "2", "2#1", "2#2"]);
	assert.equal(beats[1].text, "Run this:");
	assert.deepEqual(beats[2].artifact, { text: "ls -l", language: "sh", lines: null });
	assert.deepEqual(Talk.exchanges(beats), [[0, 1, 2, 3]]);
});

test("a short reaction gets a panel, an ordinary or crowded one does not", () => {
	const items = [june("1", 9, 0, "Oh!", { expression: "surprised" }), june("2", 9, 0, "Again!", { expression: "surprised" }), june("3", 9, 1, "Fine.", { expression: "warm" })];
	for (let i = 4; i < 10; i++) items.push(june(String(i), 9, i));
	items.push(june("10", 9, 11, "x".repeat(400), { expression: "laughing" }), june("11", 9, 12, "Ha.", { expression: "laughing" }));
	assert.deepEqual(History.beatsOf(day(items)).filter((b) => b.still).map((b) => b.id), ["1", "11"]);
});

test("a short dry line gets a panel too, but not soon after another", () => {
	const items = [june("1", 9, 0, "Ha.", { expression: "laughing" })];
	for (let i = 2; i < 30; i++) items.push(june(String(i), 9, i, "Of course you did.", { expression: "wry" }));
	assert.deepEqual(History.beatsOf(day(items)).filter((b) => b.still).map((b) => b.id), ["1", "13", "25"]);
	assert.deepEqual(History.beatsOf(day([june("1", 9, 0, "x".repeat(121), { expression: "wry" }), june("2", 9, 1, "Smug? Me?", { expression: "smug" })])).filter((b) => b.still).map((b) => b.id), ["2"]);
});

test("the live view goes by its own times, and past midnight is still June's today", () => {
	const items = [user("1", 23, 50), june("2", 24, 20)];
	assert.deepEqual(History.beatsOf(day(items, ""), { today: "2026-12-26" }).map((b) => [b.day, b.time]), [["2026-12-26", "23:50"], ["2026-12-26", "0:20"]]);
	assert.equal(History.beatsOf(day(items, ""), { today: "2026-12-27" })[1].day, "2026-12-27");
});

test("a day's items come before the view's, once each", () => {
	const ids = (list) => list.map((i) => i.id).join("");
	const items = ["a", "b", "c", "d"].map((id) => ({ id }));
	assert.equal(ids(History.joined(items, [{ id: "c" }, { id: "d" }, { id: "e" }])), "abcde");
	assert.equal(ids(History.joined(items, [])), "abcd");
	assert.equal(ids(History.joined([], items)), "abcd");
	assert.equal(ids(History.joined(items.slice(2), items)), "abcd");
	assert.equal(ids(History.joined(items, [{ id: "x" }])), "abcdx");
});

test("only a line that changed is a new object", () => {
	const was = History.beatsOf(day([user("1", 9, 0), june("2", 9, 0, "Well")]));
	const now = History.kept(was, History.beatsOf(day([user("1", 9, 0), june("2", 9, 0, "Well, yes")])));
	assert.equal(now[0], was[0]);
	assert.notEqual(now[1], was[1]);
});

test("reading again acts out only a new line of June's, and never rings", () => {
	const read = (...items) => History.beatsOf(day(items));
	let s = Talk.open(read(user("1", 9, 0), june("2", 9, 0)), false);
	s = Talk.reread(s, read(user("1", 9, 0), june("2", 9, 0), user("3", 9, 9)));
	assert.deepEqual([s.play, s.scene, s.met, s.ring], [null, [2], 3, false]);
	s = Talk.reread(s, read(user("1", 9, 0), june("2", 9, 0), user("3", 9, 9), june("4", 9, 9, "So")));
	assert.deepEqual([s.play.list, s.play.aloud, s.scene, s.ring], [[3], false, [2, 3], false]);
	// More of the same line, with a day put in front of it all, and a note after it.
	s = Talk.reread(s, read(user("0", 8, 0), user("1", 9, 0), june("2", 9, 0), user("3", 9, 9), june("4", 9, 9, "So it is"), { kind: "note", id: "5", text: "n" }));
	assert.deepEqual([s.play.list, s.scene, s.beats[4].text], [[4], [3, 4], "So it is"]);
	s = Talk.reread(Talk.ended(s, false), s.beats);
	assert.equal(s.play, null);
});

test("she is at work until her words come, and a private look is not shown as work", () => {
	const patter = { kind: "patter", id: "2", text: "checking the shelf" };
	assert.equal(History.atWork({ running: true }, [user("1", 9, 0)]), "thinking");
	assert.equal(History.atWork({ running: true }, [user("1", 9, 0), patter]), "checking the shelf");
	assert.equal(History.atWork({ running: true }, [patter, user("1", 9, 0)]), "thinking");
	assert.equal(History.atWork({ running: true }, [user("1", 9, 0), june("3", 9, 0, "So", { streaming: true })]), "");
	assert.equal(History.atWork({ running: true, looking: true }, [patter]), "");
	assert.equal(History.atWork({ running: false }, [patter]), "");
});

test("a pose has its cels only while they fit its drawing", () => {
	const pose = { id: "calm", url: "u", width: 10, height: 20, expression: "gentle", framings: ["waist", "full"], figure: { x: 0, y: 0.1, w: 1, h: 0.9 }, face: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } };
	const cel = { size: [10, 20], eyes: { box: [0, 0, 1, 1], frames: {} } };
	assert.deepEqual(History.stagePoses([pose], { calm: cel }, "b/").calm, { id: "calm", url: "u", size: [10, 20], face: [0.1, 0.2, 0.3, 0.4], cels: "b/calm/", eyes: cel.eyes, mouth: null, expression: "gentle", figure: [0, 0.1, 1, 0.9], tall: true });
	assert.equal(History.stagePoses([pose], { calm: { ...cel, size: [9, 20] } }, "b/").calm.cels, "");
	assert.equal(History.stagePoses([pose], {}, "b/").calm.eyes, null);
});
