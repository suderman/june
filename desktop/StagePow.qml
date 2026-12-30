// Where a poke landed: a few painted pen flicks off the fingertip, and gone (marks.mjs POW, pow.webp).
import QtQuick
import "marks.mjs" as Marks

Item {
  id: pow
  // Seconds, from the stage's own clock.
  property real time: 0
  property real from: -100
  property int nth: 0
  readonly property int frame: Marks.powAt(time - from)
  /** One lands with its middle at (atX, atY), the Nth in a row, on a FACE that large. */
  function land(atX, atY, n, face) { nth = n; width = Marks.powSize(face, n); x = atX - width / 2; y = atY - width / 2; from = time; }
  height: width
  visible: frame >= 0
  clip: true

  Image {
    source: "pow.webp"
    asynchronous: true
    mipmap: true
    width: pow.width * Marks.POW.frames; height: pow.width * Marks.POW.ways
    x: -pow.width * Math.max(0, pow.frame); y: -pow.width * (pow.nth % Marks.POW.ways)
  }
}
