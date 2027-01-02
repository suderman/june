// An arrow's menu (Jon, 2026-12-11): a press and hold or a right-click on back or forward lists the places that way,
// dropping up from the arrow with the nearest at the foot, next to it, to jump straight to one. ENTRIES are
// history.mjs menu's { index, title, detail }; up and down (or k and j) choose, Enter or a click goes, Esc closes.
import QtQuick
import QtQuick.Controls

Popup {
  id: menu

  property var entries: []
  // Forward drops from the bar's right-hand end, so it lines up with the arrow's right edge.
  property bool alignRight: false
  // The row the keys start on: the nearest place for history (the last), a page's lens for its list (NavBar lenses).
  property int startAt: -1
  signal chosen(int index)
  // What stands over the entries, if anything (LookMenu.qml): its key(event) has the keys while its `at` is not -1.
  property Component top: null
  readonly property var over: crown.item
  readonly property bool raised: over !== null && over.at >= 0
  // What stands before a row whose entry is PICTURED (NavBar.qml), which finds its entry as its loader's.
  property Component art: null
  // Its rows are made the first time it is asked for: every compose bar has one.
  property bool wanted: false
  onAboutToShow: wanted = true

  readonly property int rowHeight: 46
  objectName: "historyMenu"
  width: menuWidth
  property int menuWidth: 320
  padding: 6
  height: Math.min(entries.length, 9) * rowHeight + crown.height + 2 * padding
  x: alignRight && parent ? parent.width - width : 0
  y: -height - 6
  margins: 8
  focus: true
  closePolicy: Popup.CloseOnEscape | Popup.CloseOnPressOutside
  background: Rectangle { radius: Theme.consoleStyle ? 0 : 8; color: Theme.paper; border.color: Theme.pageInk; border.width: 1 }

  function pick(i) {
    const e = entries[i];
    close();
    if (e) chosen(e.index);
  }
  onOpened: {
    if (over) over.at = -1;
    list.currentIndex = startAt >= 0 ? startAt : entries.length - 1;
    if (startAt >= 0) list.positionViewAtBeginning(); else list.positionViewAtEnd();
    list.forceActiveFocus();
  }

  contentItem: Item {
    Loader { id: crown; width: parent.width; height: item ? item.implicitHeight : 0; active: menu.wanted; sourceComponent: menu.top }
    ListView {
      id: list
      anchors { fill: parent; topMargin: crown.height }
      objectName: "historyMenuList"
      clip: true
      model: menu.wanted ? menu.entries : []
      boundsBehavior: Flickable.StopAtBounds
      Glide { view: list }
      highlightMoveDuration: 0
      Keys.onPressed: event => {
        if (menu.raised) { menu.over.key(event); event.accepted = event.key !== Qt.Key_Escape; }
        else if (menu.over && list.currentIndex === 0 && (event.key === Qt.Key_Up || event.key === Qt.Key_K)) { menu.over.at = 1; event.accepted = true; }
        else if (event.key === Qt.Key_Up || event.key === Qt.Key_K) { list.currentIndex = Math.max(0, list.currentIndex - 1); event.accepted = true; }
        else if (event.key === Qt.Key_Down || event.key === Qt.Key_J) { list.currentIndex = Math.min(list.count - 1, list.currentIndex + 1); event.accepted = true; }
        else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) { menu.pick(list.currentIndex); event.accepted = true; }
      }
      delegate: Item {
        id: row
        required property var modelData
        required property int index
        width: ListView.view.width
        height: menu.rowHeight
        Rectangle {
          anchors.fill: parent
          radius: Theme.consoleStyle ? 0 : 6
          color: Theme.pageInk
          opacity: row.ListView.isCurrentItem && !menu.raised ? 0.1 : 0
        }
        Rectangle { visible: row.modelData.ruled ?? false; x: 10; width: parent.width - 20; height: 1; color: Theme.rule }
        Loader {
          id: art
          readonly property var entry: row.modelData
          x: 10
          width: active ? 28 : 0
          height: parent.height
          active: menu.art !== null && entry.pictured === true
          sourceComponent: menu.art
        }
        Column {
          anchors.verticalCenter: parent.verticalCenter
          x: 10 + (art.active ? art.width + 8 : 0)
          width: parent.width - x - 10
          Words {
            width: parent.width
            role: "button"
            text: row.modelData.title
            textFormat: Text.PlainText
            color: Theme.pageInk
            elide: Text.ElideRight
            maximumLineCount: 1
          }
          Words {
            visible: text !== ""
            width: parent.width
            role: "meta"
            text: row.modelData.detail
            textFormat: Text.PlainText
            color: Theme.muted
            elide: Text.ElideRight
            maximumLineCount: 1
          }
        }
        MouseArea {
          anchors.fill: parent
          hoverEnabled: true
          cursorShape: Qt.PointingHandCursor
          onEntered: { list.currentIndex = row.index; if (menu.over) menu.over.at = -1; }
          onClicked: menu.pick(row.index)
        }
      }
    }
  }
}
