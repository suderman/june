import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { listener, output, type Sound } from "../src/listen.ts";
import { pocketVoice } from "../src/pocket.ts";
import type { Reply, Request } from "../src/protocol.ts";
import { tempDir, until } from "./helpers.ts";

function headset(name: string, serial: string, address: string) {
	return { name, description: "Headphones", properties: { "object.serial": serial, "api.bluez5.address": address } };
}
const first = headset("a", "81", "AA:11:22:33:44:55");
const second = headset("b", "82", "AA:11:22:33:44:56");

/** The fake `pactl subscribe`. Like the real one it misses a change made before it watches, so it says once it does. */
const watching = `{
			let seen = route();
			fs.appendFileSync(file + "watching", ".");
			setInterval(() => { const now = route(); if (now && now !== seen) { seen = now; console.log("Event 'change' on server"); } }, 10);
		}`;
/** Start LISTENER, and wait until its subscription in DIR sees changes. */
async function watched(listener: { start(): void }, dir: string) {
	const count = () => { try { return readFileSync(join(dir, "watching"), "utf8").length; } catch { return 0; } };
	const before = count();
	listener.start();
	await until(() => count() > before);
}

test("private keys distinguish machine, Bluetooth identity and port, never guessing from names", () => {
	const key = output([first], "a", "one")!.key;
	assert.match(key, /^[0-9a-f]{64}$/);
	assert.notEqual(key, output([first], "a", "two")!.key);
	assert.notEqual(key, output([second], "b", "one")!.key);
	assert.equal(key, output([{ ...first, description: "Renamed" }], "a", "one")!.key);
	assert.equal(output([first, { ...first, name: "other" }], "a", "one")!.key, "");
	assert.equal(output([headset("a", "12", "")], "a", "one")!.key, "");
	const wired = { name: "usb", description: "Desk", active_port: "phones",
		properties: { "device.api": "alsa", "device.bus": "pci", "device.serial": "unique", "object.serial": "123" } };
	assert.notEqual(output([wired], "usb", "one")!.key, output([{ ...wired, active_port: "speaker" }], "usb", "one")!.key);
});

test("placeholder addresses and successive unidentifiable USB devices stay Manual", () => {
	for (const addr of ["00:00:00:00:00:00", "02:00:00:00:00:00", "FF:FF:FF:FF:FF:FF", "ff:ff:ff:ff:ff:ff", "masked"])
		assert.equal(output([headset("a", "12", addr)], "a", "one")!.key, "");
	const usb = (port: number, serial = "Generic_USB_Audio") => ({
		name: "desk", description: "Twin", active_port: "speaker",
		properties: { "device.bus": "usb", "device.api": "alsa", "device.bus_path": "usb-" + port,
			"object.serial": String(90 + port), "device.serial": serial, "device.profile.name": "analog",
			"sysfs.path": "/devices/usb1/1-" + port + "/1-" + port + ":1.0/sound/card0" },
	});
	const removable = (path: string) => path.endsWith("/removable") ? "removable" : "";
	for (const port of [1, 2]) assert.equal(output([usb(port)], "desk", "one", removable)!.key, "");
	const fixed = (port: number) => output([usb(port)], "desk", "one", () => "fixed")!.key;
	assert.ok(fixed(1));
	assert.notEqual(fixed(1), fixed(2));
	const stable = (port: number) => output([usb(port, "Generic_USB_Audio_S4123")], "desk", "one",
		path => path.endsWith("/serial") ? "S4123" : "removable")!.key;
	assert.ok(stable(1));
	assert.equal(stable(1), stable(2));
});

test("the shared Linux listener flushes on switch during synthesis or audio, reconnect restores only the selected output", async t => {
	const tmp = await tempDir();
	const path = process.env.PATH, home = process.env.HOME;
	process.env.HOME = tmp.dir;
	process.env.PATH = tmp.dir;
	t.after(() => { process.env.PATH = path; process.env.HOME = home; return tmp.cleanup(); });
	const file = (name: string) => join(tmp.dir, name);
	const script = (name: string, body: string) => writeFileSync(file(name),
		`#!${process.execPath}\nconst fs = require("node:fs"), file = process.env.HOME + "/";\n${body}`, { mode: 0o700 });
	script("pactl", `
		const route = () => fs.readFileSync(file + "route", "utf8");
		if (process.argv[2] === "subscribe") ${watching}
		else if (process.argv[2] === "get-default-sink") console.log(route());
		else console.log(JSON.stringify(${JSON.stringify([first, second])}));`);
	script("pw-play", `
		process.stdin.resume();
		fs.writeFileSync(file + "played", JSON.stringify({ pid: process.pid, args: process.argv.slice(2) }));
		setInterval(() => {}, 1000);`);
	const select = (name: string) => writeFileSync(file("route"), name);
	select("a");
	const sent: Extract<Request, { op: "speech" }>[] = [];
	let state = { version: "", ready: false, mode: "", playing: "" };
	const local = listener("terminal", r => sent.push(r), s => { state = s; }, "machine");
	try {
		await watched(local, tmp.dir);
		await until(() => state.ready);
		assert.equal(state.mode, "manual");
		await local.action("auto");
		const generation = sent.at(-1)!.requestId;
		await local.receive({ type: "speech", generation, state: "loading", item: "1" });
		select("b");
		await until(() => state.ready && state.mode === "manual");
		await local.receive({ type: "speech", generation, state: "audio", ticket: "old", pcm: "AAAA" });
		assert.ok(!existsSync(file("played")));
		assert.equal(sent.at(-1)?.mode, "quiet");
		select("a");
		await until(() => state.mode === "auto");
		assert.equal(sent.at(-1)?.restore, true);
		assert.equal(sent.at(-1)?.item, undefined);
		const fresh = sent.at(-1)!.requestId;
		await local.receive({ type: "speech", generation: fresh, state: "loading", item: "2" });
		await local.receive({ type: "speech", generation: fresh, state: "audio", ticket: "fresh", pausable: true, pcm: "AAAA" });
		await until(() => existsSync(file("played")));
		const played = JSON.parse(readFileSync(file("played"), "utf8"));
		assert.deepEqual(played.args.slice(0, 2), ["--target", "81"]);
		assert.match(played.args[3], /dont-fallback = true/);
		const stopped = () => /^State:\s+T/m.test(readFileSync("/proc/" + played.pid + "/status", "utf8"));
		await local.action("pause", "2", state.version, "fresh");
		await until(stopped);
		await local.action("resume", "1", state.version, "fresh");
		await local.action("resume", "2", state.version, "old");
		assert.ok(stopped());
		await local.action("resume", "2", state.version, "fresh");
		await until(() => !stopped());
		await local.action("pause", "2", state.version, "fresh");
		await until(stopped);
		assert.deepEqual(sent.slice(-3).map(r => r.mode), ["pause", "resume", "pause"]);
		select("gone");
		await until(() => !state.ready && !existsSync("/proc/" + played.pid));
		assert.equal(state.playing, "");
		assert.ok(!sent.some(r => r.mode === "ended"));
		local.stop();
		select("a");
		await watched(local, tmp.dir);
		await until(() => state.mode === "auto");
		const pref = file(".local/state/june/automatic/" + output([first, second], "a", "machine/terminal")!.key);
		local.stop();
		writeFileSync(pref, "");
		await watched(local, tmp.dir);
		await until(() => state.mode === "auto");
		const previous = state.version;
		await local.action("all");
		assert.equal(state.mode, "all");
		const stale = sent.at(-1)!.requestId;
		await local.receive({ type: "speech", generation: stale, state: "loading", item: "17" });
		await local.action("auto");
		await local.receive({ type: "speech", generation: stale, state: "audio", ticket: "old", pcm: "AAAA" });
		assert.equal(state.playing, "");
		assert.equal(readFileSync(pref, "utf8"), "auto");
		await local.action("all");
		select("b");
		await until(() => state.ready && state.mode === "manual");
		await local.action("all", undefined, previous);
		assert.equal(state.mode, "manual");
		await local.action("auto");
		select("a");
		await until(() => state.mode === "all");
		local.stop();
		await watched(local, tmp.dir);
		await until(() => state.mode === "all");
		assert.equal(sent.at(-1)?.restore, true);
		assert.equal(sent.at(-1)?.item, undefined);
		await local.action("manual");
		select("b");
		await until(() => state.mode === "auto");
		await local.action("manual");
		assert.deepEqual(readdirSync(file(".local/state/june/automatic")), []);
		await local.action("play", "3");
		assert.equal(sent.at(-1)?.item, "3");
		local.stop();
		assert.equal(sent.at(-1)?.mode, "quiet");
	} finally { local.stop(); }
});

test("the desktop's own voice streams into the pinned player, and stops with focus, route, mode or failure", async t => {
	const tmp = await tempDir();
	const path = process.env.PATH, home = process.env.HOME;
	process.env.HOME = tmp.dir;
	process.env.PATH = tmp.dir;
	t.after(() => { process.env.PATH = path; process.env.HOME = home; return tmp.cleanup(); });
	const file = (name: string) => join(tmp.dir, name);
	const read = (name: string) => { try { return readFileSync(file(name), "utf8"); } catch { return ""; } };
	const script = (name: string, body: string) => writeFileSync(file(name),
		`#!${process.execPath}\nconst fs = require("node:fs"), file = process.env.HOME + "/";\n${body}`, { mode: 0o700 });
	script("pactl", `
		const route = () => fs.readFileSync(file + "route", "utf8");
		if (process.argv[2] === "subscribe") ${watching}
		else if (process.argv[2] === "get-default-sink") console.log(route());
		else console.log(JSON.stringify(${JSON.stringify([first, second])}));`);
	// Drains 300 ms after its input ends.
	script("pw-play", `
		fs.appendFileSync(file + "players", process.pid + " " + process.argv[3] + "\\n");
		process.stdin.on("data", d => fs.appendFileSync(file + "heard", d));
		process.stdin.on("end", () => setTimeout(() => { fs.writeFileSync(file + "drained", "yes"); process.exit(); }, 300));`);
	// Each word of a request is one piece. "wait" holds the rest back, "stale" answers for another request.
	script("pocket-worker", `
		fs.appendFileSync(file + "workers", process.pid + " " + process.argv[2] + "\\n");
		const send = (id, body, length = body.length) => { const h = Buffer.alloc(8); h.writeUInt32LE(id); h.writeInt32LE(length, 4); process.stdout.write(Buffer.concat([h, Buffer.from(body)])); };
		const old = fs.existsSync(file + "old");
		if (!old) send(0xffffffff, "");
		require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
			const { id, as, text = as?.text } = JSON.parse(line);
			fs.appendFileSync(file + "asked", (text ?? "cancel") + "\\n");
			if (as && old) return;
			if (as) fs.appendFileSync(file + "as", (as.pcm ?? as.voice.slice(-68)) + "\\n");
			for (const word of text ? text.split(" ") : []) {
				if (word === "wait") return;
				if (word === "crash") process.exit(1);
				if (word === "fail") return send(id, "", -1);
				send(word === "stale" ? id - 1 : id, word);
			}
			if (text) send(id, "");
		}).on("close", () => process.exit());`);
	const config = file("pocket.json");
	writeFileSync(config, JSON.stringify({ worker: file("pocket-worker") }));
	const select = (name: string) => writeFileSync(file("route"), name);
	select("a");
	const sent: Extract<Request, { op: "speech" }>[] = [];
	let state = { version: "", ready: false, mode: "", playing: "", state: "", engine: "", local: false };
	const make = () => listener("desktop", r => sent.push(r), s => { state = s; }, "machine", pocketVoice(config, { stallMs: 500, doubtMs: 200 }));
	let voice = make();
	t.after(() => voice.close());
	const alive = (list: string) => read(list).split("\n").filter(l => l && existsSync("/proc/" + l.split(" ")[0])).length;
	async function play(text: string) {
		await voice.action("play", "7");
		const generation = sent.at(-1)!.requestId;
		await voice.receive({ type: "speech", generation, state: "loading", item: "7" });
		await voice.receive({ type: "speech", generation, state: "text", ticket: text, pausable: true, text });
		return generation;
	}
	const ended = () => sent.filter(r => r.mode === "ended").map(r => r.ticket);

	await watched(voice, tmp.dir);
	await until(() => state.ready);
	assert.deepEqual([state.engine, state.local], ["kit", true]);
	await voice.action("play", "7");
	assert.equal(sent.at(-1)!.local, undefined);
	await voice.receive({ type: "speech", generation: sent.at(-1)!.requestId, state: "text", ticket: "no", text: "words" });
	assert.equal(read("workers"), "", "kit's voice never starts the local one");

	// An agent's reply is the one thing it says there: only this computer's own voice has a clanker's.
	await voice.action("play", "said:kit/t1");
	assert.deepEqual([sent.at(-1)!.item, sent.at(-1)!.local, sent.at(-1)!.cast], ["said:kit/t1", true, true]);
	await voice.action("stop");
	assert.equal(sent.at(-1)!.local, undefined);

	await voice.action("auto");
	await voice.action("pocket");
	assert.deepEqual([state.engine, state.mode, sent.at(-1)!.mode, sent.at(-1)!.local, sent.at(-1)!.item], ["pocket", "auto", "auto", true, undefined]);
	await play("one two stale three");
	await until(() => read("heard") === "onetwothree");
	assert.deepEqual([ended(), state.state], [[], "audio"], "made is not played");
	await until(() => ended().length === 1);
	assert.equal(read("drained"), "yes");
	assert.match(read("players"), /^\d+ 81\n$/);

	// Pieces are heard while the rest is still being made. Losing focus silences them and keeps the voice loaded.
	await play("four wait");
	await until(() => read("heard").endsWith("four"));
	await voice.action("pause", "7", state.version, "four wait");
	assert.equal(state.state, "paused");
	voice.stop();
	assert.equal(sent.at(-1)!.mode, "quiet");
	await until(() => !alive("players") && read("asked").endsWith("four wait\ncancel\n"));
	await watched(voice, tmp.dir);
	await until(() => state.ready);
	assert.equal(alive("workers"), 1);
	assert.equal(read("workers").split("\n").length, 2, "the same worker as before");

	// A new output ends the reply and does not carry it over.
	await play("five wait");
	await until(() => read("heard").endsWith("five"));
	select("b");
	await until(() => state.ready && state.mode === "manual" && !alive("players"));
	select("a");
	await until(() => state.mode === "auto");
	assert.deepEqual([sent.at(-1)!.restore, sent.at(-1)!.local, sent.at(-1)!.item], [true, true, undefined]);

	// Someone else speaks with the first of their recordings that is here. With none here nobody does, June least of all.
	const [here, away] = ["b", "c"].map(c => c.repeat(64)) as [string, string];
	mkdirSync(file("voice/held"), { recursive: true });
	writeFileSync(file(`voice/held/${here}.wav`), "");
	await voice.action("auto");
	const current = sent.at(-1)!.requestId;
	const speakAs = async (ticket: string, voices: string[], generation = current) => {
		await voice.receive({ type: "speech", generation, state: "loading", item: "7" });
		await voice.receive({ type: "speech", generation, state: "text", ticket, text: ticket, voices });
	};
	const before = read("asked");
	await speakAs("none", [away]);
	assert.deepEqual([read("asked"), ended().at(-1), String(state.state)], [before, "none", "loading"], "passed over, and what follows still comes");
	await speakAs("mine", [away, here]);
	await until(() => ended().at(-1) === "mine");
	assert.equal(read("as"), `${here}.wav\n`);
	assert.equal(String(await voice.sample({ text: "theirs", voices: [away, here] })), "theirs");
	assert.equal(await voice.sample({ text: "sample", voices: [away] }), undefined);
	assert.equal(String(await voice.sample({ text: "a sample", pcm: "AAAA" })), "asample");
	assert.equal(read("as"), `${here}.wav\n${here}.wav\nAAAA\n`);
	const cut = voice.sample({ text: "cut wait", pcm: "BBBB" });
	await until(() => read("asked").endsWith("cut wait\n"));
	await voice.action("stop");
	assert.equal(await cut, undefined, "June speaking, or the window going, ends a sample");
	assert.equal(await voice.sample({ text: "bad fail", pcm: "CCCC" }), undefined);
	// One that takes another's place is ended in its turn.
	const [replaced, next] = [voice.sample({ text: "x wait", pcm: "DDDD" }), voice.sample({ text: "y wait", pcm: "EEEE" })];
	assert.equal(await replaced, undefined);
	await voice.action("stop");
	assert.equal(await next, undefined);
	// A clanker's voice that fails, before its first piece or after, is passed over: June's reply behind it still comes.
	for (const text of ["fail", "some fail"]) {
		await voice.action("auto");
		await speakAs(text, [here], sent.at(-1)!.requestId);
		await until(() => ended().at(-1) === text);
		assert.deepEqual([state.mode, state.state === "unavailable" as string], ["auto", false], text);
	}
	// So does a worker from before there were other voices, which stays for June's own words.
	const count = () => read("workers").split("\n").length;
	writeFileSync(file("old"), "");
	voice.close();
	voice = make();
	await watched(voice, tmp.dir);
	await until(() => state.mode === "auto" && alive("workers") === 1);
	const workers = count(), auto = sent.at(-1)!.requestId;
	for (const text of ["unknown", "again"]) {
		await speakAs(text, [here], auto);
		await until(() => ended().at(-1) === text);
	}
	await voice.receive({ type: "speech", generation: auto, state: "loading", item: "8" });
	await voice.receive({ type: "speech", generation: auto, state: "text", ticket: "hers", text: "hers" });
	await until(() => ended().at(-1) === "hers");
	assert.equal(count(), workers, "the same worker all along");
	unlinkSync(file("old"));

	const heard = ended().length;
	// Failures stay on this voice, in this mode: a reported one, a crash, a stall, a voice that says nothing, and kit's audio.
	for (const text of ["six fail", "crash", "seven wait", "stale"]) {
		await play(text);
		await until(() => state.state === "unavailable");
		assert.deepEqual([state.mode, state.engine, state.playing, sent.at(-1)!.restore, sent.at(-1)!.item], ["auto", "pocket", "", true, undefined], text);
	}
	await voice.action("play", "7");
	const generation = sent.at(-1)!.requestId, players = read("players");
	await voice.receive({ type: "speech", generation, state: "loading", item: "7" });
	await voice.receive({ type: "speech", generation, state: "audio", ticket: "kit", pcm: "AAAA" });
	assert.equal(state.state, "unavailable");
	assert.equal(read("players"), players);
	assert.equal(ended().length, heard, "none of those counts as heard");

	// The living comic: lines in turn, each held until it is let go, the next made meanwhile, and what is heard of them told.
	voice.close();
	const told: Sound[] = [];
	voice = listener("desktop", r => sent.push(r), s => { state = s; }, "machine", pocketVoice(config, { stallMs: 500, doubtMs: 200 }), s => told.push(s));
	voice.stage(true, true);
	await watched(voice, tmp.dir);
	await until(() => state.ready && state.mode === "auto");
	assert.equal(sent.at(-1)!.own, true);
	writeFileSync(file("asked"), "");
	writeFileSync(file("heard"), "");
	await voice.say(["1", "2"], true, 5);
	const asked = sent.at(-1)!;
	assert.deepEqual([asked.mode, asked.items, asked.arrived, asked.local, asked.own], ["auto", ["1", "2"], true, true, true]);
	const hear = (more: object) => voice.receive({ type: "speech", generation: asked.requestId, ...more } as Reply);
	await hear({ state: "ack", said: ["1", "2"] });
	await hear({ state: "loading", item: "1" });
	await hear({ state: "text", ticket: "t1", text: "mine now", shown: "Mine now", voices: [here], next: { text: "hers" } });
	await until(() => read("asked") === "mine now\nhers\n");
	assert.equal(read("heard"), "", "made, and held");
	voice.go("1");
	await until(() => ended().at(-1) === "t1");
	assert.equal(read("heard"), "minenow");
	await hear({ state: "loading", item: "2" });
	voice.go("2");
	await hear({ state: "text", ticket: "t2", text: "hers" });
	await until(() => ended().at(-1) === "t2");
	assert.equal(read("asked"), "mine now\nhers\n", "made once");
	assert.deepEqual(told.map(s => Object.keys(s)[0]), ["lines", "words", "track", "clock", "over", "words", "track", "clock", "over"]);
	assert.deepEqual([told[0], told[1], told[4]], [{ lines: ["1", "2"], ask: 5 }, { words: { item: "1", part: 0, text: "Mine now" } }, { over: { item: "1" } }]);
	// A line of the radio plays into the radio's own stream, and without one straight to the output.
	const radioLine = async (item: string) => {
		await hear({ state: "loading", item });
		voice.go(item);
		await hear({ state: "text", ticket: item, text: "aired" });
		await until(() => ended().at(-1) === item);
		return read("players").trim().split("\n").at(-1)!.split(" ")[1];
	};
	voice.radio(true);
	assert.equal(await radioLine("r1"), "81");
	script("pw-loopback", `fs.writeFileSync(file + "bus", /node.name = (\\S+)/.exec(process.argv.join(" "))[1]); setInterval(() => {}, 1000);`);
	script("pw-link", `try { console.log(fs.readFileSync(file + "bus", "utf8") + ":input_MONO"); } catch {}`);
	assert.equal(await radioLine("r2"), read("bus"));
	assert.match(read("bus"), /^june-radio-/);
	assert.equal(await radioLine("3"), "81", "June's own words are not the radio's");
	voice.radio(false);
	// The reader skips on: silent while the place is not known, then from there in a new player, or on past the rest of the part.
	told.length = 0;
	writeFileSync(file("heard"), "");
	await voice.say(["6", "7"], false, 8);
	const skipping = sent.at(-1)!.requestId, bytes = 48000, clocks = () => told.flatMap(s => "clock" in s ? [[s.clock.on, Math.round(s.clock.at * bytes)]] : []);
	const speak = async (item: string, text: string) => {
		await voice.receive({ type: "speech", generation: skipping, state: "loading", item });
		voice.go(item);
		await voice.receive({ type: "speech", generation: skipping, state: "text", ticket: `s${item}`, pausable: true, text });
	};
	await speak("6", "abcd efgh");
	await until(() => read("heard") === "abcdefgh");
	voice.skip({ item: "6", part: 1, at: 0 });
	assert.equal(alive("players"), 1, "not the part in hand");
	voice.skip({ item: "6", part: 0 });
	await until(() => !alive("players"));
	assert.equal(state.state, "loading");
	voice.skip({ item: "6", part: 0, at: 4 / bytes });
	await until(() => read("heard") === "abcdefghefgh");
	assert.deepEqual(clocks().slice(1, 2), [[false, 4]]);
	await voice.action("pause", "6", state.version, "s6");
	assert.equal(state.state, "paused");
	voice.skip({ item: "6", part: 0, at: 6 / bytes });
	assert.equal(sent.at(-1)!.mode, "resume");
	await until(() => read("heard") === "abcdefghefghgh");
	assert.equal(ended().includes("s6"), false);
	await until(() => ended().at(-1) === "s6");
	assert.equal(told.filter(s => "over" in s).length, 1, "said once");
	await speak("7", "ijkl wait");
	await until(() => read("heard").endsWith("ijkl"));
	voice.skip({ item: "7", part: 0, at: -1 });
	assert.deepEqual([ended().at(-1), told.at(-1)], ["s7", { over: { item: "7" } }]);
	await until(() => !alive("players") && read("asked").endsWith("ijkl wait\ncancel\n"));
	// One nobody here can say is told as such; anything that cuts the lines off is told too.
	told.length = 0;
	await voice.say(["3", "4"], false, 6);
	const again = sent.at(-1)!.requestId;
	await voice.receive({ type: "speech", generation: again, state: "loading", item: "3" });
	await voice.receive({ type: "speech", generation: again, state: "text", ticket: "t3", text: "gone", voices: [away] });
	assert.deepEqual([told, ended().at(-1)], [[{ dropped: 8 }, { over: { item: "3", unsaid: true } }], "t3"]);
	// The radio's lines wait for a reply of June's that began while they were asked for: nothing is let go of.
	await voice.receive({ type: "speech", generation: again, state: "loading", item: "9" });
	const requests = sent.length;
	await voice.say(["r1", "r2"], false, 9);
	assert.deepEqual([told.at(-1), sent.length, String(state.playing), String(state.state)], [{ dropped: 9 }, requests, "9", "loading"]);
	voice.stop();
	assert.deepEqual(told.at(-1), { dropped: 6 });
	await voice.say(["5"], false, 7);
	assert.deepEqual(told.at(-1), { lines: [], ask: 7 });

	// The choice lasts. Closing the desktop, or going back to kit, leaves no worker behind.
	voice.close();
	await until(() => !alive("workers"));
	voice = make();
	await watched(voice, tmp.dir);
	await until(() => state.mode === "auto" && alive("workers") === 1);
	assert.equal(state.engine, "pocket");
	await voice.action("kit");
	await until(() => !alive("workers"));
	assert.deepEqual([state.engine, sent.at(-1)!.local], ["kit", undefined]);
	// A missing setup is a failure to report, never a reason to use kit.
	await voice.action("pocket");
	voice.close();
	unlinkSync(config);
	await watched(voice, tmp.dir);
	await until(() => state.ready);
	assert.equal(state.local, true, "the menu still offers the way back");
	await play("eight");
	assert.equal(state.state, "unavailable");
});

test("Workshop Radio is one stream while it is on: its lines and jingles play into it, and June's own words do not", async t => {
	const tmp = await tempDir();
	const { PATH: path, HOME: home, XDG_STATE_HOME: states } = process.env;
	process.env.HOME = process.env.PATH = tmp.dir;
	delete process.env.XDG_STATE_HOME;
	t.after(() => { process.env.PATH = path; process.env.HOME = home; if (states !== undefined) process.env.XDG_STATE_HOME = states; return tmp.cleanup(); });
	const file = (name: string) => join(tmp.dir, name);
	const read = (name: string) => { try { return readFileSync(file(name), "utf8"); } catch { return ""; } };
	const script = (name: string, body: string) => writeFileSync(file(name),
		`#!${process.execPath}\nconst fs = require("node:fs"), file = process.env.HOME + "/";\n${body}`, { mode: 0o700 });
	script("pactl", `
		const route = () => fs.readFileSync(file + "route", "utf8");
		if (process.argv[2] === "subscribe") ${watching}
		else if (process.argv[2] === "get-default-sink") console.log(route());
		else console.log(JSON.stringify(${JSON.stringify([first, second])}));`);
	const noted = `fs.appendFileSync(file + "run", JSON.stringify([process.pid, process.argv[1].split("/").pop(), ...process.argv.slice(2)]) + "\\n");`;
	script("pw-loopback", `${noted} fs.writeFileSync(file + "bus", /node.name = (\\S+)/.exec(process.argv.join(" "))[1]); setInterval(() => {}, 1000);`);
	script("pw-link", `try { console.log(fs.readFileSync(file + "bus", "utf8") + ":input_MONO"); } catch {}`);
	script("pw-play", `${noted} process.stdin.resume(); if (process.argv.at(-1) === "-") process.stdin.on("end", () => process.exit()); else setInterval(() => {}, 1000);`);
	const select = (name: string) => writeFileSync(file("route"), name);
	select("a");
	const sent: Extract<Request, { op: "speech" }>[] = [];
	let state = { version: "", ready: false, mode: "", state: "" };
	const voice = listener("desktop", r => sent.push(r), s => { state = s; }, "machine");
	t.after(() => voice.close());
	const all = (what: string) => read("run").split("\n").filter(Boolean).map(l => JSON.parse(l) as [number, ...string[]]).filter(r => r[1] === what);
	const on = (r?: [number, ...string[]]) => r !== undefined && existsSync("/proc/" + r[0]);
	const target = (r?: [number, ...string[]]) => r![r!.indexOf("--target") + 1];
	const speak = async (item: string) => {
		const had = all("pw-play").length;
		await voice.action("play", item);
		const generation = sent.at(-1)!.requestId;
		await voice.receive({ type: "speech", generation, state: "loading", item });
		await voice.receive({ type: "speech", generation, state: "audio", ticket: item, pcm: "AAAA" });
		await until(() => all("pw-play").length > had);
		return all("pw-play").at(-1);
	};
	await watched(voice, tmp.dir);
	await until(() => state.ready);

	await voice.sting("early.ogg");
	assert.deepEqual(all("pw-loopback"), [], "no stream with the radio off");
	voice.radio(true);
	await until(() => read("bus") !== "");
	const [bus] = all("pw-loopback"), name = read("bus");
	assert.match(bus!.join(" "), /media.class = Audio\/Sink\/Internal/);
	assert.match(bus!.join(" "), /application.name = June .*media.name = "Workshop Radio" target.object = 81 /);

	// A jingle goes into it, one at a time.
	await voice.sting("one.ogg");
	await until(() => all("pw-play").length === 1);
	await voice.sting("two.ogg");
	await until(() => all("pw-play").length === 2 && !on(all("pw-play")[0]));
	assert.deepEqual([target(all("pw-play")[1]), all("pw-play")[1]!.at(-1), on(all("pw-play")[1])], [name, "two.ogg", true]);
	await voice.sting("");
	await until(() => !on(all("pw-play")[1]));

	// Her own words are a stream of their own, straight to the output.
	const hers = await speak("7");
	assert.equal(target(hers), "81");
	assert.match(hers!.join(" "), /application.name = June media.name = "June's voice"/);

	// On another output it is made again there, and off it is gone.
	select("b");
	await until(() => all("pw-loopback").length === 2 && !on(bus));
	assert.match(all("pw-loopback")[1]!.join(" "), /target.object = 82 /);
	voice.radio(false);
	await until(() => !on(all("pw-loopback")[1]));
	await voice.sting("late.ogg");
	assert.ok(!read("run").includes("late.ogg") && !read("run").includes("early.ogg"));
});
