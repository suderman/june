// What can be done with an agent's last reply, in one button: a click copies it, holding it or a right click reads it
// aloud, or goes on with what was paused, and while it is read the button pauses it (Jon, 2027-01-02).
import QtQuick
import QtQuick.Controls
import QtQuick.Shapes

Item {
  id: root
  // Speech.qml's verb for this reply: "play", "stop", "pause" or "resume"; "" where it cannot be read here.
  property string verb: ""
  property bool copied: false
  property color ink: Theme.muted
  property color accent: Theme.action
  readonly property bool going: verb === "pause" || verb === "stop"
  signal copy()
  signal hear()
  width: 34; height: 34
  Accessible.role: Accessible.Button
  Accessible.name: going ? verb + " reading" : "Copy the last reply"
  Accessible.onPressAction: if (going) hear(); else copy()
  ToolTip.text: going ? verb : (copied ? "Copied" : "Copy the last reply") + (verb === "" ? "" : verb === "resume" ? " · hold or right-click to go on reading" : " · hold or right-click to hear it")
  ToolTip.visible: area.containsMouse
  Rectangle { anchors.fill: parent; radius: Theme.consoleStyle ? 4 : 17; color: area.containsMouse ? Theme.rule : "transparent" }
  Shape {
    anchors.centerIn: parent
    width: 24; height: 24
    scale: 0.8
    preferredRendererType: Shape.CurveRenderer
    ShapePath {
      strokeWidth: -1
      fillColor: root.going || root.copied ? root.accent : root.ink
      PathSvg {
        path: root.verb === "pause" ? "M6.5 5H10V19H6.5Z M14 5H17.5V19H14Z" : root.verb === "stop" ? "M6 6h12v12H6z"
          : root.copied ? "M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"
          : "M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"
      }
    }
  }
  MouseArea {
    id: area
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    acceptedButtons: Qt.LeftButton | Qt.RightButton
    onClicked: mouse => { if (root.going || mouse.button === Qt.RightButton) { if (root.verb !== "") root.hear(); } else root.copy(); }
    onPressAndHold: mouse => { if (mouse.button === Qt.LeftButton && root.verb !== "" && !root.going) root.hear(); else mouse.accepted = false; }
  }
}
