// Words the user can select and copy, in one of the boards' type roles (Words.qml): SOURCE as plain text, or with
// MARKDOWN as Markdown or Org, whichever it reads as (board.mjs threadHtml), in a read-only TextEdit, as June's
// balloons are, a table ruled in the muted ink and links in the boards' link colour. LINK reports a link clicked.
// QUOTABLE words show Quote under a selection (Jon, 2026-12-18, after T3 Code's Cite).
import QtQuick
import "board.mjs" as Board

TextEdit {
  id: words
  property string role: "body"
  property bool markdown: false
  property string source: ""
  text: markdown ? Board.threadHtml(source, String(Theme.muted), String(Theme.tone("WORK"))) : source
  readonly property var spec: Theme.type[role] ?? Theme.type.body
  signal link(string url)
  readOnly: true
  selectByMouse: true
  persistentSelection: false
  wrapMode: TextEdit.Wrap
  textFormat: markdown ? TextEdit.RichText : TextEdit.PlainText
  font.family: spec.family
  font.pixelSize: spec.size
  font.weight: spec.weight
  font.letterSpacing: spec.spacing
  color: Theme.surfaceInk
  selectionColor: Theme.highlight
  selectedTextColor: color
  onLinkActivated: url => words.link(url)
  // QUOTABLE words offer Quote beside a selection, which says quote() with the words selected, as plain text.
  property bool quotable: false
  signal quote(string text)
  PressTab {
    id: quoteTab
    objectName: "quoteSelection"
    readonly property rect end: words.positionToRectangle(words.selectionEnd)
    visible: words.quotable && words.selectedText.trim() !== ""
    small: true
    kind: "secondary"
    text: "Quote"
    z: 5
    x: Math.max(0, Math.min(words.width - width, end.x - width / 2))
    y: end.y + end.height + 4
    onClicked: { const t = words.selectedText; words.deselect(); words.quote(t); }
  }
  HoverHandler { cursorShape: words.hoveredLink !== "" ? Qt.PointingHandCursor : Qt.IBeamCursor }
}
