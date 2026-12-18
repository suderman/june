// The task sheets' unsent replies on disk, one text per task key, so words typed to a clanker or into a task's note
// outlast a desktop restart as the compose bar's draft does (DraftKeeper.qml). Written privately by draft.sh
// (replies-save, replies-load) a moment after typing stops; never sent by itself. Until the saved replies load, nothing is
// written, and what was typed meanwhile wins over what was saved for the same task. Only the words are kept: a reply's
// files are not.
import QtQuick
import Quickshell.Io
import "draft.mjs" as Draft

Item {
  id: keeper

  property string script: decodeURIComponent(String(Qt.resolvedUrl("draft.sh")).replace(/^file:\/\//, ""))
  property int delay: 500
  property var texts: ({})
  property bool loaded: false
  // Loaded, with nothing waiting to be written or being written: for tests.
  readonly property bool settled: loaded && !saving.running && !writer.running && !again

  function get(key) { return texts[key] ?? ""; }
  function set(key, text) {
    if (!key || (texts[key] ?? "") === text) return;
    const t = Object.assign({}, texts);
    if (text === "") delete t[key]; else t[key] = text;
    texts = t;
    if (loaded) saving.restart();
  }
  // KEY's words now go under NEW, as when an edit gives a task an ID (board.mjs movedTask).
  function move(key, next) {
    if (!key || !next || key === next || (texts[key] ?? "") === "") return;
    const t = Object.assign({}, texts);
    t[next] = t[next] ? t[key] + "\n\n" + t[next] : t[key];
    delete t[key];
    texts = t;
    if (loaded) saving.restart();
  }

  Timer { id: saving; interval: keeper.delay; onTriggered: keeper.write() }
  property bool again: false
  property string input: ""
  function write() {
    if (writer.running) { again = true; return; }
    again = false;
    input = Draft.repliesIndex(texts);
    writer.stdinEnabled = true;
    writer.running = true;
  }
  Process {
    id: writer
    command: Draft.repliesSaveCommand(keeper.script)
    onStarted: { write(keeper.input); stdinEnabled = false; keeper.input = ""; }
    onExited: (code, status) => {
      if (code !== 0) console.warn("draft.sh replies-save failed (" + code + "): the sheets' replies are not saved on disk");
      if (keeper.again) keeper.write();
    }
  }

  // Quickshell may report the exit before the output: the replies load once both are in.
  property string loadedText: ""
  property int loadSteps: 0
  function loadStep() {
    loadSteps += 1;
    if (loadSteps < 2) return;
    const saved = Draft.parseReplies(loadedText);
    loadedText = "";
    texts = Object.assign(saved, texts);
    loaded = true;
    if (Object.keys(texts).length > 0) saving.restart();
  }
  Process {
    id: loader
    command: Draft.repliesLoadCommand(keeper.script)
    running: true
    stdout: StdioCollector { onStreamFinished: { keeper.loadedText = text; keeper.loadStep(); } }
    onExited: (code, status) => {
      if (code !== 0) console.warn("draft.sh replies-load failed (" + code + ")");
      keeper.loadStep();
    }
  }
}
