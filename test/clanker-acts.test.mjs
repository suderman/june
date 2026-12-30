import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import * as Acts from "../desktop/clanker-acts.mjs";
import * as Floor from "../desktop/floor.mjs";
import { CLANKER_STATES, clankerPuppet, mergeClankers, readClankers } from "../desktop/clankers.mjs";
import { EFFECTS } from "../desktop/sounds.mjs";
import { parseManifest } from "../src/avatar.ts";
import { living } from "../android/js/living.mjs";

const states = Object.keys(CLANKER_STATES);
const own = ["body", "top", "lens"], shared = [...new Set(Acts.PLACES.map(Acts.pieceOf))].filter((p) => p !== "eye" && !own.includes(p));
const manifest = JSON.parse(readFileSync(new URL("../templates/avatar/manifest.json", import.meta.url), "utf8"));
const box = [0.1, 0.1, 0.2, 0.2], glass = [0.5, 0.4, 0.1, 0.1, 0, 0.5, 0.4, 0.1], disc = [0.5, 0.8, 0.2, 0.05, 0];
function withPieces(names = ["claude", "generic"]) {
	const m = structuredClone(manifest);
	Object.assign(m.clankers.states.idle, { glass, disc });
	m.clankers.puppet = { boxes: Object.fromEntries([...names.flatMap((n) => own.map((p) => [`${n}/${p}`, box])), ...shared.map((p) => [`parts/${p}`, box])]) };
	return m;
}

test("every state has several things to do, and more to say with its hands", () => {
	for (const state of states) {
		assert.ok(Acts.actsOf(state, false).length >= 3, state);
		// Never the same twice running.
		const done = [];
		for (let i = 0; i < 30; i++) { const name = Acts.nextAct(state, i % 2 === 0, done, (i * 0.618) % 1); assert.notEqual(name, done.at(-1), state); done.push(name); }
	}
	assert.deepEqual([0, 1, 2, 9].map(Acts.pokedAct), ["poked1", "poked2", "poked3", "poked3"]);
});

test("an act starts and ends in its state's stance, in pieces that all have a place", () => {
	const at = JOINT("tilt");
	for (const [name, act] of Object.entries(Acts.ACTS)) for (const state of act.for.length ? act.for : ["idle"]) {
		const p = Acts.perform(state, name, 0.3), still = Acts.still(state), end = Acts.jointsAt(p, p.seconds, []);
		assert.ok(p.joints.length === Acts.JOINTS.length && p.seconds > 0.5, name);
		end.forEach((v, i) => assert.ok(Math.abs(i === at ? (((v - still[i]) % 360) + 540) % 360 - 180 : v - still[i]) < 2, `${name} in ${state} leaves its ${Acts.JOINTS[i]} at ${v}, not ${still[i]}`));
		for (let t = 0; t <= p.seconds; t += 0.1) {
			const now = Acts.assembled(Acts.jointsAt(p, t, []));
			for (const place of Object.keys(now.pieces)) assert.ok(Acts.PLACES.includes(place) && now.pieces[place].m.every(Number.isFinite), `${name} ${place}`);
			for (const b of p.bits) assert.ok(Acts.bitAt(b, t).every(Number.isFinite), name);
		}
		for (const [, sound] of p.heard) assert.ok(EFFECTS.includes(sound), `${name} sounds like ${sound}`);
		for (const [, eye] of p.eyes) assert.ok(eye === "" || states.includes(eye), `${name} looks ${eye}`);
		for (const b of p.bits) assert.ok(Floor.SHAPES[b.kind] || shared.includes(b.kind), `${name} throws ${b.kind}`);
	}
	function JOINT(name) { return Acts.JOINTS.indexOf(name); }
});

test("one act runs into the next by the short way round", () => {
	const from = Acts.still("idle"), to = Acts.still("working"), tilt = Acts.JOINTS.indexOf("tilt");
	from[tilt] = 355;
	assert.ok(Math.abs(Acts.between(from, to, 0.5, [])[tilt]) < 10);
	assert.deepEqual(Acts.between(from, to, 1, []), to);
});

test("an errand's clankers have acts for it, and a poked one comes apart", () => {
	for (const name of Object.keys(Floor.ERRANDS)) for (const a of Floor.errand(3, [], [0.1, 0.4, 0.1], name).actors) for (const [, act] of a.acts) assert.ok(act === "" || Acts.ACTS[act], `${name} ${act}`);
	const e = Floor.errand(1, [], [0, 0.5, 0], "bump"), now = Floor.struck(e, 0, 1, 0.2, 0.5, { left: 0, right: 1, top: 0, bottom: 1, wide: 0.6 }, 0.4);
	assert.deepEqual(now.actors[0].acts.map((one) => one[1]), ["soar", "tossed", "wrecked", "limp"]);
});

test("a set's pieces are read with it, a harness without its own body has the generic one's, and a set without them has the drawings", () => {
	const set = mergeClankers([readClankers(parseManifest(withPieces()), "daemon:")]);
	const claude = clankerPuppet(set, "claude-code"), other = clankerPuppet(set, "gemini");
	assert.equal(claude.pieces.body.url, "daemon:clankers/claude/body.webp");
	assert.equal(other.pieces.body.url, "daemon:clankers/generic/body.webp");
	assert.equal(other.pieces.wrench.url, "daemon:clankers/parts/wrench.webp");
	assert.deepEqual(claude.glass, glass);
	assert.equal(clankerPuppet(mergeClankers([readClankers(parseManifest(manifest), "")]), "claude"), null);
	for (const boxes of [{ "claude/body": [0, 0, 2, 1] }, { "../body": box }, []]) { const m = withPieces(); m.clankers.puppet = { boxes }; assert.throws(() => parseManifest(m), /puppet/); }
});

test("the phone gets the same pieces, joints and acts", () => {
	const set = mergeClankers([readClankers(parseManifest(withPieces()), "daemon:")]), comic = living(() => ({ poses: {}, rooms: {}, companions: set })), sent = (v) => JSON.parse(JSON.stringify(v));
	const rig = sent(comic.rig());
	assert.deepEqual(Object.keys(rig.stills), states);
	assert.ok(rig.stills.idle.every(Number.isFinite) && rig.places.length === Acts.PLACES.length && Object.values(rig.rig.held).flat().every((p) => shared.includes(p)));
	assert.equal(sent(comic.kit("pi")).pieces.body.url, "daemon:clankers/generic/body.webp");
	assert.equal(comic.perform("working", "poked:4", false, [], 0.2, 0).name, "poked3");
	assert.ok(Acts.actsOf("working", false).includes(comic.perform("working", "", false, [], 0.2, 1).name));
	const e = sent(comic.floor([{ harness: "claude" }, { harness: "pi" }], [], [0.2, 0.3, 0.4], 0, "checklist")), plays = e.actors[0].plays;
	assert.ok(plays.length > 1 && plays[0][0] === 0 && plays.every((p, i) => i === 0 || p[0] > plays[i - 1][0]));
	const now = sent(comic.struck(e, 0, 1, { faceX: 200, faceY: 200, face: 90, zoom: 1, absent: false }, 411, 700, 60, 300, 0.4));
	assert.deepEqual(now.actors[0].plays.slice(-3).map((p) => p[1].name), ["tossed", "wrecked", "limp"]);
});
