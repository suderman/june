// The look, over June's pages in the menu her button brings (Jon, 2026-12-29): the settings' own switch for system,
// paper and neon, and the console style. Neither puts the menu away, so the page can be seen changing behind it.
import QtQuick

Column {
  id: looks
  // desktop.mjs SCHEMES.
  property string scheme: "system"
  signal appear(string scheme)
  signal consoled()
  readonly property var schemes: [{ id: "system", label: "system" }, { id: "light", label: Theme.consoleStyle ? "light" : "paper" }, { id: "dark", label: Theme.consoleStyle ? "dark" : "neon" }]
  // The row the keys are on: 0 the switch, 1 the console style, or -1 for neither.
  property int at: -1
  /** A key while it has them; false where it goes on to the pages below. */
  function key(event) {
    const way = event.key === Qt.Key_Left || event.key === Qt.Key_H ? -1 : event.key === Qt.Key_Right || event.key === Qt.Key_L ? 1 : 0;
    if (event.key === Qt.Key_Up || event.key === Qt.Key_K) at = 0;
    else if (event.key === Qt.Key_Down || event.key === Qt.Key_J) { if (at === 1) { at = -1; return false; } at = 1; }
    else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter || way !== 0) {
      if (at === 1) { if (way === 0 || (way > 0) !== Theme.consoleStyle) consoled(); }
      else appear(schemes[(schemes.findIndex(s => s.id === scheme) + (way || 1) + schemes.length) % schemes.length].id);
    } else return false;
    return true;
  }
  bottomPadding: 6
  spacing: 2

  Item {
    width: parent.width; height: 44
    Rectangle {
      visible: looks.at === 0
      anchors.fill: choice; anchors.margins: -3
      radius: Theme.consoleStyle ? 0 : height / 2
      color: "transparent"
      border.color: Theme.accent; border.width: 2
    }
    SectionBar {
      id: choice
      objectName: "menuLook"
      anchors.fill: parent; anchors.margins: 3
      sections: looks.schemes
      current: looks.scheme
      onPicked: id => looks.appear(id)
    }
  }
  Item {
    width: parent.width; height: 40
    Accessible.role: Accessible.CheckBox
    Accessible.checked: Theme.consoleStyle
    Accessible.name: "console style"
    Rectangle { anchors.fill: parent; radius: Theme.consoleStyle ? 0 : 6; color: Theme.pageInk; opacity: looks.at === 1 ? 0.1 : 0 }
    Words { anchors.verticalCenter: parent.verticalCenter; x: 10; role: "button"; text: "console style"; color: Theme.pageInk }
    Words { visible: Theme.consoleStyle; anchors.verticalCenter: parent.verticalCenter; anchors.right: parent.right; anchors.rightMargin: 12; role: "button"; text: "✓"; color: Theme.accent }
    MouseArea { objectName: "menuConsole"; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onEntered: looks.at = 1; onClicked: looks.consoled() }
  }
  Rectangle { width: parent.width; height: 1; color: Theme.rule }
}
