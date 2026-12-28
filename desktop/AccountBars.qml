// A harness's signed-in accounts side by side, each a bar of its weekly quota left with its name and level, and the
// account a new session would spend ringed: the floor's hosts view (CrewView) and a clanker's quota (board.mjs crewView).
// Under each bar a thin strip shows its five-hour window as heat, cool to hot as it is used; an account the window has
// stopped is overheated: its weekly bar dims and its label says how long it cools (board.mjs heatOf). PICKABLE bars
// start a session on the account clicked.
import QtQuick

Row {
  id: bars
  // crewView's accounts for one harness: { key, label, level (-1 unread), tone, next, heat (-1 unread), heatTone, cooling }.
  property var accounts: []
  // Each account starts a session of its own when clicked (the floor's crew lens, Jon, 2026-12-19).
  property bool pickable: false
  signal picked(var account)
  spacing: 6
  readonly property real cell: (width - spacing * (accounts.length - 1)) / Math.max(1, accounts.length)

  // A level's fill: plenty, some, little; none drawn when unread.
  function levelTone(tone) {
    return tone === "high" ? Theme.keyTone("WORK") : tone === "mid" ? Theme.keyTone("HOLD") : tone === "low" ? Theme.keyTone("TODO") : Theme.muted;
  }

  function heatColor(tone) {
    return tone === "hot" ? Theme.keyTone("TODO") : tone === "warm" ? Theme.keyTone("HOLD") : Theme.keyTone("AUTO");
  }

  Repeater {
    model: bars.accounts
    delegate: Item {
      id: cell
      required property var modelData
      width: bars.cell
      height: acct.implicitHeight
      Rectangle {
        visible: bars.pickable && acctHover.containsMouse
        anchors.fill: parent; anchors.margins: -3
        radius: 3
        color: Qt.alpha(Theme.surfaceInk, 0.06)
      }
      MouseArea {
        id: acctHover
        objectName: "accountPick"
        anchors.fill: parent; anchors.margins: -3
        enabled: bars.pickable
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: bars.picked(cell.modelData)
      }
      Column {
        id: acct
        readonly property var modelData: cell.modelData
        width: parent.width
        spacing: 3
        Rectangle {
          width: parent.width; height: 8
          radius: Theme.consoleStyle ? 0 : 2
          color: Qt.alpha(Theme.surfaceInk, 0.12)
          border.width: acct.modelData.next ? 1.5 : 0
          border.color: Theme.surfaceInk
          Rectangle {
            x: parent.border.width; y: parent.border.width
            width: Math.max(0, (parent.width - 2 * parent.border.width) * Math.max(0, acct.modelData.level) / 100)
            height: parent.height - 2 * parent.border.width
            radius: parent.radius
            color: bars.levelTone(acct.modelData.tone)
            opacity: (acct.modelData.cooling ?? "") !== "" ? 0.35 : 1
          }
        }
        // The five-hour window: how much of it is used, as heat.
        Rectangle {
          visible: (acct.modelData.heat ?? -1) >= 0
          width: parent.width; height: 3
          radius: Theme.consoleStyle ? 0 : 1.5
          color: Qt.alpha(Theme.surfaceInk, 0.08)
          Rectangle {
            width: parent.width * Math.max(0, acct.modelData.heat ?? 0) / 100
            height: parent.height
            radius: parent.radius
            color: bars.heatColor(acct.modelData.heatTone)
          }
        }
        // The longest caption that fits (board.mjs accountCaptions), so a cooling account keeps its wait.
        Words {
          id: caption
          objectName: "accountCaption"
          width: parent.width
          elide: Text.ElideRight
          role: "number"
          font.pixelSize: 10
          FontMetrics { id: captionMetrics; font: caption.font }
          text: {
            const all = acct.modelData.captions ?? [acct.modelData.label + (acct.modelData.level >= 0 ? " " + acct.modelData.level + "%" : " ?")];
            // The last letter's ink can reach a pixel past its advance, and Text would cut the wait for it.
            return all.find(c => captionMetrics.advanceWidth(c) + 1 <= width) ?? all[all.length - 1];
          }
          color: (acct.modelData.cooling ?? "") !== "" || acct.modelData.tone === "low" ? Theme.keyTone("TODO") : Theme.surfaceMuted
        }
      }
    }
  }
}
