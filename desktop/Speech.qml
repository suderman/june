import QtQuick
import Quickshell
import Quickshell.Io

Item {
  id: voice
  required property var link
  required property bool listening
  required property var items
  property bool supported: false
  property var status: ({})
  // This computer's own voice stays loaded in the helper while nothing is listening.
  property bool resident: false
  readonly property bool automatic: status.mode === "auto" || status.mode === "all"
  readonly property bool active: supported && listening
  readonly property string output: status.output ?? "No output"
  // This computer can make voices itself (src/pocket.ts). Set to, it reads clankers' reports as well, once they have any.
  readonly property bool local: status.local === true
  readonly property bool casting: status.engine === "pocket" && cast
  property bool cast: false
  // The living comic is in sight (StageSpeech.qml) and asks for the lines it wants said. With `news` it has the present on
  // it, and asks for what arrives as well: nothing else is read out.
  property bool staged: false
  property bool news: false
  property bool able: false
  readonly property bool lines: active && local && able
  property int asks: 0
  signal sounded(var sound)
  /** Have the lines `items` said in order, each once it is let go(). `arrived` as news, which Automatic filters. */
  function say(items, arrived) { helper.write(JSON.stringify({ say: { items: items, arrived: arrived, ask: ++asks } }) + "\n"); return asks; }
  function go(item) { if (helper.running) helper.write(JSON.stringify({ go: item }) + "\n"); }
  /** Go on AT seconds into PART of the line being said, or with -1 to what follows it; without AT, be silent until told. */
  function skip(item, part, at) { if (helper.running) helper.write(JSON.stringify({ skip: { item: item, part: part, at: at } }) + "\n"); }
  function stage() { if (helper.running) helper.write(JSON.stringify({ stage: { on: staged && able, news: news } }) + "\n"); }
  onStagedChanged: stage()
  onNewsChanged: stage()
  onAbleChanged: stage()
  signal sampled(string id, string pcm)
  property string making: ""
  // Have REQUEST ({ id, text, pcm or voices }) made here. False when nothing here can.
  function sample(request) {
    if (!active || !helper.running || !local) return false;
    helper.write(JSON.stringify({ sample: request }) + "\n");
    making = request.id;
    return true;
  }
  function act(action, item, version = status.version, ticket = undefined) {
    if (active && helper.running) helper.write(JSON.stringify({ action, item, version, ticket }) + "\n");
  }
  function receive(reply) {
    if (reply.type === "hello") { supported = (reply.features ?? []).includes("speech"); able = (reply.features ?? []).includes("lines"); }
    if (reply.type === "voice") cast = Object.keys(reply.cast ?? {}).some(who => who !== "user");
    if (active && helper.running && reply.type === "speech") helper.write(JSON.stringify({ reply }) + "\n");
  }
  onActiveChanged: {
    status = {};
    if (helper.running) helper.write(JSON.stringify({ listening: active }) + "\n");
    if (!active && link?.linked) link.send({ op: "speech", requestId: link.rid(), mode: "quiet" });
  }
  Process {
    id: helper
    command: ["node", "--experimental-strip-types", Quickshell.shellPath("../src/listen.ts"), "--desktop-speech"]
    stdinEnabled: true
    running: voice.active || voice.resident
    onStarted: { voice.stage(); write(JSON.stringify({ listening: voice.active }) + "\n"); }
    stdout: SplitParser {
      onRead: line => {
        if (!voice.active || !line) return;
        const message = JSON.parse(line);
        if (message.req) voice.link.send(message.req);
        else if (message.sound) voice.sounded(message.sound);
        else if (message.sample) voice.sampled(message.sample.id, message.sample.pcm ?? "");
        else {
          voice.status = message.state;
          voice.resident = message.state.engine === "pocket" || voice.staged;
        }
      }
    }
    onExited: {
      voice.status = {};
      if (voice.making !== "") { const id = voice.making; voice.making = ""; voice.sampled(id, ""); }
      if (voice.active) voice.link.send({ op: "speech", requestId: voice.link.rid(), mode: "quiet" });
    }
  }
}
