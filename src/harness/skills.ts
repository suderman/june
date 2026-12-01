// Community skills locked to exact Git revisions, plus local skills other checkouts own, materialized into
// ~/.agents/skills, where every harness finds them. A local entry, {"name", "local": path or [paths]}, links the first
// path present on this host, such as a writable checkout before a pinned copy; it is never fetched or locked, and a
// host with none of its paths goes without it. June's own skills, the entries that name the packaged copy in
// ~/.config/june/skills, follow the source this june runs from instead. Nothing here changes personal skills or a
// harness's own skills.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync, chmodSync, mkdtempSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, posix } from "node:path";
import { exists, git, isDir, isLink, json2, parseStrict } from "./files.ts";

export const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REVISION = /^[0-9a-f]{40}$/;

export type GitEntry = { name: string; git: string; path: string; ref: string; revision?: string };
export type LocalEntry = { name: string; local: string | string[] };
export type Entry = GitEntry | LocalEntry;
export const isLocal = (e: Entry): e is LocalEntry => "local" in e;

/** skills.json or skills.lock, validated, sorted by name. */
export function parseDeclarations(data: unknown, filename: string, locked = false): Entry[] {
	if (typeof data !== "object" || data === null || Array.isArray(data) || Object.keys(data).join() !== "skills" || !Array.isArray((data as any).skills))
		throw new Error(`${filename}: expected an object containing a skills array`);
	const entries: Entry[] = [];
	const names = new Set<string>();
	const allowed = new Set(["name", "git", "path", "ref", ...(locked ? ["revision"] : [])]);
	for (const raw of (data as any).skills as unknown[]) {
		if (raw && typeof raw === "object" && !Array.isArray(raw) && "local" in raw) {
			const entry = raw as Record<string, unknown>;
			const paths = typeof entry.local === "string" ? [entry.local] : entry.local;
			if (
				Object.keys(entry).sort().join() !== "local,name" ||
				typeof entry.name !== "string" ||
				!Array.isArray(paths) ||
				!paths.length ||
				!paths.every((p) => typeof p === "string" && p.trim())
			)
				throw new Error(`${filename}: a local skill needs only name and local, a path or a list of paths`);
			if (!NAME.test(entry.name) || names.has(entry.name)) throw new Error(`invalid or duplicate skill name: ${entry.name}`);
			if (!(paths as string[]).every((p) => p.startsWith("/") || p.startsWith("~/"))) throw new Error(`${entry.name}: local paths must be absolute or start with ~/`);
			names.add(entry.name);
			entries.push({ name: entry.name, local: entry.local as string | string[] });
			continue;
		}
		if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).some((k) => !allowed.has(k)) || !("name" in raw && "git" in raw))
			throw new Error(`${filename}: each skill needs name and git; optional path and ref`);
		if (Object.values(raw).some((v) => typeof v !== "string" || !v.trim())) throw new Error(`${filename}: skill fields must be nonempty strings`);
		const entry = { path: ".", ref: "HEAD", ...(raw as Record<string, string>) } as GitEntry;
		if (!NAME.test(entry.name) || entry.name.length > 64) throw new Error(`invalid skill name: ${entry.name}`);
		if (names.has(entry.name)) throw new Error(`duplicate skill name: ${entry.name}`);
		names.add(entry.name);
		const parts = entry.path.split("/").filter((p) => p && p !== ".");
		if (entry.path.startsWith("/") || parts.includes("..") || parts.includes(".git")) throw new Error(`${entry.name}: path must stay within the upstream repository`);
		entry.path = parts.length ? posix.normalize(parts.join("/")) : ".";
		if (entry.git.startsWith("-") || entry.ref.startsWith("-")) throw new Error(`${entry.name}: git and ref cannot start with '-'`);
		if (locked && !REVISION.test(entry.revision ?? "")) throw new Error(`${entry.name}: lock needs an exact 40-character Git revision`);
		entries.push(entry);
	}
	return entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export const declarations = (file: string, locked = false) => parseDeclarations(parseStrict(readFileSync(file, "utf8"), file), file.split("/").at(-1)!, locked);

const expand = (path: string, home: string) => (path.startsWith("~/") ? join(home, path.slice(2)) : path);
export const candidates = (e: LocalEntry, home: string) => (typeof e.local === "string" ? [e.local] : e.local).map((p) => expand(p, home));
/**
 * Where June's own skills come from in this run: the checkout this june runs from, or, from the package, the packaged
 * copy Home Manager links at ~/.config/june/skills. Every June wrapper selects the same source (nix/source.nix), so
 * apply and doctor follow ~/.config/june/source with the rest, and a rollback to none links the packaged skills.
 */
export const ownSkills = (home: string, root = dirname(dirname(import.meta.dirname))) =>
	root.startsWith("/nix/store/") ? join(home, ".config/june/skills") : join(root, "skills");
/**
 * The source a local entry links to. One of June's own skills, an entry naming its packaged copy, links the one in
 * `own` when that has it; any other entry links its first path present on this host.
 */
export const localSource = (e: LocalEntry, home: string, own = ownSkills(home)) => {
	const paths = candidates(e, home);
	if (paths.includes(join(home, ".config/june/skills", e.name)) && isDir(join(own, e.name))) return join(own, e.name);
	return paths.find(isDir);
};
/** The entries this host can install: every Git skill, and local ones with a path present here. */
export const present = (entries: Entry[], home: string, own?: string) => entries.filter((e) => !isLocal(e) || localSource(e, home, own) !== undefined);

const withoutRevision = ({ revision: _, ...e }: GitEntry) => e;

/** skills.lock's revisions for skills.json's Git entries, with its local entries, sorted by name. */
export function lockedEntries(manifest: Entry[], data: string): Entry[] {
	const locked = declarations(join(data, "skills.lock"), true) as GitEntry[];
	const gitEntries = manifest.filter((e) => !isLocal(e)) as GitEntry[];
	if (JSON.stringify(locked.map(withoutRevision).map(canonical)) !== JSON.stringify(gitEntries.map(canonical)))
		throw new Error("skills.lock does not match skills.json; run june harness skill update");
	return [...locked, ...manifest.filter(isLocal)].sort((a, b) => (a.name < b.name ? -1 : 1));
}

const canonical = (e: object) => Object.fromEntries(Object.entries(e).sort(([a], [b]) => (a < b ? -1 : 1)));

/** The name a SKILL.md declares, requiring frontmatter with a name and a description. */
export function skillName(file: string): string {
	const text = readFileSync(file, "utf8");
	const front = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
	if (!front) throw new Error(`${file}: expected SKILL.md frontmatter`);
	const name = /^name:\s*['"]?([a-z0-9-]+)['"]?\s*$/m.exec(front[1]!);
	if (!name || !/^description:\s*\S/m.test(front[1]!)) throw new Error(`${file}: expected name and description in SKILL.md`);
	return name[1]!;
}

function* walk(dir: string): Generator<string> {
	for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
		const path = join(dir, e.name);
		yield path;
		if (e.isDirectory()) yield* walk(path);
	}
}

export function validateSkill(dir: string, name: string): void {
	if (!statSync(join(dir, "SKILL.md"), { throwIfNoEntry: false })?.isFile())
		throw new Error(`${name}: missing requested skill path or SKILL.md: ${dir}`);
	if (skillName(join(dir, "SKILL.md")) !== name) throw new Error(`${name}: SKILL.md name must match the materialized directory name`);
	for (const path of walk(dir)) if (path.endsWith("/SKILL.md") && path !== join(dir, "SKILL.md")) throw new Error(`${name}: nested skill directories are not supported; select each skill separately`);
}

/** Whether ERROR is the filesystem refusing a path, such as a link into a home this user cannot read, not a bad skill. */
export const unreadable = (error: unknown) => ["EACCES", "EPERM", "ELOOP", "ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException)?.code ?? "");

const readableDir = (path: string) => {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
};

/** ~/profile/skills by name, each validated. An entry this user cannot read, or a broken link, is skipped with a warning. */
export function personalSkills(home: string, warn: (line: string) => void = console.error): Record<string, string> {
	const dir = join(home, "profile/skills");
	if (!exists(dir)) return {};
	if (!isDir(dir)) throw new Error(`personal skills root is not a directory: ${dir}`);
	const skills: Record<string, string> = {};
	for (const name of readdirSync(dir).sort()) {
		const path = join(dir, name);
		try {
			statSync(join(path, "SKILL.md"));
		} catch (error) {
			// A readable folder without SKILL.md is a malformed skill, reported below; anything else unreadable is skipped.
			if (unreadable(error) && !((error as NodeJS.ErrnoException).code === "ENOENT" && readableDir(path))) {
				warn(`skipping unreadable personal skill ${path}: ${(error as Error).message}`);
				continue;
			}
		}
		if (!NAME.test(name) || name.length > 64 || !isDir(path)) throw new Error(`invalid personal skill directory: ${path}`);
		validateSkill(path, name);
		skills[name] = path;
	}
	return skills;
}

export function collisions(entries: Entry[], home: string, warn?: (line: string) => void): void {
	const overlap = Object.keys(personalSkills(home, warn)).filter((n) => entries.some((e) => e.name === n));
	if (overlap.length) throw new Error(`community/personal skill name collision: ${overlap.sort().join(", ")}`);
}

type TreeState = Record<string, (string | number)[]>;

/** Each file's hash and mode and each folder, relative to `dir`; a local skill is its link target. */
export function treeState(dir: string, links: Set<string>): TreeState {
	const out: TreeState = {};
	const paths = [...walkAll(dir, links)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
	for (const rel of paths) {
		if (rel === ".state.json") continue;
		const path = join(dir, rel);
		if (!rel.includes("/") && links.has(rel)) {
			out[rel] = ["link", readlinkSync(path)];
			continue;
		}
		const st = statSync(path, { throwIfNoEntry: false });
		if (isLink(path) || !st || !(st.isFile() || st.isDirectory())) throw new Error(`generated skills contain a symlink or special file: ${path}`);
		out[rel] = st.isFile() ? [createHash("sha256").update(readFileSync(path)).digest("hex"), st.mode & 0o777] : ["directory"];
	}
	return out;
}

// Python's Path.rglob order is sorted afterwards; list every path, not descending into linked skills.
function* walkAll(dir: string, links: Set<string>, prefix = ""): Generator<string> {
	for (const e of readdirSync(join(dir, prefix), { withFileTypes: true })) {
		const rel = prefix ? `${prefix}/${e.name}` : e.name;
		yield rel;
		if (e.isDirectory() && !(prefix === "" && links.has(e.name))) yield* walkAll(dir, links, rel);
	}
}

/** Check ~/.agents/skills against the entries: the right names, links and contents, as last materialized. */
export function checkTree(entries: Entry[], data: string, home: string, own?: string): void {
	const target = join(data, "skills");
	if (isLink(target) || !isDir(target)) throw new Error("skills must be a generated directory; run june harness apply");
	const installed = present(entries, home, own);
	const expected = new Set([...installed.map((e) => e.name), ".state.json"]);
	const actual = new Set(readdirSync(target));
	if (expected.size !== actual.size || [...expected].some((n) => !actual.has(n))) throw new Error("skills does not match the lock; run june harness apply");
	const links = new Set(installed.filter(isLocal).map((e) => e.name));
	for (const e of installed) {
		if (isLocal(e) && readlinkSync(join(target, e.name)) !== localSource(e, home, own)) throw new Error(`${e.name}: link does not point at ${localSource(e, home, own)}; run june harness apply`);
		validateSkill(join(target, e.name), e.name);
	}
	const state = JSON.parse(readFileSync(join(target, ".state.json"), "utf8"));
	const want = { skills: installed, tree: treeState(target, links) };
	if (stable(state) !== stable(want)) throw new Error("materialized skills differ from locked state; run june harness apply");
}

const stable = (v: unknown): string =>
	JSON.stringify(v, (_k, value) => (value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, value[k]])) : value));

/** Extract `entry.path` at `entry.revision` from `repository` into `destination`, refusing submodules, links and escapes. */
function copySkill(repository: string, entry: GitEntry, destination: string): void {
	const tree = git(repository, ["ls-tree", "-r", entry.revision!, "--", entry.path]);
	if (tree.split("\n").some((l) => l.startsWith("160000 "))) throw new Error(`${entry.name}: submodules are not supported in skill directories`);
	const archive = git(repository, ["archive", "--format=tar", entry.revision!, "--", entry.path], { binary: true }) as unknown as Buffer;
	mkdirSync(destination);
	for (const member of untar(archive)) {
		let rel = member.name.replace(/\/$/, "");
		if (entry.path !== ".") {
			// Git archives include the parent folders of a selected path.
			if (rel !== entry.path && !rel.startsWith(`${entry.path}/`)) continue;
			rel = rel === entry.path ? "" : rel.slice(entry.path.length + 1);
		}
		if (rel.startsWith("/") || rel.split("/").includes("..")) throw new Error(`${entry.name}: unsafe archive path ${member.name}`);
		if (member.type !== "dir" && member.type !== "file") throw new Error(`${entry.name}: symlinks and special files are not supported`);
		const target = rel ? join(destination, rel) : destination;
		if (member.type === "dir") mkdirSync(target, { recursive: true });
		else {
			mkdirSync(join(target, ".."), { recursive: true });
			writeFileSync(target, member.data);
			chmodSync(target, member.mode & 0o111 ? 0o755 : 0o644);
		}
	}
	validateSkill(destination, entry.name);
}

type TarMember = { name: string; type: "file" | "dir" | "other"; mode: number; data: Buffer };

/** The members of an uncompressed ustar or pax archive, as git archive writes. */
export function untar(buffer: Buffer): TarMember[] {
	const out: TarMember[] = [];
	let offset = 0;
	let paxPath: string | undefined;
	let longName: string | undefined;
	const field = (start: number, length: number) => buffer.subarray(offset + start, offset + start + length).toString("utf8").replace(/\0.*$/s, "");
	while (offset + 512 <= buffer.length) {
		if (buffer.subarray(offset, offset + 512).every((b) => b === 0)) break;
		const size = parseInt(field(124, 12).trim() || "0", 8);
		const flag = field(156, 1) || "0";
		const prefix = field(345, 155);
		let name = (prefix ? `${prefix}/` : "") + field(0, 100);
		const mode = parseInt(field(100, 8).trim() || "0", 8);
		const data = buffer.subarray(offset + 512, offset + 512 + size);
		offset += 512 + Math.ceil(size / 512) * 512;
		if (flag === "x" || flag === "g") {
			// pax: "len key=value\n" records; git puts its commit id in a global header.
			for (const record of data.toString("utf8").split("\n")) {
				const m = /^\d+ path=(.*)$/.exec(record);
				if (m && flag === "x") paxPath = m[1];
			}
			continue;
		}
		if (flag === "L") {
			longName = data.toString("utf8").replace(/\0.*$/s, "");
			continue;
		}
		name = paxPath ?? longName ?? name;
		paxPath = longName = undefined;
		out.push({ name, type: flag === "5" ? "dir" : flag === "0" || flag === "\0" ? "file" : "other", mode, data: Buffer.from(data) });
	}
	return out;
}

/**
 * Rebuild ~/.agents/skills from `entries`, fetching each Git skill at its locked revision (or its ref, when
 * `update`), and replace the tree and, as asked, skills.lock and skills.json only once everything has been fetched
 * and checked.
 */
export function realize(entries: Entry[], data: string, home: string, options: { update: boolean; select?: boolean; warn?: (line: string) => void; own?: string }): void {
	const target = join(data, "skills");
	const scratch = join(data, ".scratch");
	for (const path of [target, scratch]) if (isLink(path) || (exists(path) && !isDir(path))) throw new Error(`${path.split("/").at(-1)} must be a generated directory, not a symlink or file`);
	mkdirSync(scratch, { recursive: true, mode: 0o700 });
	const work = mkdtempSync(join(scratch, "skills-"));
	try {
		const staged = join(work, "skills");
		mkdirSync(staged);
		const fetched = new Map<string, [string, string]>();
		for (const entry of entries) {
			if (isLocal(entry)) {
				const source = localSource(entry, home, options.own);
				if (!source) {
					options.warn?.(`${entry.name}: none of its local paths is on this host; skipped`);
					continue;
				}
				validateSkill(source, entry.name);
				symlinkSync(source, join(staged, entry.name));
				continue;
			}
			// Add and remove keep existing revisions, so unrelated skills never advance.
			const ref = options.update ? (entry.revision ?? entry.ref) : entry.revision!;
			const key = `${entry.git}\0${ref}`;
			if (!fetched.has(key)) {
				const repository = join(work, `git-${fetched.size}`);
				mkdirSync(repository);
				git(repository, ["init", "--quiet"]);
				git(repository, ["fetch", "--quiet", "--depth=1", "--", entry.git, ref]);
				fetched.set(key, [repository, git(repository, ["rev-parse", "FETCH_HEAD^{commit}"])]);
			}
			const [repository, revision] = fetched.get(key)!;
			if (entry.revision && revision !== entry.revision) throw new Error(`${entry.name}: fetched revision does not match lock`);
			entry.revision = revision;
			copySkill(repository, entry, join(staged, entry.name));
		}
		const community = entries.filter((e) => !isLocal(e));
		if (options.update) writeFileSync(join(work, "skills.lock"), json2({ skills: community.map(pythonOrder) }));
		if (options.select) writeFileSync(join(work, "skills.json"), json2({ skills: entries.map((e) => (isLocal(e) ? e : pythonOrder(withoutRevision(e as GitEntry)))) }));
		const installed = present(entries, home, options.own);
		const links = new Set(installed.filter(isLocal).map((e) => e.name));
		writeFileSync(join(staged, ".state.json"), json2({ skills: installed, tree: treeState(staged, links) }));
		// Every fetch and check is done; only now replace the tree and the source files.
		if (exists(target)) renameSync(target, join(work, "previous"));
		renameSync(staged, target);
		if (options.update) renameSync(join(work, "skills.lock"), join(data, "skills.lock"));
		if (options.select) renameSync(join(work, "skills.json"), join(data, "skills.json"));
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
}

// skills.lock and skills.json keep the key order ~/.agents always wrote.
const pythonOrder = (e: Partial<GitEntry>) => Object.fromEntries((["path", "ref", "name", "git", "revision"] as const).filter((k) => k in e).map((k) => [k, e[k]]));

/** `june harness skill list|add|remove|update`: lines to print. */
export function skillCommand(args: string[], data: string, home = homedir(), warn: (line: string) => void = console.error): string[] {
	const [command, ...rest] = args;
	const manifest = declarations(join(data, "skills.json"));
	let entries = command === "update" ? manifest : lockedEntries(manifest, data);
	if (command === "list") {
		if (rest.length) throw new Error("use june harness skill list");
		return [
			"NAME\tREF\tREVISION\tGIT\tPATH",
			...entries.map((e) => (isLocal(e) ? [e.name, "local", "-", "-", candidates(e, home).join(" ")] : [e.name, e.ref, e.revision!, e.git, e.path]).join("\t")),
		];
	}
	if (command === "add") {
		const [name, url, ...flags] = rest;
		if (!name || !url) throw new Error("use june harness skill add NAME GIT [--path PATH] [--ref REF]");
		const candidate: Record<string, string> = { name, git: url, path: ".", ref: "HEAD" };
		for (let i = 0; i < flags.length; i += 2) {
			if ((flags[i] !== "--path" && flags[i] !== "--ref") || flags[i + 1] === undefined) throw new Error("use june harness skill add NAME GIT [--path PATH] [--ref REF]");
			candidate[flags[i]!.slice(2)] = flags[i + 1]!;
		}
		const selected = parseDeclarations({ skills: [...manifest, candidate] }, "skills.json");
		entries = selected.map((item) => entries.find((e) => e.name === item.name) ?? item);
	} else if (command === "remove") {
		if (rest.length !== 1) throw new Error("use june harness skill remove NAME");
		if (!entries.some((e) => e.name === rest[0])) throw new Error(`skill not selected: ${rest[0]}`);
		entries = entries.filter((e) => e.name !== rest[0]);
	} else if (command !== "update" || rest.length) throw new Error("use june harness skill list|add|remove|update");
	collisions(entries, home, warn);
	const select = command === "add" || command === "remove";
	realize(entries, data, home, { update: true, select, warn });
	return [`Materialized ${entries.length} community skill(s); updated skills.lock${select ? " and skills.json" : ""}`];
}
