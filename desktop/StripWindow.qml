// The strip in an ordinary window, for the launcher: the same conversation and panels as the desktop client, with a row of
// toggles for this device's state (nothing written to config). Narrowed below 480 px it shows the strip's stacked
// layout, the phone's. Wide enough (board.mjs boardLayout, about 1300 px), the agents take the left margin and the
// projects the right; narrower, tabs switch between the strip and either board. Ctrl+N and Ctrl+P page, Ctrl+R
// refreshes, Ctrl+W closes. See "The windowed strip" and "Agents and projects" in docs/interfaces.org.
import QtQuick
import QtQuick.Dialogs
import QtQuick.Controls
import Quickshell
import "board.mjs" as Board
import "hints.mjs" as Hints
import "keys.mjs" as KeyNav
import "history.mjs" as Hist
import "files.mjs" as Files
import "terminal.mjs" as Terms

FloatingWindow {
  id: win

  required property var shell

  title: "June"
  implicitWidth: 620
  implicitHeight: 880
  minimumSize: Qt.size(340, 480)
  color: Theme.paper
  visible: shell.windowShown
  onVisibleChanged: {
    if (visible) {
      win.talk.landOnNewest();
      shell.wantBoards();
      if (KeyNav.initialNormalMode({ tab: win.tab, narrow: !win.layout.columns, past: shell.past !== null })) enterNormal();
      else enterInsert();
    } else shell.windowShown = false;
  }

  readonly property var layout: Board.boardLayout(width)
  // What shows the conversation: the comic, or the living comic while this device has it on.
  readonly property var talk: shell.livingShown ? living : strip
  readonly property var belowTalk: searchBar ? juneField.top : pendingList.visible ? pendingList.top : composer.top
  // The bottom bar talks to June wherever she is read, and searches only when asked to: its magnifier, a swipe on it, / or
  // d (Jon, 2026-12-30). The lens at the top is no part of it.
  property bool seeking: false
  readonly property bool searchBar: seeking && !onAir && masthead.daysShown
  // Radio June's list keeps the compose bar and her rail: the days and the search are of her chat (Jon, 2026-12-30).
  readonly property bool onAir: shell.livingShown && living.air !== null
  onOnAirChanged: if (onAir) putAwayFind()
  // True only while this window is both shown and the compositor's active window (Window.active can stay true while hidden).
  readonly property bool focused: visible && column.Window.active
  // Modal keyboard state: INSERT (typing in composer) ↔ NORMAL (hjkl/np/Z/[/]/SPC/?).
  property bool normalMode: false
  property string focusColumn: "chat"
  // Wide, the three heads take the tallest one's height, so the rails under them start, and their rules run, on one
  // line (Jon, 2026-12-10).
  readonly property real headBand: layout.columns ? Math.max(wideAgents.headNatural, masthead.implicitHeight, wideProjects.headNatural) : 0
  property bool leader: false
  property bool helpOpen: false
  property var hints: []
  property string hintTyped: ""
  readonly property string activeColumn: win.layout.columns ? focusColumn : win.tab

  function clearHints() { hints = []; hintTyped = ""; }
  // A terminal put away (q, ✕, a tab) takes the keyboard with it as it hides: back to the mode on show, or
  // nothing has it and neither NORMAL's keys nor typing work.
  function keysBack() {
    if (!win.visible) return;
    if (win.normalMode) normalCatcher.forceActiveFocus();
    else if (win.searchBar) win.enterNormal();
    else composer.focusInput();
  }
  // June's search field in the compose bar's place, with the keys (Masthead findWanted), and away with its words and what it
  // kept the list to (findDone).
  function openJuneFind() { seeking = true; carried = false; Qt.callLater(() => juneField.focusField()); }
  // Over what is on show, June live or the list: the month does not come up over it until the field is pressed.
  property bool carried: false
  function seek() { seeking = true; carried = true; Qt.callLater(() => juneField.focusField()); }
  function putAwayFind() {
    // A hit on its way drops the filter as it lands.
    if (!hitOpening && living.filter !== "") living.sift(living.filter);
    hitOpening = false; seeking = false; juneField.text = ""; juneFind.filter = ""; juneField.letGo();
  }
  // A hit chosen, its moment on the way (JuneFind onChooseHit).
  property bool hitOpening: false
  Connections { target: win.shell; function onLanded(panel) { if (win.hitOpening) win.putAwayFind(); } }
  // The living comic went from June live to what was said, or back. The bar at the bottom, and the keys in it, stay.
  Connections {
    target: living
    function onReadingChanged() { if (win.visible && win.shell.livingShown && !living.reading) masthead.daysLens = false; }
  }
  // A message marked to be answered is answered in the compose bar.
  Connections {
    target: win.shell
    function onFlagged() { win.seeking = false; if (win.visible && !win.normalMode) Qt.callLater(() => composer.focusInput()); }
  }
  Connections {
    target: masthead
    function onOnDaysChanged() { if (win.shell.livingShown && win.shell.past === null && masthead.onDays) living.readBack(); }
    function onSaveReading() { if (win.shell.livingShown) living.saveReading(); }
    function onResumeReading() { if (win.shell.livingShown) living.resumeReading(); }
    function onLiveWanted() { if (living.reading) living.landOnNewest(); }
  }
  // The floor's find or the desk's find or capture field, from NORMAL (i, a or /); NORMAL's keys come back when it
  // lets go (findDone).
  function focusFind(column) {
    findFromNormal = true;
    normalMode = false;
    leader = false;
    helpOpen = false;
    clearHints();
    (column === "agents" ? activeAgentsBoard() : activeProjectsBoard()).focusFind();
  }
  // The desk's find field let go: back to NORMAL when NORMAL took it there, else to whatever had the keys.
  property bool findFromNormal: false
  function findDone() {
    if (findFromNormal) { findFromNormal = false; enterNormal(); }
    else keysBack();
  }
  // Her page takes the keys while it is up (JuneSheet handleKey).
  Connections {
    target: win.shell
    // Again once the click that opened it has finished, in case it left the compose bar with the keys.
    function onPageOpenChanged() { if (win.shell.pageOpen && win.visible) { win.enterNormal(); Qt.callLater(() => { if (win.shell.pageOpen) win.enterNormal(); }); } }
  }
  function enterNormal() {
    normalMode = true;
    leader = false;
    clearHints();
    composer.blurInput();
    normalCatcher.forceActiveFocus();
  }
  function enterInsert() {
    // Typing is talking to her, beside whatever is being read (Jon, 2026-12-30).
    win.putAwayFind();
    if (!win.layout.columns && win.tab !== "chat") win.shell.windowTab = "chat";
    normalMode = false;
    leader = false;
    helpOpen = false;
    clearHints();
    focusColumn = "chat";
    composer.focusInput();
  }
  /** From a window of its own (shell.qml dockFrame): a task on the open page, a file in the gallery, and a session's unsent words. */
  function comeBack(key, item, view, trail, place) {
    if (preview.open) preview.close();
    if (item) { showMedia(item); return; }
    windowTasks.restore(key, view, trail, place?.source);
    windowTasks.current?.page?.rereadDraft?.();
  }
  /** Before its session shows on the terminal page. */
  function takeDraft(key, words) { windowTerminal.takeDraft(key, words); }
  function focusComposer(flash) {
    enterInsert();
    if (flash) composer.flash();
  }
  // In a narrow window, which of chat and the two boards shows (the shell keeps it, for `june-desktop tab`).
  readonly property string tab: shell.windowTab
  // In a narrow window the pages lie side by side as on the phone: the one left goes out as the next comes in.
  property string tabWas: shell.windowTab
  property string leaving: ""
  property real slid: 1
  readonly property bool motion: Qt.styleHints.accessibility.motionPreference !== 1
  readonly property var pageOrder: ["agents", "chat", "projects"]
  readonly property int slideWay: pageOrder.indexOf(tab) > pageOrder.indexOf(leaving) ? 1 : -1
  function slidePage() {
    const was = tabWas;
    tabWas = tab;
    if (layout.columns || !visible || !motion || overBoards || was === tab) { pageSlides.stop(); leaving = ""; slid = 1; return; }
    leaving = was; slid = 0;
    pageSlides.restart();
  }
  NumberAnimation { id: pageSlides; target: win; property: "slid"; from: 0; to: 1; duration: 240; easing.type: Easing.OutCubic; onFinished: win.leaving = "" }
  function pageUp(name) { return tab === name || leaving === name; }
  function pageX(name) { return layout.columns || leaving === "" ? 0 : Math.round(column.width * (name === tab ? slideWay * (1 - slid) : -slideWay * slid)); }
  // The open page comes over them from the right, its side of the bar, and goes back there; one a row grows into does not.
  property real openOut: shell.windowTasksOpen ? 0 : 1
  Behavior on openOut { enabled: !win.layout.columns && win.visible && win.motion && !windowTasks.growing; NumberAnimation { duration: 240; easing.type: Easing.OutCubic } }
  onClosed: shell.windowShown = false
  onTabChanged: {
    slidePage();
    if (!win.layout.columns && win.tab !== "chat") enterNormal();
    else if (win.visible && !win.normalMode && !win.searchBar) composer.focusInput();
  }

  Item {
    id: normalCatcher
    Keys.onReleased: event => { if (event.key === Qt.Key_Space && !event.isAutoRepeat) windowTasks.endPeek(); }
    focus: win.normalMode
    Keys.onPressed: event => { if (win.normalMode) win.handleNormalKey(event); }
  }
  function pointColumn(name, moving, at) {
    if (moving && !win.followMouse) return;
    if (moving && win.focusColumn !== name) enterNormal();
    if (win.focusColumn === name) return;
    win.focusColumn = name;
    if (moving) windowHistory.followFocus();
  }
  function activeAgentsBoard() { return win.layout.columns ? wideAgents : narrowAgents; }
  function activeProjectsBoard() { return win.layout.columns ? wideProjects : narrowProjects; }
  function activateFocusedPanel() {
    const p = win.talk.focusedPanel();
    if (!p) return;
    const acts = KeyNav.panelActions(p, win.shell.attached);
    if (acts.length === 0) return;
    const first = acts[0];
    if (first.kind === "artifact" || first.kind === "file") preview.show(first.item);
    else if (first.kind === "link") win.shell.openLink(first.url, true);
  }
  function activateHint(h) {
    if (!h) return;
    if (h.kind === "artifact" || h.kind === "file") preview.show(h.item);
    else if (h.kind === "link" && h.url) win.shell.openLink(h.url, true);
    else if (h.kind === "toggleTool" && typeof h.toggle === "function") h.toggle();
    else if (h.kind === "press") h.press();
  }
  // m: a letter on everything a click works in the column that has the keys (hints.mjs), or on June's, her strip's own
  // links, files and tools with what is around it.
  function showHints() {
    const to = win.contentItem;
    const board = win.activeColumn === "agents" ? activeAgentsBoard() : win.activeColumn === "projects" ? activeProjectsBoard() : null;
    const found = windowTasks.up ? Hints.clickables(windowTasks, to) : board ? Hints.clickables(board, to) : (win.talk.visible && !win.shell.pageOpen ? win.talk.collectVisibleHints(to) : []).concat(Hints.clickables(column, to, strip));
    if (found.length === 0) { win.shell.say("nothing to click in view"); return; }
    const codes = KeyNav.hintLabels(found.length);
    found.forEach((h, i) => { h.code = codes[i]; });
    win.hints = found; win.hintTyped = "";
  }
  // B and F: the list of places that way.
  function historyMenu(delta) {
    if ((delta < 0 ? windowHistory.backMenu : windowHistory.forwardMenu).length === 0) { win.shell.say(delta < 0 ? "nowhere to go back to" : "nowhere to go forward to"); return; }
    const bar = win.layout.columns ? wideNav : tabBar;
    bar.openHistory(delta, bar);
  }
  function handleNormalKey(event) {
    if (event.key === Qt.Key_Space && (event.modifiers & Qt.ShiftModifier) && !preview.open) {
      if (!event.isAutoRepeat && !windowTasks.up) windowTasks.previewRow(win.activeColumn === "agents" ? activeAgentsBoard() : win.activeColumn === "projects" ? activeProjectsBoard() : null);
      event.accepted = true;
      return;
    }
    const ev = win.shell.keyEv(event);
    if (win.hints.length > 0) {
      event.accepted = true;
      const r = KeyNav.typeHint(win.hints, win.hintTyped, ev);
      if (!r.done) { win.hintTyped = r.typed; return; }
      win.clearHints();
      win.activateHint(r.hint);
      return;
    }
    if (!win.helpOpen && !win.leader && !preview.open && !windowTasks.up) {
      if (juneSheet.handleKey(ev)) { event.accepted = true; return; }
      if (win.activeColumn === "agents") {
        const ab = activeAgentsBoard();
        if (ab.sheetOpen && ab.handleSheetKey(ev)) { event.accepted = true; return; }
        if (!ab.sheetOpen && ab.handleBoardKey(ev)) { event.accepted = true; return; }
      } else if (win.activeColumn === "projects") {
        const pb = activeProjectsBoard();
        if (pb.sheetOpen && pb.handleSheetKey(ev)) { event.accepted = true; return; }
        if (!pb.sheetOpen && pb.handleBoardKey(ev)) { event.accepted = true; return; }
      }
    }
    if (preview.open && !win.helpOpen && preview.playKey(ev)) { event.accepted = true; return; }
    const res = KeyNav.dispatchNormalKey(ev, {
      surface: "window",
      column: win.activeColumn,
      leader: win.leader,
      helpOpen: win.helpOpen,
      previewOpen: preview.open,
      previewZoomed: preview.zoom > 1,
    });
    if (!res) return;
    event.accepted = true;
    if (res.action === "noop") return;
    if (res.action === "closeHelp") { win.helpOpen = false; return; }
    if (res.action === "toggleHelp") { win.helpOpen = !win.helpOpen; win.leader = false; return; }
    if (res.action === "openHelp") { win.helpOpen = true; win.leader = false; return; }
    if (res.action === "openLeader") { win.leader = true; return; }
    if (res.action === "cancelLeader") { win.leader = false; return; }
    win.leader = false;
    if (preview.run(res)) return;
    // On the open page, only what is not a board's.
    if (windowTasks.up) {
      if (res.action === "escape" || res.action === "quit") { windowTasks.leave(); return; }
      if (res.action === "search") { windowTasks.startFind(); return; }
      if (res.action === "moveColumn") { win.moveFrom("open", res.delta); return; }
      if (res.action === "setColumn") { win.showPage(res.column); return; }
      if (["enterInsert", "lens", "flag", "jumpHeading", "tradeSize", "toggleBottomTop", "step", "page", "copy", "activate", "fold", "cycleFold", "cycleAll", "calendar", "stepDay", "today"].includes(res.action)) return;
    }
    // Insert mode goes to the column's own field: the desk's find or capture, else the compose bar.
    if (res.action === "enterInsert") { if (win.activeColumn === "projects" || win.activeColumn === "agents") win.focusFind(win.activeColumn); else win.enterInsert(); return; }
    // June's search handed the keys to its hits (JuneFind toList): j and k walk them, Return opens, Esc puts it away.
    if (win.activeColumn === "chat" && juneFind.visible && juneFind.searching) {
      if (res.action === "step") { juneFind.stepHit(res.delta); return; }
      if (res.action === "page") { juneFind.stepHit(res.delta * 5); return; }
      if (res.action === "activate") { juneFind.openSelected(); return; }
      if (res.action === "escape") { win.putAwayFind(); return; }
    }
    if (res.action === "escape" || res.action === "quit") {
      if (preview.open) { preview.close(); return; }
      if (win.activeColumn === "agents" && activeAgentsBoard().dismissSheet()) return;
      if (win.activeColumn === "agents" && activeAgentsBoard().clearFind()) return;
      if (win.activeColumn === "projects" && activeProjectsBoard().dismissSheet()) return;
      if (win.activeColumn === "projects" && activeProjectsBoard().clearFind()) return;
      if (!win.dismissHoveredSheet() && win.activeColumn === "chat") win.putAwayFind();
      return;
    }
    if (res.action === "moveColumn") {
      win.moveFrom(win.activeColumn, res.delta);
      return;
    }
    if (res.action === "setColumn") {
      if (win.layout.columns) win.focusColumn = res.column; else win.shell.windowTab = res.column;
      return;
    }
    if (res.action === "lens") {
      if (win.activeColumn === "agents") activeAgentsBoard().cycleSection(res.delta);
      else if (win.activeColumn === "projects") activeProjectsBoard().cycleSection(res.delta);
      else masthead.cycleSection(res.delta);
      return;
    }
    if (res.action === "flag") { if (win.shell.livingShown) living.flagSpot(); return; }
    if (res.action === "jumpHeading") {
      if (win.activeColumn === "agents") activeAgentsBoard().stepSection(res.delta);
      else if (win.activeColumn === "projects") activeProjectsBoard().stepSection(res.delta);
      else win.talk.stepExchange(res.delta);
      return;
    }
    if (res.action === "tradeSize") { const open = !(win.shell.pageOpen && win.shell.pageTab === "settings"); win.shell.pageTab = "settings"; win.shell.pageOpen = open; return; }
    if (res.action === "toggleBottomTop") {
      if (win.activeColumn === "chat") win.talk.toggleBottomTop();
      else if (win.activeColumn === "agents") activeAgentsBoard().toggleBottomTop();
      else activeProjectsBoard().toggleBottomTop();
      return;
    }
    if (res.action === "step") {
      if (win.activeColumn === "chat") win.talk.stepPanel(res.delta);
      else if (win.activeColumn === "agents") activeAgentsBoard().stepRow(res.delta);
      else activeProjectsBoard().stepRow(res.delta);
      return;
    }
    if (res.action === "page") {
      if (win.activeColumn === "chat") win.talk.page(res.delta);
      else if (win.activeColumn === "agents") activeAgentsBoard().pageRows(res.delta);
      else activeProjectsBoard().pageRows(res.delta);
      return;
    }
    if (res.action === "copy") {
      const txt = KeyNav.panelCopyText(win.talk.focusedPanel());
      if (txt !== "") { Quickshell.clipboardText = txt; win.shell.say("copied"); }
      return;
    }
    if (res.action === "activate") {
      if (win.activeColumn === "chat") activateFocusedPanel();
      else if (win.activeColumn === "agents") activeAgentsBoard().activateCurrent();
      else activeProjectsBoard().activateCurrent();
      return;
    }
    if (res.action === "fold") {
      if (win.activeColumn === "chat") win.talk.toggleFocusedTools();
      else if (win.activeColumn === "agents") activeAgentsBoard().foldCurrent();
      else if (win.activeColumn === "projects") activeProjectsBoard().foldCurrent();
      return;
    }
    if (res.action === "cycleFold" || res.action === "cycleAll") {
      const all = res.action === "cycleAll";
      if (win.activeColumn === "chat") win.talk.toggleFocusedTools();
      else if (win.activeColumn === "agents") activeAgentsBoard().cycleFold(all);
      else if (win.activeColumn === "projects") activeProjectsBoard().cycleFold(all);
      return;
    }
    if (res.action === "history") { if (res.delta < 0) windowHistory.back(); else windowHistory.forward(); return; }
    if (res.action === "hint") { win.showHints(); return; }
    if (res.action === "historyMenu") { win.historyMenu(res.delta); return; }
    if (res.action === "helpScroll") { keyOverlay.scrollHelp(res.delta); return; }
    // On the desk, / goes to its find field too.
    if (res.action === "search" && (win.activeColumn === "projects" || win.activeColumn === "agents")) { win.focusFind(win.activeColumn); return; }
    // Searching her chat from the radio's list goes to the chat; the radio goes on.
    if ((res.action === "search" || res.action === "calendar") && win.onAir) win.shell.radio.chat();
    // The search comes over what is on show, as from the compose bar; the month is in her days.
    if (res.action === "search") { win.seek(); return; }
    if (res.action === "calendar") { masthead.openBrowse(); return; }
    if (res.action === "stepDay") { masthead.stepDay(res.delta); return; }
    if (res.action === "today") { win.shell.backToToday(); return; }
    if (res.action === "undo") {
      if (win.shell.taskNotice?.undo && win.shell.taskNotice?.key) windowHistory.did(win.shell.editTask(win.shell.taskNotice.key, win.shell.taskNotice.undo));
      return;
    }
    if (res.action === "attach") {
      if (!(windowTasks.up && windowTasks.current?.page?.attachFiles?.())) windowPicker.open();
      return;
    }
    if (res.action === "swapRadio") win.focusColumn = "chat";
    win.shell.runLeaderCommand(res.action, res.app ?? "");
  }

  Shortcut { sequence: "Ctrl+N"; onActivated: win.talk.page(1) }
  Shortcut { sequence: "Ctrl+P"; onActivated: win.talk.page(-1) }
  Shortcut { sequence: "Ctrl+W"; enabled: preview.open || !windowTasks.up || !windowTasks.current; onActivated: if (preview.open) preview.close(); else win.shell.windowShown = false }
  Shortcut { sequence: "Ctrl+R"; onActivated: win.shell.refresh() }
  Shortcut { sequence: "Alt+1"; onActivated: win.pageKey(1) }
  // Floor, June and desk: a tab when narrow, the column's keys when wide (Jon, 2026-12-10: five pages either way).
  Shortcut { sequence: "Alt+2"; onActivated: win.pageKey(2) }
  Shortcut { sequence: "Alt+3"; onActivated: win.pageKey(3) }
  Shortcut { sequence: "Alt+4"; onActivated: win.pageKey(4) }
  // Alt+N, here or from inside the terminal or editor (their onPage): the terminal, floor, June, desk or open tasks.
  function pageKey(n) {
    if (n === 1) win.shell.openTerminal(true);
    else if (n === 5) win.shell.openTasks();
    else win.showPage(["agents", "chat", "projects"][n - 2]);
  }
  // × on a session or Emacs: the terminal page with nothing on show, which is its list.
  function putTerminalAway() { windowTerminal.showNone(); if (!win.shell.windowTerminalOpen) win.shell.openTerminal(true); }
  // h or l from COLUMN, or from the terminal's NORMAL (its onMove): the page beside it, as the navbar lays them out.
  function moveFrom(column, delta) {
    const ab = activeAgentsBoard();
    const pb = activeProjectsBoard();
    const dest = KeyNav.stepHorizontal({ column, agentSection: ab.mode, projectSection: pb.mode, delta });
    if (dest.column === column && dest.section === "") return;
    // Past the floor and the desk: the terminal and the open tasks.
    if (dest.column === "terminal" || dest.column === "open") { win.pageKey(dest.column === "terminal" ? 1 : 5); return; }
    const out = ["terminal", "editor", "open"].includes(column);
    if (out) win.showPage(dest.column);
    else if (win.layout.columns) win.focusColumn = dest.column; else win.shell.windowTab = dest.column;
    if (dest.section !== "") {
      if (dest.column === "agents") ab.setSection(dest.section);
      else if (dest.column === "projects") pb.setSection(dest.section);
    }
    if (out) win.enterNormal();
  }
  // Whether NAME's column has a sheet up: June's page or her calendar and search, or a board's sheet.
  function sheetOn(name) {
    if (name === "chat") return win.shell.pageOpen || masthead.browseOpen;
    return (name === "agents" ? activeAgentsBoard() : activeProjectsBoard()).sheetOpen;
  }
  // A page's icon pressed where that page already shows: a sheet up on it goes away, as June's list's chat puts her page
  // away (Jon, 2026-12-11: the click was otherwise pointless), then words being looked for; with neither, the page turns to
  // its next lens, round and round the way the phone's tabs do (Jon, 2027-01-01; Conversation.kt turnLens).
  function pageAgain(name) {
    if (name === "chat") {
      if (win.sheetOn("chat")) { masthead.closeBrowse(); win.shell.pageOpen = false; }
      else masthead.turnLens();
      return;
    }
    const board = name === "agents" ? activeAgentsBoard() : activeProjectsBoard();
    if (board.sheetOpen) { while (board.dismissSheet()) {} }
    else if (!board.clearFind()) board.turnLens();
  }
  // A lens from a navbar page's list (NavBar lenses): the page, and there that lens, June's search, her page or settings.
  function openLens(page, lens) {
    // Any choice but search puts the calendar and search away (Jon, 2026-12-11: it stayed open).
    if (lens !== "search") masthead.closeBrowse();
    if (page === "terminal") { if (lens === "editor") win.shell.openEditor(true); else win.shell.openTerminal(true); return; }
    win.showPage(page);
    if (page === "agents") activeAgentsBoard().setSection(lens);
    else if (page === "projects") activeProjectsBoard().setSection(lens);
    else if (lens === "chat") { win.shell.pageOpen = false; masthead.toChat(); }
    else if (lens === "search") { win.shell.pageOpen = false; masthead.openBrowse(); }
    else { win.shell.pageTab = lens === "settings" ? "settings" : "now"; win.shell.pageOpen = true; }
  }
  // The few sessions or tasks a held icon lists (NavBar rowsOf), and the one chosen.
  function rowsOf(page) { return page === "terminal" ? Terms.fewSessions(windowTerminal.agents, Date.now()) : page === "open" ? windowTasks.newest() : []; }
  function openRow(page, entry) {
    if (page === "open") windowTasks.pick(entry.card);
    else win.shell.visitSession(entry.agent.target.host, entry.agent.target.terminal, entry.agent.target.link, true);
  }
  // A project's own page, on the desk's projects lens.
  function openProject(file) {
    win.showPage("projects");
    activeProjectsBoard().showProject(file);
    win.enterNormal();
  }
  // The terminal's and the open page's icons: the page, or its list out and away when it shows already, as ≡ does.
  function launchPage(app) {
    if (app === "terminal" && (win.shell.windowTerminalOpen || win.shell.windowEditorOpen)) terminalList.flip();
    else if (app === "terminal") win.shell.openTerminal(true);
    else if (app === "open" && win.shell.windowTasksOpen) { if (windowTasks.current) windowTasks.flipList(); }
    else if (app === "open") win.shell.openTasks();
    else win.shell.openApp(app);
  }
  function showPage(name) {
    masthead.closeBrowse();
    win.shell.toBoards();
    if (win.layout.columns) win.focusColumn = name; else win.shell.windowTab = name;
  }
  // Where the window is, for back and forward (History.qml, history.mjs).
  readonly property var place: Hist.describe(Object.assign({
    page: win.shell.windowTerminalOpen ? "terminal" : win.shell.windowEditorOpen ? "editor" : win.shell.windowTasksOpen ? "open" : win.layout.columns ? "columns" : win.tab,
    focus: win.layout.columns ? win.focusColumn : "",
    day: win.shell.past?.date ?? "",
    juneSheet: win.shell.pageOpen ? (win.shell.pageTab === "settings" ? "settings" : "open") : "",
    june: masthead.chosen ? "days" : "",
    moment: win.shell.past && win.shell.past.at !== "" ? String(win.shell.past.at) : "",
    juneSearch: juneFind.searching ? "1" : "",
    juneQuery: juneFind.searching ? juneFind.query.trim() : "",
    juneFilter: juneFind.searching ? juneFind.filter : "",
    juneHit: juneFind.searching ? juneFind.currentHit : "",
    terminal: win.shell.windowTerminalOpen ? windowTerminal.targetKey : "",
    openTask: windowTasks.up ? windowTasks.current?.key ?? "" : "",
    // Side by side, neither half is a place of its own.
    openView: windowTasks.up && !windowTasks.current?.paired ? windowTasks.current?.view ?? "" : "",
    openDocs: windowTasks.up ? windowTasks.current?.trail ?? "" : "",
  }, living.place, Hist.boardsPlace(activeAgentsBoard(), activeProjectsBoard())), {
    openTask: windowTasks.up ? windowTasks.current?.taskTitle ?? "" : "",
    terminal: win.shell.windowTerminalOpen ? windowTerminal.label : "",
  })
  readonly property alias history: windowHistory
  History {
    id: windowHistory
    place: win.place
    layout: win.layout.columns ? "wide" : "narrow"
    onRestore: p => win.goTo(p)
    onRevert: (acts, again) => win.shell.revertActs(acts, again)
    changes: win.shell
  }
  function goTo(p) {
    if (p.page === "terminal") {
      win.shell.openTerminal(true);
      if (p.terminal) windowTerminal.showTarget(JSON.parse(p.terminal)); else windowTerminal.showNone();
    } else if (p.page === "editor") {
      if (win.shell.editorAsk) win.shell.showEditor(true); else win.shell.openEditor(true);
    } else if (p.page === "open") windowTasks.restore(p.openTask, p.openView, p.openDocs);
    else win.showPage(p.page === "columns" ? (p.focus || "chat") : p.page);
    if (p.juneSheet) win.shell.pageTab = p.juneSheet === "settings" ? "settings" : "now";
    win.shell.pageOpen = p.juneSheet === "open" || p.juneSheet === "settings";
    if (win.layout.columns && p.focus) win.focusColumn = p.focus;
    Hist.restoreBoards(activeAgentsBoard(), activeProjectsBoard(), p);
    // June's day, or the moment a search opened in it; then her lens and the search itself, with its words, day and hit.
    const at = win.shell.past && win.shell.past.at !== "" ? String(win.shell.past.at) : "";
    if (p.moment) { if (at !== p.moment) win.shell.openMoment(Number(p.moment)); }
    else if ((win.shell.past?.date ?? "") !== (p.day ?? "") || at !== "") { if (p.day) win.shell.openDay(p.day); else win.shell.backToToday(); }
    masthead.daysLens = p.june === "days";
    if (win.shell.livingShown) living.revisit(p);
    if (p.juneSearch && win.shell.livingShown) living.readBack();
    if (p.juneSearch) { win.seeking = true; juneField.text = p.juneQuery ?? ""; juneFind.restore(p.juneQuery ?? "", p.juneFilter ?? "", p.juneHit ?? ""); }
    if (!win.overBoards) win.keysBack();
  }
  // Back and forward, as a browser's; inside the terminal the program keeps Alt+← and Alt+→.
  // Alt+b and Alt+f as well, Emacs's back and forward (Jon, 2026-12-11); the terminal and editor take them from their
  // program (TerminalPane.appKey), and b and f do the same in NORMAL.
  Shortcut { sequences: ["Alt+Left", "Alt+B"]; onActivated: windowHistory.back() }
  Shortcut { sequences: ["Alt+Right", "Alt+F"]; onActivated: windowHistory.forward() }
  Shortcut { sequence: "Alt+5"; onActivated: win.pageKey(5) }
  // Alt+h, j, k and l: NORMAL's own keys from anywhere, a field being typed in too (Jon, 2026-12-11). The terminal and
  // editor take them from their program instead (TerminalPane.appKey), so these stand aside while either is on show.
  Shortcut { sequence: "Alt+H"; enabled: terminalList.finding || terminalList.atHome || (!win.shell.windowTerminalOpen && !win.shell.windowEditorOpen); onActivated: win.altNormal(Qt.Key_H, "h") }
  Shortcut { sequence: "Alt+J"; enabled: !win.shell.windowTerminalOpen && !win.shell.windowEditorOpen; onActivated: win.altNormal(Qt.Key_J, "j") }
  Shortcut { sequence: "Alt+K"; enabled: !win.shell.windowTerminalOpen && !win.shell.windowEditorOpen; onActivated: win.altNormal(Qt.Key_K, "k") }
  Shortcut { sequence: "Alt+L"; enabled: terminalList.finding || terminalList.atHome || (!win.shell.windowTerminalOpen && !win.shell.windowEditorOpen); onActivated: win.altNormal(Qt.Key_L, "l") }
  // A page lies over the boards: the terminal, June's Emacs or the open tasks.
  readonly property bool overBoards: win.shell.windowTerminalOpen || win.shell.windowEditorOpen || win.shell.windowTasksOpen
  // On the open page h and l are a task's halves first; with Alt they are always the pages, a reply being written or not.
  function altNormal(key, text) { if (terminalList.finding || terminalList.atHome) terminalList.page.move(text === "l" ? 1 : -1); else if (windowTasks.up && !preview.open) { if (text === "h" || text === "l") moveFrom("open", text === "l" ? 1 : -1); else windowTasks.press({ key: "", text }); } else win.handleNormalKey({ key, text, modifiers: 0, accepted: false }); }
  // Esc closes a preview first, then the sheet open on the board under the pointer; the window stays.
  function dismissHoveredSheet() {
    if (win.shell.pageOpen) { if (win.shell.identity.name !== "") win.shell.closeIdentity(); else win.shell.pageOpen = false; return true; }
    for (const b of [narrowAgents, narrowProjects, wideAgents, wideProjects])
      if (b.visible && b.hovered && b.dismissSheet()) return true;
    if (living.visible && win.activeColumn === "chat" && living.out()) return true;
    return false;
  }
  Connections {
    target: masthead
    function onBrowseOpenChanged() {
      // Once whatever put it away is done: from NORMAL, or with the search still up, NORMAL's keys; else the compose bar.
      // Its last word rubbed out puts nothing away.
      if (!masthead.browseOpen && win.visible) Qt.callLater(() => {
        if (juneField.focused) return;
        if (win.normalMode || win.searchBar) win.enterNormal();
        else composer.focusInput();
      });
    }
  }
  Shortcut {
    sequence: "Escape"
    // The terminal page has its own Esc; this one would hand the keys to the boards under it.
    enabled: !win.normalMode && !masthead.browseOpen && !windowTasks.hasKeys && !preview.pageKeys && (preview.open || !(win.shell.windowTerminalOpen || win.shell.windowEditorOpen))
    onActivated: {
      if (preview.open) preview.close();
      // Typing with her page up: Esc gives it the keys first; a second Esc puts it away.
      else if (win.shell.pageOpen) win.enterNormal();
      else if (juneField.focused) juneField.escaped();
      else if (!win.dismissHoveredSheet()) win.enterNormal();
    }
  }
  // An HTML file's page scrolls by its own page keys.
  Shortcut { sequences: preview.kind === "html" ? ["Right"] : ["Right", "PgDown"]; enabled: preview.paging || preview.stepping; onActivated: preview.next() }
  Shortcut { sequences: preview.kind === "html" ? ["Left"] : ["Left", "PgUp"]; enabled: preview.paging || preview.stepping; onActivated: preview.previous() }

  // A mouse's back and forward buttons, anywhere in the window; other buttons pass on.
  Item {
    anchors.fill: parent
    TapHandler {
      acceptedButtons: Qt.BackButton | Qt.ForwardButton
      onTapped: (point, button) => { if (button === Qt.BackButton) windowHistory.back(); else windowHistory.forward(); }
    }
  }

  // The column the strip lives in: the window's width, up to the desktop client's, centred on a wide window.
  Item {
    id: column
    anchors.top: parent.top
    anchors.bottom: parent.bottom
    anchors.bottomMargin: win.layout.columns ? wideNav.height + wideNav.anchors.bottomMargin : 0
    anchors.horizontalCenter: parent.horizontalCenter
    // The column pads its contents 16 px, so with the boards beside it, it is the strip plus that padding.
    width: win.layout.columns ? win.layout.strip + 32 : Math.min(parent.width, Theme.stripWidth)

    FocusTap { anchors.fill: parent; enabled: win.columnTaps; followMouse: win.followMouse; onTouched: (moving, at) => win.pointColumn("chat", moving, at) }
    Masthead {
      id: masthead
      band: win.headBand
      anchors.top: parent.top
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.leftMargin: 16
      anchors.topMargin: 16
      anchors.rightMargin: 16
      linked: win.shell.linked
      refusals: win.shell.refusals
      offline: win.shell.offlineLine
      host: win.shell.host
      presence: win.shell.presence.text
      you: win.shell.presence.you
      working: win.shell.view.state.running === true || win.shell.view.state.compacting === true
      pageOpen: win.shell.pageOpen
      onTogglePage: win.shell.pageOpen = !win.shell.pageOpen
      quiet: win.shell.quiet
      browser: win.shell
      reading: win.shell.livingShown && living.reading
      at: living.at
      radio: win.onAir
      radioAble: win.shell.radio.able && win.shell.livingShown
      radioPlays: win.shell.radio.s.on && !win.shell.radio.s.paused
      onRadioWanted: { win.shell.toStage(); win.shell.radio.watch(); }
      onRadioLeft: win.shell.radio.chat()
      showDays: win.layout.columns || win.tab === "chat"
      finding: juneFind.browsing && win.searchBar
      onFindWanted: win.openJuneFind()
      onFindDone: win.putAwayFind()
    }

    // Her rail, over the chat: now, promised, watching, next look; it opens her page.
    JuneRail {
      id: juneRail
      visible: win.shell.linked && (win.layout.columns || win.pageUp("chat")) && !masthead.dated
      anchors.top: masthead.bottom
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.leftMargin: 16 + win.pageX("chat")
      anchors.rightMargin: 16 - win.pageX("chat")
      anchors.topMargin: 6 + Math.max(0, win.headBand - masthead.height)
      view: win.shell.juneRail
      says: win.shell.livingShown
      onOpened: win.shell.pageOpen = !win.shell.pageOpen
    }

    // Her days lens's rail in its place: a week, the day on show marked.
    JuneDays {
      id: juneDays
      visible: masthead.dated && (win.layout.columns || win.pageUp("chat"))
      anchors.top: masthead.bottom
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.leftMargin: 16 + win.pageX("chat")
      anchors.rightMargin: 16 - win.pageX("chat")
      anchors.topMargin: 6 + Math.max(0, win.headBand - masthead.height)
      browser: win.shell
      hits: juneFind.searching ? win.shell.hits : null
      filter: juneFind.filter
      at: living.at
      onPicked: date => { if (juneFind.searching) juneFind.filter = juneFind.filter === date ? "" : date; else if (!win.shell.livingShown || !living.toDay(date)) win.shell.openDay(date); }
    }

    // Where the strip and boards start, under the masthead and her rail.
    Item { id: toggles; anchors.top: juneRail.visible ? juneRail.bottom : juneDays.visible ? juneDays.bottom : masthead.bottom; height: 0 }

    // June's pages, Plans and Settings, risen as a sheet over the chat from under her name and its line (JuneSheet.qml);
    // higher, the sheet's dimmed gap cut that line in half (Jon, 2026-12-15).
    JuneSheet {
      id: juneSheet
      z: 20
      shell: win.shell
      anchors.top: parent.top
      anchors.bottom: parent.bottom
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.topMargin: masthead.y + masthead.height + 2
      anchors.leftMargin: 8
      anchors.rightMargin: 8
    }

    AgentsBoard {
      workspace: windowTasks
      id: narrowAgents
      compact: true
      visible: !win.layout.columns && win.pageUp("agents")
      active: win.visible && visible
      motionActive: active && win.shell.windowVisible
      anchors.top: masthead.bottom
      anchors.bottom: tabBar.top
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.leftMargin: 16 + win.pageX("agents")
      anchors.rightMargin: 16 - win.pageX("agents")
      anchors.topMargin: 10
      anchors.bottomMargin: 8
      view: win.shell.agentsView
      request: win.shell.agentsRequest
    clankerNotice: win.shell.clankerNotice
    onClankerEdit: edit => win.shell.editClankerCard(edit)
      startNotice: win.shell.startNotice
      onStart: request => win.shell.startAgent(request)
      onVisit: (host, terminal) => win.shell.visitSession(host, terminal, "", true)
      canAnswer: win.shell.answerSupported
      onAnswer: (request, answer) => win.shell.answerDialog(request, answer)
      canSettle: win.shell.settleSupported
      canSnooze: win.shell.snoozeSupported
      onSettle: (host, terminal) => win.shell.settleSession(host, terminal)
      onSnooze: (task, until) => win.shell.snoozeTask(task, until)
      onFindLeft: win.findDone()
      onFindToRows: { win.findFromNormal = false; if (win.layout.columns) win.focusColumn = "agents"; win.enterNormal(); }
    tasks: win.shell.allTasks
      loaded: win.shell.agentsBoard !== null
      keyboardFocused: normalCatcher.activeFocus && win.activeColumn === "agents"
      onCopyText: text => { Quickshell.clipboardText = text; win.shell.say("copied"); }
      onRestoreFocus: if (win.normalMode) normalCatcher.forceActiveFocus()
      onOpen: link => win.shell.openLink(link, true, "floor")
    }
    ProjectsBoard {
      workspace: windowTasks
      id: narrowProjects
      compact: true
      visible: !win.layout.columns && win.pageUp("projects")
      active: win.visible && visible
      anchors.top: masthead.bottom
      anchors.bottom: tabBar.top
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.leftMargin: 16 + win.pageX("projects")
      anchors.rightMargin: 16 - win.pageX("projects")
      anchors.topMargin: 10
      anchors.bottomMargin: 8
      agents: win.shell.agentsBoard
      found: win.shell.found
      onFind: query => win.shell.findTasks(query)
      archived: win.shell.archived
      archive: win.shell.archiveSupported
      trash: win.shell.trashSupported
      shelf: win.shell.archivedShelf
      onWantArchived: shelf => win.shell.fetchArchived(shelf)
      onRestore: (file, heading) => win.shell.restoreTask(file, heading)
      onCapture: (text, where) => win.shell.captureTask(text, where)
      canCreate: win.shell.createSupported
      createNotice: win.shell.createNotice
      roster: win.shell.clankerCards
      onCreateTask: spec => win.shell.createTask(spec)
      onFindLeft: win.findDone()
      onFindToRows: { win.findFromNormal = false; if (win.layout.columns) win.focusColumn = "projects"; win.enterNormal(); }
    pending: win.shell.pendingEdits
    user: win.shell.agentsBoard?.user ?? ""
      agenda: win.shell.agendaBoard
      loaded: win.shell.agendaBoard !== null
      host: win.shell.host
      generatedAt: win.shell.agendaBoard?.generatedAt ?? 0
      keyboardFocused: normalCatcher.activeFocus && win.activeColumn === "projects"
      onCopyText: text => { Quickshell.clipboardText = text; win.shell.say("copied"); }
      onRestoreFocus: if (win.normalMode) normalCatcher.forceActiveFocus()
      onOpen: link => win.shell.openLink(link, true, "desk")
    }

    StripList {
      voice: win.shell.voice
      id: strip
      visible: !win.shell.livingShown && (win.layout.columns || win.pageUp("chat"))
      anchors.top: toggles.bottom
      anchors.bottom: win.belowTalk
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.leftMargin: 16 + win.pageX("chat")
      anchors.rightMargin: 16 - win.pageX("chat")
      anchors.topMargin: 10
      anchors.bottomMargin: 16
      model: win.visible && !win.shell.livingShown ? win.shell.stripModel : null
      activity: win.shell.activity
      poses: win.shell.poses
      now: win.shell.now
      hourOverride: win.shell.lightHour
      scenery: win.shell.scenery
      sky: win.shell.view.state.sky ?? null
      linked: win.shell.linked
      taking: win.shell.taking
      onTake: action => win.shell.take(action)
      attached: win.shell.attached
      onPreview: item => win.lookAt(item)
      onCopyText: text => Quickshell.clipboardText = text
      onLink: url => win.shell.openLink(url, true)
      marked: win.shell.markedPanel
      keyboardFocused: normalCatcher.activeFocus && win.activeColumn === "chat"
      Connections { target: win.shell; function onLanded(panel) { strip.land(panel); } }
    }
    StripFade { list: strip }
    LivingComic {
      id: living
      shell: win.shell
      showing: visible && win.visible
      voiced: showing && !win.shell.stageInMini
      insight: win.shell.windowVisible && !win.shell.stageInMini
      covered: juneFind.visible
      lids: [windowTerminal, windowEditor, juneSheet, preview]
      tasks: windowTasks
      Binding { target: win.shell; property: "stageInWindow"; value: living.showing }
      visible: win.shell.livingShown && (win.layout.columns || win.pageUp("chat"))
      // June has the column from edge to edge, and what was said keeps the strip's own margins.
      gutter: 16
      anchors { left: parent.left; right: parent.right; top: toggles.bottom; topMargin: 6; leftMargin: win.pageX("chat"); rightMargin: -win.pageX("chat") }
      anchors.bottom: win.belowTalk
      anchors.bottomMargin: 8
      onPreview: item => win.lookAt(item)
      onCopyText: text => Quickshell.clipboardText = text
      onLink: url => win.shell.openLink(url, true)
      onLetGo: win.keysBack()
    }

    // Her search over the strip while it has the field or words (JuneFind.qml).
    JuneFind {
      id: juneFind
      z: 2
      visible: win.searchBar && win.talk.visible && browsing
      calendar: masthead.onDays && !win.carried
      anchors.fill: strip
      browser: win.shell
      query: juneField.text
      focused: juneField.focused
      onChooseDay: date => { win.putAwayFind(); win.shell.openDay(date); }
      // The search a place of its own before the hit opens, typed or walked, so back returns to it (history.mjs).
      // The search stays until the moment's day lands, so the two change together and back has one place to return to.
      onChooseHit: id => { juneField.letGo(); windowHistory.take(); win.hitOpening = true; win.shell.openMoment(id); }
      onToList: { juneField.letGo(); if (win.layout.columns) win.focusColumn = "chat"; win.enterNormal(); }
    }

    Toast {
      anchors.bottom: strip.bottom
      anchors.horizontalCenter: parent.horizontalCenter
      anchors.bottomMargin: 6
      text: win.shell.toast
      actionText: win.shell.toastUndo ? "undo" : ""
      onActed: win.shell.undoToast()
    }

    SentBalloon { id: sentBalloon; box: composer }
    // What waits to go to June, just above the compose bar.
    PendingList {
      id: pendingList
      anchors.left: composer.left
      anchors.right: composer.right
      anchors.bottom: composer.top
      anchors.bottomMargin: 8
      visible: win.shell.pending.length > 0 && composer.visible && (!sentBalloon.up || win.shell.pending.some(e => e.failed))
      entries: win.shell.pending
      onRetry: id => win.shell.retryPending(id)
      onEdit: id => win.shell.editPending(id)
      onRemove: id => win.shell.deletePending(id)
    }

    // Where the compose bar is, once asked for: her search (JuneFind.qml), as the floor's and the desk's finds.
    FindField {
      id: juneField
      objectName: "juneSearch"
      visible: win.searchBar && (win.layout.columns || win.pageUp("chat"))
      anchors.left: composer.left
      anchors.right: composer.right
      anchors.bottom: composer.bottom
      placeholder: "search what you and June said…"
      takesUp: true
      onAccepted: juneFind.accept()
      onEscaped: { if (text === "" && !juneFind.visible && living.out()) return; win.putAwayFind(); win.keysBack(); }
      onPressed: win.carried = false
      onFocusedChanged: if (!focused) win.carried = false
      tools: [SiftKey { comic: living; kind: "files"; visible: living.reading }, SiftKey { comic: living; kind: "crew"; visible: living.reading }]
      onDown: juneFind.stepHit(1)
      onUp: juneFind.stepHit(-1)
    }

    Composer {
      voice: win.shell.voice
      radio: win.shell.radio
      sounds: win.shell.livingShown ? win.shell.livingSounds : null
      onSoundsPicked: level => win.shell.setLivingSounds(level)
      id: composer
      visible: (win.layout.columns || win.pageUp("chat")) && !win.searchBar
      normalMode: win.normalMode
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.bottom: win.layout.columns ? parent.bottom : tabBar.top
      anchors.leftMargin: 16 + win.pageX("chat")
      anchors.rightMargin: 16 - win.pageX("chat")
      anchors.bottomMargin: win.layout.columns ? 16 : 8
      ear: win.shell.ear
      seek: masthead.daysShown && !win.onAir ? win.seek : null
      // Sent from what was said, she is live again to hear it.
      send: (text, followUp, voice) => { const there = win.shell.livingShown && living.reading && !win.onAir; if (!win.shell.submit(text, followUp, voice)) return false; if (win.motion && win.shell.livingShown && text.trim() !== "" && !text.startsWith("/")) sentBalloon.go(text.trim()); if (there) living.landOnNewest(); return true; }
      history: win.shell.youSaid
      stop: () => win.shell.stopJune()
      turn: win.shell.offers?.for ?? ""
      suggestions: win.shell.offered
      suggestion: win.shell.offered[0] ?? ""
      prompts: win.shell.prompts
      draft: win.shell.draft
      setDraft: text => win.shell.draft = text
      attachments: win.shell.outbox
      unattach: index => win.shell.unattach(index)
      flags: win.shell.flags
      unflag: id => win.shell.unflag(id)
      preview: preview
      paste: fallback => win.shell.pasteInto(fallback)
      pick: () => windowPicker.open()
      imageDirs: win.shell.screenshotDirs
      recent: url => win.shell.attachPaths(win.shell.pathsOf([url]))
      noted: words => win.shell.say(words)
      tabAction: () => {}
      escAction: () => win.enterNormal()
      onEnteredInsert: win.enterInsert()
    }
    // A swipe on either brings the other.
    BarSwipe {
      objectName: "juneBarSwipe"
      anchors.fill: bar
      bar: win.searchBar ? juneField : composer
      visible: bar.visible && masthead.daysShown
      enabled: bar.text === "" && !win.onAir && !composer.speaking
      can: way => way === (win.searchBar ? -1 : 1)
      onStep: way => { if (way > 0) win.seek(); else { win.putAwayFind(); win.keysBack(); } }
    }

    NavBar {
      id: tabBar
      tasksOn: win.shell.windowTasksOpen
      openCount: windowTasks.count
      visible: !win.layout.columns
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.bottom: parent.bottom
      anchors.leftMargin: 16
      anchors.rightMargin: 16
      anchors.bottomMargin: 6
      tab: win.tab
      needs: win.shell.agentsView.needs.length
      terminalOn: win.shell.windowTerminalOpen
      editorOn: win.shell.windowEditorOpen
      canBack: windowHistory.canBack
      canForward: windowHistory.canForward
      onBack: windowHistory.back()
      onForward: windowHistory.forward()
      backMenu: windowHistory.backMenu
      backNote: windowHistory.backNote
      forwardNote: windowHistory.forwardNote
      forwardMenu: windowHistory.forwardMenu
      onJump: i => windowHistory.jump(i)
      onLens: (page, lens) => win.openLens(page, lens)
      rowsOf: page => win.rowsOf(page)
      onRow: (page, entry) => win.openRow(page, entry)
      scheme: win.shell.scheme
      onAppear: to => win.shell.scheme = to
      onConsoled: win.shell.flipLook()
      onChooseTab: name => {
        // From a page over them, a tab only leaves it for that page.
        if (win.overBoards) { win.shell.toBoards(); win.shell.windowTab = name; }
        else if (win.tab === name) win.pageAgain(name);
        else win.shell.windowTab = name;
      }
      onLaunch: app => win.launchPage(app)
    }
    // A picker for +, inside this window: a dialog needs a window to open in.
    FileDialog {
      id: windowPicker
      title: "Attach for June"
      fileMode: FileDialog.OpenFiles
      onAccepted: win.shell.attachPaths(win.shell.pathsOf(selectedFiles))
    }
    // Files dropped anywhere on the window go with the next message.
    DropArea {
      anchors.fill: parent
      keys: ["text/uri-list"]
      onDropped: drop => { win.shell.attachPaths(win.shell.pathsOf(drop.urls)); drop.accept(Qt.CopyAction); }
    }
  }

  // Wide columns enter NORMAL on a pointer crossing. Leave the navbar to its own controls.
  readonly property bool columnTaps: win.layout.columns && !preview.open && !win.overBoards
  // The keys follow the pointer from column to column, while a column or a field of one has them.
  readonly property bool followMouse: win.columnTaps && !win.leader && !win.helpOpen && win.hints.length === 0 && !windowTasks.peek &&
    (normalCatcher.activeFocus || composer.fieldFocused || juneField.focused || wideAgents.findFocused || wideProjects.findFocused)
  FocusTap { x: wideAgents.x; y: wideAgents.y; width: wideAgents.width; height: wideNav.y - wideAgents.y; enabled: win.columnTaps; followMouse: win.followMouse; onTouched: (moving, at) => win.pointColumn("agents", moving, at) }
  FocusTap { x: wideProjects.x; y: wideProjects.y; width: wideProjects.width; height: wideProjects.height; enabled: win.columnTaps; followMouse: win.followMouse; onTouched: (moving, at) => win.pointColumn("projects", moving, at) }

  // Wide, the boards take the margins on either side of the strip.
  AgentsBoard {
    workspace: windowTasks
    id: wideAgents
    visible: win.layout.columns
    active: win.visible && visible
    motionActive: active && win.shell.windowVisible
    headBand: win.headBand
    anchors.top: parent.top
    anchors.bottom: parent.bottom
    anchors.right: column.left
    anchors.topMargin: 16
    anchors.bottomMargin: 16 + wideNav.height + wideNav.anchors.bottomMargin
    anchors.rightMargin: win.layout.gap - 16
    width: win.layout.side
    view: win.shell.agentsView
      request: win.shell.agentsRequest
    clankerNotice: win.shell.clankerNotice
    onClankerEdit: edit => win.shell.editClankerCard(edit)
      startNotice: win.shell.startNotice
      onStart: request => win.shell.startAgent(request)
      onVisit: (host, terminal) => win.shell.visitSession(host, terminal, "", true)
      canAnswer: win.shell.answerSupported
      onAnswer: (request, answer) => win.shell.answerDialog(request, answer)
      canSettle: win.shell.settleSupported
      canSnooze: win.shell.snoozeSupported
      onSettle: (host, terminal) => win.shell.settleSession(host, terminal)
      onSnooze: (task, until) => win.shell.snoozeTask(task, until)
      onFindLeft: win.findDone()
      onFindToRows: { win.findFromNormal = false; if (win.layout.columns) win.focusColumn = "agents"; win.enterNormal(); }
    tasks: win.shell.allTasks
    loaded: win.shell.agentsBoard !== null
    keyboardFocused: normalCatcher.activeFocus && win.activeColumn === "agents"
    onCopyText: text => { Quickshell.clipboardText = text; win.shell.say("copied"); }
    onRestoreFocus: if (win.normalMode) normalCatcher.forceActiveFocus()
    onOpen: link => win.shell.openLink(link, true, "floor")
  }
  ProjectsBoard {
    workspace: windowTasks
    id: wideProjects
    visible: win.layout.columns
    active: win.visible && visible
    headBand: win.headBand
    anchors.top: parent.top
    anchors.bottom: parent.bottom
    anchors.left: column.right
    anchors.topMargin: 16
    anchors.bottomMargin: 16 + wideNav.height + wideNav.anchors.bottomMargin
    anchors.leftMargin: win.layout.gap - 16
    width: win.layout.side
    agents: win.shell.agentsBoard
    found: win.shell.found
    onFind: query => win.shell.findTasks(query)
    archived: win.shell.archived
    archive: win.shell.archiveSupported
    trash: win.shell.trashSupported
    shelf: win.shell.archivedShelf
    onWantArchived: shelf => win.shell.fetchArchived(shelf)
    onRestore: (file, heading) => win.shell.restoreTask(file, heading)
    onCapture: (text, where) => win.shell.captureTask(text, where)
    canCreate: win.shell.createSupported
    createNotice: win.shell.createNotice
    roster: win.shell.clankerCards
    onCreateTask: spec => win.shell.createTask(spec)
    onFindLeft: win.findDone()
    onFindToRows: { win.findFromNormal = false; if (win.layout.columns) win.focusColumn = "projects"; win.enterNormal(); }
    pending: win.shell.pendingEdits
    user: win.shell.agentsBoard?.user ?? ""
    agenda: win.shell.agendaBoard
    loaded: win.shell.agendaBoard !== null
    host: win.shell.host
    generatedAt: win.shell.agendaBoard?.generatedAt ?? 0
    keyboardFocused: normalCatcher.activeFocus && win.activeColumn === "projects"
    onCopyText: text => { Quickshell.clipboardText = text; win.shell.say("copied"); }
    onRestoreFocus: if (win.normalMode) normalCatcher.forceActiveFocus()
    onOpen: link => win.shell.openLink(link, true, "desk")
  }

  // Wide, the navbar stays (Jon, 2026-12-10): terminal and floor under the floor, June under the chat, desk and open
  // under the desk. A column's pill closes a page over it and gives that column the keys, or, already there, takes
  // it home.
  NavBar {
    id: wideNav
    tasksOn: win.shell.windowTasksOpen
    openCount: windowTasks.count
    visible: win.layout.columns
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.bottom: parent.bottom
    anchors.bottomMargin: 8
    height: visible ? 48 : 0
    groups: [
      { x: wideAgents.x, width: wideAgents.width, kinds: ["terminal", "agents"] },
      { x: column.x, width: column.width, kinds: ["back", "chat", "forward"] },
      { x: wideProjects.x, width: wideProjects.width, kinds: ["projects", "open"] },
    ]
    tab: win.focusColumn
    needs: win.shell.agentsView.needs.length
    terminalOn: win.shell.windowTerminalOpen
    editorOn: win.shell.windowEditorOpen
    canBack: windowHistory.canBack
    canForward: windowHistory.canForward
    onBack: windowHistory.back()
    onForward: windowHistory.forward()
    backMenu: windowHistory.backMenu
    backNote: windowHistory.backNote
    forwardNote: windowHistory.forwardNote
    forwardMenu: windowHistory.forwardMenu
    onJump: i => windowHistory.jump(i)
    onLens: (page, lens) => win.openLens(page, lens)
    rowsOf: page => win.rowsOf(page)
    onRow: (page, entry) => win.openRow(page, entry)
    scheme: win.shell.scheme
    onAppear: to => win.shell.scheme = to
    onConsoled: win.shell.flipLook()
    onChooseTab: name => {
      if (win.overBoards) win.shell.toBoards();
      // Every column shows, so a sheet up on this one goes whether or not it has the keys.
      else if (win.focusColumn === name || win.sheetOn(name)) win.pageAgain(name);
      win.focusColumn = name;
    }
    onLaunch: app => win.launchPage(app)
  }

  // Subtle top focus rail indicating which wide column owns NORMAL-mode keys.
  Rectangle {
    visible: normalCatcher.activeFocus && win.layout.columns && !win.overBoards
    y: 0; height: 3; z: 25
    x: win.focusColumn === "agents" ? wideAgents.x : win.focusColumn === "projects" ? wideProjects.x : column.x + 16
    width: win.focusColumn === "agents" ? wideAgents.width : win.focusColumn === "projects" ? wideProjects.width : column.width - 32
    color: Theme.here
    Behavior on x { NumberAnimation { duration: 140; easing.type: Easing.OutCubic } }
    Behavior on width { NumberAnimation { duration: 140; easing.type: Easing.OutCubic } }
  }

  Connections {
    target: win.shell
    function onTaskRequested(key, column) { windowTasks.open(key, column === "desk" ? "desk" : "floor"); }
  }
  TaskWorkspace {
    id: windowTasks
    active: win.visible
    visible: shown || (!win.layout.columns && win.openOut < 1)
    covered: preview.open
    onLooked: item => win.showMedia(item)
    onSharpened: (key, url, name) => preview.sharpen(key, url, name)
    commandPending: win.leader || win.helpOpen || win.hints.length > 0
    anchors.fill: parent
    anchors.leftMargin: peek || win.layout.columns ? 0 : Math.round(win.width * win.openOut)
    anchors.rightMargin: -anchors.leftMargin
    anchors.bottomMargin: win.layout.columns ? wideNav.height + wideNav.anchors.bottomMargin : tabBar.height + tabBar.anchors.bottomMargin
    z: 30
    shell: win.shell
    floorBoard: win.activeAgentsBoard()
    canCreate: win.activeProjectsBoard().canCreate
    onCreated: { win.showPage("projects"); win.activeProjectsBoard().openCreate(); }
    onEdited: act => windowHistory.did(act)
    onProjectOpened: file => win.openProject(file)
    onCopyText: text => { Quickshell.clipboardText = text; win.shell.say("copied"); }
    onReleaseKeys: if (windowTerminal.open) windowTerminal.focusScreen(); else if (windowEditor.open) windowEditor.focusScreen(); else win.keysBack()
    onUnhandled: event => win.handleNormalKey(event)
    onAside: delta => win.moveFrom("open", delta)
  }

  // The Terminal tab, over the whole window until closed (TerminalOverlay.qml): a page above the tab bar, which the wide
  // layout keeps too.
  TerminalOverlay {
    workspace: windowTasks
    id: windowTerminal
    list: terminalList
    anchors.fill: parent
    anchors.bottomMargin: (win.layout.columns ? wideNav.height + wideNav.anchors.bottomMargin : tabBar.height + tabBar.anchors.bottomMargin)
    docked: true
    url: win.shell.url
    token: () => win.shell.terminalToken()
    board: win.shell.agentsBoard
    shell: win.shell
    open: win.shell.windowTerminalOpen && win.visible
    live: win.visible
    onVisibleChanged: if (!visible) win.keysBack()
    onClose: win.shell.closeOver()
    kept: win.shell.terminalKept
    onAway: win.putTerminalAway()
    onExternal: (host, terminal, link) => win.shell.openHerdr(host, terminal, link)
    ask: win.shell.terminalAsk
    imageDirs: win.shell.screenshotDirs
    fontSize: win.shell.terminalFontSize
    onZoom: step => win.shell.zoomTerminal(step)
    onPage: n => win.pageKey(n)
    onEdited: act => windowHistory.did(act)
    onHistory: d => { if (d < 0) windowHistory.back(); else windowHistory.forward(); }
    onMove: delta => win.moveFrom("terminal", delta)
    helpOpen: win.helpOpen
    onHelp: win.helpOpen = !win.helpOpen
    onOpenLink: url => win.shell.openLink(url, true)
    onUnavailable: win.shell.terminalUnavailable()
  }
  // The Editor tab's surface, as in the panel.
  TerminalOverlay {
    workspace: windowTasks
    id: windowEditor
    list: terminalList
    editor: true
    anchors.fill: parent
    anchors.bottomMargin: (win.layout.columns ? wideNav.height + wideNav.anchors.bottomMargin : tabBar.height + tabBar.anchors.bottomMargin)
    docked: true
    url: win.shell.url
    token: () => win.shell.terminalToken()
    shell: win.shell
    open: win.shell.windowEditorOpen && win.visible
    live: win.visible
    onVisibleChanged: if (!visible) win.keysBack()
    onClose: win.shell.closeOver()
    onLeave: win.shell.closeOver()
    onAway: win.putTerminalAway()
    ask: win.shell.editorAsk
    imageDirs: win.shell.screenshotDirs
    fontSize: win.shell.terminalFontSize
    onZoom: step => win.shell.zoomTerminal(step)
    onPage: n => win.pageKey(n)
    onEdited: act => windowHistory.did(act)
    onHistory: d => { if (d < 0) windowHistory.back(); else windowHistory.forward(); }
    onMove: delta => win.moveFrom("editor", delta)
    onOpenLink: url => win.shell.openLink(url, true)
    onGuiEditor: win.shell.launchApp("editor")
    buffers: win.shell.editorBuffers
    hosts: win.shell.editorHosts
    activeHost: win.shell.editorAsk?.host || win.shell.editorHost
    onSwitchHost: host => win.shell.switchEditorHost(host, true)
    onBuffer: (name, save) => win.shell.askBuffers(name, save)
    onEditorCommand: name => win.shell.askBuffers("", false, name)
    onUnavailable: win.shell.terminalUnavailable()
  }

  TerminalList { id: terminalList; shell: win.shell; terminals: windowTerminal; emacs: windowEditor }

  // Something to look at over this window, from COLUMN: a task's or a terminal's media, or as the shell opens it (Recall
  // evidence from a link clicked here). Looked at, a file joins the recent ones, with the task or page it was opened from.
  function showMedia(item) { preview.from = item.from || here(); preview.show(item); }
  function here() {
    if (windowTasks.up) return windowTasks.current?.taskTitle ?? "";
    if (win.shell.windowTerminalOpen) return windowTerminal.current?.taskTitle || windowTerminal.current?.name || "terminal";
    return ({ agents: "floor", chat: "June", projects: "desk" })[win.activeColumn] ?? "";
  }
  function pickFiles() { windowPicker.open(); }
  /** A picture, file or piece of code June or the user sent, larger. */
  function lookAt(item) { showMedia(item); }
  // The preview has the keys while it is up, whatever had them before, which gets them back.
  property var keysFrom: null
  Item {
    id: previewKeys
    objectName: "galleryKeys"
    Keys.onPressed: event => win.handleNormalKey(event)
    // What was clicked to open it may ask for them again as the button comes up, as a terminal does.
    readonly property Item holder: Window.activeFocusItem
    onHolderChanged: if (preview.open) Qt.callLater(win.keysToPreview)
  }
  function keysToPreview() {
    if (!preview.open || previewKeys.activeFocus) return;
    for (let i = previewKeys.holder; i; i = i.parent) if (i === preview) return;
    if (keysFrom === null) keysFrom = previewKeys.holder;
    previewKeys.forceActiveFocus();
  }
  // A picture or file a note, a task or a terminal brought, over the whole window until closed.
  Preview {
    id: preview
    objectName: "gallery"
    anchors.fill: parent
    windows: true
    linked: win.shell.linked
    // Words selected in it have the keys themselves; what they do not use still works it.
    Keys.onPressed: event => win.handleNormalKey(event)
    onWindowed: item => win.shell.openMediaFrame(Files.fileKey(item), item)
    property string from: ""
    onSeen: item => win.shell.sendLook(Files.fileRef(item), preview.from)
    onOpenChanged: {
      if (open) { win.keysToPreview(); return; }
      const from = win.keysFrom;
      win.keysFrom = null;
      // Words clicked on for their link are no place for the keys.
      if (from && from.visible && from.readOnly !== true) from.forceActiveFocus();
      else if (windowTasks.up) windowTasks.focusKeys();
      else win.keysBack();
    }
    onExternal: url => { preview.close(); Qt.openUrlExternally(url); }
    onCopyText: text => { Quickshell.clipboardText = text; win.shell.say("copied"); }
  }

  KeyOverlay {
    id: keyOverlay
    anchors.fill: parent
    leader: win.leader
    helpOpen: win.helpOpen
    hints: win.hints
    hintTyped: win.hintTyped
    surface: "window"
    column: win.shell.windowTerminalOpen ? "terminal" : win.activeColumn
    sheet: preview.open ? "preview" : windowTasks.up ? windowTasks.helpSheet : win.shell.windowTerminalOpen ? windowTerminal.helpSheet : win.activeColumn === "agents" ? win.activeAgentsBoard().helpSheet : win.activeColumn === "projects" ? win.activeProjectsBoard().helpSheet : ""
    onCloseHelp: win.helpOpen = false
  }
}
