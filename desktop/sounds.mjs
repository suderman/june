// What sounds in the living comic, and when, shared by the desktop and the phone (android/js/living.mjs). The files are
// beside this one in sounds/, made with Stable Audio on Mirli and each chosen by Jon's ear (2026-12-29). Playing them is
// StageClicks.qml's and Tape.kt's. A sound is only ever an extra: nothing waits for one.

/** How much sounds, by the setting: nothing; what comes of something the user does; or June's idling and the clankers too. */
export const LEVELS = ["off", "answers", "everything"];
export const LEVEL = "answers";
export const levelOf = (value) => (LEVELS.indexOf(value) >= 0 ? value : LEVEL);
/** The setting after this one. */
export const nextLevel = (level) => LEVELS[(LEVELS.indexOf(level) + 1) % LEVELS.length];

/** Whether a sound may play at LEVEL: ANSWER says it comes of something the user did. */
export const may = (level, answer) => level === "everything" || (level === "answers" && answer === true);

/** Every effect there is a file for. */
export const EFFECTS = ["beep", "blip", "bolts", "clonk", "crunch", "ding", "dizzy", "game", "gum", "horn", "hover", "mug", "needles", "page", "papers", "plane", "poke", "puzzled", "send", "sip", "slide", "sparkle", "startle", "steps", "tumble", "whrr"];

// The marks beside her head that make a sound of their own.
const MARKS = { bang: "startle", sparkle: "sparkle", what: "puzzled" };
export const ofMark = (mark) => MARKS[mark] || "";

// What she does, by routine and step (direct.mjs): [sound, seconds into the step].
const STEPS = {
	teatime: { 0: [["sip", 1.6]], 2: [["sip", 1.4]] }, tea: { 0: [["sip", 2]] }, noodles: { 0: [["sip", 1.2]] },
	coffee: { 1: [["steps", 0]], 3: [["steps", 0]] }, kind: { 1: [["steps", 0]], 3: [["steps", 0]] },
	cookie: { 1: [["steps", 0]], 3: [["crunch", 0]] }, gum: { 3: [["gum", 0]] }, party: { 0: [["horn", 0.4]], 2: [["horn", 0.3]] },
	novel: { 0: [["page", 2.8]], 3: [["page", 1.6]] }, read: { 0: [["page", 3]] }, clipboard: { 1: [["page", 0.8]] }, filing: { 0: [["page", 1.4]] },
	game: { 0: [["game", 0.8]], 4: [["game", 0.8]] }, plane: { 1: [["plane", 3.1]] }, knit: { 0: [["needles", 0.7], ["needles", 2.6]] },
	spotless: { 2: [["papers", 0]] }, buried: { 0: [["papers", 0]] },
};
// Routines whose bang is a cheer or a cringe, or falls on a sound of their own: no gasp in these.
const UNSTARTLED = ["pep", "solo", "noodles", "teatime", "plane", "gum", "cookie"];
/** What sounds in step AT of routine NAME, whose mark is MARK: [[sound, seconds into it], ...]. A walk to another room has her steps. */
export function ofStep(name, at, mark) {
	const own = /^to-/.test(name) ? (at === 1 || at === 3 ? [["steps", 0]] : []) : (STEPS[name] || {})[at] || [];
	return ofMark(mark) && !(mark === "bang" && UNSTARTLED.indexOf(name) >= 0) ? own.concat([[ofMark(mark), 0.05]]) : own;
}

// What is lettered beside a clanker is what it sounds like, and some errands have more to them.
const LETTERED = [[/clonk|bonk|crash/i, "clonk"], [/pang/i, "bolts"], [/ding|doink/i, "ding"], [/beep/i, "beep"], [/blip/i, "blip"], [/whrr/i, "whrr"]];
const MORE = { bump: [["bolts", 0.25], ["dizzy", 0.4]], collide: [["papers", 0.2]], papers: [["papers", 0.1]], struck: [["bolts", 0.15], ["dizzy", 0.6]] };
/** What sounds in an errand E (floor.mjs), by its clock: a hum as they come, and the rest as it happens. */
export function ofErrand(e) {
	const out = [["hover", 0.1]];
	for (const a of e.actors) for (const [at, words] of a.sounds) for (const [re, sound] of LETTERED) if (re.test(words)) out.push([e.name === "mug" && sound === "clonk" ? "mug" : sound, at]);
	if (e.crash !== null) for (const [sound, after] of MORE[e.name] || []) out.push([sound, e.crash + after]);
	if (e.name === "tumble") out.push(["tumble", 1.1]);
	return out.sort((a, b) => a[1] - b[1]);
}
