// A manga screentone: fine halftone dots in TINT at DENSITY (keep it low behind text), ink on paper, the accent or a
// meaning colour in neon, nothing in the console. Clipped to the panel by its parent.
import QtQuick

Canvas {
  id: tone
  property color tint: Theme.neon ? Theme.accent : Theme.edge
  property real density: 0.16
  property real pitch: 3.5
  // A colour painted under the dots, for a tone on a known surface: with it the canvas has no unpainted pixels, which
  // Hyprland showed as holes through the desktop overlay's transparent window (Jon, 2026-11-26).
  property color base: "transparent"
  // Round top corners, for a tone at the top of a round-cornered sheet.
  property real radius: 0
  visible: !Theme.consoleStyle
  onPaint: {
    const ctx = getContext("2d");
    ctx.reset();
    const k = Math.min(tone.radius, width / 2, height);
    if (k > 0) {
      ctx.beginPath();
      ctx.moveTo(0, height); ctx.lineTo(0, k); ctx.arcTo(0, 0, k, 0, k); ctx.lineTo(width - k, 0); ctx.arcTo(width, 0, width, k, k); ctx.lineTo(width, height);
      ctx.closePath();
      ctx.clip();
    }
    if (tone.base.a > 0) { ctx.fillStyle = tone.base; ctx.fillRect(0, 0, width, height); }
    ctx.fillStyle = tone.tint;
    ctx.globalAlpha = tone.density;
    const p = tone.pitch, r = p * 0.3;
    for (let row = 0, y = p / 2; y < height; row++, y += p)
      for (let x = (row % 2) * p + p / 2; x < width; x += 2 * p) {
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
  }
  onWidthChanged: requestPaint()
  onHeightChanged: requestPaint()
  onTintChanged: requestPaint()
  onDensityChanged: requestPaint()
  onBaseChanged: requestPaint()
  onRadiusChanged: requestPaint()
}
