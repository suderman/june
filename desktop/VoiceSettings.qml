// HER VOICE on the settings page (JuneSheet.qml): the recording June speaks with everywhere, which devices have it, and
// choosing another: a file, the words said in it, a sample to hear, then use it or put it away. JuneVoice.qml does the work.
import QtQuick
import QtQuick.Controls
import QtQuick.Dialogs

Column {
  id: page
  // The shell's JuneVoice.
  property var voice: null
  property var shell: null
  signal escaped()
  // One for a clanker or the user is CastVoice.qml's.
  readonly property var draft: voice?.draft && !voice.draft.who ? voice.draft : null
  readonly property bool free: (voice?.busy ?? "") === "" && (shell?.linked ?? false)
  spacing: 10

  function names(has) { return (voice?.devices ?? []).filter(d => d.has === has).map(d => d.name).join(", "); }
  function length(seconds) { return Math.round(seconds * 10) / 10 + " s"; }

  component Note: Words { width: page.width; leftPadding: 4; role: "meta"; wrapMode: Text.Wrap; color: Theme.muted }

  Words {
    objectName: "voiceCurrent"
    width: parent.width; leftPadding: 4; role: "row"; elide: Text.ElideMiddle; color: Theme.pageInk
    text: page.voice?.current ? page.voice.current.name + " · " + page.length(page.voice.current.seconds) : "as each device was set up"
  }
  Note {
    objectName: "voiceDevices"
    visible: text !== ""
    text: {
      if (!page.voice?.current) return "Choose a recording here and June speaks with it on every device.";
      const has = page.names(true), waits = page.names(false);
      return (has ? "On " + has + "." : "") + (waits ? (has ? " " : "") + "Waiting for " + waits + ": it gets the voice when it next connects." : "");
    }
  }
  Flow {
    width: parent.width
    leftPadding: 4
    spacing: 8
    PressTab { objectName: "voiceChoose"; small: true; text: page.voice?.busy === "reading" ? "Reading…" : "Choose a recording…"; enabled: page.free; onClicked: picker.open() }
    PressTab { objectName: "voiceBack"; visible: (page.voice?.previous ?? null) !== null && page.draft === null; small: true; text: "Go back to " + (page.voice?.previous?.name ?? "").slice(0, 24); enabled: page.free; onClicked: page.voice.back() }
  }

  Column {
    visible: page.draft !== null
    width: parent.width
    spacing: 10
    Words { width: parent.width; leftPadding: 4; role: "row"; elide: Text.ElideMiddle; color: Theme.pageInk; text: page.draft ? "New: " + page.draft.name + " · " + page.length(page.draft.seconds) : "" }
    MemoField {
      id: said
      objectName: "voiceWords"
      placeholder: "The exact words said in it"
      lines: 2
      text: page.voice?.words ?? ""
      onTextChanged: if (page.voice && page.voice.words !== text) page.voice.words = text
      onEscaped: page.escaped()
      Connections { target: page.voice; function onWordsChanged() { if (said.text !== page.voice.words) said.text = page.voice.words; } }
    }
    Flow {
      width: parent.width
      leftPadding: 4
      spacing: 8
      readonly property bool ready: page.free && (page.voice?.words ?? "").trim() !== ""
      PressTab { objectName: "voicePlay"; small: true; text: page.voice?.playing ? "Stop" : "Play it"; onClicked: page.voice.playing ? page.voice.stop() : page.voice.play(page.draft.pcm) }
      PressTab { objectName: "voiceHear"; small: true; text: page.voice?.busy === "trying" ? "Making a sample…" : "Hear June with it"; enabled: parent.ready; onClicked: page.voice.hear() }
      PressTab { objectName: "voiceUse"; small: true; kind: "primary"; text: page.voice?.busy === "saving" ? "Saving…" : "Use this voice"; enabled: parent.ready; onClicked: page.voice.use() }
      PressTab { objectName: "voiceCancel"; small: true; kind: "quiet"; text: "Cancel"; enabled: page.voice?.busy !== "saving"; onClicked: page.voice.put() }
    }
    Note { text: "Best: one person speaking for 5 to 10 seconds, with no music or noise, since June copies that too. Use only a voice you have permission to copy." }
  }
  Note { objectName: "voiceNotice"; visible: text !== ""; color: Theme.pageInk; text: page.voice?.about ? "" : (page.voice?.notice ?? "") }

  FileDialog {
    id: picker
    title: "A recording of June's voice"
    nameFilters: ["Recordings (*.wav *.mp3 *.m4a *.ogg *.opus *.flac *.aac *.mp4 *.mkv *.webm *.mov)", "All files (*)"]
    onAccepted: page.voice.read(page.shell.pathsOf([selectedFile])[0] ?? "")
  }
}
