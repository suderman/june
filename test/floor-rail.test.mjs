import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const qml = process.env.JUNE_TEST_QML;

test("Floor keeps each clanker through refreshes, interrupted flights and new pick targets", { skip: !qml }, async t => {
	const dir = await mkdtemp(join(tmpdir(), "june-patrol-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "ui", "shared"), { recursive: true });
	for (const file of ["FloorRail.qml", "Clanker.qml", "Badge.qml", "Dozing.qml", "Words.qml", "board.mjs", "clankers.mjs", "shared/harnesses.mjs", "shared/task-states.mjs"])
		await copyFile(new URL("../desktop/" + file, import.meta.url), join(dir, "ui", file));
	const theme = (await readFile(new URL("../desktop/Theme.qml", import.meta.url), "utf8")).replace("import Quickshell\n", "").replace("Singleton {", "QtObject {");
	await writeFile(join(dir, "ui", "Theme.qml"), theme);
	await writeFile(join(dir, "ui", "qmldir"), "singleton Theme 1.0 Theme.qml\n");
	await writeFile(join(dir, "tst_patrol.qml"), `
import QtQuick
import QtTest
import "ui"

Item {
  width: 368; height: 80
  FloorRail { id: rail; width: parent.width; moving: true; onPicked: h => probe.pick = h.key }
  TestCase {
    id: probe
    name: "Patrol"
    when: windowShown
    property string pick: ""
    function show(move, walk, rest) {
      function group(ids, mood) {
        return ids.split("").map(id => ({figure: id, key: mood + id, mood: mood, name: "Twin", harness: "pi"}))
      }
      rail.heads = { move: group(move, "alert"), walk: group(walk, "work"), rest: group(rest, "rest") }
      wait(25)
    }
    function test_patrol() {
      show("", "", "a")
      const a = rail.figures[0]
      const home = a.x
      show("", "ab", "")
      tryVerify(() => a.flying && a.x < home - 25)
      const progress = a.progress
      show("", "ab", "")
      verify(a.progress >= progress)
      tryVerify(() => !a.flying)
      verify(a.x < rail.figures[1].x)
      const lane = a.x
      show("", "b", "a")
      tryVerify(() => a.flying && a.x > lane + 40)
      const midway = a.x
      show("a", "b", "")
      compare(rail.figures[0], a)
      verify(a.flying && Math.abs(a.x - midway) < 30)
      tryVerify(() => !a.flying)
      verify(a.x < lane)
      mouseClick(a, 20, 20)
      compare(pick, "alerta")
      rail.moving = false
      show("", "", "a")
      compare(a.x, home)
      verify(!a.flying)
    }
  }
}`);
	const result = execFileSync(join(dirname(qml), "qmltestrunner"), ["-input", dir], {
		env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software" }, timeout: 15000, encoding: "utf8",
	});
	assert.doesNotMatch(result, /TypeError|ReferenceError|Binding loop/);
});
