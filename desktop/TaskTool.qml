import QtQuick
import QtQuick.Controls

MouseArea {
  required property string symbol
  required property string label
  width: 36; height: 34
  hoverEnabled: true; cursorShape: Qt.PointingHandCursor
  Accessible.role: Accessible.Button
  Accessible.name: label
  Accessible.onPressAction: clicked(null)
  ToolTip.visible: containsMouse
  ToolTip.delay: 500
  ToolTip.text: label
  Rectangle { anchors.fill: parent; radius: 6; color: parent.containsMouse ? Theme.rule : "transparent" }
  Text { anchors.centerIn: parent; color: Theme.surfaceInk; text: parent.symbol; font.pixelSize: parent.symbol === "↗" ? 15 : 19 }
}
