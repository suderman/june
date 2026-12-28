// The living comic pilot's window (run it with the pilot's `run`, never from June's desktop service). It reads the
// approved art, the cels made from it and an invented day, with its voices, from disk. It has no connection to June's daemon.
import QtQuick
import Quickshell
import Quickshell.Io
import "compose.mjs" as Compose
import "scenery.mjs" as Scenery
import "clankers.mjs" as Clankers
import "stage-talk.mjs" as Talk

ShellRoot {
  id: root
  readonly property string art: Quickshell.env("STAGE_ART") + "/"
  readonly property string home: Quickshell.env("STAGE_HOME") + "/"
  readonly property string fonts: Quickshell.env("JUNE_DESKTOP_FONTS") || ""
  function read(view) { return JSON.parse(view.text()); }
  FileView { id: manifestFile; path: root.art + "manifest.json"; blockLoading: true }
  FileView { id: dayFile; path: root.home + "story/day/day.json"; blockLoading: true }
  FileView { id: mouthFile; path: root.home + "story/day/voice/mouths.json"; blockLoading: true }
  readonly property var manifest: read(manifestFile)
  readonly property var day: read(dayFile)
  readonly property var names: { const out = ["idle-attentive"]; for (const b of day.history.concat(...day.arrivals, day.asks.map(a => a.reply.beat))) if (b.pose && !out.includes(b.pose)) out.push(b.pose); return out; }
  Instantiator {
    id: celFiles
    model: root.names
    delegate: FileView { required property string modelData; path: root.home + "cels/art/" + modelData + "/cel.json"; blockLoading: true }
  }
  function poseSet() {
    const out = {};
    for (let i = 0; i < names.length; i++) {
      const entry = manifest.poses[names[i]];
      const cel = JSON.parse(celFiles.objectAt(i).text());
      out[names[i]] = { url: "file://" + art + entry.file, cels: "file://" + home + "cels/art/" + names[i] + "/", size: entry.size, face: entry.face, eyes: cel.eyes, mouth: cel.mouth ?? null };
    }
    return out;
  }
  property var poses: null
  Component.onCompleted: poses = poseSet()

  FontLoader { source: root.fonts ? "file://" + root.fonts + "/ShantellSans[BNCE,INFM,SPAC,wght].ttf" : "" }
  FontLoader { source: root.fonts ? "file://" + root.fonts + "/ShantellSans-Italic[BNCE,INFM,SPAC,wght].ttf" : "" }
  FontLoader { source: root.fonts ? "file://" + root.fonts + "/DelaGothicOne-Regular.ttf" : "" }
  FontLoader { source: root.fonts ? "file://" + root.fonts + "/ZenKakuGothicNew-Bold.ttf" : "" }
  FontLoader { source: root.fonts ? "file://" + root.fonts + "/ZenKakuGothicNew-Regular.ttf" : "" }
  Binding { target: Theme; property: "dark"; value: Quickshell.env("STAGE_DARK") === "1" }

  FloatingWindow {
    id: window
    title: "June: living comic pilot"
    implicitWidth: Number(Quickshell.env("STAGE_WIDTH") || 1120)
    implicitHeight: Number(Quickshell.env("STAGE_HEIGHT") || 760)
    minimumSize: Qt.size(340, 520)
    color: Theme.paper
    onClosed: Qt.quit()

    FocusScope {
      id: page
      anchors.fill: parent
      focus: true
      readonly property bool narrow: width < 700
      readonly property int edge: narrow ? 10 : 18

      // What the invented daemon has still to send, and the next line of the user's.
      property int arrived: 0
      property int asked: 0
      readonly property var draft: loader.item && root.day.asks[asked] && loader.item.working === "" ? root.day.asks[asked] : null
      readonly property int coming: root.day.arrivals.length - arrived
      function arrive() { if (loader.item && coming > 0) loader.item.arrive(root.day.arrivals[arrived++]); }
      function send() {
        if (!draft) return;
        const a = draft;
        asked++;
        loader.item.send(a.send);
        work.reply = a.reply;
        work.begun = false; work.interval = 900; work.restart();
      }
      // June at work on what the user asked, then her answer: what her daemon would send. It never looks at where the reader is.
      Timer {
        id: work
        property var reply: null
        property bool begun: false
        onTriggered: {
          if (!begun) { begun = true; loader.item.working = reply.work; interval = reply.takes; restart(); return; }
          loader.item.arrive([Object.assign({}, reply.beat, { time: loader.item.t.beats[loader.item.t.beats.length - 1].time })]);
        }
      }
      function restart() { work.stop(); arrived = 0; asked = 0; loader.active = false; loader.active = Qt.binding(() => root.poses !== null); page.forceActiveFocus(); }

      Keys.onPressed: event => { if (!(event.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier))) event.accepted = page.act(event.key, event.text); }
      Rectangle { anchors.fill: parent; color: Theme.paper }
      function act(key, text) {
        const talk = loader.item;
        if (!talk) return false;
        if (key === Qt.Key_Escape) return talk.out();
        if (key === Qt.Key_Space) { if (talk.t.play) talk.pause(); else talk.replayScene(); }
        else if (key === Qt.Key_Left || key === Qt.Key_Right) talk.turnBy(key === Qt.Key_Right ? 1 : -1);
        else if (key === Qt.Key_Down || key === Qt.Key_Up) talk.scrollBy(key === Qt.Key_Down ? 70 : -70);
        else if (key === Qt.Key_PageDown || key === Qt.Key_PageUp) talk.scrollBy((key === Qt.Key_PageDown ? 0.8 : -0.8) * talk.height);
        else if (key === Qt.Key_Home) talk.scrollBy(-1e6);
        else if (key === Qt.Key_End || text === "n" || text === ".") talk.toNow();
        else if (key === Qt.Key_Return || key === Qt.Key_Enter) page.send();
        else if (text === "/") talk.setFinding(true);
        else if (text === "a") page.arrive();
        else if (text === "v") page.auto = !page.auto;
        else if (text === "m") page.nextMotion();
        else if (text === "d") Theme.dark = !Theme.dark;
        else if (text === "R") page.restart();
        else return false;
        return true;
      }
      // Whoever asked the desktop for less motion starts at still. Qt before 6.12 cannot say, hence the switch in sight.
      property string motion: Quickshell.env("STAGE_MOTION") || (Qt.styleHints.accessibility?.motionPreference === 1 ? "still" : "full")
      property bool auto: Quickshell.env("STAGE_VOICE") !== "manual"
      function nextMotion() { motion = motion === "full" ? "gentle" : motion === "gentle" ? "still" : "full"; }

      Item {
        id: top
        x: page.edge; y: page.narrow ? 4 : 8
        width: parent.width - page.edge * 2; height: 40
        Text { id: name; anchors.verticalCenter: parent.verticalCenter; text: "june"; font.family: Theme.display; font.pixelSize: 24; color: Theme.pageInk }
        Text { anchors { left: name.right; leftMargin: 12; baseline: name.baseline } text: !loader.item ? "" : loader.item.t.beats.filter(b => b.day === root.day.today).length + " said today"; font.family: Theme.caption; font.pixelSize: 14; color: Theme.muted }
      }
      Loader {
        id: loader
        x: page.edge; y: top.y + top.height
        width: parent.width - page.edge * 2
        height: bottom.y - y - 8
        active: root.poses !== null
        sourceComponent: StageScroll {
          day: root.day
          mouths: root.read(mouthFile)
          clips: "file://" + root.home + "story/day/voice/"
          pictures: "file://" + root.home + "story/day/pictures/"
          poses: root.poses
          marksArt: { const out = {}; for (const k in root.manifest.faceMarks) out[k] = "file://" + root.art + root.manifest.faceMarks[k]; return out; }
          scenery: Scenery.mergeScenery([Scenery.readScenery(root.manifest, "file://" + root.art)])
          clankers: Clankers.readClankers(root.manifest, "file://" + root.art)
          hour: Number(Quickshell.env("STAGE_HOUR") || (Theme.neon ? 21.5 : 14))
          motion: page.motion
          auto: page.auto
          heardAfter: Number(Quickshell.env("STAGE_HEARD_AFTER") || 0)
          onLetGo: forceActiveFocus()
          onPreview: item => link(item.url)
          onLink: url => { page.lastLink = url; if (!Quickshell.env("STAGE_QUIET")) Qt.openUrlExternally(url); }
        }
      }
      property string lastLink: ""
      Item {
        id: bottom
        x: page.edge
        width: parent.width - page.edge * 2
        height: 44 + (page.narrow ? 38 : 42)
        y: parent.height - height - (page.narrow ? 4 : 8)
        // Where the composer goes. The pilot only offers the day's next line.
        Rectangle {
          width: parent.width; height: 42; radius: 21
          color: Theme.surface; border.color: Theme.edge; border.width: 1.5
          Text {
            x: 18; width: parent.width - x - (sendTab.visible ? sendTab.width + 16 : 18); height: parent.height
            verticalAlignment: Text.AlignVCenter; elide: Text.ElideRight
            text: page.draft ? page.draft.send.text : "to june…"
            font.family: Theme.caption; font.pixelSize: 15; color: page.draft ? Theme.surfaceInk : Theme.muted
          }
          PressTab { id: sendTab; visible: page.draft !== null; small: true; anchors { right: parent.right; rightMargin: 10; verticalCenter: parent.verticalCenter } text: "Send"; kind: "primary"; onClicked: { page.send(); page.forceActiveFocus(); } Accessible.role: Accessible.Button; Accessible.name: "Send the next line" }
        }
        // The pilot's own switches, which June would not have here.
        Row {
          y: 48; height: 36
          spacing: page.narrow ? 5 : 8
          PressTab { anchors.verticalCenter: parent.verticalCenter; small: true; enabled: page.coming > 0; text: (page.narrow ? "New" : "Something new") + " (" + page.coming + ")"; onClicked: { page.arrive(); page.forceActiveFocus(); } Accessible.role: Accessible.Button; Accessible.name: "June has something new, " + page.coming + " left" }
          PressTab { anchors.verticalCenter: parent.verticalCenter; small: true; text: page.auto ? (page.narrow ? "Auto" : "Automatic") : "Manual"; kind: page.auto ? "primary" : "secondary"; onClicked: { page.auto = !page.auto; page.forceActiveFocus(); } Accessible.role: Accessible.Button; Accessible.name: "Her voice: " + text }
          PressTab { anchors.verticalCenter: parent.verticalCenter; small: true; text: page.width < 400 ? ({ full: "Full", gentle: "Gentle", still: "Still" })[page.motion] : ({ full: "Full motion", gentle: "Gentle", still: "Still" })[page.motion]; onClicked: { page.nextMotion(); page.forceActiveFocus(); } Accessible.role: Accessible.Button; Accessible.name: "Motion: " + page.motion }
          PressTab { anchors.verticalCenter: parent.verticalCenter; small: true; text: Theme.dark ? "Dark" : "Light"; onClicked: { Theme.dark = !Theme.dark; page.forceActiveFocus(); } Accessible.role: Accessible.Button; Accessible.name: text }
          PressTab { anchors.verticalCenter: parent.verticalCenter; small: true; text: page.narrow ? "Again" : "Start over"; onClicked: page.restart(); Accessible.role: Accessible.Button; Accessible.name: "Start over" }
        }
      }
    }
  }

  // For the pilot's own checks, on its private display.
  IpcHandler {
    target: "stage"
    function report(): string { return JSON.stringify(Object.assign({ link: page.lastLink, focus: page.activeFocus, left: page.coming, draft: page.draft !== null }, loader.item ? loader.item.report() : {})); }
    function shot(path: string): string { return page.grabToImage(r => { r.saveToFile(path); console.log("SHOT " + path); }) ? "ok" : "no"; }
    function size(w: int, h: int): void { window.implicitWidth = w; window.implicitHeight = h; }
    function press(name: string): string { return String(page.act({ right: Qt.Key_Right, left: Qt.Key_Left, home: Qt.Key_Home, end: Qt.Key_End, enter: Qt.Key_Return, space: Qt.Key_Space, down: Qt.Key_Down, up: Qt.Key_Up, pageup: Qt.Key_PageUp, pagedown: Qt.Key_PageDown, esc: Qt.Key_Escape }[name] ?? 0, name.length === 1 ? name : "")); }
    function where(id: string): string { return JSON.stringify(loader.item.where(id)); }
    function replay(id: string): void { const i = loader.item.t.beats.findIndex(b => b.id === id); loader.item.replay(Talk.exchangeOf(loader.item.t.beats, i)); }
    function land(id: string): void { loader.item.landOn(loader.item.t.beats.findIndex(b => b.id === id)); }
    function filter(kind: string): void { loader.item.setFilter(kind); }
    function find(words: string): void { if (!loader.item.finding) loader.item.setFinding(true); loader.item.type(words); }
    function scroll(by: int): void { loader.item.scrollBy(by); }
    function close(): void { loader.item.closeBand(); }
  }
}
