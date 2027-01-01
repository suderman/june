// `june harness apply|doctor|sync|skill`: deploy Jon's declared harness config from ~/.agents over the homes each
// harness owns. The harnesses keep their mutable homes, logins and state; apply merges the stable settings in, copies
// instructions, prompts and extensions, deploys MCP servers and links shared skills, and checks everything before it
// writes anything. June's account folders (claude1, codex2, ...) link to these homes and are `june accounts apply`'s.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { accountsConfig, PI_SETTINGS, places, slots } from "../accounts.ts";
import { pretrustRoots } from "../claude-state.ts";
import {
	checkDestination,
	contains,
	copyEntries,
	copyFile,
	declaredMcp,
	exists,
	git,
	isDir,
	isLink,
	isObject,
	isPlainFile,
	json2,
	type Json,
	type JsonObject,
	merge,
	onPath,
	preserve,
	pyDumpsSorted,
	readObject,
	sharedPrompts,
	sortKeys,
	writeAtomic,
	writeIfChanged,
	yq,
} from "./files.ts";
import { checkTree, collisions, declarations, type Entry, lockedEntries, personalSkills, present, realize, unreadable } from "./skills.ts";

export const HARNESSES = ["pi", "opencode", "hermes", "claude", "june", "agy", "codex"] as const;
export type Harness = (typeof HARNESSES)[number];

/** `own` overrides where June's own skills come from (ownSkills in skills.ts), for tests. */
export type Context = { home: string; data: string; env: NodeJS.ProcessEnv; log: (line: string) => void; own?: string };

export function context(env: NodeJS.ProcessEnv = process.env, log: (line: string) => void = console.log): Context {
	const home = env.HOME || homedir();
	return { home, data: join(home, ".agents"), env, log };
}

const sha256 = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const same = (a: unknown, b: unknown) => pyDumpsSorted(a as Json) === pyDumpsSorted(b as Json);
const mode = (path: string) => statSync(path).mode & 0o777;

/**
 * Where each harness keeps its home. The usual variables override it, except one that points into June's account
 * folders: a session started by claude1 or codex2 carries its folder, and apply belongs in the home it links to. Every
 * variable is treated so, so a harness that gains numbered accounts later needs nothing here.
 */
export function destinations(c: Context): Record<Harness, string> {
	const accounts = join(c.home, ".local/state/june/accounts");
	const own = (value: string | undefined) => (value && resolve(value) !== accounts && !resolve(value).startsWith(`${accounts}/`) ? value : undefined);
	const config = own(c.env.XDG_CONFIG_HOME) ?? join(c.home, ".config");
	return {
		pi: own(c.env.PI_CODING_AGENT_DIR) ?? join(c.home, ".pi/agent"),
		opencode: own(c.env.OPENCODE_CONFIG_DIR) ?? own(c.env.OPENCODE_DIR) ?? join(config, "opencode"),
		hermes: own(c.env.HERMES_HOME) ?? join(c.home, ".hermes"),
		claude: own(c.env.CLAUDE_CONFIG_DIR) ?? join(c.home, ".claude"),
		june: own(c.env.JUNE_CONFIG_DIR) ?? join(config, "june"),
		agy: join(c.home, ".gemini/antigravity-cli"),
		codex: own(c.env.CODEX_HOME) ?? join(c.home, ".codex"),
	};
}

export function enabled(env: NodeJS.ProcessEnv): Harness[] {
	const names = (env.AGENTS_HARNESSES ?? HARNESSES.join(",")).replaceAll(",", " ").split(/\s+/).filter(Boolean);
	if (!names.length || new Set(names).size !== names.length || names.some((n) => !(HARNESSES as readonly string[]).includes(n)))
		throw new Error(`AGENTS_HARNESSES must list unique names: ${HARNESSES.join(" ")}`);
	return names as Harness[];
}

type Adapter = {
	/** Validate everything apply would read and write; writes nothing. */
	check(c: Context, dest: string): void;
	apply(c: Context, dest: string): void;
	/** Throw unless the deployment matches the declarations. */
	verify(c: Context, dest: string): void;
};

const src = (c: Context, harness: string, ...rest: string[]) => join(c.data, harness, ...rest);
const prompts = (c: Context) => join(c.home, "profile/prompts");

function filesUnder(root: string, relative: string): string[] {
	const out: string[] = [];
	const walk = (dir: string, rel: string) => {
		if (!isDir(dir)) return;
		for (const e of readdirSync(dir, { withFileTypes: true })) {
			if (e.isDirectory()) walk(join(dir, e.name), `${rel}/${e.name}`);
			else out.push(`${rel}/${e.name}`);
		}
	};
	walk(join(root, relative), relative);
	return out;
}

function verifyPlain(name: string, source: string, dest: string, files: string[]): void {
	for (const rel of files) {
		const target = join(dest, rel);
		if (isLink(target) || !existsSync(target) || !readFileSync(target).equals(readFileSync(join(source, rel)))) throw new Error(`${name}: deployment mismatch: ${target}`);
	}
}

function verifyPrompts(c: Context, name: string, dir: string): void {
	if (!isDir(prompts(c))) return;
	for (const file of readdirSync(prompts(c)).filter((f) => f.endsWith(".md"))) {
		const target = join(dir, file);
		if (!existsSync(target) || !readFileSync(target).equals(readFileSync(join(prompts(c), file)))) throw new Error(`${name}: prompt differs: ${file}`);
	}
}

/** Declared files apply copies, checked before anything is written. */
function requireFiles(c: Context, harness: string, files: readonly string[]): void {
	for (const file of files) if (!statSync(src(c, harness, file), { throwIfNoEntry: false })?.isFile()) throw new Error(`${harness}: declared file missing: ${src(c, harness, file)}`);
}

const copyPrompts = (c: Context, specific: string, target: string) => {
	for (const file of sharedPrompts(prompts(c), specific)) copyFile(file, join(target, file.split("/").at(-1)!));
};

const PI_FILES = ["AGENTS.md", "keybindings.json", "models.json", "pi-fff.json", "settings-extensions.json"];

// Numbered Pi homes keep private settings files. Only the standard home feeds them.
function piSettings(c: Context, dest: string) {
	const declared = readObject(src(c, "pi", "settings.json"));
	const targets = [{ file: join(dest, "settings.json"), declared, account: false }];
	const config = src(c, "june", "config.json");
	if (resolve(dest) !== join(c.home, ".pi/agent") || !existsSync(config)) return targets;
	const adapted = PI_SETTINGS.adapt(declared) as JsonObject;
	for (const slot of slots(accountsConfig(readObject(config).accounts), places(c.home))) {
		if (slot.harness !== "pi" || !slot.dir || !isDir(slot.dir) || isLink(slot.dir)) continue;
		targets.push({ file: join(slot.dir, PI_SETTINGS.file), declared: adapted, account: true });
	}
	return targets;
}

const pi: Adapter = {
	check(c, dest) {
		checkDestination(dest, c.home, c.data, ["extensions", "prompts", "themes"]);
		requireFiles(c, "pi", [...PI_FILES, "settings.json", "mcp.json"]);
		sharedPrompts(prompts(c), src(c, "pi", "prompts"));
		declaredMcp(src(c, "pi", "mcp.json"));
		for (const { file } of piSettings(c, dest)) {
			if (existsSync(file)) readObject(file);
		}
	},
	apply(c, dest) {
		mkdirSync(dest, { recursive: true });
		for (const { file, declared, account } of piSettings(c, dest)) {
			const existing = existsSync(file) ? readObject(file) : {};
			// Retire pi-subagents settings without dropping other keys Pi owns.
			delete existing.subagents;
			writeIfChanged(file, json2(sortKeys(merge(existing, declared))), account ? 0o600 : 0o644, account);
		}
		for (const file of PI_FILES) copyFile(src(c, "pi", file), join(dest, file));
		writeIfChanged(join(dest, "mcp.json"), json2(declaredMcp(src(c, "pi", "mcp.json")).declared), 0o644, false);
		// Native MCP replaced the adapter and its caches; Pi manages context without pi-dcp.
		for (const file of ["mcp-adapter.json", "mcp-cache.json", "mcp-npx-cache.json", "extensions/dcp.json"]) rmSync(join(dest, file), { force: true });
		for (const dir of ["extensions", "prompts", "themes"]) copyEntries(src(c, "pi"), dest, dir);
		copyPrompts(c, src(c, "pi", "prompts"), join(dest, "prompts"));
	},
	verify(c, dest) {
		const target = join(dest, "mcp.json");
		if (isLink(target) || !same(readObject(target), declaredMcp(src(c, "pi", "mcp.json")).declared)) throw new Error(`pi: deployment mismatch: ${target}`);
		verifyPrompts(c, "pi", join(dest, "prompts"));
		for (const { file, declared } of piSettings(c, dest)) {
			if (!contains(readObject(file), declared)) throw new Error(`pi: ${file} does not contain declared settings`);
		}
		verifyPlain("pi", src(c, "pi"), dest, [...PI_FILES, ...["extensions", "prompts", "themes"].flatMap((d) => filesUnder(src(c, "pi"), d))]);
	},
};

const OPENCODE_FILES = ["AGENTS.md", "dcp.jsonc", "notification-ntfy.json", "opencode.json", "tui.json"];

const opencode: Adapter = {
	check(c, dest) {
		checkDestination(dest, c.home, c.data, ["agents", "commands", "themes"]);
		requireFiles(c, "opencode", OPENCODE_FILES);
		sharedPrompts(prompts(c), src(c, "opencode", "commands"));
		readObject(src(c, "opencode", "opencode.json"));
	},
	apply(c, dest) {
		mkdirSync(dest, { recursive: true });
		for (const file of OPENCODE_FILES) copyFile(src(c, "opencode", file), join(dest, file));
		for (const dir of ["agents", "commands", "themes"]) copyEntries(src(c, "opencode"), dest, dir);
		copyPrompts(c, src(c, "opencode", "commands"), join(dest, "commands"));
	},
	verify(c, dest) {
		verifyPrompts(c, "opencode", join(dest, "commands"));
		if (!contains(readObject(join(dest, "opencode.json")), readObject(src(c, "opencode", "opencode.json")))) throw new Error("opencode: runtime config does not contain declared settings");
		const plain = OPENCODE_FILES.filter((f) => f !== "opencode.json");
		verifyPlain("opencode", src(c, "opencode"), dest, [...plain, ...["agents", "commands", "themes"].flatMap((d) => filesUnder(src(c, "opencode"), d))]);
	},
};

const HERMES_MERGE = `[.] | select(length == 2 and ((.[0] | tag) == "!!map" or (.[0] | tag) == "!!null") and (.[1] | tag) == "!!map") | (.[0] // {}) * .[1]`;

/** Hermes' config with the declared one merged in: maps merge recursively; declared scalars and lists replace. */
function hermesMerge(c: Context, dest: string): string {
	const target = join(dest, "config.yaml");
	const present = exists(target);
	try {
		return yq(["eval-all", "--exit-status", HERMES_MERGE, present ? target : "-", src(c, "hermes", "config.yaml")], present ? undefined : "{}\n");
	} catch {
		throw new Error(`${target} must be one YAML map`);
	}
}

const hermes: Adapter = {
	check(c, dest) {
		checkDestination(dest, c.home, c.data);
		yq(["--exit-status", 'tag == "!!map"', src(c, "hermes", "config.yaml")]);
		// The merge itself, so a config Hermes holds that is not one map fails here rather than halfway through apply.
		hermesMerge(c, dest);
	},
	apply(c, dest) {
		mkdirSync(dest, { recursive: true });
		const target = join(dest, "config.yaml");
		const present = exists(target);
		const merged = hermesMerge(c, dest);
		const fileMode = (present ? mode(target) : 0o600) | 0o600;
		if (!(isPlainFile(target) && readFileSync(target, "utf8") === merged && (mode(target) & 0o200))) writeAtomic(target, merged, fileMode);
		const soul = join(dest, "SOUL.md");
		const declared = src(c, "hermes", "SOUL.md");
		if (!(isPlainFile(soul) && (mode(soul) & 0o200) && readFileSync(soul).equals(readFileSync(declared)))) writeAtomic(soul, readFileSync(declared), mode(declared) | 0o600);
	},
	verify(c, dest) {
		const actual = JSON.parse(yq(["-o=json", ".", join(dest, "config.yaml")]));
		const expected = JSON.parse(yq(["-o=json", ".", src(c, "hermes", "config.yaml")]));
		if (!contains(actual, expected)) throw new Error("hermes: runtime config does not contain declared settings");
		verifyPlain("hermes", src(c, "hermes"), dest, ["SOUL.md"]);
	},
};

const june: Adapter = {
	check(c, dest) {
		checkDestination(dest, c.home, c.data);
		const config = readObject(src(c, "june", "config.json"));
		// The machine's daemon host and Telegram users come from the NixOS module.
		if ("daemonHost" in config || "telegram" in config) throw new Error("june/config.json must be an object without daemonHost or telegram");
	},
	apply(c, dest) {
		// June only reads these, so they are copied whole, and read-only: an edit belongs in ~/.agents, where apply
		// would otherwise undo it unnoticed.
		mkdirSync(dest, { recursive: true });
		for (const file of ["config.json", "AGENTS.md"]) writeIfChanged(join(dest, file), readFileSync(src(c, "june", file)), 0o444);
	},
	verify(c, dest) {
		verifyPlain("june", src(c, "june"), dest, ["config.json", "AGENTS.md"]);
		for (const file of ["config.json", "AGENTS.md"])
			if (mode(join(dest, file)) !== 0o444) throw new Error(`june: ${join(dest, file)} should be read-only; edit ${src(c, "june", file)} and run june harness apply`);
	},
};

// ---- Claude -------------------------------------------------------------------------------------------------------

type Record_ = { skills: Record<string, string>; commands: Record<string, string>; mcpServers: Record<string, string> };

type ClaudePlan = {
	selected: Record<string, string>;
	commands: Record<string, Buffer>;
	previous: Record_;
	state: Record_;
	settings: JsonObject;
	trustFile: string;
	trust: JsonObject;
	retired: string[];
};

const RESERVED = new Set([".", "..", "synced", "anthropic-skills"]);

function skillFiles(root: string): string[] {
	// Recursively without following folder links, plus one level through them, as the Python adapters looked.
	const out = new Set<string>();
	const walk = (dir: string) => {
		for (const e of readdirSync(dir, { withFileTypes: true })) {
			const path = join(dir, e.name);
			if (e.isDirectory()) walk(path);
			else if (e.name === "SKILL.md") out.add(path);
		}
	};
	if (isDir(root)) {
		walk(root);
		for (const e of readdirSync(root)) if (statSync(join(root, e, "SKILL.md"), { throwIfNoEntry: false })?.isFile()) out.add(join(root, e, "SKILL.md"));
	}
	return [...out];
}

const declaredName = (file: string, fallback: string) => /^name:\s*['"]?([a-z0-9-]+)['"]?\s*$/m.exec(readFileSync(file, "utf8"))?.[1] ?? fallback;

function claudeTrust(c: Context, dest: string): [string, JsonObject] {
	// Claude reads $CLAUDE_CONFIG_DIR/.claude.json when that names the profile, and ~/.claude.json otherwise.
	const override = !!c.env.CLAUDE_CONFIG_DIR && resolve(c.env.CLAUDE_CONFIG_DIR) === resolve(dest);
	const file = join(override ? dest : c.home, ".claude.json");
	let state: Json = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
	if (!isObject(state) || ("projects" in state && !isObject(state.projects))) throw new Error(`Claude workspace trust state must contain a projects object: ${file}`);
	state = structuredClone(state);
	const projects = (state.projects ??= {}) as JsonObject;
	for (const root of pretrustRoots(c.home)) {
		const project = (projects[root] ??= {});
		if (!isObject(project)) throw new Error(`Claude workspace trust entry must be an object: ${root}`);
		project.hasTrustDialogAccepted = true;
	}
	// First-run answers, so a new profile opens like the others; a value the profile holds wins.
	for (const [key, value] of Object.entries(readObject(src(c, "claude", "state.json")))) if (!(key in state)) state[key] = value;
	return [file, state];
}

function claudePlan(c: Context, dest: string, entries: Entry[]): ClaudePlan {
	const resolved = (() => {
		try {
			return realpathSync(dest);
		} catch {
			return resolve(dest);
		}
	})();
	const under = (root: string) => {
		const r = existsSync(root) ? realpathSync(root) : resolve(root);
		return resolved === r || resolved.startsWith(`${r}/`);
	};
	if (resolved === "/" || resolved === realpathSync(c.home) || under(c.data) || under(join(c.home, "profile"))) throw new Error(`unsafe Claude destination: ${dest}`);
	for (const dir of ["skills", "commands"]) if (isLink(join(dest, dir))) throw new Error(`Claude ${dir} root must not be a symlink`);
	for (const file of ["settings.json", ".agents-managed.json"]) {
		const path = join(dest, file);
		if (existsSync(path) && !isObject(JSON.parse(readFileSync(path, "utf8")))) throw new Error(`Claude ${file} must be a JSON object`);
	}
	sharedPrompts(prompts(c), src(c, "claude", "commands"));
	// Only skills this host materialized: a local skill whose checkout is absent here has nothing to link.
	const selected: Record<string, string> = Object.fromEntries(present(entries, c.home, c.own).map((e) => [e.name, join(c.data, "skills", e.name)]));
	const personal = join(c.home, "profile/skills");
	if (isDir(personal))
		for (const name of readdirSync(personal).sort()) {
			let skill: boolean | undefined;
			try {
				skill = statSync(join(personal, name, "SKILL.md"), { throwIfNoEntry: false })?.isFile();
			} catch (error) {
				// A link this user cannot follow is skipped, as personalSkills warns.
				if (!unreadable(error)) throw error;
			}
			if (!skill) continue;
			if (name in selected) throw new Error(`Claude shared skill collision: ${name}`);
			selected[name] = join(personal, name);
		}
	for (const name of Object.keys(selected)) if (name.includes("/") || RESERVED.has(name)) throw new Error(`Claude invalid or reserved skill name: ${name}`);
	const commands: Record<string, Buffer> = {};
	for (const root of [prompts(c), src(c, "claude", "commands")]) {
		if (!isDir(root)) continue;
		for (const name of readdirSync(root).filter((f) => f.endsWith(".md")).sort()) {
			let body = readFileSync(join(root, name), "utf8");
			// Shared prompts stay user-invoked in Claude.
			if (root !== src(c, "claude", "commands")) body = body.replace("\n---\n", "\ndisable-model-invocation: true\n---\n");
			commands[name] = Buffer.from(body);
		}
	}
	const recordFile = join(dest, ".agents-managed.json");
	const raw: JsonObject = existsSync(recordFile) ? readObject(recordFile) : { skills: {}, commands: {} };
	raw.mcpServers ??= {}; // Records written before MCP management lack this group.
	if (Object.keys(raw).sort().join() !== "commands,mcpServers,skills" || Object.values(raw).some((v) => !isObject(v))) throw new Error("invalid Claude managed-entry record");
	const previous = raw as unknown as Record_;
	for (const group of ["skills", "commands"] as const)
		for (const [name, value] of Object.entries(previous[group])) {
			if (name.includes("/") || name === "." || name === ".." || typeof value !== "string") throw new Error("unsafe Claude managed-entry record");
			const target = join(dest, group, name);
			if (!exists(target)) continue;
			const unchanged = group === "skills" ? isLink(target) && readlinkSync(target) === value : isPlainFile(target) && sha256(readFileSync(target)) === value;
			if (!unchanged) throw new Error(`Claude managed entry changed locally; preserve and resolve before apply: ${target}`);
		}
	for (const [group, desired] of [["skills", selected], ["commands", commands]] as const)
		for (const name of Object.keys(desired)) if (exists(join(dest, group, name)) && !(name in previous[group])) throw new Error(`Claude native/${group} collision: ${join(dest, group, name)}`);
	const stems = new Set(Object.keys(commands).map((n) => n.replace(/\.md$/, "")));
	for (const file of skillFiles(join(dest, "skills"))) {
		const first = file.slice(join(dest, "skills").length + 1).split("/")[0]!;
		if (first in previous.skills) continue;
		const name = declaredName(file, file.split("/").at(-2)!);
		if (name in selected || stems.has(name)) throw new Error(`Claude native skill name collision: ${name} at ${file}`);
	}
	const declared = readObject(src(c, "claude", "settings.json"));
	// Per-model effort preferences are defaults, not overrides of choices made in Claude.
	const settings: JsonObject = { modelSettings: declared.modelSettings ?? null };
	delete declared.modelSettings;
	if (existsSync(join(dest, "settings.json"))) merge(settings, readObject(join(dest, "settings.json")));
	merge(settings, declared);
	const [trustFile, trust] = claudeTrust(c, dest);
	// User-scope MCP servers, beside trust in .claude.json; only unchanged managed ones are removed.
	const mcp = declaredMcp(src(c, "claude", "mcp.json"));
	if (mcp.retired.some((n) => n in mcp.servers || n in previous.mcpServers)) throw new Error("Claude retiredMcpServers must not name a managed server");
	let record: Record<string, string> = {};
	if (Object.keys(mcp.servers).length || "mcpServers" in trust) {
		const servers = (trust.mcpServers ??= {});
		if (!isObject(servers)) throw new Error("Claude mcpServers state must be an object");
		for (const [name, digest] of Object.entries(previous.mcpServers))
			if (name in servers && sha256(pyDumpsSorted(servers[name]!)) !== digest) throw new Error(`Claude managed MCP server changed locally; preserve and resolve before apply: ${name}`);
		for (const name of Object.keys(previous.mcpServers)) if (!(name in mcp.servers)) delete servers[name];
		for (const [name, server] of Object.entries(mcp.servers)) {
			if (name in servers && !(name in previous.mcpServers)) throw new Error(`Claude native/mcpServers collision: ${name}`);
			servers[name] = server;
		}
		for (const name of mcp.retired) delete servers[name];
		record = Object.fromEntries(Object.entries(mcp.servers).map(([n, s]) => [n, sha256(pyDumpsSorted(s))]));
	}
	const state: Record_ = { skills: selected, commands: Object.fromEntries(Object.entries(commands).map(([n, b]) => [n, sha256(b)])), mcpServers: record };
	return { selected, commands, previous, state, settings, trustFile, trust, retired: mcp.retired };
}

const writableCopy = (path: string) => isPlainFile(path) && (mode(path) & 0o600) === 0o600;
const readJsonFile = (path: string): Json => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {});

function claude(entries: () => Entry[]): Adapter {
	return {
		check(c, dest) {
			claudePlan(c, dest, entries());
		},
		apply(c, dest) {
			const p = claudePlan(c, dest, entries());
			for (const [name, source] of Object.entries(p.selected)) if (!statSync(join(source, "SKILL.md"), { throwIfNoEntry: false })?.isFile()) throw new Error(`Claude skill source missing: ${name}; run june harness apply`);
			mkdirSync(dest, { recursive: true });
			if (!same(readJsonFile(p.trustFile), p.trust)) {
				const backup = preserve(p.trustFile, join(dest, "backups"));
				if (backup) c.log(`Claude preserved ${p.trustFile} at ${backup}`);
				writeAtomic(p.trustFile, json2(p.trust), 0o600);
			}
			const config = join(dest, "settings.json");
			if (!existsSync(config) || !same(readJsonFile(config), p.settings) || isLink(config) || (mode(config) & 0o600) !== 0o600) {
				const backup = preserve(config, join(dest, "backups"));
				if (backup) c.log(`Claude preserved ${config} at ${backup}`);
				writeAtomic(config, json2(p.settings), existsSync(config) ? mode(config) | 0o600 : 0o600);
			}
			// Instructions are inlined: an @import can need approval in every project under an account profile.
			const content = readFileSync(src(c, "claude", "AGENTS.md"));
			for (const name of ["CLAUDE.md", "AGENTS.md"]) {
				const target = join(dest, name);
				if (existsSync(target) && (isLink(target) || !readFileSync(target).equals(content))) {
					const backup = preserve(target, join(dest, "backups"));
					if (backup) c.log(`Claude preserved ${target} at ${backup}`);
				}
				if (isLink(target)) unlinkSync(target);
				writeIfChanged(target, content, 0o644);
			}
			for (const [group, desired] of [["skills", p.selected], ["commands", p.commands]] as const) {
				mkdirSync(join(dest, group), { recursive: true });
				for (const name of Object.keys(p.previous[group])) if (!(name in desired)) rmSync(join(dest, group, name), { force: true });
			}
			for (const [name, source] of Object.entries(p.selected)) {
				const target = join(dest, "skills", name);
				if (isLink(target) && readlinkSync(target) === source) continue;
				if (isLink(target)) unlinkSync(target);
				symlinkSync(source, target);
			}
			for (const [name, body] of Object.entries(p.commands)) writeIfChanged(join(dest, "commands", name), body, 0o644);
			writeIfChanged(join(dest, ".agents-managed.json"), json2(p.state), 0o644);
		},
		verify(c, dest) {
			const p = claudePlan(c, dest, entries());
			const actual = readJsonFile(p.trustFile);
			if (!contains(actual, p.trust)) throw new Error("Claude workspace trust differs; run june harness apply");
			const present = p.retired.filter((n) => isObject(actual) && isObject(actual.mcpServers) && n in actual.mcpServers).sort();
			if (present.length) throw new Error(`Claude retired MCP servers present: ${present.join(", ")}; run june harness apply`);
			if (!same(readJsonFile(join(dest, ".agents-managed.json")), p.state)) throw new Error("Claude managed-entry record differs from deployment");
			const config = join(dest, "settings.json");
			if (isLink(config) || (mode(config) & 0o600) !== 0o600 || !contains(readJsonFile(config), p.settings))
				throw new Error("Claude settings differ from declared preferences or are not writable copies");
			const content = readFileSync(src(c, "claude", "AGENTS.md"));
			for (const name of ["CLAUDE.md", "AGENTS.md"]) {
				const target = join(dest, name);
				if (isLink(target) || !readFileSync(target).equals(content) || mode(target) !== 0o644) throw new Error("Claude instructions differ from source or are not writable");
			}
			for (const [name, source] of Object.entries(p.selected)) {
				const target = join(dest, "skills", name);
				if (!isLink(target) || readlinkSync(target) !== source) throw new Error(`Claude skill link differs: ${name}`);
			}
			for (const [name, body] of Object.entries(p.commands)) if (!readFileSync(join(dest, "commands", name)).equals(body)) throw new Error(`Claude prompt differs: ${name}`);
		},
	};
}

// ---- Antigravity --------------------------------------------------------------------------------------------------

// `agy mcp enable|disable` changes this flag without editing the server.
const agyDigest = (server: JsonObject) => sha256(pyDumpsSorted(Object.fromEntries(Object.entries(server).filter(([k]) => k !== "disabled"))));

function agyPlan(c: Context, runtime: string): [Map<string, JsonObject>, string] {
	const config = join(c.home, ".gemini/config");
	for (const dir of [runtime, config]) checkDestination(dir, c.home, c.data);
	const settingsFile = join(runtime, "settings.json");
	const settings = existsSync(settingsFile) ? readObject(settingsFile, { strict: true }) : {};
	Object.assign(settings, readObject(src(c, "agy", "settings.json"), { strict: true }));
	const manifestFile = join(config, "skills.json");
	const manifest = existsSync(manifestFile) ? readObject(manifestFile, { strict: true }) : {};
	const list = (manifest.entries ??= []);
	if (!Array.isArray(list) || list.some((e) => !isObject(e) || typeof e.path !== "string")) throw new Error(`expected an array of skill path entries: ${manifestFile}`);
	const real = (p: string) => {
		try {
			return realpathSync(p);
		} catch {
			return resolve(p);
		}
	};
	for (const path of [join(c.data, "skills"), join(c.home, "profile/skills")]) {
		const found = (list as JsonObject[]).filter((e) => real(resolve(config, e.path as string)) === real(path));
		if (found.length && (found.length !== 1 || Object.keys(found[0]!).join() !== "path")) throw new Error(`agy shared skill root conflicts with an existing manifest entry: ${path}`);
		if (!found.length) list.push({ path });
	}
	const mcpFile = join(config, "mcp_config.json");
	const current = existsSync(mcpFile) ? readObject(mcpFile, { allowEmpty: true, strict: true }) : {};
	const servers = (current.mcpServers ??= {});
	if (!isObject(servers)) throw new Error(`expected an mcpServers object: ${mcpFile}`);
	const recordFile = join(config, ".agents-mcp.json");
	const previous = existsSync(recordFile) ? readObject(recordFile, { strict: true }) : {};
	const declared = declaredMcp(src(c, "agy", "mcp.json")).servers;
	for (const [name, digest] of Object.entries(previous))
		if (name in servers && (!isObject(servers[name]) || agyDigest(servers[name] as JsonObject) !== digest)) throw new Error(`agy managed MCP server changed locally: ${name}`);
	for (const name of Object.keys(previous)) if (!(name in declared)) delete servers[name];
	for (const [name, server] of Object.entries(declared)) {
		if (name in servers && !(name in previous)) throw new Error(`agy native MCP server collision: ${name}`);
		const old = servers[name];
		servers[name] = isObject(old) && "disabled" in old ? { ...server, disabled: old.disabled! } : server;
	}
	const changes = new Map<string, JsonObject>([
		[settingsFile, settings],
		[manifestFile, manifest],
		[mcpFile, current],
		[recordFile, Object.fromEntries(Object.entries(declared).map(([n, s]) => [n, agyDigest(s)]))],
	]);
	return [changes, config];
}

function agyDeploy(c: Context, runtime: string, verify: boolean): void {
	const [changes, config] = agyPlan(c, runtime);
	for (const [path, data] of changes) {
		if (writableCopy(path) && same(readObject(path, { allowEmpty: path.endsWith("mcp_config.json"), strict: true }), data)) continue;
		if (verify) throw new Error(`agy deployment mismatch: ${path}`);
		writeAtomic(path, json2(data), 0o600);
	}
	const instructions = join(config, "AGENTS.md");
	const content = readFileSync(src(c, "agy", "AGENTS.md"));
	const old = existsSync(instructions) ? readFileSync(instructions) : undefined;
	if (!writableCopy(instructions) || !old?.equals(content)) {
		if (verify) throw new Error(`agy deployment mismatch: ${instructions}`);
		if (old && !old.equals(content)) {
			const backup = join(config, `agents-AGENTS.md.${createHash("sha256").update(String(Date.now()) + Math.random()).digest("hex").slice(0, 8)}`);
			writeFileSync(backup, old, { mode: 0o600 });
			c.log(`agy preserved ${instructions} at ${backup}`);
		}
		writeAtomic(instructions, content, 0o600);
	}
}

const agy: Adapter = {
	check: (c, dest) => void agyPlan(c, dest),
	apply: (c, dest) => agyDeploy(c, dest, false),
	verify: (c, dest) => agyDeploy(c, dest, true),
};

// ---- Codex --------------------------------------------------------------------------------------------------------

const tomlJson = (text: string, file: string): JsonObject => {
	try {
		const parsed = JSON.parse(yq(["-p", "toml", "-o", "json", "."], text || "\n"));
		return isObject(parsed) ? parsed : {};
	} catch (error) {
		throw new Error(`invalid or unsupported TOML in ${file}: ${(error as Error).message}`);
	}
};

// Top-level maps are written as tables, after the inline values that belong at the root.
const CODEX_MERGE =
	'. * (strenv(CODEX_DECLARED) | from_json) | (.[] | select(kind == "map")) style="" | to_entries | sort_by((.value | (kind == "map" or (kind == "seq" and (.[0] | kind == "map"))))) | from_entries';

function codexConfig(c: Context, file: string, current: string): string {
	const actual = tomlJson(current, file);
	const declared = tomlJson(readFileSync(src(c, "codex", "config.toml"), "utf8"), src(c, "codex", "config.toml"));
	const servers = actual.mcp_servers ?? {};
	if (!isObject(servers)) throw new Error("mcp_servers must be a TOML table");
	// Server definitions Codex already has are its own.
	const additions = Object.fromEntries(Object.entries(declaredMcp(src(c, "codex", "mcp.json")).servers).filter(([n]) => !(n in servers)));
	if (Object.keys(additions).length) declared.mcp_servers = additions;
	const expected: JsonObject = { ...actual, ...declared };
	if (Object.keys(additions).length) expected.mcp_servers = { ...servers, ...additions };
	if (same(expected, actual)) return current;
	const merged = yq(["-p", "toml", "-o", "toml", CODEX_MERGE], current || "\n", { ...process.env, CODEX_DECLARED: JSON.stringify(declared) });
	if (!same(tomlJson(merged, file), expected)) throw new Error("could not merge config.toml without changing existing TOML values");
	return merged;
}

function codexDeploy(c: Context, runtime: string, step: "check" | "apply" | "verify"): void {
	checkDestination(runtime, c.home, c.data);
	const skillRoot = join(runtime, "skills");
	if (isLink(skillRoot) || (exists(skillRoot) && !isDir(skillRoot))) throw new Error(`Codex skill root must be a real directory: ${skillRoot}`);
	const link = join(skillRoot, "agents-profile");
	const personal = join(c.home, "profile/skills");
	const linked = isLink(link) && readlinkSync(link) === personal;
	if (isDir(personal) && !linked && exists(link)) throw new Error(`Codex personal skill link collision: ${link}`);
	const config = join(runtime, "config.toml");
	const instructions = join(runtime, "AGENTS.md");
	const oldConfig = existsSync(config) ? readFileSync(config, "utf8") : "";
	const files: [string, Buffer, Buffer][] = [
		[config, Buffer.from(oldConfig), Buffer.from(codexConfig(c, config, oldConfig))],
		[instructions, existsSync(instructions) ? readFileSync(instructions) : Buffer.alloc(0), readFileSync(src(c, "codex", "AGENTS.md"))],
	];
	if (step === "check") return;
	for (const [path, old, content] of files) {
		if (isPlainFile(path) && old.equals(content) && (mode(path) & 0o600) === 0o600) continue;
		if (step === "verify") throw new Error(`Codex deployment mismatch: ${path}`);
		mkdirSync(runtime, { recursive: true, mode: 0o700 });
		if (existsSync(path) && !old.equals(content)) {
			const backups = join(runtime, "backups");
			mkdirSync(backups, { recursive: true, mode: 0o700 });
			writeFileSync(join(backups, `agents-${path.split("/").at(-1)}${createHash("sha256").update(String(Date.now()) + Math.random()).digest("hex").slice(0, 8)}`), old, { mode: 0o600 });
		}
		writeAtomic(path, content, 0o600);
	}
	if (isDir(personal) && !linked) {
		if (step === "verify") throw new Error(`Codex deployment mismatch: ${link}`);
		mkdirSync(skillRoot, { recursive: true });
		symlinkSync(personal, link);
	}
}

const codex: Adapter = {
	check: (c, dest) => codexDeploy(c, dest, "check"),
	apply: (c, dest) => codexDeploy(c, dest, "apply"),
	verify: (c, dest) => codexDeploy(c, dest, "verify"),
};

// ---- The commands -------------------------------------------------------------------------------------------------

function adapters(entries: () => Entry[]): Record<Harness, Adapter> {
	return { pi, opencode, hermes, claude: claude(entries), june, agy, codex };
}

/** A harness's own skill sharing a name with a shared one would shadow it. Claude tells its own links apart. */
function nativeCollisions(c: Context, names: Harness[], entries: Entry[]): void {
	const shared = new Set([...entries.map((e) => e.name), ...Object.keys(personalSkills(c.home))]);
	const dest = destinations(c);
	for (const name of names) {
		if (name === "claude" || name === "june") continue;
		const roots = [join(dest[name], "skills"), ...(name === "agy" ? [join(c.home, ".gemini/skills"), join(c.home, ".gemini/config/skills")] : [])];
		for (const root of roots)
			for (const file of skillFiles(root)) {
				const declared = declaredName(file, file.split("/").at(-2)!);
				if (shared.has(declared)) throw new Error(`${name}: native/shared skill name collision: ${declared} at ${file}`);
			}
	}
}

function validatePrompts(c: Context): void {
	const dir = prompts(c);
	if ((isLink(dir) && !isDir(dir)) || (exists(dir) && !isDir(dir))) throw new Error(`personal prompts root is not a directory: ${dir}`);
	for (const [name, rel] of [["pi", "prompts"], ["opencode", "commands"], ["claude", "commands"]]) sharedPrompts(dir, src(c, name!, rel!));
}

function preflight(c: Context, names: Harness[]): Entry[] {
	const entries = lockedEntries(declarations(join(c.data, "skills.json")), c.data);
	collisions(entries, c.home);
	validatePrompts(c);
	const all = adapters(() => entries);
	const dest = destinations(c);
	for (const name of names) prefix(name, () => all[name].check(c, dest[name]));
	nativeCollisions(c, names, entries);
	return entries;
}

const prefix = (name: string, fn: () => void) => {
	try {
		fn();
	} catch (error) {
		const message = (error as Error).message;
		throw new Error(message.toLowerCase().startsWith(name) ? message : `${name}: ${message}`);
	}
};

/** Check everything, rebuild the skills tree if it drifted, then deploy and verify each enabled harness. */
export function apply(c: Context = context()): void {
	const names = enabled(c.env);
	const entries = preflight(c, names);
	try {
		checkTree(entries, c.data, c.home, c.own);
	} catch {
		c.log("Rebuilding community skills from skills.lock");
		// Fetch and check the whole staged tree before replacing anything.
		realize(entries, c.data, c.home, { update: false, warn: (line) => console.error(line), own: c.own });
	}
	checkTree(entries, c.data, c.home, c.own);
	const all = adapters(() => entries);
	const dest = destinations(c);
	for (const name of names) {
		prefix(name, () => all[name].apply(c, dest[name]));
		prefix(name, () => all[name].verify(c, dest[name]));
		c.log(`${name}: applied to ${dest[name]}`);
	}
}

/** Read-only report; returns whether anything failed. */
export function doctor(c: Context = context()): boolean {
	const failures: string[] = [];
	const report = (label: string, action: () => string | void) => {
		try {
			const detail = action();
			c.log(`OK ${label}${detail ? `: ${detail}` : ""}`);
		} catch (error) {
			failures.push(label);
			c.log(`FAIL ${label}: ${(error as Error).message}`);
		}
	};
	const env = { ...c.env, GIT_OPTIONAL_LOCKS: "0" };
	c.log(`Declared config: ${c.data}`);
	report("revision", () => git(c.data, ["rev-parse", "--short", "HEAD"], { env }));
	report("branch", () => git(c.data, ["symbolic-ref", "--quiet", "--short", "HEAD"], { env }));
	report("working tree", () => git(c.data, ["status", "--porcelain"], { env }) || "clean");
	let entries: Entry[] = [];
	report("manifest/lock", () => {
		entries = lockedEntries(declarations(join(c.data, "skills.json")), c.data);
		return `${entries.length} locked community skills`;
	});
	report("community tree", () => checkTree(entries, c.data, c.home, c.own));
	for (const rel of ["skills", "prompts"]) {
		const path = join(c.home, "profile", rel);
		c.log(`Personal ${rel}: ${path} (${isDir(path) ? "present" : "absent; optional"})`);
	}
	report("personal layouts and duplicate names", () => collisions(entries, c.home));
	report("personal prompts", () => validatePrompts(c));
	let names: Harness[] = [];
	report("enabled harnesses", () => (names = enabled(c.env)).join(", "));
	report("native/shared skill names", () => nativeCollisions(c, names, entries));
	for (const command of ["git", "yq"]) report(`dependency ${command}`, () => (onPath(command) ? command : (() => { throw new Error(`missing ${command}`); })()));
	const all = adapters(() => entries);
	const dest = destinations(c);
	for (const name of names) {
		c.log(`${name} destination: ${dest[name]}`);
		const label = name === "claude" ? `${name} (${dest[name]})` : name;
		report(`${label} preflight`, () => all[name].check(c, dest[name]));
		report(`${label} deployment`, () => all[name].verify(c, dest[name]));
		const binary = name === "hermes" ? "hermes" : name;
		c.log(`${name} binary: ${onPath(binary) ? binary : "not installed; config deployment does not require it"}`);
	}
	return failures.length > 0;
}

/** Fast-forward ~/.agents from its upstream, refusing anything ambiguous, then apply. */
export function sync(c: Context = context()): void {
	const env = { ...c.env, GIT_OPTIONAL_LOCKS: "0" };
	const branch = git(c.data, ["symbolic-ref", "--quiet", "--short", "HEAD"], { env });
	if (git(c.data, ["status", "--porcelain", "--untracked-files=all"], { env })) throw new Error("sync refuses a dirty working tree");
	const gitdir = git(c.data, ["rev-parse", "--absolute-git-dir"], { env });
	if (["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"].some((p) => exists(join(gitdir, p)))) throw new Error("sync refuses an in-progress Git operation");
	const upstream = git(c.data, ["rev-parse", "--abbrev-ref", "@{upstream}"], { env });
	git(c.data, ["merge-base", "--is-ancestor", "HEAD", upstream], { env });
	c.log(`Updating ${branch} from ${upstream} (fast-forward only)`);
	git(c.data, ["pull", "--ff-only"], { env });
	apply(c);
}
