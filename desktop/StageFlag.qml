// Marks a line of the living comic's scroll to be answered (flags.mjs): a small pennant beside its time, up while it is marked.
import QtQuick

Item {
  id: flag
  property bool on: false
  // On a picture rather than the page.
  property bool solid: false
  signal clicked()
  width: 32; height: 36
  Accessible.role: Accessible.Button
  Accessible.name: on ? "Marked to answer" : "Mark to answer"
  Accessible.onPressAction: clicked()
  Rectangle {
    anchors.centerIn: parent
    width: 28; height: 28; radius: 6
    color: flag.on ? Theme.here : flag.solid ? Theme.surface : over.hovered ? Theme.noteFill : "transparent"
    border.width: flag.solid ? 2 : 0; border.color: Theme.neon ? Theme.edge : Theme.ink
    // It goes up with a little spring.
    scale: flag.on ? 1 : 0.92
    Behavior on scale { enabled: !Theme.consoleStyle; NumberAnimation { duration: 220; easing.type: Easing.OutBack; easing.overshoot: 3 } }
    StageGlyph { anchors.centerIn: parent; kind: "flag"; span: 17; ink: flag.on ? Theme.actionInk : flag.solid ? Theme.surfaceInk : over.hovered ? Theme.noteInk : Theme.muted }
  }
  HoverHandler { id: over; cursorShape: Qt.PointingHandCursor }
  TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: flag.clicked() }
}
