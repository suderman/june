// June's voice (src/voice.ts): which recording she speaks with, and a new one on its way. VoiceSettings.qml shows it.
// A new recording stays in this program's memory until it is used or put away, and is never written here.
// The user and the clankers have voices of their own (src/cast.ts), which CastVoice.qml shows: WHO names one of them, and
// is "" for June. Theirs are made on this computer, so a sample needs no connection.
import QtQuick
import Quickshell
import Quickshell.Io

Item {
  id: voice
  required property var link
  // Silences June's own speech before a sample plays.
  property var hush: () => {}
  // Speech.qml, which makes the samples of the others' voices.
  property var speech: null
  readonly property bool local: speech?.local === true
  // The others' recordings by who they are for, or null where the daemon knows of none but June's.
  property var cast: null
  property bool casts: false
  // Whose voice the last thing done here was about.
  property string about: ""
  property bool supported: false
  property var current: null
  property var previous: null
  property var devices: []
  // The recording being considered for June: { name, pcm, seconds }. Its words are kept apart, as they are typed.
  property var draft: null
  property string words: ""
  // And the one for someone else, which has a WHO and needs no words. Neither is lost to the other.
  property var other: null
  // What is under way: "reading", "trying" or "saving"; the request it waits for; and what to tell the user.
  property string busy: ""
  property string pending: ""
  property string notice: ""
  readonly property bool playing: player.running
  readonly property string script: Quickshell.shellPath("voice.sh")

  function receive(reply) {
    if (reply.type === "hello") {
      supported = (reply.features ?? []).includes("voice");
      casts = supported && reply.features.includes("cast");
      if (!casts) cast = null;
      if (supported) link.send({ op: "voice", requestId: link.rid(), action: "get" });
    } else if (reply.type === "voice") {
      current = reply.current ?? null;
      previous = reply.previous ?? null;
      devices = reply.devices;
      if (casts) cast = reply.cast ?? {};
      if (reply.requestId === undefined || reply.requestId !== pending) return;
      const saved = busy === "saving";
      const using = saved && spends;
      settle(saved && !taking ? "Chosen." : "");
      if (using) put(about);
      else if (reply.sample) play(reply.sample);
    } else if (reply.type === "error" && reply.requestId !== undefined && reply.requestId === pending) settle(reply.message);
  }
  function settle(words) { busy = ""; pending = ""; making = ""; notice = words; }
  function ask(doing, request) {
    if (busy !== "") return;
    const id = link.rid();
    if (!link.send(Object.assign({ op: "voice", requestId: id }, request))) { notice = "needs a connection"; return; }
    busy = doing;
    pending = id;
    notice = "";
  }

  // A file picked in a dialog.
  function pick(url, who) {
    const path = decodeURIComponent(String(url).replace(/^file:\/\//, ""));
    if (path.startsWith("/")) read(path, who);
  }
  function read(path, who = "") {
    if (busy !== "") return;
    stop();
    about = who;
    reader.who = who;
    busy = "reading";
    notice = "";
    reader.name = path.replace(/^.*\//, "");
    reader.steps = 0;
    reader.sound = "";
    reader.command = ["bash", script, who === "" ? "read" : "level", path];
    reader.running = true;
  }
  function put(who = "") {
    stop();
    if (busy === "trying" && about === who) settle("");
    if (who === "") { draft = null; words = ""; } else other = null;
  }
  function offered() { return { name: draft.name, words: words, pcm: draft.pcm }; }
  function hear(who = "") {
    if (busy !== "") return;
    about = who;
    if (who !== "") return sample({ pcm: other.pcm });
    stop(); hush(); ask("trying", Object.assign({ action: "try" }, offered()));
  }
  function use(who = "") {
    if (busy !== "") return;
    about = who; taking = false; spends = true;
    stop(); ask("saving", who === "" ? Object.assign({ action: "use" }, offered()) : { action: "give", who: who, name: other.name, pcm: other.pcm });
  }
  function back() { if (busy !== "") return; about = ""; taking = false; spends = false; ask("saving", { action: "back" }); }
  // What is being saved is the recording being considered, which is then done with.
  property bool spends: false
  // Go back to what WHO inherits.
  property bool taking: false
  function take(who) { if (busy !== "") return; about = who; taking = true; spends = false; stop(); ask("saving", { action: "take", who: who }); }
  // Hear WHO with the first of the recordings VOICES that is on this computer.
  function hearAs(who, voices) { if (busy !== "") return; about = who; sample({ voices: voices }); }
  // The sample being made on this computer.
  property string making: ""
  property int samples: 0
  function sample(request) {
    if (busy !== "") return;
    stop(); hush();
    const id = "sample" + ++samples;
    const text = about === "user" ? "This is how your own words sound, when they are read back to you." : "The checks have passed, and the report is ready. This is how I sound.";
    if (!speech?.sample(Object.assign({ id: id, text: text }, request))) { notice = "This computer cannot make a sample now."; return; }
    busy = "trying";
    making = id;
    notice = "";
  }
  Connections {
    target: voice.speech
    ignoreUnknownSignals: true
    function onSampled(id, pcm) {
      if (id !== voice.making) return;
      voice.settle(pcm === "" ? "The sample could not be made. If the voice is new, this computer may still be waiting for it." : "");
      if (pcm !== "") voice.play(pcm);
    }
    // It loses its place with the window, or with the output.
    function onActiveChanged() { if (!voice.speech.active && voice.making !== "") voice.settle(""); }
  }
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
    property string who: ""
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
      if (voice.notice === "") { if (who !== "") voice.other = { who: who, name: name, pcm: pcm, seconds: seconds }; else { voice.draft = { name: name, pcm: pcm, seconds: seconds }; voice.words = ""; } }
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
