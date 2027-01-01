// The open page (Jon, 2027-01-01, in place of the taskbar and its floating sheets): the tasks kept open listed down the
// side, the newest first, and the chosen one beside them. A row moves only when it is dragged; × takes it off the list and
// changes nothing about the task. A task moved to a window of its own keeps its row, which brings that window forward.
// The list is the daemon's (src/taskbar.ts), shared with the phone and the terminal client. Files floated from the
// gallery are kept below the tasks.
import QtQuick
import "board.mjs" as Board
import "evidence.mjs" as Evidence

Item {
  id: workspaceRoot
  required property var shell
  required property var floorBoard
  property bool active: true
  // Tasks not on show whose pages stay loaded, so going back to one is instant.
  property int maxWarm: 3
  property bool commandPending: false
  // The preview is over everything here, and whether it is playing something.
  property bool covered: false
  property bool hushed: false
  signal edited(var action)
  signal copyText(string text)
  signal releaseKeys()
  signal projectOpened(string file)
  // + in the list's head: a new task, which the desk makes.
  signal created()
  property bool canCreate: false
  // Media to look at, from a task or a terminal, which adds nothing to the list; floatMedia keeps it here.
  signal looked(var item)
  signal unhandled(var event)
  // To the page beside this one in the navbar's order.
  signal aside(int delta)
  property var cards: []
  property var current: null
  // A task held up to look at (Shift+Space on a board's row), which joins the list only once it is pressed.
  property var peek: null
  readonly property var onShow: peek ?? current
  readonly property bool up: shell.windowTasksOpen ?? false
  readonly property bool shown: up || peek !== null
  property int serial: 0
  readonly property var tasks: shell?.allTasks ?? Object.assign({}, shell.agendaBoard?.tasks ?? {}, shell.agentsBoard?.tasks ?? {})
  readonly property var notice: shell.taskNotice ?? ({})
  readonly property bool motion: Qt.styleHints.accessibility.motionPreference !== 1
  // In the daemon's order, the oldest first.
  readonly property var listed: cards.filter(c => c.kept)
  // As the list shows them: the newest first, the files after the tasks.
  readonly property var rows: listed.filter(c => !c.isMedia).reverse().concat(listed.filter(c => c.isMedia).reverse())
  readonly property int count: listed.filter(c => !c.isMedia).length
  readonly property var finished: listed.filter(c => !c.isMedia && !c.away && c.taskState === "DONE")
  onRowsChanged: arrange()
  ListModel { id: chips }
  // Moved rather than remade, so a row being dragged keeps its grab.
  function arrange() {
    for (let i = 0; i < rows.length; i++) {
      let at = i;
      while (at < chips.count && chips.get(at).ticket !== rows[i]) at++;
      if (at === chips.count) chips.insert(i, { ticket: rows[i], kind: rows[i].isMedia ? "file" : "task" });
      else if (at !== i) chips.move(at, i, 1);
    }
    if (chips.count > rows.length) chips.remove(rows.length, chips.count - rows.length);
  }

  onActiveChanged: if (!active) unloadWarm(true)
  function evictCard(c) {
    if (!c || !c.warm) return;
    if (!c.isMedia && c.page) { c.savedView = c.view; c.savedTrail = c.trail; c.savedFolded = Boolean(c.page.folded); }
    c.warm = false;
  }
  function unloadWarm(all) {
    const idle = cards.filter(c => c.warm && (all || !c.visible));
    if (all) { idle.forEach(evictCard); return; }
    idle.filter(c => c.isMedia || c.away).forEach(evictCard);
    idle.filter(c => c.warm).sort((a, b) => b.lastShownSeq - a.lastShownSeq).slice(maxWarm).forEach(evictCard);
  }

  property var taskbarFile: null
  property bool syncing: false
  property int appliedSyncRev: -1
  // Kept on this desktop: whether the list is folded away, the task on show, and the list itself for a June out of reach.
  // Media windows hold session-scoped URLs and are synced via the daemon rather than local file storage.
  readonly property string savedTasks: JSON.stringify({ hidden: listHidden, at: current?.key ?? "", tasks: listed.filter(c => !c.isMedia).map(c => [c.key, c.source]) })
  onSavedTasksChanged: if (taskbarFile) saveSoon.restart()
  Timer {
    id: saveSoon
    interval: 80
    onTriggered: workspaceRoot.taskbarFile.setText(workspaceRoot.savedTasks + "\n")
  }
  Component.onDestruction: if (saveSoon.running && taskbarFile) taskbarFile.setText(savedTasks + "\n")
  Component.onCompleted: {
    const file = shell.taskbarFile();
    if (file) {
      restoreTaskbar(file.text());
      taskbarFile = file;
    }
    if (shell?.syncedTaskbar) applySynced(shell.syncedTaskbar);
  }
  Connections {
    target: workspaceRoot.shell
    ignoreUnknownSignals: true
    function onSyncedTaskbarChanged() { workspaceRoot.applySynced(workspaceRoot.shell.syncedTaskbar); }
    function onMediaChanged() { workspaceRoot.refreshSyncedMedia(); }
    function onEvidenceChanged() { workspaceRoot.refreshSyncedMedia(); }
    function onAttachedChanged() { workspaceRoot.refreshSyncedMedia(); }
  }
  function pushTaskbar(edit) {
    if (syncing || !edit || (edit.action === "add" && !edit.item)) return;
    if (typeof shell?.sendTaskbar === "function") shell.sendTaskbar(edit);
  }
  function parseMediaItem(item) {
    if (!item || item.terminalKey) return null;
    const url = String(item.url ?? "");
    const kind = String(item.kind ?? "picture");
    const name = String(item.name ?? "");
    const ev = /\/evidence\/[^/]+\/(\d{1,9})\/([^/?#]+)/.exec(url);
    if (kind === "evidence" && ev) {
      let p = ev[2];
      try { p = decodeURIComponent(p); } catch (e) {}
      const line = Number(ev[1]);
      return { kind: "evidence", key: "evidence:" + line + ":" + p, line, path: p, name: name || "Recall" };
    }
    const md = /\/media\/[^/]+\/([\w.-]{1,64})\/([^/?#]+)/.exec(url);
    if (md) {
      let p = md[2];
      try { p = decodeURIComponent(p); } catch (e) {}
      return { kind: "media", key: "media:" + md[1] + ":" + p, mediaKind: kind, host: md[1], path: p, name: name || p.slice(p.lastIndexOf("/") + 1) };
    }
    const att = /\/attached\/[^/]+\/(\d+(?:\/file)?\/\d+)/.exec(url);
    if (att) {
      return { kind: "media", key: "media:att:" + att[1], mediaKind: kind, host: "", path: att[1], name: name || att[1] };
    }
    return null;
  }
  function canonicalMediaKey(item) {
    if (item?.terminalKey) return "terminal:" + item.terminalKey;
    const parsed = parseMediaItem(item);
    return parsed ? parsed.key : "media:" + (item?.url || item?.name || ("m" + (++serial)));
  }
  function syncEntryFor(c) {
    if (!c) return null;
    if (!c.isMedia) return { kind: "task", key: c.key, source: ["floor", "desk", "terminal"].includes(c.source) ? c.source : "desk" };
    const parsed = parseMediaItem(c.media);
    if (!parsed) return null;
    if (parsed.kind === "media" && c.media?.set?.length > 1) {
      const set = [];
      for (const s of c.media.set) {
        const ps = parseMediaItem(s);
        if (ps && ps.kind === "media") {
          const ref = { kind: ps.mediaKind, path: ps.path, name: ps.name };
          if (ps.host) ref.host = ps.host;
          set.push(ref);
        }
      }
      if (set.length > 1) {
        parsed.set = set;
        parsed.at = Math.max(0, Math.min(set.length - 1, Number(c.media.at) || 0));
      }
    }
    return parsed;
  }
  function materializeSyncedMedia(entry) {
    if (!entry) return null;
    if (entry.kind === "evidence") {
      const url = shell?.evidence ? Evidence.evidenceUrl(shell.evidence, { line: entry.line, path: entry.path }) : "";
      return { kind: "evidence", url, name: entry.name || "Recall", syncedEntry: entry };
    }
    if (entry.kind === "media") {
      const urlFor = r => r.host ? Board.mediaUrl(shell?.media ?? "", r.host, r.path) : (shell?.attached ? shell.attached + r.path : "");
      const url = urlFor(entry);
      const item = { kind: entry.mediaKind, url, name: entry.name || "", syncedEntry: entry };
      if (Array.isArray(entry.set) && entry.set.length > 1) {
        item.set = entry.set.map(r => ({ kind: r.kind, url: urlFor(r), name: r.name || "" }));
        item.at = Math.max(0, Math.min(item.set.length - 1, Number(entry.at) || 0));
      }
      return item;
    }
    return null;
  }
  function refreshSyncedMedia() {
    for (const c of cards) {
      if (c.isMedia && c.media?.syncedEntry && !c.media.url) {
        const rebuilt = materializeSyncedMedia(c.media.syncedEntry);
        if (rebuilt && rebuilt.url) c.media = rebuilt;
      }
    }
  }
  function applySynced(tb) {
    if (!tb || !Array.isArray(tb.items) || tb.revision === appliedSyncRev) return;
    if (tb.revision === 0 && tb.items.length === 0 && listed.length > 0) {
      appliedSyncRev = 0;
      for (const c of listed) {
        const entry = syncEntryFor(c);
        if (entry) pushTaskbar({ action: "add", item: entry });
      }
      return;
    }
    appliedSyncRev = tb.revision;
    syncing = true;
    try {
      const wanted = new Set(tb.items.map(x => x.key));
      for (const c of listed) if (!wanted.has(c.key) && !c.media?.terminalKey) dismiss(c);
      for (const entry of tb.items) {
        const c = cards.find(x => x.key === entry.key);
        if (c) { c.kept = true; continue; }
        const item = entry.kind === "task" ? null : materializeSyncedMedia(entry);
        if (entry.kind === "task" || item) createCard(entry.key, item ? "media" : entry.source || "desk", item);
      }
      const order = tb.items.map(x => cards.find(c => c.key === x.key)).filter(Boolean);
      cards = order.concat(cards.filter(c => !order.includes(c)));
    } finally {
      syncing = false;
    }
  }
  // Rebuilt without showing any, even before either board has arrived. Opening a task would
  // steal focus and mark requests seen. Keyboard previews never enter this list.
  function restoreTaskbar(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) { return; }
    const saved = Array.isArray(data) ? data : data?.tasks;
    listHidden = data?.hidden === true;
    if (!Array.isArray(saved)) return;
    for (const row of saved) {
      if (!Array.isArray(row)) continue;
      const [key, source] = row;
      if (typeof key !== "string" || !key.trim() || cards.some(c => c.key === key) || !["floor", "desk", "terminal"].includes(source)) continue;
      createCard(key, source);
    }
    current = cards.find(c => c.key === data?.at) ?? null;
  }

  onNoticeChanged: {
    const c = cards.find(item => item.key === notice.from);
    if (c && notice.key) {
      const oldKey = c.key;
      c.key = notice.key;
      pushTaskbar({ action: "move", oldKey, newKey: notice.key });
    }
  }
  function createCard(key, source, media = null, kept = true) {
    const c = factory.createObject(main, { key, source, media, kept });
    if (c) cards = cards.concat([c]);
    return c;
  }
  function find(key) { return cards.find(c => !c.isMedia && (c.key === key || c.page?.detail?.key === key || c.taskEntry?.key === key)); }
  // Held on a board's row: onto the list without going there.
  function addMinimized(key, source) {
    const real = Board.findTask(tasks, key)?.key;
    if (!real) return false;
    let c = find(real);
    if (c?.kept) return true;
    if (c) { c.kept = true; if (peek === c) peek = null; } else c = createCard(real, source);
    if (!c) return false;
    pushTaskbar({ action: "add", item: syncEntryFor(c) });
    return true;
  }
  function open(key, source, preview = false) {
    if (!key) return null;
    const real = Board.findTask(tasks, key)?.key ?? key;
    const c = find(real) ?? createCard(real, source, null, !preview);
    if (!c) return null;
    if (preview) { peek = c; return c; }
    c.kept = true;
    c.source = source;
    raise(c);
    pushTaskbar({ action: "add", item: syncEntryFor(c) });
    if ((shell.agentsView?.needs ?? []).some(n => n.task === real && n.kind !== "blocked")) shell.markSeen(real);
    return c;
  }
  /** A task or a file (ITEM) back from a window of its own. */
  function comeBack(key, item, view, trail, place) {
    if (!item) { restore(key, view, trail, place?.source); return; }
    const c = cards.find(x => x.isMedia && x.key === key);
    if (c) { c.media = item; raise(c); } else floatMedia(item);
  }
  /** Task KEY on show at VIEW, reading DOCS, as back and forward and a window's ↙ ask. */
  function restore(key, view, docs, source) {
    const c = key ? open(key, source ?? find(key)?.source ?? "desk") : null;
    if (!c) { shell.openTasks(); return; }
    if (view) c.turn(view);
    if (docs !== undefined) c.read(docs || "");
  }
  function openMedia(item) { if (item) looked(item); }
  // A terminal's small copy KEY has its whole picture at URL: wherever it is open shows that.
  signal sharpened(string key, string url, string name)
  function sharpen(key, url, name) {
    sharpened(key, url, name);
    for (const c of cards) if (c.media?.terminalKey === key || c.media?.set?.some(e => e.terminalKey === key)) c.media = Board.sharpened(c.media, key, url, name);
  }
  function floatMedia(item) {
    if (!item) return null;
    const key = canonicalMediaKey(item);
    let c = cards.find(x => x.isMedia && x.key === key);
    if (c) c.media = item; else c = createCard(key, "media", item);
    if (!c) return null;
    raise(c);
    pushTaskbar({ action: "add", item: syncEntryFor(c) });
    return c;
  }
  // C on show, with the keys. STEP is the way it lies in the list, for the slide.
  function raise(c, step = 0) {
    const was = current;
    if (peek) { const p = peek; peek = null; if (p !== c && !p.kept) drop(p); }
    c.kept = true;
    current = c;
    drawer = false;
    shell.openTasks();
    if (motion && up && was && was !== c && cards.includes(was)) c.slideIn(step || (rows.indexOf(c) > rows.indexOf(was) ? 1 : -1));
    reveal();
    focusKeys();
  }
  // Its row pressed: the task, or the window it is in.
  function pick(c) {
    raise(c);
    if (c.away) showWindow(c);
  }
  function showWindow(c) { shell.focusFrame(shell.frames[c.key]); }
  function bringBack(c) {
    const frame = shell.frames[c.key];
    if (frame.media) frame.page.toWindow(); else shell.dockFrame(frame);
  }
  function revealCurrent() {
    const at = rows.indexOf(current);
    if (at < 0 || list.dragging) return;
    list.positionViewAtIndex(at, ListView.Contain);
  }
  // And kept in sight as titles arrive and wrap above it, until the list is scrolled by hand.
  property bool following: false
  function reveal() { following = true; Qt.callLater(revealCurrent); }
  function endPeek() {
    const c = peek;
    peek = null;
    if (c && !c.kept) drop(c);
  }
  function previewRow(board) {
    if (peek || up || !board) return;
    const it = board.currentItem();
    open(it?.task || it?.entry?.task, board === floorBoard ? "floor" : "desk", true);
  }
  function drop(c) { cards = cards.filter(t => t !== c); c.destroy(); }
  // Off the list. The task, its session and a window of its own are left alone.
  function dismiss(c) {
    if (!c || !cards.includes(c)) return;
    const at = rows.indexOf(c), was = current === c;
    if (was) current = rows[at + 1] ?? rows[at - 1] ?? null;
    if (peek === c) peek = null;
    drop(c);
    if (!c.media?.terminalKey) pushTaskbar({ action: "dismiss", key: c.key });
    if (was && up) focusKeys();
  }
  function dismissFinished() { for (const c of finished) dismiss(c); }
  // The task before or after FROM that can be shown here.
  function neighbor(from, delta) {
    const at = rows.indexOf(from);
    if (at < 0) return null;
    for (let i = 1; i < rows.length; ++i) {
      const c = rows[(at + delta * i + rows.length) % rows.length];
      if (!c.isMedia && !c.away && c.taskEntry) return c;
    }
    return null;
  }
  function cycle(delta) {
    if (!rows.length) return;
    const at = rows.indexOf(current);
    const next = rows[at < 0 ? 0 : (at + delta + rows.length) % rows.length];
    if (next !== current) raise(next, delta);
  }
  // C to where TARGET, a row of the same kind, is now.
  function reorder(c, target) {
    following = false;
    if (!target || target === c || !listed.includes(c) || c.isMedia !== target.isMedia) return;
    const kind = rows.filter(x => x.isMedia === c.isMedia), to = kind.indexOf(target);
    kind.splice(kind.indexOf(c), 1);
    kind.splice(to, 0, c);
    cards = cards.map(x => x.kept && x.isMedia === c.isMedia ? kind.pop() : x);
    pushTaskbar({ action: "reorder", keys: listed.filter(x => !x.media?.terminalKey).map(x => x.key) });
  }
  function openProject(file) { projectOpened(file); }

  // The keys: the task on show has them, or the page itself where there is none to have them.
  readonly property bool hasKeys: shown && ((current?.activeFocus ?? false) || idle.activeFocus || finder.focused)
  readonly property string helpSheet: onShow && !onShow.away ? (onShow.keyed?.helpSheet ?? "task") : "task"
  function focusKeys() {
    if (!up) return;
    if (current && !current.away) current.focusKeys(); else idle.forceActiveFocus();
  }
  onUpChanged: {
    if (!up) { drawer = false; finder.text = ""; releaseKeys(); return; }
    if (!current && rows.length) current = rows[0];
    reveal();
    focusKeys();
  }
  readonly property bool currentAway: current?.away ?? false
  onCurrentAwayChanged: if (up) Qt.callLater(focusKeys)
  // A key as NORMAL has it, from a field here too.
  function press(ev) { if (current && !current.away) current.keyed?.handleKey(ev); else idle.take(ev); }
  function startFind() { if (narrow) drawer = true; else listHidden = false; finder.focusField(); }
  function leave() { shell.closeTasks(); }
  Shortcut { sequence: "Ctrl+Tab"; enabled: !workspaceRoot.covered && workspaceRoot.rows.length > 0; onActivated: if (workspaceRoot.up) workspaceRoot.cycle(1); else workspaceRoot.shell.openTasks() }
  Shortcut { sequence: "Ctrl+W"; enabled: !workspaceRoot.covered && workspaceRoot.up && workspaceRoot.current !== null; onActivated: workspaceRoot.dismiss(workspaceRoot.current) }
  Shortcut { sequence: "Ctrl+Shift+H"; enabled: !workspaceRoot.covered; onActivated: if (workspaceRoot.up) workspaceRoot.leave(); else workspaceRoot.shell.openTasks() }
  Item {
    id: idle
    function take(ev) {
      if (ev.ctrl || ev.alt) return false;
      if (ev.text === "j" || ev.text === "n" || ev.key === "Down") workspaceRoot.cycle(1);
      else if (ev.text === "k" || ev.text === "p" || ev.key === "Up") workspaceRoot.cycle(-1);
      else if (ev.key === "Return" && workspaceRoot.currentAway) workspaceRoot.showWindow(workspaceRoot.current);
      else return false;
      return true;
    }
    Keys.onPressed: event => { if (!workspaceRoot.commandPending && take(workspaceRoot.shell.keyEv(event))) event.accepted = true; else workspaceRoot.unhandled(event); }
  }

  // The list stands beside the task where there is room, until it is folded away, and slides over it where there is not.
  readonly property bool narrow: width < 860
  property bool listHidden: false
  property bool drawer: false
  readonly property bool listUp: narrow ? drawer || !current : !listHidden
  // How far out it is: it slides, and what stands beside it follows its edge.
  property real slide: listUp ? 1 : 0
  Behavior on slide { enabled: workspaceRoot.up && workspaceRoot.motion; NumberAnimation { duration: 190; easing.type: Easing.OutCubic } }
  function flipList() { if (narrow) drawer = !drawer; else listHidden = !listHidden; }
  Rectangle { anchors.fill: parent; color: Theme.paper }
  MouseArea { anchors.fill: parent; acceptedButtons: Qt.AllButtons; onWheel: event => event.accepted = true }
  Item {
    id: main
    objectName: "openMain"
    anchors.fill: parent
    anchors.leftMargin: workspaceRoot.narrow ? 0 : Math.round(side.width * workspaceRoot.slide)
  }
  // Nothing to show here: no task is open, or this one is in a window of its own.
  Column {
    objectName: "openAway"
    readonly property bool out: workspaceRoot.onShow?.away ?? false
    visible: !workspaceRoot.onShow || out
    anchors.centerIn: main
    width: Math.min(420, main.width - 40)
    spacing: 16
    Words {
      width: parent.width
      horizontalAlignment: Text.AlignHCenter
      wrapMode: Text.Wrap
      role: "title"
      color: Theme.pageInk
      text: parent.out ? "“" + workspaceRoot.onShow.taskTitle + "” is in its own window" : workspaceRoot.rows.length ? "Choose a task from the list" : "No open tasks"
    }
    Words {
      visible: !parent.out && workspaceRoot.rows.length === 0
      width: parent.width
      horizontalAlignment: Text.AlignHCenter
      wrapMode: Text.Wrap
      color: Theme.muted
      text: "A task opened from the floor, June or the desk stays here until you close it."
    }
    Row {
      visible: parent.out
      anchors.horizontalCenter: parent.horizontalCenter
      spacing: 10
      PressTab { objectName: "openShowWindow"; text: "Show the window"; kind: "primary"; onClicked: workspaceRoot.showWindow(workspaceRoot.onShow) }
      PressTab { objectName: "openBringBack"; text: "Bring it back"; kind: "secondary"; onClicked: workspaceRoot.bringBack(workspaceRoot.onShow) }
    }
  }
  TaskTool {
    objectName: "openListButton"
    anchors.left: main.left; anchors.leftMargin: 8
    y: 1
    visible: !(workspaceRoot.narrow && workspaceRoot.slide === 1)
    symbol: "≡"
    label: workspaceRoot.listUp ? "Hide the list" : "Show the list"
    onClicked: workspaceRoot.flipList()
  }
  Rectangle {
    visible: workspaceRoot.narrow && workspaceRoot.current !== null && workspaceRoot.slide > 0
    anchors.fill: parent
    color: Qt.rgba(0, 0, 0, 0.35 * workspaceRoot.slide)
    MouseArea { anchors.fill: parent; enabled: workspaceRoot.drawer; onClicked: workspaceRoot.drawer = false }
  }
  Rectangle {
    id: side
    objectName: "openList"
    visible: workspaceRoot.slide > 0
    x: Math.round(-width * (1 - workspaceRoot.slide))
    width: workspaceRoot.narrow ? Math.min(320, workspaceRoot.width - (workspaceRoot.current ? 48 : 0)) : 320
    height: parent.height
    color: Theme.paper
    MouseArea { anchors.fill: parent; acceptedButtons: Qt.AllButtons; onWheel: event => event.accepted = true }
    Rectangle { anchors.right: parent.right; width: 1; height: parent.height; color: Theme.rule }
    Words { id: heading; x: 20; y: 12; role: "masthead"; text: "open"; color: Theme.pageInk }
    TaskTool { visible: workspaceRoot.canCreate; anchors.right: parent.right; anchors.rightMargin: 12; anchors.verticalCenter: heading.verticalCenter; symbol: "+"; label: "New task"; onClicked: workspaceRoot.created() }
    Words {
      id: tally
      objectName: "openTally"
      x: 20
      anchors.top: heading.bottom
      role: "meta"
      color: Theme.muted
      text: workspaceRoot.count + (workspaceRoot.count === 1 ? " task" : " tasks") + (workspaceRoot.finished.length ? ", " + workspaceRoot.finished.length + " done" : "")
    }
    Words {
      objectName: "openCloseDone"
      visible: workspaceRoot.finished.length > 0
      anchors.left: tally.right; anchors.leftMargin: 14
      anchors.top: tally.top
      role: "meta"
      font.weight: Font.Bold
      color: Theme.accent
      font.underline: clearing.containsMouse
      text: workspaceRoot.finished.length === 1 ? "close it" : "close them"
      MouseArea {
        id: clearing
        anchors.fill: parent; anchors.margins: -6
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        Accessible.role: Accessible.Button
        Accessible.name: "Take the done tasks off the list"
        Accessible.onPressAction: clicked(null)
        onClicked: workspaceRoot.dismissFinished()
      }
    }
    ListView {
      id: list
      objectName: "openRows"
      anchors { top: tally.bottom; topMargin: 10; left: parent.left; right: parent.right; bottom: finder.top; bottomMargin: 8; leftMargin: 12; rightMargin: 12 }
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      model: chips
      onContentHeightChanged: if (workspaceRoot.following) Qt.callLater(workspaceRoot.revealCurrent)
      onMovementStarted: workspaceRoot.following = false
      displaced: Transition { enabled: workspaceRoot.motion; NumberAnimation { properties: "y"; duration: 110; easing.type: Easing.OutCubic } }
      section.property: "kind"
      section.delegate: Item {
        required property string section
        width: list.width
        height: section === "file" && workspaceRoot.count < workspaceRoot.rows.length ? 34 : 0
        Words { visible: parent.height > 0; x: 8; anchors.verticalCenter: parent.verticalCenter; role: "section"; color: Theme.muted; text: Theme.consoleStyle ? "files" : "FILES" }
      }
      delegate: OpenRow { work: workspaceRoot; query: finder.text }
    }
    FindField {
      id: finder
      objectName: "openFind"
      anchors { left: parent.left; right: parent.right; bottom: parent.bottom; leftMargin: 12; rightMargin: 12; bottomMargin: 9 }
      placeholder: "find a task…"
      readonly property var hits: text.trim() === "" ? [] : workspaceRoot.rows.filter(c => c.matches(text))
      onAccepted: if (hits.length) { const c = hits[0]; text = ""; workspaceRoot.pick(c); }
      onDown: accepted(false)
      onEscaped: { if (text !== "") text = ""; else workspaceRoot.focusKeys(); }
    }
  }

  Component {
    id: factory
    FocusScope {
      id: card
      required property string key
      required property string source
      property var media: null
      // On the list, rather than only held up to look at.
      property bool kept: true
      readonly property bool isMedia: media !== null
      // In a window of its own.
      readonly property bool away: (workspaceRoot.shell.frames ?? {})[key] !== undefined
      property bool warm: false
      property int lastShownSeq: 0
      property string savedView: ""
      property string savedTrail: ""
      property bool savedFolded: false
      readonly property var taskEntry: isMedia ? null : Board.findTask(workspaceRoot.tasks, key)
      readonly property var selection: media?.set?.[media.at] ?? media
      readonly property string taskTitle: isMedia ? (page?.title ?? selection?.name ?? "") : (page?.detail?.title ?? taskEntry?.title ?? key)
      readonly property string taskState: isMedia ? "" : (Board.applyEntry(taskEntry, workspaceRoot.shell?.pendingEdits?.[key], "")?.state ?? taskEntry?.state ?? "")
      readonly property string taskDayLabel: isMedia || !taskEntry ? "" : Board.stampShort(taskEntry.scheduled || taskEntry.deadline || taskEntry.timestamp || "")
      readonly property string mediaKind: isMedia ? (page?.kind ?? selection?.kind ?? "picture") : ""
      readonly property string mediaThumb: isMedia ? (page ? (page.thumbUrl ?? "") : (mediaKind === "picture" ? (selection?.url ?? "") : "")) : ""
      function matches(words) { const all = (taskTitle + " " + (taskEntry?.project ?? "")).toLowerCase(); return words.toLowerCase().split(/\s+/).every(w => all.includes(w)); }

      anchors.fill: parent
      visible: workspaceRoot.onShow === card && !away
      property alias page: bodyLoader.item
      // Where it is wide enough, a task's session and its outline stand side by side; a task with neither session nor
      // entries has nothing to put beside its outline.
      readonly property bool paired: !isMedia && width >= 1100 && (page?.detail ?? null) !== null && ((page.detail.threads ?? []).length > 0 || (page.detail.dialog ?? []).length > 0)
      // The half with the keys.
      property string half: "dialog"
      readonly property real split: Math.round(width * 0.57)
      readonly property var keyed: paired && half === "task" && outline.item ? outline.item : page
      readonly property string view: paired ? half : page?.view ?? savedView
      readonly property string trail: (paired ? outline.item?.trail : page?.trail) ?? savedTrail
      function turn(to) { savedView = to; half = to; if (!paired && page) page.view = to; }
      function read(docs) { savedTrail = docs; const at = paired ? outline.item : page; if (at) at.trail = docs; }
      function slideIn(way) { page?.flipIn?.(way); outline.item?.flipIn?.(way); }
      // The header starts after the list's button.
      readonly property real lead: 44
      readonly property var previousTask: visible ? workspaceRoot.neighbor(card, -1) : null
      readonly property var nextTask: visible ? workspaceRoot.neighbor(card, 1) : null
      Component.onCompleted: show()
      onVisibleChanged: if (visible) show(); else workspaceRoot.unloadWarm(false)
      function show() { if (visible && workspaceRoot.active) { warm = true; lastShownSeq = ++workspaceRoot.serial; } }
      function focusKeys() { catcher.forceActiveFocus(); }
      function openMedia(item) { workspaceRoot.openMedia(item); }
      function openProject(file) { workspaceRoot.openProject(file); }
      function find() { workspaceRoot.startFind(); }
      function leave() { workspaceRoot.leave(); }
      function aside(delta) { workspaceRoot.aside(delta); }
      function dismissed() { workspaceRoot.dismiss(card); }
      // Out to a window of its own. Its row stays, and brings that window forward.
      function popOut(item) {
        if (item) { media = item; workspaceRoot.shell.openMediaFrame(key, item, { source: source }); }
        else workspaceRoot.shell.openFrame(page.detail.key, view, { trail: trail, place: { source: source } });
      }
      function flip(delta) {
        const next = delta < 0 ? previousTask : nextTask, done = keyed?.doneFlash;
        if (!next) { page?.bump?.(delta); return; }
        workspaceRoot.raise(next, delta);
        if (done?.key === key) {
          next.page?.showDone?.(done);
          workspaceRoot.dismiss(card);
        }
      }
      FocusTap {
        anchors.fill: parent
        onTouched: (moving, at) => {
          const p = card.mapFromItem(null, at);
          if (card.paired && p.y > outline.y) card.half = p.x > card.split ? "task" : "dialog";
          if (workspaceRoot.peek === card) workspaceRoot.raise(card);
          else if (!card.activeFocus) card.focusKeys();
        }
      }
      Item {
        id: catcher
        focus: true
        Keys.onReleased: event => { if (event.key === Qt.Key_Space && !event.isAutoRepeat) workspaceRoot.endPeek(); }
        Keys.onPressed: event => {
          const ev = workspaceRoot.shell.keyEv(event);
          if (!workspaceRoot.commandPending && card.keyed?.handleKey(ev)) event.accepted = true;
          else workspaceRoot.unhandled(event);
        }
      }
      readonly property bool keysHere: catcher.activeFocus
      Loader {
        id: bodyLoader
        anchors.fill: parent
        active: workspaceRoot.active && (card.visible || card.warm)
        sourceComponent: card.isMedia ? mediaBody : taskBody
        onLoaded: {
          if (card.isMedia || !item) return;
          if (card.savedView !== "") item.view = card.savedView;
          if (card.savedTrail !== "") item.trail = card.savedTrail;
          if (card.savedFolded) item.folded = true;
        }
      }
      Loader {
        id: outline
        x: card.split + 1
        y: card.page?.headerHeight ?? 0
        width: card.width - x
        height: card.height - y
        active: card.paired
        sourceComponent: outlineBody
        onLoaded: { item.trail = card.page.trail || card.savedTrail; card.page.trail = ""; }
      }
      Rectangle { visible: card.paired; x: card.split; y: outline.y - 42; width: 1; height: card.height - y; color: Theme.rule }
      Component { id: taskBody; OpenTask { sheet: card; work: workspaceRoot; beside: card.paired ? outline.item : null } }
      Component { id: outlineBody; OpenTask { sheet: card; work: workspaceRoot; outlineHalf: true; beside: card.page } }
      Component {
        id: mediaBody
        MediaSheet {
          sheet: card
          item: card.media
          linked: workspaceRoot.shell.linked !== false
          hushed: workspaceRoot.hushed
          onPutAway: kept => card.media = kept
          onWindowed: item => card.popOut(item)
          keyboardFocused: catcher.activeFocus
          keysTo: catcher
          onExternal: url => Qt.openUrlExternally(url)
          onCopyText: text => workspaceRoot.copyText(text)
        }
      }
    }
  }
}
