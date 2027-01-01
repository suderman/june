// A task on the open page (TaskWorkspace.qml): its page, wired to the shell, or the outline half beside its session.
import QtQuick
import "board.mjs" as Board

TaskDetail {
  id: taskPage
  // The card it is in, and the workspace.
  property var work: null
  backLabel: ""
  // Opened from the desk, a task shows its outline first, and from elsewhere its session.
  home: sheet.source === "desk" ? "task" : "dialog"
  keyboardFocused: sheet.keysHere && sheet.keyed === taskPage
  splitAt: sheet.paired ? sheet.split : 0
  threads: work.shell
  attach: outlineHalf ? null : threads.replyAttach
  keeper: outlineHalf ? null : threads.replyDrafts ?? null
  // Off the screen, what it shows stays as it was.
  readonly property bool sheetLive: work.active && sheet.visible
  property var lastDispatch: null
  property var lastRoster: []
  property var lastDetail: null
  dispatch: sheetLive ? (threads.agentsBoard?.dispatch ?? null) : lastDispatch
  roster: sheetLive ? (threads.clankerCards ?? threads.agentsView?.roster ?? []) : lastRoster
  user: threads.agentsBoard?.user ?? ""
  today: threads.agendaBoard?.today ?? ""
  detail: sheetLive ? Board.taskPage(work.tasks, sheet.key, threads.pendingEdits, user, today, Date.now(), threads.agentsBoard?.workers ?? []) : lastDetail
  onDispatchChanged: if (sheetLive) lastDispatch = taskPage.dispatch
  onRosterChanged: if (sheetLive) lastRoster = taskPage.roster
  onDetailChanged: if (sheetLive) lastDetail = taskPage.detail
  Component.onCompleted: if (sheetLive) { lastDispatch = taskPage.dispatch; lastRoster = taskPage.roster; lastDetail = taskPage.detail; }
  // The document the outline reads outlives the half, for when the window is too narrow for two.
  onTrailChanged: if (outlineHalf) sheet.savedTrail = trail
  onFixedViewChanged: if (fixedView === "") { trail = sheet.savedTrail; view = sheet.half; }
  heading: threads.headings[taskPage.detail?.key ?? sheet.key] ?? null
  readonly property bool noticed: work.notice.key === sheet.key || work.notice.key === taskPage.detail?.key
  undo: noticed ? work.notice.undo ?? null : null
  notice: noticed ? work.notice.text ?? "" : ""
  hasNext: sheet.nextTask !== null
  onFlip: delta => sheet.flip(delta)
  // The next review or question in needs you.
  onNextNeed: {
    const next = Board.nextNeed(threads.agentsView, taskPage.detail?.key ?? sheet.key);
    if (next !== "") work.open(next, sheet.source);
  }
  onBack: sheet.dismissed()
  onOpen: link => threads.openLink(link, true, sheet.source === "floor" || sheet.source === "desk" ? sheet.source : "chat")
  onCopyText: text => work.copyText(text)
  onRestoreFocus: sheet.focusKeys()
  onEdit: change => work.edited(threads.editTask(taskPage.detail?.key ?? sheet.key, change))
  onEditTask: (key, change) => work.edited(threads.editTask(key, change))
  onWantHeading: key => threads.fetchHeading(key)
}
