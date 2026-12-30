// The floor going on behind June (Jon, 2026-12-28): the clankers of workers truly at work scuttle about behind her on
// errands. They are clever and physically clumsy; she is tidy, and minds. One errand at a time is worked out here for the
// desktop (StageFloor.qml) and the phone (LivingComic.kt) alike, as tracks sampled RATE times a second, so neither has a
// choreography of its own. Across is in stage widths, down in stage heights, sizes in stage.mjs layout's `back` and turns in radians.
// Plain functions for QML's engine, QuickJS and Node: no object spread, Array.prototype.at or flatMap.
import { harnessName } from "./clankers.mjs";

export const RATE = 20;
/** The most at once: a busy floor, not a crowd. */
export const MOST = 4;

/**
 * Who is on the floor: { key, harness } for each worker working right now on a host that answers, from the agents board. `current` is
 * whether the board was read over the link that is up now: the daemon says when it changes, and a kept copy may be about work long ended.
 */
export function onFloor(agents, current) {
	if (!current || !agents || !Array.isArray(agents.workers)) return [];
	const down = {};
	for (const h of agents.hosts ?? []) if (h && h.ok === false) down[h.host] = true;
	return agents.workers.filter((w) => w && w.status === "working" && !down[w.host]).slice(0, MOST).map((w) => ({ key: w.host + "/" + w.terminal, harness: harnessName(w.agent) }));
}

/** What they drop besides paper, as SVG paths a hundred across about its middle. */
export const SHAPES = {
	spark: "M8 -50 L-26 6 L-4 6 L-14 50 L28 -10 L4 -10 L22 -50 Z",
	drop: "M0 -48 C10 -22 30 -4 30 18 C30 36 16 48 0 48 C-16 48 -30 36 -30 18 C-30 -4 -10 -22 0 -48 Z",
	bolt: "M-50 0 L-25 -43 L25 -43 L50 0 L25 43 L-25 43 Z M-18 0 A18 18 0 1 0 18 0 A18 18 0 1 0 -18 0 Z",
	star: "M0 -50 L13 -16 L48 -15 L20 6 L30 40 L0 20 L-30 40 L-20 6 L-48 -15 L-13 -16 Z",
	puff: "M-46 14 C-56 -8 -36 -22 -26 -18 C-22 -42 12 -46 18 -26 C40 -36 58 -10 42 4 C54 24 28 38 14 28 C2 44 -24 42 -26 26 C-36 32 -46 26 -46 14 Z",
	mug: "M-38 -46 L30 -46 L30 34 C30 44 24 48 14 48 L-22 48 C-32 48 -38 44 -38 34 Z M30 -28 C62 -32 62 24 30 22 L30 8 C44 10 44 -16 30 -14 Z",
};

/** Seconds before the next errand, `roll` from 0 to 1: the more at work, the busier. */
export const pause = (count, roll) => (3 + roll * 9) / Math.max(1, Math.sqrt(count));

const ease = (t) => t * t * (3 - 2 * t), clamp = (v, a, b) => Math.min(b, Math.max(a, v)), mix = (a, b, t) => a + (b - a) * t;
/** The value at T along KEYS, [[t, value], ...], eased between them. */
function along(keys, t) {
	if (t <= keys[0][0]) return keys[0][1];
	for (let i = 1; i < keys.length; i++) if (t <= keys[i][0]) return mix(keys[i - 1][1], keys[i][1], ease((t - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0])));
	return keys[keys.length - 1][1];
}
/** SECONDS of samples, four numbers each, from what AT says at a time. */
function track(seconds, at) {
	const out = [], n = Math.ceil(seconds * RATE);
	for (let i = 0; i <= n; i++) { const v = at(i / RATE); out.push(v[0], v[1], v[2], v[3]); }
	return out;
}
/** Where what is dropped comes to rest: the foot of the picture, whatever its shape, so nothing lies in mid-air (Jon, 2026-12-29). */
const FLOOR = 0.975;
/** How fast paper comes down, in stage heights a second. */
const DRIFT = 0.27;
/** Something let go of at (x, y) at `from`, thrown by (vx, vy), that ends up on the floor, and stays until `gone` and a moment at the least. */
function falling(kind, seconds, from, gone, x, y, vx, vy, spin, flutter) {
	const ground = FLOOR - 0.008 * Math.abs(Math.sin(x * 50 + spin)), down = flutter ? (ground - y - vy * 0.3) / DRIFT : (-vy + Math.sqrt(vy * vy + 3.6 * (ground - y))) / 1.8;
	gone = Math.min(seconds - 0.45, Math.max(gone, from + down + 0.8));
	const size = { paper: 0.045, bolt: 0.022, mug: 0.05, star: 0.03, puff: 0.06 }[kind];
	return {
		kind, size,
		track: track(seconds, (t) => {
			const s = t - from;
			if (s < 0 || t > gone + 0.4) return [x, y, 0, 0];
			// Paper drifts from side to side; everything else drops and bounces once.
			let px = x + vx * Math.min(s, 1.4), py = flutter ? y + vy * Math.min(s, 0.3) + DRIFT * s : y + vy * s + 0.9 * s * s, turn = spin * s;
			if (flutter) { px += 0.022 * Math.sin(s * 5 + x * 9); turn = 0.5 * Math.sin(s * 5 + x * 9 + 0.8); }
			if (py > ground) {
				if (!flutter) { const landed = down, b = s - landed; py = ground - Math.max(0, 0.16 * b - 0.9 * b * b); px = x + vx * Math.min(landed + 0.15, 1.4); turn = spin * landed; }
				else { py = ground; px = x + vx + 0.02 * Math.sin(x * 40); turn = 0.12 * Math.sin(x * 30); }
			}
			return [px, py, turn, clamp((gone + 0.4 - t) / 0.4, 0, 1)];
		}),
	};
}
const hover = (t, seed) => 0.006 * Math.sin(t * 5.2 + seed * 6) + 0.004 * Math.sin(t * 8.7 + seed);
/** A clanker: its track (across, down, tilt, 1 facing right or -1), the state it shows from each time, what it says, and what its arms do from each time (clanker-acts.mjs ACTS), "" for what suits its state. */
const robot = (who, size, at, seconds, shows, sounds, acts) => ({ who, size, track: track(seconds, at), shows, sounds: sounds || [], acts: acts || [] });
/** Which way it faces: the way it is going. */
const facing = (keys, t) => { const d = along(keys, t + 0.12) - along(keys, t - 0.02); return d < -0.002 ? -1 : 1; };

/**
 * The errands. Each takes a `roll` from 0 to 1 and how many can take part, and gives { seconds, actors, props, crash }: `crash` is
 * when June hears it, or null. `way` 1 goes left to right; the caller mirrors the other way.
 */
export const ERRANDS = {
	// There and gone, in a hurry.
	cross(roll) {
		const seconds = 3.6 + roll * 1.6, y = 0.42 + roll * 0.16, keys = [[0, -0.2], [seconds * 0.35, 0.3], [seconds * 0.5, 0.36], [seconds, 1.2]];
		return { seconds, crash: null, props: [], actors: [robot(0, 0.17 + roll * 0.05, (t) => [along(keys, t), y + hover(t, roll), 0.16 * clamp((along(keys, t + 0.05) - along(keys, t - 0.05)) * 9, -1, 1), 1], seconds, [[0, "idle"]], [], [[0, ["dash", "soar", "stream"][Math.floor(roll * 2.99)]]])] };
	},
	// Checking its list, stopping to read it, and away.
	checklist(roll) {
		const seconds = 6.4, y = 0.46, keys = [[0, -0.2], [1.8, 0.2 + roll * 0.12], [3.9, 0.22 + roll * 0.12], [seconds, 1.2]];
		return { seconds, crash: null, props: [], actors: [robot(0, 0.2, (t) => [along(keys, t), y + hover(t, roll), t > 1.8 && t < 3.9 ? 0.07 * Math.sin(t * 6) : 0.1, 1], seconds, [[0, "reporting"]], [[2.4, "beep"]])] };
	},
	// Halfway there it forgets what for, goes back, and comes again with its list.
	forgot(roll) {
		const seconds = 8.6, keys = [[0, -0.2], [1.6, 0.34], [2.7, 0.35], [4.3, -0.22], [5.3, -0.22], [seconds, 1.22]];
		return { seconds, crash: null, props: [], actors: [robot(0, 0.19, (t) => [along(keys, t), 0.47 + hover(t, roll), t > 1.6 && t < 2.7 ? 0.14 * Math.sin((t - 1.6) * 9) : 0.12, facing(keys, t)], seconds, [[0, "idle"], [1.7, "sheepish"], [4.4, "reporting"]], [[1.9, "BLIP?"]], [[0, "dash"], [1.6, "puzzled"], [2.8, ""]])] };
	},
	// A stack of paper carried much too fast, shedding sheets all the way.
	papers(roll) {
		const seconds = 7.2, keys = [[0, -0.2], [2.2, 0.24], [2.7, 0.27], [3.6, 0.21], [4.8, 0.24], [seconds, 1.2]], y = 0.47, props = [];
		for (let i = 0; i < 9; i++) { const from = 0.9 + i * 0.12 + (i > 3 ? 1 : 0), a = i * 2.4 + roll * 6; props.push(falling("paper", seconds, from, 5.2 + i * 0.1, along(keys, from) + 0.05, y - 0.02, 0.06 * Math.cos(a), i > 3 ? -0.5 : -0.1, 0, true)); }
		return { seconds, crash: 2.4, props, actors: [robot(0, 0.2, (t) => [along(keys, t), y + hover(t, roll) + (t > 3.6 && t < 5 ? 0.14 * Math.sin((t - 3.6) / 1.4 * Math.PI) : 0), t > 2.2 && t < 2.9 ? 0.35 * Math.sin((t - 2.2) * 14) * (2.9 - t) : 0.12, facing(keys, t)], seconds, [[0, "reporting"], [2.3, "dizzy"], [2.9, "sheepish"], [5, "idle"]], [[2.35, "CLONK"], [3.4, "whrrr…"]])] };
	},
	// Straight into the bookcase.
	bump(roll) {
		const seconds = 6.6, hit = 1.7, x = 0.24 + roll * 0.07, keys = [[0, -0.2], [hit * 0.6, x - 0.2], [hit, x], [hit + 0.5, x - 0.12], [3.9, x - 0.1], [seconds, 1.2]], y = 0.44, props = [];
		for (let i = 0; i < 4; i++) props.push(falling("bolt", seconds, hit, 4.8, x + 0.03, y - 0.04, 0.16 * Math.cos(i * 2.1 + 1), -0.35 - i * 0.06, 9 - i * 5, false));
		for (let i = 0; i < 3; i++) { const a = i * 2.1; props.push({ kind: "star", size: 0.032, track: track(seconds, (t) => { const s = t - hit, on = s > 0.1 && s < 2; return [along(keys, t) + 0.055 * Math.cos(s * 4 + a), y - 0.13 + 0.018 * Math.sin(s * 4 + a) + 0.05 * clamp(s * 2, 0, 1), s, on ? 1 : 0]; }) }); }
		return { seconds, crash: hit, props, actors: [robot(0, 0.2, (t) => { const s = t - hit; return [along(keys, t), y + hover(t, roll) + (s > 0 && s < 2.2 ? 0.05 * ease(clamp(s * 2, 0, 1)) * (1 - ease(clamp((s - 1.6) / 0.6, 0, 1))) : 0), s < 0 ? 0.2 : s < 2.1 ? -0.5 * Math.exp(-s * 1.6) * Math.cos(s * 9) + 0.14 * Math.sin(s * 5) : 0.12, 1]; }, seconds, [[0, "idle"], [hit, "dizzy"], [hit + 2.1, "sheepish"], [seconds - 1.6, "idle"]], [[hit, "CLONK"], [hit + 2.3, "whrrr…"]], [[0, "soar"], [hit, "wrecked"], [4.6, "limp"]])] };
	},
	// Going so fast it goes head over heels, and takes a bow for it.
	tumble(roll) {
		const seconds = 6, keys = [[0, -0.2], [1.1, 0.06], [2.1, 0.22], [4, 0.23], [seconds, 1.2]], y = 0.46;
		return { seconds, crash: null, props: [], actors: [robot(0, 0.19, (t) => { const s = clamp((t - 1.1) / 1, 0, 1); return [along(keys, t), y + hover(t, roll) - 0.17 * Math.sin(s * Math.PI), s > 0 && s < 1 ? ease(s) * 2 * Math.PI : t > 2.1 && t < 4 ? 0.1 * Math.sin((t - 2.1) * 8) : 0.1, 1]; }, seconds, [[0, "idle"], [1.1, "dizzy"], [2.15, "proud"], [4.1, "idle"]], [[2.3, "DING!"]], [[0, "dash"], [1.1, "tossed"], [2.1, "flex"], [4.1, "dash"]])] };
	},
	// Up from behind the desk, a good look at the two of you, and down again when it is noticed.
	peek(roll) {
		const seconds = 5.4, x = 0.14 + roll * 0.14, up = [[0, 1.2], [0.9, 0.62], [3.6, 0.6], [4, 0.56], [4.9, 1.2]];
		return { seconds, crash: null, props: [], actors: [robot(0, 0.24, (t) => [x, along(up, t) + hover(t, roll) * 0.6, t > 1 && t < 3.6 ? 0.16 * Math.sin((t - 1) * 2.4) : 0, 1], seconds, [[0, "idle"], [3.5, "sheepish"]], [[1.2, "BLIP?"]], [[1.1, "wave"], [3.5, ""]])] };
	},
	// Coffee for June. The mug gets most of the way.
	mug(roll) {
		const seconds = 7.4, drop = 2.5, keys = [[0, -0.2], [2.3, 0.22], [3.4, 0.2], [5, 0.2], [seconds, -0.25]], y = 0.46, held = (t) => [along(keys, t) + 0.065, y + 0.02 + hover(t, roll), 0.3 * Math.sin(t * 7) * clamp(t / 2, 0, 1), 1];
		const fall = falling("mug", seconds, drop, 5.6, held(drop)[0], held(drop)[1], 0.05, -0.28, 7, false), n = Math.floor(drop * RATE);
		for (let i = 0; i <= n; i++) { const v = held(i / RATE); for (let k = 0; k < 4; k++) fall.track[i * 4 + k] = v[k]; }
		return { seconds, crash: 3.4, props: [fall], actors: [robot(0, 0.2, (t) => [along(keys, t), y + hover(t, roll) + (t > drop && t < 3.4 ? 0.06 * Math.sin((t - drop) / 0.9 * Math.PI) : 0), t < drop ? 0.1 * Math.sin(t * 7) : t < 3.4 ? 0.3 : 0, facing(keys, t)], seconds, [[0, "idle"], [drop + 0.9, "sheepish"]], [[0.8, "beep"], [3.4, "CLONK"], [4.4, "whrrr…"]], [[0, "carry"], [drop, "flail"], [3.4, ""]])] };
	},
	// Two in a hurry, in opposite directions, at the same height.
	collide(roll) {
		const seconds = 6.6, hit = 1.8, x = 0.25 + roll * 0.06, y = 0.45, props = [];
		for (let i = 0; i < 7; i++) { const a = i * 0.9 + 0.3; props.push(i < 5 ? falling("paper", seconds, hit, 4.6 + i * 0.1, x + 0.01 * i, y, 0.17 * Math.cos(a), -0.45 - 0.1 * Math.sin(a), 0, true) : falling("bolt", seconds, hit, 4.4, x, y, 0.2 * Math.cos(a * 2), -0.4, 8, false)); }
		const one = (side, seed) => { const keys = side < 0 ? [[0, -0.2], [hit, x - 0.055], [hit + 0.45, x - 0.17], [3.9, x - 0.16], [seconds, 1.2]] : [[0, 1.2], [hit, x + 0.055], [hit + 0.45, x + 0.19], [4.2, x + 0.17], [seconds, -0.25]]; return (t) => { const s = t - hit; return [along(keys, t), y + hover(t, seed) + (t > 3.9 ? side * 0.09 * ease(clamp((t - 3.9) / 0.8, 0, 1)) : 0), s < 0 ? -side * 0.18 : s < 1.8 ? side * 0.6 * Math.exp(-s * 1.8) * Math.cos(s * 9) : 0, s > 1.9 || s < 0 ? -side : -side]; }; };
		return { seconds, crash: hit, pair: true, props, actors: [robot(0, 0.19, one(-1, roll), seconds, [[0, "reporting"], [hit, "dizzy"], [hit + 1.8, "sheepish"], [5, "idle"]], [[hit, "CLONK"]], [[0, "dash"], [hit, "wrecked"], [5, "limp"]]), robot(1, 0.2, one(1, roll + 0.4), seconds, [[0, "idle"], [hit, "dizzy"], [hit + 1.9, "idle"]], [[hit + 1.9, "BEEP"]], [[0, "soar"], [hit, "wrecked"], [5.2, "dash"]])] };
	},
	// One after the other, and the last cannot keep up.
	convoy(roll) {
		const seconds = 6, run = (late, wobble) => { const keys = [[late, -0.2], [late + 1.8, 0.35], [late + 4, 1.2]]; return (t) => [along(keys, t), 0.44 + late * 0.03 + hover(t, late + roll) + wobble * 0.02 * Math.sin(t * 11), 0.14 + wobble * 0.16 * Math.sin(t * 9), 1]; };
		return { seconds, crash: null, pair: true, props: [], actors: [robot(0, 0.18, run(0, 0), seconds, [[0, "reporting"]], [], [[0, "dash"]]), robot(1, 0.17, run(0.9, 1), seconds, [[0, "idle"]], [[2.6, "whrrr…"]], [[0, "stream"]])] };
	},
	// Something done, and nobody more pleased about it.
	victory(roll) {
		const seconds = 5.2, keys = [[0, -0.2], [1.2, 0.2], [3.6, 0.28], [seconds, 1.2]];
		return { seconds, crash: null, props: [], actors: [robot(0, 0.2, (t) => [along(keys, t), 0.46 - (t > 1.2 && t < 3.6 ? 0.05 * Math.abs(Math.sin((t - 1.2) * 5.2)) : 0) + hover(t, roll), t > 1.2 && t < 3.6 ? 0.16 * Math.sin((t - 1.2) * 5.2) : 0.12, 1], seconds, [[0, "idle"], [1.1, "proud"], [3.7, "idle"]], [[1.4, "DING!"]], [[0, "soar"], [1.1, "pump"], [3.9, "soar"]])] };
	},
};
/** The same errand going the other way. */
function mirrored(e) {
	const turn = (track) => track.map((v, i) => (i % 4 === 0 ? 1 - v : i % 4 === 2 ? -v : v));
	for (const a of e.actors) a.track = turn(a.track).map((v, i) => (i % 4 === 3 ? -v : v));
	for (const p of e.props) p.track = turn(p.track);
	return e;
}
/**
 * The next errand for COUNT clankers: { name, seconds, actors, props, crash }, none of the last few (`done`). `rolls` are three
 * numbers from 0 to 1: which, how, and which way. June keeps to the right, so most happen on the left, where there is room.
 */
export function errand(count, done, rolls, named) {
	if (count < 1) return null;
	const able = Object.keys(ERRANDS).filter((name) => count > 1 || (name !== "collide" && name !== "convoy")), fresh = able.filter((name) => done.slice(-Math.min(5, able.length - 2)).indexOf(name) < 0);
	const name = named && ERRANDS[named] ? named : fresh[Math.min(fresh.length - 1, Math.floor(rolls[0] * fresh.length))];
	const e = Object.assign({ name }, ERRANDS[name](rolls[1]));
	return rolls[2] > 0.72 && ["cross", "convoy", "tumble", "checklist"].indexOf(name) >= 0 ? mirrored(e) : e;
}
/** What a poked one looks like on its way, so its drawings can be at hand. */
export const THROWN = ["dizzy", "sheepish"];
const BOUNCES = ["BONK", "PANG", "DOINK"];
/**
 * Errand E from T on, once actor WHICH has been poked at (x, y) (Jon, 2026-12-29): off it goes, away from the finger and back into the
 * room, off the walls and the ceiling with its hover misfiring, until it crashes; then up again, dizzy, and away. Poked on its way, it
 * goes again, harder. ROOM is what is in view, in the stage's measures: { left, right, top, bottom }, and `wide`, its width over its
 * height, and `unit`, what sizes are in, over its height; and `her`, June in front of it all: { left, right } at her head, { wideLeft, wideRight } from `low` down. It bounces off her
 * more often than it passes behind, so that most of it is seen. Everyone else carries on, and up to T nothing changes. What a clanker's track has fourth is its way and, here, how far back it is.
 */
export function struck(e, which, t, x, y, room, roll) {
	const was = e.actors[which], now = sample(was.track, t), hits = (was.hits || 0) + 1, bulk = was.size * (room.unit || 1), step = 1 / RATE, wide = room.wide, start = Math.floor(t * RATE);
	let dice = roll;
	const next = () => { dice = (dice * 9301 + 0.49297) % 1; return dice; };
	let px = now[0], py = now[1], turn = now[2], deep = Math.abs(now[3]);
	const way = now[3] < 0 ? -1 : 1, out = was.track.slice(0, start * 4).concat([px, py, turn, way * deep]);
	let dx = (px - x) * wide, dy = py - y;
	const off = Math.hypot(dx, dy);
	if (off < 0.004) { dx = next() - 0.5; dy = -0.3; }
	const hard = Math.min(1.5, 0.9 + 0.15 * hits), far = Math.hypot(dx, dy);
	let vx = dx / far * 1.5 * hard, vy = dy / far * 0.8 * hard - 0.6, spin = (dx < 0 ? -1 : 1) * (9 + 6 * next()), kick = 0.35, said = 0, crash = -1, s = 0;
	if (Math.abs(vx) < 0.7) vx = vx < 0 ? -0.7 : 0.7;
	const wild = 1.7 + 0.25 * Math.min(hits, 4), sounds = was.sounds.filter((one) => one[0] <= t).concat([[t + 0.02, "WHRRR!"]]);
	const her = room.her || null, body = (bulk * 0.3) / wide, mid = her ? (her.left + her.right) / 2 : 0;
	// The gaps beside her that it fits in, and whether it is behind her now.
	const fits = [her !== null && her.left - room.left > body * 1.6, her !== null && room.right - her.right > body * 1.6], hidden = () => her !== null && px > her.left && px < her.right;
	let behind = false;
	// Behind her shoulders is as far down as it is seen to go; it crashes there, and drops to the floor from it.
	const ground = () => Math.min(FLOOR - bulk * 0.36 * deep, her !== null && px > her.wideLeft - body && px < her.wideRight + body ? Math.max(her.low, 0.3) : 1);
	const bounce = () => { spin = -spin * 0.8 + (next() - 0.5) * 12; if (s - said > 0.3 && s < wild) { said = s; sounds.push([t + s, BOUNCES[Math.floor(next() * 3)]]); } };
	// Out of control, in steps a quarter of a sample long, until it is down for good.
	while (crash < 0 && s < wild + 3) {
		for (let i = 0; i < 4 && crash < 0; i++) {
			const h = step / 4, half = bulk * 0.36 * deep, falls = s >= wild && (!hidden() || s > wild + 1);
			s += h;
			vy += (falls ? 2.6 : 0.9) * h;
			deep += (0.58 - deep) * Math.min(1, 1.5 * h);
			if (!falls && s > kick) { kick = s + 0.22 + 0.2 * next(); vx += (next() - 0.5) * 1.8; vy -= 0.2 + next() * 0.7; spin += (next() - 0.5) * 12; }
			const fast = Math.hypot(vx, vy), most = 1.9 * hard;
			if (fast > most) { vx *= most / fast; vy *= most / fast; }
			px += vx / wide * h; py += vy * h; turn += spin * h;
			if (her !== null) {
				const left = px < mid, edge = left ? her.left : her.right, inside = left ? px > edge - half / wide : px < edge + half / wide, into = left ? vx > 0 : vx < 0;
				if (!inside) behind = false;
				else if (into && !behind && fits[left ? 0 : 1]) { if (falls || next() < 0.75) { vx = -vx * 0.9; bounce(); } else behind = true; }
				// It does not stop there: out by the side with more room.
				if (hidden() && Math.abs(vx) < 1) vx += (mid - room.left > room.right - mid ? -1 : 1) * 6 * h;
			}
			if (px < room.left + half / wide && vx < 0) { vx = -vx * 0.86; bounce(); }
			if (px > room.right - half / wide && vx > 0) { vx = -vx * 0.86; bounce(); }
			if (py < room.top + half && vy < 0) { vy = -vy * 0.7; bounce(); }
			if (py > ground() && vy > 0) { if (falls) { crash = s; py = ground(); } else { vy = -vy * 0.9; bounce(); } }
		}
		out.push(px, py, turn, way * deep);
	}
	const whole = 2 * Math.PI, hit = out.length / 4 / RATE - step, low = py, from = px, at = turn, over = Math.round((at - Math.PI) / whole) * whole + Math.PI + 0.2, up = Math.round(at / whole) * whole, side = px < (her ? mid : 0.5) ? -1 : 1;
	sounds.push([hit, "CRASH!"], [hit + 2.1, "bzzt…"]);
	// On its head, then up on its hover again, and off by the nearer side without looking back.
	const rise = 1.5, leave = 2.7, long = 4.9, settle = (b) => 0.09 * Math.sin(b * 7);
	const lies = Math.max(low, FLOOR - bulk * 0.36 * deep), drops = lies - low > 0.02, down = (b) => (drops ? Math.min(lies, low - 0.5 * b + 2.4 * b * b) : low - Math.max(0, 0.5 * b - 2.4 * b * b));
	for (let b = step; b <= long + step / 2; b += step) {
		const lifted = ease(clamp((b - rise) / 0.8, 0, 1)), going = clamp((b - leave) / (long - leave), 0, 1);
		out.push(
			from + (side < 0 ? -0.3 - from : 1.3 - from) * going * going + 0.012 * Math.sin(b * 9) * lifted,
			mix(down(b), 0.45, lifted) + hover(b, roll) * lifted + 0.03 * Math.sin(b * 6) * going,
			mix(mix(at, over, ease(clamp(b / 0.3, 0, 1))) + settle(b) * (b < rise ? 1 : 0), up + 1.6 * settle(b), lifted),
			way * deep);
	}
	const seconds = Math.max(e.seconds, out.length / 4 / RATE - step), props = [];
	// What it let go of falls from where it was; what circled it is gone, and nothing it had yet to drop appears.
	for (const p of e.props) {
		const held = sample(p.track, t);
		if (held[3] < 0.01 || p.kind === "star") continue;
		props.push(p.kind === "mug" && e.crash !== null && t < e.crash ? falling("mug", seconds, t, t + 2.4, held[0], held[1], 0.1 * side, -0.3, 9, false) : p);
	}
	for (let i = 0; i < 3; i++) props.push(falling("bolt", seconds, t, t + 1.6, now[0], now[1], (0.35 * next() - 0.17) / wide, -0.3 - 0.3 * next(), 11 - i * 7, false));
	for (let i = 0; i < 5; i++) props.push(falling("bolt", seconds, hit, hit + 2, from, low - 0.02, (i - 2) * 0.1 / wide, -0.7 - 0.25 * next(), 12 - i * 6, false));
	for (let i = 0; i < 4; i++) { const a = (i - 1.5) * 0.7, reach = 0.13 + 0.04 * next(); props.push({ kind: "puff", size: 0.07 + 0.03 * next(), track: track(seconds, (c) => { const b = c - hit, o = 1 - Math.exp(-4 * Math.max(0, b)); return [from + Math.sin(a) * reach * o / wide, low - Math.cos(a) * reach * o, a + b * 0.4, b < 0 ? 0 : clamp((1.1 - b) / 0.6, 0, 1)]; }) }); }
	for (let i = 0; i < 3; i++) props.push({ kind: "star", size: 0.03, track: track(seconds, (c) => { const b = c - hit, a = b * 4 + i * whole / 3, p = sample(out, c); return [p[0] + 0.05 * Math.cos(a) / wide, p[1] - bulk * deep * 0.55 + 0.014 * Math.sin(a), b, b > 0.3 && b < 3.4 ? 1 : 0]; }) });
	const thrown = { who: was.who, size: was.size, hits, track: out, sounds, shows: was.shows.filter((one) => one[0] <= t).concat([[t, "dizzy"], [hit + rise + 0.9, "sheepish"]]), acts: (was.acts || []).filter((one) => one[0] <= t).concat([[t, "tossed"], [hit, "wrecked"], [hit + rise + 0.9, "limp"]]) };
	return Object.assign({}, e, { name: "struck", seconds, crash: hit, props, actors: e.actors.map((a, i) => (i === which ? Object.assign({}, a, thrown) : a)) });
}
/** Where (X, Y) of a stage W by H is on the floor behind June, sized by BACK (stage.mjs layout), which is as near as her VIEW { faceX, faceY, face, zoom } has the room, and what is in view of it (struck). */
export function seat(view, w, h, back, absent, x, y) {
	const near = Math.max(1, view.zoom), inX = (v) => (view.faceX + (v - view.faceX) / near) / w, inY = (v) => (view.faceY + (v - view.faceY) / near) / h, at = (k) => inX(view.faceX + view.face * k);
	return { x: inX(x), y: inY(y), room: { left: inX(0), right: inX(w), top: inY(0), bottom: inY(h), wide: w / h, unit: back / h, her: absent ? null : { left: at(-0.6), right: at(0.6), wideLeft: at(-1.1), wideRight: at(1.1), low: inY(view.faceY + view.face * 0.6) } } };
}
/** Whether (X, Y) is on June herself, near enough, who stands before the rest. */
export function onHer(view, x, y) {
	const across = Math.abs(x - view.faceX) / view.face, down = (y - view.faceY) / view.face;
	return down > -0.75 && across < (down < 0.5 ? 0.6 : 1.1);
}
/** The four numbers of a track at time T, between its samples. */
export function sample(track, t) {
	const last = track.length / 4 - 1, at = clamp(t * RATE, 0, last), i = Math.min(last - 1, Math.floor(at)), f = at - i, out = [];
	for (let k = 0; k < 4; k++) { const a = track[i * 4 + k], b = track[(i + 1) * 4 + k]; out.push(k === 3 && a * b < 0 ? a : a + (b - a) * f); }
	return out;
}
/** What of a list of [time, value] holds at T, or "" before the first; with FOR, only that long after it. */
export function during(list, t, long) {
	for (let i = list.length - 1; i >= 0; i--) if (t >= list[i][0]) return long === undefined || t < list[i][0] + long ? list[i][1] : "";
	return "";
}
