// A sheet's grabber: a short bar (Jon, 2026-12-14: the bar alone, no chevron), as the phone's Sheet.kt Grabber. A
// click puts the sheet away; a drag on what holds it pulls the sheet.
import QtQuick

Item {
  id: grab
  signal clicked()
  width: 72
  height: 34
  Rectangle {
    anchors.horizontalCenter: parent.horizontalCenter
    anchors.verticalCenter: parent.verticalCenter
    width: 36; height: 4; radius: 2
    color: Theme.muted
    opacity: hover.containsMouse ? 0.9 : 0.6
  }
  MouseArea {
    id: hover
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    onClicked: grab.clicked()
  }
  Accessible.role: Accessible.Button
  Accessible.name: "Close"
}
