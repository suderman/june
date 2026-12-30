// A clanker as the crew lens's grid draws it (board.mjs crewView clankers: name, harness, where, mood, problem): its
// figure, name and place, ringed when PICKED by the keyboard or broken, with a clone button on hover or when picked.
// The host's sheet draws its own clankers with it too.
import QtQuick
import QtQuick.Controls

Item {
  id: cell
  property var clanker: ({})
  property bool picked: false
  // Whether it offers its clone button: not where picking it hands a task on.
  property bool cloneable: true
  signal clicked()
  signal clone()
  height: 84
  Inked { anchors.fill: parent; edge: cell.picked ? Theme.accent : cell.clanker.problem ? Theme.keyTone("TODO") : Theme.edge; lift: 1; lineWidth: cell.picked ? 2.5 : 1.5 }
  Rectangle { anchors.fill: parent; anchors.margins: 2; radius: 4; visible: cell.picked || cellHover.containsMouse; color: cell.picked ? Qt.alpha(Theme.accent, 0.1) : Qt.alpha(Theme.surfaceInk, 0.05) }
  Column {
    anchors.centerIn: parent
    width: parent.width - 6
    spacing: 1
    Clanker { anchors.horizontalCenter: parent.horizontalCenter; size: 34; chosen: cell.picked; harness: cell.clanker.harness ?? "other"; mood: cell.clanker.mood ?? "rest"; mark: cell.clanker.mood === "alert" ? "!" : ""; markColor: Theme.tone("TODO") }
    Words { width: parent.width; horizontalAlignment: Text.AlignHCenter; elide: Text.ElideRight; role: "label"; text: cell.clanker.name ?? ""; color: Theme.pageInk }
    Words { width: parent.width; horizontalAlignment: Text.AlignHCenter; elide: Text.ElideRight; role: "number"; font.pixelSize: 9; text: cell.clanker.where ?? ""; color: Theme.surfaceMuted }
  }
  MouseArea { id: cellHover; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: cell.clicked() }
  HoverHandler { id: cellOver }
  // Clone: a new clanker with this one's host, harness, model, effort and orders filled in, to name and change.
  Rectangle {
    objectName: "cloneClanker"
    visible: cell.cloneable && (cellOver.hovered || cell.picked)
    anchors { top: parent.top; right: parent.right; margins: 4 }
    width: 22; height: 22; radius: Theme.consoleStyle ? 0 : 6
    color: cloneArea.containsMouse ? Qt.alpha(Theme.surfaceInk, 0.14) : Qt.alpha(Theme.surfaceInk, 0.06)
    Accessible.role: Accessible.Button
    Accessible.name: "Clone " + (cell.clanker.name ?? "")
    // Two overlapping cards.
    Rectangle { x: 5; y: 8; width: 9; height: 9; radius: 1.5; color: "transparent"; border.width: 1.4; border.color: Theme.surfaceMuted }
    Rectangle { x: 8; y: 5; width: 9; height: 9; radius: 1.5; color: Theme.surface; border.width: 1.4; border.color: cloneArea.containsMouse ? Theme.surfaceInk : Theme.surfaceMuted }
    MouseArea { id: cloneArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: cell.clone() }
    ToolTip.visible: cloneArea.containsMouse
    ToolTip.delay: 400
    ToolTip.text: "Clone " + (cell.clanker.name ?? "")
  }
}
