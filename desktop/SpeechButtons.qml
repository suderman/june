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
      // A held Stop must never become Play when playback ends or the route changes.
      readonly property string version: buttons.voice?.status.version ?? ""
      property var gesture: null
      // Some keyboards repeat presses, others send release/press pairs during a hold.
      Keys.onPressed: event => {
        event.accepted = event.key === Qt.Key_Space && (event.isAutoRepeat || play.pressed);
      }
      Keys.onReleased: event => {
        event.accepted = event.key === Qt.Key_Space && event.isAutoRepeat;
      }
      onPressed: gesture = { item: modelData.id, stop: stop, version: version }
      onCanceled: gesture = null
      onStopChanged: gesture = null
      onVersionChanged: gesture = null
      onClicked: {
        const press = gesture;
        gesture = null;
        if (press && press.item === modelData.id && press.stop === stop && press.version === version)
          buttons.voice.act(press.stop ? "stop" : "play", press.item, press.version);
      }
      Accessible.onPressAction: if (enabled) buttons.voice.act(stop ? "stop" : "play", modelData.id, version)
    }
  }
}
