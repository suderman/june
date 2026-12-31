// Between the test card and the broadcast, Radio June's picture is static, as on a set that finds its signal (Jon, 2026-12-30):
// from the press of Play until the programme's first picture is THERE, which then comes through it. If that takes long, the
// stage says itself what it is waiting for. Off again, the signal is lost in a moment of it before the card. Without motion
// the static stands still, and gives way at once. It is heard for as long as it is seen (StageClicks.qml).
import QtQuick

Item {
  id: snow
  property bool there: false
  property bool moves: true
  property real amount: 0
  property bool lost: false
  visible: amount > 0
  Accessible.role: Accessible.StaticText
  Accessible.name: lost ? "Signal lost" : "Tuning in"
  readonly property bool over: set && amount === 1 && !least.running && (lost || there || !most.running)
  onOverChanged: if (over) { if (moves) clears.start(); else amount = 0; }
  function start() { lost = false; begin(); }
  function lose() { lost = true; begin(); }
  // A timer begun again stops for an instant, which is not its end.
  property bool set: false
  function begin() { set = false; clears.stop(); least.restart(); most.restart(); amount = 1; set = true; }
  function stop() { clears.stop(); amount = 0; }
  Timer { id: least; interval: snow.lost ? 350 : 700 }
  Timer { id: most; interval: 4000 }
  NumberAnimation { id: clears; target: snow; property: "amount"; to: 0; duration: snow.lost ? 250 : 450; easing.type: Easing.InOutSine }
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
