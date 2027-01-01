import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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

test("files looked at on any device are kept newest first for a week, without those sent in a hidden entry", () => {
	const dir = mkdtempSync(join(tmpdir(), "june-taskbar-"));
	try {
		const file = join(dir, "taskbar.json");
		const day = 86_400_000;
		let now = 100 * day;
		const store = new TaskbarStore(file, () => now);
		const plan = { kind: "media", key: "media:kit:/tmp/plan.pdf", mediaKind: "pdf", host: "kit", path: "/tmp/plan.pdf", name: "plan.pdf" } as const;
		const photo = { kind: "media", key: "media:att:42/file/0", mediaKind: "picture", path: "42/file/0", name: "photo.jpg" } as const;
		const names = (of = store) => (of.state().files ?? []).map((x) => x.name);

		store.apply({ action: "look", item: plan, from: "Draw the seat plan" });
		now += day;
		store.apply({ action: "look", item: photo, from: "June" });
		assert.deepEqual(store.state(), {
			revision: 2,
			items: [],
			files: [
				{ key: photo.key, kind: "picture", path: "42/file/0", name: "photo.jpg", at: 101 * day, from: "June" },
				{ key: plan.key, kind: "pdf", host: "kit", path: "/tmp/plan.pdf", name: "plan.pdf", at: 100 * day, from: "Draw the seat plan" },
			],
		});
		assert.deepEqual(store.state((id) => id === 42).files?.map((x) => x.name), ["plan.pdf"], "a hidden entry's file is not named");
		assert.deepEqual(store.state((id) => id === 4).files?.length, 2);

		// Looked at again, it comes first, and keeps where it came from when that is not said.
		now += day;
		store.apply({ action: "look", item: plan });
		assert.deepEqual(names(), ["plan.pdf", "photo.jpg"]);
		assert.equal(store.state().files?.[0]?.from, "Draw the seat plan");
		assert.deepEqual(names(new TaskbarStore(file, () => now)), ["plan.pdf", "photo.jpg"], "kept over a restart");

		// One put on the phone's taskbar was looked at as well. Taking it off there leaves it here.
		store.apply({ action: "add", item: { kind: "media", key: "media:bot:/tmp/a.mp4", mediaKind: "video", host: "bot", path: "/tmp/a.mp4", name: "a.mp4" } });
		store.apply({ action: "dismiss", key: "media:bot:/tmp/a.mp4" });
		assert.deepEqual(names(), ["a.mp4", "plan.pdf", "photo.jpg"]);
		store.apply({ action: "forget", key: "media:bot:/tmp/a.mp4" });
		assert.deepEqual(names(), ["plan.pdf", "photo.jpg"]);

		now = 108 * day;
		assert.deepEqual(names(), ["plan.pdf"], "a week after the last look it goes");
		now = 110 * day;
		assert.equal(store.state().files, undefined);
		for (let i = 0; i < 70; i++) store.apply({ action: "look", item: { ...plan, key: `media:kit:/tmp/${i}`, path: `/tmp/${i}`, name: `${i}` } });
		assert.equal(names().length, 60);

		assert.throws(() => store.apply({ action: "look", item: { kind: "task", key: "t1", source: "desk" } }), /Invalid file/);
		assert.throws(() => store.apply({ action: "look", item: { kind: "media", key: "x", mediaKind: "nonsense", path: "/x", name: "x" } }), /Invalid file/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("the files open in a list from before recent files were kept become recent files", () => {
	const dir = mkdtempSync(join(tmpdir(), "june-taskbar-"));
	try {
		const file = join(dir, "taskbar.json");
		const media = (name: string) => ({ kind: "media", key: `media:kit:/tmp/${name}`, mediaKind: "picture", host: "kit", path: `/tmp/${name}`, name });
		writeFileSync(file, JSON.stringify({ revision: 5, items: [media("one.png"), { kind: "task", key: "t1", source: "desk" }, media("two.png")] }));
		const store = new TaskbarStore(file, () => 1000);
		assert.deepEqual(store.state().files?.map((x) => [x.name, x.kind, x.at]), [["two.png", "picture", 1000], ["one.png", "picture", 1000]]);
		assert.equal(store.state().items.length, 3);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
