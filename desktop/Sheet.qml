// A page of detail (a task, a clanker's card, a host) risen over its board as a layer, as the phone's Sheet.kt draws
// it. It goes away by its grabber, a click on the board showing above it, a drag down on its handle, or Esc while
// the pointer is over the board (shell.qml and StripWindow.qml ask the board, which calls dismissed). Its content fills
// the panel below the handle. A BARE sheet (a task's) has no handle row and no margins: its page is the card, edge to
// edge, draws the grabber itself and pulls the sheet from its top (pullTo, letGo), so the rest of it only scrolls.
import QtQuick

Item {
  id: sheet
  property bool open: false
  property bool bare: false
  signal dismissed()
  // A page's pull: the sheet follows it down, and let go far enough it goes away, else back.
  property bool pulling: false
  function pullTo(dy) { pulling = true; panel.pulled = Math.max(0, dy); }
  function letGo() {
    pulling = false;
    if (panel.pulled > 90) sheet.dismissed();
    panel.pulled = 0;
  }
  // Risen all the way and still: the board under it can stop drawing, so none of its changes repaint over the sheet.
  readonly property bool covers: open && !pull.active && panel.shown === 1 && panel.pulled === 0
  default property alias content: body.data

  visible: open || panel.shown > 0
  clip: true

  // The board above the sheet, dimmed; a click on it puts the sheet away.
  Rectangle {
    anchors.fill: parent
    color: Theme.scrim
    opacity: sheet.open ? 1 : 0
    Behavior on opacity { NumberAnimation { duration: 180 } }
    MouseArea { anchors.fill: parent; enabled: sheet.open; onClicked: sheet.dismissed() }
  }

  Rectangle {
    id: panel
    readonly property real gap: 10
    width: parent.width
    // Taller than the board by its radius, so only its top corners are round.
    height: parent.height - gap + radius
    // How far the handle is dragged down; letting go far enough puts the sheet away, else it goes back.
    property real pulled: 0
    Behavior on pulled { enabled: !pull.active && !sheet.pulling; NumberAnimation { duration: 220; easing.type: Easing.OutCubic } }
    // How far risen, 0 to 1: only opening and closing slide. A closed sheet whose board changes height (the narrow
    // window's boards grow under the June rail on a tab change) stays out of sight instead of sliding to the new edge.
    property real shown: sheet.open ? 1 : 0
    Behavior on shown { NumberAnimation { duration: 220; easing.type: Easing.OutCubic } }
    y: sheet.height - (sheet.height - gap) * shown + pulled
    // Drawn as one layer, so nothing of the board under it shows through. The overlay's window is transparent, and
    // there the board's opaque parts were drawn over the sheet's.
    layer.enabled: sheet.visible
    color: Theme.paper
    radius: Theme.consoleStyle ? 0 : 14
    border.color: Theme.neon ? Theme.edge : Theme.pageInk
    border.width: 1.5

    // Clicks on the sheet stay on it, not the board behind.
    MouseArea { anchors.fill: parent; acceptedButtons: Qt.AllButtons; onWheel: wheel => wheel.accepted = true }

    Item {
      id: header
      visible: !sheet.bare
      width: parent.width
      height: sheet.bare ? 0 : 34
      HoverHandler { cursorShape: pull.active ? Qt.ClosedHandCursor : Qt.OpenHandCursor }
      DragHandler {
        id: pull
        target: null
        xAxis.enabled: false
        onTranslationChanged: panel.pulled = Math.max(0, translation.y)
        onActiveChanged: if (!active) {
          if (panel.pulled > 90) sheet.dismissed();
          panel.pulled = 0;
        }
      }
      Grabber { anchors.centerIn: parent; onClicked: sheet.dismissed() }
    }

    Item {
      id: body
      anchors.top: header.bottom
      anchors.topMargin: sheet.bare ? panel.border.width : 0
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.leftMargin: sheet.bare ? panel.border.width : 10
      anchors.rightMargin: sheet.bare ? panel.border.width : 8
      height: sheet.height - panel.gap - header.height - 4 - anchors.topMargin
    }
  }
}
