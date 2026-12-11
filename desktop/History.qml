// A window's back and forward (history.mjs): it records PLACE, the window's own binding of what it shows, whenever that
// changes, once per event so a step that changes several parts is one place; back and forward hand the window a place
// to go to (restore). See "Back and forward" in docs/interfaces.org.
import QtQuick
import "history.mjs" as Hist

QtObject {
  id: nav

  property var place: null
  // The window's layout (wide or narrow): its boards are other instances there, so a change is the same place settling.
  property string layout: ""
  signal restore(var place)

  property var history: Hist.start()
  readonly property bool canBack: Hist.canBack(history)
  readonly property bool canForward: Hist.canForward(history)
  // The arrows' menus (NavBar): each place that way, the nearest last.
  readonly property var backMenu: Hist.menu(history, -1)
  readonly property var forwardMenu: Hist.menu(history, 1)
  // The place a step went to, while the window gets there (June's day comes from the daemon): what it shows meanwhile
  // settles into that entry rather than adding places.
  property var pending: null
  property bool relayout: false

  onPlaceChanged: Qt.callLater(nav.take)
  onLayoutChanged: { relayout = true; relayoutTimer.restart(); }
  function take() {
    if (!place) return;
    if (pending !== null || relayout) {
      history = Hist.settle(history, place);
      // Only June's day comes later; anything else the window could not show (a task gone) it will not show later.
      if (pending !== null && (pending.day ?? "") === (place.day ?? "")) pending = null;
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
  }
  property Timer pendingTimer: Timer { interval: 1500; onTriggered: nav.pending = null }
  property Timer relayoutTimer: Timer { interval: 300; onTriggered: nav.relayout = false }
}
