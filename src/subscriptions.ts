// June's run-log subscriptions (Migration Step 5): news of dispatched runs on this host from its run log
// (src/runlog.ts), in place of the follow's and the watch's polling for run-state changes.
//
// Every few seconds the daemon reads the events after its cursor. A `launched` event starts tracking the task's run; a
// `finished`, `status` or `task-changed` event gets one read of the task in Org, as the follow and watch would make,
// and a change to LOOK, a question, HOLD, DONE or a blocked agent is news. News of a task June follows is told at once
// in the follow's words; news of a task she does not follow waits for the watch's batch, in waking hours and at most
// once a gap, in the watch's words. Each notice's request ID is built from the host, the log's ID and the event's
// sequence number, and the cursor moves in the same commit that admits it, so a restart or a replay admits it once.
//
// `subscriptions.mode`:
// - off (the default): nothing here runs; the follow and the watch tell everything, as before Step 5.
// - shadow: the cursor moves and the runs are tracked, but nothing is told; what would have been told goes to the
//   parity record beside what the follow and watch told, for `june subscriptions parity`.
// - on: this tells the run-state news of the local host's dispatcher runs. The watch leaves the local host after one
//   last look, and a follow leaves a running dispatcher run's news here, keeping its own timers (the launch alarm,
//   progress updates, a heading followed by file and title) and every change with no run behind it.
//
// The local host's log is read where it is. Another runner host's log comes over the runner channel (Step 6,
// src/runners.ts) into a mirror under the same log ID and sequence numbers, read by its own instance of this with its
// own state (subscriptionsDoc). For those hosts the watch and the follow keep their polling in every mode: whichever
// path sees a change first tells it. All three paths record what they told in `RunNews`, so switching modes, a
// restart, a reconnect that sends a page again or a rollback never tells one change twice.
import { BACKGROUND_CONTEXT as BG } from "@earendil-works/chord/context";
import type { Conversation, Harness, TaskId, Tx } from "@earendil-works/pi-durable";
import type { Config } from "./config.ts";
import { within } from "./heartbeat.ts";
import { admitNotice, holdsNights, type Notice, type WorkerHeadline } from "./notify.ts";
import { appendParity, type ParityRecord, type Pending, RUN_SIGNALS, type SubscriptionMode, Subscriptions, type SubscriptionState, tell, toldSince, type Tracked } from "./run-news.ts";
import { defineDoc } from "@earendil-works/pi-durable";
import { type RunEvent, readRunLog } from "./runlog.ts";
import type { Logger } from "./runtime.ts";
import { taskState } from "./task-states.ts";
import { decide, FOLLOW_DEFAULTS, type FollowInput, followNotice, type FollowResult, Follows, type Observation } from "./tools/follow.ts";
import { minute, type Org, underAgentReview } from "./tools/org.ts";
import { message } from "./watch.ts";

type TaskInfo = NonNullable<Awaited<ReturnType<Org["byId"]>>>;

export { compareParity, parityFile, readParity } from "./run-news.ts";

/**
 * With the subscriptions off, say so in their state, so switching them on later knows the time between was not theirs,
 * and drop news waiting for a batch: the watch tells what changed while they were off.
 */
export async function markSubscriptionsOff(harness: Harness, Doc: typeof Subscriptions = Subscriptions): Promise<void> {
	const doc = (await harness.snapshot(Doc, BG)) as SubscriptionState | undefined;
	if (doc?.mode !== undefined && doc.mode !== "off")
		await harness.commit(async (tx) => {
			const d = await tx.doc(Doc);
			d.mode = "off";
			d.pending = {};
		}, BG);
}

const docs = new Map<string, typeof Subscriptions>();
/** The subscriptions' state for HOST's log: `june.subscriptions` for the daemon's own host, one of its own for each other. */
export function subscriptionsDoc(host: string, local: string): typeof Subscriptions {
	if (host === local) return Subscriptions;
	let doc = docs.get(host);
	if (doc === undefined) {
		doc = defineDoc<SubscriptionState>({ kind: `june.subscriptions.${host}`, version: 1, checkpointWhen: () => false, scope: "session", initial: () => ({ cursor: 0, runs: {}, pending: {}, notified: 0 }) });
		docs.set(host, doc);
	}
	return doc;
}

/** Ended runs are forgotten after this long. */
const FORGET_MS = 8 * 24 * 3600_000;

/** What the subscriptions make of one event. */
type Observed = { signal: string; title: string; file?: string; seen?: Observation; headlineAt?: number; report?: WorkerHeadline };

/** The follow of TASK that owns its news: one still going, or one that ended at or after the run started. */
type Owner = { input: FollowInput; last: string } | undefined;

export function createSubscriptions(options: {
	mode: Exclude<SubscriptionMode, "off">;
	/** This host, whose run log is read. */
	host: string;
	file: string;
	org: Pick<Org, "byId">;
	/** The watch's settings, for news of tasks June does not follow. */
	watch: Config["watch"];
	window: { start: string; end: string };
	parity: string;
	log: Logger;
	now?: () => Date;
	tickMs?: number;
	/** The state for HOST's log: this host's own by default, another runner host's for its mirror (subscriptionsDoc). */
	doc?: typeof Subscriptions;
}): { start(harness: Harness, root: Conversation): () => Promise<void> } {
	const { mode, host, log } = options;
	const Doc = options.doc ?? Subscriptions;
	const now = options.now ?? (() => new Date());

	/** Where the task stands in Org after EVENT, as the watch reads it; undefined while Org does not show it. */
	const observe = async (event: RunEvent, tracked: Tracked | undefined): Promise<Observed | undefined> => {
		const task = await options.org.byId(event.task).catch(() => undefined);
		const title = task?.title ?? event.title ?? tracked?.title ?? event.task;
		if (task === undefined) return undefined;
		let signal = task.state ?? "none";
		const asked = task.state === "LOOK" && (task.asked || (await stuckReview(task)));
		if ((signal === "LOOK" || signal === "HOLD") && (task.asked || asked)) signal = "asks";
		else if (signal === "LOOK" && underAgentReview(task)) signal = "reviewing";
		if (event.kind === "status") {
			// A status for a task Org no longer shows working is late; its finished event tells the rest.
			if (signal !== "PROG") return { signal: tracked?.signal ?? signal, title, file: task.file };
			signal = event.status === "blocked" ? "blocked" : "PROG";
		}
		const started = tracked?.started ?? event.started;
		const worker = task.herdrSessions.filter((s) => s.host === host).at(-1);
		const fresh = task.headline !== undefined && task.headlineAt !== undefined && started !== undefined
			&& task.headlineAt >= minute(started / 1000) && task.headlineAt > (tracked?.headlineAt ?? 0)
			&& ["LOOK", "asks", "HOLD", "DONE"].includes(signal);
		const seen: Observation = {
			state: task.state, missing: false, file: task.file,
			...(signal === "blocked" ? { agent: "blocked" } : {}),
			...(signal === "asks" && task.state === "LOOK" ? { asked: true } : {}),
			...(signal === "reviewing" ? { reviewing: true } : {}),
			...(task.headline !== undefined ? { headline: task.headline } : {}),
			...(worker ? { worker: { agent: worker.agent, session: worker.session } } : {}),
		};
		return {
			signal, title, file: task.file, seen,
			...(task.headlineAt !== undefined ? { headlineAt: Math.max(task.headlineAt, tracked?.headlineAt ?? 0) } : {}),
			...(fresh ? { report: { title, signal: signal === "asks" ? "LOOK" : signal, headline: task.headline!, ...(worker ? { agent: worker.agent, session: worker.session } : {}) } } : {}),
		};
	};
	// A standing review whose reviewer could not go on is the user's, as the follow reads it.
	const stuckReview = async (task: TaskInfo): Promise<boolean> =>
		task.reviewPhase === "review" && task.reviewId !== undefined && underAgentReview(task)
			? (await options.org.byId(task.reviewId).catch(() => undefined))?.asked === true
			: false;

	/** June's follow of TASK that owns news of the run that started at STARTED, read in TX. */
	const owner = async (tx: Tx, task: string, started: number | undefined): Promise<Owner> => {
		const id = (await tx.doc(Follows)).ids[task];
		if (id === undefined) return undefined;
		// SAFETY: Follows stores numeric task creation IDs; this restores their erased TaskId brand.
		const record = (await tx.task(id as unknown as TaskId)) as { input: FollowInput; state: { status: string; checkpoint?: { last?: string }; outcome?: { status: string; result?: FollowResult } } } | undefined;
		if (record === undefined || record.input.file !== undefined) return undefined;
		const last = record.state.checkpoint?.last ?? "AUTO";
		if (record.state.status !== "terminal") return { input: record.input, last };
		const result = record.state.outcome?.status === "completed" ? record.state.outcome.result : undefined;
		if (!result || result.signal === "TODO" || result.signal === "expired") return undefined;
		return started !== undefined && started <= result.endedAt ? { input: record.input, last: result.signal } : undefined;
	};

	const start = (harness: Harness, root: Conversation) => {
		let busy = false;
		let stopped = false;
		let inFlight: Promise<void> | undefined;
		const startedAt = now().getTime();

		/** Apply EVENT to the subscription state in TX; tell or note any news. Returns a parity line to write. */
		const apply = async (tx: Tx, doc: SubscriptionState, event: RunEvent, observed: Observed | undefined, learnOnly: boolean, logId: string): Promise<ParityRecord | undefined> => {
			const at = event.at;
			// A plain copy, written back whole: a draft's nested object stops taking changes once assigned again.
			let tracked: Tracked | undefined = doc.runs[event.task] ? { ...doc.runs[event.task]!, signal: taskState(doc.runs[event.task]!.signal) } : undefined;
			const older = tracked?.run !== undefined && event.run !== undefined && event.run !== tracked.run
				&& (event.started ?? 0) < (tracked.started ?? 0);
			// An event of an older run, or a worker state after its run ended, changes nothing.
			if (older || (event.kind === "status" && (tracked === undefined || tracked.run !== event.run || tracked.ended !== undefined))) return undefined;
			if (event.kind === "launched") {
				if (tracked?.run === event.run) return undefined;
				doc.runs[event.task] = { host, title: event.title ?? tracked?.title ?? event.task, ...(tracked?.file ? { file: tracked.file } : {}), run: event.run!, started: event.started ?? at, signal: "PROG", since: at, seq: event.seq, ...(tracked?.headlineAt ? { headlineAt: tracked.headlineAt } : {}) };
				delete doc.pending[event.task];
				return undefined;
			}
			if (tracked === undefined || (event.run !== undefined && tracked.run !== event.run)) {
				// A finish logged before its start, or a change to a task with no run of its own.
				tracked = { host, title: event.title ?? event.task, ...(event.run ? { run: event.run, started: event.started ?? at } : {}), signal: "none", since: at, seq: event.seq };
			}
			// A finish ends the run, and so does a change the dispatcher made in its place: a stop, an uncertain or failed
			// launch, a review's verdict or park.
			if ((event.kind === "finished" || event.kind === "task-changed") && tracked.ended === undefined) tracked.ended = at;
			tracked.seq = event.seq;
			// Org did not show the task: fall back on what the runner said happened.
			const seen = observed ?? fromOutcome(event, tracked);
			tracked.title = seen.title;
			if (seen.file) tracked.file = seen.file;
			if (seen.headlineAt !== undefined) tracked.headlineAt = seen.headlineAt;
			const after = tracked.since;
			const changed = seen.signal !== tracked.signal;
			if (changed) {
				tracked.signal = seen.signal;
				tracked.since = at;
			}
			doc.runs[event.task] = tracked;
			// Back at work, or anything else that is not news: news still waiting for its batch is out of date, as the
			// watch drops it.
			if (changed && !RUN_SIGNALS.has(seen.signal)) delete doc.pending[event.task];
			if (!changed || !RUN_SIGNALS.has(seen.signal) || learnOnly) return undefined;
			const follow = await owner(tx, event.task, tracked.started);
			const requestId = `run:${host}:${logId}:${event.seq}`;
			if (follow) {
				// In the follow's words and by its reading of the change, so the follow knows it as its own.
				const observation = seen.seen ?? { state: undefined, missing: false };
				const said = decide(follow.input, observation, follow.last, at, { ...FOLLOW_DEFAULTS, maxMs: Number.POSITIVE_INFINITY });
				if (said.say === undefined || !RUN_SIGNALS.has(said.signal)) return undefined;
				if (mode === "shadow") return { path: "subscription", via: "follow", host, task: event.task, signal: said.signal, seenAt: at, requestId, seq: event.seq };
				if (await toldSince(tx, "subscription", event.task, said.signal, after, tracked.started)) return undefined;
				await admitNotice(tx, root, root.id, followNotice(follow.input, observation, said.signal, said.say, requestId));
				await tell(tx, event.task, said.signal, { seenAt: at, via: "subscription", requestId, ...(tracked.started !== undefined ? { started: tracked.started } : {}) });
				log.info("subscription_told", { task: event.task, signal: said.signal, seq: event.seq });
				return undefined;
			}
			// The watch only ever told news of a dispatcher run, never a review's verdict on a finished one, and only when
			// it is enabled. Shadow mode waits for the batch too, so its parity line is written when the watch's would be.
			if (event.run === undefined || !options.watch.enabled) return undefined;
			if (mode === "on" && (await toldSince(tx, "subscription", event.task, seen.signal, after, tracked.started))) return undefined;
			doc.pending[event.task] = { task: event.task, host, title: seen.title, ...(seen.file ? { file: seen.file } : {}), signal: seen.signal, seenAt: at, after, log: logId, seq: event.seq, ...(tracked.started !== undefined ? { started: tracked.started } : {}), ...(seen.report ? { report: seen.report } : {}) };
			return undefined;
		};

		const tick = async () => {
			busy = true;
			try {
				const at = now().getTime();
				let doc = (await harness.snapshot(Doc, BG)) as SubscriptionState | undefined;
				let page = readRunLog(options.file, doc?.cursor ?? 0);
				if (page === undefined) return;
				// A first look, a new log on this host, or another mode. A log is always read from its start. What happened
				// before this daemon started, at a first look or with the mode changed, was the follow's and the watch's to
				// tell: it is learned, so open runs are known, but not told. The cutoff is kept, so the backlog's later pages
				// and a restart halfway through it keep it.
				if (doc?.log !== page.log || doc.mode !== mode) {
					const fresh = doc?.log !== page.log;
					const switched = doc?.mode !== mode;
					const learnUntil = doc?.log === undefined || switched ? startedAt : doc.learnUntil;
					await harness.commit(async (tx) => {
						const d = await tx.doc(Doc);
						d.log = page!.log;
						if (fresh) d.cursor = 0;
						d.mode = mode;
						if (learnUntil !== undefined) d.learnUntil = learnUntil;
						// News another mode left waiting is from before the cutoff: the watch has told it, or will.
						if (switched) d.pending = {};
					}, BG);
					log.info("subscriptions_started", { log: page.log, mode, ...(learnUntil !== undefined ? { learnUntil } : {}) });
					doc = (await harness.snapshot(Doc, BG)) as SubscriptionState;
					if (fresh) page = readRunLog(options.file, 0);
					if (page === undefined) return;
				}
				const learnUntil = doc.learnUntil ?? 0;
				const reads = lastTaken(page.events, learnUntil, doc.runs, host);
				let settled = false;
				for (const event of page.events) {
					if (stopped) return;
					const learnOnly = event.at < learnUntil;
					// Leftovers first: a learned run that missed its Org read, such as one a stop cut short.
					if (!learnOnly && !settled) settled = await settle();
					const tracked = (await harness.snapshot(Doc, BG))?.runs[event.task] as Tracked | undefined;
					// A learned event reads Org only when it is the last one in the page its run will take, at the moment it is
					// read, as a live one does, so what Org shows then is what later news is measured from.
					const read = event.host === host && event.kind !== "launched" && (!learnOnly || reads.has(event.seq));
					const observed = read ? await observe(event, tracked) : undefined;
					let parity: ParityRecord | undefined;
					await root.commit(async (tx) => {
						parity = undefined;
						const d = await tx.doc(Doc);
						if (d.log !== page!.log || d.cursor >= event.seq) return;
						// Another host's event in this log is an older runner's forwarded record; it is not this host's news.
						if (event.host === host) {
							parity = await apply(tx, d, event, observed, learnOnly, page!.log);
							// Only an event the run took counts; an ignored one (an older run's, a status after the end) leaves it.
							// One taken without its Org read is marked, for the next settle.
							const t = d.runs[event.task];
							if (learnOnly && t?.seq === event.seq && event.kind !== "launched") {
								const { unsettled: _unsettled, ...rest } = t;
								d.runs[event.task] = observed === undefined ? { ...rest, unsettled: true } : rest;
							}
						}
						d.cursor = event.seq;
						for (const [task, t] of Object.entries(d.runs)) if (t.ended !== undefined && at - t.ended > FORGET_MS) delete d.runs[task];
					}, BG);
					if (parity) appendParity(options.parity, parity);
				}
				if (stopped) return;
				if (!settled) await settle();
				// A batch goes only once the backlog is read, so a later page's change back to work can still cancel it.
				const caughtUp = ((await harness.snapshot(Doc, BG)) as SubscriptionState | undefined)?.cursor ?? 0;
				if (caughtUp >= page.last) await flush(at);
			} finally {
				busy = false;
			}
		};

		/**
		 * Read Org for each run a learned event changed without its Org read, and take what it shows as the state later
		 * news is measured from. Org cannot show a blocked worker, so a learned block stands while Org shows the task at
		 * work. The mark is kept in the doc, so a settle cut short by a stop runs on the next tick.
		 */
		const settle = async (): Promise<true> => {
			const runs = ((await harness.snapshot(Doc, BG)) as SubscriptionState | undefined)?.runs ?? {};
			for (const [task, tracked] of Object.entries(runs)) {
				if (!tracked.unsettled || stopped) continue;
				const observed = await observe({ seq: tracked.seq, at: tracked.since, host, kind: "task-changed", task }, tracked);
				await harness.commit(async (tx) => {
					const d = await tx.doc(Doc);
					const t = d.runs[task];
					if (t === undefined || t.seq !== tracked.seq) return;
					const { unsettled: _unsettled, ...rest } = t;
					const signal = observed === undefined ? t.signal : observed.signal === "PROG" && t.signal === "blocked" ? "blocked" : observed.signal;
					d.runs[task] = {
						...rest, signal,
						...(observed ? { title: observed.title } : {}), ...(observed?.file ? { file: observed.file } : {}),
						...(observed?.headlineAt !== undefined ? { headlineAt: observed.headlineAt } : {}),
					};
				}, BG);
			}
			return true;
		};

		/** Tell June of the news waiting for the watch's batch, when it is due; in shadow mode, write what it would tell. */
		const flush = async (at: number) => {
			if (!options.watch.enabled) return;
			const doc = (await harness.snapshot(Doc, BG)) as SubscriptionState | undefined;
			const pending = Object.values(doc?.pending ?? {});
			// With the night hold on, news reaches June at any hour and only her messages wait for the morning.
			if (pending.length === 0 || (!within(new Date(at), options.window) && !holdsNights(root.id)) || at - (doc?.notified ?? 0) < options.watch.gapMinutes * 60_000) return;
			// A quoted headline must still be the task's own when the batch goes.
			const ready = await Promise.all(pending.map(async (p): Promise<Pending> => {
				if (!p.report) return p;
				const task = await options.org.byId(p.task).catch(() => undefined);
				if (task?.headline === p.report.headline && (task.state === p.signal || (p.signal === "asks" && task.state === "LOOK"))) return p;
				const { report: _report, ...plain } = p;
				return plain;
			}));
			// Each run log's news goes out under that log's own ID, so a log replaced while news waited cannot lend its
			// sequence numbers to the next one's.
			for (const logId of new Set(ready.map((p) => p.log))) {
				const group = ready.filter((p) => p.log === logId);
				const last = Math.max(...group.map((p) => p.seq));
				const requestId = `runs:${host}:${logId}:${last}`;
				const lines: ParityRecord[] = [];
				let told = 0;
				await root.commit(async (tx) => {
					const d = await tx.doc(Doc);
					lines.length = 0;
					told = 0;
					const current = group.filter((p) => d.pending[p.task]?.log === p.log && d.pending[p.task]?.seq === p.seq);
					for (const p of current) delete d.pending[p.task];
					if (mode === "shadow") {
						for (const p of current) lines.push({ path: "subscription", via: "watch", host, task: p.task, signal: p.signal, seenAt: p.seenAt, requestId, seq: p.seq });
						if (lines.length > 0) d.notified = at;
						return;
					}
					const fresh: Pending[] = [];
					for (const p of current) if (!(await toldSince(tx, "subscription", p.task, p.signal, p.after, p.started))) fresh.push(p);
					// All of it told already by another path: no notice, and no gap before the next one.
					if (fresh.length === 0) return;
					const headlines = fresh.flatMap((p) => (p.report ? [p.report] : []));
					const notice: Notice = {
						requestId, content: `[watch] ${message(fresh)}`, source: "watch",
						label: `${fresh.length} dispatched task${fresh.length === 1 ? "" : "s"} changed`,
						...(headlines.length ? { watch: headlines } : {}),
					};
					await admitNotice(tx, root, root.id, notice);
					for (const p of fresh) await tell(tx, p.task, p.signal, { seenAt: p.seenAt, via: "subscription", requestId, ...(p.started !== undefined ? { started: p.started } : {}) });
					d.notified = at;
					told = fresh.length;
				}, BG);
				for (const line of lines) appendParity(options.parity, line);
				if (told > 0) log.info("subscription_watch_told", { count: told, seq: last });
			}
		};

		const timer = setInterval(() => {
			if (busy) return;
			inFlight = tick().catch((error) => log.warn("subscriptions_failed", { error: (error as Error).message }));
		}, options.tickMs ?? 5_000);
		return async () => {
			stopped = true;
			clearInterval(timer);
			await inFlight;
		};
	};
	return { start };
}

/**
 * The sequence numbers of the learned events (before LEARN_UNTIL, from HOST, given the runs known in RUNS) that are each task's
 * last one in EVENTS its run will take, by the rules `apply` ignores events with: another host's, an older run's, or
 * a worker state with no open run. Those are the learned events that read Org.
 */
function lastTaken(events: readonly RunEvent[], learnUntil: number, runs: Record<string, Tracked>, host: string): Set<number> {
	const runOf = new Map<string, { run?: string; started?: number; ended: boolean }>();
	const last = new Map<string, number>();
	for (const event of events) {
		if (event.at >= learnUntil || event.host !== host) continue;
		const known = runs[event.task];
		const t = runOf.get(event.task) ?? { ...(known?.run !== undefined ? { run: known.run } : {}), ...(known?.started !== undefined ? { started: known.started } : {}), ended: known?.ended !== undefined };
		runOf.set(event.task, t);
		if (t.run !== undefined && event.run !== undefined && event.run !== t.run && (event.started ?? 0) < (t.started ?? 0)) continue;
		if (event.kind === "launched") {
			if (event.run !== t.run) Object.assign(t, { run: event.run, started: event.started ?? event.at, ended: false });
		} else if (event.kind === "status") {
			if (t.run !== undefined && t.run === event.run && !t.ended) last.set(event.task, event.seq);
		} else {
			last.set(event.task, event.seq);
			if (event.run !== undefined && event.run !== t.run) Object.assign(t, { run: event.run, started: event.started ?? event.at });
			t.ended = true;
		}
	}
	return new Set(last.values());
}

/** What the runner said happened, when Org cannot be read. */
function fromOutcome(event: RunEvent, tracked: Tracked): Observed {
	const title = event.title ?? tracked.title;
	const signal = event.kind === "status"
		? (event.status === "blocked" ? "blocked" : "PROG")
		: ({ look: "LOOK", eval: "LOOK", done: "DONE", hold: "HOLD", ask: "asks", parked: "asks", retry: "AUTO", handoff: "PROG", stopped: "stopped" } as Record<string, string>)[event.outcome ?? ""]
			?? (event.state === "HOLD" ? "HOLD" : taskState(event.state) === "LOOK" ? "asks" : tracked.signal);
	return { signal, title, ...(tracked.file ? { file: tracked.file } : {}), seen: { state: signal === "asks" ? "LOOK" : signal === "blocked" ? "PROG" : signal, missing: false, ...(signal === "asks" ? { asked: true } : {}), ...(signal === "blocked" ? { agent: "blocked" } : {}), ...(tracked.file ? { file: tracked.file } : {}) } };
}
