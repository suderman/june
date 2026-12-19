// The task sheet's bar on its desk tab, where the floor tab has its composer (Jon, 2026-12-14): as the editor's toolbar,
// the sheet's own actions rather than words nobody needs there. They stay in reach while the ticket is folded: who has
// the task, its dates, its sections all open or folded, the task before and after, and done & next. The phone's
// DeskTools (TaskSheet.kt) has the same.
import QtQuick
import QtQuick.Controls
import QtQuick.Shapes

Rectangle {
  id: bar

  // What can be done now: each a name in TOOLS. ALLOPEN says the sections are all open, so the button folds them.
  property var able: []
  property bool allOpen: false
  property string previousTitle: ""
  property string nextTitle: ""
  // What the done button does, in words ("done & next"), or "" for none.
  property string done: ""
  property bool busy: false
  signal tool(string name)

  height: Theme.barHeight
  radius: Theme.consoleStyle ? 6 : Theme.barHeight / 2
  color: Theme.surface
  border.color: Theme.rule
  border.width: 1

  // Name, what it says, and its path (24 x 24, stroked as the editor's are).
  readonly property var tools: [
    { name: "handTo", tip: "Assign (A)", d: "M12 4a4 4 0 1 1 0 8a4 4 0 1 1 0-8M4.5 20.5c0-4 3.4-6 7.5-6s7.5 2 7.5 6" },
    { name: "schedule", tip: "Schedule (w)", d: "M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V7A1.5 1.5 0 0 1 5 5.5ZM3.5 10h17M8 3v4M16 3v4" },
    { name: "deadline", tip: "Deadline (W)", d: "M5.5 21V4M5.5 4.5h12.5l-3 4.25 3 4.25H5.5" },
    { name: "sections", tip: "Open all sections (S-Tab)", d: "M7 9l5-5 5 5M7 15l5 5 5-5" },
    { name: "previous", tip: "Previous task (p)", d: "M20 12H4M11 5l-7 7 7 7" },
    { name: "next", tip: "Next task (n)", d: "M4 12h16M13 5l7 7-7 7" },
    { name: "done", tip: "Done", d: "M4.5 12.5l5 5L19.5 7" },
  ]
  // What a button says and draws now. The list itself never changes, so a button is never remade under the pointer.
  function tipOf(t) {
    if (t.name === "previous" && previousTitle) return "Previous (p) · " + previousTitle;
    if (t.name === "next" && nextTitle) return "Next (n) · " + nextTitle;
    if (t.name === "sections" && allOpen) return "Fold all sections (S-Tab)";
    if (t.name === "done" && done !== "") return done.charAt(0).toUpperCase() + done.slice(1) + " (D)";
    return t.tip;
  }
  function pathOf(t) { return t.name === "sections" && bar.allOpen ? "M7 4l5 5 5-5M7 20l5-5 5 5" : t.d; }
  function can(name) { return name === "done" ? bar.done !== "" && !bar.busy : bar.able.indexOf(name) >= 0; }

  // Who and when, the sections, moving between tasks, and done: a thin rule after the last of each group, and done filled,
  // as the one that finishes something (Jon, 2026-12-15).
  readonly property var groupEnds: ["deadline", "sections", "next"]
  // One group in the middle, evenly spaced: closer on a narrow sheet, never spread thin across a wide one.
  Row {
    id: row
    anchors.centerIn: parent
    readonly property real size: 34
    readonly property real pitch: Math.min(62, (bar.width - 12) / bar.tools.length)
    spacing: pitch - size
    Repeater {
      model: bar.tools
      delegate: Rectangle {
        id: press
        required property var modelData
        objectName: modelData.name === "done" ? "taskDetailDone" : "deskTool_" + modelData.name
        width: row.size; height: row.size
        radius: Theme.consoleStyle ? 4 : width / 2
        enabled: bar.can(modelData.name)
        opacity: enabled ? 1 : 0.3
        readonly property bool filled: modelData.name === "done" && enabled
        color: filled ? (area.containsMouse ? Qt.alpha(Theme.surfaceInk, 0.8) : Theme.surfaceInk) : area.containsMouse ? Qt.alpha(Theme.surfaceInk, 0.1) : "transparent"
        Shape {
          anchors.centerIn: parent
          width: 24; height: 24
          scale: 20 / 24
          preferredRendererType: Shape.CurveRenderer
          ShapePath {
            fillColor: "transparent"
            strokeColor: press.filled ? Theme.surface : Theme.surfaceInk
            strokeWidth: press.filled ? 2.5 : 2
            capStyle: ShapePath.RoundCap
            joinStyle: ShapePath.RoundJoin
            PathSvg { path: bar.pathOf(press.modelData) }
          }
        }
        MouseArea { id: area; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: bar.tool(press.modelData.name) }
        Accessible.role: Accessible.Button
        Accessible.name: bar.tipOf(modelData)
        ToolTip.visible: area.containsMouse
        ToolTip.delay: 500
        ToolTip.text: bar.tipOf(modelData)
        Accessible.onPressAction: bar.tool(modelData.name)
      }
    }
  }
  // Each group's rule, centred in the gap after its last button, outside the buttons so a disabled one does not fade it.
  Repeater {
    model: bar.groupEnds
    delegate: Rectangle {
      required property string modelData
      x: row.x + (bar.tools.findIndex(t => t.name === modelData) + 1) * row.pitch - row.spacing / 2 - width / 2
      anchors.verticalCenter: parent.verticalCenter
      width: 1; height: 20
      color: Theme.rule
    }
  }
}
