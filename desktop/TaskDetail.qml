// One task's page in a board column, as the phone's TaskSheet.kt draws it: the ticket (board.mjs taskDetail), with the
// state stamp at its left, its title, and below its tear who has it and when, each field the control that changes it;
// then one of three views of the heading itself (heading.mjs taskPage of the daemon's heading reply): Task, its own
// text and sections with checklists to tick; Sessions, the heading's agent sessions, then what was said with the question
// first, the entries and the reply; and Properties,
// its drawer grouped. h and l step the views wherever the cursor is; n and p flip tasks. See "Redesign
// June's Org task detail interface" in the June project notes.
import QtQuick
import QtQuick.Controls
import QtQuick.Dialogs
import "attach.mjs" as Attach
import "board.mjs" as Board
import "heading.mjs" as Heading
import "keys.mjs" as KeyNav
import "desktop.mjs" as Desktop
import "terminal.mjs" as Terms

Item {
  id: page

  property var detail: null
  property string backLabel: "back"
  property bool keyboardFocused: false
  readonly property bool replyFocused: reply.fieldFocused
  // What the last edit said: "saved", or why org-edit refused; with undo, the edit that puts it back.
  property string notice: ""
  property var undo: null
  property string today: ""
  signal back()
  // From a window of its own back to a sheet in June.
  signal dock()
  signal open(string link)
  function openMedia(item) {
    if (page.sheet && typeof page.sheet.openMedia === "function") page.sheet.openMedia(item);
    else mediaPreview.show(item);
  }
  // A link from the sheet: a media file (board.mjs mediaRefs) opens in the preview, an Org or Markdown document is read
  // on the desk (TRAIL), anything else goes out.
  function follow(link) {
    const path = String(link ?? "").replace(/^file:(\/\/(?=\/))?/, "").replace(/::.*$/, "");
    if (page.mediaBase !== "" && (path.startsWith("/") || path.startsWith("~/")) && Board.mediaKind(path) !== "") {
      const ref = { path: path, kind: Board.mediaKind(path), name: path.slice(path.lastIndexOf("/") + 1) };
      page.openMedia(Board.mediaPreview(ref, Board.mediaUrl(page.mediaBase, page.readHost, path)));
      return;
    }
    const doc = (threads?.documentSupported ?? false) ? Heading.documentLink(link) : "";
    if (doc !== "") { page.read(doc); return; }
    page.open(link);
  }
  // The documents the desk reads in place of its task, one inside another (heading.mjs trailOf; Jon, 2026-12-14:
  // reviewing, he stays on the sheet): "" for none. The boards keep it as part of the window's place, so back and
  // forward walk it too.
  property string trail: ""
  // Beside each other on a wide open page (TaskWorkspace.qml): this page with the ticket and the session, and BESIDE, its
  // outline, which is the same task's page with OUTLINEHALF and only its outline and the bar under it. SPLITAT is where
  // the session ends. What belongs to the other half (a document to read, the reply, the ticket's fields) is done there.
  property var beside: null
  property bool outlineHalf: false
  property real splitAt: 0
  readonly property bool paired: !outlineHalf && beside !== null
  readonly property real headerHeight: header.height
  readonly property string fixedView: outlineHalf ? "task" : paired ? "dialog" : ""
  onFixedViewChanged: holdView()
  function holdView() {
    if (fixedView === "" || view === fixedView) return;
    if (paired) sheet.half = view;
    view = fixedView;
  }
  readonly property var docs: Heading.trailOf(trail).docs
  readonly property var docAt: docs.length > 0 ? docs[docs.length - 1] : null
  readonly property bool reading: docAt !== null
  readonly property var docReply: docAt !== null ? (threads?.documents?.[threads.documentSlot(docAt.link, docAt.host)] ?? null) : null
  readonly property var doc: docReply !== null && docReply.error === undefined ? Heading.documentPage(docReply) : null
  // Where the files on show are looked for first: the host a document was read on, else the task's.
  readonly property string readHost: docAt !== null ? (docReply?.host || docAt.host) : host
  // The sections open in each document, by its link, once the reader has folded or opened one.
  property var docOpen: ({})
  // The trail and the view this page last showed, to slide the way it moved and to keep the cursor's row in each.
  property int shownDepth: 0
  property var cursorMemo: ({})
  property int cursorWanted: -1
  function read(link) {
    if (paired) { sheet.half = "task"; beside.read(link); return; }
    const from = view;
    if (currentItem()?.group === "view") cursorMemo[scrollSlot] = cursorAt;
    const next = Heading.trailInto(trail, link, readHost, from);
    // A link followed opens at its top, even one followed before; only back returns to a place.
    const slot = (detail?.key ?? "") + "|task|" + next;
    if (next !== trail) { delete scrollMemo[slot]; delete cursorMemo[slot]; }
    trail = next;
    view = "task";
  }
  // One document back; from the first, the task again, on the tab its link was on.
  function readBack() {
    const from = Heading.trailOf(trail).from;
    trail = Heading.trailBack(trail);
    if (trail === "" && view === "task" && !outlineHalf) view = from;
  }
  function readDone() { trail = ""; }
  function docName(at) { const r = threads?.documents?.[threads.documentSlot(at.link, at.host)]; return r && r.error === undefined ? Heading.documentPage(r).title : Heading.linkName(at.link); }
  function readInEditor() { if ((docReply?.edit ?? "") !== "") page.open("edit:" + docReply.edit); }
  // Back from the Editor, which may have changed it, it is read again.
  // Which cheatsheet the page wants (keys.mjs helpSections).
  readonly property string helpSheet: mediaPreview.open ? "preview" : reading && view === "task" ? "document" : "task"
  readonly property bool editing: (threads?.windowEditorOpen ?? false) || (threads?.editorOpen ?? false)
  onEditingChanged: if (!editing) Qt.callLater(fetchDoc)
  function fetchDoc() { if (docAt !== null && visible) threads?.fetchDocument?.(docAt.link, docAt.host); }
  onTrailChanged: {
    Qt.callLater(fetchDoc);
    // (Read from the trail itself: this handler can run before the docs binding catches up.)
    const d = Heading.trailOf(trail).docs.length;
    if (view === "task" && opened && d !== shownDepth && Qt.styleHints.accessibility.motionPreference !== 1) {
      viewSlide.from = (d > shownDepth ? 1 : -1) * 48;
      viewSlideAnim.restart();
    }
    shownDepth = d;
    showScroll();
  }
  // Where the daemon serves media for this device (the hello's `media`), "" before it says.
  readonly property string mediaBase: threads?.media ?? ""
  // The user's edit (board-edit.ts TaskEdit): a state, an assignment, a reply, a date, a title.
  signal edit(var change)
  // An edit of another task by KEY: done & next's undo, after the sheet has moved on.
  signal editTask(string key, var change)
  // Whether another task is open, for navigation and done & next.
  property bool hasNext: false
  // Asked once a review or question here has been answered or snoozed: open the next item in needs you, if one waits
  // (Jon, 2026-12-18, after T3 Code's send and go to next).
  signal nextNeed()
  readonly property bool needsYou: orgState === "LOOK" || (orgState === "HOLD" && (detail?.ask ?? "") !== "")
  signal copyText(string text)
  signal restoreFocus()
  // The arrows and p / n select the previous or next open task.
  signal flip(int delta)
  property int flipDir: 1
  // The new card comes in from the side it was asked for, like the next card of a stack slid over; a lone
  // sheet nudges and settles instead. Both only move the drawing, so a held key flips as fast as it repeats.
  transform: [
    Translate { id: flipShift },
    Rotation { id: flipTurn; origin.x: page.width / 2; origin.y: page.height }
  ]
  function flipIn(dir) {
    flipDir = dir;
    bumpAnim.stop();
    // The open page keeps its toolbar hit targets stationary during rapid clicks.
    flipShift.x = sheet ? 0 : dir * Math.min(page.width * 0.4, 220);
    flipTurn.angle = sheet ? 0 : dir * 3;
    page.opacity = 0.35;
    flipAnim.restart();
  }
  function bump(dir) {
    flipDir = dir;
    if (!flipAnim.running) bumpAnim.restart();
  }
  ParallelAnimation {
    id: flipAnim
    NumberAnimation { target: flipShift; property: "x"; to: 0; duration: 150; easing.type: Easing.OutCubic }
    NumberAnimation { target: flipTurn; property: "angle"; to: 0; duration: 150; easing.type: Easing.OutCubic }
    NumberAnimation { target: page; property: "opacity"; to: 1; duration: 110 }
  }
  ParallelAnimation {
    id: bumpAnim
    SequentialAnimation {
      NumberAnimation { target: flipShift; property: "x"; to: -page.flipDir * 18; duration: 60; easing.type: Easing.OutQuad }
      NumberAnimation { target: flipShift; property: "x"; to: 0; duration: 180; easing.type: Easing.OutBack }
    }
    NumberAnimation { target: flipTurn; property: "angle"; to: 0; duration: 200; easing.type: Easing.OutCubic }
  }
  property var sheet: null
  // Room at the head's left for the open page's list button.
  readonly property real lead: sheet?.lead ?? 0
  // Shared by both views. Loading a thread or restoring a reading position leaves the ticket alone.
  property bool folded: false
  function unfold() { folded = false; flick.contentY = 0; }
  // Whether June watches the task: as last asked until the
  // daemon answers, else whether her follows name its ID. THREADS is the shell, which sends the ask.
  readonly property bool watchable: (detail?.id ?? "") !== "" && threads !== null && threads.watchHeld !== undefined
  readonly property bool watched: {
    const held = threads?.watchHeld?.[detail?.key ?? ""];
    return held !== undefined ? held.on : (threads?.watchedIds ?? []).indexOf(detail?.id ?? "") >= 0;
  }
  function toggleWatch() { if (watchable && !locked) page.edit({ action: "watch", on: !watched }); }
  // Snooze: a review or a question that is the user's (LOOK, or HOLD with a question) goes off needs you until a time,
  // kept as its SCHEDULED; a new report or question wakes it sooner. SNOOZEDUNTIL is when it wakes while it sleeps.
  readonly property bool snoozable: editable && (threads?.snoozeSupported ?? false) && (orgState === "LOOK" || (orgState === "HOLD" && (detail?.ask ?? "") !== ""))
  readonly property string snoozedUntil: {
    const key = detail?.key ?? "";
    const row = (threads?.agentsView?.snoozed ?? []).find(r => r.task === key);
    return row ? (row.wakes || "later") : "";
  }
  // Who a task can be handed to, and where by default: { hosts, host, agents }.
  property var dispatch: null
  // The roster's cards (board.mjs clankersView), so a task can be handed to a clanker on its own host.
  property var roster: []
  // The daemon's heading reply for this task ({ text, revision, line, stale } or { error }), and the user's name, for
  // the views; the page asks again whenever the boards show the task's revision moved.
  property var heading: null
  property string user: ""
  signal wantHeading(string key)
  readonly property var clankerCards: (roster ?? []).map(c => ({ slug: c.slug, name: c.name, harness: c.harness }))
  readonly property var org: heading && !heading.error && (heading.text ?? "") !== ""
    ? Heading.taskPage(heading.text, user, clankerCards, today, heading.dir ?? "") : null
  // Two tabs under the ticket, as the navbar has them (Jon, 2026-12-14): floor (the view named dialog: the task's
  // sessions, their threads and its Dialog) at the left, desk (task: its text, then its properties) at the right. A
  // task opens on HOME, the tab of the board it was opened from, or floor for a question; a task flipped back to shows
  // the tab it was left on until the sheet closes.
  property string view: "task"
  property string home: "task"
  property var lastViews: ({})
  readonly property var views: ["dialog", "task"]
  // No half is left that way: on the open page, h goes on to the page beside it.
  function atEdge(d) { return d < 0 && (beside ? sheet.half : view) === "dialog"; }
  function stepView(d) {
    if (beside) { sheet.half = d < 0 ? "dialog" : "task"; return; }
    const i = views.indexOf(view);
    view = views[Math.max(0, Math.min(views.length - 1, i + d))];
    // The cursor goes into the new view, so j and k work in it at once: at the top, or in a thread, which opens at its
    // newest words, at the end.
    const chat = view === "dialog" && thread !== null;
    const at = chat ? navItems.length - 1 : navItems.findIndex(x => x.group === "view");
    if (at >= 0) cursorTo(at);
  }
  onViewChanged: if (fixedView !== "" && view !== fixedView) holdView(); else if (detail) {
    const v = Object.assign({}, lastViews); v[detail.key] = view; lastViews = v; showScroll();
    // Within one task the view slides in from the side it lies on; another task's first view comes with its flip.
    const at = views.indexOf(view);
    if (detail.key === slideKey && at !== slideAt && Qt.styleHints.accessibility.motionPreference !== 1) {
      viewSlide.from = (at > slideAt ? 1 : -1) * 48;
      viewSlideAnim.restart();
    }
    slideKey = detail.key; slideAt = at;
  }
  property string slideKey: ""
  property int slideAt: 0
  ParallelAnimation {
    id: viewSlideAnim
    NumberAnimation { id: viewSlide; target: viewShift; property: "x"; to: 0; duration: 260; easing.type: Easing.OutCubic }
    NumberAnimation { target: column; property: "opacity"; from: 0.35; to: 1; duration: 220; easing.type: Easing.OutCubic }
  }
  // A view swipe let go too soon: the view settles back where it was.
  ParallelAnimation {
    id: viewBackAnim
    NumberAnimation { target: viewShift; property: "x"; to: 0; duration: 200; easing.type: Easing.OutCubic }
    NumberAnimation { target: column; property: "opacity"; to: 1; duration: 200; easing.type: Easing.OutCubic }
  }
  // Each task's views keep their own place: the ticket and the view tabs stay put above, and the view under them
  // scrolls back to where it was left (key|view, recorded as it scrolls).
  property var scrollMemo: ({})
  // Whether the board's sheet shows the page; the boards keep a closed task's page, so closing forgets the places, and
  // the next open starts each view at its top, as a fresh page on the phone does.
  property bool opened: true
  onOpenedChanged: { if (opened) trail = ""; scrollMemo = ({}); cursorMemo = ({}); scrollSlot = ""; if (opened) showScroll(); }
  property string scrollSlot: ""
  property bool restoringScroll: false
  property real scrollWanted: -1
  function slotNow() { return (detail?.key ?? "") + "|" + view + (trail !== "" && view === "task" ? "|" + trail : ""); }
  function showScroll() {
    const slot = slotNow();
    if (slot === scrollSlot) return;
    scrollSlot = slot;
    // The cursor goes back to the row it left here once the rows are laid out, or into the view it had a row in.
    if (view === "task" && currentItem()?.group === "view") {
      cursorWanted = cursorMemo[slot] ?? -1;
      cursorSettle.restart();
      cursorTo(Math.max(0, navItems.findIndex(x => x.group === "view")));
    }
    restoringScroll = true;
    // A session's thread opens at its newest message, as a chat does.
    scrollWanted = scrollMemo[slot] ?? (view === "dialog" && threadList.length > 0 ? 1e9 : 0);
    nearEnd = scrollWanted === 1e9;
    applyScroll();
    // The view's rows lay out over the next frames; each growth moves it closer, until the place is reached or the
    // reader scrolls.
    scrollSettle.restart();
  }
  property bool applyingScroll: false
  function applyScroll() {
    if (scrollWanted < 0) return;
    applyingScroll = true;
    flick.contentY = Math.max(0, Math.min(scrollWanted, flick.contentHeight - flick.height));
    applyingScroll = false;
  }
  function settleScroll() { scrollSettle.stop(); scrollWanted = -1; restoringScroll = false; }
  // The header belongs to the task. Only the reader's movement changes it, never a restored tab or a new reply.
  function followFold() {
    if (flick.contentY > 56) folded = true;
    else if (flick.contentY < 4 && flick.contentHeight > flick.height + 4) folded = false;
  }
  function unfoldUp() { if (folded && flick.contentY < 4) folded = false; }
  Timer { id: scrollSettle; interval: 250; onTriggered: page.settleScroll() }
  Timer { id: cursorSettle; interval: 300; onTriggered: if (page.cursorWanted >= 0 && page.cursorWanted < page.navItems.length) page.cursorTo(page.cursorWanted) }
  // The task's agent sessions (board.mjs taskThreads) and the thread of the one picked, read by the shell (THREADS,
  // shell.qml fetchThread) whenever the session moves while this view shows it.
  property var threads: null
  property int threadPick: 0
  // The turns whose work the user opened, by row key.
  property var openWork: ({})
  readonly property var threadList: detail?.threads ?? []
  readonly property int threadIndex: Math.max(0, Math.min(threadPick, threadList.length - 1))
  readonly property var thread: threadList[threadIndex] ?? null
  // What the terminal's door opens: the session the thread shows, else the heading's newest link.
  readonly property string terminalLink: (thread?.link ?? "") || (detail?.herdr && detail.herdr !== "null" ? detail.herdr : "")
  // The :SESSIONS: links the run bar does not already stand for (a harness June does not know, or no boards yet).
  readonly property var strayLinks: Board.strayLinks(org?.sessionLinks, threadList)
  readonly property var threadReply: thread !== null && threads ? (threads.threads[thread.key] ?? null) : null
  readonly property var threadView: Board.threadRows(threadReply?.error === undefined ? threadReply : null, Date.now(), 400, live !== null)
  readonly property string lastFinal: {
    const rows = threadView.rows;
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i].final) return rows[i].text;
    return detail?.reply?.text ?? "";
  }
  readonly property string threadNote: {
    if (thread === null) return "";
    if (!thread.readable) return thread.who + " sessions cannot be read here yet; open its terminal.";
    if (threads === null || !threads.threadSupported) return "Reading a session needs a connection to a newer June.";
    if (threadReply === null) return "reading…";
    if (threadReply.error !== undefined) return threadReply.error;
    if (threadView.rows.length === 0) return threadView.empty;
    return threadView.earlier ? "Earlier turns are in the session's terminal." : "";
  }
  readonly property string threadWant: thread !== null && thread.readable && view === "dialog" && visible ? thread.key + "|" + thread.stamp : ""
  onThreadWantChanged: if (threadWant !== "" && threads) Qt.callLater(() => { if (page.thread !== null) page.threads.fetchThread(page.thread); })
  // The live line (board.mjs liveLine): what the session on show is doing, from the moment words go to it until its
  // answer, asked of the daemon every two seconds while this view shows it and it is at work. SENTAT is when words last
  // went to SENTKEY's session from here.
  property real sentAt: 0
  property string sentKey: ""
  property real liveNow: Date.now()
  property bool stepsOpen: false
  readonly property var activity: thread !== null ? (threads?.activities?.[thread.key] ?? null) : null
  readonly property real sentHere: thread !== null && sentKey === thread.key ? sentAt : 0
  readonly property var live: Board.liveLine(thread, activity, sentHere, liveNow)
  readonly property bool liveShown: view === "dialog" && live !== null
  readonly property bool watching: view === "dialog" && visible && opened && (threads?.activitySupported ?? false) && Board.watchesActivity(thread, activity, sentHere, liveNow)
  Timer { interval: 2000; repeat: true; running: page.watching; triggeredOnStart: true; onTriggered: page.threads.fetchActivity(page.thread) }
  Timer { interval: 1000; repeat: true; running: page.watching; triggeredOnStart: true; onTriggered: page.liveNow = Date.now() }
  // A turn begun or ended: the thread has new words to read, the user's taken up or the agent's answer.
  readonly property string turnStamp: activity === null || activity.error !== undefined ? "" : thread.key + "|" + (activity.at ?? 0) + "|" + activity.ended
  property string turnSeen: ""
  onTurnStampChanged: {
    if (turnStamp === "") return;
    const was = turnSeen; turnSeen = turnStamp;
    if (was !== "" && was.split("|")[0] === thread.key && view === "dialog" && visible) threads.fetchThread(thread);
  }
  onLiveShownChanged: { if (!liveShown) stepsOpen = false; keepEnd(); }
  onThreadReplyChanged: keepEnd()
  // A reader at the newest words stays there as more come; one who scrolled up stays where they are.
  property bool nearEnd: true
  function keepEnd() {
    if (!nearEnd || view !== "dialog" || restoringScroll || flick.moving) return;
    toNewest();
  }
  function toNewest() {
    nearEnd = true;
    restoringScroll = true;
    scrollWanted = 1e9;
    applyScroll();
    scrollSettle.restart();
  }
  readonly property string threadKey: thread?.key ?? ""
  onThreadKeyChanged: { stepsOpen = false; sayNote = ""; openWork = ({}); threadSeen = 0; roll.stop(); middleOpened = 0; rollFrom = rollTo = 0; foldHold = ""; promptOpen = false; runsOpen = false; promptLong = false; }
  // The floor's thread (Jon, 2026-12-14): its middle folded behind a count, the first prompt clamped, and the run list.
  // How many rows of the middle are open, from its top, and where its end is held while the sheet is up (board.mjs threadFold).
  property int middleOpened: 0
  property string foldHold: ""
  // The rows ROLLFROM to ROLLTO unroll or roll up together, ROLLED of their height in view.
  property int rollFrom: 0
  property int rollTo: 0
  property real rolled: 1
  NumberAnimation { id: roll; target: page; property: "rolled"; easing.type: Easing.InOutCubic; onFinished: page.rollEnded() }
  function rollMiddle(from, to, open) {
    settleScroll();
    rollFrom = from; rollTo = to; rolled = open ? 0 : 1;
    if (!open) flick.heldBelow = flick.contentHeight - flick.contentY;
    roll.to = open ? 1 : 0;
    roll.duration = Qt.styleHints.accessibility.motionPreference === 1 ? 0 : 280;
    roll.start();
  }
  // The next rows open under the ones above them, where the button was, and it moves down past them.
  function openMiddle() {
    const f = threadFold;
    if (f.left === 0 || roll.running) return;
    const all = f.step === f.left;
    middleOpened = all ? 1e6 : middleOpened + f.step;
    rollMiddle(f.at, f.at + f.step, true);
  }
  // Folding again, the button pressed stays under the pointer while the rows above it roll up.
  function closeMiddle() { if (middleOpened > 0 && !roll.running) rollMiddle(threadFold.from, threadFold.at, false); }
  function rollEnded() {
    if (rolled === 0) middleOpened = 0;
    rollFrom = rollTo = 0; rolled = 1;
    threadColumn.forceLayout(); column.forceLayout();
    flick.heldBelow = -1;
  }
  function rowShare(i) { return i >= rollFrom && i < rollTo ? rolled : i >= threadFold.at && i < threadFold.to ? 0 : 1; }
  property bool promptOpen: false
  property bool runsOpen: false
  // Whether the first prompt is long enough to clamp, as its row finds once drawn.
  property bool promptLong: false
  // The run DELTA newer (1) or older (-1) than the one shown; < and >, as ‹ and › beside its name.
  function stepRun(delta) {
    const to = threadIndex - delta;
    if (to >= 0 && to < threadList.length) threadPick = to;
  }
  readonly property var threadFold: Board.threadFold(threadView.rows, middleOpened, foldHold)
  function holdFold() { if (visible && foldHold === "" && threadView.rows.length > 0) foldHold = Board.threadFold(threadView.rows).hold; }
  onThreadViewChanged: holdFold()
  readonly property int lastFinalIndex: {
    const rows = threadView.rows;
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i].final) return i;
    return -1;
  }
  function runStatus(t) {
    if (!t) return "";
    if (!t.live) return "ended";
    return t.working ? "working" : t.status === "blocked" ? "waiting on a prompt" : "idle";
  }
  // A chat follows its newest message while the reader is at the end: the first rows read, and new ones after them.
  readonly property int threadCount: view === "dialog" ? threadView.rows.length : 0
  property int threadSeen: 0
  onThreadCountChanged: {
    const atEnd = flick.contentY >= flick.contentHeight - flick.height - 160;
    if (threadCount > 0 && (threadSeen === 0 || (threadCount > threadSeen && atEnd))) {
      restoringScroll = true;
      scrollWanted = 1e9;
      applyScroll();
      scrollSettle.restart();
    }
    threadSeen = threadCount;
  }
  // The composer answers the session (board.mjs answerPlan; Jon, 2026-12-14: no choice of Dialog): a live one hears it
  // now, the one picked or else the newest; a question or an ended session takes the task back with it; with none, the
  // words are kept with the task.
  readonly property var answer: detail?.answer ?? ({ how: "note", who: "", hint: "" })
  readonly property var listener: thread !== null && thread.live ? thread : (threadList.find(t => t.live) ?? null)
  readonly property bool toSession: answer.how === "say" && listener !== null
  // Dialog's older entries are folded over the thread, until opened or while there is no thread to read in their place.
  property var earlierOpened: null
  readonly property bool earlierFold: thread !== null && earlier.length > 0
  readonly property bool earlierOpen: earlierOpened ?? (thread === null || !thread.readable || threadReply?.error !== undefined)
  property bool saying: false
  property string sayNote: ""
  // What to say to the session next, when the pencil in the reply asks: the one that hears it, or the ended one it wakes.
  readonly property var suggestTo: toSession ? listener : resumes ? thread : null
  Prompts {
    id: prompter
    readonly property string none: "no suggestions just now"
    able: page.suggestTo !== null && page.threads?.suggestsSessions === true
    to: page.suggestTo === null ? null : page.suggestTo.live ? { host: page.suggestTo.host, terminal: page.suggestTo.terminal } : { host: page.suggestTo.host, agent: page.suggestTo.agent, session: page.suggestTo.session }
    about: page.suggestTo === null ? "" : [page.suggestTo.key, page.suggestTo.session, page.suggestTo.saidAt ?? ""].join("|")
    offered: page.suggestTo?.suggestions?.length > 0 ? page.suggestTo.suggestions : page.suggestTo?.suggestion ? [page.suggestTo.suggestion] : []
    send: (request, done) => page.threads.suggest(request, done)
    onAskingChanged: if (asking && page.sayNote === none) page.sayNote = ""
    onFailed: page.sayNote = none
  }
  // The last reply: "copied" for a moment after a copy.
  property bool replyCopied: false
  readonly property string replyKey: detail?.key ?? ""
  onReplyKeyChanged: { replyCopied = quoteCopied = false; threadPick = 0; earlierOpened = null; }
  // A draft the last reply quotes for pasting elsewhere, on its own.
  readonly property string lastQuote: Terms.quoteIn(lastFinal)
  property bool quoteCopied: false
  function copyReply(quote) {
    const text = quote ? lastQuote : lastFinal;
    if (text === "") return false;
    copyText(text);
    replyCopied = !quote;
    quoteCopied = quote === true;
    replyCopiedTimer.restart();
    return true;
  }
  // The last reply read aloud, in its clanker's own voice. Another reply has another key, so its button starts afresh.
  readonly property var voice: threads?.voice ?? null
  readonly property bool replyReads: lastFinal !== "" && voice !== null && voice.reads === true && voice.active && voice.local && voice.cast
  readonly property string replyItem: "said:" + (thread?.key ?? "") + ":" + Qt.md5(lastFinal)
  readonly property string replyVerb: replyReads ? voice.verb(replyItem) : ""
  function hearReply() {
    if (!replyReads) return false;
    voice.read(replyItem, { text: lastFinal, harness: thread?.agent ?? "", clanker: thread && thread.who !== thread.agent ? thread.who : "" });
    return true;
  }
  Timer { id: replyCopiedTimer; interval: 1500; onTriggered: page.replyCopied = page.quoteCopied = false }
  // The Task view's rows: the heading's text, then each section (folded ones keep their children out), and the
  // checklist items among them, which the keyboard steps through. Sections start folded (Jon, 2026-12-14); the ones the
  // user opened, by key, are kept for each task by the shell (THREADS, shell.qml openSections).
  property var openSections: ({})
  // What the desk draws: its task, or the document it reads, with the sections open in each.
  readonly property var desk: reading ? doc : org
  readonly property var deskOpen: {
    if (docAt === null) return openSections;
    if (docOpen[docAt.link]) return docOpen[docAt.link];
    const o = {}; for (const k of doc?.start ?? []) o[k] = true; return o;
  }
  function keepOpen(o) {
    if (reading) { const d = Object.assign({}, docOpen); d[docAt.link] = o; docOpen = d; return; }
    openSections = o;
    threads?.keepSections?.(detail?.key ?? "", o);
  }
  readonly property var taskRows: {
    const out = [];
    if (desk === null) return out;
    for (const b of desk.body ?? []) out.push({ type: "block", depth: 0, block: b });
    const walk = (s, depth) => {
      out.push({ type: "head", depth: depth, section: s });
      if (!deskOpen[s.key]) return;
      for (const b of s.blocks ?? []) out.push({ type: "block", depth: depth + 1, block: b });
      for (const c of s.children ?? []) walk(c, depth + 1);
    };
    for (const s of desk.sections ?? []) walk(s, 0);
    return out;
  }
  // The Task view's stops for j and k, in reading order: each section's heading, each paragraph or block, and each
  // list item on its own, so a checkbox is one: { at, row } or { at, row, n, item }, AT and N the row's and the item's
  // places (a Repeater hands its delegates copies, so they match by place, not by object).
  readonly property var taskStops: {
    const out = [];
    taskRows.forEach((r, at) => {
      if (r.type === "block" && r.block.kind === "list") r.block.items.forEach((it, n) => out.push({ at, row: r, n, item: it }));
      else out.push({ at, row: r });
    });
    return out;
  }
  // The section each stop is in, by its heading, which [ and ] step.
  readonly property var stopParts: {
    let at = "body";
    return taskStops.map(s => { if (s.row.type === "head") at = s.row.section.key; return at; });
  }
  readonly property var currentStop: { const it = currentItem(); return it && it.kind === "row" ? (taskStops[it.index] ?? null) : null; }
  readonly property var checks: {
    const out = [];
    for (const r of taskRows) if (r.type === "block" && r.block.kind === "list") for (const it of r.block.items) if (it.check !== null) out.push(it);
    return out;
  }
  readonly property var allProps: org === null ? [] : Object.keys(org.planning ?? {}).map(k => ({ name: k.toUpperCase(), value: org.planning[k], group: "ticket", secret: false }))
    .map(x => Object.assign(x, { label: org.planningLabels?.[x.name.toLowerCase()] ?? "" }))
    .concat(org.properties ?? [])
    // In the order the view shows them, group by group, so j and k walk down the page.
    .map((x, i) => ({ x, i })).sort((a, b) => (page.propGroups.indexOf(a.x.group) - page.propGroups.indexOf(b.x.group)) || (a.i - b.i)).map(e => e.x)
  readonly property var propGroups: ["ticket", "setting", "identifier", "managed"]
  // SETTINGS starts folded, as its own section keyed props:setting: ordinary metadata Emacs edits, which pushed the
  // identifiers off the page (Jon, 2026-12-15). Its header opens it, and so does opening every section.
  readonly property bool settingsShown: deskOpen["props:setting"] ?? false
  readonly property var props: allProps.filter(x => x.group !== "setting" || settingsShown)
  // Long values opened with the mouse (the keyboard opens the selected one), by task and name.
  property var openProps: ({})
  // Secrets shown on request, each by task and name with the value that was shown: another task's property of the
  // same name, or this one's once its value changes, is hidden again.
  property var shownSecrets: ({})
  function secretSlot(pr) { return (detail?.key ?? "") + "\n" + pr.name; }
  function secretShown(pr) { return !pr.secret || shownSecrets[secretSlot(pr)] === pr.value; }
  function showSecret(pr) { const m = Object.assign({}, shownSecrets); m[secretSlot(pr)] = pr.value; shownSecrets = m; }
  // The ticket's change rows show while one of its fields is being changed.
  property bool changing: false
  // The keyboard reaches its rows only while it is open (a click on the stamp or a field, or s, A, w, W).
  readonly property bool changeShown: changing || handoff !== null || picking !== ""
  // Which boxes were ticked when last drawn, as their rows are made anew.
  readonly property var ticked: ({})
  function tick(item) {
    // A document is only read: its boxes are ticked on its own task's sheet, or in the Editor.
    if (!item || item.check === null || reading || locked || (heading?.revision ?? "") === "") return;
    page.send({ action: "checkbox", line: item.line, text: item.text, checked: item.check !== true, partial: item.check === "partial", revision: heading.revision });
  }
  // A Dialog entry's line as it reads, folded or open: its links by their names, clickable, a link relative to the
  // heading's file starting from that file's folder (heading.mjs fromHeadingFile).
  function entryRuns(text) {
    const dir = heading?.dir ?? "";
    return Heading.inlineRuns(text).map(r => r.kind === "link" ? Object.assign({}, r, { target: Heading.fromHeadingFile(r.target, dir) }) : r);
  }
  function entryHtml(text) { return runsHtml(entryRuns(text)); }
  // An entry's file and session links (an Attached file, a screenshot, a Herdr session), drawn under its words as
  // buttons the keyboard cursor stops on; a notice's are left in its words.
  function entryLinks(entry) {
    if (!entry || entry.kind === "dispatcher" || Heading.participant(entry, user, clankerCards).kind === "event") return [];
    return entryRuns(entry.text ?? "").filter(r => r.kind === "link" && /^(file|herdr):/.test(r.target));
  }
  // Org inline runs (heading.mjs inlineRuns) as styled text, links clickable.
  function runsHtml(runs) { return Heading.runsHtml(runs); }
  readonly property var groupWords: ({
    ticket: ["ON THE TICKET", "Change these from the ticket above."],
    setting: ["SETTINGS", "Ordinary metadata, edited in Emacs."],
    identifier: ["IDENTIFIERS", "Links, replays and dependencies name the task by these; copy, don't change."],
    managed: ["KEPT BY JUNE AND THE DISPATCHER", "Written as work runs; changing them by hand breaks their checks."],
  })

  readonly property string orgState: detail?.state ?? ""
  // A task finished while it is on show is stamped DONE, and its clanker cheers; one that was done already is not.
  property string stampKey: ""
  property string stampState: ""
  readonly property bool stamping: doneStamp.up
  signal finished()
  readonly property string stampNow: (detail?.key ?? "") + "\n" + orgState
  onStampNowChanged: {
    const key = detail?.key ?? "", ends = key !== "" && key === stampKey && orgState === "DONE" && stampState !== "DONE" && stampState !== "";
    stampKey = key; stampState = orgState;
    if (ends && visible && !outlineHalf && Qt.styleHints.accessibility.motionPreference !== 1) { doneStamp.thump(); finished(); }
    else if (orgState !== "DONE") doneStamp.off();
  }
  readonly property bool atWork: threadList.some(t => t.working)
  // A file another program rebuilds (org.protected): only TODO or DONE, which the mirror may sync back.
  readonly property bool locked: detail?.protected ?? false
  readonly property bool editable: detail !== null && !locked
  readonly property bool assignable: !locked && (detail?.next ?? []).includes("AUTO")
  // A queued task can be renamed too: the daemon renames it under the dispatcher's lock.
  readonly property bool renamable: detail?.renamable ?? false
  // An edit on its way: the page shows it as made; taps meanwhile queue behind it (shell.qml editTask).
  readonly property bool busy: detail?.busy ?? false
  readonly property string agent: detail?.agent ?? ""
  readonly property string host: detail?.host ?? ""
  // The clankers a task can go to: valid cards on a host the dispatcher launches on.
  readonly property var clankers: (roster ?? []).filter(c => (c.problems ?? []).length === 0 && (c.host ?? "") !== ""
    && ((dispatch?.hosts ?? []).length === 0 || dispatch.hosts.includes(c.host)))
  // Who the task names, by the clankers' own names (Pax, not pax), or the harness a nameless task ran.
  readonly property string agentName: ((detail?.agents ?? []).length > 0 ? detail.agents : [agent])
    .map(a => clankers.find(c => c.slug === a)?.name ?? a).join(", ")
  readonly property bool closable: editable && (detail?.next ?? []).includes("DONE")
  // Assigned as its clanker (Jon, 2026-12-14): the card it names, if any, and the harness to draw it in.
  readonly property var assignee: clankers.find(c => c.slug === agent) ?? null
  readonly property string assigneeHarness: agent === "" ? "other" : (assignee?.clanker ?? Board.harnessOf(assignee?.harness ?? agent))
  // The Assigned panel, in place of the ticket's fields: who has it, and who to hand it to.
  property bool assignOpen: false
  // A handoff waiting for the user to confirm it: { agent, name, host, when, fixed }, or null; when "" starts as the
  // page says. A clanker's host is its own (fixed); a bare harness needs one picked.
  property var handoff: null
  // Which date is being picked: schedule, deadline, handoff, or "".
  property string picking: ""
  property bool renaming: false
  property bool statePick: false
  property bool assignPick: false
  property int assignIndex: 0
  // Item-by-item keyboard cursor inside the sheet (title, Dialog entries, reply, Change rows & pills).
  property string lastDetailKey: ""
  property int cursorIndex: 0
  property int stateCursor: 0
  property int handCursor: 0
  property var openEntries: ({})
  property var entryTabCycle: null
  readonly property var stateOptions: KeyNav.taskStateOptions(page.detail, page.locked)
  readonly property var moveToStates: page.detail?.next ?? []
  function chooseState(state) {
    if (state === "AUTO") { page.unfold(); page.openField("handTo"); }
    else page.send({ action: "state", state: state });
  }
  readonly property var assignCandidates: {
    const out = [];
    for (let i = 0; i < clankers.length; i++) {
      const c = clankers[i];
      out.push({ agent: c.slug, name: c.name, host: c.host, fixed: true });
    }
    const bare = dispatch?.agents ?? ["pi", "claude"];
    for (let i = 0; i < bare.length; i++) {
      const a = bare[i];
      out.push({ agent: a, name: a, host: page.host !== "" ? page.host : (dispatch?.host ?? ""), fixed: false });
    }
    return out;
  }
  // The dialog entry the page leads with when the task asks: the agent's latest.
  readonly property var asked: (detail?.dialog ?? []).find(e => (detail?.ask ?? "") !== "" && e.key === detail.ask) ?? null
  // The user's words no session has read yet, which show after the thread; everything else is earlier.
  readonly property var waiting: (detail?.dialog ?? []).filter(e => (detail?.waiting ?? []).includes(e.key))
  readonly property var earlier: (detail?.dialog ?? []).filter(e => e !== asked && !waiting.includes(e))
  readonly property var navItems: detail === null ? [] : outlineHalf ? pageItems.filter(x => x.group === "view") : pageItems
  readonly property var pageItems: detail === null ? [] : KeyNav.taskDetailItems({
    view: page.view,
    datable: page.changing && page.editable,
    viewCount: page.view === "task" ? page.taskStops.length : 0,
    propCount: page.view === "task" && !page.reading ? page.props.length : 0,
    renamable: page.renamable,
    band: page.bandStops,
    fields: page.fieldStops,
    viewParts: page.view === "task" ? page.stopParts : [],
    docFile: page.view === "task" && page.reading && page.docReply?.line !== undefined && page.doc !== null,
    retry: page.view === "task" && (page.reading ? page.docReply?.error !== undefined : page.org === null && (page.heading?.error ?? "") !== ""),
    sessionCount: page.view === "dialog" ? page.strayLinks.length : 0,
    runCount: page.threadList.length > 1 ? page.threadList.length : 0,
    runsOpen: page.runsOpen,
    thread: page.view === "dialog" && page.thread !== null ? KeyNav.threadStops(page.threadView.rows, page.threadFold) : [],
    live: page.liveShown && (page.live?.count ?? "") !== "",
    hasAsked: page.asked !== null,
    askedKey: page.asked?.key ?? "asked",
    earlierFold: page.earlierFold,
    earlierCount: page.earlierOpen ? page.earlier.length : 0,
    earlierKeys: page.earlier.map((e, i) => e?.key || ("entry:" + i)),
    askedLinks: page.view === "dialog" ? page.entryLinks(page.asked).length : 0,
    earlierLinks: page.view === "dialog" ? page.earlier.map(e => page.entryLinks(e).length) : [],
    editable: page.editable,
    stateCount: page.stateKeys ? page.moveToStates.length : 0,
    assignable: page.changing && page.orgState !== "" && page.assignable && page.handoff === null,
    assignCount: page.assignCandidates.length,
  })
  // On a sheet the band's project opens its page on the desk; a task outside any project has only the words.
  readonly property bool projectLinked: sheet !== null && (detail?.projectFile ?? "") !== ""
  // The ticket's clickable parts that are there now, as keyboard stops (keys.mjs taskDetailItems).
  readonly property var bandStops: detail === null ? [] : [
    projectLinked ? "project" : "",
    (detail.id ?? "") !== "" ? "id" : "",
    (detail.emacs ?? "") !== "" && detail.emacs !== "null" ? "emacs" : "",
    terminalLink !== "" ? "herdr" : "",
  ].filter(x => x !== "")
  readonly property var fieldStops: [
    page.orgState !== "" && page.assignable && page.assignCandidates.length > 0 ? "handTo" : "",
    page.editable ? "schedule" : "",
    page.editable ? "deadline" : "",
  ].filter(x => x !== "")
  // Folds or opens a section where the reader is: the rows are drawn again, and the view would otherwise jump to its
  // top while they are; the place is put back once they are laid out, and the cursor's row kept in view.
  function toggleSection(key) {
    const y = flick.contentY;
    const o = Object.assign({}, deskOpen); if (o[key]) delete o[key]; else o[key] = true;
    keepOpen(o);
    flick.contentY = y;
    Qt.callLater(() => {
      flick.contentY = Math.max(0, Math.min(y, flick.contentHeight - flick.height));
      const at = navItems.findIndex(x => x.kind === "row" && taskStops[x.index]?.row.type === "head" && taskStops[x.index].row.section.key === key);
      if (at >= 0 && currentItem()?.kind === "row") cursorTo(at);
    });
  }
  // Every section and the ones inside them, and all of them opened or folded at once.
  readonly property var sectionKeys: {
    const out = [];
    const walk = s => { out.push(s.key); for (const c of s.children ?? []) walk(c); };
    for (const s of desk?.sections ?? []) walk(s);
    if (!reading && allProps.some(x => x.group === "setting")) out.push("props:setting");
    return out;
  }
  readonly property bool allOpen: sectionKeys.length > 0 && sectionKeys.every(k => deskOpen[k])
  function openAll(open) {
    const o = {};
    if (open) for (const k of sectionKeys) o[k] = true;
    keepOpen(o);
  }
  // A field opens in place of the fields: Assigned its panel, a date its picker.
  function openField(opens) {
    page.stateKeys = false;
    page.handoff = null;
    if (opens === "handTo") { page.picking = ""; page.assignOpen = true; page.assignPick = page.keyboardFocused && page.assignable && page.assignCandidates.length > 0; page.assignIndex = 0; }
    else { page.assignOpen = false; page.picking = opens; }
  }
  // The cursor stays on its stop, by key, as others come and go around it: a thread's new words never move it off the
  // reply, say. (One that is gone leaves it at that place in the list.)
  property string cursorKey: ""
  readonly property int cursorAt: {
    let i = cursorKey === "" ? -1 : navItems.findIndex(x => x.key === cursorKey);
    // A message a new turn folded away is in the middle.
    if (i < 0 && cursorKey.startsWith("msg:")) i = navItems.findIndex(x => x.key === "middle");
    return i >= 0 ? i : Math.max(0, Math.min(navItems.length - 1, cursorIndex));
  }
  function cursorTo(i) { cursorIndex = i; cursorKey = navItems[i]?.key ?? ""; entryTabCycle = null; sectionCycle = null; }
  readonly property string activeItemKey: navItems.length > 0 ? navItems[cursorAt].key : ""
  function currentItem() { return navItems.length === 0 ? null : navItems[cursorAt]; }
  // A stop's row rebuilt by a refresh has no place yet, so it brings itself into view only once the cursor moves to it.
  property Item stopItem: null
  property string stopKey: ""
  function entryOpen(entryKey, isLead) {
    if (openEntries[entryKey] !== undefined) return Boolean(openEntries[entryKey]);
    return Boolean(isLead);
  }
  function toggleSingleEntry(entryKey, isLead) {
    entryTabCycle = null;
    const next = Object.assign({}, openEntries);
    next[entryKey] = !entryOpen(entryKey, isLead);
    openEntries = next;
  }
  function allEntryIds() {
    const out = [];
    if (earlierOpen) for (let i = 0; i < earlier.length; i++) out.push({ id: earlier[i]?.key || ("entry:" + i), lead: false });
    if (asked !== null) out.push({ id: asked.key || "asked", lead: true });
    return out;
  }
  // Tab folds or opens the section the cursor is in, pressed again all of them, as on the boards; Shift+Tab all of them.
  property var sectionCycle: null
  function cycleDesk(all) {
    if (sectionKeys.length === 0) return;
    const it = currentItem();
    const at = it?.kind === "row" ? stopParts[it.index] : "body";
    const key = at === "body" || at === undefined ? sectionKeys[0] : at;
    const r = KeyNav.cycleSections(sectionKeys, deskOpen, () => false, key, sectionCycle, all || at === "body");
    const open = {};
    for (const k of sectionKeys) if (r.openMap[k]) open[k] = true;
    const y = flick.contentY;
    keepOpen(open);
    // Back on the heading, or, when that is folded away, on the one that holds it.
    const heads = navItems.map((x, i) => ({ i, key: x.kind === "row" && taskStops[x.index]?.row.type === "head" ? taskStops[x.index].row.section.key : null })).filter(h => h.key !== null);
    const head = heads.find(h => h.key === key) ?? heads.filter(h => sectionKeys.indexOf(h.key) <= sectionKeys.indexOf(key)).pop();
    if (head && it?.group === "view") cursorTo(head.i);
    sectionCycle = r.nextCycle;
    flick.contentY = y;
  }
  function cycleDialogEntries(globalOnly) {
    const list = allEntryIds();
    if (list.length === 0) return;
    const ids = list.map(x => x.id);
    const leadSet = {};
    for (let i = 0; i < list.length; i++) if (list[i].lead) leadSet[list[i].id] = true;
    const it = currentItem();
    const target = (it && (it.kind === "asked" || it.kind === "entry" || it.kind === "link")) ? it.entryKey : ids[0];
    const r = KeyNav.cycleSections(ids, openEntries, id => Boolean(leadSet[id]), target, entryTabCycle, Boolean(globalOnly));
    openEntries = r.openMap;
    entryTabCycle = r.nextCycle;
  }
  function ensureVisible(item) {
    if (!item || !column) return;
    // The ticket and tabs above are always in view; only what scrolls under them moves.
    let inside = false;
    for (let p = item.parent; p; p = p.parent) if (p === column) { inside = true; break; }
    if (!inside) return;
    stopItem = item; stopKey = activeItemKey;
    const top = item.mapToItem(column, 0, 0).y;
    const bottom = top + item.height;
    const maxY = Math.max(0, flick.contentHeight - flick.height);
    // One taller than the view, reached from under it, shows its end: k reads on up through it.
    if (item.height > flick.height - 48 && top < flick.contentY && bottom > flick.contentY) flick.contentY = Math.max(0, Math.min(maxY, flick.contentY, bottom - flick.height + 24));
    else if (top < flick.contentY + 24) flick.contentY = Math.max(0, top - 24);
    // Its end into view, but never past its top: a paragraph taller than the view shows from its start.
    else if (bottom > flick.contentY + flick.height - 24) flick.contentY = Math.min(maxY, Math.min(top - 24, bottom - flick.height + 24));
  }
  // j and k go through a stop taller than the view before they leave it: scrolls on (D 1) or back (-1), or false at
  // that end of it.
  function readOn(d) {
    if (stopItem === null || stopKey !== activeItemKey || !stopItem.visible) return false;
    const top = stopItem.mapToItem(column, 0, 0).y, bottom = top + stopItem.height;
    if (bottom - top < flick.height - 48 || bottom < flick.contentY || top > flick.contentY + flick.height) return false;
    const left = d > 0 ? bottom + 24 - (flick.contentY + flick.height) : flick.contentY - (top - 24);
    const room = d > 0 ? flick.contentHeight - flick.height - flick.contentY : flick.contentY;
    if (Math.min(left, room) < 8) return false;
    scrollBy(d * Math.min(left, flick.height * 0.5));
    return true;
  }
  // The link buttons drawn in the view (entries' files and sessions, the Sessions list), so the to-end arrow can keep
  // off them: each adds itself while it exists.
  property var linkButtons: []
  function addLinkButton(item) { linkButtons.push(item); Qt.callLater(placeToEnd); }
  function dropLinkButton(item) { const i = linkButtons.indexOf(item); if (i >= 0) linkButtons.splice(i, 1); Qt.callLater(placeToEnd); }
  // How far the to-end arrow rises from its place to clear any link button under it, and those
  // stacked over that one, so it never covers one or takes its click; as low as it can be otherwise.
  function placeToEnd() {
    if (!toEnd || !flick) return;
    if (!toEnd.wanted) { toEnd.clear = 0; return; }
    const right = flick.width - toEnd.anchors.rightMargin, left = right - toEnd.width;
    const home = flick.height - 12;
    let bottom = home;
    for (let pass = 0, moved = true; moved && pass < 12; pass++) {
      moved = false;
      for (const b of linkButtons) {
        if (!b || !b.visible || b.width <= 0) continue;
        const r = b.mapToItem(flick, 0, 0, b.width, b.height);
        if (r.y >= flick.height || r.x + r.width <= left - 4 || r.x >= right + 4) continue;
        if (r.y >= bottom + 4 || r.y + r.height <= bottom - toEnd.height - 4) continue;
        bottom = r.y - 6;
        moved = true;
      }
    }
    // Never off the top of the view.
    toEnd.clear = Math.min(home - bottom, Math.max(0, home - toEnd.height - 8));
  }
  onCursorIndexChanged: cursorKey = navItems[cursorIndex]?.key ?? ""
  // The heading, read when the page shows a task whose heading it lacks or whose revision the boards show moved (an
  // edit here, or in Emacs): asked once per revision, so a failed read waits for the next change rather than
  // repeating. Checked once bindings settle, since this page's heading follows its detail a moment later.
  property string headingTried: ""
  function ensureHeading() {
    if (detail === null) return;
    const rev = detail.revision ?? "";
    const h = heading;
    if (h !== null && !h.error && (rev === "" || (h.revision ?? "") === rev)) return;
    const slot = (detail.key ?? "") + "|" + rev;
    if (h !== null && headingTried === slot) return;
    headingTried = slot;
    page.wantHeading(detail.key ?? "");
  }
  onHeadingChanged: Qt.callLater(ensureHeading)
  // A failed read is asked again on request, and on each visit: the boards keep a closed task's page, so showing it
  // again is a visit even when its task did not change.
  function retryHeading() { headingTried = ""; ensureHeading(); }
  onVisibleChanged: { if (visible && (heading?.error ?? "") !== "") Qt.callLater(retryHeading); if (visible && reading) Qt.callLater(fetchDoc); }
  // Unsent replies, each kept with its task, on disk through KEEPER (shell.qml replyDrafts, ReplyKeeper.qml) where there is
  // one, else for this page's life; and the last reply sent, put back if the edit is refused.
  property var drafts: ({})
  property var keeper: null
  function keepDraft(key, text) { if (key === "") return; if (keeper) keeper.set(key, text); else drafts[key] = text; }
  function keptDraft(key) { return keeper ? keeper.get(key) : (drafts[key] ?? ""); }
  // The words typed are kept as they change, under the task the page shows.
  function keepReply() { if (detail !== null && (detail.key ?? "") === lastDetailKey) keepDraft(lastDetailKey, reply.text); }
  // The keeper's words for this task changed under the page: a reply came along from the sheet or window it was begun in.
  function rereadDraft() { if (detail !== null && (detail.key ?? "") === lastDetailKey) reply.text = keptDraft(lastDetailKey); }
  // Opened before the saved replies loaded, as at start: the page's empty reply takes what was saved for its task.
  Connections {
    target: page.keeper
    function onLoadedChanged() { if (page.keeper.loaded && page.lastDetailKey !== "" && reply.text === "") reply.text = page.keeper.get(page.lastDetailKey); }
  }
  property var sent: null
  // Files and screenshots for the reply, kept by the shell with this task (shell.qml replyAttach); null in a window
  // that cannot read them, which then offers none.
  property var attach: null
  readonly property var replyFiles: attach && detail ? (attach.byKey[detail.key ?? ""] ?? []) : []
  readonly property bool replyReading: attach !== null && detail !== null && attach.reading === (detail.key ?? "")
  readonly property string replyNote: attach && detail && attach.note.key === (detail.key ?? "") ? attach.note.text : ""
  // More files than a reply carries, as a refused reply put back with a newer draft's can have: how many to remove.
  readonly property string replyOver: Attach.tooManyReplyFiles(replyFiles.length)
  // One reply at a time: while an edit of this task is on its way, the next waits, so a refusal brings back the one
  // that was refused and nothing sent after it is lost.
  readonly property bool resumes: answer.how === "resume"
  readonly property bool canReply: toSession ? (reply.text.trim() !== "" || replyFiles.length > 0) && !saying && !replyReading && replyOver === "" : (reply.text.trim() !== "" || replyFiles.length > 0) && !replyReading && !busy && replyOver === ""
  function sendReply() {
    const text = reply.text;
    if (!canReply || !detail) return;
    if (toSession) {
      // Typed into the session's terminal; refused, the words come back to the composer.
      // Files go beside its terminal, their paths after the words (src/daemon.ts say).
      const t = listener;
      threadPick = Math.max(0, threadList.indexOf(t));
      const key = detail.key ?? "";
      const files = replyFiles;
      saying = true;
      sayNote = "sending to " + t.who + "…";
      toNewest();
      reply.text = "";
      if (attach) attach.set(key, []);
      const answering = needsYou;
      // The answer can come after June is put away and this page is gone; a refused reply then waits as its draft.
      const kept = page.keeper, held = page.attach, shell = threads;
      threads.sayTo(t, text, Attach.replyPayload(files), (ok, message) => {
        if (!page) {
          if (ok) return;
          if (kept) { const since = kept.get(key); kept.set(key, since.trim() === "" ? text : text + "\n\n" + since); }
          if (held && files.length > 0) held.set(key, files.concat(held.byKey[key] ?? []));
          shell.say("reply not sent: " + message);
          return;
        }
        page.saying = false;
        page.sayNote = ok ? "" : message;
        if (ok) { page.sentKey = t.key; page.liveNow = Date.now(); page.sentAt = page.liveNow; page.toNewest(); if (answering) page.nextNeed(); return; }
        reply.text = reply.text.trim() === "" ? text : text + "\n\n" + reply.text;
        if (attach && files.length > 0) attach.set(key, files.concat(page.replyFiles));
      });
      return;
    }
    // Refused before anything is cleared: offline the boards take no edits, and the words stay where they are.
    if (threads?.linked === false) { sayNote = "needs a connection"; return; }
    sayNote = "";
    const key = detail.key ?? "";
    const files = replyFiles;
    page.sent = { key: key, text: text, files: files };
    const c = { action: "reply", text: text.trim() === "" ? "" : text };
    if (files.length > 0) c.files = Attach.replyPayload(files);
    // The state this page shows, which the daemon checks before it saves anything (board-edit.ts).
    if (resumes) { c.resume = true; c.expect = page.orgState || "NONE"; threadPick = 0; }
    const answering = needsYou;
    page.send(c);
    reply.text = "";
    if (attach) attach.set(key, []);
    if (answering) page.nextNeed();
  }
  // A passage of an agent's words, quoted into the reply after what is written there, the cursor after it for a comment.
  function quoteIntoReply(passage) {
    if (outlineHalf) { beside.quoteIntoReply(passage); return; }
    if (!editable) return;
    reply.text = Board.quoteReply(reply.text, passage);
    reply.focusField();
    reply.cursorToEnd();
  }
  // Saved, or saved without the resume or close that was asked for (board-edit.ts warning): either way it is written.
  function replySaved(text) { return text === "saved" || String(text).startsWith("Reply saved"); }
  onNoticeChanged: {
    if (sent === null || (detail?.key ?? "") !== sent.key || notice === "") return;
    // Refused: what was sent comes back ahead of anything written or attached since, so neither is lost.
    if (!replySaved(notice)) {
      if (reply.text.trim() === "") reply.text = sent.text;
      else if (sent.text.trim() !== "" && reply.text !== sent.text) reply.text = sent.text + "\n\n" + reply.text;
      if (attach && sent.files.length > 0) attach.set(sent.key, sent.files.concat(replyFiles.filter(f => !sent.files.some(g => g === f || (g.key !== undefined && g.key === f.key)))));
    }
    sent = null;
  }
  function pathsOf(urls) { return Array.from(urls).map(u => decodeURIComponent(String(u).replace(/^file:\/\//, ""))).filter(p => p.startsWith("/")); }
  // A picker for the reply's +, inside the window the page is in: a window of its own could open under the boards' layer.
  FileDialog {
    id: replyPicker
    title: "Attach to the reply"
    fileMode: FileDialog.OpenFiles
    popupType: Popup.Item
    onAccepted: if (page.attach && page.detail) page.attach.read(page.detail.key ?? "", page.pathsOf(selectedFiles))
  }
  onDetailChanged: {
    if (detail === null || !assignable) { handoff = null; assignPick = false; }
    if (detail === null) {
      headingTried = "";
      if (lastDetailKey !== "") keepDraft(lastDetailKey, reply.text);
      reply.text = "";
      // Closed: the next open of a task starts each view at its top, as a fresh page on the phone does.
      picking = ""; renaming = false; statePick = false; stateKeys = false; assignOpen = false; folded = false; trail = ""; lastViews = ({}); lastDetailKey = ""; cursorTo(0); stateCursor = 0; handCursor = 0; openEntries = ({}); entryTabCycle = null; scrollSlot = ""; scrollMemo = ({}); return;
    }
    const k = detail.key ?? "";
    Qt.callLater(ensureHeading);
    // The same task under a new key (an edit gave it an ID; board.mjs movedTask): the page stays as it is, its draft,
    // files, views and places moving with it.
    if (k !== lastDetailKey && lastDetailKey !== "" && (detail.movedFrom ?? "") === lastDetailKey) {
      const was = lastDetailKey;
      if (attach && (attach.byKey[was] ?? []).length > 0) { const files = attach.byKey[was]; attach.set(k, files.concat((attach.byKey[k] ?? []).filter(f => files.indexOf(f) < 0))); attach.set(was, []); }
      const views = Object.assign({}, lastViews); if (views[was] !== undefined) views[k] = views[was]; lastViews = views;
      const memo = Object.assign({}, scrollMemo); for (const v of page.views) if (memo[was + "|" + v] !== undefined) memo[k + "|" + v] = memo[was + "|" + v]; scrollMemo = memo;
      if (scrollSlot === was + "|" + view) scrollSlot = k + "|" + view;
      if (sent !== null && sent.key === was) sent = Object.assign({}, sent, { key: k });
      if (keeper) keeper.move(was, k);
      threads?.keepSections?.(k, openSections);
      slideKey = k;
      lastDetailKey = k;
      return;
    }
    if (k !== lastDetailKey) {
      // Each visit may read a failed heading once more.
      headingTried = "";
      if (lastDetailKey !== "") keepDraft(lastDetailKey, reply.text);
      reply.text = keptDraft(k);
      lastDetailKey = k;
      // An open picker or rename belongs to the task it was opened on.
      changing = false; stateKeys = false; assignOpen = false; picking = ""; statePick = false; assignPick = false; renaming = false; handoff = null;
      // Every task opens with its ticket open, until its view is scrolled (followFold).
      folded = false;
      openSections = threads?.openSections?.[k] ?? ({});
      trail = "";
      // A question opens on Dialog; anything else on Task, or on the view it was left on.
      // (Read from the detail itself: this handler can run before the asked binding catches up.)
      view = fixedView || (lastViews[k] ?? ((detail.ask ?? "") !== "" ? "dialog" : page.home));
      // The view it opens on is where the first switch slides from, even when it is the view the last task showed.
      slideKey = k; slideAt = views.indexOf(view);
      cursorTo(0);
      // On the state stamp, once this task's stops are known (the band's links come before it).
      ticketCursor.restart();
      stateCursor = 0;
      handCursor = 0;
      openEntries = ({});
      entryTabCycle = null;
      showScroll();
    }
  }
  Timer {
    id: ticketCursor
    interval: 0
    onTriggered: {
      const i = page.navItems.findIndex(x => x.kind === "ticket");
      if (i >= 0) page.cursorTo(i);
    }
  }
  // The state keys in place of the title (Jon, 2026-12-14: by the key that opens them, not down the page).
  property bool stateKeys: false
  // Done & next (Jon, 2026-12-14): DONE, then the next open task, or with none the
  // task leaves the list; a toast names what closed, with undo, which puts its state back. DONE from the state keys stays.
  property var doneFlash: null
  function showDone(was) { doneFlash = was; doneFlashTimer.restart(); }
  function doneAndNext() {
    if (!closable || busy || orgState === "DONE" || stampsOff.running) return;
    const change = { action: "state", state: "DONE" };
    const was = { key: detail.key, title: detail.title ?? "", undo: Board.undoOf(change, detail) };
    page.send(change);
    // The stamp is seen to land before the sheet goes.
    if (stamping) { stampsOff.was = was; stampsOff.restart(); return; }
    goOn(was);
  }
  Timer { id: stampsOff; property var was: null; interval: 620; onTriggered: page.goOn(was) }
  function goOn(was) {
    if (hasNext) {
      doneFlash = was;
      doneFlashTimer.restart();
      page.flip(1);
      return;
    }
    // The last: the sheet goes, and the shell's toast keeps the undo.
    doneFlash = was;
    threads?.say?.("Done: " + was.title, was.undo ? threads.editTask.bind(threads, was.key, was.undo) : undefined);
    if (page.sheet) page.sheet.dismissed();
    else page.back();
  }
  function undoDone() {
    const was = doneFlash;
    if (!was) return;
    doneFlash = null;
    if (was.undo) page.editTask(was.key, was.undo);
  }
  Timer { id: doneFlashTimer; interval: 6000; onTriggered: page.doneFlash = null }
  Item {
    id: doneStamp
    z: 6
    property bool up: false
    property real size: 1
    visible: up
    x: header.width - width - 48
    y: 62
    width: ink.width; height: ink.height
    scale: size
    rotation: -9
    function thump() { up = true; lands.restart(); }
    function off() { lands.stop(); up = false; }
    Rectangle { anchors.fill: ink; anchors.margins: -4; radius: 6; color: Qt.alpha(Theme.surface, 0.94); visible: !Theme.consoleStyle }
    Stamp { id: ink; big: true; text: "done"; tone: Theme.tone("DONE"); tilt: 0; transformOrigin: Item.Center }
    SequentialAnimation {
      id: lands
      NumberAnimation { target: doneStamp; property: "size"; from: 4.2; to: 1.55; duration: 150; easing.type: Easing.InCubic }
      // The sheet takes the blow.
      ParallelAnimation {
        SequentialAnimation {
          NumberAnimation { target: doneStamp; property: "size"; to: 1.75; duration: 60; easing.type: Easing.OutQuad }
          NumberAnimation { target: doneStamp; property: "size"; to: 1.7; duration: 120; easing.type: Easing.OutQuad }
        }
        SequentialAnimation {
          NumberAnimation { target: flipShift; property: "y"; to: 5; duration: 40; easing.type: Easing.OutQuad }
          NumberAnimation { target: flipShift; property: "y"; to: 0; duration: 220; easing.type: Easing.OutBack }
        }
      }
      PauseAnimation { duration: 1500 }
      NumberAnimation { target: doneStamp; property: "size"; to: 0; duration: 160; easing.type: Easing.InBack }
      ScriptAction { script: doneStamp.up = false }
    }
  }
  // Done & next's toast on the next task's sheet: what was closed, with undo.
  Toast {
    objectName: "taskDetailDoneToast"
    z: 5
    visible: page.doneFlash !== null && doneFlashTimer.running && page.detail !== null && page.detail.key !== page.doneFlash.key
    anchors.bottom: parent.bottom
    anchors.bottomMargin: dock.room + (keyPromptBar.visible ? keyPromptBar.height : 0) + 14
    anchors.horizontalCenter: parent.horizontalCenter
    text: page.doneFlash ? "Done: " + page.doneFlash.title : ""
    actionText: page.doneFlash?.undo ? "undo" : ""
    onActed: { doneFlashTimer.stop(); page.undoDone(); }
  }
  function send(change) {
    page.stateKeys = false;
    page.changing = false;
    page.picking = "";
    page.statePick = false;
    page.assignPick = false;
    page.edit(change);
  }
  function scrollBy(dy) {
    settleScroll();
    if (dy < 0) unfoldUp();
    const maxY = Math.max(0, flick.contentHeight - flick.height);
    flick.contentY = Math.max(0, Math.min(maxY, flick.contentY + dy));
    followFold();
  }
  // A handoff or a date opens in the ticket, in place of its fields: the ticket unfolds to show it.
  function scrollToBottom() {
    page.assignOpen = false;
    page.assignPick = false;
    page.stateKeys = false;
    page.unfold();
  }
  function confirmHandoff() {
    if (page.handoff === null) return;
    const c = { action: "assign", agent: page.handoff.agent };
    if ((page.handoff.host ?? "") !== "") c.host = page.handoff.host;
    if ((page.handoff.when ?? "") !== "") c.when = page.handoff.when;
    page.handoff = null;
    page.send(c);
  }
  function activateCurrent() {
    const it = currentItem();
    if (!it) return;
    if (it.kind === "title" && page.renamable && page.detail) {
      page.renaming = true; rename.text = page.detail.title; flick.contentY = 0; rename.focusField(); return;
    }
    if (it.kind === "ticket") {
      page.stateKeys = !page.stateKeys;
      if (page.stateKeys) Qt.callLater(() => { const i = page.navItems.findIndex(x => x.kind === "moveTo"); if (i >= 0) page.cursorTo(i); });
      return;
    }
    if (it.kind === "band") {
      if (it.name === "project") page.sheet.openProject(page.detail.projectFile);
      else if (it.name === "id") page.copyText(page.detail.id);
      else page.follow(it.name === "emacs" ? "edit:" + page.detail.emacs : page.terminalLink);
      return;
    }
    if (it.kind === "field") { openField(it.opens); return; }
    if (it.kind === "session") { const l = page.strayLinks[it.index]; if (l) page.follow(l.target); return; }
    // On a heading Return folds or opens its section; on a checkbox, ticks it.
    if (it.kind === "row") {
      const st = page.taskStops[it.index];
      if (st && st.item && st.item.check !== null && !page.reading) tick(st.item);
      else if (st && st.row.type === "head") toggleSection(st.row.section.key);
      else page.followStop();
      return;
    }
    // A hidden property is shown first, as a click shows it; then Return copies it.
    if (it.kind === "prop") { const pr = page.props[it.index]; if (pr) { if (page.secretShown(pr)) page.copyText(pr.value); else page.showSecret(pr); } return; }
    if (it.kind === "docFile") { page.read("file:" + page.doc.path); return; }
    if (it.kind === "retry") { if (page.reading) page.fetchDoc(); else page.retryHeading(); return; }
    // The floor's thread: its runs, its fold, and each message or turn of work.
    if (it.kind === "run") { page.runsOpen = !page.runsOpen; return; }
    if (it.kind === "runPick") { page.threadPick = it.index; page.runsOpen = false; page.cursorTo(Math.max(0, page.navItems.findIndex(x => x.kind === "run"))); return; }
    if (it.kind === "middle") {
      const first = page.threadFold.left > 0 ? page.threadView.rows[page.threadFold.at]?.key : undefined;
      if (first === undefined) page.closeMiddle(); else page.openMiddle();
      const to = first === undefined ? -1 : page.navItems.findIndex(x => x.key === "msg:" + first);
      if (to >= 0) page.cursorTo(to);
      return;
    }
    if (it.kind === "live") { page.stepsOpen = !page.stepsOpen; return; }
    if (it.kind === "msg") {
      const row = page.threadView.rows[it.index];
      if (!row) return;
      if (row.kind === "work") page.toggleWork(row.key);
      else if (it.index === 0 && row.kind === "you" && page.promptLong) page.promptOpen = !page.promptOpen;
      else page.followStop();
      return;
    }
    if (it.kind === "earlier") { page.earlierOpened = !page.earlierOpen; return; }
    if (it.kind === "asked") { toggleSingleEntry(it.entryKey, true); return; }
    if (it.kind === "entry") { toggleSingleEntry(it.entryKey, false); return; }
    if (it.kind === "link") { const l = entryLinks(it.entry === "asked" ? page.asked : page.earlier[it.entry])[it.link]; if (l) page.follow(l.target); return; }
    if (it.kind === "reply" && page.editable) { page.view = "dialog"; Qt.callLater(() => reply.focusField()); return; }
    if (it.kind === "moveTo" && page.moveToStates.length > 0) {
      page.chooseState(page.moveToStates[Math.max(0, Math.min(page.moveToStates.length - 1, page.stateCursor))]);
      return;
    }
    if (it.kind === "handTo" && page.assignCandidates.length > 0) {
      const pick = page.assignCandidates[Math.max(0, Math.min(page.assignCandidates.length - 1, page.handCursor))];
      page.handoff = { agent: pick.agent, name: pick.name, host: pick.host, when: "", fixed: pick.fixed };
      scrollToBottom();
      return;
    }
    if (it.kind === "schedule" && page.editable) { page.handoff = null; page.picking = "schedule"; scrollToBottom(); return; }
    if (it.kind === "deadline" && page.editable) { page.handoff = null; page.picking = "deadline"; scrollToBottom(); return; }
  }
  // The first link in the row or message the cursor is on, or else its pictures and files, as Return and o open it.
  // (m letters each of them.)
  function followStop() {
    const it = currentItem();
    if (it?.kind === "msg") {
      const row = threadView.rows[it.index];
      const href = /<a href="([^"]+)"/.exec(row && row.kind !== "work" ? Board.threadHtml(row.text, "") : "");
      if (!href) return showMedia(row?.media, page.host);
      page.follow(href[1].replace(/&quot;/g, "\"").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
      return true;
    }
    const st = currentStop;
    if (st === null) return false;
    const link = Heading.firstLink(st.item ? { kind: "para", runs: st.item.runs } : st.row.block);
    if (link === "") return showMedia(st.item ? st.item.media : st.row.block?.media, page.readHost);
    page.follow(link);
    return true;
  }
  // REFS (board.mjs mediaRefs) over the window, the first on show; whether there were any.
  function showMedia(refs, from) {
    if ((refs ?? []).length === 0 || page.mediaBase === "") return false;
    const set = refs.map(m => Board.mediaPreview(m, Board.mediaUrl(page.mediaBase, from, m.path)));
    page.openMedia(Object.assign({}, set[0], { set: set, at: 0 }));
    return true;
  }
  function toggleWork(key) { const m = Object.assign({}, openWork); m[key] = !(m[key] ?? false); openWork = m; }
  // The words of the row the cursor is on, for c; "" on one without any.
  function stopWords() {
    const it = currentItem();
    const plain = runs => (runs ?? []).map(r => r.text).join("");
    if (it?.kind === "asked") return page.asked?.text ?? "";
    if (it?.kind === "entry") return page.earlier[it.index]?.text ?? "";
    if (it?.kind === "prop") { const pr = page.props[it.index]; return pr && page.secretShown(pr) ? pr.value : ""; }
    if (it?.kind === "msg") {
      const row = threadView.rows[it.index];
      return !row ? "" : row.kind === "work" ? (row.steps ?? []).map(x => x.text).join("\n") : row.text;
    }
    const st = currentStop;
    if (st === null) return "";
    if (st.item) return plain(st.item.runs);
    if (st.row.type === "head") return st.row.section.label ?? "";
    const b = st.row.block;
    return b.kind === "table" ? (b.cells ?? []).map(c => c.map(plain).join("\t")).join("\n") : b.runs ? plain(b.runs) : b.text ?? "";
  }
  // Files for the reply, from + or SPC a: the same picker as the reply's own +.
  function attachFiles() {
    if (page.attach === null || !page.editable) return false;
    page.view = "dialog";
    replyPicker.open();
    return true;
  }
  function pickCandidate(i) {
    const pick = page.assignCandidates[i];
    if (!pick) return;
    page.handoff = { agent: pick.agent, name: pick.name, host: pick.host, when: "", fixed: pick.fixed };
    scrollToBottom();
  }
  // What the outline half does with its own keys: its rows, and the document it reads. The task's are the other half's.
  function ownKey(k, t) {
    if (beside.changeShown || beside.statePick || beside.assignPick || beside.renaming || beside.stateKeys) return false;
    return ["j", "k", "h", "l", "[", "]", "N", "P", "Z", "o", "c", "/"].includes(t) || ["Up", "Down", "Left", "Right", "PageUp", "PageDown", "Return", "Enter", "Tab", "Z"].includes(k)
      || (reading && (["Escape", "Backspace"].includes(k) || ["q", "e", "T", "X"].includes(t)));
  }
  function handleKey(ev) {
    if (!ev || ev.ctrl || ev.alt) return false;
    cursorSettle.stop();
    const k = ev.key || "";
    const t = ev.text || "";
    if (outlineHalf && !mediaPreview.open && !ownKey(k, t)) {
      if (t === "i" || t === "a" || t === "r") sheet.half = "dialog";
      return beside.handleKey(ev);
    }
    if (mediaPreview.open) {
      if (t === "?") return false;
      mediaPreview.run(KeyNav.dispatchNormalKey(ev, { previewOpen: true, previewZoomed: mediaPreview.zoom > 1 }));
      return true;
    }
    if (k === "Space" || t === " " || t === "?") return false;
    if (page.picking === "handoff") return handoffPicker.handleKey(ev);
    if (page.picking === "schedule" || page.picking === "deadline") return datePicker.handleKey(ev);
    if (page.statePick) {
      if (k === "Escape" || k === "Backspace" || t === "q") { page.statePick = false; return true; }
      for (let i = 0; i < page.stateOptions.length; i++) {
        const opt = page.stateOptions[i];
        if (opt.key === t) {
          page.statePick = false;
          if (opt.archive) { page.send({ action: "archive" }); page.back(); return true; }
          if (opt.trash) { page.send({ action: "trash" }); page.back(); return true; }
          page.chooseState(opt.state);
          return true;
        }
      }
      page.statePick = false;
      return true;
    }
    if (page.assignPick) {
      const list = page.assignCandidates;
      if (k === "Escape" || k === "Backspace" || t === "q") { page.assignPick = false; page.assignOpen = false; }
      else if (t >= "1" && t <= "9") pickCandidate(Number(t) - 1);
      else if (t === "j" || t === "l" || k === "Down" || k === "Right") page.assignIndex = KeyNav.stepCursor(list.length, page.assignIndex, 1);
      else if (t === "k" || t === "h" || k === "Up" || k === "Left") page.assignIndex = KeyNav.stepCursor(list.length, page.assignIndex, -1);
      else if (k === "Return" || k === "Enter") pickCandidate(page.assignIndex);
      return true;
    }
    if (page.handoff !== null) {
      if (k === "Escape" || k === "Backspace" || t === "q") { page.handoff = null; return true; }
      if (k === "Return" || k === "Enter") { confirmHandoff(); return true; }
      if (t === "w") { page.picking = "handoff"; scrollToBottom(); return true; }
      if ((t === "h" || t === "l" || k === "Left" || k === "Right") && !page.handoff.fixed) {
        const hosts = page.dispatch?.hosts ?? [];
        if (hosts.length > 1) {
          const i = hosts.indexOf(page.handoff.host);
          const d = (t === "h" || k === "Left") ? -1 : 1;
          const nextHost = hosts[((i >= 0 ? i : 0) + d + hosts.length) % hosts.length];
          page.handoff = Object.assign({}, page.handoff, { host: nextHost });
        }
        return true;
      }
      return true;
    }
    if (k === "Escape" || k === "Backspace" || t === "q") {
      if (page.renaming) { page.renaming = false; return true; }
      if (page.changing) { page.changing = false; return true; }
      if (page.handoff !== null || page.picking !== "") { page.handoff = null; page.picking = ""; return true; }
      if (page.assignOpen) { page.assignOpen = false; return true; }
      if (page.stateKeys) { page.stateKeys = false; return true; }
      if (page.reading && page.view === "task") { page.readBack(); return true; }
      if (k === "Escape" && page.sheet) page.sheet.leave(); else page.back();
      return true;
    }
    // n and p flip to the next or previous task wherever the cursor is; N, P and the page keys scroll.
    if (t === "n" || t === "p") { page.flip(t === "n" ? 1 : -1); return true; }
    const cur = currentItem();
    if (t === "h" || t === "l" || k === "Left" || k === "Right") {
      const d = (t === "h" || k === "Left") ? -1 : 1;
      // On the Move to and Hand to rows they pick a stamp; anywhere else on the page, the ticket included, they step
      // Task, Sessions and Properties. Only n and p flip to another task, so neither key means two things.
      if (cur && cur.kind === "moveTo" && page.moveToStates.length > 0) {
        page.stateCursor = KeyNav.stepCursor(page.moveToStates.length, page.stateCursor, d);
        return true;
      }
      if (cur && cur.kind === "handTo" && page.assignCandidates.length > 0) {
        page.handCursor = KeyNav.stepCursor(page.assignCandidates.length, page.handCursor, d);
        return true;
      }
      if (page.sheet?.aside && page.atEdge(d)) page.sheet.aside(d); else page.stepView(d);
      return true;
    }
    // A task's runs, older and newer, and . the newest, as < > and . step June's days.
    if (page.view === "dialog" && page.threadList.length > 1 && (t === "<" || t === ">" || t === ".")) {
      if (t === ".") page.threadPick = 0; else page.stepRun(t === "<" ? -1 : 1);
      return true;
    }
    if (t === "[") {
      if (navItems.length > 0) cursorTo(KeyNav.stepGroup(navItems, cursorAt, -1));
      else scrollBy(-160);
      return true;
    }
    if (t === "]") {
      if (navItems.length > 0) cursorTo(KeyNav.stepGroup(navItems, cursorAt, 1));
      else scrollBy(160);
      return true;
    }
    // j and k step the cursor, and the view scrolls to it; where there is no stop to step to (a view without any,
    // or past the last), they scroll the view itself, and k goes back up to the ticket only from the view's top.
    if (t === "j" || k === "Down") {
      if (readOn(1)) return true;
      if (navItems.length > 0 && cursorAt < navItems.length - 1 && cur?.kind !== "view") cursorTo(KeyNav.stepCursor(navItems.length, cursorAt, 1));
      else scrollBy(96);
      return true;
    }
    if (t === "k" || k === "Up") {
      if (readOn(-1)) return true;
      const firstStop = navItems.findIndex(x => x.group === "view");
      if ((cur?.kind === "view" || cursorAt === firstStop) && flick.contentY > 0) scrollBy(-96);
      else if (navItems.length > 0) cursorTo(KeyNav.stepCursor(navItems.length, cursorAt, -1));
      else scrollBy(-96);
      return true;
    }
    if (t === "N" || k === "PageDown") { scrollBy(Math.max(160, flick.height * 0.75)); return true; }
    if (t === "P" || k === "PageUp") { scrollBy(-Math.max(160, flick.height * 0.75)); return true; }
    if (t === "Z" || (ev.shift && k === "Z")) {
      const maxY = Math.max(0, flick.contentHeight - flick.height);
      const atEnd = (navItems.length > 0 && cursorAt >= navItems.length - 1) || flick.contentY >= maxY - 8;
      if (navItems.length > 0) cursorTo(atEnd ? 0 : navItems.length - 1);
      flick.contentY = atEnd ? 0 : maxY;
      followFold();
      return true;
    }
    if (k === "Return" || k === "Enter") { activateCurrent(); return true; }
    if (k === "Tab") {
      if (page.view === "dialog") cycleDialogEntries(Boolean(ev.shift)); else cycleDesk(Boolean(ev.shift));
      return true;
    }
    if (t === "o" && cur && (cur.kind === "row" || cur.kind === "msg")) { page.followStop(); return true; }
    if (t === "o") {
      if (cur && cur.kind === "asked") toggleSingleEntry(cur.entryKey, true);
      else if (cur && cur.kind === "entry") toggleSingleEntry(cur.entryKey, false);
      else if (cur && cur.kind === "link") toggleSingleEntry(cur.entryKey, cur.entry === "asked");
      else cycleDialogEntries(true);
      return true;
    }
    if (t === "s" && page.stateOptions.length > 0) { page.statePick = true; return true; }
    // The open page's list has the find field; a window of its own has none.
    if (t === "/") { page.sheet?.find(); return true; }
    if (t === "i" || t === "a" || t === "r") {
      if (page.editable) {
        page.view = "dialog";
        Qt.callLater(() => { if (page.keyboardFocused) reply.focusField(); });
      }
      return true;
    }
    if (t === "w" && page.editable) { page.handoff = null; page.picking = "schedule"; scrollToBottom(); return true; }
    if (t === "W" && page.editable) { page.handoff = null; page.picking = "deadline"; scrollToBottom(); return true; }
    if (t === "A" && page.assignable && page.assignCandidates.length > 0) { page.handoff = null; page.unfold(); page.openField("handTo"); return true; }
    if (t === "+" && page.attachFiles()) return true;
    if (t === "R" && page.renamable && page.detail) { page.renaming = true; rename.text = page.detail.title; flick.contentY = 0; rename.focusField(); return true; }
    // Reading a document: the Editor has it at the same place, its own task's sheet, and straight back to this task.
    if (page.reading && page.view === "task") {
      if (t === "e") { page.readInEditor(); return true; }
      if (t === "T" && (page.docReply?.task ?? "") !== "") { page.open(page.docReply.task); return true; }
      if (t === "X") { page.readDone(); return true; }
    }
    if (t === "e" && (page.detail?.emacs ?? "") !== "" && page.detail.emacs !== "null") { page.follow("edit:" + page.detail.emacs); return true; }
    // D: done & next, as the desk bar's button.
    if (t === "D" && page.closable && page.orgState !== "DONE") { page.doneAndNext(); return true; }
    // June's star, as in her column: * asks her to watch the task, or to stop.
    if (t === "*" && page.watchable) { page.toggleWatch(); return true; }
    if (t === "t" && page.terminalLink !== "") { page.follow(page.terminalLink); return true; }
    if (t === "u" && !page.busy && page.undo !== null) { page.send(page.undo); return true; }
    if (t === "y" && page.copyReply()) return true;
    if (t === "Y" && page.hearReply()) return true;
    if (t === "c" && page.detail) {
      let out = page.stopWords();
      if (out === "") {
        const parts = [page.detail.title ?? ""];
        if ((page.detail.headline ?? "") !== "") parts.push(page.detail.headline);
        else if (page.asked && (page.asked.text ?? "") !== "") parts.push(page.asked.text);
        out = parts.filter(Boolean).join("\n\n");
      }
      if (out !== "") page.copyText(out);
      return true;
    }
    return false;
  }

  // The page's task left the boards: archived, or no longer in an agenda file.
  Column {
    visible: page.detail === null
    y: ticket.height + 8
    width: parent.width
    spacing: 10
    BackLink {}
    Words { width: parent.width; wrapMode: Text.Wrap; role: "lettering"; text: "That task is no longer on the boards."; color: Theme.muted }
  }

  // The ticket is the sheet's top, edge to edge (Jon, 2026-12-14); the change box and the view scroll under it, down
  // to the view tabs.
  Column {
    id: header
    visible: !page.outlineHalf
    objectName: "taskDetailHeader"
    width: parent.width
    spacing: 0

    // The slip: band, title and stamp, then its fields of who and when below the tear; folded, one line.
    Item {
      id: ticket
      width: parent.width
      height: band.height + (!page.detail ? 0 : page.folded ? foldedLine.height : slip.implicitHeight)
      clip: true
      Behavior on height { enabled: Qt.styleHints.accessibility.motionPreference !== 1; NumberAnimation { duration: 160; easing.type: Easing.OutCubic } }
      Rectangle { anchors.fill: parent; color: Theme.surface }
      // Drag anywhere on the ticket to move the window it is the whole of.
      DragHandler { target: null; enabled: page.sheet === null; onActiveChanged: if (active) page.Window.window.startSystemMove() }
      Item {
        id: band
        objectName: "taskHandle"
        width: parent.width
        height: 36
        Band {
          id: ticketBand
          height: parent.height
          // Where the words end and the buttons start.
          readonly property real wordsEnd: width - dismiss.width * 2 - 10
          TaskTool {
            objectName: "taskPopOut"
            anchors.verticalCenter: parent.verticalCenter
            label: "Move to its own window"
            symbol: "↗"
            visible: page.sheet !== null && Desktop.frameIdentity(page.detail?.key) !== ""
            onClicked: page.sheet.popOut()
          }
          TaskTool {
            objectName: "taskDock"
            anchors.verticalCenter: parent.verticalCenter
            label: "Move back to June"
            symbol: "↙"
            visible: page.sheet === null
            onClicked: page.dock()
          }
          // Off the list, or its window closed. The task itself is left alone.
          TaskTool {
            id: dismiss
            objectName: "taskClose"
            anchors.verticalCenter: parent.verticalCenter
            label: page.sheet ? "Take it off the list" : "Close window"
            symbol: "×"
            onClicked: page.sheet ? page.sheet.dismissed() : page.back()
          }
        }
        // The project opens on the desk; the tags are only words, and the first to go where it is narrow.
        MouseArea {
          id: projectLink
          objectName: "taskProject"
          visible: page.projectLinked
          x: page.lead + 10; y: 4
          width: Math.min(projectName.implicitWidth + 8, ticketBand.wordsEnd - number.implicitWidth - x)
          height: 28
          hoverEnabled: true
          cursorShape: Qt.PointingHandCursor
          Accessible.role: Accessible.Button
          Accessible.name: "Open project " + (page.detail?.project ?? "")
          Accessible.onPressAction: clicked(null)
          onClicked: page.sheet.openProject(page.detail.projectFile)
          StopMark { anchors.fill: projectName; anchors.margins: -3; shown: page.keyboardFocused && page.activeItemKey === "band:project" }
          Words {
            id: projectName
            width: parent.width - 8
            anchors.verticalCenter: parent.verticalCenter
            role: "label"
            elide: Text.ElideRight
            text: Theme.consoleStyle ? "┌─ " + (page.detail?.project ?? "").toLowerCase() : (page.detail?.project ?? "").toUpperCase()
            color: projectLink.containsMouse ? Theme.accent : Qt.alpha(Theme.surfaceInk, 0.85)
            font.underline: projectLink.containsMouse
          }
        }
        Words {
          id: plainName
          visible: !page.projectLinked
          x: page.lead + 10
          width: Math.min(implicitWidth, ticketBand.wordsEnd - number.implicitWidth - x)
          anchors.verticalCenter: parent.verticalCenter
          role: "label"
          elide: Text.ElideRight
          text: (Theme.consoleStyle ? "┌─ " : "") + (n => Theme.consoleStyle ? n.toLowerCase() : n.toUpperCase())((page.detail?.project ?? "") !== "" ? page.detail.project : "Task")
          color: Qt.alpha(Theme.surfaceInk, 0.85)
        }
        // The short number copies the whole ID, for links and Emacs.
        Words {
          id: number
          objectName: "taskNumber"
          x: page.projectLinked ? projectLink.x + projectLink.width : plainName.x + plainName.width + 8
          anchors.verticalCenter: parent.verticalCenter
          rightPadding: 6
          role: "number"
          text: (Theme.consoleStyle ? "" : "Nº ") + (page.detail?.ticketNo ?? "")
          color: idHover.containsMouse ? Theme.surfaceInk : Theme.surfaceMuted
          StopMark { anchors.fill: parent; anchors.margins: -3; z: -1; shown: page.keyboardFocused && page.activeItemKey === "band:id" }
          MouseArea {
            id: idHover
            anchors.fill: parent
            hoverEnabled: true
            enabled: (page.detail?.id ?? "") !== ""
            cursorShape: Qt.PointingHandCursor
            onClicked: page.copyText(page.detail.id)
          }
        }
        Words {
          visible: text !== "" && width > 24
          x: number.x + number.width
          width: Math.max(0, ticketBand.wordsEnd - x)
          anchors.verticalCenter: parent.verticalCenter
          role: "label"
          elide: Text.ElideRight
          text: (n => Theme.consoleStyle ? n.toLowerCase() : n.toUpperCase())((page.org?.tags ?? []).join(" "))
          color: Theme.surfaceMuted
        }
      }
      Column {
        id: slip
        y: band.height
        visible: !!page.detail && !page.folded
        width: parent.width
        Item {
          width: parent.width
          height: Math.max(page.stateKeys ? keysBlock.implicitHeight : titleBlock.implicitHeight, stateStamp.height) + 18
          // The keys to move to, over the title while they are open, beside the key that opened them.
          Column {
            id: keysBlock
            objectName: "taskDetailStateKeys"
            visible: page.stateKeys
            x: titleBlock.x; y: 6
            width: titleBlock.width
            spacing: 8
            Flow {
              width: parent.width
              spacing: 12
              Repeater {
                model: page.stateKeys ? page.moveToStates : []
                delegate: StateKey {
                  required property var modelData
                  required property int index
                  orgState: modelData
                  size: 34
                  labelled: true
                  clickable: true
                  selected: page.keyboardFocused && page.activeItemKey === "moveTo" && page.stateCursor === index
                  onClicked: page.chooseState(modelData)
                }
              }
              PressTab {
                visible: page.orgState === "DONE" && !page.locked
                text: "Archive"; kind: "secondary"; small: true
                onClicked: { page.send({ action: "archive" }); page.back(); }
              }
              // Any task the user discards, to the trash.org beside its file for 30 days (Jon, 2026-12-18).
              PressTab {
                visible: !page.locked && page.detail !== null && !KeyNav.trashBlocked(page.detail)
                text: "Delete"; kind: "quiet"; small: true
                onClicked: { page.send({ action: "trash" }); page.back(); }
              }
            }
            Item {
              width: parent.width
              height: Math.max(keysHint.implicitHeight, keysCancel.height)
              Words {
                id: keysHint
                width: parent.width - keysCancel.width - 8
                anchors.verticalCenter: parent.verticalCenter
                role: "meta"
                wrapMode: Text.Wrap
                color: Theme.surfaceMuted
                text: page.locked ? (page.detail?.file ?? "") + " is rebuilt by another program, so only TODO and DONE are set here."
                  : page.orgState === "" ? "A note is a heading with no state."
                  : page.orgState === "AUTO" ? "Queued. To change who runs it, move it to TODO first."
                  : page.orgState === "WORK" ? "Running. Moving it does not stop the agent."
                  : "Choose AUTO to pick an agent in Assigned."
              }
              PressTab { id: keysCancel; anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter; text: "cancel"; kind: "quiet"; small: true; onClicked: page.stateKeys = false }
            }
          }
          Column {
            id: titleBlock
            visible: !page.stateKeys
            x: stateStamp.x + stateStamp.width + 10; y: 10
            width: parent.width - x - 12
            spacing: 3
            Words { visible: (page.detail?.path ?? "") !== ""; width: parent.width; role: "meta"; elide: Text.ElideRight; text: page.detail?.path ?? ""; color: Theme.surfaceMuted }
            Words {
              id: titleText
              readonly property bool selected: page.keyboardFocused && page.activeItemKey === "title"
              onSelectedChanged: if (selected) page.ensureVisible(titleText)
              width: parent.width
              role: "title"
              wrapMode: Text.Wrap
              text: (page.detail?.title ?? "") + (page.renamable && !page.renaming ? "  ✎" : "")
              color: selected ? Theme.accent : Theme.surfaceInk
              font.underline: page.renamable && (titleHover.containsMouse || selected)
              MouseArea {
                id: titleHover
                anchors.fill: parent
                enabled: page.renamable
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: { page.renaming = !page.renaming; if (page.renaming) { rename.text = page.detail.title; rename.focusField(); } }
              }
            }
            // A calendar entry's own time, its first active timestamp, under its title (heading.mjs taskPage when).
            Words {
              objectName: "taskWhen"
              visible: (page.org?.when?.label ?? "") !== ""
              width: parent.width
              role: "meta"
              elide: Text.ElideRight
              text: (Theme.consoleStyle ? "at " : "◷ ") + (page.org?.when?.label ?? "")
              color: Theme.surfaceInk
            }
          }
          // At the left, as Emacs keeps the keyword first, folded or not: the state's transport key, an asterisk on a
          // plain heading. Pressing it opens the row of keys to move to, and it stays pressed in while that is open.
          StateKey {
            id: stateStamp
            objectName: "taskDetailStamp"
            x: 10; y: 10
            size: 38
            orgState: page.orgState; working: page.atWork
            selected: page.keyboardFocused && page.activeItemKey === "ticket"
            clickable: page.moveToStates.length > 0 && !page.busy
            pressed: page.stateKeys
            onClicked: page.stateKeys = !page.stateKeys
          }
        }
        Column {
          visible: page.renaming
          x: 12
          width: parent.width - 24
          spacing: 6
          RuledField {
            id: rename
            label: "New title"
            onAccepted: renameButton.clicked()
            onEscaped: { page.renaming = false; page.restoreFocus(); }
          }
          Row {
            spacing: 8
            PressTab {
              id: renameButton
              text: "Rename"; kind: "primary"; small: true
              onClicked: {
                const title = rename.text.trim();
                if (title !== "" && title !== page.detail.title) page.send({ action: "title", title: title });
                page.renaming = false;
                page.restoreFocus();
              }
            }
            PressTab { text: "Cancel"; kind: "quiet"; small: true; onClicked: { page.renaming = false; page.restoreFocus(); } }
          }
        }
        Words {
          visible: (page.detail?.headline ?? "") !== ""
          x: 12
          width: parent.width - 24
          topPadding: 2
          role: "lettering"
          wrapMode: Text.Wrap
          text: "“" + (page.detail?.headline ?? "") + "”"
          color: Qt.alpha(Theme.surfaceInk, 0.85)
        }
        Item { width: 1; height: 4 }
        Perforation {}
        Row {
          x: 12
          visible: !page.assignOpen && !ticketEdit.visible
          width: parent.width - 24
          spacing: 8
          bottomPadding: 10
          Repeater {
            model: [
              ["Assigned", page.agent === "" ? "—" : page.host !== "" ? page.agentName + " · " + page.host : page.agentName],
              ["Scheduled", page.snoozedUntil !== "" ? "snoozed · " + page.snoozedUntil : (page.detail?.scheduledLabel ?? "") !== "" ? page.detail.scheduledLabel : page.snoozable ? "snooze…" : page.editable ? "set…" : "—"],
              ["Deadline", (page.detail?.deadlineLabel ?? "") !== "" ? page.detail.deadlineLabel : page.editable ? "set…" : "—"],
            ]
            delegate: Item {
              id: ticketField
              required property var modelData
              required property int index
              // Each opens what changes it: who to hand it to, or the calendar.
              readonly property string opens: ["handTo", "schedule", "deadline"][index]
              readonly property bool live: opens === "handTo" ? page.orgState !== "" && page.assignable && page.assignCandidates.length > 0 : page.editable
              width: (header.width - 24 - 16) / 3
              height: fieldCol.implicitHeight
              StopMark { anchors.fill: parent; anchors.margins: -4; shown: page.keyboardFocused && page.activeItemKey === "field:" + ticketField.opens }
              Column {
                id: fieldCol
                width: parent.width
                Words { role: "label"; text: (Theme.consoleStyle ? ticketField.modelData[0].toLowerCase() : ticketField.modelData[0].toUpperCase()) + (ticketField.live && !Theme.consoleStyle ? " ▾" : ""); color: Theme.surfaceMuted }
                Words { visible: ticketField.index > 0; width: parent.width; role: "meta"; font.weight: Font.Bold; font.underline: ticketField.live && fieldHover.containsMouse; wrapMode: Text.Wrap; maximumLineCount: 2; elide: Text.ElideRight; text: ticketField.modelData[1] }
                // Assigned: the clanker it names, drawn, with its name and host; a dashed ring for nobody.
                Row {
                  visible: ticketField.index === 0
                  width: parent.width
                  spacing: 6
                  topPadding: 3
                  Item {
                    width: 26; height: 26
                    Clanker { id: assigned; visible: page.agent !== ""; anchors.centerIn: parent; size: 26; claws: false; harness: page.assigneeHarness; mood: page.orgState === "WORK" ? "work" : "rest"; Connections { target: page; function onFinished() { assigned.cheer(); } } }
                    Rectangle { visible: page.agent === ""; anchors.fill: parent; anchors.margins: 2; radius: width / 2; color: "transparent"; border.color: Theme.surfaceMuted; border.width: 1.5; opacity: 0.7 }
                  }
                  Column {
                    width: parent.width - 32
                    anchors.verticalCenter: parent.verticalCenter
                    Words { width: parent.width; role: "meta"; font.weight: Font.Bold; font.underline: ticketField.live && fieldHover.containsMouse; elide: Text.ElideRight; text: page.agent === "" ? "nobody" : page.agentName; color: page.agent === "" ? Theme.surfaceMuted : Theme.surfaceInk }
                    Words { visible: page.agent !== ""; width: parent.width; role: "meta"; elide: Text.ElideRight; text: page.host !== "" ? page.host : "any host"; color: Theme.surfaceMuted }
                  }
                }
              }
              MouseArea {
                id: fieldHover
                anchors.fill: parent
                enabled: ticketField.index === 0 ? page.agent !== "" || ticketField.live : ticketField.live
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: if (ticketField.index === 0) { page.assignOpen = true; page.stateKeys = false; } else page.openField(ticketField.opens)
              }
            }
          }
        }
        // A handoff to confirm, or a date being picked, in place of the fields (Jon, 2026-12-14: they had opened the
        // old change box down in desk); Set, Hand off or Cancel puts the fields back.
        Column {
          id: ticketEdit
          objectName: "taskDetailTicketEdit"
          visible: page.handoff !== null || page.picking === "schedule" || page.picking === "deadline"
          x: 12
          width: parent.width - 24
          bottomPadding: 10
        // Nothing is queued until the user confirms who, where and when.
        Column {
          visible: page.handoff !== null
          width: parent.width
          spacing: 8
          topPadding: 10; bottomPadding: 10
          Words {
            width: parent.width
            role: "row"
            wrapMode: Text.Wrap
            text: "Assign to " + (page.handoff?.name ?? "") + (page.handoff?.fixed ? " on " + page.handoff.host : "") + ", starting " + ((page.handoff?.when ?? "") !== ""
              ? Board.dayWord(page.handoff.when.slice(0, 10), page.today) + page.handoff.when.slice(10)
              : page.detail?.starts === "now" ? "now" : "at its schedule, " + (page.detail?.starts ?? "")) + "."
          }
          Flow {
            visible: !(page.handoff?.fixed ?? false) && (page.dispatch?.hosts ?? []).length > 1
            width: parent.width
            spacing: 5
            Words { height: 26; verticalAlignment: Text.AlignVCenter; role: "label"; text: "ON"; color: Theme.surfaceMuted }
            Repeater {
              model: page.dispatch?.hosts ?? []
              delegate: Stamp {
                required property string modelData
                text: modelData; tone: Theme.edge; on: (page.handoff?.host ?? "") === modelData; clickable: true; tilt: 0
                onClicked: page.handoff = Object.assign({}, page.handoff, { host: modelData })
              }
            }
          }
          WhenPicker {
            id: handoffPicker
            visible: page.picking === "handoff"
            width: parent.width
            title: "Start at"
            today: page.today
            start: page.detail?.scheduled ?? ({ date: page.today, time: "" })
            setLabel: "Use this start"
            onPicked: when => { page.handoff = Object.assign({}, page.handoff, { when: when }); page.picking = ""; }
            onCancelled: page.picking = ""
          }
          Flow {
            width: parent.width
            spacing: 8
            PressTab {
              text: (page.handoff?.when ?? "") === "" && page.detail?.starts === "now" ? "Assign now" : "Assign"
              kind: "primary"
              onClicked: page.confirmHandoff()
            }
            PressTab { visible: page.picking !== "handoff"; text: (page.handoff?.when ?? "") !== "" ? "Change start" : "Start later…"; onClicked: page.picking = "handoff" }
            PressTab { text: "Cancel"; kind: "quiet"; onClicked: { page.handoff = null; page.picking = ""; } }
          }
        }
        WhenPicker {
          id: datePicker
          visible: page.picking === "schedule" || page.picking === "deadline"
          slot: page.picking + "|" + (page.detail?.key ?? "")
          width: parent.width
          // While it needs the user, Scheduled is where it is snoozed: the snooze times on top, and a day picked below
          // snoozes it too, so it comes back to needs you then.
          readonly property bool snoozing: page.picking === "schedule" && page.snoozable
          title: snoozing ? (page.snoozedUntil !== "" ? "Snoozed" : "Snooze until") : page.picking === "schedule" ? (page.detail?.repeats ? "Scheduled, keeping its repeat" : "Scheduled") : "Deadline"
          today: page.today
          start: page.picking === "deadline" ? (page.detail?.deadline ?? ({ date: page.today, time: "" })) : (page.detail?.scheduled ?? ({ date: page.today, time: "" }))
          canClear: !snoozing && (page.picking === "schedule" ? (page.detail?.hasScheduled ?? false) : (page.detail?.hasDeadline ?? false))
          setLabel: snoozing ? "Snooze" : "Set"
          snoozes: snoozing && page.snoozedUntil === "" ? Board.snoozeChoices(Date.now()) : []
          wakes: snoozing ? page.snoozedUntil : ""
          onSnoozed: until => { page.send({ action: "snooze", until: until }); page.picking = ""; page.nextNeed(); }
          onWoken: { page.send({ action: "snooze", until: "none" }); page.picking = ""; }
          onPicked: when => { if (snoozing) snoozed(when); else page.send({ action: page.picking, when: when }); }
          onCleared: page.send({ action: page.picking, when: "none" })
          onCancelled: page.picking = ""
        }
        }
        // Assigned, opened: who has it (its harness, host and state), and the clankers to hand it to, each opening the
        // handoff's confirmation below (Jon, 2026-12-14).
        Column {
          objectName: "taskDetailAssign"
          visible: page.assignOpen && !ticketEdit.visible
          x: 12
          width: parent.width - 24
          spacing: 8
          bottomPadding: 10
          Item {
            width: parent.width
            height: Math.max(34, assignWho.implicitHeight)
            Item {
              id: assignArt
              width: 34; height: 34
              anchors.verticalCenter: parent.verticalCenter
              Clanker { visible: page.agent !== ""; anchors.centerIn: parent; size: 34; claws: false; harness: page.assigneeHarness; mood: page.orgState === "WORK" ? "work" : "rest" }
              Rectangle { visible: page.agent === ""; anchors.fill: parent; anchors.margins: 3; radius: width / 2; color: "transparent"; border.color: Theme.surfaceMuted; border.width: 1.5 }
            }
            Column {
              id: assignWho
              x: 44
              width: parent.width - x - assignDone.width - 8
              anchors.verticalCenter: parent.verticalCenter
              Words { width: parent.width; role: "row"; elide: Text.ElideRight; text: page.agent === "" ? "nobody" : page.agentName; color: Theme.surfaceInk }
              Words {
                width: parent.width; role: "meta"; wrapMode: Text.Wrap; color: Theme.surfaceMuted
                text: page.agent === "" ? "June or the dispatcher picks when it is queued."
                  : [page.assignee?.harness ?? page.assigneeHarness, "on " + (page.host !== "" ? page.host : "any host"),
                     page.orgState === "WORK" ? "working" : page.orgState === "AUTO" ? "queued" : ""].filter(x => x !== "").join(" · ")
              }
            }
            PressTab { id: assignDone; anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter; text: "done"; kind: "secondary"; small: true; onClicked: page.assignOpen = false }
          }
          Words { visible: page.assignable; role: "label"; text: Theme.consoleStyle ? "assign to:" : "ASSIGN TO"; color: Theme.surfaceMuted }
          // The roster as the crew draws it (Jon, 2026-12-14), the one it names picked.
          Grid {
            id: handTiles
            visible: page.assignable
            width: parent.width
            columns: Math.max(3, Math.min(5, Math.floor(width / 104)))
            spacing: 6
            readonly property real cell: (width - spacing * (columns - 1)) / columns
            Repeater {
              model: page.assignable ? page.clankers : []
              delegate: ClankerTile {
                required property var modelData
                width: handTiles.cell
                cloneable: false
                picked: modelData.slug === page.agent
                clanker: ({ name: modelData.name, harness: modelData.clanker ?? Board.harnessOf(modelData.harness), where: (modelData.harness ?? "") + " · " + modelData.host, mood: modelData.slug === page.agent ? "work" : "rest" })
                onClicked: { page.assignOpen = false; page.handoff = { agent: modelData.slug, name: modelData.name, host: modelData.host, when: "", fixed: true }; }
              }
            }
          }
          Flow {
            visible: page.assignable
            width: parent.width
            spacing: 5
            Words { height: 26; verticalAlignment: Text.AlignVCenter; role: "label"; text: Theme.consoleStyle ? "harness:" : "HARNESS"; color: Theme.surfaceMuted }
            Repeater {
              model: page.assignable ? (page.dispatch?.agents ?? ["pi", "claude"]) : []
              delegate: Stamp {
                required property string modelData
                text: modelData
                tone: Theme.harnessTone(Board.harnessOf(modelData))
                on: modelData === page.agent
                clickable: true; tilt: 0
                onClicked: { page.assignOpen = false; page.handoff = { agent: modelData, name: modelData, host: page.host !== "" ? page.host : (page.dispatch?.host ?? ""), when: "", fixed: false }; }
              }
            }
          }
          Words {
            visible: !page.assignable && page.agent !== ""
            width: parent.width; role: "meta"; wrapMode: Text.Wrap; color: Theme.surfaceMuted
            text: page.orgState === "AUTO" ? "Queued. To change who runs it, move it to TODO first." : page.orgState === "WORK" ? "Running. It is handed on once it stops." : "It can be handed on from TODO."
          }
        }
      }
      // Folded: the state key, the title on one line with who has it under it, and the links. A click on the words
      // unfolds it and takes the view back to its top, as on the phone.
      Item {
        id: foldedLine
        y: band.height
        visible: !!page.detail && page.folded
        width: parent.width
        height: 56
        StateKey {
          x: 12
          anchors.verticalCenter: parent.verticalCenter
          size: 28
          orgState: page.orgState; working: page.atWork
          pressed: page.stateKeys
          clickable: page.moveToStates.length > 0 && !page.busy
          onClicked: { page.stateKeys = !page.stateKeys; if (page.stateKeys) page.unfold(); }
        }
        Column {
          id: foldedWords
          x: 52
          anchors.verticalCenter: parent.verticalCenter
          width: parent.width - 34 - x
          Words { width: parent.width; role: "row"; elide: Text.ElideRight; maximumLineCount: 1; text: page.detail?.title ?? "" }
          Words {
            width: parent.width
            role: "meta"
            elide: Text.ElideRight
            color: Theme.surfaceMuted
            text: [page.agentName !== "" ? page.agentName + (page.host !== "" ? " · " + page.host : "") : "", (page.detail?.deadlineLabel ?? "") !== "" ? "due " + page.detail.deadlineLabel : ""].filter(x => x !== "").join(" · ") || (page.detail?.project ?? "")
          }
        }
        Words { anchors.right: parent.right; anchors.rightMargin: 14; anchors.verticalCenter: parent.verticalCenter; role: "row"; color: unfoldArea.containsMouse ? Theme.accent : Theme.surfaceMuted; text: Theme.consoleStyle ? "[+]" : "▾" }
        MouseArea { id: unfoldArea; x: foldedWords.x; width: parent.width - x; height: parent.height; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: page.folded = false }
      }
    }
    // The tabs, on the ticket's bottom edge in the navbar's five columns, so each sits over its icon there: the
    // terminal's door and floor at the left, desk and the editor's door at the right, June's column between. The tab
    // showing is a folder tab open to the view under it; its door, inside it, opens the raw view of the same thing.
    Item {
      id: tabRow
      visible: !!page.detail
      objectName: "taskDetailTabs"
      width: parent.width
      height: 42
      readonly property real cell: width / 5
      readonly property real line: Theme.consoleStyle ? 1 : 1.5
      Rectangle { anchors.fill: parent; color: page.paired ? Theme.paper : Theme.surface }
      Rectangle { y: page.paired ? 0 : parent.height - height; width: parent.width; height: tabRow.line; color: Theme.edge }
      Rectangle {
        id: folderTab
        visible: !page.paired
        x: page.view === "dialog" ? 6 : tabRow.cell * 3
        y: 6
        width: tabRow.cell * 2 - 6
        height: parent.height - 6
        color: Theme.paper
        border.color: Theme.edge
        border.width: tabRow.line
        topLeftRadius: Theme.consoleStyle ? 0 : 10
        topRightRadius: Theme.consoleStyle ? 0 : 10
        Behavior on x { enabled: Qt.styleHints.accessibility.motionPreference !== 1; NumberAnimation { duration: 160; easing.type: Easing.OutCubic } }
        // Open at the bottom, into the view, and a little past it: on a screen with a fractional scale the edge and the
        // ticket would show through the last pixel as a line (Jon, 2026-12-14).
        Rectangle { anchors.bottom: parent.bottom; anchors.bottomMargin: -2; x: tabRow.line; width: parent.width - 2 * tabRow.line; height: tabRow.line + 3; color: Theme.paper }
      }
      // Each folder tab holds a name and the door to its program, side by side in its middle (Jon, 2026-12-31: at the
      // tab's far ends they looked bad). The door's half of the tab opens the terminal or the editor.
      Repeater {
        model: [{ id: "dialog", name: "session", door: "terminal", app: "herdr" }, { id: "task", name: "outline", door: "editor", app: "emacs" }]
        delegate: Item {
          id: tab
          required property var modelData
          readonly property bool on: page.paired || page.view === modelData.id
          readonly property bool first: modelData.id === "dialog"
          // Side by side each names its half, its door before its name.
          readonly property bool doorFirst: first || page.paired
          x: page.paired ? (first ? 14 : page.splitAt + 14) : first ? 6 : tabRow.cell * 3
          y: 6
          width: page.paired ? both.width + 12 : tabRow.cell * 2 - 6
          height: parent.height - 6
          MouseArea {
            objectName: "taskTab:" + tab.modelData.name
            anchors.fill: parent
            cursorShape: Qt.PointingHandCursor
            // The tab showing takes its view back to its top, as the boards' sections do.
            onClicked: { if (page.paired) page.sheet.half = tab.modelData.id; else if (!tab.on) page.view = tab.modelData.id; else page.unfold(); }
          }
          Row {
            id: both
            anchors.centerIn: parent
            layoutDirection: tab.doorFirst ? Qt.LeftToRight : Qt.RightToLeft
            spacing: page.tightTabs ? 4 : 7
            BandLink {
              id: door
              anchors.verticalCenter: parent.verticalCenter
              kind: tab.modelData.door; name: tab.modelData.app
              link: tab.first ? page.terminalLink : page.detail?.emacs ?? ""
              hovered: doorHalf.containsMouse
            }
            Words {
              anchors.verticalCenter: parent.verticalCenter
              role: "button"
              text: Theme.consoleStyle && tab.on && !page.paired && !page.tightTabs ? "[" + tab.modelData.name + "]" : tab.modelData.name
              color: tab.on ? Theme.pageInk : Theme.muted
            }
            // A question waiting is the floor's, as the boards count what needs the user.
            Rectangle {
              visible: tab.first && page.asked !== null
              anchors.verticalCenter: parent.verticalCenter
              width: 16; height: 16; radius: 8
              color: Theme.accent
              Words { anchors.centerIn: parent; role: "label"; text: "?"; color: Theme.paper }
            }
          }
          // From the tab's edge to the middle of the space before its name. With nothing to open, it is the tab's.
          MouseArea {
            id: doorHalf
            readonly property real middle: both.x + (tab.doorFirst ? door.width : both.width - door.width) + (tab.doorFirst ? both.spacing : -both.spacing) / 2
            x: tab.doorFirst ? 0 : middle
            width: tab.doorFirst ? middle : parent.width - middle
            height: parent.height
            enabled: door.usable
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            Accessible.role: Accessible.Button
            Accessible.name: "Open in " + tab.modelData.app
            Accessible.onPressAction: clicked(null)
            onClicked: page.follow((tab.first ? "" : "edit:") + door.link)
          }
          Accessible.role: Accessible.PageTab
          Accessible.name: tab.modelData.name
        }
      }
      // June's column: outlined while she does not watch the task and a gold key while she does. The word alone says it
      // (Jon, 2026-12-31: a star over it was cramped). No folder tab, since it turns something on rather than going somewhere.
      Rectangle {
        id: watchKey
        objectName: "taskDetailWatch"
        visible: page.watchable
        x: page.paired ? page.splitAt - width - 14 : tabRow.cell * 2 + (tabRow.cell - width) / 2
        y: 6 + (parent.height - 6 - height) / 2
        width: Math.min(68, tabRow.cell - 4); height: 26
        radius: Theme.consoleStyle ? 0 : 8
        // Another program's file takes no change.
        enabled: !page.locked
        opacity: enabled ? 1 : 0.4
        readonly property string says: page.watched ? "June is watching this task; stop" : "Ask June to watch this task"
        readonly property color gold: Theme.consoleStyle ? "#ffd36b" : Theme.dark ? "#ffc247" : "#ffd257"
        // On gold the marks are dark in every scheme.
        readonly property color ink: page.watched ? "#2a1f00" : watchHover.containsMouse ? Theme.surfaceInk : Theme.surfaceMuted
        color: page.watched ? gold : "transparent"
        border.width: 1
        border.color: page.watched ? gold : watchHover.containsMouse ? Theme.surfaceMuted : Qt.alpha(Theme.surfaceMuted, 0.45)
        Words {
          anchors.centerIn: parent
          role: "label"
          font.pixelSize: 12; font.letterSpacing: 0
          text: page.watched ? "watching" : "watch"
          color: watchKey.ink
        }
        MouseArea { id: watchHover; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: page.toggleWatch() }
        ToolTip.visible: watchHover.containsMouse
        ToolTip.delay: 500
        ToolTip.text: says
        Accessible.role: Accessible.CheckBox
        Accessible.checked: page.watched
        Accessible.name: says
      }
    }
    // What else holds the task, as the facts line has it, less what the ticket shows.
    Words {
      readonly property var extra: (page.detail?.facts ?? "").split(" · ").filter(f => f.indexOf("waits on") === 0 || f.endsWith("review"))
      visible: extra.length > 0
      x: 20
      width: parent.width - 40
      topPadding: 6
      role: "meta"
      wrapMode: Text.Wrap
      text: extra.join(" · ")
      color: Theme.muted
    }
    Item {
      visible: page.busy || page.notice !== ""
      x: 20
      width: parent.width - 40
      height: Math.max(noticeText.implicitHeight, undoLink.height) + 6
      Words {
        id: noticeText
        width: parent.width - (undoLink.visible ? undoLink.width + 10 : 0)
        anchors.bottom: parent.bottom
        role: "meta"
        font.weight: Font.Bold
        wrapMode: Text.Wrap
        text: page.busy ? "saving…" : page.notice
        color: page.busy || page.notice === "saved" ? Theme.muted : Theme.accent
      }
      PressTab {
        id: undoLink
        visible: !page.busy && page.undo !== null
        anchors.right: parent.right
        text: "undo"; kind: "quiet"; small: true
        onClicked: page.send(page.undo)
      }
    }
  }

  Flickable {
    id: flick
    objectName: "taskDetailScroll"
    anchors.fill: parent
    anchors.topMargin: header.visible ? header.height + 6 : 0
    anchors.rightMargin: page.paired ? page.width - page.splitAt : 0
    anchors.bottomMargin: dock.room + (keyPromptBar.visible ? keyPromptBar.height + 6 : 0)
    contentHeight: column.implicitHeight + 16
    // While the middle rolls up, all that shrinks is above the button that did it, which keeps its place.
    property real heldBelow: -1
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    Glide { id: glide; view: flick }
    ScrollBar.vertical: ScrubBar {}
    // Any scroll but the page's own putting back is the reader's, kept for this view and ending the putting back.
    onContentYChanged: {
      // (A document's rows go before the place changes to the next one's: what that does to the scroll is nobody's.)
      if (!page.applyingScroll && page.scrollSlot !== "" && page.scrollSlot === page.slotNow()) { page.scrollMemo[page.scrollSlot] = contentY; if (page.restoringScroll) page.settleScroll(); }
      if (!page.applyingScroll) { if (moving || glide.coast.running) page.followFold(); page.nearEnd = contentY >= contentHeight - height - 48; }
      page.placeToEnd();
    }
    onContentHeightChanged: {
      if (heldBelow >= 0) contentY = Math.max(0, contentHeight - heldBelow);
      if (page.restoringScroll) page.applyScroll();
      page.placeToEnd();
    }
    onHeightChanged: { if (page.restoringScroll) page.applyScroll(); page.placeToEnd(); }
    onWidthChanged: page.placeToEnd()
    onMovementStarted: page.settleScroll()
    WheelHandler { target: null; blocking: false; acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad; onWheel: event => { if (event.angleDelta.y > 0) page.unfoldUp(); } }

    Column {
      id: column
      objectName: "taskDetailColumn"
      x: 20
      // No wider than reads well, where a task has the whole page.
      width: Math.min(parent.width - 40, 900)
      spacing: 10
      // Room above the first row for the keyboard's box, which reaches 2 px past it (Jon, 2026-12-10: it was cut off).
      topPadding: 4
      visible: page.detail !== null
      transform: Translate { id: viewShift }

      Words {
        visible: page.view !== "dialog" && !page.reading && page.org === null
        width: parent.width
        role: "meta"
        wrapMode: Text.Wrap
        text: page.heading?.error ? "Couldn't read the heading: " + page.heading.error : page.heading === null ? "Reading the heading…" : ""
        color: Theme.muted
      }
      PressTab {
        objectName: "taskDetailRetry"
        visible: page.view !== "dialog" && !page.reading && page.org === null && (page.heading?.error ?? "") !== ""
        text: "try again"; kind: "quiet"; small: true
        onClicked: page.retryHeading()
        StopMark { anchors.fill: parent; shown: page.keyboardFocused && page.activeItemKey === "retry" }
      }
      Words {
        visible: (page.heading?.stale ?? false) && !page.reading
        width: parent.width
        role: "meta"
        text: "Changed elsewhere; showing the newest."
        color: Theme.muted
      }

      // The document the desk reads: the file it is in, which opens whole when only a heading of it is here; its title;
      // and what could not be found or shown.
      Column {
        objectName: "taskDetailDocHead"
        visible: page.reading && page.view === "task"
        x: 6
        width: parent.width - 8
        spacing: 4
        topPadding: 6
        bottomPadding: 4
        Words {
          objectName: "taskDetailDocFile"
          width: parent.width
          visible: page.doc !== null
          role: "meta"
          elide: Text.ElideLeft
          textFormat: Text.StyledText
          StopMark { anchors.fill: parent; anchors.margins: -3; shown: page.keyboardFocused && page.activeItemKey === "docFile" }
          readonly property string file: Heading.runsHtml([{ kind: "text", text: page.doc?.path ?? "" }])
          text: page.docReply?.line !== undefined ? "in <a href=\"whole\">" + file + "</a>" : file
          color: Theme.muted
          linkColor: Theme.tone("WORK")
          onLinkActivated: page.read("file:" + page.doc.path)
        }
        Words {
          objectName: "taskDetailDocTitle"
          width: parent.width
          role: "title"
          wrapMode: Text.Wrap
          text: page.doc === null ? Heading.linkName(page.docAt?.link ?? "") : (page.doc.state !== "" ? page.doc.state + " " : "") + page.doc.title
          color: Theme.pageInk
        }
        Words {
          objectName: "taskDetailDocNote"
          width: parent.width
          visible: text !== ""
          role: "meta"
          wrapMode: Text.Wrap
          text: !page.reading ? "" : page.docReply === null ? "Reading it…" : page.docReply.error !== undefined ? "Couldn't read it: " + page.docReply.error
            : page.doc.note !== "" ? page.doc.note : page.taskRows.length === 0 ? "Nothing in it yet." : ""
          color: Theme.muted
        }
        PressTab {
          visible: page.docReply?.error !== undefined
          text: "try again"; kind: "quiet"; small: true
          onClicked: page.fetchDoc()
          StopMark { anchors.fill: parent; shown: page.keyboardFocused && page.activeItemKey === "retry" }
        }
      }

      // Task: the heading's own text, then its sections in order and nesting, each folding; checklists tick.
      Repeater {
        model: page.view === "task" ? page.taskRows : []
        delegate: Item {
          id: row
          required property var modelData
          readonly property var block: modelData.block ?? null
          // The cursor on this heading or block (a list's items are stops of their own).
          required property int index
          readonly property bool selected: page.keyboardFocused && page.currentStop !== null && page.currentStop.at === index && page.currentStop.item === undefined
          onSelectedChanged: if (selected) page.ensureVisible(row)
          width: column.width
          height: rowCol.implicitHeight
          // The cursor's box, kept inside the scroll's clip: the rows sit in from its edge to leave it room (Jon,
          // 2026-12-10: at the left it was cut off).
          Rectangle { visible: row.selected; x: rowCol.x - 5; y: -2; width: rowCol.width + 7; height: parent.height + 4; radius: 4; color: Qt.alpha(Theme.accent, 0.12); border.color: Theme.accent }
          Column {
            id: rowCol
            x: 6 + row.modelData.depth * 16
            width: parent.width - x - 2
            spacing: 4
            // A section's heading: fold mark, state, title and its checklist's progress.
            Item {
              visible: row.modelData.type === "head"
              width: parent.width
              height: visible ? 30 : 0
              Words {
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width - progress.width - 8
                role: row.modelData.depth === 0 ? "row" : "meta"
                font.weight: Font.Bold
                elide: Text.ElideRight
                text: (page.deskOpen[row.modelData.section?.key] ? "▾ " : "▸ ") + ((row.modelData.section?.state ?? "") !== "" ? row.modelData.section.state + " " : "") + (row.modelData.section?.label ?? "")
                color: Theme.pageInk
              }
              Words {
                id: progress
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                visible: (row.modelData.section?.all ?? 0) > 0
                role: "number"
                text: (row.modelData.section?.done ?? 0) + "/" + (row.modelData.section?.all ?? 0)
                color: Theme.muted
              }
              MouseArea {
                anchors.fill: parent
                cursorShape: Qt.PointingHandCursor
                onClicked: page.toggleSection(row.modelData.section.key)
              }
            }
            Words {
              id: words
              visible: row.block !== null && (row.block.kind === "para" || row.block.kind === "quote")
              readonly property bool quoted: visible && row.block.kind === "quote"
              width: parent.width
              leftPadding: quoted ? 14 : 0
              font.italic: quoted
              role: "body"
              wrapMode: Text.Wrap
              textFormat: Text.StyledText
              text: visible ? page.runsHtml(row.block.runs) : ""
              color: Theme.pageInk
              linkColor: Theme.tone("WORK")
              onLinkActivated: link => page.follow(link)
              Rectangle { visible: words.quoted; width: 3; height: parent.height; color: Qt.alpha(Theme.pageInk, 0.3) }
            }
            // A table keeps its columns, its cells wrapping, its links alive.
            Words {
              visible: row.block !== null && row.block.kind === "table"
              width: parent.width
              role: "body"
              lineHeightMode: Text.ProportionalHeight
              lineHeight: 1
              wrapMode: Text.Wrap
              textFormat: Text.RichText
              text: visible ? Heading.tableHtml(row.block.cells, String(Theme.muted), String(Theme.tone("WORK"))) : ""
              color: Theme.pageInk
              linkColor: Theme.tone("WORK")
              onLinkActivated: link => page.follow(link)
            }
            Rectangle { visible: row.block !== null && row.block.kind === "rule"; width: parent.width; height: 1; color: Qt.alpha(Theme.pageInk, 0.25) }
            MediaThumbs {
              visible: row.block !== null && row.block.kind === "para" && refs.length > 0 && base !== ""
              width: parent.width
              refs: row.block?.media ?? []
              base: page.mediaBase
              host: page.readHost
              onOpened: item => page.openMedia(item)
            }
            Repeater {
              model: row.block !== null && row.block.kind === "list" ? row.block.items : []
              delegate: Item {
                id: item
                required property var modelData
                readonly property bool boxed: modelData.check !== null
                required property int index
                readonly property bool selected: page.keyboardFocused && page.currentStop !== null && page.currentStop.at === row.index && page.currentStop.n === index
                onSelectedChanged: if (selected) page.ensureVisible(item)
                width: rowCol.width
                height: Math.max(itemText.implicitHeight, 22) + 4 + (itemThumbs.visible ? itemThumbs.height + 6 : 0)
                Rectangle { visible: item.selected; anchors.fill: parent; anchors.margins: -2; radius: 4; color: Qt.alpha(Theme.accent, 0.12); border.color: Theme.accent }
                Words {
                  id: mark
                  x: item.modelData.depth * 18
                  role: "body"
                  font.weight: Font.Bold
                  text: item.boxed ? (item.modelData.check === "partial" ? "◩" : "☐") : (row.block.ordered ? item.modelData.mark : "•")
                  color: Theme.pageInk
                }
                // The tick, written in the box with a stroke of the pen when it is new.
                Tick {
                  visible: item.boxed && item.modelData.check === true
                  anchors.centerIn: mark
                  width: 18; height: 18
                  written: visible
                  memory: page.ticked
                  slot: (page.detail?.key ?? "") + "|" + item.modelData.line + "|" + item.modelData.text
                }
                Words {
                  id: itemText
                  x: mark.x + 26
                  width: parent.width - x
                  role: "body"
                  wrapMode: Text.Wrap
                  textFormat: Text.StyledText
                  text: page.runsHtml(item.modelData.runs)
                  font.strikeout: item.modelData.check === true
                  color: item.modelData.check === true ? Theme.muted : Theme.pageInk
                  linkColor: Theme.tone("WORK")
                  onLinkActivated: link => page.follow(link)
                }
                MediaThumbs {
                  id: itemThumbs
                  x: itemText.x
                  y: Math.max(itemText.implicitHeight, 22) + 6
                  width: itemText.width
                  refs: item.modelData.media ?? []
                  base: page.mediaBase
                  host: page.readHost
                  onOpened: shown => page.openMedia(shown)
                }
                MouseArea {
                  anchors.fill: mark
                  anchors.margins: -6
                  enabled: item.boxed && !page.locked && !page.reading
                  cursorShape: Qt.PointingHandCursor
                  onClicked: page.tick(item.modelData)
                }
              }
            }
            Rectangle {
              visible: row.block !== null && ["src", "example", "drawer", "keyword"].includes(row.block.kind)
              width: parent.width
              height: visible ? code.implicitHeight + 12 : 0
              radius: 4
              color: Qt.alpha(Theme.pageInk, 0.06)
              Words {
                id: code
                x: 8; y: 6
                width: parent.width - 16
                role: "number"
                wrapMode: Text.Wrap
                text: !parent.visible ? "" : row.block.kind === "drawer" ? ":" + row.block.name.toUpperCase() + ":\n" + row.block.text : row.block.text
                color: Theme.pageInk
              }
            }
          }
        }
      }
      Words {
        visible: page.view === "task" && !page.reading && page.org !== null && page.taskRows.length === 0
        width: parent.width
        role: "lettering"
        wrapMode: Text.Wrap
        text: "Nothing under this heading yet. Emacs is where to write it; the ticket above sets its state and dates."
        color: Theme.muted
      }

      // Properties: the drawer as it is, grouped by what each property is for.
      Repeater {
        model: page.view === "task" && !page.reading ? page.propGroups.filter(g => page.allProps.some(x => x.group === g)) : []
        delegate: Column {
          id: group
          required property string modelData
          width: column.width
          spacing: 4
          readonly property bool folds: group.modelData === "setting"
          readonly property bool folded: folds && !page.settingsShown
          SectionRule {
            objectName: group.folds ? "taskSettingsRule" : ""
            text: page.groupWords[group.modelData][0] + " · " + page.allProps.filter(x => x.group === group.modelData).length
            collapsible: group.folds
            expanded: !group.folded
            onClicked: page.toggleSection("props:setting")
          }
          Words { visible: !group.folded; width: parent.width; role: "meta"; wrapMode: Text.Wrap; text: page.groupWords[group.modelData][1]; color: Theme.muted }
          Repeater {
            model: page.props.filter(x => x.group === group.modelData)
            delegate: Item {
              id: prop
              required property var modelData
              readonly property bool hidden: !page.secretShown(modelData)
              // By name: the Repeater's rows are copies, never the same object as page.props holds.
              readonly property bool selected: page.keyboardFocused && page.currentItem()?.kind === "prop" && page.props[page.currentItem().index]?.name === modelData.name
              onSelectedChanged: if (selected) page.ensureVisible(prop)
              readonly property string openKey: (page.detail?.key ?? "") + "|" + modelData.name
              readonly property bool opened: selected || (page.openProps[openKey] ?? false)
              width: group.width
              height: propCol.implicitHeight + 8
              Rectangle { visible: prop.selected; anchors.fill: parent; radius: 4; color: Qt.alpha(Theme.accent, 0.12); border.color: Theme.accent }
              Column {
                id: propCol
                x: 6; y: 4
                width: parent.width - 12 - (copyIcon.visible ? copyIcon.width + 4 : 0)
                Words { role: "number"; text: prop.modelData.name + (prop.hidden ? " · hidden, click to show" : propHover.containsMouse ? " · click to copy" : ""); color: Theme.muted }
                Words {
                  id: propValue
                  width: parent.width
                  role: "value"
                  wrapMode: Text.WrapAnywhere
                  maximumLineCount: prop.opened ? 2147483647 : 3
                  elide: Text.ElideRight
                  text: prop.hidden ? "•".repeat(Math.min(12, prop.modelData.value.length)) : prop.modelData.value === "" ? "(empty)" : (prop.modelData.label || prop.modelData.value)
                  color: Theme.pageInk
                }
                // A planning stamp shows in words above; its Org text, which a click copies, stays beneath.
                Words { visible: !prop.hidden && (prop.modelData.label ?? "") !== "" && prop.modelData.label !== prop.modelData.value; width: parent.width; role: "number"; elide: Text.ElideRight; text: prop.modelData.value; color: Theme.muted }
                // The same value measured folded, so "more" shows only where there is more.
                Words { id: propProbe; visible: false; width: parent.width; role: "value"; wrapMode: Text.WrapAnywhere; maximumLineCount: 3; text: propValue.text }
              }
              MouseArea {
                id: propHover
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: {
                  if (prop.hidden) page.showSecret(prop.modelData);
                  else page.copyText(prop.modelData.value);
                }
              }
              // Copy, as two overlapping outlined sheets, as on the phone: the same value and gating as a click on the row.
              Item {
                id: copyIcon
                objectName: "taskDetailCopy"
                visible: !prop.hidden && prop.modelData.value !== ""
                anchors.right: parent.right; anchors.rightMargin: 2
                y: 0
                width: 30; height: 30
                Accessible.role: Accessible.Button
                Accessible.name: "Copy " + prop.modelData.name
                Rectangle {
                  x: 7; y: 6; width: 11; height: 13
                  radius: Theme.consoleStyle ? 0 : 2
                  color: "transparent"
                  border.color: copyHover.containsMouse ? Theme.pageInk : Theme.muted; border.width: 1.5
                }
                Rectangle {
                  x: 12; y: 11; width: 11; height: 13
                  radius: Theme.consoleStyle ? 0 : 2
                  color: Theme.surface
                  border.color: copyHover.containsMouse ? Theme.pageInk : Theme.muted; border.width: 1.5
                }
                MouseArea {
                  id: copyHover
                  anchors.fill: parent
                  hoverEnabled: true
                  cursorShape: Qt.PointingHandCursor
                  onClicked: page.copyText(prop.modelData.value)
                }
              }
              // A long value opens and folds by its own control; a click anywhere else still copies it.
              Words {
                id: propMore
                visible: !prop.hidden && !prop.selected && (propProbe.truncated || (page.openProps[prop.openKey] ?? false))
                anchors.right: copyIcon.visible ? copyIcon.left : parent.right; anchors.rightMargin: copyIcon.visible ? 2 : 6
                y: 4
                role: "label"
                text: prop.opened ? (Theme.consoleStyle ? "[less]" : "less ▴") : (Theme.consoleStyle ? "[more]" : "more ▾")
                color: Theme.accent
                MouseArea {
                  anchors.fill: parent; anchors.margins: -6
                  cursorShape: Qt.PointingHandCursor
                  onClicked: { const m = Object.assign({}, page.openProps); m[prop.openKey] = !(m[prop.openKey] ?? false); page.openProps = m; }
                }
              }
            }
          }
        }
      }

      // A session the heading's :SESSIONS: drawer links that the run bar below does not show, one button each.
      Repeater {
        model: page.view === "dialog" ? page.strayLinks : []
        delegate: Item {
          id: sessionButton
          required property var modelData
          required property int index
          readonly property bool selected: page.keyboardFocused && page.activeItemKey === "session:" + index
          onSelectedChanged: if (selected) page.ensureVisible(sessionButton)
          Component.onCompleted: page.addLinkButton(sessionButton)
          Component.onDestruction: page.dropLinkButton(sessionButton)
          width: Math.min(column.width, sessionWords.implicitWidth + 20)
          height: sessionWords.implicitHeight + 10
          Accessible.role: Accessible.Button
          Accessible.name: "Open " + modelData.text
          Inked { anchors.fill: parent; radius: 4; edge: sessionButton.selected || sessionArea.containsMouse ? Theme.accent : Theme.edge; filled: sessionButton.selected; fill: Qt.alpha(Theme.accent, 0.12); lift: 0; lineWidth: sessionButton.selected ? 2.5 : 1.25 }
          Words {
            id: sessionWords
            x: 10; y: 5
            width: parent.width - 20
            role: "meta"
            elide: Text.ElideMiddle
            text: (sessionButton.modelData.target.startsWith("herdr:") ? (Theme.consoleStyle ? "> " : "▸ ") : (Theme.consoleStyle ? "# " : "▤ ")) + sessionButton.modelData.text
            color: Theme.pageInk
          }
          MouseArea { id: sessionArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: page.follow(sessionButton.modelData.target) }
        }
      }

      // The thread of one of the task's agent sessions (board.mjs taskThreads, threadRows; src/thread.ts): what the
      // user said, what the agent said back, its tool calls folded to a line. Read from the session's file as the task
      // view reads the Org file; the terminal stays where the session runs, and the composer below can answer it.
      // The run bar (Jon, 2026-12-14): whose run the thread is, where and how it stands; with more than one, older and
      // newer (‹ ›, newest first as taskThreads lists them) and the list of them all.
      Item {
        id: runBar
        objectName: "taskDetailRunBar"
        visible: page.view === "dialog" && page.thread !== null
        width: column.width
        height: Math.max(40, runWho.implicitHeight + 8)
        readonly property bool selected: page.keyboardFocused && page.activeItemKey === "run"
        onSelectedChanged: if (selected) page.ensureVisible(runBar)
        StopMark { anchors.fill: parent; anchors.margins: -3; shown: runBar.selected }
        Clanker { id: runArt; anchors.verticalCenter: parent.verticalCenter; size: 24; claws: false; harness: Board.harnessOf(page.thread?.agent ?? ""); mood: page.thread?.working ? "work" : "rest" }
        Column {
          id: runWho
          x: 32
          width: parent.width - x - runNav.width - 8
          anchors.verticalCenter: parent.verticalCenter
          Words { width: parent.width; role: "row"; elide: Text.ElideRight; text: page.thread?.who ?? ""; color: Theme.pageInk }
          Words { width: parent.width; role: "meta"; elide: Text.ElideRight; color: page.thread?.working ? Theme.accent : Theme.muted; text: page.thread === null ? "" : (page.thread.agent + "@" + page.thread.host + (page.thread.terminal !== "" ? " · " + page.thread.terminal : "") + " · " + page.runStatus(page.thread)) }
        }
        Row {
          id: runNav
          visible: page.threadList.length > 1
          anchors.right: parent.right
          anchors.verticalCenter: parent.verticalCenter
          spacing: 4
          PressTab { small: true; kind: "quiet"; text: "‹"; enabled: page.threadIndex < page.threadList.length - 1; onClicked: page.stepRun(-1); Accessible.name: "Older session" }
          Words { anchors.verticalCenter: parent.verticalCenter; role: "number"; text: (page.threadList.length - page.threadIndex) + "/" + page.threadList.length; color: Theme.pageInk }
          PressTab { small: true; kind: "quiet"; text: "›"; enabled: page.threadIndex > 0; onClicked: page.stepRun(1); Accessible.name: "Newer session" }
          PressTab { objectName: "taskDetailRunsToggle"; small: true; kind: "secondary"; text: page.runsOpen ? "sessions ▴" : "sessions ▾"; onClicked: page.runsOpen = !page.runsOpen }
        }
      }
      // Every run, newest first: one picked shows its thread.
      Column {
        visible: page.view === "dialog" && page.runsOpen && page.threadList.length > 1
        width: column.width
        spacing: 2
        Repeater {
          model: page.view === "dialog" && page.runsOpen ? page.threadList : []
          delegate: Item {
            id: runRow
            required property var modelData
            required property int index
            width: column.width
            height: 40
            readonly property bool selected: page.keyboardFocused && page.activeItemKey === "run:" + index
            onSelectedChanged: if (selected) page.ensureVisible(runRow)
            StopMark { anchors.fill: parent; shown: runRow.selected }
            Rectangle { anchors.fill: parent; radius: 6; color: runRow.index === page.threadIndex ? Qt.alpha(Theme.accent, 0.12) : runArea.containsMouse ? Qt.alpha(Theme.pageInk, 0.05) : "transparent" }
            Clanker { x: 8; anchors.verticalCenter: parent.verticalCenter; size: 20; claws: false; harness: Board.harnessOf(runRow.modelData.agent); mood: runRow.modelData.working ? "work" : "rest" }
            Words { x: 36; width: parent.width - 120; anchors.verticalCenter: parent.verticalCenter; role: "meta"; elide: Text.ElideRight; color: Theme.pageInk; text: runRow.modelData.who + " · " + runRow.modelData.agent + "@" + runRow.modelData.host + (runRow.modelData.terminal !== "" ? " · " + runRow.modelData.terminal : "") }
            Words { anchors.right: parent.right; anchors.rightMargin: 8; anchors.verticalCenter: parent.verticalCenter; role: "meta"; text: "run " + (page.threadList.length - runRow.index) + " · " + page.runStatus(runRow.modelData); color: runRow.modelData.working ? Theme.accent : Theme.muted }
            MouseArea { id: runArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: { page.threadPick = runRow.index; page.runsOpen = false; } }
          }
        }
      }
      // The task's record before now, from its Dialog: folded to a line over the thread, which is the conversation.
      Words {
        id: earlierToggle
        objectName: "taskDetailEarlier"
        readonly property bool selected: page.keyboardFocused && page.activeItemKey === "earlier"
        visible: page.view === "dialog" && page.earlierFold
        role: "label"
        topPadding: 4; bottomPadding: 4
        text: (Theme.consoleStyle ? (page.earlierOpen ? "[-] " : "[+] ") : (page.earlierOpen ? "▾ " : "▸ ")) + "earlier · " + page.earlier.length
        color: earlierArea.containsMouse || selected ? Theme.accent : Theme.muted
        Accessible.role: Accessible.Button
        Accessible.name: "Earlier notes, " + page.earlier.length + (page.earlierOpen ? ", open" : ", folded")
        onSelectedChanged: if (selected) page.ensureVisible(earlierToggle)
        Rectangle { visible: earlierToggle.selected; anchors.fill: parent; anchors.margins: -4; radius: 4; color: "transparent"; border.color: Theme.accent }
        MouseArea { id: earlierArea; anchors.fill: parent; anchors.margins: -6; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: page.earlierOpened = !page.earlierOpen }
      }
      Words { visible: page.view === "dialog" && page.threadList.length === 0 && (page.detail?.dialog ?? []).length === 0; width: parent.width; wrapMode: Text.Wrap; role: "lettering"; text: "Nobody has worked on this yet."; color: Theme.muted }
      Repeater {
        model: page.view === "dialog" && page.earlierOpen ? page.earlier : []
        delegate: Entry {
          id: dialogEntry
          required property var modelData
          required property int index
          entry: modelData
          entryKey: modelData?.key || ("entry:" + index)
          linkAt: String(index)
          width: column.width
          selected: page.keyboardFocused && page.activeItemKey === "entry:" + index
          // A refresh rebuilds the entries (a reply landing, its new ID); a rebuilt one under the cursor has no place
          // yet, so it leaves the scroll where the reader had it. Only the cursor moving brings an entry into view.
          property bool laidOut: false
          Component.onCompleted: Qt.callLater(() => { dialogEntry.laidOut = true; })
          onSelectedChanged: if (selected && laidOut) page.ensureVisible(dialogEntry)
        }
      }
      Words {
        visible: page.view === "dialog" && page.thread !== null && page.threadNote !== ""
        width: column.width
        wrapMode: Text.Wrap
        role: "lettering"
        text: page.threadNote
        color: Theme.muted
      }
      Column {
        id: threadColumn
        width: column.width
        Repeater {
          model: page.view === "dialog" && page.thread !== null ? page.threadView.rows : []
          delegate: Item {
            id: row
            required property var modelData
            required property int index
            readonly property bool you: modelData.kind === "you"
            readonly property bool work: modelData.kind === "work"
            readonly property bool opened: page.openWork[modelData.key] ?? false
            // How much of it is in view: none while it is folded in the middle, and part while that rolls.
            readonly property real share: page.rowShare(index)
            // The agent's words in segments, each picture under the words that name it (board.mjs mediaSegments).
            readonly property var segs: you || work ? [] : (modelData.segments ?? [])
            readonly property bool split: segs.length > 1
            // The keyboard's stop (keys.mjs threadStops); as the entries, one a refresh rebuilds leaves the scroll alone.
            readonly property bool selected: page.keyboardFocused && page.activeItemKey === "msg:" + modelData.key
            readonly property bool onMiddle: page.keyboardFocused && page.activeItemKey === "middle" && atFold
            // The fold stands over the first row still folded, or once all are open over the first row after them.
            readonly property bool atFold: page.threadFold.hidden > 0 && index === (page.threadFold.left > 0 ? page.threadFold.at : page.threadFold.to)
            property bool laidOut: false
            Component.onCompleted: Qt.callLater(() => { row.laidOut = true; })
            onSelectedChanged: if (selected && laidOut) page.ensureVisible(row)
            onOnMiddleChanged: if (onMiddle && laidOut) page.ensureVisible(foldLine)
            readonly property real gap: index > 0 ? column.spacing : 0
            width: column.width
            height: foldLine.height + (body.active ? (gap + body.height) * share : 0)
            Item {
              id: foldLine
              objectName: "taskDetailMiddle"
              visible: row.atFold
              width: parent.width
              height: visible ? 44 + row.gap : 0
              Rectangle { y: row.gap + 22; width: parent.width; height: 1; color: Theme.rule; opacity: 0.6; visible: page.threadFold.left > 0 }
              Row {
                anchors.horizontalCenter: parent.horizontalCenter
                y: row.gap; height: 44
                spacing: 10
                PressTab {
                  objectName: "taskDetailMiddleShow"
                  visible: page.threadFold.left > 0
                  anchors.verticalCenter: parent.verticalCenter
                  small: true; kind: "secondary"
                  text: page.threadFold.label
                  onClicked: page.openMiddle()
                  StopMark { anchors.fill: parent; anchors.margins: -3; shown: row.onMiddle }
                }
                PressTab {
                  objectName: "taskDetailMiddleFold"
                  visible: page.middleOpened > 0
                  anchors.verticalCenter: parent.verticalCenter
                  small: true; kind: "quiet"
                  text: page.threadFold.left > 0 ? "fold" : "fold the middle again"
                  onClicked: page.closeMiddle()
                  StopMark { anchors.fill: parent; anchors.margins: -3; shown: row.onMiddle && page.threadFold.left === 0 }
                }
              }
            }
            // Only the rows in view are drawn.
            Item {
              anchors.top: foldLine.bottom
              width: parent.width
              height: parent.height - foldLine.height
              clip: row.share < 1
              opacity: row.share
              Loader {
                id: body
                y: row.gap
                width: parent.width
                active: row.share > 0 || (row.index >= page.rollFrom && row.index < page.rollTo)
                sourceComponent: Column {
                  id: inner
                  // The first prompt, clamped to a few lines until opened.
                  readonly property bool clampable: row.index === 0 && row.you && rowText.height > 150
                  onClampableChanged: if (row.index === 0) page.promptLong = clampable
                  readonly property bool clamped: clampable && !page.promptOpen
                  width: row.width
                  spacing: 2
                  // A chat's bubbles (Jon, 2026-12-13: as chatting with an agent in Telegram): the user's words on the right,
                  // the agent's answers on the left, each as wide as its words need, its time under it.
                  // The agent's words unboxed (Jon, 2026-12-14), under its clanker, name and time; the user's stay a bubble.
                  Row {
                    visible: !row.work && !row.you
                    spacing: 6
                    Clanker { anchors.verticalCenter: parent.verticalCenter; size: 20; claws: false; harness: Board.harnessOf(page.thread?.agent ?? ""); mood: "rest" }
                    Words { anchors.verticalCenter: parent.verticalCenter; role: "label"; text: page.thread?.who ?? ""; color: Theme.pageInk }
                    Words { anchors.verticalCenter: parent.verticalCenter; role: "meta"; text: row.modelData.ago; color: Theme.muted }
                  }
                  // A message of pictures alone has no bubble, only them.
                  Item {
                    visible: !row.work && !(row.you && row.modelData.text === "")
                    width: parent.width
                    height: textClip.height + (row.you ? 18 : 4)
                    readonly property real most: row.you ? parent.width * 0.8 : parent.width
                    Text { id: rowNatural; visible: false; text: rowText.text; font: rowText.font; textFormat: Text.RichText }
                    Inked {
                      id: bubble
                      visible: row.you
                      x: row.you ? parent.width - width : 0
                      width: row.you ? Math.min(parent.most, rowNatural.implicitWidth + 28) : parent.width
                      height: parent.height
                      radius: 10
                      edge: Theme.noteLine
                      fill: Theme.noteFill
                      lift: 0
                      lineWidth: 1.25
                    }
                    Item {
                      id: textClip
                      x: row.you ? bubble.x + 14 : 0
                      y: row.you ? 9 : 2
                      width: row.you ? bubble.width - 28 : parent.width
                      height: inner.clamped ? 132 : rowText.height
                      clip: inner.clamped
                      SelectableWords {
                        id: rowText
                        width: parent.width
                        markdown: true
                        source: row.work ? "" : row.split ? row.segs[0].text : row.modelData.text
                        color: row.you ? Theme.noteInk : Theme.pageInk
                        quotable: !row.you && page.editable
                        onQuote: text => page.quoteIntoReply(text)
                        onLink: link => page.follow(link)
                      }
                      // Clamped, its last lines fade into the bubble.
                      Rectangle {
                        visible: inner.clamped
                        anchors.bottom: parent.bottom
                        width: parent.width
                        height: 36
                        gradient: Gradient {
                          GradientStop { position: 0; color: Qt.alpha(Theme.noteFill, 0) }
                          GradientStop { position: 1; color: Theme.noteFill }
                        }
                      }
                    }
                  }
                  MediaThumbs {
                    visible: !row.work && refs.length > 0 && base !== ""
                    width: parent.width
                    layoutDirection: row.you ? Qt.RightToLeft : Qt.LeftToRight
                    refs: row.split ? row.segs[0].media : (row.modelData.media ?? [])
                    base: page.mediaBase
                    host: page.host
                    onOpened: item => page.openMedia(item)
                  }
                  // The rest of a split message, each part with its pictures under it.
                  Repeater {
                    model: row.split ? row.segs.slice(1) : []
                    delegate: Column {
                      required property var modelData
                      width: row.width
                      spacing: 2
                      // The paragraph break the cut took, so words after pictures do not sit on their names.
                      topPadding: 6
                      SelectableWords {
                        width: parent.width
                        markdown: true
                        source: modelData.text
                        color: Theme.pageInk
                        quotable: page.editable
                        onQuote: text => page.quoteIntoReply(text)
                        onLink: link => page.follow(link)
                      }
                      MediaThumbs {
                        visible: refs.length > 0 && base !== ""
                        width: parent.width
                        refs: modelData.media
                        base: page.mediaBase
                        host: page.host
                        onOpened: item => page.openMedia(item)
                      }
                    }
                  }
                  PressTab {
                    visible: row.index === 0 && row.you && (inner.clamped || page.promptOpen)
                    anchors.right: parent.right
                    small: true; kind: "quiet"
                    text: page.promptOpen ? "clamp the prompt" : "whole prompt · " + page.threadFold.words + " words"
                    onClicked: page.promptOpen = !page.promptOpen
                  }
                  Row {
                    visible: row.index === page.lastFinalIndex
                    spacing: 6
                    PressTab {
                      small: true; kind: "secondary"
                      text: page.replyCopied ? "copied" : "copy"
                      onClicked: page.copyReply()
                    }
                    PressTab {
                      visible: page.lastQuote !== ""
                      small: true; kind: "secondary"
                      text: page.quoteCopied ? "copied" : "copy quote"
                      onClicked: page.copyReply(true)
                    }
                    PressTab {
                      visible: page.replyReads
                      small: true; kind: "secondary"
                      text: ({ play: "read aloud", stop: "stop", pause: "pause", resume: "resume" })[page.replyVerb] ?? ""
                      onClicked: page.hearReply()
                    }
                  }
                  Words {
                    visible: !row.work && row.you && row.modelData.ago !== ""
                    anchors.right: row.you ? parent.right : undefined
                    leftPadding: row.you ? 0 : 4; rightPadding: row.you ? 4 : 0
                    role: "meta"
                    text: row.modelData.ago
                    color: Theme.muted
                  }
                  // A turn's work: its narration and tool calls on one line that opens; the newest, still going, shows its
                  // latest note under it.
                  Words {
                    visible: row.work
                    width: parent.width
                    topPadding: 2; bottomPadding: 2
                    role: "meta"
                    wrapMode: Text.Wrap
                    text: (row.opened ? (Theme.consoleStyle ? "[-] " : "▾ ") : (Theme.consoleStyle ? "[+] " : "▸ ")) + (row.modelData.live ? "working" : "worked") + " · " + row.modelData.text
                    color: workArea.containsMouse ? Theme.accent : Theme.muted
                    MouseArea {
                      id: workArea
                      anchors.fill: parent
                      hoverEnabled: true
                      cursorShape: Qt.PointingHandCursor
                      onClicked: page.toggleWork(row.modelData.key)
                    }
                  }
                  Words {
                    visible: row.work && row.modelData.live && !row.opened && row.modelData.last !== ""
                    width: parent.width
                    leftPadding: 14
                    role: "body"
                    wrapMode: Text.Wrap
                    maximumLineCount: 3
                    elide: Text.ElideRight
                    textFormat: Text.PlainText
                    text: row.modelData.last ?? ""
                    color: Theme.muted
                  }
                  Column {
                    visible: row.work && row.opened
                    width: parent.width
                    leftPadding: 14
                    spacing: 4
                    Repeater {
                      model: row.work && row.opened ? row.modelData.steps : []
                      delegate: SelectableWords {
                        required property var modelData
                        width: row.width - 14
                        markdown: modelData.kind === "note"
                        role: modelData.kind === "note" ? "body" : "meta"
                        source: modelData.kind === "note" ? modelData.text : (Theme.consoleStyle ? "> " : "∴ ") + modelData.text
                        color: Theme.muted
                        onLink: link => page.follow(link)
                      }
                    }
                  }
                  // The row's end; the cursor's box is drawn from here around all of it, where the Column gives it no place.
                  Item {
                    width: 1; height: 4
                    StopMark { shown: row.selected; x: -5; y: -parent.y - 3; width: row.width + 10; height: parent.y + 6; color: Qt.alpha(Theme.accent, 0.07) }
                  }
                }
              }
            }
          }
        }
      }

      // What the session is doing now, styled like the floor's working card with its live TUI screen snapshot. A click
      // on it opens that session's terminal, but for its steps so far, which open under it to be read.
      Rectangle {
        id: liveRow
        objectName: "taskDetailLive"
        visible: page.liveShown
        width: column.width
        height: liveInner.implicitHeight + 20
        radius: Theme.consoleStyle ? 0 : 8
        color: Theme.consoleStyle ? "transparent" : Qt.alpha(Theme.surface, 0.72)
        border.width: 1
        border.color: page.live?.blocked || liveHover.containsMouse ? Theme.accent : Qt.alpha(Theme.harnessTone(Board.harnessOf(page.thread?.agent ?? "")), 0.55)
        onHeightChanged: page.keepEnd()
        // Its own session's alone. The door on the tab falls back to the heading's newest, which can be another's.
        readonly property string link: page.thread?.link ?? ""
        MouseArea {
          id: liveHover
          width: parent.width
          height: page.stepsOpen ? liveInner.y + liveFoot.y + liveFoot.height : parent.height
          hoverEnabled: true
          enabled: liveRow.link !== ""
          cursorShape: enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
          Accessible.role: Accessible.Button
          Accessible.name: "Open its terminal"
          Accessible.onPressAction: clicked(null)
          onClicked: page.follow(liveRow.link)
        }
        readonly property var tail: Array.isArray(page.thread?.tail) ? page.thread.tail.slice(-6) : []
        readonly property string quoteLine: (page.live?.text ?? "") === "" ? (page.thread?.line ?? "") : ""
        Column {
          id: liveInner
          x: 12; y: 10
          width: parent.width - 24
          spacing: 6
          Item {
            width: parent.width
            height: liveWhoRow.height
            Row {
              id: liveWhoRow
              spacing: 6
              Clanker { anchors.verticalCenter: parent.verticalCenter; size: 22; claws: false; harness: Board.harnessOf(page.thread?.agent ?? ""); mood: page.live?.blocked ? "rest" : "work" }
              // Both keep off the clock, the terminal's number last to go.
              readonly property real room: parent.width - (liveClock.text === "" ? 0 : liveClock.width + 10)
              Words { anchors.verticalCenter: parent.verticalCenter; role: "number"; width: Math.min(implicitWidth, liveWhoRow.room - x); elide: Text.ElideRight; color: page.live?.blocked ? Theme.accent : Theme.harnessTone(Board.harnessOf(page.thread?.agent ?? "")); text: (page.live?.who ?? "") + (page.live?.head ? " " + page.live.head : "") }
              Words {
                id: livePlace
                anchors.verticalCenter: parent.verticalCenter
                visible: (page.thread?.host ?? "") !== "" && (page.thread?.terminal ?? "") !== ""
                // Too narrow for both, the host goes and the terminal stays.
                readonly property string whole: "· " + (page.thread?.host ?? "") + "/" + (page.thread?.terminal ?? "")
                TextMetrics { id: placeSize; font: livePlace.font; text: livePlace.whole }
                width: Math.max(0, Math.min(implicitWidth, liveWhoRow.room - x))
                elide: Text.ElideRight
                role: "number"; color: Theme.surfaceMuted
                text: placeSize.advanceWidth + 2 <= liveWhoRow.room - x ? whole : "· " + (page.thread?.terminal ?? "")
              }
            }
            Words {
              id: liveClock
              anchors.right: parent.right; anchors.verticalCenter: liveWhoRow.verticalCenter
              role: "number"
              color: page.live?.blocked ? Theme.accent : Theme.tone("AUTO")
              text: { const c = Board.liveClock(page.live?.since ?? 0, page.liveNow); return c === "" ? "" : (Theme.consoleStyle ? "" : "● ") + c; }
            }
          }
          Words {
            objectName: "taskDetailLiveStep"
            visible: text !== ""
            width: parent.width
            role: liveRow.quoteLine !== "" ? "lettering" : "body"
            wrapMode: Text.Wrap; maximumLineCount: 3; elide: Text.ElideRight
            textFormat: Text.PlainText
            color: liveRow.quoteLine !== "" ? Qt.alpha(Theme.surfaceInk, 0.9) : Theme.muted
            text: (page.live?.text ?? "") !== "" ? page.live.text : (liveRow.quoteLine !== "" ? "“" + liveRow.quoteLine + "”" : "")
          }
          // Its screen's last lines, in the terminal's own face.
          Rectangle {
            objectName: "taskDetailLiveTail"
            visible: liveRow.tail.length > 0
            width: parent.width
            height: liveTailLines.implicitHeight + 12
            radius: Theme.consoleStyle ? 0 : 6
            clip: true
            color: Theme.consoleStyle ? Qt.alpha(Theme.surfaceInk, 0.06) : Theme.neon ? "#0e0b18" : "#1b1a1f"
            Column {
              id: liveTailLines
              x: 8; y: 6; width: parent.width - 16
              Repeater {
                model: liveRow.tail
                delegate: Text {
                  required property string modelData
                  width: liveTailLines.width
                  text: modelData
                  textFormat: Text.PlainText
                  elide: Text.ElideRight
                  font.family: "monospace"; font.pixelSize: 11
                  color: Theme.consoleStyle ? Theme.surfaceMuted : "#c9c3da"
                }
              }
            }
          }
          Item {
            id: liveFoot
            width: parent.width
            height: Math.max(liveCount.implicitHeight, liveOpen.implicitHeight)
            visible: liveCount.text !== "" || liveRow.link !== ""
            Words {
              id: liveCount
              objectName: "taskDetailLiveCount"
              visible: text !== ""
              topPadding: 2
              width: Math.min(implicitWidth, parent.width - (liveOpen.visible ? liveOpen.width + 12 : 0))
              elide: Text.ElideRight
              role: "meta"
              color: stepsArea.containsMouse ? Theme.accent : Theme.muted
              readonly property bool selected: page.keyboardFocused && page.activeItemKey === "live"
              onSelectedChanged: if (selected) page.ensureVisible(liveRow)
              StopMark { anchors.fill: parent; anchors.leftMargin: -6; anchors.rightMargin: -6; shown: parent.selected }
              text: (page.live?.count ?? "") === "" ? "" : (page.stepsOpen ? (Theme.consoleStyle ? "[-] " : "▾ ") : (Theme.consoleStyle ? "[+] " : "▸ ")) + page.live.count
              MouseArea { id: stepsArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: page.stepsOpen = !page.stepsOpen }
            }
            Words {
              id: liveOpen
              objectName: "taskDetailLiveOpen"
              visible: liveRow.link !== ""
              // The to-end arrow keeps off it, as off any link's button.
              Component.onCompleted: page.addLinkButton(liveOpen)
              Component.onDestruction: page.dropLinkButton(liveOpen)
              anchors.right: parent.right; anchors.bottom: parent.bottom
              role: "label"
              color: Theme.accent
              text: "open terminal ›"
            }
          }
          Repeater {
            model: page.liveShown && page.stepsOpen ? page.live.steps : []
            delegate: Words {
              required property var modelData
              width: liveInner.width
              leftPadding: 12
              role: "meta"
              wrapMode: Text.Wrap
              textFormat: Text.PlainText
              color: Theme.muted
              text: (modelData.kind === "note" ? "“" + modelData.text + "”" : (Theme.consoleStyle ? "> " : "∴ ") + modelData.text)
            }
          }
        }
      }

      // The question, when the task asks the user, next to where it is answered.
      SectionRule {
        id: asksRule
        visible: page.view === "dialog" && page.asked !== null
        // How long it has waited, so a days-old question reads as one.
        text: "ASKS YOU" + ((page.detail?.askedAgo ?? "") !== "" ? " · " + page.detail.askedAgo.toUpperCase() : "")
        alert: true
      }
      Entry {
        id: askedEntry
        visible: page.view === "dialog" && page.asked !== null
        entry: page.asked
        entryKey: page.asked?.key ?? "asked"
        width: column.width
        lead: true
        linkAt: "asked"
        selected: page.keyboardFocused && page.activeItemKey === "asked"
        onSelectedChanged: if (selected) page.ensureVisible(askedEntry)
      }
      // The user's words that no session has read yet.
      Repeater {
        model: page.view === "dialog" ? page.waiting : []
        delegate: Entry {
          required property var modelData
          entry: modelData
          entryKey: modelData?.key ?? ""
          lead: true
          width: column.width
        }
      }
    }
  }

  // The bar, fixed at the sheet's bottom where every page has one (Jon, 2026-12-14): the floor's reply, in the user's
  // name, to whoever answerPlan names, and the desk's actions (DeskBar.qml). What the reply has to say is over it.
  // A sideways swipe on it, two fingers on a trackpad or one on a touch screen, goes between the two tabs: the bars
  // follow the fingers, and far or fast enough the other one stays (Jon, 2026-12-14).
  Item {
    id: dock
    objectName: "taskDetailDock"
    // A task that takes no reply (another program's file) keeps the desk's bar on both tabs.
    readonly property bool floor: page.view === "dialog" && page.editable
    readonly property bool shown: page.detail !== null
    readonly property real room: shown ? height + anchors.bottomMargin + 6 : 0
    visible: shown
    anchors { left: parent.left; right: parent.right; bottom: parent.bottom; leftMargin: 12; rightMargin: page.paired ? page.width - page.splitAt + 12 : Math.max(12, page.width - 928); bottomMargin: 9 }
    height: floor ? (dockNote.visible ? dockNote.height + 6 : 0) + reply.height : deskBar.height
    // The swipe between the tabs (BarSwipe.qml): how far the bars have moved with the fingers.
    readonly property real shift: barSwipe.shift
    readonly property real span: barSwipe.span
    Words {
      id: dockNote
      objectName: "taskDetailAnswerHint"
      visible: dock.floor && text !== ""
      anchors { left: parent.left; right: parent.right; bottom: bars.top; leftMargin: 8; rightMargin: 8; bottomMargin: 6 }
      readonly property string wrong: [page.sayNote, page.replyNote, page.replyOver].filter(t => t !== "").join("; ")
      wrapMode: Text.Wrap
      role: "meta"
      text: page.replyReading ? "reading…" : wrong !== "" ? wrong : page.toSession ? "" : page.answer.hint
      color: page.replyReading || wrong === "" ? Theme.muted : Theme.accent
    }
    Item {
      id: bars
      anchors { left: parent.left; right: parent.right; bottom: parent.bottom; leftMargin: -12; rightMargin: -12 }
      height: dock.floor ? reply.height : deskBar.height
      clip: dock.shift !== 0
      Composer {
        id: reply
        objectName: "taskDetailReply"
        visible: page.editable && (dock.floor || dock.shift > 0)
        enabled: dock.floor
        x: 12 + dock.shift - (dock.floor ? 0 : dock.span)
        width: dock.width
        anchors.bottom: parent.bottom
        // The To June bar, as a reply: Enter sends, Alt+Enter adds a line; + and Ctrl+V add files and screenshots.
        // To a clanker at work, "queue a reply": it reads it when it next stops, and a longer note wrapped and clipped in the
        // one-line bar (Jon, 2026-12-15).
        memo: true
        canAttach: page.attach !== null
        selected: page.keyboardFocused && page.activeItemKey === "reply"
        onSelectedChanged: if (selected && page.view === "dialog" && !page.restoringScroll) flick.contentY = Math.max(0, flick.contentHeight - flick.height)
        placeholder: (page.toSession ? (page.listener.working ? "queue a reply to " : "reply to ") + page.listener.who : page.resumes ? (page.asked !== null ? "answer " : "reply to ") + page.answer.who : "write a note") + (Theme.consoleStyle ? "" : "…")
        attachments: page.replyFiles
        unattach: index => { if (page.attach && page.detail) page.attach.remove(page.detail.key ?? "", index); }
        preview: mediaPreview
        paste: fallback => { if (page.attach && page.detail) page.attach.paste(page.detail.key ?? "", fallback); else fallback(); }
        pick: () => replyPicker.open()
        imageDirs: page.threads?.screenshotDirs ?? []
        recent: url => { if (page.attach && page.detail) page.attach.read(page.detail.key ?? "", page.pathsOf([url])); }
        ear: page.threads?.ear ?? null
        send: (text, followUp) => { page.sendReply(); return false; }
        history: Board.replyHistory(page.detail?.dialog ?? [], page.threadReply?.error === undefined ? page.threadReply : null)
        // What the session answered will likely hear next, while it rests (src/suggest.ts).
        suggestion: page.toSession && !page.listener.working ? (page.listener.suggestion ?? "") : ""
        suggestions: page.toSession && !page.listener.working ? (page.listener.suggestions ?? []) : []
        prompts: prompter
        onTextChanged: page.keepReply()
        escAction: () => page.restoreFocus()
        function focusField() { focusInput(); }
      }
      DeskBar {
        id: deskBar
        objectName: "taskDetailDeskBar"
        previousTitle: page.sheet?.previousTask?.taskTitle ?? page.sheet?.previousTask?.page?.detail?.title ?? ""
        nextTitle: page.sheet?.nextTask?.taskTitle ?? page.sheet?.nextTask?.page?.detail?.title ?? ""
        visible: (!dock.floor || dock.shift < 0) && !page.reading
        // On a task that takes no reply it is on both tabs, and stays put.
        x: 12 + (page.editable ? dock.shift + (dock.floor ? dock.span : 0) : 0)
        width: dock.width
        anchors.bottom: parent.bottom
        busy: page.busy
        done: page.closable && page.orgState !== "DONE" ? (page.hasNext ? "done & next" : "done & close") : ""
        allOpen: page.allOpen
        able: page.fieldStops.concat(page.sectionKeys.length > 0 ? ["sections"] : [], page.hasNext ? ["previous", "next"] : [])
        onTool: name => {
          // The ticket is over the other half.
          const at = page.outlineHalf ? page.beside : page;
          if (name === "done") at.doneAndNext();
          else if (name === "previous" || name === "next") page.flip(name === "next" ? 1 : -1);
          else if (name === "sections") page.openAll(!page.allOpen);
          else {
            // A field of the ticket: open there, or closed again.
            const was = name === "handTo" ? at.assignOpen : at.picking === name;
            at.scrollToBottom();
            at.picking = "";
            if (!was) at.openField(name);
          }
        }
      }
      // While the desk reads a document, its bar: back, and the document's own tools.
      DocBar {
        objectName: "taskDetailDocBar"
        visible: (!dock.floor || dock.shift < 0) && page.reading
        x: deskBar.x
        width: dock.width
        anchors.bottom: parent.bottom
        backTo: !page.reading ? "" : page.docs.length > 1 ? page.docName(page.docs[page.docs.length - 2]) : (page.detail?.title ?? "")
        allOpen: page.allOpen
        editorNote: page.docReply !== null && page.docReply.error === undefined && (page.docReply.edit ?? "") === "" ? "The Editor can't open it: it is on " + page.docReply.host : ""
        able: (page.sectionKeys.length > 0 ? ["sections"] : []).concat((page.docReply?.task ?? "") !== "" ? ["task"] : [], (page.docReply?.edit ?? "") !== "" ? ["editor"] : [], page.docs.length > 1 ? ["home"] : [])
        onBack: page.readBack()
        onTool: name => {
          if (name === "sections") page.openAll(!page.allOpen);
          else if (name === "task") page.open(page.docReply.task);
          else if (name === "editor") page.readInEditor();
          else page.readDone();
        }
      }
      BarSwipe {
        id: barSwipe
        objectName: "taskDetailBarSwipe"
        anchors.fill: parent
        span: width
        touch: !dock.floor || reply.text === ""
        can: way => !page.beside && way === (page.view === "dialog" ? 1 : -1)
        onStep: way => {
          const writing = reply.fieldFocused;
          page.stepView(way);
          if (writing) page.restoreFocus();
        }
      }
    }
  }

  // The way down while the view is scrolled from its top and has more below, as the phone shows it once its ticket
  // folds: a round arrow to the end. Z does the same from the keyboard.
  Rectangle {
    id: toEnd
    objectName: "taskDetailToEnd"
    // Until the very end.
    readonly property bool wanted: page.detail !== null && flick.contentY > 8 && flick.contentY < flick.contentHeight - flick.height - 1
    // Further up, over a link button under it (page.placeToEnd).
    property real clear: 0
    onWantedChanged: page.placeToEnd()
    visible: opacity > 0
    opacity: wanted ? 1 : 0
    Behavior on opacity { NumberAnimation { duration: Qt.styleHints.accessibility.motionPreference === 1 ? 0 : 140 } }
    anchors.right: flick.right; anchors.rightMargin: 14
    anchors.bottom: flick.bottom; anchors.bottomMargin: 12 + clear
    width: 40; height: 40
    radius: Theme.consoleStyle ? 4 : 20
    color: Theme.surface
    border.color: Theme.rule; border.width: 1
    Accessible.role: Accessible.Button
    Accessible.name: "To the end"
    Words { anchors.centerIn: parent; role: "meta"; text: "▼"; color: Theme.surfaceInk }
    MouseArea {
      anchors.fill: parent
      enabled: toEnd.wanted
      cursorShape: Qt.PointingHandCursor
      onClicked: { page.settleScroll(); flick.contentY = Math.max(0, flick.contentHeight - flick.height); }
    }
  }

  // Compact single-key sub-prompt bar for `s` state quick-pick, `A` assign picker, and handoff confirmation.
  Rectangle {
    id: keyPromptBar
    visible: page.statePick || page.assignPick || (page.handoff !== null && page.picking === "")
    anchors { left: parent.left; right: parent.right; bottom: parent.bottom; leftMargin: 12; rightMargin: 12; bottomMargin: dock.room + 8 }
    height: promptFlow.implicitHeight + 14
    radius: 6
    color: Theme.cardFill
    border.color: Theme.accent
    border.width: 1.5
    Flow {
      id: promptFlow
      anchors { left: parent.left; right: parent.right; verticalCenter: parent.verticalCenter; margins: 8 }
      spacing: 8
      Text {
        visible: page.statePick
        text: "STATE:"
        font.family: "monospace"; font.weight: Font.Bold; font.pixelSize: 11
        color: Theme.accent
      }
      Repeater {
        model: page.statePick ? page.stateOptions : []
        delegate: Text {
          required property var modelData
          text: "[" + modelData.key + "] " + (modelData.state !== "" ? modelData.state : "NOTE")
          font.family: "monospace"; font.weight: Font.Bold; font.pixelSize: 11
          color: Theme.cardInk
        }
      }
      Text {
        visible: page.assignPick
        text: "ASSIGN TO:"
        font.family: "monospace"; font.weight: Font.Bold; font.pixelSize: 11
        color: Theme.accent
      }
      Repeater {
        model: page.assignPick ? page.assignCandidates : []
        delegate: Text {
          required property var modelData
          required property int index
          text: (index < 9 ? "[" + (index + 1) + "] " : "") + modelData.name
          font.family: "monospace"; font.weight: Font.Bold; font.pixelSize: 11
          color: index === page.assignIndex ? Theme.accent : Theme.cardInk
        }
      }
      Text {
        visible: !page.statePick && !page.assignPick && page.handoff !== null
        text: "[RET] hand off · " + (!(page.handoff?.fixed ?? true) ? "[h/l] host · " : "") + "[w] start time · [Esc] cancel"
        font.family: "monospace"; font.weight: Font.Bold; font.pixelSize: 11
        color: Theme.cardInk
      }
    }
  }
  // The back link at the top of the page.
  // None in a sheet (backLabel ""), which closes the page itself.
  component BackLink: PressTab {
    visible: page.backLabel !== ""
    text: (Theme.consoleStyle ? "< " : "‹  ") + page.backLabel
    kind: "quiet"
    small: true
    onClicked: page.back()
  }

  // A link on the ticket's band, Emacs or Herdr, drawn as the tab bar draws them; the console names it.
  // Where the console's brackets would run over the folder tabs' edges, which say the same, they go.
  readonly property bool tightTabs: Theme.consoleStyle && tabRow.cell < 96
  component BandLink: Item {
    id: bandLink
    property string kind: "editor"
    property string name: ""
    property string link: ""
    // With nothing to open it stays in its place, faint (Jon, 2026-12-14), as on the phone.
    readonly property bool usable: link !== "" && link !== "null"
    opacity: usable ? 1 : 0.3
    width: Theme.consoleStyle ? label.implicitWidth + 6 : 26
    height: 26
    property bool hovered: false
    Rectangle { anchors.fill: parent; radius: 5; visible: bandLink.hovered; color: Qt.alpha(Theme.surfaceInk, 0.1) }
    StopMark { anchors.fill: parent; shown: page.keyboardFocused && page.activeItemKey === "band:" + bandLink.name }
    TabIcon { visible: !Theme.consoleStyle; anchors.centerIn: parent; width: 18; height: 18; kind: bandLink.kind; ink: Theme.surfaceInk; paper: Theme.surface }
    Words { id: label; visible: Theme.consoleStyle; anchors.centerIn: parent; role: "number"; text: page.tightTabs ? bandLink.name : "[" + bandLink.name + "]" }
  }

  // A Dialog entry: the user's as a blue note on the right, an agent's as a note clipped beside its clanker (LEAD, the
  // question the page leads with, edged in the accent), June's as a printed balloon, the dispatcher's as a caption.
  // Long entries are set in the reading face. Each folds to its first four lines; a click opens it (the lead starts open).
  component Entry: Item {
    id: e
    property var entry: ({ kind: "", who: "", at: "", text: "", blocks: [] })
    property string entryKey: ""
    property bool lead: false
    property bool selected: false
    // Its links' stops in the keyboard cursor: "link:" + LINKAT + ":" + each one's place (keys.mjs taskDetailItems).
    property string linkAt: ""
    readonly property var links: page.entryLinks(entry)
    readonly property bool open: page.entryOpen(entryKey !== "" ? entryKey : (entry?.key ?? ""), lead)
    function toggle() { page.toggleSingleEntry(entryKey !== "" ? entryKey : (entry?.key ?? ""), lead); }
    // Who signed it (heading.mjs participant): a roster clanker by name, a harness, or nobody in particular; and the
    // boards' handoff and resume notes, written in the user's name, read as the notices they are.
    readonly property var person: Heading.participant(entry, page.user, page.clankerCards)
    readonly property string kind: person.kind === "event" ? "dispatcher" : (entry?.kind ?? "")
    readonly property bool mine: kind === "user"
    readonly property bool narration: kind === "dispatcher"
    readonly property bool agentNote: kind === "agent" && !Theme.consoleStyle
    readonly property bool long: (entry?.text ?? "").length > 280
    readonly property string role: long || mine ? "body" : "lettering"
    // Whether the folded text ran past its lines, so there is more to open.
    readonly property bool more: foldedProbe.truncated
    readonly property color noteInk: mine && !Theme.neon && !Theme.consoleStyle ? Theme.noteInk : Theme.surfaceInk
    readonly property real cap: mine ? width * 0.86 : narration ? width : width - (agentNote ? 36 : 0)
    height: narration ? captionCol.implicitHeight : box.height + (agentNote ? 6 : 0) + 2

    readonly property string captionText: (Theme.consoleStyle ? "# " : (e.open ? "▾ " : "▸ ")) + (e.entry?.who ?? "").toLowerCase() + ((e.entry?.at ?? "") !== "" ? " · " + e.entry.at : "") + " — " + (e.open ? (e.entry?.text ?? "") : (e.entry?.text ?? "").replace(/\n+/g, " "))
    Words { id: captionProbe; visible: false; width: e.width; role: "meta"; wrapMode: Text.Wrap; maximumLineCount: 3; text: (Theme.consoleStyle ? "# " : "▸ ") + (e.entry?.who ?? "").toLowerCase() + ((e.entry?.at ?? "") !== "" ? " · " + e.entry.at : "") + " — " + (e.entry?.text ?? "").replace(/\n+/g, " ") }
    Column {
      id: captionCol
      visible: e.narration
      width: e.width
      spacing: 2
      Words {
        id: caption
        width: parent.width
        role: "meta"
        wrapMode: Text.Wrap
        maximumLineCount: e.open ? 2147483647 : 3
        elide: e.open ? Text.ElideNone : Text.ElideRight
        text: e.captionText
        color: Theme.muted
      }
      Words {
        visible: captionProbe.truncated
        anchors.right: parent.right
        role: "label"
        text: e.open ? (Theme.consoleStyle ? "[less]" : "less ▴") : (Theme.consoleStyle ? "[more]" : "more ▾")
        color: Theme.muted
      }
    }
    Rectangle {
      visible: e.narration && e.selected
      anchors.fill: captionCol
      anchors.margins: -3
      radius: 4
      color: Qt.alpha(Theme.accent, 0.14)
      border.color: Theme.accent
      border.width: 1
    }
    MouseArea {
      visible: e.narration && (captionProbe.truncated || e.open)
      anchors.fill: captionCol
      cursorShape: Qt.PointingHandCursor
      onClicked: e.toggle()
    }
    Clanker {
      visible: e.agentNote
      size: 28
      claws: false
      harness: Board.harnessOf(e.person.harness ?? "")
      anchors.bottom: box.bottom
    }
    Item {
      id: box
      visible: !e.narration
      x: e.mine ? e.width - width : e.agentNote ? 36 : 0
      y: e.agentNote ? 6 : 0
      width: Math.min(e.cap, Math.max(who.implicitWidth, folded.implicitWidth, fileButtons.implicitWidth, 60) + 24)
      height: inner.implicitHeight + 18
      Inked {
        anchors.fill: parent
        radius: e.kind === "june" ? 14 : 4
        edge: e.selected || (e.lead && !e.mine) ? Theme.accent : e.mine ? (Theme.neon ? Theme.consoleUser : Theme.consoleStyle ? Theme.edge : Theme.noteLine) : Theme.edge
        fill: e.mine && !Theme.neon && !Theme.consoleStyle ? Theme.noteFill : Theme.surface
        lift: e.selected || (e.lead && !e.mine) ? 3 : 2
        lineWidth: e.selected || (e.lead && !e.mine) ? 2.5 : 2
      }
      Rectangle {
        visible: e.selected
        anchors.fill: parent; anchors.margins: 2
        radius: e.kind === "june" ? 12 : 3
        color: Qt.alpha(Theme.accent, 0.08)
      }
      // Under the words, so a click on a link (Text takes only those) opens it and any other click opens or folds the entry.
      MouseArea {
        anchors.fill: parent
        enabled: e.more
        cursorShape: Qt.PointingHandCursor
        onClicked: e.toggle()
      }
      Column {
        id: inner
        x: 12; y: 9
        width: box.width - 24
        spacing: 2
        Words { id: who; role: "label"; font.letterSpacing: Theme.type.number.spacing; text: (e.entry?.who ?? "").toLowerCase() + ((e.entry?.at ?? "") !== "" ? " · " + e.entry.at : "") + (Theme.consoleStyle ? ":" : ""); color: e.mine && !Theme.neon && !Theme.consoleStyle ? Theme.noteInk : Theme.surfaceMuted }
        // Folded: one run of text, its points marked inline, its links (an Attached file) clickable as when open.
        Words {
          id: folded
          visible: !e.open
          width: Math.min(implicitWidth, e.cap - 24)
          role: e.role
          wrapMode: Text.Wrap
          maximumLineCount: 4
          elide: Text.ElideRight
          textFormat: Text.StyledText
          text: page.entryHtml((e.entry?.blocks ?? []).length > 0 ? e.entry.blocks.map(b => b.kind === "item" ? b.mark + " " + b.text : b.text).join("  ") : (e.entry?.text ?? ""))
          color: e.noteInk
          linkColor: Theme.tone("WORK")
          onLinkActivated: link => page.follow(link)
          HoverHandler { enabled: folded.hoveredLink !== ""; cursorShape: Qt.PointingHandCursor }
        }
        // The same text, always measured folded, so "more" and "less" show only where there is more.
        Words { id: foldedProbe; visible: false; width: e.cap - 24; role: e.role; wrapMode: Text.Wrap; maximumLineCount: 4; textFormat: Text.StyledText; text: folded.text }
        Repeater {
          model: e.open ? ((e.entry?.blocks ?? []).length > 0 ? e.entry.blocks : [{ kind: "para", mark: "", text: e.entry?.text ?? "" }]) : []
          delegate: Item {
            required property var modelData
            width: inner.width
            height: words.implicitHeight + 3
            Words { visible: modelData.kind === "item"; role: e.role; font.weight: Font.Bold; text: modelData.mark; color: e.noteInk }
            Words {
              id: words; x: modelData.kind === "item" ? 20 : 0; width: parent.width - x; role: e.role; wrapMode: Text.Wrap; textFormat: Text.StyledText; text: page.entryHtml(modelData.text); color: e.noteInk; linkColor: Theme.tone("WORK"); onLinkActivated: link => page.follow(link)
              HoverHandler { enabled: words.hoveredLink !== ""; cursorShape: Qt.PointingHandCursor }
            }
          }
        }
        // Its files and sessions, one button each, opened by a click or by Return with the keyboard cursor on it (j
        // and k step onto them after the entry), whether the entry is folded or open.
        Column {
          id: fileButtons
          visible: e.links.length > 0
          topPadding: 4
          spacing: 4
          Repeater {
            model: e.links
            delegate: Item {
              id: fileButton
              required property var modelData
              required property int index
              readonly property bool selected: page.keyboardFocused && page.activeItemKey === "link:" + e.linkAt + ":" + index
              // As the entries: only the cursor moving brings it into view, never a rebuild under it.
              property bool laidOut: false
              Component.onCompleted: { page.addLinkButton(fileButton); Qt.callLater(() => { fileButton.laidOut = true; }); }
              Component.onDestruction: page.dropLinkButton(fileButton)
              onSelectedChanged: if (selected && laidOut) page.ensureVisible(fileButton)
              width: Math.min(e.cap - 24, fileWords.implicitWidth + 20)
              implicitWidth: fileWords.implicitWidth + 20
              height: fileWords.implicitHeight + 10
              Accessible.role: Accessible.Button
              Accessible.name: "Open " + modelData.text
              Inked {
                anchors.fill: parent
                radius: 4
                edge: fileButton.selected ? Theme.accent : Theme.edge
                filled: fileButton.selected
                fill: Qt.alpha(Theme.accent, 0.12)
                lift: 0
                lineWidth: fileButton.selected ? 2.5 : 1.25
              }
              Words {
                id: fileWords
                x: 10; y: 5
                width: parent.width - 20
                role: "meta"
                elide: Text.ElideMiddle
                text: (modelData.target.startsWith("herdr:") ? (Theme.consoleStyle ? "> " : "▸ ") : (Theme.consoleStyle ? "# " : "▤ ")) + modelData.text
                color: e.noteInk
              }
              MouseArea {
                anchors.fill: parent
                cursorShape: Qt.PointingHandCursor
                onClicked: page.follow(fileButton.modelData.target)
              }
            }
          }
        }
        Words {
          visible: e.more
          anchors.right: parent.right
          role: "label"
          text: e.open ? (Theme.consoleStyle ? "[less]" : "less ▴") : (Theme.consoleStyle ? "[more]" : "more ▾")
          color: e.lead && !e.mine ? Theme.accent : Theme.surfaceMuted
        }
      }
      // A paper clip over an agent's note.
      Canvas {
        visible: e.agentNote
        anchors.right: parent.right; anchors.rightMargin: 20
        y: -8
        width: 11; height: 26
        onPaint: {
          const ctx = getContext("2d");
          ctx.reset();
          ctx.strokeStyle = Theme.neon ? Theme.surfaceMuted : "#8b8892";
          ctx.lineWidth = 1.6;
          const rr = (x, y, w, h) => { const r = w / 2; ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); ctx.stroke(); };
          rr(1, 1, width - 2, height - 2);
          rr(3.5, 6, width - 7, height - 11);
        }
      }
    }
  }

  // A task's media over the whole window (MediaThumbs, follow): a picture or a PDF's pages here, a video or a
  // recording handed to the browser.
  Preview {
    id: mediaPreview
    objectName: "taskMediaPreview"
    parent: page.Window.contentItem ?? page
    anchors.fill: parent
    z: 1000
    linked: page.threads?.linked !== false
    onExternal: url => { mediaPreview.close(); Qt.openUrlExternally(url); }
  }
}
