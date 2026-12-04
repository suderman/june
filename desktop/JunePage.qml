// June's page, opened from the status line: what she does behind the scenes (now, promised, watching, schedule), her
// identity files, and this device's settings, as tabs (june-page.mjs tabs). A row with a task opens it on the Agents
// board; a file opens here, read-only or, for the ones the user may change, edited with care and saved only over the
// version they opened (src/june-page.ts).
import QtQuick
import QtQuick.Controls

Rectangle {
  id: page

  // The shell (shell.qml): pageTabs, pageTab, identity and the calls that open and save.
  property var shell: null
  // This device's settings, drawn as the last tab.
  property Component settings: null
  property bool editing: false

  readonly property var tabsShown: (shell?.pageTabs ?? []).concat(settings ? [{ id: "settings", label: "settings", count: 0, rows: [], empty: "" }] : [])
  readonly property var current: tabsShown.find(t => t.id === (shell?.pageTab ?? "now")) ?? tabsShown[0]
  readonly property var file: shell?.identity ?? ({ name: "" })
  readonly property bool fileOpen: (shell?.pageTab ?? "") === "identity" && file.name !== ""
  readonly property var fileInfo: (shell?.junePage?.files ?? []).find(f => f.name === file.name) ?? ({ label: file.name, note: "", editable: false })

  radius: Theme.consoleLook ? 0 : 10
  color: Theme.surface
  border.color: Theme.rule
  border.width: 1
  implicitHeight: 480

  onFileOpenChanged: if (!fileOpen) editing = false

  SectionBar {
    id: bar
    anchors { left: parent.left; right: parent.right; top: parent.top; margins: 10 }
    sections: page.tabsShown.map(t => ({ id: t.id, label: t.label + (t.you > 0 ? " · " + t.you : t.count > 0 ? " " + t.count : "") }))
    current: page.current?.id ?? "now"
    onPicked: id => { if (page.shell) { page.shell.pageTab = id; if (id !== "identity" || page.file.name !== "") page.shell.closeIdentity(); } }
  }

  // The rows of the tab on show.
  Flickable {
    id: list
    visible: !page.fileOpen && page.current?.id !== "settings"
    anchors { left: parent.left; right: parent.right; top: bar.bottom; bottom: parent.bottom; margins: 14; topMargin: 12 }
    contentHeight: rows.implicitHeight
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    ScrollBar.vertical: ScrollBar {}
    Column {
      id: rows
      width: list.width - 8
      spacing: 14
      Text {
        visible: (page.current?.rows ?? []).length === 0
        width: parent.width
        text: page.current?.empty ?? ""
        wrapMode: Text.WordWrap
        font.family: Theme.caption; font.pixelSize: Theme.type.meta.size
        color: Theme.muted
      }
      Repeater {
        model: page.current?.rows ?? []
        delegate: Item {
          id: row
          required property var modelData
          width: rows.width
          height: cells.implicitHeight
          readonly property bool opens: modelData.open !== null && modelData.open !== undefined
          Column {
          id: cells
          width: parent.width
          spacing: 3
          Text {
            width: parent.width
            text: row.modelData.title + (row.opens ? "  ›" : "")
            wrapMode: Text.WordWrap
            font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.body.size
            color: row.modelData.tone === "you" ? Theme.accent : Theme.pageInk
          }
          Text {
            visible: text !== ""
            width: parent.width
            text: row.modelData.detail
            wrapMode: Text.WordWrap
            font.family: Theme.caption; font.pixelSize: Theme.type.meta.size
            color: Theme.pageInk
          }
          Text {
            visible: text !== ""
            width: parent.width
            text: row.modelData.meta
            wrapMode: Text.WordWrap
            font.family: Theme.caption; font.pixelSize: Theme.type.meta.size
            color: row.modelData.tone === "work" ? Theme.consoleBusy : Theme.muted
          }
          }
          MouseArea {
            anchors.fill: parent
            enabled: row.opens
            cursorShape: enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
            onClicked: {
              if (row.modelData.open.task !== undefined) page.shell.openAgents(row.modelData.open.task);
              else if (row.modelData.open.file !== undefined) page.shell.openIdentity(row.modelData.open.file);
            }
          }
        }
      }
    }
  }

  // An identity file: read, or edited with care.
  Item {
    visible: page.fileOpen
    anchors { left: parent.left; right: parent.right; top: bar.bottom; bottom: parent.bottom; margins: 14; topMargin: 12 }
    Row {
      id: fileHead
      width: parent.width
      spacing: 14
      Text {
        text: "‹ " + page.fileInfo.label
        font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.body.size
        color: Theme.pageInk
        MouseArea { anchors.fill: parent; anchors.margins: -4; cursorShape: Qt.PointingHandCursor; onClicked: page.shell.closeIdentity() }
      }
      Text {
        anchors.baseline: parent.children[0].baseline
        text: page.file.busy ? "…" : page.file.notice !== "" ? page.file.notice : page.editing ? "editing: saved only over the version you opened" : page.fileInfo.editable ? "" : "read-only"
        font.family: Theme.caption; font.pixelSize: Theme.type.meta.size
        color: page.file.notice !== "" && page.file.notice !== "saved" ? Theme.accent : Theme.muted
      }
    }
    Row {
      anchors.right: parent.right
      anchors.top: parent.top
      spacing: 14
      visible: page.fileInfo.editable && !page.file.truncated && !page.file.busy
      Text {
        text: page.editing ? "cancel" : "edit"
        font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.meta.size
        color: Theme.muted
        MouseArea {
          anchors.fill: parent; anchors.margins: -4; cursorShape: Qt.PointingHandCursor
          onClicked: { if (page.editing) text.text = page.file.text; page.editing = !page.editing; }
        }
      }
      Text {
        visible: page.editing
        text: "save"
        font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.meta.size
        color: Theme.accent
        MouseArea {
          anchors.fill: parent; anchors.margins: -4; cursorShape: Qt.PointingHandCursor
          onClicked: { page.shell.saveIdentity(text.text); page.editing = false; }
        }
      }
    }
    Text {
      id: fileNote
      anchors.top: fileHead.bottom
      anchors.topMargin: 4
      width: parent.width
      text: page.fileInfo.note + (page.file.truncated ? " · showing the newest part of a long file" : "")
      wrapMode: Text.WordWrap
      font.family: Theme.caption; font.pixelSize: Theme.type.meta.size
      color: Theme.muted
    }
    ScrollView {
      anchors { left: parent.left; right: parent.right; top: fileNote.bottom; bottom: parent.bottom; topMargin: 10 }
      clip: true
      TextArea {
        id: text
        text: page.file.text
        readOnly: !page.editing
        wrapMode: TextEdit.Wrap
        selectByMouse: true
        font.family: "monospace"; font.pixelSize: Theme.type.meta.size
        color: Theme.pageInk
        background: Rectangle { color: page.editing ? Theme.balloon : "transparent"; border.color: page.editing ? Theme.rule : "transparent"; radius: 6 }
      }
    }
  }

  Loader {
    visible: page.current?.id === "settings"
    active: page.settings !== null
    sourceComponent: page.settings
    anchors { left: parent.left; right: parent.right; top: bar.bottom; margins: 14; topMargin: 14 }
  }
}
