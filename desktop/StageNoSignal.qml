// The test card on Radio June's stage while nothing is broadcast, after the one Jon chose (2026-12-30): seven bars, a strip and
// a row of greys, and on them NO SIGNAL in square letters. The bars take whatever shape the stage has; the letters are
// whole pixels and never stretched. The phone's copy is NoSignal in Tape.kt.
import QtQuick
import QtQuick.Window

Item {
  id: card
  readonly property var bands: [
    { from: 0, to: 0.693, inks: ["#ffffff", "#ffff00", "#00ffff", "#00ff00", "#ff00ff", "#ff0000", "#0000ff"] },
    { from: 0.693, to: 0.776, inks: ["#0000ff", "#000000", "#ffff00", "#ff00ff", "#00ffff", "#525252", "#ffffff"] },
    { from: 0.776, to: 1, inks: ["#000000", "#c1c1c1", "#9296b1", "#b8b8b8", "#eaeaea", "#b8b8b8", "#525252"] },
  ]
  readonly property var letters: [
    "##...##..#####...........#####...######...#####.##...##...###...##....",
    "###..##.##...##.........##...##....##....##.....###..##..##.##..##....",
    "####.##.##...##.........##.........##...##......####.##.##...##.##....",
    "##.####.##...##..........#####.....##...##..###.##.####.##...##.##....",
    "##..###.##...##..............##....##...##...##.##..###.#######.##....",
    "##...##.##...##.........##...##....##....##..##.##...##.##...##.##....",
    "##...##..#####...........#####...######...#####.##...##.##...##.######",
  ]
  // Each stretch of a row that is lit: [x, y, length].
  readonly property var runs: { const out = []; letters.forEach((row, y) => { let x = 0; for (const part of row.split(/(#+)/)) { if (part[0] === "#") out.push([x, y, part.length]); x += part.length; } }); return out; }
  // One square of a letter, in whole pixels of the screen. The panel is 84 by 17 of them, and wider on a narrow stage.
  readonly property real dots: Screen.devicePixelRatio || 1
  readonly property real unit: Math.max(1, Math.floor(Math.min(Math.max(width * 0.54, Math.min(300, width * 0.8)) / 84, height * 0.3 / 17) * dots)) / dots
  Accessible.role: Accessible.StaticText
  Accessible.name: "No signal. Radio June is stopped"

  Repeater {
    model: 21
    Rectangle {
      required property int index
      readonly property var band: card.bands[Math.floor(index / 7)]
      readonly property int nth: index % 7
      x: Math.round(card.width * nth / 7); width: Math.round(card.width * (nth + 1) / 7) - x
      y: Math.round(card.height * band.from); height: Math.round(card.height * band.to) - y
      color: band.inks[nth]
    }
  }
  Rectangle {
    objectName: "noSignal"
    x: Math.round((card.width - width) / 2); y: Math.round(card.height * 0.488 - height / 2)
    width: 84 * card.unit; height: 17 * card.unit
    color: "#000000"
    Repeater {
      model: card.runs
      Rectangle { required property var modelData; x: (7 + modelData[0]) * card.unit; y: (5 + modelData[1]) * card.unit; width: modelData[2] * card.unit; height: card.unit; color: "#ffffff" }
    }
  }
}
