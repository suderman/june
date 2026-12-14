// A sideways swipe on the bar at a page's bottom (Jon, 2026-12-14): two fingers on a trackpad, or one on a touch
// screen. It lies over the bar and takes nothing else, so words, clicks and up-and-down scrolling go through. The page
// says what is next (STEP 1) and before (-1), and whether there is one (CAN): its lenses, its sessions, its buffers.
// BAR follows the fingers in its own place, its next self coming in behind it; without a BAR the page moves its own by
// SHIFT, as the task sheet does with its two. Short of far or fast enough it springs back.
import QtQuick

Item {
  id: swipe
  property Item bar: null
  property var can: way => true
  signal step(int way)
  // A finger on words already written is for the words.
  property bool touch: true

  // How far the fingers have pulled, and how far the bar has moved with them: one bar's worth at most, and only a
  // little where there is nothing that way. SPEED is the pull's, in pixels a millisecond.
  property real pulled: 0
  property real speed: 0
  property real pulledAt: 0
  property real shift: 0
  property real span: width + 24
  function wayOf(x) { return x < 0 ? 1 : -1; }
  function pull(dx) {
    settle.stop();
    const now = Date.now();
    if (now - pulledAt > 120) speed = 0;
    const ms = Math.max(4, Math.min(40, now - pulledAt));
    speed = speed * 0.6 + dx / ms * 0.4;
    pulledAt = now;
    pulled += dx;
    shift = can(wayOf(pulled)) ? Math.max(-span, Math.min(span, pulled)) : Math.max(-20, Math.min(20, pulled * 0.2));
  }
  function letGo() {
    const way = wayOf(pulled);
    const far = Math.abs(pulled);
    const fast = Date.now() - pulledAt < 80 && speed * -way > 0.5 && far > 24;
    if (pulled !== 0 && can(way) && (far > Math.min(160, span * 0.3) || fast)) {
      // What was coming in is now the bar, so its place is counted from there.
      swipe.step(way);
      shift += way * span;
    }
    pulled = 0; speed = 0;
    settle.restart();
  }
  NumberAnimation { id: settle; target: swipe; property: "shift"; to: 0; duration: Qt.styleHints.accessibility.motionPreference === 1 ? 0 : 220; easing.type: Easing.OutCubic }

  // The bar's picture while it moves, twice: the one leaving and the one coming, cut at the bar's own edges.
  Item {
    anchors.fill: parent
    clip: true
    visible: swipe.bar !== null && swipe.shift !== 0
    ShaderEffectSource {
      id: picture
      x: swipe.shift
      width: parent.width; height: parent.height
      sourceItem: parent.visible ? swipe.bar : null
      hideSource: parent.visible
    }
    ShaderEffectSource {
      x: swipe.shift + (swipe.shift < 0 ? swipe.span : -swipe.span)
      width: parent.width; height: parent.height
      sourceItem: picture.sourceItem
    }
  }

  WheelHandler {
    id: wheel
    target: null
    enabled: swipe.enabled
    orientation: Qt.Horizontal
    blocking: false
    acceptedDevices: PointerDevice.TouchPad | PointerDevice.Mouse
    // A gesture is sideways or it is not, from its first move.
    property int way: 0
    onWheel: event => {
      if (event.phase === Qt.NoScrollPhase) return;
      if (event.phase === Qt.ScrollEnd) { lift.stop(); if (way === 1) swipe.letGo(); way = 0; return; }
      const x = event.pixelDelta.x, y = event.pixelDelta.y;
      if (way === 0 && (x !== 0 || y !== 0)) way = Math.abs(x) > Math.abs(y) ? 1 : -1;
      if (way === 1) swipe.pull(x);
      lift.restart();
    }
  }
  Timer { id: lift; interval: 400; onTriggered: { if (wheel.way === 1) swipe.letGo(); wheel.way = 0; } }
  DragHandler {
    target: null
    enabled: swipe.enabled && swipe.touch
    acceptedDevices: PointerDevice.TouchScreen
    yAxis.enabled: false
    property real last: 0
    onActiveChanged: { if (active) { last = 0; swipe.pulled = 0; } else swipe.letGo(); }
    onActiveTranslationChanged: if (active) { swipe.pull(activeTranslation.x - last); last = activeTranslation.x; }
  }
}
