// The page itself (WebPage.qml). The daemon sends it under a policy that refuses scripts and every address (src/page.ts);
// here the engine has scripts off as well, keeps nothing, goes nowhere else, and opens no menu, file picker, download or
// window. A recording in it plays only when its own control is pressed, and stops when this is unloaded.
import QtQuick
import QtWebEngine

Item {
  id: root
  property string url: ""
  property Item keysTo: null
  property bool ready: false
  property bool broken: false
  // Stepped on to another page.
  onUrlChanged: { ready = false; broken = false; }
  function takeKeys() { web.forceActiveFocus(); }
  function hush() { web.reload(); }
  readonly property bool focused: web.activeFocus
  signal escaped()
  // The engine hands on the keys it does not use to this item alone, not to those around it, and Escape to nobody.
  Keys.forwardTo: keysTo ? [keysTo] : []
  Shortcut { sequence: "Escape"; enabled: root.focused; onActivated: root.escaped() }

  WebEngineProfile {
    id: nobody
    offTheRecord: true
    httpCacheType: WebEngineProfile.NoCache
    persistentCookiesPolicy: WebEngineProfile.NoPersistentCookies
    onDownloadRequested: download => download.cancel()
  }

  WebEngineView {
    id: web
    objectName: "web"
    anchors.fill: parent
    visible: root.ready
    profile: nobody
    url: root.url
    settings {
      javascriptEnabled: false
      localStorageEnabled: false
      localContentCanAccessFileUrls: false
      localContentCanAccessRemoteUrls: false
      pluginsEnabled: false
      pdfViewerEnabled: false
      autoLoadIconsForPage: false
      dnsPrefetchEnabled: false
      hyperlinkAuditingEnabled: false
      playbackRequiresUserGesture: true
      screenCaptureEnabled: false
      webGLEnabled: false
      navigateOnDropEnabled: false
      focusOnNavigationEnabled: false
    }
    // Its own headings may be jumped to; nothing else is followed.
    onNavigationRequested: request => {
      if (String(request.url).split("#")[0] === root.url) request.accept(); else request.reject();
    }
    onContextMenuRequested: request => request.accepted = true
    onFileDialogRequested: request => { request.accepted = true; request.dialogReject(); }
    onColorDialogRequested: request => { request.accepted = true; request.dialogReject(); }
    onPermissionRequested: permission => permission.deny()
    onLoadingChanged: info => {
      if (info.status === WebEngineView.LoadSucceededStatus) root.ready = true;
      else if (info.status === WebEngineView.LoadFailedStatus && !root.ready) root.broken = true;
    }
    // What a page cannot do it complains of; that stays out of June's log.
    onJavaScriptConsoleMessage: {}
    onRenderProcessTerminated: root.broken = true
  }
}
