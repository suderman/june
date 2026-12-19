// Words the user can select and copy, in one of the boards' type roles (Words.qml): SOURCE as plain text, or with
// MARKDOWN as Markdown or Org, whichever it reads as (board.mjs threadHtml), in a read-only TextEdit, as June's
// balloons are, a table ruled in the muted ink and links in the boards' link colour. LINK reports a link clicked.
import QtQuick
import "board.mjs" as Board

TextEdit {
  id: words
  property string role: "body"
  property bool markdown: false
  property string source: ""
  text: markdown ? Board.threadHtml(source, String(Theme.muted), String(Theme.tone("PROG"))) : source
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
  HoverHandler { cursorShape: words.hoveredLink !== "" ? Qt.PointingHandCursor : Qt.IBeamCursor }
}
