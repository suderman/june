// A ticket's or card's header band: a small-caps LABEL on screentone and a NUMBER ("Nº 4F2A", or a COUNT as it is) at the right, then what
// TRAILS it (the item's children), over a rule. The console opens its frame: "┌─ label".
import QtQuick

Item {
  id: band
  property string label: ""
  property string number: ""
  property string count: ""
  // Room at the left for a button over it.
  property real lead: 0
  // And at the right.
  property real tail: 0
  default property alias trailing: trail.data
  width: parent ? parent.width : 0
  height: 32

  // On its card's surface (Inked's fill), painted under the dots, and unclipped: the canvas keeps to its own size.
  Screentone { anchors.fill: parent; anchors.margins: Theme.consoleStyle ? 0 : 2; density: 0.13; base: Theme.surface }
  Words {
    anchors.left: parent.left
    anchors.leftMargin: band.lead + 10
    width: Math.max(0, num.x - band.lead - 16)
    anchors.verticalCenter: parent.verticalCenter
    role: "label"
    elide: Text.ElideRight
    text: band.label === "" ? "" : Theme.consoleStyle ? "┌─ " + band.label.toLowerCase() : band.label.toUpperCase()
    color: Qt.alpha(Theme.surfaceInk, 0.85)
  }
  Words {
    id: num
    x: trail.x - (text !== "" ? 6 : 0) - width
    anchors.verticalCenter: parent.verticalCenter
    role: "number"
    text: band.number === "" ? band.count : (Theme.consoleStyle ? band.number : "Nº " + band.number)
    color: Theme.surfaceMuted
  }
  Row {
    id: trail
    anchors.right: parent.right
    anchors.rightMargin: 4 + band.tail
    anchors.verticalCenter: parent.verticalCenter
    spacing: 2
  }
  Rectangle {
    anchors.bottom: parent.bottom
    width: parent.width
    height: Theme.neon || Theme.consoleStyle ? 1 : 1.5
    color: Theme.neon ? Qt.alpha(Theme.edge, 0.6) : Theme.edge
  }
}
