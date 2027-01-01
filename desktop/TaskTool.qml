import QtQuick
import QtQuick.Controls
import QtQuick.Shapes

// SYMBOL is the mark it draws: a character, or "globe" for the browser, as the phone's (Strip.kt GlobeIcon).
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
  Text { anchors.centerIn: parent; color: Theme.surfaceInk; text: parent.symbol === "globe" ? "" : parent.symbol; font.pixelSize: "↗↙".includes(parent.symbol) ? 15 : 19 }
  Loader {
    anchors.centerIn: parent
    active: parent.symbol === "globe"
    sourceComponent: Shape {
      width: 24; height: 24
      scale: 18 / 24
      preferredRendererType: Shape.CurveRenderer
      ShapePath {
        fillColor: "transparent"; strokeColor: Theme.surfaceInk; strokeWidth: 2
        capStyle: ShapePath.RoundCap; joinStyle: ShapePath.RoundJoin
        PathSvg { path: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M3 12h18M12 3c3 2.6 4.2 5.6 4.2 9s-1.2 6.4-4.2 9c-3-2.6-4.2-5.6-4.2-9s1.2-6.4 4.2-9" }
      }
    }
  }
}
