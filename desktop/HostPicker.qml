// Which host to start WHAT on ("claude · jon"), the first step after an account is picked on the floor's clankers lens
// (Jon, 2026-12-19); StartPicker then asks where. A host that does not answer is listed but cannot be picked.
import QtQuick
import QtQuick.Controls
import "keys.mjs" as KeyNav

Item {
  id: picker
  property string what: ""
  // board.mjs crewView hosts: { host, ok, state, sessions }.
  property var hosts: []
  property bool keyboardFocused: false
  property int cursorIndex: 0
  signal picked(string host)
  signal back()

  onVisibleChanged: if (visible) cursorIndex = Math.max(0, hosts.findIndex(h => h.ok))
  function pick(h) { if (h && h.ok) picker.picked(h.host); }
  function ensureVisible(item) {
    if (!item) return;
    const top = item.mapToItem(column, 0, 0).y;
    const bottom = top + item.height;
    const maxY = Math.max(0, flick.contentHeight - flick.height);
    if (top < flick.contentY + 20) flick.contentY = Math.max(0, top - 20);
    else if (bottom > flick.contentY + flick.height - 20) flick.contentY = Math.min(maxY, bottom - flick.height + 20);
  }
  function handleKey(ev) {
    if (!ev || ev.ctrl || ev.alt) return false;
    const k = ev.key || "";
    const t = ev.text || "";
    if (k === "Tab" || k === "Space" || t === " " || t === "?") return false;
    if (k === "Escape" || k === "Backspace" || t === "q") { picker.back(); return true; }
    if (t === "j" || k === "Down") { cursorIndex = KeyNav.stepCursor(hosts.length, cursorIndex, 1); return true; }
    if (t === "k" || k === "Up") { cursorIndex = KeyNav.stepCursor(hosts.length, cursorIndex, -1); return true; }
    if (t === "Z" || (ev.shift && k === "Z")) { cursorIndex = cursorIndex >= hosts.length - 1 ? 0 : hosts.length - 1; return true; }
    if (k === "Return" || k === "Enter") { picker.pick(hosts[cursorIndex]); return true; }
    return false;
  }

  Flickable {
    id: flick
    anchors.fill: parent
    contentHeight: column.implicitHeight + 16
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    Glide { view: flick }
    ScrollBar.vertical: ScrubBar {}

    Column {
      id: column
      width: parent.width - 4
      spacing: 10

      PressTab { text: (Theme.consoleStyle ? "< " : "‹  ") + "back"; kind: "quiet"; small: true; onClicked: picker.back() }
      Words { width: parent.width; role: "title"; wrapMode: Text.Wrap; text: "start " + picker.what; color: Theme.pageInk }
      SectionRule { text: "ON" }
      Words { visible: picker.hosts.length === 0; role: "lettering"; text: "No hosts reported yet."; color: Theme.muted }
      Pad {
        visible: picker.hosts.length > 0
        Repeater {
          model: picker.hosts
          delegate: PadRow {
            id: hostRow
            required property var modelData
            required property int index
            first: index === 0
            selected: picker.keyboardFocused && picker.cursorIndex === index
            onSelectedChanged: if (selected) picker.ensureVisible(hostRow)
            opens: modelData.ok
            opacity: modelData.ok ? 1 : 0.5
            title: modelData.host
            meta: modelData.state + (modelData.ok ? " · " + modelData.sessions : "")
            onClicked: picker.pick(modelData)
          }
        }
      }
    }
  }
}
