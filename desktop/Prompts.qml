// What to say next, when the user asks (Jon, 2026-12-30): a pencil beside the microphone (PromptPencil.qml) has the daemon
// write up to three whole messages, stacked over the empty box as the answers to a question are (OfferStack.qml). To June
// they are written by src/answers.ts, and messages marked to be answered are what they answer; to an agent's session, TO,
// by src/suggest.ts. They are for what is said now: another message, another mark or a message sent puts them away. Asked
// again, they come out different.
import QtQuick

QtObject {
  id: prompts
  required property bool able
  // What was said last, and what is marked: what the suggestions are about.
  required property string about
  property var flags: []
  // The session they are for, { host, terminal } or, once it has ended, { host, agent, session }; null for June.
  property var to: null
  // Answers already prepared, which are not to be written again.
  property var offered: []
  // Asks the daemon (shell.qml suggest): whether REQUEST went, and DONE(reply) once it is answered.
  property var send: (request, done) => false
  signal failed()

  property var texts: []
  property var seen: []
  property int asks: 0
  property bool asking: false
  onAboutChanged: { drop(); seen = []; }
  onAbleChanged: if (!able) drop()

  function ask() {
    if (!able || asking) return;
    const mine = ++asks, not = offered.concat(seen).slice(-12);
    const request = Object.assign({}, to);
    if (flags.length > 0) request.flags = flags.map(f => ({ name: f.name, at: f.at, text: f.text }));
    if (not.length > 0) request.not = not;
    asking = true;
    if (!send(request, reply => prompts?.answered(mine, reply))) asking = false;
  }
  function drop() { texts = []; asking = false; asks++; }
  // An answer about what has passed is dropped.
  function answered(ask, reply) {
    if (ask !== asks || !asking) return;
    asking = false;
    const made = (reply.answers ?? []).map(a => a.text);
    if (made.length > 0) { texts = made; seen = seen.concat(made); }
    else failed();
  }
}
