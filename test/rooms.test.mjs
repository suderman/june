import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { ableTo, stepsOf } from "../desktop/direct.mjs";
import { changed, clearOf, drawingOf, glowOf, KEYS, lasts, noticeOf, NOTICES, onGlass, onHer, pointIn, poked, soundsOf, thingAt, thingsIn, visitAt, visitorOf } from "../desktop/rooms.mjs";
import { placeRoom } from "../desktop/scenery.mjs";
import { EFFECTS } from "../desktop/sounds.mjs";

const lamp = { id: "lamp", file: "l.webp", at: [0.2, 0.4, 0.2, 0.3], size: [10, 10], columns: 2, frames: 4, stays: true };
const books = { id: "books", file: "b.webp", at: [0.25, 0.45, 0.05, 0.05], size: [10, 10], columns: 2, frames: 6 };
const index = { things: { study: { dark: [lamp, books], light: [books] } }, window: [
	{ id: "bird", file: "v.webp", size: [100, 50], columns: 2, frames: 4, loops: true, path: [[0, -0.2, 0.5, 0.4, 0], [1, 0.5, 0.5, 0.4, 0], [2, 0.5, 0.5, 0.4, 0], [3, 1.2, 0.5, 0.4, 90, "in"]] },
	{ id: "owl", when: { night: true } }, { id: "snow", when: { falling: "snow" } }, { id: "plane", when: { dry: true, seasons: ["summer"] } }, { id: "rockets", when: { night: true, days: ["12-31"] } },
] };

test("a poke finds the smallest thing under it, in a room mirrored or not", () => {
	assert.equal(thingAt(index.things.study.dark, 0.27, 0.47).id, "books");
	assert.equal(thingAt(index.things.study.dark, 0.22, 0.65).id, "lamp");
	assert.equal(thingAt(index.things.study.dark, 0.7, 0.5), null);
	assert.equal(thingAt([books], 0.24, 0.44), null);
	assert.equal(thingAt([books], 0.24, 0.44, 0.012).id, "books", "a finger is wider");
	assert.deepEqual(thingsIn(index, "study", false), [books]);
	assert.deepEqual(thingsIn(index, "attic", true), []);
	assert.deepEqual(thingsIn({}, "study", true), []);
	for (const centre of [0.2, 0.7]) {
		const place = placeRoom({ width: 3200, height: 2000, window: { x: centre - 0.1, y: 0.2, w: 0.2, h: 0.3 } }, 640, 320, "right");
		const [fx, fy] = pointIn(place, place.window.x + place.window.w / 2, place.window.y + place.window.h / 2);
		assert.ok(Math.abs(fx - centre) < 1e-9 && Math.abs(fy - 0.35) < 1e-9);
		assert.ok(onGlass(place.window, place.window.x + 1, place.window.y + 1) && !onGlass(place.window, place.window.x - 1, place.window.y + 1));
	}
	assert.equal(onGlass(null, 1, 1), false);
	assert.deepEqual([onHer(0, 0), onHer(0.8, 0), onHer(0.8, 1.4), onHer(-1.1, 2), onHer(0, -1)], [true, false, true, false, false]);
});

test("a thing plays once, and one that stays goes there and back by turns", () => {
	const one = poked(books, null, 10);
	assert.deepEqual([9.9, 10, 10.25, 10.59, 10.61].map((t) => drawingOf(books, one, t)), [-1, 0, 2, 5, -1]);
	assert.equal(poked(books, one, 10.3), null, "not while it moves");
	assert.equal(poked(books, one, 11).back, false);
	const off = poked(lamp, null, 1), on = poked(lamp, off, 5);
	assert.equal(drawingOf(lamp, off, 100), 3);
	assert.deepEqual([on.back, drawingOf(lamp, on, 5), drawingOf(lamp, on, 5.35), drawingOf(lamp, on, 6)], [true, 3, 0, -1]);
	assert.deepEqual([changed(lamp, off, 2), changed(lamp, on, 6), changed(books, one, 11), changed(lamp, null, 1)], [true, false, false, false]);
	assert.equal(poked(lamp, on, 7).back, false);
	assert.deepEqual([glowOf(lamp, 0.5), glowOf({ lit: true }, 0), glowOf({ lit: true }, 1), glowOf({ lit: 0.5 }, 1)], [0, 0, 0.85, 0.425]);
});

test("who comes to the window goes by the hour, the season and the weather, and not twice running", () => {
	const ids = (hour, season, falling, day) => { const out = new Set(); for (let r = 0; r < 1; r += 0.05) out.add(visitorOf(index, [], r, hour, season, falling, day)?.id); return [...out].sort(); };
	assert.deepEqual(ids(12, "winter", ""), ["bird"]);
	assert.deepEqual(ids(12, "summer", ""), ["bird", "plane"]);
	assert.deepEqual(ids(12, "summer", "rain"), ["bird"]);
	assert.deepEqual(ids(23, "winter", "snow"), ["bird", "owl", "snow"]);
	assert.deepEqual(ids(23, "winter", "", "12-31"), ["rockets"], "a day of its own comes first");
	for (let r = 0; r < 1; r += 0.1) assert.equal(visitorOf(index, ["bird"], r, 23, "winter", "").id, "owl");
	assert.equal(visitorOf({}, [], 0, 12, "summer", ""), null);
});

test("a visitor keeps to its path across the glass and is gone at its end", () => {
	const v = index.window[0];
	assert.equal(lasts(v), 3);
	assert.equal(visitAt(v, -0.1, 200, 100), null);
	assert.equal(visitAt(v, 3, 200, 100), null);
	const mid = visitAt(v, 1.5, 200, 100);
	assert.deepEqual([mid.w, mid.h, mid.x + mid.w / 2, mid.y + mid.h / 2, mid.turn], [80, 40, 100, 50, 0]);
	assert.equal(mid.frame, 15 % 4);
	assert.ok(visitAt(v, 2.5, 200, 100).x < 100, "hurried into: it starts slowly");
	const seen = clearOf({ x: -20, w: 200 }, 300, { x: 100, half: 40 });
	assert.deepEqual(seen, { x: 20, w: 60 }, "what shows of the glass beside her");
	assert.deepEqual(clearOf({ x: 10, w: 200 }, 300, { x: 60, half: 40 }), { x: 90, w: 110 }, "the wider side");
	assert.deepEqual([clearOf({ x: 10, w: 100 }, 300, { x: 250, half: 40 }), clearOf({ x: 10, w: 300 }, 200, null)], [{ x: 0, w: 100 }, { x: 0, w: 190 }]);
	const beside = visitAt(v, 1.5, 200, 100, seen);
	assert.deepEqual([beside.x + beside.w / 2, beside.h], [50, 30]);
	const sat = visitAt(Object.assign({}, v, { sits: true, path: [[0, 0.5, 1, 0.4, 0], [1, 0.5, 0, 0.4, 0], [2, 0.5, 0, 0.4, 0]] }), 1, 100, 300);
	assert.equal(sat.y + sat.h, 300, "on the sill, however high the window");
	const held = Object.assign({}, v, { holds: [[0, 0, 1], [1, 3]] });
	assert.deepEqual([0, 0.1, 0.2, 1.5].map((t) => visitAt(held, t, 200, 100).frame), [0, 1, 0, 3]);
});

test("every sound and every answer of June's is there", () => {
	const all = {};
	for (const name of Object.values(NOTICES).flat()) { assert.ok(stepsOf(name).length > 0, name); for (const s of stepsOf(name)) all[s.pose] = {}; }
	const able = ableTo(all);
	for (const key of KEYS) {
		assert.ok(soundsOf(key).length > 0, key);
		for (const [sound] of soundsOf(key)) assert.ok(EFFECTS.includes(sound) && existsSync(new URL(`../desktop/sounds/${sound}.wav`, import.meta.url)), `${key}: ${sound}`);
		assert.ok(able.includes(noticeOf(key, false, able, [], 0, 0.5)), key);
	}
	assert.equal(noticeOf("study/books", false, able, [], 0.99, 0), "", "she lets some go by");
	assert.notEqual(noticeOf("living-room/picture", false, able, [], 0.99, 0), "", "but never a crooked picture");
	assert.equal(noticeOf("study/lamp", true, able, [], 0, 0), "", "nothing to say to a lamp put on again");
	assert.equal(noticeOf("study/books", false, [], [], 0, 0), "");
	const first = noticeOf("study/books", false, able, [], 0, 0);
	assert.notEqual(noticeOf("study/books", false, able, [first], 0, 0), first);
	assert.deepEqual(soundsOf("nothing"), []);
});
