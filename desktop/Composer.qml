// The user's balloon: Enter steers, Shift+Enter queues, Alt+Enter adds a line, Ctrl+C with nothing selected stops June.
// `send(text, followUp)` returns whether the words went (or were dropped as empty); the balloon clears only then.
// Pictures and files ride along (attach.mjs): Ctrl+V or Shift+Insert attaches a screenshot or copied files, else pastes
// words; + (or Ctrl+O in the words; Shift+Tab there reaches the +, which Return or Space opens) picks
// files; what is attached shows above the words: a picture opens in PREVIEW, and its ✕, or a file, is removed with a
// click. As a task's reply (`memo`), Ctrl+C copies.
import QtQuick
import QtQuick.Controls
import QtQml.Models
import QtQuick.Shapes
import Qt.labs.folderlistmodel
import "keys.mjs" as KeyNav

Rectangle {
  id: composer

  property var voice: null
  property var send: (text, followUp) => true
  property var stop: () => {}
  property alias text: input.text
  // The one draft every compose bar shares (shell.qml `draft`, kept on disk by DraftKeeper.qml): this bar shows it,
  // and what is typed here goes back through `setDraft`, so live June, the strip and the strip window hold the same words.
  property string draft: ""
  property var setDraft: null
  onDraftChanged: showDraft()
  Component.onCompleted: showDraft()
  function showDraft() {
    if (input.text === draft) return;
    input.text = draft;
    input.cursorPosition = input.length;
  }
  // What waits for the next message ({ kind, name, mimeType, data }), how to drop one, attach the clipboard (calling
  // `fallback` to paste words when it holds no picture or file), and pick files.
  property var attachments: []
  property var unattach: (index) => {}
  // The window's Preview.qml, or anything with its open, show, close, next and previous: a picture about to be sent opens in it (Jon, 2026-12-28).
  property var preview: null
  function lookAt(index) {
    const pictures = attachments.filter(a => a.kind === "picture"), at = pictures.indexOf(attachments[index]);
    const set = pictures.map(a => ({ kind: "picture", name: a.name, url: "data:" + a.mimeType + ";base64," + a.data }));
    if (preview && at >= 0) preview.show(Object.assign({ set: set, at: at }, set[at]));
  }
  property var paste: (fallback) => fallback()
  property var pick: () => {}
  // Tab and Esc in the text box: both drop from Insert to Normal mode.
  property var tabAction: null
  property var escAction: null
  // True when the host window is in NORMAL mode: the caret and border dim; no badge says so, since a bar without the
  // keys is NORMAL (Jon, 2026-12-10).
  property bool normalMode: false
  // A task's reply in Dialog (TaskDetail.qml): its own placeholder, the keyboard's selection marked
  // on its edge, and + only where files can be read (CANATTACH).
  property bool memo: false
  property string placeholder: Theme.consoleStyle ? "› message june" : "to june…"
  property bool selected: false
  property bool canAttach: true
  // The newest picture in IMAGEDIRS not yet taken since the attachments last emptied, as the terminal's bar has it
  // (TerminalCompose.qml; Jon, 2026-12-14): each press reaches one further back, and RECENT takes its URL. Without
  // RECENT the button is not drawn.
  property var imageDirs: []
  property var recent: null
  property var taken: ({})
  // What was said before, newest first: Up in the empty box brings back the one before, Down the one after, and Down
  // past the newest empties it again. A recalled one edited stays as written.
  property var history: []
  property int recallAt: -1
  // A thread read again keeps the place of the one recalled.
  onHistoryChanged: recallAt = recallAt >= 0 ? history.indexOf(input.text) : -1
  onAttachmentsChanged: if (attachments.length === 0) taken = ({})
  function nextImage() {
    let best = "", bestAt = -1;
    for (let d = 0; d < recentFolders.count; d++) {
      const m = recentFolders.objectAt(d);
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
    if (url === "" || !recent) return;
    const t = Object.assign({}, taken);
    t[url] = true;
    taken = t;
    recent(url);
  }
  readonly property bool hasRecent: canAttach && recent !== null && imageDirs.length > 0
  Instantiator {
    id: recentFolders
    active: composer.hasRecent && composer.visible
    model: active ? composer.imageDirs : []
    delegate: FolderListModel {
      required property var modelData
      folder: modelData
      nameFilters: ["*.png", "*.jpg", "*.jpeg", "*.webp", "*.gif"]
      showDirs: false
      sortField: FolderListModel.Time
    }
  }
  signal enteredInsert()

  function clear() { input.clear(); }
  function focusInput() { input.forceActiveFocus(); }
  function cursorToEnd() { input.cursorPosition = input.length; }
  function blurInput() { input.focus = false; }
  // Quick accent flash + micro-pop when Left Alt routes focus to an already-visible June window.
  property real flashStrength: 0
  function flash() { focusFlash.restart(); }
  SequentialAnimation {
    id: focusFlash
    NumberAnimation { target: composer; property: "flashStrength"; from: 0; to: 1; duration: 70; easing.type: Easing.OutCubic }
    PauseAnimation { duration: 60 }
    NumberAnimation { target: composer; property: "flashStrength"; from: 1; to: 0; duration: 380; easing.type: Easing.OutCubic }
  }
  transform: Scale {
    origin.x: composer.width / 2
    origin.y: composer.height / 2
    xScale: 1 + 0.018 * composer.flashStrength
    yScale: 1 + 0.06 * composer.flashStrength
  }

  // What the one answered will likely hear next (SuggestionStrip.qml), over the empty box: its words edit it, its arrow or
  // Ctrl+Enter send it, Right puts it in the box, ✕ puts it away for this turn (PUTAWAY), and typing ignores it.
  property string suggestion: ""
  property string putAway: ""
  readonly property bool suggestionShown: suggestion !== "" && suggestion !== putAway && input.text === "" && attachments.length === 0 && enabled
  function sendSuggestion() {
    putAway = suggestion;
    input.text = suggestion;
    recallAt = -1;
    if (send(input.text, false)) input.clear();
  }
  function editSuggestion() {
    input.text = suggestion;
    input.cursorPosition = input.length;
    input.forceActiveFocus();
  }
  readonly property real suggestTray: suggestionShown ? 42 : 0
  readonly property real tray: attachments.length > 0 ? 54 : 0
  // The phone's compose bar: Theme.barHeight for a line, as tall as the boards' section bars beside it, growing with
  // more; the section bars' fill and line, a pill.
  readonly property real words: Math.min(Math.max(Theme.barHeight, input.contentHeight + 24), 220)
  height: words + tray + suggestTray
  radius: Theme.consoleStyle ? 6 : Math.min(height / 2, Theme.barHeight / 2)
  color: Theme.surface
  // Its text field has the keys; a reply's page keeps the composer in view while it grows.
  readonly property bool fieldFocused: input.activeFocus
  border.color: selected || (!normalMode && input.activeFocus) ? Theme.accent : Theme.rule
  border.width: selected ? 2.5 : !normalMode && input.activeFocus ? 1.5 : 1
  clip: true

  SuggestionStrip {
    visible: composer.suggestionShown
    x: 14; y: 8
    width: composer.width - 28
    text: composer.suggestion
    onSend: composer.sendSuggestion()
    onEdit: composer.editSuggestion()
    onDismiss: composer.putAway = composer.suggestion
  }

  // Attached pictures as thumbnails and files by name, above the words.
  ListView {
    id: shelfView
    visible: composer.tray > 0
    x: 26; y: 10
    width: composer.width - 52; height: 40
    orientation: ListView.Horizontal
    spacing: 8
    model: composer.attachments
    delegate: Rectangle {
      required property var modelData
      required property int index
      height: 40
      width: (modelData.kind === "picture" ? 40 : Math.min(180, label.implicitWidth + 16)) + 22
      radius: 6
      color: Theme.noteFill
      border.color: Theme.noteLine; border.width: 1.5
      Image {
        visible: modelData.kind === "picture"
        x: 3; y: 3; width: 34; height: 34
        fillMode: Image.PreserveAspectCrop
        source: modelData.kind === "picture" ? "data:" + modelData.mimeType + ";base64," + modelData.data : ""
        sourceSize.width: 96
        asynchronous: true
      }
      Text {
        id: label
        visible: modelData.kind !== "picture"
        x: 8; anchors.verticalCenter: parent.verticalCenter
        width: Math.min(180, implicitWidth)
        elide: Text.ElideMiddle
        text: modelData.name
        font.family: Theme.caption; font.pixelSize: 13; color: Theme.noteInk
      }
      Text {
        anchors.right: parent.right; anchors.rightMargin: 6; anchors.verticalCenter: parent.verticalCenter
        text: "✕"; font.pixelSize: 13; color: Theme.noteLine
      }
      // The picture itself opens; the rest of the chip, and all of a file's, takes it off.
      MouseArea {
        objectName: "composerLook" + index
        visible: composer.preview !== null && modelData.kind === "picture"
        width: 40; height: parent.height
        cursorShape: Qt.PointingHandCursor
        Accessible.role: Accessible.Button; Accessible.name: "Preview " + modelData.name
        Accessible.onPressAction: composer.lookAt(index)
        onClicked: composer.lookAt(index)
      }
      MouseArea {
        objectName: "composerDrop" + index
        anchors { fill: parent; leftMargin: composer.preview !== null && modelData.kind === "picture" ? 40 : 0 }
        cursorShape: Qt.PointingHandCursor
        Accessible.role: Accessible.Button; Accessible.name: "Remove " + modelData.name
        Accessible.onPressAction: composer.unattach(index)
        onClicked: composer.unattach(index)
      }
    }
  }

  // Attach files from a picker: the phone's 36-pixel button at the bar's last line. A named button for screen readers,
  // reached by Shift+Tab from the words (Tab or Shift+Tab goes back), opened by Return or Space as well as a click.
  Item {
    id: plus
    objectName: "composerAttach"
    visible: composer.canAttach
    x: 5
    width: 36; height: 36
    anchors.bottom: parent.bottom; anchors.bottomMargin: 5
    activeFocusOnTab: visible
    Accessible.role: Accessible.Button
    Accessible.name: "Attach files"
    Accessible.description: "Pick files to send with this, or press Ctrl+O while writing"
    Accessible.onPressAction: composer.pick()
    Keys.onPressed: event => {
      if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter || event.key === Qt.Key_Space) { composer.pick(); event.accepted = true; }
      else if (event.key === Qt.Key_Tab || event.key === Qt.Key_Backtab) { input.forceActiveFocus(); event.accepted = true; }
    }
    Rectangle {
      visible: plus.activeFocus
      anchors.fill: parent; anchors.margins: 2
      radius: Theme.consoleStyle ? 4 : width / 2
      color: "transparent"
      border.color: Theme.accent; border.width: 1.5
    }
    Text {
      anchors.centerIn: parent
      text: "+"
      font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 22; color: plus.activeFocus ? Theme.accent : Theme.muted
    }
    MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: composer.pick() }
  }
  // The newest picture, one further back each press.
  Item {
    id: recentButton
    objectName: "composerRecentImage"
    visible: composer.hasRecent
    x: 5 + 36
    width: 36; height: 36
    anchors.bottom: parent.bottom; anchors.bottomMargin: 5
    Accessible.role: Accessible.Button
    Accessible.name: "Attach the newest picture"
    Accessible.onPressAction: composer.attachRecent()
    Shape {
      anchors.centerIn: parent
      width: 24; height: 24
      scale: 0.85
      ShapePath {
        strokeWidth: -1
        fillColor: recentArea.containsMouse ? Theme.accent : Theme.muted
        PathSvg { path: "M19 7v2.99s-1.99.01-2 0V7h-3s.01-1.99 0-2h3V2h2v3h3v2h-3zm-3 4V8h-3V5H5c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2v-8h-3zM5 19l3-4 2 3 3-4 4 5H5z" }
      }
    }
    MouseArea { id: recentArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: composer.attachRecent() }
  }

  Button {
    id: voiceButton
    objectName: "composerVoice"
    visible: composer.voice?.supported === true
    enabled: composer.voice?.status.canSave === true
    anchors.right: parent.right
    anchors.rightMargin: 5
    anchors.bottom: parent.bottom
    anchors.bottomMargin: (composer.words - height) / 2
    width: 104; height: 38
    text: composer.voice?.status.mode === "all" ? "Read all" : composer.voice?.automatic ? "Filtered" : "Manual"
    Accessible.name: text + ", " + (composer.voice?.output ?? "")
    ToolTip.text: (composer.voice?.output ?? "") + (enabled ? " · Choose speech mode" : " · Manual only")
    ToolTip.visible: hovered || activeFocus
    background: Rectangle {
      radius: Theme.consoleStyle ? 4 : 16
      color: voiceButton.hovered || composer.voice?.automatic ? Theme.rule : "transparent"
      border.width: voiceButton.activeFocus ? 1 : 0
      border.color: Theme.accent
    }
    contentItem: Column {
      Text {
        width: parent.width; text: voiceButton.text; font.family: Theme.lettering; font.pixelSize: 13
        color: Theme.balloonInk; horizontalAlignment: Text.AlignHCenter
      }
      Text {
        width: parent.width; text: composer.voice?.status.state === "unavailable" ? "Unavailable" : composer.voice?.output ?? ""
        font.pixelSize: 11; textFormat: Text.PlainText; elide: Text.ElideLeft
        color: Theme.balloonInk; horizontalAlignment: Text.AlignHCenter
      }
    }
    onClicked: {
      speechMenu.version = composer.voice.status.version;
      speechMenu.open();
    }
    Menu {
      id: speechMenu
      property string version: ""
      width: Math.min(290, composer.width)
      x: voiceButton.width - width
      y: -implicitHeight
      font.family: Theme.lettering
      font.pixelSize: 14
      Label {
        width: speechMenu.width - 4
        padding: 8
        text: composer.voice?.output ?? ""
        textFormat: Text.PlainText
        elide: Text.ElideRight
        font.bold: true
      }
      MenuSeparator {}
      MenuItem { text: "Manual"; checkable: true; autoExclusive: true; checked: composer.voice?.status.mode === "manual"; onTriggered: composer.voice.act("manual", undefined, speechMenu.version) }
      MenuItem { text: "Automatic · filtered"; checkable: true; autoExclusive: true; checked: composer.voice?.status.mode === "auto"; onTriggered: composer.voice.act("auto", undefined, speechMenu.version) }
      MenuItem { text: "Automatic · read everything"; checkable: true; autoExclusive: true; checked: composer.voice?.status.mode === "all"; onTriggered: composer.voice.act("all", undefined, speechMenu.version) }
      MenuSeparator { visible: kitVoice.visible; height: visible ? implicitHeight : 0 }
      ButtonGroup { buttons: [kitVoice, localVoice] }
      MenuItem { id: kitVoice; visible: composer.voice?.status.local === true; height: visible ? implicitHeight : 0; text: "Voice · kit"; checkable: true; checked: composer.voice?.status.engine !== "pocket"; onTriggered: composer.voice.act("kit", undefined, speechMenu.version) }
      MenuItem { id: localVoice; visible: kitVoice.visible; height: visible ? implicitHeight : 0; text: "Voice · this computer"; checkable: true; checked: composer.voice?.status.engine === "pocket"; onTriggered: composer.voice.act("pocket", undefined, speechMenu.version) }
      Connections {
        target: composer.voice
        function onStatusChanged() {
          if (speechMenu.visible && composer.voice.status.version !== speechMenu.version) speechMenu.close();
        }
      }
    }
  }

  ScrollView {
    anchors.fill: parent
    anchors.leftMargin: composer.canAttach ? 5 + 36 + (composer.hasRecent ? 36 : 0) + 6 : 18
    anchors.rightMargin: voiceButton.visible ? 114 : 18
    anchors.topMargin: composer.tray + composer.suggestTray
    ScrollBar.horizontal.policy: ScrollBar.AlwaysOff
    TextArea {
      id: input
      placeholderText: composer.placeholder
      wrapMode: TextEdit.Wrap
      padding: 0
      topPadding: 12
      bottomPadding: 12
      font.family: Theme.lettering
      font.pixelSize: 15
      color: Theme.balloonInk
      placeholderTextColor: Theme.consoleStyle || Theme.neon ? Theme.muted : "#9a958a"
      background: null
      onTextChanged: if (composer.setDraft && text !== composer.draft) composer.setDraft(text)
      onActiveFocusChanged: if (activeFocus && composer.normalMode) composer.enteredInsert()
      Keys.onPressed: event => {
        // A picture is open over the words: the keys are its own, and nothing is typed or sent under it.
        if (composer.preview?.open) {
          if (event.key === Qt.Key_Escape) composer.preview.close();
          else if (event.key === Qt.Key_Right || event.key === Qt.Key_PageDown) composer.preview.next();
          else if (event.key === Qt.Key_Left || event.key === Qt.Key_PageUp) composer.preview.previous();
          event.accepted = true;
          return;
        }
        if (event.key === Qt.Key_Tab && composer.tabAction) { composer.tabAction(); event.accepted = true; return; }
        // Shift+Tab: Backtab, or Tab with Shift as some seats send it.
        if ((event.key === Qt.Key_Backtab || (event.key === Qt.Key_Tab && (event.modifiers & Qt.ShiftModifier))) && plus.visible) { plus.forceActiveFocus(); event.accepted = true; return; }
        if (event.key === Qt.Key_Escape && composer.escAction) { composer.escAction(); event.accepted = true; return; }
        if (!composer.memo && event.key === Qt.Key_C && (event.modifiers & Qt.ControlModifier) && input.selectedText === "") {
          composer.stop();
          event.accepted = true;
          return;
        }
        // Ctrl+O: the + from the keyboard, where files can be attached.
        if (event.key === Qt.Key_O && (event.modifiers & Qt.ControlModifier) && composer.canAttach) {
          composer.pick();
          event.accepted = true;
          return;
        }
        // Ctrl+I: the newest picture, as its button; one further back each press.
        if (event.key === Qt.Key_I && (event.modifiers & Qt.ControlModifier) && composer.hasRecent) { composer.attachRecent(); event.accepted = true; return; }
        // Backspace before any words takes the last file off.
        if (event.key === Qt.Key_Backspace && input.text === "" && composer.attachments.length > 0) { composer.unattach(composer.attachments.length - 1); event.accepted = true; return; }
        // Ctrl+V, or Shift+Insert (keyd sends it for Super+V on Jon's desktops).
        if ((event.key === Qt.Key_V && (event.modifiers & Qt.ControlModifier)) || (event.key === Qt.Key_Insert && (event.modifiers & Qt.ShiftModifier))) {
          composer.paste(() => input.paste());
          event.accepted = true;
          return;
        }
        // A suggestion over the empty box: Ctrl+Enter sends it, Right puts it in the box (keys.mjs suggestionStep).
        if (composer.suggestionShown && (event.key === Qt.Key_Return || event.key === Qt.Key_Enter || event.key === Qt.Key_Right)) {
          const step = KeyNav.suggestionStep(input.text, composer.suggestion, event.key === Qt.Key_Right ? "right" : "enter",
            { ctrl: (event.modifiers & Qt.ControlModifier) !== 0, shift: (event.modifiers & Qt.ShiftModifier) !== 0, alt: (event.modifiers & Qt.AltModifier) !== 0, meta: (event.modifiers & Qt.MetaModifier) !== 0 });
          if (step === "send") { composer.sendSuggestion(); event.accepted = true; return; }
          if (step === "edit") { composer.editSuggestion(); event.accepted = true; return; }
        }
        // Up in the empty box, or on the first line of one recalled and unchanged; Down on its last line.
        if ((event.key === Qt.Key_Up || event.key === Qt.Key_Down) && !(event.modifiers & (Qt.ShiftModifier | Qt.ControlModifier | Qt.AltModifier)) && composer.history.length > 0) {
          const r = KeyNav.recallStep(input.text, input.cursorPosition, composer.history, composer.recallAt, event.key === Qt.Key_Up);
          composer.recallAt = r.at;
          if (r.text !== null) { input.text = r.text; input.cursorPosition = input.length; event.accepted = true; return; }
        }
        if (event.key !== Qt.Key_Return && event.key !== Qt.Key_Enter) return;
        if (event.modifiers & Qt.AltModifier) { input.insert(input.cursorPosition, "\n"); event.accepted = true; return; }
        composer.recallAt = -1;
        // Once something is sent, this turn's suggestion has had its answer, until the next turn brings another.
        if (input.text.trim() !== "") composer.putAway = composer.suggestion;
        if (composer.send(input.text, Boolean(event.modifiers & Qt.ShiftModifier))) input.clear();
        event.accepted = true;
      }
    }
  }

  // Eye-catching beacon rim and wash drawn over the bar during focusFlash.
  Rectangle {
    anchors.fill: parent
    radius: composer.radius
    visible: composer.flashStrength > 0.001
    color: Qt.alpha(Theme.accent, 0.28 * composer.flashStrength)
    border.color: Qt.alpha(Theme.accent, 0.95 * composer.flashStrength)
    border.width: 2.5
    z: 2
  }
}
