// June's long-running Emacs for Org (org/server/june-org-server.el): the board's edits and agenda reads go to one
// Emacs that stays up, instead of a batch Emacs per call that spends most of its time starting, loading Org and reading
// every agenda file. Requests go one at a time. An edit holds the dispatcher's lock around it, as the org-edit wrapper
// does, waiting its turn behind a dispatcher pass. A request that hangs, or an Emacs that dies, is restarted; a caller
// that gets OrgWorkerDown falls back to the one-off commands.
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import type { Logger } from "./runtime.ts";

const REPO = dirname(import.meta.dirname);
const ORG = join(REPO, "org");

/** The worker could not answer: not started, crashed, or timed out. Callers use the one-off commands instead. */
export class OrgWorkerDown extends Error {}

/** org-edit's own refusal, with the exit code the wrapper would give: 75 when the dispatcher held the lock. */
export class OrgEditError extends Error {
	readonly exitCode: number;
	constructor(message: string, exitCode = 1) {
		super(message);
		this.exitCode = exitCode;
	}
}

/** What the daemon, the boards and the tools need from an Org engine: this one, or the host runner's (src/host.ts). */
export type OrgEngine = Pick<OrgWorker, "edit" | "agenda" | "stop">;

type Pending = { resolve: (out: string) => void; reject: (error: Error) => void; timer: NodeJS.Timeout; timeout?: OrgWorkerDown };

export type OrgWorkerOptions = {
	log: Logger;
	/** Environment for the Emacs and the lock, such as ORG_EDIT_PROTECTED and TZDIR. */
	env?: NodeJS.ProcessEnv;
	/** How long one request may take. */
	timeoutMs?: number;
	/** Requests before the Emacs is replaced, so nothing it holds grows without end. */
	recycleAfter?: number;
	/** The argv that runs the server; tests may replace it. */
	argv?: string[];
};

export class OrgWorker {
	readonly #o: Required<Omit<OrgWorkerOptions, "argv">> & { argv: string[] };
	#child: ChildProcess | undefined;
	#pending = new Map<number, Pending>();
	#next = 0;
	#served = 0;
	#queue: Promise<unknown> = Promise.resolve();
	#stopped = false;

	constructor(options: OrgWorkerOptions) {
		const env: NodeJS.ProcessEnv = { ...process.env, ...options.env };
		// OrgWorker runs for June's daemon, never as a coding worker inheriting an hc terminal.
		for (const key of ["HC_TERMINAL_ID", "CLAUDECODE", "PI_SESSION_ID"]) {
			if (!options.env?.[key]) delete env[key];
		}
		// org-dispatch.el checks configured zone data; NixOS keeps zone data in /etc/zoneinfo, not the libc default.
		if (!env.TZDIR && !existsSync("/usr/share/zoneinfo") && existsSync("/etc/zoneinfo")) env.TZDIR = "/etc/zoneinfo";
		this.#o = {
			log: options.log,
			env,
			timeoutMs: options.timeoutMs ?? 60_000,
			recycleAfter: options.recycleAfter ?? 500,
			argv: options.argv ?? ["emacs", "-Q", "--batch", "-L", join(ORG, "dispatch"), "-L", join(ORG, "edit"), "-L", join(ORG, "agenda"), "-L", join(ORG, "server"), "-l", "june-org-server", "-f", "june-org-serve"],
		};
	}

	/** One org-edit command (ARGS as the wrapper takes them), under the dispatcher's lock; resolves with what it printed. */
	edit(args: readonly string[], lockWaitS: number, env?: Record<string, string | null>): Promise<string> {
		return this.#serial(() => this.#request("edit", args, lockWaitS, env));
	}

	/** The agenda export's JSON for the agenda files listed in LIST, for DAYS days from today. */
	agenda(list: string, days: number): Promise<string> {
		return this.#serial(() => this.#request("agenda", [list, String(days)]));
	}

	/** The running Emacs's pid, if one is up. */
	get pid(): number | undefined {
		return this.#child?.pid;
	}

	stop(): void {
		this.#stopped = true;
		this.#child?.stdin?.end();
		this.#child?.kill();
	}

	#serial<T>(work: () => Promise<T>): Promise<T> {
		const run = this.#queue.then(work, work);
		this.#queue = run.catch(() => {});
		return run;
	}

	#start(): ChildProcess {
		if (this.#stopped) throw new OrgWorkerDown("June's Org worker is stopped");
		const [command, ...args] = this.#o.argv;
		const child = spawn(command!, args, { stdio: ["pipe", "pipe", "pipe"], env: this.#o.env });
		child.on("error", (error) => this.#fail(child, new OrgWorkerDown(`June's Org worker did not start: ${error.message}`)));
		child.on("exit", (code) => this.#fail(child, new OrgWorkerDown(`June's Org worker exited (${code})`)));
		child.stdin!.on("error", () => {}); // A dead worker closes stdin before its exit event.
		child.stderr!.on("data", () => {});
		createInterface({ input: child.stdout! }).on("line", (line) => {
			let answer: { id?: number; ok?: boolean; out?: string; error?: string; code?: number };
			try {
				answer = JSON.parse(Buffer.from(line, "base64").toString("utf8"));
			} catch {
				return;
			}
			const pending = this.#pending.get(answer.id ?? -1);
			if (!pending || pending.timeout) return;
			this.#pending.delete(answer.id!);
			clearTimeout(pending.timer);
			if (answer.ok) pending.resolve(answer.out ?? "");
			else pending.reject(new OrgEditError(answer.error ?? "org-edit failed without saying why", answer.code));
		});
		this.#child = child;
		this.#served = 0;
		this.#o.log.info("org_worker_started", { pid: child.pid });
		return child;
	}

	#fail(child: ChildProcess, error: Error): void {
		if (this.#child !== child) return;
		this.#child = undefined;
		for (const [id, pending] of this.#pending) {
			clearTimeout(pending.timer);
			pending.reject(pending.timeout ?? error);
			this.#pending.delete(id);
		}
	}

	#request(op: string, args: readonly string[], lockWait = 0, env?: Record<string, string | null>): Promise<string> {
		if (this.#stopped) throw new OrgWorkerDown("June's Org worker is stopped");
		if (this.#child && this.#served >= this.#o.recycleAfter) {
			this.#child.stdin?.end();
			this.#child = undefined;
		}
		const child = this.#child ?? this.#start();
		this.#served++;
		const id = ++this.#next;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.#o.log.warn("org_worker_timeout", { op });
				this.#pending.get(id)!.timeout = new OrgWorkerDown(`June's Org worker took over ${(this.#o.timeoutMs + lockWait * 1000) / 1000} s`);
				// Wait for exit before retrying. Emacs owns the lock until the edit finishes or its pipe closes.
				child.kill("SIGKILL");
			}, this.#o.timeoutMs + lockWait * 1000);
			this.#pending.set(id, { resolve, reject, timer });
			const payload: Record<string, unknown> = { id, op, args, lockWait };
			if (env && Object.keys(env).length > 0) payload.env = env;
			child.stdin!.write(`${Buffer.from(JSON.stringify(payload), "utf8").toString("base64")}\n`);
		});
	}
}
