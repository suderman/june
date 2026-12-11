// Back and forward (desktop/history.mjs), the rules the phone's Nav.kt keeps too.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LIMIT, back, canBack, canForward, forward, record, same, settle, start } from "../desktop/history.mjs";

const at = (page, more = {}) => Object.assign({ page, floor: "activity", desk: "agenda", day: "" }, more);
const walk = (...places) => places.reduce((h, p) => record(h, p), start());

test("history keeps each new place after the current one", () => {
	const h = walk(at("chat"), at("agents"), at("projects"));
	assert.equal(h.entries.length, 3);
	assert.equal(h.at, 2);
	assert.equal(canBack(h), true);
	assert.equal(canForward(h), false);
});

test("the same place again updates the current entry, focus included, without adding one", () => {
	const h = walk(at("columns", { focus: "chat" }), at("columns", { focus: "projects" }));
	assert.equal(h.entries.length, 1);
	assert.equal(h.entries[0].focus, "projects");
	assert.equal(same(at("columns", { focus: "a" }), at("columns", { focus: "b" })), true);
});

test("back and forward step through the places and say where to go", () => {
	let h = walk(at("chat"), at("agents"), at("projects"));
	const b = back(h);
	assert.equal(b.place.page, "agents");
	h = b.history;
	assert.equal(canForward(h), true);
	const f = forward(h);
	assert.equal(f.place.page, "projects");
	assert.equal(back(start()), null);
	assert.equal(forward(f.history), null);
});

test("putting a sheet away is a step back, so forward opens it again", () => {
	let h = walk(at("projects"), at("projects", { deskSheet: "task:a" }));
	// Esc, the close button or the phone's back gesture: the board without its sheet, the place before.
	h = record(h, at("projects", { deskSheet: "" }));
	assert.equal(h.at, 0);
	assert.equal(h.entries.length, 2);
	assert.equal(forward(h).place.deskSheet, "task:a");
});

test("a new place after going back drops what was forward", () => {
	let h = walk(at("chat"), at("agents"), at("projects"));
	h = back(back(h).history).history;
	h = record(h, at("terminal"));
	assert.deepEqual(h.entries.map((p) => p.page), ["chat", "terminal"]);
	assert.equal(canForward(h), false);
});

test("going back recorded as the window lands there changes nothing", () => {
	let h = walk(at("chat"), at("agents"));
	const b = back(h);
	h = record(b.history, b.place);
	assert.equal(h.at, 0);
	assert.equal(h.entries.length, 2);
});

test("settling replaces the current entry with what the window could show", () => {
	let h = walk(at("chat"), at("projects", { deskSheet: "task:gone" }));
	h = back(h).history;
	h = forward(h).history;
	h = settle(h, at("projects", { deskSheet: "" }));
	assert.equal(h.entries.length, 2);
	assert.equal(h.entries[1].deskSheet, "");
	assert.equal(settle(start(), at("chat")).entries.length, 1);
});

test("history keeps at most LIMIT places, dropping the oldest", () => {
	let h = start();
	for (let i = 0; i < LIMIT + 5; i++) h = record(h, at("chat", { day: `d${i}` }));
	assert.equal(h.entries.length, LIMIT);
	assert.equal(h.at, LIMIT - 1);
	assert.equal(h.entries[0].day, "d5");
});

test("a window's boards give their lenses, sheets and pick, and are put back so", async () => {
	const { boardsPlace, restoreBoards } = await import("../desktop/history.mjs");
	const floor = { mode: "activity", detailKey: "", rosterNew: false, rosterSlug: "", hostKey: "", setSection(m) { this.mode = m; this.detailKey = ""; this.rosterSlug = ""; this.hostKey = ""; } };
	const desk = { mode: "agenda", day: 0, pickState: "", pickArea: "", detailKey: "", setSection(m) { this.mode = m; this.detailKey = ""; } };
	assert.deepEqual(boardsPlace(floor, desk), { floor: "activity", floorSheet: "", desk: "agenda", deskDay: "", deskState: "", deskArea: "", deskSheet: "" });
	restoreBoards(floor, desk, { floor: "crew", floorSheet: "clanker:pax", desk: "tasks", deskState: "EVAL", deskSheet: "id:abc" });
	assert.equal(floor.mode, "crew");
	assert.equal(floor.rosterSlug, "pax");
	assert.equal(desk.mode, "tasks");
	assert.equal(desk.pickState, "EVAL");
	assert.equal(desk.detailKey, "id:abc");
	assert.equal(boardsPlace(floor, desk).floorSheet, "clanker:pax");
	restoreBoards(floor, desk, { floor: "crew", floorSheet: "task:a:b", desk: "tasks" });
	assert.equal(floor.detailKey, "a:b");
	assert.equal(floor.rosterSlug, "");
	assert.equal(desk.detailKey, "");
});
