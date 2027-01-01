// The floor's patrol rail: the clankers that want the user hover at its left with their marks, the ones at work
// pace their own lanes across the middle, and the latest resting sessions settle low on the right with their eyes shut.
// Each opens what it is for: a session its terminal, a waiting task its page (picked). With reduced motion asked for,
// or while hidden, the walkers stand still in their lanes. Crowded, the sides fan together and the walkers that still
// lack a lane stand side by side (board.mjs railFit).
import QtQuick
import "board.mjs" as Board
import "clankers.mjs" as Clankers

Item {
  id: rail
  // agentsView's rail: { move, walk, rest }, each a list of { figure, key, name, harness, mood, mark, task, link }.
  property var heads: ({ move: [], walk: [], rest: [] })
  property bool moving: Qt.styleHints.accessibility.motionPreference !== 1 && visible
  signal picked(var head)
  implicitHeight: Theme.railHeight

  readonly property real size: 40
  readonly property real gap: 10
  readonly property real ground: height - 16
  readonly property var walk: heads.walk ?? []
  readonly property bool hasMovingHeads: (heads.move ?? []).some(h => h.mood !== "rest") || walk.length > 0
  property real clockMs: 0
  Timer {
    // Step ambient bob and patrol motion at 25 FPS instead of monitor vsync (160 Hz on 4K).
    interval: 40
    repeat: true
    running: rail.moving && rail.hasMovingHeads && rail.Window.visibility !== Window.Hidden
    onTriggered: rail.clockMs += interval
  }
  // Where each fits (board.mjs railFit): the sides' step, the middle the walkers pace, right of the waiting ones and
  // left of the resting ones, and whether they pace or stand.
  readonly property var fit: Board.railFit({ width: width - 4, head: size, gap: gap, margin: 16, move: (heads.move ?? []).length, walk: walk.length, rest: (heads.rest ?? []).length })

  // The rule under it, as the desk's keys and June's rail have theirs.
  Rectangle { x: 0; y: rail.height - height; width: rail.width; height: Theme.consoleStyle ? 1 : 2; color: Theme.consoleStyle ? Theme.edge : Theme.rule }

  // A single set of figures survives changes of group and fresh snapshots. Keep the pick payload current
  // even when neither the lane nor the motion changes.
  property var figures: []
  property bool filled: false
  /** The figure of IDENTITY on its way down to a card, where it was: { x, y, facing }, null where there is none to go. `home` has it back. */
  function lend(identity) {
    const h = moving ? figures.find(f => f.identity === identity) : null;
    if (!h || h.lent) return null;
    h.lent = true;
    return { x: h.x, y: h.y, facing: h.facing };
  }
  function home(identity) { figures.find(f => f.identity === identity)?.back(); }
  // While one comes up from under the rule or goes down there.
  property int clipped: 0
  clip: clipped > 0
  function layout() {
    const next = [];
    function place(spec, i, base, travel, named) {
      const id = spec.figure ?? spec.key;
      const old = figures.find(h => h.identity === id);
      const h = old ?? figure.createObject(rail, { identity: id, spec: spec });
      h.place(spec, i, base + 2, travel, named, !old);
      if (!old && filled && moving && spec.mood !== "work") h.climb();
      next.push(h);
    }
    (heads.move ?? []).forEach((h, i) => place(h, i, fit.step * i, 0, fit.named));
    const rest = heads.rest ?? [];
    rest.forEach((h, i) => place(h, i, width - 4 - size - fit.restStep * (rest.length - 1 - i), 0, fit.named));
    walk.forEach((h, i) => place(h, i, fit.walkStart + fit.walkStep * i,
      fit.pace ? Math.max(0, fit.lane - size - 8) : 0, fit.walkNamed));
    for (const h of figures) if (!next.includes(h)) h.leave();
    figures = next;
    filled = moving && next.length > 0;
  }
  onFitChanged: Qt.callLater(layout)
  onHeadsChanged: Qt.callLater(layout)
  onMovingChanged: Qt.callLater(layout)
  Component.onCompleted: layout()

  Component {
    id: figure
    Item {
      id: head
      required property string identity
      required property var spec
      property int index: 0
      property real base: 0
      property real travel: 0
      property real walkMs: 0
      property bool switching: false
      property real start: 0
      property real progress: 1
      readonly property bool flying: progress < 1
      // Asleep, it wakes before it goes anywhere.
      property int wakes: 0
      // Away to the card of what it asks (AgentsBoard.qml), and back up from under the rule.
      property bool lent: false
      property real under: 0
      visible: !lent
      NumberAnimation { id: climbs; target: head; property: "under"; from: rail.size + 24; to: 0; duration: 420; easing.type: Easing.OutBack; easing.overshoot: 1.2; onRunningChanged: rail.clipped += running ? 1 : -1 }
      NumberAnimation { id: sinks; target: head; property: "under"; to: rail.size + 24; duration: 240; easing.type: Easing.InCubic; onFinished: { rail.clipped -= 1; head.destroy(); } }
      function climb() { climbs.restart(); }
      // No longer of the row: under the rule it goes, unless it is away already.
      function leave() { if (!rail.moving || lent) { destroy(); return; } enabled = false; climbs.stop(); rail.clipped += 1; sinks.start(); }
      function back() { if (!lent) return; lent = false; if (rail.moving) climb(); }
      readonly property real legMs: 9000 + index * 2300
      readonly property real phase: walkMs % (2 * legMs)
      readonly property real targetX: base + travel * (rail.moving ? (0.5 - 0.5 * Math.cos(Math.PI * phase / legMs)) : 0.5)
      readonly property int facing: flying && switching ? (targetX > start ? 1 : -1)
        : rail.moving && travel > 0 && (phase + Clankers.TURN_MS / 2) % (2 * legMs) < legMs ? 1 : -1
      x: Math.max(2, Math.min(rail.width - rail.size - 2, start + (targetX - start) * progress))
      y: rail.ground - rail.size - 4 + under
      z: flying ? 2 : spec.mood === "alert" ? -index : spec.mood === "work" ? 1 : 0
      function place(data, i, left, span, showName, fresh) {
        const before = fresh && data.mood === "work" ? rail.width - rail.size - 2 : x;
        const switchGroup = fresh || spec.mood !== data.mood;
        wakes = !fresh && spec.mood === "rest" && data.mood !== "rest" ? 620 : 0;
        const changed = switchGroup || base !== left || travel !== span || index !== i;
        spec = data;
        named = showName;
        if (!changed && rail.moving) return;
        flight.stop();
        index = i;
        base = left;
        travel = span;
        switching = switchGroup || (flying && switching);
        // Join halfway along the lane, already facing the next end.
        walkMs = legMs * (before < left + span / 2 ? 0.5 : 1.5);
        start = before;
        if (rail.moving && (!fresh || data.mood === "work") && Math.abs(targetX - before) > 1)
          flight.start();
        else progress = 1;
      }
      SequentialAnimation {
        id: flight
        PropertyAction { target: head; property: "progress"; value: 0 }
        PauseAnimation { duration: head.wakes }
        NumberAnimation { target: head; property: "progress"; from: 0; to: 1; duration: 720; easing.type: Easing.InOutCubic }
      }
      Connections {
        target: rail
        function onClockMsChanged() {
          if (head.travel > 0 && !head.flying && !head.hovered) head.walkMs += 40;
        }
      }
      // Working: a slow float. Wanting the user: a small jolt now and then. Resting: still.
      readonly property real bob: {
        if (!rail.moving || !spec || art.mood === "rest") return 0;
        if (art.mood === "alert") {
          const p = rail.clockMs % 2000;
          if (p < 140) return -5 * (0.5 - 0.5 * Math.cos(Math.PI * p / 140));
          if (p < 300) return -5 * (0.5 + 0.5 * Math.cos(Math.PI * (p - 140) / 160));
          return 0;
        }
        return -3 * (0.5 - 0.5 * Math.cos(Math.PI * 2 * (rail.clockMs % 2800) / 2800));
      }
      // It sinks as it nods off, and comes up as it wakes.
      property real sunk: art.mood === "rest" ? 5 : 0
      Behavior on sunk { enabled: rail.moving; NumberAnimation { duration: 700; easing.type: Easing.InOutSine } }
      // Fanned or standing close, the names would sit on each other: put away.
      property bool named: true
      // Under the pointer it holds still, so a walker can be clicked.
      readonly property bool hovered: hoverHead.hovered
      width: rail.size; height: rail.size + 16
      HoverHandler { id: hoverHead }
      Clanker {
        id: art
        anchors.horizontalCenter: parent.horizontalCenter
        y: head.bob + head.sunk
        size: rail.size
        harness: head.spec.harness ?? "other"
        mood: head.flying && head.switching ? "work" : head.spec.mood
        mark: head.flying && head.switching ? "" : (head.spec.mark ?? "")
        markColor: head.spec.mark === "?" ? Theme.accent : Theme.tone("TODO")
        facing: head.facing
        claws: false
      }
      Words {
        id: label
        visible: head.named && !head.flying
        width: rail.size
        horizontalAlignment: Text.AlignHCenter
        font.letterSpacing: 0
        fontSizeMode: Text.HorizontalFit
        minimumPixelSize: 8
        elide: Text.ElideRight
        anchors.horizontalCenter: parent.horizontalCenter
        y: rail.size + 2
        role: "label"
        text: head.spec.name ?? ""
        color: head.spec.mood === "alert" ? Theme.pageInk : Theme.muted
      }
      TapHandler { onTapped: rail.picked(head.spec) }
      property var hintPress: () => rail.picked(head.spec)
      HoverHandler { cursorShape: Qt.PointingHandCursor }
    }
  }
  Dozing { visible: (rail.heads.move ?? []).length + rail.walk.length + (rail.heads.rest ?? []).length === 0; anchors.centerIn: parent; text: "The floor is quiet." }
}
