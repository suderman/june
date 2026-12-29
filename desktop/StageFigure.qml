// June on the living comic's stage: an approved still, untouched, with a small cel over her eyes or mouth, and the whole
// drawing bent a little by stage-figure.frag for breath, head and hair. `poses` holds each pose's file, size, face and
// cels; one shows at a time, and the last few asked for stay loaded. On her way between two, drawings of her moving show
// instead (`passing`). A still without cels is drawn as it is. The figure's size follows `unit`, the panel pixels to one pixel of the still.
import QtQuick
import QtQuick.Effects
import "moves.mjs" as Moves

Item {
  id: figure
  required property var poses
  required property var light
  property string pose: ""
  property real unit: 0.3
  // "" is open, else "half" or "shut"; and a mouth level, 0 her own drawn mouth to 4 wide.
  property string eyes: ""
  property int mouth: 0
  // Set by the stage each step, in the figure's pixels and radians. All nought is the still itself.
  property real breath: 0
  property real sway: 0
  property real drift: 0
  property real headAngle: 0
  property real headX: 0
  property real headY: 0

  // A drawing of her on her way between two poses (moves.mjs drawingAt), in place of the still; null for none.
  property var passing: null
  onPassingChanged: if (passing !== null) reel.spec = passing.spec
  property string sheets: ""

  readonly property var now: poses[pose] ?? null
  readonly property var mouths: ["", "small", "teeth", "mid", "wide"]
  readonly property bool ready: {
    for (let i = 0; i < stills.count; i++) if (!(stills.itemAt(i)?.ready ?? false)) return false;
    return stills.count > 0;
  }
  ListModel { id: held }
  readonly property int others: 9
  /** Have a pose loaded, letting go of the one asked for longest ago; never the one up, nor the one she comes back to. */
  function hold(name) {
    if (!poses[name] || placeOf(name) >= 0) return;
    held.append({ name: name });
    const loose = [];
    for (let i = 0; i < held.count; i++) if (![pose, name, Moves.REST].includes(held.get(i).name)) loose.push(i);
    if (loose.length >= others) held.remove(loose[0]);
  }
  function placeOf(name) { for (let i = 0; i < held.count; i++) if (held.get(i).name === name) return i; return -1; }
  /** Whether a pose is loaded and can be cut to. */
  function has(name) { const at = placeOf(name); return at >= 0 && (stills.itemAt(at)?.ready ?? false); }
  ListModel { id: drawn }
  /** Have the movements LEGS loaded, letting go of the ones asked for longest ago. Whether they all are. */
  function carry(legs) {
    let all = true;
    for (const l of legs) {
      let at = -1;
      for (let i = 0; i < drawn.count; i++) if (drawn.get(i).file === l.spec.file) at = i;
      if (at < 0) { drawn.append({ file: l.spec.file, dir: l.doing ? "acts/" : "moves/" }); all = false; continue; }
      if (reels.itemAt(at)?.status !== Image.Ready) all = false;
      // Asked for last, so let go of last.
      if (at < drawn.count - 1) drawn.move(at, drawn.count - 1, 1);
    }
    while (drawn.count > 4) drawn.remove(0);
    return all;
  }
  function gather() { held.clear(); hold(Moves.REST); hold(pose); }
  onPosesChanged: gather()
  onPoseChanged: hold(pose)
  Component.onCompleted: gather()
  width: now ? now.size[0] * unit : 0
  height: now ? now.size[1] * unit : 0

  Item {
    id: sheet
    anchors.fill: parent
    visible: false
    layer.enabled: true
    layer.smooth: true
    Repeater {
      id: stills
      model: held
      delegate: Item {
        id: one
        required property string name
        readonly property var spec: figure.poses[name]
        readonly property bool ready: still.status === Image.Ready
        width: spec.size[0] * figure.unit
        height: spec.size[1] * figure.unit
        // Opacity, not visible: a child shown inside a hidden layer is never drawn into it.
        opacity: figure.pose === name ? 1 : 0
        Image {
          id: still
          anchors.fill: parent
          source: one.spec.url
          sourceSize.width: Math.ceil(width)
          sourceSize.height: Math.ceil(height)
          asynchronous: true
          retainWhileLoading: true
        }
        component Cel: Image {
          property var part
          property string frame
          property bool on: false
          opacity: on ? 1 : 0
          x: part ? part.box[0] * figure.unit : 0
          y: part ? part.box[1] * figure.unit : 0
          width: part ? part.box[2] * figure.unit : 0
          height: part ? part.box[3] * figure.unit : 0
          source: part ? one.spec.cels + part.frames[frame] : ""
          sourceSize.width: Math.ceil(width)
          sourceSize.height: Math.ceil(height)
          asynchronous: true
          retainWhileLoading: true
        }
        Cel { part: one.spec.eyes; frame: "half"; on: figure.eyes === "half" }
        Cel { part: one.spec.eyes; frame: "shut"; on: figure.eyes === "shut" }
        Repeater {
          model: one.spec.mouth ? 4 : 0
          delegate: Cel { required property int index; part: one.spec.mouth; frame: figure.mouths[index + 1]; on: figure.mouth === index + 1 }
        }
      }
    }
  }
  Repeater {
    id: maps
    model: held
    delegate: Image {
      required property string name
      visible: false
      source: figure.poses[name].cels ? figure.poses[name].cels + "motion.png" : ""
      asynchronous: true
      smooth: true
    }
  }
  ShaderEffect {
    id: bend
    visible: false
    layer.enabled: true
    anchors.fill: parent
    property var source: sheet
    property var motion: { held.count; const at = figure.placeOf(figure.pose); return at >= 0 ? maps.itemAt(at) : null; }
    property size size: Qt.size(Math.max(1, width), Math.max(1, height))
    // The base of her neck, where her head turns.
    property point pivot: figure.now ? Qt.point((figure.now.face[0] + figure.now.face[2] / 2) * width, (figure.now.face[1] + figure.now.face[3] * 1.25) * height) : Qt.point(0, 0)
    property point headShift: Qt.point(figure.headX, figure.headY)
    property real headAngle: figure.headAngle
    property real breath: figure.breath
    property real sway: figure.sway
    property real drift: figure.drift
    fragmentShader: "stage-figure.frag.qsb"
  }
  // Her drawings between two poses, her face where the still's is. One of a sheet shows at a time.
  Item {
    id: reel
    // The last one's when she is on none, so its layer is never taken down and put up again between two in a row.
    property var spec: null
    readonly property real scaled: spec && figure.now ? figure.now.face[3] * figure.height / spec.face[2] : 1
    visible: false
    layer.enabled: true
    layer.smooth: true
    x: spec && figure.now ? (figure.now.face[0] + figure.now.face[2] / 2) * figure.width - spec.face[0] * scaled : 0
    y: spec && figure.now ? (figure.now.face[1] + figure.now.face[3] / 2) * figure.height - spec.face[1] * scaled : 0
    width: spec ? spec.size[0] * scaled : 0
    height: spec ? spec.size[1] * scaled : 0
    clip: true
    Repeater {
      id: reels
      model: drawn
      delegate: Image {
        required property string file
        required property string dir
        readonly property var sheet: reel.spec !== null && reel.spec.file === file ? reel.spec : null
        readonly property int frame: sheet !== null && figure.passing !== null ? figure.passing.frame : 0
        source: figure.sheets + dir + file
        asynchronous: true
        smooth: true
        opacity: sheet !== null ? 1 : 0
        x: sheet !== null ? -(frame % sheet.columns) * reel.width : 0
        y: sheet !== null ? -Math.floor(frame / sheet.columns) * reel.height : 0
        width: sheet !== null ? sheet.columns * reel.width : 1
        height: sheet !== null ? Math.ceil(sheet.frames / sheet.columns) * reel.height : 1
      }
    }
  }
  MultiEffect {
    visible: figure.passing !== null
    x: reel.x; y: reel.y; width: reel.width; height: reel.height
    source: reel
    colorization: figure.light.figureGrade
    colorizationColor: figure.light.grade
    brightness: figure.light.figureBrightness - 1
    saturation: figure.light.figureSaturation - 1
  }
  // The hour's light, as the comic's panels put it on her.
  MultiEffect {
    visible: figure.passing === null
    anchors.fill: bend
    source: figure.now && figure.now.cels ? bend : sheet
    colorization: figure.light.figureGrade
    colorizationColor: figure.light.grade
    brightness: figure.light.figureBrightness - 1
    saturation: figure.light.figureSaturation - 1
  }
}
