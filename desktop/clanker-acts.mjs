// What a clanker does with its body (Jon, 2026-12-29: "waving arms, damage, comical over the top reactions"). In the comic it is a
// puppet of painted pieces on joints: its body, what is on its head, two arms with their hands, and what goes wrong with it. Each state
// of clankers.mjs CLANKER_STATES has a stance, which is also how its still picture stands, and acts that leave it and come back to it.
// All of it is worked out here as tracks of its joints, RATE times a second. The desktop (ClankerPuppet.qml) and the phone
// (ClankerPuppet.kt) only play them. Places are fractions of the drawing, which faces left; angles are degrees.
// Plain functions for QML's engine, QuickJS and Node: no object spread, Object.fromEntries, Array.prototype.at or flatMap.

export const RATE = 30;
/**
 * The joints. The whole of it: `x`, `y` from its place, `tilt` clockwise, `tall` stretched (and as much thinner). `top`: how far what is
 * on its head leans, `spin` how wide it is seen, for turning. Each arm, the one it has forward (l) and the other (r): how far its upper
 * arm (u) and forearm (f) are lifted outward from hanging (0) through level (90) to straight up (180), how long its upper arm is (s),
 * its hand (h, HANDS) and how far its forearm hangs off on a spring (o). Then what is wrong, each from 0 to 1: its eye out on a spring,
 * a lump, a plaster, dents and soot, its glass cracked, a panel sprung.
 */
export const JOINTS = ["x", "y", "tilt", "tall", "top", "spin", "lu", "lf", "ls", "lh", "lo", "ru", "rf", "rs", "rh", "ro", "pop", "lump", "plaster", "hurt", "shatter", "hatch"];
export const HANDS = ["open", "claw", "fist", "wrench", "list", "flag"];
const HELD = ["lh", "rh"], NUMBER = {};
JOINTS.forEach((name, i) => (NUMBER[name] = i));
const REST = { x: 0, y: 0, tilt: 0, tall: 1, top: 0, spin: 1, lu: 54, lf: 175, ls: 1, lh: "open", lo: 0, ru: 10, rf: 7, rs: 1, rh: "claw", ro: 0, pop: 0, lump: 0, plaster: 0, hurt: 0, shatter: 0, hatch: 0 };
const STANCES = {
	idle: {},
	reporting: { lh: "list" },
	proud: { y: -0.021, ru: 15, rf: 171, rs: 0.57, rh: "open" },
	asking: { x: 0.004, tilt: -9, lu: 124, lf: 175, ls: 0.62, ru: -30, rf: 134, rs: 1.16, rh: "open" },
	sheepish: { x: -0.003, y: 0.02, tilt: 4, lu: 96, lf: 209, ls: 0.81 },
	alarmed: { x: -0.002, tilt: 7, top: 24, lu: -84, lf: 131, ls: 0.3, ru: -46, rf: 143, rs: 1, rh: "open" },
	working: { tilt: -6, lu: -104, lf: 50, ls: 0.5, lh: "claw", ru: 13, rf: 172, rs: 1.12, rh: "wrench" },
	resting: { y: 0.04, top: -38, lu: 12, lf: 5, ls: 1, lh: "claw", ru: 7, rf: 3 },
	dizzy: { y: 0.02, tilt: -13, top: 16 },
};
/** How a state stands: every joint by name, its hands by theirs. */
export function stance(state) { return Object.assign({}, REST, STANCES[state] || {}); }

const TAU = 2 * Math.PI, clamp = (v, a, b) => Math.min(b, Math.max(a, v)), smooth = (u) => u * u * (3 - 2 * u);
// How a joint gets to a key: "in" gathers speed, "out" loses it, "over" goes past and springs back.
const WAYS = { in: (u) => u * u, out: (u) => 1 - (1 - u) * (1 - u), over: (u) => 1 + 2.7 * Math.pow(u - 1, 3) + 1.7 * Math.pow(u - 1, 2), line: (u) => u };
function along(keys, t) {
	if (t <= keys[0][0]) return keys[0][1];
	for (let i = 1; i < keys.length; i++) if (t <= keys[i][0]) {
		const a = keys[i - 1], b = keys[i], u = (t - a[0]) / (b[0] - a[0]);
		return a[1] + (b[1] - a[1]) * (WAYS[b[2]] || smooth)(u);
	}
	return keys[keys.length - 1][1];
}
/** A joint shaking, `size` either way, `fast` times a second, from A to B seconds, in and out of it within a moment. */
const shake = (joint, a, b, size, fast, late) => ({ joint, a, b, size, fast, late: late || 0 });
/** Something thrown from (x, y) at `at`, by (vx, vy) a second, falling by `falls`, for `long` seconds; `grows` as it goes. */
const thrown = (kind, at, x, y, vx, vy, more) => Object.assign({ kind, at, x, y, vx, vy, falls: 1.6, turns: 3, long: 0.9, size: 0.06, grows: 0 }, more || {});
const puff = (at, x, y, vx, vy, size) => thrown("puff", at, x, y, vx, vy, { falls: -0.12, turns: 1, long: 0.9, size: size || 0.1, grows: 1.1 });
function burst(kind, at, x, y, many, speed, more) {
	const out = [];
	for (let i = 0; i < many; i++) { const a = (-0.95 + (0.9 * (i + 0.5)) / many) * Math.PI + 0.02; out.push(thrown(kind, at + (i % 3) * 0.02, x, y, speed * Math.cos(a) * (0.8 + 0.2 * (i % 2)), speed * Math.sin(a), Object.assign({ turns: i % 2 ? 4 : -4 }, more || {}))); }
	return out;
}
/** Stars going round its head from A to B. */
const stars = (a, b) => [0, 1, 2].map((i) => ({ kind: "star", at: a, long: b - a, round: i / 3, size: 0.09 }));
const BOLT = { size: 0.045, falls: 2.2 }, SPARK = { size: 0.07, long: 0.4, falls: 0.6 }, DROP = { size: 0.05, long: 0.6, falls: 1.4 };

/**
 * Its acts: `for`, the states it does them in; `long`, in seconds; `keys`, [when, value, way] for each joint it moves, from the stance at
 * the start and back to it by the end; `shakes`; `eyes`, [when, a state] for its eye to be as in, "" for its own again; `says`, [when,
 * words] lettered beside it; `heard`, [when, a sound of sounds.mjs]; and `bits`, what flies off it. `talk`: also good while it speaks.
 */
export const ACTS = {
	// The big hello.
	wave: { for: ["idle", "reporting", "asking"], talk: true, long: 3.2, keys: { ru: [[0.4, 62, "over"], [2.6, 62]], rf: [[0.4, 172, "over"], [2.6, 172]], rh: [[0.2, "open"], [2.8, "claw"]], tilt: [[0.5, -7], [2.6, -7]], tall: [[0.2, 0.93], [0.5, 1.06], [0.9, 1]] }, shakes: [shake("rf", 0.5, 2.6, 26, 2.6), shake("tilt", 0.5, 2.6, 2.5, 2.6, 0.1), shake("top", 0.4, 2.8, 16, 2.6)], says: [[0.4, "BEEP!"]], heard: [[0.4, "beep"]] },
	// A hand over its eye, and a look out to sea.
	lookout: { for: ["idle"], long: 4.6, keys: { ru: [[0.5, -62], [4, -62]], rf: [[0.5, 246], [4, 246]], rs: [[0.5, 0.5], [4, 0.5]], rh: [[0.3, "open"], [4.2, "claw"]], x: [[0.9, -0.03], [1.9, -0.03], [2.3, 0.04], [3.5, 0.04]], tilt: [[0.9, -10], [1.9, -10], [2.3, 9], [3.5, 9]] } },
	// What is on its head spins up until it takes off, stops to think, and drops.
	takeoff: { for: ["idle", "proud"], long: 4.8, whirl: [0.2, 2.9, 7], keys: { y: [[0.6, 0.02], [1.2, -0.02, "in"], [2.3, -0.16], [2.95, -0.15], [3.35, 0.03, "in"], [3.55, -0.02], [3.8, 0]], tall: [[0.6, 0.93], [1.3, 1.09], [2.9, 1.04], [3.33, 1.1], [3.42, 0.72, "in"], [3.7, 1.08], [4, 1]], lu: [[1.2, 20], [2.9, 20], [3.1, 100], [3.5, 60]], lf: [[1.2, 20], [2.9, 20], [3.1, 160, "over"]], ru: [[2.9, 6], [3.1, 80], [3.5, 14]], rf: [[2.9, 6], [3.1, 130, "over"], [3.6, 10]] }, shakes: [shake("lf", 1.2, 2.9, 7, 5), shake("rf", 1.2, 2.9, 7, 5, 0.5), shake("tilt", 0.8, 2.9, 2, 6)], eyes: [[2.9, "alarmed"], [3.9, ""]], says: [[1, "whrrrr"], [3.35, "BONK"]], heard: [[0.3, "rotor"], [3.35, "clonk"]], bits: burst("puff", 3.35, 0.5, 0.86, 4, 0.35, { falls: -0.1, long: 0.7, size: 0.1, grows: 1 }) },
	// Bolts, three of them, round and round. Two come back.
	juggle: { for: ["idle", "proud"], long: 6, juggles: [0.5, 4.4], keys: { lu: [[0.4, 60], [4.6, 60]], lf: [[0.4, 128], [4.5, 128], [4.8, 170, "over"], [5.4, 175]], ru: [[0.4, 16], [4.6, 16]], rf: [[0.4, 128], [4.6, 128]], rs: [[0.4, 0.7], [4.6, 0.7]], rh: [[0.3, "open"], [5.1, "claw"]], y: [[4.55, 0], [4.72, 0.05, "in"], [5, 0]], tall: [[4.5, 1], [4.66, 0.8, "in"], [4.9, 1.05], [5.2, 1]], lump: [[4.62, 0], [4.95, 1, "over"], [5.7, 1], [6, 0]] }, shakes: [shake("lf", 0.6, 4.4, 13, 1.6), shake("rf", 0.6, 4.4, 13, 1.6, 0.5), shake("tilt", 0.6, 4.4, 3, 0.8)], eyes: [[4.62, "dizzy"], [5.5, ""]], says: [[4.62, "BONK"]], heard: [[4.62, "bolts"]] },
	// Its arm comes off at the elbow. It looks. It hits it until it goes back.
	loose: { for: ["idle", "working", "sheepish", "reporting"], long: 6.4, keys: { ro: [[0.9, 0], [1.25, 0.2, "over"], [4.05, 0.2], [4.2, 0, "in"]], tilt: [[1.1, 0], [1.6, 11], [2.5, 11], [3, -4], [3.4, -9], [3.55, 12, "in"], [3.9, -9], [4.05, 14, "in"], [4.6, 0]], rf: [[0.9, 7], [1.3, 3], [4.05, 2], [4.4, 12, "over"]], ru: [[1.4, 24], [4, 24], [4.4, 10]], rh: [[0.6, "claw"]], rs: [[0.8, 1], [4.3, 1]], tall: [[3.5, 1], [3.6, 0.88], [3.8, 1], [4.05, 1], [4.14, 0.84, "in"], [4.5, 1.05], [4.8, 1]] }, shakes: [shake("ro", 1.2, 3.9, 0.035, 2.1), shake("rf", 1.2, 4, 15, 1.1), shake("rf", 4.7, 5.5, 14, 4)], eyes: [[1.2, "alarmed"], [2.6, "sheepish"], [4.3, "proud"], [5.9, ""]], says: [[1, "SPROING"], [3.55, "BONK"], [4.08, "CLONK"]], heard: [[0.95, "bolts"], [3.55, "clonk"], [4.08, "clonk"]], bits: burst("bolt", 0.95, 0.85, 0.5, 3, 0.5, BOLT).concat(burst("star", 4.1, 0.85, 0.5, 3, 0.45, { long: 0.5, size: 0.06 })) },
	// It is coming. It is coming. It went.
	sneeze: { for: ["idle", "resting", "sheepish"], long: 4.6, keys: { tilt: [[0.7, 6], [1, 4], [1.6, 12], [1.8, 10], [2.3, 17], [2.45, -24, "in"], [2.9, 6], [3.3, 0]], tall: [[0.7, 1.04], [1.6, 1.09], [2.3, 1.16], [2.47, 0.72, "in"], [2.8, 1.08], [3.1, 1]], top: [[2.3, -16], [2.5, 60, "in"], [3.4, 0, "over"]], x: [[2.35, 0.02], [2.5, 0.09, "out"], [3.6, 0]], lu: [[2.3, 70], [2.5, 100, "out"], [3.2, 54]], hatch: [[2.44, 0], [2.56, 1, "over"], [3.7, 1], [3.8, 0, "in"]] }, eyes: [[0.6, "sheepish"], [2.44, "alarmed"], [3.3, "sheepish"], [4.2, ""]], says: [[0.9, "ah…"], [1.7, "AH…"], [2.44, "KSSHH!"]], heard: [[1.95, "sneeze"], [2.5, "bolts"], [3.78, "clonk"]], bits: burst("puff", 2.44, 0.4, 0.4, 5, 0.5, { falls: 0.1, long: 0.8, size: 0.13, grows: 1.2 }).concat(burst("bolt", 2.46, 0.72, 0.45, 4, 0.7, BOLT)) },
	// Nobody is looking. Then somebody is.
	dance: { for: ["idle", "proud"], long: 5.6, keys: { lu: [[0.4, 76], [4, 76]], ru: [[0.4, 40], [4, 40]], rf: [[0.4, 120], [4, 120], [4.4, 7]], rs: [[0.4, 0.8], [4.2, 0.8]], rh: [[0.3, "open"], [4.3, "claw"]], lf: [[0.4, 120], [4, 120]] }, shakes: [shake("tilt", 0.3, 4, 13, 1.7), shake("x", 0.3, 4, 0.045, 1.7), shake("y", 0.3, 4, 0.018, 3.4, 0.25), shake("tall", 0.3, 4, 0.05, 3.4), shake("lf", 0.3, 4, 48, 1.7), shake("rf", 0.3, 4, 48, 1.7, 0.5), shake("top", 0.3, 4.3, 24, 1.7)], eyes: [[0.3, "proud"], [4.1, "alarmed"], [4.7, "sheepish"], [5.4, ""]], says: [[4.2, "BLIP?"]], heard: [[4.2, "blip"]] },
	// Both arms as far up as they go, and further.
	stretch: { for: ["idle", "resting", "working"], long: 4.4, keys: { tall: [[0.6, 0.92], [1.7, 1.2], [2.5, 1.22], [2.9, 0.94], [3.3, 1]], lu: [[0.6, 40], [1.7, 140], [2.5, 142]], lf: [[0.6, 150], [1.7, 182], [2.5, 184]], ls: [[1.7, 1.3], [2.5, 1.35]], lh: [[0.5, "open"], [2.8, "open"]], ru: [[0.6, 30], [1.7, 140], [2.5, 142]], rf: [[0.6, 120], [1.7, 184], [2.5, 186]], rs: [[1.7, 1.3], [2.5, 1.35]], rh: [[0.5, "open"], [2.9, "claw"]], y: [[1.7, -0.02], [2.6, -0.02]] }, shakes: [shake("tilt", 1.8, 2.7, 1.6, 9), shake("lf", 1.8, 2.7, 3, 9), shake("rf", 1.8, 2.7, 3, 9, 0.5)], eyes: [[0.7, "resting"], [2.9, "alarmed"], [3.3, ""]], says: [[1.7, "krrrk"]] },

	// At it with the wrench, all of it.
	hammer: { for: ["working"], talk: true, long: 4.4, blows: [0.75, 1.45, 2.15, 2.85], keys: { rf: [[0.4, 205], [0.75, 82, "in"], [1.1, 205], [1.45, 82, "in"], [1.8, 205], [2.15, 82, "in"], [2.5, 225], [2.85, 74, "in"], [3.4, 90], [3.8, 172]], ru: [[0.4, 60], [0.75, 38, "in"], [1.1, 60], [1.45, 38, "in"], [1.8, 60], [2.15, 38, "in"], [2.5, 66], [2.85, 34, "in"]], tilt: [[0.4, 2], [0.75, -15, "in"], [1.1, 2], [1.45, -15, "in"], [1.8, 2], [2.15, -15, "in"], [2.5, 6], [2.85, -20, "in"], [3.4, -8]], tall: [[0.72, 1.05], [0.82, 0.88], [1.1, 1.04], [1.42, 1.05], [1.52, 0.88], [1.8, 1.04], [2.12, 1.05], [2.22, 0.88], [2.5, 1.06], [2.82, 1.06], [2.92, 0.8], [3.3, 1]] }, says: [[0.75, "CLANK"], [2.15, "CLANK"], [2.85, "CLANG!"]], heard: [[0.75, "hammer"], [1.45, "hammer"], [2.15, "hammer"], [2.85, "hammer"], [2.95, "bolts"]] },
	// Up goes the wrench. It is watched all the way, and all the way back.
	toss: { for: ["working"], long: 6.8, keys: { rf: [[0.5, 120], [0.8, 195, "in"], [1.4, 160], [2.3, 170], [2.6, 172]], ru: [[0.5, 6], [0.8, 34], [2.3, 24]], rh: [[0.78, "open"], [5.2, "open"]], tilt: [[0.5, -12], [0.85, 4], [2.2, 5], [2.4, 22, "in"], [2.8, 8], [5, 0]], tall: [[0.5, 0.9], [0.85, 1.08], [1.4, 1], [2.36, 1], [2.46, 0.66, "in"], [2.75, 1.12], [3.1, 1]], y: [[2.38, 0], [2.5, 0.06, "in"], [3, 0]], top: [[2.38, 0], [2.5, -60, "in"], [3.4, 0, "over"]], lump: [[2.5, 0], [2.9, 1, "over"], [4.6, 1], [4.75, 0.15, "in"], [6.3, 0.15], [6.6, 0]], plaster: [[4.7, 0], [4.8, 1, "over"], [6.3, 1], [6.7, 0]], lu: [[2.4, -104], [2.8, 40], [4.3, 40], [4.6, 110], [5, 60], [5.6, -104]], lf: [[2.4, 60], [2.8, 20], [4.3, 30], [4.6, 232, "in"], [4.9, 220], [5.6, 50]], ls: [[2.5, 0.5], [2.8, 1], [5, 1], [5.6, 0.5]] }, shakes: [shake("tilt", 2.8, 4.4, 6, 1.2)], eyes: [[0.9, "asking"], [2.42, "dizzy"], [4.4, "sheepish"], [5.4, ""]], says: [[2.42, "BONK!"], [4.75, "pat pat"]], heard: [[0.8, "whrr"], [2.42, "wrench"], [2.7, "dizzy"]], bits: [{ kind: "wrench", at: 0.8, long: 1.64, arc: [0.9, 0.24, 0.5, 0.1, -0.62], size: 0.3, turns: 12 }, thrown("wrench", 2.44, 0.5, 0.08, -0.35, -0.5, { size: 0.3, falls: 2.4, turns: -9, long: 1 })].concat(stars(2.6, 4.4)) },
	// Two wires that should not have met.
	shock: { for: ["working", "alarmed", "dizzy"], long: 5, keys: { tall: [[0.6, 1], [0.7, 1.14, "in"], [1.7, 1.14], [1.85, 0.86, "in"], [2.3, 1]], lu: [[0.6, -100], [0.7, 80, "in"], [1.7, 80], [2, 20], [4, 20]], lf: [[0.7, 100, "in"], [1.7, 100], [2, 8], [4, 8]], ls: [[0.7, 1], [4, 1]], lh: [[0.6, "open"], [4.3, "open"]], ru: [[0.7, 80, "in"], [1.7, 80], [2, 12], [4, 12]], rf: [[0.7, 100, "in"], [1.7, 100], [2, 6], [4, 6]], rs: [[0.7, 1], [4, 1]], tilt: [[0.6, -8], [0.7, 0], [1.7, 0], [2.1, 10], [2.9, -6], [3.5, 0]], top: [[0.7, 0], [1.8, 0], [2.1, 40], [4, 40]], hurt: [[0.7, 0], [1, 1], [4.2, 1], [4.6, 0]], y: [[0.7, -0.05, "in"], [1.7, -0.05], [1.95, 0.03, "in"], [2.6, 0]] }, shakes: [shake("x", 0.65, 1.75, 0.014, 13), shake("tilt", 0.65, 1.75, 4, 11), shake("lf", 0.65, 1.75, 16, 12), shake("rf", 0.65, 1.75, 16, 12, 0.5), shake("top", 0.65, 1.75, 26, 13), shake("tall", 0.65, 1.75, 0.03, 14)], eyes: [[0.6, "alarmed"], [1.8, "dizzy"], [3.4, "sheepish"], [4.4, ""]], says: [[0.65, "BZZZZT!"], [2.6, "…koff"]], heard: [[0.65, "zap"], [1.9, "clonk"]], bits: burst("spark", 0.66, 0.3, 0.45, 4, 0.9, SPARK).concat(burst("spark", 0.95, 0.75, 0.4, 4, 0.9, SPARK), burst("spark", 1.3, 0.5, 0.2, 5, 0.9, SPARK), [puff(1.9, 0.5, 0.12, -0.05, -0.12, 0.14), puff(2.2, 0.55, 0.12, 0.05, -0.12, 0.11), puff(2.6, 0.4, 0.4, -0.2, -0.05, 0.12)]) },
	// Everything at once, as fast as it goes.
	frantic: { for: ["working"], talk: true, long: 3.8, keys: { ru: [[0.4, 40], [3.2, 40]], rf: [[0.4, 150], [3.2, 150]], lu: [[0.4, 50], [3.2, 50]], lf: [[0.4, 110], [3.2, 110]], ls: [[0.4, 1], [3.2, 1]], tilt: [[0.4, -10], [3.2, -10]] }, shakes: [shake("rf", 0.3, 3.2, 52, 4.4), shake("lf", 0.3, 3.2, 52, 4.4, 0.5), shake("x", 0.3, 3.2, 0.014, 8.8), shake("tall", 0.3, 3.2, 0.03, 8.8), shake("top", 0.3, 3.3, 22, 4.4)], says: [[0.6, "clank clank"], [2, "clankclank"]], heard: [[0.6, "bolts"]], bits: [puff(0.9, 0.2, 0.7, -0.25, -0.1), puff(1.4, 0.8, 0.7, 0.25, -0.1), puff(1.9, 0.2, 0.75, -0.25, -0.1), puff(2.4, 0.8, 0.72, 0.25, -0.1), puff(2.9, 0.25, 0.7, -0.25, -0.1)] },
	// Hot work.
	brow: { for: ["working"], long: 3.6, keys: { lu: [[0.6, 96], [2.4, 96], [3.1, -104]], lf: [[0.6, 214], [1.1, 238], [1.6, 208], [2, 238], [2.25, 150, "in"], [3.1, 50]], ls: [[0.6, 0.85], [2.4, 0.9], [3.1, 0.5]], tilt: [[0.7, 5], [2.4, 5]] }, eyes: [[0.6, "resting"], [2.5, ""]], says: [[2.25, "phew"]], bits: burst("drop", 2.2, 0.16, 0.24, 4, 0.55, DROP) },

	// Here is the list. Here. This.
	present: { for: ["reporting"], talk: true, long: 4, keys: { lu: [[0.4, 40], [0.7, 88, "over"], [3.2, 88]], lf: [[0.7, 160, "over"], [3.2, 160]], tilt: [[0.4, 6], [0.7, -9, "over"], [3.2, -9]], ru: [[1, -17], [3, -17]], rf: [[1, 256], [3, 256]], rs: [[1, 1.45], [3, 1.45]], rh: [[0.8, "fist"], [3.2, "claw"]] }, shakes: [shake("lf", 1, 3.1, 6, 2.2), shake("rf", 1.1, 3, 9, 2.2), shake("top", 0.7, 3, 14, 2.2)], says: [[0.7, "BEEP"], [1.8, "BEEP BEEP"]], heard: [[0.7, "beep"], [1.8, "beep"]] },
	// Down the list with a finger, and every one of them done.
	tick: { for: ["reporting"], talk: true, long: 4.6, keys: { ru: [[0.6, -17], [3.4, -17]], rf: [[0.6, 252], [1.05, 252], [1.15, 260, "in"], [1.8, 260], [1.95, 270, "in"], [2.7, 270], [2.85, 280, "in"]], rs: [[0.6, 1.5], [3.4, 1.5]], rh: [[0.4, "fist"], [3.7, "claw"]], tilt: [[0.8, -5], [3.2, -5], [3.5, 6, "over"], [4.1, 0]], tall: [[3.3, 1], [3.45, 0.92], [3.7, 1.07], [4.1, 1]] }, eyes: [[0.7, "working"], [3.3, "proud"], [4.3, ""]], says: [[1.1, "tik"], [1.9, "tik"], [2.8, "TIK!"]], heard: [[1.1, "blip"], [1.9, "blip"], [2.8, "ding"]] },
	// The list has other plans.
	fumble: { for: ["reporting"], long: 5, keys: { lh: [[0.75, "open"], [3.05, "list"]], lf: [[0.6, 165], [0.8, 200], [1.1, 130], [1.5, 200], [1.9, 120], [2.4, 195], [3, 160], [3.2, 178, "over"]], lu: [[0.8, 80], [1.5, 60], [1.9, 90], [3, 60]], ru: [[0.8, 60], [2.9, 60], [3.4, 10]], rf: [[0.8, 170], [1.1, 90], [1.5, 170], [1.9, 90], [2.4, 170], [3, 120], [3.5, 7]], rh: [[0.7, "open"], [3.4, "claw"]], x: [[0.8, 0], [1.3, -0.05], [1.9, 0.05], [2.6, -0.05], [3.2, 0]], tilt: [[1.3, -14], [1.9, 14], [2.6, -14], [3.1, 6, "over"], [3.6, 0]] }, shakes: [shake("top", 0.8, 3.2, 26, 3)], eyes: [[0.75, "alarmed"], [3.2, "sheepish"], [4.6, ""]], says: [[0.8, "WHOOP"], [3.05, "phew"]], heard: [[0.8, "whrr"], [3.05, "papers"]], bits: [{ kind: "list", at: 0.75, long: 0.75, arc: [0.12, 0.42, 0.72, 0.4, -0.2], size: 0.34, turns: 5 }, { kind: "list", at: 1.5, long: 0.8, arc: [0.72, 0.4, 0.2, 0.36, -0.22], size: 0.34, turns: -6 }, { kind: "list", at: 2.3, long: 0.75, arc: [0.2, 0.36, 0.14, 0.44, -0.3], size: 0.34, turns: 8.4 }] },

	// Up, up, up.
	pump: { for: ["proud"], talk: true, long: 4, keys: { lu: [[0.3, 70], [3.4, 70]], ru: [[0.3, 60], [3.4, 60]], rs: [[0.3, 0.9], [3.4, 0.9]], lh: [[0.2, "fist"], [3.5, "open"]], rh: [[0.2, "fist"], [3.5, "open"]], lf: [[0.3, 176], [3.4, 176]], rf: [[0.3, 176], [3.4, 176]] }, hops: [0.4, 3.4, 0.6, 0.1], shakes: [shake("ls", 0.3, 3.4, 0.3, 1.67), shake("rs", 0.3, 3.4, 0.3, 1.67), shake("top", 0.3, 3.6, 24, 1.67)], says: [[0.5, "DING!"], [2.3, "DING DING!"]], heard: [[0.5, "ding"], [2.3, "ding"]], bits: burst("star", 0.6, 0.5, 0.2, 5, 0.6, { long: 0.9, size: 0.07 }).concat(burst("star", 1.8, 0.5, 0.2, 5, 0.6, { long: 0.9, size: 0.07 })) },
	// Once round, for the pleasure of it.
	flip: { for: ["proud", "idle"], long: 3.4, keys: { tilt: [[0.5, 14], [1.35, -360, "in"], [1.6, -378, "out"], [2, -360]], y: [[0.45, 0.05], [0.95, -0.2, "out"], [1.4, 0.02, "in"], [1.7, 0]], tall: [[0.45, 0.84], [0.7, 1.12], [1.35, 1.06], [1.47, 0.8], [1.8, 1.06], [2.1, 1]], lu: [[0.6, 20], [1.3, 20], [1.6, 96, "over"], [2.8, 96]], lf: [[0.6, 40], [1.3, 40], [1.6, 160, "over"], [2.8, 160]], ru: [[0.6, 10], [1.3, 10], [1.6, 70, "over"], [2.8, 70]], rf: [[0.6, 40], [1.3, 40], [1.6, 160, "over"], [2.8, 160]], rs: [[0.6, 0.8], [2.8, 0.8]] }, unwinds: 1, says: [[1.55, "TA-DA!"]], heard: [[0.6, "tumble"], [1.55, "ding"]], bits: burst("star", 1.5, 0.5, 0.3, 6, 0.6, { long: 0.8, size: 0.07 }) },
	// A pat on its own back, and one too many.
	backpat: { for: ["proud"], long: 5.6, keys: { rf: [[0.5, 226], [0.8, 200], [1.1, 226], [1.4, 200], [1.7, 230], [1.75, 226], [2, 186]], ru: [[0.5, 40], [1.8, 40]], tilt: [[0.5, -6], [0.8, -2], [1.1, -8], [1.4, -2], [1.7, -14, "in"], [2.1, 4], [4, 4]], lo: [[1.7, 0], [1.95, 0.24, "over"], [4.1, 0.24], [4.25, 0, "in"]], lf: [[1.7, 175], [2.1, 30], [4.1, 20], [4.5, 178, "over"]], lu: [[2, 30], [4.1, 30]], tall: [[4.2, 1], [4.3, 0.86], [4.7, 1.04], [5, 1]] }, shakes: [shake("lo", 1.95, 4, 0.04, 1.9), shake("lf", 2, 4.1, 14, 1.2)], eyes: [[1.75, "alarmed"], [3, "sheepish"], [4.5, ""]], says: [[0.8, "pat"], [1.4, "pat"], [1.72, "SPROING"], [4.22, "CLICK"]], heard: [[1.72, "bolts"], [4.22, "clonk"]], bits: burst("bolt", 1.72, 0.16, 0.52, 4, 0.55, BOLT) },
	// The muscles it hasn't got.
	flex: { for: ["proud"], long: 4.2, keys: { lu: [[0.5, 96], [3.4, 96]], lf: [[0.5, 176], [1, 210, "over"], [1.8, 176], [2.2, 212, "over"], [3.4, 212]], ru: [[0.5, 92], [3.4, 92]], rf: [[0.5, 176], [1, 210, "over"], [1.8, 176], [2.2, 212, "over"], [3.4, 212]], rs: [[0.5, 0.8], [3.4, 0.8]], ls: [[0.5, 0.95], [3.4, 0.95]], lh: [[0.4, "fist"], [3.6, "open"]], rh: [[0.4, "fist"], [3.6, "open"]], tilt: [[1, -8], [1.8, 0], [2.2, 8], [3.4, 8]], tall: [[0.8, 1.05], [1, 0.93], [1.8, 1.05], [2.2, 0.92], [3.4, 0.96]] }, shakes: [shake("tilt", 2.3, 3.4, 1.4, 10)], says: [[1, "hnngh"], [2.2, "HNNGH"]] },

	// Me, me, me.
	pickme: { for: ["asking"], talk: true, long: 3.8, keys: { lu: [[0.4, 136], [3.1, 136]], lf: [[0.4, 184], [3.1, 184]], ls: [[0.4, 1.2], [1.6, 1.5], [3.1, 1.6]], tall: [[0.4, 1.04], [2, 1.12], [3.1, 1.12]], tilt: [[0.4, 4], [3.1, 6]] }, hops: [0.4, 3.1, 0.38, 0.03], shakes: [shake("lf", 0.4, 3.1, 11, 5.2), shake("top", 0.4, 3.1, 15, 5.2)], eyes: [[0.4, "alarmed"], [3.1, ""]], says: [[0.5, "BLIP! BLIP!"], [2, "BLIP!!"]], heard: [[0.5, "blip"], [2, "blip"]] },
	// It has no idea either.
	shrug: { for: ["asking", "sheepish"], talk: true, long: 3.4, keys: { lu: [[0.5, 66, "over"], [2.6, 66]], lf: [[0.5, 112, "over"], [2.6, 112]], ls: [[0.5, 0.8], [2.6, 0.8]], ru: [[0.5, 46, "over"], [2.6, 46]], rf: [[0.5, 112, "over"], [2.6, 112]], rs: [[0.5, 0.7], [2.6, 0.7]], rh: [[0.3, "open"], [2.8, "open"]], tall: [[0.3, 1.05], [0.6, 0.9, "over"], [2.5, 0.92]], tilt: [[0.6, 7], [1.5, 7], [1.9, -8], [2.6, -8]] }, says: [[0.6, "BLIP?"]], heard: [[0.6, "puzzled"]] },
	// Its head on one side, then the other, then too far.
	puzzled: { for: ["asking", "idle"], long: 5, keys: { tilt: [[0.6, -20, "over"], [1.4, -20], [1.8, 20, "over"], [2.6, 20], [3, -40, "over"], [3.4, -80], [3.75, 14, "in"], [4.2, 0]], top: [[0.7, 20], [1.4, 20], [1.9, -20], [2.6, -20], [3.4, 40]], y: [[3.4, 0], [3.7, 0.05, "in"], [4.1, 0]], lf: [[3.3, 175], [3.6, 90], [4, 175, "over"]], rf: [[3.3, 20], [3.6, 120], [4.2, 20]] }, eyes: [[3.4, "alarmed"], [4.3, ""]], says: [[0.6, "blip?"], [1.9, "blip?"], [3.5, "WHOOP"]], heard: [[0.6, "blip"], [1.9, "blip"], [3.5, "whrr"]] },

	// Both arms round and round like a mill in a gale.
	flail: { for: ["alarmed"], talk: true, long: 3.8, mills: [0.3, 3.1, 1.9], keys: { ls: [[0.3, 1.15], [3.1, 1.15]], rs: [[0.3, 1.15], [3.1, 1.15]] }, hops: [0.3, 3.1, 0.3, 0.035], shakes: [shake("tilt", 0.3, 3.1, 9, 3.2), shake("top", 0.3, 3.3, 34, 3.2)], says: [[0.4, "BZZT! BZZT!"], [2, "BZZT!"]], heard: [[0.4, "whrr"], [2, "blip"]], bits: burst("drop", 0.8, 0.4, 0.15, 4, 0.6, DROP).concat(burst("drop", 1.7, 0.6, 0.15, 4, 0.6, DROP), burst("drop", 2.5, 0.45, 0.15, 4, 0.6, DROP)) },
	// Its eye out on its spring.
	eyepop: { for: ["alarmed", "asking"], long: 4.4, keys: { pop: [[0.5, 0], [0.72, 1.15, "out"], [2.4, 0.95], [2.62, 0, "in"]], tall: [[0.45, 0.8], [0.66, 1.18, "out"], [1.2, 1.06], [2.4, 1.06], [2.7, 0.84], [3.1, 1]], y: [[0.45, 0.03], [0.68, -0.09, "out"], [1.1, 0]], lu: [[0.45, 40], [0.7, 110, "over"], [2.4, 110]], lf: [[0.7, 172, "over"], [2.4, 172]], ls: [[0.6, 1], [2.4, 1]], ru: [[0.45, 20], [0.7, 96, "over"], [2.4, 96]], rf: [[0.7, 172, "over"], [2.4, 172]], rs: [[0.6, 1], [2.4, 1]], top: [[0.5, 0], [0.7, -40, "out"], [1.4, 24, "over"]], shatter: [[2.62, 0], [2.7, 1], [3.8, 1], [4.1, 0]] }, shakes: [shake("pop", 0.75, 2.3, 0.13, 3.4), shake("lf", 0.8, 2.4, 12, 7), shake("rf", 0.8, 2.4, 12, 7, 0.5)], eyes: [[2.7, "dizzy"], [3.5, ""]], says: [[0.55, "BWAAAH!"], [2.62, "SNAP"]], heard: [[0.55, "startle"], [2.62, "clonk"]] },
	// Coming to the boil.
	kettle: { for: ["alarmed", "working"], long: 4.8, keys: { tall: [[1.6, 0.86], [2, 1.16, "in"], [3.2, 1.16], [3.6, 0.9], [4, 1]], y: [[1.8, 0.02], [2.1, -0.08], [3.2, -0.08], [3.5, 0.02, "in"], [3.9, 0]], lu: [[1, 20], [1.9, 20], [2.1, 70, "over"], [3.2, 70]], lf: [[1, 30], [1.9, 30], [2.1, 150, "over"], [3.2, 150]], ls: [[1, 1], [3.2, 1]], ru: [[1, 14], [1.9, 14], [2.1, 60, "over"], [3.2, 60]], rf: [[1, 30], [1.9, 30], [2.1, 150, "over"], [3.2, 150]], lh: [[0.9, "fist"], [3.6, "open"]], rh: [[0.9, "fist"], [3.6, "open"]] }, shakes: [shake("x", 0.4, 2, 0.006, 12), shake("x", 1.9, 3.3, 0.014, 14), shake("tilt", 0.8, 3.3, 2.4, 11), shake("top", 0.8, 3.4, 30, 12), shake("lf", 2, 3.2, 14, 9), shake("rf", 2, 3.2, 14, 9, 0.5)], eyes: [[0.6, "working"], [2, "alarmed"], [3.6, "sheepish"], [4.4, ""]], says: [[1, "prrrrr"], [2.05, "PHWEEEE!"]], heard: [[0.9, "hover"], [1.75, "kettle"]], bits: [0, 1, 2, 3, 4, 5, 6].map((i) => puff(2.05 + i * 0.16, 0.5, 0.1, (i % 2 ? 0.22 : -0.22) * (0.6 + (i % 3) * 0.3), -0.3, 0.13)) },
	// Round goes the head, which is all of it.
	spinout: { for: ["alarmed", "dizzy"], long: 4.2, keys: { tilt: [[0.4, -14], [1.9, 736, "in"], [2.1, 706], [2.5, 722], [2.8, 720]], lu: [[0.4, 40], [0.9, 90], [1.9, 90], [2.4, 30]], lf: [[0.4, 60], [0.9, 90], [1.9, 90], [2.4, 20], [3.4, 20]], ls: [[0.6, 1], [3.4, 1]], ru: [[0.9, 90], [1.9, 90], [2.4, 12]], rf: [[0.9, 90], [1.9, 90], [2.4, 6], [3.4, 6]], rs: [[0.6, 1], [3.4, 1]], hatch: [[1.88, 0], [2, 1, "over"], [3.7, 1], [3.8, 0]] }, unwinds: -2, shakes: [shake("tilt", 2.6, 3.7, 7, 1.4)], eyes: [[1.9, "dizzy"], [3.7, ""]], says: [[0.6, "WHRRRR"], [1.95, "CLONK"]], heard: [[0.6, "whrr"], [1.95, "clonk"], [2.1, "dizzy"]], bits: burst("bolt", 1.92, 0.5, 0.4, 6, 0.8, BOLT).concat(stars(2.1, 3.7)) },
	// It gives up, formally.
	surrender: { for: ["alarmed", "sheepish"], talk: true, long: 5, keys: { rh: [[0.4, "flag"], [4.5, "open"]], ru: [[0.6, 50, "over"], [4.2, 50]], rf: [[0.6, 176, "over"], [4.2, 176]], rs: [[0.6, 0.8], [4.2, 0.8]], lu: [[0.6, 40], [4.2, 40]], lf: [[0.6, 40], [4.2, 40]], ls: [[0.6, 1], [4.2, 1]], tilt: [[0.7, 6], [4.2, 6]], y: [[0.7, 0.02], [4.2, 0.02]] }, shakes: [shake("rf", 0.8, 4.1, 20, 1.3), shake("tilt", 0.8, 4.1, 3, 1.3)], eyes: [[0.6, "sheepish"], [4.4, ""]], says: [[0.9, "bzzt…"]], heard: [[0.9, "whrr"]] },

	// A long scratch. Something in there is loose.
	scratch: { for: ["sheepish", "asking", "idle"], long: 4, keys: { lu: [[0.4, 98], [2.9, 98]], lf: [[0.4, 212], [2.9, 212]], ls: [[0.4, 0.84], [2.9, 0.84]], tilt: [[0.5, 9], [2.9, 9]], top: [[0.5, 12], [2.9, 12]] }, shakes: [shake("lf", 0.6, 2.8, 13, 4.4), shake("tilt", 0.6, 2.8, 1.5, 4.4), shake("top", 0.6, 2.9, 14, 4.4)], says: [[0.8, "skritch"], [1.9, "skritch"]], bits: [thrown("bolt", 2.2, 0.3, 0.2, -0.25, -0.35, BOLT)] },
	// If it cannot see you, you cannot see it.
	hide: { for: ["sheepish"], long: 5, keys: { ru: [[0.6, -66], [4.1, -66]], rf: [[0.6, 238], [1.9, 238], [2.2, 218], [2.9, 218], [3.1, 238], [4.1, 238]], rs: [[0.6, 0.62], [4.1, 0.62]], rh: [[0.4, "open"], [4.3, "claw"]], y: [[0.8, 0.04], [4.1, 0.04]], tall: [[0.8, 0.9], [2, 0.9], [2.2, 0.98], [2.9, 0.98], [3.1, 0.88], [4.1, 0.9]], tilt: [[0.8, 10], [2, 10], [2.3, 3], [2.9, 3], [3.1, 11], [4.1, 11]] }, eyes: [[0.6, "resting"], [2.2, "asking"], [3, "resting"], [4.3, ""]], says: [[2.3, "blip?"]], heard: [[2.3, "blip"]] },
	// First aid.
	patch: { for: ["sheepish", "dizzy"], long: 5.4, keys: { hurt: [[0, 1], [3.6, 1], [4.6, 0]], lump: [[0, 0.9], [1.9, 0.9], [2, 0.4, "in"], [4.6, 0.4], [5, 0]], plaster: [[1.9, 0], [2.05, 1, "over"], [4.8, 1], [5.2, 0]], lu: [[0.7, 104], [1.7, 104], [2, 100], [3, 80]], lf: [[0.7, 190], [1.7, 190], [1.95, 236, "in"], [2.4, 224], [3, 190]], ls: [[0.7, 0.9], [3, 0.9]], tall: [[1.9, 1], [2, 0.88, "in"], [2.4, 1.03], [2.8, 1]], tilt: [[1.9, 2], [2, 12, "in"], [2.6, 2]] }, eyes: [[2, "alarmed"], [2.5, "proud"], [4.6, ""]], says: [[1.98, "SLAP"], [2.7, "ding"]], heard: [[1.98, "clonk"], [2.7, "ding"]] },

	// It snores itself awake. It denies it.
	snore: { for: ["resting"], long: 7, keys: { y: [[1.6, 0.075], [2.4, 0.035], [4, 0.085], [4.25, -0.06, "in"], [4.6, 0.02, "over"], [5.2, 0.02], [6.4, 0.04]], tall: [[1.6, 0.95], [2.4, 1.05], [4, 0.92], [4.25, 1.12, "in"], [4.6, 1]], tilt: [[2, 6], [4, 14], [4.25, -8, "in"], [4.7, 0]], lf: [[4.1, 5], [4.3, 150, "over"], [4.9, 150], [5.6, 5]], lu: [[4.1, 12], [4.3, 80, "over"], [4.9, 80], [5.6, 12]], rf: [[4.1, 5], [4.3, 150, "over"], [4.9, 150], [5.6, 5]], ru: [[4.1, 8], [4.3, 80, "over"], [4.9, 80], [5.6, 8]], top: [[4.1, -44], [4.3, 40, "over"], [5, 0], [6, -38]] }, eyes: [[4.2, "alarmed"], [5.3, "sheepish"], [6.2, ""]], says: [[0.8, "zzz"], [2.6, "zzzZZ"], [4.2, "SNRK!"]], heard: [[0.5, "doze"], [2.4, "doze"], [4.2, "startle"]] },
	// Over it goes, by degrees.
	topple: { for: ["resting"], long: 6.6, keys: { tilt: [[1.4, 12], [2, 10], [3.2, 34], [3.5, 32], [4.1, 92, "in"], [4.3, 84], [4.5, 90], [5, 90], [5.35, -14, "in"], [5.8, 4], [6.2, 0]], y: [[3.6, 0.04], [4.1, 0.14, "in"], [5, 0.14], [5.3, -0.02], [6, 0.04]], lf: [[4, 5], [4.2, 60], [5, 60], [5.3, 170, "over"], [5.9, 5]], rf: [[3.2, -20], [4.2, -60], [5, -60], [5.3, 120, "over"], [5.9, 3]], tall: [[4.05, 1], [4.15, 1.12], [4.5, 1]] }, eyes: [[4.95, "alarmed"], [5.9, ""]], says: [[1, "zzz"], [4.1, "THUD"], [5.05, "BEEP!?"]], heard: [[4.1, "clonk"], [5.05, "beep"]], bits: [puff(4.1, 0.85, 0.85, 0.2, -0.1), puff(4.12, 0.55, 0.9, -0.2, -0.1)] },
	// Something chases something, in there.
	dream: { for: ["resting"], long: 5, shakes: [shake("lf", 1, 1.8, 16, 6), shake("rf", 1.3, 2.2, 18, 6), shake("top", 1, 2.4, 12, 6), shake("lf", 2.9, 3.8, 22, 7), shake("rf", 2.9, 3.8, 22, 7, 0.5), shake("tilt", 2.9, 3.8, 2, 7)], keys: { lf: [[2.8, 5], [3, 60], [3.8, 50]], rf: [[2.8, 5], [3, 60], [3.8, 50]] }, says: [[0.6, "zzz"], [3, "bip bip bip"]] },

	// Round and round, and down.
	woozy: { for: ["dizzy"], talk: true, long: 5, shakes: [shake("tilt", 0.2, 4.6, 14, 0.7), shake("x", 0.2, 4.6, 0.045, 0.7, 0.25), shake("y", 0.2, 4.6, 0.02, 1.4), shake("top", 0.2, 4.8, 34, 0.7, 0.3), shake("lf", 0.2, 4.6, 26, 0.7, 0.4), shake("rf", 0.2, 4.6, 26, 0.7, 0.1)], keys: { lu: [[0.6, 26], [4.4, 26]], lf: [[0.6, 24], [4.4, 24]], hurt: [[0.3, 1], [4.6, 1]], lump: [[0.4, 1, "over"], [4.5, 1]] }, bits: stars(0.2, 4.7), says: [[1, "wrrooo"]], heard: [[0.4, "dizzy"]] },
	// Both arms go. Then it notices.
	bits: { for: ["dizzy", "alarmed"], long: 6.6, keys: { lo: [[0.6, 0], [0.9, 0.24, "over"], [4.4, 0.24], [4.55, 0, "in"]], ro: [[1.5, 0], [1.8, 0.24, "over"], [5, 0.24], [5.15, 0, "in"]], hatch: [[2.2, 0], [2.32, 1, "over"], [5.7, 1], [5.8, 0, "in"]], lu: [[0.7, 30], [4.4, 30]], lf: [[0.9, 14], [4.4, 14], [4.9, 175, "over"]], ls: [[0.7, 1], [4.6, 1]], ru: [[1.5, 20], [5, 20]], rf: [[1.8, 6], [5, 6]], rs: [[1.4, 1], [5.2, 1]], top: [[2.6, 0], [3, 80, "over"], [5.8, 80], [6.1, 0, "over"]], tilt: [[0.8, -14], [1.4, -14], [1.8, 13], [2.2, 13], [2.6, 0], [4.4, 0], [4.55, -12, "in"], [4.9, 0], [5, 0], [5.15, 12, "in"], [5.6, 0]] }, shakes: [shake("lo", 0.9, 4.3, 0.04, 1.8), shake("ro", 1.8, 4.9, 0.04, 2), shake("lf", 1, 4.3, 16, 1), shake("rf", 1.9, 4.9, 16, 1.1)], eyes: [[0.8, "alarmed"], [3.2, "sheepish"], [5.2, "alarmed"], [5.8, "proud"], [6.3, ""]], says: [[0.62, "SPROING"], [1.52, "SPROING"], [2.24, "PING"], [4.55, "CLICK"], [5.15, "CLICK"]], heard: [[0.62, "bolts"], [1.52, "bolts"], [2.24, "ding"], [4.55, "clonk"], [5.15, "clonk"]], bits: burst("bolt", 0.62, 0.16, 0.52, 4, 0.6, BOLT).concat(burst("bolt", 1.52, 0.85, 0.5, 4, 0.6, BOLT), burst("bolt", 2.24, 0.75, 0.42, 5, 0.75, BOLT), [puff(2.4, 0.78, 0.4, 0.1, -0.15), puff(3, 0.78, 0.4, 0.12, -0.15), puff(3.7, 0.78, 0.4, 0.08, -0.15)]) },
	// It is on fire, a little.
	smoulder: { for: ["dizzy", "sheepish"], long: 5.4, keys: { hurt: [[0.3, 1], [4.8, 1]], hatch: [[0.3, 1, "over"], [4.6, 1], [4.7, 0, "in"]], ru: [[2, 10], [2.4, -30], [4.2, -30]], rs: [[2.4, 0.8], [4.2, 0.8]], rf: [[2, 7], [2.4, 190], [2.7, 230], [3, 190], [3.3, 230], [3.6, 190], [3.9, 230], [4.2, 190]], rh: [[2.2, "open"], [4.4, "claw"]], tilt: [[1, -8], [1.9, 12], [4.2, 12]] }, eyes: [[1.9, "alarmed"], [4.4, ""]], says: [[2.4, "pat pat pat"]], heard: [[0.4, "clonk"]], bits: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => puff(0.4 + i * 0.5, 0.75, 0.4, 0.08 + 0.05 * (i % 3), -0.22, 0.12)) },

	// On an errand, by name (floor.mjs): running, flying, streaming behind, a mug held out, and thrown about.
	dash: { for: [], long: 12, keys: { lu: [[0.3, 30], [11.6, 30]], lf: [[0.3, 96], [11.6, 96]], ls: [[0.3, 0.9], [11.6, 0.9]], ru: [[0.3, 20], [11.6, 20]], rf: [[0.3, 96], [11.6, 96]], rh: [[0.2, "fist"], [11.6, "claw"]], lh: [[0.2, "fist"], [11.6, "open"]] }, shakes: [shake("lf", 0.2, 11.8, 46, 2.8), shake("rf", 0.2, 11.8, 46, 2.8, 0.5), shake("lu", 0.2, 11.8, 24, 2.8), shake("ru", 0.2, 11.8, 24, 2.8, 0.5), shake("y", 0.2, 11.8, 0.02, 5.6), shake("tall", 0.2, 11.8, 0.03, 5.6, 0.25), shake("top", 0.2, 11.8, 14, 5.6)] },
	soar: { for: [], long: 12, keys: { lu: [[0.4, 92], [11.5, 92]], lf: [[0.4, 100], [11.5, 100]], lh: [[0.2, "fist"], [11.6, "open"]], ru: [[0.4, 64], [11.5, 64]], rf: [[0.4, 76], [11.5, 76]], top: [[0.4, 46], [11.5, 46]], tall: [[0.4, 0.93], [11.5, 0.93]] }, shakes: [shake("rf", 0.3, 11.7, 8, 7), shake("ru", 0.3, 11.7, 4, 7, 0.2), shake("top", 0.3, 11.7, 9, 9)] },
	stream: { for: [], long: 12, keys: { ru: [[0.4, 84], [11.5, 84]], rf: [[0.4, 92], [11.5, 92]], lu: [[0.4, -80], [11.5, -80]], lf: [[0.4, -92], [11.5, -92]], ls: [[0.4, 1.3], [11.5, 1.3]], top: [[0.4, 52], [11.5, 52]] }, shakes: [shake("rf", 0.3, 11.7, 22, 5), shake("lf", 0.3, 11.7, 22, 5, 0.3), shake("ru", 0.3, 11.7, 8, 5, 0.8), shake("top", 0.3, 11.7, 14, 6)] },
	carry: { for: [], long: 12, keys: { lu: [[0.1, 60], [11.8, 60]], lf: [[0.1, 104], [11.8, 104]], ru: [[0.3, 50], [11.6, 50]], rf: [[0.3, 130], [11.6, 130]], rh: [[0.2, "open"], [11.6, "claw"]] }, shakes: [shake("lf", 0.1, 11.8, 7, 1.1), shake("rf", 0.3, 11.7, 20, 1.7), shake("ru", 0.3, 11.7, 14, 1.7, 0.3)] },
	tossed: { for: [], long: 12, mills: [0.12, 11.4, 2.4], keys: { ls: [[0.1, 1.25], [11.5, 1.25]], rs: [[0.1, 1.25], [11.5, 1.25]], lh: [[0.05, "open"], [11.6, "open"]], rh: [[0.05, "open"], [11.6, "open"]], hurt: [[0.05, 1], [11.8, 1]] }, shakes: [shake("top", 0.05, 11.7, 48, 4.3), shake("tall", 0.05, 11.7, 0.1, 3.1), shake("pop", 0.5, 11.6, 0.3, 1.1)], eyes: [[0, "alarmed"]] },
	wrecked: { for: [], long: 3.4, keys: { tall: [[0.06, 0.6, "in"], [0.3, 1.14, "out"], [0.55, 0.95], [0.8, 1]], lo: [[0.05, 0], [0.3, 0.26, "over"], [2.5, 0.22], [2.64, 0, "in"]], ro: [[0.05, 0], [0.34, 0.2, "over"], [1.9, 0.2], [2.04, 0, "in"]], hatch: [[0.03, 0], [0.14, 1, "over"], [3.2, 1], [3.3, 0, "in"]], lump: [[0.2, 0], [0.7, 1, "over"], [3.3, 1]], hurt: [[0, 1], [3.3, 1]], top: [[0.1, 90, "in"], [3, 70]], lu: [[0.2, 40], [2.6, 40]], lf: [[0.2, 70], [2.5, 40]], ls: [[0.2, 1], [2.7, 1]], lh: [[0.02, "open"], [3, "open"]], ru: [[0.2, 30], [2, 30]], rf: [[0.2, 60], [2, 30]], rs: [[0.2, 1], [2.2, 1]] }, shakes: [shake("lo", 0.3, 2.4, 0.04, 2.2), shake("ro", 0.3, 1.9, 0.04, 2.5), shake("lf", 0.3, 2.5, 20, 1.6), shake("rf", 0.3, 2, 20, 1.9)] },
	limp: { for: [], long: 8, keys: { hurt: [[0, 1], [7.6, 1]], plaster: [[0.2, 0], [0.4, 1, "over"], [7.6, 1]], lump: [[0, 0.7], [7.6, 0.7]], ro: [[0.3, 0], [0.6, 0.12, "over"], [7.6, 0.12]], top: [[0.4, 60], [7.6, 60]], ru: [[0.4, 14], [7.6, 14]] }, shakes: [shake("rf", 0.4, 7.6, 14, 1.4), shake("ro", 0.4, 7.6, 0.03, 2.8), shake("top", 0.4, 7.6, 12, 2.8), shake("tall", 0.3, 7.6, 0.04, 2.8)] },

	// A poke, answered with everything it has got. Not in any state's turn: `react` asks for these.
	poked1: { for: [], long: 2.6, keys: { tall: [[0.1, 0.72, "in"], [0.36, 1.2, "out"], [0.7, 0.92], [1, 1]], y: [[0.1, 0.04, "in"], [0.36, -0.16, "out"], [0.72, 0.03, "in"], [1, 0]], lu: [[0.1, 50], [0.34, 120, "over"], [1.5, 100]], lf: [[0.34, 170, "over"], [1.5, 170]], ls: [[0.3, 1], [1.6, 1]], ru: [[0.34, 110, "over"], [1.5, 90], [2, 20]], rf: [[0.34, 170, "over"], [1.5, 170]], rs: [[0.3, 1], [1.6, 1]], rh: [[0.1, "open"], [2, "open"]], lh: [[0.1, "open"], [2, "open"]], top: [[0.1, -50], [0.5, 50], [1, 0, "over"]] }, shakes: [shake("lf", 0.4, 1.5, 24, 6), shake("rf", 0.4, 1.5, 24, 6, 0.5)], eyes: [[0.05, "alarmed"], [2, ""]], says: [[0.12, "YOINK!"]], heard: [[0.12, "startle"]], bits: burst("drop", 0.3, 0.5, 0.12, 5, 0.6, DROP) },
	poked2: { for: [], long: 3.6, keys: { pop: [[0.05, 0], [0.24, 1.25, "out"], [1.7, 0.9], [1.9, 0, "in"]], tilt: [[0.12, -18, "out"], [0.5, 10], [0.9, 0]], tall: [[0.1, 0.78, "in"], [0.3, 1.14, "out"], [0.7, 1], [1.88, 1], [1.96, 0.84], [2.3, 1]], lu: [[0.3, 110, "over"], [1.7, 110]], lf: [[0.3, 172, "over"], [1.7, 172]], ls: [[0.3, 1], [1.8, 1]], lh: [[0.1, "open"], [2.6, "open"]], ru: [[0.3, 100, "over"], [1.7, 100]], rf: [[0.3, 172, "over"], [1.7, 172]], rs: [[0.3, 1], [1.8, 1]], rh: [[0.1, "open"], [2.6, "open"]], lump: [[0.3, 0], [0.8, 1, "over"], [2.9, 1], [3.3, 0]], shatter: [[1.88, 0], [1.95, 1], [2.8, 1], [3.2, 0]] }, shakes: [shake("pop", 0.3, 1.6, 0.14, 3.6)], eyes: [[1.9, "dizzy"], [3, ""]], says: [[0.12, "BWAAH!"], [1.9, "SNAP"]], heard: [[0.12, "startle"], [1.9, "clonk"]] },
	poked3: { for: [], long: 5.6, keys: { tilt: [[1.5, 1096, "out"], [2, 1064], [2.4, 1086], [2.8, 1080]], y: [[0.3, -0.1, "out"], [1.4, -0.06], [1.7, 0.05, "in"], [2.1, 0]], lo: [[1.4, 0], [1.7, 0.26, "over"], [4.1, 0.26], [4.25, 0, "in"]], hatch: [[1.4, 0], [1.55, 1, "over"], [4.7, 1], [4.8, 0, "in"]], hurt: [[1.4, 0], [1.6, 1], [4.8, 1], [5.2, 0]], lump: [[1.7, 0], [2.1, 1, "over"], [4.8, 1], [5.2, 0]], lu: [[0.3, 90], [1.4, 90], [1.9, 30], [4.1, 30]], lf: [[0.3, 90], [1.4, 90], [1.9, 12], [4.1, 12], [4.6, 175, "over"]], ls: [[0.3, 1], [4.3, 1]], lh: [[0.1, "open"], [4.6, "open"]], ru: [[0.3, 90], [1.4, 90], [1.9, 14]], rf: [[0.3, 90], [1.4, 90], [1.9, 6], [4, 6]], rs: [[0.3, 1], [4, 1]], top: [[1.5, 0], [1.9, 70, "over"], [4.7, 70], [5.1, 0, "over"]] }, unwinds: -3, shakes: [shake("lo", 1.7, 4, 0.04, 1.8), shake("tilt", 2.6, 4.2, 8, 0.9)], eyes: [[0.05, "alarmed"], [1.6, "dizzy"], [4.3, "sheepish"], [5.2, ""]], says: [[0.12, "WHRRRR!"], [1.6, "CRASH!"], [4.24, "CLICK"]], heard: [[0.12, "whrr"], [1.6, "clonk"], [1.7, "bolts"], [2.1, "dizzy"], [4.24, "clonk"]], bits: burst("bolt", 1.55, 0.5, 0.45, 8, 0.9, BOLT).concat(stars(2, 4.2), [puff(1.6, 0.3, 0.8, -0.3, -0.05, 0.14), puff(1.6, 0.7, 0.8, 0.3, -0.05, 0.14), puff(2.4, 0.78, 0.4, 0.1, -0.2), puff(3, 0.78, 0.4, 0.12, -0.2)]) },
};

/** Every place a piece can have, from the back to the front: an arm's (l or r) and the piece, or the piece alone. "eye" is where its live eye goes (clanker-life.mjs). */
export const PLACES = ["l.upper", "l.spring", "l.open", "l.claw", "l.palm", "l.wrench", "l.flag", "l.grip", "lump", "top", "body", "hurt", "hatch", "eye", "shatter", "plaster", "socket", "spring", "lens", "l.list", "r.upper", "r.spring", "r.open", "r.claw", "r.palm", "r.wrench", "r.list", "r.flag", "r.grip"];
/** The piece that goes in a place. */
export const pieceOf = (place) => place.split(".").pop();

/** What a state can do, `talking` for what suits it while it speaks. */
export function actsOf(state, talking) {
	const all = Object.keys(ACTS).filter((name) => ACTS[name].for.indexOf(state) >= 0), said = all.filter((name) => ACTS[name].talk);
	return talking && said.length > 0 ? said : all;
}
/** The next act for STATE, by ROLL from 0 to 1: none of the last few (`done`) while there is another. */
export function nextAct(state, talking, done, roll) {
	const all = actsOf(state, talking), fresh = all.filter((name) => done.slice(-Math.max(1, Math.min(4, all.length - 1))).indexOf(name) < 0), from = fresh.length > 0 ? fresh : all;
	return from.length === 0 ? "" : from[Math.min(from.length - 1, Math.floor(roll * from.length))];
}
/** What the Nth poke in a row (from 0) gets. */
export const pokedAct = (n) => "poked" + (Math.min(n, 2) + 1);

/** Every joint, as a number, in JOINTS' order. */
const listed = (pose) => JOINTS.map((name) => (HELD.indexOf(name) >= 0 ? HANDS.indexOf(pose[name]) : pose[name]));
/** Joints as `track` has them, for a client that moves nothing. */
export const still = (state) => listed(stance(state));

/** Joint NAME of act A at T, from BASE. */
function jointAt(a, name, base, t) {
	const keys = (a.keys || {})[name];
	if (HELD.indexOf(name) >= 0) {
		let hand = base[name];
		// The last is what it goes back to.
		if (keys && t < a.long - 0.3) for (const k of keys) if (t >= k[0]) hand = k[1];
		return HANDS.indexOf(hand);
	}
	let v = base[name];
	if (keys) {
		const last = keys[keys.length - 1], all = [[0, base[name]]].concat(keys[0][0] === 0 ? [[0.001, keys[0][1]]].concat(keys.slice(1)) : keys);
		// What has gone round ends where it began, for all it can be told.
		v = along(last[0] < a.long ? all.concat([[a.long, name === "tilt" && a.unwinds ? base[name] - 360 * a.unwinds : base[name]]]) : all, t);
	}
	for (const s of a.shakes || []) if (s.joint === name && t > s.a && t < s.b) v += s.size * smooth(clamp((t - s.a) / 0.15, 0, 1)) * smooth(clamp((s.b - t) / 0.25, 0, 1)) * Math.sin(TAU * (s.fast * (t - s.a) + s.late));
	if (a.whirl && name === "spin") { const [from, to, fast] = a.whirl; if (t > from && t < to + 0.9) { const s = t - from, up = Math.min(s, to - from), turns = (fast * up * up) / (2 * (to - from)) + (t > to ? fast * (t - to) * (1 - (t - to) / 1.8) : 0); if (t < to + 0.8) v = Math.cos(TAU * turns); } }
	if (a.hops && t > a.hops[0] && t < a.hops[1]) { const u = ((t - a.hops[0]) / a.hops[2]) % 1; if (name === "y") v -= a.hops[3] * 4 * u * (1 - u); if (name === "tall") v += u < 0.12 || u > 0.9 ? -0.1 : 0.05 * (1 - u); }
	if (a.mills && (name === "lu" || name === "lf" || name === "ru" || name === "rf") && t > a.mills[0] - 0.3 && t < a.mills[1] + 0.4) {
		// Round and round, whole turns, so that they come back where they were.
		const [from, to, fast] = a.mills, turns = Math.round((to - from) * fast), u = clamp((t - from) / (to - from), 0, 1), round = 360 * turns * u, left = name[0] === "l";
		const level = 90, on = smooth(clamp((t - from + 0.3) / 0.3, 0, 1)) * smooth(clamp((to + 0.4 - t) / 0.4, 0, 1));
		return v + (level - v) * on + (round + (left ? 0 : 180) * on) % 360000 - (u >= 1 ? 360 * turns : 0);
	}
	return v;
}
/** What colour its bits are (floor.mjs SHAPES); any other is a piece of its own. */
export const BITS = { star: "#ffd84a", bolt: "#a9adb8", puff: "#e4dccb", spark: "#fff27a", drop: "#9ed3f0" };
/** Where bit B of an act is at T, as `perform` has it: across, down, turn in radians, how much bigger, and how plain. */
export function bitAt(b, t) {
	const n = b.track.length / 5, at = (t - b.from) * RATE;
	if (at < 0 || at > n - 1) return [0, 0, 0, 1, 0];
	const i = Math.min(n - 2, Math.floor(at)), f = at - i, out = [];
	for (let k = 0; k < 5; k++) out.push(b.track[i * 5 + k] + (b.track[i * 5 + 5 + k] - b.track[i * 5 + k]) * f);
	return out;
}
/** Where one is thrown, T seconds after the act began. */
function flown(b, t) {
	const s = t - b.at, u = s / b.long;
	if (s < 0 || u > 1) return [b.x || 0.5, b.y || 0.5, 0, 1, 0];
	if (b.round !== undefined) { const a = TAU * (s * 0.9 + b.round); return [0.5 + 0.27 * Math.cos(a), 0.1 + 0.055 * Math.sin(a), a, 0.85 + 0.25 * Math.sin(a), Math.min(1, s * 5, (b.long - s) * 4)]; }
	if (b.arc) { const p = b.arc; return [p[0] + (p[2] - p[0]) * u, p[1] + (p[3] - p[1]) * u + p[4] * 4 * u * (1 - u), b.turns * s, 1, 1]; }
	const drag = b.falls < 0.3 ? (1 - Math.exp(-3 * s)) / 3 : s;
	return [b.x + b.vx * drag, b.y + b.vy * drag + 0.5 * b.falls * s * s, b.turns * s, 1 + b.grows * u, clamp((1 - u) * (b.grows ? 1.4 : 5), 0, 1)];
}
const short = (v) => Math.round(v * 1e4) / 1e4;

/**
 * Act NAME in STATE, WAIT seconds after it is called for: { name, state, seconds, joints, eyes, says, heard, bits }. `joints` holds one
 * number for each of JOINTS that keeps still, and a list RATE times a second for each that moves. `bits` are what flies: { kind, size,
 * track }, its track five numbers a sample. All of it breathes a little. "" does nothing but that for a while.
 */
export function perform(state, name, wait, long) {
	const a = ACTS[name] || { for: [], long: long || 3 }, base = stance(state), seconds = wait + a.long, n = Math.ceil(seconds * RATE), joints = [];
	for (const joint of JOINTS) {
		const list = [];
		for (let i = 0; i <= n; i++) {
			const t = i / RATE;
			let v = jointAt(a, joint, base, clamp(t - wait, 0, a.long));
			// Whole breaths, so one act runs into the next.
			const breath = Math.sin((TAU * Math.max(1, Math.round(seconds / 2.4)) * i) / n);
			if (joint === "y") v += 0.005 * breath; else if (joint === "tilt") v += 0.7 * breath; else if (joint === "lf" || joint === "rf") v += 1.6 * breath; else if (joint === "top") v += 1.5 * breath;
			list.push(short(v));
		}
		joints.push(list.every((v) => v === list[0]) ? list[0] : list);
	}
	const later = (list) => (list || []).map((one) => [short(one[0] + wait), one[1]]), blows = [];
	let bits = (a.bits || []).slice();
	for (const at of a.blows || []) for (const b of burst("spark", at, 1.24, 0.52, 4, 0.9, SPARK)) blows.push(b);
	bits = bits.concat(blows);
	if (a.juggles) for (let i = 0; i < 3; i++) bits.push({ kind: "bolt", size: 0.085, juggled: i, at: a.juggles[0], long: a.juggles[1] - a.juggles[0] + 0.18 });
	return {
		name, state, seconds: short(seconds), joints, eyes: later(a.eyes), says: later(a.says), heard: later(a.heard),
		bits: bits.map((b) => {
			const from = Math.max(0, Math.floor((b.at + wait) * RATE)), to = Math.min(n, Math.ceil((b.at + b.long + wait) * RATE)), track = [];
			for (let i = from; i <= to; i++) for (const v of b.juggled === undefined ? flown(b, i / RATE - wait) : juggled(b, i / RATE - wait)) track.push(short(v));
			return { kind: b.kind, size: b.size, from: short(from / RATE), track };
		}),
	};
}
/** One of three in the air between its hands; the last of them comes down on its head. */
function juggled(b, t) {
	const s = t - b.at, beat = 0.62, k = s / beat + b.juggled * 0.6667, u = k % 1, over = Math.floor(k) % 2 === 0;
	if (s < 0 || t > b.at + b.long) return [0.5, 0.5, 0, 1, 0];
	return [over ? 0.1 + 0.88 * u : 0.98 - 0.88 * u, 0.3 - (over ? 0.32 : 0.24) * 4 * u * (1 - u), s * 9, 1, Math.min(1, s * 6, (b.long - s) * 8)];
}

/** Every joint of act P (perform's) at T into OUT. */
export function jointsAt(p, t, out) {
	const at = clamp(t * RATE, 0, Math.ceil(p.seconds * RATE));
	for (let k = 0; k < JOINTS.length; k++) {
		const list = p.joints[k];
		if (typeof list === "number") { out[k] = list; continue; }
		const i = Math.min(list.length - 2, Math.floor(at)), f = at - i;
		// A hand is one or the other.
		out[k] = JOINTS[k] === "lh" || JOINTS[k] === "rh" ? list[Math.round(at)] : list[i] + (list[i + 1] - list[i]) * f;
	}
	return out;
}
/** From joints FROM to TO by U, from 0 to 1: how it goes from one state's stance to another's. An angle goes the short way. */
export function between(from, to, u, out) {
	const k = smooth(clamp(u, 0, 1));
	for (let i = 0; i < JOINTS.length; i++) {
		if (JOINTS[i] === "lh" || JOINTS[i] === "rh") out[i] = k < 0.5 ? from[i] : to[i];
		else { let a = from[i]; if (JOINTS[i] === "tilt") a -= 360 * Math.round((a - to[i]) / 360); out[i] = a + (to[i] - a) * k; }
	}
	return out;
}

// How the pieces are painted: where each turns, its own angle, and whose arm it was painted as.
const NEAR = -1, FAR = 1, SHOULDERS = [[262, 470], [846, 372]], UPPER = { at: [846, 372], to: [871, 509], angle: 10.3 }, RAISED = { at: [147, 553], angle: 175, side: FAR }, HANGING = { at: [871, 509], angle: 7, side: NEAR };
const IN_HAND = { open: ["open"], claw: ["claw"], fist: ["palm", "grip"], wrench: ["palm", "wrench", "grip"], list: ["list"], flag: ["palm", "flag", "grip"] };
// What grows out of it, from nothing, and its eye on a spring: how far out across and down, how much bigger, and how thick the spring.
const GROWN = { lump: { at: [395, 180], to: [395, 186], turn: -20, big: 1 }, hatch: { at: [745, 480], to: [742, 474], turn: 0, big: 1.3 }, plaster: { at: [320, 220], to: [350, 208], turn: -24, big: 1 } }, POP = [-350, 34, 0.24, 1.9];
const HEAD = [544, 151], MIDDLE = [519, 500], LENS = [505, 387], SPRING = [80, 44, 152];
/** a, b, c, d, e, f: (x, y) goes to (a x + c y + e, b x + d y + f), as QML, SVG and Android have it. */
const times = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
/** Takes FROM to TO, turned by DEGREES clockwise and stretched by (sx, sy) first. */
function placed(from, to, degrees, sx, sy) {
	const r = (degrees * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r), m = [c * sx, s * sx, -s * sy, c * sy, 0, 0];
	m[4] = to[0] - m[0] * from[0] - m[2] * from[1]; m[5] = to[1] - m[1] * from[0] - m[3] * from[1];
	return m;
}
const through = (m, p) => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
/** A spring from A to B, WIDE times as thick as it is painted. */
function coil(a, b, wide) { const dx = b[0] - a[0], dy = b[1] - a[1]; return placed([SPRING[0], SPRING[1]], a, (Math.atan2(-dx, dy) * 180) / Math.PI, wide, Math.hypot(dx, dy) / SPRING[2]); }
/** An arm on SIDE into PIECES, its joints from the Kth on. */
function arm(pieces, name, j, k, side) {
	const shoulder = SHOULDERS[side === FAR ? 0 : 1], hand = HANDS[j[k + 3]] || "claw", mine = side === NEAR ? 1 : -1, add = (piece, m) => { pieces[name + piece] = { m, alpha: 1 }; };
	const upper = placed(UPPER.at, shoulder, side * (j[k] - UPPER.angle), mine, j[k + 2]), elbow = through(upper, UPPER.to), as = hand === "claw" ? HANGING : RAISED;
	const a = (j[k + 1] * Math.PI) / 180, off = j[k + 4] * 1024, wrist = [elbow[0] - side * Math.sin(a) * off, elbow[1] + Math.cos(a) * off];
	// The list hides the arm that holds it.
	if (hand !== "list") add("upper", upper);
	if (off > 4) add("spring", coil(elbow, wrist, 1.15));
	const m = placed(as.at, wrist, side * (j[k + 1] - as.angle), side === as.side ? 1 : -1, 1);
	for (const piece of IN_HAND[hand]) add(piece, m);
}
/**
 * The puppet at joints J, in the drawing's own 1024 by 1024: `body`, where the whole of it is, and within that what is seen of PLACES,
 * { m, alpha } by place. Its eye and the light it hovers on go with the body, as measured on the idle drawing.
 */
export function assembled(j) {
	const tall = j[NUMBER.tall], body = placed(MIDDLE, [MIDDLE[0] + j[0] * 1024, MIDDLE[1] + j[1] * 1024], j[NUMBER.tilt], 1 / Math.sqrt(Math.max(0.2, tall)), tall), still = [1, 0, 0, 1, 0, 0], pieces = {};
	const add = (place, m, alpha) => { if (alpha > 0.01) pieces[place] = { m, alpha: Math.min(1, alpha) }; }, now = (name) => j[NUMBER[name]];
	for (const place of Object.keys(GROWN)) { const g = GROWN[place], k = now(place); if (k > 0.01) add(place, placed(g.at, g.to, g.turn, g.big * k, g.big * k), k * 8); }
	arm(pieces, "l.", j, NUMBER.lu, FAR); arm(pieces, "r.", j, NUMBER.ru, NEAR);
	// Set a little into it, so that it leans without coming off.
	add("top", placed(HEAD, [HEAD[0], HEAD[1] + 3], now("top"), now("spin"), 1), 1);
	add("body", still, 1); add("eye", still, 1);
	add("hurt", still, now("hurt")); add("shatter", still, now("shatter"));
	const pop = now("pop");
	if (pop > 0.02) {
		const out = [LENS[0] + POP[0] * pop, LENS[1] + POP[1] * pop], big = 1 + POP[2] * pop;
		add("socket", still, 1); add("spring", coil(LENS, out, POP[3]), 1); add("lens", placed(LENS, out, 0, big, big), 1);
	}
	return { body, pieces };
}
/** Where the measures of the idle drawing G (`glass` or `disc`, and any point) go when its body goes to M, for a still's own measures. */
export const moved = (m, p) => { const q = through(m, [p[0] * 1024, p[1] * 1024]); return [short(q[0] / 1024), short(q[1] / 1024)]; };
export { times, through };
/** The same for a page that draws it by itself (android ClankerPuppet.kt), as `assembled` has it: points, then angles, sides and sizes. */
export const RIG = {
	far: SHOULDERS[0], near: SHOULDERS[1], upper: UPPER.at.concat(UPPER.to, [UPPER.angle]), raised: RAISED.at.concat([RAISED.angle, RAISED.side]), hanging: HANGING.at.concat([HANGING.angle, HANGING.side]),
	head: HEAD, middle: MIDDLE, lens: LENS, spring: SPRING, pop: POP, held: IN_HAND, grown: Object.keys(GROWN).reduce((out, k) => { out[k] = GROWN[k].at.concat(GROWN[k].to, [GROWN[k].turn, GROWN[k].big]); return out; }, {}),
};
