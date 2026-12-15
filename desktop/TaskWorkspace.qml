// One live TaskDetail per open task. Shelf order is independent of stacking order.
// Narrow layout changes visibility only, leaving the wide positions and sizes intact.
import QtQuick
import QtQuick.Controls
import "board.mjs" as Board
import "keys.mjs" as KeyNav

Item {
  id: workspaceRoot
  required property var shell
  required property bool wide
  required property var floorBoard
  required property var deskBoard
  required property var terminal
  property bool inWindow: false
  property bool commandPending: false
  signal edited(var action)
  signal copyText(string text)
  signal releaseKeys()
  signal unhandled(var event)
  property var cards: []
  property var current: null
  property var peek: null
  property int serial: 0
  property bool hidden: false
  property bool overview: false
  readonly property var tasks: Object.assign({}, shell.agendaBoard?.tasks ?? {}, shell.agentsBoard?.tasks ?? {})
  readonly property var notice: shell.taskNotice ?? ({})
  readonly property var gathered: cards.filter(c => !c.visible)
  readonly property int shelfHeight: gathered.length ? 44 : 0
  readonly property real room: Math.max(0, height - shelfHeight)
  readonly property bool hasKeys: current?.activeFocus ?? false
  onNoticeChanged: {
    const c = cards.find(item => item.key === notice.from);
    if (c && notice.key) c.key = notice.key;
  }
  function leavePage() {
    if (!wide && current && !current.half) minimize(current);
  }
  function forSource(source) { return current?.visible && current.source === source ? current : null; }
  function rows(source) {
    return source === "terminal" ? terminal.agents : source === "floor" ? floorBoard.navItems : deskBoard.navItems;
  }
  function open(key, source, preview = false) {
    if (!key) return null;
    const real = Board.findTask(tasks, key)?.key ?? key;
    let c = cards.find(item => item.key === real || item.page.detail?.key === real);
    if (preview && c) return null;
    if (!c) {
      const n = cards.filter(item => item.visible && (item.source === "floor") === (source === "floor")).length % 6;
      c = factory.createObject(workspaceRoot, { key: real, source, posX: source === "floor" ? 16 + n * 34 : Math.max(0, width - 556 - n * 34), posY: 14 + n * 26 });
      if (!c) return null;
      cards = cards.concat([c]);
    }
    if (preview) { peek = c; c.z = ++serial; return c; }
    c.source = source;
    raise(c);
    if ((shell.agentsView?.needs ?? []).some(n => n.task === real && n.kind !== "blocked")) shell.markSeen(real);
    return c;
  }
  function raise(c) {
    if (peek === c) peek = null;
    overview = false;
    hidden = false;
    current = c;
    c.minimized = false;
    c.z = ++serial;
    if (!c.activeFocus) c.focusKeys();
  }
  function endPeek() { if (peek) dismiss(peek); }
  function minimize(c) {
    if (!c) return;
    c.minimized = true;
    if (current === c) {
      current = wide ? cards.filter(t => t.visible && t !== c).sort((a,b) => b.z - a.z)[0] ?? null : null;
      if (current) current.focusKeys(); else releaseKeys();
    }
  }
  function dismiss(c) {
    if (peek === c) peek = null;
    minimize(c);
    cards = cards.filter(t => t !== c);
    if (!cards.length) overview = hidden = false;
    c.destroy();
  }
  function cycle(delta) {
    if (cards.length) raise(cards[(cards.indexOf(current) + delta + cards.length) % cards.length]);
  }
  function reorder(c, target) {
    if (!target || target === c) return;
    const ordered = cards.slice();
    ordered.splice(ordered.indexOf(c), 1);
    ordered.splice(cards.indexOf(target), 0, c);
    cards = ordered;
  }
  function restore(source, key, view, docs) {
    if (!key) { minimize(forSource(source)); return; }
    const c = open(key, source);
    if (c && view) c.page.view = view;
    if (c && docs !== undefined) c.page.trail = docs || "";
  }
  function previewRow(board) {
    if (peek || hasKeys || !board) return;
    const it = board?.currentItem();
    open(it?.task || it?.entry?.task, board === floorBoard ? "floor" : "desk", true);
  }
  Shortcut { sequence: "Ctrl+Tab"; enabled: workspaceRoot.cards.length > 0; onActivated: workspaceRoot.cycle(1) }
  Shortcut { sequence: "Ctrl+W"; enabled: !!workspaceRoot.current?.visible; onActivated: workspaceRoot.dismiss(workspaceRoot.current) }
  Shortcut {
    sequence: "Ctrl+Shift+H"; enabled: workspaceRoot.cards.length > 0
    onActivated: {
      workspaceRoot.hidden = !workspaceRoot.hidden;
      if (workspaceRoot.hidden) workspaceRoot.releaseKeys(); else workspaceRoot.current?.focusKeys();
    }
  }

  Component {
    id: factory
    FocusScope {
      id: card
      required property string key
      required property string source
      required property real posX
      required property real posY
      property alias page: detail
      property bool minimized: false
      property bool half: false
      property bool previousFold: false
      readonly property bool compact: half && !workspaceRoot.wide
      onCompactChanged: {
        if (compact) previousFold = detail.folded;
        detail.folded = compact || previousFold;
      }
      property bool maximized: false
      property int dock: 0
      property real span: 540
      property real tall: 790
      property real pull: 0
      readonly property real narrowY: Math.max(0, Math.min(workspaceRoot.room, (half ? workspaceRoot.room * 0.5 : 0) + pull))
      readonly property bool floating: workspaceRoot.wide && !maximized && !dock
      readonly property bool full: !workspaceRoot.wide || maximized
      visible: workspaceRoot.peek === card || (!workspaceRoot.hidden && !minimized && (workspaceRoot.wide || (workspaceRoot.peek ?? workspaceRoot.current) === card))
      width: full ? workspaceRoot.width : Math.min(span, workspaceRoot.width)
      height: workspaceRoot.wide ? (floating ? Math.min(tall, workspaceRoot.room) : workspaceRoot.room) : workspaceRoot.room - narrowY
      x: full || dock < 0 ? 0 : dock > 0 ? workspaceRoot.width - width : Math.max(0, Math.min(posX, workspaceRoot.width - width))
      y: workspaceRoot.wide ? (floating ? Math.max(0, Math.min(posY, workspaceRoot.room - Math.min(tall, workspaceRoot.room))) : 0) : narrowY
      clip: true
      function focusKeys() { catcher.forceActiveFocus(); }
      function minimize() { workspaceRoot.minimize(card); }
      // Qt clears activeTranslation before onActiveChanged reports release.
      property point travel
      function startMove() {
        travel = Qt.point(0, 0);
        drag.startX = x; drag.startY = y;
        if (!maximized && dock) { posX = x; posY = 0; dock = 0; }
      }
      function dismissed() { workspaceRoot.dismiss(card); }
      function neighbor(delta) {
        return KeyNav.flipTask(workspaceRoot.rows(source), key, delta, k => Board.findTask(workspaceRoot.tasks,k) !== null);
      }
      function flip(delta) {
        const i = neighbor(delta);
        if (i < 0) { detail.bump(delta); return; }
        const it = workspaceRoot.rows(source)[i];
        if (source === "terminal") workspaceRoot.terminal.target = it.target;
        else (source === "floor" ? workspaceRoot.floorBoard : workspaceRoot.deskBoard).cursorIndex = i;
        const next = workspaceRoot.open(it.task || it.entry?.task, source);
        if (!next || next === card) return;
        if (detail.doneFlash?.key === key) {
          next.page.showDone(detail.doneFlash);
          workspaceRoot.dismiss(card);
        } else workspaceRoot.minimize(card);
        next.page.flipIn(delta);
      }
      function moveBy(dx, dy) {
        travel = Qt.point(dx, dy);
        if (!workspaceRoot.wide) { pull = dy; return; }
        if (!floating) return;
        let px = drag.startX + dx, py = drag.startY + dy;
        for (const other of workspaceRoot.cards) {
          if (other === card || !other.visible) continue;
          if (Math.abs(px - other.x - other.width) < 12) px = other.x + other.width;
          if (Math.abs(px + width - other.x) < 12) px = other.x - width;
          if (Math.abs(py - other.y) < 12) py = other.y;
          if (Math.abs(py - other.y - other.height) < 12) py = other.y + other.height;
          if (Math.abs(py + height - other.y) < 12) py = other.y - height;
        }
        posX = Math.max(0, Math.min(workspaceRoot.width - width, px));
        posY = py < 12 ? 0 : Math.min(workspaceRoot.room - height, py > workspaceRoot.room - height - 12 ? workspaceRoot.room - height : py);
      }
      function settle() {
        const dx = travel.x, dy = travel.y;
        if (workspaceRoot.wide) {
          if (floating && Math.abs(dx) > 12) dock = x < 10 ? -1 : x + width > workspaceRoot.width - 10 ? 1 : 0;
        } else {
          pull = 0;
          if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy)) workspaceRoot.cycle(dx < 0 ? 1 : -1);
          else if (dy > 64 && (half || dy > workspaceRoot.room * 0.7)) workspaceRoot.minimize(card);
          else if (Math.abs(dy) > 48) half = dy > 0;
        }
      }
      Rectangle {
        anchors.fill: parent
        color: Theme.paper
        radius: Theme.consoleLook || card.full ? 0 : 12
        border.width: 2
        border.color: workspaceRoot.current === card ? Theme.accent : Theme.muted
        MouseArea { anchors.fill: parent; acceptedButtons: Qt.AllButtons; onWheel: event => event.accepted = true }
      }
      FocusTap { anchors.fill: parent; onTouched: workspaceRoot.raise(card) }
      Item {
        id: catcher
        focus: true
        Keys.onReleased: event => { if (event.key === Qt.Key_Space && !event.isAutoRepeat) workspaceRoot.endPeek(); }
        Keys.onPressed: event => {
          const ev = workspaceRoot.shell.keyEv(event);
          if (!workspaceRoot.commandPending && detail.handleKey(ev)) event.accepted = true;
          else workspaceRoot.unhandled(event);
        }
      }
      Item {
        id: handle
        objectName: "taskHandle"
        x: 4; y: 2; width: parent.width - 8; height: 34
        HoverHandler { cursorShape: drag.active ? Qt.ClosedHandCursor : Qt.OpenHandCursor }
        DragHandler {
          id: drag
          target: null
          property real startX
          property real startY
          onActiveChanged: {
            if (active) card.startMove(); else card.settle();
          }
          onActiveTranslationChanged: if (active) card.moveBy(activeTranslation.x, activeTranslation.y)
        }
        TapHandler { onDoubleTapped: if (workspaceRoot.wide) card.maximized = !card.maximized; else card.half = !card.half }
        Rectangle { anchors.centerIn: parent; width: 38; height: 4; radius: 2; color: Theme.muted }
        Row {
          anchors.right: parent.right
          Tool { label: "Minimize"; symbol: "−"; onClicked: workspaceRoot.minimize(card) }
          Tool {
            label: workspaceRoot.wide ? (card.maximized ? "Restore" : "Maximize") : "Toggle half height"
            symbol: workspaceRoot.wide ? (card.maximized ? "❐" : "□") : card.half ? "⌃" : "⌄"
            onClicked: if (workspaceRoot.wide) card.maximized = !card.maximized; else card.half = !card.half
          }
          Tool { label: "Dismiss"; symbol: "×"; onClicked: card.dismissed() }
        }
      }
      Text {
        visible: !detail.detail
        anchors.centerIn: parent
        text: "Task unavailable"
        color: Theme.muted
      }
      TaskDetail {
        id: detail
        y: handle.y + handle.height
        anchors.horizontalCenter: parent.horizontalCenter
        width: Math.min(850, parent.width - 4)
        height: Math.max(0, parent.height - y - 3)
        sheet: card
        backLabel: ""
        home: card.source === "desk" ? "task" : "dialog"
        keyboardFocused: catcher.activeFocus
        threads: workspaceRoot.shell
        attach: threads.replyAttach
        dispatch: threads.agentsBoard?.dispatch ?? null
        roster: threads.rosterCards ?? threads.agentsView?.roster ?? []
        user: threads.agentsBoard?.user ?? ""
        today: threads.agendaBoard?.today ?? ""
        detail: Board.taskPage(workspaceRoot.tasks, card.key, threads.pendingEdits, user, today, Date.now(), threads.agentsBoard?.workers ?? [])
        heading: threads.headings[detail?.key ?? card.key] ?? null
        readonly property bool noticed: workspaceRoot.notice.key === card.key || workspaceRoot.notice.key === detail?.key
        undo: noticed ? workspaceRoot.notice.undo ?? null : null
        notice: noticed ? workspaceRoot.notice.text ?? "" : ""
        hasNext: card.neighbor(1) >= 0
        onFlip: delta => card.flip(delta)
        onBack: card.dismissed()
        onOpen: link => { if (threads.openLink(link, workspaceRoot.inWindow) && !workspaceRoot.inWindow) threads.hide(); }
        onCopyText: text => workspaceRoot.copyText(text)
        onRestoreFocus: card.focusKeys()
        onEdit: change => workspaceRoot.edited(threads.editTask(detail?.key ?? card.key, change))
        onEditTask: (key, change) => workspaceRoot.edited(threads.editTask(key, change))
        onWantHeading: key => threads.fetchHeading(key)
      }
      Repeater {
        model: ["north", "south", "west", "east", "corner"]
        delegate: MouseArea {
          required property string modelData
          objectName: "resize-" + modelData
          readonly property bool horizontal: modelData === "north" || modelData === "south"
          readonly property bool corner: modelData === "corner"
          visible: card.floating
          width: corner ? 18 : horizontal ? parent.width : 6
          height: corner ? 18 : horizontal ? 6 : parent.height
          x: corner || modelData === "east" ? parent.width - width : 0
          y: corner || modelData === "south" ? parent.height - height : 0
          cursorShape: corner ? Qt.SizeFDiagCursor : horizontal ? Qt.SizeVerCursor : Qt.SizeHorCursor
          property point origin
          property rect initial
          onPressed: mouse => {
            origin = mapToItem(workspaceRoot, mouse.x, mouse.y);
            initial = Qt.rect(card.x, card.y, card.width, card.height);
          }
          onPositionChanged: mouse => {
            if (!pressed) return;
            const p = mapToItem(workspaceRoot, mouse.x, mouse.y);
            const dx = p.x - origin.x, dy = p.y - origin.y;
            if (modelData === "west") {
              card.posX = Math.max(0, Math.min(initial.x + initial.width - 380, initial.x + dx));
              card.span = initial.x + initial.width - card.posX;
            } else if (!horizontal) card.span = Math.max(380, Math.min(workspaceRoot.width - initial.x, initial.width + dx));
            if (modelData === "north") {
              card.posY = Math.max(0, Math.min(initial.y + initial.height - 420, initial.y + dy));
              card.tall = initial.y + initial.height - card.posY;
            } else if (horizontal || corner) card.tall = Math.max(420, Math.min(workspaceRoot.room - initial.y, initial.height + dy));
          }
          Text { visible: parent.corner; text: "◢"; color: Theme.muted; anchors.centerIn: parent }
        }
      }
    }
  }
  component Tool: MouseArea {
    required property string symbol
    required property string label
    width: 36; height: 34
    hoverEnabled: true; cursorShape: Qt.PointingHandCursor
    Accessible.role: Accessible.Button
    Accessible.name: label
    Accessible.onPressAction: clicked(null)
    ToolTip.visible: containsMouse
    ToolTip.delay: 500
    ToolTip.text: label
    Rectangle { anchors.fill: parent; radius: 6; color: parent.containsMouse ? Theme.rule : "transparent" }
    Text { anchors.centerIn: parent; color: Theme.surfaceInk; text: parent.symbol; font.pixelSize: 19 }
  }
  Rectangle {
    visible: workspaceRoot.shelfHeight > 0 || workspaceRoot.overview
    width: parent.width; anchors.bottom: parent.bottom
    height: workspaceRoot.overview ? Math.min(workspaceRoot.height, workspaceRoot.cards.length * 42 + 44) : workspaceRoot.shelfHeight
    z: workspaceRoot.serial + 1
    color: Theme.paper
    ListView {
      id: list
      anchors.fill: parent; anchors.rightMargin: 54
      orientation: workspaceRoot.overview ? ListView.Vertical : ListView.Horizontal
      clip: true; spacing: 4
      model: workspaceRoot.overview ? workspaceRoot.cards : workspaceRoot.gathered
      delegate: Rectangle {
        required property var modelData
        required property int index
        width: workspaceRoot.overview ? list.width : Math.min(212, list.width * 0.8)
        height: 38; radius: 8; color: Theme.surface
        border.color: modelData.page.asked || modelData.page.orgState === "EVAL" ? Theme.accent : Theme.rule
        StateKey { x: 7; anchors.verticalCenter: parent.verticalCenter; orgState: modelData.page.orgState }
        Text {
          anchors.fill: parent; anchors.leftMargin: 36; anchors.rightMargin: 38
          verticalAlignment: Text.AlignVCenter; elide: Text.ElideRight; color: Theme.surfaceInk
          text: modelData.page.detail?.title ?? modelData.key
        }
        MouseArea {
          anchors.fill: parent
          acceptedButtons: Qt.LeftButton | Qt.MiddleButton
          cursorShape: Qt.PointingHandCursor
          preventStealing: workspaceRoot.overview || !workspaceRoot.wide && list.contentWidth <= list.width
          onWheel: event => {
            if (workspaceRoot.overview) { event.accepted = false; return; }
            list.contentX = Math.max(0, Math.min(list.contentWidth - list.width, list.contentX - (event.angleDelta.y || event.angleDelta.x)));
          }
          onReleased: mouse => {
            const p = mapToItem(list.contentItem, mouse.x, mouse.y);
            const i = list.indexAt(p.x, p.y);
            if (mouse.button === Qt.MiddleButton) workspaceRoot.dismiss(modelData);
            else if (i === index) workspaceRoot.raise(modelData);
            else if (i >= 0) workspaceRoot.reorder(modelData, list.model[i]);
          }
        }
        Tool { anchors.right: parent.right; label: "Dismiss"; symbol: "×"; onClicked: workspaceRoot.dismiss(modelData) }
      }
    }
    Tool {
      anchors.right: parent.right; width: 52
      symbol: workspaceRoot.overview ? "⌄" : "≡ " + workspaceRoot.cards.length
      label: "All open tasks"
      onClicked: workspaceRoot.overview = !workspaceRoot.overview
    }
  }
}
