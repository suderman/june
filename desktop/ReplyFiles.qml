import QtQuick
import Quickshell.Io
import "attach.mjs" as Attach
import "draft.mjs" as Draft

QtObject {
  id: replyFiles
  required property var shell
  property var byKey: ({})
  // The task whose files are being read, and why the last ones were not attached ({ key, text }).
  property string reading: ""
  property var note: ({ key: "", text: "" })
  function set(key, files) { const m = Object.assign({}, byKey); if (files.length > 0) m[key] = files; else delete m[key]; byKey = m; }
  function read(key, paths) {
    if (paths.length === 0) return;
    if (replyReader.running) { shell.say("still reading the last files; attach these again in a moment"); return; }
    replyReader.fallback = null; replyReader.forKey = key; reading = key;
    replyReader.command = Attach.readCommand(shell.attachScript, paths);
    replyReader.running = true;
  }
  function paste(key, fallback) {
    if (replyReader.running) { fallback(); return; }
    replyReader.fallback = fallback; replyReader.forKey = key; reading = key;
    replyReader.command = Attach.pasteCommand(shell.attachScript);
    replyReader.running = true;
  }
  /** KEY's files go to TO, ahead of any it has there, as the task moves between June and a window of its own. */
  function give(key, to) {
    const files = byKey[key] ?? [];
    if (files.length === 0) return;
    to.set(key, files.concat(to.byKey[key] ?? []));
    set(key, []);
  }
  function remove(key, index) { set(key, (byKey[key] ?? []).filter((_, i) => i !== index)); }
  function got(key, text) {
    const read = Attach.parse(text);
    if (read.items.length === 0 && read.refused.length === 0) return;
    replyReader.fallback = null;
    const admitted = Attach.admitReply(byKey[key] ?? [], Draft.keyed(read.items));
    set(key, admitted.outbox);
    const refused = read.refused.concat(admitted.refused);
    note = { key: key, text: refused.length > 0 ? "not attached: " + refused.join("; ") : "" };
  }
  property Process reader: Process {
    id: replyReader
    property var fallback: null
    property string forKey: ""
    stdout: StdioCollector { onStreamFinished: replyFiles.got(replyReader.forKey, text) }
    // Exit 1 from a paste: the clipboard holds words, so they go into the reply as words.
    onExited: (code, status) => { if (code !== 0 && replyReader.fallback) replyReader.fallback(); replyReader.fallback = null; replyFiles.reading = ""; }
  }
}
