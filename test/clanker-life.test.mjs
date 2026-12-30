import assert from "node:assert/strict";
import { test } from "node:test";
import { LOOP, PARTS, RATE, life, track } from "../desktop/clanker-life.mjs";
import { CLANKER_STATES, clankerArt, clankerName, mergeClankers, readClankers } from "../desktop/clankers.mjs";
import { parseManifest } from "../src/avatar.ts";
import { readFileSync } from "node:fs";

const states = Object.keys(CLANKER_STATES);

test("every state has habits of its own that come round to where they began", () => {
	const seen = new Set();
	for (const state of states) {
		seen.add(JSON.stringify(track(state)));
		const from = life(state, 0), round = life(state, LOOP), just = life(state, LOOP - 1e-6);
		assert.deepEqual(round, from, state);
		// A spiral has gone round whole; nothing else jumps as the round begins again.
		for (const part of PARTS) assert.ok(Math.abs(part === "spin" ? Math.round(just.spin) - just.spin : just[part] - from[part]) < 0.01, `${state} ${part}`);
	}
	assert.equal(seen.size, states.length);
	assert.deepEqual(life("unheard-of", 3), life("idle", 3));
});

test("the light keeps to the glass, and an eye is open where it stands still", () => {
	for (const state of states) {
		assert.ok(life(state, 0).tall > 0.7, `${state} is not caught in a blink`);
		for (let t = 0; t < LOOP; t += 0.02) {
			const now = life(state, t);
			assert.ok(Object.values(now).every(Number.isFinite));
			assert.ok(Math.hypot(now.x, now.y) < 0.5 && now.tall > 0.04 && now.lid >= 0 && now.lid <= 1 && now.thrust > 0.05 && now.thrust < 1.6, `${state} at ${t}`);
		}
	}
	// It shuts its eye now and then, and only for an instant.
	const shut = Array.from({ length: LOOP * 100 }, (_, i) => life("idle", i / 100).tall < 0.3);
	assert.ok(shut.some(Boolean) && shut.filter(Boolean).length < LOOP * 100 * 0.1);
});

test("the phone's track holds what the desktop draws", () => {
	const kept = track("reporting");
	assert.equal(kept.length, (LOOP * RATE + 1) * PARTS.length);
	const at = 4.35 * RATE, now = life("reporting", 4.35);
	PARTS.forEach((part, n) => assert.ok(Math.abs(kept[at * PARTS.length + n] - now[part]) < 0.001, part));
});

test("a clanker borrowing the idle drawing keeps its own mood, and art without the measures is drawn as it is", () => {
	const states = { idle: { eye: [0.5, 0.4], body: [0.2, 0.2, 0.6, 0.6], glass: [0.47, 0.35, 0.17, 0.15, -24, 0.49, 0.38, 0.12], disc: [0.5, 0.83, 0.23, 0.035, 0] } };
	const set = (glass) => mergeClankers([readClankers({ clankers: { size: [8, 8], states: glass ? states : {}, harnesses: { codex: { idle: { file: "a.png", play: "still" } } } } }, "x/")]);
	const asks = clankerArt(set(true), "codex", "asking");
	assert.deepEqual([asks.state, asks.mood, asks.light, asks.disc[1]], ["idle", "asking", "#6fa8ff", 0.83]);
	const plain = clankerArt(set(false), "codex", "idle");
	assert.deepEqual([plain.glass, plain.disc], [null, null]);
	// Its name goes under the disc, or under its body.
	assert.ok(asks.disc[1] + asks.disc[3] < asks.body[1] + clankerName(asks).y);
	assert.deepEqual([clankerName(plain).y, clankerName(plain).under], [plain.body[3], false]);
});

test("a manifest's measures are checked", () => {
	const base = JSON.parse(readFileSync(new URL("../templates/avatar/manifest.json", import.meta.url), "utf8"));
	base.clankers.states.idle.disc = [0.5, 0.83, 0.23, 0.035, -13];
	parseManifest(base, { base: true });
	base.clankers.states.idle.disc = [0.5, 0.83, 0.23];
	assert.throws(() => parseManifest(base, { base: true }), /disc must be 5 numbers/);
});

test("a state nobody has painted yet shows the painted idle, not a plain drawing beside painted ones", () => {
	const painted = { url: "idle.png", glass: [0, 0, 1, 1, 0, 0, 0, 1] }, plain = { url: "working.svg", glass: null };
	const sets = { harnesses: { claude: { idle: painted, working: plain }, opencode: { idle: { url: "opencode.svg", glass: null }, working: plain }, generic: { idle: painted, working: plain } } };
	assert.deepEqual([clankerArt(sets, "claude", "working").url, clankerArt(sets, "claude", "working").mood], ["idle.png", "working"]);
	assert.equal(clankerArt(sets, "opencode", "working").url, "working.svg", "a set with nothing painted keeps its own");
	sets.harnesses.claude.working = { url: "working.png", glass: painted.glass };
	assert.equal(clankerArt(sets, "claude", "working").url, "working.png");
});
