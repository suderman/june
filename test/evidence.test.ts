import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { displayName, evidenceFile, readEvidence } from "../src/evidence.ts";
import * as Evidence from "../desktop/evidence.mjs";

function home() {
	const dir = mkdtempSync(join(tmpdir(), "june-evidence-"));
	const root = join(dir, ".local/share/recall/replays/telegram");
	mkdirSync(join(root, "data/normalized/2026"), { recursive: true });
	mkdirSync(join(root, "data/state/rebuild"), { recursive: true });
	const message = (conversation: string, sender: string, at: string, text: string, tags: string[] = []) =>
		JSON.stringify({ kind: "message", source: "telegram", conversation_id: conversation, conversation_label: "Janessa Suderman", sender_identity_id: sender, timestamp: at, text, tags: ["message", ...tags], artifact_ids: [] });
	writeFileSync(
		join(root, "data/normalized/2026/2026-12-17.jsonl"),
		[message("1", "ident_telegram_user_2", "2026-12-17T23:50:00Z", "Hockey tomorrow?")].join("\n") + "\n",
	);
	writeFileSync(
		join(root, "data/normalized/2026/2026-12-18.jsonl"),
		[
			message("1", "ident_telegram_user_1", "2026-12-18T18:07:10Z", "i don't own a hockey stick", ["from_me"]),
			message("9", "ident_telegram_user_3", "2026-12-18T18:08:00Z", "another chat"),
			message("1", "ident_telegram_user_2", "2026-12-18T18:10:27Z", "And a helmet"),
			message("1", "ident_telegram_user_1", "2026-12-18T18:20:00Z", "1:30 shawnessy ymca?", ["from_me"]),
			message("1", "ident_telegram_user_2", "2026-12-18T18:22:06Z", "1:15"),
			message("1", "ident_telegram_user_1", "2026-12-18T18:25:28Z", "", ["photo", "from_me"]),
		].join("\n") + "\n",
	);
	writeFileSync(
		join(root, "data/state/rebuild/identity-labels.jsonl"),
		JSON.stringify({ identity_id: "ident_telegram_user_2", labels: ["132869235", "15878916434", "@dawniness", "Janessa Suderman", "Telegram user ID"] }) + "\n",
	);
	return dir;
}

test("a Recall export's line reads as the cited message among its conversation's, with names (src/evidence.ts)", () => {
	const dir = home();
	const file = evidenceFile("file:~/.local/share/recall/replays/telegram/data/normalized/2026/2026-12-18.jsonl::5", dir);
	assert.ok(file);
	const e = readEvidence(file!, 5)!;
	assert.equal(e.source, "telegram");
	assert.equal(e.conversation, "Janessa Suderman");
	assert.deepEqual(
		e.messages.map((m) => [m.who, m.me, m.text, m.cited, m.photo]),
		[
			// The day before too, when the day itself has too few.
			["Janessa Suderman", false, "Hockey tomorrow?", false, false],
			["1", true, "i don't own a hockey stick", false, false],
			["Janessa Suderman", false, "And a helmet", false, false],
			["1", true, "1:30 shawnessy ymca?", false, false],
			["Janessa Suderman", false, "1:15", true, false],
			["1", true, "", false, true],
		],
		"only its own conversation, oldest first",
	);
	assert.equal(readEvidence(file!, 99), undefined, "a line past the end");
});

test("only a file in a Recall export under home is read", () => {
	const dir = home();
	assert.equal(evidenceFile("file:~/.local/share/recall/../../../etc/passwd", dir), undefined);
	assert.equal(evidenceFile("file:~/org/notes.jsonl::3", dir), undefined);
	const outside = mkdtempSync(join(tmpdir(), "june-outside-"));
	mkdirSync(join(outside, "data/normalized/2026"), { recursive: true });
	writeFileSync(join(outside, "data/normalized/2026/2026-12-18.jsonl"), "{}\n");
	symlinkSync(outside, join(dir, ".local/share/recall/escape"));
	assert.equal(evidenceFile("~/.local/share/recall/escape/data/normalized/2026/2026-12-18.jsonl", dir), undefined, "not through a link out");
});

test("a sender's name is a name before a handle, an address or a number", () => {
	assert.equal(displayName(["132869235", "15878916434", "@dawniness", "Janessa Suderman", "Telegram user ID"], "x"), "Janessa Suderman");
	assert.equal(displayName(["118682632", "@suderman", "Telegram user ID", "suderman"], "x"), "suderman");
	assert.equal(displayName(["U08LWQMG6S3", "Slack user ID"], "U08LWQMG6S3"), "U08LWQMG6S3");
	assert.equal(displayName(["+14034701512", "BlueBubbles phone"], "x"), "+14034701512");
});

test("the preview's rows: days, runs of one sender, the user as You, and each source's look (evidence.mjs)", () => {
	assert.deepEqual(Evidence.evidenceOf("file:~/.local/share/recall/replays/telegram/data/normalized/2026/2026-12-18.jsonl::33"), {
		path: "~/.local/share/recall/replays/telegram/data/normalized/2026/2026-12-18.jsonl",
		line: 33,
	});
	assert.equal(Evidence.evidenceOf("file:~/org/work/x.org::33"), null);
	assert.equal(Evidence.evidenceOf("file:~/.local/share/recall/replays/telegram/data/normalized/2026/2026-12-18.jsonl"), null, "a line is needed");
	assert.equal(Evidence.evidenceUrl("https://june/evidence/k/", { path: "~/a b.jsonl", line: 3 }), "https://june/evidence/k/3/~%2Fa%20b.jsonl");
	const rows = Evidence.evidenceRows(
		{
			source: "telegram",
			group: false,
			messages: [
				{ at: "2026-12-17T12:00:00Z", who: "Ness", me: false, text: "Hockey?", cited: false, photo: false },
				{ at: "2026-12-18T18:10:00Z", who: "Ness", me: false, text: "And a helmet", cited: false, photo: false },
				{ at: "2026-12-18T18:11:00Z", who: "Ness", me: false, text: "1:15", cited: true, photo: false },
				{ at: "2026-12-18T18:20:00Z", who: "suderman", me: true, text: "ok", cited: false, photo: false },
			],
		},
		Date.parse("2026-12-18T20:00:00Z"),
	);
	assert.deepEqual(
		rows.map((r: { kind: string; who?: string; first?: boolean; last?: boolean; cited?: boolean }) => (r.kind === "day" ? "day" : [r.who, r.first, r.last, r.cited])),
		["day", ["Ness", true, true, false], "day", ["Ness", true, false, false], ["Ness", false, true, true], ["You", true, true, false]],
	);
	assert.equal(Evidence.evidenceLook("bluebubbles").app, "iMessage");
	assert.equal(Evidence.evidenceLook("slack").bubbles, false);
	assert.deepEqual(Evidence.evidenceHeader({ source: "slack", conversation: "webteam", messages: [] }, 0).title, "#webteam");
	assert.deepEqual(
		Evidence.evidenceFields({ source: "email", email: { from: "A <a@x>", to: "b@x", cc: "", subject: "Hi", date: "" } }),
		[["From", "A <a@x>"], ["To", "b@x"]],
	);
});
