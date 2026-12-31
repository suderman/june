// The living comic's media controls (StageScroll.qml): one row in one place just above the bottom bar, whether June is
// live, the reader is back among what was said, or something is replayed, so a hand can learn them (Jon, 2026-12-28).
// Its keys are the Org states' own (StageKey.qml). Nothing in it moves or changes size: a key with nothing to do dims. On the left is the tape's
// counter: a red light for live, or the time it stands at, which opens the day's messages to choose another (Jon, 2026-12-28).
// It is not drawn as a key. Play and pause are one, and live it only holds what June is saying.
import QtQuick

Item {
  id: keys
  // What the tape does: "live", "pause", "play", or "back" and "on" while it runs to another exchange.
  property string tape: "pause"
  property string time: ""
  property bool blinks: false
  property bool playing: false
  // June is saying something live.
  property bool talking: false
  property bool choosing: false
  property bool open: false
  property bool before: true
  property int waiting: 0
  // How much of the line has been said, to 1.
  property real heard: 0
  readonly property bool live: tape === "live"
  // Radio June is on the stage: its keys go by the story, and this computer may only be watching it (`held` elsewhere).
  property bool airs: false
  property bool mine: true
  // One of its stories is being said again, and the last key goes back to where it was.
  property bool again: false
  // The listener can ask to be told more of what they just heard, and has. June has no need to be folded away then, so
  // that key's place is this one's.
  property bool tells: false
  property bool asked: false
  readonly property bool asks: airs && live
  // Live, the counter opens too: there is something else to turn to.
  property bool turns: false
  readonly property bool opens: !live || turns
  // Any key, as it goes down.
  signal down()
  signal press()
  signal choose()
  // The counter held down: from Just June, to the radio, and back.
  signal swap()
  signal seek(var by)
  signal stop()
  signal newest()
  signal fold()
  signal more()
  readonly property real across: Math.max(38, Math.min(46, (width - status.width - tuck.width - 24) / 5))
  implicitHeight: 58
  readonly property var parts: ({ time: status, first: first, back: back, press: go, on: on, newest: last, fold: tuck })
  Rectangle {
    id: status
    x: 8; y: 13; width: 98; height: 36; radius: 5
    color: counterOver.hovered ? "#d9393342" : "#d91b1820"
    HoverHandler { id: counterOver; enabled: keys.opens; cursorShape: Qt.PointingHandCursor }
    TapHandler { enabled: keys.opens; gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: keys.choose(); onLongPressed: if (keys.turns) keys.swap() }
    property var hintPress: keys.opens ? () => keys.choose() : null
    StageGlyph { visible: keys.opens; span: 11; anchors { right: parent.right; rightMargin: 6; verticalCenter: parent.verticalCenter } kind: keys.choosing ? "down" : "up"; ink: "#b9b0c4" }
    StageGlyph {
      id: light
      x: 9; anchors.verticalCenter: parent.verticalCenter
      visible: keys.live; kind: "live"; ink: keys.airs && !keys.mine ? "#b9b0c4" : "#ff2d2d"
      SequentialAnimation on opacity {
        id: blink
        running: keys.live && keys.blinks && (!keys.airs || keys.mine)
        onRunningChanged: if (!running) light.opacity = 1
        loops: Animation.Infinite
        PauseAnimation { duration: 700 }
        NumberAnimation { to: 0.12; duration: 120 }
        PauseAnimation { duration: 460 }
        NumberAnimation { to: 1; duration: 120 }
      }
    }
    Text { x: keys.live ? 31 : 6; width: parent.width - x - (keys.opens ? 20 : 6); height: parent.height; horizontalAlignment: keys.live ? Text.AlignLeft : Text.AlignHCenter; verticalAlignment: Text.AlignVCenter; fontSizeMode: Text.HorizontalFit; minimumPixelSize: 10; text: keys.live && keys.airs ? (keys.mine ? "On air" : "Radio") : keys.live ? "Live" : keys.time; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 15; font.features: ({ tnum: 1 }); color: "#f7f1e3" }
    Accessible.role: keys.opens ? Accessible.Button : Accessible.StaticText
    Accessible.onPressAction: if (keys.opens) keys.choose()
    Accessible.name: keys.live && keys.airs ? "Radio June. What else is on" : keys.live ? "Just June" : (keys.tape === "pause" ? "Paused at " : keys.tape === "play" ? "Playing " : keys.tape === "back" ? "Rewinding to " : "Going on to ") + keys.time + ". The day's messages"
  }
  Row {
    // In the middle of the page, unless the time needs the room.
    x: Math.max(status.x + status.width + 6, (keys.width - width) / 2)
    y: 10
    StageKey { id: first; onDown: keys.down(); width: keys.across; glyph: "first"; label: keys.airs ? "The first story of the day again" : "To the beginning of the day"; enabled: !keys.airs || keys.mine; onClicked: keys.seek("day") }
    StageKey { id: back; onDown: keys.down(); width: keys.across; glyph: "back"; label: keys.airs ? "This story again, or the one before" : keys.live ? "The last exchange" : "The exchange before"; enabled: keys.before && (!keys.airs || keys.mine); onClicked: keys.seek(-1) }
    StageKey { id: go; onDown: keys.down(); width: keys.across; glyph: keys.playing ? "pause" : "play"; tone: Theme.keyTone(keys.playing ? "HOLD" : "WORK"); label: keys.playing ? "Pause" : "Play from here"; enabled: keys.airs || !keys.live || keys.talking; onClicked: keys.press() }
    StageKey { id: on; onDown: keys.down(); width: keys.across; glyph: "on"; label: keys.airs ? "The next story" : "The exchange after"; enabled: keys.airs ? keys.mine : !keys.live; onClicked: keys.seek(1) }
    StageKey { id: last; onDown: keys.down(); width: keys.across
      readonly property bool stopping: keys.airs && keys.mine && !keys.again
      glyph: stopping ? "stop" : "newest"; count: keys.waiting
      label: stopping ? "Turn Radio June off" : keys.airs ? "Back to the programme" : keys.waiting > 0 ? keys.waiting + " new from June. Go to the first" : "To live"
      enabled: stopping || !keys.live || keys.waiting > 0 || keys.again
      onClicked: if (stopping) keys.stop(); else keys.newest()
    }
  }
  StageKey { id: tuck; onDown: keys.down(); width: 42; anchors { right: parent.right; rightMargin: 6 } y: 10; glyph: keys.asks ? "more" : keys.open || keys.live ? "down" : "up"; label: keys.asks ? (keys.asked ? "More on that is coming" : "Tell me more") : keys.open ? "Fold June away" : "Bring June up"; enabled: keys.asks ? keys.tells && !keys.asked : !keys.live; onClicked: if (keys.asks) keys.more(); else keys.fold() }
  Rectangle { anchors.bottom: parent.bottom; width: parent.width * keys.heard; height: 3; color: Theme.accent }
}
