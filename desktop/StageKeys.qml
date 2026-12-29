// The living comic's media controls (StageScroll.qml): one row in one place just above the bottom bar, whether June is
// live, the reader is back among what was said, or something is replayed, so a hand can learn them (Jon, 2026-12-28).
// Its keys are the Org states' own (StageKey.qml). Nothing in it moves or changes size: a key with nothing to do dims. On the left is the tape's
// counter: a red light for live, or the time it stands at. It is no key and must not look like one, and play and pause are one key.
import QtQuick

Item {
  id: keys
  // What the tape does: "live", "pause", "play", or "back" and "on" while it runs to another exchange.
  property string tape: "pause"
  property string time: ""
  property bool blinks: false
  property bool playing: false
  property bool open: false
  property bool before: true
  property int waiting: 0
  // How much of the line has been said, to 1.
  property real heard: 0
  readonly property bool live: tape === "live"
  // Any key, as it goes down.
  signal down()
  signal press()
  signal seek(var by)
  signal newest()
  signal fold()
  readonly property real across: Math.max(38, Math.min(46, (width - status.width - tuck.width - 24) / 5))
  implicitHeight: 58
  readonly property var parts: ({ first: first, back: back, press: go, on: on, newest: last, fold: tuck })
  Rectangle {
    id: status
    x: 8; y: 13; width: 98; height: 36; radius: 5
    color: "#d91b1820"
    StageGlyph {
      id: light
      x: 9; anchors.verticalCenter: parent.verticalCenter
      visible: keys.live; kind: "live"; ink: "#ff2d2d"
      SequentialAnimation on opacity {
        id: blink
        running: keys.live && keys.blinks
        onRunningChanged: if (!running) light.opacity = 1
        loops: Animation.Infinite
        PauseAnimation { duration: 700 }
        NumberAnimation { to: 0.12; duration: 120 }
        PauseAnimation { duration: 460 }
        NumberAnimation { to: 1; duration: 120 }
      }
    }
    Text { x: keys.live ? 33 : 6; width: parent.width - x - 6; height: parent.height; horizontalAlignment: keys.live ? Text.AlignLeft : Text.AlignHCenter; verticalAlignment: Text.AlignVCenter; fontSizeMode: Text.HorizontalFit; minimumPixelSize: 10; text: keys.live ? "Live" : keys.time; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 15; font.features: ({ tnum: 1 }); color: "#f7f1e3" }
    Accessible.role: Accessible.StaticText
    Accessible.name: keys.live ? "June, live" : (keys.tape === "pause" ? "Paused at " : keys.tape === "play" ? "Playing " : keys.tape === "back" ? "Rewinding to " : "Going on to ") + keys.time
  }
  Row {
    // In the middle of the page, unless the time needs the room.
    x: Math.max(status.x + status.width + 6, (keys.width - width) / 2)
    y: 10
    StageKey { id: first; onDown: keys.down(); width: keys.across; glyph: "first"; label: "To the beginning of the day"; onClicked: keys.seek("day") }
    StageKey { id: back; onDown: keys.down(); width: keys.across; glyph: "back"; label: "The exchange before"; enabled: keys.before; onClicked: keys.seek(-1) }
    StageKey { id: go; onDown: keys.down(); width: keys.across; glyph: keys.playing ? "pause" : "play"; tone: Theme.keyTone(keys.playing ? "HOLD" : "WORK"); label: keys.playing ? "Pause" : "Play from here"; enabled: !keys.live; onClicked: keys.press() }
    StageKey { id: on; onDown: keys.down(); width: keys.across; glyph: "on"; label: "The exchange after"; enabled: !keys.live; onClicked: keys.seek(1) }
    StageKey { id: last; onDown: keys.down(); width: keys.across; glyph: "newest"; count: keys.waiting; label: keys.waiting > 0 ? keys.waiting + " new from June. Go to the first" : "To live"; enabled: !keys.live || keys.waiting > 0; onClicked: keys.newest() }
  }
  StageKey { id: tuck; onDown: keys.down(); width: 42; anchors { right: parent.right; rightMargin: 6 } y: 10; glyph: keys.open || keys.live ? "down" : "up"; label: keys.open ? "Fold June away" : "Bring June up"; enabled: !keys.live; onClicked: keys.fold() }
  Rectangle { anchors.bottom: parent.bottom; width: parent.width * keys.heard; height: 3; color: Theme.accent }
}
