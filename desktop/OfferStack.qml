// Answers prepared for a question (src/answers.ts, src/suggest.ts; Jon, 2026-12-28, from Muse): up to three whole
// messages, one above the other over a compose bar's empty box. A click sends one as it is; its pencil, or a right click,
// puts it in the box to edit; ✕ puts them all away for this turn. Ctrl+1, 2 and 3 send them from the box.
import QtQuick
import QtQuick.Shapes

Item {
  id: stack
  objectName: "offerStack"
  property var answers: []
  property color ink: Theme.surfaceInk
  property color muted: Theme.surfaceMuted
  property color accent: Theme.action
  signal send(string words)
  signal edit(string words)
  signal dismiss()
  implicitHeight: list.height
  height: implicitHeight

  Column {
    id: list
    width: stack.width
    spacing: 6
    Repeater {
      model: stack.answers
      delegate: Item {
        id: answer
        required property string modelData
        required property int index
        objectName: "offer" + index
        width: list.width - (index === 0 ? 30 : 0)
        height: Math.max(36, words.implicitHeight + 16)
        // Dashed: an answer that is not his yet.
        Shape {
          anchors.fill: parent
          preferredRendererType: Shape.CurveRenderer
          ShapePath {
            fillColor: Qt.alpha(stack.accent, area.pressed ? 0.20 : area.containsMouse || pencil.containsMouse ? 0.12 : 0.04)
            strokeColor: Qt.alpha(stack.accent, area.containsMouse || pencil.containsMouse ? 0.95 : 0.6)
            strokeWidth: 1.4
            strokeStyle: ShapePath.DashLine
            dashPattern: [4, 3]
            PathRectangle { x: 1; y: 1; width: answer.width - 2; height: answer.height - 2; radius: Theme.consoleStyle ? 4 : 13 }
          }
        }
        Text {
          id: words
          anchors.left: parent.left; anchors.leftMargin: 13
          anchors.right: pencil.left; anchors.rightMargin: 4
          anchors.verticalCenter: parent.verticalCenter
          text: answer.modelData
          textFormat: Text.PlainText
          wrapMode: Text.Wrap; maximumLineCount: 3; elide: Text.ElideRight
          font.family: Theme.lettering; font.pixelSize: 14
          color: stack.ink
        }
        MouseArea {
          id: area
          anchors.fill: parent
          hoverEnabled: true; cursorShape: Qt.PointingHandCursor
          acceptedButtons: Qt.LeftButton | Qt.RightButton
          onClicked: mouse => mouse.button === Qt.RightButton ? stack.edit(answer.modelData) : stack.send(answer.modelData)
        }
        MouseArea {
          id: pencil
          objectName: "offerEdit" + answer.index
          anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
          width: 34; height: Math.min(36, parent.height)
          hoverEnabled: true; cursorShape: Qt.PointingHandCursor
          onClicked: stack.edit(answer.modelData)
          Text { anchors.centerIn: parent; text: "✎"; font.pixelSize: 15; color: pencil.containsMouse ? stack.ink : stack.muted; opacity: area.containsMouse || pencil.containsMouse ? 1 : 0.55 }
          Accessible.role: Accessible.Button
          Accessible.name: "Edit the answer: " + answer.modelData
          Accessible.onPressAction: stack.edit(answer.modelData)
        }
        Accessible.role: Accessible.Button
        Accessible.name: "Answer: " + answer.modelData
        Accessible.onPressAction: stack.send(answer.modelData)
      }
    }
  }
  MouseArea {
    id: away
    objectName: "offerDismiss"
    anchors.right: parent.right; y: 0
    width: 26; height: 36
    hoverEnabled: true; cursorShape: Qt.PointingHandCursor
    onClicked: stack.dismiss()
    Text { anchors.centerIn: parent; text: "✕"; font.pixelSize: 13; color: away.containsMouse ? stack.ink : stack.muted }
    Accessible.role: Accessible.Button
    Accessible.name: "Put the answers away"
    Accessible.onPressAction: stack.dismiss()
  }
}
