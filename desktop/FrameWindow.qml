// One native view, outside both synchronized taskbars. The shell owns the boards and edit queue.
import QtQuick
import Quickshell
import "board.mjs" as Board

FloatingWindow {
  id: frame
  required property var shell
  required property string identity
  required property int serial
  property string firstView: "task"
  property string firstTrail: ""
  // Where its sheet was in June, for the way back (TaskWorkspace.qml comeBack); null when no sheet was moved here.
  property var place: null
  readonly property var page: view.item
  // What it shows when it is media ({ kind, url, name, page, start }), not a task or a terminal.
  property var media: null
  readonly property bool task: identity.startsWith("id:")
  title: "June · " + (media ? ({ picture: "Image", pdf: "PDF", video: "Video", audio: "Audio", html: "Page", text: "Text", evidence: "Recall" })[media.kind] ?? "File" : task ? "Task " + Board.ticketNo(identity) : identity.slice(6).split(":")[0]) + " · " + serial
  implicitWidth: media ? (media.kind === "evidence" ? 560 : 960) : task ? 560 : 840
  implicitHeight: media && media.kind !== "evidence" ? 680 : 800
  minimumSize: Qt.size(340, 400)
  color: Theme.paper
  visible: true
  onVisibleChanged: if (!visible) shell.forgetFrame(frame)
  readonly property bool focused: visible && contentItem.Window.active
  onFocusedChanged: if (focused) shell.focusedFrame = frame; else if (shell.focusedFrame === frame) shell.focusedFrame = null

  // Quickshell creates the native window asynchronously. Its Wayland role exists
  // by the first animation tick, before Hyprland records the initial class. Each kind has its own, for the compositor's
  // rules (docs/usage.org); an older JuneTerminal has only june-frame, which it gives by itself.
  Connections {
    target: frame.contentItem.Window.window
    function onAfterAnimating() {
      enabled = false;
      // Keep task windows usable with an older wrapper or without JuneTerminal.
      const component = Qt.createComponent("JuneTerminal", "FrameAppId");
      const names = component.status === Component.Ready ? component.createObject(frame) : null;
      if (names && "appId" in names) names.appId = frame.media ? "june-media" : frame.task ? "june-task" : "june-terminal";
      names?.applyTo(target);
    }
  }

  Loader {
    id: view
    anchors.fill: parent
    focus: true
    sourceComponent: frame.media ? mediaView : frame.task ? sheetView : terminalView
  }
  Component {
    id: sheetView
    TaskDetail {
      id: page
      focus: true
      keyboardFocused: activeFocus
      Keys.onPressed: event => { if (handleKey(threads.keyEv(event))) event.accepted = true; }
      threads: frame.shell
      home: frame.firstView
      backLabel: ""
      dispatch: threads.agentsBoard?.dispatch ?? null
      roster: threads.clankerCards ?? []
      user: threads.agentsBoard?.user ?? ""
      today: threads.agendaBoard?.today ?? ""
      // TaskDetail restores its draft on the first detail change, after the keeper binds.
      property bool ready: false
      Component.onCompleted: Qt.callLater(() => { ready = true; if (frame.firstTrail !== "") trail = frame.firstTrail; })
      detail: !ready ? null : Board.taskPage(threads.allTasks, frame.identity, threads.pendingEdits, user, today, Date.now(), threads.agentsBoard?.workers)
      heading: threads.headings[frame.identity] ?? null
      notice: threads.taskNotice.key === frame.identity ? threads.taskNotice.text : ""
      undo: threads.taskNotice.key === frame.identity ? threads.taskNotice.undo ?? null : null
      attach: threads.frameAttach
      keeper: threads.frameDrafts
      onWantHeading: key => threads.fetchHeading(key)
      onEdit: change => threads.editTask(frame.identity, change)
      onEditTask: (key, change) => threads.editTask(key, change)
      onCopyText: text => Quickshell.clipboardText = text
      onOpen: link => frame.shell.frameLink(link)
      onRestoreFocus: forceActiveFocus()
      onDock: frame.shell.dockFrame(frame)
      onBack: frame.visible = false
    }
  }
  Component {
    id: mediaView
    MediaSheet {
      id: mediaPage
      focus: true
      item: frame.media
      linked: frame.shell.linked
      keyboardFocused: activeFocus
      Keys.onPressed: event => { if (handleKey(frame.shell.keyEv(event))) event.accepted = true; }
      onExternal: url => Qt.openUrlExternally(url)
      onWindowed: item => frame.shell.dockFrame(frame, item)
      onCopyText: text => Quickshell.clipboardText = text
      onBack: frame.visible = false
    }
  }
  Component {
    id: terminalView
    TerminalOverlay {
      shell: frame.shell
      pinned: true
      docked: true
      url: shell.url
      token: () => shell.terminalToken()
      imageDirs: shell.screenshotDirs
      fontSize: shell.terminalFontSize
      onZoom: step => shell.zoomTerminal(step)
      onOpenLink: link => shell.frameLink(link)
      onExternal: (host, terminal, link) => shell.openHerdr(host, terminal, link)
      onDock: shell.dockFrame(frame)
      onClose: frame.visible = false
      onUnavailable: frame.visible = false
      Component.onCompleted: {
        showTarget({host: frame.identity.slice(6).split("/")[0], terminal: "", link: frame.identity});
        open = true;
      }
    }
  }
}
