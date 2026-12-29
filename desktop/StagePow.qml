// Where a poke at June landed: a cartoon burst that pops, throws its dashes and is gone (marks.mjs POW).
import QtQuick
import QtQuick.Shapes
import "marks.mjs" as Marks

Item {
  id: pow
  // Seconds, from the stage's own clock.
  property real time: 0
  property real from: -100
  property int nth: 0
  readonly property var look: Marks.powAt(time - from)
  /** One lands with its middle at (atX, atY), the Nth in a row, on a FACE that large. */
  function land(atX, atY, n, face) { nth = n; width = Marks.powSize(face, n); x = atX - width / 2; y = atY - width / 2; from = time; }
  height: width
  visible: time - from < Marks.POW.s
  opacity: look.alpha

  Repeater {
    model: Marks.POW.dashes
    Rectangle {
      required property real modelData
      readonly property real unit: pow.width / 100
      width: Math.max(0, pow.look.far - pow.look.near) * unit; height: 7 * unit; radius: height / 2
      x: pow.width / 2 + pow.look.near * unit; y: (pow.height - height) / 2
      color: "#fffcf3"; border.color: "#1a171e"; border.width: 1.6 * unit
      antialiasing: true
      transform: Rotation { origin.x: -pow.look.near * unit; origin.y: height / 2; angle: modelData }
    }
  }
  component Star: Shape {
    id: star
    property string d
    property color ink
    property real line: 0
    width: 100; height: 100
    transform: Scale { xScale: pow.width / 100; yScale: xScale }
    preferredRendererType: Shape.CurveRenderer
    ShapePath {
      strokeWidth: star.line > 0 ? star.line : -1; strokeColor: "#1a171e"; fillColor: star.ink; joinStyle: ShapePath.RoundJoin
      PathSvg { path: star.d }
    }
  }
  Item {
    anchors.fill: parent
    scale: pow.look.scale; rotation: pow.look.turn
    Star { d: Marks.POW.star; ink: Marks.POW.inks[Math.min(pow.nth, Marks.POW.inks.length - 1)]; line: 4 }
    Star { d: Marks.POW.core; ink: "#fffcf3" }
  }
}
