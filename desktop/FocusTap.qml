// Observe presses without taking clicks from the row, button or field below.
// Wide columns can also follow the mouse.
import QtQuick

Item {
  id: tap
  property bool followMouse: false
  signal touched(bool moving, point scenePos)
  z: 100
  PointHandler { acceptedButtons: Qt.AllButtons; onActiveChanged: if (active) tap.touched(false, point.scenePosition) }
  HoverHandler {
    // Watch from the parent so the layer above the controls does not take their hover.
    parent: tap.parent
    enabled: tap.visible && tap.enabled && tap.followMouse
    blocking: false
    acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
    // Qt also sends hover updates when a keyboard action redraws the column, and one where the pointer rests as a page over
    // it goes, which is no movement either.
    property point last: Qt.point(-1, -1)
    property bool resting: true
    onEnabledChanged: resting = true
    onPointChanged: {
      const at = point.scenePosition;
      if (last.x === at.x && last.y === at.y) return;
      last = at;
      if (resting) { resting = false; return; }
      if (point.pressedButtons === Qt.NoButton && tap.contains(tap.mapFromItem(parent, point.position))) tap.touched(true, at);
    }
  }
}
