// The media a message or a desk paragraph names (board.mjs mediaRefs), as thumbnails under it (Jon, 2026-12-14): a
// picture as itself, a PDF as its first page, a video or a recording as a card with its mark, each with its name. A
// click opens it over the window (TaskDetail's Preview), the others beside it to step through; the file is read from
// whichever host holds it (src/media.ts). A picture or PDF that cannot be had (a path in passing, a file since gone)
// shows nothing.
import QtQuick
import "board.mjs" as Board

Flow {
  id: thumbs
  // [{ path, kind, name }] from mediaRefs.
  property var refs: []
  // The hello's media path as a URL, and the host the task runs on ("" for any).
  property string base: ""
  property string host: ""
  // Smaller tiles, for the terminal page's strip, where every row they take is one fewer of the terminal's.
  property bool compact: false
  signal opened(var item)
  visible: refs.length > 0 && base !== ""
  spacing: 8
  function show(at) {
    const set = refs.map(r => Board.mediaPreview(r, Board.mediaUrl(base, host, r.path)));
    opened(Object.assign({}, set[at], { set: set, at: at }));
  }

  // The terminal compares its inline pictures with these decoded thumbnails before cropping.
  function pictures() {
    const pictures = [];
    for (let i = 0; i < tiles.count; i++) {
      const tile = tiles.itemAt(i);
      if (!tile) return [];
      if (tile.modelData.kind === "picture") pictures.push(tile);
    }
    return pictures;
  }

  Repeater {
    id: tiles
    model: thumbs.visible || (thumbs.compact && thumbs.base !== "") ? thumbs.refs : []
    delegate: Item {
      id: tile
      required property var modelData
      required property int index
      readonly property alias image: shot
      readonly property string url: Board.mediaUrl(thumbs.base, thumbs.host, modelData.path)
      readonly property bool still: modelData.kind === "picture" || modelData.kind === "pdf"
      objectName: "mediaThumb"
      visible: !still || shot.status !== Image.Error
      width: thumbs.compact ? 92 : 132; height: thumbs.compact ? 76 : 112

      Rectangle {
        id: frame
        width: parent.width; height: thumbs.compact ? 58 : 92; radius: 6
        color: tile.still && shot.status === Image.Ready && tile.modelData.kind === "pdf" ? "#ffffff" : Qt.alpha(Theme.muted, 0.15)
        border.color: hover.containsMouse ? Theme.pageInk : Qt.alpha(Theme.muted, 0.5); border.width: 1
        clip: true
        Image {
          id: shot
          anchors.fill: parent; anchors.margins: 1
          source: tile.modelData.kind === "picture" ? tile.url : tile.modelData.kind === "pdf" ? tile.url + "/page/1" : ""
          sourceSize.width: 264; sourceSize.height: 184
          fillMode: Image.PreserveAspectCrop
          asynchronous: true; cache: true
        }
        Text {
          anchors.centerIn: parent
          visible: !tile.still || shot.status !== Image.Ready
          text: tile.still ? "…" : tile.modelData.kind === "audio" ? "♪" : "▶"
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
        onClicked: thumbs.show(tile.index)
      }
    }
  }
}
