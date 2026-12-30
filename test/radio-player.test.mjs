import assert from "node:assert/strict";
import { test } from "node:test";
import * as Radio from "../desktop/radio.mjs";
const { BUMPS } = Radio;

const item = (n, story, more = {}) => ({ kind: "assistant", id: `r${n}`, text: `Line ${n}.`, radio: { story, kind: "recap", title: `Job ${story}`, facts: [], ...more } });
const next = (...items) => ({ type: "radio", on: true, mine: true, paused: false, items: [], next: items });
const did = (s) => s.todo.map((t) => (t.say ? `say ${t.say}` : t.send ? `${t.send.action}${t.send.item ? ` ${t.send.item}` : ""}${t.send.cut ? " cut" : ""}` : Object.keys(t)[0]));
/** The programme on the air here, its first line being said. */
function onAir(...items) {
	let s = Radio.tune(Radio.start());
	assert.deepEqual(did(s), ["on"]);
	s = Radio.take(s, next(...items), 0);
	return s;
}

test("lines are said in order, each told to the daemon as it begins, with the rest its story asks for", () => {
	let s = onAir(item(1, 1), item(2, 1, { rest: 3000 }), item(3, 2), item(4, 2));
	assert.deepEqual(did(s), ["at r1", "say r1"]);
	assert.deepEqual(s.todo[1].lines, ["r1", "r2", "r3", "r4"]);
	assert.deepEqual(s.heard.map((i) => i.id), ["r1"], "only what began was heard");
	s = Radio.ended(s, 1000);
	assert.deepEqual(did(s), ["wake"]);
	s = Radio.tick(s, 1000 + s.todo[0].wake);
	assert.deepEqual(did(s), ["at r2", "say r2"]);
	s = Radio.ended(s, 5000);
	assert.equal(s.todo[0].wake, 3000);
	assert.deepEqual(did(Radio.tick(s, 7000)), ["wake"], "not a moment sooner");
	assert.deepEqual(did(Radio.tick(s, 8000)), ["at r3", "say r3"]);
});

test("a reply that crossed the last line on its way says nothing twice", () => {
	let s = onAir(item(1, 1), item(2, 1));
	s = Radio.take(s, next(item(1, 1), item(2, 1), item(3, 2)), 10);
	assert.deepEqual([did(s), s.phase, s.line.id], [[], "saying", "r1"]);
	assert.deepEqual(s.next.map((i) => i.id), ["r2", "r3"]);
	s = Radio.take(s, { ...next(item(2, 1), item(3, 2)), items: [{ ...item(1, 1), at: 5 }] }, 20);
	assert.equal(s.heard.length, 1);
});

test("a question cuts in at once, and between two lines it only goes next", () => {
	const question = [item(5, 3, { kind: "question", cut: true }), item(6, 3, { kind: "question" })], back = item(7, 1, { kind: "bridge" }), again = item(8, 1, { again: "r1" });
	let s = onAir(item(1, 1), item(2, 1));
	s = Radio.take(s, next(...question, back, again, item(2, 1)), 100);
	assert.deepEqual(did(s), ["stop", "at r5 cut", "say r5"]);
	for (const id of ["r6", "r7", "r8"]) { s = Radio.tick(Radio.ended(s, 200), 1e6); assert.equal(s.line.id, id); }
	assert.deepEqual(s.heard.map((i) => i.id), ["r5", "r6", "r7", "r8"], "what was cut is there once, as it was said to its end");
	let calm = Radio.ended(onAir(item(1, 1, { rest: 9000 }), item(2, 2)), 100);
	calm = Radio.take(calm, next(...question, item(2, 2)), 200);
	assert.deepEqual(did(calm), ["at r5", "say r5"], "without waiting out the rest, and without having cut anything");
});

test("pause keeps the place within a line, and June's own voice brings the line back whole", () => {
	let s = Radio.press(onAir(item(1, 1), item(2, 1)), 50);
	assert.deepEqual([did(s), s.phase], [["pause", "pause"], "paused"]);
	assert.equal(Radio.about(s).state, "paused");
	assert.deepEqual(did(Radio.take(s, { ...next(item(2, 1)), paused: true }, 60)), []);
	s = Radio.press(s, 70);
	assert.deepEqual(did(s), ["resume", "resume"]);
	s = Radio.hold(s, "june", true, 80);
	assert.deepEqual([did(s), s.phase, Radio.reason(s)], [["stop"], "held", "June has the floor"]);
	assert.deepEqual(did(Radio.tick(s, 9e9)), [], "however long she takes");
	s = Radio.hold(s, "june", false, 1000);
	assert.deepEqual(did(s), ["wake"]);
	s = Radio.tick(s, 1000 + s.todo[0].wake);
	assert.deepEqual(did(s), ["say r1"], "the line she cut off, and not told as another");
});

test("June's voice while it is paused does not start it, nor does a change of hold", () => {
	let s = Radio.press(onAir(item(1, 1)), 0);
	s = Radio.hold(s, "june", true, 10);
	assert.deepEqual([did(s), s.phase], [["stop"], "held"]);
	s = Radio.tick(Radio.hold(s, "june", false, 20), 1e6);
	assert.deepEqual(did(s), []);
	assert.deepEqual(did(Radio.press(s, 2e6)), ["resume", "say r1"]);
});

test("the sound going to another output pauses it until it is asked for", () => {
	let s = Radio.dropped(onAir(item(1, 1)), "output", 10);
	assert.deepEqual([did(s), s.paused, Radio.reason(s)], [["pause"], true, "The sound went somewhere else"]);
	assert.deepEqual(did(Radio.tick(s, 1e6)), []);
	s = Radio.press(s, 1e6);
	assert.deepEqual(did(s), ["resume", "say r1"]);
});

test("skip leaves the story here at once, whatever the daemon still had on its way", () => {
	let s = onAir(item(1, 1), item(2, 1), item(3, 2), item(4, 2));
	s = Radio.skip(s, 10);
	assert.deepEqual(did(s), ["stop", "skip", "at r3", "say r3"]);
	s = Radio.take(s, next(item(2, 1), item(3, 2), item(4, 2)), 20);
	assert.deepEqual(s.next.map((i) => i.id), ["r4"]);
	s = Radio.skip(s, 30);
	assert.equal(Radio.about(s).state, "wait");
	const last = item(9, 9); last.radio.kind = "signoff";
	assert.equal(Radio.about(Radio.ended(onAir(last), 5)).state, "quiet", "June has said that there is no more for now");
	s = Radio.take(s, next(item(9, 5)), 40);
	assert.deepEqual(did(s), ["at r9", "say r9"]);
	assert.deepEqual(did(Radio.skip(Radio.press(onAir(item(1, 1), item(3, 2)), 5), 6)), ["stop", "resume", "skip", "at r3", "say r3"], "paused, it goes on");
});

test("back says this story again, then the one before, and returns to the line it left", () => {
	let s = onAir(item(1, 1), item(2, 2), item(3, 2), item(4, 3));
	for (const id of ["r2", "r3"]) { s = Radio.tick(Radio.ended(s, 0), 1e4); assert.equal(s.line.id, id); }
	s = Radio.back(s, 0);
	assert.deepEqual(did(s), ["stop", "say r2"], "said again is not heard anew");
	assert.equal(Radio.about(s).state, "again");
	s = Radio.back(s, 0);
	assert.equal(s.line.id, "r1");
	s = Radio.tick(Radio.ended(s, 0), 1e4);
	assert.deepEqual([s.line.id, Radio.replaying(s)], ["r3", false]);
	assert.deepEqual(did(s), ["say r3"]);
	s = Radio.tick(Radio.ended(s, 0), 1e5);
	assert.deepEqual(did(s), ["at r4", "say r4"]);
	s = Radio.replay(s, "r1", 0);
	s = Radio.skip(s, 0);
	assert.deepEqual([s.line.id, did(s)], ["r4", ["stop", "say r4"]], "skipping one said again goes back to the programme, not past it");
});

test("a question during one said again returns to the line it left", () => {
	let s = onAir(item(1, 1), item(2, 2), item(4, 3));
	s = Radio.tick(Radio.ended(s, 0), 1e4);
	s = Radio.replay(s, "r1", 0);
	s = Radio.take(s, next(item(5, 9, { kind: "question", cut: true }), item(6, 2, { kind: "bridge" }), item(7, 2, { again: "r2" }), item(4, 3)), 10);
	assert.deepEqual(did(s), ["stop", "at r5 cut", "say r5"]);
	assert.equal(Radio.replaying(s), false);
	s = Radio.tick(Radio.ended(Radio.tick(Radio.ended(s, 0), 1e4), 0), 1e5);
	assert.equal(s.line.id, "r7");
	assert.ok(!s.heard.some((i) => i.id === "r2"));
});

test("a line nobody here can say is read, and a voice that keeps failing pauses", () => {
	let s = Radio.unsaid(onAir(item(1, 1), item(2, 1), item(3, 1)), 2000, 0);
	assert.deepEqual([did(s), s.mute], [["read"], true]);
	s = Radio.unsaid(Radio.tick(Radio.ended(s, 0), 1e4), 2000, 1e4);
	s = Radio.unsaid(Radio.tick(Radio.ended(s, 0), 1e5), 2000, 1e5);
	assert.deepEqual([s.paused, Radio.reason(s)], [true, "The voice here stopped working"]);
});

test("another device takes it, and here it can be followed in silence", () => {
	let s = onAir(item(1, 1), item(2, 1));
	s = Radio.take(s, { type: "radio", on: true, mine: false, paused: false, device: "gem", items: [] }, 10);
	assert.deepEqual([did(s), s.wanted, Radio.about(s).state, Radio.about(s).device], [["stop"], false, "elsewhere", "gem"]);
	s = Radio.take(s, { type: "radio", on: true, mine: false, paused: false, device: "gem", items: [item(2, 1)] }, 20);
	assert.deepEqual([did(s), s.line.id], [[], "r2"]);
	for (const press of [Radio.press, Radio.skip, Radio.back, (x, n) => Radio.replay(x, "r1", n)]) assert.deepEqual(did(press(s, 30)), []);
	assert.deepEqual(did(Radio.linked(s)), ["get"], "a new connection does not take it back");
	s = Radio.take(s, { type: "radio", on: false, mine: false, paused: false, items: [] }, 40);
	assert.deepEqual([s.line, Radio.about(s).state], [null, "off"]);
});

test("a lost connection holds it, and the same line goes on after", () => {
	let s = Radio.hold(onAir(item(1, 1), item(2, 1)), "link", true, 10);
	assert.deepEqual([did(s), Radio.reason(s)], [["stop"], "Waiting for June's connection"]);
	s = Radio.linked(s);
	assert.deepEqual([did(s), s.todo[0].send.back], [["on r1", "resume"], true], "it asks whether it is still its own");
	assert.deepEqual(did(Radio.linked(Radio.start())), ["get"]);
	assert.deepEqual(did(Radio.linked(Radio.pause(onAir(item(1, 1), item(2, 1)), true))), ["on r1", "pause"]);
	const asked = Radio.linked(Radio.tune(Radio.start()));
	assert.deepEqual([did(asked), asked.todo[0].send.back], [["on"], undefined], "one not got yet is asked for by the user still");
	const lost = Radio.take(s, { type: "radio", requestId: "q", on: true, mine: false, paused: false, device: "desk", items: [], next: [] }, 5000);
	assert.deepEqual([lost.wanted, did(lost), Radio.reason(lost)], [false, [], "On desk"], "another device has it by now");
	s = Radio.take(s, { ...next(item(2, 1)), reset: true, items: [item(1, 1)] }, 5000);
	assert.deepEqual([did(s), s.line.id], [["say r1"], "r1"]);
	assert.deepEqual(did(Radio.off(s, 6000)), ["off", "stop"]);
});

test("turning to June pauses it, and gives up one that has not come on", () => {
	const s = Radio.give(onAir(item(1, 1), item(2, 1)), 10);
	assert.deepEqual([did(s), Radio.reason(s)], [["pause", "pause"], "Paused while you talk"]);
	const asked = Radio.tune(Radio.start());
	assert.equal(Radio.reason(asked), "Tuning in");
	assert.deepEqual([did(Radio.give(asked, 10)), Radio.give(asked, 10).wanted], [["off"], false]);
	assert.deepEqual(did(Radio.give(Radio.start(), 10)), []);
});

test("June's own words are named before another app's sound, and a voice being tried holds it", () => {
	let s = Radio.hold(Radio.hold(onAir(item(1, 1)), "focus", true, 10), "june", true, 10);
	assert.equal(Radio.reason(s), "June has the floor");
	s = Radio.hold(s, "june", false, 20);
	assert.equal(Radio.reason(s), "Another app has the sound");
	s = Radio.hold(Radio.hold(s, "sample", true, 25), "focus", false, 30);
	assert.deepEqual([Radio.reason(s), did(Radio.tick(s, 9000))], ["A voice is being tried", []]);
});

test("what is on is told in words, with the work it is about", () => {
	const line = item(1, 1, { who: "Moss", state: "WORK", steps: 9, done: 5 });
	assert.deepEqual(Radio.third(line), { story: 1, task: "", title: "Job 1", who: "Moss", state: "at work", steps: { done: 5, all: 9 }, urgent: false, show: null, tone: Radio.TONES.plum, facts: [] });
	assert.equal(Radio.third(item(1, 1, { part: "weather" })).tone, Radio.TONES.sun, "in the colours of its part");
	assert.deepEqual(Radio.third(item(2, 1, { kind: "aside", title: "", facts: ["It is snowing."] })).facts, ["It is snowing."]);
	assert.equal(Radio.third(item(3, 1, { kind: "signoff", title: "" })), null);
	assert.equal(Radio.about(Radio.start()).state, "off");
	assert.ok(Radio.isRadio("r12") && !Radio.isRadio("12") && !Radio.isRadio("12#w0"));
});

test("whatever happens in whatever order, one line sounds at a time and every line begins once", () => {
	let seed = 3;
	const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
	for (let round = 0; round < 60; round++) {
		let made = 0, story = 0, queue = [], now = 0, sound = "", s = Radio.tune(Radio.start());
		const began = [];
		const carry = (after) => {
			s = after;
			for (const t of s.todo) {
				if (t.stop) sound = "";
				if (t.pause) assert.ok(sound !== "", "nothing to hold");
				if (t.say) { assert.ok(sound === "" , `two at once: ${sound} and ${t.say}`); sound = t.say; }
				if (t.send?.action === "at") { began.push(t.send.item); queue = queue.slice(queue.findIndex((i) => i.id === t.send.item) + 1); }
				if (t.send?.action === "skip") { const from = s.passed; queue = queue.filter((i) => !from[i.radio.story]); }
			}
			assert.equal(sound !== "", s.phase === "saying" || s.phase === "paused", `${sound} in ${s.phase}`);
			if (sound) assert.equal(s.line.id, sound);
		};
		const more = () => { story++; for (let i = 0, n = 1 + random(3); i < n; i++) queue.push(item(++made, story, i === n - 1 ? { rest: 100 } : {})); };
		more();
		carry(Radio.take(s, next(...queue), now));
		for (let i = 0; i < 120; i++) {
			now += random(2000);
			const what = random(11);
			if (what === 0) { more(); carry(Radio.take(s, next(...queue), now)); }
			else if (what < 5) { if (sound && s.phase === "saying") { sound = ""; carry(Radio.ended(s, now)); } else carry(Radio.tick(s, now)); }
			else if (what === 5) carry(Radio.press(s, now));
			else if (what === 6) carry(Radio.skip(s, now));
			else if (what === 7) carry(Radio.back(s, now));
			else if (what === 8) carry(Radio.hold(s, "june", random(2) === 0, now));
			else if (what === 9 && sound) { sound = ""; carry(Radio.dropped(s, random(2) ? "output" : "", now)); }
			else if (s.heard.length > 0) carry(Radio.replay(s, s.heard[random(s.heard.length)].id, now));
		}
		assert.equal(new Set(began).size, began.length);
		assert.deepEqual([...began].sort((a, b) => a.slice(1) - b.slice(1)), began, "in the order they were made");
		// Left alone, it goes on.
		carry(Radio.hold(s, "june", false, now)); if (s.paused) carry(Radio.press(s, now));
		more(); carry(Radio.take(s, next(...queue), now));
		for (let i = 0; i < 40 && queue.length > 0; i++) { now += 5000; carry(Radio.tick(s, now)); if (sound) { sound = ""; carry(Radio.ended(s, now)); } }
		assert.deepEqual(queue, []);
	}
});

// ---- "Tell me more" ----
const ack = (n, of, more = {}) => item(n, 90, { kind: "more", of, ack: true, title: `Job ${of}`, ...more }), deep = (n, of, more = {}) => item(n, 90, { kind: "more", of, title: `Job ${of}`, ...more });

test("told more is wanted, the story under way ends first and nothing else begins before it", () => {
	let s = onAir(item(1, 1), item(2, 1, { rest: 9000 }), item(3, 2));
	s = Radio.more(s, 6000);
	assert.deepEqual(did(s), ["more r1"], "the line goes on");
	assert.deepEqual([s.next.map((i) => i.id), Radio.about(s).asked], [["r2"], true]);
	assert.deepEqual(did(Radio.more(s, 6500)), [], "once is enough");
	// A reply that left before June heard of it.
	s = Radio.take(s, next(item(2, 1, { rest: 9000 }), item(3, 2)), 6100);
	assert.deepEqual(s.next.map((i) => i.id), ["r2"]);
	s = Radio.take(s, next(item(2, 1, { rest: 9000 }), ack(5, 1)), 6200);
	s = Radio.tick(Radio.ended(s, 7000), 7300);
	assert.equal(s.line.id, "r2");
	s = Radio.tick(Radio.ended(s, 9000), 18_000);
	assert.equal(s.line.id, "r5");
	assert.equal(Radio.about(s).asked, true, "she says only that she will");
	s = Radio.take(s, next(), 18_100);
	s = Radio.ended(s, 19_000);
	assert.deepEqual([Radio.stands(s), s.asked.story], ["playing", 1], "she is about to go on");
	s = Radio.take(s, next(deep(6, 1), deep(7, 1, { rest: 1500 }), item(3, 2)), 21_000);
	assert.deepEqual([did(s), s.asked], [["at r6", "say r6"], null]);
	s = Radio.tick(Radio.ended(s, 25_000), 26_000);
	s = Radio.tick(Radio.ended(s, 30_000), 32_000);
	assert.equal(s.line.id, "r3", "then the programme goes on");
});

test("told all at once, more is still coming until she begins on it", () => {
	let s = Radio.more(onAir(item(1, 1, { rest: 500 }), item(2, 2)), 6000);
	s = Radio.take(s, next(ack(5, 1), deep(6, 1), item(2, 2)), 6100);
	assert.deepEqual([Radio.about(s).asked, did(Radio.more(s, 6200))], [true, []]);
	s = Radio.tick(Radio.ended(s, 7000), 8000);
	assert.deepEqual([s.line.id, Radio.about(s).asked, did(Radio.more(s, 8200))], ["r5", true, []], "a second press as she says that she will is none");
	s = Radio.tick(Radio.ended(s, 9000), 10_000);
	assert.deepEqual([s.line.id, Radio.about(s).asked, did(Radio.more(s, 10_200))], ["r6", false, ["more r6"]], "and one as she tells it asks for more yet");
});

test("where nothing comes of asking, the programme goes on", () => {
	const s = Radio.more(onAir(item(1, 1, { rest: 500 }), item(2, 2)), 6000);
	assert.deepEqual(Radio.take(s, next(item(2, 2)), 6100).next, [], "as long as she may not have heard of it");
	const none = Radio.take(s, { ...next(item(2, 2)), more: "r1" }, 6100);
	assert.deepEqual([none.asked, none.next.map((i) => i.id)], [null, ["r2"]]);
});

test("between two stories more comes at once, and no rest is waited out", () => {
	let s = Radio.ended(onAir(item(1, 1, { rest: 9000 }), item(2, 2)), 5000);
	s = Radio.more(s, 6000);
	assert.deepEqual(did(s), ["more r1"]);
	assert.deepEqual(did(Radio.take(s, next(ack(5, 1)), 6100)), ["at r5", "say r5"]);
});

test("a moment into a story the one before it is still meant", () => {
	const into = (ms, first = {}, second = {}, seen = false) => {
		let s = onAir(item(1, 1, { rest: 1000, ...first }), item(2, 2, second), item(3, 2));
		s = Radio.tick(Radio.ended(s, 10_000), 11_000);
		assert.equal(s.line.id, "r2");
		return Radio.meant(s, 11_000 + ms, seen)?.id;
	};
	assert.deepEqual([into(0), into(4400), into(4600)], ["r1", "r1", "r2"]);
	assert.deepEqual([into(1900, {}, {}, true), into(2100, {}, {}, true)], ["r1", "r2"], "on a screen that names the new one, less long");
	assert.equal(into(60_000, {}, { kind: "signoff" }), "r1", "having told everything is no story");
	assert.equal(into(100, { kind: "signoff" }), "r2");
	assert.equal(into(100, {}, { kind: "more", of: 1 }), "r2", "what was asked for is what is meant");
	assert.equal(Radio.meant(onAir(item(1, 1)), 100).id, "r1", "the first of all has none before it");
	// June cuts in with it, and what had just begun comes back after.
	let s = onAir(item(1, 1, { rest: 1000 }), item(2, 2), item(3, 2));
	s = Radio.more(Radio.tick(Radio.ended(s, 10_000), 11_000), 13_000);
	assert.deepEqual(did(s), ["more r1"]);
	assert.deepEqual(did(Radio.tick(Radio.ended(s, 13_050), 14_000)), [], "nothing begins that she would then have to take back");
	s = Radio.take(s, next(ack(5, 1, { cut: true }), deep(6, 1), item(7, 2, { kind: "bridge" }), item(8, 2, { again: "r2" }), item(3, 2)), 13_100);
	assert.deepEqual(did(s), ["stop", "at r5 cut", "say r5"]);
	for (const id of ["r6", "r7", "r8", "r3"]) { s = Radio.tick(Radio.ended(s, 14_000), 1e6); assert.equal(s.line.id, id); }
});

test("more of what was about no job is still named as that was", () => {
	assert.deepEqual([{ kind: "more", title: "Job 1" }, { kind: "more", title: "", look: "queue" }, { kind: "more", title: "" }].map(Radio.titleOf), ["Job 1", "A look around", "What is on today"]);
});

test("on the way back from a question it is the question that is meant, and what cuts into one said again cut nothing else", () => {
	let s = onAir(item(1, 1, { rest: 0 }), item(2, 2), item(3, 2));
	s = Radio.tick(Radio.ended(s, 10_000), 11_000);
	s = Radio.take(s, next(item(5, 3, { kind: "question", cut: true }), item(6, 2, { kind: "bridge" }), item(7, 2, { again: "r2" }), item(3, 2)), 20_000);
	s = Radio.tick(Radio.ended(s, 24_000), 25_000);
	assert.deepEqual([s.line.id, Radio.meant(s, 25_500).id], ["r6", "r5"]);
	s = Radio.tick(Radio.ended(s, 26_000), 27_000);
	assert.deepEqual([s.line.id, Radio.meant(s, 28_000).id, Radio.meant(s, 33_000).id], ["r7", "r5", "r7"]);
	const asks = next(item(5, 3, { kind: "question", cut: true })), at = (s) => did(Radio.take(s, asks, 40_000)).filter((d) => d.startsWith("at"));
	const live = onAir(item(1, 1), item(2, 1)), over = Radio.ended(Radio.tick(Radio.ended(live, 9000), 10_000), 20_000);
	assert.deepEqual(at(Radio.replay(over, "r1", 21_000)), ["at r5"], "the programme's own line had been heard");
	assert.deepEqual(at(Radio.replay(live, "r1", 8000)), ["at r5 cut"], "begun again from its start, it had not");
	assert.deepEqual(at(live), ["at r5 cut"]);
});

test("said again, a story is the one that is meant", () => {
	let s = onAir(item(1, 1, { rest: 0 }), item(2, 2));
	s = Radio.tick(Radio.ended(s, 10_000), 11_000);
	s = Radio.replay(s, "r1", 30_000);
	assert.equal(Radio.meant(s, 31_000).id, "r1");
});

test("asked for on pause the radio goes on with it, and it needs the radio on here", () => {
	const s = Radio.more(Radio.press(onAir(item(1, 1), item(2, 1)), 6000), 7000);
	assert.deepEqual([did(s), s.paused], [["resume", "more r1", "resume"], false]);
	assert.deepEqual(did(Radio.more(Radio.start(), 0)), []);
	const away = Radio.take(Radio.start(), { ...next(), mine: false, items: [item(1, 1)] }, 0);
	assert.deepEqual([did(Radio.more(away, 9000)), Radio.meant(away, 9000)], [[], null]);
});

test("what was asked for as the connection went is asked for again, unless it came or is long ago", () => {
	const asked = Radio.more(onAir(item(1, 1), item(2, 1)), 6000), lost = Radio.hold(asked, "link", true, 6100);
	assert.deepEqual(did(Radio.linked(lost, 20_000)), ["on r1", "resume", "more r1"]);
	const late = Radio.linked(lost, 6000 + 61_000);
	assert.deepEqual([did(late), late.asked], [["on r1", "resume"], null]);
	const came = Radio.take(asked, next(item(2, 1), ack(5, 1), deep(6, 1)), 6050);
	assert.deepEqual(did(Radio.linked(Radio.hold(came, "link", true, 6100), 7000)), ["on r1", "resume", "more r1"], "promised is not told");
	let told = Radio.tick(Radio.ended(Radio.tick(Radio.ended(came, 6100), 8000), 60_000), 70_000);
	assert.deepEqual([told.line.id, did(Radio.linked(Radio.hold(told, "link", true, 71_000), 110_000)).at(-1)], ["r5", "more r1"], "from when she said that she will");
	told = Radio.tick(Radio.ended(told, 72_000), 73_000);
	assert.deepEqual([told.line.id, told.asked], ["r6", null]);
	assert.deepEqual(did(Radio.linked(Radio.hold(told, "link", true, 74_000), 75_000)), ["on r6", "resume"]);
	assert.equal(Radio.off(asked, 7000).asked, null);
	assert.equal(Radio.take(asked, { ...next(), mine: false }, 7000).asked, null, "nor once another device has it");
});

test("a skip over June's word that she will tells her not to", () => {
	let s = Radio.more(onAir(item(1, 1, { rest: 0 }), item(2, 2)), 6000);
	assert.equal(Radio.skip(s, 6500).asked.story, 1, "past the rest of the story is not past what was asked");
	s = Radio.take(s, next(ack(5, 1)), 6100);
	s = Radio.tick(Radio.ended(s, 7000), 8000);
	s = Radio.skip(s, 8500);
	assert.deepEqual([s.asked, did(s)], [null, ["stop", "skip"]]);
});

const bump = (sting, name = sting) => ({ bump: { sting, name } });
const wakes = (s) => s.todo.find((t) => t.wake !== undefined)?.wake;
test("a story is announced once, its sting filling the rest before it", () => {
	const all = [item(1, 1, { ...bump("open"), rest: 3000 }), item(2, 2, bump("weather", "Weather")), item(3, 2)];
	let s = Radio.take(Radio.tune(Radio.start()), next(...all), 0);
	assert.deepEqual(did(s), ["at r1", "sting", "wake"], "it has begun, and the voice waits"); assert.deepEqual([s.bumper.name, s.bumper.tone, s.phase], ["open", "sun", "held"]);
	s = Radio.take(s, next(...all.slice(1)), 1000);
	assert.deepEqual([did(s), wakes(s)], [["wake"], BUMPS.open.ms - 1000], "a reply meanwhile starts it over no more than it cuts it short");
	s = Radio.tick(s, BUMPS.open.ms);
	assert.deepEqual([did(s), s.bumper], [["say r1"], null]);
	s = Radio.ended(s, 10_000);
	assert.ok(wakes(s) < 1000, "no long silence before a sting"); s = Radio.tick(s, 10_000 + wakes(s));
	assert.deepEqual([did(s), s.bumper.name], [["at r2", "sting", "wake"], "Weather"]);
	s = Radio.tick(s, 20_000); assert.deepEqual(did(s), ["say r2"]);
	assert.deepEqual(did(Radio.tick(Radio.ended(s, 21_000), 22_000)), ["at r3", "say r3"], "the story's other lines are not announced");
});

test("an announcement gives way: to a pause, to June, to being skipped, to a question, to more being asked for", () => {
	const open = () => { let s = onAir(item(1, 1, { rest: 2000 }), item(2, 2, bump("weather")), item(3, 3, bump("mail"))); s = Radio.ended(s, 1000); return Radio.tick(s, 1000 + wakes(s)); };
	assert.equal(open().bumper.story, 2);
	let s = Radio.press(open(), 1500); assert.deepEqual([did(s), s.bumper], [["pause", "sting"], null]); assert.equal(s.todo[1].sting, "");
	s = Radio.press(s, 9000); assert.deepEqual([did(s), s.bumper], [["resume", "say r2"], null], "and then she just goes on");
	s = Radio.hold(open(), "june", true, 1500); assert.deepEqual([did(s), s.bumper], [["sting"], null]);
	s = Radio.skip(open(), 1500); assert.deepEqual([did(s), s.bumper.story], [["sting", "skip", "at r3", "sting", "wake"], 3], "what was announced is what is skipped");
	s = Radio.take(open(), next(item(9, 9, { kind: "question", cut: true, ...bump("breaking") }), item(2, 2, { again: "r2" })), 1500);
	assert.deepEqual([did(s), s.bumper.story], [["sting", "at r9 cut", "sting", "wake"], 9], "at once");
	s = Radio.tick(s, 1500 + wakes(s)); assert.deepEqual(did(s), ["say r9"]);
	s = Radio.more(open(), 1500, true); assert.deepEqual([did(s).slice(0, 2), s.bumper], [["sting", "more r1"], null]);
	s = Radio.off(open(), 1500); assert.deepEqual([did(s), s.bumper], [["off", "sting"], null]);
});

test("no music goes on under what comes next, though it rings on past its bumper", () => {
	const quieted = (s) => s.todo.some((t) => t.sting === "");
	const begun = () => Radio.tick(onAir(item(1, 1, bump("open")), item(2, 2)), BUMPS.open.ms), late = BUMPS.open.ms + 400;
	assert.equal(quieted(Radio.tick(begun(), late)), false, "by itself it rings out");
	const ways = { skip: (s, now) => Radio.skip(s, now), pause: (s, now) => Radio.press(s, now), june: (s, now) => Radio.hold(s, "june", true, now), off: (s, now) => Radio.off(s, now), elsewhere: (s, now) => Radio.take(s, { on: true, mine: false, device: "phone", items: [] }, now), question: (s, now) => Radio.take(s, next(item(9, 9, { kind: "question", cut: true })), now) };
	for (const [name, way] of Object.entries(ways)) {
		assert.ok(quieted(way(begun(), late)), name);
		assert.ok(!quieted(way(begun(), late + 5000)), `${name}, once it is over`);
		const drum = Radio.ended(onAir(item(1, 1, { rest: 2000, after: "rimshot" }), item(2, 2)), 1000);
		assert.ok(quieted(way(drum, 1300)), `${name}, under the drum after a joke`);
	}
	const alone = Radio.skip(onAir(item(1, 1, bump("open"))), 300);
	assert.deepEqual([quieted(alone), alone.bumper], [true, null], "with nothing to go on to");
});

test("a question cuts into a line under its own sting, and a joke has its drum after it", () => {
	const asks = item(9, 9, { kind: "question", cut: true, ...bump("breaking") });
	let s = Radio.take(onAir(item(1, 1, { rest: 2000, after: "rimshot" })), next(asks), 500);
	assert.deepEqual([did(s), s.bumper.name], [["stop", "at r9 cut", "sting", "wake"], "breaking"], "the daemon hears that it cut in, to say the rest again");
	assert.deepEqual(did(Radio.tick(s, 500 + wakes(s))), ["say r9"]);
	s = Radio.ended(onAir(item(1, 1), item(2, 2)), 100); s = Radio.tick(s, 100 + wakes(s));
	s = Radio.replay(s, "r1", 1000); assert.deepEqual([s.line.id, s.back.id], ["r1", "r2"]);
	s = Radio.take(s, next(asks), 1200); s = Radio.tick(s, 1200 + wakes(s));
	assert.deepEqual(did(s), ["say r9"], "also into one said again, and not after the way back from that");
	s = Radio.ended(onAir(item(1, 1, { rest: 2000, after: "rimshot" }), item(2, 2, bump("mail"))), 1000);
	assert.equal(s.todo[0].sting, "rimshot"); assert.equal(wakes(s), 2000, "with room for it");
});
