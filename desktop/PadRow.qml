// A pad's row: one ruled line of a pad with its LEAD (a time or day) in a column, a clanker for HARNESS, its title,
// a quoted last word and its meta. A STAMP that is an Org state is drawn as its transport key left of the title, after
// the lead, as the task sheet keeps it; `stateKey` asks for one on a row with no state too (an asterisk). Any other
// stamp, such as OFFLINE, stays a stamp at the end. Rows without a lead, key or stamp take no space for one. TRAIL, a
// time the desk keeps at the right end so the key keeps the left, takes room only on the rows that have one. The lead
// and the key sit on the title's first line, not the row's middle (Jon, 2026-12-10), as a ticket's key sits by its
// heading. A clanker on a row with a key stands under it, in the key's column, so the titles line up (Jon, 2026-12-14).
// Clicking says clicked() when the row opens somewhere.
import QtQuick

Item {
  id: padRow
  property string title: ""
  property string meta: ""
  property string lead: ""
  property real leadWidth: 0
  property string trail: ""
  property string harness: ""
  property real artSize: 28
  property string stamp: ""
  property bool stateKey: ["TODO", "AUTO", "WORK", "LOOK", "HOLD", "DONE"].includes(stamp)
  // An agent is at the row's task right now: its WORK key flashes (StateKey.qml).
  property bool working: false
  property string quote: ""
  property bool overdue: false
  property bool first: false
  property bool opens: true
  property bool selected: false
  // A button at the row's right end, such as an archived task's restore; empty draws none.
  property string action: ""
  property alias workspace: hover.workspace
  property alias task: hover.task
  property alias source: hover.source
  // Its place in a board that moves (Settle.qml).
  property string settleKey: ""
  property var settling: null
  property bool settleLands: true
  readonly property string settleState: stateKey ? stamp : ""
  function turnKey(from) { key.turn(from); }
  onSelectedChanged: if (selected && workspace && task !== "") workspace.from = { item: padRow, task: task }
  signal clicked()
  signal actionClicked()
  width: parent ? parent.width : 0
  readonly property bool stacked: key.visible && harness !== ""
  implicitHeight: Math.max(40, lines.implicitHeight + 16, stacked ? art.y + art.height + 8 : 0)
  // The middle of the title's first line, in the row.
  readonly property real firstLine: lines.y + titleText.lineHeight / 2
  // The top of the title's capitals, where the key's top sits (Jon, 2026-12-10: centred on the line box, the key rode
  // a little above the words), a pixel lower, since a square's hard edge reads higher than a letter's on the same line.
  readonly property real firstCap: lines.y + titleText.baselineOffset - titleMetrics.tightBoundingRect("H").height + 1
  FontMetrics { id: titleMetrics; font: titleText.font }

  Rectangle { visible: !padRow.first; x: 10; width: padRow.width - 20; height: 1; color: Theme.rule }
  Rectangle {
    anchors.fill: parent
    anchors.margins: 2
    radius: 3
    visible: padRow.selected || (padRow.opens && hover.containsMouse)
    color: padRow.selected ? Qt.alpha(Theme.accent, 0.14) : Qt.alpha(Theme.surfaceInk, 0.05)
  }
  Rectangle {
    visible: padRow.selected
    x: 2; y: 4; width: 3; height: parent.height - 8; radius: 1.5
    color: Theme.accent
  }
  Words {
    id: leadText
    visible: padRow.leadWidth > 0
    x: 10
    width: padRow.leadWidth
    y: padRow.firstLine - height / 2
    role: "number"
    text: padRow.lead
    color: padRow.overdue ? Theme.accent : Theme.surfaceMuted
  }
  StateKey {
    id: key
    visible: padRow.stateKey
    x: padRow.leadWidth > 0 ? 10 + padRow.leadWidth + 8 : 10
    y: Math.round(padRow.firstCap)
    size: 22
    orgState: padRow.stamp
    working: padRow.working
  }
  Clanker {
    id: art
    visible: padRow.harness !== ""
    x: padRow.stacked ? key.x + (key.width - width) / 2 : padRow.leadWidth > 0 ? 10 + padRow.leadWidth + 8 : 10
    y: padRow.stacked ? key.y + key.height + 4 : (padRow.height - height) / 2
    size: padRow.stacked ? Math.min(24, padRow.artSize) : padRow.artSize
    claws: padRow.artSize >= 30
    harness: padRow.harness !== "" ? padRow.harness : "other"
  }
  Column {
    id: lines
    x: key.visible ? key.x + key.width + 10 : padRow.harness !== "" ? art.x + art.width + 8 : padRow.leadWidth > 0 ? 10 + padRow.leadWidth + 8 : 10
    width: padRow.width - x - (stamped.visible ? stamped.width + 18 : 10) - (trailText.visible ? trailText.width + 10 : 0) - (actionButton.visible ? actionButton.width + 10 : 0)
    // From the top where the clanker may set the row's height, as the key and it are placed from the title.
    y: padRow.stacked ? 8 : (padRow.height - height) / 2
    spacing: 1
    Words { id: titleText; width: parent.width; role: "row"; wrapMode: Text.Wrap; maximumLineCount: 3; elide: Text.ElideRight; text: padRow.title }
    Words { visible: padRow.quote !== ""; width: parent.width; role: "lettering"; font.pixelSize: Theme.type.meta.size * 1.1; wrapMode: Text.Wrap; maximumLineCount: 3; elide: Text.ElideRight; text: "“" + padRow.quote + "”"; color: Theme.surfaceMuted }
    Words { visible: padRow.meta !== ""; width: parent.width; role: "meta"; elide: Text.ElideRight; text: padRow.meta; color: padRow.overdue ? Theme.accent : Theme.surfaceMuted }
  }
  Words {
    id: trailText
    visible: padRow.trail !== ""
    anchors.right: actionButton.visible ? actionButton.left : stamped.visible ? stamped.left : parent.right
    anchors.rightMargin: actionButton.visible || stamped.visible ? 8 : 10
    anchors.verticalCenter: parent.verticalCenter
    role: "number"
    text: padRow.trail
    color: padRow.overdue ? Theme.accent : Theme.surfaceMuted
  }
  Stamp {
    id: stamped
    visible: padRow.stamp !== "" && !padRow.stateKey
    anchors.right: parent.right
    anchors.rightMargin: 10
    anchors.verticalCenter: parent.verticalCenter
    text: padRow.stamp
    tone: Theme.tone(padRow.stamp)
  }
  TaskHit { id: hover; enabled: padRow.opens; onClicked: padRow.clicked() }
  // Over the row's own click, so it takes its own.
  Rectangle {
    id: actionButton
    visible: padRow.action !== ""
    anchors.right: stamped.visible ? stamped.left : parent.right
    anchors.rightMargin: stamped.visible ? 8 : 10
    anchors.verticalCenter: parent.verticalCenter
    width: actionText.implicitWidth + 20
    height: actionText.implicitHeight + 10
    radius: Theme.consoleStyle ? 0 : 6
    color: actionHover.containsMouse ? Qt.alpha(Theme.accent, 0.12) : "transparent"
    border.color: Theme.rule
    border.width: 1.5
    Words { id: actionText; anchors.centerIn: parent; role: "meta"; text: padRow.action; color: Theme.chipInk }
    MouseArea { id: actionHover; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: padRow.actionClicked() }
  }
}
