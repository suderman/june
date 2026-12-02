// The desktop's read cache (readcache.mjs) for one pairing, kept on disk by cache.sh: what the strip and boards last
// read, for reading offline. `key` names the pairing (a digest of the daemon's address and this device's token); a new
// key loads that pairing's cache and removes every other. Writes wait a moment and go one at a time, so a streaming
// reply costs one write per pause, not one per change.
//
// The shell keeps the boards while `boards`: linked to a daemon that lists `hidden` and `unauthorized`; and the
// conversation (chat, days) only while `live` as well: after this link's first view reset has reconciled the hidden
// revision. `epoch` moves with every link and every hidden change; a reply to a request asked under an older epoch is
// not kept. A reconcile told before the cache loaded is applied to it as it loads. Only wipe(), for the daemon's
// unauthorized frame, deletes the cache.
import QtQuick
import Quickshell.Io
import "readcache.mjs" as Cache

Item {
  id: cache

  property string script: decodeURIComponent(String(Qt.resolvedUrl("cache.sh")).replace(/^file:\/\//, ""))
  property string key: ""
  property bool live: false
  property bool boards: false
  // The hidden revision this link's view reset told, applied again to a cache that loads after it; null before one.
  property var told: null
  property int delay: 400
  property var record: Cache.empty()
  property bool loaded: false
  property string loadedKey: ""
  property int epoch: 0
  // The newest view to keep as the chat, read when the write goes rather than on every streaming change.
  property var chatView: null
  property bool wanted: false
  // Loaded, with nothing waiting to be written: for tests.
  readonly property bool settled: loaded && !wanted && !dropping && !saving.running && !writer.running && !dropper.running && !loader.running
  // A wipe or a new pairing's load waiting for the write in progress, so nothing lands after it.
  property bool dropping: false
  property bool reload: false
  signal ready()

  function now() { return Date.now(); }

  onKeyChanged: load()
  Component.onCompleted: load()
  function load() {
    if (writer.running || dropper.running || loader.running) { reload = true; return; }
    reload = false;
    loaded = false;
    record = Cache.empty();
    chatView = null;
    wanted = false;
    saving.stop();
    if (key === "") { loadedKey = ""; loaded = true; ready(); return; }
    loader.output = "";
    loadSteps = 0;
    loadEpoch = wipes;
    loader.command = ["bash", script, "load", key];
    loader.running = true;
  }
  // Quickshell may report the exit before the output: the cache loads once both are in.
  property int loadSteps: 0
  // A wipe while loading: what the load read is no longer this device's to show.
  property int loadEpoch: 0
  property int wipes: 0
  Process {
    id: loader
    property string output: ""
    stdout: StdioCollector { onStreamFinished: { loader.output = text; cache.loadStep(); } }
    onExited: (code, status) => {
      if (code !== 0) console.warn("cache.sh load failed (" + code + ")");
      cache.loadStep();
    }
  }
  function loadStep() {
    loadSteps += 1;
    if (loadSteps < 2) return;
    record = loadEpoch === wipes ? Cache.parse(loader.output, now()) : Cache.empty();
    loader.output = "";
    if (reload) { Qt.callLater(load); return; }
    loadedKey = key;
    loaded = true;
    const moved = told === null ? null : Cache.reconcile(record, told);
    if (moved !== null) { record = moved; saveSoon(true); }
    ready();
  }

  // A new link: nothing told yet, and replies to what an older one asked are not kept.
  function newLink() {
    told = null;
    epoch += 1;
  }

  // The daemon's hidden revision on this link's view reset. True when it moved, which dropped the chat and every day.
  function reconcile(hidden) {
    told = typeof hidden === "string" ? hidden : "";
    const out = Cache.reconcile(record, told);
    if (out === null) return false;
    record = out;
    epoch += 1;
    chatView = null;
    saveSoon(true);
    return true;
  }

  function keepChat(view) {
    if (!live) return;
    chatView = view;
    saveSoon(false);
  }
  function keep(name, value, revision) {
    if (!(name === "agenda" || name === "agents" ? boards : live)) return;
    record = Cache.keep(record, name, name === "agents" ? Cache.simpleAgents(value) : value, revision, now());
    saveSoon(false);
  }
  function keepDay(date, items) {
    if (!live) return;
    record = Cache.keepDay(record, date, items, now());
    saveSoon(false);
  }

  function saveSoon(now) {
    if (!loaded || key === "" || loadedKey !== key) return;
    wanted = true;
    if (now) { saving.stop(); write(); }
    else if (!saving.running) saving.restart();
  }
  Timer { id: saving; interval: cache.delay; onTriggered: cache.write() }
  function write() {
    if (writer.running || !wanted || dropping || dropper.running || loader.running) return;
    wanted = false;
    if (chatView !== null && live) {
      record = Cache.keep(record, "chat", { items: Cache.simpleItems(chatView.items), state: Cache.idleState(chatView.state) }, record.hidden ?? "", now());
      chatView = null;
    }
    writer.command = ["bash", script, "save", key];
    writer.input = Cache.serialize(record);
    writer.stdinEnabled = true;
    writer.running = true;
  }
  Process {
    id: writer
    property string input: ""
    onStarted: { write(input); stdinEnabled = false; input = ""; }
    onExited: (code, status) => {
      if (code !== 0) console.warn("cache.sh save failed (" + code + "): the read cache is not saved");
      if (cache.dropping) cache.drop();
      else if (cache.reload) cache.load();
      else if (cache.wanted && !saving.running) cache.write();
    }
  }

  // The daemon refused this device (its unauthorized frame), or no longer lists what keeping a cache safely needs:
  // nothing read is kept for this pairing. Unsent messages are the outbox's, and stay.
  function wipe() {
    record = Cache.empty();
    chatView = null;
    wanted = false;
    saving.stop();
    epoch += 1;
    wipes += 1;
    if (key === "") return;
    dropping = true;
    drop();
  }
  function drop() {
    if (writer.running || dropper.running) return;
    dropping = false;
    dropper.command = ["bash", script, "drop", key];
    dropper.running = true;
  }
  Process {
    id: dropper
    onExited: (code, status) => {
      if (code !== 0) console.warn("cache.sh drop failed (" + code + ")");
      if (cache.reload) cache.load();
    }
  }
}
