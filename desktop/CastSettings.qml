// OTHER VOICES on the settings page (JuneSheet.qml): the user's, the default clanker's, and each harness's, which its
// clankers have unless they are given their own on their pages. One opens at a time.
import QtQuick
import "board.mjs" as Board

Item {
  id: page
  // The shell's JuneVoice.
  property var voice: null
  property string opened: ""
  implicitHeight: rows.implicitHeight
  Inked { anchors.fill: parent; lift: 2 }
  Column {
    id: rows
    width: parent.width
    Repeater {
      model: [{ who: "user", label: "You" }, { who: "clanker", label: "Default" }].concat(Board.CLANKER_HARNESSES.map(name => ({ who: "harness:" + name, label: name })))
      delegate: Column {
        id: row
        required property var modelData
        required property int index
        readonly property bool open: page.opened === modelData.who
        width: rows.width
        FieldRow {
          objectName: "castRow-" + row.modelData.who
          label: row.modelData.label
          clickable: true
          last: row.open || row.index === Board.CLANKER_HARNESSES.length + 1
          onClicked: page.opened = row.open ? "" : row.modelData.who
          Words {
            width: parent.width; role: "value"; elide: Text.ElideMiddle
            text: row.open ? "" : one.used ? (one.used.who === one.who ? one.used.voice.name : "as the default clanker") : "none"
            color: one.own ? Theme.surfaceInk : Theme.surfaceMuted
          }
        }
        Item {
          visible: row.open
          width: parent.width
          height: one.implicitHeight + 14
          CastVoice { id: one; x: 10; width: parent.width - 20; voice: page.voice; who: row.modelData.who; ink: Theme.surfaceInk; faint: Theme.surfaceMuted }
        }
      }
    }
  }
}
