// The agents board as the clankers' room (board.mjs agentsView), drawn as the phone draws it: what needs the user, as
// dockets, most urgent first; then who is working, what is under agent review, who is
// idle, and what reported today, each list a pad of docket stubs; or the clankers; or the hosts. Its tabs read hosts,
// clankers, activity, left to right, activity (beside the strip) the default. A docket or row opens where it can: its
// task's page, a clanker's card or a host's page in a sheet risen over the board, an agent's session in Herdr. See
// "Agents and projects" in docs/interfaces.org.
import QtQuick
import "board.mjs" as Board
import "keys.mjs" as KeyNav

Item {
  id: board

  // agentsView's shape; empty until the daemon's board arrives.
  property var view: ({ summary: "", needs: [], working: [], idle: [], queued: [], reviewing: [], recent: [], down: [], hosts: [], roster: [], rosterLeaderboard: [], rosterHasStats: false, rosterHosts: [] })
  property bool loaded: false
  property var openSections: ({ needs: true, working: true, queued: true, reviewing: true, idle: false, recent: true })
  property var tabCycle: null
  function sectionOpen(name) { return openSections[name] !== undefined ? Boolean(openSections[name]) : name !== "idle"; }
  function visibleSections() {
    const out = [];
    if ((board.view.needs ?? []).length > 0) out.push("needs");
    if ((board.view.working ?? []).length > 0) out.push("working");
    if ((board.view.reviewing ?? []).length > 0) out.push("reviewing");
    if ((board.view.idle ?? []).length > 0) out.push("idle");
    if ((board.view.recent ?? []).length > 0) out.push("recent");
    return out;
  }
  function snapToSection(name, sectionsMap) {
    const items = KeyNav.agentsItems(board.view, board.mode, { openSections: sectionsMap });
    const idx = items.findIndex(x => x.key === "sec:" + name);
    if (idx >= 0) cursorIndex = idx;
  }
  function toggleSection(name) {
    tabCycle = null;
    const next = Object.assign({}, openSections);
    const wasOpen = sectionOpen(name);
    next[name] = !wasOpen;
    openSections = next;
    if (wasOpen) snapToSection(name, next);
  }
  function cycleFold(globalOnly) {
    if (board.mode !== "activity") return;
    const secs = visibleSections();
    if (secs.length === 0) return;
    const it = currentItem();
    const target = (it && it.section) ? it.section : secs[0];
    const r = KeyNav.cycleSections(secs, openSections, s => s !== "idle", target, tabCycle, Boolean(globalOnly));
    openSections = r.openMap;
    snapToSection(target, r.openMap);
    tabCycle = r.nextCycle;
  }
  // A request from June's page (shell.qml openAgents): a task's page, or with no task the activity, Needs You first.
  property var request: null
  onRequestChanged: {
    if (!request) return;
    dismissSheet();
    mode = "activity";
    if (request.task !== "") show(request.task, "");
    else flick.contentY = 0;
  }
  // hosts, clankers (cards and editor), or activity (needs, workers, queued, recent).
  property string mode: "activity"
  // The host whose page is open, or "".
  property string hostKey: ""
  // Deploying from a sheet: the host's harness, or the open clanker; DEPLOYASKED once a folder is picked, so the
  // picker closes when the session has started. The session shows in the Herdr app (shell.qml showSession).
  property string deployingHarness: ""
  property bool clankerDeploying: false
  property bool deployAsked: false
  property var deployNotice: ({ text: "", busy: false })
  signal deploy(var request)
  signal visit(string host, string terminal)
  // A blocked session's permission prompt answered here ("allow" or "deny"), where the daemon can (canAnswer).
  signal answer(var request, string answer)
  property bool canAnswer: false
  onDeployNoticeChanged: if (deployAsked && !deployNotice.busy && (deployNotice.text ?? "") === "") { deployAsked = false; deployingHarness = ""; clankerDeploying = false; }
  readonly property var activeHost: (view.hosts ?? []).find(h => h.host === shownHost) ?? null
  // The pointer is over the board, so Esc puts its sheet away (shell.qml).
  readonly property bool hovered: hover.hovered
  HoverHandler { id: hover }
  property string rosterSlug: ""
  property bool rosterNew: false
  property var rosterNotice: ({ text: "", busy: false, seq: 0, saved: "" })
  signal rosterEdit(var edit)
  onRosterNoticeChanged: {
    if ((rosterNotice.saved ?? "") !== "") {
      rosterSlug = rosterNotice.saved;
      rosterNew = false;
    } else if (rosterNotice.deleted) {
      rosterSlug = "";
      rosterNew = false;
    }
  }
  // What the clanker and host sheets show: the open one, else the last, while the sheet slides away.
  property string shownSlug: ""
  property bool shownNew: false
  property string shownHost: ""
  onRosterSlugChanged: { if (rosterSlug !== "") { shownSlug = rosterSlug; shownNew = false; } else clankerDeploying = false; }
  onRosterNewChanged: if (rosterNew) shownNew = true
  // The head's own height, and the height the window gives all three heads so their rails line up (StripWindow).
  readonly property real headNatural: Math.max(lenses.height, names.implicitHeight)
  property real headBand: 0
  // A new clanker, blank (build) or with CLONE's fields filled in.
  property var cloneTemplate: null
  function buildClanker() { cloneTemplate = null; rosterSlug = ""; rosterNew = true; }
  function cloneClanker(slug) {
    cloneTemplate = (view.roster ?? []).find(c => c.slug === slug) ?? null;
    rosterSlug = "";
    rosterNew = true;
  }
  onHostKeyChanged: { if (hostKey !== "") shownHost = hostKey; else deployingHarness = ""; }
  readonly property var activeCard: {
    if (shownNew || shownSlug === "") return null;
    const cards = view.roster ?? [];
    for (let i = 0; i < cards.length; i++) if (cards[i].slug === shownSlug) return cards[i];
    return null;
  }
  // Every task the board names, by key, and how the user signs Dialog, for a task's page; the page open, or "".
  property var tasks: ({})
  // The agents board's live sessions, each with its last reply, for the task page (board.mjs lastReply).
  property var workers: []
  property string user: ""
  property string today: ""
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
  // Who a task can be handed to, and where by default (the agents board's dispatch).
  property var dispatch: null
  // The user's edits on their way (shell.qml pendingEdits), shown as made.
  property var pending: ({})
  // A rename moves a task without an ID to a new key; its page follows.
  onNoticeChanged: if ((notice.from ?? "") !== "" && notice.from === detailKey) detailKey = notice.key


  // Opening a page counts as seeing a task's review or question, on every device.
  signal seen(string key)

  // Return to the default subsection (activity) and close any open sheet.
  function resetHome() {
    mode = "activity";
    detailKey = "";
    rosterSlug = "";
    rosterNew = false;
    hostKey = "";
  }

  // Whether a sheet is open, so Esc has something to put away.
  readonly property bool sheetOpen: detailKey !== "" || rosterSlug !== "" || rosterNew || hostKey !== ""
  readonly property string activeSheet: detailKey !== "" ? "task" : (rosterSlug !== "" || rosterNew) ? (clankerDeploying ? "deploy" : "roster") : hostKey !== "" ? (deployingHarness !== "" ? "deploy" : "host") : ""
  property bool keyboardFocused: false
  property int cursorIndex: 0
  // The find field at the bottom (Jon, 2026-12-10): while it holds words, the floor shows what answers to them
  // (board.mjs floorFind) in place of either lens, and the keys walk those rows.
  property alias findText: findField.text
  readonly property string query: findField.text.trim()
  readonly property var found: Board.floorFind(board.view, query)
  // The field gave its keys back: Escape, Down, or a row opened from it.
  signal findLeft()
  // Return with several rows found: the keys go to the rows, NORMAL's j and k, from the first (Jon, 2026-12-10).
  signal findToRows()
  // Escape in NORMAL with rows found clears the find, back to the lens; whether there was one.
  function clearFind() {
    if (findField.text === "") return false;
    findField.text = "";
    return true;
  }
  function focusFind() { findField.focusField(); }
  onQueryChanged: { cursorIndex = 0; flick.contentY = 0; }
  readonly property var navItems: query !== "" ? found : KeyNav.agentsItems(board.view, board.mode, { openSections: board.openSections })
  readonly property string activeItemKey: navItems.length > 0 ? navItems[Math.max(0, Math.min(navItems.length - 1, cursorIndex))].key : ""
  signal copyText(string text)
  signal restoreFocus()

  onModeChanged: { cursorIndex = 0; tabCycle = null; }
  onCursorIndexChanged: tabCycle = null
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
    dismissSheet();
    mode = next;
    cursorIndex = 0;
    flick.contentY = 0;
  }
  function cycleSection(delta) {
    const sections = ["crew", "activity"];
    const i = sections.indexOf(mode);
    const next = sections[((i >= 0 ? i : 1) + delta + sections.length) % sections.length];
    setSection(next);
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
  function activateCurrent() { activateItem(currentItem()); }
  function activateItem(it) {
    if (!it) return;
    if (it.kind === "host") { board.hostKey = it.host; return; }
    if (it.kind === "clanker") { board.rosterNew = false; board.rosterSlug = it.slug; return; }
    if (it.kind === "section") { board.toggleSection(it.section); return; }
    if (it.kind === "need") { board.show(it.task, ""); return; }
    // On the floor a working session opens its terminal; its task strip opens the task.
    if (it.kind === "working" && it.link !== "") { board.open(it.link); return; }
    if (it.kind === "working" && (it.terminal ?? "") !== "") { board.visit(it.host, it.terminal); return; }
    board.show(it.task, it.link);
  }
  function foldCurrent() {
    const it = currentItem();
    if (!it) return;
    if (it.section) { board.toggleSection(it.section); return; }
  }
  // The open task's neighbour on this board, as the rows list it: its page comes in from that side, and the cursor
  // follows, so closing the docket lands on the last task seen.
  function flipTask(delta) {
    const i = KeyNav.flipTask(navItems, detailKey, delta, k => Board.findTask(board.tasks, k) !== null);
    if (i < 0) { detailPage.bump(delta); return; }
    cursorIndex = i;
    board.show(navItems[i].task, "");
    detailPage.flipIn(delta);
  }
  function handleSheetKey(ev) {
    if (detailKey !== "") return detailPage.handleKey(ev);
    if (rosterSlug !== "" || rosterNew) return clankerDeploying ? clankerDeployPicker.handleKey(ev) : rosterPage.handleKey(ev);
    if (hostKey !== "") return deployingHarness !== "" ? hostDeployPicker.handleKey(ev) : hostPage.handleKey(ev);
    return false;
  }
  // Files for the open task's reply (SPC a); whether there is one to take them.
  function attachToTask() { return detailKey !== "" && detailPage.attachFiles(); }
  readonly property string helpSheet: detailKey !== "" ? detailPage.helpSheet : activeSheet
  function handleBoardKey(ev) {
    if (!ev || ev.ctrl || ev.alt || sheetOpen) return false;
    if (mode === "crew") {
      if (ev.text === "C") { board.buildClanker(); return true; }
    }
    return false;
  }

  // The showing section again: put its sheet away and go back to its top.
  function resetSection() {
    if (mode === "activity") detailKey = "";
    else { rosterSlug = ""; rosterNew = false; hostKey = ""; }
    flick.contentY = 0;
  }

  // In the narrow layout a tab bar names the board, so it shows no masthead, as on the phone.
  property bool compact: false

  // Put away the open sheet, if there is one; whether there was.
  function dismissSheet() {
    if (detailKey !== "") detailKey = "";
    else if (rosterSlug !== "" || rosterNew) { rosterSlug = ""; rosterNew = false; }
    else if (hostKey !== "") hostKey = "";
    else return false;
    return true;
  }

  // A clanker on the rail: one at work or blocked opens its session; one with a question or a review, its task.
  function pickHead(head) {
    if (head.mood === "alert" && head.task !== "" && head.mark !== "!") board.show(head.task, head.link);
    else if (head.link !== "") board.open(head.link);
    // A session with no herdr: link (no session label) opens by its address (Jon, 2026-12-10: a working one did nothing).
    else if ((head.terminal ?? "") !== "") board.visit(head.host, head.terminal);
    else board.show(head.task, "");
  }

  // A row with a task opens its page; one without opens where it can.
  function show(task, link) {
    if (task !== "" && Board.findTask(board.tasks, task) !== null) {
      board.detailKey = task;
      if (board.view.needs.some(n => n.task === task && n.kind !== "blocked")) board.seen(task);
    } else if (link !== "") board.open(link);
  }

  Sheet {
    id: taskSheet
    bare: true
    // Over the sections bar too, as on the phone: while a sheet is open, putting it away is the way back to the board.
    anchors { left: parent.left; right: parent.right; top: parent.top; bottom: parent.bottom }
    z: 2
    open: board.detailKey !== ""
    onDismissed: board.detailKey = ""
    TaskDetail {
      sheet: taskSheet
      anchors.fill: parent
      backLabel: ""
      // Opened from the floor, it opens on the floor tab.
      home: "dialog"
      id: detailPage
      onFlip: delta => board.flipTask(delta)
      hasNext: KeyNav.flipTask(board.navItems, board.detailKey, 1, k => Board.findTask(board.tasks, k) !== null) >= 0
      onEditTask: (key, change) => board.edit(key, change)
      keyboardFocused: board.keyboardFocused && board.detailKey !== ""
      detail: board.shownTask !== "" ? Board.taskPage(board.tasks, board.shownTask, board.pending, board.user, board.today, Date.now(), board.workers) : null
      today: board.today
      undo: board.notice.key === board.shownTask || board.notice.key === (detailPage.detail?.key ?? "") ? (board.notice.undo ?? null) : null
      dispatch: board.dispatch
      roster: board.view.roster ?? []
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

  Sheet {
    id: clankerSheet
    // Over the sections bar too, as on the phone: while a sheet is open, putting it away is the way back to the board.
    anchors { left: parent.left; right: parent.right; top: parent.top; bottom: parent.bottom }
    z: 2
    open: board.rosterSlug !== "" || board.rosterNew
    onDismissed: { board.rosterSlug = ""; board.rosterNew = false; }
    RosterDetail {
      id: rosterPage
      anchors.fill: parent
      visible: !board.clankerDeploying
      card: board.activeCard
      creating: board.shownNew
      template: board.shownNew ? board.cloneTemplate : null
      onClone: slug => board.cloneClanker(slug)
      hosts: board.view.rosterHosts ?? []
      notice: board.rosterNotice
      onBack: { board.rosterSlug = ""; board.rosterNew = false; }
      onSave: edit => board.rosterEdit(edit)
      onRemove: slug => board.rosterEdit({ action: "delete", slug: slug })
      onDeploy: { board.deployAsked = false; board.clankerDeploying = true; }
      onVisit: at => board.visit(at.split("/")[0], at.split("/")[1])
      onRestoreFocus: board.restoreFocus()
    }
    DeployPicker {
      id: clankerDeployPicker
      anchors.fill: parent
      visible: board.clankerDeploying && board.activeCard !== null
      keyboardFocused: board.keyboardFocused && visible
      what: (board.activeCard?.name ?? "") + " on " + (board.activeCard?.host ?? "")
      places: board.view.places ?? []
      notice: board.deployNotice
      onBack: board.clankerDeploying = false
      onPicked: dir => { board.deployAsked = true; board.deploy({ clanker: board.activeCard.slug, dir: dir }); }
      onRestoreFocus: board.restoreFocus()
    }
  }

  Sheet {
    id: hostSheet
    // Over the sections bar too, as on the phone: while a sheet is open, putting it away is the way back to the board.
    anchors { left: parent.left; right: parent.right; top: parent.top; bottom: parent.bottom }
    z: 2
    open: board.hostKey !== ""
    onDismissed: board.hostKey = ""
    HostDetail {
      id: hostPage
      anchors.fill: parent
      visible: board.deployingHarness === ""
      keyboardFocused: board.keyboardFocused && visible && board.hostKey !== ""
      host: board.activeHost
      tiles: (board.view.crew?.clankers ?? []).filter(c => c.host === (board.activeHost?.host ?? ""))
      onClanker: slug => { board.hostKey = ""; board.rosterNew = false; board.rosterSlug = slug; }
      onClone: slug => { board.hostKey = ""; board.cloneClanker(slug); }
      onBack: board.hostKey = ""
      onOpen: link => board.open(link)
      onDeploy: harness => { board.deployAsked = false; board.deployingHarness = harness; }
    }
    DeployPicker {
      id: hostDeployPicker
      anchors.fill: parent
      visible: board.deployingHarness !== ""
      keyboardFocused: board.keyboardFocused && visible
      what: board.deployingHarness + " on " + board.shownHost
      places: board.view.places ?? []
      notice: board.deployNotice
      onBack: board.deployingHarness = ""
      onPicked: dir => { board.deployAsked = true; board.deploy({ host: board.shownHost, harness: board.deployingHarness, dir: dir }); }
      onRestoreFocus: board.restoreFocus()
    }
  }

  // The head and the rail stay put over either lens while it scrolls.
  Column {
    id: top
    visible: !(taskSheet.covers || clankerSheet.covers || hostSheet.covers)
    anchors { left: parent.left; right: parent.right; top: parent.top; rightMargin: 4 }
    spacing: 6

      // The head, as the desk has its own: the floor's name and summary at the left, and at the right its lenses, crew
      // (clankers, accounts and hosts) and activity, the default beside the chat (Jon, 2026-12-10). In the narrow
      // layout a tab bar names the board, so the summary goes alone.
      Item {
        width: parent.width
        height: Math.max(board.headNatural, board.headBand)
        Column {
          id: names
          y: Math.max(0, lenses.height - implicitHeight)
          anchors { left: parent.left; right: lenses.left; rightMargin: 8 }
          Words { visible: !board.compact; role: "masthead"; text: (Theme.consoleLook ? "$ " : "") + "floor"; color: Theme.pageInk }
          Words {
            width: parent.width
            role: "meta"
            wrapMode: Text.Wrap
            maximumLineCount: 2
            elide: Text.ElideRight
            text: board.loaded ? board.view.summary : "asking hc…"
            color: Theme.muted
          }
        }
        Row {
          id: lenses
          // At the foot of the head band the three columns share, so the floor's tabs, June's day and the desk's tabs
          // line up whatever each summary's length (Jon, 2026-12-10).
          y: Math.max(0, parent.height - height)
          anchors.right: parent.right
          spacing: 8
          SectionBar {
            width: Theme.consoleLook ? 230 : 196
            height: 32
            sections: [{ id: "crew", label: "crew" }, { id: "activity", label: "activity", badge: board.view.needs.length }]
            current: board.mode
            // Another lens puts away the open sheet, which belongs to the one left.
            onPicked: id => { if (id === board.mode) board.resetSection(); else board.setSection(id); }
          }
        }
      }

      // ---- THE FLOOR: its patrol rail of clankers, over both lenses (Jon, 2026-12-10), as the desk keeps its keys ----
      FloorRail {
        visible: board.loaded
        width: parent.width
        heads: board.view.rail ?? ({ move: [], walk: [], rest: [] })
        onPicked: head => board.pickHead(head)
      }
  }

  Flickable {
    id: flick
    visible: top.visible
    anchors { left: parent.left; right: parent.right; top: top.bottom; topMargin: 10; bottom: findField.top; bottomMargin: 8 }
    contentHeight: column.implicitHeight + 16
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    Glide { view: flick }

    Column {
      id: column
      width: parent.width - 4
      spacing: 10

      // ---- HOSTS and their accounts; CLANKERS (CrewView) ----
      // ---- FIND: what answers to the field's words, grouped ----
      Column {
        visible: board.query !== ""
        width: parent.width
        spacing: 10
        Words {
          visible: board.found.length === 0
          width: parent.width
          topPadding: 4
          role: "lettering"
          text: "Nothing on the floor answers to that."
          color: Theme.muted
        }
        Repeater {
          model: [["sessions", "SESSIONS"], ["clankers", "CLANKERS"], ["hosts", "HOSTS"], ["tasks", "TODAY'S TASKS"]]
            .map(g => ({ name: g[1], rows: board.found.filter(r => r.group === g[0]) })).filter(g => g.rows.length > 0)
          delegate: Column {
            id: foundGroup
            required property var modelData
            width: column.width
            spacing: 10
            SectionRule { width: parent.width; text: foundGroup.modelData.name + " · " + foundGroup.modelData.rows.length }
            Pad {
              Repeater {
                model: foundGroup.modelData.rows
                delegate: StubRow {
                  id: foundRow
                  required property var modelData
                  required property int index
                  first: index === 0
                  selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === modelData.key
                  onSelectedChanged: if (selected) board.ensureVisible(foundRow)
                  title: modelData.title; meta: modelData.meta ?? ""; stamp: modelData.stamp ?? ""; quote: modelData.quote ?? ""
                  harness: modelData.harness ?? ""; artSize: 24
                  onClicked: board.activateItem(modelData)
                }
              }
            }
          }
        }
      }

      Words {
        visible: board.query === "" && board.mode === "crew" && board.loaded && (board.view.hosts ?? []).length === 0
        width: parent.width
        role: "lettering"
        text: "No hosts reported yet."
        color: Theme.muted
      }
      CrewView {
        visible: board.query === "" && board.mode === "crew"
        width: parent.width
        view: board.view.crew ?? ({ title: "", hosts: [], accounts: [], clankers: [] })
        selected: board.keyboardFocused && !board.sheetOpen ? board.activeItemKey : ""
        onReached: item => board.ensureVisible(item)
        onHost: name => board.hostKey = name
        onClanker: slug => { board.rosterNew = false; board.rosterSlug = slug; }
        onBuild: board.buildClanker()
        onClone: slug => board.cloneClanker(slug)
      }

      // ---- ACTIVITY ----
      Column {
        visible: board.query === "" && board.mode === "activity"
        width: parent.width
        spacing: 10

        SectionRule {
          id: needsRule
          text: "YOUR MOVE · " + board.view.needs.length
          alert: true
          collapsible: true
          expanded: board.sectionOpen("needs")
          visible: board.view.needs.length > 0
          selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "sec:needs"
          onSelectedChanged: if (selected) board.ensureVisible(needsRule)
          onClicked: board.toggleSection("needs")
        }
        Repeater {
          model: board.sectionOpen("needs") ? board.view.needs : []
          delegate: NeedDocket {
            id: needCard
            required property var modelData
            required property int index
            need: modelData
            selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "need:" + index
            onSelectedChanged: if (selected) board.ensureVisible(needCard)
            width: column.width
          }
        }
        Words {
          visible: board.loaded && board.view.needs.length === 0
          width: parent.width
          topPadding: 4
          role: "lettering"
          text: "Nothing needs you."
          color: Theme.muted
        }

        SectionRule {
          id: workingRule
          text: "AT WORK · " + board.view.working.length
          collapsible: true
          expanded: board.sectionOpen("working")
          visible: board.view.working.length > 0
          selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "sec:working"
          onSelectedChanged: if (selected) board.ensureVisible(workingRule)
          onClicked: board.toggleSection("working")
        }
        Repeater {
          model: board.sectionOpen("working") ? board.view.working : []
          delegate: WorkTile {
            id: workTile
            required property var modelData
            required property int index
            work: modelData
            selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "work:" + index
            onSelectedChanged: if (selected) board.ensureVisible(workTile)
            width: column.width
          }
        }

        SectionRule {
          id: idleRule
          visible: board.view.idle.length > 0
          collapsible: true
          expanded: board.sectionOpen("idle")
          selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "sec:idle"
          onSelectedChanged: if (selected) board.ensureVisible(idleRule)
          text: "RESTING · " + board.view.idle.length
          onClicked: board.toggleSection("idle")
        }
        Pad {
          visible: board.sectionOpen("idle") && board.view.idle.length > 0
          Repeater {
            model: board.sectionOpen("idle") ? board.view.idle : []
            delegate: StubRow {
              id: idleRow
              required property var modelData
              required property int index
              first: index === 0
              selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "idle:" + index
              onSelectedChanged: if (selected) board.ensureVisible(idleRow)
              title: modelData.title; meta: modelData.where + " · " + modelData.status; harness: modelData.harness; artSize: 24
              opens: (modelData.link ?? "") !== "" || (modelData.task ?? "") !== ""
              onClicked: board.show(modelData.task ?? "", modelData.link ?? "")
            }
          }
        }

        SectionRule {
          id: recentRule
          text: "LAST 24 HOURS · " + board.view.recent.length
          collapsible: true
          expanded: board.sectionOpen("recent")
          visible: board.view.recent.length > 0
          selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "sec:recent"
          onSelectedChanged: if (selected) board.ensureVisible(recentRule)
          onClicked: board.toggleSection("recent")
        }
        Pad {
          visible: board.sectionOpen("recent") && board.view.recent.length > 0
          Repeater {
            model: board.sectionOpen("recent") ? board.view.recent.slice(0, 6) : []
            delegate: StubRow {
              id: recRow
              required property var modelData
              required property int index
              first: index === 0
              selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "rec:" + index
              onSelectedChanged: if (selected) board.ensureVisible(recRow)
              title: modelData.title; stamp: modelData.state; quote: modelData.line
              meta: modelData.when ? modelData.when + " ago" : ""
              onClicked: board.show(modelData.task, modelData.link ?? "")
            }
          }
        }

        SectionRule {
          id: reviewingRule
          text: "IN AGENT REVIEW · " + board.view.reviewing.length
          collapsible: true
          expanded: board.sectionOpen("reviewing")
          visible: board.view.reviewing.length > 0
          selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "sec:reviewing"
          onSelectedChanged: if (selected) board.ensureVisible(reviewingRule)
          onClicked: board.toggleSection("reviewing")
        }
        Pad {
          visible: board.sectionOpen("reviewing") && board.view.reviewing.length > 0
          Repeater {
            model: board.sectionOpen("reviewing") ? board.view.reviewing : []
            delegate: StubRow {
              id: revRow
              required property var modelData
              required property int index
              first: index === 0
              selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "rev:" + index
              onSelectedChanged: if (selected) board.ensureVisible(revRow)
              title: modelData.title; meta: modelData.who; stamp: "EVAL"
              onClicked: board.show(modelData.task, modelData.link ?? "")
            }
          }
        }

        Words {
          visible: board.view.down.length > 0
          width: parent.width
          wrapMode: Text.Wrap
          role: "meta"
          text: "Out of reach: " + board.view.down.join(", ")
          color: Theme.muted
        }
      }
    }
  }

  // Find, at the bottom where the chat's compose bar and the desk's find are: sessions, clankers, hosts and the day's
  // tasks by their words. Return opens the one found, or hands the keys to the rows when there are several, as Down
  // does; Escape clears and lets go.
  FindField {
    id: findField
    visible: top.visible
    // Under an open sheet it takes no clicks.
    enabled: !board.sheetOpen
    anchors { left: parent.left; right: parent.right; bottom: parent.bottom; rightMargin: 4 }
    placeholder: "find a session, clanker or host…"
    // One row found opens; several hand the keys to them, to choose with j and k and open with Return.
    onAccepted: ctrl => {
      if (board.found.length === 0) return;
      findField.letGo();
      if (board.found.length === 1) { board.activateItem(board.found[0]); board.findLeft(); }
      else { board.cursorIndex = 0; board.findToRows(); }
    }
    onEscaped: { findField.text = ""; findField.letGo(); board.findLeft(); }
    onDown: { findField.letGo(); board.findLeft(); }
  }
  // A swipe on it goes between the lenses.
  BarSwipe {
    objectName: "floorBarSwipe"
    anchors.fill: findField
    visible: findField.visible
    enabled: findField.enabled && findField.text === ""
    bar: findField
    readonly property int at: KeyNav.AGENT_SECTIONS.indexOf(board.mode)
    can: way => KeyNav.AGENT_SECTIONS[at + way] !== undefined
    onStep: way => board.setSection(KeyNav.AGENT_SECTIONS[at + way])
  }

  // A docket for what needs the user: its kind on the band, the clanker and title, its last word, and where it opens.
  component NeedDocket: Item {
    id: card
    property var need
    property bool selected: false
    readonly property bool urgent: need.level === 1
    height: inner.implicitHeight
    Inked { anchors.fill: parent; edge: card.selected ? Theme.accent : card.urgent ? Theme.tone("TODO") : card.need.kind === "asks" ? Theme.accent : Theme.edge; lift: 3; lineWidth: card.selected || card.urgent ? 2.5 : 2 }
    Rectangle { anchors.fill: parent; anchors.margins: 2; radius: 4; visible: card.selected || hover.containsMouse; color: card.selected ? Qt.alpha(Theme.accent, 0.1) : Qt.alpha(Theme.surfaceInk, 0.04) }
    // The docket opens the task's page; its button opens Herdr or Emacs straight away.
    MouseArea { id: hover; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: board.show(card.need.task ?? "", "") }
    Column {
      id: inner
      width: parent.width
      spacing: 6
      bottomPadding: 8
      Band { label: (card.need.name ? card.need.name + " · " : "") + card.need.label; Words { role: "number"; text: card.need.where; color: Theme.surfaceMuted; rightPadding: 4 } }
      Row {
        x: 10
        width: parent.width - 20
        spacing: 9
        Clanker {
          size: 34
          harness: card.need.harness
          mark: card.need.kind === "blocked" ? "!" : card.need.kind === "asks" ? "?" : ""
          markColor: card.need.kind === "blocked" ? Theme.tone("TODO") : Theme.accent
        }
        Words { width: parent.width - 43; anchors.verticalCenter: parent.verticalCenter; role: "row"; wrapMode: Text.Wrap; text: card.need.title }
      }
      Words {
        visible: card.need.line !== ""
        x: 10
        width: parent.width - 20
        role: "lettering"
        wrapMode: Text.Wrap
        maximumLineCount: 4
        elide: Text.ElideRight
        text: "“" + card.need.line + "”"
        color: Qt.alpha(Theme.surfaceInk, 0.9)
      }
      Item {
        visible: (card.need.link ?? "") !== "" || answering
        readonly property bool answering: board.canAnswer && card.need.answer !== undefined
        x: 10
        width: parent.width - 20
        height: action.height
        // Allow once or deny, beside the terminal: the daemon presses them only while this prompt is on its screen.
        Row {
          visible: parent.answering
          spacing: 8
          PressTab { text: "Allow once"; kind: "primary"; small: true; onClicked: board.answer(card.need.answer, "allow") }
          PressTab { text: "Deny"; kind: "secondary"; small: true; onClicked: board.answer(card.need.answer, "deny") }
        }
        // Here, not in an app: a session in the embedded terminal, a task on its sheet (Herdr and Emacs are a step on).
        PressTab {
          id: action
          readonly property bool session: String(card.need.link ?? "").startsWith("herdr:")
          anchors.right: parent.right
          visible: (card.need.link ?? "") !== ""
          text: session ? "Open terminal" : "Open task"
          kind: card.urgent && !parent.answering ? "primary" : "secondary"
          small: true
          onClicked: session ? board.open(card.need.link) : board.show(card.need.task, card.need.link)
        }
      }
    }
  }

  // A session at work, as a tile: who and where, how long, its task's title, its own last words, the last lines of its
  // screen, and a strip with its task's key that opens the task. The tile itself opens the session's terminal.
  component WorkTile: Item {
    id: tile
    property var work
    property bool selected: false
    height: tileBody.implicitHeight
    Inked { anchors.fill: parent; edge: tile.selected ? Theme.accent : Theme.edge; lift: 3; lineWidth: tile.selected ? 2.5 : 2 }
    Rectangle { anchors.fill: parent; anchors.margins: 2; radius: 4; visible: tile.selected || tileHover.containsMouse; color: tile.selected ? Qt.alpha(Theme.accent, 0.1) : Qt.alpha(Theme.surfaceInk, 0.04) }
    // The tile opens its session: by its Herdr link, or, for a session Herdr names no session for (the user's own),
    // by its host and terminal (Jon, 2026-12-10: those did nothing); its task strip opens the task.
    MouseArea {
      id: tileHover; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
      onClicked: {
        if (tile.work.link) board.open(tile.work.link);
        else if ((tile.work.terminal ?? "") !== "") board.visit(tile.work.host, tile.work.terminal);
        else board.show(tile.work.task, "");
      }
    }
    Column {
      id: tileBody
      width: parent.width
      spacing: 6
      topPadding: 10
      Item {
        x: 12; width: parent.width - 24; height: whoRow.height
        Row {
          id: whoRow
          spacing: 6
          Clanker { size: 22; claws: false; harness: tile.work.harness; mood: "work"; anchors.verticalCenter: parent.verticalCenter }
          Words { anchors.verticalCenter: parent.verticalCenter; role: "number"; text: tile.work.name !== "" ? tile.work.name : tile.work.agent; color: Theme.harnessTone(tile.work.harness) }
          Words { anchors.verticalCenter: parent.verticalCenter; role: "number"; text: "· " + tile.work.agent + " · " + tile.work.host + "/" + tile.work.key.split("|")[1]; color: Theme.surfaceMuted }
        }
        Words { anchors.right: parent.right; anchors.verticalCenter: whoRow.verticalCenter; role: "number"; text: (Theme.consoleLook ? "" : "● ") + tile.work.age; color: Theme.tone("AUTO"); visible: tile.work.age !== "" }
      }
      Words { x: 12; width: parent.width - 24; role: "row"; wrapMode: Text.Wrap; maximumLineCount: 3; elide: Text.ElideRight; text: tile.work.title }
      Words {
        visible: tile.work.line !== ""
        x: 12; width: parent.width - 24
        role: "lettering"; wrapMode: Text.Wrap; maximumLineCount: 3; elide: Text.ElideRight
        text: "“" + tile.work.line + "”"
        color: Qt.alpha(Theme.surfaceInk, 0.9)
      }
      // Its screen's last lines, in the terminal's own face.
      Rectangle {
        visible: tile.work.tail.length > 0
        x: 12; width: parent.width - 24
        height: tailLines.implicitHeight + 12
        radius: 6
        clip: true
        color: Theme.consoleLook ? Qt.alpha(Theme.surfaceInk, 0.06) : Theme.neon ? "#0e0b18" : "#1b1a1f"
        // A line each, cut at the box's edge: one multi-line Text elides only its last line, so the others ran out.
        Column {
          id: tailLines
          x: 8; y: 6; width: parent.width - 16
          Repeater {
            model: tile.work.tail.slice(-4)
            delegate: Text {
              required property string modelData
              width: tailLines.width
              text: modelData
              textFormat: Text.PlainText
              elide: Text.ElideRight
              font.family: "monospace"; font.pixelSize: 11
              color: Theme.consoleLook ? Theme.surfaceMuted : "#c9c3da"
            }
          }
        }
      }
      // The task strip: its key and project; opens the task's page over the board.
      Item {
        visible: tile.work.task !== ""
        width: parent.width; height: 34
        Rectangle { width: parent.width; height: 1; color: Theme.rule }
        Rectangle { anchors.fill: parent; anchors.topMargin: 1; visible: stripHover.containsMouse; color: Qt.alpha(Theme.surfaceInk, 0.05) }
        Row {
          x: 12; anchors.verticalCenter: parent.verticalCenter
          spacing: 8
          StateKey { size: 18; orgState: tile.work.state; working: tile.work.status === "working"; anchors.verticalCenter: parent.verticalCenter }
          Words { anchors.verticalCenter: parent.verticalCenter; role: "number"; text: tile.work.project; color: Theme.surfaceMuted }
        }
        Words { anchors.right: parent.right; anchors.rightMargin: 12; anchors.verticalCenter: parent.verticalCenter; role: "label"; text: "task ›"; color: Theme.accent }
        MouseArea { id: stripHover; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: board.show(tile.work.task, "") }
      }
      Item { visible: tile.work.task === ""; width: 1; height: 4 }
    }
  }
}
