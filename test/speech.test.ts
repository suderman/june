import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import { speechHub, spoken } from "../src/speech.ts";
import { Client, type Reply } from "../src/protocol.ts";
import type { ViewItem } from "../src/transcript.ts";
import { openTestDaemon, tempDir, until } from "./helpers.ts";

test("speech keeps labels and names, summarizes blocks and drops suspected credentials", () => {
	assert.equal(spoken("* See [[file:/home/alex/notes.org][the plan]] and =buildQueue=."), "See the plan and build Queue.");
	assert.equal(spoken("Use =~/src/main.ts= now."), "Use the file on screen now.");
	assert.equal(spoken("#+begin_src sh\nls -lah\n#+end_src\n| one | two |\n| 3 | 4 |"), "There's code on screen. There's a table on screen.");
	for (const text of ["API key is abc", "Bearer abcd", "password: red", "sk-1234567", "code 123456"]) assert.equal(spoken(text), "");
});

const june = (id: string, text = "Morning") => ({ kind: "assistant" as const, id, text, answers: "follow", streaming: false });
const put = (...items: ViewItem[]): Reply => ({ type: "view", changes: items.map(item => ({ op: "put", item, after: null })) });
type Speech = Extract<Reply, { type: "speech" }>;
const collect = (list: Speech[]) => (r: Reply) => { if (r.type === "speech") list.push(r); };

test("one listener, ordered playback, no replay on history, mirror, edit, stream, or reset", async () => {
	const calls: string[] = [];
	const hub = speechHub(async text => { calls.push(text); return "AAAA"; });
	const a: Speech[] = [], b: Speech[] = [];
	const first = hub.session(collect(a), "desk"), second = hub.session(collect(b), "phone");
	first.observe(put(june("1")));
	first.control({ op: "speech", mode: "auto", requestId: "a" });
	first.observe({ type: "day", requestId: "old", date: "2025-01-01", today: false, items: [june("1")] });
	first.observe(put(june("1"), { ...june("live"), streaming: true }, { ...june("2"), private: true },
		{ kind: "tool", id: "3", name: "read", summary: "hidden", status: "done" },
		{ kind: "worker", id: "4", text: "report", title: "", signal: "", harness: "" },
		{ kind: "patter", id: "5", text: "One moment" }, june("6")));
	await setImmediate();
	assert.deepEqual(calls, ["One moment"]);
	const ticket = a.at(-1)!.ticket;
	first.control({ op: "speech", mode: "ended", requestId: "done", ticket });
	await setImmediate();
	assert.deepEqual(calls, ["One moment", "Morning"]);
	second.control({ op: "speech", mode: "auto", requestId: "b" });
	assert.equal(a.at(-1)?.state, "quiet");
	second.observe(put(june("6")));
	first.observe(put(june("7")));
	second.observe({ type: "view", reset: true, items: [june("7")], earlier: false, state: { running: false, queued: 0, background: 0, compacting: false, expression: "", model: "" } });
	second.observe(put(june("7"), june("8", "New")));
	await setImmediate();
	assert.deepEqual(calls, ["One moment", "Morning", "New"]);
	second.control({ op: "speech", mode: "manual", requestId: "play", item: "7" });
	await setImmediate();
	assert.equal(calls.length, 4);
	second.close();
});

test("quiet cancels and flushes, a late completion cannot play, failures never catch up", async () => {
	const replies: Speech[] = [];
	let resolve!: (s: string) => void; const pending = new Promise<string>(done => { resolve = done; });
	let signal: AbortSignal | undefined;
	const hub = speechHub(async (text, abort) => {
		if (text === "Slow") { signal = abort; return pending; }
		if (text === "Offline") throw new Error("down");
		return text;
	});
	const client = hub.session(collect(replies));
	client.control({ op: "speech", mode: "auto", requestId: "one" });
	client.observe(put(june("1", "Slow"), june("2")));
	client.control({ op: "speech", mode: "quiet", requestId: "two" });
	assert.ok(signal?.aborted);
	resolve("late");
	client.control({ op: "speech", mode: "auto", requestId: "three" });
	client.observe(put(june("3", "Offline"), june("4")));
	await setImmediate();
	assert.equal(replies.at(-1)?.state, "unavailable");
	client.observe(put(june("5", "Fresh")));
	await setImmediate();
	assert.deepEqual(replies.filter(r => r.state === "audio").map(r => r.pcm), ["Fresh"]);
	client.close();
});

test("door, one-time and split login codes never reach synthesis, even by history replay", () => {
	const calls: string[] = [];
	const s = speechHub(async text => { calls.push(text); return "pcm"; }).session(() => {});
	s.control({ op: "speech", mode: "auto", requestId: "start" });
	const items = ["The door code is 0429.", "Your one-time code is 123 456.", "Your login code is 12-34-56.",
		"Use 1 2 3 4 5 6.", "Enter １２–３４–５６", "Entry code =plum=", "code: 04 29", "Use 0 4 2 9", "Use 04-29",
		"0429 is the gate code.", "Use 04–29 to open the door.", "The keypad combination is 0429.",
		"0429 is the combination.", "４２９１\nwas the code.", "Use ٠٤−٢٩", "Enter 0‑429", "Use 042 9", "12·3·4", "Enter 04\u200b29"].map((text, i) => june(String(i + 1), text));
	for (const item of items) {
		assert.equal(spoken(item.text), "");
		s.observe(put(item));
	}
	s.observe({ type: "day", requestId: "old", date: "2025-01-01", today: false, items });
	for (const item of items) s.control({ op: "speech", mode: "manual", requestId: item.id, item: item.id });
	assert.deepEqual(calls, []);
	s.close();
});

test("expiry aborts only stale synthesis and drains fresh replies, even after a late result", async t => {
	t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
	const replies: Speech[] = [];
	let late!: (v: string) => void;
	let signal!: AbortSignal;
	let calls = 0;
	const s = speechHub(async (text, abort) => {
		if (++calls !== 5) return text;
		signal = abort;
		return new Promise<string>(resolve => { late = resolve; });
	}).session(collect(replies));
	s.control({ op: "speech", mode: "auto", requestId: "a" });
	s.observe(put(june("1", "Old words. ".repeat(240))));
	for (let i = 0; i < 4; i++) {
		await setImmediate();
		t.mock.timers.tick(20000);
		s.control({ op: "speech", mode: "ended", requestId: "done", ticket: replies.at(-1)!.ticket });
	}
	t.mock.timers.tick(9000);
	s.observe(put(june("2", "Fresh")));
	t.mock.timers.tick(2000);
	assert.equal(signal.aborted, true);
	late("stale");
	await setImmediate();
	assert.equal(replies.at(-1)?.pcm, "Fresh");
	assert.equal(replies.filter(r => r.state === "audio").length, 5);
	s.close();
});

test("automatic restore cannot steal an active listener", async () => {
	const hub = speechHub(async text => text);
	const a: Speech[] = [], b: Speech[] = [];
	const first = hub.session(collect(a)), second = hub.session(collect(b));
	first.control({ op: "speech", mode: "auto", requestId: "a" });
	second.control({ op: "speech", mode: "auto", requestId: "b", restore: true });
	second.observe(put(june("1")));
	first.observe(put(june("1")));
	await setImmediate();
	assert.equal(a.at(-1)?.pcm, "Morning");
	assert.ok(b.some(r => r.state === "quiet"));
	first.close();
	second.close();
});

test("spoken input changes only the model hint, text settles without a runner, older mirrors receive no speech", async t => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const faux = fauxProvider();
	let prompt = "";
	faux.setResponses([ctx => { prompt = JSON.stringify(ctx.messages); return fauxAssistantMessage("Morning."); }]);
	await openTestDaemon({ ...tmp, faux });
	const client = await Client.open(tmp.paths.socket), mirror = await Client.open(tmp.paths.socket);
	t.after(() => { client.close(); mirror.close(); });
	const replies: Reply[] = [], other: Reply[] = [];
	client.on(r => replies.push(r));
	mirror.on(r => other.push(r));
	for (const c of [client, mirror]) await c.request({ op: "attach", requestId: "a" });
	await client.request({ op: "speech", mode: "auto", requestId: "listen" });
	await client.request({ op: "submit", requestId: "say", text: "Hi", source: "tui", wait: true });
	await until(() => replies.some(r => r.type === "speech" && r.state === "unavailable"));
	assert.match(prompt, /spoken reply: keep it short and conversational, no lists/);
	assert.ok(replies.some(r => r.type === "settled" && r.text === "Morning."));
	assert.ok(!other.some(r => r.type === "speech"));
});
