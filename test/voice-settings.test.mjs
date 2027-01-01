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
  QtObject {
    id: speech
    property bool local: true
    property bool active: true
    signal sampled(string id, string pcm)
    function sample(request) { console.log("MAKE " + JSON.stringify(Object.assign({}, request, request.pcm ? { pcm: request.pcm.length } : {}))); return local; }
  }
  JuneVoice { id: voice; link: link; speech: speech; hush: () => console.log("HUSH") }
  IpcHandler {
    target: "test"
    function receive(reply: string): void { voice.receive(JSON.parse(reply)); }
    function read(path: string): void { voice.read(path); }
    function pick(url: string, who: string): void { voice.pick(url, who); }
    function take(who: string): void { voice.take(who); }
    function hearAs(who: string, id: string): void { voice.hearAs(who, [id]); }
    function made(id: string, pcm: string): void { speech.sampled(id, pcm); }
    function active(on: bool): void { speech.active = on; }
    function words(text: string): void { voice.words = text; }
    function act(name: string): void { voice[name](); }
    function actFor(name: string, who: string): void { voice[name](who); }
    function play(pcm: string): void { voice.play(pcm); }
    function linked(on: bool): void { link.linked = on; }
    function state(): string { return JSON.stringify({ supported: voice.supported, current: voice.current?.name, draft: voice.draft?.name, seconds: voice.draft?.seconds, words: voice.words, about: voice.about, other: voice.other?.name, who: voice.other?.who, cast: voice.cast, busy: voice.busy, notice: voice.notice, playing: voice.playing }); }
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
	assert.doesNotMatch(readFileSync(join(dir, "args"), "utf8"), /loudnorm/, "June's own is taken as it is");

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

	// Everyone else's: from a daemon that knows of them, tried on this computer, and never sent as June's.
	const make = () => [...output.matchAll(/MAKE (\{.*\})/g)].map(m => JSON.parse(m[1]));
	assert.equal((await state()).cast, null, "an older daemon keeps none");
	await call("receive", JSON.stringify({ type: "hello", features: ["voice", "cast"] }));
	await answer({ cast: {} });
	assert.deepEqual((await state()).cast, {});
	await call("read", "/recordings/june.wav");
	await until(s => s.draft, "June's");
	await call("words", "Half typed");
	await call("pick", "file:///recordings/my%20own.wav", "clanker:ada");
	assert.deepEqual(await until(s => s.other, "picked").then(s => [s.other, s.who, s.about]), ["my own.wav", "clanker:ada", "clanker:ada"]);
	assert.match(readFileSync(join(dir, "args"), "utf8"), /loudnorm/, "made about as loud as June");
	const before = sent().length;
	await call("actFor", "hear", "clanker:ada");
	assert.deepEqual([make().at(-1).pcm, (await state()).busy, sent().length], [192000, "trying", before], "tried here, not on kit");
	await call("made", "another", "QUJD");
	assert.equal((await state()).busy, "trying");
	await writeFile(join(dir, "played"), "");
	await call("made", make().at(-1).id, "QUJD");
	await until(s => !s.playing && readFileSync(join(dir, "played"), "utf8") === "ABC", "its sample plays");
	await call("actFor", "hear", "clanker:ada");
	await call("active", "false");
	assert.deepEqual(await state().then(s => [s.busy, s.other]), ["", "my own.wav"], "a sample that will never come is not waited for");
	await call("active", "true");
	await call("actFor", "use", "clanker:ada");
	const giving = sent().at(-1);
	assert.deepEqual([giving.action, giving.who, giving.name, giving.pcm, giving.words], ["give", "clanker:ada", "my own.wav", 192000, undefined]);
	const cast = { "clanker:ada": { id: "a", name: "my own.wav", at: 1, seconds: 3 } };
	await answer({ requestId: giving.requestId, cast });
	assert.deepEqual(await state().then(s => [s.cast, s.other, s.notice, s.draft, s.words]), [cast, undefined, "Chosen.", "june.wav", "Half typed"], "June's waits as it was");
	await call("hearAs", "clanker:ada", "a");
	assert.deepEqual(make().at(-1).voices, ["a"]);
	await call("made", make().at(-1).id, "");
	assert.match((await state()).notice, /could not be made/);
	await call("take", "clanker:ada");
	assert.deepEqual([sent().at(-1).action, sent().at(-1).who], ["take", "clanker:ada"]);
	await answer({ requestId: sent().at(-1).requestId, cast: {} });
	assert.deepEqual(await state().then(s => [s.cast, s.busy, s.notice, s.draft, s.words]), [{}, "", "", "june.wav", "Half typed"]);
	await call("pick", "file:///recordings/b.wav", "user");
	await until(s => s.other, "another");
	await call("act", "back");
	await answer({ requestId: sent().at(-1).requestId, cast: {} });
	assert.deepEqual(await state().then(s => [s.other, s.draft]), ["b.wav", "june.wav"], "nor does going back lose either");
	await call("act", "put");
	assert.deepEqual(await state().then(s => [s.other, s.draft]), ["b.wav", undefined]);
});

async function qtFolder(t) {
	const dir = await folder(t);
	await mkdir(join(dir, "ui", "shared"), { recursive: true });
	const desktop = new URL("../desktop/", import.meta.url);
	for (const file of await readdir(desktop)) if (/\.(qml|mjs)$/.test(file) && file !== "Theme.qml") await copyFile(new URL(file, desktop), join(dir, "ui", file));
	for (const file of ["harnesses.mjs", "task-states.mjs"]) await copyFile(new URL(`../shared/${file}`, import.meta.url), join(dir, "ui", "shared", file));
	await writeFile(join(dir, "ui", "Theme.qml"), (await readFile(new URL("Theme.qml", desktop), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {"));
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	return dir;
}

async function runQt(t, dir, functions = []) {
	const child = spawn(join(dirname(process.env.JUNE_TEST_QML), "qmltestrunner"), ["-input", dir, ...functions.map(name => `comic::${name}`)], { env: { ...process.env, ...offscreen }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", data => { output += data; });
	t.after(() => child.kill());
	const [code] = await once(child, "close");
	assert.equal(code, 0, output);
}

test("browsing Radio leaves playback alone until Play", { skip: !process.env.JUNE_TEST_QML }, async t => {
	const dir = await qtFolder(t);
	const radio = join(dir, "ui", "Radio.qml");
	await writeFile(radio, (await readFile(radio, "utf8")).replace("import Quickshell\n", ""));
	await writeFile(join(dir, "ui", "StageSpeech.qml"), `import QtQuick
Item {
  property var speech; property bool on; property var others; property var unsaid: ({})
  property var tracks: ({}); property string beat; property bool playing
  property real position; property real lag; property int started
  signal ended(); signal dropped()
  function stop() {}
}`);
	await writeFile(join(dir, "tst_radio.qml"), `
import QtQuick
import QtTest
import "ui"
Item {
  id: root
  width: 600; height: 120
  property var sent: []
  property string notice
  function say(text) { notice = text; }
  property bool linked: true
  property var juneVoice: ({ busy: "", playing: false })
  property var ear: ({ stage: "" })
  signal submitted()
  function rid() { return "test"; }
  function send(m) { sent = sent.concat([m.action]); }
  QtObject { id: voice; property bool lines: true; property bool active: false; property bool airs; property var status: ({ ready: true }) }
  Radio { id: radio; shell: root; speech: voice; able: true }
  StageKeys {
    id: keys; width: 600; tape: "live"; airs: radio.airs; mine: radio.mine
    onPress: radio.press()
    onStop: radio.off()
  }
  TestCase {
    when: windowShown
    function test_browse() {
      radio.watch();
      radio.receive({ type: "radio", on: false, items: [], paused: false });
      compare([radio.airs, radio.wanted, root.sent], [true, false, []]);
      radio.replay("r1");
      verify(root.notice.includes("Play"));
      compare(keys.parts.press.enabled, true);
      compare(keys.parts.on.enabled, false);
      radio.receive({ type: "radio", on: true, mine: false, items: [], paused: false, device: "phone" });
      radio.chat(); radio.watch();
      compare(root.sent, [], "browsing cannot take playback from another device");
      mouseClick(keys.parts.press);
      compare(root.sent, ["on"]);
      radio.receive({ type: "radio", on: true, mine: true, items: [], next: [], paused: true });
      radio.chat(); radio.watch();
      compare([radio.held, root.sent], [true, ["on"]]);
      mouseClick(keys.parts.press);
      compare(root.sent, ["on", "resume"]);
      radio.chat();
      compare([radio.mine, radio.held, radio.airs], [true, false, false]);
      radio.watch();
      mouseClick(keys.parts.newest);
      compare(root.sent, ["on", "resume", "off"]);
    }
  }
}`);
	await runQt(t, dir);
});

// The slow ones, with real gestures in real time, go on their own.
const handled = ["test_a_stroke_as_the_list_lands", "test_now_runs_down_to_her", "test_the_keys_pull_the_sheet", "test_a_held_replay", "test_covered_drags_stay_on_top"];
for (const [name, mine] of [["the living comic opens on the newest rows with automatic speech off or on", false], ["the living comic follows a hand on its list and its keys", true]]) test(name, { skip: !process.env.JUNE_TEST_QML, timeout: 45000 }, async t => {
	const dir = await qtFolder(t);
	// No pilot audio clips in this test.
	await writeFile(join(dir, "ui", "StageVoice.qml"), "import QtQuick\nItem { property var mouths; property string clips; property real heardAfter; signal ended() }");
	await writeFile(join(dir, "tst_launch.qml"), `
import QtQuick
import QtTest
import "ui"
Item {
  id: root
  width: 700; height: 720
  property bool automatic: false
  property var history: Array.from({ length: 85 }, (_, i) => ({
    id: "m" + i, who: i % 2 ? "user" : "june", text: "Line " + i + ". It has a second sentence to say. And this one is the third of them, up after it.", time: "12:34",
    day: i < 45 ? "2026-01-01" : "2026-01-02"
  }))
  Loader {
    id: loader
    anchors.fill: parent
    active: false
    sourceComponent: StageScroll {
      auto: root.automatic
      poses: ({ "gentle-reassuring-smile-front": { url: "", size: [100, 100], face: [0, 0, 1] }, "idle-attentive": { url: "", size: [100, 100], face: [0, 0, 1, 1] } })
      day: ({ today: "2026-01-02", history: root.history })
    }
  }
  TestCase {
    name: "comic"
    when: windowShown
    function test_launch_data() { return [{ tag: "manual", automatic: false }, { tag: "automatic", automatic: true }]; }
    function test_launch(data) {
      root.automatic = data.automatic;
      loader.active = true;
      const talk = loader.item;
      compare(talk.t.auto, data.automatic);
      compare(talk.rowOf(84).beat.id, "m84");
      tryCompare(talk, "first", 0);
      for (let i = 0; i < root.history.length; i++) compare(talk.rowOf(i).beat.id, "m" + i);
      tryVerify(() => talk.report().end > 0 && talk.report().y === talk.report().end);
      root.automatic = !data.automatic;
      compare(talk.t.auto, !data.automatic);
      compare(talk.rowOf(84).beat.id, "m84");
    }
    function wheel(by) { mouseWheel(root, 350, 300, 0, by); }
    // In a window that is away she is made and laid out, so the key that brings her finds her there, at once.
    function test_ready_out_of_sight() {
      root.automatic = false;
      loader.visible = false;
      loader.height = 0;
      loader.anchors.fill = undefined;
      loader.width = 700;
      loader.active = true;
      const talk = loader.item, at = () => talk.report();
      talk.resting = true;
      tryCompare(talk, "first", 0);
      loader.height = 500;
      compare(at().y, at().end, "she keeps her place as the window takes its size");
      talk.resting = false;
      loader.visible = true;
      compare(at().y, at().end);
      let off = 0;
      for (let i = 0; i < 12; i++) { wait(16); off = Math.max(off, Math.abs(at().y - at().end)); }
      compare(off, 0, "and nothing of the list shows as she comes");
      loader.anchors.fill = root;
    }
    // The list behind the counter: a press there turns to the radio, and reaches nothing behind it.
    SignalSpy { id: turned; target: loader.item; signalName: "channel" }
    function dialOf(item, id) {
      if (item.modelData?.id === id && item.press) return item;
      for (const child of item.children) { const found = dialOf(child, id); if (found) return found; }
      return null;
    }
    function test_turn_to_the_radio() {
      root.automatic = false;
      loader.active = true;
      const talk = loader.item;
      tryCompare(talk, "first", 0);
      tryVerify(() => talk.report().end > 0 && talk.report().y === talk.report().end);
      talk.channels = [{ id: "june", name: "Just June", note: "", on: true, lit: true }, { id: "radio", name: "Radio June", note: "", on: false, lit: false }];
      const behind = Qt.createQmlObject("import QtQuick; Item { property int taps: 0; anchors.fill: parent; TapHandler { onTapped: parent.taps++ } }", findChild(talk, "stageView"));
      turned.clear();
      talk.choosing = true;
      wait(60);
      mouseClick(dialOf(talk, "radio"));
      compare(turned.count, 1);
      compare(turned.signalArguments[0][0], "radio");
      compare(talk.choosing, false);
      compare(behind.taps, 0);
      mouseClick(root, 350, 300);
      compare(behind.taps, 1, "and with it closed the page takes a press again");
      talk.choosing = true;
      wait(60);
      mouseClick(dialOf(talk, "june"));
      compare([turned.count, talk.choosing, behind.taps], [1, false, 1], "what is on already only closes it");
      // Held down, the counter goes there without the list.
      const box = talk.keyBoxes().time, at = root.mapFromItem(null, box[0] + 20, box[1] + 18);
      mousePress(root, at.x, at.y); wait(1000); mouseRelease(root, at.x, at.y);
      compare([turned.count, turned.signalArguments[1][0], talk.choosing, behind.taps], [2, "radio", false, 1]);
      mouseClick(root, at.x, at.y);
      compare([turned.count, talk.choosing], [2, true], "and a short press still opens it");
      talk.choosing = false;
      behind.destroy();
      turned.clear();
      wheel(-120);
      compare(turned.count, 0);
      wheel(-120);
      tryCompare(turned, "count", 1);
      compare(turned.signalArguments[0][0], "radio");
      wait(500);
      mouseDrag(root, 350, 200, 0, 200, Qt.LeftButton, Qt.NoModifier, 15);
      tryCompare(turned, "count", 2);
      compare(turned.signalArguments[1][0], "radio");
      mouseDrag(root, 350, 400, 0, -200, Qt.LeftButton, Qt.NoModifier, 15);
      tryCompare(talk, "atFoot", false);
    }
    // A bar under the page goes and it grows, with little said yet: June stays at its foot, her subtitles over the media keys.
    function test_stays_at_the_foot_as_the_page_grows() {
      root.automatic = false;
      loader.anchors.fill = undefined;
      loader.width = 320; loader.height = 640;
      const whole = root.history;
      root.history = whole.slice(-2);
      loader.active = true;
      const talk = loader.item, at = () => talk.report();
      tryCompare(talk, "first", 0);
      tryVerify(() => at().end > 0 && at().y === at().end);
      verify(at().stageH < at().pageH - 60, "a tall page, with lines above her");
      for (const height of [586, 640, 586, 640, 694]) {
        loader.height = height; wait(30);
        compare(at().y, at().end, height);
        fuzzyCompare(findChild(talk, "radioCorner").y, at().pageH - at().stageH + 10, 1, "the key that floats the radio stays on the picture");
      }
      root.history = whole;
      loader.anchors.fill = root;
    }
    // Two resting places, June live and the list, with the media keys in one place throughout.
    function test_live_and_history() {
      root.automatic = false;
      loader.active = true;
      const talk = loader.item, at = () => talk.report();
      tryCompare(talk, "first", 0);
      tryVerify(() => at().end > 0 && at().y === at().end);
      const keys = JSON.stringify(talk.keyBoxes());
      compare(at().stageH, at().pageH, "live, June has the whole page");
      let between = false;
      wheel(120);
      const view = findChild(talk, "stageView");
      tryVerify(() => !view.snapping && !view.handled && at().y === at().end);
      verify(at().atFoot && at().y === at().end, "one notch springs back to live");
      const there = () => { const r = at(); if (r.y < r.end - 40 && r.y > r.last + 40) between = true; return !r.atFoot && Math.abs(r.y - r.last) < 1.5; };
      wheel(360);
      tryVerify(there, 3000, "a firm scroll opens the list, at its newest line");
      verify(between, "and the page glides over to it");
      compare(JSON.stringify(talk.keyBoxes()), keys);
      wait(900);
      wheel(360);
      tryVerify(() => at().y < at().last - 60, 3000, "and then it scrolls");
      talk.replayAt(80);
      tryVerify(() => at().band && at().up > 200, 3000, "a replay raises her");
      compare(at().play.id, "m80");
      compare(JSON.stringify(talk.keyBoxes()), keys);
      talk.fold();
      tryVerify(() => at().up < 80, 3000);
      verify(at().band, "folded, it plays on");
      talk.newest();
      compare(at().tape, 1, "the last key runs the tape on");
      tryVerify(() => at().atFoot && !at().band && at().y === at().end, 3000, "to live");
      compare(JSON.stringify(talk.keyBoxes()), keys);
    }
    function test_return_to_reading() {
      loader.active = true;
      const talk = loader.item, view = findChild(talk, "stageView");
      tryCompare(talk, "first", 0);
      talk.landOn(22);
      view.go(view.contentY + 17);
      talk.cursor = "";
      wait(50);
      const mark = talk.bookmark(), spot = talk.report().spot;
      compare(mark.date, "2026-01-01");
      talk.reachLive();
      tryVerify(() => !view.snapping && talk.atFoot);
      compare(talk.bookmark(), null);
      talk.reread(root.history.concat([Object.assign({}, root.history[84], { id: "next" })]), false);
      talk.leave();
      verify(talk.restore(mark));
      tryVerify(() => !view.snapping);
      compare(talk.bookmark(), mark);
      compare(talk.report().spot, spot);
      talk.reachLive();
      tryVerify(() => !view.snapping);
      wheel(360);
      tryVerify(() => !talk.atFoot && !view.snapping && Math.abs(view.contentY - view.last) < 1);
      verify(!talk.restore({ id: "gone" }));
    }
    function test_pull_both_ways() {
      loader.active = true;
      const talk = loader.item, view = findChild(talk, "stageView");
      tryCompare(talk, "first", 0);
      tryVerify(() => view.end > 0 && view.contentY === view.end && !view.snapping);
      function drag(by, live) {
        // In the gutter, clear of selectable text.
        mousePress(root, 8, 330);
        for (let i = 1; i <= 10; i++) mouseMove(root, 8, 330 + i * by / 10, 15);
        verify(view.dragging && Math.abs(view.slack) > 20, "the page resists the pull");
        mouseRelease(root, 8, 330 + by);
        tryVerify(() => !view.snapping && !view.handled && talk.atFoot === live && Math.abs(view.contentY - (live ? view.end : view.last)) < 1);
      }
      drag(100, true);
      drag(170, false);
      drag(-100, false);
      drag(-170, true);
    }
    // The list looks in place well before its slide is over. A new stroke then is not lost, and moves nothing by a jump.
    function test_a_stroke_as_the_list_lands() {
      loader.active = true;
      const talk = loader.item, view = findChild(talk, "stageView"), drawn = () => view.contentY - view.slack - (view.away ?? 0);
      tryCompare(talk, "first", 0);
      const live = () => { talk.reachLive(); tryVerify(() => talk.atFoot && view.end > 0 && view.contentY === view.end && !view.snapping); wait(500); };
      for (const [near, after] of [[120, 260], [12, 400]]) {
        live(); wheel(360); tryVerify(() => !talk.atFoot && drawn() - view.last < near);
        const from = drawn();
        mousePress(root, 8, 200);
        verify(Math.abs(drawn() - from) < 40, "no jump: " + from + " to " + drawn());
        for (let i = 1; i <= 10; i++) mouseMove(root, 8, 200 + i * 20, 15);
        mouseRelease(root, 8, 400);
        verify(view.contentY < view.last - 120, near + " px short, a drag: " + (view.last - view.contentY));
        tryVerify(() => !view.snapping && !view.handled && view.slack === 0);
        verify(!talk.atFoot && view.contentY < view.last - 120, "and it stays there");
        live(); wheel(360); tryVerify(() => !talk.atFoot); wait(after);
        wheel(240); wait(60); wheel(240);
        tryVerify(() => view.contentY < view.last - 60, 1000, after + " ms on, the wheel");
        tryVerify(() => !view.snapping && !view.handled && view.slack === 0);
        verify(!talk.atFoot && view.contentY < view.last - 60);
      }
      // The rest of the turn that went over still goes no further.
      live(); wheel(360); tryVerify(() => !talk.atFoot);
      for (let i = 0; i < 4; i++) { wait(60); wheel(120); }
      tryVerify(() => !view.snapping && !view.handled && Math.abs(view.contentY - view.last) < 1);
    }
    // Now, from far up in the list: the page runs down and June comes up into it, never put there.
    function test_now_runs_down_to_her() {
      loader.active = true;
      const talk = loader.item, view = findChild(talk, "stageView");
      tryCompare(talk, "first", 0);
      for (const [far, go] of [[40, "toNow"], [70, "newest"], [84, "reachLive"]]) {
        talk.landOn(far); wait(300);
        verify(!talk.atFoot && view.contentY <= view.last);
        const start = view.contentY, seen = [], since = Date.now(), note = () => seen.push(view.contentY);
        view.contentYChanged.connect(note);
        talk[go]();
        tryVerify(() => view.contentY === view.end && !view.snapping, 1500, go + " from " + far);
        view.contentYChanged.disconnect(note);
        verify(Date.now() - since < 900, "quickly: " + (Date.now() - since));
        verify(seen[0] - start < view.height * 0.8, "it sets off from where it was: " + start + " to " + seen[0]);
        for (let i = 1; i < seen.length; i++) verify(seen[i] >= seen[i - 1] - 1, "only ever down");
        verify(seen.filter(y => y > view.last + 5 && y < view.end - 5).length >= 4, "June comes up into view: " + seen.length);
        verify(talk.atFoot);
      }
    }
    // The sheet comes up by its keys as by its edge. A key dragged is not pressed, and one pressed still is.
    function test_the_keys_pull_the_sheet() {
      loader.active = true;
      const talk = loader.item, at = () => talk.report(), y = () => talk.keyBoxes().press[1] + 20;
      tryCompare(talk, "first", 0);
      tryVerify(() => at().end > 0 && at().y === at().end);
      talk.landOn(40); wait(300);
      const low = at().up, move = (x, from, to) => { for (let i = 1; i <= 8; i++) mouseMove(root, x, from + (to - from) * i / 8, 15); };
      for (const [key, on] of [["press", "none"], ["press", "playing"], ["fold", "paused"], ["time", "none"]]) {
        talk.closeBand(); talk.landOn(40);
        if (on !== "none") { talk.begin(40, on); talk.fold(); }
        tryVerify(() => at().up === low && !at().raised);
        const box = talk.keyBoxes()[key], x = box[0] + box[2] / 2, foot = box[1] + 20, what = key + ", " + on;
        mousePress(root, x, foot);
        move(x, foot, foot - 200); fuzzyCompare(at().up, low + 200, 14, what);
        verify(at().stageH > at().up, "her picture is laid out whole");
        wait(150); fuzzyCompare(at().up, low + 200, 14, "it waits with the hand");
        move(x, foot - 200, foot - 90); fuzzyCompare(at().up, low + 90, 14, "and goes back with it");
        move(x, foot - 90, foot - 260);
        wait(150);
        mouseRelease(root, x, foot - 260);
        tryVerify(() => at().raised && Math.abs(at().up - low - 260) < 14, 1000, "let go, it stays: " + at().up);
        compare([at().play.on, at().play.id, at().choosing, at().atFoot], [on === "none" ? "paused" : on, "m40", false, false], what);
      }
      // Up and back down to the keys, nothing has come of it.
      talk.fold(); tryVerify(() => at().up === low);
      const box = talk.keyBoxes().press, x = box[0] + box[2] / 2, foot = box[1] + 20, on = at().play.on;
      mousePress(root, x, foot); move(x, foot, foot - 120); move(x, foot - 120, foot); wait(150); mouseRelease(root, x, foot);
      tryVerify(() => at().up === low); verify(!at().raised); compare(at().play.on, on);
      mouseClick(root, x, foot);
      verify(at().play.on !== on, "a press is a press");
      mouseClick(root, x, foot);
      mousePress(root, x, foot); move(x, foot, foot - 220); for (let i = 1; i <= 4; i++) mouseMove(root, x, foot - 220 + i * 40, 5); mouseRelease(root, x, foot - 60);
      tryVerify(() => at().up === low); verify(!at().raised, "thrown back down, it stays folded");
      // To the very top, and let go there, it is at its largest and still the replay's, playing or paused. It never goes on to June live.
      talk.closeBand(); talk.begin(40, "paused"); talk.fold(); tryVerify(() => at().up === low);
      mousePress(root, x, foot); move(x, foot, 20); wait(300);
      const most = at().up; verify(most > low + 240 && most < talk.height && !at().atFoot, "at its largest under the hand: " + most);
      mouseRelease(root, x, 20); wait(700);
      verify(!at().atFoot && at().band && at().raised, "let go at the top, it is still the replay");
      compare(at().up, most); compare(at().play.on, "paused"); compare(at().play.id, "m40");
      // From there it goes no further, and comes down again by hand or by its key.
      mousePress(root, x, foot); move(x, foot, 20); mouseRelease(root, x, 20); wait(500);
      verify(!at().atFoot); compare(at().up, most);
      mousePress(root, x, foot); move(x, foot, foot + 100 - most / 2); wait(150); mouseRelease(root, x, foot + 100 - most / 2);
      talk.fold(); tryVerify(() => at().up === low);
    }
    // Held, a replay's picture stands still, and is as it was after its sheet has been away.
    function test_a_held_replay() {
      loader.active = true;
      const talk = loader.item, at = () => talk.report();
      tryCompare(talk, "first", 0);
      verify(!talk.frozen);
      talk.begin(40, "playing"); tryVerify(() => at().up > 200); wait(400);
      verify(!talk.frozen && !talk.stage.held);
      talk.press();
      verify(talk.frozen && talk.stage.held); const time = talk.stage.time;
      wait(400); compare(talk.stage.time, time, "her clock stands");
      talk.fold(); wait(300); talk.fold(); wait(300);
      verify(talk.frozen); compare(talk.stage.time, time);
      talk.press();
      verify(!talk.frozen && !talk.stage.held); compare(at().play.id, "m40");
      talk.reachLive(); verify(!talk.frozen);
    }
    // Covered presses stay on the floating card above the stage; exposed strokes crossing it still switch pages, and cancellations do not.
    function test_covered_drags_stay_on_top() {
      root.automatic = false;
      loader.active = true;
      const talk = loader.item;
      tryCompare(talk, "first", 0);
      tryVerify(() => talk.report().end > 0 && talk.report().y === talk.report().end);
      talk.channels = [{ id: "june", name: "Just June", note: "", on: true, lit: true }, { id: "radio", name: "Radio June", note: "", on: false, lit: false }];
      const card = Qt.createQmlObject(\`
        import QtQuick
        Rectangle {
          x: 200; y: 140; width: 320; height: 420; z: 10
          property int cancels: 0
          property int headerCancels: 0
          property real headerMoved: 0
          property real moved: 0
          Item {
            width: parent.width; height: 40
            DragHandler {
              target: null
              onActiveTranslationChanged: if (active) parent.parent.headerMoved = activeTranslation.y
              onGrabChanged: (transition, point) => {
                if (transition === PointerDevice.CancelGrabExclusive) parent.parent.headerCancels++;
              }
            }
          }
          MouseArea {
            y: 40; width: parent.width; height: parent.height - 40
            property real startY: 0
            onPressed: mouse => startY = mouse.y
            onPositionChanged: mouse => { if (pressed) parent.moved = mouse.y - startY; }
            onCanceled: parent.cancels++
          }
        }
      \`, root);
      const savedUnder = talk.under;
      talk.under = (item, x, y) => {
        if (!card.visible) return false;
        const at = card.mapFromItem(item, x, y);
        return at.x >= 0 && at.y >= 0 && at.x < card.width && at.y < card.height;
      };
      turned.clear();
      // Covered downward and upward drags on card body do not cancel foreground MouseArea or switch pages.
      mouseDrag(root, 360, 220, 0, 200, Qt.LeftButton, Qt.NoModifier, 15);
      compare([turned.count, talk.atFoot, card.cancels], [0, true, 0], "covered down drag stays on card");
      verify(card.moved > 150, "foreground received full downward drag: " + card.moved);
      card.moved = 0;
      mouseDrag(root, 360, 440, 0, -200, Qt.LeftButton, Qt.NoModifier, 15);
      compare([turned.count, talk.atFoot, card.cancels], [0, true, 0], "covered up drag stays on card");
      verify(card.moved < -150, "foreground received full upward drag: " + card.moved);
      // Covered header DragHandler is not cancelled by StageScroll's DragHandler.
      mouseDrag(root, 360, 160, 0, 200, Qt.LeftButton, Qt.NoModifier, 15);
      compare([turned.count, talk.atFoot, card.headerCancels], [0, true, 0], "covered header drag stays on card");
      verify(card.headerMoved > 150, "foreground header DragHandler moved: " + card.headerMoved);
      // Covered drag over a raised replay sheet does not fold or resize it.
      talk.begin(40, "paused");
      tryVerify(() => talk.raised && talk.sheetUp > 200);
      card.moved = 0;
      mouseDrag(root, 360, 260, 0, 220, Qt.LeftButton, Qt.NoModifier, 15);
      compare([talk.raised, card.cancels], [true, 0], "covered drag over raised sheet stays on card");
      talk.toNow();
      const view = findChild(talk, "stageView");
      tryVerify(() => talk.atFoot && !talk.report().band && !view.snapping);
      // Exposed drag starting outside the card and crossing across it still switches pages on release.
      turned.clear();
      mouseDrag(root, 360, 90, 0, 200, Qt.LeftButton, Qt.NoModifier, 15);
      tryCompare(turned, "count", 1);
      compare(turned.signalArguments[0][0], "radio");
      mouseDrag(root, 360, 620, 0, -200, Qt.LeftButton, Qt.NoModifier, 15);
      tryCompare(talk, "atFoot", false);
      // Cancellation (grab stolen without release while enabled stays true) must not switch pages.
      talk.toNow();
      tryVerify(() => talk.atFoot && !view.snapping);
      turned.clear();
      const thief = Qt.createQmlObject("import QtQuick; Item { x: 0; y: 0; width: 120; height: 420; z: 20; property bool stole: false; DragHandler { target: null; dragThreshold: 180; onActiveChanged: if (active) parent.stole = true } }", root);
      mousePress(root, 50, 100);
      for (let i = 1; i <= 8; i++) mouseMove(root, 50, 100 + i * 30, 15);
      verify(thief.stole, "thief stole grab mid-drag");
      mouseRelease(root, 50, 340);
      wait(60);
      compare([turned.count, talk.atFoot], [0, true], "cancelled drag does not switch pages");
      thief.destroy();
      talk.under = savedUnder;
      card.destroy();
    }
    function test_stop_at_newest() {
      loader.active = true;
      const talk = loader.item, view = findChild(talk, "stageView");
      tryCompare(talk, "first", 0);
      talk.toLast();
      wait(300);
      // Even from less than a notch away, and still turning after the bounce.
      view.go(view.last - 12);
      wheel(-480);
      tryVerify(() => view.contentY > view.last && view.contentY <= view.last + view.give && !talk.atFoot, 1000, "a small bounce");
      for (let i = 0; i < 12; i++) { wait(80); wheel(-240); verify(!talk.atFoot); }
      tryVerify(() => !view.snapping && !view.handled && Math.abs(view.contentY - view.last) < 1);
      verify(!talk.atFoot);
      wheel(-120);
      tryVerify(() => !view.snapping && !view.handled && Math.abs(view.contentY - view.last) < 1);
      verify(!talk.atFoot && Math.abs(view.contentY - view.last) < 1, "one notch springs back to chat");
      wheel(-120);
      tryVerify(() => (view.snapping || view.away !== 0) && view.contentY < view.last + 30);
      wheel(-120); wait(100); wheel(-120);
      tryVerify(() => talk.atFoot && !view.snapping && !view.handled, 3000, "a scroll that comes as it springs back counts in full");
      wait(300); wheel(360);
      tryVerify(() => !talk.atFoot && !view.snapping && !view.handled && Math.abs(view.contentY - view.last) < 1, 3000);
      wheel(-120); wait(300); wheel(-120);
      tryVerify(() => talk.atFoot && view.contentY === view.end, 3000, "a new scroll from the bottom goes live, and an unhurried one does");
      wait(900);
      wheel(120); wait(300); wheel(120);
      tryVerify(() => !talk.atFoot && Math.abs(view.contentY - view.last) < 1, 3000, "and back the same way");
    }
    // In a tall window what was said stands above June, so nothing holds the page and one scroll goes through (Jon, 2026-12-30).
    function test_tall_scrolls_through() {
      loader.anchors.fill = undefined;
      loader.width = 320; loader.height = 700;
      loader.active = true;
      const talk = loader.item, view = findChild(talk, "stageView");
      tryCompare(talk, "first", 0);
      tryVerify(() => view.end > 0 && view.contentY === view.end && !view.snapping);
      verify(!view.holds);
      // Over the list above her, clear of the sheet a replay raises.
      const turn = by => mouseWheel(root, 150, 100, 0, by);
      const rests = (live, what) => tryVerify(() => !view.snapping && !view.handled && talk.atFoot === live && Math.abs(view.contentY - (live ? view.end : view.last)) < 1, 3000, what);
      turn(120); rests(false, "one notch up");
      wait(300); turn(-120); rests(true, "one notch down");
      wait(300); turn(120); rests(false, "up again");
      wait(300); view.go(view.last - 200);
      for (let i = 0; i < 5; i++) { turn(-240); wait(40); }
      rests(true, "a long scroll down goes through");
      // A hand has the page itself, with none of its way lost.
      const lag = [];
      mousePress(root, 8, 330);
      for (let i = 1; i <= 6; i++) { mouseMove(root, 8, 330 + i * 10, 15); lag.push(view.slack); }
      compare(lag.filter(v => v !== 0).length, 0);
      mouseRelease(root, 8, 390);
      rests(false, "a short pull");
      // A replay is still not left by a throw from further up.
      talk.replayAt(80);
      tryVerify(() => talk.report().band && !view.snapping && !view.handled);
      view.go(view.last - 200); wait(300);
      for (let i = 0; i < 5; i++) { turn(-240); wait(40); }
      tryVerify(() => !view.snapping && !view.handled && Math.abs(view.contentY - view.last) < 1, 3000);
      verify(talk.report().band && !talk.atFoot);
    }
    // Turned to from the radio, the list is at its newest line, though the rows of older ones are made meanwhile.
    function test_the_list_at_once() {
      root.automatic = false;
      loader.active = true;
      const talk = loader.item, at = () => talk.report();
      verify(talk.first > 0, "older lines have no rows yet");
      talk.leave();
      tryCompare(talk, "first", 0);
      wait(1200);
      verify(!at().atFoot);
      verify(Math.abs(at().y - at().last) < 1.5, at().y + " of " + at().last);
    }
    function test_the_tape_follows_the_list() {
      root.automatic = false;
      loader.active = true;
      const talk = loader.item, at = () => talk.report(), top = () => talk.where(at().spot).row[1];
      tryCompare(talk, "first", 0);
      tryVerify(() => at().end > 0 && at().y === at().end, 5000, "at rest, live");
      wheel(360);
      tryVerify(() => !at().atFoot && Math.abs(at().y - at().last) < 1.5);
      wait(900);
      wheel(480);
      wait(500);
      const was = at().spot, line = talk.where(was).row;
      verify(line[1] + line[3] / 2 > 0 && line[1] < line[3] + 12, "the tape stands at the topmost line");
      wheel(480);
      tryVerify(() => at().spot !== was, 2000, "and goes with the list");
      wait(500);
      const here = at().spot;
      press(talk.keyBoxes().press);
      compare(at().play.id, here, "Play begins there");
      talk.pause();
      talk.fold();
      wait(300);
      wheel(480);
      tryVerify(() => at().spot !== here, 2000, "a held replay lets the tape go with the reader");
      wait(500);
      const there = at().spot;
      press(talk.keyBoxes().press);
      compare(at().play.id, there);
      talk.closeBand();
      press(talk.keyBoxes().time);
      verify(at().choosing && at().moments === 20, "the counter opens the day's messages");
      talk.pick(40);
      compare(at().spot, "m40");
      verify(!at().choosing && Math.abs(top()) < 12, "one chosen is at the top");
      talk.reachLive();
      tryVerify(() => at().atFoot && at().y === at().end);
      const last = at().spot;
      press(talk.keyBoxes().back);
      const said = at().play;
      verify(said.where === "band" && said.list.includes(last), "back from live is the newest exchange, not the one before");
    }
    function press(at) { mouseClick(root, at[0] + at[2] / 2, at[1] + at[3] / 2); }
    function test_skip() {
      root.automatic = false;
      loader.active = true;
      const talk = loader.item, at = () => talk.report(), words = () => at().subtitle?.words ?? "";
      tryCompare(talk, "first", 0);
      // A turn of the wheel is lost on a page still coming to rest, as it is on a slow machine.
      tryVerify(() => at().end > 0 && at().y === at().end, 5000, "at rest, live");
      wheel(360);
      tryVerify(() => !at().atFoot);
      wait(900);
      talk.replayAt(81);
      tryCompare(talk.stage, "words", "Line 81. It has a second sentence to say.", 3000);
      press(talk.where("subtitle"));
      compare(words(), "And this one is the third of them, up after it.", "a press on the words is on to the next");
      compare(at().play.id, "m81");
      talk.pause();
      press(talk.where("subtitle"));
      tryVerify(() => at().play.id === "m82" && at().play.on === "paused", 1000, "past the last is the next line, held as it was");
      tryCompare(talk.stage, "words", "Line 82. It has a second sentence to say.");
      press(talk.where("subtitle"));
      compare(at().play.id, "m82");
      tryCompare(talk.stage, "words", "And this one is the third of them, up after it.");
      talk.pause();
      tryVerify(() => words() !== "", 3000);
      compare(words(), "And this one is the third of them, up after it.", "and it plays on from there");
    }
    function test_recording_defers_reply() {
      root.automatic = true;
      loader.active = true;
      const talk = loader.item;
      const fakeSpeaker = Qt.createQmlObject(
        'import QtQuick; QtObject { ' +
        'property bool on: true; property var tracks: ({}); property string beat: ""; property bool playing: false; property var opened: []; ' +
        'signal ended(); signal dropped(); ' +
        'function has(id) { return true; } ' +
        'function open(id, lines, news) { beat = id; opened = opened.concat([id]); } ' +
        'function say(id) { beat = id; } ' +
        'function stop() { beat = ""; playing = false; } ' +
        'function pause() {} function resume() {} function chime() {} ' +
        'function seconds() { return 0; } function length() { return 1; } function frame() { return -1; } ' +
        'function made() { return false; } function all() { return false; } ' +
        'function skip() {} function cut() {} function pass() {} }', root);
      talk.speaker = fakeSpeaker;
      tryCompare(talk, "first", 0);
      talk.recording = true;
      const muse = { id: "m85", who: "june", text: "Muse CLI is one route.", time: "12:35", day: "2026-01-02" };
      const sent = { id: "m86", who: "user", text: "Top bar misses now.", time: "12:35", day: "2026-01-02" };
      const reply = { id: "m87", who: "june", text: "Sent Pax.", time: "12:35", day: "2026-01-02" };
      talk.reread(root.history.concat([muse]), true);
      compare([talk.t.play, talk.waiting, fakeSpeaker.opened.length], [null, 1, 0], "held while recording");
      talk.recording = false;
      compare([talk.line.id, talk.waiting, fakeSpeaker.opened[0]], ["m85", 0, "m85"], "resumed once recording stops");
      talk.reread(root.history.concat([muse, sent]), true);
      compare(talk.line.id, "m85", "recorded message echo does not cut off catch-up");
      talk.reread(root.history.concat([muse, sent, reply]), true);
      compare([talk.line.id, talk.waiting], ["m85", 1], "next reply queues behind catch-up");
      fakeSpeaker.ended();
      compare([talk.line.id, talk.waiting], ["m87", 0], "next reply plays in order");
      // Race: dropped by recording before any word played defers it back to waiting.
      talk.recording = true;
      fakeSpeaker.dropped();
      compare([talk.t.play, talk.waiting], [null, 1], "unheard live line deferred on recording drop");
      talk.recording = false;
      compare([talk.line.id, talk.waiting], ["m87", 0], "deferred line resumes when recording stops");
      talk.speaker = null;
      fakeSpeaker.destroy();
    }
    function test_report_outlasts_message() {
      root.automatic = true;
      loader.active = true;
      const talk = loader.item;
      const fakeSpeaker = Qt.createQmlObject(
        'import QtQuick; QtObject { ' +
        'property bool on: true; property var tracks: ({}); property string beat: ""; property bool playing: false; property var opened: []; property int stops: 0; ' +
        'signal ended(); signal dropped(); ' +
        'function has(id) { return true; } ' +
        'function open(id, lines, news) { beat = ""; opened = opened.concat([id]); } ' +
        'function say(id) { beat = id; } ' +
        'function stop() { beat = ""; playing = false; stops++; } ' +
        'function pause() {} function resume() {} function chime() {} ' +
        'function seconds() { return 0; } function length() { return 1; } function frame() { return -1; } ' +
        'function made() { return false; } function all() { return false; } ' +
        'function skip() {} function cut() {} function pass() {} }', root);
      talk.speaker = fakeSpeaker;
      tryCompare(talk, "first", 0);
      const report = { id: "m85", who: "clanker", name: "Ada", harness: "codex", signal: "LOOK", text: "Radio stories reach June now.", time: "12:35", day: "2026-01-02" };
      const sent = { id: "m86", who: "user", text: "The other one was skipped.", time: "12:35", day: "2026-01-02" };
      const reply = { id: "m87", who: "june", text: "Neon is on it.", time: "12:35", day: "2026-01-02" };
      talk.reread(root.history.concat([report]), true);
      const stops = fakeSpeaker.stops;
      // June thinks from before the report's first word: nothing shows on the stage, and the sound is not touched.
      talk.working = "thinking";
      talk.reread(root.history.concat([report, sent]), true);
      compare([talk.line.id, talk.stage.working, talk.stage.toiling], ["m85", "", false], "the report goes on, and June thinks to herself");
      tryCompare(fakeSpeaker, "beat", "m85");
      talk.reread(root.history.concat([report, sent, reply]), true);
      compare([talk.line.id, talk.waiting, fakeSpeaker.opened.join(), fakeSpeaker.stops], ["m85", 1, "m85", stops], "her answer waits, and the report is neither stopped nor begun again");
      fakeSpeaker.ended();
      compare([talk.line.id, talk.waiting, talk.stage.working], ["m87", 0, "thinking"], "then her answer");
      talk.working = "";
      talk.speaker = null;
      fakeSpeaker.destroy();
    }
    function cleanup() { loader.active = false; loader.anchors.fill = root; }
  }
}
`);
	const all = [...(await readFile(join(dir, "tst_launch.qml"), "utf8")).matchAll(/function (test_\w+)\(/g)].map(m => m[1]).filter(name => !name.endsWith("_data"));
	assert.deepEqual(handled.filter(name => !all.includes(name)), []);
	await runQt(t, dir, all.filter(name => handled.includes(name) === mine));
});

test("the settings page offers a voice only where the daemon can change it, and only with its words", { skip: !process.env.JUNE_TEST_QML, timeout: 60000 }, async t => {
	const dir = await qtFolder(t);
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
    property var cast: null
    property bool local: true
    property string about: ""
    property var other: null
    property var link: ({ linked: true })
    property var calls: []
    function take(who) { called("take " + who); }
    function hearAs(who, voices) { called("hear " + who + " " + voices.join(",")); }
    function called(name) { calls = calls.concat([name]); }
    function hear(who) { called(who ? "try " + who : "hear"); }
    function use(who) { called(who ? "use " + who : "use"); }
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
  ClankerDetail { id: detail; width: 380; height: 900; visible: false; voice: voice; card: ({ slug: "ada", name: "Ada", harness: "claude", problems: [] }) }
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
      voice.about = "clanker:ada";
      verify(!part("voiceNotice").visible, "that was about a clanker's");
      voice.about = "";
      voice.notice = "";
    }
    function test_others() {
      const at = name => findChild(detail, "clankerVoice") && findChild(findChild(detail, "clankerVoice"), name);
      const click = name => { wait(20); mouseClick(at(name)); };
      sheet.visible = false; detail.visible = true;
      voice.supported = true; voice.draft = null; voice.calls = []; shell.linked = true;
      voice.cast = null;
      wait(50);
      verify(!at("castUsed").visible, "an older daemon has none");
      voice.cast = {};
      compare(at("castUsed").text, "none");
      verify(!at("castHear").visible); verify(!at("castTake").visible);
      voice.cast = { clanker: { id: "d", name: "robot.wav", seconds: 10.8 } };
      compare(at("castUsed").text, "robot.wav · 10.8 s");
      compare(at("castFrom").text, "From the default clanker.");
      verify(!at("castTake").visible, "nothing of its own to give up");
      voice.cast = Object.assign({ "harness:claude": { id: "c", name: "hum.wav", seconds: 3 } }, voice.cast);
      compare(at("castFrom").text, "From claude.");
      voice.cast = Object.assign({ "clanker:ada": { id: "a", name: "ada.wav", seconds: 4 } }, voice.cast);
      compare(at("castFrom").text, "Its own.");
      click("castHear"); click("castTake");
      compare(voice.calls, ["hear clanker:ada a,c,d", "take clanker:ada"]);
      voice.local = false;
      verify(!at("castHear").visible, "a computer without a voice of its own cannot try them");
      voice.local = true;
      voice.calls = [];
      voice.other = { who: "clanker:ada", name: "new.wav", pcm: "AAAA", seconds: 5 };
      voice.about = "clanker:ada";
      click("castTry"); click("castUse");
      compare(voice.calls, ["try clanker:ada", "use clanker:ada"]);
      detail.visible = false; sheet.visible = true;
      verify(!part("voiceWords").visible, "June's own section does not take it for hers");
      verify(sheet.navItems.some(x => x.id === "cast"));
      voice.other = null;
      wait(50);
      const row = part("castRow-harness:claude");
      mouseClick(row);
      wait(50);
      verify(findChild(row.parent, "castTake").visible);
      mouseClick(row);
      wait(50);
      verify(!findChild(row.parent, "castTake").visible);
      voice.supported = false; voice.cast = null; voice.calls = []; voice.about = "";
    }
  }
}
`);
	await runQt(t, dir);
});

test("a sample ends when the helper that makes it does", { skip: !process.env.JUNE_TEST_QS, timeout: 30000 }, async t => {
	const dir = await folder(t);
	await copyFile(new URL("../desktop/Speech.qml", import.meta.url), join(dir, "Speech.qml"));
	await writeFile(join(dir, "node"), `#!${bash}
echo '{"state":{"local":true,"engine":"pocket","version":"1"}}'
while read -r line; do case $line in *sample*) exit 1;; esac; done`, { mode: 0o755 });
	await writeFile(join(dir, "shell.qml"), `
import QtQuick
import Quickshell
ShellRoot {
  QtObject { id: link; property bool linked: true; function rid() { return "r"; } function send(request) { return true; } }
  Speech {
    id: speech
    link: link; listening: true; items: []
    onLocalChanged: if (local) console.log("ASKED " + sample({ id: "s1", text: "Hm" }))
    onSampled: (id, pcm) => console.log("SAMPLED " + id + "." + pcm + ".")
  }
  Component.onCompleted: speech.receive({ type: "hello", features: ["speech"] })
}
`);
	const child = spawn(process.env.JUNE_TEST_QS, ["-p", join(dir, "shell.qml")], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, XDG_RUNTIME_DIR: dir, WAYLAND_DISPLAY: "", QS_DISABLE_CRASH_HANDLER: "1", ...offscreen }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", data => { output += data; });
	const closed = once(child, "close");
	t.after(async () => { child.kill(); await closed; });
	for (let i = 0; i < 100 && !output.includes("SAMPLED"); i++) await new Promise(done => setTimeout(done, 50));
	assert.match(output, /ASKED true[^]*SAMPLED s1\.\./);
});
