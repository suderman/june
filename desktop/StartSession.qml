// + on the terminal page's list (TerminalList.qml): a session started as from the floor, from a clanker or from an
// account on a host (HostPicker.qml), in the folder picked (StartPicker.qml). Its terminal then shows. A clanker at
// work opens where it is.
import QtQuick
import QtQuick.Controls
import "keys.mjs" as KeyNav

Item {
  id: starter
  property var shell: null
  property bool open: false
  signal done()
  readonly property var view: shell?.agentsView ?? null
  readonly property var clankers: view?.crew?.clankers ?? []
  // A harness that spends another's accounts (board.mjs crewView repeats) is that one's row again: left out.
  readonly property var rows: (view?.crew?.accounts ?? []).filter(r => !r.repeats)
  readonly property var accounts: [].concat(...rows.map(r => r.accounts.map(a => ({ harness: r.harness, account: a.account, label: a.label }))))
  // What was picked: a clanker's card, or an account and then its host.
  property var card: null
  property var account: null
  property string host: ""
  readonly property string what: card ? card.name + " on " + card.host : account ? account.harness + (account.label && account.label !== account.harness ? " · " + account.label : "") + (host ? " on " + host : "") : ""
  property int cursorIndex: 0
  property bool asked: false
  readonly property var notice: shell?.startNotice ?? ({ text: "", busy: false })
  onNoticeChanged: if (asked && !notice.busy && (notice.text ?? "") === "") done()
  onOpenChanged: { if (!open) return; card = null; account = null; host = ""; cursorIndex = 0; asked = false; keys.forceActiveFocus(); }
  function back() { asked = false; if (host !== "") host = ""; else if (card || account) { card = null; account = null; } else done(); }
  function pickClanker(c) {
    const found = (view?.roster ?? []).find(r => r.slug === c?.slug), at = found?.terminal ?? "";
    if (!found) return;
    if (at.includes("/")) { done(); shell.visitSession(at.split("/")[0], at.split("/")[1], "", true); }
    else if ((found.problems ?? []).length) shell.say(found.problems[0]);
    else { asked = false; card = found; }
  }
  function pickAccount(a) { asked = false; host = ""; account = a; }
  function start(dir) {
    asked = true;
    shell.startAgent(card ? { clanker: card.slug, dir: dir } : { host: host, harness: account.harness, account: account.account, dir: dir });
  }
  function handleKey(ev) {
    const shown = where.visible ? where : on.visible ? on : null;
    if (shown) return shown.handleKey(ev);
    if (ev.ctrl || ev.alt) return false;
    const k = ev.key || "", t = ev.text || "", count = clankers.length + accounts.length;
    if (k === "Escape" || k === "Backspace" || t === "q") done();
    else if (t === "j" || t === "l" || k === "Down" || k === "Right") cursorIndex = KeyNav.stepCursor(count, cursorIndex, 1);
    else if (t === "k" || t === "h" || k === "Up" || k === "Left") cursorIndex = KeyNav.stepCursor(count, cursorIndex, -1);
    else if (k === "Return" && cursorIndex < clankers.length) pickClanker(clankers[cursorIndex]);
    else if (k === "Return") { if (accounts[cursorIndex - clankers.length]) pickAccount(accounts[cursorIndex - clankers.length]); }
    else return false;
    return true;
  }
  Item { id: keys; Keys.onPressed: event => { if (starter.handleKey(starter.shell.keyEv(event))) event.accepted = true; } }

  Sheet {
    anchors.fill: parent
    open: starter.open
    onDismissed: starter.done()
    Flickable {
      id: flick
      objectName: "startWho"
      anchors.fill: parent
      visible: !starter.card && !starter.account
      contentHeight: column.implicitHeight + 16
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      ScrollBar.vertical: ScrubBar {}
      Column {
        id: column
        width: parent.width - 4
        spacing: 10
        Words { role: "title"; text: "start a session"; color: Theme.pageInk }
        SectionRule { visible: starter.clankers.length > 0; text: "WITH A CLANKER" }
        Grid {
          id: grid
          visible: starter.clankers.length > 0
          width: parent.width
          columns: width >= 520 ? 6 : 4
          spacing: 6
          readonly property real cell: (width - spacing * (columns - 1)) / columns
          Repeater {
            model: starter.clankers
            delegate: ClankerTile {
              required property var modelData
              required property int index
              objectName: "startClanker"
              width: grid.cell
              clanker: modelData
              cloneable: false
              picked: keys.activeFocus && starter.cursorIndex === index
              onClicked: starter.pickClanker(modelData)
            }
          }
        }
        SectionRule { visible: starter.rows.length > 0; text: "OR ON AN ACCOUNT · WEEKLY QUOTA LEFT" }
        Item {
          visible: starter.rows.length > 0
          width: column.width
          height: bars.implicitHeight + 24
          Inked { anchors.fill: parent; lift: 2; lineWidth: 1.5 }
          Column {
            id: bars
            x: 12; y: 12
            width: parent.width - 24
            spacing: 10
            Repeater {
              model: starter.rows
              delegate: Column {
                id: harnessRow
                required property var modelData
                width: parent.width
                spacing: 5
                Words { role: "number"; font.bold: true; text: harnessRow.modelData.harness; color: Theme.harnessTone(harnessRow.modelData.clanker) }
                AccountBars {
                  objectName: "startAccounts"
                  width: parent.width
                  accounts: harnessRow.modelData.accounts; pickable: true
                  onPicked: a => starter.pickAccount({ harness: harnessRow.modelData.harness, account: a.account, label: a.label })
                }
              }
            }
          }
        }
        Words {
          readonly property var at: starter.accounts[starter.cursorIndex - starter.clankers.length] ?? null
          visible: keys.activeFocus && at !== null
          role: "meta"; color: Theme.accent
          text: at ? "Return: " + at.harness + " · " + at.label : ""
        }
        Words { visible: starter.clankers.length + starter.rows.length === 0; width: parent.width; wrapMode: Text.Wrap; role: "lettering"; text: "The floor has not said who can work yet."; color: Theme.muted }
      }
    }
    HostPicker {
      id: on
      objectName: "startOn"
      anchors.fill: parent
      visible: starter.account !== null && starter.host === ""
      keyboardFocused: keys.activeFocus && visible
      what: starter.what
      hosts: starter.view?.crew?.hosts ?? []
      onBack: starter.back()
      onPicked: host => starter.host = host
    }
    StartPicker {
      id: where
      objectName: "startWhere"
      anchors.fill: parent
      visible: starter.card !== null || starter.host !== ""
      keyboardFocused: keys.activeFocus && visible
      what: starter.what
      places: starter.view?.places ?? []
      notice: starter.notice
      onBack: starter.back()
      onPicked: dir => starter.start(dir)
      onRestoreFocus: keys.forceActiveFocus()
    }
  }
}
