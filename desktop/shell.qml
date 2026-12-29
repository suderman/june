//@ pragma AppId june
//@ pragma DefaultEnv QT_SCALE_FACTOR=1.15
// June's desktop client: a resident Quickshell client that shows the one conversation as a comic strip above
// every window, fullscreen ones included, without taking the active window. It talks to the daemon over the WebSocket
// listener with a device token (see "Client protocol for graphical clients" in docs/architecture.org).
//
// Its windows draw at 1.15 times the desktop's scale (Jon, 2026-12-14: beside his Emacs its text read tiny); a
// QT_SCALE_FACTOR in the service's environment overrides that.
//
// Environment, set by the june-desktop wrapper: JUNE_DESKTOP_URL (the listener address), JUNE_DESKTOP_TOKEN_FILE (a 0600
// file holding this device's token), JUNE_DESKTOP_FONTS (a directory of the strip's fonts), and JUNE_DESKTOP_ART (avatar
// set directories, colon-separated, a personal set before the base one; see "Poses" in docs/interfaces.org).
// One key cycles the desktop client (`june-desktop cycle`, for an Alt tap): hidden, live June in the corner with her note
// open, the full strip, hidden again; if she popped up by herself, the first press opens her note. Esc dismisses either. `toggle`, `open`, `close`, and `mini` reach each directly.
// `window` opens the same strip in an ordinary window with this device's toggles (StripWindow.qml).
// Shared modules must run in QML's JS engine too. Node-only array helpers can blank both looks.
import QtQuick
import QtQuick.Controls
import QtQuick.Dialogs
import QtQml.Models
import Quickshell
import Quickshell.Io
import Quickshell.Wayland
import Quickshell.Hyprland
import "evidence.mjs" as Evidence
import "strip.mjs" as Strip
import "june-page.mjs" as JunePage
import "compose.mjs" as Compose
import "live.mjs" as Live
import "scenery.mjs" as Scenery
import "clankers.mjs" as Clankers
import "console.mjs" as Console
import "desktop.mjs" as Desktop
import "attach.mjs" as Attach
import "draft.mjs" as Draft
import "flags.mjs" as Flags
import "outbox.mjs" as Outbox
import "readcache.mjs" as Cache
import "board.mjs" as Board
import "hints.mjs" as Hints
import "keys.mjs" as KeyNav
import "history.mjs" as Hist
import "sounds.mjs" as Sounds

ShellRoot {
  id: root

  // One entry per Org ID or host/harness/session. Only the compositor lookup uses
  // the per-window serial in our own process's title, never the task or terminal title.
  property var frames: ({})
  property int frameSerial: 0
  Component { id: frameComponent; FrameWindow { } }
  function forgetFrame(frame) {
    if (frames[frame.identity] === frame) delete frames[frame.identity];
    frame.destroy();
  }
  function openFrame(key, view = "task") {
    const identity = Desktop.frameIdentity(key);
    if (!identity) return;
    if (shown) hide();
    const existing = frames[identity];
    if (existing) {
      const tl = Hyprland.toplevels.values.find(t => t.lastIpcObject?.pid === Quickshell.processId && t.title === existing.title);
      if (tl) Hyprland.dispatch(Desktop.focusWindowDispatch(tl.address, Boolean(Hyprland.usingLua)));
      else existing.contentItem.Window.window?.requestActivate();
      return;
    }
    const frame = frameComponent.createObject(root, { shell: root, identity, serial: ++frameSerial, firstView: view });
    if (frame) frames[identity] = frame;
    refreshHyprWindow();
  }
  function frameLink(link) {
    if (Desktop.frameIdentity(link) && (!link.startsWith("id:") || allTasks[link])) { openFrame(link); return; }
    windowShown = true;
    focusJuneWindow();
    openLink(link, true);
  }

  property bool shown: false
  // The windowed strip, and this device's toggles: state while the desktop client runs, never written to config.
  property bool windowShown: false
  // In a narrow window or narrow overlay, which of chat and the two boards shows: chat, agents, or projects.
  property string windowTab: "chat"
  property string overlayTab: "chat"
  // The Terminal tab: an agent's live terminal inside June (TerminalOverlay.qml). Off for good once its native module
  // fails to load, and the Terminal icon opens Herdr as before.
  property bool terminalOpen: false
  // The same in the windowed strip (StripWindow.qml), which has its own.
  property bool windowTerminalOpen: false
  // The Editor tab: June's terminal Emacs (src/editor.ts) inside June, a surface of its own beside the agents' Terminal
  // tab, in the panel and the window. EDITORASK is its terminal ({host, terminal, edit, seq}) once the daemon names it.
  property bool editorOpen: false
  property bool windowEditorOpen: false
  property var editorAsk: null
  property bool embeddedTerminal: true
  // Full overlay modal keyboard state (INSERT ↔ NORMAL toggled by Tab).
  property bool overlayNormal: false
  property string overlayColumn: "chat"
  property bool overlayLeader: false
  property bool overlayHelp: false

  function keyEv(event) {
    const k = event.key === Qt.Key_Tab || event.key === Qt.Key_Backtab ? "Tab"
      : event.key === Qt.Key_Escape ? "Escape"
      : event.key === Qt.Key_Backspace ? "Backspace"
      : event.key === Qt.Key_Return || event.key === Qt.Key_Enter ? "Return"
      : event.key === Qt.Key_Space ? "Space"
      : event.key === Qt.Key_Left ? "Left"
      : event.key === Qt.Key_Right ? "Right"
      : event.key === Qt.Key_Up ? "Up"
      : event.key === Qt.Key_Down ? "Down"
      : event.key === Qt.Key_PageUp ? "PageUp"
      : event.key === Qt.Key_PageDown ? "PageDown"
      : event.key === Qt.Key_Z ? "Z" : "";
    return {
      key: k,
      text: event.text || "",
      shift: Boolean(event.modifiers & Qt.ShiftModifier) || event.key === Qt.Key_Backtab,
      ctrl: Boolean(event.modifiers & Qt.ControlModifier),
      alt: Boolean(event.modifiers & Qt.AltModifier),
    };
  }
  function runLeaderCommand(action, arg, dismissOverlay) {
    if (action === "toggleQuiet") setQuiet(!quiet);
    else if (action === "toggleLook") look = look === "console" ? "comic" : "console";
    else if (action === "cycleScheme") scheme = Desktop.SCHEMES[(Desktop.SCHEMES.indexOf(scheme) + 1) % Desktop.SCHEMES.length];
    else if (action === "toggleLive") liveEnabled = !liveEnabled;
    else if (action === "refresh") refresh();
    else if (action === "openApp" && arg === "terminal" && embeddedTerminal) openTerminal(!dismissOverlay);
    else if (action === "openApp" && arg === "editor" && editorReady()) openEditor(!dismissOverlay);
    else if (action === "openApp" && arg) {
      if (openApp(arg) && dismissOverlay) { hide(); hideMini(); }
    }
  }
  // Live June in the corner: off, she never pops up and the key goes straight between hidden and the strip.
  property bool liveEnabled: true
  // The comic strip, or the console style for when June should look professional (a client meeting).
  property string look: "comic"
  function flipLook() { look = look === "console" ? "comic" : "console"; }
  Binding { target: Theme; property: "consoleStyle"; value: root.look === "console" }

  // The desktop's say, polled over D-Bus (desktop.mjs): mako's modes, null without mako, and the portal's colour scheme.
  property var systemModes: null
  property var systemScheme: null
  // This device's colour scheme: follow the system, or hold to dark or light.
  property string scheme: "system"
  Binding { target: Theme; property: "dark"; value: Desktop.isDark(root.scheme, root.systemScheme) }
  // Do not disturb: she never pops up by herself, though summoning her works as ever. It is mako's mode, so the
  // desktop and June keep one switch; without mako it is this device's alone.
  property bool localQuiet: false
  // The mode asked of mako, shown at once until mako's own modes say it took, or the call fails.
  property var askedQuiet: null
  readonly property bool quiet: askedQuiet !== null ? askedQuiet : systemModes === null ? localQuiet : Desktop.quietIn(systemModes)
  // Bumped after Hyprland events and refreshes so `juneWindow` re-evaluates against fresh monitor/toplevel state.
  property int hyprTick: 0
  Timer { id: hyprSettle; interval: 120; onTriggered: root.hyprTick += 1 }
  function refreshHyprWindow() {
    if (!Hyprland.requestSocketPath) return;
    Hyprland.refreshMonitors();
    Hyprland.refreshToplevels();
    hyprTick += 1;
    hyprSettle.restart();
  }
  onWindowShownChanged: if (windowShown) refreshHyprWindow()
  Connections {
    target: Hyprland
    function onRawEvent(event) {
      if ((root.windowShown || Object.keys(root.frames).length > 0) && Desktop.HYPR_REFRESH_EVENTS.includes(event.name)) root.refreshHyprWindow();
    }
  }
  function readJuneWindow() {
    const mons = [];
    const monValues = Hyprland.monitors ? Hyprland.monitors.values : [];
    for (let i = 0; i < monValues.length; i++) {
      const m = monValues[i];
      const ipc = m.lastIpcObject || {};
      mons.push({
        id: m.id,
        activeWorkspaceId: m.activeWorkspace ? m.activeWorkspace.id : (ipc.activeWorkspace ? ipc.activeWorkspace.id : 0),
        specialWorkspaceId: ipc.specialWorkspace ? ipc.specialWorkspace.id : 0,
      });
    }
    const tls = [];
    const tlValues = Hyprland.toplevels ? Hyprland.toplevels.values : [];
    for (let i = 0; i < tlValues.length; i++) {
      const t = tlValues[i];
      const ipc = t.lastIpcObject || {};
      const ws = t.workspace;
      tls.push({
        address: t.address || ipc.address || "",
        title: t.title || ipc.title || "",
        appId: t.wayland ? (t.wayland.appId || "") : "",
        className: ipc.class || "",
        pid: ipc.pid || 0,
        workspaceId: ws ? ws.id : (ipc.workspace ? ipc.workspace.id : 0),
        workspaceActive: ws ? Boolean(ws.active) : false,
        workspaceHasFullscreen: ws ? Boolean(ws.hasFullscreen) : false,
        mapped: ipc.mapped !== false,
        hidden: Boolean(ipc.hidden),
        fullscreen: Boolean(ipc.fullscreen),
      });
    }
    return Desktop.juneWindowVisibility({
      windowShown: root.windowShown,
      windowWidth: stripWindow.width,
      windowHeight: stripWindow.height,
      windowFocused: stripWindow.focused,
      pid: Quickshell.processId,
      appId: Quickshell.appId,
      monitors: mons,
      toplevels: tls,
    });
  }
  readonly property var juneWindow: {
    const _dep = root.hyprTick
      + (root.windowShown ? 1 : 0)
      + stripWindow.width
      + stripWindow.height
      + (stripWindow.focused ? 1 : 0)
      + (Hyprland.focusedWorkspace ? Hyprland.focusedWorkspace.id : 0)
      + (Hyprland.focusedMonitor ? Hyprland.focusedMonitor.id : 0)
      + (Hyprland.activeToplevel ? 1 : 0);
    return root.readJuneWindow();
  }
  readonly property bool windowVisible: juneWindow.visible
  function focusJuneWindow() {
    if (miniShown) hideMini();
    const state = readJuneWindow();
    if (state.address !== "") {
      const req = Desktop.focusWindowDispatch(state.address, Boolean(Hyprland.usingLua));
      if (req !== "") Hyprland.dispatch(req);
    }
    stripWindow.focusComposer(true);
  }
  onQuietChanged: if (quiet && miniShown && !miniSummoned) hideMini()
  onWindowVisibleChanged: if (windowVisible && miniShown && !miniSummoned) hideMini()
  onSystemModesChanged: if (askedQuiet !== null && !quietSetter.running && systemModes !== null && Desktop.quietIn(systemModes) === askedQuiet) askedQuiet = null
  function setQuiet(on) {
    if (systemModes === null) { localQuiet = on; return; }
    if (quietSetter.running) return;
    askedQuiet = on;
    quietSetter.command = Desktop.setQuietCall(systemModes, on);
    quietSetter.running = true;
  }
  Process {
    id: modesReader
    command: Desktop.MODES_CALL
    stdout: StdioCollector { onStreamFinished: root.systemModes = Desktop.parseModes(text) }
    onExited: (code, status) => { if (code !== 0) root.systemModes = null; }
  }
  Process {
    id: schemeReader
    command: Desktop.SCHEME_CALL
    stdout: StdioCollector { onStreamFinished: root.systemScheme = Desktop.parseScheme(text) }
  }
  Process {
    id: quietSetter
    // A failed call puts back what mako says.
    onExited: (code, status) => { if (code !== 0) root.askedQuiet = null; else quietSettle.restart(); modesReader.running = true; }
  }
  // However the call went, mako's own modes are the truth a few seconds on.
  Timer { id: quietSettle; interval: 4000; onTriggered: root.askedQuiet = null }
  // Opens a herdr link (herdr-link focuses or resumes the agent's pane in kitty) or a file link (emacsclient).
  Process { id: linker }
  // Focuses or launches Terminal (Herdr) or Editor (Emacs) from the icon shortcuts.
  Process { id: appLauncher }
  // An app on the tab bar: the Editor is June's terminal Emacs where she can show it, else, as the rest, the app itself.
  function openApp(app) {
    if (app === "editor" && editorReady()) { openEditor(false); return false; }
    return launchApp(app);
  }
  function launchApp(app) {
    if (appLauncher.running) return false;
    const cmd = Desktop.appLaunchCommand(app, {
      JUNE_DESKTOP_TERMINAL: Quickshell.env("JUNE_DESKTOP_TERMINAL") || "",
      JUNE_DESKTOP_EDITOR: Quickshell.env("JUNE_DESKTOP_EDITOR") || "",
    });
    if (!cmd) return false;
    appLauncher.command = cmd;
    appLauncher.running = true;
    return true;
  }
  // Opens a link from June's words as Strip.linkKind allows: a web page in the browser, a file in Emacs through
  // emacsclient. Returns whether it opened outside, so the desktop client can step aside for what did. A session link opens the embedded terminal and a link to a task its sheet, both here; Herdr and Emacs are a step
  // further, from there. "external:" (Strip.EXTERNAL) marks a link for its app straight away, as the sheet's Emacs
  // link is. INWINDOW: the link came from the ordinary window, which shows the terminal itself.
  function openLink(url, inWindow, column = "chat") {
    url = String(url ?? "");
    if (url.startsWith(Strip.EDIT)) return editInTerminal(url.slice(Strip.EDIT.length), inWindow);
    const outside = url.startsWith(Strip.EXTERNAL);
    if (outside) url = url.slice(Strip.EXTERNAL.length);
    const kind = Strip.linkKind(url);
    if (kind === "web") return Qt.openUrlExternally(url);
    // Recall evidence June cites opens as a taskbar window in the window it was clicked in (MediaSheet.qml / EvidenceView.qml).
    const cited = Evidence.evidenceOf(url);
    if (!outside && cited !== null && root.evidence !== "") {
      const item = { kind: "evidence", url: Evidence.evidenceUrl(root.evidence, cited), name: "Recall" };
      if (inWindow === true) stripWindow.showMedia(item, column);
      else { overlayTasks.openMedia(item, column); if (!shown && !windowShown) show(); }
      return false;
    }
    if (!outside && kind === "herdr" && embeddedTerminal) {
      visitSession("", "", url, inWindow === true);
      return false;
    }
    if (!outside && (kind === "file" || kind === "id" || kind === "notmuch")) {
      if (kind !== "notmuch") {
        const key = Strip.taskKeyOfLink(url, Object.assign({}, agendaBoard?.tasks ?? {}, agentsBoard?.tasks ?? {}));
        if (key !== "") {
          openAgents(key, inWindow, column);
          if (!shown && !windowShown) show();
          return false;
        }
        const mediaPath = url.replace(/^file:(\/\/(?=\/))?/, "").replace(/::.*$/, "");
        if (kind === "file" && root.media !== "" && (mediaPath.startsWith("/") || mediaPath.startsWith("~/")) && Board.mediaKind(mediaPath) !== "") {
          const ref = { path: mediaPath, kind: Board.mediaKind(mediaPath), name: mediaPath.slice(mediaPath.lastIndexOf("/") + 1) };
          const mediaItem = Board.mediaPreview(ref, Board.mediaUrl(root.media, "any", mediaPath));
          if (inWindow === true) stripWindow.showMedia(mediaItem, column);
          else { overlayTasks.openMedia(mediaItem, column); if (!shown && !windowShown) show(); }
          return false;
        }
      }
      // Any other file, Org ID, or notmuch mail opens in June's terminal Emacs too, on her host; GUI Emacs when that cannot (editInTerminal).
      return editInTerminal(url, inWindow);
    }
    // A moment in June's history opens here, in the strip, which stays.
    if (kind === "moment") {
      openMoment(Strip.momentOf(url));
      if (!shown && !windowShown) show();
      return false;
    }
    if (kind === null || linker.running) return false;
    linker.command = kind === "herdr" ? ["herdr-link", "jump", url] : Strip.emacsCall(url);
    linker.running = true;
    return true;
  }
  Timer {
    interval: 3000
    running: true
    repeat: true
    triggeredOnStart: true
    onTriggered: { modesReader.running = true; schemeReader.running = true; }
  }
  property alias stripModel: strip
  property var targetScreen: Quickshell.screens[0]
  property var view: Strip.emptyView()
  property alias linked: connection.linked
  property var taking: ({})
  onLinkedChanged: {
    if (linked) { everLinked = true; return; }
    taking = ({});
    features = null;
    reconciled = false;
    // What she was doing is not what she is doing now: no spinner, cursor or running tool while offline.
    view = { items: Cache.simpleItems(view.items), state: Cache.idleState(view.state), earlier: view.earlier };
    sync();
  }
  // Closed before hello twice running: the token is wrong or revoked, so stop hammering and say so.
  property alias refusals: connection.unanswered
  property string toast: ""
  property int seq: 0

  readonly property string url: Quickshell.env("JUNE_DESKTOP_URL") || ""
  readonly property string host: (/^wss?:\/\/(?:june\.)?([^/:.]+)/.exec(url) ?? [null, "the server"])[1]
  readonly property string fonts: Quickshell.env("JUNE_DESKTOP_FONTS") || ""
  // A past day shows no live activity: what she is doing now belongs to today.
  readonly property string activity: past ? "" : Strip.activity(view.state, linked)

  // Browsing June's history in her days lens (JuneDays.qml, JuneFind.qml): the days with conversation and the day it
  // is now, from the daemon; the past day on show, fixed, or null for today's live view; and the latest search's hits.
  // A day starts at June's wake.
  property var days: []
  property string today: ""
  property var past: null
  property var hits: []
  property bool hitsMore: false
  property bool searchDone: false
  property string searchId: ""
  // The agenda and agents boards (src/board.ts), fetched once something shows them and again whenever their revision
  // in the view state moves; asking keeps them fresh in the daemon for this connection. See "Agents and projects" in
  // docs/interfaces.org.
  property bool boardsWanted: false
  property var agendaBoard: null
  property var agentsBoard: null
  readonly property var allTasks: Object.assign({}, agendaBoard?.tasks ?? {}, agentsBoard?.tasks ?? {})
  property var boardRevisions: ({ agenda: "", agents: "" })
  property real boardNow: Date.now()
  readonly property var agentsView: Board.agentsView(agentsBoard, Math.max(boardNow, agentsBoard?.generatedAt ?? 0), agendaBoard?.today ?? "", agentsBoard?.user ?? "", pendingEdits, linked, Date.now())
  function wantBoards() {
    if (boardsWanted) return;
    boardsWanted = true;
    fetchBoards(true, true);
  }
  // The user's edits from a task's page (src/board-edit.ts), and what the last one said.
  // Each task has an outbox (board.mjs entryChanges): an edit shows as made the moment it is tapped; one goes to the
  // daemon at a time, and taps meanwhile queue behind it, the same kind settling on the last. A refusal drops it and
  // all queued behind it, a dropped connection or no answer does too, and the board's state shows again; once saved,
  // the overlay goes when the boards that carry the edit arrive.
  // pendingEdits: { [key]: { applied, change, queue, id, done, at, undo } }, and seen: the reviews opened since the
  // last agents board.
  property var taskNotice: ({ key: "", text: "", pending: "", from: "", undo: null })
  // The roster's clankers (board.mjs clankersView), for handing a task to one from the projects board's pages too.
  readonly property var clankerCards: Board.clankersView(agentsBoard).cards
  property var pendingEdits: ({})
  property var clankerNotice: ({ text: "", busy: false, seq: 0, saved: "", deleted: false })
  property string clankerPendingId: ""
  property bool clankerDeleting: false
  function editClankerCard(edit) {
    const id = rid();
    if (!send({ op: "roster", requestId: id, edit: edit })) {
      clankerNotice = { text: "needs a connection", busy: false, seq: clankerNotice.seq + 1, saved: "", deleted: false };
      return;
    }
    clankerPendingId = id;
    clankerDeleting = edit.action === "delete";
    clankerNotice = { text: "", busy: true, seq: clankerNotice.seq + 1, saved: "", deleted: false };
  }
  // Manual task creation from the desk (daemon `create` op): busy while in flight, key once created.
  readonly property bool createSupported: linked && (features ?? []).indexOf("create") >= 0
  property var createNotice: ({ text: "", busy: false, seq: 0, key: "" })
  property string createPendingId: ""
  function createTask(spec) {
    if (!createSupported) {
      createNotice = { text: "creating tasks needs a connection to a newer June", busy: false, seq: createNotice.seq + 1, key: "" };
      return;
    }
    const id = rid();
    if (!send({ op: "create", requestId: id, task: spec })) {
      createNotice = { text: "needs a connection", busy: false, seq: createNotice.seq + 1, key: "" };
      return;
    }
    createPendingId = id;
    createNotice = { text: "", busy: true, seq: createNotice.seq + 1, key: "" };
  }
  // An agent started from the boards (src/start.ts) on its way, and why the last one failed; its session then shows in the
  // Herdr app here (Desktop.showStartedCommand).
  property var startNotice: ({ text: "", busy: false })
  property string startPendingId: ""
  function startAgent(request) {
    const id = rid();
    if (!send(Object.assign({ op: "deploy", requestId: id }, request))) {
      startNotice = { text: "needs a connection", busy: false };
      return;
    }
    startPendingId = id;
    startNotice = { text: "", busy: true };
  }
  // Showing a session in herdr-app; a failure is logged with its words, since nothing else shows it.
  Process {
    id: shower
    property string showing: ""
    stderr: StdioCollector { id: showerErrors }
    onExited: (code) => {
      if (code !== 0) console.warn("showing", showing, "failed with", code + ":", showerErrors.text.trim());
    }
  }
  // The overlay's floor, June or desk (Alt+2 to 4): out of a terminal or editor over it, onto that tab when narrow, or
  // giving that column the keys when wide.
  // Alt+N in the overlay, from its boards or from inside its terminal or editor: the terminal, floor, June, desk or editor.
  function overlayPageKey(n) {
    if (n === 1) openTerminal();
    else if (n === 5) { if (openApp("editor")) hide(); }
    else overlayPage(["agents", "chat", "projects"][n - 2]);
  }
  function overlayPage(name) {
    terminalOpen = false;
    editorOpen = false;
    if (boardsPaper.fits) overlayColumn = name; else overlayTab = name;
  }
  // The Terminal icon and Alt+1: the embedded terminal when this desktop has it, else the Herdr app. INWINDOW for the
  // windowed strip's, which stays open when Herdr opens.
  function openTerminal(inWindow) {
    if (embeddedTerminal) {
      if (inWindow) { windowEditorOpen = false; windowTerminalOpen = true; }
      else { editorOpen = false; terminalOpen = true; if (!shown) show(false); }
      return;
    }
    if (openApp("terminal") && !inWindow) hide();
  }
  // The session a link, an agent's row or a start names, asked of both terminal overlays ({host, terminal, link, seq}).
  property var terminalAsk: null
  // A session in the embedded terminal: by HOST and TERMINAL, or by its herdr: LINK; Herdr itself without the module.
  function visitSession(host, terminal, link, inWindow, edit) {
    if (!embeddedTerminal) { openHerdr(host, terminal, link); return; }
    terminalAsk = { host: host ?? "", terminal: terminal ?? "", link: link ?? "", edit: edit ?? "", seq: (terminalAsk?.seq ?? 0) + 1 };
    openTerminal(inWindow);
  }
  // A task's file: LINK in June's terminal Emacs (src/editor.ts): the daemon opens it in its editor terminal, which then
  // shows here as a session does. GUI Emacs is the step out from there, and opens instead without the embedded terminal
  // or with a June too old to offer it. A first link starts that Emacs, which takes a few seconds.
  property string editPendingId: ""
  property string editLink: ""
  property bool editInWindow: false
  property string editorHost: ""
  property string localDevice: ""
  readonly property var editorHosts: {
    const out = [];
    const add = h => { if (typeof h === "string" && h !== "" && out.indexOf(h) < 0) out.push(h); };
    for (const h of (agentsBoard?.hosts ?? [])) add(h?.host);
    for (const h of (agentsBoard?.dispatch?.hosts ?? [])) add(h);
    add(editorAsk?.host);
    add(editorHost);
    return out;
  }
  function editorReady() { return embeddedTerminal && features !== null && features.indexOf("edit") >= 0; }
  function editInTerminal(link, inWindow, host) {
    if (!editorReady()) return link === "" ? launchApp("editor") : openLink(Strip.EXTERNAL + link, inWindow);
    const id = rid();
    // File/id links open on the daemon host (~/org & org-id) unless a host was explicitly chosen; empty link uses editorHost.
    const targetHost = host !== undefined ? String(host) : (link === "" ? editorHost : "");
    const req = { op: "edit", requestId: id, link: link };
    if (targetHost !== "" && features.indexOf("editor-hosts") >= 0) req.host = targetHost;
    if (!send(req)) { say("Emacs needs a connection to June"); return false; }
    editPendingId = id;
    editLink = link;
    editInWindow = inWindow === true;
    if (link !== "") say("Opening it in Emacs…");
    else if (targetHost !== "" && targetHost !== (editorAsk?.host ?? "")) say("Switching Editor to " + targetHost + "…");
    return false;
  }
  function switchEditorHost(host, inWindow) {
    const target = String(host ?? "");
    if (target === "" || target === (editorAsk?.host ?? editorHost)) return;
    editorHost = target;
    editorBuffers = [];
    editInTerminal("", inWindow, target);
  }
  // The editor surface on show, in the window (INWINDOW) or the panel, in place of the agents' terminal.
  function showEditor(inWindow) {
    if (inWindow) { windowTerminalOpen = false; windowEditorOpen = true; }
    else { terminalOpen = false; editorOpen = true; if (!shown) show(false); }
  }
  // The Editor icon and Alt+5: the editor surface at once when its terminal is known, and the daemon asked to bring
  // the terminal up (again, when its frame was closed).
  function openEditor(inWindow) {
    if (!editorReady()) { if (launchApp("editor") && !inWindow) hide(); return; }
    if (editorAsk) showEditor(inWindow);
    editInTerminal("", inWindow, editorHost);
  }
  // The editor's buffers (src/editor.ts buffers): checked while the Editor tab is on show, and after a switch or a save
  // from its buffer list. A failed check leaves the list as it was; a failed switch or save says why.
  property var editorBuffers: []
  property var buffersAsks: ({})
  function askBuffers(name, save, command) {
    if (!linked || features === null || features.indexOf("buffers") < 0) return;
    const id = rid();
    const host = editorAsk?.host || editorHost;
    const req = { op: "buffers", requestId: id, switch: name || undefined, save: save === true || undefined, command: command || undefined };
    if (host !== "" && features.indexOf("editor-hosts") >= 0) req.host = host;
    if (!send(req)) return;
    const asks = Object.assign({}, buffersAsks);
    asks[id] = { acted: Boolean(name) || save === true || Boolean(command), host: host };
    buffersAsks = asks;
  }
  // Cross-client synced upper-taskbar state (src/taskbar.ts): ordered tasks, media, and Recall evidence.
  property var syncedTaskbar: null
  function sendTaskbar(edit) {
    if (!linked || features === null || features.indexOf("taskbar") < 0 || !edit) return;
    send({ op: "taskbar", requestId: rid(), edit: edit });
  }
  Timer {
    interval: 3000; repeat: true; triggeredOnStart: true
    running: root.linked && ((root.windowEditorOpen && root.windowShown) || (root.editorOpen && root.shown))
    onTriggered: root.askBuffers("", false)
  }
  // The step out from the terminal: the session in the Herdr app.
  function openHerdr(host, terminal, link) {
    if (host && terminal) { showSession(host, terminal); return; }
    if (!link || linker.running) return;
    linker.command = ["herdr-link", "jump", link];
    linker.running = true;
    hide();
  }
  // Where screenshots land (printscreen in Jon's NixOS config writes ~/media/screenshots), newest first for the
  // terminal compose bar's picture button.
  readonly property var screenshotDirs: ["media/screenshots", "Pictures/Screenshots", "Pictures"].map(d => "file://" + Quickshell.env("HOME") + "/" + d)
  // The embedded terminal's font size: Super+= and Super+- step it, Super+0 puts it back; kept across restarts.
  property real terminalFontSize: 14
  FileView {
    id: terminalPrefs
    // No file until the first zoom; that is not an error worth a line on every reload.
    __printErrors: false
    path: (Quickshell.env("XDG_STATE_HOME") || Quickshell.env("HOME") + "/.local/state") + "/june-desktop/terminal.json"
    onLoaded: {
      try {
        const size = Number(JSON.parse(text()).fontSize);
        if (size >= 9 && size <= 28) root.terminalFontSize = size;
      } catch (e) {}
    }
  }
  function zoomTerminal(step) {
    const size = step === 0 ? 14 : Math.max(9, Math.min(28, terminalFontSize + step));
    if (size === terminalFontSize) return;
    terminalFontSize = size;
    terminalPrefs.setText(JSON.stringify({ fontSize: size }) + "\n");
  }
  // The living comic in the comic's place (LivingComic.qml): off until this device turns it on in its settings; kept
  // across restarts. The cels made for some of June's poses are read from a folder beside the setting, where there are any.
  property bool livingComic: false
  readonly property bool livingShown: livingComic && !Theme.consoleStyle
  readonly property string livingFolder: (Quickshell.env("XDG_STATE_HOME") || Quickshell.env("HOME") + "/.local/state") + "/june-desktop/living-comic/"
  readonly property string livingBell: "file://" + livingFolder + "chime.wav"
  readonly property string celsBase: "file://" + livingFolder
  property var cels: ({})
  FileView {
    id: livingPrefs
    __printErrors: false
    path: root.livingFolder + "setting.json"
    onLoaded: { try { const kept = JSON.parse(text()); root.livingComic = kept.on === true; root.livingSounds = Sounds.levelOf(kept.sounds); } catch (e) {} }
  }
  FileView {
    __printErrors: false
    path: root.livingFolder + "cels.json"
    onLoaded: { try { root.cels = JSON.parse(text()) ?? ({}); } catch (e) {} }
  }
  function setLivingComic(on) {
    livingComic = on;
    keepLiving();
  }
  // How much sounds in it, one of sounds.mjs LEVELS.
  property string livingSounds: Sounds.LEVEL
  // Nobody has touched anything for as long as it takes the screen to lock: she is not on it for anyone to see.
  readonly property bool nobody: untouched.isIdle
  IdleMonitor { id: untouched; timeout: 600 }
  function setLivingSounds(level) { livingSounds = Sounds.levelOf(level); keepLiving(); }
  function keepLiving() { livingPrefs.setText(JSON.stringify({ on: livingComic, sounds: livingSounds }) + "\n"); }
  // What the living comic shows above the live view, which holds only the newest entries: the whole of June's today and
  // the day before, by date. Asked for once when the setting goes on, with each fresh view and as the day turns
  // (SCROLLWANTED says which were last asked for); the list of days itself comes far more often. SCROLLASKS has each
  // request's read cache epoch until it is answered, since a reply from before the hidden revision moved may hold what is
  // hidden now, and one it did not know would open as a day the user picked.
  property var scrollDays: ({})
  property var scrollAsks: ({})
  property string scrollWanted: ""
  onLivingComicChanged: { scrollWanted = ""; if (livingComic) wantScrollDays(); else scrollDays = ({}); }
  function wantScrollDays() {
    if (!livingComic || !linked || today === "") return;
    const before = days.filter(d => d.date < today && d.count > 0).pop();
    const dates = [today].concat(before ? [before.date] : []), wanted = dates.concat([readCache.epoch]).join(" ");
    if (wanted === scrollWanted) return;
    scrollWanted = wanted;
    for (const date of dates) {
      const id = rid();
      if (send({ op: "day", requestId: id, date: date })) scrollAsks[id] = readCache.epoch;
    }
  }
  function gotScrollDay(reply) {
    const epoch = scrollAsks[reply.requestId];
    if (epoch === undefined) return false;
    delete scrollAsks[reply.requestId];
    if (epoch !== readCache.epoch) { wantScrollDays(); return true; }
    if (!livingComic) return true;
    const next = {};
    // Only today and the day before it stay.
    for (const date of Object.keys(scrollDays).concat([reply.date]).sort().slice(-2)) next[date] = date === reply.date ? reply.items : scrollDays[date];
    scrollDays = next;
    return true;
  }
  // The overlay and the ordinary window have independent taskbars.
  component TaskbarFile: FileView {
    __printErrors: false
    blockLoading: true
    atomicWrites: true
  }
  TaskbarFile { id: windowTaskbar }
  TaskbarFile { id: overlayTaskbar }
  function taskbarFileFor(inWindow) {
    const owner = pairingKey();
    if (!owner) return null;
    const file = inWindow ? windowTaskbar : overlayTaskbar;
    const base = Quickshell.env("XDG_STATE_HOME") || Quickshell.env("HOME") + "/.local/state";
    file.path = base + "/june-desktop/tasks-" + (inWindow ? "window-" : "overlay-") + owner + ".json";
    return file;
  }
  // The sections the user left open on each task's desk (TaskDetail), by task then section key; kept across restarts,
  // for the 200 tasks touched last.
  property var openSections: ({})
  FileView {
    id: sectionPrefs
    __printErrors: false
    path: (Quickshell.env("XDG_STATE_HOME") || Quickshell.env("HOME") + "/.local/state") + "/june-desktop/sections.json"
    onLoaded: { try { root.openSections = JSON.parse(text()) ?? ({}); } catch (e) {} }
  }
  function keepSections(task, open) {
    if (task === "" || (openSections[task] === undefined && Object.keys(open).length === 0)) return;
    const all = Object.assign({}, openSections);
    delete all[task];
    if (Object.keys(open).length > 0) all[task] = open;
    for (const old of Object.keys(all).slice(0, -200)) delete all[old];
    openSections = all;
    sectionPrefs.setText(JSON.stringify(all) + "\n");
  }
  // The device token, read afresh for each terminal stream's hello.
  function terminalToken() { tokenFile.reload(); return tokenFile.text().trim(); }
  // The module could not load: Herdr from now on.
  function terminalUnavailable(inWindow) {
    console.warn("embedded terminal unavailable: this june-desktop has no JuneTerminal module; Terminal opens Herdr");
    embeddedTerminal = false;
    terminalOpen = false;
    windowTerminalOpen = false;
    editorOpen = false;
    windowEditorOpen = false;
    if (openApp("terminal") && !inWindow) hide();
  }
  function showSession(host, terminal) {
    if (shower.running) {
      console.warn("showing", host + "/" + terminal, "skipped: showing", shower.showing, "is still running");
      return;
    }
    console.info("showing", host + "/" + terminal);
    shower.showing = host + "/" + terminal;
    shower.command = Desktop.showStartedCommand(host, terminal);
    shower.running = true;
    hide();
  }
  Timer { id: clankerNoticeFade; interval: 4000; onTriggered: if (root.clankerNotice.text === "saved") root.clankerNotice = { text: "", busy: false, seq: root.clankerNotice.seq + 1, saved: "", deleted: false } }
  property bool agentsFetching: false
  function setPending(next) { pendingEdits = next; }
  // The watch star on a task's sheet (op watch): June follows the task, or stops. Drawn at once as asked (watchHeld,
  // { on, at } by key) until the view state's follows agree, which can be a poll later than the daemon's answer, or a
  // minute has passed; the toast says which.
  property var watchHeld: ({})
  Timer {
    interval: 5000; repeat: true
    running: Object.keys(root.watchHeld).length > 0
    onTriggered: {
      const h = {};
      for (const k in root.watchHeld) if (Date.now() - root.watchHeld[k].at < 60000) h[k] = root.watchHeld[k];
      if (Object.keys(h).length !== Object.keys(root.watchHeld).length) root.watchHeld = h;
    }
  }
  property var watchAsks: ({})
  readonly property var watchedIds: (view.state.follows ?? []).map(f => f.id)
  function watchTask(key, on) {
    const id = rid();
    if (!send({ op: "watch", requestId: id, key: key, on: on })) { say("needs a connection"); return false; }
    const h = Object.assign({}, watchHeld); h[key] = { on: on, at: Date.now() }; watchHeld = h;
    const a = Object.assign({}, watchAsks); a[id] = key; watchAsks = a;
    return true;
  }
  // Each change the user makes to a task, with what puts it back (board.mjs actOf): what editTask answers, for the
  // window it was made in to keep as a step of its history (History.qml did); null when it has no way back, and
  // { undone: key } for a change that is itself an undo. ACTSOUT holds the ones not yet saved, by task: refused, their
  // windows forget them.
  property int actSeq: 0
  property var actsOut: ({})
  signal actsLost(var ids)
  signal taskMoved(string from, string to)
  function taskNow(key) { return Board.applyEntry(Board.findTask(Object.assign({}, agendaBoard?.tasks ?? {}, agentsBoard?.tasks ?? {}), key), pendingEdits[key], ""); }
  function editTask(key, change) {
    const act = Board.actOf(change, taskNow(key), key, ++actSeq);
    if (!makeEdit(key, change)) return null;
    if (change.undo) return { undone: key };
    if (act && pendingEdits[key]) { const o = Object.assign({}, actsOut); o[key] = (o[key] ?? []).concat([act.id]); actsOut = o; }
    return act;
  }
  function settleActs(key, lost) {
    const ids = actsOut[key] ?? [];
    if (ids.length === 0) return;
    const o = Object.assign({}, actsOut); delete o[key]; actsOut = o;
    if (lost) actsLost(ids);
  }
  // A window's history stepped over ACTS (History.qml revert): each put back, or with AGAIN made again, unless its task
  // has changed since, which is left as it is and said.
  function revertActs(acts, again) {
    const words = [];
    for (const act of acts) {
      const can = Board.canRevert(act, taskNow(act.key), again);
      if (can === "there") continue;
      if (can === "moved") { words.push("Left as it is, since it has changed: " + act.title); actsLost([act.id]); continue; }
      words.push(makeEdit(act.key, Board.revertEdit(act, again)) ? (again ? "Again: " : "Undone: ") + act.did + " · " + act.title : "Not " + (again ? "done again" : "undone") + " without a connection: " + act.title);
    }
    if (words.length > 0) say(words.join("\n"));
  }
  // Makes CHANGE, or puts it behind the one on its way; whether it went.
  function makeEdit(key, change) {
    if (change.action === "watch") return watchTask(key, change.on === true);
    if (change.action === "snooze") return snoozeTask(key, String(change.until ?? ""));
    if (change.action === "restore") return restoreTask(change.file, change.heading);
    const held = pendingEdits[key];
    if (held && !held.done) {
      const next = Object.assign({}, pendingEdits);
      next[key] = Object.assign({}, held, { queue: Board.enqueue(held.queue ?? [], change) });
      setPending(next);
      return true;
    }
    // As shown: a saved edit the board has yet to carry counts.
    const undo = change.undo ? null : Board.undoOf(change, taskNow(key));
    // A saved edit the board has yet to show stays drawn under the new one.
    return sendEdit(key, change, held ? (held.applied ?? []).concat([held.change]) : [], [], undo);
  }
  function sendEdit(key, change, applied, queue, undo) {
    const id = rid();
    const next = Object.assign({}, pendingEdits);
    if (!send({ op: "task", requestId: id, key: key, edit: change })) {
      delete next[key];
      setPending(next);
      // Offline the boards edit nothing and queue nothing: an edit made hours late could undo newer work.
      taskNotice = { key: key, text: "needs a connection", pending: "", from: "", undo: null };
      settleActs(key, true);
      return false;
    }
    next[key] = { applied: applied, change: change, queue: queue, id: id, done: false, at: Date.now(), undo: undo };
    setPending(next);
    taskNotice = { key: key, text: "", pending: id, from: "", undo: null };
    return true;
  }
  function pendingById(id) {
    for (const key in pendingEdits) if (key !== "seen" && pendingEdits[key].id === id) return key;
    return "";
  }
  function dropPending(keys) {
    if (keys.length === 0) return;
    const next = Object.assign({}, pendingEdits);
    for (const key of keys) delete next[key];
    setPending(next);
  }
  // Saved edits stop overlaying once a board newer than the save has arrived.
  function settlePending(clearSeen = false) {
    if (agentsFetching) return;
    let changed = false;
    const next = Object.assign({}, pendingEdits);
    if (clearSeen && (pendingEdits.seen ?? []).length > 0) { delete next.seen; changed = true; }
    for (const k of Object.keys(pendingEdits)) {
      if (k === "seen") continue;
      if (pendingEdits[k].done) { delete next[k]; changed = true; }
      else if ((pendingEdits[k].applied ?? []).length > 0) { next[k] = Object.assign({}, pendingEdits[k], { applied: [] }); changed = true; }
    }
    if (changed) setPending(next);
  }
  Timer {
    interval: 1000; repeat: true; running: Object.keys(root.pendingEdits).length > 0
    onTriggered: {
      const now = Date.now();
      const keys = Object.keys(root.pendingEdits).filter(k => k !== "seen");
      // No answer in 30 s: show the board as it stands. A save whose boards never moved settles after 6 s.
      const lost = keys.filter(k => !root.pendingEdits[k].done && now - root.pendingEdits[k].at > 30000);
      if (lost.length > 0) root.taskNotice = { key: lost[0], text: "June didn't answer; this is what the board says", pending: "", from: "", undo: null };
      root.dropPending(lost.concat(keys.filter(k => root.pendingEdits[k].done && now - root.pendingEdits[k].at > 6000)));
    }
  }
  // "saved" and its undo fade after a few seconds; refusals stay until the next edit.
  Timer { id: noticeFade; interval: 5000; onTriggered: if (root.taskNotice.text === "saved") root.taskNotice = { key: root.taskNotice.key, text: "", pending: "", from: "", undo: null } }
  // A review or question the user opened is seen everywhere at once; the daemon answers with the agents board.
  function markSeen(key) {
    const next = Object.assign({}, pendingEdits);
    next.seen = (pendingEdits.seen ?? []).concat([key]);
    setPending(next);
    send({ op: "seen", requestId: rid(), keys: [key] });
  }
  function fetchBoards(agenda, agents) {
    if (agenda) send({ op: "agenda", requestId: rid() });
    if (agents && send({ op: "agents", requestId: rid() })) agentsFetching = true;
  }
  // "3 min ago" moves on without a new board.
  Timer { interval: 60000; running: root.boardsWanted; repeat: true; onTriggered: root.boardNow = Date.now() }
  // The panel holding the moment opened, marked in the strip; "" for none.
  property string markedPanel: ""
  // Each strip lands on a day as it opens: on its newest panel, or on the panel holding the moment.
  // A whole new view rather than changes to it: on attach, or as the day turns.
  signal viewReset()
  signal landed(string panel)
  // Each history request with the read cache's epoch when it was asked: a reply from before the hidden revision moved
  // may hold what is hidden now, so it is neither kept nor shown, and the day is asked for again.
  property var asked: ({})
  function ask(request) {
    if (!send(request)) return false;
    const next = Object.assign({}, asked);
    next[request.requestId] = { epoch: readCache.epoch, date: request.date ?? "", at: request.at };
    asked = next;
    return true;
  }
  function answered(requestId) {
    const was = asked[requestId];
    if (was === undefined) return null;
    const next = Object.assign({}, asked);
    delete next[requestId];
    asked = next;
    return was;
  }
  function listDays() { ask({ op: "days", requestId: rid() }); }
  function openDay(date) {
    if (date === today) backToToday();
    else if (linked) ask({ op: "day", requestId: rid(), date: date });
    else {
      // Offline, a day opened online in the last week reads from the cache; any other needs a connection.
      const items = Cache.day(readCache.record, date);
      if (items === null) { say("that day needs a connection"); return; }
      past = { date: date, items: items, at: "", cached: true };
      markedPanel = "";
      sync();
      landed("");
    }
  }
  function openMoment(id) {
    if (id === undefined) return;
    if (!linked) { say("that moment needs a connection"); return; }
    ask({ op: "day", requestId: rid(), at: id });
  }
  function backToToday() {
    if (past === null) return;
    past = null;
    markedPanel = "";
    sync();
    landed("");
  }
  function search(words) {
    searchId = rid();
    hits = [];
    hitsMore = false;
    searchDone = words.trim() === "";
    if (searchDone) return;
    if (!send({ op: "search", requestId: searchId, query: words, limit: 50 })) { searchDone = true; say("search needs a connection"); }
  }
  // June's page (june-page.mjs): what she does behind the scenes and her identity files, from the daemon's `june`
  // reply, asked for at each hello, every minute (every 15 seconds while the page is open), and soon after what she is
  // doing changes. The status line says who is waiting on whom; the page opens from it.
  property var junePage: null
  property real pageNow: Date.now()
  property bool pageOpen: false
  property string pageTab: "now"
  readonly property var presence: JunePage.presence(view.items, view.state, junePage)
  readonly property var pageTabs: JunePage.tabs(view.items, view.state, junePage, pageNow)
  // The chat header's rail: her promises, the clankers on what she watches (as the floor draws them), her next look.
  readonly property var juneRail: JunePage.rail(junePage, agentsView.rail, pageNow, JunePage.lastSaid(view.items))
  function fetchPage() {
    pageNow = Date.now();
    if (linked && (features ?? []).indexOf("june-page") >= 0) send({ op: "june", requestId: rid() });
  }
  Timer { interval: root.pageOpen ? 15000 : 60000; running: root.linked; repeat: true; onTriggered: root.fetchPage() }
  readonly property string pageKey: [view.state.running, view.state.background ?? 0, view.state.following ?? 0, view.state.queued ?? 0].join("|")
  onPageKeyChanged: pageSoon.restart()
  onPageOpenChanged: if (pageOpen) fetchPage()
  Timer { id: pageSoon; interval: 1500; onTriggered: root.fetchPage() }
  // One identity file open on the page: its text and revision, an edit on its way, and what the last save said.
  property var identity: ({ name: "", text: "", revision: "", truncated: false, busy: false, notice: "" })
  property string identityPendingId: ""
  function openIdentity(name) {
    const id = rid();
    identity = { name: name, text: "", revision: "", truncated: false, busy: true, notice: "" };
    if (send({ op: "identity", requestId: id, name: name })) identityPendingId = id;
    else identity = Object.assign({}, identity, { busy: false, notice: "needs a connection" });
  }
  function saveIdentity(text) {
    const id = rid();
    if (!send({ op: "identity", requestId: id, name: identity.name, text: text, revision: identity.revision })) {
      identity = Object.assign({}, identity, { notice: "needs a connection" });
      return;
    }
    identityPendingId = id;
    identity = Object.assign({}, identity, { busy: true, notice: "" });
  }
  function closeIdentity() { identity = { name: "", text: "", revision: "", truncated: false, busy: false, notice: "" }; identityPendingId = ""; }
  // A row on the page opens a task on the Agents board, or the Needs You list; the boards act on AGENTSREQUEST.
  property var agentsRequest: null
  signal taskRequested(string key, bool inWindow, string column)
  function openAgents(task, inWindow, column = "chat") {
    if (task) {
      pageOpen = false;
      taskRequested(task, inWindow ?? (windowShown && !shown), column);
      return;
    }
    agentsRequest = { task: task ?? "", seq: (agentsRequest?.seq ?? 0) + 1 };
    terminalOpen = false;
    windowTerminalOpen = false;
    editorOpen = false;
    windowEditorOpen = false;
    windowTab = "agents";
    overlayTab = "agents";
    pageOpen = false;
    wantBoards();
  }

  // June's poses from every avatar set, the first set winning a shared name. The wrapper names the local sets, a
  // personal one (when this machine has it) before the base set from the package; without a local personal set, the
  // daemon's comes first, loaded over HTTP from the path its hello gives this device.
  readonly property var artDirs: (Quickshell.env("JUNE_DESKTOP_ART") || "").split(":").filter(d => d !== "")
  readonly property bool localPersonal: artDirs.length > 1
  // Each set read, by its place in the order: the daemon's at -1, then the local ones from 0.
  property var artSources: ({})
  property var poses: []
  // Rooms, window views, and props from every set, the first set winning a shared id.
  property var scenery: ({ rooms: [], plates: [], props: [] })

  Instantiator {
    model: root.artDirs
    delegate: FileView {
      required property string modelData
      path: modelData + "/manifest.json"
      blockLoading: true
    }
    onObjectAdded: (index, object) => root.addArt(index, "file://" + root.artDirs[index] + "/", object.text())
  }

  // The daemon's set, when this machine has no personal set of its own: its manifest from the hello's path, on the
  // listener's host. A daemon without a set answers 404 and the local sets stand alone.
  // The pictures the user's messages brought, on the listener's host under the hello's path; "" without one.
  property string attached: ""
  // Where the daemon serves a task's media (the hello's `media`, src/media.ts), "" before it says.
  property string media: ""
  // Where the daemon serves Recall evidence June cites (the hello's `evidence`, src/evidence.ts), "" before it says.
  property string evidence: ""
  function attachedUrl(path) {
    const origin = /^(wss?):\/\/([^/]+)/.exec(url);
    return origin && typeof path === "string" && path !== "" ? (origin[1] === "wss" ? "https://" : "http://") + origin[2] + path : "";
  }

  function fetchArt(path) {
    if (localPersonal || typeof path !== "string" || path === "") return;
    const origin = /^(wss?):\/\/([^/]+)/.exec(url);
    if (!origin) return;
    const base = (origin[1] === "wss" ? "https://" : "http://") + origin[2] + path;
    const request = new XMLHttpRequest();
    request.onreadystatechange = () => {
      if (request.readyState !== XMLHttpRequest.DONE) return;
      if (request.status === 200) addArt(-1, base, request.responseText);
      else if (request.status !== 404) console.warn("june desktop: the daemon's avatar set did not load:", request.status);
    };
    request.open("GET", base + "manifest.json");
    request.send();
  }

  function addArt(order, base, text) {
    const sources = Object.assign({}, artSources);
    try {
      const manifest = JSON.parse(text);
      sources[order] = { poses: Compose.readPoses(manifest, base), scenery: Scenery.readScenery(manifest, base), clankers: Clankers.readClankers(manifest, base) };
    }
    catch (e) { console.warn("june desktop: no usable avatar set at", base); sources[order] = { poses: [], scenery: null, clankers: null }; }
    artSources = sources;
    const ordered = Object.keys(sources).map(Number).sort((a, b) => a - b).map(k => sources[k]);
    // The workers' clankers ride along with the scenery, which reaches every panel.
    scenery = Object.assign(Scenery.mergeScenery(ordered.map(s => s.scenery)), { clankers: Clankers.mergeClankers(ordered.map(s => s.clankers)) });
    // Real art only, once there is any: the base set's drawn placeholders are left out (Compose.mergePoses).
    poses = Compose.mergePoses(ordered.map(s => s.poses));
    sync();
  }

  FontLoader { source: root.fonts ? "file://" + root.fonts + "/ShantellSans[BNCE,INFM,SPAC,wght].ttf" : "" }
  FontLoader { source: root.fonts ? "file://" + root.fonts + "/ShantellSans-Italic[BNCE,INFM,SPAC,wght].ttf" : "" }
  FontLoader { source: root.fonts ? "file://" + root.fonts + "/DelaGothicOne-Regular.ttf" : "" }
  FontLoader { source: root.fonts ? "file://" + root.fonts + "/ZenKakuGothicNew-Bold.ttf" : "" }
  FontLoader { source: root.fonts ? "file://" + root.fonts + "/ZenKakuGothicNew-Regular.ttf" : "" }

  ListModel { id: strip } // newest panel first, so the list grows upward from the input
  // The newest panel's JSON, which live June shows on its own (a ListModel's rows do not notify a binding).
  property string newestPanel: ""

  readonly property var currentScreen: {
    const name = Hyprland.focusedMonitor ? Hyprland.focusedMonitor.name : "";
    return Quickshell.screens.find(s => s.name === name) || Quickshell.screens[0];
  }
  readonly property bool focusedFullscreen: Boolean(Hyprland.focusedWorkspace && Hyprland.focusedWorkspace.hasFullscreen)
  function focusedScreen() {
    return currentScreen;
  }
  // The unfold: 0 is live June alone (her newest panel and compose bar), 1 the full strip around them. About a quarter
  // second either way.
  property real unfold: 0
  // The compose bar stays put through the unfold when it is already on screen, coming from live June.
  property bool cardSteady: false
  // Between live June and the full strip both show for the length of the unfold, her panel and compose bar where the
  // strip's are, so nothing blinks: she goes once the strip has grown around her, and comes at once as it shrinks.
  property bool miniBridge: false
  NumberAnimation {
    id: unfolding
    target: root
    property: "unfold"
    duration: 220
    easing.type: Easing.OutQuart
    onFinished: {
      if (root.unfold > 0.001) {
        if (root.miniBridge) { root.miniBridge = false; live.instant = true; root.hideMini(); Qt.callLater(() => live.instant = false); }
        return;
      }
      root.shown = false;
      if (root.miniBridge) { root.miniBridge = false; live.refocus(); Qt.callLater(() => live.instant = false); }
    }
  }
  function unfoldTo(target) {
    unfolding.stop();
    unfolding.from = unfold;
    unfolding.to = target;
    unfolding.start();
  }
  function show(startNormal) {
    const fromMini = miniShown;
    targetScreen = fromMini ? miniScreen : focusedScreen();
    cardSteady = fromMini;
    if (fromMini) miniBridge = true;
    else hideMini();
    overlayLeader = false;
    overlayHelp = false;
    overlayNormal = Boolean(startNormal) || KeyNav.initialNormalMode({ tab: overlayTab, narrow: !boardsPaper.fits, past: past !== null });
    shown = true;
    window.talk.landOnNewest();
    unfoldTo(1);
    if (overlayNormal) Qt.callLater(() => window.enterNormal());
  }
  function hide() {
    if (!shown) return;
    cardSteady = false;
    miniBridge = false;
    unfoldTo(0);
  }
  // Tab in the strip's compose bar: shrink back into live June, her compose bar open with any draft.
  function toMini() {
    if (!shown) return;
    if (!liveEnabled) { hide(); return; }
    miniScreen = targetScreen;
    live.instant = true;
    miniShown = true;
    miniSummoned = true;
    miniInput = true;
    miniBridge = true;
    cardSteady = true;
    unfoldTo(0);
  }


  // Live June, the minimised form. Summoned by the first Alt tap, she opens with the user's note ready; she also pops
  // up by herself with a reply that finishes while the strip is hidden, and tucks herself away after a while.
  property bool miniShown: false
  property bool miniSummoned: false
  property bool miniInput: false
  property bool miniMessage: false
  property string miniText: ""
  // When her latest desktop reply arrived; a recent one shows again above the note when she is summoned.
  property real miniTextAt: 0
  property var miniScreen: Quickshell.screens[0]
  // The newest desktop reply already shown, so each pops up once; null until the first view arrives.
  property var seenReply: null
  property real idleSince: Date.now()
  property bool wasRunning: false
  property var oneShot: null
  property real now: Date.now()
  // An hour that lights every panel, set through the `light` IPC call to preview the day; -1 for each panel's own.
  property real lightHour: -1
  readonly property string liveState: Live.liveState({ view: view, linked: linked, now: new Date(now), idleSince: idleSince, once: oneShot })

  Timer { interval: 30000; running: true; repeat: true; onTriggered: root.now = Date.now() }
  Timer { id: oneShotEnd; onTriggered: { root.oneShot = null; root.now = Date.now(); } }
  Timer {
    id: tuckAway
    // Set per reply: longer to read, longer to stay (see readingTime in live.mjs).
    interval: 8000
    onTriggered: {
      if (live.hovered || root.miniInput) { restart(); return; }
      root.miniMessage = false;
      if (!root.miniSummoned) root.miniShown = false;
    }
  }

  function playOnce(state, ms) {
    oneShot = { state: state, until: Date.now() + ms };
    now = Date.now();
    oneShotEnd.interval = ms;
    oneShotEnd.restart();
  }
  function showMini() {
    if (shown) return;
    if (!liveEnabled) { show(); return; }
    wantBoards();
    miniScreen = focusedScreen();
    if (liveState === "snoozing") playOnce("waking", 1500);
    miniShown = true;
    miniSummoned = true;
    miniInput = true;
    miniMessage = miniText !== "" && Live.recent(miniTextAt, Date.now());
  }
  // Open the note under whatever she is showing, and keep her until the user sends or dismisses it.
  function answerMini() {
    miniSummoned = true;
    miniInput = true;
    tuckAway.stop();
  }
  function hideMini() {
    miniShown = false;
    miniSummoned = false;
    miniInput = false;
    miniMessage = false;
    tuckAway.stop();
  }
  function popReply(item) {
    miniMessage = true;
    if (!miniShown) {
      miniScreen = focusedScreen();
      miniShown = true;
      miniSummoned = false;
      playOnce("pop-in", 1800);
    }
    tuckAway.interval = Live.readingTime(miniText);
    tuckAway.restart();
  }
  // After each view change: note when a run ends, and pop up for a newly finished desktop reply while the strip is
  // hidden.
  function watchLive() {
    const running = Boolean(view.state.running || view.state.compacting);
    if (wasRunning && !running) idleSince = Date.now();
    wasRunning = running;
    now = Date.now();
    const latest = Live.newReply(view.items, seenReply);
    if (seenReply === null) { seenReply = latest ? latest.id : ""; return; }
    if (!latest) return;
    seenReply = latest.id;
    miniText = Live.excerpt(latest.text);
    miniTextAt = Date.now();
    if (Live.shouldPopReply({ overlayShown: shown, windowVisible: root.readJuneWindow().visible, liveEnabled: liveEnabled, quiet: quiet })) popReply(latest);
  }
  // Turning live June off puts her away at once.
  onLiveEnabledChanged: if (!liveEnabled) hideMini()

  // A command never queues: a /stop delivered hours late would stop an unrelated run.
  function stopJune() {
    if (send({ op: "command", requestId: rid(), name: "stop" })) say("stopping");
    else say("/stop needs a connection");
  }

  IpcHandler {
    target: "june"
    function toggle(): void { root.shown ? root.hide() : root.show(); }
    function open(): void { root.show(); }
    function refresh(): void { root.refresh(); }
    function close(): void { root.hide(); }
    // The other size (Hyprland's long press of Alt while June shows, Jon 2026-11-26): the full strip shrinks into live
    // June and she grows into it, as Tab does; with neither showing, live June comes.
    function mini(): void {
      if (root.shown) root.toMini();
      else if (root.miniShown && root.liveEnabled) root.show();
      else root.showMini();
    }
    // Lights every panel as if at this hour (0 to 24, fractional), to preview the day's light; a negative hour or
    // "now" goes back to each panel's own.
    function light(hour: string): void { const h = Number(hour); root.lightHour = hour === "now" || isNaN(h) ? -1 : h; }
    // The strip in an ordinary window, for the launcher.
    function window(): void { root.windowShown = true; }
    // The window on one of its five pages: terminal, floor, june, desk or editor (or the older chat, strip, agents and
    // projects).
    function tab(name: string): void {
      const p = Desktop.normalizePage(name);
      root.windowShown = true;
      if (p === "terminal") root.openTerminal(true);
      else if (p === "editor") root.openEditor(true);
      else if (p) { root.windowTerminalOpen = false; root.windowEditorOpen = false; root.windowTab = p; }
    }
    // June's history: a day by its date (YYYY-MM-DD), a moment by its entry id, or back to today.
    function day(date: string): void { root.openDay(date); }
    function at(id: string): void { root.openMoment(Strip.momentOf("june:at/" + id)); }
    function today(): void { root.backToToday(); }
    // Live June on, off, or flipped (anything else), as the window's toggle does.
    function live(state: string): void { root.liveEnabled = state === "on" ? true : state === "off" ? false : !root.liveEnabled; }
    // Do not disturb on or off (mako's mode when mako runs); anything else flips it.
    function quiet(state: string): void { root.setQuiet(state === "on" ? true : state === "off" ? false : !root.quiet); }
    // Follow the system's colour scheme, or hold to dark or light.
    function scheme(name: string): void { if (Desktop.SCHEMES.includes(name)) root.scheme = name; }
    // The comic strip or the console style; anything else flips between them.
    function look(name: string): void { root.look = Console.LOOKS.includes(name) ? name : root.look === "console" ? "comic" : "console"; }
    // The Alt tap (Jon, 2026-11-26): live June on and off, her compose bar open; Tab there opens the full strip. When
    // she has popped up by herself, the tap opens her compose bar under her news, as if she had been summoned; from
    // the full strip it puts everything away. With live June off, it opens and closes the strip.
    function cycle(): void {
      const action = Live.cycleAction({
        overlayShown: root.shown,
        windowVisible: root.readJuneWindow().visible,
        liveEnabled: root.liveEnabled,
        miniShown: root.miniShown,
        miniInput: root.miniInput,
      });
      if (action === "hide") root.hide();
      else if (action === "focusWindow") root.focusJuneWindow();
      else if (action === "show") root.show();
      else if (action === "hideMini") root.hideMini();
      else if (action === "answerMini") root.answerMini();
      else root.showMini();
    }
  }

  LiveWindow {
    id: live
    voice: root.voice
    screen: root.miniScreen
    shown: root.miniShown && (!root.shown || root.miniBridge) && root.liveEnabled
    panelJson: root.newestPanel
    history: root.youSaid
    activity: root.activity
    poses: root.poses
    now: root.now
    hourOverride: root.lightHour
    scenery: root.scenery
    sky: root.view.state.sky ?? null
    attached: root.attached
    inputShown: root.miniInput
    // Where the strip's compose bar is on her screen: on its tab bar when the boards do not fit beside the strip.
    dock: Board.overlayBoards((root.miniScreen ? root.miniScreen.width : 1920) - Math.min(Theme.stripWidth, (root.miniScreen ? root.miniScreen.width : 1920) - 32)).fits ? 22 : 10 + 46 + 8
    // Sent from her compose bar: it closes, and she stays a while to show the answer coming.
    send: (text, followUp) => {
      if (!root.submit(text, followUp)) return false;
      root.miniInput = false; root.miniMessage = false; root.miniSummoned = false;
      tuckAway.interval = 8000; tuckAway.restart();
      return true;
    }
    stop: () => root.stopJune()
    draft: root.draft
    setDraft: text => root.draft = text
    attachments: root.outbox
    unattach: index => root.unattach(index)
    preview: QtObject {
      readonly property bool open: false
      function show(item) { root.show(false); preview.show(item); }
    }
    paste: fallback => root.pasteInto(fallback)
    onOpenStrip: root.show(false)
    onOpenStripNormal: root.show(true)
    onCopyText: text => { Quickshell.clipboardText = text; root.say("copied"); }
    onOpenLink: url => { if (root.openLink(url)) root.hideMini(); }
    onVisitPatrol: idx => { if (patrolWindow.visitIndex(idx)) root.hideMini(); }
    onLeaderCommand: (action, arg) => root.runLeaderCommand(action, arg, true)
    onDismissed: root.hideMini()
  }

  // Persistent patrolling clanker window: rests in Hyprland's bottom margin gap on the focused monitor while minimised
  // June is away, and rides smoothly up onto her panel when she rises.
  PatrolWindow {
    id: patrolWindow
    screen: live.visible ? root.miniScreen : root.currentScreen
    agents: root.agentsView.working ?? []
    active: root.liveEnabled && !root.shown && (live.visible || !root.focusedFullscreen)
    perched: live.shown
    perchBottom: live.panelTopFromBottom
    showKeyBadges: live.shown && live.normalMode
    onVisit: (host, terminal) => root.visitSession(host, terminal, "", false)
  }

  FileView { id: tokenFile; path: Quickshell.env("JUNE_DESKTOP_TOKEN_FILE") || ""; blockLoading: true }

  property alias voice: speech
  Speech {
    id: speech
    link: connection
    listening: root.linked && (stripWindow.focused || root.shown || (live.shown && live.inputShown))
    items: root.past ? root.past.items : root.view.items
    staged: root.stageInWindow || root.stageInOverlay
    news: root.past === null
  }
  // The microphone in the compose bars, June's and the clankers'. She is quiet while he speaks.
  property alias ear: hearing
  Hearing { id: hearing; hush: () => { if (speech.status.playing) speech.act("stop"); } }
  // Where the living comic is in sight. Over the ordinary window, the overlay's is the one that speaks.
  property bool stageInWindow: false
  property bool stageInOverlay: false
  // The recording she speaks with, chosen on the settings page.
  property alias juneVoice: voiceKeeper
  JuneVoice { id: voiceKeeper; link: connection; speech: root.voice; hush: () => root.voice.act("stop") }
  Connection {
    id: connection
    url: root.url
    token: () => { tokenFile.reload(); return tokenFile.text().trim(); }
    onReceived: reply => { speech.receive(reply); voiceKeeper.receive(reply); if (reply.type !== "speech" && reply.type !== "voice") root.receive(reply); }
  }
  Timer { id: toastTimer; interval: 6000; onTriggered: { root.toast = ""; root.toastUndo = null; } }
  // What the toast's undo does, when it has one: done & close's, for a sheet already put away.
  property var toastUndo: null
  function undoToast() { const u = toastUndo; toast = ""; toastUndo = null; if (u) u(); }

  function rid() { seq += 1; return "gui-" + Date.now() + "-" + seq; }
  function send(request) { return connection.send(request); }
  function refresh() { connection.refresh(); }
  function take(action) {
    if (!linked || taking[action.reply]) return;
    const requestId = rid();
    if (!send({ op: action.op, requestId: requestId, reply: action.reply, revision: action.revision })) return;
    const pending = Object.assign({}, taking);
    pending[action.reply] = requestId;
    taking = pending;
    say(action.op === "retake" ? "choosing another take…" : action.op === "restore" ? "restoring the previous take…" : "restoring the next take…");
  }
  function say(text, undo) { toast = text; toastUndo = typeof undo === "function" ? undo : null; toastTimer.restart(); }

  // Pictures and files waiting for the next message, shared by the desktop client's balloon and the strip window's: pasted,
  // dropped or picked, read by attach.sh, held to the daemon's limits by attach.mjs, and sent with the words.
  property var outbox: []
  property var pasteFallback: null
  readonly property string attachScript: Quickshell.shellPath("attach.sh")
  Process {
    id: attacher
    stdout: StdioCollector { onStreamFinished: root.attachRead(text) }
    // Exit 1 from a paste: the clipboard holds words, so they go into the balloon as before.
    onExited: (code, status) => { if (code !== 0 && root.pasteFallback) root.pasteFallback(); root.pasteFallback = null; }
  }
  function attachPaths(paths) {
    if (paths.length === 0) return;
    if (attacher.running) { say("still reading the last files; attach these again in a moment"); return; }
    pasteFallback = null;
    attacher.command = Attach.readCommand(attachScript, paths);
    attacher.running = true;
  }
  function pasteInto(fallback) {
    // Still reading files: words can go in as they are.
    if (attacher.running) { fallback(); return; }
    pasteFallback = fallback;
    attacher.command = Attach.pasteCommand(attachScript);
    attacher.running = true;
  }
  // Not `attached`, which already names where the daemon serves what messages brought.
  function attachRead(text) {
    const read = Attach.parse(text);
    if (read.items.length === 0 && read.refused.length === 0) return;
    pasteFallback = null;
    const admitted = Attach.admit(outbox, Draft.keyed(read.items));
    outbox = admitted.outbox;
    const refused = read.refused.concat(admitted.refused);
    if (refused.length > 0) say("not attached: " + refused.join("; "));
  }
  function unattach(index) { outbox = outbox.filter((_, i) => i !== index); }

  // Files and screenshots for a task's reply (TaskDetail.qml), by task key: picked or pasted, read by attach.sh as the
  // chat's are, held to what org-edit takes (attach.mjs admitReply), and kept until sent or removed. One object for
  // every board. Native windows have their own selection so they cannot send an inline draft's files.
  readonly property QtObject replyAttach: ReplyFiles { shell: root }
  readonly property QtObject frameAttach: ReplyFiles { shell: root }
  // The words every compose bar shares (Composer.qml). With the outbox they are the draft DraftKeeper keeps on disk, so
  // an unsent message outlasts a restart; it is never sent by itself, only by submit().
  property string draft: ""
  DraftKeeper {
    id: draftKeeper
    draft: root.draft
    outbox: root.outbox
    holds: handoff.keeping
    onRestored: (text, outbox) => { root.outbox = outbox; root.draft = text; }
  }

  // The task sheets' unsent replies, kept on disk by task (ReplyKeeper.qml), so a restart loses none (Jon, 2026-12-18).
  ReplyKeeper { id: replyKeeper }
  readonly property var replyDrafts: replyKeeper
  // Messages marked to be answered (flags.mjs), kept with the unsent replies until they are. While `answering`, the compose
  // bar stays with what is being read, in the search bar's place.
  readonly property var flags: Flags.kept(replyKeeper.texts["june|flags"] ?? "")
  property bool answering: false
  function setFlags(next) { replyKeeper.set("june|flags", Flags.keep(next)); }
  /** Mark a line (stage-history.mjs), or let it go; with TEXT, only those words of it. */
  function flag(beat, text) {
    const f = Flags.flagOf(beat);
    let next = flags;
    if (text !== "") { f.text = Flags.excerpt(text, Flags.LETTERS); next = next.filter(o => o.id !== f.id); }
    const was = next.length;
    next = Flags.toggled(next, f);
    if (next.length === was && was > 0) { say("an answer takes " + Flags.MOST + " messages at most"); return; }
    setFlags(next);
    answering = next.length > 0;
  }
  function unflag(id) { setFlags(flags.filter(f => f.id !== id)); }
  // Keep a refused send recoverable even if its window closed while awaiting the reply.
  readonly property QtObject frameDrafts: QtObject {
    readonly property bool loaded: replyKeeper.loaded
    function get(key) { return replyKeeper.get("window|" + key); }
    function set(key, text) { replyKeeper.set("window|" + key, text); }
  }

  // Offline (see "Offline clients" in docs/interfaces.org): what Jon sent and June has not yet shown, kept on disk and
  // delivered in order on each hello (OutboxKeeper.qml), and what the strip and boards last read, for this pairing
  // (ReadCache.qml). Handoff.qml moves words between the draft and the outbox without losing them on a failed write.
  Handoff {
    id: handoff
    host: root
    keeper: outboxKeeper
    drafts: draftKeeper
  }
  OutboxKeeper {
    id: outboxKeeper
    linked: root.linked
    send: request => root.send(request)
  }
  readonly property var pending: Outbox.pending(outboxKeeper.entries, root.now, outboxKeeper.flying)
  // The daemon's features on this link, null before its hello; caching reads needs `hidden` and `unauthorized`, and
  // waits for this link's first view reset to reconcile the hidden revision.
  property var features: null
  // Each open task's heading as the daemon last read it (its heading reply, or { error }), by key; asked for by the
  // task page whenever the boards show its revision moved. An older daemon without "heading" leaves the page on
  // what the boards carry.
  property var headings: ({})
  property var headingAsks: ({})
  // Keys asked for while a read of them was already out (an edit landed meanwhile), read once more when it answers;
  // and keys asked for before this link's hello, or lost with the last link, asked for once the hello comes.
  property var headingAgain: ({})
  property var headingWaiting: ({})
  function fetchHeading(key) {
    if (key === "") return;
    if (!linked || features === null) { headingWaiting[key] = true; return; }
    if ((features ?? []).indexOf("heading") < 0) return;
    if (Object.values(headingAsks).indexOf(key) >= 0) { headingAgain[key] = true; return; }
    const id = rid();
    if (!send({ op: "heading", requestId: id, key: key })) { headingWaiting[key] = true; return; }
    const next = Object.assign({}, headingAsks); next[id] = key; headingAsks = next;
  }
  function headingAnswered(id, value) {
    const key = headingAsks[id];
    const asks = Object.assign({}, headingAsks); delete asks[id]; headingAsks = asks;
    const next = Object.assign({}, headings); next[key] = value; headings = next;
    if (headingAgain[key]) { delete headingAgain[key]; fetchHeading(key); }
  }
  // Documents a task links, read on its sheet (src/document.ts), by host and link: the daemon's reply, or { error }. A
  // read that finds the same words keeps the object it had, so the page showing it is not drawn again.
  readonly property bool documentSupported: linked && (features ?? []).indexOf("document") >= 0
  property var documents: ({})
  property var documentAsks: ({})
  function documentSlot(link, host) { return (host ?? "") + "\n" + link; }
  function fetchDocument(link, host) {
    const slot = documentSlot(link, host);
    if (Object.values(documentAsks).indexOf(slot) >= 0) return;
    const id = rid();
    if (!documentSupported || !send({ op: "document", requestId: id, link: link, host: host ?? "" })) return;
    const a = Object.assign({}, documentAsks); a[id] = slot; documentAsks = a;
  }
  function documentAnswered(id, reply) {
    const slot = documentAsks[id];
    const a = Object.assign({}, documentAsks); delete a[id]; documentAsks = a;
    const value = reply.type === "error" ? { error: reply.message || "not read" } : Object.assign({}, reply, { requestId: "" });
    if (documents[slot] !== undefined && JSON.stringify(documents[slot]) === JSON.stringify(value)) return;
    const next = Object.assign({}, documents);
    delete next[slot]; next[slot] = value;
    // The last forty read.
    const slots = Object.keys(next);
    for (let i = 0; i < slots.length - 40; i++) delete next[slots[i]];
    documents = next;
  }
  // The desk's find (ProjectsBoard.qml): the daemon's answer for the last words asked, { query, results, more }, and
  // the request on its way, whose answer alone is kept; an older daemon without "find" answers nothing.
  property var found: null
  property string findPendingId: ""
  function findTasks(query) {
    if (!linked || (features ?? []).indexOf("find") < 0) { found = { query: query, results: [], more: false }; return; }
    const id = rid();
    if (send({ op: "find", requestId: id, query: query })) findPendingId = id;
  }
  // The desk's archived or deleted tasks (src/archived.ts), from the shelf its ARCHIVED or TRASH pick asked for: null
  // while asked; and restores.
  readonly property bool archiveSupported: linked && (features ?? []).indexOf("archive") >= 0
  readonly property bool trashSupported: linked && (features ?? []).indexOf("trash") >= 0
  property var archived: null
  property string archivedShelf: "archive"
  property string archivedPendingId: ""
  property var restoreAsks: ({})
  function fetchArchived(shelf) {
    archivedShelf = shelf === "trash" ? "trash" : "archive";
    if (archivedShelf === "trash" ? !trashSupported : !archiveSupported) { archived = []; return; }
    archived = null;
    const id = rid();
    if (send({ op: "archived", requestId: id, shelf: archivedShelf })) archivedPendingId = id;
  }
  function restoreTask(file, heading) {
    if (!archiveSupported) { say("restoring needs a connection to a newer June"); return false; }
    const id = rid();
    if (send({ op: "unarchive", requestId: id, file: file, heading: heading })) { const a = Object.assign({}, restoreAsks); a[id] = true; restoreAsks = a; return true; }
    return false;
  }
  // Snooze a task off needs you until UNTIL ("YYYY-MM-DD HH:MM", its new SCHEDULED), or wake it with "none"; and settle
  // a resting session, which closes its terminal and keeps its saved session (Boards.snooze, Boards.settle). Both answer
  // with the agents board, which the reply handler keeps as any other.
  readonly property bool snoozeSupported: linked && (features ?? []).indexOf("snooze") >= 0
  readonly property bool settleSupported: linked && (features ?? []).indexOf("settle") >= 0
  property var boardAsks: ({})
  function snoozeTask(key, until) {
    if (!snoozeSupported) { say("snoozing needs a connection to a newer June"); return false; }
    const id = rid();
    if (!send({ op: "snooze", requestId: id, key: key, until: until })) { say("needs a connection"); return false; }
    const a = Object.assign({}, boardAsks); a[id] = until === "none" ? "woken" : "snoozed"; boardAsks = a;
    return true;
  }
  function settleSession(host, terminal) {
    if (!settleSupported) { say("settling needs a connection to a newer June"); return; }
    const id = rid();
    if (!send({ op: "settle", requestId: id, host: host, terminal: terminal })) { say("needs a connection"); return; }
    const a = Object.assign({}, boardAsks); a[id] = "settled"; boardAsks = a;
  }
  // A blocked session's permission prompt answered from the floor (src/answer.ts): REQUEST is the need's
  // { host, terminal, expect, prompt }. The daemon presses the key only while that prompt is still on the session's screen.
  readonly property bool answerSupported: linked && (features ?? []).indexOf("answer") >= 0
  property var answerAsks: ({})
  function answerDialog(request, answer) {
    if (!answerSupported || !request) { say("answering needs a connection to a newer June"); return; }
    const id = rid();
    if (send({ op: "answer", requestId: id, host: request.host, terminal: request.terminal, answer: answer, expect: request.expect, prompt: request.prompt })) {
      const a = Object.assign({}, answerAsks); a[id] = answer; answerAsks = a;
    }
  }
  // Agent sessions' threads for the task sheet (src/thread.ts), by the key board.mjs taskThreads gives each session:
  // the daemon's thread reply, or { error }. A read asked for while one of the same session is out is made once more
  // when it answers, so the page ends on the newest. Words for a live session go into its terminal (say).
  readonly property bool threadSupported: linked && (features ?? []).indexOf("thread") >= 0
  property var threads: ({})
  property var threadAsks: ({})
  property var threadAgain: ({})
  property var sayAsks: ({})
  // What a live session is doing now (src/thread.ts parseActivity), by the same key: one read at a time each.
  readonly property bool activitySupported: linked && (features ?? []).indexOf("activity") >= 0
  property var activities: ({})
  property var activityAsks: ({})
  function fetchActivity(t) {
    if (!t || !t.key || !t.live || !activitySupported) return;
    for (const id in activityAsks) if (activityAsks[id] === t.key) return;
    const id = rid();
    if (send({ op: "activity", requestId: id, host: t.host, terminal: t.terminal })) { const a = Object.assign({}, activityAsks); a[id] = t.key; activityAsks = a; }
  }
  function activityAnswered(id, reply) {
    const key = activityAsks[id];
    const a = Object.assign({}, activityAsks); delete a[id]; activityAsks = a;
    const next = Object.assign({}, activities); next[key] = reply.type === "error" ? { error: reply.message || "not read" } : reply; activities = next;
  }
  function fetchThread(t) {
    if (!t || !t.key || !threadSupported) return;
    for (const id in threadAsks) if (threadAsks[id].key === t.key) { threadAgain[t.key] = t; return; }
    const id = rid();
    const request = t.live ? { op: "thread", requestId: id, host: t.host, terminal: t.terminal } : { op: "thread", requestId: id, host: t.host, agent: t.agent, session: t.session };
    if (send(request)) { const a = Object.assign({}, threadAsks); a[id] = t; threadAsks = a; }
  }
  function threadAnswered(id, reply) {
    const t = threadAsks[id];
    const a = Object.assign({}, threadAsks); delete a[id]; threadAsks = a;
    const next = Object.assign({}, threads); next[t.key] = reply.type === "error" ? { error: reply.message || "not read" } : reply; threads = next;
    const again = threadAgain[t.key];
    if (again) { delete threadAgain[t.key]; fetchThread(again); }
  }
  // DONE(ok, message) once the daemon has typed TEXT into the live session T, FILES beside it, or refused.
  function sayTo(t, text, files, done) {
    if (!threadSupported || !t || !t.live) { done(false, "answering a session needs a connection to a newer June"); return; }
    const id = rid();
    const request = { op: "say", requestId: id, host: t.host, terminal: t.terminal, agent: t.agent, text: text };
    if (t.followUp) request.followUp = { key: t.followUp, session: t.session };
    if ((files ?? []).length > 0) request.files = files;
    if (!send(request)) { done(false, "not connected"); return; }
    const a = Object.assign({}, sayAsks); a[id] = { t: t, done: done }; sayAsks = a;
  }
  // A TODO from the desk's field, through the outbox as the chat's messages go, for June to file.
  function captureTask(text, where) {
    if (!outboxKeeper.loaded || outboxKeeper.newer) { say("the outbox is not ready; try again in a moment"); return; }
    const id = outboxKeeper.keep(text, [], true, ok => say(ok ? "captured for June to file" : "not saved on this device"), "capture", where ?? "");
    if (id === "") say("not saved on this device");
  }
  property bool reconciled: false
  // Refused by the daemon's unauthorized frame: nothing read is shown or kept until a hello says otherwise.
  readonly property bool refused: outboxKeeper.refused
  property bool everLinked: false
  // A pairing is the daemon's address with this device's token; its digest names the cache, never the token itself.
  function pairingKey() {
    tokenFile.reload();
    const token = tokenFile.text().trim();
    return url !== "" && token !== "" ? Qt.md5(url + "\n" + token) : "";
  }
  ReadCache {
    id: readCache
    Component.onCompleted: key = root.pairingKey()
    boards: root.linked && root.features !== null && root.features.indexOf("hidden") >= 0 && root.features.indexOf("unauthorized") >= 0
    live: boards && root.reconciled
    onReady: root.showCached()
  }
  // Offline with nothing live: the cached chat, days and boards, marked with when they were read.
  property bool showingCache: false
  function showCached() {
    if (linked || refused) return;
    const cached = Cache.view(readCache.record);
    const d = Cache.days(readCache.record);
    if (cached === null && d === null && readCache.record.agenda === undefined && readCache.record.agents === undefined) return;
    if (cached !== null && view.items.length === 0) { view = cached; showingCache = true; }
    if (d !== null && days.length === 0) { days = d.days; today = d.today; }
    if (agendaBoard === null && readCache.record.agenda) agendaBoard = readCache.record.agenda.value;
    if (agentsBoard === null && readCache.record.agents) agentsBoard = readCache.record.agents.value;
    sync();
  }
  // An older daemon refuses a token without its frame: two closes after the socket opened, before hello, say so.
  readonly property string offlineLine: connection.unanswered >= 2 && !refused
    ? "pairing needed: check this device's token"
    : Cache.offlineLine({ refused: refused, waiting: outboxKeeper.waiting, fetchedAt: Cache.fetchedAt(readCache.record), everLinked: everLinked, host: host })

  // The daemon's unauthorized frame: this device is not paired any more. Everything read goes, from the screen and the
  // disk; the outbox keeps what waits and pauses until a hello. Nothing else (a restart, a timeout, a proxy error, a
  // close without the frame) wipes anything.
  function unpaired() {
    readCache.wipe();
    view = Strip.emptyView();
    scrollDays = ({});
    scrollAsks = ({});
    scrollWanted = "";
    showingCache = false;
    days = [];
    past = null;
    hits = [];
    agendaBoard = null;
    agentsBoard = null;
    sync();
  }
  // file:// URLs from a picker or a drop, as paths.
  function pathsOf(urls) { return Array.from(urls).map(u => decodeURIComponent(String(u).replace(/^file:\/\//, ""))).filter(p => p.startsWith("/")); }

  function receive(reply) {
    // The outbox reads every frame: a hello starts delivery, an answer ends the attempt in flight.
    outboxKeeper.receive(reply);
    if (reply.type === "error" && reply.code === "unauthorized") {
      unpaired();
      say(reply.message || "This device is not paired with June");
      return;
    }
    if (reply.type === "hello") {
      features = Outbox.featuresOf(reply);
      if (reply.device) localDevice = String(reply.device);
      reconciled = false;
      // Reads the last link never answered, and those asked for before this one, go out again on this one.
      const unread = Object.values(headingAsks).concat(Object.keys(headingWaiting));
      headingAsks = ({});
      headingAgain = ({});
      headingWaiting = ({});
      for (const k of unread) if (Object.values(headingAsks).indexOf(k) < 0) fetchHeading(k);
      // Threads the last link never answered are read again when their page next asks; words it never confirmed are not
      // typed again, since they may have been.
      threadAsks = ({});
      threadAgain = ({});
      documentAsks = ({});
      const unsaid = Object.values(sayAsks);
      sayAsks = ({});
      for (const ask of unsaid) ask.done(false, "the link dropped; look at the session before sending again");
      activityAsks = ({});
      // A new link: replies to what the last one asked never come, and the token may be new (a re-pairing).
      asked = ({});
      readCache.newLink();
      const key = pairingKey();
      if (key !== readCache.key) readCache.key = key;
      // A daemon that cannot say what was hidden since, or that this device was refused (an older one, after a
      // rollback), keeps no cache: one kept before could show what it hides now.
      if (features.indexOf("hidden") < 0 || features.indexOf("unauthorized") < 0) {
        readCache.wipe();
        // A past day on show from that cache goes with it.
        if (past !== null && past.cached === true) { past = null; markedPanel = ""; sync(); }
      }
      fetchArt(reply.avatar);
      root.attached = attachedUrl(reply.attached);
      root.media = attachedUrl(reply.media);
      root.evidence = attachedUrl(reply.evidence);
      // A new connection must ask again to keep the boards fresh; an edit sent on the old one may never be answered.
      const unanswered = Object.keys(pendingEdits).filter(k => k !== "seen" && !pendingEdits[k].done);
      if (unanswered.length > 0) taskNotice = { key: unanswered[0], text: "The connection dropped; this is what the board says", pending: "", from: "", undo: null };
      dropPending(unanswered);
      if (clankerPendingId !== "") {
        clankerPendingId = "";
        clankerDeleting = false;
        clankerNotice = { text: "The connection dropped", busy: false, seq: clankerNotice.seq + 1, saved: "", deleted: false };
      }
      if (createPendingId !== "") {
        createPendingId = "";
        createNotice = { text: "The connection dropped", busy: false, seq: createNotice.seq + 1, key: "" };
      }
      if (startPendingId !== "") {
        startPendingId = "";
        startNotice = { text: "The connection dropped; look at the floor before starting it again", busy: false };
      }
      agentsFetching = false;
      if (boardsWanted) fetchBoards(true, true);
      else if (liveEnabled) wantBoards();
      // The status line needs the page: what she waits on the user for is in it.
      fetchPage();
      return;
    }
    if (reply.type === "june") {
      junePage = reply.page;
      pageNow = Date.now();
      return;
    }
    if (reply.type === "identity" && reply.requestId === identityPendingId) {
      identityPendingId = "";
      identity = { name: reply.name, text: reply.text, revision: reply.revision, truncated: reply.truncated === true, busy: false, notice: reply.saved ? "saved" : "" };
      if (reply.saved) fetchPage();
      return;
    }
    if (reply.type === "error" && reply.requestId !== undefined && reply.requestId === identityPendingId) {
      identityPendingId = "";
      identity = Object.assign({}, identity, { busy: false, notice: reply.message });
      return;
    }
    if (reply.type === "agenda") {
      agendaBoard = reply.agenda;
      readCache.keep("agenda", reply.agenda, reply.revision);
      boardRevisions = Object.assign({}, boardRevisions, { agenda: reply.revision });
      settlePending();
      return;
    }
    if (reply.type === "task") {
      const key = pendingById(reply.requestId);
      if (key === "") return;
      const held = pendingEdits[key];
      const next = Object.assign({}, pendingEdits);
      delete next[key];
      const rest = Board.nextQueued(held.change, held.queue ?? []);
      setPending(next);
      if (reply.from) {
        if (actsOut[key]) { const o = Object.assign({}, actsOut); o[reply.key] = o[key]; delete o[key]; actsOut = o; }
        taskMoved(reply.from, reply.key);
      }
      // What was tapped meanwhile goes next, against what this one wrote.
      if (rest.length > 0) {
        sendEdit(reply.key, rest[0], (held.applied ?? []).concat([held.change]), rest.slice(1), held.undo);
        if (reply.from) {
          // Until the boards carry the new key, the task is found by the one it had (board.mjs taskPage).
          if (pendingEdits[reply.key]) { const moved = Object.assign({}, pendingEdits); moved[reply.key] = Object.assign({}, moved[reply.key], { from: reply.from }); setPending(moved); }
          taskNotice = Object.assign({}, taskNotice, { from: reply.from });
        }
        return;
      }
      next[reply.key] = Object.assign({}, held, { queue: [], done: true, at: Date.now() }, reply.from ? { from: reply.from } : {});
      setPending(Object.assign({}, next));
      settleActs(reply.key, false);
      // A reply saved without the resume or close it asked for says so, and stays until the next edit.
      taskNotice = { key: reply.key, from: reply.from ?? "", text: reply.warning || "saved", pending: "", undo: reply.warning ? null : held.undo };
      if (!reply.warning) noticeFade.restart();
      return;
    }
    if (reply.type === "edit" && reply.requestId === editPendingId) {
      editPendingId = "";
      toast = "";
      if (reply.host) editorHost = reply.host;
      // An Editor tab with no link keeps the link the frame last opened, for "Open in Emacs".
      const same = editorAsk && editorAsk.host === reply.host && editorAsk.terminal === reply.terminal;
      if (!same || editLink !== "") editorAsk = { host: reply.host, terminal: reply.terminal, link: "", edit: editLink !== "" ? editLink : "", seq: (editorAsk?.seq ?? 0) + 1 };
      showEditor(editInWindow);
      askBuffers("", false);
      return;
    }
    if ((reply.type === "buffers" || reply.type === "error") && reply.requestId !== undefined && buffersAsks[reply.requestId] !== undefined) {
      const askInfo = buffersAsks[reply.requestId];
      const asks = Object.assign({}, buffersAsks);
      delete asks[reply.requestId];
      buffersAsks = asks;
      const expectedHost = editorAsk?.host || editorHost;
      if (reply.type === "buffers") {
        if (!askInfo.host || !expectedHost || askInfo.host === expectedHost) editorBuffers = reply.buffers ?? [];
      } else if (askInfo.acted) say(reply.message || "Emacs did not answer");
      return;
    }
    if (reply.type === "taskbar") {
      if (reply.taskbar && reply.taskbar.revision !== syncedTaskbar?.revision) syncedTaskbar = reply.taskbar;
      return;
    }
    if (reply.type === "error" && reply.requestId !== undefined && reply.requestId === editPendingId) {
      editPendingId = "";
      say(reply.message);
      return;
    }
    if (reply.type === "deploy" && reply.requestId === startPendingId) {
      startPendingId = "";
      startNotice = { text: "", busy: false };
      fetchBoards(false, true);
      visitSession(reply.host, reply.terminal, "", windowShown && !shown);
      return;
    }
    if (reply.type === "error" && reply.requestId !== undefined && reply.requestId === startPendingId) {
      startPendingId = "";
      startNotice = { text: reply.message, busy: false };
      return;
    }
    if (reply.type === "roster" && reply.requestId === clankerPendingId) {
      clankerPendingId = "";
      const del = clankerDeleting;
      clankerDeleting = false;
      clankerNotice = { text: del ? "" : "saved", busy: false, seq: clankerNotice.seq + 1, saved: reply.slug ?? "", deleted: del };
      if (!del) clankerNoticeFade.restart();
      fetchBoards(false, true);
      return;
    }
    if (reply.type === "error" && reply.requestId !== undefined && reply.requestId === clankerPendingId) {
      clankerPendingId = "";
      clankerDeleting = false;
      clankerNotice = { text: reply.message, busy: false, seq: clankerNotice.seq + 1, saved: "", deleted: false };
      return;
    }
    if (reply.type === "create" && reply.requestId === createPendingId) {
      createPendingId = "";
      if (reply.agenda) {
        agendaBoard = reply.agenda;
        readCache.keep("agenda", reply.agenda, reply.revision);
        boardRevisions = Object.assign({}, boardRevisions, { agenda: reply.revision });
      }
      createNotice = { text: "", busy: false, seq: createNotice.seq + 1, key: reply.key ?? "" };
      if (reply.state === "AUTO") fetchBoards(false, true);
      return;
    }
    if (reply.type === "error" && reply.requestId !== undefined && reply.requestId === createPendingId) {
      createPendingId = "";
      createNotice = { text: reply.message || "could not create task", busy: false, seq: createNotice.seq + 1, key: "" };
      return;
    }
    if (reply.type === "error" && reply.requestId !== undefined && pendingById(reply.requestId) !== "") {
      const key = pendingById(reply.requestId);
      dropPending([key]);
      settleActs(key, true);
      taskNotice = { key: key, text: reply.message, pending: "", from: "", undo: null };
      return;
    }
    if (reply.type === "heading" && headingAsks[reply.requestId] !== undefined) { headingAnswered(reply.requestId, reply); return; }
    if ((reply.type === "document" || reply.type === "error") && reply.requestId !== undefined && documentAsks[reply.requestId] !== undefined) { documentAnswered(reply.requestId, reply); return; }
    if ((reply.type === "activity" || reply.type === "error") && reply.requestId !== undefined && activityAsks[reply.requestId] !== undefined) { activityAnswered(reply.requestId, reply); return; }
    if ((reply.type === "thread" || reply.type === "error") && reply.requestId !== undefined && threadAsks[reply.requestId] !== undefined) { threadAnswered(reply.requestId, reply); return; }
    if ((reply.type === "say" || reply.type === "error") && reply.requestId !== undefined && sayAsks[reply.requestId] !== undefined) {
      const a = Object.assign({}, sayAsks); const ask = a[reply.requestId]; delete a[reply.requestId]; sayAsks = a;
      ask.done(reply.type === "say", reply.type === "error" ? (reply.message || "not sent") : "");
      if (reply.type === "say") fetchThread(ask.t);
      return;
    }
    if ((reply.type === "answer" || reply.type === "error") && reply.requestId !== undefined && answerAsks[reply.requestId] !== undefined) {
      const a = Object.assign({}, answerAsks); const answer = a[reply.requestId]; delete a[reply.requestId]; answerAsks = a;
      say(reply.type === "error" ? (reply.message || "not answered") : answer === "allow" ? "allowed once" : "denied");
      return;
    }
    if (reply.type === "archived" && reply.requestId === archivedPendingId) { archivedPendingId = ""; archived = reply.tasks ?? []; return; }
    if (reply.type === "error" && reply.requestId !== undefined && reply.requestId === archivedPendingId) { archivedPendingId = ""; archived = []; say(reply.message || "archive failed"); return; }
    if ((reply.type === "watch" || reply.type === "error") && reply.requestId !== undefined && watchAsks[reply.requestId] !== undefined) {
      const key = watchAsks[reply.requestId];
      const a = Object.assign({}, watchAsks); delete a[reply.requestId]; watchAsks = a;
      if (reply.type === "error") { const h = Object.assign({}, watchHeld); delete h[key]; watchHeld = h; }
      say(reply.type === "error" ? (reply.message || "watch failed") : reply.on ? "June is watching this task." : "June stopped watching this task.");
      return;
    }
    if ((reply.type === "unarchive" || reply.type === "error") && reply.requestId !== undefined && restoreAsks[reply.requestId]) {
      const a = Object.assign({}, restoreAsks); delete a[reply.requestId]; restoreAsks = a;
      if (reply.type === "error") say(reply.message || "restore failed");
      else { say("restored: " + String(reply.text ?? "").replace(/^\*+\s+(?:(?:TODO|AUTO|WORK|LOOK|HOLD|DONE)\s+)?/, "")); fetchArchived(archivedShelf); }
      return;
    }
    if (reply.type === "find" && reply.requestId === findPendingId) { findPendingId = ""; found = { query: reply.query, results: reply.results ?? [], more: reply.more === true }; return; }
    if (reply.type === "error" && reply.requestId !== undefined && reply.requestId === findPendingId) { findPendingId = ""; say(reply.message || "find failed"); return; }
    if (reply.type === "error" && reply.requestId !== undefined && headingAsks[reply.requestId] !== undefined) {
      headingAnswered(reply.requestId, { error: reply.message || "error" });
      return;
    }
    if ((reply.type === "agents" || reply.type === "error") && reply.requestId !== undefined && boardAsks[reply.requestId] !== undefined) {
      const a = Object.assign({}, boardAsks); const did = a[reply.requestId]; delete a[reply.requestId]; boardAsks = a;
      say(reply.type === "error" ? (reply.message || "not " + did) : did);
      if (reply.type === "error") return;
    }
    if (reply.type === "agents") {
      agentsFetching = false;
      settlePending(true);
      agentsBoard = reply.agents;
      readCache.keep("agents", reply.agents, reply.revision);
      boardRevisions = Object.assign({}, boardRevisions, { agents: reply.revision });
      return;
    }
    if (reply.type === "view") {
      if (reply.reset === true) {
        // The hidden revision first: when it moved, the cached chat and days go before anything new is kept, and
        // a past day or search on show is asked for again under the new revision.
        if (features !== null && features.indexOf("hidden") >= 0 && readCache.reconcile(reply.state?.hidden ?? "")) {
          hits = [];
          searchDone = true;
          // The living comic's days too; the reset this came with asks for them again.
          scrollDays = ({});
          // The day on show may hold what is hidden now: it empties at once, and fills again from the daemon.
          if (past !== null && past.date) {
            past = { date: past.date, items: [], at: "" };
            markedPanel = "";
            sync();
            ask({ op: "day", requestId: rid(), date: past.date });
          }
        }
        reconciled = true;
        showingCache = false;
      }
      view = Strip.applyView(view, reply);
      // What the conversation shows is June's: those outbox entries lose their words.
      outboxKeeper.fold(view.items);
      readCache.keepChat(view);
      const revisions = view.state?.boards;
      if (boardsWanted && revisions) {
        const agenda = (revisions.agenda ?? "") !== "" && revisions.agenda !== boardRevisions.agenda;
        const agents = (revisions.agents ?? "") !== "" && revisions.agents !== boardRevisions.agents;
        // Asked once per revision: a streaming reply sends the same state many times a second.
        if (agenda || agents) boardRevisions = { agenda: revisions.agenda ?? boardRevisions.agenda, agents: revisions.agents ?? boardRevisions.agents };
        fetchBoards(agenda, agents);
      }
      const tb = view.state?.taskbar;
      if (tb && tb.revision !== syncedTaskbar?.revision) syncedTaskbar = tb;
      // A fresh view, on attach or at the day's start: the days may have moved on.
      if (reply.reset === true) { scrollWanted = ""; listDays(); viewReset(); }
      sync();
      watchLive();
      return;
    }
    if (reply.type === "days") {
      const was = answered(reply.requestId);
      if (was !== null && was.epoch !== readCache.epoch) { listDays(); return; }
      days = reply.days;
      today = reply.today;
      if (was !== null) readCache.keep("days", { days: reply.days, today: reply.today }, "");
      wantScrollDays();
      return;
    }
    if (reply.type === "day") {
      if (gotScrollDay(reply)) return;
      const was = answered(reply.requestId);
      // Asked before the hidden revision moved: it may show what is hidden now. Ask again.
      if (was !== null && was.epoch !== readCache.epoch) {
        if (was.at !== undefined) openMoment(was.at);
        else openDay(was.date);
        return;
      }
      if (reply.today && reply.at === undefined) { backToToday(); return; }
      // A moment the living comic already has in its list is found there, with all that was said since below it.
      if (livingShown && reply.at !== undefined && scrollDays[reply.date] !== undefined) {
        if (past !== null) { past = null; sync(); }
        markedPanel = "";
        landed(String(reply.at));
        return;
      }
      if (was !== null && !reply.today) readCache.keepDay(reply.date, reply.items);
      past = { date: reply.date, items: reply.items, at: reply.at ?? "" };
      sync();
      markedPanel = past.at === "" ? "" : Strip.panelOf(Strip.panels(past.items), past.at);
      landed(markedPanel);
      return;
    }
    if (reply.type === "search") {
      if (reply.requestId !== searchId) return;
      hits = reply.hits;
      hitsMore = reply.more;
      searchDone = true;
      return;
    }
    if (reply.type === "reply" || reply.type === "error") {
      const pending = Object.assign({}, taking);
      for (const id of Object.keys(pending)) if (pending[id] === reply.requestId) delete pending[id];
      taking = pending;
    }
    if (reply.type === "reply") say(reply.text);
    else if (reply.type === "error") say(reply.message);
  }

  // Bring the list model in step with the view, touching only panels that changed, so streaming redraws one panel.
  // Each panel gets its recorded pose and side; legacy choices derive from its id and the art available then.
  // The panel she is answering in shows the pose of the moment instead.
  // When a run ends, the panel she answered in keeps her talking pose until her real face arrives (expression.ts picks
  // it a few seconds later), so no guessed face shows in between; after this long, a stand-in.
  readonly property int faceHoldMs: 6000
  property real faceHoldUntil: 0
  property bool syncWasRunning: false
  // Per-screen presentation state, including the live pose to hold, for composeStrip in compose.mjs.
  property var composeMemory: ({ sides: {}, poseIds: {}, livePoses: {} })
  Timer { id: faceHold; onTriggered: root.sync() }

  function sync() {
    // A past day is fixed: nothing runs in it.
    const list = Strip.panels(past ? past.items : view.items);
    const running = !past && Boolean(view.state.running || view.state.compacting);
    if (syncWasRunning && !running) {
      faceHoldUntil = Date.now() + faceHoldMs;
      faceHold.interval = faceHoldMs + 50;
      faceHold.restart();
    }
    syncWasRunning = running;
    const composed = Compose.composeStrip(list, past ? Strip.emptyView().state : view.state, poses, composeMemory, !past && Date.now() < faceHoldUntil);
    const rows = composed.reverse().map(p => ({ pid: p.id, json: JSON.stringify(p) }));
    newestPanel = rows.length > 0 ? rows[0].json : "";
    let same = rows.length === strip.count;
    for (let i = 0; same && i < rows.length; i++) same = strip.get(i).pid === rows[i].pid;
    if (!same && rows.length === strip.count + 1) {
      let shifted = true;
      for (let i = 0; shifted && i < strip.count; i++) shifted = strip.get(i).pid === rows[i + 1].pid;
      if (shifted) { strip.insert(0, rows[0]); same = true; }
    }
    if (!same) {
      strip.clear();
      for (const row of rows) strip.append(row);
      return;
    }
    for (let i = 0; i < rows.length; i++) if (strip.get(i).json !== rows[i].json) strip.setProperty(i, "json", rows[i].json);
  }

  // Send from any compose bar. A command goes only over a live link and never queues. A message goes into the outbox
  // on disk first (OutboxKeeper.keep), with its attachments, before anything touches the network; the compose bar
  // clears at once, but the draft on disk stays until the outbox has the message, and comes back if it could not be
  // kept. Offline it waits there, shown at the foot of the chat, and goes on the next hello.
  // What the user said to June today, newest first, for Up in each of her compose bars.
  readonly property var youSaid: Strip.youSaid(view.items)
  // Answers June has ready for what she just asked (src/answers.ts), one tap each over the compose bar.
  readonly property var offers: view.state?.offers ?? null
  readonly property var offered: linked && offers ? offers.answers.map(o => o.text) : []
  // A message has gone into the outbox.
  signal submitted()
  function submit(text, followUp, voice) {
    const input = Strip.readInput(text);
    if (input.kind === "empty" && outbox.length === 0) return true;
    if (input.kind === "refuse") { say(input.message); return false; }
    if (input.kind === "command") {
      if (!send({ op: "command", requestId: rid(), name: input.name, args: input.args })) { say("/" + input.name + " needs a connection"); return false; }
      return true;
    }
    if (!outboxKeeper.loaded || outboxKeeper.newer) { say("the outbox is not ready; your balloon is kept"); return false; }
    if (!handoff.send(Flags.answer(flags, input.kind === "empty" ? "" : input.text), outbox, followUp, voice)) return false;
    submitted();
    setFlags([]); answering = false;
    if (!linked) say(refused ? "saved; it waits until this device is paired again" : "saved; June gets it when she is reachable");
    // Sent from a past day, the message joins today's conversation, so the strip follows it there.
    backToToday();
    return true;
  }

  // The pending list's actions (PendingList.qml), through Handoff.qml: Edit puts the words and attachments back into
  // the draft, on disk, and only then takes the entry out of the outbox; the next Send gives it a new id.
  function editPending(id) { handoff.edit(id); }
  function retryPending(id) { if (outboxKeeper.retry(id) && !linked) say("it goes when June is reachable"); }
  function deletePending(id) { handoff.remove(id); }
  StripWindow { id: stripWindow; shell: root }

  // Max mode: the strip at the screen's right edge, full height, unfolding out of live June's card, which stays in the
  // same corner as in min mode. See "Live June" in docs/interfaces.org.
  PanelWindow {
    id: window
    visible: root.shown
    screen: root.targetScreen
    // The screen's size, which the window takes once mapped; the layout keys on it rather than the window's own, which is
    // 100 × 100 while hidden and 0 for a moment each time it maps (see page).
    readonly property real screenWidth: root.targetScreen ? root.targetScreen.width : width
    readonly property real screenHeight: root.targetScreen ? root.targetScreen.height : height
    anchors { top: true; bottom: true; left: true; right: true }
    exclusionMode: ExclusionMode.Ignore
    color: "transparent"
    WlrLayershell.layer: WlrLayer.Overlay
    WlrLayershell.namespace: "june-desktop"
    WlrLayershell.keyboardFocus: WlrKeyboardFocus.Exclusive
    // What shows the conversation: the comic, or the living comic while this device has it on.
    readonly property var talk: root.livingShown ? livingTalk : list
    // The bottom bar searches rather than talks: in June's days, and in the living comic wherever it is not live.
    readonly property bool answering: root.livingShown && livingTalk.reading && root.answering && root.flags.length > 0
    readonly property bool searchBar: !answering && (masthead.onDays || (root.livingShown && livingTalk.reading))
    onAnsweringChanged: if (answering && root.shown && !root.overlayNormal) Qt.callLater(() => composer.focusInput())
    readonly property string activeColumn: boardsPaper.fits ? root.overlayColumn : root.overlayTab
    property var hints: []
    property string hintTyped: ""
    function clearHints() { hints = []; hintTyped = ""; }
    // A terminal put away (q, ✕, a tab) takes the keyboard with it as it hides: back to the mode on show, or
    // nothing has it and neither NORMAL's keys nor typing work.
    function keysBack() {
      if (!root.shown) return;
      if (root.overlayNormal) overlayNormalCatcher.forceActiveFocus();
      else if (window.searchBar) window.enterNormal();
      else composer.focusInput();
    }
    // June's search field in her days lens (Masthead findWanted, findDone): the keys to it, and away with its words.
    function openJuneFind() { carried = false; Qt.callLater(() => overlayField.focusField()); }
    // The keys came to the field along with the list: the month does not come up over it until the field is pressed.
    property bool carried: false
    function carryToFind() { carried = true; overlayField.focusField(); }
    function putAwayFind() { hitOpening = false; overlayField.text = ""; overlayFind.filter = ""; overlayField.letGo(); }
    // A hit chosen, its moment on the way (JuneFind onChooseHit).
    property bool hitOpening: false
    // The reader was writing to June when they went back to read, so the keys return to that with her.
    property bool typedLive: false
    Connections { target: root; function onLanded(panel) { if (window.hitOpening) window.putAwayFind(); } }
    // The living comic went from June live to what was said, or back, as in the window (StripWindow.qml).
    Connections {
      target: livingTalk
      function onReadingChanged() {
        if (!root.shown || !root.livingShown) return;
        const typing = !root.overlayNormal && !overlayTasks.hasKeys && window.activeColumn === "chat";
        root.answering = false;
        if (livingTalk.reading) { window.typedLive = typing; if (typing && !masthead.chosen) Qt.callLater(() => { if (window.searchBar) window.carryToFind(); }); return; }
        masthead.daysLens = false; window.putAwayFind();
        if (typing || window.typedLive) Qt.callLater(() => { if (!window.searchBar) composer.focusInput(); });
      }
    }
    Connections {
      target: masthead
      function onOnDaysChanged() { if (root.livingShown && root.past === null && masthead.onDays) livingTalk.readBack(); }
      function onLiveWanted() { if (livingTalk.reading) livingTalk.landOnNewest(); }
    }
    function enterNormal() {
      root.overlayNormal = true;
      root.overlayLeader = false;
      clearHints();
      composer.blurInput();
      overlayNormalCatcher.forceActiveFocus();
    }
    function enterInsert() {
      // Typing is talking to her: from the days lens, back to chat.
      if (masthead.onDays && !window.answering) masthead.toChat();
      if (window.searchBar) livingTalk.landOnNewest();
      if (!boardsPaper.fits && root.overlayTab !== "chat") root.overlayTab = "chat";
      root.overlayNormal = false;
      root.overlayLeader = false;
      root.overlayHelp = false;
      clearHints();
      root.overlayColumn = "chat";
      composer.focusInput();
    }
    function pointColumn(name, moving, at) {
      if (moving && !overlayTasks.followColumn(at)) return;
      if (moving && (overlayTasks.hasKeys || root.overlayColumn !== name)) enterNormal();
      if (root.overlayColumn === name) return;
      root.overlayColumn = name;
      if (moving) overlayHistory.followFocus();
    }
    function activeAgentsBoard() { return boardsPaper.fits ? wideAgents : overlayAgents; }
    // h or l from COLUMN, or from the terminal's NORMAL (its onMove): the page beside it, as the navbar lays them out.
    function moveFrom(column, delta) {
      const ab = activeAgentsBoard();
      const pb = activeProjectsBoard();
      const dest = KeyNav.stepHorizontal({ column, agentSection: ab.mode, projectSection: pb.mode, delta });
      if (dest.column === column && dest.section === "") return;
      if (dest.column === "terminal" || dest.column === "editor") { root.overlayPageKey(dest.column === "terminal" ? 1 : 5); return; }
      const out = column === "terminal" || column === "editor";
      if (out) root.overlayPage(dest.column);
      else if (boardsPaper.fits) root.overlayColumn = dest.column; else root.overlayTab = dest.column;
      if (dest.section !== "") {
        if (dest.column === "agents") ab.setSection(dest.section);
        else if (dest.column === "projects") pb.setSection(dest.section);
      }
      if (out) window.enterNormal();
    }
    function activeProjectsBoard() { return boardsPaper.fits ? wideProjects : overlayProjects; }
    // A page's icon pressed where that page already shows: a sheet up on it goes away (Jon, 2026-12-11); with none, the
    // page goes home as before.
    function pageAgain(name) {
      if (name === "chat") {
        if (root.pageOpen || masthead.browseOpen) { masthead.closeBrowse(); root.pageOpen = false; }
        else masthead.toChat();
        return;
      }
      const board = name === "agents" ? activeAgentsBoard() : activeProjectsBoard();
      if (board.sheetOpen) { while (board.dismissSheet()) {} }
      else board.resetHome();
    }
    // A lens from a navbar page's list (NavBar lenses): the page, and there that lens, June's search, her page or settings.
    function openLens(page, lens) {
      // Any choice but search puts the calendar and search away.
      if (lens !== "search") masthead.closeBrowse();
      root.overlayPage(page);
      if (page === "agents") activeAgentsBoard().setSection(lens);
      else if (page === "projects") activeProjectsBoard().setSection(lens);
      else if (lens === "chat") { root.pageOpen = false; masthead.toChat(); }
      else if (lens === "search") { root.pageOpen = false; masthead.openBrowse(); }
      else { root.pageTab = lens === "settings" ? "settings" : "now"; root.pageOpen = true; }
      window.enterNormal();
    }
    // Where the overlay is, for back and forward (History.qml, history.mjs): its page, its boards' lenses, sheets and
    // pick, June's day and the terminal's session. Wide, the three columns are one page, the one with the keys its focus.
    readonly property var place: Hist.describe(Object.assign({
      page: root.terminalOpen ? "terminal" : root.editorOpen ? "editor" : boardsPaper.fits ? "columns" : root.overlayTab,
      focus: boardsPaper.fits ? root.overlayColumn : "",
      day: root.past?.date ?? "",
      juneSheet: root.pageOpen ? (root.pageTab === "settings" ? "settings" : "open") : "",
      june: masthead.chosen ? "days" : "",
      moment: root.past && root.past.at !== "" ? String(root.past.at) : "",
      juneSearch: overlayFind.searching ? "1" : "",
      juneQuery: overlayFind.searching ? overlayFind.query.trim() : "",
      juneFilter: overlayFind.searching ? overlayFind.filter : "",
      juneHit: overlayFind.searching ? overlayFind.currentHit : "",
      terminal: root.terminalOpen ? terminalOverlay.targetKey : "",
      terminalTask: root.terminalOpen ? terminalOverlay.taskKey : "",
    }, livingTalk.place, Hist.boardsPlace(activeAgentsBoard(), activeProjectsBoard())), {
      floorTask: Board.findTask(activeAgentsBoard().tasks, activeAgentsBoard().detailKey)?.title ?? "",
      deskTask: Board.findTask(activeProjectsBoard().agenda?.tasks, activeProjectsBoard().detailKey)?.title ?? "",
      terminal: root.terminalOpen ? terminalOverlay.label : "",
    })
    History {
      id: overlayHistory
      place: window.place
      layout: boardsPaper.fits ? "wide" : "narrow"
      onRestore: p => window.goTo(p)
      onRevert: (acts, again) => root.revertActs(acts, again)
      changes: root
    }
    // Back or forward to P: the page, then the boards, June's day and the session.
    function goTo(p) {
      if (p.page === "terminal") {
        root.openTerminal();
        if (p.terminal) terminalOverlay.showTarget(JSON.parse(p.terminal));
        overlayTasks.restore("terminal", p.terminalTask);
      } else if (p.page === "editor") {
        if (root.editorAsk) root.showEditor(false); else root.overlayPageKey(5);
      } else root.overlayPage(p.page === "columns" ? (p.focus || "chat") : p.page);
      if (p.juneSheet) root.pageTab = p.juneSheet === "settings" ? "settings" : "now";
      root.pageOpen = p.juneSheet === "open" || p.juneSheet === "settings";
      if (boardsPaper.fits && p.focus) root.overlayColumn = p.focus;
      Hist.restoreBoards(activeAgentsBoard(), activeProjectsBoard(), p);
      // June's day, or the moment a search opened in it; then her lens and the search itself, with its words, day and hit.
      const at = root.past && root.past.at !== "" ? String(root.past.at) : "";
      if (p.moment) { if (at !== p.moment) root.openMoment(Number(p.moment)); }
      else if ((root.past?.date ?? "") !== (p.day ?? "") || at !== "") { if (p.day) root.openDay(p.day); else root.backToToday(); }
      masthead.daysLens = p.june === "days";
      if (root.livingShown) livingTalk.revisit(p);
      if (p.juneSearch && root.livingShown) livingTalk.readBack();
      if (p.juneSearch) { overlayField.text = p.juneQuery ?? ""; overlayFind.restore(p.juneQuery ?? "", p.juneFilter ?? "", p.juneHit ?? ""); }
      if (root.terminalOpen || root.editorOpen) return;
      if (root.overlayNormal) overlayNormalCatcher.forceActiveFocus();
    }
    function activateFocusedPanel() {
      const p = window.talk.focusedPanel();
      if (!p) return;
      const acts = KeyNav.panelActions(p, root.attached);
      if (acts.length === 0) return;
      const first = acts[0];
      if (first.kind === "artifact" || first.kind === "file") preview.show(first.item);
      else if (first.kind === "link" && root.openLink(first.url)) root.hide();
    }
    function activateHint(h) {
      if (!h) return;
      if (h.kind === "artifact" || h.kind === "file") preview.show(h.item);
      else if (h.kind === "link" && h.url && root.openLink(h.url)) root.hide();
      else if (h.kind === "toggleTool" && typeof h.toggle === "function") h.toggle();
      else if (h.kind === "press") h.press();
    }
    function altNormal(key, text) { window.handleNormalKey({ key, text, modifiers: 0, accepted: false }); }
    // m and B, F, as the window has them (StripWindow.qml).
    function showHints() {
      const to = window.contentItem;
      const board = window.activeColumn === "agents" ? activeAgentsBoard() : window.activeColumn === "projects" ? activeProjectsBoard() : null;
      const found = overlayTasks.hasKeys ? Hints.clickables(overlayTasks.current, to) : board ? Hints.clickables(board, to) : (window.talk.visible && !root.pageOpen ? window.talk.collectVisibleHints(to) : []).concat(Hints.clickables(page, to, list));
      if (found.length === 0) { root.say("nothing to click in view"); return; }
      const codes = KeyNav.hintLabels(found.length);
      found.forEach((h, i) => { h.code = codes[i]; });
      window.hints = found; window.hintTyped = "";
    }
    function historyMenu(delta) {
      if ((delta < 0 ? overlayHistory.backMenu : overlayHistory.forwardMenu).length === 0) { root.say(delta < 0 ? "nowhere to go back to" : "nowhere to go forward to"); return; }
      overlayTabBar.openHistory(delta, overlayTabBar.visible ? overlayTabBar : composer);
    }
    function handleNormalKey(event) {
      if (event.key === Qt.Key_Space && (event.modifiers & Qt.ShiftModifier)) {
        if (!event.isAutoRepeat) overlayTasks.previewRow(window.activeColumn === "agents" ? activeAgentsBoard() : window.activeColumn === "projects" ? activeProjectsBoard() : null);
        event.accepted = true;
        return;
      }
      const ev = root.keyEv(event);
      if (window.hints.length > 0) {
        event.accepted = true;
        const r = KeyNav.typeHint(window.hints, window.hintTyped, ev);
        if (!r.done) { window.hintTyped = r.typed; return; }
        window.clearHints();
        window.activateHint(r.hint);
        return;
      }
      if (!root.overlayHelp && !root.overlayLeader && !preview.open) {
        if (juneSheet.handleKey(ev)) { event.accepted = true; return; }
        if (window.activeColumn === "agents") {
          const ab = activeAgentsBoard();
          if (ab.sheetOpen && ab.handleSheetKey(ev)) { event.accepted = true; return; }
          if (!ab.sheetOpen && ab.handleBoardKey(ev)) { event.accepted = true; return; }
        } else if (window.activeColumn === "projects") {
          const pb = activeProjectsBoard();
          if (pb.sheetOpen && pb.handleSheetKey(ev)) { event.accepted = true; return; }
          if (!pb.sheetOpen && pb.handleBoardKey(ev)) { event.accepted = true; return; }
        }
      }
      const res = KeyNav.dispatchNormalKey(ev, {
        surface: "overlay",
        column: window.activeColumn,
        leader: root.overlayLeader,
        helpOpen: root.overlayHelp,
        previewOpen: preview.open,
        previewZoomed: preview.zoom > 1,
      });
      if (!res) return;
      event.accepted = true;
      if (res.action === "noop") return;
      if (res.action === "closeHelp") { root.overlayHelp = false; return; }
      if (res.action === "toggleHelp") { root.overlayHelp = !root.overlayHelp; root.overlayLeader = false; return; }
      if (res.action === "openHelp") { root.overlayHelp = true; root.overlayLeader = false; return; }
      if (res.action === "openLeader") { root.overlayLeader = true; return; }
      if (res.action === "cancelLeader") { root.overlayLeader = false; return; }
      root.overlayLeader = false;
      if (preview.run(res)) return;
      if (boardsPaper.fits && window.activeColumn !== "chat" && (res.action === "enterInsert" || res.action === "search")) {
        (window.activeColumn === "agents" ? wideAgents : wideProjects).focusFind();
        return;
      }
      if (res.action === "enterInsert") { window.enterInsert(); return; }
      // June's search handed the keys to its hits (JuneFind toList): j and k walk them, Return opens, Esc puts it away.
      if (window.activeColumn === "chat" && overlayFind.visible && overlayFind.searching) {
        if (res.action === "step") { overlayFind.stepHit(res.delta); return; }
        if (res.action === "page") { overlayFind.stepHit(res.delta * 5); return; }
        if (res.action === "activate") { overlayFind.openSelected(); return; }
        if (res.action === "escape") { window.putAwayFind(); return; }
      }
      if (res.action === "escape" || res.action === "quit") {
        if (preview.open) { preview.close(); return; }
        if (window.activeColumn === "agents" && activeAgentsBoard().dismissSheet()) return;
        if (window.activeColumn === "agents" && activeAgentsBoard().clearFind()) return;
        if (window.activeColumn === "projects" && activeProjectsBoard().dismissSheet()) return;
        if (window.activeColumn === "projects" && activeProjectsBoard().clearFind()) return;
        if (!window.dismissHoveredSheet() && res.action === "quit") root.hide();
        return;
      }
      if (res.action === "moveColumn") {
        window.moveFrom(window.activeColumn, res.delta);
        return;
      }
      if (res.action === "setColumn") {
        if (boardsPaper.fits) root.overlayColumn = res.column; else root.overlayTab = res.column;
        return;
      }
      if (res.action === "lens") {
        if (window.activeColumn === "agents") activeAgentsBoard().cycleSection(res.delta);
        else if (window.activeColumn === "projects") activeProjectsBoard().cycleSection(res.delta);
        else masthead.cycleSection();
        return;
      }
      if (res.action === "flag") { if (root.livingShown) livingTalk.flagSpot(); return; }
      if (res.action === "jumpHeading") {
        if (window.activeColumn === "agents") activeAgentsBoard().stepSection(res.delta);
        else if (window.activeColumn === "projects") activeProjectsBoard().stepSection(res.delta);
        else window.talk.stepExchange(res.delta);
        return;
      }
      if (res.action === "tradeSize") { root.toMini(); return; }
      if (res.action === "toggleBottomTop") {
        if (window.activeColumn === "chat") window.talk.toggleBottomTop();
        else if (window.activeColumn === "agents") activeAgentsBoard().toggleBottomTop();
        else activeProjectsBoard().toggleBottomTop();
        return;
      }
      if (res.action === "step") {
        if (window.activeColumn === "chat") window.talk.stepPanel(res.delta);
        else if (window.activeColumn === "agents") activeAgentsBoard().stepRow(res.delta);
        else activeProjectsBoard().stepRow(res.delta);
        return;
      }
      if (res.action === "page") {
        if (window.activeColumn === "chat") window.talk.page(res.delta);
        else if (window.activeColumn === "agents") activeAgentsBoard().pageRows(res.delta);
        else activeProjectsBoard().pageRows(res.delta);
        return;
      }
      if (res.action === "copy") {
        const txt = KeyNav.panelCopyText(window.talk.focusedPanel());
        if (txt !== "") { Quickshell.clipboardText = txt; root.say("copied"); }
        return;
      }
      if (res.action === "activate") {
        if (window.activeColumn === "chat") activateFocusedPanel();
        else if (window.activeColumn === "agents") activeAgentsBoard().activateCurrent();
        else activeProjectsBoard().activateCurrent();
        return;
      }
      if (res.action === "fold") {
        if (window.activeColumn === "chat") window.talk.toggleFocusedTools();
        else if (window.activeColumn === "agents") activeAgentsBoard().foldCurrent();
        else if (window.activeColumn === "projects") activeProjectsBoard().foldCurrent();
        return;
      }
      if (res.action === "cycleFold" || res.action === "cycleAll") {
        const all = res.action === "cycleAll";
        if (window.activeColumn === "chat") window.talk.toggleFocusedTools();
        else if (window.activeColumn === "agents") activeAgentsBoard().cycleFold(all);
        else if (window.activeColumn === "projects") activeProjectsBoard().cycleFold(all);
        return;
      }
      if (res.action === "history") { if (res.delta < 0) overlayHistory.back(); else overlayHistory.forward(); return; }
      if (res.action === "hint") { window.showHints(); return; }
      if (res.action === "historyMenu") { window.historyMenu(res.delta); return; }
      if (res.action === "helpScroll") { keyOverlay.scrollHelp(res.delta); return; }
      if (res.action === "search" && root.livingShown && !masthead.chosen) { livingTalk.readBack(); Qt.callLater(window.carryToFind); return; }
      if (res.action === "search" || res.action === "calendar") { masthead.openBrowse(); return; }
      if (res.action === "stepDay") { masthead.stepDay(res.delta); return; }
      if (res.action === "today") { root.backToToday(); return; }
      if (res.action === "undo") {
        if (root.taskNotice?.undo && root.taskNotice?.key) overlayHistory.did(root.editTask(root.taskNotice.key, root.taskNotice.undo));
        return;
      }
      if (res.action === "attach") {
        if (!(overlayTasks.hasKeys && overlayTasks.current.page.attachFiles())) filePicker.open();
        return;
      }
      root.runLeaderCommand(res.action, res.app ?? "", true);
    }

    Item {
      id: overlayNormalCatcher
      Keys.onReleased: event => { if (event.key === Qt.Key_Space && !event.isAutoRepeat) overlayTasks.endPeek(); }
      focus: root.overlayNormal
      Keys.onPressed: event => { if (root.overlayNormal) window.handleNormalKey(event); }
    }

    onVisibleChanged: {
      if (visible) {
        if (root.overlayNormal) window.enterNormal();
        else if (boardsPaper.fits || root.overlayTab === "chat") composer.focusInput();
        else window.enterNormal();
        root.wantBoards();
      } else {
        root.overlayLeader = false;
        root.overlayHelp = false;
        window.clearHints();
      }
    }
    Connections {
      target: root
      // Her page takes the keys while it is up (JuneSheet handleKey).
      function onPageOpenChanged() { if (root.pageOpen && window.visible) { window.enterNormal(); Qt.callLater(() => { if (root.pageOpen) window.enterNormal(); }); } }
      function onOverlayTabChanged() {
        if (!boardsPaper.fits && root.overlayTab !== "chat") window.enterNormal();
        else if (window.visible && !root.overlayNormal && !window.searchBar) composer.focusInput();
      }
    }

    // Esc closes a preview first, then the sheet open on the board under the pointer, then hides from anywhere in the
    // desktop client, even after a click put the focus in a balloon to select its words.
    function dismissHoveredSheet() {
      if (root.pageOpen) { if (root.identity.name !== "") root.closeIdentity(); else root.pageOpen = false; return true; }
      for (const b of [overlayAgents, overlayProjects, wideAgents, wideProjects])
        if (b.visible && b.hovered && b.dismissSheet()) return true;
      if (livingTalk.visible && window.activeColumn === "chat" && livingTalk.out()) return true;
      return false;
    }
    Connections {
      target: masthead
      function onBrowseOpenChanged() {
        if (!masthead.browseOpen && window.visible) Qt.callLater(() => {
          if (root.overlayNormal || window.searchBar) window.enterNormal();
          else composer.focusInput();
        });
      }
    }
    Shortcut {
      sequence: "Escape"
      enabled: !root.overlayNormal && !masthead.browseOpen && !overlayTasks.hasKeys
      onActivated: {
        if (preview.open) preview.close();
        else if (root.pageOpen) window.enterNormal();
        else if (!window.dismissHoveredSheet()) window.enterNormal();
      }
    }
    // The arrow keys turn a PDF's pages in the preview, then step through what the message brought.
    Shortcut { sequences: ["Right", "PgDown"]; enabled: preview.paging || preview.stepping; onActivated: preview.next() }
    Shortcut { sequences: ["Left", "PgUp"]; enabled: preview.paging || preview.stepping; onActivated: preview.previous() }
    // Page through the strip: Ctrl+N toward newer panels, Ctrl+P toward earlier ones.
    Shortcut { sequence: "Ctrl+N"; onActivated: window.talk.page(1) }
    Shortcut { sequence: "Ctrl+P"; onActivated: window.talk.page(-1) }
    Shortcut { sequence: "Ctrl+R"; onActivated: root.refresh() }
    Shortcut { sequence: "Alt+1"; onActivated: root.overlayPageKey(1) }
    // Floor, June and desk: a tab when narrow, the column's keys when the boards stand beside the strip.
    Shortcut { sequence: "Alt+2"; onActivated: root.overlayPageKey(2) }
    Shortcut { sequence: "Alt+3"; onActivated: root.overlayPageKey(3) }
    Shortcut { sequence: "Alt+4"; onActivated: root.overlayPageKey(4) }
    Shortcut { sequence: "Alt+5"; onActivated: root.overlayPageKey(5) }
    // Back and forward, as a browser's (Jon, 2026-12-10); inside the terminal the program keeps Alt+← and Alt+→.
    // Alt+b and Alt+f as well, Emacs's back and forward (Jon, 2026-12-11); the terminal and editor take them from their
    // program (TerminalPane.appKey), and b and f do the same in NORMAL.
    Shortcut { sequences: ["Alt+Left", "Alt+B"]; onActivated: overlayHistory.back() }
    Shortcut { sequences: ["Alt+Right", "Alt+F"]; onActivated: overlayHistory.forward() }
    // Alt+h, j, k and l: NORMAL's own keys from anywhere, a field being typed in too (Jon, 2026-12-11); the terminal and
    // editor take them from their program instead (TerminalPane.appKey), so these stand aside while either is on show.
    Shortcut { sequence: "Alt+H"; enabled: !root.terminalOpen && !root.editorOpen; onActivated: window.altNormal(Qt.Key_H, "h") }
    Shortcut { sequence: "Alt+J"; enabled: !root.terminalOpen && !root.editorOpen; onActivated: window.altNormal(Qt.Key_J, "j") }
    Shortcut { sequence: "Alt+K"; enabled: !root.terminalOpen && !root.editorOpen; onActivated: window.altNormal(Qt.Key_K, "k") }
    Shortcut { sequence: "Alt+L"; enabled: !root.terminalOpen && !root.editorOpen; onActivated: window.altNormal(Qt.Key_L, "l") }

    // The backdrop dims as the strip unfolds; a click on it puts everything away.
    Rectangle { anchors.fill: parent; color: Theme.backdrop; opacity: root.unfold }
    MouseArea { anchors.fill: parent; onClicked: root.hide() }
    // A mouse's back and forward buttons, anywhere in the overlay; other buttons pass on.
    Item {
      anchors.fill: parent
      TapHandler {
        acceptedButtons: Qt.BackButton | Qt.ForwardButton
        onTapped: (point, button) => { if (button === Qt.BackButton) overlayHistory.back(); else overlayHistory.forward(); }
      }
    }

    // The strip in the middle of the screen, as the window and the phone have it, the boards either side.
    Item {
      id: page
      anchors.horizontalCenter: parent.horizontalCenter
      anchors.top: parent.top
      // The screen's size, not the window's: the window measures 0 for a moment each time it maps, before the compositor
      // sizes it, and the strip would then throw away its panels and draw them again, June's poses and all.
      height: window.screenHeight
      width: Math.min(Theme.stripWidth, window.screenWidth - 32)
      FocusTap { anchors.fill: parent; enabled: boardsPaper.fits && !root.terminalOpen && !root.editorOpen; followMouse: overlayTasks.followMouse; onTouched: (moving, at) => window.pointColumn("chat", moving, at) }
      // A picker for +, drawn inside the desktop client: as a window of its own it would open under the desktop client's layer.
      FileDialog {
        id: filePicker
        title: "Attach for June"
        fileMode: FileDialog.OpenFiles
        popupType: Popup.Item
        onAccepted: root.attachPaths(root.pathsOf(selectedFiles))
      }
      // Files dropped anywhere on the strip go with the next message.
      DropArea {
        anchors.fill: parent
        keys: ["text/uri-list"]
        onDropped: drop => { root.attachPaths(root.pathsOf(drop.urls)); drop.accept(Qt.CopyAction); }
      }
      // The unfold in two overlapping beats: the input grows out of her card, then the strip fades in, rising a little.
      readonly property real inputPhase: Math.min(1, root.unfold / 0.4)
      readonly property real stripPhase: Math.max(0, Math.min(1, (root.unfold - 0.2) / 0.8))

      // The paper fades in behind the input, rising the last few dozen pixels into place: a short, soft move rather than
      // a wipe across the whole screen.
      Rectangle {
        id: paper
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        height: page.height
        color: Theme.paper
        clip: true
        opacity: page.stripPhase
        transform: Translate { y: (1 - page.stripPhase) * 56 }
        MouseArea { anchors.fill: parent } // clicks on the page stay on it

        // Laid out at full height, so the strip does not re-lay itself out as it moves.
        Item {
          anchors.left: parent.left
          anchors.right: parent.right
          anchors.bottom: parent.bottom
          height: page.height

          Masthead {
            id: masthead
            anchors.top: parent.top
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.margins: 16
            anchors.topMargin: 16 + overlayTasks.taskbarHeight
            linked: root.linked
            refusals: root.refusals
            offline: root.offlineLine
            host: root.host
            presence: root.presence.text
            you: root.presence.you
            working: root.view.state.running === true || root.view.state.compacting === true
            pageOpen: root.pageOpen
            onTogglePage: root.pageOpen = !root.pageOpen
            quiet: root.quiet
            browser: root
            reading: root.livingShown && livingTalk.reading
            at: livingTalk.at
            showDays: boardsPaper.fits || root.overlayTab === "chat"
            finding: overlayFind.browsing && window.searchBar
            onFindWanted: window.openJuneFind()
            onFindDone: window.putAwayFind()
          }

          // Her rail, over the chat: promised, watching, next look; it opens her page.
          JuneRail {
            id: overlayRail
            visible: root.linked && (boardsPaper.fits || root.overlayTab === "chat") && !masthead.onDays
            anchors.top: masthead.bottom
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.leftMargin: 16
            anchors.rightMargin: 16
            anchors.topMargin: 6
            view: root.juneRail
            says: root.livingShown
            onOpened: root.pageOpen = !root.pageOpen
          }

          // Her days lens's rail in its place: a week, the day on show marked.
          JuneDays {
            id: overlayDays
            visible: masthead.onDays && (boardsPaper.fits || root.overlayTab === "chat")
            anchors.top: masthead.bottom
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.leftMargin: 16
            anchors.rightMargin: 16
            anchors.topMargin: 6
            browser: root
            hits: overlayFind.searching ? root.hits : null
            filter: overlayFind.filter
            at: livingTalk.at
            onPicked: date => { if (overlayFind.searching) overlayFind.filter = overlayFind.filter === date ? "" : date; else if (!root.livingShown || !livingTalk.toDay(date)) root.openDay(date); }
          }

          // June's pages, Plans and Settings, risen as a sheet over the chat from under her name and its line (JuneSheet.qml);
          // higher, the sheet's dimmed gap cut that line in half (Jon, 2026-12-15).
          JuneSheet {
            id: juneSheet
            z: 20
            shell: root
            anchors.fill: parent
            anchors.topMargin: masthead.y + masthead.height + 2
            anchors.leftMargin: 8
            anchors.rightMargin: 8
          }

          AgentsBoard {
            workspace: overlayTasks
            id: overlayAgents
            compact: true
            visible: !boardsPaper.fits && root.overlayTab === "agents"
            active: root.shown && visible
            motionActive: active
            anchors.top: masthead.bottom
            anchors.bottom: overlayTabBar.top
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.margins: 16
            anchors.bottomMargin: 8
            view: root.agentsView
      request: root.agentsRequest
            clankerNotice: root.clankerNotice
            onClankerEdit: edit => root.editClankerCard(edit)
            juneVoice: root.juneVoice
            startNotice: root.startNotice
            onStart: request => root.startAgent(request)
            onVisit: (host, terminal) => root.visitSession(host, terminal, "", false)
            canAnswer: root.answerSupported
            onAnswer: (request, answer) => root.answerDialog(request, answer)
            canSettle: root.settleSupported
            canSnooze: root.snoozeSupported
            onSettle: (host, terminal) => root.settleSession(host, terminal)
            onSnooze: (task, until) => root.snoozeTask(task, until)
            onFindToRows: { if (boardsPaper.fits) root.overlayColumn = "agents"; window.enterNormal(); }
            tasks: root.allTasks
            loaded: root.agentsBoard !== null
            keyboardFocused: overlayNormalCatcher.activeFocus && window.activeColumn === "agents"
            onCopyText: text => { Quickshell.clipboardText = text; root.say("copied"); }
            onRestoreFocus: if (root.overlayNormal) overlayNormalCatcher.forceActiveFocus()
            onOpen: link => { if (root.openLink(link, false, "floor")) root.hide(); }
          }

          ProjectsBoard {
            workspace: overlayTasks
            id: overlayProjects
            onFindToRows: { if (boardsPaper.fits) root.overlayColumn = "projects"; window.enterNormal(); }
            compact: true
            visible: !boardsPaper.fits && root.overlayTab === "projects"
            active: root.shown && visible
            anchors.top: masthead.bottom
            anchors.bottom: overlayTabBar.top
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.margins: 16
            anchors.bottomMargin: 8
            agents: root.agentsBoard
            found: root.found
            onFind: query => root.findTasks(query)
            archived: root.archived
            archive: root.archiveSupported
            trash: root.trashSupported
            shelf: root.archivedShelf
            onWantArchived: shelf => root.fetchArchived(shelf)
            onRestore: (file, heading) => root.restoreTask(file, heading)
            onCapture: (text, where) => root.captureTask(text, where)
            canCreate: root.createSupported
            createNotice: root.createNotice
            roster: root.clankerCards
            onCreateTask: spec => root.createTask(spec)
            pending: root.pendingEdits
            user: root.agentsBoard?.user ?? ""
            agenda: root.agendaBoard
            loaded: root.agendaBoard !== null
            host: root.host
            generatedAt: root.agendaBoard?.generatedAt ?? 0
            keyboardFocused: overlayNormalCatcher.activeFocus && window.activeColumn === "projects"
            onCopyText: text => { Quickshell.clipboardText = text; root.say("copied"); }
            onRestoreFocus: if (root.overlayNormal) overlayNormalCatcher.forceActiveFocus()
            onOpen: link => { if (root.openLink(link, false, "desk")) root.hide(); }
          }

          StripList {
            voice: root.voice
            id: list
            visible: !root.livingShown && (boardsPaper.fits || root.overlayTab === "chat")
            anchors.top: overlayRail.visible ? overlayRail.bottom : overlayDays.visible ? overlayDays.bottom : masthead.bottom
            anchors.bottom: parent.bottom
            // Its newest panel ends just above the compose bar, as live June's does, and the outbox above that.
            anchors.bottomMargin: page.height - (pendingList.visible ? pendingList.y : window.searchBar ? overlayField.y : composer.y) + 8
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.leftMargin: 16
            anchors.rightMargin: 16
            anchors.topMargin: 16
            model: root.shown && !root.livingShown ? strip : null
            activity: root.activity
            poses: root.poses
            now: root.now
            hourOverride: root.lightHour
            scenery: root.scenery
            sky: root.view.state.sky ?? null
            linked: root.linked
            taking: root.taking
            onTake: action => root.take(action)
            attached: root.attached
            onPreview: item => {
              if (item && !item.note && ["picture", "pdf", "video", "audio", "file"].includes(item.kind)) overlayTasks.openMedia(item, "chat");
              else preview.show(item);
            }
        onCopyText: text => Quickshell.clipboardText = text
            onLink: url => { if (root.openLink(url)) root.hide(); }
            marked: root.markedPanel
            keyboardFocused: overlayNormalCatcher.activeFocus && window.activeColumn === "chat"
            Connections { target: root; function onLanded(panel) { list.land(panel); } }
          }
          StripFade { list: list }
          LivingComic {
            id: livingTalk
            shell: root
            showing: visible && root.shown
            covered: overlayFind.visible
            lids: [terminalOverlay, editorOverlay, juneSheet, preview]
            tasks: overlayTasks
            Binding { target: root; property: "stageInOverlay"; value: livingTalk.showing }
            visible: root.livingShown && (boardsPaper.fits || root.overlayTab === "chat")
            // June has the column from edge to edge, and what was said keeps the strip's own margins.
            gutter: 16
            anchors { top: list.top; topMargin: -8; bottom: list.bottom; left: parent.left; right: parent.right }
            onPreview: item => {
              if (["picture", "pdf", "video", "audio", "file"].includes(item.kind)) overlayTasks.openMedia(item, "chat");
              else preview.show(item);
            }
            onCopyText: text => Quickshell.clipboardText = text
            onLink: url => { if (root.openLink(url)) root.hide(); }
            onLetGo: if (root.overlayNormal) window.enterNormal(); else composer.focusInput()
          }

          // Her search over the strip while it has the field or words (JuneFind.qml).
          JuneFind {
            id: overlayFind
            z: 2
            visible: window.searchBar && window.talk.visible && browsing
            calendar: masthead.onDays && !window.carried
            anchors.fill: list
            browser: root
            query: overlayField.text
            focused: overlayField.focused
            onChooseDay: date => { window.putAwayFind(); root.openDay(date); }
            // The search a place of its own before the hit opens, typed or walked, so back returns to it (history.mjs).
            // The search stays until the moment's day lands, so the two change together and back has one place to return to.
            onChooseHit: id => { overlayField.letGo(); overlayHistory.take(); window.hitOpening = true; root.openMoment(id); }
            onToList: { overlayField.letGo(); if (boardsPaper.fits) root.overlayColumn = "chat"; window.enterNormal(); }
          }

          Toast {
            anchors.bottom: list.bottom
            anchors.horizontalCenter: parent.horizontalCenter
            anchors.bottomMargin: 6
            text: root.toast
            actionText: root.toastUndo ? "undo" : ""
            onActed: root.undoToast()
          }

          NavBar {
            id: overlayTabBar
            taskFocused: overlayTasks.hasKeys
            visible: !boardsPaper.fits
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.bottom: parent.bottom
            anchors.leftMargin: 16
            anchors.rightMargin: 16
            anchors.bottomMargin: 10
            height: 46
            tab: root.overlayTab
            needs: root.agentsView.needs.length
            terminalOn: root.terminalOpen
            editorOn: root.editorOpen
            canBack: overlayHistory.canBack
            canForward: overlayHistory.canForward
            onBack: overlayHistory.back()
            onForward: overlayHistory.forward()
            backMenu: overlayHistory.backMenu
            backNote: overlayHistory.backNote
            forwardNote: overlayHistory.forwardNote
            forwardMenu: overlayHistory.forwardMenu
            onJump: i => overlayHistory.jump(i)
            onLens: (page, lens) => window.openLens(page, lens)
            scheme: root.scheme
            onAppear: to => root.scheme = to
            onConsoled: root.flipLook()
            onChooseTab: name => {
          overlayTasks.leavePage();
              // From the terminal, a tab only leaves it for that page.
              if (root.terminalOpen || root.editorOpen) { root.terminalOpen = false; root.editorOpen = false; root.overlayTab = name; }
              else if (root.overlayTab === name) window.pageAgain(name);
              else root.overlayTab = name;
            }
            onLaunch: app => { overlayTasks.leavePage(); if (app === "terminal") root.openTerminal(); else if (root.openApp(app)) root.hide(); }
          }
        }
      }

      // What waits to go to June, just above the compose bar.
      PendingList {
        id: pendingList
        anchors.left: composer.left
        anchors.right: composer.right
        anchors.bottom: composer.top
        anchors.bottomMargin: 8
        visible: root.pending.length > 0 && composer.visible
        opacity: composer.opacity
        entries: root.pending
        onRetry: id => root.retryPending(id)
        onEdit: id => root.editPending(id)
        onRemove: id => root.deletePending(id)
      }

      // The compose bar across the strip, where live June has hers: the strip grows up out of it and her newest panel,
      // and shrinks back down into them. In the narrow layout it sits on the tab bar.
      // Where the compose bar is, in the days lens: her search (JuneFind.qml), as the floor's and the desk's finds.
      FindField {
        id: overlayField
        objectName: "juneSearch"
        visible: window.searchBar && (boardsPaper.fits || root.overlayTab === "chat")
        opacity: composer.opacity
        anchors.left: composer.left
        anchors.right: composer.right
        anchors.bottom: composer.bottom
        placeholder: "search what you and June said…"
        takesUp: true
        onAccepted: overlayFind.accept()
        onEscaped: { if (text === "" && !overlayFind.visible && livingTalk.out()) return; window.typedLive = false; window.putAwayFind(); if (window.searchBar) window.enterNormal(); }
        onPressed: window.carried = false
        onFocusedChanged: if (!focused) window.carried = false
        tools: [SiftKey { comic: livingTalk; kind: "files" }, SiftKey { comic: livingTalk; kind: "crew" }]
        onDown: overlayFind.stepHit(1)
        onUp: overlayFind.stepHit(-1)
      }

      Composer {
        voice: root.voice
        id: composer
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.leftMargin: 16
        anchors.rightMargin: 16
        anchors.bottom: parent.bottom
        anchors.bottomMargin: (boardsPaper.fits ? 22 : 10 + 46 + 8)
        visible: (boardsPaper.fits || root.overlayTab === "chat") && !window.searchBar
        normalMode: root.overlayNormal
        // Already on screen when the strip grows out of live June or shrinks back to her; otherwise it fades in with it.
        opacity: root.cardSteady ? 1 : page.inputPhase
        ear: root.ear
        send: (text, followUp, voice) => { const there = window.answering; if (!root.submit(text, followUp, voice)) return false; if (there) livingTalk.landOnNewest(); return true; }
        history: root.youSaid
        stop: () => root.stopJune()
        turn: root.offers?.for ?? ""
        suggestions: root.offered
        suggestion: root.offered[0] ?? ""
        draft: root.draft
        setDraft: text => root.draft = text
        attachments: root.outbox
        unattach: index => root.unattach(index)
        flags: root.flags
        unflag: id => root.unflag(id)
        preview: preview
        paste: fallback => root.pasteInto(fallback)
        pick: () => filePicker.open()
        imageDirs: root.screenshotDirs
        recent: url => root.attachPaths(root.pathsOf([url]))
        noted: words => root.say(words)
        tabAction: () => root.toMini()
        escAction: () => window.enterNormal()
        onEnteredInsert: window.enterInsert()
      }
      // A swipe on either goes between chat and days.
      BarSwipe {
        objectName: "juneBarSwipe"
        anchors.fill: bar
        bar: window.searchBar ? overlayField : composer
        visible: bar.visible && masthead.daysShown
        enabled: bar.text === ""
        can: way => way === (masthead.onDays ? -1 : 1)
        onStep: way => masthead.pickLens(way > 0 ? "days" : "chat")
      }
    }

    // A wide screen has room either side of the strip for the boards, agents on the left and projects on the right, on
    // paper that unfolds with it (see "Agents and projects" in docs/interfaces.org). What a board opens takes the
    // desktop client away, as a link does.
    Rectangle {
      id: boardsPaper
      readonly property var layout: Board.overlayBoards(window.screenWidth - page.width)
      readonly property bool fits: layout.fits
      visible: fits && page.stripPhase > 0
      anchors.right: page.left
      anchors.top: parent.top
      anchors.bottom: parent.bottom
      width: layout.width
      color: Theme.paper
      opacity: page.stripPhase
      transform: Translate { y: (1 - page.stripPhase) * 56 }
      MouseArea { anchors.fill: parent } // clicks on the boards stay on them
      FocusTap { anchors.fill: parent; enabled: !root.terminalOpen && !root.editorOpen; followMouse: overlayTasks.followMouse; onTouched: (moving, at) => window.pointColumn("agents", moving, at) }
      onFitsChanged: if (fits && root.shown) root.wantBoards()
      Rectangle { anchors.right: parent.right; anchors.top: parent.top; anchors.bottom: parent.bottom; width: 1.5; color: Theme.pageInk; opacity: 0.25 }
      Item {
        anchors.fill: parent
        anchors.margins: Board.GAP
        anchors.topMargin: 16 + overlayTasks.taskbarHeight
        // The compose bar's line, so the section bars end where it does.
        anchors.bottomMargin: 22
        AgentsBoard {
          workspace: overlayTasks
          id: wideAgents
          active: root.shown && boardsPaper.fits
          motionActive: active
          onFindLeft: window.keysBack()
          width: boardsPaper.layout.side
          height: parent.height
          view: root.agentsView
      request: root.agentsRequest
    clankerNotice: root.clankerNotice
    onClankerEdit: edit => root.editClankerCard(edit)
            juneVoice: root.juneVoice
            startNotice: root.startNotice
            onStart: request => root.startAgent(request)
            onVisit: (host, terminal) => root.visitSession(host, terminal, "", false)
            canAnswer: root.answerSupported
            onAnswer: (request, answer) => root.answerDialog(request, answer)
            canSettle: root.settleSupported
            canSnooze: root.snoozeSupported
            onSettle: (host, terminal) => root.settleSession(host, terminal)
            onSnooze: (task, until) => root.snoozeTask(task, until)
            onFindToRows: { if (boardsPaper.fits) root.overlayColumn = "agents"; window.enterNormal(); }
    tasks: root.allTasks
          loaded: root.agentsBoard !== null
          keyboardFocused: overlayNormalCatcher.activeFocus && window.activeColumn === "agents"
          onCopyText: text => { Quickshell.clipboardText = text; root.say("copied"); }
          onRestoreFocus: if (root.overlayNormal) overlayNormalCatcher.forceActiveFocus()
          onOpen: link => { if (root.openLink(link, false, "floor")) root.hide(); }
        }
      }
    }
    Rectangle {
      id: projectsPaper
      visible: boardsPaper.visible
      anchors.left: page.right
      anchors.top: parent.top
      anchors.bottom: parent.bottom
      width: boardsPaper.layout.width
      color: Theme.paper
      opacity: page.stripPhase
      transform: Translate { y: (1 - page.stripPhase) * 56 }
      MouseArea { anchors.fill: parent } // clicks on the boards stay on them
      FocusTap { anchors.fill: parent; enabled: !root.terminalOpen && !root.editorOpen; followMouse: overlayTasks.followMouse; onTouched: (moving, at) => window.pointColumn("projects", moving, at) }
      Rectangle { anchors.left: parent.left; anchors.top: parent.top; anchors.bottom: parent.bottom; width: 1.5; color: Theme.pageInk; opacity: 0.25 }
      Item {
        anchors.fill: parent
        anchors.margins: Board.GAP
        anchors.topMargin: 16 + overlayTasks.taskbarHeight
        // The compose bar's line, so the section bars end where it does.
        anchors.bottomMargin: 22
        ProjectsBoard {
          workspace: overlayTasks
          id: wideProjects
          active: root.shown && boardsPaper.fits
          onFindLeft: window.keysBack()
          onFindToRows: { if (boardsPaper.fits) root.overlayColumn = "projects"; window.enterNormal(); }
          width: boardsPaper.layout.side
          height: parent.height
          agents: root.agentsBoard
          found: root.found
          onFind: query => root.findTasks(query)
          archived: root.archived
          archive: root.archiveSupported
          trash: root.trashSupported
          shelf: root.archivedShelf
          onWantArchived: shelf => root.fetchArchived(shelf)
          onRestore: (file, heading) => root.restoreTask(file, heading)
          onCapture: (text, where) => root.captureTask(text, where)
          canCreate: root.createSupported
          createNotice: root.createNotice
          roster: root.clankerCards
          onCreateTask: spec => root.createTask(spec)
    pending: root.pendingEdits
    user: root.agentsBoard?.user ?? ""
          agenda: root.agendaBoard
          loaded: root.agendaBoard !== null
          host: root.host
          generatedAt: root.agendaBoard?.generatedAt ?? 0
          keyboardFocused: overlayNormalCatcher.activeFocus && window.activeColumn === "projects"
          onCopyText: text => { Quickshell.clipboardText = text; root.say("copied"); }
          onRestoreFocus: if (root.overlayNormal) overlayNormalCatcher.forceActiveFocus()
          onOpen: link => { if (root.openLink(link, false, "desk")) root.hide(); }
        }
      }
    }

    // Subtle top focus rail showing which wide column owns NORMAL-mode keys.
    Rectangle {
      visible: overlayNormalCatcher.activeFocus && boardsPaper.visible
      y: 0; height: 3; z: 25
      x: root.overlayColumn === "agents" ? boardsPaper.x : root.overlayColumn === "projects" ? projectsPaper.x : page.x
      width: root.overlayColumn === "agents" ? boardsPaper.width : root.overlayColumn === "projects" ? projectsPaper.width : page.width
      color: Theme.accent
      Behavior on x { NumberAnimation { duration: 140; easing.type: Easing.OutCubic } }
      Behavior on width { NumberAnimation { duration: 140; easing.type: Easing.OutCubic } }
    }

    Connections {
      target: root
      function onTaskRequested(key, inWindow, column) { if (!inWindow) overlayTasks.open(key, column === "desk" ? "desk" : "floor", false, column); }
    }
    TaskWorkspace {
      id: overlayTasks
      active: root.shown
      columnFocused: overlayNormalCatcher.activeFocus || composer.fieldFocused || overlayField.focused || wideAgents.findFocused || wideProjects.findFocused
      columnsVisible: boardsPaper.fits && !root.terminalOpen && !root.editorOpen
      history: overlayHistory
      commandPending: root.overlayLeader || root.overlayHelp || window.hints.length > 0
      anchors.top: parent.top; anchors.bottom: parent.bottom; anchors.horizontalCenter: parent.horizontalCenter
      anchors.bottomMargin: boardsPaper.fits ? 0 : overlayTabBar.height + overlayTabBar.anchors.bottomMargin
      width: boardsPaper.fits ? parent.width : Math.min(parent.width, page.width)
      z: 30
      shell: root
      wide: boardsPaper.fits
      floorBoard: window.activeAgentsBoard()
      centerWidth: page.width
      sideWidth: boardsPaper.layout.side
      onEdited: act => overlayHistory.did(act)
      onCopyText: text => { Quickshell.clipboardText = text; root.say("copied"); }
      onReleaseKeys: if (terminalOverlay.open) terminalOverlay.focusScreen(); else if (editorOverlay.open) editorOverlay.focusScreen(); else window.keysBack()
      onUnhandled: event => window.handleNormalKey(event)
    }

    // The Terminal tab (TerminalOverlay.qml): with the boards beside the strip, over everything until closed; without
    // them, a page in the strip above its tab bar, the composer under it.
    TerminalOverlay {
      workspace: overlayTasks
      id: terminalOverlay
      docked: !boardsPaper.fits
      parent: docked ? page : window.contentItem
      z: 10
      anchors.fill: parent
      anchors.topMargin: overlayTasks.taskbarHeight
      anchors.bottomMargin: (docked ? overlayTabBar.height + overlayTabBar.anchors.bottomMargin : 0)
      ask: root.terminalAsk
      imageDirs: root.screenshotDirs
      fontSize: root.terminalFontSize
      onZoom: step => root.zoomTerminal(step)
      onPage: n => root.overlayPageKey(n)
      onEdited: act => overlayHistory.did(act)
      onHistory: d => { if (d < 0) overlayHistory.back(); else overlayHistory.forward(); }
      onMove: delta => window.moveFrom("terminal", delta)
      helpOpen: root.overlayHelp
      onHelp: root.overlayHelp = !root.overlayHelp
      onOpenLink: url => { if (root.openLink(url, false)) root.hide(); }
      url: root.url
      token: () => root.terminalToken()
      board: root.agentsBoard
      shell: root
      open: root.terminalOpen && root.shown
      live: root.shown
      onVisibleChanged: if (!visible) window.keysBack()
      onClose: root.terminalOpen = false
      onExternal: (host, terminal, link) => root.openHerdr(host, terminal, link)
      onUnavailable: root.terminalUnavailable(false)
    }
    // The Editor tab's surface: June's terminal Emacs; q there goes back to what was on show, often the task sheet.
    TerminalOverlay {
      workspace: overlayTasks
      id: editorOverlay
      editor: true
      docked: !boardsPaper.fits
      parent: docked ? page : window.contentItem
      z: 10
      anchors.fill: parent
      anchors.topMargin: overlayTasks.taskbarHeight
      anchors.bottomMargin: (docked ? overlayTabBar.height + overlayTabBar.anchors.bottomMargin : 0)
      ask: root.editorAsk
      imageDirs: root.screenshotDirs
      fontSize: root.terminalFontSize
      onZoom: step => root.zoomTerminal(step)
      onPage: n => root.overlayPageKey(n)
      onEdited: act => overlayHistory.did(act)
      onHistory: d => { if (d < 0) overlayHistory.back(); else overlayHistory.forward(); }
      onMove: delta => window.moveFrom("editor", delta)
      onOpenLink: url => { if (root.openLink(url, false)) root.hide(); }
      onGuiEditor: { if (root.launchApp("editor")) root.hide(); }
      buffers: root.editorBuffers
      hosts: root.editorHosts
      activeHost: root.editorAsk?.host || root.editorHost
      onSwitchHost: host => root.switchEditorHost(host, false)
      onBuffer: (name, save) => root.askBuffers(name, save)
      onEditorCommand: name => root.askBuffers("", false, name)
      url: root.url
      token: () => root.terminalToken()
      shell: root
      open: root.editorOpen && root.shown
      live: root.shown
      onVisibleChanged: if (!visible) window.keysBack()
      onClose: root.editorOpen = false
      onLeave: root.editorOpen = false
      onUnavailable: root.terminalUnavailable(false)
    }

    // A picture or file a note brought, over everything in the desktop client until closed.
    Preview {
      id: preview
      anchors.fill: parent
      onExternal: url => { preview.close(); Qt.openUrlExternally(url); }
      onCopyText: text => { Quickshell.clipboardText = text; root.say("copied"); }
    }

    KeyOverlay {
      id: keyOverlay
      anchors.fill: parent
      leader: root.overlayLeader
      helpOpen: root.overlayHelp
      hints: window.hints
      hintTyped: window.hintTyped
      surface: "overlay"
      column: root.terminalOpen ? "terminal" : window.activeColumn
      sheet: preview.open ? "preview" : overlayTasks.hasKeys ? (overlayTasks.current?.page?.helpSheet ?? "") : root.terminalOpen ? terminalOverlay.helpSheet : window.activeColumn === "agents" ? window.activeAgentsBoard().helpSheet : window.activeColumn === "projects" ? window.activeProjectsBoard().helpSheet : ""
      onCloseHelp: root.overlayHelp = false
    }
  }
}
