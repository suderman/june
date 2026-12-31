// The living comic pilot's conversation as it is read, replayed and waited for, apart from drawing so Node can test it.
//
// The rules (2026-12-27):
//   - Every exchange can be replayed from its time: the user's line in their own voice, a clanker's report in its own, then June.
//   - June says something new at once only to a reader in the present. To one who is reading back, searching, replaying or
//     holding a selection it waits. The first to wait rings once; the rest only count.
//   - Going to now lands on the first one missed, and on Automatic goes through the rest in order.
//   - A clanker's report and June's answer to it are one thing: they arrive, wait, count and play together.
//   - On Manual nothing sounds by itself.
//   - The user's own words end June's, but not a clanker's report: it is said to its end while June thinks about them, and
//     her answer comes after it (Jon, 2026-12-31). Recording, pausing, skipping and stopping still stop it.
//   - A replay goes on through the conversation from the line it began on, and stops when it has caught up. Rewind and
//     fast-forward move it an exchange at a time and leave it playing or paused as it was (2026-12-28).
//
// A state is a plain object, never changed in place. `beats` holds everything said, waiting or not. `scene` is what
// stands on the live stage, `waiting` the units not met yet, `play` what is being said now, on the live stage or in a
// replay. `ring` is true only on the state in which the chime should sound.

const last = (list) => list[list.length - 1];
export const minutes = (time) => { const [h, m] = time.split(":"); return Number(h) * 60 + Number(m); };
/** 16:24 as June's clock says it: 4:24. */
export const clock = (time) => { const [h, m] = time.split(":"); return `${(Number(h) + 11) % 12 + 1}:${m}`; };

/**
 * The exchange each beat belongs to, as a list of index lists. The user or a clanker opens one, June's answers join it, and
 * she opens her own when she speaks up more than two minutes after the last words. A note, which nobody says, joins
 * whatever it came after.
 */
export function exchanges(beats) {
	const out = [];
	for (let i = 0; i < beats.length; i++) {
		const b = beats[i], was = beats[i - 1];
		if (b.who === "note" && was && was.day === b.day) last(out).push(i);
		else if (b.who !== "june" || !was || b.unit || was.day !== b.day || Math.abs(minutes(b.time) - minutes(was.time)) > 2) out.push([i]);
		else last(out).push(i);
	}
	return out;
}
export const exchangeOf = (beats, i) => exchanges(beats).find((e) => e.includes(i)) ?? [i];

export function open(history, auto = true) {
	const s = { beats: history, scene: [], waiting: [], held: {}, missed: {}, play: null, auto, ring: false, met: history.length };
	return Object.assign(s, { scene: sceneOf(history, lastSaid(history)) });
}
/** The last thing anyone said, past any note after it. */
function lastSaid(beats) {
	let i = beats.length - 1;
	while (i > 0 && beats[i].who === "note") i--;
	return i;
}
/**
 * The same conversation as June's daemon has it now, for a scroll that only reads and makes no sound: everything in it is
 * met at once. A line of June's that was not there before is acted out in silence; one still being written goes on.
 */
export function reread(s, beats) {
	const to = moved(s, beats), at = lastSaid(beats), now = beats[at];
	const known = s.beats.some((_, i) => to(i) === at);
	// A message in several parts is said in order: a part that comes while she is on an earlier one follows it.
	const list = s.play ? s.play.list.map(to) : [];
	const on = list.length > 0 && list.every((i) => i >= 0 && of(beats[i]) === of(now));
	const band = s.play !== null && s.play.where === "band" && list.every((i) => i >= 0);
	const play = band ? Object.assign({}, s.play, { list }) : on ? Object.assign({}, s.play, { list: list.includes(at) ? list : list.concat([at]) }) : !known && now.who === "june" ? { list: [at], k: 0, where: "live", on: "playing", aloud: false } : null;
	return set(s, { beats, met: beats.length, scene: sceneOf(beats, at), waiting: [], held: {}, missed: {}, play });
}
/**
 * Radio June as BEATS has it (radio.mjs): line ID is on the live stage, `on` "playing", "paused" or "done", and
 * everything before it is met. With `anew` the line begins, though it may be the one that was on already. "" is none.
 */
export function aired(s, beats, id, on, anew) {
	const at = id === "" ? -1 : beats.findIndex((b) => b.id === id), was = s.play ? s.beats[s.play.list[s.play.k]] : null;
	const list = !anew && was && was.id === id && s.play.list[0] === at ? s.play.list : [at];
	return set(s, { beats, met: beats.length, waiting: [], held: {}, missed: {}, scene: [at < 0 ? beats.length - 1 : at], play: at < 0 ? null : { list, k: 0, where: "live", on, aloud: true } });
}
/** The newest thing June or a clanker said, acted out again live and in silence. */
export function tell(s) {
	const at = lastSaid(s.beats);
	return !s.beats[at] || s.beats[at].who === "user" || s.beats[at].text === "" ? s : set(s, { scene: sceneOf(s.beats, at), play: { list: [at], k: 0, where: "live", on: "playing", aloud: false } });
}
const of = (b) => b.id.split("#")[0];
/** Where each line of `s` stands in `beats`, -1 for gone. June's line has another name once it is written. */
export function moved(s, beats) {
	const at = {};
	beats.forEach((b, i) => { at[b.id] = i; });
	const out = s.beats.map((b) => at[b.id] ?? -1);
	const first = s.beats.findIndex((b) => b.writing);
	const from = first < 0 ? -1 : s.beats.findIndex((b) => of(b) === of(s.beats[first]));
	const to = from > 0 && out[from] < 0 && out[from - 1] >= 0 ? out[from - 1] + 1 : -1;
	if (to >= 0) for (let i = from; i < out.length && of(s.beats[i]) === of(s.beats[from]); i++) {
		const b = beats[to + i - from];
		if (b && b.who === "june" && of(b) === of(beats[to]) && !out.includes(to + i - from)) out[i] = to + i - from;
	}
	return (i) => out[i] ?? -1;
}
/**
 * The same conversation as June's daemon has it now, for a scroll with voices. What June or a clanker has finished saying
 * since is said in its turn, or waits for a reader who is `away` or `recording`; what is still being written has nothing
 * to say yet. Replies held while `recording` survive the recorded message arriving so they are spoken or shown once
 * recording ends instead of being skipped over. With `fresh` false all of it was there before anyone looked, and none of
 * it is news.
 */
export function follow(s, beats, away, fresh = true, recording = false) {
	const to = moved(s, beats), whole = (list) => list.every((i) => i >= 0);
	const kept = s.waiting.map((unit) => unit.map(to)).filter(whole);
	// Every part of a reply is unfinished while its last one is.
	const open = (list) => { const out = {}; for (const b of list) if (b.writing) out[of(b)] = true; return (b) => out[of(b)] === true; };
	const was = open(s.beats), is = open(beats), known = {};
	let end = -1, met = -1;
	s.beats.forEach((b, i) => { const n = to(i); if (n < 0) return; if (!was(b)) { known[n] = true; end = Math.max(end, n); } if (i < s.met) met = Math.max(met, n); });
	// The user's own words, from here or anywhere, close what stood open: whatever waited is above them to be read. But for a
	// clanker's report, to a reader in the present: they were said to June, and were often on their way before it came.
	let mine = -1;
	const units = [];
	for (let i = end + 1; fresh && end >= 0 && i < beats.length; i++) {
		const b = beats[i];
		if (known[i]) continue;
		if (b.who === "user") { mine = i; continue; }
		if (b.who === "note" || is(b) || b.text === "") continue;
		if (units.length > 0 && last(last(units)) === i - 1 && of(beats[i - 1]) === of(b)) last(units).push(i); else units.push([i]);
	}
	const missed = {}, held = {};
	for (const i of Object.keys(s.missed)) if (to(Number(i)) >= 0) missed[to(Number(i))] = true;
	for (const i of Object.keys(s.held ?? {})) if (to(Number(i)) >= 0) held[to(Number(i))] = true;
	if (recording) {
		for (const unit of units) for (const i of unit) held[i] = true;
		if (!away) for (const unit of kept) for (const i of unit) held[i] = true;
	}
	const isHeld = (unit) => unit.some((i) => held[i]);
	const reports = (i) => beats[i].who === "clanker";
	const over = (unit) => !fresh || (last(unit) < mine && !isHeld(unit) && (away || !reports(unit[0])));
	const waiting = kept.concat(units);
	for (const unit of waiting) if (over(unit)) for (const i of unit) missed[i] = true;
	const left = waiting.filter((unit) => !over(unit));
	const keptHeld = {};
	for (const unit of left) for (const i of unit) if (held[i]) keptHeld[i] = true;
	const list = s.play ? s.play.list.map(to) : [];
	const reporting = s.play !== null && s.play.where === "live" && whole(list) && reports(list[s.play.k]);
	const liveCut = s.play && s.play.where === "live" && (!fresh || (mine >= 0 && !s.play.held && !reporting));
	const play = s.play && whole(list) && !liveCut ? Object.assign({}, s.play, { list }, mine >= 0 && s.play.held ? { held: false } : {}) : null;
	// On Manual, in the present, her words are acted as they are written.
	if (!away && !recording && !s.auto && !(play && play.aloud) && left.length === units.filter((unit) => !over(unit)).length && !left.some(isHeld)) return Object.assign(reread(s, beats), { missed });
	let at = left.length > 0 ? left[0][0] - 1 : beats.length - 1;
	while (at > 0 && (beats[at].who === "note" || is(beats[at]))) at--;
	const next = set(s, { beats, missed, held: keptHeld, play, waiting: left, met: away && fresh && met >= 0 ? Math.max(met, mine) + 1 : beats.length, scene: play && play.where === "live" ? sceneOf(beats, last(list)) : sceneOf(beats, Math.max(0, at)) });
	if (away || recording) return Object.assign(next, { ring: !recording && s.auto && kept.length === 0 && left.length > 0 });
	return left.length > 0 && !(play && (play.aloud || !s.auto)) ? step(next, s.auto) : next;
}
/** What stands on the stage with beat `i`: whoever she answers, and her answer. */
function sceneOf(beats, i) {
	const e = exchangeOf(beats, i);
	return e[0] === i || beats[e[0]].who === "june" ? [i] : [e[0], i];
}
const set = (s, more) => Object.assign({}, s, { ring: false }, more);

/**
 * Something new was said: `unit` is June's line, or a clanker's report with June's answer. `away` says the reader is not
 * in the present or has their hands full.
 */
export function arrive(s, unit, away) {
	const at = s.beats.length;
	// She speaks up of her own accord unless this answers what the user just sent.
	const answers = unit[0].who === "june" && s.scene.length === 1 && last(s.beats) === s.beats[s.scene[0]] && last(s.beats).who === "user";
	const added = unit.map((b, i) => (i === 0 && !answers ? Object.assign({}, b, { unit: true }) : b));
	const first = s.waiting.length === 0;
	const next = set(s, { beats: s.beats.concat(added), waiting: s.waiting.concat([unit.map((_, i) => at + i)]) });
	if (away) return Object.assign(next, { ring: first && s.auto });
	// A line going by in silence gives way to one that will be heard; on Manual each has its turn.
	return s.play && (s.play.aloud || !s.auto) ? next : step(next, s.auto);
}

/** Bring the next waiting unit to the stage. `aloud` false acts it out in silence. */
export function step(s, aloud) {
	const unit = s.waiting[0];
	if (!unit) return set(s, {});
	const rest = s.waiting.slice(1), met = Math.max(s.met, rest.length > 0 ? rest[0][0] : s.beats.length);
	const held = Object.assign({}, s.held);
	let kept = false;
	for (const i of unit) if (held[i]) { kept = true; delete held[i]; }
	// If this reply waited for a recording whose user message has not echoed back yet, let it finish when that echo arrives.
	const awaits = kept && !s.beats.slice(last(unit) + 1).some((b) => b.who === "user");
	// `news` was not asked for: what may not be read aloud unasked is not.
	return set(s, { waiting: rest, held, scene: sceneOf(s.beats, last(unit)), met, play: Object.assign({ list: unit, k: 0, where: "live", on: "playing", aloud: Boolean(aloud), news: true }, awaits ? { held: true } : {}) });
}
/** Recording interrupted live playback: keep unheard lines waiting so they are said once recording ends. */
export function defer(s, includeCurrent = true) {
	const p = s.play;
	if (!p || p.where !== "live") return s;
	const rest = p.list.slice(includeCurrent ? p.k : p.k + 1);
	const held = Object.assign({}, s.held);
	for (const i of rest) held[i] = true;
	for (const unit of s.waiting) for (const i of unit) held[i] = true;
	const waiting = rest.length > 0 ? [rest].concat(s.waiting) : s.waiting;
	return set(s, { play: null, waiting, held });
}
/** The line being said has ended. */
export function ended(s, away, recording = false) {
	const p = s.play;
	if (!p || p.on !== "playing") return s;
	if (p.k + 1 < p.list.length) return set(s, { play: Object.assign({}, p, { k: p.k + 1 }) });
	if (p.where === "band") { const on = after(s, last(p.list), 1); return on < 0 ? set(s, { play: Object.assign({}, p, { on: "done" }) }) : from(s, on); }
	const quiet = set(s, { play: null });
	return (p.aloud || !s.auto) && !away && !recording && s.waiting.length > 0 ? step(quiet, s.auto) : quiet;
}
/** The reader is done with the line being said. As when it has gone by, but one that is held stays held on the next. */
export function skip(s, away, recording = false) {
	const p = s.play;
	if (!p || p.on !== "paused") return ended(s, away, recording);
	const next = ended(set(s, { play: Object.assign({}, p, { on: "playing" }) }), away, recording);
	return next.play && next.play.on === "playing" ? set(next, { play: Object.assign({}, next.play, { on: "paused" }) }) : next;
}
/** The lines a replay beginning on line `i` says before it goes on to the next exchange. Nobody says a note. */
export function linesFrom(s, i) {
	const spoken = exchangeOf(s.beats, i).filter((n) => n >= i && n < s.met && s.beats[n].who !== "note");
	return spoken.length > 0 ? spoken : [i];
}
/** The line that opens the exchange `by` away from the one line `i` is in, or -1 when there is none that has been met. */
export function after(s, i, by) {
	const met = exchanges(s.beats).filter((e) => e[0] < s.met && s.beats[e[0]].who !== "note");
	let at = met.findIndex((e) => e.includes(i));
	if (at < 0) at = met.filter((e) => e[0] <= i).length - (by > 0 ? 1 : 0);
	return met[at + by] ? met[at + by][0] : -1;
}
/** The first line of the day line `i` was said on. */
export function dayStart(s, i) { const n = s.beats.findIndex((b) => b.day === s.beats[i].day && b.who !== "note"); return n < 0 ? i : n; }
/** The replay stands at line `i` and goes on through the conversation, or holds there with `on` "paused". */
export function from(s, i, on = "playing") {
	const list = linesFrom(s, i), missed = Object.assign({}, s.missed), held = Object.assign({}, s.held);
	for (const n of list) { delete missed[n]; delete held[n]; }
	const waiting = s.waiting.filter((unit) => !unit.every((n) => list.includes(n)));
	return set(s, { missed, held, waiting, play: { list, k: 0, where: "band", on, aloud: true } });
}
/**
 * The replay moved to the exchange `by` away (-1 back, 1 on), or with "day" to the first of its day. It stays paused if it
 * was. Null once there is nothing newer: the reader has caught up, and belongs in the present.
 */
export function seek(s, by) {
	const p = s.play;
	if (!p || p.where !== "band") return s;
	const i = p.list[p.k], to = by === "day" ? dayStart(s, i) : after(s, i, by);
	if (to < 0) return by === 1 ? null : from(s, exchangeOf(s.beats, i)[0], p.on === "paused" ? "paused" : "playing");
	return from(s, to, p.on === "paused" ? "paused" : "playing");
}
export function pause(s) {
	const p = s.play;
	if (!p) return s;
	// One going by unheard has nothing to hold: the press asks to hear it.
	if (!p.aloud) return set(s, { play: Object.assign({}, p, { k: 0, on: "playing", aloud: true, news: false }) });
	return set(s, { play: Object.assign({}, p, { news: false }, p.on === "done" ? { k: 0, on: "playing" } : { on: p.on === "playing" ? "paused" : "playing" }) });
}
export const close = (s) => set(s, { play: null });

/** To the present by the button: the first thing missed is said, or acted in silence on Manual. */
export function now(s) {
	const kept = s.play && s.play.where === "live" && (s.play.aloud || s.waiting.length === 0) ? s.play : null;
	return s.waiting.length > 0 && !kept ? step(set(s, { play: null }), s.auto) : set(s, { play: kept, met: s.waiting.length > 0 ? s.met : s.beats.length });
}
/** To the present by hand: the first thing missed is there to read, and nothing sounds unless it waited for a recording. */
export const reach = (s) => (s.waiting.length > 0 && !s.play ? step(s, s.waiting[0].some((i) => s.held && s.held[i]) ? s.auto : false) : set(s, s.waiting.length > 0 ? {} : { met: s.beats.length }));
/** On to the next one now, over whatever she is saying. */
export const more = (s) => step(set(s, { play: null }), s.auto);
export const setAuto = (s, auto) => set(s, { auto, play: !auto && s.play && s.play.where === "live" ? null : s.play });

/** The user says something. What was waiting goes into the scroll above it, marked as missed, so the order is kept. */
export function send(s, beat) {
	const missed = Object.assign({}, s.missed);
	for (const unit of s.waiting) for (const i of unit) missed[i] = true;
	const was = last(s.beats);
	const later = was.day === beat.day && minutes(was.time) > minutes(beat.time) ? was.time : beat.time;
	const beats = s.beats.concat([Object.assign({}, beat, { time: later })]);
	return set(s, { beats, missed, held: {}, waiting: [], play: null, scene: [beats.length - 1], met: beats.length });
}
/** The beat being said or last said on the live stage, and whoever it answers. */
export function shown(s) {
	const p = s.play;
	const at = p ? p.list[p.k] : last(s.scene);
	const e = exchangeOf(s.beats, at);
	const lead = e[0] !== at && s.beats[e[0]].who !== "june" ? e[0] : -1;
	return { at, lead };
}

// ---- What to show ----
export const KINDS = { files: (b) => Boolean(b.files && b.files.length), crew: (b) => b.who === "clanker" };
/** Words that are not June's as rich text: exactly as they were written, so nothing in them reads as markup. */
export const lettered = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/ {2}/g, " &nbsp;").replace(/\n/g, "<br>");
/**
 * How each met beat stands in the scroll: whether it shows, the day it opens, and the exchange its time replays (null for
 * none). `off` lists beats the stage is showing instead.
 */
export function plan(s, { filter = "", off = [] } = {}) {
	const sorting = filter ? KINDS[filter] : null;
	const out = [];
	let day = "";
	for (const e of exchanges(s.beats)) for (const i of e) {
		if (i >= s.met) continue;
		const b = s.beats[i];
		const show = sorting ? Boolean(sorting(b)) : !off.includes(i);
		out.push({ show, day: show && b.day !== day ? b.day : "", plays: sorting || i === e[0] ? e : null, opens: i === e[0], missed: Boolean(s.missed[i]) });
		if (show) day = b.day;
	}
	return out;
}
/** The exchanges of the day line `i` was said on, oldest first: the line each opens on, when, by whom and with what words, and whether `i` is in it. */
export function moments(s, i) {
	const day = s.beats[i]?.day, out = [];
	for (const e of exchanges(s.beats)) {
		const b = s.beats[e[0]];
		if (b.day !== day || e[0] >= s.met || b.who === "note") continue;
		out.push({ at: e[0], time: clock(b.time), who: b.who === "user" ? "" : b.who === "june" ? "June" : b.name ?? "", text: plain(b.text).slice(0, 120), files: e.reduce((n, j) => n + (s.beats[j].files ?? []).length, 0), on: e.includes(i) });
	}
	return out;
}
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function dayName(day, today) {
	if (day === today) return "Today";
	const [y, m, d] = day.split("-").map(Number);
	return `${WEEKDAYS[new Date(y, m - 1, d, 12).getDay()]}, ${MONTHS[m - 1]} ${d}`;
}

// ---- Words as they are heard ----
/** A beat's words without their markup, in one line. A link is its label, and one still being written what there is of that. */
export function plain(text) {
	return text.replace(/\n*```[^`]*```\n*/g, " ").replace(/^[ \t]*\|.*$/gm, "").replace(/^#+ /gm, "")
		.replace(/\[\[([^\]\s][^\]\n]*)\](?:\[([^\]\n]+)\])?\]/g, (_, url, label) => label ?? url)
		.replace(/\[\[(?:[a-z][\w+-]*:|[~/.#*])[^\]\n]*(?:\]\[?([^\]\n]*)\]?)?$/i, (_, label) => label ?? "")
		.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[`*]/g, "")
		.replace(/:\s+- /g, ": ").replace(/\n- /g, ", ").replace(/([^.:!?"])\n\n/g, "$1. ").replace(/\s+/g, " ").trim();
}
function turns(s, most) {
	if (s.length <= most) return [s];
	const at = [];
	const seam = /[,;] |\s(?=(?:and|but|so|if|which|in|with|for|to)\s)/g;
	for (let m = seam.exec(s); m; m = seam.exec(s)) { const i = m.index + (m[0].length > 1 ? 1 : 0); if (i > 14 && i < s.length - 12) at.push(i); }
	if (at.length === 0) return [s];
	const cut = at.sort((a, b) => Math.abs(a - s.length / 2) - Math.abs(b - s.length / 2))[0];
	return turns(s.slice(0, cut), most).concat(turns(s.slice(cut + 1), most));
}
// How fast a silent subtitle goes by: letters a second, as films give their readers.
const READING = 17;
/** A line's words a subtitle at a time: by the sentence, a long one turned over at a comma, short ones together. */
function pieces(text, most) {
	const parts = [];
	const sentences = plain(text).split(/([.!?:]["”]?)\s+(?=\S)/);
	const whole = [];
	for (let i = 0; i < sentences.length; i += 2) whole.push(sentences[i] + (sentences[i + 1] ?? ""));
	for (const w of whole) for (const t of turns(w, most)) {
		if (t === "") continue;
		if (parts.length > 0 && (last(parts).length < 16 || t.length < 12) && last(parts).length + t.length < most) parts[parts.length - 1] += ` ${t}`;
		else parts.push(t);
	}
	return parts;
}
/**
 * A line as subtitles: a sentence at a time, a long one turned over at a comma, each from the second it starts `at` to the
 * one it ends at. With its `clip` (its length and mouth track) `starts` has when each word begins. Nothing says where a
 * word really falls, so that is guessed: a subtitle from its share of the letters, moved to the nearest rest in the voice,
 * and its words from their share of the sound within it. With no clip they pass at reading speed and `starts` is null.
 */
export function subtitles(text, clip, most = 72) {
	const parts = pieces(text, most);
	if (!clip) {
		let at = 0;
		return parts.map((words) => { const from = at; at += Math.max(1.2, 0.5 + words.length / READING); return { words, at: from, until: at, starts: null }; });
	}
	// Twelfths of a second in which something sounds, how many of them have gone by, and the rests between: a mouth shut
	// for three or more.
	const sound = [], gone = [0], rests = [];
	for (let i = 0, run = 0; i <= clip.mouth.length; i++) {
		if (clip.mouth[i] === "0") { run++; continue; }
		for (let k = i - run; k < i; k++) sound[k] = run < 3;
		if (run >= 3 && i > run && i < clip.mouth.length) rests.push({ at: i, long: run });
		if (i < clip.mouth.length) sound[i] = true;
		run = 0;
	}
	for (let i = 0; i < sound.length; i++) gone.push(gone[i] + (sound[i] ? 1 : 0));
	const frames = turnsAt(parts.map((p) => p.split(" ").reduce((n, w) => n + weigh(w), 0)), rests, gone);
	const at = frames.map((f, i) => (i === 0 ? 0 : f / 12));
	return parts.map((words, i) => { const until = Math.max(at[i], at[i + 1] ?? clip.seconds); return { words, at: at[i], until, starts: starts(words, sound, at[i], until) }; });
}
/**
 * What is being said as subtitles, from the voice as it is made (StageSpeech.qml): each of `parts` has its `text`, when it
 * starts (`from`), its mouth track so far, when each of its sentences begins (`starts`) and, once it is all made, its
 * `seconds`. The sentences are where the voice says they are. Within one, words fall as in `subtitles`, and one still in
 * the making is taken to last as long as its letters usually do.
 */
export function spoken(parts, most = 72) {
	const out = [];
	for (const p of parts) {
		const sentences = p.text.replace(/([.!?])\s+/g, "$1\n").split("\n");
		const made = p.mouth.length / 12, marked = p.starts.length <= sentences.length;
		// When each word is said: a sentence's between its own bounds.
		const times = [];
		let from = 0;
		sentences.forEach((text, i) => {
			const known = marked && i < p.starts.length;
			from = known ? p.starts[i] : from;
			const ends = marked && i + 1 < p.starts.length ? p.starts[i + 1] - 0.15 : p.seconds !== undefined && (i === sentences.length - 1 || !marked) ? p.seconds : Math.max(made, from + text.length / SAYING);
			// Without the voice's own marks, or past the last of them, the rest goes by letters.
			const until = p.seconds !== undefined && !marked ? from + (p.seconds - from) * text.length / sentences.slice(i).join(" ").length : ends;
			const sound = [];
			for (let f = 0; f < until * 12; f++) sound[f] = f < p.mouth.length ? p.mouth[f] !== "0" : true;
			for (const t of starts(text, sound, from, until)) times.push(t);
			from = until;
		});
		let n = 0;
		for (const words of pieces(p.text, most)) {
			const count = words.split(" ").length, own = times.slice(n, n + count).map((t) => p.from + t);
			n += count;
			if (out.length > 0) last(out).until = own[0] ?? p.from + from;
			out.push({ words, at: own[0] ?? p.from + from, until: p.from + from, starts: own });
		}
	}
	return out;
}
// How fast a voice usually goes, in letters a second.
const SAYING = 15;
/** How long a word takes to say, as letters: a number is far longer than it is written. */
const weigh = (w) => w.replace(/[^0-9]/g, "").length * 2.5 + w.length + 1.5;
/**
 * The frame each subtitle begins at. All the breaks are laid at once, so one wrong rest does not push the others: every
 * subtitle gets about its share of the sound (`weights`), and a break goes to a rest, the longer the better, where one is near.
 */
function turnsAt(weights, rests, gone) {
	const total = gone[gone.length - 1], all = weights.reduce((n, w) => n + w, 0);
	let row = [{ f: 0, v: 0, cost: 0, was: null }], n = 0;
	const span = (from, to, i) => Math.abs(to - from - (total * weights[i]) / all) / 12;
	for (let i = 1; i < weights.length; i++) {
		n += weights[i - 1];
		const due = (total * n) / all, near = rests.filter((r) => Math.abs(gone[r.at] - due) < 24 + due * 0.12).map((r) => ({ f: r.at, v: gone[r.at], cost: -Math.min(r.long, 8) * 0.09 }));
		// With no rest where one is due, the break falls where the letters put it.
		near.push({ f: Math.max(1, gone.findIndex((g) => g >= due)), v: due, cost: 0.3 });
		const before = row;
		row = near.map((c) => {
			let best = null;
			for (const b of before) if (c.f > b.f + 3) { const cost = b.cost + c.cost + span(b.v, c.v, i - 1); if (!best || cost < best.cost) best = { f: c.f, v: c.v, cost, was: b }; }
			return best ?? { f: before[0].f + 4, v: c.v, cost: 1e3, was: before[0] };
		});
	}
	let end = row[0];
	for (const c of row) if (c.cost + span(c.v, total, weights.length - 1) < end.cost + span(end.v, total, weights.length - 1)) end = c;
	const out = [];
	for (let c = end; c; c = c.was) out.unshift(c.f);
	return out;
}
function starts(words, sound, from, until) {
	const list = words.split(" "), all = list.reduce((n, w) => n + weigh(w), 0);
	const heard = [];
	for (let f = Math.floor(from * 12); f < Math.ceil(until * 12); f++) if (sound[f]) heard.push(Math.max(from, f / 12));
	let n = 0;
	return list.map((w) => { const share = n / all; n += weigh(w); return heard.length > 0 ? heard[Math.floor(share * heard.length)] : from + (until - from) * share; });
}
/**
 * The subtitle up at `seconds`: which one, and how many of its words have begun (-1 when nothing says). It never goes back
 * from where it `was`, though what is known of a voice in the making may move.
 */
export function subtitleAt(list, seconds, was = { at: -1, lit: -1 }) {
	let at = list.length > 0 ? 0 : -1;
	list.forEach((c, i) => { if (c.at <= seconds + 0.05) at = i; });
	const s = at < 0 ? null : list[at].starts;
	const lit = s ? s.filter((t) => t <= seconds + 0.05).length : -1;
	return was.at < list.length && (was.at > at || (was.at === at && was.lit >= lit)) ? was : { at, lit };
}

/** How long June stays in the present with what she said and showed before she idles, in minutes (Jon, 2026-12-28). */
export const PRESENTS = 5;
/** When she is done with line B, as the clock counts. */
export const until = (b) => saidAt(b) + (PRESENTS + 1) * 60_000;
/** The moment a line was said, to the minute, in ms: a replay has the light of then. */
export function saidAt(b) {
	const [h, m] = b.time.split(":").map(Number), [y, mo, d] = b.day.split("-").map(Number);
	return new Date(y, mo - 1, d, h, m).getTime();
}
export const fresh = (b, now) => Boolean(b) && now < until(b);
/** The files June has shown in the exchange line AT belongs to, up to that line. */
export function brought(s, at) {
	const files = [];
	for (let i = exchangeOf(s.beats, at)[0]; i <= at; i++) if (s.beats[i].who === "june") files.push(...(s.beats[i].files ?? []));
	return files;
}
/** The clock while the tape runs from line A to line B, SHARE of the way there; B's own time when they are of other days. */
export function between(a, b, share) {
	if (!a || a.day !== b.day) return b.time;
	const at = Math.round(minutes(a.time) + (minutes(b.time) - minutes(a.time)) * share);
	return `${Math.floor(at / 60)}:${String(at % 60).padStart(2, "0")}`;
}
