// The living comic's conversation: everything said, in one scroll, with June's stage at its foot. stage-talk.mjs keeps the
// rules (what waits, what is said next, when the chime sounds); this file carries them out with one voice and one June.
// LivingComic.qml gives it June's own conversation, which it only reads (reread); StagePilot.qml an invented day it plays. She stands at the foot of the scroll in the present; a time pressed brings her into a band below it, to act
// out that exchange while the words above keep their place. A wide window has a side for her instead, always in sight.
import QtQuick
import QtQuick.Effects
import "stage.mjs" as Stage
import "stage-talk.mjs" as Talk

FocusScope {
  id: talk
  // { today, history }: everything said so far (stage-history.mjs beatsOf, or the pilot's invented lines).
  required property var day
  // Whether a time replays its exchange. Without clips there is no sound, and nothing to replay.
  property bool replays: clips !== "" || spoken
  // June's own voice on this computer (StageSpeech.qml), or null for clips or none; and whether it can be heard now.
  property var speaker: null
  readonly property bool spoken: speaker !== null && speaker.on
  property var clipMouths: ({})
  readonly property var mouths: spoken ? speaker.tracks : clipMouths
  property string clips: ""
  property string pictures: ""
  property real heardAfter: 0
  required property var poses
  property var marksArt: ({})
  property var scenery: ({ rooms: [], plates: [], props: [] })
  property var clankers: null
  property real hour: 10
  property var weather: null
  property string motion: "full"
  property bool auto: true
  property string today: day.today
  property string working: ""
  readonly property alias stage: june
  readonly property var lettering: ({ stress: "font-weight:800; background-color:" + Theme.highlight, code: "font-family:monospace; font-size:14px; color:" + Theme.cardInk + "; background-color:" + Theme.codeFill, codePad: true, link: "color:" + Theme.noteLine })
  signal link(string url)
  // A picture, file or piece of code to show larger: { kind, url, name } or { kind, name, text, lines }.
  signal preview(var item)
  signal copyText(string text)
  // The find field was put away: the keys go back to whoever had them.
  signal letGo()
  function hourOf(beat) { const [h, m] = beat.time.split(":"); return Number(h) + Number(m) / 60; }

  // ---- What is said ----
  property var t: Talk.open(day.history, auto)
  readonly property int waiting: t.waiting.length
  readonly property bool band: t.play !== null && t.play.where === "band"
  readonly property bool wide: width >= 860
  // Talk.open reads the initial setting. Taking it again before first is set fills the feed from row zero.
  property bool opened: false
  onAutoChanged: if (opened) take(Talk.setAuto(t, auto))

  // Where the reader is. `atFoot` follows their hand, never the talk growing or a picture loading under them.
  property bool atFoot: true
  property string filter: ""
  readonly property bool sorting: filter !== ""
  property var held: null
  readonly property bool selecting: held !== null
  // Something else is read over it, as what a search found.
  property bool covered: false
  readonly property bool away: covered || !atFoot || sorting || band || selecting || hoursOpen
  property bool hoursOpen: false
  property bool going: false
  // Back in the present by hand: the first thing missed is there to read, unspoken.
  onAwayChanged: arriveByHand()
  function arriveByHand() { if (!away && !going && (waiting > 0 || t.met < t.beats.length) && t.play === null) take(Talk.reach(t)); }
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
    const end = Date.now() + ms, was = column.height;
    while (first > to && Date.now() <= end) { feed.insert(0, { at: first - 1, coming: -1 }); first--; }
    column.forceLayout();
    if (!atFoot || (band && !wide)) view.shift(column.height - was);
  }
  // They wait while a hand is on the page, whose glide any placing of the page would end, unless it is near their edge.
  Timer { interval: 16; repeat: true; running: talk.first > 0 && talk.visible && (!view.handled || view.contentY < view.height); onTriggered: talk.layOlder(0, 8) }

  /**
   * June's conversation as her daemon has it now. With her voice, what is new is said in its turn or waits, unless it was
   * there before (`fresh` false). Without it nothing sounds, and a new line of hers is acted out.
   */
  function reread(beats, fresh) {
    const was = t, top = was.beats[first]?.id, to = Talk.moved(was, beats), stood = was.beats.indexOf(june.beat);
    t = spoken ? Talk.follow(was, beats, away, fresh) : Talk.reread(was, beats);
    if (t.ring) voice.chime();
    // Older lines may have come in front: the rows stay with the lines they show, and the rest are made behind them.
    const at = top === undefined ? -1 : beats.findIndex(b => b.id === top);
    if (at !== first) {
      if (at < 0) feed.clear();
      first = at < 0 ? Math.max(0, t.met - 40) : at;
      for (let i = 0; i < feed.count; i++) feed.setProperty(i, "at", first + i);
      keep = null;
    }
    layRows();
    const now = Talk.shown(t), b = t.beats[now.at], lead = now.lead >= 0 ? t.beats[now.lead] : null;
    if (t.play && (!was.play || to(was.play.list[was.play.k]) !== t.play.list[t.play.k] || was.play.aloud !== t.play.aloud)) startLine(0);
    else {
      if (!t.play) hushLine();
      if (stood >= 0 && to(stood) === now.at) june.reread(b, lead); else june.perform(b, lead, false);
    }
  }

  /** Take up a state and carry out what changed: rows, chime, voice, June. */
  function take(next) {
    const p = next.play, q = t.play, was = t;
    const same = p !== null && q !== null && p.list === q.list && p.k === q.k && p.where === q.where && p.aloud === q.aloud && q.on !== "done";
    const moved = (p !== null && p.where === "band") !== band;
    t = next;
    layRows();
    if (next.ring) voice.chime();
    if (p === null) {
      hushLine();
      const now = Talk.shown(next);
      const b = next.beats[now.at];
      if (june.beat !== b) june.perform(b, now.lead >= 0 ? next.beats[now.lead] : null, was.scene !== next.scene);
      else june.hush();
    } else if (p.on === "done") june.hush();
    else if (p.on === "paused") { voice.pause(); leadIn.stop(); june.hush(); }
    else if (same && q.on === "paused") { if (voice.beat !== "") voice.resume(); else if (!telling) leadIn.restart(); else if (aloud) startLine(0); }
    else if (!same) startLine(q !== null && p.where === "live" && p.k === 0 && q.where === "live" ? 380 : 0);
    if (moved) Qt.callLater(() => talk.settle());
  }
  function hushLine() { leadIn.stop(); telling = false; voice.stop(); }
  readonly property var line: t.play ? t.beats[t.play.list[t.play.k]] : null
  // The line as subtitles, up once she or whoever says it has begun (`telling`). One still being written keeps its last
  // piece back until that is whole. A line may be `said` in other words than it is written in: what stands for code, say.
  readonly property bool aloud: t.play !== null && t.play.aloud && line !== null && voice.has(line.id)
  readonly property var subtitles: line ? aloud && spoken ? Talk.spoken(mouths[line.id]?.parts ?? [], june.place.most) : Talk.subtitles(aloud ? line.said ?? line.text : line.text, aloud ? mouths[line.id] : null, june.place.most) : []
  readonly property var ready: line && line.writing ? subtitles.slice(0, -1) : subtitles
  property var up: ({ at: -1, lit: -1 })
  onReadyChanged: up = Talk.subtitleAt(ready, saidSoFar, up)
  onSaidSoFarChanged: up = Talk.subtitleAt(ready, saidSoFar, up)
  property bool telling: false
  property real saidSoFar: 0
  property real heard: 0
  // The line has to be made first: worth showing once that takes longer than a breath.
  readonly property bool loading: telling && aloud && !voice.playing && saidSoFar === 0 && t.play.on === "playing"
  property bool late: false
  onLoadingChanged: { late = false; if (loading) lateness.restart(); else lateness.stop(); }
  Timer { id: lateness; interval: 300; onTriggered: talk.late = true }
  function startLine(rest) {
    // The voice may have this line in the making behind the last one.
    if (t.play.aloud && spoken) { leadIn.stop(); telling = false; } else hushLine();
    heard = 0; saidSoFar = 0; up = { at: -1, lit: -1 };
    const now = Talk.shown(t);
    const wait = june.perform(t.beats[now.at], now.lead >= 0 ? t.beats[now.lead] : null, true);
    if (t.play.aloud && (spoken || voice.has(line.id))) voice.open(line.id, t.play.list.slice(t.play.k).map(i => t.beats[i].id), t.play.news === true);
    leadIn.interval = wait + rest;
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
      if (talk.aloud) voice.say(b.id);
    }
  }
  // The voice was cut off: a replay waits to go on, and in the present it is over.
  function cutOff() { if (t.play && t.play.aloud && t.play.on === "playing") take(band ? Talk.pause(t) : Talk.close(t)); }
  Connections { target: talk.speaker; function onEnded() { talk.lineEnded(); } function onDropped() { talk.cutOff(); } }
  function lineEnded() { heard = 1; take(Talk.ended(t, away)); }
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
      const end = talk.ready.length > 0 ? talk.ready[talk.ready.length - 1].until : 0;
      talk.saidSoFar = Math.min(talk.saidSoFar + interval / 1000, Math.max(end, 0.9));
      if (!talk.line.writing && talk.saidSoFar >= Math.max(end, 0.9)) talk.lineEnded();
    }
  }

  // ---- What the reader does ----
  function replay(list) { take(Talk.replay(t, list)); }
  function replayScene() { take(Talk.replay(t, t.play && t.play.where === "live" ? t.play.list : Talk.exchangeOf(t.beats, t.scene[t.scene.length - 1]), "live")); }
  function pause() { take(Talk.pause(t)); }
  function closeBand() { take(Talk.close(t)); }
  readonly property int playedExchange: band ? Talk.exchanges(t.beats).findIndex(e => e.includes(t.play.list[0])) : -1
  readonly property int lastExchange: { let n = -1; Talk.exchanges(t.beats).forEach((e, i) => { if (e[0] < t.met) n = i; }); return n; }
  function turnBy(by) { const to = playedExchange + by; if (band && to >= 0 && to <= lastExchange) replay(Talk.exchanges(t.beats)[to]); }
  /** The present, by the button: what was missed is said there. */
  function toNow() {
    going = true;
    if (held) { held.deselect(); held = null; }
    keep = null; filter = ""; hoursOpen = false; atFoot = true;
    take(Talk.now(t));
    toEnd();
    going = false;
  }
  function more() { take(Talk.more(t)); }
  function send(beat) {
    going = true;
    if (held) { held.deselect(); held = null; }
    keep = null; filter = ""; hoursOpen = false; atFoot = true;
    take(Talk.send(t, beat));
    toEnd();
    going = false;
  }
  function arrive(unit) { working = ""; take(Talk.arrive(t, unit, away)); }
  // The one selection there is: taking up another lets go of the last.
  function choose(edit) {
    if (edit.selectedText !== "") { if (held && held !== edit) { const was = held; held = edit; was.deselect(); } else held = edit; }
    else if (held === edit) held = null;
    copyBar.follow();
  }

  // ---- The place in the scroll ----
  property var keep: null
  function sort(change) { move(() => resort(change)); }
  function resort(change) {
    if (!sorting && keep === null) keep = { y: view.contentY, foot: atFoot };
    change();
    if (sorting) layOlder(0, 1e6);
    if (sorting) { atFoot = true; toEnd(); return; }
    if (keep === null) return;
    const k = keep;
    keep = null;
    column.forceLayout();
    if (k.foot) { atFoot = true; toEnd(); } else { atFoot = false; view.go(k.y); }
  }
  function setFilter(kind) { sort(() => { filter = filter === kind ? "" : kind; }); }
  function landOn(i) { move(() => land(i)); }
  function land(i) {
    keep = null; filter = ""; hoursOpen = false;
    column.forceLayout();
    layOlder(i, 1e6);
    const r = rowOf(i);
    if (!r) return;
    view.go(r.y - view.height * 0.24);
    atFoot = view.nearEnd();
    lit = i; dim.restart();
  }
  property int lit: -1
  Timer { id: dim; interval: 2600; onTriggered: talk.lit = -1 }
  function toEnd() { column.forceLayout(); view.go(view.end); }
  // The words being said stay in sight above the band. Nothing moves when they already are.
  function reveal() {
    if (!band || !line) return;
    column.forceLayout();
    const r = rowOf(t.play.list[t.play.k]);
    if (!r || !r.visible) return;
    const top = r.y - view.contentY, foot = top + r.height;
    const by = top < 8 ? top - 34 : foot > view.height - 4 ? Math.min(foot - view.height + 12, top - 34) : 0;
    if (by !== 0) view.glide(view.contentY + by);
  }
  // After the band opens or closes: where that left the reader.
  function settle() { move(settleNow); }
  function settleNow() { column.forceLayout(); if (!band && !sorting) { if (view.contentY > view.end) view.go(view.end); atFoot = view.nearEnd(); } }
  /** To the exchange before (-1) or after (1) the one at the top of the page. */
  function stepExchange(by) {
    if (sorting) return;
    const starts = Talk.exchanges(t.beats).map(e => e[0]);
    let at = atFoot ? starts.length - 1 : 0;
    // The one a step landed on stands a little under the top.
    if (!atFoot) for (let n = 0; n < starts.length; n++) { const r = rowOf(starts[n]); if (r && r.visible && r.y <= view.contentY + view.height * 0.24 + 4) at = n; }
    const to = at + by;
    if (to >= starts.length) toNow(); else if (to >= 0) landOn(starts[to]);
  }
  function scrollBy(by) { view.stop(); view.contentY = Math.max(0, Math.min(view.end, view.contentY + by)); }

  // June's picture is near square where there is height for it, as beside a wide scroll, and one size at the foot of the
  // scroll and in a replay, whose keys stand on it. The last words peek over it, and the rest are a short swipe away.
  readonly property int picture: Math.round(Math.max(190, Math.min(view.width * 0.95, body.height * 0.78)))
  readonly property int bandHeight: picture

  // ---- Above the scroll: where you are, and what to show ----
  Item {
    id: bar
    width: body.scrollWidth; height: 44
    Item {
      id: whenButton
      width: whenText.width + 26; height: parent.height
      Accessible.role: Accessible.Button; Accessible.name: "Go to an hour"
      Accessible.onPressAction: talk.hoursOpen = !talk.hoursOpen
      Text { id: whenText; anchors.verticalCenter: parent.verticalCenter; text: view.whenText; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 16; color: Theme.pageInk }
      TabIcon { x: whenText.width + 4; anchors.verticalCenter: parent.verticalCenter; width: 18; height: 18; rotation: talk.hoursOpen ? -90 : 90; kind: "forward"; ink: Theme.pageInk }
      HoverHandler { cursorShape: Qt.PointingHandCursor }
      TapHandler { onTapped: talk.hoursOpen = !talk.hoursOpen }
    }
    Row {
      anchors { right: parent.right; verticalCenter: parent.verticalCenter }
      spacing: 6
      Repeater {
        model: [["files", "Files"], ["yours", "Yours"], ["crew", "Crew"]]
        delegate: PressTab {
          required property var modelData
          small: true
          text: modelData[1]
          kind: talk.filter === modelData[0] ? "primary" : "secondary"
          onClicked: talk.setFilter(modelData[0])
          Accessible.role: Accessible.Button; Accessible.name: text + (talk.filter === modelData[0] ? ", on" : "")
        }
      }
    }
    Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 2; color: Theme.rule }
  }

  Item {
    id: body
    y: bar.height
    width: parent.width; height: parent.height - bar.height
    readonly property real scrollWidth: talk.wide ? Math.min(500, Math.round(width * 0.44)) : width

    ListModel { id: feed }
    Flickable {
      id: view
      width: body.scrollWidth
      height: body.height - (talk.band && !talk.wide ? talk.bandHeight : 0)
      contentHeight: Math.ceil(column.height)
      boundsBehavior: Flickable.StopAtBounds
      clip: true
      readonly property real end: Math.max(0, contentHeight - height)
      // Asked of the sizes themselves: while the page is being resized, `end` is still the old one.
      function nearEnd() { return contentY > Math.max(0, contentHeight - height) - 90; }
      property bool ours: false
      function stop() { slide.stop(); cancelFlick(); }
      function go(y) { stop(); ours = true; contentY = Math.max(0, Math.min(end, y)); placed = contentY; ours = false; }
      // Rows made above what is in sight push it down; this follows them, and leaves a hand on the page alone.
      function shift(by) { ours = true; contentY += by; placed = contentY; ours = false; }
      function glide(y) { const to = Math.max(0, Math.min(end, y)); if (talk.motion === "still") { go(to); return; } stop(); slide.to = to; slide.start(); }
      // Growth under a reader at the end carries them along; anyone else stays exactly where they are.
      onEndChanged: follow()
      function follow() { if (talk.atFoot && !handled && !(talk.band && !talk.wide)) go(end); }
      // A hand is on the page, or its glide has not run out: then the page places nothing itself.
      readonly property bool handled: moving || momentum.coast.running || hand.running
      onHandledChanged: if (!handled) follow()
      Timer { id: hand; interval: 200 }
      // The view settles onto a whole pixel by itself when the talk grows, which is not a hand on it.
      property real placed: 0
      onContentYChanged: {
        Qt.callLater(look);
        if (ours || slide.running || Math.abs(contentY - placed) <= 1) return;
        placed = -1e9;
        hand.restart();
        if (!(talk.band && !talk.wide)) talk.atFoot = nearEnd();
      }
      onMovementStarted: slide.stop()
      NumberAnimation { id: slide; target: view; property: "contentY"; duration: 260; easing.type: Easing.OutCubic }
      Glide { id: momentum; view: view }
      // The topmost line in sight, looked for once per move: bound to the rows, it would run again for each one that shifts.
      property var topmost: null
      function look() {
        const y = contentY + 12;
        for (let i = 0; i < rows.count; i++) { const r = rows.itemAt(i); if (r && r.visible && r.y + r.height > y) { topmost = talk.t.beats[talk.first + i] ?? null; return; } }
        topmost = null;
      }
      onContentHeightChanged: Qt.callLater(look)
      // Its hour.
      readonly property string whenText: {
        if (!talk.away || talk.wide && talk.atFoot && !talk.sorting) return "Now";
        const b = topmost;
        if (!b) return "Now";
        const h = Talk.hourName(Number(b.time.split(":")[0]));
        const day = Talk.dayName(b.day, talk.today).slice(0, 3) + " " + Number(b.day.slice(8));
        return b.day === talk.today ? h : width < 380 ? day : day + ", " + h;
      }

      Column {
        id: column
        width: view.width - (talk.wide ? 12 : 0)
        topPadding: 10
        Repeater {
          id: rows
          model: feed
          delegate: StageRow {
            width: column.width
            host: talk
            line: talk.lines[at] ?? '{"id":"","who":"note","text":"","time":"0:00"}'
            planned: talk.plans[at] ?? '{"show":false,"day":"","plays":null,"missed":false}'
            saying: talk.t.play !== null && talk.t.play.on !== "done" && talk.t.play.aloud && talk.t.play.list[talk.t.play.k] === at
            heard: plan.plays !== null && talk.t.play !== null && talk.t.play.aloud && talk.t.play.on !== "done" && plan.plays.includes(talk.t.play.list[0])
            paused: heard && talk.t.play.on === "paused"
            lit: talk.lit === at
          }
        }
        Text {
          visible: talk.sorting && !talk.plan.some(p => p.show)
          width: parent.width; topPadding: 30
          horizontalAlignment: Text.AlignHCenter; wrapMode: Text.Wrap
          text: "Nothing here yet."
          font.family: Theme.caption; font.pixelSize: 16; color: Theme.muted
        }
        // June's place at the foot of the scroll. It keeps its height while she is away in a band, so nothing above moves.
        Item { id: foot; visible: !talk.wide && !talk.sorting; width: parent.width; height: talk.picture }
      }
    }
    Rectangle { visible: talk.wide; x: view.width + 7; width: 2; height: parent.height; color: Theme.rule }

    // ---- The band a replay stands in, or June's own side of a wide window ----
    Rectangle {
      id: replayPane
      visible: talk.wide || talk.band
      x: talk.wide ? view.width + 20 : 0
      // Beside the scroll it starts level with the scroll's own bar.
      y: talk.wide ? -bar.height : view.height
      width: body.width - x; height: body.height - y
      color: Theme.paper
      Rectangle { visible: !talk.wide; width: parent.width; height: 2; color: Theme.edge }
      Rectangle { visible: talk.band && !talk.wide; z: 3; x: keys.x - 2; y: keys.y; width: keys.width + 12; height: 42; radius: 21; color: Theme.paper; opacity: 0.92 }
      Row {
        id: keys
        z: 3
        x: 2; y: 4; height: 42
        spacing: 2
        opacity: talk.band ? 1 : 0
        enabled: talk.band
        component Key: Item {
          id: key
          property string label
          property string glyph
          property bool strong: false
          signal clicked()
          width: 42; height: 42
          opacity: enabled ? 1 : 0.3
          Accessible.role: Accessible.Button; Accessible.name: label
          Accessible.onPressAction: clicked()
          Rectangle { anchors.fill: parent; anchors.margins: 2; radius: width / 2; color: key.strong ? Theme.neon ? Theme.accent : Theme.edge : hover.hovered && key.enabled ? Qt.alpha(Theme.pageInk, 0.08) : "transparent" }
          Canvas {
            id: face
            anchors.centerIn: parent; width: 16; height: 16
            readonly property string glyph: key.glyph
            readonly property color ink: key.strong ? Theme.surface : Theme.pageInk
            onGlyphChanged: requestPaint(); onInkChanged: requestPaint()
            onPaint: {
              const c = getContext("2d"); c.reset(); c.fillStyle = ink; c.strokeStyle = ink; c.lineWidth = 2.4; c.lineCap = "round"; c.lineJoin = "round"; c.beginPath();
              if (glyph === "pause") { c.fillRect(3, 2, 3.6, 12); c.fillRect(9.4, 2, 3.6, 12); return; }
              if (glyph === "play") { c.moveTo(4, 2); c.lineTo(14, 8); c.lineTo(4, 14); c.closePath(); c.fill(); return; }
              if (glyph === "back") { c.moveTo(10, 3); c.lineTo(5, 8); c.lineTo(10, 13); }
              else if (glyph === "on") { c.moveTo(6, 3); c.lineTo(11, 8); c.lineTo(6, 13); }
              else { c.moveTo(3, 3); c.lineTo(13, 13); c.moveTo(13, 3); c.lineTo(3, 13); }
              c.stroke();
            }
          }
          HoverHandler { id: hover; cursorShape: Qt.PointingHandCursor }
          TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: key.clicked() }
        }
        Key { strong: true; glyph: talk.t.play?.on === "playing" ? "pause" : "play"; label: talk.t.play?.on === "playing" ? "Pause" : talk.t.play?.on === "done" ? "Replay again" : "Go on"; onClicked: talk.pause() }
        Key { glyph: "back"; label: "The exchange before"; enabled: talk.playedExchange > 0; onClicked: talk.turnBy(-1) }
        Key { glyph: "on"; label: "The exchange after"; enabled: talk.playedExchange >= 0 && talk.playedExchange < talk.lastExchange; onClicked: talk.turnBy(1) }
        // The lit line in the scroll tells its time too, so on the narrowest page the buttons keep the room.
        Text { visible: talk.wide || keys.x + x + width + 4 <= nowButton.x; height: parent.height; leftPadding: 6; verticalAlignment: Text.AlignVCenter; text: { const b = talk.band ? talk.t.beats[talk.t.play.list[0]] : null; return b ? (b.day === talk.today ? "" : Talk.dayName(b.day, talk.today).slice(0, 3) + " ") + Talk.clock(b.time) : ""; } font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 16; color: Theme.pageInk }
      }
      Rectangle { visible: talk.band && !talk.wide; z: 3; anchors.fill: closer; radius: 21; color: Theme.paper; opacity: 0.92 }
      Key { id: closer; z: 3; anchors { right: parent.right; rightMargin: 2 } y: 4; visible: talk.band; glyph: "x"; label: "Close the replay"; onClicked: talk.closeBand() }
      Text { visible: talk.wide && !talk.band; x: 4; y: 4; height: 42; verticalAlignment: Text.AlignVCenter; text: "Now"; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 16; color: Theme.pageInk }
      Item {
        id: bandPlace
        y: talk.wide ? 48 : 0
        width: parent.width; height: parent.height - y
      }
      Rectangle { visible: talk.band; anchors.bottom: parent.bottom; width: parent.width * talk.heard; height: 5; color: Theme.accent; z: 2 }
    }
  }

  // ---- June, wherever she is ----
  Stage {
    id: june
    parent: talk.wide || talk.band ? bandPlace : foot
    anchors.fill: parent
    voice: talk.voice
    mouths: talk.mouths
    poses: talk.poses
    marksArt: talk.marksArt
    scenery: talk.scenery
    clankers: talk.clankers
    hour: talk.hour
    weather: talk.weather
    working: talk.working
    motion: talk.motion
    subtitle: talk.late ? { who: talk.line.who, harness: talk.line.harness ?? "", words: "…", lit: 0 } : talk.telling && talk.t.play !== null && talk.t.play.on !== "done" && talk.up.at >= 0 ? { who: talk.line.who, harness: talk.line.harness ?? "", words: talk.ready[talk.up.at].words, lit: talk.up.lit } : null
    Component.onCompleted: { const now = Talk.shown(talk.t); perform(talk.t.beats[now.at], now.lead >= 0 ? talk.t.beats[now.lead] : null, false); }
    // The present's own time, and what she has still to say.
    StageTime {
      id: present
      visible: !talk.band && june.working === ""
      anchors { right: parent.right; rightMargin: 12; top: parent.top; topMargin: 12 }
      solid: true
      plain: !talk.replays
      time: june.beat ? june.beat.time : "0:00"
      on: talk.t.play !== null && talk.t.play.where === "live" && talk.t.play.aloud; paused: on && talk.t.play.on === "paused"
      onClicked: talk.replayScene()
    }
    PressTab {
      visible: !talk.band && talk.waiting > 0 && !talk.away
      anchors { left: parent.left; leftMargin: 12; top: parent.top; topMargin: 12 }
      text: talk.waiting + " more ›"
      kind: "primary"
      onClicked: talk.more()
      Accessible.role: Accessible.Button; Accessible.name: "Go on to the next of " + talk.waiting
    }
  }

  // ---- Back to now ----
  Item {
    id: nowButton
    readonly property bool inBand: talk.band && !talk.wide
    readonly property bool news: talk.waiting > 0
    visible: !talk.hoursOpen && (!talk.atFoot || talk.sorting || inBand || (talk.wide && talk.band) || (talk.selecting && news))
    width: 112; height: 40
    x: inBand ? body.width - width - 48 : body.scrollWidth - width - (talk.wide ? 20 : 8)
    y: body.y + (inBand ? view.height + 5 : body.height - height - 10)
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

  // ---- The hours of each day ----
  Rectangle {
    visible: talk.hoursOpen
    y: body.y; width: body.scrollWidth; height: body.height
    z: 6
    color: Theme.paper
    MouseArea { anchors.fill: parent; onWheel: wheel => {} }
    ListView {
      id: hourList
      anchors.fill: parent
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      model: talk.hoursOpen ? Talk.hours(talk.t) : []
      onCountChanged: positionViewAtEnd()
      delegate: Item {
        id: hourRow
        required property var modelData
        required property int index
        readonly property bool heads: index === 0 || hourList.model[index - 1].day !== modelData.day
        width: hourList.width; height: (heads ? 36 : 0) + 46
        Text { visible: hourRow.heads; height: 34; verticalAlignment: Text.AlignBottom; text: Talk.dayName(hourRow.modelData.day, talk.today); font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 15; color: Theme.pageInk }
        Rectangle { y: parent.height - 46; width: parent.width; height: 45; radius: 6; color: over.hovered ? Qt.alpha(Theme.pageInk, 0.07) : "transparent" }
        Text { id: hourName; y: parent.height - 46; width: 64; height: 45; leftPadding: 6; verticalAlignment: Text.AlignVCenter; text: Talk.hourName(hourRow.modelData.hour); font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 15; color: Theme.pageInk }
        Text { x: 70; y: parent.height - 46; width: hourCount.x - x - 10; height: 45; verticalAlignment: Text.AlignVCenter; elide: Text.ElideRight; text: hourRow.modelData.text; font.family: Theme.caption; font.pixelSize: 15; color: Theme.pageInk }
        Text { id: hourCount; anchors.right: parent.right; anchors.rightMargin: 8; y: parent.height - 46; height: 45; verticalAlignment: Text.AlignVCenter; text: (hourRow.modelData.files ? hourRow.modelData.files + (hourRow.modelData.files > 1 ? " files · " : " file · ") : "") + hourRow.modelData.count; font.family: Theme.caption; font.pixelSize: 14; color: Theme.muted }
        Accessible.role: Accessible.Button; Accessible.name: Talk.hourName(hourRow.modelData.hour) + ", " + hourRow.modelData.text
        HoverHandler { id: over; cursorShape: Qt.PointingHandCursor }
        TapHandler { onTapped: talk.landOn(hourRow.modelData.at) }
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
      y = Math.max(body.y + 4, Math.min(talk.height - height - 4, p.y + 8));
    }
    Connections { target: view; function onContentYChanged() { copyBar.follow(); } }
    PressTab { small: true; kind: "primary"; text: copyBar.done ? "Copied" : "Copy"; onClicked: { talk.held.copy(); copyBar.done = true; } Accessible.role: Accessible.Button; Accessible.name: text }
    PressTab { small: true; text: "Select all"; onClicked: talk.held.selectAll(); Accessible.role: Accessible.Button; Accessible.name: text }
  }

  /** Escape: the nearest thing open. */
  function out() {
    if (held) held.deselect();
    else if (hoursOpen) hoursOpen = false;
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
      voice: voice.beat, sounding: voice.playing, position: voice.position, lag: voice.lag, clips: voice.started, chimes: voice.chimes, heard: heard, late: late, news: t.play ? t.play.news === true : false,
      y: view.contentY, end: view.end, viewH: view.height, when: view.whenText, filter: filter, shows: plan.filter(p => p.show).length,
      selected: held ? held.selectedText : "", lit: lit, working: working, wide: wide, band: band, now: nowButton.visible ? [nowButton.x, nowButton.y, nowButton.width, nowButton.height] : null, hours: hoursOpen, motion: motion, auto: auto, missed: Object.keys(t.missed).length,
    });
  }
  /** Where a row, or part of the page, stands in the page: for a real pointer to press. */
  function where(name) {
    const box = (i, x, y, w, h) => { const p = i.mapToItem(null, x, y); return [p.x, p.y, w, h].map(Math.round); };
    const i = t.beats.findIndex(b => b.id === name);
    const r = i < 0 ? null : rowOf(i);
    if (!r) return null;
    return r.visible ? { row: box(r, 0, 0, r.width, r.height), time: r.timeBox ? box(r.timeBox, 0, 0, r.timeBox.width, r.timeBox.height) : null, words: r.wordsBox ? box(r.wordsBox, 0, 0, r.wordsBox.width, r.wordsBox.height) : null } : null;
  }
}
