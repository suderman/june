// A count or mark on an icon's corner, as an app icon carries one: a pill in FILL with an edge of the page under it, its
// TEXT centred by the digits' own height rather than the line's, which left them riding high (Jon, 2026-12-10).
import QtQuick

Rectangle {
  id: badge
  property string text: ""
  property real size: 17
  property color fill: Theme.pageInk
  property color ink: Theme.paper
  // The ring of page colour that sets it off from the icon under it; off for a badge inline in a row.
  property bool edged: true
  width: Math.max(size, label.implicitWidth + size * 0.55)
  height: size
  radius: Theme.consoleStyle ? 0 : size / 2
  color: fill
  border.width: Theme.consoleStyle || !edged ? 0 : 1.5
  border.color: Theme.paper
  // The digits' ink about the baseline; TextMetrics keeps it current as the font changes.
  TextMetrics { id: digitInk; font: label.font; text: "0123456789" }
  Text {
    id: label
    anchors.centerIn: parent
    // The line box is centred; move it so the middle of the digits' ink is instead: the digits' tight box sits from
    // r.y to r.y + r.height about the baseline, which is baselineOffset down the text item.
    anchors.verticalCenterOffset: height / 2 - (baselineOffset + digitInk.tightBoundingRect.y + digitInk.tightBoundingRect.height / 2)
    text: badge.text
    font.family: Theme.type.number.family
    font.weight: Font.Bold
    font.pixelSize: Math.round(badge.size * 0.6)
    color: badge.ink
  }
}
