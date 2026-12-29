// The living comic's one voice in June's own windows: Pocket's, on this computer, through the speech helper
// (Speech.qml, src/listen.ts). It says a line at a time, June's, a clanker's or the user's, each in its own voice or not at
// all. The lines of an exchange are asked for together, so each is made while the one before is heard, and each is let go
// when whoever says it is ready. StageVoice.qml is the same for clips made beforehand.
import QtQuick
import QtMultimedia

Item {
  id: voice
  required property var speech
  // Whether this window's comic is the one that speaks.
  required property bool on
  // The chime for news that waits. It is beside the setting, not in June's source; without it there is none.
  property string bell: ""
  // The beat being said or about to be, paused or not; "" for none. And how often each kind of sound was started.
  property string beat: ""
  property int started: 0
  property int chimes: 0
  property bool playing: false
  readonly property real position: seconds() * 1000
  // How long the last line took to be heard after it was asked for, ms, and when it was.
  property real asked: 0
  property real lag: 0
  // What is known of each line's sound: { parts, mouth, seconds }, see stage-talk.mjs spoken().
  property var tracks: ({})
  // The lines asked for and not yet over, those nobody here can say, and the request they belong to.
  property var coming: []
  property var unsaid: ({})
  property int request: 0
  property var rest: []
  property bool news: false
  // Where the sound is: AT seconds into the line at SINCE, going on from there while it plays.
  property real at: 0
  property real since: 0
  // Whether a line nobody here asked for is let go here, so that it is heard.
  property var others: id => true
  signal ended()
  // What was being said was cut off, by the output, the focus or another listener.
  signal dropped()

  function has(id) { return on && !unsaid[id]; }
  /** Line `id` is next, and the rest of its exchange, `lines`, with it. `isNews` was not asked for by the user. */
  function open(id, lines, isNews) {
    beat = ""; playing = false; at = 0;
    if (coming.includes(id)) return;
    rest = lines; news = isNews === true;
    ask();
  }
  function ask() {
    const next = Object.assign({}, tracks), can = Object.assign({}, unsaid);
    for (const line of rest) { delete next[line]; delete can[line]; }
    tracks = next; unsaid = can; coming = rest;
    request = speech.say(rest, news);
  }
  function say(id) {
    beat = id; asked = Date.now(); started++;
    // Cut off while it waited for its turn: once more, and if it fails now the line is read instead.
    if (coming.includes(id)) speech.go(id); else { rest = rest.slice(Math.max(0, rest.indexOf(id))); ask(); }
  }
  function pause() { if (beat === "") return; if (speech.status.state === "audio") speech.act("pause", beat, undefined, speech.status.pauseTicket); else speech.go(""); }
  function resume() { if (beat === "") return; if (speech.status.state === "paused") speech.act("resume", beat, undefined, speech.status.pauseTicket); else speech.go(beat); }
  /** Whether line `id` is made as far as `seconds`, with enough behind it that what is there will not move. */
  function made(id, seconds) { const t = tracks[id]; return t !== undefined && (t.whole || t.parts[t.parts.length - 1].seconds !== undefined || t.seconds > seconds + 0.5); }
  /** Whether no more words of `line` are to come, as far as its letters tell before it is whole. */
  function all(line) { const t = tracks[line.id]; return t !== undefined && (t.whole || t.parts.reduce((n, p) => n + p.text.length, 0) >= line.text.length * 0.8); }
  // The sound goes on elsewhere in the part being said: `skip` to `seconds` into the line, `pass` over the rest of that part,
  // and until either `cut` is silent.
  function part() { return (tracks[beat]?.parts.length ?? 0) - 1; }
  function skip(seconds) { playing = false; if (part() >= 0) speech.skip(beat, part(), Math.max(0, seconds - tracks[beat].parts[part()].from)); }
  function cut() { playing = false; if (part() >= 0) speech.skip(beat, part()); }
  function pass() { playing = false; if (part() >= 0) speech.skip(beat, part(), -1); }
  function stop() {
    beat = ""; playing = false;
    if (coming.length === 0) return;
    coming = []; request = 0;
    speech.act("stop");
  }
  function chime() { if (bell === "") return; ringer.active = true; ringer.item.stop(); ringer.item.play(); chimes++; }
  function seconds() {
    const track = tracks[beat];
    if (!track) return 0;
    return Math.max(0, Math.min(track.seconds, at + (playing ? (Date.now() - since) / 1000 : 0)));
  }
  function frame() { return playing ? Math.floor(seconds() * 12) : -1; }
  /** How long line `id` takes, as far as is known: the rest of it as long as its `letters` usually do. */
  function length(id, letters) { const t = tracks[id]; return !t ? 1 : t.whole ? t.seconds : Math.max(t.seconds, letters / 15); }
  function cannot(ids) { const next = Object.assign({}, unsaid); for (const id of ids) next[id] = true; unsaid = next; }
  function heard(sound) {
    // Every window has a comic, and one of them speaks.
    if (!on) return;
    if (sound.lines) {
      if (sound.ask !== request) return;
      const none = coming.filter(id => !sound.lines.includes(id));
      coming = sound.lines;
      cannot(none);
      if (none.includes(beat)) beat = "";
    } else if (sound.dropped !== undefined) {
      if (sound.dropped !== request) return;
      const was = beat, left = coming;
      coming = []; request = 0; beat = ""; playing = false;
      // A voice that failed leaves the line to be read; anything else ends it.
      if (sound.failed) { if (was !== "") cannot([was]); }
      else if (was !== "" || left.length > 0) dropped();
    } else if (sound.words && !coming.includes(sound.words.item)) {
      // Something else read out, as over a day of the past: nobody here has to come to it.
      if (others(sound.words.item)) speech.go(sound.words.item);
    } else if (sound.words) {
      const { item, part, text } = sound.words, was = part > 0 ? tracks[item] : undefined;
      const from = was ? Math.ceil(was.seconds * 12) / 12 : 0;
      put(item, { parts: (was ? was.parts : []).concat([{ text: text, from: from, mouth: "", starts: [] }]), mouth: (was ? was.mouth : "").padEnd(Math.round(from * 12), "0"), seconds: from, whole: false });
      if (item === beat) speech.go(item);
    } else if (sound.track && tracks[sound.track.item]) {
      const { item, part, mouth, starts, seconds, last } = sound.track, was = tracks[item], p = was.parts[part];
      if (!p) return;
      const now = Object.assign({}, p, { mouth: p.mouth + mouth, starts: p.starts.concat(starts) }, seconds === undefined ? {} : { seconds: seconds });
      const parts = was.parts.slice(); parts[part] = now;
      put(item, { parts: parts, mouth: was.mouth + mouth, seconds: p.from + (seconds ?? now.mouth.length / 12), whole: last === true });
    } else if (sound.clock && sound.clock.item === beat && tracks[beat]) {
      if (!playing && sound.clock.part === 0 && sound.clock.on && at === 0) lag = Date.now() - asked;
      at = tracks[beat].parts[sound.clock.part].from + sound.clock.at; since = sound.clock.when; playing = sound.clock.on;
    } else if (sound.over && coming.includes(sound.over.item)) {
      const id = sound.over.item, was = beat === id;
      coming = coming.filter(line => line !== id);
      if (was) { beat = ""; playing = false; }
      if (sound.over.unsaid) cannot([id]); else if (was) ended();
    }
  }
  function put(id, track) { const next = Object.assign({}, tracks); next[id] = track; tracks = next; }
  Connections { target: voice.speech; function onSounded(sound) { voice.heard(sound); } }
  onOnChanged: if (!on) { const was = coming.length > 0; stop(); if (was) dropped(); }
  Component.onDestruction: stop()
  Loader { id: ringer; active: false; sourceComponent: MediaPlayer { source: voice.bell; audioOutput: AudioOutput {} } }
}
