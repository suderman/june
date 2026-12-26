// One exchange in the console style: the panel's lines (console.mjs) in a terminal style, prefix and words on one line,
// selectable for copying. While she works in the newest panel, a quiet status line says what she is doing. See "The
// console style" in docs/interfaces.org.
import QtQuick
import QtQuick.Controls as Controls
import "console.mjs" as Console
import "strip.mjs" as Strip
import "keys.mjs" as KeyNav

Item {
  id: row

  required property string json
  property bool newest: false
  property string activity: ""
  // A link in June's words was clicked.
  signal link(string url)
  signal preview(var item)
  signal copyText(string text)

  readonly property var p: JSON.parse(json)
  readonly property var out: Console.lines(p)

  property var voice: null
  height: column.implicitHeight + 6 + playback.height
  SpeechButtons {
    id: playback
    voice: row.voice
    dataPanel: row.p
    y: column.implicitHeight + 4
  }

  function collectHints(targetItem, attachedBase) {
    const out = [];
    if (!targetItem) return out;
    const pt = row.mapToItem(targetItem, 0, 0);
    const acts = KeyNav.panelActions(row.p, attachedBase);
    for (let i = 0; i < acts.length; i++) {
      const a = acts[i];
      out.push({
        x: pt.x + 6 + (i % 3) * 28,
        y: pt.y + 4 + Math.floor(i / 3) * 22,
        kind: a.kind,
        url: a.url ?? "",
        item: a.item ?? null,
        label: a.label || a.kind,
      });
    }
    return out;
  }

  function colour(line) {
    if (line.kind === "user") return Theme.consoleUser;
    if (line.kind === "june") return Theme.consoleJune;
    if (line.kind === "tool") return line.status === "error" ? Theme.consoleFail : line.status === "running" ? Theme.consoleBusy : Theme.consoleOk;
    if (line.kind === "burst") return Theme.accent;
    if (line.kind === "worker" && line.colour) return Theme.neon ? Theme.harnessTone(line.prefix.replace(/:$/, "")) : line.colour;
    return Theme.muted;
  }
  function escaped(text) { return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  function body(line) {
    if (line.kind === "june") return Strip.markup(line.text, { stress: "font-weight:700; color:" + Theme.ink, code: "color:" + Theme.consoleJune, link: "color:" + Theme.noteLine }) + (line.streaming ? "<span style='color:" + Theme.accent + "'> ▍</span>" : "");
    const quiet = line.kind === "tool" || line.kind === "thought";
    return "<span style='color:" + (quiet ? Theme.muted : Theme.ink) + "'>" + escaped(line.text).replace(/\n/g, "<br>") + "</span>";
  }

  Column {
    id: column
    width: parent.width
    spacing: 6
    Repeater {
      model: row.out
      delegate: Column {
        id: entry
        required property var modelData
        readonly property double sentAt: entry.modelData.at ?? 0
        HoverHandler { id: timeHover; enabled: sentAt > 0 }
        Controls.ToolTip.delay: 480
        Controls.ToolTip.visible: timeHover.hovered && sentAt > 0
        Controls.ToolTip.text: sentAt > 0 ? Qt.formatDateTime(new Date(sentAt), "ddd, MMM d yyyy · HH:mm") : ""
        width: column.width
        Artifact {
          visible: Boolean(entry.modelData.artifact)
          content: entry.modelData.artifact ?? ({ text: "", language: "text", lines: null })
          maxWidth: entry.width
          onPreview: item => row.preview(item)
          onCopyText: text => row.copyText(text)
        }
        TextEdit {
        readonly property var modelData: entry.modelData
        visible: !modelData.artifact
        width: column.width
        readOnly: true
        selectByMouse: true
        wrapMode: TextEdit.Wrap
        textFormat: TextEdit.RichText
        text: modelData.artifact ? "" : (modelData.prefix === "" ? "" : "<span style='color:" + row.colour(modelData) + "; font-weight:700'>" + row.escaped(modelData.prefix) + "</span> ") + row.body(modelData)
        font.family: "monospace"
        font.pixelSize: modelData.kind === "tool" || modelData.kind === "thought" ? 13 : 15
        color: Theme.ink
        selectionColor: Theme.highlight
        selectedTextColor: Theme.ink
        onLinkActivated: url => row.link(url)
        HoverHandler { cursorShape: parent.hoveredLink !== "" ? Qt.PointingHandCursor : Qt.IBeamCursor }
        }
        // A late message's written and arrived times (the daemon's writtenLabel).
        Text {
          objectName: "writtenLabel"
          visible: Boolean(entry.modelData.writtenLabel)
          width: column.width
          leftPadding: 16
          text: entry.modelData.writtenLabel ?? ""
          textFormat: Text.PlainText
          wrapMode: Text.Wrap
          font.family: "monospace"
          font.pixelSize: 12
          color: Theme.muted
        }
      }
    }
    Text {
      visible: row.p.live === true && row.activity !== ""
      text: "… " + row.activity
      font.family: "monospace"
      font.pixelSize: 13
      color: Theme.consoleBusy
    }
  }
}
