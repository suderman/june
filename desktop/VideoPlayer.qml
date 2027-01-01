// Inline video and audio playback via QtMultimedia (loaded lazily through a Loader so wrappers without
// qt6.qtmultimedia fall back cleanly to the browser play card).
import QtQuick
import QtMultimedia

Item {
  id: root
  // What plays: { url }, with `start` ({ at: ms, playing, muted }) when it goes on from where another player had it.
  property var entry: null
  property string source: ""
  property bool audioOnly: false
  property bool active: true
  signal external(string url)

  readonly property bool playing: player.playbackState === MediaPlayer.PlayingState
  readonly property bool failed: player.error !== MediaPlayer.NoError
  readonly property real progress: player.duration > 0 ? Math.max(0, Math.min(1, player.position / player.duration)) : 0

  // Whether it is meant to play, which is known before its file has loaded; and where it is still to go to, or -1.
  property bool going: false
  property real ahead: -1
  function load() {
    const url = String(entry?.url ?? ""), start = entry?.start ?? null;
    if (url === source && start === null) return;
    if (start !== null) audioOut.muted = start.muted === true;
    ahead = start?.at > 0 ? start.at : -1;
    source = url;
    seekAhead();
    if (url === "" || !active) return;
    going = start?.playing !== false;
    if (going) player.play(); else player.pause();
  }
  function seekAhead() {
    if (ahead < 0 || ![MediaPlayer.LoadedMedia, MediaPlayer.BufferingMedia, MediaPlayer.BufferedMedia].includes(player.mediaStatus)) return;
    player.position = ahead;
    ahead = -1;
  }
  function now() { return { at: Math.round(ahead >= 0 ? ahead : player.position), playing: going, muted: audioOut.muted }; }
  function rest() { going = false; player.pause(); }

  function togglePlay() {
    if (player.playbackState === MediaPlayer.PlayingState) rest();
    else {
      going = true;
      if (player.playbackState === MediaPlayer.StoppedState || (player.duration > 0 && player.position >= player.duration - 150)) {
        player.position = 0;
      }
      player.play();
    }
  }
  function seekFraction(f) {
    if (player.duration <= 0) return;
    player.position = Math.round(Math.max(0, Math.min(1, f)) * player.duration);
  }
  function seekBy(ms) {
    if (player.duration <= 0) return;
    player.position = Math.max(0, Math.min(player.duration, player.position + ms));
  }
  function formatTime(ms) {
    const total = Math.max(0, Math.floor((ms || 0) / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m + ":" + (s < 10 ? "0" : "") + s;
  }

  onActiveChanged: if (!active) rest()
  onEntryChanged: load()
  Component.onDestruction: player.stop()

  MediaPlayer {
    id: player
    source: root.source
    onMediaStatusChanged: { root.seekAhead(); if (mediaStatus === MediaPlayer.EndOfMedia) root.going = false; }
    loops: loopBtn.looping ? MediaPlayer.Infinite : 1
    videoOutput: root.audioOnly ? null : video
    audioOutput: AudioOutput { id: audioOut; muted: false; volume: 1.0 }
  }

  VideoOutput {
    id: video
    visible: !root.audioOnly && !root.failed
    anchors { top: parent.top; left: parent.left; right: parent.right; bottom: controls.top }
    fillMode: VideoOutput.PreserveAspectFit
  }

  // Audio-only card.
  Column {
    visible: root.audioOnly && !root.failed
    anchors.centerIn: parent
    anchors.verticalCenterOffset: -controls.height / 2
    spacing: 12
    Rectangle {
      anchors.horizontalCenter: parent.horizontalCenter
      width: 112; height: 112; radius: 56
      color: "#222536"; border.color: "#454c68"; border.width: 2
      Text {
        anchors.centerIn: parent
        text: root.playing ? "⏸" : "♪"
        font.pixelSize: 42; color: Theme.surfaceInk
      }
      MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.togglePlay() }
    }
  }

  // Click video surface to play/pause.
  MouseArea {
    visible: !root.audioOnly && !root.failed
    anchors.fill: video
    cursorShape: Qt.PointingHandCursor
    onClicked: root.togglePlay()
  }

  // Error fallback.
  Column {
    visible: root.failed
    anchors.centerIn: parent
    spacing: 12
    Text {
      anchors.horizontalCenter: parent.horizontalCenter
      text: "Could not play here (" + (player.errorString || "unsupported format") + ")."
      color: "#d7dbe3"; font.pixelSize: 14
    }
    TaskTool {
      anchors.horizontalCenter: parent.horizontalCenter
      label: "Open in browser"; symbol: "globe"
      Rectangle { anchors.fill: parent; z: -1; radius: 6; color: Theme.surface }
      onClicked: root.external(root.source)
    }
  }

  // Playback control bar.
  Rectangle {
    id: controls
    visible: !root.failed
    anchors { left: parent.left; right: parent.right; bottom: parent.bottom }
    height: 44
    color: Theme.surface

    Row {
      anchors { fill: parent; leftMargin: 10; rightMargin: 10 }
      spacing: 10

      TaskTool {
        anchors.verticalCenter: parent.verticalCenter
        symbol: root.playing ? "⏸" : "▶"
        label: root.playing ? "Pause" : "Play"
        onClicked: root.togglePlay()
      }

      Text {
        id: timeLabel
        anchors.verticalCenter: parent.verticalCenter
        text: root.formatTime(player.position) + " / " + root.formatTime(player.duration)
        visible: controls.width >= 340
        color: Theme.surfaceInk; font.family: Theme.caption; font.pixelSize: 12
      }

      Item {
        id: scrub
        anchors.verticalCenter: parent.verticalCenter
        width: Math.max(0, controls.width - 20 - 3 * 36 - (timeLabel.visible ? timeLabel.implicitWidth + 40 : 30))
        height: 40
        Accessible.role: Accessible.Slider
        Accessible.name: "Seek"
        Accessible.onIncreaseAction: root.seekBy(5000)
        Accessible.onDecreaseAction: root.seekBy(-5000)
        Rectangle {
          anchors.verticalCenter: parent.verticalCenter
          width: parent.width; height: 5; radius: 2.5
          color: Theme.rule
          Rectangle {
            width: parent.width * root.progress
            height: parent.height; radius: parent.radius
            color: Theme.accent
          }
        }
        Rectangle {
          x: Math.max(0, Math.min(parent.width - width, parent.width * root.progress - width / 2))
          anchors.verticalCenter: parent.verticalCenter
          width: 12; height: 12; radius: 6
          color: Theme.surfaceInk
        }
        MouseArea {
          anchors.fill: parent; cursorShape: Qt.PointingHandCursor
          onPressed: mouse => root.seekFraction(mouse.x / Math.max(1, width))
          onPositionChanged: mouse => { if (pressed) root.seekFraction(mouse.x / Math.max(1, width)); }
        }
      }

      TaskTool {
        id: loopBtn
        property bool looping: true
        anchors.verticalCenter: parent.verticalCenter
        label: looping ? "Disable loop" : "Loop"
        symbol: "↻"
        Rectangle { anchors.fill: parent; radius: 6; z: -1; color: loopBtn.looping ? Qt.alpha(Theme.accent, 0.25) : "transparent" }
        onClicked: looping = !looping
      }
      TaskTool {
        anchors.verticalCenter: parent.verticalCenter
        label: audioOut.muted ? "Unmute" : "Mute"
        symbol: audioOut.muted ? "🔇" : "🔊"
        onClicked: audioOut.muted = !audioOut.muted
      }
    }
  }
}
