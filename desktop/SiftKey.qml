// One of the living comic's two filters at the right end of its search bar (FindField tools): files, or what the clankers
// reported. On, it is inked in solid.
import QtQuick

Rectangle {
  id: key
  objectName: "sift-" + kind
  required property var comic
  required property string kind
  readonly property bool on: comic.filter === kind
  visible: comic.visible && comic.reading
  width: 34; height: 32
  radius: Theme.consoleStyle ? 0 : 16
  color: on ? Theme.surfaceInk : over.hovered ? Theme.chipFill : "transparent"
  function press() { comic.sift(kind); }
  property var hintPress: () => press()
  Accessible.role: Accessible.Button
  Accessible.name: (kind === "files" ? "Only files" : "Only the clankers' reports") + (on ? ", on" : "")
  Accessible.onPressAction: press()
  TabIcon { anchors.centerIn: parent; width: 21; height: 21; kind: key.kind === "files" ? "files" : "agents"; ink: key.on ? Theme.surface : Theme.surfaceMuted; paper: key.on ? Theme.surfaceInk : Theme.surface }
  HoverHandler { id: over; cursorShape: Qt.PointingHandCursor }
  TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: key.press() }
}
