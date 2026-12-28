// June's speech balloon: real, selectable text inside one outline that includes the tail, so the tail joins without a
// seam. `tail` comes from the layout engine (edge, position, base, tip), or is null for no tail; `w` and `h` are the
// balloon's size without it.
import QtQuick
import QtQuick.Shapes
import QtQuick.Window
import "compose.mjs" as Compose

Item {
  id: balloon

  property string text: ""
  property bool rich: true
  property real maxWidth: 400
  property int pixelSize: 17
  property real weight: Theme.line
  property var tail: null
  // Before her first words: three dots stand in for the text, in place, so the balloon keeps its size.
  property bool waiting: false
  // A link in the words was clicked: its address, for the window to open (Strip.linkKind says how).
  signal link(string url)
  // Its text, for whoever offers to copy a selection.
  readonly property alias edit: words

  readonly property real padX: 22
  readonly property real padY: 14
  // Never smaller than this, so a reply just starting has straight edges enough for its tail to join cleanly.
  readonly property real w: Math.ceil(Math.max(words.width + padX * 2, 120))
  readonly property real h: Math.ceil(Math.max(words.height + padY * 2, 58))

  width: w
  height: h

  Shape {
    width: balloon.w
    height: balloon.h
    preferredRendererType: Shape.CurveRenderer
    ShapePath {
      strokeColor: Theme.balloonLine
      strokeWidth: balloon.weight
      fillColor: Theme.balloon
      joinStyle: ShapePath.RoundJoin
      PathSvg { path: Compose.balloonPath(balloon.w, balloon.h, balloon.tail) }
    }
  }

  // The natural width of the words, so short lines make a snug balloon; the visible text wraps within it.
  Text {
    id: natural
    visible: false
    text: balloon.text
    textFormat: balloon.rich ? Text.RichText : Text.PlainText
    font: words.font
  }

  TextEdit {
    id: words
    x: (balloon.w - width) / 2 > balloon.padX ? (balloon.w - width) / 2 : balloon.padX
    y: (balloon.h - height) / 2
    width: Math.min(natural.implicitWidth + 2, balloon.maxWidth - balloon.padX * 2)
    visible: !balloon.waiting
    readOnly: true
    selectByMouse: true
    wrapMode: TextEdit.Wrap
    textFormat: balloon.rich ? TextEdit.RichText : TextEdit.PlainText
    text: balloon.text
    font.family: Theme.lettering
    font.weight: Font.Medium
    font.pixelSize: balloon.pixelSize
    color: Theme.balloonInk
    selectionColor: Theme.highlight
    selectedTextColor: Theme.balloonInk
    onLinkActivated: url => balloon.link(url)
    HoverHandler { cursorShape: words.hoveredLink !== "" ? Qt.PointingHandCursor : Qt.IBeamCursor }
  }

  // Three dots brightening in turn, gently, while a reply has no words yet. Only their opacity moves, so nothing lays out
  // per frame; the loop runs only while they show in a shown window. With reduced motion asked for they stand still.
  // One label for accessibility, never a per-frame announcement.
  Row {
    id: dots
    objectName: "dots"
    visible: balloon.waiting
    anchors.centerIn: parent
    spacing: 8
    // 1 is Qt.MotionPreference.ReducedMotion, which Qt before 6.12 lacks; there the dots always move.
    property bool moving: Qt.styleHints.accessibility.motionPreference !== 1
    property real phase: 0
    Accessible.role: Accessible.StaticText
    Accessible.name: "Working on a reply"
    NumberAnimation on phase { from: 0; to: 1; duration: 1200; loops: Animation.Infinite; running: dots.visible && dots.moving && balloon.Window.visibility !== Window.Hidden }
    Repeater {
      model: 3
      delegate: Rectangle {
        required property int index
        objectName: "dot"
        width: 7; height: 7; radius: 3.5
        color: Theme.balloonInk
        // Each dot brightens in its third of the cycle and fades back; still dots sit at a middle tone.
        opacity: dots.moving ? 0.3 + 0.7 * balloon.pulse(dots.phase - index / 3) : 0.6
      }
    }
  }

  /** 0..1..0 over the first half of a cycle, 0 for the rest, for any phase. */
  function pulse(t) {
    const x = ((t % 1) + 1) % 1;
    return x < 0.5 ? (1 - Math.cos(x * 4 * Math.PI)) / 2 : 0;
  }
}
