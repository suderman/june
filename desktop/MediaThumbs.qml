// The media a message or a desk paragraph names (board.mjs mediaRefs), as thumbnails under it (Jon, 2026-12-14): a
// picture as itself, a PDF as its first page, a video or a recording as a card with its mark, each with its name. A
// click opens it over the window (TaskDetail's Preview); the file is read from whichever host holds it (src/media.ts).
import QtQuick
import "board.mjs" as Board

Flow {
  id: thumbs
  // [{ path, kind, name }] from mediaRefs.
  property var refs: []
  // The hello's media path as a URL, and the host the task runs on ("" for any).
  property string base: ""
  property string host: ""
  signal opened(var item)
  visible: refs.length > 0 && base !== ""
  spacing: 8

  Repeater {
    model: thumbs.visible ? thumbs.refs : []
    delegate: Item {
      id: tile
      required property var modelData
      readonly property string url: Board.mediaUrl(thumbs.base, thumbs.host, modelData.path)
      readonly property bool still: modelData.kind === "picture" || modelData.kind === "pdf"
      objectName: "mediaThumb"
      width: 132; height: 112

      Rectangle {
        id: frame
        width: parent.width; height: 92; radius: 6
        color: tile.still && shot.status === Image.Ready && tile.modelData.kind === "pdf" ? "#ffffff" : Theme.line
        border.color: hover.containsMouse ? Theme.pageInk : Theme.line; border.width: 1
        clip: true
        Image {
          id: shot
          anchors.fill: parent; anchors.margins: 1
          visible: tile.still
          source: tile.modelData.kind === "picture" ? tile.url : tile.modelData.kind === "pdf" ? tile.url + "/page/1" : ""
          sourceSize.width: 264; sourceSize.height: 184
          fillMode: Image.PreserveAspectCrop
          asynchronous: true; cache: true
        }
        Text {
          anchors.centerIn: parent
          visible: !tile.still || shot.status !== Image.Ready
          text: tile.still ? (shot.status === Image.Error ? "unavailable" : "…") : tile.modelData.kind === "audio" ? "♪" : "▶"
          font.pixelSize: tile.still ? 12 : 30; color: Theme.muted
        }
      }
      Words {
        anchors.top: frame.bottom; anchors.topMargin: 3
        width: parent.width
        role: "meta"; color: Theme.muted
        text: tile.modelData.name
        elide: Text.ElideMiddle
      }
      MouseArea {
        id: hover
        anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
        onClicked: thumbs.opened(Board.mediaPreview(tile.modelData, tile.url))
      }
    }
  }
}
