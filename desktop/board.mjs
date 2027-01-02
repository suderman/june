// The agents and projects boards as both clients draw them (see "Agents and projects" in docs/interfaces.org): the
// window's layout, and the daemon's agenda and agents boards (src/board.ts) shaped into sections and rows. Plain
// JavaScript that QML's engine, QuickJS on the phone, and Node all run: no flatMap, no .at().
import { TASK_STATES } from "./shared/task-states.mjs";
import { HARNESSES as HARNESS_TABLE, HARNESS_ALIASES, HARNESS_NAMES, HARNESS_TONES, LAUNCHABLE_HARNESSES, OTHER_HARNESS_COLOURS } from "./shared/harnesses.mjs";
export { HARNESS_TONES };

/** The side columns' narrowest and widest widths, the gaps around them, and the strip's narrowest and widest. */
export const MIN_SIDE = 368;
export const MAX_SIDE = 460;
export const SIDE = MIN_SIDE;
export const GAP = 20;
// Narrow enough for three columns on a 1440 px portrait screen at June's 1.15 (Jon, 2026-12-14), and still as wide as the
// phone draws her.
export const MIN_STRIP = 384;
export const MAX_STRIP = 820;

/**
 * How a window `width` wide lays out: three columns (agents, the strip, projects) once each side column keeps at least
 * MIN_SIDE and the strip keeps at least MIN_STRIP. At that minimum the three columns are near even; as the window widens
 * both the strip and the side columns grow proportionally until each reaches its cap (MAX_STRIP and MAX_SIDE), after
 * which the three columns stay centred without stretching the sidebars further. Narrower windows use tabs.
 */
export function boardLayout(width) {
	const inner = width - 4 * GAP;
	const minInner = 2 * MIN_SIDE + MIN_STRIP;
	if (inner < minInner) return { columns: false, side: 0, gap: GAP, strip: Math.min(MAX_STRIP, width) };
	const maxInner = 2 * MAX_SIDE + MAX_STRIP;
	const t = Math.min(1, (inner - minInner) / (maxInner - minInner));
	const side = Math.floor(MIN_SIDE + t * (MAX_SIDE - MIN_SIDE));
	const strip = Math.floor(MIN_STRIP + t * (MAX_STRIP - MIN_STRIP));
	return { columns: true, side, gap: GAP, strip };
}

/** Each state's chip: fill and ink, ink also the outline; both pass 4.5:1. */
export const CHIPS = {
	TODO: { fill: "#ffd6cf", ink: "#8a1f12" },
	WORK: { fill: "#d7e4f2", ink: "#1c3a66" },
	LOOK: { fill: "#ebe5ff", ink: "#3d3466" },
	HOLD: { fill: "#fff3c4", ink: "#6b4e00" },
	AUTO: { fill: "#d4efe9", ink: "#0f5148" },
	DONE: { fill: "#dfead6", ink: "#2f5a22" },
};

/** The order the state counts come in: work in hand first. */
export const COUNT_ORDER = ["WORK", "LOOK", "HOLD", "AUTO", "TODO"];

/** A placeholder clanker's colours by harness, until the art lands. */
export const HARNESS = (() => {
	const map = {};
	for (let i = 0; i < HARNESS_NAMES.length; i++) {
		const name = HARNESS_NAMES[i];
		const c = HARNESS_TABLE[name].colours;
		map[name] = { eye: c.eye, band: c.band };
	}
	map.other = { eye: OTHER_HARNESS_COLOURS.eye, band: OTHER_HARNESS_COLOURS.band };
	return map;
})();

/** Harnesses and effort levels offered by the roster card editor. */
// A clanker's harness is one the dispatcher can start (Jon retired OpenCode as a worker, 2026-12-14).
export const CLANKER_HARNESSES = LAUNCHABLE_HARNESSES;
export const CLANKER_EFFORTS = ["", "low", "medium", "high", "xhigh", "max"];

/** The chip and clanker colours together, for clients that cannot read the constants directly (the phone). */
export function colours() {
	return { chips: CHIPS, harness: HARNESS, harnesses: CLANKER_HARNESSES, efforts: CLANKER_EFFORTS,
		harnessTones: HARNESS_TONES, aliases: HARNESS_ALIASES };
}

export function harnessOf(agent) {
	const raw = String(agent ?? "").toLowerCase();
	return HARNESS_ALIASES[raw] ?? HARNESS_ALIASES[raw.replace(/-code$/, "")] ?? "other";
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A YYYY-MM-DD date's weekday and day, read as the calendar date it names. */
function calendar(date) {
	const [y, m, d] = String(date).split("-").map(Number);
	const at = new Date(Date.UTC(y, m - 1, d, 12));
	return { weekday: WEEKDAYS[at.getUTCDay()], month: MONTHS[m - 1], day: d };
}

/** An Org timestamp in words that stay true whatever the day: "Tue Dec 15, 08:30–16:30", or "" when it names no date. */
export function stampWords(stamp) {
	const text = String(stamp ?? "");
	const date = /(\d{4}-\d{2}-\d{2})/.exec(text);
	if (!date) return "";
	const c = calendar(date[1]);
	const time = /\s(\d{1,2}:\d{2})(?:-(\d{1,2}:\d{2}))?(?=[\s>\]]|$)/.exec(text);
	return `${c.weekday} ${c.month} ${c.day}` + (time ? `, ${time[1]}${time[2] ? `–${time[2]}` : ""}` : "");
}

/** "SAT NOV 21" for a day heading. */
export function dayHeading(date) {
	const c = calendar(date);
	return `${c.weekday} ${c.month} ${c.day}`.toUpperCase();
}

/** The link that opens a task in Emacs at its heading line (june-open, through the clients' file links). */
export function taskLink(task) {
	return task?.file ? `file:~/org/${task.file}::${task.line}` : null;
}

/** An agent's name to show where its card is not at hand: a clanker's or a harness's id ("fern", "claude") with its capital. */
export function agentName(id) {
	return String(id ?? "").replace(/^[a-z]/, (c) => c.toUpperCase());
}

/** Org's agenda prefix for an entry ("Sched. 3x:", "In 7 d.:") as plain words. */
export function entryMeta(entry, task) {
	const extra = String(entry.extra ?? "");
	let when = "";
	let n = /Sched\.\s*(\d+)x/.exec(extra);
	if (n) when = `scheduled ${n[1]} day${n[1] === "1" ? "" : "s"} ago`;
	else if ((n = /(\d+)\s*d\.\s*ago/.exec(extra))) when = `deadline ${n[1]} day${n[1] === "1" ? "" : "s"} ago`;
	else if ((n = /In\s+(\d+)\s*d\./.exec(extra))) when = `due in ${n[1]} day${n[1] === "1" ? "" : "s"}`;
	else if ((n = /\((\d+)\/(\d+)\)/.exec(extra))) when = `day ${n[1]} of ${n[2]}`;
	else if (entry.type === "deadline") when = "due";
	else if (entry.type === "scheduled") when = "scheduled";
	const who = task?.state === "AUTO" && task.agent ? `${agentName(task.agent)} on ${task.host ?? "?"}` : "";
	return [when, who, task?.project ?? ""].filter((s) => s !== "").join(" · ");
}

function row(entry, agenda, extra) {
	const task = agenda.tasks[entry.task];
	return Object.assign({
		key: `${entry.task}|${entry.type}|${entry.date ?? ""}`,
		task: entry.task,
		state: task?.state ?? "",
		title: task?.title ?? entry.task,
		time: entry.time ?? "",
		meta: entryMeta(entry, task),
		link: taskLink(task),
	}, extra);
}

/** The open lens's states, in the order they want attention, and the words its rail and sections give them. */
export const LISTS = [["WORK", "IN PROGRESS", "work"], ["LOOK", "IN REVIEW", "look"], ["HOLD", "ON HOLD", "hold"], ["TODO", "TO DO", "todo"]];
/**
 * The open lens's rail and sections, in the order Jon reads them (2026-12-10): what is to do, what is queued for agents
 * (moved here from the floor), the open states, then what was done this week (the agenda's DONE tasks closed in the
 * last seven days).
 */
// NONE picks headings without a keyword. An empty pick clears the filter.
const DESK_LISTS = [["NONE", "NOTES", "note"], LISTS[3], ["AUTO", "QUEUED", "auto"], LISTS[0], LISTS[1], LISTS[2], ["DONE", "DONE THIS WEEK", "done"]];
/** How many of a state's tasks the open lens shows before "all N ›". */
const PREVIEW = 3;
/** How many of what needs the user the agenda shows before "all N ›". */
const NEEDS_PREVIEW = 5;
/** The projects lens's areas (src/board.ts areaOf), as its rail names them. */
const AREAS = [["projects", "PROJECTS"], ["areas", "AREAS"], ["finance", "FINANCE"], ["todo", "TODO.ORG"], ["other", "OTHER"]];
const COUNT_WORDS = { WORK: "in progress", LOOK: "review", HOLD: "on hold", AUTO: "queued", TODO: "to do" };

/**
 * The desk (the projects tab, Jon's redesign of 2026-12-09): one of three lenses, each with a rail of the same height
 * that filters its list, or what the find field turned up, which overrides the lens.
 * - agenda: the week as days (weekday, date, a dot per entry by state); the overdue, then every day from the one picked.
 * - open: the open states with their counts; each state's first few tasks and "all N ›", or every task of the one picked.
 * - projects: the areas with their project counts; the projects by last change, in the area picked.
 * Where the daemon archives (OPTS.archive), the open lens ends with ARCHIVED, which picks the archived tasks (state "ARCHIVED"): the daemon's `archived` reply,
 * newest first, each row opening its heading in Emacs and carrying `restore` ({ file, heading }) for its restore button.
 * Where it has a trash (OPTS.trash), TRASH follows, picking the deleted tasks (state "TRASH") the same way. OPTS.shelf
 * names which of the two OPTS.archived holds ("archive" or "trash"); the other shows as still being asked.
 * OPTS: { lens: "agenda" | "tasks" | "projects", day (index into the week), state, area, query, found (the daemon's last
 * find reply), archived (its last archived reply's tasks, or null while asked), pending, user, agents (the agents
 * board, to mark tasks a session is working on), now }.
 * Every row has a key, title, meta and lead; task rows a task key, state and showKey (the asterisk for none); a link
 * opens what has no task page in Emacs; `harness` marks a task a working session holds.
 */
export const CREATE_STATES = ["TODO", "HOLD", "WORK", "AUTO"];

/**
 * Writable destination files for creating a task by hand (from agenda.files, falling back to agenda.projects):
 * excludes protected files (feeds/asana.org), generated feeds, inbox.org, and archives. Pinned order: todo.org first, then active projects
 * (those with open tasks) by last change, then other writable agenda files by last change. Filtered by QUERY tokens.
 */
export function createFiles(agenda, query) {
	if (!agenda) return [];
	const openByFile = {};
	for (const p of agenda.projects ?? []) {
		let n = 0;
		for (const l of LISTS) n += p.counts?.[l[0]] ?? 0;
		openByFile[p.file] = n;
	}
	const src = Array.isArray(agenda.files) && agenda.files.length > 0 ? agenda.files : (agenda.projects ?? []);
	const seen = {};
	const all = [];
	for (const f of src) {
		const file = String(f.file ?? "");
		if (!file || seen[file] || f.protected === true) continue;
		const base = file.indexOf("/") >= 0 ? file.slice(file.lastIndexOf("/") + 1) : file;
		if (base === "asana.org" || base === "inbox.org" || base === "archive.org") continue;
		if (file.indexOf("/archive/") >= 0 || file.indexOf(".sync-conflict-") >= 0 || file.indexOf("feeds/") === 0) continue;
		seen[file] = true;
		const dir = file.indexOf("/") >= 0 ? file.slice(0, file.lastIndexOf("/")) : file;
		all.push({
			file,
			title: f.title || base.replace(/\.org$/, ""),
			area: f.area || "other",
			dir,
			changed: f.changed ?? 0,
			open: openByFile[file] ?? 0,
		});
	}
	const tokens = String(query ?? "").trim().toLowerCase().split(/\s+/).filter((t) => t !== "");
	const matched = tokens.length === 0 ? all : all.filter((f) => {
		const hay = (f.title + " " + f.file).toLowerCase();
		for (let i = 0; i < tokens.length; i++) if (hay.indexOf(tokens[i]) < 0) return false;
		return true;
	});
	const rank = (f) => {
		if (tokens.length > 0) {
			const tl = f.title.toLowerCase();
			if (tl === tokens.join(" ")) return 0;
			if (tl.indexOf(tokens[0]) === 0) return 1;
		}
		if (f.file === "todo.org") return 2;
		if (f.open > 0) return 3;
		return 4;
	};
	matched.sort((a, b) => rank(a) - rank(b) || (b.changed - a.changed) || a.title.localeCompare(b.title));
	return matched.slice(0, 60);
}

/** Smart defaults for the New Task form based on the Desk's current view and last-used file. */
export function createDefaults(view, agenda, lastFile) {
	const files = createFiles(agenda, "");
	const writable = {};
	for (let i = 0; i < files.length; i++) writable[files[i].file] = true;
	let file = "";
	if (view?.project?.file && writable[view.project.file]) file = view.project.file;
	else if (lastFile && writable[lastFile]) file = lastFile;
	else if (writable["todo.org"]) file = "todo.org";
	else if (files.length > 0) file = files[0].file;
	let scheduled = "";
	if (view?.lens === "agenda" && agenda) {
		const on = (view.rail || []).filter((c) => c.on)[0];
		if (on && on.kind === "day" && !on.today) {
			const date = (agenda.days ?? [])[Number(on.id.slice(4))]?.date ?? "";
			if (date) scheduled = date;
		}
	}
	return {
		file,
		state: "TODO",
		title: String(view?.query ?? "").trim(),
		scheduled,
		deadline: "",
		agent: "",
		host: "",
	};
}

export function deskView(agenda, opts) {
	const o = opts || {};
	const lens = o.lens === "tasks" || o.lens === "projects" ? o.lens : "agenda";
	const query = String(o.query ?? "").trim();
	const empty = { lens, summary: { open: 0, overdue: 0 }, rail: [], sections: [], queued: 0, query, searching: query !== "", waiting: false, more: false, project: null, canCreate: o.canCreate === true };
	if (!agenda) return empty;
	agenda = withPending(agenda, o.pending, o.user);
	const working = {};
	for (const w of o.agents?.workers ?? []) if (w.taskKey && w.status === "working") working[w.taskKey] = harnessOf(w.agent);
	const marked = (r) => (working[r.task] ? Object.assign(r, { harness: working[r.task], working: true }) : r);
	const open = Object.keys(agenda.tasks).filter((k) => LISTS.some((l) => l[0] === agenda.tasks[k].state)).length;
	const summary = { open, overdue: agenda.overdue.length };
	const queued = Object.keys(agenda.tasks).filter((k) => agenda.tasks[k].state === "AUTO").length;
	const out = Object.assign(empty, { summary, queued });

	if (query !== "") {
		const found = o.found && o.found.query === query ? o.found : null;
		const rows = (found?.results ?? []).map((r) => {
			const key = r.key ?? `${r.file}::${r.line}`;
			const inBoard = r.key !== undefined && agenda.tasks[r.key] !== undefined;
			const said = r.match && r.match.toLowerCase().indexOf(r.title.toLowerCase()) < 0 ? `“${r.match}”` : "";
			return marked({ key, task: inBoard ? r.key : "", state: r.state ?? "", showKey: true, title: r.title, lead: "",
				meta: [r.project].concat(said ? [said] : []).filter((x) => x).join(" · "), link: `file:~/org/${r.file}::${r.line}` });
		});
		out.waiting = found === null;
		out.more = found?.more === true;
		out.sections = [{ id: "found", label: found ? `TASKS · ${rows.length}${out.more ? "+" : ""}` : "TASKS", alert: false, more: found ? "every lens, done too" : "looking…", rows: uniqueKeys(rows) }];
	}

	if (lens === "agenda") {
		const week = agenda.days.slice(0, 7);
		const day = Math.max(0, Math.min(week.length - 1, Number(o.day) || 0));
		out.rail = week.map((d, i) => ({
			id: `day:${i}`, kind: "day", on: i === day, today: d.date === agenda.today,
			top: dayHeading(d.date).slice(0, 3), big: String(Number(d.date.slice(8))),
			dots: d.entries.slice(0, 5).map((e) => agenda.tasks[e.task]?.state ?? ""),
		}));
		if (query === "") {
			const sections = [];
			// What waits on the user, first, from today (Jon, 2026-12-19): each review and question, kept by its state, not a
			// date, until it is answered or snoozed; a snoozed one is back on the day its SCHEDULED brings it.
			// The newest few, so the day stays in view (Jon, 2026-12-19: 46 pushed it pages down); "all N ›" opens the rest
			// in place, and "fewer" folds them again.
			const needs = day === 0 ? needsYouRows(agenda, o.agents) : [];
			const folds = needs.length > NEEDS_PREVIEW;
			if (needs.length > 0) sections.push({ id: "needs", label: `NEEDS YOU · ${needs.length}`, alert: true, more: !folds ? "" : o.needsAll ? "fewer" : `all ${needs.length} ›`, pick: folds ? "needs:all" : "", rows: folds && !o.needsAll ? needs.slice(0, NEEDS_PREVIEW) : needs });
			if (agenda.overdue.length > 0) {
				const rows = agenda.overdue.map((e) => row(e, agenda, { overdue: true, lead: e.date ? `−${Math.max(1, -daysBetween(agenda.today, e.date))} d` : "" }));
				sections.push({ id: "overdue", label: `OVERDUE · ${rows.length}`, alert: true, more: "", rows });
			}
			for (let i = day; i < week.length; i++) {
				const d = week[i];
				const word = dayWord(d.date, agenda.today);
				const label = word === "today" ? `TODAY · ${dayHeading(d.date)}` : word === "tomorrow" ? `TOMORROW · ${dayHeading(d.date)}` : dayHeading(d.date);
				const rows = dayRows(d.entries, agenda);
				sections.push({ id: `day|${d.date}`, label, alert: false, more: rows.length ? "" : "nothing scheduled", rows });
			}
			// A repeating task shows on every day with the same timestamp.
			for (const section of sections) for (const r of uniqueKeys(section.rows)) marked(Object.assign(r, { showKey: true, lead: r.lead ?? (r.allDay ? "all day" : r.time) }));
			out.sections = sections;
		}
	} else if (lens === "tasks") {
		const picked = DESK_LISTS.some((l) => l[0] === o.state) || o.state === "ARCHIVED" || o.state === "TRASH" ? o.state : "";
		const now = o.now ?? Date.now();
		const lists = DESK_LISTS.map(([state, title, word]) => {
			const keyword = state === "NONE" ? "" : state;
			let rows = stateRows(agenda, keyword, o.pending, o.user);
			if (state === "AUTO") {
				// Who it waits for and when, as the floor's queue said it.
				rows = rows.map((r) => {
					const t = agenda.tasks[r.task];
					const dep = t?.dependency && t.dependency.kind !== "ready" ? `waits on ${t.dependency.reason ?? "a task"}` : "";
					return Object.assign(r, { meta: [t?.project ?? "", `${agentName(t?.agent ?? "?")} on ${t?.host ?? "?"}`, dep].filter((x) => x !== "").join(" · "), lead: dep ? "" : startOf(t?.scheduled, agenda.today) || "now" });
				});
			} else if (state === "DONE") {
				// The last done first, with how long ago.
				const at = (r) => stampMs(agenda.tasks[r.task]?.closed);
				rows = rows.sort((a, b) => (at(b) || 0) - (at(a) || 0)).map((r) => Object.assign(r, { meta: agenda.tasks[r.task]?.project ?? "", overdue: false, lead: agoWords(at(r), now) }));
			}
			return { state, keyword, title, word, rows };
		});
		out.rail = lists.map((l) => ({ id: `key:${l.state}`, kind: "key", on: l.state === picked, state: l.keyword, top: "", big: String(l.rows.length), word: l.word }));
		if (query === "" && (picked === "ARCHIVED" || picked === "TRASH")) {
			const id = picked === "TRASH" ? "trash" : "archived";
			const tasks = Array.isArray(o.archived) && (o.shelf ?? "archive") === (picked === "TRASH" ? "trash" : "archive") ? o.archived : null;
			const rows = (tasks ?? []).map((t) => ({ key: `${id}|${t.file}|${t.line}`, task: "", state: t.state ?? "", showKey: true, title: t.title,
				meta: t.project ?? "", lead: agoWords(t.archivedAt, now), link: `file:~/org/${t.file}::${t.line}`, restore: { file: t.file, heading: t.heading } }));
			out.sections = [{ id, label: tasks ? `${picked} · ${rows.length}` : picked, alert: false, more: tasks ? "close" : "looking…", pick: `key:${picked}`, rows }];
		} else if (query === "") {
			out.sections = lists.filter((l) => l.rows.length > 0 && (picked === "" || l.state === picked)).map((l) => {
				const all = picked !== "" || l.rows.length <= PREVIEW;
				return { id: `st|${l.state}`, label: `${l.title} · ${l.rows.length}`, alert: false, more: all ? "" : `all ${l.rows.length} ›`, pick: all ? "" : `key:${l.state}`,
					rows: (all ? l.rows : l.rows.slice(0, PREVIEW)).map((r) => marked(Object.assign(r, { showKey: true, lead: r.lead ?? "" }))) };
			});
			// The archived tasks are a pick away, asked for only then.
			if (picked === "" && o.archive === true) out.sections.push({ id: "archived", label: "ARCHIVED", alert: false, more: "show ›", pick: "key:ARCHIVED", rows: [] });
			// Deleted tasks wait 30 days in the trash, a pick away too.
			if (picked === "" && o.trash === true) out.sections.push({ id: "trash", label: "TRASH", alert: false, more: "show ›", pick: "key:TRASH", rows: [] });
		}
	} else {
		const picked = AREAS.some((a) => a[0] === o.area) ? o.area : "";
		const pickProject = typeof o.project === "string" ? o.project.trim() : "";
		const projects = agenda.projects.slice().sort((a, b) => (b.changed ?? 0) - (a.changed ?? 0));
		out.rail = AREAS.map(([area, word]) => ({ id: `area:${area}`, kind: "area", on: area === picked && pickProject === "", top: word, big: String(projects.filter((p) => (p.area ?? "other") === area).length) }))
			.filter((a) => a.id !== "area:other" || a.big !== "0");
		if (query === "" && pickProject !== "") {
			const fileMeta = (agenda.files ?? []).filter((f) => f.file === pickProject)[0]
				|| projects.filter((p) => p.file === pickProject)[0]
				|| { file: pickProject, title: pickProject.slice(pickProject.lastIndexOf("/") + 1).replace(/\.org$/, ""), area: "other" };
			const now = o.now ?? Date.now();
			out.project = {
				file: pickProject,
				title: fileMeta.title || pickProject,
				area: fileMeta.area || "other",
				link: `file:~/org/${pickProject}`,
				protected: fileMeta.protected === true,
			};
			const order = [["LOOK", "NEEDS REVIEW", "look"], ["WORK", "IN PROGRESS", "work"], ["AUTO", "QUEUED", "auto"], ["TODO", "TO DO", "todo"], ["HOLD", "ON HOLD", "hold"], ["NONE", "NOTES", "note"], ["DONE", "DONE THIS WEEK", "done"]];
			const sections = [];
			for (let oi = 0; oi < order.length; oi++) {
				const [state, title] = order[oi];
				const keyword = state === "NONE" ? "" : state;
				const inProject = Object.keys(agenda.tasks).map((k) => agenda.tasks[k])
					.filter((t) => t.file === pickProject && (t.state ?? "") === keyword)
					.sort((a, b) => state === "DONE" ? ((stampMs(b.closed) || 0) - (stampMs(a.closed) || 0)) : (a.line - b.line));
				if (inProject.length === 0) continue;
				const rows = inProject.map((t) => {
					const when = [];
					if (t.deadline) when.push(`due ${startOf(t.deadline, agenda.today)}`);
					if (t.scheduled) when.push(`scheduled ${startOf(t.scheduled, agenda.today)}`);
					let meta = (t.path ?? []).concat(when).join(" · ");
					let lead = "";
					if (state === "AUTO") {
						const dep = t.dependency && t.dependency.kind !== "ready" ? `waits on ${t.dependency.reason ?? "a task"}` : "";
						meta = [`${agentName(t.agent ?? "?")} on ${t.host ?? "?"}`, dep].concat(t.path ?? []).filter((x) => x !== "").join(" · ");
						lead = dep ? "" : startOf(t.scheduled, agenda.today) || "now";
					} else if (state === "DONE") {
						const at = stampMs(t.closed);
						meta = (t.path ?? []).join(" · ");
						lead = agoWords(at, now);
					}
					const overdue = state !== "DONE" && (t.deadline && pickerStart(t.deadline, agenda.today).date < agenda.today) === true;
					return marked({ key: t.key, task: t.key, state: keyword, showKey: true, title: t.title, time: "", meta, lead, overdue, link: taskLink(t) });
				});
				sections.push({ id: `proj|${state}`, label: `${title} · ${rows.length}`, alert: state === "LOOK", more: "", rows });
			}
			out.sections = sections;
		} else if (query === "") {
			const shown = projects.filter((p) => picked === "" || (p.area ?? "other") === picked);
			// Two projects with one title are told apart by where their files are.
			const titled = {};
			for (const p of agenda.projects) titled[p.title] = (titled[p.title] ?? 0) + 1;
			const rows = shown.map((p) => {
				const dir = p.file.indexOf("/") >= 0 ? p.file.slice(0, p.file.lastIndexOf("/")) : p.file;
				const counts = COUNT_ORDER.filter((st) => (p.counts[st] ?? 0) > 0).map((st) => `${p.counts[st]} ${COUNT_WORDS[st]}`);
				return { key: p.file, projectFile: p.file, task: "", state: "", showKey: false, title: p.title, lead: p.changed ? since(p.changed, o.now ?? Date.now()) : "",
					meta: [titled[p.title] > 1 ? p.file : dir].concat(counts).join(" · "), link: `file:~/org/${p.file}` };
			});
			const label = picked === "" ? `BY LAST CHANGE · ${rows.length}` : `${AREAS.filter((a) => a[0] === picked)[0][1]} · BY LAST CHANGE · ${rows.length}`;
			out.sections = [{ id: "projects", label, alert: false, more: "", rows }];
		}
	}
	return out;
}

/**
 * What the desk showed when its words were captured, for June to place the TODO: the lens and its pick, and whether
 * the find turned anything up. "the desk, projects lens: work, nothing found"; "the desk, agenda lens: Sat Dec 12".
 */
export function captureWhere(view, agenda) {
	if (!view) return "the desk";
	const words = { agenda: "agenda lens", tasks: "tasks lens", projects: "projects lens" };
	const on = (view.rail || []).filter((c) => c.on)[0];
	let pick = "";
	if (on && on.kind === "day" && !on.today) {
		const date = (agenda?.days ?? [])[Number(on.id.slice(4))]?.date;
		pick = date ? dayHeading(date).toLowerCase().replace(/(^| )(\w)/g, (m, s, c) => s + c.toUpperCase()) : "";
	} else if (on && on.kind === "key") pick = on.state || "note";
	else if (view.project && view.project.title) pick = view.project.title;
	else if (on && on.kind === "area") pick = on.top.toLowerCase();
	const parts = [`the desk, ${words[view.lens] ?? "agenda lens"}${pick ? `: ${pick}` : ""}`];
	if (view.searching && !view.waiting) {
		const n = (view.sections[0]?.rows ?? []).length;
		parts.push(n === 0 ? "nothing found" : `${n}${view.more ? "+" : ""} found`);
	}
	return parts.join(", ");
}

/** A day's rows, its all-day entries first (they have no time to sort by), each marked as such. */
/**
 * The Desk's needs-you rows: each task in LOOK, and each on HOLD with a question, newest report first, but for those
 * snoozed (AGENTS.snoozed) and those agents are reviewing (AGENTS.reviewing).
 */
export function needsYouRows(agenda, agents) {
	const away = new Set([].concat(agents?.snoozed ?? [], agents?.reviewing ?? []));
	const at = (t) => (t.headline && Number.isFinite(t.headline.at) ? t.headline.at : 0);
	return Object.keys(agenda.tasks).map((k) => agenda.tasks[k])
		.filter((t) => (t.state === "LOOK" || (t.state === "HOLD" && t.asked !== undefined)) && !away.has(t.key))
		.sort((a, b) => at(b) - at(a))
		.map((t) => ({ key: `need|${t.key}`, task: t.key, state: t.state, title: t.title, time: "", meta: [t.project, t.state === "HOLD" ? "asks you" : "for review"].filter((x) => x).join(" · "), link: taskLink(t) }));
}

function dayRows(entries, agenda) {
	const allDay = entries.filter((e) => !e.time).map((e) => row(e, agenda, { allDay: true }));
	return allDay.concat(entries.filter((e) => e.time).map((e) => row(e, agenda, {})));
}

/** The phone's lists stop on a repeated key, so a repeat gets #2, #3. */
function uniqueKeys(rows) {
	const seen = {};
	for (const r of rows) {
		const n = seen[r.key] = (seen[r.key] ?? 0) + 1;
		if (n > 1) r.key = `${r.key}#${n}`;
	}
	return rows;
}

/**
 * Where a task can go from each state, as Jon's states flow (2026-11-21): the moves a state picker offers, here, on the
 * phone's pages and in its widget. AUTO is a handoff (agent, host, start) wherever it appears. A protected file's
 * headings only go between TODO and DONE. The daemon allows these and their reverses, so an undo works (board-edit.ts).
 */
export const FLOW = TASK_STATES.boardFlow;

const RENAMABLE = ["", ...TASK_STATES.resumable, TASK_STATES.queued];

/** The states a heading without one can take, which can also give theirs back ("" is no state). */
export const PLAIN = TASK_STATES.plain;

export function nextStates(state, locked) {
	if (locked) return state === "TODO" ? ["DONE"] : state === "DONE" ? ["TODO"] : [];
	if (!state) return PLAIN.slice();
	const allowed = FLOW[state] ?? [];
	return ["", ...TASK_STATES.open, ...TASK_STATES.closed].filter((s) => s === "" ? PLAIN.includes(state) : allowed.includes(s));
}


/** The tasks in one state, for drilling into a count, newest file order kept. */
export function stateRows(agenda, state, pending, user) {
	if (!agenda) return [];
	agenda = withPending(agenda, pending, user);
	// The projects touched most recently first, each in its file's order, so a project's tasks stay together.
	const changed = {};
	for (const p of agenda.projects ?? []) changed[p.file] = p.changed ?? 0;
	const tasks = Object.keys(agenda.tasks).map((k) => agenda.tasks[k]).filter((t) => (t.state ?? "") === state);
	tasks.sort((a, b) => (changed[b.file] ?? 0) - (changed[a.file] ?? 0) || a.file.localeCompare(b.file) || a.line - b.line);
	return tasks.map((t) => {
		// Its dates, so a task without one shows as such.
		const when = [];
		if (t.deadline) when.push(`due ${startOf(t.deadline, agenda.today)}`);
		if (t.scheduled) when.push(`scheduled ${startOf(t.scheduled, agenda.today)}`);
		const overdue = (t.deadline && pickerStart(t.deadline, agenda.today).date < agenda.today) === true;
		return { key: t.key, task: t.key, state, plain: true, title: t.title, time: "", meta: [t.project].concat(when).join(" · "), overdue, link: taskLink(t) };
	});
}

/** "3 min", "2 h", "4 d" since `at` (epoch ms). */
export function since(at, now) {
	const s = Math.max(0, (now - at) / 1000);
	if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min`;
	if (s < 86400) return `${Math.round(s / 3600)} h`;
	return `${Math.round(s / 86400)} d`;
}

/**
 * An Org timestamp's first day and start time: { date, y, month, day, time } with time "H:MM" or "HH:MM" as written,
 * or "" when it has none; null when STAMP holds no date. The weekday is optional and never holds a digit, so in
 * <2026-12-08 09:00-10:30 +1y> the time is read as the time, not taken for the weekday.
 */
export function stampStart(stamp) {
	const m = /(\d{4})-(\d{2})-(\d{2})(?: [^\s\d>\]]+)?(?: (\d{1,2}:\d{2}))?/.exec(String(stamp ?? ""));
	return m ? { date: `${m[1]}-${m[2]}-${m[3]}`, y: Number(m[1]), month: Number(m[2]), day: Number(m[3]), time: m[4] ?? "" } : null;
}

/** "Sat 04:30", or "today 04:30", for an Org timestamp's start. */
export function startOf(stamp, today) {
	const s = stampStart(stamp);
	if (!s) return "";
	const day = dayWord(s.date, today);
	return s.time ? `${day} ${s.time}` : day;
}

const STAMP_UNITS = { h: "hour", d: "day", w: "week", m: "month", y: "year" };

/**
 * An Org timestamp in words for a page: its day as dayWord names it, its time or time range, its repeat, and its
 * -N or --N cookie, which KIND ("scheduled", "deadline") reads: on a deadline a warning ("warns 3 days ahead"), on a
 * scheduled date a delay before the agenda shows it ("shows 2 days later"), where -- delays only the first of a
 * repeating date. Such as "tomorrow 09:00–10:30 · every week" or "Dec 12 · every 2 days after done · warns 3 days
 * ahead"; "" when STAMP holds no date. Only words: the stored text, and what an edit writes, stay as Org has them.
 */
export function stampLabel(stamp, today, kind) {
	const text = String(stamp ?? "");
	const date = /(\d{4}-\d{2}-\d{2})/.exec(text);
	if (!date) return "";
	const parts = [];
	const time = /\s(\d{1,2}:\d{2})(?:-(\d{1,2}:\d{2}))?(?=[\s>\]]|$)/.exec(text);
	parts.push(dayWord(date[1], today) + (time ? ` ${time[1]}${time[2] ? `–${time[2]}` : ""}` : ""));
	const repeat = /\s(\.\+|\+\+|\+)(\d+)([hdwmy])/.exec(text);
	if (repeat) {
		const n = Number(repeat[2]);
		const every = `every ${n === 1 ? STAMP_UNITS[repeat[3]] : `${n} ${STAMP_UNITS[repeat[3]]}s`}`;
		parts.push(repeat[1] === ".+" ? `${every} after done` : repeat[1] === "++" ? `${every}, missed ones skipped` : every);
	}
	const cookie = /\s(--?)(\d+)([hdwmy])(?=[\s>\]]|$)/.exec(text);
	if (cookie) {
		const span = `${cookie[2]} ${STAMP_UNITS[cookie[3]]}${cookie[2] === "1" ? "" : "s"}`;
		if (kind !== "scheduled") parts.push(`warns ${span} ahead`);
		else parts.push(`shows ${span} later${cookie[1] === "--" && repeat ? ", first time only" : ""}`);
	}
	return parts.join(" · ");
}

/** Whole days from TODAY to DATE, both YYYY-MM-DD. */
function daysBetween(today, date) {
	const at = (d) => { const [y, m, n] = String(d).split("-").map(Number); return Date.UTC(y, m - 1, n); };
	return Math.round((at(date) - at(today)) / 86400000);
}

/** A date by a name it cannot be mistaken in: today, tomorrow or yesterday; a weekday within the coming week;
 * otherwise its month and day, with the year when it is not this one. */
export function dayWord(date, today) {
	if (!today) return calendar(date).weekday;
	const n = daysBetween(today, date);
	if (n === 0) return "today";
	if (n === 1) return "tomorrow";
	if (n === -1) return "yesterday";
	const c = calendar(date);
	if (n > 1 && n < 7) return c.weekday;
	return `${c.month} ${c.day}${date.slice(0, 4) === today.slice(0, 4) ? "" : ` ${date.slice(0, 4)}`}`;
}

/** The Org timestamp for a picker's "YYYY-MM-DD" or "YYYY-MM-DD HH:MM", as org-edit writes it. */
export function stampOf(when) {
	const m = /^(\d{4}-\d{2}-\d{2})(?: (\d{1,2}:\d{2}))?$/.exec(String(when ?? ""));
	if (!m) return undefined;
	return `<${m[1]} ${calendar(m[1]).weekday}${m[2] ? ` ${m[2].padStart(5, "0")}` : ""}>`;
}

/**
 * The stamp an edit of OLD to the picker's WHEN ("YYYY-MM-DD" or "YYYY-MM-DD HH:MM") writes, as org-edit
 * org-edit--kept-stamp keeps it: OLD's repeater, warning and delay cookies, and with a start time OLD's range length;
 * a date alone stays without a time. Undefined when WHEN is no such date, OLD is a range of days, or the range would
 * run past midnight, which org-edit refuses.
 */
export function keptStamp(old, when) {
	const stamp = stampOf(when);
	if (!stamp || !old) return stamp;
	if (/>--</.test(old)) return undefined;
	const parts = (s) => {
		const m = /\s(\d{1,2}:\d{2})(?:-(\d{1,2}:\d{2}))?(?=[\s>\]]|$)/.exec(s);
		const cookies = [], re = /\s((?:[.+]?\+|--?)\d+[hdwmy](?:\/\d+[hdwmy])?)(?=[\s>\]]|$)/g;
		for (let c = re.exec(s); c !== null; c = re.exec(s)) cookies.push(c[1]);
		return { time: m?.[1], end: m?.[2], cookies };
	};
	const now = parts(stamp), was = parts(String(old));
	let end = "";
	if (now.time && was.time && was.end) {
		const min = (c) => Number(c.split(":")[0]) * 60 + Number(c.split(":")[1]);
		const at = min(now.time) + min(was.end) - min(was.time);
		if (at <= 0 || at >= 24 * 60) return undefined;
		end = `-${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`;
	}
	return stamp.slice(0, -1) + end + was.cookies.map((c) => " " + c).join("") + ">";
}

/** A timestamp's date and time for a picker to start from: { date, time }, or today with no time. */
export function pickerStart(stamp, today) {
	const s = stampStart(stamp);
	return s ? { date: s.date, time: s.time.padStart(s.time ? 5 : 0, "0") } : { date: today, time: "" };
}

/** A month's days for a picker, as weeks of seven from Sunday: { date, day, inMonth, past, today }. */
export function monthDays(year, month, today) {
	const first = new Date(Date.UTC(year, month - 1, 1, 12));
	const start = first.getTime() - first.getUTCDay() * 86400000;
	const two = (n) => String(n).padStart(2, "0");
	const weeks = [];
	for (let w = 0; w < 6; w++) {
		const week = [];
		for (let d = 0; d < 7; d++) {
			const at = new Date(start + (w * 7 + d) * 86400000);
			const date = `${at.getUTCFullYear()}-${two(at.getUTCMonth() + 1)}-${two(at.getUTCDate())}`;
			week.push({ date, day: at.getUTCDate(), inMonth: at.getUTCMonth() === month - 1, past: today ? date < today : false, today: date === today });
		}
		if (w > 3 && !week.some((d) => d.inMonth)) break;
		weeks.push(week);
	}
	return { title: `${MONTHS[month - 1]} ${year}`, weeks };
}

/** Quick picks for a picker: today, tomorrow, next Monday, and a week from today. */
export function quickDays(today) {
	const [y, m, d] = String(today).split("-").map(Number);
	const two = (n) => String(n).padStart(2, "0");
	const day = (n) => { const at = new Date(Date.UTC(y, m - 1, d + n, 12)); return `${at.getUTCFullYear()}-${two(at.getUTCMonth() + 1)}-${two(at.getUTCDate())}`; };
	const toMonday = ((8 - new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay()) % 7) || 7;
	const picks = [{ label: "today", date: day(0) }, { label: "tomorrow", date: day(1) }];
	if (toMonday > 1) picks.push({ label: "Mon", date: day(toMonday) });
	picks.push({ label: "in a week", date: day(7) });
	return picks;
}

/**
 * A task's outbox entry, as shell.qml pendingEdits and the phone's Link.pending keep it:
 * { applied: changes saved but not yet on the board, change: the one on its way, queue: those waiting behind it,
 *   done: saved and nothing waits }. Everything in it is drawn as made.
 */
export function entryChanges(entry) {
	if (!entry) return [];
	return [].concat(entry.applied ?? [], entry.change ? [entry.change] : [], entry.queue ?? []);
}

/** A change queued behind the one on its way: the same kind of change replaces the last queued one, so taps settle
 * on the last; replies all go. */
export function enqueue(queue, change) {
	const q = (queue ?? []).slice();
	const last = q[q.length - 1];
	// What the replaced one expected to find is still what the next will find.
	if (last && last.action === change.action && change.action !== "reply") q[q.length - 1] = change.expect && last.expect ? Object.assign({}, change, { expect: last.expect }) : change;
	else q.push(change);
	return q;
}

/** What to send after CHANGE lands: the queue without state changes to where the task already is. */
export function nextQueued(change, queue) {
	let state = change?.action === "state" ? change.state : null;
	const rest = [];
	for (const c of queue ?? []) {
		if (c.action === "state" && c.state === state && rest.length === 0) continue;
		rest.push(c);
		if (c.action === "state") state = c.state;
	}
	return rest;
}

/** A task with its whole outbox entry applied, marked pending while anything is on its way. */
export function applyEntry(task, entry, user) {
	if (!task || !entry) return task;
	let t = task;
	for (const c of entryChanges(entry)) t = pendingTask(t, c, user, !entry.done);
	return t;
}

/** A task as it will be once the user's pending edit (board-edit.ts TaskEdit) lands, marked pending. */
export function pendingTask(task, change, user, busy) {
	if (!task || !change) return task;
	const t = Object.assign({}, task, { pending: busy !== false });
	switch (change.action) {
		case "state": t.state = change.state; break;
		case "assign":
			t.state = "AUTO";
			t.agent = change.agent;
			if (change.host) t.host = change.host;
			if (change.when) t.scheduled = keptStamp(t.scheduled, change.when) ?? t.scheduled;
			break;
		case "schedule":
		case "deadline": {
			const field = change.action === "schedule" ? "scheduled" : "deadline";
			if (change.when === "none") delete t[field];
			else t[field] = change.stamp ?? keptStamp(t[field], change.when) ?? t[field];
			break;
		}
		case "title": t.title = change.title; break;
		case "reply": {
			// Its files as org-edit lists them, by name: the desktop's own, or the phone's names alone (its files are held aside).
			const names = (change.files ?? []).map((f) => f.name).concat(change.fileNames ?? []);
			const text = [change.text, names.length > 0 ? `Attached: ${names.join(", ")}` : ""].filter((x) => x).join("\n");
			// Landed: the boards already read the heading with it (landedEntry), so it is not drawn a second time.
			if (!change.landed) t.dialog = (task.dialog ?? []).concat([{ who: user || "You", at: "", text, sending: true }]);
			if (change.resume) t.state = "AUTO";
			if (change.close) t.state = "DONE";
			// Either one settles the question, as leaving LOOK does.
			if (change.resume || change.close) delete t.asked;
			break;
		}
	}
	if (t.scheduled !== task.scheduled) delete t.scheduledAt;
	return t;
}

/** The page for the task a board names by KEY, with the user's edit on its way: what TaskDetail and the phone's
 * TaskPage draw. PENDING is { [key]: { change, done, from } }; WORKERS, the agents board's, give it its last reply. */
export function taskPage(tasks, key, pending, user, today, now, workers) {
	const found = findTask(tasks, key);
	const t = found ?? movedTask(tasks, key, pending);
	if (!t) return null;
	const detail = taskDetail(t, user, today, now, landedEntry(t, key, pending ? (pending[t.key] ?? pending[key]) : undefined), workers);
	// The key it had, so the open page keeps its own state (view, place, draft, files) across the move.
	if (!found) return Object.assign(detail, { movedFrom: pending[key].from });
	// Or the boards read the ID a reply on its way gave it before its answer came: the same move, found the other way.
	return found.key !== key && replying(pending?.[key]) ? Object.assign(detail, { movedFrom: key }) : detail;
}

/** ENTRY, the pending edit the page for KEY draws over TASK, with its reply marked landed when the boards read the
 * heading after that reply was saved: under the ID the save gave it, found by the key the page had (its answer still
 * on its way), or under the key the answer moved it to (FROM). Its Dialog then has the reply, which is not drawn again
 * as sending. A task found by its old key alone (board.mjs movedTask) has no ID yet, so the reply still shows. */
export function landedEntry(task, key, entry) {
	if (!entry || entry.change?.action !== "reply" || !task?.id) return entry;
	if (task.key === key && (entry.from ?? "") === "") return entry;
	return Object.assign({}, entry, { change: Object.assign({}, entry.change, { landed: true }) });
}

/** Whether a pending edit, { change, queue }, has a reply on its way, which can give a heading its ID (its files). The
 * dispatcher's claim gives one too, but that opens the page afresh, as before. */
export function replying(entry) {
	return entry?.done !== true && [entry?.change].concat(entry?.queue ?? []).some((c) => c?.action === "reply");
}

/**
 * The task an edit just gave a new KEY (an ID for a heading without one; the daemon's answer names the key it had,
 * kept as the pending edit's `from`), found by that old key until the boards read it again, and named by the new
 * one, so the page stays open and the next edit goes where the daemon will look for it.
 */
export function movedTask(tasks, key, pending) {
	const from = pending?.[key]?.from;
	if (!from || from === key) return null;
	const t = findTask(tasks, from);
	return t ? Object.assign({}, t, { key }) : null;
}

/** A board's tasks with the user's pending edits, { [key]: { change } }, shown as made. */
function withPending(board, pending, user) {
	const keys = pending ? Object.keys(pending).filter((k) => k !== "seen" && entryChanges(pending[k]).length > 0) : [];
	if (!board || keys.length === 0) return board;
	const tasks = Object.assign({}, board.tasks);
	for (const key of keys) {
		const found = findTask(tasks, key);
		if (found) tasks[found.key] = applyEntry(found, pending[key], user);
	}
	return Object.assign({}, board, { tasks });
}

/**
 * Who a task names to run it: its clankers, as AGENTS or a roster AGENT lists them (a harness among them is the unnamed
 * fallback); else the harness its newest session ran, else its AGENT. The session link names only the harness, so it
 * never stands in for a clanker the task names.
 */
export function assignedAgents(task) {
	const named = String(task?.agent ?? "").split(/\s+/).filter(Boolean);
	if (named.some((n) => harnessOf(n) === "other")) return named;
	const agent = taskAgent(task);
	return agent ? [agent] : [];
}

/** An Org timestamp's start as local epoch ms, or NaN. */
function stampMs(stamp) {
	const s = stampStart(stamp);
	const [h, min] = (s?.time || "0:0").split(":").map(Number);
	return s ? new Date(s.y, s.month - 1, s.day, h, min).getTime() : NaN;
}

/** How long ago a question was put, in words: "12 min ago", "3 h ago", "5 days ago". */
export function agoWords(at, now) {
	if (!Number.isFinite(at)) return "";
	const s = since(at, now);
	return (/ d$/.test(s) ? s.replace(/ d$/, s === "1 d" ? " day" : " days") : s) + " ago";
}

/**
 * The last reply on TASK: what its live sessions (WORKERS, the agents board's, each with the `said` the daemon read
 * from its session file) said when their latest turn ended, the newest of them, with who said it and how long ago.
 * A session is the task's when the boards joined it to the task or the task's :SESSIONS: links it. Null when none has
 * said anything yet, or when the daemon is older than replies.
 */
export function lastReply(workers, task, now) {
	if (!task || !Array.isArray(workers)) return null;
	const linked = new Set((task.sessions ?? []).map((l) => /:((?:[0-9a-f-]{36}|ses_[0-9A-Za-z]{20,40}))/.exec(l)?.[1]).filter(Boolean));
	let best = null;
	for (const w of workers) {
		if (!w?.said?.text || !(w.taskKey === task.key || (w.session && linked.has(w.session)))) continue;
		if (best === null || (w.said.at ?? 0) > (best.said.at ?? 0)) best = w;
	}
	if (best === null) return null;
	const at = best.said.at;
	return {
		text: best.said.text, at: at ?? 0, ago: Number.isFinite(at) ? agoWords(at, now ?? Date.now()) : "",
		who: best.rosterAgent || best.agent, harness: harnessOf(best.agent), host: best.host, terminal: best.terminal,
		working: best.status === "working", link: best.herdrLink ?? "",
	};
}

// Harnesses whose session files the daemon reads into a thread (src/thread.ts).
const THREADED = ["claude", "codex", "pi", "agy", "opencode"];

/**
 * A task's agent sessions for its sessions view (Jon, 2026-12-13): the live ones the boards join to it or its :SESSIONS:
 * link, newest change first, then the ones its links name that are no longer running, newest link first. Each says
 * where the daemon reads its thread (host with terminal, or agent and session), whether it can be answered (live), and
 * a stamp that moves whenever the session did, for the page to read the thread again.
 */
export function taskThreads(workers, task) {
	if (!task) return [];
	const links = (task.sessions ?? []).map((l) => /^herdr:([^/\s]+)\/([a-z0-9-]+):((?:[0-9a-f-]{36}|ses_[0-9A-Za-z]{20,40}))(?:@([A-Za-z0-9_-]+))?/.exec(l)).filter(Boolean);
	const linked = new Set(links.map((m) => m[3]));
	const out = [];
	const seen = new Set();
	const live = (Array.isArray(workers) ? workers : []).filter((w) => w && (w.taskKey === task.key || (w.session && linked.has(w.session))));
	live.sort((a, b) => (b.changedAt ?? 0) - (a.changedAt ?? 0));
	for (const w of live) {
		if (w.session) seen.add(w.session);
		out.push({
			key: `${w.host}/${w.terminal}`, host: w.host, terminal: w.terminal, agent: w.agent, session: w.session ?? "",
			followUp: task.state === "DONE" ? task.key : "",
			who: w.rosterAgent || w.agent, label: `${w.rosterAgent || w.agent}@${w.host} · ${w.terminal}`, live: true,
			status: w.status, working: w.status === "working", readable: THREADED.indexOf(w.agent) >= 0, link: w.herdrLink ?? "",
			line: w.line ?? "", tail: Array.isArray(w.tail) ? w.tail : [],
			stamp: `${w.status}:${w.changedAt ?? ""}:${w.line ?? ""}:${w.said?.at ?? ""}:${w.session ?? ""}`,
			saidAt: w.said?.at ?? 0,
			// What the user will likely say next, while it rests (src/suggest.ts).
			suggestion: w.status !== "working" && typeof w.suggestion === "string" ? w.suggestion : "",
			// Several answers, when it asked something.
			suggestions: w.status !== "working" && Array.isArray(w.suggestions) ? w.suggestions : [],
		});
	}
	for (let i = links.length - 1; i >= 0; i--) {
		const [target, host, agent, session] = links[i];
		if (seen.has(session)) continue;
		seen.add(session);
		out.push({
			key: `${host}/${agent}:${session}`, host, terminal: "", agent, session, who: agent, label: `${agent}@${host} · ended`,
			live: false, status: "", working: false, readable: THREADED.indexOf(agent) >= 0, link: target, line: "", tail: [], stamp: "", saidAt: 0, suggestion: "", suggestions: [],
		});
	}
	return out;
}

/** The heading's session LINKS ({ target }) that none of THREADS (taskThreads) stands for. */
export function strayLinks(links, threads) {
	const known = (threads ?? []).map((t) => t.session).filter(Boolean);
	return (links ?? []).filter((l) => !known.some((s) => String(l.target).indexOf(s) >= 0));
}

/** A preview's ITEM, and what it steps through, with the terminal's small copy KEY given its whole picture's URL and NAME. */
export function sharpened(item, key, url, name) {
	const better = (e) => (e?.terminalKey === key ? Object.assign({}, e, { originalUrl: url, name }) : e);
	return item?.set ? Object.assign({}, better(item), { set: Array.from(item.set, better) }) : better(item);
}

/** What a folded thread keeps in view at each end, the fewest rows worth folding, and the first step in opening them. */
const FOLD = { head: 3, tail: 4, least: 5, step: 10 };

/**
 * A long thread's middle, folded as GitHub folds a long discussion (Jon, 2026-12-31): the first rows and the last ones
 * stay, the last ones from the user's last words on, and ROWS (threadRows) FROM to TO, exclusive, HIDDEN of them, fold.
 * It opens from the top down a step at a time, OPENED rows of it so far: the next STEP is ten rows, then as many again
 * as are open. The rows AT to TO are still folded, LEFT of them, and LABEL offers the next step. HOLD, from the first
 * fold of a thread, keeps its end there as rows arrive, so nothing folds under the reader. WORDS counts the first
 * prompt's words, for its clamp's link.
 */
export function threadFold(rows, opened, hold) {
	const list = Array.isArray(rows) ? rows : [];
	const n = list.length;
	const words = n > 0 && list[0]?.kind === "you" ? String(list[0].text ?? "").split(/\s+/).filter(Boolean).length : 0;
	const from = FOLD.head;
	let to = Math.max(0, n - FOLD.tail);
	if (hold === "none") to = 0;
	else if (hold) to = Math.max(0, list.findIndex((r) => Number(r.key) >= Number(hold)));
	else for (let i = n - 1; i > 0; i--) if (list[i]?.kind === "you") { to = Math.min(to, i); break; }
	const hidden = to - from;
	if (hidden < FOLD.least) return { from: 0, to: 0, hidden: 0, words, at: 0, left: 0, step: 0, label: "", hold: "none" };
	const at = from + Math.min(hidden, Math.max(0, opened ?? 0));
	const left = to - at;
	const next = Math.max(FOLD.step, at - from);
	const step = left - next < FOLD.least ? left : next;
	return { from, to, hidden, words, at, left, step, label: left > 0 ? (step < left ? `⋯ show ${step} of ${left}` : `⋯ show all ${left}`) : "", hold: String(list[to].key) };
}

const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (c) => HTML_ESCAPES[c]);
// Links a thread may open: the web, files, and June's own herdr:, id:, and notmuch: links; anything else shows its words only.
const OPENABLE = /^(https?:|file:|herdr:|id:|notmuch:|notmuch-search:|mailto:)/;

/**
 * Whether a thread message reads as Org rather than Markdown (Jon, 2026-12-13: dispatch prompts and much of what June
 * and the agents write is Org, most agent replies Markdown, and the session file does not say which). Each telling
 * sign scores for its side: Org's starred headings, #+ lines, =verbatim=, [[links]] and |---+---| rules; Markdown's
 * # headings, ``` fences, **bold**, `code`, [words](url), > quotes and |---|---| rules. A tie reads as Markdown.
 */
export function looksOrg(text) {
	const lines = String(text ?? "").split("\n");
	let org = 0;
	let md = 0;
	const starred = (l) => /^\*\s+\S/.test(l ?? "");
	lines.forEach((line, i) => {
		// One star opens a heading in Org and an item in Markdown; a lone one, not among others, is a heading.
		if (/^\*{2,}\s+\S/.test(line)) org += 2;
		else if (starred(line) && !starred(lines[i - 1]) && !starred(lines[i + 1])) org += 1;
		if (/^\s*#\+(begin|end)_\w/i.test(line)) org += 2;
		else if (/^\s*#\+\w+:/.test(line)) org += 1;
		if (/^\s*\|[-+:|\s]*-[-+:|\s]*$/.test(line)) { if (line.indexOf("+") >= 0) org += 2; else md += 2; }
		if (/^#{1,6}\s+\S/.test(line)) md += 2;
		if (/^\s*(```|~~~)/.test(line)) md += 2;
		if (/^\s{0,3}>\s/.test(line)) md += 1;
	});
	const count = (re) => (String(text ?? "").match(re) ?? []).length;
	org += count(/(^|[\s('"{])[=~][^\s=~](?:[^\n]*?[^\s])?[=~](?=[\s\-.,:;!?'")}[]|$)/gm) + count(/\[\[[^\]\n]+\]/g);
	md += count(/`[^`\n]+`/g) + count(/\*\*[^*\n]+\*\*/g) + count(/\]\([^)\s]+\)/g);
	return org > md;
}

const ORG_PRE = `(^|[\\s('"{])`;
const ORG_POST = `(?=[\\s\\-.,:;!?'")}\\[]|$)`;
const orgSpan = (mark, inner) => new RegExp(`${ORG_PRE}${mark}(${inner})${mark}${ORG_POST}`, "g");
const ORG_EMPHASIS = [
	["b", orgSpan("\\*", "[^\\s*](?:[^*\\n]*[^\\s*])?")],
	["i", orgSpan("/", "[^\\s/](?:[^/\\n]*[^\\s/])?")],
	["u", orgSpan("_", "[^\\s_](?:[^_\\n]*[^\\s_])?")],
	["s", orgSpan("\\+", "[^\\s+](?:[^+\\n]*[^\\s+])?")],
];
const ORG_VERBATIM = new RegExp(`${ORG_PRE}([=~])([^\\s=~](?:[^\\n]*?[^\\s])?)\\2${ORG_POST}`, "g");
const TAGS = { b: ["<b>", "</b>"], i: ["<i>", "</i>"], u: ["<u>", "</u>"], s: ["<s>", "</s>"] };

/**
 * A line's inline markup as escaped rich text: Markdown's **bold**, *italic*, _italic_, `code` and [words](url), and
 * with ORG Org's *bold*, /italic/, _underline_, +strike+, =verbatim=, ~code~ and [[url][words]] too (Org's emphasis
 * needs a space or opening punctuation before it, so /home/a/ stays a path). Links and code wait as numbered marks so
 * no emphasis pass reshapes them; a link the page may not open shows its words only.
 */
function inlineHtml(line, org) {
	const held = [];
	const hold = (html) => `\u0000${held.push(html) - 1}\u0000`;
	const code = (body) => hold(`<code style="font-family:monospace">${escapeHtml(body)}</code>`);
	const link = (url, label) => hold(OPENABLE.test(url) ? `<a href="${escapeHtml(url)}">${escapeHtml(label)}</a>` : escapeHtml(label));
	let out = String(line).replace(/[\u0000-\u0002]/g, "");
	if (org) out = out.replace(/\[\[([^\]\n]+)\](?:\[([^\]\n]+)\])?\]/g, (_, url, label) => link(url, label ?? url));
	out = out.replace(/`([^`\n]+)`/g, (_, body) => code(body));
	out = out.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_, label, url) => link(url, label));
	if (org) out = out.replace(ORG_VERBATIM, (_, pre, mark, body) => pre + code(body));
	out = out.replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__/g, (_, a, b) => `\u0001b${a ?? b}\u0002b`);
	if (org) for (const [f, re] of ORG_EMPHASIS) out = out.replace(re, (_, pre, body) => `${pre}\u0001${f}${body}\u0002${f}`);
	else {
		out = out.replace(/(^|[^\w*])\*([^\s*](?:[^*\n]*[^\s*])?)\*(?![\w*])/g, (_, pre, body) => `${pre}\u0001i${body}\u0002i`);
		out = out.replace(/(^|[^\w_])_([^\s_](?:[^_\n]*[^\s_])?)_(?![\w_])/g, (_, pre, body) => `${pre}\u0001i${body}\u0002i`);
	}
	return escapeHtml(out)
		.replace(/\u0001([bius])/g, (_, f) => TAGS[f][0])
		.replace(/\u0002([bius])/g, (_, f) => TAGS[f][1])
		.replace(/\u0000(\d+)\u0000/g, (_, n) => held[Number(n)]);
}

/** A table's rows (its | lines) as { head, rows } of cell strings; rules (|---|, |---+---|) only split the head off. */
function tableOf(lines) {
	const rule = (l) => /^\s*\|[-+:|\s]*-[-+:|\s]*$/.test(l);
	const cells = (l) => {
		const body = l.trim().replace(/\\\|/g, "\u0003").replace(/^\|/, "").replace(/\|$/, "");
		return body.split("|").map((c) => c.replace(/\u0003/g, "|").trim());
	};
	let i = 0;
	while (i < lines.length && rule(lines[i])) i++;
	const groups = [[]];
	for (; i < lines.length; i++) {
		if (rule(lines[i])) { if (groups[groups.length - 1].length > 0) groups.push([]); }
		else groups[groups.length - 1].push(cells(lines[i]));
	}
	if (groups[groups.length - 1].length === 0) groups.pop();
	const head = groups.length > 1 ? groups[0] : [];
	const rows = groups.slice(head.length > 0 ? 1 : 0).reduce((all, g) => all.concat(g), []);
	const width = head.concat(rows).reduce((n, r) => Math.max(n, r.length), 1);
	const pad = (r) => r.concat(Array(width - r.length).fill(""));
	return { head: head.map(pad), rows: rows.map(pad) };
}

/**
 * A thread message as blocks, read as Org (ORG) or Markdown: { kind: "heading", level, text }, "para" (hard-wrapped lines
 * joined, as both formats mean them), "quote" (its own lines kept: agents quote drafts to paste, lists and all), "list" with items { depth, ordered, check, text } (a wrapped
 * item's continuation lines joined into it), "code" with its lang (``` or #+begin_src and other #+begin blocks), "table" (as
 * tableOf) and "rule". Org's other #+ lines, comments and drawers are left out. Texts keep their inline markup.
 */
export function threadBlocks(text, org) {
	const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
	const blocks = [];
	let para = null;
	let list = null;
	let indents = [];
	const indentOf = (l) => /^\s*/.exec(l)[0].replace(/\t/g, "  ").length;
	const itemOf = (l) => {
		const m = /^(\s*)([-+*]|\d+[.)])\s+(.*)$/.exec(l);
		// In Org a star at the margin opens a heading, not an item.
		return m && !(org && m[2] === "*" && m[1] === "") ? m : null;
	};
	const endPara = () => { if (para) { blocks.push({ kind: para.kind, text: para.lines.join(para.kind === "quote" ? "\n" : " ") }); para = null; } };
	const endList = () => { if (list) { blocks.push(list); list = null; indents = []; } };
	const end = () => { endPara(); endList(); };
	let blank = true;
	for (let i = 0; i < lines.length; i++) {
		const raw = lines[i];
		const wasBlank = blank;
		blank = raw.trim() === "";
		const begin = org ? /^\s*#\+begin_(\w+)/i.exec(raw) : null;
		const fence = /^\s*(```|~~~)/.exec(raw);
		if (begin || fence) {
			end();
			const close = begin ? new RegExp(`^\\s*#\\+end_${begin[1]}\\b`, "i") : new RegExp(`^\\s*${fence[1]}`);
			const body = [];
			while (++i < lines.length && !close.test(lines[i])) body.push(lines[i]);
			if (begin && /^quote$/i.test(begin[1])) blocks.push({ kind: "quote", text: body.map((l) => l.trim()).join("\n").trim() });
			else {
				const cut = body.filter((l) => l.trim() !== "").reduce((n, l) => Math.min(n, indentOf(l)), Infinity);
				blocks.push({ kind: "code", lang: (begin ? /^src$/i.test(begin[1]) ? /^\s*#\+begin_src\s+(\S+)/i.exec(raw) : null : /^\s*(?:`{3,}|~{3,})\s*([\w+#.-]+)/.exec(raw))?.[1] ?? "", text: body.map((l) => (Number.isFinite(cut) ? l.slice(Math.min(cut, indentOf(l))) : l)).join("\n") });
			}
			blank = true;
			continue;
		}
		if (blank) {
			endPara();
			if (list) {
				let j = i + 1;
				while (j < lines.length && lines[j].trim() === "") j++;
				const next = lines[j] ?? "";
				if (!(itemOf(next) || (next.trim() !== "" && indentOf(next) > indents[0]))) endList();
			}
			continue;
		}
		if (org && /^\s*:[\w-]+:\s*$/.test(raw) && !/^\s*:END:\s*$/i.test(raw)) {
			let j = i + 1;
			while (j < lines.length && !/^\s*:END:\s*$/i.test(lines[j])) j++;
			if (j < lines.length) { end(); i = j; blank = true; continue; }
		}
		if (org && (/^\s*#\+\w+(:|\s|$)/.test(raw) || /^\s*#(\s|$)/.test(raw))) { endPara(); continue; }
		if (/^\s*\|/.test(raw)) {
			end();
			const rows = [raw];
			while (i + 1 < lines.length && /^\s*\|/.test(lines[i + 1])) rows.push(lines[++i]);
			blocks.push(Object.assign({ kind: "table" }, tableOf(rows)));
			continue;
		}
		const heading = org ? /^(\*+)\s+(.*?)(\s+:[\w@#%:]+:)?\s*$/.exec(raw) : /^(#{1,6})\s+(.*?)(\s+#+)?\s*$/.exec(raw);
		if (heading) { end(); blocks.push({ kind: "heading", level: heading[1].length, text: heading[2] }); continue; }
		if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(raw) && !itemOf(raw)) { end(); blocks.push({ kind: "rule" }); continue; }
		const item = itemOf(raw);
		if (item) {
			endPara();
			const indent = indentOf(raw);
			if (!list) list = { kind: "list", items: [] };
			while (indents.length > 0 && indent < indents[indents.length - 1]) indents.pop();
			if (indents.length === 0 || indent > indents[indents.length - 1]) indents.push(indent);
			const check = /^\[([ xX-])\]\s+(.*)$/.exec(item[3]);
			list.items.push({ depth: indents.length, ordered: /\d/.test(item[2]), mark: item[2], check: check ? (check[1] === " " ? "todo" : check[1] === "-" ? "part" : "done") : "", text: check ? check[2] : item[3], indent });
			continue;
		}
		if (list) {
			const last = list.items[list.items.length - 1];
			// A line indented past its item's bullet continues it; Markdown also lets an unindented line run on.
			if (indentOf(raw) > last.indent || (!org && !wasBlank && !/^\s{0,3}>/.test(raw))) { last.text += " " + raw.trim(); continue; }
			endList();
		}
		const quote = org ? null : /^\s{0,3}>\s?(.*)$/.exec(raw);
		const kind = quote ? "quote" : "para";
		if (para && para.kind !== kind) endPara();
		if (!para) para = { kind, lines: [] };
		para.lines.push((quote ? quote[1] : raw).trim());
	}
	end();
	return blocks;
}

/**
 * A thread message as Qt rich text for a selectable bubble (SelectableWords.qml), since Qt's own Markdown in a TextEdit
 * drops the space between paragraphs and knows no Org: read as Org or Markdown (looksOrg), as threadBlocks splits it,
 * with headings in bold, lists nested, tables as bordered tables whose cells wrap, code blocks monospaced, and the
 * inline markup of inlineHtml, a table's lines in EDGE and links in LINK (#rrggbb colours) when given: Qt draws a
 * link in its own dark blue otherwise, unreadable on a dark bubble. Everything else is escaped, so
 * nothing an agent writes can inject markup.
 */
export function threadHtml(text, edge, link) {
	const org = looksOrg(text);
	const hex = (c) => /^#[0-9a-f]{6}$/i.test(String(c ?? ""));
	const inline = (line) => hex(link) ? inlineHtml(line, org).replace(/<a href=/g, `<a style="color:${link}" href=`) : inlineHtml(line, org);
	const P = '<p style="margin-top:0px; margin-bottom:8px">';
	const BOX = { todo: "☐ ", part: "◩ ", done: "☑ " };
	const out = threadBlocks(text, org).map((b) => {
		if (b.kind === "heading") return `<p style="margin-top:4px; margin-bottom:6px"><b>${inline(b.text)}</b></p>`;
		if (b.kind === "para") return P + inline(b.text) + "</p>";
		if (b.kind === "quote") return `<blockquote style="margin-top:0px; margin-bottom:8px; margin-left:12px"><i>${b.text.split("\n").map(inline).join("<br/>")}</i></blockquote>`;
		if (b.kind === "code") return `<pre style="margin-top:0px; margin-bottom:8px">${escapeHtml(b.text)}</pre>`;
		if (b.kind === "rule") return '<hr style="margin-top:0px; margin-bottom:8px"/>';
		if (b.kind === "table") {
			const row = (cells, tag) => `<tr>${cells.map((c) => `<${tag} align="left" valign="top">${inline(c)}</${tag}>`).join("")}</tr>`;
			const colour = hex(edge) ? `; border-color:${edge}` : "";
			return `<table border="1" cellspacing="0" cellpadding="4" style="margin-top:0px; margin-bottom:8px; border-collapse:collapse; border-style:solid${colour}">`
				+ b.head.map((r) => row(r, "th")).join("") + b.rows.map((r) => row(r, "td")).join("") + "</table>";
		}
		const html = [];
		const open = [];
		for (const it of b.items) {
			const kind = it.ordered ? "ol" : "ul";
			while (open.length > it.depth || (open.length === it.depth && open[it.depth - 1] !== kind)) html.push(`</${open.pop()}>`);
			while (open.length < it.depth) { open.push(kind); html.push(`<${kind} style="margin-top:0px; margin-bottom:8px">`); }
			html.push(`<li style="margin-bottom:3px">${it.check ? BOX[it.check] : ""}${inline(it.text)}</li>`);
		}
		while (open.length > 0) html.push(`</${open.pop()}>`);
		return html.join("");
	});
	// The last block keeps no space under it, so a bubble's padding is even.
	if (out.length > 0) out[out.length - 1] = out[out.length - 1].replace(/^(<\w+ style="[^"]*)margin-bottom:\d+px/, "$1margin-bottom:0px");
	return out.join("");
}

/**
 * A thread (the daemon's thread reply: items oldest first) as rows to draw, a turn at a time (Jon, 2026-12-13: the
 * reply is what he reads, and the work under it should not bury it): the user's words ("you"), then the agent's
 * narration and tool calls folded into one "work" row, then the words that ended the turn ("said", a card). A turn
 * the user's next words closed without marked final words ends on its last words; the newest turn, still going,
 * ends on its work row, marked live, with its latest note. The newest SHOW rows; HIDDEN counts those left above, for
 * a "show earlier" control; EARLIER says the session has turns before what was read. With LINED the turn still going
 * is left out: the live line (liveLine) stands for it.
 */
/** A picture the user sent Claude by its number there ("Image #2", as the terminal named it), else its file's name. */
const pictureName = (path) => {
	const name = path.slice(path.lastIndexOf("/") + 1);
	const n = /^(\d+)\.\w+$/.exec(name);
	return n ? `Image #${n[1]}` : name;
};

export function threadRows(thread, now, show, lined) {
	const items = Array.isArray(thread?.items) ? thread.items : [];
	const ago = (at) => (Number.isFinite(at) ? agoWords(at, now ?? Date.now()) : "");
	const out = [];
	let work = [];
	let workKey = "";
	const flush = (live) => {
		if (work.length === 0) return;
		const notes = work.filter((w) => w.kind === "said");
		const tools = work.filter((w) => w.kind === "tools");
		const count = tools.reduce((n, t) => n + (t.count ?? 1), 0);
		const names = [];
		for (const t of tools) for (const n of t.names ?? []) if (names.indexOf(n) < 0) names.push(n);
		const parts = [];
		if (notes.length > 0) parts.push(notes.length === 1 ? "1 note" : `${notes.length} notes`);
		if (count > 0) parts.push(`${count === 1 ? "1 tool call" : `${count} tool calls`} · ${names.slice(0, 4).join(", ")}${names.length > 4 ? ", …" : ""}`);
		const steps = work.map((w) => (w.kind === "tools"
			? { kind: "tools", text: w.count === 1 ? `ran ${w.names?.[0] ?? "a tool"}` : `${w.count} tool calls · ${(w.names ?? []).join(", ")}` }
			: { kind: "note", text: String(w.text ?? "") }));
		out.push({ key: workKey, kind: "work", text: parts.join(" · "), steps, last: notes.length > 0 ? String(notes[notes.length - 1].text ?? "") : "", live: live === true, final: false, ago: ago(work[0].at) });
		work = [];
	};
	items.forEach((item, i) => {
		if (item.kind === "you") {
			// Closed without marked final words: its last words are the turn's answer.
			const lastSaid = work.map((w) => w.kind).lastIndexOf("said");
			if (lastSaid >= 0) {
				const answer = work[lastSaid];
				const answerKey = work[lastSaid].key;
				work = work.slice(0, lastSaid).concat(work.slice(lastSaid + 1));
				flush(false);
				out.push({ key: answerKey, kind: "said", text: String(answer.text ?? ""), final: true, ago: ago(answer.at), media: mediaRefs(answer.text), segments: mediaSegments(answer.text) });
			} else flush(false);
			// The pictures the user sent are under their words, as an agent's are (the daemon's thread: Claude's kept copies).
			const sent = (Array.isArray(item.pictures) ? item.pictures : []).map(String).filter((p) => mediaKind(p) === "picture").map((p) => ({ path: p, kind: "picture", name: pictureName(p) }));
			out.push({ key: String(i), kind: "you", text: String(item.text ?? ""), final: false, ago: ago(item.at), media: sent.concat(mediaRefs(item.text).filter((m) => !sent.some((s) => s.path === m.path))).slice(0, 8) });
		} else if (item.kind === "said" && item.final === true) {
			flush(false);
			out.push({ key: String(i), kind: "said", text: String(item.text ?? ""), final: true, ago: ago(item.at), media: mediaRefs(item.text), segments: mediaSegments(item.text) });
		} else {
			if (work.length === 0) workKey = String(i);
			work.push(Object.assign({}, item, { key: String(i) }));
		}
	});
	if (!lined) flush(true);
	const limit = Math.max(1, show ?? 40);
	const from = Math.max(0, out.length - limit);
	return { rows: out.slice(from), hidden: from, earlier: thread?.earlier === true, empty: out.length === 0 ? emptyThread(thread) : "" };
}

/**
 * The pictures of a session's THREAD (the daemon's reply), newest first and each once: those the user sent, as Claude
 * keeps them whole, those the agent read, and those its words name. A terminal shows a small copy of each; terminalOriginals finds
 * which is which.
 */
export function threadPictures(thread, dir) {
	const out = [];
	const seen = {};
	const items = Array.isArray(thread?.items) ? thread.items : [];
	for (let i = items.length - 1; i >= 0; i--) {
		const it = items[i];
		const sent = (Array.isArray(it.pictures) ? it.pictures : []).map((p) => ({ path: String(p), kind: mediaKind(String(p)), name: pictureName(String(p)) }));
		for (const r of sent.reverse().concat(mediaRefs(it.text, dir))) {
			if (r.kind !== "picture" || seen[r.path]) continue;
			seen[r.path] = true;
			out.push(r);
		}
	}
	return out;
}

/**
 * Why a thread has no rows, in words: a session June cannot find or read is never called a quiet one (Jon, 2026-12-15:
 * "Nothing said" over a terminal full of words).
 */
function emptyThread(thread) {
	if (thread?.missing === "file") return `June found no saved session${thread.host ? ` on ${thread.host}` : ""}. Its terminal may still show it.`;
	if (thread?.missing === "words") return "June found this session but could read nothing in it. Its terminal may still show it.";
	return thread?.earlier === true ? "What was said is further back, in the session's terminal." : "Nothing said in this session yet.";
}

/** How long words just sent wait for the session to be seen taking them up, ms. */
const TAKEN_UP_MS = 120_000;

/**
 * The live line under a session's thread, where its answer will come (Jon, 2026-12-14): { who, head, text, since,
 * steps, count, blocked }, WHO HEAD for what it is at and TEXT its newest step, or null when the session is not working on anything. S is the session (taskThreads), ACTIVITY the
 * daemon's newest activity reply for it (src/thread.ts parseActivity), and SENTAT when the user's words last went to it
 * from here, 0 for none: until the session takes them up, the line says it has them.
 */
export function liveLine(s, activity, sentAt, now) {
	if (!s || !s.live || !s.readable) return null;
	const a = activity && activity.error === undefined ? activity : null;
	const status = a?.status ?? s.status;
	const line = (head, text, since, o) => Object.assign({ who: s.who, head, text, since, steps: [], count: "", blocked: false }, o);
	// The host's clock may be a little off this one's.
	const taken = a !== null && (a.at ?? a.moved ?? 0) >= sentAt - 3000;
	const fresh = sentAt > 0 && !taken && now - sentAt < TAKEN_UP_MS;
	const steps = a === null ? [] : a.steps ?? [];
	const n = a?.count ?? 0;
	const going = { steps, count: n === 0 ? "" : `${n}${a.partial ? "+" : ""} ${n === 1 && !a.partial ? "step" : "steps"} so far` };
	if (status === "blocked") return line("needs an answer in its terminal", steps.length > 0 ? steps[steps.length - 1].text : "", 0, Object.assign({ blocked: true }, going));
	if (status === "working" && a !== null && !a.ended) return line("is working", steps.length > 0 ? steps[steps.length - 1].text : "thinking", a.at ?? 0, going);
	if (fresh) return line("has your message", "", sentAt);
	if (status === "working" && a === null) return line("is working", "", 0);
	return null;
}

/** Whether to keep asking for a session's activity: while it works or waits on a prompt, and after words go to it. */
export function watchesActivity(s, activity, sentAt, now) {
	if (!s || !s.live || !s.readable) return false;
	return liveLine(s, activity, sentAt, now) !== null || s.working || s.status === "blocked" || (activity?.status ?? "") === "working";
}

/** The live line with its clock, and whether to keep WATCHing: the phone asks for all three at once, each second. */
export function liveShow(s, activity, sentAt, now) {
	const line = liveLine(s, activity, sentAt, now);
	return { line, clock: line === null ? "" : liveClock(line.since, now), watch: watchesActivity(s, activity, sentAt, now) };
}

/** How long since AT, as the live line counts: "0:42", "12:05", "1:02:05"; "" without one. */
export function liveClock(at, now) {
	if (!at) return "";
	const sec = Math.max(0, Math.floor((now - at) / 1000));
	const two = (n) => String(n).padStart(2, "0");
	const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60;
	return (h > 0 ? `${h}:${two(m)}` : `${m}`) + `:${two(sec % 60)}`;
}

/** The agent a task's newest Herdr link names, pi or claude, else its AGENT. */
function taskAgent(task) {
	const last = task?.sessions?.length ? task.sessions[task.sessions.length - 1] : "";
	const m = /^herdr:[^/]+\/([a-z]+):/.exec(last);
	return m ? m[1] : (task?.agent ?? "");
}

/** The first line of a task's last Dialog entry not written by the user, else its headline. */
function lastWord(task, user) {
	const dialog = task?.dialog ?? [];
	for (let i = dialog.length - 1; i >= 0; i--) {
		if (dialog[i].who !== user) return String(dialog[i].text).split("\n")[0];
	}
	return task?.headline?.text ?? "";
}

/** Short duration label for run history ("45s", "4m", "1h 20m"). */
export function formatDuration(ms) {
	if (typeof ms !== "number" || ms < 0) return "";
	const sec = Math.round(ms / 1000);
	if (sec < 60) return `${sec}s`;
	const min = Math.floor(sec / 60);
	if (min < 60) return `${min}m`;
	const h = Math.floor(min / 60);
	const m = min % 60;
	return m ? `${h}h ${m}m` : `${h}h`;
}

/** How long until a quota resets: minutes under an hour, hours under two days, else days. */
export function resetIn(hours) {
	if (typeof hours !== "number" || hours < 0) return "";
	if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
	return hours < 48 ? `${Math.round(hours)}h` : `${Math.round(hours / 24)}d`;
}

/**
 * Why a clanker's quota has no level, in a few words for its card: a quota that could not be read is not an empty
 * one. REASON is the roster's (src/clankers.ts), which may name each account it tried.
 */
export function quotaWhy(reason) {
	const r = String(reason ?? "");
	if (r === "") return "quota unread";
	if (/rate limited/.test(r)) return "quota unread (rate limited)";
	const remote = /^quota is read on (\S+)/.exec(r);
	if (remote) return `quota read on ${remote[1]}`;
	if (/^no \S+ login here/.test(r)) return r;
	if (/expired/.test(r)) return "quota unread (login expired)";
	return "quota unread";
}

/** A short, steady hash of TEXT, for ticket and service numbers that do not move when the list does. */
function hash(text) {
	let h = 0x811c9dc5;
	const s = String(text ?? "");
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return h;
}

/** A clanker's ID: its host and three digits from its slug, "KIT-042". */
export function serviceNo(host, slug) {
	const unit = String(host ?? "").trim().toUpperCase() || "NONE";
	return `${unit}-${String(hash(slug) % 1000).padStart(3, "0")}`;
}

/** A clanker's loadout: its model, less a leading harness name the class already shows, and its effort. */
export function loadout(harness, model, effort) {
	const h = String(harness ?? "").toLowerCase();
	let m = String(model ?? "");
	if (h && m.toLowerCase().indexOf(h + "-") === 0) m = m.slice(h.length + 1);
	return [m, effort ?? ""].filter((s) => s !== "").join(" · ");
}

/** A task's ticket number: the first four digits of its ID, or four from a hash of its key. */
export function ticketNo(key) {
	const m = /^id:([0-9a-f]{4})/i.exec(String(key ?? ""));
	if (m) return m[1].toUpperCase();
	return (hash(key) & 0xffff).toString(16).toUpperCase().padStart(4, "0");
}

/**
 * A Dialog entry's text as blocks to draw: paragraphs, and list items where it numbers its points ("1. … 2. …"),
 * even run together on one line, or starts lines with "- ".
 */
export function dialogBlocks(text) {
	const blocks = [];
	const lines = String(text ?? "").split("\n");
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();
		if (line === "") continue;
		const bullet = /^[-*•]\s+(.*)$/.exec(line);
		if (bullet) { blocks.push({ kind: "item", mark: "•", text: bullet[1] }); continue; }
		// Numbered points, found in order from 1 so "version 2. of" mid-sentence is not taken for one.
		const marks = [];
		let from = 0;
		for (let n = 1; ; n++) {
			const re = new RegExp(`(^|\\s)${n}[.)]\\s`, "g");
			re.lastIndex = from;
			const found = re.exec(line);
			if (!found) break;
			const at = found.index + found[1].length;
			marks.push({ n, at, body: at + found[0].length - found[1].length });
			from = at + 1;
		}
		if (marks.length < 2) { blocks.push({ kind: "para", mark: "", text: line }); continue; }
		const lead = line.slice(0, marks[0].at).trim();
		if (lead) blocks.push({ kind: "para", mark: "", text: lead });
		for (let k = 0; k < marks.length; k++) {
			const end = k + 1 < marks.length ? marks[k + 1].at : line.length;
			blocks.push({ kind: "item", mark: `${marks[k].n}.`, text: line.slice(marks[k].body, end).trim() });
		}
	}
	return blocks;
}

/**
 * The roster cards from the agents board, shaped for both clients: status, drawn battery level and label, harness
 * colours, leaderboard stats and recent runs, and the list of known hosts for the editor.
 */
/** Words of one phrase held together, so a wrapped quota line breaks only between phrases, after their dot. */
const phrase = (s) => String(s).replace(/ /g, "\u00a0");

/**
 * A battery (src/clankers.ts ClankerBattery) as the boards draw it: its level (-1 unread), tone, words with its reset,
 * the whole of why when unread, and a text gauge. A level kept from the last good read, because the newest failed, is
 * greyed with its age. Without a provider reset time it says the reset is unknown, and a quota group shown for want of
 * a known launch model is named first. A known level that cannot be spent now (its 5 hour gate, or 0% weekly) is still
 * shown, with why it waits. Without a weekly window the figures are the 5 hour one's, kept for scoring, so the weekly
 * quota reads as unread. energyText keeps each phrase whole (no-break spaces), for rows that wrap.
 */
export function batteryView(b, now) {
	const read = !!b && typeof b.weekly === "number";
	const weekUnread = read && b.weeklyUnread === true;
	const hasLevel = read && !weekUnread;
	const level = hasLevel ? Math.max(0, Math.min(100, Math.round(b.weekly))) : -1;
	const unknownReset = hasLevel && b.resetUnknown === true;
	const resetWord = hasLevel && !unknownReset ? resetIn(b.hours) : "";
	const resetText = unknownReset ? "reset unknown" : `resets ${resetWord}`;
	const poolName = read && typeof b.pool === "string" && b.pool !== "" ? `${b.pool}:` : "";
	const pool = poolName ? `${poolName} ` : "";
	const stale = hasLevel && b.stale === true;
	const age = stale && typeof b.fetched === "number" ? since(b.fetched * 1000, now ?? Date.now()) : "";
	const cells = hasLevel ? Math.round(level / 10) : 0;
	const waiting = read && typeof b.reason === "string" && b.reason !== "";
	const wait = waiting ? `waiting: ${String(b.wait || b.reason)}` : "";
	const words = weekUnread ? ["weekly unread"] : stale ? [`${level}%`, `read ${age !== "" ? age + " ago" : "earlier"}`] : hasLevel ? [`${level}%`, resetText] : [];
	if (wait) words.push(wait);
	return {
		batteryLevel: level,
		batteryText: weekUnread ? `${pool}weekly unread${wait ? " · " + wait : ""}` : hasLevel ? `${pool}${level}% · ${unknownReset ? resetText : resetWord}${wait ? " · " + wait : ""}` : (b && b.reason ? String(b.reason) : ""),
		batteryAccount: read && b.account ? String(b.account) : "",
		batteryTone: !hasLevel ? "unknown" : stale ? "stale" : level >= 50 ? "high" : level >= 20 ? "mid" : "low",
		energyText: read ? (poolName ? phrase(poolName) + " " : "") + words.map(phrase).join("\u00a0· ") : b ? quotaWhy(b.reason) : "",
		batteryStale: stale,
		batteryWaiting: waiting,
		// The whole of why, for a card's own page, each account named once.
		energyDetail: waiting || !read ? String(b?.reason ?? "").replace(/(\b[a-z]+\d+): \1: /g, "$1: ") : weekUnread ? "the provider reported no weekly window" : "",
		gauge: hasLevel ? `[${"#".repeat(cells)}${"-".repeat(10 - cells)}]` : "",
	};
}

/** HOST's load from the agents board, or undefined. */
function hostLoadOf(agents, host) {
	const h = (agents?.hosts ?? []).find((x) => x.host === host);
	return h && h.ok ? h.load : undefined;
}

/** A host's load in a few words, "cpu 15% · 10.7 of 31.1 GB · gpu 30% · vram 8.3 of 16 GB"; "" when unread. */
export function loadText(load) {
	if (!load) return "";
	const parts = [];
	if (typeof load.cpu === "number") parts.push(`cpu ${load.cpu}%`);
	if (typeof load.mem === "number" && typeof load.memTotal === "number" && load.memTotal > 0) parts.push(`${load.mem} of ${load.memTotal} GB`);
	if (typeof load.gpu === "number") parts.push(`gpu ${load.gpu}%`);
	if (typeof load.vram === "number" && typeof load.vramTotal === "number" && load.vramTotal > 0) parts.push(`vram ${load.vram} of ${load.vramTotal} GB`);
	return parts.join(" · ");
}

export function clankersView(agents, now) {
	const list = agents && Array.isArray(agents.roster) ? agents.roster : [];
	const hostSet = Object.create(null);
	const hosts = [];
	const addHost = (h) => {
		const name = String(h ?? "").trim();
		if (name && !hostSet[name]) {
			hostSet[name] = true;
			hosts.push(name);
		}
	};
	if (agents && agents.dispatch && Array.isArray(agents.dispatch.hosts)) {
		for (let i = 0; i < agents.dispatch.hosts.length; i++) addHost(agents.dispatch.hosts[i]);
	}
	if (agents && Array.isArray(agents.hosts)) {
		for (let i = 0; i < agents.hosts.length; i++) addHost(agents.hosts[i].host);
	}
	let hasStats = false;
	const cards = list.map((entry, idx) => {
		const c = entry.card || {};
		addHost(c.host);
		const st = String(entry.status ?? "idle");
		const busy = st.indexOf("busy") === 0;
		const b = entry.battery;
		const hasLevel = b && typeof b.weekly === "number";
		const remoteQuota = b && typeof b.reason === "string" && b.reason.indexOf("quota is read on") === 0;
		// A level shown with a reason is known but cannot be spent now, as pickAgent treats it.
		const spendable = hasLevel && typeof b.reason !== "string";
		// A busy clanker with room for another task is still available.
		const room = st === "idle" || (busy && typeof entry.running === "number" && entry.running < entry.tasks);
		const available = room && (spendable || remoteQuota || !b);
		const statusLabel = st === "idle" ? "IDLE" : st.indexOf("working") >= 0 ? "WORKING" : busy ? "BUSY" : st === "invalid" ? "INVALID" : "OFFLINE";
		const spec = [c.host ?? "", c.harness ?? "", c.model ?? "", c.effort ?? ""].filter((s) => s !== "").join(" · ");
		const s = entry.stats;
		const runs = s && typeof s.runs === "number" ? s.runs : 0;
		const rank = s && typeof s.rank === "number" && runs > 0 ? s.rank : 0;
		const completed = s && typeof s.completed === "number" ? s.completed : 0;
		const handoffs = s && typeof s.handoffs === "number" ? s.handoffs : 0;
		const parked = s && typeof s.parked === "number" ? s.parked : 0;
		const avgDuration = s && typeof s.avgDurationMs === "number" ? formatDuration(s.avgDurationMs) : "";
		if (runs > 0) hasStats = true;
		const statsParts = [];
		if (rank > 0) statsParts.push(`#${rank}`);
		if (runs > 0) {
			statsParts.push(`${runs} ${runs === 1 ? "run" : "runs"}`);
			statsParts.push(`${completed} ok`);
			if (avgDuration) statsParts.push(`${avgDuration} avg`);
		}
		const recentRuns = Array.isArray(entry.recentRuns) ? entry.recentRuns.map((r, ri) => ({
			key: `${c.slug ?? idx}|${ri}|${r.startedAt ?? ri}`,
			taskId: r.taskId ?? "",
			taskTitle: r.taskTitle || r.taskId || "task",
			outcome: r.outcome ?? "",
			duration: typeof r.durationMs === "number" ? formatDuration(r.durationMs) : (r.outcome === "running" ? "live" : ""),
		})) : [];
		return Object.assign({
			slug: c.slug ?? "",
			name: c.name ?? "",
			host: c.host ?? "",
			harness: c.harness ?? "",
			clanker: harnessOf(c.harness),
			model: c.model ?? "",
			effort: c.effort ?? "",
			instructions: c.instructions ?? "",
			problems: Array.isArray(c.problems) ? c.problems : [],
			status: st,
			statusLabel: statusLabel,
			busy: busy,
			available: available,
			terminal: entry.terminal ?? "",
			specLine: spec,
			// The clanker card's words: its ID and host, its model and effort without the harness the model already
			// names (loadout), the status stamp (none when idle), quota with its reset (energy), and a text gauge.
			serviceNo: serviceNo(c.host, c.slug ?? String(idx)),
			unit: c.host ?? "",
			loadout: loadout(c.harness, c.model, c.effort),
			stamp: st === "idle" ? "" : statusLabel === "WORKING" || busy ? "WORKING" : statusLabel,
			// Its host's load, as the hosts tab shows it, beside its quota.
			hostLoad: loadText(hostLoadOf(agents, c.host)),
			rank: rank,
			runs: runs,
			completed: completed,
			handoffs: handoffs,
			parked: parked,
			avgDuration: avgDuration,
			statsLine: statsParts.join(" · "),
			recentRuns: recentRuns,
			order: idx,
		}, batteryView(b, now));
	});
	const leaderboard = cards.slice().sort((a, b) => {
		const ar = a.rank > 0 ? a.rank : 999999;
		const br = b.rank > 0 ? b.rank : 999999;
		return ar - br || a.order - b.order;
	});
	return { cards: cards, leaderboard: leaderboard, hasStats: hasStats, hosts: hosts };
}

/**
 * What the user already said on a task, newest first, for Up in its empty reply box (Jon, 2026-12-18, after T3 Code's
 * prompt recall): their replies kept with it (the page's DIALOG entries of kind "user") and their words in the
 * session thread shown (THREAD, the daemon's thread reply), each once, its newest saying kept.
 */
export function replyHistory(dialog, thread, max = 50) {
	const said = [];
	for (const e of dialog || []) if (e && e.kind === "user") said.push({ text: String(e.text ?? ""), at: Number.isFinite(e.when) ? e.when : 0, i: said.length });
	const items = Array.isArray(thread && thread.items) ? thread.items : [];
	for (const it of items) if (it && it.kind === "you") said.push({ text: String(it.text ?? ""), at: Number.isFinite(it.at) ? it.at : 0, i: said.length });
	// Undated, the later in its list the newer.
	said.sort((a, b) => b.at - a.at || b.i - a.i);
	const out = [];
	for (const s of said) {
		const text = s.text.trim();
		if (text !== "" && !out.includes(text)) out.push(text);
		if (out.length >= max) break;
	}
	return out;
}

/**
 * A resting session the daemon resumes once its account's limit resets (board.ts dueToResume): its row says so in
 * place of its status (WAITS), "hit its limit · resumes 15:10", with the day when it is not within the next day. Nothing for any other.
 */
export function resumeLine(w, now) {
	const until = w && w.limit && w.limit.until;
	if (!Number.isFinite(until) || w.dispatched || (w.agent !== "claude" && w.agent !== "codex") || (w.status !== "idle" && w.status !== "done")) return {};
	if (until + 2 * 60_000 < (now ?? Date.now())) return {};
	const d = new Date(until);
	const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
	const day = until - (now ?? Date.now()) > 20 * 3_600_000 ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()] + " " : "";
	return { waits: `hit its limit · resumes ${day}${time}`, resumes: until };
}

/**
 * The task of the next item in needs you after KEY's, from the floor's view (agentsView): the first review or question
 * that is not KEY's, in the floor's order; "" when none waits. A permission prompt is answered on the floor, so it is
 * not one to open.
 */
export function nextNeed(view, key) {
	const found = ((view && view.needs) || []).find((n) => n.kind !== "blocked" && n.task && n.task !== key);
	return found ? found.task : "";
}

/**
 * DRAFT with PASSAGE quoted after it, for a reply that answers part of an agent's words: each line of the passage
 * after "> ", blank lines kept as ">", then an empty line for the comment. Leading and trailing blank lines of the
 * passage go; an empty passage leaves the draft as it is.
 */
export function quoteReply(draft, passage) {
	const lines = String(passage ?? "").replace(/\r\n?/g, "\n").replace(/\u2029/g, "\n").split("\n");
	while (lines.length > 0 && lines[0].trim() === "") lines.shift();
	while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
	if (lines.length === 0) return String(draft ?? "");
	const quote = lines.map((l) => (l.trim() === "" ? ">" : "> " + l.replace(/\s+$/, ""))).join("\n") + "\n\n";
	const before = String(draft ?? "").replace(/\s+$/, "");
	return before === "" ? quote : before + "\n\n" + quote;
}

/**
 * When a snooze can end, from NOW (epoch ms, local time): in three hours, this evening at 19:00 while it is before
 * 17:00, tomorrow at 9:00, and Monday at 9:00 (a week on when today is Monday). Each as { label, until }, UNTIL the
 * "YYYY-MM-DD HH:MM" the task's SCHEDULED takes.
 */
export function snoozeChoices(now) {
	const pad = (n) => String(n).padStart(2, "0");
	const stamp = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
	const at = (days, hour) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d; };
	const later = new Date(Math.ceil((now + 3 * 3_600_000) / 300_000) * 300_000);
	const out = [{ label: "3 hours", until: stamp(later) }];
	if (new Date(now).getHours() < 17) out.push({ label: "this evening", until: stamp(at(0, 19)) });
	out.push({ label: "tomorrow 9:00", until: stamp(at(1, 9)) });
	const toMonday = ((8 - new Date(now).getDay()) % 7) || 7;
	if (toMonday > 1) out.push({ label: "Monday 9:00", until: stamp(at(toMonday, 9)) });
	return out;
}

/**
 * The agents board as the clankers' room: what needs the user (most urgent first), who is working, who is idle, what
 * is queued and under agent review, what reported today, and the roster cards. `today` is YYYY-MM-DD for start times;
 * `user` signs the user's Dialog entries.
 */
export function agentsView(agents, now, today, user, pending, linked = true, clock = now) {
	if (!agents) return { summary: "", brief: "", needs: [], working: [], idle: [], snoozed: [], queued: [], reviewing: [], recent: [], down: [], hosts: [], places: [], roster: [], clankerLeaderboard: [], clankerHasStats: false, clankerHosts: [], rail: { move: [], walk: [], rest: [] }, crew: { title: "", hosts: [], accounts: [], clankers: [] } };
	agents = withPending(agents, pending, user);
	const rv = clankersView(agents, now);
	const tasks = agents.tasks;
	// A review the user just opened is seen before the daemon says so.
	const seen = pending?.seen ?? [];
	const workerOf = (key) => agents.workers.find((w) => w.taskKey === key);
	// A worker in a roster clanker's terminal, or labelled with its slug, is that clanker by name.
	const clankerAt = (w) =>
		rv.cards.find((c) => c.terminal !== "" && c.terminal === `${w.host}/${w.terminal}`) ??
		(w.rosterAgent ? rv.cards.find((c) => c.slug === w.rosterAgent) : undefined);
	const needs = agents.needs.filter((n) => n.kind === "blocked" || !seen.includes(n.task)).map((n) => {
		const task = n.task ? tasks[n.task] : undefined;
		if (n.kind === "blocked") {
			const w = agents.workers.find((x) => x.host === n.worker?.host && x.terminal === n.worker?.terminal);
			const card = w ? clankerAt(w) : undefined;
			const need = {
				key: `blocked|${n.worker?.host}|${n.worker?.terminal}`, task: n.task ?? "", level: 1, kind: n.kind, label: "NEEDS PERMISSION", tag: "ALLOW?", mark: "!",
				title: task?.title ?? w?.title ?? w?.cwd ?? "an agent", line: w?.line ?? (w?.tail?.length ? w.tail[w.tail.length - 1].trim() : undefined) ?? w?.title ?? "", harness: harnessOf(w?.agent),
				name: card ? card.name : agentName(w?.agent), state: task?.state ?? "",
				where: `${n.worker?.host} · ${n.worker?.terminal}`, action: "Open terminal", link: w?.herdrLink ?? null,
			};
			// Claude Code's permission prompt is answered here (src/answer.ts), and says what it asks to do.
			if (w?.dialog?.app === "claude-code" && w.dialog.kind === "permission")
				Object.assign(need, {
					answer: Object.assign({ host: w.host, terminal: w.terminal, expect: w.dialog.msg }, w.ask ? { prompt: w.ask.id } : {}),
					line: w.dialog.msg === "permission prompt" && w.ask ? w.ask.text : w.dialog.msg.replace(/^approve /, ""),
				});
			return need;
		}
		const w = workerOf(n.task);
		const card = w ? clankerAt(w) : rv.cards.find((c) => c.slug === taskAgent(task));
		return {
			key: `${n.kind}|${n.task}`, task: n.task, level: n.level, kind: n.kind,
			label: n.kind === "asks" ? "ASKS YOU" : "READY FOR YOUR REVIEW", tag: n.kind === "asks" ? "ASKS" : "REVIEW", mark: "?",
			name: card ? card.name : agentName(taskAgent(task)), state: task?.state ?? "",
			title: task?.title ?? n.task,
			line: n.kind === "asks" ? lastWord(task, user) : (task?.headline?.text ?? ""),
			harness: harnessOf(taskAgent(task)),
			where: `${task?.host ?? w?.host ?? ""}${task?.host || w?.host ? " · " : ""}${task?.state ?? ""}`,
			action: "Open task", link: taskLink(task),
		};
	});
	const blocked = new Set(needs.filter((n) => n.kind === "blocked").map((n) => n.key));
	const worker = (w) => {
		const task = w.taskKey ? tasks[w.taskKey] : undefined;
		const place = String(w.cwd ?? "").split("/").filter((s) => s !== "");
		const card = clankerAt(w);
		return {
			key: `${w.host}|${w.terminal}`, host: w.host, terminal: String(w.terminal ?? ""), task: w.taskKey ?? "", harness: harnessOf(w.agent), status: w.status,
			title: task?.title ?? w.title ?? (place.length ? place[place.length - 1] : w.terminal),
			name: card ? card.name : "", agent: String(w.agent ?? ""), clanker: card !== undefined,
			where: `${card ? card.name + " · " : ""}${w.agent} · ${w.host}/${w.terminal}`, link: w.herdrLink ?? null,
			// What the floor shows of it: its own words, else its task's last report; its screen's last lines; how long
			// it has been at it; and the state and project of its task.
			line: w.line ?? task?.headline?.text ?? "", tail: Array.isArray(w.tail) ? w.tail : [],
			age: typeof w.changedAt === "number" ? since(w.changedAt, now) : "", state: task?.state ?? "", project: task?.project ?? "",
		};
	};
	const working = agents.workers.filter((w) => w.status === "working").map(worker);
	// Most recently at rest first, whether or not the session has a roster name.
	// A resting session can be settled: its terminal closes, and its saved session stays (Boards.settle).
	const idle = agents.workers.filter((w) => w.status !== "working" && !blocked.has(`blocked|${w.host}|${w.terminal}`))
		.sort((a, b) => (b.changedAt ?? 0) - (a.changedAt ?? 0)).map((w) => Object.assign(worker(w), { settles: w.status === "idle" || w.status === "done" }, resumeLine(w, now)));
	// What the user snoozed off needs you, soonest to wake first, and when each wakes.
	const snoozed = (agents.snoozed ?? []).filter((key) => tasks[key]).map((key) => {
		const t = tasks[key];
		const wakes = startOf(t.scheduled, today);
		return { key: `snoozed|${key}`, task: key, title: t.title, state: t.state ?? "", harness: harnessOf(taskAgent(t)), wakes, meta: wakes ? `wakes ${wakes}` : "snoozed", link: taskLink(t) };
	});
	const queued = agents.queued.map((key) => {
		const t = tasks[key];
		const dep = t.dependency && t.dependency.kind !== "ready" ? `waits on ${t.dependency.reason ?? "a task"}` : "";
		return { key, task: key, title: t.title, who: `${agentName(t.agent ?? "?")} on ${t.host ?? "?"}`, when: dep || startOf(t.scheduled, today) || "now", link: taskLink(t) };
	});
	const reviewing = agents.reviewing.map((key) => {
		const t = tasks[key];
		return { key, task: key, title: t.title, who: t.reviewParent ? "the review" : "under agent review", link: taskLink(t) };
	});
	const recent = agents.recent.map((key) => {
		const t = tasks[key];
		const card = rv.cards.find((c) => c.slug === taskAgent(t));
		return { key, task: key, title: t.title, state: t.state, harness: harnessOf(taskAgent(t)), name: card ? card.name : agentName(taskAgent(t)), line: t.headline?.text ?? "", when: t.headline?.at ? since(t.headline.at, now) : "", link: taskLink(t) };
	});
	const hosts = agents.hosts.filter((h) => h.ok).map((h) => h.host);
	const down = agents.hosts.filter((h) => !h.ok).map((h) => h.host);
	// BRIEF stands in where SUMMARY does not fit on one line: the rail shows who works, and the activity lens how many need the user.
	const brief = down.length ? `${down.join(", ")} out of reach` : `${working.length} at work`;
	const summary = [`${working.length} at work`, ...(needs.length ? [`${needs.length} need${needs.length === 1 ? "s" : ""} you`] : []), ...down.map((h) => `${h} out of reach`)].join(" · ");
	// The patrol rail: who wants the user at its left, who works pacing the middle, the latest resting sessions on the right.
	// Its host and terminal too, so a session without a herdr: link still opens by its address.
	const head = (x, mood) => {
		const at = String(x.key).replace(/^blocked\|/, "").split("|");
		const address = at.length === 2 && x.key.indexOf("|id:") < 0 ? { host: at[0], terminal: at[1] } : { host: "", terminal: "" };
		return Object.assign({ key: x.key, name: x.name || agentName(x.agent), harness: x.harness, mood, mark: x.mark ?? "", task: x.task ?? "", link: x.link ?? "" }, address);
	};
	const rail = {
		move: needs.slice(0, 3).map((n) => head(n, "alert")),
		walk: working.slice(0, 4).map((w) => head(w, "work")),
		rest: idle.slice(0, 3).map((w) => head(w, "rest")),
	};
	// A task can leave its terminal for a question or review. Keep its figure across that change,
	// and keep any coexisting session (e.g. its idle terminal) separately clickable.
	const figures = new Set();
	for (const h of rail.move.concat(rail.walk, rail.rest)) {
		const id = h.task ? "task|" + h.task : "session|" + h.key.replace(/^blocked\|/, "");
		h.figure = figures.has(id) ? "extra|" + h.key : id;
		figures.add(id);
	}
	// Each host work goes to, as the hosts tab lists it: reachable or not, its sessions, and the clankers that work there.
	const hostRows = agents.hosts.map((h) => {
		const sessions = [...working, ...idle].filter((w) => w.host === h.host);
		const busy = sessions.filter((w) => w.status === "working").length;
		const clankers = rv.cards.filter((c) => c.host === h.host).map((c) => c.name);
		const load = h.ok ? h.load : undefined;
		const meta = h.ok
			? [
				`${busy} working`,
				`${sessions.length} terminal${sessions.length === 1 ? "" : "s"}`,
				...(typeof load?.cpu === "number" ? [`cpu ${load.cpu}%`] : []),
				...(typeof load?.gpu === "number" ? [`gpu ${load.gpu}%`] : []),
			].join(" · ")
			: "offline";
		// The harnesses a raw session there could run, each with the quota it would spend: the same accounts on every host,
		// but the host's own launch model (agy's pinned default) where the daemon read one.
		const harnesses = h.ok ? (h.harnesses ?? agents.harnesses ?? []).map((x) => Object.assign({ key: `${h.host}|${x.harness}`, harness: x.harness, clanker: harnessOf(x.harness) }, batteryView(x.battery, now))) : [];
		return {
			key: h.host, host: h.host, ok: h.ok, error: h.ok ? "" : String(h.error ?? ""), working: busy, sessions, clankers, meta, harnesses,
			cpu: typeof load?.cpu === "number" ? load.cpu : -1,
			mem: typeof load?.mem === "number" ? load.mem : -1,
			memTotal: typeof load?.memTotal === "number" ? load.memTotal : -1,
			gpu: typeof load?.gpu === "number" ? load.gpu : -1,
			vram: typeof load?.vram === "number" ? load.vram : -1,
			vramTotal: typeof load?.vramTotal === "number" ? load.vramTotal : -1,
			loadText: loadText(load),
		};
	});
	for (const list of [needs, working, idle, snoozed, queued, reviewing, recent]) uniqueKeys(list);
	const crew = crewView(agents, rv.cards, hostRows, needs, now);
	crew.services = serviceRows(agents.services, clock, linked);
	crew.fleet = fleetView(agents.fleet, clock, linked);
	// Each clanker's card shows its harness's accounts, as the floor's hosts view does, not only the one it would spend.
	// So do a host's harnesses. Each is named as its bar is: the account's label where it has one.
	const pooled = (row, harness) => {
		row.accounts = crew.accounts.find((r) => r.harness === harness) ?? null;
		const spent = row.accounts ? row.accounts.accounts.find((a) => a.account === row.batteryAccount) : undefined;
		if (spent) row.batteryAccount = spent.label;
	};
	for (const c of rv.cards) pooled(c, c.harness);
	for (const h of hostRows) for (const x of h.harnesses) pooled(x, x.harness);
	return { summary, brief, rail, crew, needs, working, idle, snoozed, queued, reviewing, recent, down, hosts: hostRows, places: Array.isArray(agents.places) ? agents.places : [], roster: rv.cards, clankerLeaderboard: rv.leaderboard, clankerHasStats: rv.hasStats, clankerHosts: rv.hosts };
}

/**
 * The crew rail's room (FloorRail.qml, the phone's Floor.kt FloorRail): MOVE heads waiting at the left, WALK pacing the
 * middle, REST at the right, each HEAD wide with half a GAP between and MARGIN either side of the walkers. With room for all,
 * each side steps a head and half a gap. Crowded (Jon, 2026-12-11: three either side and two patrolling sat on each other),
 * the sides fan together first, down to under half a head a step, the resting ones closest, since the waiting ones hold a
 * hand up beside them (Jon, 2026-12-29), their names put away, so each walker keeps a lane
 * with room for its name (1.6 heads); a walker's name shows only with that room; walkers whose lanes are still
 * narrower than that step stand side by side, centred, rather than pace into each other. Returns { step, restStep, named, laneStart, laneEnd, lane, pace, walkStep, walkStart, walkNamed }.
 */
export function railFit({ width, head, gap, margin = 8, move = 0, walk = 0, rest = 0 }) {
	const full = head + gap / 2;
	const roomy = Math.max(full, head * 1.6);
	const side = (n, step) => (n > 0 ? head + (n - 1) * step : 0);
	const walkers = walk * roomy;
	const fanned = 1.4 * Math.max(0, move - 1) + Math.max(0, rest - 1);
	let step = full, restStep = full;
	if (fanned > 0 && side(move, full) + side(rest, full) + walkers + 2 * margin > width) {
		const room = width - walkers - 2 * margin - (move > 0 ? head : 0) - (rest > 0 ? head : 0);
		restStep = Math.max(head * 0.45, Math.min(full, room / fanned));
		step = Math.max(head * 0.45, Math.min(full, (1.4 * room) / fanned));
	}
	const laneStart = side(move, step) + (move > 0 ? margin : 0);
	const laneEnd = width - side(rest, restStep) - (rest > 0 ? margin : 0);
	const span = Math.max(0, laneEnd - laneStart);
	const lane = walk > 0 ? span / walk : 0;
	const pace = walk > 0 && lane >= full;
	const walkStep = pace ? lane : Math.max(head * 0.45, walk > 1 ? Math.min(full, (span - head) / (walk - 1)) : full);
	const group = walk > 0 ? head + (walk - 1) * walkStep : 0;
	return { step, restStep, named: step >= full && restStep >= full, laneStart, laneEnd, lane, pace, walkStep, walkStart: pace ? laneStart : laneStart + (span - group) / 2, walkNamed: (pace ? lane : walkStep) >= roomy };
}

/**
 * How full a host's cpu or memory is, for its meter's colour (Jon, 2026-12-11: low should be green, full or nearly red):
 * "light" under 70%, "busy" under 90%, else "full"; "" unread.
 */
export function loadTone(level) {
	if (typeof level !== "number" || level < 0) return "";
	return level < 70 ? "light" : level < 90 ? "busy" : "full";
}

/**
 * An account's caption under its bar, longest first, for the bar to take the first that fits (Jon, 2026-12-11: rather
 * than "work cooling …", say "work 50%", in red while it cools): its label and weekly level, and while the five-hour
 * window cools it, for how long. The bar shows the level but nothing else shows the wait, so a cooling caption gives up
 * the level first, then letters of its label, and never a known wait (Jon, 2026-12-27). READ is how long ago a level
 * kept over a failed read was read.
 */
export function accountCaptions(label, level, cooling, read = "") {
	const short = `${label} ${level >= 0 ? `${level}%` : "?"}`;
	if (!cooling) return read ? [`${short} · read ${read} ago`, short] : [short];
	const wait = cooling.replace(/^cooling( · )?/, "");
	if (!wait) return [`${short} · cooling`, short];
	const out = [`${short} · cooling ${wait}`, `${short} · ${wait}`, `${label} · ${wait}`, `${label} ${wait}`];
	for (let n = label.length - 2; n >= 2; n--) out.push(`${label.slice(0, n)}… ${wait}`);
	return out.concat(wait);
}

/** Whether an account's week is spent, so its five-hour reset alone does not bring it back. */
const weekSpent = (a) => typeof a.weekly === "number" && a.weekly < 1 && a.weeklyUnread !== true;

/**
 * An account's five-hour window as heat (Jon, 2026-12-10): `heat` 0 to 100 as the window is used (-1 unread), its
 * `heatTone` ("cool", "warm", "hot"), and `cooling` with the time to its reset while the window keeps the account from
 * being spent (the roster's "5 hour at N%"), when the weekly quota left must wait for it.
 */
export function heatOf(a) {
	if (typeof a?.five !== "number") return { heat: -1, heatTone: "", cooling: "" };
	const heat = Math.max(0, Math.min(100, Math.round(100 - a.five)));
	const over = a.usable === false && !weekSpent(a) && /^5 hour at /.test(String(a.reason ?? ""));
	// A reset already past has no wait to name; the next reading settles it.
	const wait = a.fiveHours > 0 ? resetIn(a.fiveHours) : "";
	return { heat, heatTone: over || heat >= 90 ? "hot" : heat >= 60 ? "warm" : "cool", cooling: over ? `cooling${wait ? " · " + wait : ""}` : "" };
}

/**
 * With none of ACCOUNTS to spend, the one back soonest and how long that is: "cooling · 1h until home resets", or for an
 * empty week "weekly at 0% · 2d until home resets". An account out of both windows waits for the later. "" while one is
 * usable, or when no wait is known. The time comes before the name, so a row that cuts it short keeps the time.
 */
export function soonestBack(accounts) {
	if (accounts.some((a) => a.usable)) return "";
	let soonest = null;
	for (const a of accounts) {
		const five = /^5 hour at /.test(String(a.reason ?? ""));
		if (!five && !/^weekly at /.test(String(a.reason ?? ""))) continue;
		const week = weekSpent(a);
		const waits = [...(five ? [a.fiveHours] : []), ...(week ? [a.resetUnknown ? 0 : a.hours] : [])];
		if (waits.length === 0 || !waits.every((h) => h > 0)) continue;
		const hours = Math.max(...waits);
		if (!soonest || hours < soonest.hours) soonest = { hours, why: week ? `weekly at ${a.weekly}%` : "cooling", name: a.label ?? a.account };
	}
	return soonest ? `${soonest.why} · ${resetIn(soonest.hours)} until ${soonest.name} resets` : "";
}

/**
 * The floor's hosts and clankers views (CrewView.qml): each host with its state ("online", "last reply · 3 h" since it last answered), its sessions in words and
 * the clankers that live there; each harness's signed-in accounts with their weekly level, the next one a session
 * would spend ringed, and a note on the next one's reset, or why none can be spent and how soon one can; and every
 * clanker with its mood.
 */
/**
 * The floor's find (Jon, 2026-12-10): what on the floor answers to every word of QUERY, ignoring case, grouped as the
 * floor shows it. Sessions, at work then resting, by title, clanker, harness, host and terminal, last words and
 * project; clankers by name, harness and host; hosts by name and state; and the day's tasks (your move, earlier today,
 * agent review) by title, clanker, state and last report, each once. A session opens its task's floor, or with no task
 * its terminal, a clanker its card,
 * a host its sheet and a task its page; KIND says which, as the floor's own rows do (keys.mjs agentsItems).
 */
export function floorFind(view, query) {
	const words = String(query ?? "").toLowerCase().split(/\s+/).filter((w) => w !== "");
	if (words.length === 0) return [];
	const v = view ?? {};
	const hit = (...parts) => {
		const hay = parts.filter((x) => typeof x === "string").join(" ").toLowerCase();
		return words.every((w) => hay.indexOf(w) >= 0);
	};
	const out = [];
	const session = (w, working) => {
		if (!hit(w.title, w.where, w.line, w.project, w.harness, w.status)) return;
		out.push({
			kind: "working", group: "sessions", key: `find:session:${w.key}`, title: w.title, harness: w.harness, mood: working ? "work" : "rest",
			meta: [w.where, working ? w.age : w.status].filter((x) => x).join(" · "),
			task: w.task ?? "", link: w.link ?? "", host: w.host ?? "", terminal: w.terminal ?? "",
		});
	};
	for (const w of v.working ?? []) session(w, true);
	for (const w of v.idle ?? []) session(w, false);
	const crew = v.crew ?? {};
	for (const c of crew.clankers ?? []) {
		if (hit(c.name, c.where, c.harness)) out.push({ kind: "clanker", group: "clankers", key: `find:clanker:${c.slug}`, title: c.name, meta: c.where, harness: c.harness, mood: c.mood ?? "", slug: c.slug });
	}
	for (const h of crew.hosts ?? []) {
		if (hit(h.host, h.state)) out.push({ kind: "host", group: "hosts", key: `find:host:${h.host}`, title: h.host, meta: [h.state, h.sessions].filter((x) => x).join(" · "), host: h.host });
	}
	const seen = new Set();
	const task = (t, meta, stamp) => {
		if (!t.task || seen.has(t.task) || !hit(t.title, t.name, t.line, stamp)) return;
		seen.add(t.task);
		out.push({ kind: "task", group: "tasks", key: `find:task:${t.task}`, title: t.title, meta, stamp, quote: t.line ?? "", task: t.task, link: t.link ?? "" });
	};
	for (const n of v.needs ?? []) task(n, n.label ? String(n.label).toLowerCase() : "", n.state ?? "");
	for (const r of v.recent ?? []) task(r, r.when ? `${r.when} ago` : "", r.state ?? "");
	for (const r of v.reviewing ?? []) task(r, r.who ?? "", "LOOK");
	return out;
}

// Age observations independently of the board revision. Offline, the rest of the floor can keep its frozen clock.
export function fleetView(sample, now, linked) {
	if (!Array.isArray(sample?.hosts) || !sample.hosts.length) return null;
	const at = sample.at;
	const valid = Number.isFinite(at) && at > 0 && at <= now + 60000;
	const fresh = linked && valid && now - at < 180000;
	const age = !valid ? "unknown" : now - at < 60000 ? "now" : agoWords(at, now);
	const rows = sample.hosts.map(h => {
		const online = fresh && h.online === true;
		const seen = Number.isFinite(h.seenAt) && h.seenAt > 0 && h.seenAt <= at;
		const presence = !fresh || typeof h.online !== "boolean" ? "unknown" : online ? "online"
			: seen ? "last seen " + agoWords(h.seenAt, now) : "offline";
		const s = h.uptime;
		const uptime = !fresh || !Number.isFinite(s) || s < 0 ? "—" : s < 60 ? "<1 min"
			: s < 3600 ? Math.floor(s / 60) + " min" : s < 86400 ? Math.floor(s / 3600) + " h " + Math.floor(s / 60) % 60 + " m"
			: Math.floor(s / 86400) + " d " + Math.floor(s / 3600) % 24 + " h";
		return { host: h.host, online, presence, uptime };
	});
	const note = !linked ? "disconnected" : !fresh ? "stale" : "checked " + age;
	return { title: "HOSTS · " + rows.length + " · " + note, rows };
}

export function serviceRows(rows, now, linked) {
	if (!Array.isArray(rows)) return [];
	const order = ["down", "degraded", "unknown", "healthy", "idle"];
	return rows.filter(r => r && typeof r.name === "string").map((r, index) => {
		const valid = Number.isFinite(r.at) && r.at > 0 && r.at <= now + 60000;
		const stale = valid && (!Number.isFinite(r.until) || now >= r.until);
		const status = linked && valid && !stale && order.includes(r.status) ? r.status : "unknown";
		const age = !valid ? "" : now - r.at < 60000 ? "now" : agoWords(r.at, now);
		const detail = !linked ? "Offline · no live status" : stale ? "Stale · " + (r.detail || "No recent check") : r.detail || "No observation";
		return { name: r.name, status, age, detail, rank: order.indexOf(status), index };
	}).sort((a, b) => a.rank - b.rank || a.index - b.index);
}

function crewView(agents, cards, hostRows, needs, now) {
	const waiting = (host) => needs.filter((n) => n.kind === "blocked" && String(n.where).indexOf(`${host} · `) === 0).length;
	const hosts = hostRows.map((h) => {
		const wait = waiting(h.host);
		const raw = (agents.hosts || []).find((x) => x.host === h.host) || {};
		const words = h.ok ? [...(h.working ? [`${h.working} working`] : []), ...(wait ? [`${wait} waiting`] : []), `${h.sessions.length + wait} live`].join(" · ") : "no answer";
		const memLevel = h.mem >= 0 && h.memTotal > 0 ? Math.max(0, Math.min(100, Math.round((100 * h.mem) / h.memTotal))) : -1;
		const vramLevel = h.vram >= 0 && h.vramTotal > 0 ? Math.max(0, Math.min(100, Math.round((100 * h.vram) / h.vramTotal))) : -1;
		return {
			key: h.host, host: h.host, ok: h.ok,
			state: h.ok ? "online" : typeof raw.seenAt === "number" ? `last reply · ${since(raw.seenAt, now)}` : "out of reach",
			sessions: words,
			cpu: h.cpu, cpuTone: loadTone(h.cpu),
			mem: h.mem, memTotal: h.memTotal,
			memText: memLevel >= 0 ? `${h.mem}/${h.memTotal} GB` : "",
			memLevel, memTone: loadTone(memLevel),
			gpu: h.gpu, gpuTone: loadTone(h.gpu),
			vram: h.vram, vramTotal: h.vramTotal,
			vramText: vramLevel >= 0 ? `${h.vram}/${h.vramTotal} GB` : "",
			vramLevel, vramTone: loadTone(vramLevel),
			crew: cards.filter((c) => c.host === h.host).map((c) => ({ key: c.slug, slug: c.slug, name: c.name, harness: c.clanker })),
		};
	});
	const accounts = (Array.isArray(agents.accounts) ? agents.accounts : []).map((row) => {
		const accts = row.accounts.map((a) => {
			const v = batteryView(a.usable || typeof a.weekly === "number" ? a : { reason: a.reason }, now);
			const heat = heatOf(a);
			return Object.assign({ key: `${row.harness}|${a.account}`, account: a.account, label: a.label ?? a.account, level: v.batteryLevel, tone: v.batteryTone, next: a.next === true, usable: a.usable, text: v.batteryText, why: a.stale && a.reason && !/ at \d+(\.\d+)?%$/.test(a.reason) ? quotaWhy(a.reason) : a.reason ?? "", captions: accountCaptions(a.label ?? a.account, v.batteryLevel, heat.cooling, a.stale && typeof a.fetched === "number" ? since(a.fetched * 1000, now) : "") }, heat);
		});
		const next = row.accounts.find((a) => a.next);
		const known = accts.filter((a) => a.level >= 0);
		const name = next ? next.label ?? next.account : "";
		const note = next
			? (typeof next.hours === "number" && next.resetUnknown !== true ? `${name} resets ${resetIn(next.hours)}` : next.weeklyUnread ? `${name} weekly unread` : name)
			: soonestBack(row.accounts) || (known.length === 0 ? "quota unread" : accts.find((a) => a.why !== "")?.why ?? "none to spend");
		// What waits behind the account being spent: the others that could take over, and how much they hold, so a
		// low ringed bar does not read as the whole harness running dry.
		const rest = accts.filter((a) => !a.next && a.usable && a.level > 0).map((a) => a.level);
		const lo = Math.min(...rest);
		const hi = Math.max(...rest);
		const spare = rest.length === 0 ? "" : `then ${rest.length} more ${rest.length === 1 ? "account" : "accounts"} with ${lo === hi ? lo : `${lo}–${hi}`}%`;
		return { key: row.harness, harness: row.harness, clanker: harnessOf(row.harness), note, spare, accounts: accts };
	});
	// A harness spending the same provider accounts as one above it (pi spends codex's, Jon, 2026-12-11: "pi just repeats
	// what codex says") is marked `repeats` with that one's name, and the accounts card leaves it out; a clanker's quota
	// and a host's harnesses still find it.
	const spending = (row) => {
		const all = (agents.accounts.find((r) => r.harness === row.harness)?.accounts ?? []).map((a) => a.spends ?? "");
		return all.length > 0 && all.every((s) => s !== "") ? all.slice().sort().join("|") : "";
	};
	accounts.forEach((row, i) => {
		const key = spending(row);
		const first = key ? accounts.slice(0, i).find((r) => spending(r) === key) : undefined;
		if (first) row.repeats = first.harness;
	});
	const asking = new Set(needs.map((n) => n.name).filter((x) => x));
	const clankers = cards.map((c) => ({
		key: c.slug, slug: c.slug, name: c.name, harness: c.clanker, host: c.host,
		where: [c.harness, c.host].filter((x) => x).join(" · "),
		mood: asking.has(c.name) ? "alert" : c.busy ? "work" : "rest",
		problem: c.problems.length > 0,
	}));
	const up = hosts.filter((h) => h.ok).length;
	const missing = hosts.length - up;
	const title = agents.fleet?.hosts?.length ? "RUNNERS" : "HOSTS";
	return { title: `${title} · ${up} UP${missing ? ` · ${missing} OUT OF REACH` : ""}`, hosts, accounts, clankers };
}

/** Who wrote a Dialog entry, for how it is drawn: the user, June, the dispatcher, or an agent. */
export function dialogKind(who, user) {
	if (who === user) return "user";
	if (who === "June") return "june";
	if (who === "Dispatcher") return "dispatcher";
	return "agent";
}

/** An Org timestamp, "[2026-11-18 Wed 15:40]", as "Nov 18 15:40". */
export function stampShort(stamp) {
	const s = stampStart(stamp);
	if (!s) return "";
	return `${MONTHS[s.month - 1]} ${s.day}${s.time ? " " + s.time : ""}`;
}

/**
 * One task's page: its state, title, where it is, what it waits on, who works it, its last report, the links that
 * open it in Emacs and its newest session in Herdr, and its Dialog as a conversation, oldest first.
 */
/** The task a board names by KEY, or the same heading under a new key: the dispatcher gives a task an ID when it
 * claims it, so FILE::*Path/Title becomes id:UUID while its page is open. */
export function findTask(tasks, key) {
	if (!tasks || !key) return null;
	if (tasks[key]) return tasks[key];
	for (const k in tasks) {
		const t = tasks[k];
		if (`${t.file}::*${(t.path ?? []).concat([t.title]).join("/")}` === key) return t;
	}
	return null;
}

/** A local "YYYY-MM-DD HH:MM", to compare with Org timestamps. */
function localStamp(ms) {
	const d = new Date(ms);
	const two = (n) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** When a task handed to a clanker now would start: "now", or its SCHEDULED when that is still ahead. */
export function startsAt(task, today, now) {
	now = now ?? Date.now();
	if (typeof task?.scheduledAt === "number")
		return task.scheduledAt > now ? startOf(task.scheduled, today) : "now";
	const s = stampStart(task?.scheduled);
	if (!s) return "now";
	const at = `${s.date} ${(s.time || "00:00").padStart(5, "0")}`;
	return at > localStamp(now) ? startOf(task.scheduled, today) : "now";
}

// TASK's state apart from its agent being at it: a WORK June set for the turn (src/live.ts) is the one she puts back.
function settledState(task) {
	return String(task?.liveFrom ?? task?.state ?? "").split(" ")[0];
}

/**
 * The edit that puts CHANGE back on TASK as the board shows it, or null: a state change returns to the state it left;
 * leaving AUTO for TODO or HOLD hands it to its clanker again, keeping its schedule; a handoff returns to the state it
 * came from. Leaving AUTO otherwise has no way back but a new handoff, and neither has finishing a repeating task, which
 * moves its date on. A date, a title, a tick, the watch star and an archived or deleted task go back to what they were; a reply,
 * once said, does not. UNDO marks it as one, so it is not a step of its own (history.mjs undone).
 */
export function undoOf(change, task) {
	const state = settledState(task);
	if (!change || !task) return null;
	switch (change.action) {
		case "state":
			if (change.state === "DONE" && [task.scheduled, task.deadline].some((s) => /\s[.+]?\+\d+[hdwmy]/.test(s ?? ""))) return null;
			if (state !== "AUTO") return { action: "state", state, undo: true, expect: change.state || "NONE" };
			if ((change.state === "TODO" || change.state === "HOLD") && task.agent && task.host) return { action: "assign", agent: task.agent, host: task.host, undo: true };
			return null;
		case "assign":
			return state !== "AUTO" && state !== "" ? { action: "state", state, undo: true, expect: "AUTO" } : null;
		case "schedule":
		case "deadline": {
			const old = change.action === "schedule" ? task.scheduled : task.deadline;
			const queued = change.action === "schedule" && state === "AUTO";
			if (!old) return queued ? null : { action: change.action, when: "none", undo: true };
			// The stamp as org-edit takes it, without its weekday; a range of days or a habit's span it does not take.
			const m = /^<(\d{4}-\d{2}-\d{2})(?: [^\s\d>+.-]+)?((?: [^<>]+)?)>$/.exec(old);
			if (!m || m[2].indexOf("/") >= 0 || (queued && !/^(?: \d{2}:\d{2})?$/.test(m[2]))) return null;
			return { action: change.action, when: m[1] + m[2], stamp: old, undo: true };
		}
		case "title": return task.title ? { action: "title", title: task.title, undo: true } : null;
		// Waking puts a snooze back; the time it had is gone with its SCHEDULED, so waking has no way back.
		case "snooze": return change.until === "none" ? null : { action: "snooze", until: "none", undo: true };
		// A box half ticked by its children goes back only with them, which one tick cannot do.
		case "checkbox": return change.partial ? null : Object.assign({}, change, { checked: !change.checked, undo: true });
		case "watch": return { action: "watch", on: !change.on, undo: true };
		case "archive":
		case "trash": return task.file ? { action: "restore", file: task.file.replace(/[^/]*$/, change.action === "trash" ? "trash.org" : "archive.org"), heading: task.id ? "id:" + task.id : (task.path ?? []).concat([task.title]).join(" / "), undo: true } : null;
	}
	return null;
}

// A change in a word or two, as the arrows' menu and the toast name it.
function actWords(change) {
	const day = (when) => when.slice(0, 16);
	switch (change.action) {
		case "state": return change.state || "no state";
		case "assign": return "handed to " + change.agent;
		case "schedule": return change.when === "none" ? "not scheduled" : "scheduled " + day(change.when);
		case "deadline": return change.when === "none" ? "no due date" : "due " + day(change.when);
		case "title": return "new title";
		case "checkbox": return change.checked ? "a tick" : "an untick";
		case "watch": return change.on ? "watched" : "not watched";
		case "snooze": return change.until === "none" ? "woken" : "snoozed until " + day(change.until);
		case "archive": return "archived";
		case "trash": return "deleted";
	}
	return change.action;
}

/**
 * What the user did to TASK (as the board showed it) with CHANGE, for the history to put back and make again
 * (history.mjs did): { id, key, title, did, undo, redo, field, was, now }, or null when it has no way back. FIELD is
 * the task's part it changed, from WAS to NOW, which canRevert checks first.
 */
export function actOf(change, task, key, id) {
	const undo = change && !change.undo ? undoOf(change, task) : null;
	if (undo === null) return null;
	const field = { state: "state", assign: "state", schedule: "scheduled", deadline: "deadline", title: "title" }[change.action] ?? "";
	const was = field === "" ? "" : field === "state" ? settledState(task) : task[field] ?? "";
	const now = field === "" ? "" : pendingTask(task, change, "", false)[field] ?? "";
	const redo = change.action === "state" ? Object.assign({}, change, { expect: was || "NONE" }) : change;
	return { id, key, title: task.title ?? "", did: actWords(change), undo, redo, field, was, now };
}

/**
 * Whether ACT can be put back, or with AGAIN made again, on TASK as it is now: "go"; "there" when it already is so; or
 * "moved" when somebody has changed it since, which is left alone. A tick is checked by org-edit, against its words.
 */
export function canRevert(act, task, again) {
	if (act.field === "") return "go";
	if (!task) return "moved";
	const bare = (v) => String(v ?? "").replace(/(\d{4}-\d{2}-\d{2}) [^\s\d>+.-]+/, "$1");
	const at = bare(task[act.field]);
	if (at === bare(again ? act.now : act.was)) return "there";
	return at === bare(again ? act.was : act.now) ? "go" : "moved";
}

/** The edit that puts ACT back, or with AGAIN makes it again. */
export function revertEdit(act, again) {
	return again ? Object.assign({}, act.redo, { again: true, undo: true }) : act.undo;
}

/** actOf on TASK with its outbox entry HELD drawn, for the phone, which asks for both in one call (Acts.kt). */
export function actNow(change, task, held, key, id) {
	return actOf(change, applyEntry(task, held, ""), key, id);
}

/** canRevert and revertEdit the same way: { can, edit }. */
export function revertNow(act, task, held, again) {
	return { can: canRevert(act, applyEntry(task, held, ""), again), edit: revertEdit(act, again) };
}

// The boards' own notes in the user's name.
export const BOARD_EVENT = /^(Handed to|Resumed with) (\S+) on (\S+) from June's board\.$/;

/** The key of what a task that asks is asking in DIALOG: its newest agent's entry, or the dispatcher's when it gave up, or "". */
function askingEntry(dialog, user) {
	for (let i = dialog.length - 1; i >= 0; i--) {
		const kind = dialogKind(dialog[i].who, user);
		if (kind === "agent" || kind === "dispatcher") return String(i);
	}
	return "";
}

/**
 * The keys of the user's words in DIALOG that no session has read yet, oldest first: one still being saved, and, while
 * the task is neither running nor done, those after the last entry by anyone else. The boards' own handoff and resume
 * notes, written in the user's name, are not words.
 */
function waitingEntries(dialog, user, state) {
	const out = [];
	for (let i = dialog.length - 1; i >= 0; i--) {
		if (dialogKind(dialog[i].who, user) !== "user" && !dialog[i].sending) break;
		if (!dialog[i].sending && (state === "WORK" || state === "DONE")) break;
		if (!BOARD_EVENT.test(String(dialog[i].text ?? "").trim())) out.unshift(String(i));
	}
	return out;
}

/**
 * Where the floor's composer sends (Jon, 2026-12-14: the conversation is the session's, with no choice of Dialog).
 * "say" types into a live session. "resume" saves the words and hands the task back, for a question or a session that
 * ended: the dispatcher types them into the worker's session if it is still open, else resumes it, and the question is
 * settled. "note" only keeps them with the task, when there is no session to answer or the task's state takes no
 * handoff. WHO is the clanker meant and HINT says what sending does, "" when it only speaks.
 */
function answerPlan(task, threads, agent) {
	const asked = task.asked !== undefined;
	const live = threads.some((t) => t.live);
	if (live && !asked) return { how: "say", who: "", hint: "" };
	const last = threads[0];
	const who = agent || last?.agent || "";
	const state = task.state ?? "";
	if ((threads.length > 0 || asked) && who && nextStates(state, task.protected === true).includes("AUTO")) {
		const host = task.host || last?.host || "";
		return { how: "resume", who, hint: `Sending hands the task back to ${agentName(who)}${host ? " on " + host : ""}.` };
	}
	if (live) return { how: "say", who: "", hint: "" };
	const hint = state === "AUTO" ? `Kept with the task; ${who || "its agent"} reads it when it starts.`
		: state === "DONE" ? "This task is done. What you write is kept with it, and nothing runs."
		: state === "WORK" ? "Its session has ended. What you write is kept with the task until it is handed on."
		: "Kept with the task for whoever starts it; nothing runs.";
	return { how: "note", who: "", hint };
}

export function taskDetail(task, user, today, now, pending, workers) {
	if (!task) return null;
	task = applyEntry(task, pending, user);
	const sessions = task.sessions ?? [];
	const agents = assignedAgents(task);
	const agent = agents[0] ?? "";
	const threads = taskThreads(workers, task);
	const facts = [];
	if (agent) facts.push(task.host ? `${agents.map(agentName).join(" or ")} on ${task.host}` : agents.map(agentName).join(" or "));
	if (task.scheduled) facts.push(`scheduled ${startOf(task.scheduled, today)}`);
	if (task.deadline) facts.push(`due ${startOf(task.deadline, today)}`);
	if (task.dependency && task.dependency.kind !== "ready") facts.push(`waits on ${task.dependency.reason ?? "a task"}`);
	if (task.review === "agent") facts.push("agent review");
	if (task.review === "none") facts.push("no review");
	return {
		key: task.key, id: task.id ?? "", revision: task.revision ?? "", title: task.title, state: task.state ?? "", project: task.project, file: task.file,
		// The file its project's page on the desk is for. A loose task (todo.org) or one from a feed has none.
		projectFile: task.project && /^(projects|areas|finance)\//.test(task.file ?? "") ? task.file : "",
		protected: task.protected === true, host: task.host ?? "", agent, starts: startsAt(task, today, now),
		next: nextStates(task.state ?? "", task.protected === true),
		renamable: task.protected !== true && RENAMABLE.includes(task.state ?? ""),
		// While an edit is on its way, the page shows it as made and takes no other.
		busy: task.pending === true,
		scheduled: pickerStart(task.scheduled, today), deadline: pickerStart(task.deadline, today),
		hasScheduled: Boolean(task.scheduled), hasDeadline: Boolean(task.deadline),
		scheduledLabel: stampLabel(task.scheduled, today, "scheduled"), deadlineLabel: stampLabel(task.deadline, today, "deadline"),
		repeats: /[.+]\+?\d+[hdwmy]/.test(String(task.scheduled ?? "")),
		path: (task.path ?? []).join(" / "), facts: facts.join(" · "), headline: task.headline?.text ?? "",
		asked: task.asked !== undefined, harness: harnessOf(taskAgent(task)), emacs: taskLink(task),
		// Every clanker the task names, in order (AGENTS); `agent` is the first, which a requeue hands it to.
		agents,
		askedAgo: task.asked !== undefined ? agoWords(stampMs(task.asked), now ?? Date.now()) : "",
		herdr: sessions.length ? sessions[sessions.length - 1] : null,
		// What its live session said when its latest turn ended (lastReply), for the sessions view to show and copy.
		reply: lastReply(workers, task, now),
		// Its sessions, to read each one's thread and answer a live one (taskThreads).
		threads,
		answer: answerPlan(task, threads, agent),
		ticketNo: ticketNo(task.key),
		dialog: (task.dialog ?? []).map((e, i) => ({ key: String(i), who: e.who || "note", kind: dialogKind(e.who, user), at: e.sending ? "sending…" : stampShort(e.at), when: stampMs(e.at), text: e.text, blocks: dialogBlocks(e.text) })),
		// The entry to lead with when the task asks the user, and the user's words still to be read; the rest is earlier.
		ask: task.asked !== undefined ? askingEntry(task.dialog ?? [], user) : "",
		waiting: waitingEntries(task.dialog ?? [], user, task.state ?? ""),
	};
}

/**
 * Where the daemon serves a media reference (heading.mjs mediaRefs) for this device: BASE, the hello's media path as a
 * URL, then the host that holds it ("any" when unknown; the daemon falls back to its own copy) and the path as one
 * segment (src/remote.ts). "" without a base.
 */
export function mediaUrl(base, host, path) {
	if (typeof base !== "string" || base === "" || typeof path !== "string" || path === "") return "";
	return base + (/^[\w.-]{1,64}$/.test(String(host ?? "")) ? host : "any") + "/" + encodeURIComponent(path);
}

/** A media reference as the preview opens it: Preview.qml's kinds, with video and audio played by the browser. */
export function mediaPreview(ref, url) {
	const kind = ref?.kind ?? mediaKind(ref?.path);
	return { kind: kind === "picture" || kind === "pdf" ? kind : kind === "video" || kind === "audio" ? kind : "file", url, name: ref?.name ?? "" };
}

/**
 * Kitty sends pixels without filenames. Compare only pictures already decoded for this terminal's reply strip.
 * Both clients reduce them to 32 × 32 ARGB pixels. Allow rounding during resampling, but reject a changed patch
 * even on a mostly blank screenshot. A tie, a missing candidate or two different tiles claiming one file is unsafe.
 */
export function terminalOriginals(tiles, strip) {
	// At most three levels RMS across RGB, with a separate limit on any one channel in a cell.
	const same = (a, b) => pictureError(a, b, 24) <= 9;
	if (!strip.length || strip.some(s => !s)) return tiles.map(() => -1);
	return eachOnce(tiles.map(tile => {
		const found = strip.findIndex(s => same(tile, s));
		return found < 0 || strip.some((s, i) => i > found && same(tile, s)) ? -1 : found;
	}));
}

/** The mean square difference of samples A and B, or infinite when their shapes or any channel in a cell differ too much. */
function pictureError(a, b, most) {
	if (Math.abs(a.aspect / b.aspect - 1) > 0.015) return Infinity;
	const x = a.pixels, y = b.pixels;
	if (x.length !== 1024 || y.length !== x.length) return Infinity;
	let error = 0;
	for (let j = 0; j < x.length; j++) {
		const p = x[j], q = y[j];
		for (let shift = 0; shift <= 24; shift += 8) {
			const d = ((p >>> shift) & 255) - ((q >>> shift) & 255);
			if (Math.abs(d) > most) return Infinity;
			error += d * d;
		}
	}
	return error / (x.length * 3);
}

/** MATCHES with every place more than one claims taken from them all. */
function eachOnce(matches) {
	return matches.map(i => matches.indexOf(i) === matches.lastIndexOf(i) ? i : -1);
}

/**
 * The place in a session's own PICTURES (threadPictures), sampled alike, of each of TILES, or -1; null for one that could
 * not be read. Claude's small copies are 160 or so pixels wide, and one measured 2.6 levels RMS from its original and 40
 * from the others (2026-12-31), so the nearest within 6 is it, unless another is nearly as near: a screenshot from before
 * a small change. While MORE pictures are still to come, only one within 3 is taken, since a nearer one may be among them.
 * Of two copies of one picture the first stands for both.
 */
export function sessionOriginals(tiles, pictures, more) {
	const twin = (i, j) => pictures[i].aspect === pictures[j].aspect && pictures[i].pixels.every((p, k) => p === pictures[j].pixels[k]);
	return eachOnce(tiles.map(tile => {
		const near = pictures.map((p, i) => ({ i, error: p ? pictureError(tile, p, 64) : Infinity })).filter(x => x.error <= (more ? 9 : 36)).sort((a, b) => a.error - b.error || a.i - b.i);
		const next = near.slice(1).find(x => !twin(near[0].i, x.i));
		return near.length === 0 || (next && next.error < 2 * near[0].error + 1) ? -1 : near[0].i;
	}));
}

/**
 * A link TARGET as the heading's file would follow it: a file: link relative to that file (file:data/..., file:./x,
 * file:../x) starts from DIR, the Org file's folder (the heading read's `dir`), so it opens as any other file link
 * does. Other links, absolute file links, and any link without a DIR are left as they are.
 */
export function fromHeadingFile(target, dir) {
	const t = String(target ?? "");
	const d = String(dir ?? "").replace(/\/+$/, "");
	if (d === "" || !t.startsWith("file:")) return t;
	const path = t.slice("file:".length);
	if (path === "" || path.startsWith("/") || path.startsWith("~")) return t;
	const parts = d.split("/");
	let rest = path;
	for (;;) {
		if (rest.startsWith("./")) rest = rest.slice(2);
		else if (rest.startsWith("../") && parts.length > 1 && parts[parts.length - 1] !== "~" && parts[parts.length - 1] !== "") { parts.pop(); rest = rest.slice(3); }
		else break;
	}
	return "file:" + parts.join("/") + "/" + rest;
}

const MEDIA_KINDS = {
	png: "picture", jpg: "picture", jpeg: "picture", gif: "picture", webp: "picture", svg: "picture",
	mp4: "video", m4v: "video", webm: "video", mov: "video", mkv: "video",
	mp3: "audio", m4a: "audio", ogg: "audio", opus: "audio", wav: "audio", flac: "audio",
	pdf: "pdf",
};

/** What a path's extension says it is: "picture", "video", "audio" or "pdf", or "" for anything else (src/media.ts MEDIA_TYPES). */
export function mediaKind(path) {
	const m = /\.([A-Za-z0-9]+)$/.exec(String(path ?? ""));
	return m ? MEDIA_KINDS[m[1].toLowerCase()] ?? "" : "";
}

/**
 * The media TEXT names, for the sheet to show beside it (Jon, 2026-12-14): Org file links, Markdown links and images,
 * and bare absolute or ~/ paths, each a picture, video, recording or PDF. A link relative to the heading's file starts
 * from DIR (fromHeadingFile); without DIR one is skipped. { path, kind, name } each, once, at most eight.
 */
/**
 * TEXT, an agent's words, cut into segments [{ text, media }] so each picture or file it names (mediaRefs) shows right
 * under the paragraph or list item that first names it, as screenshots sit in an email, rather than all at the end
 * (Jon, 2026-12-18). A cut falls only between top-level blocks, never inside a fence, a table, a quote or a nested list,
 * nor between an ordered list's items, whose numbering a cut would restart. The texts joined with "\n" are TEXT again;
 * a segment's media are those first named in it, eight in all at most.
 */
export function mediaSegments(text, dir) {
	const lines = String(text ?? "").split("\n");
	const out = [];
	const seen = {};
	let count = 0;
	let start = 0;
	let fence = false;
	let named = false;
	let ordered = false;
	const blank = (l) => l.trim() === "";
	const top = (l) => /^ ?\S/.test(l);
	const fenceLine = (l) => /^\s*(```|~~~)/.test(l);
	const itemLine = (l) => /^ ?([-*+]|\d+[.)])\s/.test(l);
	const orderedLine = (l) => /^ ?\d+[.)]\s/.test(l);
	const kind = (l) => (/^\s*\|/.test(l) ? "table" : /^\s{0,3}>/.test(l) ? "quote" : "");
	const fresh = (l) => mediaRefs(l, dir).some((r) => !seen[r.path]);
	const cut = (end) => {
		const part = lines.slice(start, end + 1).join("\n");
		const media = [];
		for (const r of mediaRefs(part, dir)) {
			if (seen[r.path] || count >= 8) continue;
			seen[r.path] = true;
			count += 1;
			media.push(r);
		}
		out.push({ text: part, media });
		start = end + 1;
		named = false;
	};
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i];
		if (fenceLine(l)) fence = !fence;
		if (!fence && top(l) && !blank(l)) ordered = orderedLine(l);
		if (!named && fresh(l)) named = true;
		if (!named || fence || i === lines.length - 1) continue;
		const next = lines[i + 1];
		const boundary = blank(next) || (top(next) && (itemLine(next) || /^#{1,6}\s/.test(next) || fenceLine(next) || (kind(next) !== kind(l) && kind(next) !== "")));
		if (!boundary) continue;
		let j = i + 1;
		while (j < lines.length && blank(lines[j])) j++;
		// Nothing but blank lines left, an indented line (a nested list or a loose item's next paragraph), or the next
		// item of an ordered list: no cut here.
		if (j === lines.length || !top(lines[j]) || (ordered && orderedLine(lines[j]))) continue;
		if (kind(l) !== "" && kind(lines[j]) === kind(l) && j === i + 1) continue;
		cut(j - 1);
	}
	if (start < lines.length) cut(lines.length - 1);
	return out;
}

export function mediaRefs(text, dir) {
	const s = String(text ?? "");
	const out = [];
	const seen = {};
	const add = (raw) => {
		let p = String(raw).replace(/^file:(\/\/(?=\/))?/, "").replace(/::.*$/, "");
		if (p === "" || /^[a-z][a-z0-9+.-]*:/i.test(p)) return;
		if (!p.startsWith("/") && !p.startsWith("~/")) {
			if (!dir) return;
			p = fromHeadingFile("file:" + p, dir).slice("file:".length);
			if (!p.startsWith("/") && !p.startsWith("~/")) return;
		}
		const kind = mediaKind(p);
		if (kind === "" || seen[p] || out.length >= 8) return;
		seen[p] = true;
		out.push({ path: p, kind, name: p.slice(p.lastIndexOf("/") + 1) });
	};
	const each = (re, take) => { let m; while ((m = re.exec(s)) !== null) take(m); };
	each(/\[\[([^\]\n]+)\](?:\[[^\]\n]*\])?\]/g, (m) => { if (/^(file:|\/|~\/|\.\.?\/)/.test(m[1])) add(m[1]); });
	each(/\[[^\]\n]*\]\(([^)\s]+)\)/g, (m) => add(m[1]));
	each(/(^|[\s(`'"=<])((?:~\/|\/)[^\s`'"<>()[\]]+)/g, (m) => add(m[2].replace(/[.,;:!?]+$/, "")));
	return out;
}

/**
 * The media the session's last reply names (WORKER's said, mediaRefs from its folder), for the terminal page's strip
 * of thumbnails (Jon, 2026-12-19), and a key that changes when a later reply names other media, so a strip put away
 * stays away only until then. No media, no key.
 */
export function saidMedia(worker) {
	const text = worker?.said?.text;
	if (typeof text !== "string" || text === "") return { key: "", refs: [] };
	const refs = mediaRefs(text, typeof worker.cwd === "string" && worker.cwd !== "" ? worker.cwd : undefined);
	return { key: refs.length ? `${worker.said.at ?? ""}|${refs.map((r) => r.path).join("|")}` : "", refs };
}

/**
 * The picture, video, recording or PDF a tap at AT lands on in TEXT, a line of the terminal (soft-wrapped rows joined),
 * as mediaRefs gives one; null when the tap is not on one. The path runs between spaces, quotes and brackets, so a
 * Markdown link's target, an Org link's file: and a bare path all count; sentence punctuation after it does not. A
 * relative path starts from DIR, the terminal's folder; without DIR it is not one.
 */
export function mediaAt(text, at, dir) {
	const s = String(text ?? "");
	const stop = /[\s<>"'`()[\]{}|]/;
	if (!(at >= 0 && at < s.length) || stop.test(s[at])) return null;
	let a = at;
	let b = at + 1;
	while (a > 0 && !stop.test(s[a - 1])) a--;
	while (b < s.length && !stop.test(s[b])) b++;
	let word = s.slice(a, b).replace(/[.,;:!?]+$/, "").replace(/^file:(\/\/(?=\/))?/, "").replace(/:\d+(?::\d+)?$/, "");
	if (word === "" || mediaKind(word) === "" || /^[a-z][a-z0-9+.-]*:/i.test(word)) return null;
	if (!word.startsWith("/") && !word.startsWith("~/")) {
		const d = String(dir ?? "").replace(/\/+$/, "");
		if (d === "") return null;
		word = fromHeadingFile("file:" + word, d).slice("file:".length);
		if (!word.startsWith("/") && !word.startsWith("~/")) word = d + "/" + word;
	}
	return { path: word, kind: mediaKind(word), name: word.slice(word.lastIndexOf("/") + 1) };
}
