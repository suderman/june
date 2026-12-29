import assert from "node:assert/strict";
import { test } from "node:test";
import { cutSlides } from "../src/slides.ts";
import { corner, frame, loop, slideAt, slidesOf } from "../desktop/slides.mjs";
import { subtitles } from "../desktop/stage-talk.mjs";

const word = (text, at) => text.slice(at).split(/\s/)[0];

test("cues leave June's words as if they had never been there, and say where each picture comes up", () => {
	const { text, slides } = cutSlides("Two sheds. [[slide:1]] The first is dry. [[slide:2 zoom 10,20,30,40]] The second leaks here[[slide:2 mark 50, 50, 80, 10]], at the seam. [[slide:off]] Which one?");
	assert.equal(text, "Two sheds. The first is dry. The second leaks here, at the seam. Which one?");
	assert.deepEqual(slides.map((s) => [s.n, s.how, s.box]), [[1, undefined, undefined], [2, "zoom", [10, 20, 30, 40]], [2, "mark", [50, 50, 50, 10]], [undefined, undefined, undefined]]);
	assert.deepEqual([0, 1, 3].map((i) => word(text, slides[i].at)), ["The", "The", "Which"]);
	const lines = cutSlides("[[slide:1]]\n\nFirst.\n\n[[slide:2]]\n\nSecond.\n[[slide:off]]");
	assert.equal(lines.text.trimEnd(), "First.\n\nSecond.");
	assert.deepEqual(lines.slides.map((s) => word(lines.text, s.at)), ["First.", "Second.", ""]);
});

test("a cue that makes no sense is taken out all the same, and other links are left", () => {
	assert.deepEqual(cutSlides("See [[slide:]] this [[slide:3 zoom here]] now."), { text: "See this now.", slides: [{ at: 9, n: 3 }] });
	assert.deepEqual(cutSlides("[[slide:cut list 2.png mark 1,2,3,4]] So.").slides, [{ at: 0, name: "cut list 2.png", how: "mark", box: [1, 2, 3, 4] }]);
	const link = "[[https://example.com/slide][the slide]] and [[id:4]]";
	assert.deepEqual(cutSlides(link), { text: link, slides: [] });
});

test("while she writes, a cue half there is never seen", () => {
	const whole = "Look. [[slide:2 zoom 10,20,30,40]] There.";
	for (let i = 7; i <= whole.length; i++) assert.doesNotMatch(cutSlides(whole.slice(0, i), true).text, /\[|slide|zoom|\]/, whole.slice(0, i));
	assert.equal(cutSlides("Look [", false).text, "Look [");
});

const pictures = (n) => Array.from({ length: n }, (_, i) => ({ name: `${i}.png`, preview: "picture", url: `u${i}` }));
const plans = { name: "plans.pdf", preview: "pdf", url: "p" };

test("slides count her pictures only, and come up with the word they stand before, heard or read", () => {
	const { text, slides } = cutSlides("Two sheds. [[slide:1]] The first is dry and tall. [[slide:2]] The second one leaks. [[slide:9]] [[slide:off]] Which do you want?");
	const beat = { id: "1", who: "june", text, slides };
	const list = slidesOf(beat, [plans, ...pictures(2)]);
	assert.deepEqual(list.map((s) => [s.word, s.file]), [[2, 1], [8, 2], [12, -1]]);
	const named = (name) => slidesOf({ ...beat, slides: [{ at: 0, name }] }, [plans, ...pictures(2)]).map((s) => s.file);
	assert.deepEqual([named("1.png"), named("plans.pdf"), named("gone.png")], [[2], [], []]);
	const cues = subtitles(text, null, 24);
	const seen = cues.map((_, at) => slideAt(list, cues, { at, lit: -1 }));
	assert.deepEqual([...new Set(seen)], [-1, 0, 1, 2].filter((i) => seen.includes(i)));
	assert.ok(seen.includes(0) && seen.includes(1) && seen.at(-1) === 2, JSON.stringify([cues.map((c) => c.words), seen]));
	assert.deepEqual([0, 1, 2, 3].map((lit) => slideAt(list, [{ words: text }], { at: 0, lit })), [-1, -1, 0, 0]);
	assert.equal(slideAt(list, cues, { at: -1, lit: -1 }), -1);
});

test("an older reply shares its sentences among the pictures that came with it", () => {
	const of = (text, n, more = {}) => slidesOf({ who: "june", text, files: pictures(n), ...more }, pictures(n)).map((s) => [s.word, s.file]);
	assert.deepEqual(of("Here they are. The first is dry. The second leaks. Which one?", 2), [[3, 0], [7, 1], [10, -1]]);
	assert.deepEqual(of("Here it is. It leaks.", 1), [[3, 0]]);
	assert.deepEqual(of("The new shed", 1), [[0, 0]]);
	const many = of("All five of them are here for you now. Have a look.", 5);
	assert.deepEqual(many.map((s) => s[1]), [0, 1, 2, 3, 4]);
	assert.ok(many.every((s, i) => i === 0 || s[0] > many[i - 1][0]), JSON.stringify(many));
	assert.deepEqual(of("Here it is. It leaks.", 1, { writing: true }), []);
	assert.deepEqual(slidesOf({ who: "june", text: "And another thing." }, pictures(2)), []);
	assert.deepEqual(slidesOf({ who: "user", text: "Here. Look.", files: pictures(1) }, pictures(1)), []);
});

test("a picture stands whole over the words, and moves in without a bare edge", () => {
	const at = (slide, w = 411, h = 490) => frame({ box: null, how: "", ...slide }, 1600, 1000, w, h, 52, 22);
	const whole = at({});
	assert.ok(whole.x >= 12 && whole.x + whole.w <= 399.5 && whole.y >= 12 && whole.y + whole.h <= 490 - 52 - 66, JSON.stringify(whole));
	const near = at({ how: "zoom", box: [80, 80, 20, 20] });
	assert.ok(near.w > whole.w * 2 && Math.abs(near.x + near.w - 399) < 1, JSON.stringify(near));
	const box = [near.x + near.w * 0.8, near.x + near.w];
	assert.ok(box[0] >= 0 && box[1] <= 411, JSON.stringify(box));
	const mark = at({ how: "mark", box: [40, 40, 10, 10] });
	assert.ok(mark.ring && mark.w <= whole.w * 1.71 && near.ring === null);
	const drawn = loop(mark.ring);
	assert.ok(drawn.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)) && drawn.length > 40);
	const wide = at({ how: "mark", box: [18, 20, 56, 10] }), ends = loop(wide.ring).map((p) => p.x);
	assert.ok(Math.min(...ends) > 0 && Math.max(...ends) < 411, "a ring round something wide stays in sight");
	const side = (slide, pw = 1600, ph = 1000) => { const f = frame({ box: null, how: "", ...slide }, pw, ph, 411, 490, 52, 22), c = corner(f, 411, 490, 52, 22); return `${c.y < 200 ? "top" : "low"} ${c.x > 200 ? "right" : "left"}`; };
	assert.equal(side({}), "top right"); assert.equal(side({ how: "zoom", box: [66, 31, 12, 44] }), "top right");
	assert.equal(side({ how: "mark", box: [70, 2, 29, 20] }), "top left");
});
