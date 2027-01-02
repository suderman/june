// The open page (Jon, 2027-01-01, in place of the taskbar and its floating sheets): the tasks kept open listed down the
// right, over their own icon as the terminal's sessions are at the left (Jon, 2027-01-02), the newest first, and the
// chosen one beside them. A row moves only when it is dragged; × takes it off the list and
// changes nothing about the task. A task moved to a window of its own keeps its row, which brings that window forward.
// The list is the daemon's (src/taskbar.ts), shared with the phone and the terminal client. Files floated from the
// gallery are kept below the tasks.
import QtQuick
import "board.mjs" as Board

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
  signal edited(var action)
  signal copyText(string text)
  signal releaseKeys()
  signal projectOpened(string file)
  // + in the list's head: a new task, which the desk makes.
  signal created()
  property bool canCreate: false
  // Something to look at, from a task, a terminal or the recent files.
  signal looked(var item)
  signal unhandled(var event)
  // The row or card a task is opened from, which grows into the page (the boards set it as it is pressed or chosen).
  property var from: null
  readonly property bool growing: grows.running
  function grow(key) {
    const row = from?.item ?? null, task = Board.findTask(tasks, from?.task ?? "");
    from = null;
    if (!motion || up || !row || !row.visible || row.width <= 0 || task?.key !== key) return;
    const at = row.mapToItem(workspaceRoot.parent, 0, 0);
    sheet.from = Qt.rect(at.x, at.y, row.width, row.height);
    sheet.title = task.title ?? "";
    grows.restart();
  }
  // Held out of sight, with the keys, until the row has become it.
  opacity: growing ? 0 : 1
  NumberAnimation { id: grows; target: sheet; property: "t"; from: 0; to: 1; duration: 260; easing.type: Easing.OutCubic }
  Rectangle {
    id: sheet
    parent: workspaceRoot.parent
    property rect from
    property string title: ""
    property real t: 0
    z: workspaceRoot.z + 1
    visible: workspaceRoot.growing
    x: from.x * (1 - t) + workspaceRoot.x * t
    y: from.y * (1 - t) + workspaceRoot.y * t
    width: from.width + (workspaceRoot.width - from.width) * t
    height: from.height + (workspaceRoot.height - from.height) * t
    clip: true
    radius: Theme.consoleStyle ? 0 : 6 * (1 - t)
    color: Qt.tint(Theme.surface, Qt.alpha(Theme.paper, t))
    border.width: 2
    border.color: Theme.edge
    Words {
      role: sheet.t > 0.5 ? "title" : "row"
      // To where the task's own title will stand.
      x: 44 + 14 * sheet.t
      y: 10 + 36 * sheet.t
      width: Math.max(80, sheet.width - x - 20)
      wrapMode: Text.Wrap; maximumLineCount: 2; elide: Text.ElideRight
      text: sheet.title
      color: Theme.pageInk
    }
  }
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
  // As the list shows them: the newest first.
  readonly property var rows: listed.slice().reverse()
  readonly property int count: listed.length
  readonly property var finished: listed.filter(c => !c.away && c.taskState === "DONE")
  onRowsChanged: arrange()
  ListModel { id: chips }
  // Moved rather than remade, so a row being dragged keeps its grab.
  function arrange() {
    for (let i = 0; i < rows.length; i++) {
      let at = i;
      while (at < chips.count && chips.get(at).ticket !== rows[i]) at++;
      if (at === chips.count) chips.insert(i, { ticket: rows[i] });
      else if (at !== i) chips.move(at, i, 1);
    }
    if (chips.count > rows.length) chips.remove(rows.length, chips.count - rows.length);
  }

  onActiveChanged: if (!active) unloadWarm(true)
  function evictCard(c) {
    if (!c || !c.warm) return;
    if (c.page) { c.savedView = c.view; c.savedTrail = c.trail; c.savedFolded = Boolean(c.page.folded); }
    c.warm = false;
  }
  function unloadWarm(all) {
    const idle = cards.filter(c => c.warm && (all || !c.visible));
    if (all) { idle.forEach(evictCard); return; }
    idle.filter(c => c.away).forEach(evictCard);
    idle.filter(c => c.warm).sort((a, b) => b.lastShownSeq - a.lastShownSeq).slice(maxWarm).forEach(evictCard);
  }

  property var taskbarFile: null
  property bool syncing: false
  property int appliedSyncRev: -1
  // Kept on this desktop: whether the list is folded away, the task on show, and the list itself for a June out of reach.
  readonly property string savedTasks: JSON.stringify({ hidden: listHidden, at: current?.key ?? "", tasks: listed.map(c => [c.key, c.source]) })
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
  }
  function pushTaskbar(edit) {
    if (syncing || !edit || (edit.action === "add" && !edit.item)) return;
    if (typeof shell?.sendTaskbar === "function") shell.sendTaskbar(edit);
  }
  // What the daemon keeps for C, a task here.
  function syncEntryFor(c) { return { kind: "task", key: c.key, source: ["floor", "desk", "terminal"].includes(c.source) ? c.source : "desk" }; }
  function applySynced(tb) {
    if (!tb || !Array.isArray(tb.items) || tb.revision === appliedSyncRev) return;
    // The files on a phone's taskbar are recent files here.
    const items = tb.items.filter(x => x.kind === "task");
    if (tb.revision === 0 && tb.items.length === 0 && listed.length > 0) {
      appliedSyncRev = 0;
      for (const c of listed) pushTaskbar({ action: "add", item: syncEntryFor(c) });
      return;
    }
    appliedSyncRev = tb.revision;
    syncing = true;
    try {
      const wanted = new Set(items.map(x => x.key));
      for (const c of listed) if (!wanted.has(c.key)) dismiss(c);
      for (const entry of items) {
        const c = cards.find(x => x.key === entry.key);
        if (c) c.kept = true; else createCard(entry.key, entry.source || "desk");
      }
      const order = items.map(x => cards.find(c => c.key === x.key)).filter(Boolean);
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
  function createCard(key, source, kept = true) {
    const c = factory.createObject(main, { key, source, kept });
    if (c) cards = cards.concat([c]);
    return c;
  }
  function find(key) { return cards.find(c => c.key === key || c.page?.detail?.key === key || c.taskEntry?.key === key); }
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
    const c = find(real) ?? createCard(real, source, !preview);
    if (!c) return null;
    if (preview) { peek = c; return c; }
    c.kept = true;
    c.source = source;
    grow(real);
    raise(c);
    pushTaskbar({ action: "add", item: syncEntryFor(c) });
    if ((shell.agentsView?.needs ?? []).some(n => n.task === real && n.kind !== "blocked")) shell.markSeen(real);
    return c;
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
    const frame = shell.frames?.["terminal:" + key];
    if (frame?.media) frame.media = Board.sharpened(frame.media, key, url, name);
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
  // Who has TASK: its clankers' names.
  function whoHas(task) { return Board.assignedAgents(task).map(a => (shell.clankerCards ?? []).find(c => c.slug === a)?.name ?? a).join(", "); }
  // The newest few that are not done, for the tasks icon held in the bar (NavBar rowsOf).
  function newest() {
    return rows.filter(c => c.taskState !== "DONE").slice(0, 6).map(c => ({ card: c, title: c.taskTitle, state: c.taskState, detail: [c.taskEntry?.project ?? "", whoHas(c.taskEntry)].filter(Boolean).join(" · ") }));
  }
  // Its row pressed: the task, or the window it is in.
  function pick(c) {
    raise(c);
    if (c.away) showWindow(c);
  }
  function showWindow(c) { shell.focusFrame(shell.frames[c.key]); }
  function bringBack(c) {
    shell.dockFrame(shell.frames[c.key]);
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
    pushTaskbar({ action: "dismiss", key: c.key });
    if (was && up) focusKeys();
  }
  function dismissFinished() { for (const c of finished) dismiss(c); }
  // The task before or after FROM that can be shown here.
  function neighbor(from, delta) {
    const at = rows.indexOf(from);
    if (at < 0) return null;
    for (let i = 1; i < rows.length; ++i) {
      const c = rows[(at + delta * i + rows.length) % rows.length];
      if (!c.away && c.taskEntry) return c;
    }
    return null;
  }
  function cycle(delta) {
    if (!rows.length) return;
    const at = rows.indexOf(current);
    const next = rows[at < 0 ? 0 : (at + delta + rows.length) % rows.length];
    if (next !== current) raise(next, delta);
  }
  // C to where TARGET, another row, is now.
  function reorder(c, target) {
    following = false;
    if (!target || target === c || !listed.includes(c)) return;
    const all = rows.slice(), to = all.indexOf(target);
    all.splice(all.indexOf(c), 1);
    all.splice(to, 0, c);
    cards = cards.map(x => x.kept ? all.pop() : x);
    pushTaskbar({ action: "reorder", keys: listed.map(x => x.key) });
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
    anchors.rightMargin: workspaceRoot.narrow ? 0 : Math.round(side.width * workspaceRoot.slide)
  }
  // Nothing to show here: no task is open, or this one is in a window of its own.
  Column {
    objectName: "openAway"
    readonly property bool out: workspaceRoot.onShow?.away ?? false
    // Beside the list where that stands over it, as it does in a narrow window with nothing on show.
    readonly property real past: workspaceRoot.narrow && !out ? side.width * workspaceRoot.slide : 0
    visible: (!workspaceRoot.onShow || out) && main.width - past > 180
    anchors.centerIn: main
    anchors.horizontalCenterOffset: -past / 2
    width: Math.min(420, main.width - past - 40)
    spacing: 16
    Dozing { visible: !parent.out && workspaceRoot.rows.length === 0; anchors.horizontalCenter: parent.horizontalCenter; size: 72; spacing: 0 }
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
    anchors.right: main.right; anchors.rightMargin: 8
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
    x: parent.width - Math.round(width * workspaceRoot.slide)
    width: workspaceRoot.narrow ? Math.min(320, workspaceRoot.width - (workspaceRoot.current ? 48 : 0)) : 320
    height: parent.height
    color: Theme.paper
    MouseArea { anchors.fill: parent; acceptedButtons: Qt.AllButtons; onWheel: event => event.accepted = true }
    Rectangle { width: 1; height: parent.height; color: Theme.rule }
    Words { id: heading; x: 20; y: 12; role: "masthead"; text: (Theme.consoleStyle ? "$ " : "") + "tasks"; color: Theme.pageInk }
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
      color: Theme.link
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
      anchors { top: tally.bottom; topMargin: 10; left: parent.left; right: parent.right; bottom: recent.top; bottomMargin: 8; leftMargin: 12; rightMargin: 12 }
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      model: chips
      onContentHeightChanged: if (workspaceRoot.following) Qt.callLater(workspaceRoot.revealCurrent)
      onMovementStarted: workspaceRoot.following = false
      displaced: Transition { enabled: workspaceRoot.motion; NumberAnimation { properties: "y"; duration: 110; easing.type: Easing.OutCubic } }
      delegate: OpenRow { work: workspaceRoot; query: finder.text }
    }
    RecentFiles {
      id: recent
      objectName: "openRecent"
      work: workspaceRoot
      query: finder.text
      anchors { left: parent.left; right: parent.right; bottom: finder.top; leftMargin: 12; rightMargin: 12; bottomMargin: 8 }
      height: implicitHeight
      // Opened up, they leave the tasks a few rows, or as many as the words looked for left of them; dragged, one.
      room: finder.y - tally.y - tally.height - 24 - (finder.text.trim() === "" ? 160 : Math.min(160, finder.hits.length * 58))
    }
    FindField {
      id: finder
      objectName: "openFind"
      anchors { left: parent.left; right: parent.right; bottom: parent.bottom; leftMargin: 12; rightMargin: 12; bottomMargin: 9 }
      placeholder: "find a task or file…"
      readonly property var hits: text.trim() === "" ? [] : workspaceRoot.rows.filter(c => c.matches(text))
      onAccepted: {
        const c = hits[0], file = text.trim() === "" ? undefined : recent.found[0];
        if (c) { text = ""; workspaceRoot.pick(c); } else if (file) { text = ""; workspaceRoot.focusKeys(); recent.pick(file); }
      }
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
      // On the list, rather than only held up to look at.
      property bool kept: true
      // In a window of its own.
      readonly property bool away: (workspaceRoot.shell.frames ?? {})[key] !== undefined
      property bool warm: false
      property int lastShownSeq: 0
      property string savedView: ""
      property string savedTrail: ""
      property bool savedFolded: false
      readonly property var taskEntry: Board.findTask(workspaceRoot.tasks, key)
      readonly property string taskTitle: page?.detail?.title ?? taskEntry?.title ?? key
      readonly property string taskState: Board.applyEntry(taskEntry, workspaceRoot.shell?.pendingEdits?.[key], "")?.state ?? taskEntry?.state ?? ""
      readonly property string taskDayLabel: !taskEntry ? "" : Board.stampShort(taskEntry.scheduled || taskEntry.deadline || taskEntry.timestamp || "")
      function matches(words) { const all = (taskTitle + " " + (taskEntry?.project ?? "")).toLowerCase(); return words.toLowerCase().split(/\s+/).every(w => all.includes(w)); }

      anchors.fill: parent
      visible: workspaceRoot.onShow === card && !away
      property alias page: bodyLoader.item
      // Where it is wide enough, a task's session and its outline stand side by side; a task with neither session nor
      // entries has nothing to put beside its outline.
      // (From 880, so that they do on his upright screen, 897 beside the list; Jon, 2027-01-02.)
      readonly property bool paired: width >= 880 && (page?.detail ?? null) !== null && ((page.detail.threads ?? []).length > 0 || (page.detail.dialog ?? []).length > 0)
      // The half with the keys.
      property string half: "dialog"
      readonly property real split: Math.round(width * 0.57)
      readonly property var keyed: paired && half === "task" && outline.item ? outline.item : page
      readonly property string view: paired ? half : page?.view ?? savedView
      readonly property string trail: (paired ? outline.item?.trail : page?.trail) ?? savedTrail
      function turn(to) { savedView = to; half = to; if (!paired && page) page.view = to; }
      function read(docs) { savedTrail = docs; const at = paired ? outline.item : page; if (at) at.trail = docs; }
      function slideIn(way) { page?.flipIn?.(way); outline.item?.flipIn?.(way); }
      // The header ends before the list's button, with a gap, so that is not pressed for ×.
      readonly property real tail: 52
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
      function popOut() { workspaceRoot.shell.openFrame(page.detail.key, view, { trail: trail, place: { source: source } }); }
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
        sourceComponent: taskBody
        onLoaded: {
          if (!item) return;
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
    }
  }
}
