import assert from "node:assert/strict";
import { test } from "node:test";
import * as Stage from "../desktop/stage.mjs";

test("only a performance at full motion gets an entrance", () => {
	const jolt = { who: "june", beat: "jolt" };
	assert.equal(Stage.entrance(jolt, true, "full", true), "jolt");
	assert.equal(Stage.entrance(jolt, false, "full", true), "cut");
	assert.equal(Stage.entrance(jolt, true, "still", true), "cut");
	assert.equal(Stage.entrance({ who: "june" }, true, "full", true), "blink");
	assert.equal(Stage.entrance({ who: "june" }, true, "full", false), "cut");
});

test("a mouth held at one level flaps, and is shut outside the track", () => {
	assert.deepEqual([0, 1, 2, 3].map((i) => Stage.lips("4440", i)), [4, 2, 4, 0]);
	assert.equal(Stage.lips("444", -1), 0);
	assert.equal(Stage.lips("444", 3), 0);
	assert.equal(Stage.lips(null, 0), 0);
	assert.ok(Stage.murmur("one two").endsWith("0"));
});

test("June, the subtitles and a clanker keep clear of each other at every size", () => {
	for (let w = 320; w <= 1600; w += 40) for (let h = 190; h <= 1100; h += 10) {
		const l = Stage.layout(w, h), at = `${w}x${h}`;
		assert.ok(l.faceY + l.face * 0.5 <= l.slot.y + 0.01, `${at} her chin`);
		assert.ok(l.faceY - l.face * 0.75 >= 0 && l.faceX + l.face * 0.6 <= w, `${at} her head`);
		assert.ok(l.slot.x >= 0 && l.slot.x + l.slot.w <= w && l.slot.y + l.slot.h <= h, at);
		assert.ok(l.crewX - l.crew * 0.75 >= 0 && l.crewX + l.crew * 0.75 <= l.faceX - l.face * 0.4, `${at} the clanker`);
		assert.ok(l.crewY + l.crew * 0.7 + 20 <= l.slot.y || l.crewY === l.crew * 0.75, `${at} its name keeps clear of the subtitles`);
	}
	assert.equal(Stage.layout.length, 2, "nothing but the stage's own size moves her");
});

test("she listens while the user or a clanker speaks", () => {
	assert.equal(Stage.poseOf({ who: "user", pose: "x" }), Stage.LISTENING);
	assert.equal(Stage.poseOf({ who: "clanker" }), Stage.LISTENING);
	assert.equal(Stage.poseOf({ who: "june", pose: "x" }), "x");
	assert.equal(Stage.poseOf({ who: "june" }), Stage.LISTENING);
});

test("she idles in a drawing that can blink", () => {
	const poses = { "idle-attentive": { eyes: {} }, grin: { eyes: {} }, stern: { eyes: null } };
	assert.equal(Stage.idles(poses, "grin"), "grin");
	assert.equal(Stage.idles(poses, "stern"), "idle-attentive");
	assert.equal(Stage.idles(poses, "unknown"), "idle-attentive");
	assert.equal(Stage.idles({ "idle-attentive": { eyes: null }, stern: { eyes: null } }, "stern"), "stern", "with no eyes anywhere she keeps her face");
});
