// What a clanker's eye and hover disc do while it is about (Jon, 2026-12-29). Its eye is a light on dark glass, so both
// clients draw it live over the drawing (clanker-eye.frag): it blinks, glances and takes a shape for each state, also those
// that borrow the idle drawing. Under its disc hangs a soft light (clanker-hover.frag). The phone plays `track`.

/** One round of a clanker's habits, in seconds; everything below comes back to where it began. */
export const LOOP = 16;
/** Samples a second of `track`, and what each sample holds. */
export const RATE = 20;
export const PARTS = ["x", "y", "wide", "tall", "lid", "arc", "spin", "thrust"];

// `looks`: [when, x, y] where the light goes on the glass, in glass radii; the drawings face left, so -x is toward June.
// `blinks`: when; `lids`: [when, how far down]; `size`: the light's; `arc`: a smile; `spiral`: turns in a round;
// `thrust`: the hover's strength, and `sputters`: when it coughs.
const HABITS = {
	idle: { looks: [[0, 0, 0], [2.3, -0.26, 0.04], [4.7, 0.2, -0.12], [6.2, 0, 0], [9.6, -0.28, 0.16], [11.8, -0.05, -0.24], [14, 0, 0]], blinks: [1.5, 4.6, 8, 8.35, 12, 15] },
	reporting: { looks: [[0, 0, 0], [1.8, -0.34, 0.22], [3.4, -0.34, 0.34], [4.4, 0, 0], [8.4, -0.34, 0.2], [9.6, -0.34, 0.34], [10.6, 0, -0.04], [14.5, 0, 0]], blinks: [0.9, 4.3, 6.9, 10.5, 10.85, 14], size: 1.04, thrust: 1.1 },
	proud: { looks: [[0, 0, 0]], blinks: [], arc: 1, bounce: true, thrust: 1.35 },
	asking: { looks: [[0, -0.12, -0.26], [3, -0.26, -0.1], [5.4, -0.12, -0.28], [8.6, 0.14, -0.26], [10.4, -0.12, -0.26]], blinks: [2.9, 6.8, 7.1, 13], size: 1.1 },
	sheepish: { looks: [[0, -0.12, 0.3], [2.6, 0.24, 0.34], [5.8, -0.24, 0.18], [6.9, -0.12, 0.36], [11, 0.2, 0.36], [14, -0.12, 0.3]], blinks: [5.7, 6.05, 13.8], lids: [[0, 0.6], [5.8, 0.42], [6.9, 0.64], [13.5, 0.6]], size: 0.84, thrust: 0.75, sputters: [3.1, 9.4] },
	alarmed: { looks: [[0, 0, 0], [1.6, -0.2, 0], [2.4, 0.2, 0], [3.2, 0, 0], [7.6, -0.2, -0.1], [8.6, 0, 0], [12.4, 0.18, 0.05], [13.2, 0, 0]], blinks: [], size: 1.24, jitter: 0.022, thrust: 1.3, sputters: [6.2] },
	working: { looks: [[0, -0.24, 0.2], [1.2, 0.2, 0.2], [1.5, -0.24, 0.24], [2.9, 0.2, 0.24], [3.2, -0.24, 0.28], [4.8, 0.16, 0.28], [6, 0, 0.1], [8, -0.24, 0.2], [9.3, 0.2, 0.2], [9.6, -0.24, 0.26], [11.2, 0.2, 0.26], [13, -0.24, 0.2]], blinks: [5.9, 12.9], lids: [[0, 0.34], [6, 0.2], [7.9, 0.34]], size: 0.92, thrust: 1.05 },
	resting: { looks: [[0, 0, 0.42]], blinks: [], lids: [[0, 0.78], [9, 0.68], [10.6, 0.78]], size: 0.8, slow: true, thrust: 0.45 },
	dizzy: { looks: [[0, 0, 0], [3, 0.08, 0.05], [6, -0.08, -0.04], [9, 0.05, -0.07], [12, 0, 0]], blinks: [], spiral: -8, thrust: 0.7, sputters: [1.4, 2, 6.8, 11.2, 11.7] },
};

const TAU = 2 * Math.PI;
/** 0 at both ends of LONG seconds from FROM, 1 in the middle. */
const bump = (t, from, long) => (t > from && t < from + long ? Math.sin((Math.PI * (t - from)) / long) : 0);
/** Where a list of [when, ...values] has got to: it holds each, and goes to the next within QUICK seconds. */
function held(list, t, quick) {
	let i = list.length - 1;
	while (i > 0 && t < list[i][0]) i--;
	const was = list[(i + list.length - 1) % list.length], u = i === 0 ? 1 : Math.min(1, (t - list[i][0]) / quick), k = u * u * (3 - 2 * u);
	return list[i].slice(1).map((v, n) => was[n + 1] + (v - was[n + 1]) * k);
}

/** A clanker's eye and hover at TIME (0 stands still, for a client that moves nothing) in STATE (clankers.mjs CLANKER_STATES), as PARTS names them. */
export function life(state, time) {
	const h = HABITS[state] ?? HABITS.idle, t = ((time % LOOP) + LOOP) % LOOP, size = h.size ?? 1;
	const [x, y] = held(h.looks, t, 0.14), [lid] = held(h.lids ?? [[0, 0]], t, 0.35);
	let shut = 0, cough = 0;
	for (const from of h.blinks) shut = Math.max(shut, bump(t, from, 0.24));
	for (const from of h.sputters ?? []) cough = Math.max(cough, bump(t, from, 0.4));
	const breath = Math.sin((TAU * t * (h.slow ? 3 : 5)) / LOOP), shake = h.jitter ? h.jitter * Math.sin(TAU * 7 * t) : 0;
	return {
		x: x + shake, y: y + (h.bounce ? -0.06 * Math.abs(Math.sin((TAU * 4 * t) / LOOP)) : 0),
		wide: size * (1 + 0.025 * breath) * (1 + 0.14 * shut), tall: size * (1 + 0.025 * breath) * (1 - 0.94 * shut),
		lid: Math.min(1, lid + (h.slow ? 0.03 * breath : 0)), arc: h.arc ?? 0, spin: ((h.spiral ?? 0) * t) / LOOP,
		thrust: (h.thrust ?? 1) * (1 + 0.05 * Math.sin(TAU * 3 * t) + 0.035 * Math.sin(TAU * 7.0625 * t)) * (1 - 0.75 * cough),
	};
}

/** A whole round of a state's habits, RATE samples a second, PARTS to each, for the phone to play on its own. */
export function track(state) {
	const out = [];
	for (let i = 0; i <= LOOP * RATE; i++) {
		// The last sample is the first again, but for a spiral, which has gone round.
		const now = life(state, i === LOOP * RATE ? 0 : i / RATE);
		if (i === LOOP * RATE) now.spin = HABITS[state]?.spiral ?? 0;
		for (const part of PARTS) out.push(Math.round(now[part] * 1000) / 1000);
	}
	return out;
}
