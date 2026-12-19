// The floor's patrol rail: the clankers that want the user hover at its left with their marks, the ones at work
// pace their own lanes across the middle, and the latest resting sessions settle low on the right with their eyes shut.
// Each opens what it is for: a session its terminal, a waiting task its page (picked). With reduced motion asked for,
// or while hidden, the walkers stand still in their lanes. Crowded, the sides fan together and the walkers that still
// lack a lane stand side by side (board.mjs railFit).
import QtQuick
import "board.mjs" as Board

Item {
  id: rail
  // agentsView's rail: { move, walk, rest }, each a list of { key, name, harness, mood, mark, task, link }.
  property var heads: ({ move: [], walk: [], rest: [] })
  property bool moving: Qt.styleHints.accessibility.motionPreference !== 1 && visible
  signal picked(var head)
  implicitHeight: Theme.railHeight

  readonly property real size: 40
  readonly property real gap: 10
  readonly property real ground: height - 16
  readonly property var walk: heads.walk ?? []
  // Where each fits (board.mjs railFit): the sides' step, the middle the walkers pace, right of the waiting ones and
  // left of the resting ones, and whether they pace or stand.
  readonly property var fit: Board.railFit({ width: width - 4, head: size, gap: gap, margin: 16, move: (heads.move ?? []).length, walk: walk.length, rest: (heads.rest ?? []).length })
  readonly property real laneStart: fit.laneStart + 2
  readonly property real laneEnd: fit.laneEnd + 2 - size

  // The rule under it, as the desk's keys and June's rail have theirs.
  Rectangle { x: 0; y: rail.height - height; width: rail.width; height: Theme.consoleStyle ? 1 : 2; color: Theme.consoleStyle ? Theme.edge : Theme.rule }

  component Head: Item {
    id: head
    property var spec
    property int facing: 1
    property real bob: 0
    // Fanned or standing close, the names would sit on each other: put away.
    property bool named: true
    // Under the pointer it holds still, so a walker can be clicked.
    readonly property bool hovered: hoverHead.hovered
    width: named ? Math.max(rail.size, label.implicitWidth) : rail.size; height: rail.size + 16
    HoverHandler { id: hoverHead }
    Clanker {
      id: art
      anchors.horizontalCenter: parent.horizontalCenter
      y: head.bob + (head.spec.mood === "rest" ? 5 : 0)
      size: rail.size
      harness: head.spec.harness ?? "other"
      mood: head.spec.mood ?? "work"
      mark: head.spec.mark ?? ""
      markColor: head.spec.mark === "?" ? Theme.accent : Theme.tone("TODO")
      facing: head.facing
      claws: true
    }
    Words {
      id: label
      visible: head.named
      anchors.horizontalCenter: parent.horizontalCenter
      y: rail.size + 2
      role: "label"
      text: head.spec.name ?? ""
      color: head.spec.mood === "alert" ? Theme.pageInk : Theme.muted
    }
    TapHandler { onTapped: rail.picked(head.spec) }
    property var hintPress: () => rail.picked(head.spec)
    HoverHandler { cursorShape: Qt.PointingHandCursor }
    // Working: a slow float. Wanting the user: a small jolt now and then. Resting: still.
    SequentialAnimation on bob {
      running: rail.moving && head.spec.mood !== "rest"
      loops: Animation.Infinite
      NumberAnimation { to: head.spec.mood === "alert" ? -5 : -3; duration: head.spec.mood === "alert" ? 140 : 1400; easing.type: Easing.InOutSine }
      NumberAnimation { to: 0; duration: head.spec.mood === "alert" ? 160 : 1400; easing.type: Easing.InOutSine }
      PauseAnimation { duration: head.spec.mood === "alert" ? 1700 : 0 }
    }
  }

  Row {
    id: moveRow
    x: 2; y: rail.ground - rail.size - 4
    spacing: rail.fit.named ? rail.gap : rail.fit.step - rail.size
    Repeater { model: rail.heads.move ?? []; delegate: Head { required property var modelData; spec: modelData; named: rail.fit.named } }
  }
  Row {
    id: restRow
    anchors.right: parent.right; anchors.rightMargin: 2
    y: rail.ground - rail.size - 4
    spacing: rail.fit.named ? rail.gap : rail.fit.step - rail.size
    Repeater { model: rail.heads.rest ?? []; delegate: Head { required property var modelData; spec: modelData; named: rail.fit.named } }
  }
  // Each walker has its own lane, so two never cross: the middle split evenly, the walker pacing its share; with lanes
  // narrower than a head, they stand side by side in the middle.
  Repeater {
    model: rail.walk
    delegate: Head {
      id: walker
      required property var modelData
      required property int index
      spec: modelData
      readonly property real span: Math.max(0, rail.laneEnd - rail.laneStart)
      readonly property real laneWidth: rail.walk.length > 0 ? span / rail.walk.length : 0
      readonly property real from: rail.laneStart + index * laneWidth
      readonly property real to: from + Math.max(0, laneWidth - rail.size - 8)
      property real t: 0.5
      named: rail.fit.walkNamed
      x: rail.fit.pace ? from + (to - from) * t : 2 + rail.fit.walkStart + index * rail.fit.walkStep
      y: rail.ground - rail.size - 4
      facing: forward ? 1 : -1
      property bool forward: true
      SequentialAnimation on t {
        running: rail.moving && rail.fit.pace && walker.to > walker.from
        paused: running && walker.hovered
        loops: Animation.Infinite
        ScriptAction { script: walker.forward = true }
        NumberAnimation { from: 0; to: 1; duration: 9000 + walker.index * 2300; easing.type: Easing.InOutSine }
        ScriptAction { script: walker.forward = false }
        NumberAnimation { from: 1; to: 0; duration: 9000 + walker.index * 2300; easing.type: Easing.InOutSine }
      }
    }
  }
  Words {
    visible: (rail.heads.move ?? []).length + rail.walk.length + (rail.heads.rest ?? []).length === 0
    anchors.centerIn: parent
    role: "lettering"
    text: "The floor is quiet."
    color: Theme.muted
  }
}
