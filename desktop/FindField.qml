// The find field at a board's bottom, where the compose bar is in the chat: a magnifier, the words, and × to clear.
// The board decides what the words find and what its keys do: Return (CTRL with Ctrl held), Escape, Down and Up are
// signals; Up goes through untaken unless `up` is wanted (June's search walks its hits with it).
import QtQuick
import QtQuick.Controls

Rectangle {
  id: field
  property alias text: input.text
  property string placeholder: "find…"
  // Its colours, for a ground that is not the page's.
  property color ground: Theme.surface
  property color ink: Theme.surfaceInk
  property color faint: Theme.surfaceMuted
  property color rule: Theme.rule
  property color edge: Theme.edge
  signal accepted(bool ctrl)
  signal escaped()
  signal down()
  signal up()
  property bool takesUp: false
  // Keys of the board's own at the far right, while there are no words.
  property alias tools: toolRow.data
  // Pressed by hand, rather than given the keys.
  signal pressed()
  readonly property bool focused: input.activeFocus
  function focusField() { input.forceActiveFocus(); input.selectAll(); }
  function letGo() { input.focus = false; }

  implicitHeight: Theme.barHeight
  height: implicitHeight
  radius: Theme.consoleStyle ? 0 : height / 2
  color: ground
  border.color: input.activeFocus || input.text !== "" ? edge : rule
  border.width: input.activeFocus ? 1.5 : 1
  Canvas {
    id: glass
    anchors { left: parent.left; leftMargin: 14; verticalCenter: parent.verticalCenter }
    width: 16; height: 16
    onPaint: {
      const ctx = getContext("2d");
      ctx.reset();
      ctx.strokeStyle = field.faint;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(7, 7, 5, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(11, 11); ctx.lineTo(15, 15); ctx.stroke();
    }
    Connections { target: field; function onFaintChanged() { glass.requestPaint(); } }
  }
  TextField {
    id: input
    anchors { left: glass.right; leftMargin: 6; right: clear.visible ? clear.left : toolRow.visible ? toolRow.left : parent.right; rightMargin: 10; verticalCenter: parent.verticalCenter }
    placeholderText: field.placeholder
    placeholderTextColor: field.faint
    color: field.ink
    selectionColor: Qt.alpha(Theme.neon ? Theme.accent : field.edge, 0.3)
    selectedTextColor: color
    font.family: Theme.type.body.family
    font.pixelSize: Theme.type.body.size
    background: null
    onPressed: field.pressed()
    Accessible.name: field.placeholder
    Keys.onPressed: event => {
      if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) field.accepted((event.modifiers & Qt.ControlModifier) !== 0);
      else if (event.key === Qt.Key_Escape) field.escaped();
      else if (event.key === Qt.Key_Down) field.down();
      else if (event.key === Qt.Key_Up && field.takesUp) field.up();
      else return;
      event.accepted = true;
    }
  }
  Row {
    id: toolRow
    visible: input.text === "" && children.length > 0
    spacing: 4
    anchors { right: parent.right; rightMargin: 7; verticalCenter: parent.verticalCenter }
  }
  Words {
    id: clear
    visible: input.text !== ""
    anchors { right: parent.right; rightMargin: 14; verticalCenter: parent.verticalCenter }
    role: "button"
    text: "×"
    color: clearHover.hovered ? field.ink : field.faint
    HoverHandler { id: clearHover; cursorShape: Qt.PointingHandCursor }
    TapHandler { onTapped: input.text = "" }
    property var hintPress: () => { input.text = ""; }
    Accessible.name: "Clear search"
  }
}
