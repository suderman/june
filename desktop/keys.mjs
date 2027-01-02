// Modal keyboard navigation for June's desktop client (June's window; live June over the desktop only takes typing): INSERT vs NORMAL
// toggled by Tab, hjkl + n/p + N/P + Z (toggle bottom/top) + [ / ] sub-sections + SPC leader + ? cheatsheet,
// aligned with Jon's custom Meow Emacs bindings. Plain JS (QML engine safe: no Array.prototype.at, Object.hasOwn,
// or object spread).

export const COLUMNS = ["agents", "chat", "projects"];
// The floor's lenses: capacity (accounts, quotas, hosts), activity and clankers; and the desk's, whose tasks are shown as
// states. Each page's default is in the middle, as June's studio is (Jon, 2027-01-02).
export const AGENT_SECTIONS = ["capacity", "activity", "clankers"];
export const PROJECT_SECTIONS = ["projects", "agenda", "tasks"];

/** The pages in the navbar's order, which h and l walk as the phone's swipes do. */
export const PAGES = ["terminal", "agents", "chat", "projects", "open"];

/**
 * h or l: the page beside COLUMN in the navbar's order, terminal | floor | June | desk | open, entered at the lens it
 * last showed (Jon, 2026-12-10: as the phone's swipes, not through the lenses, which [ and ] step). The terminal, which
 * June's Emacs counts as, and the open tasks are the ends, where h and l stop. Returns `{ column, section: "" }`; the other arguments are kept for callers.
 */
export function stepHorizontal({ column, delta }) {
	const i = PAGES.indexOf(column === "editor" ? "terminal" : column);
	const from = i >= 0 ? i : PAGES.indexOf("chat");
	return { column: PAGES[Math.max(0, Math.min(PAGES.length - 1, from + (delta < 0 ? -1 : 1)))], section: "" };
}

/**
 * The terminal page's NORMAL keys (Jon, 2026-12-10): it opens in NORMAL, as the rest of June does, and its keys are
 * June's until i or a hands them to the compose bar (I or A, or a click, to the program itself); Esc comes back, and
 * Shift+Esc gives the program its own Escape. EV is shell.qml keyEv's; null when June has nothing for the key.
 */
export function terminalKey(ev) {
	const e = ev || {};
	// A shifted letter as its capital, whatever text the event carried.
	const text = e.shift && /^[a-z]$/.test(e.text || "") ? e.text.toUpperCase() : e.text || "";
	const key = e.key || "";
	if (e.ctrl || e.alt) return null;
	if (key === "Escape") return e.shift ? { action: "programEscape" } : { action: "noop" };
	if (text === "i" || text === "a") return { action: "compose" };
	if (text === "I" || text === "A") return { action: "type" };
	if (text === "h" || key === "Left") return { action: "move", delta: -1 };
	if (text === "l" || key === "Right") return { action: "move", delta: 1 };
	if (text === "j" || key === "Down") return { action: "scroll", rows: 3 };
	if (text === "k" || key === "Up") return { action: "scroll", rows: -3 };
	if (text === "n" || key === "PageDown") return { action: "scrollPage", delta: 1 };
	if (text === "p" || key === "PageUp") return { action: "scrollPage", delta: -1 };
	if (text === "Z" || key === "Z") return { action: "bottomTop" };
	if (text === "[") return { action: "session", delta: -1 };
	if (text === "]") return { action: "session", delta: 1 };
	if (text === "/") return { action: "pick" };
	if (text === "t" || key === "Return") return { action: "task" };
	if (text === "g") return { action: "find" };
	if (text === "m") return { action: "hint" };
	// b and f: back and forward through where the window has been (Jon, 2026-12-11), as on every NORMAL page.
	if (text === "b") return { action: "history", delta: -1 };
	if (text === "f") return { action: "history", delta: 1 };
	if (text === "o") return { action: "herdr" };
	if (text === "w") return { action: "away" };
	if (text === "x") return { action: "end" };
	if (/^[1-9]$/.test(text)) return { action: "head", n: Number(text) };
	if (text === "?") return { action: "help" };
	if (text === "q" || key === "Backspace") return { action: "leave" };
	return null;
}

/** Cycles a board's sub-sections cleanly with wrap-around for `[` (-1) and `]` (+1). */
export function cycleSection(sections, current, delta) {
	if (!Array.isArray(sections) || sections.length === 0) return current;
	const i = sections.indexOf(current);
	const from = i >= 0 ? i : 0;
	return sections[(from + delta + sections.length) % sections.length];
}

/**
 * A page's icon pressed again: the lens beside CURRENT the way it is HEADING (1 right, -1 left), turning at either end
 * rather than going round (Jon, 2027-01-02; the phone's BarSwipe.kt bounce). Returns `{ section, heading }`.
 */
export function bounceSection(sections, current, heading) {
	const i = sections.indexOf(current);
	const way = sections[i + heading] === undefined ? -heading : heading;
	return { section: sections[i + way] === undefined ? current : sections[i + way], heading: way };
}

/** Clamps a stepped row cursor into [0, length - 1], returning 0 for empty lists. */
export function stepCursor(length, current, delta) {
	if (!length || length <= 0) return 0;
	const base = typeof current === "number" && !isNaN(current) ? current : 0;
	return Math.max(0, Math.min(length - 1, base + delta));
}

/**
 * The stops of a session's thread on the task sheet's floor: each message or turn of work in view, "msg", and its FOLD
 * (board.mjs threadFold), "middle", where the rows still folded are, or at the middle's end once all are open. Each
 * turn, from the user's words, is a part, which [ and ] step.
 */
export function threadStops(rows, fold) {
	const out = [];
	let turn = 0;
	(rows || []).forEach((r, i) => {
		if (r.kind === "you") turn++;
		const part = "turn:" + turn;
		if (fold && fold.left > 0 && i >= fold.at && i < fold.to) {
			if (i === fold.at) out.push({ kind: "middle", key: "middle", part });
			return;
		}
		out.push({ kind: "msg", key: "msg:" + r.key, index: i, part });
		if (fold && fold.hidden > 0 && fold.left === 0 && i === fold.to - 1) out.push({ kind: "middle", key: "middle", part });
	});
	return out;
}

/**
 * Org-style sibling-heading jump (`[` = -1, `]` = +1) across items tagged with `.group`.
 * Jumps to the first item of the previous or next group; no-op on flat lists without section headings. A task sheet's
 * view is one group in several parts (`.part`: its sections, its thread's turns), each a place to stop.
 */
export function stepGroup(items, currentIndex, delta) {
	if (!Array.isArray(items) || items.length === 0) return 0;
	const cur = stepCursor(items.length, currentIndex, 0);
	const starts = [0];
	const groupOf = (x) => (x.group ?? "") + "|" + (x.part ?? "");
	for (let i = 1; i < items.length; i++) {
		if (groupOf(items[i]) !== groupOf(items[i - 1])) starts.push(i);
	}
	if (starts.length <= 1) return cur;
	let g = 0;
	for (let i = 0; i < starts.length; i++) {
		if (starts[i] <= cur) g = i;
		else break;
	}
	const nextG = delta < 0 ? Math.max(0, g - 1) : Math.min(starts.length - 1, g + 1);
	return starts[nextG];
}

/** Jumps a Flickable's `contentY` to the previous (-1) or next (+1) section stop Y. */
export function stepSectionY(stops, currentY, delta, maxY) {
	if (!Array.isArray(stops) || stops.length === 0) return Math.max(0, currentY);
	const cap = Math.max(0, maxY ?? 0);
	const sorted = [];
	for (let i = 0; i < stops.length; i++) {
		const y = Math.max(0, Math.min(cap, Math.round(stops[i])));
		if (sorted.length === 0 || y > sorted[sorted.length - 1] + 4) sorted.push(y);
	}
	if (delta > 0) {
		for (let i = 0; i < sorted.length; i++) if (sorted[i] > currentY + 12) return sorted[i];
		return sorted[sorted.length - 1];
	}
	for (let i = sorted.length - 1; i >= 0; i--) if (sorted[i] < currentY - 12) return sorted[i];
	return sorted[0];
}

/**
 * Org-style `Tab` visibility cycle across a board's collapsible sections.
 * - First press on `targetId`: toggles `targetId` directly, then arms `"expandAll"` or `"collapseAll"` for a repeat press.
 * - Consecutive `Tab` press on the same `targetId` (or `globalOnly` for Shift+Tab): expands all or collapses all.
 * Returns `{ openMap, nextCycle }` where `nextCycle = { targetId, phase }`.
 */
export function cycleSections(sectionIds, openMap, defaultOpenFn, targetId, prevCycle, globalOnly) {
	const ids = Array.isArray(sectionIds) ? sectionIds : [];
	const current = {};
	for (let i = 0; i < ids.length; i++) {
		const id = ids[i];
		current[id] = openMap && openMap[id] !== undefined ? Boolean(openMap[id]) : Boolean(defaultOpenFn(id));
	}
	const next = Object.assign({}, openMap || {}, current);
	if (ids.length === 0) return { openMap: next, nextCycle: null };

	const allOpen = (map) => {
		for (let i = 0; i < ids.length; i++) if (!map[ids[i]]) return false;
		return true;
	};
	const allClosed = (map) => {
		for (let i = 0; i < ids.length; i++) if (map[ids[i]]) return false;
		return true;
	};
	const setAll = (val) => {
		for (let i = 0; i < ids.length; i++) next[ids[i]] = val;
	};

	if (globalOnly) {
		const wantOpen = !allOpen(current);
		setAll(wantOpen);
		return { openMap: next, nextCycle: { targetId: targetId, phase: wantOpen ? "collapseAll" : "expandAll" } };
	}

	if (prevCycle && prevCycle.targetId === targetId && (prevCycle.phase === "expandAll" || prevCycle.phase === "collapseAll")) {
		if (prevCycle.phase === "expandAll") {
			if (allOpen(current)) {
				setAll(false);
				return { openMap: next, nextCycle: { targetId: targetId, phase: "expandAll" } };
			}
			setAll(true);
			return { openMap: next, nextCycle: { targetId: targetId, phase: "collapseAll" } };
		}
		if (allClosed(current)) {
			setAll(true);
			return { openMap: next, nextCycle: { targetId: targetId, phase: "collapseAll" } };
		}
		setAll(false);
		return { openMap: next, nextCycle: { targetId: targetId, phase: "expandAll" } };
	}

	const wasOpen = Boolean(current[targetId]);
	next[targetId] = !wasOpen;
	let phase;
	if (!wasOpen) phase = allOpen(next) ? "collapseAll" : "expandAll";
	else phase = allClosed(next) ? "expandAll" : "collapseAll";
	return { openMap: next, nextCycle: { targetId: targetId, phase: phase } };
}

/** Steps an ISO YYYY-MM-DD date string by `days` using UTC so local DST never skips a day. */
export function stepIsoDate(iso, days) {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ""));
	if (!m) return String(iso ?? "");
	const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
	const y = String(d.getUTCFullYear()).padStart(4, "0");
	const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
	const da = String(d.getUTCDate()).padStart(2, "0");
	return y + "-" + mo + "-" + da;
}

/** Single-key mnemonics for Org task state transitions in TaskDetail's `s` quick-pick. */
export const STATE_KEY_MAP = [
	["TODO", "t"],
	["AUTO", "a"],
	["LOOK", "e"],
	["HOLD", "h"],
	["DONE", "d"],
	["CANCELLED", "c"],
	// No state: a plain heading again.
	["", "x"],
];

/** Whether DETAIL has an agent on it, which org-edit trash refuses until it stops. */
export function trashBlocked(detail) {
	return detail.state === "WORK" && (detail.tags ?? []).indexOf("live") >= 0;
}

/** Returns allowed single-key state transitions for a TaskDetail page. */
export function taskStateOptions(detail, locked) {
	const states = Array.isArray(detail && detail.next) ? detail.next : [];
	// A DONE task can go to its archive, by Org's own key for it; any task to the trash, unless its worker is running.
	const archive = !locked && detail && detail.state === "DONE" ? [{ key: "$", state: "archive", archive: true }] : [];
	if (!locked && detail && !trashBlocked(detail)) archive.push({ key: "D", state: "trash", trash: true });
	const out = [];
	const used = {};
	for (let i = 0; i < states.length; i++) {
		const st = states[i];
		let key = "";
		for (let j = 0; j < STATE_KEY_MAP.length; j++) {
			if (STATE_KEY_MAP[j][0] === st) { key = STATE_KEY_MAP[j][1]; break; }
		}
		if (!key) key = st.slice(0, 1).toLowerCase();
		if (used[key]) continue;
		used[key] = true;
		out.push({ key: key, state: st });
	}
	return out.concat(archive);
}

/** Flat ordered list of keyboard-selectable rows on the Agents board for the current mode. */
export function agentsItems(view, mode, opts) {
	const v = view || {};
	const o = opts || {};
	const out = [];
	// The clankers lens lists clankers; the capacity lens lists hosts.
	if (mode === "clankers") {
		const cards = v.roster || [];
		for (let i = 0; i < cards.length; i++) {
			out.push({ kind: "clanker", group: "clankers", key: "clanker:" + cards[i].slug, slug: cards[i].slug });
		}
		return out;
	}
	if (mode === "capacity") {
		const hosts = v.hosts || [];
		for (let i = 0; i < hosts.length; i++) {
			out.push({ kind: "host", group: "hosts", key: "host:" + hosts[i].host, host: hosts[i].host });
		}
		return out;
	}
	const openMap = o.openSections || {};
	const isOpen = (sec, def) => (openMap[sec] !== undefined ? Boolean(openMap[sec]) : def);
	const needs = v.needs || [];
	if (needs.length > 0) {
		out.push({ kind: "section", group: "needs", section: "needs", key: "sec:needs" });
		if (isOpen("needs", true)) {
			for (let i = 0; i < needs.length; i++) {
				out.push({ kind: "need", group: "needs", section: "needs", key: "need:" + i, task: needs[i].task || "", link: needs[i].link || "" });
			}
		}
	}
	const snoozed = v.snoozed || [];
	if (snoozed.length > 0) {
		out.push({ kind: "section", group: "snoozed", section: "snoozed", key: "sec:snoozed" });
		if (isOpen("snoozed", false)) {
			for (let i = 0; i < snoozed.length; i++) {
				out.push({ kind: "snoozed", group: "snoozed", section: "snoozed", key: "snz:" + i, task: snoozed[i].task || "", link: snoozed[i].link || "" });
			}
		}
	}
	const working = v.working || [];
	if (working.length > 0) {
		out.push({ kind: "section", group: "working", section: "working", key: "sec:working" });
		if (isOpen("working", true)) {
			for (let i = 0; i < working.length; i++) {
				out.push({ kind: "working", group: "working", section: "working", key: "work:" + i, task: working[i].task || "", link: working[i].link || "", host: working[i].host || "", terminal: working[i].terminal || "" });
			}
		}
	}
	const idle = v.idle || [];
	if (idle.length > 0) {
		out.push({ kind: "section", group: "idle", section: "idle", key: "sec:idle" });
		const idleShown = openMap.idle !== undefined ? Boolean(openMap.idle) : Boolean(o.idleOpen);
		if (idleShown) {
			for (let i = 0; i < idle.length; i++) {
				out.push({ kind: "idle", group: "idle", section: "idle", key: "idle:" + i, task: idle[i].task || "", link: idle[i].link || "" });
			}
		}
	}
	const recent = (v.recent || []).slice(0, 6);
	if (recent.length > 0) {
		out.push({ kind: "section", group: "recent", section: "recent", key: "sec:recent" });
		if (isOpen("recent", true)) {
			for (let i = 0; i < recent.length; i++) {
				out.push({ kind: "recent", group: "recent", section: "recent", key: "rec:" + i, task: recent[i].task || "", link: recent[i].link || "" });
			}
		}
	}
	// What is queued for agents is on the desk's open lens now (Jon, 2026-12-10).
	const reviewing = v.reviewing || [];
	if (reviewing.length > 0) {
		out.push({ kind: "section", group: "reviewing", section: "reviewing", key: "sec:reviewing" });
		if (isOpen("reviewing", true)) {
			for (let i = 0; i < reviewing.length; i++) {
				out.push({ kind: "reviewing", group: "reviewing", section: "reviewing", key: "rev:" + i, task: reviewing[i].task || "", link: reviewing[i].link || "" });
			}
		}
	}
	return out;
}

/**
 * The desk's keyboard-selectable items (board.mjs deskView), in order: each section's rows, then its "all N ›" when it
 * has one; while searching, the capture row last. A section is a group, for jumping between headings.
 */
export function deskItems(view) {
	const out = [];
	const sections = (view && view.sections) || [];
	for (let si = 0; si < sections.length; si++) {
		const sec = sections[si];
		const rows = sec.rows || [];
		for (let ri = 0; ri < rows.length; ri++) out.push({ kind: "row", group: sec.id, key: sec.id + "#" + ri, entry: rows[ri] });
		if (sec.pick) out.push({ kind: "more", group: sec.id, key: sec.id + "#more", pick: sec.pick });
	}
	if (view && view.searching && view.canCreate) out.push({ kind: "create", group: "create", key: "create" });
	if (view && view.searching) out.push({ kind: "capture", group: "capture", key: "capture" });
	return out;
}

/** Starting mode when opening June: INSERT for talking, NORMAL when opening straight to a board or past history. */
export function initialNormalMode({ tab, narrow, past }) {
	if (past) return true;
	if (narrow && tab && tab !== "chat") return true;
	return false;
}

/** Flat ordered list of keyboard-selectable items inside a TaskDetail sheet. */
export function taskDetailItems(opts) {
	const o = opts || {};
	const out = [];
	// The redesigned page (VIEW set): the ticket's fields, each the control that changes it, then the one view shown.
	if (o.view) {
		// Everything on the ticket that a click works is a stop too, in reading order, and Return does what the click
		// does: the band's links (BAND: "project", "id", "emacs", "herdr" as shown), the state stamp, which is always one and opens
		// the change rows, the title when it can be renamed, and the ticket's fields (FIELDS: "handTo", "schedule",
		// "deadline" as they can be changed).
		for (const name of Array.isArray(o.band) ? o.band : []) out.push({ kind: "band", name, group: "ticket", key: "band:" + name });
		out.push({ kind: "ticket", group: "ticket", key: "ticket" });
		if (o.renamable) out.push({ kind: "title", group: "ticket", key: "title" });
		for (const opens of Array.isArray(o.fields) ? o.fields : []) out.push({ kind: "field", opens, group: "ticket", key: "field:" + opens });
		if ((Number(o.stateCount) || 0) > 0) out.push({ kind: "moveTo", group: "ticket", key: "moveTo" });
		if (o.assignable && (Number(o.assignCount) || 0) > 0) out.push({ kind: "handTo", group: "ticket", key: "handTo" });
		if (o.datable) out.push({ kind: "schedule", group: "ticket", key: "schedule" });
		if (o.datable) out.push({ kind: "deadline", group: "ticket", key: "deadline" });
		if (o.view === "dialog") {
			// The heading's sessions first, as the view shows them; Return opens one.
			for (let i = 0; i < Math.max(0, Number(o.sessionCount) || 0); i++) out.push({ kind: "session", group: "view", part: "sessions", key: "session:" + i, index: i });
			// Whose run the thread is (RUNCOUNT of them), and while the list is open (RUNSOPEN) each run.
			const runs = Math.max(0, Number(o.runCount) || 0);
			if (runs > 0) out.push({ kind: "run", group: "view", part: "runs", key: "run" });
			if (o.runsOpen && runs > 1) for (let i = 0; i < runs; i++) out.push({ kind: "runPick", group: "view", part: "runs", key: "run:" + i, index: i });
			// Each entry's file and session links (askedLinks, earlierLinks: how many each has) follow it as stops of
			// their own, so Return opens them as a click does.
			const links = (n, at, entryKey) => { for (let j = 0; j < Math.max(0, Number(n) || 0); j++) out.push({ kind: "link", group: "view", part: at === "asked" ? "asked" : "earlier", key: "link:" + at + ":" + j, entry: at, link: j, entryKey }); };
			// The task's older record, folded behind one line over the session's thread (EARLIERFOLD), then the question.
			if (o.earlierFold) out.push({ kind: "earlier", group: "view", part: "earlier", key: "earlier" });
			const keys = Array.isArray(o.earlierKeys) ? o.earlierKeys : [];
			const counts = Array.isArray(o.earlierLinks) ? o.earlierLinks : [];
			for (let i = 0; i < Math.max(0, Number(o.earlierCount) || 0); i++) {
				out.push({ kind: "entry", group: "view", part: "earlier", key: "entry:" + i, index: i, entryKey: keys[i] || ("entry:" + i) });
				links(counts[i], i, keys[i] || ("entry:" + i));
			}
			// The thread (THREAD, threadStops), and what the session is doing now.
			for (const s of Array.isArray(o.thread) ? o.thread : []) out.push(Object.assign({ group: "view" }, s));
			if (o.live) out.push({ kind: "live", group: "view", part: "live", key: "live" });
			if (o.hasAsked) {
				out.push({ kind: "asked", group: "view", part: "asked", key: "asked", entryKey: o.askedKey || "asked" });
				links(o.askedLinks, "asked", o.askedKey || "asked");
			}
			if (o.editable) out.push({ kind: "reply", group: "view", part: "reply", key: "reply" });
		} else {
			// A document read here: the file a heading of it is in, which opens whole; and asking again for what failed.
			if (o.docFile) out.push({ kind: "docFile", group: "view", part: "head", key: "docFile" });
			if (o.retry) out.push({ kind: "retry", group: "view", part: "head", key: "retry" });
			// Task (the desk tab): every row it shows (a section's heading, a paragraph or block, a list item), so the
			// cursor walks the whole text, then each property (PROPCOUNT), which the desk lists after it; Properties: each
			// property.
			const kind = o.view === "task" ? "row" : "prop";
			for (let i = 0; i < Math.max(0, Number(o.viewCount) || 0); i++) out.push({ kind, group: "view", part: (o.viewParts || [])[i], key: kind + ":" + i, index: i });
			if (o.view === "task") for (let i = 0; i < Math.max(0, Number(o.propCount) || 0); i++) out.push({ kind: "prop", group: "view", part: "props", key: "prop:" + i, index: i });
		}
		if (!out.some((x) => x.group === "view")) out.push({ kind: "view", group: "view", key: "view" });
		return out;
	}
	if (o.renamable) out.push({ kind: "title", group: "slip", key: "title" });
	if (o.hasAsked) out.push({ kind: "asked", group: "asks", key: "asked", entryKey: o.askedKey || "asked" });
	const n = Math.max(0, Number(o.earlierCount) || 0);
	const keys = Array.isArray(o.earlierKeys) ? o.earlierKeys : [];
	for (let i = 0; i < n; i++) {
		out.push({ kind: "entry", group: "dialog", key: "entry:" + i, index: i, entryKey: keys[i] || ("entry:" + i) });
	}
	if (o.editable) out.push({ kind: "reply", group: "reply", key: "reply" });
	if ((Number(o.stateCount) || 0) > 0) out.push({ kind: "moveTo", group: "change", key: "moveTo" });
	if (o.assignable && (Number(o.assignCount) || 0) > 0) out.push({ kind: "handTo", group: "change", key: "handTo" });
	if (o.editable) out.push({ kind: "schedule", group: "change", key: "schedule" });
	if (o.editable) out.push({ kind: "deadline", group: "change", key: "deadline" });
	return out;
}

/** Extracts plain copyable text from a composed panel object (prefers an artifact's literal body, then June's beats). */
export function panelCopyText(panel) {
	if (!panel || !Array.isArray(panel.elements)) return "";
	for (let i = 0; i < panel.elements.length; i++) {
		const e = panel.elements[i];
		if (e && e.artifact && typeof e.artifact.text === "string" && e.artifact.text !== "") return e.artifact.text;
	}
	const june = [];
	for (let i = 0; i < panel.elements.length; i++) {
		const e = panel.elements[i];
		if (e && e.kind === "june" && typeof e.text === "string" && e.text.trim() !== "") june.push(e.text.trim());
	}
	if (june.length > 0) return june.join("\n\n");
	for (let i = 0; i < panel.elements.length; i++) {
		const e = panel.elements[i];
		if (e && e.kind === "user" && typeof e.text === "string" && e.text.trim() !== "") return e.text.trim();
	}
	return "";
}

/** Extracts actionable targets (artifacts, file cards, pictures, Org/Markdown links) from a composed panel. */
export function panelActions(panel, attachedBase) {
	const out = [];
	if (!panel || !Array.isArray(panel.elements)) return out;
	const seenUrl = {};
	const addUrl = (url, label) => {
		const u = String(url ?? "").trim();
		if (!u || seenUrl[u]) return;
		seenUrl[u] = true;
		out.push({ kind: "link", url: u, label: label || u });
	};
	for (let i = 0; i < panel.elements.length; i++) {
		const e = panel.elements[i];
		if (!e) continue;
		if (e.artifact) {
			const name = e.artifact.title || e.artifact.language || "artifact";
			out.push({
				kind: "artifact",
				artifact: e.artifact,
				item: { kind: "artifact", name: name, text: e.artifact.text || "", lines: e.artifact.lines ?? null },
				label: name,
			});
		}
		// A long note (a pasted prompt), which the panel shows only the start of: all of it, as a code card's text.
		const said = e.kind === "user" ? String(e.text ?? (e.item && e.item.text) ?? "") : "";
		if (said.length > 600 || said.split("\n").length > 10) {
			out.push({ kind: "artifact", item: { kind: "artifact", name: "Your message", text: said, lines: null, note: true }, label: "your message" });
		}
		if (e.kind === "user" && attachedBase) {
			const msgId = (e.item && e.item.id) || panel.id;
			const base = attachedBase + msgId + "/";
			const pics = e.pictures || 0;
			const files = Array.isArray(e.files) ? e.files : [];
			const set = [];
			for (let p = 0; p < pics; p++) set.push({ kind: "picture", url: base + p, name: pics > 1 ? "picture " + (p + 1) + " of " + pics : "picture" });
			for (let j = 0; j < files.length; j++) {
				const f = files[j];
				if (f && !f.expired) set.push({ kind: f.preview || "file", url: base + "file/" + f.n, name: f.name || "file" });
			}
			for (let s = 0; s < set.length; s++) {
				out.push({
					kind: "file",
					item: { kind: set[s].kind, url: set[s].url, name: set[s].name, set: set, at: s },
					label: set[s].name,
				});
			}
		}
		if (e.kind === "shown" && attachedBase && Array.isArray(e.files)) {
			const set = [];
			for (let j = 0; j < e.files.length; j++) {
				const f = e.files[j];
				if (f) set.push({ kind: f.preview || "file", url: attachedBase + f.id + "/file/" + f.n, name: f.name || "file" });
			}
			for (let s = 0; s < set.length; s++) {
				out.push({
					kind: "file",
					item: { kind: set[s].kind, url: set[s].url, name: set[s].name, set: set, at: s },
					label: set[s].name,
				});
			}
		}
		if (typeof e.text === "string" && e.text !== "") {
			const orgRe = /\[\[([^\[\]]+)\](?:\[([^\[\]]*)\])?\]/g;
			let m;
			while ((m = orgRe.exec(e.text)) !== null) addUrl(m[1], m[2] || m[1]);
			const mdRe = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
			while ((m = mdRe.exec(e.text)) !== null) addUrl(m[2], m[1]);
		}
	}
	return out;
}

/** Home-row-first Avy/Vimium hint alphabet. */
export const HINT_KEYS = "asdfjklghqwertuiopzxcvbnm";

/** Generates `count` unique lowercase hint codes (single-letter up to 25 targets, two-letter beyond). */
export function hintLabels(count) {
	const n = Math.max(0, Number(count) || 0);
	const out = [];
	if (n === 0) return out;
	if (n <= HINT_KEYS.length) {
		for (let i = 0; i < n; i++) out.push(HINT_KEYS[i]);
		return out;
	}
	for (let i = 0; i < HINT_KEYS.length && out.length < n; i++) {
		for (let j = 0; j < HINT_KEYS.length && out.length < n; j++) {
			out.push(HINT_KEYS[i] + HINT_KEYS[j]);
		}
	}
	return out;
}

/** Matches a typed hint prefix against `hints` (`[{ code, ... }]`). */
export function matchHint(hints, typed) {
	const t = String(typed ?? "").toLowerCase();
	if (!Array.isArray(hints) || hints.length === 0 || t === "") return { kind: "none" };
	const remaining = [];
	for (let i = 0; i < hints.length; i++) {
		const h = hints[i];
		if (!h || typeof h.code !== "string") continue;
		if (h.code === t) return { kind: "exact", hint: h };
		if (h.code.indexOf(t) === 0) remaining.push(h);
	}
	if (remaining.length > 0) return { kind: "prefix", remaining: remaining };
	return { kind: "none" };
}

/** A key typed while HINTS are up, TYPED so far: { typed } to go on with, or { done: true }, with `hint` when one was named. */
export function typeHint(hints, typed, ev) {
	if (ev.key === "Backspace") return { typed: typed.slice(0, -1) };
	if (!/^[a-zA-Z]$/.test(ev.text || "")) return { done: true };
	const next = typed + ev.text.toLowerCase();
	const m = matchHint(hints, next);
	return m.kind === "prefix" ? { typed: next } : { done: true, hint: m.hint };
}

/** Entries shown in the compact SPC leader bar (Which-Key style). */
export const LEADER_HINTS = [
	{ key: "q", label: "do not disturb" },
	{ key: "c", label: "comic / console" },
	{ key: "d", label: "dark / light" },
	{ key: "l", label: "live June" },
	{ key: "a", label: "attach file (a task sheet's reply, else June)" },
	{ key: "r", label: "refresh" },
	{ key: "w", label: "Radio June / Just June" },
	{ key: "t", label: "terminal" },
	{ key: "e", label: "editor" },
	{ key: "?", label: "cheatsheet" },
];

/** Context-aware cheatsheet sections for `?`. */
export function helpSections(surface, column, sheet) {
	if (column === "terminal" && !sheet) {
		return [
			{
				title: "Terminal · NORMAL",
				rows: [
					["i / a", "write in the compose bar"],
					["I / A / click", "type straight into the program"],
					["Tab", "compose bar → the program"],
					["Esc", "back to NORMAL, from either; ends a find"],
					["S-Esc", "Escape for the program"],
					["l", "out to the floor"],
					["b / f", "back / forward through where you have been"],
					["j / k", "scroll the history"],
					["n / p", "page down / up; next / prev match after g, Enter"],
					["Z", "bottom ↔ top"],
				],
			},
			{
				title: "Terminals",
				rows: [
					["[ / ]", "prev / next terminal"],
					["/", "find a session or buffer"],
					["t / RET", "the terminal's task"],
					["g", "find in the output"],
					["o", "open in Herdr"],
					["w", "put it away, to the list; it runs on"],
					["x", "end the session"],
					["m", "a letter on everything clickable"],
					["1–9", "the Nth in the list"],
					["q / Bksp", "leave the terminal"],
				],
			},
		];
	}
	if (sheet === "task" || sheet === "document") {
		const reading = sheet === "document";
		return [
			{
				title: reading ? "Reading a document" : "Task · Move",
				rows: [
					["j / k", "next / prev row, through a long one first"],
					["[ / ]", reading ? "prev / next section" : "prev / next section, or turn of the thread"],
					["N / P / Z", "page down / up, bottom ↔ top"],
					["h / l", "sessions / outline, then h to the desk (on a row of choices, choose)"],
					["RET", "do what a click does: fold, tick, open"],
					["o", "open the row's link or picture"],
					["Tab / S-Tab", "fold this section / all of them"],
					["m", "a letter on everything clickable"],
				].concat(reading
					? [["Esc / Bksp / q", "back a level"], ["X", "straight back to the task"]]
					: [["n / p", "next / prev task"], ["< / > / .", "older / newer / newest session"], ["/", "find an open task"], ["Esc", "back where you were"], ["Ctrl+W / q / Bksp", "take it off the list"], ["Ctrl+Tab", "the next open task"], ["Ctrl+Shift+H", "the open page, and back"]]),
			},
			{
				title: "Do",
				rows: (reading ? [["e", "open it in the Editor"], ["T", "open its own task's sheet"]] : []).concat([
					["s", "state: its letter; $ archives a DONE one; D deletes"],
					["D", "done & next"],
					["b / f", "back / forward, undoing and redoing what was done"],
					["u", "undo the last change, staying here"],
					["w / W", "schedule / deadline"],
					["A", "assign (1–9, j k)"],
					["R", "rename"],
					["*", "have June watch it, or stop"],
					["i / a / r", "reply (Enter sends)"],
					["+", "attach files; writing, C-o files, C-i newest picture, C-v paste, Bksp takes one off"],
					["y / c", "copy the last reply / this row"],
					["Y", "read the last reply aloud, or pause it"],
				], reading ? [] : [["e / t", "editor / terminal"]]),
			},
		];
	}
	// The preview over the window ("preview"), or the same in a window of its own ("media").
	if (sheet === "preview" || sheet === "media") {
		return [{ title: "Picture or file", rows: [["h / l", "previous / next"], ["j / k, n / p", "scroll or turn pages"], ["+ / - / 0", "enlarge / smaller / fit (then h j k l move)"], ...(sheet === "preview" ? [["f", "move it to its own window"]] : []), ["Space", "play or pause"], ["e / o", "open it in the browser"], ["c", "copy code or a note"], ["s", "a page's source, or the page again"], ["q / Esc / Bksp", "close"]] }];
	}
	if (sheet === "create") {
		return [{ title: "New task", rows: [["RET / Ctrl+RET", "create task"], ["Esc / q", "close"]] }];
	}
	if (sheet === "starthost") {
		return [{ title: "Start on an account", rows: [["j / k", "select host"], ["RET", "start there, then pick a folder"], ["q / Esc / Bksp", "back"]] }];
	}
	if (sheet === "host" || sheet === "roster" || sheet === "start") {
		const rows = sheet === "host"
			? [
				["j / k", "select harness / terminal"],
				["[ / ]", "harnesses ↔ terminals"],
				["n / p", "page down / up"],
				["RET", "start harness / open terminal"],
				["Z", "bottom ↔ top"],
				["q / Esc / Bksp", "close host page"],
			]
			: sheet === "roster"
				? [
					["d / RET", "open terminal, or start clanker"],
					["e", "edit clanker card"],
					["[ / ]", "prev / next section"],
					["j k / n p", "scroll / page"],
					["Z", "bottom ↔ top"],
					["q / Esc / Bksp", "close card"],
				]
				: [
					["j / k", "select folder"],
					["n / p", "page down / up"],
					["RET", "start there / type path"],
					["q / Esc / Bksp", "back"],
				];
		return [{ title: sheet === "host" ? "Host page" : sheet === "roster" ? "Clanker card" : "Start an agent", rows: rows }];
	}
	const nav = [
		["i / a", "Insert mode (Esc back)"],
		["h / l", "left / right through the pages, out to terminal / open"],
		["[ / ]", "prev / next lens"],
		["1 / 2 / 3", "floor / june / desk"],
		["Alt+1 … 5", "terminal / floor / june / desk / tasks, from anywhere, terminal included"],
		["Alt+h j k l", "h j k l from anywhere, typing included: on the tasks page h / l leave too; in the terminal h / l leave and j / k scroll; in the editor only h / l, so Emacs keeps M-j and M-k"],
		["Alt+← / →, Alt+b / f", "back / forward through where you have been, undoing and redoing changes to tasks on the way (b / f in NORMAL; B / F list the places)"],
		["n / p", "next / prev heading"],
		["Shift+Space", "hold to preview a task"],
		["j / k", "step down / up"],
		["N / P", "page down / up"],
		["Z", "bottom ↔ top"],
		["Tab / o", "cycle fold / toggle one"],
		["z", "toggle settings"],
		["m", "a letter on everything clickable: type it to click"],
		["SPC", "leader toggles"],
		["q", "close open sheet"],
		["Esc / Bksp", "cancel / close sheet"],
	];
	const ctx = column === "chat"
		? {
			title: "June",
			rows: [
				["k / j", "older / newer panel"],
				["p / n", "prev / next turn (you)"],
				["P / N", "page up / down"],
				["Tab", "toggle tool cards"],
				["RET", "open artifact / link"],
				["c", "copy focused panel"],
				["/", "search history"],
				["[ / ]", "live ↔ chat"],
				["d", "chat: month & search"],
				["r", "mark this message to reply to"],
				["Ctrl+1–3", "send a prepared answer"],
				["Ctrl+G", "suggest what to say, or hide and show it · Shift: others"],
				["< / > / .", "prev / next day / today"],
			],
		}
		: column === "agents"
			? {
				title: "Floor",
				rows: [
					["[ / ]", "capacity ↔ activity ↔ clankers"],
					["n / p", "next / prev section"],
					["j / k", "move row cursor"],
					["N / P", "page down / up"],
					["RET", "open task / card / host"],
					["Tab / S-Tab", "cycle fold (repeat: all)"],
					["o", "toggle this heading"],
					["C", "new clanker (clankers)"],
					["i / a / /", "find terminals, clankers, hosts (Esc back)"],
					["t / e", "terminal / editor"],
					["q / Bksp", "close sheet"],
				],
			}
			: {
				title: "Desk",
				rows: [
					["[ / ]", "projects ↔ agenda ↔ states"],
					["n / p", "next / prev section"],
					["j / k", "move row cursor"],
					["N / P", "page down / up"],
					["RET", "open task / project / all of a state"],
					["C / +", "new task"],
					["< / > / .", "prev / next day, state or area / none"],
					["i / a / /", "find or capture (Esc back)"],
					["e / t", "editor / terminal"],
					["q / Bksp", "close sheet"],
				],
			};
	return [{ title: "Navigation", rows: nav }, ctx];
}

/**
 * Pure key dispatcher for NORMAL mode.
 * `ev` is `{ key, text, shift, ctrl, alt }` (where `key` is a logical name like "Tab", "Escape", "Return", "Space",
 * or single-character text from Qt's KeyEvent). Returns `{ action, ... }` or `null` if unhandled.
 */
export function dispatchNormalKey(ev, ctx) {
	const key = String(ev.key ?? "");
	const text = String(ev.text ?? "");
	const shift = Boolean(ev.shift);
	const ctrl = Boolean(ev.ctrl);
	const alt = Boolean(ev.alt);
	const column = ctx.column || "chat";

	// Let Alt+* / Ctrl+* shortcuts pass through unless explicitly handled (Ctrl+N/P handled by window shortcuts too).
	if (alt || ctrl) return null;

	// Cheatsheet closes on ?, Esc, q, or Space.
	if (ctx.helpOpen) {
		if (key === "Escape" || text === "?" || text === "q" || key === "Space" || text === " ") return { action: "closeHelp" };
		if (text === "j" || text === "n" || key === "Down" || key === "PageDown") return { action: "helpScroll", delta: 1 };
		if (text === "k" || text === "p" || key === "Up" || key === "PageUp") return { action: "helpScroll", delta: -1 };
		return { action: "noop" };
	}

	// SPC leader dispatch.
	if (ctx.leader) {
		if (key === "Escape" || key === "Space" || text === " ") return { action: "cancelLeader" };
		if (text === "q") return { action: "toggleQuiet" };
		if (text === "c") return { action: "toggleLook" };
		if (text === "d") return { action: "cycleScheme" };
		if (text === "l") return { action: "toggleLive" };
		if (text === "a") return { action: "attach" };
		if (text === "r") return { action: "refresh" };
		if (text === "w") return { action: "swapRadio" };
		if (text === "t") return { action: "openApp", app: "terminal" };
		if (text === "e") return { action: "openApp", app: "editor" };
		if (text === "?") return { action: "openHelp" };
		return { action: "cancelLeader" };
	}

	// Preview modal takes precedence when open.
	if (ctx.previewOpen) {
		if (key === "Escape" || key === "Backspace" || text === "q") return { action: "closePreview" };
		if (text === "?") return { action: "toggleHelp" };
		// + and - enlarge a picture or a page, 0 fits it again; enlarged, h j k l move over it.
		if (text === "+" || text === "=") return { action: "previewZoom", delta: 1 };
		if (text === "-") return { action: "previewZoom", delta: -1 };
		if (text === "0") return { action: "previewFit" };
		if (ctx.previewZoomed) {
			if (text === "h" || key === "Left") return { action: "previewPan", x: 1, y: 0 };
			if (text === "l" || key === "Right") return { action: "previewPan", x: -1, y: 0 };
			if (text === "j" || key === "Down") return { action: "previewPan", x: 0, y: -1 };
			if (text === "k" || key === "Up") return { action: "previewPan", x: 0, y: 1 };
		}
		if (text === "h" || text === "[" || key === "Left") return { action: "previewPrev" };
		if (text === "l" || text === "]" || key === "Right") return { action: "previewNext" };
		if (text === "j" || key === "Down") return { action: "previewScroll", delta: 1 };
		if (text === "k" || key === "Up") return { action: "previewScroll", delta: -1 };
		if (text === "n" || text === "N" || key === "PageDown") return { action: "previewPage", delta: 1 };
		if (text === "p" || text === "P" || key === "PageUp") return { action: "previewPage", delta: -1 };
		if (text === "Z" || (shift && key === "Z")) return { action: "previewBottomTop" };
		if (text === "c") return { action: "previewCopy" };
		if (text === "f") return { action: "previewWindow" };
		if (text === "s") return { action: "previewSource" };
		if (text === "e" || text === "o") return { action: "previewExternal" };
		return { action: "noop" };
	}

	// Universal NORMAL keys.
	if (text === "i" || text === "a") return { action: "enterInsert" };
	if (key === "Tab") return { action: shift ? "cycleAll" : "cycleFold" };
	if (key === "Space" || text === " ") return { action: "openLeader" };
	if (text === "?") return { action: "toggleHelp" };
	if (key === "Escape") return { action: "escape" };
	if (key === "Backspace") return { action: "escape" };
	if (text === "q") return { action: "quit" };

	// Window NORMAL mode.
	if (text === "h" || key === "Left") return { action: "moveColumn", delta: -1 };
	if (text === "l" || key === "Right") return { action: "moveColumn", delta: 1 };
	if (text === "1") return { action: "setColumn", column: "agents" };
	if (text === "2") return { action: "setColumn", column: "chat" };
	if (text === "3") return { action: "setColumn", column: "projects" };
	// [ and ] step the page's lenses, its upper tabs (Jon, 2026-12-10), as they step the terminal's sessions; n and p
	// took over their headings, and N and P page.
	if (text === "[") return { action: "lens", delta: -1 };
	if (text === "]") return { action: "lens", delta: 1 };
	if (text === "z") return { action: "tradeSize" };
	if (text === "Z" || (shift && key === "Z")) return { action: "toggleBottomTop" };
	if (text === "j" || key === "Down") return { action: "step", delta: 1 };
	if (text === "k" || key === "Up") return { action: "step", delta: -1 };
	if (text === "n") return { action: "jumpHeading", delta: 1 };
	if (text === "p") return { action: "jumpHeading", delta: -1 };
	if (text === "N" || key === "PageDown") return { action: "page", delta: 1 };
	if (text === "P" || key === "PageUp") return { action: "page", delta: -1 };
	if (key === "Return" || key === "Enter") return { action: "activate" };
	// m hints the links, files and tools in view, as Meow's m selects (Jon's Emacs); b and f go back and forward through
	// where the window has been, as Emacs's C-b and C-f move (Jon, 2026-12-11).
	if (text === "m") return { action: "hint" };
	if (text === "b") return { action: "history", delta: -1 };
	if (text === "f") return { action: "history", delta: 1 };
	// B and F: the list of places that way, as holding the arrow shows.
	if (text === "B") return { action: "historyMenu", delta: -1 };
	if (text === "F") return { action: "historyMenu", delta: 1 };
	if (text === "o") return { action: "fold" };
	if (text === "c") return { action: "copy" };
	if (text === "/") return { action: "search" };
	if (text === "d") return { action: "calendar" };
	// r marks the message the living comic's list stands at, to answer it (flags.mjs).
	if (column === "chat" && text === "r") return { action: "flag" };
	if (column === "chat" && text === "<") return { action: "stepDay", delta: -1 };
	if (column === "chat" && text === ">") return { action: "stepDay", delta: 1 };
	// . is today, the day now (Jon, 2026-12-11), between < and >.
	if (text === ".") return { action: "today" };
	if (text === "u") return { action: "undo" };
	if (text === "t") return { action: "openApp", app: "terminal" };
	if (text === "e") return { action: "openApp", app: "editor" };
	return null;
}

/**
 * Up or Down in a compose bar with HISTORY (what was said, newest first) and AT the one recalled (-1 none): Up in the
 * empty box, or on the first line of one recalled and unchanged, brings back the one before; Down on its last line the
 * one after, and past the newest empties it. Returns the place now held and the text to put in, or text null when the
 * key moves the cursor as usual. A recalled one edited stays as written.
 */
export function recallStep(text, cursor, history, at, up) {
	const list = history || [];
	const recalled = at >= 0 && text === list[at];
	if (!recalled && text !== "") at = -1;
	const edge = up ? text.lastIndexOf("\n", cursor - 1) < 0 : text.indexOf("\n", cursor) < 0;
	if ((text === "" && up) || (recalled && edge)) {
		const to = at + (up ? 1 : -1);
		if (to >= -1 && to < list.length) return { at: to, text: to < 0 ? "" : list[to] };
	}
	return { at, text: null };
}

/**
 * A key in a compose bar that offers SUGGESTION (what the agent will likely hear next, src/suggest.ts) over the empty
 * box TEXT: Ctrl+Enter sends it as it is ("send"), Right puts it in the box to edit ("edit"). KEY is "enter" or "right",
 * MODS the modifiers held as { ctrl, shift, alt, meta }. Anything else, or words already in the box, is null: typing
 * starts a new message and the suggestion steps aside.
 */
export function suggestionStep(text, suggestion, key, mods) {
	if (text !== "" || !suggestion) return null;
	const m = mods || {};
	if (key === "enter" && m.ctrl && !m.shift && !m.alt && !m.meta) return "send";
	if (key === "right" && !m.ctrl && !m.shift && !m.alt && !m.meta) return "edit";
	return null;
}

/** Which of ANSWERS over the empty box TEXT a key sends: Ctrl+1 the first, and so on, DIGIT being the number pressed. -1 for none. */
export function offerStep(text, answers, digit, mods) {
	const m = mods || {};
	return text === "" && m.ctrl && !m.shift && !m.alt && !m.meta && digit >= 1 && digit <= answers.length ? digit - 1 : -1;
}
