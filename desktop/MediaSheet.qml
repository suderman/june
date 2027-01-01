// A media window on TaskWorkspace's upper taskbar (images, PDFs, video, audio, text, files), floated from the preview; or,
// with no SHEET, the whole of a window of its own (FrameWindow.qml).
// Shares TaskDetail's header (the bar, ↗ and ×; drag, float, dock, resize, maximize)
// and Preview.qml's zoom/pan/coast and PDF paging mechanics.
import QtQuick
import QtQuick.Controls
import "Code.mjs" as Code
import "evidence.mjs" as Evidence
import "keys.mjs" as KeyNav
import "scroll.mjs" as Scroll

Item {
  id: page
  property var sheet: null
  property var item: null
  property bool keyboardFocused: false
  // Interface expected by TaskWorkspace alongside TaskDetail.
  readonly property bool replyFocused: false
  readonly property bool changeShown: false
  readonly property bool statePick: false
  readonly property bool assignPick: false
  readonly property string helpSheet: "media"
  readonly property var detail: null
  readonly property var org: null
  readonly property string orgState: ""
  property bool folded: false
  property string view: ""
  property string trail: ""

  signal external(string url)
  signal copyText(string text)
  // What is on show, to go on in a window of its own, or from there back in June; and that window closed.
  signal windowed(var item)
  signal back()
  // Something louder is over it: the preview is playing.
  property bool hushed: false
  readonly property bool up: visible && !(sheet?.minimized ?? false)
  // Put away, this page is unloaded: KEPT is ITEM as it was left, the one selected, its page and where it was playing.
  signal putAway(var kept)
  property bool keepsPlayer: false
  function settle() {
    const player = playerLoader.item, start = player ? player.now() : null;
    if (player) player.active = up && !hushed;
    if (!up && keepsPlayer && what) putAway(Object.assign({}, item, { at: at, page: pageNo, set: set.map((s, i) => i === at ? Object.assign({}, s, { start: start, asSource: asSource }) : s) }));
    keepsPlayer = up;
  }
  onUpChanged: settle()
  onHushedChanged: settle()
  Component.onCompleted: settle()
  readonly property bool browsable: !what?.terminalKey && kind !== "evidence" && kind !== "artifact" && (what?.url ?? "") !== ""
  // It plays in one place at a time.
  function toWindow() {
    const shown = { kind: what.kind ?? "picture", url: what.url, name: what.name, page: pageNo, asSource: asSource };
    if (what.terminalKey) shown.terminalKey = what.terminalKey;
    if (what.originalUrl) shown.originalUrl = what.originalUrl;
    if (playerLoader.item) { shown.start = playerLoader.item.now(); playerLoader.item.rest(); }
    pageLoader.item?.hush();
    windowed(Object.assign({}, shown, { set: set.map((s, i) => i === at ? shown : Object.assign({}, s)), at: at }));
  }
  function toBrowser() {
    if (!browsable) return;
    if (playerLoader.item) playerLoader.item.rest();
    pageLoader.item?.hush();
    external(what.url);
  }

  property var set: []
  property int at: 0
  property var what: null
  property var evidence: null
  readonly property bool stepping: set.length > 1
  // As in Preview.qml: an HTML file's page, or its source as text.
  readonly property string kind: !what ? "picture" : sourced && !asPage ? "text" : (what.kind ?? "picture")
  property bool asSource: false
  property bool pageless: false
  property bool sourceOnly: false
  readonly property bool sourced: what?.kind === "html"
  readonly property bool asPage: sourced && !asSource && !pageless
  // June's connection to the daemon. A page not drawn yet waits for it, and one that failed is tried again with it.
  property bool linked: true
  onLinkedChanged: {
    if (!linked) return;
    if (pageless && !sourceOnly) pageless = false;
    else if (kind === "text" && failed) readWords();
  }
  // The item whose Keys work the sheet, for what a page does not use.
  property Item keysTo: page
  function flipSource() { if (!sourced || sourceOnly) return; if (pageless) { pageless = false; asSource = false; return; } asSource = !asSource; if (asSource) readWords(); }
  readonly property string evidenceSource: evidence?.source ?? ""
  readonly property var evidenceLook: kind === "evidence" ? Evidence.evidenceLook(evidenceSource) : null
  readonly property string title: kind === "evidence"
    ? (evidence ? (Evidence.evidenceHeader(evidence, Date.now()).title || "Recall") : (what?.name || "Recall"))
    : (what?.name ?? "Media")
  readonly property string thumbUrl: kind === "picture" ? (what?.url ?? "") : kind === "pdf" && pages > 0 ? (what?.url ?? "") + "/page/1" : ""
  readonly property string kindLabel: kind === "evidence" ? (evidenceSource || "recall")
    : kind === "picture" ? "image" : kind === "pdf" ? "pdf" : kind === "video" ? "video" : kind === "audio" ? "audio" : kind === "html" ? "page" : sourced ? "source" : kind === "text" ? "text" : "file"

  property int pages: -1
  property int pageNo: 1
  readonly property bool paging: kind === "pdf" && pages > 1
  property string words: ""
  property bool failed: false
  property var lit: null
  readonly property int maxChars: 200000

  readonly property bool zoomable: kind === "picture" || kind === "pdf"
  readonly property real mostZoom: 8
  property real zoom: 1
  property real panX: 0
  property real panY: 0

  function fit() { hand.still(); zoom = 1; panX = 0; panY = 0; }
  onPageNoChanged: fit()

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

  function loadItem(next) {
    if (!next) return;
    // A set passed through a QML signal can be a QVariantList.
    set = next.set?.length > 0 ? Array.from(next.set) : [next];
    at = Math.max(0, Math.min(set.length - 1, next.at ?? 0));
    look(set[at] ?? next);
    pageNo = next.page ?? 1;
  }
  onItemChanged: if (item) loadItem(item)

  function look(entry) {
    what = entry; pages = -1; pageNo = 1; words = ""; failed = false; lit = null; evidence = null; asSource = entry?.asSource === true; pageless = false; sourceOnly = false; fit();
    if (!entry) return;
    if (kind === "evidence") {
      ask(entry.url, text => { try { evidence = JSON.parse(text); } catch (e) { failed = true; } }, () => { failed = true; });
    } else if (kind === "artifact") { words = entry.text ?? ""; lit = entry.lines ?? null; }
    else if (kind === "text") readWords();
    else if (kind === "pdf") {
      ask(entry.url + "/pages", text => { pages = Number(JSON.parse(text).pages) || 0; }, () => { pages = 0; });
    }
  }

  function readWords() {
    if (words !== "") return;
    failed = false;
    ask(what.url + "/highlight", text => { lit = JSON.parse(text).lines ?? null; }, () => {});
    ask(what.url, text => { words = text.length > maxChars ? text.slice(0, maxChars) + "\n…" : text; }, () => { failed = true; });
  }

  function step(by) { if (!stepping) return; at = (at + by + set.length) % set.length; look(set[at]); }
  function next() { if (paging && pageNo < pages) pageNo++; else step(1); }
  function previous() { if (paging && pageNo > 1) pageNo--; else step(-1); }
  function swipe(dx, dy) {
    if (zoom !== 1 || Math.abs(dx) < 64 || Math.abs(dx) <= Math.abs(dy)) return;
    if (dx < 0) next(); else previous();
  }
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
  function toggleBottomTop() {
    if (kind === "evidence") { evidenceView.toggleBottomTop(); return; }
    if (kind !== "text" && kind !== "artifact") return;
    const maxY = Math.max(0, wordsFlick.contentHeight - wordsFlick.height);
    wordsFlick.contentY = wordsFlick.contentY >= maxY - 8 ? 0 : maxY;
  }

  function flipIn(delta) {}
  function bump(delta) {}

  function handleKey(ev) {
    if (!ev || ev.ctrl || ev.alt || ev.meta) return false;
    if ((kind === "video" || kind === "audio") && playerLoader.item && (ev.key === "Space" || ev.text === " ")) {
      playerLoader.item.togglePlay();
      return true;
    }
    const res = KeyNav.dispatchNormalKey(ev, { previewOpen: true, previewZoomed: zoom > 1 });
    if (!res) return false;
    switch (res.action) {
    case "closePreview":
      if (ev.key === "Escape" && sheet) sheet.minimize();
      else if (sheet) sheet.dismissed();
      else back();
      return true;
    case "previewPrev":
      if ((kind === "video" || kind === "audio") && playerLoader.item) playerLoader.item.seekBy(-5000);
      else if (paging || stepping) previous();
      return true;
    case "previewNext":
      if ((kind === "video" || kind === "audio") && playerLoader.item) playerLoader.item.seekBy(5000);
      else if (paging || stepping) next();
      return true;
    case "previewScroll": scrollStep(res.delta); return true;
    case "previewPage": scrollPage(res.delta); return true;
    case "previewBottomTop": toggleBottomTop(); return true;
    case "previewZoom": zoomBy(res.delta > 0 ? 1.4 : 1 / 1.4, 0, 0, 0, 0); return true;
    case "previewPan": zoomBy(1, 0, 0, res.x * stage.width * 0.2, res.y * stage.height * 0.2); return true;
    case "previewFit": fit(); return true;
    case "previewCopy": if (what?.text) copyText(what.text); return true;
    case "previewExternal": toBrowser(); return true;
    case "previewSource": flipSource(); return true;
    }
    return false;
  }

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

  readonly property real corner: sheet && !sheet.full && !Theme.consoleStyle ? 12.5 : 0

  Column {
    anchors.fill: parent
    spacing: 0

    // The header: a drag moves the sheet, or the window it is the whole of; a double click beside the bar changes a
    // sheet's size.
    Item {
      id: header
      objectName: "mediaHandle"
      width: parent.width
      height: 36
      Rectangle { anchors.fill: parent; color: Theme.surface; topLeftRadius: page.corner; topRightRadius: page.corner }
      DragHandler {
        target: null
        enabled: page.sheet !== null
        onActiveChanged: if (active) page.sheet.startMove(centroid.scenePressPosition, centroid.scenePosition)
        onGrabChanged: (transition, point) => {
          if (transition === PointerDevice.UngrabExclusive || transition === PointerDevice.CancelGrabExclusive) page.sheet?.letGo(point);
        }
        onActiveTranslationChanged: if (active) page.sheet.moveBy(activeTranslation.x, activeTranslation.y)
      }
      DragHandler { target: null; enabled: page.sheet === null; onActiveChanged: if (active) page.Window.window.startSystemMove() }
      MouseArea {
        anchors.fill: parent
        cursorShape: Qt.OpenHandCursor
        onDoubleClicked: if (page.sheet) page.sheet.toggleSize()
      }
      Band {
        height: parent.height
        middle: page.sheet ? grip.width : 0
        radius: page.corner
        label: page.kindLabel + " · " + page.title
        count: page.paging ? page.pageNo + "/" + page.pages
          : page.stepping ? (page.at + 1) + "/" + page.set.length
          : page.zoom > 1.01 ? Math.round(page.zoom * 100) + "%" : ""
        TaskTool { visible: page.paging || page.stepping; symbol: "‹"; label: page.paging ? "Previous page" : "Previous item"; onClicked: page.previous() }
        TaskTool { visible: page.paging || page.stepping; symbol: "›"; label: page.paging ? "Next page" : "Next item"; onClicked: page.next() }
        TaskTool { visible: page.zoom > 1.01; symbol: "1:1"; label: "Fit to window"; onClicked: page.fit() }
        TaskTool {
          objectName: "mediaSource"
          visible: page.sourced && !page.sourceOnly
          symbol: page.asPage ? "‹›" : "▤"
          label: page.asPage ? "Show its source" : page.pageless ? "Try the page again" : "Show the page"
          onClicked: page.flipSource()
        }
        // As a task's arrow, a window outside June's; held, the browser.
        TaskTool {
          objectName: "mediaPopOut"
          visible: page.sheet !== null && (page.what?.url ?? "") !== ""
          symbol: "↗"
          label: "Move to its own window" + (page.browsable ? "; hold for the browser" : "")
          onClicked: page.toWindow()
          onPressAndHold: mouse => { if (page.browsable) page.toBrowser(); else mouse.accepted = false; }
        }
        TaskTool { objectName: "mediaDock"; visible: page.sheet === null; symbol: "↙"; label: "Move back to June"; onClicked: page.toWindow() }
        // Closes the view and its tab, or its window (Jon, 2027-01-01: every sheet has it, last).
        TaskTool { objectName: "mediaClose"; label: page.sheet ? "Close" : "Close window"; symbol: "×"; onClicked: page.sheet ? page.sheet.dismissed() : page.back() }
        // Clear of the corner a floating sheet is resized by (TaskWorkspace.qml).
        Item { visible: page.sheet !== null; width: 6; height: 1 }
      }
      SheetGrip { id: grip; objectName: "mediaGrip"; sheet: page.sheet; anchors.centerIn: parent }
    }

    // Media stage.
    Rectangle {
      id: backdrop
      width: parent.width
      height: Math.max(0, parent.height - header.height)
      color: "#14151c"
      bottomLeftRadius: page.corner
      bottomRightRadius: page.corner
      clip: true

      Item {
        id: stage
        anchors.fill: parent
        anchors.margins: page.kind === "evidence" ? 0 : 12

        Rectangle {
          anchors.centerIn: picture
          width: picture.paintedWidth; height: picture.paintedHeight
          scale: page.zoom
          color: "#ffffff"
          visible: page.kind === "pdf" && picture.status === Image.Ready
        }

        Image {
          id: picture
          objectName: "mediaPicture"
          width: parent.width; height: parent.height
          x: page.panX; y: page.panY
          scale: page.zoom
          mipmap: true
          visible: page.kind === "picture" || page.kind === "pdf"
          fillMode: Image.PreserveAspectFit
          asynchronous: true
          property bool originalFailed: false
          onStatusChanged: if (status === Image.Error && original) originalFailed = true
          readonly property string original: page.what?.originalUrl ?? ""
          onOriginalChanged: originalFailed = false
          retainWhileLoading: original !== ""
          source: !page.visible ? ""
            : page.kind === "picture" ? (original && !originalFailed ? original : (page.what?.url ?? ""))
            : page.kind === "pdf" && page.pages > 0 ? (page.what?.url ?? "") + "/page/" + page.pageNo : ""
          sourceSize.width: 4096
          sourceSize.height: 4096
        }

        Text {
          id: whySource
          objectName: "mediaWhy"
          visible: page.pageless && page.words !== ""
          width: parent.width
          wrapMode: Text.Wrap
          horizontalAlignment: Text.AlignHCenter
          text: page.sourceOnly ? "June cannot draw pages here, so this is its source." : "The page could not be loaded, so this is its source."
          font.family: Theme.caption; font.pixelSize: 15; color: "#d7dbe3"
        }

        Rectangle {
          objectName: "mediaWords"
          anchors.fill: parent
          anchors.topMargin: whySource.visible ? whySource.height + 10 : 0
          visible: (page.kind === "text" && page.words !== "") || page.kind === "artifact"
          color: page.lit ? Theme.cardFill : "#fbf8f1"
          radius: 6
          Flickable {
            id: wordsFlick
            anchors.fill: parent; anchors.margins: 14
            clip: true
            contentWidth: width; contentHeight: wordsText.height
            boundsBehavior: Flickable.StopAtBounds
            Glide { view: wordsFlick }
            ScrollBar.vertical: ScrubBar {}
            TextEdit {
              id: wordsText
              width: parent.width
              readOnly: true; selectByMouse: true
              wrapMode: TextEdit.Wrap
              textFormat: page.lit ? TextEdit.RichText : TextEdit.PlainText
              text: page.lit ? Code.html(page.lit) : page.words
              font.family: "monospace"; font.pixelSize: 13
              color: page.lit ? Theme.cardInk : Theme.ink
              selectionColor: Theme.highlight
            }
          }
        }

        EvidenceView {
          id: evidenceView
          objectName: "mediaEvidence"
          anchors.fill: parent
          radius: 0
          visible: page.kind === "evidence" && page.evidence !== null
          evidence: page.evidence
        }

        Loader {
          id: playerLoader
          objectName: "mediaPlayer"
          anchors.fill: parent
          active: page.keepsPlayer && (page.kind === "video" || page.kind === "audio") && (page.what?.url ?? "") !== ""
          source: "VideoPlayer.qml"
          onLoaded: {
            item.audioOnly = Qt.binding(() => page.kind === "audio");
            item.active = page.up && !page.hushed;
            item.entry = Qt.binding(() => page.kind === "video" || page.kind === "audio" ? page.what : null);
            item.external.connect(url => page.external(url));
          }
        }

        // Put away or under the preview it is unloaded, which ends its sound.
        Loader {
          id: pageLoader
          objectName: "mediaPage"
          anchors.fill: parent
          active: page.up && !page.hushed && page.kind === "html" && (page.what?.url ?? "") !== "" && (page.linked || ready)
          source: "WebPage.qml"
          readonly property bool ready: item?.ready ?? false
          readonly property bool broken: active && (status === Loader.Error || (item?.broken ?? false))
          onBrokenChanged: if (broken) Qt.callLater(() => { if (pageLoader.broken) { page.sourceOnly = status === Loader.Error || item.engineless === true; page.pageless = true; page.readWords(); } })
          onReadyChanged: if (ready && page.keyboardFocused) item.takeKeys()
          onLoaded: { item.keysTo = Qt.binding(() => page.keysTo); item.url = Qt.binding(() => page.what?.url ? page.what.url + "/html" : ""); item.escaped.connect(() => page.handleKey({ key: "Escape", text: "" })); }
        }

        Column {
          anchors.centerIn: parent
          readonly property bool plays: page.kind === "video" || page.kind === "audio"
          visible: page.kind === "file" || (plays && playerLoader.status === Loader.Error)
          spacing: 14
          Rectangle {
            objectName: "mediaPlayCard"
            anchors.horizontalCenter: parent.horizontalCenter
            width: parent.plays ? 160 : 84; height: 108; color: "#fbf8f1"; border.color: "#ffffff"; border.width: 2; radius: 6
            Text { anchors.centerIn: parent; visible: parent.parent.plays; text: page.kind === "audio" ? "♪" : "▶"; font.pixelSize: 44; color: "#3a3530" }
            MouseArea { anchors.fill: parent; cursorShape: parent.parent.plays ? Qt.PointingHandCursor : Qt.ArrowCursor; onClicked: if (parent.parent.plays && page.what?.url) page.external(page.what.url) }
          }
          Text {
            anchors.horizontalCenter: parent.horizontalCenter
            text: parent.plays ? "It plays in the browser." : "No preview for this kind of file."
            font.family: Theme.caption; font.pixelSize: 15; color: "#ffffff"
          }
        }
      }

      Text {
        objectName: "mediaStatus"
        anchors.centerIn: parent
        readonly property bool loading: (page.kind === "picture" || (page.kind === "pdf" && page.pages > 0)) ? picture.status !== Image.Ready && picture.status !== Image.Error
          : page.kind === "pdf" ? page.pages < 0 : page.kind === "html" ? !pageLoader.ready : page.kind === "evidence" ? page.evidence === null && !page.failed : page.kind === "text" && page.words === "" && !page.failed
        readonly property bool broken: (page.kind === "picture" || (page.kind === "pdf" && page.pages > 0)) ? picture.status === Image.Error
          : page.kind === "pdf" ? page.pages === 0 : (page.kind === "text" || page.kind === "evidence") && page.failed
        visible: loading || broken
        width: Math.min(implicitWidth, parent.width - 32)
        wrapMode: Text.Wrap
        horizontalAlignment: Text.AlignHCenter
        text: loading ? (page.kind === "html" && !page.linked ? "waiting for June…" : "loading…")
          : page.kind === "evidence" ? "June could not read this evidence. Recall may have rebuilt that day since she cited it."
          : page.kind === "pdf" && page.pages === 0 ? "Its pages could not be read here. Open it in the browser instead."
          : "It could not be loaded. The file may be gone or outside June's media folders."
        font.family: Theme.caption; font.pixelSize: 15; color: "#d7dbe3"
      }

      // Zoom, pan, coast, and pinch over pictures and PDF pages.
      MouseArea {
        id: hand
        objectName: "mediaHand"
        anchors.fill: parent
        visible: page.zoomable
        cursorShape: page.zoom === 1 ? Qt.ArrowCursor : pressed ? Qt.ClosedHandCursor : Qt.OpenHandCursor
        property point press
        property point last
        property bool dragged: false
        function fromMiddle(x, y) { return Qt.point(x - stage.x - stage.width / 2, y - stage.y - stage.height / 2); }
        property var goingX: Scroll.rest()
        property var goingY: Scroll.rest()
        function still() { coast.stop(); goingX = Scroll.rest(); goingY = Scroll.rest(); }
        function pan(dx, dy, lifted) {
          coast.stop();
          if (!lifted) page.zoomBy(1, 0, 0, dx, dy);
          goingX = Scroll.wheel(goingX, { pixelY: dx, phased: true, lifted: lifted, now: Date.now() }).state;
          goingY = Scroll.wheel(goingY, { pixelY: dy, phased: true, lifted: lifted, now: Date.now() }).state;
          if (lifted) coast.start();
        }
        FrameAnimation {
          id: coast
          onTriggered: {
            const x = Scroll.step(hand.goingX, frameTime, Date.now()), y = Scroll.step(hand.goingY, frameTime, Date.now());
            hand.goingX = x.state; hand.goingY = y.state;
            const wasX = page.panX, wasY = page.panY;
            page.zoomBy(1, 0, 0, -x.dy, -y.dy);
            if ((x.done && y.done) || (page.panX === wasX && page.panY === wasY)) hand.still();
          }
        }
        onPressed: mouse => { still(); press = last = Qt.point(mouse.x, mouse.y); dragged = false; }
        onReleased: mouse => {
          if (!dragged) return;
          if (page.zoom === 1) page.swipe(mouse.x - press.x, mouse.y - press.y);
          else pan(0, 0, true);
        }
        onPositionChanged: mouse => {
          if (!dragged && Math.hypot(mouse.x - last.x, mouse.y - last.y) < 6) return;
          dragged = true;
          if (page.zoom > 1) pan(mouse.x - last.x, mouse.y - last.y, false);
          last = Qt.point(mouse.x, mouse.y);
        }
        onDoubleClicked: mouse => {
          const at = fromMiddle(mouse.x, mouse.y);
          if (page.zoom > 1) page.fit(); else page.zoomBy(2.5, at.x, at.y, 0, 0);
        }
        onWheel: wheel => {
          const at = fromMiddle(wheel.x, wheel.y);
          const trackpad = wheel.phase !== Qt.NoScrollPhase || wheel.pixelDelta.x !== 0 || wheel.pixelDelta.y !== 0;
          if (trackpad && !(wheel.modifiers & Qt.ControlModifier)) { pan(wheel.pixelDelta.x, wheel.pixelDelta.y, wheel.phase === Qt.ScrollEnd); return; }
          still();
          page.zoomBy(Math.pow(1.2, wheel.angleDelta.y / 120), at.x, at.y, 0, 0);
        }
        PinchHandler {
          target: null
          onScaleChanged: delta => { hand.still(); const at = hand.fromMiddle(centroid.position.x, centroid.position.y); page.zoomBy(delta, at.x, at.y, 0, 0); }
        }
      }
      // Leave the player's bottom row to its seek bar.
      Item {
        // A page has its own use for a drag: its players' seek bars.
        visible: !page.zoomable && page.stepping && page.kind !== "html"
        width: parent.width
        height: parent.height - (playerLoader.active ? 56 : 0)
        DragHandler {
          target: null
          yAxis.enabled: false
          onGrabChanged: (transition, point) => {
            if (transition !== PointerDevice.UngrabExclusive) return;
            page.swipe(point.scenePosition.x - point.scenePressPosition.x, point.scenePosition.y - point.scenePressPosition.y);
          }
        }
      }
    }
  }
}
