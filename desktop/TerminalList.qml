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
  // With nothing on show it is the page, and stays out.
  readonly property bool home: page?.home ?? false
  readonly property bool atHome: home && onShow
  readonly property bool up: home || (narrow ? drawer : !folded)
  // How far out it is: it slides, and the terminal beside it follows its edge.
  property real slide: up ? 1 : 0
  Behavior on slide { enabled: side.onShow && Qt.styleHints.accessibility.motionPreference !== 1; NumberAnimation { duration: 190; easing.type: Easing.OutCubic } }
  readonly property bool sliding: slide > 0 && slide < 1
  readonly property real taken: narrow ? 0 : Math.round(panel.width * slide)
  function flip() {
    if (home) return;
    if (narrow) drawer = !drawer; else folded = !folded;
    if (!up) page.focusScreen(); else if (narrow) finder.focusField();
  }
  function scroll(by) { scroller.contentY = Math.max(0, Math.min(Math.max(0, scroller.contentHeight - scroller.height), scroller.contentY + by)); }
  // A session ended from its row, or x: at once, or asked about first (terminal.mjs endWarning).
  property var asking: null
  readonly property bool canEnd: shell?.settleSupported ?? false
  function end(agent) {
    if (!agent) return;
    if (!canEnd) { shell.say("ending a session needs a connection to a newer June"); return; }
    if (Terms.endWarning(agent) === "") shell.settleSession(agent.target.host, agent.target.terminal, { name: agent.name, link: agent.target.link }); else asking = agent;
  }
  function ending(agent) { return (shell?.endings ?? []).some(t => t.host === agent?.target.host && t.terminal === agent?.target.terminal); }
  Connections {
    target: side.shell
    ignoreUnknownSignals: true
    // The one on show has ended: back to the list.
    function onSessionEnded(gone) { if (Terms.isTarget({ target: gone }, side.terminals?.target)) side.terminals.showNone(); }
  }
  property bool starting: false
  function startNew() { drawer = false; starting = true; }
  function startFind() { if (narrow) drawer = true; else folded = false; finder.focusField(); }
  readonly property bool onShow: page?.open ?? false
  onOnShowChanged: if (!onShow) { drawer = false; asking = null; starting = false; finder.text = ""; allResting = false; allBuffers = false; }

  readonly property color danger: Theme.consoleStyle ? Theme.consoleFail : Theme.tone("TODO")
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
    visible: side.narrow && !side.home && side.slide > 0
    anchors.fill: parent
    color: Qt.rgba(0, 0, 0, 0.35 * side.slide)
    MouseArea { anchors.fill: parent; enabled: side.drawer; onClicked: { side.drawer = false; side.page.focusScreen(); } onWheel: event => event.accepted = true }
  }
  Rectangle {
    id: panel
    objectName: "terminalList"
    visible: side.slide > 0
    x: Math.round(-width * (1 - side.slide))
    width: side.narrow ? Math.min(320, side.width - (side.home ? 0 : 48)) : 320
    height: parent.height
    color: Theme.paper
    MouseArea { anchors.fill: parent; acceptedButtons: Qt.AllButtons; onWheel: event => event.accepted = true }
    Rectangle { anchors.right: parent.right; width: 1; height: parent.height; color: Theme.rule }
    Words { id: heading; x: 20; y: 12; role: "masthead"; text: (Theme.consoleStyle ? "$ " : "") + "terminal"; color: Theme.pageInk }
    Tool { objectName: "terminalNew"; visible: side.shell?.linked ?? false; anchors.right: parent.right; anchors.rightMargin: 12; anchors.verticalCenter: heading.verticalCenter; symbol: "+"; label: "New session"; onClicked: side.startNew() }
    Words {
      id: tallyLine
      objectName: "terminalTally"
      x: 20
      anchors.top: heading.bottom
      role: "meta"
      color: Theme.muted
      text: Terms.terminalTally(side.tally)
    }
    Flickable {
      id: scroller
      objectName: "terminalRows"
      anchors { top: tallyLine.bottom; topMargin: 6; left: parent.left; right: parent.right; bottom: finder.top; bottomMargin: 8; leftMargin: 12; rightMargin: 12 }
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      contentHeight: rows.height
      ScrollBar.vertical: ScrubBar {}
      Column {
        id: rows
        width: scroller.width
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
                leaving: side.ending(agent)
                endable: side.canEnd
                onEnded: side.end(agent)
                note: leaving ? "ending…" : agent?.mark ? (agent.mark === "?" ? "asks" : "stuck") : Terms.ago(agent?.changedAt ?? 0, side.now)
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
                  markColor: session.agent?.mark === "?" ? Theme.accent : side.danger
                }
                // The console has no art: its glyph.
                Text {
                  visible: Theme.consoleStyle
                  x: 8; y: 17
                  text: session.agent?.mood === "rest" ? "(-)" : session.agent?.mood === "alert" ? "(" + (session.agent.mark || "!") + ")" : "(o)"
                  font.family: "monospace"; font.pixelSize: 12; font.bold: true
                  color: session.agent?.mood === "alert" ? side.danger : session.agent?.mood === "rest" ? Theme.muted : Theme.pageInk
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
          role: "meta"; color: Theme.muted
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
                color: selected ? Theme.chipFill : pillArea.containsMouse ? Qt.alpha(Theme.pageInk, 0.05) : "transparent"
                border.width: selected ? 1 : 0; border.color: Theme.chipLine
                Words { id: pillText; anchors.centerIn: parent; role: "meta"; text: pill.modelData; color: pill.selected ? Theme.chipInk : Theme.muted; font.weight: pill.selected ? Font.Bold : Font.Medium }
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
            Page { ink: file.chosen ? Theme.pageInk : Theme.muted }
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
          Page { ink: Theme.muted }
        }
      }
    }
    FindField {
      id: finder
      objectName: "terminalFind"
      anchors { left: parent.left; right: parent.right; bottom: parent.bottom; leftMargin: 12; rightMargin: 12; bottomMargin: 9 }
      placeholder: side.hasEmacs ? "find a session or buffer…" : "find a session…"
      onAccepted: if (side.seeking) { if (side.groups.length) side.pickAgent(side.groups[0].agents[0]); else side.pickBuffer(side.hasEmacs ? side.buffers[0] : null); }
      onDown: accepted(false)
      onEscaped: if (text !== "") text = ""; else { side.drawer = false; side.page.focusScreen(); }
    }
  }

  // "End it?", over the page.
  Rectangle {
    objectName: "terminalConfirm"
    visible: side.asking !== null
    anchors.fill: parent
    color: Qt.rgba(0, 0, 0, 0.6)
    MouseArea { anchors.fill: parent; acceptedButtons: Qt.AllButtons; onClicked: side.asking = null; onWheel: event => event.accepted = true }
    Keys.onPressed: event => { event.accepted = true; if (event.key === Qt.Key_Escape) side.asking = null; }
    onVisibleChanged: if (visible) forceActiveFocus(); else side.page?.focusScreen()
    Rectangle {
      anchors.centerIn: parent
      width: Math.min(parent.width - 48, 440)
      height: question.implicitHeight + 40
      radius: Theme.consoleStyle ? 0 : 10
      color: Theme.surface
      border.color: Theme.edge
      MouseArea { anchors.fill: parent }
      Column {
        id: question
        anchors { left: parent.left; right: parent.right; top: parent.top; margins: 20 }
        spacing: 14
        Words { width: parent.width; role: "title"; wrapMode: Text.Wrap; color: Theme.pageInk; text: "End " + (side.asking?.name ?? "") + "'s session?" }
        Words {
          objectName: "terminalConfirmText"
          width: parent.width
          role: "meta"; wrapMode: Text.Wrap; color: Theme.surfaceMuted
          text: Terms.endWarning(side.asking) + " Ending closes its terminal" + (side.asking?.task ? "; its task stays as it is." : ".")
        }
        Row {
          anchors.right: parent.right
          spacing: 8
          PressTab { objectName: "terminalConfirmCancel"; text: "Cancel"; onClicked: side.asking = null }
          PressTab {
            objectName: "terminalConfirmEnd"
            text: "End it"; kind: "danger"
            onClicked: { const a = side.asking; side.asking = null; side.shell.settleSession(a.target.host, a.target.terminal, { name: a.name, link: a.target.link, any: true }); }
          }
        }
      }
    }
  }
  StartSession {
    objectName: "terminalStart"
    anchors.fill: parent
    shell: side.shell
    open: side.starting
    onDone: { side.starting = false; side.page?.focusScreen(); }
  }

  // A mark in the page's ink: SYMBOL, or a Material icon's path on its 24-unit square.
  component Tool: MouseArea {
    id: tool
    property string symbol: ""
    property string svg: ""
    property string label: ""
    property color ink: Theme.pageInk
    width: 36; height: 34
    hoverEnabled: true; cursorShape: Qt.PointingHandCursor
    Accessible.role: Accessible.Button
    Accessible.name: label
    Accessible.onPressAction: clicked(null)
    ToolTip.visible: containsMouse
    ToolTip.delay: 500
    ToolTip.text: label
    Rectangle { anchors.fill: parent; radius: Theme.consoleStyle ? 0 : 6; color: tool.containsMouse ? Theme.rule : "transparent" }
    Text { visible: tool.symbol !== ""; anchors.centerIn: parent; text: tool.symbol; color: tool.ink; font.pixelSize: 19 }
    Shape {
      visible: tool.svg !== ""
      anchors.centerIn: parent
      width: 24; height: 24
      scale: 16 / 24
      preferredRendererType: Shape.CurveRenderer
      ShapePath { strokeColor: "transparent"; fillColor: tool.ink; PathSvg { path: tool.svg } }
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
      role: "section"; color: Theme.muted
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
    Words { x: 44; anchors.verticalCenter: parent.verticalCenter; role: "meta"; font.weight: Font.Bold; color: moreArea.containsMouse ? Theme.pageInk : Theme.muted; text: more.others + " more" }
    MouseArea { id: moreArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; Accessible.role: Accessible.Button; Accessible.name: "Show " + more.others + " more"; Accessible.onPressAction: clicked(null); onClicked: more.picked() }
  }
  // A buffer is a page, as in the phone's list (Strip.kt SheetIcon).
  component Page: Shape {
    id: sheet
    property color ink
    x: 9; y: 13
    width: 24; height: 24
    scale: 20 / 24
    preferredRendererType: Shape.CurveRenderer
    ShapePath { strokeColor: sheet.ink; strokeWidth: 2; capStyle: ShapePath.RoundCap; joinStyle: ShapePath.RoundJoin; fillColor: "transparent"; PathSvg { path: "M5 3h14v18H5z M8.5 8h7 M8.5 12h7 M8.5 16h4" } }
  }
  component ListRow: Item {
    id: row
    property string name: ""
    property string detail: ""
    property string note: ""
    property bool loud: false
    property bool pathLike: false
    property bool chosen: false
    // A session's row can end it, by the trash can under the pointer; LEAVING while that is on its way.
    property bool endable: false
    property bool leaving: false
    signal picked()
    signal ended()
    width: rows.width
    height: 50
    opacity: leaving ? 0.5 : 1
    Rectangle {
      anchors.fill: parent; anchors.topMargin: 1; anchors.bottomMargin: 1
      radius: Theme.consoleStyle ? 0 : 10
      color: row.chosen ? Theme.chipFill : Qt.alpha(Theme.pageInk, hit.containsMouse || bin.containsMouse ? 0.05 : 0)
      border.width: row.chosen ? 1 : 0; border.color: Theme.chipLine
    }
    Column {
      x: 44; anchors.verticalCenter: parent.verticalCenter
      width: parent.width - x - 10 - Math.max(noteText.text !== "" ? noteText.width + 8 : 0, bin.visible ? 26 : 0)
      Words { width: parent.width; role: "row"; color: Theme.pageInk; elide: Text.ElideRight; textFormat: Text.PlainText; text: row.name }
      Words { width: parent.width; role: "meta"; color: Theme.muted; elide: row.pathLike ? Text.ElideMiddle : Text.ElideRight; maximumLineCount: 1; textFormat: Text.PlainText; text: row.detail }
    }
    Words { id: noteText; visible: !bin.visible; anchors.right: parent.right; anchors.rightMargin: 10; y: 8; role: "meta"; font.weight: row.loud ? Font.Bold : Font.Normal; color: row.loud ? Theme.accent : Theme.muted; text: row.note }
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
    Tool {
      id: bin
      objectName: "terminalRowEnd"
      visible: row.endable && !row.leaving && (hit.containsMouse || containsMouse)
      anchors.right: parent.right; anchors.rightMargin: 4
      y: 4
      width: 28; height: 28
      ink: side.danger
      svg: "M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM8 9h8v10H8V9zm7.5-5l-1-1h-5l-1 1H5v2h14V4h-3.5z"
      label: "End the session"
      onClicked: row.ended()
    }
  }
}
