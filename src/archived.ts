// The desk's archived and trashed tasks: each task the user's Emacs or June's desk moved to an archive.org beside its
// file (Org's archive with "archive.org::"), which `org-edit rotate` moves on to archive/YYYY-MM.org once its month
// ends, or to the trash.org beside it, newest first. Read from the files when asked; the boards never read them.
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative } from "node:path";
import { STATE_PATTERN, taskState } from "./task-states.ts";

export type ArchivedTask = {
	/** The archive.org, from the Org root, and the task's line in it. */
	file: string;
	line: number;
	/** How org-edit names it there: its ID, else its title. */
	heading: string;
	state?: string;
	title: string;
	/** The file it came from, from the Org root, and that file's category. */
	from: string;
	category: string;
	/** When it was archived (ARCHIVE_TIME, local time), in ms. */
	archivedAt: number;
};

const HEADING = new RegExp(String.raw`^(\*+)\s+(?:(${STATE_PATTERN})\s+)?(?:\[#.\]\s+)?(.*?)(?:\s+(:[\w@#%:]+:))?\s*$`);
const STAMP = /^(\d{4})-(\d{2})-(\d{2})\s+\S+(?:\s+(\d{1,2}):(\d{2}))?/;

/** The archived tasks in one archive.org's TEXT; FILE is its path from the Org root, ROOT the Org root. */
export function parseArchive(text: string, file: string, root: string): ArchivedTask[] {
	const lines = text.split("\n");
	const out: ArchivedTask[] = [];
	for (let i = 0; i < lines.length; i++) {
		const m = HEADING.exec(lines[i]!);
		if (!m) continue;
		// Its planning lines, then its property drawer.
		let j = i + 1;
		while (j < lines.length && /^\s*(CLOSED|SCHEDULED|DEADLINE):/.test(lines[j]!)) j++;
		if (!/^\s*:PROPERTIES:\s*$/.test(lines[j] ?? "")) continue;
		const props: Record<string, string> = {};
		for (j++; j < lines.length && !/^\s*:END:\s*$/.test(lines[j]!); j++) {
			const p = /^\s*:([\w-]+):\s*(.*?)\s*$/.exec(lines[j]!);
			if (p) props[p[1]!.toUpperCase()] = p[2]!;
		}
		const time = STAMP.exec(props.ARCHIVE_TIME ?? "");
		// A run log (org-dispatch's older LOGBOOK entries, keyed by ARCHIVE_ID) is not a task.
		if (!time || props.ARCHIVE_ID !== undefined) continue;
		const archivedAt = new Date(+time[1]!, +time[2]! - 1, +time[3]!, +(time[4] ?? 0), +(time[5] ?? 0)).getTime();
		const fromPath = (props.ARCHIVE_FILE ?? "").replace(/^~(?=\/)/, homedir());
		const from = fromPath && isAbsolute(fromPath) ? relative(root, fromPath) : "";
		const title = m[3]!.trim();
		out.push({
			file,
			line: i + 1,
			heading: props.ID ? `id:${props.ID}` : title,
			...(m[2] ? { state: taskState(m[2]) } : {}),
			title,
			from,
			category: props.ARCHIVE_CATEGORY ?? (from ? basename(from, ".org") : ""),
			archivedAt,
		});
	}
	return out;
}

/** The shelf files under ROOT, from it: every NAME (archive.org or trash.org), and for archive.org each month's
 * archive/YYYY-MM.org that `org-edit rotate` moved older entries into. Not inside hidden folders or deeper than DEPTH. */
async function shelves(root: string, name: Shelf, dir = "", depth = 5): Promise<{ files: string[]; months: string[] }> {
	const found = { files: [] as string[], months: [] as string[] };
	const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => []);
	for (const e of entries) {
		if (e.name.startsWith(".")) continue;
		const path = dir ? `${dir}/${e.name}` : e.name;
		if (e.isFile() && e.name === name) found.files.push(path);
		else if (e.isDirectory() && e.name === "archive") {
			if (name !== "archive.org") continue;
			for (const m of await readdir(join(root, path), { withFileTypes: true }).catch(() => []))
				if (m.isFile() && MONTH_FILE.test(m.name)) found.months.push(`${path}/${m.name}`);
		} else if (e.isDirectory() && depth > 0) {
			const below = await shelves(root, name, path, depth - 1);
			found.files.push(...below.files);
			found.months.push(...below.months);
		}
	}
	return found;
}

export type Shelf = "archive.org" | "trash.org";
const MONTH_FILE = /^(\d{4})-(\d{2})\.org$/;

const newest = (a: ArchivedTask, b: ArchivedTask) => b.archivedAt - a.archivedAt || a.file.localeCompare(b.file) || a.line - b.line;

/** The LIMIT tasks most recently put on SHELF under the Org ROOT, newest first. Month files are read newest first, and
 * only until no older month could hold one of the LIMIT. */
export async function shelvedTasks(root: string, shelf: Shelf, limit = 50): Promise<ArchivedTask[]> {
	const read = async (file: string) => parseArchive(await readFile(join(root, file), "utf8").catch(() => ""), file, root);
	const { files, months } = await shelves(root, shelf);
	const all = (await Promise.all(files.map(read))).flat().sort(newest);
	const byMonth = new Map<string, string[]>();
	for (const file of months) {
		const month = basename(file, ".org");
		byMonth.set(month, [...(byMonth.get(month) ?? []), file]);
	}
	for (const month of [...byMonth.keys()].sort().reverse()) {
		const [y, m] = month.split("-").map(Number) as [number, number];
		// Everything in this month's files was archived before the next month began.
		if (all.length >= limit && all[limit - 1]!.archivedAt >= new Date(y, m, 1).getTime()) break;
		all.push(...(await Promise.all(byMonth.get(month)!.map(read))).flat());
		all.sort(newest);
	}
	return all.slice(0, limit);
}

/** DIR's month archives (archive/YYYY-MM.org), newest first, as absolute paths. */
export async function monthArchives(dir: string): Promise<string[]> {
	const names = await readdir(join(dir, "archive")).catch(() => [] as string[]);
	return names.filter((n) => MONTH_FILE.test(n)).sort().reverse().map((n) => join(dir, "archive", n));
}

/** The LIMIT most recently archived tasks under the Org ROOT, newest first. */
export function archivedTasks(root: string, limit = 50): Promise<ArchivedTask[]> {
	return shelvedTasks(root, "archive.org", limit);
}
