// Radio June on this computer: one programme, whoever draws it. radio.mjs has the rules and src/radio.ts makes the
// programme; this file carries them out with a voice of its own, which goes on whether the living comic shows it
// (`watching`), shows June's chat, or nothing of June is on the screen at all. It never opens the microphone, and gives way
// to June's own voice, to the user speaking or writing, and to the sound going to another output.
import QtQuick
import Quickshell
import "sounds.mjs" as Sounds
import "radio.mjs" as Rules

Item {
  id: radio
  required property var shell
  required property var speech
  property var s: Rules.start()
  // The daemon makes the programme. Whether this computer can say it is known only once its speech helper listens.
  property bool able: false
  // It can tell more of a story when asked, which an older daemon cannot.
  property bool deepens: false
  property bool watching: false
  // The living comic of June's own chat has a voice too, and lets go of what it asked for itself.
  property bool chatSpeaks: false
  readonly property bool on: s.on
  readonly property bool mine: s.on && s.mine
  // Its voice is wanted here: the helper listens for as long, focus or not.
  readonly property bool wanted: s.wanted || taking
  // Playing on another device, and to be had here once there is a voice: taken without one, it would only be ended for both.
  property bool taking: false
  readonly property var about: Rules.about(s)
  readonly property string reason: Rules.reason(s)
  readonly property var line: s.line
  readonly property bool playing: s.phase === "saying"
  // There is something to hear more of, and what was asked for has not come yet.
  readonly property bool tells: deepens && mine && line !== null
  readonly property bool asked: Rules.coming(s)
  // Counted up as a line begins, for whoever shows it: the same line may be said twice.
  property int turn: 0
  signal changed()

  function carry(next) {
    s = next;
    for (const t of next.todo) {
      if (t.stop) teller.stop();
      else if (t.pause) { teller.pause(); }
      else if (t.resume) { if (teller.beat !== "") teller.resume(); else tell(s.line.id, [s.line.id]); }
      else if (t.send) shell.send(Object.assign({ op: "radio", requestId: shell.rid() }, t.send));
      else if (t.say) tell(t.say, t.lines);
      else if (t.sting !== undefined) { const plays = t.sting !== "" && Sounds.music(shell.livingSounds); speech.sting(plays ? Quickshell.shellPath("sounds/radio/" + t.sting + ".ogg") : ""); if (plays) stings++; }
      else if (t.read !== undefined) { reading.interval = t.read; reading.restart(); }
    }
    const wake = next.todo.find(t => t.wake !== undefined);
    if (wake) { waking.interval = Math.max(1, wake.wake); waking.restart(); }
    if (s.phase !== "saying") reading.stop();
    // Nothing asked for waits longer than the speech helper lets it, which would give up Automatic with it.
    if (s.phase !== "saying" && s.phase !== "paused" && (s.paused || Rules.holding(s))) teller.stop();
    changed();
  }
  function tell(id, lines) {
    turn++;
    // Asked for in another order, or not yet.
    if (teller.coming[0] !== id) { teller.stop(); teller.open(id, lines, false); }
    teller.say(id);
  }
  // How many jingles were played. They go with its voice, on the same stream (Speech.qml).
  property int stings: 0
  Timer { id: waking; onTriggered: radio.carry(Rules.tick(radio.s, Date.now())) }
  Timer { id: reading; onTriggered: radio.carry(Rules.ended(radio.s, Date.now())) }
  // The helper keeps a held player five minutes, and then lets go of the output's setting with it.
  Timer { interval: 240000; running: radio.s.phase === "paused"; onTriggered: { radio.parked = true; teller.stop(); radio.carry(Rules.dropped(radio.s, "", Date.now())); } }
  // Its stream in the volume control goes with that, and is back when the radio goes on.
  property bool parked: false
  readonly property bool held: s.paused
  onHeldChanged: if (!held) parked = false
  readonly property bool airsHere: s.wanted && !parked
  onAirsHereChanged: speech.airs = airsHere

  // ---- What the user does ----
  function start(watch) {
    if (!shell.linked) { shell.say("the radio needs June's connection"); return; }
    if (watch) watching = true;
    if (!able) { shell.say("June has no radio yet; her daemon is older than this window"); watching = false; return; }
    if (mine) { if (s.paused) press(); return; }
    if (s.on && !voiced) { taking = true; takeBy.restart(); return; }
    tune();
  }
  function tune() {
    taking = false;
    // What the sound last went to may be from long ago.
    output = "";
    carry(Rules.tune(s));
    silentHere.restart();
  }
  // Browsing leaves playback and the device playing it alone.
  function watch() { watching = true; }
  readonly property bool airs: watching
  function chat() { watching = false; }
  function press() { if (mine) carry(Rules.press(s, Date.now())); else start(false); }
  function skip() { carry(Rules.skip(s, Date.now())); }
  /** "Tell me more": of the story just heard, and then on. SEEN: asked on the screen, which names the story. */
  function more(seen) { if (tells) carry(Rules.more(s, Date.now(), seen === true)); }
  function back() { carry(Rules.back(s, Date.now())); }
  function pass() { carry(Rules.pass(s, Date.now())); }
  function replay(id) {
    if (!mine) { shell.say("Press Play before choosing an earlier story"); return; }
    carry(Rules.replay(s, id, Date.now()));
  }
  // Whoever watched it sees that it is off (StageNoSignal.qml).
  function off() { if (taking) { taking = false; return; } carry(Rules.off(s, Date.now())); }
  /** The user speaks to June or sends her a message: it waits for them to ask for it again, and her chat is up. Writing one does not stop it (Jon, 2026-12-30). */
  function give() { taking = false; if (s.wanted) carry(Rules.give(s, Date.now())); chat(); }
  function voiceless() { shell.say(speech.status.ready === false ? "no sound output here for the radio" : "this computer has no voice of its own for the radio"); }
  Timer { id: takeBy; interval: 8000; onTriggered: if (radio.taking) { radio.taking = false; radio.watching = false; radio.voiceless(); } }
  Timer {
    id: silentHere
    interval: 8000
    onTriggered: if (radio.s.wanted && radio.shell.linked && !radio.speech.lines) { radio.off(); radio.voiceless(); }
  }

  // ---- What happens around it ----
  function receive(reply) {
    if (reply.type === "hello") { able = (reply.features ?? []).includes("radio"); deepens = (reply.features ?? []).includes("radio-more"); if (able) carry(Rules.linked(s, Date.now())); return; }
    if (reply.type === "radio") { const wasMine = mine; carry(Rules.take(s, reply, Date.now())); if (wasMine && !mine && s.on) chat(); }
  }
  function hold(why, on) { carry(Rules.hold(s, why, on, Date.now())); }
  readonly property bool linked: shell.linked
  onLinkedChanged: if (!linked) hold("link", true)
  readonly property bool voiced: speech.lines && speech.status.ready === true
  onVoicedChanged: { hold("voice", !voiced); if (voiced && taking) tune(); }
  Component.onCompleted: hold("voice", !voiced)
  // June's own words, or a clanker's report read out: anything heard here that is not the programme.
  readonly property bool juneSpeaks: speech.active && (speech.status.playing ?? "") !== "" && !Rules.isRadio(speech.status.playing) && speech.status.state !== "unavailable"
  onJuneSpeaksChanged: hold("june", juneSpeaks)
  // The sound goes to another output, as when headphones are pulled out: it is not played to the room. The helper looks its
  // output up anew after a lost connection, and names none meanwhile, so what counts is where it last was.
  property string output: ""
  Connections {
    target: radio.speech
    function onStatusChanged() {
      const now = radio.speech.status.output ?? "";
      if (now === "" || now === "No output" || now === radio.output) return;
      const was = radio.output;
      radio.output = now;
      if (was !== "" && radio.mine && (radio.s.phase !== "" || radio.s.heard.length > 0)) radio.carry(Rules.pause(radio.s, true, Date.now(), "output"));
    }
  }
  Connections { target: radio.shell; function onSubmitted() { radio.give(); } }
  // A voice being tried in the settings has the helper to itself.
  readonly property bool tries: shell.juneVoice.busy === "trying" || shell.juneVoice.playing
  onTriesChanged: hold("sample", tries)
  readonly property string hears: shell.ear.stage
  onHearsChanged: if (hears === "opening" || hears === "recording") give()

  StageSpeech {
    id: teller
    speech: radio.speech
    on: radio.mine && radio.speech.lines
    // A line of the programme waits for its turn, and one of June's for whoever shows her.
    others: id => !Rules.isRadio(id) && !radio.chatSpeaks
    onEnded: radio.carry(Rules.ended(radio.s, Date.now()))
    onDropped: radio.carry(Rules.dropped(radio.s, "", Date.now()))
    onUnsaidChanged: if (radio.playing && !radio.s.mute && unsaid[radio.s.line.id]) radio.carry(Rules.unsaid(radio.s, 1200 + radio.s.line.text.length * 62))
  }
  // Its voice as the living comic's stage takes one (StageScroll.qml speaker), to be followed and not told what to say.
  readonly property QtObject seen: QtObject {
    readonly property bool on: teller.on
    readonly property var tracks: teller.tracks
    readonly property string beat: teller.beat
    readonly property bool playing: teller.playing
    readonly property real position: teller.position
    readonly property real lag: teller.lag
    readonly property int started: teller.started
    readonly property int chimes: 0
    signal ended()
    signal dropped()
    function has(id) { return teller.has(id); }
    function made(id, seconds) { return teller.made(id, seconds); }
    function all(line) { return teller.all(line); }
    function length(id, letters) { return teller.length(id, letters); }
    function seconds() { return teller.seconds(); }
    function frame() { return teller.frame(); }
    function skip(seconds) { teller.skip(seconds); }
    function cut() { teller.cut(); }
    function pass() { teller.pass(); }
    function open() {}
    function say() {}
    function pause() {}
    function resume() {}
    function stop() {}
    function chime() {}
  }
  function report() { return { able: able, tells: tells, asked: s.asked, on: s.on, mine: s.mine, wanted: s.wanted, watching: watching, paused: s.paused, phase: s.phase, line: s.line?.id ?? "", text: s.line?.text ?? "", next: s.next.map(i => i.id), heard: s.heard.map(i => i.id), holds: s.holds, reason: reason, about: about, sounding: teller.playing, at: teller.seconds(), lag: teller.lag, turn: turn, coming: teller.coming, status: speech.status }; }
}
