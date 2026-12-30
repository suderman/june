// How Workshop Radio goes from one story to the next (radio.mjs bumper): slabs of ink and colour sweep the stage, the name of what is coming
// lands on them, and they sweep off as the voice begins. The sting under it is Radio.qml's.
import QtQuick
import QtQuick.Shapes
import "radio.mjs" as Radio

Item {
  id: bumper
  property var on: null
  property bool moves: true
  // What the headlines take along the top, and the media keys below.
  property real head: 0
  property real foot: 0
  readonly property real room: height - head - foot
  // What it last was, kept while it goes.
  property var last: null
  readonly property var tone: Radio.TONES[last?.tone ?? "sky"]
  // 0 is not here yet, 1 covers the stage, 2 is past it.
  property real way: 0
  // The words come down on it once it is there.
  property real land: 0
  visible: way > 0 && way < 2
  clip: true
  readonly property bool grand: (last?.ms ?? 0) > 2000
  onOnChanged: {
    if (on !== null) { last = on; leave.stop(); if (moves) { way = 0; land = 0; enter.restart(); } else { enter.stop(); way = 1; land = 1; } }
    else if (visible) { enter.stop(); if (moves) leave.restart(); else way = 0; }
  }
  SequentialAnimation {
    id: enter
    ParallelAnimation {
      NumberAnimation { target: bumper; property: "way"; to: 1; duration: 260; easing.type: Easing.OutCubic }
      SequentialAnimation { PauseAnimation { duration: 130 } NumberAnimation { target: bumper; property: "land"; to: 1; duration: 340; easing.type: Easing.OutBack; easing.overshoot: 2.2 } }
    }
  }
  NumberAnimation { id: leave; target: bumper; property: "way"; to: 2; duration: 300; easing.type: Easing.InCubic }

  // A slab with a leaning edge, LATE behind the first of them.
  component Slab: Item {
    id: slab
    property color ink
    property real late: 0
    default property alias inside: held.data
    readonly property real lean: bumper.height * 0.28
    readonly property real span: bumper.width + 2 * lean
    // In from the left edge first, and off to the right.
    readonly property real cover: Math.max(0, Math.min(1, (bumper.way * (1 + late) - late)))
    readonly property real gone: Math.max(0, Math.min(1, (bumper.way - 1) * (1 + late)))
    width: bumper.width; height: bumper.height
    clip: true
    Item {
      id: held
      x: -slab.lean + slab.span * (slab.cover - 1) + slab.span * slab.gone; width: slab.span; height: parent.height
      Shape {
        anchors.fill: parent
        preferredRendererType: Shape.CurveRenderer
        ShapePath { strokeWidth: -1; fillColor: slab.ink; startX: slab.lean; startY: 0; PathLine { x: slab.span; y: 0 } PathLine { x: slab.span - slab.lean; y: bumper.height } PathLine { x: 0; y: bumper.height } }
      }
    }
  }
  Slab { ink: "#1b1a1f" }
  Slab { ink: bumper.tone.deep; late: 0.18 }
  Slab {
    id: front
    ink: bumper.tone.ground; late: 0.4
    StageDots { anchors { fill: parent; leftMargin: front.lean; rightMargin: front.lean } ink: bumper.tone.deep; opacity: 0.55; pitch: 17 }
  }

  // The name, on a strip of ink across the stage, a little off level.
  Item {
    id: strip
    visible: bumper.land > 0
    width: parent.width * 1.2; height: name.height + 2 * Math.round(name.font.pixelSize * 0.3)
    anchors.centerIn: parent
    anchors.verticalCenterOffset: (bumper.head - bumper.foot) / 2 - (bumper.grand ? station.parent.height / 2 : 0)
    rotation: -5
    opacity: bumper.way > 1 ? Math.max(0, 1 - (bumper.way - 1) * 2.4) : 1
    transform: Translate { x: bumper.way > 1 ? (bumper.way - 1) * bumper.width * 0.6 : 0 }
    Rectangle { width: parent.width * Math.min(1, bumper.land); height: parent.height; color: "#1b1a1f" }
    Rectangle { y: parent.height; width: parent.width * Math.min(1, bumper.land); height: Math.max(5, bumper.height * 0.012); color: bumper.tone.pop }
    Text {
      id: name
      anchors.centerIn: parent
      width: bumper.width * 0.86
      horizontalAlignment: Text.AlignHCenter
      wrapMode: Text.WordWrap; maximumLineCount: 2; lineHeight: 0.92
      text: bumper.last?.name ?? ""; textFormat: Text.PlainText
      font.family: Theme.display; font.pixelSize: Math.max(22, Math.min(bumper.width * (text.length > 14 ? 0.085 : 0.115), bumper.room * 0.2))
      color: "#fffcf5"
      scale: 1.9 - 0.9 * bumper.land
      opacity: Math.min(1, bumper.land * 2.5)
    }
  }
  // The programme's own name goes with its longer ones.
  Rectangle {
    visible: bumper.grand && bumper.land > 0 && name.text !== "Workshop Radio"
    anchors { horizontalCenter: parent.horizontalCenter; top: strip.bottom; topMargin: Math.min(bumper.height * 0.05, bumper.room * 0.06) }
    rotation: -5; scale: Math.min(1, bumper.land); opacity: strip.opacity
    width: station.implicitWidth + 28; height: station.implicitHeight + 12
    color: bumper.tone.pop; border.color: "#1b1a1f"; border.width: 3
    Text { id: station; anchors.centerIn: parent; text: "Workshop Radio, with June"; font.family: Theme.lettering; font.weight: Font.Bold; font.pixelSize: Math.max(15, bumper.width * 0.036); color: bumper.tone.pop === "#e5352b" ? "#fffcf5" : "#1b1a1f" }
  }
}
