// June's :live: tag (see "Agents and projects" in docs/interfaces.org): Jon's agenda mixes tasks he hands to agents
// with his own, so a PROG task an agent session holds now carries :live:, dispatched or started by hand, and loses it
// when the session ends. The dispatcher puts it on at launch; for the rest the daemon writes it, through org-edit's `live` command under the dispatcher's lock;
// leaving PROG takes it off at once in Org itself (org-dispatch--leave-prog), and this catches the rest: a session
// that closed, a state changed in Jon's Emacs. A change waits a minute, so a restarting session does not flap the tag.
//
// It also keeps a task in PROG while an agent is at it (Jon, 2026-12-14: "all tasks with an active working agent should
// always be PROG until it finishes its turn"): words typed to the session of a task in LOOK start a turn that nothing
// else moves the task for. When the turn ends with the task still as June set it, it goes back to the state it had; an
// agent that set a state of its own has settled that. Org logs neither (org-edit live working|rest).
import type { Agenda, Agents, Task, Worker } from "./board.ts";
import type { Logger } from "./runtime.ts";

type Held<T> = { value: T; revision: string; at: number };

export type LiveBoards = {
	agents(maxAgeMs?: number): Promise<Held<Agents>>;
	agenda(maxAgeMs?: number): Promise<Held<Agenda>>;
	onChange(listener: () => void): () => void;
	watchAgenda(): () => void;
};

export type LiveEdits = { live(task: Task, on: boolean): Promise<string>; turn(task: Task, working: boolean): Promise<string> };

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

/** A session link alone never reopens DONE. Only a reply from that task's page can do that. */
const FROM = new Set(["TODO", "LOOK", "HOLD"]);

/**
 * What she has seen of the turn on a task: its STATE, and SINCE when, while the turn ran. A turn SEEN to start
 * found the task in that state; one already running, or whose agent changed the state, may be writing its last words
 * after a LOOK of its own, so that is given longer before it counts as still at work.
 */
type Turn = { state: string; since: number; seen: boolean; asked?: number };

export class LiveTags {
	readonly #o: { boards: LiveBoards; edits: LiveEdits; log: Logger; settleMs: number; tickMs: number; turnMs: number; lateMs: number; now: () => number };
	readonly #turns = new Map<string, Turn>();
	readonly #replies = new Map<string, { key: string; session?: string; expires: number; phase: "waiting" | "working" | "reopened" }>();

	/** Tasks to put back, since when, and whether it was asked for. */
	readonly #rests = new Map<string, { since: number; asked?: number }>();
	/** The sessions in a turn when she last looked; undefined before the first look. */
	#sessions?: Set<string>;
	#soon?: NodeJS.Timeout;
	/** Each change seen and since when; made once it has held for settleMs. */
	readonly #pending = new Map<string, { on: boolean; since: number }>();
	/** Changes made, until the agenda shows them, so a board read before the export is not acted on twice. */
	readonly #made = new Map<string, { on: boolean; at: number }>();
	/** Changes org-edit refused, not tried again until the task's wanted state flips. */
	readonly #refused = new Set<string>();
	#running?: Promise<void>;

	constructor(options: { boards: LiveBoards; edits: LiveEdits; log: Logger; settleMs?: number; tickMs?: number; /** How long a turn runs before its task goes to PROG, and is over before it goes back. */ turnMs?: number; /** The same for a state set while the turn ran. */ lateMs?: number; now?: () => number }) {
		this.#o = { settleMs: 60_000, tickMs: 60_000, turnMs: 20_000, lateMs: 180_000, now: Date.now, ...options };
	}

	/** Only called after hc accepted the reply. Wait for work, not just an open terminal. */
	followUp(worker: Worker, key: string): void {
		this.#replies.set(`${worker.host}|${worker.terminal}`, { key, session: worker.session, expires: this.#o.now() + 60_000, phase: "waiting" });
	}

	/** Look every tickMs, and whenever the boards change, until the returned function is called. */
	start(): () => void {
		// The agenda, kept fresh by its file watch, so a look reads it without an export.
		const unwatch = this.#o.boards.watchAgenda();
		const timer = setInterval(() => void this.tick(), this.#o.tickMs);
		timer.unref?.();
		const unlisten = this.#o.boards.onChange(() => void this.tick(Number.POSITIVE_INFINITY));
		return () => {
			clearInterval(timer);
			clearTimeout(this.#soon);
			unlisten();
			unwatch();
		};
	}

	/** One look: the sessions (at most a little under a tick old, or as they are after a change) against the tags and states. */
	tick(maxAgeMs = this.#o.tickMs - 10_000): Promise<void> {
		this.#running ??= (async () => {
			try {
				const agents = (await this.#o.boards.agents(maxAgeMs)).value;
				const agenda = (await this.#o.boards.agenda()).value;
				const { workers, replies } = this.#targets(agenda, agents.workers);
				const active = { workers, hosts: agents.hosts };
				await this.#turn(agenda, active, replies);
				await this.#apply(liveChanges(agenda, active));
			} catch (error) {
				this.#o.log.warn("live_tags_failed", { error: (error as Error).message });
			} finally {
				this.#running = undefined;
			}
		})();
		return this.#running;
	}

	/** A session can be linked from several headings. Bind a delivered reply to just one turn. */
	#targets(agenda: Agenda, current: Worker[]) {
		const replies = new Set<string>();
		const workers = current.slice();
		for (const [address, reply] of this.#replies) {
			const i = workers.findIndex((w) => `${w.host}|${w.terminal}` === address && w.session === reply.session);
			const w = workers[i];
			const task = agenda.tasks[reply.key];
			const linked = w?.session && task?.sessions.some((link) => link.split("@")[0] === `herdr:${w.host}/${w.agent}:${w.session}`);
			const waiting = reply.phase === "waiting";
			if (!w || !task || (w.taskKey !== reply.key && !linked) ||
				(waiting && this.#o.now() >= reply.expires) ||
				(!waiting && w.status !== "working" && w.status !== "blocked")) {
				this.#replies.delete(address);
				continue;
			}
			if (task.state === "PROG" && !waiting) reply.phase = "reopened";
			else if (task.state !== "DONE" || reply.phase === "reopened") {
				this.#replies.delete(address);
				continue;
			}
			if (waiting && w.status !== "working") continue;
			if (waiting) reply.phase = "working";
			if (reply.phase === "working") replies.add(reply.key);
			workers[i] = { ...w, taskKey: reply.key };
		}
		return { workers, replies };
	}

	/** PROG for the tasks agents are at, and back once their turns are over. */
	async #turn(agenda: Pick<Agenda, "tasks">, agents: Pick<Agents, "workers" | "hosts">, replies: Set<string>): Promise<void> {
		const now = this.#o.now();
		const name = (w: Worker) => `${w.host}|${w.terminal}`;
		const at = (status: string[]) => new Set(agents.workers.filter((w) => w.taskKey !== undefined && status.includes(w.status)).map((w) => w.taskKey!));
		const working = at(["working"]);
		// A session waiting on its own permission dialog is still in its turn.
		const busy = at(["working", "blocked"]);
		const down = new Set(agents.hosts.filter((h) => !h.ok).map((h) => h.host));
		// A task whose session she saw at rest, and now at work, is at the start of its turn. One session may be linked
		// from several tasks, and turns to another as it finishes one: that is the same turn.
		const before = this.#sessions;
		this.#sessions = new Set(agents.workers.filter((w) => w.status === "working" || w.status === "blocked").map(name));
		const began = (key: string) => before !== undefined && !agents.workers.some((w) => w.taskKey === key && w.status === "working" && before.has(name(w)));
		let next = Number.POSITIVE_INFINITY;
		const due = (since: number, ms: number) => { const left = since + ms - now; if (left > 0) next = Math.min(next, left); return left <= 0; };
		// Asked and not yet on the agenda: five minutes at most. A refusal waits as long; the dispatcher's lock, for the next look.
		const edit = async (task: Task, on: boolean, mark: { asked?: number }) => {
			if (mark.asked !== undefined && now - mark.asked < 300_000) return;
			try {
				mark.asked = now;
				await this.#o.edits.turn(task, on);
				this.#o.log.info("live_turn", { key: task.key, working: on });
			} catch (error) {
				const message = (error as Error).message;
				if (/busy|held the file/i.test(message)) delete mark.asked;
				this.#o.log.warn("live_turn_failed", { key: task.key, working: on, error: message });
			}
		};
		for (const key of [...this.#turns.keys()]) if (!busy.has(key)) this.#turns.delete(key);
		for (const key of working) {
			const task = agenda.tasks[key];
			if (!task) continue;
			const state = task.state ?? "";
			let turn = this.#turns.get(key);
			if (turn === undefined || turn.state !== state) {
				turn = { state, since: now, seen: turn === undefined && began(key) };
				this.#turns.set(key, turn);
			}
			if ((!FROM.has(state) && !replies.has(key)) || task.protected || task.devReview || task.reviewPhase !== undefined || task.reviewParent !== undefined) continue;
			if (due(turn.since, turn.seen || replies.has(key) ? this.#o.turnMs : this.#o.lateMs)) await edit(task, true, turn);
		}
		const over = Object.values(agenda.tasks).filter((t) => t.liveFrom !== undefined && !t.protected && (t.state !== "PROG" || !busy.has(t.key)) &&
			// Its session is on a host out of reach, so whether its turn is over cannot be seen.
			(t.state !== "PROG" || !t.sessions.some((link) => down.has(/^herdr:([^/]+)\//.exec(link)?.[1] ?? ""))));
		const keys = new Set(over.map((t) => t.key));
		for (const key of [...this.#rests.keys()]) if (!keys.has(key)) this.#rests.delete(key);
		for (const task of over) {
			let rest = this.#rests.get(task.key);
			if (rest === undefined) {
				rest = { since: now };
				this.#rests.set(task.key, rest);
			}
			if (due(rest.since, this.#o.turnMs)) await edit(task, false, rest);
		}
		// Looked at again as soon as one is due, rather than a minute on.
		clearTimeout(this.#soon);
		if (Number.isFinite(next)) {
			this.#soon = setTimeout(() => void this.tick(5_000), next + 50);
			this.#soon.unref?.();
		}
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
