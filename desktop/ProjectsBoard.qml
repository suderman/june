// The desk (board.mjs deskView), the projects tab as Jon's redesign of 2026-12-09 draws it: three lenses (agenda, open,
// projects) in the header, each with a rail of one height that filters its list (the week, the open states, the
// areas), and a find-or-capture field at the bottom whose results override the lens. A row opens its task's sheet, or
// in Emacs what has none; a project opens its file. See "Agents and projects" in docs/interfaces.org.
import QtQuick
import QtQuick.Controls
import "board.mjs" as Board
import "keys.mjs" as KeyNav

Item {
  id: board

  // The daemon's agenda and agents boards, empty until they arrive.
  property var agenda: null
  property var agents: null
  property bool loaded: false
  property string host: ""
  property real generatedAt: 0
  // The lens: agenda, tasks (named so since it shows DONE too; it was "open") or projects; and each lens's pick on its rail.
  property string mode: "agenda"
  property int day: 0
  property string pickState: ""
  property string pickArea: ""
  // What the find field holds, and the daemon's last answer to a find (shell.qml found).
  property alias findText: field.text
  readonly property string query: field.text
  property var found: null
  signal find(string query)
  // The archived tasks (shell.qml archived), asked for when ARCHIVED is picked; whether the daemon has them at all.
  property var archived: null
  property bool archive: false
  signal wantArchived()
  signal restore(string file, string heading)
  onPickStateChanged: if (pickState === "ARCHIVED") wantArchived()
  signal capture(string text, string where)
  // The field gave its keys back: Escape, or a row opened from it.
  signal findLeft()
  // Return with several tasks found: the keys go to them, j and k to walk, Return to open (as the floor's find).
  signal findToRows()
  property string user: ""
  property string detailKey: ""
  // The open task sheet's view (task, dialog, properties), for back and forward (history.mjs boardsPlace).
  property alias detailView: detailPage.view
  property alias detailDocs: detailPage.trail
  // The page the task sheet shows: the open one, else the last, while the sheet slides away.
  property string shownTask: ""
  onDetailKeyChanged: if (detailKey !== "") shownTask = detailKey
  signal open(string link)
  // An edit from a task's page, and what the last one said for the task on show.
  signal edit(string key, var change)
  // Task headings as the daemon read them, by key, for the task page's views; the page asks for one with wantHeading.
  property var headings: ({})
  // The shell, which reads agent sessions' threads and types into them (shell.qml fetchThread, sayTo).
  property var threadSource: null
  // The shell's files for task replies (shell.qml replyAttach), null where there are none to read.
  property var replyAttach: null
  signal wantHeading(string key)
  property var notice: ({ key: "", text: "" })
  // Who a task can be handed to, and where by default (the agents board's dispatch), and the roster's clankers.
  property var dispatch: null
  property var roster: []
  // The user's edits on their way (shell.qml pendingEdits), shown as made.
  property var pending: ({})
  // A rename moves a task without an ID to a new key; its page follows.
  onNoticeChanged: if ((notice.from ?? "") !== "" && notice.from === detailKey) detailKey = notice.key


  // The pointer is over the board, so Esc puts its sheet away (shell.qml).
  readonly property bool hovered: hover.hovered
  HoverHandler { id: hover }

  // Whether a sheet is open, so Esc has something to put away.
  readonly property bool sheetOpen: detailKey !== ""
  readonly property string activeSheet: detailKey !== "" ? "task" : ""
  property bool keyboardFocused: false
  property int cursorIndex: 0

  readonly property var view: Board.deskView(board.agenda, {
    lens: board.mode, day: board.day, state: board.pickState, area: board.pickArea,
    query: board.query, found: board.found, pending: board.pending, user: board.user, agents: board.agents, now: Date.now(),
    archived: board.archived, archive: board.archive
  })
  readonly property var navItems: KeyNav.deskItems(board.view)
  readonly property string activeItemKey: navItems.length > 0 ? navItems[Math.max(0, Math.min(navItems.length - 1, cursorIndex))].key : ""
  signal copyText(string text)
  signal restoreFocus()

  onModeChanged: cursorIndex = 0
  onQueryChanged: { cursorIndex = 0; askLater.restart(); }
  // A find goes once typing pauses, and only for words the last answer was not for.
  Timer {
    id: askLater
    interval: 250
    onTriggered: {
      const q = board.query.trim();
      if (q !== "" && (board.found?.query ?? "") !== q) board.find(q);
    }
  }

  function ensureVisible(item) {
    if (!item || !column) return;
    const top = item.mapToItem(column, 0, 0).y;
    const bottom = top + item.height;
    const maxY = Math.max(0, flick.contentHeight - flick.height);
    if (top < flick.contentY + 24) flick.contentY = Math.max(0, top - 24);
    else if (bottom > flick.contentY + flick.height - 24) flick.contentY = Math.min(maxY, bottom - flick.height + 24);
  }
  function setSection(next) {
    if (!next || next === mode) return;
    detailKey = "";
    mode = next;
    cursorIndex = 0;
    flick.contentY = 0;
  }
  function cycleSection(delta) {
    const i = KeyNav.PROJECT_SECTIONS.indexOf(mode);
    const n = KeyNav.PROJECT_SECTIONS.length;
    setSection(KeyNav.PROJECT_SECTIONS[((i >= 0 ? i : 0) + delta + n) % n]);
  }
  // A rail cell: a day, a state or an area; picking the one picked lets it go (a day goes back to today).
  function pickRail(id) {
    const [kind, value] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
    if (kind === "day") { mode = "agenda"; day = day === Number(value) ? 0 : Number(value); }
    else if (kind === "key") { mode = "tasks"; pickState = pickState === value ? "" : value; }
    else if (kind === "area") { mode = "projects"; pickArea = pickArea === value ? "" : value; }
    field.text = "";
    cursorIndex = 0;
    flick.contentY = 0;
  }
  function scrollBy(dy) {
    const maxY = Math.max(0, flick.contentHeight - flick.height);
    flick.contentY = Math.max(0, Math.min(maxY, flick.contentY + dy));
  }
  function scrollStep(delta) { scrollBy(delta * 96); }
  function scrollPage(delta) { scrollBy(delta * Math.max(160, flick.height * 0.8)); }
  function stepRow(delta) {
    if (navItems.length === 0) { scrollStep(delta); return; }
    cursorIndex = KeyNav.stepCursor(navItems.length, cursorIndex, delta);
  }
  function stepSection(delta) {
    if (navItems.length === 0) return;
    cursorIndex = KeyNav.stepGroup(navItems, cursorIndex, delta);
  }
  function pageRows(delta) {
    if (navItems.length === 0) { scrollPage(delta); return; }
    cursorIndex = KeyNav.stepCursor(navItems.length, cursorIndex, delta * 6);
  }
  function toggleBottomTop() {
    const maxY = Math.max(0, flick.contentHeight - flick.height);
    if (navItems.length > 0) {
      const atEnd = cursorIndex >= navItems.length - 1 || flick.contentY >= maxY - 8;
      cursorIndex = atEnd ? 0 : navItems.length - 1;
      flick.contentY = atEnd ? 0 : maxY;
    } else {
      flick.contentY = flick.contentY >= maxY - 8 ? 0 : maxY;
    }
  }
  function currentItem() {
    if (navItems.length === 0) return null;
    return navItems[Math.max(0, Math.min(navItems.length - 1, cursorIndex))];
  }
  function activate(it) {
    if (!it) return;
    if (it.kind === "more") { pickRail(it.pick); return; }
    if (it.kind === "capture") { captureNow(); return; }
    if (it.entry) board.show(it.entry);
  }
  function activateCurrent() { activate(currentItem()); }
  // The desk's sections do not fold; Tab and z have nothing to do here.
  function foldCurrent() {}
  function cycleFold(globalOnly) {}
  function focusFind() { field.focusField(); }
  // Esc in NORMAL with words in the find: they go first, as on the floor.
  function clearFind() {
    if (field.text === "") return false;
    field.text = "";
    return true;
  }
  function captureNow() {
    const text = board.query.trim();
    if (text === "") return;
    board.capture(text, Board.captureWhere(board.view, board.agenda));
    field.text = "";
  }
  // The open task's neighbour on this board, as the rows list it: its page comes in from that side, and the cursor
  // follows, so closing the docket lands on the last task seen.
  function flipTask(delta) {
    const i = KeyNav.flipTask(navItems, detailKey, delta, k => Board.findTask(board.agenda?.tasks, k) !== null);
    if (i < 0) { detailPage.bump(delta); return; }
    cursorIndex = i;
    board.show(navItems[i].entry);
    detailPage.flipIn(delta);
  }
  function handleSheetKey(ev) {
    if (detailKey !== "") return detailPage.handleKey(ev);
    return false;
  }
  // < and > step the rail's pick (the day, the state, the area), as they step June's day, and past either end lets go;
  // . is the lens without one.
  function handleBoardKey(ev) {
    if (!ev || ev.ctrl || ev.alt || sheetOpen || board.query.trim() !== "") return false;
    if (ev.text === ".") { resetLens(); return true; }
    if (ev.text !== "<" && ev.text !== ">") return false;
    const cells = board.view.rail, d = ev.text === "<" ? -1 : 1;
    const at = cells.findIndex(c => c.on);
    const to = at < 0 ? (d > 0 ? 0 : cells.length - 1) : at + d;
    if (cells[to]) pickRail(cells[to].id);
    else if (at >= 0) pickRail(cells[at].id);
    return true;
  }
  // Files for the open task's reply (SPC a); whether there is one to take them.
  function attachToTask() { return detailKey !== "" && detailPage.attachFiles(); }
  readonly property string helpSheet: detailKey !== "" ? detailPage.helpSheet : activeSheet

  // Put away the open task page, if there is one; whether there was.
  function dismissSheet() {
    if (detailKey === "") return false;
    detailKey = "";
    return true;
  }

  // Return to the default lens (agenda, today) and close any open detail.
  // The head's own height, and the height the window gives all three heads so their rails line up (StripWindow).
  readonly property real headNatural: Math.max(lenses.height, names.implicitHeight)
  property real headBand: 0
  function resetHome() {
    mode = "agenda";
    day = 0;
    detailKey = "";
  }

  Sheet {
    id: taskSheet
    bare: true
    // Over the find field too, as on the phone: while a sheet is open, putting it away is the way back to the board.
    anchors { left: parent.left; right: parent.right; top: parent.top; bottom: parent.bottom }
    z: 2
    open: board.detailKey !== ""
    onDismissed: board.detailKey = ""
    TaskDetail {
      sheet: taskSheet
      anchors.fill: parent
      backLabel: ""
      home: "task"
      id: detailPage
      onFlip: delta => board.flipTask(delta)
      hasNext: KeyNav.flipTask(board.navItems, board.detailKey, 1, k => Board.findTask(board.agenda?.tasks, k) !== null) >= 0
      onEditTask: (key, change) => board.edit(key, change)
      keyboardFocused: board.keyboardFocused && board.detailKey !== ""
      detail: board.shownTask !== "" ? Board.taskPage(board.agenda?.tasks, board.shownTask, board.pending, board.user, board.agenda?.today ?? "", Date.now(), board.agents?.workers ?? []) : null
      today: board.agenda?.today ?? ""
      undo: board.notice.key === board.shownTask || board.notice.key === (detailPage.detail?.key ?? "") ? (board.notice.undo ?? null) : null
      dispatch: board.dispatch
      roster: board.roster
      onBack: board.detailKey = ""
      onOpen: link => board.open(link)
      onCopyText: text => board.copyText(text)
      onRestoreFocus: board.restoreFocus()
      notice: board.notice.key === board.shownTask || board.notice.key === (detailPage.detail?.key ?? "") ? board.notice.text : ""
      onEdit: change => board.edit(detailPage.detail?.key ?? board.shownTask, change)
      attach: board.replyAttach
      opened: board.detailKey !== ""
      threads: board.threadSource
      heading: board.headings[detailPage.detail?.key ?? board.shownTask] ?? null
      user: board.user
      onWantHeading: key => board.wantHeading(key)
    }
  }

  // A row with a task opens its page; one without opens where it can.
  function show(entry) {
    if ((entry.task ?? "") !== "" && Board.findTask(board.agenda?.tasks, entry.task) !== null) board.detailKey = entry.task;
    else if ((entry.link ?? "") !== "") board.open(entry.link);
  }

  // In the narrow layout a tab bar names the board, so it shows no masthead, as on the phone.
  property bool compact: false

  // The head: the desk's name and summary (left), the lenses (right); in the narrow layout the summary alone.
  Item {
    id: head
    visible: !taskSheet.covers
    anchors { left: parent.left; right: parent.right; top: parent.top; rightMargin: 4 }
    height: Math.max(board.headNatural, board.headBand)
    Column {
      id: names
      y: Math.max(0, lenses.height - implicitHeight)
      anchors { left: parent.left; right: lenses.left; rightMargin: 8 }
      Words { visible: !board.compact; role: "masthead"; text: (Theme.consoleLook ? "$ " : "") + "desk"; color: Theme.pageInk }
      Row {
        width: parent.width
        spacing: 0
        Words {
          role: "meta"
          text: board.loaded ? board.view.summary.open + " open" : "asking Emacs…"
          color: Theme.muted
        }
        Words {
          visible: board.loaded && board.view.summary.overdue > 0
          role: "meta"
          text: " · " + board.view.summary.overdue + " overdue"
          color: Theme.accent
          font.weight: Font.Bold
        }
      }
    }
    Row {
      id: lenses
      // At the foot of the head band the three columns share, so the floor's tabs, June's day and the desk's tabs line
      // up whatever each summary's length (Jon, 2026-12-10).
      y: Math.max(0, parent.height - height)
      anchors.right: parent.right
      spacing: 8
      SectionBar {
        // The console brackets the lens showing, and needs the room for "[projects]".
        width: Theme.consoleLook ? 264 : 216
        height: 32
        sections: [{ id: "agenda", label: "agenda" }, { id: "tasks", label: "tasks" }, { id: "projects", label: "projects" }]
        current: board.query.trim() !== "" ? "" : board.mode
        onPicked: id => { field.text = ""; if (id === board.mode) board.resetLens(); else board.setSection(id); }
      }
    }
  }

  // The lens showing again: its rail's pick goes, its sheet is put away and the list goes back to its top.
  function resetLens() {
    day = 0; pickState = ""; pickArea = "";
    detailKey = "";
    cursorIndex = 0;
    flick.contentY = 0;
  }

  // The rail: one height for every lens, so switching does not move the list.
  Item {
    id: rail
    visible: !taskSheet.covers
    anchors { left: parent.left; right: parent.right; top: head.bottom; topMargin: 6; rightMargin: 4 }
    height: Theme.railHeight
    Rectangle { anchors { left: parent.left; right: parent.right; bottom: parent.bottom } height: Theme.consoleLook ? 1 : 2; color: Theme.consoleLook ? Theme.edge : Theme.rule }
    Row {
      anchors.fill: parent
      anchors.bottomMargin: Theme.consoleLook ? 1 : 2
      spacing: 2
      Repeater {
        model: board.view.rail
        delegate: Item {
          id: cell
          required property var modelData
          readonly property real w: (rail.width - 2 * Math.max(0, board.view.rail.length - 1)) / Math.max(1, board.view.rail.length)
          width: w
          height: parent.height
          // A tab's shape: rounded at the top only; the console draws a bracket instead.
          Rectangle {
            visible: cell.modelData.on || cellHover.hovered
            anchors.fill: parent
            radius: Theme.consoleLook ? 0 : 10
            color: cell.modelData.on ? Theme.chipFill : Qt.alpha(Theme.pageInk, 0.06)
            Rectangle { visible: !Theme.consoleLook; anchors { left: parent.left; right: parent.right; bottom: parent.bottom } height: 10; color: parent.color }
          }
          Column {
            anchors.horizontalCenter: parent.horizontalCenter
            anchors.bottom: parent.bottom
            anchors.bottomMargin: 7
            spacing: 3
            StateKey {
              visible: cell.modelData.kind === "key"
              anchors.horizontalCenter: parent.horizontalCenter
              size: 30
              orgState: cell.modelData.state ?? ""
              pressed: cell.modelData.on
              // The state's count as a badge on the key's corner, as an app icon carries one (Jon, 2026-12-10).
              Badge {
                visible: cell.modelData.kind === "key" && String(cell.modelData.big ?? "0") !== "0"
                anchors { right: parent.right; rightMargin: -width / 2 + 2; top: parent.top; topMargin: -7 }
                text: String(cell.modelData.big ?? "")
              }
            }
            Words {
              visible: cell.modelData.top !== ""
              anchors.horizontalCenter: parent.horizontalCenter
              role: "number"
              font.pixelSize: 9
              font.letterSpacing: 1
              text: cell.modelData.top
              color: Theme.muted
            }
            Words {
              visible: cell.modelData.kind !== "key"
              anchors.horizontalCenter: parent.horizontalCenter
              role: "row"
              font.pixelSize: 17
              text: cell.modelData.big
              color: cell.modelData.today ? Theme.accent : Theme.pageInk
            }
            // A day's entries, a dot each by state (five at most); an empty day keeps the room.
            Row {
              visible: cell.modelData.kind === "day"
              anchors.horizontalCenter: parent.horizontalCenter
              height: 5
              spacing: 2
              Repeater {
                model: cell.modelData.dots ?? []
                delegate: Rectangle {
                  required property var modelData
                  width: 5; height: 5; radius: Theme.consoleLook ? 0 : 2.5
                  color: modelData === "" ? Theme.muted : Theme.keyTone(modelData)
                }
              }
            }
            Words {
              visible: cell.modelData.kind === "key"
              anchors.horizontalCenter: parent.horizontalCenter
              role: "number"; font.pixelSize: 9; text: cell.modelData.word ?? ""; color: Theme.muted
            }
          }
          HoverHandler { id: cellHover; cursorShape: Qt.PointingHandCursor }
          TapHandler { onTapped: board.pickRail(cell.modelData.id) }
          property var hintPress: () => board.pickRail(cell.modelData.id)
        }
      }
    }
  }

  Flickable {
    id: flick
    visible: !taskSheet.covers
    anchors { left: parent.left; right: parent.right; top: rail.bottom; topMargin: 10; bottom: field.top; bottomMargin: 8 }
    contentHeight: column.implicitHeight + 16
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    Glide { view: flick }

    Column {
      id: column
      width: parent.width - 4
      spacing: 10

      Repeater {
        model: board.view.sections
        delegate: Column {
          id: section
          required property var modelData
          width: column.width
          spacing: 6
          SectionRule {
            text: section.modelData.label
            alert: section.modelData.alert
            selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === section.modelData.id + "#more"
            Words {
              visible: (section.modelData.more ?? "") !== ""
              role: "number"
              text: section.modelData.more ?? ""
              color: (section.modelData.pick ?? "") !== "" && moreHover.hovered ? Theme.pageInk : Theme.muted
              font.underline: (section.modelData.pick ?? "") !== "" && moreHover.hovered
              HoverHandler { id: moreHover; enabled: (section.modelData.pick ?? "") !== ""; cursorShape: Qt.PointingHandCursor }
              TapHandler { enabled: (section.modelData.pick ?? "") !== ""; onTapped: board.pickRail(section.modelData.pick) }
              property var hintPress: (section.modelData.pick ?? "") !== "" ? () => board.pickRail(section.modelData.pick) : null
            }
          }
          Pad {
            visible: section.modelData.rows.length > 0
            Repeater {
              model: section.modelData.rows
              delegate: StubRow {
                id: deskRow
                required property var modelData
                required property int index
                first: index === 0
                selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === section.modelData.id + "#" + index
                onSelectedChanged: if (selected) board.ensureVisible(deskRow)
                title: modelData.title; meta: modelData.meta
                stamp: modelData.state ?? ""; stateKey: modelData.showKey === true
                // Times go to the right end, so every row's key lines up at the left (Jon, 2026-12-10).
                trail: modelData.lead ?? ""
                // A task a session is working on carries that session's clanker.
                harness: modelData.harness ?? ""; artSize: 20; working: modelData.working === true
                overdue: modelData.overdue ?? false
                opens: (modelData.task ?? "") !== "" || (modelData.link ?? "") !== ""
                onClicked: board.show(modelData)
                action: modelData.restore ? "restore" : ""
                onActionClicked: board.restore(modelData.restore.file, modelData.restore.heading)
              }
            }
          }
        }
      }
      Words {
        visible: board.view.searching && board.view.sections.length > 0 && board.view.sections[0].rows.length === 0 && !board.view.waiting
        width: parent.width
        role: "lettering"
        text: "No task matches."
        color: Theme.muted
      }
      // While finding: the words as a new TODO instead, for June to file (she takes captures as the phone's widget
      // sends them).
      Rectangle {
        id: captureRow
        visible: board.view.searching
        readonly property bool selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "capture"
        onSelectedChanged: if (selected) board.ensureVisible(captureRow)
        width: parent.width
        height: captureText.implicitHeight + 20
        radius: Theme.consoleLook ? 0 : 10
        color: captureHover.hovered || selected ? Qt.alpha(Theme.accent, 0.1) : "transparent"
        border.color: selected ? Theme.accent : Theme.rule
        border.width: 1.5
        Words {
          id: captureText
          anchors { left: parent.left; right: parent.right; verticalCenter: parent.verticalCenter; leftMargin: 12; rightMargin: 12 }
          role: "button"
          elide: Text.ElideRight
          text: "+ capture “" + board.query.trim() + "” as a TODO"
          color: Theme.chipInk
        }
        HoverHandler { id: captureHover; cursorShape: Qt.PointingHandCursor }
        TapHandler { onTapped: board.captureNow() }
        property var hintPress: () => board.captureNow()
      }
      Words {
        visible: board.loaded
        width: parent.width
        wrapMode: Text.Wrap
        topPadding: 6
        role: "meta"
        text: "From Emacs on " + board.host + (board.generatedAt > 0 ? ", " + Qt.formatTime(new Date(board.generatedAt), "hh:mm") : "")
        color: Theme.muted
      }
    }
  }

  // Find or capture, at the bottom where the compose bar is in the chat: words find tasks in every lens, DONE too
  // (the daemon's find); Enter opens the first, or captures the words as a TODO when nothing was found; Ctrl+Enter
  // captures them anyway; Escape clears and lets go.
  FindField {
    id: field
    // Under an open sheet it takes no clicks: the sheet's own view tabs sit over it.
    enabled: !taskSheet.open
    anchors { left: parent.left; right: parent.right; bottom: parent.bottom; rightMargin: 4 }
    placeholder: "find or capture…"
    onAccepted: ctrl => {
      // As the floor's find (Jon, 2026-12-11): one task found opens; several hand the keys to them, the first marked, to
      // choose with j and k and open with Return; with none found, the words are captured. While the find is still out,
      // wait.
      if (ctrl) { board.captureNow(); return; }
      const rows = board.navItems.filter(it => it.kind === "row");
      if (rows.length === 1) { board.activate(rows[0]); field.letGo(); board.findLeft(); }
      else if (rows.length > 1) { board.cursorIndex = board.navItems.indexOf(rows[0]); field.letGo(); board.findToRows(); }
      else if (board.view.searching && !board.view.waiting) board.captureNow();
    }
    onEscaped: { field.text = ""; field.letGo(); board.findLeft(); }
    onDown: { field.letGo(); board.findLeft(); }
  }
  // A swipe on it goes between the lenses.
  BarSwipe {
    objectName: "deskBarSwipe"
    anchors.fill: field
    enabled: field.enabled && field.text === ""
    bar: field
    readonly property int at: KeyNav.PROJECT_SECTIONS.indexOf(board.mode)
    can: way => KeyNav.PROJECT_SECTIONS[at + way] !== undefined
    onStep: way => board.setSection(KeyNav.PROJECT_SECTIONS[at + way])
  }
}
