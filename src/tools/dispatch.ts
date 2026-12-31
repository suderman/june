// Queue and edit tasks through Org. The dispatcher launches the work.
import { startsWithTaskState, states } from "../task-states.ts";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { arr, bool, lit, num, obj, opt, str, union } from "@earendil-works/pi-schema";
import { defineExtension, defineTool, type Extension } from "@earendil-works/pi-durable";
import { LAUNCHABLE_HARNESSES } from "../../shared/harnesses.mjs";
import { type Config, expandHome } from "../config.ts";
import { type Card, findCard, ownersOf, readClankers, taskOwnerHost } from "../clankers.ts";
import { leaderboard, listRuns } from "../runs.ts";
import { parityFile } from "../run-news.ts";
import { mirrorFile } from "../runlog.ts";
import { type RunnerHub, RunnerLost, type RunnerOp, RunnerUnavailable } from "../runners.ts";
import { type Run, runProcess } from "./herdr.ts";
import { createFollowTask, FOLLOW_DEFAULTS, type FollowInput, type FollowOptions, follow, listFollowing, type Watcher } from "./follow.ts";
import type { Herdr } from "./herdr.ts";
import { type Org, parseHeading } from "./org.ts";
import { TaskCommands } from "../task-commands.ts";
import { User, user } from "../user.ts";
import type { CreatedTasks } from "../created.ts";

export type ReviewRequest = {
	action: "start" | "advance" | "human";
	file: string;
	heading: string;
	revision: string;
	commit: string;
	authorization?: string;
	permissions?: string;
	checks?: string;
	human?: string[];
	agent?: string;
	note?: string;
};

export type ReviewResult = {
	id: string;
	state: string;
	review: { phase: string; review: string; commit: string; round: number; host: string; agent: string };
};

export type QueueRequest = {
	file: string;
	title: string;
	body: string;
	host: string;
	/** The agent the dispatcher starts; June's config default, pi without one. */
	agent?: string;
	/** Roster agents (or harness names, an unnamed worker) to choose among, in order, written as :AGENTS: in place of
	 * :AGENT:; the dispatcher gives the task to the first free one, unless a later one would lose quota soon. */
	agents?: readonly string[];
	dir?: string;
	/** The task never edits its directory, so it runs beside other tasks there (:SHARE_DIR: yes). */
	shareDir?: boolean;
	/** true: the user reviews at LOOK; false: waived; "agent": a standing independent agent review (REVIEW agent). */
	review: boolean | "agent";
	/** Stable across a tool's replay, so a rerun finds its own heading instead of writing a second one. */
	key: string;
	/** When the dispatcher may start it, as org-edit date takes it, such as `2026-11-07 09:30` or `fri 9:30`; unset starts now. */
	scheduled?: string;
	/** Explicit deployment approval for the next dispatch only. */
	deployment?: ScopedApproval;
};

/** The agents June may choose for a task: `dispatch.agents`, or her default agent alone. */
export function dispatchAgents(dispatch: Config["dispatch"]): readonly string[] {
	return dispatch.agents ?? [dispatch.agent ?? "pi"];
}

/** The agents org-dispatch can start, as its `org-dispatch-launchable` lists them. */
export const LAUNCHABLE = LAUNCHABLE_HARNESSES;

/** The clankers in clankers/ beside SOUL.org: June's named agents. */
export function clankerCards(config: Pick<Config, "soulFile">): Card[] {
	return config.soulFile ? readClankers(dirname(config.soulFile)) : [];
}

/** Names June may list in AGENTS: roster agents with usable cards, and the harnesses she may choose. */
function checkAgents(names: readonly string[] | undefined, agents: readonly string[], roster: readonly Card[]): void {
	if (!names) return;
	if (names.length === 0) throw new Error("agents lists at least one clanker or harness");
	for (const name of names) {
		if (agents.includes(name)) continue;
		const card = roster.find((c) => c.slug === name);
		if (!card) throw new Error(`${name} is neither a clanker (${roster.map((c) => c.slug).join(", ") || "none yet"}) nor one of ${agents.join(", ")}; use the clankers' lowercase names`);
		if (card.problems.length) throw new Error(`${card.name}'s card has problems: ${card.problems.join("; ")}`);
	}
	if (new Set(names).size !== names.length) throw new Error("agents names each agent once");
}

/** Agents the dispatcher could start that June's config does not let her choose. */
export function disabledAgents(dispatch: Config["dispatch"]): string[] {
	const agents = dispatchAgents(dispatch);
	return LAUNCHABLE.filter((agent) => !agents.includes(agent));
}

function checkAgent(agent: string | undefined, agents: readonly string[]): void {
	if (agent === undefined || agents.includes(agent)) return;
	if ((LAUNCHABLE as readonly string[]).includes(agent))
		throw new Error(`The dispatcher can run ${agent}, but June's config does not enable it: dispatch.agents allows only ${agents.join(", ")}. ${User()} can add ${agent} there; do not route around it with tags`);
	throw new Error(`The agent is one of ${agents.join(", ")}`);
}

/**
 * Clankers a resume note names that do not run the task: their card names, as written, at word boundaries. A note
 * that names only other clankers hands the work over in words while the drawer keeps the old agent, so the dispatcher
 * would wake the wrong one (Pax on November 29, told Biggs was taking over). Empty when the note also names one of
 * the task's own agents, or names none.
 */
export function strangersIn(note: string, roster: readonly Card[], current: readonly string[]): string[] {
	const named = roster.filter((card) => new RegExp(`(?<![\\p{L}\\p{N}])${card.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(note));
	if (named.some((card) => current.includes(card.slug))) return [];
	return named.map((card) => card.name);
}

/** One date and an optional start time, without a range, repeater, or warning, which a one-off queued task has no use for. */
const START = /^<\d{4}-\d{2}-\d{2} [A-Za-z]{2,3}(?: \d{2}:\d{2})?>$/;

/**
 * The host a task can run on: HOST when one of its candidates works there or is a plain harness, which runs on any
 * host; otherwise the first clanker's own host, since each dispatcher starts only the clankers on its machine.
 */
export function hostFor(host: string, names: readonly string[], roster: readonly Card[], hosts: readonly string[]): string {
	const cards = names.map((name) => findCard(roster, name));
	if (!cards.length || cards.some((card) => !card?.host || card.host === host)) return host;
	const first = cards[0]!.host!;
	return hosts.includes(first) ? first : host;
}

function checkScopedApproval(field: "liveContent" | "deployment", approval: ScopedApproval): void {
	for (const key of ["target", "actions", "limits"] as const) {
		const value = typeof approval === "object" && approval !== null ? approval[key] : undefined;
		if (typeof value !== "string" || !value.trim() || value.length > 4000 || /\p{Cc}/u.test(value))
			throw new Error(`${field}.${key} must be one non-empty line, at most 4000 characters`);
	}
}

export function checkRequest(request: QueueRequest, dispatch: Config["dispatch"], roster: readonly Card[] = []): void {
	const { hosts } = dispatch;
	if (!hosts.includes(request.host)) throw new Error(`June may queue only for ${hosts.join(", ")}; ${request.host} has no dispatcher she may use`);
	checkAgent(request.agent, dispatchAgents(dispatch));
	checkAgents(request.agents, dispatchAgents(dispatch), roster);
	if (/[\n\r]/.test(request.title) || request.title.trim() !== request.title || request.title === "")
		throw new Error("The title is one line without surrounding spaces");
	if (startsWithTaskState.test(request.title) || /\s:[\w@#%:]+:$/.test(request.title))
		throw new Error("The title must not carry a keyword or tags");
	// Second-level headings and below are fine; a first-level one would split the task in two.
	if (/^\* /m.test(request.body)) throw new Error("The body must not contain a first-level heading");
	if (/^\s*:(PROPERTIES|END):/m.test(request.body)) throw new Error("The body must not contain a property drawer");
	if (request.dir !== undefined && !request.dir.startsWith("/") && !request.dir.startsWith("~/"))
		throw new Error("dir is an absolute or ~/ path");
	if (request.scheduled !== undefined && (/[\n\r<>\[\]]/.test(request.scheduled) || request.scheduled.trim() === ""))
		throw new Error("scheduled is one line, such as 2026-11-07 09:30 or fri 9:30, without brackets");
	if (request.deployment !== undefined) {
		checkScopedApproval("deployment", request.deployment);
		if (request.review === "agent") throw new Error("Scoped deployment approval cannot be combined with agent review");
	}
}

export type TaskParts = { reason: string; scope: string; checklist: readonly string[] };

/**
 * The body June writes, built here rather than by the model so it always has the same shape: who queued it and why
 * (the dispatcher tells the agent the user set the AUTO), then Scope and a checkbox Checklist.
 */
export function taskBody(parts: TaskParts): string {
	const line = (text: string, what: string) => {
		const flat = text.trim();
		if (flat === "" || /[\n\r]/.test(flat)) throw new Error(`${what} is one non-empty line`);
		return flat;
	};
	const scope = parts.scope.trim().replace(/\n{3,}/g, "\n\n");
	if (scope === "") throw new Error("scope is required");
	if (parts.checklist.length === 0) throw new Error("checklist needs at least one item");
	const items = parts.checklist.map((item) => `- [ ] ${line(item, "Each checklist item").replace(/^-\s*(\[[ X]\]\s*)?/, "")}`);
	return [`Queued by June: ${line(parts.reason, "reason")}`, "", "** Scope", scope, "", "** Checklist", ...items].join("\n");
}

/** The checkout June runs from, where a fix to her goes; a Nix store copy cannot be changed. */
const SOURCE = join(import.meta.dirname, "..", "..");

/**
 * The task june_improve writes: the user's words on one line, so nothing in them can start a heading, June's reading,
 * and where the agent reads the conversation itself, which stays on the daemon's host rather than in synced Org.
 */
export function improveBody(complaint: string, gap: string, since: Date, host: string): string {
	const words = complaint.replace(/\s+/g, " ").trim();
	if (words === "") throw new Error("complaint is required");
	const scope = [
		`${User()} hit a gap while talking to June and asked for it to be fixed. In their words: «${words}»`,
		"",
		`June's reading: ${gap.replace(/\s+/g, " ").trim()}`,
		"",
		`The conversation is on ${host}: read it there with =june transcript --since ${since.toISOString()} --detail=, or =--json= for the raw entries, rather than relying on the summary above. Keep it out of Org, which syncs to other devices.`,
		"",
		`Fix it in June's code, prompt, skills, or tools, whichever fits. If the cause is somewhere else, such as org-dispatch or a skill in another repository, say so, and fix it there only when that is clearly within reach. Do not restart =june.service= or rebuild the system; say in the outcome what ${user()} must do to apply the change.`,
	].join("\n");
	return taskBody({
		reason: `${User()} asked June to fix a gap in what she can do.`,
		scope,
		checklist: [
			"Read the conversation with june transcript and work out what June did and why.",
			"Find the cause and make the smallest change that closes the gap.",
			"Add or adjust tests and run the full check.",
			`Record what changed and what ${user()} must do to apply it, such as restarting June or rebuilding.`,
		],
	});
}

/**
 * An agenda Org file June may write: never asana.org (rebuilt from Asana) or anything else in feeds/, the inbox, archives,
 * the trash, or a file with a Syncthing conflict copy beside it, and only files on the agenda, where the dispatcher and the user's phone see them.
 */
export async function writable(org: Org, config: Config, file: string): Promise<string> {
	const path = await org.file(file);
	const name = basename(path);
	const rel = org.rel(path);
	if (name === "asana.org" || name === "inbox.org" || name === "archive.org" || name === "trash.org" || rel.startsWith("feeds/") || /(^|\/)archive\//.test(rel) || name.includes(".sync-conflict-"))
		throw new Error(`June does not write ${rel}`);
	const siblings = await readdir(dirname(path));
	if (siblings.some((f) => f.startsWith(name.replace(/\.org$/, ".sync-conflict-"))))
		throw new Error(`${rel} has a Syncthing conflict copy beside it; resolve it with the org-conflicts skill, then retry`);
	const agenda = await readFile(config.org.agendaFiles, "utf8").catch(() => {
		throw new Error(`No agenda list at ${config.org.agendaFiles}; the dispatcher has not run on this host`);
	});
	if (!agenda.split("\n").includes(path)) throw new Error(`${rel} is not an agenda file, so neither the dispatcher nor the agenda would see it`);
	return path;
}

export type ProjectRequest = {
	project: string;
	title: string;
	github?: string;
	dir?: string;
};

export type PlanTask = {
	/** Short name other tasks in the plan use in `depends`. */
	key: string;
	file: string;
	title: string;
	body: string;
	/** Keys of earlier or later tasks in this plan, or `id:UUID` of tasks already in Org. */
	depends?: readonly string[];
	host?: string;
	agent?: string;
	agents?: readonly string[];
	dir?: string;
	shareDir?: boolean;
	review?: boolean | "agent";
};

export type PlanRequest = {
	/** Stable across a replay; `org-dispatch plan` derives every ID from it. */
	key: string;
	title: string;
	/** Where the plan's table of tasks goes. */
	file: string;
	tasks: readonly PlanTask[];
};

export type PlannedTask = { key: string; id: string; file: string; title: string; host: string; depends: string[] };

export type ScopedApproval = { target: string; actions: string; limits: string };

export type ResumeRequest = {
	file: string;
	heading: string;
	expected: "TODO" | "LOOK" | "HOLD";
	host: string;
	/** Unset keeps the task's agent, or org-edit fills the default. */
	agent?: string;
	/** `id:UUID` prerequisites to add in the same save, so the task never sits AUTO without them. */
	depends?: readonly string[];
	/** Required for scoped approval, including retention or revocation of live-content approval. */
	revision?: string;
	/** Omit to retain approval for unchanged scope; "none" revokes it. Never grants code deployment. */
	liveContent?: ScopedApproval | "none";
	/** Explicit approval for the next dispatch only. */
	deployment?: ScopedApproval;
	note: string;
	key: string;
};

export type StopTaskRequest = {
	file: string;
	heading: string;
	revision: string;
	note: string;
	key: string;
};

type RescheduleRequest = StopTaskRequest & { scheduled: string };

export type ReassignRequest = StopTaskRequest & {
	/** Clanker slugs or harness names, in order, written as :AGENTS: in place of :AGENT:. */
	agents: readonly string[];
};

export type RemoveDependenciesRequest = {
	file: string;
	heading: string;
	expected: "TODO" | "LOOK" | "HOLD" | "AUTO";
	revision: string;
	remove: readonly string[];
	note: string;
	key: string;
};

export type TaskUpdate = {
	file: string;
	heading: string;
	revision: string;
	title?: string;
	scope?: string;
	note: string;
	key: string;
};

export class Dispatch {
	readonly #org: Org;
	readonly #config: Config;
	readonly #run: Run;

	readonly #commands: TaskCommands;
	readonly #runners: (Pick<RunnerHub, "command"> & Partial<Pick<RunnerHub, "connected">>) | undefined;
	readonly #created: CreatedTasks | undefined;

	/** RUNNERS, the runner channel (src/runners.ts), checks or stops remote workers on other dispatch hosts. */
	constructor(org: Org, config: Config, run: Run = runProcess, commands = new TaskCommands(run), runners?: Pick<RunnerHub, "command"> & Partial<Pick<RunnerHub, "connected">>, created?: CreatedTasks) {
		this.#org = org;
		this.#config = config;
		this.#run = run;
		this.#commands = commands;
		this.#runners = runners;
		this.#created = created;
	}

	/** Where the dispatcher runs the task whose heading TEXT is in FILE: its HOST, else its clanker's or file owner's host, else the default. */
	#hostIn(text: string, file: string): string | undefined {
		const abs = isAbsolute(file) ? file : join(this.#config.org.root, file);
		return taskOwnerHost({
			text,
			file: abs,
			cards: clankerCards(this.#config),
			allowedHosts: this.#config.dispatch.hosts,
			defaultHost: this.#config.dispatch.host ?? this.#config.dispatch.hosts[0],
		});
	}

	/**
	 * The other dispatch host that owns the task, as this host's copy of Org says, with the task's file; undefined for
	 * this host's own tasks, without a runner channel, or when the task cannot be read here, which leaves the local path
	 * and its refusals exactly as they were.
	 */
	async #owner(file: string, heading: string): Promise<{ host: string; file: string } | undefined> {
		if (this.#runners === undefined) return undefined;
		const task = await this.#org.read(file, heading).catch(() => undefined);
		if (task === undefined) return undefined;
		const host = this.#hostIn(task.text, task.file);
		if (host === undefined || host === this.#config.herdr.host || !this.#config.dispatch.hosts.includes(host)) return undefined;
		return { host, file: task.file };
	}

	/** Send OP to the owner's runner, which runs the same checks there; nothing is ever applied to this host's copy instead. */
	async #routed(op: RunnerOp, owner: { host: string; file: string }, request: Record<string, unknown>): Promise<Record<string, unknown>> {
		try {
			const result = await this.#runners!.command(owner.host, op, { ...request, file: owner.file });
			return { ...(result && typeof result === "object" ? result : { result }), host: owner.host, via: "runner", copy: `Written in ${owner.host}'s copy of Org; this host's copy shows it once Syncthing has synced` };
		} catch (error) {
			if (error instanceof RunnerUnavailable)
				throw new Error(`${error.message} The task runs on ${owner.host}, and only ${owner.host} may change it: do not apply this to this host's copy, queue it for later or retry it on a timer. Tell ${user()} ${owner.host} needs to be awake and connected.`, { cause: error });
			if (error instanceof RunnerLost)
				throw new Error(`${error.message}. Do not send it again blindly: read the task again once ${owner.host}'s copy has synced, and inspect the agent, before deciding what happened.`, { cause: error });
			throw error;
		}
	}

	/** Whether remote HOST's connected runner supports terminal-only CAP (Layer 2 single-writer Org). */
	#remoteSupports(host: string, cap: string): boolean {
		return this.#runners?.connected?.(host)?.capabilities.includes(cap) === true;
	}

	/** Verify active run state and session settlement on remote runner hosts (zero Org writes on runner hosts). */
	async #verifyRemoteWorkers(
		ownerHost: string,
		taskId: string | undefined,
		sessions: readonly { host: string; agent: string; session: string }[],
	): Promise<string[]> {
		const hosts = new Set<string>([ownerHost]);
		for (const s of sessions) {
			if (s.host !== this.#config.herdr.host && this.#config.dispatch.hosts.includes(s.host)) hosts.add(s.host);
		}
		const checked: string[] = [];
		for (const host of hosts) {
			if (host === this.#config.herdr.host) continue;
			try {
				await this.#runners!.command(host, "check-worker", {
					...(host === ownerHost && taskId ? { taskId } : {}),
					sessions: sessions.filter((s) => s.host === host).map(({ agent, session }) => ({ agent, session })),
				});
				checked.push(host);
			} catch (error) {
				if (error instanceof RunnerUnavailable)
					throw new Error(`${error.message} The task runs on ${host}, and ${host} must be checked before changing it: do not apply this blindly. Tell ${user()} ${host} needs to be awake and connected.`, { cause: error });
				if (error instanceof RunnerLost)
					throw new Error(`${error.message}. Wait until ${host} reconnects before retrying.`, { cause: error });
				throw error;
			}
		}
		return checked;
	}

	/** Update only title/Scope under the dispatcher's lock, with revision and replay guards. */
	async updateTask(request: TaskUpdate) {
		const path = await this.#target(request.file);
		const owner = await this.#owner(request.file, request.heading);
		let env: Record<string, string | null> | undefined;
		if (owner) {
			if (this.#remoteSupports(owner.host, "check-worker")) {
				const read = await this.#org.read(request.file, request.heading);
				const taskId = request.heading.startsWith("id:") ? request.heading.slice(3) : /^[ \t]*:ID:[ \t]+(\S+)/m.exec(read.text)?.[1];
				const checked = await this.#verifyRemoteWorkers(owner.host, taskId, read.herdrSessions);
				env = { ORG_EDIT_OWNER_CHECKED: checked.join(",") };
			} else {
				return this.#routed("update-task", owner, request);
			}
		}
		const { file: _, heading, key, ...spec } = request;
		const out = await this.#commands.edit(["update-task", path, heading, JSON.stringify({ ...spec, request: key })], 120_000, undefined, env).catch((error: Error) => {
			if (/usage: org-edit/.test(error.message) && !/update-task FILE HEADING JSON/.test(error.message))
				throw new Error(`The installed org-edit cannot update task content yet and wrote nothing; ${user()} needs to update June's Nix input and activate the updated Org commands. Do not bypass it with text edits.`);
			throw error;
		});
		try {
			return { file: this.#org.rel(path), ...JSON.parse(out.trim().split("\n").at(-1)!) };
		} catch (cause) {
			throw new Error("org-edit update-task did not return a result; re-read the task before retrying", { cause });
		}
	}

	#target(file: string): Promise<string> {
		return writable(this.#org, this.#config, file);
	}

	/** Create metadata only, then refresh the dispatcher's agenda before any task can be queued here. */
	async createProject(request: ProjectRequest) {
		const result = await this.#commands.author<{ file: string; created: boolean; directory: string }>("create-project", JSON.stringify({
			...request, github: request.github || undefined, dir: request.dir || undefined,
		}));
		await this.#target(result.file);
		return result;
	}

	/** Queue once. An initial start and the AUTO heading are published together. */
	async queue(request: QueueRequest) {
		if (request.scheduled === "") request = { ...request, scheduled: undefined };
		const roster = clankerCards(this.#config);
		checkRequest(request, this.#config.dispatch, roster);
		const path = await this.#target(request.file);
		// Naming no agent gives the task to the clankers that own its file, as the dispatcher would.
		const owners = request.agent || request.agents?.length ? [] : ownersOf(roster, path).map((c) => c.slug);
		const names = request.agents?.length ? request.agents : request.agent ? [request.agent] : owners;
		const host = hostFor(request.host, names, roster, this.#config.dispatch.hosts);
		const { file: _, key, ...rest } = request;
		const spec = { ...rest, host };
		const payload = JSON.stringify({
			...spec, request: key, defaultAgent: this.#config.dispatch.agent ?? "pi",
			...(owners.length ? { ownerAgents: owners } : {}),
		});
		const args = request.deployment !== undefined ? ["queue-task", "--deployment", path, payload] : ["queue-task", path, payload];
		const result = await this.#commands.author<{ written: boolean; id: string; heading: string; scheduled?: string }>(...args).catch((error: Error) => {
			if (request.deployment !== undefined && /Not a writable agenda file: --deployment/i.test(error.message))
				throw new Error(`The installed org-edit cannot carry scoped deployment approval when queueing a task yet and wrote nothing. ${user()} needs to update June's checkout and restart june-host.service (or update June's Nix input and activate) on the editing and launching hosts. Keep the deployment approval intact and queue the task after activation.`, { cause: error });
			throw error;
		});
		return { file: this.#org.rel(path), ...result, ...(host !== request.host ? { host, movedFrom: request.host } : {}) };
	}

	/**
	 * Write a plan of connected tasks through `org-dispatch plan`, which assigns stable IDs, writes `:DEPENDS:` edges,
	 * checks the graph, and starts nothing. A replay with the same key and tasks finds what the first run wrote.
	 */
	async plan(request: PlanRequest): Promise<PlannedTask[]> {
		if (!/^[\w-]+$/.test(request.key)) throw new Error("plan key is a plain name");
		if (request.tasks.length === 0) throw new Error("A plan needs at least one task");
		const keys = new Set<string>();
		for (const task of request.tasks) {
			if (!/^[a-z0-9][a-z0-9_-]*$/i.test(task.key) || keys.has(task.key)) throw new Error(`Task key ${task.key} must be a unique plain name`);
			keys.add(task.key);
		}
		const defaultHost = this.#config.dispatch.host ?? this.#config.dispatch.hosts[0]!;
		const defaultAgent = this.#config.dispatch.agent ?? "pi";
		const tasks = [];
		for (const task of request.tasks) {
			const host = task.host ?? defaultHost;
			checkRequest(
				{ file: task.file, title: task.title, body: task.body, host, agent: task.agent, ...(task.agents ? { agents: task.agents } : {}), dir: task.dir, review: task.review ?? true, key: request.key },
				this.#config.dispatch,
				clankerCards(this.#config),
			);
			if (task.dir !== undefined && !(await stat(expandHome(task.dir)).catch(() => undefined))?.isDirectory())
				throw new Error(`dir ${task.dir} is not a directory`);
			for (const ref of task.depends ?? []) {
				if (ref === task.key) throw new Error(`${task.key} cannot depend on itself`);
				if (!keys.has(ref) && !/^id:[0-9A-Za-z-]{8,64}$/.test(ref)) throw new Error(`${task.key} depends on ${ref}, which is neither a task key in this plan nor id:UUID`);
			}
			const path = await this.#target(task.file);
			const owners = task.agent || task.agents?.length ? [] : ownersOf(clankerCards(this.#config), path).map((c) => c.slug);
			const names = task.agents?.length ? task.agents : task.agent ? [task.agent] : owners;
			tasks.push({
				key: task.key,
				file: this.#org.rel(path),
				title: task.title,
				body: task.body.trim(),
				host: hostFor(host, names, clankerCards(this.#config), this.#config.dispatch.hosts),
				...(task.agents?.length ? { agents: [...task.agents] } : owners.length ? { agents: owners } : { agent: task.agent ?? defaultAgent }),
				...(task.depends?.length ? { depends: [...task.depends] } : {}),
				...(task.dir ? { dir: task.dir } : {}),
				...(task.shareDir ? { shareDir: true } : {}),
				...(task.review === false || task.review === "agent" ? { review: task.review } : {}),
			});
		}
		if (/[\n\r]/.test(request.title) || !request.title.trim()) throw new Error("The plan title is one non-empty line");
		const spec = { key: request.key, title: request.title.trim(), file: this.#org.rel(await this.#target(request.file)), tasks };
		// The spec is runtime input, kept out of synced Org and removed once the dispatcher has read it.
		const dir = await mkdtemp(join(tmpdir(), "june-plan-"));
		let written: { id: string; file: string }[];
		try {
			const path = join(dir, "plan.json");
			await writeFile(path, JSON.stringify(spec), { mode: 0o600 });
			written = await this.#commands.author("plan", path);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
		if (!Array.isArray(written) || written.length !== tasks.length) throw new Error("org-dispatch plan returned a different number of tasks");
		const ids = new Map(tasks.map((task, i) => [task.key, written[i]!.id]));
		// Emacs reports true file names.
		const root = await realpath(this.#config.org.root);
		return tasks.map((task, i) => ({
			key: task.key,
			id: written[i]!.id,
			file: relative(root, written[i]!.file),
			title: task.title,
			host: task.host,
			depends: (task.depends ?? []).map((ref) => ids.get(ref) ?? ref.slice(3)),
		}));
	}

	/** Resume the same heading, with Org applying the state, tags, and LOGBOOK entry in one save. */
	async resume(request: ResumeRequest, herdr: Herdr) {
		if (!this.#config.dispatch.hosts.includes(request.host)) throw new Error(`No allowed dispatcher on ${request.host}`);
		if (!states.resumable.includes(request.expected)) throw new Error("Only TODO, LOOK, or HOLD tasks can resume");
		if (request.agent !== undefined) {
			const agents = dispatchAgents(this.#config.dispatch);
			if (!agents.includes(request.agent)) {
				const roster = clankerCards(this.#config);
				const card = findCard(roster, request.agent);
				if (!card) checkAgent(request.agent, agents);
				else {
					if (card.problems.length) throw new Error(`${card.name} cannot be used: ${card.problems.join("; ")}`);
					if (card.host && card.host !== request.host) throw new Error(`${card.name} works on ${card.host}, not ${request.host}`);
				}
			}
		}
		if (!request.note.trim() || /[\n\r]/.test(request.note)) throw new Error(`note must be one non-empty line recording ${user()}'s instruction`);
		for (const ref of request.depends ?? [])
			if (!/^id:[0-9A-Za-z][0-9A-Za-z-]{0,63}$/.test(ref)) throw new Error(`depends takes id:UUID of existing Org tasks, not ${ref}`);
		const path = await this.#target(request.file);
		const task = await this.#org.read(request.file, request.heading);
		const properties = task.text.split(/\n\*+ /, 1)[0]!;
		const replay = properties.split("\n").some((line) => line.trim() === `:JUNE_REQUEST: ${request.key}`);
		for (const field of ["liveContent", "deployment"] as const) {
			const approval = request[field];
			if (approval === undefined || (field === "liveContent" && approval === "none")) continue;
			checkScopedApproval(field, approval as ScopedApproval);
		}
		if (request.deployment !== undefined) {
			if (!request.revision) throw new Error("Scoped deployment approval needs the fresh revision from org_read_task");
			if (request.liveContent !== undefined && request.liveContent !== "none")
				throw new Error("Cannot combine deployment approval with live-content approval");
		}
		if (request.revision !== undefined && !/^[0-9a-f]{64}$/.test(request.revision)) throw new Error("revision must be the SHA256 returned by org_read_task");
		if (!replay) {
			if ((request.liveContent !== undefined || /^:LIVE_CONTENT(?:_SCOPE)?:/m.test(properties)) && !request.revision)
				throw new Error("Live-content approval needs the fresh revision from org_read_task, including when retaining or revoking it");
			if (request.revision && request.revision !== task.revision) throw new Error("task revision changed; read the task again");
			if (request.agent === undefined) {
				const current = (/^[ \t]*:AGENTS?:[ \t]+(.+)$/m.exec(properties)?.[1] ?? "").trim().split(/\s+/).filter(Boolean);
				const strangers = strangersIn(request.note, clankerCards(this.#config), current);
				if (strangers.length > 0)
					throw new Error(`Your note names ${strangers.join(" and ")}, but the task runs as ${current.join(" ") || "its default agent"}, so the dispatcher would wake that agent, not ${strangers.join(" or ")}. Nothing was written. To hand it over, pass agent with the clanker's lowercase name; to keep its own agent, pass agent: ${current[0] ?? "its harness"}.`);
			}
			for (const host of new Set(task.herdrSessions.map((session) => session.host))) {
				const agents = await herdr.agents(host);
				// A live agent without a status is unknown, which counts as active.
				if (agents.some((agent) => ["working", "blocked", "unknown"].includes(agent.status) && task.herdrSessions.some((session) => session.host === host && session.session === agent.session)))
					throw new Error(`The task still has an active agent on ${host}; wait for it to finish`);
			}
		}
		const out = await this.#commands.edit([
			"todo", path, request.heading, "AUTO", "--expect", request.expected,
			"--request", request.key, "--host", request.host, ...(request.agent ? ["--agent", request.agent] : []),
			// Only when asked, so a plain resume still works with an org-edit that predates --depends.
			...(request.depends?.length ? ["--depends", request.depends.join(" ")] : []),
			...(request.liveContent === undefined ? [] : ["--live-content", request.liveContent === "none" ? "none" : JSON.stringify(request.liveContent)]),
			...(request.deployment === undefined ? [] : ["--deployment", JSON.stringify(request.deployment)]),
			...(request.revision ? ["--revision", request.revision] : []),
			"--note", request.note.trim(),
		], 120_000).catch((error: Error) => {
			// Parsing options precedes any edit, so an older org-edit refuses without writing.
			if (/unknown option --(?:deployment|live-content|revision)/.test(error.message)) {
				const approval = request.deployment === undefined ? "live-content" : "deployment";
				throw new Error(`The installed org-edit cannot carry scoped ${approval} approval yet and wrote nothing. ${user()} needs to update June's Nix input and activate the matching Org commands and prompts on all launching hosts. Keep the permission fields intact and use the supported resume command after activation.`);
			}
			if (/unknown option --depends/.test(error.message))
				throw new Error(`The installed org-edit cannot add dependencies yet and wrote nothing; ${user()} needs to update June's Nix input and rebuild. Do not resume the task without them, since it would launch early.`);
			throw error;
		});
		try {
			// Loading the agenda for --depends can log to stdout first, as org-dispatch plan does; the result is the last line.
			const result = JSON.parse(out.trim().split("\n").at(-1)!) as { id: string; title: string; host: string; agents?: string[]; depends?: string[]; written: boolean };
			// org-edit reports the task's whole DEPENDS, including edges it already had.
			return { ...result, depends: (result.depends ?? []).map((ref) => ref.replace(/^id:/, "")), file: this.#org.rel(path) };
		} catch (cause) {
			throw new Error("org-edit did not return a resume result; check the installed org-edit version", { cause });
		}
	}

	/** Park a dispatcher-owned run, then interrupt or kill exactly its labelled agent. */
	async stop(request: StopTaskRequest) {
		if (!/^id:[0-9A-Za-z][0-9A-Za-z-]{0,63}$/.test(request.heading)) throw new Error("heading must be id:UUID of the existing task");
		if (!/^[0-9a-f]{64}$/.test(request.revision)) throw new Error("revision must be the SHA256 returned by org_read_task");
		if (!request.note.trim() || /[\n\r]/.test(request.note)) throw new Error(`note must be one non-empty line recording ${user()}'s stop instruction`);
		const owner = await this.#owner(request.file, request.heading);
		if (owner) {
			if (this.#remoteSupports(owner.host, "stop-worker")) {
				const path = await this.#target(request.file);
				const taskId = request.heading.slice(3);
				let prep: { owned?: boolean; unowned?: boolean; session?: string; terminal?: string };
				try {
					prep = (await this.#runners!.command(owner.host, "stop-worker", { phase: "prepare", taskId, request: request.key, file: owner.file })) as typeof prep;
				} catch (error) {
					if (error instanceof RunnerUnavailable)
						throw new Error(`${error.message} The task runs on ${owner.host}, and only ${owner.host} can stop its worker: tell ${user()} ${owner.host} needs to be awake and connected.`, { cause: error });
					if (error instanceof RunnerLost)
						throw new Error(`${error.message}. Wait for ${owner.host} to reconnect and inspect the worker before retrying.`, { cause: error });
					throw error;
				}
				const parkedOut = await this.#commands.edit(
					["dispatch", "stop-park", JSON.stringify({
						file: path, heading: request.heading, revision: request.revision, request: request.key, note: request.note.trim(),
						...(prep.session ? { session: prep.session } : {}),
						...(prep.unowned ? { unowned: true } : {}),
					})],
					120_000,
				);
				const parked = JSON.parse(parkedOut.trim().split("\n").at(-1)!) as { id: string; title: string; state: string; replay: boolean; confirmed: boolean };
				if (prep.unowned) {
					return { id: parked.id, title: parked.title, state: parked.state, replay: parked.replay, stopped: true, outcome: "unowned", file: this.#org.rel(path) };
				}
				if (parked.confirmed) {
					await this.#runners!.command(owner.host, "stop-worker", { phase: "confirm", taskId, request: request.key }).catch(() => {});
					return { id: parked.id, title: parked.title, state: parked.state, replay: parked.replay, stopped: true, outcome: "confirmed", file: this.#org.rel(path) };
				}
				let stopped: { outcome?: string; terminal?: string };
				try {
					stopped = (await this.#runners!.command(owner.host, "stop-worker", { phase: "interrupt", taskId, request: request.key })) as typeof stopped;
				} catch (error) {
					throw new Error(`${(error as Error).message}. The task is parked at HOLD on ${this.#config.herdr.host}; inspect the worker on ${owner.host} and retry stop to confirm.`, { cause: error });
				}
				const confirmedOut = await this.#commands.edit(
					["dispatch", "stop-confirm", JSON.stringify({
						file: path, heading: request.heading, request: request.key, terminal: stopped.terminal ?? prep.terminal ?? "", outcome: stopped.outcome ?? "interrupted",
					})],
					120_000,
				);
				const confirmed = JSON.parse(confirmedOut.trim().split("\n").at(-1)!) as { id: string; title: string; state: string; stopped: boolean; outcome?: string };
				return { ...confirmed, replay: parked.replay, file: this.#org.rel(path) };
			}
			return this.#routed("stop-task", owner, { heading: request.heading, revision: request.revision, note: request.note.trim(), key: request.key });
		}
		if (!this.#config.dispatch.hosts.includes(this.#config.herdr.host)) throw new Error("No allowed local dispatcher");
		const path = await this.#target(request.file);
		const out = await this.#run([
			"org-edit", "stop-task", path, request.heading, "--revision", request.revision,
			"--request", request.key, "--note", request.note.trim(),
		], 120_000).catch((error: Error) => {
			if (/usage: org-edit todo\|schedule\|deadline/.test(error.message))
				throw new Error(`The installed org-edit cannot stop tasks yet and wrote nothing; ${user()} needs to update June's Nix input and activate it. Do not use raw terminal keys or hand-edit the task instead.`);
			throw new Error(`${error.message}. A stop may already have parked the task. Read it and inspect the agent; do not reassign or claim it stopped without confirmation. Retry this stop after inspection; the command recovers an existing pending stop.`, { cause: error });
		});
		try {
			const result = JSON.parse(out.trim().split("\n").at(-1)!) as { id: string; title: string; state: string; replay: boolean; stopped: boolean; outcome?: string };
			if (result.stopped !== true) throw new Error("missing stop confirmation");
			return { ...result, file: this.#org.rel(path) };
		} catch (cause) {
			throw new Error("org-edit did not confirm the stop; inspect task and agent before reassignment", { cause });
		}
	}

	/** Correct an unclaimed AUTO start without changing its state or replacing its follow. */
	async reschedule(request: RescheduleRequest) {
		const { file, heading, scheduled, revision, key, note } = request;
		const owner = await this.#owner(file, heading);
		let env: Record<string, string | null> | undefined;
		if (owner) {
			if (this.#remoteSupports(owner.host, "check-worker")) {
				const read = await this.#org.read(file, heading);
				const checked = await this.#verifyRemoteWorkers(owner.host, heading.startsWith("id:") ? heading.slice(3) : undefined, read.herdrSessions);
				env = { ORG_EDIT_OWNER_CHECKED: checked.join(",") };
			} else {
				return this.#routed("reschedule-task", owner, { heading, scheduled, revision, key, note });
			}
		}
		const path = await this.#target(file);
		const out = await this.#commands.edit([
			"reschedule-task", path, heading, scheduled, JSON.stringify({ revision, request: key, note }),
		], 120_000, undefined, env).catch((error: Error) => {
			if (/usage: org-edit todo\|schedule\|deadline/.test(error.message))
				throw new Error(`The installed org-edit cannot reschedule AUTO tasks and wrote nothing; ${user()} needs to update June's Nix input and activate it. Do not work around the refusal by editing the task directly.`);
			throw error;
		});
		try {
			const result = JSON.parse(out.trim().split("\n").at(-1)!) as { id: string; state: string | null; scheduled: string | null; written: boolean };
			if (heading !== `id:${result.id}` || typeof result.written !== "boolean" ||
				(result.written && (result.state !== "AUTO" || !START.test(result.scheduled ?? ""))))
				throw new Error("unexpected reschedule result");
			return { ...result, file: this.#org.rel(path) };
		} catch (cause) {
			throw new Error("org-edit did not confirm the new start; re-read the whole task before retrying", { cause });
		}
	}

	/** Park an unclaimed AUTO task at HOLD so its Scope and approvals can change before an explicit resume. */
	async pause(request: StopTaskRequest) {
		const { file, heading, revision, key, note } = request;
		if (!/^id:[0-9A-Za-z][0-9A-Za-z-]{0,63}$/.test(heading)) throw new Error("heading must be id:UUID of the queued task");
		if (!/^[0-9a-f]{64}$/.test(revision)) throw new Error("revision must be the SHA256 returned by org_read_task");
		if (!note.trim() || /[\n\r]/.test(note)) throw new Error(`note must be one non-empty line recording ${user()}'s instruction`);
		const owner = await this.#owner(file, heading);
		let env: Record<string, string | null> | undefined;
		if (owner) {
			if (this.#remoteSupports(owner.host, "check-worker")) {
				const read = await this.#org.read(file, heading);
				const checked = await this.#verifyRemoteWorkers(owner.host, heading.slice(3), read.herdrSessions);
				env = { ORG_EDIT_OWNER_CHECKED: checked.join(",") };
			} else {
				return this.#routed("pause-task", owner, { heading, revision, key, note: note.trim() });
			}
		}
		const path = await this.#target(file);
		const out = await this.#commands.edit([
			"pause-task", path, heading, JSON.stringify({ revision, request: key, note: note.trim() }),
		], 120_000, undefined, env).catch((error: Error) => {
			if (/usage: org-edit todo\|schedule\|deadline|not a resident Org command/.test(error.message))
				throw new Error(`The installed org-edit cannot pause queued AUTO tasks and wrote nothing; ${user()} needs to update June's Nix input and activate it.`);
			throw error;
		});
		try {
			const result = JSON.parse(out.trim().split("\n").at(-1)!) as { id: string; state: string | null; scheduled: string | null; written: boolean };
			if (heading !== `id:${result.id}` || typeof result.written !== "boolean" || (result.written && result.state !== "HOLD"))
				throw new Error("unexpected pause result");
			return { ...result, file: this.#org.rel(path) };
		} catch (cause) {
			throw new Error("org-edit did not confirm the pause; re-read the whole task before retrying", { cause });
		}
	}

	/** Withdraw the question a LOOK task puts to the user, once settled elsewhere; the task stays LOOK for review. */
	async withdraw(request: StopTaskRequest) {
		const { file, heading, revision, key, note } = request;
		if (!/^id:[0-9A-Za-z][0-9A-Za-z-]{0,63}$/.test(heading)) throw new Error("heading must be id:UUID of the asking task");
		if (!/^[0-9a-f]{64}$/.test(revision)) throw new Error("revision must be the SHA256 returned by org_read_task");
		if (!note.trim() || /[\n\r]/.test(note)) throw new Error(`note must be one non-empty line saying what settled the question`);
		const path = await this.#target(file);
		const out = await this.#commands.edit([
			"withdraw-question", path, heading, JSON.stringify({ revision, request: key, note: note.trim() }),
		], 120_000).catch((error: Error) => {
			if (/usage: org-edit todo\|schedule\|deadline|not a resident Org command/.test(error.message))
				throw new Error(`The installed org-edit cannot withdraw questions yet and wrote nothing; ${user()} needs to pull June on this host.`);
			throw error;
		});
		try {
			const result = JSON.parse(out.trim().split("\n").at(-1)!) as { id: string; state: string | null; written: boolean };
			if (heading !== `id:${result.id}` || typeof result.written !== "boolean") throw new Error("unexpected withdraw result");
			return { ...result, file: this.#org.rel(path) };
		} catch (cause) {
			throw new Error("org-edit did not confirm the withdrawal; re-read the task before retrying", { cause });
		}
	}

	/** Change who runs an unclaimed AUTO task, keeping its state, schedule, prerequisites and follow. */
	async reassign(request: ReassignRequest) {
		const { file, heading, revision, key, note, agents } = request;
		if (!/^id:[0-9A-Za-z][0-9A-Za-z-]{0,63}$/.test(heading)) throw new Error("heading must be id:UUID of the queued task");
		if (!/^[0-9a-f]{64}$/.test(revision)) throw new Error("revision must be the SHA256 returned by org_read_task");
		if (!note.trim() || /[\n\r]/.test(note)) throw new Error(`note must be one non-empty line recording ${user()}'s instruction`);
		const roster = clankerCards(this.#config);
		checkAgents(agents, dispatchAgents(this.#config.dispatch), roster);
		const owner = await this.#owner(file, heading);
		let env: Record<string, string | null> | undefined;
		if (owner) {
			if (this.#remoteSupports(owner.host, "check-worker")) {
				const read = await this.#org.read(file, heading);
				const checked = await this.#verifyRemoteWorkers(owner.host, heading.slice(3), read.herdrSessions);
				env = { ORG_EDIT_OWNER_CHECKED: checked.join(",") };
			} else {
				return this.#routed("reassign-task", owner, { heading, revision, key, note: note.trim(), agents: [...agents] });
			}
		}
		const path = await this.#target(file);
		const task = await this.#org.read(file, heading);
		const host = this.#hostIn(task.text, task.file);
		if (!env && host !== this.#config.herdr.host) throw new Error(`The task runs on ${host}; only that host's June or ${user()} can reassign it`);
		// The dispatcher picks only clankers on its own host, so a card elsewhere would leave the task waiting.
		for (const name of agents) {
			const card = findCard(roster, name);
			if (card?.host && card.host !== host) throw new Error(`${card.name} works on ${card.host}, not ${host}; this keeps the task on ${host}`);
		}
		const out = await this.#commands.edit([
			"reassign-task", path, heading, JSON.stringify({ revision, request: key, note: note.trim(), agents }),
		], 120_000, undefined, env).catch((error: Error) => {
			if (/usage: org-edit todo\|schedule\|deadline/.test(error.message))
				throw new Error(`The installed org-edit cannot reassign AUTO tasks and wrote nothing; ${user()} needs to update June's Nix input and activate it. Do not park, resume, duplicate or edit the task as a workaround.`);
			throw error;
		});
		try {
			const result = JSON.parse(out.trim().split("\n").at(-1)!) as { id: string; state: string | null; agents: string[]; scheduled: string | null; written: boolean };
			if (heading !== `id:${result.id}` || typeof result.written !== "boolean" ||
				(result.written && (result.state !== "AUTO" || result.agents.join(" ") !== agents.join(" "))))
				throw new Error("unexpected reassign result");
			return { ...result, file: this.#org.rel(path) };
		} catch (cause) {
			throw new Error("org-edit did not confirm the reassignment; re-read the whole task before retrying", { cause });
		}
	}

	/** Remove selected edges without launching work. A queued task is paused for a separate, reviewed resume. */
	async removeDependencies(request: RemoveDependenciesRequest, herdr: Herdr) {
		if (!/^id:[0-9A-Za-z][0-9A-Za-z-]{0,63}$/.test(request.heading)) throw new Error("heading must be id:UUID of the existing task");
		if (![...states.resumable, states.queued].includes(request.expected)) throw new Error("Only TODO, LOOK, HOLD, or AUTO tasks allow dependency removal");
		if (!/^[0-9a-f]{64}$/.test(request.revision)) throw new Error("revision must be the SHA256 returned by org_read_task");
		if (!request.remove.length || request.remove.some((ref) => !/^id:[0-9A-Za-z][0-9A-Za-z-]{0,63}$/.test(ref))) throw new Error("remove needs selected id:UUID dependency edges");
		if (!request.note.trim() || /[\n\r]/.test(request.note)) throw new Error(`note must be one non-empty line recording ${user()}'s instruction and any prose gate lifted`);
		const owner = await this.#owner(request.file, request.heading);
		let env: Record<string, string | null> | undefined;
		if (owner) {
			if (this.#remoteSupports(owner.host, "check-worker")) {
				const read = await this.#org.read(request.file, request.heading);
				const checked = await this.#verifyRemoteWorkers(owner.host, request.heading.slice(3), read.herdrSessions);
				env = { ORG_EDIT_OWNER_CHECKED: checked.join(",") };
			} else {
				return this.#routed("remove-dependencies", owner, { heading: request.heading, expected: request.expected, revision: request.revision, remove: [...request.remove], note: request.note.trim(), key: request.key });
			}
		}
		const path = await this.#target(request.file);
		const task = await this.#org.read(request.file, request.heading);
		const properties = task.text.split(/\n\*+ /, 1)[0]!;
		// A replay finds the task changed by its own write. Its receipt is in this host's
		// ledger; older versions kept the key in the drawer.
		const replay = properties.split("\n").some((line) => line.trim() === `:JUNE_DEPENDENCY_EDIT: ${request.key}`)
			|| (task.revision !== request.revision && await this.#commands.edit(["receipt", "remove-dependencies", path, request.key], 30_000)
				.then((out) => (JSON.parse(out.trim().split("\n").at(-1)!) as { written: boolean }).written === true)
				.catch(() => false));
		if (!replay) {
			if (task.revision !== request.revision) throw new Error("task revision changed; read the task again");
			for (const host of new Set(task.herdrSessions.map((session) => session.host))) {
				const agents = await herdr.agents(host);
				// A live agent without a status is unknown, which counts as active.
				if (agents.some((agent) => ["working", "blocked", "unknown"].includes(agent.status) && task.herdrSessions.some((session) => session.host === host && session.session === agent.session)))
					throw new Error(`The task still has an active agent on ${host}; wait for it to finish`);
			}
		}
		const out = await this.#commands.edit([
			"remove-dependencies", path, request.heading, "--expect", request.expected,
			"--revision", request.revision, "--remove", request.remove.join(" "), "--request", request.key, "--note", request.note.trim(),
		], 120_000, undefined, env).catch((error: Error) => {
			if (/usage: org-edit todo\|schedule\|deadline/.test(error.message))
				throw new Error(`The installed org-edit cannot remove dependencies yet and wrote nothing; ${user()} needs to update June's Nix input and rebuild. Do not edit DEPENDS by hand on an AUTO task.`);
			throw error;
		});
		try {
			const result = JSON.parse(out.trim().split("\n").at(-1)!) as { id: string; title: string; state: string; depends: string[]; written: boolean };
			return { ...result, file: this.#org.rel(path) };
		} catch (cause) {
			throw new Error("org-edit did not return a dependency removal result; re-read the task before retrying", { cause });
		}
	}

	/** Existing Org tasks carry the bounded review contract and immutable verdicts. */
	async review(request: ReviewRequest): Promise<ReviewResult> {
		if (!/^id:[0-9A-Za-z][0-9A-Za-z-]{0,63}$/.test(request.heading)) throw new Error("heading must be id:UUID");
		if (!/^[0-9a-f]{64}$/.test(request.revision)) throw new Error("revision must come from org_read_task");
		if (!/^[0-9a-f]{40}$/.test(request.commit)) throw new Error("commit must be the full Git SHA");
		if (request.agent) checkAgent(request.agent, dispatchAgents(this.#config.dispatch));
		const path = await this.#target(request.file);
		const { action, file: _file, heading, ...spec } = request;
		const out = await this.#run(["org-edit", "review", action, path, heading, JSON.stringify({
			...spec, ...(action === "human" ? { checks: request.human } : {}),
		})], 120_000).catch((error: Error) => {
			if (/usage: org-edit todo\|schedule\|deadline/.test(error.message))
				throw new Error("Installed org-edit lacks review handoffs and wrote nothing; update June's Nix input and activate the Org commands with approval. Do not imitate the transition with general state writes.");
			throw error;
		});
		return JSON.parse(out.trim().split("\n").at(-1)!) as ReviewResult;
	}

	/** Close a task June created, after she reviews its outcome. Org supplies CLOSED and logging. */
	async complete(file: string, heading: string) {
		const path = await this.#target(file);
		const task = await this.#org.read(file, heading);
		const own = task.text.split(/\n\*+ /, 1)[0]!;
		const lines = own.split("\n").slice(1);
		if (/^[ \t]*(SCHEDULED|DEADLINE|CLOSED):/.test(lines[0] ?? "")) lines.shift();
		const end = lines.findIndex((line) => line.trim() === ":END:");
		const properties: Record<string, string> = {};
		if (lines[0]?.trim() === ":PROPERTIES:" && end > 0) {
			for (const line of lines.slice(1, end)) {
				const match = /^[ \t]*:(\w+):[ \t]+(.+)$/.exec(line);
				if (match) properties[match[1]!.toUpperCase()] = match[2]!.trim();
			}
		}
		const id = properties.ID;
		const queued = properties.JUNE_REQUEST || /^june-.+$/.test(properties.PLAN_REQUEST ?? "");
		// June remembers the TODOs she created; older ones carry JUNE_CREATED, and queue/plan tasks the authorship line.
		const created = (id !== undefined && this.#created?.has(id) === true) || properties.JUNE_CREATED === "yes" || /^Queued by June: .+$/m.test(own);
		if (!id || !queued || !created)
			throw new Error("June may close only tasks she created; creation evidence is missing (a resume request alone does not prove ownership)");
		const state = parseHeading(task.text.split("\n")[0]!, task.line)?.state;
		if (state !== "LOOK" && state !== "DONE") throw new Error(`Expected LOOK, found ${state ?? "no state"}; read the task again`);
		if (state === "DONE") return { file: task.file, id, state, written: false };
		await this.#commands.edit(["todo", path, `id:${id}`, "DONE", "--expect", "LOOK"], 60_000);
		return { file: task.file, id, state: "DONE", written: true };
	}

	/** Run this host's dispatcher now, the same unit its timer starts, then report what it would launch. */
	async nudge(): Promise<string> {
		await this.#run(["systemctl", "--user", "start", "org-dispatch.service"], 300_000);
		const scan = await this.#run(["org-dispatch", "scan"], 60_000);
		return scan.trim() || "Nothing waiting to launch.";
	}

	/** Start this host's dispatcher without waiting for it, so a task June just wrote launches now. */
	async kick(): Promise<void> {
		await this.#run(["systemctl", "--user", "start", "--no-block", "org-dispatch.service"], 30_000);
	}
}

/** One id per state directory, so request keys stay unique if the database is ever recreated. */
export function instanceId(stateDir: string): string {
	const file = join(stateDir, "instance");
	if (!existsSync(file)) writeFileSync(file, `${randomUUID()}\n`, { mode: 0o600 });
	return readFileSync(file, "utf8").trim();
}

export function createDispatchExtension(
	config: Config,
	org: Org,
	herdr: Herdr,
	instance: string,
	run: Run = runProcess,
	followOptions: FollowOptions = FOLLOW_DEFAULTS,
	database?: string,
	commands = new TaskCommands(run),
	runners?: Pick<RunnerHub, "command">,
	created?: CreatedTasks,
	watcher?: Watcher,
): Extension {
	const dispatch = new Dispatch(org, config, run, commands, runners, created);
	// The follow shares run-state news with the run-log subscriptions on this host (src/subscriptions.ts).
	const followTask = createFollowTask(org, herdr, followOptions, {
		mode: config.subscriptions?.mode ?? "off",
		host: config.herdr.host,
		...(database ? { parity: parityFile(dirname(database)), carried: (h: string) => h !== config.herdr.host && config.dispatch.hosts.includes(h) && existsSync(mirrorFile(dirname(database), h)) } : {}),
	});
	if (watcher) watcher.follow = (tx, input, conversationId) => follow(tx, followTask, input, conversationId);
	const minute = followOptions.minuteMs ?? 60_000;
	const hosts = config.dispatch.hosts;
	const defaultHost = config.dispatch.host ?? hosts[0];
	const defaultAgent = config.dispatch.agent ?? "pi";
	const agents = dispatchAgents(config.dispatch);
	const agentParameter = (description: string) => opt(union(agents.map((agent) => lit(agent)), { description }));
	const agentsParameter = (fallback = "Omitting both agent and agents gives a task in an owned file to its owners") => opt(arr(str(), {
		minItems: 1,
		description: `Preferred way to assign clankers: ordered list of clanker slugs (from your team section / clankers_status) or fallback harness names (${agents.join(", ")}), written as :AGENTS:. The dispatcher picks the first free candidate on launch (unless a later one would lose quota at a reset within hours) and uses the rest for handoff. Use your judgment to pick suitable clankers proactively unless ${user()} names one; set host to match your first-choice clanker's host. ${fallback}`,
	}));
	const deploymentParameter = () => opt(obj({
		target: str({ description: "Exact approved hosts, services, apps/devices, or other deployment targets and the change to roll out" }),
		actions: str({ description: "Only the deployment, activation, installation, and verification steps the user explicitly approved (such as nixos-deploy switches or APK installs), including targeted rollback if approved" }),
		limits: str({ description: "Approved conditions, preserved state, rollback requirements, and exclusions; anything outside the named targets and actions stays forbidden" }),
	}, { description: "Only explicit user approval for this dispatch. Each field is one line, at most 4000 characters. Keep credentials out." }));
	// Say what the dispatcher could run but June may not choose, so she gives one accurate answer instead of a workaround.
	const disabled = disabledAgents(config.dispatch);
	const agentNote = disabled.length === 0
		? ""
		: ` The dispatcher can also run ${disabled.join(" and ")}, but ${user()} has not enabled ${disabled.length === 1 ? "it" : "them"} for you: dispatch.agents in your config lists only ${agents.join(", ")}. If ${user()} asks for ${disabled.join(" or ")}, say exactly that and that adding it to dispatch.agents enables it; never add agent tags such as :${disabled[0]}:, edit the drawer, or give the work to another agent instead.`;
	/** Write the task, follow it once whether this call wrote it or a replay found it, and start this host's dispatcher. */
	const queueAndFollow = async (request: QueueRequest, followIt: (input: FollowInput) => Promise<unknown>): Promise<string> => {
		const result = await dispatch.queue(request);
		// The queue may move the task to its clanker's host; follow and start the dispatcher where it will run.
		const host = result.host ?? request.host;
		if (result.id !== undefined) await followIt({ id: result.id, title: request.title, host, queuedAt: Date.now() });
		// The dispatcher launches headings June wrote without settling, so start it now instead of waiting a minute.
		// A scheduled task would only be skipped now; the dispatcher's timer launches it when its time comes.
		let started = "";
		if (result.scheduled)
			started = ` It is SCHEDULED for ${result.scheduled}, Org time: the dispatcher holds it until then and its timer launches it within about a minute after.`;
		else if (result.written && host === config.herdr.host)
			started = await dispatch.kick().then(
				() => " The dispatcher was started and launches it now.",
				(error: Error) => ` Starting the dispatcher failed (${error.message}); its timer runs within a minute.`,
			);
		const moved = result.movedFrom ? ` It runs on ${host}, not ${result.movedFrom}: none of its clankers works on ${result.movedFrom}. ` : "";
		const note = `${moved}You are following this task and will get [follow] messages when it fails to launch, blocks, holds, or finishes.${started} Tell the user you will report back.`;
		return `${JSON.stringify(result, null, 1)}\n${note}`;
	};
	const improve = config.dispatch.improve;
	const improveHost = improve?.host ?? config.herdr.host;
	const improveAgent = improve?.agent ?? defaultAgent;
	return defineExtension({
		name: "dispatch",
		tasks: [followTask],
		tools: [
			defineTool({
				name: "org_create_project",
				description: "Create ~/org/projects/<project>/<project>.org with a title, category, and optional repository links, then confirm dispatcher agenda discovery. Create a project only for work that spans sessions; file a small one-off as a task in ~/org/todo.org or the matching ~/org/areas file instead. First use org_projects and search for an existing project. Honor a destination the user names. Otherwise the GitHub repository name guides the project name for a new repo project. The name must not be archive or match an owner file directly under ~/org/projects. Never overwrite an existing record. This tool queues no work; use org_queue_task afterward. If it cannot confirm agenda discovery, tell the user why and ask how to proceed rather than filing the task elsewhere.",
				parameters: obj({
					project: str({ description: "Short directory name; GitHub repository name when it fits" }),
					title: str({ description: "Human-readable project title, one line" }),
					github: opt(str({ description: "Repository this project actually concerns, as https://github.com/owner/repo without .git; omit or leave empty for unrelated one-offs" })),
					dir: opt(str({ description: "Existing checkout this project actually concerns, absolute or ~/ path; omit or leave empty for work without one" })),
				}),
				replay: "safe",
				execute: async (args) => ({ output: [{ type: "text", text: JSON.stringify(await dispatch.createProject(args), null, 1) }] }),
			}),
			defineTool({
				name: "org_queue_task",
				description: `Queue new work for an unattended agent: write a new AUTO heading, its host (${hosts.join(", ")}) and agent in its property drawer, into an Org agenda file. The dispatcher on that host launches it, and this tool starts the one on this host right away, and the agent ends at LOOK for review by you or the user unless review is explicitly waived. You then follow it: a [follow] message tells you when it fails to launch, blocks, holds, or finishes. Search for an existing task and use org_projects to find its project first. If no project fits, use org_create_project before queueing. The tool writes the body from reason, scope, and checklist. If it refuses the file, tell ${user()} why and ask how to proceed; never get around a refusal by queueing in another file. To start it later, pass scheduled: the dispatcher already honours SCHEDULED, and this writes it with the task. Never queue first and set the date afterward with org_set_date, since the dispatcher may launch it in between; for an existing task, set the date while it is still TODO, LOOK, or HOLD, then use org_resume_task. Deployment is off by default: without deployment, the dispatcher brief forbids deploying, activating, or installing anything system-wide, even if scope mentions a rollout. Only when ${user()} explicitly asks to deploy, switch, activate, or install something in this new task, pass deployment with the exact target, actions, and limits; this grant covers only the next dispatch, leaves the general DEPLOY flag off, authorizes only those named targets and operations (including NixOS switches or installs when explicitly approved there), and keeps anything outside them forbidden. Cannot be combined with review "agent". Omit deployment on ordinary tasks.${agentNote}`,
				parameters: obj({
					file: str({ description: "Org file under ~/org, usually the project's <project>.org" }),
					title: str({ description: "Concise verb-led heading title, without keyword or tags" }),
					reason: str({ description: 'One line, written after "Queued by June: ": the reason itself, naming the user rather than writing "you", such as `${User()} asked for a read-only docs check.`' }),
					scope: str({ description: "Outcome, constraints, and success criteria in Org; one physical line per paragraph" }),
					checklist: arr(str(), { minItems: 1, description: "Steps for the agent, one line each, without dashes or boxes" }),
					host: str({ description: `Machine whose dispatcher runs it: ${hosts.join(", ")}; default ${defaultHost}` }),
					agent: agentParameter(`Coding agent the dispatcher starts: ${agents.join(" or ")}; default ${defaultAgent}. Choose one when ${user()} names it. It is written as :AGENT: in the drawer, which the dispatcher reads before any agent tag, so no tag is needed`),
					agents: agentsParameter(),
					dir: opt(str({ description: "Existing working directory override, usually one of the project's local repository links. Omit for one-offs without a checkout: the dispatcher uses the project directory" })),
					shareDir: opt(bool({ description: "true only when the agent never writes in its directory: a read-only review, audit or research, or work done in its own git worktree or copy elsewhere. It then runs beside other tasks in the same checkout instead of waiting for them, and holds no one up. Leave it unset for a task that edits, builds, commits or runs tests there. Agent review always holds the directory" })),
					review: opt(union([bool(), lit("agent")], { description: `Default true: the agent stops at LOOK for ${user()}'s review, including read-only lookups you will review yourself. "agent" only when ${user()} asks for agent review: when the agent finishes at LOOK, the dispatcher starts an independent agent review of its exact commit, sends in-scope fixes back to the same agent, and brings the task to ${user()} only for named human checks or a decision; it needs a Git repository. Set false only when ${user()} explicitly waives review` })),
					scheduled: opt(str({ description: `Only when ${user()} wants it to start later: the earliest start, in the Org zone as the dispatcher reads it, as a date (2026-11-07, today, tomorrow, fri, +2d; a weekday name is the next one, never today) and optional time (09:30). Omit to start now. It goes into the heading before the file is saved, so the task cannot launch early; a time already past is refused` })),
					deployment: deploymentParameter(),
				}),
				// Idempotent by key: a rerun after a restart finds the heading it wrote.
				replay: "safe",
				execute: async (args, api, context) => {
					const { reason, scope, checklist, ...rest } = args;
					const request = { ...rest, body: taskBody({ reason, scope, checklist }), review: args.review ?? true, key: `${instance}:${api.taskId}` };
					const text = await queueAndFollow(request, (input) => api.commit((tx) => follow(tx, followTask, input, Number(api.conversationId)), context));
					return { output: [{ type: "text", text }] };
				},
			}),
			defineTool({
				name: "org_queue_plan",
				description: `Queue a plan of connected tasks for unattended agents when ${user()} asks for a series of tasks on a bigger project, some in parallel and some waiting on others. Each task is a new AUTO heading in its project file, with a :DEPENDS: edge to each task it waits on; the dispatcher launches a task only once every prerequisite is DONE, never at LOOK, and waiting costs nothing. A table of the plan's tasks goes in file. You follow every task: [follow] messages report a failed launch, a blocked agent, HOLD, and each finish. Each task ends at LOOK unless review is waived; review it as for org_queue_task, and close it with org_complete_task when satisfied, which is what lets its dependents start: you are what moves the plan along. A task left at LOOK for ${user()}'s review or decision holds everything after it, so tell ${user()} which tasks are waiting behind it. Report each task as it finishes, and tell ${user()} when the whole plan is done. Use this rather than queueing connected tasks one at a time; for a single task use org_queue_task. Search for existing tasks first, and use org_projects and org_create_project as for org_queue_task. Never use it to resume existing tasks. A plan cannot be scheduled: tasks without prerequisites launch as soon as it is written, so if ${user()} wants it to start later, say so and ask rather than adding dates afterward.${agentNote}`,
				parameters: obj({
					title: str({ description: "One-line name of the plan, used for its table heading" }),
					file: str({ description: "Org agenda file for the plan's table, usually the main project's file" }),
					reason: str({ description: 'One line, written after "Queued by June: " in every task, naming the user, such as `${User()} asked for the launch plan for Boom Boom Baby.`' }),
					tasks: arr(obj({
						key: str({ description: "Short plain name for this task within the plan, such as landing or api; letters, digits, - and _" }),
						file: str({ description: "Org file under ~/org for this task, usually its project's <project>.org" }),
						title: str({ description: "Concise verb-led heading title, without keyword or tags" }),
						scope: str({ description: "Outcome, constraints, and success criteria in Org, including what this task hands to the tasks after it; one physical line per paragraph" }),
						checklist: arr(str(), { minItems: 1, description: "Steps for the agent, one line each, without dashes or boxes" }),
						depends: opt(arr(str(), { description: "Keys of tasks in this plan that must be DONE first, or id:UUID of existing Org tasks" })),
						host: opt(str({ description: `Machine whose dispatcher runs it: ${hosts.join(", ")}; default ${defaultHost}` })),
						agent: agentParameter(`Coding agent: ${agents.join(" or ")}; default ${defaultAgent}`),
						agents: agentsParameter(),
						dir: opt(str({ description: "Existing working directory, usually one of the project's local repository links; omit to use the project directory" })),
						shareDir: opt(bool({ description: "true only when the agent never writes in its directory: a read-only review, audit or research, or work done in its own git worktree or copy elsewhere. It then runs beside other tasks in the same checkout instead of waiting for them, and holds no one up. Leave it unset for a task that edits, builds, commits or runs tests there. Agent review always holds the directory" })),
						review: opt(union([bool(), lit("agent")], { description: `Default true: the agent stops at LOOK for review. "agent" only when ${user()} asks for agent review of this task (see org_queue_task). Set false only when ${user()} explicitly waives review for this task` })),
					}), { minItems: 1 }),
				}),
				// org-dispatch plan derives every ID from the key, so a replay finds the tasks the first run wrote.
				replay: "safe",
				execute: async (args, api, context) => {
					const key = `june-${instance}-${api.taskId}`.replace(/[^\w-]/g, "-");
					const planned = await dispatch.plan({
						key,
						title: args.title,
						file: args.file,
						tasks: args.tasks.map(({ scope, checklist, ...task }) => ({ ...task, body: taskBody({ reason: args.reason, scope, checklist }) })),
					});
					const now = Date.now();
					await api.commit(async (tx) => {
						for (const task of planned)
							await follow(tx, followTask, { id: task.id, title: task.title, host: task.host, queuedAt: now, request: `${key}:${task.key}`, ...(task.depends.length ? { depends: task.depends } : {}) }, Number(api.conversationId));
					}, context);
					let started = "";
					if (planned.some((task) => task.host === config.herdr.host))
						started = await dispatch.kick().then(
							() => " The dispatcher was started; tasks without prerequisites launch now.",
							(error: Error) => ` Starting the dispatcher failed (${error.message}); its timer runs within a minute.`,
						);
					const note = `You are following every task in this plan. Review each one at LOOK and close it with org_complete_task when satisfied, so the tasks waiting on it can start.${started} Tell ${user()} what you queued and that you will report back.`;
					return { output: [{ type: "text", text: `${JSON.stringify(planned, null, 1)}\n${note}` }] };
				},
			}),
			...(improve === undefined ? [] : [defineTool({
				name: "june_improve",
				description: `When ${user()} says you could not do something they expected, or did it badly, and wants it fixed, or agrees when you offer: queue a task for a coding agent to change your own code, prompt, skills, or tools. Pick an agent suited to the fix using agents, or honor the agent ${user()} names. The task goes in ${improve.file} with ${user()}'s words, your reading of the gap, and the june transcript command for that stretch of conversation, which the agent reads on ${config.herdr.host}. It ends at LOOK for ${user()}'s review, and you follow it as for org_queue_task. Never use it on your own initiative, and not for work on ${user()}'s projects.${agentNote}`,
				parameters: obj({
					title: str({ description: "Concise verb-led title for the fix, without keyword or tags, such as \"Let June give timed updates on a task\"" }),
					complaint: str({ description: `${User()}'s own words about the gap, copied exactly from their messages` }),
					gap: str({ description: "One line: what you could not do or did badly, and why, as far as you can tell" }),
					minutes: opt(num({ description: "How many minutes ago the relevant exchange began, so the agent reads from there; default 30, at most 1440" })),
					host: opt(str({ description: `Machine whose dispatcher runs it: ${hosts.join(", ")}. Default ${improveHost}; specify a host if your first-choice clanker runs elsewhere` })),
					agents: agentsParameter(`Omit to use ${improveAgent}.`),
				}),
				replay: "safe",
				execute: async (args, api, context) => {
					const minutes = args.minutes ?? 30;
					if (!(minutes >= 1 && minutes <= 1440)) throw new Error("minutes must be from 1 to 1440");
					const host = args.host ?? improveHost;
					// Freeze the derived transcript start and routing before a replay can see a different clock.
					const request: QueueRequest = JSON.parse(await api.memo("improve-request", JSON.stringify({
						file: improve.file,
						title: args.title,
						body: improveBody(args.complaint, args.gap, new Date(api.now() - minutes * 60_000), config.herdr.host),
						host,
						...(args.agents ? { agents: args.agents } : { agent: improveAgent }),
						...(host === config.herdr.host && !SOURCE.startsWith("/nix/store/") ? { dir: SOURCE } : {}),
						review: true,
						key: `${instance}:${api.taskId}`,
					} satisfies QueueRequest), context));
					const text = await queueAndFollow(request, (input) => api.commit((tx) => follow(tx, followTask, input, Number(api.conversationId)), context));
					return { output: [{ type: "text", text }] };
				},
			})]),
			defineTool({
				name: "org_stop_task",
				description: `When ${user()} asks you to stop a running dispatcher task or switch its agent, read the whole task, then use this tool first. It runs only on the task's dispatcher host and parks WORK at HOLD with dispatcher nudges off before it touches the agent. Then it checks that the agent's hc terminal still carries this run's task, run, agent and session labels, presses its stop key, waits for it to settle, and kills that one terminal only when the agent does not stop. It never touches another terminal, sends no prompt, and records what happened in its LOGBOOK: already exited, left running because it was not working, stopped at the interrupt, or killed. An error leaves the task parked and blocks resume, finish and retry; read the task and the agent (herdr_read_agent), then retry the same call, never raw keys or a duplicate task. It preserves ID, scope, schedule, prerequisites, findings and session history; a killed agent's session can still be resumed later. Re-read the task before org_resume_task with the requested agent, only if ${user()} authorized reassignment. A WORK task that no dispatcher run owns (no run in progress), as an interactive session leaves it when its work moves to a clanker, is parked at HOLD the same way, touching no terminal; its outcome is unowned. Stop alone never starts work. A task on another dispatch host goes to that host's runner, which runs the same checks there; when that host is asleep, offline or runs an older June, the stop is refused and nothing changes. Never stop it any other way then.`,
				parameters: obj({
					file: str({ description: "Org agenda file under ~/org" }),
					heading: str({ description: "id:UUID of the running dispatcher task, from org_read_task" }),
					revision: str({ description: "Exact revision returned by org_read_task; changed tasks are refused" }),
					note: str({ description: `One line recording ${user()}'s instruction to stop or reassign the task` }),
				}),
				replay: "safe",
				execute: async (args, api) => {
					const result = await dispatch.stop({ ...args, key: `${instance}:${api.taskId}` });
					const how = result.outcome === "unowned" ? "No dispatcher run owned it, so it is parked at HOLD and no terminal was touched." : "The original run's agent is stopped; outcome says how.";
					return { output: [{ type: "text", text: `${JSON.stringify(result, null, 1)}\n${how} No prompt was sent and no work was started. On replay the task may since have moved on; re-read before a separate authorized org_resume_task.` }] };
				},
			}),
			defineTool({
				name: "org_resume_task",
				description: `When the user explicitly asks to start or resume an existing task, change TODO, LOOK, or HOLD to AUTO through org-edit. Read the whole task first. Preserve its ID, scope, history, directory, and schedule; record the user's instruction in its LOGBOOK, require review, leave deployment off by default, and select one host. When the user explicitly approves deployment and asks you to resume, pass deployment with the exact targets, approved actions and limits and the fresh revision from org_read_task. You may use explicit approval already recorded for the same unchanged work, after checking the task and its LOGBOOK for later restrictions. The note records the user's approval and any older deploy gate it supersedes. This grant is for the next dispatch only, leaves the general DEPLOY flag off, covers only the named targets and operations (including NixOS switches or installs when explicitly approved there), and keeps any deployment, activation, or system-wide installation outside them forbidden. Omit deployment on ordinary resumes. It cannot be combined with live-content approval. For explicitly approved live content work, pass liveContent with the exact target, allowed actions and limits, plus the fresh revision from org_read_task. This permits only those content operations, never a theme/plugin deploy, database push, system activation or install. The note must record the user's approval and identify any older production/manual-only gate it supersedes. Existing approval is retained only for unchanged ID, title, directory and Scope, and needs a fresh revision on each new resume; omit liveContent to retain it or pass none to revoke it. Re-read all scope, checklist and LOGBOOK changes before retaining approval; material changes elsewhere need renewed confirmation. Changed scope or malformed approval is refused, never broadened silently. Do not ask again for approval already given for unchanged work. No approval is inferred from AUTO, a HOLD question, or a review verdict. Refuse an active agent or an unconfirmed stop. To switch a running task, use org_stop_task first, never raw terminal keys or manual state edits; re-read after its confirmed stop, then pass the requested agent here. Start this host's dispatcher and follow the task, including another run after LOOK. Never create a duplicate task to resume work. To resume it later rather than now, first set its SCHEDULED with org_set_date while it is still TODO, LOOK, or HOLD, then resume: the dispatcher holds it until then. To correct a task that is already AUTO, use org_reschedule_task for its start or org_reassign_task for its agent instead of resuming it. When ${user()} wants it to wait for other tasks, pass their IDs in depends: org-edit adds them to :DEPENDS: in the same save that sets AUTO, after refusing missing or duplicate IDs, the task itself, and cycles, so it never launches early. The dispatcher then launches it only once every prerequisite is DONE, never at LOOK, and waiting costs nothing. Edges the task already has are kept. To remove selected edges, first use org_remove_dependencies, which pauses AUTO at HOLD; re-read Scope and what its LOGBOOK says and resolve any prose gates before resuming.${agentNote}`,
				parameters: obj({
					file: str({ description: "Org agenda file under ~/org" }),
					heading: str({ description: "Exact title or id:UUID, as org_read_task accepts" }),
					expected: union([lit("TODO"), lit("LOOK"), lit("HOLD")], { description: "Current state just read; a stale request is refused" }),
					host: str({ description: `Keep the existing host unless the user changes it (or match the new clanker's host); otherwise default ${defaultHost}. Allowed: ${hosts.join(", ")}` }),
					agent: opt(str({ description: `Only when ${user()} asks for a different agent or hands off to another clanker: a clanker slug (see your team section / clankers_status) or harness (${agents.join(", ")}). Omit to keep the task's agent` })),
					note: str({ description: `One line recording ${user()}'s request and any answer or revised scope, naming ${user()} rather than writing you` }),
					depends: opt(arr(str(), { description: "id:UUID of existing Org tasks that must be DONE before this one launches, read with org_read_task first; added to any it already has" })),
					revision: opt(str({ description: "Exact org_read_task revision; required for scoped deployment and for granting, retaining or revoking scoped live-content approval" })),
					deployment: deploymentParameter(),
					liveContent: opt(union([lit("none"), obj({
						target: str({ description: "Exact live site and named page/content/templates; no credentials" }),
						actions: str({ description: "Only the content reads/writes, backups, targeted rollback, CSS/cache and verification the user approved" }),
						limits: str({ description: "Preservation, backup/rollback requirements and exclusions; no code deploy, database push, activation or system install" }),
					})], { description: "Only explicit user approval, including approval already recorded for unchanged scope. Omit to retain a valid grant; none revokes it. Each field is one line, at most 4000 characters" })),
				}),
				replay: "safe",
				execute: async (args, api, context) => {
					const key = `${instance}:${api.taskId}`;
					const result = await dispatch.resume({ ...args, key }, herdr);
					await api.commit((tx) => follow(tx, followTask, {
						id: result.id, title: result.title, host: result.host, queuedAt: Date.now(), request: key,
						...(result.depends.length ? { depends: result.depends } : {}),
					}, Number(api.conversationId)), context);
					// A repeated kick is harmless, including recovery after a crash between the save and kick.
					const started = args.host === config.herdr.host
						? await dispatch.kick().then(
							() => " The dispatcher was started; it launches when eligible.",
							(error: Error) => ` Starting the dispatcher failed (${error.message}); its timer will retry.`,
						)
						: " That host's dispatcher will pick it up on its timer.";
					const waits = result.depends.length ? ` It waits until ${result.depends.map((id) => `id:${id}`).join(", ")} ${result.depends.length === 1 ? "is" : "are"} DONE; tell the user what it waits on.` : "";
					return { output: [{ type: "text", text: `${JSON.stringify(result, null, 1)}\nYou are following this task and will get [follow] reports.${started}${waits} Tell the user you will report back. Existing SCHEDULED dates still apply.` }] };
				},
			}),
			defineTool({
				name: "org_reschedule_task",
				description: `When ${user()} explicitly corrects the start time of a queued AUTO task, read the whole task with org_read_task and use this tool on its dispatcher host. Change only SCHEDULED, keeping AUTO, the same ID, agent, prerequisites, permissions, and any existing follow. It appends the correction to its LOGBOOK and does not start a worker. Requires a future Org date and optional 24-hour time. If the corrected time has passed, ask for a new time; never treat that as permission to start now. A task on another dispatch host goes to that host's runner while it is connected, and is refused with nothing changed while it is not. Refuses claimed tasks, active or uncertain workers, stale reads, and schedules with repeaters, ranges, or delay cookies. If busy or changed, re-read before retrying. Do not park, resume, duplicate, or directly edit the task as a workaround.`,
				parameters: obj({
					file: str({ description: "Org agenda file under ~/org" }),
					heading: str({ description: "id:UUID of the queued AUTO task, from org_read_task" }),
					revision: str({ description: "Exact revision returned by org_read_task" }),
					scheduled: str({ description: "Future start in the Org zone as YYYY-MM-DD HH:MM (24-hour), or YYYY-MM-DD for midnight" }),
					note: str({ description: `One line recording ${user()}'s schedule correction, including any earlier timing instruction it supersedes` }),
				}),
				replay: "safe",
				execute: async (args, api) => {
					const result = await dispatch.reschedule({ ...args, key: `${instance}:${api.taskId}` });
					const note = result.written
						? "Report the corrected start in the Org zone. The task stays queued; the timer launches it when eligible, including any prerequisites. No new agent was started."
						: "This correction was already recorded. Nothing was written on replay; re-read the task before reporting its current state or schedule.";
					return { output: [{ type: "text", text: `${JSON.stringify(result, null, 1)}\n${note}` }] };
				},
			}),
			defineTool({
				name: "org_reassign_task",
				description: `When ${user()} asks to change who runs a queued AUTO task that has not started, read the whole task with org_read_task and use this tool on its dispatcher host. It writes the new clankers or harness as :AGENTS: and appends the change to its LOGBOOK in one locked save, keeping AUTO, the same ID, SCHEDULED, prerequisites, review and deploy settings, history and any existing follow. It starts no worker: the dispatcher launches the task when it is due and eligible, as before. A task on another dispatch host goes to that host's runner while it is connected, and is refused with nothing changed while it is not. Refuses claimed tasks, active or uncertain agents, sessions on a host other than the task's, review loops, stale reads, and clankers on another host. If busy or changed, re-read before retrying. For a running task use org_stop_task, then org_resume_task with the agent; for TODO, LOOK or HOLD use org_resume_task. Do not park, resume, duplicate, or directly edit a queued task to change its agent.${agentNote}`,
				parameters: obj({
					file: str({ description: "Org agenda file under ~/org" }),
					heading: str({ description: "id:UUID of the queued AUTO task, from org_read_task" }),
					revision: str({ description: "Exact revision returned by org_read_task" }),
					agents: arr(str(), { minItems: 1, description: `Ordered clanker slugs (from your team section / clankers_status) or harness names (${agents.join(", ")}) to replace the task's agent; each must work on the task's host. Use the one ${user()} names` }),
					note: str({ description: `One line recording ${user()}'s instruction, naming ${user()} rather than writing you` }),
				}),
				replay: "safe",
				execute: async (args, api) => {
					const result = await dispatch.reassign({ ...args, key: `${instance}:${api.taskId}` });
					const note = result.written
						? "Report who now runs it and that its schedule is unchanged. The task stays queued; no agent was started, and your existing follow continues."
						: "This reassignment was already recorded. Nothing was written on replay; re-read the task before reporting who runs it.";
					return { output: [{ type: "text", text: `${JSON.stringify(result, null, 1)}\n${note}` }] };
				},
			}),
			defineTool({
				name: "org_pause_task",
				description: `Park a queued AUTO task that has not started at HOLD, so you can change it yourself: when ${user()} changes what a queued task should do or what it may do (its Scope, cadence, cutoff or an approval such as live publication), read the whole task with org_read_task, pause it here, re-read it, correct the Scope with org_update_task, then requeue it with org_resume_task (passing liveContent or deployment when ${user()} approved one). Do all of it in the same turn and never ask ${user()} to park the task for you. Keeps the ID, SCHEDULED, agents, prerequisites, approvals and history, and records the reason in its LOGBOOK. Starts and stops no agent. For only a new start time use org_reschedule_task, for only a new agent org_reassign_task, and for a running task org_stop_task. Refuses claimed tasks, active or uncertain agents, remote tasks or sessions, review loops and stale reads; if busy or changed, re-read before retrying.`,
				parameters: obj({
					file: str({ description: "Org agenda file under ~/org" }),
					heading: str({ description: "id:UUID of the queued AUTO task, from org_read_task" }),
					revision: str({ description: "Exact revision returned by org_read_task" }),
					note: str({ description: `One line recording ${user()}'s change that needs the pause, naming ${user()} rather than writing you` }),
				}),
				replay: "safe",
				execute: async (args, api) => {
					const result = await dispatch.pause({ ...args, key: `${instance}:${api.taskId}` });
					const note = result.written
						? "The task is at HOLD with its schedule kept; no agent was started or stopped. Now re-read it, make the change, and requeue it with org_resume_task in this same turn."
						: "This pause was already recorded. Nothing was written on replay; re-read the task before you change or resume it.";
					return { output: [{ type: "text", text: `${JSON.stringify(result, null, 1)}\n${note}` }] };
				},
			}),
			defineTool({
				name: "org_withdraw_question",
				description: `When a LOOK task still asks ${user()} a question (ASKED) that is already settled, withdraw it: ${user()} answered it in conversation or elsewhere, or work ${user()} directed made it moot, such as other tasks that did the work. Read the whole task first. It removes ASKED, records your note in its LOGBOOK in one locked save, and leaves the task LOOK, ready for review, so the boards stop counting it as a question and your follow reports it as ready. Never use it to skip a question ${user()} has not settled, and never write a reconciliation paragraph into the task instead. If the work is finished and the task is yours, close it afterwards with org_complete_task; if ${user()} wants it worked on, use org_resume_task instead, which answers the question by itself.`,
				parameters: obj({
					file: str({ description: "Org agenda file under ~/org" }),
					heading: str({ description: "id:UUID of the LOOK task, from org_read_task" }),
					revision: str({ description: "Exact revision returned by org_read_task" }),
					note: str({ description: `One line saying what settled it, naming ${user()} rather than writing you, with links to the tasks that did the work` }),
				}),
				replay: "safe",
				execute: async (args, api) => {
					const result = await dispatch.withdraw({ ...args, key: `${instance}:${api.taskId}` });
					const note = result.written
						? "The question is withdrawn and the task is LOOK, ready for review. Close it with org_complete_task if it is yours and finished; otherwise tell the user in a line what is left."
						: "This withdrawal was already recorded. Nothing was written on replay.";
					return { output: [{ type: "text", text: `${JSON.stringify(result, null, 1)}\n${note}` }] };
				},
			}),
			defineTool({
				name: "org_remove_dependencies",
				description: `When ${user()} explicitly asks to remove prerequisites from an existing task, remove only those DEPENDS edges through org-edit. Read the whole task first and pass its revision. Refuse WORK, DONE, active agents, stale reads, absent edges, ambiguous IDs and invalid remaining graphs. A task on another dispatch host goes to that host's runner while it is connected, and is refused with nothing changed while it is not. AUTO becomes HOLD in the same locked save, so removing a gate never launches work. Other states stay unchanged. Keep identity, schedules, unrelated edges and history. note must record ${user()}'s approval and explicitly identify any older prose gate it supersedes; never rewrite what its LOGBOOK recorded or silently waive other instructions. Afterward re-read the task, reconcile any remaining scope conflicts, then use org_resume_task only if ${user()} authorized starting it. No dispatcher kick or resume occurs here.`,
				parameters: obj({
					file: str({ description: "Org agenda file under ~/org" }),
					heading: str({ description: "id:UUID of the existing task, from org_read_task" }),
					expected: union([lit("TODO"), lit("LOOK"), lit("HOLD"), lit("AUTO")], { description: "State just read; AUTO will be paused at HOLD" }),
					revision: str({ description: "Exact revision returned by org_read_task; a changed task is refused" }),
					remove: arr(str(), { description: "Selected id:UUID edges already in this task's DEPENDS; unrelated edges are preserved" }),
					note: str({ description: `One line recording ${user()}'s approval and specifically which earlier prose gate, if any, is lifted; other instructions remain in force` }),
				}),
				replay: "safe",
				execute: async (args, api) => {
					const result = await dispatch.removeDependencies({ ...args, key: `${instance}:${api.taskId}` }, herdr);
					return { output: [{ type: "text", text: `${JSON.stringify(result, null, 1)}\nNo work was started. Re-read Scope and what its LOGBOOK says before a separate authorized org_resume_task.` }] };
				},
			}),
			defineTool({
				name: "org_following",
				description: "List the tasks you are still following, with the last signal each check saw, not a fresh Org or agent read. Follows persist and resume automatically after a daemon restart, including their timing and last reported state. Use this to check what you are watching, rather than re-following tasks after a restart. An empty list means no active follows.",
				parameters: obj({}),
				replay: "safe",
				execute: async (_args, api, context) => ({
					output: [{ type: "text", text: JSON.stringify(await api.commit(listFollowing, context), null, 1) }],
				}),
			}),
			defineTool({
				name: "org_follow_task",
				description: `When ${user()} asks for regular updates on a task or the agent working on it, follow the task: every everyMinutes while it is WORK you get a [follow] message to read its agent and report, and you hear when it blocks, holds, or finishes, as for tasks you queue. Works for any Org task, including ones you did not queue. Never sends the agent anything. Follows persist and resume automatically after a daemon restart; inspect them with org_following, not this tool. Following a task again replaces the earlier follow, so everyMinutes 0 stops the timed updates and keeps the rest.`,
				parameters: obj({
					file: str({ description: "Path under ~/org, as org_search returns it" }),
					heading: str({ description: "Exact title, outline path, or id:UUID, as org_read_task accepts" }),
					everyMinutes: num({ description: "Minutes between updates, at least 2; 0 stops timed updates" }),
					hours: opt(num({ description: "How long timed updates last, 1 to 24; default 4" })),
				}),
				// A replay finds the follow its first run started, by request key.
				replay: "safe",
				execute: async (args, api, context) => {
					if (args.everyMinutes !== 0 && !(args.everyMinutes >= 2)) throw new Error("everyMinutes must be 0 or at least 2");
					const hours = args.hours ?? 4;
					if (!(hours >= 1 && hours <= 24)) throw new Error("hours must be from 1 to 24");
					const task = await org.read(args.file, args.heading);
					const own = task.text.split(/\n(?=\*+ )/)[0]!;
					const id = /^\s*:ID:\s+(\S+)\s*$/m.exec(own)?.[1];
					const host = /^\s*:HOST:\s+(\S+)\s*$/m.exec(own)?.[1] ?? task.herdrSessions.filter((s) => s.pane).at(-1)?.host ?? config.herdr.host;
					const depends = [...(/^\s*:DEPENDS:\s+(.+)$/m.exec(own)?.[1] ?? "").matchAll(/id:([0-9A-Za-z-]+)/g)].map((m) => m[1]!);
					const now = Date.now();
					const input = {
						...(depends.length ? { depends } : {}),
						// Without an ID, the outline path finds the heading again, as org_read_task does.
						...(id ? { id, title: parseHeading(own.split("\n")[0]!, task.line)!.title } : { id: `${task.file}::${task.outline}`, title: task.outline, file: task.file }),
						host,
						queuedAt: now,
						request: `${instance}:${api.taskId}`,
						adopted: true,
						...(args.everyMinutes > 0 ? { everyMs: args.everyMinutes * minute, updatesUntil: now + hours * 60 * minute } : {}),
					};
					await api.commit((tx) => follow(tx, followTask, input, Number(api.conversationId)), context);
					const updates = args.everyMinutes > 0 ? `a progress update every ${args.everyMinutes} minutes while it is WORK, for ${hours} hours, and ` : "";
					return { output: [{ type: "text", text: `Following «${input.title}» on ${host}: you will get ${updates}[follow] messages when it blocks, holds, or finishes.` }] };
				},
			}),
			defineTool({
				name: "org_review_task",
				description: `Coordinate an explicitly delegated development/review loop, using the development-review skill. Read the whole development task and linked review Outcome first. start creates a fresh independent AUTO reviewer in a private exact-commit clone, at most three rounds; the original development task stays LOOK. First start requires ${user()}'s authorization for bounded in-scope fixes, separate permissions, agent checks and specific human checks (empty only when none are required). This tool grants no new implementation, publication, remote-write, activation or deployment permission. advance consumes the linked review's immutable verdict: in-scope findings return the same development task to its original agent/session; a new LOOK revision needs start again. A pass closes only when no human checks remain; otherwise it stays LOOK. Blocked work or a third unsuccessful round goes HOLD for ${user()}. human records only checks ${user()} explicitly accepted for the exact agent-approved commit; partial acceptance stays LOOK. Stale commits, dirty source, active/unknown linked agents and ordinary AUTO/DONE bypasses are refused. Review sessions can close and June can restart without losing Org records; retry the same operation after reading the record, never create a duplicate task. Agent crashes and partial/dirty snapshots need inspection, not a reset. Only one local Git repository/branch is supported; report other cases rather than expanding scope. Never deploy on approval alone.`,
				parameters: obj({
					action: union([lit("start"), lit("advance"), lit("human")]),
					file: str(), heading: str({ description: "id:UUID of the development task, not the review task" }),
					revision: str({ description: "Current org_read_task revision" }), commit: str({ description: "Full exact Git SHA" }),
					authorization: opt(str({ description: "First start only: record the user's delegation of in-scope fixes, not just testing" })),
					permissions: opt(str({ description: "First start only: separate local checks, remote reads/writes, commits/pushes, activation/deployment. State exclusions explicitly" })),
					checks: opt(str({ description: "First start only: specific agent checks and reviewer responsibility" })),
					human: opt(arr(str(), { description: "First start: required human checks, [] if none. human action: exact check names the user just accepted" })),
					agent: agentParameter("First start: independent reviewer agent, pi: Claude stops at its workspace trust prompt in each new review snapshot, so it cannot review unattended and is refused. Every round starts a fresh session"),
					note: opt(str({ description: "human only: the user's actual acceptance, never inferred from an agent verdict" })),
				}),
				replay: "safe",
				execute: async (args, api, context) => {
					const result = await dispatch.review(args);
					const id = result.review.phase === "review" ? result.review.review : result.review.phase === "fixes" ? result.id : undefined;
					if (id) {
						const task = await org.byId(id);
						if (!task) throw new Error("Review handoff saved but followed task missing; inspect Org before retrying");
						await api.commit((tx) => follow(tx, followTask, {
							id, title: task.title, host: result.review.host, queuedAt: Date.now(),
							request: `review:${result.id}:${result.review.commit}:${result.review.phase}`,
						}, Number(api.conversationId)), context);
						// Like resume: a replay after the save/follow/kick boundary is harmless.
						await dispatch.kick();
					}
					return { output: [{ type: "text", text: `${JSON.stringify(result, null, 1)}\nRead the development-review skill for the next handoff. Report blockers and outcomes, not each transfer. No deployment is authorized by this result.` }] };
				},
			}),
			defineTool({
				name: "org_complete_task",
				description: `After reading the whole task, outcome, and verification evidence, mark your own LOOK task DONE through org-edit. Use only when the request is satisfied and no decision, approval, or review from ${user()} remains. You must have created the task; merely resuming ${user()}'s task does not make it yours. Leave incomplete or uncertain work, and work needing ${user()}'s review, at LOOK and report what remains. Report the reviewed result to ${user()} after closing. Refuses other states; an already DONE task is unchanged on replay.`,
				parameters: obj({
					file: str({ description: "Org agenda file under ~/org" }),
					heading: str({ description: "Exact title or id:UUID of the LOOK task you just reviewed" }),
				}),
				replay: "safe",
				execute: async (args) => ({ output: [{ type: "text", text: JSON.stringify(await dispatch.complete(args.file, args.heading), null, 1) }] }),
			}),
			defineTool({
				name: "org_dispatch_now",
				description: `Run the dispatcher on ${config.herdr.host} now and show what it would launch. Queueing already starts it; use this to retry a task that did not launch.`,
				parameters: obj({}),
				// Starting the dispatcher twice is harmless: it holds a lock and skips running tasks.
				replay: "safe",
				execute: async () => ({ output: [{ type: "text", text: await dispatch.nudge() }] }),
			}),
			...(database ? [defineTool({
				name: "org_agents_leaderboard",
				description: "Read the clankers' leaderboard (XP, level, runs, completions, failures, ratings, per-model breakdown) and recent dispatched run history from June's database. Read-only; for full live status + quota + memory use clankers_status.",
				parameters: obj({
					agent: opt(str({ description: "Optional clanker slug to filter recent runs to one agent" })),
					limit: opt(num({ description: "How many recent runs to include (default 15, max 50)" })),
				}),
				replay: "safe",
				execute: async (args) => {
					const slugs = clankerCards(config).map((c) => c.slug);
					const all = leaderboard(database);
					return {
						output: [{
							type: "text",
							text: JSON.stringify({
								clankers: slugs.length ? leaderboard(database, { agents: slugs }) : [],
								leaderboard: all,
								recent: listRuns(database, { ...(args.agent ? { agent: args.agent } : {}), limit: Math.min(50, Math.max(1, args.limit ?? 15)) }),
							}, null, 1),
						}],
					};
				},
			})] : []),
		],
	});
}
