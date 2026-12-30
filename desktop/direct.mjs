// The living comic's director, shared by the desktop and the phone (android/js/living.mjs): how close the camera stands,
// what June does while she works, and what she gets up to when nobody is talking. Drawing is Stage.qml's and
// LivingComic.kt's; the acting of a line is stage.mjs. Jon, 2026-12-28: cuts with meaning, and an idle June who is a goof
// and never takes herself too seriously.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** The least time between two cuts, in seconds. A cut wanted sooner waits for the next line or the next thing she does. */
export const CUT_EVERY = 7;

/** How far a drawing goes down from the middle of her face, and how tall all of her is, in faces. */
const below = (spec) => ((spec.figure ? spec.figure[1] + spec.figure[3] : 1) - spec.face[1] - spec.face[3] / 2) / spec.face[3];
const above = (spec) => (spec.face[1] + spec.face[3] / 2 - (spec.figure ? spec.figure[1] : 0)) / spec.face[3];

/**
 * Where her face is and how large, for SHOT of the drawing SPEC on a `w` by `h` stage laid out as PLACE (stage.mjs
 * layout), the media keys on its lowest `foot`. `zoom` and `blur` are the room's. Only the shot and the drawing decide,
 * never how much is said. A shot the drawing cannot fill comes as close as it needs to. On a low stage the subtitles
 * push her up out of the picture, so while QUIET, with nothing said, she stands clear of them and nothing is a close-up.
 *   anchor  head and shoulders, where she is most of the time
 *   close   her face, for something that hits her
 *   waist   her hands and what is in them
 *   full    all of her, her boots behind the media keys
 *   two     her and a clanker
 */
export function frame(shot, spec, place, w, h, foot, quiet) {
	const anchor = { shot: "anchor", face: place.face, faceX: place.faceX, faceY: quiet ? place.freeY : place.faceY, zoom: 1.06, blur: 0.22 };
	if (!spec) return anchor;
	if (shot === "close" && quiet && place.freeY > place.faceY) return anchor;
	if (shot === "close") {
		const face = Math.min(place.face * 1.4, w * 0.62, h * 0.5);
		return { shot, face, faceX: w * 0.53, faceY: Math.min(Math.max(h * 0.44, face * 0.72), place.slot.y - face * 0.42), zoom: 1.24, blur: 0.4 };
	}
	if (shot === "full" && spec.tall) {
		const room = h - foot + 10 - Math.max(10, h * 0.03), face = Math.min(place.face * 0.7, room / (above(spec) + below(spec)));
		return { shot, face, faceX: w * 0.54, faceY: h - foot + 10 - below(spec) * face, zoom: 1, blur: 0.1 };
	}
	if (shot === "waist" || shot === "full" || shot === "two") {
		const top = Math.max(12, h * 0.05), want = place.face * (shot === "two" ? 0.78 : 0.66);
		// The foot of the drawing stays below the foot of the stage: h = top + (above + below) * face at the least.
		const face = clamp(want, Math.min(place.face, (h - top + 4) / (above(spec) + below(spec))), place.face);
		return { shot: shot === "full" ? "waist" : shot, face, faceX: w * (shot === "two" ? 0.66 : 0.55), faceY: Math.max(top + above(spec) * face, h + 4 - below(spec) * face), zoom: 1.02, blur: 0.16 };
	}
	return anchor;
}

// Faces that are a jump from her usual one, and those that are all in her hands and stance.
const HITS = ["surprised", "indignant", "confused"];
const BIG = ["cheering", "laughing", "exasperated", "delighted", "bashful", "smug", "pout"];

/** The shot a line is said in: BEAT with the expression of its drawing, whether a clanker is beside her (CREW), for whom she steps aside, and what was SHOWN before it. */
export function shotOf(beat, spec, crew, before) {
	if (!beat) return "anchor";
	if (crew || beat.who === "clanker") return "two";
	if (beat.who !== "june") return "anchor";
	const mood = spec ? spec.expression : "", was = before ? before.expression : "";
	if (mood === was) return "anchor";
	if (beat.beat === "jolt" || HITS.indexOf(mood) >= 0) return "close";
	if (BIG.indexOf(mood) >= 0) return spec.tall ? "full" : "waist";
	return "anchor";
}
/** Whether a cut to `to` may be made now, `at` seconds after the last one. Going back to the anchor shot is always allowed, and so is making room for a clanker. */
export const mayCut = (from, to, at) => from !== to && (to === "anchor" || to === "two" || at >= CUT_EVERY);

// ---- At work ----
const WORK = [
	[/\b(search|look|find|read|check|dig|brows|sift|history|file|recall|mail|calendar)/i, [["working-digging-files-front-s66008", "waist"], ["working-digging-files-left-s66006", "waist"], ["curious-standing-finger-at-lip", "full"]]],
	[/\b(writ|typ|cod|edit|build|fix|test|run|tidy|updat|sav|org)/i, [["working-typing-laptop", "waist"], ["working-writing-notes-front", "waist"], ["determined-sleeve-adjust-front-s73004", "waist"], ["working-typing-laptop", "close"]]],
	[/\b(ask|send|sent|tell|call|dispatch|queue|clanker|worker|hand|phone|agent)/i, [["idle-headset-adjust-front", "waist"], ["curious-listening-earcup-front", "anchor"], ["explaining-standing-compact-clipboard-left", "full"]]],
];
const PONDER = [["thinking-finger-tapping", "anchor"], ["thoughtful-pen", "waist"], ["working-writing-notes-front", "waist"], ["curious-standing-finger-at-lip", "full"], ["idle-listening-earcup-front", "waist"]];
/** Seconds at one piece of work before she shifts to the next. */
export const WORK_EVERY = 14;
/** What she does at work on WORDS, the Nth time she shifts: { pose, shot }, from the drawings there are. */
export function workOf(words, n, poses) {
	let list = PONDER;
	for (const [test, does] of WORK) if (test.test(words)) { list = does; break; }
	const have = list.filter(([pose]) => Boolean(poses[pose]));
	if (have.length === 0) return null;
	const [pose, shot] = have[n % have.length];
	return { pose, shot };
}

// ---- With nothing to do ----
/**
 * Her routines, each a small gag with a payoff. A step is a drawing (`pose`), a shot, and how long it lasts (`s`), with:
 *   cut      how it comes: "blink" (behind her eyes closing), "snap" (at once, with a hop), or "same" (the drawing stays)
 *   from,to  where she comes in from and goes out to: "left", "right" or "below", out of the picture
 *   eyes     "half" or "shut" all through it, where the drawing has such eyes
 *   nod      how far her head sinks by the end of it, 0 to 1
 *   mark     a mark beside her head, of the marks there are
 * `late` ones are for the small hours or a long quiet; `needs` other drawings than the steps name.
 */
export const GAGS = {
	// She nods off on her feet, twice, wakes with a start, and it never happened.
	doze: { late: true, steps: [
		{ pose: "idle-attentive", shot: "anchor", s: 2.4, cut: "blink", eyes: "half", nod: 0.35 },
		{ pose: "idle-attentive", shot: "anchor", s: 1.1, cut: "same", nod: 0 },
		{ pose: "idle-attentive", shot: "close", s: 5.5, cut: "same", eyes: "shut", nod: 1, mark: "sleep" },
		{ pose: "surprised-startled-front", shot: "close", s: 1.5, cut: "snap" },
		{ pose: "idle-attentive-glance-left-front", shot: "anchor", s: 2.2, cut: "blink" },
		{ pose: "smug-eyes-closed-grin-front", shot: "anchor", s: 2.6, cut: "blink" },
	] },
	// She goes for coffee and leaves you with the room.
	coffee: { steps: [
		{ pose: "exasperated-weary-sigh-front", shot: "anchor", s: 2.4, cut: "blink" },
		{ pose: "idle-standing-arms-loosely-folded-left", shot: "waist", s: 1.6, cut: "snap", to: "left" },
		{ pose: "content-holding-mug", shot: "waist", s: 0.1, cut: "same", hidden: 3.2 },
		{ pose: "content-holding-mug", shot: "waist", s: 5, cut: "snap", from: "left" },
		{ pose: "wry-mug-toast", shot: "waist", s: 3.4, cut: "blink" },
	] },
	// Up from behind the keys, to see whether you are still there.
	peek: { steps: [
		{ pose: "curious-head-tilt-front", shot: "anchor", s: 1, cut: "same", to: "below" },
		{ pose: "curious-head-tilt-front", shot: "close", s: 0.1, cut: "same", hidden: 1.8 },
		{ pose: "idle-attentive", shot: "close", s: 3.6, cut: "snap", from: "below" },
		{ pose: "wry-playful-wink-front", shot: "close", s: 2.4, cut: "blink" },
	] },
	// Caught admiring her nails.
	nails: { steps: [
		{ pose: "smug-standing-nail-inspect-left", shot: "waist", s: 6, cut: "blink" },
		{ pose: "smug-standing-nail-inspect-left", shot: "close", s: 4, cut: "same" },
		{ pose: "surprised-startled-front", shot: "anchor", s: 1.3, cut: "snap" },
		{ pose: "working-typing-laptop", shot: "waist", s: 4.5, cut: "snap" },
	] },
	// A victory over nothing at all, and then she remembers she is not alone.
	victory: { steps: [
		{ pose: "determined-small-fist", shot: "anchor", s: 2.2, cut: "blink" },
		{ pose: "cheering-standing-arms-up", shot: "full", s: 2.8, cut: "snap" },
		{ pose: "idle-attentive-glance-left-front", shot: "anchor", s: 1.6, cut: "blink" },
		{ pose: "bashful-standing-downcast-clasp", shot: "waist", s: 3.4, cut: "blink" },
	] },
	// She twirls her hair, thinks of something, and loses it.
	twirl: { steps: [
		{ pose: "curious-standing-hair-twirl-front", shot: "waist", s: 6, cut: "blink" },
		{ pose: "delighted-bright-smile-front", shot: "close", s: 1.8, cut: "snap" },
		{ pose: "confused-puzzled-front", shot: "close", s: 2.4, cut: "blink" },
		{ pose: "exasperated-standing-shrug-front", shot: "full", s: 3, cut: "blink" },
	] },
	// A very serious staring contest, which she loses.
	stare: { steps: [
		{ pose: "serious-calm-report-front", shot: "anchor", s: 3, cut: "blink" },
		{ pose: "serious-calm-report-front", shot: "close", s: 3.4, cut: "same" },
		{ pose: "laughing-head-back", shot: "waist", s: 3, cut: "snap" },
		{ pose: "laughing-soft-chuckle-front", shot: "anchor", s: 2.4, cut: "blink" },
	] },
	// Lost in the files, and rather pleased with what she finds, whatever it was.
	filing: { steps: [
		{ pose: "working-digging-files-front-s66008", shot: "waist", s: 4.5, cut: "blink" },
		{ pose: "working-digging-files-left-s66006", shot: "waist", s: 3.5, cut: "blink" },
		{ pose: "smug-pleased-smirk-front", shot: "anchor", s: 2.6, cut: "blink" },
	] },
	// A great sulk about how quiet it is.
	sulk: { steps: [
		{ pose: "pout-standing-looking-away-left", shot: "waist", s: 4, cut: "blink" },
		{ pose: "idle-attentive-glance-left-front", shot: "anchor", s: 1.4, cut: "blink" },
		{ pose: "pout-reluctant-front", shot: "close", s: 3, cut: "blink" },
		{ pose: "wry-knowing-smile-front", shot: "anchor", s: 2.4, cut: "blink" },
	] },
	// Music only she can hear, enjoyed until she catches you looking.
	groove: { steps: [
		{ pose: "curious-listening-earcup-front", shot: "anchor", s: 2.4, cut: "blink" },
		{ pose: "warm-contented-eyes-closed-front", shot: "anchor", s: 6.2, cut: "blink", move: "groove", mark: "note" },
		{ pose: "smug-eyes-closed-grin-front", shot: "waist", s: 5.2, cut: "same", move: "groove", mark: "note" },
		{ pose: "surprised-startled-front", shot: "close", s: 1.2, cut: "snap", mark: "bang" },
		{ pose: "bashful-shy-smile-front", shot: "anchor", s: 3, cut: "blink", mark: "sweat" },
	] },
	// She remembers a joke, fails to keep it in, and will not say what it was.
	joke: { steps: [
		{ pose: "serious-calm-report-front", shot: "anchor", s: 1.8, cut: "blink" },
		{ pose: "smug-pleased-smirk-front", shot: "anchor", s: 1.5, cut: "blink", move: "tremble" },
		{ pose: "laughing-soft-chuckle-front", shot: "anchor", s: 2.4, cut: "snap", move: "giggle" },
		{ pose: "laughing-standing-head-back", shot: "full", s: 3, cut: "snap", move: "giggle", mark: "laugh" },
		{ pose: "serious-standing-level-gaze", shot: "waist", s: 2.6, cut: "blink" },
	] },
	// A tune-up of the headset that finds something wrong with it, and then with her.
	headset: { steps: [
		{ pose: "idle-headset-adjust-front", shot: "anchor", s: 3, cut: "blink" },
		{ pose: "idle-listening-earcup-front", shot: "close", s: 2.6, cut: "blink", mark: "dots" },
		{ pose: "confused-puzzled-front", shot: "close", s: 2, cut: "blink", mark: "what" },
		{ pose: "exasperated-facepalm", shot: "waist", s: 2.8, cut: "snap" },
	] },
	// Practising her entrance: three tries at a wave, each with less dignity.
	entrance: { steps: [
		{ pose: "warm-standing-small-wave-front", shot: "waist", s: 0.7, cut: "same", to: "right" },
		{ pose: "smug-standing-arms-folded-grin", shot: "waist", s: 2.6, cut: "snap", from: "right" },
		{ pose: "smug-standing-arms-folded-grin", shot: "waist", s: 0.7, cut: "same", to: "right" },
		{ pose: "delighted-standing-manic-front", shot: "waist", s: 2.2, cut: "snap", from: "left", move: "bounce" },
		{ pose: "delighted-standing-manic-front", shot: "waist", s: 0.7, cut: "same", to: "left" },
		{ pose: "warm-standing-small-wave-front", shot: "waist", s: 3, cut: "snap", from: "below" },
	] },
	// Detective June. The case is that something moved.
	snoop: { steps: [
		{ pose: "skeptical-raised-eyebrow", shot: "anchor", s: 2.4, cut: "blink" },
		{ pose: "wry-standing-side-glance-left", shot: "waist", s: 2.6, cut: "blink", mark: "dots" },
		{ pose: "skeptical-doubtful-front", shot: "close", s: 2.6, cut: "snap" },
		{ pose: "curious-standing-lean-front", shot: "waist", s: 3, cut: "blink", move: "sway", mark: "what" },
		{ pose: "wry-standing-arms-folded-front", shot: "waist", s: 2.8, cut: "blink" },
	] },
	// A pep talk to nobody, delivered with everything she has.
	pep: { steps: [
		{ pose: "determined-sleeve-adjust-front-s73004", shot: "waist", s: 2.6, cut: "blink" },
		{ pose: "determined-hands-on-hips", shot: "full", s: 2.8, cut: "snap" },
		{ pose: "determined-standing-small-fist", shot: "waist", s: 2.4, cut: "snap", move: "bounce" },
		{ pose: "cheering-triumphant-front", shot: "anchor", s: 2.2, cut: "snap", mark: "bang" },
		{ pose: "wry-folded-front-s72002", shot: "anchor", s: 2.4, cut: "blink" },
	] },
	// Trying on expressions like hats.
	faces: { steps: [
		{ pose: "surprised-hands-up-front", shot: "anchor", s: 1, cut: "snap" },
		{ pose: "smug-chin-on-hand-left", shot: "anchor", s: 1, cut: "snap" },
		{ pose: "indignant-huffy-front", shot: "anchor", s: 1, cut: "snap" },
		{ pose: "bashful-shy-smile-front", shot: "anchor", s: 1, cut: "snap" },
		{ pose: "skeptical-raised-eyebrow", shot: "close", s: 1, cut: "snap" },
		{ pose: "pout-reluctant-front", shot: "close", s: 1, cut: "snap" },
		{ pose: "laughing-cheek-side-front", shot: "anchor", s: 3, cut: "snap", move: "giggle", mark: "laugh" },
	] },
	// She toasts you, sips, and it was empty.
	empty: { steps: [
		{ pose: "content-standing-mug", shot: "waist", s: 3.4, cut: "blink" },
		{ pose: "wry-standing-mug-toast", shot: "waist", s: 2.4, cut: "blink" },
		{ pose: "content-holding-mug", shot: "close", s: 2, cut: "blink" },
		{ pose: "confused-puzzled-front", shot: "close", s: 1.8, cut: "snap", mark: "what" },
		{ pose: "pout-standing-folded-front", shot: "waist", s: 3, cut: "blink" },
	] },
	// An idea arrives, is wonderful, and is examined.
	idea: { steps: [
		{ pose: "curious-standing-finger-at-lip", shot: "waist", s: 3, cut: "blink", mark: "dots" },
		{ pose: "surprised-hands-up-front", shot: "close", s: 1.2, cut: "snap", mark: "bulb" },
		{ pose: "delighted-standing-clasped", shot: "waist", s: 2.4, cut: "snap", move: "bounce" },
		{ pose: "thoughtful-pen", shot: "anchor", s: 2.8, cut: "blink" },
		{ pose: "exasperated-standing-cringe-front", shot: "waist", s: 2.8, cut: "snap", mark: "sweat" },
	] },
	// A compliment, imagined, and taken very well.
	flattered: { steps: [
		{ pose: "curious-head-tilt", shot: "anchor", s: 1.8, cut: "blink", mark: "what" },
		{ pose: "surprised-startled-front", shot: "anchor", s: 1.1, cut: "snap" },
		{ pose: "bashful-standing-flustered-front", shot: "waist", s: 3, cut: "snap", move: "sway", mark: "heart" },
		{ pose: "smug-chin-on-hand-left", shot: "close", s: 2.8, cut: "blink", mark: "sparkle" },
	] },
	// Something flies past, and she is brave about it.
	fly: { steps: [
		{ pose: "idle-attentive-glance-left-front", shot: "anchor", s: 1.4, cut: "blink" },
		{ pose: "curious-head-tilt-front", shot: "close", s: 1.4, cut: "blink", move: "sway" },
		{ pose: "surprised-standing-hands-up-front", shot: "full", s: 1.8, cut: "snap", move: "tremble", mark: "bang" },
		{ pose: "surprised-standing-hands-up-front", shot: "full", s: 0.6, cut: "same", to: "below" },
		{ pose: "surprised-standing-hands-up-front", shot: "waist", s: 0.1, cut: "same", hidden: 1.8 },
		{ pose: "wry-folded-front-s72004", shot: "anchor", s: 3, cut: "snap", from: "below" },
	] },
	// Paperwork, taken seriously for as long as it lasts.
	clipboard: { steps: [
		{ pose: "explaining-standing-clipboard-front", shot: "full", s: 3, cut: "blink" },
		{ pose: "explaining-standing-compact-clipboard-left", shot: "waist", s: 3, cut: "blink" },
		{ pose: "skeptical-standing-raised-eyebrow", shot: "waist", s: 2.2, cut: "blink" },
		{ pose: "exasperated-standing-shrug-front", shot: "full", s: 2.4, cut: "snap" },
		{ pose: "wry-playful-wink-front", shot: "close", s: 2, cut: "blink" },
	] },
	// An argument with herself. She loses, and is gracious.
	argue: { steps: [
		{ pose: "indignant-standing-huff", shot: "waist", s: 2.2, cut: "blink" },
		{ pose: "skeptical-doubtful-front", shot: "anchor", s: 1.8, cut: "snap" },
		{ pose: "indignant-huffy-front", shot: "close", s: 1.8, cut: "snap", move: "tremble" },
		{ pose: "confused-standing-hand-at-head", shot: "waist", s: 2.2, cut: "blink", mark: "dots" },
		{ pose: "gentle-standing-hand-over-heart", shot: "waist", s: 3, cut: "blink" },
	] },
	// Posing for a portrait nobody is painting.
	portrait: { steps: [
		{ pose: "idle-standing-attentive", shot: "full", s: 2, cut: "blink" },
		{ pose: "gentle-standing-hands-clasped", shot: "full", s: 2, cut: "snap" },
		{ pose: "smug-standing-arms-folded-grin", shot: "full", s: 2, cut: "snap" },
		{ pose: "smug-standing-nail-inspect-left", shot: "full", s: 2, cut: "snap", mark: "sparkle" },
		{ pose: "delighted-standing-manic-front", shot: "close", s: 1.8, cut: "snap" },
		{ pose: "bashful-shy-smile-front", shot: "anchor", s: 2.4, cut: "blink" },
	] },
	// Finger guns, and the regret that follows.
	guns: { steps: [
		{ pose: "wry-knowing-smile-front", shot: "anchor", s: 1.6, cut: "blink" },
		{ pose: "playful-wink-pointing", shot: "waist", s: 2.6, cut: "snap", mark: "sparkle" },
		{ pose: "idle-attentive", shot: "anchor", s: 1.6, cut: "blink" },
		{ pose: "exasperated-standing-cringe-front", shot: "waist", s: 2.6, cut: "snap", mark: "sweat" },
	] },
	// Listening at the wall for gossip.
	gossip: { steps: [
		{ pose: "curious-listening-fresh-m", shot: "waist", s: 3.4, cut: "blink", mark: "dots" },
		{ pose: "surprised-startled-front", shot: "close", s: 1.4, cut: "snap", mark: "bang" },
		{ pose: "laughing-cheek-side-front", shot: "anchor", s: 2.4, cut: "blink", move: "giggle" },
		{ pose: "idle-attentive-neutral-front", shot: "anchor", s: 2.2, cut: "blink" },
	] },
	// Melodrama: she is alone, forever, or for nearly a minute.
	drama: { steps: [
		{ pose: "exasperated-weary-sigh-front", shot: "anchor", s: 2.2, cut: "blink" },
		{ pose: "pout-hurt-lean-front-s72003", shot: "waist", s: 3, cut: "blink", move: "sway" },
		{ pose: "exasperated-standing-facepalm", shot: "full", s: 2.6, cut: "snap" },
		{ pose: "idle-attentive-glance-left-front", shot: "close", s: 1.4, cut: "blink" },
		{ pose: "laughing-soft-chuckle-front", shot: "anchor", s: 2.4, cut: "snap", move: "giggle" },
	] },
	// She brings you one as well.
	kind: { steps: [
		{ pose: "warm-hands-clasped", shot: "anchor", s: 2.4, cut: "blink" },
		{ pose: "warm-hands-clasped", shot: "waist", s: 0.7, cut: "same", to: "right" },
		{ pose: "gentle-offering-mug-front", shot: "waist", s: 0.1, cut: "same", hidden: 2.6 },
		{ pose: "gentle-offering-mug-front", shot: "waist", s: 4, cut: "snap", from: "right" },
		{ pose: "content-holding-mug", shot: "waist", s: 2.6, cut: "blink" },
		{ pose: "smug-eyes-closed-grin-front", shot: "close", s: 2.4, cut: "blink" },
	] },
	// Found asleep at her post in the morning, by whoever is up first. Coffee is offered at once.
	morning: { early: true, late: true, steps: [
		{ pose: "idle-attentive", shot: "close", s: 4.6, cut: "blink", eyes: "shut", nod: 1, mark: "sleep" },
		{ pose: "surprised-startled-front", shot: "close", s: 1.2, cut: "snap", mark: "bang" },
		{ pose: "warm-standing-small-wave-front", shot: "full", s: 3, cut: "snap" },
		{ pose: "gentle-offering-mug-front", shot: "waist", s: 4.4, cut: "blink" },
		{ pose: "wry-playful-wink-front", shot: "close", s: 2, cut: "blink" },
	] },
	// Disco, by somebody who has only read about it.
	disco: { steps: [
		{ pose: "smug-eyes-closed-grin-front", shot: "anchor", s: 1.8, cut: "blink", move: "groove", mark: "note" },
		{ pose: "idle-disco-point-front", shot: "waist", s: 1.8, cut: "snap", move: "groove" },
		{ pose: "idle-twirls-front", shot: "waist", s: 1.8, cut: "snap", move: "sway", mark: "note", say: "laugh" },
		{ pose: "idle-disco-point-front", shot: "close", s: 1.8, cut: "snap", mark: "sparkle" },
		{ pose: "idle-dances-badly-front", shot: "waist", s: 3, cut: "snap", move: "groove", mark: "note" },
		{ pose: "confused-standing-hand-at-head", shot: "waist", s: 2.4, cut: "blink" },
	] },
	// She is extremely cool, for about eight seconds.
	cool: { steps: [
		{ pose: "idle-too-cool-shades-front", shot: "waist", s: 3.4, cut: "snap" },
		{ pose: "idle-too-cool-shades-front", shot: "close", s: 2.8, cut: "same", mark: "sparkle" },
		{ pose: "wry-playful-wink-front", shot: "close", s: 1.8, cut: "blink" },
		{ pose: "laughing-soft-chuckle-front", shot: "anchor", s: 2.4, cut: "snap", move: "giggle" },
	] },
	// The duck has heard the whole problem and has nothing to add.
	consult: { steps: [
		{ pose: "confused-puzzled-front", shot: "anchor", s: 2, cut: "blink", mark: "dots" },
		{ pose: "idle-consults-duck-left", shot: "waist", s: 4.6, cut: "blink" },
		{ pose: "idle-consults-duck-left", shot: "close", s: 2.4, cut: "same", mark: "dots" },
		{ pose: "surprised-hands-up-front", shot: "anchor", s: 1.4, cut: "snap", mark: "bulb" },
		{ pose: "working-writing-notes-front", shot: "waist", s: 3.4, cut: "snap" },
	] },
	// On the case. The case is you.
	detective: { steps: [
		{ pose: "skeptical-raised-eyebrow", shot: "anchor", s: 1.8, cut: "blink" },
		{ pose: "idle-magnifying-glass-front", shot: "waist", s: 2.8, cut: "blink" },
		{ pose: "idle-magnifying-glass-front", shot: "close", s: 3, cut: "same", mark: "what" },
		{ pose: "wry-knowing-smile-front", shot: "anchor", s: 2.4, cut: "blink" },
	] },
	// Lunch, interrupted.
	noodles: { steps: [
		{ pose: "idle-slurps-noodles-front", shot: "waist", s: 3.6, cut: "blink" },
		{ pose: "idle-slurps-noodles-front", shot: "close", s: 2, cut: "same", mark: "bang" },
		{ pose: "bashful-shy-smile-front", shot: "anchor", s: 2.4, cut: "blink", mark: "sweat" },
	] },
	// It gets bigger than she planned.
	gum: { steps: [
		{ pose: "idle-attentive-neutral-front", shot: "anchor", s: 1.8, cut: "blink" },
		{ pose: "idle-bubblegum-front", shot: "waist", s: 2.8, cut: "snap" },
		{ pose: "idle-bubblegum-front", shot: "close", s: 1.8, cut: "same", move: "tremble" },
		{ pose: "surprised-startled-front", shot: "close", s: 1.2, cut: "snap", mark: "bang" },
		{ pose: "idle-attentive-glance-left-front", shot: "anchor", s: 1.8, cut: "blink" },
	] },
	// Wrapped up warm, and not available for comment.
	burrito: { steps: [
		{ pose: "idle-attentive", shot: "anchor", s: 1.8, cut: "blink", eyes: "half" },
		{ pose: "idle-blanket-burrito-front", shot: "waist", s: 5, cut: "blink" },
		{ pose: "idle-blanket-burrito-front", shot: "anchor", s: 4, cut: "same", mark: "heart" },
	] },
	// A party of one. She is not sure it is going well.
	party: { steps: [
		{ pose: "idle-party-hat-front", shot: "waist", s: 5, cut: "snap", mark: "dots" },
		{ pose: "cheering-standing-arms-up", shot: "full", s: 2, cut: "snap", mark: "note" },
		{ pose: "idle-party-hat-front", shot: "waist", s: 2.8, cut: "snap" },
	] },
	// The sweeping was going well until the second verse.
	ballad: { steps: [
		{ pose: "curious-listening-earcup-front", shot: "anchor", s: 1.8, cut: "blink" },
		{ pose: "idle-broom-solo-front", shot: "waist", s: 3.8, cut: "snap", move: "sway", mark: "note", say: "sing" },
		{ pose: "idle-broom-solo-front", shot: "close", s: 2.8, cut: "same", move: "sway", mark: "heart", say: "sing" },
		{ pose: "surprised-startled-front", shot: "close", s: 1.2, cut: "snap", mark: "bang" },
		{ pose: "idle-feather-duster-left", shot: "waist", s: 3, cut: "snap" },
	] },
	// Five minutes with her cheek on her hand. It was not five minutes.
	nap: { late: true, steps: [
		{ pose: "idle-attentive", shot: "anchor", s: 2.2, cut: "blink", eyes: "half", nod: 0.35 },
		{ pose: "idle-naps-at-desk-front", shot: "waist", s: 9, cut: "blink", mark: "sleep", move: "slumber" },
		{ pose: "surprised-startled-front", shot: "close", s: 1.3, cut: "snap", mark: "bang" },
		{ pose: "idle-just-woke-front", shot: "anchor", s: 3.4, cut: "blink", mark: "sweat" },
	] },
	// A yawn she does not hide, and what came of it.
	snore: { late: true, steps: [
		{ pose: "idle-big-yawn-front", shot: "waist", s: 2.8, cut: "blink", say: "yawn" },
		{ pose: "idle-naps-mouth-open-front", shot: "anchor", s: 4, cut: "blink", move: "slumber", say: "snore" },
		{ pose: "idle-naps-mouth-open-front", shot: "close", s: 6, cut: "same", mark: "sleep", move: "slumber", say: "snore" },
		{ pose: "idle-just-woke-front", shot: "close", s: 2.6, cut: "snap" },
		{ pose: "smug-eyes-closed-grin-front", shot: "anchor", s: 2.4, cut: "blink" },
	] },
	// One quick game. Then one more, to put that right.
	game: { steps: [
		{ pose: "idle-handheld-game-front", shot: "waist", s: 4.6, cut: "blink" },
		{ pose: "idle-handheld-game-front", shot: "close", s: 2.6, cut: "same", move: "tremble" },
		{ pose: "idle-game-over-left", shot: "waist", s: 2.8, cut: "snap", mark: "anger", say: "wail" },
		{ pose: "idle-attentive-glance-left-front", shot: "anchor", s: 1.4, cut: "blink" },
		{ pose: "idle-handheld-game-front", shot: "waist", s: 3.6, cut: "snap" },
	] },
	// A pencil finds its true calling, until she sees you.
	moustache: { steps: [
		{ pose: "thoughtful-pen", shot: "anchor", s: 2.2, cut: "blink", mark: "dots" },
		{ pose: "idle-pencil-moustache-front", shot: "anchor", s: 3.6, cut: "blink", move: "sway" },
		{ pose: "idle-pencil-moustache-front", shot: "close", s: 2.2, cut: "same", mark: "sparkle" },
		{ pose: "surprised-startled-front", shot: "anchor", s: 1.1, cut: "snap", mark: "bang" },
		{ pose: "working-typing-laptop", shot: "waist", s: 3.4, cut: "snap" },
	] },
	// A tidy desk, for as long as anybody else leaves it alone.
	spotless: { steps: [
		{ pose: "idle-feather-duster-left", shot: "waist", s: 3.6, cut: "blink", move: "sway" },
		{ pose: "idle-straightens-papers-front", shot: "waist", s: 3.6, cut: "blink", mark: "sparkle" },
		{ pose: "idle-papers-on-head-front", shot: "waist", s: 3.4, cut: "snap", mark: "dots" },
		{ pose: "exasperated-weary-sigh-front", shot: "anchor", s: 2.4, cut: "blink" },
	] },
	// Dancing as nobody should, watched or not.
	dance: { steps: [
		{ pose: "curious-listening-earcup-front", shot: "anchor", s: 2, cut: "blink" },
		{ pose: "idle-dances-badly-front", shot: "waist", s: 5.8, cut: "snap", move: "groove", mark: "note" },
		{ pose: "idle-dances-happily-front", shot: "waist", s: 3.2, cut: "snap", move: "bounce", mark: "note" },
		{ pose: "bashful-shy-smile-front", shot: "anchor", s: 2.8, cut: "snap", mark: "sweat" },
	] },
	// The guitar solo, on no guitar, to a crowd of robots.
	solo: { steps: [
		{ pose: "idle-headset-adjust-front", shot: "anchor", s: 1.8, cut: "blink" },
		{ pose: "idle-air-guitar-front", shot: "waist", s: 4.6, cut: "snap", move: "groove", mark: "note", say: "sing" },
		{ pose: "idle-air-guitar-front", shot: "close", s: 2.4, cut: "same", move: "tremble", say: "sing" },
		{ pose: "cheering-triumphant-front", shot: "anchor", s: 2.2, cut: "snap", mark: "bang" },
		{ pose: "wry-knowing-smile-front", shot: "anchor", s: 2.2, cut: "blink" },
	] },
	// Flight testing. She did not do that.
	plane: { steps: [
		{ pose: "curious-head-tilt-front", shot: "anchor", s: 1.6, cut: "blink", mark: "bulb" },
		{ pose: "idle-paper-plane-front", shot: "waist", s: 3.6, cut: "blink" },
		{ pose: "idle-winces-at-crash-front", shot: "waist", s: 2.4, cut: "snap", mark: "bang" },
		{ pose: "smug-eyes-closed-grin-front", shot: "anchor", s: 2.8, cut: "blink" },
	] },
	// Nobody saw the cookie.
	cookie: { steps: [
		{ pose: "idle-attentive-glance-left-front", shot: "anchor", s: 1.6, cut: "blink" },
		{ pose: "idle-attentive-glance-left-front", shot: "anchor", s: 0.7, cut: "same", to: "below" },
		{ pose: "idle-caught-with-cookie-front", shot: "anchor", s: 0.1, cut: "same", hidden: 2 },
		{ pose: "idle-caught-with-cookie-front", shot: "anchor", s: 3.2, cut: "snap", from: "below", mark: "bang" },
		{ pose: "idle-attentive-neutral-front", shot: "anchor", s: 2.4, cut: "blink", mark: "sweat" },
		{ pose: "wry-playful-wink-front", shot: "close", s: 1.8, cut: "blink" },
	] },
	// The good part of the book.
	novel: { steps: [
		{ pose: "idle-peeks-over-novel-front", shot: "waist", s: 5.6, cut: "blink" },
		{ pose: "surprised-startled-front", shot: "close", s: 1.2, cut: "snap", mark: "bang" },
		{ pose: "bashful-shy-smile-front", shot: "anchor", s: 2.4, cut: "blink", mark: "heart" },
		{ pose: "idle-peeks-over-novel-front", shot: "anchor", s: 3.6, cut: "blink" },
	] },
	// A performance review for the plant.
	plant: { steps: [
		{ pose: "idle-scolds-the-plant-left", shot: "waist", s: 3.8, cut: "blink", say: "rant" },
		{ pose: "idle-scolds-the-plant-left", shot: "close", s: 2.4, cut: "same", mark: "anger", say: "rant" },
		{ pose: "bashful-standing-downcast-clasp", shot: "waist", s: 2.2, cut: "blink", mark: "sweat" },
		{ pose: "gentle-standing-hand-over-heart", shot: "waist", s: 2.8, cut: "blink", mark: "heart" },
	] },
	// A scarf for a clanker. It has no neck, and this is no scarf.
	knit: { steps: [
		{ pose: "idle-knitting-scowl-front", shot: "waist", s: 4.8, cut: "blink" },
		{ pose: "idle-knitting-scowl-front", shot: "close", s: 2.2, cut: "same", move: "tremble", mark: "anger" },
		{ pose: "confused-puzzled-front", shot: "anchor", s: 1.8, cut: "blink", mark: "what" },
		{ pose: "exasperated-facepalm", shot: "waist", s: 2.6, cut: "snap" },
	] },
	// Tea, too hot, and then just right.
	teatime: { steps: [
		{ pose: "idle-blows-on-tea-front", shot: "anchor", s: 4.2, cut: "blink" },
		{ pose: "exasperated-standing-cringe-front", shot: "waist", s: 1.6, cut: "snap", mark: "bang" },
		{ pose: "idle-blows-on-tea-front", shot: "waist", s: 3.6, cut: "blink" },
		{ pose: "warm-contented-eyes-closed-front", shot: "anchor", s: 3.2, cut: "blink", mark: "sparkle" },
	] },
};
/** What she makes of a clanker's mishap behind her. She is tidy, they are clever, and neither will ever change. */
export const REACTIONS = {
	sigh: [{ pose: "surprised-startled-front", shot: "anchor", s: 0.9, cut: "snap", mark: "bang" }, { pose: "exasperated-weary-sigh-front", shot: "anchor", s: 2.8, cut: "blink" }],
	palm: [{ pose: "idle-attentive-glance-left-front", shot: "anchor", s: 1.2, cut: "snap" }, { pose: "exasperated-facepalm", shot: "waist", s: 3, cut: "blink", mark: "anger" }],
	giggle: [{ pose: "surprised-startled-front", shot: "anchor", s: 0.8, cut: "snap", mark: "bang" }, { pose: "laughing-soft-chuckle-front", shot: "anchor", s: 2.8, cut: "blink", move: "giggle" }],
	look: [{ pose: "idle-attentive-glance-left-front", shot: "anchor", s: 1.6, cut: "blink", mark: "dots" }, { pose: "skeptical-raised-eyebrow", shot: "anchor", s: 2.6, cut: "blink" }],
	stern: [{ pose: "determined-hands-on-hips", shot: "full", s: 3, cut: "snap", mark: "anger" }, { pose: "wry-knowing-smile-front", shot: "anchor", s: 2.4, cut: "blink" }],
	sleeves: [{ pose: "exasperated-weary-sigh-front", shot: "anchor", s: 1.8, cut: "blink" }, { pose: "determined-sleeve-adjust-front-s73004", shot: "waist", s: 3, cut: "blink" }],
	nothing: [{ pose: "smug-eyes-closed-grin-front", shot: "anchor", s: 3.4, cut: "blink" }],
	cringe: [{ pose: "exasperated-standing-cringe-front", shot: "waist", s: 2.4, cut: "snap", mark: "sweat" }, { pose: "gentle-reassuring-smile-front", shot: "anchor", s: 2.4, cut: "blink" }],
	shrug: [{ pose: "surprised-startled-front", shot: "anchor", s: 0.9, cut: "snap", mark: "bang" }, { pose: "exasperated-standing-shrug-front", shot: "full", s: 2.8, cut: "blink" }],
	caught: [{ pose: "surprised-startled-front", shot: "anchor", s: 0.7, cut: "snap", mark: "bang" }, { pose: "idle-caught-the-mug-front", shot: "waist", s: 3, cut: "snap", mark: "sweat" }],
	wince: [{ pose: "idle-winces-at-crash-front", shot: "anchor", s: 2.4, cut: "snap", mark: "bang" }, { pose: "exasperated-weary-sigh-front", shot: "anchor", s: 2.2, cut: "blink" }],
	buried: [{ pose: "idle-papers-on-head-front", shot: "waist", s: 3.6, cut: "snap", mark: "dots" }],
	duster: [{ pose: "skeptical-raised-eyebrow", shot: "anchor", s: 1.6, cut: "blink" }, { pose: "idle-feather-duster-left", shot: "waist", s: 3.4, cut: "snap", move: "sway" }],
};
/** What she makes of something in her room that answered a poke (rooms.mjs NOTICES), beside the reactions above. */
export const NOTICED = {
	dark: [{ pose: "surprised-startled-front", shot: "anchor", s: 1.2, cut: "snap", mark: "bang" }, { pose: "skeptical-raised-eyebrow", shot: "anchor", s: 2.4, cut: "blink" }],
	kettled: [{ pose: "surprised-startled-front", shot: "anchor", s: 0.9, cut: "snap", mark: "bang" }, { pose: "idle-blows-on-tea-front", shot: "anchor", s: 4.2, cut: "blink" }],
	charmed: [{ pose: "delighted-bright-smile-front", shot: "anchor", s: 2.8, cut: "blink", mark: "sparkle" }],
	beams: [{ pose: "idle-attentive-glance-left-front", shot: "anchor", s: 1.4, cut: "blink" }, { pose: "delighted-standing-clasped", shot: "waist", s: 2.8, cut: "blink" }],
	askew: [{ pose: "skeptical-raised-eyebrow", shot: "anchor", s: 1.8, cut: "snap", mark: "dots" }, { pose: "indignant-huffy-front", shot: "anchor", s: 2.4, cut: "blink", mark: "anger" }],
	approves: [{ pose: "smug-pleased-smirk-front", shot: "anchor", s: 2.8, cut: "blink" }],
	peers: [{ pose: "idle-attentive-glance-left-front", shot: "anchor", s: 1, cut: "blink" }, { pose: "idle-magnifying-glass-front", shot: "waist", s: 3.4, cut: "snap", mark: "what" }],
};
/** Every one of them she has the drawings for. */
export const ableTo = (poses) => Object.keys(REACTIONS).concat(Object.keys(NOTICED)).filter((name) => (REACTIONS[name] || NOTICED[name]).every((step) => Boolean(poses[step.pose])));
/** Her answer to a mishap by `roll`, none of the last two (`done`), or "" where she has no drawing for any. */
export function reactionOf(poses, done, roll) {
	const able = Object.keys(REACTIONS).filter((name) => REACTIONS[name].every((step) => Boolean(poses[step.pose]))), fresh = able.filter((name) => done.slice(-2).indexOf(name) < 0);
	return fresh.length > 0 ? fresh[Math.min(fresh.length - 1, Math.floor(roll * fresh.length))] : able[0] || "";
}
/** One small thing, between routines: a look or a stretch, and back. */
export const FIDGETS = {
	glance: [{ pose: "idle-attentive-glance-left-front", shot: "anchor", s: 2.6, cut: "blink" }],
	adjust: [{ pose: "idle-headset-adjust-front", shot: "anchor", s: 3, cut: "blink" }],
	chin: [{ pose: "smug-chin-on-hand-left", shot: "anchor", s: 5, cut: "blink" }],
	folded: [{ pose: "wry-folded-front-s72002", shot: "anchor", s: 5, cut: "blink" }],
	content: [{ pose: "warm-contented-eyes-closed-front", shot: "anchor", s: 4, cut: "blink" }],
	tilt: [{ pose: "curious-head-tilt", shot: "anchor", s: 3.4, cut: "blink" }],
	stand: [{ pose: "idle-standing-attentive", shot: "waist", s: 5, cut: "blink" }],
	pen: [{ pose: "thoughtful-pen", shot: "anchor", s: 5, cut: "blink" }],
	hands: [{ pose: "warm-hands-clasped", shot: "anchor", s: 4.5, cut: "blink" }],
	hum: [{ pose: "warm-contented-eyes-closed-front", shot: "anchor", s: 4.2, cut: "blink", move: "groove", mark: "note" }],
	wink: [{ pose: "wry-playful-wink-front", shot: "anchor", s: 1.8, cut: "blink" }],
	lean: [{ pose: "curious-standing-lean-front", shot: "waist", s: 4, cut: "blink" }],
	drowse: [{ pose: "idle-attentive", shot: "anchor", s: 2.6, cut: "same", eyes: "half", nod: 0.3 }, { pose: "idle-attentive", shot: "anchor", s: 0.8, cut: "same" }],
	mug: [{ pose: "content-standing-mug", shot: "waist", s: 5.5, cut: "blink" }],
	yawn: [{ pose: "idle-big-yawn-front", shot: "anchor", s: 2.6, cut: "blink", say: "yawn" }],
	tea: [{ pose: "idle-blows-on-tea-front", shot: "anchor", s: 4.6, cut: "blink" }],
	read: [{ pose: "idle-peeks-over-novel-front", shot: "waist", s: 6, cut: "blink" }],
	neat: [{ pose: "idle-straightens-papers-front", shot: "waist", s: 3.6, cut: "blink" }],
	notes: [{ pose: "working-writing-notes-front", shot: "waist", s: 5, cut: "blink" }],
};
/**
 * How she moves in a step's `move`, T seconds in: { x, y, tilt, head }, across and down in face heights, and the turn of her
 * body and of her head in radians. Each comes round after its MOVES seconds.
 */
export const MOVES = { groove: 1.12, giggle: 1.4, tremble: 0.16, sway: 3.2, bounce: 0.46, slumber: 4.6 };
export function moving(move, t) {
	const turn = (t / (MOVES[move] || 1)) * 2 * Math.PI, beat = Math.abs(Math.sin(turn));
	if (move === "groove") return { x: 0.045 * Math.sin(turn), y: 0.035 * beat, tilt: 0.022 * Math.sin(turn), head: 0.05 * Math.sin(turn + 0.6) };
	// Shoulders shaking in a fit that comes and goes.
	if (move === "giggle") { const fit = Math.max(0, Math.sin(turn / 2)); return { x: 0, y: 0.022 * fit * Math.abs(Math.sin(turn * 4)), tilt: 0, head: 0.018 * fit * Math.sin(turn * 4) }; }
	if (move === "tremble") return { x: 0.007 * Math.sin(turn), y: 0, tilt: 0, head: 0 };
	if (move === "sway") return { x: 0.07 * Math.sin(turn), y: 0, tilt: 0.016 * Math.sin(turn), head: 0.03 * Math.sin(turn - 0.7) };
	if (move === "bounce") return { x: 0, y: -0.075 * beat, tilt: 0, head: 0 };
	// Breathing in as she sleeps, and a slow sigh out.
	if (move === "slumber") { const full = 0.5 - 0.5 * Math.cos(turn + 0.5 * Math.sin(turn)); return { x: 0, y: -0.022 * full, tilt: 0.006 * full, head: 0.034 * full }; }
	return { x: 0, y: 0, tilt: 0, head: 0 };
}
/** One round of a move as 32 numbers of each kind in turn, for a client that draws faster than it can ask. */
export function curve(move) {
	const out = [];
	if (MOVES[move]) for (let i = 0; i < 32; i++) { const m = moving(move, (i / 32) * MOVES[move]); out.push(m.x, m.y, m.tilt, m.head); }
	return out;
}

/**
 * What her mouth does through a step's `say`: a level a frame, twelve a second, as a clip's own track has it (stage.mjs),
 * from the moment the step begins and round again. No sound goes with it.
 */
export const SAYS = {
	sing: "444433342244444433221133444444443322",
	rant: "2341342003413421432000342413",
	wail: "444444433444443344432233",
	yawn: "1122334444444444444444443332221111",
	laugh: "443344334433",
	snore: "1111122233334444444444444443333222221111111111111111111",
};
export function says(say) { return (SAYS[say] || "").split("").map(Number); }
/** How open her mouth is in STEP, T seconds into it. */
export function saying(step, t) { const track = SAYS[step?.say]; return track ? Number(track[Math.floor(Math.max(0, t) * 12) % track.length]) : 0; }

/** What a poke gets, each one worse than the last (Jon, 2026-12-28: "poking her awake"). The first is for one who sleeps. */
export const POKES = {
	woken: [
		{ pose: "surprised-startled-front", shot: "close", s: 1.5, cut: "snap" },
		{ pose: "idle-attentive-glance-left-front", shot: "anchor", s: 1.8, cut: "blink" },
		{ pose: "smug-eyes-closed-grin-front", shot: "anchor", s: 2.4, cut: "blink" },
	],
	first: [{ pose: "curious-head-tilt-front", shot: "anchor", s: 2.6, cut: "snap" }],
	second: [{ pose: "laughing-soft-chuckle-front", shot: "anchor", s: 2.4, cut: "snap" }, { pose: "wry-playful-wink-front", shot: "anchor", s: 1.8, cut: "blink" }],
	third: [{ pose: "indignant-huffy-front", shot: "close", s: 2.8, cut: "snap" }],
	fourth: [{ pose: "exasperated-facepalm", shot: "waist", s: 3, cut: "snap" }],
	first2: [{ pose: "surprised-hands-up-front", shot: "anchor", s: 1.4, cut: "snap", mark: "bang" }, { pose: "curious-head-tilt", shot: "anchor", s: 2, cut: "blink" }],
	first3: [{ pose: "skeptical-raised-eyebrow", shot: "anchor", s: 2.6, cut: "snap", mark: "what" }],
	second2: [{ pose: "laughing-cheek-side-front", shot: "anchor", s: 2.8, cut: "snap", move: "giggle" }],
	second3: [{ pose: "playful-wink-pointing", shot: "waist", s: 2.6, cut: "snap" }],
	third2: [{ pose: "skeptical-doubtful-front", shot: "close", s: 2.8, cut: "snap", mark: "dots" }],
	third3: [{ pose: "indignant-standing-huff", shot: "waist", s: 2.8, cut: "snap", mark: "anger" }],
	fourth2: [{ pose: "exasperated-weary-sigh-front", shot: "close", s: 2.8, cut: "snap" }],
	fourth3: [{ pose: "exasperated-standing-facepalm", shot: "full", s: 3, cut: "snap" }],
	fifth2: [{ pose: "pout-standing-folded-front", shot: "waist", s: 1.6, cut: "snap", mark: "anger" }, { pose: "pout-standing-folded-front", shot: "waist", s: 0.7, cut: "same", to: "left" }, { pose: "pout-reluctant-front", shot: "anchor", s: 0.1, cut: "same", hidden: 4 }, { pose: "pout-reluctant-front", shot: "anchor", s: 3, cut: "snap", from: "left" }],
	fifth: [{ pose: "pout-standing-looking-away-left", shot: "waist", s: 7, cut: "snap" }, { pose: "pout-reluctant-front", shot: "close", s: 2.6, cut: "blink" }],
};
const PATIENCE = ["first", "second", "third", "fourth", "fifth"];
/** How long until a poke is forgiven, in seconds. */
export const FORGIVEN = 60;
/** What the Nth poke in a row (from 0) gets, `asleep` or not, one of its ways by `roll` from 0 to 1: a name in POKES, or "" where she has no drawing for it. */
export function pokeOf(n, asleep, poses, roll = 0) {
	const mood = asleep ? "woken" : PATIENCE[Math.min(n, PATIENCE.length - 1)];
	const ways = Object.keys(POKES).filter((name) => name.replace(/\d$/, "") === mood && POKES[name].every((step) => Boolean(poses[step.pose])));
	return ways.length > 0 ? ways[Math.min(ways.length - 1, Math.floor(roll * ways.length))] : "";
}

// ---- About the house ----
/** The room she works in, answers in and is replayed in. The others are for when nobody needs her (Jon, 2026-12-29). */
export const DESK = "study";
/** Seconds after the last word before she gets up from her desk, and between one room and the next. */
export const LINGERS = 240;
export const ROOM_EVERY = 1800;
/** Her rounds by the hour, one room every half hour, never the same twice running. No round fits a day evenly, so no day is like the last. */
const ROUNDS = [
	[6, ["living-room", "reading-nook", "living-room", "study", "kitchen"]],
	[11, ["kitchen", "study", "hallway", "study", "reading-nook"]],
	[17, ["study", "kitchen", "study", "reading-nook", "study", "living-room", "hallway"]],
	[22, ["living-room", "kitchen", "reading-nook", "study", "hallway"]],
	[24, ["living-room", "reading-nook", "living-room", "study", "kitchen"]],
];
/** What each room is for: these come up first there. */
const ROOM_OWN = {
	kitchen: ["teatime", "cookie", "noodles", "coffee", "empty", "kind", "tea", "mug"],
	"reading-nook": ["novel", "knit", "burrito", "plant", "read", "content", "chin"],
	"living-room": ["game", "burrito", "dance", "disco", "solo", "gum", "snore", "hum", "drowse"],
	hallway: ["ballad", "entrance", "portrait", "twirl", "gossip", "cool", "stand", "lean"],
};
/** What only her desk will do for: there is a desk in the drawing, or paperwork. */
const DESK_ONLY = ["filing", "nails", "moustache", "spotless", "nap", "clipboard", "consult", "neat", "notes", "pen", "idea"];
/** Whether routine NAME can be done in room WHERE. */
export const suits = (name, where) => !where || where === DESK || DESK_ONLY.indexOf(name) < 0;
/** How she comes into each room. She has left the last one to the left, so she comes in from the right. */
const ARRIVES = {
	study: ["determined-sleeve-adjust-front-s73004", "waist"], kitchen: ["curious-standing-finger-at-lip", "waist"], "reading-nook": ["warm-contented-eyes-closed-front", "anchor"],
	"living-room": ["idle-big-yawn-front", "anchor"], hallway: ["smug-standing-arms-folded-grin", "waist"],
};
/** Her walk to another room. The step marked `room` is the one the room changes in, with her out of the picture. */
export const WALKS = {};
for (const where of Object.keys(ARRIVES)) {
	const [pose, shot] = ARRIVES[where];
	WALKS["to-" + where] = [
		{ pose: "idle-standing-arms-loosely-folded-left", shot: "waist", s: 1.3, cut: "blink" },
		{ pose: "idle-standing-arms-loosely-folded-left", shot: "waist", s: 0.9, cut: "same", to: "left" },
		{ pose, shot, s: 0.1, cut: "same", hidden: 1.7, room: where },
		{ pose, shot, s: 3.2, cut: "snap", from: "right" },
	];
}
/**
 * The room she is in at NOW (in ms), the HOUR there and QUIET seconds since anyone spoke, of the ROOMS there are (their
 * ids): by the clock alone, so every screen finds her in the same one. She is at her desk until she has been left in
 * peace for a while, and in the morning until somebody has found her asleep there (`done`).
 */
export function whereabouts(now, hour, quiet, done, rooms) {
	if (quiet < LINGERS || foundAsleep(hour, quiet, done)) return DESK;
	const round = ROUNDS.find(([until]) => hour < until) || ROUNDS[0], where = round[1][Math.floor(now / 1000 / ROOM_EVERY) % round[1].length];
	return rooms.indexOf(where) >= 0 ? where : DESK;
}
/** The steps of a routine, of the answer to a poke, or of a walk to another room. */
export const stepsOf = (name) => (GAGS[name] ? GAGS[name].steps : FIDGETS[name] || POKES[name] || REACTIONS[name] || NOTICED[name] || WALKS[name] || []);
/** Whether she is asleep, or nearly, in step AT of routine NAME: a poke then wakes her. */
export function asleepAt(name, at) {
	const step = GAGS[name] && GAGS[name].late ? GAGS[name].steps[at] : null;
	return Boolean(step) && (step.nod !== undefined || step.move === "slumber");
}

const HOURS_LATE = [22, 6];
const isLate = (hour) => hour >= HOURS_LATE[0] || hour < HOURS_LATE[1];

/** Seconds of plain breathing and blinking before the next thing she does, `roll` from 0 to 1; longer late at night. A fidget stands between two routines. */
export const lull = (roll, hour) => (isLate(hour) ? 40 : 22) + roll * 26;
/** The first look at her in the morning, after a night with nobody about (`quiet`, in seconds): she is found asleep. */
const foundAsleep = (hour, quiet, done) => hour >= 5 && hour < 11 && quiet > 3 * 3600 && done.indexOf("morning") < 0;
/** Seconds until the first thing she does once she is left alone, or comes into view: a shorter wait, and none if she is found asleep. */
export const settle = (roll, hour, quiet, done) => foundAsleep(hour, quiet, done) ? 0.2 : lull(roll, hour) * 0.4;
/** How many of the last things she did are remembered, so none comes round again soon. */
export const REMEMBERED = 24;
/**
 * The next thing for idle June: its name, from those whose drawings there are, a fidget and a routine by turns, and never
 * one she did lately (`done`, the latest last). Late at night, or after half an hour of `quiet` (in seconds), a third of
 * the routines are her nodding off. WHERE is the room she is in: what that room is for comes first.
 */
export function nextGag(poses, done, roll, hour, quiet, where = DESK) {
	const able = (all) => Object.keys(all).filter((name) => suits(name, where) && stepsOf(name).every((step) => Boolean(poses[step.pose])));
	const gags = able(GAGS), fidgets = able(FIDGETS), last = done.length > 0 ? done[done.length - 1] : "";
	const wasGag = Boolean(GAGS[last]) && fidgets.length > 0, all = wasGag || gags.length === 0 ? fidgets : gags;
	const sleepy = !wasGag && (isLate(hour) || quiet > 1800);
	if (foundAsleep(hour, quiet, done) && gags.indexOf("morning") >= 0) return "morning";
	const late = gags.filter((name) => GAGS[name].late && !GAGS[name].early && done.slice(-3).indexOf(name) < 0);
	if (sleepy && late.length > 0 && roll < 1 / 3) return late[Math.floor(roll * 3 * late.length)];
	const open = all.filter((name) => !(GAGS[name] && GAGS[name].late));
	if (open.length === 0) return "";
	// Those not done lately, and if that is all of them, the ones done longest ago.
	const fresh = open.filter((name) => done.indexOf(name) < 0), old = open.slice().sort((a, b) => done.lastIndexOf(a) - done.lastIndexOf(b));
	const own = fresh.filter((name) => (ROOM_OWN[where] || []).indexOf(name) >= 0);
	const from = own.length > 0 ? own : fresh.length > 0 ? fresh : old.slice(0, Math.max(1, Math.ceil(old.length / 3)));
	const at = sleepy && late.length > 0 ? (roll - 1 / 3) * 1.5 : roll;
	return from[Math.min(from.length - 1, Math.max(0, Math.floor(at * from.length)))];
}
/** How long a routine lasts, in seconds. */
export const lengthOf = (name) => stepsOf(name).reduce((sum, step) => sum + step.s + (step.hidden || 0), 0);
