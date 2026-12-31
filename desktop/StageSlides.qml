// June's pictures over the living comic's stage while she talks them through (slides.mjs; Jon, 2026-12-29): the one her
// words are on fills it, she looks on from a corner, and the camera moves in on, or rings, the part she points at. The
// next picture pushes the last one off.
import QtQuick
import QtQuick.Shapes
import "slides.mjs" as Slides

Item {
  id: show
  // slides.mjs slidesOf, which of them is up (-1 for none), and the files they number.
  property var slides: []
  property int at: -1
  property var files: []
  property string pictures: ""
  // Where the media keys end and how large the words are, which stand under the picture.
  property real foot: 0
  // What the headlines along the top take of it.
  property real head: 0
  property real size: 20
  // For a job card held up in a picture's place (StageTicket.qml): a file with a `ticket` and no url.
  property var clankers: null
  property real time: 0
  property bool moves: true
  // The picture is held: the camera waits.
  property bool held: false
  // She, as she stands on the stage behind: what to draw in the corner, and her face there.
  property Item her: null
  property real faceX: 0
  property real faceY: 0
  property real face: 100
  signal open(var item)
  readonly property var slide: at >= 0 ? slides[at] ?? null : null
  // A photo of a throwback may be out of reach by then, and June keeps the stage.
  property string lost: "none"
  onSlidesChanged: lost = "none"
  readonly property bool on: slide !== null && slide.file >= 0 && (files[slide.file]?.url ?? "") !== lost
  readonly property var shown: { const out = []; for (const s of slides) if (s.file >= 0 && out.indexOf(s.file) < 0) out.push(s.file); return out; }
  readonly property string shownKey: shown.join()
  property var cards: []
  onShownKeyChanged: cards = shown
  Component.onCompleted: cards = shown
  // Later slides lie on top of earlier ones as they come.
  property int turn: 0
  // The one that lies on top, and how the camera has it.
  property int upper: -1
  property var place: ({ x: 0, y: 0, w: 0, h: 0, part: null })
  visible: opacity > 0
  opacity: on ? 1 : 0
  Behavior on opacity { enabled: show.moves; NumberAnimation { duration: 260 } }
  clip: true

  Repeater {
    model: show.cards
    delegate: Item {
      id: card
      required property var modelData
      readonly property var file: show.files[modelData] ?? null
      readonly property string url: file ? file.picture ? show.pictures + file.picture : file.url ?? "" : ""
      readonly property bool up: show.on && show.slide.file === modelData
      // The slide it was last up for, which it keeps while the next one comes over it.
      property var slide: ({ file: -1, how: "", box: null })
      property bool settled: false
      function take() {
        // Not by `up`: a binding may still have the slide before.
        const now = show.on && show.slide.file === modelData;
        if (!now) { settled = false; ring.drawn = 0; return; }
        const before = settled;
        slide = show.slide;
        if (!before) { z = ++show.turn; show.upper = modelData; if (show.moves && show.opacity > 0.5) enter.restart(); else x = 0; settled = true; }
        if (show.moves) { drift.restart(); rings.restart(); } else ring.drawn = 1;
      }
      Connections { target: show; function onSlideChanged() { card.take(); } }
      Component.onCompleted: take()
      width: show.width; height: show.height
      // Covered ones wait; the last one stays while she comes back.
      visible: z > 0 && (z === show.turn || show.pushing)
      Rectangle { anchors.fill: parent; color: "#17131d" }
      // A job card stands on one of the comic's own panel grounds.
      Rectangle {
        visible: slip.active; anchors.fill: parent; clip: true
        readonly property var tone: card.file?.ticket?.tone ?? ({ ground: "#53b1e6", deep: "#1d4f91" })
        color: tone.ground
        // A broad slant of its shade across it, and the printer's dots.
        Rectangle { width: parent.width * 1.6; height: parent.height * 0.5; x: -parent.width * 0.3; y: parent.height * 0.36; rotation: -14; color: parent.tone.deep; opacity: 0.9 }
        StageDots { anchors.fill: parent; ink: parent.tone.deep; opacity: 0.6; pitch: 19 }
      }
      // The picture itself, blurred to nothing but its colours, behind it.
      Image { anchors.fill: parent; source: card.url; sourceSize.width: 14; asynchronous: true; smooth: true; fillMode: Image.PreserveAspectCrop; opacity: 0.42 }
      Item {
        id: scene
        anchors.fill: parent
        property real near: 1
        onPlaceChanged: if (card.up) show.place = place
        readonly property var place: slip.item ? Slides.held(slip.item.implicitWidth, slip.item.implicitHeight, show.width, show.height, show.foot, show.size, show.head) : Slides.frame(card.slide, Math.max(1, art.implicitWidth), Math.max(1, art.implicitHeight), show.width, show.height, show.foot, show.size)
        transform: Scale {
          origin.x: card.slide.box ? scene.place.x + scene.place.w * (card.slide.box[0] + card.slide.box[2] / 2) / 100 : show.width / 2
          origin.y: card.slide.box ? scene.place.y + scene.place.h * (card.slide.box[1] + card.slide.box[3] / 2) / 100 : (show.height - show.foot) / 2
          xScale: scene.near; yScale: scene.near
        }
        Rectangle { visible: art.status === Image.Ready; anchors.fill: art; anchors.margins: -3; color: "#1b1a1f"; radius: 3 }
        Image {
          id: art
          source: card.url
          sourceSize.width: 2400; sourceSize.height: 2400
          asynchronous: true; mipmap: true; autoTransform: true
          onStatusChanged: if (status === Image.Error && card.file?.media) show.lost = card.url
          x: scene.place.x; y: scene.place.y; width: scene.place.w; height: scene.place.h
          readonly property bool glides: show.moves && card.settled && card.up && status === Image.Ready && !show.pushing
          Behavior on x { enabled: art.glides; NumberAnimation { duration: 780; easing.type: Easing.InOutCubic } }
          Behavior on y { enabled: art.glides; NumberAnimation { duration: 780; easing.type: Easing.InOutCubic } }
          Behavior on width { enabled: art.glides; NumberAnimation { duration: 780; easing.type: Easing.InOutCubic } }
          Behavior on height { enabled: art.glides; NumberAnimation { duration: 780; easing.type: Easing.InOutCubic } }
        }
        Loader {
          id: slip
          active: (card.file?.ticket ?? null) !== null
          x: scene.place.x; y: scene.place.y
          scale: item ? scene.place.w / item.implicitWidth : 1
          rotation: -1.2
          transformOrigin: Item.TopLeft
          sourceComponent: card.file?.ticket?.show ? drawn : printed
          Component { id: drawn; StageBoard { card: show.files[modelData]?.ticket ?? ({}); clankers: show.clankers; time: show.time; moves: show.moves; up: show.on && show.slide.file === modelData } }
          Component { id: printed; StageTicket { moves: show.moves; up: show.on && show.slide.file === modelData; card: file.ticket; clankers: show.clankers; time: show.time; readonly property var file: show.files[modelData]?.ticket ? show.files[modelData] : ({ ticket: { title: "", who: "", state: "", org: "", harness: "", steps: null, facts: [], urgent: false } }) } }
        }
        Shape {
          id: ring
          anchors.fill: parent
          property real drawn: 0
          readonly property var round: scene.place.ring ? Slides.loop(scene.place.ring) : []
          readonly property var line: round.slice(0, Math.ceil(round.length * drawn)).map(p => Qt.point(p.x, p.y))
          visible: line.length > 1
          preferredRendererType: Shape.CurveRenderer
          ShapePath { strokeColor: "#b01b1a1f"; strokeWidth: 9; fillColor: "transparent"; capStyle: ShapePath.RoundCap; joinStyle: ShapePath.RoundJoin; PathPolyline { path: ring.line } }
          ShapePath { strokeColor: "#ffd363"; strokeWidth: 5; fillColor: "transparent"; capStyle: ShapePath.RoundCap; joinStyle: ShapePath.RoundJoin; PathPolyline { path: ring.line } }
        }
      }
      NumberAnimation { id: enter; target: card; property: "x"; from: show.width; to: 0; duration: 420; easing.type: Easing.OutCubic; onRunningChanged: show.pushing = running }
      // It never quite stands still.
      NumberAnimation { id: drift; paused: running && show.held; target: scene; property: "near"; from: 1; to: 1.045; duration: 12000; easing.type: Easing.OutSine }
      SequentialAnimation { id: rings; PropertyAction { target: ring; property: "drawn"; value: 0 } PauseAnimation { duration: 620 } NumberAnimation { target: ring; property: "drawn"; to: 1; duration: 480; easing.type: Easing.InOutQuad } }
      HoverHandler { cursorShape: Qt.PointingHandCursor }
      TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: show.open(card.file.ticket ? { ticket: card.file.ticket } : { kind: card.file.preview ?? "picture", url: card.url, name: card.file.name || "picture" }) }
    }
  }
  property bool pushing: false

  // June, looking on: the stage behind, round her face, in a panel of her own.
  Rectangle {
    id: inset
    readonly property var spot: Slides.corner(show.place, show.width, show.height, show.foot, show.size, show.head)
    width: spot.w; height: spot.h
    z: 1000000
    x: spot.x; y: spot.y
    Behavior on x { enabled: show.moves && show.opacity === 1; NumberAnimation { duration: 420; easing.type: Easing.OutBack } }
    Behavior on y { enabled: show.moves && show.opacity === 1; NumberAnimation { duration: 420; easing.type: Easing.OutBack } }
    rotation: x < show.width / 2 ? -2.5 : 2.5
    color: "#1b1a1f"; radius: 3
    // On the radio her picture is framed in the story's own colour.
    readonly property var tone: show.files[show.upper]?.ticket?.tone ?? null
    Rectangle { visible: inset.tone !== null; z: -1; anchors { fill: parent; margins: -5 } color: inset.tone?.pop ?? "#1b1a1f"; border.color: "#1b1a1f"; border.width: 3; radius: 4 }
    scale: show.on ? 1 : 0.6
    Behavior on scale { enabled: show.moves; NumberAnimation { duration: 300; easing.type: Easing.OutBack } }
    ShaderEffectSource {
      anchors.fill: parent; anchors.margins: 3
      sourceItem: show.visible ? show.her : null
      live: true; hideSource: false; smooth: true
      // Her crown may be past the top of the stage, where there is nothing to see.
      sourceRect: Qt.rect(show.faceX - show.face * 0.95, Math.max(0, show.faceY - show.face), show.face * 1.9, show.face * 1.9 * inset.height / inset.width)
    }
  }
}
