// The daemon's side of offline clients (Offline Stage 2): stable request ids answered before any work, the device's
// written time beside June's receipt time, widget captures, hidden ranges that reach attached views and /attached/,
// and an explicit unauthorized frame only for a refused token or a revocation.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as BG } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxProvider, type TranscriptContext } from "@earendil-works/pi-ai";
import { WebSocket } from "ws";
import { renderHistory } from "../src/history.ts";
import { Client, FEATURES, type Reply } from "../src/protocol.ts";
import { UNAUTHORIZED } from "../src/remote.ts";
import { renderTimeline } from "../src/timeline.ts";
import { estimate, LATE_MS, lateBy, MAX_CORRECTION_MS, readClock, writtenLabel, writtenNote } from "../src/written.ts";
import { attachView, openTestDaemon, tempDir, until } from "./helpers.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8DAAMIM/4EAAB/uBfsL2WiLAAAAAElFTkSuQmCC";
const IMAGE = { type: "image" as const, mimeType: "image/png", data: PNG };
const NOTE = { name: "note.txt", mimeType: "text/plain", data: Buffer.from("milk, eggs").toString("base64") };
const H = 3_600_000;
const M = 60_000;

/** The text of the newest user message the model was given. */
const lastInput = (ctx: TranscriptContext) => {
	const content = ctx.messages.findLast((m) => m.role === "user")?.content;
	return typeof content === "string" ? content : (content ?? []).flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
};

async function request(socket: string, value: Record<string, unknown>): Promise<Reply> {
	const client = await Client.open(socket);
	try {
		return await client.request({ requestId: `r-${Math.random()}`, ...value } as never);
	} finally {
		client.close();
	}
}

/** A raw WebSocket client that keeps every reply, in order, and how it closed. */
async function connect(port: number) {
	const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
	const replies: Reply[] = [];
	ws.on("message", (data) => replies.push(JSON.parse(data.toString("utf8"))));
	const closed = new Promise<{ code: number; reason: string; replies: Reply[] }>((resolve) => ws.on("close", (code, reason) => resolve({ code, reason: reason.toString(), replies: [...replies] })));
	await new Promise<void>((resolve, reject) => {
		ws.once("open", resolve);
		ws.once("error", reject);
	});
	const send = (value: unknown) => ws.send(typeof value === "string" ? value : JSON.stringify(value));
	const reply = async (requestId: string, type?: Reply["type"]) => {
		const match = (r: Reply) => "requestId" in r && r.requestId === requestId && (type === undefined || r.type === type);
		await until(() => replies.some(match));
		return replies.find(match)!;
	};
	return { ws, replies, closed, send, reply };
}

test("the device's clock is checked for type only, and a wrong clock is corrected or marked uncertain, never refused", () => {
	assert.deepEqual(readClock({}), {}, "an old client sends none");
	const ahead = Date.now() + 3 * H;
	assert.deepEqual(readClock({ writtenAt: ahead, sendingAt: ahead, writtenZone: "America/Edmonton", age: 0, other: "ignored" }), { writtenAt: ahead, sendingAt: ahead, writtenZone: "America/Edmonton", age: 0 }, "raw times ahead of the daemon are kept");
	for (const bad of [{ writtenAt: "09:12" }, { writtenAt: Number.NaN }, { sendingAt: Number.POSITIVE_INFINITY }, { age: -1 }, { age: "5" }, { writtenZone: 7 }, { writtenZone: "no spaces allowed" }])
		assert.throws(() => readClock(bad), Error, JSON.stringify(bad));

	const received = Date.parse("2026-11-29T11:47:00");
	assert.equal(estimate({}, received), undefined);
	assert.equal(estimate({ sendingAt: received }, received), undefined, "sending time alone is no written time");
	assert.deepEqual(estimate({ age: 40 * M, writtenAt: Date.parse("2026-01-01T00:00:00"), sendingAt: Date.parse("2026-01-01T00:40:00") }, received), { at: received - 40 * M, received }, "a monotonic age wins over a wrong wall clock");
	// The phone rebooted with its clock 3 hours ahead and sent no age: skew correction fixes it.
	assert.deepEqual(estimate({ writtenAt: received + 3 * H - 2 * H - 35 * M, sendingAt: received + 3 * H, writtenZone: "America/Edmonton" }, received), { at: received - 2 * H - 35 * M, received, zone: "America/Edmonton" });
	assert.deepEqual(estimate({ writtenAt: received + 2000, sendingAt: received + 2000 }, received), { at: received, received }, "two seconds fast, sent at once: on time");
	assert.equal(estimate({ writtenAt: received + 5 * M, sendingAt: received }, received)?.uncertain, true, "written after it was sent");
	assert.equal(estimate({ writtenAt: received - 13 * H, sendingAt: received - MAX_CORRECTION_MS - M }, received)?.uncertain, true, "a correction over 12 hours");
	assert.equal(estimate({ writtenAt: received + 2000 }, received)?.uncertain, true, "after receipt with no sending time to correct it");
	assert.equal(estimate({ age: received + H }, received)?.uncertain, true, "before the epoch");

	// Local wall times, so these read the same in any zone; 2026-11-29 is a Sunday.
	const late = { at: received - 2 * H - 35 * M, received };
	assert.equal(writtenNote(late), "written Sun 09:12, received 11:47 (2 h 35 min late)", "the same day: no date");
	assert.equal(writtenNote({ at: received - LATE_MS, received }), undefined, "two minutes is not late");
	assert.equal(writtenNote({ at: received - M, received }, true), "written 2026-11-29 Sun 11:46", "a capture always gives its written date, as an Org timestamp has it");
	assert.equal(writtenNote({ at: received - 26 * H, received }), "written 2026-11-28 Sat 09:47, received 11:47 (1 d 2 h late)", "another day names its date");
	assert.equal(writtenNote({ at: received + M, received, uncertain: true }), "written time unknown (device clock was wrong), received 11:47");
	assert.equal(writtenLabel(late), "written Sun 09:12 · arrived 11:47");
	assert.equal(writtenLabel({ at: received - M, received }), undefined);
	// Across midnight: 2 h 35 min late at 00:50 was written the evening before, so the date is named.
	const midnight = Date.parse("2026-11-30T00:50:00");
	const overnight = { at: midnight - 2 * H - 35 * M, received: midnight };
	assert.equal(writtenNote(overnight), "written 2026-11-29 Sun 22:15, received 00:50 (2 h 35 min late)");
	assert.equal(writtenLabel(overnight), "written 2026-11-29 Sun 22:15 · arrived 00:50");
	const past = Date.parse("2026-11-30T00:01:00");
	assert.equal(writtenNote({ at: past - 2 * M, received: past }, true), "written 2026-11-29 Sun 23:59", "a capture sent just after midnight keeps the date it was written");
	// The transcript's two renderers, on fixed times, the same day and across midnight.
	const items = [{ id: 8, at: received, kind: "user" as const, source: "app", text: "Book lunch", written: late }, { id: 9, at: midnight, kind: "user" as const, source: "app", text: "Late night", written: overnight }, { id: 10, at: midnight, kind: "user" as const, source: "app", text: "On time", written: { at: midnight, received: midnight } }];
	assert.deepEqual(renderTimeline(items, { user: "alex" }).split("\n"), ["#8 2026-11-29 11:47 alex (app) (written Sun 09:12 · arrived 11:47): Book lunch", "#9 2026-11-30 00:50 alex (app) (written 2026-11-29 Sun 22:15 · arrived 00:50): Late night", "#10 2026-11-30 00:50 alex (app): On time"]);
	const entries = items.map((item) => ({ id: item.id, kind: "june.input", data: { source: "apk", text: item.text, written: item.written }, model: [{ timestamp: item.at }] }));
	assert.deepEqual(renderHistory(entries, { user: "Alex" }).split("\n"), ["== 2026-11-29", "11:47 Alex (app, written Sun 09:12 · arrived 11:47): Book lunch", "== 2026-11-30", "00:50 Alex (app, written 2026-11-29 Sun 22:15 · arrived 00:50): Late night", "00:50 Alex (app): On time"]);
	assert.deepEqual([lateBy(40 * M), lateBy(2 * H), lateBy(50 * H)], ["40 min", "2 h", "2 d 2 h"]);
});

test("each picture's original checksum reaches only the read-only Immich lookup, in order, and a damaged or absent list looks up the attached bytes", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	// Two synthetic originals the library holds; what the client attaches is a smaller re-encoding with other bytes.
	const sha1 = (bytes: Buffer, encoding: "hex" | "base64") => createHash("sha1").update(bytes).digest(encoding);
	const originalA = Buffer.from("synthetic original A, 4032x3024, before the phone shrank it");
	const originalB = Buffer.from("synthetic original B, 4032x3024, before the phone shrank it");
	const resized = sha1(Buffer.from(PNG, "base64"), "base64");
	const [hexA, hexB, b64A, b64B] = [sha1(originalA, "hex"), sha1(originalB, "hex"), sha1(originalA, "base64"), sha1(originalB, "base64")];
	assert.notEqual(b64A, resized);
	const library = new Map([
		[b64A, { asset: { id: randomUUID(), checksum: b64A, isTrashed: false, type: "IMAGE" }, name: "Sam" }],
		[b64B, { asset: { id: randomUUID(), checksum: b64B, isTrashed: false, type: "IMAGE" }, name: "Mum" }],
	]);
	const looked: string[] = [];
	const routes: string[] = [];
	// Once set, Immich answers B's lookup and every face read with broken JSON that holds B's checksum or a private marker,
	// and drops the connection partway through its answer about the attached bytes.
	let broken = false;
	const immich = createServer(async (req, res) => {
		res.setHeader("content-type", "application/json");
		if (req.method === "GET" && req.url === "/api/server/ping") return res.end(JSON.stringify({ res: "pong" }));
		routes.push(`${req.method} ${String(req.url).replace(/id=.*/, "id=")}`);
		if (req.method === "POST" && req.url === "/api/search/metadata") {
			const chunks: Buffer[] = [];
			for await (const chunk of req) chunks.push(chunk);
			const checksum = JSON.parse(Buffer.concat(chunks).toString()).filter?.checksum?.eq;
			if (checksum === undefined) return res.end(JSON.stringify({ assets: { count: 0, items: [], nextCursor: null, nextPage: null } }));
			looked.push(checksum);
			const hit = library.get(checksum);
			if (broken && checksum === b64B) return res.end(`{"assets":{"count":1,"items":[{"checksum":x${b64B}}]}}`);
			if (broken && checksum === resized) {
				res.writeHead(200, { "content-length": "1000" });
				return res.write(`{"assets":{"items":[{"checksum":"${b64B}","name":"PRIVATE-MARKER"`, () => res.destroy());
			}
			return res.end(JSON.stringify({ assets: { count: hit ? 1 : 0, items: hit ? [hit.asset] : [], nextCursor: null, nextPage: null } }));
		}
		const hit = [...library.values()].find((h) => req.method === "GET" && req.url === `/api/faces?id=${h.asset.id}`);
		if (hit && broken) return res.end(`[{"id":"${randomUUID()}","person":{"name":PRIVATE-MARKER ${hit.name}}}]`);
		if (hit) return res.end(JSON.stringify([{ id: randomUUID(), person: { name: hit.name } }]));
		return res.writeHead(405).end();
	});
	await new Promise<void>((resolve) => immich.listen(0, "127.0.0.1", resolve));
	t.after(() => immich.close());
	const secrets = { IMMICH_URL: `http://127.0.0.1:${(immich.address() as { port: number }).port}`, IMMICH_API_KEY: "test" };
	const asked: string[] = [];
	const faux = fauxProvider({ models: [{ id: "faux-1", input: ["text", "image"] }] });
	faux.setResponses(Array.from({ length: 4 }, () => (ctx: TranscriptContext) => (asked.push(JSON.stringify(ctx.messages.filter((m) => m.role === "user").at(-1))), fauxAssistantMessage("ok"))));
	const logged: string[] = [];
	// Recall compares the faces of what the library names nobody in, once it has any to compare with.
	let alike: object | undefined;
	const compared: string[] = [];
	const recallRun = async (argv: readonly string[], _: number, input?: Buffer) => {
		assert.deepEqual(argv.slice(0, 3), ["recall", "faces", "name"]);
		compared.push(input!.toString("base64"));
		if (!alike) throw new Error("no named faces in the index");
		return JSON.stringify(alike);
	};
	const daemon = await openTestDaemon({ ...tmp, faux, secrets, recallRun, config: { recall: { enabled: true, command: "recall", root: "/archive", days: 2 } }, logSink: (_level, line) => logged.push(line) });
	t.after(() => daemon.close());
	await until(async () => (await readdir(tmp.paths.state)).includes("immich.json") && (await import("node:fs")).readFileSync(join(tmp.paths.state, "immich.json"), "utf8").includes('"up":true'));
	const send = async (requestId: string, extra: Record<string, unknown>) => {
		const reply = await request(tmp.paths.socket, { op: "submit", requestId, text: "who?", images: [IMAGE, IMAGE, IMAGE], source: "app", whenBusy: "followUp", ...extra });
		assert.equal(reply.type, "accepted", JSON.stringify(reply));
		await until(async () => asked.length > 0 && !(await daemon.status()).busy);
		const prompt = asked.at(-1)!;
		asked.length = 0;
		const lookups = looked.splice(0);
		return { prompt, lookups };
	};

	// Sources for the first and third pictures, none for the second (a screenshot): each lookup asks about its own photo.
	const sourced = await send("out-src1", { imageSources: [{ sha1: hexA }, null, { sha1: hexB }] });
	assert.deepEqual(sourced.lookups.sort(), [b64A, b64B, resized].sort());
	assert.match(sourced.prompt, /recognized in photo 1: Sam\./);
	assert.match(sourced.prompt, /recognized in photo 3: Mum\./);
	assert.doesNotMatch(sourced.prompt, /photo 2/);
	assert.deepEqual(compared.splice(0), [PNG], "only the picture the library named nobody in is compared, as it was attached");
	assert.doesNotMatch(sourced.prompt, /Faces in/, "and without an answer nothing is said of it");
	alike = { names: ["Fern Hill"], unknown: 1 };
	// Reordered pictures carry their checksums with them.
	const reordered = await send("out-src2", { imageSources: [{ sha1: hexB }, { sha1: hexA }, null] });
	assert.match(reordered.prompt, /recognized in photo 1: Mum\./);
	assert.match(reordered.prompt, /recognized in photo 2: Sam\./);
	assert.match(reordered.prompt, /Faces in photo 3 match people named in .*: Fern Hill, plus one face that matches nobody/);
	alike = undefined;
	// A list that does not pair one entry with each picture is dropped whole: the attached bytes are looked up, as for
	// an older client, and the message still goes.
	for (const [id, imageSources] of [["out-bad1", [{ sha1: hexA }]], ["out-bad2", [{ sha1: hexA.toUpperCase() }, null, null]], ["out-bad3", [{ sha1: hexA, extra: 1 }, null, null]], ["out-bad4", { sha1: hexA }]] as const) {
		faux.setResponses([(ctx: TranscriptContext) => (asked.push(JSON.stringify(ctx.messages.filter((m) => m.role === "user").at(-1))), fauxAssistantMessage("ok"))]);
		const damaged = await send(id, { imageSources });
		assert.deepEqual(damaged.lookups, [resized, resized, resized], id);
		assert.doesNotMatch(damaged.prompt, /recognized/, id);
	}
	assert.equal(logged.filter((line) => line.includes("immich_sources_ignored")).length, 4);
	// An older client sends no list: the attached bytes, as before.
	faux.setResponses([(ctx: TranscriptContext) => (asked.push(JSON.stringify(ctx.messages.filter((m) => m.role === "user").at(-1))), fauxAssistantMessage("ok"))]);
	assert.deepEqual((await send("out-legacy", {})).lookups, [resized, resized, resized]);

	// Broken JSON and a dropped connection from Immich log fixed warnings that quote neither checksums nor response text,
	// and A's verified date survives its broken face read. The failed scans mark Immich down, so this comes last.
	Object.assign(library.get(b64A)!.asset, { fileCreatedAt: "2020-05-17T02:13:05.000Z" });
	broken = true;
	faux.setResponses([(ctx: TranscriptContext) => (asked.push(JSON.stringify(ctx.messages.filter((m) => m.role === "user").at(-1))), fauxAssistantMessage("ok"))]);
	const malformed = await send("out-broken", { imageSources: [{ sha1: hexA }, { sha1: hexB }, null] });
	assert.match(malformed.prompt, /matched this photo to one taken/);
	assert.doesNotMatch(malformed.prompt, /recognized|PRIVATE|MARKER/);
	const failures = logged.filter((line) => line.includes("immich_scan_failed"));
	assert.deepEqual(failures.map((line) => line.replace(/^.*immich_scan_failed /, "")).sort(), [
		'error="Immich POST /search/metadata: response read failed"',
		'error="Immich response is not valid JSON"',
		'error="Immich response is not valid JSON"',
	], failures.join("\n"));
	assert.ok(!failures.some((line) => [b64B, hexB].some((c) => [...Array(c.length - 5).keys()].some((i) => line.includes(c.slice(i, i + 6))))), "no checksum fragment in the warnings");
	assert.ok(!logged.some((line) => /PRIVATE|MARKER/.test(line)), "no response text in the log");

	// Only the read-only routes, and the checksums stay out of the model's input, the conversation's records and the log.
	assert.ok(routes.every((r) => r === "POST /api/search/metadata" || r === "GET /api/faces?id="), routes.join(", "));
	const records = JSON.stringify((await daemon.root.context(BG)).entries);
	for (const secret of [hexA, hexB, b64A, b64B, hexA.toUpperCase()]) {
		assert.ok(!records.includes(secret), "not in Durable");
		assert.ok(!logged.some((line) => line.includes(secret)), "not in the log");
	}
	assert.ok(!sourced.prompt.includes(hexA) && !reordered.prompt.includes(hexB), "not in the prompt");
});

test("a retry is answered before validation, saving and Immich, across a restart, after a lost acknowledgement and a switch to a text-only model", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	// A fake Immich that already knows one face and accepts only the read-only routes.
	const checksum = createHash("sha1").update(Buffer.from(PNG, "base64")).digest("base64");
	const asset = { id: randomUUID(), checksum, isTrashed: false, type: "IMAGE" };
	const face = { id: randomUUID(), person: { name: "Sam" } };
	const calls: string[] = [];
	const immich = createServer(async (req, res) => {
		res.setHeader("content-type", "application/json");
		if (req.method === "GET" && req.url === "/api/server/ping") return res.end(JSON.stringify({ res: "pong" }));
		if (req.method === "POST" && req.url === "/api/search/metadata") {
			const chunks: Buffer[] = [];
			for await (const chunk of req) chunks.push(chunk);
			const lookup = JSON.parse(Buffer.concat(chunks).toString());
			if (!lookup.filter?.checksum) return res.end(JSON.stringify({ assets: { count: 0, items: [], nextCursor: null, nextPage: null } }));
			calls.push(`${req.method} ${req.url}`);
			if (lookup.filter?.checksum?.eq !== checksum) return res.writeHead(400).end();
			return res.end(JSON.stringify({ assets: { count: 1, items: [asset], nextCursor: null, nextPage: null } }));
		}
		calls.push(`${req.method} ${req.url}`);
		if (req.method === "GET" && req.url === `/api/faces?id=${asset.id}`) return res.end(JSON.stringify([face]));
		return res.writeHead(405).end();
	});
	await new Promise<void>((resolve) => immich.listen(0, "127.0.0.1", resolve));
	t.after(() => immich.close());
	const secrets = { IMMICH_URL: `http://127.0.0.1:${(immich.address() as { port: number }).port}`, IMMICH_API_KEY: "test" };
	const models = [{ id: "faux-1", input: ["text", "image"] as ("text" | "image")[] }, { id: "faux-text", input: ["text"] as ("text" | "image")[] }];
	const first = fauxProvider({ models });
	first.setResponses([fauxAssistantMessage("Sam with the groceries")]);
	let daemon = await openTestDaemon({ ...tmp, faux: first, secrets });
	await until(async () => (await readdir(tmp.paths.state)).includes("immich.json") && (await import("node:fs")).readFileSync(join(tmp.paths.state, "immich.json"), "utf8").includes('"up":true'));

	const submit = { op: "submit", requestId: "out-7f3a", text: "look", images: [IMAGE], files: [NOTE], source: "app", whenBusy: "followUp" };
	const accepted = await request(tmp.paths.socket, submit);
	assert.equal(accepted.type, "accepted", JSON.stringify(accepted));
	const id = (accepted as Extract<Reply, { type: "accepted" }>).submissionId;
	// Durable has committed the submission when the acknowledgement goes out: another connection to the database sees it.
	const db = new DatabaseSync(tmp.paths.database, { readOnly: true });
	const table = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%submissions%'").get() as { name: string }).name;
	assert.ok((db.prepare(`SELECT record FROM ${table}`).all() as { record: string }[]).some((row) => String(row.record).includes("app:out-7f3a")), "committed before accepted");
	db.close();
	await until(async () => !(await daemon.status()).busy);
	const scanCalls = ["POST /api/search/metadata", `GET /api/faces?id=${asset.id}`];
	assert.deepEqual(calls, scanCalls);
	const timeline = (await request(tmp.paths.socket, { op: "timeline", kinds: ["user"] })) as Extract<Reply, { type: "timeline" }>;
	assert.match(timeline.items[0]?.text ?? "", /\[1 image: Sam\]/);
	const inbox = join(tmp.paths.state, "inbox");
	const saved = async () => (await readdir(inbox, { recursive: true })).filter((f) => String(f).endsWith("note.txt")).length;
	assert.equal(await saved(), 1);

	// The acknowledgement was lost. The daemon restarts on a text-only model, and saveFiles' own record is gone, so only
	// the dedup can stop a second save; the phone sends again with the same id.
	await daemon.close();
	await rm(join(inbox, ".requests"), { recursive: true, force: true });
	const second = fauxProvider({ models });
	daemon = await openTestDaemon({ ...tmp, faux: second, secrets, config: { model: { chat: { provider: "faux", modelId: "faux-text", thinkingLevel: "off" } } } });
	t.after(() => daemon.close());
	await until(async () => (await import("node:fs")).readFileSync(join(tmp.paths.state, "immich.json"), "utf8").includes('"up":true'));
	assert.deepEqual(await request(tmp.paths.socket, { ...submit, sendingAt: Date.now() }), { type: "accepted", requestId: "out-7f3a", submissionId: id }, "the same submission, not a refusal for the image");
	// A retry that waits gets both answers on one connection: accepted with the same submission, then settled with the original reply.
	const waiting = await Client.open(tmp.paths.socket);
	const answers: Reply[] = [];
	waiting.on((r) => "requestId" in r && r.requestId === "out-7f3a" && answers.push(r));
	waiting.request({ ...submit, wait: true } as never).catch(() => {});
	await until(() => answers.some((r) => r.type === "settled"));
	waiting.close();
	assert.deepEqual(answers, [{ type: "accepted", requestId: "out-7f3a", submissionId: id }, { type: "settled", requestId: "out-7f3a", status: "done", text: "Sam with the groceries" }]);
	assert.deepEqual(calls, scanCalls, "no second Immich scan");
	assert.equal(await saved(), 1, "no second save");
	assert.equal(second.state.callCount, 0, "nothing new reached the model");
	assert.equal((await daemon.root.context(BG)).entries.filter((e) => e.kind === "june.input").length, 1, "one message");
	// A new id on the text-only model is still refused, before anything is saved.
	assert.deepEqual(await request(tmp.paths.socket, { ...submit, requestId: "out-8b2c" }), { type: "error", requestId: "out-8b2c", message: "The current model does not support images" });
	assert.equal(await saved(), 1);
});

test("submit needs a request id, ignores unknown fields, and an old client's message is framed as before", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const faux = fauxProvider();
	const seen: string[] = [];
	faux.setResponses([(ctx) => (seen.push(lastInput(ctx)), fauxAssistantMessage("ok"))]);
	const daemon = await openTestDaemon({ ...tmp, faux });
	t.after(() => daemon.close());
	for (const requestId of [undefined, "", 7, "x".repeat(201)]) {
		// Without a usable id there is no id to answer under, so take the first error the connection gets.
		const client = await Client.open(tmp.paths.socket);
		const reply = await new Promise<Reply>((resolve) => {
			client.on((r) => r.type === "error" && resolve(r));
			void client.request({ op: "submit", requestId, text: "hi", source: "cli" } as never).catch(() => {});
		});
		client.close();
		assert.deepEqual(reply.type === "error" && reply.message, "submit needs a requestId", `requestId ${JSON.stringify(requestId)}`);
	}
	assert.equal(faux.state.callCount, 0);
	const reply = await request(tmp.paths.socket, { op: "submit", requestId: "old-1", text: "plain hello", source: "gui", futureField: { nested: true }, priority: 3 });
	assert.equal(reply.type, "accepted");
	await until(() => seen.length === 1);
	assert.equal(seen[0], "[gui] plain hello", "no written note without a clock");
	const data = (await daemon.root.context(BG)).entries.find((e) => e.kind === "june.input")?.data as Record<string, unknown>;
	assert.deepEqual(data, { source: "gui", text: "plain hello", ref: "old-1" }, "unknown fields are not stored");
});

test("late messages and widget captures reach June framed with their written time, and the fold, timeline, search and transcript carry it", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const faux = fauxProvider();
	const seen: string[] = [];
	const answer = (ctx: TranscriptContext) => (seen.push(lastInput(ctx)), fauxAssistantMessage("noted"));
	faux.setResponses([answer, answer, answer, answer, answer]);
	const daemon = await openTestDaemon({ ...tmp, faux });
	t.after(() => daemon.close());
	const view = await attachView(tmp.paths.socket);
	t.after(() => view.close());
	const send = async (value: Record<string, unknown>) => {
		const before = seen.length;
		const reply = await request(tmp.paths.socket, { op: "submit", source: "app", ...value });
		if (reply.type === "accepted") await until(() => seen.length === before + 1);
		return reply;
	};

	// Written offline 2 h 35 min ago on a phone whose clock is 3 hours fast, sent now: corrected, late, not refused.
	const fast = Date.now() + 3 * H;
	assert.equal((await send({ requestId: "out-late", text: "Book lunch with Dad at noon", writtenAt: fast - 2 * H - 35 * M, sendingAt: fast, writtenZone: "America/Edmonton" })).type, "accepted");
	// A capture from the widget, written a minute ago by its monotonic age.
	// It says where it was made, in one line without brackets that would end the tag.
	assert.equal((await send({ requestId: "out-cap", kind: "capture", text: "Buy milk", where: "the desk, open lens: [WORK]\nnothing found", age: M, writtenAt: Date.now() - M, sendingAt: Date.now() })).type, "accepted");
	assert.match(seen[1]!, /^\[app, TODO capture app:out-cap from the desk, open lens: WORK nothing found, written \d{4}-\d\d-\d\d \w{3} \d\d:\d\d\] Buy milk$/);
	// Written after it was sent, by its own clock: kept, and its written time is unknown.
	assert.equal((await send({ requestId: "out-odd", text: "odd clock", writtenAt: Date.now() + 10 * M, sendingAt: Date.now() })).type, "accepted");
	assert.match(seen[2]!, /^\[app, written time unknown \(device clock was wrong\), received \d\d:\d\d\] odd clock$/);
	// On time: nothing added.
	assert.equal((await send({ requestId: "out-now", text: "right now", writtenAt: Date.now(), sendingAt: Date.now() })).type, "accepted");
	assert.equal(seen[3], "[app] right now");

	// Refused, with nothing admitted: a clock field of the wrong type, an unknown kind, a capture with a picture.
	for (const bad of [{ requestId: "b1", text: "x", writtenAt: "09:12" }, { requestId: "b2", text: "x", kind: "voice" }, { requestId: "b3", text: "x", kind: "capture", images: [IMAGE] }, { requestId: "b4", text: " ", kind: "capture" }])
		assert.equal((await send(bad)).type, "error", JSON.stringify(bad));
	const inputs = (await daemon.root.context(BG)).entries.filter((e) => e.kind === "june.input");
	assert.equal(inputs.length, 4);
	const late = inputs[0]!.data as { written: { at: number; received: number; zone: string }; clock: Record<string, unknown>; ref: string };
	assert.ok(Math.abs(late.written.received - late.written.at - (2 * H + 35 * M)) < 5000, "estimated by the skew");
	assert.equal(late.written.zone, "America/Edmonton");
	assert.deepEqual(Object.keys(late.clock).sort(), ["sendingAt", "writtenAt", "writtenZone"], "the device's raw times are kept beside the estimate");
	assert.equal((inputs[1]!.data as { capture?: boolean }).capture, true);
	// This runs on the live clock, so the late message's written time names its date exactly when it falls on the day
	// before it was received (2 h 35 min before a time between midnight and 02:35); the fixed-time cases are above.
	const date = new Date(late.written.at).toDateString() === new Date(late.written.received).toDateString() ? "" : "\\d{4}-\\d\\d-\\d\\d ";
	assert.match(seen[0]!, new RegExp(`^\\[app, written ${date}\\w{3} \\d\\d:\\d\\d, received \\d\\d:\\d\\d \\(2 h 3[45] min late\\)\\] Book lunch with Dad at noon$`));

	// The fold: in the order received, each with its written time and ref.
	await until(() => view.items().filter((i) => i.kind === "user").length === 4);
	const users = view.items().filter((i) => i.kind === "user");
	assert.deepEqual(users.map((u) => u.kind === "user" && [u.ref, u.written?.uncertain === true, u.written !== undefined]), [["out-late", false, true], ["out-cap", false, true], ["out-odd", true, true], ["out-now", false, true]]);
	assert.deepEqual(users.map((u) => u.kind === "user" && (u.captureLabel ?? "")), ["", "TODO capture · the desk, open lens: WORK nothing found", "", ""], "the capture says where, as its tag did");
	// The timeline, search, and the transcript text.
	const timeline = (await request(tmp.paths.socket, { op: "timeline", kinds: ["user"], oldest: true })) as Extract<Reply, { type: "timeline" }>;
	assert.deepEqual(timeline.items.map((i) => i.ref), ["out-late", "out-cap", "out-odd", "out-now"]);
	assert.ok(timeline.items[0]!.written && timeline.items[0]!.written.at < timeline.items[0]!.at - 2 * H);
	assert.match(renderTimeline(timeline.items, { user: "alex" }), new RegExp(`alex \\(app\\) \\(written ${date}\\w{3} \\d\\d:\\d\\d · arrived \\d\\d:\\d\\d\\): Book lunch`));
	assert.match(renderTimeline(timeline.items), /\(written time unknown, device clock was wrong · arrived \d\d:\d\d\): odd clock/);
	const hits = (await request(tmp.paths.socket, { op: "search", query: "lunch" })) as Extract<Reply, { type: "search" }>;
	assert.equal(hits.hits[0]?.ref, "out-late");
	assert.equal(hits.hits[0]?.written?.at, late.written.at);
	const history = (await request(tmp.paths.socket, { op: "history" })) as Extract<Reply, { type: "history" }>;
	const text = renderHistory(history.entries, { user: "Alex" });
	assert.match(text, new RegExp(`Alex \\(app, written ${date}\\w{3} \\d\\d:\\d\\d · arrived \\d\\d:\\d\\d\\): Book lunch with Dad at noon`));
	assert.match(text, /Alex \(app\): right now/, "an on-time message reads as before");

	// A pre-upgrade capture stored under apk:<id> still deduplicates when retried under app or apk.
	const legacySub = await daemon.root.submit({ type: "input", requestId: "apk:out-legacy", content: "[apk, TODO capture apk:out-legacy] Old milk", whenBusy: "followUp", entry: { kind: "june.input", data: { source: "apk", text: "Old milk", ref: "out-legacy", capture: true } } }, BG);
	await until(() => seen.length === 5);
	assert.deepEqual(await request(tmp.paths.socket, { op: "submit", requestId: "out-legacy", kind: "capture", source: "app", text: "Old milk" }), { type: "accepted", requestId: "out-legacy", submissionId: legacySub.id });
	assert.deepEqual(await request(tmp.paths.socket, { op: "submit", requestId: "out-legacy", kind: "capture", source: "apk", text: "Old milk" }), { type: "accepted", requestId: "out-legacy", submissionId: legacySub.id });
	assert.equal(faux.state.callCount, 5, "retries against a legacy apk: capture admit nothing new");
});

test("hiding entries resets attached views with a new hidden revision, and /attached/ refuses their pictures and files", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const faux = fauxProvider();
	faux.setResponses([fauxAssistantMessage("a square"), fauxAssistantMessage("fine")]);
	const daemon = await openTestDaemon({ ...tmp, faux, config: { remote: { port: 0 } } });
	t.after(() => daemon.close());
	const port = (await daemon.status()).remote!.port;
	const token = ((await request(tmp.paths.socket, { op: "device", action: "add", name: "gem" })) as Extract<Reply, { type: "devices" }>).token!;
	const c = await connect(port);
	t.after(() => c.ws.terminate());
	c.send({ op: "hello", requestId: "h", token, protocol: 1 });
	const hello = (await c.reply("h")) as Extract<Reply, { type: "hello" }>;
	assert.deepEqual(hello.features, [...FEATURES]);
	const base = `http://127.0.0.1:${port}${hello.attached}`;
	c.send({ op: "submit", requestId: "s1", text: "private picture", images: [IMAGE], files: [NOTE], source: "apk", wait: true });
	await c.reply("s1", "settled");
	c.send({ op: "submit", requestId: "s2", text: "something else", source: "apk", wait: true });
	await c.reply("s2", "settled");

	const view = await attachView(tmp.paths.socket);
	t.after(() => view.close());
	const first = view.state().hidden;
	assert.match(first ?? "", /^[\w-]{12}$/, "the state carries the hidden revision");
	const picture = view.items().find((i) => i.kind === "user" && i.imageCount === 1)!;
	assert.equal((await fetch(`${base}${picture.id}/0`)).status, 200);
	assert.equal((await fetch(`${base}${picture.id}/file/0`)).status, 200);

	const resets = view.replies.filter((r) => "reset" in r).length;
	assert.equal((await request(tmp.paths.socket, { op: "hide", action: "add", from: Number(picture.id) })).type, "hidden");
	await until(() => view.replies.filter((r) => "reset" in r).length === resets + 1);
	assert.equal(view.items().some((i) => i.id === picture.id), false, "gone from the connected view at once");
	assert.ok(view.items().some((i) => i.kind === "user" && i.text === "something else"), "the rest stays");
	assert.notEqual(view.state().hidden, first, "the revision moved");
	assert.equal((await fetch(`${base}${picture.id}/0`)).status, 404, "its picture is refused");
	assert.equal((await fetch(`${base}${picture.id}/file/0`)).status, 404, "and its file");

	// A client that was away learns the new revision on its next attach.
	const later = await attachView(tmp.paths.socket);
	t.after(() => later.close());
	assert.equal(later.state().hidden, view.state().hidden);
	assert.equal((await request(tmp.paths.socket, { op: "hide", action: "remove", from: Number(picture.id) })).type, "hidden");
	await until(() => view.items().some((i) => i.id === picture.id));
	assert.equal(view.state().hidden, first, "the same ranges, the same revision");
	assert.equal((await fetch(`${base}${picture.id}/0`)).status, 200);
});

test("only a token the device file refused, or a revocation, sends the unauthorized frame before 4401", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const daemon = await openTestDaemon({ ...tmp, faux: fauxProvider(), config: { remote: { port: 0 } }, remoteTiming: { helloMs: 300 } });
	t.after(() => daemon.close());
	const port = (await daemon.status()).remote!.port;
	const unauthorized = (r: Reply) => r.type === "error" && r.code === "unauthorized";

	// No device file yet: a token cannot be called refused.
	const early = await connect(port);
	early.send({ op: "hello", requestId: "h0", token: "some-token", protocol: 1 });
	const none = await early.closed;
	assert.equal(none.code, UNAUTHORIZED);
	assert.equal(none.replies.some(unauthorized), false, "no file, no verdict");

	const token = ((await request(tmp.paths.socket, { op: "device", action: "add", name: "gem" })) as Extract<Reply, { type: "devices" }>).token!;
	const wrong = await connect(port);
	wrong.send({ op: "hello", requestId: "h1", token: "not-a-token", protocol: 1 });
	const refused = await wrong.closed;
	assert.deepEqual([refused.code, refused.reason], [UNAUTHORIZED, "unknown device"]);
	assert.deepEqual(refused.replies, [{ type: "error", requestId: "h1", code: "unauthorized", message: "This device is not paired with June" }]);

	for (const [what, frame] of [["no hello", undefined], ["no token", { op: "hello", requestId: "h2", protocol: 1 }], ["another first frame", { op: "status", requestId: "s" }], ["a malformed frame", "{not json"]] as const) {
		const c = await connect(port);
		if (frame !== undefined) c.send(frame);
		const closed = await c.closed;
		assert.equal(closed.code, UNAUTHORIZED, what);
		assert.deepEqual(closed.replies, [], `${what}: closed without a frame`);
	}

	// An unreadable device file refuses everyone, and tells no one they are unpaired.
	const file = join(tmp.paths.state, "devices.json");
	const good = (await import("node:fs")).readFileSync(file, "utf8");
	await writeFile(file, "{broken");
	const unreadable = await connect(port);
	unreadable.send({ op: "hello", requestId: "h3", token, protocol: 1 });
	const broke = await unreadable.closed;
	assert.equal(broke.code, UNAUTHORIZED);
	assert.equal(broke.replies.some(unauthorized), false);
	await writeFile(file, good);

	const live = await connect(port);
	live.send({ op: "hello", requestId: "h4", token, protocol: 1 });
	await live.reply("h4", "hello");
	assert.equal((await request(tmp.paths.socket, { op: "device", action: "revoke", name: "gem" })).type, "devices");
	const revoked = await live.closed;
	assert.deepEqual([revoked.code, revoked.reason], [UNAUTHORIZED, "revoked"]);
	assert.deepEqual(revoked.replies.at(-1), { type: "error", code: "unauthorized", message: "This device is not paired with June" }, "the frame comes just before the close");
});
