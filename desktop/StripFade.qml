// The top of June's strip, where older panels scroll under her rail: a short fade into the paper instead of a hard cut
// through a panel (Jon, 2026-12-15). Over the strip LIST, while anything is scrolled past its top.
import QtQuick

Rectangle {
  required property Flickable list
  anchors.top: list.top
  anchors.left: list.left
  anchors.right: list.right
  height: 18
  z: 2
  visible: list.visible && !list.atYBeginning
  gradient: Gradient {
    GradientStop { position: 0; color: Theme.paper }
    GradientStop { position: 1; color: Qt.alpha(Theme.paper, 0) }
  }
}
