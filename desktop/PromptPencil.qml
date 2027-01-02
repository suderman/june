// The pencil in a compose bar that asks for something to say (Prompts.qml), writing while it is thought of.
// While there are some it only shows and hides them, and never puts others in their place (Jon, 2027-01-02): SHOWN says they
// are out, and WAITING how many are folded behind it, which it wears. Held or right-clicked, it asks for others (AGAIN).
import QtQuick
import QtQuick.Controls
import QtQuick.Shapes

Item {
  id: root
  property var prompts: null
  property bool answering: false
  property int waiting: 0
  property bool shown: false
  signal again()
  property color ink: Theme.muted
  property color accent: Theme.here
  readonly property bool busy: prompts?.asking === true
  signal pressed()
  width: 36; height: 36
  Accessible.role: Accessible.Button
  Accessible.name: shown ? "Hide the suggestions" : waiting > 0 ? showing : "Suggest what to say"
  readonly property string showing: waiting === 1 ? "Show the suggestion" : "Show " + waiting + " suggestions"
  Accessible.description: answering ? "Answers to the marked messages, or press Ctrl+G" : "Messages to send next, or press Ctrl+G"
  Accessible.onPressAction: pressed()
  ToolTip.text: busy ? "Thinking of something to say" : waiting > 0 || shown ? (shown ? "Hide the suggestions" : showing) + (prompts?.able ? " · hold or right-click for others" : "") : answering ? "Suggest an answer" : "Suggest what to say"
  ToolTip.visible: area.containsMouse
  Shape {
    id: pencil
    anchors.centerIn: parent
    width: 24; height: 24
    scale: 0.8
    preferredRendererType: Shape.CurveRenderer
    ShapePath { strokeWidth: -1; fillColor: area.containsMouse || root.busy || root.waiting > 0 ? root.accent : root.ink; PathSvg { path: "M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" } }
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
  MouseArea { id: area; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; acceptedButtons: Qt.LeftButton | Qt.RightButton; onClicked: event => { if (event.button === Qt.RightButton) root.again(); else root.pressed(); } onPressAndHold: root.again() }
  Text {
    objectName: "pencilWaiting"
    visible: root.waiting > 0 && !root.busy
    anchors { top: parent.top; right: parent.right; topMargin: 2; rightMargin: 2 }
    text: root.waiting
    font.family: Theme.caption; font.pixelSize: 11; font.weight: Font.Bold
    color: root.accent
  }
}
