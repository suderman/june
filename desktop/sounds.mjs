// What sounds in the living comic, and when, shared by the desktop and the phone (android/js/living.mjs). The files are
// beside this one in sounds/, made with Stable Audio on Mirli and each chosen by Jon's ear (2026-12-29). Playing them is
// StageClicks.qml's and Tape.kt's. A sound is only ever an extra: nothing waits for one.

/** How much sounds, by the setting: nothing; only the user's own presses (Jon, 2026-12-29); what comes of something the user does; or June's idling and the clankers too. */
export const LEVELS = ["off", "clicks", "answers", "everything"];
/** The levels as the speaker's menu names them; the phone's are in ComposeBar.kt. */
export const NAMES = { off: "off", clicks: "only my clicks", answers: "her reactions too", everything: "everything" };
export const LEVEL = "answers";
export const levelOf = (value) => (LEVELS.indexOf(value) >= 0 ? value : LEVEL);
/** The setting after this one. */
export const nextLevel = (level) => LEVELS[(LEVELS.indexOf(level) + 1) % LEVELS.length];

// The sounds of a press itself. The media keys' and the tape's are no effects, and play at every level but off.
const PRESSES = ["poke", "send"];
/** Whether sound NAME may play at LEVEL: ANSWER says it comes of something the user did. The phone has its own copy (Tape.kt). */
export const may = (level, answer, name) => level === "everything" || (level === "answers" && answer === true) || (level === "clicks" && PRESSES.indexOf(name) >= 0);
/** Whether the radio plays its music at LEVEL: it is hers, and no press. */
export const music = (level) => may(level, true);

/** Every effect there is a file for. */
export const EFFECTS = ["beep", "blanket", "blip", "bolts", "bulb", "clap", "clink", "clonk", "crunch", "ding", "dizzy", "doze", "duck", "duster", "files", "game", "gum", "hammer", "headset", "horn", "hover", "kettle", "keys", "mug", "neat", "needles", "over", "page", "palm", "papers", "pen", "pencil", "plane", "poke", "puzzled", "rotor", "send", "shades", "sip", "sleeve", "slide", "sneeze", "sparkle", "startle", "steps", "tumble", "twirl", "whrr", "wrench", "zap"];
// Those with more takes than one: NAME.wav, then NAME-2.wav.
const TAKES = { duster: 2, files: 2, headset: 2, keys: 2, neat: 2, pen: 2, twirl: 2 };
/** The files of effect NAME, to be played by turns. */
export function filesOf(name) { const out = [name]; for (let n = 2; n <= (TAKES[name] || 1); n++) out.push(`${name}-${n}`); return out; }

// ---- Her own voice, without words (Jon, 2026-12-29: "more like vocal sound effects vs speech") ----
/** Every sound of hers there may be a clip for. The clips are private, as her drawings are: beside those in cels/voice/, by name in cels.json's `voice`. Without them she is as silent as before. */
export const VOICE = ["ah", "argh", "aww", "giggle", "groan", "hey", "hmm", "huh", "knowing", "laugh", "mhm", "nngh", "oh", "ohno", "oof", "ooh", "pfff", "sigh", "ugh", "umm", "yawn"];
// By drawing, as she takes it up in a routine. Each suits the mouth she is drawn with.
const SAID = {
	"surprised-startled-front": ["oh", "ah"], "surprised-hands-up-front": ["ooh"], "surprised-standing-hands-up-front": ["ah"], "delighted-bright-smile-front": ["ooh"],
	"laughing-soft-chuckle-front": ["giggle"], "laughing-cheek-side-front": ["giggle"], "laughing-head-back": ["laugh"], "laughing-standing-head-back": ["laugh"],
	"exasperated-weary-sigh-front": ["sigh"], "exasperated-facepalm": ["ugh"], "exasperated-standing-facepalm": ["groan"], "exasperated-standing-cringe-front": ["nngh"], "exasperated-standing-shrug-front": ["pfff"],
	"indignant-huffy-front": ["hey"], "indignant-standing-huff": ["pfff"], "pout-reluctant-front": ["pfff"], "confused-puzzled-front": ["huh"], "confused-standing-hand-at-head": ["umm"], "curious-head-tilt-front": ["huh"],
	"smug-pleased-smirk-front": ["knowing"], "wry-knowing-smile-front": ["knowing"], "skeptical-raised-eyebrow": ["hmm"], "gentle-standing-hand-over-heart": ["aww"], "bashful-standing-flustered-front": ["aww"],
	"idle-big-yawn-front": ["yawn"], "idle-game-over-left": ["argh"], "idle-winces-at-crash-front": ["ohno"], "idle-papers-on-head-front": ["ugh"], "idle-caught-with-cookie-front": ["mhm"],
};
// What a poke gets out of her (direct.mjs POKES), where it is not what the drawing says.
const POKED = { first: ["oof", "oh"], first2: ["oh"], first3: ["oof"], second3: ["giggle"], third2: ["hmm"], fourth3: ["groan", "argh"], fifth: ["pfff"], fifth2: ["argh"] };
const oneOf = (list, roll) => list[Math.min(list.length - 1, Math.floor(roll * list.length))];
/** At work on something for him, by how often she has shifted (direct.mjs WORK_EVERY): [sound, seconds into it]. She takes it on, wonders, and then keeps it to herself: never the same way each time. */
const WAITING = { 0: ["mhm", 0.4, 0.35], 1: ["hmm", 1.5, 0.7], 3: ["umm", 1.5, 0.7], 7: ["hmm", 1.5, 0.5] };
export function ofWait(shift, roll = Math.random()) { const [sound, at, odds] = WAITING[shift] || ["", 0, 0]; return roll < odds ? [[sound, at]] : []; }
// Ahead of a line of hers, half the time, by its expression, and only the short ones: her words wait for it.
const REPLIES = { exasperated: ["ugh", "pfff"], laughing: ["giggle"], surprised: ["oh", "ooh"], confused: ["huh"], indignant: ["pfff"], smug: ["knowing"] };
const LASTS = { giggle: 1.4, huh: 0.65, knowing: 0.95, oh: 0.55, ooh: 1.2, pfff: 0.8, ugh: 1.05 };
export function ofReply(expression, roll = Math.random()) { const some = REPLIES[expression]; return some && roll < 0.5 ? oneOf(some, roll * 2) : ""; }
/** Seconds without a line of hers before the next may have one: a reply still being written is begun again as it is finished. The phone has its own copy (LivingComic.kt). */
export const RESTS = 8;
/** How long her words wait for NAME, uttered ahead of them, in seconds. */
export const lasts = (name) => LASTS[name] || 0;

// The marks beside her head that make a sound of their own.
const MARKS = { bang: "startle", bulb: "bulb", sparkle: "sparkle", what: "puzzled" };
export const ofMark = (mark) => MARKS[mark] || "";

// What her hands do in a drawing, wherever she takes it up (Jon, 2026-12-29: her keyboard was "perfectly quiet"): [sound, seconds into it].
// The first list goes on for as long as she does, the second is once, as she takes the drawing up.
const GOES_ON = {
	"working-typing-laptop": [["keys", 0.6], ["keys", 4.7], ["keys", 9.6]], "working-writing-notes-front": [["pen", 0.7], ["pen", 3.8], ["pen", 8.9]],
	"working-digging-files-front-s66008": [["files", 0.5], ["files", 5.1], ["files", 9.8]], "working-digging-files-left-s66006": [["files", 0.5], ["files", 4.6], ["files", 10.2]],
	"idle-feather-duster-left": [["duster", 0.6]], "idle-straightens-papers-front": [["neat", 0.7], ["neat", 2.3]],
};
const ONCE = {
	"idle-headset-adjust-front": ["headset", 0.5], "determined-sleeve-adjust-front-s73004": ["sleeve", 0.5], "idle-blanket-burrito-front": ["blanket", 0.2], "idle-twirls-front": ["twirl", 0.1],
	"idle-consults-duck-left": ["duck", 1.2], "idle-too-cool-shades-front": ["shades", 0.3], "exasperated-facepalm": ["palm", 0.3], "exasperated-standing-facepalm": ["palm", 0.3],
	"delighted-standing-clasped": ["clap", 0.2], "gentle-offering-mug-front": ["clink", 0.4], "idle-game-over-left": ["over", 0.1],
};
/** What her hands sound like for SECONDS in the drawing POSE, taken up from BEFORE. */
export function ofHands(pose, seconds, before) {
	const once = ONCE[pose];
	return (GOES_ON[pose] || (once && before !== pose ? [once] : [])).filter(([, at]) => at < seconds);
}

// What she does, by routine and step (direct.mjs): [sound, seconds into the step].
const STEPS = {
	teatime: { 0: [["sip", 1.6]], 2: [["sip", 1.4]] }, tea: { 0: [["sip", 2]] }, noodles: { 0: [["sip", 1.2]] },
	coffee: { 1: [["steps", 0]], 3: [["steps", 0]] }, kind: { 1: [["steps", 0]], 3: [["steps", 0]] },
	cookie: { 1: [["steps", 0]], 3: [["crunch", 0]] }, gum: { 3: [["gum", 0]] }, party: { 0: [["horn", 0.4]], 2: [["horn", 0.3]] },
	novel: { 0: [["page", 2.8]], 3: [["page", 1.6]] }, read: { 0: [["page", 3]] }, clipboard: { 1: [["page", 0.8]] }, filing: { 0: [["page", 3.2]] },
	game: { 0: [["game", 0.8]], 4: [["game", 0.8]] }, plane: { 1: [["plane", 3.1]] }, knit: { 0: [["needles", 0.7], ["needles", 2.6]] },
	spotless: { 2: [["papers", 0]] }, moustache: { 3: [["pencil", 0.1]] }, buried: { 0: [["papers", 0]] },
};
// Routines whose bang is a cheer or a cringe, or falls on a sound of their own: no gasp in these.
const UNSTARTLED = ["pep", "solo", "noodles", "teatime", "plane", "gum", "cookie"];
/**
 * What sounds in step AT of routine NAME, whose mark is MARK: [[sound, seconds into it], ...]. A walk to another room has her steps. STEP is
 * the step itself and BEFORE the one it follows, for what her hands do in it and what she makes of it; ROLL, from 0 to 1, which way.
 */
export function ofStep(name, at, mark, step, before, roll = Math.random()) {
	const own = /^to-/.test(name) ? (at === 1 || at === 3 ? [["steps", 0]] : []) : (STEPS[name] || {})[at] || [];
	const quiet = mark === "bang" && UNSTARTLED.indexOf(name) >= 0, out = own.slice();
	if (step) {
		const hidden = step.hidden || 0, was = before ? before.pose : "", some = (at === 0 && POKED[name]) || SAID[step.pose];
		for (const [sound, from] of ofHands(step.pose, step.s, was)) out.push([sound, from + hidden]);
		// Her hand lands before she groans about it.
		if (some && !quiet && was !== step.pose && !step.hidden) out.push([oneOf(some, roll), ONCE[step.pose] ? ONCE[step.pose][1] + 0.4 : 0.2]);
	}
	return ofMark(mark) && !quiet ? out.concat([[ofMark(mark), 0.05]]) : out;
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
