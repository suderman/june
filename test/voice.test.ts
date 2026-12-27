// June's voice (src/voice.ts): chosen on the daemon's host, tried out on kit, and carried to every device that speaks as
// her. Real runner links over a real listener on loopback, with a fake audio.cpp and invented recordings.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { Devices } from "../src/devices.ts";
import { pocketVoice } from "../src/pocket.ts";
import type { Reply, Request } from "../src/protocol.ts";
import { startRemote } from "../src/remote.ts";
import { startRunnerLink } from "../src/runner-link.ts";
import { createRunnerHub } from "../src/runners.ts";
import type { Logger } from "../src/runtime.ts";
import { given, recording, voiceKeeper } from "../src/voice.ts";
import { tempDir, until } from "./helpers.ts";

type Voice = Extract<Reply, { type: "voice" }>;
type Ask = Extract<Request, { op: "voice" }>;
/** SECONDS of a sound of its own. */
const sound = (n: number, seconds = 3) => Buffer.alloc(seconds * 48000, n).toString("base64");
const one = { name: "one.wav", words: "The first words.", pcm: sound(1) }, two = { name: "two.wav", words: "Other words.", pcm: sound(2) }, three = { name: "three.wav", words: "Third.", pcm: sound(3) };

async function house(t: { after(fn: () => unknown): void }) {
	const tmp = await tempDir();
	const lines: string[] = [];
	const at = (event: string, fields?: unknown) => void lines.push(`${event} ${JSON.stringify(fields ?? {})}`);
	const log = { debug: at, info: at, warn: at, error: at } as unknown as Logger;
	const devices = new Devices(join(tmp.dir, "devices.json"));
	const dir = join(tmp.dir, "bot", "voice");
	const hub = createRunnerHub({ host: "bot", hosts: ["kit", "cog"], state: join(tmp.dir, "bot"), log, pingMs: 1000, voiceConnected: (host, id) => keeper.connected(host, id) });
	const keeper = voiceKeeper({ dir, runners: () => hub, log });
	const remote = await startRemote({ port: 0, devices, log, session: () => ({ handle() {}, close() {} }), runner: (hello, device, socket) => hub.accept(hello, device, socket), helloMs: 2000, pingMs: 60000 });
	// Kit's fake audio.cpp answers with the first sample of the voice it was given, and the words that go with it.
	const home = (host: string) => join(tmp.dir, host);
	await mkdir(home("kit"));
	await mkdir(home("cog"));
	const cli = join(home("kit"), "cli");
	await writeFile(cli, `#!${process.execPath}
const fs = require("node:fs"), arg = name => process.argv[process.argv.indexOf(name) + 1];
const voice = fs.readFileSync(arg("--voice-ref")), pcm = Buffer.from([voice[44], 0]), head = Buffer.alloc(44);
fs.writeFileSync(${JSON.stringify(join(home("kit"), "asked"))}, fs.readFileSync(arg("--config-file")));
head.write("data", 36); head.writeUInt32LE(24000, 24); head.writeUInt16LE(1, 22); head.writeUInt16LE(16, 34); head.writeUInt32LE(pcm.length, 40);
fs.writeFileSync(arg("--out"), Buffer.concat([head, pcm]));`, { mode: 0o700 });
	await writeFile(join(home("kit"), "own.wav"), Buffer.alloc(100, 9));
	await writeFile(join(home("kit"), "own.txt"), "Kit's own words.");
	await writeFile(join(home("kit"), "speech.json"), JSON.stringify({ cli, model: "/none", reference: join(home("kit"), "own.wav"), transcript: join(home("kit"), "own.txt") }));
	await writeFile(join(home("cog"), "pocket.json"), "{}");
	const links = new Map<string, ReturnType<typeof startRunnerLink>>();
	const start = async (host: string) => {
		const tokenFile = join(home(host), "token");
		if (!existsSync(tokenFile)) await writeFile(tokenFile, devices.add(host).token);
		links.set(host, startRunnerLink({ url: `ws://127.0.0.1:${remote.port}/runner`, tokenFile, host, log, voiceDir: home(host), retryMs: [50] }));
		await until(() => hub.connected(host) !== undefined);
	};
	const stop = async (host: string) => {
		await links.get(host)!.close();
		await until(() => hub.connected(host) === undefined);
	};
	t.after(async () => {
		for (const link of links.values()) await link.close();
		hub.close();
		await remote.close();
		await tmp.cleanup();
	});
	function client(device?: string) {
		const got: Voice[] = [];
		const session = keeper.session(answer => got.push(answer), device);
		const ask = async (action: Ask["action"], more: Partial<Ask> = {}) => {
			await session.handle({ op: "voice", requestId: "r", action, ...more });
			return got.findLast(answer => answer.requestId === "r")!;
		};
		return { got, ask, close: session.close };
	}
	const said = async () => {
		const first = Buffer.from(String(await hub.command("kit", "speech", { text: "Hello." })), "base64")[0];
		return [first, readFileSync(join(home("kit"), "asked"), "utf8").split("\n")[0]];
	};
	return { dir, hub, start, stop, client, said, home, lines, holds: (host: string) => given(join(home(host), "voice"))?.name };
}

test("a chosen voice reaches kit and cog, is what kit speaks with, and can be taken back", async t => {
	const h = await house(t);
	await h.start("kit");
	await h.start("cog");
	const desk = h.client("cog"), other = h.client("kit");
	assert.deepEqual(await desk.ask("get"), { type: "voice", requestId: "r", devices: [] });
	await other.ask("get");
	assert.deepEqual(await h.said(), [9, 'reference-text: "Kit\'s own words."'], "each device's own until one is chosen");

	const first = await desk.ask("use", one);
	assert.deepEqual([first.current?.name, first.current?.seconds, first.previous], ["one.wav", 3, undefined]);
	await until(() => h.holds("kit") === "one.wav" && h.holds("cog") === "one.wav");
	await until(() => other.got.at(-1)!.devices.length === 2 && other.got.at(-1)!.devices.every(d => d.has));
	assert.deepEqual(other.got.at(-1)!.devices, [{ name: "cog", has: true }, { name: "kit", has: true }], "a second client hears of it");
	assert.deepEqual(await h.said(), [1, 'reference-text: "The first words."']);

	await desk.ask("use", two);
	await until(() => h.holds("kit") === "two.wav" && h.holds("cog") === "two.wav");
	assert.deepEqual(await h.said(), [2, 'reference-text: "Other words."']);
	const again = await desk.ask("use", two);
	assert.equal(again.previous?.name, "one.wav", "choosing it twice keeps the one before");
	const back = await desk.ask("back");
	assert.deepEqual([back.current?.name, back.previous?.name], ["one.wav", "two.wav"]);
	await until(() => h.holds("kit") === "one.wav" && h.holds("cog") === "one.wav");
	assert.deepEqual(await h.said(), [1, 'reference-text: "The first words."']);
	assert.equal((await desk.ask("back")).current?.name, "two.wav", "and forward again");

	await desk.ask("use", three);
	await until(() => h.holds("kit") === "three.wav" && h.holds("cog") === "three.wav");
	assert.equal(readdirSync(h.dir).filter(f => f.endsWith(".wav")).length, 2, "the chosen one and the one before it, no more");
	assert.equal(readdirSync(join(h.home("kit"), "voice")).filter(f => f.endsWith(".wav")).length, 1);
	for (const file of [h.dir, join(h.home("cog"), "voice")]) {
		assert.equal(statSync(file).mode & 0o777, 0o700);
		for (const name of readdirSync(file)) assert.equal(statSync(join(file, name)).mode & 0o777, 0o600);
	}
	assert.ok(!h.lines.some(line => /words|\.wav|Third|first/i.test(line)), "nothing of the recording in the log");
	const heard = desk.got.length;
	desk.close();
	await other.ask("back");
	assert.equal(desk.got.length, heard, "a closed connection hears no more");
});

test("a device that was away gets the voice when it returns, and one whose voice is current is sent nothing", async t => {
	const h = await house(t);
	await h.start("kit");
	const desk = h.client();
	await desk.ask("use", one);
	await until(() => h.holds("kit") === "one.wav");
	await h.start("cog");
	await until(() => h.holds("cog") === "one.wav");
	await h.stop("cog");
	await desk.ask("use", two);
	await until(() => h.holds("kit") === "two.wav");
	assert.equal(h.holds("cog"), "one.wav");
	assert.deepEqual((await desk.ask("get")).devices, [{ name: "cog", has: false }, { name: "kit", has: true }], "and the settings say who is behind");
	const sent = () => h.lines.filter(line => line.startsWith("runner_command {") && line.includes('"cog"')).length;
	await h.start("cog");
	await until(() => h.holds("cog") === "two.wav");
	const count = sent();
	await h.stop("cog");
	await h.start("cog");
	await desk.ask("get");
	assert.equal(sent(), count);
});

test("a phone fetches the voice itself and says which it holds", async t => {
	const h = await house(t);
	const phone = h.client("gem"), desk = h.client("cog");
	await assert.rejects(phone.ask("recording"), /No voice has been chosen/);
	await phone.ask("get", { have: "" });
	await desk.ask("get");
	await desk.ask("use", one);
	const news = phone.got.at(-1)!;
	assert.equal(news.current?.name, "one.wav");
	assert.equal(news.pcm, undefined, "news carries no recording");
	assert.equal((await phone.ask("get", { have: "" })).devices[0]?.has, false);
	assert.equal((await phone.ask("recording")).pcm, one.pcm);
	await phone.ask("get", { have: news.current!.id });
	assert.deepEqual(desk.got.at(-1)!.devices, [{ name: "gem", has: true }]);
	const watching = h.client("tablet");
	assert.equal((await watching.ask("get")).devices.length, 1, "a client without a voice of its own is not listed");
});

test("a new voice is heard before it is chosen, and trying one changes nothing", async t => {
	const h = await house(t);
	const desk = h.client();
	await assert.rejects(desk.ask("try", one), /kit makes the sample/);
	await h.start("kit");
	await desk.ask("use", one);
	await until(() => h.holds("kit") === "one.wav");
	const tried = await desk.ask("try", two);
	assert.equal(Buffer.from(tried.sample!, "base64")[0], 2);
	assert.equal(readFileSync(join(h.home("kit"), "asked"), "utf8").split("\n")[0], 'reference-text: "Other words."');
	assert.deepEqual([tried.current?.name, h.holds("kit")], ["one.wav", "one.wav"]);
	assert.deepEqual(await h.said(), [1, 'reference-text: "The first words."']);
	await writeFile(join(h.home("kit"), "cli"), "#!/bin/sh\nexit 1", { mode: 0o700 });
	await assert.rejects(desk.ask("try", two), { message: "kit could not make a sample; it may be busy speaking" });
});

test("quick changes are sent one at a time and end with the last, and a device that cannot save one names no path", async t => {
	const h = await house(t);
	await h.start("kit");
	await h.start("cog");
	const real = h.hub.command.bind(h.hub), sent: string[] = [];
	let going = 0, most = 0;
	h.hub.command = (async (host: string, op: never, request: { name?: string }) => {
		if (host === "kit") { sent.push(String(request.name)); most = Math.max(most, ++going); await new Promise(done => setTimeout(done, 60)); }
		try { return await real(host, op, request as never); } finally { if (host === "kit") going--; }
	}) as typeof h.hub.command;
	const desk = h.client("cog");
	for (const voice of [one, two, three]) await desk.ask("use", voice);
	await until(() => h.holds("kit") === "three.wav");
	assert.deepEqual([most, sent.at(0), sent.at(-1)], [1, "one.wav", "three.wav"]);

	await rm(join(h.home("cog"), "voice"), { recursive: true, force: true });
	await writeFile(join(h.home("cog"), "voice"), "in the way");
	const said = await real("cog", "voice", { action: "set", ...one, at: 1 }).then(() => "", (e: Error) => e.message);
	assert.match(said, /could not be saved/);
	assert.ok(!said.includes(h.home("cog")), said);
});

test("a device that reconnects while it is being sent the voice still gets it, and a full disk does not end the daemon", async t => {
	const h = await house(t);
	await h.start("kit");
	const sent: string[] = [];
	const hub = { status: () => [], connected: () => undefined, command: async (host: string) => {
		sent.push(host);
		if (sent.length > 1) return;
		// As the hub does it: the old link's command fails in the tick the new link is announced.
		await new Promise(done => setTimeout(done, 20));
		const failed = Promise.reject(new Error("reconnected"));
		keeper.connected("cog", "");
		return failed;
	} } as unknown as ReturnType<typeof createRunnerHub>;
	const keeper = voiceKeeper({ dir: h.dir, runners: () => hub, log: { info() {}, warn() {} } as unknown as Logger });
	await h.client().ask("use", one);
	await until(() => h.holds("kit") === "one.wav");
	keeper.connected("cog", "");
	await until(() => sent.length === 2 && JSON.parse(readFileSync(join(h.dir, "given.json"), "utf8")).devices.cog === given(h.dir)!.id);

	await chmod(h.dir, 0o500);
	keeper.connected("cog", "");
	await new Promise(done => setTimeout(done, 50));
	await chmod(h.dir, 0o700);
	assert.equal(sent.length, 2, "nothing is sent that could not be noted");
});

test("a recording needs its words, a fair length and whole samples", () => {
	assert.deepEqual(recording({ ...one, words: "  Two\n lines. ", name: "a\u0000b" }), { name: "ab", words: "Two lines.", pcm: Buffer.from(one.pcm, "base64") });
	for (const [bad, why] of [[{ words: " " }, /words said/], [{ words: "a".repeat(601) }, /too many/], [{ pcm: sound(1, 1) }, /2 to 15/], [{ pcm: sound(1, 16) }, /2 to 15/], [{ pcm: undefined }, /2 to 15/], [{ pcm: Buffer.alloc(100001).toString("base64") }, /2 to 15/]] as const)
		assert.throws(() => recording({ ...one, ...bad }), why);
});

test("the desktop's own voice starts again with a voice given since it loaded", async t => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const worker = join(tmp.dir, "worker"), started = join(tmp.dir, "started");
	await writeFile(worker, `#!${process.execPath}
require("node:fs").appendFileSync(${JSON.stringify(started)}, JSON.parse(require("node:fs").readFileSync(process.argv[2])).reference + "\\n");
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
	const { id, text } = JSON.parse(line); if (!text) return;
	const head = Buffer.alloc(8); head.writeUInt32LE(id); head.writeInt32LE(2, 4); const end = Buffer.alloc(8); end.writeUInt32LE(id);
	process.stdout.write(Buffer.concat([head, Buffer.alloc(2), end]));
});`, { mode: 0o700 });
	await writeFile(join(tmp.dir, "pocket.json"), JSON.stringify({ worker, reference: "its own" }));
	const voice = pocketVoice(join(tmp.dir, "pocket.json"));
	t.after(voice.close);
	const speak = () => new Promise<void>((done, failed) => voice.speak("Hi.", pcm => { if (!pcm) done(); }, () => failed(new Error("failed"))));
	await speak();
	await speak();
	const keeper = voiceKeeper({ dir: join(tmp.dir, "voice"), log: { info() {}, warn() {} } as unknown as Logger });
	await keeper.session(() => {}).handle({ op: "voice", requestId: "r", action: "use", ...one });
	await speak();
	await speak();
	assert.deepEqual(readFileSync(started, "utf8").trim().split("\n"), ["its own", given(join(tmp.dir, "voice"))!.reference]);
});
