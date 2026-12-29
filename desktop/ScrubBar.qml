// A thin bar at the right of a long list (Jon, 2026-11-27 and 2026-12-29), shown while the pointer is over the list or
// the bar is held, to sweep through it quickly. As a Flickable's or ListView's `ScrollBar.vertical` it follows it by
// itself; one that stands alone names the FIELD it is for.
import QtQuick
import QtQuick.Controls

ScrollBar {
  id: scrub
  property Item field: parent
  readonly property bool over: around.hovered || hovered
  property color ink: Theme.pageInk
  property color rest: Theme.muted
  policy: ScrollBar.AsNeeded
  minimumSize: 0.04
  padding: 2
  z: 5
  HoverHandler { id: around; parent: scrub.field }
  contentItem: Rectangle {
    // Wider under the pointer, so that it is easy to take hold of.
    implicitWidth: scrub.hovered || scrub.pressed ? 9 : 6
    radius: Theme.consoleStyle ? 0 : width / 2
    color: scrub.pressed ? scrub.ink : scrub.rest
    opacity: scrub.size >= 1 ? 0 : scrub.pressed ? 0.9 : scrub.hovered ? 0.75 : scrub.over ? 0.45 : 0
    Behavior on opacity { NumberAnimation { duration: 140 } }
    Behavior on implicitWidth { NumberAnimation { duration: 100 } }
  }
  background: null
}
