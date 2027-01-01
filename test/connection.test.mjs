// Exercise Qt's actual connection and panel menu offscreen, without opening a window on the user's desktop.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { once } from "node:events";
import zlib from "node:zlib";
import { test } from "node:test";
import { WebSocketServer } from "ws";

const qml = process.env.JUNE_TEST_QML;

test("Qt binds Play and Stop to the pressed reply and output", { skip: !qml, timeout: 30000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-gestures-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui"));
	for (const file of ["SpeechButtons.qml", "strip.mjs", "flags.mjs", "clankers.mjs"]) await copyFile(new URL(`../desktop/${file}`, import.meta.url), join(dir, "ui", file));
	await mkdir(join(dir, "ui", "shared"));
	await copyFile(new URL("../shared/harnesses.mjs", import.meta.url), join(dir, "ui", "shared", "harnesses.mjs"));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	await writeFile(join(dir, "tst_gestures.qml"), `
import QtQuick
import QtTest
import "ui"
Item {
  width: 300; height: 100
  QtObject {
    id: speech
    property bool supported: true
    property var items: [{id: "42", text: "The door combo is 0429."}]
    property string output: "Twin"
    property var status: ({})
    property var calls: []
    function act(action, item, version = status.version) { calls.push([action, item, version]); }
  }
  SpeechButtons {
    id: controls
    voice: speech
    dataPanel: ({ elements: [{kind:"june", replyId:"42"}] })
  }
  TestCase {
    name: "SpeechGestures"
    when: windowShown
    function status(playing, version) { speech.status = {ready:true, playing:playing, version:version}; }
    function init() { speech.calls = []; status("42", "first"); }
    function test_completion() {
      mousePress(controls, 20, 14);
      status("", "first");
      mouseRelease(controls, 20, 14);
      compare(speech.calls, []);
    }
    function test_stop_on_new_output() {
      mousePress(controls, 20, 14);
      status("42", "second");
      mouseRelease(controls, 20, 14);
      compare(speech.calls, []);
    }
    function test_output_change() {
      mousePress(controls, 20, 14);
      status("", "second");
      mouseRelease(controls, 20, 14);
      compare(speech.calls, []);
      mousePress(controls, 20, 14);
      status("", "third");
      mouseRelease(controls, 20, 14);
      compare(speech.calls, []);
    }
    function test_held_space() {
      controls.children[0].forceActiveFocus();
      keyPress(Qt.Key_Space);
      status("", "first");
      keyPress(Qt.Key_Space);
      keyRelease(Qt.Key_Space);
      compare(speech.calls, []);
      keyClick(Qt.Key_Space);
      status("42", "first");
      keyClick(Qt.Key_Space);
      compare(speech.calls, [["play","42","first"],["stop","42","first"]]);
    }
    function test_ordinary_clicks() {
      mouseClick(controls, 20, 14);
      status("", "first");
      mouseClick(controls, 20, 14);
      compare(speech.calls, [["stop","42","first"],["play","42","first"]]);
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.doesNotMatch(output, /TypeError|ReferenceError|Binding loop/);
});

test("Qt renders artifact beats in both looks, bounds previews and copies full literal text", { skip: !qml, timeout: 30000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-artifacts-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui"));
	for (const file of ["Artifact.qml", "ArtifactButton.qml", "ArtifactIcon.qml", "Preview.qml", "TaskTool.qml", "EvidenceView.qml", "evidence.mjs", "Glide.qml", "ScrubBar.qml", "scroll.mjs", "ConsolePanel.qml", "Panel.qml", "SpeechButtons.qml", "Balloon.qml", "ClankerBalloon.qml", "Backdrop.qml", "Scenery.qml", "SceneThings.qml", "SceneVisit.qml", "SceneSheet.qml", "rooms.mjs", "FileCard.qml", "Code.mjs", "console.mjs", "compose.mjs", "strip.mjs", "flags.mjs", "clankers.mjs", "light.mjs", "live.mjs", "scenery.mjs", "keys.mjs", "board.mjs"]) await copyFile(new URL(`../desktop/${file}`, import.meta.url), join(dir, "ui", file));
	await mkdir(join(dir, "ui", "shared"));
	await copyFile(new URL("../shared/harnesses.mjs", import.meta.url), join(dir, "ui", "shared", "harnesses.mjs"));
	await copyFile(new URL("../shared/task-states.mjs", import.meta.url), join(dir, "ui", "shared", "task-states.mjs"));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	await writeFile(join(dir, "tst_artifacts.qml"), `
import QtQuick
import QtTest
import "ui"
import "ui/strip.mjs" as Strip
import "ui/board.mjs" as Board
Item {
  id: root
  width: 900; height: 700
  property string raw: "  <b>literal</b> & “quoted”—\\t😀\\n\\n" + "a long line to wrap ".repeat(20000)
  property string copied: ""
  Artifact { id: card; content: ({ text: root.raw, language: "text", lines: null }); onPreview: item => modal.show(item); onCopyText: text => root.copied = text }
  Preview { id: modal; anchors.fill: parent; onCopyText: text => root.copied = text }
  ConsolePanel { id: consoleView; visible: false; width: 340; onCopyText: text => root.copied = text; json: JSON.stringify({ elements: [{kind: "june", id:"a#0", artifact:card.content, text:root.raw}] }) }
  Panel { id: comicView; visible: false; width: 340; onCopyText: text => root.copied = text; json: JSON.stringify({id:"a", side:"left", elements:[{kind:"june",id:"a#0",text:root.raw,artifact:card.content}]}) }
  TestCase {
    name: "Artifacts"
    when: windowShown
    function cleanup() { modal.close(); root.copied = ""; card.maxWidth = 400; card.content = {text:root.raw, language:"text", lines:null}; }
    function test_shared_contracts() {
      compare(Board.nextStates("WORK"), ["TODO", "LOOK", "HOLD", "DONE"]);
      compare(Board.colours().aliases.antigravity, "agy");
      compare(Board.startsAt({ scheduled: "<2026-11-07 Sat 09:30>", scheduledAt: 1000 }, "2026-11-07", 1000), "now");
    }
    function test_qml_engine_and_console() {
      const item = {kind: "assistant", id:"a", text:root.raw, parts:[{text:"Intro"}, {text:root.raw, artifact:true, language:"text"}], streaming:false};
      const panels = Strip.panels([item]);
      compare(panels.reduce((n,p) => n+p.elements.length,0), 2);
      const beat = panels.reduce((all,p) => all.concat(p.elements), []).find(e => e.artifact);
      compare(beat.artifact.text, root.raw);
      consoleView.visible = true;
      tryVerify(() => consoleView.height > 0 && consoleView.height < 300);
      findChild(consoleView,"copy").clicked(); compare(root.copied, root.raw); root.copied = "";
      consoleView.visible = false;
      comicView.visible = true;
      for (const width of [340,820]) {
        comicView.width = width;
        tryVerify(() => comicView.sizes.length === 1 && comicView.sizes[0].h > 0);
        verify(comicView.sizes[0].h <= 272);
        verify(comicView.sizes[0].w <= comicView.m.textWidth);
        const box = comicView.layout.elements[0];
        verify(box.x >= 0 && box.x+box.w <= width);
      }
      findChild(comicView,"copy").clicked(); compare(root.copied, root.raw);
      comicView.visible = false;
    }
    function test_bound_and_copy() {
      for (const width of [340,820]) {
        card.maxWidth = width;
        verify(card.w <= width); verify(card.h <= 272);
        verify(findChild(card,"excerpt").text.length <= 1600);
        const copy = findChild(card,"copy"); mouseClick(copy, copy.width/2, copy.height/2);
        compare(root.copied, root.raw);
        root.copied = "";
        verify(!modal.open, "copy does not open preview");
      }
    }
    function test_full_preview_and_keyboard() {
      const expand = findChild(card,"expand"); expand.forceActiveFocus(); keyClick(Qt.Key_Return);
      compare(modal.open,true); compare(modal.words,root.raw);
      compare(findChild(modal,"external").visible,false);
      const copy = findChild(modal,"copy"); copy.forceActiveFocus(); keyClick(Qt.Key_Space);
      compare(root.copied,root.raw);
      const close = findChild(modal,"close"); close.forceActiveFocus(); keyClick(Qt.Key_Return); compare(modal.open,false);
    }
    function test_card_header_and_overflow() {
      for (const text of ["", "Short draft", "One\\nTwo\\nThree"]) {
        card.content = {text, language:"text", lines:null};
        tryCompare(card, "overflow", false);
        verify(!findChild(card,"more").visible, "short and empty text have no footer");
        compare(findChild(card,"title").text, "Copy text");
      }
      const text = Array.from({length:13}, (_,i) => "line " + i).join("\\n");
      card.content = {text, language:"a-very-long-language-label-that-must-not-overlap-controls", lines:null};
      tryCompare(card, "overflow", true);
      compare(card.hiddenLines,5);
      compare(findChild(card,"more").label, "Show more (5 lines)");
      const more = findChild(card,"more"); more.forceActiveFocus(); keyClick(Qt.Key_Space);
      compare(modal.words,text); modal.close();
      const expand = findChild(card,"expand");
      verify(findChild(card,"title").x + findChild(card,"title").width < expand.x);
      expand.forceActiveFocus(); keyClick(Qt.Key_Return); compare(modal.words,text); modal.close();
      card.content = {text:"wrapped ".repeat(100), language:"text", lines:null};
      tryCompare(card, "overflow", true);
      compare(findChild(card,"more").label,"Show more");
    }
    function test_empty_and_replaced() {
      modal.show({kind:"artifact",text:"",name:"Empty"});
      compare(modal.words, ""); compare(findChild(modal,"status").visible,false);
      modal.show({kind:"artifact",text:"replacement",name:"New",lines:null});
      compare(modal.words, "replacement"); compare(modal.lit, null);
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.doesNotMatch(output, /TypeError|ReferenceError|Binding loop/);
});

test("Qt shows still or pulsing typing dots in an empty streaming comic balloon until her first words", { skip: !qml, timeout: 30000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-dots-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui"));
	for (const file of ["Artifact.qml", "ArtifactButton.qml", "ArtifactIcon.qml", "Panel.qml", "SpeechButtons.qml", "Balloon.qml", "ClankerBalloon.qml", "Backdrop.qml", "Scenery.qml", "SceneThings.qml", "SceneVisit.qml", "SceneSheet.qml", "rooms.mjs", "FileCard.qml", "Code.mjs", "compose.mjs", "strip.mjs", "flags.mjs", "clankers.mjs", "light.mjs", "live.mjs", "scenery.mjs", "keys.mjs"]) await copyFile(new URL(`../desktop/${file}`, import.meta.url), join(dir, "ui", file));
	await mkdir(join(dir, "ui", "shared"));
	await copyFile(new URL("../shared/harnesses.mjs", import.meta.url), join(dir, "ui", "shared", "harnesses.mjs"));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	await writeFile(join(dir, "tst_dots.qml"), `
import QtQuick
import QtQuick.Controls
import QtTest
import "ui"
import "ui/strip.mjs" as Strip
Item {
  id: root
  width: 600; height: 500
  function reply(text, streaming) { return JSON.stringify({ id: "a", side: "left", elements: [{ kind: "june", id: "a#0", text, streaming, at: 1734555600000 }] }); }
  Panel { id: comicView; width: 600; json: root.reply("", true) }
  QtObject {
    id: speech
    property bool supported: true
    property string output: "Test"
    property var items: [{id:"42", text:"Here."}]
    property var status: ({ready:true, playing:"", version:"v"})
    property var calls: []
    function act(action, item, version, ticket) {
      calls.push([action, item, version, ticket]);
      status = {ready:true, playing:item, version:"v", pauseTicket:"first", state:action === "pause" ? "paused" : "audio"};
    }
  }
  TestCase {
    name: "Dots"
    when: windowShown
    function balloon() { const dots = findChild(comicView, "dots"); return dots ? dots.parent : null; }
    function test_speech_corner() {
      comicView.json = JSON.stringify({id:"a", side:"right", elements:[{kind:"june", id:"42#0", replyId:"42", text:"Here."}]});
      comicView.voice = speech;
      tryVerify(() => balloon() && findChild(comicView, "speech-42") && comicView.sizes[0]?.h > 0);
      const b = balloon(), button = findChild(comicView, "speech-42");
      const height = comicView.shownHeight;
      compare(comicView.implicitHeight, height);
      mouseMove(root, 1, 1);
      tryCompare(button, "opacity", 0);
      mouseMove(b, b.width/2, b.height/2);
      tryCompare(button, "opacity", 1);
      const corner = button.mapToItem(b, 16, 16);
      verify(corner.x < 10 && corner.y > b.height - 10);
      mouseMove(button, 5, 26);
      compare(button.opacity, 1);
      compare(speech.calls, []);
      mouseClick(button, 5, 26);
      mouseMove(root, 1, 1);
      root.forceActiveFocus();
      compare(button.opacity, 1);
      compare(button.Accessible.name, "Pause reply on Test");
      const hint = comicView.collectHints(root, "").find(h => h.label === "Pause reply");
      verify(!!hint);
      hint.press();
      verify(button.activeFocus);
      compare(speech.calls.length, 1);
      keyClick(Qt.Key_Escape);
      verify(root.activeFocus);
      keyClick(Qt.Key_Tab);
      verify(button.activeFocus);
      keyClick(Qt.Key_Space);
      compare(button.opacity, 1);
      compare(button.Accessible.name, "Resume reply on Test");
      root.forceActiveFocus();
      compare(button.opacity, 1);
      compare(comicView.implicitHeight, height);
      mouseClick(button, 16, 16);
      compare(button.Accessible.name, "Pause reply on Test");
      button.forceActiveFocus();
      keyPress(Qt.Key_Space);
      speech.status = {ready:true, playing:"42", version:"v", pauseTicket:"second", state:"audio"};
      keyRelease(Qt.Key_Space);
      compare(speech.calls, [["play","42","v",""],["pause","42","v","first"],["resume","42","v","first"]]);
      speech.status = {ready:true, playing:"42", version:"v"};
      compare(button.Accessible.name, "Stop reply on Test");
      compare(comicView.implicitHeight, height);
      speech.items = [{id:"42", text:"Here.", private:true}];
      tryVerify(() => !findChild(comicView, "speech-42"));
    }
    function test_dots() {
      tryVerify(() => findChild(comicView, "dots") !== null && comicView.sizes.length === 1 && comicView.sizes[0].h > 0);
      const dots = findChild(comicView, "dots");
      const b = dots.parent;
      const tones = () => dots.children.filter(d => d.objectName === "dot").map(d => d.opacity);
      compare(tones().length, 3);
      verify(dots.visible); verify(b.waiting);
      compare(b.text, "", "no cursor in an empty balloon");
      compare(dots.Accessible.name, "Working on a reply");
      verify(dots.moving, "offscreen asks for no reduced motion");
      const size = [b.w, b.h];
      // The pulse moves only opacity: the balloon keeps its size frame to frame.
      const seen = new Set();
      for (let i = 0; i < 8; i++) { wait(150); seen.add(tones().map(o => o.toFixed(2)).join()); compare([b.w, b.h], size); }
      verify(seen.size > 3, "the dots pulse: " + [...seen].join(" | "));
      verify(dots.x >= b.padX && dots.x + dots.width <= b.w - b.padX);
      // Still dots when motion is reduced: one middle tone, no running loop.
      dots.moving = false;
      const still = tones();
      wait(300);
      compare(tones(), still);
      for (const o of still) fuzzyCompare(o, 0.6, 0.001);
      dots.moving = true;
      // First words: the dots go and the usual cursor streams with them.
      comicView.json = root.reply("Synthetic reply, arriving", true);
      tryVerify(() => !dots.visible);
      verify(b.text.indexOf("Synthetic") >= 0 && b.text.indexOf("\u258d") >= 0);
      verify(!b.waiting);
      // Whitespace is still no words.
      comicView.json = root.reply("  ", true);
      tryVerify(() => dots.visible);
      // Completed: words only, no dots or cursor.
      comicView.json = root.reply("Synthetic reply, arriving.", false);
      tryVerify(() => !dots.visible);
      verify(b.text.indexOf("\u258d") < 0);
      compare(b.parent.sentAt, 1734555600000);
      mouseMove(b, b.width/2, b.height/2);
      tryVerify(() => b.parent.ToolTip.visible);
      verify(b.parent.ToolTip.text.includes("2024"));
      mouseMove(root, 1, 1);
      tryVerify(() => !b.parent.ToolTip.visible);
      // A completed blank reply waits for nothing, and history never letters one.
      comicView.json = root.reply("", false);
      tryVerify(() => !b.waiting && !dots.visible);
      compare(Strip.panels([{ kind: "assistant", id: "h", text: "", streaming: false }]).reduce((n, p) => n + p.elements.length, 0), 0);
      // Stopped or removed: the balloon goes with its loop.
      comicView.json = root.reply("", true);
      tryVerify(() => findChild(comicView, "dots") && findChild(comicView, "dots").visible);
      comicView.json = JSON.stringify({ id: "a", side: "left", elements: [] });
      tryVerify(() => findChild(comicView, "dots") === null);
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.doesNotMatch(output, /TypeError|ReferenceError|Binding loop/);
});

test("Qt caps a long pasted note at about ten lines and shows all of it in the preview", { skip: !qml, timeout: 30000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-note-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui"));
	for (const file of ["Artifact.qml", "ArtifactButton.qml", "ArtifactIcon.qml", "Panel.qml", "SpeechButtons.qml", "Balloon.qml", "ClankerBalloon.qml", "Backdrop.qml", "Scenery.qml", "SceneThings.qml", "SceneVisit.qml", "SceneSheet.qml", "rooms.mjs", "FileCard.qml", "Code.mjs", "compose.mjs", "strip.mjs", "flags.mjs", "clankers.mjs", "light.mjs", "live.mjs", "scenery.mjs", "keys.mjs"]) await copyFile(new URL(`../desktop/${file}`, import.meta.url), join(dir, "ui", file));
	await mkdir(join(dir, "ui", "shared"));
	await copyFile(new URL("../shared/harnesses.mjs", import.meta.url), join(dir, "ui", "shared", "harnesses.mjs"));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	await writeFile(join(dir, "tst_note.qml"), `
import QtQuick
import QtTest
import "ui"
Item {
  id: root
  width: 600; height: 900
  property var previewed: null
  readonly property string wall: Array.from({ length: 60 }, (_, i) => "Line " + (i + 1) + " of a prompt pasted from somewhere else, long enough to wrap.").join("\\n")
  function note(text) { return JSON.stringify({ id: "u", side: "left", elements: [{ kind: "user", id: "u#0", text: text, item: { id: "u", text: text, source: "gui" } }] }); }
  Panel { id: comicView; width: 600; json: root.note(root.wall); onPreview: item => root.previewed = item }
  Panel { id: shownView; y: 400; width: 600; json: JSON.stringify({ id: "s", side: "right", elements: [] }); onPreview: item => root.previewed = item }
  TestCase {
    name: "Note"
    when: windowShown
    function test_long_note() {
      tryVerify(() => comicView.sizes.length === 1 && comicView.sizes[0].h > 0);
      const more = findChild(comicView, "noteShowAll");
      verify(more.visible, "a long note offers all of it");
      verify(comicView.sizes[0].h < 300, "capped: " + comicView.sizes[0].h);
      verify(more.text.indexOf("Show all") === 0 && more.text.indexOf("lines") > 0, more.text);
      mouseClick(more, more.width / 2, more.height / 2);
      tryVerify(() => root.previewed !== null);
      compare(root.previewed.kind, "artifact");
      compare(root.previewed.text, root.wall, "the whole message, as written");
      verify(root.previewed.note === true, "drawn as the user's note, not a page of code");
      // A short note: as before, all of it, nothing to open.
      root.previewed = null;
      comicView.json = root.note("Two lines\\nof words.");
      tryVerify(() => comicView.sizes.length === 1 && comicView.sizes[0].h > 0 && comicView.sizes[0].h < 120);
      verify(!findChild(comicView, "noteShowAll").visible);
    }
    // Each of several files June showed opens itself, not the first.
    function test_shown_files_open_themselves() {
      const file = (name, id) => ({ id: id, n: 0, name: name, size: "9 B", type: "text/html", preview: "html", expired: false });
      root.previewed = null;
      shownView.attached = "https://x.example/attached/k/";
      shownView.json = JSON.stringify({ id: "s", side: "right", elements: [{ kind: "shown", id: "s1", files: [file("a.html", "s1"), file("b.html", "s2")] }] });
      const card = (from, name) => { for (const c of from.children) { if (c.file?.name === name && c.chosen) return c; const in_ = card(c, name); if (in_) return in_; } return null; };
      tryVerify(() => card(shownView, "b.html") !== null);
      waitForRendering(shownView);
      const b = card(shownView, "b.html");
      mouseClick(b, b.width / 2, b.height / 2);
      tryVerify(() => root.previewed !== null);
      compare(root.previewed.name, "b.html"); compare(root.previewed.at, 1); compare(root.previewed.kind, "html");
      compare(root.previewed.url, "https://x.example/attached/k/s2/file/0"); compare(root.previewed.set.length, 2);
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.doesNotMatch(output, /TypeError|ReferenceError|Binding loop/);
});

test("Quickshell clipboard writes preserve NBSP, CRLF and Unicode separators without a text document", { skip: !process.env.JUNE_TEST_QS, timeout: 15000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-clipboard-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await writeFile(join(dir, "shell.qml"), `
import QtQuick
import Quickshell
import ${JSON.stringify(new URL("../desktop", import.meta.url).href)}
ShellRoot {
  Item {
    id: root
    property string raw: "  a\\u00a0b\\r\\n“quoted”—\\u2028line\\u2029paragraph\\t<literal> & 😀\\n" + "x".repeat(200001)
    Artifact { id: card; content: ({text: root.raw, language:"text", lines:null}); onCopyText: text => Quickshell.clipboardText = text }
    Preview { id: modal; onCopyText: text => Quickshell.clipboardText = text }
    function button(item) { for (const child of item.children) if (child.objectName === "copy") return child; }
    Component.onCompleted: Qt.callLater(() => {
      button(card).clicked();
      if (Quickshell.clipboardText !== raw) { console.error("CARD_COPY_FAILED"); Qt.quit(); return; }
      Quickshell.clipboardText = "reset";
      modal.show({kind:"artifact", name:"Full", text:raw});
      // Preview's button belongs to its bottom row.
      for (const row of modal.children) for (const child of row.children) if (child.objectName === "copy") child.clicked(null);
      if (Quickshell.clipboardText !== raw) console.error("PREVIEW_COPY_FAILED");
      else console.log("CLIPBOARD_EXACT");
      Qt.quit();
    })
  }
}
`);
	// Keep Quickshell's runtime files private and let crashes exit instead of holding the test's pipes open.
	const child = spawn(process.env.JUNE_TEST_QS, ["-p", join(dir, "shell.qml")], { env: { ...process.env, XDG_RUNTIME_DIR: dir, QS_DISABLE_CRASH_HANDLER: "1", QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.match(output, /CLIPBOARD_EXACT/);
	assert.doesNotMatch(output, /COPY_FAILED|TypeError|ReferenceError/);
});

test("Qt reconnects a silent socket, reattaches for a fresh view, and supports manual refresh", { skip: !qml, timeout: 15000 }, async (t) => {
	const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
	await once(server, "listening");
	t.after(() => { for (const ws of server.clients) ws.terminate(); server.close(); });
	const dir = await mkdtemp(join(tmpdir(), "june-connection-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const source = new URL("../desktop", import.meta.url).href;
	await writeFile(join(dir, "main.qml"), `
import QtQuick
import ${JSON.stringify(source)}
Item {
  Connection {
    id: link
    url: "ws://127.0.0.1:${server.address().port}"
    token: () => "test-token"
    probeMs: 50
    timeoutMs: 250
    retryMs: 50
    onLinkedChanged: console.log("LINK " + linked)
    onReceived: reply => {
      if (reply.type === "view") console.log("VIEW " + reply.generation);
      if (reply.type === "refresh-test") link.refresh();
    }
  }
}
`);
	let attempts = 0;
	let probes = 0;
	let latest;
	server.on("connection", (ws) => {
		const generation = ++attempts;
		latest = ws;
		ws.on("message", (data) => {
			const request = JSON.parse(data.toString());
			if (request.op === "hello") {
				assert.equal(request.token, "test-token");
				ws.send(JSON.stringify({ type: "hello", requestId: request.requestId, protocol: 1 }));
			} else if (request.op === "attach") {
				ws.send(JSON.stringify({ type: "view", reset: true, items: [], generation }));
			} else if (request.op === "status") {
				probes += 1;
				// Generation one stays open but never replies, like a dead proxy connection after suspend.
				if (generation > 1) ws.send(JSON.stringify({ type: "status", requestId: request.requestId, status: {} }));
			} else assert.fail(`unexpected request ${request.op}`);
		});
	});
	const child = spawn(qml, ["-f", join(dir, "main.qml")], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	const closed = once(child, "close");
	t.after(async () => { child.kill(); await closed; });
	let output = "";
	const waiters = new Set();
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output += chunk; for (const check of waiters) check(); });
	child.on("error", (error) => { output += error.message; for (const check of waiters) check(); });
	const waitFor = (text) => new Promise((resolve, reject) => {
		const timer = setTimeout(() => { waiters.delete(check); reject(new Error(`missing ${text}:\n${output}`)); }, 4000);
		const check = () => { if (output.includes(text)) { clearTimeout(timer); waiters.delete(check); resolve(); } };
		waiters.add(check);
		check();
	});
	await waitFor("VIEW 1");
	await waitFor("VIEW 2");
	assert.ok(probes > 0, "quiet connections are probed without submitting a message");
	assert.match(output, /LINK false/, "a dead link stops claiming to be connected");
	await new Promise((resolve) => setTimeout(resolve, 600));
	assert.equal(attempts, 2, "status replies keep an idle connection alive");
	latest.send(JSON.stringify({ type: "refresh-test" }));
	await waitFor("VIEW 3");
});

test("Qt's terminal asks for a closed session to be reopened only when a person opened it, until that is settled", { skip: !qml, timeout: 20000 }, async (t) => {
	const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
	await once(server, "listening");
	t.after(() => { for (const ws of server.clients) ws.terminate(); server.close(); });
	const dir = await mkdtemp(join(tmpdir(), "june-reopen-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await writeFile(join(dir, "main.qml"), `
import QtQuick
import ${JSON.stringify(new URL("../desktop", import.meta.url).href)}
Item {
  QtObject {
    id: grid
    property int cols: 80; property int rows: 24; property int cellWidth: 8; property int cellHeight: 16
    property color foreground: "white"; property color background: "black"; property color cursorColor: "red"
    signal input(var bytes, bool automatic); signal gridChanged()
    function reset() {}
    function feed(b) {}
  }
  TerminalStream {
    id: stream
    url: "ws://127.0.0.1:${server.address().port}"; token: "t"; screen: grid; link: "herdr:kit/claude:s"
    property int step: 0
    onReopeningChanged: console.log("REOPENING " + reopening + " " + state)
    onStateChanged: {
      if (state !== "closed" && state !== "attached") return;
      step++;
      // 1: a quiet attach finds it closed. 2: a person asks, the link drops while it starts, and it attaches. 3: it ends.
      // 4: a quiet attach again. 5: asked, but it cannot be reopened. 6: a quiet one. 7: asked, put away, then quiet.
      if (step === 1) Qt.callLater(() => start(false, true));
      else if (step === 3 || step === 5) Qt.callLater(() => start(false));
      else if (step === 4) Qt.callLater(() => start(false, true));
      else if (step === 6) Qt.callLater(() => { screenless(); });
      else if (step === 7) { console.log("DONE"); Qt.quit(); }
    }
    function screenless() { grid.cols = 0; start(false, true); stop(); grid.cols = 80; start(false); }
    Component.onCompleted: start(false)
  }
}
`);
	const hellos = [];
	server.on("connection", (ws) => ws.on("message", (data) => {
		const m = JSON.parse(data.toString());
		if (m.op !== "hello") return;
		const n = hellos.push([m.reopen === true, m.resumed]);
		const refuse = (reason) => { ws.send(JSON.stringify({ type: "ended", code: 4404, reason })); ws.close(4404, reason); };
		if (n === 2) { ws.send('{"type":"reopening"}'); setTimeout(() => ws.terminate(), 50); }
		else if (n === 3) { ws.send('{"type":"attached","host":"kit","terminal":"t9","agent":"claude"}'); setTimeout(() => { ws.send('{"type":"closed","reason":"killed"}'); ws.close(1000); }, 50); }
		else refuse(m.reopen ? "could not reopen it: gone" : "not running");
	}));
	const child = spawn(qml, ["-f", join(dir, "main.qml")], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	t.after(() => child.kill());
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output += chunk; });
	const timer = setTimeout(() => child.kill(), 15000);
	await once(child, "close");
	clearTimeout(timer);
	assert.match(output, /DONE/, `${output}\n${JSON.stringify(hellos)}`);
	assert.match(output, /REOPENING true connecting/);
	assert.deepEqual(hellos, [[false, false], [true, false], [true, true], [false, false], [true, false], [false, false], [false, false]]);
});

test("Qt retries a socket that opens but never answers hello", { skip: !qml, timeout: 10000 }, async (t) => {
	const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
	await once(server, "listening");
	t.after(() => { for (const ws of server.clients) ws.terminate(); server.close(); });
	const dir = await mkdtemp(join(tmpdir(), "june-hello-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await writeFile(join(dir, "main.qml"), `
import QtQuick
import ${JSON.stringify(new URL("../desktop", import.meta.url).href)}
Item {
  Connection {
    url: "ws://127.0.0.1:${server.address().port}"
    token: () => "test-token"
    timeoutMs: 250
    retryMs: 50
  }
}
`);
	let attempts = 0;
	let retry;
	const retried = new Promise((resolve) => { retry = resolve; });
	server.on("connection", () => { if (++attempts === 2) retry(); });
	const child = spawn(qml, ["-f", join(dir, "main.qml")], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: "ignore" });
	const closed = once(child, "close");
	t.after(async () => { child.kill(); await closed; });
	await Promise.race([retried, new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error("hello never timed out")), 4000); retried.finally(() => clearTimeout(timer)); })]);
});

test("Qt's right-click take menu preserves left selection, targets the reply, and disables overlapping requests", { skip: !qml, timeout: 15000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-menu-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui"));
	for (const file of ["TakeMenu.qml", "compose.mjs", "strip.mjs", "flags.mjs", "clankers.mjs"]) await copyFile(new URL(`../desktop/${file}`, import.meta.url), join(dir, "ui", file));
	// Only Quickshell's singleton wrapper is replaced; use the actual palette and menu with Qt Quick Test.
	await mkdir(join(dir, "ui", "shared"));
	await copyFile(new URL("../shared/harnesses.mjs", import.meta.url), join(dir, "ui", "shared", "harnesses.mjs"));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	await writeFile(join(dir, "tst_take.qml"), `
import QtQuick
import QtTest
import "ui"
import "ui/strip.mjs" as Strip
Item {
  id: root
  width: 500; height: 240
  property var chosen: null
  TextEdit { id: words; width: 500; height: 100; text: "June's words remain selectable with the left button"; selectByMouse: true; readOnly: true; font.pixelSize: 18 }
  TakeMenu { id: area; anchors.fill: parent; panel: ({ elements: [] }); onChosen: choice => root.chosen = choice }
  TestCase {
    name: "PanelTakeMenu"
    when: windowShown
    function popup() { return findChild(area, "takeMenu"); }
    function init() {
      area.panel = { elements: [{ kind: "june", replyId: "42", artVersion: "version-one", canRestore: true, canAdvance: true }] };
      area.linked = true; area.taking = ({}); root.chosen = null;
    }
    function cleanup() { popup().close(); }
    function open() { mouseClick(area, 260, 50, Qt.RightButton); tryCompare(popup(), "opened", true); waitForRendering(popup().contentItem); }
    function test_select_and_retake() {
      mousePress(words, 2, 10, Qt.LeftButton);
      mouseMove(words, 220, 10, 100);
      mouseRelease(words, 220, 10, Qt.LeftButton);
      verify(words.selectedText.length > 0, "left-button selection passes through");
      const selected = words.selectedText;
      open();
      compare(words.selectedText, selected);
      compare(popup().itemAt(0).text, "Another take");
      const item = popup().itemAt(0);
      mouseClick(item, item.width / 2, item.height / 2);
      tryVerify(() => root.chosen !== null);
      compare(root.chosen.op, "retake"); compare(root.chosen.reply, "42"); compare(root.chosen.revision, "version-one");
    }
    function test_back() {
      open(); compare(popup().itemAt(1).text, "Back");
      const item = popup().itemAt(1);
      mouseClick(item, item.width / 2, item.height / 2); tryVerify(() => root.chosen !== null); compare(root.chosen.op, "restore");
    }
    function test_forward() {
      open(); compare(popup().itemAt(2).text, "Forward");
      const item = popup().itemAt(2);
      mouseClick(item, item.width / 2, item.height / 2); tryVerify(() => root.chosen !== null);
      compare(root.chosen.op, "advance"); compare(root.chosen.reply, "42"); compare(root.chosen.revision, "version-one");
    }
    function test_forward_without_back() {
      area.panel = { elements: [{ kind: "june", replyId: "42", canAdvance: true }] };
      open(); compare(popup().itemAt(1).text, "Forward"); compare(popup().itemAt(2).visible, false);
      const item = popup().itemAt(1);
      mouseClick(item, item.width / 2, item.height / 2); tryVerify(() => root.chosen !== null); compare(root.chosen.op, "advance");
    }
    function test_older_reply_after_new_words() {
      const items = [
        { kind: "assistant", id: "42", text: "An earlier reply", streaming: false, artVersion: "saved", take: 1, takes: [{ take: 0 }, { take: 1 }, { take: 2 }] },
        { kind: "assistant", id: "43", text: "A later update", streaming: false }
      ];
      const panels = Strip.panels(items);
      compare(panels.length, 2);
      area.panel = panels[0];
      open(); compare(popup().itemAt(1).text, "Back"); compare(popup().itemAt(2).text, "Forward");
      const item = popup().itemAt(1);
      mouseClick(item, item.width / 2, item.height / 2); tryVerify(() => root.chosen !== null);
      compare(root.chosen.op, "restore"); compare(root.chosen.reply, "42"); compare(root.chosen.revision, "saved");
    }
    function test_busy_and_offline() {
      area.taking = { "42": "request" }; open();
      for (let i = 0; i < 3; i++) compare(popup().itemAt(i).enabled, false);
      popup().close(); area.taking = ({}); area.linked = false; open();
      for (let i = 0; i < 3; i++) compare(popup().itemAt(i).enabled, false);
    }
    function test_no_back_before_a_retake_and_no_menu_while_live() {
      area.panel = { elements: [{ kind: "june", replyId: "42" }] }; open(); compare(popup().itemAt(1).visible, false); compare(popup().itemAt(2).visible, false);
      popup().close(); area.panel = { live: true, elements: [] }; compare(area.enabled, false);
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.match(output, /test_select_and_retake.*PASS|PASS.*test_select_and_retake/);
});

test("Qt's file card shows the file's name and size, asks to open it by its url, and stays closed once expired", { skip: !qml, timeout: 15000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-file-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui"));
	await copyFile(new URL("../desktop/FileCard.qml", import.meta.url), join(dir, "ui", "FileCard.qml"));
	await mkdir(join(dir, "ui", "shared"));
	await copyFile(new URL("../shared/harnesses.mjs", import.meta.url), join(dir, "ui", "shared", "harnesses.mjs"));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\nFileCard 1.0 FileCard.qml\n");
	await writeFile(join(dir, "tst_file.qml"), `
import QtQuick
import QtTest
import "ui"
Item {
  id: root
  width: 320; height: 80
  property string opened: ""
  FileCard { id: card; x: 10; y: 10; width: 280; onChosen: url => root.opened = url }
  TestCase {
    name: "FileCard"
    when: windowShown
    function init() { root.opened = ""; card.url = "https://june.kit/attached/key/42/file/0"; card.file = { n: 0, name: "Report.pdf", size: "3.2 MB", expired: false }; }
    function test_open() {
      compare(findChild(card, "name").text, "Report.pdf");
      compare(findChild(card, "size").text, "3.2 MB");
      mouseClick(card, card.width / 2, card.height / 2);
      compare(root.opened, "https://june.kit/attached/key/42/file/0");
    }
    function test_expired() {
      card.file = { n: 1, name: "Report.pdf", size: "3.2 MB", expired: true };
      compare(findChild(card, "size").text, "expired");
      compare(card.opacity, 0.5);
      mouseClick(card, card.width / 2, card.height / 2);
      compare(root.opened, "");
    }
    function test_no_url_before_hello() {
      card.url = "";
      mouseClick(card, card.width / 2, card.height / 2);
      compare(root.opened, "");
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.match(output, /Totals: 5 passed, 0 failed/);
});

/** A 4x4 PNG of one colour. */
function solidPng(r, g, b) {
	const chunk = (type, data) => {
		const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
		const body = Buffer.concat([Buffer.from(type), data]);
		const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body));
		return Buffer.concat([length, body, crc]);
	};
	const header = Buffer.alloc(13); header.writeUInt32BE(4, 0); header.writeUInt32BE(4, 4); header[8] = 8; header[9] = 2;
	const row = Buffer.from([0, ...Array(4).fill([r, g, b]).flat()]);
	return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(Buffer.concat([row, row, row, row]))), chunk("IEND", Buffer.alloc(0))]);
}

test("Qt's preview shows a picture over the strip, hands it to the desktop on request, and closes from its button or the ground", { skip: !qml, timeout: 15000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-preview-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui"));
	for (const file of ["Preview.qml", "TaskTool.qml", "EvidenceView.qml", "evidence.mjs", "Glide.qml", "ScrubBar.qml", "scroll.mjs", "Code.mjs", "board.mjs"]) await copyFile(new URL(`../desktop/${file}`, import.meta.url), join(dir, "ui", file));
	await mkdir(join(dir, "ui", "shared"));
	for (const file of ["harnesses.mjs", "task-states.mjs"]) await copyFile(new URL(`../shared/${file}`, import.meta.url), join(dir, "ui", "shared", file));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\nPreview 1.0 Preview.qml\n");
	// A 2x2 PNG, served as a file url as the daemon serves an https one.
	const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8DAAMIM/4EAAB/uBfsL2WiLAAAAAElFTkSuQmCC", "base64");
	await writeFile(join(dir, "picture.png"), png);
	// The daemon's routes for a PDF, as files: its page count, then its pages as pictures; and one it cannot read.
	await mkdir(join(dir, "doc", "page"), { recursive: true });
	await writeFile(join(dir, "doc", "pages"), JSON.stringify({ pages: 2 }));
	// Pages of a solid red, so the test can see that the page itself is drawn, not only the paper behind it.
	for (const n of [1, 2]) await writeFile(join(dir, "doc", "page", String(n)), solidPng(255, 0, 0));
	await mkdir(join(dir, "broken"));
	await writeFile(join(dir, "broken", "pages"), JSON.stringify({ pages: 0 }));
	await writeFile(join(dir, "notes.txt"), "buy milk\nwalk Lucy\n");
	// An HTML file, and a stand-in for the engine that draws its page (WebPage.qml), which needs Quickshell.
	await writeFile(join(dir, "page.html"), "<p>hello</p>\n");
	await writeFile(join(dir, "ui", "WebPage.qml"), `
import QtQuick
Item { property string url: ""; property Item keysTo: null; property bool ready: false; property bool broken: false; property bool engineless: false; property int asked: 0; property bool focused: false; signal escaped(); function takeKeys() { asked++; } }
`);
	await writeFile(join(dir, "tst_preview.qml"), `
import QtQuick
import QtTest
import "ui"
Item {
  id: root
  width: 600; height: 400
  property string external: ""
  property var floated: null
  Preview { id: preview; anchors.fill: parent; onExternal: url => root.external = url; onFloated: item => root.floated = item }
  TestCase {
    name: "Preview"
    when: windowShown
    function init() { root.external = ""; preview.show({ url: Qt.resolvedUrl("picture.png"), name: "picture 1 of 2" }); }
    function test_shows_and_opens_externally() {
      verify(preview.visible);
      const picture = findChild(preview, "picture");
      tryCompare(picture, "status", Image.Ready);
      compare(findChild(preview, "status").visible, false);
      const external = findChild(preview, "external");
      mouseClick(external, external.width / 2, external.height / 2);
      compare(root.external, String(Qt.resolvedUrl("picture.png")));
    }
    // A terminal's small copy shows until its original is found, and only the one it belongs to changes.
    function test_small_copy_sharpens() {
      const small = { kind: "picture", terminalKey: "7", url: String(Qt.resolvedUrl("doc/page/1")), name: "Terminal image" };
      const other = Object.assign({}, small, { terminalKey: "8" });
      preview.show(Object.assign({}, small, { set: [small, other], at: 0 }));
      const picture = findChild(preview, "picture");
      compare(String(picture.source), small.url);
      preview.sharpen("9", "nowhere", "x"); compare(String(picture.source), small.url);
      preview.sharpen("8", String(Qt.resolvedUrl("doc/page/2")), "Image #8"); compare(String(picture.source), small.url);
      preview.sharpen("7", String(Qt.resolvedUrl("picture.png")), "Image #7");
      compare(String(picture.source), String(Qt.resolvedUrl("picture.png"))); tryCompare(picture, "status", Image.Ready);
      preview.next();
      compare(String(picture.source), String(Qt.resolvedUrl("doc/page/2")));
      preview.close(); preview.sharpen("7", "late", "x"); verify(!preview.open);
    }
    function test_close_button() {
      const close = findChild(preview, "close");
      mouseClick(close, close.width / 2, close.height / 2);
      compare(preview.open, false); compare(preview.visible, false);
    }
    function test_ground_closes_but_picture_does_not() {
      tryCompare(findChild(preview, "picture"), "status", Image.Ready);
      mouseClick(preview, preview.width / 2, preview.height / 2);
      compare(preview.open, true, "a click on the picture keeps it open");
      mouseClick(preview, 8, preview.height - 8);
      compare(preview.open, false, "a click on the ground closes it");
    }
    function test_missing_picture_says_so() {
      preview.show({ url: Qt.resolvedUrl("gone.png"), name: "gone" });
      tryCompare(findChild(preview, "picture"), "status", Image.Error);
      verify(findChild(preview, "status").text.indexOf("could not be loaded") >= 0);
    }
    function test_pdf_pages() {
      preview.show({ kind: "pdf", url: Qt.resolvedUrl("doc"), name: "two pages.pdf" });
      tryCompare(preview, "pages", 2);
      const picture = findChild(preview, "picture");
      verify(String(picture.source).endsWith("doc/page/1"));
      tryCompare(picture, "status", Image.Ready);
      waitForRendering(preview);
      const shot = grabImage(preview);
      verify(Qt.colorEqual(shot.pixel(preview.width / 2, preview.height / 2), "#ff0000"), "the page shows, not only the paper: " + shot.pixel(preview.width / 2, preview.height / 2));
      verify(preview.paging);
      const next = findChild(preview, "next");
      mouseClick(next, next.width / 2, next.height / 2);
      compare(preview.page, 2);
      verify(String(picture.source).endsWith("doc/page/2"));
      preview.next(); compare(preview.page, 2, "not past the last page");
      preview.previous(); compare(preview.page, 1);
      const external = findChild(preview, "external");
      mouseClick(external, external.width / 2, external.height / 2);
      compare(root.external, String(Qt.resolvedUrl("doc")), "the browser gets the file, not a page");
    }
    function test_pdf_without_pages() {
      preview.show({ kind: "pdf", url: Qt.resolvedUrl("broken"), name: "broken.pdf" });
      tryCompare(preview, "pages", 0);
      verify(findChild(preview, "status").text.indexOf("could not be read") >= 0);
      compare(preview.paging, false);
    }
    function test_text() {
      preview.show({ kind: "text", url: Qt.resolvedUrl("notes.txt"), name: "notes.txt" });
      tryCompare(preview, "words", "buy milk\nwalk Lucy\n");
      verify(findChild(preview, "words").visible);
      compare(findChild(preview, "status").visible, false);
    }
    function test_page_and_its_source() {
      const url = String(Qt.resolvedUrl("page.html")), set = [{ kind: "html", url: url, name: "page.html" }, { kind: "text", url: Qt.resolvedUrl("notes.txt"), name: "notes.txt" }, { kind: "html", url: url + "2", name: "page 2.html" }];
      preview.show({ kind: "html", url: url, name: "page.html", set: set, at: 0 });
      const loader = findChild(preview, "page"), status = findChild(preview, "status"), source = findChild(preview, "source");
      tryVerify(() => loader.item !== null);
      compare(loader.item.url, url + "/html", "the daemon's closed-off page, not the file");
      compare(loader.item.keysTo, preview); compare(status.text, "loading…"); verify(status.visible);
      loader.item.ready = true;
      compare(status.visible, false); compare(loader.item.asked, 1, "the keys scroll it");
      compare(findChild(preview, "words").visible, false); verify(source.visible); waitForRendering(preview);
      mouseClick(source, source.width / 2, source.height / 2);
      compare(preview.kind, "text"); compare(loader.item, null, "its sound ends with it");
      tryCompare(preview, "words", "<p>hello</p>\\n");
      verify(preview.run({ action: "previewSource" })); compare(preview.kind, "html");
      preview.next(); compare(preview.what.name, "notes.txt"); compare(loader.item, null); compare(source.visible, false);
      preview.next(); compare(preview.kind, "html", "a page again, not its source"); tryVerify(() => loader.item !== null); compare(loader.item.url, url + "2/html");
      preview.next(); compare(loader.item.url, url + "/html", "from one page straight to another");
      loader.item.focused = true; verify(preview.pageKeys); loader.item.escaped();
      compare(preview.open, false, "Escape in the page closes it"); compare(loader.item, null); compare(preview.pageKeys, false);
    }
    function test_page_that_cannot_be_drawn_shows_its_source() {
      preview.floats = true;
      preview.show({ kind: "html", url: String(Qt.resolvedUrl("page.html")), name: "page.html" });
      const loader = findChild(preview, "page");
      tryVerify(() => loader.item !== null);
      loader.item.engineless = true; loader.item.broken = true;
      tryCompare(preview, "words", "<p>hello</p>\\n"); compare(preview.kind, "text");
      verify(findChild(preview, "words").visible); compare(findChild(preview, "source").visible, false, "there is no page to go back to");
      preview.floatIt(); compare(root.floated.kind, "html", "kept as what it is, for a device that can draw it");
      preview.floats = false;
    }
    // A page that failed says so over its source and is tried again, by hand or when June is back; one drawn stays.
    function test_page_waits_for_june_and_recovers() {
      const url = String(Qt.resolvedUrl("page.html")), loader = findChild(preview, "page"), source = findChild(preview, "source"), status = findChild(preview, "status");
      preview.linked = false;
      preview.show({ kind: "html", url: url, name: "page.html" });
      wait(50); compare(loader.item, null, "nothing is asked before June is there"); compare(status.text, "waiting for June…"); verify(status.visible);
      preview.linked = true; tryVerify(() => loader.item !== null);
      loader.item.broken = true;
      tryCompare(preview, "words", "<p>hello</p>\\n"); compare(preview.kind, "text"); verify(source.visible); compare(source.label, "Try the page again");
      waitForRendering(preview); mouseClick(source, source.width / 2, source.height / 2);
      tryVerify(() => loader.item !== null); compare(preview.kind, "html");
      loader.item.broken = true; tryCompare(preview, "kind", "text");
      preview.linked = false; preview.linked = true; compare(preview.kind, "html", "June back tries it by itself"); tryVerify(() => loader.item !== null);
      loader.item.ready = true; const shown = loader.item;
      preview.linked = false; wait(50); compare(loader.item, shown, "a page on show stays through a drop");
      preview.linked = true; compare(loader.item, shown);
      preview.flipSource(); compare(source.label, "Show the page"); preview.linked = false; preview.linked = true;
      compare(preview.kind, "text", "the source a person chose stays"); compare(loader.item, null);
    }
    function test_steps_through_what_a_message_brought() {
      compare(preview.stepping, false, "a lone picture has nothing to step to");
      compare(findChild(preview, "forward").visible, false);
      const set = [
        { kind: "picture", url: Qt.resolvedUrl("picture.png"), name: "picture" },
        { kind: "pdf", url: Qt.resolvedUrl("doc"), name: "two pages.pdf" },
        { kind: "text", url: Qt.resolvedUrl("notes.txt"), name: "notes.txt" },
      ];
      preview.show({ kind: "picture", url: set[0].url, name: "picture", set: set, at: 0 });
      verify(preview.stepping);
      const forward = findChild(preview, "forward");
      verify(forward.visible); verify(findChild(preview, "back").visible);
      mouseClick(forward, forward.width / 2, forward.height / 2);
      compare(preview.at, 1); compare(preview.kind, "pdf"); compare(preview.open, true, "the arrow does not close it");
      tryCompare(preview, "pages", 2);
      preview.next(); compare(preview.page, 2, "the arrow keys turn a PDF's pages first");
      preview.next(); compare(preview.kind, "text", "then go on past its last page");
      tryCompare(preview, "words", "buy milk\nwalk Lucy\n");
      preview.next(); compare(preview.at, 0, "and wrap round"); compare(preview.kind, "picture");
      preview.previous(); compare(preview.kind, "text");
      preview.close(); compare(preview.stepping, false);
    }
    function test_float_is_a_second_step() {
      const doc = { kind: "pdf", url: Qt.resolvedUrl("doc"), name: "two pages.pdf", set: [{ kind: "picture", url: Qt.resolvedUrl("picture.png"), name: "picture" }, { kind: "pdf", url: Qt.resolvedUrl("doc"), name: "two pages.pdf" }], at: 1 };
      preview.show(doc);
      const button = findChild(preview, "float");
      compare(button.visible, false, "nowhere to keep it without a taskbar");
      verify(preview.run({ action: "previewFloat" })); compare(preview.open, true); compare(root.floated, null);
      preview.floats = true;
      tryCompare(preview, "pages", 2);
      preview.next();
      tryCompare(button, "visible", true); waitForRendering(preview);
      mouseClick(button, button.width / 2, button.height / 2);
      compare(preview.open, false, "it goes on elsewhere, not in two places");
      compare(root.floated.kind, "pdf"); compare(root.floated.page, 2); compare(root.floated.at, 1); compare(root.floated.set.length, 2);
      // June's own words, an artifact, are not a file to keep.
      preview.show({ kind: "artifact", text: "words", name: "a note" }); compare(button.visible, false);
      preview.close(); preview.floats = false;
    }
    function test_other_file() {
      preview.show({ kind: "file", url: Qt.resolvedUrl("archive.zip"), name: "archive.zip" });
      compare(findChild(preview, "status").visible, false);
      const external = findChild(preview, "external");
      mouseClick(external, external.width / 2, external.height / 2);
      compare(root.external, String(Qt.resolvedUrl("archive.zip")));
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1", QML_XHR_ALLOW_FILE_READ: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.match(output, /Totals: 16 passed, 0 failed/);
});

test("Qt's June rail counts what she is doing now, and nothing in it runs into WATCHING at any width", { skip: !qml, timeout: 20000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-rail-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui", "shared"), { recursive: true });
	const desktop = new URL("../desktop/", import.meta.url);
	for (const file of await readdir(desktop)) if (/\.(qml|mjs)$/.test(file) && file !== "Theme.qml") await copyFile(new URL(file, desktop), join(dir, "ui", file));
	for (const file of ["harnesses.mjs", "task-states.mjs"]) await copyFile(new URL(`../shared/${file}`, import.meta.url), join(dir, "ui", "shared", file));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	await writeFile(join(dir, "tst_rail.qml"), `
import QtQuick
import QtTest
import "ui"
Item {
  id: root
  width: 700; height: 100
  JuneRail { id: rail; width: 351; says: true }
  TestCase {
    name: "Rail"
    when: windowShown
    function part(name, from) { for (const c of (from ?? rail).children) { if (c.objectName === name) return c; const f = part(name, c); if (f) return f; } return null; }
    function edge(i) { return i.mapToItem(rail, 0, 0).x; }
    function put(now, you, following, said, next = "16:35") {
      const all = []; for (let i = 0; i < Math.min(6, following); i++) all.push({ key: "k" + i, state: "WORK", mood: "work", mark: "" });
      rail.view = { now: now, promised: 3, you: you, watching: all, following: following, more: Math.max(0, following - 6), nextCheck: next, lastSaid: said };
      wait(20);
    }
    function test_now() {
      rail.width = 500;
      put(0, 0, 2, "16:00");
      compare(part("railNow").text, "0");
      const idle = String(part("railNow").color);
      put(2, 0, 2, "16:00");
      compare(part("railNow").text, "2");
      verify(String(part("railNow").color) !== idle, "lit while she is at it");
    }
    function test_fits() {
      for (const width of [330, 351, 379, 420, 460, 520, 660]) for (const you of [0, 2]) for (const following of [0, 2, 12]) for (const [said, at] of [["", "16:35"], ["16:00", "16:35"], ["Tue 16:00", "16:35"], ["22:10", "tomorrow 05:00"]]) {
        rail.width = width;
        put(1, you, following, said, at);
        const watching = part("railWatching"), end = edge(watching) + watching.width, times = part("railTimes"), next = part("railNext");
        const from = times.visible ? edge(times) : said !== "" ? edge(part("railSaid").parent) : edge(next.parent);
        verify(end <= from, [width, you, following, said, "WATCHING ends at", end, "the times begin at", from].join(" "));
        verify(from + (times.visible ? times.width : next.parent.width) <= width + 0.5, "inside the rail at " + width);
        if (width >= 460 && at === "16:35") verify(!watching.truncated, "WATCHING whole at " + width);
        verify(!times.visible || said !== "", "stacked only with two times");
        if (width >= 460 && you > 0 && at === "16:35") verify(part("railYou").visible, "how many need the user goes only when tight, not at " + width);
      }
      rail.width = 520; put(1, 0, 2, "16:00");
      verify(!part("railTimes").visible, "side by side where there is room");
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	t.after(() => child.kill("SIGKILL"));
	let output = "";
	child.stdout.on("data", (chunk) => { output += chunk; });
	child.stderr.on("data", (chunk) => { output += chunk; });
	const [code] = await once(child, "close");
	assert.equal(code, 0, output);
});

test("Qt's June lenses: days opens on today with a week strip, steps and opens days, and its search finds and opens moments", { skip: !qml, timeout: 20000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-browse-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui", "shared"), { recursive: true });
	const desktop = new URL("../desktop/", import.meta.url);
	for (const file of await readdir(desktop)) if (/\.(qml|mjs)$/.test(file) && file !== "Theme.qml") await copyFile(new URL(file, desktop), join(dir, "ui", file));
	for (const file of ["harnesses.mjs", "task-states.mjs"]) await copyFile(new URL(`../shared/${file}`, import.meta.url), join(dir, "ui", "shared", file));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	await writeFile(join(dir, "tst_browse.qml"), `
import QtQuick
import QtTest
import "ui"
Item {
  id: root
  width: 700; height: 720
  QtObject {
    id: fake
    property var days: [{ date: "2026-11-10", count: 3 }, { date: "2026-11-17", count: 9 }]
    property string today: "2026-11-20"
    property var past: null
    property var hits: []
    property bool hitsMore: false
    property bool searchDone: true
    property var calls: []
    function note(call) { calls = calls.concat([call]); }
    function listDays() { note("days"); }
    function openDay(date) { note("day " + date); past = date === today ? null : { date: date, items: [], at: "" }; }
    // A moment comes back from the daemon a moment later, with its day; the window then puts the search away.
    function openMoment(id) {
      note("at " + id);
      Qt.callLater(() => { past = { date: "2026-11-17", items: [], at: id }; if (root.hitOpening) { root.hitOpening = false; masthead.closeBrowse(); } });
    }
    function backToToday() { note("today"); past = null; }
    function search(words) {
      note("search " + words);
      const boat = { id: 38039, at: new Date(2026, 10, 17, 14, 2).getTime(), date: "2026-11-17", kind: "june", text: "the boat leaves at nine" };
      const back = { id: 38100, at: new Date(2026, 10, 17, 18, 30).getTime(), date: "2026-11-17", kind: "user", text: "the boat came back late" };
      // As the shell does: empty and still done from the last search, then waiting, then the daemon's answer.
      hits = [];
      searchDone = words.trim() === "";
      if (searchDone) return;
      Qt.callLater(() => { hits = words === "boat" ? [boat] : words === "the" ? [back, boat] : []; searchDone = true; });
    }
  }
  // Wired as the window wires them (StripWindow.qml).
  Masthead {
    id: masthead
    x: 10; y: 10; width: 680
    linked: true
    browser: fake
    finding: find.browsing && masthead.onDays
    onFindWanted: field.focusField()
    onFindDone: { field.text = ""; find.filter = ""; field.letGo(); }
    property bool gliding: false
    onLiveWanted: if (!gliding) reading = false
    onRadioWanted: { fake.past = null; fake.calls = fake.calls.concat(["radio lens"]); radio = true; }
    onRadioLeft: radio = false
  }
  JuneDays {
    id: week
    visible: masthead.onDays
    x: 10; y: 80; width: 680
    browser: fake
    hits: find.searching ? fake.hits : null
    filter: find.filter
    onPicked: date => { if (find.searching) find.filter = date; else fake.openDay(date); }
  }
  JuneFind {
    id: find
    visible: masthead.onDays && browsing
    x: 10; y: 160; width: 680; height: 480
    browser: fake
    query: field.text
    focused: field.focused
    onChooseDay: date => { masthead.closeBrowse(); fake.openDay(date); }
    onChooseHit: id => { field.letGo(); hist.take(); root.hitOpening = true; fake.openMoment(id); }
    onToList: { field.letGo(); root.listed = true; }
  }
  property bool listed: false
  property bool hitOpening: false
  // Only wide columns opt into mouse movement. Buttons beneath still get hover and clicks.
  Item {
    x: 10; y: 650; width: 200; height: 60
    MouseArea { id: under; anchors.fill: parent; hoverEnabled: true; property int clicks: 0; onClicked: clicks++ }
    FocusTap {
      id: tracker
      anchors.fill: parent
      onTouched: moving => {
        root.column = "projects";
        if (moving) hist.followFocus();
      }
    }
  }
  property string column: "chat"
  // Back and forward as the window keeps them (StripWindow place and goTo).
  History {
    id: hist
    place: ({
      focus: root.column,
      june: masthead.onDays ? "days" : "",
      day: fake.past?.date ?? "",
      moment: fake.past && fake.past.at !== "" ? String(fake.past.at) : "",
      juneSearch: find.searching ? "1" : "",
      juneQuery: find.searching ? find.query.trim() : "",
      juneFilter: find.searching ? find.filter : "",
      juneHit: find.searching ? find.currentHit : "",
    })
    onRestore: p => {
      masthead.closeBrowse();
      const at = fake.past && fake.past.at !== "" ? String(fake.past.at) : "";
      if (p.moment) { if (at !== p.moment) fake.openMoment(Number(p.moment)); }
      else if ((fake.past?.date ?? "") !== (p.day ?? "") || at !== "") { if (p.day) fake.openDay(p.day); else fake.backToToday(); }
      masthead.daysLens = p.june === "days";
      if (p.juneSearch) { field.text = p.juneQuery; find.restore(p.juneQuery, p.juneFilter ?? "", p.juneHit ?? ""); }
    }
  }
  FindField {
    id: field
    visible: masthead.onDays
    x: 10; y: 660; width: 680
    takesUp: true
    onAccepted: find.accept()
    onEscaped: masthead.closeBrowse()
    onDown: find.stepHit(1)
    onUp: find.stepHit(-1)
  }
  TestCase {
    name: "Browse"
    when: windowShown
    function init() { masthead.toChat(); fake.past = null; fake.calls = []; root.column = "chat"; hist.history = { entries: [], at: -1 }; hist.take(); }
    function lenses() { return findChild(masthead, "juneLenses"); }
    function test_days_opens_on_today() {
      compare(masthead.onDays, false);
      compare(field.visible, false);
      mouseClick(lenses(), lenses().width * 0.25, lenses().height / 2);
      compare(masthead.onDays, true);
      compare(fake.past, null, "on today");
      verify(fake.calls.indexOf("days") >= 0);
      verify(field.visible);
      compare(find.visible, false, "the day shows until the field is wanted");
      verify(findChild(week, "week-2026-11-14") !== null);
      verify(findChild(week, "week-2026-11-20") !== null);
    }
    function test_week_opens_a_day_with_conversation() {
      masthead.pickLens("days");
      fake.calls = [];
      waitForRendering(week);
      mouseClick(findChild(week, "week-2026-11-16"));
      compare(fake.calls, [], "a silent day does nothing");
      mouseClick(findChild(week, "week-2026-11-17"));
      compare(fake.calls, ["day 2026-11-17"]);
      mouseClick(lenses(), lenses().width * 0.75, lenses().height / 2);
      compare(fake.calls, ["day 2026-11-17", "today"]);
      compare(masthead.onDays, false, "Studio is live");
    }
    function opened() { return fake.calls.filter(c => c.indexOf("day ") === 0); }
    function test_cycle_tabs_separately_from_dates() {
      masthead.cycleSection();
      verify(masthead.onDays);
      compare(fake.past, null);
      compare(opened(), []);
      masthead.stepDay(-1);
      compare(fake.past.date, "2026-11-17");
      masthead.stepDay(1);
      verify(masthead.onDays);
      compare(fake.past, null);
      masthead.cycleSection();
      verify(!masthead.onDays);
    }
    function test_the_radio_is_a_third_place() {
      const at = i => { wait(40); mouseClick(lenses(), lenses().width * (i + 0.5) / lenses().sections.length, lenses().height / 2); };
      let returns = 0;
      const count = () => { returns++; };
      masthead.resumeReading.connect(count);
      compare(lenses().sections.length, 2, "none without a radio");
      masthead.radioAble = true;
      compare(lenses().sections.map(s => s.label), ["chat", "studio", "radio"]);
      masthead.radioPlays = true;
      verify(lenses().sections[2].dot);
      for (let i = 0; i < 4; i++) masthead.cycleSection(1);
      for (let i = 0; i < 4; i++) masthead.cycleSection(-1);
      compare(fake.calls.filter(c => c.startsWith("radio")), [], "the bracket keys never start it");
      masthead.stepDay(-1);
      at(2);
      compare(fake.calls[fake.calls.length - 1], "radio lens");
      compare(masthead.radio, true);
      compare([lenses().current, masthead.onDays, lenses().sections[2].dot], ["radio", false, false]);
      masthead.reading = true;
      compare(lenses().current, "radio", "over its own list as well");
      at(2);
      compare([masthead.reading, masthead.radio], [false, true], "again: back to where it is on");
      masthead.reading = true;
      at(0);
      compare([masthead.radio, masthead.reading, masthead.onDays, lenses().current], [false, false, true, "days"]);
      masthead.radio = masthead.reading = masthead.gliding = true;
      at(0);
      compare([masthead.daysLens, masthead.finding], [true, false], "from its own list, still on the way: the chat, and no month");
      masthead.reading = masthead.gliding = false;
      masthead.radio = true;
      masthead.cycleSection(-1);
      compare([masthead.radio, lenses().current], [false, "chat"]);
      masthead.radio = true;
      masthead.cycleSection(1);
      compare([masthead.radio, lenses().current], [false, "days"]);
      compare(returns, 2, "only the Chat buttons from Radio resume reading, never brackets");
      at(1); at(0);
      compare(returns, 3, "Chat from Studio resumes reading too");
      masthead.resumeReading.disconnect(count);
      masthead.radioAble = masthead.radioPlays = false;
    }
    function test_step_back_enters_days() {
      masthead.stepDay(-1);
      compare(opened(), ["day 2026-11-17"]);
      verify(masthead.onDays);
      compare(findChild(masthead, "presence").text, "Tuesday, November 17 · 9 said");
      masthead.stepDay(-1);
      compare(opened(), ["day 2026-11-17", "day 2026-11-10"]);
      tryVerify(() => findChild(week, "week-2026-11-10") !== null, 1000, "the strip follows the day to its week");
      masthead.stepDay(-1);
      compare(opened().length, 2, "nothing before the first day");
    }
    function test_month_opens_a_day() {
      masthead.openBrowse();
      tryVerify(() => find.visible);
      verify(findChild(find, "monthName").text.indexOf("November") >= 0);
      const silent = findChild(find, "day-2026-11-12");
      waitForRendering(silent);
      mouseClick(silent);
      verify(fake.calls.indexOf("day 2026-11-12") < 0, "a day without conversation does nothing");
      mouseClick(findChild(find, "day-2026-11-17"));
      compare(fake.calls[fake.calls.length - 1], "day 2026-11-17");
      tryVerify(() => !find.visible, 1000, "the day shows again");
    }
    function test_search_finds_and_opens_a_moment() {
      masthead.openBrowse();
      tryVerify(() => field.focused);
      keyClick(Qt.Key_B); keyClick(Qt.Key_O); keyClick(Qt.Key_A); keyClick(Qt.Key_T);
      tryVerify(() => fake.calls.indexOf("search boat") >= 0);
      compare(fake.calls.filter(c => c.indexOf("search b") === 0), ["search boat"], "one request once typing settles");
      tryVerify(() => findChild(find, "hit-0") !== null);
      compare(findChild(week, "week-2026-11-17").opacity, 1, "the week marks the day with hits");
      verify(findChild(week, "week-2026-11-10") === null || findChild(week, "week-2026-11-10").opacity < 1);
      keyClick(Qt.Key_Return);
      compare(fake.calls.filter(c => c.indexOf("at ") === 0), ["at 38039"]);
      tryCompare(field, "text", "", 1000, "the moment's day landing puts the search away");
    }
    function test_several_hits_take_the_keys() {
      root.listed = false;
      masthead.openBrowse();
      tryVerify(() => field.focused);
      keyClick(Qt.Key_T); keyClick(Qt.Key_H); keyClick(Qt.Key_E);
      tryVerify(() => findChild(find, "hit-1") !== null);
      keyClick(Qt.Key_Return);
      verify(root.listed, "Return with several hits hands the keys to them");
      verify(!field.focused);
      verify(find.visible, "the hits stay");
      compare(fake.calls.filter(c => c.indexOf("at ") === 0), [], "nothing opens yet");
      find.stepHit(1);
      compare(find.selectedHit, 1);
      find.openSelected();
      compare(fake.calls[fake.calls.length - 1], "at 38039");
    }
    function test_back_from_a_hit_returns_to_the_search() {
      masthead.openBrowse();
      tryVerify(() => field.focused);
      keyClick(Qt.Key_T); keyClick(Qt.Key_H); keyClick(Qt.Key_E);
      tryVerify(() => findChild(find, "hit-1") !== null);
      keyClick(Qt.Key_Return);
      find.stepHit(1);
      find.openSelected();
      tryVerify(() => fake.past !== null && fake.past.at === 38039);
      tryCompare(field, "text", "");
      // The moment is a place once the history has taken it, an event later.
      tryVerify(() => hist.history.entries.length === 3 && hist.history.at === 2);
      hist.back();
      tryCompare(field, "text", "the", 1000, "back to the search, its words");
      tryCompare(find, "currentHit", "38039", 1000, "the hit it opened marked");
      verify(find.visible);
      compare(fake.past, null, "on the day it was searched from");
      hist.forward();
      tryVerify(() => fake.past !== null && fake.past.at === 38039, 1000, "forward opens the moment again");
      tryCompare(field, "text", "");
    }
    function test_a_column_follows_the_mouse_and_still_clicks() {
      hist.take();
      const stops = hist.history.entries.length;
      mouseMove(under, 10, 10);
      compare(root.column, "chat", "hover tracking starts disabled");
      verify(under.containsMouse);
      tracker.followMouse = true;
      mouseMove(under, 30, 10);
      compare(root.column, "projects");
      verify(under.containsMouse);
      hist.take();
      compare(hist.history.entries.length, stops, "crossing a column adds no history entry");
      root.column = "chat";
      wait(30);
      compare(root.column, "chat", "keyboard focus holds while the pointer stays still");
      mouseMove(under, 60, 10);
      compare(root.column, "projects", "movement within the same column reclaims focus");
      root.column = "chat";
      tracker.followMouse = false;
      mouseClick(under);
      compare(root.column, "projects");
      compare(under.clicks, 1);
    }
    function test_escape_puts_the_search_away() {
      masthead.openBrowse();
      tryVerify(() => field.focused);
      keyClick(Qt.Key_B);
      tryVerify(() => find.visible);
      keyClick(Qt.Key_Escape);
      compare(field.text, "");
      tryVerify(() => !find.visible);
      verify(masthead.onDays, "still in days");
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.match(output, /Totals: 13 passed, 0 failed/);
	assert.doesNotMatch(output, /TypeError|ReferenceError|Binding loop/);
});

test("Qt's actual agents board at 368px shows each host's and clanker's quota, and four cooling accounts' wait, whole, in both looks", { skip: !qml, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-quota-rows-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui", "shared"), { recursive: true });
	const desktop = new URL("../desktop/", import.meta.url);
	for (const file of await readdir(desktop)) if (/\.(qml|mjs)$/.test(file) && file !== "Theme.qml") await copyFile(new URL(file, desktop), join(dir, "ui", file));
	for (const file of ["harnesses.mjs", "task-states.mjs"]) await copyFile(new URL(`../shared/${file}`, import.meta.url), join(dir, "ui", "shared", file));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	// The longest lines June draws there: a named pool with no reset, decimal waits, a weekly window never reported,
	// and an empty week.
	const now = Date.UTC(2026, 11, 9, 12);
	const wait = (w) => ({ reason: `agy1: ${w}`, wait: w });
	const batteries = {
		kit: { account: "agy1", weekly: 15.1, hours: 61, rate: 0.25 },
		cog: { account: "agy1", weekly: 100, hours: 168, rate: 0.6, resetUnknown: true, pool: "Claude and GPT models" },
		lux: { account: "agy1", weekly: 40.6, hours: 168, rate: 0.24, resetUnknown: true, pool: "Claude and GPT models", ...wait("5 hour at 3.9%") },
		pow: { account: "agy1", weekly: 3.9, hours: 2, rate: 1.95, weeklyUnread: true, pool: "Claude and GPT models", ...wait("5 hour at 3.9%") },
		hub: { account: "agy1", weekly: 0, hours: 50.5, rate: 0, pool: "Gemini Models", ...wait("weekly at 0%") },
	};
	const hosts = Object.keys(batteries);
	const agents = {
		fleet: { at: now, hosts: ["bot", "cog", "dot", "eve", "hub", "kit", "lux", "pow", "wit"].map(host => ({
			host, online: host === "eve" ? undefined : host !== "wit", seenAt: host === "wit" ? now - 18 * 86400000 : undefined,
			uptime: ({ bot: 1680000, cog: 6300, kit: 217000 })[host],
		})) },
		services: [
			["Immich", "healthy", "Ping answered · access unverified"],
			["Home Assistant", "healthy", "Authenticated state read"],
			["Dispatcher", "degraded", "Failed or missing pass · cog"],
			["Herdr", "degraded", "Sessions unavailable · cog"],
			["Syncthing", "healthy", "Local Org folder caught up"],
			["Chromium", "down", "bot · no DevTools response"],
			["Recall", "healthy", "Refresh job succeeded"],
			["Mail", "healthy", "All sync jobs succeeded"],
			["Calendar", "healthy", "Refresh job succeeded"],
			["ntfy", "healthy", "Reply accepted · delivery unverified"],
			["Telegram", "healthy", "Bridge running · delivery unverified"],
			["ComfyUI", "idle", "kit · starts on demand"],
			["Speech", "idle", "kit · configured on demand"],
		].map(([name, status, detail], i) => ({ name, status, detail, at: now - i * 60000, until: now + (i === 6 ? -1 : 1) * 60000 })),
		generatedAt: now, workers: [], needs: [], queued: [], reviewing: [], recent: [], tasks: {},
		hosts: hosts.map((host) => ({ host, ok: true, load: { cpu: 10, mem: 4.2, memTotal: 31.1 }, harnesses: [{ harness: "agy", battery: batteries[host] }] })),
		roster: hosts.map((host) => ({ card: { slug: `gyro-${host}`, name: `Gyro ${host}`, host, harness: "agy", model: "gemini-4-neon", effort: "high", problems: [] }, status: "idle", running: 0, tasks: 1, battery: batteries[host] })),
		accounts: [{ harness: "codex", accounts: [4.2, 2.6, 0.75, 3.1].map((fiveHours, i) => ({ account: `codex${i + 1}`, label: ["home", "work", "spare", "studio"][i], usable: false, weekly: 84, hours: 60, five: 0, fiveHours, reason: "5 hour at 0%" })) }],
	};
	const shots = process.env.JUNE_TEST_SHOTS ?? "";
	await writeFile(join(dir, "tst_quota_rows.qml"), `
import QtQuick
import QtTest
import "ui"
import "ui/board.mjs" as Board
Item {
  id: root
  width: 368; height: 640
  readonly property var view: Board.agentsView(${JSON.stringify(agents)}, ${now}, "2026-12-09", "Jon")
  AgentsBoard { id: board; anchors.fill: parent; view: root.view; loaded: true; mode: "capacity" }
  function shown(item, name, out) {
    if (item.objectName === name && item.visible && out.indexOf(item) < 0) out.push(item);
    for (let i = 0; i < item.children.length; i++) root.shown(item.children[i], name, out);
    return out;
  }
  TestCase {
    id: tc
    name: "QuotaRows"
    when: windowShown
    function check(line, what) {
      verify(!line.truncated, what + " cut off: " + line.text + " (" + line.lineCount + " lines at " + line.width + "px)");
      verify(line.width > 0 && line.width < 368, what + " measured inside the sidebar: " + line.width);
      verify(line.text.indexOf("agy1") >= 0 || what.indexOf("card") === 0, what + " names its account: " + line.text);
    }
    function save(name) { if (${JSON.stringify(shots)} !== "") grabImage(board).save(${JSON.stringify(shots)} + "/board-368-" + name + ".png"); }
    function test_whole_lines() {
      const widths = { comic: 0, console: 0 };
      for (const look of [false, true]) {
        Theme.consoleStyle = look;
        const tag = look ? "console" : "comic";
        board.clankerSlug = "";
        board.mode = "capacity";
        for (const key of ${JSON.stringify(hosts)}) {
          board.hostKey = key;
          tryVerify(() => root.shown(board, "harnessEnergy", []).length === 1 && board.activeHost !== null && board.activeHost.host === key);
          wait(350);
          const line = root.shown(board, "harnessEnergy", [])[0];
          widths[tag] = line.width;
          tc.check(line, tag + " host " + key);
          tc.save(tag + "-host-" + key);
        }
        board.hostKey = "";
        // The capacity lens holds accounts and hosts; crew holds the clankers grid (no accounts).
        wait(350);
        tc.save(tag + "-capacity");
        const notes = root.shown(board, "accountsNote", []);
        compare(notes.map(n => n.text), ["cooling · 45m until spare resets"]);
        verify(!notes[0].truncated, tag + " wait cut off at " + notes[0].width + "px");
        const captions = root.shown(board, "accountCaption", []);
        compare(captions.map(c => c.text.split(" ").pop()), ["4h", "3h", "45m", "3h"], "each cooling account shows its time");
        for (const c of captions) verify(!c.truncated, tag + " caption cut off: " + c.text + " at " + c.width + "px");
        const names = root.shown(board, "serviceName", []);
        compare(names.length, 13);
        compare(names[0].text, "Chromium");
        for (const line of names.concat(root.shown(board, "serviceDetail", []))) {
          verify(!line.truncated && line.paintedWidth <= line.width + 1, "service line fits: " + line.text);
        }
        board.scrollBy(names[0].mapToItem(board, 0, 0).y - 185);
        wait(100);
        tc.save(tag + "-services");
        const fleet = root.shown(board, "fleetHost", []);
        compare(fleet.length, 9);
        const states = root.shown(board, "presence", []);
        compare(states[8].text, "last seen 18 d ago");
        for (const line of fleet.concat(states)) verify(!line.truncated && line.paintedWidth <= line.width + 1, line.text);
        board.scrollBy(fleet[0].mapToItem(board, 0, 0).y - 220);
        wait(100);
        tc.save(tag + "-fleet");
        board.scrollBy(-9999);
        board.mode = "crew";
        wait(100);
        compare(root.shown(board, "serviceName", []).length, 0);
        compare(root.shown(board, "accountsNote", []).length, 0, tag + " crew lens omits accounts");
        board.mode = "capacity";
        for (const key of ["lux", "pow"]) {
          board.clankerSlug = "gyro-" + key;
          tryVerify(() => root.shown(board, "detailEnergy", []).length === 1);
          wait(350);
          tc.check(root.shown(board, "detailEnergy", [])[0], tag + " detail " + key);
          tc.save(tag + "-detail-" + key);
        }
        board.clankerSlug = "";
        wait(350);
      }
      // The console sheet's wider margins and bracketed deploy button leave the least room (184px with June's fonts).
      verify(widths.console < widths.comic, "the console host column is the narrow one: " + JSON.stringify(widths));
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.match(output, /Totals: 3 passed, 0 failed/);
	assert.doesNotMatch(output, /TypeError|ReferenceError|Binding loop/);
});

test("Qt's floor starts a session on a crew account clicked, asking the host and then the folder", { skip: !qml, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-account-start-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui", "shared"), { recursive: true });
	const desktop = new URL("../desktop/", import.meta.url);
	for (const file of await readdir(desktop)) if (/\.(qml|mjs)$/.test(file) && file !== "Theme.qml") await copyFile(new URL(file, desktop), join(dir, "ui", file));
	for (const file of ["harnesses.mjs", "task-states.mjs"]) await copyFile(new URL(`../shared/${file}`, import.meta.url), join(dir, "ui", "shared", file));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	const now = Date.UTC(2026, 11, 19, 12);
	const agents = {
		generatedAt: now, workers: [], needs: [], queued: [], reviewing: [], recent: [], tasks: {},
		hosts: [{ host: "cog", ok: false, error: "no route", seenAt: now - 3_600_000 }, { host: "kit", ok: true, load: { cpu: 10, mem: 4.2, memTotal: 31.1 } }],
		accounts: [{ harness: "claude", accounts: [{ account: "claude1", label: "home", usable: true, weekly: 60, hours: 40, next: true }, { account: "claude2", label: "work", usable: true, weekly: 80, hours: 90 }] }],
		places: ["/home/j/src/x"],
	};
	const shots = process.env.JUNE_TEST_SHOTS ?? "";
	await writeFile(join(dir, "tst_account_start.qml"), `
import QtQuick
import QtTest
import "ui"
import "ui/board.mjs" as Board
Item {
  id: root
  width: 420; height: 700
  readonly property var view: Board.agentsView(${JSON.stringify(agents)}, ${now}, "2026-12-19", "Jon")
  AgentsBoard { id: board; anchors.fill: parent; view: root.view; loaded: true; mode: "capacity" }
  SignalSpy { id: starts; target: board; signalName: "start" }
  function shown(item, name, out) {
    if (item.objectName === name && item.visible && out.indexOf(item) < 0) out.push(item);
    for (let i = 0; i < item.children.length; i++) root.shown(item.children[i], name, out);
    return out;
  }
  TestCase {
    name: "AccountStart"
    when: windowShown
    function save(name) { if (${JSON.stringify(shots)} !== "") grabImage(board).save(${JSON.stringify(shots)} + "/account-start-" + name + ".png"); }
    function test_account_host_folder() {
      tryVerify(() => root.shown(board, "accountPick", []).length === 2);
      save("capacity");
      mouseClick(root.shown(board, "accountPick", [])[1]);
      compare(board.accountPick.account, "claude2");
      compare(board.activeSheet, "starthost");
      wait(350);
      save("host");
      // kit, the host that answers, is the one offered first; cog, out of reach, cannot be picked.
      board.handleSheetKey({ key: "Up", text: "" });
      board.handleSheetKey({ key: "Return", text: "" });
      compare(board.accountHost, "", "an offline host is not picked");
      board.handleSheetKey({ key: "Down", text: "" });
      board.handleSheetKey({ key: "Return", text: "" });
      compare(board.accountHost, "kit");
      compare(board.activeSheet, "start");
      wait(350);
      save("folder");
      board.handleSheetKey({ key: "Down", text: "" });
      board.handleSheetKey({ key: "Return", text: "" });
      compare(starts.count, 1);
      const asked = starts.signalArguments[0][0];
      compare([asked.host, asked.harness, asked.account, asked.dir].join(" "), "kit claude claude2 /home/j/src/x");
      // A started session puts the sheet away.
      board.startNotice = { text: "", busy: true };
      board.startNotice = { text: "", busy: false };
      compare(board.accountPick, null);
      compare(board.sheetOpen, false);
      // Back from the folder returns to the host; back from the host closes it.
      tryVerify(() => root.shown(board, "accountPick", []).length === 2);
      wait(350);
      mouseClick(root.shown(board, "accountPick", [])[0]);
      compare(board.accountPick.account, "claude1");
      board.handleSheetKey({ key: "Return", text: "" });
      compare(board.accountHost, "kit");
      board.handleSheetKey({ key: "Escape", text: "" });
      compare(board.accountHost, "");
      board.handleSheetKey({ key: "Escape", text: "" });
      compare(board.accountPick, null);
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.match(output, /Totals: 3 passed, 0 failed/);
	assert.doesNotMatch(output, /TypeError|ReferenceError|Binding loop/);
});

test("Qt's crew host cards show GPU and VRAM meters when available, show zero, and omit unavailable ones without truncation", { skip: !qml, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-host-gpu-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui", "shared"), { recursive: true });
	const desktop = new URL("../desktop/", import.meta.url);
	for (const file of await readdir(desktop)) if (/\.(qml|mjs)$/.test(file) && file !== "Theme.qml") await copyFile(new URL(file, desktop), join(dir, "ui", file));
	for (const file of ["harnesses.mjs", "task-states.mjs"]) await copyFile(new URL(`../shared/${file}`, import.meta.url), join(dir, "ui", "shared", file));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	const now = Date.UTC(2026, 11, 28, 3);
	const agents = {
		generatedAt: now, workers: [], needs: [], queued: [], reviewing: [], recent: [], tasks: {},
		hosts: [
			{ host: "kit", ok: true, load: { cpu: 25, mem: 18.4, memTotal: 62.5, gpu: 95, vram: 14.1, vramTotal: 16 } },
			{ host: "idle", ok: true, load: { cpu: 5, mem: 4.2, memTotal: 31.1, gpu: 0, vram: 0, vramTotal: 16 } },
			{ host: "partial", ok: true, load: { mem: 8.0, memTotal: 31.1, vram: 8.3, vramTotal: 16 } },
			{ host: "cog", ok: true, load: { cpu: 15, mem: 10.7, memTotal: 31.1 } },
			{ host: "bot", ok: false, error: "down", seenAt: now - 600_000 },
		],
	};
	const shots = process.env.JUNE_TEST_SHOTS ?? "";
	await writeFile(join(dir, "tst_host_gpu.qml"), `
import QtQuick
import QtTest
import "ui"
import "ui/board.mjs" as Board
Item {
  id: root
  width: 368; height: 760
  readonly property var view: Board.agentsView(${JSON.stringify(agents)}, ${now}, "2026-12-28", "Jon")
  AgentsBoard { id: board; anchors.fill: parent; view: root.view; loaded: true; mode: "capacity" }
  function shown(item, name, out) {
    if (!item.visible) return out;
    if (item.objectName === name && out.indexOf(item) < 0) out.push(item);
    for (let i = 0; i < item.children.length; i++) root.shown(item.children[i], name, out);
    return out;
  }
  TestCase {
    name: "HostGpu"
    when: windowShown
    function save(name) { if (${JSON.stringify(shots)} !== "") grabImage(board).save(${JSON.stringify(shots)} + "/host-gpu-" + name + ".png"); }
    function test_host_meters() {
      for (const look of [false, true]) {
        Theme.consoleStyle = look;
        const tag = look ? "console" : "comic";
        wait(100);
        const labels = root.shown(board, "meterLabel", []);
        const values = root.shown(board, "meterValue", []);
        compare(labels.map(x => x.text), ["cpu", "mem", "gpu", "vram", "cpu", "mem", "gpu", "vram", "mem", "vram", "cpu", "mem"]);
        compare(values.map(x => x.text), ["25%", "18.4/62.5 GB", "95%", "14.1/16 GB", "5%", "4.2/31.1 GB", "0%", "0/16 GB", "8/31.1 GB", "8.3/16 GB", "15%", "10.7/31.1 GB"]);
        for (const item of labels.concat(values)) {
          verify(!item.truncated && item.implicitWidth <= item.width, tag + " overflow: " + item.text + " (" + item.implicitWidth + "px > " + item.width + "px)");
          compare(item.lineCount, 1, tag + " wrapped: " + item.text + " at " + item.width + "px");
        }
        save(tag);
      }
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.match(output, /Totals: 3 passed, 0 failed/);
	assert.doesNotMatch(output, /TypeError|ReferenceError|Binding loop/);
});

test("Qt draws a worker's clanker beside June, saying its own headline, at desktop and phone widths", { skip: !qml, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-clanker-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui"));
	for (const file of ["Artifact.qml", "ArtifactButton.qml", "ArtifactIcon.qml", "Panel.qml", "SpeechButtons.qml", "Balloon.qml", "ClankerBalloon.qml", "Backdrop.qml", "Scenery.qml", "SceneThings.qml", "SceneVisit.qml", "SceneSheet.qml", "rooms.mjs", "FileCard.qml", "Code.mjs", "compose.mjs", "strip.mjs", "flags.mjs", "clankers.mjs", "light.mjs", "live.mjs", "scenery.mjs", "keys.mjs"]) await copyFile(new URL(`../desktop/${file}`, import.meta.url), join(dir, "ui", file));
	await mkdir(join(dir, "ui", "shared"));
	await copyFile(new URL("../shared/harnesses.mjs", import.meta.url), join(dir, "ui", "shared", "harnesses.mjs"));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	const { readPoses, composeStrip } = await import("../desktop/compose.mjs");
	const { readClankers, mergeClankers } = await import("../desktop/clankers.mjs");
	const { panels } = await import("../desktop/strip.mjs");
	const base = new URL("../templates/avatar/", import.meta.url).href;
	const manifest = JSON.parse(await readFile(new URL("../templates/avatar/manifest.json", import.meta.url), "utf8"));
	const clankers = mergeClankers([readClankers(manifest, base)]);
	const items = [
		{ kind: "worker", id: "w#w0", text: "Docs tidied, and the two dead links in the README fixed.", harness: "pi", title: "Tidy the docs", signal: "LOOK" },
		{ kind: "assistant", id: "r", text: "Pi's done with the docs. Have a look when you get a minute.", streaming: false, answers: "follow", expression: "serious" },
	];
	const strip = composeStrip(panels(items), { running: false }, readPoses(manifest, base), { sides: {}, poseIds: {}, livePoses: {} });
	// A long report and a long answer: a tall panel with June down at its desk, so the printout spans her side above her.
	const long = [
		{ kind: "worker", id: "w#w1", text: "Alyse's sleigh-the-halls card is built and checked offline on kit, still on GIFT_LINK_PENDING, and waiting for Jon's copy and visual review.", harness: "claude", title: "Card", signal: "LOOK" },
		{ kind: "assistant", id: "r2", text: Array(9).fill("Pax took the brief seriously, and the puns land. Check the look and the sign-off before I schedule it.").join(" "), streaming: false, answers: "follow", expression: "laughing" },
	];
	const tall = composeStrip(panels(long), { running: false }, readPoses(manifest, base), { sides: { "w#w1": "left" }, poseIds: {}, livePoses: {} });
	// June fond of it: the base set's pose for patting a clanker, which the layout puts under her palm.
	const fond = [
		{ kind: "worker", id: "w#w2", text: "Docs tidied, and the two dead links fixed.", harness: "pi", title: "Docs", signal: "DONE" },
		{ kind: "assistant", id: "r3", text: "Good work, little one.", streaming: false, answers: "follow", expression: "warm", pose: "warm-patting-clanker", side: "left" },
	];
	const patted = composeStrip(panels(fond), { running: false }, readPoses(manifest, base), { sides: {}, poseIds: {}, livePoses: {} });
	assert.equal(patted[0].pose.id, "warm-patting-clanker");
	const shots = process.env.JUNE_TEST_SHOTS ?? "";
	await writeFile(join(dir, "tst_clanker.qml"), `
import QtQuick
import QtTest
import "ui"
Item {
  id: root
  width: 1800; height: 1400
  readonly property var scenery: ({ rooms: [], plates: [], props: [], clankers: ${JSON.stringify(clankers)} })
  readonly property string panelJson: ${JSON.stringify(JSON.stringify(strip[0]))}
  readonly property string tallJson: ${JSON.stringify(JSON.stringify(tall[0]))}
  readonly property string pattedJson: ${JSON.stringify(JSON.stringify(patted[0]))}
  Column {
    Panel { id: wide; width: 900; json: root.panelJson; scenery: root.scenery }
    Panel { id: narrow; width: 360; json: root.panelJson; scenery: root.scenery }
    Panel { id: over; width: 587; json: root.tallJson; scenery: root.scenery }
  }
  Column {
    x: 900
    Panel { id: patWide; width: 900; json: root.pattedJson; scenery: root.scenery }
    Panel { id: patNarrow; width: 360; json: root.pattedJson; scenery: root.scenery }
  }
  TestCase {
    name: "Clanker"
    when: windowShown
    function test_clanker() {
      for (const panel of [wide, narrow]) {
        tryVerify(() => panel.sizes.length === 2 && panel.sizes[0].h > 0);
        const clanker = findChild(panel, "clanker");
        tryVerify(() => clanker.status === Image.Ready, 5000, "its art loads");
        verify(clanker.visible);
        verify(clanker.source.toString().endsWith("clankers/pi/reporting.svg"));
        const c = panel.layout.companion;
        compare(clanker.x, c.x);
        verify(c.size >= 96);
        const said = panel.layout.elements[0];
        verify(said.tail !== null, "its balloon points at it");
        const words = findChild(panel, "clankerWords");
        verify(words !== null, "in its own clanker balloon");
        compare(words.text, "Docs tidied, and the two dead links in the README fixed.");
        compare(words.font.family, "VT323");
        compare(findChild(panel, "clankerSound").text, "BEEP");
        verify(panel.height >= c.y + c.size * 0.8);
        if ("${shots}") {
          // The software renderer draws no MultiEffect: the grade goes for the picture.
          clanker.layer.enabled = false;
          wait(100);
          let saved = false;
          panel.grabToImage(r => { saved = r.saveToFile("${shots}/clanker-" + panel.width + ".png"); });
          tryVerify(() => saved);
        }
      }
    }
    function test_patted_under_her_palm() {
      for (const panel of [patWide, patNarrow]) {
        tryVerify(() => panel.sizes.length === 2 && panel.sizes[0].h > 0);
        tryVerify(() => panel.layout.companion && panel.layout.companion.posed === true, 5000, "in the pose's box");
        const clanker = findChild(panel, "clanker");
        tryVerify(() => clanker.status === Image.Ready, 5000);
        compare(clanker.x, panel.layout.companion.x);
        if ("${shots}") {
          clanker.layer.enabled = false;
          // The software renderer draws no MultiEffect: her ungraded figure for the picture.
          findChild(panel, "juneFigure").visible = true;
          wait(300);
          let saved = false;
          panel.grabToImage(r => { saved = r.saveToFile("${shots}/patted-" + panel.width + ".png"); });
          tryVerify(() => saved);
        }
      }
    }
    function test_printout_over_her_head() {
      tryVerify(() => over.sizes.length === 2 && over.sizes[0].h > 0 && over.sizes[0].wide !== undefined);
      verify(over.sizes[0].wide.h < over.sizes[0].h, "shorter when wider");
      const said = over.layout.elements[0];
      tryVerify(() => over.layout.elements[0].w === over.m.workerWide, 5000, "spans her side above her head");
      const words = findChild(over, "clankerWords");
      tryVerify(() => Math.abs(words.parent.width - over.layout.elements[0].w) < 1, 5000, "drawn at the layout's width");
      verify(over.layout.elements[0].y + over.layout.elements[0].h < over.layout.face.y, "above her face");
      if ("${shots}") {
        const clanker = findChild(over, "clanker");
        tryVerify(() => clanker.status === Image.Ready, 5000);
        clanker.layer.enabled = false;
        wait(100);
        let saved = false;
        over.grabToImage(r => { saved = r.saveToFile("${shots}/clanker-" + over.width + ".png"); });
        tryVerify(() => saved);
      }
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.doesNotMatch(output, /TypeError|ReferenceError|Binding loop/);
});

test("Task sheets keep drafts, header state and geometry across gathering and layout changes", { skip: !qml, timeout: 150000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-task-sheets-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui", "shared"), { recursive: true });
	const desktop = new URL("../desktop/", import.meta.url);
	for (const file of await readdir(desktop)) if (/\.(qml|mjs)$/.test(file) && file !== "Theme.qml") await copyFile(new URL(file, desktop), join(dir, "ui", file));
	for (const file of ["harnesses.mjs", "task-states.mjs"]) await copyFile(new URL(`../shared/${file}`, import.meta.url), join(dir, "ui", "shared", file));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	await writeFile(join(dir, "tst_workspace.qml"), `
import QtQuick
import QtTest
import "ui"
import "ui/hints.mjs" as Hints
Item {
 id: root
 width: 1450; height: 940
 property var watchHeld: ({})
 property var watchedIds: []
 property var agendaBoard: ({tasks: {a:{key:"a",state:"TODO",title:"Design a task taskbar",project:"June",file:"projects/june/june.org",path:[]}, b:{key:"b",state:"WORK",title:"Check the release",project:"A project with a name far too long for half of a sheet header",file:"projects/long.org",path:[]}, "id:4f2a9c00-1111-4222-8333-444455556666":{key:"id:4f2a9c00-1111-4222-8333-444455556666",id:"4f2a9c00-1111-4222-8333-444455556666",state:"TODO",title:"Buy stamps",project:"Todo",file:"todo.org",path:[]}}})
 property var agentsBoard: null
 property var replyAttach: null
 property var agentsView: null
 property var pendingEdits: ({})
 property var taskNotice: ({})
 property var framed: []
 property var projects: []
 property var moved: null
 function openFrame(key, view, going) { framed = framed.concat([key]); moved = going }
 property var mediaFramed: []
 property var mediaMoved: null
 function openMediaFrame(key, item, place) { mediaFramed = mediaFramed.concat([key+" "+item.name]); mediaMoved = [item, place] }
 property var edits: []
 function editTask(key, change) { edits = edits.concat([change]); return true }
 property var opened: []
 function openLink(url) { opened = opened.concat([url]) }
 property bool embeddedTerminal: true
 property var activities: ({})
 property var threads: ({})
 property bool threadSupported: true
 function fetchThread(t) {}
 property var headings: ({a:{text:"* TODO Design a task taskbar\\n" + "Read this line of the task.\\n\\n".repeat(100)}})
 property var navItems: [{task:"a"},{task:"b"}]
 property var agents: navItems
 function keyEv(e) { return {key:e.key===Qt.Key_Escape?"Escape":"",text:e.text} }
 function fetchHeading(k) {}
 property string stored: ""
 property string media: "https://example.test/media/k/"
 property string evidence: "https://example.test/evidence/k/"
 property string attached: "https://example.test/attached/k/"
 property var syncedTaskbar: null
 property var sentTaskbar: []
 function sendTaskbar(edit) { sentTaskbar = sentTaskbar.concat([edit]) }
 function taskbarFile(inWindow) { return root }
 function text() { return stored }
 function setText(value) { stored=value }
 Component {
  id: restart
  TaskWorkspace { anchors.fill: parent; wide: true; shell: root; floorBoard: root; centerWidth: 540; sideWidth: 420 }
 }
 MouseArea { anchors.fill: parent; onClicked: w.open("a","floor",false,"chat") }
 MouseArea { id: behind; property int clicks: -1; anchors.fill: parent; visible: clicks >= 0; onClicked: clicks++ }
 Item {
  id: normal
  anchors.fill: parent
  FocusTap {
    anchors.fill: parent
    followMouse: w.followMouse
    onTouched: (moving, at) => { if (moving && w.followColumn(at)) normal.forceActiveFocus() }
  }
 }
 PadRow { id: row; y: 140; title: "Hold"; workspace: w; task: "b"; source: "desk"; onClicked: w.open(task,source) }
 TaskWorkspace {
  id: w; anchors.fill: parent; wide: width > 950; shell: root; floorBoard: root; centerWidth: 540; sideWidth: 420
  columnsVisible: false; columnFocused: normal.activeFocus; history: moves
  onProjectOpened: file => root.projects = root.projects.concat([file])
 }
 TestCase {
  name: "Workspace"; when: windowShown
  NavBar {
    id: nav; width: 400; height: 48
    taskFocused: w.hasKeys
    groups: [{x:0,width:400,kinds:["chat"]}]
  }
  History { id: moves; place: ({page:"columns",floorSheet:w.current?.key ?? ""}) }
  function test_header() {
    const loose="id:4f2a9c00-1111-4222-8333-444455556666";
    for (const wide of [true, false]) {
      root.width = wide ? 1450 : 400;
      for (const key of ["a","b",loose]) {
        root.projects=[]; root.framed=[];
        const c=w.open(key,"desk"); wait(200);
        const handle=findChild(c,"taskHandle"), grip=findChild(c,"taskGrip"), link=findChild(c,"taskProject"), number=findChild(c,"taskNumber"), out=findChild(c,"taskPopOut");
        const at=item => item.mapToItem(handle,0,0).x;
        compare(grip.x+grip.width/2,handle.width/2);
        const shut=findChild(c,"taskClose");
        verify(at(number)>8 && at(number)+number.width<=grip.x,"the number keeps off the grip");
        verify(grip.visible && grip.label==="Minimize" && shut.visible && at(shut)>=grip.x+grip.width,"the bar minimizes, × closes");
        verify(at(shut)+shut.width<=handle.width-8,"close is clear of the corner the sheet is resized by");
        if (key === loose) {
          verify(!link.visible,"a loose task names no project to open");
          mouseClick(handle,16,15); wait(50);
          compare(root.projects.length,0);
          verify(out.visible && at(out)>=grip.x+grip.width && at(shut)>=at(out)+out.width,"the arrow, then ×, last");
          for (const tool of [out,shut]) compare([tool.width,tool.height],[36,34]);
          mouseClick(out,out.width-2,6); // below the sheet's top edge, which resizes it
          compare(root.framed,[loose]);
          verify(!w.cards.includes(c),"it moves: its sheet and tab are closed");
          wait(200); continue;
        } else {
          verify(link.visible && at(link)+link.width<=at(number)+1,"the project keeps off the number");
          mouseDrag(link,12,15,0,40,Qt.LeftButton); wait(50);
          compare(root.projects.length,0,"a drag is not a click");
          w.split=0; wait(200);
          mouseClick(link,3,3); wait(250);
          compare(root.projects,[w.tasks[key].file]);
          verify(c.minimized && !c.visible,"the sheet over the desk makes way");
        }
        w.dismiss(c); wait(200);
      }
    }
    // Beside the desk, a sheet stays where it is.
    root.width=1450; root.projects=[];
    const floor=w.open("a","floor"); wait(200);
    mouseClick(findChild(floor,"taskProject"),12,15); wait(200);
    compare(root.projects,["projects/june/june.org"]);
    verify(floor.visible && !floor.minimized);
    w.dismiss(floor); wait(200);
    root.width=1450; root.stored=""; root.sentTaskbar=[];
  }
  // ↗ takes a sheet and its tab away, and it comes back where it was, at its view, with the words written meanwhile.
  function test_outAndBack() {
    root.stored=""; root.width=1450
    const loose="id:4f2a9c00-1111-4222-8333-444455556666", boards=root.agendaBoard
    root.agendaBoard=({tasks:{b:{key:"b",state:"WORK",title:"Check the release",file:"b.org",path:[]},[loose]:{key:loose,id:loose.slice(3),state:"TODO",title:"Buy stamps",file:"todo.org",path:[]}}})
    const mw=restart.createObject(root)
    const other=mw.open("b","desk"), c=mw.open(loose,"floor"); wait(200)
    mouseDrag(findChild(c,"taskHandle"),110,15,200,0,Qt.LeftButton); wait(250)
    const was=[c.x,c.y,c.width,c.height]; c.page.view="dialog"; root.sentTaskbar=[]
    c.popOut(); wait(250)
    compare(mw.cards,[other]); compare(root.moved.place.source,"floor")
    compare(root.sentTaskbar.map(e => e.action),["dismiss"])
    mw.comeBack(loose,null,"dialog","",root.moved.place); wait(200)
    const d=mw.current; compare(d.key,loose); verify(d!==c && d.visible)
    compare([d.x,d.y,d.width,d.height],was); compare(d.page.view,"dialog"); compare(mw.listed.length,2)
    const words=({ loaded: true, kept: "", get: k => words.kept, set: (k,t) => { words.kept=t } })
    d.page.keeper=words; findChild(d,"taskDetailReply").text="mine"; compare(words.kept,"mine")
    words.kept="from the window"; d.page.rereadDraft(); compare(findChild(d,"taskDetailReply").text,"from the window")
    // One open here already stays where it is.
    d.posX=300; const at=d.x; mw.comeBack(loose,null,"task","",root.moved.place); wait(50)
    compare(mw.current,d); compare(d.x,at); compare(d.page.view,"task"); compare(mw.listed.length,2)
    mw.destroy(); wait(200); root.agendaBoard=boards
  }
  // Minimize keeps the tab, its place and its draft; close takes that tab away alone. Neither edits a task.
  function test_minimizeAndClose() {
    root.stored=""; root.edits=[]
    const mw=restart.createObject(root)
    for (const wide of [true,false]) {
      mw.wide=wide
      const other=mw.open("b","desk"), c=mw.open("a","floor"); wait(200)
      const reply=findChild(c,"taskDetailReply"); reply.text="half a thought"; c.page.view="task"
      mouseClick(findChild(c,"taskGrip")); verify(c.minimized,"at once"); wait(200)
      verify(c.minimized && !c.visible); compare(mw.listed.length,2)
      mw.raise(c); wait(200)
      verify(c.visible); compare(c.page.view,"task"); compare(findChild(c,"taskDetailReply").text,"half a thought")
      mouseClick(findChild(c,"taskClose")); wait(200)
      compare(mw.listed.length,1); compare(mw.listed[0],other)
      mw.dismiss(other); wait(200)
    }
    compare(root.edits.length,0)
    mw.destroy(); wait(50)
  }
  // A narrow sheet pulled short is folded, however often. Asked open there, its ticket brings the sheet up, and stays open.
  function test_shortSheetsFold() {
    root.stored=""
    const mw=restart.createObject(root); mw.wide=false
    const c=mw.open("a","floor"); wait(200)
    const pull=dy => { const g=findChild(c,"taskGrip").mapToItem(mw,28,17); mouseDrag(mw,g.x,g.y,0,dy,Qt.LeftButton); wait(250) }
    for (let i=0;i<3;i++) {
      pull(400); verify(c.lowered && c.page.folded)
      pull(-400); verify(!c.lowered && !c.page.folded)
    }
    // Folded by its reader before the sheet went short, then opened there: the last word is the reader's.
    const words=() => { const r=findChild(c,"taskDetailHeader"); mouseClick(r,160,60); wait(300) }
    c.page.folded=true; pull(400); verify(c.lowered && c.page.folded)
    words(); verify(!c.lowered,"the sheet comes up with it"); verify(!c.page.folded)
    pull(400); pull(-400); verify(!c.lowered && !c.page.folded,"open before, open again")
    c.page.folded=true; pull(400); pull(-400); verify(c.page.folded,"folded before, folded again")
    // Scrolled back to its top, a short sheet stays as it is, and another task opens on it folded too.
    pull(400); c.page.unfoldUp(); c.page.followFold(); verify(c.lowered && c.page.folded)
    const other=mw.open("b","desk"); wait(200); verify(other.compact && other.page.folded)
    mw.destroy(); wait(50)
  }
  // A second click on the bar or × is not one for what was behind the sheet.
  function test_noClickGoesThroughASheet() {
    root.stored=""
    const mw=restart.createObject(root); behind.clicks=0
    for (const wide of [true,false]) {
      mw.wide=wide
      const c=mw.open("a","floor"); wait(250)
      for (const name of ["taskGrip","taskClose"]) {
        mw.raise(c); wait(250)
        const at=findChild(c,name).mapToItem(mw,18,14)
        mouseClick(mw,at.x,at.y); verify(c.minimized)
        for (let i=0;i<2;i++) { wait(200); mouseClick(mw,at.x,at.y) }
        compare(behind.clicks,0,name)
        tryCompare(findChild(mw,"sheetShield"),"visible",false); mouseClick(mw,at.x,at.y); compare(behind.clicks,1,"and then the place is what it shows"); behind.clicks=0
        // Brought straight back, the sheet takes its own clicks.
        if (name==="taskGrip") { mw.raise(c); wait(180); mouseClick(mw,at.x,at.y); verify(c.minimized); mw.raise(c); verify(!findChild(mw,"sheetShield").visible); wait(180); mouseClick(mw,at.x,at.y); verify(c.minimized,"at once") }
      }
      wait(50)
    }
    mw.destroy(); behind.clicks=-1; wait(50)
  }
  // The door's half of a folder tab opens its program and the other half its view, with both drawn in the tab's middle.
  function test_folderTabs() {
    const board=root.agendaBoard; root.stored=""; root.opened=[]
    root.agendaBoard={tasks: {w:{key:"w",id:"w1",state:"TODO",title:"Watch the kettle",project:"June",file:"projects/june/june.org",path:[],emacs:"projects/june/june.org::w"}}}
    root.agentsBoard={workers:[{host:"kit",terminal:"t1",agent:"claude",status:"idle",taskKey:"w",changedAt:Date.now(),herdrLink:"herdr:kit/claude:t1"}]}
    const mw=restart.createObject(root); mw.wide=false; mw.anchors.fill=null; mw.height=700
    for (const [width,look] of [[520,false],[340,false],[520,true],[340,true]]) {
      Theme.consoleStyle=look; mw.width=width
      const c=mw.open("w","floor"); c.page.view="dialog"; wait(300)
      const label=width+(look?" console":"")
      for (const [name,first,view] of [["session",true,"dialog"],["outline",false,"task"]]) {
        wait(80)
        const area=findChild(c,"taskTab:"+name), tab=area.parent, both=tab.children[1], door=[...both.children].find(x => x.kind!==undefined), words=[...both.children].find(x => x.text===name || x.text==="["+name+"]")
        fuzzyCompare(both.x+both.width/2,tab.width/2,1,label); verify(both.x>=2 && both.x+both.width<=tab.width-2,label+" "+name+" "+both.width+" in "+tab.width)
        verify(Math.abs((first ? words.x-door.x-door.width : door.x-words.x-words.width))<=8,label+" "+name+": close together, "+[door.x,door.width,words.x,words.width])
        c.page.view=first ? "task" : "dialog"; wait(200)
        verify(door.usable,name); root.opened=[]; mouseClick(tab,first ? 4 : tab.width-4,4); compare(root.opened.length,1,label+" "+name+": the door's half to its corner"); mw.raise(c); wait(200)
        verify(c.page.view!==view)
        c.page.view=first ? "task" : "dialog"; root.opened=[]
        mouseClick(tab,first ? tab.width-4 : 4,4); compare(c.page.view,view,label+" the name's half"); compare(root.opened.length,0)
      }
      const key=findChild(c,"taskDetailWatch"), said=key.children[0]; verify(said.implicitWidth<=key.width-4,label+" watch fits"); root.watchedIds=["w1"]; wait(20)
      verify(said.implicitWidth<=key.width-4,label+" watching fits "+said.implicitWidth+" in "+key.width); root.watchedIds=[]
      mw.dismiss(c); wait(250)
    }
    Theme.consoleStyle=false; mw.destroy(); root.agendaBoard=board; root.agentsBoard=null; wait(50)
  }
  // A long session keeps its ends. Its middle unrolls in steps under what is above it, and rolls up under a button that keeps its place.
  function test_middleUnrollsInSteps() {
    root.stored=""
    const at=Date.now(), items=[]
    for (let i=0;i<30;i++) items.push({kind:"you",text:"question "+i,at},{kind:"said",text:("answer "+i+" ").repeat(30),final:true,at})
    root.agentsBoard={workers:[{host:"kit",terminal:"t1",agent:"claude",status:"idle",taskKey:"a",changedAt:at,herdrLink:"herdr:kit/claude:t1"}]}
    const mw=restart.createObject(root); mw.wide=true
    const c=mw.open("a","floor"); wait(250); root.threads={[c.page.thread.key]:{type:"thread",items,earlier:false}}; wait(500)
    const p=c.page, view=findChild(c,"taskDetailScroll"), shown=() => find(c,x => x.objectName==="taskDetailMiddleShow" && x.visible), fold=() => find(c,x => x.objectName==="taskDetailMiddleFold" && x.visible)
    const y=x => x.mapToItem(view,0,0).y, rows=() => p.threadView.rows.length-p.threadFold.left
    compare(p.threadFold.hidden,53); compare(rows(),7); verify(!fold())
    p.settleScroll(); view.contentY=0; wait(50)
    const button=shown(), top=y(button), tall=view.contentHeight; compare(button.text,"⋯ show 10 of 53")
    mouseClick(button); compare(rows(),17); compare(view.contentY,0,"what is above stays")
    verify(view.contentHeight<tall+60,"it starts closed"); wait(120)
    const part=view.contentHeight; verify(part>tall+20,"and unrolls"); wait(300); verify(view.contentHeight>part+20)
    compare(view.contentY,0); verify(y(shown())>top+200,"the button moves down past them"); compare(shown().text,"⋯ show 10 of 43")
    // New words at the end leave the fold where it is.
    root.threads={[p.thread.key]:{type:"thread",items:items.concat([{kind:"you",text:"one more",at},{kind:"said",text:"done",final:true,at}]),earlier:false}}; wait(400)
    compare(p.threadFold.left,43); compare(p.threadFold.to,56)
    for (let i=0;p.threadFold.left>0 && i<9;i++) { p.openMiddle(); wait(420) }
    compare(rows(),62); verify(!shown()); compare(fold().text,"fold the middle again")
    p.settleScroll(); view.contentY=Math.max(0,view.contentY+y(fold())-120); wait(80)
    const held=y(fold()); let off=0
    mouseClick(fold()); for (let i=0;i<9;i++) { wait(30); const f=fold() ?? shown(); if (f) off=Math.max(off,Math.abs(y(f)-held)) }
    wait(250); compare(p.threadFold.left,53); compare(p.middleOpened,0)
    const now=shown(); verify(view.contentY<=0 || Math.abs(y(now)-held)<3,"the button is where it was "+y(now)+" "+held); verify(view.contentY<=0 || off<30,"all the way "+off)
    // From the keyboard, the next rows take the cursor.
    verify(p.navItems.some(x => x.kind==="middle"))
    mw.destroy(); root.agentsBoard=null; root.threads={}; wait(50)
  }
  function find(item,test) { if (test(item)) return item; for (const x of item.children) { const f=find(x,test); if (f) return f } return null }
  // A pull taken away before it is let go closes nothing, and leaves nothing faint.
  function test_interruptedPullLeavesNothingBehind() {
    root.stored=""
    const mw=restart.createObject(root)
    for (const wide of [true,false]) {
      mw.wide=wide; mw.split=0
      const c=mw.open("a","floor"); wait(250)
      const g=findChild(c,"taskGrip").mapToItem(mw,28,17), end=mw.height-6
      mousePress(mw,g.x,g.y,Qt.LeftButton)
      mouseMove(mw,g.x,g.y+30,10); mouseMove(mw,g.x,end-40,10); mouseMove(mw,g.x,end,10)
      compare(c.opacity,0.5,"it says letting go would close it")
      c.minimize(); mouseRelease(mw,g.x,end,Qt.LeftButton); wait(300)
      verify(mw.cards.includes(c) && c.minimized,"put aside, not closed")
      mw.raise(c); wait(300)
      compare(c.opacity,1); verify(!c.closes); compare(mw.split,0)
      // Qt says a window that loses the pointer has let go too, but its point is not released.
      const from=c.mapToItem(null,c.width/2,17), to=Qt.point(from.x,mw.mapToItem(null,0,end).y)
      const pull=() => { c.startMove(from,from); c.moveBy(0,to.y-from.y); compare(c.opacity,0.5) }
      pull(); c.letGo({state:EventPoint.Updated,velocity:Qt.vector2d(0,0),scenePosition:to}); wait(200)
      verify(mw.cards.includes(c)); compare(c.opacity,1); compare(mw.split,0)
      pull(); c.letGo({state:EventPoint.Released,velocity:Qt.vector2d(0,0),scenePosition:to}); wait(200); verify(!mw.cards.includes(c),"let go there, it closes")
      mw.dismiss(c); wait(200)
    }
    mw.destroy(); wait(50)
  }
  // m's letters name the header's marks by what each does.
  function test_headerMarksHaveTheirNames() {
    root.stored=""
    const mw=restart.createObject(root), c=mw.open("a","floor"); wait(250)
    const names=Hints.clickables(c,mw).map(x => x.label)
    for (const name of ["Minimize","Close"]) compare(names.filter(x => x===name).length,1,name)
    mw.destroy(); wait(50)
  }
  // The strip follows the pointer, finishes the way it went, and letting go is no click.
  function test_stripFollowsItsGrip() {
    root.stored=""
    const mw=restart.createObject(root)
    const c=mw.open("a","floor"); wait(200)
    const bar=findChild(mw,"taskbarGrip"), x=bar.x+44, y=bar.y+10, at=[c.x,c.y,c.width]
    mousePress(mw,x,y,Qt.LeftButton)
    mouseMove(mw,x,y-14,10); mouseMove(mw,x,y-30,10)
    compare(mw.taskbarHeight,44)
    mouseMove(mw,x,y-90,10); compare(mw.taskbarHeight,20)
    mouseRelease(mw,x,y-90,Qt.LeftButton)
    wait(300); verify(mw.retracted); compare(mw.taskbarHeight,20)
    mousePress(mw,x,10,Qt.LeftButton)
    mouseMove(mw,x,24,10); mouseMove(mw,x,40,10)
    compare(mw.taskbarHeight,50)
    mouseRelease(mw,x,40,Qt.LeftButton)
    tryCompare(mw,"taskbarHeight",74); verify(!mw.retracted)
    // Up and back again leaves it as it was.
    mousePress(mw,x,y,Qt.LeftButton); mouseMove(mw,x,y-40,10); mouseMove(mw,x,y-4,10); mouseRelease(mw,x,y-4,Qt.LeftButton)
    wait(300); verify(!mw.retracted); compare(mw.taskbarHeight,74)
    mouseClick(bar); verify(mw.retracted); wait(Qt.styleHints.mouseDoubleClickInterval+50); mouseClick(bar); verify(!mw.retracted)
    compare([c.x,c.y,c.width],at)
    mw.destroy(); wait(50)
  }
  // A click on the card of what a session is doing opens that session's terminal, but for its steps, and every sheet over
  // the terminal makes way.
  function test_liveCardOpensItsTerminal() {
    root.stored=""; root.opened=[]
    const at=Date.now(), worker=(terminal,agent) => ({host:"kit",terminal,agent,status:"working",taskKey:"a",changedAt:at,herdrLink:"herdr:kit/"+agent+":"+terminal,tail:["at work"]})
    root.agentsBoard={workers:[worker("t1","claude"),worker("t2","codex")]}
    const seen=t => ({status:"working",at,count:1,steps:[{kind:"note",text:"measuring "+t}]})
    root.activities={"kit/t1":seen("t1"),"kit/t2":seen("t2")}
    const mw=restart.createObject(root)
    for (const wide of [true,false]) {
      mw.wide=wide
      const c=mw.open("a","floor"); wait(250)
      for (const i of [1,0]) {
        mw.raise(c); c.page.threadPick=i; wait(350)
        const card=findChild(c,"taskDetailLive"), link=c.page.threadList[i].link; root.opened=[]
        const shut=card.height
        mouseClick(findChild(c,"taskDetailLiveCount")); verify(c.page.stepsOpen); compare(root.opened.length,0)
        tryVerify(() => card.height>shut+10); wait(50)
        mouseClick(card,60,card.height-12); compare(root.opened.length,0,"a step is there to be read"); verify(c.visible)
        mouseClick(findChild(c,"taskDetailLiveCount")); wait(50)
        const beside=wide ? mw.open("b","desk") : null; if (wide) { mw.raise(c); wait(200) }
        mouseClick(card,60,12)
        compare(root.opened,[link])
        wait(250); verify(!c.visible && !beside?.visible,"the terminal is clear"); verify(mw.listed.includes(c))
        if (beside) mw.dismiss(beside)
      }
      mw.dismiss(c); wait(200)
    }
    // A session with no link of its own opens nothing, rather than the heading's newest.
    root.agentsBoard={workers:[worker("t1","claude"),Object.assign(worker("t2","codex"),{herdrLink:""})]}
    mw.wide=true
    const c=mw.open("a","floor"); wait(250); c.page.threadPick=c.page.threadList.findIndex(x => x.terminal==="t2"); wait(350)
    root.opened=[]; mouseClick(findChild(c,"taskDetailLive"),60,12); compare(root.opened,[])
    verify(!findChild(c,"taskDetailLiveOpen").visible); verify(c.visible)
    // At the least width, with a long count, nothing in the card runs into its neighbour, and the arrow down keeps off it.
    root.agentsBoard={workers:[worker("t1","claude")]}
    root.activities={"kit/t1":Object.assign(seen("t1"),{count:128})}
    Theme.consoleStyle=true; mw.wide=false; mw.anchors.fill=null; mw.width=340; mw.height=520; wait(300)
    const count=findChild(c,"taskDetailLiveCount"), go=findChild(c,"taskDetailLiveOpen"), end=findChild(c,"taskDetailToEnd"), view=findChild(c,"taskDetailScroll")
    c.page.threadPick=0; wait(300)
    verify(count.visible && go.visible); verify(count.x+count.width<=go.x-8,(count.x+count.width)+" "+go.x)
    c.page.settleScroll(); view.contentY=view.contentHeight-view.height-24; wait(250)
    verify(end.wanted); const a=go.mapToItem(view,0,0), b=end.mapToItem(view,0,0)
    verify(b.y+end.height<=a.y || b.y>=a.y+go.height || b.x>=a.x+go.width,"the arrow is off the words"); Theme.consoleStyle=false
    mw.destroy(); root.agentsBoard=null; root.activities={}; wait(50)
  }
  // Watch says what it is now, and takes nothing where the task takes nothing.
  function test_watchKey() {
    const board=root.agendaBoard; root.stored=""
    root.agendaBoard={tasks: {w:{key:"w",id:"w1",state:"TODO",title:"Watch the kettle",project:"June",file:"projects/june/june.org",path:[]}, l:{key:"l",id:"l1",protected:true,state:"TODO",title:"Kept by another program",project:"June",file:"feeds/x.org",path:[]}}}
    const mw=restart.createObject(root), c=mw.open("w","floor"); wait(250)
    const key=findChild(c,"taskDetailWatch"); verify(key.visible)
    root.edits=[]; mouseClick(key); compare(root.edits.length,1); compare(root.edits[0].action,"watch")
    const was=key.says; root.watchedIds=["w1"]; verify(key.says!==was)
    mw.dismiss(c); wait(200)
    const d=mw.open("l","floor"); wait(250); verify(d.page.locked)
    const shut=findChild(d,"taskDetailWatch"); verify(shut.opacity<0.5)
    root.edits=[]; mouseClick(shut); compare(root.edits.length,0)
    root.watchedIds=[]; mw.destroy(); root.agendaBoard=board; wait(50)
  }
  function test_cards() {
    mousePress(row,40,20)
    wait(600)
    compare(w.listed.length,1)
    mouseRelease(row,40,20)
    compare(w.current,null)
    verify(w.listed[0].minimized)
    compare(w.listed[0].source,"desk")
    verify(w.addMinimized("b","floor"))
    compare(w.listed.length,1)
    compare(w.listed[0].source,"desk")
    w.dismiss(w.listed[0])
    wait(200)
    mouseClick(root,620,250);
    const opened=w.current;
    verify(opened !== null)
    compare(opened.x,455)
    compare(opened.width,540)
    compare(opened.height,w.room)
    const taskbar=findChild(w,"taskbar")
    compare(taskbar.count,1)
    compare(opened.y,0)
    wait(180)
    compare(opened.reveal,1)
    mousePress(w,560,w.taskbarHeight+20,Qt.LeftButton)
    for(let step=1;step<=6;step++) mouseMove(w,560+step*35,w.taskbarHeight+20,8,Qt.LeftButton)
    mouseRelease(w,770,w.taskbarHeight+20,Qt.LeftButton)
    wait(400)
    const landing=opened.x
    verify(landing>665 && landing<=665+210*1.25,"landing "+landing)
    mousePress(w,landing+130,w.taskbarHeight+20,Qt.LeftButton)
    mouseMove(w,landing+30,w.taskbarHeight+20,20,Qt.LeftButton)
    mouseMove(w,landing-40,w.taskbarHeight+20,20,Qt.LeftButton)
    wait(120)
    mouseRelease(w,landing-40,w.taskbarHeight+20,Qt.LeftButton)
    wait(230)
    fuzzyCompare(opened.x,landing-170,1)
    const chip=taskbar.itemAtIndex(0)
    verify(chip.selected)
    mouseClick(chip,50,18)
    wait(190)
    verify(!opened.visible && !chip.selected)
    compare(taskbar.count,1)
    mouseClick(chip,50,18)
    wait(170)
    verify(opened.visible && chip.selected)
    compare(taskbar.count,1)
    mouseClick(chip,chip.width-16,18)
    wait(160)
    compare(taskbar.count,0)
    const a=w.open("a","floor");
    wait(170)
    const handle=findChild(a,"taskHandle");
    compare(a.x,15)
    compare(a.width,420)
    compare(a.height,w.room)
    const before=a.x;
    const originalWidth=a.width;
    mouseDoubleClickSequence(handle,110,15,Qt.LeftButton)
    wait(175)
    compare(a.width,854)
    compare(a.page.width,850)
    compare(a.x,(w.width-a.width)/2)
    compare(a.height,w.room)
    const grip=findChild(a,"taskGrip");
    mouseDoubleClickSequence(handle,110,15,Qt.LeftButton)
    wait(175)
    compare(a.width,originalWidth)
    compare(a.x,before)
    mouseDrag(grip,28,15,130,30,Qt.LeftButton);
    wait(80);
    verify(a.x>before+50,"move "+a.x)
    mouseDrag(handle,110,15,-a.x-15,0,Qt.LeftButton);
    compare(a.dock,-1);
    compare(a.x,0)
    // Docked, a sheet also covers the 20 px gutter between the window's edge and its board; an edge drag still
    // changes its span by the distance dragged.
    compare(a.width,originalWidth+20)
    mouseDrag(w,a.width-3,w.taskbarHeight+300,80,0,Qt.LeftButton)
    compare(a.width,originalWidth+100)
    compare(a.span,originalWidth+80)
    compare(a.x,0)
    a.dock=1
    mouseDrag(w,a.x+3,w.taskbarHeight+300,80,0,Qt.LeftButton)
    compare(a.width,originalWidth+20)
    compare(a.x+a.width,w.width)
    a.dock=-1
    a.toggleSize()
    wait(170)
    const pressX=a.x+640
    mousePress(w,pressX,w.taskbarHeight+18,Qt.LeftButton)
    verify(a.maximized)
    mouseMove(w,pressX-60,w.taskbarHeight+38)
    verify(a.floating)
    fuzzyCompare(a.x+originalWidth*640/854,pressX-60,1)
    compare(a.width,originalWidth)
    mouseMove(w,pressX-360,w.taskbarHeight+58)
    fuzzyCompare(a.x+originalWidth*640/854,pressX-360,1)
    compare(a.y,40)
    mouseRelease(w,pressX-360,w.taskbarHeight+58,Qt.LeftButton)
    verify(a.visible && a.floating)
    a.dock=-1
    mouseDrag(handle,110,15,90,15,Qt.LeftButton);
    compare(a.dock,0)
    wait(400)
    for (const left of [false,true]) for (const top of [false,true]) {
      const x=a.x, y=a.y, width=a.width, height=a.height
      mouseDrag(w,x+(left?9:width-9),w.taskbarHeight+y+(top?9:height-9),
                left?24:-24,top?30:-30,Qt.LeftButton)
      compare(a.width,width-24)
      compare(a.height,height-30)
      compare(a.x,left?x+24:x)
      compare(a.y,top?y+30:y)
      mouseDrag(w,a.x+(left?9:a.width-9),w.taskbarHeight+a.y+(top?9:a.height-9),
                left?-24:24,top?-30:30,Qt.LeftButton)
      compare(a.width,width)
      compare(a.height,height)
      compare(a.x,x)
      compare(a.y,y)
    }
    const reply=findChild(a,"taskDetailReply");
    verify(reply.visible)
    wait(150)
    for (const y of [reply.height / 2, 3, reply.height - 3]) {
      a.focusKeys();
      mouseClick(reply,120,y);
      verify(reply.fieldFocused,"Composer click at "+y)
    }
    a.focusKeys();
    reply.text="Keep this draft"
    mouseDrag(w,a.x+a.width-3,w.taskbarHeight+a.y+90,500,0,Qt.LeftButton)
    compare(a.width,854)
    const b=w.open("b","terminal");
    wait(170)
    compare(w.cards.length,2);
    verify(a.visible && b.visible);
    verify(b.width < w.width)
    const oldX=a.posX
    a.posX=0
    w.columnsVisible=true
    const stack=[a.z,b.z]
    moves.take()
    const stop=moves.history.at
    mouseMove(w,1400,300)
    tryVerify(() => normal.activeFocus, 500, "leaving a sheet returns NORMAL to the column")
    mouseMove(a,50,100)
    tryVerify(() => a.page.keyboardFocused, 500, "enter the exposed part of the lower sheet")
    compare(w.current,a)
    moves.take()
    compare(moves.history.at,stop,"hover is not a Back or Forward step")
    compare(moves.history.entries[stop].floorSheet,"a")
    compare([a.z,b.z],stack)
    mouseMove(b,50,100)
    tryVerify(() => b.page.keyboardFocused, 500, "top sheet takes the overlap")
    compare(w.current,b)
    compare([a.z,b.z],stack)
    mouseMove(a,50,110)
    keyClick(Qt.Key_I)
    tryVerify(() => reply.fieldFocused,500,"i writes on the hovered sheet")
    mouseMove(a,60,120)
    verify(reply.fieldFocused,"same sheet keeps INSERT")
    const pill=findChild(nav,"navPill-chat")
    verify(taskbar.itemAtIndex(0).keyed && !pill.on)
    mouseMove(b,50,130)
    tryVerify(() => b.page.keyboardFocused,500,"another sheet starts in NORMAL")
    verify(!taskbar.itemAtIndex(0).keyed && taskbar.itemAtIndex(1).keyed && !pill.on)
    mouseMove(a,50,140)
    mouseClick(reply,90,15)
    verify(reply.fieldFocused)
    mouseMove(w,1400,320)
    tryVerify(() => normal.activeFocus,500,"crossing to a column ends INSERT")
    verify(!taskbar.itemAtIndex(0).keyed && pill.on)
    compare(reply.text,"Keep this draft")
    w.columnsVisible=false
    a.posX=oldX
    w.raise(b)
    const right=b.x+b.width
    mouseDrag(w,b.x+3,w.taskbarHeight+b.y+90,-430,0,Qt.LeftButton)
    compare(b.width,854)
    compare(b.x+b.width,right)
    const first=taskbar.itemAtIndex(0)
    mousePress(taskbar,50,18,Qt.LeftButton)
    mouseMove(taskbar,245,18,20,Qt.LeftButton)
    wait(60)
    verify(first.held)
    fuzzyCompare(first.mapToItem(taskbar,50,18).x,245,1)
    compare(w.cards[0],b)
    mouseRelease(taskbar,245,18,Qt.LeftButton)
    wait(150)
    verify(!first.held)
    mouseClick(w,w.width-40,25)
    verify(w.overview)
    wait(55)
    verify(taskbar.height>38 && taskbar.height<82)
    wait(120)
    mousePress(taskbar,50,18,Qt.LeftButton)
    mouseMove(taskbar,50,56,20,Qt.LeftButton)
    wait(60)
    compare(w.cards[0],a)
    fuzzyCompare(taskbar.itemAtIndex(1).mapToItem(taskbar,50,18).y,56,1)
    mouseRelease(taskbar,50,56,Qt.LeftButton)
    wait(140)
    compare(w.open("a","desk"),a);
    compare(w.cards.length,2)
    a.page.view="task";
    wait(350);
    verify(!a.page.folded)
    const sc=findChild(a,"taskDetailScroll");
    verify(sc.contentHeight>sc.height)
    a.page.scrollBy(260);
    wait(300);
    verify(a.page.folded)
    const place=sc.contentY
    a.page.view="dialog";
    wait(350);
    verify(a.page.folded)
    a.page.view="task";
    wait(350);
    compare(sc.contentY,place);
    verify(a.page.folded)
    a.page.view="dialog";
    wait(350);
    verify(a.page.folded)

    const old=b.x;
    Theme.dark=true;
    root.width=320;
    wait(200)
    verify(!b.visible && a.visible);
    compare(taskbar.count,2)
    const bottom=a.mapToItem(w,0,a.height).y;
    compare(bottom,w.height)
    mousePress(w,110,w.taskbarHeight+18,Qt.LeftButton)
    mouseMove(w,110,w.taskbarHeight+58,Qt.LeftButton)
    mouseRelease(w,110,w.taskbarHeight+58,Qt.LeftButton)
    wait(160)
    compare(a.y,40)
    compare(a.mapToItem(w,0,a.height).y,bottom)
    a.toggleSize()
    wait(160)
    compare(a.y,0)
    a.toggleSize()
    wait(160)
    compare(a.y,w.room/2)
    a.toggleSize()
    wait(160)
    mouseDrag(handle,110,15,0,110,Qt.LeftButton);
    wait(200);
    verify(a.lowered && a.y < w.room / 2);
    mouseDrag(handle,170,15,-90,0,Qt.LeftButton);
    compare(w.current,b)
    compare(b.y,a.y)
    compare(b.height,a.height)
    const third=w.open("extra","desk")
    compare(third.y,b.y)
    compare(third.height,b.height)
    w.dismiss(third)
    w.raise(b)
    wait(170)
    keyClick(Qt.Key_Tab,Qt.ControlModifier);
    wait(50);
    compare(w.current,a)
    const number=findChild(a,"taskNumber");
    // Even without a stable ID for the pop-out, keep the grip centred.
    compare(grip.x + grip.width / 2, handle.width / 2)
    verify(number.mapToItem(grip,0,0).x + number.width <= 0)
    verify(!findChild(a,"taskPopOut").visible)
    wait(160)
    mouseClick(grip)
    compare(taskbar.count,2)
    wait(70)
    verify(a.reveal>0 && a.reveal<1 && a.visible)
    wait(130)
    verify(!a.visible)
    compare(taskbar.count,2)
    w.reorder(b,a);
    compare(w.cards[0],b)
    w.raise(a);
    verify(a.page.folded);
    compare(a.page.view,"dialog")
    compare(reply.text,"Keep this draft");
    keyClick(Qt.Key_Escape);
    wait(210);
    verify(!a.visible);
    w.raise(a)
    root.width=1450;
    wait(150);
    verify(b.visible);
    compare(b.x,old)
    w.reorder(a,b)
    wait(155)
    const closing=taskbar.itemAtIndex(0), following=taskbar.itemAtIndex(1)
    keyClick(Qt.Key_W,Qt.ControlModifier);
    wait(55);
    verify(closing.scale>0 && closing.scale<1)
    wait(50)
    verify(following.x>0 && following.x<246,"closing gap "+following.x)
    wait(100);
    compare(w.cards.length,1);
    w.dismiss(b);
    wait(140)
    compare(w.cards.length,0)
    compare(JSON.parse(root.stored).tasks.length,0)
    w.open("a","desk",true);
    verify(w.peek.visible);
    compare(JSON.parse(root.stored).tasks.length,0)
    compare(taskbar.count,0)
    w.endPeek();
    compare(w.cards.length,0)
    wait(180)
    const one=w.open("a","desk"), two=w.open("b","floor")
    compare(one.x,1015)
    compare(one.width,420)
    compare(one.height,w.room)
    wait(160)
    mouseDrag(w,one.x+9,w.taskbarHeight+9,-45,80,Qt.LeftButton)
    compare(one.y,80)
    compare(one.width,465)
    w.minimize(one,false)
    w.reorder(two,one)
    root.taskNotice={from:"b",key:"id:b"}
    wait(140)
    const saved=root.stored
    const restored=restart.createObject(root)
    compare(restored.cards.length,2)
    compare(restored.cards[0].key,"id:b")
    compare(restored.cards[0].source,"floor")
    compare(restored.cards[1].key,"a")
    compare(restored.cards[1].source,"desk")
    verify(restored.cards.every(c=>c.minimized && !c.visible))
    compare(restored.current,null)
    compare(restored.cards[1].x,970)
    compare(restored.cards[1].y,80)
    compare(restored.cards[1].width,465)
    compare(restored.cards[1].height,w.room-80)
    compare(restored.split,w.split)
    compare(root.stored,saved)
    restored.dismiss(restored.cards[0])
    wait(140)
    compare(JSON.parse(root.stored).tasks.length,1)
    restored.destroy()
    w.dismiss(one)
    w.dismiss(two)
    wait(180)
    root.agendaBoard={tasks:Object.assign({},root.agendaBoard.tasks,{
      c:{key:"c",state:"TODO",title:"Third task",file:"example.org",path:[]},
      d:{key:"d",state:"TODO",title:"Fourth task",file:"example.org",path:[]}})}
    const left=w.open("a","floor"), rightCard=w.open("b","desk")
    const middle=w.open("c","terminal"), fourth=w.open("d","desk")
    w.reorder(fourth,middle)
    wait(180)
    verify(!rightCard.page.hasNext)
    w.minimize(middle,false)
    w.minimize(fourth,false)
    w.raise(rightCard)
    wait(160)
    compare(findChild(rightCard,"taskDetailDeskBar").nextTitle,"Fourth task")
    const nextButton=findChild(rightCard,"deskTool_next")
    const point=nextButton.mapToItem(root,17,17)
    const still=Qt.rect(left.x,left.y,left.width,left.height)
    const frameRect=Qt.rect(rightCard.x,rightCard.y,rightCard.width,rightCard.height)
    const stored=w.savedTasks
    const originalView=middle.page.view
    for (const item of [fourth,middle,rightCard]) {
      mouseClick(root,point.x,point.y)
      wait(50)
      compare(w.current,item)
      verify(left.visible && item.visible)
      compare(Qt.rect(item.x,item.y,item.width,item.height),frameRect)
      compare(Qt.rect(left.x,left.y,left.width,left.height),still)
      compare(w.cards.filter(c=>!c.minimized).length,2)
      compare(w.savedTasks,stored)
    }
    compare(middle.page.view,originalView)
    compare(middle.x,455)
    mouseClick(findChild(rightCard,"deskTool_previous"),17,17)
    compare(w.current,middle)
    keyClick(Qt.Key_Tab,Qt.ControlModifier)
    compare(w.current,left)
    verify(middle.visible)
    w.minimize(middle)
    wait(200)
    w.raise(middle)
    compare(middle.x,455)
    middle.dock=1
    middle.page.flip(1)
    compare(w.current,rightCard)
    // Docked: the span and the 20 px gutter at the window's edge.
    compare(rightCard.x+rightCard.width,w.width)
    compare(rightCard.width,560)
    rightCard.toggleSize()
    wait(170)
    rightCard.page.flip(1)
    compare(w.current,fourth)
    verify(fourth.full)
    compare(fourth.width,854)
    fourth.toggleSize()
    wait(170)
    compare(fourth.x+fourth.width,w.width)
    compare(fourth.width,560)
    mouseDrag(w,fourth.x+3,w.taskbarHeight+90,-35,0,Qt.LeftButton)
    compare(fourth.width,595)
    compare(fourth.x+fourth.width,w.width)
    w.raise(middle)
    root.width=320
    wait(180)
    middle.page.flip(-1)
    compare(w.current,fourth)
    fourth.page.flip(-1)
    compare(w.current,rightCard)
    root.width=1450
    for(const item of [left,rightCard,middle,fourth]) w.dismiss(item)
    wait(180)
    for(let i=0;i<11;i++) w.open("extra-"+i,"floor")
    wait(180)
    const dragged=w.cards[0]
    verify(taskbar.contentX>taskbar.originX)
    w.raise(dragged)
    wait(100)
    fuzzyCompare(taskbar.contentX,taskbar.originX,1)
    mousePress(taskbar,45,18,Qt.LeftButton)
    mouseMove(taskbar,taskbar.width-5,18,25,Qt.LeftButton)
    tryVerify(()=>w.cards[10]===dragged,1800)
    mouseRelease(taskbar,taskbar.width-5,18,Qt.LeftButton)
    verify(taskbar.contentX>taskbar.originX)
    mouseClick(w,w.width-40,25)
    wait(180)
    verify(w.overview)
    mouseClick(w,20,100)
    verify(!w.overview)
  }
  function test_legacyTaskbar() {
    root.stored=JSON.stringify([["a","desk"],["b","floor"]])
    const legacy=restart.createObject(root)
    compare(legacy.cards.length,2)
    compare(legacy.cards[0].x,1015)
    compare(legacy.cards[1].x,15)
    legacy.destroy()
  }
  function test_gripsAndGallery() {
    root.stored=""
    const mw=restart.createObject(root)
    const task=mw.open("a","desk")
    const files=["one","two"].map(name => ({name,kind:"picture",url:"https://example.test/media/k/bot/%2Ftmp%2F"+name}))
    const media=mw.floatMedia(Object.assign({},files[0],{set:files,at:0}))
    wait(180)
    const bar=findChild(mw,"taskbarGrip"), full=mw.room
    mouseDrag(bar,44,10,0,-40,Qt.LeftButton)
    verify(mw.room>full && bar.visible)
    compare(mw.cards.length,2)
    mouseDrag(bar,44,10,0,40,Qt.LeftButton)
    tryCompare(mw,"room",full)
    mouseDrag(media.page,250,200,-135,0,Qt.LeftButton)
    compare(media.page.title,"two")
    mw.minimize(media,false)
    tryVerify(() => !media.page)
    compare(media.taskTitle,"two")
    mw.raise(media)
    wait(200)
    compare(media.page.title,"two")
    mouseDrag(media.page,120,200,135,0,Qt.LeftButton)
    compare(media.page.title,"one")
    const grip=findChild(media.page,"mediaGrip")
    const start=grip.mapToItem(mw,28,15)
    mousePress(mw,start.x,start.y,Qt.LeftButton)
    mouseMove(mw,start.x,mw.height-5,30,Qt.LeftButton)
    mouseMove(mw,start.x,start.y+90,30,Qt.LeftButton)
    mouseRelease(mw,start.x,start.y+90,Qt.LeftButton)
    compare(mw.cards.length,2)
    const again=grip.mapToItem(mw,28,15)
    mouseDrag(mw,again.x,again.y,0,mw.height-again.y-5,Qt.LeftButton)
    compare(mw.cards.length,1)
    compare(mw.cards[0],task)
    mw.destroy()
    wait(200)
  }
  function test_mediaWindows() {
    root.stored=""
    const mw=restart.createObject(root)
    const task=mw.open("a","desk")
    // Opening media only asks for it to be looked at, however often: nothing on the taskbar, nothing sent to other devices.
    const looked=[]
    mw.looked.connect((item,column) => looked.push([item.name,column]))
    root.sentTaskbar=[]
    for (let i=0;i<3;i++) mw.openMedia({kind:"picture",url:"https://example.test/media/k/bot/%2Ftmp%2Fshot.png",name:"shot.png"},"desk")
    compare(JSON.stringify(looked),JSON.stringify([["shot.png","desk"],["shot.png","desk"],["shot.png","desk"]]))
    compare(mw.cards.length,1)
    compare(root.sentTaskbar.length,0)
    let m1=mw.floatMedia({kind:"picture",url:"https://example.test/media/k/bot/%2Ftmp%2Fshot.png",name:"shot.png"})
    verify(m1!==null && m1.isMedia)
    compare(mw.cards.length,2)
    compare(mw.current,m1)
    compare(m1.page.title,"shot.png")
    // The header, as a task's: the bar in the middle, the arrow, then ×, last.
    const arrow=findChild(m1.page,"mediaPopOut"), grip=findChild(m1.page,"mediaGrip"), shut=findChild(m1.page,"mediaClose")
    verify(arrow.visible && grip.visible && shut.visible)
    compare(Math.round(grip.mapToItem(m1.page,grip.width/2,0).x),Math.round(m1.page.width/2))
    verify(shut.mapToItem(m1.page,0,0).x>=arrow.mapToItem(m1.page,arrow.width,0).x && shut.mapToItem(m1.page,shut.width,0).x>m1.page.width-20)
    // A click asks for a window of its own, holding it for the browser: one or the other.
    const went=[]
    root.mediaFramed=[]
    m1.page.windowed.connect(item => went.push("window "+item.name)); m1.page.external.connect(url => went.push("browser"))
    wait(160)
    mouseClick(arrow)
    compare(went.join(),"window shot.png")
    compare(root.mediaFramed.join(),"media:bot:/tmp/shot.png shot.png")
    compare(mw.cards.length,1)
    wait(200)
    m1=mw.comeBack("",root.mediaMoved[0],"","",root.mediaMoved[1]) ?? mw.current
    m1.page.windowed.connect(item => went.push("window "+item.name)); m1.page.external.connect(url => went.push("browser"))
    wait(500)
    const held=findChild(m1.page,"mediaPopOut")
    mousePress(held); wait(900); mouseRelease(held)
    compare(went.join(),"window shot.png,browser")
    compare(mw.cards.length,2)
    const m2=mw.floatMedia({kind:"pdf",url:"https://example.test/media/k/bot/%2Ftmp%2Fdoc.pdf",name:"doc.pdf"})
    compare(mw.cards.length,3)
    compare(mw.current,m2)
    // Put away its page is unloaded; brought back, it is still turned to the page it was left at.
    m2.page.pages=3; m2.page.pageNo=2
    mw.minimize(m2,false)
    tryVerify(() => !m2.page)
    mw.raise(m2)
    tryVerify(() => m2.page!==null)
    compare(m2.page.pageNo,2)
    compare(m2.key,"media:bot:/tmp/doc.pdf")
    // Reopening the same media raises the existing card without duplicating it.
    compare(mw.floatMedia({kind:"picture",url:"https://example.test/media/k/bot/%2Ftmp%2Fshot.png",name:"shot.png"}),m1)
    compare(mw.cards.length,3)
    compare(mw.current,m1)
    // Escape minimizes a media window; savedTasks persists only task sheets.
    keyClick(Qt.Key_Escape)
    verify(m1.minimized)
    const saved=JSON.parse(mw.savedTasks)
    compare(saved.tasks.length,1)
    compare(saved.tasks[0][0],"a")
    mw.dismiss(m1)
    mw.dismiss(m2)
    mw.dismiss(task)
    wait(180)
    compare(mw.cards.length,0)
    mw.destroy()
  }
  function test_taskbarSync() {
    root.stored=""
    root.syncedTaskbar=null
    root.sentTaskbar=[]
    const sw=restart.createObject(root)
    // Apply remote taskbar with a task, media, and Recall evidence.
    root.syncedTaskbar={revision:1, items:[
      {kind:"task", key:"a", source:"desk"},
      {kind:"media", key:"media:bot:/tmp/a.png", mediaKind:"picture", host:"bot", path:"/tmp/a.png", name:"a.png"},
      {kind:"evidence", key:"evidence:7:telegram/chat.jsonl", line:7, path:"telegram/chat.jsonl", name:"Janessa"}
    ]}
    tryVerify(() => sw.cards.length===3)
    compare(sw.current, null, "remote items arrive minimized without stealing focus")
    compare(sw.cards[0].key, "a")
    compare(sw.cards[1].key, "media:bot:/tmp/a.png")
    compare(sw.cards[2].key, "evidence:7:telegram/chat.jsonl")
    verify(sw.cards[1].media.url.indexOf("/media/k/bot/")>=0)
    verify(sw.cards[2].media.url.indexOf("/evidence/k/7/")>=0)
    // Local open pushes a canonical add; remote dismiss removes a card.
    root.sentTaskbar=[]
    sw.open("b","floor")
    verify(root.sentTaskbar.some(e => e.action==="add" && e.item && e.item.key==="b"))
    root.syncedTaskbar={revision:2, items:[
      {kind:"evidence", key:"evidence:7:telegram/chat.jsonl", line:7, path:"telegram/chat.jsonl", name:"Janessa"},
      {kind:"task", key:"b", source:"floor"}
    ]}
    wait(180)
    compare(sw.cards.length, 2)
    compare(sw.cards[0].key, "evidence:7:telegram/chat.jsonl")
    compare(sw.cards[1].key, "b")
    compare(sw.current.key, "b", "local open card stays raised")
    root.syncedTaskbar=null
    sw.destroy()
  }
  function test_lazyLoadingAndEviction() {
    root.stored=""
    root.syncedTaskbar=null
    root.agendaBoard={tasks:{
      a:{key:"a",state:"TODO",title:"Alpha task",project:"June",file:"example.org",path:[]},
      b:{key:"b",state:"WORK",title:"Beta task",project:"June",file:"example.org",path:[]},
      c:{key:"c",state:"LOOK",title:"Gamma task",project:"June",file:"example.org",path:[]},
      d:{key:"d",state:"HOLD",title:"Delta task",project:"June",file:"example.org",path:[]},
      e:{key:"e",state:"AUTO",title:"Epsilon task",project:"June",file:"example.org",path:[]}
    }}
    const lw=restart.createObject(root)
    try {
      // Synced minimized cards do not instantiate TaskDetail or MediaSheet until raised.
      root.syncedTaskbar={revision:10, items:[
        {kind:"task", key:"a", source:"desk"},
        {kind:"task", key:"b", source:"floor"},
        {kind:"media", key:"media:bot:/tmp/clip.mp4", mediaKind:"video", host:"bot", path:"/tmp/clip.mp4", name:"clip.mp4"},
        {kind:"media", key:"media:bot:/tmp/pic.png", mediaKind:"picture", host:"bot", path:"/tmp/pic.png", name:"pic.png"}
      ]}
      tryVerify(() => lw.cards.length===4)
      compare(lw.cards[0].page, null, "minimized task stays unloaded")
      compare(lw.cards[1].page, null, "second minimized task stays unloaded")
      compare(lw.cards[2].page, null, "minimized video stays unloaded")
      compare(lw.cards[3].page, null, "minimized picture stays unloaded")
      compare(lw.cards[0].taskTitle, "Alpha task")
      compare(lw.cards[0].taskState, "TODO")
      compare(lw.cards[2].taskTitle, "clip.mp4")
      compare(lw.cards[2].mediaKind, "video")

      // Raising loads synchronously; minimizing a media card unloads it right away.
      lw.raise(lw.cards[3])
      verify(lw.cards[3].page !== null)
      lw.minimize(lw.cards[3], false)
      compare(lw.cards[3].page, null, "minimized media card unloads")

      // Open and minimize 5 task cards: warm LRU caps minimized loaded sheets at maxWarmMinimized (3).
      const opened = ["a", "b", "c", "d", "e"].map(k => lw.open(k, "desk"))
      opened[0].page.view = "dialog"
      opened[0].page.folded = true
      for (const c of opened) lw.minimize(c, false)
      const loadedCount = lw.cards.filter(c => !c.isMedia && c.page !== null).length
      compare(loadedCount, 3, "only 3 most recently used minimized task cards stay warm")
      compare(opened[0].page, null, "oldest minimized task card was evicted")

      // Re-raising an evicted card restores its saved view and folded state.
      lw.raise(opened[0])
      verify(opened[0].page !== null)
      compare(opened[0].page.view, "dialog")
      verify(opened[0].page.folded)

      // Deactivating the workspace (hidden overlay/window) unloads all warm sheets.
      lw.active = false
      verify(lw.cards.every(c => c.page === null), "inactive workspace unloads all bodies")
      lw.active = true
    } finally {
      root.syncedTaskbar=null
      lw.destroy()
    }
  }
 }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.match(output, /Totals: 20 passed, 0 failed/);
	assert.doesNotMatch(output, /TypeError|ReferenceError|Binding loop/);
});

test("Qt offers Quote under a selection in an agent's words and hands over the words selected", { skip: !qml, timeout: 30000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-quote-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui", "shared"), { recursive: true });
	for (const file of ["SelectableWords.qml", "PressTab.qml", "Inked.qml", "Words.qml", "board.mjs"]) await copyFile(new URL(`../desktop/${file}`, import.meta.url), join(dir, "ui", file));
	for (const file of ["harnesses.mjs", "task-states.mjs", "harnesses.json", "task-states.json"]) await copyFile(new URL(`../shared/${file}`, import.meta.url), join(dir, "ui", "shared", file));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	await writeFile(join(dir, "tst_quote.qml"), `
import QtQuick
import QtTest
import "ui"
import "ui/board.mjs" as Board
Item {
  id: root
  width: 400; height: 300
  property string quoted: ""
  SelectableWords { id: agent; width: 380; markdown: true; quotable: true; source: "Use the cache.\\n\\nThen retry."; onQuote: text => root.quoted = Board.quoteReply("", text) }
  SelectableWords { id: mine; y: 150; width: 380; source: "My own words." }
  TestCase {
    name: "Quote"
    when: windowShown
    function test_quote() {
      const tab = findChild(agent, "quoteSelection");
      verify(!tab.visible, "no selection, no Quote");
      agent.selectAll();
      tryVerify(() => tab.visible);
      tab.clicked();
      compare(JSON.stringify(root.quoted), JSON.stringify("> Use the cache.\\n> Then retry.\\n\\n"), "rendered paragraphs come one to a line");
      verify(!tab.visible, "the selection goes once quoted");
      mine.selectAll();
      verify(!findChild(mine, "quoteSelection").visible, "your own words offer no Quote");
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.doesNotMatch(output, /TypeError|ReferenceError|Binding loop/);
});

test("Qt snoozes a need from its card on the floor", { skip: !qml, timeout: 30000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-card-snooze-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui", "shared"), { recursive: true });
	const desktop = new URL("../desktop/", import.meta.url);
	for (const file of await readdir(desktop)) if (/\.(qml|mjs)$/.test(file) && file !== "Theme.qml") await copyFile(new URL(file, desktop), join(dir, "ui", file));
	for (const file of ["harnesses.mjs", "harnesses.json", "task-states.mjs"]) await copyFile(new URL(`../shared/${file}`, import.meta.url), join(dir, "ui", "shared", file));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	const need = { level: 2, kind: "review", task: "id:quote", title: "Quote part of an agent's reply", name: "claude", harness: "claude", line: "Quote is in.", label: "READY FOR YOUR REVIEW", where: "kit · LOOK", link: "" };
	await writeFile(join(dir, "tst_card_snooze.qml"), `
import QtQuick
import QtTest
import "ui"
import "ui/board.mjs" as Board
Item {
  id: root
  width: 368; height: 640
  property var snoozed: []
  AgentsBoard {
    id: board; anchors.fill: parent; loaded: true; mode: "activity"; canSnooze: true
    view: ({ summary: "", needs: [${JSON.stringify(need)}], working: [], idle: [], snoozed: [], queued: [], reviewing: [], recent: [], down: [], hosts: [], roster: [], clankerLeaderboard: [], clankerHasStats: false, clankerHosts: [] })
    onSnooze: (task, until) => root.snoozed = [task, until]
  }
  function tab(item, text) {
    if (item.visible === false) return null;
    if (item.text === text && item.clicked !== undefined) return item;
    for (let i = 0; i < item.children.length; i++) { const t = root.tab(item.children[i], text); if (t) return t; }
    return null;
  }
  function words(item, text) {
    if (item.visible === false) return null;
    if (item.text === text) return item;
    for (let i = 0; i < item.children.length; i++) { const t = root.words(item.children[i], text); if (t) return t; }
    return null;
  }
  TestCase {
    name: "CardSnooze"
    when: windowShown
    function test_choice_snoozes() {
      tryVerify(() => root.tab(board, "Snooze") !== null);
      mouseClick(root.tab(board, "Snooze"));
      const choice = Board.snoozeChoices(Date.now())[0];
      tryVerify(() => root.words(board, choice.label) !== null);
      wait(50); // the column places its rows on the next polish
      mouseClick(root.words(board, choice.label));
      compare(root.snoozed, ["id:quote", choice.until]);
      tryVerify(() => root.tab(board, "Snooze") !== null, 2000, "the card's buttons come back");
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.doesNotMatch(output, /TypeError|ReferenceError|Binding loop/);
});

test("Qt's Scheduled picker snoozes from its list of times, or wakes a sleeping task", { skip: !qml, timeout: 30000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-picker-snooze-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui", "shared"), { recursive: true });
	const desktop = new URL("../desktop/", import.meta.url);
	for (const file of await readdir(desktop)) if (/\.(qml|mjs)$/.test(file) && file !== "Theme.qml") await copyFile(new URL(file, desktop), join(dir, "ui", file));
	for (const file of ["harnesses.mjs", "harnesses.json", "task-states.mjs"]) await copyFile(new URL(`../shared/${file}`, import.meta.url), join(dir, "ui", "shared", file));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	await writeFile(join(dir, "tst_picker_snooze.qml"), `
import QtQuick
import QtTest
import "ui"
Item {
  id: root
  width: 340; height: 700
  property var got: []
  WhenPicker {
    id: picker; width: 320; today: "2026-12-19"; title: "Snooze until"; setLabel: "Snooze"
    snoozes: [{ label: "3 hours", until: "2026-12-19 08:50" }, { label: "tomorrow 9:00", until: "2026-12-20 09:00" }]
    onSnoozed: until => root.got = ["snoozed", until]
    onWoken: root.got = ["woken"]
  }
  function find(item, text) {
    if (item.visible === false) return null;
    if (item.text === text) return item;
    for (let i = 0; i < item.children.length; i++) { const f = root.find(item.children[i], text); if (f) return f; }
    return null;
  }
  TestCase {
    name: "PickerSnooze"
    when: windowShown
    function test_rows() {
      verify(root.find(picker, "3 hours") !== null);
      verify(root.find(picker, "08:50") !== null, "each row says when it comes back");
      verify(root.find(picker, "tomorrow") !== null, "its time is on the right, not in its name");
      mouseClick(root.find(picker, "tomorrow"));
      compare(root.got, ["snoozed", "2026-12-20 09:00"]);
      picker.wakes = "Mon 09:00";
      tryVerify(() => root.find(picker, "Wake now") !== null);
      verify(root.find(picker, "3 hours") === null, "asleep, it offers only Wake");
      mouseClick(root.find(picker, "Wake now"));
      compare(root.got, ["woken"]);
      picker.wakes = ""; picker.snoozes = [];
      tryVerify(() => root.find(picker, "or another time") === null, 2000, "a plain Scheduled shows no snooze");
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.doesNotMatch(output, /TypeError|ReferenceError|Binding loop/);
});

test("Qt: June's menu has the look over her pages, by keys or clicks, and only a page puts it away", { skip: !qml, timeout: 30000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-look-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui", "shared"), { recursive: true });
	for (const file of ["harnesses.mjs", "harnesses.json"]) await copyFile(new URL(`../shared/${file}`, import.meta.url), join(dir, "ui", "shared", file));
	for (const file of ["LookMenu.qml", "HistoryMenu.qml", "SectionBar.qml", "Badge.qml", "Words.qml", "Glide.qml", "scroll.mjs"]) await copyFile(new URL(`../desktop/${file}`, import.meta.url), join(dir, "ui", file));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	await writeFile(join(dir, "tst_look.qml"), `
import QtQuick
import QtTest
import "ui"
Item {
  id: root
  width: 400; height: 500
  property string scheme: "system"
  property int flips: 0
  property int page: -1
  Item {
    id: button
    x: 20; y: 440; width: 40; height: 40
    HistoryMenu {
      id: menu
      menuWidth: 236
      entries: [{ index: 1, title: "plans", detail: "" }, { index: 0, title: "chat", detail: "" }]
      onChosen: i => root.page = i
      top: Component { LookMenu { scheme: root.scheme; onAppear: to => root.scheme = to; onConsoled: root.flips += 1 } }
    }
  }
  TestCase {
    name: "Look"
    when: windowShown
    function test_look() {
      menu.open();
      tryCompare(menu, "opened", true);
      compare(menu.raised, false, "it starts on the page nearest the button");
      keyClick(Qt.Key_Up); keyClick(Qt.Key_Up);
      compare(menu.over.at, 1, "over the first page is the console style");
      keyClick(Qt.Key_Return);
      compare(root.flips, 1);
      keyClick(Qt.Key_K);
      compare(menu.over.at, 0);
      keyClick(Qt.Key_Right);
      compare(root.scheme, "light");
      keyClick(Qt.Key_L);
      compare(root.scheme, "dark");
      keyClick(Qt.Key_Left);
      compare(root.scheme, "light");
      compare(menu.opened, true, "the look leaves it open");
      keyClick(Qt.Key_Down); keyClick(Qt.Key_Down);
      compare(menu.raised, false, "and down again to the pages");
      keyClick(Qt.Key_Return);
      compare(root.page, 1);
      tryCompare(menu, "opened", false);
      menu.open(); tryCompare(menu, "opened", true);
      keyClick(Qt.Key_Up); keyClick(Qt.Key_Up); keyClick(Qt.Key_Escape);
      tryCompare(menu, "opened", false);
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.doesNotMatch(output, /TypeError|ReferenceError|Binding loop/);
});

test("Qt recalls earlier replies with Up in an empty reply box and Down back to empty", { skip: !qml, timeout: 30000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-recall-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui", "shared"), { recursive: true });
	for (const file of ["Composer.qml", "sounds.mjs", "TerminalCompose.qml", "AttachMenu.qml", "HistoryMenu.qml", "Words.qml", "Glide.qml", "scroll.mjs", "SuggestionStrip.qml", "OfferStack.qml", "PromptPencil.qml", "MicRow.qml", "StageGlyph.qml", "keys.mjs", "flags.mjs"]) await copyFile(new URL(`../desktop/${file}`, import.meta.url), join(dir, "ui", file));
	for (const file of ["harnesses.mjs", "harnesses.json"]) await copyFile(new URL(`../shared/${file}`, import.meta.url), join(dir, "ui", "shared", file));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	await writeFile(join(dir, "tst_recall.qml"), `
import QtQuick
import QtTest
import "ui"
Item {
  id: root
  width: 500; height: 200
  property int sends: 0
  Composer { id: bar; width: 480; canAttach: false; history: ["newest", "older\\ntwo lines"]; send: (text) => { root.sends += 1; return true; } }
  TerminalCompose { id: term; y: 100; width: 480; canSend: true; history: ["to the agent", "before that"]; send: words => { root.sends += 1; return true; } }
  TestCase {
    name: "Recall"
    when: windowShown
    function test_recall() {
      bar.focusInput();
      keyClick(Qt.Key_Up);
      compare(bar.text, "newest");
      keyClick(Qt.Key_Up);
      compare(bar.text, "older\\ntwo lines");
      keyClick(Qt.Key_Up);
      compare(bar.text, "older\\ntwo lines", "nothing older: Up moved the cursor to its first line");
      keyClick(Qt.Key_Down);
      compare(bar.text, "older\\ntwo lines", "Down within it moves the cursor first");
      keyClick(Qt.Key_Down);
      compare(bar.text, "newest");
      keyClick(Qt.Key_Down);
      compare(bar.text, "", "past the newest, empty again");
      keyClick(Qt.Key_Up);
      keyClick(Qt.Key_X);
      compare(bar.text, "newestx");
      keyClick(Qt.Key_Up);
      compare(bar.text, "newestx", "an edited recall stays");
      bar.clear();
      bar.history = [];
      keyClick(Qt.Key_Up);
      compare(bar.text, "", "no history, nothing");
    }
    function test_terminal_recall() {
      term.focusInput();
      keyClick(Qt.Key_Up);
      compare(term.text, "to the agent");
      keyClick(Qt.Key_Up);
      compare(term.text, "before that");
      keyClick(Qt.Key_Down);
      compare(term.text, "to the agent");
      keyClick(Qt.Key_Return);
      compare(term.text, "", "sent and cleared");
      keyClick(Qt.Key_Up);
      compare(term.text, "to the agent", "after a send, Up starts from the newest again");
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.doesNotMatch(output, /TypeError|ReferenceError|Binding loop/);
});

test("Qt offers a suggestion over an empty reply box: its arrow or Ctrl+Enter sends it, its words or Right edit it, typing or ✕ sets it aside", { skip: !qml, timeout: 30000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-suggest-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui", "shared"), { recursive: true });
	for (const file of ["Composer.qml", "sounds.mjs", "TerminalCompose.qml", "AttachMenu.qml", "HistoryMenu.qml", "Words.qml", "Glide.qml", "scroll.mjs", "SuggestionStrip.qml", "OfferStack.qml", "PromptPencil.qml", "Prompts.qml", "MicRow.qml", "StageGlyph.qml", "keys.mjs", "flags.mjs"]) await copyFile(new URL(`../desktop/${file}`, import.meta.url), join(dir, "ui", file));
	for (const file of ["harnesses.mjs", "harnesses.json"]) await copyFile(new URL(`../shared/${file}`, import.meta.url), join(dir, "ui", "shared", file));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	await writeFile(join(dir, "tst_suggest.qml"), `
import QtQuick
import QtTest
import "ui"
Item {
  id: root
  width: 500; height: 300
  property var sent: []
  Composer { id: bar; width: 480; canAttach: false; send: (text) => { root.sent = root.sent.concat([text]); return true; } }
  property var asked: []
  property var marks: []
  property string newest: "1"
  Prompts { id: prompts; able: true; about: root.newest + root.marks.length; flags: root.marks; offered: ["go on"]; send: (r, done) => { root.asked = root.asked.concat([r]); root.done = done; return true; } }
  Prompts { id: toAgent; able: true; about: "t1"; to: ({ host: "kit", terminal: "t1" }); send: (r, done) => { root.asked = root.asked.concat([r]); root.done = done; return true; } }
  property var done: null
  SignalSpy { id: failures; target: prompts; signalName: "failed" }
  QtObject {
    id: ear
    property bool able: true
    property var owner: null
    property string stage: ""
    property bool edit: false
    property var levels: [0.2, 0.7]
    property int seconds: 3
    property string notice: ""
    property var noticeFor: null
    property string asked: ""
    signal heard(var owner, string words, bool edit)
    function start(bar) { owner = bar; stage = "recording"; asked = "start"; }
    function finish(toEdit) { edit = toEdit; stage = "working"; asked = toEdit ? "edit" : "send"; }
    function cancel() { owner = null; stage = ""; asked = "cancel"; }
    function leaves(bar) { if (owner === bar) cancel(); }
    function say(words) { const bar = owner; owner = null; stage = ""; heard(bar, words, edit); }
  }
  TerminalCompose { id: term; y: 150; width: 480; canSend: true; send: words => { root.sent = root.sent.concat(["term:" + words]); return true; } }
  function find(item, name) {
    if (item.objectName === name && item.visible) return item;
    for (let i = 0; i < item.children.length; i++) { const f = root.find(item.children[i], name); if (f) return f; }
    return null;
  }
  TestCase {
    name: "Suggest"
    when: windowShown
    function init() { root.sent = []; bar.clear(); bar.putAway = ""; bar.suggestion = ""; bar.suggestions = []; term.clear(); term.putAway = ""; term.suggestion = ""; term.suggestions = []; }
    function test_none() {
      verify(root.find(bar, "suggestionStrip") === null, "no suggestion, no strip");
      const plain = bar.height;
      bar.suggestion = "yes, push it";
      tryVerify(() => root.find(bar, "suggestionStrip") !== null);
      verify(bar.height > plain, "the bar grows to hold it above the words");
      compare(bar.text, "", "the box stays empty");
    }
    function test_send_button() {
      bar.suggestion = "yes, push it";
      mouseClick(root.find(bar, "suggestionSend"));
      compare(root.sent, ["yes, push it"]);
      verify(root.find(bar, "suggestionStrip") === null, "sent: put away until the next turn");
    }
    function test_ctrl_enter() {
      bar.suggestion = "run the tests first";
      bar.focusInput();
      keyClick(Qt.Key_Return);
      compare(root.sent.filter(t => t !== "").length, 0, "plain Enter in the empty box never sends the suggestion");
      keyClick(Qt.Key_Return, Qt.ControlModifier);
      compare(root.sent.filter(t => t !== ""), ["run the tests first"]);
    }
    function test_edit() {
      bar.suggestion = "push it to main";
      mouseClick(root.find(bar, "suggestionEdit"));
      compare(bar.text, "push it to main", "its words put it in the box");
      verify(root.find(bar, "suggestionStrip") === null);
      keyClick(Qt.Key_Backspace);
      compare(bar.text, "push it to mai", "the cursor is at its end");
      bar.clear();
      bar.focusInput();
      keyClick(Qt.Key_Right);
      compare(bar.text, "push it to main", "Right in the empty box edits it too");
      compare(root.sent, []);
    }
    function test_ignore() {
      bar.suggestion = "push it";
      bar.focusInput();
      keyClick(Qt.Key_W);
      verify(root.find(bar, "suggestionStrip") === null, "typing sets it aside");
      keyClick(Qt.Key_Backspace);
      tryVerify(() => root.find(bar, "suggestionStrip") !== null, 2000, "emptied again, it comes back");
      mouseClick(root.find(bar, "suggestionDismiss"));
      verify(root.find(bar, "suggestionStrip") === null, "put away");
      bar.suggestion = "a new turn's";
      tryVerify(() => root.find(bar, "suggestionStrip") !== null, 2000, "the next turn's comes back");
      compare(root.sent, []);
    }
    function test_microphone() {
      verify(root.find(bar, "composerMic") === null, "no recogniser, no microphone");
      bar.ear = ear; term.ear = ear;
      const mic = root.find(bar, "composerMic");
      verify(mic !== null);
      mouseClick(mic);
      verify(ear.owner === bar && root.find(bar, "micRow") !== null && root.find(term, "micRow") === null, "it records for this bar only");
      mouseClick(root.find(bar, "micSend"));
      compare(ear.asked, "send");
      ear.say("hello there");
      compare(root.sent, ["hello there"]); compare(bar.text, "");
      mouseClick(root.find(term, "terminalSend"));
      verify(root.find(term, "micRow") !== null);
      keyClick(Qt.Key_Tab);
      compare(ear.asked, "edit");
      ear.say("run it again");
      compare(term.text, "run it again"); compare(root.sent.length, 1);
      mouseClick(root.find(term, "terminalSend"));
      compare(root.sent[1], "term:run it again", "with words it sends them");
      mouseClick(root.find(term, "terminalSend"));
      keyClick(Qt.Key_Escape);
      compare(ear.asked, "cancel"); verify(root.find(term, "micRow") === null);
      bar.ear = null; term.ear = null;
    }
    function test_terminal() {
      term.suggestion = "looks good, ship it";
      tryVerify(() => root.find(term, "suggestionStrip") !== null);
      term.focusInput();
      keyClick(Qt.Key_Right);
      compare(term.text, "looks good, ship it");
      term.clear();
      keyClick(Qt.Key_Return, Qt.ControlModifier);
      compare(root.sent, ["term:looks good, ship it"]);
      verify(root.find(term, "suggestionStrip") === null);
    }
    function test_prompts() {
      verify(root.find(bar, "composerPrompts") === null, "nobody to ask, no pencil");
      bar.prompts = prompts; bar.ear = ear;
      const pencil = root.find(bar, "composerPrompts"), mic = root.find(bar, "composerMic");
      verify(pencil !== null && pencil.x + pencil.width === mic.x, "beside the microphone");
      bar.text = "a"; verify(!pencil.visible, "only while the box is empty"); bar.clear();
      const plain = bar.height;
      mouseClick(pencil); mouseClick(pencil);
      compare(root.asked.length, 1, "one at a time");
      compare(root.asked[0], { not: ["go on"] });
      root.done({ type: "suggest", answers: [{ label: "a", text: "how did it go?" }, { label: "b", text: "start the next one" }] });
      tryVerify(() => root.find(bar, "offer1") !== null && bar.height > plain);
      keyClick(Qt.Key_G, Qt.ControlModifier);
      compare(root.asked[1].not, ["go on", "how did it go?", "start the next one"], "others");
      root.newest = "2";
      verify(root.find(bar, "offerStack") === null, "something was said");
      root.done({ type: "suggest", answers: [{ text: "late" }] });
      compare(prompts.texts, [], "an answer about before is dropped");
      root.marks = [{ id: "7", name: "June", at: "2026-12-29 23:43", text: "Close it?" }]; bar.flags = root.marks;
      mouseClick(root.find(bar, "composerPrompts"));
      compare(root.asked[2], { flags: [{ name: "June", at: "2026-12-29 23:43", text: "Close it?" }], not: ["go on"] });
      root.done({ type: "suggest", answers: [{ text: "close it" }, { text: "keep it" }] });
      tryVerify(() => root.find(bar, "offer1") !== null, 2000, "with what is marked");
      verify(root.find(bar, "offerStack").y >= bar.flagTray, "under its chip");
      keyClick(Qt.Key_2, Qt.ControlModifier);
      compare(root.sent, ["keep it"]);
      root.newest = "3";
      mouseClick(root.find(bar, "composerPrompts"));
      root.done({ type: "error", message: "no" });
      compare(failures.count, 1); verify(!prompts.asking);
      bar.flags = []; root.marks = []; bar.prompts = null; bar.ear = null;
    }
    function test_seek() {
      verify(root.find(bar, "composerSeek") === null, "nothing to search, no magnifier");
      let sought = 0;
      bar.seek = () => sought++; bar.prompts = prompts; bar.ear = ear;
      const glass = root.find(bar, "composerSeek"), pencil = root.find(bar, "composerPrompts");
      verify(glass !== null && glass.x + glass.width === pencil.x, "beside the pencil");
      mouseClick(glass);
      compare(sought, 1); compare(bar.text, "");
      bar.text = "a"; verify(!glass.visible, "only while the box is empty");
      bar.clear(); verify(glass.visible);
      mouseClick(root.find(bar, "composerMic")); verify(!glass.visible, "not over a recording");
      keyClick(Qt.Key_Escape); verify(glass.visible);
      bar.prompts = null; bar.ear = null; compare(glass.x + glass.width, bar.width - 5, "alone, at the end");
      bar.seek = null; verify(!glass.visible);
    }
    function test_prompts_to_an_agent() {
      root.asked = [];
      verify(root.find(term, "terminalPrompts") === null, "nobody to ask, no pencil");
      term.prompts = toAgent; term.ear = ear; term.suggestion = "go";
      const pencil = root.find(term, "terminalPrompts");
      verify(pencil !== null && pencil.x + pencil.width < root.find(term, "terminalSend").x, "beside the microphone");
      tryVerify(() => root.find(term, "suggestionStrip") !== null);
      mouseClick(pencil);
      compare(root.asked, [{ host: "kit", terminal: "t1" }], "for the session it is in");
      root.done({ type: "suggest", answers: [{ text: "commit it" }, { text: "add a test" }] });
      tryVerify(() => root.find(term, "offer1")?.y > 30, 2000, "in place of the one prepared");
      mouseClick(root.find(term, "offer1"));
      compare(root.sent, ["term:add a test"]);
      verify(root.find(term, "offerStack") === null && root.find(term, "suggestionStrip") === null, "answered: all gone");
      term.focusInput(); keyClick(Qt.Key_G, Qt.ControlModifier);
      compare(root.asked[1], { host: "kit", terminal: "t1", not: ["commit it", "add a test"] });
      root.done({ type: "suggest", answers: [{ text: "ship it" }] });
      tryVerify(() => root.find(term, "offer0")?.height > 30);
      mouseClick(root.find(term, "offerDismiss"));
      verify(root.find(term, "offerStack") === null, "put away");
      term.putAway = ""; root.asked = []; mouseClick(pencil); root.done({ type: "suggest", answers: [{ text: "one" }, { text: "two" }] });
      tryVerify(() => root.find(term, "offer1")?.y > 30);
      mouseClick(root.find(term, "offerDismiss"));
      verify(root.find(term, "offerStack") === null && root.find(term, "suggestionStrip") === null, "and the prepared one with them");
      term.text = "a"; verify(!pencil.visible, "only while the box is empty"); term.clear();
      term.prompts = null; term.ear = null;
    }
    function test_stack() {
      const plain = bar.height;
      bar.turn = "7"; bar.suggestions = ["yes, push it", "run the tests first", "leave it for now, I want to read the whole change myself before anything goes out to anybody else"]; bar.suggestion = bar.suggestions[0];
      tryVerify(() => root.find(bar, "offer2") !== null);
      verify(root.find(bar, "suggestionStrip") === null, "one or the other");
      tryVerify(() => bar.height > plain + 100, 2000, "the bar holds all three");
      verify(root.find(bar, "offer2").height > root.find(bar, "offer1").height, "a long one wraps");
      mouseClick(root.find(bar, "offer1"));
      compare(root.sent, ["run the tests first"]);
      verify(root.find(bar, "offerStack") === null, "answered: gone");
      compare(bar.height, plain);
      bar.turn = "9";
      tryVerify(() => root.find(bar, "offerStack") !== null, 2000, "another question's come back, the same words or not");
      mouseClick(root.find(bar, "offer0"), 30, 18, Qt.RightButton);
      compare(bar.text, "yes, push it", "to edit");
      bar.clear(); bar.focusInput();
      keyClick(Qt.Key_3);
      compare(bar.text, "3", "a digit alone is typed");
      keyClick(Qt.Key_Backspace);
      keyClick(Qt.Key_2, Qt.ControlModifier);
      compare(root.sent.length, 2);
      bar.turn = "10";
      mouseClick(root.find(bar, "offerDismiss"));
      verify(root.find(bar, "offerStack") === null, "put away");
      bar.suggestions = [];
      term.suggestions = ["go", "stop"]; term.suggestion = "go";
      tryVerify(() => root.find(term, "offer1")?.y > 30);
      mouseClick(root.find(term, "offer1"));
      compare(root.sent[2], "term:stop");
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.doesNotMatch(output, /TypeError|ReferenceError|Binding loop/);
});

test("Qt's desk drills into a project, creates a new task via +, assigns a clanker as AUTO, and opens the new task sheet", { skip: !qml, timeout: 30000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-create-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui", "shared"), { recursive: true });
	const qmlFiles = [
		"ProjectsBoard.qml", "TaskCreate.qml", "WhenPicker.qml", "SnoozeList.qml", "FindField.qml", "BarSwipe.qml",
		"SectionBar.qml", "SectionRule.qml", "Pad.qml", "PadRow.qml", "Words.qml", "StateKey.qml", "Badge.qml",
		"Sheet.qml", "Grabber.qml", "Inked.qml", "Band.qml", "Perforation.qml", "RuledField.qml", "FieldRow.qml", "PressTab.qml",
		"Stamp.qml", "Clanker.qml", "Glide.qml", "ScrubBar.qml", "Screentone.qml", "TaskHit.qml",
		"board.mjs", "keys.mjs", "clankers.mjs", "heading.mjs", "console.mjs", "scroll.mjs",
	];
	for (const file of qmlFiles) await copyFile(new URL(`../desktop/${file}`, import.meta.url), join(dir, "ui", file));
	for (const file of ["harnesses.mjs", "harnesses.json", "task-states.mjs", "task-states.json"]) {
		await copyFile(new URL(`../shared/${file}`, import.meta.url), join(dir, "ui", "shared", file));
	}
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	await writeFile(join(dir, "tst_create.qml"), `
import QtQuick
import QtTest
import "ui"
Item {
  id: root
  width: 440; height: 760
  property var createdSpec: null
  property var openedTasks: []
  property var openedLinks: []
  property var mockWorkspace: QtObject {
    function open(key, source) { root.openedTasks = root.openedTasks.concat([{ key: key, source: source }]); }
    function forSource(s) { return null; }
  }
  ProjectsBoard {
    id: desk
    anchors.fill: parent
    loaded: true
    canCreate: true
    workspace: root.mockWorkspace
    mode: "projects"
    agenda: ({
      today: "2026-12-20",
      overdue: [],
      days: [{ date: "2026-12-20", entries: [] }],
      tasks: {
        "id:1": { key: "id:1", id: "1", file: "projects/june/june.org", line: 10, level: 1, title: "Existing task", state: "TODO", tags: [], path: [], project: "June", sessions: [] }
      },
      counts: { TODO: 1 },
      projects: [{ file: "projects/june/june.org", title: "June", area: "projects", counts: { TODO: 1 }, changed: 200 }],
      files: [
        { file: "projects/june/june.org", title: "June", area: "projects", changed: 200 },
        { file: "todo.org", title: "Todo", area: "todo", changed: 100 }
      ]
    })
    agents: ({ dispatch: { hosts: ["kit", "cog"], host: "kit", agents: ["pi", "claude"] }, workers: [] })
    roster: [{ slug: "pax", name: "Pax", host: "cog", harness: "claude", clanker: "claude", problems: [] }]
    onCreateTask: spec => {
      root.createdSpec = spec;
      desk.createNotice = { text: "", busy: false, seq: desk.createNotice.seq + 1, key: "id:new-1" };
    }
    onOpen: link => { root.openedLinks = root.openedLinks.concat([link]); }
  }
  TestCase {
    name: "DeskCreate"
    when: windowShown
    function test_project_drilldown_and_create() {
      // Drill into June project instead of jumping straight to Editor.
      desk.show(desk.view.sections[0].rows[0]);
      wait(20);
      compare(desk.pickProject, "projects/june/june.org");
      compare(desk.view.project.title, "June");
      compare(desk.view.sections[0].rows[0].title, "Existing task");
      compare(root.openedLinks.length, 0);

      // Click Editor button inside project header.
      const editorBtn = findChild(desk, "deskProjectEditor");
      verify(editorBtn !== null && editorBtn.visible);
      mouseClick(editorBtn, editorBtn.width / 2, editorBtn.height / 2);
      compare(root.openedLinks[0], "file:~/org/projects/june/june.org");

      // Click + button on the Desk's bottom bar: prefills current project.
      const addBtn = findChild(desk, "deskNewTaskButton");
      verify(addBtn !== null && addBtn.visible);
      mouseClick(addBtn, addBtn.width / 2, addBtn.height / 2);
      wait(260);
      verify(desk.creatingTask);
      const sheet = findChild(desk, "deskCreateSheet");
      verify(sheet.open);

      // Set title and assign Pax -> implies AUTO on cog.
      const titleField = findChild(desk, "createTitleField");
      titleField.text = "Manual task";
      titleField.edited("Manual task");
      const assignRow = findChild(desk, "createAssignRow");
      mouseClick(assignRow, assignRow.width / 2, assignRow.height / 2);
      wait(20);
      const paxBtn = findChild(desk, "createAssign_pax");
      verify(paxBtn !== null && paxBtn.visible);
      mouseClick(paxBtn, paxBtn.width / 2, paxBtn.height / 2);
      wait(20);

      const submitBtn = findChild(desk, "createSubmit");
      verify(submitBtn.enabled);
      mouseClick(submitBtn, submitBtn.width / 2, submitBtn.height / 2);
      compare(root.createdSpec.file, "projects/june/june.org");
      compare(root.createdSpec.title, "Manual task");
      compare(root.createdSpec.state, "AUTO");
      compare(root.createdSpec.agent, "pax");
      compare(root.createdSpec.host, "cog");
      verify(!desk.creatingTask, "sheet closes on create");
      compare(root.openedTasks.length, 1);
      compare(root.openedTasks[0].key, "id:new-1", "opens new task sheet immediately");

      // Unrelated agents updates (e.g. host CPU/tail churn) do not churn deskAgents.
      const beforeAgents = desk.deskAgents;
      desk.agents = { dispatch: { hosts: ["kit"], host: "kit", agents: ["pi"] }, workers: [{ taskKey: "id:1", agent: "pi", status: "idle", tail: ["changed"] }] };
      compare(desk.deskAgents, beforeAgents, "idle/tail-only agents poll keeps deskAgents stable");
      desk.agents = { dispatch: { hosts: ["kit"], host: "kit", agents: ["pi"] }, workers: [{ taskKey: "id:1", agent: "pi", status: "working" }] };
      verify(desk.deskAgents !== beforeAgents, "working task change updates deskAgents");

      // Inactive board clears view sections and navItems.
      desk.active = false;
      compare(desk.view.sections.length, 0);
      compare(desk.navItems.length, 0);
      desk.active = true;
    }
  }
}
`);
	const child = spawn(join(dirname(qml), "qmltestrunner"), ["-input", dir], { env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_QUICK_CONTROLS_STYLE: "Basic", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	const closed = once(child, "close");
	t.after(() => child.kill());
	const [code] = await closed;
	assert.equal(code, 0, output);
	assert.doesNotMatch(output, /TypeError|ReferenceError|Binding loop/);
});

test("the desktop's speech helper is told when to listen, and outlives focus only to keep a loaded voice", { skip: !process.env.JUNE_TEST_QS, timeout: 20000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-speech-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "desktop"));
	await mkdir(join(dir, "src"));
	await copyFile(new URL("../desktop/Speech.qml", import.meta.url), join(dir, "desktop", "Speech.qml"));
	// Stands in for the helper: reports the voice it is told to use, and says what it hears from the desktop.
	await writeFile(join(dir, "src", "listen.ts"), `
let engine = "kit", stopped = 0;
const say = () => console.log(JSON.stringify({ state: { engine, pid: process.pid, stopped, version: "v" } }));
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
	const m = JSON.parse(line);
	if (m.listening === false) stopped++;
	if (m.action) engine = m.action;
	if (m.reply) console.log(JSON.stringify({ req: { op: "heard" } }));
	if (m.listening !== false) say();
});`);
	await writeFile(join(dir, "desktop", "shell.qml"), `
import QtQuick
import Quickshell
ShellRoot {
  id: root
  property bool focus: true
  property int at: 0
  property int first: 0
  property int ticks: 0
  property var sent: []
  function step(ok, then) { if (!ok) return; at += 1; ticks = 0; then(); }
  Speech {
    id: speech
    listening: root.focus
    items: []
    link: QtObject { property bool linked: true; function rid() { return "r"; } function send(r) { root.sent.push(r.mode ?? r.op); } }
  }
  Component.onCompleted: speech.receive({ type: "hello", features: ["speech"] })
  Timer {
    interval: 20; running: true; repeat: true
    onTriggered: {
      const s = speech.status;
      if (++root.ticks > 200) { console.log("TIMED_OUT " + root.at + JSON.stringify(s)); Qt.quit(); }
      // Kit's voice holds nothing, so its helper ends with focus.
      if (root.at === 0) root.step(s.pid, () => { root.first = s.pid; root.focus = false; });
      else if (root.at === 1) root.step(root.ticks > 20, () => { root.focus = true; });
      else if (root.at === 2) root.step(s.pid && s.pid !== root.first, () => { root.first = s.pid; speech.act("pocket"); });
      else if (root.at === 3) root.step(s.engine === "pocket", () => { root.sent = []; root.focus = false; speech.receive({ type: "speech", state: "text" }); speech.act("play", "1"); });
      else if (root.at === 4) root.step(root.ticks > 20, () => {
        console.log("AWAY " + JSON.stringify([speech.status, root.sent]));
        root.focus = true;
      });
      else if (root.at === 5) root.step(s.pid, () => { console.log("BACK " + (s.pid === root.first) + " " + s.engine + " " + s.stopped + " " + JSON.stringify(root.sent)); Qt.quit(); });
    }
  }
}
`);
	const child = spawn(process.env.JUNE_TEST_QS, ["-p", join(dir, "desktop", "shell.qml")], { env: { ...process.env, XDG_RUNTIME_DIR: dir, WAYLAND_DISPLAY: "", QS_DISABLE_CRASH_HANDLER: "1", QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", QT_STYLE_OVERRIDE: "", QT_QPA_PLATFORMTHEME: "", QT_FORCE_STDERR_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
	t.after(() => child.kill());
	const [code] = await once(child, "close");
	assert.equal(code, 0, output);
	assert.doesNotMatch(output, /TIMED_OUT|TypeError|ReferenceError/, output);
	assert.match(output, /AWAY \[\{\},\["quiet"\]\]/, "without focus nothing is shown, passed on or played, and the daemon is told");
	assert.match(output, /BACK true pocket 1 \["quiet"\]/, "the same helper, stopped once, with nothing replayed");
});
