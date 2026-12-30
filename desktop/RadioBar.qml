// Workshop Radio while it is only heard: a slim bar over the compose bar with what is on and its own keys, so it can be
// held, skipped, stopped, or watched, from June's chat and from any look (Radio.qml). On another device it says where.
import QtQuick

Item {
  id: bar
  required property var radio
  // Whether there is a living comic to watch it on.
  property bool shows: false
  signal watch()
  readonly property var about: radio.about
  readonly property string line: radio.reason !== "" ? radio.reason
    : about.asked ? "More on that is coming" : about.state === "paused" ? "Paused" : about.state === "quiet" ? "All caught up" : about.state === "wait" ? "The next story is on its way" : about.who !== "" ? about.who : "June"
  implicitHeight: 46
  Accessible.role: Accessible.Grouping
  Accessible.name: "Workshop Radio, " + line + (about.title !== "" ? ", " + about.title : "")
  Rectangle { anchors.fill: parent; radius: Theme.consoleStyle ? 0 : 6; color: Theme.surface; border.color: Theme.edge; border.width: Theme.consoleStyle || Theme.neon ? 1 : 2 }
  StageGlyph { id: light; x: 12; anchors.verticalCenter: parent.verticalCenter; span: 16; kind: "live"; ink: bar.radio.playing ? "#ff2d2d" : Theme.surfaceMuted }
  Item {
    id: words
    anchors { left: light.right; leftMargin: 10; right: keys.left; rightMargin: 8; top: parent.top; bottom: parent.bottom }
    Text { y: 5; width: parent.width; elide: Text.ElideRight; textFormat: Text.PlainText; text: bar.about.title || "Workshop Radio"; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 14; color: Theme.surfaceInk }
    Text { y: 24; width: parent.width; elide: Text.ElideRight; textFormat: Text.PlainText; text: bar.line; font.family: Theme.caption; font.weight: Font.Medium; font.pixelSize: 12; color: Theme.surfaceMuted }
    HoverHandler { enabled: bar.shows; cursorShape: Qt.PointingHandCursor }
    TapHandler { enabled: bar.shows; onTapped: bar.watch() }
  }
  Row {
    id: keys
    anchors { right: parent.right; rightMargin: 6 }
    y: 3
    PressTab { visible: bar.shows && bar.width > 380; anchors.verticalCenter: parent.verticalCenter; small: true; text: "Watch"; onClicked: bar.watch(); property var hintPress: () => bar.watch(); Accessible.role: Accessible.Button; Accessible.name: "Watch Workshop Radio"; Accessible.onPressAction: bar.watch() }
    PressTab { visible: bar.radio.on && !bar.radio.mine; anchors.verticalCenter: parent.verticalCenter; small: true; text: "Listen here"; onClicked: bar.radio.start(false); property var hintPress: () => bar.radio.start(false); Accessible.role: Accessible.Button; Accessible.name: "Listen to Workshop Radio here"; Accessible.onPressAction: bar.radio.start(false) }
    Item { width: 6; height: 1 }
    StageKey { size: 32; visible: bar.radio.mine; glyph: bar.radio.s.paused ? "play" : "pause"; tone: Theme.keyTone(bar.radio.s.paused ? "WORK" : "HOLD"); label: bar.radio.s.paused ? "Go on with the radio" : "Pause the radio"; onClicked: bar.radio.press() }
    StageKey { objectName: "radioMore"; size: 32; visible: bar.radio.tells; enabled: !bar.radio.asked; glyph: "more"; label: "Tell me more"; onClicked: bar.radio.more(true) }
    StageKey { size: 32; visible: bar.radio.mine; glyph: "on"; label: "The next story"; onClicked: bar.radio.skip() }
    StageKey { size: 32; visible: bar.radio.mine; glyph: "stop"; label: "Turn the radio off"; onClicked: bar.radio.off() }
  }
}
