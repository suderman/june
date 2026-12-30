// What answers a poke in June's rooms (Jon, 2026-12-29: "make the whole workspace come alive with easter eggs to poke"),
// shared by the desktop and the phone. Nothing says so: they are for finding. A thing in a room is painted moving, and
// only what changes is laid over the room's own picture, so the rooms stay as they were. A window has visitors of its own,
// the same in every room, for a phone shows little more of a room than that. The pictures are private, as her drawings are,
// and listed in cels.json's `rooms`:
//   things: { ROOM: { dark: [thing], light: [thing] } }, a thing { id, file, at, size, columns, frames, stays, each }
//   window: [visitor], a visitor { id, file, size, columns, frames, each, path, when }
// `at` is its box in fractions of the room's picture, `size` one drawing in pixels, `each` the seconds a drawing is up. One
// that `stays` keeps its last drawing until it is poked again and goes back. A path is [seconds, x, y, height, turn] points
// in fractions of the window, its height in fractions of the window's shorter side. What is `lit` keeps its light at night: a thing has
// that light alone in as many drawings again after its own, a visitor shines whole, by so much.

/** Seconds a drawing is up where the index does not say. */
export const EACH = 0.1;

// What each sounds like (sounds.mjs), [sound, seconds into it], and what June makes of it (NOTICES), by ROOM/ID or a visitor's id.
const TRAITS = {
	"study/monitor": { sounds: [["blip", 0.05], ["beep", 0.6]], minds: ["odd"] },
	"study/books": { sounds: [["tumble", 0.2]], minds: ["mess"] },
	"study/cupboard": { sounds: [["whrr", 0.5], ["clonk", 1.4]], minds: ["eerie", "odd"] },
	"study/lamp": { sounds: [["bulb", 0]], minds: ["dark"] },
	"study/drawers": { sounds: [["neat", 0.1], ["clonk", 1.3]], minds: ["mess"] },
	"kitchen/kettle": { sounds: [["kettle", 0]], minds: ["tea"] },
	"kitchen/cupboard": { sounds: [["clink", 0.5], ["clonk", 1.4]], minds: ["mess"] },
	"kitchen/plates": { sounds: [["wrench", 0.5], ["clonk", 1.4]], minds: ["mess"] },
	"kitchen/low": { sounds: [["whrr", 0.5], ["clonk", 1.4]], minds: ["eerie", "odd"] },
	"kitchen/drawers": { sounds: [["neat", 0.1], ["clonk", 1.3]], minds: ["mess"] },
	"living-room/cushion": { sounds: [["blanket", 0.8]], minds: ["fun"] },
	"living-room/cushions": { sounds: [["blanket", 0.5], ["blanket", 1]], minds: ["fun"] },
	"living-room/screens": { sounds: [["game", 0.1]], minds: ["fun", "odd"] },
	"living-room/stand": { sounds: [["neat", 0.1], ["clonk", 1.2]], minds: ["mess"] },
	"living-room/picture": { sounds: [["pencil", 0.1]], minds: ["crooked"], back: "tidied", always: true },
	"living-room/sofa": { sounds: [["hover", 0.1], ["blip", 0.9]], minds: ["found"], always: true },
	"reading-nook/lamp": { sounds: [["bulb", 0]], minds: ["dark"] },
	"reading-nook/books": { sounds: [["tumble", 0.2]], minds: ["mess"] },
	"reading-nook/plant": { sounds: [["sparkle", 0.6]], minds: ["pretty"], always: true },
	"reading-nook/chair": { sounds: [["blanket", 0.1]], minds: ["fun"] },
	"reading-nook/stool": { sounds: [["page", 0.2], ["page", 0.7]], minds: ["odd"] },
	"reading-nook/sketch": { sounds: [["pencil", 0.1]], minds: ["tidied"], back: "crooked", always: true },
	"hallway/coat": { sounds: [["sleeve", 0.2]], minds: ["eerie", "fun"] },
	"hallway/bags": { sounds: [["neat", 0.1], ["neat", 0.7]], minds: ["fun"] },
	"hallway/bag": { sounds: [["plane", 0.4]], minds: ["odd"] },
	"hallway/door": { sounds: [["whrr", 0.3], ["clonk", 1.7]], minds: ["eerie"] },
	splat: { sounds: [["rotor", 0], ["clonk", 1.2], ["dizzy", 1.6]], minds: ["found"], always: true },
	flyby: { sounds: [["hover", 0]], minds: ["fun"] },
	cleaner: { sounds: [["hover", 0], ["duster", 1.2]], minds: ["proud"] },
	bat: { sounds: [["rotor", 0], ["blip", 1.6]], minds: ["odd", "fun"] },
	balloons: { sounds: [["hover", 0], ["clap", 2.6], ["tumble", 3.1]], minds: ["found"], always: true },
	doodle: { sounds: [["sleeve", 0.3], ["pencil", 1], ["pencil", 2.2]], minds: ["found"], always: true },
	fireworks: { sounds: [["papers", 0.45], ["clap", 1.3], ["papers", 2.1], ["clap", 2.8]], minds: ["pretty", "startled"], always: true },
	owl: { sounds: [["whrr", 1]], minds: ["odd", "pretty"] },
	goose: { sounds: [["duck", 0.6], ["duck", 1.1]], minds: ["startled", "fun"], always: true },
	mug: { sounds: [["clink", 1.4]], minds: ["odd"] },
	moon: { sounds: [["doze", 0.6]], minds: ["pretty"] },
	sun: { sounds: [["shades", 0.8]], minds: ["fun"] },
	bird: { sounds: [["pencil", 1.3], ["pencil", 1.6]], minds: ["pretty"] },
	squirrel: { sounds: [["crunch", 1.2]], minds: ["pretty"] },
	cat: { sounds: [["duster", 1.4]], minds: ["pretty"] },
	plane: { sounds: [["plane", 0.1]], minds: ["odd"] },
	balloon: { sounds: [["kettle", 0.6]], minds: ["pretty"] },
	saucer: { sounds: [["whrr", 0.1], ["zap", 1.4]], minds: ["odd", "eerie"] },
	snowman: { sounds: [["sleeve", 1.4], ["sleeve", 2.6]], minds: ["pretty", "fun"], always: true },
	deer: { sounds: [["crunch", 1.2], ["crunch", 2.4]], minds: ["pretty"] },
	raccoon: { sounds: [["crunch", 1.4], ["neat", 2.1]], minds: ["found"], always: true },
	hare: { sounds: [["blip", 1.6]], minds: ["pretty"] },
	penguin: { sounds: [["page", 1.7], ["page", 3.2]], minds: ["odd", "pretty"] },
	duck: { sounds: [["duck", 1.3], ["duck", 1.95]], minds: ["fun"], always: true },
	whale: { sounds: [["hover", 0.2]], minds: ["pretty", "odd"] },
	ghost: { sounds: [["whrr", 1.6]], minds: ["eerie", "startled"], always: true },
	butterfly: { sounds: [["sparkle", 0.4]], minds: ["pretty"] },
	star: { sounds: [["sparkle", 0.1]], minds: ["pretty"], always: true },
	snowball: { sounds: [["clonk", 0.3]], minds: ["hit"], always: true },
};
/** How often she makes something of it, where she does not always. */
const MINDS = 0.6;

/** What she makes of what she sees: routines of a step or two (direct.mjs), several ways for each. */
export const NOTICES = {
	odd: ["look", "peers"], mess: ["sleeves", "palm", "duster", "sigh"], fun: ["giggle", "nothing"], eerie: ["wince", "cringe"], found: ["palm", "giggle", "stern"], hit: ["caught", "wince"],
	dark: ["dark"], tea: ["kettled"], pretty: ["charmed", "beams"], crooked: ["stern", "askew"], tidied: ["nothing", "approves"], proud: ["approves"], startled: ["caught", "wince"],
};

/** The things in ROOM (its id) for the DARK or the light theme. */
export function thingsIn(index, room, dark) { const all = index && index.things ? index.things[room] : null; return (all && (all[dark ? "dark" : "light"] || all.light || all.dark)) || []; }
/** The thing at (FX, FY) in fractions of the room's picture, the smallest where two lie over each other, or null. MARGIN makes each larger for a finger. */
export function thingAt(things, fx, fy, margin = 0) {
	let best = null;
	for (const t of things) {
		const b = t.touch || t.at;
		if (fx >= b[0] - margin && fx <= b[0] + b[2] + margin && fy >= b[1] - margin * 1.6 && fy <= b[1] + b[3] + margin * 1.6 && (best === null || b[2] * b[3] < (best.touch || best.at)[2] * (best.touch || best.at)[3])) best = t;
	}
	return best;
}
/** Where in the room's picture the point (X, Y) of a panel is, as PLACE has the room (scenery.mjs placeRoom). */
export function pointIn(place, x, y) { const fx = (x - place.x) / place.w; return [place.mirror ? 1 - fx : fx, (y - place.y) / place.h]; }
/** Whether (X, Y) is on the glass. */
export const onGlass = (win, x, y) => Boolean(win) && x >= win.x && x <= win.x + win.w && y >= win.y && y <= win.y + win.h;

/** Whether a point (DX, DY) faces from the middle of June's is on her, and not on the room beside her: her head and hair, and wider from the shoulders down. */
export const onHer = (dx, dy) => dy > -0.9 && Math.abs(dx) < Math.max(0.68, Math.min(1, 0.68 + (dy - 0.8) * 0.5));

const each = (spec) => spec.each || EACH;
/** How strongly what is LIT, wholly (true) or by so much (0 to 1), shows over the hour's grade (light.mjs) of AMOUNT: a screen at night is as bright as by day. */
export const glowOf = (spec, amount) => (spec.lit ? Math.min(0.85, amount * 1.6) * Number(spec.lit) : 0);
/** How long a thing or a visitor moves, in seconds. */
export const lasts = (spec) => (spec.path ? spec.path[spec.path.length - 1][0] : spec.frames * each(spec));
/**
 * A poke on THING whose last one was WAS (null for none) at T: { id, from, back }, or null while it is still moving. One that
 * stays goes there and back by turns.
 */
export function poked(thing, was, t) {
	if (was && t < was.from + lasts(thing)) return null;
	return { id: thing.id, from: t, back: Boolean(thing.stays && was && !was.back) };
}
/** Which drawing of THING is up at T after the poke WAS, or -1 for the room as it is. */
export function drawingOf(thing, was, t) {
	if (!was || was.id !== thing.id || t < was.from) return -1;
	const n = Math.floor((t - was.from) / each(thing) + 1e-6);
	if (n >= thing.frames) return thing.stays && !was.back ? thing.frames - 1 : -1;
	return was.back ? thing.frames - 1 - n : n;
}
/** Whether THING is as a poke has left it, and not as it is painted in the room. */
export const changed = (thing, was, t) => Boolean(was) && thing.stays === true && !was.back && t >= was.from;

/** Whether visitor V comes at this HOUR (0 to 24), in SEASON, with what is FALLING ("rain", "snow" or ""), on DAY ("12-31"). */
function comes(v, hour, season, falling, day) {
	const w = v.when || {}, night = hour < 6.5 || hour >= 20;
	return (w.night === undefined || w.night === night) && (!w.seasons || w.seasons.indexOf(season) >= 0) && (!w.falling || w.falling === falling) && !(w.dry && falling) && (!w.days || w.days.indexOf(day) >= 0);
}
/** Who comes to the window next, by ROLL from 0 to 1: none of those SEEN lately, where there is another. One with a day of its own comes before the rest on it. */
export function visitorOf(index, seen, roll, hour, season, falling, day = "") {
	const able = ((index && index.window) || []).filter((v) => comes(v, hour, season, falling, day)), own = able.filter((v) => v.when && v.when.days), all = own.length > 0 ? own : able;
	if (all.length === 0) return null;
	const fresh = all.filter((v) => seen.slice(-Math.min(all.length - 1, Math.ceil(all.length * 0.7))).indexOf(v.id) < 0 || all.length === 1);
	return fresh[Math.min(fresh.length - 1, Math.floor(roll * fresh.length))];
}
/** A Date as visitors' days are written. */
export const dayOf = (date) => String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
/** The visitor called ID. */
export const visitorIn = (index, id) => index.window.filter((v) => v.id === id)[0];
/** The part of the glass WIN that shows on a panel WIDTH wide, as { x, w } in the window's own pixels: the wider side of her where she stands before it, HER { x, half } on the panel or null. */
export function clearOf(win, width, her) {
	const lo = Math.max(0, -win.x), hi = Math.min(win.w, width - win.x), whole = { x: lo, w: Math.max(1, hi - lo) };
	if (!her) return whole;
	const left = Math.min(hi, her.x - her.half - win.x) - lo, right = hi - Math.max(lo, her.x + her.half - win.x), w = Math.max(left, right);
	return w >= whole.w || w < whole.w * 0.15 ? whole : { x: left >= right ? lo : hi - w, w };
}
const glide = (k) => k * k * (3 - 2 * k);
/** Where visitor V is T seconds in, on a window of W by H: { x, y, w, h, turn, frame }, its box in the window's own pixels, or null before and after. SEEN is the part of it that shows (clearOf): they come to the middle of that, smaller where it is narrow. One that `sits` is on the sill, its second value how much of it is below. A point with a sixth value of "in" is hurried into, "even" gone to evenly. */
export function visitAt(v, t, w, h, seen = null) {
	const p = v.path;
	if (t < 0 || t >= lasts(v)) return null;
	let i = 1;
	while (i < p.length - 1 && t >= p[i][0]) i++;
	const a = p[i - 1], b = p[i], raw = Math.max(0, Math.min(1, (t - a[0]) / Math.max(0.001, b[0] - a[0]))), k = b[5] === "in" ? raw * raw * raw : b[5] === "even" ? raw : glide(raw), mix = (n) => (a[n] || 0) + ((b[n] || 0) - (a[n] || 0)) * k;
	const short = Math.min(w, h), high = mix(3) * short * (seen ? Math.max(0.5, Math.min(1, (seen.w * 1.25) / short)) : 1), wide = (high * v.size[0]) / v.size[1], n = Math.floor(t / each(v) + 1e-6);
	let frame = v.loops ? n % v.frames : Math.min(v.frames - 1, n);
	// Some hold a drawing for a stretch: [seconds, frame].
	if (v.holds) { frame = v.holds[0][1]; for (const [at, f, to] of v.holds) if (t >= at) frame = to === undefined ? f : f + (Math.floor((t - at) / each(v)) % (to - f + 1)); }
	return { x: mix(1) * w + (seen ? seen.x + seen.w / 2 - w / 2 : 0) - wide / 2, y: v.sits ? h - high + mix(2) * high : mix(2) * h - high / 2, w: wide, h: high, turn: mix(4), frame };
}

/** What a poke on KEY (ROOM/ID, or a visitor's id) sounds like; BACK is one that stays going back. */
export function soundsOf(key, back = false) { const t = TRAITS[key]; return !t ? [] : back ? t.sounds.slice(0, 1) : t.sounds; }
/** The routine June answers it with, or "" for none: of those there are drawings for (ABLE), and none of the last two she DID where there is another. Two ROLLs from 0 to 1: whether, and which. */
export function noticeOf(key, back, able, did, whether, which) {
	const t = TRAITS[key];
	if (!t || (!t.always && whether >= MINDS)) return "";
	// Qt's JavaScript has no flatMap.
	const all = (back ? (t.back ? [t.back] : []) : t.minds).reduce((some, m) => some.concat(NOTICES[m]), []).filter((name) => able.indexOf(name) >= 0), fresh = all.filter((name) => did.slice(-2).indexOf(name) < 0), from = fresh.length > 0 ? fresh : all;
	return from.length > 0 ? from[Math.min(from.length - 1, Math.floor(which * from.length))] : "";
}
export const KEYS = Object.keys(TRAITS);
