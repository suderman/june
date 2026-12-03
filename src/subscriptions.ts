// June's run-log subscriptions (Migration Step 5): news of dispatched runs on this host from its run log
// (src/runlog.ts), in place of the follow's and the watch's polling for run-state changes.
//
// Every few seconds the daemon reads the events after its cursor. A `launched` event starts tracking the task's run; a
// `finished`, `status` or `task-changed` event gets one read of the task in Org, as the follow and watch would make,
// and a change to EVAL, a question, HOLD, DONE or a blocked agent is news. News of a task June follows is told at once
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
// Only the local host's log is read. Other hosts keep the watch's and the follow's polling until the runner channel
// (Step 6) can bring their logs. All three paths record what they told in `RunNews`, so switching modes, a restart or
// a rollback never tells one change twice.
import { BACKGROUND_CONTEXT as BG } from "@earendil-works/chord/context";
import type { Conversation, Harness, TaskId, Tx } from "@earendil-works/pi-durable";
import type { Config } from "./config.ts";
import { within } from "./heartbeat.ts";
import { admitNotice, type Notice, type WorkerHeadline } from "./notify.ts";
import { appendParity, type ParityRecord, type Pending, RUN_SIGNALS, type SubscriptionMode, Subscriptions, type SubscriptionState, tell, toldSince, type Tracked } from "./run-news.ts";
import { type RunEvent, readRunLog } from "./runlog.ts";
import type { Logger } from "./runtime.ts";
import { decide, FOLLOW_DEFAULTS, type FollowInput, followNotice, type FollowResult, Follows, type Observation } from "./tools/follow.ts";
import { type Org, underAgentReview } from "./tools/org.ts";
import { message } from "./watch.ts";

type TaskInfo = NonNullable<Awaited<ReturnType<Org["byId"]>>>;

export { compareParity, parityFile, readParity } from "./run-news.ts";

/** With the subscriptions off, say so in their state, so switching them on later knows the time between was not theirs. */
export async function markSubscriptionsOff(harness: Harness): Promise<void> {
	const doc = (await harness.snapshot(Subscriptions, BG)) as SubscriptionState | undefined;
	if (doc?.mode !== undefined && doc.mode !== "off") await harness.commit(async (tx) => void ((await tx.doc(Subscriptions)).mode = "off"), BG);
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
}): { start(harness: Harness, root: Conversation): () => Promise<void> } {
	const { mode, host, log } = options;
	const now = options.now ?? (() => new Date());

	/** Where the task stands in Org after EVENT, as the watch reads it; undefined while Org does not show it. */
	const observe = async (event: RunEvent, tracked: Tracked | undefined): Promise<Observed | undefined> => {
		const task = await options.org.byId(event.task).catch(() => undefined);
		const title = task?.title ?? event.title ?? tracked?.title ?? event.task;
		if (task === undefined) return undefined;
		let signal = task.state ?? "none";
		const asked = task.state === "EVAL" && (task.asked || (await stuckReview(task)));
		if ((signal === "EVAL" || signal === "HOLD") && (task.asked || asked)) signal = "asks";
		else if (signal === "EVAL" && underAgentReview(task)) signal = "reviewing";
		if (event.kind === "status") {
			// A status for a task Org no longer shows working is late; its finished event tells the rest.
			if (signal !== "PROG") return { signal: tracked?.signal ?? signal, title, file: task.file };
			signal = event.status === "blocked" ? "blocked" : "PROG";
		}
		const started = tracked?.started ?? event.started;
		const worker = task.herdrSessions.filter((s) => s.host === host).at(-1);
		const fresh = task.headline !== undefined && task.headlineAt !== undefined && started !== undefined
			&& task.headlineAt * 1000 >= started && task.headlineAt > (tracked?.headlineAt ?? 0)
			&& ["EVAL", "asks", "HOLD", "DONE"].includes(signal);
		const seen: Observation = {
			state: task.state, missing: false, file: task.file,
			...(signal === "blocked" ? { agent: "blocked" } : {}),
			...(signal === "asks" && task.state === "EVAL" ? { asked: true } : {}),
			...(signal === "reviewing" ? { reviewing: true } : {}),
			...(task.headline !== undefined ? { headline: task.headline } : {}),
			...(worker ? { worker: { agent: worker.agent, session: worker.session } } : {}),
		};
		return {
			signal, title, file: task.file, seen,
			...(task.headlineAt !== undefined ? { headlineAt: Math.max(task.headlineAt, tracked?.headlineAt ?? 0) } : {}),
			...(fresh ? { report: { title, signal: signal === "asks" ? "EVAL" : signal, headline: task.headline!, ...(worker ? { agent: worker.agent, session: worker.session } : {}) } } : {}),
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
			let tracked: Tracked | undefined = doc.runs[event.task] ? { ...doc.runs[event.task]! } : undefined;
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
			if (event.kind === "finished" && tracked.ended === undefined) tracked.ended = at;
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
			// The watch only ever told news of a dispatcher run, never a review's verdict on a finished one.
			if (event.run === undefined) return undefined;
			if (mode === "shadow") return { path: "subscription", via: "watch", host, task: event.task, signal: seen.signal, seenAt: at, requestId, seq: event.seq };
			if (await toldSince(tx, "subscription", event.task, seen.signal, after, tracked.started)) return undefined;
			doc.pending[event.task] = { task: event.task, host, title: seen.title, ...(seen.file ? { file: seen.file } : {}), signal: seen.signal, seenAt: at, after, seq: event.seq, ...(tracked.started !== undefined ? { started: tracked.started } : {}), ...(seen.report ? { report: seen.report } : {}) };
			return undefined;
		};

		const tick = async () => {
			busy = true;
			try {
				const at = now().getTime();
				const doc = (await harness.snapshot(Subscriptions, BG)) as SubscriptionState | undefined;
				let page = readRunLog(options.file, doc?.cursor ?? 0);
				if (page === undefined) return;
				// The first look, or a new log: start at its end (first look) or its start (a new log on this host).
				if (doc?.log !== page.log) {
					const cursor = doc?.log === undefined ? page.last : 0;
					await harness.commit(async (tx) => {
						const d = await tx.doc(Subscriptions);
						d.log = page!.log;
						d.cursor = cursor;
						d.mode = mode;
					}, BG);
					log.info("subscriptions_started", { log: page.log, cursor, mode });
					if (doc?.log === undefined) return;
					page = readRunLog(options.file, 0);
					if (page === undefined) return;
				}
				// Switched on from another mode: what happened before this start was the follow's and the watch's to tell.
				const learnBefore = doc?.mode !== undefined && doc.mode !== mode ? startedAt : 0;
				for (const event of page.events) {
					if (stopped) return;
					const tracked = (await harness.snapshot(Subscriptions, BG))?.runs[event.task] as Tracked | undefined;
					const observed = event.host === host && event.kind !== "launched" ? await observe(event, tracked) : undefined;
					let parity: ParityRecord | undefined;
					await root.commit(async (tx) => {
						parity = undefined;
						const d = await tx.doc(Subscriptions);
						if (d.log !== page!.log || d.cursor >= event.seq) return;
						// Another host's event in this log is an older runner's forwarded record; it is not this host's news.
						if (event.host === host) parity = await apply(tx, d, event, observed, event.at < learnBefore, page!.log);
						d.cursor = event.seq;
						d.mode = mode;
						for (const [task, t] of Object.entries(d.runs)) if (t.ended !== undefined && at - t.ended > FORGET_MS) delete d.runs[task];
					}, BG);
					if (parity) appendParity(options.parity, parity);
				}
				if (doc?.mode !== mode) await harness.commit(async (tx) => void ((await tx.doc(Subscriptions)).mode = mode), BG);
				if (mode === "on") await flush(at);
			} finally {
				busy = false;
			}
		};

		/** Tell June of the news waiting for the watch's batch, when it is due. */
		const flush = async (at: number) => {
			const doc = (await harness.snapshot(Subscriptions, BG)) as SubscriptionState | undefined;
			const pending = Object.values(doc?.pending ?? {});
			if (pending.length === 0 || !within(new Date(at), options.window) || at - (doc?.notified ?? 0) < options.watch.gapMinutes * 60_000) return;
			// A quoted headline must still be the task's own when the batch goes.
			const ready = await Promise.all(pending.map(async (p): Promise<Pending> => {
				if (!p.report) return p;
				const task = await options.org.byId(p.task).catch(() => undefined);
				if (task?.headline === p.report.headline && (task.state === p.signal || (p.signal === "asks" && task.state === "EVAL"))) return p;
				const { report: _report, ...plain } = p;
				return plain;
			}));
			const last = Math.max(...ready.map((p) => p.seq));
			const requestId = `runs:${host}:${doc!.log}:${last}`;
			await root.commit(async (tx) => {
				const d = await tx.doc(Subscriptions);
				const fresh: Pending[] = [];
				for (const p of ready) if (d.pending[p.task]?.seq === p.seq && !(await toldSince(tx, "subscription", p.task, p.signal, p.after, p.started))) fresh.push(p);
				if (fresh.length > 0) {
					const headlines = fresh.flatMap((p) => (p.report ? [p.report] : []));
					const notice: Notice = {
						requestId, content: `[watch] ${message(fresh)}`, source: "watch",
						label: `${fresh.length} dispatched task${fresh.length === 1 ? "" : "s"} changed`,
						...(headlines.length ? { watch: headlines } : {}),
					};
					await admitNotice(tx, root, root.id, notice);
					for (const p of fresh) await tell(tx, p.task, p.signal, { seenAt: p.seenAt, via: "subscription", requestId, ...(p.started !== undefined ? { started: p.started } : {}) });
					log.info("subscription_watch_told", { count: fresh.length, seq: last });
				}
				for (const p of ready) if (d.pending[p.task]?.seq === p.seq) delete d.pending[p.task];
				d.notified = at;
			}, BG);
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

/** What the runner said happened, when Org cannot be read. */
function fromOutcome(event: RunEvent, tracked: Tracked): Observed {
	const title = event.title ?? tracked.title;
	const signal = event.kind === "status"
		? (event.status === "blocked" ? "blocked" : "PROG")
		: ({ eval: "EVAL", done: "DONE", hold: "HOLD", ask: "asks", parked: "asks", retry: "AUTO", handoff: "PROG", stopped: "stopped" } as Record<string, string>)[event.outcome ?? ""]
			?? (event.state === "HOLD" ? "HOLD" : event.state === "EVAL" ? "asks" : tracked.signal);
	return { signal, title, ...(tracked.file ? { file: tracked.file } : {}), seen: { state: signal === "asks" ? "EVAL" : signal === "blocked" ? "PROG" : signal, missing: false, ...(signal === "asks" ? { asked: true } : {}), ...(signal === "blocked" ? { agent: "blocked" } : {}), ...(tracked.file ? { file: tracked.file } : {}) } };
}
