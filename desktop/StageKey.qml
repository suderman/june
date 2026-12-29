// One key of the living comic's transport (StageGlyph.qml): square, raised off the page and pushed in under a finger, as an
// Org state's key is (StateKey.qml). `count` is a number of things that wait behind it.
import QtQuick

Item {
  id: key
  property string label
  property alias glyph: symbol.kind
  property color tone: Theme.surfaceInk
  property real size: 36
  property int count: 0
  signal clicked()
  signal down()
  width: size + 8; height: 42
  Accessible.role: Accessible.Button; Accessible.name: label
  Accessible.onPressAction: clicked()
  property var hintPress: enabled ? () => key.clicked() : null
  readonly property bool paperStyle: !Theme.consoleStyle && !Theme.dark
  readonly property real lift: Theme.consoleStyle ? 0 : 2
  // One with nothing to do lies flat and dim where it is.
  readonly property bool sunk: tap.pressed || !enabled
  Rectangle {
    visible: key.lift > 0 && !key.sunk
    x: face.x + (key.paperStyle ? key.lift : 0); y: face.y + key.lift
    width: key.size; height: key.size; radius: face.radius
    color: key.paperStyle ? Theme.pageInk : "#0a0910"
  }
  Rectangle {
    id: face
    x: (parent.width - key.size) / 2 + (tap.pressed && key.paperStyle ? key.lift : 0)
    y: (parent.height - key.size) / 2 + (tap.pressed && key.paperStyle ? key.lift : 0)
    width: key.size; height: key.size; radius: 5
    opacity: key.enabled ? 1 : 0.6
    color: Theme.consoleStyle ? Theme.surface : key.paperStyle ? tap.pressed ? "#ece4d4" : hover.hovered && key.enabled ? "#fff6e6" : Theme.surface : tap.pressed ? "#17141d" : hover.hovered && key.enabled ? "#302b3b" : "#24202d"
    border.width: key.paperStyle ? 2 : 1
    border.color: key.paperStyle ? Theme.pageInk : Theme.consoleStyle ? Theme.edge : hover.hovered && key.enabled ? "#5a5370" : "#3d3849"
    StageGlyph { id: symbol; anchors.centerIn: parent; span: key.size * 0.56; ink: key.tone; opacity: key.enabled ? 1 : 0.35 }
  }
  Rectangle {
    visible: key.count > 0 && key.enabled
    x: parent.width - width + 1; y: -2
    width: Math.max(18, many.implicitWidth + 8); height: 18; radius: 9
    color: Theme.accent
    Text { id: many; anchors.centerIn: parent; text: key.count; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 12; color: "#ffffff" }
  }
  HoverHandler { id: hover; cursorShape: Qt.PointingHandCursor }
  TapHandler { id: tap; gesturePolicy: TapHandler.ReleaseWithinBounds; onPressedChanged: if (pressed) key.down(); onTapped: key.clicked() }
}
