// A board's sections as a sub-navbar at its bottom, as the phone's SectionBar draws it in the compose bar's place: each
// section's name, the showing one filled. A click on a section goes there; on the one showing, it resets it.
import QtQuick

Rectangle {
  id: bar
  // [{ id, label, badge, dot }]
  property var sections: []
  property string current: ""
  signal picked(string id)

  // The showing section; none is filled while the board shows something else (the desk's find results).
  readonly property int at: sections.findIndex(s => s.id === current)
  readonly property real cell: width / Math.max(1, sections.length)
  // The names' one size, as a share of the button size: smaller, for all of them alike, when one would not fit its
  // cell (a narrow window, large text). Each cell says how much of its name fits (ROOMS, by index).
  property var rooms: []
  readonly property real fit: Math.max(9 / Theme.type.button.size, Math.min(1, ...rooms.filter(r => r > 0)))

  // The compose bar's height, fill and line, so the bottom bars line up across the columns as on the phone.
  implicitHeight: Theme.barHeight
  radius: Theme.consoleStyle ? 0 : height / 2
  color: Theme.surface
  border.color: Theme.rule
  border.width: 1

  // What each badge said, as the cells are made anew with the sections.
  readonly property var badges: ({})
  // The fill under the showing section, sliding when it changes.
  Rectangle {
    visible: bar.at >= 0
    // As tall as the bar, as the phone's is (Floor.kt LensSwitch), and in neon the same lavender.
    x: Math.max(0, bar.at) * bar.cell
    width: bar.cell
    height: bar.height
    radius: Theme.consoleStyle ? 0 : height / 2
    color: Theme.neon ? Theme.chipFill : Theme.pageInk
    Behavior on x { NumberAnimation { duration: 160; easing.type: Easing.OutCubic } }
  }

  Row {
    Repeater {
      model: bar.sections
      delegate: Item {
        id: cellItem
        required property var modelData
        required property int index
        readonly property bool on: index === bar.at
        // The share of the name that fits beside its badge, measured at full size.
        readonly property real room: (bar.cell - 12 - (badge.visible ? badge.width + 4 : 0)) / Math.max(1, probe.implicitWidth)
        onRoomChanged: { const r = bar.rooms.slice(0, bar.sections.length); r[index] = room; bar.rooms = r; }
        Component.onCompleted: roomChanged()
        Component.onDestruction: { const r = bar.rooms.slice(); r[index] = 0; bar.rooms = r; }
        Words { id: probe; visible: false; role: "button"; text: name.text }
        width: bar.cell
        height: bar.height
        Row {
          anchors.centerIn: parent
          spacing: 4
          Words {
            id: name
            anchors.verticalCenter: parent.verticalCenter
            role: "button"
            font.pixelSize: Math.round(spec.size * bar.fit)
            lineHeight: Math.round(spec.line * bar.fit)
            text: Theme.consoleStyle && cellItem.on ? "[" + cellItem.modelData.label + "]" : cellItem.modelData.label
            color: cellItem.on ? (Theme.neon ? Theme.chipInk : Theme.paper) : (hover.hovered ? Theme.pageInk : Theme.muted)
          }
          // What needs the user, after the name, as the tab bar counts it.
          Badge {
            id: badge
            memory: bar.badges
            slot: cellItem.modelData.id
            anchors.verticalCenter: parent.verticalCenter
            size: 16
            edged: false
            fill: Theme.accent
            text: String(cellItem.modelData.badge ?? 0)
          }
        }
        // Something goes on there. It takes no room, so the names stay where they are.
        Rectangle {
          visible: cellItem.modelData.dot === true
          x: Math.min(parent.width - 9, (parent.width + name.width) / 2 + 2)
          y: Math.round((parent.height - name.height) / 2) + 1
          width: 6; height: 6; radius: Theme.consoleStyle ? 0 : 3
          color: Theme.here
        }
        HoverHandler { id: hover; cursorShape: Qt.PointingHandCursor }
        TapHandler { onTapped: bar.picked(cellItem.modelData.id) }
        property var hintPress: () => bar.picked(cellItem.modelData.id)
      }
    }
  }
}
