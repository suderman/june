import QtQuick
import QtQuick.Controls
import "strip.mjs" as Strip

Row {
  id: buttons
  property var voice: null
  required property var dataPanel
  spacing: 6
  Repeater {
    model: buttons.voice?.supported ? Strip.speechItems(buttons.dataPanel).filter(r =>
      buttons.voice.items.some(i => i.id === r.id && !i.streaming && !i.private && !i.error && i.text?.trim())) : []
    delegate: Button {
      id: play
      required property var modelData
      readonly property bool stop: buttons.voice?.status.playing === modelData.id
      text: (stop ? "Stop " : "Play ") + modelData.label
      enabled: buttons.voice?.status.ready === true
      Accessible.name: text + " on " + buttons.voice.output
      height: 32
      width: 96
      background: Rectangle {
        radius: Theme.consoleStyle ? 4 : 16
        color: play.hovered ? Theme.rule : Theme.surface
        border.color: play.activeFocus || play.stop ? Theme.accent : Theme.rule
      }
      contentItem: Text {
        text: play.text; font.family: Theme.lettering; font.pixelSize: 13
        color: Theme.pageInk; horizontalAlignment: Text.AlignHCenter; verticalAlignment: Text.AlignVCenter
      }
      onClicked: buttons.voice.act(stop ? "stop" : "play", modelData.id)
    }
  }
}
