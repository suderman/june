import assert from "node:assert/strict";
import { test } from "node:test";
import * as Evidence from "../desktop/evidence.mjs";

test("the preview's rows: days, runs of one sender, the user as You, and each source's look (evidence.mjs)", () => {
	assert.deepEqual(Evidence.evidenceOf("file:~/.local/share/recall/replays/telegram/data/normalized/2026/2026-12-18.jsonl::33"), {
		path: "~/.local/share/recall/replays/telegram/data/normalized/2026/2026-12-18.jsonl",
		line: 33,
	});
	assert.equal(Evidence.evidenceOf("file:~/org/projects/x.org::33"), null);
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
		rows.map((r) => (r.kind === "day" ? "day" : [r.who, r.first, r.last, r.cited])),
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
