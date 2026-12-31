// Between the test card and the broadcast, Radio June's picture is static, as on a set that finds its signal (Jon, 2026-12-30):
// from the press of Play until the programme's first picture is THERE, which then comes through it. If that takes long, the
// stage says itself what it is waiting for. Without motion the static stands still, and gives way at once.
import QtQuick

Item {
  id: snow
  property bool there: false
  property bool moves: true
  property real amount: 0
  visible: amount > 0
  Accessible.role: Accessible.StaticText
  Accessible.name: "Tuning in"
  readonly property bool over: amount === 1 && !least.running && (there || !most.running)
  onOverChanged: if (over) { if (moves) clears.start(); else amount = 0; }
  function start() { clears.stop(); least.restart(); most.restart(); amount = 1; }
  function stop() { clears.stop(); amount = 0; }
  Timer { id: least; interval: 700 }
  Timer { id: most; interval: 4000 }
  NumberAnimation { id: clears; target: snow; property: "amount"; to: 0; duration: 450; easing.type: Easing.InOutSine }
  ShaderEffect {
    id: specks
    anchors.fill: parent
    property real time: 0
    property real amount: snow.amount
    property size size: Qt.size(width, height)
    fragmentShader: "stage-static.frag.qsb"
    Timer { interval: 50; repeat: true; running: snow.visible && snow.moves; onTriggered: specks.time += 0.05 }
  }
}
