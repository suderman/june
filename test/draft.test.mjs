// The desktop client's unsent draft on disk (desktop/draft.mjs, draft.sh, DraftKeeper.qml): what it writes, with what
// permissions, and that live June, the strip and the strip window share one draft that a restart restores and only Send
// clears. The Quickshell runs are offscreen and keep the draft in a temporary directory.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { index, keyed, parse, parseReplies, repliesIndex, restore, saveCommand, unkept } from "../desktop/draft.mjs";

const run = promisify(execFile);
const script = new URL("../desktop/draft.sh", import.meta.url).pathname;
const mode = async (path) => (await stat(path)).mode & 0o777;

function helper(env, args, input = "") {
	return new Promise((resolve) => {
		const child = execFile("bash", [script, ...args], { env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) =>
			resolve({ code: error ? error.code : 0, stdout, stderr }),
		);
		// A run refused before it reads its input (a bad key) may exit before the input is written: its exit code is the
		// answer, not the broken pipe.
		child.stdin.on("error", () => {});
		child.stdin.end(input);
	});
}

test("the index keeps the words and each attachment's description, and nothing when the draft is empty", () => {
	assert.equal(index("", []), "");
	const outbox = keyed([
		{ kind: "picture", name: "p.jpg", mimeType: "image/jpeg", size: 3, data: "AAAA" },
		{ kind: "file", name: "a.pdf", mimeType: "application/pdf", size: 3, data: "BBBB", key: "kept-1" },
	]);
	assert.match(outbox[0].key, /^[A-Za-z0-9_-]+$/);
	assert.equal(outbox[1].key, "kept-1", "a key an attachment has stays");
	const saved = JSON.parse(index("hi\nthere", outbox));
	assert.deepEqual(saved, { v: 1, text: "hi\nthere", items: outbox.map(({ data, ...rest }) => rest) });
	assert.ok(!index("x", outbox).includes("AAAA"), "bytes are not in the index");
	assert.equal(unkept(outbox, { [outbox[0].key]: true }), outbox[1]);
	assert.equal(unkept(outbox, { [outbox[0].key]: true, "kept-1": true }), null);
	assert.deepEqual(saveCommand("/x/draft.sh", outbox), ["bash", "/x/draft.sh", "save", outbox[0].key, "kept-1"]);
});

test("a saved draft reads back without attachments whose bytes are gone, and a broken index is no draft", () => {
	const line = `draft\t${JSON.stringify({ v: 1, text: "note", items: [
		{ key: "a", kind: "picture", name: "p.jpg", mimeType: "image/jpeg", size: 3 },
		{ key: "gone", kind: "file", name: "b.txt", mimeType: "text/plain", size: 1 },
		{ key: "../x", kind: "file", name: "c", mimeType: "text/plain", size: 1 },
		{ key: "__proto__", kind: "file", name: "d", mimeType: "text/plain", size: 1 },
	] })}\nfile\ta\tAAAA\nfile\t../x\tAAAA\n`;
	assert.deepEqual(parse(line), { text: "note", items: [{ key: "a", kind: "picture", name: "p.jpg", mimeType: "image/jpeg", size: 3, data: "AAAA" }] });
	assert.deepEqual(parse("draft\t{not json\n"), { text: "", items: [] });
	assert.deepEqual(parse(`draft\t${JSON.stringify({ v: 2, text: "future" })}\n`), { text: "", items: [] });
	assert.deepEqual(parse(""), { text: "", items: [] });
});

test("a picture's original checksum outlasts a restart of the draft, and a malformed one or one on a file is dropped", () => {
	const hex = "0123456789abcdef0123456789abcdef01234567";
	const outbox = keyed([
		{ kind: "picture", name: "a.jpg", mimeType: "image/jpeg", size: 3, data: "AAAA", sha1: hex },
		{ kind: "picture", name: "b.jpg", mimeType: "image/jpeg", size: 3, data: "BBBB" },
		{ kind: "file", name: "c.txt", mimeType: "text/plain", size: 3, data: "CCCC", sha1: hex },
	]);
	const saved = JSON.parse(index("x", outbox));
	assert.deepEqual(saved.items.map((i) => i.sha1), [hex, undefined, undefined]);
	const files = outbox.map((a) => `file\t${a.key}\t${a.data}`).join("\n");
	assert.deepEqual(parse(`draft\t${index("x", outbox)}\n${files}\n`).items.map((i) => [i.name, i.sha1]), [["a.jpg", hex], ["b.jpg", undefined], ["c.txt", undefined]]);
	const damaged = JSON.stringify({ v: 1, text: "x", items: [{ key: "k", kind: "picture", name: "d.jpg", mimeType: "image/jpeg", size: 3, sha1: hex.toUpperCase() }] });
	assert.deepEqual(parse(`draft\t${damaged}\nfile\tk\tAAAA\n`).items[0].sha1, undefined);
});

test("words typed before the saved draft loaded go after it, on their own line", () => {
	const saved = { text: "saved", items: [{ key: "a" }] };
	assert.deepEqual(restore(saved, "", []), { text: "saved", outbox: [{ key: "a" }] });
	assert.deepEqual(restore(saved, "typed", [{ key: "b" }]), { text: "saved\ntyped", outbox: [{ key: "a" }, { key: "b" }] });
	assert.deepEqual(restore({ text: "", items: [] }, "typed", []), { text: "typed", outbox: [] });
});

test("draft.sh keeps the draft private, writes it whole, and removes what the draft no longer names", async (t) => {
	const state = await mkdtemp(join(tmpdir(), "june-draft-"));
	t.after(() => rm(state, { recursive: true, force: true }));
	// The default place, under XDG_STATE_HOME, with a loose umask that the script must not inherit.
	await mkdir(join(state, "june-desktop"), { mode: 0o755 });
	const env = { XDG_STATE_HOME: state, JUNE_DESKTOP_DRAFT: "" };
	const dir = join(state, "june-desktop", "draft");
	assert.deepEqual(await helper(env, ["load"]), { code: 0, stdout: "", stderr: "" }, "no draft yet loads as nothing");

	const bytes = Buffer.from([0, 1, 2, 255, 10, 13]);
	assert.equal((await helper(env, ["put", "k1"], bytes.toString("base64"))).code, 0);
	assert.equal((await helper(env, ["put", "k2"], "BBBB")).code, 0);
	assert.equal((await helper(env, ["put", "../evil"], "AAAA")).code, 2, "a key is never a path");
	assert.equal((await helper(env, ["put", "k3"], "not base64!")).code, 1);
	assert.deepEqual(await readdir(join(dir, "files")), ["k1", "k2"], "a failed put leaves nothing behind");
	await writeFile(join(dir, ".save.stale"), "left by a crash");
	const text = "first line\nsecond\ttabbed “quoted”";
	const idx = JSON.stringify({ v: 1, text, items: [{ key: "k1", kind: "file", name: "a.bin", mimeType: "application/octet-stream", size: 6 }] });
	assert.equal((await helper(env, ["save", "k1"], idx)).code, 0);

	assert.deepEqual(await readdir(join(dir, "files")), ["k1"], "the attachment the draft dropped is removed");
	assert.deepEqual((await readdir(dir)).sort(), ["draft.json", "files"], "temporary files are gone");
	assert.equal(await readFile(join(dir, "draft.json"), "utf8"), idx);
	assert.deepEqual(await readFile(join(dir, "files", "k1")), bytes, "the bytes, not base64");
	for (const d of [join(state, "june-desktop"), dir, join(dir, "files")]) assert.equal(await mode(d), 0o700, d);
	for (const f of [join(dir, "draft.json"), join(dir, "files", "k1")]) assert.equal(await mode(f), 0o600, f);

	const loaded = parse((await helper(env, ["load"])).stdout);
	assert.equal(loaded.text, text);
	assert.deepEqual(Buffer.from(loaded.items[0].data, "base64"), bytes);

	// Sent: an empty index removes the draft and every attachment.
	assert.equal((await helper(env, ["save"], "")).code, 0);
	assert.deepEqual(await readdir(dir), ["files"]);
	assert.deepEqual(await readdir(join(dir, "files")), []);
	assert.equal((await helper(env, ["load"])).stdout, "");
});

// One Quickshell run of the desktop client's draft: DraftKeeper and the three compose bars on one shared draft, as
// shell.qml wires them, against draft.sh in `dir`. `steps` is the harness's script; it prints what it saw.
async function quickshell(t, dir, draftDir, steps) {
	await writeFile(join(dir, "shell.qml"), `
import QtQuick
import Quickshell
import ${JSON.stringify(new URL("../desktop", import.meta.url).href)}
import ${JSON.stringify(new URL("../desktop/draft.mjs", import.meta.url).href)} as Draft
ShellRoot {
  Item {
    id: root
    property string draft: ""
    property var outbox: []
    property int sends: 0
    function submit(text, followUp) { root.sends += 1; root.outbox = []; return true; }
    DraftKeeper {
      id: keeper
      draft: root.draft
      outbox: root.outbox
      delay: 50
      onRestored: (text, outbox) => { root.outbox = outbox; root.draft = text; }
    }
    // Live June's, the overlay strip's and the strip window's compose bars.
    Composer { id: live; draft: root.draft; setDraft: text => root.draft = text; attachments: root.outbox; send: root.submit }
    Composer { id: strip; draft: root.draft; setDraft: text => root.draft = text; attachments: root.outbox; send: root.submit }
    Composer { id: windowed; draft: root.draft; setDraft: text => root.draft = text; attachments: root.outbox; send: root.submit }
    function report(what) { console.log("REPORT " + JSON.stringify(what)); }
    function shown() { return [live.text, strip.text, windowed.text]; }
    function after(test, then) {
      const timer = Qt.createQmlObject("import QtQuick; Timer { interval: 20; repeat: true }", root);
      let waited = 0;
      timer.triggered.connect(() => {
        waited += 20;
        if (!test() && waited < 5000) return;
        timer.stop();
        if (waited >= 5000) { console.error("TIMED_OUT"); Qt.quit(); return; }
        then();
      });
      timer.start();
    }
    Component.onCompleted: after(() => keeper.settled, () => { ${steps} })
  }
}
`);
	const child = spawn(process.env.JUNE_TEST_QS, ["-p", join(dir, "shell.qml")], {
		env: { ...process.env, JUNE_DESKTOP_DRAFT: draftDir, XDG_RUNTIME_DIR: dir, WAYLAND_DISPLAY: "", QS_DISABLE_CRASH_HANDLER: "1", QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" },
		stdio: ["ignore", "pipe", "pipe"],
	});
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	t.after(() => child.kill());
	const [code] = await once(child, "close");
	assert.equal(code, 0, output);
	assert.doesNotMatch(output, /TIMED_OUT|TypeError|ReferenceError|draft\.sh .*failed/, output);
	return output.split("\n").filter((l) => l.includes("REPORT ")).map((l) => JSON.parse(l.slice(l.indexOf("REPORT ") + 7)));
}

test("Quickshell: one draft across the three compose bars survives a restart, never sends, and Send clears it", { skip: !process.env.JUNE_TEST_QS, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-draft-qs-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const draftDir = join(dir, "state", "draft");
	const picture = Buffer.from("ffd8ffe000104a464946", "hex");

	// First start, no draft yet: words typed in live June show in both strips; attachments join; all saved.
	const [first] = await quickshell(t, dir, draftDir, `
      live.text = "offline thought";
      root.outbox = Draft.keyed([{ kind: "picture", name: "shot.jpg", mimeType: "image/jpeg", size: 10, data: ${JSON.stringify(picture.toString("base64"))} }, { kind: "file", name: "n.txt", mimeType: "text/plain", size: 3, data: "YWJj" }]);
      const afterLive = shown();
      strip.text = "offline thought, edited in the strip";
      after(() => keeper.settled, () => { report({ afterLive, afterStrip: shown(), sends: root.sends }); Qt.quit(); });
    `);
	assert.deepEqual(first.afterLive, ["offline thought", "offline thought", "offline thought"]);
	assert.deepEqual(first.afterStrip, Array(3).fill("offline thought, edited in the strip"));
	assert.equal(first.sends, 0);
	const saved = JSON.parse(await readFile(join(draftDir, "draft.json"), "utf8"));
	assert.equal(saved.text, "offline thought, edited in the strip");
	assert.deepEqual(saved.items.map((i) => i.name), ["shot.jpg", "n.txt"]);
	assert.deepEqual(await readFile(join(draftDir, "files", saved.items[0].key)), picture);
	assert.equal(await readFile(join(draftDir, "files", saved.items[1].key), "utf8"), "abc");
	assert.equal(await mode(draftDir), 0o700);
	assert.equal(await mode(join(draftDir, "draft.json")), 0o600);

	// Restarted with no daemon at all: the draft is back in every bar with its attachments, and nothing was sent.
	const [second] = await quickshell(t, dir, draftDir, `
      report({ restored: shown(), outbox: root.outbox.map(a => [a.kind, a.name, a.data]), sends: root.sends });
      // Send from the strip window, as its Enter does: the words and attachments go, and the draft with them.
      if (windowed.send(windowed.text, false)) windowed.clear();
      after(() => keeper.settled, () => { report({ afterSend: shown(), sends: root.sends }); Qt.quit(); });
    `).then((r) => [Object.assign({}, ...r)]);
	assert.deepEqual(second.restored, Array(3).fill("offline thought, edited in the strip"));
	assert.deepEqual(second.outbox, [["picture", "shot.jpg", picture.toString("base64")], ["file", "n.txt", "YWJj"]]);
	assert.deepEqual(second.afterSend, ["", "", ""]);
	assert.equal(second.sends, 1, "only the explicit Send sent");
	assert.deepEqual(await readdir(draftDir), ["files"]);
	assert.deepEqual(await readdir(join(draftDir, "files")), []);

	// Started again after the Send: nothing comes back.
	const [third] = await quickshell(t, dir, draftDir, `report({ restored: shown(), outbox: root.outbox.length, sends: root.sends }); Qt.quit();`);
	assert.deepEqual(third, { restored: ["", "", ""], outbox: 0, sends: 0 });
});

test("the task sheets' replies: kept by task, private, removed when none is left, and unreadable ones are none", async (t) => {
	assert.equal(repliesIndex({}), "");
	assert.equal(repliesIndex({ a: "", "": "x" }), "");
	assert.deepEqual(parseReplies(repliesIndex({ "id:t1": "half a thought", "id:t2": "" })), { "id:t1": "half a thought" });
	assert.deepEqual(parseReplies("not json"), {});
	assert.deepEqual(parseReplies(JSON.stringify({ v: 99, replies: { a: "b" } })), {});
	const dir = await mkdtemp(join(tmpdir(), "june-replies-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const env = { JUNE_DESKTOP_DRAFT: join(dir, "draft") };
	assert.equal((await helper(env, ["replies-load"])).stdout, "");
	assert.equal((await helper(env, ["replies-save"], repliesIndex({ "id:t1": "to pax" }))).code, 0);
	assert.deepEqual(parseReplies((await helper(env, ["replies-load"])).stdout), { "id:t1": "to pax" });
	assert.equal(await mode(join(dir, "draft", "replies.json")), 0o600);
	// The compose bar's draft and its save leave the replies alone.
	assert.equal((await helper(env, ["save"], "")).code, 0);
	assert.deepEqual(parseReplies((await helper(env, ["replies-load"])).stdout), { "id:t1": "to pax" });
	assert.equal((await helper(env, ["replies-save"], "")).code, 0);
	assert.deepEqual(await readdir(join(dir, "draft")).then((names) => names.filter((n) => !n.startsWith("files"))), []);
});

test("Quickshell: a sheet's unsent reply survives a restart, and what was typed before the load wins", { skip: !process.env.JUNE_TEST_QS, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-replies-qs-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const draftDir = join(dir, "state", "draft");
	const keeperRun = async (steps) => {
		await writeFile(join(dir, "shell.qml"), `
import QtQuick
import Quickshell
import ${JSON.stringify(new URL("../desktop", import.meta.url).href)}
ShellRoot {
  Item {
    id: root
    ReplyKeeper { id: keeper; delay: 50 }
    function report(what) { console.log("REPORT " + JSON.stringify(what)); }
    function after(test, then) {
      const timer = Qt.createQmlObject("import QtQuick; Timer { interval: 20; repeat: true }", root);
      let waited = 0;
      timer.triggered.connect(() => {
        waited += 20;
        if (!test() && waited < 5000) return;
        timer.stop();
        if (waited >= 5000) { console.error("TIMED_OUT"); Qt.quit(); return; }
        then();
      });
      timer.start();
    }
    Component.onCompleted: { ${steps} }
  }
}
`);
		const child = spawn(process.env.JUNE_TEST_QS, ["-p", join(dir, "shell.qml")], {
			env: { ...process.env, JUNE_DESKTOP_DRAFT: draftDir, XDG_RUNTIME_DIR: dir, WAYLAND_DISPLAY: "", QS_DISABLE_CRASH_HANDLER: "1", QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_FORCE_STDERR_LOGGING: "1" },
			stdio: ["ignore", "pipe", "pipe"],
		});
		let output = "";
		for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
		t.after(() => child.kill());
		const [code] = await once(child, "close");
		assert.equal(code, 0, output);
		assert.doesNotMatch(output, /TIMED_OUT|TypeError|ReferenceError|failed/, output);
		return output.split("\n").filter((l) => l.includes("REPORT ")).map((l) => JSON.parse(l.slice(l.indexOf("REPORT ") + 7)))[0];
	};
	await keeperRun(`after(() => keeper.settled, () => { keeper.set("id:pax", "half a reply to pax"); keeper.set("id:note", "a note"); after(() => keeper.settled, () => Qt.quit()); });`);
	// Restarted: typed into one task before the saved replies load, the other comes back as it was.
	const second = await keeperRun(`keeper.set("id:note", "typed at start"); after(() => keeper.settled, () => { root.report({ pax: keeper.get("id:pax"), note: keeper.get("id:note") }); keeper.set("id:pax", ""); after(() => keeper.settled, () => Qt.quit()); });`);
	assert.deepEqual(second, { pax: "half a reply to pax", note: "typed at start" });
	assert.deepEqual(parseReplies(await readFile(join(draftDir, "replies.json"), "utf8")), { "id:note": "typed at start" });
});
