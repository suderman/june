// A task's Org state as a square transport key, like a deck's buttons: an asterisk for no state, a hollow record
// square for TODO, play-from-start for AUTO (queued to run), play for WORK, play-to-end for LOOK (run to its end,
// waiting for review), pause for HOLD and a stop square for DONE. `pressed` sets it in, for the task's own state;
// `selected` lights its own edge with a soft halo, for the keyboard's place (a ring outside the key's edge read as
// a double border, Jon 2026-12-10); `labelled` names it underneath. With `clickable` it is a button.
// `working` while an agent is at the task right now: a WORK key then flashes until it stops (Jon, 2026-12-14), its
// triangle and face trading its colour; with motion reduced it stays lit instead.
// The paper look gives it an ink edge and a hard shadow, neon a raised dark face, the console a flat outline.
import QtQuick
import QtQuick.Shapes

Item {
  id: key
  property string orgState: ""
  property real size: 22
  property bool pressed: false
  property bool selected: false
  property bool labelled: false
  property bool clickable: false
  property bool working: false
  signal clicked()
  readonly property bool lit: working && orgState === "WORK"
  readonly property bool moving: lit && visible && Window.visibility !== Window.Hidden && Qt.styleHints.accessibility.motionPreference !== 1
  // How far the colour has gone from the triangle to the face, 0 to 1.
  property real glow: 0
  property real pulseMs: 0
  Timer {
    interval: 40
    repeat: true
    running: key.moving
    onRunningChanged: if (!running) { key.pulseMs = 0; key.glow = key.lit ? 1 : 0; }
    onTriggered: {
      key.pulseMs = (key.pulseMs + interval) % 1300;
      key.glow = 0.5 - 0.5 * Math.cos(Math.PI * 2 * key.pulseMs / 1300);
    }
  }
  onLitChanged: if (!moving) glow = lit ? 1 : 0

  // The state its symbol shows. A change of state presses the key: down under the old symbol, up again under the new one.
  property string shown: orgState
  property bool turning: false
  property string before: orgState
  function turn(from) {
    if (from === orgState || !visible || Window.visibility === Window.Hidden || Qt.styleHints.accessibility.motionPreference === 1) return;
    shown = from; turning = false; press1.restart();
  }
  onOrgStateChanged: { const from = before; before = orgState; if (press1.running) press1.stop(); turning = false; shown = orgState; if (ready && !press.pressed) turn(from); }
  property bool ready: false
  Component.onCompleted: ready = true
  SequentialAnimation {
    id: press1
    PauseAnimation { duration: 60 }
    ScriptAction { script: key.turning = true }
    PauseAnimation { duration: 130 }
    ScriptAction { script: { key.shown = Qt.binding(() => key.orgState); } }
    PauseAnimation { duration: 90 }
    ScriptAction { script: key.turning = false }
    NumberAnimation { target: face; property: "scale"; from: 1.14; to: 1; duration: 200; easing.type: Easing.OutBack }
  }

  readonly property string word: orgState !== "" ? orgState : "NOTE"
  readonly property color tone: Theme.keyTone(shown)
  readonly property bool small: size < 28
  readonly property real lift: Theme.consoleStyle ? 0 : small ? 1 : 2
  readonly property bool sunk: pressed || turning || (clickable && press.pressed)
  readonly property bool paperStyle: !Theme.consoleStyle && !Theme.dark
  // A label wider than the key centres the key over it.
  readonly property real inset: Math.max(0, (width - size) / 2)
  readonly property bool hovered: clickable && press.containsMouse
  // Where play's triangle sits: alone, after AUTO's bar, or before LOOK's.
  readonly property bool plays: shown === "WORK" || shown === "AUTO" || shown === "LOOK"
  readonly property real playLeft: shown === "WORK" ? 7 : shown === "AUTO" ? 9 : 3.5
  readonly property real playRight: shown === "WORK" ? 20 : shown === "AUTO" ? 20.5 : 15
  readonly property real playTop: shown === "WORK" ? 4.5 : 5

  implicitWidth: labelled ? Math.max(size, caption.implicitWidth) : size
  implicitHeight: size + (labelled ? caption.implicitHeight + Math.round(size * 0.12) : 0)
  Accessible.role: clickable ? Accessible.Button : Accessible.StaticText
  Accessible.name: lit ? word + ", an agent is working" : word

  // The keyboard's place: a soft halo behind the key, whose own edge takes the accent.
  Rectangle {
    visible: key.selected && !Theme.consoleStyle
    x: face.x - 5; y: face.y - 5
    width: key.size + 10 + key.lift; height: key.size + 10 + key.lift
    radius: face.radius + 5
    color: Qt.alpha(Theme.accent, Theme.dark ? 0.28 : 0.2)
  }
  // The shadow under a raised key: ink on paper, a dark ledge in neon.
  Rectangle {
    visible: key.lift > 0 && !key.sunk
    x: key.inset + (key.paperStyle ? key.lift : 0); y: key.lift
    width: key.size; height: key.size
    radius: face.radius
    color: key.paperStyle ? Theme.pageInk : "#0a0910"
  }
  Rectangle {
    id: face
    x: key.inset + (key.sunk && key.paperStyle ? key.lift : 0)
    y: key.sunk && key.paperStyle ? key.lift : 0
    width: key.size; height: key.size
    radius: Math.max(3, Math.round(key.size * 0.14))
    color: Theme.consoleStyle ? (key.sunk ? Qt.alpha(key.tone, 0.12) : Theme.surface)
      : key.paperStyle ? (key.sunk ? "#ece4d4" : key.hovered ? "#fff6e6" : Theme.surface)
      : "transparent"
    gradient: Theme.neon ? (key.sunk ? sunkGlass : raisedGlass) : null
    border.width: (key.paperStyle ? (key.small ? 1.5 : 2) : 1) + (key.selected ? 1 : 0)
    border.color: key.selected ? Theme.accent : key.paperStyle ? Theme.pageInk : Theme.consoleStyle ? (key.sunk ? key.tone : Theme.edge)
      : (key.sunk ? "#4a4458" : key.hovered ? "#5a5370" : "#3d3849")
    Gradient { id: raisedGlass; GradientStop { position: 0; color: "#2c2836" } GradientStop { position: 1; color: "#1b1822" } }
    Gradient { id: sunkGlass; GradientStop { position: 0; color: "#141119" } GradientStop { position: 1; color: "#211d2b" } }

    Rectangle {
      visible: key.lit
      anchors.fill: parent
      anchors.margins: face.border.width
      radius: Math.max(0, face.radius - face.border.width)
      color: Qt.alpha(key.tone, 0.75 * key.glow)
    }
    // The symbol, drawn on a 24-unit square.
    Item {
      id: glyph
      readonly property real span: key.size * (key.small ? 0.72 : 0.5)
      width: 24; height: 24
      anchors.centerIn: parent
      scale: span / 24
      Shape {
        anchors.fill: parent
        preferredRendererType: Shape.CurveRenderer
        // No state: an asterisk of three strokes.
        ShapePath {
          strokeColor: key.shown === "" ? key.tone : "transparent"
          strokeWidth: 2.6; capStyle: ShapePath.RoundCap; fillColor: "transparent"
          PathMove { x: 12; y: 4 } PathLine { x: 12; y: 20 }
          PathMove { x: 5.1; y: 8 } PathLine { x: 18.9; y: 16 }
          PathMove { x: 5.1; y: 16 } PathLine { x: 18.9; y: 8 }
        }
        // TODO: a hollow record square.
        ShapePath {
          strokeColor: key.shown === "TODO" ? key.tone : "transparent"
          strokeWidth: 2.4; fillColor: "transparent"; joinStyle: ShapePath.MiterJoin
          PathRectangle { x: 5.5; y: 5.5; width: 13; height: 13; radius: 1 }
        }
        // Play, alone (WORK), after a bar (AUTO) or before one (LOOK).
        ShapePath {
          strokeColor: "transparent"
          fillColor: !key.plays ? "transparent" : key.lit ? Qt.tint(key.tone, Qt.alpha(Theme.surface, key.glow)) : key.tone
          startX: key.playLeft; startY: key.playTop
          PathLine { x: key.playRight; y: 12 }
          PathLine { x: key.playLeft; y: 24 - key.playTop }
          PathLine { x: key.playLeft; y: key.playTop }
        }
        // The bars: one before play (AUTO) or after it (LOOK), two for pause (HOLD).
        ShapePath {
          strokeColor: "transparent"
          fillColor: key.shown === "AUTO" || key.shown === "LOOK" || key.shown === "HOLD" ? key.tone : "transparent"
          PathRectangle {
            x: key.shown === "AUTO" ? 3.5 : key.shown === "LOOK" ? 16.5 : 6
            y: 5; width: key.shown === "HOLD" ? 4 : 3; height: 14; radius: 0.8
          }
        }
        ShapePath {
          strokeColor: "transparent"
          fillColor: key.shown === "HOLD" ? key.tone : "transparent"
          PathRectangle { x: 14; y: 5; width: 4; height: 14; radius: 0.8 }
        }
        // DONE: a stop square.
        ShapePath {
          strokeColor: "transparent"
          fillColor: key.shown === "DONE" ? key.tone : "transparent"
          PathRectangle { x: 5; y: 5; width: 14; height: 14; radius: 1.2 }
        }
      }
    }
  }
  Words {
    id: caption
    visible: key.labelled
    anchors.horizontalCenter: parent.horizontalCenter
    y: key.size + Math.round(key.size * 0.12)
    role: "label"
    text: key.word
    color: key.sunk || key.selected ? Theme.surfaceInk : Theme.surfaceMuted
  }
  MouseArea {
    id: press
    anchors.fill: parent
    enabled: key.clickable
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    onClicked: key.clicked()
  }
}
