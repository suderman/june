// What June shows on the living comic's stage (Stage.qml): the pictures and files she brought, pinned up at her side like
// prints, each opening large. She keeps her place and size; a stack too long for the room says how many more there are.
import QtQuick

Item {
  id: board
  // { name, size, url, preview, picture } as stage-history.mjs lists them.
  property var files: []
  property string pictures: ""
  property bool moves: true
  signal open(var item)
  signal rest()
  readonly property int most: Math.max(1, Math.min(3, Math.floor((height + 10) / 96)))
  readonly property var up: files.slice(0, most)
  readonly property real gap: 10
  // Prints share the height evenly and are never wider than the room beside her.
  readonly property real tall: Math.min(width * 0.74, (height - gap * (up.length - 1)) / Math.max(1, up.length))
  function show(file) { const url = file.picture ? pictures + file.picture : file.url ?? ""; if (url !== "" && !file.expired) open({ kind: file.preview ?? "picture", url: url, name: file.name || "picture" }); }
  Column {
    id: stack
    anchors.verticalCenter: parent.verticalCenter
    width: parent.width
    spacing: board.gap
    Repeater {
      model: board.up
      delegate: Item {
        id: pin
        required property var modelData
        required property int index
        readonly property string url: modelData.picture ? board.pictures + modelData.picture : modelData.url ?? ""
        readonly property bool drawn: url !== "" && (Boolean(modelData.picture) || modelData.preview === "picture")
        width: board.width; height: drawn ? board.tall : 38
        rotation: index % 2 === 0 ? -2.2 : 1.8
        Accessible.role: Accessible.Button; Accessible.name: "Open " + (modelData.name || "the picture")
        Accessible.onPressAction: board.show(modelData)
        property var hintPress: () => board.show(modelData)
        Rectangle {
          id: sheet
          anchors.centerIn: parent
          width: pin.drawn ? Math.min(parent.width, parent.height / 0.74) : parent.width; height: parent.height
          color: pin.drawn ? "#fffdf6" : Theme.fileCardFill
          border.color: "#1b1a1f"; border.width: 2
          radius: 3
          Image {
            visible: pin.drawn
            anchors.fill: parent; anchors.margins: 7
            source: pin.drawn ? pin.url : ""; sourceSize.width: 520
            asynchronous: true; fillMode: Image.PreserveAspectCrop
          }
          FileCard {
            visible: !pin.drawn; bare: true
            x: 0; width: parent.width / scale; anchors.verticalCenter: parent.verticalCenter
            scale: 1.15; transformOrigin: Item.Left; rotation: 0
            file: Object.assign({ n: pin.index }, pin.modelData); url: pin.url
            onChosen: board.show(pin.modelData)
          }
          scale: near.hovered ? 1.04 : 1
          Behavior on scale { enabled: board.moves; NumberAnimation { duration: 110 } }
        }
        HoverHandler { id: near; cursorShape: Qt.PointingHandCursor }
        TapHandler { enabled: pin.drawn; gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: board.show(pin.modelData) }
        // Put up one after another.
        Component.onCompleted: if (board.moves) drop.start()
        SequentialAnimation { id: drop; PropertyAction { target: pin; property: "opacity"; value: 0 } PauseAnimation { duration: pin.index * 130 } ParallelAnimation { NumberAnimation { target: pin; property: "opacity"; to: 1; duration: 120 } NumberAnimation { target: pin; property: "scale"; from: 1.25; to: 1; duration: 240; easing.type: Easing.OutBack } } }
      }
    }
  }
  Rectangle {
    visible: board.files.length > board.up.length
    anchors { right: stack.right; bottom: stack.bottom; margins: -6 }
    width: many.width + 16; height: 26; radius: 13; color: Theme.surface; border.color: Theme.ink; border.width: 2
    Text { id: many; anchors.centerIn: parent; text: "+" + (board.files.length - board.up.length); font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 13; color: Theme.surfaceInk }
    Accessible.role: Accessible.Button; Accessible.name: "See all " + board.files.length
    HoverHandler { cursorShape: Qt.PointingHandCursor }
    TapHandler { onTapped: board.rest() }
  }
}
