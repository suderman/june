// The desktop's read cache (readcache.mjs) for one pairing, kept on disk by cache.sh: what the strip and boards last
// read, for reading offline. `key` names the pairing (a digest of the daemon's address and this device's token); a new
// key loads that pairing's cache and removes every other. Writes wait a moment, so a streaming reply costs one write
// per pause, not one per change.
//
// The shell keeps the boards while `boards`: linked to a daemon that lists `hidden` and `unauthorized`; and the
// conversation (chat, days) only while `live` as well: after this link's first view reset has reconciled the hidden
// revision. `epoch` moves with every link and every hidden change; a reply to a request asked under an older epoch is
// not kept. Only wipe(), for the daemon's unauthorized frame, deletes the cache.
//
// One cache.sh runs at a time, in this order of what waits: a drop (wipe), a load, a write (pump). What is kept while a
// load runs is not lost to it: the disk's record is reconciled with the hidden revision this link told, and then what
// was kept meanwhile goes over it (readcache.mjs merge) and is written.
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
  // What waits to run: a load, and a drop of this pairing's file (its key, "" for none).
  property bool reload: false
  property string dropKey: ""
  // A load from its start until both its exit and its output are in.
  property bool loading: false
  // Each process from the moment it is asked for until its exit: one only says it runs once it has started.
  property bool writing: false
  property bool dropping: false
  readonly property bool busy: loading || writing || dropping || loader.running || writer.running || dropper.running
  // Loaded, with nothing waiting or running: for tests.
  readonly property bool settled: loaded && !wanted && !reload && dropKey === "" && !saving.running && !busy
  signal ready()

  function now() { return Date.now(); }

  onKeyChanged: load()
  Component.onCompleted: load()
  // A new pairing (or the first): nothing read for another is kept in memory, and its own file loads next.
  function load() {
    loaded = false;
    record = Cache.empty();
    chatView = null;
    wanted = false;
    saving.stop();
    reload = true;
    pump();
  }

  function pump() {
    if (busy) return;
    if (dropKey !== "") {
      dropper.command = ["bash", script, "drop", dropKey];
      dropKey = "";
      dropping = true;
      dropper.running = true;
      return;
    }
    if (reload) {
      reload = false;
      if (key === "") { loadedKey = ""; loaded = true; ready(); pump(); return; }
      loading = true;
      loader.output = "";
      loadSteps = 0;
      loadEpoch = wipes;
      loader.command = ["bash", script, "load", key];
      loader.running = true;
      return;
    }
    if (wanted && loaded && !saving.running) startWrite();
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
    let disk = loadEpoch === wipes ? Cache.parse(loader.output, now()) : Cache.empty();
    loader.output = "";
    // A newer load is asked for (another pairing): this one's is of no use.
    if (reload) { loading = false; pump(); return; }
    let moved = false;
    if (told !== null) {
      const out = Cache.reconcile(disk, told);
      if (out !== null) { disk = out; moved = true; }
    }
    // What was kept while loading (in `record` and `chatView`) is newer than the disk's.
    const fresh = Cache.hasReads(record) || chatView !== null;
    record = Cache.merge(disk, record);
    loading = false;
    loadedKey = key;
    loaded = true;
    if (moved || fresh) wanted = true;
    ready();
    pump();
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

  // Kept in memory even while loading (merged over the disk's then); written once loaded.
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

  function saveSoon(atOnce) {
    if (!loaded || key === "" || loadedKey !== key) return;
    wanted = true;
    if (atOnce) { saving.stop(); pump(); }
    else if (!saving.running) saving.restart();
  }
  Timer { id: saving; interval: cache.delay; onTriggered: cache.pump() }
  function startWrite() {
    writing = true;
    wanted = false;
    // A chat kept while live stays good after the link drops: a new pairing (load), a moved hidden revision
    // (reconcile) and a refusal (wipe) each clear it first.
    if (chatView !== null) {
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
      cache.writing = false;
      cache.pump();
    }
  }

  // The daemon refused this device (its unauthorized frame), or no longer lists what keeping a cache safely needs:
  // nothing read is kept for this pairing. Unsent messages are the outbox's, and stay. Wipes may overlap: each asks
  // for the drop again, and it runs after whatever runs now.
  function wipe() {
    record = Cache.empty();
    chatView = null;
    // Nothing this link told outlives the refusal: a load that ends after it writes nothing back.
    told = null;
    wanted = false;
    saving.stop();
    epoch += 1;
    wipes += 1;
    if (key !== "") dropKey = key;
    pump();
  }
  Process {
    id: dropper
    onExited: (code, status) => {
      if (code !== 0) console.warn("cache.sh drop failed (" + code + ")");
      cache.dropping = false;
      cache.pump();
    }
  }
}
