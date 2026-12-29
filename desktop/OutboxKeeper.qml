// The desktop's outbox (outbox.mjs) kept on disk by outbox.sh and delivered over the live link, as the phone's
// SendQueue.kt and Delivery.kt do it. Only `keep` (an explicit Send) adds an entry; its callback says when the entry and
// its attachments are on disk, and only then may the caller clear the draft. Delivery starts on each hello: the oldest
// waiting entry is marked sending on disk first, then goes with its stable id; one is in flight at a time, failed ones
// are passed over, and a dropped link or no answer leaves it to go again under the same id. The daemon's `unauthorized`
// frame pauses delivery (`refused`) and loses nothing; the next hello resumes it.
//
// One outbox.sh runs at a time, each a short step under its own lock; the network never waits on the disk except for an
// attempt's own "sending" mark, and the disk never waits on the network.
import QtQuick
import Quickshell.Io
import "outbox.mjs" as Outbox

Item {
  id: keeper

  property string script: decodeURIComponent(String(Qt.resolvedUrl("outbox.sh")).replace(/^file:\/\//, ""))
  // The live link: whether it is up, and how to put a frame on it (Connection.send), false when it cannot.
  property bool linked: false
  property var send: request => false
  // How long an attempt waits for its answer before it counts as out of reach, and how long before trying again then.
  property int answerMs: 30000
  property int retryMs: 30000
  property int maxFrame: Outbox.MAX_FRAME

  property var entries: []
  property bool refused: false
  property bool loaded: false
  // A list a newer client wrote: nothing here overwrites it, and nothing new is kept until that client is back.
  property bool newer: false
  property string zone: ""
  // The features of the daemon this link said hello to; null until a hello on this link.
  property var features: null
  // The ids this process has on their way or held back for Edit: next() passes them over.
  property var flying: []
  property string flight: ""
  // Loaded, with nothing waiting to be written: for tests.
  readonly property bool settled: loaded && jobs.length === 0 && job === null && !writer.running
  readonly property int waiting: Outbox.waitingCount(entries)
  signal delivered(string id)

  // Disk steps, one at a time: { put: [id, key, data] } or { save: true, done }, an add's puts and save together.
  property var jobs: []
  property var job: null

  function now() { return Date.now(); }

  // An explicit Send: Jon's words and attachments as a new entry, its id returned. done(true) once it is on disk,
  // done(false) when the write failed (the caller keeps the draft). "" when it is refused at once, and then done is
  // never called, so the caller handles that refusal once.
  // KIND is "capture" for a TODO from the desk's field, sent behind a busy June, with WHERE saying what the desk showed.
  function keep(text, attachments, followUp, done, kind, where, voice) {
    if (!loaded || newer) return "";
    const e = Outbox.entry(Outbox.newId(), text, attachments, followUp ? "followUp" : "steer", now(), zone, kind ?? "chat", where ?? "", voice === true);
    if (Outbox.add(entries, e) === null) return "";
    const steps = e.files.map(f => ({ put: [e.id, f.key, f.data] }));
    steps.push({ save: true, adding: e, done: done });
    jobs = jobs.concat(steps);
    run();
    return e.id;
  }

  function save(done) {
    // Before the list loads, a write would replace it with what little is in memory; the load writes what changed.
    if (newer || !loaded) { if (done) done(false); return; }
    jobs = jobs.concat([{ save: true, done: done ?? null }]);
    run();
  }

  function run() {
    // `job` marks the step from its start to its exit: the process says it runs only once it has started.
    if (job !== null || writer.running || jobs.length === 0) return;
    const j = jobs[0];
    jobs = jobs.slice(1);
    job = j;
    if (j.put) {
      writer.command = ["bash", script, "put", j.put[0], j.put[1]];
      writer.input = j.put[2];
    } else {
      const list = j.adding ? entries.concat([j.adding]) : entries;
      writer.command = ["bash", script, "save"].concat(Outbox.folders(list));
      writer.input = Outbox.index(list, refused);
    }
    writer.stdinEnabled = true;
    writer.running = true;
  }

  Process {
    id: writer
    property string input: ""
    onStarted: { write(input); stdinEnabled = false; input = ""; }
    onExited: (code, status) => {
      const j = keeper.job;
      keeper.job = null;
      if (code !== 0) {
        console.warn("outbox.sh failed (" + code + ")");
        // An add whose bytes or list failed is not kept: its remaining steps go, and the caller keeps the draft.
        if (j && j.put) {
          const id = j.put[0];
          const rest = keeper.jobs.filter(x => !(x.put && x.put[0] === id));
          const add = rest.find(x => x.adding && x.adding.id === id);
          keeper.jobs = rest.filter(x => x !== add);
          if (add && add.done) add.done(false);
        } else if (j && j.done) j.done(false);
        keeper.run();
        return;
      }
      if (j && j.adding) keeper.entries = keeper.entries.concat([j.adding]);
      if (j && j.done) j.done(true);
      keeper.run();
      if (j && j.adding) keeper.flush();
    }
  }

  Process {
    id: loader
    command: ["bash", keeper.script, "load"]
    running: true
    stdout: StdioCollector {
      onStreamFinished: {
        const saved = Outbox.parse(text);
        keeper.zone = saved.zone;
        keeper.newer = saved.newer;
        if (saved.newer) console.warn("june desktop: the outbox was written by a newer June; it waits for that client");
        keeper.entries = saved.list;
        // The link may have spoken first: an unauthorized frame refuses, and a hello since has said this device is paired.
        const early = keeper.refused;
        keeper.refused = early || (saved.refused && keeper.features === null);
        keeper.loaded = true;
        if (saved.refused !== keeper.refused) keeper.save();
        // A view that came before the list loaded may already show some of these.
        if (keeper.seenItems !== null) keeper.fold(keeper.seenItems);
        keeper.tidy();
        keeper.flush();
      }
    }
    onExited: (code, status) => { if (code !== 0) console.warn("outbox.sh load failed (" + code + ")"); }
  }

  function tidy() {
    const out = Outbox.tidy(entries, now());
    if (out === null) return;
    entries = out;
    save();
  }
  Timer { interval: 3600000; running: keeper.loaded; repeat: true; onTriggered: keeper.tidy() }

  // Sends what waits while the link is up and has said hello: the oldest entry, marked sending on disk before it goes.
  function flush() {
    if (!loaded || newer || refused || !linked || features === null || flight !== "") return;
    const picked = Outbox.next(entries, flying, refused);
    if (picked === null) return;
    entries = picked.list;
    flight = picked.entry.id;
    flying = flying.concat([flight]);
    const id = flight;
    save(ok => {
      if (keeper.flight !== id) return;
      if (!ok) { keeper.settle(id, { type: "unreachable", reason: "not kept on disk" }); return; }
      // The conversation may have shown it meanwhile (a lost answer from an earlier run): June has it, nothing goes.
      const e = keeper.entryOf(id);
      if (e === null || e.state !== Outbox.SENDING) { keeper.settle(id, { type: "unreachable", reason: "" }); keeper.flush(); return; }
      const encoded = Outbox.encode(Outbox.frame(e, keeper.features ?? [], keeper.now()), keeper.maxFrame);
      if (encoded.failed) { keeper.settle(id, { type: "failed", reason: encoded.failed }); keeper.flush(); return; }
      if (!keeper.linked || !keeper.send(JSON.parse(encoded.text))) { keeper.settle(id, { type: "unreachable", reason: "not connected" }); return; }
      answerTimer.restart();
    });
  }

  function entryOf(id) { return entries.find(e => e.id === id) ?? null; }

  function settle(id, outcome) {
    answerTimer.stop();
    if (flight === id) flight = "";
    flying = flying.filter(x => x !== id);
    entries = Outbox.settle(entries, id, outcome, now());
    if (outcome.type === "refused") refused = true;
    save();
    if (outcome.type === "accepted") delivered(id);
  }

  Timer {
    id: answerTimer
    interval: keeper.answerMs
    onTriggered: { if (keeper.flight !== "") { keeper.settle(keeper.flight, { type: "unreachable", reason: "no answer" }); later.restart(); } }
  }
  Timer { id: later; interval: keeper.retryMs; onTriggered: keeper.flush() }

  // Every frame on the live link. A hello resumes a refused pairing and starts delivery; an answer for the attempt in
  // flight ends it; the daemon's unauthorized frame pauses delivery whether or not anything is in flight.
  function receive(reply) {
    if (!reply || typeof reply !== "object") return;
    if (reply.type === "hello") {
      features = Outbox.featuresOf(reply);
      if (refused) { refused = false; save(); }
      flush();
      return;
    }
    if (reply.type === "error" && reply.code === "unauthorized") {
      if (flight !== "") settle(flight, { type: "refused", reason: String(reply.message ?? "not paired") });
      else if (!refused) { refused = true; save(); }
      return;
    }
    if (flight === "") return;
    const outcome = Outbox.answer(reply, flight);
    if (outcome === null) return;
    settle(flight, outcome);
    flush();
  }

  // The conversation shows these request ids: their entries are June's now. The latest view is kept for the load.
  property var seenItems: null
  function fold(items) {
    seenItems = items;
    if (!loaded) return;
    const out = Outbox.folded(entries, Outbox.refsOf(items), now());
    if (out === null) return;
    entries = out;
    save();
  }

  onLinkedChanged: {
    if (linked) return;
    features = null;
    later.stop();
    if (flight !== "") settle(flight, { type: "unreachable", reason: "the connection dropped" });
  }

  function retry(id) {
    const out = Outbox.retry(entries, id);
    if (out === null) return false;
    entries = out;
    save();
    flush();
    return true;
  }

  // A queued or failed entry, held back from delivery until take() or release(), for Edit to put into the draft first.
  function hold(id) {
    const e = entries.find(x => x.id === id && Outbox.callable(x, flying));
    if (!e) return null;
    flying = flying.concat([id]);
    return e;
  }
  function release(id) {
    if (flight === id) return;
    flying = flying.filter(x => x !== id);
    flush();
  }
  // Takes it out for good (Edit, once the draft holds it, or Delete); null for one on its way or delivered.
  function take(id) {
    if (flight === id) return null;
    flying = flying.filter(x => x !== id);
    const out = Outbox.take(entries, id, flying);
    if (out === null) return null;
    entries = out.list;
    save();
    return out.entry;
  }
}
