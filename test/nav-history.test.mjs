// Back and forward (desktop/history.mjs), the rules the phone's Nav.kt keeps too.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LIMIT, back, boardsPlace, canBack, canForward, crossing, dayName, describe, did, forget, forward, jump, menu, moved, record, restoreBoards, same, settle, start, undone } from "../desktop/history.mjs";

const at = (page, more = {}) => Object.assign({ page, floor: "activity", desk: "agenda", day: "" }, more);
const walk = (...places) => places.reduce((h, p) => record(h, p), start());

test("history keeps each new place after the current one", () => {
	const h = walk(at("chat"), at("agents"), at("projects"));
	assert.equal(h.entries.length, 3);
	assert.equal(h.at, 2);
	assert.equal(canBack(h), true);
	assert.equal(canForward(h), false);
});

test("another wide column is another place, and back and forth between two is a step back", () => {
	// Jon, 2026-12-11: June, then the desk, the editor, the terminal and the floor; back goes all the way to June.
	let h = walk(at("columns", { focus: "chat" }), at("columns", { focus: "projects" }), at("editor"), at("terminal"), at("columns", { focus: "agents" }));
	assert.equal(h.entries.length, 5);
	const pages = [];
	for (let b = back(h); b; b = back(h)) { pages.push(b.place.page === "columns" ? b.place.focus : b.place.page); h = b.history; }
	assert.deepEqual(pages, ["terminal", "editor", "projects", "chat"]);
	assert.equal(same(at("columns", { focus: "a" }), at("columns", { focus: "b" })), false);
	h = walk(at("columns", { focus: "chat" }), at("columns", { focus: "agents" }), at("columns", { focus: "chat" }));
	assert.deepEqual([h.entries.length, h.at], [2, 0]);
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
	const floor = { mode: "activity", detailKey: "", clankerNew: false, clankerSlug: "", hostKey: "", setSection(m) { this.mode = m; this.detailKey = ""; this.clankerSlug = ""; this.hostKey = ""; } };
	const desk = { mode: "agenda", day: 0, pickState: "", pickArea: "", detailKey: "", setSection(m) { this.mode = m; this.detailKey = ""; } };
	assert.deepEqual(boardsPlace(floor, desk), { floor: "activity", floorSheet: "", floorView: "", floorDocs: "", deskView: "", deskDocs: "", desk: "agenda", deskDay: "", deskState: "", deskArea: "", deskSheet: "" });
	restoreBoards(floor, desk, { floor: "crew", floorSheet: "clanker:pax", desk: "tasks", deskState: "LOOK", deskSheet: "id:abc" });
	assert.equal(floor.mode, "crew");
	assert.equal(floor.clankerSlug, "pax");
	assert.equal(desk.mode, "tasks");
	assert.equal(desk.pickState, "LOOK");
	assert.equal(desk.detailKey, "id:abc");
	assert.equal(boardsPlace(floor, desk).floorSheet, "clanker:pax");
	restoreBoards(floor, desk, { floor: "capacity", floorSheet: "host:kit", desk: "tasks" });
	assert.equal(floor.mode, "capacity");
	assert.equal(floor.hostKey, "kit");
	assert.equal(floor.clankerSlug, "");
	restoreBoards(floor, desk, { floor: "crew", floorSheet: "task:a:b", desk: "tasks" });
	assert.equal(floor.detailKey, "a:b");
	assert.equal(floor.clankerSlug, "");
	assert.equal(desk.detailKey, "");
});

test("the documents a sheet reads are part of the place, each level a step, and named in the menu", async () => {
	const { boardsPlace, restoreBoards } = await import("../desktop/history.mjs");
	const { trailBack, trailInto, trailOf } = await import("../desktop/heading.mjs");
	const one = trailInto("", "file:~/org/a/review.org", "kit", "dialog");
	const two = trailInto(one, "file:~/org/a/a.org::*Work/Fix it", "", "task");
	assert.deepEqual(trailOf(two), { from: "dialog", docs: [{ link: "file:~/org/a/review.org", host: "kit" }, { link: "file:~/org/a/a.org::*Work/Fix it", host: "" }] });
	assert.equal(trailInto(two, "file:~/org/a/a.org::*Work/Fix it", "", "task"), two, "the same link again is the same level");
	assert.equal(trailBack(two), one);
	assert.equal(trailBack(one), "");
	assert.deepEqual([trailOf("").docs, trailOf("{").docs], [[], []]);
	const sheet = () => ({ mode: "agenda", day: 0, pickState: "", pickArea: "", detailKey: "", detailView: "task", detailDocs: "", setSection(m) { this.mode = m; } });
	const desk = sheet();
	Object.assign(desk, { detailKey: "id:abc", detailDocs: two });
	const place = describe({ page: "projects", ...boardsPlace(null, desk) }, { deskTask: "Redesign it" });
	assert.deepEqual([place.title, place.detail], ["Redesign it", "desk · agenda · reading Fix it"]);
	desk.detailKey = "";
	assert.equal(boardsPlace(null, desk).deskDocs, "", "none without its sheet");
	const back = sheet();
	restoreBoards(null, back, place);
	assert.deepEqual([back.detailKey, back.detailDocs], ["id:abc", two]);
	restoreBoards(null, back, { ...place, deskDocs: "" });
	assert.equal(back.detailDocs, "");
});

test("a place's title and detail are not part of it", () => {
	assert.equal(same(describe(at("chat")), at("chat", { title: "other", detail: "" })), true);
	const h = walk(describe(at("agents")), describe(at("agents", { floorSheet: "task:id:a" }), { floorTask: "Fix it" }));
	assert.equal(h.entries.length, 2);
});

test("the menu lists each place that way, the nearest last, and a jump goes straight there", () => {
	let h = walk(...["chat", "agents", "projects", "terminal"].map((p) => describe(at(p))));
	assert.deepEqual(menu(h, -1).map((e) => [e.index, e.title]), [[0, "June"], [1, "Floor"], [2, "Desk"]]);
	assert.deepEqual(menu(h, 1), []);
	const j = jump(h, 0);
	assert.equal(j.place.page, "chat");
	h = j.history;
	assert.equal(h.entries.length, 4);
	assert.deepEqual(menu(h, 1).map((e) => e.index), [3, 2, 1]);
	assert.equal(jump(h, 0), null);
	assert.equal(jump(h, 9), null);
});

test("a place is titled by what it shows most closely", () => {
	const t = (p, names) => { const d = describe(p, names); return [d.title, d.detail]; };
	assert.deepEqual(t(at("chat")), ["June", "today"]);
	assert.deepEqual(t(at("chat", { day: "2026-12-09" })), ["June", "Dec 9"]);
	assert.deepEqual(t(at("chat", { juneSheet: "open" })), ["Plans", ""]);
	assert.deepEqual(t(at("chat", { juneSheet: "settings" })), ["Settings", ""]);
	assert.deepEqual(t(at("agents", { floor: "crew" })), ["Floor", "crew"]);
	assert.deepEqual(t(at("agents", { floor: "capacity" })), ["Floor", "capacity"]);
	assert.deepEqual(t(at("agents", { floor: "crew", floorSheet: "clanker:pax" })), ["pax", "floor · clanker"]);
	assert.deepEqual(t(at("agents", { floorSheet: "host:kit" })), ["kit", "floor · host"]);
	assert.deepEqual(t(at("agents", { floorSheet: "task:id:a" }), { floorTask: "Fix the build" }), ["Fix the build", "floor · activity"]);
	assert.deepEqual(t(at("projects", { desk: "tasks", deskState: "WORK" })), ["Desk", "tasks · WORK"]);
	assert.deepEqual(t(at("projects", { deskDay: "2" })), ["Desk", "agenda · +2 days"]);
	assert.deepEqual(t(at("projects", { desk: "tasks", deskSheet: "id:b" }), { deskTask: "Write docs" }), ["Write docs", "desk · tasks"]);
	assert.deepEqual(t(at("terminal", { terminal: "{}" }), { terminal: "pax (kit)" }), ["pax (kit)", "terminal"]);
	assert.deepEqual(t(at("editor")), ["Editor", ""]);
	assert.deepEqual(t(at("columns", { focus: "agents", floor: "crew" })), ["Floor", "crew"]);
	assert.deepEqual(t(at("columns", { focus: "chat", deskSheet: "id:b" }), { deskTask: "Write docs" }), ["Write docs", "desk · agenda"]);
	assert.deepEqual(t(at("columns", { focus: "chat" })), ["June", "floor activity · desk agenda"]);
	assert.equal(dayName("2026-01-31"), "Jan 31");
});

test("a task sheet's tab is part of the place, and its menu line says which", () => {
	assert.equal(same(at("agents", { floorSheet: "task:id:a", floorView: "task" }), at("agents", { floorSheet: "task:id:a", floorView: "dialog" })), false);
	assert.deepEqual([describe(at("agents", { floorSheet: "task:id:a", floorView: "dialog" }), { floorTask: "Fix it" }).detail], ["floor · activity · session"]);
	assert.deepEqual([describe(at("projects", { desk: "tasks", deskSheet: "id:b", deskView: "properties" }), { deskTask: "Docs" }).detail], ["desk · tasks · properties"]);
	assert.equal(describe(at("agents", { floorSheet: "task:id:a", floorView: "task" })).detail, "floor · activity");
});

test("boards put back a task sheet's view after its task", () => {
	const log = [];
	const ab = { mode: "activity", setSection() {}, set detailKey(v) { log.push("key " + v); this._k = v; }, get detailKey() { return this._k ?? ""; }, set detailView(v) { log.push("view " + v); }, get detailView() { return "task"; }, clankerNew: false, clankerSlug: "", hostKey: "" };
	restoreBoards(ab, null, { floor: "activity", floorSheet: "task:id:a", floorView: "dialog" });
	assert.deepEqual(log, ["key id:a", "view dialog"]);
	assert.equal(boardsPlace(ab, null).floorView, "task");
});

test("June's search is one place, its words and marked hit carried along, and back from a hit returns to it", () => {
	const days = at("chat", { june: "days" });
	// Typing adds the search once; more words and walking the hits update it.
	let h = walk(days, at("chat", { june: "days", juneSearch: "1", juneQuery: "bo" }), at("chat", { june: "days", juneSearch: "1", juneQuery: "boat", juneHit: "38039" }));
	assert.equal(h.entries.length, 2);
	assert.equal(h.entries[1].juneQuery, "boat");
	h = record(h, at("chat", { june: "days", juneSearch: "1", juneQuery: "boat", juneHit: "38100" }));
	assert.equal(h.entries.length, 2);
	assert.equal(h.entries[1].juneHit, "38100", "the hit last marked");
	// The hit opens its moment, the search put away in the same step: a place of its own.
	h = record(h, at("chat", { june: "days", day: "2026-11-17", moment: "38100" }));
	assert.equal(h.entries.length, 3);
	const b = back(h);
	assert.deepEqual([b.place.juneSearch, b.place.juneQuery, b.place.juneHit], ["1", "boat", "38100"]);
	// Another hit from there is another moment.
	h = record(b.history, at("chat", { june: "days", day: "2026-11-17", moment: "38039" }));
	assert.equal(h.entries.length, 3);
	assert.equal(h.entries[2].moment, "38039");
	assert.equal(same(at("chat", { day: "2026-11-17", moment: "1" }), at("chat", { day: "2026-11-17", moment: "2" })), false);
	assert.deepEqual(
		[describe(at("chat", { juneSearch: "1", juneQuery: "boat", day: "2026-11-17" })).title, describe(at("chat", { juneSearch: "1", juneQuery: "boat", day: "2026-11-17" })).detail],
		["“boat”", "search · Nov 17"],
	);
	assert.equal(describe(at("columns", { focus: "chat", juneSearch: "1", juneQuery: "boat" })).title, "“boat”");
	assert.equal(describe(at("chat", { day: "2026-11-17", moment: "38039" })).detail, "Nov 17 · a moment");
});

test("each time the tape is taken to is a step, and June live is the one before them", () => {
	const visit = (talk, more) => at("chat", { talk, talkHeld: "1", talkTime: "8:59", talkWords: "The bins", ...more });
	let h = walk(at("chat"), visit("40"), visit("38"), visit("31"));
	assert.equal(h.entries.length, 4);
	// Held or only gone to, it is the same place.
	assert.equal(record(h, visit("31", { talkHeld: "" })).entries.length, 4);
	const b = back(h);
	assert.deepEqual([b.place.talk, back(b.history).place.talk, back(back(b.history).history).place.talk ?? ""], ["38", "40", ""]);
	assert.deepEqual([describe(visit("31")).title, describe(visit("31")).detail], ["8:59", "The bins"]);
	assert.equal(describe({ ...visit("31"), page: "columns", focus: "chat" }).title, "8:59");
});

const act = (id, key, title = "Fix it") => ({ id, key, title, did: "DONE" });
const ids = (acts) => acts.map((a) => a.id);

test("done & next is one step: back returns to the task and undoes it, forward goes on and does it again", () => {
	const a = at("projects", { deskSheet: "id:a", title: "Fix it" }), b = at("projects", { deskSheet: "id:b", title: "Next" });
	let h = did(walk(at("projects"), a), b, act(1, "id:a"));
	assert.equal(h.entries.length, 3);
	assert.equal(crossing(h, -1), "undoes DONE: Fix it");
	const gone = back(h);
	assert.deepEqual([gone.place.deskSheet, ids(gone.undo), ids(gone.redo)], ["id:a", [1], []]);
	h = record(gone.history, a);
	assert.equal(crossing(h, 1), "redoes DONE: Fix it");
	const again = forward(h);
	assert.deepEqual([again.place.deskSheet, ids(again.undo), ids(again.redo)], ["id:b", [], [1]]);
	// The window settling there, and flipping back to the task by hand, keep it: only a step over it undoes it.
	h = record(settle(again.history, b), a);
	assert.equal(h.entries.length, 4);
	assert.deepEqual([crossing(h, -1), crossing(record(h, b), -1)], ["", "undoes DONE: Fix it"]);
});

test("a change that moves nowhere is a step of its own, and leaving the sheet undoes nothing", () => {
	const a = at("projects", { deskSheet: "id:a" });
	let h = did(did(walk(at("projects"), a), a, act(1, "id:a")), a, act(2, "id:a"));
	assert.deepEqual([h.entries.length, h.at], [4, 3]);
	// Esc: the board is a new step, not the one before the sheet.
	h = record(h, at("projects"));
	assert.deepEqual([h.entries.length, h.at], [5, 4]);
	const sheet = back(h);
	assert.deepEqual([sheet.place.deskSheet, sheet.undo], ["id:a", []]);
	const one = back(sheet.history);
	assert.deepEqual([one.place.deskSheet, ids(one.undo)], ["id:a", [2]]);
	// The menu says what each place past a change undoes, and a jump over several takes them newest first.
	assert.deepEqual(menu(sheet.history, -1).map((m) => m.detail.split(":")[0].split(" ")[0]), ["", "undoes", "undoes"]);
	assert.deepEqual(ids(jump(h, 0).undo), [2, 1]);
	assert.deepEqual(ids(jump(jump(h, 0).history, 4).redo), [1, 2]);
});

test("an undo of its own is the step back, a refused change is no step, and a task's new key follows it", () => {
	const a = at("projects", { deskSheet: "a" });
	const h = did(walk(at("projects"), a), a, act(1, "a"));
	assert.deepEqual([undone(h, "a").at, undone(h, "a").entries.length], [1, 3], "forward makes it again");
	// Undone from the next task's sheet (the toast), the window stays there and the change is forgotten.
	const on = did(walk(a), at("projects", { deskSheet: "b" }), act(1, "a"));
	assert.deepEqual([undone(on, "a").at, crossing(undone(on, "a"), -1)], [1, ""]);
	assert.equal(undone(on, "other"), on);
	assert.deepEqual([forget(h, [1]).entries.length, forget(h, [1]).at], [2, 1]);
	assert.deepEqual([forget(on, [1]).entries.length, forget(on, [1]).entries[1].act], [2, undefined]);
	const m = moved(h, "a", "id:n");
	assert.deepEqual(m.entries.map((e) => [e.deskSheet, e.act?.key]), [[undefined, undefined], ["id:n", undefined], ["id:n", "id:n"]]);
});
