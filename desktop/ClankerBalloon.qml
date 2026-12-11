// A clanker's speech balloon (Jon, 2026-12-11): its own clunky style against June's, a pale screen in its harness's
// colour with zigzag edges, chamfered corners and a lightning-kinked tail, lettered in a pixel terminal face. Plain
// text, exactly the worker's words. `tail` comes from the layout engine, as for June's Balloon.
import QtQuick
import QtQuick.Shapes
import "compose.mjs" as Compose
import "clankers.mjs" as Clankers

Item {
  id: balloon

  property string text: ""
  property string harness: ""
  property real maxWidth: 400
  property int pixelSize: 24
  property var tail: null
  readonly property var look: Clankers.clankerLook(harness, Theme.neon)

  readonly property real padX: 18
  readonly property real padY: 15
  readonly property real w: Math.ceil(Math.max(words.width + padX * 2, 120))
  readonly property real h: Math.ceil(Math.max(words.height + padY * 2, 58))

  width: w
  height: h

  Shape {
    width: balloon.w
    height: balloon.h
    preferredRendererType: Shape.CurveRenderer
    ShapePath {
      strokeColor: balloon.look.line
      strokeWidth: 2.5
      fillColor: balloon.look.fill
      joinStyle: ShapePath.MiterJoin
      PathSvg { path: Compose.clankerBalloonPath(balloon.w, balloon.h, balloon.tail) }
    }
  }

  Text {
    id: natural
    visible: false
    text: balloon.text
    textFormat: Text.PlainText
    font: words.font
  }

  TextEdit {
    id: words
    objectName: "clankerWords"
    x: balloon.padX
    y: (balloon.h - height) / 2
    width: Math.min(natural.implicitWidth + 2, balloon.maxWidth - balloon.padX * 2)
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
