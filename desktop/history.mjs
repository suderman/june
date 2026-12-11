// Back and forward through where the user has been, as a browser goes (Jon, 2026-12-10: "lots of jumping around so it
// would help one not get lost or undo a navigation choice"). Plain JavaScript for QML; the phone keeps the same rules in
// Kotlin (android Nav.kt), and docs/interfaces.org "Back and forward" describes them.
//
// A place is a flat object of what the window shows: its page, each board's lens and open sheet, June's day, the
// terminal's session. Its `focus` (which of the wide window's three columns has the keys) is kept but is not a place of
// its own: moving between columns on show is not going anywhere. The window records its place whenever that changes;
// a place equal to the one before the current is a step back (a sheet put away by Esc, the close button or the phone's
// back gesture), so forward opens it again.

/** How many places a window keeps; the oldest go first. */
export const LIMIT = 100;

/** No places yet. */
export function start() {
	return { entries: [], at: -1 };
}

// An empty part ("" or null) is the same as one left out.
function keyOf(place) {
	const empty = (v) => v === undefined || v === null || v === "";
	return JSON.stringify(Object.keys(place).filter((k) => k !== "focus" && !empty(place[k])).sort().map((k) => [k, place[k]]));
}

/** Whether A and B are the same place, whatever their focus. */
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

/**
 * The desktop boards' part of a place, from the floor (AB, AgentsBoard.qml) and the desk (PB, ProjectsBoard.qml): each
 * lens and open sheet, and the desk rail's pick. Read in a window's place binding, so it follows their properties.
 */
export function boardsPlace(ab, pb) {
	const floorSheet = !ab ? "" : ab.detailKey !== "" ? "task:" + ab.detailKey : ab.rosterNew ? "new" : ab.rosterSlug !== "" ? "clanker:" + ab.rosterSlug : ab.hostKey !== "" ? "host:" + ab.hostKey : "";
	return {
		floor: ab ? ab.mode : "",
		floorSheet,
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
	}
	if (pb && place.desk) {
		if (pb.mode !== place.desk) pb.setSection(place.desk);
		pb.day = Number(place.deskDay || 0);
		pb.pickState = place.deskState || "";
		pb.pickArea = place.deskArea || "";
		pb.detailKey = place.deskSheet || "";
	}
}

function splitSheet(sheet) {
	const s = String(sheet || "");
	if (s === "new") return ["new", ""];
	const i = s.indexOf(":");
	return i < 0 ? ["", ""] : [s.slice(0, i), s.slice(i + 1)];
}
