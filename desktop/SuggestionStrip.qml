// A suggestion over a compose bar's empty box (src/suggest.ts; Jon, 2026-12-21): what the agent will likely hear next,
// in one line. Its words put it in the box to edit (or Right in the box); the arrow sends it as it is (or Ctrl+Enter);
// ✕ puts it away for this turn. Typing ignores it. The bar draws it above its words, as it draws attached files.
import QtQuick
import QtQuick.Shapes

Item {
  id: strip
  objectName: "suggestionStrip"
  property string text: ""
  property color ink: Theme.surfaceInk
  property color muted: Theme.surfaceMuted
  property color accent: Theme.accent
  property color onAccent: Theme.surface
  signal send()
  signal edit()
  signal dismiss()
  height: 34

  // Its words: a click edits them in the box.
  Rectangle {
    id: words
    objectName: "suggestionEdit"
    anchors.left: parent.left; anchors.right: sendButton.left; anchors.rightMargin: 6
    anchors.verticalCenter: parent.verticalCenter
    height: 30; radius: Theme.consoleStyle ? 4 : 15
    color: wordsArea.containsMouse ? Qt.alpha(strip.accent, 0.10) : Qt.alpha(strip.accent, 0.05)
    border.color: Qt.alpha(strip.accent, wordsArea.containsMouse ? 0.55 : 0.30); border.width: 1
    Text {
      anchors.left: parent.left; anchors.leftMargin: 12
      anchors.right: parent.right; anchors.rightMargin: 12
      anchors.verticalCenter: parent.verticalCenter
      text: strip.text
      elide: Text.ElideRight
      maximumLineCount: 1
      font.family: Theme.lettering; font.pixelSize: 14; font.italic: true
      color: strip.ink
    }
    MouseArea { id: wordsArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: strip.edit() }
    Accessible.role: Accessible.Button
    Accessible.name: "Edit the suggestion: " + strip.text
    Accessible.onPressAction: strip.edit()
  }
  // Send it as it is.
  Rectangle {
    id: sendButton
    objectName: "suggestionSend"
    anchors.right: away.left; anchors.rightMargin: 2
    anchors.verticalCenter: parent.verticalCenter
    width: 30; height: 30; radius: Theme.consoleStyle ? 4 : 15
    color: sendArea.containsMouse ? strip.accent : Qt.alpha(strip.accent, 0.85)
    Shape {
      anchors.centerIn: parent
      width: 24; height: 24; scale: 0.75
      preferredRendererType: Shape.CurveRenderer
      ShapePath { fillColor: strip.onAccent; strokeWidth: -1; strokeColor: "transparent"; PathSvg { path: "M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z" } }
    }
    MouseArea { id: sendArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: strip.send() }
    Accessible.role: Accessible.Button
    Accessible.name: "Send the suggestion"
    Accessible.onPressAction: strip.send()
  }
  // Put it away for this turn.
  Item {
    id: away
    objectName: "suggestionDismiss"
    anchors.right: parent.right
    anchors.verticalCenter: parent.verticalCenter
    width: 26; height: 30
    Text { anchors.centerIn: parent; text: "✕"; font.pixelSize: 13; color: awayArea.containsMouse ? strip.ink : strip.muted }
    MouseArea { id: awayArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: strip.dismiss() }
    Accessible.role: Accessible.Button
    Accessible.name: "Put the suggestion away"
    Accessible.onPressAction: strip.dismiss()
  }
}
