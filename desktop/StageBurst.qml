// A word that bursts onto Workshop Radio's picture as a line ends (radio.mjs popOf), in a comic's jagged balloon, and is gone.
import QtQuick
import QtQuick.Shapes

Item {
  id: burst
  property string word: ""
  property var tone: null
  property bool moves: true
  width: text.implicitWidth + text.font.pixelSize * 2.6; height: text.implicitHeight + text.font.pixelSize * 1.9
  visible: scale > 0.02
  scale: 0
  rotation: -9
  property real size: 34
  function land(w) { if (w === "") return; word = w; show.restart(); }
  function clear() { show.stop(); scale = 0; }
  SequentialAnimation {
    id: show
    NumberAnimation { target: burst; property: "scale"; from: burst.moves ? 0 : 1; to: 1; duration: burst.moves ? 240 : 1; easing.type: Easing.OutBack; easing.overshoot: 3.4 }
    PauseAnimation { duration: 1250 }
    NumberAnimation { target: burst; property: "scale"; to: 0; duration: burst.moves ? 150 : 1; easing.type: Easing.InBack }
  }
  component Star: Shape {
    id: star
    property color ink
    anchors.fill: parent
    preferredRendererType: Shape.CurveRenderer
    ShapePath {
      fillColor: star.ink; strokeColor: "#1b1a1f"; strokeWidth: 4; joinStyle: ShapePath.MiterJoin; miterLimit: 6
      PathPolyline { path: { const out = [], n = 15; for (let i = 0; i <= 2 * n; i++) { const a = (i % (2 * n)) * Math.PI / n, r = i % 2 ? 0.74 : 0.93 + 0.07 * Math.sin((i % (2 * n)) * 2.3); out.push(Qt.point(star.width / 2 * (1 + r * Math.cos(a)), star.height / 2 * (1 + r * Math.sin(a)))); } return out; } }
    }
  }
  Star { ink: burst.tone?.pop ?? "#ffe27a" }
  Text { id: text; anchors.centerIn: parent; text: burst.word; font.family: Theme.display; font.pixelSize: burst.size; color: burst.tone?.pop === "#e5352b" ? "#fffcf5" : "#1b1a1f" }
}
