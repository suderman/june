// The living comic in June's own windows, in the comic's place while this device's setting is on (shell.qml livingComic):
// June live, and over her what was said (StageScroll.qml). Where this computer has a voice of its own, a replay is heard, and
// on Automatic what is new is said or waits; elsewhere both are read. `reading` tells the window which of the two shows, so
// its bottom bar can search the one and talk to the other. It answers to the comic's names for moving about
// (StripList.qml), so a window's keys work on whichever comic shows.
import QtQuick
import "stage-history.mjs" as History
import "stage-talk.mjs" as Talk
import "compose.mjs" as Compose
import "light.mjs" as Light
import "strip.mjs" as Strip
import "floor.mjs" as Floor
import "radio.mjs" as Radio

Item {
  id: comic
  required property var shell
  // Whether its window shows it: nothing is made or read otherwise.
  property bool showing: false
  // Out of sight it can be kept ready to show at once: made, still and silent, and read again only now and then.
  property bool ready: false
  // Only ever the present, whatever day her other window is on.
  property bool present: false
  // It came up with something she has said, which is told again if need be, and whose last words stay up.
  property bool tells: false
  readonly property bool midway: scroll.item?.midway ?? false
  // Whether it is the one that speaks, when two windows show it.
  property bool voiced: showing
  property bool covered: false
  signal preview(var item)
  signal copyText(string text)
  signal link(string url)
  signal letGo()
  // The radio's picture alone, in a window of its own (RadioWindow.qml), and what its keys ask for: to be back in June's
  // window, or put away.
  property bool floats: false
  signal docked()
  signal shut()
  // The reader is in what was said rather than with Just June.
  readonly property bool reading: past !== null || (scroll.item !== null && !scroll.item.atFoot)
  property real gutter: 0
  // Above the search bar (FindField tools): which lines alone show, "files", "crew" or "" for all; and the day the reader is on.
  readonly property string filter: scroll.item?.filter ?? ""
  function sift(kind) { scroll.item?.setFilter(kind); }
  readonly property string at: past !== null || !reading ? "" : scroll.item?.t.beats[scroll.item.spot]?.day ?? ""
  /** To the beginning of a day the list holds; false for one it does not. */
  function toDay(date) {
    const i = past === null ? beats.findIndex(b => b.day === date) : -1;
    if (i >= 0) scroll.item?.landOn(i);
    return i >= 0;
  }

  // The tape's part of the window's place, for back and forward (history.mjs): the line it was last taken to, whether it plays or is held there, and its time and words for the menu.
  readonly property var place: {
    const s = scroll.item, b = s && s.visit !== "" ? s.t.beats.find(b => b.id === s.visit) : null;
    if (!b) return ({ talk: "" });
    return { talk: b.id, talkHeld: s.visitHeld ? "1" : "", talkTime: Talk.clock(b.time), talkWords: (b.day && b.day !== shell.today ? Talk.dayName(b.day, shell.today) + " · " : "") + (b.text || "a file").replace(/\s+/g, " ").slice(0, 80) };
  }
  // A visit to put back, until the talk that has it is here: a past day comes from the daemon.
  property var wanted: null
  function revisit(p) { wanted = { id: p.talk ?? "", held: p.talkHeld === "1" }; tryVisit(); }
  function tryVisit() {
    const w = wanted, s = scroll.item;
    if (!w || !s || !s.revisit(w.id, w.held)) return;
    wanted = null;
  }

  readonly property var past: present || floats ? null : shell.past
  // Radio June has her stage, and what was heard of it her list (Radio.qml); her chat is as it was when it is back.
  readonly property var air: floats || !present && past === null && shell.airing ? shell.radio : null
  onAirChanged: { opened = false; beats = []; read(); opened = true; }
  Connections { target: comic.air; function onChanged() { if (comic.showing) comic.read(); } }
  readonly property var channels: {
    const r = shell.radio, a = r.about;
    if (present || floats || past !== null || !r.able) return [];
    const out = [{ id: "june", name: "Just June", note: air !== null && r.mine ? "Your chat with her, and the radio goes on" : "Your chat with her", on: air === null, lit: air === null }];
    out.push({ id: "radio", name: "Radio June", note: !r.on ? "What the workshop is up to, to hear or to watch" : a.state === "elsewhere" ? "On " + (a.device || "another device") + " now; press Play to bring it here" : a.title || "On the air", on: air !== null, lit: r.playing });
    return out;
  }
  function turnTo(id) { const r = shell.radio; if (id === "radio") r.watch(); else r.chat(); }
  /** What was heard of the programme, as lines for the stage. */
  function heard(about) {
    const items = shell.radio.s.heard, of = {};
    for (const item of items) of[item.id] = item.radio;
    let story = 0;
    const out = History.beatsOf([{ date: "", items: items }], about).map(b => { const radio = of[b.id] ?? null, opens = radio !== null && radio.story !== story; if (radio) story = radio.story; return Object.assign(b, { radio: radio, kind: b.who === "june" ? "assistant" : "worker", still: false }, radio?.who && b.who === "clanker" ? { name: radio.who } : {}, opens ? { unit: true } : {}); });
    // She is there before the first story is.
    if (out.length > 0) return out;
    const d = new Date();
    return [{ id: "r0", who: "june", text: "", pose: poseOf({ id: "r0", expression: "curious" }), radio: null, kind: "", day: shell.today || Strip.dateKey(d), time: d.getHours() + ":" + String(d.getMinutes()).padStart(2, "0") }];
  }
  readonly property var cast: {
    const out = History.stagePoses(shell.poses, shell.cels, shell.celsBase);
    // She listens in one pose; art without it lends its nearest.
    if (!out["idle-attentive"]) { const p = Compose.choosePose(shell.poses, { expression: "idle" }); if (p) out["idle-attentive"] = out[p.id]; }
    return out;
  }
  function poseOf(item) {
    if (item.pose && cast[item.pose]) return item.pose;
    if (!item.expression) return "idle-attentive";
    return Compose.choosePose(shell.poses, { expression: item.expression }, "", item.id)?.id ?? "idle-attentive";
  }
  // Whether it is on the screen in front of someone, not only shown: a window on another workspace makes no sound.
  property bool insight: true
  // What may be opened over this page in its window: items, and a workspace of task sheets. One counts where it lies.
  property var lids: []
  property var tasks: null
  function under(item, x, y) {
    const over = lid => { if (!lid.visible || !lid.enabled) return false; const at = lid.mapFromItem(item, x, y); return at.x >= 0 && at.y >= 0 && at.x < lid.width && at.y < lid.height; };
    return covered || Boolean(tasks?.overview) || lids.some(over) || (tasks?.cards ?? []).some(over);
  }
  Connections { target: comic.shell; function onSubmitted() { scroll.item?.effect("send", true); } }
  readonly property var marksArt: shell.poses.length > 0 ? shell.poses[0].faceMarks ?? ({}) : ({})

  // The moment the room shows: when the line of a replay was said (Jon, 2026-12-28), noon of a day opened alone, or now.
  readonly property var sky: shell.view.state.sky ?? null
  readonly property real moment: scroll.item?.saidThen > 0 ? scroll.item.saidThen : past !== null ? new Date(past.date + "T12:00").getTime() : shell.now

  // The conversation: the day opened from June's history alone, else the day before and today with the live view.
  property var beats: []
  function read() {
    if (!(showing || ready) || shell.poses.length === 0) return;
    // Out of sight a reply is read once it is whole.
    if (!showing && scroll.item && shell.view.state.running) { soon.restart(); return; }
    const about = { attached: shell.attached, today: shell.today, now: Date.now(), pose: poseOf };
    if (air) {
      const said = History.kept(beats, heard(about));
      beats = said;
      if (scroll.item && opened) scroll.item.reread(said, false);
      return;
    }
    const days = [];
    if (past) days.push({ date: past.date, items: past.items });
    else {
      const have = shell.scrollDays, live = shell.view.items;
      for (const date of Object.keys(have).sort()) {
        if (date === shell.today) continue;
        // Its end may be in the live view too, which has it newest.
        const seen = {};
        for (const item of live) seen[item.id] = true;
        days.push({ date: date, items: have[date].filter(item => !seen[item.id]) });
      }
      days.push({ date: have[shell.today] ? shell.today : "", items: History.joined(have[shell.today] ?? [], live) });
    }
    const next = History.kept(beats, History.beatsOf(days, about));
    const news = fresh;
    fresh = shell.linked;
    if (next.length === beats.length && next.every((b, i) => b === beats[i])) return;
    beats = next;
    if (scroll.item && next.length > 0) scroll.item.reread(next, news);
    if (wanted) Qt.callLater(tryVisit);
  }
  // What a new connection or a whole new view brings was said while nobody was here to hear it: none of it is news.
  property bool fresh: false
  StageSpeech { id: teller; speech: comic.shell.voice; on: comic.voiced && comic.shell.voice.lines && comic.air === null; others: id => !Radio.isRadio(id); bell: comic.shell.livingBell }
  // A reply being written changes the view many times a second.
  Timer { id: soon; interval: comic.showing ? 50 : 2000; onTriggered: comic.read() }
  function again() { if ((showing || ready) && !soon.running) soon.start(); }
  onShowingChanged: if (showing) {
    // What was said while it was away is not news to be read aloud now.
    if (scroll.item) fresh = false;
    read();
    if (tells) scroll.item?.tell();
    shell.wantBoards();
  }
  onReadyChanged: again()
  Component.onCompleted: again()
  // Another day is another talk: it starts at its own end.
  onPastChanged: { opened = false; beats = []; read(); opened = true; }
  property bool opened: true
  // The clankers truly at work, for the floor behind her; the same ones keep the same list, so their errands go on.
  readonly property string onFloor: past !== null ? "[]" : JSON.stringify(Floor.onFloor(shell.agentsBoard, shell.linked && shell.boardRevisions.agents !== ""))
  Connections {
    target: comic.shell
    function onViewChanged() { comic.again(); }
    function onViewReset() { comic.fresh = false; }
    function onScrollDaysChanged() { comic.again(); }
    function onPosesChanged() { comic.again(); }
    function onAttachedChanged() { comic.again(); }
    function onTodayChanged() { comic.again(); }
    function onLanded(panel) { comic.land(panel); }
  }

  // Wider than the finds that cover it, it goes out of sight under them and keeps its place.
  opacity: covered ? 0 : shell.linked ? 1 : 0.5
  enabled: !covered
  // Radio is below Studio. Only the arriving lens is live. The other keeps its last
  // frame until it leaves the window, even if the next tap reverses the slide.
  readonly property bool slides: showing && !floats && !present && !covered && scroll.item?.motion === "full"
  property real channelPosition: air ? 1 : 0
  Behavior on channelPosition {
    enabled: comic.slides
    NumberAnimation { id: travel; duration: 320; easing.type: Easing.OutCubic }
  }
  clip: travel.running
  Repeater {
    model: 2
    ShaderEffectSource {
      required property int index
      width: comic.width; height: comic.height
      y: index * height - Math.round(comic.channelPosition * height)
      live: index === (comic.air ? 1 : 0)
      sourceItem: comic.slides && (live || travel.running) ? scroll : null
      hideSource: true
    }
  }
  Loader {
    id: scroll
    anchors.fill: parent
    active: (comic.showing || comic.ready) && comic.opened && comic.beats.length > 0
    onLoaded: { if (comic.air) item.reread(comic.beats, false); if (comic.wanted) Qt.callLater(comic.tryVisit); }
    sourceComponent: StageScroll {
      day: ({ today: comic.shell.today, history: comic.beats })
      today: comic.shell.today
      auto: comic.air !== null || comic.shell.voice.automatic && comic.past === null
      speaker: comic.air ? comic.air.seen : teller
      air: comic.air
      media: comic.shell.media
      channels: comic.channels
      floats: comic.floats
      onPopped: comic.shell.floatRadio()
      onDocked: comic.docked()
      onShut: comic.shut()
      onChannel: id => comic.turnTo(id)
      past: comic.past !== null
      gutter: comic.gutter
      onLeavingChat: comic.saveReading()
      onLeavePast: comic.shell.backToToday()
      covered: comic.covered
      resting: !comic.showing
      lingers: comic.tells || comic.air !== null
      poses: comic.cast
      moves: comic.shell.cels.moves ?? ({}); acts: comic.shell.cels.acts ?? ({}); sheets: comic.shell.celsBase; nooks: comic.shell.cels.rooms ?? ({})
      marksArt: comic.marksArt
      scenery: comic.shell.scenery
      clankers: comic.shell.scenery.clankers ?? null
      hour: comic.shell.lightHour >= 0 ? comic.shell.lightHour : Light.hourOf(comic.moment)
      then: comic.moment
      sun: Light.sunFor(comic.moment, comic.sky)
      // Weather is not kept, so an older moment has a clear sky rather than a guess, as a panel of the comic does.
      weather: Math.abs(comic.shell.now - comic.moment) < Light.WEATHER_MS ? comic.sky?.condition ?? null : null
      working: comic.air ? comic.air.reason !== "" ? comic.air.reason : comic.air.about.state === "quiet" ? "all caught up, listening for news" : comic.air.about.state === "wait" ? "getting the next story" : "" : comic.past ? "" : History.atWork(comic.shell.view.state, comic.shell.view.items, teller.on && auto)
      floorCrew: JSON.parse(comic.onFloor)
      flagged: { const on = {}; for (const f of comic.shell.flags) on[f.id] = true; return on; }
      onFlag: beat => comic.shell.flag(beat, "")
      onQuote: (beat, text) => comic.shell.flag(beat, text)
      sounds: comic.shell.livingSounds
      // Her wordless sounds are with her moving drawings (cels.json `voice`).
      voices: { const out = {}, all = comic.shell.cels.voice ?? ({}); for (const name in all) out[name] = all[name].map(file => comic.shell.celsBase + "voice/" + file); return out; }
      insight: comic.insight && comic.showing && !comic.shell.nobody
      under: comic.under
      hushed: comic.shell.quiet || listening
      listening: comic.shell.ear.stage === "recording"
      recording: comic.shell.ear.stage !== ""
      motion: Qt.styleHints.accessibility?.motionPreference === 1 ? "still" : "full"
      onLink: url => comic.link(url)
      onTask: report => {
        const key = Strip.taskOfReport(report, comic.shell.allTasks);
        if (key !== "") comic.link(key); else comic.shell.say("that report's task is not on the boards");
      }
      onPreview: item => comic.preview(item)
      onCopyText: text => comic.copyText(text)
      onLetGo: comic.letGo()
    }
  }
  Text {
    visible: !scroll.active
    anchors.centerIn: parent
    text: "Nothing said yet."
    font.family: Theme.caption; font.pixelSize: 16; color: Theme.muted
  }

  // ---- The comic's own names for moving about ----
  readonly property Item talk: scroll.item
  function landOnNewest() { const s = scroll.item; if (s) { if (s.past) s.toLast(); else s.toNow(); } }
  /** From June live to what was said, on its newest exchange. */
  function readBack() { scroll.item?.leave(); }
  property var bookmark: null
  function saveReading() {
    const mark = scroll.item?.bookmark();
    if (mark) bookmark = mark;
  }
  function resumeReading() {
    if (!bookmark || !scroll.item || scroll.item.restore(bookmark)) return;
    if (bookmark.date && bookmark.date !== shell.today) shell.openDay(bookmark.date, bookmark);
  }
  /** Escape: fold June away, let a replay go, or clear a filter. False when there is nothing to put away. */
  function out() { return scroll.item?.out() ?? false; }
  function page(direction) { scroll.item?.scrollBy(direction * height * 0.8); }
  function stepPanel(delta) { scroll.item?.scrollBy(delta * 90); }
  function stepExchange(delta) { scroll.item?.stepExchange(delta); }
  function toggleBottomTop() { const s = scroll.item; if (s) { if (s.atEnd) s.toTop(); else landOnNewest(); } }
  /** Mark the line the reader is on, to answer it. */
  function flagSpot() { scroll.item?.flagSpot(); }
  function toggleFocusedTools() { return false; }
  function focusedPanel() { return null; }
  // Its own controls are found with the window's others (hints.mjs clickables).
  function collectVisibleHints(to) { return []; }
  function land(panel) {
    const s = scroll.item;
    if (!s) return;
    // A panel is named by its first line, or by a place within it.
    const id = String(panel), exact = beats.findIndex(b => b.id === id);
    const at = id === "" ? -1 : exact >= 0 ? exact : beats.findIndex(b => b.id === id.split("#")[0] || (b.files ?? []).some(f => f.from === id));
    if (id === "" && past?.bookmark && s.restore(past.bookmark)) return;
    if (at < 0) landOnNewest(); else s.landOn(at);
    // The moment opened is a place already.
    if (past) s.visit = "";
  }
}
