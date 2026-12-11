// June's workers in the comic (Jon, 2026-11-05 and 2026-12-11): when a worker reports with its own headline, its
// clanker joins the panel where June answers and says that headline itself. Plain JavaScript shared by the desktop
// client, the phone (android/js) and the daemon's tests. Which state a clanker shows comes from the task's state, never
// from a model; the art (templates/avatar/clankers/, drawn by art/clankers.mjs) has one image per state per harness,
// the gray generic set standing in for any harness without art. See "Clankers in the comic" in docs/interfaces.org.
// Plain functions for QML's engine, QuickJS and Node: no object spread, Array.prototype.at or Object.hasOwn.
import { HARNESSES, HARNESS_ALIASES } from "./shared/harnesses.mjs";

/**
 * What each state shows, when the strip uses it, and the marks a client draws beside it (MARK_SHAPES in compose.mjs);
 * the art carries none, so a client may mirror it to face June.
 */
export const CLANKER_STATES = {
	idle: { meaning: "hovering, attentive; the fallback for any state without art", marks: [] },
	reporting: { meaning: "holding up its checklist; its work is ready for review (EVAL)", marks: [] },
	proud: { meaning: "arms up, eye smiling; its task is DONE", marks: ["sparkle"] },
	asking: { meaning: "tilted, one claw raised, eye up; it asks the user something (EVAL with a question)", marks: [] },
	sheepish: { meaning: "eye down and away, scratching its head; its task is on HOLD", marks: ["sweat"] },
	alarmed: { meaning: "eye wide, arms flung out; it is blocked, waiting for a person", marks: ["emphasis"] },
	working: { meaning: "eye narrowed, a wrench up; at work, or a progress report", marks: [] },
	resting: { meaning: "lid shut, hovering low; idle between tasks", marks: [] },
	dizzy: { meaning: "spiral eye, stars; its run failed or it gave up", marks: [] },
};

/** The clanker for a harness without art of its own, or none named: gray. */
export const GENERIC = { name: "generic", colours: { eye: "#9aa3ad", band: "#7d858f" } };

/** The state a worker's report shows, from the task's signal (the follow notice's), else idle. */
export function clankerState(signal) {
	return { DONE: "proud", EVAL: "reporting", asks: "asking", HOLD: "sheepish", blocked: "alarmed", PROG: "working", failed: "dizzy", missing: "dizzy" }[signal] ?? "idle";
}

/** A harness's canonical name from an agent's name in a Herdr link (`claude-code` is claude), or "" for none. */
export function harnessName(agent) {
	const name = String(agent ?? "").trim().toLowerCase();
	return HARNESS_ALIASES[name] ?? name;
}

/**
 * A set's clankers from its manifest, files as urls under `base`, or null when it has none: { size, facing, states,
 * harnesses: { name: { state: url } } }.
 */
export function readClankers(manifest, base) {
	const c = manifest && manifest.clankers;
	if (!c || typeof c.harnesses !== "object" || c.harnesses === null) return null;
	const harnesses = {};
	for (const name of Object.keys(c.harnesses)) {
		const set = c.harnesses[name] ?? {};
		harnesses[name] = {};
		for (const state of Object.keys(set)) if (set[state] && typeof set[state].file === "string") harnesses[name][state] = base + set[state].file;
	}
	return { size: Array.isArray(c.size) ? c.size : [400, 400], facing: c.facing === "left" ? "left" : "right", states: c.states ?? {}, harnesses };
}

/** Sets' clankers merged, the first set winning each harness's state; the first set's geometry. Null when none has any. */
export function mergeClankers(sets) {
	const present = sets.filter((s) => s);
	if (present.length === 0) return null;
	const harnesses = {};
	for (const set of present.slice().reverse())
		for (const name of Object.keys(set.harnesses)) harnesses[name] = Object.assign({}, harnesses[name] ?? {}, set.harnesses[name]);
	const states = {};
	for (const set of present.slice().reverse()) Object.assign(states, set.states);
	return { size: present[0].size, facing: present[0].facing, states, harnesses };
}

const DEFAULT_GEOMETRY = { eye: [0.5, 0.44], body: [0.2, 0.18, 0.6, 0.6] };

/**
 * A worker's clanker in `state`, from merged clankers: its harness's art, else the generic set's, in that state, else
 * idle. `eye` and `body` are fractions of the image; `marks` decorate the state. Null when no set has clankers.
 */
export function clankerArt(clankers, harness, state) {
	if (!clankers || !clankers.harnesses) return null;
	const own = harnessName(harness);
	const order = [own, GENERIC.name].filter((name, i, all) => name && all.indexOf(name) === i && clankers.harnesses[name]);
	for (const want of [state, "idle"]) {
		for (const name of order) {
			const url = clankers.harnesses[name][want];
			if (!url) continue;
			const geometry = clankers.states[want] ?? DEFAULT_GEOMETRY;
			return { url, harness: name, state: want, size: clankers.size, facing: clankers.facing, eye: geometry.eye ?? DEFAULT_GEOMETRY.eye, body: geometry.body ?? DEFAULT_GEOMETRY.body, marks: (CLANKER_STATES[want] ?? { marks: [] }).marks };
		}
	}
	return null;
}

/** A harness's colours for a clanker's name tag and console prefix: its own, else gray. */
export function clankerColours(harness) {
	const entry = HARNESSES[harnessName(harness)];
	return entry ? entry.colours : GENERIC.colours;
}
