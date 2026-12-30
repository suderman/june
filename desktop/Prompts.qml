// What to say to June next, when the user asks (Jon, 2026-12-30): a pencil beside the microphone has June's daemon write up
// to three whole messages (src/answers.ts), stacked over the empty box as the answers to her questions are (OfferStack.qml).
// Messages marked to be answered are what they answer. They are for what is said now: another message, another mark or a
// message sent puts them away. Asked again, they come out different.
import QtQuick

QtObject {
  id: prompts
  required property bool able
  // The newest message and those marked: what the suggestions are about.
  required property string about
  required property var flags
  // Answers June prepared herself, which are not to be written again.
  property var offered: []
  property var send: request => false
  property var rid: () => ""
  signal failed()

  property var texts: []
  property var seen: []
  property string waiting: ""
  readonly property bool asking: waiting !== ""
  onAboutChanged: { drop(); seen = []; }
  onAbleChanged: if (!able) drop()

  function ask() {
    if (!able || asking) return;
    const id = rid(), not = offered.concat(seen).slice(-12);
    const request = { op: "suggest", requestId: id };
    if (flags.length > 0) request.flags = flags.map(f => ({ name: f.name, at: f.at, text: f.text }));
    if (not.length > 0) request.not = not;
    if (send(request)) waiting = id;
  }
  function drop() { texts = []; waiting = ""; }
  /** Whether REPLY was to a request of this. One about what has passed is dropped. */
  function answered(reply) {
    if (reply.type !== "suggest" && !(reply.type === "error" && asking && reply.requestId === waiting)) return false;
    if (reply.requestId !== waiting) return true;
    waiting = "";
    const made = (reply.answers ?? []).map(a => a.text);
    if (made.length > 0) { texts = made; seen = seen.concat(made); }
    else failed();
    return true;
  }
}
