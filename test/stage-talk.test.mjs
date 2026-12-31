import assert from "node:assert/strict";
import { test } from "node:test";
import * as Talk from "../desktop/stage-talk.mjs";

const b = (id, time = "9:00", more = {}) => ({ id, day: "2026-12-27", time, who: id[0] === "j" ? "user" : id[0] === "c" ? "clanker" : "june", text: id, ...more });
const history = [b("j0"), b("a0"), b("a1"), b("j1", "9:05"), b("a2", "9:05"), b("c0", "9:20"), b("a3", "9:20"), b("a4", "9:40")];
const ids = (s, list) => list.map((i) => s.beats[i].id);
const said = (s) => (s.play ? [s.beats[s.play.list[s.play.k]].id, s.play.where, s.play.on, s.play.aloud] : null);

test("an exchange is what the user or a clanker opened with June's answers, or June alone after a pause", () => {
	assert.deepEqual(Talk.exchanges(history), [[0, 1, 2], [3, 4], [5, 6], [7]]);
});

test("in the present on Automatic she says it at once, without the chime", () => {
	const s = Talk.arrive(Talk.open(history), [b("n0", "10:00")], false);
	assert.deepEqual([said(s), s.ring, s.waiting.length, ids(s, s.scene)], [["n0", "live", "playing", true], false, 0, ["n0"]]);
	assert.equal(Talk.ended(s, false).play, null);
});

test("what she brings up herself is its own exchange, however soon after the last words", () => {
	const s = Talk.arrive(Talk.open(history), [b("n0", "9:41")], false);
	assert.deepEqual(Talk.exchangeOf(s.beats, 8), [8]);
	assert.deepEqual(Talk.exchangeOf(s.beats, 7), [7]);
});

test("away, new things wait: one ring, a count, and now goes through them in order", () => {
	let s = Talk.arrive(Talk.open(history), [b("n0", "10:00")], true);
	assert.deepEqual([s.ring, s.waiting.length, s.play, ids(s, s.scene)], [true, 1, null, ["a4"]]);
	s = Talk.arrive(s, [b("c1", "10:01"), b("n1", "10:01")], true);
	assert.deepEqual([s.ring, s.waiting.length], [false, 2]);
	s = Talk.now(s);
	assert.deepEqual([said(s)[0], s.waiting.length], ["n0", 1]);
	s = Talk.ended(s, false);
	assert.deepEqual([said(s)[0], ids(s, s.scene)], ["c1", ["c1", "n1"]]);
	s = Talk.ended(s, false);
	assert.equal(said(s)[0], "n1");
	assert.equal(Talk.ended(s, false).play, null);
});

test("she does not go on to the next while he is away again, nor over herself", () => {
	let s = Talk.arrive(Talk.open(history), [b("n0", "10:00")], false);
	s = Talk.arrive(s, [b("n1", "10:01")], false);
	assert.deepEqual([said(s)[0], s.waiting.length, s.ring], ["n0", 1, false]);
	const away = Talk.ended(s, true);
	assert.deepEqual([away.play, away.waiting.length], [null, 1]);
	assert.equal(said(Talk.ended(s, false))[0], "n1");
	assert.equal(said(Talk.more(s))[0], "n1");
});

test("reached by hand, the first missed is shown and nothing sounds; the rest stay counted", () => {
	let s = Talk.arrive(Talk.arrive(Talk.open(history), [b("n0", "10:00")], true), [b("n1", "10:01")], true);
	s = Talk.reach(s);
	assert.deepEqual([said(s), s.waiting.length], [["n0", "live", "playing", false], 1]);
	s = Talk.ended(s, false);
	assert.deepEqual([s.play, s.waiting.length], [null, 1], "silence does not turn itself into speech");
});

test("on Manual nothing rings and nothing is said aloud unless a time is pressed", () => {
	let s = Talk.open(history, false);
	assert.equal(Talk.arrive(s, [b("n0", "10:00")], true).ring, false);
	assert.equal(Talk.now(Talk.arrive(s, [b("n0", "10:00")], true)).play.aloud, false);
	s = Talk.arrive(s, [b("n0", "10:00")], false);
	assert.equal(s.play.aloud, false);
	assert.equal(Talk.from(s, 0).play.aloud, true);
	assert.equal(Talk.pause(s).play.aloud, true, "a press says aloud what was shown in silence");
});

test("a replay says every line in turn, goes on to the newest, and starts over", () => {
	let s = Talk.from(Talk.open(history), 0);
	const order = [];
	for (let i = 0; i < 3; i++) { order.push(said(s)[0]); s = Talk.ended(s, true); }
	assert.deepEqual(order, ["j0", "a0", "a1"]);
	assert.deepEqual(said(s).slice(1, 3), ["band", "playing"], "on into the next exchange");
	for (let i = 0; i < 40 && s.play.on !== "done"; i++) s = Talk.ended(s, true);
	assert.deepEqual([s.play.on, s.play.list[s.play.k]], ["done", s.met - 1], "and stops on the newest line");
	assert.deepEqual(said(Talk.from(s, 0)), ["j0", "band", "playing", true]);
	s = Talk.from(s, 3);
	assert.equal(Talk.ended(Talk.pause(s), true).play.k, 0, "a paused line cannot end");
	assert.equal(Talk.close(s).play, null);
});

test("news during a replay waits, and now closes the replay and says it", () => {
	let s = Talk.arrive(Talk.from(Talk.open(history), 0), [b("n0", "10:00")], true);
	assert.deepEqual([said(s)[0], s.ring, s.waiting.length], ["j0", true, 1]);
	assert.deepEqual(said(Talk.now(s)), ["n0", "live", "playing", true]);
	const nothing = Talk.now(Talk.from(Talk.open(history), 0));
	assert.equal(nothing.play, null);
});

test("a reply to what the user sent stands with it; what they had not met is kept above, marked", () => {
	let s = Talk.arrive(Talk.open(history), [b("n0", "10:00")], true);
	s = Talk.send(s, b("j9", "9:50"));
	assert.deepEqual([ids(s, s.scene), s.waiting.length, s.beats.at(-1).time], [["j9"], 0, "10:00"]);
	assert.deepEqual(Object.keys(s.missed).map(Number), [8]);
	assert.equal(Talk.plan(s).length, s.beats.length);
	s = Talk.arrive(s, [b("a9", "10:00")], false);
	assert.deepEqual([ids(s, s.scene), Talk.shown(s)], [["j9", "a9"], { at: 10, lead: 9 }]);
	assert.deepEqual(Talk.from(s, 8).missed, {});
});

test("filters show single lines, each with its exchange to replay; waiting ones are left out", () => {
	const s = Talk.arrive(Talk.open([b("j0", "9:00", { files: [{ name: "gate-post.jpg" }] }), b("a0", "9:00", { text: "The post is oak." }), b("c0", "9:20", { name: "Biggs" })]), [b("n0", "10:00", { text: "post" })], true);
	const shows = (view) => Talk.plan(s, view).map((p) => p.show);
	assert.deepEqual([shows({ filter: "files" }), shows({ filter: "crew" })], [[true, false, false], [false, false, true]]);
	assert.deepEqual(Talk.plan(s, { filter: "files" })[0].plays, [0, 1]);
});

test("a day's messages are listed by who opened them, with the one the tape stands in; days are ruled once", () => {
	const s = Talk.open([b("a0", "20:59", { day: "2026-12-26" }), b("a1", "9:01"), b("j1", "9:02", { files: [{ name: "x" }] }), b("a2", "10:00")]);
	const listed = (i) => Talk.moments(s, i).map((m) => [m.at, m.time, m.who, m.text, m.files, m.on]);
	assert.deepEqual(listed(0), [[0, "8:59", "June", "a0", 0, true]]);
	assert.deepEqual(listed(2), [[1, "9:01", "June", "a1", 0, false], [2, "9:02", "", "j1", 1, true], [3, "10:00", "June", "a2", 0, false]]);
	assert.deepEqual(Talk.moments(Talk.open([b("j0", "9:00"), b("c0", "9:20", { name: "Biggs" })]), 0).map((m) => m.who), ["", "Biggs"]);
	assert.deepEqual(Talk.plan(s).map((p) => p.day), ["2026-12-26", "2026-12-27", "", ""]);
	assert.equal(Talk.dayName("2026-12-26", "2026-12-27"), "Saturday, December 26");
});

test("subtitles keep every word, stay short and light each word in its turn", () => {
	const text = "You did, on Tuesday at 16:20. The copy from Monday night still has it.\n\n```\nrestore\n```\n\nI can put [Monday's version](https://example.org) beside the new one, so nothing gets replaced, and then you choose which to keep.";
	const clip = { seconds: 12, mouth: "3".repeat(30) + "0000" + "3".repeat(110) };
	const c = Talk.subtitles(text, clip);
	assert.equal(c.map((p) => p.words).join(" "), Talk.plain(text));
	assert.ok(c.every((p) => p.words.length <= 72 + 16));
	assert.ok(c.every((p, i) => i === 0 || (p.at > c[i - 1].at && p.at === c[i - 1].until)));
	for (const p of c) {
		assert.equal(p.starts.length, p.words.split(" ").length);
		assert.ok(p.starts.every((t, i) => t >= p.at && t <= p.until && (i === 0 || t >= p.starts[i - 1])));
		assert.ok(p.starts.every((t) => t < 30 / 12 || t >= 34 / 12), "no word begins in a rest");
	}
	assert.deepEqual(Talk.subtitleAt(c, 0), { at: 0, lit: 1 });
	assert.deepEqual(Talk.subtitleAt(c, 99), { at: c.length - 1, lit: c.at(-1).starts.length });
});

test("unheard, subtitles pass at reading speed and light nothing; what only the scroll can show is left out", () => {
	const c = Talk.subtitles("Yes. Here is the whole of it, laid out so you can compare the two side by side.\n\n| a | b |\n| 1 | 2 |", null);
	assert.ok(!c.some((p) => p.words.includes("|")));
	assert.ok(c.every((p) => p.starts === null && p.until - p.at >= 1.2 && p.words.length / (p.until - p.at) <= 17));
	assert.equal(Talk.subtitleAt(c, 0).lit, -1);
	assert.deepEqual(Talk.subtitles("```\ncode\n```", null), []);
	assert.deepEqual(Talk.subtitleAt([], 0), { at: -1, lit: -1 });
});

test("a link in a subtitle is its label, however the line is cut and while it is still being written", () => {
	const text = "There was a new sign-in at 4:21. If not you, check [[https://account.example.com/notifications][Example security and sign-in activity]] and the [[file:~/data/In order/list.txt][kit: list]].";
	const words = (t, most) => Talk.subtitles(t, null, most).map((p) => p.words).join(" ");
	const read = "There was a new sign-in at 4:21. If not you, check Example security and sign-in activity and the kit: list.";
	for (const most of [24, 40, 72]) {
		assert.equal(words(text, most), read);
		for (let i = 0; i <= text.length; i++) for (const p of Talk.subtitles(text.slice(0, i), null, most).slice(0, -1)) assert.doesNotMatch(p.words, /[[\]]|https:|file:/, text.slice(0, i));
	}
	const table = {
		"See [[https://example.com/a]].": "See https://example.com/a.",
		"See [Example](https://example.com/a) and [[id:1][*this* one]].": "See Example and this one.",
		"[[https://a.example][One]], [[https://b.example][two]]": "One, two",
		"Use [[ -f x ]] or a[0][1], or [[ alone": "Use [[ -f x ]] or a[0][1], or [[ alone",
	};
	for (const [org, plain] of Object.entries(table)) assert.equal(Talk.plain(org), plain);
});

test("a line going by unheard holds nothing up", () => {
	const news = (s, id) => Talk.arrive(s, [b(id, "10:00")], false);
	let s = news(Talk.open([b("a0", "9:00")], false), "a1");
	s = news(news(s, "a2"), "a3");
	assert.deepEqual([ids(s, s.play.list), s.waiting.length], [["a1"], 2]);
	assert.deepEqual(ids(s, Talk.now(s).play.list), ["a2"], "Now goes on to the next");
	assert.deepEqual([Talk.pause(s).play.aloud, Talk.pause(s).play.on], [true, "playing"], "a press says it aloud");
	s = Talk.ended(s, false);
	assert.deepEqual([ids(s, s.play.list), s.play.aloud, s.waiting.length], [["a2"], false, 1], "each in its turn, still unheard");
	assert.equal(Talk.ended(s, true).play, null, "and none to a reader who has gone back");
	s = news(Talk.setAuto(s, true), "a4");
	assert.deepEqual([ids(s, s.play.list), s.play.aloud], [["a3"], true], "on Automatic the next is heard at once");
});

test("a message in parts is said in order while it is still coming", () => {
	const part = (id) => b(id, "9:00");
	let s = Talk.reread(Talk.open([b("j0", "9:00")]), [b("j0", "9:00"), part("a1")]);
	assert.deepEqual([ids(s, s.play.list), s.play.k], [["a1"], 0]);
	s = Talk.reread(s, [b("j0", "9:00"), part("a1"), part("a1#1")]);
	assert.deepEqual([ids(s, s.play.list), s.play.k], [["a1", "a1#1"], 0]);
	s = Talk.reread(s, [b("j0", "9:00"), part("a1"), part("a1#1"), b("j2", "9:01"), part("a3")]);
	assert.deepEqual([ids(s, s.play.list), s.play.k], [["a3"], 0]);
});

test("random reading never loses, repeats or reorders what June says, nor speaks to someone away", () => {
	let seed = 11;
	const pick = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
	for (let run = 0; run < 500; run++) {
		let s = Talk.open(history, pick(3) > 0), away = false, made = 0;
		const met = [], live = [];
		for (let i = 0; i < 80; i++) {
			const was = s, k = pick(10);
			if (k < 2 && made < 12) { const t = `1${pick(2)}:${10 + made}`; s = Talk.arrive(s, pick(3) ? [b(`n${made++}`, t)] : [b(`c${made}`, t), b(`n${made++}`, t)], away); }
			else if (k === 2) { away = !away; if (!away) s = Talk.reach(s); }
			else if (k === 3) { away = false; s = Talk.now(s); }
			else if (k === 4) s = Talk.ended(s, away || s.play?.where === "band");
			else if (k === 5) s = Talk.from(s, Talk.exchanges(s.beats.slice(0, s.met))[pick(3)][0]);
			else if (k === 6) s = Talk.pause(s);
			else if (k === 7) s = Talk.close(s);
			else if (k === 8 && s.waiting.length && !away) s = Talk.more(s);
			else if (k === 9 && pick(6) === 0) s = Talk.send(s, b(`j${100 + made++}`, "11:00"));
			assert.ok(s.met + s.waiting.flat().length === s.beats.length, "every beat is met or waiting");
			if (s.play?.where === "live" && s.play !== was.play && s.play.list !== was.play?.list) { live.push(s.play.list[0]); if (k === 0 || k === 1 || k === 4) assert.equal(away, false); }
			if (s.ring) assert.ok(away && s.auto && s.waiting.length === 1);
			if (!s.auto && s.play?.where === "live" && s.play.aloud) assert.ok(k === 6 || was.play?.aloud, "on Manual only a press says it aloud");
			met.push(s.met);
			assert.ok(s.scene.every((x) => x < s.met));
		}
		assert.deepEqual(live, [...new Set(live)].sort((x, y) => x - y), "each new thing comes to the stage once, in order");
		assert.deepEqual(met, met.slice().sort((x, y) => x - y));
	}
});

test("with voices, what June finishes is said in its turn, or waits for a reader who is away", () => {
	const u = b("j1", "9:00", { text: "Morning?" }), j = b("a1", "9:00", { text: "Morning." }), live = (text) => b("live", "9:01", { text, writing: true });
	const at = (s) => [ids(s, s.scene), s.met, s.waiting.length, s.play && [ids(s, s.play.list), s.play.aloud], s.ring];
	const start = Talk.open([u, j], true);
	// Written first, in the scroll and unsaid; said once it is finished, under its lasting name.
	let s = Talk.follow(start, [u, j, live("The ket")], false);
	assert.deepEqual(at(s), [["j1", "a1"], 3, 0, null, false]);
	s = Talk.follow(s, [u, j, b("a2", "9:01", { text: "The kettle is on." })], false);
	assert.deepEqual([at(s), s.play.news], [[["j1", "a2"], 3, 0, [["a2"], true], false], true]);
	// Seen again as it is, nothing starts over. More of hers is there to read at once, and is said after this.
	const said = [u, j, s.beats[2]], c = b("c1", "9:02", { text: "Shelf done.", name: "Ada" });
	assert.equal(Talk.follow(s, said, false).play.list.join(), "2");
	s = Talk.follow(s, [...said, c], false);
	assert.deepEqual(at(s), [["j1", "a2"], 4, 1, [["a2"], true], false]);
	s = Talk.ended(s, false);
	assert.deepEqual(at(s), [["c1"], 4, 0, [["c1"], true], false]);
	s = Talk.ended(s, false);
	// Away, it waits unseen, rings once and only counts after that. An earlier day in front changes nothing.
	const old = { ...b("a0", "8:00"), day: "2026-01-01" }, more = [old, ...said, c, b("a3", "9:10"), live("And")];
	s = Talk.follow(s, more, true);
	assert.deepEqual([s.met, s.waiting, s.ring, s.play], [5, [[5]], true, null]);
	s = Talk.follow(s, [...more.slice(0, 6), b("a4", "9:10", { text: "And so" })], true);
	assert.deepEqual([s.met, s.waiting, s.ring], [5, [[5], [6]], false]);
	assert.deepEqual(at(Talk.now(s)), [["a3"], 6, 1, [["a3"], true], false]);
	assert.deepEqual([Talk.reach(s).play.aloud, Talk.reach(s).met], [false, 6]);
	// The user's own words close what stood open: it is above them, marked.
	s = Talk.follow(s, [...s.beats, b("j2", "9:12"), b("a5", "9:12")], true);
	assert.deepEqual([s.met, s.waiting, Object.keys(s.missed)], [8, [[8]], ["5", "6"]]);
	// After a break in the connection nothing is news.
	s = Talk.follow(s, [...s.beats, b("a6", "9:20")], true, false);
	assert.deepEqual([s.met, s.waiting, s.play, Object.keys(s.missed)], [10, [], null, ["5", "6", "8"]]);
});

test("a reply in several parts is one thing to say, and a replay outlives what arrives", () => {
	const u = b("j1", "9:00"), part = (id, n, more) => b(n ? `${id}#${n}` : id, "9:01", { text: `Part ${n}.`, ...more });
	let s = Talk.follow(Talk.open([u], true), [u, part("live", 0), part("live", 1, { writing: true })], false);
	assert.equal(s.play, null);
	s = Talk.follow(s, [u, part("7", 0), part("7", 1)], false);
	assert.deepEqual(ids(s, s.play.list), ["7", "7#1"]);
	s = Talk.from(s, 0);
	s = Talk.follow(s, [b("a0", "8:00"), ...s.beats, b("a8", "9:05")], true);
	assert.deepEqual([ids(s, s.play.list), s.play.where, s.waiting, s.met], [["j1", "7", "7#1"], "band", [[4]], 4]);
	// On Manual it waits as well, without a sound; in the present it is acted as it is written, and goes on once finished.
	s = Talk.follow(Talk.open([u], false), [u, part("7", 0)], true);
	assert.deepEqual([s.waiting, s.ring], [[[1]], false]);
	s = Talk.follow(Talk.open([u], false), [u, part("live", 0, { writing: true })], false);
	assert.deepEqual([s.play.list, s.play.aloud], [[1], false]);
	const play = Talk.follow(s, [u, part("7", 0)], false).play;
	assert.deepEqual([play.list, play.k], [[1], 0]);
	assert.equal(Talk.follow(Talk.ended(s), [u, part("7", 0)], false).play, null, "not acted twice");
});

test("words are lit where the voice says each sentence is, while it is still being made", () => {
	const text = "The kettle is on. Ada checked the brackets twice today.";
	const part = { text, from: 0, mouth: "333333333333", starts: [0] };
	let subs = Talk.spoken([part]);
	assert.deepEqual(subs.map((s) => s.words), ["The kettle is on.", "Ada checked the brackets twice today."]);
	assert.ok(subs[0].starts.every((t, i, all) => i === 0 || t > all[i - 1]));
	subs = Talk.spoken([{ ...part, mouth: "3".repeat(24) + "00" + "3".repeat(34), starts: [0, 2.15], seconds: 5 }, { text: "Good.", from: 5, mouth: "33", starts: [0], seconds: 0.2 }]);
	assert.ok(Math.abs(subs[1].at - 2.15) < 1 / 12);
	assert.ok(subs[0].starts.at(-1) < 2 && subs[1].starts.at(-1) < 5);
	assert.deepEqual([subs[2].words, subs[2].at, subs[2].until], ["Good.", 5, 5.2]);
	assert.deepEqual(Talk.spoken([]), []);
	assert.equal(Talk.subtitleAt(subs, 5.1).lit, 1);
	assert.deepEqual([Talk.subtitleAt(subs, 1, { at: 1, lit: 3 }), Talk.subtitleAt(subs, 5.1, { at: 1, lit: 3 }).at, Talk.subtitleAt([], 1, { at: 1, lit: 3 }).at], [{ at: 1, lit: 3 }, 2, -1]);
});

test("skipping a line is on to the next, and one that is held stays held", () => {
	const s = Talk.from(Talk.open(history), 5);
	assert.deepEqual([said(s), said(Talk.skip(s, true))], [["c0", "band", "playing", true], ["a3", "band", "playing", true]]);
	assert.deepEqual(said(Talk.skip(Talk.pause(s), true)), ["a3", "band", "paused", true]);
	assert.equal(Talk.skip(Talk.from(s, 7, "paused"), true).play.on, "done", "the newest line is the end of it");
	assert.equal(Talk.skip(Talk.open(history), true).play, null);
});

test("a replay starts at any line and seeks by exchange, held or playing", () => {
	const s = Talk.open([["u", "9:00", "user"], ["j", "9:00", "june"], ["c", "9:30", "clanker"], ["k", "9:30", "june"], ["v", "10:00", "user"], ["w", "10:00", "june"]].map(([id, time, who], i) => ({ id, time, who, text: id, day: i < 2 ? "2026-01-01" : "2026-01-02" })));
	const at = (t) => [t.beats[t.play.list[t.play.k]].id, t.play.on];
	assert.deepEqual(at(Talk.from(s, 3)), ["k", "playing"], "from the line itself, not its exchange's first");
	const held = Talk.pause(Talk.from(s, 3));
	assert.deepEqual([at(Talk.seek(held, -1)), at(Talk.seek(held, 1)), at(Talk.seek(held, "day"))], [["u", "paused"], ["v", "paused"], ["c", "paused"]]);
	assert.equal(Talk.seek(Talk.from(s, 4), 1), null, "nothing is newer than the newest");
	assert.deepEqual([Talk.after(s, 0, -1), Talk.after(s, 5, 0), Talk.dayStart(s, 5)], [-1, 4, 2]);
	assert.equal(Talk.close(held).play, null);
});

test("she holds what she said and showed for five minutes, and the clock runs with the tape", () => {
	const b = { id: "j", who: "june", day: "2026-01-02", time: "9:00", text: "", files: [{ name: "a" }] }, at = (h, m) => new Date(2026, 0, 2, h, m).getTime();
	assert.deepEqual([Talk.fresh(b, at(9, 5)), Talk.fresh(b, at(9, 6)), Talk.fresh(null, 0)], [true, false, false]);
	const s = Talk.open([{ ...b, id: "u", who: "user", files: [{ name: "his" }] }, b, { ...b, id: "k", files: undefined }]);
	assert.deepEqual([0, 1, 2].map((i) => Talk.brought(s, i).map((f) => f.name)), [[], ["a"], ["a"]]);
	assert.deepEqual([Talk.between({ ...b, time: "8:00" }, b, 0.5), Talk.between({ ...b, day: "2026-01-01" }, b, 0.5)], ["8:30", "9:00"]);
});

test("a window that comes up with her news has her say it again, live and in silence", () => {
	const line = (id, who, text) => ({ id, who, text, time: "9:00", day: "2026-12-27" });
	const beats = [line("1", "user", "Is it ready?"), line("2", "june", "It is. Come and see."), { ...line("3", "note", "a task was moved") }];
	const s = Talk.close(Talk.reread(Talk.open(beats, false), beats)), told = Talk.tell(s);
	assert.equal(s.play, null);
	assert.deepEqual([told.play.list, told.play.where, told.play.aloud], [[1], "live", false]);
	assert.equal(Talk.ended(told, false).play, null, "once");
	const mine = Talk.open(beats.slice(0, 1), false);
	assert.equal(Talk.tell(mine), mine, "the user's own words are not hers to say");
});

test("replies arriving while recording wait silently, survive the sent message, and play in order", () => {
	const u1 = b("j1", "15:23"), a1 = b("a1", "15:23"), muse = b("a2", "15:24", { text: "Muse CLI" });
	const u2 = b("j2", "15:24", { text: "Top bar" }), a3 = b("a3", "15:24", { text: "Sent Pax" });
	const u3 = b("j3", "15:25", { text: "Later typed" });
	// Order A: reply arrives while recording, recording ends, then recorded user message echoes, then next reply arrives.
	let s = Talk.open([u1, a1], true);
	s = Talk.follow(s, [u1, a1, muse], false, true, true);
	assert.deepEqual([s.play, s.ring, s.waiting.length, s.met], [null, false, 1, 3], "held silently while recording");
	s = Talk.step(s, s.auto);
	assert.deepEqual([said(s), s.play.held], [["a2", "live", "playing", true], true]);
	s = Talk.follow(s, [u1, a1, muse, u2], false, true, false);
	assert.deepEqual([said(s), s.play.held, s.beats.map((x) => x.id)], [["a2", "live", "playing", true], false, ["j1", "a1", "a2", "j2"]], "recorded message echo does not cut off catch-up");
	s = Talk.follow(s, [u1, a1, muse, u2, a3], false, true, false);
	assert.deepEqual([said(s)[0], s.waiting.length], ["a2", 1], "reply to recorded message queues behind catch-up");
	s = Talk.ended(s, false);
	assert.deepEqual([said(s), s.waiting.length], [["a3", "live", "playing", true], 0]);
	// A later typed message still interrupts an ordinary live reply once the recorded echo has passed.
	assert.equal(Talk.follow(s, [u1, a1, muse, u2, a3, u3], false, true, false).play, null);

	// Order B: recorded user message arrives BEFORE recording finishes; held reply still survives and plays first.
	let t = Talk.open([u1, a1], true);
	t = Talk.follow(t, [u1, a1, muse], false, true, true);
	t = Talk.follow(t, [u1, a1, muse, u2], false, true, true);
	assert.deepEqual([t.play, t.waiting.length, Object.keys(t.missed)], [null, 1, []], "survives recorded message while still transcribing");
	t = Talk.follow(t, [u1, a1, muse, u2, a3], false, true, false);
	assert.deepEqual([said(t)[0], t.waiting.length], ["a2", 1], "plays Meta Muse first, then top-bar reply");
	t = Talk.ended(t, false);
	assert.deepEqual([said(t)[0], t.waiting.length], ["a3", 0]);

	// Manual mode: held while recording, survives sent message, surfaced silently (never spoken unasked).
	let m = Talk.open([u1, a1], false);
	m = Talk.follow(m, [u1, a1, muse], false, true, true);
	assert.deepEqual([m.play, m.ring, m.waiting.length], [null, false, 1]);
	m = Talk.follow(m, [u1, a1, muse, u2], false, true, false);
	assert.deepEqual([said(m), m.waiting.length], [["a2", "live", "playing", false], 0]);

	// Recording while scrolled away: no chime, survives sent message, and reach speaks it aloud on Automatic.
	let w = Talk.open([u1, a1], true);
	w = Talk.follow(w, [u1, a1, muse], true, true, true);
	assert.deepEqual([w.ring, w.waiting.length], [false, 1]);
	w = Talk.follow(w, [u1, a1, muse, u2], true, true, false);
	assert.deepEqual([w.waiting.length, w.play], [1, null]);
	assert.deepEqual(said(Talk.reach(w)), ["a2", "live", "playing", true]);
	// Replaying it manually in Chat clears it from waiting so it is never spoken twice.
	const replayed = Talk.from(w, 2);
	assert.deepEqual([replayed.waiting.length, Object.keys(replayed.held).length], [0, 0]);
});

test("deferring live playback on recording keeps unheard lines and never duplicates a spoken one", () => {
	const u1 = b("j1", "15:23"), c1 = b("c1", "15:24", { text: "Done" }), a1 = b("a1", "15:24", { text: "Nice" }), a2 = b("a2", "15:24", { text: "More" });
	let s = Talk.arrive(Talk.open([u1], true), [c1, a1], false);
	s = Talk.arrive(s, [a2], false);
	assert.deepEqual([said(s)[0], s.waiting.length], ["c1", 1]);
	// Interrupted before any word was heard: keep c1, a1, and queued a2.
	const unheard = Talk.defer(s, true);
	assert.deepEqual([unheard.play, unheard.waiting.map((u) => ids(unheard, u))], [null, [["c1", "a1"], ["a2"]]]);
	// Interrupted after c1 was already being spoken: drop c1 (no duplicate), keep unheard a1 and a2.
	const mid = Talk.defer(s, false);
	assert.deepEqual([mid.play, mid.waiting.map((u) => ids(mid, u))], [null, [["a1"], ["a2"]]]);
	// Single-line reply interrupted mid-speech: nothing duplicated.
	const one = Talk.arrive(Talk.open([u1], true), [a1], false);
	assert.deepEqual(Talk.defer(one, false).waiting, []);
	// Reconnect (!fresh) never replays stale held items.
	const stale = Talk.follow(unheard, [...unheard.beats, b("a3", "15:30")], false, false, false);
	assert.deepEqual([stale.play, stale.waiting.length], [null, 0]);
});

test("a clanker's report goes on when the user's message comes, and June's answer waits for its end", () => {
	const u1 = b("j1", "15:24"), a1 = b("a1", "15:24"), c1 = b("c1", "15:25", { text: "Radio stories reach June now." }), u2 = b("j2", "15:25"), a2 = b("a2", "15:25"), a3 = b("a3", "15:25"), c2 = b("c2", "15:25");
	const now = (s) => [said(s), s.waiting.map((unit) => ids(s, unit)), Object.keys(s.missed)];
	const heard = ["c1", "live", "playing", true];
	const start = Talk.follow(Talk.open([u1, a1], true), [u1, a1, c1], false);
	assert.deepEqual(now(start), [heard, [], []]);
	// Sent before it began and placed after it, the message leaves it be; June's words are written meanwhile, and then wait.
	let s = Talk.follow(start, [u1, a1, c1, u2], false);
	assert.deepEqual([now(s), ids(s, s.scene), s.met], [[heard, [], []], ["c1"], 4]);
	s = Talk.follow(s, [u1, a1, c1, u2, b("live", "15:25", { writing: true })], false);
	assert.deepEqual(now(s), [heard, [], []]);
	s = Talk.follow(s, [u1, a1, c1, u2, a2], false);
	assert.deepEqual(now(s), [heard, [["a2"]], []]);
	s = Talk.ended(s, false);
	assert.deepEqual([now(s), ids(s, s.scene)], [[["a2", "live", "playing", true], [], []], ["j2", "a2"]]);
	assert.equal(Talk.ended(s, false).play, null, "each is said once");
	// Held by the reader it stays held, and skipped it gives way at once.
	const held = Talk.follow(Talk.pause(start), [u1, a1, c1, u2, a2], false);
	assert.deepEqual([said(held)[2], held.waiting.length], ["paused", 1]);
	assert.equal(said(Talk.skip(Talk.follow(start, [u1, a1, c1, u2, a2], false), false))[0], "a2");
	// One whose turn had not come is still said, before June's answer: read in one go with the message, behind another, or behind June.
	s = Talk.follow(Talk.open([u1, a1], true), [u1, a1, c1, u2], false);
	assert.deepEqual(now(s), [heard, [], []]);
	s = Talk.follow(Talk.follow(start, [u1, a1, c1, c2], false), [u1, a1, c1, c2, u2, a2], false);
	assert.deepEqual(now(s), [heard, [["c2"], ["a2"]], []]);
	s = Talk.follow(Talk.follow(Talk.open([u1], true), [u1, a1], false), [u1, a1, c1], false);
	assert.equal(said(s)[0], "a1");
	assert.deepEqual(now(Talk.follow(s, [u1, a1, c1, u2], false)), [heard, [], []], "June's own words still give way to the user's");
	// June's own that waited behind it are above the message, marked, as before.
	s = Talk.follow(Talk.follow(start, [u1, a1, c1, a3], false), [u1, a1, c1, a3, u2], false);
	assert.deepEqual(now(s), [heard, [], ["3"]]);
	// Elsewhere, the user's message still closes what waited; and after a break nothing goes on.
	s = Talk.follow(Talk.follow(Talk.open([u1, a1], true), [u1, a1, c1], true), [u1, a1, c1, u2], true);
	assert.deepEqual(now(s), [null, [], ["2"]]);
	assert.equal(Talk.follow(start, [u1, a1, c1, u2], false, false).play, null);
	// On Manual one the reader asked to hear goes on too.
	s = Talk.pause(Talk.tell(Talk.open([u1, a1, c1], false)));
	assert.deepEqual(said(Talk.follow(s, [u1, a1, c1, u2, a2], false)), heard);
});
