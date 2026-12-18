import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { archivedTasks, parseArchive, shelvedTasks } from "../src/archived.ts";
import { tempDir } from "./helpers.ts";

const archive = (from: string, entries: string[]) => entries.join("\n");
const entry = (title: string, time: string, from: string, extra = "") =>
	`* DONE ${title} :kit:\nCLOSED: [2026-12-01 Tue 10:00]\n:PROPERTIES:\n${extra}:ARCHIVE_TIME: ${time}\n:ARCHIVE_FILE: ${from}\n:ARCHIVE_CATEGORY: site\n:ARCHIVE_TODO: DONE\n:END:\nNotes.\n** DONE A step\n`;

test("an archive.org's archived tasks: each archived heading with when, where from, and how org-edit names it", () => {
	const root = join(homedir(), "org");
	const text = "\n" + archive("", [entry("Ship the page", "2026-12-02 Wed 09:30", "~/org/work/acme/site/site.org", ":ID:       a1\n"), entry("Old one", "2026-11-01 Sun", `${root}/work/acme/site/site.org`)]);
	const tasks = parseArchive(text, "work/acme/site/archive.org", root);
	assert.deepEqual(tasks.map((t) => [t.title, t.state, t.heading, t.from, t.category, t.line]), [
		["Ship the page", "DONE", "id:a1", "work/acme/site/site.org", "site", 2],
		["Old one", "DONE", "Old one", "work/acme/site/site.org", "site", 14],
	], "a child heading without its own ARCHIVE_TIME is part of its task, not another");
	assert.equal(tasks[0]!.archivedAt, new Date(2026, 11, 2, 9, 30).getTime());
	assert.equal(tasks[1]!.archivedAt, new Date(2026, 10, 1).getTime());
});

test("archived tasks come from every archive.org under the Org root, newest first, not from archive folders", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const root = tmp.dir;
	await mkdir(join(root, "work/acme/site"), { recursive: true });
	await mkdir(join(root, "life/archive"), { recursive: true });
	await mkdir(join(root, ".stversions"), { recursive: true });
	await writeFile(join(root, "work/acme/site/archive.org"), entry("Site task", "2026-12-02 Wed 09:30", join(root, "work/acme/site/site.org")));
	await writeFile(join(root, "archive.org"), entry("Root task", "2026-12-05 Sat 08:00", join(root, "todo.org")) + entry("Older", "2026-01-05 Mon 08:00", join(root, "todo.org")));
	await writeFile(join(root, "life/archive/archive.org"), entry("Filed away", "2026-12-09 Wed 08:00", join(root, "life/x.org")));
	await writeFile(join(root, ".stversions/archive.org"), entry("Versioned", "2026-12-10 Thu 08:00", join(root, "todo.org")));
	const tasks = await archivedTasks(root);
	assert.deepEqual(tasks.map((t) => [t.title, t.file, t.from]), [
		["Root task", "archive.org", "todo.org"],
		["Site task", "work/acme/site/archive.org", "work/acme/site/site.org"],
		["Older", "archive.org", "todo.org"],
	]);
	assert.deepEqual((await archivedTasks(root, 1)).map((t) => t.title), ["Root task"]);
});

test("archived tasks include the month archives rotate made, read newest month first only while one could still count", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const root = tmp.dir;
	const from = join(root, "work/acme/site/site.org");
	await mkdir(join(root, "work/acme/site/archive/2026-09-17-old-task"), { recursive: true });
	await writeFile(join(root, "work/acme/site/archive.org"), entry("This month", "2026-12-02 Wed 09:30", from) + "* Ship run log\n:PROPERTIES:\n:ARCHIVE_ID: a9\n:ARCHIVE_TIME: 2026-12-03 Thu 09:30\n:END:\n");
	await writeFile(join(root, "work/acme/site/archive/2026-11.org"), entry("November", "2026-11-20 Fri 09:30", from));
	await writeFile(join(root, "work/acme/site/archive/2026-10.org"), entry("October", "2026-10-20 Tue 09:30", from));
	await writeFile(join(root, "work/acme/site/archive/notes.org"), entry("Loose", "2026-12-09 Wed 09:30", from));
	await writeFile(join(root, "work/acme/site/archive/2026-09-17-old-task/2026-09.org"), entry("Task folder", "2026-09-20 Sun 09:30", from));
	assert.deepEqual((await archivedTasks(root)).map((t) => [t.title, t.file]), [
		["This month", "work/acme/site/archive.org"],
		["November", "work/acme/site/archive/2026-11.org"],
		["October", "work/acme/site/archive/2026-10.org"],
	], "a run log is no task; only YYYY-MM.org directly in archive/ is a month");
	// With two wanted, October could hold neither, so its file is not read: a newer task put in it stays unseen.
	await writeFile(join(root, "work/acme/site/archive/2026-10.org"), entry("October", "2026-12-30 Wed 09:30", from));
	assert.deepEqual((await archivedTasks(root, 2)).map((t) => t.title), ["This month", "November"]);
});

test("trashed tasks come from every trash.org, in any state, newest first", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const root = tmp.dir;
	await mkdir(join(root, "work/acme/site"), { recursive: true });
	await writeFile(join(root, "work/acme/site/trash.org"), entry("Duplicate", "2026-12-02 Wed 09:30", join(root, "work/acme/site/site.org")).replace("* DONE", "* TODO"));
	await writeFile(join(root, "work/acme/site/archive.org"), entry("Archived", "2026-12-05 Sat 09:30", join(root, "work/acme/site/site.org")));
	assert.deepEqual((await shelvedTasks(root, "trash.org")).map((t) => [t.title, t.state, t.file]), [["Duplicate", "TODO", "work/acme/site/trash.org"]]);
});
