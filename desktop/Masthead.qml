// The strip's masthead, shaped as the floor's and the desk's: June's name, and under it one live line of who is waiting on
// whom (june-page.mjs presence), both opening her page; her lenses on the right, as their tabs (Jon, 2026-12-11). In
// chat, today, live: her rail (JuneRail.qml) below. In days, a week strip (JuneDays.qml) below and the line naming the
// day on show. The compose bar is under both, and a search field in its place once asked for, its finds over the column
// (JuneFind.qml); the column lays those out and answers findWanted and findDone. What needs the user on the floor is
// the floor's badge on the navbar, not a pill here.
import QtQuick
import QtQuick.Controls
import "keys.mjs" as KeyNav
import "strip.mjs" as Strip

Item {
  id: masthead

  // Radio June keeps its history in the corner picker.
  property bool radio: false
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
  // The shell, for browsing June's history (JuneDays, JuneFind); null leaves the lenses out.
  property var browser: null
  // The lenses are the strip's: off while a narrow window shows a board instead.
  property bool showDays: true
  // The days lens: chosen, or a past day on show, which only it shows. It opens on today (Jon, 2026-12-11), so a
  // search can start from this morning.
  property bool daysLens: false
  // The living comic is among what was said, which is the days lens too (Jon, 2026-12-28). Going live leaves it.
  property bool reading: false
  // The day the reader has scrolled to there, "" for today.
  property string at: ""
  readonly property bool chosen: daysLens || (browser?.past ?? null) !== null
  readonly property bool onDays: daysShown && (chosen || reading)
  // The list has days to pick from; the radio's has none.
  readonly property bool dated: onDays && !radio
  // Radio June can be watched here, a third lens (Jon, 2026-12-30), and whether it is heard somewhere that is not
  // on show. The bracket keys only ever lead away from it.
  property bool radioAble: false
  property bool radioPlays: false
  signal radioWanted()
  signal radioLeft()
  // From the list back to June live.
  signal liveWanted()
  onDaysLensChanged: if (!daysLens && reading) liveWanted()
  onOnDaysChanged: if (onDays) browser.listDays()
  // The column's find is over it (JuneFind browsing): her search, as the calendar popup was.
  property bool finding: false
  readonly property bool browseOpen: finding
  signal findWanted()
  signal findDone()
  // The days lens with the search field taking the keys: its month, then what the words find.
  function openBrowse() { if (!masthead.daysShown) return; daysLens = true; findWanted(); }
  function closeBrowse() { findDone(); }
  // Back to the chat lens: today, live.
  function toChat() {
    findDone();
    const was = daysLens;
    daysLens = false;
    if (browser !== null) browser.backToToday();
    if (!was && reading) liveWanted();
  }
  // Between June live and what was said either bracket takes the other one.
  function cycleSection(delta) { if (daysShown) pickLens(radio ? (delta < 0 ? "chat" : "days") : onDays ? "chat" : "days"); }
  // Her icon pressed again (StripWindow pageAgain): from studio to the radio, and from end to end and back.
  property int heading: 1
  function turnLens() {
    if (!daysShown) { toChat(); return; }
    const to = KeyNav.bounceSection(radioAble ? ["days", "chat", "radio"] : ["days", "chat"], radio ? "radio" : onDays ? "days" : "chat", heading);
    heading = to.heading;
    pickLens(to.section, true);
  }
  signal saveReading()
  signal resumeReading()
  function pickLens(id, button = false) {
    if (reading && !radio && id !== "days") saveReading();
    const resume = button && id === "days" && (radio || !onDays);
    if (id === "radio") {
      if (radio) { if (reading) liveWanted(); return; }
      findDone();
      daysLens = false;
      radioWanted();
      return;
    }
    if (radio) {
      const list = reading;
      radioLeft();
      if (list) liveWanted();
      if (id === "days") { daysLens = false; daysLens = true; if (resume) resumeReading(); return; }
    }
    if (id === "chat") toChat();
    // Again: the search put away and back to today, or already there in the living comic, the month.
    else if (reading && (browser?.past ?? null) === null && !finding) openBrowse();
    else if (onDays) { findDone(); browser.backToToday(); daysLens = true; }
    else { daysLens = true; if (resume) resumeReading(); }
  }
  readonly property string current: browser === null ? "" : browser.past ? browser.past.date : at !== "" ? at : (browser.today ?? "")
  function stepDay(delta) {
    if (!masthead.daysShown || browser === null || current === "") return;
    const to = Strip.stepDay(browser.days ?? [], current, delta < 0 ? -1 : 1, browser.today);
    if (to === null || (delta > 0 && browser.past === null)) return;
    daysLens = true;
    browser.openDay(to);
  }
  // How much was said on the day on show, for the line in the days lens.
  readonly property int saidCount: ((browser?.days ?? []).find(d => d.date === current) ?? { count: 0 }).count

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
    text: (Theme.consoleStyle ? "$ " : "") + "june"
    role: "masthead"
    color: Theme.pageInk
    MouseArea { anchors.fill: parent; enabled: masthead.linked; cursorShape: enabled ? Qt.PointingHandCursor : Qt.ArrowCursor; onClicked: masthead.togglePage() }
  }
  // Her lenses, at the foot of the head band the three columns share, beside the floor's and the desk's tabs.
  SectionBar {
    id: lenses
    objectName: "juneLenses"
    visible: masthead.daysShown
    anchors.right: parent.right
    y: Math.max(masthead.implicitHeight, masthead.band) - height
    width: (Theme.consoleStyle ? 78 : 66) * sections.length
    height: 32
    // Keep the saved page IDs. The stage is "chat" and the history is "days".
    sections: [{ id: "days", label: "chat" }, { id: "chat", label: "studio" }].concat(masthead.radioAble ? [{ id: "radio", label: "radio", dot: masthead.radioPlays && !masthead.radio }] : [])
    current: masthead.radio ? "radio" : masthead.onDays ? "days" : "chat"
    onPicked: id => masthead.pickLens(id, true)
  }
  // One live line: who is waiting on whom, the connection while there is none.
  Row {
    id: line
    anchors.top: name.bottom
    anchors.topMargin: 2
    width: masthead.width - (lenses.visible ? lenses.width + 12 : 0)
    spacing: 6
    Text {
      id: dot
      visible: masthead.linked && masthead.working && !masthead.dated
      text: "●"
      font.pixelSize: Theme.type.meta.size
      color: Theme.tone("WORK")
      anchors.verticalCenter: parent.verticalCenter
      property real pulseMs: 0
      Timer {
        interval: 40
        repeat: true
        running: dot.visible && masthead.motion && dot.Window.visibility !== Window.Hidden
        onRunningChanged: if (!running) { dot.pulseMs = 0; dot.opacity = 1; }
        onTriggered: {
          dot.pulseMs = (dot.pulseMs + interval) % 1600;
          dot.opacity = 0.675 + 0.325 * Math.cos(Math.PI * 2 * dot.pulseMs / 1600);
        }
      }
    }
    Text {
      id: said
      objectName: "presence"
      anchors.verticalCenter: parent.verticalCenter
      width: Math.min(implicitWidth, Math.max(0, line.width - (dot.visible ? dot.width + line.spacing : 0)))
      elide: Text.ElideRight
      text: masthead.dated ? (masthead.current !== masthead.browser.today ? Strip.dayLabel(masthead.current, masthead.browser.today) : "today") + (masthead.saidCount > 0 ? " · " + masthead.saidCount + " said" : "") : (!masthead.linked ? (masthead.offline !== "" ? masthead.offline : masthead.refusals >= 2 ? "pairing needed: check this device's token" : "reconnecting to " + masthead.host + "…") : masthead.presence) + (masthead.quiet ? " · do not disturb" : "")
      font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.meta.size
      color: masthead.dated ? Theme.here : masthead.linked && !masthead.you ? (masthead.pageOpen ? Theme.pageInk : Theme.muted) : Theme.accent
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
