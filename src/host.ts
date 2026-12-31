// June's host runner (`june host`, Migration Step 4): one process per host that supervises two separate things.
//
// - The resident Org engine (src/org-worker.ts running org/server/june-org-server.el), served on a Unix socket for
//   short Org commands only: the edits june-org-server.el allows, agenda reads and ping. stop-task and review start
//   are slow and never reach it; they stay batch org-edit commands. June's daemon on this host uses this engine instead
//   of starting its own, and falls back to its own when no runner answers.
// - The dispatcher, still a fresh batch Emacs per pass (`org-dispatch run`) as the minutely timer ran it, started here
//   once a minute and never two at a time. The pass takes the dispatcher lock itself, as before.
//
// One runner runs on a host: it holds $XDG_RUNTIME_DIR/june-host.lock for its whole life and a second refuses to start.
// A runner that starts passes also holds june-host-dispatch.lock, and `org-dispatch run` started any other way (the old
// timer, a person) skips its pass only while that lock is held, so a runner without passes never stops the timer's.
import { type ChildProcess, spawn } from "node:child_process";
import { chmodSync, existsSync, lstatSync, renameSync, unlinkSync } from "node:fs";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Paths } from "./config.ts";
import { OrgEditError, type OrgEngine, OrgWorkerDown } from "./org-worker.ts";
import { RunnerLost, RunnerUnavailable } from "./runners.ts";
import type { Logger } from "./runtime.ts";

/** The runner's socket: JUNE_HOST_SOCKET, else host.sock beside the daemon's socket. */
export const hostSocket = (paths: Pick<Paths, "runtime">, env: NodeJS.ProcessEnv = process.env): string =>
	env.JUNE_HOST_SOCKET ?? join(paths.runtime, "host.sock");

/** The lock a runner holds while it runs on the host, beside the dispatcher's own org-dispatch.lock. */
export const ownerLock = (env: NodeJS.ProcessEnv = process.env): string => join(env.XDG_RUNTIME_DIR || "/tmp", "june-host.lock");

/** The lock a runner holds while it starts the host's dispatcher passes; org/dispatch/org-dispatch checks this one. */
export const dispatchLock = (env: NodeJS.ProcessEnv = process.env): string => join(env.XDG_RUNTIME_DIR || "/tmp", "june-host-dispatch.lock");

/** Another runner owns this host. */
export class HostOwned extends Error {}

/** Which engine settings a caller expects; a runner with others refuses rather than edit under the wrong rules. */
export type EngineExpect = { configDir: string; protected: string };

type Request = { id?: unknown; op?: unknown; args?: unknown; lockWait?: unknown; expect?: unknown; env?: unknown; org?: unknown; caller?: unknown; timeoutMs?: unknown };
type Answer = { id: unknown; ok: boolean; out?: string; result?: unknown; error?: string; code?: number; down?: boolean; mismatch?: boolean; closing?: boolean; unavailable?: boolean; lost?: boolean; status?: HostStatus; quota?: unknown };

/** What the runner serves of its runner channel (src/runner-link.ts), once it has one. */
export type HostLink = {
	status(): unknown;
	quota(): unknown;
	refreshQuota(timeoutMs?: number): Promise<unknown>;
	orgRequest?(request: import("./org-authority.ts").OrgRequest, caller?: Partial<import("./org-authority.ts").OrgCaller>, timeoutMs?: number): Promise<unknown>;
};

export type PassRecord = { startedAt: string; endedAt?: string; exit?: number | null; signal?: string | null; timedOut?: boolean };

export type HostStatus = {
	pid: number;
	startedAt: string;
	configDir: string;
	protected: string;
	socket: string;
	/** Whether this runner starts dispatcher passes. */
	dispatch: boolean;
	passes: number;
	skipped: number;
	running?: PassRecord;
	last?: PassRecord;
	/** The runner channel to the daemon on another host, when this runner has one. */
	runner?: unknown;
};

export type DispatchOptions = {
	/** The pass command, `org-dispatch run` from the Nix wrapper. */
	argv: readonly string[];
	/** Pass interval; passes start on its boundaries, as OnCalendar=minutely did. */
	everyMs?: number;
	/** A pass still running after this long is stopped, so one hung Emacs cannot stop dispatching for good. */
	timeoutMs?: number;
	/** Where the pass's own output goes; the service sends it to the journal, as the timer's oneshot did. */
	output?: "inherit" | "ignore";
	env?: NodeJS.ProcessEnv;
};

export type HostOptions = {
	socket: string;
	engine: OrgEngine;
	expect: EngineExpect;
	log: Logger;
	lockFile?: string;
	/** Held only while DISPATCH is given. */
	dispatchLockFile?: string;
	dispatch?: DispatchOptions;
	/** How long close() lets a running pass finish before stopping it. */
	stopWaitMs?: number;
	/** The runner channel, set once the runner owns the host; `quota` and `quota-refresh` read it. */
	link?: { current?: HostLink };
};

export type Host = {
	status(): HostStatus;
	/** Resolves if the owner lock is lost while running, which should end the runner so its service restarts it. */
	lost: Promise<void>;
	/** Start one pass now unless one is running; resolves when it ends. Tests and the first pass use it. */
	pass(): Promise<PassRecord | undefined>;
	close(): Promise<void>;
};

const EDIT_OPS = new Set(["edit", "agenda", "ping", "status", "quota", "quota-refresh", "org"]);

/** Hold LOCK as the Lisp holds org-dispatch.lock: a flock child whose lock goes when this process or its pipe ends. */
async function holdLock(lock: string, owned: string): Promise<ChildProcess> {
	// /bin/sh by its path, as a host's PATH may hold no shell; cat comes with the june wrapper's coreutils.
	const holder = spawn("flock", ["--close", "-n", "-E", "75", lock, "/bin/sh", "-c", "echo held; exec cat >/dev/null"], { stdio: ["pipe", "pipe", "pipe"] });
	holder.stdin!.on("error", () => {});
	let err = "";
	holder.stderr!.on("data", (chunk: Buffer) => (err += chunk.toString()));
	await new Promise<void>((resolve, reject) => {
		let out = "";
		holder.stdout!.on("data", (chunk: Buffer) => {
			out += chunk.toString();
			if (out.includes("held")) resolve();
		});
		holder.on("error", (error) => reject(new Error(`june host needs flock to hold ${lock}: ${error.message}`)));
		// 75 alone is another holder; anything else (an unreadable lock file, a bad directory) is said as it is.
		holder.on("exit", (code, signal) => reject(code === 75 ? new HostOwned(owned) : new Error(`flock could not hold ${lock} (${signal ?? `exit ${code}`})${err.trim() ? `: ${err.trim()}` : ""}`)));
	});
	return holder;
}

const release = async (holder: ChildProcess) => {
	if (holder.exitCode !== null || holder.signalCode !== null) return;
	const exited = new Promise<void>((resolve) => holder.once("exit", () => resolve()));
	holder.stdin!.end();
	await exited;
};

/** Start the runner: take the host, serve the engine on SOCKET, and start dispatcher passes when configured. */
export async function startHost(options: HostOptions): Promise<Host> {
	const { socket, engine, expect, log } = options;
	const lockFile = options.lockFile ?? ownerLock();
	const holders: ChildProcess[] = [await holdLock(lockFile, `another june host runs on this host (${lockFile})`)];
	if (options.dispatch) {
		const file = options.dispatchLockFile ?? dispatchLock();
		try {
			holders.push(await holdLock(file, `another june host starts this host's dispatcher passes (${file})`));
		} catch (error) {
			await release(holders[0]!);
			throw error;
		}
	}
	// Either lock going while the runner runs means it no longer owns what it serves.
	const released = Promise.race(holders.map((h) => new Promise<void>((resolve) => (h.exitCode !== null ? resolve() : h.once("exit", () => resolve())))));
	const conns = new Map<Socket, number>();
	const startedAt = new Date().toISOString();
	const state = { passes: 0, skipped: 0, running: undefined as PassRecord | undefined, last: undefined as PassRecord | undefined };
	let current: { child: ChildProcess; done: Promise<PassRecord> } | undefined;
	let timer: NodeJS.Timeout | undefined;
	let closing = false;
	let lostLock = false;

	const status = (): HostStatus => ({
		pid: process.pid,
		startedAt,
		configDir: expect.configDir,
		protected: expect.protected,
		socket,
		dispatch: options.dispatch !== undefined,
		passes: state.passes,
		skipped: state.skipped,
		...(state.running ? { running: { ...state.running } } : {}),
		...(state.last ? { last: { ...state.last } } : {}),
		...(options.link?.current ? { runner: options.link.current.status() } : {}),
	});

	async function answer(request: Request): Promise<Answer> {
		const id = request.id ?? null;
		const op = request.op;
		if (typeof op !== "string" || !EDIT_OPS.has(op)) return { id, ok: false, error: `not a host runner request: ${String(op)}` };
		if (op === "status") return { id, ok: true, status: status() };
		if (op === "ping") return { id, ok: true, out: "pong" };
		// The quota this host's june accounts uses: the daemon's last snapshot, or a fresh one asked for over the channel.
		if (op === "quota" || op === "quota-refresh") {
			const link = options.link?.current;
			if (!link) return { id, ok: false, error: "this runner has no runner channel" };
			try {
				return { id, ok: true, quota: op === "quota" ? link.quota() : await link.refreshQuota() };
			} catch (error) {
				return { id, ok: false, error: error instanceof Error ? error.message : String(error) };
			}
		}
		// Forward single-writer Org requests to bot over the runner channel; fail closed if disconnected.
		if (op === "org") {
			const link = options.link?.current;
			if (!link?.orgRequest) return { id, ok: false, unavailable: true, error: "this host runner has no Org channel to bot" };
			if (!request.org || typeof request.org !== "object" || Array.isArray(request.org))
				return { id, ok: false, error: "org request payload must be an object" };
			const timeoutMs = typeof request.timeoutMs === "number" && request.timeoutMs > 0 ? request.timeoutMs : 130_000;
			const caller = request.caller && typeof request.caller === "object" && !Array.isArray(request.caller)
				? (request.caller as Partial<import("./org-authority.ts").OrgCaller>)
				: undefined;
			try {
				const result = await link.orgRequest(request.org as import("./org-authority.ts").OrgRequest, caller, timeoutMs);
				return { id, ok: true, result };
			} catch (error) {
				if (error instanceof RunnerUnavailable) return { id, ok: false, unavailable: true, error: error.message };
				if (error instanceof RunnerLost) return { id, ok: false, lost: true, error: error.message };
				if (error instanceof OrgEditError) return { id, ok: false, code: error.exitCode, error: error.message };
				return { id, ok: false, error: error instanceof Error ? error.message : String(error) };
			}
		}
		if (closing) return { id, ok: false, closing: true, error: "the host runner is stopping" };
		// Edits and reads say which settings they expect; one that does not is refused, never run on these.
		const given = request.expect as Partial<EngineExpect> | undefined;
		if (!given || typeof given !== "object" || given.configDir !== expect.configDir || given.protected !== expect.protected)
			return { id, ok: false, mismatch: true, error: `this runner's Org engine uses ${expect.configDir} with protected files "${expect.protected}"` };
		const args = Array.isArray(request.args) && request.args.every((a) => typeof a === "string") ? (request.args as string[]) : undefined;
		if (!args) return { id, ok: false, error: "args must be a list of strings" };
		try {
			if (op === "agenda") return { id, ok: true, out: await engine.agenda(args[0] ?? "", Number(args[1] ?? 14)) };
			const lockWait = typeof request.lockWait === "number" && request.lockWait >= 0 ? request.lockWait : 0;
			const env = request.env && typeof request.env === "object" && !Array.isArray(request.env)
				? (request.env as Record<string, string | null>)
				: undefined;
			return { id, ok: true, out: await engine.edit(args, lockWait, env) };
		} catch (error) {
			if (error instanceof OrgEditError) return { id, ok: false, error: error.message, code: error.exitCode };
			return { id, ok: false, down: true, error: error instanceof Error ? error.message : String(error) };
		}
	}

	// Each open connection with how many of its requests are still being answered, so close() can end idle ones at once
	// and the rest as soon as their answer is written, rather than wait on a client that keeps its socket open.
	function serve(conn: Socket): void {
		if (closing) {
			conn.destroy();
			return;
		}
		conns.set(conn, 0);
		conn.on("error", () => {});
		conn.on("close", () => conns.delete(conn));
		const lines = createInterface({ input: conn });
		lines.on("error", () => {});
		lines.on("line", (line) => {
			let request: Request;
			try {
				request = JSON.parse(line);
			} catch {
				conn.write(`${JSON.stringify({ id: null, ok: false, error: "unreadable request" })}\n`);
				return;
			}
			conns.set(conn, (conns.get(conn) ?? 0) + 1);
			void answer(request).then((reply) => {
				const left = (conns.get(conn) ?? 1) - 1;
				conns.set(conn, left);
				if (conn.destroyed) return;
				if (closing && left === 0) conn.end(`${JSON.stringify(reply)}\n`, () => conn.destroy());
				else conn.write(`${JSON.stringify(reply)}\n`);
			});
		});
	}

	// Listen on a private name beside SOCKET, then rename it into place. The rename replaces a socket left by a runner
	// that died (the lock says none runs) in one step, and SOCKET never exists with loose permissions. It also keeps
	// libuv from unlinking SOCKET when the server closes, which it does by the name it listened on: only close() below
	// removes SOCKET, after checking it is still this runner's.
	const server: Server = createServer(serve);
	const temp = `${socket}.${process.pid}.new`;
	let bound: { dev: number; ino: number } | undefined;
	try {
		if (existsSync(temp)) unlinkSync(temp);
		await new Promise<void>((resolve, reject) => {
			server.once("error", reject);
			const umask = process.umask(0o077);
			try {
				server.listen(temp, () => {
					server.off("error", reject);
					resolve();
				});
			} finally {
				process.umask(umask);
			}
		});
		chmodSync(temp, 0o600);
		renameSync(temp, socket);
		const st = lstatSync(socket);
		bound = { dev: st.dev, ino: st.ino };
	} catch (error) {
		server.close();
		try {
			unlinkSync(temp);
		} catch {
			/* Never made, or already renamed. */
		}
		for (const h of holders) await release(h);
		throw error;
	}
	log.info("host_started", { socket, dispatch: options.dispatch !== undefined, lock: lockFile });
	const lost = released.then(() => {
		if (closing) return new Promise<void>(() => {});
		log.error("host_lock_lost", { lock: lockFile, dispatch: options.dispatch !== undefined });
		lostLock = true;
	});

	function pass(): Promise<PassRecord | undefined> {
		const d = options.dispatch;
		if (!d || closing || lostLock) return Promise.resolve(undefined);
		if (current) {
			state.skipped++;
			log.warn("dispatch_pass_skipped", { reason: "previous pass still running", since: state.running?.startedAt });
			return Promise.resolve(undefined);
		}
		const record: PassRecord = { startedAt: new Date().toISOString() };
		state.running = record;
		state.passes++;
		const [command, ...args] = d.argv;
		// Its own process group, so a stop reaches the pass's own children, such as the flock that holds the lock.
		const child = spawn(command!, args, { stdio: ["ignore", d.output ?? "inherit", d.output ?? "inherit"], detached: true, env: { ...process.env, ...d.env, JUNE_HOST_PASS: "1" } });
		const kill = (signal: NodeJS.Signals) => {
			try {
				process.kill(-child.pid!, signal);
			} catch {
				/* Already gone. */
			}
		};
		let hard: NodeJS.Timeout | undefined;
		const limit = setTimeout(() => {
			record.timedOut = true;
			log.error("dispatch_pass_timeout", { pid: child.pid, after_ms: d.timeoutMs ?? 20 * 60_000 });
			kill("SIGTERM");
			hard = setTimeout(() => kill("SIGKILL"), 10_000);
		}, d.timeoutMs ?? 20 * 60_000);
		const done = new Promise<PassRecord>((resolve) => {
			const end = (exit: number | null, signal: NodeJS.Signals | null) => {
				// A spawn error may or may not be followed by an exit event.
				if (record.endedAt) return;
				clearTimeout(limit);
				if (hard) clearTimeout(hard);
				record.endedAt = new Date().toISOString();
				record.exit = exit;
				record.signal = signal;
				state.running = undefined;
				state.last = record;
				current = undefined;
				if (exit !== 0) log.warn("dispatch_pass_failed", { exit, signal: signal ?? undefined });
				resolve(record);
			};
			child.on("error", (error) => {
				log.error("dispatch_pass_unstarted", { error: error.message });
				end(null, null);
			});
			child.on("exit", end);
		});
		current = { child, done };
		return done;
	}

	// Passes start on interval boundaries. A timer that fires a little early waits out the rest rather than start a pass
	// and then a second, skipped one at the same boundary.
	function schedule(at = (Math.floor(Date.now() / (options.dispatch?.everyMs ?? 60_000)) + 1) * (options.dispatch?.everyMs ?? 60_000)): void {
		timer = setTimeout(() => {
			if (Date.now() < at) return schedule(at);
			void pass();
			schedule();
		}, Math.max(0, at - Date.now()));
	}
	if (options.dispatch) schedule();

	return {
		status,
		lost,
		pass,
		async close() {
			if (closing) return;
			closing = true;
			if (timer) clearTimeout(timer);
			// Stop taking connections; end idle ones now and busy ones once their answer is written. Requests arriving
			// meanwhile are refused as "stopping", which callers treat as no runner, since nothing ran.
			const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
			for (const [conn, busy] of conns) if (busy === 0) conn.destroy();
			// A request still in the engine ends within the engine's own timeout; past this, connections are cut.
			const cut = setTimeout(() => {
				for (const conn of conns.keys()) conn.destroy();
			}, options.stopWaitMs ?? 120_000);
			await stopped;
			clearTimeout(cut);
			if (current) {
				// A pass may be launching a worker; let it finish before the lock and the service go.
				const running = current;
				const wait = setTimeout(() => {
					log.warn("dispatch_pass_stopped", { pid: running.child.pid, reason: "runner stopping" });
					try {
						process.kill(-running.child.pid!, "SIGTERM");
					} catch {
						/* Already gone. */
					}
				}, options.stopWaitMs ?? 120_000);
				await running.done;
				clearTimeout(wait);
			}
			engine.stop();
			// Remove only the socket this runner bound, and only while it still holds its locks: after a lost lock, a
			// new runner may already serve a socket at the same path.
			try {
				const st = lstatSync(socket);
				if (!lostLock && bound && st.dev === bound.dev && st.ino === bound.ino) unlinkSync(socket);
			} catch {
				/* Already gone. */
			}
			for (const h of holders) await release(h);
			log.info("host_stopped", { passes: state.passes, skipped: state.skipped });
		},
	};
}

/** The runner could not take this request without doing anything: no runner, or one with other settings. */
export class HostUnavailable extends Error {}

/** One request to the runner on SOCKET; rejects with HostUnavailable when nothing was sent to its engine. */
export function hostRequest(socket: string, request: Record<string, unknown>, timeoutMs: number): Promise<Answer> {
	return new Promise((resolve, reject) => {
		const conn = createConnection(socket);
		let sent = false;
		let settled = false;
		const finish = (fn: () => void) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			conn.destroy();
			fn();
		};
		const timer = setTimeout(() => finish(() => reject(new OrgWorkerDown(`June's host runner took over ${timeoutMs / 1000} s`))), timeoutMs);
		conn.on("connect", () => {
			sent = true;
			conn.write(`${JSON.stringify({ id: 1, ...request })}\n`);
		});
		conn.on("error", (error) => finish(() => reject(sent ? new OrgWorkerDown(`June's host runner failed: ${error.message}`) : new HostUnavailable(error.message))));
		conn.on("close", () => finish(() => reject(sent ? new OrgWorkerDown("June's host runner closed before answering") : new HostUnavailable("no host runner"))));
		const lines = createInterface({ input: conn });
		lines.on("error", () => {});
		lines.once("line", (line) => {
			let reply: Answer;
			try {
				reply = JSON.parse(line);
			} catch {
				finish(() => reject(new OrgWorkerDown("June's host runner gave an unreadable answer")));
				return;
			}
			// A runner with other settings, or one that is stopping, ran nothing; the caller may use another engine.
			finish(() => (reply.mismatch || reply.closing ? reject(new HostUnavailable(reply.error ?? "host runner unavailable")) : resolve(reply)));
		});
	});
}

/**
 * The daemon's Org engine: the host runner's when one answers with the same settings, else LOCAL, its own resident
 * Emacs as before Step 4. A runner that fails after taking a request gives OrgWorkerDown, so callers fall back to the
 * one-off commands exactly as when their own Emacs fails.
 */
export class PreferredEngine implements OrgEngine {
	readonly #socket: string;
	readonly #local: OrgEngine;
	readonly #expect: EngineExpect;
	readonly #log: Logger;
	readonly #timeoutMs: number;
	#using: "host" | "local" | undefined;

	constructor(options: { socket: string; local: OrgEngine; expect: EngineExpect; log: Logger; timeoutMs?: number }) {
		this.#socket = options.socket;
		this.#local = options.local;
		this.#expect = options.expect;
		this.#log = options.log;
		this.#timeoutMs = options.timeoutMs ?? 60_000;
	}

	/** Which engine answered the last request. */
	get using(): "host" | "local" | undefined {
		return this.#using;
	}

	edit(args: readonly string[], lockWaitS: number, env?: Record<string, string | null>): Promise<string> {
		return this.#call({ op: "edit", args, lockWait: lockWaitS, ...(env ? { env } : {}) }, lockWaitS, () => this.#local.edit(args, lockWaitS, env));
	}

	agenda(list: string, days: number): Promise<string> {
		return this.#call({ op: "agenda", args: [list, String(days)] }, 0, () => this.#local.agenda(list, days));
	}

	stop(): void {
		this.#local.stop();
	}

	async #call(request: Record<string, unknown>, lockWaitS: number, local: () => Promise<string>): Promise<string> {
		let reply: Answer;
		try {
			// The runner's own engine allows 60 s plus the lock wait; leave it time to say so first.
			reply = await hostRequest(this.#socket, { ...request, expect: this.#expect }, this.#timeoutMs + lockWaitS * 1000 + 10_000);
		} catch (error) {
			if (!(error instanceof HostUnavailable)) throw error;
			this.#switch("local", error.message);
			return local();
		}
		this.#switch("host");
		if (reply.ok) return reply.out ?? "";
		if (reply.down) throw new OrgWorkerDown(reply.error ?? "the host runner's Org engine is down");
		throw new OrgEditError(reply.error ?? "org-edit failed without saying why", reply.code);
	}

	#switch(to: "host" | "local", reason?: string): void {
		if (this.#using === to) return;
		this.#using = to;
		this.#log.info("org_engine", { using: to, socket: this.#socket, reason });
	}
}
