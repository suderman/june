// Snooze's times as a short list (board.mjs snoozeChoices), a row each: its name on the left and the time it comes
// back on the right, so none is left alone on a line (Jon, 2026-12-19). While it sleeps (WAKES, when it wakes), one
// row wakes it instead. The task sheet's Scheduled picker (WhenPicker.qml) and a needs-you card on the floor use it.
import QtQuick

Column {
  id: list
  property var choices: []
  property string wakes: ""
  property color ink: Theme.pageInk
  property color muted: Theme.muted
  property string family: Theme.caption
  signal picked(string until)
  signal woken()

  Repeater {
    model: list.wakes !== "" ? [{ label: "Wake now", until: "", wake: true }] : list.choices
    delegate: Rectangle {
      id: row
      required property var modelData
      width: list.width
      height: 30
      radius: 6
      color: hover.containsMouse ? Qt.alpha(list.ink, 0.08) : "transparent"
      Text {
        x: 6; anchors.verticalCenter: parent.verticalCenter
        text: row.modelData.wake ? "Wake now" : row.modelData.label.replace(/ \d+:\d\d$/, "")
        font.family: list.family; font.weight: Font.Bold; font.pixelSize: 13
        color: list.ink
      }
      Text {
        anchors.right: parent.right; anchors.rightMargin: 6; anchors.verticalCenter: parent.verticalCenter
        text: row.modelData.wake ? "snoozed until " + list.wakes : row.modelData.until.slice(11)
        font.family: list.family; font.pixelSize: 12
        color: list.muted
      }
      MouseArea { id: hover; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: row.modelData.wake ? list.woken() : list.picked(row.modelData.until) }
    }
  }
}
