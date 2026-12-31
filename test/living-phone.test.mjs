import assert from "node:assert/strict";
import { test } from "node:test";
import { living } from "../android/js/living.mjs";
import { radio } from "../android/js/radio.mjs";
import { placeRoom } from "../desktop/scenery.mjs";

const still = (id, expression) => ({ id, url: `daemon:poses/${id}.webp`, width: 100, height: 200, expression, face: { x: 0.4, y: 0.2, w: 0.2, h: 0.1 } });
const art = { poses: [still("idle-attentive", "idle"), still("grin", "wry")], rooms: { rooms: [], plates: [], props: [] }, companions: null };
const CELS = { "idle-attentive": { size: [100, 200], eyes: { box: [1, 1, 2, 2], frames: {} }, mouth: { box: [1, 1, 2, 2], frames: {} } }, grin: { size: [100, 200], eyes: { box: [1, 1, 2, 2], frames: {} } } };
const at = (h, m) => new Date(2026, 4, 2, h, m).getTime();
const HOW = { past: "", today: "2026-05-02", attached: "", now: at(12, 0), state: { running: false } };
const user = (id, text, when) => ({ id, kind: "user", text, at: when });
const june = (id, text, when, more) => ({ id, kind: "assistant", text, at: when, ...more });

test("the phone's living comic sends each line once, and again only when it changes", () => {
	const comic = living(() => art), me = comic.open();
	const first = comic.read(me, [user("1", "Hello?", at(9, 0)), june("2", "Morning.", at(9, 0))], HOW);
	assert.deepEqual(first.ids, ["1", "2"]);
	assert.deepEqual(Object.keys(first.rows), ["1", "2"]);
	assert.equal(first.rows["1"].day, "Today");
	assert.equal(first.stage.play, false, "what was already said is not acted out again");
	const next = comic.read(me, [user("1", "Hello?", at(9, 0)), june("2", "Morning.", at(9, 0)), user("3", "Rain?", at(9, 5))], HOW);
	assert.deepEqual(next.ids, ["1", "2", "3"]);
	assert.deepEqual(Object.keys(next.rows), ["3"]);
	const other = comic.open();
	assert.deepEqual(Object.keys(comic.read(other, [user("1", "Hello?", at(9, 0))], HOW).rows), ["1"], "another screen starts from nothing");
	assert.deepEqual(Object.keys(comic.read(other, [user("1", "Hello?", at(9, 0)), june("4", "Hm.", at(9, 6))], HOW).rows), ["4"]);
	assert.deepEqual(Object.keys(comic.read(me, [user("1", "Hello?", at(9, 0)), june("4", "Hm.", at(9, 6))], HOW).rows), ["4"], "and takes nothing from the first");
});

test("a new reply is acted out in subtitles, and one being written keeps its last piece back", () => {
	const comic = living(() => art), me = comic.open();
	const said = [user("1", "Rain?", at(9, 0))];
	comic.read(me, said, HOW);
	const writing = comic.read(me, [...said, june("2", "None until four this afternoon. Take the washing in", at(9, 1), { streaming: true })], HOW).stage;
	assert.equal(writing.play, true);
	assert.deepEqual(writing.cues.map((c) => c.words), ["None until four this afternoon."]);
	const whole = comic.read(me, [...said, june("2", "None until four this afternoon. Take the washing in before then.", at(9, 1))], HOW).stage;
	assert.deepEqual(whole.cues.map((c) => c.words), ["None until four this afternoon.", "Take the washing in before then."]);
	assert.ok(whole.cues[0].murmur.length > 0 && whole.cues[0].murmur.at(-1) === 0);
	assert.equal(comic.act(me, "ended", false).play, false);
});

test("whole days stand in front of the live view once, and a past day stands alone", () => {
	const comic = living(() => art), me = comic.open();
	const days = {
		"2026-05-01": [june("a", "Yesterday.", at(9, 0) - 864e5)],
		"2026-05-02": [user("1", "One.", at(8, 0)), june("2", "Two.", at(8, 0))],
	};
	const live = [june("2", "Two.", at(8, 0)), june("3", "Three.", at(9, 0))];
	assert.deepEqual(comic.read(me, live, HOW, days).ids, ["a", "1", "2", "3"]);
	assert.deepEqual(comic.read(me, [june("p", "Then.", at(9, 0) - 5 * 864e5)], { ...HOW, past: "2026-04-27" }).ids, ["p"]);
	assert.deepEqual(comic.read(me, live, HOW).ids, ["a", "1", "2", "3"]);
	assert.deepEqual(comic.read(me, live, { ...HOW, filter: "crew" }).ids, []);
});

test("reconnect replaces a screen's history with its read and live updates keep it", () => {
	const comic = living(() => art), me = comic.open(), other = comic.open();
	const how = { ...HOW, away: true, fresh: false };
	const day = Array.from({ length: 280 }, (_, i) => user(String(1000 + i), "Line " + i, at(6, i * 2)));
	const live = day.slice(-40), days = { [HOW.today]: day };
	const ids = day.map((item) => item.id);
	assert.deepEqual(comic.read(me, live, how, days).ids, ids);
	assert.deepEqual(comic.read(other, live, how).ids, ids.slice(-40));
	const again = comic.read(me, live, how, structuredClone(days));
	assert.deepEqual(again.ids, ids);
	assert.deepEqual(again.rows, {});
	const longer = { ...days, "2026-05-01": [user("999", "Before", at(9, 0) - 864e5)] };
	assert.deepEqual(comic.read(me, live, how, longer).ids, ["999", ...ids]);
	assert.deepEqual(comic.read(me, [...live, user("1280", "New", at(16, 0))], how, null).ids, ["999", ...ids, "1280"]);
	assert.deepEqual(comic.read(me, live, how, {}).ids, ids.slice(-40));
});

test("her drawings come with their cels, and files with where the daemon serves them", () => {
	const comic = living(() => art), me = comic.open();
	comic.setCels(CELS);
	const said = [user("1", "Look", at(9, 0))];
	said[0].imageCount = 2;
	comic.read(me, said, HOW);
	const read = comic.read(me, [...said, june("2", "Nice.", at(9, 0), { expression: "wry", pose: "grin" })], HOW);
	assert.equal(read.stage.pose.cels, "daemon:cels/grin/");
	assert.equal(read.stage.speaks.wants, "idle-attentive", "a drawing with no mouth to move gives way to one that has it");
	assert.deepEqual(comic.read(comic.open(), said, HOW).rows["1"].files.map((f) => f.path), ["1/0", "1/1"]);
});

test("the drawings between two of her poses are asked for by name, for the shot she is in or the one she is cut to", () => {
	const comic = living(() => art);
	const [from, to] = art.poses.map((p) => p.id), size = (id) => { const p = art.poses.find((pose) => pose.id === id); return [p.width, p.height]; };
	const ask = { from: to, to: from, jump: false, height: 500, now: { faceY: 200, face: 100 }, next: { faceY: 200, face: 100 } };
	comic.setCels(CELS);
	assert.equal(comic.way(ask), null);
	comic.setCels({ ...CELS, moves: { [from]: { [to]: { file: "one.webp", size: [10, 12], columns: 4, frames: 10, face: [5, 3, 2], down: 2, of: [...size(from), ...size(to)] } } } });
	assert.equal(comic.way(ask), null, "drawn only as far as two faces below hers");
	const way = comic.way({ ...ask, next: { faceY: 200, face: 160 } });
	assert.deepEqual([way.there, way.legs.length, way.legs[0].url, way.legs[0].back], [true, 1, "daemon:cels/moves/one.webp", true]);
	assert.equal(comic.way({ ...ask, now: { faceY: 200, face: 160 } }).there, false);
});

test("what she does within a pose is asked for by name, not the same twice running, and only where its drawings reach", () => {
	const comic = living(() => art), pose = art.poses[0].id, of = [art.poses[0].width, art.poses[0].height];
	const act = (file) => ({ file, size: [10, 12], columns: 4, frames: 16, face: [5, 3, 2], down: 2, of });
	const ask = { pose, last: "", height: 500, now: { faceY: 200, face: 160 }, roll: 0 };
	comic.setCels(CELS);
	assert.equal(comic.fiddle(ask), null);
	comic.setCels({ ...CELS, acts: { [pose]: [act("sip.webp"), act("nod.webp")] } });
	const sip = comic.fiddle(ask);
	assert.deepEqual([sip.url, sip.frames, sip.back], ["daemon:cels/acts/sip.webp", 16, false]);
	assert.equal(comic.fiddle({ ...ask, last: sip.url }).url, "daemon:cels/acts/nod.webp");
	assert.equal(comic.fiddle({ ...ask, now: { faceY: 200, face: 100 } }), null);
});

test("with a voice, news is said in the present, waits for a reader elsewhere, and is not news when it was there before", () => {
	const comic = living(() => art), me = comic.open(), how = { ...HOW, voiced: true, auto: true };
	const said = [user("1", "Rain?", at(9, 0)), june("2", "None until four.", at(9, 0))];
	const first = comic.read(me, said, how);
	assert.deepEqual([first.stage.play, first.stage.turn, first.stage.ring], [false, 0, false]);
	assert.deepEqual([first.rows["1"].opens, first.rows["2"].opens, first.rows["2"].plays], [true, false, true], "the time that opens an exchange replays it, and any line can be started from");
	// Being written it says nothing. Whole, under its lasting name, it is said at once.
	assert.equal(comic.read(me, [...said, june("live", "Oh, the ket", at(9, 5), { streaming: true })], how).stage.play, false);
	said.push(june("3", "Oh, the kettle.", at(9, 5)));
	const news = comic.read(me, said, how).stage;
	assert.deepEqual([news.line, news.aloud, news.band, news.on, news.news, news.turn, news.rest], ["3", true, false, "playing", true, 1, ["3"]]);
	assert.equal(comic.read(me, said, { ...how, dark: true }).stage.turn, 1, "a read that changes nothing starts nothing");
	assert.equal(comic.act(me, "ended", false).play, false);
	// Away it waits: the first rings, once, and the way back says the first and then the rest.
	said.push(june("4", "It has boiled.", at(9, 10)));
	const waits = comic.read(me, said, { ...how, away: true });
	assert.deepEqual([waits.stage.ring, waits.stage.waiting, waits.ids.includes("4")], [true, 1, false]);
	assert.equal(comic.read(me, said, { ...how, away: true, dark: true }).stage.ring, false);
	said.push(june("5", "Tea is ready.", at(9, 15)));
	assert.deepEqual([comic.read(me, said, { ...how, away: true }).stage].map((s) => [s.ring, s.waiting]), [[false, 2]]);
	assert.deepEqual([comic.act(me, "now", false)].map((s) => [s.line, s.aloud, s.waiting]), [["4", true, 1]]);
	assert.deepEqual([comic.act(me, "ended", false)].map((s) => [s.line, s.turn]), [["5", 3]]);
	// What was there before the phone looked is only there to read.
	comic.act(me, "ended", false);
	said.push(june("6", "Later.", at(9, 20)));
	const back = comic.read(me, said, { ...how, fresh: false });
	assert.deepEqual([back.stage.play, back.stage.waiting, back.ids.at(-1)], [false, 0, "6"]);
	// On Manual nothing is aloud of itself.
	said.push(june("7", "Still later.", at(9, 25)));
	assert.deepEqual([comic.read(me, said, { ...how, auto: false }).stage].map((s) => [s.play, s.aloud]), [[true, false]]);
});

test("a replay goes on through the talk, pauses, moves by exchange and closes", () => {
	const comic = living(() => art), me = comic.open(), how = { ...HOW, voiced: true, auto: false };
	comic.read(me, [user("1", "Rain?", at(9, 0)), june("2", "None until four.", at(9, 0)), user("3", "Tea?", at(9, 30)), june("4", "Yes please.", at(9, 30))], how);
	const one = comic.act(me, "replay:1", true);
	assert.deepEqual([one.visit, one.visits], ["1", 1], "a step for back and forward");
	assert.deepEqual([one.line, one.band, one.aloud, one.rest, one.first, one.news], ["1", true, true, ["1", "2"], true, false]);
	assert.deepEqual([comic.act(me, "replay:1", true)].map((s) => [s.on, s.turn]), [["paused", one.turn]]);
	assert.deepEqual([comic.act(me, "pause", true)].map((s) => [s.on, s.turn]), [["playing", one.turn]]);
	// Already at the first line, both go back to its beginning.
	assert.deepEqual(["day", "before"].map((what) => comic.act(me, what, true)).map((s) => [s.line, s.on, s.turn]), [["1", "playing", one.turn + 1], ["1", "playing", one.turn + 2]]);
	assert.deepEqual([comic.act(me, "ended", true)].map((s) => [s.line, s.turn, s.rest]), [["2", one.turn + 3, ["2"]]]);
	assert.deepEqual([comic.act(me, "ended", true)].map((s) => [s.line, s.on, s.first]), [["3", "playing", false]], "on into the next exchange");
	comic.act(me, "ended", true);
	assert.equal(comic.act(me, "ended", true).on, "done", "the newest line is the end of it");
	// Held, a step back stands on the opening line of the exchange before without starting it.
	comic.act(me, "replay:1", true); comic.act(me, "pause", true);
	assert.deepEqual([comic.act(me, "skip", true)].map((s) => [s.line, s.on]), [["2", "paused"]], "a held line is skipped to the next, held");
	comic.act(me, "replay:4", true); comic.act(me, "pause", true);
	assert.deepEqual([comic.act(me, "before", true)].map((s) => [s.line, s.on]), [["1", "paused"]]);
	assert.deepEqual([comic.act(me, "after", true)].map((s) => [s.line, s.on]), [["3", "paused"]]);
	assert.equal(comic.act(me, "day", true).line, "1");
	comic.act(me, "after", true);
	assert.deepEqual([comic.act(me, "after", true)].map((s) => [s.play, s.band]), [[false, false]], "past the newest is live");
	assert.deepEqual([comic.act(me, "before", false)].map((s) => [s.line, s.band, s.on]), [["3", true, "playing"]], "and live, a step back replays the newest itself");
	assert.deepEqual([comic.act(me, "before", false)].map((s) => [s.line, s.band]), [["1", true]], "then the one before it");
	assert.deepEqual([comic.act(me, "hold:4", true)].map((s) => [s.line, s.on]), [["4", "paused"]]);
	assert.deepEqual([["4", -1], ["2", 1], ["3", 1], ["4", "day"], ["2", 0]].map(([id, by]) => comic.beside(me, id, by)), ["1", "3", "", "1", "1"]);
	assert.equal(comic.act(me, "close", true).play, false);
	assert.deepEqual([comic.moments(me, "4")].map((m) => [m.day, m.list.map((l) => l.id), m.list.map((l) => l.on)]), [["Today", ["1", "3"], [false, true]]]);
	const heard = comic.words(me, [{ text: "None until four.", from: 0, mouth: "0344", starts: [0] }], "0344");
	assert.equal(heard.cues[0].words, "None until four.");
	assert.equal(heard.cues[0].starts.length, 3);
	assert.equal(heard.lips.length, 4);
	assert.equal(comic.act(me, "replay:gone", false).play, false);
});

test("a replay has the light of when it was said, and no guess at weather long gone", () => {
	const comic = living(() => art), me = comic.open(), home = { latitude: 51, longitude: -new Date(at(12, 0)).getTimezoneOffset() / 4, condition: "cloudy" };
	comic.read(me, [user("1", "Lunch?", at(12, 8)), june("2", "Soup.", at(12, 8))], { ...HOW, now: at(23, 0) });
	const { said, visit } = comic.act(me, "hold:1", true);
	assert.deepEqual([said, visit], [at(12, 8), "1"]);
	const sky = (moment, now) => comic.stand(me, 400, 700, moment, home, false, 60, now).scene.sky;
	const noon = sky(said, at(23, 0)), night = sky(at(23, 0), at(23, 0)), midday = sky(said, at(13, 0));
	assert.equal(noon.stars, 0);
	assert.ok(night.stars > 0);
	assert.notEqual(noon.top, midday.top, "within three hours the weather still holds");
});

test("the phone asks what June does next, with the drawing, the shot and the movement of each step", () => {
	const all = ["idle-attentive", "warm-contented-eyes-closed-front", "surprised-startled-front"].map((id) => still(id, id.startsWith("surprised") ? "surprised" : "idle"));
	const comic = living(() => ({ ...art, poses: all }));
	const hum = comic.direct({ gag: "hum" }, 390, 420, 62);
	assert.equal(hum.name, "hum");
	assert.equal(hum.steps[0].drawing.url, "daemon:poses/warm-contented-eyes-closed-front.webp");
	assert.equal(hum.steps[0].frame.shot, "anchor");
	assert.equal(hum.steps[0].curve.length, 128);
	assert.equal(comic.direct({ gag: "coffee" }, 390, 420, 62), null, "not without its drawings");
	assert.equal(comic.direct({ wants: "surprised-startled-front", shot: "close" }, 390, 420, 62).steps[0].frame.shot, "close");
	assert.equal(comic.direct({ done: ["drowse"], roll: 0.4, hour: 12, quiet: 0 }, 390, 420, 62).name, "content");
});

test("the phone gets an errand for the clankers at work whole: who goes, how they look and what they drop", () => {
	const comic = living(() => art), board = { hosts: [{ host: "a", ok: true }], workers: [{ host: "a", terminal: "t1", agent: "claude", status: "working" }, { host: "a", terminal: "t2", agent: "codex", status: "idle" }] };
	const crew = comic.onFloor(board, true);
	assert.deepEqual(crew.map((one) => one.harness), ["claude"]);
	assert.deepEqual(comic.onFloor(board, false), [], "a kept board may be about work long ended");
	assert.equal(comic.floor([], [], [0, 0, 0], 0), null);
	const e = comic.floor(crew, [], [0.1, 0.5, 0.1], 0, "mug");
	assert.equal(e.name, "mug");
	assert.ok(e.rate > 0 && e.wait > 0 && e.actors.every((a) => a.track.length % 4 === 0 && /^#/.test(a.ink)));
	assert.ok(e.props.every((p) => p.kind === "paper" || p.path !== ""), "everything but paper has its shape");
	// Poked, as the phone asks: over the bridge as JSON, with its drawings still at hand.
	const view = { faceX: 250, faceY: 200, face: 180, zoom: 1.1, back: 540, absent: false };
	const now = JSON.parse(JSON.stringify(comic.struck(JSON.parse(JSON.stringify(e)), 0, 1.5, view, 411, 700, 60, 330, 0.4)));
	assert.equal(now.name, "struck");
	assert.equal(now.actors[0].hits, 1);
	assert.ok(now.crash > 2.5 && now.cues.length > 2 && now.cues.every(([, at]) => at > 1.5));
	assert.ok(now.props.every((p) => p.kind === "paper" || p.path !== ""));
	assert.ok(JSON.stringify(now).length < 250000, String(JSON.stringify(now).length));
});
test("a mishap and a feeling bring their sign, with where it goes beside her", () => {
	const all = { poses: ["surprised-startled-front", "exasperated-weary-sigh-front", "idle-attentive"].map((id) => still(id, id.split("-")[0])), rooms: art.rooms, companions: null };
	const does = living(() => all).direct({ crash: 0.5 }, 411, 700);
	assert.equal(does.name, "sigh");
	assert.equal(does.steps[0].sign.name, "bang");
	assert.equal(does.steps[0].sign.sound, "startle", "and what it sounds like (desktop/sounds.mjs)");
	assert.ok(does.steps[0].sign.balloon && does.steps[0].frame.sign.size >= 44);
	assert.equal(living(() => all).direct({ wants: "exasperated-weary-sigh-front", shot: "anchor", act: true }, 411, 700).steps[0].sign.name, "anger");
	assert.equal(living(() => all).direct({ wants: "exasperated-weary-sigh-front", shot: "anchor" }, 411, 700).steps[0].sign, null);
});

test("the phone's stage has the pictures June's words bring up, and where each stands", () => {
	const comic = living(() => art), me = comic.open();
	const said = [user("1", "Show me the shed.", at(9, 0))];
	comic.read(me, said, HOW);
	const shown = { id: "2", kind: "shown", files: [{ name: "a.pdf", mimeType: "application/pdf", size: 9 }, { name: "plan.png", mimeType: "image/png", size: 9 }] };
	const now = comic.read(me, [...said, shown, june("3", "Here. The shelf is long.", at(9, 1), { slides: [{ at: 6, n: 1, how: "mark", box: [10, 10, 40, 10] }] })], HOW).stage;
	assert.deepEqual(now.slides, [{ word: 1, file: 1, how: "mark", box: [10, 10, 40, 10] }]);
	assert.equal(now.files[1].name, "plan.png");
	const place = comic.slide(now.slides[0], 1600, 1000, 411, 490, 52, 22);
	assert.ok(place.loop.length > 40 && place.corner.w > 70 && place.w > 387, JSON.stringify(place));
	assert.equal(comic.slide({ how: "", box: null }, 1600, 1000, 411, 490, 52, 22).loop, null);
	assert.deepEqual(comic.act(me, "ended", false).slides, [], "and none once it is said");
});

const told = (n, story, more) => ({ id: `r${n}`, kind: "assistant", text: `Line ${n}. And the rest of it.`, at: at(9, n), radio: { story, kind: "report", title: "Mend the gate", who: "Moss", harness: "claude", state: "WORK", task: "id:gate", steps: 4, done: 2, facts: [], ...more } });
const AIR = { line: "r2", turn: 1, stands: "say", mine: true, mute: false, reason: "", state: "on" };

test("the phone's stage follows Radio June in the chat's place, and the chat is as it was after", () => {
	const comic = living(() => art), me = comic.open();
	const chat = [user("1", "Hello?", at(9, 0)), june("2", "Morning.", at(9, 0))], heard = [told(1, 1), told(2, 2)];
	const before = comic.read(me, chat, HOW);
	const seen = comic.read(me, heard, { ...HOW, air: AIR });
	assert.deepEqual(seen.ids, ["r1", "r2"], "nothing of the chat is in the programme's own list");
	assert.deepEqual([seen.stage.airs, seen.stage.aloud, seen.stage.play, seen.stage.opener], [true, true, true, ""]);
	assert.deepEqual([seen.stage.third.title, seen.stage.third.who, seen.stage.third.steps], ["Mend the gate", "Moss", { done: 2, all: 4 }]);
	const turn = seen.stage.turn;
	assert.equal(comic.read(me, heard, { ...HOW, air: AIR }).stage.turn, turn, "the same line is not begun again by another look at it");
	assert.ok(comic.read(me, heard, { ...HOW, air: { ...AIR, turn: 2 } }).stage.turn > turn, "but is when it is said again");
	assert.equal(comic.read(me, heard, { ...HOW, air: { ...AIR, mine: false } }).stage.aloud, false, "another device says it");
	assert.equal(comic.read(me, heard, { ...HOW, air: { ...AIR, reason: "June is speaking" } }).working, "June is speaking");
	const back = comic.read(me, chat, HOW);
	assert.deepEqual([back.ids, back.stage.airs, back.stage.play], [before.ids, false, false], "and nothing old is acted out again");
});

test("June is on the phone's stage before the programme's first line", () => {
	const comic = living(() => art), me = comic.open();
	const seen = comic.read(me, [], { ...HOW, air: { ...AIR, line: "", state: "wait" } });
	assert.equal(seen.working, "getting the next story");
	assert.equal(comic.read(me, [], { ...HOW, air: { ...AIR, line: "", state: "quiet" } }).working, "all caught up, listening for news");
	assert.equal(seen.stage.airs, true);
	assert.equal(seen.stage.third, null);
});

test("the phone's player is the shared rules, and tells of what was heard only when it changed", () => {
	const player = radio(), line = (n, story) => told(n, story);
	assert.deepEqual(player.step("tune", 0).todo.map((t) => t.send?.action), ["on"]);
	const on = player.step("take", 10, { type: "radio", on: true, mine: true, reset: true, items: [], next: [line(1, 1), line(2, 2)] });
	assert.deepEqual([on.line, on.phase, on.todo.some((t) => t.say === "r1")], ["r1", "saying", true]);
	assert.equal(player.step("tick", 20).heard, undefined);
	const heard = player.step("take", 30, { type: "radio", on: true, mine: true, items: [line(1, 1)], next: [line(2, 2)] });
	assert.deepEqual(heard.heard.map((i) => i.id), ["r1"]);
	const talk = player.step("pause", 40, "talk");
	assert.deepEqual([talk.paused, talk.wanted, talk.line], [true, true, "r1"]);
	const again = player.step("press", 50);
	assert.deepEqual([again.paused, again.line], [false, "r1"], "it goes on where it was");
	const held = player.step("hold", 60, ["june", true]);
	assert.deepEqual([held.held, held.paused, held.reason], [true, false, "June has the floor"]);
	assert.equal(player.step("off", 70).wanted, false);
});

test("a tap on the room behind her asks for what answers there, a thing in it or somebody at its window", () => {
	const room = { id: "study", settings: ["desk"], url: "daemon:rooms/study.webp", width: 3200, height: 2000, window: { x: 0.1, y: 0.1, w: 0.3, h: 0.4 } };
	const comic = living(() => ({ ...art, rooms: { rooms: [room], plates: [], props: [] } })), place = placeRoom(room, 400, 300, "right");
	const point = (fx, fy) => ({ x: place.x + (place.mirror ? 1 - fx : fx) * place.w, y: place.y + fy * place.h });
	const how = { where: "study", dark: true, width: 400, height: 300, t: 5, hour: 12, moment: at(12, 0), falling: "", was: {}, visiting: false, seen: [], did: [], notices: true, rolls: [0, 0, 0] };
	comic.setCels(CELS);
	assert.equal(comic.touch({ ...how, ...point(0.6, 0.6) }), null, "a library without any");
	comic.setCels({ ...CELS, rooms: { things: { study: { dark: [{ id: "lamp", file: "lamp-1.webp", at: [0.5, 0.5, 0.2, 0.2], size: [20, 30], columns: 2, frames: 4, stays: true }] } }, window: [{ id: "bird", file: "bird-1.webp", size: [10, 10], columns: 1, frames: 1, lit: 0.5, path: [[0, 0.5, 0.5, 0.5, 0], [1, 0.5, 0.5, 0.5, 0]] }] } });
	const lamp = comic.touch({ ...how, ...point(0.6, 0.6) });
	assert.deepEqual([lamp.url, lamp.frames, lamp.thing.id, lamp.thing.stays, lamp.thing.back, lamp.cues[0][0]], ["daemon:cels/rooms/lamp-1.webp", 4, "lamp", true, false, "bulb"]);
	assert.equal(comic.touch({ ...how, ...point(0.6, 0.6), t: 9, was: { lamp: { id: "lamp", from: 5, back: false } } }).thing.back, true);
	assert.equal(comic.touch({ ...how, ...point(0.6, 0.6), t: 5.1, was: { lamp: { id: "lamp", from: 5, back: false } } }), null, "not while it moves");
	const bird = comic.touch({ ...how, ...point(0.25, 0.3) });
	assert.deepEqual([bird.url, bird.visitor.id, bird.visitor.lit, bird.visitor.film.length], ["daemon:cels/rooms/bird-1.webp", "bird", 0.5, bird.visitor.rate]);
	assert.equal(comic.touch({ ...how, ...point(0.25, 0.3), visiting: true }), null, "one at a time");
	assert.equal(comic.touch({ ...how, ...point(0.9, 0.9) }), null);
});

test("a reply arriving while Jon records waits, resumes when recording ends, and survives his sent message", () => {
	const comic = living(() => art), me = comic.open(), how = { ...HOW, voiced: true, auto: true };
	const items = [user("1", "Check Muse", at(15, 23)), june("2", "Checking now.", at(15, 23))];
	comic.read(me, items, how);
	// Reply arrives while recording: held silently, counted on deck.
	items.push(june("3", "Muse CLI is one route.", at(15, 24)));
	const held = comic.read(me, items, { ...how, recording: true }).stage;
	assert.deepEqual([held.play, held.ring, held.waiting], [false, false, 1]);
	// Recording ends before Jon's message echoes back: beats unchanged, yet Meta Muse starts aloud at once.
	const resumed = comic.read(me, items, { ...how, recording: false }).stage;
	assert.deepEqual([resumed.line, resumed.play, resumed.aloud, resumed.news, resumed.waiting], ["3", true, true, true, 0]);
	// Jon's recorded message echoes back: Meta Muse keeps playing on the same turn.
	items.push(user("4", "Top bar misses now.", at(15, 24)));
	const echoed = comic.read(me, items, { ...how, recording: false }).stage;
	assert.deepEqual([echoed.line, echoed.play, echoed.turn], ["3", true, resumed.turn]);
	// June's reply to the top-bar message queues behind Meta Muse and plays next.
	items.push(june("5", "Sent Pax to fix it.", at(15, 24)));
	const queued = comic.read(me, items, { ...how, recording: false }).stage;
	assert.deepEqual([queued.line, queued.waiting], ["3", 1]);
	const next = comic.act(me, "ended", false);
	assert.deepEqual([next.line, next.play, next.aloud, next.waiting], ["5", true, true, 0]);
	assert.equal(comic.act(me, "ended", false).play, false);
	// Race: if a live reply started just before recording barred it, defer puts it back until recording ends.
	items.push(june("6", "One more thing.", at(15, 25)));
	const racing = comic.read(me, items, { ...how, recording: false }).stage;
	assert.deepEqual([racing.line, racing.play], ["6", true]);
	const deferred = comic.act(me, "defer", true);
	assert.deepEqual([deferred.play, deferred.waiting], [false, 1]);
	const after = comic.read(me, items, { ...how, recording: false }).stage;
	assert.deepEqual([after.line, after.play, after.aloud, after.waiting], ["6", true, true, 0]);
	// Non-recording drop ("cut") clears live play cleanly.
	assert.equal(comic.act(me, "cut", false).play, false);
});

test("a clanker's report on the phone is said to its end over the user's message, and June's answer after it", () => {
	const comic = living(() => art), me = comic.open(), how = { ...HOW, voiced: true, auto: true }, thinking = { ...how, state: { running: true } };
	const items = [user("1", "Give it to Ada.", at(15, 15)), june("2", "Ada has it.", at(15, 15))];
	comic.read(me, items, how);
	items.push({ id: "3#w0", kind: "worker", text: "Radio stories reach June now.", harness: "codex", clanker: "Ada", title: "Radio", signal: "LOOK", at: at(15, 25) });
	const report = comic.read(me, items, how).stage;
	assert.deepEqual([report.line, report.play, report.aloud], ["3#w0", true, true]);
	// His message is placed after it and June is thinking: the same turn goes on, so its sound does, and with a line being said she does not take to thinking aloud.
	items.push(user("4", "The other one was skipped.", at(15, 25)));
	const over = comic.read(me, items, thinking);
	assert.deepEqual([over.working, over.stage.line, over.stage.play, over.stage.on, over.stage.turn], ["thinking", "3#w0", true, "playing", report.turn]);
	items.push(june("5", "Neon is on it.", at(15, 25)));
	const answered = comic.read(me, items, how).stage;
	assert.deepEqual([answered.line, answered.turn, answered.waiting], ["3#w0", report.turn, 1]);
	const next = comic.act(me, "ended", false);
	assert.deepEqual([next.line, next.aloud, next.waiting], ["5", true, 0]);
});
