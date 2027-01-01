// One live TaskDetail per open task. Taskbar order is independent of stacking order.
// Narrow layout changes visibility only, leaving the wide positions and sizes intact.
import QtQuick
import "board.mjs" as Board
import "evidence.mjs" as Evidence

Item {
  id: workspaceRoot
  required property var shell
  required property bool wide
  required property var floorBoard
  required property real centerWidth
  required property real sideWidth
  property real split: 0
  property bool active: true
  property int maxWarmMinimized: 3
  property bool commandPending: false
  property bool columnFocused: false
  property var history: null
  property bool columnsVisible: wide
  readonly property bool followMouse: wide && columnsVisible && !commandPending && !overview && !peek &&
    (columnFocused || (hasKeys && ((current?.page?.keyboardFocused ?? false) || (current?.page?.replyFocused ?? false)) && !(current?.page?.changeShown ?? false) &&
      !(current?.page?.statePick ?? false) && !(current?.page?.assignPick ?? false) && (current?.page?.helpSheet ?? "") !== "media")) === true
  // The visible stack wins over a column beneath it, including where two sheets overlap.
  function cardAt(scenePos) {
    const p = surface.mapFromItem(null, scenePos);
    return surface.contains(p) ? surface.childAt(p.x, p.y) : null;
  }
  function followColumn(scenePos) {
    return followMouse && !cardAt(scenePos);
  }
  signal edited(var action)
  signal copyText(string text)
  signal releaseKeys()
  signal projectOpened(string file)
  // Media to look at, from one of its sheets or a terminal, which puts nothing on the taskbar; floatMedia keeps it there.
  signal looked(var item, string column)
  // The preview is over everything here, and whether it is playing something.
  property bool covered: false
  property bool hushed: false
  signal unhandled(var event)
  property var cards: []
  property var current: null
  property var peek: null
  property int serial: 0
  property bool hidden: false
  property bool overview: false
  readonly property var tasks: shell?.allTasks ?? Object.assign({}, shell.agendaBoard?.tasks ?? {}, shell.agentsBoard?.tasks ?? {})
  onActiveChanged: if (!active) unloadWarm(true)
  function evictCard(c) {
    if (!c || !c.warm) return;
    if (!c.isMedia && c.page) {
      c.savedView = c.page.view ?? "";
      c.savedTrail = c.page.trail ?? "";
      c.savedFolded = c.compact ? c.previousFold : Boolean(c.page.folded);
    }
    c.warm = false;
  }
  function unloadWarm(all) {
    const candidates = cards.filter(c => c.warm && (all || (c.minimized && !c.visible)));
    if (all) {
      for (const c of candidates) evictCard(c);
      return;
    }
    const taskWarm = [];
    for (const c of candidates) {
      if (c.isMedia) evictCard(c);
      else taskWarm.push(c);
    }
    if (taskWarm.length <= maxWarmMinimized) return;
    taskWarm.sort((a, b) => b.lastShownSeq - a.lastShownSeq);
    for (let i = maxWarmMinimized; i < taskWarm.length; i++) evictCard(taskWarm[i]);
  }
  readonly property var notice: shell.taskNotice ?? ({})
  readonly property var listed: peek ? cards.filter(c => c !== peek) : cards
  property var taskbarFile: null
  property bool syncing: false
  property int appliedSyncRev: -1
  property var localLayouts: ({})
  // Keep the layout responsive until the user moves or resizes a sheet.
  // Media windows hold session-scoped URLs and are synced via the daemon rather than local file storage.
  readonly property string savedTasks: JSON.stringify({
    split, tasks: listed.filter(c => !c.isMedia).map(c => [c.key, c.source, c.column, c.custom ? [c.posX, c.posY, c.span, c.tall] : null, c.dock, c.maximized])
  })
  // A drag can change multiple coordinates on every frame.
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
      for (const c of listed.slice()) {
        if (!wanted.has(c.key) && !c.media?.terminalKey) dismiss(c);
      }
      for (const entry of tb.items) {
        let existing = cards.find(c => c.key === entry.key);
        if (!existing) {
          if (entry.kind === "task") {
            const saved = localLayouts[entry.key];
            existing = createCard(entry.key, entry.source || "desk", false, true, saved?.column ?? entry.source ?? "desk");
            if (existing && saved) {
              if (saved.bounds) { [existing.posX, existing.posY, existing.span, existing.tall] = saved.bounds; existing.custom = true; }
              existing.dock = saved.dock;
              existing.maximized = saved.maximized;
            }
          } else {
            const item = materializeSyncedMedia(entry);
            if (item) createCard(entry.key, "media", false, true, "chat", item);
          }
        }
      }
      // Align chip and card order to daemon order.
      const order = tb.items.map(x => x.key);
      for (let targetIdx = 0; targetIdx < order.length; targetIdx++) {
        const k = order[targetIdx];
        const curIdx = listed.findIndex(c => c.key === k);
        if (curIdx >= 0 && curIdx !== targetIdx && targetIdx < listed.length) {
          chips.move(curIdx, targetIdx, 1);
          const item = listed[curIdx];
          const ordered = cards.slice();
          ordered.splice(ordered.indexOf(item), 1);
          const beforeTarget = listed[targetIdx];
          ordered.splice(cards.indexOf(beforeTarget), 0, item);
          cards = ordered;
        }
      }
    } finally {
      syncing = false;
    }
  }
  // Rebuild minimized, even before either board has arrived. Opening a task would
  // steal focus and mark requests seen. Keyboard previews never enter this list.
  function restoreTaskbar(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) { return; }
    const rows = Array.isArray(data) ? data : data?.tasks;
    if (Number.isFinite(data?.split)) split = Math.max(0, Math.min(1, data.split));
    if (!Array.isArray(rows)) return;
    const seen = new Set();
    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      const [key, source, column, bounds, dock, maximized] = row;
      if (typeof key !== "string" || !key.trim() || seen.has(key) || !["floor", "desk", "terminal"].includes(source)) continue;
      seen.add(key);
      const validBounds = Array.isArray(bounds) && bounds.length === 4 && bounds.every(n => Number.isFinite(n)) && bounds[2] >= Board.MIN_SIDE && bounds[3] > 0 ? bounds : null;
      const cleanDock = dock === 1 || dock === -1 ? dock : 0;
      const cleanMax = maximized === true;
      localLayouts[key] = { column, bounds: validBounds, dock: cleanDock, maximized: cleanMax };
      const c = createCard(key, source, false, true, column);
      if (!c) continue;
      if (validBounds) {
        [c.posX, c.posY, c.span, c.tall] = validBounds;
        c.custom = true;
      }
      c.dock = cleanDock;
      c.maximized = cleanMax;
    }
  }
  readonly property bool motion: Qt.styleHints.accessibility.motionPreference !== 1
  property bool retracted: false
  // The strip's height while its grip is dragged or settling, else -1.
  property real pulled: -1
  readonly property int taskbarHeight: listed.length ? (pulled >= 0 ? pulled : retracted ? 20 : 74) : 0
  NumberAnimation { id: settleStrip; target: workspaceRoot; property: "pulled"; duration: 110; easing.type: Easing.OutCubic; onFinished: workspaceRoot.pulled = -1 }
  TaskTool {
    objectName: "taskbarGrip"
    visible: workspaceRoot.listed.length > 0 && !workspaceRoot.overview
    anchors.horizontalCenter: parent.horizontalCenter
    y: workspaceRoot.taskbarHeight - height
    width: 88; height: 20
    z: workspaceRoot.serial + 1
    symbol: ""
    label: workspaceRoot.retracted ? "Show taskbar" : "Hide taskbar"
    onClicked: workspaceRoot.retracted = !workspaceRoot.retracted
    // The strip follows the pointer, and let go past a small distance it finishes the way it went.
    DragHandler {
      target: null
      xAxis.enabled: false
      property real rest
      onActiveChanged: if (active) { settleStrip.stop(); rest = workspaceRoot.retracted ? 20 : 74; follow(centroid.scenePosition.y - centroid.scenePressPosition.y); }
      // Qt clears it on release, before the grab goes.
      onActiveTranslationChanged: if (active && activeTranslation.y !== 0) follow(activeTranslation.y)
      function follow(dy) { workspaceRoot.pulled = Math.max(20, Math.min(74, rest + dy)); }
      onGrabChanged: (transition, point) => {
        if (transition !== PointerDevice.UngrabExclusive && transition !== PointerDevice.CancelGrabExclusive || workspaceRoot.pulled < 0) return;
        const went = workspaceRoot.pulled - rest;
        if (transition === PointerDevice.UngrabExclusive && Math.abs(went) >= 12) workspaceRoot.retracted = went < 0;
        if (!workspaceRoot.motion) { workspaceRoot.pulled = -1; return; }
        settleStrip.to = workspaceRoot.retracted ? 20 : 74;
        settleStrip.restart();
      }
    }
    Rectangle {
      anchors.centerIn: parent
      width: 36; height: 4; radius: 2
      color: parent.containsMouse ? Theme.accent : Theme.surfaceMuted
    }
  }
  Item {
    id: surface
    y: workspaceRoot.taskbarHeight
    width: parent.width; height: workspaceRoot.room
  }
  // Observe the click without taking it from the board or terminal underneath.
  property var press: null
  PointHandler {
    onActiveChanged: {
      if (active) workspaceRoot.press = point.position;
      else Qt.callLater(() => workspaceRoot.press = null);
    }
  }
  readonly property real room: Math.max(0, height - taskbarHeight)
  readonly property bool hasKeys: current?.activeFocus ?? false
  onNoticeChanged: {
    const c = cards.find(item => item.key === notice.from);
    if (c && notice.key) {
      const oldKey = c.key;
      c.key = notice.key;
      pushTaskbar({ action: "move", oldKey, newKey: notice.key });
    }
  }
  function leavePage() {
    if (!wide && current && !current.lowered) minimize(current);
  }
  function forSource(source) { return current?.visible && current.source === source ? current : null; }
  function createCard(key, source, preview, minimized, column, media = null) {
    const home = ["desk", "floor", "chat"].includes(column) ? column : source === "terminal" || source === "media" ? "chat" : source;
    const c = factory.createObject(surface, { key, source, minimized, column: home, media });
    if (!c) return null;
    if (preview) peek = c;
    cards = cards.concat([c]);
    if (!preview) chips.append({ ticket: c });
    return c;
  }
  function addMinimized(key, source) {
    const real = Board.findTask(tasks, key)?.key;
    if (!real) return false;
    const existing = cards.find(item => !item.isMedia && (item.key === real || item.page?.detail?.key === real || item.taskEntry?.key === real));
    if (existing && existing === peek) {
      peek = null;
      existing.minimized = true;
      chips.insert(cards.indexOf(existing), { ticket: existing });
      pushTaskbar({ action: "add", item: syncEntryFor(existing) });
    } else if (!existing) {
      const created = createCard(real, source, false, true, source);
      if (!created) return false;
      pushTaskbar({ action: "add", item: syncEntryFor(created) });
    }
    Qt.callLater(() => {
      const index = listed.findIndex(item => !item.isMedia && (item.key === real || item.page?.detail?.key === real));
      if (index >= 0) list.positionViewAtIndex(index, ListView.Contain);
    });
    return true;
  }
  function open(key, source, preview = false, column = source) {
    if (!key) return null;
    const real = Board.findTask(tasks, key)?.key ?? key;
    const existing = cards.find(item => !item.isMedia && (item.key === real || item.page?.detail?.key === real || item.taskEntry?.key === real));
    if (preview && existing) return null;
    const fresh = !existing;
    const c = existing ?? createCard(real, source, preview, false, column);
    if (!c) return null;
    if (preview) { c.z = ++serial; return c; }
    c.source = source;
    raise(c, fresh);
    pushTaskbar({ action: "add", item: syncEntryFor(c) });
    if ((shell.agentsView?.needs ?? []).some(n => n.task === real && n.kind !== "blocked")) shell.markSeen(real);
    return c;
  }
  /** A task or a file (ITEM) back from a window of its own, at the PLACE its sheet had (card.place) unless one is open here. */
  function comeBack(key, item, view, trail, place) {
    const before = cards;
    if (item) floatMedia(item, place?.column); else restore(place?.source ?? "desk", key, view, trail);
    const c = current;
    if (!c || before.includes(c) || !place) return;
    if (place.bounds) { c.custom = true; [c.posX, c.posY, c.span, c.tall] = place.bounds; }
    c.dock = place.dock;
    c.maximized = place.maximized;
  }
  function openMedia(item, column = "chat") { if (item) looked(item, column); }
  // A terminal's small copy KEY has its whole picture at URL: wherever it is open shows that.
  signal sharpened(string key, string url, string name)
  function sharpen(key, url, name) {
    sharpened(key, url, name);
    for (const c of cards) if (c.media?.terminalKey === key || c.media?.set?.some(e => e.terminalKey === key)) c.media = Board.sharpened(c.media, key, url, name);
  }
  function floatMedia(item, column = "chat") {
    if (!item) return null;
    const key = canonicalMediaKey(item);
    const existing = cards.find(c => c.isMedia && c.key === key);
    if (existing) {
      existing.media = item;
      raise(existing, false);
      pushTaskbar({ action: "add", item: syncEntryFor(existing) });
      return existing;
    }
    const c = createCard(key, "media", false, false, column, item);
    if (!c) return null;
    raise(c, true);
    pushTaskbar({ action: "add", item: syncEntryFor(c) });
    return c;
  }
  function raise(c, fresh = false, inPlace = false, step = 0) {
    const previous = current;
    const switching = inPlace || (!wide && current && current !== c && current.visible);
    const entering = fresh || c.minimized || !c.visible;
    if (peek === c) { peek = null; chips.insert(cards.indexOf(c), { ticket: c }); }
    overview = false;
    hidden = false;
    current = c;
    c.minimized = false;
    c.z = ++serial;
    if (entering) { shield.away(); c.enter(press, switching); }
    if (motion && switching && previous !== c && c.page?.flipIn)
      c.page.flipIn(step || (listed.indexOf(c) > listed.indexOf(previous) ? 1 : -1));
    Qt.callLater(revealCurrent);
    if (!c.activeFocus) c.focusKeys();
  }
  function revealCurrent() {
    if (!overview && current && !list.dragging) {
      const index = listed.indexOf(current);
      if (index >= 0) list.positionViewAtIndex(index, ListView.Contain);
    }
  }
  function endPeek() { if (peek) dismiss(peek); }
  // A project named on a sheet opens on the desk. Sheets that would cover it there go to the taskbar.
  function openProject(file) {
    const desk = wide ? (width + centerWidth) / 2 + Board.GAP : 0;
    makeWay(desk);
    projectOpened(file);
  }
  // Every sheet that reaches past FROM goes to its tab.
  function makeWay(from = 0) { for (const c of cards.filter(c => c.visible && !c.minimized && c.x + c.width > from)) minimize(c); }
  function minimize(c, animate = true) {
    if (!c || c.minimized) return;
    c.stopMotion();
    c.closes = false;
    if (animate && motion && c.visible) {
      const index = listed.indexOf(c);
      list.positionViewAtIndex(index, ListView.Contain);
      const chip = list.itemAtIndex(index);
      if (chip) c.shrink(chip.mapToItem(surface, chip.width / 2, chip.height / 2));
    }
    c.minimized = true;
    if (current === c) {
      current = wide ? cards.filter(t => t.visible && !t.minimized && t !== c).sort((a,b) => b.z - a.z)[0] ?? null : null;
      if (current) current.focusKeys(); else releaseKeys();
    }
  }
  function dismiss(c) {
    if (!c || !cards.includes(c)) return;
    const wasPeek = peek === c;
    const key = c.key;
    const index = listed.indexOf(c);
    if (index >= 0 && motion && c.visible && !c.minimized) c.closeSheet();
    if (index >= 0) chips.remove(index);
    minimize(c, false);
    cards = cards.filter(t => t !== c);
    if (wasPeek) peek = null;
    if (!cards.length) overview = hidden = retracted = false;
    if (!wasPeek && !c.media?.terminalKey) pushTaskbar({ action: "dismiss", key });
    c.destroy(motion ? 160 : 0);
  }
  // Arrow navigation belongs to the sheet under the pointer. Ctrl+Tab still
  // visits every window, including those already on the desktop.
  function neighbor(from, delta) {
    const at = listed.indexOf(from);
    if (at < 0) return null;
    for (let i = 1; i < listed.length; ++i) {
      const c = listed[(at + delta * i + listed.length) % listed.length];
      if (!wide || (c.minimized && (c.isMedia || c.page?.detail || c.taskEntry))) return c;
    }
    return null;
  }
  function cycle(delta) {
    if (!listed.length) return;
    const at = listed.indexOf(current);
    const next = listed[(at + delta + listed.length) % listed.length];
    if (next !== current) raise(next, false, false, delta);
    return next;
  }
  function reorder(c, target) {
    if (!target || target === c || !listed.includes(c)) return;
    chips.move(listed.indexOf(c), listed.indexOf(target), 1);
    const ordered = cards.slice();
    ordered.splice(ordered.indexOf(c), 1);
    ordered.splice(cards.indexOf(target), 0, c);
    cards = ordered;
    pushTaskbar({ action: "reorder", keys: listed.filter(x => !x.media?.terminalKey).map(x => x.key) });
  }
  function restore(source, key, view, docs) {
    if (!key) { minimize(forSource(source)); return; }
    const c = open(key, source);
    if (c && view) { c.savedView = view; if (c.page) c.page.view = view; }
    if (c && docs !== undefined) { c.savedTrail = docs || ""; if (c.page) c.page.trail = docs || ""; }
  }
  function previewRow(board) {
    if (peek || hasKeys || !board) return;
    const it = board?.currentItem();
    open(it?.task || it?.entry?.task, board === floorBoard ? "floor" : "desk", true);
  }
  Shortcut { sequence: "Ctrl+Tab"; enabled: !workspaceRoot.covered && workspaceRoot.cards.length > 0; onActivated: workspaceRoot.cycle(1) }
  Shortcut { sequence: "Ctrl+W"; enabled: !workspaceRoot.covered && !!workspaceRoot.current?.visible; onActivated: workspaceRoot.dismiss(workspaceRoot.current) }
  Shortcut {
    sequence: "Ctrl+Shift+H"; enabled: !workspaceRoot.covered && workspaceRoot.cards.length > 0
    onActivated: {
      workspaceRoot.hidden = !workspaceRoot.hidden;
      if (workspaceRoot.hidden) workspaceRoot.releaseKeys(); else workspaceRoot.current?.focusKeys();
    }
  }

  Component {
    id: factory
    FocusScope {
      id: card
      required property string key
      required property string source
      required property string column
      property var media: null
      readonly property bool isMedia: media !== null
      property bool warm: false
      property int lastShownSeq: 0
      property string savedView: ""
      property string savedTrail: ""
      property bool savedFolded: false
      readonly property var taskEntry: isMedia ? null : Board.findTask(workspaceRoot.tasks, key)
      readonly property var selection: media?.set?.[media.at] ?? media
      readonly property string taskTitle: isMedia ? (page?.title ?? selection?.name ?? "") : (page?.detail?.title ?? taskEntry?.title ?? key)
      readonly property string taskState: isMedia ? "" : (page ? (page.orgState ?? "") : (Board.applyEntry(taskEntry, workspaceRoot.shell?.pendingEdits?.[key], "")?.state ?? taskEntry?.state ?? ""))
      readonly property string taskDayLabel: {
        if (isMedia) return "";
        if (page?.org) {
          const o = page.org;
          return o?.when?.label || o?.planningLabels?.scheduled || o?.planningLabels?.deadline || "";
        }
        const t = taskEntry;
        if (!t) return "";
        return Board.stampShort(t.scheduled || t.deadline || t.timestamp || "");
      }
      readonly property string mediaKind: isMedia ? (page?.kind ?? selection?.kind ?? "picture") : ""
      readonly property string mediaThumb: isMedia ? (page ? (page.thumbUrl ?? "") : (mediaKind === "picture" ? (selection?.url ?? "") : "")) : ""
      function openMedia(item) { return workspaceRoot.openMedia(item, column); }
      property bool custom: false
      readonly property real centerX: Math.round((workspaceRoot.width - workspaceRoot.centerWidth) / 2)
      property real posX: isMedia ? Math.max(0, Math.round((workspaceRoot.width - span) / 2))
                        : column === "floor" ? centerX - Board.GAP - span
                        : column === "desk" ? centerX + workspaceRoot.centerWidth + Board.GAP : centerX
      property real posY: isMedia ? Math.min(20, Math.max(0, workspaceRoot.room - tall)) : 0
      property real span: isMedia ? Math.min(maxSpan, media?.kind === "evidence" ? 560 : Math.max(workspaceRoot.centerWidth, 680))
                        : column === "chat" ? workspaceRoot.centerWidth : workspaceRoot.sideWidth
      property real tall: isMedia ? Math.min(workspaceRoot.room - 24, Math.max(460, Math.round(workspaceRoot.room * 0.85))) : workspaceRoot.room
      // Keep temporary placements out of the task's saved layout.
      property var borrowed: null
      readonly property var frame: borrowed ?? card
      readonly property var previousTask: minimized ? null : workspaceRoot.neighbor(card, -1)
      readonly property var nextTask: minimized ? null : workspaceRoot.neighbor(card, 1)
      function useFrame(from) {
        const f = from.frame;
        borrowed = { posX: f.posX, posY: f.posY, span: f.span, tall: f.tall,
                     dock: f.dock, maximized: f.maximized, view: page?.view ?? savedView, trail: page?.trail ?? savedTrail };
        // Keep the arrows under the pointer even when the task came from Floor.
        if (!isMedia) {
          savedTrail = "";
          savedView = "task";
          if (page) {
            page.trail = "";
            page.view = "task";
          }
        }
      }
      function releaseFrame() {
        if (!borrowed) return;
        if (!isMedia) {
          if (page && page.view === "task" && !page.trail) {
            page.view = borrowed.view;
            page.trail = borrowed.trail;
          } else if (!page && savedView === "task" && !savedTrail) {
            savedView = borrowed.view;
            savedTrail = borrowed.trail;
          }
        }
        borrowed = null;
      }
      Component.onCompleted: if (visible && workspaceRoot.active) { warm = true; lastShownSeq = ++workspaceRoot.serial; }
      onVisibleChanged: {
        if (visible && workspaceRoot.active) {
          warm = true;
          lastShownSeq = ++workspaceRoot.serial;
        } else if (!visible && minimized) {
          releaseFrame();
          workspaceRoot.unloadWarm(false);
        }
      }
      function detachColumn() {
        if (borrowed) {
          posX = borrowed.posX;
          posY = borrowed.posY;
          span = borrowed.span;
          tall = borrowed.tall;
          dock = borrowed.dock;
          maximized = borrowed.maximized;
          borrowed = null;
          custom = true;
        }
        if (custom) return;
        // Freeze the column bindings at the current window size.
        posX = posX;
        span = span;
        tall = tall;
        custom = true;
      }
      property alias page: bodyLoader.item
      property bool minimized: false
      readonly property real inset: workspaceRoot.split
      readonly property bool lowered: inset > 0
      readonly property real limit: Math.max(0, workspaceRoot.room - 240)
      property bool previousFold: false
      readonly property bool compact: inset >= 0.3 && !workspaceRoot.wide
      onCompactChanged: {
        if (!page || isMedia) return;
        if (compact) previousFold = page.folded;
        page.folded = compact || previousFold;
      }
      property bool maximized: false
      property int dock: 0
      readonly property real maxSpan: isMedia ? Math.min(workspaceRoot.width, 1280) : Math.min(workspaceRoot.width, 850 + 4) // Reader plus both borders.
      readonly property real narrowY: Math.min(limit, inset * workspaceRoot.room)
      readonly property bool floating: workspaceRoot.wide && !frame.maximized && !frame.dock
      readonly property bool full: !workspaceRoot.wide || frame.maximized
      enabled: !minimized
      visible: closing.running || retreat.running || workspaceRoot.peek === card || (!workspaceRoot.hidden && !minimized && (workspaceRoot.wide || (workspaceRoot.peek ?? workspaceRoot.current) === card))
      // Docked at a window edge, a sheet also covers the gutter between that edge and its board, which otherwise showed
      // a strip of the board's rows beside it (Jon, 2026-12-15).
      width: full ? maxSpan : Math.min(frame.span + (workspaceRoot.wide && frame.dock ? Board.GAP : 0), maxSpan)
      height: workspaceRoot.wide ? (floating ? Math.min(frame.tall, workspaceRoot.room) : workspaceRoot.room) : workspaceRoot.room - narrowY
      x: full ? (workspaceRoot.width - width) / 2 : frame.dock < 0 ? 0 : frame.dock > 0 ? workspaceRoot.width - width : Math.max(0, Math.min(frame.posX, workspaceRoot.width - width))
      y: workspaceRoot.wide ? (floating ? Math.max(0, Math.min(frame.posY, workspaceRoot.room - Math.min(frame.tall, workspaceRoot.room))) : 0) : narrowY
      clip: true
      property real reveal: 1
      property real presence: 1
      // Faint while letting go would close it.
      property bool closes: false
      opacity: reveal * presence * (closes ? 0.5 : 1)
      scale: 0.93 + 0.07 * presence
      NumberAnimation { id: closing; target: card; property: "presence"; to: 0; duration: 105; easing.type: Easing.OutQuad }
      function closeSheet() { closing.start(); }
      property rect previous
      property real progress: 1
      NumberAnimation { id: zoom; target: card; property: "progress"; from: 0; to: 1; duration: 145; easing.type: Easing.OutCubic }
      transform: [Scale {
        id: opening
        xScale: card.minimized ? card.reveal : 0.74 + 0.26 * card.reveal
        yScale: xScale
      }, Scale {
        xScale: 1 + (card.previous.width / Math.max(1, card.width) - 1) * (1 - card.progress)
        yScale: 1 + (card.previous.height / Math.max(1, card.height) - 1) * (1 - card.progress)
      }, Translate {
        x: (card.previous.x - card.x) * (1 - card.progress)
        y: (card.previous.y - card.y) * (1 - card.progress)
      }]
      NumberAnimation { id: appear; target: card; property: "reveal"; from: 0; to: 1; duration: 130; easing.type: Easing.OutCubic }
      NumberAnimation { id: retreat; target: card; property: "reveal"; from: 1; to: 0; duration: 155; easing.type: Easing.InOutQuad }
      function shrink(point) {
        opening.origin.x = point.x - x;
        opening.origin.y = point.y - y;
        retreat.restart();
      }
      function enter(point, switching) {
        retreat.stop();
        if (!workspaceRoot.motion || switching) { reveal = 1; return; }
        opening.origin.x = point ? point.x - x : width / 2;
        opening.origin.y = point ? point.y - surface.y - y : 20;
        appear.restart();
      }
      NumberAnimation { id: resizeSheet; target: workspaceRoot; property: "split"; duration: 125; easing.type: Easing.OutCubic }
      ParallelAnimation {
        id: coast
        NumberAnimation { id: glideX; target: card; property: "posX"; easing.type: Easing.OutQuad }
        NumberAnimation { id: glideY; target: card; property: "posY"; easing.type: Easing.OutQuad }
      }
      function stopMotion() {
        if (zoom.running) zoom.complete();
        if (appear.running) appear.complete();
        coast.stop();
        resizeSheet.stop();
      }
      function focusKeys() { catcher.forceActiveFocus(); }
      function minimize() { shield.over(card, workspaceRoot.minimize); }
      // Qt clears activeTranslation before onActiveChanged reports release.
      property real startX
      property real startY
      readonly property bool wide: workspaceRoot.wide
      function toggleSize() {
        coast.stop();
        if (wide) {
          if (borrowed) detachColumn();
          previous = Qt.rect(x, y, width, height);
          maximized = !maximized;
          if (workspaceRoot.motion) zoom.restart();
        } else {
          const to = lowered ? 0 : 0.5;
          if (workspaceRoot.motion) { resizeSheet.to = to; resizeSheet.restart(); }
          else workspaceRoot.split = to;
        }
      }
      property point travel
      property real lastMove: 0
      property real pulledHeight
      property real originalInset
      property real pressY
      property real peakY
      property bool fromGrip
      function startMove(press, pointer) {
        const local = mapFromItem(null, press);
        fromGrip = Math.abs(local.x - width / 2) <= 28 && local.y <= 36;
        pressY = press.y;
        peakY = pointer.y;
        stopMotion();
        originalInset = inset;
        travel = Qt.point(0, 0);
        startX = x; startY = y;
        if (!wide) { moveBy(pointer.x - press.x, pointer.y - press.y); return; }
        detachColumn();
        pulledHeight = maximized || dock || tall >= workspaceRoot.room ? tall : 0;
        // Keep the grabbed point at the same fraction of the restored header.
        if (maximized) {
          const fraction = mapFromItem(null, press.x, press.y).x / width;
          startX += fraction * (width - Math.min(span, maxSpan));
        }
        if (maximized || dock) {
          dock = 0;
          maximized = false;
          moveBy(pointer.x - press.x, pointer.y - press.y);
        }
      }
      // The grab ends. Taken away with the button still down (the window lost it, or a key put the sheet aside), the drag was
      // not let go: nothing it was about to do happens.
      function letGo(point) { if (point.state === EventPoint.Released) settle(point.velocity, point.scenePosition); else dropMove(); }
      function dropMove() { closes = false; if (!wide) workspaceRoot.split = originalInset; }
      // Up to full height with its ticket open.
      function stretch() { previousFold = false; if (lowered) toggleSize(); }
      readonly property var place: ({ source: source, column: column, bounds: custom ? [posX, posY, span, tall] : null, dock: dock, maximized: maximized })
      // Out to a window of its own: it moves, so nothing stays here (Jon, 2027-01-01).
      function popOut(item) {
        if (item) workspaceRoot.shell.openMediaFrame(workspaceRoot.canonicalMediaKey(item), item, place);
        else workspaceRoot.shell.openFrame(page.detail.key, page.view, { trail: page.trail, place: place });
        dismissed();
      }
      function dismissed() { shield.over(card, workspaceRoot.dismiss); }
      function openProject(file) { workspaceRoot.openProject(file); }
      function flip(delta) {
        const next = delta < 0 ? previousTask : nextTask;
        if (!next) { if (page?.bump) page.bump(delta); return; }
        if (wide) next.useFrame(card);
        workspaceRoot.raise(next, false, wide, delta);
        if (!isMedia && page?.doneFlash?.key === key) {
          if (next.page?.showDone) next.page.showDone(page.doneFlash);
          workspaceRoot.dismiss(card);
        } else if (wide) workspaceRoot.minimize(card, false);
      }
      function moveBy(dx, dy) {
        if (minimized) return;
        peakY = Math.max(peakY, pressY + dy);
        closes = bottomRelease(pressY + dy);
        travel = Qt.point(dx, dy);
        lastMove = Date.now();
        if (!wide) {
          if (Math.abs(dy) >= Math.abs(dx)) workspaceRoot.split = Math.max(0, Math.min(limit, startY + dy)) / Math.max(1, workspaceRoot.room);
          return;
        }
        if (!floating) return;
        // Give a full-height sheet room to follow a downward pull.
        if (pulledHeight) tall = Math.min(pulledHeight, Math.max(420, workspaceRoot.room - (dy > 12 ? dy : 0)));
        let px = startX + dx, py = startY + dy;
        for (const other of workspaceRoot.cards) {
          if (other === card || other.minimized || !other.visible) continue;
          if (Math.abs(px - other.x - other.width) < 12) px = other.x + other.width;
          if (Math.abs(px + width - other.x) < 12) px = other.x - width;
          if (Math.abs(py - other.y) < 12) py = other.y;
          if (Math.abs(py - other.y - other.height) < 12) py = other.y + other.height;
          if (Math.abs(py + height - other.y) < 12) py = other.y - height;
        }
        posX = Math.max(0, Math.min(workspaceRoot.width - width, px));
        posY = py < 12 ? 0 : Math.min(workspaceRoot.room - height, py > workspaceRoot.room - height - 12 ? workspaceRoot.room - height : py);
      }
      // Whether a drag of the grip let go at Y closes the sheet: well down, at the bottom edge, and not on its way back.
      function bottomRelease(y) {
        return fromGrip && y - pressY >= 96 && peakY - y <= 8 && surface.mapFromItem(null, 0, y).y >= workspaceRoot.room - 24;
      }
      function settle(velocity, release) {
        // Put aside by a key while it was held: letting go is nothing more.
        if (minimized) { dropMove(); return; }
        const closing = release !== undefined && release !== null && bottomRelease(release.y);
        if (!closing) closes = false;
        if (closing) {
          if (!wide) workspaceRoot.split = originalInset;
          dismissed();
          return;
        }
        const dx = travel.x, dy = travel.y;
        if (!wide) {
          if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy)) {
            workspaceRoot.split = originalInset;
            workspaceRoot.cycle(dx < 0 ? 1 : -1);
          }
          return;
        }
        if (!floating) return;
        if (Math.abs(dx) > 12) dock = x < 10 ? -1 : x + width > workspaceRoot.width - 10 ? 1 : 0;
        if (dock || Date.now() - lastMove > 80) return;
        // Coast under constant deceleration. Bound the impulse of short, fast flicks.
        const speed = Math.hypot(velocity.x, velocity.y);
        const distance = Math.hypot(dx, dy);
        if (speed < 500 || distance < 24 || !workspaceRoot.motion) return;
        const launch = Math.min((speed - 500) * 0.65, 3000);
        const travelPx = Math.min(launch * launch / (2 * 8500), distance * 1.25);
        if (travelPx < 2) return;
        glideX.to = Math.max(0, Math.min(workspaceRoot.width - width, x + travelPx * velocity.x / speed));
        glideY.to = Math.max(0, Math.min(workspaceRoot.room - height, y + travelPx * velocity.y / speed));
        glideX.duration = glideY.duration = Math.round(1000 * Math.sqrt(2 * travelPx / 8500));
        coast.restart();
      }
      Rectangle {
        anchors.fill: parent
        color: Theme.paper
        radius: Theme.consoleStyle || card.full ? 0 : 12
        border.width: 2
        border.color: card.activeFocus ? Theme.accent : Theme.muted
        MouseArea { anchors.fill: parent; acceptedButtons: Qt.AllButtons; onWheel: event => event.accepted = true }
      }
      FocusTap {
        anchors.fill: parent
        followMouse: workspaceRoot.followMouse
        onTouched: (moving, at) => {
          if (!moving) { card.stopMotion(); workspaceRoot.raise(card); return; }
          if (card.activeFocus || workspaceRoot.cardAt(at) !== card || card.minimized) return;
          // Hand off shortcuts without raising a window over the one under the pointer.
          const before = workspaceRoot.history?.place;
          workspaceRoot.current = card;
          card.focusKeys();
          workspaceRoot.history?.followFocus(before);
          Qt.callLater(workspaceRoot.revealCurrent);
        }
      }
      Item {
        id: catcher
        focus: true
        Keys.onReleased: event => { if (event.key === Qt.Key_Space && !event.isAutoRepeat) workspaceRoot.endPeek(); }
        Keys.onPressed: event => {
          const ev = workspaceRoot.shell.keyEv(event);
          if (!workspaceRoot.commandPending && card.page?.handleKey(ev)) event.accepted = true;
          else workspaceRoot.unhandled(event);
        }
      }
      Loader {
        id: bodyLoader
        y: 2
        anchors.horizontalCenter: parent.horizontalCenter
        width: parent.width - 4
        height: Math.max(0, parent.height - y - 3)
        active: workspaceRoot.active && (card.visible || card.warm)
        sourceComponent: card.isMedia ? mediaBody : taskBody
        onLoaded: {
          if (!card.isMedia && item) {
            if (card.savedView !== "") item.view = card.savedView;
            if (card.savedTrail !== "") item.trail = card.savedTrail;
            card.previousFold = card.savedFolded;
            if (card.savedFolded || card.compact) item.folded = true;
          }
        }
      }
      Component {
        id: taskBody
        TaskDetail {
          id: taskPage
          sheet: card
          backLabel: ""
          home: card.savedView !== "" ? card.savedView : (card.source === "desk" ? "task" : "dialog")
          keyboardFocused: catcher.activeFocus
          threads: workspaceRoot.shell
          attach: threads.replyAttach
          keeper: threads.replyDrafts ?? null
          readonly property bool sheetLive: workspaceRoot.active && card.visible
          property var lastDispatch: null
          property var lastRoster: []
          property var lastDetail: null
          dispatch: sheetLive ? (threads.agentsBoard?.dispatch ?? null) : lastDispatch
          roster: sheetLive ? (threads.clankerCards ?? threads.agentsView?.roster ?? []) : lastRoster
          user: threads.agentsBoard?.user ?? ""
          today: threads.agendaBoard?.today ?? ""
          detail: sheetLive ? Board.taskPage(workspaceRoot.tasks, card.key, threads.pendingEdits, user, today, Date.now(), threads.agentsBoard?.workers ?? []) : lastDetail
          onDispatchChanged: if (sheetLive) lastDispatch = taskPage.dispatch
          onRosterChanged: if (sheetLive) lastRoster = taskPage.roster
          onDetailChanged: if (sheetLive) lastDetail = taskPage.detail
          Component.onCompleted: if (sheetLive) { lastDispatch = taskPage.dispatch; lastRoster = taskPage.roster; lastDetail = taskPage.detail; }
          heading: threads.headings[taskPage.detail?.key ?? card.key] ?? null
          readonly property bool noticed: workspaceRoot.notice.key === card.key || workspaceRoot.notice.key === taskPage.detail?.key
          undo: noticed ? workspaceRoot.notice.undo ?? null : null
          notice: noticed ? workspaceRoot.notice.text ?? "" : ""
          hasNext: card.nextTask !== null
          onFlip: delta => card.flip(delta)
          // The next review or question in needs you opens over this one, which goes to the taskbar, kept for its undo.
          onNextNeed: {
            const next = Board.nextNeed(threads.agentsView, taskPage.detail?.key ?? card.key);
            if (next === "") return;
            const opened = workspaceRoot.open(next, card.source);
            if (opened && opened !== card) workspaceRoot.minimize(card);
          }
          onBack: card.dismissed()
          // The terminal a sheet's own link opens fills the window, so the sheets over it make way.
          onOpen: link => { threads.openLink(link, true, card.column); if (threads.embeddedTerminal && link.startsWith("herdr:")) workspaceRoot.makeWay(); }
          onCopyText: text => workspaceRoot.copyText(text)
          onRestoreFocus: card.focusKeys()
          onEdit: change => workspaceRoot.edited(threads.editTask(taskPage.detail?.key ?? card.key, change))
          onEditTask: (key, change) => workspaceRoot.edited(threads.editTask(key, change))
          onWantHeading: key => threads.fetchHeading(key)
        }
      }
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
      Repeater {
        model: ["north", "south", "west", "east", "northwest", "northeast", "southwest", "southeast"]
        delegate: MouseArea {
          required property string modelData
          objectName: "resize-" + modelData
          preventStealing: true
          readonly property bool north: modelData.startsWith("north")
          readonly property bool south: modelData.startsWith("south")
          readonly property bool west: modelData.endsWith("west")
          readonly property bool east: modelData.endsWith("east")
          readonly property bool corner: (north || south) && (west || east)
          visible: card.floating || (!card.full && (card.frame.dock < 0 ? modelData === "east" : modelData === "west"))
          // The top corners stop short of the project and the arrow at the header's ends.
          readonly property int reach: north ? 12 : 18
          width: corner ? reach : west || east ? 6 : parent.width
          height: corner ? reach : north || south ? 6 : parent.height
          x: east ? parent.width - width : 0
          y: south ? parent.height - height : 0
          cursorShape: corner ? (north === west ? Qt.SizeFDiagCursor : Qt.SizeBDiagCursor)
                              : north || south ? Qt.SizeVerCursor : Qt.SizeHorCursor
          property point origin
          property rect initial
          onPressed: mouse => {
            coast.stop();
            card.detachColumn();
            origin = mapToItem(workspaceRoot, mouse.x, mouse.y);
            // The span, without the gutter a docked sheet also covers.
            initial = Qt.rect(card.x, card.y, card.frame.dock && !card.full ? Math.min(card.frame.span, card.maxSpan) : card.width, card.height);
            // Pin the visible origin even when layout has clamped a stored position.
            if (card.floating && east) card.posX = initial.x;
            if (card.floating && south) card.posY = initial.y;
          }
          onPositionChanged: mouse => {
            if (!pressed) return;
            const p = mapToItem(workspaceRoot, mouse.x, mouse.y);
            const dx = p.x - origin.x, dy = p.y - origin.y;
            if (west) {
              const right = initial.x + initial.width;
              card.span = Math.min(card.maxSpan, right, Math.max(Board.MIN_SIDE, initial.width - dx));
              if (!card.dock) card.posX = right - card.span;
            } else if (east) card.span = Math.min(card.maxSpan, workspaceRoot.width - initial.x, Math.max(Board.MIN_SIDE, initial.width + dx));
            if (north) {
              card.posY = Math.max(0, Math.min(initial.y + initial.height - 420, initial.y + dy));
              card.tall = initial.y + initial.height - card.posY;
            } else if (south) card.tall = Math.max(420, Math.min(workspaceRoot.room - initial.y, initial.height + dy));
          }
        }
      }
    }
  }

  // Where a sheet's header just was, for as long as a second click may belong to the first: a double click on the bar or ×
  // poked June behind it (Jon, 2026-12-31).
  MouseArea {
    id: shield
    objectName: "sheetShield"
    visible: guard.running
    z: workspaceRoot.serial + 1
    acceptedButtons: Qt.AllButtons
    // LEAVE takes sheet C away. A sheet brought up after that ends it (raise).
    function over(c, leave) {
      const at = c.mapToItem(parent, 0, 0);
      x = at.x; y = at.y; width = c.width; height = 40;
      leave(c);
      guard.restart();
    }
    function away() { guard.stop(); }
    onPressed: guard.restart()
    onWheel: event => event.accepted = true
    Timer { id: guard; interval: Qt.styleHints.mouseDoubleClickInterval }
  }
  // Retain delegates across moves so the pointer grab and displacement animations survive.
  ListModel { id: chips }
  MouseArea {
    anchors.fill: parent
    visible: workspaceRoot.overview
    z: workspaceRoot.serial + 1
    onClicked: workspaceRoot.overview = false
  }
  Rectangle {
    visible: height > 0
    Behavior on height { enabled: workspaceRoot.motion && workspaceRoot.pulled < 0; NumberAnimation { duration: 145; easing.type: Easing.OutCubic } }
    anchors.right: parent.right
    width: workspaceRoot.overview ? Math.min(parent.width, 620) : parent.width
    clip: true
    height: workspaceRoot.overview ? Math.min(workspaceRoot.height, chips.count * 44 + 10) : Math.max(0, workspaceRoot.taskbarHeight - 20)
    z: workspaceRoot.serial + 1
    color: Theme.paper
    bottomLeftRadius: workspaceRoot.overview ? 12 : 0
    MouseArea { anchors.fill: parent }
    ListView {
      id: list
      anchors.fill: parent
      anchors.leftMargin: 16; anchors.rightMargin: 16 + overviewButton.width + spacing
      anchors.topMargin: 8; anchors.bottomMargin: 8
      displaced: Transition { enabled: workspaceRoot.motion; NumberAnimation { properties: "x,y"; duration: 110; easing.type: Easing.OutCubic } }
      removeDisplaced: Transition {
        enabled: workspaceRoot.motion
        SequentialAnimation {
          PauseAnimation { duration: 55 }
          NumberAnimation { properties: "x,y"; duration: 115; easing.type: Easing.OutCubic }
        }
      }
      orientation: workspaceRoot.overview ? ListView.Vertical : ListView.Horizontal
      clip: true; spacing: 6
      objectName: "taskbar"
      model: chips
      readonly property bool vertical: orientation === ListView.Vertical
      onVerticalChanged: {
        positionViewAtBeginning()
        if (workspaceRoot.motion) unveil.restart()
      }
      NumberAnimation { id: unveil; target: list; property: "opacity"; from: 0.35; to: 1; duration: 145 }
      add: Transition {
        enabled: workspaceRoot.motion
        NumberAnimation { properties: "scale,opacity"; from: 0; to: 1; duration: 120; easing.type: Easing.OutCubic }
      }
      remove: Transition {
        enabled: workspaceRoot.motion
        NumberAnimation { property: "scale"; to: 0; duration: 105; easing.type: Easing.InQuad }
        NumberAnimation { property: "opacity"; to: 0; duration: 95 }
      }
      delegate: Rectangle {
        id: chip
        required property var ticket
        required property int index
        width: list.vertical ? list.width : Math.min(240, Math.max(164, (list.width + list.spacing) / Math.max(1, list.count) - list.spacing))
        readonly property bool selected: workspaceRoot.current === ticket && !workspaceRoot.hidden
        readonly property bool keyed: selected && workspaceRoot.hasKeys
        readonly property bool isMedia: ticket?.isMedia ?? false
        readonly property string title: ticket?.taskTitle ?? ""
        // Tabs of the same title (a calendar entry's days) tell themselves apart by the day (Jon, 2026-12-15).
        readonly property string day: {
          if (isMedia || title === "" || workspaceRoot.listed.filter(c => !c.isMedia && c.taskTitle === title).length < 2) return "";
          const label = ticket?.taskDayLabel ?? "";
          return label.split(" · ")[0].replace(/ \d{1,2}:\d{2}(–\d{1,2}:\d{2})?$/, "");
        }
        property bool held: false
        property real grab
        property real pointer
        readonly property real offset: pointer - grab + (list.vertical ? list.contentY - y : list.contentX - x)
        z: held ? 5 : 1
        transform: Translate {
          x: chip.held && !list.vertical ? chip.offset : 0
          y: chip.held && list.vertical ? chip.offset : 0
          Behavior on x { enabled: !chip.held && workspaceRoot.motion; NumberAnimation { duration: 95; easing.type: Easing.OutCubic } }
          Behavior on y { enabled: !chip.held && workspaceRoot.motion; NumberAnimation { duration: 95; easing.type: Easing.OutCubic } }
        }
        function place() {
          if (index < 0) return
          const step = (list.vertical ? height : width) + list.spacing
          const start = list.vertical ? list.contentY - list.originY : list.contentX - list.originX
          const target = Math.max(0, Math.min(list.count - 1, Math.round((start + pointer - grab) / step)))
          if (index !== target) workspaceRoot.reorder(ticket, workspaceRoot.listed[target])
        }
        Timer {
          interval: 16; repeat: true; running: chip.held
          onTriggered: {
            const end = list.vertical ? list.height : list.width
            const delta = chip.pointer < 22 ? -9 : chip.pointer > end - 22 ? 9 : 0
            if (!delta) return
            if (list.vertical) list.contentY = list.originY + Math.max(0, Math.min(list.contentHeight - end, list.contentY - list.originY + delta))
            else list.contentX = list.originX + Math.max(0, Math.min(list.contentWidth - end, list.contentX - list.originX + delta))
            chip.place()
          }
        }
        height: 38; radius: 8
        color: held ? Qt.tint(Theme.surface, Qt.alpha(Theme.accent, 0.28))
                    : keyed ? Qt.tint(Theme.paper, Qt.alpha(Theme.accent, 0.12))
                    : hit.containsMouse ? Qt.tint(Theme.surface, Theme.rule) : Theme.surface
        Behavior on color { enabled: workspaceRoot.motion; ColorAnimation { duration: 95 } }
        border.width: held || keyed ? 2 : 1
        border.color: held || keyed ? Theme.accent : Theme.rule
        StateKey { visible: !chip.isMedia; x: 7; anchors.verticalCenter: parent.verticalCenter; orgState: chip.ticket?.taskState ?? "" }
        Rectangle {
          visible: chip.isMedia
          x: 7; anchors.verticalCenter: parent.verticalCenter
          width: 22; height: 22; radius: 4
          color: (chip.ticket?.mediaKind ?? "") === "evidence"
            ? (chip.ticket?.page?.evidenceLook?.mine ?? "#2a6f4e")
            : "#1b1e2b"
          border.width: 1; border.color: Theme.rule
          clip: true
          Image {
            id: chipThumb
            anchors.fill: parent; anchors.margins: 1
            visible: status === Image.Ready
            fillMode: Image.PreserveAspectCrop
            asynchronous: true
            sourceSize.width: 48; sourceSize.height: 48
            source: chip.isMedia ? (chip.ticket?.mediaThumb ?? "") : ""
          }
          Text {
            visible: chipThumb.status !== Image.Ready
            anchors.centerIn: parent
            color: (chip.ticket?.mediaKind ?? "") === "evidence"
              ? (chip.ticket?.page?.evidenceLook?.mineInk ?? "#ffffff")
              : "#e4e8f2"
            font.pixelSize: 11; font.bold: true
            text: {
              const k = chip.ticket?.mediaKind ?? "";
              if (k === "evidence") {
                const s = chip.ticket?.page?.evidenceSource ?? "";
                return s === "email" ? "✉" : s === "calendar" ? "◫" : s === "slack" ? "#" : "◈";
              }
              return k === "pdf" ? "P" : k === "video" ? "▶" : k === "audio" ? "♪" : k === "text" || k === "html" ? "≡" : "▣";
            }
          }
        }
        Text {
          anchors.fill: parent; anchors.leftMargin: 36; anchors.rightMargin: 38
          verticalAlignment: Text.AlignVCenter; elide: chip.isMedia || chip.day !== "" ? Text.ElideMiddle : Text.ElideRight; color: Theme.surfaceInk
          textFormat: Text.PlainText
          text: chip.title + (chip.day !== "" ? " · " + chip.day : "")
        }
        MouseArea {
          id: hit
          anchors.fill: parent
          acceptedButtons: Qt.LeftButton | Qt.MiddleButton
          hoverEnabled: true
          cursorShape: chip.held ? Qt.ClosedHandCursor : Qt.PointingHandCursor
          preventStealing: true
          onWheel: event => {
            if (list.vertical) { event.accepted = false; return; }
            list.contentX = list.originX + Math.max(0, Math.min(list.contentWidth - list.width, list.contentX - list.originX - (event.angleDelta.y || event.angleDelta.x)));
          }
          onPressed: mouse => chip.grab = list.vertical ? mouse.y : mouse.x
          onPositionChanged: mouse => {
            if (!(pressedButtons & Qt.LeftButton)) return
            const p = mapToItem(list, mouse.x, mouse.y)
            chip.pointer = list.vertical ? p.y : p.x
            if (!chip.held && Math.abs(chip.offset) < 6) return
            chip.held = true
            chip.place()
          }
          onCanceled: chip.held = false
          onReleased: mouse => {
            if (chip.held) { chip.held = false; return }
            if (!containsMouse) return
            if (mouse.button === Qt.MiddleButton) workspaceRoot.dismiss(chip.ticket)
            else if (chip.selected && !list.vertical) workspaceRoot.minimize(chip.ticket)
            else workspaceRoot.raise(chip.ticket)
          }
        }
        TaskTool { anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter; label: "Dismiss"; symbol: "×"; onClicked: workspaceRoot.dismiss(chip.ticket) }
      }
    }
    // The row fades out at an edge where more tabs are scrolled past it.
    Rectangle {
      visible: !list.vertical && list.contentX - list.originX > 1
      x: list.x; y: list.y; width: 28; height: list.height
      gradient: Gradient { orientation: Gradient.Horizontal; GradientStop { position: 0; color: Theme.paper } GradientStop { position: 1; color: Qt.alpha(Theme.paper, 0) } }
    }
    Rectangle {
      visible: !list.vertical && list.contentX - list.originX < list.contentWidth - list.width - 1
      x: list.x + list.width - width; y: list.y; width: 28; height: list.height
      gradient: Gradient { orientation: Gradient.Horizontal; GradientStop { position: 0; color: Qt.alpha(Theme.paper, 0) } GradientStop { position: 1; color: Theme.paper } }
    }
    TaskTool {
      id: overviewButton
      anchors.right: parent.right; anchors.rightMargin: 16; anchors.top: parent.top; anchors.topMargin: 8
      width: 52; height: 38
      symbol: "≡ " + workspaceRoot.listed.length
      label: workspaceRoot.overview ? "Collapse tasks" : "All open tasks"
      onClicked: workspaceRoot.overview = !workspaceRoot.overview
    }
  }
}
