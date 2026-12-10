// A harness's signed-in accounts side by side, each a bar of its weekly quota left with its name and level, and the
// account a new session would spend ringed: the crew sheet's accounts and a clanker's quota (board.mjs crewView).
import QtQuick

Row {
  id: bars
  // crewView's accounts for one harness: { key, label, level (-1 unread), tone, next }.
  property var accounts: []
  spacing: 6
  readonly property real cell: (width - spacing * (accounts.length - 1)) / Math.max(1, accounts.length)

  // A level's fill: plenty, some, little; none drawn when unread.
  function levelTone(tone) {
    return tone === "high" ? Theme.keyTone("PROG") : tone === "mid" ? Theme.keyTone("HOLD") : tone === "low" ? Theme.keyTone("TODO") : Theme.muted;
  }

  Repeater {
    model: bars.accounts
    delegate: Column {
      id: acct
      required property var modelData
      width: bars.cell
      spacing: 3
      Rectangle {
        width: parent.width; height: 8
        radius: Theme.consoleLook ? 0 : 2
        color: Qt.alpha(Theme.surfaceInk, 0.12)
        border.width: acct.modelData.next ? 1.5 : 0
        border.color: Theme.surfaceInk
        Rectangle {
          x: parent.border.width; y: parent.border.width
          width: Math.max(0, (parent.width - 2 * parent.border.width) * Math.max(0, acct.modelData.level) / 100)
          height: parent.height - 2 * parent.border.width
          radius: parent.radius
          color: bars.levelTone(acct.modelData.tone)
        }
      }
      Words {
        width: parent.width
        elide: Text.ElideRight
        role: "number"
        font.pixelSize: 10
        text: acct.modelData.label + (acct.modelData.level >= 0 ? " " + acct.modelData.level + "%" : " ?")
        color: acct.modelData.tone === "low" ? Theme.keyTone("TODO") : Theme.surfaceMuted
      }
    }
  }
}
