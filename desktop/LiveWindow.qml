// Live June: the desktop client's minimised form, the bottom of the strip on its own (see "Live June, the minimised
// form" in docs/interfaces.org). June herself in her room with the living comic on (LivingComic.qml), else her newest
// panel, sits at the middle of the focused screen's bottom; summoned, her compose bar is under it. Above it, the patrol
// holds one small clanker for each session at work. She rises from below the screen's edge when she shows and sinks back
// into it. Only what is drawn takes the mouse; the keyboard only while the compose bar is open. She never grows: whatever
// wants more room, Tab among them, goes to June's window. The shell decides when she shows (see live.mjs).
import QtQuick
import QtQuick.Effects
import Quickshell
import Quickshell.Wayland

PanelWindow {
  id: win

  property bool shown: false
  // The strip's newest panel (shell.qml strip.get(0).json), and what Panel draws it with.
  property string panelJson: ""
  // The living comic to show in the panel's place (shell.qml), or null for the panel.
  property Component living: null
  property string activity: ""
  property var poses: []
  property real now: Date.now()
  property real hourOverride: -1
  property var scenery: ({ rooms: [], plates: [], props: [] })
  property var sky: null
  property string attached: ""
  property bool inputShown: false
  // Another window was clicked: the keyboard is wherever the pointer is (Hyprland gives it to the window under it), and hers
  // again when she next opens to be answered.
  property bool keysAway: false
  // The compose bar's hooks, as the strip's has them.
  property var voice: null
  // The microphone, for her compose bar (Hearing.qml).
  property var ear: null
  property var send: (text, followUp, voice) => true
  // What the user said to June, newest first, for Up in the compose bar.
  property var history: []
  property var stop: () => {}
  // Suggestions of what to say (Prompts.qml).
  property var prompts: null
  // The messages what is sent will answer.
  property var flags: []
  property var unflag: id => {}
  property var attachments: []
  // Her bar is too small to show a picture in: June's window opens with it.
  property var preview: null
  property var unattach: (index) => {}
  property var paste: (fallback) => fallback()
  property var pick: () => {}
  readonly property bool hovered: hover.hovered
  // Whether June, live, is still saying something.
  property bool midway: false
  // Height from the screen's bottom edge to the top of June's panel, for PatrolWindow to perch right on it.
  readonly property real panelTopFromBottom: (cell.item ? panel.height : 0) + (inputShown ? gap + composer.height : 0) + dock + gap
  // The draft every compose bar shares (Composer.qml), so it goes to June's window with the user.
  property string draft: ""
  property var setDraft: null
  // June's window is wanted.
  signal openWindow()
  signal dismissed()

  // The strip's width and side margins, and the compose bar's place at the bottom.
  readonly property int margin: 16
  readonly property int dock: 22
  readonly property int gap: 8
  // Room around what is drawn for the shadow behind her panel and the patrol, as far as the screen allows; the content
  // sits inside it, so the panel and the compose bar stay in their place.
  readonly property int halo: 28
  readonly property real stripSpan: Math.min(Theme.stripWidth, (win.screen ? win.screen.width : Theme.stripWidth + 32) - 32)
  readonly property real side: Math.max(0, Math.min(halo, ((win.screen ? win.screen.width : stripSpan) - stripSpan) / 2))

  // Rising from below the edge, and sinking back before the window goes.
  property real rise: 0
  Behavior on rise { NumberAnimation { duration: 190; easing.type: Easing.OutCubic } }
  visible: shown || rise > 0.001
  onShownChanged: {
    rise = shown ? 1 : 0;
    if (shown && inputShown) Qt.callLater(takeKeys);
  }

  anchors { bottom: true }
  implicitWidth: stripSpan + 2 * side
  implicitHeight: Math.min((win.screen ? win.screen.height : 900) - 40, content.implicitHeight)
  exclusionMode: ExclusionMode.Ignore
  color: "transparent"
  WlrLayershell.layer: WlrLayer.Overlay
  WlrLayershell.namespace: "june-live"
  WlrLayershell.keyboardFocus: !inputShown ? WlrKeyboardFocus.None : keysAway ? WlrKeyboardFocus.OnDemand : WlrKeyboardFocus.Exclusive
  /** Her microphone, as a press on it; false where there is none, or something is written already. */
  function listen() { if (!composer.hears) { composer.flash(); return false; } ear.start(composer); return true; }
  readonly property bool speaking: composer.speaking
  function takeKeys() { if (inputShown && !speaking) composer.focusInput(); }
  // Only what is drawn takes the mouse; the rest lets clicks through to the desktop.
  mask: Region { item: drawn }

  onInputShownChanged: if (inputShown) { keysAway = false; composer.focusInput(); }

  // There is only typing here: Escape puts her away, whatever has the keys, and what was being written is kept.
  Shortcut {
    sequence: "Escape"
    enabled: win.inputShown
    onActivated: win.dismissed()
  }

  HoverHandler { id: hover }

  // The span of what is drawn, for the mask, where the content comes to rest. Outside the content: Quickshell's Region
  // recomputes only when its own item moves, so inside the rising content it kept the place it had below the window.
  Item {
    id: drawn
    x: content.x + win.margin
    y: panel.y
    width: content.width - 2 * win.margin
    height: (win.inputShown ? composer.y + composer.height : panel.y + panel.height) - panel.y
  }

  Item {
    id: content
    x: win.side
    // Its own from the start: the window itself is 100 wide until it is up.
    width: win.stripSpan
    height: parent.height
    implicitHeight: win.halo + panel.height + (win.inputShown ? win.gap + composer.height : 0) + win.dock
    transform: Translate { y: (1 - win.rise) * (content.implicitHeight + 24) }

    // A soft shadow behind her panel. Not in the mask: clicks pass through it.
    RectangularShadow {
      visible: cell.item !== null
      x: panel.x
      y: panel.y
      width: panel.width
      height: panel.height
      radius: 8
      blur: 20
      spread: 0
      color: Qt.rgba(0, 0, 0, 0.42)
    }

    // Her newest panel, or June live; a click on a panel opens her window.
    Item {
      id: panel
      x: win.margin
      width: parent.width - 2 * win.margin
      height: cell.item ? cell.item.height : 0
      anchors.bottom: win.inputShown ? composer.top : parent.bottom
      anchors.bottomMargin: win.inputShown ? win.gap : win.dock
      Loader {
        id: cell
        width: parent.width
        sourceComponent: win.living !== null ? livingCell : win.panelJson === "" ? null : Theme.consoleStyle ? consoleCell : comicCell
      }
      Component {
        id: livingCell
        Rectangle {
          // Half as tall as it is wide shows June and some of her room, where the screen has that much.
          implicitHeight: Math.round(Math.min(width / 2, (win.screen ? win.screen.height : 900) - 260))
          color: Theme.paper
          Loader { anchors.fill: parent; sourceComponent: win.living }
          // The panel's own frame, over her picture's edges.
          Rectangle { anchors.fill: parent; color: "transparent"; border.color: Theme.ink; border.width: 3 }
        }
      }
      Component {
        id: comicCell
        Panel {
          voice: win.voice
          json: win.panelJson
          width: panel.width
          newest: true
          activity: win.activity
          poses: win.poses
          now: win.now
          hourOverride: win.hourOverride
          scenery: win.scenery
          sky: win.sky
          attached: win.attached
        }
      }
      Component {
        id: consoleCell
        ConsolePanel {
          voice: win.voice
          json: win.panelJson
          width: panel.width
          newest: true
          activity: win.activity
        }
      }
      // A press on live June is hers: a poke, her keys, a clanker.
      TapHandler { enabled: win.living === null; onTapped: win.openWindow() }
    }

      // Her compose bar. Esc puts her away; Tab goes to June's window.
      Composer {
        id: composer
        voice: win.voice
        ear: win.ear
        visible: win.inputShown
        x: win.margin
        width: parent.width - 2 * win.margin
        anchors.bottom: parent.bottom
        anchors.bottomMargin: win.dock
        send: win.send
        history: win.history
        stop: win.stop
        prompts: win.prompts
        flags: win.flags
        unflag: win.unflag
        draft: win.draft
        setDraft: win.setDraft
        attachments: win.attachments
        unattach: win.unattach
        preview: win.preview
        paste: win.paste
        pick: win.pick
        tabAction: () => win.openWindow()
        escAction: () => win.dismissed()
      }
  }
}
