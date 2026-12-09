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

/**
 * Put DB in WAL mode, so the daemon can read while a writer writes. Switching needs the file to itself, and SQLite
 * answers "database is locked" at once instead of waiting out busy_timeout when another connection has it, as when
 * several writers open a new file together. That writer is switching it or writing, and the next writer switches it,
 * so go on: the transaction that follows waits on busy_timeout in either mode. Checking first keeps a write from
 * taking the file to itself every time while the daemon reads.
 */
export function useWal(db: DatabaseSync): void {
	if ((db.prepare("PRAGMA journal_mode").get() as { journal_mode?: string } | undefined)?.journal_mode?.toLowerCase() === "wal") return;
	try {
		db.exec("PRAGMA journal_mode = WAL;");
	} catch (error) {
		if (!/database is locked/i.test((error as Error).message)) throw error;
	}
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
		useWal(db);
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

/** Where the daemon keeps its copy of another host's run log, as that host's runner carries it (src/runners.ts). */
export const mirrorFile = (state: string, host: string): string => join(state, "runlogs", `${host}.sqlite`);

/** The mirrored log's ID and its highest sequence number; seq 0 and no log while nothing has come. */
export function mirrorPosition(file: string): { log?: string; seq: number } {
	const page = readRunLog(file, Number.MAX_SAFE_INTEGER, 1);
	return page === undefined ? { seq: 0 } : { log: page.log, seq: page.last };
}

/**
 * Keep EVENTS of log LOG under their own sequence numbers in the mirror FILE, so the host, log and sequence that name
 * an event on its own host name it here too. An event already there is left as it was, so a page sent again after a
 * reconnect changes nothing. Another log ID means the host started a new log: the mirror starts again with it. Every
 * event must be HOST's own. Returns the highest sequence number now kept.
 */
export function mirrorRunEvents(file: string, host: string, log: string, events: readonly RunEvent[]): number {
	if (!/^[0-9a-f-]{36}$/.test(log)) throw new Error(`not a run log ID: ${log}`);
	for (const event of events) {
		if (event.host !== host) throw new Error(`a run event from ${host} names ${event.host}`);
		if (!RUN_EVENTS.includes(event.kind)) throw new Error(`not a run event: ${event.kind}`);
		if (!TASK_ID.test(event.task)) throw new Error(`not a task ID: ${event.task}`);
		if (!Number.isSafeInteger(event.seq) || event.seq < 1 || !Number.isFinite(event.at)) throw new Error("a run event needs its sequence number and time");
	}
	mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
	const umask = process.umask(0o077);
	let db: DatabaseSync;
	try {
		db = open(file);
	} finally {
		process.umask(umask);
	}
	try {
		useWal(db);
		db.exec("BEGIN IMMEDIATE");
		try {
			db.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
				CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, host TEXT NOT NULL,
					kind TEXT NOT NULL, task TEXT NOT NULL, run TEXT, data TEXT NOT NULL DEFAULT '{}');`);
			const kept = logId(db);
			if (kept !== log) {
				db.exec("DELETE FROM events");
				db.prepare("INSERT INTO meta (key, value) VALUES ('log', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(log);
			}
			const insert = db.prepare("INSERT OR IGNORE INTO events (seq, at, host, kind, task, run, data) VALUES (?, ?, ?, ?, ?, ?, ?)");
			for (const event of events) {
				const data: Record<string, unknown> = {};
				for (const key of DATA_KEYS) if (event[key] !== undefined && event[key] !== "") data[key] = event[key];
				insert.run(event.seq, event.at, event.host, event.kind, event.task, event.run || null, JSON.stringify(data));
			}
			const newest = events.reduce((max, e) => Math.max(max, e.at), 0);
			if (newest > 0) db.prepare("DELETE FROM events WHERE at < ?").run(newest - KEEP_MS);
			const last = Number((db.prepare("SELECT max(seq) AS seq FROM events").get() as { seq: number | null }).seq ?? 0);
			db.exec("COMMIT");
			return last;
		} catch (error) {
			db.exec("ROLLBACK");
			throw error;
		}
	} finally {
		db.close();
	}
}
