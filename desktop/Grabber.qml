// A sheet's grabber: a short bar over a down chevron, the way the sheet goes, as the phone's Sheet.kt Grabber. A click
// puts the sheet away; a drag on what holds it pulls the sheet.
import QtQuick

Item {
  id: grab
  signal clicked()
  width: 72
  height: 34
  Rectangle {
    visible: !Theme.consoleLook
    anchors.horizontalCenter: parent.horizontalCenter
    y: parent.height / 2 - 7
    width: 36; height: 4; radius: 2
    color: Theme.muted
    opacity: hover.containsMouse ? 0.9 : 0.6
  }
  Canvas {
    id: chevron
    anchors.horizontalCenter: parent.horizontalCenter
    y: parent.height / 2 + (Theme.consoleLook ? -4 : 0)
    width: 16; height: 8
    onPaint: {
      const ctx = getContext("2d");
      ctx.reset();
      ctx.strokeStyle = hover.containsMouse ? Theme.pageInk : Theme.muted;
      ctx.lineWidth = 1.8;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath(); ctx.moveTo(1.8, 1.8); ctx.lineTo(width / 2, height - 1.8); ctx.lineTo(width - 1.8, 1.8); ctx.stroke();
    }
    Connections { target: Theme; function onConsoleLookChanged() { chevron.requestPaint(); } function onDarkChanged() { chevron.requestPaint(); } }
  }
  MouseArea {
    id: hover
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    onContainsMouseChanged: chevron.requestPaint()
    onClicked: grab.clicked()
  }
  Accessible.role: Accessible.Button
  Accessible.name: "Close"
}
