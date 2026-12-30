import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { test } from "node:test";
import * as Acts from "../desktop/clanker-acts.mjs";
import * as Direct from "../desktop/direct.mjs";
import * as Floor from "../desktop/floor.mjs";
import { BUMPS } from "../desktop/radio.mjs";
import * as Sounds from "../desktop/sounds.mjs";

test("the setting starts on answers, and only everything lets June and the clankers sound by themselves", () => {
	assert.equal(Sounds.levelOf(undefined), "answers");
	assert.equal(Sounds.levelOf("loud"), "answers");
	assert.deepEqual(Sounds.LEVELS.map((level) => [Sounds.may(level, true, "giggle"), Sounds.may(level, false, "keys")]), [[false, false], [false, false], [true, false], [true, true]]);
	assert.deepEqual(Sounds.LEVELS.map(Sounds.nextLevel), ["clicks", "answers", "everything", "off"]);
	assert.deepEqual(Object.keys(Sounds.NAMES), Sounds.LEVELS);
});

test("on clicks only the user's own presses sound", () => {
	assert.deepEqual(Sounds.EFFECTS.concat(Sounds.VOICE).filter((name) => Sounds.may("clicks", true, name)).sort(), ["poke", "send"]);
});

test("every bumper of the radio has its sting, and no file is left over", () => {
	assert.deepEqual(Sounds.LEVELS.filter(Sounds.music), ["answers", "everything"]);
	assert.deepEqual(readdirSync(new URL("../desktop/sounds/radio/", import.meta.url)).sort(), [...Object.keys(BUMPS), "rimshot"].map((name) => `${name}.ogg`).sort());
});

test("every sound has its file, and falls within the step or errand it belongs to", () => {
	const used = new Set(["poke", "send", "slide"]), known = (name, where) => { assert.ok(Sounds.EFFECTS.includes(name) || Sounds.VOICE.includes(name), `${name} in ${where}`); used.add(name); };
	for (const file of Sounds.EFFECTS.flatMap(Sounds.filesOf)) assert.ok(existsSync(new URL(`../desktop/sounds/${file}.wav`, import.meta.url)), file);
	assert.deepEqual(readdirSync(new URL("../desktop/sounds/", import.meta.url)).filter((file) => !file.startsWith("tape-") && file !== "radio").sort(), Sounds.EFFECTS.flatMap(Sounds.filesOf).map((name) => `${name}.wav`).sort(), "and no file is left over");
	for (const name of Object.keys({ ...Direct.GAGS, ...Direct.FIDGETS, ...Direct.REACTIONS, ...Direct.POKES, ...Direct.WALKS })) Direct.stepsOf(name).forEach((step, i, all) => {
		for (const roll of [0, 0.99]) for (const [sound, at] of Sounds.ofStep(name, i, step.mark, step, all[i - 1], roll)) { known(sound, name); assert.ok(at >= 0 && at < step.s + (step.hidden ?? 0), `${sound} at ${at} of ${name} ${i}`); }
	});
	for (const words of ["checking the mail", "writing", "asking a clanker", "thinking"]) for (let n = 0; n < 5; n++) {
		const { pose } = Direct.workOf(words, n, new Proxy({}, { get: () => true }));
		for (const [sound, at] of Sounds.ofHands(pose, Direct.WORK_EVERY, "")) { known(sound, pose); assert.ok(at + 3 < Direct.WORK_EVERY, `${sound} at ${at} of ${pose}`); }
	}
	for (const [name, act] of Object.entries(Acts.ACTS)) for (const [at, sound] of act.heard ?? []) { known(sound, name); assert.ok(at >= 0 && at < act.long, `${sound} at ${at} of ${name}`); }
	for (const name of Object.keys(Floor.ERRANDS)) {
		const e = Floor.errand(2, [], [0, 0.5, 0], name);
		for (const [sound, at] of Sounds.ofErrand(e)) { known(sound, name); assert.ok(at >= 0 && at < e.seconds, `${sound} in ${name}`); }
	}
	for (const roll of [0, 0.2, 0.45]) for (const [sound] of Sounds.ofWait(roll > 0.3 ? 3 : 0, roll).concat(Sounds.ofWait(1, roll))) known(sound, "waiting");
	for (const mood of ["exasperated", "laughing", "surprised", "confused", "indignant", "smug"]) for (const roll of [0, 0.2, 0.49]) { const name = Sounds.ofReply(mood, roll); known(name, mood); assert.ok(Sounds.lasts(name) > 0 && Sounds.lasts(name) < 1.5, `her words wait for ${name}`); }
	assert.deepEqual(Sounds.EFFECTS.concat(Sounds.VOICE).filter((name) => !used.has(name)), [], "none is there for nothing");
	assert.ok(Sounds.ofErrand(Floor.errand(2, [], [0, 0.5, 0], "mug")).some(([sound]) => sound === "mug"), "a mug breaks like a mug");
	assert.deepEqual(Sounds.ofStep("gum", 3, "bang"), [["gum", 0]], "the bubble bursts, and nobody gasps over it");
	assert.deepEqual(Sounds.ofStep("fly", 2, "bang"), [["startle", 0.05]]);
	assert.deepEqual([1, 3].map((i) => Sounds.ofStep("to-kitchen", i, undefined)[0][0]), ["steps", "steps"]);
});

test("what her hands do is heard, at work and in a routine", () => {
	const laptop = { pose: "working-typing-laptop", s: 4.5 };
	assert.deepEqual(Sounds.ofStep("nails", 3, undefined, laptop, null), [["keys", 0.6]], "a short spell of typing is one burst");
	assert.equal(Sounds.ofHands("working-typing-laptop", Direct.WORK_EVERY, "").length, 3, "at work she goes on typing");
	assert.deepEqual(Sounds.ofHands("idle-headset-adjust-front", 3, "idle-attentive"), [["headset", 0.5]]);
	assert.deepEqual(Sounds.ofHands("idle-headset-adjust-front", 3, "idle-headset-adjust-front"), [], "what is done once is not done again");
	assert.deepEqual(Sounds.ofStep("kind", 3, undefined, { pose: "gentle-offering-mug-front", s: 4, hidden: 1 }, null).at(-1), ["clink", 1.4], "nothing sounds before she is there");
	assert.deepEqual(Sounds.ofHands("idle-attentive", 14, ""), []);
});

test("she utters something where it fits, not every time, and never twice for one drawing", () => {
	const palm = { pose: "exasperated-facepalm", s: 3 }, start = { pose: "surprised-startled-front", s: 1.5 };
	assert.deepEqual(Sounds.ofStep("fourth", 0, undefined, palm, null, 0), [["palm", 0.3], ["ugh", 0.7]], "her hand lands before she groans");
	assert.deepEqual([0, 0.9].map((roll) => Sounds.ofStep("moustache", 3, undefined, start, null, roll).at(-1)[0]), ["oh", "ah"]);
	assert.deepEqual(Sounds.ofStep("moustache", 4, undefined, start, start, 0), [], "she stays as she is");
	assert.deepEqual(Sounds.ofStep("gum", 3, "bang", start, null, 0), [["gum", 0]], "the bubble has it to itself");
	assert.equal(Sounds.ofStep("first", 0, undefined, { pose: "curious-head-tilt-front", s: 2.6 }, null, 0)[0][0], "oof");
	assert.deepEqual([0, 1, 2, 3, 4, 40].map((n) => Sounds.ofWait(n, 0).map(([sound]) => sound).join()), ["mhm", "hmm", "", "umm", "", ""], "a long wait goes quiet");
	assert.deepEqual([0, 1, 3, 7].map((n) => Sounds.ofWait(n, 0.95)), [[], [], [], []]);
	assert.equal(Sounds.ofReply("warm", 0), "");
	assert.equal(Sounds.ofReply("laughing", 0.7), "");
	assert.equal(Sounds.ofReply("laughing", 0.1), "giggle");
});
