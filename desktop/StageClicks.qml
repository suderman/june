// The living comic's sounds. The deck's own are a key going down, and the tape winding back or on under the picture's
// squiggle: only ever from a press, and made by a script. The effects are June's and the clankers' (sounds.mjs).
import QtQml
import QtQuick
import QtMultimedia
import "sounds.mjs" as Sounds

Item {
  id: clicks
  function key() { down.play(); }
  function wind(way) { const s = way < 0 ? back : on; s.stop(); s.play(); }
  // The effects wait in memory while they may be wanted, so each is on time.
  property bool effects: false
  /** One of the effects, at VOLUME of what it was made at. */
  function effect(name, volume) { const at = Sounds.EFFECTS.indexOf(name), s = made.objectAt(at); if (!s) return; s.volume = volume; s.play(); }
  Instantiator {
    id: made
    model: clicks.effects ? Sounds.EFFECTS : []
    SoundEffect { required property string modelData; source: "sounds/" + modelData + ".wav" }
  }
  SoundEffect { id: down; source: "sounds/tape-key.wav" }
  SoundEffect { id: back; source: "sounds/tape-back.wav" }
  SoundEffect { id: on; source: "sounds/tape-on.wav" }
}
