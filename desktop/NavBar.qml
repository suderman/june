// The five-icon Muse-style bottom bar for narrow desktop windows and overlays: terminal, floor, June, desk, open. The three middle icons switch tabs; the outer two open their pages over them. Given GROUPS (the wide
// window), the bar keeps the five as named pills, each pair under the column it switches (terminal and floor under the
// floor, June under the chat, desk and open under the desk), so the terminal and the open tasks stay a click away beside the
// three columns (Jon, 2026-12-10). There only the column with the keys shows as on, as the focus rail above it does
// (Jon, 2026-12-11: all three lit just because they were visible was confusing), unless a page covers them.
// Back and forward (History.qml) sit either side of June, where there is more room than at the bar's ends (Jon,
// 2026-12-11, back from a morning at the ends), smaller than the pages, so they read as June's pair and not as more
// tabs: wide, two small pills beside June's, wherever GROUPS puts "back" and "forward"; narrow, tucked close either
// side of June's icon, outside the five even slots. A press and hold or a right-click on one opens its menu
// (HistoryMenu.qml), the places that way, to jump straight to one. The phone has no arrows: its bar rocks instead.
// The same on the floor, June or the desk lists that page's lenses, another way to them (Jon, 2026-12-11): the floor's
// activity, crew and capacity; June's chat, search (the calendar and search), her plans and settings; the desk's agenda, tasks and
// projects; the terminal's, June's Emacs and a few sessions, and the tasks page's newest. A choice goes to the page there (LENS).
import QtQuick
import QtQuick.Controls

Item {
  id: bar

  property string tab: "chat"
  property int needs: 0
  // The embedded terminal is the page on show (TerminalOverlay docked over the content), so its icon is the selected one.
  property bool terminalOn: false
  // June's terminal Emacs is on show, which is the terminal page's.
  property bool editorOn: false
  // The open page is on show, and how many tasks it has.
  property bool tasksOn: false
  property int openCount: 0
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
  // What a step that way undoes or makes again (History.qml backNote), said by the arrow.
  property string backNote: ""
  property string forwardNote: ""
  // A page's lens from its list: ("agents", "clankers"), ("chat", "search"), ("projects", "tasks").
  signal lens(string page, string lens)
  readonly property var lenses: ({
    terminal: [["terminal", "sessions"], ["editor", "emacs"]],
    agents: [["capacity", "capacity"], ["activity", "activity"], ["clankers", "clankers"]],
    chat: [["chat", "chat"], ["search", "search"], ["page", "plans"], ["settings", "settings"]],
    projects: [["projects", "projects"], ["agenda", "agenda"], ["tasks", "states"]],
  })
  // What the outer two pages list over that when held (Jon, 2027-01-02; the phone's TabLists.kt): ROWSOF a page gives its
  // few sessions or tasks, the first nearest the bar, as { title, detail, state or agent, ... }, and ROW is the one chosen.
  property var rowsOf: page => []
  property var rows: []
  signal row(string page, var entry)
  // The look (desktop.mjs SCHEMES) that June's list offers over her pages, "" for none (LookMenu.qml).
  property string scheme: ""
  signal appear(string scheme)
  signal consoled()
  Component { id: lookMenu; LookMenu { scheme: bar.scheme; onAppear: to => bar.appear(to); onConsoled: bar.consoled() } }
  // The page whose lenses the menu lists, or "" for history.
  property string menuPage: ""
  function openMenu(item, nav) {
    const entries = nav === "back" ? backMenu : forwardMenu;
    if (!entries || entries.length === 0) return;
    menuPage = "";
    historyMenu.parent = item;
    historyMenu.alignRight = nav === "forward";
    historyMenu.startAt = -1;
    historyMenu.menuWidth = 320;
    historyMenu.top = null;
    historyMenu.entries = entries;
    historyMenu.open();
  }
  // B and F: the same lists from the keyboard.
  function openHistory(dir, at) { openMenu(at, dir < 0 ? "back" : "forward"); }
  function openLenses(item, page) {
    const list = lenses[page] ?? [];
    rows = rowsOf(page);
    if (list.length + rows.length === 0) return false;
    menuPage = page;
    historyMenu.parent = item;
    historyMenu.alignRight = false;
    // The page's own lens at the foot, nearest the bar, and the others above it (Jon, 2026-12-11).
    historyMenu.startAt = -1;
    historyMenu.top = page === "chat" && scheme !== "" ? lookMenu : null;
    historyMenu.menuWidth = historyMenu.top ? 236 : rows.length > 0 ? 340 : 180;
    historyMenu.entries = rows.map((r, i) => Object.assign({ index: list.length + i, pictured: true }, r)).reverse()
      .concat(list.map((l, i) => ({ index: i, title: l[1], detail: "", ruled: rows.length > 0 && i === list.length - 1 })).reverse());
    historyMenu.open();
    return true;
  }
  // A held or right-clicked slot or pill: an arrow's places, or a page's lenses.
  function hold(item, entry) {
    if (entry.nav) openMenu(item, entry.nav);
    else openLenses(item, entry.page ?? entry.kind);
  }
  // A task's state, or a session's clanker.
  Component {
    id: rowArt
    Item {
      id: pictured
      readonly property var entry: parent?.entry ?? ({})
      StateKey { visible: pictured.entry.state !== undefined; anchors.verticalCenter: parent.verticalCenter; orgState: pictured.entry.state ?? "" }
      Clanker {
        visible: pictured.entry.agent !== undefined && !Theme.consoleStyle
        anchors.verticalCenter: parent.verticalCenter
        size: 26; claws: false
        harness: pictured.entry.agent?.harness ?? "other"
        mood: pictured.entry.agent?.mood ?? "rest"
        mark: pictured.entry.agent?.mark ?? ""
        markColor: pictured.entry.agent?.mark === "?" ? Theme.accent : Theme.consoleStyle ? Theme.consoleFail : Theme.tone("TODO")
      }
    }
  }
  HistoryMenu { id: historyMenu; art: rowArt; onChosen: i => {
    const list = bar.lenses[bar.menuPage] ?? [];
    if (bar.menuPage === "") bar.jump(i);
    else if (i < list.length) bar.lens(bar.menuPage, list[i][0]);
    else bar.row(bar.menuPage, bar.rows[i - list.length]);
  } }
  function listed(kind) { return Boolean(lenses[kind]) || (kind === "open" && openCount > 0); }

  implicitHeight: 48
  height: 48

  readonly property var items: [
    { kind: "terminal", tip: "Terminal (Alt+1) · hold or right-click for its sessions and Emacs", app: "terminal" },
    { kind: "agents", tip: "Floor (Alt+2) · hold or right-click for its lenses", page: "agents" },
    { kind: "chat", tip: "June (Alt+3) · hold or right-click for chat, search, plans, settings", page: "chat" },
    { kind: "projects", tip: "Desk (Alt+4) · hold or right-click for its lenses", page: "projects" },
    { kind: "open", tip: "Tasks (Alt+5) · hold or right-click for the newest", app: "open" },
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
    back: { kind: "back", tip: (bar.backNote !== "" ? "Back, which " + bar.backNote : "Back") + " (b, Alt+b, Alt+←) · B, hold or right-click for the list", nav: "back" },
    forward: { kind: "forward", tip: (bar.forwardNote !== "" ? "Forward, which " + bar.forwardNote : "Forward") + " (f, Alt+f, Alt+→) · F, hold or right-click for the list", nav: "forward" },
  })
  function enabledNav(nav) { return nav === "back" ? canBack : nav === "forward" ? canForward : true; }
  function pick(item) {
    if (item.nav === "back") { if (canBack) bar.back(); }
    else if (item.nav === "forward") { if (canForward) bar.forward(); }
    else if (item.page) bar.chooseTab(item.page);
    else if (item.app) bar.launch(item.app);
  }
  readonly property var labels: ({ terminal: "terminal", agents: "floor", chat: "june", projects: "desk", open: "tasks" })
  function itemOf(kind) { return arrows[kind] ?? items.find(i => i.kind === kind); }
  function isSelected(kind) {
    if (tasksOn) return kind === "open";
    if (terminalOn || editorOn) return kind === "terminal";
    return kind === bar.tab;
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
            readonly property bool on: !arrow && bar.isSelected(modelData)
            objectName: "navPill-" + modelData
            opacity: usable ? 1 : 0.35
            width: arrow ? 38 : pillRow.implicitWidth + 28; height: 38
            Rectangle {
              anchors.fill: parent
              radius: Theme.consoleStyle ? 0 : 12
              color: pill.on ? Theme.chipFill
                             : Qt.alpha(Theme.pageInk, pillHover.containsMouse && pill.usable ? 0.06 : 0)
              border.width: pill.on ? 1 : 0
              border.color: Theme.chipLine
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
              Words {
                objectName: "navOpenCount"
                visible: pill.modelData === "open" && bar.openCount > 0
                anchors.verticalCenter: parent.verticalCenter
                role: "meta"
                text: String(bar.openCount)
                color: Theme.muted
              }
              Badge {
                anchors.verticalCenter: parent.verticalCenter
                size: 16
                edged: false
                fill: Theme.accent
                text: pill.modelData === "agents" ? String(bar.needs) : ""
              }
            }
            MouseArea {
              id: pillHover
              anchors.fill: parent
              hoverEnabled: true
              cursorShape: pill.usable ? Qt.PointingHandCursor : Qt.ArrowCursor
              acceptedButtons: Qt.LeftButton | Qt.RightButton
              onClicked: mouse => { if (mouse?.button === Qt.RightButton) bar.hold(pill, pill.item); else bar.pick(pill.item); }
              onPressAndHold: mouse => { if (pill.arrow || bar.listed(pill.modelData)) bar.hold(pill, pill.item); else if (mouse.button === Qt.LeftButton) bar.pick(pill.item); }
            }
            ToolTip.visible: pillHover.containsMouse
            ToolTip.delay: 500
            ToolTip.text: pill.item.tip
          }
        }
      }
    }
  }

  // The narrow bar: the five pages in even slots, and back and forward tucked either side of June, smaller and closer
  // than a slot, so they read as June's pair as in the wide bar rather than as two more tabs (Jon, 2026-12-11).
  // One ring for the page on show, which slides to the next.
  Rectangle {
    id: ring
    readonly property int at: bar.items.findIndex(i => bar.isSelected(i.kind))
    readonly property real slot: bar.width / bar.items.length
    visible: !bar.wide && at >= 0
    width: 44; height: 36; radius: 10
    y: (bar.height - height) / 2
    x: (Math.max(0, at) + 0.5) * slot - width / 2
    color: Qt.tint(Theme.paper, Qt.alpha(Theme.here, 0.12))
    border.width: 2
    border.color: Theme.here
    // Not while the window is being sized, nor on the way in.
    onAtChanged: slides.restart()
    Timer { id: slides; interval: 260 }
    Behavior on x { enabled: slides.running && Qt.styleHints.accessibility.motionPreference !== 1; NumberAnimation { duration: 200; easing.type: Easing.OutCubic } }
  }
  Row {
    visible: !bar.wide
    anchors.fill: parent
    Repeater {
      model: bar.wide ? [] : bar.items
      delegate: NavSlot { width: bar.width / bar.items.length }
    }
  }
  Repeater {
    model: bar.wide ? [] : [bar.arrows.back, bar.arrows.forward]
    delegate: NavSlot {
      // Nearer June than to the next page, however narrow the bar.
      readonly property real reach: Math.min(44, bar.width / bar.items.length * 0.42)
      x: bar.width / 2 + (modelData.nav === "back" ? -reach : reach) - width / 2
      width: 30
    }
  }

  component NavSlot: Item {
    id: slot
    required property var modelData
    readonly property bool selected: bar.isSelected(modelData.kind)
    readonly property bool usable: bar.enabledNav(modelData.nav)
    objectName: "navSlot-" + modelData.kind
    height: bar.height
    opacity: usable ? 1 : 0.35

    Rectangle {
      anchors.centerIn: parent
      width: slot.modelData.nav ? 28 : 44
      height: slot.modelData.nav ? 30 : 36
      radius: slot.modelData.nav ? 8 : 10
      color: Qt.alpha(Theme.pageInk, hover.containsMouse && slot.usable && !slot.selected ? 0.08 : 0)
    }

    TabIcon {
      anchors.centerIn: parent
      // The arrows smaller than the pages' icons, as the wide bar's are.
      width: slot.modelData.nav ? 18 : 24
      height: slot.modelData.nav ? 18 : 24
      kind: slot.modelData.kind
      on: slot.selected
      ink: slot.selected || hover.containsMouse ? Theme.pageInk : Theme.muted
      paper: Theme.paper
    }

    Badge {
      anchors.centerIn: parent
      anchors.horizontalCenterOffset: 12
      anchors.verticalCenterOffset: -10
      size: 16
      edged: false
      family: Theme.caption
      fill: Theme.accent
      text: slot.modelData.kind === "agents" ? String(bar.needs) : ""
    }

    MouseArea {
      id: hover
      anchors.fill: parent
      hoverEnabled: true
      cursorShape: slot.usable ? Qt.PointingHandCursor : Qt.ArrowCursor
      acceptedButtons: Qt.LeftButton | Qt.RightButton
      onClicked: mouse => { if (mouse?.button === Qt.RightButton) bar.hold(slot, slot.modelData); else bar.pick(slot.modelData); }
      onPressAndHold: mouse => { if (slot.modelData.nav || bar.listed(slot.modelData.kind)) bar.hold(slot, slot.modelData); else if (mouse.button === Qt.LeftButton) bar.pick(slot.modelData); }
    }

    ToolTip.visible: hover.containsMouse
    ToolTip.delay: 500
    ToolTip.text: slot.modelData.tip
  }
}
