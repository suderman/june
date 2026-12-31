// Board and tool edits share the daemon's Org worker. Its batch fallback runs the same Lisp commands.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, relative } from "node:path";
import { extractArtifacts, type OrgJournal, sha256Text } from "./org-journal.ts";
import { OrgWorkerDown, type OrgEngine } from "./org-worker.ts";
import { type Run, runProcess } from "./tools/herdr.ts";
import { user } from "./user.ts";

const ORG_EDIT = dirname(import.meta.dirname) + "/org/edit/org-edit";

export type JournalHook = {
	journal: OrgJournal;
	orgRoot: string;
	host: string;
	onOutOfBand?: (file: string, expectedSha256: string, actualSha256: string, op: string) => void;
};

function targetFileArg(args: readonly string[]): string | undefined {
	const cmd = args[0];
	if (!cmd || cmd === "date" || cmd === "receipt" || cmd === "create-project" || cmd === "plan" || cmd === "rotate" || cmd === "purge" || cmd === "dispatch" || cmd === "set-section" || cmd === "patch-file")
		return undefined;
	if (cmd === "queue-task" && args[1] === "--deployment") return args[2];
	if (cmd === "review") return args[2];
	return args[1];
}

export class TaskCommands {
	readonly #run: Run;
	readonly #worker: OrgEngine | undefined;
	readonly #env: readonly string[];
	readonly #journalHook: JournalHook | undefined;

	constructor(run: Run = runProcess, worker?: OrgEngine, env: readonly string[] = [], journalHook?: JournalHook) {
		this.#run = run;
		this.#worker = worker;
		this.#env = env;
		this.#journalHook = journalHook;
	}

	async edit(args: readonly string[], timeoutMs: number, board?: { wait: number; protected: string }, env?: Record<string, string | null>): Promise<string> {
		const tracked = this.#beforeTrack(args);
		let out: string;
		if (this.#worker) {
			try {
				out = await this.#worker.edit(args, board?.wait ?? 0, env);
				this.#afterTrack(tracked, args);
				return out;
			} catch (error) {
				if (!(error instanceof OrgWorkerDown)) throw error;
			}
		}
		// Tools retain the selected CLI and its version checks. The board's fallback
		// uses the org-edit shipped with the daemon, as it did before the worker.
		const extraEnv: string[] = [];
		if (env) {
			for (const [k, v] of Object.entries(env)) {
				if (v === null) extraEnv.push("-u", k);
				else extraEnv.push(`${k}=${v}`);
			}
		}
		const argv = board
			? ["env", ...extraEnv, ...this.#env, `ORG_EDIT_PROTECTED=${board.protected}`, `ORG_EDIT_WAIT=${board.wait}`, "bash", ORG_EDIT]
			: this.#env.length === 0 && extraEnv.length === 0 ? ["org-edit"] : ["env", ...extraEnv, ...this.#env, "org-edit"];
		out = await this.#run([...argv, ...args], timeoutMs);
		this.#afterTrack(tracked, args);
		return out;
	}

	async author<T>(...args: string[]): Promise<T> {
		const out = await this.edit(args, 120_000).catch((error: Error) => {
			if (/usage: org-edit todo\|schedule\|deadline/.test(error.message))
				throw new Error(`The installed org-edit cannot run ${args[0]} and wrote nothing. ${user()} needs to update June's Org commands.`);
			throw error;
		});
		try {
			return JSON.parse(out.trimEnd().split("\n").at(-1)!);
		} catch (cause) {
			throw new Error(`org-edit ${args[0]} did not return a result; retry the same request`, { cause });
		}
	}

	#beforeTrack(args: readonly string[]): { full: string; rel: string; beforeText?: string; preSha256?: string } | undefined {
		const hook = this.#journalHook;
		if (!hook) return undefined;
		const raw = targetFileArg(args);
		if (!raw || !raw.endsWith(".org")) return undefined;
		try {
			const root = realpathSync(hook.orgRoot);
			const full = existsSync(raw) ? realpathSync(raw) : raw;
			const rel = relative(root, full);
			if (rel.startsWith("..")) return undefined;
			const beforeText = existsSync(full) ? readFileSync(full, "utf8") : undefined;
			return { full, rel, beforeText, ...(beforeText !== undefined ? { preSha256: sha256Text(beforeText) } : {}) };
		} catch {
			return undefined;
		}
	}

	#afterTrack(tracked: { full: string; rel: string; beforeText?: string; preSha256?: string } | undefined, args: readonly string[]): void {
		const hook = this.#journalHook;
		if (!hook || !tracked || !existsSync(tracked.full)) return;
		try {
			const afterText = readFileSync(tracked.full, "utf8");
			const postSha256 = sha256Text(afterText);
			if (postSha256 === tracked.preSha256) return;
			const cmd = args[0] ?? "edit";
			const heading = args[0] === "queue-task" ? undefined : args[2];
			const rec = hook.journal.record({
				host: hook.host,
				file: tracked.rel,
				...(heading && heading.length < 200 ? { heading } : {}),
				op: `daemon:${cmd}`,
				preSha256: tracked.preSha256,
				postSha256,
				artifacts: extractArtifacts(tracked.beforeText, afterText, heading),
			});
			if (rec.outOfBand && rec.expectedSha256 && tracked.preSha256) {
				hook.onOutOfBand?.(tracked.rel, rec.expectedSha256, tracked.preSha256, `daemon:${cmd}`);
			}
		} catch {}
	}
}
