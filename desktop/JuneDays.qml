// June's rail in her days lens (Jon, 2026-12-11): a week of days, built as the desk's agenda rail, where her status rail
// is in the chat lens. Each day carries dots for how much was said, or while a search is out how many hits it has; the
// day on show is marked. A tap opens the day, or while searching keeps that day's hits; ‹ and › page by week. The
// shell (`browser`) gives the days, today and the day on show; see "Browse June's history by day" in
// docs/interfaces.org.
import QtQuick
import "strip.mjs" as Strip

Item {
  id: rail
  required property var browser
  // The search's hits while words are out, else null.
  property var hits: null
  // The day whose hits alone show, "" for all.
  property string filter: ""
  // The day the living comic's reader has scrolled to, "" for today.
  property string at: ""
  signal picked(string date)
  implicitHeight: Theme.railHeight

  readonly property string today: browser.today ?? ""
  readonly property string shown: browser.past ? browser.past.date : at !== "" ? at : today
  // The week's last day: today's week to start, and whichever week holds the day on show after that.
  property string end: ""
  function follow() { if (today !== "") end = end === "" ? Strip.weekEnd(today, shown, today) : Strip.weekEnd(end, shown, today); }
  onShownChanged: follow()
  onTodayChanged: follow()
  Component.onCompleted: follow()
  readonly property var cells: end === "" ? [] : Strip.weekStrip(browser.days ?? [], end, today, hits === null ? shown : filter, hits)
  readonly property bool earlier: end !== "" && (browser.days ?? []).some(d => d.date < Strip.shiftDay(end, -6))
  readonly property bool later: end !== "" && end < today
  function page(by) { end = by > 0 ? (Strip.shiftDay(end, 7) > today ? today : Strip.shiftDay(end, 7)) : Strip.shiftDay(end, -7); }

  Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: Theme.consoleStyle ? 1 : 2; color: Theme.consoleStyle ? Theme.edge : Theme.rule }

  component Arrow: Item {
    id: arrow
    property bool back: true
    property bool can: true
    width: 26
    height: parent.height
    opacity: can ? 1 : 0.3
    Words {
      anchors.centerIn: parent
      text: arrow.back ? "‹" : "›"
      role: "title"
      color: arrowHover.hovered && arrow.can ? Theme.accent : Theme.pageInk
    }
    HoverHandler { id: arrowHover; enabled: arrow.can; cursorShape: Qt.PointingHandCursor }
    TapHandler { enabled: arrow.can; onTapped: rail.page(arrow.back ? -1 : 1) }
    property var hintPress: can ? () => rail.page(arrow.back ? -1 : 1) : null
  }

  Row {
    anchors.fill: parent
    anchors.bottomMargin: Theme.consoleStyle ? 1 : 2
    spacing: 2
    Arrow { objectName: "earlierWeek"; back: true; can: rail.earlier }
    Repeater {
      model: rail.cells
      delegate: Item {
        id: cell
        required property var modelData
        objectName: "week-" + modelData.date
        width: (rail.width - 2 * 26 - 2 * 8) / 7
        height: parent.height
        opacity: cell.modelData.open || cell.modelData.today ? 1 : 0.45
        // A tab's shape, as the desk's rail: rounded at the top only; the console draws a bracket instead.
        Rectangle {
          visible: cell.modelData.picked || (cellHover.hovered && cell.modelData.open)
          anchors.fill: parent
          radius: Theme.consoleStyle ? 0 : 10
          color: cell.modelData.picked ? Theme.chipFill : Qt.alpha(Theme.pageInk, 0.06)
          Rectangle { visible: !Theme.consoleStyle; anchors { left: parent.left; right: parent.right; bottom: parent.bottom } height: 10; color: parent.color }
        }
        Column {
          anchors.horizontalCenter: parent.horizontalCenter
          anchors.bottom: parent.bottom
          anchors.bottomMargin: 7
          spacing: 3
          Words {
            anchors.horizontalCenter: parent.horizontalCenter
            role: "number"
            font.pixelSize: 9
            font.letterSpacing: 1
            text: cell.modelData.weekday
            color: Theme.muted
          }
          Words {
            anchors.horizontalCenter: parent.horizontalCenter
            role: "row"
            font.pixelSize: 17
            text: String(cell.modelData.day)
            // Today in ink, bold and underlined: red is for the keys and for what is late (Jon, 2026-12-15).
            color: Theme.pageInk
            font.bold: cell.modelData.today ?? false
            font.underline: cell.modelData.today ?? false
          }
          Row {
            anchors.horizontalCenter: parent.horizontalCenter
            height: 5
            spacing: 2
            Repeater {
              model: cell.modelData.dots
              delegate: Rectangle { width: 5; height: 5; radius: Theme.consoleStyle ? 0 : 2.5; color: Theme.accent }
            }
          }
        }
        HoverHandler { id: cellHover; enabled: cell.modelData.open; cursorShape: Qt.PointingHandCursor }
        TapHandler { enabled: cell.modelData.open; onTapped: rail.picked(cell.modelData.date) }
        property var hintPress: cell.modelData.open ? () => rail.picked(cell.modelData.date) : null
      }
    }
    Arrow { objectName: "laterWeek"; back: false; can: rail.later }
  }
}
