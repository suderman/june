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
  property bool active: visible
  property var deskAgents: null
  property string deskAgentsKey: ""
  function syncDeskAgents() {
    const workers = (agents?.workers ?? []).filter(w => w && w.taskKey && w.status === "working").map(w => ({ taskKey: w.taskKey, agent: w.agent, status: "working" }));
    const slice = { workers, snoozed: agents?.snoozed ?? [], reviewing: agents?.reviewing ?? [] };
    const nextKey = JSON.stringify(slice);
    if (nextKey !== deskAgentsKey) {
      deskAgentsKey = nextKey;
      deskAgents = slice;
    }
  }
  onAgentsChanged: syncDeskAgents()
  Component.onCompleted: syncDeskAgents()
  property string host: ""
  property real generatedAt: 0
  // The lens: agenda, tasks (shown as "states", Jon, 2027-01-01, which left "tasks" to the open page) or projects; and each lens's pick on its rail.
  property string mode: "agenda"
  property int day: 0
  property string pickState: ""
  property string pickArea: ""
  property string pickProject: ""
  // Manual task creation (daemon `create` op): whether the daemon supports it, its status/result, and roster cards.
  property bool canCreate: false
  property var createNotice: ({ text: "", busy: false, seq: 0, key: "" })
  property var roster: []
  property bool creatingTask: false
  property string lastCreateFile: ""
  property int seenCreateSeq: 0
  signal createTask(var spec)
  onCreateNoticeChanged: {
    if (!createNotice || createNotice.seq === seenCreateSeq) return;
    seenCreateSeq = createNotice.seq;
    if ((createNotice.key ?? "") !== "" && creatingTask) {
      creatingTask = false;
      if (board.workspace) board.workspace.open(createNotice.key, "desk");
    }
  }
  // What the find field holds, and the daemon's last answer to a find (shell.qml found).
  property alias findText: field.text
  readonly property bool findFocused: field.focused
  readonly property string query: field.text
  property var found: null
  signal find(string query)
  // The archived or deleted tasks (shell.qml archived, from SHELF), asked for when ARCHIVED or TRASH is picked; whether
  // the daemon has each at all.
  property var archived: null
  property bool archive: false
  property bool trash: false
  property string shelf: "archive"
  signal wantArchived(string shelf)
  signal restore(string file, string heading)
  onPickStateChanged: if (pickState === "ARCHIVED" || pickState === "TRASH") wantArchived(pickState === "TRASH" ? "trash" : "archive")
  signal capture(string text, string where)
  // The field gave its keys back: Escape, or a row opened from it.
  signal findLeft()
  // Return with several tasks found: the keys go to them, j and k to walk, Return to open (as the floor's find).
  signal findToRows()
  property string user: ""
  property var workspace: null
  signal open(string link)
  // The user's edits on their way (shell.qml pendingEdits), shown as made.
  property var pending: ({})


  // The pointer is over the board, so Esc puts its sheet away (shell.qml).
  readonly property bool hovered: hover.hovered
  HoverHandler { id: hover }

  // Whether a sheet is open, so Esc has something to put away.
  readonly property bool sheetOpen: creatingTask
  readonly property string activeSheet: creatingTask ? "create" : ""
  property bool keyboardFocused: false
  property int cursorIndex: 0

  readonly property var emptyView: ({ lens: board.mode, summary: { open: 0, overdue: 0 }, rail: [], sections: [], queued: 0, query: "", searching: false, waiting: false, more: false, project: null, canCreate: board.canCreate })
  readonly property var view: board.active ? Board.deskView(board.agenda, {
    lens: board.mode, day: board.day, state: board.pickState, area: board.pickArea, project: board.pickProject,
    query: board.query, found: board.found, pending: board.pending, user: board.user, agents: board.deskAgents, now: Date.now(), needsAll: board.needsAll,
    archived: board.archived, archive: board.archive, trash: board.trash, shelf: board.shelf, canCreate: board.canCreate
  }) : emptyView
  readonly property var navItems: board.active ? KeyNav.deskItems(board.view) : []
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
    mode = next;
    cursorIndex = 0;
    flick.contentY = 0;
  }
  function cycleSection(delta) {
    setSection(KeyNav.cycleSection(KeyNav.PROJECT_SECTIONS, mode, delta));
  }
  // The desk's icon pressed again (StripWindow pageAgain): from end to end and back.
  property int heading: 1
  function turnLens() { const to = KeyNav.bounceSection(KeyNav.PROJECT_SECTIONS, mode, heading); heading = to.heading; setSection(to.section); }
  // A rail cell: a day, a state or an area; picking the one picked lets it go (a day goes back to today).
  // Whether the agenda's needs-you list shows all of it, not only the newest few.
  property bool needsAll: false
  function pickRail(id) {
    const [kind, value] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
    if (kind === "needs") { needsAll = !needsAll; return; }
    if (kind === "day") { mode = "agenda"; day = day === Number(value) ? 0 : Number(value); }
    else if (kind === "key") { mode = "tasks"; pickState = pickState === value ? "" : value; }
    else if (kind === "area") { mode = "projects"; pickProject = ""; pickArea = pickArea === value ? "" : value; }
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
    if (it.kind === "create") { openCreate(); return; }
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
  function openCreate() {
    if (!board.canCreate) return;
    const defaults = Board.createDefaults(board.view, board.agenda, board.lastCreateFile);
    field.text = "";
    field.letGo();
    creatingTask = true;
    taskCreatePage.load(defaults);
  }
  function handleSheetKey(ev) {
    if (creatingTask) return taskCreatePage.handleKey(ev);
    return false;
  }
  // < and > step the rail's pick (the day, the state, the area), as they step June's day, and past either end lets go;
  // . is the lens without one; C or + opens the new-task sheet.
  function handleBoardKey(ev) {
    if (!ev || ev.ctrl || ev.alt || sheetOpen || board.query.trim() !== "") return false;
    if ((ev.text === "C" || ev.text === "+") && board.canCreate) { openCreate(); return true; }
    if (ev.text === ".") { resetLens(); return true; }
    if (ev.text !== "<" && ev.text !== ">") return false;
    const cells = board.view.rail, d = ev.text === "<" ? -1 : 1;
    const at = cells.findIndex(c => c.on);
    const to = at < 0 ? (d > 0 ? 0 : cells.length - 1) : at + d;
    if (cells[to]) pickRail(cells[to].id);
    else if (at >= 0) pickRail(cells[at].id);
    return true;
  }
  readonly property string helpSheet: activeSheet

  // Put away the open sheet or project drill-down, if there is one; whether there was.
  function dismissSheet() {
    if (creatingTask) { creatingTask = false; return true; }
    if (mode === "projects" && pickProject !== "") { pickProject = ""; cursorIndex = 0; flick.contentY = 0; return true; }
    return false;
  }

  // The head's own height, and the height the window gives all three heads so their rails line up (StripWindow).
  readonly property real headNatural: Math.max(lenses.height, names.implicitHeight)
  property real headBand: 0
  // The page of the project in FILE, from anywhere, whatever the desk was finding or picking.
  function showProject(file) {
    creatingTask = false;
    field.text = "";
    pickArea = "";
    mode = "projects";
    show({ projectFile: file });
  }
  // A row with a task opens its page; a project row drills into that project; anything else opens where it can.
  function show(entry) {
    if ((entry.projectFile ?? "") !== "") {
      pickProject = entry.projectFile;
      cursorIndex = 0;
      flick.contentY = 0;
    } else if ((entry.task ?? "") !== "" && Board.findTask(board.agenda?.tasks, entry.task) !== null) board.workspace.open(entry.task, "desk");
    else if ((entry.link ?? "") !== "") board.open(entry.link);
  }

  readonly property var railBadges: ({})
  // In the narrow layout a tab bar names the board, so it shows no masthead, as on the phone.
  property bool compact: false

  // The head: the desk's name and summary (left), the lenses (right); in the narrow layout the summary alone.
  Item {
    id: head
    anchors { left: parent.left; right: parent.right; top: parent.top; rightMargin: 4 }
    height: Math.max(board.headNatural, board.headBand)
    Column {
      id: names
      y: Math.max(0, lenses.height - implicitHeight)
      anchors { left: parent.left; right: lenses.left; rightMargin: 8 }
      Words { visible: !board.compact; role: "masthead"; text: (Theme.consoleStyle ? "$ " : "") + "desk"; color: Theme.pageInk }
      Row {
        width: parent.width
        spacing: 0
        // What is overdue alone, where both do not fit.
        Words {
          id: opened
          visible: !late.visible || implicitWidth + late.wide <= names.width
          role: "meta"
          text: board.loaded ? board.view.summary.open + " open" : "asking Emacs…"
          color: Theme.muted
        }
        Words {
          id: late
          readonly property real wide: both.implicitWidth
          visible: board.loaded && board.view.summary.overdue > 0
          role: "meta"
          text: (opened.visible ? " · " : "") + board.view.summary.overdue + " overdue"
          color: Theme.accent
          font.weight: Font.Bold
        }
      }
    }
    Words { id: both; visible: false; role: "meta"; font.weight: Font.Bold; text: " · " + board.view.summary.overdue + " overdue" }
    Row {
      id: lenses
      // At the foot of the head band the three columns share, so the floor's tabs, June's day and the desk's tabs line
      // up whatever each summary's length (Jon, 2026-12-10).
      y: Math.max(0, parent.height - height)
      anchors.right: parent.right
      spacing: 8
      SectionBar {
        // The console brackets the lens showing, and needs the room for "[projects]".
        width: Theme.consoleStyle ? 264 : 216
        height: 32
        sections: [{ id: "projects", label: "projects" }, { id: "agenda", label: "agenda" }, { id: "tasks", label: "states" }]
        current: board.query.trim() !== "" ? "" : board.mode
        onPicked: id => { field.text = ""; if (id === board.mode) board.resetLens(); else board.setSection(id); }
      }
    }
  }

  // The lens showing again: its rail's pick goes, its sheet is put away and the list goes back to its top.
  function resetLens() {
    day = 0; pickState = ""; pickArea = ""; pickProject = "";
    cursorIndex = 0;
    flick.contentY = 0;
  }

  // The rail: one height for every lens, so switching does not move the list.
  Item {
    id: rail
    anchors { left: parent.left; right: parent.right; top: head.bottom; topMargin: 6; rightMargin: 4 }
    height: Theme.railHeight
    Rectangle { anchors { left: parent.left; right: parent.right; bottom: parent.bottom } height: Theme.consoleStyle ? 1 : 2; color: Theme.consoleStyle ? Theme.edge : Theme.rule }
    Row {
      anchors.fill: parent
      anchors.bottomMargin: Theme.consoleStyle ? 1 : 2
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
            radius: Theme.consoleStyle ? 0 : 10
            color: cell.modelData.on ? Theme.chipFill : Qt.alpha(Theme.pageInk, 0.06)
            Rectangle { visible: !Theme.consoleStyle; anchors { left: parent.left; right: parent.right; bottom: parent.bottom } height: 10; color: parent.color }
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
                memory: board.railBadges
                slot: String(cell.modelData.id)
                anchors { right: parent.right; rightMargin: -width / 2 + 2; top: parent.top; topMargin: -7 }
                text: cell.modelData.kind === "key" ? String(cell.modelData.big ?? "") : ""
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
              // Today in ink, bold and underlined: red is for the keys and for what is late (Jon, 2026-12-15).
              color: Theme.pageInk
              font.bold: cell.modelData.today ?? false
              font.underline: cell.modelData.today ?? false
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
                  width: 5; height: 5; radius: Theme.consoleStyle ? 0 : 2.5
                  color: modelData === "" ? Theme.muted : Theme.tone(modelData)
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

  // Its rows go to their new places rather than being there (Settle.qml), within one list.
  readonly property Settle settle: Settle { column: column; reach: flick.height; active: board.active; page: [board.mode, board.pickState, board.pickArea, board.pickProject, board.view.searching].join("|") }
  onViewChanged: settle.changed()
  Flickable {
    id: flick
    anchors { left: parent.left; right: parent.right; top: rail.bottom; topMargin: 10; bottom: field.top; bottomMargin: 8 }
    contentHeight: column.implicitHeight + 16
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    Glide { view: flick }
    ScrollBar.vertical: ScrubBar {}

    Column {
      id: column
      width: parent.width - 4
      spacing: 10

      // Project drill-down header: back to all projects, title/path, and 1-click jump to Editor.
      Column {
        id: projectHeader
        visible: board.view.project !== null && !board.view.searching
        width: parent.width
        spacing: 6
        Item {
          width: parent.width
          height: Math.max(projBack.height, projEditor.height)
          PressTab {
            id: projBack
            objectName: "deskProjectBack"
            text: (Theme.consoleStyle ? "< " : "‹  ") + "projects"
            kind: "quiet"; small: true
            onClicked: { board.pickProject = ""; board.cursorIndex = 0; flick.contentY = 0; }
          }
          PressTab {
            id: projEditor
            objectName: "deskProjectEditor"
            anchors.right: parent.right
            text: "Editor"
            small: true
            onClicked: if (board.view.project?.link) board.open(board.view.project.link)
          }
        }
        Column {
          width: parent.width
          spacing: 1
          Words { width: parent.width; role: "title"; elide: Text.ElideRight; text: board.view.project?.title ?? ""; color: Theme.pageInk }
          Words { width: parent.width; role: "meta"; elide: Text.ElideRight; text: board.view.project?.file ?? ""; color: Theme.muted }
        }
      }
      Dozing { visible: board.view.project !== null && !board.view.searching && board.view.sections.length === 0; topPadding: 10; text: "No open tasks in this project." }

      Repeater {
        model: board.view.sections
        delegate: Column {
          id: section
          required property var modelData
          readonly property string settleKey: modelData.id
          property var settling: null
          readonly property bool settleHolds: true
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
              delegate: PadRow {
                id: deskRow
                settleKey: String(modelData.key ?? (modelData.task || modelData.title))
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
                workspace: board.workspace; task: modelData.task ?? ""; source: "desk"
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
      // While finding: create by hand with the words prefilled as the title.
      Rectangle {
        id: createRow
        objectName: "deskSearchCreateRow"
        visible: board.view.searching && board.canCreate
        readonly property bool selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "create"
        onSelectedChanged: if (selected) board.ensureVisible(createRow)
        width: parent.width
        height: createText.implicitHeight + 20
        radius: Theme.consoleStyle ? 0 : 10
        color: createHover.hovered || selected ? Qt.alpha(Theme.here, 0.1) : "transparent"
        border.color: selected ? Theme.here : Theme.edge
        border.width: 1.5
        Words {
          id: createText
          anchors { left: parent.left; right: parent.right; verticalCenter: parent.verticalCenter; leftMargin: 12; rightMargin: 12 }
          role: "button"
          elide: Text.ElideRight
          text: "+ new task “" + board.query.trim() + "”"
          color: Theme.pageInk
        }
        HoverHandler { id: createHover; cursorShape: Qt.PointingHandCursor }
        TapHandler { onTapped: board.openCreate() }
        property var hintPress: () => board.openCreate()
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
        radius: Theme.consoleStyle ? 0 : 10
        color: captureHover.hovered || selected ? Qt.alpha(Theme.here, 0.1) : "transparent"
        border.color: selected ? Theme.here : Theme.rule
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
  // captures them anyway; Escape clears and lets go. In it sits `+`, as on the phone, to create a task by hand.
  FindField {
    id: field
    enabled: !board.sheetOpen
    // Under an open sheet it takes no clicks: the sheet's own view tabs sit over it.
    anchors { left: parent.left; right: parent.right; rightMargin: 4; bottom: parent.bottom }
    tail: newTaskBtn.visible ? newTaskBtn.width + 4 : 0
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
  Rectangle {
    id: newTaskBtn
    objectName: "deskNewTaskButton"
    visible: board.canCreate
    enabled: !board.sheetOpen
    anchors { right: field.right; rightMargin: (Theme.barHeight - height) / 2; verticalCenter: field.verticalCenter }
    width: 38
    height: 38
    radius: Theme.consoleStyle ? 0 : height / 2
    color: newTaskHover.hovered ? Theme.here : Theme.chipFill
    border.color: newTaskHover.hovered ? Theme.here : Theme.rule
    border.width: 1
    Words {
      anchors.centerIn: parent
      role: "title"
      text: "+"
      color: newTaskHover.hovered ? Theme.paper : Theme.pageInk
    }
    HoverHandler { id: newTaskHover; cursorShape: Qt.PointingHandCursor }
    TapHandler { onTapped: board.openCreate() }
    property var hintPress: () => board.openCreate()
    Accessible.role: Accessible.Button
    Accessible.name: "New task"
    ToolTip.visible: newTaskHover.hovered
    ToolTip.delay: 400
    ToolTip.text: board.query.trim() !== "" ? "New task “" + board.query.trim() + "” (C)" : "New task (C)"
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

  Sheet {
    id: createSheet
    objectName: "deskCreateSheet"
    anchors { left: parent.left; right: parent.right; top: parent.top; bottom: parent.bottom }
    z: 2
    open: board.creatingTask
    onDismissed: board.creatingTask = false
    TaskCreate {
      id: taskCreatePage
      anchors.fill: parent
      agenda: board.agenda
      dispatch: board.agents?.dispatch ?? null
      roster: board.roster
      notice: board.createNotice
      onBack: board.creatingTask = false
      onCreate: spec => {
        board.lastCreateFile = spec.file ?? "";
        board.createTask(spec);
      }
      onRestoreFocus: board.restoreFocus()
    }
  }
}
