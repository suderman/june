import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { test } from "node:test";
import { fauxProvider } from "@earendil-works/pi-ai";
import { Client } from "../src/protocol.ts";
import { floorSignature, Pushes } from "../src/push.ts";
import { createLogger } from "../src/runtime.ts";
import { openTestDaemon, tempDir } from "./helpers.ts";

type Floor = { workers: { status: string }[]; needs: { level: 1 | 2; kind: "blocked" | "asks" | "review"; task?: string; worker?: { host: string; terminal: string } }[] };

/** Boards as far as pushes see them: revisions that move, their listeners, the floor, and who keeps them fresh. */
function fakeBoards() {
	let revision = "r1";
	let agentsRevision: string | undefined;
	let floor: Floor = { workers: [], needs: [] };
	const listeners = new Set<() => void>();
	const watch = { watching: 0, calls: 0 };
	return {
		watch,
		move(to: string) { revision = to; for (const l of listeners) l(); },
		floor(to: Floor) { floor = to; agentsRevision = String(Math.random()); for (const l of listeners) l(); },
		boards: {
			revisions: () => ({ agenda: revision, ...(agentsRevision ? { agents: agentsRevision } : {}) }),
			onChange: (l: () => void) => { listeners.add(l); return () => listeners.delete(l); },
			subscribe: () => { watch.watching++; watch.calls++; return () => { watch.watching--; }; },
			agents: async () => ({ revision: agentsRevision ?? "", at: Date.now(), value: floor as never }),
		},
	};
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("a phone's push address on the ntfy server is kept, and a moved agenda pushes once a burst settles", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const sent: string[] = [];
	const fake = fakeBoards();
	const file = join(tmp.dir, "push.json");
	const make = () => new Pushes({ file, origin: "https://ntfy.example", boards: fake.boards, log: createLogger({ sink: () => {} }), post: async (url) => { sent.push(url); return { ok: true, status: 200 }; }, debounceMs: 30 });
	const pushes = make();
	t.after(() => pushes.stop());
	fake.move("r2");
	await sleep(60);
	assert.deepEqual(sent, [], "no phone, no push");
	assert.equal(fake.watch.calls, 0, "and the agenda is not watched for nobody");
	assert.throws(() => pushes.register("gem", "https://evil.example/up1"), /must be on https:\/\/ntfy.example/);
	assert.throws(() => pushes.register("gem", "file:///etc/passwd"), /must be on/);
	pushes.register("gem", "https://ntfy.example/upAbc?up=1");
	assert.equal(fake.watch.watching, 1, "a phone that takes pushes keeps the agenda watched");
	fake.move("r3");
	fake.move("r4");
	fake.move("r5");
	await sleep(80);
	assert.deepEqual(sent, ["https://ntfy.example/upAbc?up=1"], "three quick changes, one push");
	fake.move("r5");
	await sleep(60);
	assert.equal(sent.length, 1, "an unmoved revision pushes nothing");
	// The address survives a restart.
	pushes.stop();
	const again = make();
	t.after(() => again.stop());
	assert.equal(fake.watch.watching, 1);
	fake.move("r6");
	await sleep(60);
	assert.equal(sent.length, 2);
	// Without ntfy configured, a phone is told so.
	const off = new Pushes({ file: join(tmp.dir, "off.json"), origin: undefined, boards: fake.boards, log: createLogger({ sink: () => {} }) });
	t.after(() => off.stop());
	assert.throws(() => off.register("gem", "https://ntfy.example/up1"), /ntfy.url/);
});

test("only a paired phone sets a push address", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	await openTestDaemon({ ...tmp, faux: fauxProvider() });
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	const reply = await client.request({ op: "push", requestId: randomUUID(), endpoint: "https://ntfy.example/up1" });
	assert.equal(reply.type, "error");
	assert.match(reply.type === "error" ? reply.message : "", /paired phone/);
});

test("the floor pushes when its counts or waiting permissions and questions change, and says only floor", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const sent: string[] = [];
	const fake = fakeBoards();
	const pushes = new Pushes({ file: join(tmp.dir, "push.json"), origin: "https://ntfy.example", boards: fake.boards, log: createLogger({ sink: () => {} }), post: async (_url, init) => { sent.push(String(init.body)); return { ok: true, status: 200 }; }, debounceMs: 20 });
	t.after(() => pushes.stop());
	pushes.register("old", "https://ntfy.example/up0");
	pushes.register("gem", "https://ntfy.example/up1", true);
	fake.floor({ workers: [{ status: "working" }], needs: [] });
	await sleep(50);
	assert.equal(sent.length, 0, "the first floor seen is where it starts");
	fake.floor({ workers: [{ status: "working" }, { status: "working" }], needs: [] });
	await sleep(50);
	assert.deepEqual(sent, ["floor"]);
	fake.floor({ workers: [{ status: "working" }, { status: "working" }], needs: [] });
	await sleep(50);
	assert.deepEqual(sent, ["floor"], "the same floor pushes nothing");
	fake.floor({ workers: [{ status: "idle" }, { status: "working" }], needs: [{ level: 1, kind: "blocked", worker: { host: "kit", terminal: "t1" } }] });
	await sleep(50);
	assert.deepEqual(sent, ["floor", "floor"], "only to the phone that asked for them");
	// Kept across a restart, with the phone that asked for them.
	pushes.stop();
	const again = new Pushes({ file: join(tmp.dir, "push.json"), origin: "https://ntfy.example", boards: fake.boards, log: createLogger({ sink: () => {} }), post: async (url, init) => { sent.push(`${url} ${String(init.body)}`); return { ok: true, status: 200 }; }, debounceMs: 20 });
	t.after(() => again.stop());
	fake.floor({ workers: [], needs: [] });
	await sleep(50);
	fake.floor({ workers: [{ status: "working" }], needs: [] });
	await sleep(50);
	assert.deepEqual(sent.slice(2), ["https://ntfy.example/up1 floor"]);
});

test("a floor's signature counts work and needs, and names the permissions and questions waiting", () => {
	const at = floorSignature({ workers: [{ status: "working" }, { status: "idle" }] as never, needs: [{ level: 2, kind: "review", task: "a" }, { level: 2, kind: "asks", task: "b" }, { level: 1, kind: "blocked", worker: { host: "kit", terminal: "t2" } }] });
	assert.deepEqual(JSON.parse(at), [1, 3, ["kit/t2", "task:b"]]);
	const prompt = (id: string) => floorSignature({ workers: [{ host: "kit", terminal: "t2", status: "blocked", ask: { id, text: "date" } }] as never, needs: [{ level: 1, kind: "blocked", worker: { host: "kit", terminal: "t2" } }] });
	assert.notEqual(prompt("a"), prompt("b"), "a terminal's next permission is news");
});

test("a reply's number goes to phones that speak replies, and to no other, after a restart too", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const sent: [string, string][] = [];
	const fake = fakeBoards();
	const file = join(tmp.dir, "push.json");
	const make = () => new Pushes({ file, origin: "https://ntfy.example", boards: fake.boards, log: createLogger({ sink: () => {} }), post: async (url, init) => { sent.push([url, String(init.body)]); return { ok: true, status: 200 }; }, debounceMs: 30 });
	const pushes = make();
	pushes.register("old", "https://ntfy.example/old", true);
	pushes.register("gem", "https://ntfy.example/gem", true);
	pushes.reply("41");
	assert.deepEqual(sent, [], "an older app would take it for the agenda's");
	pushes.register("gem", "https://ntfy.example/gem", true, true);
	pushes.stop();
	const again = make();
	t.after(() => again.stop());
	again.reply("42");
	again.reply("42#w0");
	again.patter("43");
	assert.equal(sent.length, 3);
	assert.deepEqual([sent[0]![0], sent[1]![0], sent[2]![0]], ["https://ntfy.example/gem", "https://ntfy.example/gem", "https://ntfy.example/gem"]);
	const [, id, at] = /^reply (\d+) (\d+)$/.exec(sent[0]![1])!;
	assert.ok(id === "42" && Math.abs(Date.now() - Number(at)) < 5000);
	assert.match(sent[1]![1], /^reply 42#w0 \d+$/);
	assert.match(sent[2]![1], /^patter 43 \d+$/);
	again.register("gem", "https://ntfy.example/gem", true);
	again.reply("44");
	again.patter("45");
	assert.equal(sent.length, 3, "and it can stop taking them");
});

test("only opted-in floor reads get current announcement IDs, and replacing a result triggers a new floor push", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const fake = fakeBoards();
	const at = Date.now();
	const result = (since: number) => ({ workers: [], needs: [{ level: 2 as const, kind: "review" as const, task: "hinge", since }],
		tasks: { hinge: { key: "hinge", file: "projects/shed/shed.org", title: "Gate hinge", agent: "moss", sessions: [], tags: [] } } });
	assert.notEqual(floorSignature(result(at)), floorSignature(result(at - 1)));
	fake.floor(result(at));
	await openTestDaemon({ ...tmp, faux: fauxProvider(), boards: { ...fake.boards, stop() {} } as unknown as import("../src/board.ts").Boards });
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	const read = async (announcements?: boolean) => {
		const reply = await client.request({ op: "agents", requestId: randomUUID(), ...(announcements ? { announcements } : {}) });
		assert.equal(reply.type, "agents");
		return reply.announcements;
	};
	assert.equal(await read(), undefined);
	const events = await read(true);
	assert.equal(events?.length, 1);
	assert.equal(events?.[0]?.kind, "review");
	fake.floor({ workers: [], needs: [] });
	assert.deepEqual(await read(true), []);
});
