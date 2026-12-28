import QtQuick
import QtQuick.Controls
import QtQuick.Shapes
import "strip.mjs" as Strip

Row {
  id: buttons
  property var voice: null
  required property var dataPanel
  property bool bubble: false
  property bool revealed: false
  spacing: 6
  function button() { return actions.itemAt(0); }
  Repeater {
    id: actions
    model: buttons.voice?.supported ? Strip.speechItems(buttons.dataPanel).filter(r =>
      buttons.voice.items.some(i => i.id === r.id && !i.streaming && !i.private && !i.error && i.text?.trim())) : []
    delegate: Button {
      id: play
      objectName: "speech-" + modelData.id
      required property var modelData
      readonly property bool stop: buttons.voice?.status.playing === modelData.id
      text: (stop ? "Stop " : "Play ") + modelData.label
      enabled: buttons.voice?.status.ready === true
      Accessible.name: text + " on " + buttons.voice.output
      // Stay in the tab chain and keep hover continuous across the outline.
      focusPolicy: buttons.bubble ? Qt.TabFocus : Qt.StrongFocus
      property Item previousFocus: null
      function focusFromHint() {
        previousFocus = play.Window.window.activeFocusItem;
        forceActiveFocus(Qt.TabFocusReason);
      }
      Keys.onEscapePressed: event => {
        event.accepted = !!previousFocus;
        if (previousFocus) previousFocus.forceActiveFocus();
      }
      onActiveFocusChanged: if (!activeFocus) previousFocus = null
      hoverEnabled: true
      opacity: !buttons.bubble || buttons.revealed || hovered || activeFocus || stop || pressed ? 1 : 0
      height: 32
      width: buttons.bubble ? 32 : 96
      padding: 0
      background: Rectangle {
        radius: buttons.bubble ? 13 : 4
        color: buttons.bubble ? Theme.balloon : play.hovered ? Theme.rule : Theme.surface
        border.width: buttons.bubble ? 2 : 1
        border.color: play.activeFocus || play.stop || play.hovered ? Theme.accent : buttons.bubble ? Theme.balloonLine : Theme.rule
      }
      leftInset: buttons.bubble ? 3 : 0
      rightInset: leftInset; topInset: leftInset; bottomInset: leftInset
      contentItem: Item {
        Text {
          visible: !buttons.bubble
          anchors.centerIn: parent
          text: play.text; font.family: Theme.lettering; font.pixelSize: 13
          color: Theme.pageInk
        }
        Shape {
          visible: buttons.bubble
          anchors.fill: parent
          preferredRendererType: Shape.CurveRenderer
          ShapePath {
            strokeColor: "transparent"
            fillColor: Theme.balloonInk
            PathSvg { path: play.stop ? "M11 11 H21 V21 H11 Z" : "M12.5 10 L22.5 16 L12.5 22 Z" }
          }
        }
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
