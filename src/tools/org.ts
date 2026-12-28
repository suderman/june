// Read-only Org tools. Search runs ripgrep; context comes from heading lines alone. These tools never parse or write
// Org structure themselves: changes go through org-edit and org-dispatch, which run Org in Emacs.
import { STATE_PATTERN, STATES } from "../task-states.ts";
import { createHash } from "node:crypto";
import { readdir, readFile, realpath } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { arr, int, lit, obj, opt, str, union } from "@earendil-works/pi-schema";
import { defineExtension, defineTool, type Extension } from "@earendil-works/pi-durable";
import { harnessName } from "../../desktop/clankers.mjs";
import type { Config } from "../config.ts";
import { type Run, runProcess } from "./herdr.ts";

const HEADING = new RegExp(String.raw`^(\*+)\s+(?:(${STATE_PATTERN})\s+)?(?:\[#[A-Z]\]\s+)?(.*?)(?:\s+(:[\w@#%:]+:))?\s*$`);
const HERDR_LINK = /herdr:([a-z0-9-]+)\/([a-z]+):((?:[0-9a-f-]{36}|ses_[0-9A-Za-z]{20,40}))(?:@([A-Za-z0-9:]+))?/g;

export type Heading = { line: number; level: number; state?: string; title: string; tags: string[] };

/** How far `zone`'s wall clock is ahead of UTC at `ms`. */
function zoneOffset(ms: number, format: Intl.DateTimeFormat): number {
	const parts = Object.fromEntries(format.formatToParts(ms).map((part) => [part.type, part.value]));
	return Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!) - ms;
}

/** The start of the minute holding epoch SECONDS, as an Org stamp would log it. */
export const minute = (seconds: number): number => Math.floor(seconds / 60) * 60;

/**
 * Resolve an Org stamp's start in the configured or host zone, using midnight for date-only stamps.
 * Choose the later instant at an overlap and roll forward by the size of a gap.
 * Match org-dispatch--wall-time in org/dispatch/org-dispatch.el.
 */
export function orgTime(stamp: string, zone?: string): number | undefined {
	const match = /^[<[](\d{4})-(\d{2})-(\d{2})(?: [^\s\d>\]]+)?(?: (\d{1,2}):(\d{2}))?[\s>\]-]/.exec(stamp);
	if (match === null) return undefined;
	const [year, month, day, hour, minute] = match.slice(1).map((n) => Number(n ?? 0)) as [number, number, number, number, number];
	const wall = Date.UTC(year, month - 1, day, hour, minute);
	const format = new Intl.DateTimeFormat("en-US", {
		timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
	});
	const before = zoneOffset(wall - 86_400_000, format);
	const after = zoneOffset(wall + 86_400_000, format);
	const low = Math.min(before, after);
	const high = Math.max(before, after);
	const later = wall - low;
	const earlier = wall - high;
	// Take the earlier candidate only when it is the sole exact match.
	return low !== high && zoneOffset(later, format) !== low && zoneOffset(earlier, format) === high ? earlier : later;
}

/** A LOOK task whose standing agent review (REVIEW agent) is not finished: the dispatcher starts it, or it is running. */
export function underAgentReview(task: { review?: string; reviewParent?: string; reviewPhase?: string }): boolean {
	return task.review === "agent" && task.reviewParent === undefined && [undefined, "review", "fixes"].includes(task.reviewPhase);
}

export function parseHeading(text: string, line: number): Heading | undefined {
	const match = HEADING.exec(text);
	if (match === null) return undefined;
	return {
		line,
		level: match[1]!.length,
		...(match[2] ? { state: match[2] } : {}),
		title: match[3]!,
		tags: match[4] ? match[4].split(":").filter(Boolean) : [],
	};
}

export function headings(lines: readonly string[]): Heading[] {
	const result: Heading[] = [];
	for (const [i, text] of lines.entries()) {
		if (!text.startsWith("*")) continue;
		const heading = parseHeading(text, i + 1);
		if (heading) result.push(heading);
	}
	return result;
}

const headingTitles = (text: string) => headings(text.split("\n")).map((h) => h.title);

/** The headings enclosing `line` (1-based), outermost first. */
export function outline(lines: readonly string[], line: number): Heading[] {
	const path: Heading[] = [];
	let level = Number.POSITIVE_INFINITY;
	for (let i = line - 1; i >= 0 && level > 1; i--) {
		const heading = lines[i]!.startsWith("*") ? parseHeading(lines[i]!, i + 1) : undefined;
		if (heading !== undefined && heading.level < level) {
			path.unshift(heading);
			level = heading.level;
		}
	}
	return path;
}

/** Up to 200 characters of LINE with NEEDLE (lower case) in view: from its start when the match is early, else from a
 * little before the match, marked with an ellipsis. */
export function around(line: string, needle: string): string {
	const at = line.toLowerCase().indexOf(needle);
	if (line.length <= 200 || at < 120) return line.slice(0, 200);
	const start = line.lastIndexOf(" ", at - 40) + 1 || at - 40;
	return `…${line.slice(start, start + 199)}`;
}

/** Heading at `line` through the line before the next heading of the same or a higher level. */
export function subtree(lines: readonly string[], line: number): { start: number; end: number } {
	const heading = parseHeading(lines[line - 1] ?? "", line);
	if (heading === undefined) throw new Error(`Line ${line} is not a heading`);
	let end = line;
	while (end < lines.length) {
		const next = lines[end]!.startsWith("*") ? parseHeading(lines[end]!, end + 1) : undefined;
		if (next !== undefined && next.level <= heading.level) break;
		end++;
	}
	return { start: line, end };
}

/**
 * The line of the one heading `heading` names: a line number, id:UUID, an exact title (any case), or an outline path
 * such as "Trinity / Pickup" matched from its end, as org-edit accepts.
 */
export function locate(lines: readonly string[], heading: string | number, file: string): number {
	if (typeof heading === "number") return heading;
	let found: number[];
	if (heading.startsWith("id:")) {
		const id = heading.slice(3).trim().toLowerCase();
		const at = lines.findIndex((l) => /^\s*:ID:\s+(.+?)\s*$/i.exec(l)?.[1]?.toLowerCase() === id);
		const owner = at < 0 ? undefined : outline(lines, at + 1).at(-1)?.line;
		found = owner === undefined ? [] : [owner];
	} else {
		const all = headings(lines);
		const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
		found = all.filter((h) => same(h.title, heading)).map((h) => h.line);
		const parts = heading.split(" / ");
		if (found.length === 0 && parts.length > 1)
			found = all
				.filter((h) => {
					if (!same(h.title, parts.at(-1)!)) return false;
					const path = outline(lines, h.line).map((o) => o.title);
					return path.length >= parts.length && parts.every((part, i) => same(path[path.length - parts.length + i]!, part));
				})
				.map((h) => h.line);
	}
	if (found.length === 0) throw new Error(`No heading ${JSON.stringify(heading)} in ${file}`);
	if (found.length > 1) throw new Error(`"${heading}" matches ${found.length} headings in ${file}; name it by outline path, such as "Parent / ${heading}", or by line number`);
	return found[0]!;
}

export function herdrLinks(text: string) {
	return [...text.matchAll(HERDR_LINK)].map((m) => ({
		link: m[0],
		host: m[1]!,
		agent: m[2]!,
		session: m[3]!,
		...(m[4] ? { pane: m[4] } : {}),
	}));
}

// trash.org holds discarded tasks, which no search, archived or not, should find.
const EXCLUDE = ["!archive.org", "!**/archive/**", "!trash.org", "!*.sync-conflict-*", "!**/.stversions/**"];

/** The longest subtree a task page reads, in characters. */
export const PAGE_LIMIT = 400_000;

export class Org {
	readonly #root: string;
	readonly #run: Run;
	readonly #zone?: string;
	readonly #clankers: () => readonly { slug: string; host?: string; harness?: string }[];

	/** CLANKERS reads their cards, to name the one behind a session of a task given to it. */
	constructor(root: string, run: Run = runProcess, zone?: string, clankers: () => readonly { slug: string; host?: string; harness?: string }[] = () => []) {
		this.#clankers = clankers;
		this.#root = root;
		this.#run = run;
		this.#zone = zone;
	}

	/** An Org file inside the root, given relative to it or absolute. */
	async file(path: string): Promise<string> {
		const root = await realpath(this.#root);
		const full = await realpath(path.startsWith("/") ? path : join(root, path)).catch(() => undefined);
		if (full === undefined) throw new Error(`No such Org file: ${path}`);
		const inside = relative(root, full);
		if (inside.startsWith("..") || !full.endsWith(".org")) throw new Error(`${path} is not an Org file under ${this.#root}`);
		return full;
	}

	rel(path: string): string {
		return relative(this.#root, path);
	}

	/** ripgrep matches as { path, line, text }. Exit status 1 (no matches) is an empty result. */
	async grep(pattern: string, options: { fixed?: boolean; dir?: string; limit?: number; perFile?: number; archives?: boolean } = {}) {
		const argv = ["rg", "--json", "--ignore-case", "--max-count", String(options.perFile ?? 50), "--glob", "*.org"];
		for (const glob of options.archives ? EXCLUDE.filter((g) => !g.includes("archive")) : EXCLUDE) argv.push("--glob", glob);
		if (options.fixed !== false) argv.push("--fixed-strings");
		argv.push("--", pattern, options.dir ?? this.#root);
		// Exit 1 is no match; exit 2 with output means some files were unreadable but others matched.
		// A short word in every file can outrun the output buffer (a desk find of one letter): the matches read before the
		// cut are as good as any, and the last line, cut short, is skipped.
		const out = await this.#run(argv, 20_000).catch((error: Error & { exitCode?: number; stdout?: string; truncated?: boolean }) => {
			if (error.exitCode === 1) return "";
			if (error.exitCode === 2 && error.stdout) return error.stdout;
			if (error.truncated && typeof error.stdout === "string") return error.stdout;
			throw error;
		});
		const hits: { path: string; line: number; text: string }[] = [];
		for (const line of out.split("\n")) {
			if (!line.startsWith('{"type":"match"')) continue;
			let data;
			try {
				data = JSON.parse(line).data;
			} catch {
				continue;
			}
			hits.push({ path: data.path.text, line: data.line_number, text: data.lines.text.trimEnd() });
			if (hits.length >= (options.limit ?? 200)) break;
		}
		return hits;
	}

	async lines(path: string): Promise<string[]> {
		return (await readFile(path, "utf8")).split("\n");
	}

	/** Project records only, not owner files, task material, or archives. Preambles include repository mappings. */
	/**
	 * Projects whose name, preamble, or task headings (archived ones included) hold a word of `query`, best match first.
	 * A topic such as "Hyprland" finds the project that has worked on it before, even when its name says otherwise.
	 * A project is a directory directly under projects/ holding its same-named Org file.
	 */
	async projects(query = "", limit = 100) {
		const words = query.toLowerCase().split(/\s+/).filter(Boolean);
		const results: { file: string; preamble: string; headings?: string[]; named: number; hits: number[] }[] = [];
		const entries = await readdir(join(this.#root, "projects"), { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") return [];
			throw error;
		});
		for (const project of entries) {
			if (!project.isDirectory() || project.name.startsWith(".") || project.name === "archive" || project.name.includes(".sync-conflict-")) continue;
			const file = join("projects", project.name, `${project.name}.org`);
			const path = await this.file(file).catch(() => undefined);
			if (path === undefined) continue;
			const content = await readFile(path, "utf8");
			const preamble = content.split(/^\* /m, 1)[0]!.trim();
			if (words.length === 0) {
				results.push({ file, preamble, named: 0, hits: [] });
				continue;
			}
			const preambleText = preamble.toLowerCase();
			const archive = await readFile(join(dirname(path), "archive.org"), "utf8").catch(() => "");
			const all = [...new Set([...headingTitles(content), ...headingTitles(archive).map((title) => `${title} (archived)`)])];
			// The project's own name ranks first; a preamble match, such as a repository link, counts as ten headings.
			const named = words.filter((word) => project.name.toLowerCase().includes(word)).length;
			const hits = words.map((word) => (preambleText.includes(word) ? 10 : 0) + all.filter((title) => title.toLowerCase().includes(word)).length);
			if (named === 0 && hits.every((n) => n === 0)) continue;
			const titles = all.filter((title) => words.some((word) => title.toLowerCase().includes(word)));
			results.push({ file, preamble, ...(titles.length > 0 ? { headings: titles.slice(0, 3) } : {}), named, hits });
		}
		// A word few projects share says more than a common one, so each word's hits weigh by its rarity.
		const spread = words.map((_, i) => Math.max(1, results.filter((r) => r.hits[i]! > 0).length));
		const score = (r: (typeof results)[number]) => r.hits.reduce((sum, n, i) => sum + n / spread[i]!, 0);
		results.sort((a, b) => b.named - a.named || score(b) - score(a));
		return { projects: results.slice(0, limit).map(({ named: _, hits: __, ...project }) => project), total: results.length };
	}

	/** Matches grouped under their nearest enclosing heading. */
	async search(query: string, scope: string, limit: number) {
		const dir = scope === "all" ? this.#root : await this.file(scope).catch(() => join(this.#root, scope));
		const hits = await this.grep(query, { dir, limit: limit * 4 });
		const results = new Map<string, any>();
		const cache = new Map<string, string[]>();
		for (const hit of hits) {
			const lines = cache.get(hit.path) ?? (await this.lines(hit.path));
			cache.set(hit.path, lines);
			const path = outline(lines, hit.line);
			const heading = path.at(-1);
			const key = `${hit.path}:${heading?.line ?? 0}`;
			const result = results.get(key) ?? {
				file: this.rel(hit.path),
				...(heading ? { heading: heading.title, line: heading.line, state: heading.state, tags: heading.tags } : {}),
				outline: path.map((h) => h.title).join(" / "),
				matches: [],
			};
			if (result.matches.length < 3) result.matches.push(`${hit.line}: ${hit.text.slice(0, 200)}`);
			results.set(key, result);
			if (results.size >= limit) break;
		}
		return [...results.values()];
	}

	/**
	 * Tasks whose heading or text holds QUERY (case ignored), for the desk's search: each hit lifted to the nearest
	 * heading above it with a state, else its own heading, and each task once. Tasks in OPEN states come first, then
	 * other states, then headings without one; in each, those whose title holds QUERY lead, then by file and line.
	 * Archives are left out. `more` says LIMIT left some out. Read with ripgrep, so it never waits on Org's Emacs. Each
	 * carries its file's #+TITLE, which the boards name its project by.
	 */
	async findTasks(query: string, open: readonly string[], limit: number) {
		const needle = query.trim();
		if (needle === "") return { results: [], more: false };
		const hits = await this.grep(needle, { limit: 4000, perFile: 1000 });
		const cache = new Map<string, string[]>();
		const found = new Map<string, { file: string; line: number; state?: string; title: string; tags: string[]; outline: string; match: string; fileTitle?: string; inTitle: boolean }>();
		const lower = needle.toLowerCase();
		for (const hit of hits) {
			const lines = cache.get(hit.path) ?? (await this.lines(hit.path));
			cache.set(hit.path, lines);
			const path = outline(lines, hit.line);
			const at = path.findLastIndex((h) => h.state !== undefined);
			const index = at >= 0 ? at : path.length - 1;
			const task = path[index];
			if (task === undefined) continue;
			const key = `${hit.path}:${task.line}`;
			const inTitle = task.title.toLowerCase().includes(lower);
			const prior = found.get(key);
			// The first line under the task that holds it, unless its title does; never a planning line or a drawer.
			const said = hit.line === task.line ? "" : around(hit.text.trim(), lower);
			if (prior !== undefined) {
				if (prior.match === "" && !inTitle && said !== "" && !/^:|^(SCHEDULED|DEADLINE|CLOSED):/.test(said)) prior.match = said;
				continue;
			}
			const named = lines.find((l) => /^#\+TITLE:/i.test(l))?.replace(/^#\+TITLE:\s*/i, "").trim();
			found.set(key, {
				file: this.rel(hit.path), line: task.line, ...(named ? { fileTitle: named } : {}), ...(task.state !== undefined ? { state: task.state } : {}), title: task.title, tags: task.tags,
				outline: path.slice(0, index).map((h) => h.title).join(" / "),
				match: inTitle || /^:|^(SCHEDULED|DEADLINE|CLOSED):/.test(said) ? "" : said, inTitle,
			});
		}
		const rank = (r: { state?: string; inTitle: boolean }) => (r.state === undefined ? 4 : open.includes(r.state) ? 0 : 2) + (r.inTitle ? 0 : 1);
		const all = [...found.values()].sort((a, b) => rank(a) - rank(b) || a.file.localeCompare(b.file) || a.line - b.line);
		return { results: all.slice(0, limit).map(({ inTitle: _, ...r }) => r), more: all.length > limit };
	}

	async tasks(states: readonly string[], scope: string, limit: number) {
		const dir = scope === "all" ? this.#root : join(this.#root, scope);
		const pattern = `^\\*+ (${states.join("|")}) `;
		const hits = await this.grep(pattern, { fixed: false, dir, limit: 2000 });
		return hits.slice(0, limit).map((hit) => {
			const heading = parseHeading(hit.text, hit.line)!;
			return { file: this.rel(hit.path), line: hit.line, state: heading.state, title: heading.title, tags: heading.tags };
		});
	}

	async read(file: string, heading: string | number) {
		const path = await this.file(file);
		const lines = await this.lines(path);
		const line = locate(lines, heading, file);
		const { start, end } = subtree(lines, line);
		const text = lines.slice(start - 1, end).join("\n");
		return {
			file: this.rel(path),
			line: start,
			outline: outline(lines, start).map((h) => h.title).join(" / "),
			herdrSessions: herdrLinks(text),
			revision: createHash("sha256").update(text.replace(/\n+$/, "")).digest("hex"),
			text: text.length > 30_000 ? `${text.slice(0, 30_000)}\n[truncated; ${end - start + 1} lines]` : text,
		};
	}

	/**
	 * One heading's whole subtree, for its page in the clients (desktop/heading.mjs reads it), with the same revision
	 * org_read_task and the boards give. Not truncated, since a page parses it; a subtree past PAGE_LIMIT is refused.
	 */
	async page(file: string, heading: string | number) {
		const path = await this.file(file);
		const lines = await this.lines(path);
		const { start, end } = subtree(lines, locate(lines, heading, file));
		const text = lines.slice(start - 1, end).join("\n").replace(/\n+$/, "");
		if (text.length > PAGE_LIMIT) throw new Error(`That heading is too long to show here (${end - start + 1} lines); open it in Emacs`);
		return { line: start, revision: createHash("sha256").update(text).digest("hex"), text };
	}

	/** The heading that owns `:ID: id`, with its state and subtree; undefined when no live Org file has it. */
	async byId(id: string) {
		if (!/^[0-9A-Za-z-]{8,64}$/.test(id)) throw new Error("Invalid Org ID");
		const [hit] = await this.grep(`^\\s*:ID:\\s+${id}\\s*$`, { fixed: false, limit: 1 });
		if (hit === undefined) return undefined;
		return this.#task(hit.path, await this.lines(hit.path), hit.line);
	}

	/** The same for a heading named as org_read_task names it; undefined when `file` no longer has it. */
	async byHeading(file: string, heading: string) {
		const path = await this.file(file).catch(() => undefined);
		if (path === undefined) return undefined;
		const lines = await this.lines(path);
		let line: number;
		try {
			line = locate(lines, heading, file);
		} catch (error) {
			if ((error as Error).message.startsWith("No heading")) return undefined;
			throw error;
		}
		return this.#task(path, lines, line);
	}

	#task(path: string, lines: readonly string[], line: number) {
		const heading = outline(lines, line).at(-1);
		if (heading === undefined) return undefined;
		const { start, end } = subtree(lines, heading.line);
		const text = lines.slice(start - 1, end).join("\n");
		// Only the task's own property drawer, never a child task or an old run in LOGBOOK.
		let at = start;
		const planning = /^[ \t]*(SCHEDULED|DEADLINE|CLOSED):/.test(lines[at] ?? "") ? lines[at++]! : "";
		const scheduled = /SCHEDULED:[ \t]*(<[^>\n]+>)/.exec(planning)?.[1];
		const scheduledAt = scheduled === undefined ? undefined : orgTime(scheduled, this.#zone);
		const report: Record<string, string> = {};
		if (lines[at]?.trim() === ":PROPERTIES:") {
			for (at++; at < end && lines[at]?.trim() !== ":END:"; at++) {
				const value = /^[ \t]*:(AGENTS?|ASKED|REVIEW|REVIEW_PARENT|REVIEW_PHASE|REVIEW_TASK|DEV_REVIEW):[ \t]+(\S(?:[^\r\n]*\S)?)[ \t]*$/i.exec(lines[at]!);
				if (value) report[value[1]!.toUpperCase()] = value[2]!;
			}
		}
		// The report is the newest state change logged in LOGBOOK, its note the worker's headline (org-dispatch--report).
		let log = lines[at]?.trim() === ":END:" ? at + 1 : at;
		let logged: { state: string; at?: number; text?: string } | undefined;
		if (/^[ \t]*:LOGBOOK:[ \t]*$/i.test(lines[log] ?? "")) {
			for (log++; log < end && logged === undefined && !/^[ \t]*:END:[ \t]*$/i.test(lines[log]!); log++) {
				const entry = /^[ \t]*- State "([^"\n]+)"[ \t]+from.*?(\[[^\]\n]+\])[ \t]*(\\\\)?[ \t]*$/.exec(lines[log]!);
				if (!entry) continue;
				const next = lines[log + 1] ?? "";
				const note = entry[3] && !/^[ \t]*(?:- |:END:)/i.test(next) ? /^[ \t]+(\S.*?)[ \t]*$/.exec(next)?.[1] : undefined;
				// A repeat's run starts with its session links.
				const text = note?.replace(/^(?:[ \t]*\[\[[^\]]+\]\[[^\]]+\]\])+/, "").trim() || undefined;
				const time = orgTime(entry[2]!, this.#zone);
				logged = { state: entry[1]!, ...(time !== undefined ? { at: time / 1000 } : {}), ...(text !== undefined ? { text } : {}) };
			}
		}
		// REVIEW may also come from the file's #+PROPERTY, as the dispatcher reads it.
		const review = (report.REVIEW ?? lines.map((l) => /^#\+PROPERTY:[ \t]+REVIEW[ \t]+(\S+)/i.exec(l)?.[1]).find(Boolean) ?? "yes").toLowerCase();
		// The loop's live state is in plain properties; older loops kept it as JSON in DEV_REVIEW.
		const legacy = (() => { try { return report.DEV_REVIEW ? JSON.parse(report.DEV_REVIEW) : undefined; } catch { return undefined; } })();
		const phase = report.REVIEW_PHASE ?? (typeof legacy?.phase === "string" && legacy.phase ? legacy.phase : undefined);
		const reviewId = report.REVIEW_TASK ?? (typeof legacy?.review === "string" && legacy.review ? legacy.review : undefined);
		// Org stamps have minutes, so headlineAt is the start of the minute it was logged.
		const headlineAt = logged?.text !== undefined ? logged.at : undefined;
		const headline = headlineAt !== undefined && logged!.state === heading.state ? logged!.text : undefined;
		// The clanker given the task (AGENT), or one of those it may go to (AGENTS). A session is the clanker's whose host
		// and harness it has; where two fit, neither is named.
		const cards = report.AGENT ?? report.AGENTS ? this.#clankers() : [];
		const named = [report.AGENT, report.AGENTS].map((list) => (list ?? "").toLowerCase().split(/\s+/)).map((names) => cards.filter((c) => names.includes(c.slug)));
		const herdrSessions = herdrLinks(text).map((s): typeof s & { clanker?: string } => {
			const mine = named.map((list) => list.filter((c) => c.host === s.host && c.harness === harnessName(s.agent))).find((list) => list.length > 0);
			return mine?.length === 1 ? { ...s, clanker: mine[0]!.slug } : s;
		});
		return {
			file: this.rel(path), line: start, state: heading.state, title: heading.title, herdrSessions,
			...(headline !== undefined ? { headline } : {}),
			// A question or a problem for the user at LOOK (see org-dispatch.el).
			...(report.ASKED ? { asked: true } : {}),
			// Who reviews: yes (the user), no, or agent (the dispatcher runs an independent review).
			review,
			...(report.REVIEW_PARENT ? { reviewParent: report.REVIEW_PARENT } : {}),
			...(phase ? { reviewPhase: phase } : {}),
			// The current round's review task, by ID.
			...(reviewId ? { reviewId } : {}),
			// Keep the stamp even in WORK/AUTO so a later transition cannot reuse it.
			...(headlineAt !== undefined ? { headlineAt } : {}),
			// The dispatcher holds an AUTO task until then.
			...(scheduledAt !== undefined ? { scheduledAt } : {}),
		};
	}

	/** Org headings that link a Herdr session id. */
	async sessionTasks(session: string) {
		if (!/^[0-9a-f-]{8,36}$/.test(session)) throw new Error("Session id must be hex");
		const hits = await this.grep(`herdr:[a-z0-9-]+/[a-z]+:${session}`, { fixed: false, limit: 20 });
		const out = [];
		for (const hit of hits) {
			const heading = outline(await this.lines(hit.path), hit.line).find((h) => h.level === 1) ?? undefined;
			out.push({ file: this.rel(hit.path), line: hit.line, task: heading?.title, state: heading?.state });
		}
		return out;
	}
}

function json(value: unknown) {
	return { output: [{ type: "text" as const, text: JSON.stringify(value, null, 1) }] };
}

export function createOrgExtension(config: Config, org = new Org(config.org.root, undefined, config.topology?.zone), run: Run = runProcess): Extension {
	const scope = opt(
		str({ description: 'Directory or file under ~/org, such as "projects", "areas", or "projects/site"; default "all"' }),
	);
	return defineExtension({
		name: "org",
		tools: [
			defineTool({
				name: "org_projects",
				description: "Find existing projects under ~/org/projects before choosing where to file a task. Returns project paths and preambles, including local and GitHub repository links, best match first. Each word of query is matched against project names, repository links, and task headings, archived ones included, so a topic finds the project that worked on it before; matching headings are listed. Omit query to list projects. Does not scan task bodies or material.",
				parameters: obj({
					query: opt(str()),
					limit: opt(int({ minimum: 1, maximum: 300, description: "Default 100; total reports whether more match" })),
				}),
				replay: "safe",
				execute: async (args) => json(await org.projects(args.query, args.limit)),
			}),
			defineTool({
				name: "org_search",
				description:
					"Search the user's Org files (not archives) for text. Returns each matching heading with its outline path, TODO state, tags, and matching lines.",
				parameters: obj({
					query: str({ minLength: 2 }),
					scope,
					limit: opt(int({ minimum: 1, maximum: 50, description: "Default 15" })),
				}),
				replay: "safe",
				execute: async (args) => json(await org.search(args.query, args.scope ?? "all", args.limit ?? 15)),
			}),
			defineTool({
				name: "org_tasks",
				description: "List Org headings in the given TODO states, such as active work (WORK, LOOK, HOLD) or queued AUTO tasks.",
				parameters: obj({
					states: arr(union(STATES.map((s) => lit(s))), { minItems: 1 }),
					scope,
					limit: opt(int({ minimum: 1, maximum: 300, description: "Default 100" })),
				}),
				replay: "safe",
				execute: async (args) => json(await org.tasks(args.states, args.scope ?? "all", args.limit ?? 100)),
			}),
			defineTool({
				name: "org_read_task",
				description:
					"Read one Org heading with scope, checklist, what its LOGBOOK says was said, linked Herdr sessions and a revision for guarded dependency removal. Text is capped at 30000 characters; revision covers the full subtree. Read any truncated scope or Dialog before editing. Name it by line number, exact title, or id:UUID.",
				parameters: obj({
					file: str({ description: "Path under ~/org, as org_search returns it" }),
					heading: union([int({ minimum: 1 }), str()]),
				}),
				replay: "safe",
				execute: async (args) => json(await org.read(args.file, args.heading)),
			}),
			defineTool({
				name: "org_session_task",
				description: "Find the Org task that links a Herdr agent session, by its session id.",
				parameters: obj({ session: str() }),
				replay: "safe",
				execute: async (args) => json(await org.sessionTasks(args.session)),
			}),
			defineTool({
				name: "org_dispatch_scan",
				description: "Show which AUTO tasks the dispatcher on this machine would launch now (new, resume, or settling). Read-only.",
				parameters: obj({}),
				replay: "safe",
				execute: async () => {
					const out = await run(["org-dispatch", "scan"], 60_000);
					return { output: [{ type: "text", text: out.trim() || "Nothing to launch." }] };
				},
			}),
		],
	});
}
