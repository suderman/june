// A ticket's or card's header band: a small-caps LABEL on screentone and a NUMBER ("Nº 4F2A", or a COUNT as it is) at the right, then what
// TRAILS it (the item's children), over a rule. The console opens its frame: "┌─ label".
import QtQuick

Item {
  id: band
  property string label: ""
  property string number: ""
  property string count: ""
  default property alias trailing: trail.data
  // Room kept clear in the middle (a sheet's controls), and round top corners (a sheet's top).
  property real middle: 0
  readonly property real middleX: (width - middle) / 2
  property real radius: 0
  width: parent ? parent.width : 0
  height: 32

  // On its card's surface (Inked's fill), painted under the dots, and unclipped: the canvas keeps to its own size.
  Screentone { anchors.fill: parent; anchors.margins: Theme.consoleStyle ? 0 : 2; density: 0.13; base: Theme.surface; radius: Math.max(0, band.radius - 2) }
  Words {
    anchors.left: parent.left
    anchors.leftMargin: 10
    width: Math.max(0, Math.min(band.middle > 0 ? band.middleX : band.width, num.x) - 16)
    anchors.verticalCenter: parent.verticalCenter
    role: "label"
    elide: Text.ElideRight
    text: Theme.consoleStyle ? "┌─ " + band.label.toLowerCase() : band.label.toUpperCase()
    color: Qt.alpha(Theme.surfaceInk, 0.85)
  }
  Words {
    id: num
    // On a narrow PDF the page count fits beside the title instead of beside the paging tools.
    readonly property real endX: trail.x - (text !== "" ? 6 : 0)
    x: band.middle > 0 && endX - width < band.middleX + band.middle ? band.middleX - width - 6 : endX - width
    anchors.verticalCenter: parent.verticalCenter
    role: "number"
    text: band.number === "" ? band.count : (Theme.consoleStyle ? band.number : "Nº " + band.number)
    color: Theme.surfaceMuted
  }
  Row {
    id: trail
    anchors.right: parent.right
    anchors.rightMargin: 4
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
