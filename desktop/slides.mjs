// June's slideshow on the living comic's stage (src/slides.ts; Jon, 2026-12-29), for the desktop (StageSlides.qml) and the
// phone (living.mjs): which picture is up at a word, and how the camera has it.
import { plain } from "./stage-talk.mjs";

/** A stage lower than this has no room for a picture over the words, as with a keyboard up: June stays on it. */
export const LOW = 220;

const words = (text) => (text === "" ? 0 : text.split(" ").length);
const picture = (f) => f.preview === "picture" && f.expired !== true;

/**
 * The slides of June's line BEAT, FILES being all she has shown in its exchange so far: each { word, file, how, box }, from
 * the word it comes up at, `file` an index into FILES and -1 for June herself. Without cues of hers, as in older replies,
 * the pictures that came with the line share its sentences, the first of which is June's own, and the last if there is one over.
 */
export function slidesOf(beat, files) {
	const pictures = files.map((f, i) => (picture(f) ? i : -1)).filter((i) => i >= 0);
	if (!beat || beat.who !== "june" || pictures.length === 0 || beat.artifact) return [];
	if ((beat.slides ?? []).length > 0) {
		const out = [];
		for (const s of beat.slides) {
			const own = !s.n && !s.name, file = own ? -1 : s.name ? pictures.filter((i) => files[i].name === s.name).pop() : pictures[s.n - 1];
			if (file === undefined) continue;
			const slide = { word: words(plain(beat.text.slice(0, s.at))), file, how: s.how ?? "", box: s.box ?? null };
			// Two cues at one word: the later is meant.
			if (out.length > 0 && out[out.length - 1].word === slide.word) out.pop();
			out.push(slide);
		}
		return out;
	}
	const own = (beat.files ?? []).filter(picture).length, said = plain(beat.text);
	if (own === 0 || beat.writing || said === "") return [];
	const mine = pictures.slice(-own), starts = [0];
	const seam = /[.!?:]["”]?\s+(?=\S)/g;
	for (let m = seam.exec(said); m; m = seam.exec(said)) starts.push(words(said.slice(0, m.index + m[0].length).trim()));
	const all = words(said), first = starts.length > 1 ? 1 : 0, room = starts.length - first, over = room > mine.length;
	const slide = (word, file) => ({ word, file, how: "", box: null });
	if (room < mine.length) return mine.map((file, i) => slide(Math.floor(all * (i + (first ? 0.4 : 0)) / (mine.length + (first ? 0.4 : 0))), file));
	const last = room - (over ? 1 : 0);
	const out = mine.map((file, i) => slide(starts[first + Math.floor(i * last / mine.length)], file));
	if (over) out.push(slide(starts[starts.length - 1], -1));
	return out;
}

/** Which of SLIDES is up with subtitle UP ({ at, lit }) of CUES: -1 before the first. Heard, it is there as its word begins; read, with the subtitle that has most of it. */
export function slideAt(slides, cues, up) {
	if (slides.length === 0 || up.at < 0 || up.at >= cues.length) return -1;
	let said = 0;
	for (let i = 0; i < up.at; i++) said += words(cues[i].words);
	said += up.lit < 0 ? Math.ceil(words(cues[up.at].words) / 2) : Math.max(1, up.lit + 1);
	let at = -1;
	slides.forEach((s, i) => { if (s.word < said) at = i; });
	return at;
}

/**
 * Where a picture of PW by PH stands on a stage W by H for SLIDE, clear of the media keys on FOOT and of two lines of words
 * SIZE high, which a low stage has lie over its foot: whole, or near enough that its box fills most of the room. `ring` is round the box, for a mark.
 */
export function frame(slide, pw, ph, w, h, foot, size) {
	const pad = 12, aw = Math.max(1, w - 2 * pad), ah = Math.max(1, h - foot - size * 3.1 - pad, (h - foot) * 0.72);
	const whole = Math.min(aw / pw, ah / ph);
	let scale = whole, cx = pw / 2, cy = ph / 2;
	const b = slide.box ? [slide.box[0] * pw / 100, slide.box[1] * ph / 100, slide.box[2] * pw / 100, slide.box[3] * ph / 100] : null;
	if (b) {
		// A ring needs what is around it to say where it is; moving in is all about the part.
		const round = slide.how === "mark" ? 1.36 : 1.1, near = Math.min(aw / (b[2] * round), ah / (b[3] * round));
		scale = Math.max(whole, Math.min(near, whole * (slide.how === "mark" ? 1.7 : 6)));
		cx = b[0] + b[2] / 2; cy = b[1] + b[3] / 2;
	}
	const width = pw * scale, height = ph * scale;
	// No bare edge is drawn in where the picture has more to give.
	const place = (at, length, room) => (length <= room ? (room - length) / 2 : Math.max(room - length, Math.min(0, room / 2 - at)));
	const x = pad + place(cx * scale, width, aw), y = pad + place(cy * scale, height, ah);
	const ring = b && slide.how === "mark" ? { x: x + b[0] * scale, y: y + b[1] * scale, w: b[2] * scale, h: b[3] * scale } : null;
	const part = b ? { x: x + b[0] * scale, y: y + b[1] * scale, w: b[2] * scale, h: b[3] * scale } : null;
	return { x, y, w: width, h: height, part, ring };
}

/** Where a job card CW by CH is held up, in place of a picture, HEAD taken along the top by headlines: under the corner June looks on from, or beside it where that leaves more of it to read, clear of the words. */
export function held(cw, ch, w, h, foot, size, head) {
	const wide = looker(w, h), low = h - foot - size * 3.1 - 10, under = 14 + (head || 0) + wide * 0.72, high = 12 + (head || 0), aside = w - wide - 14;
	const fit = (width, top) => Math.min(width / cw, Math.max(1, low - top) / ch, 1.25), below = fit(w * 0.88, under), beside = fit(aside - 24, high);
	const next = beside > below * 1.1, scale = next ? beside : below, top = next ? high : under;
	const at = { x: ((next ? aside : w) - cw * scale) / 2, y: top + (Math.max(1, low - top) - ch * scale) / 2, w: cw * scale, h: ch * scale };
	return Object.assign(at, { part: null, ring: null });
}
/** A ring drawn by hand round RING: points of a loop that goes a little past where it began. */
export function loop(ring) {
	const out = [], grow = 1.24;
	for (let i = 0; i <= 56; i++) {
		const t = i / 48, a = -2.2 + t * 2 * Math.PI, off = 1 + 0.035 * Math.sin(a * 2 + 1) + 0.05 * (t - 0.5);
		out.push({ x: ring.x + ring.w / 2 + Math.cos(a) * Math.max(14, ring.w / 2 * grow) * off, y: ring.y + ring.h / 2 + Math.sin(a) * Math.max(14, ring.h / 2 * grow) * off });
	}
	return out;
}

const covers = (a, b) => (b === null ? 0 : Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)));
/** How wide the panel is that June looks on from. */
const looker = (w, h) => Math.max(76, Math.min(150, Math.min(w, h) * 0.25));
/** Where June looks on from while a picture is up at PLACE (frame): the corner that covers least of the part she points at, then of the picture. */
export function corner(place, w, h, foot, size, head) {
	const wide = looker(w, h), tall = wide * 1.08, low = h - foot - size * 3.1 - tall;
	let best = null, least = Infinity;
	for (const [x, y] of [[w - wide - 14, 14 + (head || 0)], [14, 14 + (head || 0)], [w - wide - 14, low], [14, low]]) {
		const at = { x, y, w: wide, h: tall }, cost = Math.round(covers(at, place.part) * 20 + covers(at, place) * 0.2 + (y === low ? wide * 6 : 0));
		if (cost < least) { least = cost; best = at; }
	}
	return best;
}
