// A short caption over the bottom of the strip: a command's reply, an error, or why a balloon was kept. ACTIONTEXT,
// when set, is a link after the words, such as undo, and a click on it is ACTED.
import QtQuick

Rectangle {
  id: toast
  property string text: ""
  property string actionText: ""
  signal acted()

  visible: text !== ""
  // It is slipped in from below, with a small overshoot; gone, it is gone.
  property real drop: 0
  transform: Translate { y: toast.drop }
  onVisibleChanged: if (visible && Qt.styleHints.accessibility.motionPreference !== 1) slip.restart()
  NumberAnimation { id: slip; target: toast; property: "drop"; from: 16; to: 0; duration: 220; easing.type: Easing.OutBack }
  width: Math.min(toastText.implicitWidth + 28 + (action.visible ? action.implicitWidth + 16 : 0), (parent ? parent.width : 400) - 48)
  height: toastText.height + 14
  color: Theme.captionFill
  border.color: Theme.balloonLine
  border.width: 2
  Text {
    id: toastText
    anchors.verticalCenter: parent.verticalCenter
    x: 14
    width: Math.min(implicitWidth, toast.width - 28 - (action.visible ? action.implicitWidth + 16 : 0))
    wrapMode: Text.Wrap
    text: toast.text
    font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.button.size
    color: Theme.captionInk
  }
  Text {
    id: action
    visible: toast.actionText !== ""
    anchors.verticalCenter: parent.verticalCenter
    anchors.right: parent.right
    anchors.rightMargin: 14
    text: toast.actionText
    font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.button.size; font.underline: true
    color: Theme.captionInk
    MouseArea { anchors.fill: parent; anchors.margins: -8; cursorShape: Qt.PointingHandCursor; onClicked: toast.acted() }
  }
}
