// The strip itself: the panels newest at the bottom, with momentum scrolling (scroll.mjs) and paging, staying on the
// newest panel unless the reader has scrolled away. The desktop client and the windowed app each hold one over the same model.
import QtQuick
import QtQuick.Controls
import "scroll.mjs" as Scroll
import "keys.mjs" as KeyNav

ListView {
  id: list
  property var voice: null

  property string activity: ""
  property var poses: []
  property real now: Date.now()
  property real hourOverride: -1
  property var scenery: ({ rooms: [], plates: [], props: [] })
  property var sky: null
  // Where the pictures the user's messages brought are served, for their polaroids.
  property string attached: ""
  property bool linked: true
  property var taking: ({})
  signal take(var action)
  // A picture or file a panel asks to show over the strip: { kind, url, name }.
  signal preview(var item)
  signal copyText(string text)
  // A link in June's words was clicked, in either look.
  signal link(string url)
  // The console style instead of the comic strip.
  property bool consoleStyle: Theme.consoleStyle

  // The panel holding a moment opened from June's history, outlined until another day opens; "" for none.
  property string marked: ""
  // Keyboard NORMAL mode focus & selected panel index (0 = newest, -1 = none/newest).
  property bool keyboardFocused: false
  property int cursorIndex: -1
  onCountChanged: {
    if (cursorIndex >= count) cursorIndex = count - 1;
    // A panel added in front of the newest one, not a list rebuilt one row at a time: it may glide in (hold).
    const newest = count > 0 ? model.get(0).pid : "";
    arriving = count === rows + 1 && rows > 0 && model.get(1).pid === newestPid ? newest : "";
    rows = count;
    newestPid = newest;
    // The list places the new panel in its next layout; the panel above it reports the move from there (held below).
    const above = arriving !== "" && !landingTop && !widthQuiet.running ? itemAtIndex(1) : null;
    pushed = above;
    pushedFrom = above ? above.y : 0;
    if (above) arrivalWindow.restart();
    if (follow) Qt.callLater(list.followNewest);
  }
  property int rows: 0
  property string newestPid: ""
  property string arriving: ""
  property var pushed: null
  property real pushedFrom: 0

  // Whether to stay on the newest panel, and the wheel's momentum.
  property bool follow: true
  property bool landingTop: false
  property var scrollState: Scroll.rest()

  verticalLayoutDirection: ListView.BottomToTop
  // Panels two screens either side stay made, so stepping and paging meet measured panels rather than estimates.
  cacheBuffer: Math.max(800, height * 2)
  spacing: 14
  clip: true
  opacity: linked ? 1 : 0.5
  // Stay on the newest panel as panels arrive and settle their height, unless the user has scrolled away;
  // likewise hold the visual top briefly after jumping there with Z while the oldest panel measures itself.
  function snapTop() {
    if (!landingTop) return;
    positionViewAtEnd();
    contentY = originY;
  }
  onContentHeightChanged: {
    if (holding >= 0 && !follow) reholdPanel();
    if (follow) Qt.callLater(list.followNewest);
    else if (landingTop) Qt.callLater(list.snapTop);
  }
  function followNewest() {
    if (follow && !glide.running) positionViewAtBeginning();
  }

  // The newest panel changes size as she writes, calls tools and settles, and a new one arrives in front. Following, the
  // list hangs from the newest panel, which eases its own height (Panel.qml), so the panels above move with its edge; a
  // new panel holds them where they were and the strip glides briefly to it. Reading earlier panels stays still.
  // Reduced motion, a panel's first measuring, a rebuilt list and a width change snap.
  property bool motion: Qt.styleHints.accessibility.motionPreference !== 1
  NumberAnimation {
    id: glide
    target: list
    property: "contentY"
    duration: 160
    easing.type: Easing.OutCubic
    onFinished: list.followNewest()
  }
  Timer { id: widthQuiet; interval: 250 }
  onWidthChanged: { glide.stop(); pushed = null; widthQuiet.restart(); }
  function newestResized(eased) {
    pushed = null;
    if (landingTop || widthQuiet.running || count < 2) return;
    // Following, only a glide toward an arriving panel needs its target moved.
    if (follow && !glide.running) return;
    // How far the panel above moves when the list lays itself out for the change: nothing when the list hangs from it.
    const above = itemAtIndex(1);
    if (!above) return;
    const was = above.y;
    forceLayout();
    hold(itemAtIndex(1) === above ? above.y - was : 0, eased);
  }
  // The panel that was newest moved as the list made room for one arriving in front of it, perhaps in more than one
  // layout when its own words changed in the same update; each move is held while the list settles.
  function arrivalMoved(cell) {
    if (cell !== pushed) return;
    const dh = cell.y - pushedFrom;
    pushedFrom = cell.y;
    hold(dh, true);
  }
  Timer { id: arrivalWindow; interval: 100; onTriggered: list.pushed = null }
  // Keep the panels above the newest where they were after they moved by `dh`, then glide to the newest when following.
  function hold(dh, eased) {
    if (Math.abs(dh) < 0.5 || contentHeight < height) return;
    const top = originY;
    const bottom = originY + contentHeight - height;
    // Following, a shrinking panel may start the glide just past the bottom.
    const held = Math.max(top, follow ? contentY + dh : Math.min(bottom, contentY + dh));
    if (!follow) {
      if (!paging.running) contentY = held;
      return;
    }
    if (!eased || !motion || Math.abs(dh) > height) { glide.stop(); return; }
    glide.stop();
    positionViewAtBeginning();
    glide.from = held;
    glide.to = contentY;
    contentY = held;
    glide.start();
  }
  onOriginYChanged: {
    if (landingTop) Qt.callLater(list.snapTop);
    else if (holding >= 0) reholdPanel();
  }
  onMovementEnded: follow = atYEnd

  function scrollBy(dy) {
    const top = originY;
    const bottom = originY + Math.max(0, contentHeight - height);
    const next = Math.max(top, Math.min(bottom, contentY + dy));
    if (next === top || next === bottom) scrollState = Scroll.halt();
    contentY = next;
  }
  // Momentum scrolling: a wheel notch glides, a touchpad coasts on when the fingers lift.
  WheelHandler {
    target: null
    acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
    onWheel: event => {
      list.holding = -1;
      glide.stop();
      list.follow = false;
      list.landingTop = false;
      settleTop.stop();
      const r = Scroll.wheel(list.scrollState, { angleY: event.angleDelta.y, pixelY: event.pixelDelta.y, phased: event.phase !== Qt.NoScrollPhase, lifted: event.phase === Qt.ScrollEnd, now: Date.now() });
      list.scrollState = r.state;
      if (r.dy !== 0) list.scrollBy(r.dy);
      glider.running = true;
      event.accepted = true;
    }
  }
  FrameAnimation {
    id: glider
    running: false
    onTriggered: {
      const r = Scroll.step(list.scrollState, frameTime, Date.now());
      list.scrollState = r.state;
      if (r.dy !== 0) list.scrollBy(r.dy);
      if (r.done) { running = false; list.follow = list.atYEnd; }
    }
  }
  NumberAnimation {
    id: paging
    target: list
    property: "contentY"
    duration: 260
    easing.type: Easing.OutCubic
    onFinished: list.follow = list.atYEnd
  }
  /** Page toward newer panels (1) or earlier ones (-1). */
  function page(direction) {
    holding = -1;
    // The user is moving: stop following the newest panel first, or the follow snaps back as panels come into view.
    follow = false;
    landingTop = false;
    settleTop.stop();
    scrollState = Scroll.rest();
    glider.running = false;
    glide.stop();
    paging.stop();
    paging.from = contentY;
    paging.to = Scroll.pageTarget(contentY, height, originY, originY + Math.max(0, contentHeight - height), direction);
    paging.start();
  }
  // Opening lands on the newest panel; panels measure themselves a moment later, so land again once they have.
  Timer { id: settle; interval: 120; onTriggered: if (list.follow) list.positionViewAtBeginning() }
  Timer { id: settleTop; interval: 260; onTriggered: { if (list.landingTop) { list.snapTop(); list.landingTop = false; } } }
  function landOnNewest() {
    holding = -1;
    glide.stop();
    landingTop = false;
    settleTop.stop();
    follow = true;
    cursorIndex = count > 0 ? 0 : -1;
    scrollState = Scroll.rest();
    glider.running = false;
    positionViewAtBeginning();
    settle.restart();
  }
  function landOnOldest() {
    holding = -1;
    if (count === 0) return;
    glide.stop();
    follow = false;
    landingTop = true;
    scrollState = Scroll.rest();
    glider.running = false;
    paging.stop();
    cursorIndex = count - 1;
    snapTop();
    Qt.callLater(list.snapTop);
    settleTop.restart();
  }
  /** Step panel cursor: delta -1 = older (up), +1 = newer (down). */
  function stepPanel(delta) {
    if (count === 0) return;
    glide.stop();
    follow = false;
    landingTop = false;
    settleTop.stop();
    scrollState = Scroll.rest();
    glider.running = false;
    paging.stop();
    const cur = cursorIndex < 0 ? 0 : cursorIndex;
    // BottomToTop: index 0 is newest (bottom), higher index is older (up).
    const next = Math.max(0, Math.min(count - 1, cur - delta));
    cursorIndex = next;
    if (next === 0) { landOnNewest(); return; }
    settleAt(next);
  }
  /** Jump to previous (-1, older/up) or next (+1, newer/down) conversation exchange (panel with a user turn). */
  function stepExchange(delta) {
    if (count === 0) return;
    // From the panel on screen when paging or the wheel has left the cursor behind (Jon, 2026-12-10: n after N went back).
    let cur = cursorIndex < 0 ? 0 : cursorIndex;
    const at = itemAtIndex(cur);
    if (!at || at.y + at.height <= contentY || at.y >= contentY + height) {
      const shown = indexAt(width / 2, contentY + height / 2);
      if (shown >= 0) cur = shown;
    }
    const dir = delta < 0 ? 1 : -1; // BottomToTop: older = higher index, newer = lower index.
    let target = -1;
    for (let i = cur + dir; i >= 0 && i < count; i += dir) {
      try {
        const p = JSON.parse(model.get(i).json);
        if (Array.isArray(p.elements) && p.elements.some(e => e && e.kind === "user")) { target = i; break; }
      } catch (e) {}
    }
    // Past the newest of the user's turns is the newest panel; before the oldest, nowhere to go.
    if (target < 0) { if (delta > 0) landOnNewest(); return; }
    if (target === 0) { landOnNewest(); return; }
    glide.stop();
    follow = false;
    landingTop = false;
    settleTop.stop();
    scrollState = Scroll.rest();
    glider.running = false;
    paging.stop();
    // One panel at a time, as j and k go: positioned straight at a panel the list has not made, it guesses where that
    // is, then moves its origin once the panels between have measured, leaving the view on another panel and flashing.
    for (let i = cur; i !== target; i += dir) settleAt(i + dir);
    cursorIndex = target;
    showPanelTop(target);
  }
  // Positions panel `index` in view and holds it there while the panels around it measure themselves.
  function settleAt(index) {
    positionViewAtIndex(index, ListView.Contain);
    keepPanel(index, NaN);
  }
  // A panel just made measures itself a frame later, and the list then re-estimates the panels it has not made, which in
  // this bottom-to-top list moves its origin and the panels under a still contentY: the view showed another panel, then
  // the next n started from there (Jon, 2026-12-10: n and p flickered and landed wrong). For a moment after a step, each
  // such move puts the panel back where it landed.
  property int holding: -1
  // Where the held panel's top sits in the view; NaN puts it in view as positionViewAtIndex's Contain would.
  property real holdOffset: NaN
  Timer { id: holdTimer; interval: 500; onTriggered: list.holding = -1 }
  FrameAnimation { running: list.holding >= 0; onTriggered: list.reholdPanel() }
  function keepPanel(index, offset) {
    holding = index;
    const it = itemAtIndex(index);
    holdOffset = offset !== undefined ? offset : it ? it.y - contentY : NaN;
    holdTimer.restart();
    reholdPanel();
  }
  function reholdPanel() {
    if (holding < 0 || holding >= count) return;
    let it = itemAtIndex(holding);
    if (!it) {
      positionViewAtIndex(holding, ListView.Contain);
      it = itemAtIndex(holding);
      if (!it) return;
    }
    const offset = isNaN(holdOffset) ? Math.max(0, Math.min(it.y - contentY, height - it.height)) : holdOffset;
    const want = Math.max(originY, Math.min(originY + Math.max(0, contentHeight - height), it.y - offset));
    // Held until the list has stopped moving it for a moment.
    if (Math.abs(want - contentY) > 0.5) { contentY = want; holdTimer.restart(); }
  }
  // The panel at `index` with its top, where the user's note is, at the top of the view (or as near as the strip's ends
  // allow): one place to land from either direction.
  function showPanelTop(index) {
    keepPanel(index, 0);
  }
  /** Jon's Emacs `Z`: go to bottom (newest); if already at bottom, go to top (oldest). */
  function toggleBottomTop() {
    if (count === 0) return;
    if (atYEnd && (cursorIndex <= 0)) landOnOldest();
    else landOnNewest();
  }
  /** Currently cursor-focused panel object (or newest panel when cursor is unset). */
  function focusedPanel() {
    if (count === 0) return null;
    const idx = cursorIndex >= 0 && cursorIndex < count ? cursorIndex : 0;
    try { return JSON.parse(model.get(idx).json); } catch (e) { return null; }
  }
  /** Toggles tool chips/cards open or closed on the currently focused panel (Org-style Tab). */
  function toggleFocusedTools() {
    if (count === 0) return false;
    const idx = cursorIndex >= 0 && cursorIndex < count ? cursorIndex : 0;
    const kids = list.contentItem ? list.contentItem.children : [];
    for (let i = 0; i < kids.length; i++) {
      const c = kids[i];
      if (c && c.index === idx && c.item && typeof c.item.toggleTools === "function") return c.item.toggleTools();
    }
    return false;
  }
  /** Collects visible actionable targets across panels in view, newest first, with home-row hint codes. */
  function collectVisibleHints(targetItem) {
    if (!targetItem || count === 0) return [];
    const boundsTop = list.mapToItem(targetItem, 0, 0);
    const minY = boundsTop.y;
    const maxY = boundsTop.y + list.height;
    const cells = [];
    const kids = list.contentItem ? list.contentItem.children : [];
    for (let i = 0; i < kids.length; i++) {
      const c = kids[i];
      if (!c || c.item === undefined || !c.item || typeof c.item.collectHints !== "function") continue;
      if (c.y + c.height < list.contentY - 8 || c.y > list.contentY + list.height + 8) continue;
      cells.push(c);
    }
    cells.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    const raw = [];
    for (let i = 0; i < cells.length; i++) {
      const hs = cells[i].item.collectHints(targetItem, list.attached);
      for (let j = 0; j < hs.length; j++) {
        const h = hs[j];
        if (h.y < minY - 12 || h.y > maxY - 12) continue;
        raw.push(h);
      }
    }
    const codes = KeyNav.hintLabels(raw.length);
    for (let i = 0; i < raw.length; i++) raw[i].code = codes[i];
    return raw;
  }
  // A day just opened: its newest panel, or with `panel`, that panel in the middle of the view, landing again once the
  // panels around it have measured themselves.
  property string landing: ""
  Timer { id: settleOnPanel; interval: 120; onTriggered: list.showPanel(list.landing) }
  function showPanel(panel) {
    for (let i = 0; i < count; i++) {
      if (model.get(i).pid !== panel) continue;
      positionViewAtIndex(i, ListView.Center);
      return;
    }
  }
  function land(panel) {
    if (panel === "") { landing = ""; landOnNewest(); return; }
    glide.stop();
    follow = false;
    landingTop = false;
    settleTop.stop();
    scrollState = Scroll.rest();
    glider.running = false;
    paging.stop();
    landing = panel;
    Qt.callLater(showPanel, panel);
    settleOnPanel.restart();
  }

  // A thin scrub bar on the right, shown while the pointer is over the strip or the bar is held, to sweep through a long
  // day quickly (Jon, 2026-11-27). Holding it stops following the newest panel; letting go at the bottom follows again.
  HoverHandler { id: stripHover }
  ScrollBar.vertical: ScrollBar {
    id: scrub
    policy: ScrollBar.AsNeeded
    minimumSize: 0.04
    padding: 2
    onPressedChanged: {
      if (pressed) {
        glide.stop();
        list.follow = false;
        list.landingTop = false;
        settleTop.stop();
        list.scrollState = Scroll.rest();
        glider.running = false;
        paging.stop();
      } else {
        list.follow = list.atYEnd;
      }
    }
    contentItem: Rectangle {
      implicitWidth: 6
      radius: Theme.consoleStyle ? 0 : 3
      color: scrub.pressed ? Theme.pageInk : Theme.muted
      opacity: scrub.pressed ? 0.9 : scrub.hovered ? 0.75 : stripHover.hovered ? 0.45 : 0
      Behavior on opacity { NumberAnimation { duration: 140 } }
    }
    background: null
  }

  // Back to the newest panel in one click, whenever the strip is scrolled up at all.
  Rectangle {
    id: toNewest
    parent: list
    z: 20
    readonly property bool wanted: !list.follow && !list.atYEnd && list.count > 0
    anchors.right: parent.right
    anchors.bottom: parent.bottom
    anchors.rightMargin: 14
    anchors.bottomMargin: 12
    width: 36
    height: 36
    radius: Theme.consoleStyle ? 4 : 18
    color: Theme.surface
    border.color: newestHover.hovered ? Theme.pageInk : Theme.rule
    border.width: 1
    opacity: wanted ? 1 : 0
    visible: opacity > 0
    Behavior on opacity { NumberAnimation { duration: 140 } }
    Text {
      anchors.centerIn: parent
      text: "▼"
      font.family: Theme.caption
      font.pixelSize: 13
      color: Theme.pageInk
    }
    HoverHandler { id: newestHover; cursorShape: Qt.PointingHandCursor }
    TapHandler { onTapped: { list.landing = ""; list.landOnNewest(); } }
    property var hintPress: () => { list.landing = ""; list.landOnNewest(); }
  }

  // A comic panel, or the same exchange as console lines.
  delegate: Loader {
    id: cell
    required property int index
    required property string json
    required property string pid
    width: list.width
    sourceComponent: list.consoleStyle ? consoleCell : comicCell
    // The newest panel's height changes. Its first measuring snaps, unless it just arrived in front of the strip; a comic
    // panel says when it has measured (Panel.measured).
    onHeightChanged: if (index === 0) list.newestResized(list.arriving === pid || (item !== null && item.measured !== false))
    onYChanged: if (list.pushed === cell) list.arrivalMoved(cell)
    // The moment opened from June's history, or the active NORMAL-mode panel cursor.
    Rectangle {
      // Inside the panel's edge: the list clips anything wider.
      anchors.fill: parent
      z: 9
      visible: (list.marked !== "" && cell.pid === list.marked) || (list.keyboardFocused && (list.cursorIndex >= 0 ? cell.index === list.cursorIndex : cell.index === 0))
      color: "transparent"
      border.color: Theme.accent
      border.width: (list.marked !== "" && cell.pid === list.marked) ? 4 : 2.5
    }
    TakeMenu {
      anchors.fill: parent
      z: 10
      panel: JSON.parse(cell.json)
      linked: list.linked
      taking: list.taking
      onChosen: action => list.take(action)
    }
    Component {
      id: comicCell
      Panel {
        voice: list.voice
        json: cell.json
        width: list.width
        newest: cell.index === 0
        // The panel a new one pushed up eases too: its face often settles in the same update.
        glides: cell.index <= 1 && list.motion
        activity: list.activity
        poses: list.poses
        now: list.now
        hourOverride: list.hourOverride
        scenery: list.scenery
        sky: list.sky
        attached: list.attached
        onPreview: item => list.preview(item)
        onCopyText: text => list.copyText(text)
        onLink: url => list.link(url)
      }
    }
    Component {
      id: consoleCell
      ConsolePanel {
        voice: list.voice
        json: cell.json
        width: list.width
        newest: cell.index === 0
        activity: list.activity
        onPreview: item => list.preview(item)
        onCopyText: text => list.copyText(text)
        onLink: url => list.link(url)
      }
    }
  }
}
