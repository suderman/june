// The files looked at lately, at the foot of the open page's list (TaskWorkspace.qml; files.mjs): the last three, or all
// of them by day. A press shows one in the gallery, or brings its own window forward; × takes it off.
import QtQuick
import "files.mjs" as Files
import "board.mjs" as Board

Item {
  id: recent
  property var work: null
  property string query: ""
  // The most it may take of the list's height.
  property real room: 400
  property bool all: false
  readonly property var shell: work.shell
  readonly property var files: shell.syncedTaskbar?.files ?? []
  readonly property var found: Files.matchingFiles(files, query)
  readonly property bool seeking: query.trim() !== ""
  readonly property bool whole: all || seeking
  property real now: Date.now()
  onFilesChanged: now = Date.now()
  onVisibleChanged: { now = Date.now(); if (!visible) all = false; }
  Timer { interval: 60000; repeat: true; running: recent.visible; onTriggered: recent.now = Date.now() }
  visible: found.length > 0
  implicitHeight: visible ? head.height + Math.min(rows.contentHeight, Math.max(50, room - head.height)) : 0
  function pick(file) {
    const frame = (shell.frames ?? {})[file.key];
    if (frame) shell.focusFrame(frame); else work.looked(Files.fileItem(file, shell.media ?? "", shell.attached ?? ""));
  }

  Rectangle { width: parent.width; height: 1; color: Theme.rule }
  Item {
    id: head
    width: parent.width
    height: 36
    Words { id: title; x: 8; anchors.verticalCenter: parent.verticalCenter; role: "section"; color: Theme.muted; text: Theme.consoleStyle ? "recent files" : "RECENT FILES" }
    Words {
      objectName: "recentAll"
      visible: !recent.seeking && (recent.all || recent.files.length > 3)
      anchors { right: parent.right; rightMargin: 10; verticalCenter: parent.verticalCenter }
      role: "meta"
      font.weight: Font.Bold
      font.underline: more.containsMouse
      color: Theme.accent
      text: recent.all ? "fewer" : "all " + recent.files.length
      MouseArea {
        id: more
        anchors.fill: parent; anchors.margins: -8
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        Accessible.role: Accessible.Button
        Accessible.name: recent.all ? "Show the last three files" : "Show all recent files"
        Accessible.onPressAction: clicked(null)
        onClicked: recent.all = !recent.all
      }
    }
  }
  ListView {
    id: rows
    objectName: "recentRows"
    anchors { top: head.bottom; left: parent.left; right: parent.right; bottom: parent.bottom }
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    model: recent.whole ? recent.found : recent.found.slice(0, 3)
    delegate: Item {
      id: row
      objectName: "recentRow"
      required property var modelData
      required property int index
      readonly property string name: modelData.name
      readonly property string day: recent.whole ? Files.seenDay(modelData.at, recent.now) : ""
      readonly property bool dayStarts: day !== "" && (index === 0 || Files.seenDay(recent.found[index - 1]?.at ?? 0, recent.now) !== day)
      readonly property bool away: (recent.shell.frames ?? {})[modelData.key] !== undefined
      width: rows.width
      height: (dayStarts ? 24 : 0) + 48
      Words { visible: row.dayStarts; x: 8; y: 3; role: "meta"; color: Theme.muted; text: row.day }
      Item {
        anchors { left: parent.left; right: parent.right; bottom: parent.bottom }
        height: 48
        Rectangle { anchors.fill: parent; anchors.topMargin: 1; anchors.bottomMargin: 1; radius: Theme.consoleStyle ? 0 : 10; color: Qt.alpha(Theme.pageInk, hit.containsMouse || shut.containsMouse ? 0.05 : 0) }
        Rectangle {
          x: 9; y: 11; width: 26; height: 26; radius: Theme.consoleStyle ? 0 : 4
          color: "#1b1e2b"; border.width: 1; border.color: Theme.rule
          clip: true
          Image {
            id: thumb
            anchors.fill: parent; anchors.margins: 1
            visible: status === Image.Ready
            fillMode: Image.PreserveAspectCrop
            asynchronous: true
            sourceSize.width: 56; sourceSize.height: 56
            source: row.modelData.kind === "picture" ? Files.fileItem(row.modelData, recent.shell.media ?? "", recent.shell.attached ?? "").url : ""
          }
          Text { visible: thumb.status !== Image.Ready; anchors.centerIn: parent; color: "#e4e8f2"; font.pixelSize: 12; font.bold: true; text: Files.FILE_MARKS[row.modelData.kind] ?? "▤" }
        }
        Column {
          x: 44
          anchors.verticalCenter: parent.verticalCenter
          width: parent.width - x - 34
          Words { width: parent.width; role: "row"; color: Theme.pageInk; elide: Text.ElideMiddle; maximumLineCount: 1; textFormat: Text.PlainText; text: row.name }
          Words { width: parent.width; role: "meta"; color: Theme.muted; elide: Text.ElideRight; textFormat: Text.PlainText; text: [Board.agoWords(row.modelData.at, recent.now), row.modelData.from ?? ""].filter(Boolean).join(" · ") }
        }
        Words { objectName: "recentAway"; visible: row.away && !shut.visible; anchors { right: parent.right; rightMargin: 10; verticalCenter: parent.verticalCenter } color: Theme.muted; font.pixelSize: 16; text: "↗" }
        MouseArea {
          id: hit
          anchors.fill: parent
          hoverEnabled: true
          cursorShape: Qt.PointingHandCursor
          Accessible.role: Accessible.Button
          Accessible.name: row.name + (row.away ? ", in its own window" : "")
          Accessible.onPressAction: clicked(null)
          onClicked: recent.pick(row.modelData)
        }
        TaskTool {
          id: shut
          objectName: "recentForget"
          anchors { right: parent.right; rightMargin: 4; verticalCenter: parent.verticalCenter }
          width: 28; height: 28
          visible: hit.containsMouse || containsMouse
          label: "Take it off recent files"
          symbol: "×"
          onClicked: recent.work.pushTaskbar({ action: "forget", key: row.modelData.key })
        }
      }
    }
  }
}
