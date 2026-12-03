// What June's three paths for task news share (Migration Step 5): the follow (src/tools/follow.ts), the watch
// (src/watch.ts) and the run-log subscriptions (src/subscriptions.ts).
//
// - `RunNews` records, per task and signal, the last time any path told June of that change and when that path saw it.
//   Before telling June of a run-state change, a path asks whether another one already told it since the path last saw
//   the task in some other state, and records its own telling in the same commit as the notice. Only one of them then
//   tells June of one change, whichever comes first, including while the subscriptions are switched on or back off.
// - `Subscriptions` is the subscriptions' cursor into this host's run log and what they know of each task's run, which
//   the follow reads to leave a running dispatcher run's news to them.
// - The parity record: in shadow mode every path writes what it told, or would have told, to one file, and
//   `june subscriptions parity` compares them (`compareParity`).
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { defineDoc, type Tx } from "@earendil-works/pi-durable";
import type { WorkerHeadline } from "./notify.ts";

export const SUBSCRIPTION_MODES = ["off", "shadow", "on"] as const;
export type SubscriptionMode = (typeof SUBSCRIPTION_MODES)[number];

/** The run-state changes the run log reports: what the subscriptions take over from the follow and the watch. */
export const RUN_SIGNALS: ReadonlySet<string> = new Set(["EVAL", "asks", "HOLD", "DONE", "blocked"]);

/** Who told June of a change, when that path saw it, and the start of the run it came from, when the path knows it. */
export type Told = { seenAt: number; via: string; requestId: string; started?: number };

/** task:signal → the last telling. */
export const RunNews = defineDoc<{ told: Record<string, Told> }>({
	kind: "june.run-news",
	version: 1,
	checkpointWhen: () => false,
	scope: "session",
	initial: () => ({ told: {} }),
});

const TOLD_KEEP_MS = 8 * 24 * 3600_000;

/**
 * The telling of SIGNAL for TASK that another path made of the change the path VIA is about to report, if any: one that
 * saw it at or after SINCE, when VIA last saw the task in some other state. An older telling was of an earlier change,
 * and so is one from another run, when both know which run (STARTED, epoch ms). VIA's own tellings are its own business.
 */
export async function toldSince(tx: Tx, via: string, task: string, signal: string, since: number, started?: number): Promise<Told | undefined> {
	const told = (await tx.doc(RunNews)).told[`${task}:${signal}`];
	if (told === undefined || told.via === via || told.seenAt < since) return undefined;
	// The dispatcher's start time reaches the watch in seconds and the run log in milliseconds.
	if (told.started !== undefined && started !== undefined && Math.abs(told.started - started) > 1) return undefined;
	return { ...told };
}

/** Record a telling. Call it in the commit that admits the notice. */
export async function tell(tx: Tx, task: string, signal: string, told: Told): Promise<void> {
	const doc = await tx.doc(RunNews);
	for (const [key, old] of Object.entries(doc.told)) if (old.seenAt < told.seenAt - TOLD_KEEP_MS) delete doc.told[key];
	doc.told[`${task}:${signal}`] = told;
}

/** One task's run as the subscriptions know it from the run log. */
export type Tracked = {
	host: string;
	title: string;
	file?: string;
	run?: string;
	/** Epoch ms the run started; the event time when the log does not say. */
	started?: number;
	/** When its `finished` event came; absent while the run goes on. */
	ended?: number;
	/** The last signal the subscriptions saw for the task, when they first saw it, and the run-log event it came from. */
	signal: string;
	since: number;
	seq: number;
	/** The last HEADLINE_AT already reported. */
	headlineAt?: number;
	/** Learned from an event before the cutoff, without an Org read yet: the next settle reads Org for its state. */
	unsettled?: true;
};

/** A change waiting for the watch's batch: news of a task June does not follow, from event SEQ of run log LOG. */
export type Pending = { task: string; host: string; title: string; file?: string; signal: string; seenAt: number; after: number; log: string; seq: number; started?: number; report?: WorkerHeadline };

export type SubscriptionState = {
	/** The run log's ID; another ID means a new log, read from its start. */
	log?: string;
	cursor: number;
	mode?: SubscriptionMode;
	/** Events from before this time (epoch ms) are learned, not told: the daemon start at which this log was first read or the mode last changed. Kept, so a later page or a restart keeps it. */
	learnUntil?: number;
	runs: Record<string, Tracked>;
	pending: Record<string, Pending>;
	notified: number;
};

export const Subscriptions = defineDoc<SubscriptionState>({
	kind: "june.subscriptions",
	version: 1,
	checkpointWhen: () => false,
	scope: "session",
	initial: () => ({ cursor: 0, runs: {}, pending: {}, notified: 0 }),
});

/** Past the dispatcher's four-hour limit and a margin, a run the log never ended is not trusted to still be going. */
export const OPEN_RUN_MS = 5 * 3600_000;

/**
 * Whether a running dispatcher run on HOST will bring TASK's run-state news through the run log, so a follow with the
 * subscriptions on leaves it to them: the log has a run for the task that has not ended and is not older than the
 * dispatcher would let it be. Read before the commit's first table write.
 */
export async function runGoingOn(tx: Tx, task: string, host: string, now: number): Promise<Tracked | undefined> {
	const tracked = (await tx.doc(Subscriptions)).runs[task];
	return tracked !== undefined && tracked.host === host && tracked.run !== undefined && tracked.ended === undefined
		&& now - (tracked.started ?? tracked.since) < OPEN_RUN_MS
		? { ...tracked }
		: undefined;
}

/**
 * One line of the parity record. `subscription` is what the subscriptions would have told; `legacy` what the follow or
 * watch told. `covered` on a legacy line says the run log should have it: the follow saw the dispatcher launch the task,
 * or it is watch news on the host. Only what a follow told before any launch is its own (`kept`). `toldAt` is when the
 * line was written: watch lines wait for their batch, so a pair may come up to a gap later.
 */
export type ParityRecord = {
	path: "legacy" | "subscription";
	via: "follow" | "watch";
	host: string;
	task: string;
	signal: string;
	seenAt: number;
	requestId: string;
	/** On a legacy line: whether this host has subscriptions at all. */
	subscribed?: boolean;
	covered?: boolean;
	seq?: number;
	toldAt?: number;
};

export const parityFile = (state: string): string => join(state, "subscriptions-parity.jsonl");

/** Append one line; a failure only loses a line of comparison, never a notice. */
export function appendParity(file: string, record: ParityRecord): void {
	try {
		mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
		appendFileSync(file, `${JSON.stringify({ toldAt: Date.now(), ...record })}\n`, { mode: 0o600 });
	} catch {
		/* Comparison only. */
	}
}

export function readParity(file: string): ParityRecord[] {
	if (!existsSync(file)) return [];
	return readFileSync(file, "utf8").split("\n").flatMap((line) => {
		if (!line.trim()) return [];
		try {
			const record = JSON.parse(line) as ParityRecord;
			return typeof record?.task === "string" && typeof record.signal === "string" && typeof record.seenAt === "number" ? [record] : [];
		} catch {
			return [];
		}
	});
}

export type ParityReport = {
	matched: number;
	/** Told by the follow or watch where the subscriptions would own it, but not by the subscriptions. */
	missing: ParityRecord[];
	/** Told only by the subscriptions. */
	extra: ParityRecord[];
	/** Told by the follow, which keeps telling it once the subscriptions are on: work with no dispatcher run. */
	kept: number;
	/** Legacy lines for hosts without subscriptions. */
	ignored: number;
	/** Too recent to judge: the other path may not have seen it yet. */
	recent: number;
};

/**
 * Pair each legacy line with a subscription line for the same task and signal seen within TOLERANCE of it. Lines seen
 * or written within SETTLE of NOW (by default TOLERANCE; give it the watch's gap too) are left out of the lists while
 * their pair may still come.
 */
export function compareParity(records: readonly ParityRecord[], now = Date.now(), toleranceMs = 5 * 60_000, settleMs = toleranceMs): ParityReport {
	const recent = (r: ParityRecord) => Math.max(r.seenAt, r.toldAt ?? 0) > now - settleMs;
	const report: ParityReport = { matched: 0, missing: [], extra: [], kept: 0, ignored: 0, recent: 0 };
	const subs = records.filter((r) => r.path === "subscription");
	const used = new Set<number>();
	for (const legacy of records.filter((r) => r.path === "legacy")) {
		if (legacy.subscribed === false) {
			report.ignored++;
			continue;
		}
		const pair = subs.findIndex((s, i) => !used.has(i) && s.task === legacy.task && s.signal === legacy.signal && Math.abs(s.seenAt - legacy.seenAt) <= toleranceMs);
		if (pair >= 0) {
			used.add(pair);
			report.matched++;
		} else if (legacy.covered === false) report.kept++;
		else if (recent(legacy)) report.recent++;
		else report.missing.push(legacy);
	}
	subs.forEach((s, i) => {
		if (used.has(i)) return;
		// A follow also tells what it keeps; a subscription line paired with a kept legacy line is no extra.
		if (recent(s)) report.recent++;
		else report.extra.push(s);
	});
	return report;
}
