// June's page, which clients open from the status line: what she is doing for the user behind the scenes, what she
// promised, the tasks she keeps an eye on, when she next checks things on her own, and her identity files. The daemon
// gathers it on request from her durable state, her state directory and her files, with no model call; the shared
// desktop/june-page.mjs turns it into the rows both clients draw.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import type { Tx } from "@earendil-works/pi-durable";
import type { Config, PromptFiles } from "./config.ts";
import { within } from "./heartbeat.ts";
import { due, items as openItems } from "./open.ts";
import { Follows, type FollowInput } from "./tools/follow.ts";
import { WorkDoc } from "./tools/work.ts";

/** A brief running in the background, and when it started. */
export type PageBrief = { brief: string; started: number };

/** One of her promises: what she said she would do, whom it waits on, and when her pass next checks it. */
export type PagePromise = {
	id: string;
	title: string;
	for?: string;
	waiting: "june" | "user" | "outside";
	next: string;
	question?: string;
	asked?: number;
	opened: number;
	updated: number;
	/** Checks without progress, and whether that many leaves it stuck until the morning. */
	tried: number;
	stuck?: true;
	lookAt?: number;
	source?: string;
};

/** A task she follows: its Org ID (or file and title key), host, her check's last signal and since when, and when she checks next. */
export type PageFollow = { id: string; title: string; host: string; signal: string; queuedAt: number; since?: number; checkAt?: number; adopted?: true; updatesEveryMs?: number; updatesUntil?: number };

/** Something she does on her own clock, and when it is next due, when that can be said. */
export type PageScheduled = { name: string; at?: number; note: string };

/** One of her identity files: what it is, whether the user may edit it in the app, its size and when it last changed. */
export type PageFile = { name: string; label: string; note: string; editable: boolean; size?: number; changed?: number };

export type JunePage = { at: number; briefs: PageBrief[]; promised: PagePromise[]; following: PageFollow[]; schedule: PageScheduled[]; files: PageFile[] };

type FollowCheckpoint = { due?: number; last?: string; since?: number };

/** The tasks she follows that are still going, with what clients show of each. */
export async function followDetails(tx: Tx): Promise<PageFollow[]> {
	const out: PageFollow[] = [];
	for (const task of Object.values((await tx.doc(Follows)).ids)) {
		const record = (await tx.task(task as never)) as { input: FollowInput; state: { status: string; checkpoint?: FollowCheckpoint } } | undefined;
		if (record === undefined || record.state.status === "terminal") continue;
		const { input } = record;
		const c = record.state.checkpoint;
		out.push({
			id: input.id,
			title: input.title,
			host: input.host,
			signal: c?.last ?? "AUTO",
			queuedAt: input.queuedAt,
			...(c?.since !== undefined ? { since: c.since } : {}),
			...(c?.due !== undefined ? { checkAt: c.due } : {}),
			...(input.adopted ? { adopted: true as const } : {}),
			...(input.everyMs !== undefined && input.updatesUntil !== undefined ? { updatesEveryMs: input.everyMs, updatesUntil: input.updatesUntil } : {}),
		});
	}
	return out.sort((a, b) => a.queuedAt - b.queuedAt);
}

/** The briefs running in the background, oldest first. */
export async function briefs(tx: Tx): Promise<PageBrief[]> {
	return Object.values((await tx.doc(WorkDoc)).active)
		.map((b) => ({ brief: b.brief, started: b.started }))
		.sort((a, b) => a.started - b.started);
}

/** Her promises, with when her pass next checks each. */
export function promised(file: string | undefined, config: Config["open"], waking: boolean): PagePromise[] {
	return openItems(file).map((item) => {
		const lookAt = config.enabled ? due(item, config, waking) : undefined;
		return {
			id: item.id,
			title: item.title,
			...(item.for ? { for: item.for } : {}),
			waiting: item.waiting,
			next: item.next,
			...(item.question ? { question: item.question } : {}),
			...(item.asked !== undefined ? { asked: item.asked } : {}),
			opened: item.opened,
			updated: item.updated,
			tried: item.tried,
			...(item.tried >= config.maxTries ? { stuck: true as const } : {}),
			...(lookAt !== undefined ? { lookAt } : {}),
			...(item.source ? { source: item.source } : {}),
		};
	});
}

const receipt = (state: string, name: string): Record<string, unknown> => {
	try {
		return JSON.parse(readFileSync(join(state, name), "utf8"));
	} catch {
		return {};
	}
};

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The next time the local clock reads HH:MM at or after `from`. */
export function nextClock(hhmm: string, from: Date): number {
	const [h, m] = hhmm.split(":").map(Number);
	const at = new Date(from);
	at.setHours(h!, m!, 0, 0);
	if (at.getTime() < from.getTime()) at.setDate(at.getDate() + 1);
	return at.getTime();
}

/** A once-a-day check from `at`: today's if its receipt is not today's yet, else tomorrow's. */
function daily(state: string, file: string, at: string, quiet: string, now: Date): number {
	const today = localDay(now);
	const done = String(receipt(state, file).day ?? "") >= today;
	const start = new Date(now);
	const [h, m] = at.split(":").map(Number);
	start.setHours(h!, m!, 0, 0);
	if (!done && now.getTime() < start.getTime()) return start.getTime();
	// Done today, or its window ran out at quiet: tomorrow at its time.
	if (done || !within(now, { start: at, end: quiet })) return start.getTime() + 86_400_000;
	return now.getTime();
}

/**
 * What she does on her own clock and when it is next due, from her config and the receipts in her state directory, and
 * for the pass over her promises, from PROMISED (each item's next check).
 */
export function schedule(config: Config, state: string, now: Date, promised: readonly PagePromise[] = []): PageScheduled[] {
	const { rhythm } = config;
	const out: PageScheduled[] = [];
	const waking = within(now, { start: rhythm.wake, end: rhythm.quiet });
	if (config.heartbeat.enabled) {
		const last = Number(receipt(state, "heartbeat.json").at ?? 0);
		const next = Math.max(last + config.heartbeat.everyMinutes * 60_000, now.getTime());
		const at = within(new Date(next), { start: rhythm.wake, end: rhythm.quiet }) ? next : nextClock(rhythm.wake, new Date(next));
		out.push({ name: "heartbeat", at, note: `a private check on the moment, with HEARTBEAT.org, every ${config.heartbeat.everyMinutes} minutes while you are up; she speaks only when something is worth it` });
	}
	if (config.open.enabled) {
		const next = promised.filter((p) => p.lookAt !== undefined).sort((a, b) => a.lookAt! - b.lookAt!)[0];
		const every = `hers every ${config.open.everyMinutes} minutes, those waiting outside every ${config.open.outsideHours} hours`;
		out.push(
			next
				? { name: "promises", at: Math.max(next.lookAt!, now.getTime()), note: `her pass over OPEN.org, ${every}; next «${next.title}»` }
				: { name: "promises", note: `her pass over OPEN.org, ${every}; nothing is due a check` },
		);
	}
	if (config.looseEnds.enabled) out.push({ name: "loose ends", at: daily(state, "loose-ends.json", config.looseEnds.at, rhythm.quiet, now), note: "an evening read of the day for anything left hanging before it closes" });
	if (config.reflection.enabled) out.push({ name: "reflection", at: nextClock(rhythm.sleep, now), note: "tonight's journal, memory and mood, once you have been quiet a while" });
	if (config.conflicts.enabled) out.push({ name: "sync conflicts", at: daily(state, "conflicts.json", config.conflicts.at, rhythm.quiet, now), note: "a nightly sweep of Syncthing conflict copies in your Org files" });
	if (config.open.enabled)
		out.push(
			waking
				? { name: "quiet hours", at: nextClock(rhythm.quiet, now), note: "her notices stop alerting you, and wait for the morning" }
				: { name: "morning", at: nextClock(rhythm.wake, now), note: "her notices alert you again; until then they wait" },
		);
	return out.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
}

type Identity = PageFile & { path: string };

/**
 * Her identity files, in the order the page shows them. The user edits SOUL, HEARTBEAT, RADIO, MEMORY, the rolodex and the glossary; her
 * nightly passes rewrite JOURNAL, MOOD and SELF, OPEN is her own list, and AGENTS.md is a deployed copy of the file
 * declared beside her config, so those are read-only here.
 */
export function identityFiles(files: PromptFiles, people: string, glossary: string): Identity[] {
	const list: [string, string | undefined, string, boolean, string][] = [
		["soul", files.soulFile, "SOUL", true, "who she is: her character, voice and values, in every prompt"],
		["memory", files.memoryFile, "MEMORY", true, "what is true about your life that she must never get wrong, in every prompt"],
		["heartbeat", files.heartbeatFile, "HEARTBEAT", true, "her standing instructions for each heartbeat"],
		["radio", files.radioFile, "RADIO", true, "how you want Workshop Radio, and what stays off the air"],
		["people", people, "PEOPLE", true, "your rolodex, which she keeps"],
		["glossary", glossary, "GLOSSARY", true, "names speech gets wrong, one a line: - Right name :: what is heard, another :: how she should say it"],
		["self", files.selfFile, "SELF", false, "her own account of who she has become, revised each month"],
		["mood", files.moodFile, "MOOD", false, "how she woke up feeling, from last night's reflection"],
		["journal", files.journalFile, "JOURNAL", false, "her days, weeks and months, written each night"],
		["open", files.openFile, "OPEN", false, "what she told you she would do; the promised tab shows it"],
		["agents", files.instructionsFile, "AGENTS.md", false, "her operating conventions, deployed from the copy declared beside her config"],
	];
	return list.flatMap(([name, path, label, editable, note]): Identity[] => {
		if (path === undefined) return [];
		try {
			const s = statSync(path);
			return [{ name, path, label, note, editable, size: s.size, changed: s.mtimeMs }];
		} catch {
			return existsSync(dirname(path)) && editable ? [{ name, path, label, note, editable }] : [];
		}
	});
}

export const revisionOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** The most of a file a client is sent; a longer one is sent as its end, which is where her newest writing is. */
export const IDENTITY_CHARS = 60_000;

/** One identity file's text, or its end when long, and the revision a save must name. */
export function readIdentity(file: Identity): { text: string; revision: string; truncated?: true } {
	const text = existsSync(file.path) ? readFileSync(file.path, "utf8") : "";
	if (text.length <= IDENTITY_CHARS) return { text, revision: revisionOf(text) };
	const end = text.slice(-IDENTITY_CHARS);
	return { text: end.slice(end.indexOf("\n") + 1), revision: revisionOf(text), truncated: true };
}

/** A Syncthing conflict copy beside FILE, when there is one. */
function conflictCopy(file: string): string | undefined {
	const stem = basename(file, extname(file));
	try {
		return readdirSync(dirname(file)).find((name) => name.startsWith(`${stem}.sync-conflict-`) && name.endsWith(extname(file)));
	} catch {
		return undefined;
	}
}

/**
 * Save the user's edit of an editable identity file, only when the file is still at REVISION (what they opened), and
 * never beside a Syncthing conflict copy. Returns the new revision.
 */
export function saveIdentity(file: Identity, text: string, revision: string): { revision: string } {
	if (!file.editable) throw new Error(`${file.label} is read-only here`);
	if (typeof text !== "string") throw new Error("a save needs the file's text");
	const now = existsSync(file.path) ? readFileSync(file.path, "utf8") : "";
	if (revisionOf(now) !== revision) throw new Error(`${file.label} changed since you opened it; open it again and redo your edit`);
	const conflict = conflictCopy(file.path);
	if (conflict) throw new Error(`${file.label} has a Syncthing conflict copy beside it (${conflict}); ask June to resolve it first`);
	const body = text.replace(/\r\n/g, "\n");
	const tmp = `${file.path}.june-tmp`;
	writeFileSync(tmp, body.endsWith("\n") ? body : `${body}\n`, "utf8");
	renameSync(tmp, file.path);
	return { revision: revisionOf(readFileSync(file.path, "utf8")) };
}
