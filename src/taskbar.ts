// Synced upper-taskbar items across all clients (desktop, phone, TUI): open tasks, media previews, and Recall
// evidence in order. Window geometry, split height, and raised/minimized state stay local to each device so opening
// an item on one client adds it minimized on the others without stealing focus. Beside them, the files looked at lately on
// any device, which the open page lists: each is kept a week from the last look.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";

export type TaskbarMediaRef = {
	kind: string;
	host?: string;
	path: string;
	name: string;
};

export type TaskbarEntry =
	| { kind: "task"; key: string; source: "floor" | "desk" | "terminal" }
	| { kind: "media"; key: string; mediaKind: string; host?: string; path: string; name: string; set?: TaskbarMediaRef[]; at?: number }
	| { kind: "evidence"; key: string; line: number; path: string; name: string };

/** A file looked at: when (AT, in ms), and FROM, the task or page it was opened from, in words. */
export type SeenFile = TaskbarMediaRef & { key: string; at: number; from?: string };

export type TaskbarState = { revision: number; items: TaskbarEntry[]; files?: SeenFile[] };

export type TaskbarEdit =
	| { action: "add"; item: TaskbarEntry }
	| { action: "look"; item: TaskbarEntry; from?: string }
	| { action: "forget"; key: string }
	| { action: "dismiss"; key: string }
	| { action: "reorder"; keys: string[] }
	| { action: "move"; oldKey: string; newKey: string };

const MAX_ITEMS = 100;
const MAX_SET = 32;
const MAX_FILES = 60;
const FILE_DAYS = 7;
const SOURCES = new Set(["floor", "desk", "terminal"]);
const MEDIA_KINDS = new Set(["picture", "pdf", "video", "audio", "text", "html", "file"]);
const HOST_RE = /^[\w.-]{1,64}$/;

function str(v: unknown, max = 2000): string {
	return typeof v === "string" ? v.slice(0, max) : "";
}

function sanitizeRef(raw: unknown): TaskbarMediaRef | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const r = raw as Record<string, unknown>;
	const kind = str(r.kind, 32);
	const path = str(r.path, 4096);
	const name = str(r.name, 500);
	const host = str(r.host, 64);
	if (!MEDIA_KINDS.has(kind) || !path) return undefined;
	return { kind, ...(host && HOST_RE.test(host) ? { host } : {}), path, name: name || path.slice(path.lastIndexOf("/") + 1) };
}

export function sanitizeTaskbarEntry(raw: unknown): TaskbarEntry | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const r = raw as Record<string, unknown>;
	const kind = r.kind;
	if (kind === "task") {
		const key = str(r.key, 500).trim();
		const source = str(r.source, 32);
		if (!key || !SOURCES.has(source)) return undefined;
		return { kind: "task", key, source: source as "floor" | "desk" | "terminal" };
	}
	if (kind === "media") {
		const mediaKind = str(r.mediaKind, 32);
		const path = str(r.path, 4096);
		const name = str(r.name, 500);
		const host = str(r.host, 64);
		if (!MEDIA_KINDS.has(mediaKind) || !path) return undefined;
		const cleanHost = host && HOST_RE.test(host) ? host : "";
		const key = str(r.key, 4200).trim() || `media:${cleanHost || "att"}:${path}`;
		const set = Array.isArray(r.set) ? r.set.slice(0, MAX_SET).map(sanitizeRef).filter((x): x is TaskbarMediaRef => x !== undefined) : undefined;
		const at = typeof r.at === "number" && Number.isInteger(r.at) && r.at >= 0 ? r.at : undefined;
		return {
			kind: "media",
			key,
			mediaKind,
			...(cleanHost ? { host: cleanHost } : {}),
			path,
			name: name || path.slice(path.lastIndexOf("/") + 1),
			...(set && set.length > 0 ? { set, at: at !== undefined ? Math.min(at, set.length - 1) : 0 } : {}),
		};
	}
	if (kind === "evidence") {
		const line = typeof r.line === "number" && Number.isInteger(r.line) && r.line > 0 ? r.line : 0;
		const path = str(r.path, 4096);
		const name = str(r.name, 500) || "Recall";
		if (line <= 0 || !path) return undefined;
		const key = str(r.key, 4200).trim() || `evidence:${line}:${path}`;
		return { kind: "evidence", key, line, path, name };
	}
	return undefined;
}

function sanitizeFile(raw: unknown, at: number, from?: unknown): SeenFile | undefined {
	const entry = sanitizeTaskbarEntry({ ...(raw as object), kind: "media" });
	if (entry?.kind !== "media") return undefined;
	const words = str(from, 200).trim();
	return { key: entry.key, kind: entry.mediaKind, ...(entry.host ? { host: entry.host } : {}), path: entry.path, name: entry.name, at, ...(words ? { from: words } : {}) };
}

/** The conversation entry a file sent in it belongs to (`42/0` or `42/file/0`), or undefined for a file on a host. */
function entryOf(file: SeenFile): number | undefined {
	return file.host ? undefined : Number(/^\d+/.exec(file.path)?.[0] ?? Number.NaN);
}

export class TaskbarStore {
	readonly #file?: string;
	readonly #now: () => number;
	#revision = 0;
	#items: TaskbarEntry[] = [];
	#files: SeenFile[] = [];
	readonly #listeners = new Set<() => void>();

	constructor(file?: string, now: () => number = Date.now) {
		this.#file = file;
		this.#now = now;
		if (file) this.#load(file);
	}

	#load(file: string): void {
		let parsed: unknown;
		try {
			parsed = JSON.parse(readFileSync(file, "utf8"));
		} catch {
			return;
		}
		if (!parsed || typeof parsed !== "object") return;
		const data = parsed as Record<string, unknown>;
		const rev = typeof data.revision === "number" && Number.isInteger(data.revision) && data.revision >= 0 ? data.revision : 0;
		const rows = Array.isArray(data.items) ? data.items : [];
		const seen = new Set<string>();
		const items: TaskbarEntry[] = [];
		for (const row of rows) {
			const entry = sanitizeTaskbarEntry(row);
			if (!entry || seen.has(entry.key) || items.length >= MAX_ITEMS) continue;
			seen.add(entry.key);
			items.push(entry);
		}
		this.#revision = rev;
		this.#items = items;
		const files: SeenFile[] = [];
		// A list from before this was kept: the files open in it are the ones last looked at.
		for (const row of Array.isArray(data.files) ? data.files : items.filter((x) => x.kind === "media").reverse()) {
			const r = row as Record<string, unknown> | null;
			const seen = sanitizeFile({ ...r, mediaKind: r?.mediaKind ?? r?.kind }, typeof r?.at === "number" && Array.isArray(data.files) ? r.at : this.#now(), r?.from);
			if (seen && !files.some((x) => x.key === seen.key)) files.push(seen);
		}
		this.#files = files.slice(0, MAX_FILES);
	}

	#fresh(files: SeenFile[]): SeenFile[] {
		const from = this.#now() - FILE_DAYS * 86_400_000;
		return files.filter((x) => x.at > from).slice(0, MAX_FILES);
	}

	#save(state: TaskbarState): void {
		if (!this.#file) return;
		mkdirSync(dirname(this.#file), { recursive: true });
		const tmp = `${this.#file}.${process.pid}.tmp`;
		try {
			writeFileSync(tmp, `${JSON.stringify(state)}\n`, { mode: 0o600 });
			renameSync(tmp, this.#file);
		} catch (error) {
			rmSync(tmp, { force: true });
			throw error;
		}
	}

	/** HIDDEN says which of the conversation's entries are: a file sent in one of those is left out. */
	state(hidden?: (entry: number) => boolean): TaskbarState {
		const files = this.#fresh(this.#files).filter((x) => {
			const entry = entryOf(x);
			return entry === undefined || !hidden?.(entry);
		});
		return { revision: this.#revision, items: this.#items.slice(), ...(files.length > 0 ? { files } : {}) };
	}

	onChange(listener: () => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	apply(edit: TaskbarEdit): TaskbarState {
		let items = this.#items.slice();
		let files = this.#files;
		const look = (item: unknown, from?: unknown) => {
			const seen = sanitizeFile(item, this.#now(), from);
			if (!seen) return false;
			const was = files.find((x) => x.key === seen.key);
			files = this.#fresh([{ ...seen, ...(!seen.from && was?.from ? { from: was.from } : {}) }, ...files.filter((x) => x.key !== seen.key)]);
			return true;
		};
		if (edit.action === "add") {
			const entry = sanitizeTaskbarEntry(edit.item);
			if (!entry) throw new Error("Invalid taskbar item");
			const index = items.findIndex((x) => x.key === entry.key);
			if (index >= 0) items[index] = entry;
			else if (items.length < MAX_ITEMS) items.push(entry);
			if (entry.kind === "media" && index < 0) look(entry);
		} else if (edit.action === "look") {
			if ((edit.item as { kind?: unknown } | undefined)?.kind !== "media" || !look(edit.item, edit.from)) throw new Error("Invalid file");
		} else if (edit.action === "forget") {
			files = files.filter((x) => x.key !== edit.key);
		} else if (edit.action === "dismiss") {
			const key = str(edit.key, 4200);
			if (key) items = items.filter((x) => x.key !== key);
		} else if (edit.action === "reorder") {
			if (!Array.isArray(edit.keys)) throw new Error("reorder needs keys");
			const byKey = new Map(items.map((x) => [x.key, x]));
			const next: TaskbarEntry[] = [];
			const seen = new Set<string>();
			for (const raw of edit.keys) {
				const k = str(raw, 4200);
				const found = byKey.get(k);
				if (found && !seen.has(k)) {
					seen.add(k);
					next.push(found);
				}
			}
			// Keep any items concurrently added by another device at the end.
			for (const item of items) if (!seen.has(item.key)) next.push(item);
			items = next;
		} else if (edit.action === "move") {
			const oldKey = str(edit.oldKey, 500).trim();
			const newKey = str(edit.newKey, 500).trim();
			if (oldKey && newKey && oldKey !== newKey) {
				const index = items.findIndex((x) => x.key === oldKey);
				const task = items[index];
				if (task?.kind === "task") {
					items[index] = { ...task, key: newKey };
					items = items.filter((x, i) => i === index || x.key !== newKey);
				}
			}
		} else {
			throw new Error(`Unknown taskbar action ${String((edit as { action?: unknown }).action)}`);
		}
		if (!isDeepStrictEqual(items, this.#items) || files !== this.#files) {
			// Commit only after the write succeeds, so a retry sees the old revision.
			this.#save({ revision: this.#revision + 1, items, files });
			this.#items = items;
			this.#files = files;
			this.#revision++;
			for (const fn of this.#listeners) fn();
		}
		return this.state();
	}
}
