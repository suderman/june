// The outbox at the foot of the chat, above the compose bar, as the phone's Pending.kt shows it (outbox.mjs pending):
// each message not yet in the conversation and where it stands. Waiting ones say when they were written; a delivered
// one keeps its words until the conversation shows it; a failed one says why in the error colour, with retry (the
// same id, after what waits), edit (back to the draft, to go later with a new id) and delete. Nothing shows when the
// outbox is empty. At most a few rows show; the rest scroll.
import QtQuick
import "flags.mjs" as Flags

Rectangle {
  id: list

  property var entries: []
  signal retry(string id)
  signal edit(string id)
  signal remove(string id)

  visible: entries.length > 0
  height: visible ? Math.min(rows.implicitHeight, 3 * 52) + 12 : 0
  radius: 8
  color: Theme.noteFill
  border.color: Theme.noteLine
  border.width: 1
  clip: true

  Flickable {
    id: flick
    anchors.fill: parent
    anchors.margins: 6
    contentHeight: rows.implicitHeight
    boundsBehavior: Flickable.StopAtBounds
    Glide { view: flick }
    // The newest at the foot, in view.
    contentY: Math.max(0, contentHeight - height)
    Column {
      id: rows
      width: parent.width
      spacing: 4
      Repeater {
        model: list.entries
        delegate: Item {
          id: entryRow
          required property var modelData
          width: rows.width
          height: words.implicitHeight + status.implicitHeight + 4
          Text {
            id: words
            objectName: "pendingWords"
            width: parent.width
            text: Flags.glance(modelData.text)
            maximumLineCount: 2
            elide: Text.ElideRight
            wrapMode: Text.Wrap
            textFormat: Text.PlainText
            font.family: Theme.caption; font.pixelSize: 14
            color: Theme.noteInk
          }
          Row {
            anchors.top: words.bottom
            anchors.topMargin: 2
            width: parent.width
            spacing: 12
            Text {
              id: status
              objectName: "pendingStatus"
              width: parent.width - actions.width - parent.spacing
              text: modelData.status + (modelData.attached > 0 ? " · " + modelData.attached + " attached" : "")
              elide: Text.ElideRight
              textFormat: Text.PlainText
              font.family: Theme.caption; font.pixelSize: 12
              color: modelData.failed ? Theme.accent : Theme.muted
            }
            Row {
              id: actions
              spacing: 12
              Repeater {
                model: (entryRow.modelData.retry ? ["retry"] : []).concat(entryRow.modelData.edit ? ["edit", "delete"] : [])
                delegate: Text {
                  required property string modelData
                  objectName: "pending-" + modelData
                  text: modelData
                  font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 12
                  color: Theme.noteInk
                  MouseArea {
                    anchors.fill: parent
                    anchors.margins: -4
                    cursorShape: Qt.PointingHandCursor
                    onClicked: {
                      const id = entryRow.modelData.id;
                      if (parent.modelData === "retry") list.retry(id);
                      else if (parent.modelData === "edit") list.edit(id);
                      else list.remove(id);
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}
