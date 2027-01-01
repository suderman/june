// A task row can also lead to a session or a link. Only consume a hold for a task.
import QtQuick

MouseArea {
  id: hit
  property var workspace: null
  property string task: ""
  property string source: "floor"
  anchors.fill: parent
  hoverEnabled: true
  cursorShape: Qt.PointingHandCursor
  pressAndHoldInterval: 500
  onPressed: mouse => { if (hit.workspace && hit.task !== "") hit.workspace.from = { item: hit.parent, task: hit.task }; mouse.accepted = true; }
  onPressAndHold: mouse => { mouse.accepted = !!hit.workspace?.addMinimized(hit.task, hit.source); }
}
