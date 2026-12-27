// June's voice on the desktop's settings page: JuneVoice.qml under Quickshell, with stand-ins for ffmpeg and pw-play, and
// the page itself (JuneSheet.qml, VoiceSettings.qml) under Qt's test runner.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

// The build sandbox has no /usr/bin/env.
const bash = execFileSync("bash", ["-c", "echo $BASH"], { encoding: "utf8" }).trim();
const offscreen = { QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" };

async function folder(t) {
	const dir = await mkdtemp(join(tmpdir(), "june-voice-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	return dir;
}

test("a recording is read, heard, tried and chosen, and a refusal or a lost connection keeps it", { skip: !process.env.JUNE_TEST_QS, timeout: 30000 }, async t => {
	const dir = await folder(t);
	for (const file of ["JuneVoice.qml", "voice.sh"]) await copyFile(new URL(`../desktop/${file}`, import.meta.url), join(dir, file));
	// "short.wav" lasts one second and "none.txt" has no sound; the rest last three.
	await writeFile(join(dir, "ffmpeg"), `#!${bash}
printf '%s\\n' "$@" > ${dir}/args
case "$*" in *none.txt*) exit 1;; *short.wav*) head -c 48000 /dev/zero;; *) head -c 144000 /dev/zero;; esac`, { mode: 0o755 });
	await writeFile(join(dir, "pw-play"), `#!${bash}
echo $$ > ${dir}/player; head -c 3 > ${dir}/played; [[ -e ${dir}/hold ]] && exec sleep 30; exit 0`, { mode: 0o755 });
	await writeFile(join(dir, "shell.qml"), `
import QtQuick
import Quickshell
import Quickshell.Io
ShellRoot {
  QtObject {
    id: link
    property bool linked: true
    property int n: 0
    function rid() { n += 1; return "r" + n; }
    function send(request) { if (!linked) return false; console.log("SENT " + JSON.stringify(Object.assign({}, request, request.pcm ? { pcm: request.pcm.length } : {}))); return true; }
  }
  JuneVoice { id: voice; link: link; hush: () => console.log("HUSH") }
  IpcHandler {
    target: "test"
    function receive(reply: string): void { voice.receive(JSON.parse(reply)); }
    function read(path: string): void { voice.read(path); }
    function words(text: string): void { voice.words = text; }
    function act(name: string): void { voice[name](); }
    function play(pcm: string): void { voice.play(pcm); }
    function linked(on: bool): void { link.linked = on; }
    function state(): string { return JSON.stringify({ supported: voice.supported, current: voice.current?.name, draft: voice.draft?.name, seconds: voice.draft?.seconds, words: voice.words, busy: voice.busy, notice: voice.notice, playing: voice.playing }); }
  }
}
`);
	const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, XDG_RUNTIME_DIR: dir, WAYLAND_DISPLAY: "", QS_DISABLE_CRASH_HANDLER: "1", ...offscreen };
	const child = spawn(process.env.JUNE_TEST_QS, ["-p", join(dir, "shell.qml")], { env, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", data => { output += data; });
	const closed = once(child, "close");
	t.after(async () => { child.kill(); await closed; });
	const call = async (...args) => {
		const ipc = spawn(process.env.JUNE_TEST_QS, ["-p", join(dir, "shell.qml"), "ipc", "call", "test", ...args], { env, stdio: ["ignore", "pipe", "ignore"] });
		let text = "";
		ipc.stdout.on("data", data => { text += data; });
		const [code] = await once(ipc, "close");
		return code === 0 ? text.trim() : undefined;
	};
	// Quickshell prints its warnings first: before the shell is up, and about the build sandbox's locale.
	const state = async () => JSON.parse((await call("state"))?.match(/^\{.*\}$/m)?.[0] ?? "{}");
	const until = async (check, what) => {
		for (let i = 0; i < 100; i++) { const now = await state(); if (check(now)) return now; await new Promise(done => setTimeout(done, 50)); }
		assert.fail(`${what}: ${JSON.stringify(await state())}\n${output}`);
	};
	const sent = () => [...output.matchAll(/SENT (\{.*\})/g)].map(m => JSON.parse(m[1]));
	const answer = more => call("receive", JSON.stringify({ type: "voice", devices: [], ...more }));

	await until(s => s.supported === false, "started");
	await call("receive", JSON.stringify({ type: "hello", features: ["speech"] }));
	assert.deepEqual([(await state()).supported, sent().length], [false, 0], "an older daemon is asked nothing");
	await call("receive", JSON.stringify({ type: "hello", features: ["voice"] }));
	assert.equal(sent().at(-1).action, "get");

	await call("read", "/recordings/none.txt");
	assert.match((await until(s => s.busy === "" && s.notice, "refused")).notice, /no sound/);
	await call("read", "/recordings/short.wav");
	assert.match((await until(s => s.busy === "" && /15 seconds/.test(s.notice), "too short")).notice, /2 to 15/);
	await call("read", "/recordings/-a b.wav");
	assert.deepEqual(await until(s => s.draft, "read").then(s => [s.draft, s.seconds, s.notice]), ["-a b.wav", 3, ""]);
	assert.match(readFileSync(join(dir, "args"), "utf8"), /^file:\/recordings\/-a b\.wav$/m);

	await call("words", "The words.");
	await call("act", "hear");
	const trying = sent().at(-1);
	assert.deepEqual([trying.action, trying.words, trying.pcm, (await state()).busy], ["try", "The words.", 192000, "trying"]);
	await call("act", "use");
	assert.equal(sent().at(-1).requestId, trying.requestId, "one request at a time");
	await call("receive", JSON.stringify({ type: "error", requestId: trying.requestId, message: "kit could not make a sample" }));
	assert.deepEqual(await state().then(s => [s.busy, s.notice, s.draft, s.words]), ["", "kit could not make a sample", "-a b.wav", "The words."]);

	await call("act", "hear");
	await answer({ requestId: "someone else's", sample: "QUJD" });
	assert.equal((await state()).busy, "trying");
	await writeFile(join(dir, "hold"), "");
	await answer({ requestId: sent().at(-1).requestId, sample: "QUJD" });
	await until(() => existsSync(join(dir, "played")) && readFileSync(join(dir, "played"), "utf8") === "ABC", "played");
	assert.match(output, /HUSH/);
	const pid = readFileSync(join(dir, "player"), "utf8").trim();
	await call("act", "stop");
	await until(s => !s.playing && !existsSync(`/proc/${pid}`), "stopping ends the sound itself");
	assert.equal((await state()).notice, "");
	await rm(join(dir, "hold"));
	await writeFile(join(dir, "played"), "");
	await call("play", "WFla");
	await until(s => !s.playing && readFileSync(join(dir, "played"), "utf8") === "XYZ", "a second sample plays");

	await call("act", "hear");
	const late = sent().at(-1).requestId;
	await call("act", "put");
	await writeFile(join(dir, "played"), "");
	await answer({ requestId: late, sample: "QUJD" });
	await new Promise(done => setTimeout(done, 200));
	assert.deepEqual(await state().then(s => [s.busy, s.playing, readFileSync(join(dir, "played"), "utf8")]), ["", false, ""], "a sample put away is not played");
	await call("read", "/recordings/-a b.wav");
	await until(s => s.draft, "read again");
	await call("words", "The words.");

	await call("act", "use");
	await call("linked", "false");
	assert.deepEqual(await state().then(s => [s.busy, /connection dropped/.test(s.notice), s.draft]), ["", true, "-a b.wav"]);
	await call("linked", "true");
	await call("act", "use");
	await answer({ requestId: sent().at(-1).requestId, current: { id: "1", name: "-a b.wav", at: 1, seconds: 3 } });
	assert.deepEqual(await state().then(s => [s.current, s.draft, s.words, s.busy, s.notice]), ["-a b.wav", undefined, "", "", "Chosen."]);
	await answer({ current: { id: "2", name: "elsewhere.wav", at: 1, seconds: 3 } });
	assert.equal((await state()).current, "elsewhere.wav", "a change made on another device shows here");
});

test("the settings page offers a voice only where the daemon can change it, and only with its words", { skip: !process.env.JUNE_TEST_QML, timeout: 60000 }, async t => {
	const dir = await folder(t);
	await mkdir(join(dir, "ui", "shared"), { recursive: true });
	const desktop = new URL("../desktop/", import.meta.url);
	for (const file of await readdir(desktop)) if (/\.(qml|mjs)$/.test(file) && file !== "Theme.qml") await copyFile(new URL(file, desktop), join(dir, "ui", file));
	for (const file of ["harnesses.mjs", "task-states.mjs"]) await copyFile(new URL(`../shared/${file}`, import.meta.url), join(dir, "ui", "shared", file));
	await writeFile(join(dir, "ui", "Theme.qml"), (await readFile(new URL("Theme.qml", desktop), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {"));
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	await writeFile(join(dir, "tst_voice.qml"), `
import QtQuick
import QtTest
import "ui"
Item {
  id: root
  width: 380; height: 1100
  QtObject {
    id: voice
    property bool supported: false
    property var current: null
    property var previous: null
    property var devices: []
    property var draft: null
    property string words: ""
    property string busy: ""
    property string notice: ""
    property bool playing: false
    property var calls: []
    function called(name) { calls = calls.concat([name]); }
    function hear() { called("hear"); }
    function use() { called("use"); }
    function back() { called("back"); }
    function put() { called("put"); }
    function stop() { called("stop"); }
    function play() { called("play"); }
  }
  QtObject {
    id: shell
    property bool linked: true
    property bool pageOpen: true
    property string pageTab: "settings"
    property var pageTabs: []
    property var junePage: ({ files: [] })
    property var identity: ({ name: "", text: "", notice: "", busy: false })
    property var juneVoice: voice
  }
  JuneSheet { id: sheet; anchors.fill: parent; shell: shell }
  TestCase {
    name: "Voice"; when: windowShown
    function part(name) { return findChild(sheet, name) ?? fail("no " + name); }
    function press(name) { wait(20); mouseClick(part(name)); }
    function test_page() {
      wait(500);
      verify(!part("voiceCurrent").visible, "an older daemon has no such section");
      compare(sheet.navItems.filter(x => x.id === "voice").length, 0);
      voice.supported = true;
      verify(part("voiceCurrent").visible);
      compare(sheet.navItems.filter(x => x.id === "voice").length, 1);
      verify(!part("voiceBack").visible);
      verify(!part("voiceWords").visible);

      voice.current = { name: "ada.wav", seconds: 6.24 };
      voice.previous = { name: "old.wav", seconds: 3 };
      voice.devices = [{ name: "cog", has: true }, { name: "gem", has: false }, { name: "kit", has: true }];
      compare(part("voiceCurrent").text, "ada.wav · 6.2 s");
      compare(part("voiceDevices").text, "On cog, kit. Waiting for gem: it gets the voice when it next connects.");
      press("voiceBack");
      compare(voice.calls, ["back"]);

      voice.calls = [];
      voice.draft = { name: "new.mp3", pcm: "AAAA", seconds: 4 };
      verify(!part("voiceBack").visible);
      press("voiceUse"); press("voiceHear");
      compare(voice.calls, [], "not without its words");
      press("voicePlay");
      compare(voice.calls, ["play"]);
      part("voiceWords").focusField();
      keyClick(Qt.Key_J); keyClick(Qt.Key_K);
      compare(voice.words, "jk", "typed, not taken as the page's keys");
      press("voiceHear"); press("voiceUse");
      compare(voice.calls, ["play", "hear", "use"]);
      voice.busy = "trying";
      press("voiceUse"); press("voiceHear");
      compare(voice.calls.length, 3, "one thing at a time");
      voice.busy = "";
      shell.linked = false;
      sheet.open = true;
      press("voiceUse");
      compare(voice.calls.length, 3, "nor without a connection");
      shell.linked = true;
      voice.words = "";
      compare(part("voiceWords").text, "", "put away, the words go too");
      voice.notice = "Chosen.";
      verify(part("voiceNotice").visible);
    }
  }
}
`);
	const child = spawn(join(dirname(process.env.JUNE_TEST_QML), "qmltestrunner"), ["-input", dir], { env: { ...process.env, ...offscreen }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", data => { output += data; });
	t.after(() => child.kill());
	const [code] = await once(child, "close");
	assert.equal(code, 0, output);
});
