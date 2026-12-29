// The live part of a clanker's drawing (clanker-life.mjs), laid on it: its eye, or with `under` the light it hovers on, which goes behind it.
// It covers the drawing and turns with it; TIME at 0 stands still. Nothing shows where the art gives no measures for it.
import QtQuick
import "clanker-life.mjs" as Life

Item {
  id: lit
  property var art: null
  property bool mirror: false
  property bool under: false
  property real time: 0
  property real level: 0
  readonly property var now: Life.life(art ? art.mood : "idle", time)
  transform: Scale { origin.x: lit.width / 2; xScale: lit.mirror ? -1 : 1 }

  Loader {
    active: lit.under && lit.art !== null && lit.art.disc !== null
    // At the disc's middle, turned as it is.
    x: active ? lit.art.disc[0] * lit.width : 0; y: active ? lit.art.disc[1] * lit.height : 0
    rotation: active ? lit.art.disc[4] : 0
    transformOrigin: Item.TopLeft
    sourceComponent: ShaderEffect {
      readonly property real half: lit.art.disc[2] * lit.width
      property color light: lit.art.light
      property real time: lit.time
      property real thrust: lit.now.thrust
      property real flat_: lit.art.disc[3] / lit.art.disc[2]
      x: -1.6 * half; y: -0.6 * half; width: 3.2 * half; height: 2.8 * half
      fragmentShader: "clanker-hover.frag.qsb"
    }
  }
  Loader {
    active: !lit.under && lit.art !== null && lit.art.glass !== null
    sourceComponent: ShaderEffect {
      readonly property var g: lit.art.glass
      readonly property real half: g[2] * lit.width
      property color light: lit.art.light
      property vector4d opening: Qt.vector4d(g[3] / g[2], g[4] * Math.PI / 180, (g[5] - g[0]) / g[2], (g[6] - g[1]) / g[2])
      property vector4d eye: Qt.vector4d(lit.now.x, lit.now.y, lit.now.wide, lit.now.tall)
      property vector4d shape: Qt.vector4d(lit.now.lid, lit.now.arc, lit.art.mood === "dizzy" ? 1 : 0, lit.now.spin)
      property real glass: g[7] / g[2]
      property real level: lit.level
      property real bare: lit.art.state === "sheepish" ? 1 : 0
      x: g[0] * lit.width - 1.5 * half; y: g[1] * lit.height - 1.5 * half; width: 3 * half; height: width
      fragmentShader: "clanker-eye.frag.qsb"
    }
  }
}
