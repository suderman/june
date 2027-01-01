// June's workers in the comic (Jon, 2026-11-05 and 2026-12-11): when a worker reports with its own headline, its
// clanker joins the panel where June answers and says that headline itself. Plain JavaScript shared by the desktop
// client, the phone (android/js) and the daemon's tests. Which state a clanker shows comes from the task's state, never
// from a model; the art (templates/avatar/clankers/, drawn by art/clankers.mjs) has one image per state per harness,
// the gray generic set standing in for any harness without art. See "Clankers in the comic" in docs/interfaces.org.
// Plain functions for QML's engine, QuickJS and Node: no object spread, Array.prototype.at or Object.hasOwn.
import { HARNESSES, HARNESS_ALIASES } from "./shared/harnesses.mjs";

/**
 * What each state shows, when the strip uses it, and the marks a client draws beside it (MARK_SHAPES in compose.mjs);
 * the art carries none, so a client may mirror it to face June. `sound` is its comic sound effect, lettered beside it in
 * its own robotic face: a noise, never words.
 */
export const CLANKER_STATES = {
	idle: { meaning: "hovering, attentive; the fallback for any state without art", marks: [], sound: "beep" },
	reporting: { meaning: "holding up its checklist; its work is ready for review (LOOK)", marks: [], sound: "BEEP" },
	proud: { meaning: "arms up, eye smiling; its task is DONE", marks: ["sparkle"], sound: "DING!" },
	asking: { meaning: "tilted, one claw raised, eye up; it asks the user something (LOOK with a question)", marks: [], sound: "BLIP?" },
	sheepish: { meaning: "eye down and away, scratching its head; its task is on HOLD", marks: ["sweat"], sound: "whrrr…" },
	alarmed: { meaning: "eye wide, arms flung out; it is blocked, waiting for a person", marks: ["emphasis"], sound: "BZZT!" },
	working: { meaning: "eye narrowed, a wrench up; at work, or a progress report", marks: [], sound: "CLANK" },
	resting: { meaning: "lid shut, hovering low; idle between tasks", marks: [], sound: "zzz" },
	dizzy: { meaning: "spiral eye, stars; its run failed or it gave up", marks: [], sound: "CLONK" },
};

/** The clanker for a harness without art of its own, or none named: gray. */
export const GENERIC = { name: "generic", colours: { eye: "#9aa3ad", band: "#7d858f" } };

/** The state a worker's report shows, from the task's signal (the follow notice's), else idle. */
export function clankerState(signal) {
	return { DONE: "proud", LOOK: "reporting", asks: "asking", HOLD: "sheepish", blocked: "alarmed", WORK: "working", failed: "dizzy", missing: "dizzy" }[signal] ?? "idle";
}

/** A harness's canonical name from an agent's name in a Herdr link (`claude-code` is claude), or "" for none. */
export function harnessName(agent) {
	const name = String(agent ?? "").trim().toLowerCase();
	return HARNESS_ALIASES[name] ?? name;
}

const DEFAULT_GEOMETRY = { eye: [0.5, 0.44], body: [0.2, 0.18, 0.6, 0.6] };

/** A set's clankers, with each image's URL and geometry under its harness and state, or null when absent. */
export function readClankers(manifest, base) {
	const c = manifest && manifest.clankers;
	if (!c || typeof c.harnesses !== "object" || c.harnesses === null) return null;
	const size = Array.isArray(c.size) ? c.size : [400, 400];
	const facing = c.facing === "left" ? "left" : "right";
	const harnesses = {};
	for (const name of Object.keys(c.harnesses)) {
		const set = c.harnesses[name] ?? {};
		harnesses[name] = {};
		for (const state of Object.keys(set)) {
			const file = set[state]?.file;
			if (typeof file !== "string") continue;
			const geometry = c.states?.[state] ?? DEFAULT_GEOMETRY;
			harnesses[name][state] = { url: base + file, size, facing, eye: geometry.eye ?? DEFAULT_GEOMETRY.eye, body: geometry.body ?? DEFAULT_GEOMETRY.body, glass: geometry.glass ?? null, disc: geometry.disc ?? null };
		}
	}
	const out = { harnesses };
	if (c.small && typeof c.small === "object") {
		out.small = {};
		for (const name of Object.keys(c.small)) if (typeof c.small[name] === "string") out.small[name] = base + c.small[name];
		out.turns = {};
		for (const name of Object.keys(out.small)) out.turns[name] = c.turns?.[name] ?? null;
		out.moves = {};
		for (const name of Object.keys(out.small)) out.moves[name] = c.moves?.[name] ?? null;
	}
	// The same ones in pieces, to move (clanker-acts.mjs).
	if (c.puppet && typeof c.puppet.boxes === "object" && c.puppet.boxes !== null && c.states?.idle?.glass) out.puppet = { base: base + "clankers/", boxes: c.puppet.boxes, facing, glass: c.states.idle.glass, disc: c.states.idle.disc ?? null, body: c.states.idle.body };
	return out;
}

/** Merge each harness's states in priority order, keeping the winning image's metadata. */
export function mergeClankers(sets) {
	const present = sets.filter((s) => s);
	if (present.length === 0) return null;
	const harnesses = {};
	for (const set of present.slice().reverse())
		for (const name of Object.keys(set.harnesses)) harnesses[name] = Object.assign({}, harnesses[name] ?? {}, set.harnesses[name]);
	const out = { harnesses };
	for (const set of present.slice().reverse()) if (set.small) {
		out.small = Object.assign({}, out.small ?? {}, set.small);
		out.turns = Object.assign({}, out.turns ?? {}, set.turns ?? {});
		out.moves = Object.assign({}, out.moves ?? {}, set.moves ?? {});
	}
	for (const set of present.slice().reverse()) if (set.puppet) out.puppet = set.puppet;
	return out;
}

/**
 * The small clanker for the boards and rails (Clanker.qml, the phone's Clankers.kt), painted like the ones in the comic: its
 * file for a HARNESS at "work", "alert" (it wants the user: a hand up) or "rest" (its shutter down, its light low), with its arms or
 * without, facing left or right (FACING under or over 0) or the viewer (0, where its set draws it turning; else left). Each way has
 * its own picture, since a mirrored one would have the mark on its chest backwards. "" where no set has them, and the client draws its own.
 */
export function smallClanker(clankers, harness, mood, arms, facing) {
	const name = smallName(clankers, harness);
	if (!name) return "";
	const way = facing > 0 ? "right" : facing === 0 && clankers.turns?.[name] ? "front" : "left";
	return `${clankers.small[name]}-${mood === "alert" || mood === "rest" ? mood : "work"}${arms ? "-arms" : ""}-${way}.webp`;
}

/** How long a small clanker takes to turn from one side to the other, in ms. */
export const TURN_MS = 560;
/** How a small clanker stands, as MOOD:WAY. Wanting the user it faces them, and asleep it never faces right: what is drawn. */
export function clankerPose(mood, way) {
	if (mood === "alert") return "alert:0";
	return mood === "rest" ? "rest:" + (way === 0 ? 0 : -1) : "work:" + way;
}
/** What its set draws it doing, each a strip of drawings side by side from one pose to another, and the same backward: [file, from, to, ms, which count]. */
const MOVES = [
	["work-turn", "work:-1", "work:1", TURN_MS, 0], ["work-look", "work:-1", "work:0", 420, 1], ["rest-look", "rest:-1", "rest:0", 420, 1],
	["look-right", "work:1", "work:0", 420, 2], ["nod", "work:-1", "rest:-1", 820, 2], ["nod-front", "work:0", "rest:0", 820, 2], ["raise", "work:0", "alert:0", 380, 2],
];

/**
 * How a small clanker gets from how it stands to TO, by what is drawn and never by squeezing a flat picture (Jon, 2027-01-01: "I don't want
 * them to ever flip like paper"): moves in order, each { url, drawings, ms, start, end, from, to }, `from` and `to` places in its strip (0 to 1).
 * It stands at a pose, or part way through a move (AT = { move, turn }), which it finishes or takes back, whichever is sooner. Empty when
 * it is there, null where its set does not draw a way.
 */
export function clankerRoute(clankers, harness, arms, at, to) {
	const name = smallName(clankers, harness), turns = name ? clankers.turns?.[name] : null, more = name ? clankers.moves?.[name] : null;
	if (!turns) return typeof at === "string" && at === to ? [] : null;
	const counts = [turns[0], turns[1], more], ways = [];
	for (const [file, a, b, ms, count] of MOVES) {
		// With its arms on, one would have to change sides on the way: it goes round by the left.
		if (!counts[count] || arms && file === "look-right") continue;
		const url = clankers.small[name] + "-" + (arms ? file.replace(/^(work|rest)-|$/, (m) => (m ? m + "arms-" : /^(work|rest)-/.test(file) ? "" : "-arms")) : file) + ".webp";
		const way = (start, end, from) => ({ url, drawings: counts[count], ms, start, end, from, to: 1 - from });
		ways.push(way(a, b, 0), way(b, a, 1));
	}
	const time = (route) => route.reduce((n, m) => n + m.ms * Math.abs(m.to - m.from), 0);
	const find = (from, seen) => {
		if (from === to) return [];
		let best = null;
		for (const w of ways) if (w.start === from && seen.indexOf(w.end) < 0) {
			const rest = find(w.end, seen.concat(from));
			if (rest && (!best || w.ms + time(rest) < time(best))) best = [w].concat(rest);
		}
		return best;
	};
	if (typeof at === "string") return find(at, []);
	const m = at.move, on = Object.assign({}, m, { from: at.turn }), back = Object.assign({}, m, { start: m.end, end: m.start, from: at.turn, to: m.from > m.to ? 1 : 0 });
	let best = null;
	for (const first of [on, back]) {
		const rest = find(first.end, []), route = rest && [first].concat(rest);
		if (route && (!best || time(route) < time(best))) best = route;
	}
	return best;
}

/** Whose small one a harness gets: its own, else the generic set's, else none. */
function smallName(clankers, harness) {
	const small = clankers?.small ?? {};
	return [harnessName(harness), GENERIC.name].find((name) => small[name]) ?? "";
}

/**
 * A worker's clanker in `state`, from merged clankers: its harness's art, else the generic set's, in that state, else
 * idle. A state nobody has painted yet is not drawn plainly beside painted ones: the harness's painted idle stands in for
 * it. `eye` and `body` are fractions of the image, as are `glass` and `disc` (src/avatar.ts), null where the art does not
 * measure them; `marks` decorate the state, `mood` is the state asked for and `light` the colour of its eye and hover. Null
 * when no set has clankers.
 */
export function clankerArt(clankers, harness, state) {
	if (!clankers || !clankers.harnesses) return null;
	const own = harnessName(harness);
	const order = [own, GENERIC.name].filter((name, i, all) => name && all.indexOf(name) === i && clankers.harnesses[name]);
	for (const want of [state, "idle"]) {
		for (const name of order) {
			const art = clankers.harnesses[name][want];
			if (!art?.url || !art.glass && clankers.harnesses[name].idle?.glass) continue;
			const meant = CLANKER_STATES[state] ?? CLANKER_STATES.idle;
			return Object.assign({}, art, { harness: name, state: want, mood: CLANKER_STATES[state] ? state : "idle", light: clankerLight(name), marks: (CLANKER_STATES[want] ?? { marks: [] }).marks, sound: meant.sound });
		}
	}
	return null;
}

/**
 * A harness's clanker in pieces (clanker-acts.mjs `assembled`): `pieces`, each with its url and its box in fractions of the drawing, the
 * generic one's body for a harness without its own; and what clanker-life.mjs lights on its body. Null where no set has them, and its
 * still pictures do.
 */
export function clankerPuppet(clankers, harness) {
	const p = clankers && clankers.puppet;
	if (!p) return null;
	const name = [harnessName(harness), GENERIC.name].find((one) => p.boxes[one + "/body"]);
	if (!name) return null;
	const pieces = {};
	for (const key of Object.keys(p.boxes)) {
		const at = key.split("/");
		if (at[0] === "parts" || at[0] === name) pieces[at[1]] = { url: p.base + key + ".webp", box: p.boxes[key] };
	}
	return { harness: name, pieces, facing: p.facing, glass: p.glass, disc: p.disc, body: p.body, light: clankerLight(name) };
}

/** A harness's colours for a clanker's name tag and console prefix: its own, else gray. */
export function clankerColours(harness) {
	const entry = HARNESSES[harnessName(harness)];
	return entry ? entry.colours : GENERIC.colours;
}

/**
 * Where a clanker's name goes, from the top and the middle of its body, for a drawing one unit wide: just under its hover disc,
 * lettered in its light with no plate of its own (Jon, 2026-12-29), or under its body where the art does not measure the disc.
 */
export function clankerName(art) {
	const [bx, by, bw, bh] = art.body, d = art.disc, tall = art.size[1] / art.size[0];
	if (!d) return { x: 0, y: bh * tall, under: false };
	return { x: (d[0] - bx - bw / 2) * (art.facing === "left" ? -1 : 1), y: d[1] - by * tall + d[3] + 0.016, under: true };
}

/** The light a clanker's eye and hover disc give off. */
export function clankerLight(harness) {
	return clankerColours(harness).neon ?? "#e3d6c8";
}

/** The colour of a white `#rrggbb` mixed toward `colour` by `amount` (0..1). */
function tint(colour, amount, base) {
	const from = (hex, i) => parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
	let out = "#";
	for (let i = 0; i < 3; i++) out += Math.round(from(base, i) + (from(colour, i) - from(base, i)) * amount).toString(16).padStart(2, "0");
	return out;
}

/**
 * A clanker's balloon (Jon, 2026-12-11: its own style, clunky against June's): printer paper faintly in its harness's
 * colour with dark ink, its stripes, holes and perforations a little deeper (compose.mjs clankerPaper); or in neon a
 * dark screen lettered in its harness's light, with no paper. `sound` is the colour of its sound effect.
 */
export function clankerLook(harness, dark) {
	const c = clankerColours(harness);
	return dark
		? { fill: "#141a24", line: c.neon ?? c.eye, ink: c.neon ?? c.eye, sound: c.neon ?? c.eye }
		: { fill: tint(c.eye, 0.1, "#ffffff"), line: "#1b1a1f", ink: "#15171c", sound: c.band, stripe: tint(c.eye, 0.24, "#ffffff"), hole: tint(c.eye, 0.32, "#ffffff"), ring: tint(c.eye, 0.75, "#ffffff"), perforation: tint(c.eye, 0.5, "#ffffff") };
}

/**
 * Whose recordings a clanker may speak with, first choice first, as { who, voice }: its own, its harness's, then the
 * default clanker's. CAST is the daemon's (src/cast.ts), SLUG "" for a report that names no clanker.
 */
export function clankerVoices(cast, slug, harness) {
	const order = [slug ? "clanker:" + slug : "", harness ? "harness:" + harnessName(harness) : "", "clanker"];
	return order.filter((who) => who && cast && cast[who]).map((who) => ({ who, voice: cast[who] }));
}
