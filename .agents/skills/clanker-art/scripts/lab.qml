import QtQuick
import Quickshell
import Quickshell.Io
import "clankers.mjs" as Clankers
import "clanker-acts.mjs" as Acts
ShellRoot {
  id: root
  property real t: 0
  property var sets: null
  property var acts: Quickshell.env("LAB_PAGE").split(",")
  FileView { path: Quickshell.env("LAB_MANIFEST"); onLoaded: root.sets = Clankers.mergeClankers([Clankers.readClankers(JSON.parse(text()), "file://" + Quickshell.env("LAB_ART") + "/")]) }
  FloatingWindow {
    implicitWidth: 1600; implicitHeight: 900; color: "#3a3547"; visible: true
    IpcHandler { target: "lab"; function at(t: real): void { root.t = t; } function ready(): bool { return root.sets !== null; } }
    Rectangle { y: 450; width: parent.width; height: 450; color: "#cfc6b6" }
    Repeater {
      model: root.sets ? root.acts : []
      Item {
        id: cell
        required property int index
        required property string modelData
        readonly property var asked: modelData.split(":")
        readonly property string act: asked[asked.length - 1]
        x: (index % 5) * 320; y: Math.floor(index / 5) * 450; width: 320; height: 450
        ClankerPuppet {
          x: 40; y: 105; width: 240; height: 240
          clankers: root.sets; harness: ["claude", "codex", "pi", "agy", "other"][(cell.index + Math.floor(cell.index / 5) * 2) % 5]
          act: cell.act; mood: cell.asked.length > 1 ? cell.asked[0] : Acts.ACTS[cell.act].for[0] ?? "idle"; time: root.t
          Text { anchors.horizontalCenter: parent.horizontalCenter; y: -70; text: parent.says; font.family: Theme.robot; font.bold: true; font.pixelSize: 26; color: Clankers.clankerLook(parent.harness, true).ink; style: Text.Outline; styleColor: "#0e0b18" }
        }
        Text { anchors.horizontalCenter: parent.horizontalCenter; y: 415; text: cell.act; font.pixelSize: 17; color: cell.index < 5 ? "#cfc6d8" : "#4a4450" }
      }
    }
  }
}
