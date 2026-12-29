// A file that came with a message: a solid page with its corner folded, the file's name and size, on a tint and without an
// edge of its own, since it always lies in something that has one (Jon, 2026-12-28: too many boxes). `bare` leaves the tint off.
// A click asks to open it (Panel opens it with the desktop's app for its type) while June's inbox keeps it; once it has
// expired the card is greyed and closed.
import QtQuick
import QtQuick.Shapes

Item {
  id: card
  // { n, name, size, expired } from Strip.noteFiles.
  property var file: ({})
  // Where the daemon serves it, or "" before the hello says where files are.
  property string url: ""
  readonly property bool openable: !file.expired && url !== ""
  property bool bare: false
  signal chosen(string url)
  height: 26
  rotation: file.n % 2 === 0 ? -1 : 1
  opacity: file.expired ? 0.5 : 1
  Rectangle { anchors.fill: parent; visible: !card.bare; color: Qt.alpha(Theme.fileCardLine, 0.13); radius: 6 }
  Shape {
    x: 8; y: 4; width: 14; height: 18
    preferredRendererType: Shape.CurveRenderer
    ShapePath {
      strokeColor: "transparent"; fillColor: Theme.fileCardLine
      PathSvg { path: "M 1.5 0 H 7.5 V 6.5 H 14 V 16.5 Q 14 18 12.5 18 H 1.5 Q 0 18 0 16.5 V 1.5 Q 0 0 1.5 0 Z M 9 0 L 14 5 H 9 Z" }
    }
  }
  Text {
    id: size
    objectName: "size"
    anchors.right: parent.right; anchors.rightMargin: 8; anchors.verticalCenter: parent.verticalCenter
    text: card.file.expired ? "expired" : (card.file.size ?? "")
    font.family: Theme.caption; font.pixelSize: 12; color: Theme.noteLine
  }
  Text {
    objectName: "name"
    x: 28; anchors.verticalCenter: parent.verticalCenter
    width: size.x - 8 - x
    text: card.file.name ?? ""
    elide: Text.ElideMiddle
    font.family: Theme.caption; font.weight: Font.Medium; font.pixelSize: 14; color: Theme.noteInk
  }
  MouseArea {
    anchors.fill: parent
    enabled: card.openable
    cursorShape: Qt.PointingHandCursor
    onClicked: card.chosen(card.url)
  }
}
