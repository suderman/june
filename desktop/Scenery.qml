// June's room behind her, back to front: the hour's sky with the sun or moon and stars, the season's view, rain or snow,
// all through the window; the room with its window cut out; the props the day brings out. The room takes the hour's
// grade as one print, with lit bulbs in their own pass. scenery.mjs chooses and places; light.mjs gives the sky.
import QtQuick
import QtQuick.Effects
import QtQuick.Shapes
import "light.mjs" as Light
import "rooms.mjs" as Rooms

Item {
  id: scene

  required property var room
  // Where the room covers the panel (placeRoom), its window in panel coordinates.
  required property var place
  property var plate: null
  // The window's sky (skyLook).
  required property var sky
  // Placed props (placeProps).
  property var props: []
  property var windowLights: null
  required property var light
  property int seed: 0
  // What a poke has set going (rooms.mjs), by the stage's clock: the things in this room, the last poke on each by its id,
  // and who is at the window, { spec, from }, or null. Their pictures are in `rooms/` beside the ones in SHEETS.
  property real time: 0
  property var things: []
  property var poked: ({})
  property var visit: null
  property string sheets: ""
  // Out of focus behind a close framing (focusBlur), 0 to 1.
  property real blur: 0

  readonly property var win: place ? place.window : null
  readonly property real sunR: win ? Math.max(8, Math.min(win.w, win.h) * 0.09) : 0
  readonly property var starAt: [[0.12, 0.2], [0.44, 0.1], [0.7, 0.26], [0.3, 0.36], [0.86, 0.12], [0.58, 0.4]]

  Item {
    id: content
    anchors.fill: parent
    visible: false
    layer.enabled: true

    // Nothing in here is shown or hidden with `visible`: under an item that is itself hidden for its layer, Qt does not draw
    // the change, and the window stayed empty after June changed rooms. With nothing to show each is empty.
    Item {
      x: scene.win ? scene.win.x : 0
      y: scene.win ? scene.win.y : 0
      width: scene.win ? scene.win.w : 0
      height: scene.win ? scene.win.h : 0
      clip: true
      Rectangle {
        anchors.fill: parent
        gradient: Gradient {
          GradientStop { position: 0; color: scene.sky.top }
          GradientStop { position: 1; color: scene.sky.bottom }
        }
      }
      Repeater {
        model: scene.sky.stars > 0 ? scene.starAt : []
        delegate: Rectangle {
          required property var modelData
          x: modelData[0] * parent.width; y: modelData[1] * parent.height
          width: 3; height: 3; radius: 1.5
          color: "#ffffff"
          opacity: scene.sky.stars
        }
      }
      Rectangle {
        x: scene.sky.sunX * parent.width - scene.sunR
        y: scene.sky.sunY * parent.height - scene.sunR
        width: scene.sunR * 2; height: width; radius: scene.sunR
        color: scene.sky.sun
        opacity: scene.sky.sunOpacity
      }
      Image {
        source: scene.plate ? scene.plate.url : ""
        anchors.bottom: parent.bottom
        width: parent.width
        height: scene.plate ? Math.max(parent.height * 0.5, parent.width * scene.plate.height / scene.plate.width) : 0
        fillMode: Image.PreserveAspectCrop
        verticalAlignment: Image.AlignBottom
        sourceSize.width: Math.ceil(width)
        asynchronous: true
        // Its decode size follows the panel's: keep the last picture while a resize decodes the next.
        retainWhileLoading: true
        smooth: true
      }
      Shape {
        anchors.fill: parent
        ShapePath {
          strokeColor: scene.sky.falling === "snow" ? "transparent" : "#c9d6e8"
          fillColor: scene.sky.falling === "snow" ? "#ffffff" : "transparent"
          strokeWidth: 2
          capStyle: ShapePath.RoundCap
          PathSvg { path: scene.sky.falling ? Light.fallingPath(scene.sky.falling, scene.win ? scene.win.w : 0, scene.win ? scene.win.h : 0, scene.seed) : "" }
        }
      }
    }

    // Who came to the window: outside, or on the glass, so behind the frame.
    SceneVisit { of: scene }

    Image {
      id: roomImage
      source: scene.room ? scene.room.url : ""
      x: scene.place ? scene.place.x : 0
      y: scene.place ? scene.place.y : 0
      width: scene.place ? scene.place.w : 0
      height: scene.place ? scene.place.h : 0
      mirror: scene.place ? scene.place.mirror : false
      sourceSize.width: Math.ceil(width)
      sourceSize.height: Math.ceil(height)
      asynchronous: true
      retainWhileLoading: true
      smooth: true
      // Shown once this room has loaded, and through a resize's new decode (retainWhileLoading).
      property string readySource: ""
      onStatusChanged: if (status === Image.Ready) readySource = String(source)
      readonly property bool shown: status === Image.Ready || (status === Image.Loading && readySource === String(source))
    }

    // The things in it that are moving, or stay as a poke left them.
    SceneThings { of: scene; anchors.fill: parent }

    Repeater {
      model: scene.props
      delegate: Image {
        required property var modelData
        source: modelData.url
        x: modelData.x; y: modelData.y; width: modelData.w; height: modelData.h
        sourceSize.width: Math.ceil(width)
        sourceSize.height: Math.ceil(height)
        asynchronous: true
        retainWhileLoading: true
        smooth: true
      }
    }
  }

  MultiEffect {
    anchors.fill: content
    source: content
    colorization: scene.light.gradeAmount
    colorizationColor: scene.light.grade
    blurEnabled: scene.blur > 0
    blur: scene.blur
    blurMax: 24
    layer.enabled: scene.blur > 0
  }

  // A screen or an eye that is lit is as bright by night.
  SceneThings { of: scene; lit: true; anchors.fill: parent }
  // So is one at the window, with the frame and what stands on the sill laid over them again.
  Repeater {
    model: scene.visit && scene.visit.spec.lit && scene.light.gradeAmount > 0 && roomImage.shown ? 1 : 0
    delegate: Item {
      anchors.fill: parent
      SceneVisit { of: scene; lit: true }
      Item {
        id: pane
        x: scene.win ? scene.win.x : 0; y: scene.win ? scene.win.y : 0
        width: scene.win ? scene.win.w : 0; height: scene.win ? scene.win.h : 0
        visible: false
        layer.enabled: true
        Image {
          source: roomImage.source
          x: roomImage.x - pane.x; y: roomImage.y - pane.y; width: roomImage.width; height: roomImage.height
          mirror: roomImage.mirror
          sourceSize: Qt.size(Math.ceil(width), Math.ceil(height))
          asynchronous: true
        }
        Repeater {
          model: scene.props
          delegate: Image {
            required property var modelData
            source: modelData.url
            x: modelData.x - pane.x; y: modelData.y - pane.y; width: modelData.w; height: modelData.h
            sourceSize: Qt.size(Math.ceil(width), Math.ceil(height))
            asynchronous: true
          }
        }
      }
      MultiEffect {
        anchors.fill: pane
        source: pane
        autoPaddingEnabled: false
        colorization: scene.light.gradeAmount
        colorizationColor: scene.light.grade
        blurEnabled: scene.blur > 0
        blur: scene.blur
        blurMax: 24
      }
    }
  }

  Item {
    width: parent.width
    height: scene.win ? Math.max(0, scene.win.y) : 0
    clip: true
    visible: scene.windowLights !== null && roomImage.shown

    Item {
      id: mountedStrand
      readonly property var mount: scene.windowLights
      x: mount ? mount.x : 0
      y: mount ? mount.y : 0
      width: mount ? mount.w : 0
      height: mount ? mount.h : 0
      // Mirror the effect output. The effect reads the source texture before Image.mirror.
      transform: Scale { origin.x: mountedStrand.width / 2; xScale: mountedStrand.mount?.mirror ? -1 : 1 }

      Image {
        id: strand
        anchors.fill: parent
        source: parent.mount ? parent.mount.url : ""
        sourceSize.width: Math.ceil(width)
        sourceSize.height: Math.ceil(height)
        asynchronous: true
        retainWhileLoading: true
        smooth: true
        visible: false
        property string readySource: ""
        onStatusChanged: if (status === Image.Ready) readySource = String(source)
      }
      MultiEffect {
        anchors.fill: parent
        source: strand
        visible: strand.status === Image.Ready || (strand.status === Image.Loading && strand.readySource === String(strand.source))
        colorization: parent.mount?.gradeAmount ?? 0
        colorizationColor: scene.light.grade
        blurEnabled: blur > 0
        blur: parent.mount?.blur ?? 0
        blurMax: 24
      }
    }
  }
}
