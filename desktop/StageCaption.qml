// The caption box in the corner of the stage while Workshop Radio is on it, as a panel's narration has one: what is being
// covered, whose work it is and how far along (radio.mjs third). A press opens the job.
import QtQuick

Rectangle {
  id: box
  property var card: null
  property bool moves: true
  property real most: 300
  signal open()
  readonly property bool goes: card !== null && (card.task ?? "") !== ""
  // More was asked for, and has not come yet.
  property bool asked: false
  readonly property string under: card === null ? "" : asked ? "More is coming" : [card.who, card.state, card.steps && card.steps.all > 1 ? card.steps.done + " of " + card.steps.all : ""].filter(w => w !== "").join(" · ")
  width: Math.min(most, Math.max(title.implicitWidth, below.implicitWidth) + 24)
  height: title.height + (below.visible ? below.height + 1 : 0) + 14
  color: Theme.captionFill
  border.color: Theme.neon ? Theme.edge : Theme.ink; border.width: 2
  radius: 2
  opacity: card !== null ? 1 : 0
  visible: opacity > 0
  Behavior on opacity { enabled: box.moves; NumberAnimation { duration: 160 } }
  Text { id: title; x: 12; y: 7; width: parent.width - 24; text: box.card?.title ?? ""; textFormat: Text.PlainText; wrapMode: Text.Wrap; maximumLineCount: 2; elide: Text.ElideRight; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 15; color: Theme.captionInk }
  Text { id: below; visible: text !== ""; x: 12; y: title.y + title.height + 1; width: parent.width - 24; text: box.under; textFormat: Text.PlainText; elide: Text.ElideRight; font.family: Theme.caption; font.weight: Font.Medium; font.pixelSize: 13; color: box.card?.urgent ? Theme.accent : Theme.captionInk }
  Accessible.role: goes ? Accessible.Button : Accessible.StaticText
  Accessible.name: title.text + (under !== "" ? ", " + under : "")
  Accessible.onPressAction: if (goes) open()
  property var hintPress: goes && visible ? () => box.open() : null
  HoverHandler { enabled: box.goes; cursorShape: Qt.PointingHandCursor }
  TapHandler { enabled: box.goes; onTapped: box.open() }
}
