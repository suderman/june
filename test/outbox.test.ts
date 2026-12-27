// The outbox contract the phone shares with June (Offline Stage 3): android/src/test/resources/outbox-contract.json,
// which the phone's JVM tests (SendQueueTest.kt) run against its outbox. Here the same fixtures meet the desktop's
// reading of Jon's words and the daemon itself: every submit the phone would send is admitted, a resend is the same
// submission, and the written time the daemon finds is the one the contract names.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as BG } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import { Client, FEATURES, type Reply } from "../src/protocol.ts";
import { estimate, readClock } from "../src/written.ts";
import { openTestDaemon, tempDir, until } from "./helpers.ts";

// strip.d.mts declares only what the daemon uses; readInput is the desktop's alone.
const { readInput } = (await import("../desktop/strip.mjs")) as unknown as { readInput: (text: string) => Record<string, unknown> };
type Frame = Record<string, unknown> & { requestId: string; text: string };
const contract = JSON.parse(readFileSync(new URL("../android/src/test/resources/outbox-contract.json", import.meta.url), "utf8")) as {
	v: number;
	input: { text: string; read: Record<string, unknown> }[];
	frames: { about: string; entry: { kind: string }; features: string[]; frame: Frame; received: number; written: Record<string, unknown> | null }[];
	exchanges: { about: string; frames: Record<string, unknown>[]; features: string[] }[];
};

test("the phone reads Jon's words as the desktop does, so a command never queues on either", () => {
	assert.equal(contract.v, 1);
	for (const { text, read } of contract.input) assert.deepEqual(readInput(text), read, JSON.stringify(text));
});

test("the written time the daemon finds in each of the phone's submits is the contract's", () => {
	for (const { about, frame, received, written } of contract.frames) {
		const clock = readClock(frame);
		assert.deepEqual(estimate(clock, received) ?? null, written, about);
	}
});

test("the hellos the phone's exchanges expect are the daemon's", () => {
	const listed = contract.exchanges.flatMap((e) => e.frames.filter((f) => f.type === "hello" && Array.isArray(f.features)).map((f) => f.features));
	assert.ok(listed.length > 0);
	for (const features of listed) assert.deepEqual(features, [...FEATURES]);
	for (const e of contract.exchanges) for (const f of e.frames) assert.ok(["hello", "accepted", "error"].includes(String(f.type)), e.about);
});

test("the daemon admits every submit the phone would send, once, and a resend is the same submission", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const faux = fauxProvider({ models: [{ id: "faux-1", input: ["text", "image"] }] });
	faux.setResponses(contract.frames.map(() => () => fauxAssistantMessage("ok")));
	const daemon = await openTestDaemon({ ...tmp, faux });
	t.after(() => daemon.close());
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	const submissions = new Map<string, number>();
	for (const { about, frame } of contract.frames) {
		const reply: Reply = await client.request(frame as never);
		assert.equal(reply.type, "accepted", `${about}: ${JSON.stringify(reply)}`);
		submissions.set(frame.requestId, (reply as { submissionId: number }).submissionId);
	}
	// A lost answer: the phone sends the same frame again, and gets the same submission.
	for (const { about, frame } of contract.frames) {
		const again = await client.request(frame as never);
		assert.deepEqual(again.type === "accepted" && again.submissionId, submissions.get(frame.requestId), about);
	}
	// Not a call for each: she may answer two that steer her in one reply.
	await until(async () => {
		const kinds = (await daemon.root.context(BG)).entries.map((e) => e.kind).filter((k) => k === "june.input" || k === "pi.assistant");
		return kinds.filter((k) => k === "june.input").length >= contract.frames.length && kinds.at(-1) === "pi.assistant";
	});
	const inputs = (await daemon.root.context(BG)).entries.filter((e) => e.kind === "june.input").map((e) => e.data as Record<string, unknown>);
	assert.equal(inputs.length, contract.frames.length, "one input each, resends admitted nothing");
	for (const { about, entry, features, frame } of contract.frames) {
		const data = inputs.find((d) => d.ref === frame.requestId);
		assert.ok(data, about);
		const clean = entry.kind === "capture" && features.includes("capture");
		assert.equal(data.capture === true, clean, `${about}: capture`);
		assert.equal(data.text, frame.text, about);
		if (entry.kind === "capture" && !clean) assert.match(String(data.text), /^Add a TODO for me: /, about);
		assert.equal(data.imageCount ?? 0, Array.isArray(frame.images) ? frame.images.length : 0, about);
		assert.equal(Array.isArray(data.files) ? data.files.length : 0, Array.isArray(frame.files) ? frame.files.length : 0, about);
	}
});

// The desktop's outbox (desktop/outbox.mjs, Offline Stage 5) against the same contract: its scenarios move the desktop's
// list as they move the phone's, its exchanges end the same way on the live link, and the desktop's own submits (no
// monotonic age, source gui) are admitted once and estimated by skew correction.
// A plain JavaScript module with no declarations: imported by a path TypeScript does not resolve.
const deskModule = "../desktop/outbox.mjs";
const Desk = (await import(deskModule)) as unknown as Record<string, (...args: never[]) => unknown> & { MAX_FRAME: number };
type DeskEntry = { id: string; state: string; attempts: number; text: string; error: string; files: unknown[]; deliveredAt: number };
type Step = Record<string, unknown>;
const scenarios = (contract as unknown as { scenarios: { about: string; steps: Step[] }[] }).scenarios;
const desk = <T>(name: string, ...args: unknown[]) => (Desk[name] as unknown as (...a: unknown[]) => T)(...args);

test("the desktop's outbox moves as the contract's scenarios say", () => {
	for (const { about, steps } of scenarios) {
		let list: DeskEntry[] = [];
		let refused = false;
		let flying: string[] = [];
		let began = "";
		for (const [n, step] of steps.entries()) {
			const at = `${about}, step ${n + 1}`;
			if (step.add) {
				const a = step.add as { id: string; kind: string; text: string; at: number; files?: { key: string; name: string; mimeType: string; picture: boolean; data: string }[] };
				const e = desk("entry", a.id, a.text, a.files ?? [], a.kind === "capture" ? "followUp" : "steer", a.at, "America/Edmonton", a.kind);
				const added = desk<DeskEntry[] | null>("add", list, e);
				assert.equal(added !== null, step.ok ?? true, at);
				if (added) list = added;
			} else if (step.send) {
				const script = [...(step.send as string[])];
				const sent: string[] = [];
				// One in flight at a time, oldest first, until nothing waits or June is out of reach or refuses the pairing.
				for (;;) {
					const picked: { list: DeskEntry[]; entry: DeskEntry } | null = desk("next", list, flying, refused);
					if (picked === null) break;
					list = picked.list;
					sent.push(picked.entry.id);
					const o = script.shift();
					assert.ok(o !== undefined, `${at}: more sent than scripted`);
					const outcome = o === "accepted" ? { type: "accepted", submissionId: sent.length } : o === "unreachable" ? { type: "unreachable", reason: "off the tailnet" } : o === "refused" ? { type: "refused" } : { type: "failed", reason: o.replace(/^failed:/, "") };
					list = desk("settle", list, picked.entry.id, outcome, step.at);
					if (outcome.type === "refused") refused = true;
					if (outcome.type === "unreachable" || outcome.type === "refused") break;
				}
				assert.deepEqual(sent, step.sent, at);
			} else if (step.crash) {
				// The client died with an entry on its way: a new one finds it sending and has nothing in flight.
				const crashed: { list: DeskEntry[] } | null = desk("next", list, flying, refused);
				if (crashed) list = crashed.list;
				flying = [];
				list = desk<{ list: DeskEntry[] }>("parse", `outbox\t${desk<string>("index", list, refused)}\n` + list.flatMap((e) => (e.files as { key: string; data: string }[]).map((f) => `file\t${e.id}\t${f.key}\t${f.data}`)).join("\n")).list;
			} else if (step.begin) {
				const picked: { list: DeskEntry[]; entry: DeskEntry } = desk("next", list, flying, refused);
				assert.equal(picked.entry.id, step.begin, at);
				list = picked.list;
				began = picked.entry.id;
				flying = [began];
			} else if (step.end) {
				list = desk("settle", list, began, step.end === "accepted" ? { type: "accepted", submissionId: 1 } : { type: "failed", reason: step.end }, step.at);
				flying = [];
			} else if (step.retry) {
				const out = desk<DeskEntry[] | null>("retry", list, step.retry);
				assert.equal(out !== null, step.ok, at);
				if (out) list = out;
			} else if (step.resume) refused = false;
			else if (step.fold) list = desk<DeskEntry[] | null>("folded", list, step.fold, step.at) ?? list;
			else if (step.tidy) list = desk<DeskEntry[] | null>("tidy", list, step.tidy) ?? list;
			else if (step.take) {
				const got = desk<{ list: DeskEntry[]; entry: DeskEntry } | null>("take", list, step.take, flying);
				assert.equal(got !== null, step.ok, at);
				if (got) {
					list = got.list;
					assert.equal(got.entry.text, step.text, at);
					assert.equal(got.entry.files.length, step.files, at);
				}
			} else if (step.expect) {
				const want = step.expect as Record<string, unknown>[];
				assert.deepEqual(list.map((e) => e.id), want.map((w) => w.id), at);
				for (const [i, w] of want.entries()) {
					const e = list[i] as unknown as Record<string, unknown>;
					assert.equal(e.state, w.state, at);
					for (const field of ["attempts", "text", "error", "deliveredAt"]) if (field in w) assert.equal(e[field], w[field], `${at}: ${field}`);
					if ("files" in w) assert.equal((e.files as unknown[]).length, w.files, `${at}: files`);
				}
				if ("refused" in step) assert.equal(refused, step.refused, at);
				if ("folders" in step) assert.deepEqual(desk<string[]>("folders", list), step.folders, at);
			} else assert.fail(`${at}: unknown step`);
		}
	}
});

test("on the desktop's live link an attempt ends as the contract's exchanges say, and only the unauthorized frame refuses", () => {
	const id = "out-77777777-7777-4777-8777-777777777777";
	for (const e of contract.exchanges as unknown as { about: string; frames: Record<string, unknown>[]; ended?: string; maxFrame?: number; build?: Record<string, unknown>; sent: boolean; outcome: { type: string; submissionId?: number; reason?: string; reasonStarts?: string } }[]) {
		// Connection.qml handles the hello; a hello error or a close before the answer is the link going down.
		let outcome: { type: string; submissionId?: number; reason?: string } | null = null;
		let sent = false;
		for (const f of e.frames) {
			if (outcome) break;
			if (f.type === "hello") {
				const encoded = desk<{ text?: string; failed?: string }>("encode", { ...(e.build ?? { op: "submit" }), requestId: id }, e.maxFrame ?? Desk.MAX_FRAME);
				if (encoded.failed) outcome = { type: "failed", reason: encoded.failed };
				else sent = true;
				continue;
			}
			if (f.type === "error" && f.requestId === "bg-hello" && f.code !== "unauthorized") { outcome = { type: "unreachable" }; continue; }
			outcome = desk("answer", f, id);
		}
		outcome ??= { type: "unreachable" };
		assert.equal(sent, e.sent, e.about);
		assert.equal(outcome.type, e.outcome.type, e.about);
		if (e.outcome.submissionId !== undefined) assert.equal(outcome.submissionId, e.outcome.submissionId, e.about);
		if (e.outcome.reason !== undefined) assert.equal(outcome.reason, e.outcome.reason, e.about);
		if (e.outcome.reasonStarts !== undefined) assert.ok(outcome.reason?.startsWith(e.outcome.reasonStarts), e.about);
	}
});

// The phone's entries as the desktop sends them: no age, source gui, written and sending times only for a daemon that
// lists `written`, and a late message (by the wall clock, the desktop's only one) behind a busy June. It has no microphone.
const deskFrames = contract.frames
	.filter(({ entry }) => entry.kind === "chat" && !("voice" in entry))
	.map((c) => {
		const e = c.entry as unknown as { id: string; text: string; writtenAt: number; writtenZone: string; whenBusy: string; files?: { key: string; name: string; mimeType: string; picture: boolean }[] };
		const data = (c as unknown as { data?: Record<string, string> }).data ?? {};
		const clock = (c as unknown as { clock: { now: number } }).clock;
		const entry = desk("entry", e.id, e.text, (e.files ?? []).map((f) => ({ ...f, data: data[f.key] })), e.whenBusy, e.writtenAt, e.writtenZone);
		return { about: c.about, contract: c, now: clock.now, frame: desk<Frame>("frame", { ...(entry as object), state: "sending" }, c.features, clock.now) };
	});

test("the desktop's submit is the phone's without a monotonic age, from the gui", () => {
	assert.ok(deskFrames.length >= 4);
	for (const { about, contract: c, now, frame } of deskFrames) {
		const want: Record<string, unknown> = { ...c.frame, source: "gui" };
		delete want.age;
		const late = now - (c.entry as unknown as { writtenAt: number }).writtenAt > 2 * 60_000;
		want.whenBusy = late ? "followUp" : (c.entry as unknown as { whenBusy: string }).whenBusy;
		assert.deepEqual(frame, want, about);
		// Without an age the daemon corrects the written time by the device's skew, and marks an impossible one uncertain.
		const written = estimate(readClock(frame), c.received);
		if (c.features.includes("written")) assert.equal(written?.at, frame.writtenAt as number + (c.received - (frame.sendingAt as number)), about);
		else assert.equal(written, undefined, about);
	}
});

test("the daemon admits each desktop submit once, keeps its request id as ref, and a resend is the same submission", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const faux = fauxProvider({ models: [{ id: "faux-1", input: ["text", "image"] }] });
	faux.setResponses(deskFrames.map(() => () => fauxAssistantMessage("ok")));
	const daemon = await openTestDaemon({ ...tmp, faux });
	t.after(() => daemon.close());
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	const first = new Map<string, unknown>();
	for (const { about, frame } of deskFrames) {
		const reply = await client.request(frame as never);
		assert.equal(reply.type, "accepted", `${about}: ${JSON.stringify(reply)}`);
		first.set(frame.requestId, (reply as { submissionId: number }).submissionId);
		const again = await client.request(frame as never);
		assert.equal(again.type === "accepted" && again.submissionId, first.get(frame.requestId), about);
	}
	// Two submits that arrive during one turn are answered together, so wait for June to be idle, not for one call each.
	await until(async () => { const status = await daemon.status(); return !status.busy && status.queued === 0; });
	const inputs = (await daemon.root.context(BG)).entries.filter((e) => e.kind === "june.input").map((e) => e.data as Record<string, unknown>);
	assert.equal(inputs.length, deskFrames.length, "one input each, resends admitted nothing");
	for (const { about, frame } of deskFrames) assert.equal(inputs.find((d) => d.ref === frame.requestId)?.source, "gui", about);
});

test("the desktop's outbox keeps each picture's original checksum through the list on disk, and sends it only to a daemon that reads it", () => {
	const pic = "iVBORw0KGgo=";
	const [hexA, hexB] = ["1".repeat(40), "2".repeat(40)];
	const files = [
		{ key: "k1", kind: "picture", name: "a.jpg", mimeType: "image/jpeg", size: 8, data: pic, sha1: hexA },
		{ key: "k2", kind: "file", name: "n.txt", mimeType: "text/plain", size: 8, data: pic, sha1: hexB },
		{ key: "k3", kind: "picture", name: "s.jpg", mimeType: "image/jpeg", size: 8, data: pic, sha1: "not a checksum" },
		{ key: "k4", kind: "picture", name: "b.jpg", mimeType: "image/jpeg", size: 8, data: pic, sha1: hexB },
	];
	const e = desk<DeskEntry>("entry", "out-s", "who?", files, "steer", 1000, "America/Edmonton");
	const saved = desk<string>("index", [e], false);
	const data = files.map((f) => `file\tout-s\t${f.key}\t${pic}`).join("\n");
	const back = desk<{ list: DeskEntry[] }>("parse", `outbox\t${saved}\n${data}\n`).list;
	assert.deepEqual(back, [e], "a restart keeps the checksums");
	const sources = (features: string[]) => (desk<Frame>("frame", { ...(back[0] as object), state: "sending" }, features, 2000) as Record<string, unknown>).imageSources;
	assert.deepEqual(sources(["written", "image-sources"]), [{ sha1: hexA }, null, { sha1: hexB }], "pictures' order, files apart, a malformed one null");
	assert.equal(sources(["written"]), undefined, "an older daemon gets none");
	const none = desk<DeskEntry>("entry", "out-t", "x", [{ ...files[0], sha1: undefined }], "steer", 1000, "");
	assert.equal((desk<Frame>("frame", none, ["image-sources"], 2000) as Record<string, unknown>).imageSources, undefined, "no list when no picture has one");
});

test("the desktop reads a hello's features as a plain list, whatever shape the list took", () => {
	assert.deepEqual(desk("featuresOf", { features: ["written", "hidden"] }), ["written", "hidden"]);
	// A Qt 6.12 sequence from a QML var signal: array-like, not an Array.
	assert.deepEqual(desk("featuresOf", { features: { length: 2, 0: "written", 1: 3 } }), ["written"]);
	assert.deepEqual(desk("featuresOf", { type: "hello" }), [], "an older daemon lists none");
	assert.deepEqual(desk("featuresOf", null), []);
});

test("the desktop's outbox list survives its own round trip and is careful with what it cannot read", () => {
	const pic = "iVBORw0KGgo=";
	const a = desk<DeskEntry>("entry", "out-a", "look", [{ key: "k1", kind: "picture", name: "a.png", mimeType: "image/png", size: 8, data: pic }], "steer", 1000, "America/Edmonton");
	const b = desk<DeskEntry>("entry", "out-b", "and this", [], "followUp", 2000, "Not a zone!");
	let list = desk<DeskEntry[]>("add", desk<DeskEntry[]>("add", [], a), b);
	assert.equal(desk("add", list, a), null, "an id is kept once");
	assert.equal(desk("add", list, desk("entry", "bad id", "x", [], "steer", 1, "")), null);
	const saved = desk<string>("index", list, true);
	assert.doesNotMatch(saved, new RegExp(pic), "attachment bytes stay out of the list");
	const back = desk<{ list: DeskEntry[]; refused: boolean; zone: string; newer: boolean }>("parse", `zone\tAmerica/Edmonton\noutbox\t${saved}\nfile\tout-a\tk1\t${pic}\n`);
	assert.deepEqual(back.list, list);
	assert.equal(back.refused, true);
	assert.equal(back.zone, "America/Edmonton");
	assert.equal((list[1] as unknown as { writtenZone: string }).writtenZone, "", "a malformed zone is left out");
	// Its picture gone from disk: it fails with why, and does not go without it.
	const lost = desk<{ list: DeskEntry[] }>("parse", `outbox\t${saved}\n`).list;
	assert.equal(lost[0].state, "failed");
	assert.match(lost[0].error, /not readable on this device: a\.png/);
	assert.equal(lost[1].state, "queued");
	// A newer client's list is left alone; a damaged one is none.
	assert.equal(desk<{ newer: boolean }>("parse", `outbox\t{"v":2,"entries":[]}\n`).newer, true);
	assert.deepEqual(desk<{ list: unknown[] }>("parse", "outbox\t{not json\n").list, []);
	assert.equal(desk("index", [], false), "", "nothing kept removes the list");
	// The pending list shows waiting, delivered and failed entries with what each can do, never a tombstone.
	list = desk<DeskEntry[]>("settle", desk<{ list: DeskEntry[] }>("next", list, [], false).list, "out-a", { type: "failed", reason: "no pictures" }, 3000);
	const now = new Date(2026, 11, 1, 9, 30).getTime();
	const shown = desk<Record<string, unknown>[]>("pending", list, now, []);
	assert.deepEqual(shown.map((p) => [p.id, p.status, p.retry, p.edit, p.failed, p.attached]), [
		["out-a", "not sent: no pictures", true, true, true, 1],
		["out-b", `waiting for June · written ${desk<string>("status", { state: "queued", writtenAt: 2000 }, now).replace("waiting for June · written ", "")}`, false, true, false, 0],
	]);
	assert.equal(desk<Record<string, unknown>[]>("pending", list, now, ["out-b"])[1].edit, false, "one on its way cannot be called back");
	const delivered = desk<DeskEntry[]>("settle", desk<{ list: DeskEntry[] }>("next", list, [], false).list, "out-b", { type: "accepted", submissionId: 4 }, new Date(2026, 11, 1, 9, 31).getTime());
	assert.equal(desk<Record<string, unknown>[]>("pending", delivered, now, [])[1].status, "delivered 09:31, waiting for June");
	assert.deepEqual(desk<Record<string, unknown>[]>("pending", desk("folded", delivered, ["out-b"], now), now, []).map((p) => p.id), ["out-a"]);
});

test("a capture from the desk goes as its own kind, or with the old words to a daemon without capture", () => {
	const e = desk<DeskEntry & { kind: string }>("entry", "out-d", "Buy milk", [], "followUp", 1000, "", "capture", "the desk, open lens: WORK");
	assert.equal(e.kind, "capture");
	assert.notEqual(desk("add", [], e), null);
	assert.deepEqual(desk<Record<string, unknown>>("frame", e, ["capture"], 2000), { op: "submit", requestId: "out-d", source: "gui", text: "Buy milk", whenBusy: "followUp", kind: "capture", where: "the desk, open lens: WORK" });
	assert.equal(desk<Record<string, unknown>>("entry", "out-f", "hi", [], "steer", 1000, "", "chat", "the desk").where, undefined, "only a capture says where");
	const back = desk<{ list: (DeskEntry & { where?: string })[] }>("parse", `outbox\t${desk<string>("index", [e], false)}\n`).list;
	assert.equal(back[0]!.where, "the desk, open lens: WORK", "kept on disk");
	assert.equal(desk<Record<string, unknown>>("frame", e, [], 2000).text, "Add a TODO for me: Buy milk");
	assert.equal(desk<Record<string, unknown>>("frame", e, [], 2000).kind, undefined);
	assert.equal(desk<Record<string, unknown>>("frame", desk("entry", "out-e", "hi", [], "steer", 1000, ""), ["capture"], 2000).kind, undefined, "chat stays chat");
});

test("an entry a crash left sending can be called back and says it waits, until this process has it on its way", () => {
	const e = { ...(desk<DeskEntry>("entry", "out-c", "left sending", [], "steer", 1000, "")), state: "sending", attempts: 1 };
	const now = new Date(2026, 11, 1, 9, 30).getTime();
	assert.equal(desk("callable", e, []), true);
	assert.equal(desk("callable", e, ["out-c"]), false);
	assert.match(desk<string>("status", e, now, []), /^waiting for June · written /);
	assert.equal(desk("status", e, now, ["out-c"]), "sending…");
	assert.equal(desk<{ entry: DeskEntry } | null>("take", [e], "out-c", [])?.entry.id, "out-c", "its id is the same if Edit takes it");
	assert.equal(desk("take", [e], "out-c", ["out-c"]), null);
	for (const state of ["accepted", "done"]) assert.equal(desk("callable", { ...e, state }, []), false, state);
});
