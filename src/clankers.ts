// The clankers (clankers/ beside SOUL.org): named agents, one folder each. Its CARD.org is the user's: one heading whose
// properties fix the host it works on, the harness, model and effort, and whose text is its directives, added to the
// harness's instructions. Its MEMORY.org is the clanker's own: lessons about how it works, given back to it at each
// launch, with a heading named for a project holding lessons only for that project's tasks. What anyone working on a
// project should know is in that project's notes.org instead, given to every clanker on its tasks. A card's :OWNS: names the files and directories it keeps, its area: an unassigned task in one goes to it,
// and June hands it the deeper dives there. A clanker works up to its :TASKS: at once (DEFAULT_TASKS without one), each in
// its own live herdr terminal carrying its june.agent label; it is busy while one does, and full at its limit.
// Accounts are not on the card; the harness's plain name picks one from quota on the clanker's host (src/accounts.ts).
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { HARNESSES as HARNESS_TABLE, LAUNCHABLE_HARNESSES } from "../shared/harnesses.mjs";
import { HARNESSES, type HarnessName, isHarness, type Quota, rank, RESERVED, resolveGroup, type SlotStatus } from "./accounts.ts";
import { expandHome } from "./config.ts";
import type { AgentSummary } from "./tools/herdr.ts";

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

/** How many tasks a clanker works at once when its card has no :TASKS:. */
export const DEFAULT_TASKS = 3;
export const tasksOf = (card: Card) => card.tasks ?? DEFAULT_TASKS;

export type Card = {
	name: string;
	/** The name as commands and labels write it: lowercase letters, digits and hyphens. */
	slug: string;
	host?: string;
	harness?: HarnessName;
	model?: string;
	effort?: string;
	/** How many tasks it works at once, from :TASKS:; DEFAULT_TASKS without one. */
	tasks?: number;
	/** Files and directories it owns, as :OWNS: writes them (~/ allowed). */
	owns?: string[];
	/** The card's directives. */
	instructions: string;
	/** Its folder, clankers/<slug>/, when read from one; MEMORY.org lives there. */
	dir?: string;
	/** What keeps the card from launching; empty for a usable card. */
	problems: string[];
};

export const slugOf = (name: string) =>
	name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");

/** Every first-level heading of TEXT as a card. Child headings belong to the card's directives. */
export function parseCards(text: string): Card[] {
	const cards: Card[] = [];
	const sections = text.split(/^(?=\* )/m).filter((s) => s.startsWith("* "));
	for (const section of sections) {
		const [heading, ...rest] = section.split("\n");
		const name = heading!.slice(2).replace(/\s+:[\w@#%:]+:\s*$/, "").trim();
		let body = rest.join("\n");
		const props: Record<string, string> = {};
		const drawer = /^\s*:PROPERTIES:\s*\n([\s\S]*?)^\s*:END:\s*$\n?/m.exec(body);
		if (drawer && body.slice(0, drawer.index).trim() === "") {
			for (const line of drawer[1]!.split("\n")) {
				const m = /^\s*:([A-Za-z_-]+):\s*(.*?)\s*$/.exec(line);
				if (m) props[m[1]!.toUpperCase()] = m[2]!;
			}
			body = body.slice(drawer.index + drawer[0].length);
		}
		const problems: string[] = [];
		const slug = slugOf(name);
		if (!slug) problems.push("no name");
		const harness = props.HARNESS?.toLowerCase();
		if (!harness) problems.push("no :HARNESS:");
		else if (!isHarness(harness)) problems.push(`:HARNESS: ${harness} is not one of ${Object.keys(HARNESSES).join(", ")}`);
		if (!props.HOST) problems.push("no :HOST:");
		const effort = props.EFFORT?.toLowerCase();
		if (effort && !(EFFORTS as readonly string[]).includes(effort)) problems.push(`:EFFORT: ${effort} is not one of ${EFFORTS.join(", ")}`);
		if (cards.some((c) => c.slug === slug)) problems.push(`another agent is also called ${slug}`);
		const owns = props.OWNS?.split(/\s+/).filter(Boolean) ?? [];
		for (const path of owns) if (!path.startsWith("/") && !path.startsWith("~/")) problems.push(`:OWNS: ${path} is not an absolute or ~/ path`);
		const tasks = props.TASKS === undefined ? undefined : /^[1-9]\d*$/.test(props.TASKS) ? Number(props.TASKS) : NaN;
		if (Number.isNaN(tasks)) problems.push(`:TASKS: ${props.TASKS} is not a whole number of at least 1`);
		cards.push({
			name,
			slug,
			...(props.HOST ? { host: props.HOST } : {}),
			...(harness && isHarness(harness) ? { harness } : {}),
			...(props.MODEL ? { model: props.MODEL } : {}),
			...(effort ? { effort } : {}),
			...(tasks && !Number.isNaN(tasks) ? { tasks } : {}),
			...(owns.length ? { owns } : {}),
			instructions: body.trim(),
			problems,
		});
	}
	return cards;
}

/** The usable cards whose :OWNS: is FILE or a directory holding it, in roster order. */
export function ownersOf(cards: readonly Card[], file: string): Card[] {
	const path = expandHome(file);
	return cards.filter((c) => !c.problems.length && c.owns?.some((own) => {
		const owned = expandHome(own).replace(/\/+$/, "");
		return path === owned || path.startsWith(owned + sep);
	}));
}

/** The card named NAME, by its name or slug, ignoring case. */
export const findCard = (cards: readonly Card[], name: string) => cards.find((c) => c.slug === slugOf(name));

/** The host a task naming NAMES runs on when it sets none: the first usable clanker's among them. A harness name has none. */
export function impliedHost(cards: readonly Card[], names: readonly (string | undefined)[]): string | undefined {
	for (const name of names) {
		const card = name ? findCard(cards, name) : undefined;
		if (card?.host && !card.problems.length) return card.host;
	}
	return undefined;
}

/**
 * The host a task heading in FILE runs on, matching org-dispatch--task and org-dispatch--implied-host:
 * explicit :HOST: drawer property, else a heading tag naming an allowed host, else the first usable clanker's host in
 * :AGENTS: or :AGENT:, else (when no agent property or harness tag names one) the first usable file owner's host, else
 * defaultHost. When allowedHosts is non-empty, implied and owner hosts count only if listed there.
 */
export function taskOwnerHost(options: {
	text: string;
	file?: string;
	cards: readonly Card[];
	allowedHosts?: readonly string[];
	harnesses?: readonly string[];
	defaultHost?: string;
}): string | undefined {
	const own = options.text.split(/\n\*+ /, 1)[0]!;
	const named = (property: string) => new RegExp(`^[ \\t]*:${property}:[ \\t]+(\\S.*)$`, "m").exec(own)?.[1]?.trim();
	const explicit = named("HOST");
	if (explicit) return explicit;
	const firstLine = own.split("\n", 1)[0]!;
	const tagMatch = /[ \t]+:([A-Za-z0-9_@#%]+(?::[A-Za-z0-9_@#%]+)*):[ \t]*$/.exec(firstLine);
	const tags = tagMatch ? tagMatch[1]!.split(":") : [];
	const allowed = options.allowedHosts && options.allowedHosts.length > 0 ? options.allowedHosts : undefined;
	const ok = (host: string | undefined) => (host && (!allowed || allowed.includes(host)) ? host : undefined);
	if (allowed) {
		const tagged = tags.find((tag) => allowed.includes(tag));
		if (tagged) return tagged;
	}
	const agentsProp = named("AGENTS") ?? named("AGENT");
	if (agentsProp) {
		return ok(impliedHost(options.cards, agentsProp.split(/\s+/))) ?? options.defaultHost;
	}
	const harnesses = options.harnesses ?? LAUNCHABLE_HARNESSES;
	if (options.file && !tags.some((tag) => harnesses.includes(tag))) {
		const ownerHost = ok(ownersOf(options.cards, options.file)[0]?.host);
		if (ownerHost) return ownerHost;
	}
	return options.defaultHost;
}

export const clankersDir = (dataDir: string) => join(dataDir, "clankers");

/**
 * Every clanker in DATADIR's clankers/, in folder order. The folder is the slug and its CARD.org's first heading the card.
 * Dot folders, such as .destroyed, are skipped.
 */
export function readClankers(dataDir: string): Card[] {
	const root = clankersDir(dataDir);
	let folders: string[];
	try {
		folders = readdirSync(root, { withFileTypes: true })
			.filter((d) => d.isDirectory() && !d.name.startsWith("."))
			.map((d) => d.name)
			.sort();
	} catch {
		return [];
	}
	return folders.map((folder): Card => {
		const dir = join(root, folder);
		let text = "";
		try {
			text = readFileSync(join(dir, "CARD.org"), "utf8");
		} catch {}
		const card = parseCards(text)[0] ?? { name: folder, slug: folder, instructions: "", problems: ["CARD.org has no heading"] };
		const problems = [...card.problems];
		if (card.slug !== folder && !problems.length) problems.push(`its heading names ${card.name}, but its folder is ${folder}`);
		return { ...card, slug: folder, dir, problems };
	});
}

/** How much of MEMORY.org goes into a clanker's instructions: the newest end, where lessons are added. */
export const MEMORY_CHARS = 8000;
/** How much of a project's notes.org goes into a clanker's instructions: the start, where the notes are organized. */
export const NOTES_CHARS = 8000;

const holdsSameNamedOrg = (dir: string) => existsSync(join(dir, `${basename(dir)}.org`));

/**
 * The project a task file belongs to: its own folder when that folder holds a same-named Org file, as a project folder
 * holds <project>.org beside its feature files, and no folder in it is a project too, as one holding projects would be. Its
 * notes.org is what anyone working on the project has learned.
 */
export function projectOf(file: string): { dir: string; slug: string; notes: string } | undefined {
	const dir = dirname(resolve(expandHome(file)));
	if (!holdsSameNamedOrg(dir)) return undefined;
	let children: string[] = [];
	try {
		children = readdirSync(dir, { withFileTypes: true })
			.filter((e) => e.isDirectory())
			.map((e) => join(dir, e.name));
	} catch {}
	if (children.some(holdsSameNamedOrg)) return undefined;
	return { dir, slug: basename(dir), notes: join(dir, "notes.org") };
}

const sameTitle = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The part of a clanker's memory for one launch: what sits before any heading, a General heading, and PROJECT's heading. */
export function memoryFor(text: string, project?: string): string {
	let keep = true;
	const kept: string[] = [];
	for (const line of text.split("\n")) {
		const heading = /^\*+\s+(.*?)\s*$/.exec(line);
		if (heading && !line.startsWith("**")) keep = sameTitle(heading[1]!, "General") || (project !== undefined && sameTitle(heading[1]!, project));
		if (keep) kept.push(line);
	}
	return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const readText = (file: string) => {
	try {
		return readFileSync(file, "utf8").trim();
	} catch {
		return "";
	}
};

/**
 * A clanker's instructions at launch: its directives, its memory, and, for a task in a project, that project's notes,
 * then where to keep what it learns. A card without a folder has only its directives.
 */
export function launchInstructions(card: Card, taskFile?: string): string {
	if (!card.dir) return card.instructions;
	const file = join(card.dir, "MEMORY.org");
	const project = taskFile ? projectOf(taskFile) : undefined;
	let memory = memoryFor(readText(file), project?.slug);
	const over = memory.length > MEMORY_CHARS;
	if (over) memory = `[older lessons left out; the file has them]\n${memory.slice(-MEMORY_CHARS).replace(/^[^\n]*\n/, "")}`;
	let notes = project ? readText(project.notes) : "";
	if (notes.length > NOTES_CHARS) {
		const shown = notes.slice(0, NOTES_CHARS).replace(/\n[^\n]*$/, "");
		const rest = [...notes.slice(shown.length).matchAll(/^\*\s+(.+?)\s*$/gm)].map((m) => m[1]);
		notes = `${shown}\n[the notes continue in the file${rest.length ? `, under ${rest.join("; ")}` : ""}; read the parts that bear on this task]`;
	}
	const lesson = 'Before you finish, keep each lesson worth having in later sessions as a one-line Org list item ("- "), short and general, and leave out what the task\'s Org record already holds.';
	const proposal = 'A lesson that belongs in a repository\'s AGENTS.md or in a skill goes in neither file: write it in your Outcome as a line starting "Lesson:" that names where it belongs, for approval.';
	return [
		card.instructions,
		memory ? `Your memory, ${file}, holds what you learned in earlier sessions:\n\n${memory}` : `Your memory is ${file}. It holds nothing yet.`,
		project &&
			(notes
				? `This task belongs to the project in ${project.dir}. Its notes, ${project.notes}, hold what anyone working on it has learned:\n\n${notes}`
				: `This task belongs to the project in ${project.dir}. Its notes, ${project.notes}, do not exist yet.`),
		over &&
			`Your memory is over its ${MEMORY_CHARS}-character limit, so its oldest lessons were left out above. Before you finish, read the whole file and bring it under the limit: merge lessons that repeat, shorten long ones, drop those no longer true, and move any about a project to that project's notes.`,
		(project
			? `${lesson} A lesson about this project, such as its systems, sites, data or the people involved, goes in its notes under a fitting heading; if the file is missing, create it with a #+TITLE line and link it from the project file's preamble. A lesson about how you yourself work goes in your memory: at the end, or under a heading "* ${project.slug}" when it only holds for this project. ${proposal}`
			: `${lesson} A lesson about how you yourself work goes at the end of your memory. ${proposal}`) +
			(tasksOf(card) > 1 ? " Other sessions of you may be working other tasks at the same time, so read your memory again just before you change it." : ""),
	]
		.filter(Boolean)
		.join("\n\n");
}

/**
 * The arguments that start `card`'s harness as the card says, with PROMPT as its first message. Harnesses without an
 * instructions flag prepend the card's instructions to the prompt, and an interactive start without a prompt goes without them.
 */
export function launchArgs(card: Card, prompt?: string): string[] {
	if (!card.harness || !isHarness(card.harness)) throw new Error(`${card.name} has no harness`);
	const { cli } = HARNESS_TABLE[card.harness];
	const { model, effort } = card;
	const text = launchInstructions(card);
	const args: string[] = [];
	if (model) args.push(cli.modelFlag, cli.modelPrefix && !model.includes("/") ? `${cli.modelPrefix}${model}` : model);
	if (effort && cli.effort) {
		if (cli.effort.kind === "flag") args.push(cli.effort.flag, effort);
		else args.push(cli.effort.flag, `${cli.effort.key}=${JSON.stringify(effort === "max" && cli.effort.maxAs ? cli.effort.maxAs : effort)}`);
	}
	if (text && cli.instructions) {
		if (cli.instructions.kind === "flag") args.push(cli.instructions.flag, text);
		else if (cli.instructions.kind === "config") args.push(cli.instructions.flag, `${cli.instructions.key}=${JSON.stringify(text)}`);
	}
	if (cli.nameFlag) args.push(cli.nameFlag, card.name);
	if (prompt) {
		const full = text && cli.instructions?.kind === "prepend-prompt" ? `${text}\n\n${prompt}` : prompt;
		if (cli.promptFlag) args.push(cli.promptFlag, full);
		else args.push(full);
	}
	return args;
}

/** Hours before a weekly reset within which unspent quota counts as about to be lost, and the least worth chasing. */
export const EXPIRING_HOURS = 6;
export const EXPIRING_PERCENT = 5;

export type Option = {
	name: string;
	/** Free to take a task now: a valid card, idle, its host reachable, and quota to spend if June can read it. */
	available: boolean;
	reason: string;
	/** Weekly quota left on the account it would use, hours until that resets, and the pace needed to spend it. */
	weekly?: number;
	hours?: number;
	rate?: number;
};

/** Whether an option's allowance would be lost at a reset within EXPIRING_HOURS. */
export const expiring = (o: Option) => o.available && o.hours !== undefined && o.hours <= EXPIRING_HOURS && (o.weekly ?? 0) >= EXPIRING_PERCENT;

/**
 * Pick among candidates given in the user's order. The first available one wins, unless it is not itself about to lose
 * quota and a later available one is: then the later one whose allowance runs out fastest goes, so tokens are not wasted.
 */
export function choose(options: readonly Option[]): { chosen?: string; why: string } {
	const first = options.find((o) => o.available);
	if (!first) return { why: options.map((o) => `${o.name}: ${o.reason}`).join("; ") || "no candidates" };
	if (expiring(first)) return { chosen: first.name, why: `${first.name} is first and would lose ${first.weekly}% at a reset in ${Math.round(first.hours!)}h` };
	const urgent = options.filter((o) => o !== first && expiring(o)).sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0))[0];
	if (urgent) return { chosen: urgent.name, why: `${urgent.name} goes ahead of ${first.name}: ${urgent.weekly}% would be lost at its reset in ${Math.round(urgent.hours!)}h` };
	return { chosen: first.name, why: `${first.name} is the first available` };
}

export type PickOption = Option & { row?: Standing; legacy?: string };

/**
 * Which of NAMES, in the caller's order, to give a task, from ROWS (computeStanding): an agent on HOST whose harness
 * is in HARNESSES, not SKIPPED, with room for another task once those TAKEN earlier in the dispatcher's pass (counted
 * per agent) are added to the ones it is working. An idle agent goes ahead of one already working another task, which
 * is offered only when no idle one is free. A harness name is an unnamed worker on it: always free, any number at once.
 */
export function pickAgent(
	rows: readonly Standing[],
	names: readonly string[],
	{ host, harnesses, skipped = new Set(), taken = new Map() }: { host?: string; harnesses?: readonly string[]; skipped?: ReadonlySet<string>; taken?: ReadonlyMap<string, number> } = {},
): { result: { chosen?: string; why: string }; options: PickOption[] } {
	const option = (row: Standing, multitask: boolean): PickOption => {
		const b = row.battery;
		const quota = b && "account" in b && b.reason === undefined ? { weekly: b.weekly, hours: b.hours, rate: b.rate } : {};
		const base = { name: row.card.slug, row, ...quota };
		if (skipped.has(row.card.slug)) return { ...base, available: false, reason: "skipped" };
		if (host && row.card.host !== host) return { ...base, available: false, reason: `works on ${row.card.host}` };
		if (harnesses && !harnesses.includes(row.card.harness ?? "")) return { ...base, available: false, reason: `the dispatcher cannot start ${row.card.harness} yet` };
		if (!row.tasks) return { ...base, available: false, reason: row.status };
		const working = (row.running ?? 0) + (taken.get(row.card.slug) ?? 0);
		const load = `working ${working} of its ${row.tasks} tasks`;
		if (working >= row.tasks) return { ...base, available: false, reason: load };
		if (working && !multitask) return { ...base, available: false, reason: `${load}; an idle agent goes first` };
		// A card on another host is available with room for a task; its quota is read there.
		const why = b?.reason;
		const spent = why !== undefined && !why.startsWith("quota is read on");
		return { ...base, available: !spent, reason: spent ? why : working ? load : "idle" };
	};
	const optionsFor = (multitask: boolean) =>
		names.flatMap((name): PickOption[] => {
			const row = rows.find((r) => r.card === findCard(rows.map((x) => x.card), name));
			if (row) return [option(row, multitask)];
			if (isHarness(name)) {
				if (harnesses && !harnesses.includes(name)) return [{ name, available: false, reason: `the dispatcher cannot start ${name} yet` }];
				return [{ name, legacy: name, available: true, reason: `an unnamed ${name} worker` }];
			}
			return [{ name, available: false, reason: "not a clanker" }];
		});
	let options = optionsFor(false);
	let result = choose(options);
	if (!result.chosen) {
		options = optionsFor(true);
		result = choose(options);
	}
	return { result, options };
}

/** For an Antigravity card, the model group its quota comes from (Gemini models for gemini-4-neon). */
export const familyOf = (card: Card) => (card.harness === "agy" && card.model ? new RegExp(/^(gemini|claude|gpt)/i.exec(card.model)?.[1] ?? "^$", "i") : undefined);

/**
 * A clanker's energy from its best login's quota; STALE when that is the last good read, kept over a failed one, from
 * FETCHED (epoch s). RESETUNKNOWN when the provider gave no reset time, so HOURS is only the window's nominal length.
 * POOL names the quota group shown when no model chose it, as on a host whose launch model is unknown. WEEKLYUNREAD
 * when the provider reported no weekly window: WEEKLY, HOURS and RATE are then the 5 hour window's, for scoring only.
 */
export type BatteryLevel = { account: string; weekly: number; hours: number; rate: number; stale?: boolean; fetched?: number; resetUnknown?: boolean; pool?: string; weeklyUnread?: boolean };
/**
 * A battery is a level to spend, or a REASON none can be spent now. A spent one still carries the level it knows, for
 * display only: the account shown and WAIT, why that account waits (its 5 hour gate, or no weekly quota left).
 */
export type ClankerBattery = (BatteryLevel & { reason?: undefined }) | { reason: string } | (BatteryLevel & { reason: string; wait: string });

export type ClankerStats = {
	rank: number;
	runs: number;
	completed: number;
	failed?: number;
	handoffs: number;
	parked: number;
	xp?: number;
	level?: number;
	title?: string;
	avgDurationMs?: number;
	lastRunAt?: number;
};

export type ClankerRun = {
	taskId: string;
	taskTitle: string;
	outcome: string;
	startedAt: number;
	durationMs?: number;
};

export type Standing = {
	card: Card;
	status: string;
	/** The first live terminal it works in. */
	terminal?: string;
	/** How many tasks it is working now, and how many it may work at once. */
	running?: number;
	tasks?: number;
	battery?: ClankerBattery;
	stats?: ClankerStats;
	recentRuns?: ClankerRun[];
};

/** A clanker edit from a client: save (create or update) one card, or delete (destroy, archiving its folder) one by slug. */
export type ClankerEdit =
	| { action: "save"; original?: string; name: string; host: string; harness: string; model?: string; effort?: string; tasks?: number | string; owns?: string; instructions?: string }
	| { action: "delete"; slug: string };

/** Whether the dispatcher on this host has an active run of task ID, from its receipt in ~/.local/state/org-dispatch. */
export function dispatchActive(id: string): boolean {
	const state = process.env.XDG_STATE_HOME?.startsWith("/") ? process.env.XDG_STATE_HOME : `${process.env.HOME}/.local/state`;
	try {
		const status = JSON.parse(readFileSync(`${state}/org-dispatch/${id}.json`, "utf8")).status;
		return ["starting", "running", "stopping", "launch-uncertain"].includes(status);
	} catch {
		return false;
	}
}

/**
 * Fill in `rosterAgent` on live workers that belong to a roster card on their host, from their `june.agent` label,
 * else their linked task's assigned `:AGENT:`, else an active run record. Unnamed harness workers stay unnamed.
 */
export function assignClankers(
	cards: readonly Card[],
	workers: readonly AgentSummary[],
	resolve: { taskAgent?: (w: AgentSummary) => string | undefined; runAgent?: (taskId: string) => string | undefined } = {},
): AgentSummary[] {
	const byHost = new Map<string, Set<string>>();
	for (const c of cards) {
		if (c.problems.length || !c.host) continue;
		let set = byHost.get(c.host);
		if (!set) {
			set = new Set();
			byHost.set(c.host, set);
		}
		set.add(c.slug);
	}
	return workers.map((w) => {
		if (w.rosterAgent) return w;
		const slugs = byHost.get(w.host);
		if (!slugs) return w;
		const candidate = resolve.taskAgent?.(w)?.trim().toLowerCase() || (w.task ? resolve.runAgent?.(w.task)?.trim().toLowerCase() : undefined);
		if (candidate && slugs.has(candidate)) return { ...w, rosterAgent: candidate };
		return w;
	});
}

/**
 * The sessions among its host's TERMINALS that CARD is at work in. A dispatched worker holds a place only while its run
 * is active; a finished one's terminal stays open for review or resume without keeping the agent from its next task. A
 * session started by hand holds one while open.
 */
export const atWork = (card: Card, terminals: readonly AgentSummary[], active: (id: string, host?: string, status?: string) => boolean): AgentSummary[] =>
	terminals.filter((t) => t.rosterAgent === card.slug && (!t.task || active(t.task, card.host, t.status)));

/**
 * Each roster card with whether it is busy (a live terminal carries its roster slug) and its battery: the binding
 * weekly window left on the account its harness would pick now. The same accounts are signed in on every host and only
 * the daemon's host reads providers, so a clanker on another host takes its battery from these readings too.
 */
export function computeStanding(
	cards: readonly Card[],
	hosts: ReadonlyMap<string, readonly AgentSummary[] | undefined>,
	logins: readonly SlotStatus[],
	quotas: readonly Quota[],
	here: string,
	active: (id: string, host?: string, status?: string) => boolean = (id, host, status) => (host && host !== here ? status === "working" : dispatchActive(id)),
	now = Date.now(),
): Standing[] {
	return cards.map((card): Standing => {
		if (card.problems.length) return { card, status: "invalid" };
		const terminals = hosts.get(card.host!);
		if (!terminals) return { card, status: `${card.host} unreachable` };
		const busy = atWork(card, terminals, active);
		const tasks = tasksOf(card);
		// A clanker with room for another task still needs the battery to take it.
		const battery = busy.length < tasks ? { battery: batteryOf(card.harness!, logins, quotas, now, card.model) } : {};
		if (!busy.length) return { card, status: "idle", running: 0, tasks, ...battery };
		return { card, status: `busy (${busy[0]!.status})`, terminal: `${card.host}/${busy[0]!.terminal}`, running: busy.length, tasks, ...battery };
	});
}

/**
 * HARNESS's battery from the daemon's readings: the binding weekly window left on the account it would pick now for
 * MODEL (any, without one), or why there is none. When no account can be spent now but one's weekly window is known,
 * as behind its 5 hour gate or at 0% weekly, the reason comes with that level to show. The same accounts are signed
 * in on every host.
 */
export function batteryOf(harness: string, logins: readonly SlotStatus[], quotas: readonly Quota[], now = Date.now(), model?: string): ClankerBattery {
	const mine = logins.filter((r) => r.harness === harness && r.loggedIn && !r.problems.length);
	if (!mine.length) return { reason: `no ${harness} login here` };
	const open = mine.filter((r) => !r.reserved);
	if (!open.length) return { reason: `${mine[0]!.name} is ${RESERVED}` };
	const ranked = rank(open.map((slot) => ({ slot, quota: quotas.find((q) => q.provider === slot.provider && q.number === slot.number) })), now, model);
	const level = (r: (typeof ranked)[number]): BatteryLevel => {
		const { weekly, hours, rate, resetAt, group, weeklyMissing } = r.budget!;
		const login = mine.find((s) => s.name === r.slot);
		const row = login && quotas.find((q) => q.provider === login.provider && q.number === login.number);
		const stale = row?.stale ? { stale: true, ...(row.fetched ? { fetched: row.fetched } : {}) } : {};
		return { account: r.slot, weekly: weekly!, hours: hours!, rate, ...stale, ...(resetAt ? {} : { resetUnknown: true }), ...(model === undefined && group ? { pool: group } : {}), ...(weeklyMissing ? { weeklyUnread: true } : {}) };
	};
	const best = ranked.find((r) => r.usable);
	if (best?.budget) return level(best);
	const reason = ranked.map((r) => `${r.slot}: ${r.reason}`).join("; ");
	// Ranked spent accounts keep their order (the lowest number first), as the wrapper would try them.
	const known = ranked.find((r) => r.budget?.weekly !== undefined && r.budget.hours !== undefined);
	// Waiting on a reading rather than a window: say so, not the failed command's words.
	return known ? { ...level(known), reason, wait: quotas.some((q) => q.error === known.reason) ? "quota unread" : known.reason } : { reason };
}

/**
 * Each harness with a login, in the shared table's order, and its battery: what a raw session would spend. MODELS
 * gives a host's launch model for a harness when known (agy's pinned default), so its battery is that model's quota
 * group; without one, a provider with separate groups shows the best one, named in the battery's pool.
 */
export function harnessBatteries(logins: readonly SlotStatus[], quotas: readonly Quota[], now = Date.now(), models: Readonly<Record<string, string>> = {}): { harness: string; battery: ClankerBattery }[] {
	const signed = new Set(logins.filter((r) => r.loggedIn).map((r) => r.harness as string));
	return Object.keys(HARNESS_TABLE).filter((h) => signed.has(h)).map((harness) => ({ harness, battery: batteryOf(harness, logins, quotas, now, models[harness]) }));
}

/** Board bars and detail text show only Gemini for Antigravity. Leave the provider snapshot intact for routing. */
export function boardQuota(q: Quota): Quota {
	if (q.provider !== "google") return q;
	const group = resolveGroup(q, "gemini");
	return group ? { ...q, windows: q.windows.filter((w) => w.group === group) }
		: { ...q, windows: [], error: q.error ?? "Gemini quota unavailable" };
}

/** One account's level for the crew sheet: its weekly and five-hour quota left, or why none is known or usable. */
// SPENDS names the provider account behind the login ("openai 1"), so the boards can tell a harness that spends another's
// accounts (pi spends codex's) and show those once.
export type AccountBattery = { account: string; /** When a STALE level was read (epoch s). */ fetched?: number; label?: string; spends?: string; usable: boolean; weekly?: number; hours?: number; five?: number; fiveHours?: number; fiveResetAt?: number; reason?: string; stale?: true; weeklyUnread?: true; resetUnknown?: true; next?: true };

/**
 * Every signed-in account of each harness with its level, in their configured order, for the crew sheet. NEXT marks
 * the account a new session would spend (the one batteryOf picks); an account with login problems is listed with them.
 */
export function accountBatteries(logins: readonly SlotStatus[], quotas: readonly Quota[], now = Date.now()): { harness: string; accounts: AccountBattery[] }[] {
	const out: { harness: string; accounts: AccountBattery[] }[] = [];
	for (const harness of Object.keys(HARNESS_TABLE)) {
		const mine = logins.filter((r) => r.harness === harness && r.loggedIn);
		if (!mine.length) continue;
		const clean = mine.filter((r) => !r.problems.length);
		const candidates = clean.map((slot) => ({ slot, quota: quotas.find((q) => q.provider === slot.provider && q.number === slot.number) }));
		const routing = rank(candidates, now);
		const next = routing.find((r) => r.usable)?.slot;
		const ranked = harness === "agy" ? rank(candidates.map(({ slot, quota }) => ({ slot, quota: quota && boardQuota(quota) })), now) : routing;
		const accounts = mine.map((slot): AccountBattery => {
			const label = { ...(slot.label ? { label: slot.label } : {}), spends: `${slot.provider} ${slot.number}` };
			if (slot.problems.length) return { account: slot.name, ...label, usable: false, reason: slot.problems.join("; ") };
			const r = ranked.find((x) => x.slot === slot.name)!;
			const b = r.budget;
			// With only a five-hour reading, rank uses it for scoring. Crew must not call its reset weekly.
			const week = harness === "agy" && b?.weeklyMissing ? undefined : b;
			const row = quotas.find((q) => q.provider === slot.provider && q.number === slot.number);
			return {
				account: slot.name, ...label, usable: r.usable,
				...(week?.weekly !== undefined ? { weekly: week.weekly } : {}),
				...(week?.hours !== undefined ? { hours: week.hours } : {}),
				...(b?.five !== undefined ? { five: b.five } : {}),
				...(b?.fiveHours !== undefined ? { fiveHours: b.fiveHours } : {}),
				...(b?.fiveResetAt ? { fiveResetAt: b.fiveResetAt } : {}),
				...(r.usable ? {} : { reason: r.reason }),
				...(row?.stale ? { stale: true as const, ...(row.fetched ? { fetched: row.fetched } : {}) } : {}),
				...(b?.weeklyMissing ? { weeklyUnread: true as const } : {}),
				...(week?.weekly !== undefined && !week.resetAt ? { resetUnknown: true as const } : {}),
				...(r.usable && slot.name === next ? { next: true as const } : {}),
			};
		});
		out.push({ harness, accounts });
	}
	return out;
}

/**
 * The model plain agy opens on a host, from its agy accounts' settings.json (SETTINGS, by account name; null where
 * unread or unpinned): known only when every signed-in agy account pins the same one, since the wrapper may pick any.
 */
export function agyLaunchModel(logins: readonly SlotStatus[], settings: Readonly<Record<string, string | null>> | undefined): string | undefined {
	const names = logins.filter((r) => r.harness === "agy" && r.loggedIn).map((r) => r.name);
	if (!settings || !names.length) return undefined;
	const models = new Set(names.map((n) => settings[n] ?? null));
	const [only] = models;
	return models.size === 1 && typeof only === "string" && only !== "" ? only : undefined;
}

/** Each agy account's pinned model from a host's settings dump: "== NAME" lines, each followed by that account's settings.json. */
export function parseAgySettings(text: string): Record<string, string | null> {
	const out: Record<string, string | null> = {};
	const parts = text.split(/^== (agy\d+)$/m);
	for (let i = 1; i < parts.length; i += 2) {
		const body = parts[i + 1]!.trim();
		let model: unknown;
		try {
			model = body ? JSON.parse(body)?.model : undefined;
		} catch {
			model = undefined;
		}
		out[parts[i]!] = typeof model === "string" && model.trim() !== "" ? model.trim() : null;
	}
	return out;
}

const oneLine = (value: unknown, field: string): string => {
	const s = typeof value === "string" ? value.trim() : "";
	if (/[\r\n]/.test(s)) throw new Error(`${field} must be a single line`);
	return s;
};

/** Format one card as an Org first-level heading with a PROPERTIES drawer and its directives. */
export function formatCard(fields: { name: string; host: string; harness: string; model?: string; effort?: string; tasks?: number; owns?: readonly string[]; instructions?: string }): string {
	const lines = [
		`* ${fields.name}`,
		":PROPERTIES:",
		`:HOST: ${fields.host}`,
		`:HARNESS: ${fields.harness}`,
		...(fields.model ? [`:MODEL: ${fields.model}`] : []),
		...(fields.effort ? [`:EFFORT: ${fields.effort}`] : []),
		...(fields.tasks ? [`:TASKS: ${fields.tasks}`] : []),
		...(fields.owns?.length ? [`:OWNS: ${fields.owns.join(" ")}`] : []),
		":END:",
	];
	if (fields.instructions) lines.push(fields.instructions);
	return lines.join("\n");
}

const writeAtomic = (file: string, text: string) => {
	const tmp = `${file}.june-tmp`;
	writeFileSync(tmp, text, "utf8");
	renameSync(tmp, file);
};

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * Apply one edit to DATADIR's clankers. A save writes clankers/<slug>/CARD.org, keeping any text above its heading,
 * renames the folder (and so its memory) when the name changes, and starts an empty MEMORY.org for a new clanker. A
 * delete moves the folder to clankers/.destroyed/<slug>-<day>/; nothing is removed. Returns a save's slug.
 */
export function editClanker(dataDir: string, edit: ClankerEdit, now = new Date()): { slug?: string } {
	const root = clankersDir(dataDir);
	const slugs = readClankers(dataDir).map((c) => c.slug);
	if (edit.action === "delete") {
		const target = slugOf(typeof edit.slug === "string" ? edit.slug : "");
		if (!target) throw new Error("destroy needs a clanker's slug");
		if (!slugs.includes(target)) throw new Error(`no clanker called ${edit.slug}`);
		const archive = join(root, ".destroyed");
		mkdirSync(archive, { recursive: true });
		let to = join(archive, `${target}-${localDay(now)}`);
		for (let n = 2; existsSync(to); n++) to = join(archive, `${target}-${localDay(now)}-${n}`);
		renameSync(join(root, target), to);
		return {};
	}

	if (edit.action !== "save") throw new Error(`unknown clanker action ${String((edit as { action?: unknown }).action)}`);
	const name = oneLine(edit.name, "name").replace(/\s+:[\w@#%:]+:\s*$/, "").trim();
	const slug = slugOf(name);
	if (!slug) throw new Error("name is required");
	const host = oneLine(edit.host, "host");
	if (!host) throw new Error("host is required");
	const harness = oneLine(edit.harness, "harness").toLowerCase();
	if (!isHarness(harness)) throw new Error(`harness must be one of ${Object.keys(HARNESSES).join(", ")}`);
	const model = oneLine(edit.model ?? "", "model");
	const effort = oneLine(edit.effort ?? "", "effort").toLowerCase();
	if (effort && !(EFFORTS as readonly string[]).includes(effort)) throw new Error(`effort must be one of ${EFFORTS.join(", ")}`);
	const instructions = typeof edit.instructions === "string" ? edit.instructions.replace(/\r\n/g, "\n").trim() : "";
	if (/^\* /m.test(instructions)) throw new Error("directives cannot contain top-level '* ' headings (use '** ' instead)");

	const original = typeof edit.original === "string" && edit.original.trim() !== "" ? slugOf(edit.original) : "";
	if (original && !slugs.includes(original)) throw new Error(`no clanker called ${edit.original}`);
	if (slug !== original && (slugs.includes(slug) || existsSync(join(root, slug)))) throw new Error(`another clanker is already called ${name}`);

	// An editor that does not show :OWNS: keeps what the card owns.
	const before = readClankers(dataDir).find((c) => c.slug === (original || slug));
	const owns = typeof edit.owns === "string" ? oneLine(edit.owns, "owns").split(/\s+/).filter(Boolean) : before?.owns ?? [];
	// Nor does one without :TASKS: change how many tasks it works at once.
	const tasks = edit.tasks === undefined ? before?.tasks : Number(edit.tasks);
	if (tasks !== undefined && !(Number.isInteger(tasks) && tasks >= 1)) throw new Error("tasks must be a whole number of at least 1");
	for (const path of owns) if (!path.startsWith("/") && !path.startsWith("~/")) throw new Error(`owns ${path} is not an absolute or ~/ path`);
	const dir = join(root, slug);
	if (original && original !== slug) renameSync(join(root, original), dir);
	mkdirSync(dir, { recursive: true });
	const file = join(dir, "CARD.org");
	const current = existsSync(file) ? readFileSync(file, "utf8") : "";
	const first = /^\* /m.exec(current);
	const preamble = (first ? current.slice(0, first.index) : current).trimEnd();
	const card = formatCard({ name, host, harness, ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(tasks ? { tasks } : {}), ...(owns.length ? { owns } : {}), ...(instructions ? { instructions } : {}) });
	writeAtomic(file, `${preamble ? `${preamble}\n\n` : ""}${card}\n`);
	const memory = join(dir, "MEMORY.org");
	if (!existsSync(memory)) writeAtomic(memory, `#+TITLE: ${name}'s memory\n\nLessons ${name} learned, one list item each, newest last; a heading named for a project holds lessons only for that project's tasks. ${name} adds to this file; edit or prune it freely.\n`);
	return { slug };
}

export type HostInfo = {
	name: string;
	slug: string;
	notes: string;
};

export const hostsFile = (dataDir: string) => join(dataDir, "HOSTS.org");

/** Parse HOSTS.org: one first-level heading per machine and its traits/capabilities prose. */
export function parseHosts(text: string): HostInfo[] {
	const sections = text.split(/^(?=\* )/m).filter((s) => s.startsWith("* "));
	const out: HostInfo[] = [];
	const seen = new Set<string>();
	for (const section of sections) {
		const [heading, ...rest] = section.split("\n");
		const name = heading!.slice(2).replace(/\s+:[\w@#%:]+:\s*$/, "").trim();
		const slug = slugOf(name);
		if (!slug || seen.has(slug)) continue;
		seen.add(slug);
		out.push({ name, slug, notes: rest.join("\n").trim() });
	}
	return out;
}

/** Read HOSTS.org beside SOUL.org and clankers/; empty when absent. */
export function readHosts(dataDir: string): HostInfo[] {
	try {
		return parseHosts(readFileSync(hostsFile(dataDir), "utf8"));
	} catch {
		return [];
	}
}

export type ClankerMemory = {
	file: string;
	/** Every lesson: the general ones first, then each project heading's, prefixed "[project] ". */
	lessons: string[];
	raw: string;
	conflict?: string;
};

function memoryConflict(dir: string): string | undefined {
	try {
		return readdirSync(dir)
			.filter((name) => /^MEMORY\.sync-conflict-.*\.org$/.test(name))
			.sort()[0];
	} catch {
		return undefined;
	}
}

/** MEMORY.org as its preamble, its general lessons (before any heading), and its headings' lessons, in order. */
type MemoryDoc = { preamble: string; general: string[]; sections: { title: string; lessons: string[] }[] };

function parseMemory(text: string): MemoryDoc {
	const doc: MemoryDoc = { preamble: "", general: [], sections: [] };
	const preamble: string[] = [];
	let lessons = doc.general;
	let started = false;
	for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
		const heading = /^\*\s+(.*?)\s*$/.exec(line);
		if (heading) {
			const title = heading[1]!;
			let section = doc.sections.find((s) => sameTitle(s.title, title));
			if (!section) doc.sections.push((section = { title, lessons: [] }));
			lessons = sameTitle(title, "General") ? doc.general : section.lessons;
			started = true;
			continue;
		}
		const item = /^\s*-\s+(.*)$/.exec(line);
		if (item) {
			const clean = item[1]!.trim();
			if (clean) lessons.push(clean);
			started = true;
		} else if (!started) preamble.push(line);
		else if (lessons.length && line.trim()) lessons[lessons.length - 1] = `${lessons[lessons.length - 1]} ${line.trim()}`;
	}
	doc.preamble = preamble.join("\n").trimEnd();
	doc.sections = doc.sections.filter((s) => !sameTitle(s.title, "General"));
	return doc;
}

function formatMemory(doc: MemoryDoc): string {
	const list = (lessons: string[]) => lessons.map((l) => `- ${l}`).join("\n");
	const blocks = [doc.preamble, doc.general.length ? list(doc.general) : ""].filter(Boolean);
	for (const s of doc.sections) if (s.lessons.length) blocks.push(`* ${s.title}\n${list(s.lessons)}`);
	return `${blocks.join("\n\n")}\n`;
}

const allLessons = (doc: MemoryDoc) => [...doc.general, ...doc.sections.flatMap((s) => s.lessons.map((l) => `[${s.title}] ${l}`))];

/** Read one clanker's MEMORY.org as parsed lessons and raw text, flagging any Syncthing conflict copy. */
export function readClankerMemory(card: Card): ClankerMemory {
	if (!card.dir) return { file: "", lessons: [], raw: "" };
	const file = join(card.dir, "MEMORY.org");
	const conflict = memoryConflict(card.dir);
	let raw = "";
	try {
		raw = readFileSync(file, "utf8");
	} catch {}
	return { file, lessons: allLessons(parseMemory(raw)), raw: raw.trim(), ...(conflict ? { conflict } : {}) };
}

/** An edit to a clanker's memory. PROJECT names the heading it applies to; without one it applies to the general lessons. */
export type ClankerMemoryEdit =
	| { clanker: string; action: "add"; lesson: string; project?: string }
	| { clanker: string; action: "remove"; match: string }
	| { clanker: string; action: "replace"; lessons: readonly string[]; project?: string };

const cleanLesson = (text: string): string => {
	const cleaned = oneLine(text, "lesson").replace(/^-\s+/, "").trim();
	if (!cleaned) throw new Error("lesson must be non-empty");
	return cleaned;
};

/** Add, remove, or replace lessons in a clanker's MEMORY.org atomically, keeping its project headings, and refusing when a conflict copy sits beside it. */
export function editClankerMemory(dataDir: string, edit: ClankerMemoryEdit): { file: string; count: number; lessons: string[]; added?: boolean; removed?: number } {
	const card = findCard(readClankers(dataDir), edit.clanker);
	if (!card || !card.dir) throw new Error(`no clanker called ${edit.clanker}`);
	const conflict = memoryConflict(card.dir);
	if (conflict) throw new Error(`${card.slug}/MEMORY.org has a Syncthing conflict copy (${conflict}); resolve it with the org-conflicts skill first`);
	const file = join(card.dir, "MEMORY.org");
	const defaultPreamble = `#+TITLE: ${card.name}'s memory\n\nLessons ${card.name} learned, one list item each, newest last; a heading named for a project holds lessons only for that project's tasks. ${card.name} adds to this file; edit or prune it freely.`;
	const doc = parseMemory(existsSync(file) ? readFileSync(file, "utf8") : "");
	if (!doc.preamble) doc.preamble = defaultPreamble;
	const target = (project?: string): string[] => {
		const title = project === undefined ? "" : oneLine(project, "project");
		if (!title || sameTitle(title, "General")) return doc.general;
		let section = doc.sections.find((s) => sameTitle(s.title, title));
		if (!section) doc.sections.push((section = { title, lessons: [] }));
		return section.lessons;
	};
	let added: boolean | undefined;
	let removed: number | undefined;
	if (edit.action === "add") {
		const item = cleanLesson(edit.lesson);
		const lessons = target(edit.project);
		added = !lessons.includes(item);
		if (added) lessons.push(item);
	} else if (edit.action === "remove") {
		const needle = oneLine(edit.match, "match").replace(/^\[[^\]]*\]\s*/, "");
		if (!needle) throw new Error("match is required");
		const lists = [doc.general, ...doc.sections.map((s) => s.lessons)];
		const every = lists.flat();
		const exact = every.filter((l) => l === needle);
		const matches = exact.length ? exact : every.filter((l) => l.toLowerCase().includes(needle.toLowerCase()));
		if (matches.length === 0) throw new Error(`no lesson in ${card.slug}'s memory matched ${JSON.stringify(needle)}`);
		if (matches.length > 1 && exact.length === 0) throw new Error(`match ${JSON.stringify(needle)} matched ${matches.length} lessons; be more specific`);
		const drop = new Set(matches);
		for (const list of lists) list.splice(0, list.length, ...list.filter((l) => !drop.has(l)));
		removed = matches.length;
	} else if (edit.action === "replace") {
		const next: string[] = [];
		for (const raw of edit.lessons) {
			const item = cleanLesson(raw);
			if (!next.includes(item)) next.push(item);
		}
		const lessons = target(edit.project);
		lessons.splice(0, lessons.length, ...next);
	} else {
		throw new Error(`unknown memory action ${String((edit as { action?: unknown }).action)}`);
	}
	writeAtomic(file, formatMemory(doc));
	const lessons = allLessons(doc);
	return { file, count: lessons.length, lessons, ...(added !== undefined ? { added } : {}), ...(removed !== undefined ? { removed } : {}) };
}
