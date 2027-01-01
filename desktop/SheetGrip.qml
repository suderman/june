// The bar in the middle of an inside sheet's header, the same on a task and on media (Jon, 2027-01-01): a click puts the
// sheet aside to its tab at once, and a drag moves it, as one on the rest of the header does. A window of its own has none.
import QtQuick

TaskTool {
  id: grip
  property var sheet: null
  visible: sheet !== null
  width: 56
  label: "Minimize"
  symbol: ""
  onClicked: sheet.minimize()
  Rectangle {
    anchors.centerIn: parent
    width: 36; height: 4; radius: 2
    color: grip.containsMouse ? Theme.accent : Theme.surfaceMuted
  }
}
