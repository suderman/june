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

test("a poked clanker is thrown about the room, crashes, and leaves; the rest carry on", () => {
	const open = { left: 0.05, right: 0.95, top: 0.04, bottom: 1, wide: 0.6 }, close = Object.assign({ her: { left: 0.32, right: 0.88, wideLeft: 0.08, wideRight: 1.12, low: 0.62 } }, open);
	for (const room of [open, close]) for (const name of Object.keys(Floor.ERRANDS)) for (const at of [0.35, 0.6]) for (const roll of [0.1, 0.52, 0.93]) {
		const e = Floor.errand(2, [], [0, 0.5, 0], name), t = e.seconds * at, before = JSON.stringify(e), p = Floor.sample(e.actors[0].track, t);
		let now = Floor.struck(e, 0, t, p[0] - 0.02, p[1], room, roll);
		assert.equal(JSON.stringify(e), before, "the errand it came from is left alone");
		assert.ok(now.crash > t + 1 && now.crash < t + 5 && now.seconds >= now.crash + 4, `${name} ${now.crash - t}`);
		const track = now.actors[0].track, more = (c) => Floor.sample(track, c);
		assert.ok(track.every(Number.isFinite) && now.props.every((q) => q.track.every(Number.isFinite)));
		assert.deepEqual(track.slice(0, Math.floor(t * Floor.RATE) * 4), e.actors[0].track.slice(0, Math.floor(t * Floor.RATE) * 4), "up to the poke nothing changes");
		if (p[0] > room.left && p[0] < room.right) for (let c = t + 0.2; c < now.crash; c += 0.05) { const q = more(c); assert.ok(q[0] > 0 && q[0] < 1 && q[1] > 0 && q[1] < 1, `${name} stays in the room: ${q}`); }
		for (let c = 0; c < now.seconds; c += 0.05) { const a = more(c), b = more(c + 0.05); assert.ok(Math.hypot((a[0] - b[0]) * room.wide, a[1] - b[1]) < 0.16, `${name} never jumps`); }
		const last = more(now.seconds);
		assert.ok(last[0] < -0.15 || last[0] > 1.15, "it leaves");
		assert.ok(Math.abs(more(now.crash)[3]) < 0.85, "it went back into the room");
		if (e.actors[1]) assert.deepEqual(now.actors[1].track, e.actors[1].track);
		assert.equal(Floor.during(now.actors[0].shows, now.crash), "dizzy");
		// Again, on its way.
		const mid = t + 0.8, q = Floor.sample(track, mid);
		now = Floor.struck(now, 0, mid, q[0], q[1], room, roll);
		assert.equal(now.actors[0].hits, 2);
		assert.ok(now.crash > mid + 1);
	}
});

test("a thrown clanker is mostly seen beside June, not behind her", () => {
	const room = { left: 0.05, right: 0.95, top: 0.04, bottom: 1, wide: 0.6, her: { left: 0.36, right: 0.9, wideLeft: 0.1, wideRight: 1.15, low: 0.62 } };
	let seen = 0, all = 0;
	for (let i = 0; i < 40; i++) {
		const e = Floor.errand(1, [], [0, 0.5, 0], "bump"), now = Floor.struck(e, 0, 1.6, 0.1, 0.44, room, (i * 0.618 + 0.05) % 1);
		for (let c = 1.6; c < now.crash; c += 0.05) { const p = Floor.sample(now.actors[0].track, c); all++; if (p[0] < room.her.left || p[0] > room.her.right || p[1] < 0.15) seen++; }
	}
	assert.ok(seen / all > 0.75, `${seen} of ${all}`);
});

test("whatever is dropped comes down to the foot of the picture before it goes, never in mid-air", () => {
	const check = (e, name) => { for (const p of e.props) { if (p.kind === "star" || p.kind === "puff") continue; let last = null; for (let t = 0; t <= e.seconds; t += 0.05) { const at = Floor.sample(p.track, t); if (at[3] > 0.99) last = at; } assert.ok(last === null || last[1] > 0.94, `${name}: a ${p.kind} goes at ${last}`); } };
	for (const name of Object.keys(Floor.ERRANDS)) for (const roll of [0, 0.3, 0.7, 1]) {
		const e = Floor.errand(2, [], [0, roll, 0], name);
		check(e, name);
		check(Floor.struck(e, 0, 2, 0.2, 0.5, { left: 0, right: 1, top: 0, bottom: 1, wide: 0.6 }, roll * 0.9 + 0.05), "struck " + name);
	}
});
