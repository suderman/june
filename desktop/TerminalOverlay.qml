// The Terminal tab on the desktop: an agent's live terminal inside June, over everything in the panel until closed, as
// the phone's Terminal page has it (see "Embedded terminal" in docs/interfaces.org). A line names the agent, with "Open in
// Herdr" to show the same session in the Herdr app, and ≡ for the list of them all (TerminalList.qml), which both of the
// page's surfaces share.
// Closing, or the panel hiding, only detaches; the agent keeps running. The terminal itself (TerminalPane.qml) needs the
// JuneTerminal module from the june-desktop package; without it `unavailable` fires and the shell opens Herdr instead.
// Under the line, the shown session's task strip (its key and title) opens the task on the open page, and Esc there
// comes back to it.
import QtQuick
import QtQuick.Controls
import QtQuick.Shapes
import Quickshell
import "hints.mjs" as Hints
import "keys.mjs" as KeyNav
import "desktop.mjs" as Desktop
import "terminal.mjs" as Terms
import "board.mjs" as Board

Item {
  id: overlay

  property string url: ""
  property var token: null
  // The agents board, as the shell holds it.
  property var board: null
  property bool open: false
  // Whether the panel is on screen: the stream detaches while it is not.
  property bool live: true
  // The terminal on show, {host, terminal, link}; the board's first agent when none was chosen.
  property var target: null
  // The page's list, and where it is laid while this surface is on show; null in a window of its own.
  property var list: null
  readonly property alias sideRoom: sideRoom
  Item { id: sideRoom; anchors.fill: parent; z: 30 }
  // Asking before "Close terminal" ends the program and removes its pane.
  property bool confirming: false
  property bool closing: false
  // The agent on show by name, for the question.
  readonly property string label: current ? current.name + " (" + current.detail + ")" : target?.link ? target.link.replace(/^herdr:/, "") : sessionName()
  function closePane() {
    confirming = false;
    const s = pane?.stream;
    if (!s) return;
    closing = true;
    pane.note = "closing pane…";
    const key = pane.target;
    const next = agents.find(a => !Terms.isTarget(a, target)) ?? null;
    s.kill(error => {
      closing = false;
      if (error) { if (pane) pane.note = "close failed: " + error; return; }
      delete drafts[key];
      if (pane) pane.note = "";
      if (next) choose(next);
      else close();
    });
  }
  // A separate window stays on one session. Its close control can only detach.
  property bool pinned: false
  // A page among the tabs rather than over everything: no dark ground or margins.
  property bool docked: false
  // June's terminal Emacs (src/editor.ts), on the Editor tab: one terminal, no agents to switch between and no Herdr;
  // "Open in Emacs" opens GUI Emacs, and q there (LEAVE) goes back to what was on show.
  property bool editor: false
  signal leave()
  signal guiEditor()
  // The editor's buffers ({name, file, modified, current}, src/editor.ts buffers), newest first; BUFFER asks to show
  // one (NAME) or to save the one on show (SAVE).
  property var buffers: []
  property var hosts: []
  property string activeHost: ""
  signal switchHost(string host)
  signal buffer(string name, bool save)
  // The editor toolbar's buffer commands, by name (june-terminal-commands).
  signal editorCommand(string name)
  // A change made on the task sheet here (shell.qml editTask's answer), for the window's history.
  signal edited(var act)
  readonly property var shownBuffer: buffers.find(b => b.current) ?? null
  // What is written in each terminal's compose bar and not yet sent, by target, while June runs.
  property var drafts: ({})
  /** WORDS begun for session KEY in its own window, ahead of any begun here. */
  function takeDraft(key, words) {
    if (words.trim() === "") return;
    drafts[key] = (drafts[key] ?? "").trim() === "" ? words : words + "\n\n" + drafts[key];
    if (pane?.target === key) pane.rereadDraft();
  }
  // Folders (file: URLs) whose newest image the compose bar's picture button attaches.
  property var imageDirs: []
  // The grid's font size, kept by the shell; ZOOM asks it for a step (0: back to the default).
  property real fontSize: 14
  signal zoom(int step)
  // Alt+1 to 5 inside the terminal: one of June's five pages (TerminalPane.page).
  signal page(int n)
  // Alt+b and Alt+f anywhere in it, and NORMAL's b and f: back and forward (TerminalPane.history, keys.mjs terminalKey).
  signal history(int delta)
  // NORMAL's h and l (keys.mjs terminalKey): out of the terminal, as from any page (stepHorizontal).
  signal move(int delta)
  // NORMAL's ?: the cheatsheet, which the window draws; while it is up the next key puts it away.
  signal help()
  property bool helpOpen: false
  // The NORMAL keys the pane leaves to the overlay: the list, the task, Herdr, closing.
  function normalKey(res) {
    switch (res.action) {
    case "move": move(res.delta); break;
    case "history": history(res.delta); break;
    case "session": stepAgent(res.delta); break;
    case "head": if (agents[res.n - 1]) choose(agents[res.n - 1]); break;
    case "pick": list?.startFind(); break;
    case "task": if ((current?.task ?? "") !== "") openTask(current.task); break;
    case "herdr": if (current) external(current.target.host, current.target.terminal, current.target.link); break;
    case "closePane": if (!pinned && (pane?.stream?.attached ?? false) && !closing) confirming = true; break;
    case "help": help(); break;
    case "hint": showHints(); break;
    case "leave": close(); break;
    }
  }
  // m: a letter on everything clickable, on the terminal's own line and in the list. They take the
  // keys until one is typed, then give them back first, so what it does may move them.
  property var hints: []
  property string hintTyped: ""
  readonly property string helpSheet: ""
  function showHints() {
    const found = (list?.drawer ? [] : Hints.clickables(card, overlay)).concat(list?.up ? Hints.clickables(list.panel, overlay) : []);
    if (found.length === 0) return;
    const codes = KeyNav.hintLabels(found.length);
    found.forEach((h, i) => { h.code = codes[i]; });
    hints = found; hintTyped = "";
    hintKeys.forceActiveFocus();
  }
  function keysBack() { focusScreen(); }
  Item {
    id: hintKeys
    onActiveFocusChanged: if (!activeFocus) overlay.hints = []
    Keys.onPressed: event => {
      event.accepted = true;
      const r = KeyNav.typeHint(overlay.hints, overlay.hintTyped, overlay.shell.keyEv(event));
      if (!r.done) { overlay.hintTyped = r.typed; return; }
      overlay.keysBack();
      if (r.hint) r.hint.press();
    }
  }
  KeyOverlay { anchors.fill: parent; hints: overlay.hints; hintTyped: overlay.hintTyped }
  signal openLink(string url)
  // A session asked for by a link, an agent's row or a start (shell.qml visitSession), which it shows even when the board
  // does not list it yet.
  property var ask: null
  property bool asked: false
  // The file: link June's terminal Emacs was asked to show (shell.qml editInTerminal), for "Open in Emacs", which opens
  // it in GUI Emacs; empty on any other terminal.
  property string editing: ""
  // When a session was asked for: the attach that follows may start it again if it has closed. Good once, and briefly,
  // since both overlays hear each ask and the one not on show must not act on it later.
  property real askedAt: 0
  function takeAsked() {
    const fresh = Date.now() - askedAt < 5000;
    askedAt = 0;
    return fresh;
  }
  onAskChanged: {
    if (!ask) return;
    askedAt = Date.now();
    target = { host: ask.host ?? "", terminal: ask.terminal ?? "", link: ask.link ?? "" };
    editing = ask.edit ?? "";
    asked = true;
    // The same session again, closed since: its target did not change, so nothing else starts it.
    if (open && askedAt > 0 && pane?.stream?.state === "closed") pane.restart();
    Qt.callLater(focusScreen);
  }

  // The session a step back or forward returns to (History.qml), shown as an asked one is, listed or not; its key, for
  // the window's place.
  function showTarget(t) {
    target = t;
    editing = "";
    asked = true;
  }
  readonly property string targetKey: target ? JSON.stringify({ host: target.host ?? "", terminal: target.terminal ?? "", link: target.link ?? "" }) : ""

  signal close()
  // From a window of its own back to June's terminal page.
  signal dock()
  signal external(string host, string terminal, string link)
  signal unavailable()

  // The shell (shell.qml), for the floor's badges and the task sheet's tasks, edits and headings; null leaves both out.
  property var shell: null
  // What to say to the agent next, when the pencil in its compose bar asks.
  Prompts {
    id: prompter
    able: !overlay.editor && overlay.worker !== null && overlay.shell?.suggestsSessions === true
    to: overlay.worker ? { host: overlay.worker.host, terminal: overlay.worker.terminal } : null
    about: overlay.worker ? [overlay.worker.host, overlay.worker.terminal, overlay.worker.session ?? "", overlay.worker.said?.at ?? ""].join("|") : ""
    offered: overlay.worker?.suggestions ?? (overlay.worker?.suggestion ? [overlay.worker.suggestion] : [])
    send: (request, done) => overlay.shell.suggest(request, done)
  }
  // In the list's order, which [ and ] and the digits follow.
  readonly property var agents: editor ? [] : Terms.inGroups(Terms.floorAgents(Terms.terminalAgents(board), shell?.agentsView ?? null))
  property var workspace: null
  function openTask(key) { workspace?.open(key, "terminal"); }
  readonly property var current: agents.find(a => Terms.isTarget(a, target)) ?? null
  readonly property var pane: paneLoader.item
  // The session's own words, for copying a selection as the agent wrote it (TerminalPane.messages).
  readonly property string sessionTerminal: target?.terminal || (speaker?.terminal ?? "")
  readonly property string sessionHost: target?.host || (speaker?.host ?? "")
  readonly property string threadKey: sessionTerminal !== "" ? "terminal|" + sessionHost + "|" + sessionTerminal : ""
  function readThread() { if (threadKey !== "") shell?.fetchThread({ key: threadKey, host: sessionHost, terminal: sessionTerminal, live: true }); }
  readonly property var messages: editor ? [] : Terms.sessionMessages(board, target, shell?.threads?.[threadKey] ?? null)
  // The board's worker in the terminal on show, and the media its last reply names, kept while that stays the same so
  // the thumbnails are not made again with every board.
  readonly property var worker: {
    if (editor) return null;
    const workers = typeof board?.workers?.length === "number" ? Array.from(board.workers) : [];
    return workers.find(w => w && w.host === target?.host && w.terminal === target?.terminal) ?? null;
  }
  // Whose pictures these are. Opened from a task, or in a separate window with no agent picker, the terminal has just a
  // session link, and the board says whose it is.
  readonly property var speaker: editor ? null : worker ?? Array.from((pinned ? shell?.agentsBoard?.workers : board?.workers) ?? []).find(w => w && (!target?.host || w.host === target.host) && Terms.isTarget({
    target: { link: w.herdrLink, host: w.host, terminal: w.terminal }, session: w.session
  }, target)) ?? null
  readonly property var saidNow: Board.saidMedia(speaker)
  property var saidShown: ({ key: "", refs: [] })
  onSaidNowChanged: if (saidNow.key !== saidShown.key) saidShown = saidNow
  readonly property var dots: ({ working: "#89B4FA", blocked: "#F38BA8", done: "#A6E3A1", waiting: "#F9E2AF", other: "#5B6683" })

  function statusDot(status) {
    const s = pane?.stream?.state ?? "";
    if (s === "connecting" || s === "dropped") return dots.waiting;
    if (s === "closed") return dots.other;
    return dots[status] ?? dots.other;
  }
  function choose(agent) {
    target = agent.target;
    asked = false;
    editing = "";
    focusScreen();
  }
  // A session the board does not list: what its link and the attach say.
  function sessionName() {
    const s = pane?.stream;
    if (s?.attachedHost && s?.attachedTerminal) return (s.agent ? s.agent[0].toUpperCase() + s.agent.slice(1) + " · " : "") + s.attachedHost + "/" + s.attachedTerminal;
    const m = /^herdr:([^/]+)\/([a-z]+):/.exec(target?.link ?? "");
    return m ? m[2][0].toUpperCase() + m[2].slice(1) + " · " + m[1] : "Session";
  }
  // The agent BY places from the one on show in the list's order, wrapping round; on the Editor tab, cycles hosts.
  function stepAgent(by) {
    if (editor) {
      if (hosts.length < 2) return;
      const cur = activeHost || hosts[0] || "";
      const at = Math.max(0, hosts.indexOf(cur));
      switchHost(hosts[(at + by + hosts.length) % hosts.length]);
      return;
    }
    if (agents.length === 0) return;
    const at = agents.findIndex(a => Terms.isTarget(a, target));
    choose(agents[((at < 0 ? (by > 0 ? -1 : 0) : at) + by + agents.length) % agents.length]);
  }
  function focusScreen() { if (pane?.screen) pane.screen.forceActiveFocus(); }
  // The editor's line: the frame's title when Emacs sets one, else the file it was asked to show.
  function editorName() {
    const t = String(pane?.screen?.title ?? "").trim();
    if (t !== "" && !/^emacs(client)?$/i.test(t)) return "Emacs · " + t;
    const file = /([^\/]+?)(?:::.*)?$/.exec(editing.replace(/^file:(\/\/)?/, ""));
    return editing !== "" && file ? "Emacs · " + decodeURIComponent(file[1]) : "Emacs";
  }

  visible: open
  onOpenChanged: {
    if (open) console.info("terminal overlay: board", board === null ? "null" : typeof board, "workers", board?.workers?.length ?? "none", "agents", agents.length);
    if (open && !current && !asked && agents.length > 0) target = agents[0].target;
    if (open) { if (pane) pane.typing = false; Qt.callLater(focusScreen); }
  }

  Rectangle { anchors.fill: parent; color: "#000000"; opacity: 0.86; visible: !overlay.docked }
  // A click on the ground closes it; one on the terminal or its line does not.
  MouseArea { anchors.fill: parent; enabled: !overlay.docked; onClicked: overlay.close() }

  Rectangle {
    id: card
    objectName: "terminalCard"
    anchors.fill: parent
    anchors.topMargin: overlay.docked ? 0 : 20; anchors.bottomMargin: overlay.docked ? 0 : 20
    anchors.leftMargin: overlay.docked ? Math.max(0, (overlay.list?.taken ?? 0) - 1) : 24; anchors.rightMargin: overlay.docked ? 0 : 24
    radius: overlay.docked ? 0 : 10
    color: "#1B1E2B"
    border.width: overlay.docked ? 0 : 1; border.color: Qt.rgba(1, 1, 1, 0.08)
    MouseArea { anchors.fill: parent; onClicked: overlay.focusScreen() }

    // The line naming the agent, then the way out to Herdr and the close.
    Item {
      id: line
      anchors.top: parent.top; anchors.left: parent.left; anchors.right: parent.right
      anchors.margins: 10
      height: 34

      LineButton { id: listButton; objectName: "terminalListButton"; visible: overlay.list !== null; anchors.verticalCenter: parent.verticalCenter; symbol: "≡"; label: overlay.list?.up ? "Hide the list" : "Show the list"; onClicked: overlay.list.flip() }
      Item {
        objectName: "terminalName"
        anchors.left: parent.left; anchors.leftMargin: listButton.visible ? listButton.width : 0
        anchors.right: buttons.left; anchors.rightMargin: 12
        height: parent.height
        clip: true
        Row {
          id: switcherRow
          anchors.left: parent.left; anchors.leftMargin: 12; anchors.verticalCenter: parent.verticalCenter
          spacing: 8
          Rectangle { visible: !overlay.editor; width: 9; height: 9; radius: 4.5; anchors.verticalCenter: parent.verticalCenter; color: overlay.statusDot(overlay.current?.status ?? "") }
          Text {
            text: overlay.editor ? (overlay.shownBuffer ? overlay.shownBuffer.name + (overlay.shownBuffer.modified ? " ●" : "") : overlay.editorName()) : overlay.current ? overlay.current.name : overlay.asked ? overlay.sessionName() : overlay.agents.length ? "Choose an agent" : "No agent terminals"
            color: "#E4E8F2"; font.family: "CommitMono"; font.pixelSize: 14; font.bold: true
            anchors.verticalCenter: parent.verticalCenter
          }
          Text {
            visible: overlay.current !== null
            text: overlay.current ? overlay.current.detail + (overlay.current.folder ? " · " + overlay.current.folder : "") : ""
            color: "#8A93A5"; font.family: "CommitMono"; font.pixelSize: 13
            anchors.verticalCenter: parent.verticalCenter
            elide: Text.ElideRight
          }
          Text {
            visible: overlay.editor && (overlay.shownBuffer?.file ?? "") !== ""
            text: overlay.shownBuffer?.file ?? ""
            color: "#8A93A5"; font.family: "CommitMono"; font.pixelSize: 13
            anchors.verticalCenter: parent.verticalCenter
          }
        }
      }

      // A window of its own is moved by its line.
      DragHandler { target: null; enabled: overlay.pinned; onActiveChanged: if (active) overlay.Window.window.startSystemMove() }
      Row {
        id: buttons
        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
        spacing: 4
        // Where the keys go: June's (NORMAL), the compose bar's (INSERT) or the program's (DIRECT, Esc back).
        Rectangle {
          objectName: "terminalMode"
          readonly property string mode: overlay.pane?.mode ?? ""
          visible: mode !== "" && (overlay.pane?.engaged ?? false)
          anchors.verticalCenter: parent.verticalCenter
          width: modeText.implicitWidth + 16; height: 22
          radius: Theme.consoleStyle ? 0 : 11
          color: mode === "normal" ? Qt.rgba(1, 1, 1, 0.06) : Qt.alpha(overlay.pane?.colors?.cursor ?? "#89B4FA", 0.22)
          Text {
            id: modeText
            anchors.centerIn: parent
            text: parent.mode === "direct" ? "DIRECT · esc" : parent.mode.toUpperCase()
            color: parent.mode === "normal" ? "#8A93A5" : "#E4E8F2"
            font.family: "CommitMono"; font.pixelSize: 11; font.bold: parent.mode !== "normal"
          }
        }
        LineButton {
          objectName: "terminalSave"
          svg: "M17 3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V7l-4-4zm-5 16c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3zm3-10H5V5h10v4z"
          label: "Save " + (overlay.shownBuffer?.name ?? "")
          visible: overlay.editor && (overlay.shownBuffer?.modified ?? false)
          onClicked: overlay.buffer("", true)
        }
        LineButton {
          objectName: "terminalEmacs"
          // Emacs's own E in its disc, as the phone's: the arrow is for June's windows.
          path: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M15.2 7.6c-2.6-.9-5.9-.2-5.9 1.8c0 1.8 2.2 2.2 3.9 2.2c-2.3 0-4.9.7-4.9 2.7c0 2.5 4 2.9 7.3 1.9"
          label: "Open in Emacs"
          visible: overlay.editing !== "" || overlay.editor
          // The buffer on show's file, at the same path here (~/org syncs) or over TRAMP for non-Org files on another
          // host, else the link it was asked to show, else GUI Emacs as it starts.
          onClicked: {
            const file = overlay.editor ? (overlay.shownBuffer?.file ?? "") : "";
            if (file !== "") {
              const host = overlay.activeHost || overlay.hosts[0] || "";
              const local = overlay.shell?.localDevice ?? "";
              const syncedOrg = /^~\/org(?:\/|$)|^\/home\/[^/]+\/org(?:\/|$)/.test(file);
              const target = host !== "" && local !== "" && host !== local && !syncedOrg && !file.startsWith("/ssh:")
                ? "/ssh:" + host + ":" + file
                : file;
              overlay.openLink("external:file:" + target);
            }
            else if (overlay.editing !== "") overlay.openLink("external:" + overlay.editing);
            else overlay.guiEditor();
          }
        }
        LineButton {
          objectName: "terminalHerdr"
          svg: "M2 4h20v16H2zM4 6v12h16V6zM6 9l1.4-1.4 4.4 4.4-4.4 4.4L6 15l3-3zM12 14h6v2h-6z"
          label: "Open in Herdr"
          visible: !overlay.editor && (overlay.current !== null || (overlay.target?.link ?? "") !== "")
          onClicked: overlay.current
            ? overlay.external(overlay.current.target.host, overlay.current.target.terminal, overlay.current.target.link)
            : overlay.external(overlay.pane?.stream?.attachedHost ?? "", overlay.pane?.stream?.attachedTerminal ?? "", overlay.target.link)
        }
        LineButton {
          objectName: "terminalWindow"
          label: "Open in new window or switch to it"
          readonly property string identity: Desktop.frameIdentity(overlay.target?.link || (overlay.pane?.stream?.attached ? overlay.pane.stream.sessionLink : ""))
          symbol: "↗"
          visible: !overlay.pinned && !overlay.editor && !!overlay.shell && identity !== ""
          onClicked: overlay.shell.openFrame(identity)
        }
        LineButton { objectName: "terminalDock"; label: "Show in June"; symbol: "↙"; visible: overlay.pinned; onClicked: overlay.dock() }
        LineButton { objectName: "terminalClose"; label: overlay.pinned ? "Close window" : "Close"; symbol: "×"; visible: overlay.pinned || !overlay.docked; onClicked: overlay.close() }
        // Closing the pane, at the far end (Jon, 2026-12-10): the phone's trash can; never on the editor, whose frame q
        // closes.
        LineButton {
          objectName: "terminalClosePane"
          svg: overlay.closing ? "" : "M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM8 9h8v10H8V9zm7.5-5l-1-1h-5l-1 1H5v2h14V4h-3.5z"
          label: overlay.closing ? "Closing…" : "Close terminal"
          danger: true
          visible: !overlay.pinned && !overlay.editor && ((overlay.pane?.stream?.attached ?? false) || overlay.closing)
          onClicked: if (!overlay.closing) overlay.confirming = true
        }
      }
    }

    // The session's task: its key, title and project; it opens the task.
    Item {
      id: taskStrip
      objectName: "terminalTaskStrip"
      readonly property bool has: !overlay.editor && overlay.shell !== null && (overlay.current?.task ?? "") !== "" && Board.findTask(overlay.workspace?.tasks, overlay.current.task) !== null
      visible: has
      anchors.top: line.bottom; anchors.left: parent.left; anchors.right: parent.right
      anchors.leftMargin: 10; anchors.rightMargin: 10; anchors.topMargin: has ? 4 : 0
      height: has ? 32 : 0
      Rectangle { anchors.fill: parent; radius: Theme.consoleStyle ? 0 : 6; color: stripArea.containsMouse ? Qt.rgba(1, 1, 1, 0.08) : Qt.rgba(1, 1, 1, 0.04) }
      Row {
        x: 8; anchors.verticalCenter: parent.verticalCenter
        width: parent.width - 16 - stripMore.width - 8
        spacing: 8
        StateKey { id: stripKey; size: 18; orgState: overlay.current?.state ?? ""; working: overlay.current?.status === "working"; anchors.verticalCenter: parent.verticalCenter }
        Text {
          id: stripProject
          visible: text !== ""
          anchors.verticalCenter: parent.verticalCenter
          text: overlay.current?.project ?? ""
          color: "#8A93A5"; font.family: "CommitMono"; font.pixelSize: 12
        }
        Text {
          anchors.verticalCenter: parent.verticalCenter
          width: parent.width - stripKey.width - (stripProject.visible ? stripProject.width + 8 : 0) - 8
          elide: Text.ElideRight
          text: overlay.current?.taskTitle ?? ""
          color: "#E4E8F2"; font.pixelSize: 13
        }
      }
      Text {
        id: stripMore
        anchors.right: parent.right; anchors.rightMargin: 10; anchors.verticalCenter: parent.verticalCenter
        text: "task ›"
        color: "#F9E2AF"; font.family: "CommitMono"; font.pixelSize: 12; font.bold: true
      }
      Accessible.role: Accessible.Button
      Accessible.name: "Open task: " + (overlay.current?.taskTitle ?? "")
      MouseArea { id: stripArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: overlay.openTask(overlay.current.task) }
    }

    Loader {
      id: paneLoader
      anchors.top: taskStrip.bottom; anchors.left: parent.left; anchors.right: parent.right; anchors.bottom: parent.bottom
      anchors.margins: 6; anchors.topMargin: 4
      active: overlay.open
      source: "TerminalPane.qml"
      onStatusChanged: if (status === Loader.Error) overlay.unavailable()
      onLoaded: {
        // Before the target, which reads the draft for it.
        item.drafts = overlay.drafts;
        item.takeAsked = () => overlay.takeAsked();
        // Docked, the card ends at the tab bar and the loader's 6 px margin is under it: 2 more puts the bar 8 px
        // above the tab bar, where the chat's composer sits.
        item.composeBottom = Qt.binding(() => overlay.docked ? 2 : 8);
        item.imageDirs = Qt.binding(() => overlay.imageDirs);
        item.fontSize = Qt.binding(() => overlay.fontSize);
        item.zoom.connect(step => overlay.zoom(step));
        if (item.page) item.page.connect(n => overlay.page(n));
        if (item.history) item.history.connect(d => overlay.history(d));
        if ("sliding" in item) item.sliding = Qt.binding(() => !(overlay.list?.narrow ?? true) && overlay.list.sliding);
        item.stepAgent.connect(by => overlay.stepAgent(by));
        item.canStep = Qt.binding(() => overlay.agents.length > 1);
        item.openLink.connect(url => overlay.openLink(url));
        if (item.leave) item.leave.connect(() => overlay.leave());
        item.modal = Qt.binding(() => !overlay.editor);
        item.composing = Qt.binding(() => !overlay.editor);
        item.tooling = Qt.binding(() => overlay.editor);
        if (item.command) item.command.connect(name => overlay.editorCommand(name));
        item.held = Qt.binding(() => overlay.helpOpen);
        if (item.normalKey) item.normalKey.connect(res => overlay.normalKey(res));
        if (item.wantMessages) {
          item.messages = Qt.binding(() => overlay.messages);
          item.sentHistory = Qt.binding(() => overlay.editor ? [] : Board.replyHistory([], overlay.shell?.threads?.[overlay.threadKey] ?? null));
          item.suggestion = Qt.binding(() => overlay.editor || !overlay.worker || overlay.worker.status === "working" ? "" : String(overlay.worker.suggestion ?? ""));
          if (item.prompts !== undefined) item.prompts = prompter;
          item.ear = Qt.binding(() => overlay.shell?.ear ?? null);
          item.suggestions = Qt.binding(() => overlay.editor || !overlay.worker || overlay.worker.status === "working" ? [] : overlay.worker.suggestions ?? []);
          item.wantMessages.connect(() => overlay.readThread());
        }
        if (item.previewMedia) {
          // Set the host before the thumbnails can load, or they first ask for the path on any host.
          item.mediaHost = Qt.binding(() => overlay.sessionHost);
          item.mediaBase = Qt.binding(() => overlay.shell?.media ?? "");
          if ("separate" in item) item.separate = overlay.pinned;
          item.said = Qt.binding(() => overlay.saidShown);
          item.mediaDir = Qt.binding(() => overlay.speaker?.cwd ?? "");
          item.evidenceBase = Qt.binding(() => overlay.shell?.evidence ?? "");
          if ("sentPictures" in item) {
            item.sentPictures = Qt.binding(() => overlay.editor ? [] : Board.threadPictures(overlay.shell?.threads?.[overlay.threadKey] ?? null, overlay.speaker?.cwd));
            item.wantPictures.connect(() => overlay.readThread());
            item.foundPicture.connect((key, url, name) => { mediaPreview.sharpen(key, url, name); overlay.workspace?.sharpen?.(key, url, name); });
          }
          item.previewMedia.connect(shown => {
            if (overlay.workspace && typeof overlay.workspace.openMedia === "function") overlay.workspace.openMedia(shown);
            else mediaPreview.show(shown);
          });
          item.previewKey = ev => {
            if (!mediaPreview.open || ev.ctrl || ev.alt) return false;
            mediaPreview.run(KeyNav.dispatchNormalKey(ev, { previewOpen: true, previewZoomed: mediaPreview.zoom > 1 }));
            return true;
          };
        }
        item.agentName = Qt.binding(() => overlay.current?.name ?? "");
        item.url = Qt.binding(() => overlay.url);
        item.token = overlay.token;
        item.live = Qt.binding(() => overlay.open && overlay.live);
        item.link = Qt.binding(() => overlay.target?.link ?? "");
        item.host = Qt.binding(() => overlay.target?.host ?? "");
        item.terminal = Qt.binding(() => overlay.target?.terminal ?? "");
      }
    }
  }

  // "Close terminal?", as the phone asks it: a working agent, or one on a task, is named as such.
  Rectangle {
    objectName: "terminalConfirm"
    visible: overlay.confirming
    anchors.fill: card
    z: 20
    color: Qt.rgba(0, 0, 0, 0.6)
    MouseArea { anchors.fill: parent; onClicked: overlay.confirming = false }
    Keys.onEscapePressed: overlay.confirming = false
    onVisibleChanged: if (visible) forceActiveFocus(); else overlay.focusScreen()
    Rectangle {
      anchors.centerIn: parent
      width: Math.min(parent.width - 48, 440)
      height: question.implicitHeight + 40
      radius: 10
      color: "#242838"
      border.color: Qt.rgba(1, 1, 1, 0.12)
      MouseArea { anchors.fill: parent }
      Column {
        id: question
        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top; anchors.margins: 20
        spacing: 14
        Text { text: "Close terminal?"; color: "#E4E8F2"; font.family: "CommitMono"; font.pixelSize: 15; font.bold: true }
        Text {
          objectName: "terminalConfirmText"
          width: parent.width
          wrapMode: Text.Wrap
          color: "#B8C0D2"; font.family: "CommitMono"; font.pixelSize: 13
          text: overlay.current?.status === "working" || (overlay.current?.task ?? "") !== ""
            ? overlay.label + " is " + (overlay.current.status === "working" ? "currently working" : "linked to a task") + ". Closing ends its terminal without changing the task's state."
            : "End the terminal program and remove " + overlay.label + " from Herdr?"
        }
        Row {
          anchors.right: parent.right
          spacing: 8
          LineButton { objectName: "terminalConfirmCancel"; label: "Cancel"; onClicked: overlay.confirming = false }
          LineButton { objectName: "terminalConfirmClose"; label: "Close terminal"; danger: true; onClicked: overlay.closePane() }
        }
      }
    }
  }

  // A button on the line: its label, or with `svg`, `path` or `symbol` a round icon whose label is its
  // tooltip (Jon, 2026-12-10: the worded buttons took too much of the line).
  component LineButton: Rectangle {
    id: button
    property string label: ""
    // A Material icon's path, on its 24-unit square, filled; or PATH, stroked; or SYMBOL, drawn as a sheet's is (TaskTool.qml).
    property string svg: ""
    property string path: ""
    property string symbol: ""
    property bool danger: false
    signal clicked()
    readonly property color ink: danger ? "#F38BA8" : "#E4E8F2"
    readonly property bool iconic: svg !== "" || path !== "" || symbol !== ""
    width: iconic ? 36 : text.implicitWidth + 24
    height: iconic ? 34 : 30
    radius: height / 2
    color: area.containsMouse ? Qt.rgba(1, 1, 1, 0.16) : Qt.rgba(1, 1, 1, 0.08)
    Accessible.role: Accessible.Button
    Accessible.name: label
    Accessible.onPressAction: clicked()
    ToolTip.visible: iconic && area.containsMouse
    ToolTip.delay: 400
    ToolTip.text: label
    Text { id: text; visible: !button.iconic; anchors.centerIn: parent; text: button.label; color: button.ink; font.family: "CommitMono"; font.pixelSize: 13 }
    Text { visible: button.symbol !== ""; anchors.centerIn: parent; text: button.symbol; color: button.ink; font.pixelSize: "↗↙".includes(button.symbol) ? 15 : 19 }
    Shape {
      visible: button.svg !== "" || button.path !== ""
      anchors.centerIn: parent
      width: 24; height: 24
      scale: 17 / 24
      preferredRendererType: Shape.CurveRenderer
      ShapePath { strokeColor: "transparent"; fillColor: button.ink; PathSvg { path: button.svg } }
      ShapePath { strokeColor: button.path === "" ? "transparent" : button.ink; strokeWidth: 2; fillColor: "transparent"; capStyle: ShapePath.RoundCap; joinStyle: ShapePath.RoundJoin; PathSvg { path: button.path } }
    }
    MouseArea { id: area; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: button.clicked() }
  }

  // A picture, PDF, video or recording from the terminal (its thumbnails, a Ctrl+clicked path), over the terminal.
  Preview {
    id: mediaPreview
    objectName: "terminalMediaPreview"
    anchors.fill: parent
    z: 1000
    linked: overlay.shell?.linked !== false
    onExternal: url => { mediaPreview.close(); Qt.openUrlExternally(url); }
  }
}
