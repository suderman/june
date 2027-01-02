// The highlight a keyboard stop on a task's ticket draws around itself (TaskDetail.qml), as its rows and entries do.
import QtQuick

Rectangle {
  property bool shown: false
  visible: shown
  radius: 4
  color: Qt.alpha(Theme.here, 0.14)
  border.color: Theme.here
  border.width: 1.5
}
