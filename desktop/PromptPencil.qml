// The pencil in a compose bar that asks for something to say (Prompts.qml), writing while it is thought of.
import QtQuick
import QtQuick.Controls
import QtQuick.Shapes

Item {
  id: root
  property var prompts: null
  property bool answering: false
  property color ink: Theme.muted
  property color accent: Theme.accent
  readonly property bool busy: prompts?.asking === true
  signal pressed()
  width: 36; height: 36
  Accessible.role: Accessible.Button
  Accessible.name: "Suggest what to say"
  Accessible.description: answering ? "Answers to the marked messages, or press Ctrl+G" : "Messages to send next, or press Ctrl+G"
  Accessible.onPressAction: prompts.ask()
  ToolTip.text: busy ? "Thinking of something to say" : prompts?.texts.length > 0 ? "Suggest others" : answering ? "Suggest an answer" : "Suggest what to say"
  ToolTip.visible: area.containsMouse
  Shape {
    id: pencil
    anchors.centerIn: parent
    width: 24; height: 24
    scale: 0.8
    preferredRendererType: Shape.CurveRenderer
    ShapePath { strokeWidth: -1; fillColor: area.containsMouse || root.busy ? root.accent : root.ink; PathSvg { path: "M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" } }
    transform: Translate { id: stroke }
    SequentialAnimation {
      running: root.busy && root.visible
      loops: Animation.Infinite
      onRunningChanged: if (!running) { stroke.x = 0; pencil.rotation = 0; }
      ParallelAnimation {
        NumberAnimation { target: stroke; property: "x"; from: -3; to: 3; duration: 420; easing.type: Easing.InOutSine }
        SequentialAnimation { loops: 3; NumberAnimation { target: pencil; property: "rotation"; to: 9; duration: 70 } NumberAnimation { target: pencil; property: "rotation"; to: -9; duration: 70 } }
      }
      NumberAnimation { target: stroke; property: "x"; to: -3; duration: 200; easing.type: Easing.InOutSine }
    }
  }
  MouseArea { id: area; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: { root.prompts.ask(); root.pressed(); } }
}
