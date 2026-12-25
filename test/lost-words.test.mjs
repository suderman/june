// Words typed in the desktop client that a dropped link, a cancel or a board refresh once threw away.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const qml = process.env.JUNE_TEST_QML;

test("Qt keeps an offline reply, an identity file's own words, and a card being edited while the board refreshes", { skip: !qml, timeout: 60000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-lost-words-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui", "shared"), { recursive: true });
	const desktop = process.env.JUNE_TEST_DESKTOP ? new URL(`file://${process.env.JUNE_TEST_DESKTOP}/`) : new URL("../desktop/", import.meta.url);
	for (const file of await readdir(desktop)) if (/\.(qml|mjs)$/.test(file) && file !== "Theme.qml") await copyFile(new URL(file, desktop), join(dir, "ui", file));
	for (const file of ["harnesses.mjs", "task-states.mjs"]) await copyFile(new URL(`../shared/${file}`, import.meta.url), join(dir, "ui", "shared", file));
	const theme = (await readFile(new URL("Theme.qml", desktop), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	await writeFile(join(dir, "tst_words.qml"), `
import QtQuick
import QtTest
import "ui"
Item {
  id: root
  width: 700; height: 900
  QtObject { id: threads; property bool linked: false }
  TaskDetail {
    id: page
    anchors.fill: parent
    detail: ({ key: "a", state: "LOOK", title: "Pick a venue", file: "example.org", path: [] })
    threads: threads
    onEdit: change => { root.sent += 1; page.notice = "needs a connection"; }
  }
  property int sent: 0
  QtObject {
    id: shell
    property bool linked: true
    property bool pageOpen: true
    property string pageTab: "settings"
    property var pageTabs: []
    property var junePage: ({ files: [{ name: "SOUL", label: "SOUL", note: "", editable: true }, { name: "MEMORY", label: "MEMORY", note: "", editable: true }] })
    property var identity: ({ name: "", text: "", notice: "", busy: false })
    function closeIdentity() { identity = { name: "", text: "", notice: "", busy: false }; }
  }
  JuneSheet { id: sheet; anchors.fill: parent; shell: shell }
  ClankerDetail { id: clanker; anchors.fill: parent; card: ({ slug: "pax", name: "Pax", host: "kit" }) }
  TestCase {
    name: "Words"; when: windowShown
    function test_offline_reply() {
      page.quoteIntoReply("the lake house");
      const typed = page.keptDraft("a");
      verify(typed.indexOf("the lake house") >= 0, "typed: " + typed);
      page.sendReply();
      page.sendReply();
      compare(page.keptDraft("a"), typed);
      compare(page.sayNote, "needs a connection");
      threads.linked = true;
      page.sendReply();
      compare(root.sent, 1);
    }
    function test_identity() {
      const text = findChild(sheet, "identityText") ?? fail("no identity text");
      shell.identity = { name: "SOUL", text: "her soul", notice: "", busy: false };
      compare(text.text, "her soul");
      sheet.editing = true;
      text.text = "half an edit";
      text.text = sheet.file.text;
      sheet.editing = false;
      shell.identity = { name: "MEMORY", text: "her memory", notice: "", busy: false };
      compare(text.text, "her memory");
      sheet.editing = true;
      text.text = "a careful edit";
      shell.identity = Object.assign({}, shell.identity, { busy: true });
      shell.identity = Object.assign({}, shell.identity, { busy: false, notice: "changed since you opened it" });
      compare(text.text, "a careful edit");
      verify(sheet.editing);
      shell.identity = { name: "MEMORY", text: "a careful edit", notice: "saved", busy: false };
      verify(!sheet.editing);
    }
    function test_card() {
      clanker.editing = true;
      clanker.card = { slug: "pax", name: "Pax", host: "kit" };
      verify(clanker.editing, "the same clanker, read again");
      clanker.card = { slug: "ada", name: "Ada", host: "kit" };
      verify(!clanker.editing, "another clanker");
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
});
