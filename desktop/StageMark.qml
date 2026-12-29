// June's wordless reaction, a small balloon beside her head with a sign in it (marks.mjs). It lies over the picture and
// takes no room.
import QtQuick
import QtQuick.Shapes
import "marks.mjs" as Marks

Item {
  id: mark
  property string sign: ""
  // Seconds, from the stage's own clock, so it stands when the stage does.
  property real time: 0
  property bool moves: true
  // What it last was, kept while it goes.
  property string last: ""
  onSignChanged: if (sign !== "") { last = sign; from = time; }
  property real from: 0
  readonly property var look: Marks.MARKS[last] ?? null
  readonly property real t: Math.max(0, time - from)
  readonly property string way: moves && look ? look.moves : "still"
  height: width
  visible: scale > 0.02 && look !== null
  scale: sign !== "" ? 1 : 0
  Behavior on scale { enabled: mark.moves; NumberAnimation { duration: mark.sign !== "" ? 260 : 130; easing.type: mark.sign !== "" ? Easing.OutBack : Easing.InQuad; easing.overshoot: 2.4 } }
  transformOrigin: Item.BottomRight
  rotation: way === "shake" ? 5 * Math.sin(t * 30) * Math.exp(-t * 2.2) : way === "bob" ? 3 * Math.sin(t * 4.2) : 0

  component Drawn: Shape {
    id: drawn
    property string d
    property color ink: "transparent"
    property color edge: "transparent"
    property real line: 0
    width: 100; height: 100
    scale: mark.width / 100
    transformOrigin: Item.TopLeft
    preferredRendererType: Shape.CurveRenderer
    ShapePath {
      strokeWidth: drawn.line > 0 ? drawn.line : -1
      strokeColor: drawn.edge
      fillColor: drawn.ink
      capStyle: ShapePath.RoundCap; joinStyle: ShapePath.RoundJoin
      PathSvg { path: drawn.d }
    }
  }
  Drawn { d: mark.look ? Marks.BALLOONS[mark.look.balloon] : ""; ink: "#fffcf3"; edge: "#1a171e"; line: 4 }
  Item {
    anchors.fill: parent
    transformOrigin: Item.Center
    scale: mark.way === "beat" ? 1 + 0.09 * Math.max(0, Math.sin(mark.t * 7)) : 1
    transform: Translate { y: mark.way === "bob" ? mark.height * 0.025 * Math.sin(mark.t * 5.4) : 0 }
    Repeater {
      model: mark.look ? mark.look.parts : []
      Drawn {
        required property var modelData
        required property int index
        d: modelData.d
        ink: modelData.line ? "transparent" : modelData.ink
        edge: modelData.line ? modelData.ink : "transparent"
        line: modelData.line ?? 0
        // One after another, and round again.
        opacity: mark.way !== "wait" ? 1 : (mark.t * 1.7) % 4 > index ? 1 : 0.16
        Behavior on opacity { NumberAnimation { duration: 140 } }
      }
    }
  }
}
