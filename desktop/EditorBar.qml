// The editor's toolbar, where the other terminals have their compose bar and shaped as it is (Jon, 2026-12-10), with
// the buttons of his own Emacs toolbar (suderman-toolbar.el, its icons from his config's assets/toolbar): Ctrl and Meta
// for the next key, the previous and next buffer, IBuffer, Dirvish, isearch, Meow's keypad (SPC), the arrows, Tab, Esc
// and Return, then June's cheatsheet, which ? cannot open while Emacs has the keys. Keys go to Emacs through the
// terminal; the buffer commands run in June's terminal frame by name (june-terminal-commands).
import QtQuick
import QtQuick.Shapes

Rectangle {
  id: bar

  // The pane's palette (TerminalPane.qml colors).
  property var colors: ({ fg: "#E4E8F2", bg: "#1B1E2B", cursor: "#89B4FA" })
  // The modifiers held for the next key (Qt's), lit on their buttons.
  property int sticky: 0
  signal toggle(int modifier)
  // A key for Emacs: Qt's KEY with MODS, typing TEXT.
  signal key(int key, int mods, string text)
  signal command(string name)
  signal help()

  readonly property real oneLine: Theme.barHeight
  height: oneLine
  radius: Theme.consoleLook ? 6 : Theme.barHeight / 2
  color: Qt.rgba(1, 1, 1, 0.06)
  border.color: Qt.rgba(1, 1, 1, 0.12)
  border.width: 1

  // Name, tooltip, path (24 × 24, stroked as Jon's icons are), and what it does.
  readonly property var tools: [
    { name: "control", tip: "Ctrl: the next key with Control", d: "M18 12a6 6 0 1 1-12 0a6 6 0 1 1 12 0M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1", mod: Qt.ControlModifier },
    { name: "meta", tip: "Meta: the next key with Meta", d: "M12 2.5 21.5 12 12 21.5 2.5 12ZM12 12h.01", mod: Qt.AltModifier },
    { name: "previous", tip: "Previous buffer", d: "M20 12H4M11 5l-7 7 7 7", command: "previous" },
    { name: "next", tip: "Next buffer", d: "M4 12h16M13 5l7 7-7 7", command: "next" },
    { name: "buffers", tip: "IBuffer", d: "M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3", command: "buffers" },
    { name: "files", tip: "Dirvish", d: "M2.5 6a2 2 0 0 1 2-2h4.5l2.5 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2Z", command: "files" },
    { name: "search", tip: "Search the buffer (C-s)", d: "M17.5 10.5a7 7 0 1 1-14 0a7 7 0 1 1 14 0M15.5 15.5l5.5 5.5", key: Qt.Key_S, mods: Qt.ControlModifier, text: "s" },
    { name: "keypad", tip: "Meow's keypad (SPC)", d: "M4.5 3h4A1.5 1.5 0 0 1 10 4.5v4A1.5 1.5 0 0 1 8.5 10h-4A1.5 1.5 0 0 1 3 8.5v-4A1.5 1.5 0 0 1 4.5 3ZM15.5 3h4A1.5 1.5 0 0 1 21 4.5v4a1.5 1.5 0 0 1-1.5 1.5h-4A1.5 1.5 0 0 1 14 8.5v-4A1.5 1.5 0 0 1 15.5 3ZM4.5 14h4a1.5 1.5 0 0 1 1.5 1.5v4A1.5 1.5 0 0 1 8.5 21h-4A1.5 1.5 0 0 1 3 19.5v-4A1.5 1.5 0 0 1 4.5 14ZM15.5 14h4a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5h-4a1.5 1.5 0 0 1-1.5-1.5v-4a1.5 1.5 0 0 1 1.5-1.5Z", key: Qt.Key_Space, text: " " },
    { name: "left", tip: "Left", d: "M16 6v12L7 12Z", key: Qt.Key_Left, text: "" },
    { name: "up", tip: "Up", d: "M6 16h12L12 7Z", key: Qt.Key_Up, text: "" },
    { name: "down", tip: "Down", d: "M6 8h12l-6 9Z", key: Qt.Key_Down, text: "" },
    { name: "right", tip: "Right", d: "M8 6v12l9-6Z", key: Qt.Key_Right, text: "" },
    { name: "tab", tip: "Tab", d: "M5 6l6 6-6 6M18 5v14", key: Qt.Key_Tab, text: "\t" },
    { name: "escape", tip: "Esc", d: "M4 12a8 8 0 1 0 8-8M10.5 10.5 3.5 3.5M3.5 8.5v-5h5", key: Qt.Key_Escape, text: "" },
    { name: "return", tip: "Return", d: "M20 5v7a3 3 0 0 1-3 3H5M9 11l-4 4 4 4", key: Qt.Key_Return, text: "\r" },
    { name: "help", tip: "June's keys", d: "M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01" },
  ]

  Row {
    id: row
    anchors.verticalCenter: parent.verticalCenter
    anchors.left: parent.left; anchors.right: parent.right
    anchors.leftMargin: 6; anchors.rightMargin: 6
    readonly property real size: Math.min(34, width / bar.tools.length)
    spacing: bar.tools.length > 1 ? (width - size * bar.tools.length) / (bar.tools.length - 1) : 0
    Repeater {
      model: bar.tools
      delegate: Rectangle {
        id: press
        required property var modelData
        readonly property bool lit: (modelData.mod ?? 0) !== 0 && (bar.sticky & modelData.mod) !== 0
        objectName: "editorTool_" + modelData.name
        width: row.size; height: row.size
        radius: Theme.consoleLook ? 4 : width / 2
        color: lit ? Qt.alpha(bar.colors.cursor, 0.28) : area.containsMouse ? Qt.rgba(1, 1, 1, 0.08) : "transparent"
        Shape {
          anchors.centerIn: parent
          width: 24; height: 24
          scale: 20 / 24
          preferredRendererType: Shape.CurveRenderer
          ShapePath {
            fillColor: "transparent"
            strokeColor: press.lit ? bar.colors.cursor : bar.colors.fg
            strokeWidth: 2
            capStyle: ShapePath.RoundCap
            joinStyle: ShapePath.RoundJoin
            PathSvg { path: press.modelData.d }
          }
        }
        MouseArea {
          id: area
          anchors.fill: parent
          hoverEnabled: true
          cursorShape: Qt.PointingHandCursor
          onClicked: {
            const t = press.modelData;
            if (t.mod) bar.toggle(t.mod);
            else if (t.command) bar.command(t.command);
            else if (t.name === "help") bar.help();
            else bar.key(t.key, t.mods ?? 0, t.text ?? "");
          }
        }
        Accessible.role: Accessible.Button
        Accessible.name: modelData.tip
      }
    }
  }
}
