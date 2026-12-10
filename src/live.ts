// June's :live: tag (see "Agents and projects" in docs/interfaces.org): Jon's agenda mixes tasks he hands to agents
// with his own, so a PROG task an agent session holds now carries :live:, dispatched or started by hand, and loses it
// when the session ends. The daemon is its one writer, through org-edit's `live` command under the dispatcher's lock;
// leaving PROG takes it off at once in Org itself (org-dispatch--leave-prog), and this catches the rest: a session
// that closed, a state changed in Jon's Emacs. A change waits a minute, so a restarting session does not flap the tag.
import type { Agenda, Agents, Task } from "./board.ts";
import type { Logger } from "./runtime.ts";

type Held<T> = { value: T; revision: string; at: number };

export type LiveBoards = {
	agents(maxAgeMs?: number): Promise<Held<Agents>>;
	agenda(maxAgeMs?: number): Promise<Held<Agenda>>;
	onChange(listener: () => void): () => void;
	watchAgenda(): () => void;
};

export type LiveEdits = { live(task: Task, on: boolean): Promise<string> };

/**
 * The tags to change: on for a PROG task a session holds (working, blocked, or idle at its prompt), off for any other
 * task that carries it. A task with a session on a host out of reach keeps its tag, since that session cannot be seen;
 * a file another program rebuilds is left alone.
 */
export function liveChanges(agenda: Pick<Agenda, "tasks">, agents: Pick<Agents, "workers" | "hosts">): { task: Task; on: boolean }[] {
	const held = new Set(agents.workers.map((w) => w.taskKey).filter((k): k is string => k !== undefined));
	const down = new Set(agents.hosts.filter((h) => !h.ok).map((h) => h.host));
	const out: { task: Task; on: boolean }[] = [];
	for (const task of Object.values(agenda.tasks)) {
		if (task.protected) continue;
		const has = task.tags.includes("live");
		const want = task.state === "PROG" && held.has(task.key);
		if (has === want) continue;
		const unseen = task.sessions.some((link) => down.has(/^herdr:([^/]+)\//.exec(link)?.[1] ?? ""));
		if (!want && task.state === "PROG" && unseen) continue;
		out.push({ task, on: want });
	}
	return out;
}

export class LiveTags {
	readonly #o: { boards: LiveBoards; edits: LiveEdits; log: Logger; settleMs: number; tickMs: number; now: () => number };
	/** Each change seen and since when; made once it has held for settleMs. */
	readonly #pending = new Map<string, { on: boolean; since: number }>();
	/** Changes made, until the agenda shows them, so a board read before the export is not acted on twice. */
	readonly #made = new Map<string, { on: boolean; at: number }>();
	/** Changes org-edit refused, not tried again until the task's wanted state flips. */
	readonly #refused = new Set<string>();
	#running?: Promise<void>;

	constructor(options: { boards: LiveBoards; edits: LiveEdits; log: Logger; settleMs?: number; tickMs?: number; now?: () => number }) {
		this.#o = { settleMs: 60_000, tickMs: 60_000, now: Date.now, ...options };
	}

	/** Look every tickMs, and whenever the boards change, until the returned function is called. */
	start(): () => void {
		// The agenda, kept fresh by its file watch, so a look reads it without an export.
		const unwatch = this.#o.boards.watchAgenda();
		const timer = setInterval(() => void this.tick(), this.#o.tickMs);
		timer.unref?.();
		const unlisten = this.#o.boards.onChange(() => void this.tick(true));
		return () => {
			clearInterval(timer);
			unlisten();
			unwatch();
		};
	}

	/** One look: the sessions (at most a little under a tick old, or as they are after a change) against the tags. */
	tick(changed = false): Promise<void> {
		return (this.#running ??= (async () => {
			try {
				const agents = (await this.#o.boards.agents(changed ? Number.POSITIVE_INFINITY : this.#o.tickMs - 10_000)).value;
				const agenda = (await this.#o.boards.agenda()).value;
				await this.#apply(liveChanges(agenda, agents));
			} catch (error) {
				this.#o.log.warn("live_tags_failed", { error: (error as Error).message });
			} finally {
				this.#running = undefined;
			}
		})());
	}

	async #apply(changes: { task: Task; on: boolean }[]): Promise<void> {
		const now = this.#o.now();
		const keys = new Set(changes.map((c) => c.task.key));
		for (const key of [...this.#pending.keys()]) if (!keys.has(key)) this.#pending.delete(key);
		for (const key of [...this.#made.keys()]) if (!keys.has(key)) this.#made.delete(key);
		for (const r of [...this.#refused]) if (!keys.has(r.slice(0, r.lastIndexOf("|")))) this.#refused.delete(r);
		for (const { task, on } of changes) {
			const key = task.key;
			const made = this.#made.get(key);
			// Made and not yet on the agenda: wait for it, five minutes at most.
			if (made?.on === on && now - made.at < 300_000) continue;
			if (this.#refused.has(`${key}|${on}`)) continue;
			const seen = this.#pending.get(key);
			if (seen?.on !== on) {
				this.#pending.set(key, { on, since: now });
				continue;
			}
			if (now - seen.since < this.#o.settleMs) continue;
			try {
				await this.#o.edits.live(task, on);
				this.#made.set(key, { on, at: now });
				this.#pending.delete(key);
				this.#o.log.info("live_tag", { key, on });
			} catch (error) {
				const message = (error as Error).message;
				// The dispatcher's lock was held: try again next look. Anything else is the file's or the heading's.
				if (!/busy|held the file/i.test(message)) this.#refused.add(`${key}|${on}`);
				this.#o.log.warn("live_tag_failed", { key, on, error: message });
			}
		}
	}
}
