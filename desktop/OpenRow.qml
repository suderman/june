// A row of the open page's list (TaskWorkspace.qml): a task's state key, title, project and who has it, or a file's
// picture and name. It says when the task asks something and when it is in a window of its own (↗), and offers × under the
// pointer or while it is the one on show. Dragged up or down, it moves in the list.
import QtQuick
import "board.mjs" as Board

Item {
  id: row
  required property var ticket
  required property int index
  property var work: null
  readonly property var list: ListView.view
  property string query: ""
  objectName: "openRow"
  readonly property bool isMedia: ticket?.isMedia ?? false
  readonly property bool chosen: work.onShow === ticket
  readonly property bool keyed: chosen && work.hasKeys
  readonly property bool found: query.trim() === "" || (ticket?.matches(query.trim()) ?? false)
  readonly property var task: ticket?.taskEntry ?? null
  readonly property bool asks: !isMedia && task?.asked !== undefined && task?.asked !== null
  readonly property string title: ticket?.taskTitle ?? ""
  // Tasks of the same title (a calendar entry's days) tell themselves apart by the day (Jon, 2026-12-15).
  readonly property string day: isMedia || title === "" || work.listed.filter(c => !c.isMedia && c.taskTitle === title).length < 2 ? ""
    : (ticket?.taskDayLabel ?? "").split(" · ")[0].replace(/ \d{1,2}:\d{2}(–\d{1,2}:\d{2})?$/, "")
  readonly property string who: isMedia ? "" : Board.assignedAgents(task).map(a => (work.shell.clankerCards ?? []).find(c => c.slug === a)?.name ?? a).join(", ")
  width: list?.width ?? 0
  height: found ? Math.max(38, words.implicitHeight) + 17 : 0
  visible: found
  property bool held: false
  property real grab
  property real pointer
  z: held ? 5 : 1
  transform: Translate {
    y: row.held ? row.pointer - row.grab + row.list.contentY - row.y : 0
    Behavior on y { enabled: !row.held && row.work.motion; NumberAnimation { duration: 95; easing.type: Easing.OutCubic } }
  }
  // Past the middle of another row, it takes that one's place.
  function place() {
    const at = list.contentY + pointer, to = list.indexAt(20, at), other = to < 0 || to === index ? null : list.itemAtIndex(to);
    if (other && (to < index ? at < other.y + other.height / 2 : at > other.y + other.height / 2)) work.reorder(ticket, other.ticket);
  }
  Timer {
    interval: 16; repeat: true; running: row.held
    onTriggered: {
      const way = row.pointer < 22 ? -9 : row.pointer > row.list.height - 22 ? 9 : 0;
      if (!way) return;
      row.list.contentY = row.list.originY + Math.max(0, Math.min(row.list.contentHeight - row.list.height, row.list.contentY - row.list.originY + way));
      row.place();
    }
  }
  Rectangle {
    anchors.fill: parent
    anchors.topMargin: 1; anchors.bottomMargin: 1
    radius: Theme.consoleStyle ? 0 : 10
    color: row.chosen || row.held ? Qt.tint(Theme.paper, Qt.alpha(Theme.accent, row.held ? 0.28 : 0.12)) : Qt.alpha(Theme.pageInk, hit.containsMouse || shut.containsMouse ? 0.05 : 0)
    border.width: row.keyed || row.held ? 2 : row.chosen ? 1 : 0
    border.color: Theme.accent
  }
  StateKey { visible: !row.isMedia; x: 9; y: 9; orgState: row.ticket?.taskState ?? ""; working: (row.work.shell.agentsBoard?.workers ?? []).some(w => w.taskKey === row.ticket?.key && w.status === "working") }
  Rectangle {
    visible: row.isMedia
    x: 9; y: 9
    width: 22; height: 22; radius: 4
    color: row.ticket?.mediaKind === "evidence" ? (row.ticket?.page?.evidenceLook?.mine ?? "#2a6f4e") : "#1b1e2b"
    border.width: 1; border.color: Theme.rule
    clip: true
    Image {
      id: thumb
      anchors.fill: parent; anchors.margins: 1
      visible: status === Image.Ready
      fillMode: Image.PreserveAspectCrop
      asynchronous: true
      sourceSize.width: 48; sourceSize.height: 48
      source: row.isMedia ? (row.ticket?.mediaThumb ?? "") : ""
    }
    Text {
      visible: thumb.status !== Image.Ready
      anchors.centerIn: parent
      color: row.ticket?.mediaKind === "evidence" ? (row.ticket?.page?.evidenceLook?.mineInk ?? "#ffffff") : "#e4e8f2"
      font.pixelSize: 11; font.bold: true
      text: {
        const k = row.ticket?.mediaKind ?? "", s = row.ticket?.page?.evidenceSource ?? "";
        return k === "evidence" ? ({ email: "✉", calendar: "◫", slack: "#" })[s] ?? "◈" : ({ pdf: "P", video: "▶", audio: "♪", text: "≡", html: "≡" })[k] ?? "▣";
      }
    }
  }
  Column {
    id: words
    x: 42
    y: 8
    width: row.width - x - 8 - Math.max(26, mark.visible ? mark.width + 4 : 0)
    Words {
      width: parent.width
      role: "row"
      color: Theme.pageInk
      wrapMode: Text.Wrap; maximumLineCount: 2; elide: Text.ElideRight
      textFormat: Text.PlainText
      text: row.title + (row.day !== "" ? " · " + row.day : "")
    }
    Words {
      width: parent.width
      role: "meta"
      color: Theme.muted
      elide: Text.ElideRight
      textFormat: Text.PlainText
      text: row.isMedia ? row.ticket?.mediaKind ?? "" : [row.task?.project ?? "", row.who].filter(Boolean).join(" · ")
    }
  }
  Words {
    id: mark
    objectName: "openRowMark"
    visible: text !== "" && !shut.visible
    anchors.right: parent.right; anchors.rightMargin: 10
    y: 9
    role: "meta"
    font.weight: Font.Bold
    color: row.asks && !row.ticket?.away ? Theme.accent : Theme.muted
    font.pixelSize: row.ticket?.away ? 16 : Theme.type.meta.size
    text: row.ticket?.away ? "↗" : row.asks ? "asks" : ""
  }
  MouseArea {
    id: hit
    anchors.fill: parent
    acceptedButtons: Qt.LeftButton | Qt.MiddleButton
    hoverEnabled: true
    cursorShape: row.held ? Qt.ClosedHandCursor : Qt.PointingHandCursor
    preventStealing: true
    Accessible.role: Accessible.Button
    Accessible.name: row.title + (row.ticket?.away ? ", in its own window" : "")
    Accessible.onPressAction: row.work.pick(row.ticket)
    onPressed: mouse => row.grab = mouse.y
    onPositionChanged: mouse => {
      if (!(pressedButtons & Qt.LeftButton) || row.query.trim() !== "") return;
      const y = mapToItem(row.list, mouse.x, mouse.y).y;
      if (!row.held && Math.abs(y - row.grab + row.list.contentY - row.y) < 6) return;
      row.pointer = y;
      row.held = true;
      row.place();
    }
    onCanceled: row.held = false
    onReleased: mouse => {
      if (row.held) { row.held = false; return; }
      if (!containsMouse) return;
      if (mouse.button === Qt.MiddleButton) row.work.dismiss(row.ticket); else row.work.pick(row.ticket);
    }
  }
  TaskTool {
    id: shut
    objectName: "openRowClose"
    anchors.right: parent.right; anchors.rightMargin: 4
    y: 4
    width: 28; height: 28
    visible: !row.held && (hit.containsMouse || containsMouse || (row.chosen && !row.ticket?.away))
    label: "Take it off the list"
    symbol: "×"
    onClicked: row.work.dismiss(row.ticket)
  }
}
