// The living comic's conversation. stage-talk.mjs keeps the rules (what waits, what is said next, when the chime sounds);
// this file carries them out with one voice and one June. LivingComic.qml gives it June's own conversation, StagePilot.qml
// an invented day it plays.
//
// It is one page with two places to rest. At its foot June stands live over the whole of it. Pulled down, it snaps to
// what was said, the newest exchange first, which scrolls as any list; scrolled down past its end, it snaps back to her.
// The media controls (StageKeys.qml) keep one place along its foot throughout: over her picture live, and over a sheet in
// the list. A replay raises that sheet behind them, with June on it, and the lines above still scroll.
import QtQuick
import QtQuick.Effects
import "stage.mjs" as Stage
import "stage-talk.mjs" as Talk
import "slides.mjs" as Slides
import "sounds.mjs" as Sounds
import "flags.mjs" as Flags
import "radio.mjs" as Radio

FocusScope {
  id: talk
  // { today, history }: everything said so far (stage-history.mjs beatsOf, or the pilot's invented lines).
  required property var day
  // June's own voice on this computer (StageSpeech.qml), or null for clips or none; and whether it can be heard now.
  property var speaker: null
  readonly property bool spoken: speaker !== null && speaker.on
  property var clipMouths: ({})
  readonly property var mouths: spoken ? speaker.tracks : clipMouths
  property string clips: ""
  property string pictures: ""
  // Where the daemon serves media, for a photo on Radio June.
  property string media: ""
  property real heardAfter: 0
  required property var poses
  // The drawings between them (moves.mjs), and where their sheets are.
  property var moves: ({})
  property var acts: ({})
  property string sheets: ""
  property var nooks: ({})
  property var marksArt: ({})
  property var scenery: ({ rooms: [], plates: [], props: [] })
  property var clankers: null
  property real hour: 10
  property real then: 0
  property var sun: null
  property var weather: null
  // When the line of a replay was said, in ms, for the room to have the light of then; 0 with June live.
  readonly property real saidThen: band ? Talk.saidAt(t.beats[t.play.list[t.play.k]]) : 0
  property string motion: "full"
  // The clankers truly at work, floor.mjs onFloor.
  property var floorCrew: []
  property bool auto: true
  property string today: day.today
  property string working: ""
  readonly property alias stage: june
  readonly property var lettering: ({ stress: "font-weight:800; background-color:" + Theme.highlight, code: "font-family:monospace; font-size:14px; color:" + Theme.cardInk + "; background-color:" + Theme.codeFill, codePad: true, link: "color:" + Theme.noteLine })
  // Radio June (Radio.qml), when this is its page and not June's chat: `day` is then what was heard of it, `speaker`
  // its voice, and the keys are its own. It goes on by itself; the page only shows it.
  property var air: null
  // Its picture alone in a window of its own (RadioWindow.qml): no list to pull down to, and the keys only under the pointer.
  // `popped` asks for that from June's window, `docked` for the way back.
  property bool floats: false
  readonly property bool handy: !floats || over.hovered
  HoverHandler { id: over; enabled: talk.floats }
  signal popped()
  signal docked()
  signal shut()
  // What the counter offers to turn to: { id, name, note, on }.
  property var channels: []
  signal channel(string id)
  signal link(string url)
  // A picture, file or piece of code to show larger: { kind, url, name } or { kind, name, text, lines }.
  signal preview(var item)
  signal copyText(string text)
  // A clanker's report was pressed: the task it came from is wanted.
  signal task(var report)
  // The find field was put away: the keys go back to whoever had them.
  signal letGo()
  // A day of the past is only its list: there is no June live at its end, and going on from it is `leavePast`.
  property bool past: false
  signal leavePast()
  // The room the list keeps on either side; June has none.
  property real gutter: 0
  // What the list keeps clear above it.
  readonly property real head: 8
  function hourOf(beat) { const [h, m] = beat.time.split(":"); return Number(h) + Number(m) / 60; }

  // ---- What is said ----
  property var t: Talk.open(day.history, auto)
  readonly property int waiting: t.waiting.length
  readonly property bool band: t.play !== null && t.play.where === "band"
  // The tape stands at the replay's own line. One that is held lets go of it once the reader scrolls on: the tape goes with them.
  readonly property bool holding: band && (t.play.on === "playing" || following)
  // June is heard live, and can be held.
  readonly property bool talking: atFoot && t.play !== null && t.play.where === "live" && t.play.aloud && t.play.on !== "done"
  // Talk.open reads the initial setting. Taking it again before first is set fills the feed from row zero.
  property bool opened: false
  onAutoChanged: if (opened) take(Talk.setAuto(t, auto))

  // Where the reader is: `atFoot` is with Just June, and else they are in the list. Only their hand or a key changes it,
  // never the talk growing or a picture loading under them.
  property bool atFoot: !past
  readonly property real sheetUp: sheet.up
  // A past day opens on its end, and stays there while its lines are laid out.
  property bool opening: past
  // The line the reader was last brought to, by id: where Play begins until they scroll on.
  property string cursor: ""
  // The replay's sheet is up. And whether the list follows the line being said, until the reader scrolls it.
  property bool raised: false
  property bool following: false
  property string filter: ""
  readonly property bool sorting: filter !== ""
  property var held: null
  readonly property bool selecting: held !== null
  // Kept ready in a window that is away: its lines are laid out, June keeps still, and nothing is said to nobody. Whoever
  // brings it back finds her there live.
  property bool resting: false
  onRestingChanged: if (resting) { if (t.play && t.play.where === "live") take(Talk.close(t)); if (!atFoot || band) { reachLive(); view.go(view.end); } }
  // The last of what she says in silence stays up, as on a window that is there only to show it.
  property bool lingers: false
  readonly property real lineEnd: Math.max(0.9, ready.length > 0 ? ready[ready.length - 1].until : 0)
  /** Whether she still has something to say, live. */
  readonly property bool midway: line !== null && t.play.where === "live" && (aloud || line.writing || t.play.k + 1 < t.play.list.length || saidSoFar < lineEnd)
  /** Her newest words again, live and in silence. */
  function tell() { if (t.play === null && atFoot) take(Talk.tell(t)); }
  // Something else is read over it, as what a search found.
  property bool covered: false
  readonly property bool away: covered || !atFoot || sorting || band || selecting || choosing
  property bool choosing: false
  // The user is recording or transcribing a voice message: replies wait and survive the sent message.
  property bool recording: false
  onRecordingChanged: if (!recording && !away && !resting && spoken && t.waiting.length > 0 && !(t.play && (t.play.aloud || !t.auto))) take(Talk.step(t, t.auto))
  // The time of day, as often as June being done with what she last said needs it.
  property real moment: Date.now()
  Timer { interval: 15000; repeat: true; running: talk.visible; triggeredOnStart: true; onTriggered: talk.moment = Date.now() }
  property bool going: false
  // Back in the present by hand: the first thing missed is there to read, unspoken.
  onAwayChanged: arriveByHand()
  function arriveByHand() { if (!away && !recording && !going && (waiting > 0 || t.met < t.beats.length) && t.play === null) take(Talk.reach(t)); }
  // Moving about in one step: what lies between, which may look like the present for an instant, does not count.
  function move(change) { if (going) { change(); return; } going = true; change(); going = false; arriveByHand(); }

  // Each line and its plan as JSON, for the rows. A line's is written again only when the line is another object.
  property var written: ({})
  readonly property var lines: {
    const was = written, now = {};
    const out = t.beats.map(b => { const w = was[b.id]; return (now[b.id] = w && w.beat === b ? w : { beat: b, line: JSON.stringify(b) }).line; });
    Object.assign(was, now);
    return out;
  }
  readonly property var plans: plan.map(p => JSON.stringify(p))
  readonly property var plan: Talk.plan(t, { filter: filter, off: [] })
  // The rows made so far start at line `first`: the newest are made at once and the rest behind them, a few at a time.
  property int first: 0
  function rowOf(i) { return i >= first ? rows.itemAt(i - first) : null; }
  // The talk is its own from here: `day` only opened it, and what comes later comes through reread.
  Component.onCompleted: { t = t; first = Math.max(0, t.met - 40); layRows(); opened = true; }
  function layRows() {
    // A few new lines at the end come in one after another; a whole stretch of talk is simply there.
    const from = first + feed.count, come = feed.count > 0 && t.met - from <= 6;
    for (let i = from; i < t.met; i++) feed.append({ at: i, coming: come ? i - from : -1 });
    while (first + feed.count > t.met) feed.remove(feed.count - 1);
  }
  /** Make rows for the lines before the first, down to line `to` or for `ms`. What is in sight stays where it is. */
  function layOlder(to, ms) {
    const end = Date.now() + ms, was = foot.y;
    while (first > to && Date.now() <= end) { feed.insert(0, { at: first - 1, coming: -1 }); first--; }
    column.forceLayout();
    // Come to rest at its end, the list has gone along with that already.
    if (atFoot || opening || view.lies) return;
    // A slide on its way goes on to the same line.
    const by = foot.y - was;
    if (slide.running) { slide.from += by; slide.to += by; }
    view.shift(by);
  }
  // They wait while a hand is on the page, whose glide any placing of the page would end, unless it is near their edge.
  Timer { interval: 16; repeat: true; running: talk.first > 0 && (!view.handled || view.contentY < view.height); onTriggered: talk.layOlder(0, 8) }

  /**
   * June's conversation as her daemon has it now. With her voice, what is new is said in its turn or waits, unless it was
   * there before (`fresh` false). Without it nothing sounds, and a new line of hers is acted out.
   */
  function reread(beats, fresh) {
    moment = Date.now();
    if (air) { tuned(beats); return; }
    const was = t, top = was.beats[first]?.id, to = Talk.moved(was, beats), stood = was.beats.indexOf(june.beat);
    t = spoken ? Talk.follow(was, beats, away, fresh, recording) : Talk.reread(was, beats);
    if (resting) t = Talk.close(t);
    if (t.ring) voice.chime();
    rehang(top);
    const now = Talk.shown(t), b = t.beats[now.at], lead = now.lead >= 0 ? t.beats[now.lead] : null;
    if (t.play && (!was.play || to(was.play.list[was.play.k]) !== t.play.list[t.play.k] || was.play.aloud !== t.play.aloud)) startLine(0);
    else {
      if (!t.play) hushLine();
      if (stood >= 0 && to(stood) === now.at) june.reread(b, lead); else june.perform(b, lead, false);
    }
  }

  /** The rows for the lines of `t`, the first of them having been for line `top`. */
  function rehang(top) {
    // Older lines may have come in front: the rows stay with the lines they show, and the rest are made behind them.
    const at = top === undefined ? -1 : t.beats.findIndex(b => b.id === top);
    if (at !== first) {
      if (at < 0) feed.clear();
      first = at < 0 ? Math.max(0, t.met - 40) : at;
      for (let i = 0; i < feed.count; i++) feed.setProperty(i, "at", first + i);
      keep = null;
    }
    layRows();
  }

  // ---- Radio June ----
  property int airTurn: -1
  // The job card its line is shown with, and the clanker whose job it is, beside June while she tells it.
  property var cut: null
  property var guest: null
  readonly property var covering: air !== null && line !== null && t.play.on !== "done" ? Radio.third(line) : null
  /** The programme as it stands now, BEATS being what was heard of it. */
  function tuned(beats) {
    moment = Date.now();
    const was = t, top = was.beats[first]?.id, now = air.s.line, id = now !== null && beats.some(b => b.id === now.id) ? now.id : "";
    const anew = air.turn !== airTurn, next = Talk.aired(was, beats, id, Radio.stands(air.s), anew);
    const same = !anew && was.play !== null && next.play !== null && was.beats[was.play.list[0]]?.id === id;
    airTurn = air.turn;
    if (!same) {
      const about = now?.radio ?? null;
      cut = id === "" ? null : Radio.cutaway(now, air.s.heard);
      if (about === null || !about.harness) guest = null;
      else if (guest === null || guest.story !== about.story) guest = { story: about.story, who: "clanker", id: "", text: "", name: about.who ?? "", harness: about.harness, signal: about.state === "ASK" ? "LOOK" : about.state ?? "" };
    }
    // Where the line stood before, among the lines there are now: `take` carries out what changed.
    t = Object.assign({}, next, { play: next.play === null ? null : same ? Object.assign({}, next.play, { on: was.play.on }) : { list: [], k: 0, where: "live", on: "done", aloud: false } });
    rehang(top);
    if (resting) return;
    take(next);
  }
  // Paused, the picture is held as a tape is, the radio's or a replay's. With nothing broadcast the radio has none.
  readonly property bool frozen: air !== null ? air.s.on && air.s.paused : band && t.play.on === "paused"
  readonly property bool offAir: air !== null && !air.s.on && !air.s.wanted
  // Whether any of the stage is on the page.
  readonly property bool staged: !resting && (band ? sheet.up > sheet.folded + 2 : atFoot || view.contentY > view.last + 2 || view.away < -2)
  // Static comes between the two, but only for who sees it go on or off: not on opening the lens.
  readonly property string airing: air === null ? "" : offAir ? "off" : "on"
  property string aired: ""
  onAiringChanged: turned()
  function turned() {
    if (aired === "off" && airing === "on") tuning.start();
    else if (aired === "on" && airing === "off") tuning.lose();
    else if (aired !== airing) tuning.stop();
    aired = airing;
  }
  // A word bursts out as a line that deserves one ends.
  readonly property var burst: air?.s.pop ?? null
  onBurstChanged: if (burst !== null && !resting) june.pop(burst.word)
  function leadOf(now) { return air ? t.beats[now.at].who === "june" ? guest : null : now.lead >= 0 ? t.beats[now.lead] : null; }

  /** Take up a state and carry out what changed: rows, chime, voice, June. */
  function take(next) {
    moment = Date.now();
    const p = next.play, q = t.play, was = t;
    const same = p !== null && q !== null && p.list === q.list && p.k === q.k && p.where === q.where && p.aloud === q.aloud && q.on !== "done";
    t = next;
    layRows();
    if (next.ring) voice.chime();
    if (p === null) {
      hushLine();
      const now = Talk.shown(next);
      const b = next.beats[now.at];
      if (june.beat !== b) june.perform(b, leadOf(now), was.scene !== next.scene && !air);
      else june.hush();
    } else if (p.on === "done") june.hush();
    else if (p.on === "paused" && !same) standAt();
    else if (p.on === "paused") { voice.pause(); leadIn.stop(); june.hush(); }
    else if (same && q.on === "paused") { if (cold) startLine(0); else if (voice.beat !== "") { if (wanted >= 0) goOn(); else voice.resume(); } else if (!telling) leadIn.restart(); else if (aloud) startLine(0); }
    else if (!same) startLine(q !== null && p.where === "live" && p.k === 0 && q.where === "live" ? 380 : tape.running ? tape.lasts : 0);
  }
  // Paused on a line that has not begun: it is there to see, and Play asks for its voice.
  property bool cold: false
  function standAt() {
    hushLine();
    heard = 0; saidSoFar = 0; up = { at: -1, lit: -1 }; cold = true; wanted = -1;
    const now = Talk.shown(t);
    june.perform(t.beats[now.at], leadOf(now), true);
    Qt.callLater(reveal);
  }
  function hushLine() { leadIn.stop(); telling = false; voice.stop(); }
  readonly property var line: t.play ? t.beats[t.play.list[t.play.k]] ?? null : null
  // The line as subtitles, up once she or whoever says it has begun (`telling`). One still being written keeps its last
  // piece back until that is whole. A line may be `said` in other words than it is written in: what stands for code, say.
  readonly property bool aloud: t.play !== null && t.play.aloud && line !== null && voice.has(line.id)
  readonly property var subtitles: line ? aloud && spoken ? Talk.spoken(mouths[line.id]?.parts ?? [], june.place.most) : Talk.subtitles(aloud ? line.said ?? line.text : line.text, aloud ? mouths[line.id] : null, june.place.most) : []
  // A line held before it began shows how it starts.
  readonly property var opener: cold && line ? Talk.subtitles(line.text, null, june.place.most)[Math.max(0, wanted)] ?? null : null
  readonly property var ready: line && line.writing ? subtitles.slice(0, -1) : subtitles
  property var up: ({ at: -1, lit: -1 })
  // The pictures her line brings up as she says it, on the stage in her place. One held before it began shows how it starts.
  readonly property var slides: air ? cut !== null && line !== null && t.play.on !== "done" ? cut.slides : [] : line !== null && line.who === "june" && t.play.on !== "done" ? Slides.slidesOf(line, Talk.brought(t, t.play.list[t.play.k])) : []
  readonly property int slide: slides.length === 0 || june.height < Slides.LOW ? -1 : telling && up.at >= 0 ? Slides.slideAt(slides, ready, up) : cold && t.play.on === "paused" ? Slides.slideAt(slides, Talk.subtitles(line.text, null, june.place.most), { at: Math.max(0, wanted), lit: -1 }) : -1
  onReadyChanged: up = Talk.subtitleAt(ready, saidSoFar, up)
  onSaidSoFarChanged: up = Talk.subtitleAt(ready, saidSoFar, up)
  // A press on the subtitle is on to the next: the one WANTED is up at once, and the sound goes on from it as soon as that
  // much is made. Past the last it is on to the next line. A line that is held stays held.
  property int wanted: -1
  function skip() {
    if (june.subtitle === null || line === null) return;
    if (air && (cold || !air.mine)) return;
    const all = cold ? Talk.subtitles(line.text, null, june.place.most) : ready;
    const to = Math.max(cold ? 0 : up.at, wanted, 0) + 1;
    if (line.writing && to >= all.length) return;
    const held = t.play.on === "paused";
    if (to >= all.length && (cold || !aloud || held && voice.all(line))) { saidOut(Talk.skip(t, away, recording)); return; }
    if (cold) { wanted = to; return; }
    if (to < all.length) up = { at: to, lit: aloud ? 0 : -1 };
    if (!aloud) { saidSoFar = all[to].at; return; }
    wanted = to;
    if (!held) goOn();
  }
  property bool silenced: false
  function goOn() {
    if (wanted < 0 || !telling || !aloud || t.play.on !== "playing" || voice.beat === "" || subtitles.length === 0) return;
    const cue = subtitles[wanted];
    if (cue && voice.made(line.id, cue.at)) { up = { at: wanted, lit: 0 }; wanted = -1; silenced = false; saidSoFar = cue.at; voice.skip(cue.at); return; }
    if (cue && silenced) return;
    if (cue) { up = { at: wanted, lit: 0 }; silenced = true; voice.cut(); return; }
    // The rest of the line is not here yet: this part of it is passed over, and what follows is looked at when it comes.
    if (passed === subtitles.length) return;
    passed = subtitles.length; silenced = false;
    voice.pass();
  }
  property int passed: 0
  onSubtitlesChanged: if (wanted >= 0) Qt.callLater(goOn)
  property bool telling: false
  property real saidSoFar: 0
  property real heard: 0
  // The line has to be made first: worth showing once that takes longer than a breath.
  readonly property bool loading: telling && aloud && !voice.playing && saidSoFar === 0 && up.at < 1 && t.play?.on === "playing"
  property bool late: false
  onLoadingChanged: { late = false; if (loading) lateness.restart(); else lateness.stop(); }
  Timer { id: lateness; interval: 300; onTriggered: talk.late = true }
  function startLine(rest) {
    // The voice may have this line in the making behind the last one.
    if (t.play.aloud && spoken) { leadIn.stop(); telling = false; } else hushLine();
    heard = 0; saidSoFar = 0; up = { at: -1, lit: -1 }; if (!cold) wanted = -1; cold = false; silenced = false; passed = 0;
    const now = Talk.shown(t);
    const wait = june.perform(t.beats[now.at], leadOf(now), true);
    if (t.play.aloud && (spoken || voice.has(line.id))) voice.open(line.id, t.play.list.slice(t.play.k).map(i => t.beats[i].id), t.play.news === true);
    // The radio does not wait for her to be ready: its words are up as they are heard.
    if (air) telling = true;
    leadIn.interval = air ? Math.min(wait, 420) : Math.max(wait + rest, utteredBy - Date.now());
    leadIn.restart();
    if (band) Qt.callLater(reveal);
  }
  Timer {
    id: leadIn
    onTriggered: {
      const b = talk.line;
      if (!b) return;
      june.begin(!talk.aloud);
      talk.telling = true;
      if (talk.aloud) { voice.say(b.id); talk.goOn(); }
      else if (talk.wanted >= 0) { talk.saidSoFar = talk.ready[talk.wanted]?.at ?? 0; talk.wanted = -1; }
    }
  }
  // The voice was cut off: a replay waits to go on, recording defers unheard live lines, and anything else ends it.
  function cutOff() { if (t.play && t.play.aloud && t.play.on === "playing") take(band ? Talk.pause(t) : recording ? Talk.defer(t, saidSoFar <= 0) : Talk.close(t)); }
  Connections { target: talk.speaker; function onEnded() { talk.lineEnded(); } function onDropped() { talk.cutOff(); } }
  function lineEnded() { if (air) return; heard = 1; saidOut(Talk.ended(t, away, recording)); }
  function saidOut(next) {
    if (air) { air.pass(); return; }
    // The replay has caught up: with June up, on to June live. Folded away, the reader is somewhere of their own.
    if (band && next.play !== null && next.play.on === "done" && raised && !past) toNow(); else take(next);
  }
  // The one voice, or with no clips one that says nothing.
  readonly property var voice: spoken ? speaker : sound.item ?? silence
  Loader { id: sound; active: talk.clips !== ""; sourceComponent: StageVoice { mouths: talk.clipMouths; clips: talk.clips; heardAfter: talk.heardAfter; onEnded: talk.lineEnded() } }
  QtObject {
    id: silence
    readonly property string beat: ""
    readonly property bool playing: false
    readonly property real position: 0
    readonly property real lag: 0
    readonly property int started: 0
    readonly property int chimes: 0
    function has(id) { return false; }
    function length(id) { return 1; }
    function frame() { return -1; }
    function seconds() { return 0; }
    function stop() {}
    function pause() {}
    function resume() {}
    function chime() {}
  }
  // The subtitles follow the sound, or with none go by at reading speed and end the line themselves.
  Timer {
    interval: 40; repeat: true
    running: talk.telling && talk.t.play !== null && talk.t.play.on === "playing"
    onTriggered: {
      if (talk.aloud) {
        if (!voice.playing) return;
        talk.saidSoFar = voice.seconds(); talk.heard = Math.min(1, talk.saidSoFar / voice.length(voice.beat, talk.line.text.length));
        return;
      }
      talk.saidSoFar = Math.min(talk.saidSoFar + interval / 1000, talk.lineEnd);
      if (!talk.line.writing && !talk.midway && talk.lingers) return;
      if (!talk.line.writing && talk.saidSoFar >= talk.lineEnd) talk.lineEnded();
    }
  }

  // ---- What the reader does ----
  /** Replay from line `i` on, over the list; pressed again on what is being said, it holds or goes on. */
  function replayAt(i) {
    const p = t.play;
    if (air) { if (p && p.list[p.k] === i && p.on !== "done") air.press(); else air.replay(t.beats[i].id); return; }
    if (band && p.on !== "done" && (p.list[p.k] === i || Talk.exchangeOf(t.beats, i)[0] === i && Talk.linesFrom(t, i).includes(p.list[p.k]))) { raised = true; pause(); }
    else begin(i, "playing");
  }
  // Where the tape was last taken by hand, by line, for the window's back and forward (LivingComic place): played or held there (`visitHeld`), or gone to in the list. Scrolling and playing on by itself are no visits; June live is none, "".
  property string visit: ""
  property bool visitHeld: false
  function visited(i, held) { if (air) return; visitHeld = held; visit = t.beats[i]?.id ?? ""; }
  onAtFootChanged: if (atFoot) visit = ""
  /** Back or forward to a visit: on the tape there, playing only if it plays now, or in the list. False while the talk does not have it. */
  function revisit(id, held) {
    if (id === visit) return true;
    if (id === "") { visit = ""; if (past) { if (band) closeBand(); } else if (!atFoot) reachLive(); return true; }
    const i = t.beats.findIndex(b => b.id === id);
    if (i < 0) return false;
    if (!held) { if (band) closeBand(); landOn(i); return true; }
    const on = holding && t.play.on === "playing" ? "playing" : "paused", up = raised || !band;
    wind(i < spot ? -1 : 1);
    begin(i, on);
    raised = up;
    return true;
  }
  function begin(i, on) {
    if (air) { air.replay(t.beats[i].id); return; }
    going = true;
    if (held) { held.deselect(); held = null; }
    choosing = false; following = true; raised = true;
    if (atFoot) { atFoot = false; view.snap(view.last); }
    hushLine();
    take(Talk.from(t, i, on));
    visited(i, true);
    going = false;
  }
  function pause() { following = true; take(Talk.pause(t)); if (band) Qt.callLater(reveal); }
  function closeBand() { raised = false; take(Talk.close(t)); }
  // The line the tape stands at, and Play begins from: the one being said, the one the reader was brought to, or the topmost in sight.
  readonly property int spot: {
    if (holding) return t.play.list[t.play.k];
    if (atFoot) return t.scene[t.scene.length - 1] ?? 0;
    const at = cursor === "" ? view.topmost : cursor, i = t.beats.findIndex(b => b.id === at);
    return i < 0 ? Math.max(0, t.met - 1) : i;
  }
  /** Play from where the tape stands, or hold it. */
  function press() { if (air) air.press(); else if (holding || talking) pause(); else begin(spot, "playing"); }
  // The day's messages, to go to one: there, or on the tape while it holds a line.
  readonly property var moments: !choosing ? [] : air ? Talk.moments(t, spot).filter(m => t.beats[m.at].radio && t.beats[m.at].unit).map(m => Object.assign(m, { who: "", text: Radio.titleOf(t.beats[m.at].radio) })) : Talk.moments(t, spot)
  /** Close the list and turn to CHANNEL. Closing it does away with the row that was pressed, so the row itself cannot do both. */
  function turnTo(channel) { choosing = false; if (!channel.on) talk.channel(channel.id); }
  function pick(i) {
    choosing = false;
    if (air) { air.replay(t.beats[i].id); return; }
    if (!holding) { landOn(i); return; }
    following = true;
    wind(i < spot ? -1 : 1);
    hushLine();
    take(Talk.from(t, i, t.play.on === "paused" ? "paused" : "playing"));
    visited(i, true);
  }
  /** An exchange back (-1) or on (1), or to the beginning of the day ("day"). Past the newest is live, and back from there is the newest itself. */
  function seekBy(by) {
    if (air) {
      wind(by === 1 ? 1 : -1);
      if (by === 1) air.skip(); else if (by === -1) air.back(); else { const i = t.beats.findIndex(b => b.day === talk.today && b.radio); if (i >= 0) air.replay(t.beats[i].id); }
      return;
    }
    if (atFoot) { const to = by === 1 ? -1 : by === "day" ? Talk.dayStart(t, spot) : Talk.after(t, spot, 0); if (to >= 0) { wind(-1); begin(to, "playing"); } return; }
    if (!holding) { step(by); return; }
    const next = Talk.seek(t, by);
    if (next === null) { newest(); return; }
    following = true;
    wind(by === 1 ? 1 : -1);
    // What was being said stops at once, not when the next is ready.
    hushLine();
    take(next);
    visited(next.play.list[0], true);
  }
  // The line the tape last left, for the clock to run from.
  property var wound: null
  function wind(way) { wound = t.beats[spot] ?? null; tape.run(way); if (sounds !== "off") clicks.item?.wind(way); }
  // Loaded with the page, so the first press is on time. A computer without Qt's sound has none.
  Loader { id: clicks; source: "StageClicks.qml"; onLoaded: { item.voices = Qt.binding(() => talk.voices); item.effects = Qt.binding(() => talk.sounds !== "off"); item.snow = Qt.binding(() => talk.snowing); } }
  // The static, as loud as there is of it to see, and under her voice where she has begun. It is the radio's, as the tape's sounds are, so do not disturb leaves it be.
  readonly property real snowing: sounds === "off" || !insight || listening || !staged || under(june, june.view.faceX, june.view.faceY) ? 0 : tuning.amount * (air?.s.phase === "saying" ? 0.5 : 1)
  property bool listening: false
  property var voices: ({})
  Connections { target: talk.voice; function onPlayingChanged() { if (talk.voice.playing) clicks.item?.hush(); } }
  // How much sounds (sounds.mjs LEVELS), whether anyone can see her, and whether to keep quiet: a recording, or do not disturb.
  property string sounds: Sounds.LEVEL
  property bool insight: true
  property bool hushed: false
  // Whether something lies over a point of an item of this page: a terminal, a task, a page of June's own.
  property var under: (item, x, y) => false
  // The last sound asked for that was let through, for a test to read.
  property string effected: ""
  // When what she utters ahead of a line is over.
  property real utteredBy: 0
  /** One of the effects. But for a message going, each is of something seen, so none is heard while her face is covered. Her voice has the floor to itself, but for a slide, which is part of what she says and stays under it. */
  function effect(name, answer) {
    const speaking = voice.beat !== "" && voice.seconds() > 0;
    if (!Sounds.may(sounds, answer, name) || !insight || hushed || (speaking && name !== "slide")) return;
    if (name !== "send" && (!june.visible || under(june, june.view.faceX, june.view.faceY))) return;
    if (!clicks.item?.effect(name, speaking ? 0.5 : 1)) return;
    effected = name;
    if (Sounds.lasts(name) > 0) utteredBy = Date.now() + Sounds.lasts(name) * 1000;
  }
  // `slide` alone is an animation's id in this file.
  onSlideChanged: if (talk.slide >= 0) effect("slide", true)
  function step(by) { const to = by === "day" ? Talk.dayStart(t, spot) : Talk.after(t, spot, by); if (to >= 0) landOn(to); else if (by === 1) newest(); }
  /** Bring June up on her sheet, or fold it down to its keys; what is playing plays on. */
  function fold() {
    if (air) { toNow(); return; }
    if (raised) { raised = false; return; }
    if (!holding) begin(spot, "paused"); else { raised = true; following = true; Qt.callLater(reveal); }
  }
  /** From June to the end of the list; and back to her, by hand, or by the button, when what was missed is said. */
  function leave() {
    if (air) { if (!floats) channel("june"); return; }
    if (!atFoot) return;
    move(() => {
      cursor = ""; atFoot = false; raised = false;
      view.snap(view.last);
    });
  }
  // Sample once on departure. Neither the slide to Studio nor rows arriving there move this mark.
  function bookmark() {
    if (atFoot || air || slide.running) return null;
    for (let i = 0; i < rows.count; i++) {
      const r = rows.itemAt(i);
      if (!r || !r.visible || r.noted) continue;
      const offset = column.y + r.y - view.contentY;
      if (offset + r.height > head && offset < view.rest) return { id: r.beat.id, date: r.beat.day, offset };
    }
    return null;
  }
  function restore(mark) {
    const i = t.beats.findIndex(b => b.id === mark.id);
    if (i < 0 || i >= t.met) return false;
    opening = false; cursor = ""; following = false; atFoot = false;
    layOlder(i, 1e6);
    const r = rowOf(i);
    if (!r || !r.visible) return false;
    view.snap(Math.min(view.last, column.y + r.y - mark.offset));
    return true;
  }
  signal leavingChat()
  function arriveLive(change) {
    if (!atFoot && !air) leavingChat();
    if (past) { leavePast(); return; }
    move(() => {
      if (held) { held.deselect(); held = null; }
      // From lines far above, the page runs down to her, so that she comes up from where she is (Jon, 2026-12-30). With her
      // picture up already there is nothing to come.
      const runs = !atFoot && !raised;
      if (runs) view.runs = view.snapping = true;
      keep = null; filter = ""; choosing = false; raised = false; cursor = ""; opening = false;
      if (!atFoot) { column.forceLayout(); if (!runs && view.contentY < view.last) view.go(view.last); atFoot = true; }
      take(change(t));
      view.snap(view.end);
      view.runs = false;
    });
  }
  function reachLive() { arriveLive(s => band ? Talk.close(s) : s); }
  function toNow() { arriveLive(s => Talk.now(s)); }
  /** The deck's last key: the tape runs on to June live, or there, to what waits. */
  function newest() { if (air && atFoot) { wind(1); air.skip(); return; } if (!past && (!atFoot || waiting > 0)) wind(1); if (atFoot) more(); else toNow(); }
  readonly property bool atEnd: atFoot || past && view.contentY > view.last - 90
  /** The end of the list, for a day that has no June live after it. */
  function toLast() { move(() => { cursor = ""; atFoot = false; opening = past; column.forceLayout(); view.go(view.last); }); }
  function more() { take(Talk.more(t)); }
  function send(beat) { arriveLive(s => Talk.send(s, beat)); }
  function arrive(unit) { working = ""; take(Talk.arrive(t, unit, away)); }
  // The one selection there is: taking up another lets go of the last.
  property var heldBeat: null
  function choose(edit, beat) {
    if (edit.selectedText !== "") heldBeat = beat ?? null;
    if (edit.selectedText !== "") { if (held && held !== edit) { const was = held; held = edit; was.deselect(); } else held = edit; }
    else if (held === edit) held = null;
    copyBar.follow();
  }

  // ---- Marked to be answered (flags.mjs) ----
  // By line: { id: true }.
  property var flagged: ({})
  signal flag(var beat)
  signal quote(var beat, string text)
  /** Mark the line the tape stands at, or take its mark off. */
  function flagSpot() { const b = t.beats[spot]; if (!atFoot && b && Flags.canFlag(b)) flag(b); }
  /** To a quoted line, where the list has it. */
  function toQuoted(re) { const i = Flags.whence(t.beats, re); if (i >= 0) landOn(i); }

  // ---- The place in the scroll ----
  property var keep: null
  function sort(change) { move(() => resort(change)); }
  function resort(change) {
    if (!sorting && keep === null) keep = view.contentY;
    change();
    if (sorting) { layOlder(0, 1e6); column.forceLayout(); view.go(view.last); return; }
    if (keep === null) return;
    const y = keep;
    keep = null;
    column.forceLayout();
    view.go(Math.min(view.last, y));
  }
  function setFilter(kind) { if (atFoot) toLast(); cursor = ""; sort(() => { filter = filter === kind ? "" : kind; }); }
  function landOn(i) { move(() => land(i)); visited(i, false); }
  function land(i) {
    keep = null; filter = ""; choosing = false; opening = false;
    atFoot = false;
    column.forceLayout();
    layOlder(i, 1e6);
    const r = rowOf(i);
    if (!r) return;
    // At the top, where the tape finds it.
    view.go(Math.min(view.last, column.y + r.y - head));
    cursor = t.beats[i].id;
    lit = i; dim.restart();
  }
  property int lit: -1
  Timer { id: dim; interval: 2600; onTriggered: talk.lit = -1 }
  // The words being said stay in sight over the sheet. Nothing moves when they already are, or once the reader has scrolled.
  function reveal() {
    if (!band || !line || !following) return;
    column.forceLayout();
    const i = t.play.list[t.play.k];
    layOlder(i, 1e6);
    const r = rowOf(i);
    if (!r || !r.visible) return;
    const top = column.y + r.y - view.contentY, foot = top + r.height, over = head + 6;
    const by = top < over ? top - over - 20 : foot > view.rest - 4 ? Math.min(foot - view.rest + 12, top - over) : 0;
    if (by !== 0) view.glide(Math.min(view.last, view.contentY + by));
  }
  /** To the exchange before (-1) or after (1) the one the reader is on. */
  function stepExchange(by) { if (air || holding) seekBy(by); else { if (atFoot) { if (by > 0) return; leave(); } step(by); } }
  function scrollBy(by) {
    if (atFoot) { if (by < 0) leave(); else if (!air && channels.length) channel("radio"); return; }
    if (by > 0 && view.contentY >= view.last - 1) { reachLive(); return; }
    cursor = ""; following = false; opening = false;
    view.stop(); view.contentY = Math.max(0, Math.min(view.last, view.contentY + by));
  }
  function toTop() { if (air) { seekBy("day"); return; } move(() => { atFoot = false; raised = false; opening = false; cursor = ""; layOlder(0, 1e6); view.go(0); }); }

  Item {
    id: body
    anchors.fill: parent
    clip: true

    ListModel { id: feed }
    // The radio has no scrollable log. A stroke from either stage moves one lens.
    // Reject presses that start on a floating sheet or overlay before the handler can take a passive grab.
    Item {
      id: stageDrag
      objectName: "stageDrag"
      anchors.fill: view
      containmentMask: QtObject {
        function contains(point: point) : bool {
          return point.x >= 0 && point.y >= 0 && point.x < stageDrag.width && point.y < stageDrag.height && !talk.under(stageDrag, point.x, point.y);
        }
      }
      DragHandler {
        id: stagePull
        enabled: talk.atFoot && !talk.choosing && talk.channels.length > 0 && !view.snapping
        target: null
        xAxis.enabled: false
        property real distance: 0
        onActiveChanged: if (active) distance = 0
        onActiveTranslationChanged: if (active) distance = activeTranslation.y
        onGrabChanged: (transition, point) => {
          if (transition !== PointerDevice.UngrabExclusive && transition !== PointerDevice.CancelGrabExclusive) return;
          const by = distance;
          distance = 0;
          if (transition !== PointerDevice.UngrabExclusive || point.state !== EventPoint.Released || !enabled) return;
          if (by <= -view.resistance) talk.leave();
          else if (!talk.air && by >= view.resistance) talk.channel("radio");
        }
      }
    }
    Flickable {
      id: view
      objectName: "stageView"
      width: body.width
      // Down to the sheet's round corners, which it shows through.
      height: body.height - Math.max(0, sheet.up - sheet.radius)
      contentHeight: Math.ceil(foot.y + foot.height)
      boundsBehavior: Flickable.StopAtBounds
      clip: true
      interactive: !snapping && !talk.floats
      // Under the open list nothing takes a click: a TapHandler still hears one that the list's own area took.
      enabled: !talk.choosing
      // How much of the list shows once the sheet is where it is going. Its last line rests on the sheet at `last`, and at
      // `end` June has the whole page. Nothing rests between the two.
      readonly property real rest: body.height - sheet.goal
      readonly property real last: Math.max(0, foot.y - rest)
      readonly property real end: foot.y + foot.height - body.height
      readonly property real give: 24
      // The page holds on only where going over changes what is on show. In a tall window what was last said stands above
      // June already, and there it scrolls straight through (Jon, 2026-12-30).
      readonly property bool holds: body.height - foot.height < talk.head + 40
      // Held, a wheel must turn two notches, each soon after the last. Fingers must pull the page itself, before the coast.
      readonly property real resistance: give * 5
      property bool fingers: false
      // They have left the trackpad, so that gesture is over at once. A wheel does not say.
      property bool lifted: false
      property real angle: 0
      property bool fromLast: false
      // Both edges follow only part of the pull. Slack is the difference, released as the page snaps over.
      property real slack: 0
      function stretch(pulled) { const far = give * 6.5; return far * (1 - 1 / (pulled * 0.6 / far + 1)); }
      NumberAnimation { id: catches; target: view; property: "slack"; to: 0; duration: 240; easing.type: Easing.OutCubic }
      property bool ours: false
      function stop() { landing.rests = false; slide.stop(); cancelFlick(); }
      function go(y) { stop(); ours = true; contentY = Math.max(0, y); placed = contentY; ours = false; }
      // Rows made above what is in sight push it down; this follows them, and leaves a hand on the page alone.
      function shift(by) { ours = true; contentY += by; placed = contentY; ours = false; }
      function glide(y) { const to = Math.max(0, y); if (talk.motion === "still") { go(to); return; } stop(); slide.way(contentY, to); }
      // Over to June or the list. What is left of the gesture that did it goes no further: the next one scrolls.
      property bool snapping: false
      // Only springing back to where it rested, which a new turn of the wheel takes over from.
      property bool springs: false
      // About to run down to June live from where it is: nothing puts it there first.
      property bool runs: false
      // The list looks in place well before its slide is over. Once the gesture that brought it is done, the page is at its newest
      // line for the next one, and only what is left of the slide is still drawn: AWAY, which runs out under a hand as well.
      property real away: 0
      function lands() {
        if (!snapping || !slide.running || !slide.last) return;
        const left = contentY - last;
        hand.stop(); ease.stop(); catches.stop();
        landing.from = slide.from - last; landing.t = slide.t; landing.kept = slack; landing.since = 0;
        go(last);
        away = slack - left; slack = 0; snapping = false;
        landing.rests = true; landing.start();
      }
      FrameAnimation {
        id: landing
        property real from: 0
        property real t: 0
        // What was left of the pull.
        property real kept: 0
        property real since: 0
        // Nobody has moved the page since. Rows are still being made and measured, and it stays with the end of them.
        property bool rests: false
        onTriggered: {
          const dt = Math.min(frameTime, 0.025);
          t = Math.min(1, t + dt / slide.takes); since = Math.min(1, since + dt / 0.16);
          view.away = kept * Math.pow(1 - since, 3) - from * (1 - slide.eased(t));
          if (t >= 1 && since >= 1) stop();
        }
      }
      function snap(y, bounce = false, back = false) {
        snapping = true; springs = back;
        if (away !== 0) { const y = contentY - away; landing.stop(); away = 0; go(y); }
        momentum.coast.stop();
        hand.interval = lifted ? 30 : 200;
        if (bounce) {
          go(last + give);
          slack = give - stretch(give);
        }
        if (talk.motion === "still") { catches.stop(); slack = 0; }
        else if (slack !== 0) catches.restart();
        if (Math.abs(contentY - y) < 1 || !talk.opened) go(y); else glide(y);
        ease.restart();
      }
      Timer {
        id: ease
        interval: 40; repeat: true
        onTriggered: {
          if (slide.running || hand.running) return;
          stop();
          view.snapping = false;
          view.follow();
        }
      }
      WheelHandler {
        property real lensDelta: 0
        property bool startedOnStage: false
        // Let the stroke finish before replacing the page. Its tail must not carry on into Chat.
        property Timer turn: Timer {
          interval: 160
          onTriggered: if (talk.atFoot && !talk.choosing && talk.channels.length) talk.channel(talk.air ? "june" : "radio")
        }
        target: null
        blocking: false
        acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
        onWheel: event => {
          if (view.springs && view.snapping && !hand.running) { ease.stop(); view.stop(); view.snapping = false; }
          // Wayland supplies a pixel delta even for a discrete wheel notch.
          view.fingers = event.phase !== Qt.NoScrollPhase || (event.pixelDelta.y !== 0 && event.angleDelta.y === 0);
          const by = event.angleDelta.y;
          if (!hand.running || view.fingers || by * view.angle < 0) view.angle = 0;
          // What is left of a turn that went over, or bounced, counts for nothing.
          if (view.snapping) view.angle = 0; else if (!view.fingers) view.angle += by;
          const dy = view.fingers ? event.pixelDelta.y : by;
          if (!hand.running || event.phase === Qt.ScrollBegin) startedOnStage = talk.atFoot && !view.snapping && !slide.running;
          if (turn.running) { turn.restart(); hand.restart(); return; }
          if (!hand.running || lensDelta * dy < 0 || event.phase === Qt.ScrollBegin) lensDelta = 0;
          hand.restart();
          if (startedOnStage && talk.atFoot && talk.channels.length && !view.snapping && !slide.running &&
              (talk.air ? dy > 0 : dy < 0) && event.phase !== Qt.ScrollMomentum) {
            lensDelta += dy;
            hand.interval = view.fingers ? 200 : 450;
            if (Math.abs(lensDelta) >= (view.fingers ? view.resistance : 240)) turn.start();
            return;
          }
          // A first notch waits for its second before the page springs back.
          view.lifted = event.phase === Qt.ScrollEnd;
          hand.interval = view.lifted && view.snapping ? 30 : view.holds && !view.fingers && !view.snapping && (talk.atFoot ? by > 0 : view.fromLast && by < 0) ? 450 : 200;
        }
      }
      // The page keeps to its resting places as the talk grows or the sheet moves; a reader within the list stays where they are.
      // Lines made or grown above Just June, carry her place with them: she stays put, and a slide to her goes on.
      property real ended: 0
      onEndChanged: {
        const by = end - ended;
        ended = end;
        if (!talk.atFoot || handled) follow();
        else if (slide.running) { slide.from += by; slide.to += by; shift(by); }
        else if (!runs) go(end);
      }
      readonly property bool lies: landing.running && landing.rests
      onLastChanged: if (lies) { go(last); landing.rests = true; } else follow()
      function home() {
        if (handled || snapping || slide.running) return;
        if (talk.atFoot) snap(end, false, true); else if (contentY > last) snap(last, false, true);
      }
      function follow() {
        // On its way over to June or the list, it is not placed there: it glides.
        if (handled || snapping || slide.running) return;
        if (talk.atFoot) { if (end - contentY > 1 && end - contentY < give * 7 + 1) Qt.callLater(home); else if (contentY !== end) go(end); }
        else if (contentY > last + 1) Qt.callLater(home);
        else if (talk.opening || contentY > last) go(last);
      }
      // A hand is on the page, or its glide has not run out: then the page places nothing itself.
      readonly property bool handled: !snapping && (moving || momentum.coast.running || hand.running || sweep.pressed)
      onHandledChanged: {
        if (handled) { landing.rests = false; fromLast = contentY >= last - 4; }
        else follow();
      }
      Timer { id: hand; interval: 200 }
      // Disabling a Flickable mid-drag loses its release. Snap once the pointer lifts.
      onDraggingChanged: {
        if (dragging) { fingers = true; angle = 0; }
        else if (handled && !talk.going) cross(talk.atFoot ? end - contentY : contentY - last, true);
      }
      // The view settles onto a whole pixel by itself when the talk grows, which is not a hand on it.
      property real placed: 0
      onContentYChanged: {
        Qt.callLater(look);
        const d = Math.max(0, talk.atFoot ? end - contentY : contentY - last);
        const shown = !talk.atFoot && !fromLast ? Math.min(give, d) : d;
        if (!catches.running && !snapping) slack = holds && handled && !slide.running ? (talk.atFoot ? -1 : 1) * (d - stretch(shown)) : 0;
        // Nor is the page shifting as the bars around it change with June live or the list.
        if (ours || talk.going || slide.running || !handled || Math.abs(contentY - placed) <= 1) return;
        placed = -1e9;
        talk.opening = false;
        if (!talk.atFoot) {
          talk.cursor = ""; talk.following = false;
          if (contentY < last - 4) fromLast = false;
        }
        if (!dragging) cross(d);
      }
      // A phased wheel starts Glide on ScrollEnd just before Qt releases the drag. Count the pull up to release only.
      function cross(d, released = false) {
        if (d <= give) return;
        // Even a long throw through chat ends on the newest line, and one through a replay in any window. Only a fresh pull there goes live.
        if (!talk.atFoot && !fromLast && (holds || talk.band)) { snap(last, true); return; }
        if (!holds) { if (talk.atFoot) talk.leave(); else talk.reachLive(); return; }
        if (!released && (momentum.coast.running || (fingers && flicking))) {
          snap(talk.atFoot ? end : last);
          return;
        }
        if (fingers) {
          if (d < resistance) return;
        } else if ((talk.atFoot ? angle : -angle) < 240) return;
        if (talk.atFoot) talk.leave(); else talk.reachLive();
      }
      onMovementStarted: if (!snapping) slide.stop()
      // A drag let go with some speed has the page gone over before Qt throws it. That throw is spent.
      onFlickingChanged: if (flicking && snapping) cancelFlick()
      // Leaving, she gets under way gently, for the page around her changes as she goes (Jon, 2026-12-29), flies out a
      // little too far, and the list settles. A frame that takes long holds a slide up rather than skipping some of it.
      FrameAnimation {
        id: slide
        property real from: 0
        property real to: 0
        property real t: 0
        property bool leaving: false
        // Bound for the list's end, wherever that is by the time it is there: rows are still being made and measured.
        property bool last: false
        // Seconds it has gathered speed for, on a way of many pages to June live. The middle of that is skipped at full speed.
        property real run: -1
        function way(a, b) { from = a; to = b; t = 0; run = talk.atFoot && b - a > view.height * 3 ? 0 : -1; last = !talk.atFoot && Math.abs(b - view.last) < 1; leaving = !talk.atFoot && a > view.last + view.give && b <= view.last + 1; start(); }
        readonly property real takes: talk.atFoot ? 0.32 : leaving ? 0.56 : 0.4
        function eased(k) {
          if (talk.atFoot) return 1 - Math.pow(1 - k, 3);
          const u = (leaving ? Math.pow(k, 1.7) : k) - 1;
          return u * u * (1.7 * u + 0.7) + 1;
        }
        onTriggered: {
          if (run >= 0) {
            const dt = Math.min(frameTime, 0.025);
            run += dt;
            view.contentY += view.height * 17 * dt * Math.min(1, run / 0.11);
            if (run >= 0.11) { run = -1; from = to - view.height * 1.9; view.contentY = from; }
            return;
          }
          t = Math.min(1, t + Math.min(frameTime, 0.025) / takes);
          if (last) to = view.last;
          view.contentY = from + (to - from) * eased(t);
          if (t >= 1) stop();
          else if (last && view.snapping && !hand.running && !view.dragging) view.lands();
        }
      }
      // The bar at the side takes the list there, and never on into June's place.
      function scrub(y) { stop(); momentum.coast.stop(); hand.restart(); contentY = Math.max(0, Math.min(last, y)); }
      Glide { id: momentum; view: view; enabled: !view.snapping }
      onRestChanged: Qt.callLater(look)
      // The topmost line in sight, by id: the first with half of it showing, or half the page of it. Looked for once per move: bound to the rows, it would run again for each one that shifts.
      property string topmost: ""
      function look() {
        const y = contentY + talk.head - column.y, room = rest - talk.head;
        for (let i = 0; i < rows.count; i++) { const r = rows.itemAt(i); if (r && r.visible && !r.noted && Math.min(r.y + r.height, y + room) - Math.max(r.y, y) >= Math.min(r.height, room) / 2) { topmost = talk.t.beats[talk.first + i]?.id ?? ""; return; } }
        topmost = "";
      }
      // As the page grows, with a bar under it gone, the view holds itself to the height the talk had a moment before, and
      // June would stand that much too low, her subtitles on the keys.
      onContentHeightChanged: { Qt.callLater(look); if (talk.atFoot && !handled && !snapping && !slide.running && contentY !== end) go(end); }
      Column {
        id: column
        x: talk.gutter
        transform: Translate { y: view.slack + view.away }
        // A talk too short to fill the page stands at its foot.
        y: talk.air ? 0 : Math.max(talk.head, body.height - sheet.folded - height)
        width: view.width - talk.gutter * 2
        Repeater {
          id: rows
          model: talk.air ? null : feed
          delegate: StageRow {
            width: column.width
            host: talk
            line: talk.lines[at] ?? '{"id":"","who":"note","text":"","time":"0:00"}'
            planned: talk.plans[at] ?? '{"show":false,"day":"","plays":null,"missed":false}'
            saying: talk.t.play !== null && talk.t.play.on !== "done" && talk.t.play.aloud && talk.t.play.list[talk.t.play.k] === at
            heard: plan.opens && talk.t.play !== null && talk.t.play.aloud && talk.t.play.on !== "done" && plan.plays !== null && plan.plays.includes(talk.t.play.list[0])
            paused: (heard || saying) && talk.t.play.on === "paused"
            lit: talk.lit === at
            marked: !talk.atFoot && talk.spot === at
            flagged: talk.flagged[beat.id] === true
          }
        }
        Text {
          visible: talk.sorting && !talk.plan.some(p => p.show)
          width: parent.width; topPadding: 30
          horizontalAlignment: Text.AlignHCenter; wrapMode: Text.Wrap
          text: "Nothing here yet."
          font.family: Theme.caption; font.pixelSize: 16; color: Theme.muted
        }
      }
      // June's place, live: the whole page, at the foot of the scroll.
      // Her picture is never much taller than it is wide, or the room in it would be all ceiling: in a tall window what was
      // last said stands above her.
      Item { id: foot; y: column.y + column.height; width: view.width; height: talk.air ? body.height : Math.min(body.height, Math.round(body.width * 1.6)); transform: Translate { y: view.slack + view.away } }
    }

    // A press is a new gesture whatever still moves. Seen here first, before the view would turn it down.
    Item {
      id: landPress
      anchors.fill: view
      enabled: view.snapping && !talk.atFoot
      containmentMask: QtObject {
        function contains(point: point) : bool {
          return point.x >= 0 && point.y >= 0 && point.x < landPress.width && point.y < landPress.height && !talk.under(landPress, point.x, point.y);
        }
      }
      PointHandler { onActiveChanged: if (active) view.lands() }
    }
    ScrubBar {
      id: sweep
      readonly property real reach: Math.max(1, view.last + view.rest)
      visible: !talk.atFoot
      orientation: Qt.Vertical
      anchors { right: parent.right; top: parent.top }
      height: view.height
      size: Math.min(1, view.rest / reach)
      Binding { target: sweep; property: "position"; value: view.contentY / sweep.reach; when: !sweep.pressed; restoreMode: Binding.RestoreNone }
      onPositionChanged: if (pressed) view.scrub(position * reach)
    }

    // ---- The sheet: the media controls, and June over the list while she replays something ----
    Rectangle {
      id: sheet
      readonly property real folded: keys.implicitHeight
      // Most of the page, leaving the line being said in sight over it.
      readonly property real full: Math.max(folded + 120, Math.min(body.height - talk.head - 84, Math.round(body.height * 0.76), Math.round(body.width * 1.6)))
      // It stays where a hand leaves it, `size` once one has, up to `most`: it never goes over to June live by itself (Jon, 2026-12-30).
      readonly property real least: Math.min(full, folded + 110)
      readonly property real most: Math.max(least, body.height - talk.head - 48)
      property real size: 0
      readonly property real held: size === 0 ? full : Math.max(least, Math.min(most, size))
      // What she is laid out for: her words keep over the keys at any height, under a hand as well.
      readonly property real stands: talk.raised && pulled !== 0 ? Math.max(least, Math.min(most, held - pulled)) : held
      readonly property real goal: talk.atFoot ? 0 : talk.raised && talk.band ? held : folded
      // How far it is up, and how far a hand has it down from where it was.
      property real pulled: 0
      property real up: talk.atFoot ? 0 : Math.max(folded, Math.min(body.height, Math.max(most, goal), goal - pulled))
      Behavior on up { enabled: !pull.active && talk.opened && talk.motion !== "still"; NumberAnimation { duration: 240; easing.type: Easing.OutCubic } }
      visible: up > 0
      y: body.height - up
      width: body.width; height: Math.max(stands, up) + radius
      // Folded, the keys stand on the page itself, with nothing drawn round them. The corners are the raised picture's.
      radius: 14 * Math.max(0, Math.min(1, (up - folded) / 60))
      color: Theme.paper
      clip: true
      // Reject covered presses before the handler can take a passive grab through floating sheets or overlays.
      Item {
        id: sheetDrag
        objectName: "sheetDrag"
        anchors.fill: parent
        containmentMask: QtObject {
          function contains(point: point) : bool {
            return point.x >= 0 && point.y >= 0 && point.x < sheetDrag.width && point.y < sheetDrag.height && !talk.under(sheetDrag, point.x, point.y);
          }
        }
        DragHandler {
          id: pull
          target: null
          enabled: talk.air === null
          xAxis.enabled: false
          // Qt keeps the speed of the last move, even of a hand that has rested since. Only one still moving throws.
          property real moved: 0
          onTranslationChanged: {
            if (!active) return;
            moved = Date.now();
            sheet.pulled = translation.y;
            if (sheet.pulled < 0 && !talk.holding) { talk.begin(talk.spot, "paused"); talk.raised = false; }
          }
          // It follows the hand, back down as well, until it is let go.
          onGrabChanged: (transition, point) => {
            if (transition !== PointerDevice.UngrabExclusive && transition !== PointerDevice.CancelGrabExclusive) return;
            const by = sheet.pulled, at = sheet.goal - by, speed = Date.now() - moved > 80 ? 0 : point.velocity.y;
            sheet.pulled = 0;
            if (transition !== PointerDevice.UngrabExclusive || point.state !== EventPoint.Released || !enabled) return;
            if (talk.raised) { if (at < sheet.folded + 60 || speed > 1400) talk.fold(); else if (by !== 0) sheet.size = Math.max(sheet.least, Math.min(sheet.most, at)); }
            // Thrown back down, it stays folded, however far up it was.
            else if (by < -40 && speed < 900) { if (at >= sheet.least) sheet.size = Math.min(sheet.most, at); talk.fold(); }
          }
        }
      }
      // What is done on the sheet stays on it, not on the lines behind.
      MouseArea { anchors.fill: parent; acceptedButtons: Qt.AllButtons; onWheel: wheel => wheel.accepted = true }
      Item { id: sheetPlace; x: 0; y: 0; width: parent.width; height: sheet.stands; transformOrigin: Item.Top; scale: Math.max(1, sheet.up / sheet.stands); opacity: Math.min(1, (sheet.up - sheet.folded) / 60) }
      Grabber { z: 2; visible: sheet.up > sheet.folded + 60; anchors.horizontalCenter: parent.horizontalCenter; y: -8; onClicked: talk.fold() }
    }
    StageKeys {
      id: keys
      z: 3
      visible: talk.handy
      width: body.width; height: implicitHeight
      anchors.bottom: parent.bottom
      tape: talk.atFoot ? "live" : tape.running ? tape.way < 0 ? "back" : "on" : talk.band && talk.t.play.on === "playing" ? "play" : "pause"
      blinks: june.visible && talk.motion !== "still" && !(talk.air?.s.paused ?? false)
      airs: talk.air !== null; mine: talk.air?.mine ?? true; turns: talk.channels.length > 0 && !talk.past
      again: talk.air !== null && talk.air.mine && Radio.replaying(talk.air.s)
      tells: talk.air?.tells ?? false; asked: talk.air?.asked ?? false
      playing: talk.air ? talk.air.mine && !talk.air.s.paused : (talk.holding || talk.talking) && talk.t.play.on === "playing"
      talking: talk.talking
      choosing: talk.choosing
      open: talk.raised
      time: { const b = talk.t.beats[talk.spot]; return b ? (b.day === talk.today ? "" : Talk.dayName(b.day, talk.today).slice(0, 3) + " ") + Talk.clock(tape.running ? Talk.between(talk.wound, b, tape.roll) : b.time) : ""; }
      before: talk.air ? talk.air.s.heard.length > 0 : talk.atFoot || Talk.after(talk.t, talk.spot, -1) >= 0
      waiting: talk.waiting
      heard: talk.holding || talk.air !== null && talk.talking ? talk.heard : 0
      onDown: if (talk.sounds !== "off") clicks.item?.key()
      onChoose: talk.choosing = !talk.choosing
      onSwap: talk.turnTo({ id: talk.air !== null ? "june" : "radio", on: false })
      onPress: talk.press()
      onSeek: by => talk.seekBy(by)
      onStop: talk.air?.off()
      onNewest: talk.newest()
      onFold: talk.fold()
      onMore: talk.air?.more(true)
    }
  }

  // ---- June, wherever she is ----
  Stage {
    id: june
    parent: talk.band ? sheetPlace : foot
    enabled: !talk.choosing
    onSounded: (name, answer) => talk.effect(name, answer)
    anchors.fill: parent
    // Out of sight she stands still, whatever is said.
    visible: talk.staged && !talk.offAir
    foot: talk.handy ? keys.height : 10
    fresh: talk.band || talk.t.play !== null || Talk.fresh(beat, talk.moment)
    files: talk.air ? talk.cut !== null && talk.line !== null ? [talk.cut.file.media ? Object.assign({ url: talk.media + talk.cut.file.media }, talk.cut.file) : talk.cut.file] : [] : beat === null ? [] : Talk.brought(talk.t, Math.max(0, talk.t.beats.indexOf(beat)))
    pictures: talk.pictures
    slides: talk.slides; slide: talk.slide
    covering: talk.covering
    wantsMore: talk.air?.asked ?? false
    headlines: talk.air?.s.headlines ?? []; runs: talk.air !== null && !talk.air.s.paused
    bumper: talk.air?.s.bumper ?? null
    // Of the story in hand, or of the one announced.
    tone: talk.air === null ? null : talk.air.s.bumper ? Radio.TONES[talk.air.s.bumper.tone] : talk.air.line ? Radio.toneOf(talk.air.line.radio) : Radio.TONES.sun
    onOpen: item => { if (item.ticket) talk.link(item.ticket.task); else talk.preview(item); }
    onSkip: talk.skip()
    // Only some of them fit: the rest are with her words in the list.
    onRest: if (talk.atFoot) talk.leave(); else talk.raised = false
    voice: talk.voice
    mouths: talk.mouths
    poses: talk.poses
    moves: talk.moves; acts: talk.acts; sheets: talk.sheets; nooks: talk.nooks
    marksArt: talk.marksArt
    scenery: talk.scenery
    clankers: talk.clankers
    hour: talk.hour
    moment: talk.then
    roams: !talk.past
    held: talk.frozen
    said: beat === null ? 0 : Talk.saidAt(beat)
    sun: talk.sun
    weather: talk.weather
    // While a clanker reports, from before its first word, she thinks to herself.
    working: !talk.air && talk.line !== null && talk.line.who === "clanker" && talk.t.play.where === "live" ? "" : talk.working
    motion: talk.motion
    // A replay has the room to itself: nobody working now was there then.
    floorCrew: talk.band ? [] : talk.floorCrew
    subtitle: talk.late ? { who: talk.line.who, harness: talk.line.harness ?? "", words: "…", lit: 0 } : talk.band && talk.cold && talk.opener ? { who: talk.line.who, harness: talk.line.harness ?? "", words: talk.opener.words, lit: 0 } : talk.telling && talk.t.play !== null && talk.t.play.on !== "done" && talk.up.at >= 0 ? { who: talk.line.who, harness: talk.line.harness ?? "", words: talk.ready[talk.up.at].words, lit: talk.up.lit } : null
    Component.onCompleted: { const now = Talk.shown(talk.t); perform(talk.t.beats[now.at], now.lead >= 0 ? talk.t.beats[now.lead] : null, false); }
    // The tape runs: the picture squiggles past.
    layer.enabled: tape.running && talk.motion !== "still"
    layer.effect: ShaderEffect { property real roll: tape.roll; property real way: tape.way; property size size: Qt.size(width, height); fragmentShader: "stage-tape.frag.qsb" }
  }
  StageTape { id: tape; parent: june.parent; anchors.fill: parent; z: 1 }
  StagePause { parent: june.parent; anchors.fill: parent; stage: june; on: talk.frozen; winds: tape.running; moves: talk.motion !== "still"; clear: talk.air === null ? june.place.slot.y : 0 }
  // In one item, which keeps the static over the card.
  Item {
    parent: june.parent
    anchors.fill: parent
    Loader { anchors.fill: parent; active: talk.offAir; sourceComponent: StageNoSignal {} }
    StageStatic { id: tuning; anchors.fill: parent; moves: talk.motion !== "still"; there: june.announced || talk.air !== null && (talk.air.s.phase === "saying" || talk.air.s.phase === "paused") }
  }

  // ---- The radio's picture in a window of its own, and back ----
  Row {
    id: corner
    objectName: "radioCorner"
    visible: talk.air !== null && talk.air.mine && talk.atFoot && talk.handy && !talk.choosing
    z: 4
    spacing: 6
    x: body.width - width - 10
    // On the picture, which in a tall window begins far down the page.
    y: Math.max(0, foot.y - view.contentY) + june.head + 10
    component Corner: Rectangle {
      id: key
      property string glyph: ""
      property string label: ""
      signal pressed()
      property var hintPress: () => key.pressed()
      width: 36; height: 32; radius: 5
      color: cornerOver.hovered ? "#d9393342" : "#a01b1820"
      StageGlyph { anchors.centerIn: parent; span: 19; kind: key.glyph; ink: "#fffdf6" }
      HoverHandler { id: cornerOver; cursorShape: Qt.PointingHandCursor }
      TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: key.pressed() }
      Accessible.role: Accessible.Button
      Accessible.name: label
      Accessible.onPressAction: pressed()
    }
    Corner { glyph: talk.floats ? "dock" : "float"; label: talk.floats ? "Back to June's window" : "Picture in a window of its own"; onPressed: if (talk.floats) talk.docked(); else talk.popped() }
    Corner { visible: talk.floats; glyph: "shut"; label: "Put the picture away; the radio goes on"; onPressed: talk.shut() }
  }

  // ---- Back to now ----
  Item {
    id: nowButton
    readonly property bool news: talk.waiting > 0
    // With the sheet up, its last key does this.
    visible: !talk.choosing && !talk.atFoot && !talk.raised
    // Of June's own chat, which the radio leaves alone.
    width: 112; height: 40
    x: body.width - width - talk.gutter - 8
    y: body.height - sheet.up - height - 10
    z: 5
    Accessible.role: Accessible.Button
    Accessible.name: news ? talk.waiting + " new from June. Go to the first" : "Back to now"
    Accessible.onPressAction: talk.toNow()
    Rectangle { anchors.fill: parent; radius: height / 2; color: nowButton.news ? Theme.accent : Theme.surface; border.color: Theme.neon ? Theme.edge : Theme.ink; border.width: 2 }
    Item {
      id: faceDisc
      x: 3; y: 3; width: 34; height: 34
      readonly property var spec: talk.poses["gentle-reassuring-smile-front"] ?? talk.poses[Stage.LISTENING]
      readonly property real across: width * 1.02 / spec.face[2]
      Item {
        id: faceArt
        anchors.fill: parent
        visible: false; layer.enabled: true
        clip: true
        Rectangle { anchors.fill: parent; color: Theme.tints[1] }
        Image {
          width: faceDisc.across; height: width * faceDisc.spec.size[1] / faceDisc.spec.size[0]
          x: faceDisc.width / 2 - (faceDisc.spec.face[0] + faceDisc.spec.face[2] / 2) * width
          y: 2 - faceDisc.spec.face[1] * height
          source: faceDisc.spec.url; sourceSize.width: Math.ceil(width * 2); mipmap: true; asynchronous: true
        }
      }
      Rectangle { id: disc; anchors.fill: parent; radius: width / 2; visible: false; layer.enabled: true }
      MultiEffect { anchors.fill: parent; source: faceArt; maskEnabled: true; maskSource: disc; maskThresholdMin: 0.5; maskSpreadAtMin: 1 }
    }
    Text { x: 40; width: parent.width - 46; height: parent.height; horizontalAlignment: Text.AlignHCenter; verticalAlignment: Text.AlignVCenter; text: nowButton.news ? talk.waiting + " new" : "Now"; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 15; color: nowButton.news ? "#ffffff" : Theme.surfaceInk }
    Rectangle {
      visible: nowButton.news
      x: 24; y: -9; width: 22; height: 22; radius: 11
      color: "#ffd84a"; border.color: "#1b1a1f"; border.width: 2
      Text { anchors.centerIn: parent; text: "!"; font.family: Theme.display; font.pixelSize: 14; color: "#1b1a1f" }
    }
    // It jumps once for each thing that joins the wait.
    SequentialAnimation {
      id: jump
      NumberAnimation { target: nowButton; property: "scale"; to: 1.14; duration: 90; easing.type: Easing.OutCubic }
      NumberAnimation { target: nowButton; property: "scale"; to: 1; duration: 220; easing.type: Easing.OutBack }
    }
    property int was: 0
    Connections { target: talk; function onWaitingChanged() { if (talk.waiting > nowButton.was && talk.motion !== "still") jump.restart(); nowButton.was = talk.waiting; } }
    HoverHandler { cursorShape: Qt.PointingHandCursor }
    TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: talk.toNow() }
  }

  // ---- The day's messages, from the counter ----
  MouseArea { visible: talk.choosing; anchors.fill: parent; z: 6; onClicked: talk.choosing = false; onWheel: wheel => wheel.accepted = true }
  Rectangle {
    id: chooser
    visible: talk.choosing
    z: 6
    width: Math.min(440, body.width - 16); height: Math.min(dials.height + chooserDay.height + dayList.contentHeight + 14, Math.round(body.height * 0.72))
    x: 8; y: body.height - keys.height - height
    radius: 8
    color: Theme.surface; border.color: Theme.neon ? Theme.edge : Theme.ink; border.width: 2
    MouseArea { anchors.fill: parent }
    // What else is on: June herself, or the radio.
    Column {
      id: dials
      x: 6; y: talk.channels.length > 0 ? 6 : 0; width: parent.width - 12
      Repeater {
        model: talk.choosing ? talk.channels : []
        delegate: Rectangle {
          id: dial
          required property var modelData
          width: dials.width; height: 46; radius: 6
          color: modelData.on ? Theme.chipFill : dialOver.hovered ? Qt.alpha(Theme.surfaceInk, 0.07) : "transparent"
          StageGlyph { x: 10; anchors.verticalCenter: parent.verticalCenter; span: 15; kind: dial.modelData.id === "off" ? "stop" : "live"; ink: dial.modelData.lit ? "#ff2d2d" : Theme.surfaceMuted }
          Text { x: 36; y: 5; width: parent.width - x - 8; elide: Text.ElideRight; textFormat: Text.PlainText; text: dial.modelData.name; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 15; color: Theme.surfaceInk }
          Text { x: 36; y: 24; width: parent.width - x - 8; elide: Text.ElideRight; textFormat: Text.PlainText; text: dial.modelData.note; font.family: Theme.caption; font.weight: Font.Medium; font.pixelSize: 12; color: Theme.surfaceMuted }
          function press() { talk.turnTo(modelData); }
          Accessible.role: Accessible.Button; Accessible.name: modelData.name + ", " + modelData.note
          Accessible.onPressAction: press()
          HoverHandler { id: dialOver; cursorShape: Qt.PointingHandCursor }
          TapHandler { onTapped: dial.press() }
          property var hintPress: () => dial.press()
        }
      }
    }
    Text { id: chooserDay; x: 14; y: dials.y + dials.height; height: 36; verticalAlignment: Text.AlignVCenter; text: talk.t.beats[talk.spot] ? Talk.dayName(talk.t.beats[talk.spot].day, talk.today) : ""; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 15; color: Theme.surfaceInk }
    ListView {
      id: dayList
      anchors { fill: parent; topMargin: chooserDay.y + chooserDay.height; bottomMargin: 8; leftMargin: 6; rightMargin: 6 }
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      model: talk.choosing ? talk.moments : []
      onCountChanged: if (count > 0) positionViewAtIndex(Math.max(0, talk.moments.findIndex(m => m.on)), ListView.Center)
      delegate: Rectangle {
        id: moment
        required property var modelData
        width: dayList.width; height: 38; radius: 6
        color: modelData.on ? Theme.chipFill : over.hovered ? Qt.alpha(Theme.surfaceInk, 0.07) : "transparent"
        Text { id: momentTime; x: 8; width: 48; height: parent.height; verticalAlignment: Text.AlignVCenter; text: moment.modelData.time; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 14; font.features: ({ tnum: 1 }); color: Theme.surfaceInk }
        Text { x: 62; width: parent.width - x - 8; height: parent.height; verticalAlignment: Text.AlignVCenter; elide: Text.ElideRight; textFormat: Text.PlainText; text: (moment.modelData.who ? moment.modelData.who + ": " : "") + (moment.modelData.text || (moment.modelData.files > 1 ? moment.modelData.files + " files" : "a file")); font.family: Theme.caption; font.pixelSize: 15; color: moment.modelData.who ? Theme.surfaceMuted : Theme.surfaceInk }
        Accessible.role: Accessible.Button; Accessible.name: moment.modelData.time + ", " + moment.modelData.text
        HoverHandler { id: over; cursorShape: Qt.PointingHandCursor }
        TapHandler { onTapped: talk.pick(moment.modelData.at) }
        property var hintPress: () => talk.pick(moment.modelData.at)
      }
    }
  }

  // ---- A selection's own bar ----
  Row {
    id: copyBar
    visible: talk.held !== null
    z: 7
    spacing: 4
    property bool done: false
    function follow() {
      done = false;
      if (!talk.held) return;
      const e = talk.held, r = e.positionToRectangle(e.selectionEnd), p = e.mapToItem(talk, r.x, r.y + r.height);
      x = Math.max(4, Math.min(talk.width - width - 4, p.x - width / 2));
      y = Math.max(4, Math.min(talk.height - height - 4, p.y + 8));
    }
    Connections { target: view; function onContentYChanged() { copyBar.follow(); } }
    PressTab { small: true; kind: "primary"; text: copyBar.done ? "Copied" : "Copy"; onClicked: { talk.held.copy(); copyBar.done = true; } Accessible.role: Accessible.Button; Accessible.name: text }
    PressTab { small: true; visible: talk.heldBeat !== null && Flags.canFlag(talk.heldBeat); text: "Answer"; onClicked: { talk.quote(talk.heldBeat, talk.held.selectedText); talk.held.deselect(); } Accessible.role: Accessible.Button; Accessible.name: "Answer the selected words" }
    PressTab { small: true; text: "Select all"; onClicked: talk.held.selectAll(); Accessible.role: Accessible.Button; Accessible.name: text }
  }

  /** Escape: the nearest thing open. */
  function out() {
    if (held) held.deselect();
    else if (choosing) choosing = false;
    else if (raised) fold();
    else if (band) closeBand();
    else if (filter !== "") setFilter(filter);
    else return false;
    return true;
  }
  // For the pilot's checks.
  function report() {
    const p = t.play;
    return Object.assign(june.report(), {
      count: t.beats.length, met: t.met, waiting: waiting, away: away, atFoot: atFoot, scene: t.scene.map(i => t.beats[i].id),
      play: p ? { list: p.list.map(i => t.beats[i].id), k: p.k, id: t.beats[p.list[p.k]].id, where: p.where, on: p.on, aloud: p.aloud } : null,
      voice: voice.beat, sounding: voice.playing, position: voice.position, lag: voice.lag, clips: voice.started, effect: effected, chimes: voice.chimes, heard: heard, late: late, news: t.play ? t.play.news === true : false,
      y: view.contentY, end: view.end, viewH: view.height, when: keys.time, filter: filter, shows: plan.filter(p => p.show).length,
      selected: held ? held.selectedText : "", lit: lit, working: working, band: band, raised: raised, up: sheet.up, last: view.last, spot: t.beats[spot]?.id ?? "", tape: tape.running ? tape.way : 0, cold: cold, stageH: june.height, pageH: body.height, now: nowButton.visible ? [nowButton.x, nowButton.y, nowButton.width, nowButton.height] : null, choosing: choosing, moments: moments.length, talking: talking, holding: holding, motion: motion, auto: auto, missed: Object.keys(t.missed).length,
    });
  }
  /** The media keys' places in the window. */
  function keyBoxes() { const out = {}; for (const [name, i] of Object.entries(keys.parts)) { const p = i.mapToItem(null, 0, 0); out[name] = [p.x, p.y, i.width, i.height].map(Math.round); } return out; }
  /** Where a row, or part of the page, stands in the page: for a real pointer to press. */
  function where(name) {
    const box = (i, x, y, w, h) => { const p = i.mapToItem(null, x, y); return [p.x, p.y, w, h].map(Math.round); };
    if (name === "subtitle") { const s = june.subtitleBox; return s.visible ? box(s, 0, 0, s.width, s.height) : null; }
    const i = t.beats.findIndex(b => b.id === name);
    const r = i < 0 ? null : rowOf(i);
    if (!r) return null;
    return r.visible ? { row: box(r, 0, 0, r.width, r.height), time: r.timeBox ? box(r.timeBox, 0, 0, r.timeBox.width, r.timeBox.height) : null, flag: r.flagBox ? box(r.flagBox, 0, 0, r.flagBox.width, r.flagBox.height) : null, words: r.wordsBox ? box(r.wordsBox, 0, 0, r.wordsBox.width, r.wordsBox.height) : null } : null;
  }
}
