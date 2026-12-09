// The Terminal tab on the desktop: an agent's live terminal inside June, over everything in the panel until closed, as
// the phone's Terminal page has it (see "Embedded terminal" in docs/interfaces.org). A line names the agent, with a
// switcher to every agent the board lists, "Open in Herdr" to show the same session in the Herdr app, and a close.
// Closing, or the panel hiding, only detaches; the agent keeps running. The terminal itself (TerminalPane.qml) needs the
// JuneTerminal module from the june-desktop package; without it `unavailable` fires and the shell opens Herdr instead.
import QtQuick
import "terminal.mjs" as Terms

Item {
  id: overlay

  property string url: ""
  property var token: null
  // The agents board, as the shell holds it.
  property var board: null
  property bool open: false
  // Whether the panel is on screen: the stream detaches while it is not.
  property bool live: true
  // The terminal on show, {host, terminal, link}; the board's first agent when none was chosen.
  property var target: null
  property bool choosing: false
  // Asking before "Close pane" ends the program and removes its pane.
  property bool confirming: false
  property bool closing: false
  // The agent on show by name, for the question.
  readonly property string label: current ? current.name + " (" + current.detail + ")" : target?.link ? target.link.replace(/^herdr:/, "") : sessionName()
  function closePane() {
    confirming = false;
    const s = pane?.stream;
    if (!s) return;
    closing = true;
    pane.note = "closing pane…";
    const key = pane.target;
    const next = agents.find(a => !Terms.isTarget(a, target)) ?? null;
    s.kill(error => {
      closing = false;
      if (error) { if (pane) pane.note = "close failed: " + error; return; }
      delete drafts[key];
      if (pane) pane.note = "";
      if (next) choose(next);
      else close();
    });
  }
  // A page among the tabs rather than over everything: no dark ground or margins, and no close, since the tabs leave it.
  property bool docked: false
  // June's terminal Emacs (src/editor.ts), on the Editor tab: one terminal, no agents to switch between and no Herdr;
  // "Open in Emacs" opens GUI Emacs, and q there (LEAVE) goes back to what was on show.
  property bool editor: false
  signal leave()
  signal guiEditor()
  // What is written in each terminal's compose bar and not yet sent, by target, while June runs.
  property var drafts: ({})
  // Folders (file: URLs) whose newest image the compose bar's picture button attaches.
  property var imageDirs: []
  // The grid's font size, kept by the shell; ZOOM asks it for a step (0: back to the default).
  property real fontSize: 14
  signal zoom(int step)
  signal openLink(string url)
  // A session asked for by a link, a worker row or a deploy (shell.qml visitSession), which it shows even when the board
  // does not list it yet.
  property var ask: null
  property bool asked: false
  // The file: link June's terminal Emacs was asked to show (shell.qml editInTerminal), for "Open in Emacs", which opens
  // it in GUI Emacs; empty on any other terminal.
  property string editing: ""
  onAskChanged: {
    if (!ask) return;
    target = { host: ask.host ?? "", terminal: ask.terminal ?? "", link: ask.link ?? "" };
    editing = ask.edit ?? "";
    asked = true;
    choosing = false;
    Qt.callLater(focusScreen);
  }

  signal close()
  signal external(string host, string terminal, string link)
  signal unavailable()

  readonly property var agents: editor ? [] : Terms.terminalAgents(board)
  readonly property var current: agents.find(a => Terms.isTarget(a, target)) ?? null
  readonly property var pane: paneLoader.item
  readonly property var dots: ({ working: "#89B4FA", blocked: "#F38BA8", done: "#A6E3A1", waiting: "#F9E2AF", other: "#5B6683" })

  function statusDot(status) {
    const s = pane?.stream?.state ?? "";
    if (s === "connecting" || s === "dropped") return dots.waiting;
    if (s === "closed") return dots.other;
    return dots[status] ?? dots.other;
  }
  function choose(agent) {
    target = agent.target;
    asked = false;
    editing = "";
    choosing = false;
    focusScreen();
  }
  // A session the board does not list: what its link and the attach say.
  function sessionName() {
    const s = pane?.stream;
    if (s?.attachedHost && s?.attachedTerminal) return (s.agent ? s.agent[0].toUpperCase() + s.agent.slice(1) + " · " : "") + s.attachedHost + "/" + s.attachedTerminal;
    const m = /^herdr:([^/]+)\/([a-z]+):/.exec(target?.link ?? "");
    return m ? m[2][0].toUpperCase() + m[2].slice(1) + " · " + m[1] : "Session";
  }
  // The agent BY places from the one on show in the switcher's order, wrapping round.
  function stepAgent(by) {
    if (agents.length === 0) return;
    const at = agents.findIndex(a => Terms.isTarget(a, target));
    choose(agents[((at < 0 ? (by > 0 ? -1 : 0) : at) + by + agents.length) % agents.length]);
  }
  function focusScreen() { if (pane?.screen) pane.screen.forceActiveFocus(); }

  visible: open
  onOpenChanged: {
    if (open) console.info("terminal overlay: board", board === null ? "null" : typeof board, "workers", board?.workers?.length ?? "none", "agents", agents.length);
    choosing = false;
    if (open && !current && !asked && agents.length > 0) target = agents[0].target;
    if (open) Qt.callLater(focusScreen);
  }

  Rectangle { anchors.fill: parent; color: "#000000"; opacity: 0.86; visible: !overlay.docked }
  // A click on the ground closes it; one on the terminal or its line does not.
  MouseArea { anchors.fill: parent; enabled: !overlay.docked; onClicked: overlay.close() }

  Rectangle {
    id: card
    objectName: "terminalCard"
    anchors.fill: parent
    anchors.topMargin: overlay.docked ? 0 : 20; anchors.bottomMargin: overlay.docked ? 0 : 20
    anchors.leftMargin: overlay.docked ? 0 : 24; anchors.rightMargin: overlay.docked ? 0 : 24
    radius: overlay.docked ? 0 : 10
    color: "#1B1E2B"
    border.color: Qt.rgba(1, 1, 1, 0.08)
    MouseArea { anchors.fill: parent; onClicked: overlay.focusScreen() }

    // The line naming the agent: the switcher, then the way out to Herdr and the close.
    Item {
      id: line
      anchors.top: parent.top; anchors.left: parent.left; anchors.right: parent.right
      anchors.margins: 10
      height: 34

      Rectangle {
        id: switcher
        objectName: "terminalSwitcher"
        anchors.left: parent.left; anchors.verticalCenter: parent.verticalCenter
        height: 34
        width: Math.min(line.width - buttons.width - 16, switcherRow.implicitWidth + 24)
        radius: 8
        color: switcherArea.containsMouse || overlay.choosing ? Qt.rgba(1, 1, 1, 0.08) : "transparent"
        Row {
          id: switcherRow
          anchors.left: parent.left; anchors.leftMargin: 12; anchors.verticalCenter: parent.verticalCenter
          spacing: 8
          Rectangle { width: 9; height: 9; radius: 4.5; anchors.verticalCenter: parent.verticalCenter; color: overlay.statusDot(overlay.current?.status ?? "") }
          Text {
            text: overlay.editor ? "Emacs" : overlay.current ? overlay.current.name : overlay.asked ? overlay.sessionName() : overlay.agents.length ? "Choose an agent" : "No agent terminals"
            color: "#E4E8F2"; font.family: "CommitMono"; font.pixelSize: 14; font.bold: true
            anchors.verticalCenter: parent.verticalCenter
          }
          Text {
            visible: overlay.current !== null
            text: overlay.current ? overlay.current.detail + (overlay.current.folder ? " · " + overlay.current.folder : "") : ""
            color: "#8A93A5"; font.family: "CommitMono"; font.pixelSize: 13
            anchors.verticalCenter: parent.verticalCenter
            elide: Text.ElideRight
          }
          Text { text: "▾"; color: "#8A93A5"; font.pixelSize: 12; anchors.verticalCenter: parent.verticalCenter; visible: overlay.agents.length > 0 }
        }
        MouseArea {
          id: switcherArea
          anchors.fill: parent
          hoverEnabled: true
          cursorShape: Qt.PointingHandCursor
          onClicked: overlay.choosing = !overlay.choosing && overlay.agents.length > 0
        }
      }

      Row {
        id: buttons
        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
        spacing: 8
        LineButton {
          objectName: "terminalClosePane"
          label: overlay.closing ? "Closing…" : "Close pane"
          danger: true
          visible: (overlay.pane?.stream?.attached ?? false) || overlay.closing
          onClicked: if (!overlay.closing) overlay.confirming = true
        }
        LineButton {
          objectName: "terminalEmacs"
          label: "Open in Emacs"
          visible: overlay.editing !== "" || overlay.editor
          onClicked: overlay.editing !== "" ? overlay.openLink("external:" + overlay.editing) : overlay.guiEditor()
        }
        LineButton {
          objectName: "terminalHerdr"
          label: "Open in Herdr"
          visible: !overlay.editor && (overlay.current !== null || (overlay.target?.link ?? "") !== "")
          onClicked: overlay.current
            ? overlay.external(overlay.current.target.host, overlay.current.target.terminal, overlay.current.target.link)
            : overlay.external(overlay.pane?.stream?.attachedHost ?? "", overlay.pane?.stream?.attachedTerminal ?? "", overlay.target.link)
        }
        LineButton { objectName: "terminalClose"; label: "✕"; visible: !overlay.docked; onClicked: overlay.close() }
      }
    }

    Loader {
      id: paneLoader
      anchors.top: line.bottom; anchors.left: parent.left; anchors.right: parent.right; anchors.bottom: parent.bottom
      anchors.margins: 6; anchors.topMargin: 4
      active: overlay.open
      source: "TerminalPane.qml"
      onStatusChanged: if (status === Loader.Error) overlay.unavailable()
      onLoaded: {
        // Before the target, which reads the draft for it.
        item.drafts = overlay.drafts;
        // Docked, the card ends at the tab bar and the loader's 6 px margin is under it: 2 more puts the bar 8 px
        // above the tab bar, where the chat's composer sits.
        item.composeBottom = Qt.binding(() => overlay.docked ? 2 : 8);
        item.imageDirs = Qt.binding(() => overlay.imageDirs);
        item.fontSize = Qt.binding(() => overlay.fontSize);
        item.zoom.connect(step => overlay.zoom(step));
        item.stepAgent.connect(by => overlay.stepAgent(by));
        item.openLink.connect(url => overlay.openLink(url));
        if (item.leave) item.leave.connect(() => overlay.leave());
        item.agentName = Qt.binding(() => overlay.current?.name ?? "");
        item.url = Qt.binding(() => overlay.url);
        item.token = overlay.token;
        item.live = Qt.binding(() => overlay.open && overlay.live);
        item.link = Qt.binding(() => overlay.target?.link ?? "");
        item.host = Qt.binding(() => overlay.target?.host ?? "");
        item.terminal = Qt.binding(() => overlay.target?.terminal ?? "");
      }
    }

    // Every agent the board lists, working and blocked first.
    Rectangle {
      objectName: "terminalChoices"
      visible: overlay.choosing
      z: 10
      anchors.top: line.bottom; anchors.left: parent.left; anchors.leftMargin: 10; anchors.topMargin: 2
      width: Math.min(card.width - 20, 560)
      height: Math.min(choices.contentHeight + 12, card.height - line.height - 40)
      radius: 8
      color: "#242838"
      border.color: Qt.rgba(1, 1, 1, 0.12)
      MouseArea { anchors.fill: parent }
      ListView {
        id: choices
        anchors.fill: parent; anchors.margins: 6
        clip: true
        model: overlay.agents
        delegate: Rectangle {
          required property var modelData
          required property int index
          readonly property bool chosen: Terms.isTarget(modelData, overlay.target)
          width: choices.width
          height: 44
          radius: 6
          color: choiceArea.containsMouse ? Qt.rgba(1, 1, 1, 0.08) : chosen ? Qt.rgba(1, 1, 1, 0.04) : "transparent"
          Rectangle { x: 10; anchors.verticalCenter: parent.verticalCenter; width: 9; height: 9; radius: 4.5; color: overlay.dots[modelData.status] ?? overlay.dots.other }
          Column {
            x: 28; anchors.verticalCenter: parent.verticalCenter
            width: parent.width - 28 - when.width - 16
            Text {
              width: parent.width; elide: Text.ElideRight
              text: modelData.name + "  " + modelData.detail + (modelData.folder ? " · " + modelData.folder : "")
              color: "#E4E8F2"; font.family: "CommitMono"; font.pixelSize: 13; font.bold: chosen
            }
            Text {
              width: parent.width; elide: Text.ElideRight
              visible: text !== ""
              text: modelData.title
              color: "#8A93A5"; font.pixelSize: 12
            }
          }
          Text {
            id: when
            anchors.right: parent.right; anchors.rightMargin: 10; anchors.verticalCenter: parent.verticalCenter
            text: (modelData.status ? modelData.status : "") + (Terms.ago(modelData.changedAt, Date.now()) ? " · " + Terms.ago(modelData.changedAt, Date.now()) : "")
            color: "#8A93A5"; font.family: "CommitMono"; font.pixelSize: 12
          }
          MouseArea { id: choiceArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: overlay.choose(modelData) }
        }
      }
    }
  }

  // "Close pane?", as the phone asks it: a working agent, or one on a task, is named as such.
  Rectangle {
    objectName: "terminalConfirm"
    visible: overlay.confirming
    anchors.fill: card
    z: 20
    color: Qt.rgba(0, 0, 0, 0.6)
    MouseArea { anchors.fill: parent; onClicked: overlay.confirming = false }
    Keys.onEscapePressed: overlay.confirming = false
    onVisibleChanged: if (visible) forceActiveFocus(); else overlay.focusScreen()
    Rectangle {
      anchors.centerIn: parent
      width: Math.min(parent.width - 48, 440)
      height: question.implicitHeight + 40
      radius: 10
      color: "#242838"
      border.color: Qt.rgba(1, 1, 1, 0.12)
      MouseArea { anchors.fill: parent }
      Column {
        id: question
        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top; anchors.margins: 20
        spacing: 14
        Text { text: "Close pane?"; color: "#E4E8F2"; font.family: "CommitMono"; font.pixelSize: 15; font.bold: true }
        Text {
          objectName: "terminalConfirmText"
          width: parent.width
          wrapMode: Text.Wrap
          color: "#B8C0D2"; font.family: "CommitMono"; font.pixelSize: 13
          text: overlay.current?.status === "working" || (overlay.current?.task ?? "") !== ""
            ? overlay.label + " is " + (overlay.current.status === "working" ? "currently working" : "linked to a task") + ". Closing kills its terminal and removes the pane without changing Org task state."
            : "End the terminal program and remove " + overlay.label + " from Herdr?"
        }
        Row {
          anchors.right: parent.right
          spacing: 8
          LineButton { objectName: "terminalConfirmCancel"; label: "Cancel"; onClicked: overlay.confirming = false }
          LineButton { objectName: "terminalConfirmClose"; label: "Close pane"; danger: true; onClicked: overlay.closePane() }
        }
      }
    }
  }

  component LineButton: Rectangle {
    id: button
    property string label: ""
    property bool danger: false
    signal clicked()
    width: text.implicitWidth + 24
    height: 30
    radius: 15
    color: area.containsMouse ? Qt.rgba(1, 1, 1, 0.16) : Qt.rgba(1, 1, 1, 0.08)
    Accessible.role: Accessible.Button
    Accessible.name: label
    Text { id: text; anchors.centerIn: parent; text: button.label; color: button.danger ? "#F38BA8" : "#E4E8F2"; font.family: "CommitMono"; font.pixelSize: 13 }
    MouseArea { id: area; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: button.clicked() }
  }
}
