// Claude keeps workspace trust, first-run answers and user-scope MCP servers in each login's own .claude.json, which an
// account folder does not share with ~/.claude. `june accounts apply` writes them into every Claude account folder
// from Jon's declared config in ~/.agents/claude (state.json, mcp.json), so a new login opens like the others.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Places, type Slot, trust } from "./accounts.ts";

const readJson = (file: string): any => {
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return undefined;
	}
};

const writePrivate = (file: string, value: unknown) => {
	writeFileSync(`${file}.june-tmp`, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
	renameSync(`${file}.june-tmp`, file);
};

/** Whether `command` is an executable on PATH, or at that path. */
export function onPath(command: string, path = process.env.PATH ?? ""): boolean {
	const candidates = command.includes("/") ? [command] : path.split(":").filter(Boolean).map((dir) => join(dir, command));
	return candidates.some((file) => {
		try {
			accessSync(file, constants.X_OK);
			return statSync(file).isFile();
		} catch {
			return false;
		}
	});
}

/**
 * The folders Claude should trust without asking: /tmp, home, ~/src and ~/org, and every checkout under those two. A
 * trusted parent stops covering folders at a repository boundary, so each checkout is listed; a worktree or submodule
 * (a .git file) is trusted through its main checkout. Git metadata and directory symlinks are not followed.
 */
export function pretrustRoots(home: string): string[] {
	const roots = new Set<string>();
	const real = (path: string) => {
		try {
			return realpathSync(path);
		} catch {
			return undefined;
		}
	};
	const tmp = real("/tmp");
	if (tmp && statSync(tmp).isDirectory()) roots.add(tmp);
	roots.add(real(home) ?? home);
	const walk = (dir: string) => {
		let entries;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		const git = entries.find((e) => e.name === ".git");
		if (git) {
			let folder = git.isDirectory();
			if (git.isSymbolicLink()) folder = !!real(join(dir, ".git")) && statSync(join(dir, ".git")).isDirectory();
			if (folder) roots.add(dir);
			else {
				const listed = spawnSync("git", ["-C", dir, "worktree", "list", "--porcelain", "-z"], { encoding: "utf8", timeout: 10_000 });
				const first = listed.status === 0 ? listed.stdout.split("\0", 1)[0]! : "";
				roots.add(first.startsWith("worktree ") ? first.slice("worktree ".length) : dir);
			}
		}
		for (const e of entries) if (e.isDirectory() && e.name !== ".git") walk(join(dir, e.name));
	};
	for (const name of ["src", "org"]) {
		const root = real(join(home, name));
		if (!root || !statSync(root).isDirectory()) continue;
		roots.add(root);
		walk(root);
	}
	return [...roots].sort();
}

export type DeclaredMcp = { servers: Record<string, Record<string, unknown>>; retired: string[] };

/** mcp.json's servers for this host: an "optional" stdio server only when its command is on PATH, without the flag. */
export function declaredMcp(file: string, has: (command: string) => boolean = onPath): DeclaredMcp {
	const declared = JSON.parse(readFileSync(file, "utf8"));
	if (typeof declared !== "object" || declared === null || Array.isArray(declared)) throw new Error(`${file} must be an object`);
	const given = declared.mcpServers ?? {};
	if (typeof given !== "object" || given === null || Array.isArray(given)) throw new Error(`${file}: mcpServers must be an object`);
	const servers: DeclaredMcp["servers"] = {};
	for (const [name, raw] of Object.entries(given)) {
		if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`${file}: MCP server ${name} must be an object`);
		const { optional = false, ...server } = raw as Record<string, unknown>;
		if (typeof optional !== "boolean" || (optional && typeof server.command !== "string"))
			throw new Error(`${file}: MCP server ${name}: optional must be a boolean on a stdio server`);
		if (optional && !has(server.command as string)) continue;
		servers[name] = server;
	}
	const retired = declared.retiredMcpServers ?? [];
	if (!Array.isArray(retired) || !retired.every((n) => typeof n === "string")) throw new Error(`${file}: retiredMcpServers must be a list of names`);
	if (retired.some((n: string) => n in given)) throw new Error(`${file}: retiredMcpServers must not name a declared server`);
	return { servers, retired };
}

/** A stable fingerprint of a server definition, keys sorted at every level. */
export function serverDigest(server: unknown): string {
	const canonical = (v: unknown): unknown =>
		Array.isArray(v) ? v.map(canonical) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical((v as any)[k])])) : v;
	return createHash("sha256").update(JSON.stringify(canonical(server))).digest("hex");
}

/** The record of the MCP servers June last wrote into an account folder, so it removes only its own. */
export const RECORD = ".june-managed.json";

/**
 * Bring `slot`'s .claude.json up to the declared state: first-run answers as defaults (the login's own answer wins),
 * declared MCP servers in and retired or undeclared managed ones out, and `roots` trusted. Returns what was out of date,
 * written only when `write`. Throws, writing nothing, when a managed server was changed in Claude or a declared name
 * belongs to a server June does not manage.
 */
export function claudeState(slot: Slot, p: Places, roots: readonly string[], write: boolean): string[] {
	if (slot.harness !== "claude" || !slot.dir) throw new Error(`${slot.name} is not a Claude account folder`);
	const source = join(p.home, ".agents/claude");
	const file = join(slot.dir, ".claude.json");
	const recordFile = join(slot.dir, RECORD);
	const state = readJson(file) ?? {};
	if (typeof state !== "object" || Array.isArray(state)) throw new Error(`${file} must be a JSON object`);
	const before = JSON.stringify(state);
	const stale: string[] = [];

	const defaults = existsSync(join(source, "state.json")) ? readJson(join(source, "state.json")) : {};
	if (typeof defaults !== "object" || defaults === null || Array.isArray(defaults)) throw new Error(`${source}/state.json must be an object`);
	for (const [key, value] of Object.entries(defaults)) if (!(key in state)) state[key] = value;
	if (JSON.stringify(state) !== before) stale.push("first-run answers");

	const mcp = existsSync(join(source, "mcp.json")) ? declaredMcp(join(source, "mcp.json")) : { servers: {}, retired: [] };
	// Before June kept its own record, ~/.agents recorded these servers in the record ~/.claude shares with each folder.
	const recorded = readJson(recordFile)?.mcpServers ?? readJson(join(slot.dir, ".agents-managed.json"))?.mcpServers ?? {};
	const ownRecord = existsSync(recordFile);
	const mcpBefore = JSON.stringify(state.mcpServers ?? null);
	if (Object.keys(mcp.servers).length || Object.keys(recorded).length || mcp.retired.some((n) => n in (state.mcpServers ?? {}))) {
		state.mcpServers ??= {};
		if (typeof state.mcpServers !== "object" || Array.isArray(state.mcpServers)) throw new Error(`${file}: mcpServers must be an object`);
		const servers = state.mcpServers as Record<string, unknown>;
		for (const [name, digest] of Object.entries(recorded))
			if (ownRecord && name in servers && serverDigest(servers[name]) !== digest)
				throw new Error(`MCP server ${name} was changed in Claude; resolve it before june accounts apply`);
		for (const name of Object.keys(mcp.servers))
			if (name in servers && !(name in recorded)) throw new Error(`MCP server ${name} is the login's own, not June's; rename one`);
		for (const name of Object.keys(recorded)) if (!(name in mcp.servers)) delete servers[name];
		for (const name of mcp.retired) delete servers[name];
		Object.assign(servers, mcp.servers);
	}
	if (JSON.stringify(state.mcpServers ?? null) !== mcpBefore) stale.push("MCP servers");
	const record = { mcpServers: Object.fromEntries(Object.entries(mcp.servers).map(([n, s]) => [n, serverDigest(s)])) };
	const recordStale = JSON.stringify(readJson(recordFile)) !== JSON.stringify(record);

	if (write) {
		if (JSON.stringify(state) !== before) writePrivate(file, state);
		if (recordStale) writePrivate(recordFile, record);
	}
	const trusted = trust(slot, roots, p, write);
	if (trusted.length) stale.push(`trust for ${trusted.length} folder${trusted.length === 1 ? "" : "s"}`);
	return stale;
}
