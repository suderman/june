// One clanker's page (clankers/<slug>/CARD.org via the daemon's `roster` op), as the phone's Clankers.kt draws it: the
// full clanker card (portrait, name, host, harness, model, quota, directives, history); or the card filled in to
// create a new clanker or edit this one, where destroying asks once more before it archives the clanker's folder.
import QtQuick
import QtQuick.Controls
import "heading.mjs" as Heading
import "board.mjs" as Board
import "keys.mjs" as KeyNav

Item {
  id: page

  // Shaped card from board.mjs clankersView, or null when creating a new clanker.
  property var card: null
  property bool creating: false
  // A card to copy into a new one (clone): its fields filled in but the name, which the new clanker needs its own of.
  property var template: null
  property var hosts: []
  // The shell's JuneVoice, whose cast holds the clankers' voices, or null.
  property var voice: null
  property var notice: ({ text: "", busy: false, seq: 0, saved: "" })
  signal back()
  // Start this clanker somewhere, or visit it at work (AT is HOST/TERMINAL).
  signal start()
  signal clone(string slug)
  signal visit(string at)
  signal save(var edit)
  signal remove(string slug)
  signal restoreFocus()

  property bool editing: creating
  property bool confirmingDelete: false

  function scrollBy(dy) {
    const maxY = Math.max(0, flick.contentHeight - flick.height);
    flick.contentY = Math.max(0, Math.min(maxY, flick.contentY + dy));
  }
  function handleKey(ev) {
    if (!ev || ev.ctrl || ev.alt) return false;
    const k = ev.key || "";
    const t = ev.text || "";
    if (k === "Tab" || k === "Space" || t === " " || t === "?") return false;
    if (k === "Escape" || k === "Backspace" || t === "q") {
      if (confirmingDelete) { confirmingDelete = false; return true; }
      if (editing && !creating) { editing = false; return true; }
      page.back();
      return true;
    }
    if (t === "[" || t === "]") {
      const stops = [0];
      if (!editing && card !== null) {
        stops.push(directivesRule.mapToItem(col, 0, 0).y);
        if (historyRule.visible) stops.push(historyRule.mapToItem(col, 0, 0).y);
      }
      const maxY = Math.max(0, flick.contentHeight - flick.height);
      flick.contentY = KeyNav.stepSectionY(stops, flick.contentY, t === "]" ? 1 : -1, maxY);
      return true;
    }
    if (t === "j" || k === "Down") { scrollBy(96); return true; }
    if (t === "k" || k === "Up") { scrollBy(-96); return true; }
    if (t === "n" || t === "N" || k === "PageDown") { scrollBy(Math.max(160, flick.height * 0.8)); return true; }
    if (t === "p" || t === "P" || k === "PageUp") { scrollBy(-Math.max(160, flick.height * 0.8)); return true; }
    if (t === "Z" || (ev.shift && k === "Z")) {
      const maxY = Math.max(0, flick.contentHeight - flick.height);
      flick.contentY = flick.contentY >= maxY - 8 ? 0 : maxY;
      return true;
    }
    if (!editing && card !== null) {
      if (t === "d" || k === "Return" || k === "Enter") {
        const at = card.terminal ?? "";
        if (at.indexOf("/") > 0) page.visit(at);
        else if ((card.problems ?? []).length === 0) page.start();
        return true;
      }
      if (t === "e") { loadForm(card); editing = true; name.focusField(); return true; }
    }
    return false;
  }

  // Form fields, loaded when entering edit mode or creating.
  property string fName: ""
  property string fHost: ""
  property string fHarness: "claude"
  property string fModel: ""
  property string fEffort: ""
  property string fInstructions: ""

  function loadForm(c) {
    confirmingDelete = false;
    fName = c?.name ?? "";
    fHost = c?.host ?? (hosts[0] ?? "");
    fHarness = c?.harness && Board.CLANKER_HARNESSES.includes(c.harness) ? c.harness : "claude";
    fModel = c?.model ?? "";
    fEffort = c ? (c.effort ?? "") : "high";
    fInstructions = c?.instructions ?? "";
    name.text = fName; host.text = fHost; modelField.text = fModel; orders.text = fInstructions;
  }

  function loadNew() {
    loadForm(template);
    if (template !== null) { fName = ""; name.text = ""; }
  }
  onCreatingChanged: {
    editing = creating;
    if (creating) loadNew();
  }
  onTemplateChanged: if (creating) loadNew()
  // By name: the board makes new card objects every minute, which must not close an edit.
  readonly property string cardSlug: card?.slug ?? ""
  onCardSlugChanged: {
    confirmingDelete = false;
    if (!creating) editing = false;
  }
  onNoticeChanged: {
    if ((notice.saved ?? "") !== "" && !creating) {
      confirmingDelete = false;
      editing = false;
    }
  }
  readonly property string stampTone: card?.stamp === "WORKING" ? Theme.tone("WORK") : card?.stamp === "INVALID" ? Theme.tone("TODO") : Theme.muted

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

      // Back to the card while editing it, and edit; the sheet it sits in closes the page.
      Item {
        visible: (page.editing && !page.creating) || (!page.editing && page.card !== null)
        width: parent.width
        height: backLink.height
        PressTab {
          id: backLink
          visible: page.editing && !page.creating
          text: (Theme.consoleStyle ? "< " : "‹  ") + "card"
          kind: "quiet"; small: true
          onClicked: {
            if (page.editing && !page.creating) { page.editing = false; page.confirmingDelete = false; }
            else page.back();
          }
        }
        // A clanker at work is visited, in its terminal; an idle one is started somewhere first.
        PressTab {
          id: startTab
          visible: !page.editing && page.card !== null
          anchors.right: editLink.left; anchors.rightMargin: 8
          readonly property string at: page.card?.terminal ?? ""
          text: at.indexOf("/") > 0 ? "open terminal" : "start"
          small: true
          enabled: at.indexOf("/") > 0 || (page.card?.problems ?? []).length === 0
          onClicked: at.indexOf("/") > 0 ? page.visit(at) : page.start()
        }
        PressTab {
          visible: !page.editing && page.card !== null
          anchors.right: editLink.left; anchors.rightMargin: 8 + (startTab.visible ? startTab.width + 8 : 0)
          text: "clone"; small: true
          onClicked: page.clone(page.card.slug)
        }
        PressTab {
          id: editLink
          visible: !page.editing && page.card !== null
          anchors.right: parent.right
          text: "edit card"; small: true
          onClicked: { page.loadForm(page.card); page.editing = true; }
        }
      }

      Words {
        visible: !page.editing && page.card === null
        width: parent.width
        role: "lettering"
        wrapMode: Text.Wrap
        text: "That clanker is gone."
        color: Theme.muted
      }

      // ---- The clanker card ----
      Column {
        visible: !page.editing && page.card !== null
        width: parent.width
        spacing: 10

        Item {
          width: parent.width
          height: cardColumn.implicitHeight
          Inked { anchors.fill: parent; lift: 4 }
          Column {
            id: cardColumn
            width: parent.width
            Band { label: "Clanker card"; number: page.card?.serviceNo ?? "" }
            Column {
              x: 10
              width: parent.width - 20
              topPadding: 10; bottomPadding: 10
              spacing: 6
              Portrait {
                visible: !Theme.consoleStyle
                width: parent.width; height: 130
                harness: page.card?.clanker ?? "other"
                stamp: page.card?.stamp ?? ""
                art: 88
              }
              Words { visible: Theme.consoleStyle; role: "number"; text: "(o)  " + ((page.card?.stamp ?? "") !== "" ? page.card.stamp.toLowerCase() : "idle"); color: Theme.muted }
              Words { width: parent.width; role: "masthead"; elide: Text.ElideRight; text: page.card?.name ?? "" }
              Words {
                width: parent.width
                role: "meta"
                elide: Text.ElideRight
                textFormat: Text.StyledText
                text: "<b><font color='" + (Theme.consoleStyle ? Theme.surfaceInk : Theme.harnessTone(page.card?.clanker ?? "other")) + "'>" + ((page.card?.harness ?? "") !== "" ? page.card.harness : "no harness").toUpperCase() + "</font></b>"
                  + ((page.card?.loadout ?? "") !== "" ? "  ·  " + page.card.loadout : "")
                color: Theme.surfaceMuted
              }
            }
            Rectangle { width: parent.width; height: 1; color: Theme.rule }
            FieldRow {
              label: "Host"
              Column {
                width: parent.width
                Words { width: parent.width; role: "value"; text: (page.card?.unit ?? "") !== "" ? page.card.unit : "none"; color: (page.card?.unit ?? "") !== "" ? Theme.surfaceInk : Theme.surfaceMuted }
                // Its host's load, as the hosts tab shows it.
                Words { visible: (page.card?.hostLoad ?? "") !== ""; width: parent.width; wrapMode: Text.Wrap; role: "meta"; text: page.card?.hostLoad ?? ""; color: Theme.surfaceMuted }
              }
            }
            FieldRow { label: "Harness"; Words { width: parent.width; role: "value"; text: (page.card?.harness ?? "") !== "" ? page.card.harness : "none" } }
            FieldRow { label: "Model"; Words { width: parent.width; role: "value"; wrapMode: Text.Wrap; text: ((page.card?.model ?? "") !== "" ? page.card.model : "harness default") + " · " + ((page.card?.effort ?? "") !== "" ? page.card.effort : "default effort") } }
            FieldRow {
              visible: (page.voice?.cast ?? null) !== null
              label: "Voice"
              CastVoice { objectName: "clankerVoice"; width: parent.width; voice: page.voice; who: "clanker:" + page.cardSlug; harness: page.card?.harness ?? ""; ink: Theme.surfaceInk; faint: Theme.surfaceMuted }
            }
            FieldRow {
              label: "Quota"
              last: (page.card?.terminal ?? "") === ""
              Column {
                width: parent.width
                spacing: 4
                // Its accounts, even one alone, as the floor's hosts view shows them: the one it would spend is ringed,
                // so a low bar there does not read as the harness running dry.
                readonly property var pool: (page.card?.accounts?.accounts ?? []).length > 0 ? page.card.accounts : null
                EnergyGauge { visible: parent.pool === null; level: page.card?.batteryLevel ?? -1; tone: page.card?.batteryTone ?? "unknown"; gauge: page.card?.gauge ?? ""; cell: 6 }
                AccountBars { visible: parent.pool !== null; width: parent.width; accounts: parent.pool?.accounts ?? [] }
                Words {
                  objectName: "detailEnergy"
                  width: parent.width
                  role: "value"
                  wrapMode: Text.Wrap
                  text: ((page.card?.energyText ?? "") !== "" ? page.card.energyText : "unknown") + ((page.card?.batteryAccount ?? "") !== "" ? " · " + page.card.batteryAccount : "")
                  color: (page.card?.batteryLevel ?? -1) >= 0 ? Theme.surfaceInk : Theme.surfaceMuted
                }
                Words { visible: (page.card?.energyDetail ?? "") !== ""; width: parent.width; role: "meta"; wrapMode: Text.Wrap; text: page.card?.energyDetail ?? ""; color: Theme.surfaceMuted }
                Words { visible: (parent.pool?.spare ?? "") !== ""; width: parent.width; role: "meta"; wrapMode: Text.Wrap; text: parent.pool?.spare ?? ""; color: Theme.surfaceMuted }
              }
            }
            FieldRow { visible: (page.card?.terminal ?? "") !== ""; label: "Terminal"; last: true; Words { width: parent.width; role: "number"; text: page.card?.terminal ?? "" } }
            Words {
              visible: (page.card?.problems ?? []).length > 0
              x: 10; width: parent.width - 20
              topPadding: 4; bottomPadding: 10
              role: "meta"
              font.weight: Font.Bold
              wrapMode: Text.Wrap
              text: (page.card?.problems ?? []).join("; ")
              color: Theme.tone("TODO")
            }
          }
        }

        SectionRule { id: directivesRule; text: "DIRECTIVES" }
        // The directives as Org reads them (Jon, 2026-12-10): their headings, paragraphs with their markup, lists and
        // blocks, not the raw text.
        Item {
          id: directives
          readonly property string text: page.card?.instructions ?? ""
          readonly property string role: text.length > 280 ? "body" : "lettering"
          readonly property var rows: Heading.orgRows(text)
          width: parent.width
          height: ordersColumn.implicitHeight + 18
          Inked { anchors.fill: parent; lift: 2 }
          Column {
            id: ordersColumn
            x: 10; y: 9
            width: parent.width - 20
            spacing: 8
            Words {
              visible: directives.rows.length === 0
              width: parent.width
              role: "lettering"
              text: "No directives."
              color: Theme.surfaceMuted
            }
            Repeater {
              model: directives.rows
              delegate: Column {
                id: orderRow
                required property var modelData
                readonly property var block: modelData.kind === "block" ? modelData.block : null
                width: ordersColumn.width
                spacing: 3
                Words {
                  visible: orderRow.modelData.kind === "heading"
                  width: parent.width
                  topPadding: 4
                  role: "row"
                  font.weight: Font.Bold
                  wrapMode: Text.Wrap
                  textFormat: Text.StyledText
                  text: visible ? Heading.runsHtml(Heading.inlineRuns(orderRow.modelData.title)) : ""
                  color: Theme.surfaceInk
                }
                Words {
                  visible: orderRow.block !== null && orderRow.block.kind === "para"
                  width: parent.width
                  role: directives.role
                  wrapMode: Text.Wrap
                  textFormat: Text.StyledText
                  text: visible ? Heading.runsHtml(Heading.inlineRuns(orderRow.block.text.replace(/\n/g, " "))) : ""
                  color: Theme.surfaceInk
                  linkColor: Theme.tone("WORK")
                  onLinkActivated: link => Qt.openUrlExternally(link)
                }
                Repeater {
                  model: orderRow.block !== null && orderRow.block.kind === "list" ? orderRow.block.items : []
                  delegate: Item {
                    required property var modelData
                    width: ordersColumn.width
                    height: ordersText.implicitHeight
                    Words { id: ordersMark; x: modelData.depth * 16; role: directives.role; text: modelData.check === true ? "☑" : modelData.check === false ? "☐" : modelData.ordered ? modelData.mark : "•"; color: Theme.surfaceMuted }
                    Words {
                      id: ordersText
                      x: modelData.depth * 16 + Math.max(14, ordersMark.implicitWidth + 6)
                      width: parent.width - x
                      role: directives.role
                      wrapMode: Text.Wrap
                      textFormat: Text.StyledText
                      text: Heading.runsHtml(Heading.inlineRuns(modelData.text.replace(/\n/g, " ")))
                      color: Theme.surfaceInk
                      linkColor: Theme.tone("WORK")
                      onLinkActivated: link => Qt.openUrlExternally(link)
                    }
                  }
                }
                Words {
                  visible: orderRow.block !== null && ["src", "example", "quote", "table", "keyword", "drawer"].includes(orderRow.block.kind)
                  width: parent.width
                  role: orderRow.block?.kind === "quote" ? directives.role : "number"
                  font.italic: orderRow.block?.kind === "quote"
                  leftPadding: 10
                  wrapMode: Text.Wrap
                  text: !visible ? "" : orderRow.block.kind === "table" ? orderRow.block.rows.map(r => r.join("  |  ")).join("\n")
                    : orderRow.block.kind === "drawer" ? ":" + orderRow.block.name.toUpperCase() + ":\n" + orderRow.block.text : orderRow.block.text
                  color: Theme.surfaceMuted
                }
              }
            }
          }
        }

        SectionRule { id: historyRule; visible: (page.card?.runs ?? 0) > 0; text: "HISTORY" }
        Item {
          visible: (page.card?.runs ?? 0) > 0
          width: parent.width
          height: record.implicitHeight + 10
          Inked { anchors.fill: parent; lift: 2 }
          Column {
            id: record
            x: 10; y: 5
            width: parent.width - 20
            spacing: 2
            Words {
              width: parent.width
              topPadding: 4; bottomPadding: 4
              role: "meta"
              font.weight: Font.Bold
              wrapMode: Text.Wrap
              text: (page.card?.statsLine ?? "") + ((page.card?.handoffs ?? 0) > 0 ? " · " + page.card.handoffs + " handed off" : "") + ((page.card?.parked ?? 0) > 0 ? " · " + page.card.parked + " parked" : "")
            }
            Repeater {
              model: page.card?.recentRuns ?? []
              delegate: Item {
                required property var modelData
                width: record.width
                height: 28
                readonly property color tone: modelData.outcome === "done" ? Theme.tone("DONE") : modelData.outcome === "look" ? Theme.tone("LOOK")
                  : modelData.outcome === "handoff" || modelData.outcome === "parked" ? Theme.tone("TODO") : modelData.outcome === "running" ? Theme.tone("WORK") : Theme.surfaceMuted
                Stamp { id: outcome; width: 66; anchors.verticalCenter: parent.verticalCenter; text: modelData.outcome !== "" ? modelData.outcome : "run"; tone: parent.tone; tilt: 0 }
                Words { anchors.left: outcome.right; anchors.leftMargin: 8; anchors.right: duration.left; anchors.rightMargin: 6; anchors.verticalCenter: parent.verticalCenter; role: "meta"; elide: Text.ElideRight; text: modelData.taskTitle }
                Words { id: duration; anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter; role: "number"; text: modelData.duration; color: Theme.surfaceMuted }
              }
            }
          }
        }
      }

      // ---- The clanker card, new or to edit ----
      Column {
        visible: page.editing
        width: parent.width
        spacing: 10

        Item {
          width: parent.width
          height: form.implicitHeight
          Inked { anchors.fill: parent; lift: 4 }
          Column {
            id: form
            width: parent.width
            Band { label: page.creating ? (page.template !== null ? "Clanker card · clone of " + page.template.name : "Clanker card · new") : "Clanker card · edit"; number: page.creating ? "" : (page.card?.serviceNo ?? "") }
            Item {
              width: parent.width
              height: Math.max(formPortrait.height, name.implicitHeight) + 20
              Portrait { id: formPortrait; visible: !Theme.consoleStyle; x: 10; y: 10; width: 48; height: 48; harness: Board.harnessOf(page.fHarness); art: 36 }
              RuledField {
                id: name
                x: Theme.consoleStyle ? 10 : formPortrait.x + formPortrait.width + 10
                y: 10
                width: parent.width - x - 10
                label: "Name"; placeholder: "e.g. pax"
                onEdited: text => page.fName = text
                onEscaped: page.restoreFocus()
              }
            }
            FieldRow {
              label: "Host"
              Flow {
                width: parent.width
                spacing: 5
                Repeater {
                  model: page.hosts
                  delegate: Stamp { required property string modelData; text: modelData; tone: Theme.edge; on: page.fHost === modelData; clickable: true; tilt: 0; onClicked: { page.fHost = modelData; host.text = modelData; } }
                }
              }
            }
            Item {
              visible: !page.hosts.includes(page.fHost)
              width: parent.width
              height: host.implicitHeight + 6
              RuledField { id: host; x: 10; width: parent.width - 20; label: "Other host"; placeholder: "host name"; mono: true; onEdited: text => page.fHost = text; onEscaped: page.restoreFocus() }
            }
            FieldRow {
              label: "Harness"
              Flow {
                width: parent.width
                spacing: 5
                Repeater {
                  model: Board.CLANKER_HARNESSES
                  delegate: Stamp { required property string modelData; text: modelData; tone: Theme.harnessTone(modelData); on: page.fHarness === modelData; clickable: true; tilt: 0; onClicked: page.fHarness = modelData }
                }
              }
            }
            Item {
              width: parent.width
              height: modelField.implicitHeight + 10
              RuledField { id: modelField; x: 10; y: 4; width: parent.width - 20; label: "Model"; placeholder: "harness default"; mono: true; onEdited: text => page.fModel = text; onEscaped: page.restoreFocus() }
            }
            FieldRow {
              label: "Effort"
              Flow {
                width: parent.width
                spacing: 5
                Repeater {
                  model: Board.CLANKER_EFFORTS
                  delegate: Stamp { required property string modelData; text: modelData === "" ? "default" : modelData; tone: Theme.edge; on: page.fEffort === modelData; clickable: true; tilt: 0; onClicked: page.fEffort = modelData }
                }
              }
            }
            Item { width: parent.width; height: 8 }
          }
        }

        SectionRule { text: "DIRECTIVES" }
        MemoField { id: orders; placeholder: "Role, skills, voice…"; lines: 4; onTextChanged: if (text !== page.fInstructions) page.fInstructions = text; onEscaped: page.restoreFocus() }

        Words {
          visible: page.notice.busy || (page.notice.text ?? "") !== ""
          width: parent.width
          wrapMode: Text.Wrap
          role: "meta"
          font.weight: Font.Bold
          text: page.notice.busy ? "saving…" : (page.notice.text ?? "")
          color: page.notice.busy || page.notice.text === "saved" ? Theme.muted : Theme.accent
        }

        Flow {
          width: parent.width
          spacing: 8
          PressTab {
            text: page.creating ? "Create" : "Save card"
            kind: "primary"
            enabled: !page.notice.busy
            onClicked: {
              const payload = { action: "save", name: page.fName, host: page.fHost, harness: page.fHarness, model: page.fModel, effort: page.fEffort, instructions: page.fInstructions };
              if (!page.creating && page.card) payload.original = page.card.slug;
              page.save(payload);
            }
          }
          PressTab { visible: !page.creating && page.card !== null && !page.confirmingDelete; text: "Destroy"; kind: "danger"; enabled: !page.notice.busy; onClicked: page.confirmingDelete = true }
          PressTab { visible: page.confirmingDelete && page.card !== null; text: "Confirm destroy"; kind: "danger"; enabled: !page.notice.busy; onClicked: page.remove(page.card.slug) }
          PressTab { visible: page.confirmingDelete; text: "Keep"; kind: "quiet"; onClicked: page.confirmingDelete = false }
        }
      }
    }
  }
}
