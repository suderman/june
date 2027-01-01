// The terminal page's list: every session, by what it needs, then June's Emacs with its hosts and buffers. One list
// for both of that page's surfaces (TerminalOverlay.qml), laid in whichever is on show, so it keeps its place from one
// to the other. Beside the terminal where there is room, until ≡ folds it away, and over it where there is not.
import QtQuick
import QtQuick.Controls
import QtQuick.Shapes
import "terminal.mjs" as Terms

Item {
  id: side
  property var shell: null
  property var terminals: null
  property var emacs: null
  readonly property bool emacsOn: shell?.windowEditorOpen ?? false
  readonly property var page: emacsOn ? emacs : terminals
  readonly property alias panel: panel
  readonly property bool finding: finder.focused
  parent: page?.sideRoom ?? null
  anchors.fill: parent

  readonly property bool narrow: width < 860
  property bool folded: false
  property bool drawer: false
  readonly property bool up: narrow ? drawer : !folded
  // How far out it is: it slides, and the terminal beside it follows its edge.
  property real slide: up ? 1 : 0
  Behavior on slide { enabled: side.onShow && Qt.styleHints.accessibility.motionPreference !== 1; NumberAnimation { duration: 190; easing.type: Easing.OutCubic } }
  readonly property bool sliding: slide > 0 && slide < 1
  readonly property real taken: narrow ? 0 : Math.round(panel.width * slide)
  function flip() {
    if (narrow) drawer = !drawer; else folded = !folded;
    if (!up) page.focusScreen(); else if (narrow) finder.focusField();
  }
  function startFind() { if (narrow) drawer = true; else folded = false; finder.focusField(); }
  readonly property bool onShow: page?.open ?? false
  onOnShowChanged: if (!onShow) { drawer = false; finder.text = ""; allResting = false; allBuffers = false; }

  readonly property color ink: "#E4E8F2"
  readonly property color faint: "#8A93A5"
  readonly property color mark: "#F9E2AF"
  readonly property var agents: terminals?.agents ?? []
  readonly property var groups: Terms.terminalGroups(Terms.matching(agents, finder.text))
  readonly property var tally: Terms.terminalGroups(agents)
  readonly property bool hasEmacs: shell?.editorReady() ?? false
  readonly property var hosts: shell?.editorHosts ?? []
  readonly property string host: shell?.editorAsk?.host || shell?.editorHost || (hosts[0] ?? "")
  // Dozens of sessions rest, the last used first, and Emacs keeps many buffers, the last opened first: the first few, until "more" is pressed
  // or something is looked for.
  property bool allResting: false
  property bool allBuffers: false
  readonly property bool seeking: finder.text.trim() !== ""
  function few(group) {
    if (group.mood !== "rest" || allResting || seeking) return group.agents;
    return group.agents.filter((a, i) => i < 6 || Terms.isTarget(a, terminals?.target));
  }
  readonly property var found: Terms.matchingBuffers(shell?.editorBuffers, finder.text)
  readonly property var buffers: allBuffers || seeking ? found : Terms.fewBuffers(found, 8)
  // How each clanker stood, as their rows are made anew.
  readonly property var crew: ({})
  property real now: Date.now()
  Timer { interval: 20000; repeat: true; triggeredOnStart: true; running: side.onShow && side.up; onTriggered: side.now = Date.now() }

  function done() { drawer = false; finder.text = ""; }
  function pickAgent(a) {
    if (!a) return;
    done();
    terminals.choose(a);
    if (emacsOn) shell.openTerminal(true);
  }
  function pickBuffer(b) {
    if (!b) return;
    done();
    shell.showBuffer(b.current ? "" : b.name);
    emacs.focusScreen();
  }
  function pickHost(h) {
    done();
    if (h === host) shell.showBuffer(""); else shell.switchEditorHost(h, true);
    emacs.focusScreen();
  }

  Rectangle {
    visible: side.narrow && side.slide > 0
    anchors.fill: parent
    color: Qt.rgba(0, 0, 0, 0.45 * side.slide)
    MouseArea { anchors.fill: parent; enabled: side.drawer; onClicked: { side.drawer = false; side.page.focusScreen(); } onWheel: event => event.accepted = true }
  }
  Rectangle {
    id: panel
    objectName: "terminalList"
    visible: side.slide > 0
    x: Math.round(-width * (1 - side.slide))
    width: side.narrow ? Math.min(320, side.width - 48) : 320
    height: parent.height
    color: "#1B1E2B"
    MouseArea { anchors.fill: parent; acceptedButtons: Qt.AllButtons; onWheel: event => event.accepted = true }
    Rectangle { anchors.right: parent.right; width: 1; height: parent.height; color: Qt.rgba(1, 1, 1, 0.12) }
    Words { id: heading; x: 20; y: 12; role: "masthead"; text: "terminal"; color: side.ink }
    Words {
      id: tallyLine
      objectName: "terminalTally"
      x: 20
      anchors.top: heading.bottom
      role: "meta"
      color: side.faint
      text: Terms.terminalTally(side.tally)
    }
    Flickable {
      id: scroll
      objectName: "terminalRows"
      anchors { top: tallyLine.bottom; topMargin: 6; left: parent.left; right: parent.right; bottom: finder.top; bottomMargin: 8; leftMargin: 12; rightMargin: 12 }
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      contentHeight: rows.height
      ScrollBar.vertical: ScrubBar {}
      Column {
        id: rows
        width: scroll.width
        // By count, not by the lists themselves, which are new with every board: a row stays while what it says changes.
        Repeater {
          model: side.groups.length
          Column {
            id: group
            required property int index
            readonly property var entry: side.groups[index] ?? null
            readonly property var few: entry ? side.few(entry) : []
            width: rows.width
            Header { text: group.entry?.title ?? ""; count: group.entry?.agents.length ?? 0 }
            Repeater {
              model: group.few.length
              ListRow {
                id: session
                required property int index
                readonly property var agent: group.few[index] ?? null
                objectName: "terminalRow"
                name: agent?.name ?? ""
                detail: agent?.taskTitle || agent?.title || agent?.folder || "no task"
                chosen: !side.emacsOn && agent !== null && Terms.isTarget(agent, side.terminals?.target)
                note: agent?.mark ? (agent.mark === "?" ? "asks" : "stuck") : Terms.ago(agent?.changedAt ?? 0, side.now)
                loud: Boolean(agent?.mark)
                onPicked: side.pickAgent(agent)
                Clanker {
                  visible: !Theme.consoleStyle
                  x: 8; y: 11
                  size: 26; claws: false
                  chosen: session.chosen
                  memory: side.crew
                  slot: session.agent ? session.agent.host + "|" + session.agent.terminal : ""
                  harness: session.agent?.harness ?? "other"
                  mood: session.agent?.mood ?? "rest"
                  mark: session.agent?.mark ?? ""
                  markColor: session.agent?.mark === "?" ? side.mark : "#F38BA8"
                }
                // The console has no art: its glyph, in the terminal's own colours.
                Text {
                  visible: Theme.consoleStyle
                  x: 8; y: 17
                  text: session.agent?.mood === "rest" ? "(-)" : session.agent?.mood === "alert" ? "(" + (session.agent.mark || "!") + ")" : "(o)"
                  font.family: "monospace"; font.pixelSize: 12; font.bold: true
                  color: session.agent?.mood === "alert" ? "#F38BA8" : session.agent?.mood === "rest" ? side.faint : side.ink
                }
              }
            }
            More { objectName: "terminalMoreSessions"; others: (group.entry?.agents.length ?? 0) - group.few.length; onPicked: side.allResting = true }
          }
        }
        Words {
          visible: side.groups.length === 0 && !(side.seeking && side.hasEmacs && side.buffers.length)
          x: 8; height: 40
          verticalAlignment: Text.AlignVCenter
          role: "meta"; color: side.faint
          text: side.agents.length ? "Nothing matches." : "No sessions are running."
        }
        Header {
          objectName: "terminalEmacsHeader"
          visible: side.hasEmacs
          text: "Emacs"
          Row {
            id: pills
            objectName: "editorHostPicker"
            visible: side.hosts.length > 1
            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
            spacing: 2
            Repeater {
              model: side.hosts
              Rectangle {
                id: pill
                required property string modelData
                readonly property bool selected: side.host === modelData
                height: 24; width: pillText.implicitWidth + 18
                radius: Theme.consoleStyle ? 0 : 8
                color: selected ? Qt.rgba(1, 1, 1, 0.14) : pillArea.containsMouse ? Qt.rgba(1, 1, 1, 0.07) : "transparent"
                border.width: selected ? 1 : 0; border.color: side.mark
                Text { id: pillText; anchors.centerIn: parent; text: pill.modelData; color: pill.selected ? side.ink : side.faint; font.family: "CommitMono"; font.pixelSize: 12; font.bold: pill.selected }
                MouseArea {
                  id: pillArea
                  anchors.fill: parent
                  hoverEnabled: true
                  cursorShape: Qt.PointingHandCursor
                  Accessible.role: Accessible.Button
                  Accessible.name: "Emacs on " + pill.modelData
                  Accessible.onPressAction: clicked(null)
                  onClicked: side.pickHost(pill.modelData)
                }
              }
            }
          }
        }
        Repeater {
          model: side.hasEmacs ? side.buffers.length : 0
          ListRow {
            id: file
            required property int index
            readonly property var buffer: side.buffers[index] ?? null
            objectName: "terminalBufferRow"
            name: buffer?.name ?? ""
            detail: buffer?.file || "no file"
            pathLike: true
            chosen: side.emacsOn && (buffer?.current ?? false)
            note: buffer?.modified ? "●" : ""
            loud: true
            onPicked: side.pickBuffer(buffer)
            Pencil { ink: file.chosen ? side.ink : side.faint }
          }
        }
        More { objectName: "terminalMoreBuffers"; others: side.hasEmacs ? side.found.length - side.buffers.length : 0; onPicked: side.allBuffers = true }
        // The way in while Emacs has not said what it holds.
        ListRow {
          objectName: "terminalEmacsRow"
          visible: side.hasEmacs && !side.seeking && (side.shell?.editorBuffers ?? []).length === 0
          name: "Emacs"
          detail: side.host === "" ? "open it" : "open it on " + side.host
          chosen: side.emacsOn
          onPicked: side.pickHost(side.host)
          Pencil { ink: side.faint }
        }
      }
    }
    FindField {
      id: finder
      objectName: "terminalFind"
      anchors { left: parent.left; right: parent.right; bottom: parent.bottom; leftMargin: 12; rightMargin: 12; bottomMargin: 9 }
      placeholder: side.hasEmacs ? "find a session or buffer…" : "find a session…"
      ground: "#242838"; ink: side.ink; faint: side.faint; rule: Qt.rgba(1, 1, 1, 0.12); edge: Qt.rgba(1, 1, 1, 0.34)
      onAccepted: if (side.seeking) { if (side.groups.length) side.pickAgent(side.groups[0].agents[0]); else side.pickBuffer(side.hasEmacs ? side.buffers[0] : null); }
      onDown: accepted(false)
      onEscaped: if (text !== "") text = ""; else { side.drawer = false; side.page.focusScreen(); }
    }
  }

  component Header: Item {
    id: header
    property string text: ""
    property int count: 0
    width: rows.width
    height: 38
    Words {
      id: title
      x: 8; anchors.verticalCenter: parent.verticalCenter
      role: "section"; color: side.faint
      text: (Theme.consoleStyle ? header.text.toLowerCase() : header.text.toUpperCase()) + (header.count ? " · " + header.count : "")
    }
  }
  component More: Item {
    id: more
    property int others: 0
    signal picked()
    visible: others > 0
    width: rows.width
    height: 32
    Words { x: 44; anchors.verticalCenter: parent.verticalCenter; role: "meta"; color: moreArea.containsMouse ? side.ink : side.mark; text: more.others + " more" }
    MouseArea { id: moreArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; Accessible.role: Accessible.Button; Accessible.name: "Show " + more.others + " more"; Accessible.onPressAction: clicked(null); onClicked: more.picked() }
  }
  component Pencil: Shape {
    id: pencil
    property color ink
    x: 9; y: 13
    width: 24; height: 24
    scale: 18 / 24
    preferredRendererType: Shape.CurveRenderer
    ShapePath { strokeColor: "transparent"; fillColor: pencil.ink; PathSvg { path: "M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" } }
  }
  component ListRow: Item {
    id: row
    property string name: ""
    property string detail: ""
    property string note: ""
    property bool loud: false
    property bool pathLike: false
    property bool chosen: false
    signal picked()
    width: rows.width
    height: 50
    Rectangle {
      anchors.fill: parent; anchors.topMargin: 1; anchors.bottomMargin: 1
      radius: Theme.consoleStyle ? 0 : 10
      color: Qt.rgba(1, 1, 1, row.chosen ? 0.12 : hit.containsMouse ? 0.06 : 0)
      border.width: row.chosen ? 1 : 0; border.color: side.mark
    }
    Column {
      x: 44; anchors.verticalCenter: parent.verticalCenter
      width: parent.width - x - 10 - (noteText.text !== "" ? noteText.width + 8 : 0)
      Words { width: parent.width; role: "row"; color: side.ink; elide: Text.ElideRight; textFormat: Text.PlainText; text: row.name }
      Words { width: parent.width; role: "meta"; color: side.faint; elide: row.pathLike ? Text.ElideMiddle : Text.ElideRight; maximumLineCount: 1; textFormat: Text.PlainText; text: row.detail }
    }
    Words { id: noteText; anchors.right: parent.right; anchors.rightMargin: 10; y: 8; role: "meta"; font.weight: row.loud ? Font.Bold : Font.Normal; color: row.loud ? side.mark : side.faint; text: row.note }
    MouseArea {
      id: hit
      anchors.fill: parent
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      Accessible.role: Accessible.Button
      Accessible.name: row.name + ", " + row.detail
      Accessible.onPressAction: clicked(null)
      onClicked: row.picked()
    }
  }
}
