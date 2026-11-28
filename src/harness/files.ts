// File helpers for deploying Jon's declared harness config (~/.agents) over the homes the harnesses own: atomic
// writes, private backups, recursive merges, MCP declarations and the shared prompt contract.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
	accessSync,
	chmodSync,
	constants,
	copyFileSync,
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export const isObject = (v: unknown): v is JsonObject => typeof v === "object" && v !== null && !Array.isArray(v);

/** JSON.parse that refuses duplicate keys, which JSON.parse would silently collapse. */
export function parseStrict(text: string, file: string): Json {
	const value = JSON.parse(text) as Json;
	// The text is valid JSON now, so a walk only has to find each object's keys.
	let i = 0;
	const ws = () => {
		while (/\s/.test(text[i] ?? "")) i++;
	};
	const string = () => {
		const start = i++;
		while (text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
		i++;
		return JSON.parse(text.slice(start, i)) as string;
	};
	const walk = (): void => {
		ws();
		const c = text[i];
		if (c === "{") {
			i++;
			const keys = new Set<string>();
			ws();
			if (text[i] === "}") return void i++;
			for (;;) {
				ws();
				const key = string();
				if (keys.has(key)) throw new Error(`duplicate JSON key in ${file}: ${key}`);
				keys.add(key);
				ws();
				i++; // :
				walk();
				ws();
				if (text[i++] === "}") return;
			}
		}
		if (c === "[") {
			i++;
			ws();
			if (text[i] === "]") return void i++;
			for (;;) {
				walk();
				ws();
				if (text[i++] === "]") return;
			}
		}
		if (c === '"') return void string();
		while (i < text.length && !/[\s,\]}]/.test(text[i]!)) i++;
	};
	walk();
	return value;
}

/** A JSON object from `file`; an empty file counts as {} when `allowEmpty`. */
export function readObject(file: string, options: { allowEmpty?: boolean; strict?: boolean } = {}): JsonObject {
	const raw = readFileSync(file, "utf8");
	if (options.allowEmpty && !raw.trim()) return {};
	let data: Json;
	try {
		data = options.strict ? parseStrict(raw, file) : (JSON.parse(raw) as Json);
	} catch (error) {
		throw new Error(`invalid JSON in ${file}: ${(error as Error).message}`);
	}
	if (!isObject(data)) throw new Error(`expected a JSON object: ${file}`);
	return data;
}

/** Python's json.dumps(value, sort_keys=True), byte for byte, so digests ~/.agents recorded still match. */
export function pyDumpsSorted(value: Json): string {
	if (value === null) return "null";
	if (typeof value === "boolean") return value ? "true" : "false";
	if (typeof value === "number") return Number.isInteger(value) ? String(value) : String(value);
	if (typeof value === "string") return JSON.stringify(value).replace(/[\u0080-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
	if (Array.isArray(value)) return `[${value.map(pyDumpsSorted).join(", ")}]`;
	return `{${Object.keys(value)
		.sort()
		.map((k) => `${pyDumpsSorted(k)}: ${pyDumpsSorted(value[k]!)}`)
		.join(", ")}}`;
}

export const json2 = (value: unknown) => JSON.stringify(value, null, 2) + "\n";

/** Keys sorted at every level, as jq -S writes them. */
export function sortKeys(value: Json): Json {
	if (Array.isArray(value)) return value.map(sortKeys);
	if (!isObject(value)) return value;
	return Object.fromEntries(Object.keys(value).sort().map((k) => [k, sortKeys(value[k]!)]));
}

/** Objects merge recursively; anything else in `declared` replaces what is there (jq's and yq's `*`). */
export function merge(actual: JsonObject, declared: JsonObject): JsonObject {
	for (const [key, value] of Object.entries(declared)) {
		const current = actual[key];
		if (isObject(value) && isObject(current)) merge(current, value);
		else actual[key] = structuredClone(value);
	}
	return actual;
}

/** Whether `actual` holds everything `expected` declares (objects by key, anything else equal). */
export function contains(actual: unknown, expected: unknown): boolean {
	if (isObject(expected)) return isObject(actual) && Object.entries(expected).every(([k, v]) => k in actual && contains(actual[k], v));
	return JSON.stringify(actual) === JSON.stringify(expected);
}

export const exists = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
export const isLink = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true;
/** A regular file, not a link to one. */
export const isPlainFile = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;
export const isDir = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

const temporary = (target: string) => join(dirname(target), `${basename(target)}.tmp.${randomBytes(4).toString("hex")}`);

/**
 * Write `content` to `target` through a temporary file and a rename, with `mode`. A bind-mounted file (persisted
 * ~/.claude.json) cannot be renamed over, so it is rewritten in place instead.
 */
export function writeAtomic(target: string, content: string | Buffer, mode = 0o644): void {
	mkdirSync(dirname(target), { recursive: true });
	const tmp = temporary(target);
	try {
		writeFileSync(tmp, content, { mode });
		chmodSync(tmp, mode);
		try {
			renameSync(tmp, target);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EBUSY" || isLink(target) || !isPlainFile(target)) throw error;
			writeFileSync(target, content);
			chmodSync(target, mode);
		}
	} finally {
		rmSync(tmp, { force: true });
	}
}

/** Write unless `target` is already a regular file with these bytes and, when `compareMode`, this mode. */
export function writeIfChanged(target: string, content: string | Buffer, mode = 0o644, compareMode = true): boolean {
	const bytes = Buffer.from(content);
	if (isPlainFile(target) && (!compareMode || (statSync(target).mode & 0o777) === mode) && readFileSync(target).equals(bytes)) return false;
	writeAtomic(target, bytes, mode);
	return true;
}

/** Copy `source` (followed if a link) over `target`, keeping its mode with owner read and write, unless identical. */
export function copyFile(source: string, target: string): boolean {
	if (isPlainFile(target) && readFileSync(source).equals(readFileSync(target))) return false;
	writeAtomic(target, readFileSync(source), (statSync(source).mode & 0o777) | 0o600);
	return true;
}

/** Copy a tree over another, replacing files and adding new ones, never deleting; a linked target folder becomes real. */
export function copyTree(source: string, target: string): void {
	if (isLink(target)) {
		const tmp = temporary(target);
		mkdirSync(tmp);
		if (isDir(target)) copyTree(realpathSync(target), tmp);
		rmSync(target);
		renameSync(tmp, target);
	}
	mkdirSync(target, { recursive: true });
	for (const entry of readdirSync(source, { withFileTypes: true })) {
		const from = join(source, entry.name);
		const to = join(target, entry.name);
		if (entry.isDirectory()) copyTree(from, to);
		else if (entry.isSymbolicLink()) {
			rmSync(to, { force: true, recursive: true });
			symlinkSync(readlinkSync(from), to);
		} else {
			// cp -a keeps the mode exactly.
			if (!(isPlainFile(to) && readFileSync(from).equals(readFileSync(to)) && statSync(to).mode === statSync(from).mode)) {
				rmSync(to, { force: true, recursive: true });
				copyFileSync(from, to);
				chmodSync(to, statSync(from).mode & 0o7777);
			}
		}
	}
}

/** Copy every entry of `source/relative` into `target/relative`: folders merge, files replace (copy_declared_entries). */
export function copyEntries(source: string, target: string, relative: string): void {
	mkdirSync(join(target, relative), { recursive: true });
	const from = join(source, relative);
	if (!isDir(from)) return;
	for (const entry of readdirSync(from)) {
		const s = join(from, entry);
		const t = join(target, relative, entry);
		if (isDir(s)) copyTree(s, t);
		else copyFile(s, t);
	}
}

/** Save a private copy of `target` under `backups` before it changes; returns where. */
export function preserve(target: string, backups: string): string | undefined {
	if (!existsSync(target)) return undefined;
	mkdirSync(backups, { recursive: true, mode: 0o700 });
	const backup = join(backups, `agents-${basename(target)}.${randomBytes(4).toString("hex")}`);
	writeFileSync(backup, readFileSync(target), { mode: 0o600 });
	return backup;
}

/** Refuse a destination that is /, home, the declared config or the personal profile, or whose managed folders are links. */
export function checkDestination(destination: string, home: string, data: string, managed: readonly string[] = []): void {
	const real = (p: string) => {
		try {
			return realpathSync(p);
		} catch {
			return resolve(p);
		}
	};
	const d = real(destination);
	const under = (root: string) => d === root || d.startsWith(`${root}/`);
	if (d === "/" || d === real(home) || under(real(data)) || under(real(join(home, "profile"))))
		throw new Error(`unsafe runtime destination: ${destination}`);
	if (exists(destination) && !isDir(destination)) throw new Error(`runtime destination is not a directory: ${destination}`);
	for (const dir of managed) if (isLink(join(destination, dir))) throw new Error(`managed runtime directory must not be a symlink: ${join(destination, dir)}`);
}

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

export type DeclaredMcp = { servers: Record<string, JsonObject>; retired: string[]; declared: JsonObject };

/** mcp.json's servers for this host: an "optional" stdio server only when its command is on PATH, without the flag. */
export function declaredMcp(file: string, has: (command: string) => boolean = onPath): DeclaredMcp {
	const declared = readObject(file);
	const given = declared.mcpServers ?? {};
	if (!isObject(given)) throw new Error(`MCP declarations must contain an mcpServers object: ${file}`);
	const servers: DeclaredMcp["servers"] = {};
	for (const [name, raw] of Object.entries(given)) {
		if (!isObject(raw)) throw new Error(`MCP server must be an object: ${name}`);
		const { optional = false, ...server } = raw;
		if (typeof optional !== "boolean" || (optional && typeof server.command !== "string"))
			throw new Error(`MCP server ${name}: optional must be a boolean on a stdio server`);
		if (optional && !has(server.command as string)) continue;
		servers[name] = server;
	}
	const retired = declared.retiredMcpServers ?? [];
	if (!Array.isArray(retired) || !retired.every((n) => typeof n === "string")) throw new Error(`${file}: retiredMcpServers must be a list of names`);
	if (retired.some((n) => (n as string) in given)) throw new Error(`${file}: retiredMcpServers must not name a declared server`);
	return { servers, retired: retired as string[], declared: { ...declared, mcpServers: servers } };
}

const PROMPT_NAME = /^[a-z0-9]+(-[a-z0-9]+)*\.md$/;
const DESCRIPTION = /^description: [A-Za-z]([A-Za-z0-9 ,./()_-]*[A-Za-z0-9,./()_-])?$/;

/** The shared prompts in ~/profile/prompts, checked against the portable contract and `specific`'s own prompts. */
export function sharedPrompts(shared: string, specific: string): string[] {
	if (isLink(shared) && !isDir(shared)) throw new Error(`personal prompts root is not a directory: ${shared}`);
	if (exists(shared) && !isDir(shared)) throw new Error(`personal prompts root is not a directory: ${shared}`);
	if (!isDir(shared)) return [];
	const out: string[] = [];
	for (const name of readdirSync(shared).sort()) {
		// The shell glob this replaces skipped dotfiles.
		if (name.startsWith(".")) continue;
		const file = join(shared, name);
		if (!isPlainFile(file) || !PROMPT_NAME.test(name)) throw new Error(`Shared prompts must be flat, regular <lowercase-name>.md files: ${file}`);
		const lines = readFileSync(file, "utf8").split("\n");
		if (lines.at(-1) === "") lines.pop();
		if (lines[0] !== "---" || lines[2] !== "---" || !DESCRIPTION.test(lines[1] ?? ""))
			throw new Error(`Shared prompt requires only a single plain description field: ${file}`);
		if (/^description: (true|false|null|yes|no|on|off)$/i.test(lines[1]!)) throw new Error(`Shared prompt description must be text, not a YAML scalar: ${file}`);
		const body = lines.slice(3).join(" ").replaceAll("$ARGUMENTS", "");
		if (/\$([0-9@a-zA-Z_]|\{)/.test(body) || body.includes("!`") || /(^|\s)@[a-zA-Z0-9_./-]/.test(body))
			throw new Error(`Shared prompt contains nonportable argument, shell, or file-reference syntax: ${file}`);
		if (exists(join(specific, name))) throw new Error(`Shared/harness-specific prompt collision: ${name} in ${specific}`);
		out.push(file);
	}
	return out.filter((f) => f.endsWith(".md"));
}

/** Run yq (Mike Farah's, v4) and return stdout; throws with its message on failure. */
export function yq(args: readonly string[], input?: string | Buffer, env: NodeJS.ProcessEnv = process.env): string {
	const run = spawnSync("yq", args, { input, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
	if (run.error) throw new Error(`yq: ${run.error.message}; install Mike Farah's yq v4 (Nix package yq-go)`);
	if (run.status !== 0) throw new Error(`yq ${args[0] ?? ""} failed: ${run.stderr.trim()}`);
	return run.stdout;
}

/** Run git and return stdout; throws with its message on failure. */
export function git(dir: string, args: readonly string[], options: { binary?: boolean; env?: NodeJS.ProcessEnv } = {}): string & Buffer {
	const run = spawnSync("git", ["-C", dir, ...args], { env: options.env ?? process.env, maxBuffer: 256 * 1024 * 1024, ...(options.binary ? {} : { encoding: "utf8" }) });
	if (run.error) throw new Error(`git: ${run.error.message}`);
	if (run.status !== 0) throw new Error(`Git ${args.slice(0, 2).join(" ")} failed: ${String(run.stderr).trim()}`);
	return (options.binary ? run.stdout : String(run.stdout).trim()) as string & Buffer;
}
