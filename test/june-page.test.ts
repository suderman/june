import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { identityFiles, IDENTITY_CHARS, nextClock, promised, readIdentity, revisionOf, saveIdentity, schedule } from "../src/june-page.ts";
import { meant } from "../src/glossary.ts";
import { tempDir, testConfig } from "./helpers.ts";

test("identity files: the user edits SOUL, MEMORY, HEARTBEAT, the rolodex and the glossary; the rest are read-only", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const data = join(tmp.dir, "june");
	mkdirSync(data);
	for (const name of ["SOUL", "MEMORY", "JOURNAL", "MOOD"]) writeFileSync(join(data, `${name}.org`), `* ${name}\n`);
	const files = identityFiles({ soulFile: join(data, "SOUL.org"), memoryFile: join(data, "MEMORY.org"), journalFile: join(data, "JOURNAL.org"), heartbeatFile: join(data, "HEARTBEAT.org"), radioFile: undefined, moodFile: join(data, "MOOD.org"), selfFile: join(data, "SELF.org"), openFile: undefined, instructionsFile: undefined }, join(tmp.dir, "people.org"), join(data, "GLOSSARY.org"));
	assert.deepEqual(files.map((f) => [f.name, f.editable, f.size !== undefined]), [
		["soul", true, true],
		["memory", true, true],
		["heartbeat", true, false],
		["people", true, false],
		["glossary", true, false],
		["mood", false, true],
		["journal", false, true],
	], "a missing editable file is offered empty to start; a missing read-only one is left out");

	const soul = files[0]!;
	const read = readIdentity(soul);
	assert.equal(read.text, "* SOUL\n");
	assert.equal(saveIdentity(soul, "* SOUL\nKind.", read.revision).revision, revisionOf("* SOUL\nKind.\n"));
	assert.equal(readFileSync(soul.path, "utf8"), "* SOUL\nKind.\n", "a save ends the file with a newline");
	assert.throws(() => saveIdentity(soul, "stale", read.revision), /changed since you opened it/);
	assert.throws(() => saveIdentity(files[5]!, "x", readIdentity(files[5]!).revision), /read-only/);
	writeFileSync(join(data, "SOUL.sync-conflict-20261204-101010-ABC.org"), "other");
	assert.throws(() => saveIdentity(soul, "x", readIdentity(soul).revision), /conflict copy/);
	saveIdentity(files[3]!, "* People\n", revisionOf(""));
	assert.equal(readFileSync(join(tmp.dir, "people.org"), "utf8"), "* People\n", "a missing editable file is made on its first save");
	saveIdentity(files[4]!, "- Hyprland :: hyper land :: Hyper-land\n", revisionOf(""));
	assert.equal(meant("Restart hyper land.", data), "Restart Hyprland.", "the glossary saved here is the one speech reads");

	writeFileSync(join(data, "JOURNAL.org"), `${"old line\n".repeat(IDENTITY_CHARS / 4)}* Newest\n`);
	const journal = readIdentity(files[6]!);
	assert.equal(journal.truncated, true);
	assert.ok(journal.text.endsWith("* Newest\n") && journal.text.length <= IDENTITY_CHARS, "a long file is sent as its end");
});

test("her schedule comes from config and the receipts, soonest first", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const now = new Date(2026, 11, 4, 14, 0);
	const at = (h: number, m: number, day = 4) => new Date(2026, 11, day, h, m).getTime();
	writeFileSync(join(tmp.dir, "heartbeat.json"), JSON.stringify({ at: new Date(2026, 11, 4, 13, 30).getTime() }));
	writeFileSync(join(tmp.dir, "loose-ends.json"), JSON.stringify({ day: "2026-12-03" }));
	const base = testConfig(tmp.dir);
	const config = { ...base, rhythm: { wake: "05:00", quiet: "22:00", sleep: "01:00" }, heartbeat: { ...base.heartbeat, enabled: true, everyMinutes: 60 }, looseEnds: { enabled: true, at: "20:30" }, open: { ...base.open, enabled: true }, conflicts: { enabled: false, at: "00:30" }, reflection: { ...base.reflection, enabled: true } };
	const open = [{ id: "a", title: "Find the warranty", waiting: "june" as const, next: "n", opened: 0, updated: 0, tried: 0, lookAt: at(15, 0) }];
	const rows = schedule(config, tmp.dir, now, open);
	assert.deepEqual(rows.map((r) => [r.name, r.at]), [
		["heartbeat", at(14, 30)],
		["promises", at(15, 0)],
		["loose ends", at(20, 30)],
		["quiet hours", at(22, 0)],
		["reflection", at(1, 0, 5)],
	]);
	assert.equal(nextClock("05:00", new Date(2026, 11, 4, 23, 0)), at(5, 0, 5));
	writeFileSync(join(tmp.dir, "heartbeat.json"), JSON.stringify({ at: new Date(2026, 11, 4, 21, 30).getTime() }));
	const late = schedule(config, tmp.dir, new Date(2026, 11, 4, 21, 50));
	assert.equal(late.find((r) => r.name === "heartbeat")!.at, at(5, 0, 5), "a heartbeat that would fall after quiet waits for the morning");
	assert.match(rows.find((r) => r.name === "promises")!.note, /next «Find the warranty»$/);
	assert.equal(schedule(config, tmp.dir, now).find((r) => r.name === "promises")!.at, undefined, "with nothing due, no time");
});

test("promised lists her promises with when her pass looks next", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const file = join(tmp.dir, "OPEN.org");
	writeFileSync(file, `#+TITLE: Open items

* Find the warranty
:PROPERTIES:
:ID:       a1
:WAITING:  user
:OPENED:   [2026-12-04 Fri 08:00]
:UPDATED:  [2026-12-04 Fri 09:00]
:END:
Next: Look up the serial once Jon says which fridge.
Question: Which fridge, upstairs or garage?
`);
	const config = { ...testConfig(tmp.dir).open, enabled: true };
	const [item] = promised(file, config, true);
	assert.equal(item!.waiting, "user");
	assert.equal(item!.question, "Which fridge, upstairs or garage?");
	assert.equal(item!.lookAt, new Date(2026, 11, 4, 9, 0).getTime() + config.settleMinutes * 60_000, "an unasked question is due to be asked");
	assert.equal(promised(file, config, false)[0]!.lookAt, undefined, "but not while the user sleeps");
});
