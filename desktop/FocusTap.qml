// A press anywhere on a wide column gives that column the keys, as h, l and its icon do (Jon, 2026-12-11: "mouse clicks
// ought to move focus just like keybinds do"). It only watches: the button, row or field under the press still gets it.
import QtQuick

Item {
  id: tap
  signal touched()
  z: 100
  PointHandler { acceptedButtons: Qt.AllButtons; onActiveChanged: if (active) tap.touched() }
}
