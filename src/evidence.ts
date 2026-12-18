// Recall evidence as its source showed it (Jon, 2026-12-18: "better to have a preview page for recall evidence that
// resembles the origin of the evidence"). June cites a message by a line of a Recall export,
// file:~/.local/share/recall/<root>/data/normalized/YYYY/YYYY-MM-DD.jsonl::LINE; the clients preview that line here,
// read on the daemon's host, among the messages before and after it in the same conversation, with each sender's name
// from Recall's identity labels, rather than open the JSON. See "Recall evidence" in docs/interfaces.org.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type EvidenceMessage = {
	readonly at: string;
	readonly who: string;
	readonly me: boolean;
	readonly text: string;
	readonly photo: boolean;
	readonly cited: boolean;
};
export type EvidenceEmail = { readonly from: string; readonly to: string; readonly cc: string; readonly subject: string; readonly date: string };
export type EvidenceEvent = { readonly title: string; readonly start: string; readonly end: string; readonly allDay: boolean; readonly location: string; readonly calendar: string };
export type Evidence = {
	readonly source: string;
	readonly kind: string;
	readonly conversation: string;
	readonly group: boolean;
	readonly messages: readonly EvidenceMessage[];
	readonly email?: EvidenceEmail;
	readonly event?: EvidenceEvent;
};

/** The messages shown before and after the cited one, at most, in its conversation. */
export const AROUND = 8;
const NORMALIZED = /\/data\/normalized\/(\d{4})\/(\d{4}-\d{2}-\d{2})\.jsonl$/;

/** PATH, from a file: link (~/ or absolute), as a real file in a Recall export under HOME, or undefined. */
export function evidenceFile(path: string, home: string = homedir()): string | undefined {
	const raw = String(path ?? "").replace(/^file:/, "").replace(/::.*$/, "");
	const full = raw.startsWith("~/") ? join(home, raw.slice(2)) : raw;
	if (!full.startsWith("/") || !NORMALIZED.test(full)) return undefined;
	try {
		const real = realpathSync(full);
		const recall = realpathSync(join(home, ".local/share/recall"));
		return real.startsWith(recall + "/") && NORMALIZED.test(real) ? real : undefined;
	} catch {
		return undefined;
	}
}

type Record_ = Record<string, unknown>;

function records(file: string): (Record_ | null)[] {
	let text: string;
	try {
		text = readFileSync(file, "utf8");
	} catch {
		return [];
	}
	return text.split("\n").map((line) => {
		if (line.trim() === "") return null;
		try {
			const r = JSON.parse(line);
			return r && typeof r === "object" ? (r as Record_) : null;
		} catch {
			return null;
		}
	});
}

/** The day file beside FILE BY days away, or undefined. */
function dayFile(file: string, by: number): string | undefined {
	const m = NORMALIZED.exec(file);
	if (!m) return undefined;
	const day = new Date(`${m[2]}T00:00:00Z`);
	day.setUTCDate(day.getUTCDate() + by);
	const date = day.toISOString().slice(0, 10);
	const other = join(dirname(dirname(file)), date.slice(0, 4), `${date}.jsonl`);
	return existsSync(other) ? other : undefined;
}

const GENERIC = /(user id|phone|email|id)$/i;

/** A person's name from Recall's labels for an identity: a name before a handle, a handle before an address or number. */
export function displayName(labels: readonly string[], fallback: string): string {
	const usable = labels.filter((l) => typeof l === "string" && l.trim() !== "" && !GENERIC.test(l.trim()) && !/^\+?[\d\s().-]{5,}$/.test(l));
	const rank = (l: string) => (/^@/.test(l) ? 2 : /@/.test(l) ? 3 : /^[A-Z0-9]{8,}$/.test(l) ? 4 : /\s/.test(l) ? 0 : 1);
	const best = [...usable].sort((a, b) => rank(a) - rank(b))[0];
	if (best !== undefined && rank(best) < 4) return best;
	const number = labels.find((l) => /^\+?[\d\s().-]{7,}$/.test(l));
	return number ?? fallback;
}

/** Recall's labels by identity, for the export at ROOT: its rebuild snapshot, then its database. */
function labelsOf(root: string, wanted: ReadonlySet<string>): Map<string, string[]> {
	const out = new Map<string, string[]>();
	const add = (id: string, values: unknown[]) => {
		if (!wanted.has(id)) return;
		const list = out.get(id) ?? [];
		for (const v of values) if (typeof v === "string" && v !== "" && !list.includes(v)) list.push(v);
		out.set(id, list);
	};
	for (const r of records(join(root, "data/state/rebuild/identity-labels.jsonl"))) {
		if (r && typeof r.identity_id === "string" && Array.isArray(r.labels)) add(r.identity_id, r.labels);
	}
	const database = join(root, "data/state/recall.sqlite3");
	if (existsSync(database)) {
		try {
			const db = new DatabaseSync(database, { readOnly: true });
			try {
				const rows = db.prepare("SELECT identity_id, value, label FROM identities").all() as { identity_id: string; value: unknown; label: unknown }[];
				for (const row of rows) add(row.identity_id, [row.label, row.value]);
			} finally {
				db.close();
			}
		} catch {
			// Not every export keeps identities; the snapshot or the bare ID then names the sender.
		}
	}
	return out;
}

/** Slack's markup as words: <url|label>, <@U123> and <!date^…|text>. */
function plainText(source: string, text: string): string {
	if (source !== "slack") return text;
	return text.replace(/<([^<>|]+)\|([^<>]+)>/g, "$2").replace(/<@([A-Z0-9]+)>/g, "@$1").replace(/<(https?:[^<>]+)>/g, "$1").replace(/<!(here|channel|everyone)>/g, "@$1");
}

/** The message at LINE (from 1) of the Recall export FILE and its neighbours in the same conversation. */
export function readEvidence(file: string, line: number, around: number = AROUND): Evidence | undefined {
	const here = records(file);
	const cited = here[line - 1];
	if (!cited) return undefined;
	const conversation = String(cited.conversation_id ?? "");
	const kind = String(cited.kind ?? "message");
	const same = (r: Record_ | null): r is Record_ => r !== null && String(r.conversation_id ?? "") === conversation && String(r.kind ?? "message") === kind;
	const before: Record_[] = [];
	const after: Record_[] = [];
	if (kind === "message") {
		for (let i = line - 2; i >= 0 && before.length < around; i--) if (same(here[i])) before.unshift(here[i] as Record_);
		const previous = before.length < around ? dayFile(file, -1) : undefined;
		if (previous) {
			const lines = records(previous);
			for (let i = lines.length - 1; i >= 0 && before.length < around; i--) if (same(lines[i])) before.unshift(lines[i] as Record_);
		}
		for (let i = line; i < here.length && after.length < around; i++) if (same(here[i])) after.push(here[i] as Record_);
		const next = after.length < around ? dayFile(file, 1) : undefined;
		if (next) for (const r of records(next)) if (after.length < around && same(r)) after.push(r);
	}
	const shown = [...before, cited, ...after].sort((a, b) => String(a.timestamp ?? "").localeCompare(String(b.timestamp ?? "")));
	const ids = new Set<string>();
	for (const r of shown) if (typeof r.sender_identity_id === "string") ids.add(r.sender_identity_id);
	const root = file.replace(NORMALIZED, "");
	const labels = labelsOf(root, ids);
	const source = String(cited.source ?? "");
	const tags = (r: Record_) => (Array.isArray(r.tags) ? (r.tags as unknown[]).map(String) : []);
	const messages = shown.map((r) => {
		const id = typeof r.sender_identity_id === "string" ? r.sender_identity_id : "";
		const raw = (r.raw_fragment ?? {}) as Record_;
		const fallback = String(raw.sender ?? "") || id.replace(/^ident_[a-z]+_(user_|phone_)?/, "") || "someone";
		return {
			at: String(r.timestamp ?? ""),
			who: displayName(labels.get(id) ?? [], fallback),
			me: tags(r).includes("from_me"),
			text: plainText(source, String(r.text ?? "")),
			photo: tags(r).includes("photo") || (Array.isArray(r.artifact_ids) && r.artifact_ids.length > 0 && String(r.text ?? "") === ""),
			cited: r === cited,
		};
	});
	const raw = (cited.raw_fragment ?? {}) as Record_;
	const headers = (raw.headers ?? {}) as Record_;
	const list = (v: unknown) => (Array.isArray(v) ? v.map(String).join(", ") : String(v ?? ""));
	return {
		source,
		kind,
		conversation: String(cited.conversation_label ?? ""),
		group: tags(cited).includes("group") || (Array.isArray(cited.participant_identity_ids) && cited.participant_identity_ids.length > 2),
		messages,
		...(kind === "email"
			? { email: { from: String(headers.From ?? raw.sender ?? ""), to: String(headers.To ?? list(raw.to)), cc: String(headers.Cc ?? list(raw.cc)), subject: String(headers.Subject ?? raw.subject ?? cited.conversation_label ?? ""), date: String(cited.timestamp ?? "") } }
			: {}),
		...(kind === "calendar_event"
			? { event: { title: String(raw.summary ?? cited.text ?? ""), start: String(raw.start ?? cited.timestamp ?? ""), end: String(raw.end ?? ""), allDay: raw.all_day === true, location: String(raw.location ?? ""), calendar: String(raw.calendar ?? "") } }
			: {}),
	};
}
