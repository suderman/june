// The desk's archived tasks: each task the user's Emacs or June's desk moved to an archive.org beside its file (Org's
// archive with "archive.org::"), newest first. Read from the files when asked; the boards never read archives.
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative } from "node:path";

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

const HEADING = /^(\*+)\s+(?:(TODO|AUTO|PROG|EVAL|HOLD|DONE)\s+)?(?:\[#.\]\s+)?(.*?)(?:\s+(:[\w@#%:]+:))?\s*$/;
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
		if (!time) continue;
		const archivedAt = new Date(+time[1]!, +time[2]! - 1, +time[3]!, +(time[4] ?? 0), +(time[5] ?? 0)).getTime();
		const fromPath = (props.ARCHIVE_FILE ?? "").replace(/^~(?=\/)/, homedir());
		const from = fromPath && isAbsolute(fromPath) ? relative(root, fromPath) : "";
		const title = m[3]!.trim();
		out.push({
			file,
			line: i + 1,
			heading: props.ID ? `id:${props.ID}` : title,
			...(m[2] ? { state: m[2] } : {}),
			title,
			from,
			category: props.ARCHIVE_CATEGORY ?? (from ? basename(from, ".org") : ""),
			archivedAt,
		});
	}
	return out;
}

/** Every archive.org under ROOT, from it; not inside hidden folders, archive/ folders, or deeper than DEPTH. */
async function archives(root: string, dir = "", depth = 5): Promise<string[]> {
	const found: string[] = [];
	const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => []);
	for (const e of entries) {
		if (e.name.startsWith(".")) continue;
		const path = dir ? `${dir}/${e.name}` : e.name;
		if (e.isFile() && e.name === "archive.org") found.push(path);
		else if (e.isDirectory() && e.name !== "archive" && depth > 0) found.push(...(await archives(root, path, depth - 1)));
	}
	return found;
}

/** The LIMIT most recently archived tasks under the Org ROOT, newest first. */
export async function archivedTasks(root: string, limit = 50): Promise<ArchivedTask[]> {
	const all: ArchivedTask[] = [];
	for (const file of await archives(root)) {
		const text = await readFile(join(root, file), "utf8").catch(() => "");
		all.push(...parseArchive(text, file, root));
	}
	return all.sort((a, b) => b.archivedAt - a.archivedAt || a.file.localeCompare(b.file) || a.line - b.line).slice(0, limit);
}
