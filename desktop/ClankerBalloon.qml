// A clanker's speech balloon (Jon, 2026-12-11): its own clunky style against June's, zigzag edges, chamfered corners
// and a lightning-kinked tail, lettered in a pixel terminal face. In the light look it is a dot-matrix printout faintly
// in its harness's colour, with tractor-feed holes and green-bar stripes; in neon, a dark screen. Plain text, exactly
// the worker's words. `tail` comes from the layout engine, as for June's Balloon.
import QtQuick
import QtQuick.Shapes
import "compose.mjs" as Compose
import "clankers.mjs" as Clankers

Item {
  id: balloon

  property string text: ""
  property string harness: ""
  // Measured at both: `w`, `h` within maxWidth and `wideW`, `wideH` within wideWidth (compose.mjs workerWidth and
  // workerWide); drawn at drawWidth, the width the layout chose, or its own `w` before it has one.
  property real maxWidth: 400
  property real wideWidth: maxWidth
  property real drawWidth: 0
  property int pixelSize: 24
  property var tail: null
  // Its one outline: its harness's, unless whoever shows it has something to say with it.
  property color edge: look.line
  property real edgeWidth: 2.5
  // Its text, for whoever offers to copy a selection.
  readonly property alias edit: words
  readonly property var look: Clankers.clankerLook(harness, Theme.neon)

  readonly property real padX: 24
  readonly property real padY: 15
  readonly property real w: Math.ceil(Math.max(narrowWords.width + padX * 2, 120))
  readonly property real h: Math.ceil(Math.max(narrowWords.height + padY * 2, 58))
  readonly property real wideW: Math.ceil(Math.max(wideWords.width + padX * 2, 120))
  readonly property real wideH: Math.ceil(Math.max(wideWords.height + padY * 2, 58))
  readonly property real drawnW: drawWidth > 0 ? drawWidth : w
  readonly property real drawnH: Math.ceil(Math.max(words.height + padY * 2, 58))

  width: drawnW
  height: drawnH

  Shape {
    width: balloon.drawnW
    height: balloon.drawnH
    preferredRendererType: Shape.CurveRenderer
    ShapePath {
      strokeColor: balloon.edge
      strokeWidth: balloon.edgeWidth
      fillColor: balloon.look.fill
      joinStyle: ShapePath.MiterJoin
      PathSvg { path: Compose.clankerBalloonPath(balloon.drawnW, balloon.drawnH, balloon.tail) }
    }
  }

  // The printout: its stripes aligned to the words, then the feed holes behind their perforations.
  FontMetrics { id: metrics; font: words.font }
  readonly property var paper: look.stripe ? Compose.clankerPaper(drawnW, drawnH, words.y, metrics.lineSpacing) : null

  Repeater {
    model: balloon.paper ? balloon.paper.stripes : []
    Rectangle { x: modelData.x; y: modelData.y; width: modelData.w; height: modelData.h; color: balloon.look.stripe }
  }

  Shape {
    objectName: "clankerPaper"
    visible: balloon.paper !== null
    width: balloon.drawnW
    height: balloon.drawnH
    ShapePath {
      strokeColor: balloon.look.perforation ?? "transparent"
      strokeWidth: 1
      strokeStyle: ShapePath.DashLine
      dashPattern: [2, 3]
      fillColor: "transparent"
      PathSvg { path: balloon.paper ? balloon.paper.perforations : "" }
    }
  }

  Repeater {
    model: balloon.paper ? balloon.paper.holes : []
    Rectangle {
      readonly property real r: balloon.paper.hole
      x: modelData.x - r
      y: modelData.y - r
      width: r * 2
      height: r * 2
      radius: r
      color: balloon.look.hole
      border.color: balloon.look.ring
      border.width: 1
    }
  }

  Text {
    id: natural
    visible: false
    text: balloon.text
    textFormat: Text.PlainText
    font: words.font
  }

  // The words as they would wrap at each width, for the layout to choose between.
  TextEdit {
    id: narrowWords
    visible: false
    width: Math.min(natural.implicitWidth + 2, balloon.maxWidth - balloon.padX * 2)
    wrapMode: TextEdit.Wrap
    textFormat: TextEdit.PlainText
    text: balloon.text
    font: words.font
  }
  TextEdit {
    id: wideWords
    visible: false
    width: Math.min(natural.implicitWidth + 2, balloon.wideWidth - balloon.padX * 2)
    wrapMode: TextEdit.Wrap
    textFormat: TextEdit.PlainText
    text: balloon.text
    font: words.font
  }

  TextEdit {
    id: words
    objectName: "clankerWords"
    x: balloon.padX
    y: (balloon.drawnH - height) / 2
    width: Math.min(natural.implicitWidth + 2, balloon.drawnW - balloon.padX * 2)
    readOnly: true
    selectByMouse: true
    wrapMode: TextEdit.Wrap
    textFormat: TextEdit.PlainText
    text: balloon.text
    font.family: Theme.robot
    font.pixelSize: balloon.pixelSize
    color: balloon.look.ink
    selectionColor: Theme.highlight
    selectedTextColor: Theme.balloonInk
    HoverHandler { cursorShape: Qt.IBeamCursor }
  }
}
