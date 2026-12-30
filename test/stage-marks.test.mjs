import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as Direct from "../desktop/direct.mjs";
import * as Marks from "../desktop/marks.mjs";

test("every sign a routine, a poke or a reaction asks for is drawn, in a balloon", () => {
	for (const all of [Direct.GAGS, Direct.FIDGETS, Direct.POKES, Direct.REACTIONS])
		for (const name of Object.keys(all)) for (const step of Direct.stepsOf(name)) if (step.mark) assert.ok(Marks.MARKS[step.mark], `${name}: ${step.mark}`);
	for (const [name, mark] of Object.entries(Marks.MARKS)) {
		assert.ok(Marks.BALLOONS[mark.balloon], name);
		assert.ok(["wait", "bob", "shake", "beat"].includes(mark.moves), name);
		for (const part of mark.parts) assert.match(part.d, /^M[-\d. ACLMZ]+$/);
	}
});
test("a feeling has its sign and a calm one none", () => {
	assert.equal(Marks.signOf("exasperated"), "anger");
	assert.equal(Marks.signOf("confused"), "what");
	assert.equal(Marks.signOf("gentle"), "");
	assert.equal(Marks.signOf(""), "");
	for (const e of ["exasperated", "indignant", "confused", "surprised", "laughing", "cheering", "bashful"]) assert.ok(Marks.MARKS[Marks.signOf(e)], e);
});
test("a sign is always whole on the stage and clear of her face", () => {
	for (const w of [320, 411, 620, 1400]) for (const face of [60, 140, 300, 520]) for (const at of [0.3, 0.5, 0.7]) {
		const p = Marks.signPlace({ faceX: w * at, faceY: 180, face }, w);
		assert.ok(p.x >= 8 && p.x + p.size <= w && p.y >= 8, `${w} ${face}`);
	}
	const p = Marks.signPlace({ faceX: 360, faceY: 240, face: 190 }, 620);
	assert.ok(p.x + p.size <= 360 - 190 / 2);
});
test("June answers a mishap differently each time, and only with drawings she has", () => {
	const all = {};
	for (const steps of Object.values(Direct.REACTIONS)) for (const step of steps) all[step.pose] = {};
	const done = [];
	for (let i = 0; i < 200; i++) {
		const name = Direct.reactionOf(all, done, (i * i * 0.6180339) % 1);
		assert.ok(!done.slice(-2).includes(name), name);
		done.push(name);
	}
	assert.equal(new Set(done).size, Object.keys(Direct.REACTIONS).length);
	assert.equal(Direct.reactionOf({}, [], 0.5), "");
});

test("a poke's drawings play through once, each on the sheet, and then it is gone", () => {
	const { rate, frames, ways, side } = Marks.POW, sheet = readFileSync(new URL("../desktop/pow.webp", import.meta.url));
	assert.equal(sheet.toString("latin1", 12, 16), "VP8X", "with its transparency");
	assert.deepEqual([sheet.readUIntLE(24, 3) + 1, sheet.readUIntLE(27, 3) + 1], [frames * side, ways * side]);
	assert.deepEqual(Array.from({ length: frames }, (_, i) => Marks.powAt((i + 0.5) / rate)), Array.from({ length: frames }, (_, i) => i));
	assert.equal(Marks.powAt(frames / rate), -1);
	assert.equal(Marks.powAt(-0.1), -1);
	assert.ok(Marks.powSize(200, 2) > Marks.powSize(200, 0), "each in a row is bigger");
	assert.ok(Marks.powSize(20, 0) >= 110 && Marks.powSize(900, 9) <= 250 * 1.3 + 1e-9);
});

test("she sleeps in a bigger cloud than she thinks in, and it is always whole", () => {
	const frame = { faceX: 200, faceY: 180, face: 190 }, dots = Marks.signPlace(frame, 620, "dots"), sleep = Marks.signPlace(frame, 620, "sleep");
	assert.ok(sleep.size > dots.size * 1.2);
	assert.ok(sleep.x >= 8 && sleep.y >= 8);
});
