// A count or mark on an icon's corner, as an app icon carries one: a pill in FILL with an edge of the page under it, its
// TEXT centred by the digits' own height rather than the line's, which left them riding high (Jon, 2026-12-10). Empty or "0" it is not
// there. It pops up from nothing with a small overshoot, thumps when it changes, and shrinks away (Jon, 2027-01-01: "you shouldn't just
// see the badge suddenly appear"). One that is made anew with its row tells what was there before by SLOT in the owner's MEMORY.
import QtQuick

Rectangle {
  id: badge
  property string text: ""
  property real size: 17
  property color fill: Theme.pageInk
  property color ink: Theme.paper
  // The ring of page colour that sets it off from the icon under it; off for a badge inline in a row.
  property bool edged: true
  property string family: Theme.type.number.family
  property var memory: null
  property string slot: ""
  readonly property bool on: text !== "" && text !== "0"
  // What it says, also while it goes.
  property string held: ""
  property bool made: false
  readonly property bool moves: made && Qt.styleHints.accessibility.motionPreference !== 1
  readonly property bool there: on || goes.running
  visible: there
  onTextChanged: {
    // (`on` may not have caught up yet.)
    const was = held, on = text !== "" && text !== "0";
    if (memory) memory[slot] = text;
    if (on) held = text;
    if (!moves) { scale = 1; return; }
    if (!on) { if (was !== "") { comes.stop(); thumps.stop(); goes.restart(); } }
    else if (was === "" || goes.running) { goes.stop(); scale = 0; comes.restart(); }
    else if (was !== text && !comes.running) thumps.restart();
  }
  Component.onCompleted: {
    const was = memory ? memory[slot] : undefined;
    if (memory) memory[slot] = text;
    if (on) held = text;
    made = true;
    if (was === undefined || was === text || !moves) return;
    if (on && (was === "" || was === "0")) { scale = 0; comes.start(); }
    else if (on) thumps.start();
    else if (was !== "" && was !== "0") { held = was; goes.start(); }
  }
  SequentialAnimation { id: comes; PauseAnimation { duration: 90 } NumberAnimation { target: badge; property: "scale"; from: 0; to: 1; duration: 420; easing.type: Easing.OutBack; easing.overshoot: 2.6 } }
  SequentialAnimation {
    id: thumps
    NumberAnimation { target: badge; property: "scale"; to: 1.35; duration: 110; easing.type: Easing.OutCubic }
    NumberAnimation { target: badge; property: "scale"; to: 1; duration: 300; easing.type: Easing.OutBack; easing.overshoot: 2.2 }
  }
  NumberAnimation { id: goes; target: badge; property: "scale"; to: 0; duration: 180; easing.type: Easing.InBack; onFinished: { badge.held = badge.on ? badge.text : ""; badge.scale = 1; } }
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
    text: badge.held
    font.family: badge.family
    font.weight: Font.Bold
    font.pixelSize: Math.round(badge.size * 0.6)
    color: badge.ink
  }
}
