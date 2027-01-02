// The agenda and the agents, for June's clients (see "Agents and projects" in docs/interfaces.org). Emacs computes the
// agenda by Org's own rules (org/agenda/june-agenda.el); hc reports the agents. Both are read-only here: edits go through
// org-edit. A board is computed on request, and kept fresh while a client subscribes.
import { states, type TaskState } from "./task-states.ts";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, renameSync, statSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { accountsConfig, parseAccountsOrg, sharedQuotas, status as accountStatus, type Quota, type SlotStatus } from "./accounts.ts";
import { type Config, protectedOf, shortHostname } from "./config.ts";
import type { Logger } from "./runtime.ts";
import { type OrgEngine, OrgWorkerDown } from "./org-worker.ts";
import { accountBatteries, type AccountBattery, agyLaunchModel, assignClankers, boardQuota, computeStanding, dispatchActive, harnessBatteries, impliedHost, ownersOf, parseAgySettings, readClankers, type ClankerBattery, type Standing } from "./clankers.ts";
import { activeRunsByTask, statsByAgent } from "./runs.ts";
import { type AgentSummary, Herdr, type Run, runProcess } from "./tools/herdr.ts";
import { answerable, permissionAsk } from "./answer.ts";
import { SAID_AGENTS, type Limit, type Said } from "./said.ts";
import { type Suggest, suggestionKey, wantsSuggestion } from "./suggest.ts";
import { orgTime } from "./tools/org.ts";
import { HARNESS_ALIASES, HARNESSES, LAUNCHABLE_HARNESSES } from "../shared/harnesses.mjs";
import { applyLiveOverlay, EMPTY_LIVE_OVERLAY, type LiveOverlay } from "./live.ts";

const REPO = dirname(import.meta.dirname);

/** The first moment after `now` whose date in `zone` (local time when unset) is a later day. */
export function nextMidnight(now: number, zone?: string): number {
	const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
	const today = day.format(now);
	// Days run 23 to 25 hours across clock changes; search the next 26 to the millisecond.
	let low = now, high = now + 26 * 3_600_000;
	while (high - low > 1) {
		const mid = Math.floor((low + high) / 2);
		if (day.format(mid) === today) low = mid;
		else high = mid;
	}
	return high;
}

/** A directory's device and inode, or undefined when it cannot be read. */
function identity(dir: string): string | undefined {
	try {
		const s = statSync(dir);
		return `${s.dev}:${s.ino}`;
	} catch {
		return undefined;
	}
}

/** An entry of what was said about a task, a LOGBOOK line: who wrote it (Jon, Agent, June, Dispatcher), the Org timestamp it carries, and what it says. */
export type DialogEntry = { who: string; at?: string; text: string };

/** One Org heading. `file` is relative to the Org root; `key` is id:UUID, else FILE::*Outline/Path/Title. */
export type Task = {
	key: string;
	id?: string;
	file: string;
	line: number;
	level: number;
	title: string;
	state?: string;
	priority?: string;
	tags: string[];
	/** The headings above it. */
	path: string[];
	/** The file's #+TITLE, else its category. */
	project: string;
	scheduled?: string;
	scheduledAt?: number;
	deadline?: string;
	closed?: string;
	/** For AUTO, who runs it and where, as the dispatcher will resolve them; else the drawer's HOST and AGENT. */
	host?: string;
	agent?: string;
	/** Why the dispatcher cannot run it as it stands. */
	problem?: string;
	depends?: string[];
	/** Who reviews it at LOOK, as the dispatcher reads REVIEW (inherited from the file too): jon, agent, or none. */
	review?: string;
	/** The phase of its independent review loop (REVIEW_PHASE): review, fixes, human, or escalated; gone once accepted. */
	reviewPhase?: string;
	/** When it was put to the user: a LOOK with a question or a problem for them (ASKED). */
	asked?: string;
	/** In WORK only while an agent is at it: the state it had, and will again (LIVE_FROM, src/live.ts). */
	liveFrom?: string;
	/** The subtree's SHA256 when the board was made, which a title edit must still match. */
	revision?: string;
	/** Its file is one another program rebuilds (org.protected), where the boards only set TODO or DONE. */
	protected?: true;
	/** For an independent review task, the ID of the development task it reviews (REVIEW_PARENT). */
	reviewParent?: string;
	/** The task has an independent development and review loop under way (REVIEW_PHASE). */
	devReview?: true;
	/** Its sessions get no suggestions: SUGGEST is no, or it repeats without SUGGEST: yes (src/suggest.ts). */
	noSuggestion?: true;
	/** For AUTO with DEPENDS, the dispatcher's verdict: ready, waiting, or blocked, with the task it waits on. */
	dependency?: { kind: string; reason?: string };
	/** The worker's last one-line report, the state it was written for, and when (epoch ms). */
	headline?: { text: string; state?: string; at?: number };
	sessions: string[];
	dialog?: DialogEntry[];
};

/** One line of Org's agenda on a day: `type` is Org's (scheduled, past-scheduled, deadline, upcoming-deadline, timestamp, block, sexp). */
export type AgendaEntry = { task: string; type: string; time?: string; at?: number; extra?: string; date?: string };

/** One agenda file under the Org root, whether or not it currently holds open tasks. */
export type AgendaFile = { file: string; title: string; area: Area; changed?: number; protected?: true };

export type Agenda = {
	generatedAt: number;
	today: string;
	/** Scheduled items and deadlines from before today that are still open. */
	overdue: AgendaEntry[];
	/** Today first, then the following days. */
	days: { date: string; entries: AgendaEntry[] }[];
	tasks: Record<string, Task>;
	counts: Partial<Record<TaskState, number>>;
	/** How the phone reminds from this agenda: the local "HH:MM" a deadline without a time reminds at, or null. */
	reminders?: { dateOnly: string | null; zone?: string };
	/** Each file holding open tasks, with its area (areaOf), its counts and when it last changed (epoch ms), most open first. */
	projects: { file: string; title: string; area: Area; counts: Partial<Record<TaskState, number>>; changed?: number }[];
	/** All agenda files (for picking a destination when creating a task or browsing dormant projects), most recently changed first. */
	files?: AgendaFile[];
};

/** Where an Org file sits, for the desk's projects lens: a project or owner file under projects/, an area or finance file, todo.org. */
export type Area = "projects" | "areas" | "finance" | "todo" | "other";

/** FILE's area, from its path under the Org root. */
export function areaOf(file: string): Area {
	const top = file.split("/")[0];
	if (file === "todo.org") return "todo";
	return top === "projects" || top === "areas" || top === "finance" ? top : "other";
}

export type Worker = AgentSummary & { /** The Org task it works on, by key. */ taskKey?: string };

/**
 * Something that needs the user, most urgent first: 1, a worker blocked on a permission or question dialog, which
 * only Herdr can answer; 2, a task newly in LOOK for them, until they have seen it: a question or a problem put to
 * them (ASKED), or work ready for their review. HOLD is never a need: it means the task waits on something outside,
 * and the user has done what they can. LOOK that agents are reviewing is not theirs yet.
 */
export type Need = { level: 1 | 2; kind: "blocked" | "asks" | "review"; task?: string; worker?: { host: string; terminal: string }; since?: number };

export type Agents = {
	services?: import("./services.ts").Service[];
	fleet?: import("./fleet.ts").Fleet;
	generatedAt: number;
	/** How the user signs what they say about a task, so clients quote the others. */
	user: string;
	hosts: Host[];
	workers: Worker[];
	needs: Need[];
	/** AUTO tasks by start time, soonest first. */
	queued: string[];
	/** Tasks in LOOK that agents are reviewing: open independent reviews, the development tasks they review, and standing (REVIEW agent) reviews the dispatcher has yet to start or advance. */
	reviewing: string[];
	/** Tasks a worker reported on in the last day, newest first, apart from those in needs. */
	recent: string[];
	/** Tasks the user snoozed off needs you, soonest to wake first: each comes back at its SCHEDULED time, or sooner
	 * with a new report or question. */
	snoozed: string[];
	/** Every task the lists above name. */
	tasks: Record<string, Task>;
	/** Who a task can be handed to from the boards, and where by default (the dispatch config). */
	dispatch?: { hosts: string[]; host?: string; agents: string[] };
	/** Named agents from clankers/, with live busy state and provider battery. */
	roster?: Standing[];
	/** Each harness with a login and its battery, for a raw session on any host: the same accounts are on every host. */
	harnesses?: { harness: string; battery: ClankerBattery }[];
	/** Every signed-in account of each harness with its own level, for the crew sheet; NEXT marks the one a new session would spend. */
	accounts?: { harness: string; accounts: AccountBattery[] }[];
	/** Folders to offer when starting a session (startPlaces). */
	places?: string[];
};

/**
 * Folders to offer when starting one, as ~/ paths: where sessions work now, the busiest first, then each checkout under
 * ~/src/OWNER/REPO here. Home is always offered beside them, so it is not one.
 */
export function startPlaces(workers: readonly { cwd?: string }[], home = homedir(), limit = 40): string[] {
	const tilde = (dir: string) => (dir === home ? "~" : dir.startsWith(home + "/") ? "~" + dir.slice(home.length) : dir);
	const count = new Map<string, number>();
	for (const w of workers) if (w.cwd && w.cwd !== home) count.set(tilde(w.cwd), (count.get(tilde(w.cwd)) ?? 0) + 1);
	const working = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([d]) => d);
	const dirs = (path: string) => { try { return readdirSync(path, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith(".")).map((d) => d.name).sort(); } catch { return []; } };
	const checkouts = dirs(join(home, "src")).flatMap((owner) => dirs(join(home, "src", owner)).map((repo) => `~/src/${owner}/${repo}`));
	return [...new Set([...working, ...checkouts])].slice(0, limit);
}

/**
 * A host work goes to: whether hc answered, its load when it could be read, and each harness a raw session there would
 * run with the quota it would spend, for the host's own launch model where the host pins one (agy).
 */
export type Host = { host: string; ok: boolean; error?: string; load?: Load; /** For a host out of reach, when it last answered while the daemon ran. */ seenAt?: number; harnesses?: { harness: string; battery: ClankerBattery }[] };

/**
 * CPU busy since the last look, in percent (none on the first); system memory in use and in all, in GiB; and any
 * available GPU utilisation (percent) and VRAM in use and in all (GiB). Rounded, so a board does not change for every
 * flicker: CPU and GPU to 5%, memory and VRAM to a tenth. Unavailable readings are omitted rather than zero.
 */
export type Load = { cpu?: number; mem: number; memTotal: number; gpu?: number; vram?: number; vramTotal?: number };

/** The CPU counters of /proc/stat's first line: all time, and idle time (idle and iowait). */
export type CpuSample = { total: number; idle: number };

/** A host's load from its /proc/stat, /proc/meminfo, and any GPU probe lines, CPU against PREV, its earlier sample. */
export function parseLoad(text: string, prev?: CpuSample): { sample?: CpuSample; load?: Load } {
	const cpu = /^cpu\s+(.+)$/m.exec(text)?.[1]?.trim().split(/\s+/).map(Number);
	const kb = (name: string) => Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(text)?.[1]);
	const total = kb("MemTotal");
	const available = kb("MemAvailable");
	const sample = cpu && cpu.length >= 4 && cpu.every(Number.isFinite) ? { total: cpu.slice(0, 8).reduce((a, b) => a + b, 0), idle: cpu[3]! + (cpu[4] ?? 0) } : undefined;
	if (!Number.isFinite(total) || !Number.isFinite(available) || total <= 0) return { ...(sample ? { sample } : {}) };
	const gib = (k: number) => Math.round(k / 1024 / 1024 * 10) / 10;
	const nonNeg = (raw: string | undefined): number | undefined => {
		const s = raw?.trim() ?? "";
		if (!/^\d+(?:\.\d+)?$/.test(s)) return undefined;
		const n = Number(s);
		return Number.isFinite(n) ? n : undefined;
	};
	let gpuMax: number | undefined;
	let vramUsedBytes = 0;
	let vramTotalBytes = 0;
	for (const line of text.split("\n")) {
		const m = /^(GpuNvidia|GpuDrm):\s*(.*)$/.exec(line);
		if (!m) continue;
		const parts = m[2]!.split(",");
		if (parts.length !== 3) continue;
		const u = nonNeg(parts[0]);
		if (u !== undefined && u <= 100) gpuMax = gpuMax === undefined ? u : Math.max(gpuMax, u);
		const used = nonNeg(parts[1]);
		const cap = nonNeg(parts[2]);
		if (used !== undefined && cap !== undefined && cap > 0) {
			const scale = m[1] === "GpuNvidia" ? 1024 * 1024 : 1;
			vramUsedBytes += used * scale;
			vramTotalBytes += cap * scale;
		}
	}
	const vramTotal = vramTotalBytes > 0 ? Math.round(vramTotalBytes / 1024 / 1024 / 1024 * 10) / 10 : 0;
	const vram = vramTotal > 0 ? Math.round(vramUsedBytes / 1024 / 1024 / 1024 * 10) / 10 : undefined;
	const spent = sample && prev && sample.total > prev.total ? 1 - (sample.idle - prev.idle) / (sample.total - prev.total) : undefined;
	const load: Load = {
		...(spent !== undefined ? { cpu: Math.max(0, Math.min(100, Math.round(spent * 20) * 5)) } : {}),
		mem: gib(total - available),
		memTotal: gib(total),
		...(gpuMax !== undefined ? { gpu: Math.max(0, Math.min(100, Math.round(gpuMax / 5) * 5)) } : {}),
		...(vram !== undefined && vramTotal > 0 ? { vram, vramTotal } : {}),
	};
	return { ...(sample ? { sample } : {}), load };
}

/** The JSON june-agenda.el prints, before it is shaped for clients. */
type Raw = { today: string; days: { date: string; entries: AgendaEntry[] }[]; tasks: Record<string, any>; files?: { file: string; fileTitle?: string | null; category?: string | null }[] };

/** Days the agenda covers from today: the boards show the week, the phone's widget and reminders all of them. */
export const AGENDA_DAYS = 14;

/** The argv that runs the export: this checkout's Emacs Lisp, system zone data, and `env` for tests. */
export function exportArgv(listFile: string, env: Record<string, string> = {}): string[] {
	const zones = process.env.TZDIR ?? (existsSync("/usr/share/zoneinfo") ? undefined : "/etc/zoneinfo");
	const vars = { ...(zones ? { TZDIR: zones } : {}), ...env };
	return ["env", ...Object.entries(vars).map(([k, v]) => `${k}=${v}`), "emacs", "-Q", "--batch",
		"-l", join(REPO, "org/dispatch/org-dispatch.el"), "-l", join(REPO, "org/agenda/june-agenda.el"), "-f", "june-agenda-export", listFile, String(AGENDA_DAYS)];
}

/** Run the export and shape it. The JSON is the last line; Org may log before it. */
export async function loadAgenda(listFile: string, root: string, run: Run = runProcess, env?: Record<string, string>, now = Date.now(), org?: OrgEngine): Promise<Agenda> {
	// June's long-running Emacs keeps the files read and each file's day entries; a one-off Emacs when it is down.
	let out: string | undefined;
	if (org) {
		try {
			out = await org.agenda(listFile, AGENDA_DAYS);
		} catch (error) {
			if (!(error instanceof OrgWorkerDown)) throw error;
		}
	}
	out ??= await run(exportArgv(listFile, env), 120_000);
	const last = out.trimEnd().split("\n").pop() ?? "";
	const changed = (file: string) => { try { return statSync(file).mtimeMs; } catch { return undefined; } };
	return shapeAgenda(JSON.parse(last) as Raw, root, now, changed);
}

const compact = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null && v !== undefined)) as T;

export function shapeAgenda(raw: Raw, root: string, now = Date.now(), changed: (file: string) => number | undefined = () => undefined): Agenda {
	// Without an ID, a task is named by its file and outline path, which edits elsewhere in the file leave alone; the
	// export's FILE::LINE keys are mapped to those. A repeated path in one file takes its line as well.
	const tasks: Record<string, Task> = {};
	const keys = new Map<string, string>();
	for (const [key, t] of Object.entries(raw.tasks)) {
		const task = shapeTask(key, t, root);
		if (tasks[task.key] !== undefined) task.key = `${task.key}::${task.line}`;
		tasks[task.key] = task;
		keys.set(key, task.key);
	}
	const entry = (e: AgendaEntry) => compact({ ...e, task: keys.get(e.task) ?? e.task });
	const [first, ...rest] = raw.days;
	const later = new Set(rest.map((day) => day.date));
	const overdue: AgendaEntry[] = [];
	const today: AgendaEntry[] = [];
	for (const item of (first?.entries ?? []).map(entry)) {
		const past = item.date !== undefined && item.date < raw.today;
		// Org carries anything SCHEDULED forward, but a heading without a state is an event that has been, not work.
		if (item.type === "past-scheduled" || (item.type === "deadline" && past)) {
			if (tasks[item.task]?.state !== undefined) overdue.push(item);
		}
		// A deadline coming up this week is shown on its own day, not also as today's warning.
		else if (!(item.type === "upcoming-deadline" && item.date !== undefined && later.has(item.date))) today.push(item);
	}
	// As Org's agenda sorts a day: timed items first, by time; the rest keep the agenda files' order.
	const byTime = (entries: AgendaEntry[]) => entries.map((e, i) => ({ e, i })).sort((a, b) => (a.e.time ?? "99").localeCompare(b.e.time ?? "99") || a.i - b.i).map(({ e }) => e);
	const days = [{ date: first?.date ?? raw.today, entries: byTime(today) }, ...rest.map((day) => ({ date: day.date, entries: byTime(day.entries.map(entry)) }))];
	const counts: Agenda["counts"] = {};
	const files = new Map<string, Agenda["projects"][number]>();
	for (const task of Object.values(tasks)) {
		if (task.state === undefined) continue;
		const state = task.state as keyof Agenda["counts"];
		counts[state] = (counts[state] ?? 0) + 1;
		const when = files.has(task.file) ? undefined : changed(join(root, task.file));
		const project: Agenda["projects"][number] = files.get(task.file) ?? { file: task.file, title: task.project, area: areaOf(task.file), counts: {}, ...(when !== undefined ? { changed: when } : {}) };
		project.counts[state] = (project.counts[state] ?? 0) + 1;
		files.set(task.file, project);
	}
	const open = (p: Agenda["projects"][number]) => (states.open as TaskState[]).reduce((n, s) => n + (p.counts[s] ?? 0), 0);
	const projects = [...files.values()].filter((p) => open(p) > 0).sort((a, b) => open(b) - open(a) || a.title.localeCompare(b.title));
	const allFiles: AgendaFile[] | undefined = Array.isArray(raw.files)
		? raw.files.map((f) => {
			const rel = relative(root, f.file);
			const when = files.get(rel)?.changed ?? changed(join(root, rel));
			return compact({ file: rel, title: f.fileTitle ?? f.category ?? rel, area: areaOf(rel), changed: when });
		}).sort((a, b) => (b.changed ?? 0) - (a.changed ?? 0) || a.title.localeCompare(b.title))
		: undefined;
	return { generatedAt: now, today: raw.today, overdue, days, tasks, counts, projects, ...(allFiles ? { files: allFiles } : {}) };
}

/** How the boards name a task without an ID: its file and outline path. */
export function outlineKey(file: string, path: readonly string[], title: string): string {
	return `${file}::*${[...path, title].join("/")}`;
}

function shapeTask(key: string, t: any, root: string): Task {
	const file = relative(root, t.file);
	const at = Number(t.headlineAt);
	return compact({
		key: key.startsWith("id:") ? key : outlineKey(file, t.path ?? [], t.title),
		id: t.id ?? undefined,
		file,
		line: t.line,
		level: t.level,
		title: t.title,
		state: t.state ?? undefined,
		priority: t.priority ?? undefined,
		tags: t.tags ?? [],
		path: t.path ?? [],
		project: t.fileTitle ?? t.category ?? file,
		scheduled: t.scheduled ?? undefined,
		scheduledAt: Number.isFinite(t.scheduledAt) ? t.scheduledAt : undefined,
		deadline: t.deadline ?? undefined,
		closed: t.closed ?? undefined,
		host: t.host ?? undefined,
		agent: t.agent ?? undefined,
		problem: t.problem ?? undefined,
		depends: t.depends ? String(t.depends).split(/\s+/).filter(Boolean) : undefined,
		review: t.review ?? undefined,
		reviewPhase: t.reviewPhase ?? undefined,
		asked: t.asked ?? undefined,
		liveFrom: t.liveFrom ?? undefined,
		revision: t.revision ?? undefined,
		reviewParent: t.reviewParent ?? undefined,
		devReview: t.devReview === true ? true : undefined,
		noSuggestion: t.noSuggestion === true ? true : undefined,
		dependency: t.dependency ? compact({ kind: t.dependency.kind, reason: t.dependency.reason ?? undefined }) : undefined,
		headline: t.headline ? compact({ text: t.headline, state: t.headlineState ?? undefined, at: Number.isFinite(at) && at > 0 ? Math.round(at * 1000) : undefined }) : undefined,
		sessions: t.sessions ?? [],
		dialog: t.dialog ? parseDialog(t.dialog) : undefined,
	});
}

/** What was said, as the agenda export gives it: lines `- Who [timestamp]: text`, oldest first (indented continuation lines, which older records had, join the entry above). */
export function parseDialog(text: string): DialogEntry[] {
	const entries: DialogEntry[] = [];
	for (const line of text.split("\n")) {
		const start = /^- ([A-Z][\w-]*(?: [A-Z][\w-]*)?) (\[[^\]]+\])(?:\s*:)?\s?(.*)$/.exec(line);
		if (start) entries.push({ who: start[1]!, at: start[2]!, text: start[3]!.replace(/^:\s*/, "") });
		else if (line.startsWith("- ")) entries.push({ who: "", text: line.slice(2) });
		else if (entries.length > 0 && line.trim() !== "") entries.at(-1)!.text += `\n${line.trim()}`;
	}
	return entries;
}

const DAY = 86_400_000;

/** A line of box rules, as every harness draws above and below its input box. */
const RULE = /^\s*[─━]{8,}\s*$/;
/** A harness's own narration: Claude's ● and Codex's • at the start of a line, but not its tool calls, summaries or Claude's feedback survey. */
const SAID = /^[●•] (?!(?:[A-Z][\w-]*\(|Ran |Read |Edited |Explored |Called |Searched |Updated |Waited |Wrote |Listed |Fetched |Added |Deleted |How is Claude doing))/;

/** A tool call's output, which every harness hangs under its call on a branch: Claude's ⎿, Codex's └ and the like. */
const BRANCH = /^\s*[⎿└├│╰]/;

/**
 * What a session's screen says of its work: LINE, its latest narration (Claude's ● or Codex's • paragraph, joined and
 * cut to a sentence's length), and TAIL, the last lines above its input box. A bulleted line with a branch under it
 * is a tool call, whatever its words (Claude heads a command with its description), not narration. Pi and other harnesses mark no
 * narration, so they give a tail only. Control characters are dropped; nothing here is parsed further.
 */
export function narration(screen: string, tailLines = 4): { line?: string; tail: string[] } {
	const lines = screen.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "").split("\n").map((l) => l.replace(/\s+$/, ""));
	// The input box and its status lines: from the last rule, up through the chrome drawn with it (rules, blank lines,
	// the prompt, a border ending in a box edge, a right-aligned hint).
	const chrome = (l: string) => RULE.test(l) || l.trim() === "" || /^\s*[❯>]/.test(l) || /[─╮╯│]\s*$/.test(l) || /^\s{20,}\S/.test(l);
	let cut = lines.length;
	for (let i = lines.length - 1; i >= 0; i--) if (RULE.test(lines[i]!)) { cut = i; break; }
	while (cut < lines.length && cut > 0 && chrome(lines[cut - 1]!)) cut--;
	const body = lines.slice(0, cut);
	const tail = body.filter((l) => l.trim() !== "").slice(-tailLines).map((l) => (l.length > 200 ? `${l.slice(0, 199)}…` : l));
	let line: string | undefined;
	for (let i = body.length - 1; i >= 0; i--) {
		if (!SAID.test(body[i]!)) continue;
		const parts = [body[i]!.slice(2).trim()];
		let j = i + 1;
		for (; j < body.length && /^ {2}\S/.test(body[j]!) && !/^ {2}[-•*] /.test(body[j]!) && !BRANCH.test(body[j]!); j++) parts.push(body[j]!.trim());
		if (j < body.length && BRANCH.test(body[j]!)) continue;
		const text = parts.join(" ").replace(/\s+/g, " ");
		line = text.length > 240 ? `${text.slice(0, 239)}…` : text;
		break;
	}
	return { ...(line ? { line } : {}), tail };
}

/**
 * Each session's task, by the herdr: links anywhere in tasks, :SESSIONS: drawers included. One session can be linked from several tasks, as a
 * person's session that worked one thread and then another is: the one in progress is its task, then one still open,
 * then a closed one, so a working session is never shown on a task already done. Of several as good, the one reported on
 * last, which is the one it was last at.
 */
export function sessionTasks(agenda: Pick<Agenda, "tasks">): Map<string, Task> {
	const rank = (t: Task) => (t.state === "WORK" ? 0 : t.state !== undefined && (states.open as string[]).includes(t.state) ? 1 : 2);
	const later = (a: Task, b: Task) => rank(a) < rank(b) || (rank(a) === rank(b) && (a.headline?.at ?? 0) > (b.headline?.at ?? 0));
	const bySession = new Map<string, Task>();
	for (const task of Object.values(agenda.tasks)) {
		for (const link of task.sessions) {
			const session = /:((?:[0-9a-f-]{36}|ses_[0-9A-Za-z]{20,40}))/.exec(link)?.[1];
			const held = session ? bySession.get(session) : undefined;
			if (session && (held === undefined || later(task, held))) bySession.set(session, task);
		}
	}
	return bySession;
}

/**
 * Join live workers to their Org tasks and rank what needs the user. `seen` holds the review marks already seen
 * (reviewKey); a task in LOOK is a need until its mark is seen. `snoozed` holds the marks the user snoozed: such a
 * task stays off needs you until its SCHEDULED time, then comes back even if seen. A new report or question makes a
 * new mark, so it wakes at once.
 */
export function shapeAgents(input: { workers: AgentSummary[]; hosts: Agents["hosts"]; agenda: Agenda; seen: ReadonlySet<string>; snoozed?: ReadonlySet<string>; now?: number; user?: string }): Agents {
	const { agenda, seen } = input;
	const snoozedMarks = input.snoozed ?? new Set<string>();
	const now = input.now ?? Date.now();
	const byId = new Map<string, Task>();
	const bySession = sessionTasks(agenda);
	for (const task of Object.values(agenda.tasks)) if (task.id) byId.set(task.id, task);
	const workers: Worker[] = input.workers.map((w) => {
		const task = (w.task ? byId.get(w.task) : undefined) ?? (w.session ? bySession.get(w.session) : undefined);
		return task ? { ...w, taskKey: task.key } : { ...w };
	});
	const needs: Need[] = [];
	for (const w of workers) if (w.status === "blocked") needs.push({ level: 1, kind: "blocked", worker: { host: w.host, terminal: w.terminal }, ...(w.taskKey ? { task: w.taskKey } : {}) });
	const tasks = Object.values(agenda.tasks);
	// A development task is under agent review while a review of it is still open; the review task itself is June's to advance.
	const underReview = new Set(tasks.filter((t) => t.reviewParent && t.state !== "DONE").map((t) => t.reviewParent!));
	const standing = (t: Task) => t.review === "agent" && [undefined, "review", "fixes"].includes(t.reviewPhase);
	const reviewing = tasks.filter((t) => t.state === "LOOK" && t.asked === undefined &&
		(t.reviewParent !== undefined || (t.id !== undefined && underReview.has(t.id)) || standing(t))).map((t) => t.key);
	const agentReview = new Set(reviewing);
	// A task whose session is working again is not waiting on the user, however it was answered: in June, or straight in
	// the session's terminal (Jon, 2026-12-10). Its review or question comes back if the session stops with it unchanged.
	const atWork = new Set(workers.filter((w) => w.status === "working" && w.taskKey).map((w) => w.taskKey!));
	const start = (task: Task) => task.scheduledAt ?? (task.scheduled ? orgTime(task.scheduled) : undefined) ?? 0;
	const snoozed: Task[] = [];
	for (const task of tasks) {
		if (atWork.has(task.key)) continue;
		// The dispatcher's one HOLD for the user is a review that could not start for certain (HOLD with ASKED).
		const theirs = task.state === "LOOK" ? !agentReview.has(task.key) : task.state === "HOLD" && task.asked !== undefined;
		if (!theirs) continue;
		const mark = reviewKey(task);
		const need: Need = { level: 2, kind: task.asked !== undefined ? "asks" : "review", task: task.key, ...since(task) };
		if (snoozedMarks.has(mark)) {
			const until = start(task);
			if (until > now) snoozed.push(task);
			else needs.push(until > 0 ? { ...need, since: until } : need);
		} else if (!seen.has(mark)) needs.push(need);
	}
	needs.sort((a, b) => a.level - b.level || (b.since ?? 0) - (a.since ?? 0));
	const needed = new Set(needs.map((n) => n.task).filter(Boolean));
	const snoozedKeys = snoozed.sort((a, b) => start(a) - start(b)).map((t) => t.key);
	const queued = tasks.filter((t) => t.state === "AUTO").sort((a, b) => start(a) - start(b)).map((t) => t.key);
	const recent = tasks
		.filter((t) => t.headline?.at !== undefined && now - t.headline.at < DAY && !needed.has(t.key) && !atWork.has(t.key) && states.reportable.includes(t.state ?? ""))
		.sort((a, b) => b.headline!.at! - a.headline!.at!)
		.map((t) => t.key);
	const named = new Set([...workers.map((w) => w.taskKey), ...needed, ...queued, ...reviewing, ...recent, ...snoozedKeys].filter((k): k is string => k !== undefined));
	return { generatedAt: now, user: input.user ?? "", hosts: input.hosts, workers, needs, queued, reviewing, recent, snoozed: snoozedKeys, tasks: Object.fromEntries([...named].map((k) => [k, agenda.tasks[k]!])) };
}

function since(task: Task): { since?: number } {
	return task.headline?.at !== undefined && task.headline.state === task.state ? { since: task.headline.at } : {};
}

/** The mark that says the user has seen a task's review: a new report, a new question or a new trip to LOOK makes a new one. */
export function reviewKey(task: Task): string {
	return `${task.key}@${task.headline?.state === "LOOK" ? (task.headline.at ?? "") : ""}${task.asked ? `@${task.asked}` : ""}`;
}

/** Whether a task's review or question is the user's: what needs you lists, and what snooze applies to. */
export function snoozable(task: Task): boolean {
	return task.state === "LOOK" || (task.state === "HOLD" && task.asked !== undefined);
}

/** A turn that ended longer ago than this gets no suggestion. */
export const SUGGEST_FRESH_MS = 12 * 60 * 60 * 1000;

/** June settles a session left resting this long on her own. */
export const SETTLE_RESTED_MS = 3 * DAY;
/** And a dispatched one this long after its task was DONE and it came to rest, so a follow-up has time. */
export const SETTLE_DONE_MS = 15 * 60_000;

/** A session rests while its agent is idle or done: neither at work nor waiting on a dialog. */
export function resting(worker: Pick<AgentSummary, "status">): boolean {
	return worker.status === "idle" || worker.status === "done";
}

/** Whether a session can be opened again after its terminal closes: it has a saved session its harness resumes. */
export function resumable(worker: Pick<AgentSummary, "agent" | "session">): boolean {
	const harness = HARNESS_ALIASES[worker.agent] ?? worker.agent;
	return worker.session !== undefined && (HARNESSES as Record<string, { dispatch?: { resume?: unknown } }>)[harness]?.dispatch?.resume !== undefined;
}

/**
 * When the work of a session the dispatcher started was finished (epoch ms): the latest CLOSED among the tasks that
 * link it. Undefined unless that is certain: its terminal is the dispatcher's own, the task it was started for links
 * it, and every task linking it is DONE with a CLOSED that gives a time. Org drops the seconds, so a minute counts from its end.
 */
function finishedAt(worker: Worker, tasks: Record<string, Task>, zone?: string): number | undefined {
	if (!worker.ownTerminal) return undefined;
	const linked = Object.values(tasks).filter((t) => t.state !== undefined && t.sessions.some((link) => link.includes(`:${worker.session}`)));
	if (!linked.some((t) => t.id === worker.task)) return undefined;
	let latest = 0;
	for (const task of linked) {
		const closed = task.state === "DONE" && task.closed !== undefined && / \d{1,2}:\d{2}\]$/.test(task.closed) ? orgTime(task.closed, zone) : undefined;
		if (closed === undefined) return undefined;
		latest = Math.max(latest, closed + 60_000);
	}
	return latest;
}

/**
 * Resting sessions June settles on her own, and why: one the dispatcher started, SETTLE_DONE_MS after the later of its
 * work being DONE (finishedAt) and its coming to rest; and any left resting SETTLE_RESTED_MS, the user's own included.
 * Only one she can resume, so closing its terminal loses nothing. ZONE is the one Org's stamps are in.
 */
export function dueToSettle(workers: readonly Worker[], tasks: Record<string, Task>, now = Date.now(), zone?: string): { worker: Worker; reason: "done" | "rested" }[] {
	const due: { worker: Worker; reason: "done" | "rested" }[] = [];
	for (const worker of workers) {
		if (!resting(worker) || worker.changedAt === undefined || !resumable(worker) || waitsForReset(worker, now)) continue;
		const finished = finishedAt(worker, tasks, zone);
		if (finished !== undefined && now - Math.max(finished, worker.changedAt) >= SETTLE_DONE_MS) due.push({ worker, reason: "done" });
		else if (now - worker.changedAt >= SETTLE_RESTED_MS) due.push({ worker, reason: "rested" });
	}
	return due;
}

/** How long after its account's limit resets a session is resumed, so the reset has surely happened. */
export const RESUME_AFTER_MS = 2 * 60_000;
/** How long after a reset a session waiting on it is still resumed; one found later stays as it is. */
export const RESUME_WINDOW_MS = 12 * 3_600_000;
/** What a session resumed after its limit reset is told. */
export const RESUME_PROMPT = "Your usage limit has reset. Continue where you stopped.";
const RESUMES = new Set(["claude", "codex"]);

/** Whether WORKER rests on its account's usage limit, to be resumed once it resets (or is due now). */
export function waitsForReset(worker: Worker, now = Date.now()): boolean {
	const until = worker.limit?.until;
	return until !== undefined && resting(worker) && worker.dispatched !== true && RESUMES.has(worker.agent) && now < until + RESUME_AFTER_MS + RESUME_WINDOW_MS;
}

/**
 * Sessions the user started by hand that stopped on their account's usage limit and are due to go on (Jon,
 * 2026-12-18): resting since, their latest turn still that limit, its reset two minutes past and under twelve hours
 * ago. The dispatcher carries its own runs to another account, so those are left to it.
 */
export function dueToResume(workers: readonly Worker[], now = Date.now()): Worker[] {
	return workers.filter((w) => waitsForReset(w, now) && now >= w.limit!.until! + RESUME_AFTER_MS);
}

/** Review marks the user has seen, kept in the state directory so every device agrees. */
export class Seen {
	readonly #file: string;
	#marks: Set<string> | undefined;

	constructor(file: string) {
		this.#file = file;
	}

	/** Whether marks were ever saved; before then, every current review counts as seen, so nothing old floods in. */
	get started(): boolean {
		return this.#load() !== undefined;
	}

	marks(): ReadonlySet<string> {
		return this.#load() ?? new Set();
	}

	add(marks: Iterable<string>): void {
		this.#save([...new Set([...(this.#load() ?? []), ...marks])]);
	}

	remove(marks: Iterable<string>): void {
		const held = this.#load();
		const gone = new Set(marks);
		if (held && [...held].some((m) => gone.has(m))) this.#save([...held].filter((m) => !gone.has(m)));
	}

	/** Keep only marks for reviews still open, so the file does not grow without end. */
	prune(open: ReadonlySet<string>): void {
		const marks = this.#load();
		if (marks && [...marks].some((m) => !open.has(m))) this.#save([...marks].filter((m) => open.has(m)));
	}

	#save(marks: string[]): void {
		const tmp = `${this.#file}.tmp`;
		writeFileSync(tmp, `${JSON.stringify(marks)}\n`, { mode: 0o600 });
		renameSync(tmp, this.#file);
		this.#marks = new Set(marks);
	}

	#load(): Set<string> | undefined {
		if (this.#marks === undefined && existsSync(this.#file)) {
			try {
				this.#marks = new Set(JSON.parse(readFileSync(this.#file, "utf8")));
			} catch {
				this.#marks = new Set();
			}
		}
		return this.#marks;
	}
}

/**
 * Whether Org's SCHEDULED (`<2026-12-19 Sat 09:00>`) is still the one a snooze wrote for WHEN ("YYYY-MM-DD" or
 * "YYYY-MM-DD HH:MM"): the same day and time, and no repeat, so a date the user set since is never cleared.
 */
export function snoozeWrote(scheduled: string | undefined, when: string): boolean {
	const m = /^<(\d{4}-\d\d-\d\d) [^ >]+(?: (\d\d:\d\d))?>$/.exec(scheduled ?? "");
	return m !== null && m[1] === when.slice(0, 10) && (m[2] ?? "") === when.slice(11, 16);
}

/** The SCHEDULED each snooze wrote, by task key, so it can be cleared when the snooze ends. */
class SnoozeDates {
	readonly #file: string;
	#dates: Record<string, string> | undefined;

	constructor(file: string) {
		this.#file = file;
	}

	all(): Readonly<Record<string, string>> {
		if (this.#dates === undefined) {
			try {
				this.#dates = existsSync(this.#file) ? JSON.parse(readFileSync(this.#file, "utf8")) as Record<string, string> : {};
			} catch {
				this.#dates = {};
			}
		}
		return this.#dates!;
	}

	set(key: string, when: string | undefined): void {
		const next = { ...this.all() };
		if (when === undefined) {
			if (!(key in next)) return;
			delete next[key];
		} else next[key] = when;
		const tmp = `${this.#file}.tmp`;
		writeFileSync(tmp, `${JSON.stringify(next)}\n`, { mode: 0o600 });
		renameSync(tmp, this.#file);
		this.#dates = next;
	}
}

export type BoardsOptions = {
	services?: {
		rows(): import("./services.ts").Service[];
		fleet?(): import("./fleet.ts").Fleet | undefined;
		refresh(hosts: Host[], changed: () => void): Promise<void>;
	};
	config: Config;
	seenFile: string;
	/** Where snoozed review marks are kept; beside seenFile by default. */
	snoozedFile?: string;
	/** Whether June settles resting sessions on her own (dueToSettle); on unless false. */
	autoSettle?: boolean;
	/** Whether June resumes a hand-started session once its account's limit resets (dueToResume); on unless false. */
	autoResume?: boolean;
	/**
	 * Clears a task's SCHEDULED once its snooze has ended (woken, its time passed, or the task left LOOK) and the date is
	 * still the one the snooze wrote: a snooze's date lasts only while it sleeps. Without it, dates stay.
	 */
	clearSchedule?: (task: Task) => Promise<unknown>;
	log: Logger;
	herdr?: Herdr;
	run?: Run;
	/** Extra environment for the Emacs export, for tests. */
	env?: Record<string, string>;
	/** June's long-running Emacs, which reads the agenda when it is up. */
	org?: OrgEngine;
	/** Guesses what the user will say next to a session whose turn ended (src/suggest.ts); without it, no suggestions. */
	suggest?: Suggest;
	/** How often the agents are checked while a client subscribes. */
	agentsMs?: number;
	/** How often the agenda is recomputed while a client subscribes, beside file changes. */
	agendaMs?: number;
	/** Paths for reading ROSTER.org, ACCOUNTS.org, config.json's accounts and cached quota.json. */
	dataDir?: string;
	stateDir?: string;
	configFile?: string;
	/** Hostname for matching local roster cards; defaults to this host. */
	here?: string;
};

type Held<T> = { value: T; revision: string; at: number };

/**
 * The two boards. Each is computed once at a time; while any client subscribes, the agenda follows changes to the
 * agenda files and the agents are checked every `agentsMs`, and listeners hear of a new revision.
 */
export class Boards {
	readonly #o: Required<Omit<BoardsOptions, "services" | "env" | "herdr" | "org" | "dataDir" | "stateDir" | "configFile" | "here" | "snoozedFile" | "autoSettle" | "autoResume" | "clearSchedule" | "suggest">> & {
		env?: Record<string, string>;
		herdr: Herdr;
		org?: OrgEngine;
		dataDir?: string;
		stateDir?: string;
		configFile?: string;
		here: string;
		clearSchedule?: (task: Task) => Promise<unknown>;
		suggest?: Suggest;
		services?: BoardsOptions["services"];
	};
	readonly #seen: Seen;
	readonly #snoozed: Seen;
	readonly #snoozeDates: SnoozeDates;
	readonly #autoSettle: boolean;
	/** When the automatic settle last tried each session, by host/terminal/session, so a failure waits an hour. */
	readonly #settleTried = new Map<string, number>();
	#settling = false;
	readonly #autoResume: boolean;
	/** When each limit was last acted on, by host/terminal/limit time: resumed once, or a failure tried again in half an hour. */
	readonly #resumeTried = new Map<string, number>();
	#resuming = false;
	readonly #listeners = new Set<() => void>();
	#rawAgenda?: Held<Agenda>;
	#liveOverlay: LiveOverlay = EMPTY_LIVE_OVERLAY;
	#agenda?: Held<Agenda>;
	#agents?: Held<Agents>;
	#workers?: { workers: AgentSummary[]; hosts: Agents["hosts"] };
	/** When each host last answered, so one out of reach can say since when. */
	#upAt = new Map<string, number>();
	/** Each host's last CPU counters and when they were read, so its load is CPU spent since the last look. */
	#cpu = new Map<string, CpuSample & { at: number }>();
	/** Each host's agy accounts' pinned models (parseAgySettings), read at most once a minute; undefined when unread. */
	#agy = new Map<string, { at: number; settings?: Record<string, string | null> }>();
	/** Each live session's last reply by host/terminal, and the status change it was read at (src/said.ts). */
	#said = new Map<string, { stamp: string; said?: Said; limit?: Limit }>();
	/** Each resting session's suggestion by host/terminal, for the turn KEY it answers (suggestionKey); no TEXT when none came. */
	#suggestions = new Map<string, { key: string; texts?: string[] }>();
	#suggesting = false;
	#roster?: { logins: SlotStatus[]; quotas: Quota[] };
	#agendaRun?: Promise<Held<Agenda>>;
	#workersRun?: Promise<void>;
	#subscribers = 0;
	/** Those watching the agenda alone, such as phone pushes, which need no agents polled. */
	#agendaWatchers = 0;
	#timers: ReturnType<typeof setInterval>[] = [];
	#agentTimers: ReturnType<typeof setInterval>[] = [];
	#watchers: FSWatcher[] = [];
	/** Each watched directory's device and inode when its watcher started, or undefined when it was missing. */
	#watchedDirs = new Map<string, string | undefined>();
	#clankersWatch?: FSWatcher;
	#debounce?: ReturnType<typeof setTimeout>;
	#dayTimer?: ReturnType<typeof setTimeout>;
	#clankersDebounce?: ReturnType<typeof setTimeout>;
	/** When the agenda files were first watched in the current subscription. */
	#watchedSince?: number;
	/** Bumped whenever agenda watching starts or stops, so work queued for one watch never runs in the next or after it. */
	#agendaGeneration = 0;

	constructor(options: BoardsOptions) {
		this.#o = { run: runProcess, agentsMs: 15_000, agendaMs: 600_000, herdr: new Herdr(options.config.herdr), here: shortHostname(), ...options };
		this.#seen = new Seen(options.seenFile);
		this.#snoozed = new Seen(options.snoozedFile ?? join(dirname(options.seenFile), "snoozed.json"));
		this.#snoozeDates = new SnoozeDates(join(dirname(options.snoozedFile ?? options.seenFile), "snoozed-dates.json"));
		this.#autoSettle = options.autoSettle !== false;
		this.#autoResume = options.autoResume !== false;
	}

	revisions(): { agenda?: string; agents?: string } {
		return { ...(this.#agenda ? { agenda: this.#agenda.revision } : {}), ...(this.#agents ? { agents: this.#agents.revision } : {}) };
	}

	onChange(listener: () => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	/** The agenda, recomputed unless it is under `maxAgeMs` old or was computed while its files were watched. */
	async agenda(maxAgeMs = 30_000): Promise<Held<Agenda>> {
		const held = this.#agenda;
		const watched = this.#watchedSince !== undefined && held !== undefined && held.at >= this.#watchedSince;
		if (held && (watched || Date.now() - held.at < maxAgeMs)) return held;
		return this.#refreshAgenda();
	}

	/** The raw disk agenda before the in-memory LiveTags overlay. */
	async rawAgenda(maxAgeMs = 30_000): Promise<Held<Agenda>> {
		await this.agenda(maxAgeMs);
		return this.#rawAgenda!;
	}

	/** The raw disk task for KEY before the in-memory LiveTags overlay, or undefined if absent. */
	diskTask(key: string): Task | undefined {
		return this.#rawAgenda?.value.tasks[key];
	}

	/** Replace the in-memory LiveTags overlay and recompute overlaid boards immediately. */
	setLiveOverlay(overlay: LiveOverlay): void {
		this.#liveOverlay = overlay;
		if (this.#rawAgenda) this.#recompute();
	}

	/** The herdr-core client the boards read agents through, for starting sessions from them. */
	get herdr(): Herdr {
		return this.#o.herdr;
	}

	/** The agents, with hc checked again once they are `maxAgeMs` old; a subscription checks every `agentsMs`. */
	async agents(maxAgeMs = 20_000): Promise<Held<Agents>> {
		await this.agenda();
		if (!this.#agents || !this.#workers || Date.now() - this.#agents.at >= maxAgeMs) await this.#refreshWorkers();
		return this.#agents!;
	}

	/** Recompute the agenda now, after an edit, rather than wait for the file watch. An export already running may
	 * have read the file before the edit, so this waits for it and starts another. */
	async refresh(): Promise<void> {
		await this.#agendaRun?.catch(() => {});
		await this.#refreshAgenda().catch(() => {});
	}

	/** Recompute the agents board now after ROSTER.org changed. */
	async refreshClankers(): Promise<void> {
		if (!this.#workers) await this.#refreshWorkers().catch(() => {});
		else {
			await this.#loadAccountState().catch(() => {});
			this.#recompute();
		}
	}

	/** Mark reviews seen, by task key; answers with the agents board they change. */
	async seen(keys: readonly string[]): Promise<Held<Agents>> {
		const agenda = (await this.agenda()).value;
		const marks = keys.map((k) => agenda.tasks[k]).filter((t): t is Task => t !== undefined && snoozable(t)).map(reviewKey);
		if (marks.length > 0) {
			this.#seen.add(marks);
			// Seeing a task that woke from a snooze ends that snooze; one still asleep stays so.
			const now = Date.now();
			const woke = keys.map((k) => agenda.tasks[k]).filter((t): t is Task => t !== undefined && snoozable(t) && !((t.scheduledAt ?? 0) > now)).map(reviewKey);
			if (woke.length > 0) this.#snoozed.remove(woke);
			this.#recompute();
		}
		return this.agents();
	}

	/**
	 * Snooze task KEY off needs you, once its SCHEDULED time has been written (the caller writes it), or wake it with
	 * ON false. Answers with the agents board, the agenda read again so the new time is in it.
	 */
	async snooze(key: string, on: boolean, until?: string): Promise<Held<Agents>> {
		await this.refresh();
		const task = (await this.agenda()).value.tasks[key];
		if (task === undefined) throw new Error("That task is no longer on the agenda; the board will catch up");
		if (on) {
			if (!snoozable(task)) throw new Error("Only a task in LOOK, or a question on HOLD, is snoozed");
			this.#snoozed.add([reviewKey(task)]);
			if (until !== undefined) this.#snoozeDates.set(key, until);
		} else {
			this.#snoozed.remove([reviewKey(task)]);
			this.#snoozeDates.set(key, undefined);
		}
		this.#recompute();
		return this.agents();
	}

	/**
	 * Snoozes that have ended: woken by a new report or question, past their time, or their task gone from LOOK (or its
	 * question answered). Each one's SCHEDULED goes, if it is still the snooze's.
	 */
	#endSnoozes(agenda: Agenda, now = Date.now()): void {
		for (const [key, when] of Object.entries(this.#snoozeDates.all())) {
			const task = agenda.tasks[key];
			if (task !== undefined && snoozable(task) && this.#snoozed.marks().has(reviewKey(task)) && (task.scheduledAt ?? 0) > now) continue;
			this.#snoozeDates.set(key, undefined);
			const clear = this.#o.clearSchedule;
			if (task === undefined || clear === undefined || !snoozeWrote(task.scheduled, when)) continue;
			this.#o.log.info("snooze_ended", { key, scheduled: task.scheduled ?? "", state: task.state });
			clear(task).catch((error: unknown) => this.#o.log.warn("snooze_clear_failed", { key, error: error instanceof Error ? error.message : String(error) }));
		}
	}

	/** Whether task KEY is snoozed now, at its current mark. */
	isSnoozed(task: Task): boolean {
		return this.#snoozed.marks().has(reviewKey(task));
	}

	/**
	 * Settle the session in HOST's TERMINAL: close the terminal of an agent at rest. Its saved session stays, found by
	 * search and its task's link, and resumed from there. A working or blocked one is refused, checked just before,
	 * unless ANY: the user was told what it was doing and ends it all the same.
	 */
	async settle(host: string, terminal: string, any = false): Promise<Held<Agents>> {
		if (!(await this.#settleOne(host, terminal, "user", undefined, any))) throw new Error(`${host}/${terminal} is already closed`);
		await this.#refreshWorkers();
		return this.agents();
	}

	/** With SEEN, June's own settle: only while it is still the session she saw, at rest since the same moment. */
	async #settleOne(host: string, terminal: string, reason: string, seen?: Worker, any = false): Promise<boolean> {
		const herdr = this.#o.herdr;
		const live = await herdr.terminal(host, terminal);
		if (live === undefined || live.state !== "live") return false;
		if (seen !== undefined && (live.status_ms !== seen.changedAt || (live.labels?.["org.session"] !== undefined && live.labels["org.session"] !== seen.session))) return false;
		const status = live.status?.state;
		if (live.status?.app === "june") throw new Error(`${host}/${terminal} is June's own terminal client`);
		if (status !== "idle" && status !== "done" && !(any && (status === "working" || status === "blocked"))) throw new Error(`${host}/${terminal} is ${status ?? "not an agent"}; only a resting session is settled`);
		await herdr.kill(host, terminal);
		this.#o.log.info("session_settled", { host, terminal, reason, ...(live.labels?.["org.session"] ? { session: live.labels["org.session"] } : {}) });
		return true;
	}

	/**
	 * Resume what dueToResume names, each checked again just before: still live, still resting, the same session, not
	 * June's own client. It is told RESUME_PROMPT, once per limit; a failed one is tried again in half an hour.
	 */
	async #resumeDue(): Promise<void> {
		if (!this.#autoResume || this.#resuming || !this.#agents) return;
		this.#resuming = true;
		try {
			await Promise.resolve();
			const herdr = this.#o.herdr;
			for (const worker of dueToResume(this.#agents.value.workers)) {
				const key = `${worker.host}/${worker.terminal}/${worker.limit!.at}`;
				const tried = this.#resumeTried.get(key);
				if (tried !== undefined && (tried === Infinity || Date.now() - tried < 1_800_000)) continue;
				this.#resumeTried.set(key, Date.now());
				try {
					const live = await herdr.terminal(worker.host, worker.terminal);
					const status = live?.status?.state;
					if (live === undefined || live.state !== "live" || (status !== "idle" && status !== "done") || live.status?.app === "june") { this.#resumeTried.set(key, Infinity); continue; }
					if (worker.session !== undefined && live.labels?.["org.session"] !== undefined && live.labels["org.session"] !== worker.session) { this.#resumeTried.set(key, Infinity); continue; }
					await herdr.say(worker.host, worker.terminal, RESUME_PROMPT);
					this.#resumeTried.set(key, Infinity);
					this.#o.log.info("session_resumed", { host: worker.host, terminal: worker.terminal, agent: worker.agent, limitAt: worker.limit!.at, until: worker.limit!.until, ...(worker.session ? { session: worker.session } : {}) });
				} catch (error) {
					this.#o.log.warn("session_resume_failed", { host: worker.host, terminal: worker.terminal, error: (error as Error).message.slice(0, 200) });
				}
			}
		} finally {
			this.#resuming = false;
		}
	}

	/**
	 * Guess the next message for each resting session that wants one and has none for its latest turn, one at a time,
	 * from its last reply and its recent thread. Turns older than SUGGEST_FRESH_MS get none, so a restart wakes no backlog.
	 */
	async #suggestDue(): Promise<void> {
		const suggest = this.#o.suggest;
		if (!suggest || this.#suggesting || !this.#agents) return;
		this.#suggesting = true;
		try {
			await Promise.resolve();
			const agents = this.#agents.value;
			const live = new Set(agents.workers.map((w) => `${w.host}/${w.terminal}`));
			for (const key of this.#suggestions.keys()) if (!live.has(key)) this.#suggestions.delete(key);
			const tasks = this.#agenda?.value.tasks ?? agents.tasks;
			const user = this.#o.config.user.name ?? "the user";
			for (const worker of agents.workers) {
				const task = worker.taskKey ? tasks[worker.taskKey] : undefined;
				const at = worker.said?.at;
				const model = worker.said?.model;
				// Only the model that did the turn guesses; a session whose model is not known gets none.
				if (!wantsSuggestion(worker, task) || at === undefined || model === undefined || Date.now() - at > SUGGEST_FRESH_MS) continue;
				const slot = `${worker.host}/${worker.terminal}`;
				const key = suggestionKey(worker);
				if (this.#suggestions.get(slot)?.key === key) continue;
				this.#suggestions.set(slot, { key });
				try {
					const thread = await this.#o.herdr.thread(worker.host, worker.agent, worker.session, worker.pid).catch(() => undefined);
					const texts = await suggest({ user, ...(task ? { task: task.title } : {}), items: thread?.items ?? [], said: worker.said!.text, model });
					if (this.#suggestions.get(slot)?.key !== key) continue;
					this.#suggestions.set(slot, { key, texts });
					this.#o.log.info("suggestion_made", { host: worker.host, terminal: worker.terminal, agent: worker.agent, model, offered: texts.length > 0, count: texts.length, chars: texts.join("").length });
					if (texts.length > 0) this.#recompute();
				} catch (error) {
					this.#o.log.warn("suggestion_failed", { host: worker.host, terminal: worker.terminal, error: (error as Error).message.slice(0, 200) });
				}
			}
		} finally {
			this.#suggesting = false;
		}
	}

	/**
	 * What the user could say to a session now, when he asks (Jon, 2026-12-30): the live one at HOST and TERMINAL, or an
	 * ended one by AGENT and SESSION. The model that did its last turn writes them; else, or when it fails, FALLBACK. None of SEEN.
	 */
	async suggestFor(target: { host: string; terminal?: string; agent?: string; session?: string }, seen: readonly string[], fallback?: string): Promise<string[]> {
		const suggest = this.#o.suggest;
		if (!suggest) throw new Error("June has no model to write suggestions with");
		const agents = (await this.agents()).value;
		const worker = target.terminal === undefined ? undefined : agents.workers.find((w) => w.host === target.host && w.terminal === target.terminal);
		const agent = worker?.agent ?? target.agent, session = worker?.session ?? target.session;
		if (!worker && (target.terminal !== undefined || agent === undefined || session === undefined)) throw new Error("That session is no longer running there");
		const working = worker?.status === "working";
		const said = working ? "" : worker?.said?.text ?? "";
		const thread = await this.#o.herdr.thread(target.host, agent!, session, worker?.pid).catch(() => undefined);
		const items = thread?.items ?? [];
		if (!said && !items.some((i) => i.kind === "you" || i.kind === "said")) return [];
		const task = worker?.taskKey ? (this.#agenda?.value.tasks ?? agents.tasks)[worker.taskKey] : undefined;
		const models = [...new Set([worker?.said?.model, fallback].filter((m): m is string => m !== undefined))];
		const passed = new Set(seen.map((t) => t.toLowerCase()));
		let failure: Error | undefined;
		for (const model of models) {
			const started = Date.now();
			try {
				const texts = (await suggest({ user: this.#o.config.user.name ?? "the user", ...(task ? { task: task.title } : {}), items, said, model, asked: { seen, working } }, AbortSignal.timeout(30_000))).filter((t) => !passed.has(t.toLowerCase()));
				this.#o.log.info("suggestions_asked", { host: target.host, terminal: target.terminal, agent, model, count: texts.length, again: seen.length > 0, working, ms: Date.now() - started });
				return texts;
			} catch (error) {
				failure = error as Error;
				this.#o.log.warn("suggestion_failed", { host: target.host, terminal: target.terminal, model, error: failure.message.slice(0, 200) });
			}
		}
		throw failure ?? new Error("June has no model to write suggestions with");
	}

	/** Settle what dueToSettle names, one at a time, each checked again just before; then look at the agents again. */
	async #settleDue(): Promise<void> {
		if (!this.#autoSettle || this.#settling || !this.#agents) return;
		this.#settling = true;
		let settled = 0;
		try {
			await Promise.resolve();
			const agents = this.#agents.value;
			const agenda = this.#agenda?.value.tasks ?? agents.tasks;
			for (const { worker, reason } of dueToSettle(agents.workers, agenda, Date.now(), this.#o.config.topology?.zone)) {
				const key = `${worker.host}/${worker.terminal}/${worker.session}`;
				if (Date.now() - (this.#settleTried.get(key) ?? 0) < 3_600_000) continue;
				this.#settleTried.set(key, Date.now());
				try {
					if (await this.#settleOne(worker.host, worker.terminal, reason, worker)) settled++;
				} catch (error) {
					this.#o.log.warn("session_settle_failed", { host: worker.host, terminal: worker.terminal, reason, error: (error as Error).message.slice(0, 200) });
				}
			}
		} finally {
			this.#settling = false;
		}
		if (settled > 0) await this.#refreshWorkers().catch(() => {});
	}

	/** Keep both boards fresh until the returned function is called. */
	subscribe(): () => void {
		if (this.#subscribers++ === 0) {
			this.#startAgents();
			this.#startAgenda();
		}
		let done = false;
		return () => {
			if (done) return;
			done = true;
			if (--this.#subscribers === 0) {
				this.#stopAgents();
				if (this.#agendaWatchers === 0) this.#stopAgenda();
			}
		};
	}

	/** Keep the agenda alone fresh, following its files, until the returned function is called: for phone pushes. */
	watchAgenda(): () => void {
		if (this.#agendaWatchers++ === 0 && this.#subscribers === 0) this.#startAgenda();
		let done = false;
		return () => {
			if (done) return;
			done = true;
			if (--this.#agendaWatchers === 0 && this.#subscribers === 0) this.#stopAgenda();
		};
	}

	stop(): void {
		this.#subscribers = 0;
		this.#agendaWatchers = 0;
		this.#stopAgents();
		this.#stopAgenda();
	}

	#startAgenda(): void {
		if (this.#watchedSince !== undefined) return;
		this.#watchedSince = Date.now();
		this.#agendaGeneration++;
		// Files may have changed while nothing watched them, after an export still running began reading.
		void this.#refreshWatched();
		this.#timers.push(setInterval(() => void this.#refreshAgenda().catch(() => {}), this.#o.agendaMs));
		this.#watch();
		this.#nextDay();
	}

	#startAgents(): void {
		this.#agentTimers.push(setInterval(() => void this.#refreshWorkers().catch(() => {}), this.#o.agentsMs));
		if (this.#o.dataDir && !this.#clankersWatch) {
			try {
				// ACCOUNTS.org, and any clanker's card or folder; not the clankers' own MEMORY.org.
				this.#clankersWatch = watch(this.#o.dataDir, { recursive: true }, (_event, name) => {
					const file = name?.toString() ?? "";
					if (file === "ACCOUNTS.org" || file === "HOSTS.org" || (file.startsWith("clankers") && !file.endsWith("MEMORY.org") && !file.endsWith(".june-tmp"))) {
						clearTimeout(this.#clankersDebounce);
						this.#clankersDebounce = setTimeout(() => void this.refreshClankers().catch(() => {}), 500);
					}
				});
			} catch {}
		}
	}

	#stopAgents(): void {
		for (const timer of this.#agentTimers) clearInterval(timer);
		this.#agentTimers = [];
		this.#clankersWatch?.close();
		this.#clankersWatch = undefined;
		clearTimeout(this.#clankersDebounce);
	}

	#stopAgenda(): void {
		this.#watchedSince = undefined;
		this.#agendaGeneration++;
		for (const timer of this.#timers) clearInterval(timer);
		for (const watcher of this.#watchers) watcher.close();
		clearTimeout(this.#debounce);
		clearTimeout(this.#dayTimer);
		this.#timers = [];
		this.#watchers = [];
	}

	/** The agenda files the list names, or undefined while it cannot be read. */
	#listed(): Set<string> | undefined {
		try {
			return new Set(readFileSync(this.#o.config.org.agendaFiles, "utf8").split("\n").map((l) => l.trim()).filter(Boolean));
		} catch {
			return undefined;
		}
	}

	/** Watch each agenda file's directory, and the list's, since editors and Syncthing replace files rather than write them.
	 * Every directory between them and the Org root is watched too, and the parent of the topmost, so a directory on the
	 * way renamed, replaced or created is watched again at once. */
	#watch(): void {
		const list = this.#o.config.org.agendaFiles;
		const root = resolve(this.#o.config.org.root);
		const under = root.endsWith("/") ? root : `${root}/`;
		const files = this.#listed() ?? new Set<string>();
		const dirs = new Set([...files].map((f) => dirname(f)));
		dirs.add(dirname(list));
		const way = new Set<string>();
		for (let dir of dirs) {
			way.add(dir);
			for (let up = dirname(dir); dir.startsWith(under) && up !== dir; up = dirname(dir)) way.add((dir = up));
		}
		// Every directory on the way, since one can be replaced while the agenda files' own directories are moved back into it.
		this.#watchedDirs = new Map([...way].map((dir) => [dir, identity(dir)]));
		for (const dir of new Set([...way, ...[...way].map((d) => dirname(d))])) {
			try {
				this.#watchers.push(watch(dir, (_event, name) => {
					const path = name ? join(dir, name.toString()) : "";
					if (path === list) this.#rewatch(files);
					else if (way.has(path)) this.#rewatchMoved();
					if (path === list || files.has(path) || way.has(path)) this.#soon();
				}));
			} catch (error) {
				if (dirs.has(dir)) this.#o.log.warn("agenda_watch_failed", { dir, error: (error as Error).message });
			}
		}
	}

	/** Refresh just after midnight where the agenda is read, since its days change though no file does. */
	#nextDay(generation = this.#agendaGeneration): void {
		const now = Date.now();
		let midnight: number;
		try {
			midnight = nextMidnight(now, this.#o.config.topology?.zone);
		} catch {
			midnight = nextMidnight(now); // a zone this Node does not know
		}
		this.#dayTimer = setTimeout(() => {
			if (generation !== this.#agendaGeneration) return;
			void this.#refreshWatched();
			this.#nextDay(generation);
		}, midnight - now + 1_000);
	}

	#unwatch(): void {
		for (const watcher of this.#watchers) watcher.close();
		this.#watchers = [];
	}

	/** When the list names other files, watch theirs instead. The dispatcher writes the list only when it changes, so nothing else would. */
	#rewatch(files: Set<string>): void {
		if (this.#watchedSince === undefined) return;
		const next = this.#listed();
		if (!next || (next.size === files.size && [...next].every((f) => files.has(f)))) return;
		this.#unwatch();
		this.#watch();
	}

	/** Watch again when a watched directory is no longer the one its watcher follows: renamed away, replaced, or created
	 * after watching began. Every refresh checks too, so a change no parent reported is caught by the next poll. */
	#rewatchMoved(): boolean {
		if (this.#watchedSince === undefined) return false;
		for (const [dir, was] of this.#watchedDirs) {
			if (identity(dir) !== was) {
				this.#unwatch();
				this.#watch();
				return true;
			}
		}
		return false;
	}

	/** An export already running may have read a file before the change that woke this, so start a fresh one after it. */
	#soon(): void {
		clearTimeout(this.#debounce);
		this.#debounce = setTimeout(() => void this.#refreshWatched(), 2_000);
	}

	/** Start an export after any in flight, unless watching stopped or started again meanwhile. */
	async #refreshWatched(): Promise<void> {
		const generation = this.#agendaGeneration;
		await this.#agendaRun?.catch(() => {});
		if (generation === this.#agendaGeneration) await this.#refreshAgenda().catch(() => {});
	}

	#refreshAgenda(): Promise<Held<Agenda>> {
		return (this.#agendaRun ??= (async () => {
			try {
				const value = await loadAgenda(this.#o.config.org.agendaFiles, this.#o.config.org.root, this.#o.run, this.#o.env, Date.now(), this.#o.org);
				const protectedFiles = new Set(protectedOf(this.#o.config.org));
				const zone = this.#o.config.topology?.zone;
				const cards = this.#o.dataDir ? readClankers(this.#o.dataDir) : [];
				const allowed = this.#o.config.dispatch.hosts;
				const okHost = (h: string | undefined) => (h && (allowed.length === 0 || allowed.includes(h)) ? h : undefined);
				for (const task of Object.values(value.tasks)) {
					// A clanker works on its card's host, and an unassigned task in an owned file runs where its owner works.
					const harnessTagged = task.tags.some((t) => (LAUNCHABLE_HARNESSES as readonly string[]).includes(t));
					const host = task.host
						?? okHost(impliedHost(cards, (task.agent ?? "").split(/\s+/)))
						?? (!task.agent && !harnessTagged ? okHost(ownersOf(cards, join(this.#o.config.org.root, task.file))[0]?.host) : undefined);
					if (host) task.host = host;
					if (protectedFiles.has(task.file)) task.protected = true;
					if (task.scheduled && task.scheduledAt === undefined) task.scheduledAt = orgTime(task.scheduled, zone);
				}
				for (const f of value.files ?? []) {
					if (protectedFiles.has(f.file)) f.protected = true;
				}
				value.reminders = {
					dateOnly: this.#o.config.reminders ? this.#o.config.reminders.dateOnly : "09:00",
					...(zone ? { zone } : {}),
				};
				// A watcher left on a moved directory would miss edits until the next poll; recover now, and read again.
				if (this.#rewatchMoved()) this.#soon();
				const before = this.revisions();
				this.#rawAgenda = hold(value, this.#rawAgenda);
				this.#recompute(before);
				return this.#agenda!;
			} catch (error) {
				this.#o.log.warn("agenda_failed", { error: (error as Error).message.slice(0, 500) });
				if (this.#agenda) return this.#agenda;
				throw error;
			} finally {
				this.#agendaRun = undefined;
			}
		})());
	}

	#refreshWorkers(): Promise<void> {
		return (this.#workersRun ??= (async () => {
			try {
				const herdr = this.#o.herdr;
				const results = await Promise.all(herdr.hosts().map(async (host) => {
					try {
						const [found, load] = await Promise.all([herdr.agents(host), this.#load(host).catch(() => undefined), this.#agySettings(host)]);
						// A working or blocked session's screen, for the floor: what it says it is doing, and its last lines.
						const workers = await Promise.all(found.map(async (w) => {
							if (w.status !== "working" && w.status !== "blocked") return w;
							const screen = await Promise.resolve().then(() => herdr.read(host, w.terminal, 40)).catch(() => undefined);
							if (screen === undefined) return w;
							const ask = answerable(w.dialog) ? permissionAsk(screen) : undefined;
							return { ...w, ...narration(screen), ...(ask ? { ask: { id: ask.id, text: ask.text.length > 4_000 ? `${ask.text.slice(0, 4_000)}…` : ask.text } } : {}) };
						}));
						await this.#readSaid(host, workers);
						return { host, ok: true, workers, ...(load ? { load } : {}) };
					} catch (error) {
						return { host, ok: false, error: (error as Error).message.slice(0, 200), workers: [] as AgentSummary[] };
					}
				}));
				const at = Date.now();
				for (const r of results) if (r.ok) this.#upAt.set(r.host, at);
				this.#workers = {
					workers: results.flatMap((r) => r.workers),
					hosts: results.map((r) => {
						const seenAt = r.ok ? undefined : this.#upAt.get(r.host);
						return { host: r.host, ok: r.ok, ...("error" in r && r.error ? { error: r.error } : {}), ...("load" in r && r.load ? { load: r.load } : {}), ...(seenAt !== undefined ? { seenAt } : {}) };
					}),
				};
				void this.#o.services?.refresh(this.#workers.hosts, () => this.#recompute()).catch(() => {});
				await this.#loadAccountState().catch(() => {});
				this.#recompute();
			} finally {
				this.#workersRun = undefined;
			}
			void this.#settleDue();
			void this.#resumeDue();
			void this.#suggestDue();
		})());
	}

	/**
	 * Give HOST's WORKERS their last replies, in place. A session's file is read again only when its status, session or
	 * program changed since the last read and it is not mid-turn, so a quiet floor costs nothing; a mid-turn session
	 * keeps the reply it gave last. A failed read is tried again at the next look.
	 */
	async #readSaid(host: string, workers: AgentSummary[]): Promise<void> {
		const stamp = (w: AgentSummary) => `${w.status}:${w.changedAt ?? ""}:${w.session ?? ""}:${w.pid ?? ""}`;
		const live = new Set(workers.map((w) => `${host}/${w.terminal}`));
		for (const key of this.#said.keys()) if (key.startsWith(`${host}/`) && !live.has(key)) this.#said.delete(key);
		const due = workers.filter((w) => SAID_AGENTS.has(w.agent) && w.status !== "working" && this.#said.get(`${host}/${w.terminal}`)?.stamp !== stamp(w));
		if (due.length > 0) {
			const read = await this.#o.herdr.sessionEnds(host, due.map((w) => ({ key: w.terminal, agent: w.agent, session: w.session, pid: w.pid })))
				.catch((error) => { this.#o.log.warn("said_failed", { host, error: (error as Error).message.slice(0, 200) }); return undefined; });
			if (read !== undefined) for (const w of due) {
				const said = read.said.get(w.terminal);
				const limit = read.limits.get(w.terminal);
				this.#said.set(`${host}/${w.terminal}`, { stamp: stamp(w), ...(said ? { said } : {}), ...(limit ? { limit } : {}) });
			}
		}
		for (const w of workers) {
			const held = this.#said.get(`${host}/${w.terminal}`);
			if (held?.said) w.said = held.said;
			if (held?.limit) w.limit = held.limit;
		}
	}

	/** HOST's agy settings, read again once a minute old; a failed read leaves them unknown until the next. */
	async #agySettings(host: string): Promise<void> {
		const held = this.#agy.get(host);
		if (held && Date.now() - held.at < 60_000) return;
		const text = await this.#o.herdr.agySettings(host).catch(() => undefined);
		this.#agy.set(host, { at: Date.now(), ...(text !== undefined ? { settings: parseAgySettings(text) } : {}) });
	}

	/** HOST's load. Without a sample from the last minute, as on a first look, it reads twice a second apart for its CPU. */
	async #load(host: string): Promise<Load | undefined> {
		const herdr = this.#o.herdr;
		let prev = this.#cpu.get(host);
		if (!prev || Date.now() - prev.at > 60_000) {
			const first = parseLoad(await herdr.load(host)).sample;
			if (first) {
				await new Promise((resolve) => setTimeout(resolve, 1_000));
				prev = { ...first, at: Date.now() };
			}
		}
		const { sample, load } = parseLoad(await herdr.load(host), prev);
		if (sample) this.#cpu.set(host, { ...sample, at: Date.now() });
		return load;
	}

	async #loadAccountState(): Promise<void> {
		if (!this.#o.dataDir) return;
		try {
			const rawConfig = this.#o.configFile && existsSync(this.#o.configFile) ? JSON.parse(readFileSync(this.#o.configFile, "utf8")) : {};
			const accounts = accountsConfig(rawConfig?.accounts);
			if (!Object.keys(accounts.harnesses).length) {
				this.#roster = { logins: [], quotas: [] };
				return;
			}
			const accountsOrg = join(this.#o.dataDir, "ACCOUNTS.org");
			const people = parseAccountsOrg(existsSync(accountsOrg) ? readFileSync(accountsOrg, "utf8") : "");
			const logins = await accountStatus(accounts, people);
			// The daemon is the one reader of providers' quota: every five minutes, kept over failed reads, shared with
			// every caller here and on worker hosts through the listener's /quota (accounts.ts sharedQuotas).
			let quotaRows: Quota[] | undefined;
			if (logins.length && this.#o.stateDir) {
				try {
					quotaRows = await sharedQuotas(accounts, people, join(this.#o.stateDir, "quota.json"), { maxAge: 300 });
				} catch {
					quotaRows = this.#roster?.quotas ?? [];
				}
			}
			this.#roster = { logins, quotas: quotaRows ?? [] };
		} catch (error) {
			this.#o.log.warn("roster_accounts_failed", { error: (error as Error).message.slice(0, 200) });
		}
	}

	#readStandings(agenda: Agenda, quotas: Quota[]): { roster?: Standing[]; workers: AgentSummary[] } {
		const rawWorkers = this.#workers!.workers;
		if (!this.#o.dataDir) return { workers: rawWorkers };
		const cards = readClankers(this.#o.dataDir);
		const byId = new Map<string, Task>();
		const bySession = sessionTasks(agenda);
		for (const task of Object.values(agenda.tasks)) if (task.id) byId.set(task.id, task);
		let runningByTask = new Map<string, { agent: string }>();
		if (this.#o.stateDir) {
			try {
				runningByTask = activeRunsByTask(join(this.#o.stateDir, "june.sqlite"));
			} catch {
				// Run history is optional; a busy or missing database never blocks the board.
			}
		}
		const taskOf = (w: AgentSummary) => (w.task ? byId.get(w.task) : undefined) ?? (w.session ? bySession.get(w.session) : undefined);
		const workers = assignClankers(cards, rawWorkers, {
			taskAgent: (w) => taskOf(w)?.agent,
			runAgent: (taskId) => runningByTask.get(taskId)?.agent,
		});
		const byHost = new Map<string, AgentSummary[] | undefined>();
		for (const h of this.#workers!.hosts) byHost.set(h.host, h.ok ? [] : undefined);
		for (const w of workers) {
			const list = byHost.get(w.host);
			if (!list) continue;
			// Attach the linked task's id when matched only by session, so finished task sessions do not hold a clanker busy.
			const task = !w.task ? taskOf(w) : undefined;
			list.push(task?.id ? { ...w, task: task.id } : w);
		}
		const active = (id: string, host?: string, status?: string) => {
			const task = byId.get(id);
			if (host === this.#o.here) return dispatchActive(id) || task?.state === "WORK";
			return task ? task.state === "WORK" : status === "working";
		};
		const entries = computeStanding(cards, byHost, this.#roster?.logins ?? [], quotas, this.#o.here, active);
		if (!this.#o.stateDir) return { roster: entries, workers };
		try {
			const { stats, recent } = statsByAgent(join(this.#o.stateDir, "june.sqlite"));
			for (const entry of entries) {
				const s = stats.get(entry.card.slug);
				if (s) {
					entry.stats = {
						rank: s.rank,
						runs: s.runs,
						completed: s.completed,
						failed: s.failed,
						handoffs: s.handoffs,
						parked: s.parked,
						xp: s.xp,
						level: s.level,
						title: s.title,
						...(s.avgDurationMs !== undefined ? { avgDurationMs: s.avgDurationMs } : {}),
						...(s.lastRunAt !== undefined ? { lastRunAt: s.lastRunAt } : {}),
					};
				}
				const runs = recent.get(entry.card.slug);
				if (runs?.length) {
					entry.recentRuns = runs.map((r) => ({
						taskId: r.taskId,
						taskTitle: r.taskTitle,
						outcome: r.outcome,
						startedAt: r.startedAt,
						...(r.endedAt !== undefined && r.endedAt >= r.startedAt ? { durationMs: r.endedAt - r.startedAt } : {}),
					}));
				}
			}
		} catch {
			// Run history is optional; a busy or missing database never blocks the board.
		}
		return { roster: entries, workers };
	}

	/** Join the latest agenda and workers into the agents board, and tell listeners when either board changed. */
	#recompute(before = this.revisions()): void {
		if (!this.#rawAgenda) return;
		this.#agenda = hold(applyLiveOverlay(this.#rawAgenda.value, this.#liveOverlay), this.#agenda);
		const agenda = this.#agenda.value;
		const reviews = Object.values(agenda.tasks).filter((t) => t.state === "LOOK").map(reviewKey);
		if (!this.#seen.started) this.#seen.add(reviews);
		else this.#seen.prune(new Set(reviews));
		this.#snoozed.prune(new Set(Object.values(agenda.tasks).filter(snoozable).map(reviewKey)));
		this.#endSnoozes(agenda);
		if (this.#workers) {
			const { hosts, host, agent, agents } = this.#o.config.dispatch;
			const dispatch = { hosts: [...hosts], ...(host ?? hosts[0] ? { host: host ?? hosts[0] } : {}), agents: [...(agents ?? [agent ?? "pi"])] };
			const r = this.#roster;
			const quotas = r?.quotas.map(boardQuota) ?? [];
			const { roster, workers } = this.#readStandings(agenda, quotas);
			const harnesses = r ? harnessBatteries(r.logins, quotas) : [];
			const accounts = r ? accountBatteries(r.logins, r.quotas) : [];
			// Each answering host's own: plain agy there opens its pinned model, whose group's quota it spends.
			const hostRows = this.#workers.hosts.map((h) => {
				if (!r || !h.ok) return h;
				const model = agyLaunchModel(r.logins, this.#agy.get(h.host)?.settings);
				return { ...h, harnesses: harnessBatteries(r.logins, quotas, Date.now(), model ? { agy: model } : {}) };
			});
			const places = startPlaces(workers);
			const shaped = shapeAgents({ workers, hosts: hostRows, agenda, seen: this.#seen.marks(), snoozed: this.#snoozed.marks(), user: this.#o.config.user.name ?? "" });
			shaped.workers = shaped.workers.map((w) => {
				const held = this.#suggestions.get(`${w.host}/${w.terminal}`);
				const task = w.taskKey ? agenda.tasks[w.taskKey] : undefined;
				return held?.texts?.length && held.key === suggestionKey(w) && wantsSuggestion(w, task) ? { ...w, suggestion: held.texts[0]!, ...(held.texts.length > 1 ? { suggestions: held.texts } : {}) } : w;
			});
			const value = { ...shaped, dispatch, ...(this.#o.services ? { services: this.#o.services.rows(), fleet: this.#o.services.fleet?.() } : {}), ...(roster !== undefined ? { roster } : {}), ...(harnesses.length ? { harnesses } : {}), ...(accounts.length ? { accounts } : {}), ...(places.length ? { places } : {}) };
			this.#agents = hold(value, this.#agents);
		}
		const after = this.revisions();
		if (before.agenda !== after.agenda || before.agents !== after.agents) for (const listener of this.#listeners) listener();
	}
}

/** A value with the revision of its content, which leaves out when it was made; the old one stays if nothing changed. */
function hold<T extends { generatedAt: number }>(value: T, old: Held<T> | undefined): Held<T> {
	const { generatedAt: _, ...content } = value;
	const revision = createHash("sha256").update(JSON.stringify(content)).digest("hex").slice(0, 16);
	return old?.revision === revision ? { ...old, at: Date.now() } : { value, revision, at: Date.now() };
}
