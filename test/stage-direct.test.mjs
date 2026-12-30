import assert from "node:assert/strict";
import { test } from "node:test";
import * as Direct from "../desktop/direct.mjs";
import { layout } from "../desktop/stage.mjs";

const spec = (expression, tall) => ({ size: [2048, tall ? 4096 : 2900], face: [0.36, tall ? 0.06 : 0.16, 0.28, tall ? 0.09 : 0.24], figure: [0.1, 0.03, 0.8, tall ? 0.93 : 0.97], expression, tall });
const all = {};
for (const name of Object.keys({ ...Direct.GAGS, ...Direct.FIDGETS, ...Direct.POKES })) for (const step of Direct.stepsOf(name)) all[step.pose] = spec("idle", false);

test("every shot keeps her face on the stage, clear of the subtitles, and her drawing's foot out of sight", () => {
	for (const [w, h] of [[620, 585], [390, 420], [360, 260], [900, 1300], [1600, 900], [400, 700]]) {
		const foot = 62, place = layout(w, h, foot);
		for (const drawing of [spec("idle", false), spec("idle", true)]) for (const shot of ["anchor", "close", "waist", "full", "two"]) {
			const v = Direct.frame(shot, drawing, place, w, h, foot), at = `${shot} ${drawing.tall} ${w}x${h}`;
			assert.ok(v.faceX - v.face * 0.4 > 0 && v.faceX + v.face * 0.4 < w, at);
			assert.ok(v.faceY - v.face / 2 > -v.face * 0.2 && v.faceY + v.face * 0.42 <= place.slot.y + v.face * 0.4, at);
			assert.ok(Direct.frame(shot, drawing, place, w, h, foot, true).faceY >= Math.min(v.faceY, place.freeY), `${at} quiet`);
			const bottom = v.faceY + (0.99 - drawing.face[1] - drawing.face[3] / 2) / drawing.face[3] * v.face;
			if (shot !== "anchor") assert.ok(bottom >= (v.shot === "full" ? h - foot : h) - 60, `${at}: ${bottom}`);
		}
	}
});

test("on a low stage her crown is in the picture while nothing is said, and the words have their place once something is", () => {
	const w = 360, h = 157, foot = 47, place = layout(w, h, foot), drawing = spec("idle", false);
	assert.ok(Direct.frame("anchor", drawing, place, w, h, foot, true).faceY >= place.face);
	assert.equal(Direct.frame("anchor", drawing, place, w, h, foot, false).faceY, place.faceY);
	assert.equal(Direct.frame("close", drawing, place, w, h, foot, true).shot, "anchor");
	for (const low of [60, 87, 110, 157]) assert.ok(layout(w, low, foot).faceY >= layout(w, low, foot).face / 2, `${low}: her face is in the picture even over words`);
	const tall = layout(390, 420, 62);
	assert.equal(Direct.frame("anchor", drawing, tall, 390, 420, 62, true).faceY, tall.faceY, "elsewhere she stands where she did");
});

test("the camera cuts for a change of mood or a clanker, and not again at once", () => {
	const june = { who: "june" }, calm = spec("warm", false);
	assert.equal(Direct.shotOf(june, calm, false, null), "anchor");
	assert.equal(Direct.shotOf(june, spec("surprised", false), false, calm), "close");
	assert.equal(Direct.shotOf(june, spec("surprised", false), false, spec("surprised", false)), "anchor", "the same mood again is no news");
	assert.equal(Direct.shotOf(june, spec("cheering", true), false, calm), "full");
	assert.equal(Direct.shotOf({ who: "clanker" }, calm, true, null), "two");
	assert.equal(Direct.shotOf(june, spec("surprised", false), true, calm), "two", "one beside her is never behind her face");
	assert.equal(Direct.mayCut("close", "two", 1), true);
	assert.equal(Direct.mayCut("anchor", "close", 2), false);
	assert.equal(Direct.mayCut("anchor", "close", 8), true);
	assert.equal(Direct.mayCut("close", "anchor", 1), true);
});

test("work looks like what it is, and shifts", () => {
	const poses = { "working-typing-laptop": 1, "working-digging-files-front-s66008": 1, "working-digging-files-left-s66006": 1, "thinking-finger-tapping": 1 };
	assert.match(Direct.workOf("searching the mail", 0, poses).pose, /digging/);
	assert.notEqual(Direct.workOf("searching the mail", 0, poses).pose, Direct.workOf("searching the mail", 1, poses).pose);
	assert.equal(Direct.workOf("writing code", 0, poses).pose, "working-typing-laptop");
	assert.equal(Direct.workOf("thinking", 5, poses).pose, "thinking-finger-tapping");
	assert.equal(Direct.workOf("thinking", 0, {}), null);
});

test("routines take turns, she nods off when it is late, and only with the drawings there are", () => {
	let done = [];
	const seen = new Set();
	let dice = 7;
	const roll = () => (dice = (Math.imul(dice, 1103515245) + 12345) & 0x7fffffff) / 0x80000000;
	for (let i = 0; i < 1200; i++) {
		const next = Direct.nextGag(all, done, roll(), 14, 60);
		assert.ok(next && next !== "doze" && !done.slice(-12).includes(next), `${next} after ${done}`);
		if (done.length > 0) assert.notEqual(Boolean(Direct.GAGS[next]), Boolean(Direct.GAGS[done[done.length - 1]]), "a fidget and a routine by turns");
		done = done.concat(next).slice(-Direct.REMEMBERED); seen.add(next);
	}
	const missed = Object.keys({ ...Direct.GAGS, ...Direct.FIDGETS }).filter((name) => !seen.has(name));
	assert.deepEqual(missed, ["doze", "morning", "nap", "snore"], "all but her naps come round by day");
	assert.deepEqual([0, 2, 3].map((at) => Direct.asleepAt("doze", at)), [true, true, false]);
	assert.deepEqual([0, 1, 2].map((at) => Direct.asleepAt("nap", at)), [true, true, false]);
	assert.equal(Direct.asleepAt("glance", 0), false);
	assert.equal(Direct.nextGag(all, [], 0.1, 23, 60), "doze");
	assert.equal(Direct.nextGag(all, [], 0.1, 14, 4000), "doze", "or it has been quiet for long");
	assert.notEqual(Direct.nextGag(all, ["doze", "glance"], 0.1, 23, 60), "doze", "never twice running");
	assert.equal(Direct.nextGag(all, [], 0.9, 7, 6 * 3600), "morning", "she is found asleep by whoever is up first");
	assert.ok(Direct.settle(0.5, 7, 6 * 3600, []) < 1, "without a wait");
	for (const [done, hour, quiet] of [[["morning"], 7, 6 * 3600], [[], 7, 60], [[], 14, 6 * 3600]]) assert.ok(Direct.settle(0.5, hour, quiet, done) > 5);
	for (const [done, hour, quiet] of [[["morning", "glance"], 7, 6 * 3600], [[], 7, 60], [[], 14, 6 * 3600]]) assert.notEqual(Direct.nextGag(all, done, 0.9, hour, quiet), "morning", "once, early, and after a night alone");
	assert.equal(Direct.nextGag({}, [], 0.5, 14, 0), "");
});

test("pokes are minded more each time, and wake her", () => {
	assert.equal(Direct.pokeOf(0, true, all), "woken");
	for (const roll of [0, 0.5, 0.99]) assert.deepEqual([0, 1, 2, 3, 4, 9].map((n) => Direct.pokeOf(n, false, all, roll).replace(/\d$/, "")), ["first", "second", "third", "fourth", "fifth", "fifth"]);
	assert.notEqual(Direct.pokeOf(0, false, all, 0), Direct.pokeOf(0, false, all, 0.99), "and not always the same way");
	assert.equal(Direct.pokeOf(0, false, {}), "");
});

test("a movement comes round without a jump, and stands still when there is none", () => {
	for (const move of Object.keys(Direct.MOVES)) {
		assert.equal(Direct.curve(move).length, 128);
		const a = Direct.moving(move, 0), b = Direct.moving(move, Direct.MOVES[move]);
		for (const k of ["x", "y", "tilt", "head"]) assert.ok(Math.abs(a[k] - b[k]) < 1e-6, `${move} ${k}`);
	}
	assert.deepEqual(Direct.moving("", 3), { x: 0, y: 0, tilt: 0, head: 0 });
	assert.deepEqual(Direct.curve(undefined), []);
});

test("her mouth moves in the routines she makes a noise in", () => {
	for (const say of Object.keys(Direct.SAYS)) assert.ok(Direct.says(say).length > 0 && Direct.says(say).every((level) => level >= 0 && level <= 4), say);
	assert.deepEqual(Direct.says(undefined), []);
	assert.equal(Direct.saying({ say: "yawn" }, 0), 1);
	assert.equal(Direct.saying({ say: "yawn" }, 1), 4);
	assert.equal(Direct.saying({ say: "laugh" }, 1), Direct.saying({ say: "laugh" }, 0), "round again");
	assert.equal(Direct.saying({}, 1), 0);
	for (const name of [...Object.keys(Direct.GAGS), ...Object.keys(Direct.FIDGETS)]) for (const step of Direct.stepsOf(name)) assert.ok(!step.say || Direct.SAYS[step.say], name);
});

test("left alone she goes round the house by the clock, and is at her desk for anyone who needs her", () => {
	const rooms = ["study", "living-room", "kitchen", "reading-nook", "hallway"], day = 86400000, at = (ms, hour, quiet = 9000, done = ["morning"]) => Direct.whereabouts(ms, hour, quiet, done, rooms);
	assert.equal(at(1e12, 14, 60), "study", "just spoken to");
	assert.equal(at(1e12, 7, 5 * 3600, []), "study", "asleep at her desk, until somebody finds her");
	assert.equal(Direct.whereabouts(1e12, 20, 9000, [], ["study"]), "study", "nowhere else to go");
	const found = {};
	for (let n = 0; n < 7 * 48; n++) {
		const ms = n * 1800000 + 5 * day, hour = (n % 48) / 2, where = at(ms, hour);
		assert.equal(at(ms + 1799000, hour), where, "she stays for the half hour");
		found[where] = (found[where] ?? 0) + 1;
	}
	for (const room of rooms) assert.ok(found[room] > 20, `${room}: ${JSON.stringify(found)}`);
	const wake = (d) => Array.from({ length: 34 }, (_, i) => at((d * 48 + 12 + i) * 1800000, 6 + i / 2)).join();
	assert.notEqual(wake(6), wake(7), "no day is the last one again");
});

test("each room has routines of its own, and nothing at a desk happens away from it", () => {
	const desk = /laptop|naps-at-desk|digging-files|clipboard|papers|writing-notes/;
	let dice = 3;
	const roll = () => (dice = (Math.imul(dice, 1103515245) + 12345) & 0x7fffffff) / 0x80000000;
	for (const where of ["kitchen", "reading-nook", "living-room", "hallway"]) {
		let done = [];
		for (let i = 0; i < 300; i++) {
			const next = Direct.nextGag(all, done, roll(), i % 24, i % 2 ? 60 : 4000, where);
			assert.ok(next, where);
			for (const step of Direct.stepsOf(next)) assert.doesNotMatch(step.pose, desk, `${next} in the ${where}`);
			done = done.concat(next).slice(-Direct.REMEMBERED);
		}
		const walk = Direct.stepsOf("to-" + where), gone = walk.findIndex((s) => s.room === where);
		assert.ok(walk[gone].hidden > 0 && walk[gone - 1].to === "left" && walk[gone + 1].from === "right", "the room changes while she is out of it");
	}
	assert.match(Direct.nextGag(all, ["glance"], 0, 14, 60, "kitchen"), /teatime|cookie|noodles|coffee|empty|kind/);
});
