// The tape running to another scene, in the time it takes to say so: `run` winds it back (-1) or on (1), and its symbol stands
// over the picture. The picture itself squiggles past in stage-tape.frag, which StageScroll.qml lays over June's stage.
// With no motion wanted there is only the symbol.
import QtQuick

Item {
  id: tape
  property int way: -1
  property real roll: 0
  readonly property bool running: wind.running
  readonly property int lasts: 480
  function run(to) { way = to; wind.restart(); }
  visible: running
  NumberAnimation { id: wind; target: tape; property: "roll"; from: 0; to: 1; duration: tape.lasts }
  StageGlyph { anchors.centerIn: parent; anchors.horizontalCenterOffset: 4; anchors.verticalCenterOffset: 4; span: 88; kind: symbol.kind; ink: "#a0100c18" }
  StageGlyph { id: symbol; anchors.centerIn: parent; span: 88; kind: tape.way < 0 ? "back" : "on"; ink: "#ffffff" }
}
