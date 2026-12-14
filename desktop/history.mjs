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

import { linkName, trailOf } from "./heading.mjs";

/** How many places a window keeps; the oldest go first. */
export const LIMIT = 100;

/** No places yet. */
export function start() {
	return { entries: [], at: -1 };
}

// What names a place without being part of it: the menu's title and detail, and June's search words, day and hit.
const ASIDE = new Set(["title", "detail", "juneQuery", "juneFilter", "juneHit"]);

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
	entries[at] = place;
	return { entries, at };
}

/**
 * The history once the window is at PLACE: the current entry updated when it is the same place, a step back when it is
 * the place before, else PLACE after the current, dropping what was forward of it.
 */
export function record(h, place) {
	if (!place) return h;
	if (h.at >= 0 && same(h.entries[h.at], place)) return put(h, h.at, place);
	if (h.at > 0 && same(h.entries[h.at - 1], place)) return put(h, h.at - 1, place);
	const entries = h.entries.slice(0, h.at + 1).concat([place]);
	const drop = Math.max(0, entries.length - LIMIT);
	return { entries: entries.slice(drop), at: entries.length - 1 - drop };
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

/** One step back: { history, place } to go to, or null at the first. */
export function back(h) {
	if (!canBack(h)) return null;
	return { history: { entries: h.entries, at: h.at - 1 }, place: h.entries[h.at - 1] };
}

/** One step forward: { history, place }, or null at the last. */
export function forward(h) {
	if (!canForward(h)) return null;
	return { history: { entries: h.entries, at: h.at + 1 }, place: h.entries[h.at + 1] };
}

/** Straight to entry I, as the arrows' menu goes: { history, place }, or null for the current or none. */
export function jump(h, i) {
	if (i === h.at || i < 0 || i >= h.entries.length) return null;
	return { history: { entries: h.entries, at: i }, place: h.entries[i] };
}

/**
 * The arrow's menu, back (DIR -1) or forward (1): { index, title, detail } for each place that way, as it drops up from
 * the arrow, the nearest last, next to it.
 */
export function menu(h, dir) {
	const out = [];
	if (h.at < 0) return out;
	for (let i = h.at + dir; i >= 0 && i < h.entries.length; i += dir) {
		const p = h.entries[i];
		out.unshift({ index: i, title: p.title || "", detail: p.detail || "" });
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
	return view === "dialog" ? "sessions" : view === "properties" ? "properties" : "";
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
		: { title: "June", detail: join(day || "today", p.moment ? "a moment" : "") };
	let line;
	if (p.page === "terminal") line = { title: names.terminal || "Terminal", detail: join("terminal", p.terminalTask ? "task" : "") };
	else if (p.page === "editor") line = { title: "Editor", detail: "" };
	else if (p.juneSheet) line = { title: "June's page", detail: day };
	else if (p.page === "agents") line = floorSheet ?? floor;
	else if (p.page === "projects") line = deskSheet ?? desk;
	else if (p.page === "columns") {
		const focus = p.focus === "agents" ? floorSheet ?? floor : p.focus === "projects" ? deskSheet ?? desk : p.juneSearch ? june : null;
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
	const floorSheet = !ab ? "" : ab.detailKey !== "" ? "task:" + ab.detailKey : ab.rosterNew ? "new" : ab.rosterSlug !== "" ? "clanker:" + ab.rosterSlug : ab.hostKey !== "" ? "host:" + ab.hostKey : "";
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
		ab.detailKey = kind === "task" ? value : "";
		ab.rosterNew = kind === "new";
		ab.rosterSlug = kind === "clanker" ? value : "";
		ab.hostKey = kind === "host" ? value : "";
		// After the task, whose change puts its sheet on the view it opens on.
		if (kind === "task" && place.floorView && ab.detailView !== undefined) ab.detailView = place.floorView;
		if (ab.detailDocs !== undefined) ab.detailDocs = kind === "task" ? place.floorDocs || "" : "";
	}
	if (pb && place.desk) {
		if (pb.mode !== place.desk) pb.setSection(place.desk);
		pb.day = Number(place.deskDay || 0);
		pb.pickState = place.deskState || "";
		pb.pickArea = place.deskArea || "";
		pb.detailKey = place.deskSheet || "";
		if (place.deskSheet && place.deskView && pb.detailView !== undefined) pb.detailView = place.deskView;
		if (pb.detailDocs !== undefined) pb.detailDocs = place.deskSheet ? place.deskDocs || "" : "";
	}
}

function splitSheet(sheet) {
	const s = String(sheet || "");
	if (s === "new") return ["new", ""];
	const i = s.indexOf(":");
	return i < 0 ? ["", ""] : [s.slice(0, i), s.slice(i + 1)];
}
