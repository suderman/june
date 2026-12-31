// Single-writer Org authority on bot (Layer 2): executes all automated and agent Org reads and writes under bot's
// single org-dispatch.lock (via OrgEngine / TaskCommands), preserves caller session identity and worker access
// controls, enforces path confinement under org.root, and records every write in bot's monotonic OrgJournal.
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { Config } from "./config.ts";
import { protectedOf } from "./config.ts";
import { extractArtifacts, OrgJournal, sha256Text } from "./org-journal.ts";
import type { Logger } from "./runtime.ts";
import type { TaskCommands } from "./task-commands.ts";
import { headings, locate, outline, subtree } from "./tools/org.ts";

export type OrgCaller = {
	/** Authenticated host name of the caller (always overwritten by bot's channel auth for remote calls). */
	host: string;
	/** True when the caller is a coding agent/worker terminal rather than June or Jon's interactive shell. */
	worker?: boolean;
	/** Optional stamped herdr-link ([[herdr:HOST/AGENT:UUID@TERM][LABEL]]) from the caller's host. */
	session?: string;
	/** Optional request/idempotency identifier for audit logging. */
	requestId?: string;
};

export type OrgRequest =
	| { action: "read"; file: string; heading?: string | number }
	| { action: "set-section"; file: string; heading: string; section: string; text: string; revision: string; append?: boolean; create?: boolean }
	| { action: "patch"; file: string; baseSha256: string; oldText?: string; newText: string; all?: boolean; create?: boolean }
	| { action: "edit"; args: string[]; wait?: number; specJson?: string }
	| { action: "dispatch"; subcommand: string; payload: Record<string, unknown> }
	| { action: "journal"; file?: string; limit?: number; verify?: boolean };

const HERDR_STAMP = /^\[\[herdr:[^\]\s]+\]\[[^\]]+\]\]$/;

const ALLOWED_EDIT_COMMANDS = new Set([
	"todo", "schedule", "deadline", "date", "id", "session",
	"update-task", "reschedule-task", "reassign-task", "pause-task", "remove-dependencies",
	"withdraw-question", "receipt", "reply", "checkbox", "archive", "trash", "restore",
	"queue-task", "create-project", "create-task", "add-task", "add-heading", "add-note", "plan",
	"review", "stop-task", "rotate", "purge",
]);

const READ_ONLY_DISPATCH = new Set(["task-state", "task-read"]);

/** Index of the Org file argument in `org-edit` argv, or undefined when the command takes no file argument. */
function fileArgIndex(args: readonly string[]): number | undefined {
	const cmd = args[0];
	if (!cmd || cmd === "date" || cmd === "create-project" || cmd === "plan" || cmd === "rotate" || cmd === "purge") return undefined;
	if (cmd === "queue-task" && args[1] === "--deployment") return 2;
	if (cmd === "receipt" || cmd === "review") return 2;
	return 1;
}

export class OrgAuthority {
	readonly #config: Config;
	readonly #commands: TaskCommands;
	readonly #journal: OrgJournal;
	readonly #log: Logger;
	readonly #onWrite?: (file?: string) => void;
	readonly #ownerCheckedDefault?: string;

	constructor(options: {
		config: Config;
		commands: TaskCommands;
		journal: OrgJournal;
		log: Logger;
		onWrite?: (file?: string) => void;
		ownerCheckedDefault?: string;
	}) {
		this.#config = options.config;
		this.#commands = options.commands;
		this.#journal = options.journal;
		this.#log = options.log;
		this.#onWrite = options.onWrite;
		this.#ownerCheckedDefault = options.ownerCheckedDefault;
	}

	get journal(): OrgJournal {
		return this.#journal;
	}

	/** Resolve a caller-provided Org path (relative to org.root, ~/org/..., or absolute under org.root) safely inside org.root. */
	resolveOrgPath(input: string, allowMissing = false): { full: string; rel: string } {
		if (typeof input !== "string" || input.trim() === "" || input.includes("\0") || /[\n\r]/.test(input))
			throw new Error("Org file path must be a non-empty single-line string");
		const root = realpathSync(this.#config.org.root);
		let raw = input.trim();
		if (raw.startsWith("~/org/")) raw = raw.slice("~/org/".length);
		else if (raw.startsWith("org/")) raw = raw.slice("org/".length);
		let candidate: string;
		if (isAbsolute(raw)) {
			// Accept absolute paths inside this host's org.root, or rewrite /home/<user>/org/... from another host.
			if (raw.startsWith(`${root}/`)) candidate = raw;
			else {
				const marker = /\/org\/(.+\.org)$/.exec(raw);
				if (marker) candidate = join(root, marker[1]!);
				else throw new Error(`${input} is outside Org root ${root}`);
			}
		} else {
			candidate = resolve(root, raw);
		}
		let full: string;
		if (existsSync(candidate)) {
			full = realpathSync(candidate);
		} else if (allowMissing) {
			let ancestor = dirname(candidate);
			while (!existsSync(ancestor) && ancestor !== dirname(ancestor)) ancestor = dirname(ancestor);
			if (!existsSync(ancestor)) throw new Error(`No existing parent directory for ${input}`);
			const realAncestor = realpathSync(ancestor);
			if (realAncestor !== root && !realAncestor.startsWith(`${root}/`)) throw new Error(`${input} escapes Org root`);
			full = join(realAncestor, relative(ancestor, candidate));
		} else {
			throw new Error(`No such Org file: ${input}`);
		}
		const rel = relative(root, full);
		if (rel.startsWith("..") || isAbsolute(rel) || !full.endsWith(".org"))
			throw new Error(`${input} is not an Org file under ${root}`);
		return { full, rel };
	}

	async handle(request: OrgRequest, caller: OrgCaller): Promise<unknown> {
		if (!request || typeof request !== "object") throw new Error("Org request must be an object");
		if (caller.session !== undefined && !HERDR_STAMP.test(caller.session))
			throw new Error(`Invalid caller session link: ${caller.session}`);

		switch (request.action) {
			case "read":
				return this.#read(request);
			case "set-section":
				return this.#setSection(request, caller);
			case "patch":
				return this.#patch(request, caller);
			case "edit":
				return this.#edit(request, caller);
			case "dispatch":
				return this.#dispatch(request, caller);
			case "journal":
				return request.verify
					? this.#journal.verify(this.#config.org.root, { ...(request.file ? { file: request.file } : {}), ...(request.limit ? { limit: request.limit } : {}) })
					: { entries: this.#journal.list({ ...(request.file ? { file: request.file } : {}), ...(request.limit ? { limit: request.limit } : {}) }) };
			default:
				throw new Error(`Unknown Org action: ${String((request as { action?: unknown }).action)}`);
		}
	}

	#read(request: Extract<OrgRequest, { action: "read" }>) {
		const { full, rel } = this.resolveOrgPath(request.file, false);
		const text = readFileSync(full, "utf8");
		const fileSha256 = sha256Text(text);
		if (request.heading === undefined) {
			return { file: rel, sha256: fileSha256, text };
		}
		const lines = text.split("\n");
		const line = locate(lines, request.heading, rel);
		const { start, end } = subtree(lines, line);
		const subLines = lines.slice(start - 1, end);
		const subText = subLines.join("\n").replace(/\n+$/, "");
		const rootLevel = outline(lines, start).at(-1)?.level ?? 1;
		const sections = headings(subLines)
			.filter((h) => h.line > 1 && h.level === rootLevel + 1)
			.map((h) => h.title);
		return {
			file: rel,
			line: start,
			outline: outline(lines, start).map((h) => h.title).join(" / "),
			revision: sha256Text(subText),
			fileSha256,
			sections,
			text: subText,
		};
	}

	async #setSection(request: Extract<OrgRequest, { action: "set-section" }>, caller: OrgCaller) {
		const { full, rel } = this.resolveOrgPath(request.file, false);
		const payload = JSON.stringify({
			revision: request.revision,
			text: request.text,
			...(request.append ? { append: true } : {}),
			...(request.create === false ? { create: false } : {}),
		});
		const out = await this.#runTracked({
			full,
			rel,
			op: "set-section",
			heading: request.heading,
			caller,
			wait: 25,
			args: ["set-section", full, request.heading, request.section, payload],
		});
		return JSON.parse(out.trimEnd().split("\n").at(-1)!);
	}

	async #patch(request: Extract<OrgRequest, { action: "patch" }>, caller: OrgCaller) {
		const allowMissing = request.create === true && request.baseSha256 === "none";
		const { full, rel } = this.resolveOrgPath(request.file, allowMissing);
		const payload = JSON.stringify({
			baseSha256: request.baseSha256,
			...(request.oldText !== undefined ? { oldText: request.oldText } : {}),
			newText: request.newText,
			...(request.all ? { all: true } : {}),
			...(request.create ? { create: true } : {}),
		});
		const out = await this.#runTracked({
			full,
			rel,
			op: "patch",
			caller,
			wait: 25,
			args: ["patch-file", full, payload],
		});
		return JSON.parse(out.trimEnd().split("\n").at(-1)!);
	}

	async #edit(request: Extract<OrgRequest, { action: "edit" }>, caller: OrgCaller) {
		if (!Array.isArray(request.args) || request.args.length === 0 || !request.args.every((a) => typeof a === "string"))
			throw new Error("edit requires a non-empty string args list");
		const cmd = request.args[0]!;
		if (!ALLOWED_EDIT_COMMANDS.has(cmd)) throw new Error(`org-edit command not allowed: ${cmd}`);
		const args = request.args.slice();
		const wait = typeof request.wait === "number" && request.wait >= 0 ? Math.min(request.wait, 900) : 25;

		// Handle plan with inline spec JSON cleanly via a private temporary file on bot.
		if (cmd === "plan" && typeof request.specJson === "string") {
			const dir = mkdtempSync(join(tmpdir(), "june-org-plan-"));
			try {
				const specPath = join(dir, "plan.json");
				writeFileSync(specPath, request.specJson, { mode: 0o600 });
				const out = await this.#commands.edit(["plan", specPath], (wait + 90) * 1000, { wait, protected: protectedOf(this.#config.org).join(":") }, this.#callerEnv(caller));
				this.#onWrite?.();
				return { out };
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		}

		let target: { full: string; rel: string } | undefined;
		const idx = fileArgIndex(args);
		if (idx !== undefined && args[idx] !== undefined) {
			target = this.resolveOrgPath(args[idx]!, false);
			args[idx] = target.full;
		}
		if (cmd === "session" && args.length === 3 && caller.session) {
			args.push(caller.session);
		}
		const heading = idx !== undefined && args[idx + 1] ? args[idx + 1] : undefined;
		if (cmd === "date" || cmd === "receipt") {
			const out = await this.#commands.edit(args, 60_000, undefined, this.#callerEnv(caller));
			return { out };
		}
		const out = target
			? await this.#runTracked({ full: target.full, rel: target.rel, op: `edit:${cmd}`, heading, caller, wait, args })
			: await this.#commands.edit(args, (wait + 90) * 1000, { wait, protected: protectedOf(this.#config.org).join(":") }, this.#callerEnv(caller));

		// Preserve caller session identity on `org-edit todo`: link caller.session in :SESSIONS: under bot's lock.
		if (cmd === "todo" && target && heading && caller.session) {
			try {
				await this.#runTracked({
					full: target.full,
					rel: target.rel,
					op: "edit:session",
					heading,
					caller,
					wait: 10,
					args: ["session", target.full, heading, caller.session],
				});
			} catch (error) {
				this.#log.warn("org_authority_session_link_failed", { file: target.rel, heading, host: caller.host, error: (error as Error).message });
			}
		}
		if (!target) this.#onWrite?.();
		return { out };
	}

	async #dispatch(request: Extract<OrgRequest, { action: "dispatch" }>, caller: OrgCaller) {
		const sub = request.subcommand;
		if (typeof sub !== "string" || !/^[a-z-]+$/.test(sub)) throw new Error(`Invalid dispatch subcommand: ${String(sub)}`);
		const payload: Record<string, unknown> = { ...(request.payload ?? {}) };
		let target: { full: string; rel: string } | undefined;
		if (typeof payload.file === "string" && payload.file.trim() !== "") {
			target = this.resolveOrgPath(payload.file, false);
			payload.file = target.full;
		}
		const args = ["dispatch", sub, JSON.stringify(payload)];
		if (READ_ONLY_DISPATCH.has(sub)) {
			const out = await this.#commands.edit(args, 60_000, undefined, this.#callerEnv(caller));
			return JSON.parse(out.trimEnd().split("\n").at(-1)!);
		}
		const heading = typeof payload.id === "string" ? `id:${payload.id}` : typeof payload.heading === "string" ? payload.heading : undefined;
		const out = target
			? await this.#runTracked({ full: target.full, rel: target.rel, op: `dispatch:${sub}`, heading, caller, wait: 25, args })
			: await this.#runDispatchLookupTracked({ op: `dispatch:${sub}`, heading, caller, wait: 25, args, id: typeof payload.id === "string" ? payload.id : undefined });
		return JSON.parse(out.trimEnd().split("\n").at(-1)!);
	}

	#callerEnv(caller: OrgCaller): Record<string, string | null> {
		const env: Record<string, string | null> = {
			ORG_EDIT_CALLER_WORKER: caller.worker ? "1" : "0",
			ORG_EDIT_PROTECTED: protectedOf(this.#config.org).join(":"),
		};
		if (caller.session) env.ORG_EDIT_SESSION = caller.session;
		else env.ORG_EDIT_SESSION = null;
		if (this.#ownerCheckedDefault) env.ORG_EDIT_OWNER_CHECKED = this.#ownerCheckedDefault;
		return env;
	}

	async #runTracked(opts: {
		full: string;
		rel: string;
		op: string;
		heading?: string;
		caller: OrgCaller;
		wait: number;
		args: string[];
	}): Promise<string> {
		const beforeText = existsSync(opts.full) ? readFileSync(opts.full, "utf8") : undefined;
		const preSha256 = beforeText !== undefined ? sha256Text(beforeText) : undefined;
		const out = await this.#commands.edit(
			opts.args,
			(opts.wait + 90) * 1000,
			{ wait: opts.wait, protected: protectedOf(this.#config.org).join(":") },
			this.#callerEnv(opts.caller),
		);
		if (existsSync(opts.full)) {
			const afterText = readFileSync(opts.full, "utf8");
			const postSha256 = sha256Text(afterText);
			if (preSha256 !== postSha256) {
				const rec = this.#journal.record({
					host: opts.caller.host,
					session: opts.caller.session,
					file: opts.rel,
					heading: opts.heading,
					op: opts.op,
					requestId: opts.caller.requestId,
					preSha256,
					postSha256,
					artifacts: extractArtifacts(beforeText, afterText, opts.heading),
				});
				if (rec.outOfBand) {
					this.#log.warn("org_out_of_band_write", {
						file: opts.rel,
						op: opts.op,
						host: opts.caller.host,
						expectedSha256: rec.expectedSha256,
						actualSha256: preSha256,
					});
				}
				this.#onWrite?.(opts.rel);
			}
		}
		return out;
	}

	async #runDispatchLookupTracked(opts: {
		op: string;
		heading?: string;
		caller: OrgCaller;
		wait: number;
		args: string[];
		id?: string;
	}): Promise<string> {
		// Commands like finish/retry find the task's file by ID on bot.
		let target: { full: string; rel: string; beforeText: string; preSha256: string } | undefined;
		if (opts.id) {
			const found = this.#findFileById(opts.id);
			if (found) {
				const beforeText = readFileSync(found.full, "utf8");
				target = { ...found, beforeText, preSha256: sha256Text(beforeText) };
			}
		}
		const out = await this.#commands.edit(
			opts.args,
			(opts.wait + 90) * 1000,
			{ wait: opts.wait, protected: protectedOf(this.#config.org).join(":") },
			this.#callerEnv(opts.caller),
		);
		if (target && existsSync(target.full)) {
			const afterText = readFileSync(target.full, "utf8");
			const postSha256 = sha256Text(afterText);
			if (postSha256 !== target.preSha256) {
				const rec = this.#journal.record({
					host: opts.caller.host,
					session: opts.caller.session,
					file: target.rel,
					heading: opts.heading,
					op: opts.op,
					requestId: opts.caller.requestId,
					preSha256: target.preSha256,
					postSha256,
					artifacts: extractArtifacts(target.beforeText, afterText, opts.heading),
				});
				if (rec.outOfBand) {
					this.#log.warn("org_out_of_band_write", {
						file: target.rel,
						op: opts.op,
						host: opts.caller.host,
						expectedSha256: rec.expectedSha256,
						actualSha256: target.preSha256,
					});
				}
			}
		}
		this.#onWrite?.(target?.rel);
		return out;
	}

	#findFileById(id: string): { full: string; rel: string } | undefined {
		try {
			const list = readFileSync(this.#config.org.agendaFiles, "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
			const re = new RegExp(`^[ \\t]*:ID:[ \\t]+${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[ \\t]*$`, "m");
			const root = realpathSync(this.#config.org.root);
			for (const file of list) {
				if (!existsSync(file)) continue;
				const text = readFileSync(file, "utf8");
				if (re.test(text)) {
					const full = realpathSync(file);
					return { full, rel: relative(root, full) };
				}
			}
		} catch {}
		return undefined;
	}
}
