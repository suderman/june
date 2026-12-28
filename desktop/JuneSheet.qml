// June's pages, risen as a sheet from the chat masthead or her rail, one at a time by the shell's pageTab. Plans: what
// she is doing NOW, what she has PROMISED, the tasks she is WATCHING (each with its transport key) and her SCHEDULE
// (june-page.mjs tabs). Settings: the APPEARANCE (system, paper or neon, and the console style apart from it), THIS
// DEVICE's toggles, HER VOICE (VoiceSettings.qml), OTHER VOICES (CastSettings.qml) and HER FILES (Jon, 2026-12-15: settings were a scroll down her page, and the look switch sat in its
// head). A watched task opens on the floor; a file opens here, read-only or, for the ones the user may change, edited
// with care and saved only over the version they opened (src/june-page.ts). Each section folds from its rule; in normal
// mode j and k step through the stops, Enter opens, folds or switches, h and l fold and unfold or step the appearance,
// ] and [ go to the next and previous rule (handleKey).
import QtQuick
import QtQuick.Controls
import QtQuick.Shapes
import "june-page.mjs" as JunePageData

Sheet {
  id: sheet

  // The shell (shell.qml): pageTabs, pageTab, identity, junePage, look and scheme, and the calls that open and save.
  property var shell: null
  property bool editing: false

  readonly property var sections: shell?.pageTabs ?? []
  function section(id) { return sections.find(t => t.id === id) ?? ({ rows: [], count: 0, empty: "" }); }
  readonly property var file: shell?.identity ?? ({ name: "" })
  readonly property bool fileOpen: file.name !== ""
  readonly property var fileInfo: (shell?.junePage?.files ?? []).find(f => f.name === file.name) ?? ({ label: file.name, note: "", editable: false })
  // Which page shows: settings, or her plans.
  readonly property bool settingsMode: (shell?.pageTab ?? "") === "settings"
  // The colour scheme as the appearance switch names it: system follows the desktop; light and dark hold, the comic's
  // paper and neon.
  readonly property string appearance: (shell?.scheme ?? "system") === "system" ? "system" : Theme.dark ? "dark" : "light"

  open: (shell?.pageOpen ?? false) && (shell?.linked ?? false)
  // Put away from an identity file, it goes back to settings under it; from a page, back to the chat (Jon, 2026-12-10).
  onDismissed: if (shell) { if (fileOpen) shell.closeIdentity(); else shell.pageOpen = false; }
  onOpenChanged: {
    cursor = -1;
    if (open) list.contentY = 0;
    else { editing = false; if (shell && fileOpen) shell.closeIdentity(); }
  }
  // Switched between plans and settings while up: the other page from its top.
  onSettingsModeChanged: { cursor = -1; list.contentY = 0; if (shell && fileOpen) shell.closeIdentity(); }
  onFileOpenChanged: if (!fileOpen) editing = false
  // Set, not bound: typing or a cancel would break a binding, and the next file opened would show this one's words.
  readonly property string fileText: file.text ?? ""
  onFileTextChanged: text.text = fileText
  // A refused save keeps the words and the edit open.
  readonly property string fileNotice: file.notice ?? ""
  onFileNoticeChanged: if (fileNotice === "saved") editing = false

  // Folded sections by id, for this run of the client.
  property var folded: ({})
  function fold(id, shut) { const f = Object.assign({}, folded); f[id] = shut; folded = f; }
  // The keyboard's stops, in the order they show. Plans: each section's rule and, unfolded, its lines. Settings: the
  // appearance switch, the console style, then the device's rule, her voice's, the others' and her files.
  readonly property var navItems: {
    const out = [];
    if (settingsMode) {
      out.push({ kind: "look", id: "look" });
      out.push({ kind: "console", id: "console" });
      out.push({ kind: "section", id: "device" });
      if (voiced) out.push({ kind: "section", id: "voice" });
      if (cast) out.push({ kind: "section", id: "cast" });
      out.push({ kind: "section", id: "identity" });
      if (!folded.identity) (shell?.junePage?.files ?? []).forEach(f => out.push({ kind: "file", id: "identity", name: f.name }));
      return out;
    }
    for (const id of ["now", "promised", "watching", "schedule"]) {
      out.push({ kind: "section", id: id });
      if (!folded[id]) section(id).rows.forEach((r, i) => out.push({ kind: "row", id: id, index: i, row: r }));
    }
    return out;
  }
  // The daemon can change her voice (JuneVoice.qml).
  readonly property bool voiced: shell?.juneVoice?.supported === true
  // And the user's and the clankers' (CastSettings.qml).
  readonly property bool cast: (shell?.juneVoice?.cast ?? null) !== null
  // The keyboard's place, -1 until a key moves it, so the mouse alone never shows it.
  property int cursor: -1
  readonly property var current: cursor >= 0 && cursor < navItems.length ? navItems[cursor] : null
  function at(kind, id, index) { return current !== null && current.kind === kind && current.id === id && (index === undefined || current.index === index); }
  function nextStyle(step) {
    const looks = ["system", "light", "dark"];
    pickAppearance(looks[(looks.indexOf(appearance) + step + looks.length) % looks.length]);
  }
  function headerIndex(id) { return navItems.findIndex(x => x.kind === "section" && x.id === id); }
  function handleKey(ev) {
    if (!open || fileOpen || !ev || ev.ctrl || ev.alt) return false;
    const n = navItems.length;
    const c = current;
    if (ev.text === "j" || ev.key === "Down") { cursor = Math.min(n - 1, cursor + 1); return true; }
    if (ev.text === "k" || ev.key === "Up") { cursor = Math.max(0, cursor - 1); return true; }
    if (ev.text === "g") { cursor = 0; return true; }
    if (ev.text === "G") { cursor = n - 1; return true; }
    if (ev.text === "]" || ev.text === "[") {
      const heads = navItems.map((x, i) => x.kind === "section" ? i : -1).filter(i => i >= 0);
      cursor = ev.text === "[" ? (heads.slice().reverse().find(i => i < cursor) ?? heads[heads.length - 1]) : (heads.find(i => i > cursor) ?? heads[0]);
      return true;
    }
    if (c === null) return false;
    if (ev.key === "Return" || ev.key === "Space" || ev.text === "o") {
      if (c.kind === "look") nextStyle(1);
      else if (c.kind === "console") toggleConsole();
      else if (c.kind === "section") fold(c.id, !folded[c.id]);
      else if (c.kind === "row" && c.row.open?.task !== undefined) shell.openAgents(c.row.open.task);
      else if (c.kind === "file") shell.openIdentity(c.name);
      return true;
    }
    if (ev.text === "h" || ev.key === "Left") {
      if (c.kind === "look") nextStyle(-1);
      else if (c.kind === "console") { if (Theme.consoleStyle) toggleConsole(); }
      else { fold(c.id, true); cursor = headerIndex(c.id); }
      return true;
    }
    if (ev.text === "l" || ev.key === "Right") {
      if (c.kind === "look") nextStyle(1);
      else if (c.kind === "console") { if (!Theme.consoleStyle) toggleConsole(); }
      else if (c.kind === "section") fold(c.id, false);
      return true;
    }
    return false;
  }
  // Keeps ITEM, a stop the keyboard reached, in view.
  function ensureVisible(item) {
    const p = item.mapToItem(column, 0, 0);
    if (p.y < list.contentY) list.contentY = Math.max(0, p.y - 8);
    else if (p.y + item.height > list.contentY + list.height) list.contentY = Math.min(list.contentHeight - list.height, p.y + item.height - list.height + 8);
  }

  // System follows the desktop's light or dark; light and dark hold whatever it does. The console keeps its own switch.
  function pickAppearance(id) { if (shell) shell.scheme = id; }
  function toggleConsole() { if (shell) shell.look = shell.look === "console" ? "comic" : "console"; }

  // One line of a section, as a pad's row: a transport key in front, the title, then its detail and meta, and its time
  // at the right end, as the desk's rows have it (Jon, 2026-12-10).
  component Line: Item {
    id: line
    property var row: ({})
    property bool first: false
    property bool keyed: false
    property string trail: ""
    property bool selected: false
    onSelectedChanged: if (selected) sheet.ensureVisible(line)
    readonly property bool opens: row.open !== null && row.open !== undefined
    width: parent ? parent.width : 0
    implicitHeight: Math.max(40, words.implicitHeight + 16, trailText.visible ? trailText.implicitHeight + 24 : 0)
    Rectangle { visible: !line.first; x: 10; width: line.width - 20; height: 1; color: Theme.rule }
    Rectangle { anchors.fill: parent; anchors.margins: 2; radius: 3; visible: line.opens && hover.containsMouse && !line.selected; color: Qt.alpha(Theme.surfaceInk, 0.05) }
    Rectangle { anchors.fill: parent; anchors.margins: 2; radius: 4; visible: line.selected; color: Qt.alpha(Theme.accent, 0.12); border.color: Theme.accent }
    // A time, or a day and its time ("tomorrow 05:00"), wrapped on two lines when it must.
    Words {
      id: trailText
      visible: line.trail !== ""
      anchors.right: parent.right; anchors.rightMargin: 12; y: 12
      width: Math.min(implicitWidth, 96)
      horizontalAlignment: Text.AlignRight
      role: "number"; wrapMode: Text.Wrap; text: line.trail; color: Theme.surfaceMuted
    }
    // At the top of the title's capitals, as the boards' rows keep theirs (PadRow.qml).
    StateKey { id: key; visible: line.keyed; x: 10; y: Math.round(words.y + lineTitle.baselineOffset - lineMetrics.tightBoundingRect("H").height + 1); size: 22; orgState: line.row.state ?? ""; working: line.row.tone === "work" }
    FontMetrics { id: lineMetrics; font: lineTitle.font }
    Column {
      id: words
      x: line.keyed ? key.x + key.width + 10 : 12
      width: line.width - x - 12 - (trailText.visible ? trailText.width + 10 : 0)
      anchors.verticalCenter: parent.verticalCenter
      spacing: 1
      Words { id: lineTitle; width: parent.width; role: "row"; wrapMode: Text.Wrap; maximumLineCount: 3; elide: Text.ElideRight; text: line.row.title ?? ""; color: line.row.tone === "you" ? Theme.accent : Theme.surfaceInk }
      Words { visible: text !== ""; width: parent.width; role: "meta"; wrapMode: Text.Wrap; maximumLineCount: 4; elide: Text.ElideRight; text: line.row.detail ?? ""; color: Theme.surfaceInk }
      Words { visible: text !== ""; width: parent.width; role: "meta"; wrapMode: Text.Wrap; text: line.row.meta ?? ""; color: line.row.tone === "you" ? Theme.accent : line.row.tone === "work" ? Theme.tone("AUTO") : Theme.surfaceMuted }
    }
    MouseArea {
      id: hover
      anchors.fill: parent
      enabled: line.opens
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      onClicked: if (line.row.open.task !== undefined) sheet.shell.openAgents(line.row.open.task)
    }
  }

  // A section: its rule, then its lines on a pad, or what it says with none.
  component Part: Column {
    id: part
    property string sectionId: ""
    property string title: ""
    property bool keyed: false
    property bool timed: false
    readonly property var info: sheet.section(sectionId)
    readonly property bool shut: sheet.folded[sectionId] === true
    width: parent ? parent.width : 0
    spacing: 8
    SectionRule {
      id: partRule
      width: parent.width; text: part.title; alert: (part.info.you ?? 0) > 0
      collapsible: true; expanded: !part.shut
      selected: sheet.at("section", part.sectionId)
      onSelectedChanged: if (selected) sheet.ensureVisible(partRule)
      onClicked: sheet.fold(part.sectionId, !part.shut)
    }
    Words { visible: !part.shut && part.info.rows.length === 0; width: parent.width; leftPadding: 4; role: "meta"; wrapMode: Text.Wrap; text: part.info.empty; color: Theme.muted }
    Pad {
      visible: !part.shut && part.info.rows.length > 0
      Repeater {
        model: part.info.rows
        delegate: Line {
          required property var modelData
          required property int index
          // A schedule line's time is its lead, not its meta again.
          row: part.timed ? Object.assign({}, modelData, { meta: "" }) : modelData
          first: index === 0
          keyed: part.keyed
          trail: part.timed ? modelData.meta : ""
          selected: sheet.at("row", part.sectionId, index)
        }
      }
    }
  }

  Item {
    anchors.fill: parent

    Item {
      id: head
      width: parent.width
      height: 34
      Row {
        id: headTitle
        x: 4
        height: parent.height
        spacing: 8
        TabIcon { anchors.verticalCenter: parent.verticalCenter; width: 24; height: 24; kind: "chat"; on: true; ink: Theme.accent; paper: Theme.paper }
        Words { objectName: "junePageTitle"; anchors.verticalCenter: parent.verticalCenter; role: "masthead"; text: (Theme.consoleStyle ? "$ " : "") + (sheet.settingsMode ? "settings" : "plans"); color: Theme.pageInk }
      }
    }

    Flickable {
      id: list
      objectName: "junePageList"
      visible: !sheet.fileOpen
      anchors { left: parent.left; right: parent.right; top: head.bottom; bottom: parent.bottom; topMargin: 8 }
      contentHeight: column.implicitHeight + 16
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      Glide { view: list }
      ScrollBar.vertical: ScrollBar {}

      Column {
        id: column
        width: list.width - 10
        spacing: 16

        Part { visible: !sheet.settingsMode; sectionId: "now"; title: "NOW" }
        Part { visible: !sheet.settingsMode; sectionId: "promised"; title: "PROMISED · " + sheet.section("promised").rows.length + ((sheet.section("promised").you ?? 0) > 0 ? " · " + sheet.section("promised").you + " NEEDS YOU" : "") }
        Part { visible: !sheet.settingsMode; sectionId: "watching"; title: "WATCHING · " + sheet.section("watching").rows.length; keyed: true }
        Part { visible: !sheet.settingsMode; sectionId: "schedule"; title: "TIMERS"; timed: true }

        // The look: system, paper or neon, and the console apart, for a client call, in either light (Jon, 2026-12-15).
        Column {
          id: appearanceSection
          visible: sheet.settingsMode
          width: parent.width
          spacing: 10
          SectionRule { width: parent.width; text: "APPEARANCE" }
          Item {
            width: parent.width
            height: styleSwitch.height
            Rectangle {
              visible: sheet.at("look", "look")
              anchors.fill: styleSwitch; anchors.margins: -3
              radius: Theme.consoleStyle ? 0 : height / 2
              color: "transparent"
              border.color: Theme.accent; border.width: 2
            }
            SectionBar {
              id: styleSwitch
              objectName: "styleSwitch"
              x: 4
              width: Math.min(Theme.consoleStyle ? 330 : 300, parent.width - 8)
              sections: [{ id: "system", label: "system" }, { id: "light", label: Theme.consoleStyle ? "light" : "paper" }, { id: "dark", label: Theme.consoleStyle ? "dark" : "neon" }]
              current: sheet.appearance
              onPicked: id => sheet.pickAppearance(id)
            }
          }
          Words {
            width: parent.width; leftPadding: 4; role: "meta"; wrapMode: Text.Wrap; color: Theme.muted
            text: sheet.appearance === "system" ? "Follows the desktop, which is " + (Theme.dark ? "dark" : "light") + " now." : "Stays " + (Theme.dark ? "dark" : "light") + " whatever the desktop does."
          }
          Item {
            id: consoleRow
            width: parent.width
            height: consolePill.height + 8
            Rectangle {
              visible: sheet.at("console", "console")
              anchors.fill: consolePill; anchors.margins: -3
              radius: Theme.consoleStyle ? 0 : height / 2
              color: "transparent"
              border.color: Theme.accent; border.width: 2
            }
            Rectangle {
              id: consolePill
              objectName: "consoleSwitch"
              x: 4; y: 4
              width: consoleLabel.implicitWidth + 24
              height: 30
              radius: Theme.consoleStyle ? 0 : 15
              color: Theme.consoleStyle ? Theme.pageInk : "transparent"
              border.color: Theme.pageInk
              border.width: 2
              Text {
                id: consoleLabel
                anchors.centerIn: parent
                text: "console style"
                font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.button.size
                color: Theme.consoleStyle ? Theme.paper : Theme.pageInk
              }
              MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: sheet.toggleConsole() }
              Accessible.role: Accessible.CheckBox
              Accessible.checked: Theme.consoleStyle
              Accessible.name: "console style"
            }
            Words {
              anchors.left: consolePill.right; anchors.leftMargin: 12; anchors.right: parent.right
              anchors.verticalCenter: consolePill.verticalCenter
              role: "meta"; wrapMode: Text.Wrap; color: Theme.muted
              text: "plain text, no comic: for a client call"
            }
          }
        }

        Column {
          id: device
          visible: sheet.settingsMode
          width: parent.width
          spacing: 10
          SectionRule {
            id: deviceRule
            width: parent.width; text: "THIS DEVICE"
            collapsible: true; expanded: sheet.folded.device !== true
            selected: sheet.at("section", "device")
            onSelectedChanged: if (selected) sheet.ensureVisible(deviceRule)
            onClicked: sheet.fold("device", sheet.folded.device !== true)
          }
          DeviceSettings { visible: sheet.folded.device !== true; width: parent.width; shell: sheet.shell }
        }

        Column {
          visible: sheet.settingsMode && sheet.voiced
          width: parent.width
          spacing: 10
          SectionRule {
            id: voiceRule
            width: parent.width; text: "HER VOICE"
            collapsible: true; expanded: sheet.folded.voice !== true
            selected: sheet.at("section", "voice")
            onSelectedChanged: if (selected) sheet.ensureVisible(voiceRule)
            onClicked: sheet.fold("voice", sheet.folded.voice !== true)
          }
          VoiceSettings { visible: sheet.folded.voice !== true; width: parent.width; voice: sheet.shell?.juneVoice ?? null; shell: sheet.shell; onEscaped: sheet.forceActiveFocus() }
        }
        Column {
          visible: sheet.settingsMode && sheet.cast
          width: parent.width
          spacing: 10
          SectionRule {
            id: castRule
            width: parent.width; text: "OTHER VOICES"
            collapsible: true; expanded: sheet.folded.cast !== true
            selected: sheet.at("section", "cast")
            onSelectedChanged: if (selected) sheet.ensureVisible(castRule)
            onClicked: sheet.fold("cast", sheet.folded.cast !== true)
          }
          CastSettings { visible: sheet.folded.cast !== true; width: parent.width; voice: sheet.shell?.juneVoice ?? null }
        }

        // Her files: solid, the user's to edit; dashed, the ones she rewrites herself.
        Column {
          visible: sheet.settingsMode
          width: parent.width
          spacing: 8
          SectionRule {
            id: identityRule
            width: parent.width; text: "HER FILES"
            collapsible: true; expanded: sheet.folded.identity !== true
            selected: sheet.at("section", "identity")
            onSelectedChanged: if (selected) sheet.ensureVisible(identityRule)
            onClicked: sheet.fold("identity", sheet.folded.identity !== true)
          }
          Words { visible: sheet.folded.identity !== true && sheet.section("identity").rows.length === 0; leftPadding: 4; role: "meta"; text: sheet.section("identity").empty; color: Theme.muted }
          Grid {
            id: files
            visible: sheet.folded.identity !== true
            columns: Math.max(2, Math.min(5, Math.floor(width / 120)))
            width: parent.width
            spacing: 6
            readonly property real cell: (width - spacing * (columns - 1)) / columns
            Repeater {
              model: sheet.shell?.junePage?.files ?? []
              delegate: Item {
                id: tile
                required property var modelData
                objectName: "identity-" + modelData.name
                width: files.cell
                height: 44
                readonly property bool selected: sheet.at("file", "identity") && sheet.current.name === modelData.name
                onSelectedChanged: if (selected) sheet.ensureVisible(tile)
                Rectangle {
                  anchors.fill: parent
                  radius: Theme.consoleStyle ? 0 : 8
                  color: tile.selected ? Qt.alpha(Theme.accent, 0.12) : tileHover.containsMouse ? Qt.alpha(Theme.surfaceInk, 0.06) : Theme.surface
                  border.width: tile.selected ? 2 : tile.modelData.editable ? 1.5 : 0
                  border.color: tile.selected ? Theme.accent : Theme.rule
                }
                Shape {
                  visible: !tile.modelData.editable
                  anchors.fill: parent
                  ShapePath {
                    strokeColor: Theme.rule
                    strokeWidth: 1.5
                    strokeStyle: ShapePath.DashLine
                    dashPattern: [3, 3]
                    fillColor: "transparent"
                    PathRectangle { x: 0.75; y: 0.75; width: tile.width - 1.5; height: tile.height - 1.5; radius: Theme.consoleStyle ? 0 : 8 }
                  }
                }
                Column {
                  x: 8; anchors.verticalCenter: parent.verticalCenter
                  width: parent.width - 16
                  Words { width: parent.width; role: "number"; elide: Text.ElideRight; text: tile.modelData.label; color: Theme.pageInk }
                  Words { width: parent.width; role: "label"; font.letterSpacing: 0; elide: Text.ElideRight; text: tile.modelData.changed !== undefined ? JunePageData.when(tile.modelData.changed, sheet.shell.pageNow) : "not yet"; color: Theme.muted }
                }
                MouseArea { id: tileHover; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: sheet.shell.openIdentity(tile.modelData.name) }
              }
            }
          }
          Words { visible: sheet.folded.identity !== true && (sheet.shell?.junePage?.files ?? []).length > 0; leftPadding: 4; role: "meta"; text: "Solid: yours to edit. Dashed: she rewrites them."; color: Theme.muted }
        }
      }
    }

    // An identity file: read, or edited with care.
    Item {
      visible: sheet.fileOpen
      anchors { left: parent.left; right: parent.right; top: head.bottom; bottom: parent.bottom; margins: 6; topMargin: 10 }
      Row {
        id: fileHead
        width: parent.width
        spacing: 14
        Text {
          text: "‹ " + sheet.fileInfo.label
          font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.body.size
          color: Theme.pageInk
          MouseArea { anchors.fill: parent; anchors.margins: -4; cursorShape: Qt.PointingHandCursor; onClicked: sheet.shell.closeIdentity() }
        }
        Text {
          anchors.baseline: parent.children[0].baseline
          text: sheet.file.busy ? "…" : sheet.file.notice !== "" ? sheet.file.notice : sheet.editing ? "editing: saved only over the version you opened" : sheet.fileInfo.editable ? "" : "read-only"
          font.family: Theme.caption; font.pixelSize: Theme.type.meta.size
          color: sheet.file.notice !== "" && sheet.file.notice !== "saved" ? Theme.accent : Theme.muted
        }
      }
      Row {
        anchors.right: parent.right
        anchors.top: parent.top
        spacing: 14
        visible: sheet.fileInfo.editable && !sheet.file.truncated && !sheet.file.busy
        Text {
          text: sheet.editing ? "cancel" : "edit"
          font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.meta.size
          color: Theme.muted
          MouseArea {
            anchors.fill: parent; anchors.margins: -4; cursorShape: Qt.PointingHandCursor
            onClicked: { if (sheet.editing) text.text = sheet.fileText; sheet.editing = !sheet.editing; }
          }
        }
        Text {
          visible: sheet.editing
          text: "save"
          font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.meta.size
          color: Theme.accent
          MouseArea {
            anchors.fill: parent; anchors.margins: -4; cursorShape: Qt.PointingHandCursor
            onClicked: sheet.shell.saveIdentity(text.text)
          }
        }
      }
      Text {
        id: fileNote
        anchors.top: fileHead.bottom
        anchors.topMargin: 4
        width: parent.width
        text: sheet.fileInfo.note + (sheet.file.truncated ? " · showing the newest part of a long file" : "")
        wrapMode: Text.WordWrap
        font.family: Theme.caption; font.pixelSize: Theme.type.meta.size
        color: Theme.muted
      }
      ScrollView {
        anchors { left: parent.left; right: parent.right; top: fileNote.bottom; bottom: parent.bottom; topMargin: 10 }
        clip: true
        TextArea {
          id: text
          objectName: "identityText"
          readOnly: !sheet.editing
          wrapMode: TextEdit.Wrap
          selectByMouse: true
          font.family: "monospace"; font.pixelSize: Theme.type.meta.size
          color: Theme.pageInk
          background: Rectangle { color: sheet.editing ? Theme.balloon : "transparent"; border.color: sheet.editing ? Theme.rule : "transparent"; radius: 6 }
        }
      }
    }
  }
}
