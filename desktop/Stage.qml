// The living comic pilot's stage: June in her room, acting out one line at a time. StageScroll.qml says which line and
// when, and stands her in the present or in a replay's band; this file only acts. Everything the desktop comic already
// has (room, light, face marks, clankers) is the comic's own. She keeps one size and one place: what is said stands under her
// as subtitles, and in full in the scroll.
import QtQuick
import QtQuick.Shapes
import "stage.mjs" as Stage
import "direct.mjs" as Direct
import "marks.mjs" as Marks
import "floor.mjs" as Floor
import "clankers.mjs" as Clankers
import "light.mjs" as Light
import "scenery.mjs" as Scenery
import "sounds.mjs" as Sounds
import "moves.mjs" as Moves
import "rooms.mjs" as Rooms

Item {
  id: stage
  // What is being heard, and the mouth track that goes with it.
  required property var voice
  required property var mouths
  required property var poses
  // The drawings between her poses, by the two they join, and where their sheets are (moves.mjs).
  property var moves: ({})
  property var acts: ({})
  property string sheets: ""
  // What answers a poke in her rooms, and who comes to their windows (rooms.mjs), as cels.json lists them. A running desktop takes a change to an .mjs file only along with one to a QML file.
  property var nooks: ({})
  property var marksArt: ({})
  property var scenery: ({ rooms: [], plates: [], props: [] })
  property var clankers: null
  property real hour: 10
  // The moment she is in, for the season, and the sun's times that day (light.mjs sunFor) where the daemon says where home is.
  property real moment: 0
  // When the line on the stage was said, for how long nobody has spoken.
  property real said: 0
  property var sun: null
  // The weather and season outside her window, when the daemon says.
  property var weather: null
  // full, gentle (breath and blinks only) or still (nothing moves by itself, every change a clean cut).
  property string motion: "full"
  // The words up now, or null: { who, harness, words, lit }, `lit` how many of them have been said, -1 when none are timed.
  property var subtitle: null
  // What June is at work on, in place of her words; "" for nothing.
  property string working: ""
  // The media keys stand on this much of its foot.
  property real foot: 0
  // Her last words are recent, or being replayed. After that she idles, alone, with nothing in hand.
  property bool fresh: true
  onFreshChanged: if (motion === "still" && beat !== null) settle("")
  // The files she shows with this line, and where the pilot's pictures are.
  property var files: []
  property string pictures: ""
  // Those her words bring up, one filling the stage at a time (slides.mjs), and which is up now, -1 for none.
  property var slides: []
  property int slide: -1
  readonly property bool sliding: slide >= 0 && slides[slide] !== undefined && slides[slide].file >= 0
  // What Radio June is covering (radio.mjs third), null for nothing.
  property var covering: null
  // The listener asked to be told more of it.
  property bool wantsMore: false
  // Its headlines along the top, whether they run, what it announces (radio.mjs bumper), and the word a line ends on.
  property var headlines: []
  property bool runs: true
  property var bumper: null
  property var tone: null
  function pop(word) { if (moving) popper.land(word); }
  readonly property real head: crawl.visible ? crawl.height : 0
  signal open(var item)
  signal rest()
  /** The words up have been read: on to the next. */
  signal skip()
  readonly property bool showing: files.length > 0 && !files[0].ticket && !files[0].media && fresh && beat !== null && beat.who === "june"

  // ---- What is on the stage ----
  // The line said now or last, and whoever it answers (the user or a clanker), or null.
  property var beat: null
  property var lead: null
  readonly property var opener: beat === null || beat.who === "june" ? lead : beat
  readonly property var crew: opener !== null && opener.who === "clanker" ? opener : null
  // How she is seen with nothing to act: clear of a clanker beside her.
  readonly property string calm: crew !== null && fresh && !showing ? "two" : "anchor"
  onCalmChanged: if (nextShot === "anchor" || nextShot === "two") { nextShot = calm; if (pending === "") cutTo(calm); }
  readonly property bool crewSpeaks: beat !== null && beat.who === "clanker"

  // ---- Acting ----
  readonly property bool full: motion === "full"
  readonly property bool moving: motion !== "still" && stage.visible && width > 0
  property string pose: Stage.LISTENING
  // The pose her line asked for, whatever she has relaxed into since, and when something was last said.
  property string asked: ""
  property bool relaxed: false
  property real quietFrom: 0
  // June's line whose marks show: a beat behind the pose, so a face lands before its line.
  property var spoken: null
  property bool marksShown: true
  property real time: 0
  property var lids: []
  property real blinkAt: 2.5
  property string murmur: ""
  property real murmurFrom: 0
  property var hop: ({ x: 0, v: 0 })
  property var tall: ({ x: 0, v: 0 })
  property var push: ({ x: 0, v: 0 })
  property var hair: ({ x: 0, v: 0 })
  property var nod: ({ x: 0, v: 0 })
  // A clanker's flight in: 1 is off the page, 0 its place.
  property var flight: ({ x: 0, v: 0 })
  property bool landed: true
  property real burstFrom: -10
  property string pending: ""
  property bool acting: false
  // Her way to the pending pose by its own drawings: { legs, jump, by, at, there }. `at` is when she set off, -1 until they
  // are loaded, and `by` when she stops waiting for them. `there` when the pose and its shot are already the new one's.
  property var going: null
  // What she is doing within her pose: { spec, at }, or null; when she next may, and what she did last.
  property var doing: null
  property real doAt: 4
  property string did: ""
  // The one she has settled on, while it loads: { pose, spec }.
  property var meant: null

  // ---- The camera ----
  // The shot she is in (direct.mjs frame), the one to cut to with her next drawing, and when the last cut was.
  property string shot: "anchor"
  property string nextShot: "anchor"
  property real cutAt: -100
  property var before: null
  readonly property var view: Direct.frame(shot, spec, place, width, height, foot, idling)
  function cutTo(to) {
    if (!full) to = "anchor";
    if (Direct.mayCut(shot, to, time - cutAt)) { shot = to; cutAt = time; }
  }

  // ---- The floor behind her ----
  // Whose clankers are truly at work (floor.mjs onFloor), and what she last made of their mishaps.
  property var floorCrew: []
  property var minded: []
  function mishap(thrown) {
    // Not in the middle of a routine of her own, nor every time; but one Jon threw she always hears, unless she is asleep.
    if (!idling || (thrown ? Direct.asleepAt(gag, step) : gag !== "" || pending !== "" || Math.random() < 0.2)) return;
    const name = Direct.reactionOf(poses, minded, Math.random());
    if (name === "") return;
    minded = minded.concat([name]).slice(-3);
    if (thrown) { stopGag(); drop(); }
    routine(name); stepAt = time + 0.25;
  }
  // Her wordless reaction: a routine's own, dots while she thinks, or what she feels as she begins to speak.
  readonly property string sign: {
    if (!full || showing) return "";
    if (gag !== "") return step >= 0 && pending === "" ? Direct.stepsOf(gag)[step]?.mark ?? "" : "";
    if (toiling) return /thinking/.test(working) ? "dots" : "";
    return felt;
  }
  property string felt: ""
  property real feltFrom: 0

  // ---- Left to herself ----
  // What she is doing with nothing to say: at work, one thing after another, or a routine (direct.mjs GAGS), a step at a time.
  readonly property bool idling: full && !fresh && working === "" && beat !== null
  readonly property bool toiling: full && working !== "" && words === "" && voice.beat === ""
  property int shifts: -1
  property real shiftAt: 0
  property string gag: ""
  property int step: -1
  property real stepAt: 0
  property real gagAt: 0
  property var done: []
  property real idleFrom: 0
  property bool absent: false
  // Her movement in this step, and how far into it she is.
  property real stirred: 0
  property var stir: null
  // How far out of the picture she is, across and down, and how far her head has sunk.
  property var slideX: ({ x: 0, v: 0, to: 0 })
  property var slideY: ({ x: 0, v: 0, to: 0 })
  property var sink: ({ x: 0, v: 0, to: 0 })
  // The room she idles in, on an ordinary day of today. Whatever is said, she says at her desk.
  property bool roams: true
  // The picture is held (StagePause.qml): she stops where she is and goes on from there, and nothing on the stage is poked.
  property bool held: false
  readonly property bool drawn: figure.ready
  // A story's name covers the whole stage.
  readonly property bool announced: billing.on !== null && billing.way >= 1
  property string where: Direct.DESK
  function belongs() { return roams ? Direct.whereabouts(Date.now(), hour, quiet(), done, scenery.rooms.map(r => r.id)) : Direct.DESK; }
  onRoamsChanged: if (idling) where = belongs()
  // Out of sight she has moved on by herself, and is found where she is.
  onVisibleChanged: if (visible) Qt.callLater(found)
  function found() { if (!visible || !idling || belongs() === where) return; stopGag(); if (pose !== Stage.LISTENING) turn(Stage.LISTENING); where = belongs(); }
  onIdlingChanged: { stopGag(); touched = {}; visit = null; heard = []; where = Direct.DESK; if (idling) { where = belongs(); idleFrom = time; gagAt = time + Direct.settle(Math.random(), hour, quiet(), done); } }
  /** Seconds since anyone said anything. */
  function quiet() { return said > 0 ? (Date.now() - said) / 1000 : time - idleFrom; }
  onToilingChanged: {
    shifts = -1; shiftAt = 0;
    cues = [];
    if (toiling) stopGag(); else if (full && beat !== null) { nextShot = calm; const to = resting(asked); if (pose !== to || pending !== "") { figure.hold(to); turn(to); } else cutTo(calm); }
  }
  // What is heard of her (sounds.mjs): `answer` when it comes of something the user did.
  signal sounded(string name, bool answer)
  property var cues: []
  // When she last began a line, for what she utters ahead of one.
  property real performedAt: -100
  function cue() {
    const due = cues.filter(c => c.at <= time);
    if (due.length === 0) return;
    cues = cues.filter(c => c.at > time);
    for (const c of due) sounded(c.name, c.answer);
  }
  function stopGag() {
    cues = [];
    if (gag === "") return;
    gag = ""; step = -1; absent = false;
    for (const p of [slideX, slideY, sink]) { p.x = 0; p.v = 0; p.to = 0; }
  }
  /** Begin a routine by NAME, or whichever comes next. */
  function routine(name) {
    const to = "to-" + belongs();
    const next = name || (belongs() !== where && Direct.stepsOf(to).every(s => Boolean(poses[s.pose])) ? to : Direct.nextGag(poses, done, Math.random(), hour, quiet(), where));
    if (next === "" || Direct.stepsOf(next).length === 0) { gagAt = time + 60; return; }
    if (Direct.GAGS[next] || Direct.FIDGETS[next]) done = done.concat([next]).slice(-Direct.REMEMBERED);
    for (const s of Direct.stepsOf(next)) figure.hold(s.pose);
    ready(pose, Direct.stepsOf(next)[0]);
    gag = next; step = -1; stepAt = time;
  }
  // A poke at her while she idles: she wakes, or minds it more each time.
  property int pokes: 0
  property real pokedAt: -100
  // Where it landed, on the stage: her nose, for a key.
  property int pows: 0
  function poke(atX, atY) {
    if (!idling) return;
    sounded("poke", true);
    if (time > pokedAt + Direct.FORGIVEN) pokes = 0;
    bursts.itemAt(pows++ % bursts.count).land(atX ?? view.faceX, atY ?? view.faceY, pokes, view.face);
    const asleep = Direct.asleepAt(gag, step), name = Direct.pokeOf(pokes, asleep, poses, Math.random());
    pokedAt = time;
    if (!asleep) pokes++;
    if (name === "") { hop.v = -4; return; }
    stopGag(); drop();
    routine(name); direct();
  }
  function pokeClanker(which, atX, atY) {
    const seat = Floor.seat(view, width, height, place.back, absent, atX, atY), hits = floor.strike(which, seat.x, seat.y, seat.room);
    if (hits === 0) return;
    sounded("poke", true);
    bursts.itemAt(pows++ % bursts.count).land(atX, atY, hits - 1, view.face * 0.8);
  }
  // ---- Things to poke in the room (rooms.mjs) ----
  readonly property var things: room ? Rooms.thingsIn(nooks, room.id, Theme.neon) : []
  // The last poke on each thing in this room by its id, who is at the window, those who were, and what she made of the last few.
  property var touched: ({})
  property var visit: null
  property var visitors: []
  property var noticed: []
  // Another room, or something to say: she has put it all straight.
  readonly property string roomKey: (room ? room.id : "") + Theme.neon
  onRoomKeyChanged: { touched = {}; visit = null; }
  function notice(key, back) {
    if (absent || pending !== "" || Direct.POKES[gag] || Direct.WALKS[gag] || Direct.asleepAt(gag, step)) return;
    const name = Rooms.noticeOf(key, back, Direct.ableTo(poses), noticed, Math.random(), Math.random());
    if (name === "") return;
    noticed = noticed.concat([name]).slice(-3);
    stopGag(); drop(); routine(name); stepAt = time + 0.7;
  }
  /** A poke at (X, Y) of the stage, on the room behind her: what is there answers. Whether anything did. */
  function pokeRoom(atX, atY) {
    const scene = rooms.itemAt(rooms.front);
    if (!idling || !scene || !scene.place) return false;
    const at = scene.mapFromItem(stage, atX, atY), f = Rooms.pointIn(scene.place, at.x, at.y), thing = Rooms.thingAt(things, f[0], f[1]);
    let key = "", back = false;
    if (thing) {
      const next = Rooms.poked(thing, touched[thing.id] ?? null, time);
      if (!next) return false;
      const now = Object.assign({}, touched); now[thing.id] = next; touched = now;
      key = room.id + "/" + thing.id; back = next.back;
    } else if (Rooms.onGlass(scene.place.window, at.x, at.y) && visit === null) {
      const day = moment > 0 ? new Date(moment) : new Date(), who = Rooms.visitorOf(nooks, visitors, Math.random(), hour, Scenery.season(day), sky.falling, Rooms.dayOf(day));
      if (!who) return false;
      visit = { spec: who, from: time, seen: Rooms.clearOf(scene.place.window, width, absent ? null : { x: view.faceX, half: view.face * 0.95 }) }; visitors = visitors.concat([who.id]).slice(-12); key = who.id;
    } else return false;
    sounded("poke", true);
    bursts.itemAt(pows++ % bursts.count).land(atX, atY, 0, view.face * 0.7);
    notice(key, back);
    for (const c of Rooms.soundsOf(key, back)) heard = heard.concat([{ name: c[0], at: time + c[1], answer: true }]);
    return true;
  }
  // What a room is still to be heard doing: her own routines come and go meanwhile.
  property var heard: []
  onTimeChanged: {
    if (visit !== null && time >= visit.from + Rooms.lasts(visit.spec)) visit = null;
    if (heard.length === 0) return;
    const due = heard.filter(c => c.at <= time);
    if (due.length > 0) { heard = heard.filter(c => c.at > time); for (const c of due) sounded(c.name, c.answer); }
  }
  function direct() {
    if (toiling && pending === "" && time >= shiftAt) {
      const does = Direct.workOf(working, ++shifts, poses);
      shiftAt = time + Direct.WORK_EVERY;
      // Its shot shows what is in her hands, and a shift is seldom enough to be a cut of its own.
      // At work she is heard: it comes of what the user asked for.
      if (does) cues = Sounds.ofHands(does.pose, Direct.WORK_EVERY, shifts > 0 ? pose : "").concat(Sounds.ofWait(shifts)).map(c => ({ name: c[0], at: time + c[1], answer: true }));
      if (does) { cutAt = -100; nextShot = does.shot; figure.hold(does.pose); if (does.pose !== pose) turn(does.pose); else cutTo(does.shot); }
      return;
    }
    if (!idling) return;
    if (gag === "") { if (time >= gagAt && pending === "") routine(""); return; }
    if (time < stepAt || pending !== "") return;
    const steps = Direct.stepsOf(gag), now = steps[step + 1];
    if (!now) {
      stopGag(); gagAt = time + Direct.lull(Math.random(), hour);
      nextShot = calm; turn(Stage.LISTENING);
      return;
    }
    if (!figure.has(now.pose)) { figure.hold(now.pose); stepAt = time + 0.2; return; }
    step++;
    cues = cues.concat(Sounds.ofStep(gag, step, now.mark, now, steps[step - 1]).map(c => ({ name: c[0], at: time + c[1], answer: Boolean(Direct.POKES[gag]) })));
    stepAt = time + now.s + (now.hidden ?? 0);
    absent = Boolean(now.hidden);
    if (now.room) where = now.room;
    sink.to = now.nod ?? 0;
    // Free of the wait between cuts: a routine is timed as a whole.
    cutAt = -100; nextShot = now.shot;
    const off = { left: [-1, 0], right: [1, 0], below: [0, 1] };
    if (now.from) { slideX.x = off[now.from][0]; slideY.x = off[now.from][1]; slideX.v = 0; slideY.v = 0; }
    slideX.to = now.to ? off[now.to][0] : 0; slideY.to = now.to ? off[now.to][1] : 0;
    ready(now.pose, steps[step + 1]);
    if (pose !== now.pose && !now.from && !now.hidden && (now.cut === "blink" || way(now.pose, now.cut === "snap") !== null)) turn(now.pose, now.cut === "snap");
    else {
      if (pose !== now.pose) { drop(); pose = now.pose; }
      cutTo(now.shot);
      if (now.cut === "snap" && !now.from) { tall.x = 0.05; hop.v = -4; hair.v = 7; }
    }
  }

  /** Act out `b`, answering `to`. `act` false only shows it as it was left. Returns how long before its words begin, ms. */
  function perform(b, to, act) {
    const wasCrew = crew;
    beat = b; lead = to; acting = act; murmur = "";
    stopGag();
    asked = Stage.poseOf(b); relaxed = false; quietFrom = time;
    // One she is only found in, not seen to say, has already passed: she idles.
    const wants = act ? asked : resting(asked);
    figure.hold(wants);
    nextShot = act ? Direct.shotOf(b, poses[wants], calm === "two", before) : calm;
    before = b.who === "june" ? poses[wants] ?? null : before;
    const how = held ? "cut" : Stage.entrance(b, act, motion, wants !== pose || pending !== "");
    if (b.who !== "june") spoken = null;
    felt = act && b.who === "june" && !b.mark ? Marks.signOf(poses[wants]?.expression ?? "") : ""; feltFrom = time;
    if (full && felt !== "" && Sounds.ofMark(felt) !== "") sounded(Sounds.ofMark(felt), true);
    if (full && act && b.who === "june") {
      const utters = time - performedAt > Sounds.RESTS ? Sounds.ofReply(poses[wants]?.expression ?? "") : "";
      performedAt = time;
      if (utters !== "") sounded(utters, true);
    }
    if (how === "cut") settle(wants);
    else if (how === "jolt" && way(wants, true) !== null) {
      spoken = null; marksShown = false;
      turn(wants, true);
      push.x = 0.05; hair.v = 6; burstFrom = time;
    } else if (how === "jolt") {
      settle(wants);
      marksShown = false;
      tall.x = 0.055; hop.v = -5; push.x = 0.05; hair.v = 9;
      burstFrom = time;
      markBeat.restart();
    } else {
      // Eyes close on the old drawing and open on the new one, so the change of drawing falls behind the blink.
      spoken = null; marksShown = false;
      turn(wants);
    }
    if (held) return 60;
    if (act && full && crew !== null && crew !== wasCrew && !(covering !== null && wasCrew !== null && wasCrew.name === crew.name)) { flight.x = 1; flight.v = 0; landed = false; }
    if (act && b.who === "user" && full) nod.v = 0.5;
    if (!act || motion === "still") return 60;
    if (going !== null) return Math.max(b.who === "clanker" ? 620 : 380, Moves.lasts(going.legs) * 1000 - 60);
    return b.who === "clanker" ? 620 : how === "cut" ? 160 : how === "jolt" ? 260 : wants !== Stage.LISTENING && !poses[wants].mouth ? 900 : 380;
  }
  /** What she stands in after a line that asked for `wants`. */
  function resting(wants) { return !fresh ? Stage.LISTENING : motion === "still" ? wants : Stage.idles(poses, wants); }
  /** The same line with more of its words, or the face June has since put to it. */
  function reread(b, to) {
    const wants = Stage.poseOf(b);
    lead = to;
    if (wants !== asked && b.who === "june") {
      // Only her drawing changes: what goes with her words stays up.
      const said = spoken !== null && spoken.id === b.id;
      perform(b, to, true);
      if (said) spoken = b;
      return;
    }
    beat = b;
    if (spoken !== null) spoken = b;
  }
  /** Her words begin. A drawing with no mouth to move gives way to one that has it, unless nobody will hear her. */
  function begin(silent) {
    if (beat === null || beat.who !== "june" || motion === "still") return;
    if (silent && !poses[pending || pose].eyes) return;
    if (!poses[pending || pose].mouth) turn(Stage.LISTENING);
  }
  // Unheard, her mouth goes with each subtitle.
  readonly property string words: subtitle ? subtitle.words : ""
  onWordsChanged: if (words !== "" && subtitle.lit < 0 && beat !== null && beat.who === "june" && full) { murmur = Stage.murmur(words); murmurFrom = time + 0.1; }
  function turn(to, jump) {
    // Already on her way there.
    if (going !== null && (pending || pose) === to) return;
    drop();
    pending = to;
    const legs = way(to, jump === true);
    if (legs === null) blink(); else { figure.carry(legs); going = { legs: legs, jump: jump === true, by: time + 0.7, at: -1, there: false }; }
  }
  /** Eyes close on the old drawing and open on the new one, so the change of drawing falls behind the blink. */
  function blink() { lids = [["half", time + 0.05], ["swap", time + 0.13], ["shut", time + 0.2], ["half", time + 0.27]]; }
  /** Let go of whatever change she was in. */
  function drop() { pending = ""; lids = []; going = null; doing = null; figure.passing = null; }
  /** Something small within her pose, when she has the time and nobody is speaking. */
  function fiddle(quiet) {
    const waiting = gag === "" && !toiling;
    if (doing !== null) {
      const n = Math.floor((time - doing.at) / Moves.DOING);
      if (quiet && n < doing.spec.frames) { figure.passing = { spec: doing.spec, frame: n }; return; }
      doing = null; figure.passing = null; doAt = time + Moves.pause(waiting, Math.random(), pose !== Stage.LISTENING); blinkAt = Math.max(blinkAt, time + 0.8);
      return;
    }
    if (!quiet || !full || absent || showing || going !== null || pending !== "" || lids.length > 0 || time < doAt) return;
    // In the pose of a line she has said, once she is done talking.
    if (waiting && pose !== Stage.LISTENING && (!fresh || time < quietFrom + 1.5)) return;
    if (gag !== "" && Direct.stepsOf(gag)[step]?.eyes) return;
    const left = gag !== "" ? stepAt - time : waiting && idling ? gagAt - time : 99;
    if (meant === null || meant.pose !== pose) meant = { pose: pose, spec: Moves.nextAct(acts, poses, pose, did, Math.random()) };
    const spec = meant.spec;
    if (spec === null || left < spec.frames * Moves.DOING || !Moves.reaches([{ spec: spec }], view, height)) {
      // Said full length, but drawn moving only to the waist: the camera steps in.
      if (spec !== null && waiting && shot === "full") cutTo("waist");
      meant = null;
      doAt = time + (waiting ? 2 : 0.3);
      return;
    }
    if (figure.carry([{ spec: spec, doing: true }])) { doing = { spec: spec, at: time }; did = spec.file; meant = null; }
  }
  /** Her drawings from here to pose TO, or null: not drawn, or not as far down as either shot would show. */
  function way(to, jump) {
    if (!full || absent) return null;
    const legs = Moves.route(moves, poses, pose, to, jump);
    return legs !== null && (Moves.reaches(legs, view, height) || Moves.reaches(legs, viewOf(to), height)) ? legs : null;
  }
  /** The shot she would be in with pose TO. */
  function viewOf(to) { return Direct.frame(Direct.mayCut(shot, nextShot, time - cutAt) ? nextShot : shot, poses[to], place, width, height, foot, idling); }
  /** Have the drawings from pose FROM to a routine's NEXT step (or to rest, after its last) loaded before they are due. */
  function ready(from, next) { const legs = full ? Moves.route(moves, poses, from, next ? next.pose : Stage.LISTENING, false) : null; if (legs !== null) figure.carry(legs); }
  /** One drawing on, on her way to another pose. */
  function pass() {
    if (going.at < 0) {
      figure.hold(pending);
      if (figure.carry(going.legs) && figure.has(pending)) {
        going.at = time;
        // A new shot is cut to as she sets off, unless it shows more of her than was drawn: then once she is there.
        if (Moves.reaches(going.legs, viewOf(pending), height)) { going.there = true; swap(); }
      } else { if (time > going.by) { going = null; blink(); } return; }
    }
    const now = Moves.drawingAt(going.legs, time - going.at);
    figure.passing = now;
    if (now !== null) return;
    if (!going.there) swap(); else markBeat.restart();
    going = null;
    blinkAt = Math.max(blinkAt, time + 0.8);
    doAt = time + 0.35 + (gag === "" && !toiling ? 3 : 0);
  }
  function hush() { murmur = ""; }
  // Everything at rest on the current line, with nothing left over from the last.
  function settle(to) {
    drop(); figure.eyes = ""; figure.mouth = 0; robot.glow = 0;
    const wants = beat ? Stage.poseOf(beat) : Stage.LISTENING;
    pose = to || resting(wants); relaxed = pose !== wants;
    spoken = !relaxed && beat && beat.who === "june" ? beat : null; marksShown = true; burstFrom = -10;
    for (const p of [hop, tall, push, hair, nod, flight]) { p.x = 0; p.v = 0; }
    cutTo(nextShot);
    still();
  }
  function still() { figure.breath = 0; figure.sway = 0; figure.drift = 0; figure.headAngle = 0; figure.headX = 0; figure.headY = 0; actor.hopY = 0; actor.offX = 0; actor.offY = 0; actor.tilt = 0; actor.stretch = 1; camera.push = 0; camera.creep = 0; landed = true; robot.offX = 0; robot.offY = 0; }
  function swap() {
    pose = pending; pending = ""; cutTo(nextShot); spoken = !relaxed && beat && beat.who === "june" ? beat : null;
    // Her own drawings carry her weight; without any, the change does.
    if (going === null) { hop.x = 0.05; hop.v = -0.3; hair.v = pose === Stage.LISTENING ? 2.5 : 4; tall.x = -0.018; }
    if (going === null || !going.there) markBeat.restart();
  }
  Timer { id: markBeat; interval: 190; onTriggered: stage.marksShown = true }

  // One clock, on twos: the drawing changes twelve times a second for a face and twenty-four for a bend. Still has none.
  onMovingChanged: if (!moving) settle("")
  onMotionChanged: settle("")
  Timer {
    id: clock
    property real was: 0
    interval: 41; repeat: true
    running: stage.moving && !stage.held
    onRunningChanged: was = 0
    onTriggered: { const t = Date.now(); const dt = was ? Math.min(0.5, (t - was) / 1000) : 0.041; was = t; stage.play(dt); }
  }
  function play(dt) {
    time += dt;
    direct();
    cue();
    floor.play(dt);
    if (felt !== "" && time > feltFrom + Marks.SIGN_S) felt = "";
    if (going !== null) pass();
    // Eyes: a cue's own, or a blink every few seconds, now and then a double.
    if (lids.length === 0 && going === null && doing === null && time > blinkAt) {
      lids = [["half", time + 0.05], ["shut", time + 0.14], ["half", time + 0.2]];
      blinkAt = time + (Math.random() < 0.15 ? 0.45 : 2.4 + Math.random() * 3.6);
    }
    let eyes = "";
    const left = lids.slice();
    while (left.length > 0 && time >= left[0][1]) { if (left[0][0] === "swap") { if (!figure.has(pending)) { figure.hold(pending); break; } swap(); } left.shift(); }
    if (left.length > 0) eyes = left[0][0] === "swap" ? "shut" : left[0][0];
    if (left.length !== lids.length) lids = left;
    // A routine may keep them half or wholly shut.
    const held = gag !== "" && step >= 0 && pending === "" ? Direct.stepsOf(gag)[step]?.eyes ?? "" : "";
    figure.eyes = held !== "" ? held : eyes;
    // Mouth: the clip as it is heard, else the short murmur of a line landing.
    let level = 0;
    const heard = voice.beat !== "" && beat !== null && voice.beat === beat.id;
    if (heard) level = Stage.lips(mouths[beat.id]?.mouth, voice.frame());
    else if (murmur !== "") { const f = Math.floor((time - murmurFrom) * 12); if (f >= murmur.length) murmur = ""; else level = Stage.lips(murmur, f); }
    const june = beat !== null && beat.who === "june";
    // With nothing more to say, a face that cannot blink gives way to one that can.
    fiddle(!heard && subtitle === null && murmur === "");
    if (heard || subtitle !== null || murmur !== "") quietFrom = time;
    else if (gag === "" && !toiling && time > quietFrom + Stage.HELD && pending === "" && doing === null && lids.length === 0 && resting(pose) !== pose) { relaxed = true; figure.hold(Stage.LISTENING); turn(Stage.LISTENING); }
    // A routine she sings, scolds or snores through moves it too (direct.mjs SAYS).
    const act = gag !== "" && step >= 0 && pending === "" ? Direct.stepsOf(gag)[step] : null;
    figure.mouth = act && act.say ? Direct.saying(act, time - (stepAt - act.s - (act.hidden ?? 0))) : june && pending === "" ? level : 0;
    robot.glow += ((heard && crewSpeaks ? 0.25 + level * 0.19 : 0) - robot.glow) * Math.min(1, dt * 14);
    // Weight.
    const F = view.face;
    // A machine too busy to draw every step still gets there on time.
    const steps = Math.max(2, Math.ceil(dt / 0.02));
    for (let i = 0; i < steps; i++) {
      const d = dt / steps;
      Stage.spring(hop, 0, 260, 17, d); Stage.spring(tall, 0, 330, 15, d); Stage.spring(push, 0, 70, 15, d);
      Stage.spring(nod, full && june && level >= 3 ? 0.018 : 0, 190, 15, d);
      Stage.spring(hair, -hop.v * 0.5 - nod.v * 1.6, 60, 6.5, d);
      Stage.spring(flight, 0, 90, 13, d);
      Stage.spring(slideX, slideX.to, slideX.to ? 26 : 90, slideX.to ? 9 : 14, d); Stage.spring(slideY, slideY.to, slideY.to ? 40 : 120, slideY.to ? 11 : 13, d);
      // A head falls slowly and comes up at once.
      Stage.spring(sink, sink.to, sink.to > sink.x ? 1.6 : 160, sink.to > sink.x ? 2.6 : 15, d);
    }
    const breath = 0.5 - 0.5 * Math.cos(time * 2 * Math.PI / 4.4);
    figure.breath = F * 0.011 * breath;
    // A still with no cels has no chest of its own to move, so the whole of her rises, a very little.
    const rise = spec && !spec.cels ? 0.005 * breath : 0;
    actor.stretch = 1 + rise;
    if (!full) { figure.sway = 0; figure.drift = 0; robot.offX = 0; robot.offY = 0; return; }
    landed = flight.x < 0.12;
    robot.offX = -flight.x * (robot.width + 60);
    robot.offY = -flight.x * 40 + robot.size * 0.035 * Math.sin(time * 2.3);
    actor.offX = slideX.x * width * 0.95; actor.offY = slideY.x * height * 0.9;
    const now = gag !== "" && step >= 0 && pending === "" ? Direct.stepsOf(gag)[step] : null, move = Direct.moving(now?.move ?? "", time);
    // Into a movement and out of it, not from one instant to the next.
    stirred += ((now?.move ? 1 : 0) - stirred) * Math.min(1, dt * 7);
    if (now?.move) stir = move;
    const m = stir ?? move;
    actor.offX += F * m.x * stirred; actor.tilt = m.tilt * stirred;
    actor.hopY = F * (hop.x + m.y * stirred); actor.stretch = 1 + tall.x + rise; camera.push = push.x;
    const lean = spoken && spoken.beat === "sly" ? 0.022 : 0;
    figure.headAngle = lean * Math.min(1, Math.max(0, hop.x === 0 ? 1 : 1 - Math.abs(hop.x) * 8)) + 0.007 * Math.sin(time * 0.83) + nod.x * 0.35 + sink.x * 0.2 + m.head * stirred;
    figure.headY = F * (nod.x + sink.x * 0.16);
    // Nearly still as she sleeps, and slowly closer in a close shot.
    camera.creep = view.shot === "close" ? Math.min(0.05, (time - cutAt) * 0.006) : 0;
    figure.headX = F * 0.004 * Math.sin(time * 0.61 + 1);
    figure.sway = F * 0.02 * hair.x;
    figure.drift = F * 0.012 * Math.sin(time * 1.35);
  }

  // ---- The picture ----
  readonly property var place: Stage.layout(width, height, foot)
  readonly property var spec: poses[pose]
  readonly property var light: Light.look(hour, sun)
  readonly property var room: Scenery.roomNamed(scenery.rooms, idling ? where : Direct.DESK, Theme.neon)
  readonly property var plate: room ? Scenery.choosePlate(scenery.plates, Scenery.season(moment > 0 ? new Date(moment) : new Date()), 0) : null
  readonly property var sky: Light.skyLook(light, weather)
  function placeRoom(w, h, of) { return Scenery.placeRoom(of || room, w, h, "right"); }
  clip: true

  Item {
    id: camera
    property real push: 0
    property real creep: 0
    readonly property real near: 1 + push + creep
    anchors.fill: parent
    transform: Scale { origin.x: stage.view.faceX; origin.y: stage.view.faceY; xScale: camera.near; yScale: camera.near }

    Rectangle { anchors.fill: parent; color: Light.graded(Theme.tints[1], stage.light) }
    Item {
      anchors.fill: parent
      // The room is farther off than she is, so it takes less of the camera's push.
      transform: Scale { origin.x: stage.view.faceX; origin.y: stage.view.faceY; xScale: Math.max(1.001, stage.view.zoom) / (1 + (camera.near - 1) * 0.6); yScale: xScale }
      // Two rooms at most, each keeping its pictures: the one she is in, and over it the one she left, until it has faded.
      Repeater {
        id: rooms
        model: 2
        property int front: 0
        property var held: [null, null]
        readonly property var at: stage.room
        onAtChanged: take()
        function take() {
          const was = held[front], away = was !== null && at !== null && was.id !== at.id;
          if (away) front = 1 - front;
          held = held.map((r, i) => i === front ? at : away && stage.full && stage.visible ? r : null);
          if (held[1 - front] !== null) leaving.restart(); else leaving.stop();
        }
        Component.onCompleted: take()
        delegate: Scenery {
          required property int index
          readonly property bool now: index === rooms.front
          anchors.fill: parent
          z: now ? 0 : 1
          opacity: now ? 1 : leaving.left
          visible: place !== null && opacity > 0
          room: rooms.held[index]
          place: room && stage.width > 0 && stage.height > 0 ? stage.placeRoom(stage.width, stage.height, room) : null
          plate: stage.plate
          sky: stage.sky
          light: stage.light
          blur: stage.view.blur
          time: now ? stage.time : 0
          things: now && stage.idling ? stage.things : []
          poked: stage.touched
          visit: now && stage.idling ? stage.visit : null
          sheets: stage.sheets
        }
      }
      SequentialAnimation {
        id: leaving
        property real left: 0
        PropertyAction { target: leaving; property: "left"; value: 1 }
        PauseAnimation { duration: 120 }
        NumberAnimation { target: leaving; property: "left"; to: 0; duration: 480; easing.type: Easing.InOutQuad }
        onFinished: rooms.held = rooms.held.map((r, i) => i === rooms.front ? r : null)
      }
    }
    // The jolt's lines, ruled again by hand every other drawing while they land, then left on the page.
    Shape {
      id: burst
      anchors.fill: parent
      readonly property bool on: stage.spoken?.beat === "jolt" && stage.pose === Stage.poseOf(stage.spoken)
      readonly property int drawing: stage.full && stage.time - stage.burstFrom < 0.75 ? Math.floor((stage.time - stage.burstFrom) * 8) : 0
      visible: on
      preferredRendererType: Shape.CurveRenderer
      ShapePath {
        strokeColor: Theme.neon ? "#b8f4eeff" : "#c01b1a1f"
        strokeWidth: 3
        fillColor: "transparent"
        capStyle: ShapePath.RoundCap
        PathSvg { path: burst.on ? Light.patternPath("focus", stage.width, stage.height, { x: stage.view.faceX, y: stage.view.faceY }, burst.drawing * 3 + 1).replace(/M (\S+) (\S+) L/g, (all, x, y) => "M " + (stage.view.faceX + (x - stage.view.faceX) * stage.view.face / 88) + " " + (stage.view.faceY + (y - stage.view.faceY) * stage.view.face / 88) + " L") : "" }
      }
    }

    // Out on the floor between the room and her, as near as the camera has the room.
    StageFloor {
      id: floor
      width: stage.width; height: stage.height
      transform: Scale { origin.x: stage.view.faceX; origin.y: stage.view.faceY; xScale: Math.max(1, stage.view.zoom); yScale: xScale }
      tall: stage.place.back
      clankers: stage.clankers
      crew: stage.floorCrew
      on: stage.full && stage.visible && stage.floorCrew.length > 0 && !stage.showing
      dusk: Math.max(0, Math.min(1, (1 - stage.light.figureBrightness) * 6))
      onCrash: thrown => stage.mishap(thrown)
      onSounded: name => stage.sounded(name, false)
    }
    Item {
      id: actor
      property real hopY: 0
      property real offX: 0
      property real offY: 0
      property real stretch: 1
      property real tilt: 0
      anchors.fill: parent
      visible: !stage.absent
      transform: [
        Scale { origin.x: stage.view.faceX; origin.y: stage.height; xScale: 2 - actor.stretch; yScale: actor.stretch },
        Rotation { origin.x: stage.view.faceX; origin.y: stage.height; angle: actor.tilt * 180 / Math.PI }
      ]
      StageFigure {
        id: figure
        poses: stage.poses
        pose: stage.pose
        sheets: stage.sheets
        light: stage.light
        // Every face lands on the same spot at the same size, whichever drawing it is in.
        unit: stage.spec ? stage.view.face / (stage.spec.face[3] * stage.spec.size[1]) : 0.3
        x: stage.spec ? stage.view.faceX - (stage.spec.face[0] + stage.spec.face[2] / 2) * width + actor.offX : 0
        y: stage.spec ? stage.view.faceY - (stage.spec.face[1] + stage.spec.face[3] / 2) * height + actor.hopY + actor.offY : 0
      }
    }
    Image {
      id: mark
      readonly property string kind: stage.spoken?.mark ?? ""
      visible: kind !== "" && stage.marksShown && status === Image.Ready
      source: kind !== "" ? stage.marksArt[kind] ?? "" : ""
      width: stage.view.face * 0.42; height: width
      // Beside her crown.
      x: stage.view.faceX + stage.view.face * 0.5
      y: Math.max(6, stage.view.faceY - stage.view.face * 0.9)
      mipmap: true
      scale: visible ? 1 : 0.5
      Behavior on scale { enabled: stage.full; NumberAnimation { duration: 170; easing.type: Easing.OutBack } }
    }
  }
  // The room behind her answers too, where there is something to find: it says so by nothing but doing it.
  MouseArea {
    objectName: "roomPoke"
    enabled: stage.idling && stage.full && !stage.held
    width: stage.width; height: Math.max(0, stage.height - stage.foot)
    onPressed: mouse => { mouse.accepted = stage.pokeRoom(mouse.x, mouse.y); }
  }
  // Only on her, and only while she has nothing better to do.
  MouseArea {
    objectName: "stagePoke"
    enabled: stage.idling && !stage.absent && !stage.held
    id: her
    x: stage.view.faceX - stage.view.face; y: Math.max(0, stage.view.faceY - stage.view.face * 0.9)
    width: stage.view.face * 2; height: Math.max(0, stage.height - stage.foot - y)
    containmentMask: QtObject { function contains(point: point): bool { return point.y >= 0 && point.y < her.height && Rooms.onHer((her.x + point.x - stage.view.faceX) / stage.view.face, (her.y + point.y - stage.view.faceY) / stage.view.face); } }
    cursorShape: Qt.PointingHandCursor
    Accessible.role: Accessible.Button; Accessible.name: "Poke June"
    Accessible.onPressAction: stage.poke()
    onClicked: mouse => stage.poke(x + mouse.x, y + mouse.y)
  }
  // And on whichever clanker is about behind her, at work or not (Jon, 2026-12-29).
  Repeater {
    model: floor.errand ? floor.errand.actors.length : 0
    MouseArea {
      required property int index
      readonly property var at: floor.whereabouts(index)
      readonly property real near: Math.max(1, stage.view.zoom)
      objectName: "clankerPoke"
      enabled: floor.on && !stage.held
      width: Math.max(48, at.size * near * 1.2); height: width
      x: stage.view.faceX + (at.x - stage.view.faceX) * near - width / 2; y: stage.view.faceY + (at.y - stage.view.faceY) * near - height / 2
      cursorShape: Qt.PointingHandCursor
      Accessible.role: Accessible.Button; Accessible.name: "Poke the clanker"
      onPressed: mouse => { if (!stage.absent && Floor.onHer(stage.view, x + mouse.x, y + mouse.y)) mouse.accepted = false; else stage.pokeClanker(index, x + mouse.x, y + mouse.y); }
    }
  }
  // Quick ones overlap.
  Repeater { id: bursts; model: 4; StagePow { time: stage.time } }
  StageMark {
    sign: stage.sign
    time: stage.time
    moves: stage.full
    readonly property var place: Marks.signPlace(stage.view, stage.width, last)
    x: place.x; y: place.y; width: place.size
  }
  // Whichever clanker she is answering, or that is speaking, hovers at her side.
  StageCrew {
    id: robot
    visible: stage.crew !== null && stage.fresh && !stage.showing
    x: stage.place.crewX - width / 2; y: Math.max(4, stage.place.crewY - height / 2)
    clankers: stage.clankers
    beat: stage.crew
    size: stage.place.crew
    staged: true
    time: stage.full ? stage.time : 0
    noisy: stage.crewSpeaks
    onSounded: name => stage.sounded(name, false)
    // A poke at it, each one worse than the last, as with her.
    property int pokes: 0
    property real pokedAt: -100
    MouseArea {
      objectName: "crewPoke"
      enabled: robot.moving && stage.full && !stage.held
      x: robot.reach; y: robot.rotor; width: robot.size; height: robot.bodyH
      cursorShape: Qt.PointingHandCursor
      Accessible.role: Accessible.Button; Accessible.name: "Poke the clanker"
      onPressed: mouse => {
        if (stage.time > robot.pokedAt + Direct.FORGIVEN) robot.pokes = 0;
        stage.sounded("poke", true);
        bursts.itemAt(stage.pows++ % bursts.count).land(robot.x + x + mouse.x, robot.y + y + mouse.y, robot.pokes, robot.size * 0.9);
        robot.poke(robot.pokes++); robot.pokedAt = stage.time;
      }
    }
  }

  // What she shows, on the side she leaves free, clear of her face, the subtitles and what stands along the top.
  Loader {
    active: stage.showing
    x: 16; y: 60
    width: Math.max(96, Math.min(300, stage.place.faceX - stage.place.face * 0.62 - x)); height: stage.place.slot.y - y - 14
    sourceComponent: StageShown { files: stage.files; pictures: stage.pictures; moves: stage.moving; onOpen: item => stage.open(item); onRest: stage.rest() }
  }

  Loader {
    anchors.fill: parent
    active: stage.slides.length > 0 && stage.fresh
    sourceComponent: StageSlides {
      objectName: "stageSlides"
      slides: stage.slides; at: stage.slide; files: stage.files; pictures: stage.pictures
      foot: stage.foot; size: stage.place.size; moves: stage.moving; held: stage.held; head: stage.head
      clankers: stage.clankers; time: stage.full ? stage.time : 0
      her: camera; faceX: stage.view.faceX; faceY: stage.view.faceY; face: stage.view.face ?? stage.place.face
      onOpen: item => stage.open(item)
    }
  }

  // What Radio June is covering, in the corner, unless its card is up.
  StageCaption {
    objectName: "stageCaption"
    x: 14; y: 14 + stage.head
    most: Math.max(150, Math.min(340, stage.width * 0.5))
    moves: stage.moving
    property var last: null
    readonly property var now: stage.covering
    onNowChanged: if (now !== null) last = now
    card: stage.sliding ? null : now
    asked: stage.wantsMore
    onOpen: stage.open({ ticket: now })
  }

  StageBurst {
    id: popper
    objectName: "stageBurst"
    tone: stage.tone; moves: stage.full
    size: Math.max(24, Math.min(46, stage.width * 0.055))
    // Beside her head, on whichever side has the room.
    readonly property real beside: stage.view.faceX > stage.width / 2 ? stage.view.faceX - stage.view.face * 0.8 - width : stage.view.faceX + stage.view.face * 0.8
    x: Math.max(8, Math.min(stage.width - width - 8, beside)); y: Math.max(stage.head + 10, stage.view.faceY - stage.view.face * 0.5 - height / 2)
  }
  StageBumper { id: billing; objectName: "stageBumper"; anchors.fill: parent; on: stage.bumper; moves: stage.moving; head: stage.head; foot: stage.foot }
  StageCrawl { id: crawl; objectName: "stageCrawl"; anchors { left: parent.left; right: parent.right; top: parent.top } visible: any && stage.height > 260; headlines: stage.headlines; runs: stage.runs; moves: stage.full; tone: stage.tone }

  // ---- The subtitles ----
  // Each speaker in their own hand and colour, over the same dusk in both schemes. They keep to one place and are never
  // timed to be read in full: the words themselves are in the scroll, to select, copy and follow.
  Rectangle {
    anchors { left: parent.left; right: parent.right; bottom: parent.bottom }
    height: stage.height - stage.place.slot.y + stage.place.size
    gradient: Gradient {
      GradientStop { position: 0; color: "#00100c18" }
      // Deeper over a picture, which may be as light as the words.
      GradientStop { position: 0.4; color: stage.sliding ? "#a8100c18" : "#59100c18" }
      GradientStop { position: 1; color: stage.sliding ? "#e0100c18" : "#a6100c18" }
    }
    opacity: subs.visible || thought.visible ? 1 : 0
    Behavior on opacity { enabled: stage.full; NumberAnimation { duration: 160 } }
  }
  // Said, being said, still to come.
  readonly property var hand: {
    const who = subtitle ? subtitle.who : "june";
    if (who === "clanker") { const ink = String(Clankers.clankerLook(subtitle.harness, true).ink); return { family: Theme.robot, size: Math.round(place.size * 1.28), weight: Font.Normal, said: ink, now: "#ffffff", next: "#cfc8cf" }; }
    if (who === "user") return { family: Theme.caption, size: place.size, weight: Font.Bold, said: "#b4ccff", now: "#ffffff", next: "#c3cce3" };
    return { family: Theme.lettering, size: place.size, weight: Font.DemiBold, said: "#fff6e4", now: "#ffd363", next: "#cbc2cb" };
  }
  readonly property alias subtitleBox: subs
  Text {
    id: subs
    // What was said last is over once the next thing is announced.
    visible: stage.words !== "" && stage.bumper === null
    // Two lines come out about even, with no word left alone on the second.
    width: implicitWidth <= stage.place.slot.w ? stage.place.slot.w : Math.min(stage.place.slot.w, Math.ceil(implicitWidth * 0.6))
    x: stage.place.slot.x + (stage.place.slot.w - width) / 2
    anchors { bottom: parent.bottom; bottomMargin: stage.foot + 12 }
    horizontalAlignment: Text.AlignHCenter
    wrapMode: Text.Wrap
    textFormat: Text.StyledText
    text: {
      if (!visible) return "";
      const lit = stage.subtitle?.lit ?? -1, hand = stage.hand, safe = w => w.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      if (lit < 0) return safe(stage.words);
      return stage.words.split(" ").map((w, i) => '<font color="' + (i === lit - 1 ? hand.now : i < lit ? hand.said : hand.next) + '">' + safe(w) + "</font>").join(" ");
    }
    font.family: stage.hand.family; font.pixelSize: stage.hand.size; font.weight: stage.hand.weight
    color: stage.hand.said
    style: Text.Outline; styleColor: "#100c18"
    Accessible.role: Accessible.StaticText; Accessible.name: stage.words
    Accessible.onPressAction: stage.skip()
    // A press on them is on to the next words.
    HoverHandler { margin: 8; cursorShape: Qt.PointingHandCursor }
    TapHandler { margin: 8; onTapped: stage.skip() }
  }
  // What she is at work on, once her last words have gone by.
  Row {
    id: thought
    visible: stage.working !== "" && !subs.visible && stage.bumper === null
    anchors { horizontalCenter: parent.horizontalCenter; bottom: parent.bottom; bottomMargin: stage.foot + 12 }
    spacing: 10
    Text {
      text: stage.working
      width: Math.min(implicitWidth, stage.place.slot.w - 40)
      wrapMode: Text.Wrap; maximumLineCount: 2; elide: Text.ElideRight
      font.family: Theme.lettering; font.italic: true; font.pixelSize: stage.place.size * 0.86; color: "#d6cfdc"
      style: Text.Outline; styleColor: "#100c18"
    }
    Row {
      anchors.verticalCenter: parent.verticalCenter
      spacing: 6
      Repeater {
        model: 3
        delegate: Rectangle {
          required property int index
          width: 6; height: 6; radius: 3; color: "#d6cfdc"
          opacity: stage.moving && Math.floor(stage.time * 4) % 3 !== index ? 0.3 : 1
        }
      }
    }
  }
  Rectangle { anchors.fill: parent; color: "transparent"; border.color: Theme.ink; border.width: 3 }
  Rectangle { anchors.fill: parent; visible: Theme.neon; color: "transparent"; border.color: Theme.edge; border.width: 1.5 }

  // For the pilot's checks.
  function errand(name) { floor.send(name); }
  function report() {
    return { passing: figure.passing ? [figure.passing.spec.file, figure.passing.frame] : null, going: going !== null, doing: doing !== null ? doing.spec.file : "", pending: pending, sign: sign, errand: floor.errand ? floor.errand.name : "", crew: floorCrew.length, shot: shot, gag: gag, step: step, where: room?.id ?? "", toiling: toiling, idling: idling, fresh: fresh, showing: showing ? files.length : 0, beat: beat?.id ?? "", lead: lead?.id ?? "", act: acting, pose: pose, eyes: figure.eyes, mouth: figure.mouth, thinking: thought.visible, glow: robot.glow, clock: clock.running, time: time, ready: figure.ready, size: [width, height], most: place.most, subtitle: subs.visible ? { who: subtitle.who, words: words, lit: subtitle.lit, box: [subs.x, subs.y, subs.width, subs.height] } : null, crew: robot.visible ? [robot.x, robot.y, robot.width, robot.height] : null, face: [place.faceX, place.faceY, place.face, camera.push], bend: [figure.breath, figure.sway, figure.headAngle] };
  }
}
