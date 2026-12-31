// The living comic's sounds. The deck's own are a key going down, the tape winding back or on under the picture's
// squiggle, and the hiss of Radio June's static: only ever from a press, and made by a script. The effects are June's and the clankers' (sounds.mjs).
import QtQml
import QtQuick
import QtMultimedia
import "sounds.mjs" as Sounds

Item {
  id: clicks
  function key() { down.play(); }
  function wind(way) { const s = way < 0 ? back : on; s.stop(); s.play(); }
  // The static, at this much of what it was made at, for as long as that is more than nothing.
  property real snow: 0
  onSnowChanged: if (snow <= 0) hiss.stop(); else if (!hiss.playing) hiss.play()
  // The effects wait in memory while they may be wanted, so each is on time.
  property bool effects: false
  // Her own voice without words: the clips there are of each sound, by name.
  property var voices: ({})
  // Which take of each was the last.
  property var turns: ({})
  readonly property var files: {
    const out = [];
    if (effects) {
      for (const name of Sounds.EFFECTS) for (const file of Sounds.filesOf(name)) out.push({ name: name, source: Qt.resolvedUrl("sounds/" + file + ".wav") });
      for (const name of Sounds.VOICE) for (const source of voices[name] ?? []) out.push({ name: name, source: source });
    }
    return out;
  }
  /** One of the effects or of her sounds, at VOLUME of what it was made at; those with several takes by turns. Whether there is one. */
  function effect(name, volume) {
    const takes = []; for (let i = 0; i < files.length; i++) if (files[i].name === name) takes.push(i);
    if (takes.length === 0) return false;
    const turn = turns[name] === undefined ? Math.floor(Math.random() * takes.length) : (turns[name] + 1) % takes.length, s = made.objectAt(takes[turn]);
    turns[name] = turn;
    if (!s) return false;
    // She has one mouth.
    if (Sounds.VOICE.includes(name)) hush();
    s.volume = volume; s.play();
    return true;
  }
  /** Her words begin: whatever else she was uttering ends. */
  function hush() { for (let i = 0; i < files.length; i++) if (Sounds.VOICE.includes(files[i].name)) made.objectAt(i)?.stop(); }
  Instantiator {
    id: made
    model: clicks.files
    SoundEffect { required property var modelData; source: modelData.source }
  }
  SoundEffect { id: down; source: "sounds/tape-key.wav" }
  SoundEffect { id: back; source: "sounds/tape-back.wav" }
  SoundEffect { id: on; source: "sounds/tape-on.wav" }
  SoundEffect { id: hiss; source: "sounds/tape-static.wav"; loops: SoundEffect.Infinite; volume: clicks.snow }
}
