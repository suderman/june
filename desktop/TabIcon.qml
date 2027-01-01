// One of June's five navigation icons drawn on a 24-unit grid, matching the phone's Boards.kt tabIcon and the widget's
// ic_tab drawables: terminal (command prompt), agents (the floor: a round one-eyed clanker, as Clanker.qml draws them),
// chat (June's moon and pearl), projects (the desk: the asterisk key of a task without a state, StateKey.qml), editor
// (pen on paper); a page of text for files; and back and forward through where the user has been (History.qml), a chevron each. The page on show
// is drawn solid, its marks cut out of it in the paper's colour (Jon, 2026-12-11).
import QtQuick

Canvas {
  id: icon

  property string kind: "chat"
  property bool on: false
  property color ink: Theme.muted
  property color paper: Theme.paper

  implicitWidth: 24
  implicitHeight: 24
  width: 24
  height: 24

  onKindChanged: requestPaint()
  onOnChanged: requestPaint()
  onInkChanged: requestPaint()
  onPaperChanged: requestPaint()
  onWidthChanged: requestPaint()
  onHeightChanged: requestPaint()

  onPaint: {
    const ctx = getContext("2d");
    ctx.reset();
    const s = Math.min(width, height) / 24;
    ctx.scale(s, s);
    ctx.lineWidth = 1.8;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const roundBox = (l, t, r, b, rad, fill) => {
      ctx.beginPath();
      ctx.moveTo(l + rad, t);
      ctx.lineTo(r - rad, t);
      ctx.arcTo(r, t, r, t + rad, rad);
      ctx.lineTo(r, b - rad);
      ctx.arcTo(r, b, r - rad, b, rad);
      ctx.lineTo(l + rad, b);
      ctx.arcTo(l, b, l, b - rad, rad);
      ctx.lineTo(l, t + rad);
      ctx.arcTo(l, t, l + rad, t, rad);
      ctx.closePath();
      if (fill) { ctx.fillStyle = icon.ink; ctx.fill(); }
      else { ctx.strokeStyle = icon.ink; ctx.stroke(); }
    };

    const poly = (col, pts) => {
      ctx.beginPath();
      ctx.moveTo(pts[0], pts[1]);
      for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
      ctx.strokeStyle = col;
      ctx.stroke();
    };

    const dot = (col, cx, cy, r) => {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
    };

    const curve = (col, x0, y0, cx, cy, x1, y1) => {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(cx, cy, x1, y1);
      ctx.strokeStyle = col;
      ctx.stroke();
    };
    const mark = icon.on ? icon.paper : icon.ink;

    if (icon.kind === "terminal") {
      if (icon.on) roundBox(2.5, 4.5, 21.5, 19.5, 2.5, true);
      roundBox(2.5, 4.5, 21.5, 19.5, 2.5, false);
      poly(mark, [6.5, 9, 9.5, 12, 6.5, 15]);
      poly(mark, [11.5, 15, 16.5, 15]);
    } else if (icon.kind === "agents") {
      // A clanker: antenna and tip, a claw each side, a round body with its band, and its one large eye with a glint.
      poly(icon.ink, [12, 5.6, 12, 3.6]);
      dot(icon.ink, 12, 2.7, 1.4);
      curve(icon.ink, 4.4, 11.2, 1.4, 13.4, 2.6, 17.6);
      curve(icon.ink, 19.6, 11.2, 22.6, 13.4, 21.4, 17.6);
      ctx.beginPath();
      ctx.arc(12, 13, 7, 0, Math.PI * 2);
      if (icon.on) { ctx.fillStyle = icon.ink; ctx.fill(); }
      ctx.strokeStyle = icon.ink;
      ctx.stroke();
      curve(mark, 5.6, 15.6, 12, 19, 18.4, 15.6);
      dot(mark, 12, 11.6, 3.3);
      dot(icon.on ? icon.ink : icon.paper, 11, 10.6, 1.1);
    } else if (icon.kind === "chat") {
      // June's mark: a moonstone crescent whose belly ends in a speech tail, with a pearl in its hollow.
      // The bite is a second circle; both meet at 8.79 and 267.40 degrees on the moon.
      const deg = Math.PI / 180;
      ctx.beginPath();
      ctx.arc(12.4, 11.4, 8.4, 8.79 * deg, 120 * deg, false);
      ctx.lineTo(2.8, 22.2);
      ctx.arc(12.4, 11.4, 8.4, 150 * deg, 267.4 * deg, false);
      ctx.arc(16.3, 7.9, 6.5, 228.81 * deg, 47.38 * deg, true);
      ctx.closePath();
      if (icon.on) { ctx.fillStyle = icon.ink; ctx.fill(); }
      ctx.strokeStyle = icon.ink;
      ctx.stroke();
      dot(icon.ink, 17, 7.2, 1.8);
    } else if (icon.kind === "projects") {
      // The key of a task without a state: a rounded square and its asterisk of three strokes.
      roundBox(3.5, 3.5, 20.5, 20.5, 3.5, icon.on);
      roundBox(3.5, 3.5, 20.5, 20.5, 3.5, false);
      poly(mark, [12, 7.2, 12, 16.8]);
      poly(mark, [7.85, 9.6, 16.15, 14.4]);
      poly(mark, [7.85, 14.4, 16.15, 9.6]);
    } else if (icon.kind === "editor") {
      if (icon.on) roundBox(3.5, 4.5, 19, 20, 3.5, true);
      roundBox(3.5, 4.5, 19, 20, 3.5, false);
      poly(mark, [6.8, 8.8, 11.2, 8.8]);
      poly(mark, [6.8, 12.4, 9.5, 12.4]);
      poly(mark, [6.8, 16, 15.7, 16]);
      const pen = () => {
        ctx.beginPath();
        ctx.moveTo(19.14, 4.04);
        ctx.lineTo(21.26, 6.16);
        ctx.lineTo(15.46, 11.96);
        ctx.lineTo(12.3, 13);
        ctx.lineTo(13.34, 9.84);
        ctx.closePath();
      };
      pen();
      ctx.fillStyle = icon.paper;
      ctx.fill();
      ctx.strokeStyle = icon.paper;
      ctx.lineWidth = 3.6;
      ctx.stroke();
      ctx.lineWidth = 1.8;
      pen();
      if (icon.on) { ctx.fillStyle = icon.ink; ctx.fill(); }
      ctx.strokeStyle = icon.ink;
      ctx.stroke();
      poly(mark, [17.94, 5.24, 20.06, 7.36]);
    } else if (icon.kind === "open") {
      // A ticket: notched at the sides, with its two lines.
      ctx.beginPath();
      ctx.moveTo(5.5, 3.5); ctx.lineTo(18.5, 3.5); ctx.arcTo(20.5, 3.5, 20.5, 5.5, 2); ctx.lineTo(20.5, 8.5);
      ctx.arc(20.5, 10.7, 2.2, -Math.PI / 2, Math.PI / 2, true);
      ctx.lineTo(20.5, 18.5); ctx.arcTo(20.5, 20.5, 18.5, 20.5, 2); ctx.lineTo(5.5, 20.5); ctx.arcTo(3.5, 20.5, 3.5, 18.5, 2); ctx.lineTo(3.5, 12.9);
      ctx.arc(3.5, 10.7, 2.2, Math.PI / 2, -Math.PI / 2, true);
      ctx.lineTo(3.5, 5.5); ctx.arcTo(3.5, 3.5, 5.5, 3.5, 2);
      ctx.closePath();
      if (icon.on) { ctx.fillStyle = icon.ink; ctx.fill(); }
      ctx.strokeStyle = icon.ink; ctx.stroke();
      poly(mark, [8.5, 10.7, 15.5, 10.7]);
      poly(mark, [8.5, 15, 13, 15]);
    } else if (icon.kind === "files") {
      poly(icon.ink, [13.5, 3, 6, 3, 6, 21, 18, 21, 18, 7.5, 13.5, 3, 13.5, 7.5, 18, 7.5]);
      poly(icon.ink, [9.5, 12.5, 14.5, 12.5]);
      poly(icon.ink, [9.5, 16.5, 14.5, 16.5]);
    } else if (icon.kind === "back") {
      poly(icon.ink, [14.5, 6, 8.5, 12, 14.5, 18]);
    } else if (icon.kind === "forward") {
      poly(icon.ink, [9.5, 6, 15.5, 12, 9.5, 18]);
    }
  }
}
