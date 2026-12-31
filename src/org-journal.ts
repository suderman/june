// Monotonic Org write journal on bot (Layer 2): records every automated Org write with pre/post SHA-256 hashes and
// salient artifacts (task IDs, LOGBOOK entries, state transitions) in SQLite. Any pre_sha256 != previous post_sha256
// proves an out-of-band non-bot edit occurred; verify() checks whether any bot-written ID, LOGBOOK entry, or State
// transition vanished after an out-of-band edit (excluding entries moved to archive.org, archive/*.org, or trash.org).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type WriteArtifacts = {
	ids: string[];
	logEntries: string[];
	stateTransitions: string[];
};

export type JournalEntry = {
	seq: number;
	at: number;
	host: string;
	session?: string;
	file: string;
	heading?: string;
	op: string;
	requestId?: string;
	preSha256?: string;
	postSha256: string;
	outOfBand: boolean;
	artifacts: WriteArtifacts;
};

export type OutOfBandNotice = {
	file: string;
	kind: "before-write" | "live-drift";
	seq?: number;
	at: number;
	expectedSha256: string;
	actualSha256: string;
	op?: string;
	host?: string;
};

export type MissingArtifact = {
	seq: number;
	at: number;
	file: string;
	heading?: string;
	op: string;
	kind: "id" | "logbook" | "state";
	value: string;
};

export type VerifyReport = {
	ok: boolean;
	checkedFiles: number;
	outOfBand: OutOfBandNotice[];
	missing: MissingArtifact[];
};

export const sha256Text = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

function extractIds(text: string): Set<string> {
	const out = new Set<string>();
	for (const m of text.matchAll(/^[ \t]*:ID:[ \t]+(\S+)[ \t]*$/gm)) out.add(m[1]!);
	return out;
}

function extractLogLines(text: string): { entries: Set<string>; states: Set<string> } {
	const entries = new Set<string>();
	const states = new Set<string>();
	let inLogbook = false;
	for (const raw of text.split("\n")) {
		const trimmed = raw.trim();
		if (/^:LOGBOOK:$/i.test(trimmed)) {
			inLogbook = true;
			continue;
		}
		if (inLogbook && /^:END:$/i.test(trimmed)) {
			inLogbook = false;
			continue;
		}
		if (!inLogbook || trimmed === "") continue;
		if (trimmed.startsWith("- State \"")) states.add(trimmed);
		else if (trimmed.startsWith("- ")) entries.add(trimmed);
	}
	return { entries, states };
}

/** Salient durable artifacts newly added by a bot write (diff of before -> after). */
export function extractArtifacts(beforeText: string | undefined, afterText: string, heading?: string): WriteArtifacts {
	const beforeIds = beforeText !== undefined ? extractIds(beforeText) : new Set<string>();
	const afterIds = extractIds(afterText);
	const ids = [...afterIds].filter((id) => !beforeIds.has(id));
	const headingId = heading?.startsWith("id:") ? heading.slice(3).trim() : undefined;
	if (headingId && afterIds.has(headingId) && !ids.includes(headingId)) ids.push(headingId);

	const beforeLogs = beforeText !== undefined ? extractLogLines(beforeText) : { entries: new Set<string>(), states: new Set<string>() };
	const afterLogs = extractLogLines(afterText);
	const logEntries = [...afterLogs.entries].filter((line) => !beforeLogs.entries.has(line));
	const stateTransitions = [...afterLogs.states].filter((line) => !beforeLogs.states.has(line));
	return { ids, logEntries, stateTransitions };
}

function readShelvedText(orgRoot: string, relFile: string): string {
	const dir = dirname(join(orgRoot, relFile));
	const parts: string[] = [];
	for (const name of ["archive.org", "trash.org"]) {
		const p = join(dir, name);
		if (existsSync(p)) {
			try {
				parts.push(readFileSync(p, "utf8"));
			} catch {}
		}
	}
	const archiveDir = join(dir, "archive");
	if (existsSync(archiveDir)) {
		try {
			for (const name of readdirSync(archiveDir)) {
				if (!name.endsWith(".org")) continue;
				try {
					parts.push(readFileSync(join(archiveDir, name), "utf8"));
				} catch {}
			}
		} catch {}
	}
	return parts.join("\n");
}

export class OrgJournal {
	readonly #file: string;

	constructor(file: string) {
		this.#file = file;
	}

	/** Record one bot write and return whether preSha256 diverged from bot's previous postSha256. */
	record(input: {
		at?: number;
		host: string;
		session?: string;
		file: string;
		heading?: string;
		op: string;
		requestId?: string;
		preSha256?: string;
		postSha256: string;
		artifacts: WriteArtifacts;
	}): { seq: number; outOfBand: boolean; expectedSha256?: string } {
		return this.#with((db) => {
			const prev = db.prepare("SELECT post_sha256 FROM org_writes WHERE file = ? ORDER BY seq DESC LIMIT 1").get(input.file) as
				| { post_sha256: string }
				| undefined;
			const outOfBand = prev !== undefined && input.preSha256 !== undefined && input.preSha256 !== prev.post_sha256;
			const res = db
				.prepare(
					"INSERT INTO org_writes (at, host, session, file, heading, op, request_id, pre_sha256, post_sha256, out_of_band, artifacts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
				)
				.run(
					input.at ?? Date.now(),
					input.host,
					input.session ?? null,
					input.file,
					input.heading ?? null,
					input.op,
					input.requestId ?? null,
					input.preSha256 ?? null,
					input.postSha256,
					outOfBand ? 1 : 0,
					JSON.stringify(input.artifacts),
				);
			return {
				seq: Number(res.lastInsertRowid),
				outOfBand,
				...(outOfBand && prev ? { expectedSha256: prev.post_sha256 } : {}),
			};
		});
	}

	/** Return recent journal entries, newest first. */
	list(options: { file?: string; limit?: number } = {}): JournalEntry[] {
		const limit = Math.max(1, Math.min(1000, options.limit ?? 50));
		return this.#with((db) => {
			const rows = options.file
				? (db.prepare("SELECT * FROM org_writes WHERE file = ? ORDER BY seq DESC LIMIT ?").all(options.file, limit) as Record<string, unknown>[])
				: (db.prepare("SELECT * FROM org_writes ORDER BY seq DESC LIMIT ?").all(limit) as Record<string, unknown>[]);
			return rows.map(parseRow);
		});
	}

	/** Check whether any bot-written ID, LOGBOOK entry, or State transition disappeared after an out-of-band edit. */
	verify(orgRoot: string, options: { file?: string; limit?: number } = {}): VerifyReport {
		const limit = Math.max(1, Math.min(2000, options.limit ?? 500));
		return this.#with((db) => {
			const files = options.file
				? [options.file]
				: (db.prepare("SELECT DISTINCT file FROM org_writes ORDER BY file").all() as { file: string }[]).map((r) => r.file);
			const outOfBand: OutOfBandNotice[] = [];
			const missing: MissingArtifact[] = [];
			for (const file of files) {
				const rows = (
					db.prepare("SELECT * FROM org_writes WHERE file = ? ORDER BY seq DESC LIMIT ?").all(file, limit) as Record<string, unknown>[]
				).map(parseRow);
				if (rows.length === 0) continue;
				const latest = rows[0]!;
				const full = join(orgRoot, file);
				const currentText = existsSync(full) ? readFileSync(full, "utf8") : "";
				const currentSha = sha256Text(currentText);
				if (currentSha !== latest.postSha256) {
					outOfBand.push({
						file,
						kind: "live-drift",
						at: Date.now(),
						expectedSha256: latest.postSha256,
						actualSha256: currentSha,
					});
				}
				for (let i = 0; i < rows.length; i++) {
					const row = rows[i]!;
					if (row.outOfBand && row.preSha256) {
						const prev = rows[i + 1];
						outOfBand.push({
							file,
							kind: "before-write",
							seq: row.seq,
							at: row.at,
							expectedSha256: prev?.postSha256 ?? "",
							actualSha256: row.preSha256,
							op: row.op,
							host: row.host,
						});
					}
				}
				const shelvedText = readShelvedText(orgRoot, file);
				const liveIds = extractIds(currentText);
				const shelvedIds = extractIds(shelvedText);
				const liveLogs = extractLogLines(currentText);
				const shelvedLogs = extractLogLines(shelvedText);
				const seenMissing = new Set<string>();
				for (const row of rows) {
					const headingId = row.heading?.startsWith("id:") ? row.heading.slice(3).trim() : undefined;
					const headingShelved = headingId !== undefined && !liveIds.has(headingId) && shelvedIds.has(headingId);
					for (const id of row.artifacts.ids) {
						if (!liveIds.has(id) && !shelvedIds.has(id)) {
							const key = `id:${id}`;
							if (!seenMissing.has(key)) {
								seenMissing.add(key);
								missing.push({ seq: row.seq, at: row.at, file, ...(row.heading ? { heading: row.heading } : {}), op: row.op, kind: "id", value: id });
							}
						}
					}
					if (headingShelved) continue;
					for (const entry of row.artifacts.logEntries) {
						if (!liveLogs.entries.has(entry) && !shelvedLogs.entries.has(entry)) {
							const key = `log:${entry}`;
							if (!seenMissing.has(key)) {
								seenMissing.add(key);
								missing.push({ seq: row.seq, at: row.at, file, ...(row.heading ? { heading: row.heading } : {}), op: row.op, kind: "logbook", value: entry });
							}
						}
					}
					for (const state of row.artifacts.stateTransitions) {
						if (!liveLogs.states.has(state) && !shelvedLogs.states.has(state)) {
							const key = `state:${state}`;
							if (!seenMissing.has(key)) {
								seenMissing.add(key);
								missing.push({ seq: row.seq, at: row.at, file, ...(row.heading ? { heading: row.heading } : {}), op: row.op, kind: "state", value: state });
							}
						}
					}
				}
			}
			return { ok: missing.length === 0, checkedFiles: files.length, outOfBand, missing };
		});
	}

	#with<T>(use: (db: DatabaseSync) => T): T {
		mkdirSync(dirname(this.#file), { recursive: true, mode: 0o700 });
		const db = new DatabaseSync(this.#file);
		try {
			db.exec("PRAGMA busy_timeout = 5000;");
			db.exec(`CREATE TABLE IF NOT EXISTS org_writes (
				seq INTEGER PRIMARY KEY AUTOINCREMENT,
				at INTEGER NOT NULL,
				host TEXT NOT NULL,
				session TEXT,
				file TEXT NOT NULL,
				heading TEXT,
				op TEXT NOT NULL,
				request_id TEXT,
				pre_sha256 TEXT,
				post_sha256 TEXT NOT NULL,
				out_of_band INTEGER NOT NULL DEFAULT 0,
				artifacts TEXT NOT NULL
			)`);
			db.exec("CREATE INDEX IF NOT EXISTS org_writes_file_seq ON org_writes (file, seq DESC)");
			return use(db);
		} finally {
			db.close();
		}
	}
}

function parseRow(row: Record<string, unknown>): JournalEntry {
	let artifacts: WriteArtifacts = { ids: [], logEntries: [], stateTransitions: [] };
	try {
		const parsed = JSON.parse(String(row.artifacts ?? "{}")) as Partial<WriteArtifacts>;
		artifacts = {
			ids: Array.isArray(parsed.ids) ? parsed.ids.map(String) : [],
			logEntries: Array.isArray(parsed.logEntries) ? parsed.logEntries.map(String) : [],
			stateTransitions: Array.isArray(parsed.stateTransitions) ? parsed.stateTransitions.map(String) : [],
		};
	} catch {}
	return {
		seq: Number(row.seq),
		at: Number(row.at),
		host: String(row.host),
		...(typeof row.session === "string" ? { session: row.session } : {}),
		file: String(row.file),
		...(typeof row.heading === "string" ? { heading: row.heading } : {}),
		op: String(row.op),
		...(typeof row.request_id === "string" ? { requestId: row.request_id } : {}),
		...(typeof row.pre_sha256 === "string" ? { preSha256: row.pre_sha256 } : {}),
		postSha256: String(row.post_sha256),
		outOfBand: Number(row.out_of_band) === 1,
		artifacts,
	};
}
