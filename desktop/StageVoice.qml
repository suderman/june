// The pilot's one voice: a line at a time from clips made beforehand, June's, a clanker's or the user's, and the chime over it.
// `mouths` has each clip's length and mouth track, by beat.
import QtQuick
import QtMultimedia

Item {
  id: voice
  required property var mouths
  required property string clips
  // How long after the player says a sound is playing it is heard, in milliseconds. Measured for the pilot's own path.
  property real heardAfter: 0
  // The beat being said, paused or not; "" for none. And how often each kind of sound was started, for the checks.
  property string beat: ""
  property int started: 0
  property int chimes: 0
  readonly property bool playing: player.playbackState === MediaPlayer.PlayingState
  readonly property real position: player.position
  signal ended()

  function length(id) { return mouths[id].seconds; }
  function has(id) { return Boolean(mouths[id]); }
  // Opening a clip takes longer than a breath, so it is opened while whoever says it is still coming to their line.
  function open(id) { beat = ""; player.stop(); player.told = 0; player.toldAt = 0; player.source = clips + id + ".wav"; }
  function say(id) { if (String(player.source) !== clips + id + ".wav" || beat !== "") open(id); beat = id; asked = Date.now(); player.play(); started++; }
  // How long the last line took to be under way after it was asked for, ms. For the checks.
  property real asked: 0
  property real lag: 0
  function pause() { if (beat !== "") player.pause(); }
  function resume() { if (beat !== "") { player.toldAt = 0; player.play(); } }
  function stop() { beat = ""; if (player.playbackState !== MediaPlayer.StoppedState) player.stop(); }
  /** On to SECONDS into the line, all of which is here; `pass` is on past its end. */
  function made(id, seconds) { return true; }
  function all(line) { return true; }
  function skip(seconds) { player.position = seconds * 1000; player.told = seconds * 1000; player.toldAt = 0; if (beat !== "") player.play(); }
  function cut() { player.pause(); }
  function pass() { beat = ""; player.stop(); ended(); }
  function chime() { bell.stop(); bell.play(); chimes++; duck.restart(); }
  /** Seconds into the line as it is heard: 0 until the player has begun, and never by when it was asked to. */
  function seconds() {
    if (beat === "" || player.told === 0) return 0;
    const since = playing && player.toldAt > 0 ? Math.min(250, Date.now() - player.toldAt) : 0;
    return Math.max(0, player.told + since - heardAfter) / 1000;
  }
  function frame() { return beat !== "" && playing && player.toldAt > 0 && player.told > 0 ? Math.floor(seconds() * 12) : -1; }

  MediaPlayer {
    id: player
    property real told: 0
    property real toldAt: 0
    // The line steps back while the chime sounds over it.
    audioOutput: AudioOutput { volume: duck.running ? 0.3 : 1; Behavior on volume { NumberAnimation { duration: 90 } } }
    onPositionChanged: { if (told === 0 && player.position > 0) voice.lag = Date.now() - voice.asked - player.position; told = player.position; toldAt = Date.now(); }
    onMediaStatusChanged: if (mediaStatus === MediaPlayer.EndOfMedia && voice.beat !== "") { voice.beat = ""; voice.ended(); }
    onErrorOccurred: if (voice.beat !== "") { voice.beat = ""; voice.ended(); }
  }
  MediaPlayer { id: bell; source: voice.clips + "chime.wav"; audioOutput: AudioOutput {} }
  Timer { id: duck; interval: 1000 }
}
