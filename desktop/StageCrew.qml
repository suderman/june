// A clanker in the pilot, on the stage or in the scroll: its approved drawing for the task's state, mirrored to face June,
// its name, and live its noise. Its eye brightens with its voice (`glow`, 0 to 1), since it has no mouth.
import QtQuick
import QtQuick.Shapes
import "clankers.mjs" as Clankers

Item {
  id: crew
  required property var clankers
  property var beat: null
  // How wide its body is drawn. Its arms and rotor reach past that, by a quarter each side and a fifth above, and the
  // whole of it takes that room, so nothing beside it covers a claw.
  property real size: 46
  property real glow: 0
  property bool noisy: false
  // Set by the stage: how far it is from its place, in pixels, as it flies in and hovers.
  property real offX: 0
  property real offY: 0
  readonly property var art: beat ? Clankers.clankerArt(clankers, beat.harness, Clankers.clankerState(beat.signal)) : null
  readonly property var body: art ? art.body : [0, 0, 1, 1]
  readonly property bool turned: art !== null && art.facing === "left"
  readonly property real unit: size / body[2]
  readonly property real bodyH: unit * body[3] * (art ? art.size[1] / art.size[0] : 1)
  readonly property point eye: art ? Qt.point(reach + size * (turned ? body[0] + body[2] - art.eye[0] : art.eye[0] - body[0]) / body[2], rotor + bodyH * (art.eye[1] - body[1]) / body[3]) : Qt.point(0, 0)
  readonly property real reach: size * 0.25
  readonly property real rotor: size * 0.18
  width: size + reach * 2
  height: rotor + bodyH + tag.height + 2

  Item {
    id: flyer
    x: crew.reach + crew.offX; y: crew.rotor + crew.offY
    width: crew.size; height: crew.bodyH
    Image {
      x: -(crew.turned ? 1 - crew.body[0] - crew.body[2] : crew.body[0]) * crew.unit
      y: -crew.body[1] * height
      width: crew.unit; height: crew.unit * (crew.art ? crew.art.size[1] / crew.art.size[0] : 1)
      source: crew.art ? crew.art.url : ""
      sourceSize.width: Math.ceil(width * 1.5)
      mirror: crew.turned
      asynchronous: true
      mipmap: true
    }
    Shape {
      x: crew.eye.x - crew.reach - width / 2; y: crew.eye.y - crew.rotor - height / 2
      width: crew.size * 0.62; height: width
      opacity: crew.glow * 0.62
      visible: opacity > 0.02
      ShapePath {
        strokeColor: "transparent"
        fillGradient: RadialGradient {
          centerX: crew.size * 0.31; centerY: centerX; centerRadius: crew.size * 0.31; focalX: centerX; focalY: centerY
          GradientStop { position: 0; color: Qt.alpha(Qt.lighter(Clankers.clankerColours(crew.beat ? crew.beat.harness : "").eye, 1.35), 1) }
          GradientStop { position: 0.45; color: Qt.alpha(Clankers.clankerColours(crew.beat ? crew.beat.harness : "").eye, 0.6) }
          GradientStop { position: 1; color: "transparent" }
        }
        PathAngleArc { centerX: crew.size * 0.31; centerY: centerX; radiusX: crew.size * 0.31; radiusY: radiusX; startAngle: 0; sweepAngle: 360 }
      }
    }
    // Its noise, lettered low by its body like a comic's.
    Text {
      visible: crew.noisy && crew.art !== null
      text: crew.art ? crew.art.sound : ""
      x: crew.size / 2 - width / 2; y: crew.bodyH - height * 0.62
      rotation: -5
      font.family: Theme.robot; font.bold: true; font.pixelSize: Math.max(18, crew.size * 0.3)
      color: Clankers.clankerLook(crew.beat ? crew.beat.harness : "", Theme.neon).sound
      style: Text.Outline
      styleColor: Theme.neon ? "#0e0b18" : "#fffcf5"
    }
  }
  Rectangle {
    id: tag
    x: (crew.width - width) / 2 + crew.offX
    y: crew.rotor + crew.bodyH + (crew.noisy ? 8 : 2) + crew.offY
    width: name.width + 10; height: name.height
    radius: 3
    color: Theme.surface
    Text { id: name; anchors.centerIn: parent; text: crew.beat ? crew.beat.name ?? "" : ""; font.family: Theme.robot; font.pixelSize: 16; color: Theme.surfaceInk }
  }
}
