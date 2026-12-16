// A docket stub: one ruled line of a pad with its LEAD (a time or day) in a column, a clanker for HARNESS, its title,
// a quoted last word and its meta. A STAMP that is an Org state is drawn as its transport key left of the title, after
// the lead, as the task sheet keeps it; `stateKey` asks for one on a row with no state too (an asterisk). Any other
// stamp, such as OFFLINE, stays a stamp at the end. Rows without a lead, key or stamp take no space for one. TRAIL, a
// time the desk keeps at the right end so the key keeps the left, takes room only on the rows that have one. The lead
// and the key sit on the title's first line, not the row's middle (Jon, 2026-12-10), as a ticket's key sits by its
// heading. A clanker on a row with a key stands under it, in the key's column, so the titles line up (Jon, 2026-12-14).
// Clicking says clicked() when the row opens somewhere.
import QtQuick

Item {
  id: stub
  property string title: ""
  property string meta: ""
  property string lead: ""
  property real leadWidth: 0
  property string trail: ""
  property string harness: ""
  property real artSize: 28
  property string stamp: ""
  property bool stateKey: ["TODO", "AUTO", "PROG", "EVAL", "HOLD", "DONE"].includes(stamp)
  // An agent is at the row's task right now: its PROG key flashes (StateKey.qml).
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

  Rectangle { visible: !stub.first; x: 10; width: stub.width - 20; height: 1; color: Theme.rule }
  Rectangle {
    anchors.fill: parent
    anchors.margins: 2
    radius: 3
    visible: stub.selected || (stub.opens && hover.containsMouse)
    color: stub.selected ? Qt.alpha(Theme.accent, 0.14) : Qt.alpha(Theme.surfaceInk, 0.05)
  }
  Rectangle {
    visible: stub.selected
    x: 2; y: 4; width: 3; height: parent.height - 8; radius: 1.5
    color: Theme.accent
  }
  Words {
    id: leadText
    visible: stub.leadWidth > 0
    x: 10
    width: stub.leadWidth
    y: stub.firstLine - height / 2
    role: "number"
    text: stub.lead
    color: stub.overdue ? Theme.accent : Theme.surfaceMuted
  }
  StateKey {
    id: key
    visible: stub.stateKey
    x: stub.leadWidth > 0 ? 10 + stub.leadWidth + 8 : 10
    y: Math.round(stub.firstCap)
    size: 22
    orgState: stub.stamp
    working: stub.working
  }
  Clanker {
    id: art
    visible: stub.harness !== ""
    x: stub.stacked ? key.x + (key.width - width) / 2 : stub.leadWidth > 0 ? 10 + stub.leadWidth + 8 : 10
    y: stub.stacked ? key.y + key.height + 4 : (stub.height - height) / 2
    size: stub.stacked ? Math.min(24, stub.artSize) : stub.artSize
    claws: stub.artSize >= 30
    harness: stub.harness !== "" ? stub.harness : "other"
  }
  Column {
    id: lines
    x: key.visible ? key.x + key.width + 10 : stub.harness !== "" ? art.x + art.width + 8 : stub.leadWidth > 0 ? 10 + stub.leadWidth + 8 : 10
    width: stub.width - x - (stamped.visible ? stamped.width + 18 : 10) - (trailText.visible ? trailText.width + 10 : 0) - (actionButton.visible ? actionButton.width + 10 : 0)
    // From the top where the clanker may set the row's height, as the key and it are placed from the title.
    y: stub.stacked ? 8 : (stub.height - height) / 2
    spacing: 1
    Words { id: titleText; width: parent.width; role: "row"; wrapMode: Text.Wrap; maximumLineCount: 3; elide: Text.ElideRight; text: stub.title }
    Words { visible: stub.quote !== ""; width: parent.width; role: "lettering"; font.pixelSize: Theme.type.meta.size * 1.1; wrapMode: Text.Wrap; maximumLineCount: 3; elide: Text.ElideRight; text: "“" + stub.quote + "”"; color: Theme.surfaceMuted }
    Words { visible: stub.meta !== ""; width: parent.width; role: "meta"; elide: Text.ElideRight; text: stub.meta; color: stub.overdue ? Theme.accent : Theme.surfaceMuted }
  }
  Words {
    id: trailText
    visible: stub.trail !== ""
    anchors.right: actionButton.visible ? actionButton.left : stamped.visible ? stamped.left : parent.right
    anchors.rightMargin: actionButton.visible || stamped.visible ? 8 : 10
    anchors.verticalCenter: parent.verticalCenter
    role: "number"
    text: stub.trail
    color: stub.overdue ? Theme.accent : Theme.surfaceMuted
  }
  Stamp {
    id: stamped
    visible: stub.stamp !== "" && !stub.stateKey
    anchors.right: parent.right
    anchors.rightMargin: 10
    anchors.verticalCenter: parent.verticalCenter
    text: stub.stamp
    tone: Theme.tone(stub.stamp)
  }
  TaskHit { id: hover; enabled: stub.opens; onClicked: stub.clicked() }
  // Over the row's own click, so it takes its own.
  Rectangle {
    id: actionButton
    visible: stub.action !== ""
    anchors.right: stamped.visible ? stamped.left : parent.right
    anchors.rightMargin: stamped.visible ? 8 : 10
    anchors.verticalCenter: parent.verticalCenter
    width: actionText.implicitWidth + 20
    height: actionText.implicitHeight + 10
    radius: Theme.consoleLook ? 0 : 6
    color: actionHover.containsMouse ? Qt.alpha(Theme.accent, 0.12) : "transparent"
    border.color: Theme.rule
    border.width: 1.5
    Words { id: actionText; anchors.centerIn: parent; role: "meta"; text: stub.action; color: Theme.chipInk }
    MouseArea { id: actionHover; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: stub.actionClicked() }
  }
}
