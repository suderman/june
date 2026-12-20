import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxProvider, type TranscriptContext } from "@earendil-works/pi-ai";
import { createSignIns } from "../src/sign-ins.ts";
import { openTestDaemon, tempDir, until } from "./helpers.ts";

const log = { debug() {}, info() {}, warn() {}, error() {} } as never;
const since = "2026-12-01T10:00:00.000Z";

test("each lost sign-in is told once, and again only as a new incident", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const file = join(tmp.dir, "lost.json");
	const write = (sites: object) => writeFile(file, JSON.stringify({ sites }));
	const signIns = () => createSignIns({ config: { file }, state: join(tmp.dir, "state"), log });
	assert.equal(signIns().pending(), undefined, "no file, no news");

	await write({
		"https://app.test": { warnings: 2, incident: { kind: "signed-out", since } },
		"https://odd.test": { warnings: 2, incident: { kind: "unverified", since } },
		"https://once.test": { warnings: 1 },
	});
	const first = signIns().pending()!;
	assert.match(first.text, /- app\.test, since \d{4}-\d\d-\d\d \d\d:\d\d: signed out/);
	assert.match(first.text, /- odd\.test, since .*: could not be checked; it may or may not be signed out/);
	assert.doesNotMatch(first.text, /once\.test/, "one warning is no incident");
	assert.ok(signIns().pending(), "not told until a check was answered");
	first.told();
	assert.equal(signIns().pending(), undefined, "told once, across restarts");

	await write({ "https://odd.test": { incident: { kind: "unverified", since } }, "https://new.test": { incident: { kind: "signed-out", since } } });
	const second = signIns().pending()!;
	assert.doesNotMatch(second.text, /odd\.test/);
	second.told();
	assert.equal(signIns().pending(), undefined);

	await write({ "https://app.test": { incident: { kind: "signed-out", since: "2026-12-03T10:00:00.000Z" } } });
	assert.match(signIns().pending()!.text, /- app\.test/, "after it recovered, the next incident is news");
});

test("only a plain origin, a known kind and a time reach June", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const file = join(tmp.dir, "lost.json");
	const signIns = createSignIns({ config: { file }, state: tmp.dir, log });
	const bad = { incident: { kind: "signed-out", since } };
	await writeFile(file, JSON.stringify({ sites: {
		"https://a.test/reset?token=s3cret": bad,
		"https://jo:s3cret@b.test": bad,
		"javascript:s3cret": bad,
		"s3cret text": bad,
		"https://c.test": { incident: { kind: "s3cret", since } },
		"https://d.test": { incident: { kind: "toString", since } },
		"https://e.test": { incident: { kind: "signed-out", since: "s3cret" } },
		"https://f.test": null,
	} }));
	assert.equal(signIns.pending(), undefined);
	await writeFile(file, JSON.stringify({ sites: { "https://g.test": { incident: { kind: "signed-out", since, url: "/s3cret", text: "s3cret" } } } }));
	assert.doesNotMatch(signIns.pending()!.text, /s3cret/);
	await writeFile(file, "{ torn");
	assert.equal(signIns.pending(), undefined);
});

test("a heartbeat carries lost sign-ins until one is answered", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const file = join(tmp.dir, "lost.json");
	await writeFile(file, JSON.stringify({ sites: { "https://app.test": { incident: { kind: "signed-out", since } } } }));
	let clock = new Date(2026, 11, 2, 10, 0);
	const asked: string[] = [];
	const answer = (message: ReturnType<typeof fauxAssistantMessage>) => (ctx: TranscriptContext) => {
		asked.push(JSON.stringify(ctx.messages.findLast((m) => m.role === "user")!.content));
		return message;
	};
	const faux = fauxProvider();
	faux.setResponses([
		answer(fauxAssistantMessage("", { stopReason: "error", errorMessage: "invalid request" })),
		answer(fauxAssistantMessage("app.test signed you out.")),
		answer(fauxAssistantMessage("QUIET")),
	]);
	const daemon = await openTestDaemon({
		...tmp,
		faux,
		config: { heartbeat: { enabled: true, everyMinutes: 60, chattingMinutes: 15 }, signIns: { file } },
		heartbeatClock: { now: () => clock, tickMs: 50 },
	});
	t.after(() => daemon.close());
	const receipt = join(tmp.paths.state, "sign-ins.json");
	await until(() => asked.length === 1, 10_000);
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(existsSync(receipt), false, "a check that failed told nothing");
	clock = new Date(clock.getTime() + 61 * 60_000);
	await until(() => existsSync(receipt), 10_000);
	assert.match(asked[1]!, /- app\.test, since/);
	clock = new Date(clock.getTime() + 61 * 60_000);
	await until(() => asked.length === 3, 10_000);
	assert.doesNotMatch(asked[2]!, /app\.test, since/, "told once");
});
