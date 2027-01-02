// A compose bar while it records (Hearing.qml), as the phone's: ✕ throws it away, the time, how loud it was these last
// seconds, ✎ puts the words in the box and the arrow sends them. Enter sends, Tab edits, Escape throws away.
import QtQuick
import QtQuick.Shapes

Item {
  id: row
  objectName: "micRow"
  property var ear: null
  property color ink: Theme.balloonInk
  property color muted: Theme.muted
  property color accent: Theme.action
  property color onAccent: Theme.surface
  readonly property bool recording: ear?.stage === "recording"
  focus: visible
  onVisibleChanged: if (visible) forceActiveFocus()
  // Escape is this row's before it is a window's.
  Keys.onShortcutOverride: event => { if (event.key === Qt.Key_Escape) event.accepted = true; }
  Keys.onPressed: event => {
    if (event.key === Qt.Key_Escape) ear.cancel();
    else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) ear.finish(false);
    else if (event.key === Qt.Key_Tab) ear.finish(true);
    event.accepted = true;
  }
  component Press: Item {
    id: press
    property string says
    property string glyph
    signal act()
    width: 36; height: 36
    anchors.verticalCenter: parent?.verticalCenter
    Text { anchors.centerIn: parent; text: press.glyph; font.pixelSize: 15; color: area.containsMouse ? row.ink : row.muted }
    MouseArea { id: area; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: press.act() }
    Accessible.role: Accessible.Button; Accessible.name: says; Accessible.onPressAction: act()
  }
  Press { id: away; objectName: "micCancel"; x: 5; glyph: "✕"; says: "Throw the recording away"; onAct: row.ear.cancel() }
  Text {
    id: time
    anchors.left: away.right; anchors.leftMargin: 4; anchors.verticalCenter: parent.verticalCenter
    text: Math.floor((row.ear?.seconds ?? 0) / 60) + ":" + String((row.ear?.seconds ?? 0) % 60).padStart(2, "0")
    font.family: Theme.lettering; font.pixelSize: 15; font.features: ({ tnum: 1 }); color: row.ink
  }
  Item {
    id: sound
    anchors.left: time.right; anchors.leftMargin: 14
    anchors.right: toBox.left; anchors.rightMargin: 10
    height: parent.height; clip: true
    Row {
      visible: row.recording
      anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
      height: 28; spacing: 3
      Repeater {
        model: row.recording ? row.ear.levels : []
        Rectangle { required property real modelData; width: 3; height: Math.max(3, 28 * modelData); radius: 1.5; anchors.verticalCenter: parent.verticalCenter; color: row.accent }
      }
    }
    Text {
      visible: !row.recording
      anchors.verticalCenter: parent.verticalCenter; width: parent.width; elide: Text.ElideRight
      text: row.ear?.stage === "working" ? "Working out the words…" : "Opening the microphone…"
      font.family: Theme.lettering; font.pixelSize: 14; color: row.muted
    }
  }
  Press { id: toBox; objectName: "micEdit"; visible: row.recording; anchors.right: send.left; anchors.rightMargin: 2; glyph: "✎"; says: "Stop, and put the words in the box"; onAct: row.ear.finish(true) }
  Rectangle {
    id: send
    objectName: "micSend"
    anchors.right: parent.right; anchors.rightMargin: 5; anchors.verticalCenter: parent.verticalCenter
    width: 36; height: 36; radius: Theme.consoleStyle ? 4 : 18
    color: row.accent; opacity: row.recording ? 1 : 0.35
    Shape {
      anchors.centerIn: parent; width: 24; height: 24; scale: 0.85
      preferredRendererType: Shape.CurveRenderer
      ShapePath { fillColor: row.onAccent; strokeWidth: -1; PathSvg { path: "M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z" } }
    }
    MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: row.ear.finish(false) }
    Accessible.role: Accessible.Button; Accessible.name: "Stop and send"; Accessible.onPressAction: row.ear.finish(false)
  }
}
