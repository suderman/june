// The strip's masthead, shaped as the floor's and the desk's: June's name, and under it one live line of who is waiting on
// whom (june-page.mjs presence), both opening her page; the day on show on the right. Her rail (JuneRail.qml) sits
// below it. What needs the user on the floor is the floor's badge on the navbar, not a pill here.
import QtQuick
import QtQuick.Controls
import "strip.mjs" as Strip

Item {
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
  // She is at it (a run or a tidy): the line's dot shows it.
  property bool working: false
  property bool pageOpen: false
  signal togglePage()
  // Do not disturb: she stays down until summoned.
  property bool quiet: false
  // The shell, for browsing June's history from the date (Browse.qml); null leaves the date out.
  property var browser: null
  // The day picker is the strip's: off while a narrow window shows a board instead.
  property bool showDays: true
  function openBrowse() { if (masthead.daysShown) calendar.open(); }
  function closeBrowse() { calendar.close(); }
  function stepDay(delta) {
    if (!masthead.daysShown || day.b === null) return;
    if (delta < 0 && day.before !== "") day.b.openDay(day.before);
    else if (delta > 0 && day.after !== "") day.b.openDay(day.after);
  }
  readonly property bool browseOpen: calendar.opened

  // The boards' masthead role for her name, as the floor and the desk have theirs, and their summary's size under it.
  implicitHeight: name.implicitHeight + line.implicitHeight + 2
  // The head band the wide window's three columns share (StripWindow headBand): the day sits at its foot, beside the
  // floor's and the desk's tabs and as tall as they are.
  property real band: 0
  height: implicitHeight
  // The calendar hangs below over the strip.
  z: 5
  // Offline, the days read online in the last week still step and open from the cache.
  readonly property bool daysShown: browser !== null && showDays && (linked || (browser.days ?? []).length > 0)
  readonly property bool motion: Qt.styleHints.accessibility.motionPreference !== 1 && visible
  Words {
    id: name
    objectName: "juneName"
    text: (Theme.consoleLook ? "$ " : "") + "june"
    role: "masthead"
    color: Theme.pageInk
    MouseArea { anchors.fill: parent; enabled: masthead.linked; cursorShape: enabled ? Qt.PointingHandCursor : Qt.ArrowCursor; onClicked: masthead.togglePage() }
  }
  // The day on show: today, live, or a past day, fixed. ‹ and › step between days with conversation, and a click on the
  // date opens the calendar and search.
  Rectangle {
    id: dayPill
    visible: masthead.daysShown
    anchors.right: parent.right
    y: Math.max(masthead.implicitHeight, masthead.band) - height
    width: day.implicitWidth + 24
    height: 32
    radius: Theme.consoleLook ? 0 : 16
    color: Theme.surface
    border.color: Theme.rule
    border.width: 1.5
    Row {
      id: day
      anchors.centerIn: parent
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
        Browse {
          id: calendar
          objectName: "browse"
          browser: masthead.browser ?? ({})
          // Under the day pill, its right edge on the pill's, so it opens into June's column.
          parent: dayPill
          lane: masthead.width
          x: dayPill.width - width
          y: dayPill.height + 6
        }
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
  }
  // One live line: who is waiting on whom, the connection while there is none.
  Row {
    id: line
    anchors.top: name.bottom
    anchors.topMargin: 2
    width: masthead.width - (dayPill.visible ? dayPill.width + 12 : 0)
    spacing: 6
    Text {
      id: dot
      visible: masthead.linked && masthead.working
      text: "●"
      font.pixelSize: Theme.type.meta.size
      color: Theme.tone("AUTO")
      anchors.verticalCenter: parent.verticalCenter
      SequentialAnimation on opacity {
        running: dot.visible && masthead.motion
        loops: Animation.Infinite
        onRunningChanged: if (!running) dot.opacity = 1
        NumberAnimation { to: 0.35; duration: 800; easing.type: Easing.InOutSine }
        NumberAnimation { to: 1; duration: 800; easing.type: Easing.InOutSine }
      }
    }
    Text {
      id: said
      objectName: "presence"
      anchors.verticalCenter: parent.verticalCenter
      width: Math.min(implicitWidth, Math.max(0, line.width - (dot.visible ? dot.width + line.spacing : 0)))
      elide: Text.ElideRight
      text: (!masthead.linked ? (masthead.offline !== "" ? masthead.offline : masthead.refusals >= 2 ? "pairing needed: check this device's token" : "reconnecting to " + masthead.host + "…") : masthead.presence) + (masthead.quiet ? " · do not disturb" : "")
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
  }
}
