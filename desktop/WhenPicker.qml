// A date and time picker for a task's page (board.mjs monthDays, quickDays): quick days, a month to pick a day in,
// and a time by preset or in quarter hours, or none. It answers with "YYYY-MM-DD" or "YYYY-MM-DD HH:MM", which
// org-edit reads, or with clear or cancel.
import QtQuick
import "board.mjs" as Board
import "keys.mjs" as KeyNav

Rectangle {
  id: picker

  property string title: ""
  property string today: ""
  // Where it starts: { date, time } as board.mjs pickerStart gives it.
  property var start: ({ date: "", time: "" })
  property bool canClear: false
  property string setLabel: "Set"
  signal picked(string when)
  signal cleared()
  signal cancelled()
  // Snoozing (board.mjs snoozeChoices): its times, a row each with when it comes back, above the calendar, each picked
  // at once (Jon, 2026-12-19: snooze lives in Scheduled, not a row of its own); WAKES, while it sleeps, offers Wake.
  property var snoozes: []
  property string wakes: ""
  signal snoozed(string until)
  signal woken()

  // Which date of which task the picker is for; a new one starts it again even while it stays open.
  property string slot: ""
  // What is picked so far. Set from `start` on each opening and each new slot, never bound to it: keys and clicks
  // assign these, and a binding they broke would leave the last picking's day and time for the next one.
  property string date: ""
  property string time: ""
  property int year: 2000
  property int month: 1
  // Which section owns h/l and j/k: "date" (calendar) or "time" (presets & ±15m/±1h), toggled with Tab.
  property string focusArea: "date"
  readonly property var shown: Board.monthDays(year, month, today)
  readonly property var presets: ["09:00", "12:00", "13:00", "17:00"]
  readonly property var timeChoices: ["", "09:00", "12:00", "13:00", "17:00"]

  // The day and time the last reset set, to tell whether anything has been picked since.
  property var resetTo: ({ date: "", time: "" })
  function reset() {
    focusArea = "date";
    time = start?.time ?? "";
    setDate(start?.date || today);
    resetTo = { date: date, time: time };
  }
  onVisibleChanged: if (visible) reset()
  onSlotChanged: if (visible) reset()
  // A new slot can arrive before or after its start; a start that changes before anything is picked starts again
  // from it, while one that changes mid-pick (a board refresh) leaves the picking alone.
  onStartChanged: if (visible && date === resetTo.date && time === resetTo.time) reset()
  Component.onCompleted: reset()
  function setDate(iso) {
    if (!iso) return;
    date = iso;
    year = Number(iso.slice(0, 4));
    month = Number(iso.slice(5, 7));
  }
  function step(minutes) {
    const t = time === "" ? 9 * 60 : Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
    const n = Math.min(23 * 60 + 45, Math.max(0, Math.round((t + minutes) / 15) * 15));
    time = String(Math.floor(n / 60)).padStart(2, "0") + ":" + String(n % 60).padStart(2, "0");
  }
  function stepPreset(delta) {
    const idx = timeChoices.indexOf(time);
    if (idx >= 0) {
      time = timeChoices[Math.max(0, Math.min(timeChoices.length - 1, idx + delta))];
      return;
    }
    if (delta > 0) {
      for (let i = 1; i < timeChoices.length; i++) if (timeChoices[i] > time) { time = timeChoices[i]; return; }
      time = timeChoices[timeChoices.length - 1];
    } else {
      for (let i = timeChoices.length - 1; i >= 1; i--) if (timeChoices[i] < time) { time = timeChoices[i]; return; }
      time = "";
    }
  }
  function moveMonth(by) {
    const m = month - 1 + by;
    year = year + Math.floor(m / 12);
    month = ((m % 12) + 12) % 12 + 1;
  }
  function handleKey(ev) {
    if (!ev || ev.ctrl || ev.alt) return false;
    const k = ev.key || "";
    const t = ev.text || "";
    if (k === "Escape" || k === "Backspace" || t === "q") { cancelled(); return true; }
    if (k === "Return" || k === "Enter") { picked(time === "" ? date : date + " " + time); return true; }
    if (k === "Tab") { focusArea = focusArea === "date" ? "time" : "date"; return true; }
    if (t >= "0" && t <= "4") { time = timeChoices[Number(t)]; return true; }
    if (t === "-") { step(-15); return true; }
    if (t === "+" || t === "=") { step(15); return true; }
    if (t === "t") { setDate(today); return true; }
    if (t === "m") { setDate(KeyNav.stepIsoDate(today, 1)); return true; }
    if (t === "x" && canClear) { cleared(); return true; }
    if (focusArea === "time") {
      if (t === "h" || k === "Left") { stepPreset(-1); return true; }
      if (t === "l" || k === "Right") { stepPreset(1); return true; }
      if (t === "j" || k === "Down") { step(15); return true; }
      if (t === "k" || k === "Up") { step(-15); return true; }
      if (t === "n" || t === "]" || k === "PageDown") { step(60); return true; }
      if (t === "p" || t === "[" || k === "PageUp") { step(-60); return true; }
      return true;
    }
    if (t === "h" || k === "Left") { setDate(KeyNav.stepIsoDate(date, -1)); return true; }
    if (t === "l" || k === "Right") { setDate(KeyNav.stepIsoDate(date, 1)); return true; }
    if (t === "j" || k === "Down") { setDate(KeyNav.stepIsoDate(date, 7)); return true; }
    if (t === "k" || k === "Up") { setDate(KeyNav.stepIsoDate(date, -7)); return true; }
    if (t === "[" || t === "p" || k === "PageUp") { moveMonth(-1); return true; }
    if (t === "]" || t === "n" || k === "PageDown") { moveMonth(1); return true; }
    return false;
  }

  width: parent ? parent.width : 260
  height: body.implicitHeight + 20
  radius: 12
  color: Theme.balloon
  border.color: Theme.pageInk
  border.width: 2

  Column {
    id: body
    x: 10; y: 10
    width: parent.width - 20
    spacing: 8

    Text {
      visible: picker.title !== ""
      width: parent.width
      wrapMode: Text.Wrap
      text: picker.title
      font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 12
      color: Theme.pageInk
    }
    Column {
      objectName: "pickerSnoozes"
      visible: picker.snoozes.length > 0 || picker.wakes !== ""
      width: parent.width
      SnoozeList { width: parent.width; choices: picker.snoozes; wakes: picker.wakes; onPicked: until => picker.snoozed(until); onWoken: picker.woken() }
      Rectangle { width: parent.width; height: 1; color: Qt.alpha(Theme.pageInk, 0.25) }
      Item { width: 1; height: 4 }
      Text { text: "or another time"; font.family: Theme.caption; font.pixelSize: 12; color: Theme.muted }
    }
    Flow {
      width: parent.width
      spacing: 6
      Repeater {
        model: Board.quickDays(picker.today)
        delegate: Pill {
          required property var modelData
          text: modelData.label
          on: picker.date === modelData.date
          onClicked: { picker.date = modelData.date; picker.year = Number(modelData.date.slice(0, 4)); picker.month = Number(modelData.date.slice(5, 7)); }
        }
      }
    }

    // The month: ‹ Nov 2026 ›, then its weeks from Sunday.
    Item {
      width: parent.width
      height: 24
      Text { anchors.left: parent.left; anchors.verticalCenter: parent.verticalCenter; text: "‹"; font.pixelSize: 18; font.weight: Font.Bold; color: Theme.pageInk
        MouseArea { anchors.fill: parent; anchors.margins: -8; cursorShape: Qt.PointingHandCursor; onClicked: picker.moveMonth(-1) } }
      Text { anchors.centerIn: parent; text: picker.shown.title; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 13; color: Theme.pageInk }
      Text { anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter; text: "›"; font.pixelSize: 18; font.weight: Font.Bold; color: Theme.pageInk
        MouseArea { anchors.fill: parent; anchors.margins: -8; cursorShape: Qt.PointingHandCursor; onClicked: picker.moveMonth(1) } }
    }
    Row {
      Repeater {
        model: ["S", "M", "T", "W", "T", "F", "S"]
        delegate: Text {
          required property string modelData
          width: body.width / 7
          horizontalAlignment: Text.AlignHCenter
          text: modelData
          font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 11
          color: Theme.muted
        }
      }
    }
    Column {
      Repeater {
        model: picker.shown.weeks
        delegate: Row {
          required property var modelData
          Repeater {
            model: modelData
            delegate: Item {
              id: cell
              required property var modelData
              readonly property bool chosen: modelData.date === picker.date
              width: body.width / 7
              height: 30
              Rectangle {
                anchors.centerIn: parent
                width: 28; height: 28; radius: 14
                color: cell.chosen ? (picker.focusArea === "date" ? Theme.accent : Theme.pageInk) : "transparent"
                border.color: Theme.pageInk
                border.width: cell.modelData.today && !cell.chosen ? 1.5 : 0
              }
              Text {
                anchors.centerIn: parent
                text: cell.modelData.day
                font.family: Theme.caption; font.pixelSize: 12; font.weight: cell.chosen ? Font.Bold : Font.Normal
                color: cell.chosen ? Theme.paper : Theme.pageInk
                opacity: !cell.modelData.inMonth ? 0.3 : cell.modelData.past ? 0.45 : 1
              }
              MouseArea {
                anchors.fill: parent
                cursorShape: Qt.PointingHandCursor
                onClicked: { picker.date = cell.modelData.date; if (!cell.modelData.inMonth) { picker.year = Number(picker.date.slice(0, 4)); picker.month = Number(picker.date.slice(5, 7)); } }
              }
            }
          }
        }
      }
    }

    // The time: a preset, a quarter hour either way, or none; outlined in accent when Time focus is active.
    Rectangle {
      width: parent.width
      height: timeGroup.implicitHeight + (picker.focusArea === "time" ? 12 : 0)
      radius: 8
      color: picker.focusArea === "time" ? Qt.alpha(Theme.accent, 0.1) : "transparent"
      border.color: picker.focusArea === "time" ? Theme.accent : "transparent"
      border.width: picker.focusArea === "time" ? 1.5 : 0
      Column {
        id: timeGroup
        x: picker.focusArea === "time" ? 6 : 0
        y: picker.focusArea === "time" ? 6 : 0
        width: parent.width - (picker.focusArea === "time" ? 12 : 0)
        spacing: 6
        Flow {
          width: parent.width
          spacing: 6
          Pill { text: "no time"; on: picker.time === ""; accent: picker.focusArea === "time"; onClicked: { picker.focusArea = "time"; picker.time = ""; } }
          Repeater {
            model: picker.presets
            delegate: Pill { required property string modelData; text: modelData; on: picker.time === modelData; accent: picker.focusArea === "time"; onClicked: { picker.focusArea = "time"; picker.time = modelData; } }
          }
        }
        Row {
          spacing: 6
          Pill { text: "−15"; onClicked: { picker.focusArea = "time"; picker.step(-15); } }
          Text {
            width: 64; height: 28
            horizontalAlignment: Text.AlignHCenter; verticalAlignment: Text.AlignVCenter
            text: picker.time === "" ? "all day" : picker.time
            font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 14
            color: picker.focusArea === "time" ? Theme.accent : Theme.pageInk
          }
          Pill { text: "+15"; onClicked: { picker.focusArea = "time"; picker.step(15); } }
        }
      }
    }
    Text {
      width: parent.width
      wrapMode: Text.Wrap
      text: Board.dayWord(picker.date, picker.today) + (picker.time !== "" ? " " + picker.time : "") + (picker.date < picker.today ? ", already past" : "")
      font.family: Theme.caption; font.pixelSize: 12
      color: picker.date < picker.today ? Theme.accent : Theme.muted
    }
    Flow {
      width: parent.width
      spacing: 6
      Pill { text: picker.setLabel; on: true; onClicked: picker.picked(picker.time === "" ? picker.date : picker.date + " " + picker.time) }
      Pill { visible: picker.canClear; text: "Clear"; onClicked: picker.cleared() }
      Pill { text: "Cancel"; onClicked: picker.cancelled() }
    }
    Text {
      width: parent.width
      wrapMode: Text.Wrap
      text: picker.focusArea === "time"
        ? "h/l preset · j/k ±15m · n/p ±1h · 0-4 preset · Tab date · RET set"
        : "h/l day · j/k wk · [/] mo · Tab time · 0-4 preset · RET set"
      font.family: "monospace"; font.pixelSize: 10
      color: Theme.muted
    }
  }

  component Pill: Rectangle {
    id: pill
    property string text: ""
    property bool on: false
    property bool accent: false
    signal clicked()
    width: pillLabel.implicitWidth + 18
    height: 28
    radius: 14
    color: on ? (accent ? Theme.accent : Theme.pageInk) : "transparent"
    border.color: on && accent ? Theme.accent : Theme.pageInk
    border.width: 2
    Text { id: pillLabel; anchors.centerIn: parent; text: pill.text; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 12; color: pill.on ? Theme.paper : Theme.pageInk }
    MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: pill.clicked() }
  }
}
