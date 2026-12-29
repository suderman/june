// The handoffs between the draft (DraftKeeper.qml) and the outbox (OutboxKeeper.qml), in the order that loses nothing.
// Send: the compose bar clears at once, but the draft on disk is held (`keeping`) until the outbox has the message; if
// the outbox could not keep it, the words and attachments go back into the draft, which is written at once before the
// hold lifts. Edit: the entry is held back from delivery, its words go into the draft, and only once that draft is on
// disk does the entry leave the outbox; if the draft could not be written, the draft goes back as it was and the entry
// stays. `host` is the shell: its `draft`, `outbox` and say().
import QtQuick
import "draft.mjs" as Draft

Item {
  id: handoff

  property var host: null
  property var keeper: null
  property var drafts: null
  // Sends not yet on disk in the outbox; DraftKeeper holds the draft on disk while any are.
  property int keeping: 0
  property string editing: ""
  property var before: null
  // How each Send ended: kept in the outbox, or back in the draft.
  signal kept(string words, bool ok)

  // Attachments back in the draft under new keys: the draft's own files for the old ones went when it was cleared.
  function rekeyed(items) { return items.map(a => Object.assign({}, a, { key: Draft.newKey() })); }

  // A message from a compose bar into the outbox. False when it was refused at once (the bar keeps the words).
  function send(words, attachments, followUp, voice) {
    keeping += 1;
    const id = keeper.keep(words, attachments, followUp, ok => {
      if (!ok) {
        // Back into the draft, before anything typed since, while the hold still keeps the old draft on disk.
        const back = Draft.restore({ text: words, items: handoff.rekeyed(attachments) }, handoff.host.draft, handoff.host.outbox);
        handoff.host.outbox = back.outbox;
        handoff.host.draft = back.text;
        handoff.host.say("not saved on this device; your balloon is kept");
      }
      handoff.keeping -= 1;
      if (!ok) handoff.drafts.now();
      handoff.kept(words, ok);
    }, undefined, undefined, voice);
    if (id === "") {
      keeping -= 1;
      host.say("not saved on this device; your balloon is kept");
      return false;
    }
    host.outbox = [];
    return true;
  }

  function edit(id) {
    // Before the saved draft has loaded, a rollback would drop it from the screen: Edit waits for the load.
    if (editing !== "" || !drafts.loaded) return false;
    const e = keeper.hold(id);
    if (e === null) return false;
    before = { draft: host.draft, outbox: host.outbox };
    const items = e.files.map(f => {
      const item = { key: f.key, kind: f.picture ? "picture" : "file", name: f.name, mimeType: f.mimeType, size: f.size, data: f.data };
      if (f.picture && f.sha1) item.sha1 = f.sha1;
      return item;
    });
    const back = Draft.restore({ text: e.text, items: rekeyed(items) }, host.draft, host.outbox);
    host.outbox = back.outbox;
    host.draft = back.text;
    editing = id;
    drafts.now();
    return true;
  }

  Connections {
    target: handoff.drafts
    function onSettledChanged() {
      if (!handoff.drafts.settled || handoff.editing === "") return;
      const id = handoff.editing;
      handoff.editing = "";
      if (handoff.drafts.failed) {
        // Not on disk: the entry stays in the outbox, and the draft goes back to what it was.
        const was = handoff.before;
        handoff.before = null;
        handoff.host.outbox = was.outbox;
        handoff.host.draft = was.draft;
        handoff.keeper.release(id);
        handoff.host.say("the draft could not be saved; the message stays in the outbox");
        return;
      }
      handoff.before = null;
      handoff.keeper.take(id);
    }
  }

  function remove(id) { return keeper.take(id) !== null; }
}
