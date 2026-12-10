// The five-icon Muse-style bottom bar for narrow desktop windows and overlays: Terminal, Agents, Chat, Projects,
// Editor. The three middle icons switch tabs; the outer two focus or launch Herdr and Emacs. Given GROUPS (the wide
// window), the bar keeps the five as named pills, each pair under the column it switches (terminal and floor under the
// floor, June under the chat, desk and editor under the desk), so the terminal and editor stay a click away beside the
// three columns (Jon, 2026-12-10). There the three columns' pills all show as on unless a terminal covers them.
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

  implicitHeight: 48
  height: 48

  readonly property var items: [
    { kind: "terminal", tip: "Terminal (Alt+1)", app: "terminal" },
    { kind: "agents", tip: "Floor (Alt+2)", page: "agents" },
    { kind: "chat", tip: "Chat (Alt+3)", page: "chat" },
    { kind: "projects", tip: "Projects (Alt+4)", page: "projects" },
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

  readonly property var labels: ({ terminal: "terminal", agents: "floor", chat: "june", projects: "desk", editor: "editor" })
  function itemOf(kind) { return items.find(i => i.kind === kind); }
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
            readonly property bool on: bar.wideOn(modelData)
            objectName: "navPill-" + modelData
            width: pillRow.implicitWidth + 28; height: 38
            Rectangle {
              anchors.fill: parent
              radius: Theme.consoleLook ? 0 : 12
              color: Theme.pageInk
              opacity: pill.on ? 0.1 : pillHover.containsMouse ? 0.06 : 0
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
                anchors.verticalCenter: parent.verticalCenter
                role: "button"
                text: bar.labels[pill.modelData]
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
              cursorShape: Qt.PointingHandCursor
              onClicked: {
                if (pill.item.page) bar.chooseTab(pill.item.page);
                else if (pill.item.app) bar.launch(pill.item.app);
              }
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
      model: bar.wide ? [] : bar.items
      delegate: Item {
        required property var modelData
        readonly property bool selected: bar.terminalOn ? modelData.kind === "terminal" : bar.editorOn ? modelData.kind === "editor" : Boolean(modelData.page) && bar.tab === modelData.page
        width: bar.width / bar.items.length
        height: bar.height

        Rectangle {
          anchors.centerIn: parent
          width: 44
          height: 36
          radius: 10
          color: Theme.pageInk
          opacity: hover.containsMouse ? 0.08 : 0
        }

        TabIcon {
          anchors.centerIn: parent
          width: 24
          height: 24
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
          cursorShape: Qt.PointingHandCursor
          onClicked: {
            if (modelData.page) bar.chooseTab(modelData.page);
            else if (modelData.app) bar.launch(modelData.app);
          }
        }

        ToolTip.visible: hover.containsMouse
        ToolTip.delay: 500
        ToolTip.text: modelData.tip
      }
    }
  }
}
