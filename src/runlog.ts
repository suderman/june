// A host's run log (Migration Step 5): an append-only record of the run-state changes this host's dispatcher already
// observes. `june agents record` appends `launched` and `finished` beside the run history it writes, and the dispatcher
// appends `status` when a worker becomes blocked or stops being blocked, and `task-changed` when it moves a task
// without a run of its own (an agent review's verdict, a launch that failed, a stop). Each event has a sequence number
// that is never reused in this log, and the log has an ID of its own, so `host`, `log` and `seq` name one event for
// good: June's subscriptions build their request IDs from them (src/subscriptions.ts).
//
// The file is $JUNE_STATE_DIR/runlog.sqlite on the host that ran the dispatcher. Writers are short CLI processes; the
// daemon on the same host only reads it. Events older than 30 days are dropped as new ones arrive.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const RUN_EVENTS = ["launched", "finished", "status", "task-changed"] as const;
export type RunEventKind = (typeof RUN_EVENTS)[number];

export type RunEventDraft = {
	kind: RunEventKind;
	host: string;
	/** The task's Org ID. */
	task: string;
	/** The dispatcher's run ID, when the event belongs to a run. */
	run?: string;
	/** When the run started, in epoch milliseconds, from the dispatcher's receipt. */
	started?: number;
	/** finished: the outcome agent_runs records (eval, done, ask, hold, retry, handoff, parked, stopped). */
	outcome?: string;
	/** status: the worker's hc state (blocked, working, idle, ...). */
	status?: string;
	/** task-changed: the Org state the dispatcher left, when it says. */
	state?: string;
	title?: string;
	note?: string;
	/** Epoch milliseconds; now when absent. */
	at?: number;
};

export type RunEvent = Omit<RunEventDraft, "at"> & { seq: number; at: number };

export type RunLogPage = { log: string; events: RunEvent[]; last: number };

export const runLogFile = (state: string): string => join(state, "runlog.sqlite");

const KEEP_MS = 30 * 24 * 3600_000;
const TASK_ID = /^[0-9A-Za-z-]{8,64}$/;
const DATA_KEYS = ["started", "outcome", "status", "state", "title", "note"] as const;

function open(file: string): DatabaseSync {
	const db = new DatabaseSync(file);
	db.exec("PRAGMA busy_timeout = 5000;");
	return db;
}

/** The log's ID, made when the log is; undefined while the file has no tables yet, as while its first writer runs. */
function logId(db: DatabaseSync): string | undefined {
	if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name IN ('meta', 'events')").all().length < 2) return undefined;
	return (db.prepare("SELECT value FROM meta WHERE key = 'log'").get() as { value?: string } | undefined)?.value;
}

/** Append one event and return its log ID and sequence number. */
export function appendRunEvent(file: string, draft: RunEventDraft): { log: string; seq: number } {
	if (!RUN_EVENTS.includes(draft.kind)) throw new Error(`not a run event: ${draft.kind}`);
	if (!TASK_ID.test(draft.task)) throw new Error(`not a task ID: ${draft.task}`);
	if (!draft.host) throw new Error("a run event needs its host");
	mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
	const umask = process.umask(0o077);
	let db: DatabaseSync;
	try {
		db = open(file);
	} finally {
		process.umask(umask);
	}
	try {
		if ((db.prepare("PRAGMA journal_mode").get() as { journal_mode?: string }).journal_mode?.toLowerCase() !== "wal") db.exec("PRAGMA journal_mode = WAL;");
		db.exec("BEGIN IMMEDIATE");
		try {
			db.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
				CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, host TEXT NOT NULL,
					kind TEXT NOT NULL, task TEXT NOT NULL, run TEXT, data TEXT NOT NULL DEFAULT '{}');`);
			let log = logId(db);
			if (log === undefined) {
				log = randomUUID();
				db.prepare("INSERT INTO meta (key, value) VALUES ('log', ?)").run(log);
			}
			const at = draft.at ?? Date.now();
			const data: Record<string, unknown> = {};
			for (const key of DATA_KEYS) if (draft[key] !== undefined && draft[key] !== "") data[key] = draft[key];
			const row = db.prepare("INSERT INTO events (at, host, kind, task, run, data) VALUES (?, ?, ?, ?, ?, ?) RETURNING seq")
				.get(at, draft.host, draft.kind, draft.task, draft.run || null, JSON.stringify(data)) as { seq: number };
			// AUTOINCREMENT keeps dropped sequence numbers from being used again.
			db.prepare("DELETE FROM events WHERE at < ?").run(at - KEEP_MS);
			db.exec("COMMIT");
			return { log, seq: Number(row.seq) };
		} catch (error) {
			db.exec("ROLLBACK");
			throw error;
		}
	} finally {
		db.close();
	}
}

/** Events after AFTER in sequence order, at most LIMIT; undefined while the host has no log. */
export function readRunLog(file: string, after: number, limit = 200): RunLogPage | undefined {
	if (!existsSync(file)) return undefined;
	const db = open(file);
	try {
		const log = logId(db);
		if (log === undefined) return undefined;
		const rows = db.prepare("SELECT seq, at, host, kind, task, run, data FROM events WHERE seq > ? ORDER BY seq LIMIT ?").all(after, limit) as {
			seq: number; at: number; host: string; kind: string; task: string; run: string | null; data: string;
		}[];
		const last = Number((db.prepare("SELECT max(seq) AS seq FROM events").get() as { seq: number | null }).seq ?? 0);
		const events = rows.flatMap((row): RunEvent[] => {
			if (!(RUN_EVENTS as readonly string[]).includes(row.kind)) return [];
			let data: Record<string, unknown> = {};
			try {
				data = JSON.parse(row.data) as Record<string, unknown>;
			} catch {
				/* A row is never written unreadable; read what there is. */
			}
			const event: RunEvent = { seq: Number(row.seq), at: Number(row.at), host: row.host, kind: row.kind as RunEventKind, task: row.task };
			if (row.run) event.run = row.run;
			for (const key of DATA_KEYS) {
				const value = data[key];
				if (key === "started" ? typeof value === "number" : typeof value === "string") (event as Record<string, unknown>)[key] = value;
			}
			return [event];
		});
		return { log, events, last: Math.max(last, events.at(-1)?.seq ?? 0) };
	} finally {
		db.close();
	}
}
