// An HTML file's page inside a preview (Preview.qml, MediaSheet.qml), or `broken` where it cannot be drawn and its source
// shows instead. QtWebEngine ends a Quickshell that does not give Qt its program name, so it is loaded only under the
// june-desktop wrapper that has both (nix/desktop.nix).
import QtQuick
import Quickshell

Item {
  id: page
  property string url: ""
  // The item whose Keys hear what the page does not use. Escape is told apart.
  property Item keysTo: null
  readonly property bool ready: view.item?.ready ?? false
  readonly property bool broken: engineless || (view.item?.broken ?? false)
  // No page can be drawn under this wrapper, so there is nothing to try again.
  readonly property bool engineless: !view.active || view.status === Loader.Error
  readonly property bool focused: view.item?.focused ?? false
  signal escaped()
  // Arrows, Space and the page keys scroll it once it has the keys.
  function takeKeys() { view.item?.takeKeys(); }
  // Ends what plays in it, where it is scrolled to.
  function hush() { view.item?.hush(); }

  Loader {
    id: view
    anchors.fill: parent
    active: Quickshell.env("JUNE_DESKTOP_PAGES") === "1"
    source: "WebView.qml"
    onLoaded: {
      item.keysTo = Qt.binding(() => page.keysTo);
      item.url = Qt.binding(() => page.url);
      item.escaped.connect(page.escaped);
    }
  }
}
