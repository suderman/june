// A time that plays: a small triangle and the clock, two bars while its exchange is being said. `solid` stands on a
// picture. `fresh` marks something of June's that was missed, and `strong` the one Play begins from.
import QtQuick
import "stage-talk.mjs" as Talk

Item {
  id: button
  property string time: "0:00"
  property bool on: false
  property bool paused: false
  property bool solid: false
  property bool fresh: false
  property bool strong: false
  signal clicked()
  readonly property color ink: solid ? (on ? Theme.actionInk : fresh ? "#ffffff" : Theme.surfaceInk) : on ? Theme.here : fresh ? Theme.accent : strong ? Theme.pageInk : Theme.muted
  // Easy to hit with a thumb, whatever its drawn size.
  implicitWidth: line.width + (solid ? 26 : 16)
  implicitHeight: solid ? 34 : 36
  width: implicitWidth; height: implicitHeight
  Accessible.role: Accessible.Button
  Accessible.name: (on && !paused ? "Pause " : "Replay ") + Talk.clock(time)
  Accessible.onPressAction: clicked()
  Rectangle { visible: button.solid; anchors.fill: parent; radius: height / 2; color: button.on ? Theme.here : button.fresh ? Theme.accent : Theme.surface; border.color: Theme.neon ? Theme.edge : Theme.ink; border.width: 2 }
  Row {
    id: line
    anchors.centerIn: parent
    spacing: 5
    Item {
      width: 9; height: 11
      anchors.verticalCenter: parent.verticalCenter
      Canvas {
        id: glyph
        readonly property bool bars: button.on && !button.paused
        readonly property color ink: button.ink
        width: 9; height: 11
        onBarsChanged: requestPaint()
        onInkChanged: requestPaint()
        onPaint: {
          const c = getContext("2d"); c.reset(); c.fillStyle = ink;
          if (bars) { c.fillRect(0.5, 0.5, 3, 10); c.fillRect(5.5, 0.5, 3, 10); }
          else { c.beginPath(); c.moveTo(0.5, 0.5); c.lineTo(8.5, 5.5); c.lineTo(0.5, 10.5); c.closePath(); c.fill(); }
        }
      }
    }
    Text { text: Talk.clock(button.time); font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 14; color: button.ink }
  }
  HoverHandler { cursorShape: Qt.PointingHandCursor }
  TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: button.clicked() }
}
