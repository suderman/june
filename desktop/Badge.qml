// A count or mark on an icon's corner, as an app icon carries one: a pill in FILL with an edge of the page under it, its
// TEXT centred by the digits' own height rather than the line's, which left them riding high (Jon, 2026-12-10).
import QtQuick

Rectangle {
  id: badge
  property string text: ""
  property real size: 17
  property color fill: Theme.pageInk
  property color ink: Theme.paper
  width: Math.max(size, label.implicitWidth + size * 0.55)
  height: size
  radius: Theme.consoleLook ? 0 : size / 2
  color: fill
  border.width: Theme.consoleLook ? 0 : 1.5
  border.color: Theme.paper
  FontMetrics { id: metrics; font: label.font }
  Text {
    id: label
    anchors.centerIn: parent
    // The line box is centred; move it so the middle of the digits (half their height above the baseline) is.
    anchors.verticalCenterOffset: (metrics.ascent - metrics.descent - metrics.tightBoundingRect("8").height) / 2
    text: badge.text
    font.family: Theme.type.number.family
    font.weight: Font.Bold
    font.pixelSize: Math.round(badge.size * 0.6)
    color: badge.ink
  }
}
