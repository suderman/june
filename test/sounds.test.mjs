import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import * as Direct from "../desktop/direct.mjs";
import * as Floor from "../desktop/floor.mjs";
import * as Sounds from "../desktop/sounds.mjs";

test("the setting starts on answers, and only everything lets June and the clankers sound by themselves", () => {
	assert.equal(Sounds.levelOf(undefined), "answers");
	assert.equal(Sounds.levelOf("loud"), "answers");
	assert.deepEqual(Sounds.LEVELS.map((level) => [Sounds.may(level, true), Sounds.may(level, false)]), [[false, false], [true, false], [true, true]]);
	assert.deepEqual(["off", "answers", "everything"].map(Sounds.nextLevel), ["answers", "everything", "off"]);
});

test("every sound has its file, and falls within the step or errand it belongs to", () => {
	const used = new Set(["poke", "send", "slide"]), known = (name, where) => { assert.ok(Sounds.EFFECTS.includes(name), `${name} in ${where}`); used.add(name); };
	for (const name of Sounds.EFFECTS) assert.ok(existsSync(new URL(`../desktop/sounds/${name}.wav`, import.meta.url)), name);
	for (const name of Object.keys({ ...Direct.GAGS, ...Direct.FIDGETS, ...Direct.REACTIONS, ...Direct.POKES, ...Direct.WALKS })) Direct.stepsOf(name).forEach((step, i) => {
		for (const [sound, at] of Sounds.ofStep(name, i, step.mark)) { known(sound, name); assert.ok(at >= 0 && at < step.s + (step.hidden ?? 0), `${sound} at ${at} of ${name} ${i}`); }
	});
	for (const name of Object.keys(Floor.ERRANDS)) {
		const e = Floor.errand(2, [], [0, 0.5, 0], name);
		for (const [sound, at] of Sounds.ofErrand(e)) { known(sound, name); assert.ok(at >= 0 && at < e.seconds, `${sound} in ${name}`); }
	}
	assert.deepEqual(Sounds.EFFECTS.filter((name) => !used.has(name)), [], "none is there for nothing");
	assert.ok(Sounds.ofErrand(Floor.errand(2, [], [0, 0.5, 0], "mug")).some(([sound]) => sound === "mug"), "a mug breaks like a mug");
	assert.deepEqual(Sounds.ofStep("gum", 3, "bang"), [["gum", 0]], "the bubble bursts, and nobody gasps over it");
	assert.deepEqual(Sounds.ofStep("fly", 2, "bang"), [["startle", 0.05]]);
	assert.deepEqual([1, 3].map((i) => Sounds.ofStep("to-kitchen", i, undefined)[0][0]), ["steps", "steps"]);
});
