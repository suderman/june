// Back and forward through where the user has been, as a browser goes (Jon, 2026-12-10: "lots of jumping around so it
// would help one not get lost or undo a navigation choice"). Plain JavaScript for QML; the phone keeps the same rules in
// Kotlin (android Nav.kt), and docs/interfaces.org "Back and forward" describes them.
//
// A place is a flat object of what the window shows: its page, each board's lens and open sheet, June's day, the
// terminal's session, and which of the wide window's three columns has the keys (`focus`: Jon, 2026-12-11, going from June
// to the desk is a step that back undoes; h then l is a step back, not a new place). The window records its place whenever that changes;
// a place equal to the one before the current is a step back (a sheet put away by Esc, the close button or the phone's
// back gesture), so forward opens it again.
//
// Each place also carries its `title` and `detail` (describe), the line the arrows' menu shows for it (Jon, 2026-12-11:
// a long press or right-click on an arrow lists where it goes, to jump straight there); neither is part of the place.
//
// June's search is a place (`juneSearch`), so back from a hit it opened comes back to the results (Jon, 2026-12-11: "view
// multiple results in context without retyping the search each time"). Its words, the day kept and the hit marked
// (`juneQuery`, `juneFilter`, `juneHit`) ride along without being part of it: refining the words or walking the hits
// updates that one place rather than adding one per key. A moment opened (`moment`) is part of the place.
//
// In the living comic each time the tape is taken to is a place (`talk`, the line; Jon, 2026-12-28), and June live is the
// one without. Whether it was played there or only gone to (`talkHeld`), its time and its words ride along.

//
// A change to a task is a step too (Jon, 2026-12-14: back from "done & next" goes back and puts the task back to LOOK;
// forward goes on and makes it DONE again). The entry the change led to carries it as `act` (board.mjs actOf), also not
// part of the place: done & next is one step, to the next task; a change that moves nowhere is a step on its own, at the
// same place. Crossing it back says to undo it, crossing it forward to make it again (`undo` and `redo` of a step).
// Leaving (Esc, a sheet's close) is never a step back over a change, so it undoes nothing.

import { linkName, trailOf } from "./heading.mjs";

/** How many places a window keeps; the oldest go first. */
export const LIMIT = 100;

/** No places yet. */
export function start() {
	return { entries: [], at: -1 };
}

// What names a place without being part of it: the menu's title and detail, and June's search words, day and hit.
const ASIDE = new Set(["title", "detail", "juneQuery", "juneFilter", "juneHit", "act", "talkHeld", "talkTime", "talkWords"]);

// An empty part ("" or null) is the same as one left out.
function keyOf(place) {
	const empty = (v) => v === undefined || v === null || v === "";
	return JSON.stringify(Object.keys(place).filter((k) => !ASIDE.has(k) && !empty(place[k])).sort().map((k) => [k, place[k]]));
}

/** Whether A and B are the same place, whatever their menu line and search words. */
export function same(a, b) {
	return a != null && b != null && keyOf(a) === keyOf(b);
}

function put(h, at, place) {
	const entries = h.entries.slice();
	// What was done on the way there stays with the entry.
	entries[at] = entries[at] && entries[at].act ? Object.assign({}, place, { act: entries[at].act }) : place;
	return { entries, at };
}

function add(h, place) {
	const entries = h.entries.slice(0, h.at + 1).concat([place]);
	const drop = Math.max(0, entries.length - LIMIT);
	return { entries: entries.slice(drop), at: entries.length - 1 - drop };
}

/** The history once the user has done ACT (board.mjs actOf) and the window is at PLACE: always a step of its own. */
export function did(h, place, act) {
	return place && act ? add(h, Object.assign({}, place, { act })) : h;
}

/**
 * The history once the user undid the newest change to task KEY by its own undo rather than by going back. Made where
 * the window still is, that is the step back, so forward makes it again; else the change is dropped from its entry.
 */
export function undone(h, key) {
	for (let i = h.at; i >= 0; i--) {
		const act = h.entries[i].act;
		if (!act || act.key !== key) continue;
		if (i === h.at && i > 0 && same(h.entries[i - 1], h.entries[i])) return { entries: h.entries, at: i - 1 };
		return forget(h, [act.id]);
	}
	return h;
}

/** The history without the changes IDS, which were refused: their entries stay, unless they were nothing else. */
export function forget(h, ids) {
	const entries = [];
	let at = h.at;
	h.entries.forEach((e, i) => {
		const lost = e.act && ids.indexOf(e.act.id) >= 0;
		if (lost && entries.length > 0 && same(entries[entries.length - 1], e)) { if (i <= h.at) at--; return; }
		entries.push(lost ? Object.assign({}, e, { act: undefined }) : e);
	});
	return { entries, at };
}

/** The history once task FROM goes by the key TO (an edit gave it an ID, or a new title). */
export function moved(h, from, to) {
	const entries = h.entries.map((e) => {
		const next = {};
		if (e.act && e.act.key === from) next.act = Object.assign({}, e.act, { key: to });
		if (e.floorSheet === "task:" + from) next.floorSheet = "task:" + to;
		if (e.deskSheet === from) next.deskSheet = to;
		if (e.terminalTask === from) next.terminalTask = to;
		return Object.keys(next).length > 0 ? Object.assign({}, e, next) : e;
	});
	return { entries, at: h.at };
}

/**
 * The history once the window is at PLACE: the current entry updated when it is the same place, a step back when it is
 * the place before, else PLACE after the current, dropping what was forward of it.
 */
export function record(h, place) {
	if (!place) return h;
	if (h.at >= 0 && same(h.entries[h.at], place)) return put(h, h.at, place);
	if (h.at > 0 && !h.entries[h.at].act && same(h.entries[h.at - 1], place)) return put(h, h.at - 1, place);
	return add(h, place);
}

/** The current entry as the window settled after going to it (a sheet whose task has gone, say): replaced, not added. */
export function settle(h, place) {
	if (!place || h.at < 0) return record(h, place);
	return put(h, h.at, place);
}

export function canBack(h) {
	return h.at > 0;
}

export function canForward(h) {
	return h.at >= 0 && h.at < h.entries.length - 1;
}

/** One step back: { history, place, undo, redo } to go to, or null at the first. */
export function back(h) {
	return canBack(h) ? jump(h, h.at - 1) : null;
}

/** One step forward, or null at the last. */
export function forward(h) {
	return canForward(h) ? jump(h, h.at + 1) : null;
}

/**
 * Straight to entry I, as the arrows' menu goes: { history, place, undo, redo }, or null for the current or none. UNDO
 * and REDO are the changes crossed on the way, in the order to put them back or make them again.
 */
export function jump(h, i) {
	if (i === h.at || i < 0 || i >= h.entries.length) return null;
	const undo = [], redo = [];
	for (let n = h.at; n > i; n--) if (h.entries[n].act) undo.push(h.entries[n].act);
	for (let n = h.at + 1; n <= i; n++) if (h.entries[n].act) redo.push(h.entries[n].act);
	return { history: { entries: h.entries, at: i }, place: h.entries[i], undo, redo };
}

/** What one step that way (DIR -1 or 1) puts back or makes again, in words for the arrow: "undoes DONE: Fix it", or "". */
export function crossing(h, dir) {
	const act = h.at < 0 ? undefined : h.entries[dir < 0 ? h.at : h.at + 1]?.act;
	return act ? `${dir < 0 ? "undoes" : "redoes"} ${act.did}: ${act.title}` : "";
}

/**
 * The arrow's menu, back (DIR -1) or forward (1): { index, title, detail } for each place that way, as it drops up from
 * the arrow, the nearest last, next to it. A place past a change says so first: going there undoes it or makes it
 * again, with every one nearer.
 */
export function menu(h, dir) {
	const out = [];
	if (h.at < 0) return out;
	for (let i = h.at + dir; i >= 0 && i < h.entries.length; i += dir) {
		const p = h.entries[i];
		const act = h.entries[dir < 0 ? i + 1 : i].act;
		const what = !act ? "" : `${dir < 0 ? "undoes" : "redoes"} ${act.did}${act.title === p.title ? "" : ": " + act.title}`;
		out.unshift({ index: i, title: p.title || "", detail: join(what, p.detail) });
	}
	return out;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A day as the menu writes it: "Dec 9" for 2026-12-09. */
export function dayName(day) {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || "");
	return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}` : day || "";
}

// A task sheet's view as its tab names it; its first, task, needs no word.
function viewName(view) {
	return view === "dialog" ? "session" : view === "properties" ? "properties" : "";
}

// The document a sheet's desk reads, one a task links: "reading review.org".
function reading(docs) {
	const trail = trailOf(docs).docs;
	return trail.length > 0 ? "reading " + linkName(trail[trail.length - 1].link) : "";
}

function join(...parts) {
	return parts.filter((p) => p !== undefined && p !== null && p !== "").join(" · ");
}

// The desk's lens and pick: "tasks", "agenda · +2 days", "projects · waiting · home".
function deskLens(p) {
	const d = Number(p.deskDay || 0);
	return join(p.desk || "agenda", d ? (d > 0 ? `+${d}` : `${d}`) + (Math.abs(d) === 1 ? " day" : " days") : "", p.deskState, p.deskArea);
}

/**
 * PLACE with the menu's line for it: TITLE what it shows most closely (a sheet's task, clanker or host, else the page),
 * DETAIL where (the page and lens, June's day). NAMES gives what the place keeps only as keys: floorTask and deskTask,
 * the open tasks' titles, and terminal, the session's name.
 */
export function describe(place, names = {}) {
	const p = place;
	const day = p.day ? dayName(p.day) : "";
	const [kind, value] = splitSheet(p.floorSheet);
	const floorSheet = kind === "task" ? { title: names.floorTask || "Task", detail: join("floor", p.floor, viewName(p.floorView), reading(p.floorDocs)) }
		: kind === "clanker" ? { title: value, detail: "floor · clanker" }
		: kind === "new" ? { title: "New clanker", detail: "floor" }
		: kind === "host" ? { title: value, detail: "floor · host" }
		: null;
	const deskSheet = p.deskSheet ? { title: names.deskTask || "Task", detail: join("desk", deskLens(p), viewName(p.deskView), reading(p.deskDocs)) } : null;
	const floor = { title: "Floor", detail: p.floor || "activity" };
	const desk = { title: "Desk", detail: deskLens(p) };
	const june = p.juneSearch
		? { title: `“${p.juneQuery || ""}”`, detail: join("search", day) }
		: p.talk ? { title: p.talkTime || "June", detail: p.talkWords || "" }
		: { title: "June", detail: join(day || "today", p.moment ? "a moment" : "") };
	let line;
	if (p.page === "terminal") line = { title: names.terminal || "Terminal", detail: join("terminal", p.terminalTask ? "task" : "") };
	else if (p.page === "editor") line = { title: "Editor", detail: "" };
	else if (p.juneSheet) line = { title: p.juneSheet === "settings" ? "Settings" : "Plans", detail: p.juneSheet === "settings" ? "" : day };
	else if (p.page === "agents") line = floorSheet ?? floor;
	else if (p.page === "projects") line = deskSheet ?? desk;
	else if (p.page === "columns") {
		const focus = p.focus === "agents" ? floorSheet ?? floor : p.focus === "projects" ? deskSheet ?? desk : p.juneSearch || p.talk ? june : null;
		line = focus ?? deskSheet ?? floorSheet ?? { title: "June", detail: join(day, "floor " + (p.floor || "activity"), "desk " + deskLens(p)) };
	} else line = june;
	return Object.assign({}, place, line);
}

/**
 * The desktop boards' part of a place, from the floor (AB, AgentsBoard.qml) and the desk (PB, ProjectsBoard.qml): each
 * lens and open sheet, a task sheet's view (task, sessions or properties: Jon, 2026-12-11, its tabs are steps too) and
 * the documents its desk reads (heading.mjs trailOf), and the desk rail's pick. Read in a window's place binding, so it follows their properties.
 */
export function boardsPlace(ab, pb) {
	const floorSheet = !ab ? "" : ab.detailKey !== "" ? "task:" + ab.detailKey : ab.clankerNew ? "new" : ab.clankerSlug !== "" ? "clanker:" + ab.clankerSlug : ab.hostKey !== "" ? "host:" + ab.hostKey : "";
	return {
		floor: ab ? ab.mode : "",
		floorSheet,
		floorView: ab && ab.detailKey !== "" ? ab.detailView ?? "" : "",
		deskView: pb && pb.detailKey !== "" ? pb.detailView ?? "" : "",
		floorDocs: ab && ab.detailKey !== "" ? ab.detailDocs ?? "" : "",
		deskDocs: pb && pb.detailKey !== "" ? pb.detailDocs ?? "" : "",
		desk: pb ? pb.mode : "",
		deskDay: pb && pb.day ? String(pb.day) : "",
		deskState: pb ? pb.pickState : "",
		deskArea: pb ? pb.pickArea : "",
		deskSheet: pb ? pb.detailKey : "",
	};
}

/** The boards put back as PLACE had them: the lens first (which puts its sheet away), then the sheet and the pick. */
export function restoreBoards(ab, pb, place) {
	if (ab && place.floor) {
		if (ab.mode !== place.floor) ab.setSection(place.floor);
		const [kind, value] = splitSheet(place.floorSheet);
		if (ab.workspace) ab.workspace.restore("floor", kind === "task" ? value : "", place.floorView, place.floorDocs);
		else ab.detailKey = kind === "task" ? value : "";
		ab.clankerNew = kind === "new";
		ab.clankerSlug = kind === "clanker" ? value : "";
		ab.hostKey = kind === "host" ? value : "";
		// After the task, whose change puts its sheet on the view it opens on.
		if (!ab.workspace && kind === "task" && place.floorView && ab.detailView !== undefined) ab.detailView = place.floorView;
		if (!ab.workspace && ab.detailDocs !== undefined) ab.detailDocs = kind === "task" ? place.floorDocs || "" : "";
	}
	if (pb && place.desk) {
		if (pb.mode !== place.desk) pb.setSection(place.desk);
		pb.day = Number(place.deskDay || 0);
		pb.pickState = place.deskState || "";
		pb.pickArea = place.deskArea || "";
		if (pb.workspace) pb.workspace.restore("desk", place.deskSheet, place.deskView, place.deskDocs);
		else pb.detailKey = place.deskSheet || "";
		if (!pb.workspace && place.deskSheet && place.deskView && pb.detailView !== undefined) pb.detailView = place.deskView;
		if (!pb.workspace && pb.detailDocs !== undefined) pb.detailDocs = place.deskSheet ? place.deskDocs || "" : "";
	}
}

function splitSheet(sheet) {
	const s = String(sheet || "");
	if (s === "new") return ["new", ""];
	const i = s.indexOf(":");
	return i < 0 ? ["", ""] : [s.slice(0, i), s.slice(i + 1)];
}
