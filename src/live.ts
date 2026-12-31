// June's :live: tag and active-turn WORK overlay (see "Agents and projects" in docs/interfaces.org):
// Jon's agenda mixes tasks he hands to agents with his own, so a WORK task an agent session holds now carries :live:,
// dispatched or started by hand, and loses it when the session ends. A task in TODO, LOOK, or HOLD (or a DONE task
// with a delivered follow-up reply) also shows as WORK with :live: and liveFrom while an agent actively works on it,
// and returns to its prior state once the turn finishes (unless the agent or user settled a new state on disk).
//
// Layer 1 (single-writer Org): all transient :live: tags and active-turn WORK/LIVE_FROM transitions live in bot's
// in-memory board overlay (persisted locally to stateFile across restarts, never written to synced .org files).
// Legacy disk :LIVE_FROM: left behind before this rollout is still retired once via edits.turn(task, false) when its
// turn ends, so no pre-rollout heading stays stuck in WORK.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Agenda, Agents, Task, Worker } from "./board.ts";
import type { Logger } from "./runtime.ts";
import { states, type TaskState } from "./task-states.ts";

type Held<T> = { value: T; revision: string; at: number };

export type LiveBoards = {
	agents(maxAgeMs?: number): Promise<Held<Agents>>;
	agenda(maxAgeMs?: number): Promise<Held<Agenda>>;
	/** Raw disk agenda before the in-memory overlay; falls back to agenda() in minimal test doubles. */
	rawAgenda?(maxAgeMs?: number): Promise<Held<Agenda>>;
	onChange(listener: () => void): () => void;
	watchAgenda(): () => void;
};

/** Optional legacy disk cleanup (rest only, for pre-rollout disk LIVE_FROM). Never called for new turns or :live: tags. */
export type LiveEdits = { live?(task: Task, on: boolean): Promise<string>; turn(task: Task, working: boolean): Promise<string> };

export type LiveTurnOverlay = {
	/** Disk TODO state when the overlay began (TODO, LOOK, HOLD, or DONE). */
	fromState: string;
	/** Equivalent of LIVE_FROM exposed to boards/clients (e.g. "LOOK" or "LOOK [2026-12-14 Mon 13:48]"). */
	liveFrom: string;
	/** True when reopening a DONE task for an explicit follow-up reply (hides closed while working). */
	reopen: boolean;
	/** Epoch ms when the overlay turned on. */
	since: number;
};

export type LiveOverlay = {
	readonly turns: ReadonlyMap<string, LiveTurnOverlay>;
	readonly tags: ReadonlyMap<string, boolean>;
};

export const EMPTY_LIVE_OVERLAY: LiveOverlay = { turns: new Map(), tags: new Map() };

/**
 * Apply transient in-memory :live: tags and active-turn WORK overlays onto a raw disk Agenda without mutating it.
 * Any task whose disk state changed away from its recorded fromState (or became protected / entered a review loop)
 * drops its turn overlay immediately so durable disk state always wins.
 */
export function applyLiveOverlay(agenda: Agenda, overlay: LiveOverlay): Agenda {
	if (overlay.turns.size === 0 && overlay.tags.size === 0) return agenda;
	let changed = false;
	const tasks: Record<string, Task> = {};
	for (const [key, task] of Object.entries(agenda.tasks)) {
		const turn = overlay.turns.get(key);
		if (
			turn !== undefined &&
			!task.protected &&
			!task.devReview &&
			task.reviewPhase === undefined &&
			task.reviewParent === undefined &&
			task.liveFrom === undefined &&
			task.state === turn.fromState
		) {
			const tags = task.tags.includes("live") ? task.tags : [...task.tags, "live"];
			const next: Task = { ...task, state: "WORK", liveFrom: turn.liveFrom, tags };
			if (turn.reopen) delete next.closed;
			tasks[key] = next;
			changed = true;
			continue;
		}
		const tag = overlay.tags.get(key);
		if (tag !== undefined && !task.protected) {
			const has = task.tags.includes("live");
			if (tag && task.state === "WORK" && !has) {
				tasks[key] = { ...task, tags: [...task.tags, "live"] };
				changed = true;
				continue;
			}
			if (!tag && has) {
				tasks[key] = { ...task, tags: task.tags.filter((t) => t !== "live") };
				changed = true;
				continue;
			}
		}
		tasks[key] = task;
	}
	if (!changed) return agenda;

	const counts: Agenda["counts"] = {};
	const changedByFile = new Map<string, number>();
	for (const p of agenda.projects) if (p.changed !== undefined) changedByFile.set(p.file, p.changed);
	for (const f of agenda.files ?? []) if (f.changed !== undefined && !changedByFile.has(f.file)) changedByFile.set(f.file, f.changed);
	const files = new Map<string, Agenda["projects"][number]>();
	for (const task of Object.values(tasks)) {
		if (task.state === undefined) continue;
		const state = task.state as keyof Agenda["counts"];
		counts[state] = (counts[state] ?? 0) + 1;
		const existing = files.get(task.file);
		const when = existing ? undefined : changedByFile.get(task.file);
		const project: Agenda["projects"][number] = existing ?? {
			file: task.file,
			title: task.project,
			area: areaOfPath(task.file),
			counts: {},
			...(when !== undefined ? { changed: when } : {}),
		};
		project.counts[state] = (project.counts[state] ?? 0) + 1;
		files.set(task.file, project);
	}
	const open = (p: Agenda["projects"][number]) => (states.open as TaskState[]).reduce((n, s) => n + (p.counts[s] ?? 0), 0);
	const projects = [...files.values()].filter((p) => open(p) > 0).sort((a, b) => open(b) - open(a) || a.title.localeCompare(b.title));
	return { ...agenda, tasks, counts, projects };
}

function areaOfPath(file: string): Agenda["projects"][number]["area"] {
	const top = file.split("/")[0];
	if (file === "todo.org") return "todo";
	return top === "projects" || top === "areas" || top === "finance" ? top : "other";
}

/**
 * The tags to change: on for a WORK task a session holds (working, blocked, or idle at its prompt), off for any other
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
		const want = task.state === "WORK" && held.has(task.key);
		if (has === want) continue;
		const unseen = task.sessions.some((link) => down.has(/^herdr:([^/]+)\//.exec(link)?.[1] ?? ""));
		if (!want && task.state === "WORK" && unseen) continue;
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
type Turn = { state: string; since: number; seen: boolean };
type ReplyState = { key: string; session?: string; expires: number; phase: "waiting" | "working" | "reopened" };

type PersistedOverlay = {
	turns?: Record<string, LiveTurnOverlay>;
	tags?: Record<string, boolean>;
	replies?: Record<string, ReplyState>;
};

export class LiveTags {
	readonly #o: {
		boards: LiveBoards;
		edits?: LiveEdits;
		onOverlay?: (overlay: LiveOverlay) => void;
		stateFile?: string;
		log: Logger;
		settleMs: number;
		tickMs: number;
		turnMs: number;
		lateMs: number;
		now: () => number;
	};
	readonly #turns = new Map<string, Turn>();
	readonly #replies = new Map<string, ReplyState>();
	/** In-memory active-turn overlays (never written to synced .org files). */
	readonly #overlayTurns = new Map<string, LiveTurnOverlay>();
	/** In-memory :live: tag overrides (true = add :live:, false = strip legacy disk :live:). */
	readonly #overlayTags = new Map<string, boolean>();
	/** Tasks to put back, since when, and for legacy disk LIVE_FROM whether rest was already asked. */
	readonly #rests = new Map<string, { since: number; asked?: number }>();
	/** The sessions in a turn when she last looked; undefined before the first look. */
	#sessions?: Set<string>;
	#soon?: NodeJS.Timeout;
	/** Each tag change seen and since when; applied to the overlay once it has held for settleMs. */
	readonly #pending = new Map<string, { on: boolean; since: number }>();
	#running?: Promise<void>;

	constructor(options: {
		boards: LiveBoards;
		edits?: LiveEdits;
		onOverlay?: (overlay: LiveOverlay) => void;
		/** Local non-synced JSON file (e.g. ~/.local/state/june/live-overlay.json) to survive daemon restarts. */
		stateFile?: string;
		log: Logger;
		settleMs?: number;
		tickMs?: number;
		/** How long a turn runs before its task goes to WORK, and is over before it goes back. */
		turnMs?: number;
		/** The same for a state set while the turn ran. */
		lateMs?: number;
		now?: () => number;
	}) {
		this.#o = { settleMs: 60_000, tickMs: 60_000, turnMs: 20_000, lateMs: 180_000, now: Date.now, ...options };
		this.#load();
	}

	/** Current snapshot of the in-memory overlay, safe for Boards to hold. */
	overlay(): LiveOverlay {
		return { turns: new Map(this.#overlayTurns), tags: new Map(this.#overlayTags) };
	}

	/** Only called after hc accepted the reply. Wait for work, not just an open terminal. */
	followUp(worker: Worker, key: string): void {
		this.#replies.set(`${worker.host}|${worker.terminal}`, { key, session: worker.session, expires: this.#o.now() + 60_000, phase: "waiting" });
		this.#persist();
	}

	/** Clear any active-turn overlay for KEY immediately (e.g. after an explicit user/board state edit). */
	settle(key: string): void {
		let changed = false;
		if (this.#overlayTurns.delete(key)) changed = true;
		this.#turns.delete(key);
		this.#rests.delete(key);
		for (const [address, reply] of this.#replies) {
			if (reply.key === key) {
				this.#replies.delete(address);
				changed = true;
			}
		}
		if (changed) {
			this.#persist();
			this.#o.onOverlay?.(this.overlay());
		}
	}

	/** Look every tickMs, and whenever the boards change, until the returned function is called. */
	start(): () => void {
		// Restore any persisted overlay into Boards immediately on start.
		if (this.#overlayTurns.size > 0 || this.#overlayTags.size > 0) this.#o.onOverlay?.(this.overlay());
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
				const raw = (await (this.#o.boards.rawAgenda ? this.#o.boards.rawAgenda() : this.#o.boards.agenda())).value;
				let dirty = this.#reconcile(raw);
				const effective = applyLiveOverlay(raw, this.overlay());
				const { workers, replies, replyChanged } = this.#targets(effective, agents.workers);
				if (replyChanged) dirty = true;
				const active = { workers, hosts: agents.hosts };
				if (await this.#turn(raw, effective, active, replies)) dirty = true;
				const afterTurn = dirty ? applyLiveOverlay(raw, this.overlay()) : effective;
				if (this.#apply(raw, liveChanges(afterTurn, active))) dirty = true;
				if (dirty) {
					this.#persist();
					this.#o.onOverlay?.(this.overlay());
				}
			} catch (error) {
				this.#o.log.warn("live_tags_failed", { error: (error as Error).message });
			} finally {
				this.#running = undefined;
			}
		})();
		return this.#running;
	}

	/** Drop persisted/active overlays whose underlying disk task disappeared or moved to a new durable state. */
	#reconcile(raw: Pick<Agenda, "tasks">): boolean {
		let dirty = false;
		for (const [key, turn] of this.#overlayTurns) {
			const task = raw.tasks[key];
			if (
				!task ||
				task.protected ||
				task.devReview ||
				task.reviewPhase !== undefined ||
				task.reviewParent !== undefined ||
				task.liveFrom !== undefined ||
				task.state !== turn.fromState
			) {
				this.#overlayTurns.delete(key);
				this.#rests.delete(key);
				dirty = true;
			}
		}
		for (const [key, want] of this.#overlayTags) {
			const task = raw.tasks[key];
			if (!task || task.protected || (want && task.state !== "WORK") || task.tags.includes("live") === want) {
				this.#overlayTags.delete(key);
				dirty = true;
			}
		}
		return dirty;
	}

	/** A session can be linked from several headings. Bind a delivered reply to just one turn. */
	#targets(agenda: Agenda, current: Worker[]) {
		const replies = new Set<string>();
		const workers = current.slice();
		let replyChanged = false;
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
				replyChanged = true;
				continue;
			}
			if (task.state === "WORK" && !waiting) {
				if (reply.phase !== "reopened") {
					reply.phase = "reopened";
					replyChanged = true;
				}
			} else if (task.state !== "DONE" || reply.phase === "reopened") {
				this.#replies.delete(address);
				replyChanged = true;
				continue;
			}
			if (waiting && w.status !== "working") continue;
			if (waiting) {
				reply.phase = "working";
				replyChanged = true;
			}
			if (reply.phase === "working") replies.add(reply.key);
			workers[i] = { ...w, taskKey: reply.key };
		}
		return { workers, replies, replyChanged };
	}

	/** WORK in the board overlay for the tasks agents are at, and back once their turns are over. */
	async #turn(raw: Pick<Agenda, "tasks">, effective: Pick<Agenda, "tasks">, agents: Pick<Agents, "workers" | "hosts">, replies: Set<string>): Promise<boolean> {
		const now = this.#o.now();
		let dirty = false;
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
		const due = (since: number, ms: number) => {
			const left = since + ms - now;
			if (left > 0) next = Math.min(next, left);
			return left <= 0;
		};
		for (const key of [...this.#turns.keys()]) if (!busy.has(key)) this.#turns.delete(key);
		for (const key of working) {
			const task = effective.tasks[key];
			const disk = raw.tasks[key];
			if (!task || !disk) continue;
			const state = task.state ?? "";
			let turn = this.#turns.get(key);
			if (turn === undefined || turn.state !== state) {
				turn = { state, since: now, seen: turn === undefined && began(key) };
				this.#turns.set(key, turn);
			}
			if (this.#overlayTurns.has(key) || disk.liveFrom !== undefined) continue;
			if ((!FROM.has(state) && !replies.has(key)) || task.protected || task.devReview || task.reviewPhase !== undefined || task.reviewParent !== undefined) continue;
			if (due(turn.since, turn.seen || replies.has(key) ? this.#o.turnMs : this.#o.lateMs)) {
				const reopen = disk.state === "DONE";
				const stamp = reopen ? disk.closed : disk.asked;
				const liveFrom = [disk.state ?? "", stamp].filter(Boolean).join(" ");
				this.#overlayTurns.set(key, { fromState: disk.state ?? "", liveFrom, reopen, since: now });
				this.#overlayTags.delete(key);
				this.#o.log.info("live_turn", { key, working: true, overlay: true });
				dirty = true;
			}
		}

		// Rest in-memory overlays whose turn ended (unless their session host is out of reach).
		const restKeys = new Set<string>();
		for (const [key] of this.#overlayTurns) {
			const disk = raw.tasks[key];
			if (!disk || disk.protected) continue;
			const unseen = disk.sessions.some((link) => down.has(/^herdr:([^/]+)\//.exec(link)?.[1] ?? ""));
			if (!busy.has(key) && !unseen) restKeys.add(key);
		}
		// Legacy pre-Layer-1 disk LIVE_FROM recovery: retire once via org-edit live ... rest when its turn ends.
		const legacyOver = Object.values(raw.tasks).filter((t) =>
			t.liveFrom !== undefined && !t.protected && (t.state !== "WORK" || !busy.has(t.key)) &&
			(t.state !== "WORK" || !t.sessions.some((link) => down.has(/^herdr:([^/]+)\//.exec(link)?.[1] ?? ""))));
		for (const t of legacyOver) restKeys.add(t.key);

		for (const key of [...this.#rests.keys()]) if (!restKeys.has(key)) this.#rests.delete(key);
		for (const key of restKeys) {
			let rest = this.#rests.get(key);
			if (rest === undefined) {
				rest = { since: now };
				this.#rests.set(key, rest);
			}
			if (!due(rest.since, this.#o.turnMs)) continue;
			if (this.#overlayTurns.has(key)) {
				this.#overlayTurns.delete(key);
				this.#rests.delete(key);
				this.#o.log.info("live_turn", { key, working: false, overlay: true });
				dirty = true;
			} else {
				const legacy = raw.tasks[key];
				if (!legacy || !this.#o.edits) continue;
				if (rest.asked !== undefined && now - rest.asked < 300_000) continue;
				try {
					rest.asked = now;
					await this.#o.edits.turn(legacy, false);
					this.#o.log.info("live_turn", { key, working: false, legacy: true });
				} catch (error) {
					const message = (error as Error).message;
					if (/busy|held the file/i.test(message)) delete rest.asked;
					this.#o.log.warn("live_turn_failed", { key, working: false, legacy: true, error: message });
				}
			}
		}
		// Looked at again as soon as one is due, rather than a minute on.
		clearTimeout(this.#soon);
		if (Number.isFinite(next)) {
			this.#soon = setTimeout(() => void this.tick(5_000), next + 50);
			this.#soon.unref?.();
		}
		return dirty;
	}

	#apply(raw: Pick<Agenda, "tasks">, changes: { task: Task; on: boolean }[]): boolean {
		const now = this.#o.now();
		let dirty = false;
		const keys = new Set(changes.map((c) => c.task.key));
		for (const key of [...this.#pending.keys()]) if (!keys.has(key)) this.#pending.delete(key);
		for (const { task, on } of changes) {
			const key = task.key;
			const seen = this.#pending.get(key);
			if (seen?.on !== on) {
				this.#pending.set(key, { on, since: now });
				continue;
			}
			if (now - seen.since < this.#o.settleMs) continue;
			const diskHas = raw.tasks[key]?.tags.includes("live") ?? false;
			if (diskHas === on) this.#overlayTags.delete(key);
			else this.#overlayTags.set(key, on);
			this.#pending.delete(key);
			this.#o.log.info("live_tag", { key, on, overlay: true });
			dirty = true;
		}
		return dirty;
	}

	#load(): void {
		if (!this.#o.stateFile || !existsSync(this.#o.stateFile)) return;
		try {
			const data = JSON.parse(readFileSync(this.#o.stateFile, "utf8")) as PersistedOverlay;
			const now = this.#o.now();
			for (const [key, turn] of Object.entries(data.turns ?? {})) {
				if (turn && typeof turn.fromState === "string" && typeof turn.liveFrom === "string" && typeof turn.reopen === "boolean")
					this.#overlayTurns.set(key, { fromState: turn.fromState, liveFrom: turn.liveFrom, reopen: turn.reopen, since: typeof turn.since === "number" ? turn.since : now });
			}
			for (const [key, on] of Object.entries(data.tags ?? {})) {
				if (typeof on === "boolean") this.#overlayTags.set(key, on);
			}
			for (const [address, reply] of Object.entries(data.replies ?? {})) {
				if (reply && typeof reply.key === "string" && typeof reply.expires === "number" && (reply.phase !== "waiting" || reply.expires > now))
					this.#replies.set(address, reply);
			}
		} catch (error) {
			this.#o.log.warn("live_overlay_load_failed", { file: this.#o.stateFile, error: (error as Error).message });
		}
	}

	#persist(): void {
		if (!this.#o.stateFile) return;
		try {
			mkdirSync(dirname(this.#o.stateFile), { recursive: true, mode: 0o700 });
			const payload: PersistedOverlay = {
				turns: Object.fromEntries(this.#overlayTurns),
				tags: Object.fromEntries(this.#overlayTags),
				replies: Object.fromEntries(this.#replies),
			};
			const tmp = `${this.#o.stateFile}.tmp`;
			writeFileSync(tmp, `${JSON.stringify(payload)}\n`, { mode: 0o600 });
			renameSync(tmp, this.#o.stateFile);
		} catch (error) {
			this.#o.log.warn("live_overlay_save_failed", { file: this.#o.stateFile, error: (error as Error).message });
		}
	}
}
