// June's voice (src/voice.ts): which recording she speaks with, and a new one on its way. VoiceSettings.qml shows it.
// A new recording stays in this program's memory until it is used or put away, and is never written here.
import QtQuick
import Quickshell
import Quickshell.Io

Item {
  id: voice
  required property var link
  // Silences June's own speech before a sample plays.
  property var hush: () => {}
  property bool supported: false
  property var current: null
  property var previous: null
  property var devices: []
  // The recording being considered: { name, pcm, seconds }. Its words are kept apart, as they are typed.
  property var draft: null
  property string words: ""
  // What is under way: "reading", "trying" or "saving"; the request it waits for; and what to tell the user.
  property string busy: ""
  property string pending: ""
  property string notice: ""
  readonly property bool playing: player.running
  readonly property string script: Quickshell.shellPath("voice.sh")

  function receive(reply) {
    if (reply.type === "hello") {
      supported = (reply.features ?? []).includes("voice");
      if (supported) link.send({ op: "voice", requestId: link.rid(), action: "get" });
    } else if (reply.type === "voice") {
      current = reply.current ?? null;
      previous = reply.previous ?? null;
      devices = reply.devices;
      if (reply.requestId === undefined || reply.requestId !== pending) return;
      const saved = busy === "saving";
      settle(saved ? "Chosen." : "");
      if (saved) put();
      else if (reply.sample) play(reply.sample);
    } else if (reply.type === "error" && reply.requestId !== undefined && reply.requestId === pending) settle(reply.message);
  }
  function settle(words) { busy = ""; pending = ""; notice = words; }
  function ask(doing, request) {
    if (busy !== "") return;
    const id = link.rid();
    if (!link.send(Object.assign({ op: "voice", requestId: id }, request))) { notice = "needs a connection"; return; }
    busy = doing;
    pending = id;
    notice = "";
  }

  function read(path) {
    if (busy !== "") return;
    stop();
    busy = "reading";
    notice = "";
    reader.name = path.replace(/^.*\//, "");
    reader.steps = 0;
    reader.sound = "";
    reader.command = ["bash", script, "read", path];
    reader.running = true;
  }
  function put() { stop(); if (busy === "trying") settle(""); draft = null; words = ""; }
  function offered() { return { name: draft.name, words: words, pcm: draft.pcm }; }
  function hear() { stop(); hush(); ask("trying", Object.assign({ action: "try" }, offered())); }
  function use() { stop(); ask("saving", Object.assign({ action: "use" }, offered())); }
  function back() { ask("saving", { action: "back" }); }
  function play(pcm) { stop(); hush(); player.sound = pcm; player.stdinEnabled = true; player.running = true; }
  function stop() { player.stopped = true; player.running = false; }

  Connections {
    target: voice.link
    function onLinkedChanged() {
      if (!voice.link.linked && voice.pending !== "") voice.settle("The connection dropped. Look at which voice is chosen before trying again.");
    }
  }
  Process {
    id: reader
    property string name: ""
    property string sound: ""
    property int code: 0
    property int steps: 0
    stdout: StdioCollector { onStreamFinished: { reader.sound = text.trim(); reader.step(); } }
    onExited: code => { reader.code = code; reader.step(); }
    // Quickshell may report the exit before the output: the sound is looked at once both are in.
    function step() {
      if (++steps < 2) return;
      const pcm = sound;
      sound = "";
      // Four characters of base64 hold three bytes, and a second holds 48000.
      const seconds = pcm.length * 3 / 4 / 48000;
      voice.settle(code !== 0 ? "There is no sound June can read in that file." : seconds < 2 || seconds > 15 ? "Pick a recording of 2 to 15 seconds." : "");
      if (voice.notice === "") { voice.draft = { name: name, pcm: pcm, seconds: seconds }; voice.words = ""; }
    }
  }
  Process {
    id: player
    property string sound: ""
    // The user ended it, which its exit code does not say.
    property bool stopped: false
    command: ["bash", voice.script, "play"]
    stdinEnabled: true
    onStarted: { stopped = false; write(sound + "\n"); sound = ""; stdinEnabled = false; }
    onExited: code => { if (code !== 0 && !stopped) voice.notice = "The sample could not be played."; }
  }
}
