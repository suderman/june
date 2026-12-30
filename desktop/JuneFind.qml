// June's search (Jon, 2026-12-11), taking her column as the floor's and the desk's finds take theirs.
// Its field takes the compose bar's place once asked for (the column's FindField); this is what fills the column above
// it: in her days lens with the field pressed and empty, the month, each day with conversation dotted, a tap opening it; with words, what you and
// June said that matches, newest first under each day's rule, the words marked. The week strip (JuneDays.qml) keeps one
// day's hits (`filter`). The shell (`browser`) gives the days, today, the day on show and the hits: search(words),
// listDays(), with openDay and openMoment through chooseDay and chooseHit. See "Browse June's history by day" in
// docs/interfaces.org.
import QtQuick
import QtQuick.Controls
import "strip.mjs" as Strip

Rectangle {
  id: find
  required property var browser
  // The field's words and whether it has the keys.
  property string query: ""
  property bool focused: false
  // The month fills the column while the field is empty. Over a list being read it would hide it, so there it stays away.
  property bool calendar: true
  property string filter: ""
  property int selectedHit: 0
  signal chooseDay(string date)
  signal chooseHit(var id)
  // Return in the field with several hits: the keys go to them, j and k to walk, Return to open (as the floor's find).
  signal toList()

  readonly property bool searching: query.trim() !== ""
  // The hit marked, by id, for back and forward (history.mjs juneHit).
  readonly property string currentHit: hits.length === 0 ? "" : String(hits[Math.max(0, Math.min(hits.length - 1, selectedHit))].id)
  // Back to a search (history.mjs): its words are in the field already; the day kept, and the hit marked once the
  // search answers.
  property string wantHit: ""
  function restore(words, day, hit) {
    settle.stop();
    filter = day;
    // After the search starts: it empties the hits before it marks itself unfinished, which would look like an answer.
    browser.search(words);
    wantHit = hit;
  }
  Connections {
    target: find.browser
    function onHitsChanged() { find.markWanted(); }
    function onSearchDoneChanged() { find.markWanted(); }
  }
  function markWanted() {
    if (wantHit === "" || !searching) return;
    // From the browser's hits, not the filtered list, whose binding may not have caught up yet.
    const at = (browser.hits ?? []).filter(h => filter === "" || h.date === filter).findIndex(h => String(h.id) === wantHit);
    if (at < 0 && !browser.searchDone) return;
    wantHit = "";
    if (at < 0) return;
    selectedHit = at;
    Qt.callLater(() => results.positionViewAtIndex(rows.findIndex(r => r.hit === at), ListView.Center));
  }
  readonly property bool browsing: searching || (focused && calendar)
  readonly property var hits: (browser.hits ?? []).filter(h => filter === "" || h.date === filter)
  readonly property var counts: {
    const out = {};
    for (const d of browser.days ?? []) out[d.date] = d.count;
    return out;
  }
  readonly property string shown: browser.past ? browser.past.date : (browser.today ?? "")
  color: Theme.paper

  // Search as the user types, a moment after the last key, so each word does not send a request of its own.
  Timer { id: settle; interval: 250; onTriggered: find.browser.search(find.query) }
  onQueryChanged: {
    selectedHit = 0;
    filter = "";
    wantHit = "";
    // From the words themselves: `searching` follows them only after this, so words pasted in one go would not be looked for.
    if (query.trim() !== "") settle.restart();
    else { settle.stop(); browser.search(""); }
  }
  onFilterChanged: { selectedHit = 0; results.positionViewAtBeginning(); }
  // The month the day on show is in, each time the column turns to it.
  property int year: new Date().getFullYear()
  property int month: new Date().getMonth()
  function toShown() {
    const at = /^(\d{4})-(\d{2})/.exec(shown);
    const now = new Date();
    year = at ? Number(at[1]) : now.getFullYear();
    month = at ? Number(at[2]) - 1 : now.getMonth();
  }
  onBrowsingChanged: if (browsing) { toShown(); browser.listDays(); }
  function stepMonth(by) {
    const next = new Date(year, month + by, 1);
    year = next.getFullYear();
    month = next.getMonth();
  }
  readonly property bool laterMonth: {
    const t = /^(\d{4})-(\d{2})/.exec(browser.today ?? "");
    return t === null || year * 12 + month < Number(t[1]) * 12 + Number(t[2]) - 1;
  }

  // The keys from the field: Up and Down walk the hits, Return opens the marked one.
  function stepHit(by) {
    if (hits.length === 0) return;
    selectedHit = Math.max(0, Math.min(hits.length - 1, selectedHit + by));
    results.positionViewAtIndex(rows.findIndex(r => r.hit === selectedHit), ListView.Contain);
  }
  // Return in the field, as the floor's find: one hit opens; several hand the keys to the list, the first marked.
  function accept() {
    if (hits.length === 1) { selectedHit = 0; openSelected(); }
    else if (hits.length > 1) { selectedHit = 0; results.positionViewAtBeginning(); toList(); }
  }
  function openSelected() {
    if (hits.length > 0) chooseHit(hits[Math.max(0, Math.min(hits.length - 1, selectedHit))].id);
  }
  // The hits with a rule before each day's first.
  readonly property var rows: {
    const out = [];
    let day = "";
    hits.forEach((h, i) => {
      if (h.date !== day) { day = h.date; out.push({ day: h.date }); }
      out.push({ hit: i, item: h });
    });
    return out;
  }

  component Square: Rectangle {
    id: square
    property string label: ""
    property bool can: true
    signal hit()
    width: 44; height: 44
    radius: Theme.consoleStyle ? 0 : 12
    color: squareHover.hovered && can ? Theme.chipFill : Theme.surface
    border.color: Theme.rule
    border.width: 1.5
    opacity: can ? 1 : 0.35
    Words { anchors.centerIn: parent; role: "title"; text: square.label; color: Theme.surfaceInk }
    HoverHandler { id: squareHover; enabled: square.can; cursorShape: Qt.PointingHandCursor }
    TapHandler { enabled: square.can; onTapped: square.hit() }
    property var hintPress: can ? () => square.hit() : null
  }

  // The month, while nothing is typed.
  Column {
    id: monthView
    visible: !find.searching && find.calendar
    anchors { left: parent.left; right: parent.right; top: parent.top; topMargin: 4 }
    spacing: 12
    Row {
      width: parent.width
      spacing: 8
      Square { objectName: "earlierMonth"; label: "‹"; onHit: find.stepMonth(-1) }
      Rectangle {
        width: parent.width - 3 * 44 - 3 * 8 - 28
        height: 44
        radius: Theme.consoleStyle ? 0 : 12
        color: Theme.surface
        border.color: Theme.rule
        border.width: 1.5
        Words { objectName: "monthName"; anchors.centerIn: parent; role: "title"; text: grid.title; color: Theme.surfaceInk }
      }
      Square { objectName: "laterMonth"; label: "›"; can: find.laterMonth; onHit: find.stepMonth(1) }
      Square {
        objectName: "monthToday"
        width: 72
        label: ""
        can: find.year * 12 + find.month !== new Date().getFullYear() * 12 + new Date().getMonth() || find.shown !== find.browser.today
        onHit: find.chooseDay(find.browser.today)
        Words { anchors.centerIn: parent; role: "button"; text: "today"; color: Theme.surfaceInk }
      }
    }
    DayOfWeekRow {
      width: parent.width
      locale: grid.locale
      delegate: Words {
        required property string shortName
        text: shortName.toUpperCase()
        horizontalAlignment: Text.AlignHCenter
        role: "number"; font.pixelSize: 10; font.letterSpacing: 1
        color: Theme.muted
      }
    }
    MonthGrid {
      id: grid
      objectName: "calendar"
      width: parent.width
      readonly property real cellHeight: Math.min(56, Math.max(36, width / 7 * 0.85))
      height: 6 * cellHeight
      year: find.year
      month: find.month
      locale: Qt.locale("en_CA")
      delegate: Rectangle {
        id: cell
        required property var model
        readonly property string key: Strip.dateKey(model.date)
        readonly property int said: find.counts[key] ?? 0
        readonly property bool today: key === find.browser.today
        readonly property bool opens: said > 0 || today
        readonly property bool current: key === find.shown
        objectName: "day-" + key
        radius: Theme.consoleStyle ? 0 : 10
        color: current ? Theme.accent : cellHover.hovered && opens ? Theme.chipFill : "transparent"
        border.color: today && !current ? Theme.edge : "transparent"
        border.width: 2
        opacity: model.month === grid.month && key <= (find.browser.today ?? "") ? 1 : 0.35
        Column {
          anchors.centerIn: parent
          spacing: 4
          Words {
            anchors.horizontalCenter: parent.horizontalCenter
            role: cell.opens ? "row" : "body"
            font.pixelSize: 17
            text: cell.model.day
            color: cell.current ? Theme.paper : cell.opens ? Theme.pageInk : Theme.muted
          }
          Row {
            anchors.horizontalCenter: parent.horizontalCenter
            height: 5
            spacing: 2
            Repeater {
              model: cell.said > 0 ? Math.min(3, Math.ceil(Math.log2(cell.said + 1) / 2)) : 0
              delegate: Rectangle { width: 5; height: 5; radius: Theme.consoleStyle ? 0 : 2.5; color: cell.current ? Theme.paper : Theme.accent }
            }
          }
        }
        HoverHandler { id: cellHover; enabled: cell.opens; cursorShape: Qt.PointingHandCursor }
        TapHandler { enabled: cell.opens; onTapped: find.chooseDay(cell.key) }
        property var hintPress: cell.opens ? () => find.chooseDay(cell.key) : null
      }
    }
    Words {
      width: parent.width
      horizontalAlignment: Text.AlignHCenter
      wrapMode: Text.Wrap
      role: "meta"
      text: "a dotted day opens it · type to search all you and June have said"
      color: Theme.muted
    }
  }

  // What the search found, under each day's rule; a click or Return opens that moment.
  ListView {
    id: results
    objectName: "results"
    visible: find.searching
    anchors.fill: parent
    clip: true
    spacing: 8
    boundsBehavior: Flickable.StopAtBounds
    Glide { view: results }
    ScrollBar.vertical: ScrubBar {}
    model: find.rows
    delegate: Item {
      id: row
      required property var modelData
      required property int index
      width: results.width
      height: modelData.day !== undefined ? rule.height + (index === 0 ? 0 : 8) : card.height
      SectionRule {
        id: rule
        visible: row.modelData.day !== undefined
        anchors.bottom: parent.bottom
        width: parent.width
        text: row.modelData.day === undefined ? "" : row.modelData.day === find.browser.today ? "today" : Strip.dayLabel(row.modelData.day, find.browser.today)
      }
      Rectangle {
        id: card
        objectName: row.modelData.hit === undefined ? "" : "hit-" + row.modelData.hit
        visible: row.modelData.hit !== undefined
        width: parent.width
        height: lines.implicitHeight + 24
        radius: Theme.consoleStyle ? 0 : 12
        color: cardHover.hovered ? Theme.chipFill : Theme.surface
        border.color: row.modelData.hit === find.selectedHit ? Theme.accent : Theme.rule
        border.width: row.modelData.hit === find.selectedHit ? 2 : 1.5
        Column {
          id: lines
          x: 16; y: 12
          width: parent.width - 32
          spacing: 4
          Words {
            role: "meta"
            text: row.modelData.item ? new Date(row.modelData.item.at).toLocaleTimeString(Qt.locale("en_CA"), "HH:mm") + " · " + (row.modelData.item.kind === "user" ? "you" : "June") : ""
            color: Theme.surfaceMuted
          }
          Words {
            width: parent.width
            role: "body"
            font.pixelSize: 16
            lineHeight: 22
            textFormat: Text.StyledText
            wrapMode: Text.Wrap
            maximumLineCount: 4
            elide: Text.ElideRight
            text: row.modelData.item ? Strip.markWords(row.modelData.item.text, find.query, String(Theme.accent)) : ""
            color: Theme.surfaceInk
          }
        }
        HoverHandler { id: cardHover; cursorShape: Qt.PointingHandCursor }
        TapHandler { onTapped: { find.selectedHit = row.modelData.hit; find.chooseHit(row.modelData.item.id); } }
        property var hintPress: () => { find.selectedHit = row.modelData.hit; find.chooseHit(row.modelData.item.id); }
      }
    }
    footer: Words {
      width: results.width
      topPadding: 10
      horizontalAlignment: Text.AlignHCenter
      wrapMode: Text.Wrap
      role: "meta"
      text: find.hits.length === 0 ? (find.browser.searchDone ? "nothing found" : "searching…") : find.browser.hitsMore ? "older hits left out; add words to narrow it" : ""
      color: Theme.muted
    }
  }
}
