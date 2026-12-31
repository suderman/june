// What Radio June's picture shows once it is off: the test card, drawn offscreen, and the lens that stays to show it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const qml = process.env.JUNE_TEST_QML;
const source = (file) => new URL(`../${file}`, import.meta.url);

/** FILES of the desktop beside a tst_ file holding CASES, run offscreen with a Quickshell that does nothing. */
async function run(t, files, cases, stubs = {}) {
	const dir = await mkdtemp(join(tmpdir(), "june-radio-picture-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui")); await mkdir(join(dir, "modules/Quickshell"), { recursive: true });
	for (const file of files) await cp(source(`desktop/${file}`), join(dir, "ui", file));
	for (const [file, text] of Object.entries(stubs)) await writeFile(join(dir, "ui", file), text);
	await writeFile(join(dir, "modules/Quickshell/qmldir"), "module Quickshell\nsingleton Quickshell 1.0 Quickshell.qml\n");
	await writeFile(join(dir, "modules/Quickshell/Quickshell.qml"), "pragma Singleton\nimport QtQuick\nQtObject { function shellPath(p) { return p; } }\n");
	await writeFile(join(dir, "tst_picture.qml"), `import QtQuick\nimport QtTest\nimport "ui"\n${cases}`);
	const env = { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1", QML2_IMPORT_PATH: `${join(dir, "modules")}:${process.env.QML2_IMPORT_PATH ?? ""}` };
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.doesNotMatch(output, /TypeError|ReferenceError/);
}

test("the test card fills any stage with seven bars, and its letters are never stretched", { skip: !qml, timeout: 30000 }, (t) => run(t, ["StageNoSignal.qml"], `
Item {
  width: 1200; height: 900
  StageNoSignal { id: card }
  TestCase {
    name: "NoSignal"; when: windowShown
    function test_card_data() { return [{ tag: "phone", w: 330, h: 440 }, { tag: "wide", w: 1200, h: 500 }, { tag: "tall", w: 500, h: 900 }, { tag: "tiny", w: 240, h: 135 }]; }
    function test_card(on) {
      card.width = on.w; card.height = on.h;
      const panel = findChild(card, "noSignal"), u = card.unit * card.dots;
      verify(u >= 1); compare(u, Math.round(u), "whole pixels");
      compare(panel.width / panel.height, 84 / 17);
      verify(panel.width < on.w && panel.height < on.h);
      verify(Math.abs(panel.x + panel.width / 2 - on.w / 2) <= 1);
      const shot = grabImage(card), at = (n) => Math.floor(on.w * (n + 0.5) / 7), is = (n, down, ink) => verify(Qt.colorEqual(shot.pixel(at(n), Math.floor(on.h * down)), ink), n + " at " + down + " is not " + ink);
      ["white", "yellow", "cyan", "#00ff00", "magenta", "red", "blue"].forEach((ink, n) => is(n, 0.1, ink));
      ["blue", "black", "yellow", "magenta", "cyan", "#525252", "white"].forEach((ink, n) => is(n, 0.735, ink));
      // The N: a stroke two squares wide, and the black around it.
      const dot = (x, y) => shot.pixel(Math.floor(panel.x + (x + 0.5) * card.unit), Math.floor(panel.y + (y + 0.5) * card.unit));
      verify(Qt.colorEqual(dot(7, 5), "white")); verify(Qt.colorEqual(dot(8, 11), "white")); verify(Qt.colorEqual(dot(9, 5), "black")); verify(Qt.colorEqual(dot(3, 3), "black"));
    }
  }
}`));

test("the phone's test card has the same colours and letters", async () => {
	const desktop = await readFile(source("desktop/StageNoSignal.qml"), "utf8"), phone = await readFile(source("android/src/main/kotlin/net/suderman/june/Tape.kt"), "utf8");
	const letters = (text) => text.match(/"[#.]{60,}"/g), inks = (text, form) => [...text.matchAll(form)].map((m) => m[1].toLowerCase());
	assert.equal(letters(desktop).length, 7);
	assert.deepEqual(letters(phone), letters(desktop));
	const card = phone.slice(phone.indexOf("private val Bars"), phone.indexOf("private val Letters"));
	const bars = inks(desktop.slice(desktop.indexOf("bands: ["), desktop.indexOf("letters: [")), /"#([0-9a-f]{6})"/g);
	assert.equal(bars.length, 21);
	assert.deepEqual(inks(card, /0xFF([0-9A-F]{6})/g), bars);
});

test("static stands from the moment the test card goes until the broadcast has a picture", { skip: !qml, timeout: 30000 }, (t) => run(t, ["StageStatic.qml", "stage-static.frag.qsb"], `
Item {
  width: 300; height: 200
  Component { id: made; StageStatic { width: 300; height: 200 } }
  TestCase {
    name: "Static"; when: windowShown
    function test_lost() {
      const snow = createTemporaryObject(made, parent);
      snow.start(); snow.lose(); compare(snow.amount, 1, "off again while it was still tuning in");
      wait(200); compare(snow.amount, 1); tryCompare(snow, "visible", false, 700);
      snow.start(); wait(600); compare(snow.amount, 1, "the next Play waits for its picture again");
    }
    function test_waits() {
      const snow = createTemporaryObject(made, parent);
      verify(!snow.visible);
      snow.start(); compare(snow.amount, 1); verify(snow.visible, "at once");
      wait(1000); compare(snow.amount, 1, "nothing to show yet");
      snow.there = true; tryCompare(snow, "visible", false, 1500);
      snow.start(); wait(300); compare(snow.amount, 1, "long enough to be seen, however soon the picture is there");
      snow.stop(); verify(!snow.visible); wait(900); verify(!snow.visible, "off again, it stays away");
    }
    function test_gives_up() { const snow = createTemporaryObject(made, parent); snow.start(); wait(3500); compare(snow.amount, 1); tryCompare(snow, "visible", false, 2000); }
    function test_still() { const snow = createTemporaryObject(made, parent, { moves: false, there: true }); snow.start(); compare(snow.amount, 1); tryCompare(snow, "amount", 0, 1200); }
  }
}`));

test("Stop leaves the radio's lens up, and only another device taking it over closes it", { skip: !qml, timeout: 30000 }, (t) => run(t, ["Radio.qml", "radio.mjs", "sounds.mjs"], `
Item {
  QtObject { id: june; property bool linked: true; property string livingSounds: "off"; property int n: 0; property var juneVoice: ({ busy: "", playing: false }); property var ear: ({ stage: "" }); signal submitted(); function rid() { return "r" + ++n; } function send(m) {} function say(w) {} }
  QtObject { id: voice; property bool airs; property bool lines: true; property bool active: false; property var status: ({ ready: true, state: "idle", playing: "" }); property string output: ""; function sting(f) {} }
  Component { id: made; Radio { shell: june; speech: voice } }
  TestCase {
    name: "Stop"
    function playing() {
      const radio = createTemporaryObject(made, parent);
      radio.receive({ type: "hello", features: ["radio"] });
      radio.start(true);
      radio.receive({ type: "radio", on: true, mine: true, paused: false, items: [], next: [] });
      verify(radio.mine && radio.watching);
      return radio;
    }
    function test_stop() {
      const radio = playing();
      radio.off();
      radio.receive({ type: "radio", on: false, mine: false, paused: false, items: [], next: [] });
      verify(!radio.s.on && !radio.wanted); verify(radio.watching, "the lens stays, to show that it is off");
    }
    function test_taken() {
      const radio = playing();
      radio.receive({ type: "radio", on: true, mine: false, paused: false, items: [], next: [] });
      verify(!radio.watching);
    }
  }
}`, { "StageSpeech.qml": `import QtQuick
QtObject {
  property var speech; property bool on; property var others; property var tracks: ({}); property var unsaid: ({}); property var coming: []
  property string beat: ""; property bool playing: false; property real position: 0; property real lag: 0; property int started: 0
  signal ended(); signal dropped()
  function open(id, lines, now) { coming = lines; } function say(id) { beat = id; } function stop() { beat = ""; coming = []; } function pause() {} function resume() {}
}` }));
