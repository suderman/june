// The strip's masthead: June's name, the day on show, the connection or who is waiting on whom (june-page.mjs presence),
// which opens June's page, and a small count of what needs the user on the Agents board, which opens it.
import QtQuick
import QtQuick.Controls
import "strip.mjs" as Strip

Row {
  id: masthead

  property bool linked: false
  property int refusals: 0
  // What to say while not linked (readcache.mjs offlineLine): offline as of when, a refused pairing with what waits,
  // or that nothing is saved on this device yet; "" keeps the plain reconnecting line.
  property string offline: ""
  property string host: ""
  // Who is waiting on whom, and whether she waits on the user (june-page.mjs presence).
  property string presence: ""
  property bool you: false
  // The Agents board's Needs You count.
  property int needs: 0
  property bool pageOpen: false
  signal togglePage()
  signal openNeeds()
  // Do not disturb: she stays down until summoned.
  property bool quiet: false
  // The shell, for browsing June's history from the date (Browse.qml); null leaves the date out.
  property var browser: null
  // The day picker is the strip's: off while a narrow window shows a board instead.
  property bool showDays: true
  function openBrowse() { if (day.visible) calendar.open(); }
  function stepDay(delta) {
    if (!day.visible || day.b === null) return;
    if (delta < 0 && day.before !== "") day.b.openDay(day.before);
    else if (delta > 0 && day.after !== "") day.b.openDay(day.after);
  }
  readonly property bool browseOpen: calendar.opened

  // The boards' masthead role for her name, as "agents" and "projects" have it, and their summary's size for the rest.
  height: Theme.type.masthead.line
  spacing: 12
  // The follow list hangs below over the strip.
  z: 5
  Words { text: "june"; role: "masthead"; color: Theme.pageInk; anchors.verticalCenter: parent.verticalCenter }
  // The day on show: today, live, or a past day, fixed. ‹ and › step between days with conversation, and a click on the
  // date opens the calendar and search.
  Row {
    id: day
    // Offline, the days read online in the last week still step and open from the cache.
    visible: masthead.browser !== null && masthead.showDays && (masthead.linked || (masthead.browser.days ?? []).length > 0)
    anchors.verticalCenter: parent.verticalCenter
    spacing: 8
    readonly property var b: masthead.browser
    readonly property string current: b === null ? "" : b.past ? b.past.date : b.today
    readonly property string before: b === null || current === "" ? "" : (Strip.stepDay(b.days, current, -1, b.today) ?? "")
    readonly property string after: b === null || b.past === null ? "" : (Strip.stepDay(b.days, current, 1, b.today) ?? b.today)
    Text {
      objectName: "earlierDay"
      visible: day.before !== ""
      text: "‹"
      font.pixelSize: 20; color: Theme.pageInk
      anchors.verticalCenter: parent.verticalCenter
      MouseArea { anchors.fill: parent; anchors.margins: -6; cursorShape: Qt.PointingHandCursor; onClicked: day.b.openDay(day.before) }
    }
    Text {
      id: date
      objectName: "date"
      text: (day.b !== null && day.b.past ? Strip.dayLabel(day.current, day.b.today) : "today") + " ▾"
      font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.meta.size
      color: day.b !== null && day.b.past ? Theme.accent : Theme.muted
      anchors.verticalCenter: parent.verticalCenter
      MouseArea { anchors.fill: parent; anchors.margins: -4; cursorShape: Qt.PointingHandCursor; onClicked: calendar.opened ? calendar.close() : calendar.open() }
      Browse { id: calendar; objectName: "browse"; browser: masthead.browser ?? ({}); y: date.height + 8 }
    }
    Text {
      objectName: "laterDay"
      visible: day.after !== ""
      text: "›"
      font.pixelSize: 20; color: Theme.pageInk
      anchors.verticalCenter: parent.verticalCenter
      MouseArea { anchors.fill: parent; anchors.margins: -6; cursorShape: Qt.PointingHandCursor; onClicked: day.b.openDay(day.after) }
    }
    Text {
      objectName: "backToToday"
      visible: day.b !== null && day.b.past !== null
      text: "back to today"
      font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.meta.size; color: Theme.muted
      anchors.verticalCenter: parent.verticalCenter
      MouseArea { anchors.fill: parent; anchors.margins: -4; cursorShape: Qt.PointingHandCursor; onClicked: day.b.backToToday() }
    }
  }
  Text {
    id: said
    anchors.verticalCenter: parent.verticalCenter
    width: Math.min(implicitWidth, Math.max(0, masthead.width - x - (needsBadge.visible ? needsBadge.width + masthead.spacing : 0)))
    elide: Text.ElideRight
    text: (!masthead.linked ? (masthead.offline !== "" ? masthead.offline : masthead.refusals >= 2 ? "pairing needed: check this device's token" : "reconnecting to " + masthead.host + "…") : masthead.presence) + (masthead.quiet ? " · do not disturb" : "") + (masthead.linked ? (masthead.pageOpen ? "  ▴" : "  ▾") : "")
    font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.meta.size
    color: masthead.linked && !masthead.you ? (masthead.pageOpen ? Theme.pageInk : Theme.muted) : Theme.accent
    MouseArea {
      anchors.fill: parent
      anchors.margins: -4
      enabled: masthead.linked
      cursorShape: enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
      onClicked: masthead.togglePage()
    }
  }
  // What needs the user on the Agents board, a click away.
  Rectangle {
    id: needsBadge
    visible: masthead.linked && masthead.needs > 0
    anchors.verticalCenter: parent.verticalCenter
    width: needsText.implicitWidth + 16
    height: 22
    radius: Theme.consoleLook ? 0 : 11
    color: Theme.accent
    Text {
      id: needsText
      anchors.centerIn: parent
      text: masthead.needs + " need" + (masthead.needs === 1 ? "s" : "") + " you"
      font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.meta.size
      color: Theme.paper
    }
    MouseArea { anchors.fill: parent; anchors.margins: -4; cursorShape: Qt.PointingHandCursor; onClicked: masthead.openNeeds() }
  }
}
