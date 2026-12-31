// June's page, shared by the desktop and phone clients: the status line that says who is waiting on whom, and the tabs
// of what she is doing behind the scenes (now, promised, watching, schedule) and her identity files, from the view and
// the daemon's `june` reply (src/june-page.ts). Like strip.mjs it uses only what QML's engine knows: no object spread,
// Array.prototype.at or Object.hasOwn.

import { SIGNALS, NEEDS_YOU } from "./strip.mjs";

const MINUTE = 60000;
// The Org state behind each follow signal (strip.mjs SIGNALS), for its transport key.
const STATE_OF = { AUTO: "AUTO", waiting: "AUTO", scheduled: "AUTO", stalled: "AUTO", WORK: "WORK", blocked: "WORK", asks: "LOOK", reviewing: "LOOK", HOLD: "HOLD" };

const clip = (text, max) => {
	const line = String(text || "").replace(/\s+/g, " ").trim();
	return line.length > max ? line.slice(0, max - 1).replace(/\s+$/, "") + "…" : line;
};

const pad = (n) => (n < 10 ? "0" : "") + n;
const clockOf = (d) => pad(d.getHours()) + ":" + pad(d.getMinutes());
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SAYERS = ["user", "assistant", "worker"];
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** When the user, June or a clanker last said something, in ITEMS of the live view; undefined for never. */
export function lastSaid(items) {
	for (let i = items.length - 1; i >= 0; i--) if (SAYERS.indexOf(items[i].kind) >= 0 && typeof items[i].at === "number" && items[i].private !== true) return items[i].at;
	return undefined;
}

/** A time to come or just gone, as a person says it: "14:30", "tomorrow 05:00", "Dec 9 08:00". */
export function when(ms, now) {
	const at = new Date(ms);
	const today = new Date(now);
	if (sameDay(at, today)) return clockOf(at);
	const tomorrow = new Date(now);
	tomorrow.setDate(tomorrow.getDate() + 1);
	if (sameDay(at, tomorrow)) return "tomorrow " + clockOf(at);
	const yesterday = new Date(now);
	yesterday.setDate(yesterday.getDate() - 1);
	if (sameDay(at, yesterday)) return "yesterday " + clockOf(at);
	return MONTHS[at.getMonth()] + " " + at.getDate() + " " + clockOf(at);
}

/** How long ago, roughly: "just now", "12 min", "3 h", "2 days". */
export function ago(ms, now) {
	const minutes = Math.max(0, Math.floor((now - ms) / MINUTE));
	if (minutes < 1) return "just now";
	if (minutes < 60) return minutes + " min ago";
	const hours = Math.round(minutes / 60);
	if (hours < 48) return hours + " h ago";
	return Math.round(hours / 24) + " days ago";
}

/** The newest message from the user that she is answering now, when a run is going. */
function answering(items, state) {
	if (!state || state.running !== true) return null;
	for (let i = items.length - 1; i >= 0; i--) {
		const item = items[i];
		if (item.kind === "assistant" && item.streaming !== true) return null;
		if (item.kind === "user" && item.private !== true) return item;
	}
	return null;
}

/** The briefs running in the background: the page's, which has them all, or the view's count before the first page. */
const briefCount = (state, page) => (page && page.briefs ? page.briefs.length : state.background || 0);

/** A brief's own first line. */
const briefTitle = (b) => String(b.brief || "").split("\n").find((l) => l.trim() !== "") || "A brief";

/** Her promises waiting on the user for an answer she has asked for. */
const askedOfYou = (page) => (page && page.promised ? page.promised.filter((p) => p.waiting === "user") : []);

/**
 * Who is waiting on whom, in one plain line for the status line: what she is doing for the user now, what she waits on
 * them for, then what she keeps an eye on. `page` is the last `june` reply's page, or null before the first.
 */
export function presence(items, state, page) {
	const s = state || {};
	const parts = [];
	const replying = answering(items || [], s);
	if (s.compacting) parts.push("tidying her notes");
	else if (replying) parts.push("replying to you");
	else if (s.running) parts.push("thinking");
	if (s.queued > 0) parts.push(s.queued === 1 ? "your next message waits its turn" : s.queued + " of your messages wait their turn");
	const asked = askedOfYou(page);
	if (asked.length === 1) parts.push("needs you about «" + clip(asked[0].title, 32) + "»");
	else if (asked.length > 1) parts.push("needs you about " + asked.length + " things");
	// What runs in the background by name, the newest, as Plans lists it under NOW (Jon, 2026-12-31).
	const count = briefCount(s, page);
	const newest = page && page.briefs ? page.briefs[page.briefs.length - 1] : undefined;
	if (count > 0) parts.push(newest ? "working on «" + clip(briefTitle(newest), 40) + "»" + (count > 1 ? " and " + (count - 1) + " more" : "") : "on " + count + (count === 1 ? " thing" : " things") + " in the background");
	const following = page && page.following ? page.following.length : s.following || 0;
	if (parts.length === 0 && following > 0) parts.push(following === 1 ? "keeping an eye on 1 task" : "keeping an eye on " + following + " tasks");
	else if (following > 0) parts.push("watching " + following);
	if (parts.length === 0) parts.push("free");
	return { text: parts.join(" · "), you: asked.length > 0 };
}

const RAIL_HEADS = 6;

/**
 * The chat header's rail, under the status line: how many things she is doing now (what Plans lists as going under NOW:
 * her reply or thought, and each brief in the background), how many she has promised and how many of them wait on the
 * user, the tasks she watches, each with its Org `state` for a transport key (Jon, 2026-12-10: she watches tasks, not
 * clankers) and the mood and mark of a clanker on it (as the floor has them, when it does: `floor` is agentsView's rail),
 * and when she next checks in of her own accord (the heartbeat or her pass over her promises, whichever comes first).
 * `said` is when anyone last said something, for the living comic, whose June live shows no time (Jon, 2026-12-28).
 * `state` is the view's, for what she is doing now.
 */
export function rail(page, floor, now, said, state) {
	const s = state || {};
	const p = page || { promised: [], following: [], schedule: [] };
	const heads = floor ? [].concat(floor.move || [], floor.walk || [], floor.rest || []) : [];
	const watching = (p.following || []).map((f) => {
		const task = f.id.indexOf("::") >= 0 ? f.id : "id:" + f.id;
		const seen = heads.find((h) => h.task === task);
		const state = STATE_OF[f.signal] || "";
		if (seen) return { key: task, title: f.title, state, harness: seen.harness || "other", mood: seen.mood, mark: seen.mark || "", task };
		const asks = NEEDS_YOU.indexOf(f.signal) >= 0;
		return { key: task, title: f.title, state, harness: "other", mood: asks ? "alert" : f.signal === "WORK" ? "work" : "rest", mark: asks ? "?" : "", task };
	});
	// Those wanting the user first, then those at work, then the rest, as the floor's rail orders them.
	const rank = { alert: 0, work: 1, rest: 2 };
	watching.sort((a, b) => (rank[a.mood] ?? 3) - (rank[b.mood] ?? 3));
	const checks = (p.schedule || []).filter((e) => (e.name === "heartbeat" || e.name === "promises" || e.name === "open items") && e.at !== undefined).map((e) => e.at);
	const next = checks.length > 0 ? Math.min.apply(null, checks) : undefined;
	return {
		now: (s.running || s.compacting ? 1 : 0) + briefCount(s, page),
		promised: (p.promised || []).length,
		you: askedOfYou(p).length,
		watching: watching.slice(0, RAIL_HEADS),
		following: watching.length,
		more: Math.max(0, watching.length - RAIL_HEADS),
		nextCheck: next === undefined ? "" : when(next, now),
		lastSaid: !said ? "" : (sameDay(new Date(said), new Date(now)) ? "" : WEEKDAYS[new Date(said).getDay()] + " ") + clockOf(new Date(said)),
	};
}

const WAITS = { june: "hers to move", user: "needs you", outside: "waits on something outside" };

/**
 * The page's tabs, each with its rows: a `title`, a `detail` line or two, a `meta` line, a `tone` ("you" for what waits on
 * the user, "work" for what runs now, "" otherwise) and an `open` the client acts on ({ task: id } opens a task on the
 * Agents board, { file: name } an identity file). `empty` is what a tab says with no rows.
 */
export function tabs(items, state, page, now) {
	const s = state || {};
	const p = page || { briefs: [], promised: [], following: [], schedule: [], files: [] };
	const rows = { now: [], promised: [], watching: [], schedule: [], identity: [] };

	const replying = answering(items || [], s);
	if (replying || s.running || s.compacting) {
		const tools = (items || []).filter((i) => i.kind === "tool" && i.status === "running" && i.private !== true).map((i) => clip(i.summary || i.name, 80));
		rows.now.push({
			title: s.compacting ? "Tidying her notes" : replying ? "Replying to you" : "Thinking",
			detail: replying ? "«" + clip(replying.text, 140) + "»" : "",
			meta: tools.length > 0 ? tools.join(" · ") : s.compacting ? "folding older conversation into a summary" : "working out what to say",
			tone: "work",
			open: null,
		});
	}
	for (const b of p.briefs) {
		const lines = String(b.brief || "").split("\n").filter((l) => l.trim() !== "");
		rows.now.push({ title: clip(briefTitle(b), 90), detail: clip(lines.slice(1).join(" "), 200), meta: "in the background · started " + ago(b.started, now), tone: "work", open: null });
	}
	if (s.queued > 0) rows.now.push({ title: s.queued === 1 ? "Your next message" : s.queued + " of your messages", detail: "", meta: "wait their turn behind what she is doing", tone: "", open: null });

	const order = { user: 0, june: 1, outside: 2 };
	const promised = p.promised.slice().sort((a, b) => order[a.waiting] - order[b.waiting] || a.opened - b.opened);
	for (const item of promised) {
		const metas = [WAITS[item.waiting] || item.waiting];
		if (item.question && item.waiting === "user") metas.push(item.asked !== undefined ? "asked " + ago(item.asked, now) : "not asked yet");
		if (item.stuck) metas.push("stuck after " + item.tried + " checks; waits for the morning");
		else if (item.lookAt !== undefined) metas.push("she checks again " + (item.lookAt <= now ? "soon" : when(item.lookAt, now)));
		metas.push("opened " + ago(item.opened, now));
		rows.promised.push({
			title: item.title + (item.for ? ", for " + item.for : ""),
			detail: (item.question && item.waiting === "user" ? "Question: " + item.question + "\n" : "") + "Next: " + item.next,
			meta: metas.join(" · "),
			tone: item.waiting === "user" ? "you" : "",
			open: null,
		});
	}

	for (const f of p.following) {
		const metas = [SIGNALS[f.signal] || String(f.signal).toLowerCase(), "on " + f.host];
		if (f.since !== undefined) metas.push("since " + when(f.since, now));
		if (f.updatesUntil !== undefined && f.updatesUntil > now) metas.push("updates every " + Math.round(f.updatesEveryMs / MINUTE) + " min");
		rows.watching.push({
			title: f.title,
			detail: f.adopted ? "you asked her to follow it" : "she queued it " + ago(f.queuedAt, now),
			meta: metas.join(" · "),
			tone: NEEDS_YOU.indexOf(f.signal) >= 0 ? "you" : f.signal === "WORK" ? "work" : "",
			// Its Org state, for its transport key on the sheet.
			state: STATE_OF[f.signal] || "",
			// The boards key a task with an Org ID as id:ID.
			open: { task: f.id.indexOf("::") >= 0 ? f.id : "id:" + f.id },
		});
	}

	for (const e of p.schedule) rows.schedule.push({ title: e.name, detail: e.note, meta: e.at !== undefined ? when(e.at, now) : "", tone: "", open: null });

	for (const f of p.files)
		rows.identity.push({
			title: f.label,
			detail: f.note,
			meta: (f.changed !== undefined ? "changed " + when(f.changed, now) : "not written yet") + (f.editable ? "" : " · read-only"),
			tone: "",
			open: { file: f.name },
		});

	const now0 = rows.now.length;
	const you = rows.promised.filter((r) => r.tone === "you").length;
	return [
		{ id: "now", label: "now", count: now0, rows: rows.now, empty: "Nothing right now. She is free." },
		{ id: "promised", label: "promised", count: rows.promised.length, you: you, rows: rows.promised, empty: "Nothing she has promised is still open." },
		{ id: "watching", label: "watching", count: rows.watching.length, rows: rows.watching, empty: "She is not following any tasks." },
		{ id: "schedule", label: "schedule", count: 0, rows: rows.schedule, empty: "Nothing on her own clock." },
		{ id: "identity", label: "identity", count: 0, rows: rows.identity, empty: "Her files are not readable from here." },
	];
}
