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
  readonly property int way: cheering || chosen || mark !== "" || mood === "alert" ? 0 : facing
  // It gets from how it stands to how it should (`pose`) by what its set draws: it turns, looks up, nods off, wakes and puts
  // a hand up, one after another, and called back it goes on from the drawing it is at (clankers.mjs clankerRoute). Never by
  // squeezing a flat picture (Jon, 2027-01-01). Without the drawings it is simply there.
  function posed() { return Clankers.clankerPose(cheering || mark !== "" ? "alert" : mood, way); }
  property string pose: ""
  property string stood: ""
  property var route: []
  property int leg: 0
  property real turn: 0
  property bool made: false
  property bool rounding: false
  // One that is made anew with its row knows by SLOT, in the owner's MEMORY, how it stood before, and goes on from there.
  property var memory: null
  property string slot: ""
  Component.onCompleted: {
    const was = memory ? memory[slot] : undefined;
    pose = posed();
    look = way;
    made = true;
    if (was !== undefined && was !== pose && !Theme.consoleStyle) { stood = was; goes(); } else stood = pose;
    if (memory) memory[slot] = pose;
  }
  // A job done: it puts its hand up and hops, twice.
  property real hop: 0
  property bool cheering: false
  function cheer() { if (Qt.styleHints.accessibility.motionPreference !== 1) hops.restart(); }
  SequentialAnimation {
    id: hops
    PropertyAction { target: clanker; property: "cheering"; value: true }
    PauseAnimation { duration: 420 }
    SequentialAnimation {
      loops: 2
      NumberAnimation { target: clanker; property: "hop"; to: -clanker.size * 0.34; duration: 150; easing.type: Easing.OutQuad }
      NumberAnimation { target: clanker; property: "hop"; to: 0; duration: 170; easing.type: Easing.InQuad }
    }
    PauseAnimation { duration: 500 }
    PropertyAction { target: clanker; property: "cheering"; value: false }
  }
  transform: Translate { y: clanker.hop }
  onHarnessChanged: { land(); canvas.requestPaint(); }
  onClawsChanged: { land(); canvas.requestPaint(); }
  // Its mood and its way change one after the other: once both have, it goes.
  onMoodChanged: if (made) soon.restart()
  onMarkChanged: if (made) soon.restart()
  onWayChanged: if (made) soon.restart()
  onCheeringChanged: if (made) soon.restart()
  // (Timers, since they go with it: a later call to one whose row has gone is an error.)
  Timer { id: soon; interval: 0; onTriggered: clanker.aim() }
  Timer { id: step; interval: 0; onTriggered: if (!spin.running) { if (clanker.rounding) clanker.next(); else clanker.begin(); } }
  function aim() {
    const to = posed();
    if (to === pose) return;
    pose = to;
    if (memory) memory[slot] = pose;
    goes();
  }
  function goes() {
    if (way !== 0) look = way;
    const at = route.length ? { move: route[leg], turn: turn } : stood;
    const next = Theme.consoleStyle || Qt.styleHints.accessibility.motionPreference === 1 ? null : Clankers.clankerRoute(Theme.clankers, harness, claws, at, pose);
    spin.stop();
    if (!next || next.length === 0) { land(); return; }
    // There before the strip shows: a frame of the place it was last left at is a frame of nothing.
    leg = 0;
    turn = next[0].from;
    films.loaded = 0;
    route = next;
    begin();
  }
  // A drawing that could not be read.
  property bool fails: false
  function begin() {
    if (fails) { fails = false; land(); return; }
    if (spin.running || !route.length || films.count !== route.length || films.loaded < route.length) return;
    rounding = true;
    play();
  }
  function land() { spin.stop(); stood = pose; rounding = false; leg = 0; route = []; }
  function play() {
    const m = route[leg];
    // The still it ends as loads behind the last drawing.
    stood = route[route.length - 1].end;
    turn = m.from;
    spin.from = m.from; spin.to = m.to;
    spin.duration = Math.max(1, m.ms * Math.abs(m.to - m.from));
    spin.start();
  }
  function next() {
    if (leg + 1 < route.length) { leg += 1; play(); }
    else if (art.status !== Image.Loading) { rounding = false; leg = 0; route = []; }
  }
  NumberAnimation { id: spin; target: clanker; property: "turn"; onFinished: step.restart() }
  readonly property string painted: {
    if (Theme.consoleStyle) return "";
    const at = stood.split(":");
    return Clankers.smallClanker(Theme.clankers, harness, at[0], claws, Number(at[1]));
  }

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
    onStatusChanged: if (status !== Image.Loading && clanker.rounding && !spin.running) step.restart()
  }
  Item {
    anchors.fill: parent
    clip: true
    opacity: clanker.rounding ? 1 : 0
    Repeater {
      id: films
      property int loaded: 0
      model: clanker.route
      delegate: Image {
        id: film
        required property var modelData
        required property int index
        visible: index === clanker.leg
        x: -Math.round(clanker.turn * (modelData.drawings - 1)) * clanker.width
        width: clanker.width * modelData.drawings; height: clanker.height
        source: modelData.url
        sourceSize.width: Math.round(clanker.size * 2 * Screen.devicePixelRatio) * modelData.drawings
        smooth: true
        property bool counted: false
        function count() {
          if (status === Image.Error) { clanker.fails = true; step.restart(); return; }
          if (counted || status !== Image.Ready) return;
          counted = true;
          films.loaded += 1;
          step.restart();
        }
        onStatusChanged: count()
        Component.onCompleted: count()
      }
    }
  }
  // Where nothing is painted: the drawn one's eye slides across and its lid comes down.
  property real look: -1
  property real lid: stood.startsWith("rest") ? 1 : 0
  Behavior on look { enabled: clanker.made; NumberAnimation { duration: 260; easing.type: Easing.InOutSine } }
  Behavior on lid { enabled: clanker.made; NumberAnimation { duration: 420; easing.type: Easing.InOutSine } }
  onLookChanged: canvas.requestPaint()
  onLidChanged: canvas.requestPaint()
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
      const eyeX = 32 + 2.5 * clanker.look;
      const glintX = eyeX - 2.5 * clanker.look;
      ctx.fillStyle = neon ? "#0e0b18" : ink;
      ctx.beginPath(); ctx.arc(eyeX, 28, 10, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = clanker.colours.eye;
      ctx.beginPath(); ctx.arc(eyeX, 28, 7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#fffcf5";
      ctx.beginPath(); ctx.arc(glintX, 25, 2.2, 0, Math.PI * 2); ctx.fill();
      // At rest its lid comes down over the eye.
      if (clanker.lid > 0.02) {
        const edge = 17.5 + 12.5 * clanker.lid, half = Math.sqrt(Math.max(0, 110 - (edge - 28) * (edge - 28)));
        ctx.fillStyle = neon ? "#2a2347" : "#f3e3d3";
        ctx.save();
        ctx.beginPath(); ctx.rect(0, 0, 64, edge); ctx.clip();
        ctx.beginPath(); ctx.arc(eyeX, 28, 10.5, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        ctx.beginPath(); ctx.moveTo(eyeX - half, edge); ctx.lineTo(eyeX + half, edge); ctx.stroke();
      }
    }
  }
  onWidthChanged: canvas.requestPaint()
  Connections { target: Theme; function onDarkChanged() { canvas.requestPaint(); } function onConsoleStyleChanged() { canvas.requestPaint(); } }

  // The console's glyph carries the mark itself.
  Badge {
    visible: there && !Theme.consoleStyle
    anchors { right: parent.right; top: parent.top; rightMargin: -6; topMargin: -6 }
    size: 18
    edged: false
    family: Theme.caption
    fill: clanker.markColor
    ink: "#fffcf5"
    text: clanker.mark
    memory: clanker.memory
    slot: clanker.slot + "!"
  }
}
