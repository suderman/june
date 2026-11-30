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
	await until(() => faux.state.callCount >= contract.frames.length);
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
