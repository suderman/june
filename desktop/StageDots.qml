// Printed dots, large along one edge and gone by the other: the ground of Workshop Radio's graphics. Painted once.
import QtQuick

Canvas {
  id: dots
  property color ink: "#000000"
  property real pitch: 13
  onInkChanged: requestPaint()
  onPaint: {
    const c = getContext("2d"), step = pitch, up = step * 0.5;
    c.reset(); c.fillStyle = ink;
    for (let row = 0; row * up < height + step; row++) {
      const y = height - row * up, near = 1 - row * up / Math.max(1, height * 0.8), r = step * 0.46 * Math.max(0, near);
      if (r < 0.5) break;
      c.beginPath();
      for (let x = (row % 2) * step / 2; x < width + step; x += step) { c.moveTo(x + r, y); c.arc(x, y, r, 0, 2 * Math.PI); }
      c.fill();
    }
  }
}
