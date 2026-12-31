// Radio June's picture while it is paused, or a replay's in Chat, held as a video recorder holds a tape: a still of June's
// stage over the stage itself, with only the tracking wriggling over it (stage-pause.frag). The keys stand over it as they
// were. What is behind the still goes on taking presses, so words and cards on it can still be opened; what a press changes is
// held anew.
import QtQuick

Item {
  id: pause
  required property Item stage
  property bool on: false
  // Without motion the tracking stands still as well.
  property bool moves: true
  // How much of it, from the top, the bands wander over, clear of the words below; 0 is all of it.
  property real clear: 0
  visible: on
  // The tape is still being run over the stage (StageTape.qml).
  property bool winds: false
  // Another size, other words, the other scheme, a run of the tape, or a stage just come up, whose pictures are still being
  // read: it is watched until that has settled.
  readonly property string holds: [winds, stage.visible, stage.width, stage.height, stage.drawn, stage.words, stage.working, Theme.neon].join("|")
  onHoldsChanged: if (on) settling.restart()
  onOnChanged: { settling.stop(); if (on) picture.scheduleUpdate(); }
  Component.onCompleted: if (on) settling.restart()
  Timer { id: settling; interval: 1500 }
  ShaderEffectSource { id: picture; anchors.fill: parent; sourceItem: pause.on ? pause.stage : null; hideSource: pause.on; live: settling.running }
  ShaderEffect {
    id: tracking
    anchors.fill: parent
    property var source: picture
    property real time: 0
    property size size: Qt.size(width, height)
    property real span: pause.clear > 0 ? Math.min(pause.clear, height) : height
    fragmentShader: "stage-pause.frag.qsb"
    // Twenty times a second is as much as a tape shows.
    Timer { interval: 50; repeat: true; running: pause.visible && pause.stage.visible && pause.moves; onTriggered: tracking.time += 0.05 }
  }
}
