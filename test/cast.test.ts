// The user's and the clankers' voices (src/cast.ts): who has which, how they reach the devices that speak, and that a
// clanker keeps its own. Real runner links over a real listener on loopback, with invented recordings.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { speechItems } from "../desktop/strip.mjs";
import { castKeeper } from "../src/cast.ts";
import { editClanker } from "../src/clankers.ts";
import { Devices } from "../src/devices.ts";
import type { Reply, Request } from "../src/protocol.ts";
import { startRemote } from "../src/remote.ts";
import { startRunnerLink } from "../src/runner-link.ts";
import { createRunnerHub } from "../src/runners.ts";
import type { Logger } from "../src/runtime.ts";
import type { ViewItem } from "../src/transcript.ts";
import { voiceKeeper } from "../src/voice.ts";
import { tempDir, until } from "./helpers.ts";

type Voice = Extract<Reply, { type: "voice" }>;
type Ask = Extract<Request, { op: "voice" }>;
/** SECONDS of a sound of its own. */
const sound = (n: number, seconds = 3) => ({ name: `take-${n}.wav`, pcm: Buffer.alloc(seconds * 48000, n).toString("base64") });
const report = (clanker: string | undefined, harness: string): ViewItem => ({ kind: "worker", id: "1#w0", text: "Done.", title: "", signal: "DONE", harness, ...(clanker ? { clanker } : {}) });

async function house(t: { after(fn: () => unknown): void }) {
	const tmp = await tempDir();
	const lines: string[] = [];
	const at = (event: string, fields?: unknown) => void lines.push(`${event} ${JSON.stringify(fields ?? {})}`);
	const log = { debug: at, info: at, warn: at, error: at } as unknown as Logger;
	const devices = new Devices(join(tmp.dir, "devices.json"));
	const dir = join(tmp.dir, "bot", "voice"), dataDir = join(tmp.dir, "june");
	const card = { action: "save" as const, host: "kit", harness: "claude", instructions: "Build it." };
	for (const name of ["Ada", "Bo"]) editClanker(dataDir, { ...card, name });
	const hub = createRunnerHub({ host: "bot", hosts: ["kit", "cog"], state: join(tmp.dir, "bot"), log, pingMs: 1000, voiceConnected: (host, id) => keeper.connected(host, id), castConnected: host => cast.connected(host) });
	const cast = castKeeper({ dir, dataDir, runners: () => hub, log, retryMs: 150 });
	const keeper = voiceKeeper({ dir, runners: () => hub, log, cast });
	const remote = await startRemote({ port: 0, devices, log, session: () => ({ handle() {}, close() {} }), runner: (hello, device, socket) => hub.accept(hello, device, socket), helloMs: 2000, pingMs: 60000 });
	const home = (host: string) => join(tmp.dir, host);
	for (const host of ["kit", "cog"]) { await mkdir(home(host)); await writeFile(join(home(host), "pocket.json"), "{}"); }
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
		return { got, ask: async (action: Ask["action"], more: Partial<Ask> = {}) => {
			await session.handle({ op: "voice", requestId: "r", action, ...more });
			return got.findLast(answer => answer.requestId === "r")!;
		} };
	}
	/** The first sample of each recording HOST holds. */
	const holds = (host: string) => { try { return readdirSync(join(home(host), "voice", "held")).map(f => readFileSync(join(home(host), "voice", "held", f))[44]).sort(); } catch { return []; } };
	/** The first sample of each recording ITEM may be spoken with, in order. */
	const says = (item: ViewItem) => cast.voices(item)?.map(id => cast.samples(id)[0]);
	return { dir, dataDir, card, hub, cast, keeper, start, stop, client, home, holds, says, lines };
}

test("a clanker speaks with its own recording, else its harness's, else the default's, and the user only as themselves", async t => {
	const h = await house(t), desk = h.client();
	assert.deepEqual((await desk.ask("get")).cast, {});
	assert.deepEqual([h.says(report("ada", "claude")), h.says({ kind: "user", id: "2", source: "gui", text: "Hi" })], [[], []], "nobody has a voice yet");
	await desk.ask("give", { who: "clanker", ...sound(1) });
	await desk.ask("give", { who: "harness:claude", ...sound(2) });
	await desk.ask("give", { who: "user", ...sound(3) });
	const now = await desk.ask("give", { who: "clanker:ada", ...sound(4) });
	assert.deepEqual(Object.entries(now.cast!).map(([who, v]) => [who, v.name, v.seconds]).sort(), [["clanker", "take-1.wav", 3], ["clanker:ada", "take-4.wav", 3], ["harness:claude", "take-2.wav", 3], ["user", "take-3.wav", 3]]);
	assert.equal(now.current, undefined, "June's own is untouched");
	assert.deepEqual(h.says(report("ada", "claude")), [4, 2, 1]);
	assert.deepEqual(h.says(report("bo", "claude-code")), [2, 1], "by any name its harness goes by");
	assert.deepEqual(h.says(report(undefined, "codex")), [1]);
	assert.deepEqual(h.says(report("gone", "")), [1]);
	assert.deepEqual(h.says({ kind: "user", id: "2", source: "gui", text: "Hi" }), [3]);
	for (const item of [{ kind: "user", id: "2", source: "gui", text: "Hi", private: true }, { kind: "user", id: "2", source: "follow", text: "Hi" }, { kind: "patter", id: "3", text: "Hm" }] as ViewItem[]) assert.equal(h.says(item), undefined);
	await desk.ask("take", { who: "clanker:ada" });
	assert.deepEqual(h.says(report("ada", "claude")), [2, 1]);
	await desk.ask("take", { who: "harness:claude" });
	assert.deepEqual(h.says(report("ada", "claude")), [1]);
	await desk.ask("take", { who: "clanker:ada" });
	assert.ok(existsSync(join(h.dataDir, "clankers", "ada", "CARD.org")), "taken twice, and only the voice");
});

test("a clanker's voice stays through a rename and a save by a client that knows of none, and goes to the archive with it", async t => {
	const h = await house(t), desk = h.client();
	await desk.ask("give", { who: "clanker:ada", ...sound(4) });
	await desk.ask("give", { who: "clanker", ...sound(1) });
	editClanker(h.dataDir, { ...h.card, name: "Ada", original: "ada", instructions: "Other work." });
	assert.deepEqual(h.says(report("ada", "claude")), [4, 1]);
	editClanker(h.dataDir, { ...h.card, name: "Eve", original: "ada" });
	h.keeper.recast();
	assert.deepEqual([h.says(report("eve", "claude")), h.says(report("ada", "claude"))], [[4, 1], [1]]);
	editClanker(h.dataDir, { action: "delete", slug: "eve" });
	h.keeper.recast();
	assert.deepEqual(Object.keys(h.cast.list()), ["clanker"]);
	const [archived] = readdirSync(join(h.dataDir, "clankers", ".destroyed"));
	assert.ok(readdirSync(join(h.dataDir, "clankers", ".destroyed", archived!, "voice")).some(f => f.endsWith(".wav")));
	assert.deepEqual(readdirSync(join(h.dir, "held")).length, 1, "and this host drops its copy");
	await assert.rejects(desk.ask("give", { who: "clanker:eve", ...sound(5) }), { message: "There is no clanker called eve" });
	assert.ok(!existsSync(join(h.dataDir, "clankers", "eve")), "nor is a folder made for one that is gone");
});

test("every device that makes voices holds just the recordings in use, also one that was away", async t => {
	const h = await house(t), desk = h.client();
	await h.start("kit");
	await desk.ask("give", { who: "clanker", ...sound(1) });
	await desk.ask("give", { who: "clanker:ada", ...sound(4) });
	await until(() => String(h.holds("kit")) === "1,4");
	await h.start("cog");
	await until(() => String(h.holds("cog")) === "1,4");
	await h.stop("cog");
	await desk.ask("give", { who: "clanker:ada", ...sound(5) });
	await until(() => String(h.holds("kit")) === "1,5");
	assert.deepEqual(h.holds("cog"), [1, 4]);
	await h.start("cog");
	await until(() => String(h.holds("cog")) === "1,5");
	// The same recording for two is one file, and stays until neither has it.
	await desk.ask("give", { who: "harness:codex", ...sound(5) });
	await desk.ask("take", { who: "clanker:ada" });
	await desk.ask("give", { who: "clanker:bo", ...sound(6) });
	for (const host of ["kit", "cog"]) await until(() => String(h.holds(host)) === "1,5,6");
	const folder = join(h.home("cog"), "voice", "held");
	assert.equal(statSync(folder).mode & 0o777, 0o700);
	for (const file of readdirSync(folder)) assert.equal(statSync(join(folder, file)).mode & 0o777, 0o600);
	// Quick changes end with the last.
	await Promise.all([7, 8, 9].map(n => desk.ask("give", { who: "clanker", ...sound(n) })));
	for (const host of ["kit", "cog"]) await until(() => String(h.holds(host)) === "5,6,9");
	assert.ok(!h.lines.some(line => /take-|clanker|\.wav/.test(line)), "the log names neither the recordings nor whose they are");
});

test("a runner that cannot make voices, or a June too old to know of them, is sent none", async t => {
	const h = await house(t), desk = h.client();
	await rm(join(h.home("kit"), "pocket.json"));
	await writeFile(join(h.home("kit"), "speech.json"), JSON.stringify({ cli: "/none", model: "/none", reference: "/none", transcript: "/none" }));
	await h.start("kit");
	await h.start("cog");
	await desk.ask("give", { who: "user", ...sound(3) });
	await until(() => String(h.holds("cog")) === "3");
	assert.ok(h.hub.connected("kit")!.capabilities.includes("voice") && !h.hub.connected("kit")!.capabilities.includes("cast"));
	assert.deepEqual(h.holds("kit"), []);
	assert.ok(!h.lines.some(line => line.startsWith("voices_not_sent")));
	await assert.rejects(h.hub.command("cog", "cast", { id: "a".repeat(64), pcm: sound(3).pcm }), /could not be saved/, "a recording that is not the one it is called");
	await assert.rejects(h.hub.command("cog", "cast", { id: "../../out", pcm: sound(3).pcm }), /could not be saved/);
	assert.deepEqual(h.holds("cog"), [3]);
});

test("a phone fetches a recording by its name, one that is gone is refused, and nobody else can be given a voice", async t => {
	const h = await house(t), phone = h.client("gem"), desk = h.client();
	await phone.ask("get", { have: "" });
	const { cast } = await desk.ask("give", { who: "user", ...sound(3) });
	assert.deepEqual(phone.got.at(-1)!.cast, cast, "it hears of the change");
	const { id } = cast!.user!;
	const got = await phone.ask("recording", { id });
	assert.deepEqual([got.id, got.pcm], [id, sound(3).pcm]);
	await desk.ask("take", { who: "user" });
	await assert.rejects(phone.ask("recording", { id }), /no longer in use/);
	for (const who of [undefined, "", "june", "harness:none", "harness:__proto__", "clanker:", "clanker:../ada", "clanker:.destroyed"]) await assert.rejects(desk.ask("give", { who, ...sound(1) }), /There is no/, String(who));
	await assert.rejects(desk.ask("give", { who: "user", ...sound(1, 1) }), /2 to 15/);
	await assert.rejects(desk.ask("give", { who: "user" }), /2 to 15/);
	assert.deepEqual(h.cast.list(), {});
});

test("a damaged recording holds no other up, and one that could not be kept is sent again without a new connection", async t => {
	const h = await house(t), desk = h.client();
	await desk.ask("give", { who: "clanker:ada", ...sound(4) });
	const folder = join(h.dataDir, "clankers", "ada", "voice"), file = readdirSync(folder).find(f => f.endsWith(".wav"))!;
	await writeFile(join(folder, file), (await readFile(join(folder, file))).subarray(0, 5000));
	await rm(join(h.dir, "held"), { recursive: true });
	await h.start("cog");
	await desk.ask("give", { who: "clanker:bo", ...sound(5) });
	await desk.ask("give", { who: "clanker", ...sound(1) });
	await until(() => String(h.holds("cog")) === "1,5");
	assert.equal(readdirSync(join(h.dir, "held")).length, 2, "nor on this host");
	const held = join(h.home("cog"), "voice", "held");
	await chmod(held, 0o500);
	await desk.ask("give", { who: "user", ...sound(3) });
	await until(() => h.lines.some(line => line.startsWith("voices_not_sent")));
	assert.deepEqual(h.holds("cog"), [1, 5]);
	await chmod(held, 0o700);
	await until(() => String(h.holds("cog")) === "1,3,5");
});

test("a folder whose recording has not arrived is passed over", async t => {
	const h = await house(t), desk = h.client();
	await desk.ask("give", { who: "clanker", ...sound(1) });
	await desk.ask("give", { who: "clanker:ada", ...sound(4) });
	const folder = join(h.dataDir, "clankers", "ada", "voice");
	assert.match(await readFile(join(folder, "given.json"), "utf8"), /take-4/);
	for (const file of readdirSync(folder)) if (file.endsWith(".wav")) await rm(join(folder, file));
	assert.deepEqual(h.says(report("ada", "claude")), [1]);
});

test("a clanker's report has a Play button only on a screen that can speak as it", () => {
	const panel = { elements: [{ kind: "worker", id: "1#w0" }, { kind: "june", replyId: "2" }] };
	assert.deepEqual(speechItems(panel, true), [{ id: "1#w0", label: "report" }, { id: "2", label: "reply" }]);
	assert.deepEqual(speechItems(panel), [{ id: "2", label: "reply" }], "as the phone asks");
});
