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
        font.pixelSize: 42; color: "#e4e8f2"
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
    Rectangle {
      anchors.horizontalCenter: parent.horizontalCenter
      width: extText.implicitWidth + 28; height: 34; radius: 17; color: "#ffffff"
      Text { id: extText; anchors.centerIn: parent; text: "open in browser"; color: "#1b1a1f"; font.pixelSize: 13; font.bold: true }
      MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.external(root.source) }
    }
  }

  // Playback control bar.
  Rectangle {
    id: controls
    visible: !root.failed
    anchors { left: parent.left; right: parent.right; bottom: parent.bottom }
    height: 44
    color: Qt.rgba(0.08, 0.09, 0.13, 0.92)

    Row {
      anchors { fill: parent; leftMargin: 10; rightMargin: 10 }
      spacing: 10

      Rectangle {
        width: 32; height: 32; radius: 16; anchors.verticalCenter: parent.verticalCenter
        color: playArea.containsMouse ? Qt.rgba(1, 1, 1, 0.16) : Qt.rgba(1, 1, 1, 0.08)
        Text { anchors.centerIn: parent; text: root.playing ? "⏸" : "▶"; color: "#e4e8f2"; font.pixelSize: 14 }
        MouseArea { id: playArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: root.togglePlay() }
      }

      Text {
        id: timeLabel
        anchors.verticalCenter: parent.verticalCenter
        text: root.formatTime(player.position) + " / " + root.formatTime(player.duration)
        color: "#b8c0d2"; font.family: "CommitMono"; font.pixelSize: 12
      }

      Item {
        id: scrub
        anchors.verticalCenter: parent.verticalCenter
        width: Math.max(60, controls.width - 20 - 32 - timeLabel.implicitWidth - 32 - 32 - 40)
        height: 28
        Rectangle {
          anchors.verticalCenter: parent.verticalCenter
          width: parent.width; height: 5; radius: 2.5
          color: Qt.rgba(1, 1, 1, 0.18)
          Rectangle {
            width: parent.width * root.progress
            height: parent.height; radius: parent.radius
            color: "#89b4fa"
          }
        }
        Rectangle {
          x: Math.max(0, Math.min(parent.width - width, parent.width * root.progress - width / 2))
          anchors.verticalCenter: parent.verticalCenter
          width: 12; height: 12; radius: 6
          color: "#e4e8f2"
        }
        MouseArea {
          anchors.fill: parent; cursorShape: Qt.PointingHandCursor
          onPressed: mouse => root.seekFraction(mouse.x / Math.max(1, width))
          onPositionChanged: mouse => { if (pressed) root.seekFraction(mouse.x / Math.max(1, width)); }
        }
      }

      Rectangle {
        id: loopBtn
        property bool looping: true
        width: 32; height: 32; radius: 16; anchors.verticalCenter: parent.verticalCenter
        color: looping ? Qt.rgba(0.54, 0.71, 0.98, 0.25) : loopArea.containsMouse ? Qt.rgba(1, 1, 1, 0.14) : "transparent"
        Text { anchors.centerIn: parent; text: "↻"; color: loopBtn.looping ? "#89b4fa" : "#8a93a5"; font.pixelSize: 15 }
        MouseArea { id: loopArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: loopBtn.looping = !loopBtn.looping }
      }

      Rectangle {
        width: 32; height: 32; radius: 16; anchors.verticalCenter: parent.verticalCenter
        color: muteArea.containsMouse ? Qt.rgba(1, 1, 1, 0.14) : "transparent"
        Text { anchors.centerIn: parent; text: audioOut.muted ? "🔇" : "🔊"; color: "#e4e8f2"; font.pixelSize: 14 }
        MouseArea { id: muteArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: audioOut.muted = !audioOut.muted }
      }
    }
  }
}
