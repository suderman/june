// The floor's patrol rail: the clankers that want the user hover at its left with their marks, the ones at work
// pace their own lanes across the middle, and named clankers at rest settle low on the right with their eyes shut.
// Each opens what it is for: a session its terminal, a waiting task its page (picked). With reduced motion asked for,
// or while hidden, the walkers stand still in their lanes.
import QtQuick

Item {
  id: rail
  // agentsView's rail: { move, walk, rest }, each a list of { key, name, harness, mood, mark, task, link }.
  property var heads: ({ move: [], walk: [], rest: [] })
  property bool moving: Qt.styleHints.accessibility.motionPreference !== 1 && visible
  signal picked(var head)
  implicitHeight: Theme.railHeight

  readonly property real size: 40
  readonly property real ground: height - 16
  // The middle the walkers pace: right of the waiting ones, left of the resting ones.
  readonly property real laneStart: moveRow.width + 24
  readonly property real laneEnd: width - restRow.width - 24 - size
  readonly property var walk: heads.walk ?? []

  // The rule under it, as the desk's keys and June's rail have theirs.
  Rectangle { x: 0; y: rail.height - height; width: rail.width; height: Theme.consoleLook ? 1 : 2; color: Theme.consoleLook ? Theme.edge : Theme.rule }

  component Head: Item {
    id: head
    property var spec
    property int facing: 1
    property real bob: 0
    // Under the pointer it holds still, so a walker can be clicked.
    readonly property bool hovered: hoverHead.hovered
    width: Math.max(rail.size, label.implicitWidth); height: rail.size + 16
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
      anchors.horizontalCenter: parent.horizontalCenter
      y: rail.size + 2
      role: "label"
      text: head.spec.name ?? ""
      color: head.spec.mood === "alert" ? Theme.pageInk : Theme.muted
    }
    TapHandler { onTapped: rail.picked(head.spec) }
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
    spacing: 10
    Repeater { model: rail.heads.move ?? []; delegate: Head { required property var modelData; spec: modelData } }
  }
  Row {
    id: restRow
    anchors.right: parent.right; anchors.rightMargin: 2
    y: rail.ground - rail.size - 4
    spacing: 8
    Repeater { model: rail.heads.rest ?? []; delegate: Head { required property var modelData; spec: modelData } }
  }
  // Each walker has its own lane, so two never cross: the middle split evenly, the walker pacing its share.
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
      x: from + (to - from) * t
      y: rail.ground - rail.size - 4
      facing: forward ? 1 : -1
      property bool forward: true
      SequentialAnimation on t {
        running: rail.moving && walker.to > walker.from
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
