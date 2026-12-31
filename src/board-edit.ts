// The user's own edits from June's boards (see "Agents and projects" in docs/interfaces.org): a task's state, its
// assignment to a clanker (AUTO with a host and agent, optionally from a start time), a reply, optionally
// resuming the worker with it or closing the task, its SCHEDULED or DEADLINE, and its title. Each is an org-edit call, as June's own task
// tools make them, with the state or revision the board showed, so a task changed since is refused rather than
// overwritten. These are the user's acts, sent by their client and written in their name; June is not asked. In a
// protected file (org.protected), which another program rebuilds, the boards only set TODO or DONE.
import { SETTABLE, states } from "./task-states.ts";
import { join } from "node:path";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { type FileAttachment, safeName, validateFiles } from "./inbox.ts";
import { type Config, protectedOf } from "./config.ts";
import { outlineKey, type Task } from "./board.ts";
import { OrgEditError, type OrgEngine } from "./org-worker.ts";
import { TaskCommands } from "./task-commands.ts";
import { LAUNCHABLE_HARNESSES } from "../shared/harnesses.mjs";
import { type Card, findCard, impliedHost, ownersOf, readClankers } from "./clankers.ts";
import { type RunnerHub, RunnerLost, RunnerUnavailable } from "./runners.ts";
import { type Run, runProcess } from "./tools/herdr.ts";

export type TaskCreate = {
	/** Destination agenda Org file relative to the Org root (e.g. "todo.org", "projects/june/june.org"). */
	file: string;
	/** One-line heading title without keyword or tags. */
	title: string;
	/** Initial task state: TODO (default), HOLD, WORK, or AUTO (implied when agent is set). */
	state?: "TODO" | "HOLD" | "WORK" | "AUTO";
	/** Optional SCHEDULED date/time, as org-edit takes it. */
	scheduled?: string;
	/** Optional DEADLINE date/time, as org-edit takes it. */
	deadline?: string;
	/** Optional clanker slug or launchable harness; setting this implies state AUTO. */
	agent?: string;
	/** Optional dispatcher host (resolved from the clanker card or dispatch default when omitted). */
	host?: string;
};

export type TaskEdit =
	/** STATE "" takes the keyword off: only between no state and the plain states (TODO, HOLD, DONE). */
	| { action: "state"; state: (typeof SETTABLE)[number] | ""; /** Putting back a change, or making it again: its reverse is allowed. */ undo?: boolean; /** The state that change left ("NONE" for none); anything else has moved on since and is left alone. */ expect?: string }
	| { action: "assign"; agent: string; host?: string; when?: string }
	| {
		action: "reply";
		text: string;
		resume?: boolean;
		/** Then mark it DONE, as the sheet's Done does with words in the memo. */
		close?: boolean;
		/** With RESUME or CLOSE, required: the state the page showed when it was pressed ("NONE" for none). Anything else
		 * is refused before the reply is saved, so the step is taken only on the state the user saw. */
		expect?: string;
		/** Files and screenshots to attach to the heading and link from the reply, as a chat message carries them (base64). */
		files?: FileAttachment[];
	}
	| { action: "schedule" | "deadline"; when: string }
	| { action: "title"; title: string }
	/** A DONE task to the archive.org beside its file (org-edit archive). */
	| { action: "archive" }
	/** The user's delete: a task in any state to the trash.org beside its file (org-edit trash), purged after 30 days. */
	| { action: "trash" }
	/** Tick or untick the checklist item on LINE of the heading as the page read it (heading line 0), at REVISION.
	 * Putting a tick back (UNDO) takes the task's revision as the boards have it now: LINE and TEXT still have to agree. */
	| { action: "checkbox"; line: number; text: string; checked: boolean; revision: string; undo?: boolean };

// The UI offers forward moves. Undo can also use each move in reverse.
const FLOW: Record<string, string[]> = states.boardFlow;
// A heading without a state takes the plain ones, and they go back to none (desktop/board.mjs nextStates).
const PLAIN: string[] = states.plain;
const next = (from: string) => (from === "" ? PLAIN : [...(FLOW[from] ?? []), ...(PLAIN.includes(from) ? [""] : [])]);
const flows = (from: string, to: string, undo: boolean) => next(from).includes(to) || (undo && next(to).includes(from));
const renamable = [...states.resumable, states.queued];

/** How org-edit names a task: its ID, else its outline path. */
export function headingOf(task: Task): string {
	return task.id ? `id:${task.id}` : [...task.path, task.title].join(" / ");
}

/** How long a board edit waits for the dispatcher's lock, which it holds through each pass (8 to 12 s on kit). */
const LOCK_WAIT_S = 25;

/** What org-edit said, without the command line: its last line of stderr. */
function said(error: unknown): string {
	const e = error as { stderr?: string; message?: string; exitCode?: number };
	const lines = String(e.stderr ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
	if (e.exitCode === 75) return `The dispatcher held the file for over ${LOCK_WAIT_S} s; try again`;
	return lines.length > 0 ? lines[lines.length - 1]! : "org-edit failed without saying why";
}

export class TaskEdits {
	readonly #config: Config;
	readonly #commands: TaskCommands;
	readonly #dataDir: string | undefined;
	readonly #runners: (Pick<RunnerHub, "command"> & Partial<Pick<RunnerHub, "connected">>) | undefined;

	/** ORG, June's long-running Emacs, makes the edits when it is up; RUN runs the org-edit wrapper otherwise. */
	constructor(
		config: Config,
		run: Run = runProcess,
		org?: OrgEngine,
		dataDir?: string,
		commands = new TaskCommands(run, org),
		runners?: Pick<RunnerHub, "command"> & Partial<Pick<RunnerHub, "connected">>,
	) {
		this.#config = config;
		this.#commands = commands;
		this.#dataDir = dataDir;
		this.#runners = runners;
	}

	#okHost(host: string | undefined): string | undefined {
		const allowed = this.#config.dispatch.hosts;
		return host && (allowed.length === 0 || allowed.includes(host)) ? host : undefined;
	}

	#fileOwner(task: Task): Card | undefined {
		if (!this.#dataDir || task.agent || task.tags.some((t) => (LAUNCHABLE_HARNESSES as readonly string[]).includes(t))) return undefined;
		return ownersOf(readClankers(this.#dataDir), join(this.#config.org.root, task.file))[0];
	}

	/** The agent a task is run by: its AGENT, else its newest session's, else its file's first owner, else the default. */
	agentOf(task: Task): string {
		const last = task.sessions.length ? task.sessions[task.sessions.length - 1]! : "";
		return task.agent ?? /^herdr:[^/]+\/([a-z]+):/.exec(last)?.[1] ?? this.#fileOwner(task)?.slug ?? this.#config.dispatch.agent ?? "pi";
	}

	#cardHost(agent: string): string | undefined {
		return this.#dataDir ? impliedHost(readClankers(this.#dataDir), agent.split(/\s+/)) : undefined;
	}

	/** The host a reply hands its task back to: its HOST, else its clanker's, else (an unnamed harness) its newest session's. */
	#replyHost(task: Task, agent: string): string {
		const last = task.sessions.length ? task.sessions[task.sessions.length - 1]! : "";
		return task.host ?? this.#cardHost(agent) ?? /^herdr:([^/]+)\//.exec(last)?.[1] ?? this.hostOf(task);
	}

	hostOf(task: Task): string {
		return task.host
			?? (task.agent ? this.#okHost(this.#cardHost(task.agent)) : undefined)
			?? this.#okHost(this.#fileOwner(task)?.host)
			?? this.#config.dispatch.host
			?? this.#config.dispatch.hosts[0]
			?? this.#config.herdr.host;
	}

	/** Apply EDIT to TASK; resolves with what org-edit printed and the task's key afterwards. `request` makes an AUTO
	 * grant replayable. `diskTask` is the raw disk task behind an in-memory LiveTags overlay (when different from TASK).
	 * `warning` says what a reply that was saved did not go on to do (resume or close the task), so
	 * the reply is not sent again. */
	async apply(task: Task, edit: TaskEdit, request: string, diskTask?: Task): Promise<{ text: string; key: string; warning?: string }> {
		const file = join(this.#config.org.root, task.file);
		const heading = headingOf(task);
		const user = this.#config.user.name ?? "User";
		const diskState = diskTask ? (diskTask.state ?? "") : (task.state ?? "");
		const overlaidTurn = diskTask !== undefined && task.liveFrom !== undefined && diskTask.liveFrom === undefined && diskState !== (task.state ?? "");
		let key = task.key;
		let warning: string | undefined;
		if (task.protected && !(edit.action === "state" && states.protected.includes(edit.state))) {
			throw new Error(`${task.file} is rebuilt by another program; only TODO or DONE can be set there`);
		}
		const text = await (async () => {
			switch (edit.action) {
				case "state": {
					if (edit.state !== "" && !SETTABLE.includes(edit.state)) throw new Error(`State must be one of ${SETTABLE.join(", ")} or none; assign a clanker for AUTO`);
					const from = task.state ?? "";
					if (task.protected && (from === "" || edit.state === "")) throw new Error(`${task.file} is rebuilt by another program; only TODO or DONE can be set there`);
					const name = (s: string) => s || "no state";
					if (edit.expect !== undefined && edit.expect !== (from || "NONE")) throw new Error(`It is ${name(from)} now, so it is left as it is`);
					if (!task.protected && !flows(from, edit.state, edit.undo === true)) throw new Error(`${name(from)} does not go to ${name(edit.state)}; its next states are ${next(from).filter((s) => s !== "AUTO").map(name).join(", ")}`);
					// An in-memory LiveTags overlay already rests at diskState; setting that state settles the overlay without a redundant Org write.
					if (overlaidTurn && edit.state === diskState) return `${task.title}\n`;
					return this.#edit("todo", file, heading, edit.state || "NONE", "--expect", diskState || "NONE", ...(task.protected ? ["--protected"] : []));
				}
				case "assign": {
					const host = edit.host ?? this.#cardHost(edit.agent) ?? this.hostOf(task);
					this.#assignable(task, edit.agent, host);
					// A start time goes in first, so the dispatcher never sees the task AUTO without it.
					const when = String(edit.when ?? "").trim();
					if (when !== "") await this.#edit("schedule", file, heading, this.#when(when));
					return this.#assign(task, file, heading, edit.agent, host, request, `Handed to ${edit.agent} on ${host} from June's board.`, user);
				}
				case "reply": {
					const text = String(edit.text ?? "").trim();
					const files = edit.files ?? [];
					// The same limits as a chat message's files: at most 10, 20 MiB each.
					if (edit.files !== undefined) validateFiles(files);
					if ((text === "" && files.length === 0) || text.length > 4000) throw new Error("A reply needs words or files, at most 4000 characters");
					const agent = this.agentOf(task);
					const host = this.#replyHost(task, agent);
					if (edit.resume && edit.close) throw new Error("A reply either resumes the task or closes it, not both");
					// The page's state, not this board's: the board may have moved on before the page saw it.
					const shown = edit.resume || edit.close ? edit.expect : undefined;
					if ((edit.resume || edit.close) && (typeof shown !== "string" || shown === "")) throw new Error(`Reply & ${edit.close ? "close" : "resume"} needs the state the page showed; read the task again`);
					if (shown !== undefined && shown !== (task.state ?? "NONE")) throw new Error(`expected ${shown}, found ${task.state ?? "NONE"}; read the task again`);
					if (edit.resume) this.#assignable(task, agent, host);
					if (edit.close && !(task.state && flows(task.state, "DONE", false))) throw new Error(`${task.state ?? "That heading"} does not go to DONE`);
					// A reply that goes on to resume or close is refused, before anything is written, by the state check the
					// next write makes, so a task changed since the board read it keeps no reply to be sent twice.
					const expectDisk = shown !== undefined ? (overlaidTurn ? (diskState || "NONE") : shown) : undefined;
					const expect = expectDisk !== undefined ? { expect: expectDisk } : {};
					const out = files.length === 0
						? await this.#edit("reply", file, heading, JSON.stringify({ who: user, text, ...expect }))
						: await this.#staged(files, (staged) => this.#edit("reply", file, heading, JSON.stringify({ who: user, text, files: staged, ...expect })));
					// Files give a heading without an ID one; it goes by that from now on.
					const id = task.id ? undefined : /^id:(\S+)$/m.exec(out)?.[1];
					if (id) key = `id:${id}`;
					if (!edit.resume && !edit.close) return out;
					// Changed in the moment between the two writes: the reply stays saved, and is said to be.
					try {
						if (edit.close) {
							if (overlaidTurn && diskState === "DONE") return out;
							return out + await this.#edit("todo", file, id ? key : heading, "DONE", "--expect", overlaidTurn ? diskState : task.state!);
						}
						const resumed = await this.#assign(task, file, id ? key : heading, agent, host, request, `Resumed with ${agent} on ${host} from June's board.`, user);
						// A resume gives a heading without an ID one too, and prints it.
						const given = task.id || id ? undefined : /"id":"([^"]+)"/.exec(resumed)?.[1];
						if (given) key = `id:${given}`;
						return out + resumed;
					} catch (error) {
						warning = `Reply saved, but not ${edit.close ? "closed" : "resumed"}: ${(error as Error).message}`;
						return out;
					}
				}
				case "title": {
					const title = String(edit.title ?? "").trim();
					if (title === "" || /[\n\r]/.test(title)) throw new Error("A title is one line of words");
					if (!task.revision) throw new Error("The board has no revision for that task yet; wait for it to refresh");
					// A queued task is renamed under the dispatcher's lock (org-edit update-task), never running work.
					if (task.state !== undefined && !renamable.includes(task.state)) throw new Error("Only a plain, TODO, LOOK, HOLD or queued AUTO task can be renamed, never running work");
					const out = await this.#edit("update-task", file, heading, JSON.stringify({ revision: task.revision, request, note: `${user} renamed it from June's board.`, title }));
					if (!task.id) key = outlineKey(task.file, task.path, title);
					return out;
				}
				case "schedule":
				case "deadline": {
					const when = String(edit.when ?? "").trim();
					if (when === "") throw new Error("Give a date such as fri 9:00, 2026-11-28, +2d, or none to clear it");
					// A queued task's start moves only while nothing has launched it, checked under the dispatcher's lock.
					if (edit.action === "schedule" && task.state === "AUTO") {
						if (!task.id || !task.revision) throw new Error("A queued task's start moves once the board has its ID and revision; wait for it to refresh");
						if (!/^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?$/.test(when)) throw new Error("Pick a date and time for a queued task's new start");
						const owner = this.hostOf(task);
						let env: Record<string, string | null> | undefined;
						if (this.#runners && owner !== this.#config.herdr.host && this.#config.dispatch.hosts.includes(owner)) {
							if (this.#runners.connected?.(owner)?.capabilities.includes("check-worker")) {
								try {
									await this.#runners.command(owner, "check-worker", { taskId: task.id });
									env = { ORG_EDIT_OWNER_CHECKED: owner };
								} catch (error) {
									if (error instanceof RunnerUnavailable)
										throw new Error(`${error.message} That queued task runs on ${owner}; ${owner} needs to be awake and connected to reschedule it.`, { cause: error });
									if (error instanceof RunnerLost)
										throw new Error(`${error.message}. Wait for ${owner} to reconnect before trying again.`, { cause: error });
									throw error;
								}
							} else {
								try {
									const moved = await this.#runners.command(owner, "reschedule-task", {
										file: task.file,
										heading,
										revision: task.revision,
										scheduled: when,
										note: "Moved from June's board.",
										key: request,
									});
									return JSON.stringify(moved);
								} catch (error) {
									if (error instanceof RunnerUnavailable)
										throw new Error(`${error.message} That queued task runs on ${owner}; ${owner} needs to be awake and connected to reschedule it.`, { cause: error });
									if (error instanceof RunnerLost)
										throw new Error(`${error.message}. Wait for ${owner}'s copy to sync before trying again.`, { cause: error });
									throw error;
								}
							}
						}
						return this.#editEnv(env, "reschedule-task", file, heading, when, JSON.stringify({ revision: task.revision, request, note: "Moved from June's board.", who: user }));
					}
					return this.#edit(edit.action, file, heading, this.#when(when));
				}
				case "archive": {
					if (task.state !== "DONE") throw new Error("Only a DONE task is archived");
					return this.#edit("archive", file, heading);
				}
				case "trash":
					return this.#edit("trash", file, heading);
				case "checkbox": {
					const { line, text, checked } = edit;
					const revision = edit.undo === true ? task.revision ?? "" : edit.revision;
					if (!Number.isSafeInteger(line) || line < 1 || typeof text !== "string" || typeof checked !== "boolean" || !/^[0-9a-f]{64}$/.test(String(revision)))
						throw new Error("A tick needs the item's line, its words, checked or not, and the page's revision");
					return this.#edit("checkbox", file, heading, JSON.stringify({ revision, line, text, checked }));
				}
				default:
					throw new Error(`Unknown edit ${(edit as { action?: unknown }).action}`);
			}
		})();
		return warning === undefined ? { text, key } : { text, key, warning };
	}

	/** The user's direct creation of a task heading in FILE, with a generated ID and optional dates or assignment. */
	async create(spec: TaskCreate, request: string): Promise<{ key: string; id: string; file: string; title: string; state: string; written: boolean }> {
		const file = typeof spec.file === "string" ? spec.file.trim() : "";
		if (file === "" || file.startsWith("/") || file.split("/").includes("..") || !file.endsWith(".org"))
			throw new Error("Pick a writable .org agenda file");
		if (protectedOf(this.#config.org).includes(file))
			throw new Error(`${file} is rebuilt by another program and cannot hold new tasks`);
		const title = typeof spec.title === "string" ? spec.title.trim() : "";
		if (title === "" || /[\n\r]/.test(title)) throw new Error("A title is one line of words");
		const agent = typeof spec.agent === "string" ? spec.agent.trim() : "";
		const rawState = typeof spec.state === "string" ? spec.state.trim().toUpperCase() : "";
		const state = agent !== "" ? "AUTO" : (rawState || "TODO");
		if (!["TODO", "HOLD", "WORK", "AUTO"].includes(state))
			throw new Error("State must be TODO, HOLD, WORK, or AUTO");
		if (state === "AUTO" && agent === "")
			throw new Error("Assign a clanker or harness for an AUTO task");
		let host: string | undefined;
		if (state === "AUTO") {
			host = (typeof spec.host === "string" && spec.host.trim() !== "" ? spec.host.trim() : undefined)
				?? this.#cardHost(agent)
				?? this.#config.dispatch.host
				?? this.#config.dispatch.hosts[0]
				?? this.#config.herdr.host;
			this.#checkAgentHost(agent, host);
		}
		const scheduled = typeof spec.scheduled === "string" ? spec.scheduled.trim() : "";
		const deadline = typeof spec.deadline === "string" ? spec.deadline.trim() : "";
		if (scheduled !== "") this.#when(scheduled);
		if (deadline !== "") this.#when(deadline);
		const payload: Record<string, string> = { title, state, request };
		if (scheduled !== "") payload.scheduled = scheduled;
		if (deadline !== "") payload.deadline = deadline;
		if (state === "AUTO") {
			payload.agent = agent;
			payload.host = host!;
		}
		const out = await this.#edit("create-task", join(this.#config.org.root, file), JSON.stringify(payload));
		let parsed: { id?: string; heading?: string; state?: string; written?: boolean };
		try {
			parsed = JSON.parse(out.trimEnd().split("\n").at(-1)!);
		} catch (cause) {
			throw new Error("org-edit create-task did not return a result", { cause });
		}
		if (!parsed.id) throw new Error("org-edit create-task returned no ID");
		return {
			key: `id:${parsed.id}`,
			id: parsed.id,
			file,
			title: parsed.heading ?? title,
			state: parsed.state ?? state,
			written: parsed.written === true,
		};
	}

	/** The user's restore of an archived or trashed task: HEADING from FILE, an archive.org, archive/YYYY-MM.org or
	 * trash.org under the Org root, back to its file. */
	async restore(file: string, heading: string): Promise<string> {
		if (typeof file !== "string" || !/(^|\/)(archive\.org|trash\.org|archive\/\d{4}-\d{2}\.org)$/.test(file) || file.split("/").includes("..") || file.startsWith("/"))
			throw new Error("restore takes an archive.org, archive/YYYY-MM.org or trash.org under the Org root");
		if (typeof heading !== "string" || heading.trim() === "" || /[\n\r]/.test(heading)) throw new Error("restore needs the task's heading");
		return this.#edit("restore", join(this.#config.org.root, file), heading);
	}

	#when(when: string): string {
		if (/[\n\r]/.test(when) || when.length > 60) throw new Error("Give a date such as fri 9:00, 2026-11-28, +2d, or none to clear it");
		return when;
	}

	#checkAgentHost(agent: string, host: string): void {
		const agents = this.#config.dispatch.agents ?? [this.#config.dispatch.agent ?? "pi"];
		if (!agents.includes(agent)) {
			const card = this.#dataDir ? findCard(readClankers(this.#dataDir), agent) : undefined;
			if (!card) throw new Error(`Agent must be one of ${agents.join(", ")}`);
			if (card.problems.length) throw new Error(`${card.name} cannot be used: ${card.problems.join("; ")}`);
		}
		if (this.#config.dispatch.hosts.length > 0 && !this.#config.dispatch.hosts.includes(host)) throw new Error(`Host must be one of ${this.#config.dispatch.hosts.join(", ")}`);
	}

	#assignable(task: Task, agent: string, host: string): void {
		if (!states.resumable.includes(task.state ?? "")) throw new Error("Only a TODO, LOOK or HOLD task can be handed to a clanker; stop a running one first");
		this.#checkAgentHost(agent, host);
	}

	#assign(task: Task, file: string, heading: string, agent: string, host: string, request: string, note: string, user: string): Promise<string> {
		return this.#edit("todo", file, heading, "AUTO", "--expect", task.state!, "--request", request, "--host", host, "--agent", agent, "--who", user, "--note", note);
	}

	/**
	 * FILES written where the Org engine can read them (a private folder under June's data, else the system's temporary
	 * one), for the length of USE alone: org-edit copies them to the heading's attachment folder, and this one goes.
	 */
	async #staged<T>(files: readonly FileAttachment[], use: (staged: { path: string; name: string }[]) => Promise<T>): Promise<T> {
		const parent = this.#dataDir ? join(this.#dataDir, "attach-staging") : tmpdir();
		await mkdir(parent, { recursive: true, mode: 0o700 });
		const dir = await mkdtemp(join(parent, "reply-"));
		try {
			const staged = [];
			for (const [i, f] of files.entries()) {
				const name = safeName(f.name);
				const path = join(dir, `${i}-${name}`);
				await writeFile(path, Buffer.from(f.data, "base64"), { mode: 0o600 });
				staged.push({ path, name });
			}
			return await use(staged);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	}

	/** June's :live: tag on TASK, from the sessions she sees (src/live.ts): not the user's edit, and never a worker's. */
	async live(task: Task, on: boolean): Promise<string> {
		return this.#edit("live", join(this.#config.org.root, task.file), headingOf(task), on ? "on" : "off");
	}

	/** TASK to WORK while an agent is at it, or back to the state it had once its turn is over (src/live.ts). */
	async turn(task: Task, working: boolean): Promise<string> {
		const action = task.state === "DONE" ? "reopen" : "working";
		return this.#edit("live", join(this.#config.org.root, task.file), headingOf(task), working ? action : "rest");
	}

	/** One org-edit call, waiting its turn behind a dispatcher pass rather than failing. */
	async #edit(...args: string[]): Promise<string> {
		return this.#editEnv(undefined, ...args);
	}

	async #editEnv(env: Record<string, string | null> | undefined, ...args: string[]): Promise<string> {
		try {
			return await this.#commands.edit(args, (LOCK_WAIT_S + 60) * 1000, { wait: LOCK_WAIT_S, protected: protectedOf(this.#config.org).join(":") }, env);
		} catch (error) {
			throw new Error(said(error instanceof OrgEditError ? { stderr: error.message, exitCode: error.exitCode } : error));
		}
	}
}
