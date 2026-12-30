// The user's balloon: Enter steers, Shift+Enter queues, Alt+Enter adds a line, Ctrl+C with nothing selected stops June.
// `send(text, followUp)` returns whether the words went (or were dropped as empty); the balloon clears only then.
// Pictures and files ride along (attach.mjs): Ctrl+V or Shift+Insert attaches a screenshot or copied files, else pastes
// words; + (Shift+Tab in the words reaches it, Return or Space opens it) offers the newest screenshot or files, holding
// it takes the screenshot at once, and Ctrl+I and Ctrl+O in the words do either; what is attached shows above the words: a picture opens in PREVIEW, and its ✕, or a file, is removed with a
// click. As a task's reply (`memo`), Ctrl+C copies.
import QtQuick
import QtQuick.Controls
import QtQml.Models
import QtQuick.Shapes
import Qt.labs.folderlistmodel
import "keys.mjs" as KeyNav
import "flags.mjs" as Flags
import "sounds.mjs" as Sounds

Rectangle {
  id: composer

  property var voice: null
  // Workshop Radio (Radio.qml), where this bar can turn it on.
  property var radio: null
  // How much sounds in the living comic (shell.qml livingSounds), for the speaker's menu: null where she is not shown so.
  property var sounds: null
  signal soundsPicked(string level)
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
  // Messages this answers (flags.mjs), and how one is let go.
  property var flags: []
  property var unflag: id => {}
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
  property string placeholder: (Theme.consoleStyle ? "› " : "") + (flags.length === 1 ? "answer " + (flags[0].name === "Me" ? "it" : flags[0].name) + "…" : flags.length > 1 ? "answer all " + flags.length + "…" : Theme.consoleStyle ? "message june" : "to june…")
  property bool selected: false
  property bool canAttach: true
  // The newest picture in IMAGEDIRS not yet taken since the attachments last emptied, as the terminal's bar has it
  // (TerminalCompose.qml; Jon, 2026-12-14): each time reaches one further back, and RECENT takes its URL. Without
  // RECENT + only picks files.
  property var imageDirs: []
  property var recent: null
  // Said when there is none left to take.
  property var noted: (words) => {}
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
    if (!recent) return;
    if (url === "") { noted("no more recent pictures"); return; }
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

  // The microphone (Hearing.qml), where this computer can recognise speech: while it records for this bar, the bar is its.
  property var ear: null
  readonly property bool speaking: ear !== null && ear.owner === composer && ear.stage !== ""
  readonly property bool hears: ear !== null && ear.able && input.text === "" && enabled
  onVisibleChanged: if (!visible) ear?.leaves(composer)
  Component.onDestruction: ear?.leaves(composer)
  Connections {
    target: composer.ear
    function onHeard(owner, words, edit) {
      if (owner !== composer) return;
      if (!edit && !composer.memo && composer.send(words, false, true)) { composer.putAway = composer.suggestion; return; }
      input.text = words;
      // A task's page sends what its box holds.
      if (!edit && composer.memo) { composer.send(words, false); return; }
      input.cursorPosition = input.length;
      input.forceActiveFocus();
    }
  }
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
  // SUGGESTIONS are the answers to a question, when there are several, or June asks it (OfferStack.qml).
  property var suggestions: []
  // The question they answer: another one is offered afresh, whatever was put away before.
  property string turn: ""
  onTurnChanged: putAway = ""
  property string suggestion: ""
  property string putAway: ""
  // Those the user asked for with the pencil (Prompts.qml), which answer what is marked as well. They come first.
  property var prompts: null
  readonly property bool prompted: prompts !== null && prompts.texts.length > 0
  readonly property bool prompting: prompts !== null && prompts.able && !memo && !speaking && input.text === "" && attachments.length === 0 && enabled
  readonly property var choices: prompted ? prompts.texts : suggestions
  readonly property bool stacked: choices.length > 0
  readonly property bool suggestionShown: (prompted || suggestion !== "" && suggestion !== putAway && flags.length === 0) && input.text === "" && attachments.length === 0 && enabled
  function dismissSuggestions() { if (prompted) prompts.drop(); else putAway = suggestion; }
  function sendSuggestion(words) {
    putAway = suggestion;
    input.text = words ?? choices[0] ?? suggestion;
    recallAt = -1;
    if (send(input.text, false)) input.clear();
  }
  function editSuggestion(words) {
    input.text = words ?? choices[0] ?? suggestion;
    input.cursorPosition = input.length;
    input.forceActiveFocus();
  }
  readonly property real suggestTray: !suggestionShown ? 0 : stacked ? offerView.implicitHeight + 12 : 42
  readonly property real flagTray: flags.length > 0 ? 42 : 0
  readonly property real tray: (attachments.length > 0 ? 54 : 0) + flagTray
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

  OfferStack {
    id: offerView
    visible: composer.suggestionShown && composer.stacked
    // Under what they answer.
    x: 12; y: 10 + composer.flagTray
    width: composer.width - 24
    answers: composer.choices
    onSend: words => composer.sendSuggestion(words)
    onEdit: words => composer.editSuggestion(words)
    onDismiss: composer.dismissSuggestions()
  }
  SuggestionStrip {
    visible: composer.suggestionShown && !composer.stacked
    x: 14; y: 8
    width: composer.width - 28
    text: composer.suggestion
    onSend: composer.sendSuggestion()
    onEdit: composer.editSuggestion()
    onDismiss: composer.putAway = composer.suggestion
  }

  // What it answers, one chip each; one pressed is let go.
  ListView {
    id: flagView
    visible: composer.flags.length > 0
    x: 26; y: 8
    width: composer.width - 52; height: 30
    orientation: ListView.Horizontal
    spacing: 6
    clip: true
    model: composer.flags
    onCountChanged: positionViewAtEnd()
    delegate: Rectangle {
      id: chip
      required property var modelData
      required property int index
      height: 30; radius: 6
      width: Math.min(flagWords.implicitWidth + 52, flagView.count === 1 ? flagView.width : 230)
      color: Theme.noteFill; border.color: Theme.noteLine; border.width: 1.5
      StageGlyph { x: 8; anchors.verticalCenter: parent.verticalCenter; kind: "flag"; span: 13; ink: Theme.accent }
      Text {
        id: flagWords
        x: 27; anchors.verticalCenter: parent.verticalCenter
        width: Math.min(implicitWidth, chip.width - 50)
        elide: Text.ElideRight; textFormat: Text.StyledText; maximumLineCount: 1
        text: "<b>" + chip.modelData.name.replace(/[<&]/g, "") + "</b> " + chip.modelData.text.slice(0, 160).replace(/&/g, "&amp;").replace(/</g, "&lt;")
        font.family: Theme.caption; font.pixelSize: 13; color: Theme.noteInk
      }
      Text { anchors.right: parent.right; anchors.rightMargin: 7; anchors.verticalCenter: parent.verticalCenter; text: "✕"; font.pixelSize: 12; color: Theme.noteLine }
      MouseArea {
        objectName: "composerUnflag" + index
        anchors.fill: parent; cursorShape: Qt.PointingHandCursor
        Accessible.role: Accessible.Button; Accessible.name: "Stop answering " + chip.modelData.name + ": " + chip.modelData.text.slice(0, 60)
        Accessible.onPressAction: composer.unflag(chip.modelData.id)
        onClicked: composer.unflag(chip.modelData.id)
      }
    }
  }

  // Attached pictures as thumbnails and files by name, above the words.
  ListView {
    id: shelfView
    visible: composer.attachments.length > 0
    x: 26; y: 10 + composer.flagTray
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

  // Attach: the phone's 36-pixel button at the bar's last line, with its menu, and held, the newest screenshot. A named
  // button for screen readers, reached by Shift+Tab from the words (Tab or Shift+Tab goes back), opened by Return or
  // Space as well as a click.
  Item {
    id: plus
    objectName: "composerAttach"
    function offer() { if (composer.hasRecent) attachMenu.open(); else composer.pick(); }
    visible: composer.canAttach
    x: 5
    width: 36; height: 36
    anchors.bottom: parent.bottom; anchors.bottomMargin: 5
    activeFocusOnTab: visible
    Accessible.role: Accessible.Button
    Accessible.name: composer.hasRecent ? "Attach" : "Attach files"
    Accessible.description: composer.hasRecent ? "The newest screenshot, Ctrl+I while writing, or files, Ctrl+O" : "Pick files to send with this, or press Ctrl+O while writing"
    Accessible.onPressAction: plus.offer()
    Keys.onPressed: event => {
      if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter || event.key === Qt.Key_Space) { plus.offer(); event.accepted = true; }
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
    MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: plus.offer(); onPressAndHold: composer.attachRecent() }
    AttachMenu { id: attachMenu; onScreenshot: composer.attachRecent(); onFiles: composer.pick() }
  }
  Item {
    id: micButton
    objectName: "composerMic"
    visible: composer.hears
    width: 36; height: 36
    anchors.right: parent.right; anchors.rightMargin: voiceButton.visible ? 41 : 5
    anchors.bottom: parent.bottom; anchors.bottomMargin: 5
    Accessible.role: Accessible.Button
    Accessible.name: "Speak"
    Accessible.onPressAction: composer.ear.start(composer)
    ToolTip.text: composer.ear?.noticeFor === composer ? composer.ear.notice : "Speak"
    ToolTip.visible: micArea.containsMouse || composer.ear?.noticeFor === composer
    Shape {
      anchors.centerIn: parent
      width: 24; height: 24
      scale: 0.85
      preferredRendererType: Shape.CurveRenderer
      ShapePath { strokeWidth: -1; fillColor: micArea.containsMouse ? Theme.accent : Theme.muted; PathSvg { path: "M12 14c1.66 0 2.99-1.34 2.99-3L15 5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z" } }
    }
    MouseArea { id: micArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: composer.ear.start(composer) }
  }

  // What to say next: a pencil, writing while June's daemon thinks of it.
  Item {
    id: promptButton
    objectName: "composerPrompts"
    readonly property bool busy: composer.prompts?.asking === true
    visible: composer.prompting
    width: 36; height: 36
    anchors.right: parent.right; anchors.rightMargin: 5 + (voiceButton.visible ? 36 : 0) + (micButton.visible ? 36 : 0)
    anchors.bottom: parent.bottom; anchors.bottomMargin: 5
    Accessible.role: Accessible.Button
    Accessible.name: "Suggest what to say"
    Accessible.description: composer.flags.length > 0 ? "Answers to the marked messages, or press Ctrl+G" : "Messages to send June next, or press Ctrl+G"
    Accessible.onPressAction: composer.prompts.ask()
    ToolTip.text: busy ? "Thinking of something to say" : composer.prompted ? "Suggest others" : composer.flags.length > 0 ? "Suggest an answer" : "Suggest what to say"
    ToolTip.visible: promptArea.containsMouse
    Shape {
      id: pencil
      anchors.centerIn: parent
      width: 24; height: 24
      scale: 0.8
      preferredRendererType: Shape.CurveRenderer
      ShapePath { strokeWidth: -1; fillColor: promptArea.containsMouse || promptButton.busy ? Theme.accent : Theme.muted; PathSvg { path: "M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" } }
      transform: Translate { id: stroke }
      SequentialAnimation {
        running: promptButton.busy && promptButton.visible
        loops: Animation.Infinite
        onRunningChanged: if (!running) { stroke.x = 0; pencil.rotation = 0; }
        ParallelAnimation {
          NumberAnimation { target: stroke; property: "x"; from: -3; to: 3; duration: 420; easing.type: Easing.InOutSine }
          SequentialAnimation { loops: 3; NumberAnimation { target: pencil; property: "rotation"; to: 9; duration: 70 } NumberAnimation { target: pencil; property: "rotation"; to: -9; duration: 70 } }
        }
        NumberAnimation { target: stroke; property: "x"; to: -3; duration: 200; easing.type: Easing.InOutSine }
      }
    }
    MouseArea { id: promptArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: { composer.prompts.ask(); input.forceActiveFocus(); } }
  }

  Button {
    id: voiceButton
    objectName: "composerVoice"
    visible: composer.voice?.supported === true
    enabled: composer.voice?.status.canSave === true
    anchors.right: parent.right
    anchors.rightMargin: 5
    anchors.bottom: parent.bottom
    anchors.bottomMargin: 5
    width: 36; height: 36
    padding: 0
    // A picture for each way (Jon, 2026-12-29: the names ran out of the bar): no sound, one wave, two, or struck out.
    readonly property bool lost: composer.voice?.status.state === "unavailable"
    text: composer.voice?.status.mode === "all" ? "Read all" : composer.voice?.automatic ? "Filtered" : "Manual"
    Accessible.name: text + ", " + (composer.voice?.output ?? "")
    ToolTip.text: (lost ? "Unavailable" : text) + " · " + (composer.voice?.output ?? "") + (enabled ? "" : " · Manual only")
    ToolTip.visible: hovered || activeFocus
    background: Rectangle {
      radius: Theme.consoleStyle ? 4 : 18
      color: voiceButton.hovered ? Theme.rule : "transparent"
      border.width: voiceButton.activeFocus ? 1 : 0
      border.color: Theme.accent
    }
    contentItem: Item {
      Shape {
        anchors.centerIn: parent
        width: 24; height: 24
        scale: 0.85
        preferredRendererType: Shape.CurveRenderer
        ShapePath {
          strokeWidth: -1
          fillColor: voiceButton.hovered || composer.voice?.automatic && !voiceButton.lost ? Theme.accent : Theme.muted
          PathSvg {
            path: "M3 9v6h4l5 5V4L7 9H3z" + (voiceButton.lost ? "M20.6 8 L22 9.4 L19.4 12 L22 14.6 L20.6 16 L18 13.4 L15.4 16 L14 14.6 L16.6 12 L14 9.4 L15.4 8 L18 10.6z"
              : (composer.voice?.automatic ? "M16.5 12c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z" : "")
              + (composer.voice?.status.mode === "all" ? "M14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z" : ""))
          }
        }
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
      MenuSeparator { visible: composer.sounds !== null; height: visible ? implicitHeight : 0 }
      ButtonGroup { buttons: [soundsOff, soundsClicks, soundsAnswers, soundsAll] }
      MenuItem { id: soundsOff; visible: composer.sounds !== null; height: visible ? implicitHeight : 0; text: "Sounds · " + Sounds.NAMES.off; checkable: true; checked: composer.sounds === "off"; onTriggered: composer.soundsPicked("off") }
      MenuItem { id: soundsClicks; visible: composer.sounds !== null; height: visible ? implicitHeight : 0; text: "Sounds · " + Sounds.NAMES.clicks; checkable: true; checked: composer.sounds === "clicks"; onTriggered: composer.soundsPicked("clicks") }
      MenuItem { id: soundsAnswers; visible: composer.sounds !== null; height: visible ? implicitHeight : 0; text: "Sounds · " + Sounds.NAMES.answers; checkable: true; checked: composer.sounds === "answers"; onTriggered: composer.soundsPicked("answers") }
      MenuItem { id: soundsAll; visible: composer.sounds !== null; height: visible ? implicitHeight : 0; text: "Sounds · " + Sounds.NAMES.everything; checkable: true; checked: composer.sounds === "everything"; onTriggered: composer.soundsPicked("everything") }
      MenuSeparator { visible: radioItem.visible; height: visible ? implicitHeight : 0 }
      MenuItem { id: radioItem; visible: composer.radio?.able === true; height: visible ? implicitHeight : 0; text: composer.radio?.mine ? "Turn Workshop Radio off" : composer.radio?.on ? "Workshop Radio · listen here" : "Workshop Radio"; onTriggered: if (composer.radio.mine) composer.radio.off(); else composer.radio.start(false) }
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
    anchors.leftMargin: composer.canAttach ? 5 + 36 + 6 : 18
    anchors.rightMargin: (voiceButton.visible ? 46 : 18) + (micButton.visible ? 36 : 0) + (promptButton.visible ? 36 : 0)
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
        // Ctrl+G: suggestions of what to say, as the pencil; others each press.
        if (event.key === Qt.Key_G && (event.modifiers & Qt.ControlModifier) && composer.prompting) { composer.prompts.ask(); event.accepted = true; return; }
        // Backspace before any words takes the last file off, then the last message it answers.
        if (event.key === Qt.Key_Backspace && input.text === "" && composer.attachments.length > 0) { composer.unattach(composer.attachments.length - 1); event.accepted = true; return; }
        if (event.key === Qt.Key_Backspace && input.text === "" && composer.flags.length > 0) { composer.unflag(composer.flags[composer.flags.length - 1].id); event.accepted = true; return; }
        // Ctrl+V, or Shift+Insert (keyd sends it for Super+V on Jon's desktops).
        if ((event.key === Qt.Key_V && (event.modifiers & Qt.ControlModifier)) || (event.key === Qt.Key_Insert && (event.modifiers & Qt.ShiftModifier))) {
          composer.paste(() => input.paste());
          event.accepted = true;
          return;
        }
        // A suggestion over the empty box: Ctrl+Enter sends it, Right puts it in the box (keys.mjs suggestionStep).
        if (composer.suggestionShown && (event.key === Qt.Key_Return || event.key === Qt.Key_Enter || event.key === Qt.Key_Right)) {
          const step = KeyNav.suggestionStep(input.text, composer.choices[0] ?? composer.suggestion, event.key === Qt.Key_Right ? "right" : "enter",
            { ctrl: (event.modifiers & Qt.ControlModifier) !== 0, shift: (event.modifiers & Qt.ShiftModifier) !== 0, alt: (event.modifiers & Qt.AltModifier) !== 0, meta: (event.modifiers & Qt.MetaModifier) !== 0 });
          if (step === "send") { composer.sendSuggestion(); event.accepted = true; return; }
          if (step === "edit") { composer.editSuggestion(); event.accepted = true; return; }
        }
        if (composer.suggestionShown && event.key >= Qt.Key_1 && event.key <= Qt.Key_9) {
          const nth = KeyNav.offerStep(input.text, composer.choices, event.key - Qt.Key_0,
            { ctrl: (event.modifiers & Qt.ControlModifier) !== 0, shift: (event.modifiers & Qt.ShiftModifier) !== 0, alt: (event.modifiers & Qt.AltModifier) !== 0, meta: (event.modifiers & Qt.MetaModifier) !== 0 });
          if (nth >= 0) { composer.sendSuggestion(composer.choices[nth]); event.accepted = true; return; }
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

  Rectangle {
    visible: composer.speaking
    anchors.fill: parent; radius: composer.radius; color: Theme.surface
    border.color: Theme.accent; border.width: 1.5
    MicRow { anchors.left: parent.left; anchors.right: parent.right; anchors.bottom: parent.bottom; height: Theme.barHeight; ear: composer.ear; visible: composer.speaking; onVisibleChanged: if (!visible) input.forceActiveFocus() }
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
