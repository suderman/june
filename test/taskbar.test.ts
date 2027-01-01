import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { TaskbarStore } from "../src/taskbar.ts";

test("TaskbarStore persists ordered tasks, media, and Recall evidence with conflict-safe ops", () => {
	const dir = mkdtempSync(join(tmpdir(), "june-taskbar-"));
	try {
		const file = join(dir, "taskbar.json");
		const store = new TaskbarStore(file);
		let changes = 0;
		store.onChange(() => { changes += 1; });

		assert.deepEqual(store.state(), { revision: 0, items: [] });

		store.apply({ action: "add", item: { kind: "task", key: "t1", source: "desk" } });
		store.apply({ action: "add", item: { kind: "media", key: "media:kit:/tmp/a.mp4", mediaKind: "video", host: "kit", path: "/tmp/a.mp4", name: "a.mp4" } });
		store.apply({ action: "add", item: { kind: "evidence", key: "evidence:42:/tmp/tg.jsonl", line: 42, path: "/tmp/tg.jsonl", name: "Janessa" } });
		assert.equal(changes, 3);
		assert.equal(store.state().revision, 3);

		// An HTML file floated from a preview is kept, and reaches the other devices, as a page.
		store.apply({ action: "add", item: { kind: "media", key: "media:att:9/file/0", mediaKind: "html", path: "9/file/0", name: "a.html" } });
		assert.equal((store.state().items.at(-1) as { mediaKind?: string }).mediaKind, "html");
		store.apply({ action: "dismiss", key: "media:att:9/file/0" });

		// Reorder keeps concurrently added items that were not named in keys.
		store.apply({ action: "reorder", keys: ["media:kit:/tmp/a.mp4", "t1"] });
		assert.deepEqual(store.state().items.map((x) => x.key), ["media:kit:/tmp/a.mp4", "t1", "evidence:42:/tmp/tg.jsonl"]);

		// Move renames a task key in place.
		store.apply({ action: "move", oldKey: "t1", newKey: "id:t1" });
		assert.deepEqual(store.state().items.map((x) => x.key), ["media:kit:/tmp/a.mp4", "id:t1", "evidence:42:/tmp/tg.jsonl"]);

		// Dismiss removes only the target key.
		store.apply({ action: "dismiss", key: "media:kit:/tmp/a.mp4" });
		assert.deepEqual(store.state().items.map((x) => x.key), ["id:t1", "evidence:42:/tmp/tg.jsonl"]);

		// Reloading from disk restores revision and items.
		const reloaded = new TaskbarStore(file);
		assert.deepEqual(reloaded.state(), store.state());
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("a failed taskbar save leaves the old revision intact so the same edit can be retried", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "june-taskbar-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const file = join(dir, "taskbar.json");
	const store = new TaskbarStore(file);
	const edit = { action: "add", item: { kind: "task", key: "task", source: "desk" } } as const;
	let changes = 0;
	store.onChange(() => changes++);
	mkdirSync(file); // Make the rename fail after the temporary file was written.
	assert.throws(() => store.apply(edit), /EISDIR/);
	assert.deepEqual(store.state(), { revision: 0, items: [] });
	assert.deepEqual(readdirSync(dir), ["taskbar.json"]);
	assert.equal(changes, 0);
	rmSync(file, { recursive: true });
	store.apply(edit);
	store.apply(edit);
	assert.equal(changes, 1);
	assert.deepEqual(new TaskbarStore(file).state(), { revision: 1, items: [edit.item] });
});
