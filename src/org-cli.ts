// `june org`: single-writer Org CLI (Layer 2). Routes authoritative reads, heading-scoped CAS prose edits,
// file-CAS patches, org-edit commands, and remote org-dispatch mutations to bot's single locked writer while
// preserving caller session identity (herdr-link stamp) and worker access controls. Fails closed when bot is
// unreachable on non-bot hosts (never falls back to writing local ~/org).
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { daemonHost, loadConfig, paths, protectedInFile, readConfigFile, shortHostname, topologyOf } from "./config.ts";
import { hostOfDestination } from "../shared/daemon-address.ts";
import { hostRequest, hostSocket, HostUnavailable, PreferredEngine } from "./host.ts";
import { OrgAuthority, type OrgCaller, type OrgRequest } from "./org-authority.ts";
import { checkClaudeHook, checkFileWrite, checkShellCommand, remoteWriterHost } from "./org-guard.ts";
import { OrgJournal } from "./org-journal.ts";
import { OrgEditError, OrgWorker } from "./org-worker.ts";
import { Client } from "./protocol.ts";
import { createLogger } from "./runtime.ts";
import { TaskCommands } from "./task-commands.ts";

const HERDR_STAMP = /^\[\[herdr:[^\]\s]+\]\[[^\]]+\]\]$/;

export class OrgRemoteUnavailable extends Error {}

export function orgUsage(): string {
	return `usage:
  june org read FILE [HEADING] [--json]
  june org set-section FILE HEADING SECTION --revision SHA256 (--text TEXT | --file PATH | --stdin) [--append] [--no-create] [--json]
  june org patch FILE --base-sha256 SHA256 (--old TEXT --new TEXT | --old-file PATH --new-file PATH | --create (--text TEXT | --file PATH)) [--all] [--json]
  june org edit <org-edit args...>
  june org dispatch <subcommand> <json>
  june org journal [--file FILE] [--verify] [--limit N] [--json]
  june org guard [--path PATH | --command CMD | --claude-hook] [--json]
  june org writer-host`;
}

/**
 * Identify the calling terminal on THIS host (kit/cog/bot) before forwarding to bot:
 * - worker: true if this terminal belongs to a coding agent (matching org-edit--worker-p, failing closed if hc cannot identify it)
 * - session: stamped [[herdr:HOST/AGENT:UUID@TERM][LABEL]] from ORG_EDIT_SESSION or local `herdr-link stamp`
 */
export function detectCaller(options: {
	env?: NodeJS.ProcessEnv;
	needSession?: boolean;
	sessionRole?: string;
	requireSession?: boolean;
	herdrLinkBin?: string;
} = {}): OrgCaller {
	const env = options.env ?? process.env;
	const host = shortHostname();
	let worker = env.ORG_EDIT_CALLER_WORKER === "1";
	if (!worker && env.HC_TERMINAL_ID) {
		if (env.PI_SESSION_ID || env.CLAUDECODE || env.CODEX_SESSION_ID || env.CODEX_THREAD_ID || env.ANTIGRAVITY_CONVERSATION_ID) {
			worker = true;
		} else {
			try {
				const out = execFileSync("hc", ["get", "--json", env.HC_TERMINAL_ID], { encoding: "utf8", timeout: 5_000, stdio: ["ignore", "pipe", "pipe"] });
				const rec = JSON.parse(out) as { labels?: Record<string, string> };
				if (rec.labels?.["org.session"]) worker = true;
			} catch {
				throw new Error("hc did not identify the caller; refusing state write");
			}
		}
	}

	let session: string | undefined;
	if (!env.ORG_EDIT_NO_SESSION && (options.needSession || options.requireSession)) {
		if (env.ORG_EDIT_SESSION) {
			if (!HERDR_STAMP.test(env.ORG_EDIT_SESSION)) {
				if (options.requireSession) throw new Error(`ORG_EDIT_SESSION is not a herdr link: ${env.ORG_EDIT_SESSION}`);
				console.error(`org-edit: ORG_EDIT_SESSION is not a herdr link: ${env.ORG_EDIT_SESSION}`);
			} else {
				session = env.ORG_EDIT_SESSION;
			}
		} else if (env.HC_TERMINAL_ID) {
			const bin = options.herdrLinkBin ?? "herdr-link";
			const stampArgs = options.sessionRole ? ["stamp", options.sessionRole] : ["stamp"];
			try {
				const stamped = execFileSync(bin, stampArgs, { encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "pipe"] }).trim();
				if (HERDR_STAMP.test(stamped)) session = stamped;
			} catch (error) {
				if (options.requireSession) throw new Error((error as { stderr?: string }).stderr?.trim() || (error as Error).message);
			}
		} else if (options.requireSession) {
			throw new Error("not in an hc terminal; pass ORG_EDIT_SESSION=\"$(herdr-link stamp)\" from the agent's own");
		}
	}

	return { host, ...(worker ? { worker: true } : {}), ...(session ? { session } : {}) };
}

function daemonHttpBase(p: ReturnType<typeof paths>, env: NodeJS.ProcessEnv): { host: string; url: string } | undefined {
	let topology: ReturnType<typeof topologyOf> = {};
	try {
		topology = topologyOf(readConfigFile(p).topology);
	} catch {}
	const target = daemonHost(env, topology);
	if (!target) return undefined;
	const host = hostOfDestination(target);
	const base = (env.JUNE_DAEMON_URL?.trim() || topology.daemonUrl || `https://june.${host}`)
		.replace(/^wss:/, "https:")
		.replace(/^ws:/, "http:")
		.replace(/\/+$/, "");
	return { host, url: base };
}

/**
 * Send an OrgRequest to the authoritative writer (bot).
 * On non-bot hosts: tries local host.sock (/runner channel), then direct authenticated POST /org to bot.
 * NEVER falls back to local disk writes when bot is unreachable.
 */
export async function sendOrgRequest(
	request: OrgRequest,
	caller: OrgCaller,
	options: { env?: NodeJS.ProcessEnv; timeoutMs?: number } = {},
): Promise<unknown> {
	const env = options.env ?? process.env;
	const timeoutMs = options.timeoutMs ?? 130_000;
	const p = paths(env);
	const writer = remoteWriterHost({ env });

	if (writer !== undefined) {
		// Path 1: persistent authenticated runner channel via local june-host socket.
		const sock = hostSocket(p, env);
		try {
			const reply = await hostRequest(sock, { op: "org", org: request, caller, timeoutMs }, timeoutMs + 10_000);
			if (reply.ok) return reply.result;
			if (!reply.unavailable) {
				if (reply.lost) throw new OrgRemoteUnavailable(reply.error ?? "runner channel lost before bot answered");
				throw new OrgEditError(reply.error ?? "bot refused the Org request", reply.code ?? 1);
			}
		} catch (error) {
			if (!(error instanceof HostUnavailable)) throw error;
		}

		// Path 2: direct paired HTTPS/HTTP POST /org to bot (when host.sock is down; still 100% through bot).
		const remote = daemonHttpBase(p, env);
		const tokenFile = env.JUNE_RUNNER_TOKEN_FILE || env.JUNE_DESKTOP_TOKEN_FILE || join(env.HOME || homedir(), ".local/state/june-desktop/token");
		if (!remote || !existsSync(tokenFile)) {
			throw new OrgRemoteUnavailable(
				`Cannot reach Org writer ${writer} (host runner unavailable and no device token at ${tokenFile}); nothing was written locally.`,
			);
		}
		const token = readFileSync(tokenFile, "utf8").trim();
		const url = `${remote.url}/org`;
		let response: Response;
		try {
			response = await fetch(url, {
				method: "POST",
				headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
				body: JSON.stringify({ request, caller }),
				signal: AbortSignal.timeout(timeoutMs),
			});
		} catch (error) {
			throw new OrgRemoteUnavailable(
				`Cannot reach Org writer ${writer} at ${url} (${(error as Error).message}); nothing was written locally.`,
			);
		}
		const body = (await response.json().catch(() => ({}))) as { ok?: boolean; result?: unknown; error?: string; code?: number };
		if (response.ok && body.ok === true) return body.result;
		throw new OrgEditError(body.error ?? `Org writer ${writer} failed (HTTP ${response.status})`, body.code ?? (response.status === 503 ? 75 : 1));
	}

	// Local writer host (bot, or isolated local test with JUNE_LOCAL=1): prefer running daemon Unix socket.
	if (existsSync(p.socket)) {
		try {
			const client = await Client.open(p.socket, 5_000);
			try {
				const reply = await client.request({ op: "org", requestId: randomUUID(), request, caller });
				if (reply.type === "org") return reply.result;
				if (reply.type === "error") throw new OrgEditError(reply.message, /busy|held the file/i.test(reply.message) ? 75 : 1);
				throw new Error(`Unexpected daemon reply: ${reply.type}`);
			} finally {
				client.close();
			}
		} catch (error) {
			if (error instanceof OrgEditError) throw error;
			// Fall through to local locked OrgAuthority on the writer host itself if the daemon socket is stale/down.
		}
	}

	// Direct locked execution on the writer host itself (never reached on non-bot hosts!).
	const log = createLogger({ level: "warn", sink: () => {} });
	const config = loadConfig(p, env);
	const expect = { configDir: p.config, protected: protectedInFile(p).join(":") };
	const worker = new OrgWorker({ log, env: { ...env, JUNE_CONFIG_DIR: p.config, ORG_EDIT_PROTECTED: expect.protected } });
	const engine = new PreferredEngine({ socket: hostSocket(p, env), local: worker, expect, log });
	const commands = new TaskCommands(undefined, engine, [`JUNE_CONFIG_DIR=${p.config}`, `ORG_EDIT_PROTECTED=${expect.protected}`]);
	const authority = new OrgAuthority({ config, commands, journal: new OrgJournal(p.database), log });
	try {
		return await authority.handle(request, caller);
	} finally {
		engine.stop();
	}
}

function takeFlag(args: string[], flag: string): string | undefined {
	const i = args.indexOf(flag);
	if (i < 0) return undefined;
	if (i + 1 >= args.length) throw new Error(`${flag} requires a value`);
	const val = args[i + 1]!;
	args.splice(i, 2);
	return val;
}

function takeBool(args: string[], flag: string): boolean {
	const i = args.indexOf(flag);
	if (i < 0) return false;
	args.splice(i, 1);
	return true;
}

export async function orgCommand(rawArgs: string[], json: boolean): Promise<number> {
	const args = rawArgs.slice();
	const sub = args.shift();
	if (!sub || sub === "help" || sub === "--help" || sub === "-h") {
		console.log(orgUsage());
		return 0;
	}

	try {
		if (sub === "writer-host") {
			const writer = remoteWriterHost();
			if (writer) {
				console.log(writer);
				return 0;
			}
			return 1;
		}

		if (sub === "guard") {
			const claudeHook = takeBool(args, "--claude-hook");
			const filePath = takeFlag(args, "--path");
			const cmd = takeFlag(args, "--command");
			let res;
			if (claudeHook) {
				const raw = readFileSync(0, "utf8").trim();
				const payload = raw ? (JSON.parse(raw) as { tool_name?: string; tool_input?: Record<string, unknown> }) : {};
				res = checkClaudeHook(payload);
			} else if (filePath !== undefined) {
				res = checkFileWrite(filePath);
			} else if (cmd !== undefined) {
				res = checkShellCommand(cmd);
			} else {
				console.error(orgUsage());
				return 2;
			}
			if (json) console.log(JSON.stringify(res));
			else if (!res.allowed) console.error(res.reason);
			return res.allowed ? 0 : 2;
		}

		if (sub === "read") {
			const file = args[0];
			if (!file) {
				console.error("usage: june org read FILE [HEADING] [--json]");
				return 2;
			}
			const headingArg = args[1];
			const heading = headingArg !== undefined ? (/^\d+$/.test(headingArg) ? Number(headingArg) : headingArg) : undefined;
			const caller = detectCaller();
			const res = (await sendOrgRequest({ action: "read", file, ...(heading !== undefined ? { heading } : {}) }, caller)) as Record<string, unknown>;
			if (json) {
				console.log(JSON.stringify(res, null, 2));
			} else {
				if (typeof res.revision === "string") console.error(`# ${res.file} line=${res.line} revision=${res.revision} fileSha256=${res.fileSha256}`);
				else console.error(`# ${res.file} sha256=${res.sha256}`);
				process.stdout.write(String(res.text ?? ""));
				if (!String(res.text ?? "").endsWith("\n")) process.stdout.write("\n");
			}
			return 0;
		}

		if (sub === "set-section") {
			const revision = takeFlag(args, "--revision");
			const textArg = takeFlag(args, "--text");
			const fileArg = takeFlag(args, "--file");
			const fromStdin = takeBool(args, "--stdin");
			const append = takeBool(args, "--append");
			const noCreate = takeBool(args, "--no-create");
			const [file, heading, section] = args;
			if (!file || !heading || !section || !revision) {
				console.error("usage: june org set-section FILE HEADING SECTION --revision SHA256 (--text TEXT | --file PATH | --stdin) [--append] [--no-create] [--json]");
				return 2;
			}
			const text = textArg !== undefined ? textArg : fileArg !== undefined ? readFileSync(fileArg, "utf8") : fromStdin ? readFileSync(0, "utf8") : undefined;
			if (text === undefined) {
				console.error("set-section requires --text, --file, or --stdin");
				return 2;
			}
			const caller = detectCaller();
			const res = await sendOrgRequest(
				{ action: "set-section", file, heading, section, text, revision, ...(append ? { append: true } : {}), ...(noCreate ? { create: false } : {}) },
				caller,
			);
			if (json) console.log(JSON.stringify(res, null, 2));
			else {
				const r = res as { file: string; heading: string; section: string; revision: string };
				console.log(`updated ${r.section} in ${r.file} (${r.heading}) revision=${r.revision}`);
			}
			return 0;
		}

		if (sub === "patch") {
			const baseSha256 = takeFlag(args, "--base-sha256");
			const oldArg = takeFlag(args, "--old");
			const newArg = takeFlag(args, "--new");
			const oldFile = takeFlag(args, "--old-file");
			const newFile = takeFlag(args, "--new-file");
			const textArg = takeFlag(args, "--text");
			const fileArg = takeFlag(args, "--file");
			const all = takeBool(args, "--all");
			const create = takeBool(args, "--create");
			const [file] = args;
			if (!file || !baseSha256) {
				console.error("usage: june org patch FILE --base-sha256 SHA256 (--old TEXT --new TEXT | --old-file PATH --new-file PATH | --create (--text TEXT | --file PATH)) [--all] [--json]");
				return 2;
			}
			const oldText = oldArg !== undefined ? oldArg : oldFile !== undefined ? readFileSync(oldFile, "utf8") : undefined;
			const newText = newArg !== undefined ? newArg : newFile !== undefined ? readFileSync(newFile, "utf8") : textArg !== undefined ? textArg : fileArg !== undefined ? readFileSync(fileArg, "utf8") : undefined;
			if (newText === undefined) {
				console.error("patch requires --new, --new-file, --text, or --file");
				return 2;
			}
			const caller = detectCaller();
			const res = await sendOrgRequest(
				{ action: "patch", file, baseSha256, ...(oldText !== undefined ? { oldText } : {}), newText, ...(all ? { all: true } : {}), ...(create ? { create: true } : {}) },
				caller,
			);
			if (json) console.log(JSON.stringify(res, null, 2));
			else {
				const r = res as { file: string; sha256: string; created?: boolean };
				console.log(`${r.created ? "created" : "patched"} ${r.file} sha256=${r.sha256}`);
			}
			return 0;
		}

		if (sub === "edit") {
			if (args.length === 0) {
				console.error("usage: june org edit <org-edit args...>");
				return 2;
			}
			const cmd = args[0]!;
			const waitRaw = process.env.ORG_EDIT_WAIT;
			const wait = waitRaw && /^\d+$/.test(waitRaw) ? Number(waitRaw) : undefined;
			const caller = detectCaller({
				needSession: cmd === "todo" || cmd === "session",
				requireSession: cmd === "session",
				sessionRole: cmd === "session" ? args[3] : undefined,
			});
			const forwardArgs = cmd === "session" && args.length === 4 ? args.slice(0, 3) : args;
			let specJson: string | undefined;
			if (cmd === "plan" && args[1] && existsSync(args[1])) {
				specJson = readFileSync(args[1], "utf8");
			}
			const res = (await sendOrgRequest(
				{ action: "edit", args: forwardArgs, ...(wait !== undefined ? { wait } : {}), ...(specJson !== undefined ? { specJson } : {}) },
				caller,
			)) as { out?: string };
			if (res.out) process.stdout.write(res.out);
			return 0;
		}

		if (sub === "dispatch") {
			const [dispatchSub, payloadRaw] = args;
			if (!dispatchSub || !payloadRaw) {
				console.error("usage: june org dispatch <subcommand> <json>");
				return 2;
			}
			const payload = JSON.parse(payloadRaw) as Record<string, unknown>;
			const caller = detectCaller({ needSession: false });
			const res = await sendOrgRequest({ action: "dispatch", subcommand: dispatchSub, payload }, caller);
			console.log(JSON.stringify(res));
			return 0;
		}

		if (sub === "journal") {
			const file = takeFlag(args, "--file");
			const limitRaw = takeFlag(args, "--limit");
			const verify = takeBool(args, "--verify");
			const limit = limitRaw ? Number(limitRaw) : undefined;
			const caller = detectCaller();
			const res = await sendOrgRequest(
				{ action: "journal", ...(file ? { file } : {}), ...(limit && Number.isFinite(limit) ? { limit } : {}), ...(verify ? { verify: true } : {}) },
				caller,
			);
			console.log(JSON.stringify(res, null, 2));
			if (verify && !(res as { ok?: boolean }).ok) return 1;
			return 0;
		}

		console.error(orgUsage());
		return 2;
	} catch (error) {
		if (error instanceof OrgRemoteUnavailable) {
			console.error(error.message);
			return 3;
		}
		if (error instanceof OrgEditError) {
			console.error(error.message);
			return error.exitCode || 1;
		}
		console.error(error instanceof Error ? error.message : String(error));
		return 1;
	}
}
