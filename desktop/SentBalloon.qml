// What the user has just sent leaves the message box as their balloon and floats over it until June has heard it (Jon, 2027-01-01). Live
// in her studio there is no list for it to land in, and the outbox's strip (PendingList.qml) would only flash by; that one still shows
// what waits longer, or fails.
import QtQuick

Rectangle {
  id: sent
  // The box it leaves, and how far over it it comes to rest.
  required property Item box
  property real rise: 74
  property real t: 0
  property rect from
  readonly property bool up: flies.running
  visible: up
  z: 6
  transformOrigin: Item.Top
  readonly property real most: box.width * 0.76
  readonly property real wide: Math.min(most, measure.implicitWidth + 30)
  function go(text) {
    words.text = text;
    from = Qt.rect(box.x, box.y, box.width, box.height);
    flies.restart();
  }
  x: from.x + (box.x + box.width - wide - from.x) * t
  y: from.y + (box.y - rise - height - from.y) * t
  width: from.width + (wide - from.width) * t
  height: from.height + (words.height + 20 - from.height) * t
  radius: Theme.consoleStyle ? 0 : 16
  color: Theme.noteFill
  border.color: Theme.noteLine
  border.width: 1.5
  clip: t < 1
  Text { id: measure; visible: false; text: words.text; font: words.font; textFormat: Text.PlainText }
  Text {
    id: words
    // From where the box had them.
    x: 15 + 30 * (1 - sent.t); y: 10
    width: sent.wide - 30 + 1
    wrapMode: Text.Wrap
    maximumLineCount: 4
    elide: Text.ElideRight
    textFormat: Text.PlainText
    font.family: Theme.caption; font.weight: Font.Medium; font.pixelSize: 15
    color: Theme.noteInk
  }
  SequentialAnimation {
    id: flies
    PropertyAction { target: sent; property: "scale"; value: 1 }
    NumberAnimation { target: sent; property: "t"; from: 0; to: 1; duration: 420; easing.type: Easing.OutBack; easing.overshoot: 1.1 }
    PauseAnimation { duration: 1500 }
    // Heard: it goes up to her.
    NumberAnimation { target: sent; property: "scale"; to: 0; duration: 180; easing.type: Easing.InCubic }
  }
}
