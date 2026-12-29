import assert from "node:assert/strict";
import { test } from "node:test";
import * as Floor from "../desktop/floor.mjs";

test("only workers truly at work are on the floor, and nobody when the board is only a kept copy", () => {
	const w = (terminal, status, host = "kit") => ({ host, terminal, agent: "claude-code", status });
	const board = { hosts: [{ host: "kit", ok: true }, { host: "cog", ok: false }], workers: [w("a", "working"), w("b", "idle"), w("c", "blocked"), w("d", "working", "cog"), w("e", "working")] };
	assert.deepEqual(Floor.onFloor(board, true), [{ key: "kit/a", harness: "claude" }, { key: "kit/e", harness: "claude" }]);
	assert.deepEqual(Floor.onFloor(board, false), []);
	assert.deepEqual(Floor.onFloor(null, true), []);
	assert.equal(Floor.onFloor({ workers: Array.from({ length: 9 }, (_, i) => w(String(i), "working")) }, true).length, Floor.MOST);
	assert.equal(Floor.errand(0, [], [0, 0, 0]), null);
});

test("every errand comes in from out of sight, leaves the same way, and never jumps", () => {
	for (const name of Object.keys(Floor.ERRANDS)) for (const roll of [0, 0.5, 1]) for (const way of [0, 1]) {
		const e = Floor.errand(2, [], [0, roll, way], name);
		assert.equal(e.name, name);
		assert.ok(e.crash === null || (e.crash > 0 && e.crash < e.seconds));
		for (const a of e.actors) {
			assert.equal(a.track.length, (Math.ceil(e.seconds * Floor.RATE) + 1) * 4);
			assert.ok(a.track.every(Number.isFinite), name);
			const out = (v) => v[0] < -0.15 || v[0] > 1.15 || v[1] > 1.1;
			assert.ok(out(Floor.sample(a.track, 0)) && out(Floor.sample(a.track, e.seconds)), `${name} starts and ends out of sight`);
			for (let t = 0; t < e.seconds; t += 1 / Floor.RATE) { const p = Floor.sample(a.track, t), q = Floor.sample(a.track, t + 1 / Floor.RATE); assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.09, `${name} jumps at ${t}`); }
		}
		for (const p of e.props) assert.ok(p.track.every(Number.isFinite) && p.track.length === e.actors[0].track.length, `${name} ${p.kind}`);
	}
});

test("errands vary, and it takes two to collide", () => {
	let done = [];
	for (let i = 0; i < 60; i++) { const e = Floor.errand(1, done, [(i * 0.618) % 1, 0.5, 0]); assert.ok(!["collide", "convoy"].includes(e.name) && !done.slice(-5).includes(e.name)); done = done.concat(e.name); }
	assert.equal(new Set(done).size, Object.keys(Floor.ERRANDS).length - 2);
});

test("what it shows and says goes by the clock", () => {
	assert.equal(Floor.during([[0, "idle"], [2, "dizzy"]], 1), "idle");
	assert.equal(Floor.during([[0, "idle"], [2, "dizzy"]], 2), "dizzy");
	assert.equal(Floor.during([[2, "CLONK"]], 2.5, 1), "CLONK");
	assert.equal(Floor.during([[2, "CLONK"]], 3.5, 1), "");
	assert.equal(Floor.during([[2, "CLONK"]], 1, 1), "");
});
