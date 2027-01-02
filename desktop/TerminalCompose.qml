// The terminal's compose bar, the phone's (TerminalPage.kt with ComposeBar.kt): + offers the newest image in the
// screenshot folders (the next newest each further time, until the words go; holding + takes it at once) or files, and
// the words go to the agent as one paste and then Enter. Enter sends; Shift+Enter or Alt+Enter adds a line; Escape
// gives the keyboard back to the terminal. Files go to the terminal at once, as the phone's do, so their paths sit
// before the words.
import QtQuick
import QtQuick.Controls
import QtQml.Models
import QtQuick.Dialogs
import QtQuick.Shapes
import Qt.labs.folderlistmodel
import "keys.mjs" as KeyNav

Rectangle {
  id: bar

  property string placeholder: "to agent…"
  property bool canSend: false
  // Folders, as file: URLs, whose newest image the picture button attaches.
  property var imageDirs: []
  property alias text: input.text
  readonly property bool fieldFocused: input.activeFocus
  // The one-line height, which the terminal keeps clear; more lines grow the bar up over the grid.
  readonly property real oneLine: Theme.barHeight

  // WORDS to send; whether they went.
  property var send: words => false
  // The terminal's own keys (zoom, switching agents), which work from the words too; whether EVENT was one.
  property var appKey: event => false
  // Local file URLs to send to the terminal.
  signal attach(var urls)
  // A paste in the words: whether the clipboard held files, which then went to the terminal.
  property var pasteFiles: () => false
  signal leave()
  // Tab: the keyboard to the program itself, for slash commands and the like (TerminalPane's DIRECT).
  signal toProgram()
  signal noted(string text)

  // Images attached since the last send, so each press reaches one further back.
  property var taken: ({})
  // What was said to the session before, newest first, for Up and Down as in the chat's composer (keys.mjs recallStep).
  property var history: []
  property int recallAt: -1
  onHistoryChanged: recallAt = recallAt >= 0 ? history.indexOf(input.text) : -1
  // What the session will likely hear next, while it rests (SuggestionStrip.qml, as the chat's composer has it): its words
  // or Right edit it in the box, its arrow or Ctrl+Enter send it, and typing ignores it. It waits folded behind the
  // pencil, which wears how many there are, until that or Ctrl+G is pressed, and ✕ folds it again (Jon, 2027-01-02).
  // SUGGESTIONS are the answers to a question, when there are several, or June asks it (OfferStack.qml).
  property var suggestions: []
  property string suggestion: ""
  property string putAway: ""
  // Those the user asked for with the pencil (Prompts.qml) come first.
  property var prompts: null
  readonly property bool prompted: prompts !== null && prompts.texts.length > 0
  readonly property bool prompting: prompts !== null && prompts.able && !speaking && input.text === "" && canSend
  readonly property var choices: prompted ? prompts.texts : suggestions
  readonly property bool stacked: choices.length > 0
  readonly property bool waiting: (prompted || suggestion !== "" && suggestion !== putAway) && input.text === "" && canSend
  property bool unfolded: false
  readonly property bool suggestionShown: waiting && unfolded
  readonly property int folded: !waiting || unfolded ? 0 : Math.max(1, choices.length)
  // Another turn's come folded; those just asked for are shown as they come.
  readonly property string prepared: [suggestion].concat(suggestions).join("\n")
  onPreparedChanged: if (!prompted) unfolded = false
  Connections { target: bar.prompts; function onTextsChanged() { bar.unfolded = bar.prompted; } }
  // What there is, shown or hidden; only with nothing there is something asked for, or for OTHERS.
  function usePencil(others) { if (waiting && !others) unfolded = !unfolded; else if (prompting) prompts.ask(); }
  // Once something is sent, all that was suggested is done with, prepared and asked for alike.
  function settleSuggestions() { putAway = suggestion; if (prompts) prompts.drop(); }
  readonly property real suggestTray: !suggestionShown ? 0 : stacked ? offerView.implicitHeight + 10 : 40
  function sendSuggestion(words) {
    const said = words ?? choices[0] ?? suggestion;
    if (!send(said)) return;
    settleSuggestions();
    clear();
  }
  function editSuggestion(words) {
    input.text = words ?? choices[0] ?? suggestion;
    input.cursorPosition = input.length;
    input.forceActiveFocus();
  }
  // The session's last reply, to copy or hear (ReplyButton.qml); "" without one. VERB is what its reading does next.
  property string reply: ""
  property string replyVerb: ""
  property bool replyCopied: false
  signal copyReply()
  signal hearReply()
  onReplyChanged: replyCopied = false
  onCopyReply: { replyCopied = true; copiedTimer.restart(); }
  Timer { id: copiedTimer; interval: 1500; onTriggered: bar.replyCopied = false }
  // The microphone (Hearing.qml), where this computer can recognise speech: while it records for this bar, the bar is its.
  property var ear: null
  readonly property bool speaking: ear !== null && ear.owner === bar && ear.stage !== ""
  readonly property bool hears: ear !== null && ear.able && input.text === "" && canSend
  onVisibleChanged: if (!visible) ear?.leaves(bar)
  Component.onDestruction: ear?.leaves(bar)
  Connections {
    target: bar.ear
    function onHeard(owner, words, edit) {
      if (owner !== bar) return;
      if (!edit && bar.send(words)) { bar.settleSuggestions(); return; }
      input.text = words;
      input.cursorPosition = input.length;
      input.forceActiveFocus();
    }
  }
  function clear() { input.clear(); taken = ({}); recallAt = -1; }
  function focusInput() { input.forceActiveFocus(); }

  // The newest image in the folders not yet taken this turn, as a URL; "" when none is left.
  function nextImage() {
    let best = "", bestAt = -1;
    for (let d = 0; d < folders.count; d++) {
      const m = folders.objectAt(d);
      if (!m) continue;
      for (let i = 0; i < Math.min(m.count, 60); i++) {
        const url = String(m.get(i, "fileUrl"));
        if (taken[url]) continue;
        const at = new Date(m.get(i, "fileModified")).getTime();
        if (at > bestAt) { best = url; bestAt = at; }
        break;
      }
    }
    return best;
  }
  function attachRecent() {
    const url = nextImage();
    if (url === "") { noted("no more recent images"); return; }
    const t = Object.assign({}, taken);
    t[url] = true;
    taken = t;
    attach([url]);
  }

  Instantiator {
    id: folders
    active: bar.visible
    model: active ? bar.imageDirs : []
    delegate: FolderListModel {
      required property var modelData
      folder: modelData
      nameFilters: ["*.png", "*.jpg", "*.jpeg", "*.webp", "*.gif"]
      showDirs: false
      sortField: FolderListModel.Time
    }
  }

  FileDialog {
    id: picker
    title: "Send to the terminal"
    fileMode: FileDialog.OpenFiles
    popupType: Popup.Item
    onAccepted: bar.attach(Array.from(selectedFiles))
  }

  // Six lines at most, whole ones; a longer draft scrolls inside its space.
  readonly property real most: 6 * input.contentHeight / Math.max(1, input.lineCount)
  readonly property bool full: input.lineCount > 6
  height: Math.max(oneLine, Math.ceil(Math.min(input.contentHeight, most)) + 26) + suggestTray
  // Shaped as the chat's composer is (Composer.qml).
  radius: Theme.consoleStyle ? 6 : Math.min(height / 2, Theme.barHeight / 2)
  // Solid: a longer draft lies over the grid's words (Jon, 2026-12-29).
  color: Theme.surface
  border.color: input.activeFocus ? Theme.action : Theme.rule
  border.width: 1

  component Glyph: Item {
    id: glyph
    property string d
    property color tint
    width: 20; height: 20
    Shape {
      width: 24; height: 24
      scale: glyph.width / 24
      transformOrigin: Item.TopLeft
      preferredRendererType: Shape.CurveRenderer
      ShapePath { fillColor: glyph.tint; strokeWidth: -1; strokeColor: "transparent"; PathSvg { path: glyph.d } }
    }
  }
  component Press: Rectangle {
    id: press
    property string d
    property color tint
    property bool active: true
    signal clicked()
    signal held()
    width: 34; height: 34; radius: Theme.consoleStyle ? 4 : 17
    anchors.bottom: parent.bottom
    anchors.bottomMargin: (Theme.barHeight - 34) / 2
    color: area.containsMouse && active ? Theme.rule : "transparent"
    Glyph { anchors.centerIn: parent; d: press.d; tint: press.tint }
    MouseArea { id: area; anchors.fill: parent; hoverEnabled: true; cursorShape: press.active ? Qt.PointingHandCursor : Qt.ArrowCursor; onClicked: if (press.active) press.clicked(); onPressAndHold: if (press.active) press.held() }
  }

  OfferStack {
    id: offerView
    visible: bar.suggestionShown && bar.stacked
    x: 10; y: 8
    width: bar.width - 20
    answers: bar.choices
    ink: Theme.surfaceInk
    muted: Theme.surfaceMuted
    accent: Theme.action
    onSend: words => bar.sendSuggestion(words)
    onEdit: words => bar.editSuggestion(words)
    onDismiss: bar.unfolded = false
  }
  SuggestionStrip {
    visible: bar.suggestionShown && !bar.stacked
    x: 12; y: 6
    width: bar.width - 24
    text: bar.suggestion
    ink: Theme.surfaceInk
    muted: Theme.surfaceMuted
    accent: Theme.action
    onAccent: Theme.actionInk
    onSend: bar.sendSuggestion()
    onEdit: bar.editSuggestion()
    onDismiss: bar.unfolded = false
  }

  Press {
    id: plus
    objectName: "terminalAttach"
    anchors.left: parent.left; anchors.leftMargin: 6
    d: "M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"
    tint: Theme.surfaceInk
    onClicked: attachMenu.open()
    onHeld: bar.attachRecent()
    AttachMenu { id: attachMenu; onScreenshot: bar.attachRecent(); onFiles: picker.open() }
  }
  ScrollView {
    id: scroll
    ScrollBar.horizontal.policy: ScrollBar.AlwaysOff
    anchors.left: plus.right; anchors.leftMargin: 6
    anchors.right: replyButton.visible ? replyButton.left : pencil.visible ? pencil.left : sendButton.left; anchors.rightMargin: 6
    anchors.top: parent.top; anchors.topMargin: bar.suggestTray + (bar.full ? 13 : 0); anchors.bottom: parent.bottom; anchors.bottomMargin: bar.full ? 13 : 0
    TextArea {
      id: input
      objectName: "terminalComposeField"
      placeholderText: bar.placeholder
      wrapMode: TextEdit.Wrap
      // Keep the space around the text inside the clickable field.
      padding: 0
      topPadding: bar.full ? 0 : 13; bottomPadding: topPadding
      font.family: Theme.lettering
      font.pixelSize: 15
      color: Theme.surfaceInk
      placeholderTextColor: Theme.surfaceMuted
      selectionColor: Qt.alpha(Theme.action, 0.35)
      background: null
      // Keep Escape out of the window shortcut so leave() returns focus to the grid.
      Keys.onShortcutOverride: event => { if (event.key === Qt.Key_Escape) event.accepted = true; }
      Keys.onPressed: event => {
        if (bar.appKey(event)) { event.accepted = true; return; }
        const mods = event.modifiers & (Qt.ControlModifier | Qt.ShiftModifier | Qt.AltModifier | Qt.MetaModifier);
        if (event.key === Qt.Key_Escape) { bar.unfolded = false; bar.leave(); event.accepted = true; return; }
        if (event.key === Qt.Key_Tab && mods === 0) { bar.toProgram(); event.accepted = true; return; }
        // Ctrl+G, as the pencil: shows and hides the suggestions, or asks for some; with Shift, others.
        if (event.key === Qt.Key_G && (mods & ~Qt.ShiftModifier) === Qt.ControlModifier && pencil.visible) { bar.usePencil((mods & Qt.ShiftModifier) !== 0); event.accepted = true; return; }
        // A suggestion over the empty box: Ctrl+Enter sends it, Right puts it in the box (keys.mjs suggestionStep).
        if (bar.suggestionShown && (event.key === Qt.Key_Return || event.key === Qt.Key_Enter || event.key === Qt.Key_Right)) {
          const step = KeyNav.suggestionStep(input.text, bar.choices[0] ?? bar.suggestion, event.key === Qt.Key_Right ? "right" : "enter",
            { ctrl: (mods & Qt.ControlModifier) !== 0, shift: (mods & Qt.ShiftModifier) !== 0, alt: (mods & Qt.AltModifier) !== 0, meta: (mods & Qt.MetaModifier) !== 0 });
          if (step === "send") { bar.sendSuggestion(); event.accepted = true; return; }
          if (step === "edit") { bar.editSuggestion(); event.accepted = true; return; }
        }
        if (bar.suggestionShown && event.key >= Qt.Key_1 && event.key <= Qt.Key_9) {
          const nth = KeyNav.offerStep(input.text, bar.choices, event.key - Qt.Key_0, { ctrl: mods === Qt.ControlModifier });
          if (nth >= 0) { bar.sendSuggestion(bar.choices[nth]); event.accepted = true; return; }
        }
        if ((event.key === Qt.Key_Up || event.key === Qt.Key_Down) && mods === 0 && bar.history.length > 0) {
          const r = KeyNav.recallStep(input.text, input.cursorPosition, bar.history, bar.recallAt, event.key === Qt.Key_Up);
          bar.recallAt = r.at;
          if (r.text !== null) { input.text = r.text; input.cursorPosition = input.length; event.accepted = true; return; }
        }
        if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
          if (mods === Qt.ShiftModifier || mods === Qt.AltModifier) { input.insert(input.cursorPosition, "\n"); event.accepted = true; return; }
          if (mods === 0) { if (input.text.trim() !== "") bar.settleSuggestions(); if (bar.send(input.text)) bar.clear(); event.accepted = true; return; }
        }
        // A screenshot or copied files on the clipboard go to the terminal; words paste here as usual.
        const pasting = (event.key === Qt.Key_V && (mods === Qt.ControlModifier || mods === Qt.MetaModifier)) || (event.key === Qt.Key_Insert && mods === Qt.ShiftModifier);
        if (pasting && bar.pasteFiles()) { event.accepted = true; return; }
        if (event.key === Qt.Key_V && mods === Qt.MetaModifier) { input.paste(); event.accepted = true; }
      }
    }
  }

  ReplyButton {
    id: replyButton
    objectName: "terminalReply"
    visible: bar.reply !== "" && input.text === "" && !bar.speaking
    verb: bar.replyVerb
    copied: bar.replyCopied
    ink: Theme.surfaceMuted
    anchors.right: pencil.visible ? pencil.left : sendButton.left; anchors.rightMargin: 2
    anchors.bottom: parent.bottom; anchors.bottomMargin: (Theme.barHeight - 34) / 2
    onCopy: bar.copyReply()
    onHear: bar.hearReply()
  }
  // What to say next (Prompts.qml).
  PromptPencil {
    id: pencil
    objectName: "terminalPrompts"
    prompts: bar.prompts
    visible: bar.prompting || bar.waiting
    shown: bar.suggestionShown
    onAgain: bar.usePencil(true)
    waiting: bar.folded
    ink: Theme.surfaceMuted
    accent: Theme.action
    anchors.right: sendButton.left; anchors.rightMargin: 2
    anchors.bottom: parent.bottom; anchors.bottomMargin: (Theme.barHeight - 36) / 2
    onPressed: { bar.usePencil(false); input.forceActiveFocus(); }
  }
  Rectangle {
    id: sendButton
    objectName: "terminalSend"
    readonly property bool ready: bar.canSend && input.text.trim() !== ""
    // With nothing written it is the microphone, as on the phone.
    readonly property bool mic: bar.hears && !ready
    Accessible.role: Accessible.Button; Accessible.name: mic ? "Speak" : "Send"
    ToolTip.text: bar.ear?.noticeFor === bar ? bar.ear.notice : "Speak"
    ToolTip.visible: mic && (sendArea.containsMouse || bar.ear?.noticeFor === bar)
    anchors.right: parent.right; anchors.rightMargin: 6
    anchors.bottom: parent.bottom; anchors.bottomMargin: (Theme.barHeight - 34) / 2
    width: 34; height: 34; radius: Theme.consoleStyle ? 4 : 17
    color: ready ? Theme.action : Qt.alpha(Theme.surfaceInk, 0.08)
    Glyph {
      anchors.centerIn: parent
      d: sendButton.mic ? "M12 14c1.66 0 2.99-1.34 2.99-3L15 5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z" : "M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z"
      tint: sendButton.ready ? Theme.actionInk : Theme.surfaceMuted
    }
    MouseArea {
      id: sendArea
      anchors.fill: parent; hoverEnabled: true
      cursorShape: sendButton.ready || sendButton.mic ? Qt.PointingHandCursor : Qt.ArrowCursor
      onClicked: if (sendButton.mic) bar.ear.start(bar); else if (sendButton.ready) { bar.settleSuggestions(); if (bar.send(input.text)) bar.clear(); }
    }
  }

  Rectangle {
    visible: bar.speaking
    anchors.fill: parent; radius: bar.radius; color: Theme.surface
    border.color: Theme.action; border.width: 1
    MicRow {
      anchors.left: parent.left; anchors.right: parent.right; anchors.bottom: parent.bottom; height: Theme.barHeight
      ear: bar.ear; visible: bar.speaking
      ink: Theme.surfaceInk; muted: Theme.surfaceMuted; accent: Theme.action; onAccent: Theme.actionInk
      onVisibleChanged: if (!visible) input.forceActiveFocus()
    }
  }
}
