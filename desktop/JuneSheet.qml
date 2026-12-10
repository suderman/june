// June's page, risen as a sheet from the chat masthead or her rail: what she is doing NOW, what she has PROMISED, the
// tasks she is WATCHING (each with its transport key), her SCHEDULE, her IDENTITY files and THIS DEVICE's settings with
// the look switch, one list (june-page.mjs tabs). A watched task opens on the floor; a file opens here, read-only or,
// for the ones the user may change, edited with care and saved only over the version they opened (src/june-page.ts).
import QtQuick
import QtQuick.Controls
import QtQuick.Shapes
import "june-page.mjs" as JunePageData

Sheet {
  id: sheet

  // The shell (shell.qml): pageTabs, pageTab, identity, junePage, look and scheme, and the calls that open and save.
  property var shell: null
  // This device's toggles, drawn under the look switch.
  property Component settings: null
  property bool editing: false

  readonly property var sections: shell?.pageTabs ?? []
  function section(id) { return sections.find(t => t.id === id) ?? ({ rows: [], count: 0, empty: "" }); }
  readonly property var file: shell?.identity ?? ({ name: "" })
  readonly property bool fileOpen: file.name !== ""
  readonly property var fileInfo: (shell?.junePage?.files ?? []).find(f => f.name === file.name) ?? ({ label: file.name, note: "", editable: false })
  readonly property string lookNow: Theme.consoleLook ? "console" : Theme.dark ? "neon" : "paper"

  open: (shell?.pageOpen ?? false) && (shell?.linked ?? false)
  // Put away from an identity file, it goes back to her page under it; from the page, back to the chat (Jon, 2026-12-10).
  onDismissed: if (shell) { if (fileOpen) shell.closeIdentity(); else shell.pageOpen = false; }
  onOpenChanged: {
    if (open) { list.contentY = 0; if (shell?.pageTab === "settings") showSoon.restart(); }
    else { editing = false; if (shell && fileOpen) shell.closeIdentity(); }
  }
  onFileOpenChanged: if (!fileOpen) editing = false
  // Opened for its settings (z): down to THIS DEVICE once the list has laid out.
  Timer { id: showSoon; interval: 0; onTriggered: list.contentY = Math.max(0, Math.min(device.y - 4, list.contentHeight - list.height)) }

  function pickLook(look) {
    if (!shell) return;
    if (look === "console") { shell.look = "console"; return; }
    shell.look = "comic";
    if (look === "neon" && !Theme.dark) shell.scheme = "dark";
    else if (look === "paper" && Theme.dark) shell.scheme = "light";
  }

  // One line of a section, as a pad's stub: a time or a transport key in front, the title, then its detail and meta.
  component Line: Item {
    id: line
    property var row: ({})
    property bool first: false
    property bool keyed: false
    property string lead: ""
    readonly property bool opens: row.open !== null && row.open !== undefined
    width: parent ? parent.width : 0
    implicitHeight: Math.max(40, words.implicitHeight + 16, leadText.visible ? leadText.implicitHeight + 24 : 0)
    Rectangle { visible: !line.first; x: 10; width: line.width - 20; height: 1; color: Theme.rule }
    Rectangle { anchors.fill: parent; anchors.margins: 2; radius: 3; visible: line.opens && hover.containsMouse; color: Qt.alpha(Theme.surfaceInk, 0.05) }
    // A time, or a day and its time on two lines ("tomorrow" over "05:00").
    Words { id: leadText; visible: line.lead !== ""; x: 10; width: 52; y: 12; role: "number"; wrapMode: Text.Wrap; text: line.lead; color: Theme.surfaceMuted }
    StateKey { id: key; visible: line.keyed; x: 10; y: 9; size: 22; orgState: line.row.state ?? "" }
    Column {
      id: words
      x: line.keyed ? key.x + key.width + 10 : line.lead !== "" ? 10 + 52 + 8 : 12
      width: line.width - x - 12
      anchors.verticalCenter: parent.verticalCenter
      spacing: 1
      Words { width: parent.width; role: "row"; wrapMode: Text.Wrap; maximumLineCount: 3; elide: Text.ElideRight; text: line.row.title ?? ""; color: line.row.tone === "you" ? Theme.accent : Theme.surfaceInk }
      Words { visible: text !== ""; width: parent.width; role: "meta"; wrapMode: Text.Wrap; maximumLineCount: 4; elide: Text.ElideRight; text: line.row.detail ?? ""; color: Theme.surfaceInk }
      Words { visible: text !== ""; width: parent.width; role: "meta"; wrapMode: Text.Wrap; text: line.row.meta ?? ""; color: line.row.tone === "you" ? Theme.accent : line.row.tone === "work" ? Theme.tone("AUTO") : Theme.surfaceMuted }
    }
    MouseArea {
      id: hover
      anchors.fill: parent
      enabled: line.opens
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      onClicked: if (line.row.open.task !== undefined) sheet.shell.openAgents(line.row.open.task)
    }
  }

  // A section: its rule, then its lines on a pad, or what it says with none.
  component Part: Column {
    id: part
    property string sectionId: ""
    property string title: ""
    property bool keyed: false
    property bool timed: false
    readonly property var info: sheet.section(sectionId)
    width: parent ? parent.width : 0
    spacing: 8
    SectionRule { width: parent.width; text: part.title; alert: (part.info.you ?? 0) > 0 }
    Words { visible: part.info.rows.length === 0; width: parent.width; leftPadding: 4; role: "meta"; wrapMode: Text.Wrap; text: part.info.empty; color: Theme.muted }
    Pad {
      visible: part.info.rows.length > 0
      Repeater {
        model: part.info.rows
        delegate: Line {
          required property var modelData
          required property int index
          // A schedule line's time is its lead, not its meta again.
          row: part.timed ? Object.assign({}, modelData, { meta: "" }) : modelData
          first: index === 0
          keyed: part.keyed
          lead: part.timed ? modelData.meta : ""
        }
      }
    }
  }

  Item {
    anchors.fill: parent

    Row {
      id: head
      height: 34
      x: 4
      spacing: 8
      TabIcon { anchors.verticalCenter: parent.verticalCenter; width: 24; height: 24; kind: "chat"; on: true; ink: Theme.accent; paper: Theme.paper }
      Words { anchors.verticalCenter: parent.verticalCenter; role: "masthead"; text: (Theme.consoleLook ? "$ " : "") + "her page"; color: Theme.pageInk }
    }

    Flickable {
      id: list
      objectName: "junePageList"
      visible: !sheet.fileOpen
      anchors { left: parent.left; right: parent.right; top: head.bottom; bottom: parent.bottom; topMargin: 8 }
      contentHeight: column.implicitHeight + 16
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      ScrollBar.vertical: ScrollBar {}

      Column {
        id: column
        width: list.width - 10
        spacing: 16

        Part { sectionId: "now"; title: "NOW" }
        Part { sectionId: "promised"; title: "PROMISED · " + sheet.section("promised").rows.length + ((sheet.section("promised").you ?? 0) > 0 ? " · " + sheet.section("promised").you + " ON YOU" : "") }
        Part { sectionId: "watching"; title: "WATCHING · " + sheet.section("watching").rows.length; keyed: true }
        Part { sectionId: "schedule"; title: "SCHEDULE"; timed: true }

        // Her files: solid, the user's to edit; dashed, the ones she rewrites herself.
        Column {
          width: parent.width
          spacing: 8
          SectionRule { width: parent.width; text: "IDENTITY" }
          Words { visible: sheet.section("identity").rows.length === 0; leftPadding: 4; role: "meta"; text: sheet.section("identity").empty; color: Theme.muted }
          Grid {
            id: files
            columns: Math.max(2, Math.min(5, Math.floor(width / 120)))
            width: parent.width
            spacing: 6
            readonly property real cell: (width - spacing * (columns - 1)) / columns
            Repeater {
              model: sheet.shell?.junePage?.files ?? []
              delegate: Item {
                id: tile
                required property var modelData
                objectName: "identity-" + modelData.name
                width: files.cell
                height: 44
                Rectangle {
                  anchors.fill: parent
                  radius: Theme.consoleLook ? 0 : 8
                  color: tileHover.containsMouse ? Qt.alpha(Theme.surfaceInk, 0.06) : Theme.surface
                  border.width: tile.modelData.editable ? 1.5 : 0
                  border.color: Theme.rule
                }
                Shape {
                  visible: !tile.modelData.editable
                  anchors.fill: parent
                  ShapePath {
                    strokeColor: Theme.rule
                    strokeWidth: 1.5
                    strokeStyle: ShapePath.DashLine
                    dashPattern: [3, 3]
                    fillColor: "transparent"
                    PathRectangle { x: 0.75; y: 0.75; width: tile.width - 1.5; height: tile.height - 1.5; radius: Theme.consoleLook ? 0 : 8 }
                  }
                }
                Column {
                  x: 8; anchors.verticalCenter: parent.verticalCenter
                  width: parent.width - 16
                  Words { width: parent.width; role: "number"; elide: Text.ElideRight; text: tile.modelData.label; color: Theme.pageInk }
                  Words { width: parent.width; role: "label"; font.letterSpacing: 0; elide: Text.ElideRight; text: tile.modelData.changed !== undefined ? JunePageData.when(tile.modelData.changed, sheet.shell.pageNow) : "not yet"; color: Theme.muted }
                }
                MouseArea { id: tileHover; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: sheet.shell.openIdentity(tile.modelData.name) }
              }
            }
          }
          Words { visible: (sheet.shell?.junePage?.files ?? []).length > 0; leftPadding: 4; role: "meta"; text: "Solid: yours to edit. Dashed: she rewrites them."; color: Theme.muted }
        }

        Column {
          id: device
          width: parent.width
          spacing: 10
          SectionRule { width: parent.width; text: "THIS DEVICE" }
          Item {
            width: parent.width
            height: 34
            Words { anchors.verticalCenter: parent.verticalCenter; leftPadding: 4; role: "body"; text: "look"; color: Theme.pageInk }
            SectionBar {
              objectName: "lookSwitch"
              anchors.right: parent.right
              anchors.verticalCenter: parent.verticalCenter
              width: Theme.consoleLook ? 300 : 252
              sections: [{ id: "neon", label: "neon" }, { id: "paper", label: "paper" }, { id: "console", label: "console" }]
              current: sheet.lookNow
              onPicked: id => sheet.pickLook(id)
            }
          }
          Loader { width: parent.width; active: sheet.settings !== null; sourceComponent: sheet.settings }
        }
      }
    }

    // An identity file: read, or edited with care.
    Item {
      visible: sheet.fileOpen
      anchors { left: parent.left; right: parent.right; top: head.bottom; bottom: parent.bottom; margins: 6; topMargin: 10 }
      Row {
        id: fileHead
        width: parent.width
        spacing: 14
        Text {
          text: "‹ " + sheet.fileInfo.label
          font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.body.size
          color: Theme.pageInk
          MouseArea { anchors.fill: parent; anchors.margins: -4; cursorShape: Qt.PointingHandCursor; onClicked: sheet.shell.closeIdentity() }
        }
        Text {
          anchors.baseline: parent.children[0].baseline
          text: sheet.file.busy ? "…" : sheet.file.notice !== "" ? sheet.file.notice : sheet.editing ? "editing: saved only over the version you opened" : sheet.fileInfo.editable ? "" : "read-only"
          font.family: Theme.caption; font.pixelSize: Theme.type.meta.size
          color: sheet.file.notice !== "" && sheet.file.notice !== "saved" ? Theme.accent : Theme.muted
        }
      }
      Row {
        anchors.right: parent.right
        anchors.top: parent.top
        spacing: 14
        visible: sheet.fileInfo.editable && !sheet.file.truncated && !sheet.file.busy
        Text {
          text: sheet.editing ? "cancel" : "edit"
          font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.meta.size
          color: Theme.muted
          MouseArea {
            anchors.fill: parent; anchors.margins: -4; cursorShape: Qt.PointingHandCursor
            onClicked: { if (sheet.editing) text.text = sheet.file.text; sheet.editing = !sheet.editing; }
          }
        }
        Text {
          visible: sheet.editing
          text: "save"
          font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.meta.size
          color: Theme.accent
          MouseArea {
            anchors.fill: parent; anchors.margins: -4; cursorShape: Qt.PointingHandCursor
            onClicked: { sheet.shell.saveIdentity(text.text); sheet.editing = false; }
          }
        }
      }
      Text {
        id: fileNote
        anchors.top: fileHead.bottom
        anchors.topMargin: 4
        width: parent.width
        text: sheet.fileInfo.note + (sheet.file.truncated ? " · showing the newest part of a long file" : "")
        wrapMode: Text.WordWrap
        font.family: Theme.caption; font.pixelSize: Theme.type.meta.size
        color: Theme.muted
      }
      ScrollView {
        anchors { left: parent.left; right: parent.right; top: fileNote.bottom; bottom: parent.bottom; topMargin: 10 }
        clip: true
        TextArea {
          id: text
          text: sheet.file.text
          readOnly: !sheet.editing
          wrapMode: TextEdit.Wrap
          selectByMouse: true
          font.family: "monospace"; font.pixelSize: Theme.type.meta.size
          color: Theme.pageInk
          background: Rectangle { color: sheet.editing ? Theme.balloon : "transparent"; border.color: sheet.editing ? Theme.rule : "transparent"; radius: 6 }
        }
      }
    }
  }
}
