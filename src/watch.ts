// June's watch over dispatched work she did not start: every minute, without a model call, it reads org-dispatch's run
// records on each dispatch host, checks each live run's Org state and agent, and remembers the last signal per run in a
// small ledger. When a run reaches LOOK, HOLD, or DONE, or its agent is blocked, the change waits in the ledger until the
// user's waking hours and at least `gapMinutes` since her last such notice, then all pending changes reach June as one
// [watch] input, which she turns into a short message. Tasks she queued herself are left to their follow tasks.
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as BG } from "@earendil-works/chord/context";
import type { Conversation, Harness, RegistrySnapshot, TaskId } from "@earendil-works/pi-durable";
import type { Logger } from "./runtime.ts";
import type { Config } from "./config.ts";
import { within } from "./heartbeat.ts";
import { admitNotice, clankerNote, clankerSaid, holdsNights, type Notice, type WorkerHeadline } from "./notify.ts";
import { appendParity, type SubscriptionMode, tell, toldSince } from "./run-news.ts";
import { Follows } from "./tools/follow.ts";
import type { Herdr, Run } from "./tools/herdr.ts";
import { minute, type Org, underAgentReview } from "./tools/org.ts";
import { taskState } from "./task-states.ts";
import { user } from "./user.ts";

/** One run as org-dispatch records it in ~/.local/state/org-dispatch/<id>.json. */
/** A dispatcher receipt. terminal is the hc address of its worker; pane is a receipt from before herdr-core. */
export type DispatchRun = { id: string; heading?: string; file?: string; status?: string; started?: number; terminal?: string; pane?: string };

/**
 * `missed` marks one look that could not find the task, which only a second look in a row confirms. `followed` marks a
 * run June's follow task already owns, so `watch` stays quiet even after the follow ends. `since` is when the watch first
 * saw `signal`, and `after`, on pending news, when it first saw the state before it: another path's telling of the same
 * change is one made since then (src/run-news.ts).
 */
type Seen = { signal: string; title: string; host: string; file?: string; headlineAt?: number; report?: WorkerHeadline; missed?: true; followed?: true; since?: number; after?: number };
/** `hosts` have had a first look, which only learns what is there. */
type Ledger = { runs: Record<string, Seen>; pending: Record<string, Seen>; notified: number; hosts: string[] };

/** Signals worth telling the user about; any other signal clears a pending one. */
const NEWS = new Set(["LOOK", "asks", "HOLD", "DONE", "blocked"]);
/** Once a finished run shows one of these, it has nothing more to say until it is run again. */
// A LOOK under a standing agent review ("reviewing") is not settled: its news is the review's outcome.
const SETTLED = new Set(["LOOK", "asks", "HOLD", "DONE", "TODO", "missing"]);

const STATE_DIR = ".local/state/org-dispatch";

export function createWatch(options: {
	config: Config["watch"];
	hosts: readonly string[];
	/** The local host, whose run records are read directly; others go over SSH. */
	host: string;
	ssh: Readonly<Record<string, { ssh?: string }>>;
	/** From the rhythm's wake until its quiet. */
	window: { start: string; end: string };
	org: Pick<Org, "byId">;
	registry: { snapshot(): RegistrySnapshot };
	herdr: Pick<Herdr, "status">;
	run: Run;
	state: string;
	log: Logger;
	/** With mode on, the local host's run-state news comes from its run log (src/subscriptions.ts) after one last look. */
	subscriptions?: { mode: SubscriptionMode; host: string; parity?: string; carried?: (host: string) => boolean };
	/** Tests run the clock, the loop, and the local run records. */
	now?: () => Date;
	tickMs?: number;
	home?: string;
}): { start(harness: Harness, root: Conversation): () => Promise<void> } {
	const { config, log } = options;
	const now = options.now ?? (() => new Date());
	const file = join(options.state, "watch.json");
	const load = (): Ledger | undefined => {
		try {
			return JSON.parse(readFileSync(file, "utf8"), (key, value) => (key === "signal" ? taskState(value) : value)) as Ledger;
		} catch {
			return undefined;
		}
	};
	const save = (ledger: Ledger) => {
		mkdirSync(options.state, { recursive: true });
		// Whole or not at all: a half-written ledger reads as none, and the watch would learn every run again.
		const temp = `${file}.${process.pid}.tmp`;
		writeFileSync(temp, `${JSON.stringify(ledger)}\n`);
		renameSync(temp, file);
	};

	/** Every run record on `host`, or undefined when it cannot be reached, such as a laptop asleep. */
	const runs = async (host: string): Promise<DispatchRun[] | undefined> => {
		if (host === options.host) {
			const dir = join(options.home ?? homedir(), STATE_DIR);
			let names: string[];
			try {
				names = readdirSync(dir).filter((name) => name.endsWith(".json"));
			} catch {
				return [];
			}
			return names.flatMap((name) => parse(readFileSync(join(dir, name), "utf8")));
		}
		const argv = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", options.ssh[host]?.ssh ?? host, `for f in ~/${STATE_DIR}/*.json; do [ -f "$f" ] && cat "$f" && echo; done`];
		const out = await options.run(argv, 15_000).catch((error: Error) => {
			log.debug("watch_host_unreachable", { host, error: error.message });
			return undefined;
		});
		return out?.split("\n").flatMap(parse);
	};

	/** Where the run stands now: its Org state, or "blocked" while its agent waits for a person. */
	const observe = async (host: string, run: DispatchRun, last?: Seen): Promise<Omit<Seen, "host">> => {
		const task = await options.org.byId(run.id);
		const title = task?.title ?? run.heading ?? run.id;
		// Remember consumed stamps even if the property is cleared or a task temporarily disappears.
		const headlineAt = Math.max(task?.headlineAt ?? 0, last?.headlineAt ?? 0);
		if (task === undefined) return { signal: "missing", title, ...(headlineAt > 0 ? { headlineAt } : {}) };
		let signal = task.state ?? "none";
		if (task.asked && (signal === "LOOK" || signal === "HOLD")) signal = "asks";
		else if (signal === "LOOK" && underAgentReview(task)) signal = "reviewing";
		if (signal === "PROG" && run.status !== "finished" && run.terminal) {
			const status = await options.herdr.status(host, run.terminal).catch(() => undefined);
			if (status === "blocked") signal = "blocked";
		}
		// A state-bound stamp must belong to this run and be newer than the last observation. Org logs it to the minute.
		const fresh = task.headline !== undefined && task.headlineAt !== undefined && run.started !== undefined
			&& task.headlineAt >= minute(run.started) && task.headlineAt > (last?.headlineAt ?? 0)
			&& ["LOOK", "asks", "HOLD", "DONE"].includes(signal);
		const worker = task.herdrSessions.filter((session) => session.host === host).at(-1);
		return {
			signal, title, file: task.file,
			...(headlineAt > 0 ? { headlineAt } : {}),
			...(fresh ? { report: { title, signal: signal === "asks" ? "LOOK" : signal, headline: task.headline!, ...(worker ? { agent: worker.agent, session: worker.session } : {}) } } : {}),
		};
	};

	// A save can leave an Org file empty or absent for an instant, so one look that cannot find a task keeps what was
	// last seen; only a second look in a row makes it missing. Otherwise its news would come again when it reappears.
	const confirm = (observed: Omit<Seen, "host">, last: Seen | undefined, host: string): Seen =>
		observed.signal === "missing" && last !== undefined && last.signal !== "missing" && !last.missed
			? { ...last, missed: true, host }
			: { ...observed, host, ...(last?.followed ? { followed: true as const } : {}) };

	const subscribed = options.subscriptions?.mode === "on" ? options.subscriptions.host : undefined;
	const start = (harness: Harness, root: Conversation) => {
		let busy = false;
		let inFlight: Promise<void> | undefined;
		// The first poll still looks at a host the subscriptions own, so nothing that changed before they took over is lost.
		let looked = false;
		const tick = async () => {
			busy = true;
			try {
				const at = now();
				const skip = looked ? subscribed : undefined;
				looked = true;
				const ledger: Ledger = { runs: {}, pending: {}, notified: 0, hosts: [], ...load() };
				const live = new Set<string>();
				// June's own follows report her tasks; a run she follows is recorded here but never raised, even if the
				// follow already reached its terminal state before this poll ran.
				const { activeFollowed, finishedFollows } = await harness.commit(async (tx) => {
					const ids = (await tx.doc(Follows)).ids;
					const active = new Set<string>();
					const finished = new Map<string, { endedAt: number; signal: string }>();
					for (const [id, task] of Object.entries(ids)) {
						// SAFETY: Follows stores numeric task creation IDs; this restores their erased TaskId brand.
						const record = await tx.task(task as unknown as TaskId);
						if (record === undefined) continue;
						if (record.state.status !== "terminal") {
							active.add(id);
						} else if (record.state.outcome.status === "completed" && record.state.outcome.result && typeof record.state.outcome.result === "object") {
							const res = record.state.outcome.result as { endedAt?: unknown; signal?: unknown };
							if (typeof res.endedAt === "number" && typeof res.signal === "string") finished.set(id, { endedAt: res.endedAt, signal: res.signal });
						}
					}
					return { activeFollowed: active, finishedFollows: finished };
				}, BG);
				const ownedByFollow = (id: string, started: number | undefined, last?: Seen): boolean => {
					if (last?.followed || activeFollowed.has(id)) return true;
					const done = finishedFollows.get(id);
					if (!done || done.signal === "TODO" || done.signal === "expired") return false;
					// org-dispatch records `started` in epoch seconds; a follow that ended at or after this run started covered it.
					return started !== undefined && started > 0 && started * 1000 <= done.endedAt;
				};
				for (const host of options.hosts) {
					const found = host === skip ? undefined : await runs(host);
					// An unreachable host keeps what is known of it, so its runs are not news when it is back.
					if (found === undefined) {
						for (const key of Object.keys(ledger.runs)) if (key.startsWith(`${host}:`)) live.add(key);
						continue;
					}
					const first = !ledger.hosts.includes(host);
					for (const run of found) {
						const key = `${host}:${run.id}:${run.started ?? 0}`;
						live.add(key);
						const last = ledger.runs[key];
						const owned = ownedByFollow(run.id, run.started, last);
						if (owned) delete ledger.pending[key];
						if (last !== undefined && run.status === "finished" && SETTLED.has(last.signal)) {
							if (owned && !last.followed) ledger.runs[key] = { ...last, followed: true };
							continue;
						}
						const seen = since(confirm(await observe(host, run, last), last, host), last, at, run.started);
						ledger.runs[key] = owned ? { ...seen, followed: true } : seen;
						if (seen.signal === last?.signal) continue;
						// The first look at a host only learns what is there; it raises nothing.
						if (first || owned) continue;
						if (NEWS.has(seen.signal)) ledger.pending[key] = seen;
						else delete ledger.pending[key];
					}
					// org-dispatch drops a run's record once its task leaves PROG, often between two looks; a run whose
					// record is gone gets one last look at its Org state before it is forgotten.
					for (const [key, last] of Object.entries(ledger.runs)) {
						if (first || live.has(key) || !key.startsWith(`${host}:`) || SETTLED.has(last.signal)) continue;
						const [, id, started] = key.split(":");
						if (ownedByFollow(id!, Number(started), last)) {
							delete ledger.pending[key];
							continue;
						}
						const seen = since(confirm(await observe(host, { id: id!, heading: last.title, status: "finished", started: Number(started) }, last), last, host), last, at, Number(started));
						// Not found this once: keep it for one more look.
						if (seen.missed) {
							ledger.runs[key] = seen;
							live.add(key);
							continue;
						}
						if (seen.signal !== last.signal && NEWS.has(seen.signal)) ledger.pending[key] = seen;
					}
					if (first) ledger.hosts.push(host);
				}
				for (const key of Object.keys(ledger.runs)) if (!live.has(key)) delete ledger.runs[key];

				const pending = Object.values(ledger.pending);
				// With the night hold on, news reaches June at any hour and only her messages wait for the morning.
				const due = pending.length > 0 && (within(at, options.window) || holdsNights(root.id)) && at.getTime() - ledger.notified >= config.gapMinutes * 60_000;
				if (!due) return save(ledger);
				// A queued state report stays as before. Its optional quote must still be current at admission.
				const ready = await Promise.all(Object.entries(ledger.pending).map(async ([key, seen]): Promise<Seen> => {
					if (!seen.report) return seen;
					const id = key.split(":")[1]!;
					const task = await options.org.byId(id).catch(() => undefined);
					const restarted = Object.keys(ledger.runs).some((key) => {
						const [, taskId, started] = key.split(":");
						return taskId === id && minute(Number(started)) > (seen.headlineAt ?? 0);
					});
					if (!restarted && task?.headline === seen.report.headline && task?.headlineAt === seen.headlineAt && task?.state === seen.signal) return seen;
					const { report: _report, ...plain } = seen;
					return plain;
				}));
				const requestId = `watch:${at.getTime()}`;
				const keys = Object.keys(ledger.pending);
				// The ledger first: a crash after it loses one notice; one before it would repeat it.
				save({ ...ledger, pending: {}, notified: at.getTime() });
				let told: Seen[] = [];
				await root.commit(async (tx) => {
					// A change the follow or the run-log subscriptions already told is left out.
					const fresh: Seen[] = [];
					for (const [i, seen] of ready.entries()) {
						const id = keys[i]!.split(":")[1]!;
						if (!(await toldSince(tx, "watch", id, seen.signal, seen.after ?? 0, startedOf(keys[i]!)))) fresh.push(seen);
					}
					told = fresh;
					if (fresh.length === 0) return;
					const headlines = fresh.flatMap((seen) => seen.report ? [seen.report] : []);
					const notice: Notice = {
						requestId, content: `[watch] ${message(fresh)}`, source: "watch",
						label: `${fresh.length} dispatched task${fresh.length === 1 ? "" : "s"} changed`,
						...(headlines.length ? { watch: headlines } : {}),
					};
					await admitNotice(tx, root, root.id, notice);
					for (const [i, seen] of ready.entries())
						if (fresh.includes(seen)) await tell(tx, keys[i]!.split(":")[1]!, seen.signal, { seenAt: seen.since ?? at.getTime(), via: "watch", requestId, ...(startedOf(keys[i]!) !== undefined ? { started: startedOf(keys[i]!) } : {}) });
				}, BG);
				if (told.length === 0) return log.info("watch_already_told", { count: pending.length });
				log.info("watch_notified", { count: told.length });
				const sub = options.subscriptions;
				if (sub?.mode === "shadow" && sub.parity)
					for (const [i, seen] of ready.entries())
						if (told.includes(seen))
							appendParity(sub.parity, { path: "legacy", via: "watch", host: seen.host, task: keys[i]!.split(":")[1]!, signal: seen.signal, seenAt: seen.since ?? at.getTime(), requestId, subscribed: seen.host === sub.host || (sub.carried?.(seen.host) ?? false), covered: true });
			} finally {
				busy = false;
			}
		};
		const timer = setInterval(() => {
			if (busy) return;
			inFlight = tick().catch((error) => log.warn("watch_failed", { error: (error as Error).message }));
		}, options.tickMs ?? 60_000);
		return async () => {
			clearInterval(timer);
			// A poll can still save its ledger or admit a notice after an awaited read.
			await inFlight;
		};
	};
	return { start };
}

/** The run's start in epoch ms from a ledger key, host:task:started-seconds; undefined when the receipt had none. */
function startedOf(key: string): number | undefined {
	const seconds = Number(key.split(":")[2]);
	return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : undefined;
}

/** SEEN with when the watch first saw its signal, and for a new signal, when it first saw the one before. */
function since(seen: Seen, last: Seen | undefined, at: Date, started: number | undefined): Seen {
	if (last !== undefined && seen.signal === last.signal) return last.since !== undefined ? { ...seen, since: last.since } : seen;
	return { ...seen, since: at.getTime(), after: last?.since ?? (started ?? 0) * 1000 };
}

/** A run record, or nothing for a partial or foreign file. */
function parse(text: string): DispatchRun[] {
	if (!text.trim()) return [];
	try {
		const run = JSON.parse(text) as DispatchRun;
		return typeof run?.id === "string" && /^[0-9A-Za-z-]{8,64}$/.test(run.id) ? [run] : [];
	} catch {
		return [];
	}
}

const SAY: Record<string, string> = {
	LOOK: "is now LOOK, ready for review",
	asks: "is at LOOK with a question or a problem for them in its LOGBOOK",
	HOLD: "is on HOLD, waiting on something outside; nothing for them to do yet",
	DONE: "is DONE",
	blocked: "has an agent blocked, waiting for a person",
};

export function message(pending: readonly Seen[]): string {
	const lines = pending.map((p) => `- «${p.title}»${p.file ? ` (${p.file})` : ""} on ${p.host} ${SAY[p.signal] ?? `is ${p.signal}`}.` +
		(p.report ? clankerSaid(p.report, "  ") : ""));
	return [
		`Dispatched tasks you did not queue changed since you last heard:`,
		...lines,
		`These are ${user()}'s own tasks, so leave their states alone. Read what matters with org_read_task, or herdr_read_agent for a blocked agent, then tell ${user()} in a line or two what came of each and what, if anything, needs them.`,
	].join("\n") + (pending.some((p) => p.report) ? clankerNote() : "");
}
