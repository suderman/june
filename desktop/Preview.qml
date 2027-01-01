// A picture or file the user's message brought, shown over the strip rather than in another app, on a dark ground with
// its name, "open in browser" to hand it to the desktop's app, and a close. A picture is fitted to the window; a PDF
// shows a page at a time as the daemon renders them (‹ ›, or the window's arrow keys); an HTML file shows its page, or its
// source (WebPage.qml); a text file shows its words; any
// other file only its name. Esc (the window's shortcut), the close, or a click on the ground closes it. See "Previewing
// what a message brought" in docs/interfaces.org.
import QtQuick
import QtQuick.Controls
import "board.mjs" as Board
import "Code.mjs" as Code
import "scroll.mjs" as Scroll

Item {
  id: preview
  // { kind: "picture" | "pdf" | "video" | "audio" | "html" | "text" | "file" (Strip.previewKind), url, name }, or null when closed. Opened from a
  // message, it also carries `set`, everything the message brought, and `at`, its place there, to step through.
  property var what: null
  property var set: []
  property int at: 0
  readonly property bool stepping: set.length > 1
  // The user's own message (a long note's Show all): drawn as their note in the strip, in its colours and type, sized to
  // its words, not as a page of code.
  readonly property bool note: open && what.note === true
  readonly property bool open: what !== null
  // A picture not sent yet is here whole, with no address a browser could open.
  readonly property bool unsent: open && String(what.url ?? "").startsWith("data:")
  // An HTML file shown as its source is a text file like any other.
  readonly property string kind: !open ? "" : sourced && !asPage ? "text" : (what.kind ?? "picture")
  property bool asSource: false
  // Its page could not be drawn, so its source shows instead of it, as against ASSOURCE, which was asked for; SOURCEONLY
  // when no page can be drawn here at all.
  property bool pageless: false
  property bool sourceOnly: false
  readonly property bool sourced: open && what.kind === "html"
  readonly property bool asPage: sourced && !asSource && !pageless
  // June's connection to the daemon. A page not drawn yet waits for it, and one that failed is tried again with it.
  property bool linked: true
  onLinkedChanged: {
    if (!linked) return;
    if (pageless && !sourceOnly) pageless = false;
    else if (kind === "text" && failed) readWords();
  }
  // The page has the keys, Escape among them.
  readonly property bool pageKeys: pageLoader.item?.focused ?? false
  function flipSource() { if (!sourced || sourceOnly) return; if (pageless) { pageless = false; asSource = false; return; } asSource = !asSource; if (asSource) readWords(); }
  // A PDF's pages: how many (-1 while asking), and the one shown, from 1.
  property int pages: -1
  property int page: 1
  readonly property bool paging: kind === "pdf" && pages > 1
  // A text file's words, or "" while loading; `failed` when it could not be read.
  property string words: ""
  property bool failed: false
  // Code's highlighted lines from the daemon (src/highlight.ts), [[scope, text], ...] each, or null for plain words.
  property var lit: null
  // Recall evidence June cited (kind "evidence", evidence.mjs), as src/evidence.ts reads it; null while it loads.
  property var evidence: null
  // Asks the window to open the url with the desktop's app.
  signal external(string url)
  signal copyText(string text)
  // ↗, where there are windows (WINDOWS): what is on show goes on in one of its own, from the same page or moment.
  property bool windows: false
  signal windowed(var item)
  // ITEM has been on show long enough to have been looked at: the daemon keeps it among the recent files.
  signal seen(var item)
  Timer { id: looking; interval: 1500; onTriggered: if (preview.open) preview.seen(preview.what) }
  readonly property bool movable: windows && open && !note && (!unsent || !!what.terminalKey) && kind !== "artifact" && (what.url ?? "") !== ""
  function toWindow() {
    if (!movable) return;
    const shown = { kind: what.kind ?? "picture", url: what.url, name: what.name, page: page, asSource: asSource };
    if (what.terminalKey) shown.terminalKey = what.terminalKey;
    if (what.originalUrl) shown.originalUrl = what.originalUrl;
    if (playerLoader.item) shown.start = playerLoader.item.now();
    const item = Object.assign({}, shown, { set: set.map((s, i) => i === at ? shown : Object.assign({}, s)), at: at });
    close();
    windowed(item);
  }
  // Space plays or pauses what plays, and the arrows wind it when there is nothing to step to. EV as keys.mjs has it.
  function playKey(ev) {
    const player = playerLoader.item;
    if (!player || ev.ctrl || ev.alt || ev.meta) return false;
    if (ev.key === "Space" || ev.text === " ") player.togglePlay();
    else if (!stepping && (ev.key === "Left" || ev.key === "Right")) player.seekBy(ev.key === "Left" ? -5000 : 5000);
    else return false;
    return true;
  }
  visible: open
  z: 100

  readonly property int maxChars: 200000

  // A picture or a PDF's page, enlarged (Jon, 2026-12-14; the phone's Media.kt zoom does the same): `zoom` times its
  // fitted size, its middle moved by panX and panY from the stage's.
  readonly property bool zoomable: kind === "picture" || kind === "pdf"
  readonly property real mostZoom: 8
  property real zoom: 1
  property real panX: 0
  property real panY: 0
  function fit() { hand.still(); zoom = 1; panX = 0; panY = 0; }
  onPageChanged: fit()
  // Enlarges by BY about a point (X, Y from the stage's middle), which stays under the cursor or the fingers, and moves
  // by DX and DY. A side larger than the stage covers it; a smaller one stays in its middle.
  function zoomBy(by, x, y, dx, dy) {
    if (!zoomable || picture.status !== Image.Ready) return;
    const to = Math.max(1, Math.min(mostZoom, zoom * by));
    const ratio = to / zoom;
    const roomX = Math.max(0, (picture.paintedWidth * to - stage.width) / 2);
    const roomY = Math.max(0, (picture.paintedHeight * to - stage.height) / 2);
    zoom = to;
    panX = Math.max(-roomX, Math.min(roomX, x + (panX - x) * ratio + dx));
    panY = Math.max(-roomY, Math.min(roomY, y + (panY - y) * ratio + dy));
  }

  function show(item) {
    set = item.set ?? [item]; at = item.at ?? 0;
    look(item);
    page = item.page ?? 1;
  }
  function look(item) {
    what = item; pages = -1; page = 1; words = ""; failed = false; lit = null; evidence = null; asSource = item.asSource === true; pageless = false; sourceOnly = false; fit(); looking.restart();
    if (kind === "evidence") ask(item.url, text => { try { evidence = JSON.parse(text); } catch (error) { failed = true; } }, () => { failed = true; });
    if (kind === "artifact") { words = item.text; lit = item.lines ?? null; }
    if (kind === "pdf") ask(item.url + "/pages", text => { pages = Number(JSON.parse(text).pages) || 0; }, () => { pages = 0; });
    else if (kind === "text") readWords();
  }
  function readWords() {
    if (words !== "") return;
    failed = false;
    ask(what.url + "/highlight", text => { lit = JSON.parse(text).lines ?? null; }, () => {});
    ask(what.url, text => { words = text.length > maxChars ? text.slice(0, maxChars) + "\n…" : text; }, () => { failed = true; });
  }
  function close() { what = null; set = []; at = 0; }
  // The whole picture behind a terminal's small copy has been found: it takes its place, at the zoom it was at.
  function sharpen(key, url, name) {
    if (!open) return;
    set = Board.sharpened({ set: set }, key, url, name).set;
    if (what.terminalKey === key) what = Board.sharpened(what, key, url, name);
  }

  // The next or previous of what the message brought, wrapping round.
  function step(by) { if (!stepping) return; at = (at + by + set.length) % set.length; look(set[at]); }
  // The arrow keys: a PDF's pages first, then on to the next or previous thing the message brought.
  function next() { if (paging && page < pages) page++; else step(1); }
  function previous() { if (paging && page > 1) page--; else step(-1); }
  function scrollBy(dy) {
    const maxY = Math.max(0, wordsFlick.contentHeight - wordsFlick.height);
    wordsFlick.contentY = Math.max(0, Math.min(maxY, wordsFlick.contentY + dy));
  }
  function scrollStep(delta) {
    if (kind === "evidence") evidenceView.scrollBy(delta * 84);
    else if (kind === "text" || kind === "artifact") scrollBy(delta * 84);
    else if (delta > 0) next(); else previous();
  }
  function scrollPage(delta) {
    if (kind === "evidence") evidenceView.scrollBy(delta * Math.max(160, evidenceView.height * 0.85));
    else if (kind === "text" || kind === "artifact") scrollBy(delta * Math.max(160, wordsFlick.height * 0.85));
    else if (delta > 0) next(); else previous();
  }
  // NORMAL's keys while it is open (keys.mjs dispatchNormalKey with previewOpen): whether RES was one of them.
  function run(res) {
    if (!res) return false;
    switch (res.action) {
    case "closePreview": close(); return true;
    case "previewPrev": if (paging || stepping) previous(); return true;
    case "previewNext": if (paging || stepping) next(); return true;
    case "previewScroll": scrollStep(res.delta); return true;
    case "previewPage": scrollPage(res.delta); return true;
    case "previewBottomTop": toggleBottomTop(); return true;
    case "previewZoom": zoomBy(res.delta > 0 ? 1.4 : 1 / 1.4, 0, 0, 0, 0); return true;
    case "previewPan": zoomBy(1, 0, 0, res.x * stage.width * 0.2, res.y * stage.height * 0.2); return true;
    case "previewFit": fit(); return true;
    case "previewCopy": if (kind === "artifact" && what.text) copyText(what.text); return true;
    case "previewWindow": toWindow(); return true;
    case "previewSource": flipSource(); return true;
    case "previewExternal": if (kind !== "artifact" && kind !== "evidence" && !unsent && what?.url) { const url = what.url; close(); external(url); } return true;
    }
    return false;
  }
  function toggleBottomTop() {
    if (kind === "evidence") { evidenceView.toggleBottomTop(); return; }
    if (kind !== "text" && kind !== "artifact") return;
    const maxY = Math.max(0, wordsFlick.contentHeight - wordsFlick.height);
    wordsFlick.contentY = wordsFlick.contentY >= maxY - 8 ? 0 : maxY;
  }

  // GET `url`, then `done(text)`, or `fail()`; a reply for a preview since closed or replaced is dropped.
  function ask(url, done, fail) {
    const shown = what;
    const request = new XMLHttpRequest();
    request.onreadystatechange = () => {
      if (request.readyState !== XMLHttpRequest.DONE || what !== shown) return;
      if (request.status === 200) done(request.responseText); else fail();
    };
    request.open("GET", url);
    request.send();
  }

  Rectangle { anchors.fill: parent; color: "#000000"; opacity: 0.86 }
  // A click on the ground closes it; one on what is shown or the buttons does not.
  MouseArea { objectName: "ground"; anchors.fill: parent; onClicked: preview.close(); onWheel: wheel => wheel.accepted = true }

  // The area what is shown fills, between the buttons and the name.
  Item {
    id: stage
    anchors.fill: parent
    anchors.topMargin: 64; anchors.bottomMargin: 56; anchors.leftMargin: 24; anchors.rightMargin: 24

    // A page of a document sits on white, as paper, for a PDF without a background of its own. A sibling drawn before the
    // picture, so it stays behind it; a child of the picture would cover it.
    Rectangle {
      anchors.centerIn: picture
      width: picture.paintedWidth; height: picture.paintedHeight
      scale: preview.zoom
      color: "#ffffff"
      visible: preview.kind === "pdf" && picture.status === Image.Ready
    }

    Image {
      id: picture
      objectName: "picture"
      width: parent.width; height: parent.height
      x: preview.panX; y: preview.panY
      scale: preview.zoom
      mipmap: true
      visible: preview.kind === "picture" || preview.kind === "pdf"
      fillMode: Image.PreserveAspectFit
      asynchronous: true
      property bool originalFailed: false
      onStatusChanged: if (status === Image.Error && original) originalFailed = true
      readonly property string original: preview.what?.originalUrl ?? ""
      onOriginalChanged: originalFailed = false
      retainWhileLoading: original !== ""
      source: preview.kind === "picture" ? (original && !originalFailed ? original : (preview.what?.url ?? ""))
        : preview.kind === "pdf" && preview.pages > 0 ? preview.what.url + "/page/" + preview.page : ""
      sourceSize.width: 4096
      sourceSize.height: 4096
    }

    Rectangle {
      objectName: "words"
      anchors.centerIn: parent
      width: Math.min(parent.width, preview.note ? 720 : 820)
      height: preview.note ? Math.min(parent.height, text.height + 38) : parent.height
      visible: (preview.kind === "text" && preview.words !== "") || preview.kind === "artifact"
      color: preview.note ? Theme.noteFill : preview.lit ? Theme.cardFill : "#fbf8f1"
      radius: preview.note ? 14 : 6
      border.color: preview.note ? Theme.noteLine : "transparent"; border.width: preview.note ? 2 : 0
      MouseArea { anchors.fill: parent }
      Text {
        id: noteMarker
        visible: preview.note
        x: 18; y: 18
        text: "›"
        font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 16
        color: Theme.noteLine
      }
      Flickable {
        id: wordsFlick
        anchors.fill: parent; anchors.margins: 18
        anchors.leftMargin: preview.note ? 18 + noteMarker.implicitWidth + 8 : 18
        clip: true
        contentWidth: width; contentHeight: text.height
        boundsBehavior: Flickable.StopAtBounds
        Glide { view: wordsFlick }
        ScrollBar.vertical: ScrubBar {}
        TextEdit {
          id: text
          objectName: "text"
          width: parent.width
          readOnly: true; selectByMouse: true
          wrapMode: TextEdit.Wrap
          textFormat: preview.lit ? TextEdit.RichText : TextEdit.PlainText
          text: preview.lit ? Code.html(preview.lit) : preview.words
          font.family: preview.note ? Theme.caption : "monospace"; font.pixelSize: preview.note ? 16 : 14
          font.weight: preview.note ? Font.Medium : Font.Normal
          color: preview.note ? Theme.noteInk : preview.lit ? Theme.cardInk : Theme.ink
          selectionColor: Theme.highlight
        }
      }
    }

    // Recall evidence, as its source shows it.
    EvidenceView {
      id: evidenceView
      objectName: "evidence"
      anchors.centerIn: parent
      width: Math.min(parent.width, page ? 760 : 560)
      height: parent.height
      visible: preview.kind === "evidence" && preview.evidence !== null
      evidence: preview.evidence
    }

    Loader {
      id: playerLoader
      anchors.fill: parent
      active: (preview.kind === "video" || preview.kind === "audio") && (preview.what?.url ?? "") !== ""
      source: "VideoPlayer.qml"
      onLoaded: {
        item.audioOnly = Qt.binding(() => preview.kind === "audio");
        item.active = Qt.binding(() => preview.open);
        item.entry = Qt.binding(() => preview.kind === "video" || preview.kind === "audio" ? preview.what : null);
        item.external.connect(url => preview.external(url));
      }
    }

    // A click on a page, or beside its words while it loads, is not one on the ground.
    MouseArea { anchors.fill: pageLoader; visible: pageLoader.active }
    // An HTML file's page, clear of the arrows at the sides. Unloaded as soon as it is not what shows, which ends its sound.
    Loader {
      id: pageLoader
      objectName: "page"
      anchors.fill: parent
      anchors.leftMargin: preview.stepping ? 48 : 0; anchors.rightMargin: anchors.leftMargin
      active: preview.kind === "html" && (preview.what?.url ?? "") !== "" && (preview.linked || ready)
      source: "WebPage.qml"
      readonly property bool ready: item?.ready ?? false
      readonly property bool broken: active && (status === Loader.Error || (item?.broken ?? false))
      onBrokenChanged: if (broken) Qt.callLater(() => { if (pageLoader.broken) { preview.sourceOnly = status === Loader.Error || item.engineless === true; preview.pageless = true; preview.readWords(); } })
      onReadyChanged: if (ready) item.takeKeys()
      onLoaded: { item.keysTo = preview; item.url = Qt.binding(() => preview.what?.url ? preview.what.url + "/html" : ""); item.escaped.connect(preview.close); }
    }

    // Any other file: its page, folded at the corner, and that there is nothing to show of it here. A video or a
    // recording falls back to opening in the browser if QtMultimedia is absent.
    Column {
      anchors.centerIn: parent
      readonly property bool plays: preview.kind === "video" || preview.kind === "audio"
      visible: preview.kind === "file" || (plays && playerLoader.status === Loader.Error)
      spacing: 14
      Rectangle {
        objectName: "playCard"
        anchors.horizontalCenter: parent.horizontalCenter
        width: parent.plays ? 160 : 84; height: parent.plays ? 108 : 108; color: "#fbf8f1"; border.color: "#ffffff"; border.width: 2; radius: 4
        Text { anchors.centerIn: parent; visible: parent.parent.plays; text: preview.kind === "audio" ? "♪" : "▶"; font.pixelSize: 44; color: "#3a3530" }
        MouseArea { anchors.fill: parent; cursorShape: parent.parent.plays ? Qt.PointingHandCursor : Qt.ArrowCursor; onClicked: if (parent.parent.plays) preview.external(preview.what.url) }
      }
      Text {
        anchors.horizontalCenter: parent.horizontalCenter
        text: parent.plays ? "It plays in the browser." : "No preview for this kind of file."
        font.family: Theme.caption; font.pixelSize: 16; color: "#ffffff"
      }
    }
  }

  Text {
    objectName: "status"
    anchors.centerIn: parent
    readonly property bool loading: (preview.kind === "picture" || (preview.kind === "pdf" && preview.pages > 0)) ? picture.status !== Image.Ready && picture.status !== Image.Error
      : preview.kind === "pdf" ? preview.pages < 0 : preview.kind === "html" ? !pageLoader.ready : preview.kind === "evidence" ? preview.evidence === null && !preview.failed : preview.kind === "text" && preview.words === "" && !preview.failed
    readonly property bool broken: (preview.kind === "picture" || (preview.kind === "pdf" && preview.pages > 0)) ? picture.status === Image.Error
      : preview.kind === "pdf" ? preview.pages === 0 : (preview.kind === "text" || preview.kind === "evidence") && preview.failed
    visible: loading || broken
    text: loading ? (preview.kind === "html" && !preview.linked ? "waiting for June…" : "loading…") : preview.kind === "evidence" ? "June could not read this evidence. Recall may have rebuilt that day since she cited it."
      : preview.kind === "pdf" && preview.pages === 0 ? "Its pages could not be read here. Open it in the browser instead."
      : "It could not be loaded. June's inbox may have dropped it."
    font.family: Theme.caption; font.pixelSize: 16; color: "#ffffff"
  }

  Text {
    anchors.bottom: parent.bottom; anchors.bottomMargin: 18; anchors.horizontalCenter: parent.horizontalCenter
    width: Math.min(implicitWidth, parent.width - 48)
    elide: Text.ElideMiddle
    text: preview.open ? (preview.stepping && preview.kind !== "picture" ? (preview.at + 1) + " of " + preview.set.length + "  ·  " : "") + (preview.what.name ?? "") + (preview.kind === "pdf" && preview.pages > 0 ? "  ·  page " + preview.page + " of " + preview.pages : "") + (preview.pageless ? "  ·  page unavailable, source shown" : preview.asSource ? "  ·  source" : "") : ""
    font.family: Theme.caption; font.pixelSize: 15; color: "#ffffff"
  }

  // The picture's hand, over the whole window and under the buttons: the mouse wheel zooms at the cursor, a trackpad's
  // pinch too, its two-finger scroll moves the picture (zooming with Ctrl), a drag moves it, and a double click goes in
  // and back out. A click beside a fitted picture closes, as one on the ground does.
  MouseArea {
    id: hand
    objectName: "hand"
    anchors.fill: parent
    visible: preview.zoomable
    cursorShape: preview.zoom === 1 ? Qt.ArrowCursor : pressed ? Qt.ClosedHandCursor : Qt.OpenHandCursor
    property point last
    property bool dragged: false
    function fromMiddle(x, y) { return Qt.point(x - stage.x - stage.width / 2, y - stage.y - stage.height / 2); }
    // The picture moved by DX and DY under the fingers or the mouse, which coasts on once they let go (scroll.mjs).
    property var goingX: Scroll.rest()
    property var goingY: Scroll.rest()
    function still() { coast.stop(); goingX = Scroll.rest(); goingY = Scroll.rest(); }
    function pan(dx, dy, lifted) {
      coast.stop();
      if (!lifted) preview.zoomBy(1, 0, 0, dx, dy);
      goingX = Scroll.wheel(goingX, { pixelY: dx, phased: true, lifted: lifted, now: Date.now() }).state;
      goingY = Scroll.wheel(goingY, { pixelY: dy, phased: true, lifted: lifted, now: Date.now() }).state;
      if (lifted) coast.start();
    }
    FrameAnimation {
      id: coast
      onTriggered: {
        const x = Scroll.step(hand.goingX, frameTime, Date.now()), y = Scroll.step(hand.goingY, frameTime, Date.now());
        hand.goingX = x.state; hand.goingY = y.state;
        const wasX = preview.panX, wasY = preview.panY;
        preview.zoomBy(1, 0, 0, -x.dy, -y.dy);
        if ((x.done && y.done) || (preview.panX === wasX && preview.panY === wasY)) hand.still();
      }
    }
    onPressed: mouse => { still(); last = Qt.point(mouse.x, mouse.y); dragged = false; }
    onReleased: if (dragged) pan(0, 0, true)
    onPositionChanged: mouse => {
      if (!dragged && Math.hypot(mouse.x - last.x, mouse.y - last.y) < 6) return;
      dragged = true;
      pan(mouse.x - last.x, mouse.y - last.y, false);
      last = Qt.point(mouse.x, mouse.y);
    }
    onClicked: mouse => {
      const at = fromMiddle(mouse.x, mouse.y);
      if (!dragged && preview.zoom === 1 && (Math.abs(at.x) > picture.paintedWidth / 2 || Math.abs(at.y) > picture.paintedHeight / 2)) preview.close();
    }
    onDoubleClicked: mouse => {
      const at = fromMiddle(mouse.x, mouse.y);
      if (preview.zoom > 1) preview.fit(); else preview.zoomBy(2.5, at.x, at.y, 0, 0);
    }
    onWheel: wheel => {
      const at = fromMiddle(wheel.x, wheel.y);
      const trackpad = wheel.phase !== Qt.NoScrollPhase || wheel.pixelDelta.x !== 0 || wheel.pixelDelta.y !== 0;
      if (trackpad && !(wheel.modifiers & Qt.ControlModifier)) { pan(wheel.pixelDelta.x, wheel.pixelDelta.y, wheel.phase === Qt.ScrollEnd); return; }
      still();
      preview.zoomBy(Math.pow(1.2, wheel.angleDelta.y / 120), at.x, at.y, 0, 0);
    }
    PinchHandler {
      target: null
      onScaleChanged: delta => { hand.still(); const at = hand.fromMiddle(centroid.position.x, centroid.position.y); preview.zoomBy(delta, at.x, at.y, 0, 0); }
    }
  }

  Row {
    anchors.top: parent.top; anchors.topMargin: 16; anchors.right: parent.right; anchors.rightMargin: 16
    spacing: 10
    Button { objectName: "previous"; label: "Previous page"; symbol: "‹"; visible: preview.paging; dim: preview.page <= 1; onClicked: preview.previous() }
    Button { objectName: "next"; label: "Next page"; symbol: "›"; visible: preview.paging; dim: preview.page >= preview.pages; onClicked: preview.next() }
    Button { objectName: "copy"; label: copied.running ? "Copied" : "Copy full text"; symbol: copied.running ? "✓" : "⧉"; visible: preview.kind === "artifact"; onClicked: { preview.copyText(preview.what.text); copied.restart(); } }
    Button { objectName: "source"; label: preview.asPage ? "Show its source" : preview.pageless ? "Try the page again" : "Show the page"; symbol: preview.asPage ? "‹›" : "▤"; visible: preview.sourced && !preview.sourceOnly; onClicked: preview.flipSource() }
    Button { objectName: "popOut"; label: "Move to its own window"; symbol: "↗"; visible: preview.movable; onClicked: preview.toWindow() }
    Button { objectName: "external"; label: "Open in browser"; symbol: "globe"; visible: preview.kind !== "artifact" && preview.kind !== "evidence" && !preview.unsent; onClicked: preview.external(preview.what.url) }
    Button { objectName: "close"; label: "Close preview"; symbol: "×"; onClicked: preview.close() }
  }

  // Between the things a message brought: a large arrow at each side, clear of what is shown.
  Button { objectName: "back"; label: "Previous item"; symbol: "←"; big: true; visible: preview.stepping; anchors.left: parent.left; anchors.leftMargin: 16; anchors.verticalCenter: parent.verticalCenter; onClicked: preview.step(-1) }
  Button { objectName: "forward"; label: "Next item"; symbol: "→"; big: true; visible: preview.stepping; anchors.right: parent.right; anchors.rightMargin: 16; anchors.verticalCenter: parent.verticalCenter; onClicked: preview.step(1) }

  Timer { id: copied; interval: 1600 }
  onWhatChanged: copied.stop()

  component Button: TaskTool {
    property bool dim: false
    property bool big: false
    width: big ? 48 : 44
    height: width
    activeFocusOnTab: true
    enabled: !dim
    opacity: dim ? 0.55 : 1
    Keys.onReturnPressed: clicked(null)
    Keys.onSpacePressed: clicked(null)
    Rectangle {
      anchors.fill: parent
      z: -1
      radius: 8
      color: parent.objectName === "float" ? Theme.chipFill : Theme.surface
      border.width: parent.activeFocus ? 3 : 1
      border.color: parent.activeFocus ? Theme.highlight : parent.objectName === "float" ? Theme.chipLine : Theme.rule
    }
  }
}
