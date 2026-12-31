// The runner channel (Migration Step 6), the runner's side: `june host` on a runner host that is not the daemon's dials
// out to the daemon at wss://…/runner with this device's token, names its host and what it can do, and keeps the
// connection while it runs, reconnecting after sleep or a dropped network. See src/runners.ts for the daemon's side.
//
// Over it the runner answers the daemon's commands for its own tasks (OwnerCommands below, the same checks and org-edit
// commands June runs for her own host's tasks), carries its run log page by page from where the daemon's mirror ends,
// and keeps the quota snapshots the daemon pushes, asking for a fresh one on demand.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { WebSocket } from "ws";
import { type Quota, save, savedQuotas } from "./accounts.ts";
import { hostOfDestination } from "../shared/daemon-address.ts";
import { readRunLog } from "./runlog.ts";
import { readDocument } from "./document.ts";
import { readMedia } from "./media.ts";
import type { OrgCaller, OrgRequest } from "./org-authority.ts";
import { OrgEditError } from "./org-worker.ts";
import { speechWorker } from "./synthesis.ts";
import { give, given, hold, keep, recording, voiceDir } from "./voice.ts";
import type { TaskUpdate } from "./tools/dispatch.ts";
import { OWNER_OPS, RUNNER_CAPABILITIES, RUNNER_OPS, RUNNER_PROTOCOL, RunnerLost, RunnerUnavailable, WORKER_OPS, type OwnerOp, type WorkerOp } from "./runners.ts";
import type { Logger } from "./runtime.ts";
import { type Run, runProcess } from "./tools/herdr.ts";

/** One of the owner commands, run by this host's own checks; resolves with what the local tool would have returned. */
export type OwnerCommands = (op: OwnerOp, request: Record<string, unknown>) => Promise<unknown>;
/** Terminal and local run-state-only ops on this host (Layer 2: zero Org writes on runner hosts). */
export type WorkerControl = (op: WorkerOp, request: Record<string, unknown>) => Promise<unknown>;

export type RunnerLinkOptions = {
	health?: () => Promise<import("./services.ts").RunnerHealth>;
	/** The daemon's runner URL, wss://june.HOST/runner. */
	url: string;
	/** The file holding this device's token. */
	tokenFile: string;
	/** This host, which must be the device's own name. */
	host: string;
	/** Where its speech.json or pocket.json and June's voice are: ~/.local/state/june. */
	voiceDir?: string;
	log: Logger;
	/** This host's run log, carried to the daemon; none without it. */
	runLog?: string;
	/** Where quota snapshots are kept, the file `june accounts` reads on a worker host; none without it. */
	quotaFile?: string;
	/** The commands; without them the runner says it supports none. */
	commands?: OwnerCommands;
	/** Terminal/run-state-only commands for bot's single-writer Org authority (check-worker, stop-worker). */
	workerControl?: WorkerControl;
	/** Whether it answers read-media (src/media.ts) and read-document (src/document.ts) from this home's folders. */
	media?: boolean;
	version?: string;
	/** Tests shorten these. */
	retryMs?: readonly number[];
	runLogMs?: number;
	helloMs?: number;
};

export type RunnerLinkStatus = {
	url: string;
	connected: boolean;
	since?: string;
	attempts: number;
	lastError?: string;
	runLog?: { log?: string; acked: number };
	/** When the last live quota snapshot came; absent before the first, while the saved file is used marked stale. */
	quotaAt?: number;
};

export type RunnerLink = {
	status(): RunnerLinkStatus;
	/** The quota to use here: the last live snapshot, or until one comes the saved file with every row marked stale. */
	quota(): { live: boolean; at?: number; quotas: Quota[] };
	/** Ask the daemon for a fresh snapshot; rejects when the channel is down or the daemon cannot read quota. */
	refreshQuota(timeoutMs?: number): Promise<{ at: number; quotas: Quota[] }>;
	/** Send an authoritative Org read/write request to bot over the runner channel; fails closed when disconnected. */
	orgRequest(request: OrgRequest, caller?: Partial<OrgCaller>, timeoutMs?: number): Promise<unknown>;
	close(): Promise<void>;
};

const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000, 60_000];

/** The reads a runner answers itself, by command. */
const READS: Readonly<Record<string, (request: Record<string, unknown>) => unknown>> = { "read-media": (r) => readMedia(r), "read-document": (r) => readDocument(r) };

export function startRunnerLink(options: RunnerLinkOptions): RunnerLink {
	const { log, host } = options;
	const retry = options.retryMs ?? RETRY_MS;
	const state: RunnerLinkStatus = { url: options.url, connected: false, attempts: 0 };
	let ws: WebSocket | undefined;
	let closing = false;
	let timer: NodeJS.Timeout | undefined;
	let carry: NodeJS.Timeout | undefined;
	let live: { at: number; quotas: Quota[] } | undefined;
	let staleLogged = false;
	const refreshes = new Map<string, { resolve(v: { at: number; quotas: Quota[] }): void; reject(e: Error): void }>();
	const orgPending = new Map<string, { resolve(v: unknown): void; reject(e: Error): void }>();
	// The run log's position on the daemon's side, and whether a page is on its way.
	let mirror: { log?: string; seq: number } | undefined;
	let inFlight = false;
	// A page the daemon refused is sent again only after a pause, not on every tick.
	let pausedUntil = 0;
	const voiced = options.voiceDir ?? dirname(voiceDir());
	const speech = speechWorker(join(voiced, "speech.json"));
	// Kit's voice, or a desktop's own (src/pocket.ts): either speaks with the recording the daemon gives this host.
	const pocket = existsSync(join(voiced, "pocket.json"));
	const speaks = speech.enabled || pocket;
	const capabilities = RUNNER_CAPABILITIES.filter((c) =>
		c === "service-status" ? !!options.health : c === "speech" ? host === "kit" && speech.enabled : c === "voice" ? speaks : c === "cast" ? pocket : READS[c] !== undefined ? options.media === true : (WORKER_OPS as readonly string[]).includes(c) ? options.workerControl !== undefined : (OWNER_OPS as readonly string[]).includes(c) ? options.commands !== undefined : c === "run-log" ? options.runLog !== undefined : options.quotaFile !== undefined);

	const sendPage = () => {
		if (!ws || ws.readyState !== WebSocket.OPEN || mirror === undefined || inFlight || options.runLog === undefined || Date.now() < pausedUntil) return;
		let page;
		try {
			page = readRunLog(options.runLog, 0, 1);
			if (page === undefined) return;
			// Another log here than the daemon keeps: send this one from its start.
			page = readRunLog(options.runLog, page.log === mirror.log ? mirror.seq : 0, 200);
		} catch (error) {
			log.warn("runner_run_log_unreadable", { error: (error as Error).message });
			return;
		}
		if (page === undefined || (page.log === mirror.log && page.events.length === 0)) return;
		// Only this host's own events: a forwarded copy of another host's is not this runner's to carry.
		const events = page.events.filter((e) => e.host === host);
		inFlight = true;
		ws.send(JSON.stringify({ type: "run-log", log: page.log, events, last: page.last, ...(events.length === 0 ? { through: page.events.at(-1)?.seq ?? 0 } : {}) }));
		pending = { log: page.log, through: page.events.at(-1)?.seq ?? mirror.seq };
	};
	let pending: { log: string; through: number } | undefined;

	const onMessage = (data: unknown) => {
		let value: Record<string, unknown>;
		try {
			value = JSON.parse(String(data));
		} catch {
			return;
		}
		if (value.type === "welcome") {
			state.connected = true;
			state.since = new Date().toISOString();
			state.attempts = 0;
			delete state.lastError;
			const position = value.runLog as { log?: unknown; seq?: unknown } | undefined;
			mirror = { ...(typeof position?.log === "string" ? { log: position.log } : {}), seq: typeof position?.seq === "number" ? position.seq : 0 };
			state.runLog = { ...(mirror.log ? { log: mirror.log } : {}), acked: mirror.seq };
			log.info("runner_link_connected", { url: options.url, runLog: mirror.seq });
			sendPage();
		} else if (value.type === "run-log-ack") {
			inFlight = false;
			if (typeof value.log === "string" && typeof value.seq === "number" && pending) {
				// A page of other hosts' events only moves the position past them.
				mirror = { log: value.log, seq: Math.max(value.seq, pending.log === value.log ? pending.through : 0) };
				state.runLog = { log: value.log, acked: mirror.seq };
			} else if (typeof value.error === "string") {
				log.warn("runner_run_log_refused", { error: value.error });
				pausedUntil = Date.now() + 60_000;
			}
			pending = undefined;
			if (value.error === undefined) sendPage();
		} else if (value.type === "quota") {
			const waiting = typeof value.id === "string" ? refreshes.get(value.id) : undefined;
			if (typeof value.id === "string") refreshes.delete(value.id);
			if (!Array.isArray(value.quotas) || typeof value.at !== "number") {
				waiting?.reject(new Error(typeof value.error === "string" ? value.error : "no quota in the daemon's answer"));
				return;
			}
			live = { at: value.at, quotas: value.quotas as Quota[] };
			state.quotaAt = live.at;
			if (options.quotaFile) {
				try {
					save(options.quotaFile, live.quotas, live.at);
				} catch (error) {
					log.warn("runner_quota_unsaved", { error: (error as Error).message });
				}
			}
			waiting?.resolve(live);
		} else if (value.type === "org-reply" && typeof value.id === "string") {
			const waiting = orgPending.get(value.id);
			if (!waiting) return;
			orgPending.delete(value.id);
			if (value.ok === true) waiting.resolve(value.result);
			else waiting.reject(new OrgEditError(typeof value.error === "string" ? value.error : "bot refused the Org request", typeof value.code === "number" ? value.code : 1));
		} else if (value.type === "cancel-speech" && typeof value.id === "string") speech.cancel(value.id);
		else if (value.type === "command" && typeof value.id === "string") void command(value.id, value.op, value.request);
	};

	const voice = (id: string, request: Record<string, unknown>) => {
		const next = recording(request);
		if (request.action === "try") return speech.run(id, request.text, next);
		if (request.action !== "set") throw new Error("not a voice command");
		try {
			return give(join(voiced, "voice"), next, typeof request.at === "number" ? request.at : undefined).id;
		} catch {
			throw new Error("the voice could not be saved");
		}
	};

	/** The other voices: hold just these and say which are missing, or keep one (src/cast.ts). */
	const cast = ({ ids, id, pcm }: Record<string, unknown>) => {
		const dir = join(voiced, "voice");
		try {
			if (Array.isArray(ids)) return hold(dir, ids.map(String));
			return keep(dir, String(id), Buffer.from(String(pcm), "base64"));
		} catch {
			throw new Error("the voices could not be saved");
		}
	};

	const command = async (id: string, op: unknown, request: unknown) => {
		const origin = ws;
		const answer = (body: Record<string, unknown>) => {
			if (ws && ws === origin && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "result", id, host, ...body }));
		};
		const read = READS[String(op)];
		if (typeof op !== "string" || !capabilities.includes(op) || !(RUNNER_OPS as readonly string[]).includes(op) || request === null || typeof request !== "object" || Array.isArray(request))
			return answer({ ok: false, error: `not a runner command: ${String(op)}` });
		log.info("runner_command_received", { op, id });
		try {
			const result = op === "service-status"
				? { ...await options.health!(), ...(capabilities.includes("speech") ? { speech: speech.busy() } : {}) }
				: op === "speech" ? await speech.run(id, (request as Record<string, unknown>).text) : op === "voice" ? await voice(id, request as Record<string, unknown>) : op === "cast" ? cast(request as Record<string, unknown>) ?? true : read !== undefined ? read(request as Record<string, unknown>) : (WORKER_OPS as readonly string[]).includes(op) ? await options.workerControl!(op as WorkerOp, request as Record<string, unknown>) : await options.commands!(op as OwnerOp, request as Record<string, unknown>);
			log.info("runner_command_done", { op, id });
			answer({ ok: true, result });
		} catch (error) {
			log.warn("runner_command_refused", { op, id, error: (error as Error).message.slice(0, 300) });
			answer({ ok: false, error: (error as Error).message });
		}
	};

	const connect = () => {
		if (closing) return;
		let token: string;
		try {
			token = readFileSync(options.tokenFile, "utf8").trim();
		} catch (error) {
			state.lastError = `no device token at ${options.tokenFile}`;
			if (state.attempts === 0) log.warn("runner_link_no_token", { file: options.tokenFile, error: (error as Error).message });
			// A missing token waits for pairing, at the slowest pace.
			state.attempts = Math.max(state.attempts + 1, retry.length);
			return later();
		}
		state.attempts++;
		const socket = new WebSocket(options.url, { handshakeTimeout: 15_000 });
		ws = socket;
		const hello = setTimeout(() => socket.terminate(), options.helloMs ?? 20_000);
		socket.on("open", () => socket.send(JSON.stringify({ op: "hello", protocol: 1, runnerProtocol: RUNNER_PROTOCOL, token, requestId: "runner", runner: { host, capabilities, ...(options.version ? { version: options.version } : {}), ...(speaks ? { voice: given(join(voiced, "voice"))?.id ?? "" } : {}) } })));
		let welcomed = false;
		socket.on("message", (data) => {
			if (!welcomed) {
				let first: { type?: unknown } | undefined;
				try {
					first = JSON.parse(String(data));
				} catch {}
				// An older daemon takes /runner for an ordinary client and says hello as one: it has no runner channel.
				if (first?.type !== "welcome") {
					clearTimeout(hello);
					state.lastError = first?.type === "hello" ? "the daemon has no runner channel (an older June)" : `unexpected first frame ${String(first?.type)}`;
					log.warn("runner_link_unsupported", { url: options.url, error: state.lastError });
					state.attempts = Math.max(state.attempts, retry.length);
					socket.close(1000);
					return;
				}
				welcomed = true;
				clearTimeout(hello);
			}
			onMessage(data);
		});
		socket.on("error", (error) => {
			state.lastError = error.message;
		});
		socket.on("close", (code, reason) => {
			clearTimeout(hello);
			speech.cancel();
			const was = state.connected;
			state.connected = false;
			mirror = undefined;
			inFlight = false;
			pending = undefined;
			for (const [, waiting] of refreshes) waiting.reject(new Error("the runner channel closed"));
			refreshes.clear();
			for (const [, waiting] of orgPending) waiting.reject(new RunnerLost("the runner channel closed before bot answered; the Org request may or may not have been applied on bot. Re-read before retrying."));
			orgPending.clear();
			if (ws === socket) ws = undefined;
			if (code !== 1000 || reason.length) state.lastError = `closed ${code}${reason.length ? ` ${reason.toString()}` : ""}`;
			if (was) log.info("runner_link_closed", { code, reason: reason.toString() });
			// A refused identity or token will not fix itself quickly; keep trying at the slowest pace.
			if (code === 4401 || code === 4403) state.attempts = Math.max(state.attempts, retry.length);
			later();
		});
	};

	const later = () => {
		if (closing) return;
		const wait = retry[Math.min(state.attempts, retry.length - 1)]!;
		timer = setTimeout(connect, wait);
	};

	carry = setInterval(sendPage, options.runLogMs ?? 2_000);
	connect();

	return {
		status: () => ({ ...state, ...(state.runLog ? { runLog: { ...state.runLog } } : {}) }),
		quota() {
			if (live) return { live: true, at: live.at, quotas: live.quotas };
			const saved = options.quotaFile ? savedQuotas(options.quotaFile) : undefined;
			if (!staleLogged) {
				staleLogged = true;
				log.info("runner_quota_saved", { rows: saved?.quotas.length ?? 0, ...(saved ? { at: saved.at } : {}), reason: "no live snapshot from the daemon yet" });
			}
			return {
				live: false,
				...(saved ? { at: saved.at } : {}),
				quotas: (saved?.quotas ?? []).map((q) => ({ ...q, stale: true, error: q.error ?? "no live quota snapshot from the daemon yet" })),
			};
		},
		refreshQuota(timeoutMs = 30_000) {
			if (!ws || ws.readyState !== WebSocket.OPEN || !state.connected) return Promise.reject(new Error("the runner channel is not connected"));
			const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
			const socket = ws;
			return new Promise((resolve, reject) => {
				const t = setTimeout(() => {
					refreshes.delete(id);
					reject(new Error(`the daemon gave no fresh quota within ${timeoutMs / 1000} s`));
				}, timeoutMs);
				refreshes.set(id, {
					resolve: (v) => {
						clearTimeout(t);
						resolve(v);
					},
					reject: (e) => {
						clearTimeout(t);
						reject(e);
					},
				});
				socket.send(JSON.stringify({ type: "quota-refresh", id }));
			});
		},
		orgRequest(request, caller, timeoutMs = 130_000) {
			if (!ws || ws.readyState !== WebSocket.OPEN || !state.connected)
				return Promise.reject(new RunnerUnavailable("the runner channel to bot is not connected; nothing was sent or changed locally"));
			const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
			const socket = ws;
			return new Promise((resolve, reject) => {
				const t = setTimeout(() => {
					orgPending.delete(id);
					reject(new RunnerLost(`bot did not answer the Org request within ${Math.round(timeoutMs / 1000)} s; it may or may not have been applied on bot. Re-read before retrying.`));
				}, timeoutMs);
				orgPending.set(id, {
					resolve: (v) => {
						clearTimeout(t);
						resolve(v);
					},
					reject: (e) => {
						clearTimeout(t);
						reject(e);
					},
				});
				socket.send(JSON.stringify({ type: "org-request", id, request, ...(caller ? { caller } : {}) }));
			});
		},
		async close() {
			speech.cancel();
			closing = true;
			if (timer) clearTimeout(timer);
			if (carry) clearInterval(carry);
			const socket = ws;
			if (socket && socket.readyState !== WebSocket.CLOSED) {
				const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
				socket.close(1000, "runner stopping");
				const cut = setTimeout(() => socket.terminate(), 2_000);
				await closed;
				clearTimeout(cut);
			}
		},
	};
}

/** The daemon's runner URL: JUNE_DAEMON_URL, else topology.daemonUrl, else wss://june.HOST/ (HOST without an SSH user), with /runner. */
export function runnerUrl(daemonHost: string, daemonUrl?: string, env: NodeJS.ProcessEnv = process.env): string {
	const base = (env.JUNE_DAEMON_URL?.trim() || daemonUrl || `wss://june.${hostOfDestination(daemonHost)}/`).replace(/^http/, "ws").replace(/\/+$/, "");
	return `${base}/runner`;
}

/** The request fields each command takes, beside file, heading, revision, note and key. */
const FIELDS: Record<OwnerOp, readonly string[]> = {
	"stop-task": [],
	"pause-task": [],
	"update-task": ["title", "scope"],
	"reassign-task": ["agents"],
	"reschedule-task": ["scheduled"],
	"remove-dependencies": ["expected", "remove"],
};

/** What the owner's side needs of June's dispatch tools (src/tools/dispatch.ts Dispatch). */
export type OwnerDispatch = {
	updateTask(request: TaskUpdate): Promise<unknown>;
	stop(request: { file: string; heading: string; revision: string; note: string; key: string }): Promise<unknown>;
	pause(request: { file: string; heading: string; revision: string; note: string; key: string }): Promise<unknown>;
	reassign(request: { file: string; heading: string; revision: string; note: string; key: string; agents: readonly string[] }): Promise<unknown>;
	reschedule(request: { file: string; heading: string; revision: string; note: string; key: string; scheduled: string }): Promise<unknown>;
	removeDependencies(request: { file: string; heading: string; revision: string; note: string; key: string; expected: "TODO" | "LOOK" | "HOLD" | "AUTO"; remove: readonly string[] }): Promise<unknown>;
};

/**
 * The four commands on the owning host: each request is checked field by field, the task must say in this host's own
 * copy of Org that it runs here, and then the same Dispatch method runs that June's tool runs for a task on her own
 * host, with every check it makes (exact session, revision, state, locks, live agents) and the same request key, so a
 * replay is recognised by org-edit.
 */
export function ownerCommands(options: {
	dispatch: OwnerDispatch;
	read(file: string, heading: string): Promise<{ text: string; file?: string }>;
	host: string;
	defaultHost: string;
	ownerHost?: (text: string, file: string) => string | undefined;
}): OwnerCommands {
	const text = (value: unknown, name: string, max = 4000) => {
		if (typeof value !== "string" || value.trim() === "" || value.length > max || value.includes("\0")) throw new Error(`${name} must be a non-empty string`);
		return value;
	};
	const list = (value: unknown, name: string) => {
		if (!Array.isArray(value) || value.length === 0 || value.length > 20) throw new Error(`${name} must be a non-empty list`);
		return value.map((v, i) => text(v, `${name}[${i}]`, 200));
	};
	return async (op, request) => {
		if (!Object.hasOwn(FIELDS, op)) throw new Error(`not a runner command: ${String(op)}`);
		const allowed = new Set(["file", "heading", "revision", "note", "key", ...FIELDS[op]]);
		for (const key of Object.keys(request)) if (!allowed.has(key)) throw new Error(`${op} takes no field ${key}`);
		const base = {
			file: text(request.file, "file", 1000),
			heading: text(request.heading, "heading", 200),
			revision: text(request.revision, "revision", 64),
			note: text(request.note, "note"),
			key: text(request.key, "key", 300),
		};
		if (!/^id:[0-9A-Za-z][0-9A-Za-z-]{0,63}$/.test(base.heading)) throw new Error("heading must be id:UUID of the existing task");
		// Only a task this host's own copy says runs here is this host's to change; a copy that says otherwise, or a task
		// it cannot find, cannot prove it, and nothing is changed.
		const task = await options.read(base.file, base.heading).catch((error: Error) => {
			throw new Error(`${options.host} cannot read the task in its own copy of Org (${error.message}); nothing was changed`);
		});
		const file = task.file ?? base.file;
		const owner = options.ownerHost
			? options.ownerHost(task.text, file)
			: (/^[ \t]*:HOST:[ \t]+(\S+)/m.exec(task.text.split(/\n\*+ /, 1)[0]!)?.[1] ?? options.defaultHost);
		if (owner !== options.host)
			throw new Error(`${options.host}'s copy of the task says it runs on ${owner ?? "no host"}, so ${options.host} cannot prove it owns it; nothing was changed. Its copy may not have synced yet`);
		switch (op) {
			case "stop-task":
				return options.dispatch.stop(base);
			case "pause-task":
				return options.dispatch.pause(base);
			case "update-task":
				if (request.title === undefined && request.scope === undefined) throw new Error("update-task needs title and/or scope");
				return options.dispatch.updateTask({
					...base,
					...(request.title === undefined ? {} : { title: text(request.title, "title") }),
					...(request.scope === undefined ? {} : { scope: text(request.scope, "scope", 30_000) }),
				});
			case "reassign-task":
				return options.dispatch.reassign({ ...base, agents: list(request.agents, "agents") });
			case "reschedule-task":
				return options.dispatch.reschedule({ ...base, scheduled: text(request.scheduled, "scheduled", 40) });
			case "remove-dependencies": {
				const expected = request.expected as string | undefined;
				if (expected !== "TODO" && expected !== "LOOK" && expected !== "HOLD" && expected !== "AUTO") throw new Error("expected must be TODO, LOOK, HOLD or AUTO");
				return options.dispatch.removeDependencies({ ...base, expected, remove: list(request.remove, "remove") });
			}
		}
	};
}

/**
 * Terminal and local run-state-only commands on a runner host (Layer 2 single-writer Org):
 * - check-worker: verifies no active/uncertain local run state and no unsettled hc session on this host.
 * - stop-worker: prepares ("stopping"), interrupts/kills the exact labelled hc terminal, or confirms ("stopped")
 *   the local run state on this host.
 * Neither command ever reads or writes any synced .org file.
 */
export function workerControlCommands(options: {
	host: string;
	/** Local org-dispatch state directory (holding <id>.json). */
	dispatchStateDir: string;
	/** Path to org/dispatch/org-dispatch.el for org-dispatch--interrupt-session. */
	dispatchEl?: string;
	run?: Run;
}): WorkerControl {
	const run = options.run ?? runProcess;
	const statePath = (taskId: string) => join(options.dispatchStateDir, `${taskId}.json`);
	const readState = (taskId: string): Record<string, unknown> | undefined => {
		const p = statePath(taskId);
		if (!existsSync(p)) return undefined;
		return JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
	};
	const saveState = (taskId: string, state: Record<string, unknown>): void => {
		mkdirSync(options.dispatchStateDir, { recursive: true, mode: 0o700 });
		const p = statePath(taskId);
		const tmp = `${p}.${process.pid}.tmp`;
		writeFileSync(tmp, `${JSON.stringify(state)}\n`, { mode: 0o600 });
		renameSync(tmp, p);
	};
	const emptyShell = (t: { status?: unknown; agent?: unknown }) =>
		t.status == null && /^(zsh|bash|fish)$/.test(String(t.agent ?? ""));
	const localTerminals = async (label: string) => {
		const out = await run(["hc", "ls", "--all", "--json", "--label", label], 15_000);
		const parsed = JSON.parse(out) as { terminals?: { address?: string; state?: string; agent?: string; status?: { state?: string } | null; labels?: Record<string, string> }[] };
		return (parsed.terminals ?? []).filter((t) => !String(t.address ?? "").includes("/"));
	};
	const dispatchEl = options.dispatchEl ?? join(dirname(import.meta.dirname), "org/dispatch/org-dispatch.el");

	return async (op, request) => {
		if (op === "check-worker") {
			const taskId = typeof request.taskId === "string" && request.taskId.trim() !== "" ? request.taskId.trim() : undefined;
			if (taskId) {
				if (!/^[0-9A-Za-z][0-9A-Za-z-]{0,63}$/.test(taskId)) throw new Error("invalid taskId");
				const st = readState(taskId);
				if (st && st.status !== "finished" && st.status !== "stopped") {
					throw new Error(`task has active or uncertain dispatcher state (${String(st.status)}) on ${options.host}; inspect before editing`);
				}
			}
			const sessions = Array.isArray(request.sessions) ? (request.sessions as { agent?: unknown; session?: unknown }[]) : [];
			for (const entry of sessions) {
				const session = typeof entry?.session === "string" ? entry.session : "";
				if (!session) continue;
				const terms = await localTerminals(`org.session=${session}`);
				for (const term of terms) {
					if (term.state !== "live" || emptyShell(term)) continue;
					const s = term.status?.state ?? "unknown";
					if (s === "working" || s === "blocked" || s === "unknown") {
						throw new Error(`session ${String(entry.agent ?? "agent")}:${session} is still active (${s}) in ${term.address} on ${options.host}; wait for it to finish`);
					}
				}
			}
			return { ok: true, host: options.host, checked: true };
		}

		if (op === "stop-worker") {
			const phase = String(request.phase ?? "");
			const taskId = typeof request.taskId === "string" ? request.taskId.trim() : "";
			const reqKey = typeof request.request === "string" ? request.request.trim() : "";
			if (!/^[0-9A-Za-z][0-9A-Za-z-]{0,63}$/.test(taskId) || !reqKey) throw new Error("stop-worker needs taskId and request");

			if (phase === "prepare") {
				const st = readState(taskId);
				if (!st || st.status === "finished" || st.status === "stopped") {
					const terms = await localTerminals(`org.task=${taskId}`);
					const busy = terms.filter((t) => {
						if (t.state !== "live" || emptyShell(t)) return false;
						const s = t.status?.state ?? "unknown";
						return t.labels?.["org.dispatch"] === options.host && (s === "working" || s === "blocked" || s === "unknown");
					});
					if (busy.length > 0) throw new Error("no matching dispatcher run to stop; inspect the task and worker");
					return { owned: false, unowned: true };
				}
				if (
					st.id !== taskId ||
					typeof st.session !== "string" ||
					typeof st.terminal !== "string" ||
					(st.status !== "running" && !(st.status === "stopping" && st["stop-request"] === reqKey))
				) {
					throw new Error("no matching dispatcher run to stop; inspect the task and worker");
				}
				const next = { ...st, status: "stopping", "stop-request": reqKey };
				saveState(taskId, next);
				return {
					owned: true,
					unowned: false,
					session: st.session,
					terminal: st.terminal,
					agent: st.agent,
					run: st.run,
					started: st.started,
				};
			}

			if (phase === "interrupt") {
				const st = readState(taskId);
				if (!st || (st.status !== "stopping" && st.status !== "stopped") || (st.status === "stopping" && st["stop-request"] !== reqKey)) {
					throw new Error("no pending stop state for task on runner");
				}
				if (st.status === "stopped") return { outcome: "confirmed", terminal: String(st.terminal ?? "") };
				// Reuse org-dispatch--interrupt-session (terminal-only; touches zero .org files).
				const stateJson = JSON.stringify(st);
				const out = await run(
					[
						"emacs", "-Q", "--batch", "-l", dispatchEl,
						"--eval",
						`(let ((state (json-parse-string ${JSON.stringify(stateJson)} :object-type 'plist :null-object nil :false-object nil))) (princ (org-dispatch--interrupt-session state)))`,
					],
					130_000,
				);
				const outcome = out.trim().split("\n").at(-1)?.trim() || "interrupted";
				saveState(taskId, { ...st, status: "stopped" });
				return { outcome, terminal: String(st.terminal ?? "") };
			}

			if (phase === "confirm") {
				const st = readState(taskId);
				if (st && st.status === "stopping" && st["stop-request"] === reqKey) {
					saveState(taskId, { ...st, status: "stopped" });
				}
				return { confirmed: true };
			}

			throw new Error(`unknown stop-worker phase: ${phase}`);
		}

		throw new Error(`not a worker control command: ${String(op)}`);
	};
}
