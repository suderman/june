// The desktop's offline outbox and read cache (Offline Stage 5): readcache.mjs's bounds, privacy and hidden
// reconciliation; outbox.sh and cache.sh keeping files private and whole; and, in Quickshell offscreen, the real
// OutboxKeeper, ReadCache, DraftKeeper and Connection against a scripted WebSocket daemon: a Send kept on disk before
// the draft goes, a restart mid-send, FIFO with one in flight, a lost answer, a failed entry passed over, a busy turn's
// fold, an explicit refusal against a mere close, and an older daemon. The state lives in temporary directories.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm, stat, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { WebSocketServer } from "ws";
import * as Cache from "../desktop/readcache.mjs";

const DAY = 24 * 3600000;
const mode = async (path) => (await stat(path)).mode & 0o777;

test("the read cache keeps only what a simple client shows, idle", () => {
	const items = [
		{ kind: "user", id: "u1", source: "gui", text: "hi", ref: "out-a", writtenLabel: "written Sat 09:12 · arrived 11:47" },
		{ kind: "assistant", id: "a1", text: "half a rep", streaming: true, answers: "gui", thinking: "secret plans", artContext: { said: "x", earlier: [] }, alert: "desktop" },
		{ kind: "tool", id: "t1", name: "read", summary: "path=x", status: "done", output: "the whole file" },
		{ kind: "tool", id: "t2", name: "bash", summary: "", status: "running" },
		{ kind: "assistant", id: "p1", text: "a private check", streaming: false, answers: "", private: true },
		{ kind: "patter", id: "pt", text: "hmm" },
		{ kind: "mystery", id: "m" },
	];
	assert.deepEqual(Cache.simpleItems(items), [
		{ kind: "user", id: "u1", source: "gui", text: "hi", ref: "out-a", writtenLabel: "written Sat 09:12 · arrived 11:47" },
		{ kind: "assistant", id: "a1", text: "half a rep", streaming: false, answers: "gui" },
		{ kind: "tool", id: "t1", name: "read", summary: "path=x", status: "done" },
		{ kind: "patter", id: "pt", text: "hmm" },
	]);
	assert.deepEqual(Cache.idleState({ running: true, compacting: true, background: 3, queued: 2, following: 4, follows: [{ title: "x", signal: "WORK" }], expression: "smile", model: "m", hidden: "h1" }), { running: false, background: 0, queued: 0, model: "m", compacting: false, expression: "smile", following: 0 });
	const agents = { harnesses: [{ name: "claude", battery: { level: 3 } }], roster: [{ slug: "cid", battery: 1, status: "idle" }], working: [], hosts: [{ host: "kit", harnesses: [{ harness: "agy", battery: { weekly: 15 } }] }, { host: "cog", ok: false }] };
	assert.deepEqual(Cache.simpleAgents(agents), { harnesses: [{ name: "claude" }], roster: [{ slug: "cid", status: "idle" }], working: [], hosts: [{ host: "kit", harnesses: [{ harness: "agy" }] }, { host: "cog", ok: false }] });
	assert.equal(agents.roster[0].battery, 1, "the board on show is not changed");
});

test("the read cache stays within a week, seven opened days and 2 MB", () => {
	const now = Date.UTC(2026, 11, 1, 12);
	let r = Cache.empty();
	for (let d = 1; d <= 9; d++) r = Cache.keepDay(r, `2026-11-${String(d).padStart(2, "0")}`, [{ kind: "user", id: `u${d}`, text: "x" }], now);
	assert.deepEqual(Object.keys(r.opened).sort(), ["2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08", "2026-11-09"], "the newest seven dates");
	// A week after its fetch a part goes, whatever date it is for; a fresher one stays.
	r = Cache.keep(r, "agenda", { tasks: {} }, "rev-a", now - 7 * DAY - 1);
	r = Cache.keep(r, "agents", { roster: [] }, "rev-b", now - 6 * DAY);
	const expired = Cache.expire(r, now);
	assert.equal(expired.agenda, undefined);
	assert.equal(expired.agents.revision, "rev-b");
	assert.equal(Cache.expire(expired, now), null, "nothing more to expire");
	assert.equal(Cache.day(expired, "2026-11-03")[0].id, "u3");
	assert.equal(Cache.day(expired, "2026-11-01"), null);
	// Over 2 MB: the oldest opened day goes first, then the part fetched longest ago.
	const big = "x".repeat(400000);
	let b = Cache.empty();
	for (let d = 1; d <= 5; d++) b = Cache.keepDay(b, `2026-11-0${d}`, [{ kind: "user", id: `u${d}`, text: big }], now);
	b = Cache.keep(b, "chat", { items: [{ kind: "user", id: "c", text: big }], state: {} }, "", now);
	assert.ok(JSON.stringify(b).length <= Cache.MAX_BYTES);
	assert.equal(Cache.day(b, "2026-11-01"), null, "the oldest day went");
	assert.ok(Cache.day(b, "2026-11-05"), "the newest stayed");
	assert.ok(b.chat, "the chat stayed while days could go");
	const alone = Cache.keep(Cache.empty(), "chat", { items: [{ kind: "user", id: "c", text: "y".repeat(Cache.MAX_BYTES) }] }, "", now);
	assert.equal(alone.chat, undefined, "a part too large alone is never kept");
	// A damaged or foreign file is an empty cache.
	assert.deepEqual(Cache.parse("{not json", now), Cache.empty());
	assert.deepEqual(Cache.parse(JSON.stringify({ version: 2, chat: {} }), now), Cache.empty());
	assert.equal(Cache.parse(Cache.serialize(expired), now).agents.revision, "rev-b");
});

test("a moved hidden revision drops the chat and every day before anything is shown or kept", () => {
	const now = Date.UTC(2026, 11, 1, 12);
	let r = Cache.reconcile(Cache.empty(), "h1");
	r = Cache.keep(r, "chat", { items: [{ kind: "user", id: "u", text: "now hidden" }], state: {} }, "h1", now);
	r = Cache.keep(r, "days", { days: [{ date: "2026-11-30", count: 2 }], today: "2026-12-01" }, "", now);
	r = Cache.keepDay(r, "2026-11-30", [{ kind: "user", id: "v", text: "hidden too" }], now);
	r = Cache.keep(r, "agenda", { tasks: {} }, "rev", now);
	assert.equal(Cache.reconcile(r, "h1"), null, "the same revision keeps all");
	const moved = Cache.reconcile(r, "h2");
	assert.deepEqual(Object.keys(moved).sort(), ["agenda", "hidden", "version"]);
	assert.equal(moved.hidden, "h2");
	assert.equal(Cache.view(moved), null);
	assert.equal(Cache.days(moved), null);
	assert.equal(Cache.hasReads(moved), true, "the agenda holds no conversation and stays");
	// The cached view is idle and says nothing live.
	const v = Cache.view(Cache.keep(r, "chat", { items: [{ kind: "assistant", id: "a", text: "t", streaming: true, answers: "" }], state: { running: true } }, "h1", now));
	assert.equal(v.items[0].streaming, false);
	assert.equal(v.state.running, false);
});

test("what was kept while a cache loaded goes over the disk's record, which keeps its own reconciled revision", () => {
	const now = Date.UTC(2026, 11, 1, 12);
	let disk = Cache.reconcile(Cache.empty(), "h1");
	disk = Cache.keep(disk, "agenda", { tasks: {} }, "rev-old", now - 1000);
	disk = Cache.keep(disk, "agents", { roster: [] }, "agents-old", now - 1000);
	disk = Cache.keepDay(disk, "2026-11-29", [{ kind: "user", id: "a", text: "kept" }], now - 1000);
	let fresh = Cache.keep(Cache.empty(), "agenda", { tasks: {} }, "rev-new", now);
	fresh = Cache.keepDay(fresh, "2026-11-30", [{ kind: "user", id: "b", text: "new" }], now);
	const merged = Cache.merge(disk, fresh);
	assert.equal(merged.hidden, "h1");
	assert.equal(merged.agenda.revision, "rev-new");
	assert.equal(merged.agents.revision, "agents-old");
	assert.deepEqual(Object.keys(merged.opened).sort(), ["2026-11-29", "2026-11-30"]);
	assert.deepEqual(Cache.merge(disk, Cache.empty()), disk, "nothing fresh leaves the disk's as it was");
});

test("the masthead says honestly what the desktop has while offline", () => {
	const at = new Date(2026, 10, 28, 14, 32).getTime();
	assert.equal(Cache.offlineLine({ refused: false, waiting: 0, fetchedAt: at, everLinked: true, host: "kit" }), "offline · as of Sat 14:32");
	assert.equal(Cache.offlineLine({ refused: false, waiting: 2, fetchedAt: at, everLinked: false, host: "kit" }), "offline · as of Sat 14:32 · 2 messages waiting");
	assert.equal(Cache.offlineLine({ refused: false, waiting: 0, fetchedAt: 0, everLinked: false, host: "kit" }), "Not connected to June yet; nothing saved on this device");
	assert.equal(Cache.offlineLine({ refused: false, waiting: 1, fetchedAt: 0, everLinked: true, host: "kit" }), "reconnecting to kit… · 1 message waiting");
	assert.equal(Cache.offlineLine({ refused: false, waiting: 2, fetchedAt: 0, everLinked: false, host: "kit" }), "Not connected to June yet · 2 messages waiting", "never says nothing is saved while messages wait");
	assert.equal(Cache.offlineLine({ refused: true, waiting: 2, fetchedAt: at, everLinked: true, host: "kit" }), "pairing needed; 2 messages waiting");
});

async function run(script, args, env, input = "") {
	const child = spawn("bash", [new URL(`../desktop/${script}`, import.meta.url).pathname, ...args], { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] });
	let stdout = "";
	let stderr = "";
	child.stdout.on("data", (d) => { stdout += d; });
	child.stderr.on("data", (d) => { stderr += d; });
	child.stdin.on("error", () => {});
	child.stdin.end(input);
	const [code] = await once(child, "close");
	return { code, stdout, stderr };
}

test("outbox.sh keeps the list and each entry's bytes private and whole, and lets go of what no entry names", async (t) => {
	const base = await mkdtemp(join(tmpdir(), "june-outbox-sh-"));
	t.after(() => rm(base, { recursive: true, force: true }));
	const env = { XDG_STATE_HOME: base, JUNE_DESKTOP_OUTBOX: "", TZ: ":America/Edmonton" };
	const dir = join(base, "june-desktop", "outbox");
	assert.equal((await run("outbox.sh", ["put", "out-a", "k1"], env, Buffer.from("picture bytes").toString("base64"))).code, 0);
	assert.equal((await run("outbox.sh", ["save", "out-a"], env, '{"v":1,"entries":[]}')).code, 0);
	assert.equal(await mode(join(base, "june-desktop")), 0o700);
	assert.equal(await mode(dir), 0o700);
	assert.equal(await mode(join(dir, "out-a")), 0o700);
	assert.equal(await mode(join(dir, "queue.json")), 0o600);
	assert.equal(await mode(join(dir, "out-a", "k1")), 0o600);
	assert.equal(await readFile(join(dir, "out-a", "k1"), "utf8"), "picture bytes");
	const loaded = (await run("outbox.sh", ["load"], env)).stdout.split("\n");
	assert.deepEqual(loaded.slice(0, 3), ["zone\tAmerica/Edmonton", 'outbox\t{"v":1,"entries":[]}', `file\tout-a\tk1\t${Buffer.from("picture bytes").toString("base64")}`]);
	// Crash leftovers and a folder no entry names go with the next save; a named folder stays.
	await writeFile(join(dir, ".save.crash"), "half");
	await writeFile(join(dir, "out-a", ".put.crash"), "half");
	await run("outbox.sh", ["put", "out-b", "k2"], env, "YWJj");
	assert.equal((await run("outbox.sh", ["save", "out-b"], env, '{"v":1,"entries":[]}')).code, 0);
	assert.deepEqual((await readdir(dir)).sort(), [".lock", "out-b", "queue.json"]);
	// Refused: a bad id or key, and bytes that are not base64, write nothing.
	assert.equal((await run("outbox.sh", ["put", "../x", "k"], env, "YQ==")).code, 2);
	assert.equal((await run("outbox.sh", ["put", "out-c", "a/b"], env, "YQ==")).code, 2);
	assert.equal((await run("outbox.sh", ["put", "out-c", "k"], env, "%%%")).code, 1);
	assert.deepEqual((await readdir(join(dir, "out-c"))).filter((f) => !f.startsWith(".")), []);
	// An empty list removes the list and every folder.
	assert.equal((await run("outbox.sh", ["save"], env, "")).code, 0);
	assert.deepEqual(await readdir(dir), [".lock"]);
	assert.deepEqual((await run("outbox.sh", ["load"], env)).stdout, "zone\tAmerica/Edmonton\n");
});

test("cache.sh keeps one pairing's cache private, removes the others on load, and drops on request", async (t) => {
	const base = await mkdtemp(join(tmpdir(), "june-cache-sh-"));
	t.after(() => rm(base, { recursive: true, force: true }));
	const env = { XDG_STATE_HOME: base, JUNE_DESKTOP_CACHE: "" };
	const dir = join(base, "june-desktop", "cache");
	const a = "0123456789abcdef0123456789abcdef";
	const b = "fedcba9876543210fedcba9876543210";
	assert.equal((await run("cache.sh", ["save", a], env, '{"version":1,"hidden":""}')).code, 0);
	assert.equal((await run("cache.sh", ["save", b], env, '{"version":1,"hidden":"x"}')).code, 0);
	assert.equal(await mode(dir), 0o700);
	assert.equal(await mode(join(dir, `${a}.json`)), 0o600);
	assert.equal((await run("cache.sh", ["load", b], env)).stdout, '{"version":1,"hidden":"x"}\n');
	assert.deepEqual(await readdir(dir), [`${b}.json`], "another pairing's cache goes");
	assert.equal((await run("cache.sh", ["save", "not-a-key"], env, "{}")).code, 2);
	assert.equal((await run("cache.sh", ["save", b], env, "x".repeat(2300000))).code, 1, "too large is refused");
	assert.equal((await run("cache.sh", ["load", b], env)).stdout, '{"version":1,"hidden":"x"}\n', "the old one stays whole");
	assert.equal((await run("cache.sh", ["drop", b], env)).code, 0);
	assert.deepEqual(await readdir(dir), []);
	assert.equal((await run("cache.sh", ["load", b], env)).stdout, "");
});

// A scripted daemon on a local WebSocket: `handle(request, ws, server)` answers each frame after the hello and attach,
// which it answers itself with `features` and an empty view.
async function scriptedDaemon(t, features, handle) {
	const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
	await once(server, "listening");
	const state = { submits: [], hellos: 0, inFlight: 0, overlapped: false, features, handle };
	server.on("connection", (ws) => {
		ws.on("message", (data) => {
			const request = JSON.parse(data.toString());
			if (request.op === "hello") {
				state.hellos += 1;
				// A refused token gets the daemon's frame and a 4401 close at hello, never a hello.
				if (state.refuseHello) { ws.send(JSON.stringify({ type: "error", requestId: request.requestId, code: "unauthorized", message: "This device is not paired with June" })); ws.close(4401); return; }
				ws.send(JSON.stringify({ type: "hello", requestId: request.requestId, device: "cog", protocol: 1, ...(state.features ? { features: state.features } : {}) }));
			} else if (request.op === "attach") ws.send(JSON.stringify({ type: "view", requestId: request.requestId, reset: true, items: [], state: { running: false, background: 0, queued: 0, model: "", compacting: false, expression: "idle", hidden: "h1" }, earlier: false }));
			else if (request.op === "submit") {
				state.submits.push(request);
				if (state.inFlight > 0) state.overlapped = true;
				state.inFlight += 1;
				const answer = (reply) => { state.inFlight -= 1; if (reply) ws.send(JSON.stringify(reply)); };
				state.handle(request, ws, answer, state);
			}
		});
	});
	t.after(() => { for (const ws of server.clients) ws.terminate(); server.close(); });
	return { url: `ws://127.0.0.1:${server.address().port}`, state, server };
}

// One Quickshell run of the desktop's offline parts as shell.qml wires them: Connection to `url`, OutboxKeeper fed
// every frame and every view's refs, ReadCache, and DraftKeeper held while a Send is kept. `steps` runs once all have
// loaded; it reports with report() and ends with Qt.quit().
async function quickshell(t, dir, url, steps, { env: extraEnv = {}, failing = false, token = "test-token", started = null, draftScript = "", outboxScript = "", early = "", draftFailing = false, cacheKey = "0123456789abcdef0123456789abcdef", cacheScript = "" } = {}) {
	const source = new URL("../desktop", import.meta.url).href;
	await writeFile(join(dir, "shell.qml"), `
import QtQuick
import Quickshell
import ${JSON.stringify(source)}
import ${JSON.stringify(new URL("../desktop/outbox.mjs", import.meta.url).href)} as Outbox
import ${JSON.stringify(new URL("../desktop/strip.mjs", import.meta.url).href)} as Strip
ShellRoot {
  Item {
    id: root
    property string draft: ""
    property var outbox: []
    property var view: Strip.emptyView()
    property var said: []
    function say(text) { root.said = root.said.concat([text]); }
    property var frames: []
    Connection {
      id: link
      url: ${JSON.stringify(url)}
      token: () => ${JSON.stringify(token)}
      retryMs: 100
      onReceived: reply => {
        root.frames = root.frames.concat([reply.type + (reply.code ? ":" + reply.code : "")]);
        keeper.receive(reply);
        if (reply.type === "view") { root.view = Strip.applyView(root.view, reply); keeper.fold(root.view.items); }
      }
    }
    ReadCache { id: cache; key: ${JSON.stringify(cacheKey)}; live: false; delay: 50${cacheScript ? `; script: ${JSON.stringify(cacheScript)}` : ""} }
    OutboxKeeper { id: keeper; linked: link.linked; send: request => link.send(request); answerMs: 1500; retryMs: 200${outboxScript ? `; script: ${JSON.stringify(outboxScript)}` : ""} }
    DraftKeeper {
      id: draftKeeper
      draft: root.draft
      outbox: root.outbox
      delay: 50
      holds: handoff.keeping${draftScript ? `; script: ${JSON.stringify(draftScript)}` : ""}
      onRestored: (text, outbox) => { root.outbox = outbox; root.draft = text; }
    }
    // shell.qml's Send and Edit, by the same Handoff.qml it uses.
    Handoff { id: handoff; host: root; keeper: keeper; drafts: draftKeeper; onKept: (words, ok) => root.kept.push([words, ok]) }
    property var kept: []
    // A message from a compose bar, as shell.qml's submit gives it to Handoff, and the bar clearing on true.
    function send(text, followUp) {
      if (!handoff.send(text, root.outbox, followUp)) return false;
      root.draft = "";
      return true;
    }
    function edit(id) { return handoff.edit(id); }
    function states() { return keeper.entries.map(e => [e.id.slice(0, 12), e.text, e.state, e.attempts, e.error]); }
    function report(what) { console.log("REPORT " + JSON.stringify(what)); }
    function after(test, then) {
      const timer = Qt.createQmlObject("import QtQuick; Timer { interval: 20; repeat: true }", root);
      let waited = 0;
      timer.triggered.connect(() => {
        waited += 20;
        if (!test() && waited < 8000) return;
        timer.stop();
        if (waited >= 8000) { console.error("TIMED_OUT " + JSON.stringify(root.states()) + " refused=" + keeper.refused + " jobs=" + keeper.jobs.length + " settled=" + keeper.settled + " frames=" + JSON.stringify(root.frames)); Qt.quit(); return; }
        // A step that throws ends the run at once, as a failure, rather than leaving the client running.
        try { then(); } catch (e) { console.error("STEP_FAILED " + e); Qt.quit(); }
      });
      timer.start();
    }
    Component.onCompleted: { ${early} after(() => keeper.loaded && draftKeeper.settled && cache.loaded, () => { ${steps} }); }
  }
}
`);
	const child = spawn(process.env.JUNE_TEST_QS, ["-p", join(dir, "shell.qml")], {
		env: { ...process.env, XDG_STATE_HOME: join(dir, "state"), XDG_RUNTIME_DIR: dir, WAYLAND_DISPLAY: "", QS_DISABLE_CRASH_HANDLER: "1", QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1", TZ: ":America/Edmonton", ...extraEnv },
		stdio: ["ignore", "pipe", "pipe"],
	});
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; if (process.env.QS_DEBUG) process.stderr.write(data); });
	t.after(() => child.kill());
	// A test that kills the client itself (SIGKILL, as a crash) reads the disk afterwards instead.
	if (started) started(child);
	const [code, signal] = await once(child, "close");
	if (signal === "SIGKILL") return { killed: true, output };
	assert.equal(code, 0, output);
	assert.doesNotMatch(output, /TIMED_OUT|STEP_FAILED|TypeError|ReferenceError|Unable to assign/, output);
	assert.equal(/draft\.sh .*failed/.test(output), draftFailing, output);
	assert.equal(/outbox\.sh .*failed/.test(output), failing, output);
	return Object.assign({}, ...output.split("\n").filter((l) => l.includes("REPORT ")).map((l) => JSON.parse(l.slice(l.indexOf("REPORT ") + 7))));
}

const qs = !process.env.JUNE_TEST_QS;
const ACCEPT = (n) => (request, ws, answer) => answer({ type: "accepted", requestId: request.requestId, submissionId: n });

test("Quickshell: Sends offline are kept on disk before the draft goes, survive a restart mid-send, and go in order with one in flight", { skip: qs, timeout: 90000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-offline-qs-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const outboxDir = join(dir, "state", "june-desktop", "outbox");
	const draftDir = join(dir, "state", "june-desktop", "draft");
	const picture = Buffer.from("ffd8ffe000104a464946", "hex").toString("base64");

	// Offline (nothing listens): three Sends, the second with a picture. Each is on disk before its callback; the draft
	// is gone from disk only after; nothing went anywhere.
	const first = await quickshell(t, dir, "ws://127.0.0.1:9", `
      root.draft = "one";
      root.send(root.draft, false);
      root.outbox = [{ key: "pic1", kind: "picture", name: "shot.jpg", mimeType: "image/jpeg", size: 10, data: ${JSON.stringify(picture)} }];
      root.draft = "two";
      root.send(root.draft, false);
      root.draft = "three";
      root.send(root.draft, true);
      after(() => root.kept.length === 3 && keeper.settled && draftKeeper.settled, () => {
        report({ kept: root.kept, states: root.states(), linked: link.linked, zone: keeper.zone });
        Qt.quit();
      });
    `);
	assert.deepEqual(first.kept, [["one", true], ["two", true], ["three", true]]);
	assert.deepEqual(first.states.map((s) => [s[1], s[2], s[3]]), [["one", "queued", 0], ["two", "queued", 0], ["three", "queued", 0]]);
	assert.equal(first.zone, "America/Edmonton");
	const saved = JSON.parse(await readFile(join(outboxDir, "queue.json"), "utf8"));
	assert.deepEqual(saved.entries.map((e) => [e.text, e.whenBusy, e.files.length]), [["one", "steer", 0], ["two", "steer", 1], ["three", "followUp", 0]]);
	assert.match(saved.entries[0].id, /^out-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
	assert.equal(await mode(outboxDir), 0o700);
	assert.equal(await mode(join(outboxDir, "queue.json")), 0o600);
	assert.equal(await readFile(join(outboxDir, saved.entries[1].id, "pic1"), "base64"), picture);
	assert.doesNotMatch(JSON.stringify(saved), new RegExp(picture.slice(0, 12)), "no bytes in the list");
	assert.deepEqual((await readdir(draftDir).catch(() => [])).filter((f) => f === "draft.json"), [], "no draft left");

	// Back online. The daemon drops the link instead of answering "one" (a lost answer), then answers it, refuses "two"
	// (a picture its model cannot see) and accepts "three"; then the conversation shows "one" and "three".
	const ids = saved.entries.map((e) => e.id);
	let dropped = false;
	let refusedPicture = false;
	const daemon = await scriptedDaemon(t, ["written", "capture", "hidden", "unauthorized"], (request, ws, answer, state) => {
		if (request.requestId === ids[0] && !dropped) { dropped = true; state.inFlight -= 1; ws.terminate(); return; }
		if (request.requestId === ids[1] && !refusedPicture) { refusedPicture = true; answer({ type: "error", requestId: request.requestId, message: "The current model does not support images" }); return; }
		answer({ type: "accepted", requestId: request.requestId, submissionId: state.submits.length });
		if (request.requestId === ids[2]) ws.send(JSON.stringify({ type: "view", changes: [{ op: "put", item: { kind: "user", id: "u1", source: "gui", text: "one", ref: ids[0] }, after: null }, { op: "put", item: { kind: "user", id: "u3", source: "gui", text: "three", ref: ids[2], writtenLabel: "written 09:12 · arrived 11:47" }, after: "u1" }] }));
	});
	const second = await quickshell(t, dir, daemon.url, `
      after(() => keeper.entries.filter(e => e.state === Outbox.DONE).length === 2 && keeper.flight === "" && keeper.settled, () => {
        report({ states: root.states(), pending: Outbox.pending(keeper.entries, Date.now(), keeper.flying).map(p => [p.text, p.status, p.retry, p.edit]) });
        keeper.retry(keeper.entries[1].id);
        after(() => keeper.entries[2].state === Outbox.ACCEPTED && keeper.settled, () => { report({ retried: root.states() }); Qt.quit(); });
      });
    `);
	assert.equal(daemon.state.overlapped, false, "one in flight at a time");
	assert.deepEqual(daemon.state.submits.map((s) => ids.indexOf(s.requestId)), [0, 0, 1, 2, 1], "FIFO, the lost answer resent under its id, the refused one passed over, then retried");
	for (const s of daemon.state.submits) {
		assert.equal(s.source, "gui");
		assert.equal(s.age, undefined, "the desktop sends no monotonic age");
		assert.equal(typeof s.writtenAt, "number");
		assert.equal(typeof s.sendingAt, "number");
		assert.equal(s.writtenZone, "America/Edmonton");
	}
	assert.equal(daemon.state.submits[2].images.length, 1);
	assert.equal(daemon.state.submits[2].images[0].data, picture);
	assert.deepEqual(second.states.map((s) => [s[1], s[2], s[3]]), [["", "done", 2], ["two", "failed", 1], ["", "done", 1]], "folded entries are tombstones without words");
	assert.deepEqual(second.pending, [["two", "not sent: The current model does not support images", true, true]]);
	assert.deepEqual(second.retried.map((s) => [s[1], s[2]]), [["", "done"], ["", "done"], ["two", "accepted"]], "Retry keeps its id and goes after what waits");
	const after = JSON.parse(await readFile(join(outboxDir, "queue.json"), "utf8"));
	assert.deepEqual((await readdir(outboxDir)).filter((f) => f.startsWith("out-")), [ids[1]], "only the delivered picture's folder, until it folds");
	assert.equal(after.entries.find((e) => e.id === ids[0]).text, "");
});

test("Quickshell: the daemon's unauthorized frame pauses delivery and keeps everything; a close alone does not; an older daemon gets plain submits", { skip: qs, timeout: 90000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-offline-qs-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const outboxDir = join(dir, "state", "june-desktop", "outbox");
	let refusing = true;
	const daemon = await scriptedDaemon(t, ["written", "capture", "hidden", "unauthorized"], (request, ws, answer, state) => {
		// Revoked while connected: the frame without a request id, then the close; from then on the hello is refused.
		if (refusing) { state.inFlight -= 1; state.refuseHello = true; ws.send(JSON.stringify({ type: "error", code: "unauthorized", message: "This device is not paired with June" })); ws.close(4401); return; }
		answer({ type: "accepted", requestId: request.requestId, submissionId: 1 });
	});
	const refused = await quickshell(t, dir, daemon.url, `
      root.send("one", false);
      root.send("two", false);
      after(() => keeper.refused && keeper.settled, () => { report({ states: root.states(), refused: keeper.refused }); Qt.quit(); });
    `);
	assert.equal(refused.refused, true);
	assert.deepEqual(refused.states.map((s) => [s[1], s[2]]), [["one", "queued"], ["two", "queued"]], "nothing lost or failed");
	assert.equal(daemon.state.submits.length, 1, "delivery paused after the refusal");
	assert.match(await readFile(join(outboxDir, "queue.json"), "utf8"), /"refused":"refused"/);
	// Paired again: the next hello resumes, and both go in order.
	refusing = false;
	daemon.state.refuseHello = false;
	const resumed = await quickshell(t, dir, daemon.url, `
      after(() => keeper.entries.every(e => e.state === Outbox.ACCEPTED) && keeper.settled, () => { report({ states: root.states(), refused: keeper.refused }); Qt.quit(); });
    `);
	assert.equal(resumed.refused, false);
	assert.deepEqual(daemon.state.submits.slice(1).map((s) => s.text), ["one", "two"]);

	// A daemon that closes without the frame (a restart, a 4401 for a slow hello, a proxy): out of reach only.
	const dir2 = await mkdtemp(join(tmpdir(), "june-offline-qs-"));
	t.after(() => rm(dir2, { recursive: true, force: true }));
	const closing = await scriptedDaemon(t, ["written", "capture", "hidden", "unauthorized"], (request, ws, answer, state) => { state.inFlight -= 1; ws.close(4401); });
	const closed = await quickshell(t, dir2, closing.url, `
      root.send("still here", false);
      after(() => keeper.entries.length === 1 && keeper.entries[0].attempts >= 2 && keeper.flight === "" && keeper.settled, () => { report({ states: root.states(), refused: keeper.refused }); Qt.quit(); });
    `);
	assert.equal(closed.refused, false);
	assert.equal(closed.states[0][2], "queued");

	// An older daemon, whose hello lists no features: a plain submit under the same stable id, no clock fields.
	const dir3 = await mkdtemp(join(tmpdir(), "june-offline-qs-"));
	t.after(() => rm(dir3, { recursive: true, force: true }));
	const old = await scriptedDaemon(t, null, ACCEPT(5));
	await quickshell(t, dir3, old.url, `
      root.send("hello old June", false);
      after(() => keeper.entries.length === 1 && keeper.entries[0].state === Outbox.ACCEPTED && keeper.settled, () => Qt.quit());
    `);
	assert.deepEqual(Object.keys(old.state.submits[0]).sort(), ["op", "requestId", "source", "text", "whenBusy"]);
	assert.match(old.state.submits[0].requestId, /^out-/);
});

test("Quickshell: a Send the outbox cannot keep stays in the draft, on disk", { skip: qs, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-offline-qs-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	// The outbox's place is a file, so outbox.sh cannot write there.
	await mkdir(join(dir, "state", "june-desktop"), { recursive: true });
	const blocked = join(dir, "blocked");
	await writeFile(blocked, "not a directory");
	const out = await quickshell(t, dir, "ws://127.0.0.1:9", `
      root.draft = "keep me";
      root.send(root.draft, false);
      after(() => root.kept.length === 1 && handoff.keeping === 0 && draftKeeper.settled && keeper.settled, () => { report({ kept: root.kept, draft: root.draft, entries: keeper.entries.length }); Qt.quit(); });
    `, { env: { JUNE_DESKTOP_OUTBOX: join(blocked, "outbox") }, failing: true });
	assert.deepEqual(out, { kept: [["keep me", false]], draft: "keep me", entries: 0 });
	const draft = JSON.parse(await readFile(join(dir, "state", "june-desktop", "draft", "draft.json"), "utf8"));
	assert.equal(draft.text, "keep me");
});

test("Quickshell: a client killed with a submit in flight sends it again under the same id when it comes back", { skip: qs, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-offline-qs-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	let client = null;
	let answering = false;
	const daemon = await scriptedDaemon(t, ["written", "capture", "hidden", "unauthorized"], (request, ws, answer, state) => {
		// The first attempt reaches June's side, and the client dies before any answer.
		if (!answering) { state.inFlight -= 1; client.kill("SIGKILL"); return; }
		answer({ type: "accepted", requestId: request.requestId, submissionId: 9 });
	});
	const crashed = await quickshell(t, dir, daemon.url, `root.send("written before the crash", false);`, { started: (child) => { client = child; } });
	assert.equal(crashed.killed, true);
	const onDisk = JSON.parse(await readFile(join(dir, "state", "june-desktop", "outbox", "queue.json"), "utf8")).entries;
	assert.deepEqual(onDisk.map((e) => [e.text, e.state, e.attempts]), [["written before the crash", "sending", 1]], "marked sending on disk before it went");
	answering = true;
	const back = await quickshell(t, dir, daemon.url, `
      after(() => keeper.entries.length === 1 && keeper.entries[0].state === Outbox.ACCEPTED && keeper.settled, () => { report({ states: root.states() }); Qt.quit(); });
    `);
	assert.deepEqual(back.states.map((s) => [s[1], s[2], s[3]]), [["written before the crash", "accepted", 2]]);
	assert.deepEqual(daemon.state.submits.map((s) => s.requestId), [onDisk[0].id, onDisk[0].id], "the same id both times");
	assert.ok(daemon.state.submits[1].sendingAt >= daemon.state.submits[0].sendingAt);
	assert.equal(daemon.state.submits[1].writtenAt, daemon.state.submits[0].writtenAt, "the written time is the Send's, not the resend's");
});

test("Quickshell against June's daemon: a message sent while she is busy keeps its words until her fold shows it", { skip: qs, timeout: 90000 }, async (t) => {
	const { fauxAssistantMessage, fauxProvider } = await import("@earendil-works/pi-ai");
	const { Client } = await import("../src/protocol.ts");
	const { openTestDaemon, tempDir } = await import("./helpers.ts");
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const faux = fauxProvider({ tokensPerSecond: 40 });
	faux.setResponses([fauxAssistantMessage(`${"thinking it over ".repeat(60)}done`), fauxAssistantMessage("and the second")]);
	const daemon = await openTestDaemon({ ...tmp, faux, config: { remote: { port: 0 } } });
	t.after(() => daemon.close());
	const port = (await daemon.status()).remote.port;
	const admin = await Client.open(tmp.paths.socket);
	const token = (await admin.request({ op: "device", requestId: "d", action: "add", name: "cog" })).token;
	admin.close();
	const dir = await mkdtemp(join(tmpdir(), "june-offline-qs-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const out = await quickshell(t, dir, `ws://127.0.0.1:${port}`, `
      after(() => link.linked && keeper.features !== null, () => {
        root.send("first", false);
        after(() => root.view.state.running === true && keeper.entries[0].state === Outbox.DONE, () => {
          root.send("while you work", true);
          after(() => keeper.entries.length === 2 && keeper.entries[1].state === Outbox.ACCEPTED, () => {
            const waiting = { states: root.states(), running: root.view.state.running, shown: root.view.items.filter(i => i.kind === "user").map(i => i.text) };
            after(() => keeper.entries[1].state === Outbox.DONE && keeper.settled, () => {
              report({ waiting: waiting, folded: root.states(), refs: root.view.items.filter(i => i.kind === "user").map(i => [i.text, i.ref === keeper.entries[root.view.items.filter(j => j.kind === "user").indexOf(i)].id]), features: keeper.features });
              Qt.quit();
            });
          });
        });
      });
    `, { token });
	assert.deepEqual(out.features, ["speech", "written", "capture", "hidden", "unauthorized", "june-page", "heading", "edit", "find", "buffers", "archive", "trash", "answer", "image-sources", "thread", "activity", "document", "settle", "snooze", "editor-hosts", "taskbar", "create", "voice", "away", "cast", "lines", "notice", "radio", "radio-more", "read", "suggest", "suggest-session", "recent-files"]);
	assert.equal(out.waiting.running, true, "June was mid-turn when the second was accepted");
	assert.deepEqual(out.waiting.states.map((s) => [s[1], s[2]]), [["", "done"], ["while you work", "accepted"]], "accepted while busy, its words kept");
	assert.deepEqual(out.waiting.shown, ["first"], "the conversation did not show it yet");
	assert.deepEqual(out.folded.map((s) => [s[1], s[2]]), [["", "done"], ["", "done"]]);
	assert.deepEqual(out.refs, [["first", true], ["while you work", true]], "each folded item carries its outbox id as ref");
	const inputs = (await daemon.root.context((await import("@earendil-works/chord/context")).BACKGROUND_CONTEXT)).entries.filter((e) => e.kind === "june.input").map((e) => e.data);
	assert.deepEqual(inputs.map((d) => [d.text, d.source, typeof d.written?.at]), [["first", "gui", "number"], ["while you work", "gui", "number"]]);
});

test("Quickshell: the read cache is kept privately, read back idle after a restart, emptied of conversation when hidden moves, and wiped only on request", { skip: qs, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-offline-qs-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const cacheDir = join(dir, "state", "june-desktop", "cache");
	const file = join(cacheDir, "0123456789abcdef0123456789abcdef.json");
	await mkdir(cacheDir, { recursive: true });
	await writeFile(join(cacheDir, "ffffffffffffffffffffffffffffffff.json"), "{}");
	await quickshell(t, dir, "ws://127.0.0.1:9", `
      cache.keepChat({ items: [{ kind: "assistant", id: "a", text: "too early", streaming: false, answers: "" }], state: {} });
      cache.keep("agenda", { tasks: {} }, "too early");
      cache.boards = true;
      cache.live = true;
      cache.reconcile("h1");
      cache.keepChat({ items: [{ kind: "user", id: "u", source: "gui", text: "hello", ref: "out-x" }, { kind: "assistant", id: "a", text: "half", streaming: true, answers: "gui" }, { kind: "tool", id: "t", name: "bash", summary: "", status: "running" }], state: { running: true, hidden: "h1" } });
      cache.keep("days", { days: [{ date: "2026-11-30", count: 3 }], today: "2026-12-01" }, "");
      cache.keepDay("2026-11-30", [{ kind: "user", id: "v", source: "gui", text: "yesterday" }]);
      cache.keep("agents", { roster: [{ slug: "cid", battery: 4 }] }, "rev");
      after(() => cache.settled, () => Qt.quit());
    `);
	assert.deepEqual(await readdir(cacheDir), ["0123456789abcdef0123456789abcdef.json"], "another pairing's cache went on load");
	assert.equal(await mode(cacheDir), 0o700);
	assert.equal(await mode(file), 0o600);
	const kept = JSON.parse(await readFile(file, "utf8"));
	assert.deepEqual(kept.chat.value.items.map((i) => [i.kind, i.text, i.streaming]), [["user", "hello", undefined], ["assistant", "half", false]], "no running tool, no cursor, nothing kept before it was live");
	assert.equal(kept.chat.value.state.running, false);
	assert.deepEqual(kept.agents.value.roster, [{ slug: "cid" }]);
	assert.equal(kept.agenda, undefined, "no board kept before the daemon's features allow it");
	const back = await quickshell(t, dir, "ws://127.0.0.1:9", `
      const loaded = { chat: cache.record.chat.value.items.length, day: cache.record.opened["2026-11-30"].value[0].text, hidden: cache.record.hidden };
      cache.reconcile("h1");
      const same = Object.keys(cache.record).sort();
      cache.reconcile("h2");
      after(() => cache.settled, () => { report({ loaded: loaded, same: same, moved: Object.keys(cache.record).sort() }); Qt.quit(); });
    `);
	assert.deepEqual(back.loaded, { chat: 2, day: "yesterday", hidden: "h1" });
	assert.deepEqual(back.same, ["agents", "chat", "days", "hidden", "opened", "version"]);
	assert.deepEqual(back.moved, ["agents", "hidden", "version"]);
	assert.deepEqual(Object.keys(JSON.parse(await readFile(file, "utf8"))).sort(), ["agents", "hidden", "version"], "on disk too, before anything else is kept");
	await quickshell(t, dir, "ws://127.0.0.1:9", `cache.wipe(); after(() => cache.settled, () => Qt.quit());`);
	assert.deepEqual(await readdir(cacheDir), []);
});

test("Quickshell: Edit puts a waiting message back into the draft on disk before it leaves the outbox; Delete takes it out", { skip: qs, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-offline-qs-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const outboxDir = join(dir, "state", "june-desktop", "outbox");
	const out = await quickshell(t, dir, "ws://127.0.0.1:9", `
      root.outbox = [{ key: "n1", kind: "file", name: "n.txt", mimeType: "text/plain", size: 3, data: "YWJj" }];
      root.send("edit me", false);
      root.send("delete me", false);
      after(() => root.kept.length === 2 && keeper.settled && draftKeeper.settled, () => {
        const ids = keeper.entries.map(e => e.id);
        root.draft = "typed meanwhile";
        root.edit(ids[0]);
        const heldBack = keeper.flying.indexOf(ids[0]) >= 0 && keeper.entries.length === 2;
        after(() => handoff.editing === "" && keeper.settled && draftKeeper.settled, () => {
          keeper.take(ids[1]);
          after(() => keeper.settled, () => { report({ heldBack: heldBack, draft: root.draft, attached: root.outbox.map(a => [a.name, a.data]), left: keeper.entries.length }); Qt.quit(); });
        });
      });
    `);
	assert.deepEqual(out, { heldBack: true, draft: "edit me\ntyped meanwhile", attached: [["n.txt", "YWJj"]], left: 0 });
	const draft = JSON.parse(await readFile(join(dir, "state", "june-desktop", "draft", "draft.json"), "utf8"));
	assert.equal(draft.text, "edit me\ntyped meanwhile");
	assert.deepEqual(draft.items.map((i) => i.name), ["n.txt"]);
	assert.deepEqual(await readdir(outboxDir), [".lock"], "both entries and their folders gone");
});

// Round 1 review regressions (Grep, of dadee5d): each failure handoff and race the review reproduced.

// A draft.sh that logs each call (its verb and how many bytes it was given) and then runs the real one, refusing any
// write whose input holds `refuse`.
async function loggingDraftScript(dir, refuse = "") {
	const log = join(dir, "draft-calls.log");
	const script = join(dir, "draft-logged.sh");
	const real = new URL("../desktop/draft.sh", import.meta.url).pathname;
	await writeFile(script, `#!/usr/bin/env bash
set -euo pipefail
if [[ \${1:-} == load ]]; then exec bash ${JSON.stringify(real)} "$@"; fi
data=$(cat)
printf '%s %d\\n' "$1" "\${#data}" >> ${JSON.stringify(log)}
${refuse ? `if [[ $data == *${JSON.stringify(refuse)}* ]]; then exit 1; fi` : ""}
printf '%s' "$data" | bash ${JSON.stringify(real)} "$@"
`, { mode: 0o755 });
	return { script, calls: async () => (await readFile(log, "utf8").catch(() => "")).split("\n").filter(Boolean) };
}

test("Quickshell (round 1, 1): a Send the outbox cannot keep never empties the draft on disk, and one refused at once is handled once", { skip: qs, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-offline-qs-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const blocked = join(dir, "blocked");
	await writeFile(blocked, "not a directory");
	const drafts = await loggingDraftScript(dir);
	const draftFile = join(dir, "state", "june-desktop", "draft", "draft.json");
	const out = await quickshell(t, dir, "ws://127.0.0.1:9", `
      root.draft = "keep me safe";
      after(() => draftKeeper.settled, () => {
        report({ before: true });
        root.send(root.draft, false);
        after(() => root.kept.length === 1 && handoff.keeping === 0 && draftKeeper.settled && keeper.settled, () => {
          report({ kept: root.kept, draft: root.draft, said: root.said });
          Qt.quit();
        });
      });
    `, { env: { JUNE_DESKTOP_OUTBOX: join(blocked, "outbox") }, failing: true, draftScript: drafts.script });
	assert.deepEqual(out.kept, [["keep me safe", false]]);
	assert.equal(out.draft, "keep me safe");
	assert.deepEqual(out.said, ["not saved on this device; your balloon is kept"]);
	const saves = (await drafts.calls()).filter((c) => c.startsWith("save"));
	assert.ok(saves.length >= 1);
	assert.deepEqual(saves.filter((c) => c === "save 0"), [], "never an empty save, which would remove the draft");
	assert.equal(JSON.parse(await readFile(draftFile, "utf8")).text, "keep me safe");

	// Refused at once (a list a newer client wrote): the bar keeps its words, the hold lifts once, one notice.
	const once = await quickshell(t, dir, "ws://127.0.0.1:9", `
      keeper.newer = true;
      root.draft = "still here";
      const ok = root.send(root.draft, false);
      after(() => draftKeeper.settled, () => { report({ ok: ok, keeping: handoff.keeping, said: root.said, draft: root.draft, kept: root.kept }); Qt.quit(); });
    `);
	assert.deepEqual(once, { ok: false, keeping: 0, said: ["not saved on this device; your balloon is kept"], draft: "still here", kept: [] });
});

test("Quickshell (round 1, 2): Edit whose draft cannot be written leaves the entry in the outbox and the draft as it was", { skip: qs, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-offline-qs-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	// draft.sh refuses any draft holding the entry's words, as a full disk would.
	const drafts = await loggingDraftScript(dir, "edit me");
	const out = await quickshell(t, dir, "ws://127.0.0.1:9", `
      handoff.send("edit me", [], false);
      after(() => root.kept.length === 1 && keeper.settled, () => {
        root.draft = "typed before";
        after(() => draftKeeper.settled, () => {
          const id = keeper.entries[0].id;
          const started = root.edit(id);
          after(() => handoff.editing === "" && draftKeeper.settled && keeper.settled, () => {
            report({ started: started, draft: root.draft, entries: keeper.entries.map(e => [e.id === id, e.text, e.state]), flying: keeper.flying, said: root.said, editable: Outbox.pending(keeper.entries, Date.now(), keeper.flying)[0].edit });
            Qt.quit();
          });
        });
      });
    `, { draftScript: drafts.script, draftFailing: true });
	assert.equal(out.started, true);
	assert.equal(out.draft, "typed before", "the draft went back to what it was");
	assert.deepEqual(out.entries, [[true, "edit me", "queued"]], "the entry stayed, under its id");
	assert.deepEqual(out.flying, [], "and was let go, to send or edit again");
	assert.equal(out.editable, true);
	assert.deepEqual(out.said, ["the draft could not be saved; the message stays in the outbox"]);
	const queue = JSON.parse(await readFile(join(dir, "state", "june-desktop", "outbox", "queue.json"), "utf8"));
	assert.deepEqual(queue.entries.map((e) => e.text), ["edit me"]);
	assert.equal(JSON.parse(await readFile(join(dir, "state", "june-desktop", "draft", "draft.json"), "utf8")).text, "typed before");
});

test("Quickshell (round 1, 3 and 4): overlapping wipes do not stop the cache, and what is kept while a cache loads is not lost to it", { skip: qs, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-offline-qs-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const cacheDir = join(dir, "state", "june-desktop", "cache");
	const first = "0123456789abcdef0123456789abcdef";
	const second = "fedcba9876543210fedcba9876543210";
	// Two wipes at once (a revocation and the refused reconnect), then a new pairing that keeps a board.
	const wiped = await quickshell(t, dir, "ws://127.0.0.1:9", `
      cache.boards = true;
      cache.keep("agenda", { tasks: {} }, "rev-old");
      after(() => cache.settled, () => {
        cache.wipe();
        cache.wipe();
        cache.key = ${JSON.stringify(second)};
        after(() => cache.settled, () => {
          cache.keep("agenda", { tasks: {} }, "rev-new");
          after(() => cache.settled, () => { report({ revision: cache.record.agenda.revision }); Qt.quit(); });
        });
      });
    `);
	assert.equal(wiped.revision, "rev-new");
	assert.deepEqual(await readdir(cacheDir), [`${second}.json`], "the first pairing's file went, the new one is written");
	assert.equal(JSON.parse(await readFile(join(cacheDir, `${second}.json`), "utf8")).agenda.revision, "rev-new");

	// On disk for a third pairing: an older cache under hidden revision h0, with a chat, an opened day and boards.
	const third = "00112233445566778899aabbccddeeff";
	const now = Date.now();
	const part = (value, revision = "") => ({ fetchedAt: now - 60000, revision, value });
	await writeFile(join(cacheDir, `${third}.json`), JSON.stringify({ version: 1, hidden: "h0", chat: part({ items: [{ kind: "user", id: "o", source: "gui", text: "old, maybe hidden now" }], state: {} }, "h0"), opened: { "2026-11-30": part([{ kind: "user", id: "d", source: "gui", text: "old day" }]) }, agenda: part({ tasks: {} }, "rev-old"), agents: part({ roster: [] }, "agents-old") }), { mode: 0o600 });
	// A cold start whose hello beats the cache's load (slowed here): this link reconciles h1 and keeps the agenda, days
	// and chat while the disk's file is still loading.
	const slow = join(dir, "cache-slow.sh");
	await writeFile(slow, `#!/usr/bin/env bash\nif [[ \${1:-} == load ]]; then sleep 0.5; fi\nexec bash ${JSON.stringify(new URL("../desktop/cache.sh", import.meta.url).pathname)} "$@"\n`, { mode: 0o755 });
	const merged = await quickshell(t, dir, "ws://127.0.0.1:9", `
      after(() => cache.settled, () => { report({ record: cache.record }); Qt.quit(); });
    `, {
		cacheKey: third,
		cacheScript: slow,
		early: `after(() => cache.loading, () => {
        cache.boards = true;
        cache.live = true;
        report({ loading: !cache.loaded });
        cache.reconcile("h1");
        cache.keep("agenda", { tasks: {} }, "rev-new");
        cache.keep("days", { days: [{ date: "2026-12-01", count: 1 }], today: "2026-12-01" }, "");
        cache.keepChat({ items: [{ kind: "user", id: "n", source: "gui", text: "fresh" }], state: {} });
      });`,
	});
	assert.equal(merged.loading, true, "the keeps came while the load ran");
	for (const record of [merged.record, JSON.parse(await readFile(join(cacheDir, `${third}.json`), "utf8"))]) {
		assert.equal(record.hidden, "h1");
		assert.equal(record.agenda.revision, "rev-new", "the fresh board, not the disk's");
		assert.equal(record.agents.revision, "agents-old", "a board kept only on disk stays");
		assert.deepEqual(record.days.value.days, [{ date: "2026-12-01", count: 1 }]);
		assert.deepEqual(record.chat.value.items.map((i) => i.text), ["fresh"]);
		assert.equal(record.opened, undefined, "the disk's day from before h1 went");
	}
});

test("Quickshell (round 1, 5 and 6b): a Send a crash left sending waits and can be edited offline, and a fold before the outbox loaded still lands", { skip: qs, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-offline-qs-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const outboxDir = join(dir, "state", "june-desktop", "outbox");
	await mkdir(outboxDir, { recursive: true, mode: 0o700 });
	const entry = (id, text, state, extra = {}) => ({ v: 1, id, kind: "chat", text, files: [], writtenAt: Date.now() - 60000, writtenZone: "", whenBusy: "steer", state, attempts: 1, error: "", deliveredAt: 0, submissionId: 0, doneAt: 0, ...extra });
	const crashed = "out-11111111-2222-4333-8444-555555555555";
	const folded = "out-66666666-7777-4888-8999-000000000000";
	await writeFile(join(outboxDir, "queue.json"), JSON.stringify({ v: 1, refused: "", entries: [entry(crashed, "left sending", "sending"), entry(folded, "already June's", "accepted", { deliveredAt: Date.now() - 30000, submissionId: 4 })] }), { mode: 0o600 });
	// The outbox loads slowly, and the conversation's first view, which shows the accepted one, comes before it.
	const slow = join(dir, "outbox-slow.sh");
	await writeFile(slow, `#!/usr/bin/env bash\nif [[ \${1:-} == load ]]; then sleep 0.5; fi\nexec bash ${JSON.stringify(new URL("../desktop/outbox.sh", import.meta.url).pathname)} "$@"\n`, { mode: 0o755 });
	const out = await quickshell(t, dir, "ws://127.0.0.1:9", `
      const shown = Outbox.pending(keeper.entries, Date.now(), keeper.flying).map(p => [p.text, p.status.replace(/written .*/, "written"), p.edit]);
      const states = root.states().map(s => [s[1], s[2]]);
      const started = root.edit(${JSON.stringify(crashed)});
      after(() => handoff.editing === "" && draftKeeper.settled && keeper.settled, () => {
        report({ early: early, shown: shown, states: states, started: started, draft: root.draft, left: root.states().map(s => [s[1], s[2]]) });
        Qt.quit();
      });
    `, { outboxScript: slow, early: `keeper.fold([{ kind: "user", id: "u4", source: "gui", text: "already June's", ref: ${JSON.stringify(folded)} }]); const early = !keeper.loaded;` });
	assert.equal(out.early, true, "the fold came before the list loaded");
	assert.deepEqual(out.states, [["left sending", "sending"], ["", "done"]], "the early fold landed once loaded; the interrupted one keeps its state and id");
	assert.deepEqual(out.shown, [["left sending", "waiting for June · written", true]], "an interrupted Send shows as waiting, with edit");
	assert.equal(out.started, true);
	assert.equal(out.draft, "left sending");
	assert.deepEqual(out.left, [["", "done"]]);
});

// Round 2 review regressions (Grep, of ac0ad39).

// A draft.sh whose saves take a while and fail while the file `fails` holds a count above zero (counting down), or
// always while it holds "always".
async function failingDraftScript(dir) {
	const fails = join(dir, "fails");
	const script = join(dir, "draft-failing.sh");
	const real = new URL("../desktop/draft.sh", import.meta.url).pathname;
	await writeFile(fails, "0");
	await writeFile(script, `#!/usr/bin/env bash
set -euo pipefail
if [[ \${1:-} == load ]]; then exec bash ${JSON.stringify(real)} "$@"; fi
data=$(cat)
if [[ \${1:-} == save ]]; then
	sleep 0.4
	n=$(cat ${JSON.stringify(fails)})
	if [[ $n == always ]]; then exit 1; fi
	if (( n > 0 )); then echo $((n - 1)) > ${JSON.stringify(fails)}; exit 1; fi
fi
printf '%s' "$data" | bash ${JSON.stringify(real)} "$@"
`, { mode: 0o755 });
	return { script, fail: (n) => writeFile(fails, String(n)) };
}

for (const [kind, fails] of [["a passing failure", "1"], ["a lasting failure", "always"]]) {
	test(`Quickshell (round 2, 1): Edit while a draft write is already running settles after ${kind} of that write`, { skip: qs, timeout: 60000 }, async (t) => {
		const dir = await mkdtemp(join(tmpdir(), "june-offline-qs-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		const drafts = await failingDraftScript(dir);
		// The draft write in flight when Edit is clicked fails as `fails` says; the outbox is fine.
		const flag = join(dir, "armed");
		await writeFile(join(dir, "arm.sh"), `#!/usr/bin/env bash\nprintf '%s' ${JSON.stringify(fails)} > ${JSON.stringify(join(dir, "fails"))}\ntouch ${JSON.stringify(flag)}\n`, { mode: 0o755 });
		const out = await quickshell(t, dir, "ws://127.0.0.1:9", `
      handoff.send("edit me", [], false);
      after(() => root.kept.length === 1 && keeper.settled && draftKeeper.settled, () => {
        const id = keeper.entries[0].id;
        const arm = Qt.createQmlObject('import Quickshell.Io; Process { command: ["bash", ${JSON.stringify(join(dir, "arm.sh"))}] }', root);
        arm.exited.connect(() => {
          root.draft = "typed before";
          draftKeeper.now();
          after(() => draftKeeper.writing, () => {
            const started = root.edit(id);
            after(() => handoff.editing === "" && draftKeeper.settled && keeper.settled, () => {
              report({ started: started, draft: root.draft, entries: keeper.entries.map(e => [e.id === id, e.text, e.state]), flying: keeper.flying, said: root.said, failed: draftKeeper.failed });
              Qt.quit();
            });
          });
        });
        arm.running = true;
      });
    `, { draftScript: drafts.script, draftFailing: true });
		assert.equal(out.started, true, "Edit began while the earlier write ran");
		assert.deepEqual(out.flying, [], "nothing is left held back");
		if (fails === "1") {
			// The earlier write failed once; Edit's own write then went through, and the entry left the outbox.
			assert.equal(out.failed, false);
			assert.equal(out.draft, "edit me\ntyped before");
			assert.deepEqual(out.entries, []);
			assert.deepEqual(out.said, []);
			assert.equal(JSON.parse(await readFile(join(dir, "state", "june-desktop", "draft", "draft.json"), "utf8")).text, "edit me\ntyped before");
		} else {
			// Every write fails: Edit rolls back, and the entry stays queued under its id, editable again.
			assert.equal(out.failed, true);
			assert.equal(out.draft, "typed before");
			assert.deepEqual(out.entries, [[true, "edit me", "queued"]]);
			assert.deepEqual(out.said, ["the draft could not be saved; the message stays in the outbox"]);
		}
	});
}

test("Quickshell (round 2, 2): a chat kept just before the link drops is still written; a new pairing, a moved revision and a refusal still drop it", { skip: qs, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-offline-qs-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const cacheDir = join(dir, "state", "june-desktop", "cache");
	const key = "0123456789abcdef0123456789abcdef";
	const chatOf = async () => JSON.parse(await readFile(join(cacheDir, `${key}.json`), "utf8")).chat?.value.items.map((i) => i.text);
	const view = (text) => `({ items: [{ kind: "user", id: "u", source: "gui", text: ${JSON.stringify(text)} }], state: {} })`;
	const out = await quickshell(t, dir, "ws://127.0.0.1:9", `
      cache.delay = 400;
      cache.boards = true;
      cache.live = true;
      cache.reconcile("h1");
      cache.keepChat(${view("OLD CHAT")});
      after(() => cache.settled, () => {
        // A reply arrives while live, and the link drops inside the write's pause.
        cache.keepChat(${view("FRESH REPLY")});
        cache.live = false;
        after(() => cache.settled, () => {
          report({ dropped: cache.record.chat.value.items.map(i => i.text), chatView: cache.chatView === null });
          // A moved hidden revision drops a chat kept under the old one, even after the link went.
          cache.live = true;
          cache.keepChat(${view("UNDER H1")});
          cache.live = false;
          cache.reconcile("h2");
          after(() => cache.settled, () => { report({ moved: cache.record.chat === undefined }); Qt.quit(); });
        });
      });
    `);
	assert.deepEqual(out.dropped, ["FRESH REPLY"], "written though the link dropped before the pause ended");
	assert.equal(out.chatView, true);
	assert.equal(out.moved, true);
	assert.equal(await chatOf(), undefined, "and not on disk either");

	// A refusal and a new pairing each drop a chat kept a moment before.
	const later = await quickshell(t, dir, "ws://127.0.0.1:9", `
      cache.delay = 400;
      cache.boards = true;
      cache.live = true;
      cache.reconcile("h2");
      cache.keepChat(${view("BEFORE THE REFUSAL")});
      cache.live = false;
      cache.wipe();
      after(() => cache.settled, () => {
        const refused = cache.record.chat === undefined;
        cache.live = true;
        cache.reconcile("h2");
        cache.keepChat(${view("OLD PAIRING")});
        cache.live = false;
        cache.key = "fedcba9876543210fedcba9876543210";
        after(() => cache.settled, () => { report({ refused: refused, repaired: cache.record.chat === undefined }); Qt.quit(); });
      });
    `);
	assert.deepEqual(later, { refused: true, repaired: true });
	// The refused pairing's file went; the new pairing's holds only the revision this link told, no chat.
	assert.deepEqual(await readdir(cacheDir), ["fedcba9876543210fedcba9876543210.json"]);
	const fresh = JSON.parse(await readFile(join(cacheDir, "fedcba9876543210fedcba9876543210.json"), "utf8"));
	assert.deepEqual(Object.keys(fresh).sort(), ["hidden", "version"]);
});

// Round 3 review notes (Grep, of 5ac481e): two cold-start races.

test("Quickshell (round 3, 1): Edit waits for the saved draft to load, so a failed save cannot drop it or the queued message", { skip: qs, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-offline-qs-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const state = join(dir, "state", "june-desktop");
	await mkdir(join(state, "draft", "files"), { recursive: true, mode: 0o700 });
	await writeFile(join(state, "draft", "draft.json"), JSON.stringify({ v: 1, text: "saved words", items: [] }), { mode: 0o600 });
	await mkdir(join(state, "outbox"), { recursive: true, mode: 0o700 });
	const id = "out-12121212-3434-4565-8787-909090909090";
	await writeFile(join(state, "outbox", "queue.json"), JSON.stringify({ v: 1, refused: "", entries: [{ v: 1, id, kind: "chat", text: "queued words", files: [], writtenAt: Date.now() - 60000, writtenZone: "", whenBusy: "steer", state: "queued", attempts: 0, error: "", deliveredAt: 0, submissionId: 0, doneAt: 0 }] }), { mode: 0o600 });
	// The draft loads slowly and every draft save fails.
	const real = new URL("../desktop/draft.sh", import.meta.url).pathname;
	const script = join(dir, "draft-slow-failing.sh");
	await writeFile(script, `#!/usr/bin/env bash\nif [[ \${1:-} == load ]]; then sleep 1; exec bash ${JSON.stringify(real)} "$@"; fi\ncat >/dev/null\nexit 1\n`, { mode: 0o755 });
	const out = await quickshell(t, dir, "ws://127.0.0.1:9", `
      report({ draft: root.draft, entries: keeper.entries.map(e => [e.text, e.state]), flying: keeper.flying, editing: handoff.editing });
      Qt.quit();
    `, {
		draftScript: script,
		// The loaded draft is saved again once loaded, and that save fails here.
		draftFailing: true,
		early: `after(() => keeper.loaded && !draftKeeper.loaded, () => { report({ early: root.edit(${JSON.stringify(id)}), loading: !draftKeeper.loaded }); });`,
	});
	assert.deepEqual([out.early, out.loading], [false, true], "Edit during the load is refused");
	assert.equal(out.draft, "saved words", "the saved draft is on screen");
	assert.deepEqual(out.entries, [["queued words", "queued"]]);
	assert.deepEqual(out.flying, []);
	assert.equal(out.editing, "");
	assert.equal(JSON.parse(await readFile(join(state, "draft", "draft.json"), "utf8")).text, "saved words");
	assert.deepEqual(JSON.parse(await readFile(join(state, "outbox", "queue.json"), "utf8")).entries.map((e) => e.id), [id]);
});

test("Quickshell (round 3, 2): a refusal while the cache loads leaves nothing on disk, not even the revision told before it", { skip: qs, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-offline-qs-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const cacheDir = join(dir, "state", "june-desktop", "cache");
	const key = "0123456789abcdef0123456789abcdef";
	await mkdir(cacheDir, { recursive: true, mode: 0o700 });
	await writeFile(join(cacheDir, `${key}.json`), JSON.stringify({ version: 1, hidden: "h0", chat: { fetchedAt: Date.now() - 60000, revision: "h0", value: { items: [{ kind: "user", id: "o", source: "gui", text: "old" }], state: {} } } }), { mode: 0o600 });
	const slow = join(dir, "cache-slow.sh");
	await writeFile(slow, `#!/usr/bin/env bash\nif [[ \${1:-} == load ]]; then sleep 0.5; fi\nexec bash ${JSON.stringify(new URL("../desktop/cache.sh", import.meta.url).pathname)} "$@"\n`, { mode: 0o755 });
	// hello, the view's reset (h1) and the unauthorized frame all come before the cache's load ends.
	const out = await quickshell(t, dir, "ws://127.0.0.1:9", `
      after(() => cache.settled, () => { report({ record: cache.record, told: cache.told }); Qt.quit(); });
    `, {
		cacheScript: slow,
		early: `after(() => cache.loading, () => {
        cache.boards = true;
        cache.newLink();
        cache.live = true;
        cache.reconcile("h1");
        cache.live = false;
        cache.boards = false;
        cache.wipe();
      });`,
	});
	assert.deepEqual(out.record, { version: 1, hidden: "" });
	assert.equal(out.told, null);
	assert.deepEqual(await readdir(cacheDir), [], "the file went, and nothing was written back");
});
