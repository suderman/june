// One live TaskDetail per open task. Shelf order is independent of stacking order.
// Narrow layout changes visibility only, leaving the wide positions and sizes intact.
import QtQuick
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
  readonly property var listed: peek ? cards.filter(c => c !== peek) : cards
  readonly property bool motion: Qt.styleHints.accessibility.motionPreference !== 1
  readonly property int shelfHeight: listed.length ? 54 : 0
  Item {
    id: surface
    y: workspaceRoot.shelfHeight
    width: parent.width; height: workspaceRoot.room
  }
  // Observe the click without taking it from the board or terminal underneath.
  property var press: null
  PointHandler {
    onActiveChanged: {
      if (active) workspaceRoot.press = point.position;
      else Qt.callLater(() => workspaceRoot.press = null);
    }
  }
  readonly property real room: Math.max(0, height - shelfHeight)
  readonly property bool hasKeys: current?.activeFocus ?? false
  onNoticeChanged: {
    const c = cards.find(item => item.key === notice.from);
    if (c && notice.key) c.key = notice.key;
  }
  function leavePage() {
    if (!wide && current && !current.lowered) minimize(current);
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
    const fresh = !c;
    if (!c) {
      const n = cards.filter(item => item.visible && (item.source === "floor") === (source === "floor")).length % 6;
      c = factory.createObject(surface, { key: real, source, posX: source === "floor" ? 16 + n * 34 : Math.max(0, width - 556 - n * 34), posY: 14 + n * 26 });
      if (!c) return null;
      if (preview) peek = c;
      cards = cards.concat([c]);
    }
    if (preview) { c.z = ++serial; return c; }
    c.source = source;
    // Keep the grip at the click where a usable sheet fits below it.
    if (fresh && wide && press) {
      c.posX = press.x - c.width / 2;
      c.posY = Math.max(0, press.y - surface.y - 20);
      c.tall = Math.min(c.tall, Math.max(420, room - c.posY));
    }
    raise(c, fresh);
    if ((shell.agentsView?.needs ?? []).some(n => n.task === real && n.kind !== "blocked")) shell.markSeen(real);
    return c;
  }
  function raise(c, fresh = false) {
    const entering = fresh || c.minimized || !c.visible;
    if (peek === c) peek = null;
    overview = false;
    hidden = false;
    current = c;
    c.minimized = false;
    c.z = ++serial;
    if (entering) c.enter(press);
    if (!c.activeFocus) c.focusKeys();
  }
  function endPeek() { if (peek) dismiss(peek); }
  function minimize(c, animate = true) {
    if (!c || c.minimized) return;
    c.stopMotion();
    if (animate && motion && c.visible) {
      const index = listed.indexOf(c);
      list.positionViewAtIndex(index, ListView.Contain);
      const chip = list.itemAtIndex(index);
      if (chip) c.shrink(chip.mapToItem(surface, chip.width / 2, chip.height / 2));
    }
    c.minimized = true;
    if (current === c) {
      current = wide ? cards.filter(t => t.visible && !t.minimized && t !== c).sort((a,b) => b.z - a.z)[0] ?? null : null;
      if (current) current.focusKeys(); else releaseKeys();
    }
  }
  function dismiss(c) {
    if (peek === c) peek = null;
    minimize(c, false);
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
      property real inset: 0
      readonly property bool lowered: inset > 0
      readonly property real limit: Math.max(0, workspaceRoot.room - 240)
      property bool previousFold: false
      readonly property bool compact: inset >= 0.4 && !workspaceRoot.wide
      onCompactChanged: {
        if (compact) previousFold = detail.folded;
        detail.folded = compact || previousFold;
      }
      property bool maximized: false
      property int dock: 0
      readonly property real maxSpan: Math.min(workspaceRoot.width, 850 + 4) // Reader plus both borders.
      property real span: 540
      property real tall: 790
      readonly property real narrowY: Math.min(limit, inset * workspaceRoot.room)
      readonly property bool floating: workspaceRoot.wide && !maximized && !dock
      readonly property bool full: !workspaceRoot.wide || maximized
      enabled: !minimized
      visible: retreat.running || workspaceRoot.peek === card || (!workspaceRoot.hidden && !minimized && (workspaceRoot.wide || (workspaceRoot.peek ?? workspaceRoot.current) === card))
      width: full ? maxSpan : Math.min(span, maxSpan)
      height: workspaceRoot.wide ? (floating ? Math.min(tall, workspaceRoot.room) : workspaceRoot.room) : workspaceRoot.room - narrowY
      x: full ? (workspaceRoot.width - width) / 2 : dock < 0 ? 0 : dock > 0 ? workspaceRoot.width - width : Math.max(0, Math.min(posX, workspaceRoot.width - width))
      y: workspaceRoot.wide ? (floating ? Math.max(0, Math.min(posY, workspaceRoot.room - Math.min(tall, workspaceRoot.room))) : 0) : narrowY
      clip: true
      property real reveal: 1
      opacity: reveal
      transform: Scale {
        id: opening
        xScale: card.minimized ? card.reveal : 0.74 + 0.26 * card.reveal
        yScale: xScale
      }
      NumberAnimation { id: appear; target: card; property: "reveal"; from: 0; to: 1; duration: 130; easing.type: Easing.OutCubic }
      NumberAnimation { id: retreat; target: card; property: "reveal"; from: 1; to: 0; duration: 155; easing.type: Easing.InOutQuad }
      function shrink(point) {
        opening.origin.x = point.x - x;
        opening.origin.y = point.y - y;
        retreat.restart();
      }
      function enter(point) {
        retreat.stop();
        if (!workspaceRoot.motion) { reveal = 1; return; }
        opening.origin.x = point ? point.x - x : width / 2;
        opening.origin.y = point ? point.y - surface.y - y : 20;
        appear.restart();
      }
      NumberAnimation { id: resizeSheet; target: card; property: "inset"; duration: 125; easing.type: Easing.OutCubic }
      ParallelAnimation {
        id: coast
        NumberAnimation { id: glideX; target: card; property: "posX"; easing.type: Easing.OutQuad }
        NumberAnimation { id: glideY; target: card; property: "posY"; easing.type: Easing.OutQuad }
      }
      function stopMotion() {
        if (appear.running) appear.complete();
        coast.stop();
        resizeSheet.stop();
      }
      function focusKeys() { catcher.forceActiveFocus(); }
      function minimize() { workspaceRoot.minimize(card); }
      // Qt clears activeTranslation before onActiveChanged reports release.
      property real startX
      property real startY
      readonly property bool wide: workspaceRoot.wide
      function toggleSize() {
        coast.stop();
        if (wide) maximized = !maximized;
        else {
          const to = lowered ? 0 : 0.5;
          if (workspaceRoot.motion) { resizeSheet.to = to; resizeSheet.restart(); }
          else inset = to;
        }
      }
      property point travel
      property real lastMove: 0
      property real originalInset
      function startMove(press, pointer) {
        stopMotion();
        originalInset = inset;
        travel = Qt.point(0, 0);
        startX = x; startY = y;
        if (!wide) { moveBy(pointer.x - press.x, pointer.y - press.y); return; }
        // Keep the grabbed point at the same fraction of the restored header.
        if (maximized) {
          const fraction = mapFromItem(null, press.x, press.y).x / width;
          startX += fraction * (width - Math.min(span, maxSpan));
        }
        if (maximized || dock) {
          dock = 0;
          maximized = false;
          moveBy(pointer.x - press.x, pointer.y - press.y);
        }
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
        lastMove = Date.now();
        if (!wide) {
          if (Math.abs(dy) >= Math.abs(dx)) inset = Math.max(0, Math.min(limit, startY + dy)) / Math.max(1, workspaceRoot.room);
          return;
        }
        if (!floating) return;
        let px = startX + dx, py = startY + dy;
        for (const other of workspaceRoot.cards) {
          if (other === card || other.minimized || !other.visible) continue;
          if (Math.abs(px - other.x - other.width) < 12) px = other.x + other.width;
          if (Math.abs(px + width - other.x) < 12) px = other.x - width;
          if (Math.abs(py - other.y) < 12) py = other.y;
          if (Math.abs(py - other.y - other.height) < 12) py = other.y + other.height;
          if (Math.abs(py + height - other.y) < 12) py = other.y - height;
        }
        posX = Math.max(0, Math.min(workspaceRoot.width - width, px));
        posY = py < 12 ? 0 : Math.min(workspaceRoot.room - height, py > workspaceRoot.room - height - 12 ? workspaceRoot.room - height : py);
      }
      function settle(velocity) {
        const dx = travel.x, dy = travel.y;
        if (!wide) {
          if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy)) {
            inset = originalInset;
            workspaceRoot.cycle(dx < 0 ? 1 : -1);
          } else if (startY + dy > workspaceRoot.room * 0.9) {
            inset = originalInset;
            workspaceRoot.minimize(card);
          }
          return;
        }
        if (!floating) return;
        if (Math.abs(dx) > 12) dock = x < 10 ? -1 : x + width > workspaceRoot.width - 10 ? 1 : 0;
        if (dock || Date.now() - lastMove > 80) return;
        // Coast under constant deceleration. Bound the impulse of short, fast flicks.
        const speed = Math.hypot(velocity.x, velocity.y);
        const distance = Math.hypot(dx, dy);
        if (speed < 500 || distance < 24 || !workspaceRoot.motion) return;
        const launch = Math.min((speed - 500) * 0.65, 3000);
        const travelPx = Math.min(launch * launch / (2 * 8500), distance * 1.25);
        if (travelPx < 2) return;
        glideX.to = Math.max(0, Math.min(workspaceRoot.width - width, x + travelPx * velocity.x / speed));
        glideY.to = Math.max(0, Math.min(workspaceRoot.room - height, y + travelPx * velocity.y / speed));
        glideX.duration = glideY.duration = Math.round(1000 * Math.sqrt(2 * travelPx / 8500));
        coast.restart();
      }
      Rectangle {
        anchors.fill: parent
        color: Theme.paper
        radius: Theme.consoleLook || card.full ? 0 : 12
        border.width: 2
        border.color: workspaceRoot.current === card ? Theme.accent : Theme.muted
        MouseArea { anchors.fill: parent; acceptedButtons: Qt.AllButtons; onWheel: event => event.accepted = true }
      }
      FocusTap { anchors.fill: parent; onTouched: { card.stopMotion(); workspaceRoot.raise(card); } }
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
      TaskDetail {
        id: detail
        y: 2
        anchors.horizontalCenter: parent.horizontalCenter
        width: parent.width - 4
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
          preventStealing: true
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
            coast.stop();
            origin = mapToItem(workspaceRoot, mouse.x, mouse.y);
            initial = Qt.rect(card.x, card.y, card.width, card.height);
          }
          onPositionChanged: mouse => {
            if (!pressed) return;
            const p = mapToItem(workspaceRoot, mouse.x, mouse.y);
            const dx = p.x - origin.x, dy = p.y - origin.y;
            if (modelData === "west") {
              const right = initial.x + initial.width;
              card.span = Math.min(card.maxSpan, right, Math.max(380, initial.width - dx));
              card.posX = right - card.span;
            } else if (!horizontal) card.span = Math.min(card.maxSpan, workspaceRoot.width - initial.x, Math.max(380, initial.width + dx));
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

  Rectangle {
    visible: workspaceRoot.shelfHeight > 0 || workspaceRoot.overview
    width: parent.width; anchors.top: parent.top
    clip: true
    height: workspaceRoot.overview ? Math.min(workspaceRoot.height, workspaceRoot.cards.length * 44 + 10) : workspaceRoot.shelfHeight
    z: workspaceRoot.serial + 1
    color: Theme.paper
    ListView {
      id: list
      anchors.fill: parent
      anchors.leftMargin: 16; anchors.rightMargin: 16 + overviewButton.width + spacing
      anchors.topMargin: 8; anchors.bottomMargin: 8
      displaced: Transition { enabled: workspaceRoot.motion; NumberAnimation { properties: "x,y"; duration: 110; easing.type: Easing.OutCubic } }
      orientation: workspaceRoot.overview ? ListView.Vertical : ListView.Horizontal
      clip: true; spacing: 6
      objectName: "taskShelf"
      model: workspaceRoot.listed
      delegate: Rectangle {
        required property var modelData
        required property int index
        width: workspaceRoot.overview ? list.width : Math.min(240, Math.max(164, (list.width + list.spacing) / Math.max(1, list.count) - list.spacing))
        readonly property bool selected: workspaceRoot.current === modelData && !workspaceRoot.hidden
        height: 38; radius: 8
        color: selected ? Qt.alpha(Theme.accent, 0.12) : Theme.surface
        border.width: selected ? 2 : 1
        border.color: selected || modelData.page.asked || modelData.page.orgState === "EVAL" ? Theme.accent : Theme.rule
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
            else if (i === index && parent.selected && !workspaceRoot.overview) workspaceRoot.minimize(modelData);
            else if (i === index) workspaceRoot.raise(modelData);
            else if (i >= 0) workspaceRoot.reorder(modelData, list.model[i]);
          }
        }
        TaskTool { anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter; label: "Dismiss"; symbol: "×"; onClicked: workspaceRoot.dismiss(modelData) }
      }
    }
    TaskTool {
      id: overviewButton
      anchors.right: parent.right; anchors.rightMargin: 16; anchors.top: parent.top; anchors.topMargin: 8
      width: 52; height: 38
      symbol: "≡ " + workspaceRoot.listed.length
      label: "All open tasks"
      onClicked: workspaceRoot.overview = !workspaceRoot.overview
    }
  }
}
