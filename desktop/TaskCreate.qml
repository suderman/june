// New task sheet over the desk: simple inked ticket (state, title, project file, optional schedule, deadline, and
// clanker/harness assignment which implies AUTO). Creating writes a first-level heading with a generated ID via
// daemon `create` and opens the new task's sheet immediately.
import QtQuick
import QtQuick.Controls
import "board.mjs" as Board

Item {
  id: page

  property var agenda: null
  property var dispatch: null
  property var roster: []
  property var notice: ({ text: "", busy: false, seq: 0, key: "" })
  signal back()
  signal create(var spec)
  signal restoreFocus()

  // Form fields.
  property string fFile: ""
  property string fState: "TODO"
  property string fTitle: ""
  property string fScheduled: ""
  property string fDeadline: ""
  property string fAgent: ""
  property string fHost: ""

  // Inline panels (only one open at a time).
  property bool stateOpen: false
  property bool fileOpen: false
  property bool assignOpen: false
  property string picking: "" // "schedule" | "deadline" | ""
  property string fileQuery: ""

  readonly property string today: agenda?.today ?? ""
  readonly property var fileChoices: Board.createFiles(agenda, fileQuery)
  readonly property var allFiles: Board.createFiles(agenda, "")
  readonly property var selectedFileMeta: {
    for (let i = 0; i < allFiles.length; i++) if (allFiles[i].file === fFile) return allFiles[i];
    return null;
  }
  readonly property var clankers: (roster ?? []).filter(c => (c.problems ?? []).length === 0 && (c.host ?? "") !== ""
    && ((dispatch?.hosts ?? []).length === 0 || dispatch.hosts.includes(c.host)))
  readonly property var assignCandidates: {
    const out = [];
    for (let i = 0; i < clankers.length; i++) {
      const c = clankers[i];
      out.push({ agent: c.slug, name: c.name, host: c.host, fixed: true, harness: c.clanker ?? Board.harnessOf(c.harness ?? c.slug) });
    }
    const bare = dispatch?.agents ?? ["pi", "claude"];
    for (let i = 0; i < bare.length; i++) {
      const a = bare[i];
      out.push({ agent: a, name: a, host: fHost !== "" ? fHost : (dispatch?.host ?? (dispatch?.hosts?.[0] ?? "")), fixed: false, harness: Board.harnessOf(a) });
    }
    return out;
  }
  readonly property var selectedCandidate: {
    if (fAgent === "") return null;
    for (let i = 0; i < assignCandidates.length; i++) if (assignCandidates[i].agent === fAgent) return assignCandidates[i];
    return { agent: fAgent, name: fAgent, host: fHost, fixed: false, harness: Board.harnessOf(fAgent) };
  }
  readonly property bool canSubmit: fFile.trim() !== "" && fTitle.trim() !== "" && (fState !== "AUTO" || (fAgent !== "" && fHost !== ""))
  readonly property string dateSummaryScheduled: fScheduled === "" ? "" : formatWhen(fScheduled)
  readonly property string dateSummaryDeadline: fDeadline === "" ? "" : formatWhen(fDeadline)

  function formatWhen(when) {
    if (!when) return "";
    const date = when.slice(0, 10);
    const time = when.length > 10 ? when.slice(11).trim() : "";
    const word = today !== "" ? Board.dayWord(date, today) : date;
    return word + (time !== "" ? " " + time : "");
  }

  function closePanels() {
    stateOpen = false;
    fileOpen = false;
    assignOpen = false;
    picking = "";
  }

  function load(defaults) {
    const d = defaults || {};
    closePanels();
    fileQuery = "";
    fileFilter.text = "";
    fFile = d.file ?? "";
    fState = d.state || "TODO";
    fTitle = d.title ?? "";
    fScheduled = d.scheduled ?? "";
    fDeadline = d.deadline ?? "";
    fAgent = d.agent ?? "";
    fHost = d.host ?? "";
    titleField.text = fTitle;
    flick.contentY = 0;
    Qt.callLater(() => titleField.focusField());
  }

  function pickState(st) {
    fState = st;
    stateOpen = false;
    if (st === "AUTO") {
      assignOpen = true;
    } else {
      fAgent = "";
      fHost = "";
      assignOpen = false;
    }
  }

  function pickAssignee(cand) {
    fAgent = cand.agent;
    fHost = cand.host || (dispatch?.host ?? (dispatch?.hosts?.[0] ?? ""));
    fState = "AUTO";
    if (cand.fixed) assignOpen = false;
  }

  function clearAssignee() {
    fAgent = "";
    fHost = "";
    if (fState === "AUTO") fState = "TODO";
    assignOpen = false;
  }

  function submit() {
    if (!canSubmit || notice.busy) return;
    const spec = { file: fFile.trim(), title: fTitle.trim(), state: fState };
    if (fScheduled !== "") spec.scheduled = fScheduled;
    if (fDeadline !== "") spec.deadline = fDeadline;
    if (fState === "AUTO") {
      spec.agent = fAgent;
      spec.host = fHost;
    }
    page.create(spec);
  }

  function handleKey(ev) {
    if (!ev) return false;
    if (ev.ctrl && (ev.key === "Return" || ev.key === "Enter")) { submit(); return true; }
    if (picking !== "" && whenPicker.handleKey(ev)) return true;
    if (ev.ctrl || ev.alt) return false;
    const k = ev.key || "";
    const t = ev.text || "";
    if (k === "Escape" || k === "Backspace" || t === "q") {
      if (stateOpen || fileOpen || assignOpen || picking !== "") { closePanels(); return true; }
      page.back();
      return true;
    }
    if (k === "Return" || k === "Enter") { submit(); return true; }
    return false;
  }

  Flickable {
    id: flick
    anchors.fill: parent
    contentHeight: col.implicitHeight + 20
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    Glide { view: flick }
    ScrollBar.vertical: ScrubBar {}

    Column {
      id: col
      width: parent.width - 6
      spacing: 10

      Item {
        width: parent.width
        height: card.implicitHeight
        Inked { anchors.fill: parent; lift: 4 }
        Column {
          id: card
          width: parent.width
          Band { label: "New task" }

          // State key + title.
          Item {
            width: parent.width
            height: Math.max(stateKeyBtn.height, titleField.implicitHeight) + 20
            StateKey {
              id: stateKeyBtn
              objectName: "createStateKey"
              x: 10
              anchors.verticalCenter: parent.verticalCenter
              size: 36
              orgState: page.fState
              pressed: page.stateOpen
              HoverHandler { cursorShape: Qt.PointingHandCursor }
              TapHandler {
                onTapped: {
                  const was = page.stateOpen;
                  page.closePanels();
                  page.stateOpen = !was;
                }
              }
            }
            RuledField {
              id: titleField
              objectName: "createTitleField"
              x: stateKeyBtn.x + stateKeyBtn.width + 12
              y: 10
              width: parent.width - x - 10
              label: "Title"
              placeholder: "What needs doing?"
              onEdited: text => page.fTitle = text
              onAccepted: page.submit()
              onEscaped: page.restoreFocus()
            }
          }

          // Inline state selector.
          Column {
            visible: page.stateOpen
            width: parent.width
            leftPadding: 10; rightPadding: 10; bottomPadding: 10
            spacing: 6
            Flow {
              width: parent.width - 20
              spacing: 8
              Repeater {
                model: Board.CREATE_STATES
                delegate: Item {
                  id: stOpt
                  required property string modelData
                  objectName: "createState_" + modelData
                  width: stRow.implicitWidth + 14
                  height: 32
                  Rectangle {
                    anchors.fill: parent
                    radius: Theme.consoleStyle ? 0 : 8
                    color: page.fState === stOpt.modelData ? Theme.chipFill : stHover.hovered ? Qt.alpha(Theme.surfaceInk, 0.08) : "transparent"
                    border.color: page.fState === stOpt.modelData ? Theme.tone(stOpt.modelData) : Theme.rule
                    border.width: page.fState === stOpt.modelData ? 1.5 : 1
                  }
                  Row {
                    id: stRow
                    anchors.centerIn: parent
                    spacing: 6
                    StateKey { size: 22; orgState: stOpt.modelData; pressed: page.fState === stOpt.modelData }
                    Words { anchors.verticalCenter: parent.verticalCenter; role: "button"; text: stOpt.modelData; color: Theme.surfaceInk }
                  }
                  HoverHandler { id: stHover; cursorShape: Qt.PointingHandCursor }
                  TapHandler { onTapped: page.pickState(stOpt.modelData) }
                }
              }
            }
          }

          Perforation { width: parent.width }

          // Project / File row.
          FieldRow {
            objectName: "createFileRow"
            label: "Project"
            clickable: true
            selected: page.fileOpen
            onClicked: {
              const was = page.fileOpen;
              page.closePanels();
              page.fileOpen = !was;
              if (page.fileOpen) Qt.callLater(() => fileFilter.focusField());
            }
            Column {
              width: parent.width
              Words {
                width: parent.width
                role: "value"
                elide: Text.ElideRight
                text: page.selectedFileMeta ? page.selectedFileMeta.title : (page.fFile || "Choose project…")
                color: page.fFile !== "" ? Theme.surfaceInk : Theme.surfaceMuted
              }
              Words {
                visible: page.fFile !== ""
                width: parent.width
                role: "meta"
                elide: Text.ElideRight
                text: page.fFile
                color: Theme.surfaceMuted
              }
            }
          }

          // Inline searchable project/file picker.
          Column {
            visible: page.fileOpen
            width: parent.width
            leftPadding: 10; rightPadding: 10; topPadding: 8; bottomPadding: 10
            spacing: 8
            FindField {
              id: fileFilter
              objectName: "createFileFilter"
              width: parent.width - 20
              placeholder: "filter projects & files…"
              onTextChanged: page.fileQuery = text
              onAccepted: {
                if (page.fileChoices.length > 0) {
                  page.fFile = page.fileChoices[0].file;
                  page.fileOpen = false;
                  fileFilter.text = "";
                }
              }
              onEscaped: { page.fileOpen = false; page.restoreFocus(); }
            }
            Flickable {
              width: parent.width - 20
              height: Math.min(240, fileListCol.implicitHeight)
              contentHeight: fileListCol.implicitHeight
              clip: true
              boundsBehavior: Flickable.StopAtBounds
              Column {
                id: fileListCol
                width: parent.width
                Pad {
                  visible: page.fileChoices.length > 0
                  Repeater {
                    model: page.fileChoices
                    delegate: PadRow {
                      required property var modelData
                      required property int index
                      first: index === 0
                      selected: page.fFile === modelData.file
                      title: modelData.title
                      meta: modelData.dir + (modelData.open > 0 ? " · " + modelData.open + " open" : "")
                      onClicked: {
                        page.fFile = modelData.file;
                        page.fileOpen = false;
                        fileFilter.text = "";
                      }
                    }
                  }
                }
                Words {
                  visible: page.fileChoices.length === 0
                  width: parent.width
                  role: "meta"
                  text: "No matching writable file."
                  color: Theme.surfaceMuted
                }
              }
            }
          }

          // Assign row (implies AUTO).
          FieldRow {
            objectName: "createAssignRow"
            label: "Assign"
            clickable: true
            selected: page.assignOpen
            onClicked: {
              const was = page.assignOpen;
              page.closePanels();
              page.assignOpen = !was;
            }
            Row {
              width: parent.width
              spacing: 6
              Clanker {
                visible: page.selectedCandidate !== null
                anchors.verticalCenter: parent.verticalCenter
                harness: page.selectedCandidate?.harness ?? "other"
                size: 20
                claws: false
              }
              Words {
                width: parent.width - (page.selectedCandidate !== null ? 26 : 0)
                anchors.verticalCenter: parent.verticalCenter
                role: "value"
                elide: Text.ElideRight
                text: page.selectedCandidate !== null
                  ? page.selectedCandidate.name + (page.fHost !== "" ? " on " + page.fHost : "") + " · AUTO"
                  : "unassigned"
                color: page.selectedCandidate !== null ? Theme.surfaceInk : Theme.surfaceMuted
              }
            }
          }

          // Inline assignee picker (clankers + bare harnesses + host).
          Column {
            visible: page.assignOpen
            width: parent.width
            leftPadding: 10; rightPadding: 10; topPadding: 8; bottomPadding: 10
            spacing: 8
            Flow {
              width: parent.width - 20
              spacing: 6
              Repeater {
                model: page.assignCandidates
                delegate: Item {
                  id: candPill
                  required property var modelData
                  objectName: "createAssign_" + modelData.agent
                  width: candRow.implicitWidth + 14
                  height: 30
                  readonly property bool on: page.fAgent === modelData.agent
                  Rectangle {
                    anchors.fill: parent
                    radius: Theme.consoleStyle ? 0 : 15
                    color: candPill.on ? Theme.chipFill : candHover.hovered ? Qt.alpha(Theme.surfaceInk, 0.08) : "transparent"
                    border.color: candPill.on ? Theme.tone("AUTO") : Theme.rule
                    border.width: candPill.on ? 1.5 : 1
                  }
                  Row {
                    id: candRow
                    anchors.centerIn: parent
                    spacing: 5
                    Clanker { anchors.verticalCenter: parent.verticalCenter; harness: candPill.modelData.harness; size: 18; claws: false }
                    Words {
                      anchors.verticalCenter: parent.verticalCenter
                      role: "button"
                      text: candPill.modelData.name + (candPill.modelData.fixed ? " · " + candPill.modelData.host : "")
                      color: Theme.surfaceInk
                    }
                  }
                  HoverHandler { id: candHover; cursorShape: Qt.PointingHandCursor }
                  TapHandler { onTapped: page.pickAssignee(candPill.modelData) }
                }
              }
              PressTab {
                visible: page.fAgent !== ""
                text: "Unassign"
                kind: "quiet"
                small: true
                onClicked: page.clearAssignee()
              }
            }
            // Bare harness host picker.
            Column {
              visible: page.selectedCandidate !== null && !page.selectedCandidate.fixed && (page.dispatch?.hosts ?? []).length > 0
              width: parent.width - 20
              spacing: 4
              Words { role: "label"; text: "HOST"; color: Theme.surfaceMuted }
              Flow {
                width: parent.width
                spacing: 6
                Repeater {
                  model: page.dispatch?.hosts ?? []
                  delegate: Stamp {
                    required property string modelData
                    text: modelData
                    tone: Theme.edge
                    on: page.fHost === modelData
                    clickable: true
                    tilt: 0
                    onClicked: { page.fHost = modelData; page.assignOpen = false; }
                  }
                }
              }
            }
          }

          // Scheduled row.
          FieldRow {
            objectName: "createScheduleRow"
            label: "Scheduled"
            clickable: true
            selected: page.picking === "schedule"
            onClicked: {
              const was = page.picking === "schedule";
              page.closePanels();
              page.picking = was ? "" : "schedule";
            }
            Words {
              width: parent.width
              role: "value"
              text: page.dateSummaryScheduled !== "" ? page.dateSummaryScheduled : "none"
              color: page.dateSummaryScheduled !== "" ? Theme.surfaceInk : Theme.surfaceMuted
            }
          }

          // Deadline row.
          FieldRow {
            objectName: "createDeadlineRow"
            label: "Deadline"
            last: true
            clickable: true
            selected: page.picking === "deadline"
            onClicked: {
              const was = page.picking === "deadline";
              page.closePanels();
              page.picking = was ? "" : "deadline";
            }
            Words {
              width: parent.width
              role: "value"
              text: page.dateSummaryDeadline !== "" ? page.dateSummaryDeadline : "none"
              color: page.dateSummaryDeadline !== "" ? Theme.surfaceInk : Theme.surfaceMuted
            }
          }
        }
      }

      // Date/time picker (shared with TaskDetail).
      WhenPicker {
        id: whenPicker
        visible: page.picking !== ""
        width: parent.width
        title: page.picking === "deadline" ? "Deadline" : "Scheduled"
        today: page.today
        slot: page.picking
        start: Board.pickerStart(page.picking === "deadline" ? page.fDeadline : page.fScheduled, page.today)
        canClear: (page.picking === "deadline" ? page.fDeadline : page.fScheduled) !== ""
        onPicked: when => {
          if (page.picking === "deadline") page.fDeadline = when;
          else page.fScheduled = when;
          page.picking = "";
        }
        onCleared: {
          if (page.picking === "deadline") page.fDeadline = "";
          else page.fScheduled = "";
          page.picking = "";
        }
        onCancelled: page.picking = ""
      }

      Words {
        visible: page.notice.busy || (page.notice.text ?? "") !== ""
        width: parent.width
        wrapMode: Text.Wrap
        role: "meta"
        font.weight: Font.Bold
        text: page.notice.busy ? "creating…" : (page.notice.text ?? "")
        color: page.notice.busy ? Theme.muted : Theme.accent
      }

      Flow {
        width: parent.width
        spacing: 8
        PressTab {
          objectName: "createSubmit"
          text: page.fState === "AUTO" ? "Create & queue" : "Create"
          kind: "primary"
          enabled: page.canSubmit && !page.notice.busy
          onClicked: page.submit()
        }
        PressTab {
          objectName: "createCancel"
          text: "Cancel"
          kind: "quiet"
          enabled: !page.notice.busy
          onClicked: page.back()
        }
      }
    }
  }
}
