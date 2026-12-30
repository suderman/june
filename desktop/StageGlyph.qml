// The living comic's transport symbols, in the hand of the Org state keys (StateKey.qml): the same play and pause on the
// same 24-unit square, so WORK and HOLD look alike everywhere. "back" and "on" are two plays, "first" and "newest" the same
// against a bar at the far end, "live" is the record light, and "more" a balloon that asks for more to be said.
import QtQuick
import QtQuick.Shapes

Item {
  id: glyph
  property string kind: "play"
  property color ink: Theme.pageInk
  property real span: 18
  readonly property bool lined: kind === "up" || kind === "down"
  readonly property var paths: ({
    live: "M 5.5 12 A 6.5 6.5 0 1 1 18.5 12 A 6.5 6.5 0 1 1 5.5 12 Z",
    play: "M 7 4.5 L 20 12 L 7 19.5 Z",
    pause: "M 6 5 H 10 V 19 H 6 Z M 14 5 H 18 V 19 H 14 Z",
    back: "M 12 5 L 1.5 12 L 12 19 Z M 22.5 5 L 12 12 L 22.5 19 Z",
    on: "M 1.5 5 L 12 12 L 1.5 19 Z M 12 5 L 22.5 12 L 12 19 Z",
    first: "M 1.5 5 H 4.5 V 19 H 1.5 Z M 13.5 5 L 5 12 L 13.5 19 Z M 22.5 5 L 13.5 12 L 22.5 19 Z",
    newest: "M 19.5 5 H 22.5 V 19 H 19.5 Z M 10.5 5 L 19 12 L 10.5 19 Z M 1.5 5 L 10.5 12 L 1.5 19 Z",
    more: "M 2.5 3 H 21.5 V 17 H 12.5 L 7 22 V 17 H 2.5 Z M 10.75 5.75 V 8.75 H 7.75 V 11.25 H 10.75 V 14.25 H 13.25 V 11.25 H 16.25 V 8.75 H 13.25 V 5.75 Z",
    stop: "M 6 6 H 18 V 18 H 6 Z",
    float: "M 1.5 4 H 22.5 V 20 H 1.5 Z M 4 6.5 V 17.5 H 20 V 6.5 Z M 11 11 H 18.5 V 16 H 11 Z", dock: "M 1.5 4 H 22.5 V 20 H 1.5 Z M 4 6.5 V 17.5 H 20 V 6.5 Z M 6 8.5 H 12.5 L 10.6 10.4 L 15.6 15.4 L 14 17 L 9 12 L 6 15 Z",
    shut: "M 5.5 3.5 L 12 10 L 18.5 3.5 L 20.5 5.5 L 14 12 L 20.5 18.5 L 18.5 20.5 L 12 14 L 5.5 20.5 L 3.5 18.5 L 10 12 L 3.5 5.5 Z",
    flag: "M 5 3 H 7.5 V 21.5 H 5 Z M 9 4 H 21 L 17.5 8.75 L 21 13.5 H 9 Z",
    up: "M 5 15.5 L 12 8.5 L 19 15.5", down: "M 5 8.5 L 12 15.5 L 19 8.5"
  })
  implicitWidth: span; implicitHeight: span
  width: span; height: span
  Shape {
    width: 24; height: 24
    transformOrigin: Item.TopLeft
    scale: glyph.span / 24
    preferredRendererType: Shape.CurveRenderer
    ShapePath {
      strokeColor: glyph.lined ? glyph.ink : "transparent"; strokeWidth: 3
      fillColor: glyph.lined ? "transparent" : glyph.ink
      capStyle: ShapePath.RoundCap; joinStyle: ShapePath.RoundJoin
      PathSvg { path: glyph.paths[glyph.kind] ?? "" }
    }
  }
}
