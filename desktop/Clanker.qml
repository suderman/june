// A small clanker, for the boards and rails: the set's painted one, which turns round to face the way it goes (clankers.mjs
// smallClanker), or, where no set has one, drawn here: a round hovering body with one
// large eye in its harness's colour, two claws, an antenna and a hover glow, drawn on a 64-unit square. A mark in its
// corner says what it needs: "!" blocked, "?" asking, "new" for review. At rest (`mood`) its lid is down. In neon it is
// drawn in its harness's light on a dark body; the console has no art, only a glyph that follows its mood.
import QtQuick
import "board.mjs" as Board
import "clankers.mjs" as Clankers

Item {
  id: clanker

  property string harness: "other"
  property string mark: ""
  // How it holds itself on the floor: "work", "alert" (it wants the user), or "rest" (its eye shut).
  property string mood: "work"
  property color markColor: "#b3311f"
  property bool claws: true
  property real size: 40
  // The way it faces when nobody is wanted: 1 right, -1 left. The one on show (`chosen`), and one that wants the user, face them.
  property int facing: -1
  property bool chosen: false
  readonly property int way: chosen || mark !== "" || mood === "alert" ? 0 : facing
  // It turns round on the spot: in its set's drawings (clankers.mjs clankerTurn, their easing drawn in), or, between left and
  // right without them, by narrowing. `turn` goes through the strip, or from way to way.
  property int was: way
  property var strip: null
  property real turn: way
  property bool made: false
  readonly property bool narrowing: spin.running && strip === null
  readonly property bool rounding: spin.running && round.status === Loader.Ready && round.item.ready
  Component.onCompleted: { was = way; made = true; }
  onWayChanged: {
    if (!made || way === was) return;
    const before = strip, at = turn, running = spin.running;
    spin.stop();
    strip = Theme.consoleStyle ? null : Clankers.clankerTurn(Theme.clankers, harness, mood, claws, was, way);
    if (Qt.styleHints.accessibility.motionPreference === 1 || strip === null && was * way === 0) { was = way; strip = null; return; }
    // Called back halfway, it goes back from where it is.
    spin.from = running && before && strip && before.url === strip.url ? at : strip ? strip.from : was;
    spin.to = strip ? strip.to : way;
    spin.duration = strip ? strip.ms : 260;
    spin.easing.type = strip ? Easing.Linear : Easing.InOutSine;
    was = way;
    // There before the strip shows: a frame of the place it was last left at is a frame of nothing.
    turn = spin.from;
    spin.start();
  }
  NumberAnimation { id: spin; target: clanker; property: "turn" }
  readonly property string painted: Theme.consoleStyle ? "" : Clankers.smallClanker(Theme.clankers, harness, mark !== "" ? "alert" : mood, claws, narrowing ? (turn > 0 ? 1 : -1) : way)

  width: size
  height: size

  readonly property var colours: Board.HARNESS[harness] ?? Board.HARNESS.other

  Text {
    visible: Theme.consoleStyle
    anchors.verticalCenter: parent.verticalCenter
    text: clanker.mood === "rest" ? "(-)" : clanker.mood === "alert" ? "(" + (clanker.mark !== "" ? clanker.mark : "!") + ")" : "(o)"
    font.family: "monospace"; font.pixelSize: 11; font.bold: true
    color: clanker.mood === "alert" ? clanker.markColor : clanker.mood === "rest" ? Theme.muted : Theme.pageInk
  }
  Image {
    id: art
    visible: !Theme.consoleStyle && status === Image.Ready
    // Held out of sight, not hidden, while it turns: the drawn one below asks whether it is there.
    opacity: clanker.rounding ? 0 : 1
    anchors.fill: parent
    source: clanker.painted
    // Read at twice the pixels it is shown at, which halve cleanly; shrunk from its full size it came out soft.
    sourceSize.width: Math.round(clanker.size * 2 * Screen.devicePixelRatio)
    smooth: true
    transform: Scale { origin.x: art.width / 2; xScale: clanker.narrowing ? Math.max(0.2, Math.abs(clanker.turn)) : 1 }
  }
  Loader {
    id: round
    anchors.fill: parent
    active: clanker.strip !== null
    opacity: clanker.rounding ? 1 : 0
    sourceComponent: Item {
      readonly property bool ready: film.status === Image.Ready
      clip: true
      Image {
        id: film
        readonly property int drawings: clanker.strip?.drawings ?? 1
        x: -Math.round(clanker.turn * (drawings - 1)) * clanker.width
        width: clanker.width * drawings; height: clanker.height
        source: clanker.strip?.url ?? ""
        sourceSize.width: Math.round(clanker.size * 2 * Screen.devicePixelRatio) * drawings
        smooth: true
      }
    }
  }
  Canvas {
    id: canvas
    visible: !Theme.consoleStyle && !art.visible
    // Drawn at twice its size and shown at half: the canvas keeps whole-number pixel ratios, so on a display scaled
    // by 1.33 its art was stretched and soft (Jon, 2026-12-10); shrinking a sharper drawing keeps it crisp.
    width: clanker.width * 2
    height: clanker.height * 2
    scale: 0.5
    transformOrigin: Item.TopLeft
    smooth: true
    antialiasing: true
    onPaint: {
      const ctx = getContext("2d");
      ctx.reset();
      ctx.scale(width / 64, height / 64);
      const neon = Theme.neon;
      const ink = neon ? Theme.harnessTone(clanker.harness) : "#1b1a1f";
      ctx.lineWidth = 2.5;
      ctx.lineCap = "round";
      ctx.strokeStyle = ink;
      // The hover glow under it.
      ctx.globalAlpha = neon ? 0.55 : 0.4;
      ctx.fillStyle = clanker.colours.eye;
      ctx.beginPath(); ctx.ellipse(17, 56, 30, 6); ctx.fill();
      ctx.globalAlpha = 1;
      // Antenna and its tip.
      ctx.beginPath(); ctx.moveTo(32, 11); ctx.lineTo(32, 5); ctx.stroke();
      ctx.beginPath(); ctx.arc(32, 5, 3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      if (clanker.claws) {
        ctx.beginPath(); ctx.moveTo(13, 30); ctx.quadraticCurveTo(6, 35, 9, 44); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(51, 30); ctx.quadraticCurveTo(58, 35, 55, 44); ctx.stroke();
      }
      // Body, band, and the one large eye; neon adds a halo round the body.
      if (neon) { ctx.globalAlpha = 0.18; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(32, 31, 23, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1; ctx.lineWidth = 2.5; }
      ctx.fillStyle = neon ? "#2a2347" : "#f3e3d3";
      ctx.beginPath(); ctx.arc(32, 31, 20, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = clanker.colours.band;
      ctx.beginPath(); ctx.ellipse(17, 40.5, 30, 9); ctx.fill(); ctx.stroke();
      const eyeX = 32 + 2.5 * (clanker.facing < 0 ? -1 : 1);
      const glintX = eyeX - 2.5 * (clanker.facing < 0 ? -1 : 1);
      ctx.fillStyle = neon ? "#0e0b18" : ink;
      ctx.beginPath(); ctx.arc(eyeX, 28, 10, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = clanker.colours.eye;
      ctx.beginPath(); ctx.arc(eyeX, 28, 7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#fffcf5";
      ctx.beginPath(); ctx.arc(glintX, 25, 2.2, 0, Math.PI * 2); ctx.fill();
      // At rest its lid comes down over the eye.
      if (clanker.mood === "rest") {
        ctx.fillStyle = neon ? "#2a2347" : "#f3e3d3";
        ctx.beginPath(); ctx.arc(eyeX, 28, 10.5, Math.PI, 0); ctx.lineTo(eyeX + 10.5, 30); ctx.lineTo(eyeX - 10.5, 30); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(eyeX - 10, 30); ctx.lineTo(eyeX + 10, 30); ctx.stroke();
      }
    }
  }
  onHarnessChanged: canvas.requestPaint()
  onClawsChanged: canvas.requestPaint()
  onFacingChanged: canvas.requestPaint()
  onMoodChanged: canvas.requestPaint()
  onWidthChanged: canvas.requestPaint()
  Connections { target: Theme; function onDarkChanged() { canvas.requestPaint(); } function onConsoleStyleChanged() { canvas.requestPaint(); } }

  // The console's glyph carries the mark itself.
  Rectangle {
    visible: clanker.mark !== "" && !Theme.consoleStyle
    anchors.right: parent.right
    anchors.top: parent.top
    anchors.rightMargin: -6
    anchors.topMargin: -6
    height: 18
    width: Math.max(18, markText.implicitWidth + 8)
    radius: 9
    color: clanker.markColor
    Text {
      id: markText
      anchors.centerIn: parent
      text: clanker.mark
      color: "#fffcf5"
      font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 11
    }
  }
}
