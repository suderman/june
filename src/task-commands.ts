// Board and tool edits share the daemon's Org worker. Its batch fallback runs the same Lisp commands.
import { dirname, join } from "node:path";
import { OrgWorkerDown, type OrgEngine } from "./org-worker.ts";
import { type Run, runProcess } from "./tools/herdr.ts";
import { user } from "./user.ts";

const ORG_EDIT = join(dirname(import.meta.dirname), "org/edit/org-edit");

export class TaskCommands {
	readonly #run: Run;
	readonly #worker: OrgEngine | undefined;
	readonly #env: readonly string[];

	constructor(run: Run = runProcess, worker?: OrgEngine, env: readonly string[] = []) {
		this.#run = run;
		this.#worker = worker;
		this.#env = env;
	}

	async edit(args: readonly string[], timeoutMs: number, board?: { wait: number; protected: string }): Promise<string> {
		if (this.#worker) {
			try {
				return await this.#worker.edit(args, board?.wait ?? 0);
			} catch (error) {
				if (!(error instanceof OrgWorkerDown)) throw error;
			}
		}
		// Tools retain the selected CLI and its version checks. The board's fallback
		// uses the org-edit shipped with the daemon, as it did before the worker.
		const argv = board
			? ["env", ...this.#env, `ORG_EDIT_PROTECTED=${board.protected}`, `ORG_EDIT_WAIT=${board.wait}`, "bash", ORG_EDIT]
			: this.#env.length === 0 ? ["org-edit"] : ["env", ...this.#env, "org-edit"];
		return this.#run([...argv, ...args], timeoutMs);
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
}
