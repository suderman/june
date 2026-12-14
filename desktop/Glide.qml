// A scrolling column's momentum: Qt moves VIEW with a trackpad's fingers but stops where they lift, so this coasts it on
// from there as June's strip does (scroll.mjs). Declared inside the Flickable or ListView it moves; a mouse wheel's own
// glide stays Qt's.
import QtQuick
import "scroll.mjs" as Scroll

WheelHandler {
  id: glide
  required property Flickable view
  property var state: Scroll.rest()
  // Where the coast last left the view; anything else that moves it, a key or the page itself, ends the coast.
  property real at: 0
  target: null
  blocking: false
  acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
  onWheel: event => {
    coast.stop();
    if (event.phase === Qt.NoScrollPhase) { state = Scroll.rest(); return; }
    const lifted = event.phase === Qt.ScrollEnd;
    state = Scroll.wheel(state, { pixelY: event.pixelDelta.y, phased: true, lifted: lifted, now: Date.now() }).state;
    if (lifted) { at = view.contentY; coast.start(); }
  }
  readonly property FrameAnimation coast: FrameAnimation {
    onTriggered: {
      const view = glide.view;
      const r = Scroll.step(glide.state, frameTime, Date.now());
      const taken = Math.abs(view.contentY - glide.at) > 1;
      const wanted = glide.at + r.dy;
      const to = Math.max(view.originY, Math.min(view.originY + Math.max(0, view.contentHeight - view.height), wanted));
      glide.state = r.state;
      if (!taken) { glide.at = to; view.contentY = to; }
      if (taken || r.done || to !== wanted) stop();
    }
  }
}
