// Safe Org writes through the authoring commands, with request IDs for creation and notes.
import { SETTABLE, taskState } from "../task-states.ts";
import { randomUUID } from "node:crypto";
import { lit, obj, opt, str, union } from "@earendil-works/pi-schema";
import { defineExtension, defineTool, type Extension } from "@earendil-works/pi-durable";
import type { Config } from "../config.ts";
import { TaskCommands } from "../task-commands.ts";
import { writable } from "./dispatch.ts";
import { type Run, runProcess } from "./herdr.ts";
import { locate, type Org, outline, parseHeading } from "./org.ts";
import { user } from "../user.ts";
import type { CreatedTasks } from "../created.ts";

/** The states June may set by hand. AUTO grants an agent work, so it has its own tools. */
type Settable = (typeof SETTABLE)[number];

export type NewTask = {
	file: string;
	title: string;
	/** The heading to file it under; omitted, it becomes a first-level heading after the preamble, newest first. */
	under?: string;
	body?: string;
	scheduled?: string;
	deadline?: string;
	/** False writes a plain heading, a record such as meeting notes rather than something to do. */
	todo?: boolean;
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

export class OrgWrites {
	readonly #org: Org;
	readonly #config: Config;
	readonly #commands: TaskCommands;
	readonly #created: CreatedTasks | undefined;

	constructor(org: Org, config: Config, run: Run = runProcess, commands = new TaskCommands(run), created?: CreatedTasks) {
		this.#org = org;
		this.#config = config;
		this.#commands = commands;
		this.#created = created;
	}

	/** Write a TODO and its dates together, or add a plain heading. */
	async addTask({ file, todo, ...spec }: NewTask, request: string = randomUUID()) {
		const path = await writable(this.#org, this.#config, file);
		const { id, created, ...result } = await this.#commands.author<{ heading: string; written: boolean; planning?: string; id?: string; created?: boolean }>(
			todo === false ? "add-heading" : "add-task", path, JSON.stringify({ ...spec, request }),
		);
		// A TODO this request created is June's to close later. A replay records it too, in case the first run stopped here.
		if (created && id) this.#created?.add(id, this.#org.rel(path));
		return { file: this.#org.rel(path), ...result };
	}

	/** Add a paragraph or list to a heading's own text, before its subheadings. */
	async addNote(file: string, heading: string, text: string, request: string = randomUUID()) {
		const path = await writable(this.#org, this.#config, file);
		const result = await this.#commands.author<{ heading: string; written: boolean }>(
			"add-note", path, JSON.stringify({ heading, text, request }),
		);
		return { file: this.#org.rel(path), ...result };
	}

	/** Change a state through Org, refused if it is no longer `expected`; already there is a replay, not a conflict. */
	async setState(file: string, heading: string, state: Settable, expected: string) {
		if (!SETTABLE.includes(state)) throw new Error(`June sets ${SETTABLE.join(", ")} by hand; AUTO has its own tools`);
		const path = await writable(this.#org, this.#config, file);
		const lines = await this.#org.lines(path);
		const line = locate(lines, heading, this.#org.rel(path));
		const current = parseHeading(lines[line - 1]!, line)!.state;
		if (current === state) return { file: this.#org.rel(path), heading: lines[line - 1], written: false };
		if (current === "AUTO") throw new Error("An AUTO task belongs to the dispatcher until an agent finishes it; to change a queued one, use org_pause_task");
		if ((current ?? "") !== taskState(expected.trim().toUpperCase())) throw new Error(`Expected ${expected || "no state"}, found ${current ?? "no state"}; read it again`);
		// Org checks again as it saves, in case the file changed since this read.
		const check = current === undefined ? [] : ["--expect", current];
		const out = await this.#commands.edit(["todo", path, outline(lines, line).map((h) => h.title).join(" / "), state, ...check], 60_000);
		return { file: this.#org.rel(path), heading: out.trim().split("\n")[0], written: true };
	}

	/** Update only title/Scope under the dispatcher's lock, with revision and replay guards. */
	async updateTask(request: TaskUpdate) {
		const path = await writable(this.#org, this.#config, request.file);
		const { file: _, heading, key, ...spec } = request;
		const out = await this.#commands.edit(["update-task", path, heading, JSON.stringify({ ...spec, request: key })], 120_000).catch((error: Error) => {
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

	/** Set or clear SCHEDULED or DEADLINE through Org. */
	async setDate(file: string, heading: string, kind: "scheduled" | "deadline", when: string) {
		const path = await writable(this.#org, this.#config, file);
		const lines = await this.#org.lines(path);
		const line = locate(lines, heading, this.#org.rel(path));
		if (kind === "scheduled" && parseHeading(lines[line - 1]!, line)!.state === "AUTO")
			throw new Error("Use org_reschedule_task for a queued AUTO start; read the whole task first");
		const out = await this.#commands.edit([kind === "scheduled" ? "schedule" : "deadline", path, outline(lines, line).map((h) => h.title).join(" / "), when], 60_000);
		return { file: this.#org.rel(path), heading: out.trim() };
	}
}

const WHEN = "As org-edit takes it: a date (2026-10-30, +3d, fri, today), an optional time or range (14:00, 9:00-10:30), and optional repeater or warning cookies (+1w, .+1d, -2d)";

export function createOrgWriteExtension(config: Config, org: Org, instance: string, run: Run = runProcess, commands = new TaskCommands(run), created?: CreatedTasks): Extension {
	const writes = new OrgWrites(org, config, run, commands, created);
	const json = (value: unknown) => ({ output: [{ type: "text" as const, text: JSON.stringify(value, null, 1) }] });
	const file = str({ description: "Agenda Org file under ~/org, as org_search returns it" });
	const heading = str({ description: 'Exact title, outline path such as "Parent / Title", or id:UUID' });
	return defineExtension({
		name: "org-write",
		tools: [
			defineTool({
				name: "org_add_task",
				description: `Add a TODO for ${user()} to an agenda file, where their agenda and phone see it, optionally with a SCHEDULED or DEADLINE time; a deadline is how to remind them at a set time. File it where it belongs: under the heading it concerns in a life file, or in the project file, after searching. Writes once: an open TODO with the same title in the same place is reused. Never for agent work, which org_queue_task queues.`,
				parameters: obj({
					file,
					title: str({ description: "Concise verb-led title, without keyword or tags" }),
					under: opt(str({ description: "Heading to file it under, as heading; omit for a first-level heading after the preamble" })),
					body: opt(str({ description: "Optional Org text: one physical line per paragraph or list item" })),
					scheduled: opt(str({ description: `When to start; ${WHEN}` })),
					deadline: opt(str({ description: `When it is due; ${WHEN}` })),
				}),
				replay: "safe",
				execute: async (args, api) => json(await writes.addTask(args, `${instance}:${api.taskId}`)),
			}),
			defineTool({
				name: "org_add_heading",
				description: `Add a plain heading, with no TODO state, for a record that is not something to do: a meeting, reference material, a topic its notes collect under. In a project file, add a first-level one only as the parent of open tasks you then file under it; put reference material in the project's notes.org and other records under the task they concern. A task directory's heading links its files with file: links relative to the project file. Writes once: a heading with the same title in the same place is reused. Use org_add_task instead when ${user()} has something to do.`,
				parameters: obj({
					file,
					title: str({ description: "Concise title, without keyword or tags" }),
					under: opt(str({ description: "Heading to file it under, as heading; omit for a first-level heading after the preamble" })),
					body: opt(str({ description: "Optional Org text: one physical line per paragraph or list item" })),
				}),
				replay: "safe",
				execute: async (args, api) => json(await writes.addTask({ ...args, todo: false }, `${instance}:${api.taskId}`)),
			}),
			defineTool({
				name: "org_add_note",
				description: "Add a paragraph or list to the end of an Org heading's own text, before its subheadings. Use it for a fact that belongs with a task or topic, such as a changed time or a reply received; not for what is said on agent tasks, which their LOGBOOK records. Writes once: text already there is not added again.",
				parameters: obj({ file, heading, text: str({ description: "Org text, one physical line per paragraph or list item; no headings, dates, or drawers" }) }),
				replay: "safe",
				execute: async (args, api) => json(await writes.addNote(args.file, args.heading, args.text, `${instance}:${api.taskId}`)),
			}),
			defineTool({
				name: "org_update_task",
				description: `Correct an existing task's stale title and/or Scope when ${user()} asks to organize or update their work. Read the whole task with org_read_task first and pass its revision. Keeps state, priority, tags, dates, prerequisites, checklist and history; records replaced content and the reason in its LOGBOOK. scope replaces only a direct Scope section's prose. If none exists, it replaces the heading's own prose below metadata with a new direct Scope section ahead of child sections, which a live-content or deployment approval needs. Old prose stays in its LOGBOOK. Never expand permissions, waive approval gates or rewrite what its LOGBOOK recorded. Refuses AUTO, PROG, DONE, active/unknown agents and review-contract tasks; to change a queued AUTO task, park it first with org_pause_task, then update it and requeue it with org_resume_task yourself. Stop/reconcile active work first; this tool never resumes or launches anything. A remote task needs that host's June. Requires updated installed org-edit; never bypass a refusal with raw edits.`,
				parameters: obj({
					file,
					heading,
					revision: str({ description: "Exact revision returned by org_read_task; stale reads are refused" }),
					title: opt(str({ description: "Replacement title without keyword, priority or tags; omit to keep it" })),
					scope: opt(str({ description: "Replacement Scope prose or lists, one physical line per paragraph/item; no headings, drawers, dates or directives. Omit to keep it" })),
					note: str({ description: `One line recording ${user()}'s request and why the old wording is stale; preserve other instructions` }),
				}),
				replay: "safe",
				execute: async (args, api) => json(await writes.updateTask({ ...args, key: `${instance}:${api.taskId}` })),
			}),
			defineTool({
				name: "org_set_state",
				description: `Change a heading's TODO state through Org, which writes CLOSED and logging. Only when ${user()} asks, or for a TODO you added for them that is plainly done. Never AUTO; agent tasks close through org_complete_task. Refused if the state is no longer expected.`,
				parameters: obj({
					file,
					heading,
					state: union(SETTABLE.map((s) => lit(s))),
					expected: str({ description: "The state you just read, or empty for none" }),
				}),
				replay: "safe",
				execute: async (args) => json(await writes.setState(args.file, args.heading, args.state, args.expected)),
			}),
			defineTool({
				name: "org_set_date",
				description: "Set or remove a heading's SCHEDULED or DEADLINE through Org, which writes the weekday and handles repeaters. Use org_reschedule_task, not this tool, to change a queued AUTO start. Queue new agent work with org_queue_task's scheduled, and date an existing TODO, LOOK, or HOLD task before resuming it.",
				parameters: obj({
					file,
					heading,
					kind: union([lit("scheduled"), lit("deadline")]),
					when: str({ description: `${WHEN}; or none to remove it` }),
				}),
				replay: "safe",
				execute: async (args) => json(await writes.setDate(args.file, args.heading, args.kind, args.when)),
			}),
		],
	});
}
