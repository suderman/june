// The drawings between two of June's poses (cels/cels.json "moves"), so that she moves from one to the other rather than
// changing behind a blink. Each movement is a sheet of drawings, her face the same size and in the same place in all of
// them, as the stage keeps it. One drawn from a to b is played backward from b to a. "acts" are what she does within a pose,
// from its still back to it: she types, sips, turns a page. Shared with the phone.

/** The pose she comes back to between things, which every other pose has a movement from. */
export const REST = "idle-attentive";
/** Seconds a drawing is up: as she sets off for somewhere else, as she arrives, and when something makes her jump. */
const LEAVING = 0.021, ARRIVING = 0.042, JUMP = 0.024;

function leg(moves, poses, a, b) {
	const there = moves[a] ? moves[a][b] : undefined, spec = there || (moves[b] ? moves[b][a] : undefined);
	if (!spec || !poses[a] || !poses[b]) return null;
	// Drawn for two drawings as they were: one made again since has no movements until they are drawn again too.
	const from = poses[there ? a : b].size, to = poses[there ? b : a].size;
	if (spec.of[0] !== from[0] || spec.of[1] !== from[1] || spec.of[2] !== to[0] || spec.of[3] !== to[1]) return null;
	return { spec: spec, back: !there };
}

/** The movements that take her from pose A to pose B: one drawn for the two, else by way of REST; null when there are none. */
export function route(moves, poses, a, b, jump) {
	if (!moves || a === b) return null;
	const pace = jump ? JUMP : ARRIVING, straight = leg(moves, poses, a, b);
	if (straight) return [{ spec: straight.spec, back: straight.back, each: pace }];
	if (a === REST || b === REST) return null;
	const out = leg(moves, poses, a, REST), on = leg(moves, poses, REST, b);
	return out && on ? [{ spec: out.spec, back: out.back, each: Math.min(pace, LEAVING) }, { spec: on.spec, back: on.back, each: pace }] : null;
}

/** Whether the drawings LEGS reach as far down as VIEW (direct.mjs frame) shows on a stage `h` tall. */
export function reaches(legs, view, h) {
	for (const l of legs) if ((h - view.faceY) / view.face > l.spec.down + 0.03) return false;
	return true;
}

/** How long LEGS take, in seconds. */
export function lasts(legs) {
	let s = 0;
	for (const l of legs) s += l.spec.frames * l.each;
	return s;
}

/** The drawing up `t` seconds into LEGS: { spec, frame }, or null once she is there. */
export function drawingAt(legs, t) {
	for (const l of legs) {
		const n = Math.floor(t / l.each + 1e-6);
		if (n < l.spec.frames) return { spec: l.spec, frame: l.back ? l.spec.frames - 1 - n : n };
		t -= l.spec.frames * l.each;
	}
	return null;
}

/** Seconds a drawing of an act is up. */
export const DOING = 0.1;

/** What she does next within pose NAME, by ROLL (0 to 1): one of its acts, not the LAST one again where there is another. Null without any. */
export function nextAct(acts, poses, name, last, roll) {
	const size = poses[name] ? poses[name].size : [], all = (acts && acts[name] ? acts[name] : []).filter((s) => s.of[0] === size[0] && s.of[1] === size[1]);
	const others = all.length > 1 ? all.filter((s) => s.file !== last) : all;
	return others.length > 0 ? others[Math.min(others.length - 1, Math.floor(roll * others.length))] : null;
}

/** Seconds until the next: soon while she is at something, now and then while she only waits, and seldom in the pose of a line she has SAID, which has few. */
export function pause(waiting, roll, said) {
	return !waiting ? 0.4 + roll * 1.1 : said ? 9 + roll * 18 : 3 + roll * 8;
}
