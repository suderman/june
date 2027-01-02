// An agent's live terminal inside June: the embedded Ghostty screen (the JuneTerminal module, desktop/native) on its
// stream from the daemon. The only file that imports the native module, so the shell loads it through a Loader and
// carries on without it where the june-desktop package predates it. Always dark, so programs stay readable, in the
// phone's palettes (TerminalView.kt's TerminalColors).
import QtQuick
import QtQuick.Controls
import Quickshell
import JuneTerminal
import "terminal.mjs" as Terms
import "keys.mjs" as KeyNav
import "board.mjs" as Board
import "evidence.mjs" as Evidence

Item {
  id: pane

  // The daemon and its token, as the desktop's connection has them; TerminalOverlay sets them once loaded.
  property string url: ""
  property var token: null
  property string link: ""
  property string host: ""
  property string terminal: ""
  // Whether it is on show: streaming only while it is, detaching when it is not.
  property bool live: true
  // The compose bar's: drafts by target, kept by the overlay while June runs; the agent's name; the screenshot folders.
  property var drafts: null
  property string agentName: ""
  property var imageDirs: []
  // The bar's gap to the pane's bottom: docked above a tab bar, chosen so the bar lines up with the chat's composer.
  property real composeBottom: 8
  // The grid's font size, the shell's to keep (Super+= and Super+- ask for a step, Super+0 for the default).
  property real fontSize: 14
  signal zoom(int step)
  // Super+[ and Super+]: the previous or next agent in the switcher.
  signal stepAgent(int by)
  // Whether there is another to go to.
  property bool canStep: false
  // A Ctrl+clicked link, for the shell to open as it opens June's own: sessions and tasks here, the rest outside.
  signal openLink(string url)
  // q in June's terminal Emacs (TerminalStream.leave).
  signal leave()
  // Alt+1 to 5: one of June's five pages (desktop.mjs PAGES), from inside the terminal as from anywhere else in her.
  signal page(int n)
  // Alt+b and Alt+f: back and forward through where the window has been (Jon, 2026-12-11), taken from the program as
  // Alt+1 to 5 are (in Emacs M-b and M-f move by words; he chose this).
  signal history(int delta)

  // An agent's terminal has June's NORMAL and INSERT (Jon, 2026-12-10; keys.mjs terminalKey): the grid's keys are
  // June's until i or a gives the compose bar the keyboard, or I or A gives it to the program (typing); Esc comes back
  // from either, and Shift+Esc is the program's Escape. The editor has neither: Emacs is modal of its own and keeps Esc.
  property bool modal: false
  // The compose bar; the editor has none (Jon: "to emacs" was no use there), but its toolbar in the same place.
  property bool composing: true
  property bool tooling: false
  // Modifiers (Qt's) the toolbar's Ctrl and Meta hold for the next key, from the toolbar or the keyboard.
  property int sticky: 0
  // The toolbar's buffer commands, by name.
  signal command(string name)
  function tool(key, mods, text) {
    screen.press(key, mods | sticky, text);
    sticky = 0;
    screen.forceActiveFocus();
  }
  // Text selected in an agent's terminal is copied as the agent wrote it, not as its screen wraps, pads and quotes it
  // (Jon, 2026-12-18; terminal.mjs cleanCopy): looked up in the session's MESSAGES. The screen puts its own text on the
  // clipboard first. Words not among them ask for the session's thread, and what it brings replaces the copy while that
  // is still on the clipboard. The editor's terminal copies its screen: Emacs shows files, not messages.
  property var messages: []
  signal wantMessages()
  // What the user said to this session, newest first (its thread's "you" items), for Up in the compose bar. The thread
  // is read again when the bar takes the keys, and shortly after a send.
  property var sentHistory: []
  // What the session will likely hear next, while it rests (src/suggest.ts), offered over the compose bar's empty box.
  property string suggestion: ""
  property var suggestions: []
  property var prompts: null
  Connections { target: pane.prompts; function onFailed() { pane.note = "no suggestions just now"; noteFade.restart(); } }
  property var ear: null
  property string reply: ""
  property string replyVerb: ""
  signal hearReply()
  // The media the session's last reply names (board.mjs saidMedia), as thumbnails over the compose bar until put away;
  // a later reply naming other media brings them back (Jon, 2026-12-19). Where media is read from and on which host,
  // and the terminal's folder, for a relative path Ctrl+clicked on the grid.
  property var said: ({ key: "", refs: [] })
  property string mediaBase: ""
  property string mediaHost: ""
  property string mediaDir: ""
  property string evidenceBase: ""
  property string putAway: ""
  property bool separate: false
  readonly property bool showingSaid: !separate && composing && said.key !== "" && said.key !== putAway && mediaBase !== ""
  signal previewMedia(var item)
  // The session's own pictures (board.mjs threadPictures), asked for once one of the terminal's small copies is opened
  // that the reply strip does not have; and the whole one found for the copy KEY.
  property var sentPictures: []
  signal wantPictures()
  signal foundPicture(string key, string url, string name)
  // The preview's own keys while one is open over the terminal (Esc, h and l, zoom), before the program sees them.
  property var previewKey: null
  Timer { id: rereadSaid; interval: 2500; onTriggered: pane.wantMessages() }
  property var waiting: null
  // The selection is a rectangle (an Alt+drag), which is columns of the screen, not words.
  property bool block: false
  function cleanSelection() {
    waiting = null;
    const shown = modal && !block && screen.hasSelection ? screen.selectedText() : "";
    if (shown === "") return false;
    const copy = Terms.cleanCopy(shown, messages);
    Quickshell.clipboardText = copy.text;
    if (!copy.found) { waiting = { shown: shown, text: copy.text, at: Date.now() }; wantMessages(); }
    return true;
  }
  onMessagesChanged: {
    if (!waiting) return;
    const copy = Terms.cleanCopy(waiting.shown, messages);
    if (copy.found && Date.now() - waiting.at < 5000 && Quickshell.clipboardText === waiting.text) Quickshell.clipboardText = copy.text;
    if (copy.found || Date.now() - waiting.at >= 5000) waiting = null;
  }
  property bool typing: false
  // The cheatsheet is up: the next key puts it away.
  property bool held: false
  readonly property string mode: !modal ? "" : compose.fieldFocused ? "insert" : typing ? "direct" : "normal"
  // A NORMAL key that is the overlay's to act on (keys.mjs terminalKey's result).
  signal normalKey(var res)
  // DIRECT: the program has the keyboard (I or A, Tab from the compose bar, or a click on the grid).
  function toProgram() { if (!modal) return; typing = true; screen.forceActiveFocus(); }
  function keyEv(event) {
    const k = event.key;
    return {
      key: k === Qt.Key_Escape ? "Escape" : k === Qt.Key_Return || k === Qt.Key_Enter ? "Return" : k === Qt.Key_Backspace ? "Backspace"
        : k === Qt.Key_Left ? "Left" : k === Qt.Key_Right ? "Right" : k === Qt.Key_Up ? "Up" : k === Qt.Key_Down ? "Down"
        : k === Qt.Key_PageUp ? "PageUp" : k === Qt.Key_PageDown ? "PageDown" : "",
      text: event.text || "",
      shift: Boolean(event.modifiers & Qt.ShiftModifier),
      ctrl: Boolean(event.modifiers & Qt.ControlModifier),
      alt: Boolean(event.modifiers & Qt.AltModifier),
    };
  }
  // A key on the grid, after appKey: whether June took it. Typing, only Esc is hers; in NORMAL every key is, but Ctrl
  // and Alt ones, which still reach the program (Ctrl+C).
  function screenKey(event) {
    if (!modal) return false;
    const ev = keyEv(event);
    if (typing) {
      if (ev.key === "Escape" && !ev.shift && !ev.ctrl && !ev.alt) { typing = false; return true; }
      return false;
    }
    if (held) { normalKey({ action: "help" }); return true; }
    const res = KeyNav.terminalKey(ev);
    if (!res) return !(ev.ctrl || ev.alt) && !(event.modifiers & Qt.MetaModifier);
    const canScroll = typeof screen.scroll === "function";
    // A find left open (Enter in its field): n and p step through its matches, Esc ends it.
    if (finding && res.action === "scrollPage") { seek(res.delta); return true; }
    if (finding && res.action === "noop" && ev.key === "Escape") { closeFind(); return true; }
    switch (res.action) {
    case "noop": break;
    case "compose": compose.focusInput(); break;
    case "type": screen.scrollToBottom(); toProgram(); break;
    case "scroll": if (canScroll) screen.scroll(res.rows); break;
    case "scrollPage": if (canScroll) screen.scroll(res.delta * Math.max(1, screen.rows - 2)); break;
    case "bottomTop": if (screen.scrolledBack) screen.scrollToBottom(); else if (typeof screen.scrollToTop === "function") screen.scrollToTop(); break;
    case "find": if (typeof screen.find === "function") openFind(); break;
    default: normalKey(res);
    }
    return true;
  }

  // The keys June keeps rather than the program: Alt+1 to 5 for her pages (Jon, 2026-12-10: the terminal and editor
  // took them, so there was no way out by key; M-1 to M-5 no longer reach the program as digit arguments), and the Super
  // keys Jon's Herdr app gives the app (modules/home/default/options/herdr in /etc/nixos): zoom, and the previous and
  // next tab, here the previous and next agent.
  function appKey(event) {
    if (typeof previewKey === "function" && previewKey(keyEv(event))) return true;
    const mods = event.modifiers & (Qt.ControlModifier | Qt.ShiftModifier | Qt.AltModifier | Qt.MetaModifier);
    const k = event.key;
    if (mods === Qt.AltModifier && k >= Qt.Key_1 && k <= Qt.Key_5) { page(k - Qt.Key_0); return true; }
    if (mods === Qt.AltModifier && (k === Qt.Key_B || k === Qt.Key_F)) { history(k === Qt.Key_F ? 1 : -1); return true; }
    // Alt+h and Alt+l: NORMAL's h and l, out to the page beside it, from the program too (Jon, 2026-12-11: Alt+hjkl
    // everywhere, so the bar's pages are a key away from the editor as well). Alt+j and Alt+k scroll an agent's
    // terminal as j and k do; the editor leaves them to Emacs.
    if (mods === Qt.AltModifier && (k === Qt.Key_H || k === Qt.Key_L)) { normalKey({ action: "move", delta: k === Qt.Key_L ? 1 : -1 }); return true; }
    if (modal && mods === Qt.AltModifier && (k === Qt.Key_J || k === Qt.Key_K)) {
      if (typeof screen.scroll === "function") screen.scroll(k === Qt.Key_J ? 3 : -3);
      return true;
    }
    if (modal && mods === Qt.ShiftModifier && k === Qt.Key_Escape) { screen.press(Qt.Key_Escape, 0, ""); return true; }
    if ((mods === Qt.MetaModifier && k === Qt.Key_C) || (mods === Qt.ControlModifier && k === Qt.Key_Insert)) return cleanSelection();
    if ((mods & ~Qt.ShiftModifier) !== Qt.MetaModifier) return false;
    if (k === Qt.Key_G) {
      // Find, as the Herdr app's Super+G: an older module has no find, and the key goes to the program.
      if (typeof screen.find !== "function") return false;
      if (!finding || !findField.activeFocus) openFind();
      else seek(event.modifiers & Qt.ShiftModifier ? -1 : 1);
      return true;
    }
    if (k === Qt.Key_Equal || k === Qt.Key_Plus) zoom(1);
    else if (k === Qt.Key_Minus || k === Qt.Key_Underscore) zoom(-1);
    else if (k === Qt.Key_0 || k === Qt.Key_ParenRight) zoom(0);
    else if (k === Qt.Key_BracketLeft || k === Qt.Key_BraceLeft) stepAgent(-1);
    else if (k === Qt.Key_BracketRight || k === Qt.Key_BraceRight) stepAgent(1);
    else return false;
    return true;
  }

  readonly property alias stream: stream
  readonly property alias screen: screen
  readonly property string target: link !== "" ? link : host !== "" && terminal !== "" ? host + "/" + terminal : ""

  readonly property var colors: Theme.neon ? {
    fg: "#F4EEFF", bg: "#12101C", cursor: "#B48CFF", selection: "#3A2B66",
    ansi: ["#1C1830", "#FF5C7A", "#A8F05A", "#FFC247", "#6FA8FF", "#B48CFF", "#3FE0F0", "#F4EEFF",
           "#584E82", "#FF7591", "#B8F573", "#FFD166", "#89BDFF", "#C9A8FF", "#6BEBF7", "#FFFFFF"],
  } : Theme.consoleStyle && Theme.dark ? {
    fg: "#D7DBE3", bg: "#121418", cursor: "#8FB4FF", selection: "#2D3B55",
    ansi: ["#1A1D23", "#FF8F80", "#86E08F", "#FFD36B", "#8FB4FF", "#C9A8FF", "#6FD6C8", "#D7DBE3",
           "#5C6577", "#FFA599", "#9EE8A6", "#FFDF8E", "#A8C6FF", "#D9C0FF", "#8CE3D8", "#FFFFFF"],
  } : {
    fg: "#E4E8F2", bg: "#1B1E2B", cursor: "#89B4FA", selection: "#3B4F7A",
    ansi: ["#1F2433", "#F38BA8", "#A6E3A1", "#F9E2AF", "#89B4FA", "#CBA6F7", "#94E2D5", "#E4E8F2",
           "#5B6683", "#F38BA8", "#A6E3A1", "#F9E2AF", "#89B4FA", "#CBA6F7", "#94E2D5", "#FFFFFF"],
  }

  // Whether a person just asked for this session (TerminalOverlay.takeAsked), so a closed one is started again.
  property var takeAsked: () => false
  function restart(asked) {
    stream.stop();
    if (live && target !== "") stream.start(false, asked === true || takeAsked());
  }
  // Words put in DRAFTS for the session on show, from its own window.
  function rereadDraft() { compose.text = drafts?.[target] ?? ""; }
  onTargetChanged: { restart(); compose.text = drafts?.[target] ?? ""; if (finding) closeFind(); typing = false; }
  onLiveChanged: restart()
  // Once the screen has the new colours, as it takes them when it starts afresh.
  onColorsChanged: Qt.callLater(restart)

  // The screen's own dark ground, in every look (docs/interfaces.org); what stands under it is on the page.
  Rectangle {
    id: ground
    objectName: "terminalGround"
    anchors.fill: parent
    anchors.bottomMargin: room.anchors.bottomMargin > 10 ? room.anchors.bottomMargin - 6 : 0
    color: pane.colors.bg
    radius: Theme.consoleStyle ? 0 : 8
    border.width: Theme.dark ? 1 : 0; border.color: Theme.rule
  }

  // The grid's room.
  Item {
    id: room
    anchors.fill: parent
    anchors.margins: 10
    // Clear of a one-line compose bar; a longer draft grows the bar over the grid rather than resizing it.
    anchors.bottomMargin: pane.composing ? pane.composeBottom + compose.oneLine + compose.suggestTray + 14 + (pane.showingSaid ? saidStrip.height + 6 : 0) : pane.tooling ? pane.composeBottom + tools.oneLine + 14 : 10
    // Where it is in the window, and the window's physical pixels to one of these.
    readonly property point at: { let x = 0, y = 0; for (let i = room; i; i = i.parent) { x += i.x; y += i.y; } return Qt.point(x, y); }
    readonly property real ratio: pane.Window.window?.devicePixelRatio ?? 1
  }
  // The page's list is sliding in or out: the screen keeps its columns until it is there, or the program would be told a new
  // size, and redraw, with every step.
  property bool sliding: false
  property real screenRoom: 0
  Binding { target: pane; property: "screenRoom"; value: room.width; when: !pane.sliding; restoreMode: Binding.RestoreNone }
  // The grid is a picture drawn at the display's own resolution, so it stays sharp only where its edges meet physical
  // pixels; anywhere else the whole of it is resampled (Jon, 2026-12-14: blurry once June drew at 1.15). Qt rounds its
  // size too, so that is whole in both measures (terminal.mjs wholeLength), a few pixels into the margins at most.
  TerminalScreen {
    id: screen
    objectName: "terminalScreen"
    x: Math.round(room.at.x * room.ratio) / room.ratio - room.at.x + room.x
    y: Math.round(room.at.y * room.ratio) / room.ratio - room.at.y + room.y
    width: Terms.wholeLength(pane.screenRoom + 6, room.ratio)
    height: Terms.wholeLength(room.height + 4, room.ratio)
    fontFamily: "CommitMono"
    fontSize: pane.fontSize
    // Before the screen encodes the key for the program.
    Keys.onPressed: event => {
      if (pane.appKey(event) || pane.screenKey(event)) { event.accepted = true; return; }
      // The toolbar's Ctrl or Meta, held for this key.
      const lone = [Qt.Key_Shift, Qt.Key_Control, Qt.Key_Alt, Qt.Key_Meta, Qt.Key_Super_L, Qt.Key_Super_R, Qt.Key_AltGr].includes(event.key);
      if (pane.sticky !== 0 && !lone) { pane.tool(event.key, event.modifiers, event.text); event.accepted = true; }
    }
    foreground: pane.colors.fg
    background: pane.colors.bg
    cursorColor: pane.colors.cursor
    // A find's match in amber under dark text, as a browser's find shows it (Jon, 2026-12-10: the selection's colour
    // was too faint). A module without selectionText keeps each cell's light text, so it gets a darker amber.
    selectionColor: !pane.finding ? pane.colors.selection : ("selectionText" in screen) ? "#FFC857" : "#A15C00"
    Component.onCompleted: {
      if ("selectionText" in screen) screen.selectionText = Qt.binding(() => pane.finding ? "#14161F" : "transparent");
      if ("localSelection" in screen) screen.localSelection = Qt.binding(() => pane.modal);
    }
    // A click on the grid types into the program, as in any terminal (Jon, 2026-12-10); a drag still selects, and
    // keeps the mode. Before the screen's own handling, which takes focus and may report the click to the program.
    TapHandler {
      gesturePolicy: TapHandler.DragThreshold
      grabPermissions: PointerHandler.ApprovesTakeOverByAnything
      onTapped: {
        const strip = saidThumbs.pictures();
        const samples = screen.pictureSamples?.(strip.map(tile => tile.image));
        const tapped = screen.tappedPicture?.();
        if (!tapped?.set) { pane.toProgram(); return; }
        const known = Array.from(tapped.set, e => Object.assign({}, e, originals.found[String(e.terminalKey ?? "")] ?? {}));
        const item = Object.assign({}, known[tapped.at], { set: known, at: tapped.at });
        if (samples?.length === 2) {
          const matches = Board.terminalOriginals(Array.from(samples[0]), Array.from(samples[1]));
          const set = known.map((entry, i) => {
            const tile = strip[matches[i]];
            return tile ? Object.assign({}, entry, { originalUrl: tile.url, name: tile.modelData.name }) : entry;
          });
          pane.previewMedia(Object.assign({}, set[item.at], { set, at: item.at }));
          originals.seek(set);
        } else { pane.previewMedia(item); originals.seek(item.set); }
      }
      onDoubleTapped: if (!("localSelection" in screen) && pane.modal && !screen.hasSelection && screen.activeFocus) stream.expectCopy()
    }
    // Older modules fill only the primary selection and let the TUI take the drag.
    // Copy their local selection or listen for a clipboard write from the TUI.
    PointHandler {
      enabled: !("localSelection" in screen)
      acceptedButtons: Qt.LeftButton
      property bool dragged: false
      onPointChanged: if (active && (Math.abs(point.position.x - point.pressPosition.x) >= screen.cellWidth ||
                                    Math.abs(point.position.y - point.pressPosition.y) >= screen.cellHeight)) dragged = true
      onActiveChanged: {
        if (active) { stream.cancelCopy(); dragged = false; return; }
        if (screen.hasSelection) {
          const text = screen.selectedText();
          if (text) Quickshell.clipboardText = text;
        } else if (dragged && pane.modal && screen.activeFocus) {
          stream.expectCopy();
        }
      }
    }
    // A drag or a double or triple click that selected, once the screen has copied it.
    PointHandler {
      enabled: pane.modal
      acceptedButtons: Qt.LeftButton
      onActiveChanged: {
        if (active) pane.block = (point.modifiers & Qt.AltModifier) !== 0;
        else if (!pane.finding) Qt.callLater(pane.cleanSelection);
      }
    }
    onActiveFocusChanged: if (!activeFocus) stream.cancelCopy()
    ansi: pane.colors.ansi
    // The first size is known only once laid out; start then.
    onGridChanged: if (cols > 0 && pane.live && pane.target !== "" && stream.state === "idle") stream.start(false)
  }

  TerminalStream {
    id: stream
    onCopyText: text => { if (screen.activeFocus && pane.live) Quickshell.clipboardText = text; }
    url: pane.url
    token: pane.token
    screen: screen
    link: pane.link
    host: pane.host
    terminal: pane.terminal
    onLeave: pane.leave()
    onPreview: (path, host) => {
      if (pane.mediaBase === "") return;
      const kind = Board.mediaKind(path);
      if (kind === "") return;
      const name = path.slice(path.lastIndexOf("/") + 1);
      const from = host || stream.attachedHost || pane.mediaHost;
      pane.previewMedia(Board.mediaPreview({ path, kind, name }, Board.mediaUrl(pane.mediaBase, from, path)));
    }
    onEvidence: (line, path) => {
      if (pane.evidenceBase === "") return;
      const url = Evidence.evidenceUrl(pane.evidenceBase, { line, path });
      if (url !== "") pane.previewMedia({ kind: "evidence", url, name: "Recall" });
    }
  }

  // The find bar (Super+G, or g in NORMAL): the match on show is the selection, scrolled into view; Enter goes older,
  // Shift+Enter newer, Escape ends it and gives the grid the keyboard. In an agent's terminal Enter instead gives NORMAL
  // the keyboard with the matches kept: n and p step older and newer, Esc ends it (Jon, 2026-12-10).
  property bool finding: false
  property var found: ({ total: 0, index: -1 })
  function openFind() {
    finding = true;
    findField.selectAll();
    findField.forceActiveFocus();
    if (findField.text !== "") seek(0);
  }
  function seek(step) { found = screen.find(findField.text, step); }
  function closeFind() {
    if (typeof screen.find === "function") screen.find("", 0);
    finding = false;
    found = ({ total: 0, index: -1 });
    screen.forceActiveFocus();
  }

  Rectangle {
    objectName: "terminalFind"
    visible: pane.finding
    z: 2
    anchors.top: parent.top; anchors.right: parent.right; anchors.margins: 12
    width: Math.min(parent.width - 24, 340)
    height: 38
    radius: 8
    color: Theme.surface
    border.color: findField.activeFocus ? Theme.action : Theme.rule
    TextField {
      id: findField
      objectName: "terminalFindField"
      anchors.left: parent.left; anchors.leftMargin: 12
      anchors.right: findCount.left; anchors.rightMargin: 8
      anchors.verticalCenter: parent.verticalCenter
      placeholderText: "find"
      placeholderTextColor: Theme.surfaceMuted
      color: Theme.surfaceInk
      selectionColor: Qt.alpha(Theme.action, 0.35)
      font.family: "CommitMono"; font.pixelSize: 13
      background: null
      padding: 0
      onTextChanged: if (pane.finding) pane.seek(0)
      Keys.onPressed: event => {
        if (pane.appKey(event)) { event.accepted = true; return; }
        if (event.key === Qt.Key_Escape) { pane.closeFind(); event.accepted = true; }
        else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
          if (pane.modal && !(event.modifiers & Qt.ShiftModifier)) { pane.typing = false; screen.forceActiveFocus(); }
          else pane.seek(event.modifiers & Qt.ShiftModifier ? -1 : 1);
          event.accepted = true;
        }
      }
    }
    Text {
      id: findCount
      objectName: "terminalFindCount"
      anchors.right: parent.right; anchors.rightMargin: 12
      anchors.verticalCenter: parent.verticalCenter
      color: Theme.surfaceMuted
      font.family: "CommitMono"; font.pixelSize: 12
      text: findField.text === "" ? "" : pane.found.total === 0 ? "no matches" : (pane.found.index + 1) + " of " + pane.found.total
    }
  }

  // Through the session's history, where the program leaves it to the terminal: one with a screen or a mouse of its own
  // has none here. The module says nothing when it moves, so it is asked while the bar shows.
  ScrubBar {
    id: sweep
    objectName: "terminalScrub"
    property var extent: ({ total: 1, offset: 0, len: 1 })
    function read() { const e = screen.extent(); if (e.total !== extent.total || e.offset !== extent.offset || e.len !== extent.len) extent = e; }
    visible: typeof screen.extent === "function"
    field: screen
    ink: pane.colors.fg
    rest: Qt.alpha(pane.colors.fg, 0.7)
    anchors { right: parent.right; top: parent.top; bottom: ground.bottom; topMargin: 4; bottomMargin: 6 }
    orientation: Qt.Vertical
    size: extent.total > 0 ? extent.len / extent.total : 1
    Timer { interval: 50; repeat: true; triggeredOnStart: true; running: sweep.visible && (sweep.over || sweep.pressed); onTriggered: sweep.read() }
    Binding { target: sweep; property: "position"; value: sweep.extent.offset / Math.max(1, sweep.extent.total); when: !sweep.pressed; restoreMode: Binding.RestoreNone }
    onPositionChanged: if (pressed) screen.scrollTo(Math.round(position * extent.total))
  }

  // herdr-core hears that this viewer is in use while the grid or the compose bar has the keyboard; a move between
  // the two is one change, not a blur and a focus.
  readonly property bool engaged: screen.activeFocus || compose.fieldFocused || findField.activeFocus
  onEngagedChanged: Qt.callLater(reportFocus)
  function reportFocus() { stream?.focus?.(engaged); }

  // The words as one paste, then Enter a moment later, as the phone sends them (TerminalView.kt send).
  function sendWords(words) {
    const t = String(words ?? "").replace(/\s+$/, "");
    if (t === "" || !stream.attached) return false;
    screen.paste(t);
    enterLater.restart();
    rereadSaid.restart();
    if (drafts) delete drafts[target];
    return true;
  }
  Timer { id: enterLater; interval: 60; onTriggered: screen.press(Qt.Key_Return, 0, "\r") }

  EditorBar {
    id: tools
    objectName: "editorBar"
    visible: pane.tooling
    width: Math.min(parent.width - 20, Theme.stripWidth - 32)
    anchors.horizontalCenter: parent.horizontalCenter
    anchors.bottom: parent.bottom
    anchors.bottomMargin: pane.composeBottom
    sticky: pane.sticky
    onToggle: modifier => { pane.sticky ^= modifier; screen.forceActiveFocus(); }
    onKey: (key, mods, text) => pane.tool(key, mods, text)
    onCommand: name => { pane.sticky = 0; pane.command(name); screen.forceActiveFocus(); }
    onRaw: bytes => {
      pane.sticky = 0;
      stream.send(Array.from(bytes, c => c.charCodeAt(0)), false);
      screen.forceActiveFocus();
    }
  }
  // What the last reply showed, over the compose bar; a long draft grows over it.
  Item {
    id: saidStrip
    objectName: "terminalSaidMedia"
    visible: pane.showingSaid
    width: compose.width
    height: saidThumbs.implicitHeight
    anchors.horizontalCenter: parent.horizontalCenter
    anchors.bottom: parent.bottom
    anchors.bottomMargin: pane.composeBottom + compose.oneLine + compose.suggestTray + 6
    MediaThumbs {
      id: originals
      // The tapped copies' keys in order, "" for one whose original is known; none while nothing is sought.
      property var keys: []
      // Originals found before, by key, so another press shows them at once.
      property var found: ({})
      property int most: 8
      property string tried: ""
      visible: false; compact: true
      base: pane.mediaBase
      host: pane.mediaHost
      refs: keys.length > 0 ? pane.sentPictures.slice(0, most) : []
      function seek(set) {
        keys = Array.from(set, e => e.originalUrl ? "" : String(e.terminalKey ?? ""));
        most = 8; tried = "";
        if (!keys.some(k => k !== "")) { keys = []; return; }
        pane.wantPictures();
        giveUp.restart();
      }
      // The newest eight first, then eight more at a time.
      function look() {
        const tiles = pictures();
        if (tiles.length === 0 || tiles.some(t => t.image.status === Image.Loading || t.image.status === Image.Null)) return;
        const now = tiles.map(t => t.url).join("\n");
        if (now === tried) return;
        tried = now;
        const more = most < Math.min(32, pane.sentPictures.length);
        const ready = tiles.filter(t => t.image.status === Image.Ready);
        const samples = ready.length > 0 ? screen.pictureSamples?.(ready.map(t => t.image)) : null;
        if (samples?.length === 2) Board.sessionOriginals(Array.from(samples[0]), Array.from(samples[1]), more).forEach((n, i) => {
          if (n < 0 || !keys[i]) return;
          found[keys[i]] = { originalUrl: ready[n].url, name: ready[n].modelData.name };
          pane.foundPicture(keys[i], ready[n].url, ready[n].modelData.name);
          keys[i] = "";
        });
        if (!keys.some(k => k !== "")) keys = [];
        else if (more) most += 8;
      }
      Timer { interval: 100; repeat: true; running: originals.keys.length > 0; onTriggered: originals.look() }
      Timer { id: giveUp; interval: 20000; onTriggered: originals.keys = [] }
    }
    MediaThumbs {
      id: saidThumbs
      compact: true
      width: parent.width - 28
      // Keep only pictures decoded when the strip is hidden. It takes no space in a separate window.
      refs: pane.showingSaid ? pane.said.refs : pane.live ? pane.said.refs.filter(r => r.kind === "picture") : []
      base: pane.mediaBase
      host: pane.mediaHost
      onOpened: item => pane.previewMedia(item)
    }
    Text {
      objectName: "terminalSaidPutAway"
      anchors.right: parent.right
      anchors.top: parent.top
      text: "✕"
      font.pixelSize: 14
      color: Theme.pageInk
      opacity: away.containsMouse ? 1 : 0.6
      MouseArea { id: away; anchors.fill: parent; anchors.margins: -6; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: pane.putAway = pane.said.key }
    }
  }
  TerminalCompose {
    id: compose
    objectName: "terminalCompose"
    visible: pane.composing
    // As wide as the chat's composer (the strip less its 16 px margins), centred as the strip is.
    width: Math.min(parent.width - 20, Theme.stripWidth - 32)
    anchors.horizontalCenter: parent.horizontalCenter
    anchors.bottom: parent.bottom
    anchors.bottomMargin: pane.composeBottom
    placeholder: "to " + (pane.agentName || stream.agent || "agent").toLowerCase() + "…"
    canSend: stream.attached
    imageDirs: pane.imageDirs
    send: words => pane.sendWords(words)
    history: pane.sentHistory
    suggestion: pane.suggestion
    suggestions: pane.suggestions
    prompts: pane.prompts
    ear: pane.ear
    reply: pane.reply
    replyVerb: pane.replyVerb
    onCopyReply: Quickshell.clipboardText = pane.reply
    onHearReply: pane.hearReply()
    onFieldFocusedChanged: if (fieldFocused) pane.wantMessages()
    appKey: event => pane.appKey(event)
    pasteFiles: () => {
      if (typeof screen.clipboardFiles !== "function") return false;
      const files = Array.from(screen.clipboardFiles());
      if (files.length === 0) return false;
      pane.sendFiles(files);
      compose.focusInput();
      return true;
    }
    onAttach: urls => { pane.dropFiles(urls); compose.focusInput(); }
    onLeave: { pane.typing = false; screen.forceActiveFocus(); }
    onToProgram: pane.toProgram()
    onNoted: text => { pane.note = text; noteFade.restart(); }
    onTextChanged: if (pane.drafts && pane.target !== "") pane.drafts[pane.target] = text
  }
  // A swipe on the bar goes through the sessions, or in the editor its buffers.
  BarSwipe {
    objectName: "terminalBarSwipe"
    anchors.fill: bar
    bar: pane.tooling ? tools : compose
    visible: bar.visible
    enabled: pane.tooling || compose.text === ""
    can: way => pane.tooling || pane.canStep
    onStep: way => { if (pane.tooling) { pane.sticky = 0; pane.command(way > 0 ? "next" : "previous"); } else pane.stepAgent(way); }
  }

  // Files dropped on the terminal go to its machine (stream.put); each landed path is pasted, quoted when it needs it,
  // with a space after, as the phone does (TerminalView.kt pastePath).
  property int sending: 0
  property string note: ""
  function pastePath(path) {
    const plain = /^[A-Za-z0-9\/._+~@-]+$/.test(path);
    screen.paste(plain ? path : "'" + path.replace(/'/g, "'\\''") + "'");
    screen.press(Qt.Key_Space, 0, " ");
  }
  // An older module, before readFile: drops wait for the desktop's next update.
  readonly property bool canDrop: typeof screen.readFile === "function"
  function dropFiles(urls) { sendFiles(Array.from(urls).map(url => screen.readFile(url))); }
  // A paste whose clipboard held a screenshot or copied files (Super+V, Shift+Insert, Ctrl+V). An older module has no
  // such signal, so the connection tolerates its absence.
  Connections {
    target: screen
    ignoreUnknownSignals: true
    function onFilesPasted(files) { pane.sendFiles(Array.from(files)); }
    function onLinkClicked(text) {
      // A picture, video, recording or PDF opens in the preview here, as on the task sheet; any other link as before.
      const url = Terms.linkIn(text);
      const media = pane.mediaBase === "" ? null : Board.mediaAt(url?.startsWith("file:") ? url.slice(5) : String(text ?? "").trim(), 0, pane.mediaDir);
      if (media) { pane.previewMedia(Board.mediaPreview(media, Board.mediaUrl(pane.mediaBase, pane.mediaHost, media.path))); return; }
      if (url) pane.openLink(url);
    }
  }
  function sendFiles(files) {
    for (const file of files) {
      if (file.error) { note = file.name + ": " + file.error; noteFade.restart(); continue; }
      sending++;
      note = "sending " + file.name + "…";
      stream.put(file.name, file.data, (path, error) => {
        sending--;
        if (path) { pastePath(path); if (sending === 0) note = ""; }
        else { note = file.name + ": " + error; noteFade.restart(); }
      });
    }
    screen.forceActiveFocus();
  }
  Timer { id: noteFade; interval: 5000; onTriggered: if (pane.sending === 0) pane.note = "" }
  DropArea {
    id: drop
    anchors.fill: parent
    keys: ["text/uri-list"]
    onEntered: d => { d.accepted = d.hasUrls && stream.attached && pane.canDrop; }
    onDropped: d => { if (d.hasUrls) { d.acceptProposedAction(); pane.dropFiles(d.urls); } }
  }
  Rectangle {
    objectName: "terminalDropHint"
    anchors.fill: parent
    visible: drop.containsDrag
    color: "transparent"
    border.color: pane.colors.cursor
    border.width: 2
    radius: 6
  }
  Rectangle {
    objectName: "terminalNote"
    visible: pane.note !== ""
    anchors.horizontalCenter: parent.horizontalCenter
    anchors.bottom: parent.bottom
    anchors.bottomMargin: pane.composing ? compose.height + 22 : pane.tooling ? tools.height + 22 : 22
    width: noteText.implicitWidth + 24
    height: noteText.implicitHeight + 12
    radius: height / 2
    color: Qt.rgba(0, 0, 0, 0.55)
    Text { id: noteText; anchors.centerIn: parent; color: pane.colors.fg; font.family: "CommitMono"; font.pixelSize: 13; text: pane.note }
  }

  // While it connects, or once it has ended: why, over the screen.
  Rectangle {
    objectName: "terminalStatus"
    visible: stream.state === "connecting" || stream.state === "dropped" || stream.state === "closed"
    anchors.horizontalCenter: parent.horizontalCenter
    anchors.top: parent.top
    anchors.topMargin: 14
    height: statusText.implicitHeight + 12
    radius: height / 2
    color: Qt.rgba(0, 0, 0, 0.55)
    // Once it has ended: a session starts again, and any other terminal is tried again.
    width: statusRow.implicitWidth + 24
    Row {
      id: statusRow
      anchors.centerIn: parent
      spacing: 12
    Text {
      id: statusText
      color: pane.colors.fg
      font.family: "CommitMono"
      font.pixelSize: 13
      text: stream.state === "connecting" ? (stream.reopening ? "reopening the session…" : "connecting…")
        : stream.state === "dropped" ? "reconnecting" + (stream.reason ? ": " + stream.reason : "…")
        : stream.reason || "closed"
    }
    Text {
      objectName: "terminalRetry"
      visible: stream.state === "closed"
      text: pane.link !== "" ? "reopen" : "try again"
      color: pane.colors.cursor
      font.family: "CommitMono"
      font.pixelSize: 13
      MouseArea { anchors.fill: parent; anchors.margins: -6; cursorShape: Qt.PointingHandCursor; onClicked: pane.restart(true) }
    }
    }
  }

  Component.onDestruction: stream.stop()
}
