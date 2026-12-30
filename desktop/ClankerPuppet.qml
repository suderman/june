// A clanker that moves: its painted pieces on their joints, doing what suits its state, one act after another, as clanker-acts.mjs has
// them. It covers the drawing's place, as large as the drawing would be. Without the pieces it shows nothing (`able`), and whoever uses
// it shows the still picture.
import QtQuick
import QtQuick.Shapes
import "clankers.mjs" as Clankers
import "clanker-acts.mjs" as Acts
import "floor.mjs" as Floor

Item {
  id: puppet
  property var clankers: null
  property string harness: ""
  property string mood: "idle"
  // An act by name, for as long as it is asked for; otherwise it finds its own.
  property string act: ""
  property bool talking: false
  property bool mirror: false
  // Its clock; 0 stands still. `restless` is how soon it does the next thing.
  property real time: 0
  property real restless: 1
  property real level: 0
  readonly property var kit: Clankers.clankerPuppet(clankers, harness)
  readonly property bool able: kit !== null
  /** What it lets out, for a moment, lettered by whoever has the room. */
  readonly property string says: doing ? Floor.during(doing.says, at, 1.1) : ""
  signal heard(string name)

  property var doing: null
  property real since: 0
  property real at: 0
  property var joints: Acts.still(mood)
  // Where it was when it last changed its mind, and when.
  property var was: null
  property real turned: -10
  property var done: []
  property var cues: []
  readonly property var posed: able ? Acts.assembled(joints) : null
  readonly property real unit: width / 1024
  readonly property string eyes: doing ? Floor.during(doing.eyes, at) : ""

  /** Drop what it is doing and do this once. */
  function once(name) { if (able && time > 0) begin(name, 0); }
  function begin(name, wait) {
    was = joints.slice(); turned = time;
    doing = Acts.perform(mood, name, wait); since = time; at = 0;
    cues = doing.heard.slice();
    if (name !== "" && Acts.ACTS[name].for.length > 0) done = done.concat([name]).slice(-5);
  }
  function next() {
    const quiet = (0.5 + Math.random() * 2) / restless;
    if (act !== "") begin(act, 0);
    else begin(Acts.nextAct(mood, talking, done, Math.random()), talking ? 0.15 : quiet);
  }
  // One that was asked for goes on, whatever becomes of its mood.
  onMoodChanged: { if (time <= 0) joints = Acts.still(mood); else if (act === "" || doing === null || doing.name !== act) next(); }
  onActChanged: if (time > 0) next()
  // It speaks with its hands.
  onTalkingChanged: if (talking && time > 0 && act === "") next()
  onTimeChanged: {
    if (!able) return;
    if (time <= 0) { if (doing !== null) { doing = null; joints = Acts.still(mood); } return; }
    if (doing === null || time < since || time - since > doing.seconds) next();
    at = time - since;
    while (cues.length > 0 && cues[0][0] <= at) { const name = cues[0][1]; cues = cues.slice(1); heard(name); }
    const now = Acts.jointsAt(doing, at, []), u = (time - turned) / 0.28;
    joints = was !== null && u < 1 ? Acts.between(was, now, u, []) : now;
  }
  transform: Scale { origin.x: puppet.width / 2; xScale: puppet.mirror ? -1 : 1 }

  Item {
    id: body
    width: puppet.width; height: puppet.height
    visible: puppet.able
    readonly property var m: puppet.posed ? puppet.posed.body : [1, 0, 0, 1, 0, 0]
    transform: Matrix4x4 { matrix: Qt.matrix4x4(body.m[0], body.m[2], 0, body.m[4] * puppet.unit, body.m[1], body.m[3], 0, body.m[5] * puppet.unit, 0, 0, 1, 0, 0, 0, 0, 1) }
    readonly property var art: puppet.able ? { mood: puppet.eyes || puppet.mood, state: "idle", glass: puppet.kit.glass, disc: puppet.kit.disc, light: puppet.kit.light } : null
    ClankerLight { under: true; anchors.fill: parent; art: body.art; time: puppet.time }
    Repeater {
      model: puppet.able ? Acts.PLACES : []
      Item {
        id: place
        required property string modelData
        readonly property var now: puppet.posed ? puppet.posed.pieces[modelData] ?? null : null
        readonly property var piece: puppet.able ? puppet.kit.pieces[Acts.pieceOf(modelData)] ?? null : null
        readonly property var m: now ? now.m : [1, 0, 0, 1, 0, 0]
        width: puppet.width; height: puppet.height
        visible: now !== null
        opacity: now ? now.alpha : 0
        transform: Matrix4x4 { matrix: Qt.matrix4x4(place.m[0], place.m[2], 0, place.m[4] * puppet.unit, place.m[1], place.m[3], 0, place.m[5] * puppet.unit, 0, 0, 1, 0, 0, 0, 0, 1) }
        Image {
          visible: place.piece !== null
          x: place.piece ? place.piece.box[0] * puppet.width : 0; y: place.piece ? place.piece.box[1] * puppet.height : 0
          width: place.piece ? place.piece.box[2] * puppet.width : 0; height: place.piece ? place.piece.box[3] * puppet.height : 0
          source: place.piece ? place.piece.url : ""
          asynchronous: true; mipmap: true; smooth: true
        }
        Loader { active: place.modelData === "eye"; anchors.fill: parent; sourceComponent: ClankerLight { art: body.art; time: puppet.time; level: puppet.level } }
      }
    }
  }
  // What flies off it.
  Repeater {
    model: puppet.doing ? puppet.doing.bits : []
    Item {
      id: bit
      required property var modelData
      readonly property var now: Acts.bitAt(modelData, puppet.at)
      readonly property real side: modelData.size * now[3] * puppet.width
      readonly property var piece: puppet.able && !Floor.SHAPES[modelData.kind] ? puppet.kit.pieces[modelData.kind] ?? null : null
      x: now[0] * puppet.width; y: now[1] * puppet.height
      rotation: now[2] * 180 / Math.PI
      opacity: now[4]
      visible: now[4] > 0.01
      Image {
        visible: bit.piece !== null
        height: bit.side; width: bit.piece ? height * bit.piece.box[2] / bit.piece.box[3] : 0; x: -width / 2; y: -height / 2
        source: bit.piece ? bit.piece.url : ""; mipmap: true
      }
      Shape {
        visible: bit.piece === null
        preferredRendererType: Shape.CurveRenderer
        scale: bit.side / 100; transformOrigin: Item.TopLeft
        ShapePath {
          strokeWidth: 7; strokeColor: "#221e26"; joinStyle: ShapePath.RoundJoin; fillRule: ShapePath.OddEvenFill
          fillColor: Acts.BITS[bit.modelData.kind] ?? "#a9adb8"
          PathSvg { path: Floor.SHAPES[bit.modelData.kind] ?? "" }
        }
      }
    }
  }
}
