// Workshop Radio's picture in a small window of its own, over whatever else is open (Jon, 2026-12-30): the key at the top
// of the radio's picture floats it, and the one here puts it back in June's window. A drag on it moves it. Closing it only
// puts the picture away: the radio goes on in the small bar over June's composer. The shell says when it is up.
// Its class is june-pip, so that the compositor's own rules for such pictures place it (docs/usage.org).
import QtQuick
import Quickshell

FloatingWindow {
  id: win
  required property var shell
  signal docked()
  signal shut()
  title: "June · Workshop Radio"
  implicitWidth: 480
  implicitHeight: 270
  minimumSize: Qt.size(240, 135)
  color: Theme.paper
  visible: true
  onVisibleChanged: if (!visible) win.shut()
  // As FrameWindow.qml: the class is its own from the first frame. An older JuneTerminal knows only that window's, and leaves June's.
  Connections {
    target: win.contentItem.Window.window
    function onAfterAnimating() {
      enabled = false;
      const component = Qt.createComponent("JuneTerminal", "FrameAppId");
      const names = component.status === Component.Ready ? component.createObject(win) : null;
      if (names && "appId" in names) { names.appId = "june-pip"; names.applyTo(target); }
    }
  }
  LivingComic {
    id: picture
    objectName: "radioPicture"
    // Smaller than this it shrinks whole, as a video does: her words and the cards have no room to be laid out anew.
    readonly property real shrinks: Math.min(1, win.width / 440)
    width: win.width / shrinks
    height: win.height / shrinks
    scale: shrinks
    transformOrigin: Item.TopLeft
    shell: win.shell
    showing: win.visible
    floats: true
    onPreview: item => win.shell.lookIn(item)
    onLink: url => win.shell.openLink(url)
    onDocked: win.docked()
    onShut: win.shut()
  }
  // Over her, so that a drag is seen before what she answers a press with; a press alone goes on to her.
  Item { anchors.fill: parent; DragHandler { target: null; onActiveChanged: if (active) win.startSystemMove() } }
}
