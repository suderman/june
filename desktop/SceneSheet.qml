// One drawing of a sheet, laid in June's room (Scenery.qml): something a poke set moving there, or who came to the window.
import QtQuick

Item {
  id: sheet
  property url source: ""
  property int columns: 1
  property int frames: 1
  // The drawing that is up, -1 for none.
  property int frame: -1
  property bool mirror: false
  readonly property int rows: Math.ceil(frames / columns)
  clip: true
  // Hidden by where it is, not with `visible`: what is drawn in a hidden layer misses that change (Scenery.qml).
  Item {
    anchors.fill: parent
    transform: Scale { origin.x: sheet.width / 2; xScale: sheet.mirror ? -1 : 1 }
    Image {
      source: sheet.source
      asynchronous: true
      smooth: true
      width: sheet.width * sheet.columns; height: sheet.height * sheet.rows
      x: sheet.frame < 0 ? sheet.width * 2 : -sheet.width * (sheet.frame % sheet.columns)
      y: sheet.frame < 0 ? 0 : -sheet.height * Math.floor(sheet.frame / sheet.columns)
    }
  }
}
