// Follow the tasks June queued, or any the user asks her to: a durable background task per heading checks Org and
// Herdr on a timer, without a model call, and tells June only when something changed that the user would want to hear,
// or when a progress update the user asked for is due.
import { defineDoc, defineTask, type Tx } from "@earendil-works/pi-durable";
import { admitNotice, clankerNote, clankerSaid, type Notice } from "../notify.ts";
import { appendParity, RUN_SIGNALS, runGoingOn, type SubscriptionMode, tell, toldSince } from "../run-news.ts";
import type { Herdr } from "./herdr.ts";
import { type Org, underAgentReview } from "./org.ts";
import { taskState } from "../task-states.ts";
import { User, user } from "../user.ts";

export type FollowInput = {
	/** The heading's Org ID, or for a heading without one, a key made from `file` and `title`. */
	id: string;
	title: string;
	host: string;
	queuedAt: number;
	request?: string;
	/** Set for a heading without an ID: it is found by `title` in this file. */
	file?: string;
	/** Asked for by the user rather than queued by June. */
	adopted?: boolean;
	/** Ask June for a progress update this often while the task is in WORK, until `updatesUntil`. */
	everyMs?: number;
	updatesUntil?: number;
	/** Org IDs of the prerequisites from `:DEPENDS:`; the dispatcher holds the task in AUTO until each is DONE. */
	depends?: string[];
};
/**
 * `reported` is when June was last asked for a progress update; `waited` is when the task was last seen waiting on a
 * prerequisite; `since` is when the follow first saw `last` (absent in checkpoints from before it was kept).
 * `launched` says the follow has seen the task at WORK, LOOK or DONE, so its news has a dispatcher run behind it. `deferred` is a
 * run-state change left to the subscriptions, and when the follow first saw it.
 */
type FollowState = { phase: "watch"; due: number; checks: number; last: string; reported?: number; missing?: boolean; waited?: number; since?: number; launched?: true; deferred?: { signal: string; at: number } };

/**
 * How long a follow leaves a running dispatcher run's change to the subscriptions before telling it itself: the run's
 * end reaches the log within seconds of `org-dispatch finish`, and a change made by hand at the next minute's pass.
 */
export const DEFER_MS = 3 * 60_000;

/** How the follow shares run-state news with the run-log subscriptions (src/subscriptions.ts). */
export type FollowSubscriptions = {
	mode: SubscriptionMode;
	/** The host whose run log the subscriptions read. */
	host: string;
	/** The shadow-mode parity record. */
	parity?: string;
	/** Another host whose run log reaches the subscriptions over the runner channel, so its parity lines count. */
	carried?: (host: string) => boolean;
};

/** Org ID → follow task, so a task is followed once however often it is queued or replayed. */
export const Follows = defineDoc<{ ids: Record<string, number> }>({
	kind: "june.follows",
	version: 1,
	checkpointWhen: () => false,
	scope: "session",
	initial: () => ({ ids: {} }),
});

/** A task June follows that is still going, for clients: its Org ID (or file and title key), title and the last signal her check saw. */
export type Followed = { id: string; title: string; signal: string };

/**
 * The tasks June follows that are still going: the "watching" activity clients show, and what they name. `signal` is
 * the follow's last: AUTO, waiting (on a prerequisite), scheduled (held until its SCHEDULED start), stalled (not launched), WORK, blocked (its agent waits for a
 * person), HOLD, or another Org state.
 */
export async function listFollowing(tx: Tx): Promise<Followed[]> {
	const out: Followed[] = [];
	for (const task of Object.values((await tx.doc(Follows)).ids)) {
		const record = (await tx.task(task as never)) as { input: FollowInput; state: { status: string; checkpoint?: FollowState } } | undefined;
		if (record !== undefined && record.state.status !== "terminal") out.push({ id: record.input.id, title: record.input.title, signal: taskState(record.state.checkpoint?.last ?? "AUTO") });
	}
	return out;
}

export type Observation = {
	state: string | undefined;
	missing: boolean;
	/** The agent's Herdr status, when the heading links a session on its host. */
	agent?: string;
	file?: string;
	/** The worker's exact line from the task's own HEADLINE property. */
	headline?: string;
	worker?: { agent: string; session: string };
	/** Still AUTO behind a prerequisite that is not DONE. */
	waiting?: boolean;
	/** At LOOK with a question or a problem for the user (ASKED). */
	asked?: boolean;
	/** At LOOK under a standing agent review the dispatcher is running (REVIEW agent), not yet the user's. */
	reviewing?: boolean;
	/** The task's SCHEDULED start, before which the dispatcher holds it in AUTO. */
	scheduledAt?: number;
};

export type FollowOptions = {
	readonly intervalMs: number;
	/** A task still AUTO this long after queueing has not launched: the dispatcher settles for two minutes. */
	readonly launchMs: number;
	/** Stop following after this long, so an abandoned task does not keep a timer forever. */
	readonly maxMs: number;
	/** What org_follow_task counts as a minute; tests shorten it. */
	readonly minuteMs?: number;
	/** How long a change left to the subscriptions waits before the follow tells it (DEFER_MS); tests shorten it. */
	readonly deferMs?: number;
};

export const FOLLOW_DEFAULTS: FollowOptions = { intervalMs: 60_000, launchMs: 7 * 60_000, maxMs: 7 * 24 * 3600_000 };

/**
 * What to say for `seen`, given the last signal: undefined while nothing worth reporting changed. `signal` is
 * remembered, so each transition is reported once; a return to work resets it, so a later HOLD is reported again.
 */
export function decide(input: FollowInput, seen: Observation, last: string, now: number, options: FollowOptions, waited = 0) {
	const where = seen.file ? ` (${seen.file})` : "";
	const name = `the task «${input.title}»${where} you ${input.adopted ? "are following" : "queued"}`;
	const Name = name[0]!.toUpperCase() + name.slice(1);
	if (seen.missing) return { signal: "missing", done: true, say: `${Name} is no longer in Org; it was moved, archived, or deleted. You are no longer following it.` };
	// A task scheduled ahead is followed from its start, not from when it was queued.
	const scheduled = seen.scheduledAt !== undefined && seen.scheduledAt > input.queuedAt ? seen.scheduledAt : undefined;
	if (now - Math.max(input.queuedAt, scheduled ?? 0) > options.maxMs) {
		// A plan's later tasks can outlast a follow; say so rather than go quiet on them.
		const say = input.depends?.length
			? `You stopped following ${name} after ${Math.round(options.maxMs / 86_400_000)} days; it is still ${seen.state ?? "without a state"}${seen.waiting ? ", waiting on a prerequisite" : ""}. Tell ${user()} in a line, and follow it again with org_follow_task if they want.`
			: undefined;
		return { signal: "expired", done: true, say };
	}
	switch (seen.state) {
		case "LOOK":
			if (seen.asked)
				return { signal: "asks", done: false, say: `${Name} is at LOOK with a question or a problem for ${user()}. Read what its LOGBOOK says with org_read_task and pass it on in a line or two, with what happens if they resume it without answering.` };
			// The dispatcher runs the review and returns any fixes; the outcome is reported when it lands.
			if (seen.reviewing) return { signal: "reviewing", done: false, say: undefined };
		// falls through
		case "DONE":
			return {
				signal: seen.state,
				done: true,
				say: `${Name} is now ${seen.state}. Read it with org_read_task, including its outcome and verification evidence.${seen.state === "LOOK" ? ` If it has REVIEW_PHASE or REVIEW_PARENT, read the development-review skill and coordinate its next exact-revision handoff with org_review_task, never general completion or resume; when its REVIEW is agent, the dispatcher runs that loop, so only report the agent verdict and any human checks left. Otherwise, if you created it, the request is satisfied, and no decision or review from ${user()} remains, use org_complete_task to mark it DONE before reporting. Leave any remaining human review at LOOK and name the specific checks.` : ""} Tell ${user()} what came of it in a line or two. This ends your follow of it, timed updates included.`,
			};
		case "HOLD":
			// HOLD waits on something outside; there is nothing for the user to do yet.
			return { signal: "HOLD", done: false, say: `${Name} is on HOLD, waiting on something outside. Read what its LOGBOOK says with org_read_task and tell ${user()} in a line what it waits for; they need do nothing yet.` };
		case "TODO":
			// The user took it back; nothing to report.
			return { signal: "TODO", done: true, say: undefined };
		case "AUTO": {
			// Waiting on a prerequisite is the plan working; the launch clock starts once the last one is DONE.
			if (seen.waiting) return { signal: "waiting", done: false, say: undefined };
			// Before SCHEDULED the dispatcher holds it on purpose; the launch clock starts then.
			if (scheduled !== undefined && now < scheduled) return { signal: "scheduled", done: false, say: undefined };
			const since = Math.max(input.queuedAt, waited, scheduled ?? 0);
			const after = waited > Math.max(input.queuedAt, scheduled ?? 0) ? "its prerequisites finished" : scheduled !== undefined ? "its scheduled start" : "queueing";
			if (now - since > options.launchMs && last !== "stalled")
				return { signal: "stalled", done: false, say: `${Name} has not launched ${Math.round((now - since) / 60_000)} minutes after ${after}. Check org_dispatch_scan and tell the user what is holding it.` };
			return { signal: last === "stalled" ? "stalled" : "AUTO", done: false, say: undefined };
		}
		case "WORK":
			if (seen.agent === "blocked")
				return { signal: "blocked", done: false, say: `The agent working on ${name} is blocked, waiting for a person. Read its output with herdr_read_agent and tell the user what it is asking.` };
			return { signal: "WORK", done: false, say: undefined };
		default:
			return { signal: seen.state ?? "none", done: false, say: undefined };
	}
}

/** Whether a check with nothing else to say, `signal` being the task's, is due the progress update the user asked for. */
export function progressDue(input: FollowInput, signal: string, reported: number, now: number): boolean {
	if (!input.everyMs || signal !== "WORK") return false;
	return now - reported >= input.everyMs && now <= (input.updatesUntil ?? Number.POSITIVE_INFINITY);
}

/**
 * Ask for a progress update, naming the terminal the agent is in as the update falls due: the dispatcher moves a session
 * to a new one when its account runs out, and June would otherwise read the one she remembers.
 */
async function progress(herdr: Herdr, input: FollowInput, seen: Observation | undefined): Promise<string> {
	const where = seen?.file ? ` (${seen.file})` : "";
	const session = seen?.worker?.session;
	const now = await herdr.current(input.host, { ...(input.file === undefined ? { task: input.id } : {}), ...(session ? { session } : {}) }).catch(() => []);
	const agent = now.length > 0
		? `Its agent, looked up just now on ${input.host}: ${now.map((t) => `${t.terminal} (${t.status})`).join(", ")}. Read it there with herdr_read_agent, sending it nothing`
		: `Its agent's terminal was not found on ${input.host} just now; the dispatcher may be moving it. Find it with herdr_list_agents, not from memory, and read it with herdr_read_agent, sending it nothing`;
	return `Time for the regular update ${user()} asked for on the task «${input.title}»${where}. ${agent}, and tell ${user()} in a line or two what it is doing now and what is left. If you cannot find it, say that rather than calling it paused.`;
}

/** Recorded when a follow ends, so `watch` knows which dispatch run it already reported. Legacy tasks have `null`. */
export type FollowResult = { endedAt: number; signal: string } | null;

/** What a follow says of a change: the notice June gets, built the same way whichever path sends it. */
export function followNotice(input: FollowInput, seen: Observation, signal: string, say: string, requestId: string, update = false): Notice {
	const news = !update && ["DONE", "LOOK", "asks", "HOLD"].includes(signal) && seen.headline !== undefined
		? { title: input.title, signal: signal === "asks" ? "LOOK" : signal, headline: seen.headline, ...seen.worker }
		: undefined;
	const workerLine = news ? `\nAgent's report${news.agent ? ` (${news.agent})` : ""}: ${news.headline}` : "";
	return { requestId, content: `[follow] ${say}${news ? clankerSaid(news) + clankerNote() : ""}`, source: "follow", label: `${say}${workerLine}`, ...(news ? { follow: news } : {}) };
}

/**
 * Read a followed task's Org state and its agent. With `agent` given, the run-log subscriptions already know the
 * worker's state, and hc is not asked.
 */
export async function observeFollowed(org: Org, herdr: Herdr, input: FollowInput, agentKnown?: string): Promise<Observation> {
	const task = input.file !== undefined ? await org.byHeading(input.file, input.title) : await org.byId(input.id);
	if (task === undefined) return { state: undefined, missing: true };
	const session = task.herdrSessions.filter((s) => s.host === input.host).at(-1);
	let agent: string | undefined;
	if (task.state === "WORK" && agentKnown !== undefined) agent = agentKnown;
	else if (task.state === "WORK" && session) {
		// The session's label finds its terminal. An unreachable host only means no signal this time.
		const terminal = await herdr.session(input.host, session.session).catch(() => undefined);
		if (terminal?.state === "live") agent = terminal.status?.state ?? "unknown";
	}
	let waiting = false;
	if (task.state === "AUTO" && input.depends?.length) {
		// A prerequisite no longer in live Org but in an archive was archived, which happens only after DONE. One in the
		// trash, or gone, holds the task as the dispatcher does ("missing ID").
		for (const id of input.depends) {
			const prerequisite = await org.byId(id);
			if (prerequisite !== undefined ? prerequisite.state !== "DONE" : !(await org.grep(`^\\s*:ID:\\s+${id}\\s*$`, { fixed: false, limit: 1, archives: true })).length)
				waiting = true;
		}
	}
	const worker = task.herdrSessions.filter((s) => s.host === input.host).at(-1);
	// A standing review whose reviewer could not go on (ASKED) is the user's, not the agents'.
	const stuck = task.state === "LOOK" && task.reviewPhase === "review" && task.reviewId !== undefined && underAgentReview(task)
		? (await org.byId(task.reviewId).catch(() => undefined))?.asked === true
		: false;
	return {
		state: task.state, missing: false, file: task.file,
		...(agent ? { agent } : {}), ...(waiting ? { waiting } : {}),
		...(task.state === "LOOK" && (task.asked || stuck) ? { asked: true } : {}),
		...(task.state === "LOOK" && !task.asked && !stuck && underAgentReview(task) ? { reviewing: true } : {}),
		...(task.headline !== undefined ? { headline: task.headline } : {}),
		...(task.scheduledAt !== undefined ? { scheduledAt: task.scheduledAt } : {}),
		...(worker ? { worker: { agent: worker.agent, session: worker.session } } : {}),
	};
}

export function createFollowTask(org: Org, herdr: Herdr, options: FollowOptions = FOLLOW_DEFAULTS, subscriptions?: FollowSubscriptions) {
	return defineTask<FollowInput, FollowState, FollowResult>({
		name: "june.follow",
		version: 1,
		initial: (input) => ({ phase: "watch", due: input.queuedAt + options.intervalMs, checks: 0, last: "AUTO" }),
		phases: {
			watch: async (task, runtime, context) => {
				const { due, checks } = task.state.checkpoint;
				const last = taskState(task.state.checkpoint.last);
				// The due time is in the checkpoint, so a restart keeps the schedule instead of starting it over.
				if (runtime.now() < due) return runtime.sleepUntil(due, task.state.checkpoint, context);
				let superseded = false;
				const mode = subscriptions?.mode ?? "off";
				// A dispatcher run the subscriptions read from this host's run log brings its own news (subscription mode on),
				// and its worker's state, so hc is not asked; shadow mode only notes which news that would be.
				const subscribed = mode !== "off" && task.input.file === undefined && task.input.host === subscriptions?.host;
				let going: Awaited<ReturnType<typeof runGoingOn>>;
				await runtime.commit(async (tx) => {
					const doc = await tx.doc(Follows);
					superseded = doc.ids[task.input.id] !== Number(task.id);
					if (!superseded && subscribed) going = await runGoingOn(tx, task.input.id, task.input.host, runtime.now());
					return superseded ? { status: "terminal", outcome: { status: "completed", result: null } } : undefined;
				}, context);
				if (superseded) return;
				const agentKnown = mode === "on" && going ? (going.signal === "blocked" ? "blocked" : "working") : undefined;
				// A change is dated from when the follow looked, not from when reading Org finished: another path may tell the
				// next change meanwhile, and dating it later would take that telling for an earlier one and tell it again.
				const looked = runtime.now();
				const seen = await observeFollowed(org, herdr, task.input, agentKnown).catch((error: Error) => {
					runtime.report(error);
					return undefined;
				});
				const now = runtime.now();
				const missing = seen?.missing ?? false;
				// A save can briefly hide the heading. Confirm on the next poll before ending the follow.
				const waited = seen?.waiting ? now : task.state.checkpoint.waited;
				const next = seen === undefined || (missing && !task.state.checkpoint.missing) ? undefined : decide(task.input, seen, last, now, options, waited);
				const reported = task.state.checkpoint.reported ?? task.input.queuedAt;
				const changed = next?.say !== undefined && next.signal !== last;
				const update = !changed && next !== undefined && progressDue(task.input, next.signal, reported, now);
				const say = changed ? next.say : update ? await progress(herdr, task.input, seen) : undefined;
				const notice: Notice | undefined =
					say !== undefined
						? followNotice(task.input, seen!, next!.signal, say, `follow:${task.input.request ?? task.input.id}:${update ? "progress" : next!.signal}:${checks}`, update)
						: undefined;
				// A run-state change is told once, by whichever of the follow, watch and subscriptions comes first.
				const runNews = changed && RUN_SIGNALS.has(next!.signal) ? next!.signal : undefined;
				// A dispatcher run passes through WORK and ends at LOOK or DONE; HOLD straight from AUTO is a person pausing it.
				const launched = task.state.checkpoint.launched === true || (seen !== undefined && !seen.missing && ["WORK", "LOOK", "DONE"].includes(seen.state ?? ""));
				const deferred = task.state.checkpoint.deferred;
				const lastSince = task.state.checkpoint.since ?? task.input.queuedAt;
				const since = next !== undefined && next.signal !== last ? looked : lastSince;
				// Wake for the next update on time rather than up to a check late.
				const nextUpdate = (update ? now : reported) + (task.input.everyMs ?? Number.POSITIVE_INFINITY);
				const nextDue = nextUpdate > now ? Math.min(now + options.intervalMs, nextUpdate) : now + options.intervalMs;
				// One commit admits the notice and moves the checkpoint on, so a rerun after a crash admits it once.
				const root = notice !== undefined ? (await runtime.conversation(runtime.conversationId, context))! : undefined;
				let admitted = false;
				await runtime.commit(async (tx) => {
					admitted = false;
					const told = runNews !== undefined ? await toldSince(tx, "follow", task.input.id, runNews, lastSince) : undefined;
					// With the subscriptions on, a running dispatcher run's news is theirs. Until another path has told it, the
					// follow neither moves on past it nor ends, and tells it itself after DEFER_MS, so a late or missing log
					// event, or a rollback to off meanwhile, loses nothing.
					const since0 = deferred !== undefined && deferred.signal === runNews ? deferred.at : now;
					const theirs = runNews !== undefined && mode === "on" && going !== undefined && told === undefined && now - since0 < (options.deferMs ?? DEFER_MS);
					if (theirs)
						return { status: "running", checkpoint: { ...task.state.checkpoint, due: now + options.intervalMs, checks: checks + 1, ...(launched ? { launched: true as const } : {}), deferred: { signal: runNews!, at: since0 } } };
					if (notice !== undefined && told === undefined) {
						await admitNotice(tx, root!, runtime.conversationId, notice);
						admitted = true;
						if (runNews !== undefined) await tell(tx, task.input.id, runNews, { seenAt: now, via: "follow", requestId: notice.requestId });
					}
					return next?.done
						? { status: "terminal", outcome: { status: "completed", result: { endedAt: now, signal: next.signal } } }
						: { status: "running", checkpoint: { phase: "watch", due: nextDue, checks: checks + 1, last: next?.signal ?? last, reported: update ? now : reported, missing, since, ...(waited !== undefined ? { waited } : {}), ...(launched ? { launched: true as const } : {}) } };
				}, context);
				// Covered: the follow saw the dispatcher launch the task, so the run log should have the change too.
				if (admitted && runNews !== undefined && mode === "shadow" && subscriptions?.parity)
					appendParity(subscriptions.parity, { path: "legacy", via: "follow", host: task.input.host, task: task.input.id, signal: runNews, seenAt: now, requestId: notice!.requestId, subscribed: subscribed || (subscriptions.carried?.(task.input.host) ?? false), covered: launched });
			},
		},
		abort: (_task, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
	});
}

export type FollowTask = ReturnType<typeof createFollowTask>;

/**
 * The daemon's way to the follow task, filled in by the dispatch extension that defines it, for the user's watch star
 * on a task's sheet (src/daemon.ts "watch").
 */
export type Watcher = { follow?: (tx: Tx, input: FollowInput, conversationId: number) => Promise<number> };

/** The durable task following the task with this ID, still going or not; undefined when June never followed it. */
export async function followOf(tx: Tx, id: string): Promise<number | undefined> {
	return (await tx.doc(Follows)).ids[id];
}

/** One follow per queue request. Resuming replaces a previous run's watcher, even after it ended. */
export async function follow(tx: Tx, task: FollowTask, input: FollowInput, conversationId: number): Promise<number> {
	const doc = await tx.doc(Follows);
	const known = doc.ids[input.id];
	if (known !== undefined) {
		const previous = await tx.task(known as never);
		// This document only records june.follow tasks, whose input is FollowInput.
		if (previous && (previous.input as FollowInput).request === input.request) return known;
	}
	const id = await tx.createTask(task, input, { ownership: { kind: "conversation" }, background: true, conversationId: conversationId as never });
	doc.ids[input.id] = Number(id);
	return doc.ids[input.id]!;
}
