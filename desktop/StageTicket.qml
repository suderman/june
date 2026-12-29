// What Workshop Radio is talking about, as a job card held up to the camera (radio.mjs cutaway): whose it is, how it
// stands, how far along, or a few facts nobody has a job for. StageSlides.qml frames it as it does June's pictures.
import QtQuick
import "clankers.mjs" as Clankers

Rectangle {
  id: ticket
  required property var card
  property var clankers: null
  property real time: 0
  implicitWidth: 560
  implicitHeight: rows.height + 52
  radius: 6
  color: Theme.surface
  border.color: Theme.neon ? Theme.edge : Theme.ink; border.width: 3
  readonly property bool manned: card.harness !== "" && clankers !== null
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
    width: parent.width - 52 - (ticket.manned ? robot.width : 0)
    spacing: 16
    Text {
      width: parent.width
      text: ticket.card.title; textFormat: Text.PlainText
      wrapMode: Text.Wrap; maximumLineCount: 3; elide: Text.ElideRight
      font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 33; lineHeight: 0.95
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
          delegate: Rectangle { required property int index; width: 17; height: 17; radius: 3; border.width: 2; border.color: Theme.surfaceInk; color: index < Math.round(ticket.card.steps.done * Math.min(12, ticket.card.steps.all) / ticket.card.steps.all) ? Theme.keyTone("WORK") : "transparent" }
        }
      }
      Text { text: steps.visible ? ticket.card.steps.done + " of " + ticket.card.steps.all + " done" : ""; font.family: Theme.caption; font.weight: Font.Medium; font.pixelSize: 21; color: Theme.surfaceInk }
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
