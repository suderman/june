import QtQuick
import Quickshell.Io

Item {
  id: voice
  required property var link
  required property bool listening
  required property var items
  property bool supported: false
  property string mode: "quiet"
  property string state: "idle"
  property string generation: ""
  property string pending: ""
  property string ticket: ""
  readonly property bool busy: state === "audio" || state === "loading"
  readonly property var choices: items.filter(i => (i.kind === "assistant" || i.kind === "patter") &&
    !i.streaming && !i.private && !i.error && i.text.trim()).reverse()

  onListeningChanged: if (!listening && mode !== "quiet") choose("quiet")
  function halt() {
    pending = "";
    ticket = "";
    state = "idle";
    player.running = false;
  }
  function choose(next, item) {
    halt();
    generation = link.rid();
    mode = listening ? next : "quiet";
    if (item && mode !== "quiet") state = "loading";
    if (!link.send({ op: "speech", requestId: generation, mode: mode, item: item })) mode = "quiet";
  }
  function receive(reply) {
    if (reply.type === "hello") supported = (reply.features ?? []).includes("speech");
    if (mode === "quiet" || reply.type !== "speech" || generation !== reply.generation || reply.state === "ack") return;
    if (reply.state === "quiet") { halt(); mode = "quiet"; return; }
    if (reply.state !== "audio") { halt(); state = reply.state; return; }
    state = "audio";
    pending = reply.pcm;
    ticket = reply.ticket;
    player.stdinEnabled = true;
    player.running = true;
  }

  Process {
    id: player
    // exec keeps the player's PID stoppable. Samples never appear on the command line.
    command: ["bash", "-c", "exec 3<&0; exec pw-play --raw --rate 24000 --channels 1 --format s16 --media-role Communication - < <(base64 -d <&3)"]
    onStarted: {
      if (!voice.ticket) { running = false; return; }
      write(voice.pending);
      voice.pending = "";
      stdinEnabled = false;
    }
    onExited: (code, status) => {
      if (!voice.ticket) return;
      if (code !== 0) { voice.choose("quiet"); voice.state = "unavailable"; return; }
      voice.link.send({ op: "speech", requestId: voice.link.rid(), mode: "ended", ticket: voice.ticket });
      voice.ticket = "";
    }
  }
}
