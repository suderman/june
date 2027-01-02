// A tick in a checklist's box, by hand: WRITTEN while it is on show, it is drawn with one stroke, down and up; one that was there when its row was
// last made (MEMORY by SLOT) just stands. The box is the list's own character.
import QtQuick
import QtQuick.Shapes

Shape {
  id: tick
  property bool written: false
  property var memory: null
  property string slot: ""
  property real drawn: 1
  property bool made: false
  preferredRendererType: Shape.CurveRenderer
  function look() {
    const was = memory ? memory[slot] : undefined;
    if (memory) memory[slot] = written;
    if (written && was === false && Qt.styleHints.accessibility.motionPreference !== 1) { drawn = 0; stroke.restart(); } else if (!stroke.running) drawn = 1;
  }
  onWrittenChanged: if (made) look()
  onSlotChanged: if (made) { stroke.stop(); look(); }
  Component.onCompleted: { made = true; look(); }
  SequentialAnimation { id: stroke; PauseAnimation { duration: 120 } NumberAnimation { target: tick; property: "drawn"; from: 0; to: 1; duration: 380; easing.type: Easing.InOutQuad } }
  // Down in the first third of the stroke, up in the rest.
  readonly property real down: Math.min(1, drawn / 0.34)
  readonly property real up: Math.max(0, (drawn - 0.34) / 0.66)
  ShapePath {
    strokeColor: tick.drawn > 0 ? Theme.tone("WORK") : "transparent"
    strokeWidth: 2.6
    fillColor: "transparent"
    capStyle: ShapePath.RoundCap
    joinStyle: ShapePath.RoundJoin
    startX: tick.width * 0.24; startY: tick.height * 0.5
    PathLine { x: tick.width * (0.24 + 0.2 * tick.down); y: tick.height * (0.5 + 0.24 * tick.down) }
    PathQuad { x: tick.width * (0.44 + 0.5 * tick.up); y: tick.height * (0.74 - 0.66 * tick.up); controlX: tick.width * (0.44 + 0.2 * tick.up); controlY: tick.height * (0.74 - 0.42 * tick.up) }
  }
}
