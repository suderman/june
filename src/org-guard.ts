// Non-bot Org write guard (Layer 2): blocks direct local writes to ~/org/**/*.org inside clanker/automated sessions
// on hosts other than bot (the single writer), pointing agents to `june org read|set-section|patch` and `org-edit`.
// Never blocks reads, never blocks on bot itself, and never blocks Jon's local/offline Emacs edits.
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { daemonHost, paths, readConfigFile, shortHostname, topologyOf } from "./config.ts";
import { hostOfDestination } from "../shared/daemon-address.ts";

export type GuardResult = {
	allowed: boolean;
	reason?: string;
	writerHost?: string;
	target?: string;
};

export type GuardContext = {
	env?: NodeJS.ProcessEnv;
	here?: string;
	orgRoot?: string;
	cwd?: string;
	home?: string;
};

/** Resolve whether this host must route Org writes to a remote single writer (e.g. bot). */
export function remoteWriterHost(ctx: GuardContext = {}): string | undefined {
	const env = ctx.env ?? process.env;
	if (env.JUNE_LOCAL === "1" || env.JUNE_ORG_SINGLE_WRITER === "off") return undefined;
	const here = ctx.here ?? shortHostname();
	let target = daemonHost(env);
	if (!target) {
		try {
			const topo = topologyOf(readConfigFile(paths(env)).topology);
			target = daemonHost(env, topo);
		} catch {}
	}
	if (!target) return undefined;
	const host = hostOfDestination(target);
	return host && host !== here ? host : undefined;
}

/** Expand ~ / $HOME and normalize PATH against CWD, returning its resolved path inside orgRoot if it is an .org file. */
export function orgFileUnderRoot(input: string, orgRoot: string, cwd: string, home: string): string | undefined {
	if (!input || input.includes("\0")) return undefined;
	const expanded = input
		.replace(/^~(?=\/|$)/, home)
		.replace(/\$HOME(?=\/|$)/g, home)
		.replace(/\$\{HOME\}(?=\/|$)/g, home);
	const abs = isAbsolute(expanded) ? resolve(expanded) : resolve(cwd, expanded);
	const root = existsSync(orgRoot) ? realpathSync(orgRoot) : resolve(orgRoot);
	let target = abs;
	if (existsSync(abs)) {
		target = realpathSync(abs);
	} else {
		let cur = dirname(abs);
		while (!existsSync(cur) && cur !== dirname(cur)) cur = dirname(cur);
		if (existsSync(cur)) target = join(realpathSync(cur), relative(cur, abs));
	}
	const rel = relative(root, target);
	if (rel.startsWith("..") || isAbsolute(rel) || !target.endsWith(".org")) return undefined;
	return rel;
}

// Check whether a direct file write/edit tool call targets .org files under ~/org on a non-writer host.
export function checkFileWrite(filePath: string, ctx: GuardContext = {}): GuardResult {
	const writer = remoteWriterHost(ctx);
	if (!writer) return { allowed: true };
	const home = ctx.home ?? ctx.env?.HOME ?? homedir();
	const orgRoot = ctx.orgRoot ?? join(home, "org");
	const cwd = ctx.cwd ?? process.cwd();
	const rel = orgFileUnderRoot(filePath, orgRoot, cwd, home);
	if (!rel) return { allowed: true };
	return {
		allowed: false,
		writerHost: writer,
		target: rel,
		reason: `Direct local write to ~/org/${rel} is blocked on ${ctx.here ?? shortHostname()} (${writer} is the single Org writer). Read authoritatively with \`june org read ${rel}\` and edit via \`june org set-section\`, \`june org patch\`, \`org-edit\`, or \`org-dispatch finish\`.`,
	};
}

/** Commands that are legitimately routed or read-only on ~/org and never write local .org files directly. */
const SAFE_COMMAND_PREFIX = /^\s*(?:[A-Z_][A-Z0-9_]*=(?:'[^']*'|"[^"]*"|\S+)\s+)*(?:june\s+org\b|org-edit\b|org-dispatch\b|org-conflict\b|rg\b|grep\b|cat\b|head\b|tail\b|ls\b|stat\b|sha256sum\b|wc\b|diff\b|find\b)/;

/** Patterns indicating a shell command mutates a path. */
const WRITE_SIGNAL = /(?:>>?\s*[^\s&|;]+|\bsed\s+[^\n]*-i|\bperl\s+[^\n]*-i|\btee\b|\bpython3?\b|\bnode\b|\bruby\b|\bawk\b|\bcp\b|\bmv\b|\brm\b|\btruncate\b|\btouch\b|\bemacs\b|\binstall\b)/;

/** Extract candidate .org file tokens from a shell command string. */
function orgTokensInCommand(command: string): string[] {
	const out: string[] = [];
	for (const m of command.matchAll(/(?:^|[\s"'=<>:(,])((?:(?:~|\$HOME|\$\{HOME\})\/[^\s"'<>|;&)]+|\/[^\s"'<>|;&)]+|\.?\.?\/[^\s"'<>|;&)]+|[^\s"'<>|;&)]*org\/[^\s"'<>|;&)]+)\.org)\b/g)) {
		out.push(m[1]!);
	}
	return out;
}

// Check whether a shell command attempts a direct local write to .org files under ~/org on a non-writer host.
export function checkShellCommand(command: string, ctx: GuardContext = {}): GuardResult {
	const writer = remoteWriterHost(ctx);
	if (!writer) return { allowed: true };
	const trimmed = command.trim();
	if (!trimmed) return { allowed: true };
	// Pure routed/read-only single commands with no chaining/redirection are always allowed.
	if (SAFE_COMMAND_PREFIX.test(trimmed) && !/[|;&]|>>?/.test(trimmed)) return { allowed: true };
	if (!WRITE_SIGNAL.test(trimmed)) return { allowed: true };

	const home = ctx.home ?? ctx.env?.HOME ?? homedir();
	const orgRoot = ctx.orgRoot ?? join(home, "org");
	const cwd = ctx.cwd ?? process.cwd();
	const tokens = orgTokensInCommand(trimmed);
	for (const token of tokens) {
		// Allow `june org ...` / `org-edit ...` / `org-dispatch ...` invocations when the token is not redirected into.
		const rel = orgFileUnderRoot(token, orgRoot, cwd, home);
		if (!rel) continue;
		// Check if the command is ONLY calling june org / org-edit / org-dispatch (e.g. `cd ... && org-edit todo ...` or `june org patch ... <<'EOF'`)
		const segments = trimmed.split(/(?:&&|\|\||;|\n)/);
		const mutates = segments.some((seg) => {
			const s = seg.trim();
			if (!s || !s.includes(token)) return false;
			if (/^\s*(?:[A-Z_][A-Z0-9_]*=(?:'[^']*'|"[^"]*"|\S+)\s+)*(?:june\s+org\b|org-edit\b|org-dispatch\b|org-conflict\b)/.test(s) && !/(?:^|\s)>>?\s*['"]?[^<\s]*\.org\b/.test(s)) {
				return false;
			}
			return WRITE_SIGNAL.test(s);
		});
		if (mutates) {
			return {
				allowed: false,
				writerHost: writer,
				target: rel,
				reason: `Direct local write (shell) to ~/org/${rel} is blocked on ${ctx.here ?? shortHostname()} (${writer} is the single Org writer). Use \`june org read\`, \`june org set-section\`, \`june org patch\`, \`org-edit\`, or \`org-dispatch finish\` instead.`,
			};
		}
	}
	// Also catch `cd ~/org/... && python3 -c ... open("june.org", "w")` where cwd or cd enters ~/org.
	const cdMatch = /\bcd\s+(['"]?)([^'"&|;\s]+)\1/.exec(trimmed);
	const effectiveCwd = cdMatch ? resolve(cwd, cdMatch[2]!.replace(/^~(?=\/|$)/, home).replace(/\$HOME|\$\{HOME\}/g, home)) : cwd;
	const root = existsSync(orgRoot) ? realpathSync(orgRoot) : resolve(orgRoot);
	const inOrg = effectiveCwd === root || effectiveCwd.startsWith(`${root}/`);
	if (inOrg) {
		for (const m of trimmed.matchAll(/([A-Za-z0-9_./-]+\.org)\b/g)) {
			const rel = orgFileUnderRoot(m[1]!, orgRoot, effectiveCwd, home);
			if (!rel) continue;
			if (!/^\s*(?:june\s+org\b|org-edit\b|org-dispatch\b|org-conflict\b)/.test(trimmed)) {
				return {
					allowed: false,
					writerHost: writer,
					target: rel,
					reason: `Direct local write (shell) to ~/org/${rel} is blocked on ${ctx.here ?? shortHostname()} (${writer} is the single Org writer). Use \`june org read\`, \`june org set-section\`, \`june org patch\`, \`org-edit\`, or \`org-dispatch finish\` instead.`,
				};
			}
		}
	}
	return { allowed: true };
}

/** Check a Claude Code PreToolUse JSON payload from stdin. */
export function checkClaudeHook(payload: { tool_name?: string; tool_input?: Record<string, unknown> }, ctx: GuardContext = {}): GuardResult {
	const name = String(payload.tool_name ?? "");
	const input = payload.tool_input ?? {};
	if (name === "Edit" || name === "Write" || name === "MultiEdit" || name === "NotebookEdit") {
		const p = String(input.file_path ?? input.path ?? "");
		return p ? checkFileWrite(p, ctx) : { allowed: true };
	}
	if (name === "Bash") {
		const cmd = String(input.command ?? "");
		return cmd ? checkShellCommand(cmd, ctx) : { allowed: true };
	}
	return { allowed: true };
}
