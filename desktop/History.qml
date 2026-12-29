// A window's back and forward (history.mjs): it records PLACE, the window's own binding of what it shows, whenever that
// changes, once per event so a step that changes several parts is one place; back and forward hand the window a place
// to go to (restore). What the user did to a task is kept with the step it took (did), and a step over it says to put
// it back or make it again (revert). See "Back and forward" in docs/interfaces.org.
import QtQuick
import "history.mjs" as Hist

QtObject {
  id: nav

  property var place: null
  // The window's layout (wide or narrow): its boards are other instances there, so a change is the same place settling.
  property string layout: ""
  signal restore(var place)
  signal revert(var acts, bool again)
  // The shell, which says when a change was refused (actsLost) or its task goes by another key (taskMoved).
  property var changes: null
  property Connections shellWatch: Connections {
    target: nav.changes
    function onActsLost(ids) { nav.doing = nav.doing.filter(a => ids.indexOf(a.id) < 0); nav.history = Hist.forget(nav.history, ids); }
    function onTaskMoved(from, to) { nav.history = Hist.moved(nav.history, from, to); }
  }

  property var history: Hist.start()
  readonly property bool canBack: Hist.canBack(history)
  readonly property bool canForward: Hist.canForward(history)
  // The arrows' menus (NavBar): each place that way, the nearest last.
  readonly property var backMenu: Hist.menu(history, -1)
  readonly property var forwardMenu: Hist.menu(history, 1)
  // What a step that way undoes or makes again, for the arrows' words; "" for nothing.
  readonly property string backNote: Hist.crossing(history, -1)
  readonly property string forwardNote: Hist.crossing(history, 1)
  // Changes made since the place was last taken, in order.
  property var doing: []
  // The place a step went to, while the window gets there (June's day comes from the daemon): what it shows meanwhile
  // settles into that entry rather than adding places.
  property var pending: null
  property bool relayout: false

  onPlaceChanged: Qt.callLater(nav.take)
  onLayoutChanged: { relayout = true; relayoutTimer.restart(); }
  // The user changed a task (shell.qml editTask's ACT, or null): the step it took is recorded once the event is over, so
  // done & next, which also moves on, is one.
  function did(act) {
    if (!act) return;
    if (act.undone !== undefined) { history = Hist.undone(history, act.undone); return; }
    doing = doing.concat([act]);
    Qt.callLater(nav.take);
  }
  // A pointer crossing can change the current sheet as well as the column.
  function followFocus(before) {
    const here = history.entries[history.at];
    if (here && Hist.same(here, before ?? Object.assign({}, place, { focus: here.focus }))) history = Hist.settle(history, place);
  }
  function take() {
    if (!place) return;
    if (doing.length > 0) {
      const acts = doing;
      doing = []; pending = null;
      for (const act of acts) history = Hist.did(history, place, act);
      return;
    }
    if (pending !== null || relayout) {
      history = Hist.settle(history, place);
      // Only June's day, and her tape's place in it, come later; anything else the window could not show (a task gone) it will not show later.
      if (pending !== null && (pending.day ?? "") === (place.day ?? "") && (pending.talk ?? "") === (place.talk ?? "")) pending = null;
      return;
    }
    history = Hist.record(history, place);
  }
  function back() { go(Hist.back(history)); }
  function forward() { go(Hist.forward(history)); }
  function jump(index) { go(Hist.jump(history, index)); }
  function go(step) {
    if (!step) return;
    history = step.history;
    pending = step.place;
    pendingTimer.restart();
    restore(step.place);
    // Once the place is back, so the task is in view as it changes.
    if (step.undo.length > 0) revert(step.undo, false);
    if (step.redo.length > 0) revert(step.redo, true);
  }
  property Timer pendingTimer: Timer { interval: 1500; onTriggered: nav.pending = null }
  property Timer relayoutTimer: Timer { interval: 300; onTriggered: nav.relayout = false }
}
