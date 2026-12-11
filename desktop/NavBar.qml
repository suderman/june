// The five-icon Muse-style bottom bar for narrow desktop windows and overlays: terminal, floor, June, desk, editor. The three middle icons switch tabs; the outer two focus or launch Herdr and Emacs. Given GROUPS (the wide
// window), the bar keeps the five as named pills, each pair under the column it switches (terminal and floor under the
// floor, June under the chat, desk and editor under the desk), so the terminal and editor stay a click away beside the
// three columns (Jon, 2026-12-10). There the three columns' pills all show as on unless a terminal covers them.
// Back and forward (History.qml) sit either side of June, where there is more room than at the bar's ends (Jon,
// 2026-12-11, back from a morning at the ends): in the narrow bar as two more slots, seven in all, and wide as two small
// pills beside June's, wherever GROUPS puts "back" and "forward". A press and hold or a right-click on one opens its
// menu (HistoryMenu.qml), the places that way, to jump straight to one. The phone has no arrows: its bar rocks instead.
import QtQuick
import QtQuick.Controls

Item {
  id: bar

  property string tab: "chat"
  property int needs: 0
  // The embedded terminal is the page on show (TerminalOverlay docked over the content), so its icon is the selected one.
  property bool terminalOn: false
  // June's terminal Emacs is on show (the Editor tab), so the Editor icon is the selected one.
  property bool editorOn: false
  // Wide: [{ x, width, kinds: ["terminal", "agents"] }, ...], each group centred over its column's span.
  property var groups: []
  readonly property bool wide: groups.length > 0
  signal chooseTab(string name)
  signal launch(string app)
  property bool canBack: false
  property bool canForward: false
  signal back()
  signal forward()
  // The arrows' menus (History.qml backMenu and forwardMenu), and the entry one jumps to.
  property var backMenu: []
  property var forwardMenu: []
  signal jump(int index)
  function openMenu(item, nav) {
    const entries = nav === "back" ? backMenu : forwardMenu;
    if (!entries || entries.length === 0) return;
    historyMenu.parent = item;
    historyMenu.alignRight = nav === "forward";
    historyMenu.entries = entries;
    historyMenu.open();
  }
  HistoryMenu { id: historyMenu; onChosen: i => bar.jump(i) }

  implicitHeight: 48
  height: 48

  readonly property var items: [
    { kind: "terminal", tip: "Terminal (Alt+1)", app: "terminal" },
    { kind: "agents", tip: "Floor (Alt+2)", page: "agents" },
    { kind: "chat", tip: "June (Alt+3)", page: "chat" },
    { kind: "projects", tip: "Desk (Alt+4)", page: "projects" },
    { kind: "editor", tip: "Editor (Alt+5)", app: "editor" },
  ]

  Rectangle {
    visible: !bar.wide
    anchors.top: parent.top
    anchors.left: parent.left
    anchors.right: parent.right
    height: 1
    color: Theme.pageInk
    opacity: 0.12
  }

  readonly property var arrows: ({
    back: { kind: "back", tip: "Back (b, Alt+b, Alt+←) · hold or right-click for the list", nav: "back" },
    forward: { kind: "forward", tip: "Forward (f, Alt+f, Alt+→) · hold or right-click for the list", nav: "forward" },
  })
  // The narrow bar's slots: the five pages, back and forward either side of June.
  readonly property var slots: [items[0], items[1], arrows.back, items[2], arrows.forward, items[3], items[4]]
  function enabledNav(nav) { return nav === "back" ? canBack : nav === "forward" ? canForward : true; }
  function pick(item) {
    if (item.nav === "back") { if (canBack) bar.back(); }
    else if (item.nav === "forward") { if (canForward) bar.forward(); }
    else if (item.page) bar.chooseTab(item.page);
    else if (item.app) bar.launch(item.app);
  }
  readonly property var labels: ({ terminal: "terminal", agents: "floor", chat: "june", projects: "desk", editor: "editor" })
  function itemOf(kind) { return arrows[kind] ?? items.find(i => i.kind === kind); }
  function wideOn(kind) {
    if (terminalOn) return kind === "terminal";
    if (editorOn) return kind === "editor";
    return kind === "agents" || kind === "chat" || kind === "projects";
  }

  Repeater {
    model: bar.wide ? bar.groups : []
    delegate: Item {
      id: group
      required property var modelData
      x: modelData.x; width: modelData.width; height: bar.height
      Row {
        anchors.centerIn: parent
        spacing: 6
        Repeater {
          model: group.modelData.kinds
          delegate: Item {
            id: pill
            required property string modelData
            readonly property var item: bar.itemOf(modelData)
            readonly property bool arrow: Boolean(item.nav)
            readonly property bool usable: bar.enabledNav(item.nav)
            readonly property bool on: !arrow && bar.wideOn(modelData)
            objectName: "navPill-" + modelData
            opacity: usable ? 1 : 0.35
            width: arrow ? 38 : pillRow.implicitWidth + 28; height: 38
            Rectangle {
              anchors.fill: parent
              radius: Theme.consoleLook ? 0 : 12
              color: Theme.pageInk
              opacity: pill.on ? 0.1 : pillHover.containsMouse && pill.usable ? 0.06 : 0
              border.width: Theme.consoleLook && pill.on ? 1 : 0
              border.color: Theme.pageInk
            }
            Row {
              id: pillRow
              anchors.centerIn: parent
              spacing: 8
              TabIcon {
                anchors.verticalCenter: parent.verticalCenter
                width: 20; height: 20
                kind: pill.modelData
                on: pill.on
                ink: pill.on || pillHover.containsMouse ? Theme.pageInk : Theme.muted
                paper: Theme.paper
              }
              Words {
                visible: !pill.arrow
                anchors.verticalCenter: parent.verticalCenter
                role: "button"
                text: bar.labels[pill.modelData] ?? ""
                color: pill.on || pillHover.containsMouse ? Theme.pageInk : Theme.muted
              }
              Badge {
                visible: pill.modelData === "agents" && bar.needs > 0
                anchors.verticalCenter: parent.verticalCenter
                size: 16
                edged: false
                fill: Theme.accent
                text: String(bar.needs)
              }
            }
            MouseArea {
              id: pillHover
              anchors.fill: parent
              hoverEnabled: true
              cursorShape: pill.usable ? Qt.PointingHandCursor : Qt.ArrowCursor
              acceptedButtons: Qt.LeftButton | Qt.RightButton
              onClicked: mouse => { if (mouse.button === Qt.RightButton) { if (pill.arrow) bar.openMenu(pill, pill.item.nav); } else bar.pick(pill.item); }
              onPressAndHold: mouse => { if (pill.arrow) bar.openMenu(pill, pill.item.nav); else if (mouse.button === Qt.LeftButton) bar.pick(pill.item); }
            }
            ToolTip.visible: pillHover.containsMouse
            ToolTip.delay: 500
            ToolTip.text: pill.item.tip
          }
        }
      }
    }
  }

  Row {
    visible: !bar.wide
    anchors.fill: parent
    Repeater {
      model: bar.wide ? [] : bar.slots
      delegate: Item {
        id: slot
        required property var modelData
        readonly property bool selected: bar.terminalOn ? modelData.kind === "terminal" : bar.editorOn ? modelData.kind === "editor" : Boolean(modelData.page) && bar.tab === modelData.page
        readonly property bool usable: bar.enabledNav(modelData.nav)
        objectName: "navSlot-" + modelData.kind
        width: bar.width / bar.slots.length
        height: bar.height
        opacity: usable ? 1 : 0.35

        Rectangle {
          anchors.centerIn: parent
          width: 44
          height: 36
          radius: 10
          color: Theme.pageInk
          opacity: hover.containsMouse && usable ? 0.08 : 0
        }

        TabIcon {
          anchors.centerIn: parent
          // The arrows a little smaller than the pages' icons, so the five still read as the bar.
          width: modelData.nav ? 20 : 24
          height: modelData.nav ? 20 : 24
          kind: modelData.kind
          on: selected
          ink: selected || hover.containsMouse ? Theme.pageInk : Theme.muted
          paper: Theme.paper
        }

        Rectangle {
          visible: modelData.kind === "agents" && bar.needs > 0
          anchors.horizontalCenter: parent.horizontalCenter
          anchors.verticalCenter: parent.verticalCenter
          anchors.horizontalCenterOffset: 12
          anchors.verticalCenterOffset: -10
          width: Math.max(16, countText.implicitWidth + 8)
          height: 16
          radius: 8
          color: Theme.accent
          Text {
            id: countText
            anchors.centerIn: parent
            text: String(bar.needs)
            font.family: Theme.caption
            font.weight: Font.Bold
            font.pixelSize: 10
            color: Theme.paper
          }
        }

        MouseArea {
          id: hover
          anchors.fill: parent
          hoverEnabled: true
          cursorShape: usable ? Qt.PointingHandCursor : Qt.ArrowCursor
          acceptedButtons: Qt.LeftButton | Qt.RightButton
          onClicked: mouse => { if (mouse.button === Qt.RightButton) { if (modelData.nav) bar.openMenu(slot, modelData.nav); } else bar.pick(modelData); }
          onPressAndHold: mouse => { if (modelData.nav) bar.openMenu(slot, modelData.nav); else if (mouse.button === Qt.LeftButton) bar.pick(modelData); }
        }

        ToolTip.visible: hover.containsMouse
        ToolTip.delay: 500
        ToolTip.text: modelData.tip
      }
    }
  }
}
