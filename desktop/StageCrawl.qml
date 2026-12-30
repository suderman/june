// The line of headlines along the top of Workshop Radio's picture (src/radio-desk.ts crawl): what is on the go, what has a question, and what
// is next. It runs while the programme does; where little is to move, one stands at a time.
import QtQuick

Rectangle {
  id: crawl
  property var headlines: []
  property var tone: null
  property bool runs: true
  property bool moves: true
  property int nth: 0
  readonly property bool any: headlines.length > 0
  // A new list waits for the old one to have run through.
  property var shown: []
  function take() { if (shown.length === 0 || !roll.running) { shown = headlines; } }
  onHeadlinesChanged: take()
  Component.onCompleted: take()
  height: 30
  color: "#1b1a1f"
  clip: true
  visible: any
  Accessible.role: Accessible.StaticText
  Accessible.name: headlines.map(h => h.tag + ": " + h.text).join(". ")
  Item {
    anchors { left: parent.left; right: clockface.left; top: parent.top; bottom: parent.bottom }
    clip: true
    Row {
      id: row
      height: parent.height
      spacing: 0
      Repeater {
        model: crawl.moves ? crawl.shown.concat(crawl.shown) : crawl.shown.length > 0 ? [crawl.shown[crawl.nth % crawl.shown.length]] : []
        delegate: Row {
          required property var modelData
          height: row.height; spacing: 9; rightPadding: 26
          Rectangle {
            anchors.verticalCenter: parent.verticalCenter
            width: tag.implicitWidth + 14; height: 20
            color: modelData.tag === "Question" ? "#e5352b" : crawl.tone?.ground ?? "#ffc93c"
            Text { id: tag; anchors.centerIn: parent; text: modelData.tag; textFormat: Text.PlainText; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 13; color: modelData.tag === "Question" ? "#fffcf5" : "#1b1a1f" }
          }
          Text { height: parent.height; verticalAlignment: Text.AlignVCenter; text: modelData.text; textFormat: Text.PlainText; font.family: Theme.caption; font.weight: Font.Medium; font.pixelSize: 15; color: "#fffcf5" }
        }
      }
      NumberAnimation on x {
        id: roll
        running: crawl.moves && crawl.any && row.width > 0
        paused: running && !crawl.runs
        from: 0; to: -row.width / 2
        duration: Math.max(4000, row.width / 2 / 52 * 1000)
        onFinished: { crawl.shown = crawl.headlines; restart(); }
      }
    }
  }
  Timer { interval: 5000; repeat: true; running: !crawl.moves && crawl.runs && crawl.any; onTriggered: { crawl.nth++; if (crawl.nth % Math.max(1, crawl.shown.length) === 0) crawl.shown = crawl.headlines; } }
  Rectangle {
    id: clockface
    anchors { right: parent.right; top: parent.top; bottom: parent.bottom }
    width: time.implicitWidth + 20
    color: crawl.tone?.ground ?? "#ffc93c"
    Text { id: time; anchors.centerIn: parent; font.family: Theme.display; font.pixelSize: 15; color: "#1b1a1f"; text: Qt.formatTime(new Date(), "h:mm") }
    Timer { interval: 5000; repeat: true; running: crawl.visible; onTriggered: time.text = Qt.formatTime(new Date(), "h:mm") }
  }
  Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 2; color: crawl.tone?.ground ?? "#ffc93c" }
}
