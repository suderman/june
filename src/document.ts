// Org and Markdown files a task links, read on its sheet (Jon, 2026-12-14: reviewing, he wants to stay on the sheet's
// desk and read a linked document there, not in the Editor). The daemon reads one on its own host, or asks the runner
// that has it (read-document, src/runner-link.ts), which checks the path again. Read-only. A link that names a heading
// gets that heading alone, so a page never parses a whole project file for one task; a file or heading too long for a
// page comes back as its outline, each heading a link to read it by itself.
import { readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { MEDIA_ROOTS, servedFile } from "./media.ts";
import { type Heading, PAGE_LIMIT, headings, outline, parseHeading, subtree } from "./tools/org.ts";

const DOCUMENT_TYPES: Readonly<Record<string, string>> = { ".org": "org", ".md": "md", ".markdown": "md" };
/** The media folders, and the ones that hold instructions, skills and the dispatcher's briefs. */
const DOCUMENT_ROOTS: readonly string[] = [...MEDIA_ROOTS, ".agents", "profile", ".local/state/org-dispatch/briefs"];
const FILE_MAX = 16 * 1024 * 1024;

export type DocumentRead = {
	/** The file, from ~ where it can be, and its folder, where its relative links start. */
	path: string;
	dir: string;
	format: "org" | "md";
	text: string;
	/** The heading's line when only it was read. */
	line?: number;
	/** What the link named and the file does not have; the whole file is read instead. */
	missing?: string;
	/** The text is an outline of something too long for a page. */
	outlined?: true;
};

/** PATH from ~ when it is under HOME, as links in Org are written; else as it is. */
export function fromHome(path: string, home = homedir()): string {
	return path === home ? "~" : path.startsWith(home + "/") ? "~" + path.slice(home.length) : path;
}

const titleKey = (title: string) => title.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The line of the heading SEARCH names in an Org file, as Org's own file links do: *Title or *Path/Title, #custom-id, a
 * line number, id:UUID, or words (a <<target>>, a heading's title, else the first line with them). Undefined when none.
 */
export function orgTarget(lines: readonly string[], search: string): number | undefined {
	const owner = (at: number) => (at < 0 ? undefined : outline(lines, at + 1).at(-1)?.line);
	const property = (name: string, value: string) => owner(lines.findIndex((l) => {
		const m = /^\s*:([\w-]+):\s+(.*?)\s*$/.exec(l);
		return m !== null && m[1]!.toUpperCase() === name && titleKey(m[2]!) === titleKey(value);
	}));
	if (/^[1-9]\d*$/.test(search)) return owner(Math.min(Number(search), lines.length) - 1);
	if (search.startsWith("id:")) return property("ID", search.slice(3));
	if (search.startsWith("#")) return property("CUSTOM_ID", search.slice(1));
	const all = headings(lines);
	const title = (words: string) => {
		const key = titleKey(words);
		return all.find((h) => titleKey(h.title) === key)?.line;
	};
	if (search.startsWith("*")) {
		const words = search.slice(1).trim();
		// The search may carry the keyword, priority or tags the heading line has.
		const bare = parseHeading(`* ${words}`, 1)?.title ?? words;
		const direct = title(words) ?? (bare !== words ? title(bare) : undefined);
		if (direct !== undefined || !words.includes("/")) return direct;
		const wanted = titleKey(words.replace(/\s*\/\s*/g, "/"));
		const path: Heading[] = [];
		for (const h of all) {
			while (path.length && path.at(-1)!.level >= h.level) path.pop();
			path.push(h);
			if (titleKey(path.map((o) => o.title).join("/")) === wanted) return h.line;
		}
		return undefined;
	}
	const low = search.toLowerCase();
	const at = lines.findIndex((l) => l.toLowerCase().includes(`<<${low}>>`));
	return owner(at) ?? title(search) ?? owner(lines.findIndex((l) => l.toLowerCase().includes(low)));
}

/** The lines of the section a Markdown #ANCHOR names, as GitHub makes anchors: { start, end }, 1-based, or undefined. */
export function markdownSection(lines: readonly string[], anchor: string): { start: number; end: number } | undefined {
	const want = decodeAnchor(anchor).toLowerCase();
	const seen = new Map<string, number>();
	let section: { start: number; level: number } | undefined;
	let fence = "";
	for (const [i, line] of lines.entries()) {
		const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
		if (fence) {
			if (mark?.[1]?.startsWith(fence) && !mark[2]!.trim()) fence = "";
			continue;
		}
		if (mark) {
			fence = mark[1]!;
			continue;
		}
		const m = /^ {0,3}(#{1,6})\s+(.*?)(\s+#+)?\s*$/.exec(line);
		if (!m) continue;
		const level = m[1]!.length;
		if (section) {
			if (level <= section.level) return { start: section.start, end: i };
			continue;
		}
		const base = m[2]!.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
		let slug = base;
		let n = seen.get(base) ?? 0;
		while (seen.has(slug)) slug = `${base}-${++n}`;
		seen.set(base, n);
		seen.set(slug, 0);
		if (slug === want) section = { start: i + 1, level };
	}
	return section && { start: section.start, end: lines.length };
}

function decodeAnchor(anchor: string): string {
	try {
		return decodeURIComponent(anchor.replace(/^#/, ""));
	} catch {
		return anchor.replace(/^#/, "");
	}
}

/** Lines START to END (1-based) of the Org file at PATH as an outline: what comes before the first heading inside, then each heading one level in, as a link. */
function outlined(lines: readonly string[], start: number, end: number, path: string): string {
	const own = start > 0 ? parseHeading(lines[start - 1] ?? "", start) : undefined;
	// A title link searches the whole file, including headings outside this subtree.
	const all = headings(lines);
	const counts = new Map<string, number>();
	for (const h of all) {
		const key = titleKey(h.title);
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	const inside = all.filter((h) => h.line > start && h.line <= end);
	const level = inside.reduce((n, h) => Math.min(n, h.level), Number.POSITIVE_INFINITY);
	const first = inside[0]?.line ?? end + 1;
	const head = lines.slice(Math.max(0, start - 1), first - 1).join("\n").replace(/\n+$/, "").slice(0, PAGE_LIMIT / 4);
	const items = inside.filter((h) => h.level === level).map((h) => {
		const unique = counts.get(titleKey(h.title)) === 1 && !/[[\]]/.test(h.title);
		const label = h.title.replace(/\[\[[^\]]*\]\[([^\]]*)\]\]/g, "$1").replace(/[[\]]/g, "");
		return `- ${h.state ? `${h.state} ` : ""}[[file:${path}::${unique ? `*${h.title}` : h.line}][${label}]]`;
	});
	return [head || (own ? lines[start - 1]! : ""), "", ...items].join("\n").replace(/^\n+/, "");
}

/**
 * The document PATH names under HOME, narrowed to SEARCH (a link's part after ::) when that names a heading in it.
 * Undefined when there is no such document here that may be read.
 */
export function documentFile(path: string, search = "", home: string = homedir(), tmp: string = tmpdir()): DocumentRead | undefined {
	const found = servedFile(path, DOCUMENT_TYPES, DOCUMENT_ROOTS, home, tmp);
	if (found === undefined) return undefined;
	if (found.size > FILE_MAX) throw new Error("That file is too long to read here; open it in the Editor");
	// The path as the link has it, so relative links start where the author wrote them, not where a symlink points.
	const shown = fromHome(path.startsWith("~/") ? join(home, path.slice(2)) : path, home);
	const format = found.mimeType as "org" | "md";
	const base = { path: shown, dir: dirname(shown), format };
	const lines = readFileSync(found.file, "utf8").replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n");
	const want = search.trim();
	let start = 0;
	let end = lines.length;
	if (want !== "" && format === "org") {
		const line = orgTarget(lines, want);
		if (line !== undefined) ({ start, end } = subtree(lines, line));
	} else if (want !== "") ({ start, end } = markdownSection(lines, want) ?? { start: 0, end: lines.length });
	const at = { ...(start > 0 ? { line: start } : want !== "" ? { missing: want } : {}) };
	const text = lines.slice(Math.max(0, start - 1), end).join("\n").replace(/\n+$/, "");
	if (text.length <= PAGE_LIMIT) return { ...base, text, ...at };
	if (format === "md") throw new Error(`${basename(shown)} is too long to read here; open it in the Editor`);
	return { ...base, text: outlined(lines, start, end, shown), ...at, outlined: true };
}

/** The runner's side of read-document: REQUEST names a path and what to find in it. */
export function readDocument(request: Record<string, unknown>, home: string = homedir(), tmp: string = tmpdir()): DocumentRead {
	for (const key of Object.keys(request)) if (key !== "path" && key !== "search") throw new Error(`read-document takes no field ${key}`);
	const found = documentFile(String(request.path ?? ""), String(request.search ?? ""), home, tmp);
	if (found === undefined) throw new Error("no such document here");
	return found;
}
