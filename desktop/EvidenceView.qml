// Recall evidence June cited, as its source shows it (Jon, 2026-12-18): a chat's messages in its app's bubbles and
// colours (Telegram, iMessage, Google Messages), Slack's rows, or an email or event as a page, the cited message marked
// among those around it. Shown in Preview over the window; the rows and looks come from evidence.mjs, the same as
// the phone's.
import QtQuick
import "evidence.mjs" as Evidence

Rectangle {
  id: view
  // src/evidence.ts readEvidence, or null while it loads.
  property var evidence: null
  readonly property var look: Evidence.evidenceLook(evidence?.source ?? "")
  readonly property var header: Evidence.evidenceHeader(evidence, Date.now())
  readonly property var rows: evidence ? Evidence.evidenceRows(evidence, Date.now()) : []
  readonly property var fields: Evidence.evidenceFields(evidence)
  readonly property bool page: !!(evidence?.email || evidence?.event)
  readonly property string font: "sans-serif"
  function scrollBy(dy) { flick.contentY = Math.max(0, Math.min(Math.max(0, flick.contentHeight - flick.height), flick.contentY + dy)); }
  function toggleBottomTop() { const maxY = Math.max(0, flick.contentHeight - flick.height); flick.contentY = flick.contentY >= maxY - 8 ? 0 : maxY; }
  color: look.ground
  radius: 12
  clip: true
  MouseArea { anchors.fill: parent; onWheel: wheel => wheel.accepted = false }

  Rectangle {
    id: bar
    width: parent.width; height: 60
    color: view.look.header
    Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: "#000000"; opacity: 0.08 }
    Column {
      anchors.verticalCenter: parent.verticalCenter
      x: 18; width: parent.width - 36
      spacing: 2
      Text { width: parent.width; elide: Text.ElideRight; text: view.header.title; color: view.look.headerInk; font.family: view.font; font.pixelSize: 16; font.weight: Font.DemiBold }
      Text { width: parent.width; elide: Text.ElideRight; text: view.header.meta; color: view.look.headerMeta; font.family: view.font; font.pixelSize: 12 }
    }
  }

  Flickable {
    id: flick
    anchors { top: bar.bottom; left: parent.left; right: parent.right; bottom: parent.bottom }
    contentWidth: width; contentHeight: body.height + 28
    boundsBehavior: Flickable.StopAtBounds
    clip: true
    // Opened at the cited message, as the app would scroll to it.
    property bool placed: false
    onContentHeightChanged: Qt.callLater(place)
    function place() {
      if (placed || !view.evidence) return;
      const mark = body.cited;
      if (!mark) return;
      placed = true;
      const y = mark.mapToItem(body, 0, 0).y;
      contentY = Math.max(0, Math.min(contentHeight - height, y - height / 2 + mark.height / 2));
    }
    Connections { target: view; function onEvidenceChanged() { flick.placed = false; flick.contentY = 0; } }

    Column {
      id: body
      y: 14
      width: flick.width
      spacing: 0
      property Item cited: null

      // An email or an event: its lines, then its words, as a page.
      Column {
        visible: view.page
        x: 22; width: parent.width - 44
        spacing: 6
        Repeater {
          model: view.page ? view.fields : []
          delegate: Row {
            required property var modelData
            spacing: 10
            Text { width: 62; text: modelData[0]; color: view.look.meta; font.family: view.font; font.pixelSize: 13 }
            Text { width: body.width - 44 - 72; text: modelData[1]; wrapMode: Text.Wrap; color: view.look.theirsInk; font.family: view.font; font.pixelSize: 13 }
          }
        }
        Rectangle { visible: view.evidence?.email ? true : false; width: parent.width; height: 1; color: "#000000"; opacity: 0.1 }
        TextEdit {
          visible: view.evidence?.email ? true : false
          width: parent.width
          readOnly: true; selectByMouse: true; wrapMode: TextEdit.Wrap
          text: view.evidence?.email ? (view.evidence.messages?.[0]?.text ?? "") : ""
          color: view.look.theirsInk; selectionColor: "#b4d5fe"; selectedTextColor: color
          font.family: view.font; font.pixelSize: 14
        }
      }

      Repeater {
        model: view.page ? [] : view.rows
        delegate: Item {
          id: row
          required property var modelData
          readonly property bool day: modelData.kind === "day"
          readonly property bool mine: modelData.me === true
          readonly property bool cited: modelData.cited === true
          width: body.width
          height: day ? 40 : (view.look.bubbles ? bubble.height + (modelData.last ? 8 : 3) : slackRow.height + 2)
          Component.onCompleted: if (cited) body.cited = row

          // The day, centred, as each app sets it between days.
          Rectangle {
            visible: row.day
            anchors.centerIn: parent
            width: dayText.implicitWidth + 20; height: 24; radius: 12
            color: view.evidence?.source === "telegram" ? "#000000" : "transparent"
            opacity: view.evidence?.source === "telegram" ? 0.22 : 1
          }
          Text {
            id: dayText
            visible: row.day
            anchors.centerIn: parent
            text: row.modelData.text ?? ""
            color: view.evidence?.source === "telegram" ? "#ffffff" : view.look.meta
            font.family: view.font; font.pixelSize: 12; font.weight: Font.DemiBold
          }

          // The cited message, marked across the row as an app marks a message it jumps to.
          Rectangle { visible: row.cited; anchors.fill: parent; anchors.topMargin: -2; color: view.look.cite; opacity: view.look.bubbles ? 0.7 : 1 }

          // A chat's bubble: the user's on the right, everyone else's on the left, the name on a group's first.
          Rectangle {
            id: bubble
            visible: !row.day && view.look.bubbles
            readonly property real most: row.width * 0.74
            x: row.mine ? row.width - width - 14 : 14
            y: 2
            width: Math.min(most, Math.max(words.implicitWidth, name.visible ? name.implicitWidth : 0, stamp.implicitWidth + 4) + 24)
            height: (name.visible ? name.height + 2 : 0) + words.height + 30
            radius: view.look.radius
            color: row.mine ? view.look.mine : view.look.theirs
            border.color: row.cited ? "#e2b93b" : "transparent"; border.width: row.cited ? 2 : 0
            Text {
              id: name
              visible: !row.mine && row.modelData.first === true && view.evidence?.group === true
              x: 12; y: 7
              text: row.modelData.who ?? ""
              color: row.modelData.colour ?? view.look.meta
              font.family: view.font; font.pixelSize: 13; font.weight: Font.DemiBold
            }
            TextEdit {
              id: words
              x: 12; y: name.visible ? name.y + name.height + 2 : 7
              width: Math.min(implicitWidth, bubble.most - 24)
              readOnly: true; selectByMouse: true; wrapMode: TextEdit.Wrap
              text: row.modelData.photo && row.modelData.text === "" ? "📷 Photo" : (row.modelData.text ?? "")
              color: row.mine ? view.look.mineInk : view.look.theirsInk
              font.family: view.font; font.pixelSize: 15
              font.italic: row.modelData.photo === true && row.modelData.text === ""
              selectionColor: "#b4d5fe"; selectedTextColor: "#000000"
            }
            Text {
              id: stamp
              anchors.right: parent.right; anchors.rightMargin: 10
              anchors.bottom: parent.bottom; anchors.bottomMargin: 5
              text: row.modelData.time ?? ""
              color: row.mine ? view.look.mineMeta : view.look.meta
              font.family: view.font; font.pixelSize: 11
            }
          }

          // Slack: every message on the page, a sender's square and bold name heading a run.
          Item {
            id: slackRow
            visible: !row.day && !view.look.bubbles
            x: 18; y: 2
            width: row.width - 36
            height: Math.max(row.modelData.first ? 40 : 0, slackWords.y + slackWords.height + 4)
            Rectangle {
              visible: row.modelData.first === true
              width: 36; height: 36; radius: 6
              color: row.modelData.colour ?? "#4a154b"
              Text { anchors.centerIn: parent; text: row.modelData.initials ?? ""; color: "#ffffff"; font.family: view.font; font.pixelSize: 14; font.weight: Font.Bold }
            }
            Row {
              id: slackHead
              visible: row.modelData.first === true
              x: 46; y: 0
              spacing: 8
              Text { text: row.modelData.who ?? ""; color: view.look.theirsInk; font.family: view.font; font.pixelSize: 15; font.weight: Font.Black }
              Text { anchors.baseline: parent.children[0].baseline; text: row.modelData.time ?? ""; color: view.look.meta; font.family: view.font; font.pixelSize: 12 }
            }
            TextEdit {
              id: slackWords
              x: 46; y: row.modelData.first ? slackHead.height + 2 : 0
              width: parent.width - 46
              readOnly: true; selectByMouse: true; wrapMode: TextEdit.Wrap
              text: row.modelData.photo && row.modelData.text === "" ? "📷 Photo" : (row.modelData.text ?? "")
              color: view.look.theirsInk; selectionColor: "#b4d5fe"; selectedTextColor: color
              font.family: view.font; font.pixelSize: 15
            }
          }
        }
      }
    }
  }
}
