// One line of the living comic's scroll: the user's note, June's words or a clanker's printout, its files, the day it
// opens, and the time that replays its exchange. Real text throughout, to select, copy and follow links.
import QtQuick
import "stage-talk.mjs" as Talk
import "strip.mjs" as Strip
import "light.mjs" as Light
import "flags.mjs" as Flags

Item {
  id: row
  // Its place in the talk, and the line itself and Talk.plan's entry for it ({ show, day, plays, opens, missed }) as JSON,
  // so a talk that changed elsewhere leaves this row alone.
  required property int at
  required property string line
  // Its turn among lines that have just been said, from 0, or -1 for one that was already there.
  required property int coming
  required property string planned
  readonly property var beat: JSON.parse(line)
  readonly property var plan: JSON.parse(planned)
  required property var host
  // Whether its line is being said in a replay, whether its exchange is being replayed, and whether search landed here.
  property bool saying: false
  property bool heard: false
  property bool paused: false
  property bool lit: false
  // The tape stands at it: Play begins here.
  property bool marked: false
  // Marked to be answered (flags.mjs).
  property bool flagged: false
  readonly property bool flaggable: !noted && Flags.canFlag(beat)
  readonly property bool his: beat.who === "user"
  readonly property bool crew: beat.who === "clanker"
  // Something about the talk that nobody says: a notice, or a reply that failed.
  readonly property bool noted: beat.who === "note"
  readonly property bool coded: Boolean(beat.artifact)
  // A moment kept as a picture: she stands beside her words as she did when she said them.
  readonly property bool pictured: Boolean(beat.still) && !host.sorting
  readonly property real most: Math.min(560, width * (his ? 0.76 : 0.86), width - 100)
  visible: plan.show
  // For the pilot's checks: its time and its words.
  readonly property Item timeBox: timeButton.visible ? timeButton : null
  readonly property Item flagBox: flagButton.visible ? flagButton : null
  readonly property Item wordsBox: crew ? report.item : pictured ? picture : said
  height: visible ? (block.y + block.height + 10) * grown : 0

  // ---- Coming in ----
  // A new line makes its own room, so what is above slides up for it, and comes from whoever says it: June's and the
  // user's pop out of their own corner, a clanker's is printed from the top down.
  property real grown: 1
  readonly property bool pops: host.motion === "full" && !crew && !noted
  clip: crew && enter.running
  Component.onCompleted: if (coming >= 0 && visible && host.motion !== "still") { grown = 0; block.opacity = crew ? 1 : 0; enter.start(); }
  SequentialAnimation {
    id: enter
    PauseAnimation { duration: Math.max(0, row.coming) * 160 }
    ParallelAnimation {
      NumberAnimation { target: row; property: "grown"; from: 0; to: 1; duration: row.crew ? 460 : 260; easing.type: row.crew ? Easing.Linear : Easing.OutCubic }
      NumberAnimation { target: block; property: "opacity"; to: 1; duration: 150 }
      NumberAnimation { target: block; property: "scale"; from: row.pops ? 0.7 : 1; to: 1; duration: 380; easing.type: Easing.OutBack; easing.overshoot: 1.9 }
    }
  }
  // While June is writing, and just after, each new line of words is eased in too.
  Timer { id: lively; interval: 600 }
  onLineChanged: if (coming >= 0 && beat.writing) lively.restart()
  Behavior on height { enabled: lively.running && !enter.running && !row.host.sorting && row.host.motion !== "still"; NumberAnimation { duration: 140; easing.type: Easing.OutCubic } }

  Item {
    id: dayRule
    visible: row.plan.day !== ""
    width: parent.width; height: visible ? 38 : 0
    Rectangle { anchors.verticalCenter: parent.verticalCenter; width: parent.width; height: 1.5; color: Theme.rule }
    Rectangle {
      anchors.centerIn: parent
      width: dayText.width + 22; height: dayText.height + 4; color: Theme.paper
      Text { id: dayText; anchors.centerIn: parent; text: row.plan.day ? Talk.dayName(row.plan.day, row.host.today) : ""; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 14; color: Theme.pageInk }
    }
  }
  Item {
    id: block
    y: dayRule.height
    width: parent.width
    transformOrigin: row.his ? Item.BottomRight : Item.BottomLeft
    height: row.pictured ? picture.height : row.crew ? report.height : row.noted ? notice.height : row.coded ? code.height : bubble.height

    // ---- The user's and June's words ----
    Rectangle {
      id: bubble
      visible: !row.crew && !row.pictured && !row.noted && !row.coded
      readonly property real inside: row.most - 30
      x: row.his ? parent.width - width : 0
      width: Math.max(said.visible ? said.width : 0, files.visible ? files.width : 0, quotes.visible ? quotes.width : 0) + 30
      height: said.y + (said.visible ? said.height : 0) + 10 + (files.visible ? files.height + (said.visible ? 8 : 0) : 0)
      radius: 16
      color: row.his ? Theme.noteFill : Theme.balloon
      border.color: row.saying || row.flagged ? Theme.accent : row.lit ? Theme.noteLine : row.his ? Theme.noteLine : Theme.balloonLine
      border.width: row.saying || row.lit || row.flagged ? 3.5 : row.his ? 1.5 : 2.5
      // What this answers: a line of each, which goes to where it was said.
      Column {
        id: quotes
        visible: (row.beat.re ?? []).length > 0
        x: 15; y: 10
        width: visible ? Math.min(bubble.inside, 340) : 0
        spacing: 5
        Repeater {
          model: row.beat.re ?? []
          delegate: Item {
            id: quote
            required property var modelData
            width: quotes.width; height: from.height + what.height
            Rectangle { width: 3; height: parent.height; radius: 1.5; color: Theme.noteInk; opacity: 0.45 }
            Text { id: from; x: 11; text: quote.modelData.name + " · " + Talk.clock(quote.modelData.at.slice(11)); font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 12; color: Theme.noteInk; opacity: 0.8 }
            Text { id: what; x: 11; y: from.height; width: parent.width - x; text: quote.modelData.text; textFormat: Text.PlainText; elide: Text.ElideRight; maximumLineCount: 1; font.family: Theme.caption; font.pixelSize: 13; color: Theme.noteInk; opacity: 0.8 }
            HoverHandler { cursorShape: Qt.PointingHandCursor }
            TapHandler { onTapped: row.host.toQuoted(quote.modelData) }
          }
        }
      }
      TextEdit {
        id: said
        x: 15; y: quotes.visible ? quotes.y + quotes.height + 8 : 10
        width: Math.min(natural.implicitWidth + 2, bubble.inside)
        visible: row.beat.text !== ""
        text: !bubble.visible ? "" : (row.his ? Talk.lettered(row.beat.text) : Strip.markup(row.beat.text, row.host.lettering))
        textFormat: TextEdit.RichText
        readOnly: true; selectByMouse: true
        wrapMode: TextEdit.Wrap
        font.family: row.his ? Theme.caption : Theme.lettering
        font.weight: Font.Medium
        font.pixelSize: row.his ? 15 : 16
        color: row.his ? Theme.noteInk : Theme.balloonInk
        selectionColor: Theme.highlight
        selectedTextColor: color
        onLinkActivated: url => row.host.link(url)
        onSelectedTextChanged: row.host.choose(said, row.beat)
        HoverHandler { cursorShape: said.hoveredLink !== "" ? Qt.PointingHandCursor : Qt.IBeamCursor }
        Text { id: natural; visible: false; text: said.text; textFormat: Text.RichText; font: said.font }
      }
      Column {
        id: files
        visible: (row.beat.files ?? []).length > 0
        x: 15; y: said.visible ? said.y + said.height + 8 : said.y
        spacing: 6
        Repeater {
          model: row.beat.files ?? []
          delegate: Item {
            id: file
            required property var modelData
            required property int index
            // The pilot's day names a picture of its own; the daemon serves the rest.
            readonly property string url: modelData.picture ? row.host.pictures + modelData.picture : modelData.url ?? ""
            readonly property bool drawn: url !== "" && (Boolean(modelData.picture) || modelData.preview === "picture")
            function open() { row.host.preview({ kind: modelData.preview ?? "picture", url: url, name: modelData.name || "picture" }); }
            width: Math.min(236, bubble.inside); height: card.visible ? card.y + card.height : shot.height
            Rectangle {
              id: shot
              visible: file.drawn
              width: parent.width; height: visible ? width * 68 / 96 : 0
              color: Theme.fileCardPage; border.color: Theme.fileCardLine; border.width: 1.5
              Image { anchors.fill: parent; anchors.margins: 1.5; source: file.drawn ? file.url : ""; sourceSize.width: 472; asynchronous: true; fillMode: Image.PreserveAspectCrop }
              TapHandler { onTapped: file.open() }
              HoverHandler { cursorShape: Qt.PointingHandCursor }
            }
            FileCard { id: card; visible: Boolean(file.modelData.name); y: shot.height + (shot.visible ? 4 : 0); width: parent.width; rotation: 0; file: Object.assign({ n: file.index }, file.modelData); url: file.url; onChosen: file.open() }
          }
        }
      }
    }

    // ---- A clanker and its printout ----
    Loader {
      id: report
      active: row.crew
      sourceComponent: Item {
        readonly property real end: slip.x + slip.width
        width: end; height: Math.max(robot.height, slip.height)
        StageCrew { id: robot; clankers: row.host.clankers; beat: row.beat; size: 40 }
        ClankerBalloon {
          id: slip
          y: Math.max(0, Math.min(robot.eye.y - 24, parent.height - height))
          x: robot.width + 12
          maxWidth: row.width - x - 102
          harness: row.beat.harness
          text: row.beat.text
          pixelSize: 19
          edge: row.saying || row.flagged ? Theme.accent : row.lit ? Theme.noteLine : look.line
          edgeWidth: row.saying || row.lit || row.flagged ? 3.5 : 2.5
          tail: ({ edge: "left", at: Math.min(h / 2, 27), base: 13, tip: { x: -14, y: Math.min(h / 2, 27) - 2 } })
          Connections { target: slip.edit; function onSelectedTextChanged() { row.host.choose(slip.edit, row.beat); } }
        }
      }
    }

    // ---- What nobody says ----
    Text {
      id: notice
      visible: row.noted
      x: 20; width: parent.width - 40
      horizontalAlignment: Text.AlignHCenter; wrapMode: Text.Wrap; textFormat: Text.PlainText
      text: row.noted ? (row.beat.failed ? "June's reply failed: " : "") + row.beat.text : ""
      font.family: Theme.caption; font.pixelSize: 13; color: row.beat.failed ? Theme.accent : Theme.muted
    }

    // ---- Code or text June set apart, as the comic draws it ----
    Loader {
      id: code
      active: row.coded
      sourceComponent: Artifact {
        content: row.beat.artifact
        maxWidth: row.most
        border.color: row.saying || row.flagged ? Theme.accent : row.lit ? Theme.noteLine : "#b9a4d8"; border.width: row.saying || row.lit || row.flagged ? 3.5 : 1
        onPreview: item => row.host.preview(item)
        onCopyText: text => row.host.copyText(text)
      }
    }

    // ---- A moment with her in it ----
    Loader {
      id: picture
      active: row.pictured && row.visible
      width: parent.width
      height: row.pictured ? 178 : 0
      sourceComponent: Rectangle {
        id: panel
        clip: true
        color: Light.graded(Theme.tints[1], light)
        // In the light of the hour she said it.
        readonly property var light: Light.look(row.host.hourOf(row.beat), null)
        readonly property var sky: Light.skyLook(light, null)
        readonly property var spec: row.host.poses[row.beat.pose] ?? row.host.poses["idle-attentive"]
        readonly property real face: 92
        readonly property real unit: face / (spec.face[3] * spec.size[1])
        Scenery {
          anchors.fill: parent
          visible: row.host.stage.room !== null
          room: row.host.stage.room
          place: row.host.stage.room ? row.host.stage.placeRoom(panel.width, panel.height) : null
          plate: row.host.stage.plate
          sky: panel.sky
          light: panel.light
          blur: 0.22
        }
        Image {
          source: panel.spec.url
          width: panel.spec.size[0] * panel.unit; height: panel.spec.size[1] * panel.unit
          sourceSize: Qt.size(Math.ceil(width * 1.5), Math.ceil(height * 1.5))
          x: panel.width - panel.face * 0.86 - (panel.spec.face[0] + panel.spec.face[2] / 2) * width
          y: panel.height * 0.44 - (panel.spec.face[1] + panel.spec.face[3] / 2) * height
          asynchronous: true; mipmap: true
        }
        Balloon {
          id: words
          x: 14; y: (panel.height - h) / 2
          maxWidth: panel.width - panel.face * 1.36 - x - 26
          pixelSize: 16
          text: Strip.markup(row.beat.text, row.host.lettering)
          tail: ({ edge: "right", at: h / 2, base: 18, tip: { x: w + 20, y: h / 2 + 4 } })
          onLink: url => row.host.link(url)
          Connections { target: words.edit; function onSelectedTextChanged() { row.host.choose(words.edit, row.beat); } }
        }
        Rectangle { anchors.fill: parent; color: "transparent"; border.color: row.saying || row.flagged ? Theme.accent : Theme.neon ? Theme.edge : Theme.ink; border.width: row.saying || row.flagged ? 4 : 3 }
      }
    }

    // ---- The time, which replays the exchange ----
    StageTime {
      id: timeButton
      // The one that opens an exchange always shows. Any other line's comes up under the pointer, to replay from there.
      visible: !row.noted && (row.plan.plays !== null || over.hovered || row.saying || row.marked || row.flagged)
      x: row.pictured ? 10 : row.his ? bubble.x - width - 4 : row.crew ? (report.item?.end ?? 0) + 4 : row.coded ? code.width + 4 : Math.min(bubble.width + 4, row.width - width)
      y: row.pictured ? parent.height - height - 6 : parent.height - height + 6
      solid: row.pictured
      time: row.beat.time
      on: row.heard || row.saying; paused: row.paused; fresh: row.plan.missed; strong: row.marked
      onClicked: row.host.replayAt(row.at)
    }
    // Beside the time: to mark it, and answer it with any others (Jon, 2026-12-28).
    StageFlag {
      id: flagButton
      visible: row.flaggable && (row.flagged || over.hovered)
      on: row.flagged; solid: row.pictured
      x: row.his ? timeButton.x - width : timeButton.x + timeButton.width
      y: timeButton.y + (row.pictured ? -1 : 0)
      onClicked: row.host.flag(row.beat)
    }
  }
  HoverHandler { id: over }
  // On a touch screen a held line is marked to be answered, its time beside it replays from there; a pointer's drag and double click still select its words.
  TapHandler { acceptedDevices: PointerDevice.TouchScreen; onLongPressed: if (row.flaggable && !row.host.selecting) row.host.flag(row.beat) }
  // A clanker's report opens the task it came from (Jon, 2026-12-28), and in a list of finds any other line goes to where it was said. Over the words, which would keep the press to
  // themselves; a drag still selects them.
  Item {
    enabled: row.host.sorting || row.crew
    function press() { if (row.host.selecting) return; if (row.crew) row.host.task(row.beat.report); else row.host.landOn(row.at); }
    property var hintPress: enabled && row.crew && row.visible ? () => press() : null
    y: block.y
    width: row.crew ? report.item?.end ?? 0 : row.coded ? code.width : row.noted ? row.width : bubble.width
    x: row.his ? bubble.x : 0
    height: row.crew || row.coded || row.noted ? block.height : said.height + 18
    HoverHandler { cursorShape: Qt.PointingHandCursor }
    TapHandler { onTapped: parent.press() }
  }
}
