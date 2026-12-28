import assert from "node:assert/strict";
import { test } from "node:test";
import { living } from "../android/js/living.mjs";

const still = (id, expression) => ({ id, url: `daemon:poses/${id}.webp`, width: 100, height: 200, expression, face: { x: 0.4, y: 0.2, w: 0.2, h: 0.1 } });
const art = { poses: [still("idle-attentive", "idle"), still("grin", "wry")], rooms: { rooms: [], plates: [], props: [] }, companions: null };
const CELS = { "idle-attentive": { size: [100, 200], eyes: { box: [1, 1, 2, 2], frames: {} }, mouth: { box: [1, 1, 2, 2], frames: {} } }, grin: { size: [100, 200], eyes: { box: [1, 1, 2, 2], frames: {} } } };
const at = (h, m) => new Date(2026, 4, 2, h, m).getTime();
const HOW = { past: "", today: "2026-05-02", attached: "", now: at(12, 0), state: { running: false } };
const user = (id, text, when) => ({ id, kind: "user", text, at: when });
const june = (id, text, when, more) => ({ id, kind: "assistant", text, at: when, ...more });

test("the phone's living comic sends each line once, and again only when it changes", () => {
	const comic = living(() => art), me = comic.open();
	const first = comic.read(me, [user("1", "Hello?", at(9, 0)), june("2", "Morning.", at(9, 0))], HOW);
	assert.deepEqual(first.ids, ["1", "2"]);
	assert.deepEqual(Object.keys(first.rows), ["1", "2"]);
	assert.equal(first.rows["1"].day, "Today");
	assert.equal(first.stage.play, false, "what was already said is not acted out again");
	const next = comic.read(me, [user("1", "Hello?", at(9, 0)), june("2", "Morning.", at(9, 0)), user("3", "Rain?", at(9, 5))], HOW);
	assert.deepEqual(next.ids, ["1", "2", "3"]);
	assert.deepEqual(Object.keys(next.rows), ["3"]);
	const other = comic.open();
	assert.deepEqual(Object.keys(comic.read(other, [user("1", "Hello?", at(9, 0))], HOW).rows), ["1"], "another screen starts from nothing");
	assert.deepEqual(Object.keys(comic.read(other, [user("1", "Hello?", at(9, 0)), june("4", "Hm.", at(9, 6))], HOW).rows), ["4"]);
	assert.deepEqual(Object.keys(comic.read(me, [user("1", "Hello?", at(9, 0)), june("4", "Hm.", at(9, 6))], HOW).rows), ["4"], "and takes nothing from the first");
});

test("a new reply is acted out in subtitles, and one being written keeps its last piece back", () => {
	const comic = living(() => art), me = comic.open();
	const said = [user("1", "Rain?", at(9, 0))];
	comic.read(me, said, HOW);
	const writing = comic.read(me, [...said, june("2", "None until four this afternoon. Take the washing in", at(9, 1), { streaming: true })], HOW).stage;
	assert.equal(writing.play, true);
	assert.deepEqual(writing.cues.map((c) => c.words), ["None until four this afternoon."]);
	const whole = comic.read(me, [...said, june("2", "None until four this afternoon. Take the washing in before then.", at(9, 1))], HOW).stage;
	assert.deepEqual(whole.cues.map((c) => c.words), ["None until four this afternoon.", "Take the washing in before then."]);
	assert.ok(whole.cues[0].murmur.length > 0 && whole.cues[0].murmur.at(-1) === 0);
	assert.equal(comic.ended(me).play, false);
});

test("whole days stand in front of the live view once, and a past day stands alone", () => {
	const comic = living(() => art), me = comic.open();
	comic.day("2026-05-01", [june("a", "Yesterday.", at(9, 0) - 864e5)]);
	comic.day("2026-05-02", [user("1", "One.", at(8, 0)), june("2", "Two.", at(8, 0))]);
	const live = [june("2", "Two.", at(8, 0)), june("3", "Three.", at(9, 0))];
	assert.deepEqual(comic.read(me, live, HOW).ids, ["a", "1", "2", "3"]);
	assert.deepEqual(comic.read(me, [june("p", "Then.", at(9, 0) - 5 * 864e5)], { ...HOW, past: "2026-04-27" }).ids, ["p"]);
	assert.deepEqual(comic.read(me, live, HOW).ids, ["a", "1", "2", "3"]);
	assert.deepEqual(comic.read(me, live, { ...HOW, filter: "yours" }).ids, ["1"]);
	assert.deepEqual(comic.read(me, live, { ...HOW, finding: true, query: "thre" }).ids, ["3"]);
});

test("her drawings come with their cels, and files with where the daemon serves them", () => {
	const comic = living(() => art), me = comic.open();
	comic.setCels(CELS);
	const said = [user("1", "Look", at(9, 0))];
	said[0].imageCount = 2;
	comic.read(me, said, HOW);
	const read = comic.read(me, [...said, june("2", "Nice.", at(9, 0), { expression: "wry", pose: "grin" })], HOW);
	assert.equal(read.stage.pose.cels, "daemon:cels/grin/");
	assert.equal(read.stage.speaks.wants, "idle-attentive", "a drawing with no mouth to move gives way to one that has it");
	assert.deepEqual(comic.read(comic.open(), said, HOW).rows["1"].files.map((f) => f.path), ["1/0", "1/1"]);
});
