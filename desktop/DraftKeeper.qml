// The unsent draft on disk: the shared compose-bar words and the outbox's attachments (draft.mjs), written privately by
// draft.sh, so they outlast a desktop restart. It never sends anything. At start it loads the saved draft and hands it
// back through `restored`, joined with anything typed meanwhile; nothing is written until that load finishes, so
// starting up cannot overwrite it. A draft emptied by Send is removed at once, any other change a moment after it stops.
// One draft.sh runs at a time: each attachment's bytes once, then the index that names them.
import QtQuick
import Quickshell.Io
import "draft.mjs" as Draft

Item {
  id: keeper

  property string draft: ""
  property var outbox: []
  property string script: decodeURIComponent(String(Qt.resolvedUrl("draft.sh")).replace(/^file:\/\//, ""))
  property int delay: 500
  // Sends being kept by the outbox (OutboxKeeper.qml): until each is on disk there, the draft on disk stays as it was,
  // so a crash between Send and the outbox's write cannot lose the words.
  property int holds: 0
  onHoldsChanged: if (holds === 0) next()
  // The saved draft, joined with what was typed or attached before it loaded.
  signal restored(string text, var outbox)

  property bool loaded: false
  // Loaded, with nothing waiting to be written or being written: for tests.
  readonly property bool settled: loaded && !wanted && !saving.running && !writing && !writer.running
  // From the moment a write is asked for until its exit: the process may not say it runs until it has started.
  property bool writing: false
  // The last write failed, so the draft on disk is not what is shown: Edit (Handoff.qml) keeps the outbox entry then.
  property bool failed: false
  property bool wanted: false
  property var kept: ({})
  property string job: ""
  property string input: ""

  onDraftChanged: touched()
  onOutboxChanged: touched()
  function touched() {
    if (!loaded) return;
    wanted = true;
    if (draft === "" && outbox.length === 0) { saving.stop(); next(); }
    else saving.restart();
  }

  Timer { id: saving; interval: keeper.delay; onTriggered: keeper.next() }

  // Writes what waits at once, without the usual pause: Edit puts an outbox entry's words here before it leaves the outbox.
  function now() { if (!loaded) return; wanted = true; saving.stop(); next(); }

  function next() {
    if (writing || writer.running || !wanted || saving.running || holds > 0) return;
    // Writing before `wanted` clears below, so `settled` never reads true between the two.
    writing = true;
    failed = false;
    const pending = Draft.unkept(outbox, kept);
    if (pending) {
      job = pending.key;
      input = pending.data;
      writer.command = Draft.putCommand(script, pending.key);
    } else {
      wanted = false;
      job = "";
      input = Draft.index(draft, outbox);
      writer.command = Draft.saveCommand(script, outbox);
    }
    writer.stdinEnabled = true;
    writer.running = true;
  }

  Process {
    id: writer
    onStarted: { write(keeper.input); stdinEnabled = false; keeper.input = ""; }
    onExited: (code, status) => {
      if (code !== 0) {
        // Failed first, so nothing that waits for `settled` sees the draft as written.
        keeper.failed = true;
        console.warn("draft.sh failed (" + code + "): the draft is not saved on disk");
        // A failed attachment waits for the next change rather than retrying in a loop.
        if (keeper.job !== "") keeper.wanted = false;
        keeper.writing = false;
        // A change asked for while this write ran (Edit's now(), more typing) gets a write of its own: a passing failure
        // costs nothing, and a lasting one fails that write too, which then settles failed with nothing left waiting.
        keeper.next();
        return;
      }
      keeper.writing = false;
      if (keeper.job !== "") {
        const kept = Object.assign({}, keeper.kept);
        kept[keeper.job] = true;
        keeper.kept = kept;
      }
      keeper.next();
    }
  }

  // Quickshell may report the exit before the output: the draft loads once both are in, and only then can saving
  // start, or a save of the words typed meanwhile could remove the saved attachments' files.
  property string loadedText: ""
  property int loadSteps: 0
  function loadStep() {
    loadSteps += 1;
    if (loadSteps < 2) return;
    const saved = Draft.parse(loadedText);
    loadedText = "";
    if (saved.text !== "" || saved.items.length > 0) {
      const kept = Object.assign({}, keeper.kept);
      for (const item of saved.items) kept[item.key] = true;
      keeper.kept = kept;
      const joined = Draft.restore(saved, keeper.draft, keeper.outbox);
      keeper.restored(joined.text, joined.outbox);
    }
    // Something to write is wanted before `loaded`, so `settled` never reads true while it waits.
    if (draft !== "" || outbox.length > 0) wanted = true;
    loaded = true;
    if (wanted) touched();
  }
  Process {
    id: loader
    command: Draft.loadCommand(keeper.script)
    running: true
    stdout: StdioCollector { onStreamFinished: { keeper.loadedText = text; keeper.loadStep(); } }
    // Loaded or not (none saved, or unreadable), saving starts after this, and anything typed meanwhile is kept.
    onExited: (code, status) => {
      if (code !== 0) console.warn("draft.sh load failed (" + code + ")");
      keeper.loadStep();
    }
  }
}
