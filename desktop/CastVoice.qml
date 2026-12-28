// One of the voices beside June's: WHO's ("user", "clanker" for the default one, "harness:NAME" or "clanker:SLUG"), the
// recording it speaks with, whose that is when it has none of its own, and choosing another. A clanker's page
// (ClankerDetail.qml) and the settings (CastSettings.qml) show it; JuneVoice.qml does the work, src/cast.ts keeps them.
import QtQuick
import QtQuick.Dialogs
import "clankers.mjs" as Clankers

Column {
  id: page
  // The shell's JuneVoice.
  property var voice: null
  property string who: ""
  // The harness a clanker works in, whose voice it has without its own.
  property string harness: ""
  property color ink: Theme.pageInk
  property color faint: Theme.muted
  readonly property var cast: voice?.cast ?? ({})
  readonly property var own: cast[who] ?? null
  readonly property var choices: who === "user" ? (own ? [{ who: who, voice: own }] : [])
    : Clankers.clankerVoices(cast, who.startsWith("clanker:") ? who.slice(8) : "", who.startsWith("harness:") ? who.slice(8) : harness)
  readonly property var used: choices[0] ?? null
  readonly property bool mine: voice?.about === who
  readonly property var draft: voice?.other && voice.other.who === who ? voice.other : null
  readonly property bool idle: (voice?.busy ?? "") === ""
  readonly property bool free: idle && (voice?.link?.linked ?? false)
  spacing: 6

  function length(seconds) { return Math.round(seconds * 10) / 10 + " s"; }

  Words {
    objectName: "castUsed"
    width: parent.width; role: "value"; elide: Text.ElideMiddle
    text: page.used ? page.used.voice.name + " · " + page.length(page.used.voice.seconds) : "none"
    color: page.used ? page.ink : page.faint
  }
  Words {
    objectName: "castFrom"
    width: parent.width; role: "meta"; wrapMode: Text.Wrap; color: page.faint
    text: !page.used ? (page.who === "user" ? "Your words are not read back." : "Its reports are not read aloud.")
      : page.used.who === page.who ? (page.who === "clanker" ? "For every clanker without another." : page.who.startsWith("harness:") ? "For its clankers without their own." : page.who === "user" ? "For your own words, when you play them." : "Its own.")
      : page.used.who === "clanker" ? "From the default clanker." : "From " + page.used.who.slice(8) + "."
  }
  Flow {
    width: parent.width
    spacing: 8
    visible: page.draft === null
    PressTab { objectName: "castChoose"; small: true; text: page.mine && page.voice?.busy === "reading" ? "Reading…" : "Choose…"; enabled: page.free; onClicked: picker.open() }
    PressTab {
      objectName: "castHear"
      readonly property bool playing: page.mine && page.voice?.playing === true
      visible: page.used !== null && page.voice?.local === true
      small: true
      text: playing ? "Stop" : page.mine && page.voice?.busy === "trying" ? "Making…" : "Hear it"
      enabled: playing || page.idle
      onClicked: playing ? page.voice.stop() : page.voice.hearAs(page.who, page.choices.map(c => c.voice.id))
    }
    PressTab { objectName: "castTake"; visible: page.own !== null; small: true; text: page.who === "user" || page.who === "clanker" ? "Remove" : "Use the inherited one"; enabled: page.free; onClicked: page.voice.take(page.who) }
  }
  Column {
    visible: page.draft !== null
    width: parent.width
    spacing: 6
    Words { objectName: "castDraft"; width: parent.width; role: "value"; elide: Text.ElideMiddle; color: page.ink; text: page.draft ? "New: " + page.draft.name + " · " + page.length(page.draft.seconds) : "" }
    Flow {
      width: parent.width
      spacing: 8
      PressTab { objectName: "castPlay"; small: true; text: page.voice?.playing ? "Stop" : "Play it"; onClicked: page.voice.playing ? page.voice.stop() : page.voice.play(page.draft.pcm) }
      PressTab { objectName: "castTry"; visible: page.voice?.local === true; small: true; text: page.voice?.busy === "trying" ? "Making a sample…" : "Hear a sample"; enabled: page.idle; onClicked: page.voice.hear(page.who) }
      PressTab { objectName: "castUse"; small: true; kind: "primary"; text: page.voice?.busy === "saving" ? "Saving…" : "Use this voice"; enabled: page.free; onClicked: page.voice.use(page.who) }
      PressTab { objectName: "castCancel"; small: true; kind: "quiet"; text: "Cancel"; enabled: page.voice?.busy !== "saving"; onClicked: page.voice.put(page.who) }
    }
  }
  Words { objectName: "castNotice"; visible: text !== ""; width: parent.width; role: "meta"; wrapMode: Text.Wrap; color: page.ink; text: page.mine ? (page.voice?.notice ?? "") : "" }

  FileDialog {
    id: picker
    title: "A recording of 2 to 15 seconds"
    nameFilters: ["Recordings (*.wav *.mp3 *.m4a *.ogg *.opus *.flac *.aac *.mp4 *.mkv *.webm *.mov)", "All files (*)"]
    onAccepted: page.voice.pick(selectedFile, page.who)
  }
}
