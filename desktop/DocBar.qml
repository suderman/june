// The task sheet's bar while its desk reads a linked document (Jon, 2026-12-14), in DeskBar's place and look: back one
// level, named by what is there; then the document's sections all open or folded, its own task's sheet when it is one,
// the same document in the Editor, and straight back to the task from deeper in. The phone's DocTools (TaskSheet.kt) has
// the same.
import QtQuick
import QtQuick.Controls
import QtQuick.Shapes

Rectangle {
  id: bar

  // What back goes to, in words, and the tools there are now: "sections", "task", "editor", "home".
  property string backTo: ""
  property var able: []
  property bool allOpen: false
  // Why the Editor cannot open it, shown on its button, or "".
  property string editorNote: ""
  signal back()
  signal tool(string name)

  height: Theme.barHeight
  radius: Theme.consoleStyle ? 6 : Theme.barHeight / 2
  color: Theme.surface
  border.color: Theme.rule
  border.width: 1

  readonly property var tools: [
    { name: "sections", tip: "Open all sections (S-Tab)", d: "M7 9l5-5 5 5M7 15l5 5 5-5" },
    { name: "task", tip: "Open this task's sheet (T)", d: "M6 3.5h12a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19V5A1.5 1.5 0 0 1 6 3.5ZM8.5 12.5l2.5 2.5 4.5-5.5" },
    { name: "editor", tip: "Open in the Editor (e)", d: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" },
    { name: "home", tip: "Back to the task (X)", d: "M5 5l14 14M19 5L5 19" },
  ]
  function can(name) { return bar.able.indexOf(name) >= 0; }
  function tipOf(t) { return t.name === "sections" && bar.allOpen ? "Fold all sections (S-Tab)" : t.name === "editor" && bar.editorNote !== "" ? bar.editorNote : t.tip; }
  function pathOf(t) { return t.name === "sections" && bar.allOpen ? "M7 4l5 5 5-5M7 20l5-5 5 5" : t.d; }

  component Glyph: Shape {
    property alias d: svg.path
    width: 24; height: 24
    scale: 20 / 24
    preferredRendererType: Shape.CurveRenderer
    ShapePath {
      fillColor: "transparent"
      strokeColor: Theme.surfaceInk
      strokeWidth: 2
      capStyle: ShapePath.RoundCap
      joinStyle: ShapePath.RoundJoin
      PathSvg { id: svg }
    }
  }

  Rectangle {
    id: backPress
    objectName: "docBack"
    anchors { left: parent.left; right: row.left; verticalCenter: parent.verticalCenter; leftMargin: 6; rightMargin: 6 }
    height: 34
    radius: Theme.consoleStyle ? 4 : height / 2
    color: backArea.containsMouse ? Qt.alpha(Theme.surfaceInk, 0.1) : "transparent"
    Glyph { id: arrow; x: 5; anchors.verticalCenter: parent.verticalCenter; d: "M20 12H4M11 5l-7 7 7 7" }
    Words {
      anchors { left: arrow.right; right: parent.right; leftMargin: 6; rightMargin: 10; verticalCenter: parent.verticalCenter }
      role: "row"
      elide: Text.ElideRight
      text: bar.backTo
    }
    MouseArea { id: backArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: bar.back() }
    Accessible.role: Accessible.Button
    Accessible.name: "Back to " + bar.backTo
    Accessible.onPressAction: bar.back()
    ToolTip.visible: backArea.containsMouse
    ToolTip.delay: 500
    ToolTip.text: "Back (Esc)"
  }
  Row {
    id: row
    anchors { right: parent.right; rightMargin: 8; verticalCenter: parent.verticalCenter }
    spacing: 6
    Repeater {
      model: bar.tools
      delegate: Rectangle {
        id: press
        required property var modelData
        objectName: "docTool_" + modelData.name
        // A tool that has no use here takes no room; the Editor and the sections keep their place, dimmed.
        visible: bar.can(modelData.name) || modelData.name === "editor" || modelData.name === "sections"
        width: 34; height: 34
        radius: Theme.consoleStyle ? 4 : width / 2
        readonly property bool able: bar.can(modelData.name)
        opacity: able ? 1 : 0.3
        color: able && area.containsMouse ? Qt.alpha(Theme.surfaceInk, 0.1) : "transparent"
        Glyph { anchors.centerIn: parent; d: bar.pathOf(press.modelData) }
        MouseArea { id: area; anchors.fill: parent; hoverEnabled: true; cursorShape: press.able ? Qt.PointingHandCursor : Qt.ArrowCursor; onClicked: if (press.able) bar.tool(press.modelData.name) }
        Accessible.role: Accessible.Button
        Accessible.name: bar.tipOf(modelData)
        Accessible.onPressAction: if (press.able) bar.tool(modelData.name)
        ToolTip.visible: area.containsMouse
        ToolTip.delay: 500
        ToolTip.text: bar.tipOf(modelData)
      }
    }
  }
}
