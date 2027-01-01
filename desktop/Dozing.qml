// A list with nothing in it: its words, and a clanker with nothing to do beside them, which nods off when the list empties and breathes out a
// few Zs. They stop, so an empty page costs nothing. Poked, it starts awake, and nods off again.
import QtQuick

Row {
  id: dozing
  property alias text: words.text
  property alias size: sleeper.size
  property alias lines: words.width
  readonly property bool moves: Qt.styleHints.accessibility.motionPreference !== 1
  property bool asleep: !moves
  spacing: 12
  function settle() { if (!visible) { soon.stop(); breath.stop(); return; } if (!moves) { asleep = true; return; } asleep = false; breath.stop(); breath.at = 1; soon.restart(); }
  onVisibleChanged: settle()
  Component.onCompleted: settle()
  Timer { id: soon; interval: 900; onTriggered: { dozing.asleep = true; breath.restart(); } }
  Clanker {
    id: sleeper
    size: 40; claws: false
    anchors.verticalCenter: parent.verticalCenter
    harness: "other"
    mood: dozing.asleep ? "rest" : "work"
    TapHandler { onTapped: dozing.settle() }
    // The Zs, one after another, up and out to the right.
    NumberAnimation { id: breath; property real at: 1; target: breath; property: "at"; from: 0; to: 1; duration: 9000 }
    Repeater {
      model: 5
      delegate: Words {
        required property int index
        readonly property real t: (breath.at * 9 - 1.2 - index * 1.5) / 1.9
        visible: breath.running && t > 0 && t < 1
        role: "lettering"
        text: "z"
        color: Theme.muted
        scale: t < 0.75 ? 0.5 + t * 0.7 : Math.max(0, 1.02 * (1 - t) / 0.25)
        x: sleeper.width * 0.62 + t * 20 + 3 * Math.sin(t * 7)
        y: -8 - t * 22
      }
    }
  }
  Words { id: words; anchors.verticalCenter: parent.verticalCenter; role: "lettering"; wrapMode: Text.Wrap; color: Theme.muted }
}
