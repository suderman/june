// The clankers of workers truly at work, on their errands behind June (floor.mjs). Every one is its approved drawing; what they
// drop is drawn here. It has no clock of its own: the stage plays it.
import QtQuick
import QtQuick.Effects
import QtQuick.Shapes
import "clankers.mjs" as Clankers
import "floor.mjs" as Floor
import "sounds.mjs" as Sounds

Item {
  id: floor
  property var clankers: null
  // Who is on the floor, floor.mjs onFloor.
  property var crew: []
  // What they are sized by, from June's own size (stage.mjs layout `back`).
  required property real tall
  property bool on: false
  // How dark the room is, 0 to 1.
  property real dusk: 0
  // June hears it, and more so when a poke did it.
  signal crash(bool thrown)
  // One of theirs is heard (sounds.mjs).
  signal sounded(string name)
  property var cues: []
  property var errand: null
  property var cast: []
  property real t: 0
  property real wait: 2
  property var done: []
  property int next: 0
  property bool crashed: false
  onOnChanged: if (!on) { errand = null; wait = 2; }

  /** Send some on an errand, NAME or whichever comes next. */
  function send(name) {
    const to = Floor.errand(crew.length, done, [Math.random(), Math.random(), Math.random()], name);
    if (to === null) return;
    // Everyone at work takes a turn.
    cast = to.actors.map((a, i) => crew[(next + i) % crew.length]);
    next = (next + to.actors.length) % crew.length;
    done = done.concat([to.name]).slice(-6);
    t = 0; crashed = false; errand = to; cues = Sounds.ofErrand(to);
  }
  /** Where actor WHICH is now, and how big. */
  function whereabouts(which) {
    const a = errand ? errand.actors[which] : null;
    if (!a) return { x: -999, y: -999, size: 0 };
    const at = Floor.sample(a.track, t);
    return { x: at[0] * width, y: at[1] * height, size: a.size * tall * Math.abs(at[3]) };
  }
  /** Actor WHICH was poked at (X, Y), with ROOM in view (floor.mjs seat): off it goes (struck). How often it has been by now. */
  function strike(which, x, y, room) {
    if (errand === null || !errand.actors[which]) return 0;
    errand = Floor.struck(errand, which, t, x, y, room, Math.random());
    cues = Sounds.ofErrand(errand).filter(one => one[1] > t); crashed = false;
    return errand.actors[which].hits;
  }
  function play(dt) {
    if (!on) return;
    if (errand === null) { wait -= dt; if (wait <= 0 && crew.length > 0) send(""); return; }
    t += dt;
    while (cues.length > 0 && cues[0][1] <= t) { const name = cues[0][0]; cues = cues.slice(1); sounded(name); }
    if (!crashed && errand.crash !== null && t >= errand.crash) { crashed = true; crash(errand.name === "struck"); }
    if (t >= errand.seconds) { errand = null; wait = Floor.pause(crew.length, Math.random()); }
  }

  Repeater {
    model: floor.errand ? floor.errand.actors : []
    Item {
      id: one
      required property var modelData
      required property int index
      readonly property var who: floor.cast[index] ?? null
      readonly property var at: Floor.sample(modelData.track, floor.t)
      readonly property var art: who ? Clankers.clankerArt(floor.clankers, who.harness, Floor.during(modelData.shows, floor.t)) : null
      // Further back, it is smaller.
      readonly property real wide: modelData.size * floor.tall * Math.abs(at[3]) / (art ? art.body[3] : 1)
      width: wide; height: wide
      x: at[0] * floor.width - width / 2; y: at[1] * floor.height - height / 2
      rotation: at[2] * 180 / Math.PI
      // Its drawing faces one way; it goes both.
      readonly property bool turned: art !== null && (art.facing === "left") === (at[3] > 0)
      ClankerLight { visible: !puppet.able; under: true; anchors.fill: parent; art: one.art; mirror: one.turned; time: floor.t + one.index * 5; opacity: 0.8 }
      Item {
        // Room for its arms and what flies off it, which would be cut where the drawing ends.
        id: room
        readonly property real past: puppet.able ? one.width * 0.45 : 0
        x: -past; y: -past; width: one.width + 2 * past; height: width
        // In pieces, where the set has them.
        ClankerPuppet {
          id: puppet
          visible: able
          readonly property real side: kit && one.art ? one.width * one.art.body[3] / kit.body[3] : 0
          anchors.centerIn: parent; width: side; height: side
          clankers: floor.clankers; harness: one.who ? one.who.harness : ""
          mood: Floor.during(one.modelData.shows, floor.t) || "idle"; act: Floor.during(one.modelData.acts ?? [], floor.t)
          mirror: one.turned; time: floor.t + 0.01; restless: 4
        }
        Image {
          id: drawn
          anchors.fill: parent; anchors.margins: room.past
          visible: !puppet.able
          source: one.art && !puppet.able ? one.art.url : ""
          sourceSize.width: Math.ceil(one.modelData.size * floor.tall / (one.art ? one.art.body[3] : 1) * 1.5)
          mirror: one.turned
          asynchronous: true; mipmap: true; retainWhileLoading: true
        }
        ClankerLight { anchors.fill: parent; art: one.art; mirror: one.turned; time: floor.t + one.index * 5; visible: !puppet.able && drawn.status === Image.Ready }
        // As far back as the room, and in its light.
        layer.enabled: true
        layer.effect: MultiEffect { autoPaddingEnabled: false; blurEnabled: true; blur: 0.1; blurMax: 24; brightness: -0.12 - 0.2 * floor.dusk; saturation: -0.12 - 0.15 * floor.dusk }
      }
      Text {
        readonly property string says: Floor.during(one.modelData.sounds, floor.t, 1.1)
        property string last: ""
        onSaysChanged: if (says !== "") last = says
        text: last
        opacity: says !== "" ? 1 : 0
        Behavior on opacity { NumberAnimation { duration: 140 } }
        // Over it, whichever way up it is.
        readonly property real lean: one.rotation * Math.PI / 180
        readonly property real over: one.height / 2 + height * 0.1
        x: one.width / 2 - Math.sin(lean) * over - width / 2; y: one.height / 2 - Math.cos(lean) * over - height / 2
        rotation: -one.rotation - 5
        font.family: Theme.robot; font.bold: true; font.pixelSize: Math.max(15, floor.tall * 0.036)
        color: Clankers.clankerLook(one.who ? one.who.harness : "", true).ink
        style: Text.Outline; styleColor: "#0e0b18"
      }
    }
  }
  Repeater {
    model: floor.errand ? floor.errand.props : []
    Item {
      id: prop
      required property var modelData
      readonly property var at: Floor.sample(modelData.track, floor.t)
      readonly property real unit: modelData.size * floor.tall
      x: at[0] * floor.width; y: at[1] * floor.height
      rotation: at[2] * 180 / Math.PI
      opacity: at[3]
      visible: opacity > 0.01
      Rectangle {
        visible: prop.modelData.kind === "paper"
        width: prop.unit * 0.8; height: prop.unit; x: -width / 2; y: -height / 2
        color: Qt.darker("#f4efe2", 1.12 + 0.45 * floor.dusk); border { width: 1; color: "#5b5560" }
        Repeater { model: 3; Rectangle { required property int index; x: parent.width * 0.18; width: parent.width * (index === 2 ? 0.4 : 0.64); y: parent.height * (0.25 + index * 0.2); height: 1; color: "#8d8791" } }
      }
      Shape {
        visible: prop.modelData.kind !== "paper"
        preferredRendererType: Shape.CurveRenderer
        scale: prop.unit / 100
        transformOrigin: Item.TopLeft
        ShapePath {
          readonly property string kind: prop.modelData.kind
          strokeWidth: 5; strokeColor: "#221e26"; joinStyle: ShapePath.RoundJoin; fillRule: ShapePath.OddEvenFill
          fillColor: kind === "star" ? "#ffd84a" : Qt.darker(kind === "mug" ? "#f2e7cf" : kind === "puff" ? "#e4dccb" : "#a9adb8", 1.1 + 0.4 * floor.dusk)
          PathSvg { path: Floor.SHAPES[prop.modelData.kind] ?? "" }
        }
      }
    }
  }
}
