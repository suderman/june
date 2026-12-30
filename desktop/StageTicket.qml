// What Workshop Radio is talking about, as a job card held up to the camera (radio.mjs cutaway): whose it is, how it
// stands, how far along, or a few facts nobody has a job for. StageSlides.qml frames it as it does June's pictures.
import QtQuick
import "clankers.mjs" as Clankers

Rectangle {
  id: ticket
  required property var card
  property var clankers: null
  property real time: 0
  property bool moves: true
  property bool up: true
  readonly property var tone: card.tone ?? ({ ground: "#53b1e6", deep: "#1d4f91", pop: "#ffc93c" })
  // Its steps are ticked off one after another as it comes up.
  property real grown: 0
  function fill() { if (!up) return; if (moves) grow.restart(); else grown = 1; }
  onUpChanged: fill()
  Component.onCompleted: fill()
  NumberAnimation { id: grow; target: ticket; property: "grown"; from: 0; to: 1; duration: 1100 }
  implicitWidth: 560
  implicitHeight: rows.height + 52
  radius: 6
  color: Theme.surface
  border.color: Theme.neon ? Theme.edge : Theme.ink; border.width: 3
  readonly property int filled: card.steps ? Math.round(card.steps.done * Math.min(12, card.steps.all) / card.steps.all) : 0
  readonly property bool manned: card.harness !== "" && clankers !== null
  // The clanker stands on a plate of the story's colour.
  Rectangle {
    visible: ticket.manned
    anchors { right: parent.right; top: parent.top; bottom: parent.bottom; margins: 3 }
    width: robot.width + 26; color: ticket.tone.ground; clip: true
    StageDots { anchors.fill: parent; ink: ticket.tone.deep; opacity: 0.6; pitch: 14 }
    Rectangle { width: 3; height: parent.height; color: Theme.neon ? Theme.edge : Theme.ink }
  }
  StageCrew {
    id: robot
    visible: ticket.manned
    anchors { right: parent.right; rightMargin: 14; top: parent.top; topMargin: 20 }
    clankers: ticket.clankers
    beat: ticket.manned ? ({ who: "clanker", harness: ticket.card.harness, name: ticket.card.who, signal: ticket.card.org }) : null
    size: 104
    time: ticket.time
  }
  Column {
    id: rows
    x: 26; y: 26
    width: parent.width - 52 - (ticket.manned ? robot.width + 20 : 0)
    spacing: 16
    Text {
      width: parent.width
      text: ticket.card.title; textFormat: Text.PlainText
      wrapMode: Text.Wrap; maximumLineCount: 3; elide: Text.ElideRight
      font.family: Theme.display; font.pixelSize: text.length > 42 ? 27 : 32; lineHeight: 0.98
      color: Theme.surfaceInk
    }
    Row {
      visible: ticket.card.state !== ""
      spacing: 12
      StateKey { size: 34; orgState: ticket.card.org === "ASK" ? "LOOK" : ticket.card.org; pressed: true }
      Text { height: 34; verticalAlignment: Text.AlignVCenter; text: (ticket.card.who !== "" ? ticket.card.who + ", " : "") + ticket.card.state; textFormat: Text.PlainText; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 24; color: ticket.card.urgent ? Theme.accent : Theme.surfaceMuted }
    }
    Row {
      id: steps
      visible: ticket.card.steps !== null && ticket.card.steps.all > 1
      spacing: 14
      Row {
        spacing: 5
        anchors.verticalCenter: parent.verticalCenter
        Repeater {
          model: steps.visible ? Math.min(12, ticket.card.steps.all) : 0
          delegate: Rectangle { required property int index; width: Math.min(34, (rows.width - 96) / Math.max(1, Math.min(12, ticket.card.steps?.all ?? 1)) - 5); height: 26; radius: 2; readonly property real come: Math.max(0, Math.min(1, ticket.grown * 13 - index)); scale: index < ticket.filled ? 1 + 0.35 * Math.sin(come * Math.PI) : 1; border.width: 2; border.color: Theme.surfaceInk; color: index < ticket.filled && come > 0.4 ? ticket.tone.ground : "transparent" }
        }
      }
      Text { text: steps.visible ? ticket.card.steps.done + "/" + ticket.card.steps.all : ""; font.family: Theme.display; font.pixelSize: 28; color: Theme.surfaceInk }
    }
    Repeater {
      model: ticket.card.facts.slice(0, 3)
      delegate: Text {
        required property string modelData
        width: rows.width
        text: modelData; textFormat: Text.PlainText
        wrapMode: Text.Wrap; maximumLineCount: 3; elide: Text.ElideRight
        font.family: Theme.caption; font.weight: Font.Medium; font.pixelSize: 23; color: Theme.surfaceInk
      }
    }
  }
}
