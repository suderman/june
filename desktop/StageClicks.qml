// The deck's own sounds: a key going down, and the tape winding back or on under the picture's squiggle. Quiet, and only ever
// from a press. Made by a script, not recorded: desktop/sounds.
import QtQuick
import QtMultimedia

Item {
  id: clicks
  function key() { down.play(); }
  function wind(way) { const s = way < 0 ? back : on; s.stop(); s.play(); }
  SoundEffect { id: down; source: "sounds/tape-key.wav" }
  SoundEffect { id: back; source: "sounds/tape-back.wav" }
  SoundEffect { id: on; source: "sounds/tape-on.wav" }
}
