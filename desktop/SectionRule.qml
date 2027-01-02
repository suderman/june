// A section's rule: its title in small caps and a thin line running on to the right edge, with what TRAILS it (the
// item's children) at the end; the console draws "── TITLE ──". With `clickable` the title gets a chevron.
import QtQuick

Item {
  id: rule
  property string text: ""
  property bool alert: false
  property bool clickable: false
  property bool collapsible: false
  property bool expanded: true
  property bool selected: false
  readonly property bool interactive: clickable || collapsible
  // Its place in a board that moves (Settle.qml).
  property string settleKey: ""
  property var settling: null
  signal clicked()
  default property alias trailing: trail.data
  width: parent ? parent.width : 0
  implicitHeight: Math.max(26, trail.implicitHeight)

  Rectangle {
    visible: rule.selected
    x: 0; y: 1; width: title.implicitWidth + 14; height: parent.height - 2; radius: 4
    color: Qt.alpha(Theme.here, 0.18)
    border.color: Theme.here
    border.width: 1
  }
  Words {
    id: title
    anchors.left: parent.left
    anchors.leftMargin: rule.selected ? 7 : 0
    anchors.verticalCenter: parent.verticalCenter
    role: "section"
    text: (Theme.consoleStyle ? "── " : "") + rule.text + (rule.collapsible ? (rule.expanded ? "  ▾" : "  ›") : rule.clickable ? "  ›" : "")
    color: rule.alert ? Theme.accent : rule.selected ? Theme.here : Theme.neon ? Theme.muted : Qt.alpha(Theme.pageInk, 0.8)
    font.underline: rule.interactive && hover.containsMouse
  }
  Rectangle {
    anchors.left: title.right
    anchors.leftMargin: rule.selected ? 14 : 8
    anchors.right: trail.left
    anchors.rightMargin: trail.implicitWidth > 0 ? 8 : 0
    anchors.verticalCenter: parent.verticalCenter
    height: Theme.consoleStyle ? 1 : 1.5
    color: rule.alert ? Qt.alpha(Theme.accent, 0.6) : Theme.consoleStyle ? Theme.edge : Theme.rule
  }
  Row {
    id: trail
    anchors.right: parent.right
    anchors.verticalCenter: parent.verticalCenter
    spacing: 6
  }
  MouseArea {
    id: hover
    anchors.left: parent.left; anchors.top: parent.top; anchors.bottom: parent.bottom
    width: title.implicitWidth + (rule.selected ? 14 : 0)
    enabled: rule.interactive
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    onClicked: rule.clicked()
  }
}
