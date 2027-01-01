// A board's rows and cards travel to their new places when the board changes, where they used to be there in one frame. An
// item under COLUMN takes part by declaring `settleKey`; its place is kept relative to the nearest item around it that has
// one, so a pad carries its rows. A new one lies under the others, which slide off it; with `settleLands` it also comes up
// to size with a small overshoot. It never fades: ink, not glow. `settleState` with
// `turnKey(from)` presses its state's key when the state changed. PAGE names what is listed: another page, a first
// filling, a board out of sight and reduced motion all snap.
import QtQuick

QtObject {
  id: settle
  required property Item column
  // How far something may be seen to travel: the height of the view.
  required property real reach
  property string page: ""
  property bool active: true
  property var was: ({})
  property string wasPage: ""
  property bool known: false
  readonly property bool moves: active && Qt.styleHints.accessibility.motionPreference !== 1

  // ITEM is new here.
  signal landed(var item)
  function changed() { Qt.callLater(settle.run); }
  // Places are only known once the positioners have run, which they otherwise do just before the frame is drawn.
  function lay(item) { for (const c of item.children) if (c.visible) lay(c); if (item.forceLayout) item.forceLayout(); }
  function gather(item, above, prefix, out) {
    for (const c of item.children) {
      if (!c.visible) continue;
      const key = c.settleKey ?? "";
      if (key === "") { gather(c, above, prefix, out); continue; }
      const id = prefix + key;
      out.push({ id: id, item: c, y: c.mapToItem(above, 0, 0).y - (c.settling?.y ?? 0), state: c.settleState ?? "" });
      if (c.settleHolds) gather(c, c, id + "/", out);
    }
  }
  function run() {
    if (!column) return;
    lay(column);
    const all = [], now = {};
    gather(column, column, "", all);
    for (const a of all) now[a.id] = { y: a.y, state: a.state };
    const same = known && moves && page === wasPage;
    const fresh = all.filter(a => !was[a.id] && a.item.settleLands).length;
    if (same) for (const a of all) {
      const old = was[a.id];
      if (!old) { go(a.item, 0, fresh <= 3 && a.item.settleLands === true); if (fresh <= 3) landed(a.item); continue; }
      const from = old.y - a.y + (a.item.settling?.y ?? 0);
      if (Math.abs(from) >= 1 && Math.abs(from) <= reach) go(a.item, from, false);
      if (old.state !== a.state && a.item.turnKey) a.item.turnKey(old.state);
    }
    was = now; wasPage = page; known = all.length > 0;
  }
  function go(item, from, lands) {
    let t = item.settling;
    if (!t) { t = travel.createObject(item); item.settling = t; item.transform = [t]; }
    t.start(item, from, lands);
  }
  readonly property Component travel: Component {
    Translate {
      id: t
      property Item item: null
      function start(it, from, lands) {
        item = it; move.stop(); up.stop(); y = from; it.scale = 1;
        it.z = from === 0 ? -1 : 0;
        if (lands) up.restart();
        move.restart();
      }
      readonly property NumberAnimation move: NumberAnimation { target: t; property: "y"; to: 0; duration: 220; easing.type: Easing.OutCubic; onFinished: if (t.item) t.item.z = 0 }
      readonly property NumberAnimation up: NumberAnimation { target: t.item; property: "scale"; from: 0.94; to: 1; duration: 260; easing.type: Easing.OutBack }
    }
  }
}
