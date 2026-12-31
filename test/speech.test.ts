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

test("filtered Automatic skips sensitive replies while explicit Play and read everything authorize them", () => {
	const calls: string[] = [];
	const s = speechHub(async text => { calls.push(text); return "pcm"; }).session(() => {});
	s.control({ op: "speech", mode: "auto", requestId: "start" });
	const items = ["The door code is 0429.", "Your one-time code is 123 456.", "Your login code is 12-34-56.",
		"Use 1 2 3 4 5 6.", "Enter １２–３４–５６", "Entry code =plum=", "code: 04 29", "Use 0 4 2 9", "Use 04-29",
		"0429 is the gate code.", "Use 04–29 to open the door.", "The keypad combination is 0429.",
		"Use 0429 to open the door.", "Enter 0429 to unlock the door.", "The door combo is 0429.",
		"٠٤٢٩ opens the gate.", "For entry use ０４２９.", "0429 is the combination.", "４２９１\nwas the code.", "Use ٠٤−٢٩", "Enter 0‑429", "Use 042 9", "12·3·4", "Enter 04\u200b29"].map((text, i) => june(String(i + 1), text));
	for (const item of items) {
		assert.equal(spoken(item.text), "");
		s.observe(put(item));
	}
	assert.deepEqual(calls, []);
	const history = items.map(item => ({ ...item, id: String(1000 + Number(item.id)) }));
	s.observe({ type: "day", requestId: "old", date: "2025-01-01", today: false, items: history });
	for (const item of history) s.control({ op: "speech", mode: "manual", requestId: item.id, item: item.id });
	const expected = items.map(item => spoken(item.text, false));
	assert.ok(expected.every(Boolean));
	assert.equal(expected[0], "The door code is 0429.");
	assert.deepEqual(calls.splice(0), expected);
	for (const item of items) {
		s.control({ op: "speech", mode: "auto", requestId: "replay" + item.id, item: item.id });
		s.observe(put(june(String(100 + Number(item.id)), item.text)));
	}
	assert.deepEqual(calls.splice(0), expected);
	for (const item of items) {
		s.control({ op: "speech", mode: "all", requestId: "all" + item.id });
		s.observe(put(june(String(200 + Number(item.id)), item.text)));
	}
	assert.deepEqual(calls, expected);
	s.close();
});

test("Play is one selection, switching policy cancels unfiltered work and never bypasses eligibility", async () => {
	const text = "The door code is 0429.";
	const calls: string[] = [], out: Speech[] = [];
	const signals: AbortSignal[] = [];
	const s = speechHub(async (words, signal) => {
		calls.push(words); signals.push(signal); return words;
	}).session(collect(out));
	s.observe(put(june("1", text), { ...june("2", text), private: true }, { ...june("3", text), streaming: true },
		{ ...june("4", text), error: "failed" }, june("5", "QUIET")));
	for (const item of ["2", "3", "4", "5", "missing"])
		s.control({ op: "speech", mode: "all", item, requestId: item });
	assert.deepEqual(calls, []);
	s.control({ op: "speech", mode: "auto", item: "1", requestId: "play" });
	await setImmediate();
	assert.equal(out.at(-1)?.pcm, text);
	s.control({ op: "speech", mode: "ended", ticket: out.at(-1)?.ticket, requestId: "end" });
	s.observe(put(june("6", text)));
	assert.deepEqual(calls, [text]);
	s.control({ op: "speech", mode: "all", requestId: "all" });
	s.observe(put(june("7", text), june("8", text)));
	s.control({ op: "speech", mode: "auto", requestId: "filtered" });
	assert.equal(signals.at(-1)?.aborted, true);
	s.observe(put(june("9", text), june("10", "Fresh")));
	await setImmediate();
	assert.deepEqual(calls, [text, text, "Fresh"]);
	assert.deepEqual(out.filter(r => r.state === "audio").map(r => r.pcm), [text, "Fresh"]);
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
	assert.equal(signal.aborted, false, "her last part ended at 80 s, so this one has until 170 s");
	t.mock.timers.tick(79000);
	assert.equal(signal.aborted, true);
	late("stale");
	await setImmediate();
	assert.equal(replies.at(-1)?.pcm, "Fresh");
	assert.equal(replies.filter(r => r.state === "audio").length, 5);
	s.close();
});

test("a long answer is read whole however long it takes, and the reply after it is not lost", async t => {
	t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
	const replies: Speech[] = [];
	const s = speechHub(async text => text).session(collect(replies));
	s.control({ op: "speech", mode: "auto", requestId: "a", local: true });
	const long = "One two three four. ".repeat(130).trim();
	s.observe(put(june("1", long)));
	s.observe(put(june("2", "Then this.")));
	const said = () => replies.filter(r => r.state === "text").map(r => r.text);
	for (let i = 0; i < 12; i++) {
		t.mock.timers.tick(17000);
		s.control({ op: "speech", mode: "ended", requestId: "done", ticket: replies.findLast(r => r.ticket)!.ticket });
	}
	assert.equal(said().slice(0, -1).join(" "), long);
	assert.equal(said().at(-1), "Then this.");
	assert.equal(replies.findLast(r => r.state !== "ack")!.state, "idle", "after 204 seconds");
	s.close();
});

test("automatic restore takes ownership from another device without replaying history", async () => {
	const hub = speechHub(async text => text);
	const a: Speech[] = [], b: Speech[] = [];
	const first = hub.session(collect(a), "desk"), second = hub.session(collect(b), "phone");
	first.observe(put(june("0", "Earlier")));
	second.observe(put(june("0", "Earlier")));
	first.control({ op: "speech", mode: "auto", requestId: "a" });
	second.control({ op: "speech", mode: "all", requestId: "b", item: "0", restore: true });
	assert.ok(a.some(r => r.state === "quiet"), "the previous device yields ownership");
	assert.ok(!b.some(r => r.state === "audio" || r.state === "loading"), "restore never replays an item");
	assert.ok(hub.listening("phone") && !hub.listening("desk"));
	second.observe(put(june("1")));
	first.observe(put(june("1")));
	await setImmediate();
	assert.equal(b.at(-1)?.pcm, "Morning");
	assert.ok(!a.some(r => r.state === "audio"));
	first.close();
	second.close();
});

test("a worker report that arrived with the app closed is spoken with cast, without disturbing the foreground owner", () => {
	const worker: ViewItem = { kind: "worker", id: "12#w0", text: "Fix landed.", title: "", signal: "LOOK", harness: "claude", clanker: "biggs" };
	const voices = (item: ViewItem) => item.kind === "worker" ? [item.clanker!, "default"] : undefined;
	const desk: Speech[] = [], phone: Speech[] = [];
	const hub = speechHub(async () => "AAAA", undefined, voices);
	const a = hub.session(collect(desk), "desk"), b = hub.session(collect(phone), "phone");
	for (const s of [a, b]) s.observe({ type: "view", reset: true, items: [worker, june("13", "Ready for review.")], earlier: false, state: {} as never });
	a.control({ op: "speech", mode: "auto", requestId: "desk" });
	b.control({ op: "speech", mode: "auto", requestId: "w", item: "12#w0", local: true, cast: true, arrived: true });
	assert.deepEqual([phone.at(-1)?.text, phone.at(-1)?.voices], ["Fix landed.", ["biggs", "default"]]);
	assert.ok(hub.listening("desk") && desk.every((r) => r.state !== "quiet"), "arrived playback does not steal foreground ownership");
	b.control({ op: "speech", mode: "ended", requestId: "e", ticket: phone.at(-1)!.ticket });
	b.control({ op: "speech", mode: "auto", requestId: "r", item: "13", local: true, cast: true, arrived: true });
	assert.equal(phone.at(-1)?.text, "Ready for review.");
	a.close(); b.close();
});

test("a reply that arrived with the app closed is said once, as its mode filters it, beside whoever listens", async () => {
	const desk: Speech[] = [], phone: Speech[] = [];
	const hub = speechHub(async () => "AAAA");
	const a = hub.session(collect(desk), "desk"), b = hub.session(collect(phone), "phone");
	const items = [june("1", "Morning"), june("2", "The door code is 0429"), june("3", "Later")];
	for (const s of [a, b]) s.observe({ type: "view", reset: true, items, earlier: false, state: {} as never });
	a.control({ op: "speech", mode: "auto", requestId: "desk" });
	b.control({ op: "speech", mode: "auto", requestId: "one", item: "1", local: true, arrived: true });
	assert.equal(phone.at(-1)?.text, "Morning");
	assert.ok(hub.listening("desk") && !hub.listening("phone") && desk.every((r) => r.state !== "quiet"), "the desk goes on listening");
	b.observe(put(june("4", "New")));
	b.control({ op: "speech", mode: "ended", requestId: "e", ticket: phone.at(-1)!.ticket });
	assert.equal(phone.filter((r) => r.state === "text").length, 1, "and nothing more is said unasked");
	b.control({ op: "speech", mode: "auto", requestId: "two", item: "2", local: true, arrived: true });
	assert.deepEqual([phone.at(-1)?.state, phone.at(-1)?.generation], ["idle", "two"], "a filtered reply is passed over, not failed");
	b.control({ op: "speech", mode: "all", requestId: "three", item: "2", local: true, arrived: true });
	assert.equal(phone.at(-1)?.text, "The door code is 0429");
	a.close(); b.close();
});

test("patter left out of automatic speech is still played by hand, and replies are read as before", async () => {
	const patter = (id: string, text: string) => ({ kind: "patter" as const, id, text });
	for (const mode of ["auto", "all"] as const) {
		const heard: Speech[] = [];
		const phone = speechHub(async () => "AAAA").session(collect(heard), "phone");
		const said = () => heard.filter((r) => r.state === "text").map((r) => r.text);
		const end = () => phone.control({ op: "speech", mode: "ended", requestId: "e", ticket: heard.findLast((r) => r.state === "text")!.ticket });
		const speech = { op: "speech", mode, local: true } as const;
		phone.control({ ...speech, requestId: "off", patter: false });
		phone.observe(put(patter("1", "Hm"), june("2", "Morning"), patter("3", "Still at it")));
		end();
		assert.deepEqual(said(), ["Morning"]);
		assert.equal(heard.at(-2)?.state, "idle", "nothing waits behind it");
		phone.control({ ...speech, requestId: "play", patter: false, item: "3" });
		assert.equal(said().at(-1), "Still at it", "Play reads it");
		end();
		phone.away(true); phone.away(false);
		phone.observe(put(patter("4", "Nearly"), june("5", "Done")));
		assert.deepEqual(said(), ["Morning", "Still at it", "Done"], "a screen that comes back keeps the choice");
		end();
		phone.control({ ...speech, requestId: "on", restore: true, patter: true });
		assert.equal(said().length, 3, "what was passed over is not caught up on");
		phone.observe(put(patter("6", "Ah")));
		assert.equal(said().at(-1), "Ah");
		end();
		phone.control({ ...speech, requestId: "unsaid" });
		phone.observe(put(patter("7", "Oh")));
		assert.equal(said().at(-1), "Oh", "a client that does not say hears it, as before");
		phone.close();
	}
});

test("a listener whose screen closed finishes speaking, takes nothing new, and listens again once back", async () => {
	const heard: Speech[] = [], other: Speech[] = [];
	const hub = speechHub(async () => "AAAA");
	const phone = hub.session(collect(heard), "phone"), sheet = hub.session(collect(other), "phone");
	const said = () => heard.filter((r) => r.state === "text").map((r) => r.text);
	const end = () => phone.control({ op: "speech", mode: "ended", requestId: "e", ticket: heard.findLast((r) => r.state === "text")!.ticket });
	phone.control({ op: "speech", mode: "auto", requestId: "p", local: true });
	phone.observe(put(june("1", "One"), june("2", "Two")));
	phone.away(true);
	assert.ok(!hub.listening("phone"));
	end();
	phone.observe(put(june("3", "Three")));
	end();
	assert.deepEqual(said(), ["One", "Two"], "what was queued is finished, and what came since is not");
	assert.equal(heard.at(-2)?.state, "idle");
	phone.away(false);
	phone.observe(put(june("4", "Four")));
	assert.equal(said().at(-1), "Four");
	phone.away(true);
	sheet.control({ op: "speech", mode: "auto", requestId: "s", restore: true, local: true });
	assert.ok(hub.listening("phone"), "another screen may listen meanwhile");
	phone.away(false);
	assert.equal(heard.at(-1)?.state, "quiet", "and the one that left gives way to it");
	phone.close(); sheet.close();
});

test("the phone's newest screen listens while the one before finishes, and another device opening takes over", async () => {
	const one: Speech[] = [], two: Speech[] = [];
	const hub = speechHub(async () => "AAAA");
	const first = hub.session(collect(one), "phone"), second = hub.session(collect(two), "phone"), desk = hub.session(() => {}, "desk");
	const restore = { op: "speech", mode: "auto", restore: true, local: true } as const;
	first.control({ ...restore, requestId: "1" }, true);
	first.observe(put(june("1", "One")));
	second.control({ ...restore, requestId: "2" }, true);
	assert.ok(one.every((r) => r.state !== "quiet"), "the first is not cut off");
	first.away(true);
	first.close();
	second.observe(put(june("2", "Two")));
	assert.equal(two.at(-1)?.text, "Two");
	desk.control({ ...restore, requestId: "3" });
	assert.ok(hub.listening("desk") && !hub.listening("phone"));
	assert.equal(two.at(-1)?.state, "quiet");
	second.close(); desk.close();
});

test("a device with its own voice gets June's words, one part at a time, and never kit's audio", async t => {
	t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
	const rendered: string[] = [];
	const hub = speechHub(async text => { rendered.push(text); return "AAAA"; });
	const a: Speech[] = [], b: Speech[] = [];
	const heard = (list: Speech[]) => (r: Reply) => { if (r.type === "speech" && r.state !== "ack") list.push(r); };
	const desk = hub.session(heard(a), "cog"), phone = hub.session(heard(b), "gem");
	desk.control({ op: "speech", mode: "auto", requestId: "a", local: true });
	const long = "One two three four. ".repeat(16).trim();
	const items = [june("1", "The door code is 0429."), { ...june("2"), private: true as const }, june("3", "See [[file:/home/alex/x.org][the plan]]."), june("4", long)];
	desk.observe(put(...items));
	phone.observe(put(...items));
	assert.deepEqual(a.slice(-2).map(r => [r.state, r.text, r.item]), [["loading", undefined, "3"], ["text", "See the plan.", undefined]]);
	const first = a.at(-1)!.ticket;
	// Kit's runner has nothing to do with a voice on the device itself.
	hub.offline();
	assert.equal(a.at(-1)!.state, "text");
	desk.control({ op: "speech", mode: "ended", requestId: "x", ticket: "stale" });
	assert.equal(a.at(-1)!.ticket, first);
	desk.control({ op: "speech", mode: "ended", requestId: "x", ticket: first });
	const words = [a.at(-1)!.text];
	desk.control({ op: "speech", mode: "ended", requestId: "y", ticket: a.at(-1)!.ticket });
	words.push(a.at(-1)!.text);
	assert.equal(words.join(" "), long);
	// A part that is never reported as played ends the run, as kit's audio does.
	t.mock.timers.tick(36000);
	assert.equal(a.at(-1)!.state, "unavailable");
	desk.control({ op: "speech", mode: "manual", requestId: "p", item: "1", local: true });
	assert.equal(a.at(-1)!.text, "The door code is 0429.", "Play authorizes the reply on this voice too");
	phone.control({ op: "speech", mode: "manual", requestId: "b", item: "3" });
	assert.equal(a.at(-1)!.state, "quiet", "another listener takes over");
	await setImmediate();
	assert.equal(b.at(-1)!.pcm, "AAAA");
	// The same connection back on kit's voice, as a client that has never heard of local speech.
	desk.control({ op: "speech", mode: "manual", requestId: "k", item: "3" });
	await setImmediate();
	assert.equal(a.at(-1)!.pcm, "AAAA");
	assert.deepEqual(rendered, ["See the plan.", "See the plan."]);
	assert.ok(!a.some(r => r.pcm && r.text) && !b.some(r => r.text));
	desk.close();
	phone.close();
});

test("pause holds only its ticket, resume keeps the queue and restores the playback deadline", t => {
	t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
	const out: Speech[] = [];
	const s = speechHub(async () => "unused").session(collect(out));
	s.control({ op: "speech", mode: "auto", local: true, requestId: "a" });
	s.observe(put(june("1"), june("2")));
	const first = out.at(-1)!;
	assert.ok(first.pausable);
	s.control({ op: "speech", mode: "pause", ticket: first.ticket, requestId: "p" });
	s.control({ op: "speech", mode: "resume", ticket: "old", requestId: "r" });
	t.mock.timers.tick(60000);
	assert.equal(out.at(-1)?.state, "ack");
	s.control({ op: "speech", mode: "resume", ticket: first.ticket, requestId: "again" });
	s.control({ op: "speech", mode: "ended", ticket: first.ticket, requestId: "end" });
	assert.deepEqual(out.filter(r => r.state === "loading").map(r => r.item), ["1", "2"]);
	const second = out.at(-1)!.ticket;
	s.control({ op: "speech", mode: "pause", ticket: second, requestId: "p2" });
	s.control({ op: "speech", mode: "resume", ticket: second, requestId: "r2" });
	t.mock.timers.tick(36000);
	assert.equal(out.at(-1)?.state, "unavailable");
	s.close();
});

test("an agent's reply is read whole on request, in its clanker's voice, with June's next reply after it", () => {
	const voices = (item: ViewItem) => item.kind === "worker" ? [item.clanker ?? item.harness, "default"] : undefined;
	const text = Array.from({ length: 200 }, (_, i) => `Step ${i} is **done** and checked.`).join(" ");
	const run = (more: object, words: object = { text, harness: "claude", clanker: "biggs" }) => {
		const out: Speech[] = [];
		const s = speechHub(async () => "AAAA", undefined, voices).session(collect(out));
		s.control({ op: "speech", mode: "auto", requestId: "r", item: "said:kit/t1", read: words as never, local: true, cast: true, ...more });
		const at = () => out.findLast(r => r.state !== "ack")!;
		return { s, at, next: () => {
			const last = at();
			if (last.state !== "text") return undefined;
			s.control({ op: "speech", mode: "ended", requestId: "e", ticket: last.ticket });
			return last;
		} };
	};
	const { at, s, next } = run({});
	s.observe(put(june("5", "All of it landed.")));
	const said: Speech[] = [];
	for (let part; (part = next());) said.push(part);
	assert.equal(at().state, "idle");
	assert.equal(said.slice(0, -1).map(p => p.text).join(" "), text.replaceAll("**", ""), "all of it, in order");
	assert.ok(said.length > 13 && said.every(p => p.text!.length <= 240 && p.text!.endsWith(".")), "in whole sentences");
	assert.ok(said.slice(0, -1).every(p => p.voices!.join() === "biggs,default"));
	assert.deepEqual([said.at(-1)!.text, said.at(-1)!.voices], ["All of it landed.", undefined], "June in her own voice");

	assert.deepEqual(run({}, { text: "Fine.", harness: "codex" }).at().voices, ["codex", "default"], "a session of no clanker's");
	assert.equal(run({ cast: undefined }).at().state, "unavailable", "June never says it for them");
	s.control({ op: "speech", mode: "manual", requestId: "again", item: "said:kit/t1", local: true, cast: true });
	assert.equal(at().state, "unavailable", "nothing is kept once something else is asked for");
});

test("clankers read their own reports, in turn before June's answer, only where a device can speak as them", () => {
	const worker = (id: string, text: string, clanker = "ada"): ViewItem => ({ kind: "worker", id, text, title: "", signal: "DONE", harness: "claude", clanker });
	const mine: ViewItem = { kind: "user", id: "20", source: "gui", text: "My words" };
	const voices = (item: ViewItem) => item.kind === "worker" ? (item.clanker === "mute" ? [] : [item.clanker!, "default"]) : item.kind === "user" ? ["me"] : undefined;
	const news = put({ kind: "user", id: "12", source: "follow", text: "[follow]", private: true }, worker("12#w0", "First."), worker("12#w1", "Second.", "bo"), worker("12#w2", "Unheard.", "mute"), june("13", "Good."));
	const run = (more: object) => {
		const out: Speech[] = [];
		const s = speechHub(async () => "AAAA", undefined, voices).session(collect(out));
		s.control({ op: "speech", mode: "auto", requestId: "a", local: true, ...more });
		return { out, s, said: () => {
			for (let last; (last = out.findLast(r => r.state !== "ack")!)?.state === "text";) s.control({ op: "speech", mode: "ended", requestId: "e", ticket: last.ticket });
			return out.splice(0).filter(r => r.state === "text").map(r => [r.text, ...(r.voices ?? [])]);
		} };
	};
	const able = run({ cast: true });
	able.s.observe(news);
	assert.deepEqual(able.said(), [["First.", "ada", "default"], ["Second.", "bo", "default"], ["Good."]]);
	able.s.observe(news);
	assert.deepEqual(able.said(), [], "heard once");
	able.s.observe(put(mine, worker("21#w0", "The door code is 0429.")));
	assert.deepEqual(able.said(), [], "the user's own words, and what the filter holds back, are never read unasked");
	able.s.control({ op: "speech", mode: "auto", requestId: "b", local: true, cast: true, item: "20" });
	assert.deepEqual(able.said(), [["My words", "me"]]);
	able.s.control({ op: "speech", mode: "manual", requestId: "c", local: true, cast: true, item: "12#w1" });
	assert.deepEqual(able.said(), [["Second.", "bo", "default"]]);
	able.s.control({ op: "speech", mode: "manual", requestId: "d", local: true, cast: true, item: "12#w2" });
	assert.equal(able.out.at(-1)!.state, "unavailable");
	able.s.close();

	for (const older of [run({}), run({ local: false, cast: true })]) {
		older.s.observe(news);
		assert.deepEqual(older.out.filter(r => r.state === "loading").map(r => r.item), ["13"], "June never says a clanker's words");
		older.s.control({ op: "speech", mode: "manual", requestId: "p", local: true, item: "12#w0" });
		assert.equal(older.out.at(-1)!.state, "unavailable");
		older.s.close();
	}
});

// Last: a real timer its daemon leaves could not be cancelled once another test has replaced the clock, and would hold the
// file open for a minute.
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

test("the living comic asks for lines in order, hears the next ahead, and is read nothing unasked", () => {
	const voices = (item: ViewItem) => item.kind === "worker" ? ["ada"] : item.kind === "user" ? ["me"] : undefined;
	const hub = speechHub(async () => "AAAA", words => words.replaceAll("Pax", "Pacs"), voices);
	const out: Speech[] = [], s = hub.session(collect(out), "desk");
	const parts = [{ text: "Here it is." }, { text: "ls", artifact: true, language: "sh" }, { text: "Pax ran it." }];
	const long = "One two three four five six. ".repeat(12).trim();
	s.observe(put({ kind: "user", id: "1", source: "gui", text: "Show me" }, { ...june("2", "Here it is.\n\nPax ran it."), parts } as ViewItem, { kind: "worker", id: "3#w0", text: "Done.", title: "", signal: "DONE", harness: "claude", clanker: "ada" }, june("4", long), june("5", "The door code is 0429.")));
	const ask = (items: string[], more: object = {}) => {
		out.length = 0;
		s.control({ op: "speech", mode: "auto", requestId: "r", local: true, cast: true, own: true, items, ...more });
		const said = out.find(r => r.said)!.said, heard = [];
		for (let last; (last = out.findLast(r => r.state !== "ack")!)?.state === "text";) { heard.push(last); s.control({ op: "speech", mode: "ended", requestId: "e", ticket: last.ticket }); }
		return { said, heard };
	};
	const { said, heard } = ask(["1", "2", "2#1", "2#2", "3#w0", "9", "2#7"]);
	assert.deepEqual(said, ["1", "2", "2#1", "2#2", "3#w0"]);
	assert.deepEqual(heard.map(r => [r.text, r.shown, r.voices?.[0], r.next?.text, r.next?.voices?.[0]]), [
		["Show me", undefined, "me", "Here it is.", undefined], ["Here it is.", undefined, undefined, "There's code on screen.", undefined],
		["There's code on screen.", undefined, undefined, "Pacs ran it.", undefined], ["Pacs ran it.", "Pax ran it.", undefined, "Done.", "ada"], ["Done.", undefined, "ada", undefined, undefined],
	]);
	// A long line comes in parts of whole sentences.
	const run = ask(["4"]).heard;
	assert.equal(run.map(r => r.text).join(" "), long);
	assert.ok(run.length === 2 && run.every(r => r.text!.endsWith(".") && r.text!.length <= 240));
	assert.deepEqual(run.map(r => r.more), [true, undefined]);
	// News keeps the filter; asking for it by hand does not. Either way it still listens.
	assert.deepEqual([ask(["5"], { arrived: true }).said, ask(["5"]).said], [[], ["5"]]);
	assert.ok(s.listening() && hub.listening("desk"));
	const quiet = out.length;
	s.observe(put(june("6")));
	assert.equal(out.length, quiet, "what arrives is its to ask for");
	s.control({ op: "speech", mode: "own", requestId: "o", own: false });
	s.observe(put(june("7")));
	assert.equal(out.at(-1)!.text, "Morning");
	s.close();
});

test("Radio June is heard on one device without taking June's voice from another", () => {
	const hub = speechHub(async () => "AAAA"), out: Speech[] = [], app: Speech[] = [];
	const phone = hub.session(collect(app), "phone"), player = hub.session(collect(out), "phone");
	const line = (id: string) => ({ kind: "assistant" as const, id, text: `Story ${id}.`, radio: { story: 1, kind: "recap" as const, title: "", facts: [] } });
	phone.observe(put(june("1", "The kettle is on.")));
	phone.control({ op: "speech", mode: "auto", requestId: "a", local: true });
	player.observe({ type: "radio", on: true, mine: true, paused: false, items: [], next: [line("r1"), line("r2")] } as unknown as Reply);
	player.observe(put(june("1", "The kettle is on.")));
	player.control({ op: "speech", mode: "manual", requestId: "b", local: true, items: ["r1", "r2"] });
	assert.deepEqual([out.at(-1)!.text, phone.listening(), hub.listening("phone")], ["Story r1.", true, true]);
	phone.observe(put(june("1", "The kettle is on."), june("2", "Tea is ready.")));
	assert.equal(app.at(-1)!.text, "Tea is ready.", "and her next reply is said where it was to be");
	player.control({ op: "speech", mode: "manual", requestId: "c", local: true, items: ["2"] });
	assert.equal(phone.listening(), false, "a line of the chat takes it, as ever");
});

test("foreground app catch-up plays deferred replies in order, keeps ownership, and filters sensitive text", () => {
	const out: Speech[] = [];
	const hub = speechHub(async () => "AAAA");
	const phone = hub.session(collect(out), "phone");
	const items = [june("1", "The door code is 0429."), june("2", "Muse CLI is one route."), june("3", "And Muse Chat MCP.")];
	phone.observe({ type: "view", reset: true, items, earlier: false, state: {} as never });
	// Foreground app (app = true) resumes deferred items after recording on Filtered mode.
	phone.control({ op: "speech", mode: "auto", requestId: "r1", local: true, arrived: true, items: ["1", "2", "3"] }, true);
	assert.ok(hub.listening("phone"), "foreground app keeps automatic ownership");
	// A fresh reply arriving mid-catch-up queues behind the deferred batch in order.
	phone.observe(put(june("4", "Sent Pax to fix the top bar.")));
	const said: string[] = [];
	for (let last = out.findLast(r => r.state !== "ack"); last?.state === "text"; last = out.findLast(r => r.state !== "ack")) {
		said.push(last.text!);
		phone.control({ op: "speech", mode: "ended", requestId: "e" + said.length, ticket: last.ticket }, true);
	}
	assert.deepEqual(said, ["Muse CLI is one route.", "And Muse Chat MCP.", "Sent Pax to fix the top bar."]);
	// If every deferred item is sensitive on Filtered mode, it settles to idle (not unavailable).
	phone.control({ op: "speech", mode: "auto", requestId: "r2", local: true, arrived: true, items: ["1"] }, true);
	assert.equal(out.findLast(r => r.state !== "ack")?.state, "idle");
	phone.close();
});
