import assert from "node:assert/strict";
import { test } from "node:test";
import { drawingAt, lasts, nextAct, pause, reaches, REST, route } from "../desktop/moves.mjs";

const pose = (w, h) => ({ size: [w, h] });
const poses = { [REST]: pose(1000, 2000), laugh: pose(900, 1200), sigh: pose(800, 1100), wink: pose(700, 1000), again: pose(701, 1000) };
const spec = (a, b, more) => ({ file: `${a}--${b}.webp`, size: [100, 120], columns: 4, frames: 10, face: [50, 30, 25], down: 2.5, of: [...poses[a].size, ...poses[b].size], ...more });
const moves = { [REST]: { laugh: spec(REST, "laugh"), sigh: spec(REST, "sigh"), again: spec(REST, "wink") }, laugh: { wink: spec("laugh", "wink", { down: 1 }) } };

test("she goes from rest to a pose by its drawings, and back by the same ones", () => {
	const out = route(moves, poses, REST, "laugh");
	assert.equal(out.length, 1);
	assert.deepEqual([drawingAt(out, 0).frame, drawingAt(out, lasts(out) - 0.001).frame, drawingAt(out, lasts(out) + 0.001)], [0, 9, null]);
	const home = route(moves, poses, "laugh", REST);
	assert.deepEqual([drawingAt(home, 0).frame, drawingAt(home, lasts(home) - 0.001).frame], [9, 0]);
});

test("between two poses she takes the movement drawn for them, or goes by way of rest", () => {
	assert.deepEqual(route(moves, poses, "wink", "laugh").map((l) => [l.spec.file, l.back]), [["laugh--wink.webp", true]]);
	const by = route(moves, poses, "laugh", "sigh");
	assert.deepEqual(by.map((l) => [l.spec.file, l.back]), [[`${REST}--laugh.webp`, true], [`${REST}--sigh.webp`, false]]);
	assert.equal(drawingAt(by, by[0].spec.frames * by[0].each).frame, 0);
	assert.ok(lasts(by) < 0.7);
	assert.ok(lasts(route(moves, poses, REST, "laugh", true)) < lasts(route(moves, poses, REST, "laugh")));
});

test("with no drawings, or drawings of a still since made again, there is no way", () => {
	assert.equal(route(undefined, poses, REST, "laugh"), null);
	assert.equal(route(moves, poses, "laugh", "laugh"), null);
	assert.equal(route(moves, poses, REST, "wink"), null);
	assert.equal(route(moves, poses, "sigh", "wink"), null);
	assert.equal(route(moves, poses, REST, "again"), null);
	assert.equal(route(moves, poses, REST, "gone"), null);
});

test("drawings that stop above the foot of the picture are not shown in it", () => {
	const view = { faceY: 200, face: 100 };
	assert.equal(reaches(route(moves, poses, REST, "laugh"), view, 440), true);
	assert.equal(reaches(route(moves, poses, REST, "laugh"), view, 500), false);
	assert.equal(reaches(route(moves, poses, "laugh", "wink"), view, 440), false);
});

test("within a pose she does one thing or another, not the same twice running, and nothing drawn for another still", () => {
	const act = (file, of) => ({ file, of }), size = poses.laugh.size;
	const acts = { laugh: [act("a", size), act("b", size), act("old", [1, 1])], sigh: [act("c", poses.sigh.size)] };
	assert.deepEqual([0, 0.99].map((roll) => nextAct(acts, poses, "laugh", "", roll).file), ["a", "b"]);
	assert.equal(nextAct(acts, poses, "laugh", "a", 0).file, "b");
	assert.equal(nextAct(acts, poses, "sigh", "c", 0.5).file, "c");
	assert.equal(nextAct(acts, poses, "wink", "", 0), null);
	assert.equal(nextAct(undefined, poses, "laugh", "", 0), null);
	assert.ok(pause(false, 1, true) < pause(true, 0, false) && pause(true, 0, false) < pause(true, 0, true), "seldom in the pose of a line she has said");
});
