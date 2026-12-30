// The living comic pilot's acting, apart from drawing so Node can test it: which pose, how a line enters, what her mouth
// does, and where everything stands. What is said when, and to whom, is stage-talk.mjs.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Her pose at a beat. While the user or a clanker speaks she listens. */
export const LISTENING = "idle-attentive";
export const poseOf = (beat) => (beat.who === "june" && beat.pose ? beat.pose : LISTENING);

/** How long a face stays after its line, in seconds, when it cannot blink. */
export const HELD = 6;
/** The drawing she idles in: the one she has, or if that has no eyes to close, the one she listens in. */
export function idles(poses, pose) {
	const has = (id) => Boolean(poses[id] && poses[id].eyes);
	return !has(pose) && has(LISTENING) ? LISTENING : pose;
}

/** How a beat enters: a jolt snaps, anything else changes behind a blink. Reduced motion and beats met before just cut. */
export function entrance(beat, act, motion, changes) {
	if (!act || motion !== "full" || !changes) return "cut";
	return beat.beat === "jolt" ? "jolt" : "blink";
}

/**
 * The mouth for a frame of speech, from a track of one level per twelfth of a second. A drawn mouth held open reads as
 * stuck, so a level that repeats closes a step on every second frame.
 */
export function lips(track, frame) {
	if (!track || frame < 0 || frame >= track.length) return 0;
	const level = Number(track[frame]);
	let run = 0;
	while (frame - run - 1 >= 0 && track[frame - run - 1] === track[frame]) run++;
	return level >= 2 && run % 2 === 1 ? (level === 2 ? 1 : level - 2) : level;
}
/** A subtitle said to a silent reader: her mouth moves for about as long as saying it would take, then waits for the next. */
export function murmur(text) {
	const words = text.split(/\s+/).length;
	const frames = Math.round(clamp(words * 2.6, 8, 40));
	let out = "";
	for (let i = 0; i < frames; i++) out += "1312302413"[(i * 7 + text.length) % 10];
	return `${out}0`;
}

// How far her shortest drawing goes down from the middle of her face, in faces.
const REACH = 2.4;
/**
 * Where everything stands on a `w` by `h` stage, in its pixels. June keeps one size and one place whatever is said: only
 * the stage's own size decides. On one taller than it is wide she is larger, and stands low enough that no drawing, which
 * all end at the waist or below, stops short of the foot of the stage. `size` is the subtitles' lettering, of which two lines fit under her chin in `slot`, and
 * `most` the letters that fill them. A clanker is about the size of her head (Jon, 2026-12-29): `crew` is its body's width as it
 * hovers at her side, its name under it clear of the subtitles, and `back` is what those on the floor behind her are sized by
 * (floor.mjs), a third smaller, being further off.
 * FOOT is how much of the foot of the stage the media keys stand on: the subtitles keep above it.
 */
export function layout(w, h, foot = 0) {
	const size = Math.round(clamp(Math.min(w / 26, h / 11), 17, 24));
	const inset = Math.max(14, w * 0.05), wide = w - inset * 2;
	const tall = Math.round(size * 1.32 * 2);
	const slot = { x: inset, y: h - foot - tall - 12, w: wide, h: tall };
	const tallness = clamp((h / w - 1) * 2, 0, 1);
	const face = clamp(Math.min(h * 0.36, w * (0.34 + 0.08 * tallness)), 56, 270 + 70 * tallness);
	// Where her face would be with nothing said under it, and where it is above the words: never out of the picture.
	const freeY = Math.max(h * 0.42, face * 1.08, h - face * REACH), faceY = Math.min(freeY, Math.max(slot.y - face * 0.5, face * 0.5));
	const faceX = w * (0.57 + 0.03 * tallness);
	// She steps back and aside for it (direct.mjs frame, "two"), and it reaches three quarters of its width to either side.
	const crew = clamp(Math.min(face * 0.82, (w * 0.66 - face * 0.42) / 1.5, (slot.y - 24) / 1.45), 44, 320);
	return { face, faceX, faceY, freeY, size, slot, most: Math.round(clamp((2 * wide * 0.88) / (size * 0.5), 34, 84)), crew, back: Math.min(face * 3, crew * 3.6), crewX: Math.max(crew * 0.75, w * 0.19), crewY: Math.max(crew * 0.75, Math.min(faceY, slot.y - crew * 0.7 - 24)) };
}

/** One step of a damped spring toward `to`: `v` and `x` in place, `dt` in seconds. */
export function spring(s, to, stiffness, damping, dt) {
	s.v += ((to - s.x) * stiffness - s.v * damping) * dt;
	s.x += s.v * dt;
	return s.x;
}
