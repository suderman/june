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
  readonly property bool automatic: status.mode === "auto" || status.mode === "all"
  readonly property bool active: supported && listening
  readonly property string output: status.output ?? "No output"
  function act(action, item, version = status.version) {
    if (active && helper.running) helper.write(JSON.stringify({ action, item, version }) + "\n");
  }
  function receive(reply) {
    if (reply.type === "hello") supported = (reply.features ?? []).includes("speech");
    if (active && helper.running && reply.type === "speech") helper.write(JSON.stringify({ reply }) + "\n");
  }
  onActiveChanged: {
    status = {};
    if (!active && link?.linked) link.send({ op: "speech", requestId: link.rid(), mode: "quiet" });
  }
  Process {
    id: helper
    command: ["node", "--experimental-strip-types", Quickshell.shellPath("../src/listen.ts"), "--desktop-speech"]
    stdinEnabled: true
    running: voice.active
    stdout: SplitParser {
      onRead: line => {
        if (!voice.active || !line) return;
        const message = JSON.parse(line);
        if (message.req) voice.link.send(message.req);
        else voice.status = message.state;
      }
    }
    onExited: {
      voice.status = {};
      if (voice.active) voice.link.send({ op: "speech", requestId: voice.link.rid(), mode: "quiet" });
    }
  }
}
