// The runner channel (Migration Step 6), the daemon's side. Each runner host other than the daemon's own dials out to
// the daemon's WebSocket listener at /runner with its device token, names itself and says what it can do; nothing
// listens on the runner host. Over that one connection:
//
// - the daemon sends the owner of a task one of the commands on it (OWNER_OPS): stop a running task, pause a queued
//   one, update its title or Scope, or reassign, reschedule or remove prerequisites from one. The runner runs the same checks and org-edit
//   commands June runs on her own host's tasks, against its own copy of Org, and answers.
// - the daemon asks for a media file a task or session names (read-media, src/media.ts): only a media type, only from
//   the runner's Org, runtime and media folders, checked again on the runner, up to REMOTE_MEDIA_MAX;
// - the daemon asks for an Org or Markdown file a task links (read-document, src/document.ts), checked the same way.
// - a runner with a local speech configuration also renders short spoken replies (src/synthesis.ts).
// - a runner that speaks as June takes the recording she speaks with, and kit's tries out a new one (src/voice.ts).
// - the runner carries its run log (src/runlog.ts), which the daemon keeps in a mirror under the same log ID and
//   sequence numbers, for the run-log subscriptions (src/subscriptions.ts);
// - the daemon pushes quota snapshots, and answers a runner's quota-refresh with a fresh one.
//
// A command is sent only to a runner that is connected now, said it supports it, and answered a ping just before; a
// runner that is asleep, offline, older than this channel or unsure is refused with nothing sent (RunnerUnavailable).
// Once sent, a command whose answer does not come is uncertain (RunnerLost): it may have been applied on the runner's
// host, so it is never sent again by itself and never applied to this host's synced copy instead.
import { randomUUID } from "node:crypto";
import type { OrgCaller, OrgRequest } from "./org-authority.ts";
import { OrgEditError } from "./org-worker.ts";
import { type RunEvent, mirrorFile, mirrorPosition, mirrorRunEvents } from "./runlog.ts";
import type { Logger } from "./runtime.ts";

export const RUNNER_PROTOCOL = 1;
/** The commands on a task's owner (src/runner-link.ts ownerCommands). */
export const OWNER_OPS = ["stop-task", "pause-task", "update-task", "reassign-task", "reschedule-task", "remove-dependencies"] as const;
export type OwnerOp = (typeof OWNER_OPS)[number];
/** Terminal/run-state-only ops on a task's owner (Layer 2 single-writer: zero Org writes on runner hosts). */
export const WORKER_OPS = ["check-worker", "stop-worker"] as const;
export type WorkerOp = (typeof WORKER_OPS)[number];
/** The commands a runner may be sent, by the name each takes on the wire. */
export const RUNNER_OPS = [...OWNER_OPS, ...WORKER_OPS, "read-media", "read-document", "service-status", "speech", "voice", "cast"] as const;
export type RunnerOp = (typeof RUNNER_OPS)[number];
/** What a runner may say it can do: the commands, and carrying its run log and taking quota snapshots. */
export const RUNNER_CAPABILITIES: readonly string[] = [...RUNNER_OPS, "run-log", "quota"];

/** The device is not the runner host it names, or that host is not one of the daemon's runner hosts. */
export const NOT_A_RUNNER = 4403;
/** A newer connection from the same host took over. */
export const REPLACED = 4409;

/** Nothing was sent: no runner connected for the host, one without the command, or one that did not answer a ping. */
export class RunnerUnavailable extends Error {}
/** The command was sent and no answer came: it may or may not have been applied on the runner's host. */
export class RunnerLost extends Error {}
/** The runner ran its checks and refused, or its command failed; its words. */
export class RunnerRefused extends Error {}

/** The remote listener's side of one runner connection (src/remote.ts). */
export type RunnerSocket = {
	send(value: unknown): void;
	end(code: number, reason: string): void;
	/** Whether a WebSocket ping is answered within MS. */
	ping(ms: number): Promise<boolean>;
};

export type RunnerConnection = { message(value: unknown): void; close(): void };

export type RunnerStatus = { host: string; since: string; capabilities: string[]; version?: string; runLog?: { log?: string; seq: number } };

type Link = {
	id: string;
	host: string;
	since: string;
	capabilities: Set<string>;
	version?: string;
	socket: RunnerSocket;
	pending: Map<string, { resolve(value: unknown): void; reject(error: Error): void }>;
	closed: boolean;
};

export type RunnerHubOptions = {
	/** This host, the daemon's: never a runner here. */
	host: string;
	/** The dispatch hosts that may connect as runners. */
	hosts: readonly string[];
	/** The daemon's state directory, for run-log mirrors. */
	state: string;
	log: Logger;
	/** Every account's quota, as GET /quota answers it; REFRESH asks for a new read. */
	quota?: (refresh: boolean) => Promise<unknown[]>;
	/** Single-writer Org authority on bot: executes runner-forwarded Org reads and writes under bot's lock. */
	org?: (request: OrgRequest, host: string, caller?: Partial<OrgCaller>) => Promise<unknown>;
	speechOffline?: () => void;
	/** A runner that takes June's voice connected, holding the recording ID ("" for none given). */
	voiceConnected?: (host: string, id: string) => void;
	/** A runner that takes the user's and the clankers' voices connected (src/cast.ts). */
	castConnected?: (host: string) => void;
	/** How often a snapshot is pushed to each runner; tests shorten it. */
	quotaEveryMs?: number;
	pingMs?: number;
	/** Run-log events accepted in one page. */
	maxEvents?: number;
};

export type RunnerHub = {
	/** Take a runner's hello, already authenticated as DEVICE; undefined after refusing it. */
	accept(hello: Record<string, unknown>, device: string, socket: RunnerSocket): RunnerConnection | undefined;
	connected(host: string): RunnerStatus | undefined;
	status(): RunnerStatus[];
	/** Send OP to HOST's runner and return its answer; see the error classes for what a failure means. */
	command(host: string, op: RunnerOp, request: Record<string, unknown>, timeoutMs?: number, signal?: AbortSignal): Promise<unknown>;
	close(): void;
};

/** How long each command may take on the owner: a stop waits for the worker to settle. */
const COMMAND_MS: Record<RunnerOp, number> = { "stop-task": 150_000, "pause-task": 130_000, "update-task": 130_000, "reassign-task": 130_000, "reschedule-task": 130_000, "remove-dependencies": 130_000, "check-worker": 20_000, "stop-worker": 150_000, "read-media": 60_000, "read-document": 20_000, "service-status": 4000, speech: 48_000, voice: 48_000, cast: 30_000 };

export function createRunnerHub(options: RunnerHubOptions): RunnerHub {
	const { log } = options;
	const links = new Map<string, Link>();
	const allowed = new Set(options.hosts.filter((h) => h !== options.host));
	const maxEvents = options.maxEvents ?? 500;

	const push = async (link: Link, refresh: boolean, id?: string) => {
		if (!options.quota || !link.capabilities.has("quota")) return;
		try {
			const quotas = await options.quota(refresh);
			if (!link.closed) link.socket.send({ type: "quota", ...(id ? { id } : {}), at: Date.now(), quotas });
			// What one host asked for is new to the others too.
			if (refresh) for (const other of links.values()) if (other !== link) void push(other, false);
		} catch (error) {
			log.warn("runner_quota_failed", { host: link.host, error: (error as Error).message.slice(0, 200) });
			if (!link.closed && id) link.socket.send({ type: "quota", id, error: "the daemon could not read quota" });
		}
	};
	const pusher = options.quota
		? setInterval(() => {
				for (const link of links.values()) void push(link, false);
			}, options.quotaEveryMs ?? 5 * 60_000)
		: undefined;
	pusher?.unref();

	const drop = (link: Link, why: string) => {
		if (link.closed) return;
		link.closed = true;
		if (links.get(link.host) === link) links.delete(link.host);
		for (const [, waiting] of link.pending) waiting.reject(new RunnerLost(why));
		link.pending.clear();
		if (link.capabilities.has("speech")) options.speechOffline?.();
	};

	const onOrgRequest = async (link: Link, value: Record<string, unknown>) => {
		const id = typeof value.id === "string" ? value.id : "";
		if (!id) return;
		const reply = (body: Record<string, unknown>) => {
			if (!link.closed) link.socket.send({ type: "org-reply", id, ...body });
		};
		if (!options.org) return reply({ ok: false, error: "this daemon does not serve Org authority requests" });
		const request = value.request;
		if (!request || typeof request !== "object" || Array.isArray(request))
			return reply({ ok: false, error: "org-request requires a request object" });
		const caller = value.caller && typeof value.caller === "object" && !Array.isArray(value.caller)
			? (value.caller as Partial<OrgCaller>)
			: undefined;
		try {
			const result = await options.org(request as OrgRequest, link.host, caller);
			reply({ ok: true, result });
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			const code = error instanceof OrgEditError ? error.exitCode : undefined;
			log.warn("runner_org_failed", { host: link.host, action: (request as { action?: unknown }).action, error: message.slice(0, 300) });
			reply({ ok: false, error: message.slice(0, 4000), ...(code !== undefined ? { code } : {}) });
		}
	};

	const onRunLog = (link: Link, value: Record<string, unknown>) => {
		if (!link.capabilities.has("run-log")) return;
		const { log: id, events } = value as { log?: unknown; events?: unknown };
		if (typeof id !== "string" || !Array.isArray(events) || events.length > maxEvents) {
			log.warn("runner_run_log_refused", { host: link.host, reason: "malformed page" });
			return link.socket.send({ type: "run-log-ack", error: "malformed page" });
		}
		try {
			const seq = mirrorRunEvents(mirrorFile(options.state, link.host), link.host, id, events as RunEvent[]);
			link.socket.send({ type: "run-log-ack", log: id, seq });
		} catch (error) {
			log.warn("runner_run_log_refused", { host: link.host, reason: (error as Error).message.slice(0, 200) });
			link.socket.send({ type: "run-log-ack", error: (error as Error).message.slice(0, 200) });
		}
	};

	return {
		accept(hello, device, socket) {
			const runner = hello.runner as { host?: unknown; capabilities?: unknown; version?: unknown; voice?: unknown } | undefined;
			const host = typeof runner?.host === "string" ? runner.host : undefined;
			// A runner is exactly the paired device of its own name, and only for a dispatch host other than this one.
			if (host === undefined || host !== device || !allowed.has(host) || hello.runnerProtocol !== RUNNER_PROTOCOL) {
				log.warn("runner_refused", { device, host, reason: host !== device ? "device is not that host" : !allowed.has(host ?? "") ? "not a runner host" : "protocol" });
				socket.end(NOT_A_RUNNER, host !== undefined && host === device && allowed.has(host) ? `runner protocol ${RUNNER_PROTOCOL} only` : "not a runner host for this device");
				return undefined;
			}
			const capabilities = new Set(Array.isArray(runner!.capabilities) ? runner!.capabilities.filter((c): c is string => typeof c === "string" && RUNNER_CAPABILITIES.includes(c)) : []);
			// Authentication above binds this host to its paired device, even for older runners.
			if (host !== "kit") capabilities.delete("speech");
			const old = links.get(host);
			const link: Link = { id: randomUUID(), host, since: new Date().toISOString(), capabilities, ...(typeof runner!.version === "string" ? { version: runner!.version.slice(0, 80) } : {}), socket, pending: new Map(), closed: false };
			if (old) {
				drop(old, `${host}'s runner reconnected before it answered; the command may or may not have been applied there`);
				old.socket.end(REPLACED, "replaced by a newer connection");
			}
			links.set(host, link);
			const position = mirrorPosition(mirrorFile(options.state, host));
			log.info("runner_connected", { host, capabilities: [...capabilities].join(" "), ...(link.version ? { version: link.version } : {}) });
			socket.send({ type: "welcome", requestId: String(hello.requestId ?? ""), host, runLog: position });
			void push(link, false);
			if (capabilities.has("voice")) options.voiceConnected?.(host, typeof runner!.voice === "string" ? runner!.voice : "");
			if (capabilities.has("cast")) options.castConnected?.(host);
			return {
				message(value) {
					if (link.closed || value === null || typeof value !== "object") return;
					const message = value as Record<string, unknown>;
					if (message.type === "result" && typeof message.id === "string") {
						const waiting = link.pending.get(message.id);
						if (!waiting) return;
						link.pending.delete(message.id);
						waiting.resolve(message);
					} else if (message.type === "run-log") onRunLog(link, message);
					else if (message.type === "quota-refresh" && typeof message.id === "string") void push(link, true, message.id);
					else if (message.type === "org-request" && typeof message.id === "string") void onOrgRequest(link, message);
				},
				close() {
					if (link.closed) return;
					log.info("runner_disconnected", { host, pending: link.pending.size });
					drop(link, `${host}'s runner disconnected before it answered; the command may or may not have been applied there`);
				},
			};
		},
		connected(host) {
			const link = links.get(host);
			return link && { host, since: link.since, capabilities: [...link.capabilities], ...(link.version ? { version: link.version } : {}), runLog: mirrorPosition(mirrorFile(options.state, host)) };
		},
		status() {
			return [...links.keys()].map((host) => this.connected(host)!);
		},
		async command(host, op, request, timeoutMs = COMMAND_MS[op], signal) {
			const link = links.get(host);
			if (link === undefined)
				throw new RunnerUnavailable(`${host}'s runner is not connected: ${host} may be asleep or offline, or run a June without the runner channel. Nothing was sent or changed.`);
			if (!link.capabilities.has(op))
				throw new RunnerUnavailable(`${host}'s runner does not support ${op} (its June is older). Nothing was sent or changed.`);
			// A laptop that went to sleep keeps a connection that looks open until its pings fail.
			if (!(await link.socket.ping(options.pingMs ?? 5_000)) || link.closed) {
				if (!link.closed) {
					drop(link, "no pong");
					link.socket.end(1001, "no pong");
				}
				throw new RunnerUnavailable(`${host} did not answer within ${(options.pingMs ?? 5_000) / 1000} s; it may be asleep. Nothing was sent or changed.`);
			}
			signal?.throwIfAborted();
			const id = randomUUID();
			const cancel = () => {
				if (op === "speech" && !link.closed) link.socket.send({ type: "cancel-speech", id });
			};
			signal?.addEventListener("abort", cancel);
			const answer = await new Promise<unknown>((resolve, reject) => {
				const timer = setTimeout(() => {
					link.pending.delete(id);
					reject(new RunnerLost(`${host}'s runner did not answer within ${Math.round(timeoutMs / 1000)} s; the command may or may not have been applied there`));
				}, timeoutMs);
				link.pending.set(id, {
					resolve: (value) => {
						clearTimeout(timer);
						resolve(value);
					},
					reject: (error) => {
						clearTimeout(timer);
						reject(error);
					},
				});
				log.info("runner_command", { host, op, id });
				link.socket.send({ type: "command", id, op, request });
			}).finally(() => signal?.removeEventListener("abort", cancel));
			const result = answer as { ok?: unknown; host?: unknown; result?: unknown; error?: unknown };
			if (result.host !== host) throw new RunnerLost(`the answer to ${op} did not come from ${host}; the command may or may not have been applied there`);
			if (result.ok !== true) throw new RunnerRefused(`${host}: ${typeof result.error === "string" ? result.error.slice(0, 2000) : "the command failed without saying why"}`);
			return result.result;
		},
		close() {
			if (pusher) clearInterval(pusher);
			for (const link of [...links.values()]) {
				drop(link, "the daemon stopped before the answer came; the command may or may not have been applied there");
				link.socket.end(1001, "daemon stopping");
			}
		},
	};
}
