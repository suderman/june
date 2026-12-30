// Who has come to June's window (rooms.mjs), clipped to the glass; Scenery.qml lays the frame over it. With LIT, only as much of
// them as shines by itself at night.
import QtQuick
import "rooms.mjs" as Rooms

Item {
  id: glass
  required property var of
  property bool lit: false
  x: of.win ? of.win.x : 0
  y: of.win ? of.win.y : 0
  width: of.win ? of.win.w : 0
  height: of.win ? of.win.h : 0
  clip: true
  Repeater {
    model: glass.of.visit ? [glass.of.visit] : []
    delegate: SceneSheet {
      required property var modelData
      readonly property var at: Rooms.visitAt(modelData.spec, glass.of.time - modelData.from, glass.width, glass.height, modelData.seen)
      objectName: "roomVisitor"
      source: glass.of.sheets + "rooms/" + modelData.spec.file
      columns: modelData.spec.columns; frames: modelData.spec.frames
      frame: at ? at.frame : -1
      x: at ? at.x : 0; y: at ? at.y : 0; width: at ? at.w : 0; height: at ? at.h : 0
      rotation: at ? at.turn : 0
      opacity: glass.lit ? Rooms.glowOf(modelData.spec, glass.of.light.gradeAmount) : 1
    }
  }
}
