// The agents board as the clankers' room (board.mjs agentsView), drawn as the phone draws it: what needs the user, as
// cards, most urgent first; then who is working, what is under agent review, who is
// idle, and what reported today, each list a pad of rows; or the clankers; or the hosts. Its tabs read hosts,
// clankers, activity, left to right, activity (beside the strip) the default. A card or row opens where it can: its
// task's page, a clanker's card or a host's page in a sheet risen over the board, an agent's session in Herdr. See
// "Agents and projects" in docs/interfaces.org.
import QtQuick
import QtQuick.Controls
import "board.mjs" as Board
import "keys.mjs" as KeyNav

Item {
  id: board

  // agentsView's shape; empty until the daemon's board arrives.
  property var view: ({ summary: "", needs: [], working: [], idle: [], snoozed: [], queued: [], reviewing: [], recent: [], down: [], hosts: [], roster: [], clankerLeaderboard: [], clankerHasStats: false, clankerHosts: [] })
  property bool loaded: false
  // The shell's JuneVoice, for a clanker's voice on its page.
  property var juneVoice: null
  property bool active: visible
  property bool motionActive: active
  readonly property bool activityActive: active && query === "" && mode === "activity"
  readonly property bool crewActive: active && query === "" && (mode === "clankers" || mode === "capacity")
  property var openSections: ({ needs: true, snoozed: false, working: true, queued: true, reviewing: true, idle: false, recent: true })
  property var tabCycle: null
  function sectionOpen(name) { return openSections[name] !== undefined ? Boolean(openSections[name]) : name !== "idle" && name !== "snoozed"; }
  function visibleSections() {
    const out = [];
    if ((board.view.needs ?? []).length > 0) out.push("needs");
    if ((board.view.snoozed ?? []).length > 0) out.push("snoozed");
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
    const r = KeyNav.cycleSections(secs, openSections, s => s !== "idle" && s !== "snoozed", target, tabCycle, Boolean(globalOnly));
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
    if (request.task !== "" && workspace?.floorBoard === board) show(request.task, "");
    else flick.contentY = 0;
  }
  // hosts, clankers (cards and editor), or activity (needs, workers, queued, recent).
  property string mode: "activity"
  // The host whose page is open, or "".
  property string hostKey: ""
  // Starting from a sheet: the host's harness, or the open clanker; STARTASKED once a folder is picked, so the
  // picker closes when the session has started. The session shows in the Herdr app (shell.qml showSession).
  property string startingHarness: ""
  property bool clankerStarting: false
  // An account picked on the clankers lens ({ harness, account, label }), and the host picked for it: its sheet asks for
  // the host, then the folder (Jon, 2026-12-19).
  property var accountPick: null
  property string accountHost: ""
  // The pick its sheet shows: the open one, else the last, while the sheet slides away.
  property var accountShown: null
  property bool startAsked: false
  property var startNotice: ({ text: "", busy: false })
  signal start(var request)
  signal visit(string host, string terminal)
  // A blocked session's permission prompt answered here ("allow" or "deny"), where the daemon can (canAnswer).
  signal answer(var request, string answer)
  property bool canAnswer: false
  // Settle a resting session (its terminal closes, its saved session stays), and snooze a need until a time or wake it
  // ("none"), where the daemon can.
  signal settle(string host, string terminal)
  signal snooze(string task, string until)
  property bool canSettle: false
  property bool canSnooze: false
  onStartNoticeChanged: if (startAsked && !startNotice.busy && (startNotice.text ?? "") === "") { startAsked = false; startingHarness = ""; clankerStarting = false; accountPick = null; }
  onAccountPickChanged: if (accountPick !== null) { accountShown = accountPick; accountHost = ""; startAsked = false; }
  function pickAccount(harness, a) { accountPick = { harness: harness, account: a.account, label: a.label ?? a.account }; }
  readonly property string accountWhat: accountShown === null ? "" : accountShown.harness + (accountShown.label !== accountShown.harness ? " · " + accountShown.label : "")
  readonly property var activeHost: (view.hosts ?? []).find(h => h.host === shownHost) ?? null
  // The pointer is over the board, so Esc puts its sheet away (shell.qml).
  readonly property bool hovered: hover.hovered
  HoverHandler { id: hover }
  property string clankerSlug: ""
  property bool clankerNew: false
  property var clankerNotice: ({ text: "", busy: false, seq: 0, saved: "" })
  signal clankerEdit(var edit)
  onClankerNoticeChanged: {
    if ((clankerNotice.saved ?? "") !== "") {
      clankerSlug = clankerNotice.saved;
      clankerNew = false;
    } else if (clankerNotice.deleted) {
      clankerSlug = "";
      clankerNew = false;
    }
  }
  // What the clanker and host sheets show: the open one, else the last, while the sheet slides away.
  property string shownSlug: ""
  property bool shownNew: false
  property string shownHost: ""
  onClankerSlugChanged: { if (clankerSlug !== "") { shownSlug = clankerSlug; shownNew = false; } else clankerStarting = false; }
  onClankerNewChanged: if (clankerNew) shownNew = true
  // The head's own height, and the height the window gives all three heads so their rails line up (StripWindow).
  readonly property real headNatural: Math.max(lenses.height, names.implicitHeight)
  property real headBand: 0
  // A new clanker, blank (build) or with CLONE's fields filled in.
  property var cloneTemplate: null
  function buildClanker() { cloneTemplate = null; clankerSlug = ""; clankerNew = true; }
  function cloneClanker(slug) {
    cloneTemplate = (view.roster ?? []).find(c => c.slug === slug) ?? null;
    clankerSlug = "";
    clankerNew = true;
  }
  onHostKeyChanged: { if (hostKey !== "") shownHost = hostKey; else startingHarness = ""; }
  readonly property var activeCard: {
    if (shownNew || shownSlug === "") return null;
    const cards = view.roster ?? [];
    for (let i = 0; i < cards.length; i++) if (cards[i].slug === shownSlug) return cards[i];
    return null;
  }
  // Every task the board names, by key, and how the user signs Dialog, for a task's page; the page open, or "".
  property var tasks: ({})
  property var workspace: null
  signal open(string link)
  // Whether a sheet is open, so Esc has something to put away.
  readonly property bool sheetOpen: clankerSlug !== "" || clankerNew || hostKey !== "" || accountPick !== null
  readonly property string activeSheet: (clankerSlug !== "" || clankerNew) ? (clankerStarting ? "start" : "roster") : hostKey !== "" ? (startingHarness !== "" ? "start" : "host") : accountPick !== null ? (accountHost !== "" ? "start" : "starthost") : ""
  property bool keyboardFocused: false
  property int cursorIndex: 0
  // The find field at the bottom (Jon, 2026-12-10): while it holds words, the floor shows what answers to them
  // (board.mjs floorFind) in place of either lens, and the keys walk those rows.
  property alias findText: findField.text
  readonly property bool findFocused: findField.focused
  readonly property string query: findField.text.trim()
  readonly property var found: board.active && query !== "" ? Board.floorFind(board.view, query) : []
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
  readonly property var navItems: !board.active ? [] : query !== "" ? found : KeyNav.agentsItems(board.view, board.mode, { openSections: board.openSections })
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
    setSection(KeyNav.cycleSection(KeyNav.AGENT_SECTIONS, mode, delta));
  }
  // The floor's icon pressed again (StripWindow pageAgain): from end to end and back.
  property int heading: 1
  function turnLens() { const to = KeyNav.bounceSection(KeyNav.AGENT_SECTIONS, mode, heading); heading = to.heading; setSection(to.section); }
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
    if (it.kind === "clanker") { board.clankerNew = false; board.clankerSlug = it.slug; return; }
    if (it.kind === "section") { board.toggleSection(it.section); return; }
    if (it.kind === "need") { board.show(it.task, ""); return; }
    // A session found by search opens its task's floor, where its words are (Jon, 2026-12-18); one with no task its
    // terminal. On the floor a working session opens its terminal; its task strip opens the task.
    if (it.kind === "working" && String(it.key ?? "").startsWith("find:") && (it.task ?? "") !== "" && Board.findTask(board.tasks, it.task) !== null) { board.show(it.task, ""); return; }
    if (it.kind === "working" && it.link !== "") { board.open(it.link); return; }
    if (it.kind === "working" && (it.terminal ?? "") !== "") { board.visit(it.host, it.terminal); return; }
    board.show(it.task, it.link);
  }
  function foldCurrent() {
    const it = currentItem();
    if (!it) return;
    if (it.section) { board.toggleSection(it.section); return; }
  }
  function handleSheetKey(ev) {
    if (clankerSlug !== "" || clankerNew) return clankerStarting ? clankerStartPicker.handleKey(ev) : clankerPage.handleKey(ev);
    if (hostKey !== "") return startingHarness !== "" ? hostStartPicker.handleKey(ev) : hostPage.handleKey(ev);
    if (accountPick !== null) return accountHost !== "" ? accountStartPicker.handleKey(ev) : accountHostPicker.handleKey(ev);
    return false;
  }
  readonly property string helpSheet: activeSheet
  function handleBoardKey(ev) {
    if (!ev || ev.ctrl || ev.alt || sheetOpen) return false;
    if (mode === "clankers") {
      if (ev.text === "C") { board.buildClanker(); return true; }
    }
    return false;
  }

  // The showing section again: put its sheet away and go back to its top.
  function resetSection() {
    if (mode !== "activity") { clankerSlug = ""; clankerNew = false; hostKey = ""; accountPick = null; }
    flick.contentY = 0;
  }

  // In the narrow layout a tab bar names the board, so it shows no masthead, as on the phone.
  property bool compact: false

  // Put away the open sheet, if there is one; whether there was.
  function dismissSheet() {
    if (clankerSlug !== "" || clankerNew) { clankerSlug = ""; clankerNew = false; }
    else if (hostKey !== "") hostKey = "";
    else if (accountPick !== null) accountPick = null;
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
      board.workspace.open(task, "floor");
    } else if (link !== "") board.open(link);
  }

  Sheet {
    id: clankerSheet
    // Over the sections bar too, as on the phone: while a sheet is open, putting it away is the way back to the board.
    anchors { left: parent.left; right: parent.right; top: parent.top; bottom: parent.bottom }
    z: 2
    open: board.clankerSlug !== "" || board.clankerNew
    onDismissed: { board.clankerSlug = ""; board.clankerNew = false; }
    ClankerDetail {
      id: clankerPage
      anchors.fill: parent
      visible: !board.clankerStarting
      card: board.activeCard
      creating: board.shownNew
      template: board.shownNew ? board.cloneTemplate : null
      onClone: slug => board.cloneClanker(slug)
      hosts: board.view.clankerHosts ?? []
      voice: board.juneVoice
      notice: board.clankerNotice
      onBack: { board.clankerSlug = ""; board.clankerNew = false; }
      onSave: edit => board.clankerEdit(edit)
      onRemove: slug => board.clankerEdit({ action: "delete", slug: slug })
      onStart: { board.startAsked = false; board.clankerStarting = true; }
      onVisit: at => board.visit(at.split("/")[0], at.split("/")[1])
      onRestoreFocus: board.restoreFocus()
    }
    StartPicker {
      id: clankerStartPicker
      anchors.fill: parent
      visible: board.clankerStarting && board.activeCard !== null
      keyboardFocused: board.keyboardFocused && visible
      what: (board.activeCard?.name ?? "") + " on " + (board.activeCard?.host ?? "")
      places: board.view.places ?? []
      notice: board.startNotice
      onBack: board.clankerStarting = false
      onPicked: dir => { board.startAsked = true; board.start({ clanker: board.activeCard.slug, dir: dir }); }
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
      visible: board.startingHarness === ""
      keyboardFocused: board.keyboardFocused && visible && board.hostKey !== ""
      host: board.activeHost
      tiles: (board.view.crew?.clankers ?? []).filter(c => c.host === (board.activeHost?.host ?? ""))
      onClanker: slug => { board.hostKey = ""; board.clankerNew = false; board.clankerSlug = slug; }
      onClone: slug => { board.hostKey = ""; board.cloneClanker(slug); }
      onBack: board.hostKey = ""
      onOpen: link => board.open(link)
      onStart: harness => { board.startAsked = false; board.startingHarness = harness; }
    }
    StartPicker {
      id: hostStartPicker
      anchors.fill: parent
      visible: board.startingHarness !== ""
      keyboardFocused: board.keyboardFocused && visible
      what: board.startingHarness + " on " + board.shownHost
      places: board.view.places ?? []
      notice: board.startNotice
      onBack: board.startingHarness = ""
      onPicked: dir => { board.startAsked = true; board.start({ host: board.shownHost, harness: board.startingHarness, dir: dir }); }
      onRestoreFocus: board.restoreFocus()
    }
  }

  Sheet {
    id: accountSheet
    anchors { left: parent.left; right: parent.right; top: parent.top; bottom: parent.bottom }
    z: 2
    open: board.accountPick !== null
    onDismissed: board.accountPick = null
    HostPicker {
      id: accountHostPicker
      anchors.fill: parent
      visible: board.accountHost === ""
      keyboardFocused: board.keyboardFocused && visible && board.accountPick !== null
      what: board.accountWhat
      hosts: board.view.crew?.hosts ?? []
      onBack: board.accountPick = null
      onPicked: host => board.accountHost = host
    }
    StartPicker {
      id: accountStartPicker
      anchors.fill: parent
      visible: board.accountHost !== ""
      keyboardFocused: board.keyboardFocused && visible
      what: board.accountWhat + " on " + board.accountHost
      places: board.view.places ?? []
      notice: board.startNotice
      onBack: board.accountHost = ""
      onPicked: dir => { board.startAsked = true; board.start({ host: board.accountHost, harness: board.accountShown.harness, account: board.accountShown.account, dir: dir }); }
      onRestoreFocus: board.restoreFocus()
    }
  }

  // The head and the rail stay put over either lens while it scrolls.
  Column {
    id: top
    visible: !(clankerSheet.covers || hostSheet.covers || accountSheet.covers)
    anchors { left: parent.left; right: parent.right; top: parent.top; rightMargin: 4 }
    spacing: 6

      // The head, as the desk has its own: the floor's name and summary at the left, and at the right its lenses:
      // capacity (accounts and hosts), activity, the default, and clankers. In the narrow
      // layout a tab bar names the board, so the summary goes alone.
      Item {
        width: parent.width
        height: Math.max(board.headNatural, board.headBand)
        Column {
          id: names
          y: Math.max(0, lenses.height - implicitHeight)
          anchors { left: parent.left; right: lenses.left; rightMargin: 8 }
          Words { visible: !board.compact; role: "masthead"; text: (Theme.consoleStyle ? "$ " : "") + "floor"; color: Theme.pageInk }
          Words {
            id: tally
            objectName: "floorSummary"
            width: parent.width
            role: "meta"
            elide: Text.ElideRight
            text: !board.loaded ? "asking hc…" : whole.implicitWidth <= width ? board.view.summary : board.view.brief
            color: Theme.muted
          }
        }
        Words { id: whole; visible: false; role: "meta"; text: board.view.summary }
        Row {
          id: lenses
          // At the foot of the head band the three columns share, so the floor's tabs, June's day and the desk's tabs
          // line up whatever each summary's length (Jon, 2026-12-10).
          y: Math.max(0, parent.height - height)
          anchors.right: parent.right
          spacing: 8
          SectionBar {
            width: Theme.consoleStyle ? 276 : 244
            height: 32
            sections: [{ id: "capacity", label: "capacity" }, { id: "activity", label: "activity", badge: board.view.needs.length }, { id: "clankers", label: "clankers" }]
            current: board.mode
            // Another lens puts away the open sheet, which belongs to the one left.
            onPicked: id => { if (id === board.mode) board.resetSection(); else board.setSection(id); }
          }
        }
      }

      // ---- THE FLOOR: its patrol rail of clankers, over both lenses (Jon, 2026-12-10), as the desk keeps its keys ----
      FloorRail {
        id: patrol
        visible: board.loaded
        width: parent.width
        moving: Qt.styleHints.accessibility.motionPreference !== 1 && visible && board.motionActive
        heads: board.active ? (board.view.rail ?? ({ move: [], walk: [], rest: [] })) : ({ move: [], walk: [], rest: [] })
        onPicked: head => board.pickHead(head)
      }
  }

  // Its cards go to their new places rather than being there (Settle.qml), within one lens.
  readonly property Settle settle: Settle { column: activityColumn; reach: flick.height; active: board.activityActive && flick.visible; page: board.activityActive && board.query === "" ? "activity" : "" }
  onViewChanged: settle.changed()
  onOpenSectionsChanged: settle.changed()
  // Who starts to want the user comes down from the patrol row to its card, and puts its badge up there; then it climbs back to its
  // place in the row. A card out of sight gets nobody, and the row shows it as it does.
  Connections {
    target: settle
    function onLanded(item) { if (item.figure) board.comeDown(item); }
  }
  // Who is on the way, and each one's card, which is made anew with every board.
  property var coming: ({})
  property var needCards: ({})
  function came(figure) { const c = Object.assign({}, coming); delete c[figure]; coming = c; patrol.home(figure); }
  function comeDown(card) {
    const spot = card.clankerSpot, to = spot.mapToItem(board, 0, 0), view = flick.mapToItem(board, 0, 0);
    if (to.y < view.y || to.y + spot.height > view.y + flick.height) return;
    if (coming[card.figure]) return;
    const at = patrol.lend(card.figure);
    if (!at) return;
    const from = patrol.mapToItem(board, at.x, at.y);
    coming = Object.assign({}, coming, { [card.figure]: true });
    messenger.createObject(board, { figure: card.figure, harness: card.need.harness, from: from, facing: at.facing });
  }
  Component {
    id: messenger
    Clanker {
      id: flyer
      required property string figure
      required property point from
      property real t: 0
      z: 4
      mood: t > 0.01 ? "alert" : "work"
      size: 40 - 6 * t
      // To where its card is now, which may still be settling.
      property point last: from
      readonly property point to: { t; const spot = board.needCards[figure]?.clankerSpot; return spot ? spot.mapToItem(board, 0, 0) : last; }
      onToChanged: last = to
      x: from.x + (to.x - from.x) * t
      y: from.y + (to.y - from.y) * t - 26 * Math.sin(Math.PI * t) * (1 - t)
      rotation: 9 * Math.sin(Math.PI * t) * (to.x < from.x ? -1 : 1)
      function land() { board.came(figure); destroy(); }
      Component.onCompleted: falls.start()
      SequentialAnimation {
        id: falls
        PauseAnimation { duration: 60 }
        NumberAnimation { target: flyer; property: "t"; from: 0.02; to: 1; duration: 860; easing.type: Easing.InOutCubic }
        ScriptAction { script: flyer.land() }
      }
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
    ScrollBar.vertical: ScrubBar {}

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
          model: board.active && board.query !== "" ? [["sessions", "TERMINALS"], ["clankers", "CLANKERS"], ["hosts", "HOSTS"], ["tasks", "TODAY'S TASKS"]]
            .map(g => ({ name: g[1], rows: board.found.filter(r => r.group === g[0]) })).filter(g => g.rows.length > 0) : []
          delegate: Column {
            id: foundGroup
            required property var modelData
            width: column.width
            spacing: 10
            SectionRule { width: parent.width; text: foundGroup.modelData.name + " · " + foundGroup.modelData.rows.length }
            Pad {
              Repeater {
                model: foundGroup.modelData.rows
                delegate: PadRow {
                  id: foundRow
                  workspace: board.workspace; task: modelData.task ?? ""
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
        visible: board.query === "" && board.mode === "capacity" && board.loaded && (board.view.hosts ?? []).length === 0
        width: parent.width
        role: "lettering"
        text: "No hosts reported yet."
        color: Theme.muted
      }
      CrewView {
        visible: board.query === "" && (board.mode === "clankers" || board.mode === "capacity")
        width: parent.width
        lens: board.mode === "capacity" ? "capacity" : "clankers"
        view: board.crewActive ? (board.view.crew ?? ({ title: "", hosts: [], accounts: [], clankers: [] })) : ({ title: "", hosts: [], accounts: [], clankers: [] })
        selected: board.keyboardFocused && !board.sheetOpen ? board.activeItemKey : ""
        onReached: item => board.ensureVisible(item)
        onHost: name => board.hostKey = name
        onClanker: slug => { board.clankerNew = false; board.clankerSlug = slug; }
        onBuild: board.buildClanker()
        onClone: slug => board.cloneClanker(slug)
        onAccount: (harness, a) => board.pickAccount(harness, a)
      }

      // ---- ACTIVITY ----
      Column {
        id: activityColumn
        visible: board.query === "" && board.mode === "activity"
        width: parent.width
        spacing: 10

        SectionRule {
          id: needsRule
          settleKey: "sec:needs"
          text: "NEEDS YOU · " + board.view.needs.length
          alert: true
          collapsible: true
          expanded: board.sectionOpen("needs")
          visible: board.view.needs.length > 0
          selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "sec:needs"
          onSelectedChanged: if (selected) board.ensureVisible(needsRule)
          onClicked: board.toggleSection("needs")
        }
        Repeater {
          model: board.activityActive && board.sectionOpen("needs") ? board.view.needs : []
          delegate: NeedCard {
            id: needCard
            settleKey: "need:" + modelData.key
            required property var modelData
            required property int index
            need: modelData
            selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "need:" + index
            onSelectedChanged: if (selected) board.ensureVisible(needCard)
            width: column.width
          }
        }
        Dozing { visible: board.loaded && board.view.needs.length === 0; topPadding: 10; text: "Nothing needs you." }

        // What the user put off: each comes back to needs you at its time, or sooner with a new report or question.
        SectionRule {
          id: snoozedRule
          settleKey: "sec:snoozed"
          visible: (board.view.snoozed ?? []).length > 0
          collapsible: true
          expanded: board.sectionOpen("snoozed")
          selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "sec:snoozed"
          onSelectedChanged: if (selected) board.ensureVisible(snoozedRule)
          text: "SNOOZED · " + (board.view.snoozed ?? []).length
          onClicked: board.toggleSection("snoozed")
        }
        Pad {
          settleKey: "pad:snoozed"
          visible: board.sectionOpen("snoozed") && (board.view.snoozed ?? []).length > 0
          Repeater {
            model: board.activityActive && board.sectionOpen("snoozed") ? (board.view.snoozed ?? []) : []
            delegate: PadRow {
              id: snoozedRow
              settleKey: String(modelData.key ?? modelData.task)
              workspace: board.workspace; task: modelData.task ?? ""
              required property var modelData
              required property int index
              first: index === 0
              selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "snz:" + index
              onSelectedChanged: if (selected) board.ensureVisible(snoozedRow)
              title: modelData.title; stamp: modelData.state; meta: modelData.meta; harness: modelData.harness; artSize: 24
              action: board.canSnooze ? "Wake" : ""
              onActionClicked: board.snooze(modelData.task, "none")
              onClicked: board.show(modelData.task, modelData.link ?? "")
            }
          }
        }

        SectionRule {
          id: workingRule
          settleKey: "sec:working"
          text: "AT WORK · " + board.view.working.length
          collapsible: true
          expanded: board.sectionOpen("working")
          visible: board.view.working.length > 0
          selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "sec:working"
          onSelectedChanged: if (selected) board.ensureVisible(workingRule)
          onClicked: board.toggleSection("working")
        }
        Repeater {
          model: board.activityActive && board.sectionOpen("working") ? board.view.working : []
          delegate: WorkTile {
            id: workTile
            settleKey: "work:" + modelData.key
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
          settleKey: "sec:idle"
          visible: board.view.idle.length > 0
          collapsible: true
          expanded: board.sectionOpen("idle")
          selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "sec:idle"
          onSelectedChanged: if (selected) board.ensureVisible(idleRule)
          text: "RESTING · " + board.view.idle.length
          onClicked: board.toggleSection("idle")
        }
        Pad {
          settleKey: "pad:idle"
          visible: board.sectionOpen("idle") && board.view.idle.length > 0
          Repeater {
            model: board.activityActive && board.sectionOpen("idle") ? board.view.idle : []
            delegate: PadRow {
              id: idleRow
              settleKey: String(modelData.key ?? modelData.task)
              workspace: board.workspace; task: modelData.task ?? ""
              required property var modelData
              required property int index
              first: index === 0
              selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "idle:" + index
              onSelectedChanged: if (selected) board.ensureVisible(idleRow)
              title: modelData.title; meta: modelData.where + " · " + (modelData.waits ?? modelData.status); harness: modelData.harness; artSize: 24
              action: board.canSettle && modelData.settles ? "Settle" : ""
              onActionClicked: board.settle(modelData.host, modelData.terminal)
              opens: (modelData.link ?? "") !== "" || (modelData.task ?? "") !== ""
              onClicked: board.show(modelData.task ?? "", modelData.link ?? "")
            }
          }
        }

        SectionRule {
          id: recentRule
          settleKey: "sec:recent"
          text: "LAST 24 HOURS · " + board.view.recent.length
          collapsible: true
          expanded: board.sectionOpen("recent")
          visible: board.view.recent.length > 0
          selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "sec:recent"
          onSelectedChanged: if (selected) board.ensureVisible(recentRule)
          onClicked: board.toggleSection("recent")
        }
        Pad {
          settleKey: "pad:recent"
          visible: board.sectionOpen("recent") && board.view.recent.length > 0
          Repeater {
            model: board.activityActive && board.sectionOpen("recent") ? board.view.recent.slice(0, 6) : []
            delegate: PadRow {
              id: recRow
              settleKey: String(modelData.key ?? modelData.task)
              workspace: board.workspace; task: modelData.task ?? ""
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
          settleKey: "sec:reviewing"
          text: "IN AGENT REVIEW · " + board.view.reviewing.length
          collapsible: true
          expanded: board.sectionOpen("reviewing")
          visible: board.view.reviewing.length > 0
          selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "sec:reviewing"
          onSelectedChanged: if (selected) board.ensureVisible(reviewingRule)
          onClicked: board.toggleSection("reviewing")
        }
        Pad {
          settleKey: "pad:reviewing"
          visible: board.sectionOpen("reviewing") && board.view.reviewing.length > 0
          Repeater {
            model: board.activityActive && board.sectionOpen("reviewing") ? board.view.reviewing : []
            delegate: PadRow {
              id: revRow
              settleKey: String(modelData.key ?? modelData.task)
              workspace: board.workspace; task: modelData.task ?? ""
              required property var modelData
              required property int index
              first: index === 0
              selected: board.keyboardFocused && !board.sheetOpen && board.activeItemKey === "rev:" + index
              onSelectedChanged: if (selected) board.ensureVisible(revRow)
              title: modelData.title; meta: modelData.who; stamp: "LOOK"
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
    placeholder: "find a terminal, clanker or host…"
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

  // A card for what needs the user: its kind on the band, the clanker and title, its last word, and where it opens.
  component NeedCard: Item {
    id: card
    property string settleKey: ""
    property var settling: null
    readonly property bool settleLands: true
    property var need
    // Its clanker in the patrol row (board.mjs rail), which may be on its way here.
    readonly property string figure: need ? (need.task ? "task|" + need.task : "session|" + String(need.key).replace(/^blocked\|/, "")) : ""
    readonly property Item clankerSpot: face
    readonly property bool awaits: board.coming[figure] === true
    Component.onCompleted: board.needCards[figure] = card
    Component.onDestruction: if (board.needCards[figure] === card) delete board.needCards[figure]
    property bool selected: false
    // Choosing when a snooze ends: the choices stand in for the card's buttons until one is picked or cancelled.
    property bool choosing: false
    readonly property bool snoozes: board.canSnooze && card.need.kind !== "blocked" && (card.need.task ?? "") !== ""
    readonly property bool urgent: need.level === 1
    // The choices' delegate cannot see the board's id (Jon, 2026-12-19: a choice did nothing), so it asks the card.
    function snoozeUntil(until) { card.choosing = false; board.snooze(card.need.task, until); }
    height: inner.implicitHeight
    Inked { anchors.fill: parent; edge: card.selected ? Theme.here : card.urgent ? Theme.tone("TODO") : card.need.kind === "asks" ? Theme.accent : Theme.edge; lift: 3; lineWidth: card.selected || card.urgent ? 2.5 : 2 }
    Rectangle { anchors.fill: parent; anchors.margins: 2; radius: 4; visible: card.selected || hover.containsMouse; color: card.selected ? Qt.alpha(Theme.here, 0.1) : Qt.alpha(Theme.surfaceInk, 0.04) }
    // The card opens the task's page; its button opens Herdr or Emacs straight away.
    TaskHit { id: hover; workspace: board.workspace; task: card.need.task ?? ""; onClicked: board.show(card.need.task ?? "", "") }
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
          id: face
          size: 34
          harness: card.need.harness
          mood: "alert"
          opacity: card.awaits ? 0 : 1
          mark: card.awaits ? "" : card.need.kind === "blocked" ? "!" : card.need.kind === "asks" ? "?" : ""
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
      // Snoozing: when it comes back, as a list (SnoozeList.qml), then Cancel.
      Column {
        visible: card.choosing
        x: 10
        width: parent.width - 20
        spacing: 4
        Words { role: "label"; text: Theme.consoleStyle ? "snooze until:" : "SNOOZE UNTIL"; color: Theme.surfaceMuted }
        SnoozeList {
          width: parent.width
          choices: card.choosing ? Board.snoozeChoices(Date.now()) : []
          ink: Theme.surfaceInk; muted: Theme.surfaceMuted
          onPicked: until => card.snoozeUntil(until)
        }
        PressTab { anchors.right: parent.right; text: "Cancel"; kind: "secondary"; small: true; onClicked: card.choosing = false }
      }
      Item {
        visible: !card.choosing && ((card.need.link ?? "") !== "" || answering || card.snoozes)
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
          visible: card.snoozes && !parent.answering
          text: "Snooze"
          kind: "secondary"
          small: true
          onClicked: card.choosing = true
        }
        PressTab {
          id: action
          readonly property bool session: String(card.need.link ?? "").startsWith("herdr:")
          anchors.right: parent.right
          visible: (card.need.link ?? "") !== ""
          text: card.need.action ?? ""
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
    property string settleKey: ""
    property var settling: null
    readonly property bool settleLands: true
    readonly property string settleState: work.state ?? ""
    property var work
    property bool selected: false
    height: tileBody.implicitHeight
    Inked { anchors.fill: parent; edge: tile.selected ? Theme.here : Theme.edge; lift: 3; lineWidth: tile.selected ? 2.5 : 2 }
    Rectangle { anchors.fill: parent; anchors.margins: 2; radius: 4; visible: tile.selected || tileHover.containsMouse; color: tile.selected ? Qt.alpha(Theme.here, 0.1) : Qt.alpha(Theme.surfaceInk, 0.04) }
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
        Words { anchors.right: parent.right; anchors.verticalCenter: whoRow.verticalCenter; role: "number"; text: (Theme.consoleStyle ? "" : "● ") + tile.work.age; color: Theme.tone("WORK"); visible: tile.work.age !== "" }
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
        color: Theme.consoleStyle ? Qt.alpha(Theme.surfaceInk, 0.06) : Theme.neon ? "#0e0b18" : "#1b1a1f"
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
              color: Theme.consoleStyle ? Theme.surfaceMuted : "#c9c3da"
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
        Words { anchors.right: parent.right; anchors.rightMargin: 12; anchors.verticalCenter: parent.verticalCenter; role: "label"; text: "task ›"; color: Theme.link }
        TaskHit { id: stripHover; workspace: board.workspace; task: tile.work.task ?? ""; onClicked: board.show(tile.work.task, "") }
      }
      Item { visible: tile.work.task === ""; width: 1; height: 4 }
    }
  }
}
