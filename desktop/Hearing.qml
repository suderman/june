// The desktop's microphone (src/hearing.py; Jon, 2026-12-29, as the phone's): one recorder for every compose bar, whose
// `owner` is the bar it records for. It needs ~/.local/state/june/hearing.json; without it `able` is false and no bar
// shows a microphone. The words come back as heard(owner, words, edit), and go nowhere else.
import QtQuick
import Quickshell
import Quickshell.Io

Item {
  id: ear
  // Quiet, please: June stops talking while he does (shell.qml).
  property var hush: () => {}
  property bool able: false
  property var owner: null
  // "" | "opening" | "recording" | "working"
  property string stage: ""
  property bool edit: false
  property var levels: []
  property int seconds: 0
  // What went wrong, for the bar it happened in, until the next recording or word.
  property string notice: ""
  property var noticeFor: null
  readonly property string config: (Quickshell.env("XDG_STATE_HOME") || Quickshell.env("HOME") + "/.local/state") + "/june/hearing.json"
  property string worker: ""
  signal heard(var owner, string words, bool edit)

  FileView {
    path: ear.config
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
    onLoaded: { try { ear.worker = String(JSON.parse(text()).worker ?? ""); } catch (e) { ear.worker = ""; } ear.able = ear.worker !== ""; }
    onLoadFailed: { ear.able = false; ear.worker = ""; }
  }
  function start(bar) {
    if (!able || stage !== "" || !bar) return;
    owner = bar; levels = []; seconds = 0; notice = ""; edit = false;
    stage = "opening";
    hush();
    if (child.running) child.write("start\n"); else child.running = true;
  }
  // Its words are wanted: to send, or with TOEDIT to put in the box.
  function finish(toEdit) {
    if (stage !== "recording") return;
    edit = toEdit === true; stage = "working";
    child.write("finish\n");
  }
  function cancel() {
    if (stage === "") return;
    // Words being made out can only be left behind: the worker is told to begin anew.
    if (stage === "working") child.running = false; else child.write("cancel\n");
    over("");
  }
  // The bar is gone, or hidden: nobody is there to send it.
  function leaves(bar) { if (owner === bar) cancel(); }
  function over(why) { notice = why; noticeFor = why === "" ? null : owner; owner = null; stage = ""; }

  Timer { interval: 1000; repeat: true; running: ear.stage === "recording"; onTriggered: ear.seconds += 1 }
  Process {
    id: child
    command: [ear.worker, ear.config]
    stdinEnabled: true
    onStarted: if (ear.stage === "opening") write("start\n")
    stdout: SplitParser {
      onRead: line => {
        let m; try { m = JSON.parse(line); } catch (e) { return; }
        if (m.failed !== undefined) {
          // What was said before the microphone went is kept, and offered.
          if (m.kept && ear.stage === "recording") { ear.edit = true; ear.stage = "working"; child.write("finish\n"); }
          else if (ear.stage !== "") ear.over(m.failed);
        } else if (m.ready && ear.stage === "opening") ear.stage = "recording";
        else if (m.level !== undefined && ear.stage === "recording") ear.levels = ear.levels.concat([m.level]).slice(-90);
        else if (m.words !== undefined && ear.stage === "working") {
          const bar = ear.owner, edit = ear.edit;
          ear.over(m.words === "" ? "Nothing was heard, so nothing was sent." : "");
          if (m.words !== "") ear.heard(bar, m.words, edit);
        }
      }
    }
    onExited: if (ear.stage !== "") ear.over("The microphone stopped.")
  }
}
