// Workshop Radio on the device that shows or plays it (src/radio.ts makes it): which line is heard now, what comes next,
// and when it holds. One state for the programme, whoever draws it, so it can go from being heard to being watched and back
// without a line begun again. Plain JavaScript for QML, Node and the phone.
//
// A state is a plain object, never changed in place. Each step returns the next one, with what has to be done in `todo`:
//   { say, lines }   have line `say` heard, with those likely to follow it made ready
//   { stop }         be silent
//   { sting }        play that sting (BUMPS), or "" to break one off
//   { pause } { resume }   hold the sound where it is, and go on
//   { send }         a request for the daemon
//   { wake }         call `tick` this many ms from now, and in place of an earlier one; without it that one stands
//
// `phase` is what the line in hand does: "" with none, "saying", "held" to be said from its beginning once nothing holds it,
// "paused" within its sound, or "over".

/** A breath between two lines of one story, ms. */
const BREATH = 260;
/** After June or the user has spoken, before the line that was cut off is taken up again. */
const SETTLE = 1200;
/** Lines asked for with the one being said, so each is made while another is heard. */
const READY = 11;
const FAILS = 3;
/** So soon after a story begins, "tell me more" may still mean the one before it, ms: the time a hand takes to an earbud, and on a screen that names the new one. */
const GRACE = 4500, SEEN = 2000;
/** One asked for this long ago is not asked for again once the connection is back, ms. */
const ASKED = 60_000;

/**
 * The stings a story is announced with (src/radio-desk.ts bumpOf), by name: how long the picture has the stage before the
 * voice begins, ms, which the tail of the sound may outlast, and the colours it is in.
 */
export const BUMPS = {
	open: { ms: 4300, tone: "sun" }, ident: { ms: 2350, tone: "sun" }, breaking: { ms: 1350, tone: "alarm" }, justin: { ms: 1100, tone: "leaf" }, bench: { ms: 950, tone: "sky" }, recap: { ms: 950, tone: "plum" },
	coming: { ms: 1300, tone: "sky" }, mail: { ms: 950, tone: "coral" }, weather: { ms: 1300, tone: "sun" }, traffic: { ms: 1050, tone: "leaf" }, gauge: { ms: 1100, tone: "alarm" }, zoo: { ms: 1450, tone: "coral" }, close: { ms: 2100, tone: "plum" },
};
/** The programme's colours: a ground, its shade, and what stands out on both. The same by day and by night, as a broadcast is. */
export const TONES = {
	sun: { ground: "#ffc93c", deep: "#ef8a1f", pop: "#e5352b" }, alarm: { ground: "#e5352b", deep: "#8f1220", pop: "#ffe27a" }, leaf: { ground: "#5dbb63", deep: "#1f6b4a", pop: "#ffe27a" },
	sky: { ground: "#53b1e6", deep: "#1d4f91", pop: "#ffc93c" }, plum: { ground: "#9a7be0", deep: "#47307f", pop: "#ffc93c" }, coral: { ground: "#ff7f5e", deep: "#b92f45", pop: "#ffe27a" },
};
export const toneOf = (radio) => TONES[(BUMPS[(radio && radio.part) || ""] || BUMPS.recap).tone];
// A word that bursts onto the picture as a line ends, for what deserves one.
const POPS = { bit: ["Ba-dum tss!", "Ha!", "Boom boom!"], finish: ["Ta-da!", "Nailed it!", "Boom!"], tick: ["Tick!", "One more!"], start: ["Ding ding!", "And they're off!"], quota: ["Uh-oh!", "Yikes!"], soon: ["Tick tock!"], late: ["Whoops!"] };
/** The burst LINE ends on, "" for none: { word } by its story, so it is the same when said again. Only June's last line of a story that has one. */
export function popOf(line) {
	const radio = line && line.radio;
	if (!radio || line.kind !== "assistant" || radio.rest === undefined || radio.kind === "more") return "";
	const from = radio.look === "bit" ? "bit" : radio.look ? { "life:quota": "quota", "life:soon": "soon", "life:late": "late" }[radio.look.split(":").slice(0, 2).join(":")] : radio.kind;
	const words = POPS[from];
	return words ? words[radio.story % words.length] : "";
}
/** From the last word of a story to the sting of the next. */
const TURN = 420;
export const isRadio = (id) => /^r\d+$/.test(String(id || ""));
export const start = () => ({ on: false, mine: false, wanted: false, device: "", paused: false, why: "", heard: [], next: [], line: null, phase: "", mute: false, rests: false, back: null, again: [], passed: {}, holds: {}, until: 0, fails: 0, asked: null, bumper: null, headlines: [], pop: null, ring: 0, todo: [] });
const step = (s, more) => Object.assign({}, s, { todo: [] }, more);
const add = (s, ...todo) => Object.assign({}, s, { todo: s.todo.concat(todo) });
/** How long a sting may ring on past its bumper. */
const TAIL = 1300;
const strike = (s, sting, now) => add(Object.assign({}, s, { ring: now + (BUMPS[sting] ? BUMPS[sting].ms : 0) + TAIL }), { sting });
const say = (s, line, more) => {
	const lines = [line].concat(s.again, s.again.length === 0 && s.back ? [s.back] : [], s.next).slice(0, READY + 1).map((i) => i.id);
	return add(Object.assign({}, s, { line, phase: "saying", mute: false }, more), { say: line.id, lines });
};
/** An announcement is over, as when what it was for does not come now, and so is any music that still sounds. */
const hush = (s, now) => (s.bumper || now < s.ring ? add(Object.assign({}, s, { bumper: null, ring: 0 }, s.bumper ? { until: 0 } : {}), { sting: "" }) : s);
const sounding = (s) => s.phase === "saying" || s.phase === "paused";
export const holding = (s) => Object.keys(s.holds).some((k) => s.holds[k]);
/** Whether an older line is being said again. */
export const replaying = (s) => s.line !== null && s.line !== undefined && s.phase !== "" && (s.again.length > 0 || s.back !== null || s.line.replayed === true);

/** LINE begins. Where its story is announced, that comes first and the voice waits for it, as after a hold. */
function begin(s, line, cut, now) {
	const heard = s.heard.filter((i) => i.id !== line.radio.again).concat([Object.assign({}, line, { at: now })]);
	const next = s.next.slice(s.next.findIndex((i) => i.id === line.id) + 1);
	// The programme has gone on past what was asked for.
	const told = s.asked && line.radio.of === s.asked.story && !line.radio.ack;
	const asked = s.asked && !told && (line.radio.story === s.asked.story || ["more", "question", "bridge"].indexOf(line.radio.kind) >= 0) ? (line.radio.ack ? Object.assign({}, s.asked, { at: now }) : s.asked) : null;
	// What is said again here is not the programme's own line, which it broke into only if that still had to be said.
	const broke = cut && (s.back !== null || !s.line || s.line.replayed !== true || s.line.live === true);
	const begun = add(Object.assign({}, s, { heard, next, asked, again: [], back: null, bumper: null }), { send: Object.assign({ action: "at", item: line.id }, broke ? { cut: true } : {}) });
	const bump = line.radio.bump, look = bump ? BUMPS[bump.sting] : undefined;
	if (!look) return say(begun, line);
	return add(strike(Object.assign(begun, { line, phase: "held", mute: false, rests: false, bumper: { story: line.radio.story, name: bump.name, sting: bump.sting, tone: look.tone, ms: look.ms, at: now }, until: now + look.ms }), bump.sting, now), { wake: look.ms });
}
/** What follows from how things stand. */
function run(s, now) {
	if (!s.on || !s.mine) {
		const quiet = hush(sounding(s) ? add(s, { stop: true }) : s, now);
		return Object.assign({}, quiet, { phase: "", again: [], back: null, line: s.on ? (s.heard.length > 0 ? s.heard[s.heard.length - 1] : null) : null });
	}
	if (holding(s)) return s.phase === "saying" || s.phase === "paused" ? hush(add(Object.assign({}, s, { phase: "held" }), { stop: true }), now) : hush(s, now);
	if (s.paused) return s.phase === "saying" ? hush(add(Object.assign({}, s, { phase: "paused" }), { pause: true }), now) : hush(s, now);
	const first = s.next[0], breaks = first !== undefined && first.radio.cut === true;
	if (s.phase === "paused") return add(Object.assign({}, s, { phase: "saying" }), { resume: true });
	if (s.phase === "saying") return breaks ? begin(hush(add(s, { stop: true }), now), first, true, now) : s;
	if (now < s.until && !(breaks && (s.phase !== "held" || s.bumper !== null))) return add(s, { wake: s.until - now });
	if (s.phase === "held") return breaks ? begin(hush(s, now), first, true, now) : say(Object.assign({}, s, { bumper: null }), s.line);
	if (s.again.length > 0) return say(Object.assign({}, s, { again: s.again.slice(1) }), Object.assign({}, s.again[0], { replayed: true }));
	if (s.back) return say(Object.assign({}, s, { back: null }), s.back);
	return first ? begin(breaks ? hush(s, now) : s, first, breaks && s.phase === "", now) : s;
}

/** What may go on in NEXT until June has heard what was ASKED: the rest of the story LINE is in, or nothing when the one before was meant. */
const untold = (next, asked, line) => next.filter((i) => line && i.radio.story === line.radio.story && i.radio.story === asked.story);
/** What the daemon says. */
export function take(s, reply, now) {
	const gone = {}, have = {};
	for (const id of reply.gone || []) gone[id] = true;
	const old = (reply.reset ? [] : s.heard).filter((i) => !gone[i.id]);
	for (const i of old) have[i.id] = true;
	let heard = old.concat(reply.items.filter((i) => !have[i.id])).slice(-300);
	// A reply may have crossed the last line that began here on its way.
	const mine = reply.on && reply.mine;
	if (mine && s.mine && s.line && s.line.radio && !gone[s.line.id] && !heard.some((i) => i.id === s.line.id)) { const was = s.heard.find((i) => i.id === s.line.id); if (was) heard = heard.concat([was]); }
	const done = {};
	for (const i of heard) done[i.id] = true;
	let next = (reply.next || []).filter((i) => !done[i.id] && !s.passed[i.radio.story]);
	let asked = mine && s.mine ? s.asked : null;
	const about = asked ? next.filter((i) => i.radio.of === asked.story) : [];
	if (about.length > 0) asked = Object.assign({}, asked, { got: true });
	// Nothing came of it there, as when that was on its way already.
	else if (asked && !asked.got && reply.more === asked.id) asked = null;
	// A reply from before it was heard of there: what it names next is not what comes.
	else if (asked && !asked.got) next = untold(next, asked, s.line);
	const passed = {};
	for (const i of reply.next || []) if (s.passed[i.radio.story]) passed[i.radio.story] = true;
	const lost = s.mine && !mine;
	return run(step(s, { on: reply.on, mine, wanted: mine || (s.wanted && !lost && !reply.requestId), device: reply.device || "", paused: mine && s.mine ? s.paused : reply.paused, heard, next, passed, asked, headlines: reply.on ? reply.headlines || s.headlines : [], dry: reply.on && reply.dry === true, why: !reply.on || lost ? "" : s.why }), now);
}
export const tick = (s, now) => run(step(s), now);

/** Hear it here, from where it is. */
export const tune = (s) => step(s, { wanted: true, paused: false, why: "", holds: Object.assign({}, s.holds, { link: false }), todo: [{ send: { action: "on" } }] });
export const off = (s, now) => run(step(s, { on: false, mine: false, wanted: false, paused: false, why: "", next: [], asked: null, todo: [{ send: { action: "off" } }] }), now);
/** Whether what was asked for as the connection went is still wanted. */
const again = (s, now) => s.asked !== null && now - s.asked.at < ASKED;
/**
 * The connection is back. One that was heard here goes on if it is still this device's (`back`): meanwhile it may have been
 * moved to another or turned off, which only the daemon knows. One asked for and not yet got is asked for again.
 */
export const linked = (s, now) => step(s, { holds: Object.assign({}, s.holds, { link: false }), until: 0, asked: again(s, now) ? Object.assign({}, s.asked, { got: false }) : null, todo: !s.wanted ? [{ send: { action: "get" } }] : !s.mine ? [{ send: { action: "on" } }]
	: [{ send: Object.assign({ action: "on", back: true }, s.line && s.phase !== "" ? { item: s.line.id } : {}) }, { send: { action: s.paused ? "pause" : "resume" } }].concat(again(s, now) ? [{ send: { action: "more", item: s.asked.id } }] : []) });

/** Whether what comes next has a sting of its own to fill the rest with. */
const announced = (s) => s.next.length > 0 && s.next[0].radio.bump !== undefined && BUMPS[s.next[0].radio.bump.sting] !== undefined && s.line.radio.after === undefined;
/** The line in hand was heard to its end. */
export function ended(s, now) {
	if (s.phase !== "saying" && s.phase !== "paused") return step(s);
	const rest = s.line.replayed ? (s.again.length > 0 ? undefined : 600) : s.line.radio.rest;
	const over = step(s, { phase: "over", mute: false, pop: s.line.replayed || popOf(s.line) === "" ? null : { word: popOf(s.line), id: s.line.id }, rests: rest !== undefined && rest > 700, fails: s.mute ? s.fails : 0, until: now + (rest === undefined ? BREATH : announced(s) ? Math.min(rest, TURN) : rest) });
	return run(s.line.radio.after && !s.line.replayed && !s.mute ? strike(over, s.line.radio.after, now) : over, now);
}
/** The user has read the line in hand and wants what follows it. */
export function pass(s, now) {
	if (!sounding(s)) return step(s);
	const next = ended(s, now);
	return Object.assign(next, { todo: [{ stop: true }].concat(next.todo) });
}
/** Nobody here can say the line: it stands to be read for MS, and a voice that keeps failing pauses the programme. */
export function unsaid(s, ms) {
	if (s.phase !== "saying") return step(s);
	if (s.fails + 1 >= FAILS) return step(s, { phase: "held", fails: 0, paused: true, why: "voice", todo: [{ send: { action: "pause" } }] });
	return step(s, { fails: s.fails + 1, mute: true, todo: [{ read: ms }] });
}
/** Something else took the sound. With WHY it stays paused until the user says so; else it is said again once nothing holds it. */
export function dropped(s, why, now) {
	if (!sounding(s)) return step(s);
	const held = step(s, { phase: "held", until: now + SETTLE });
	return why && !s.paused ? Object.assign(held, { paused: true, why, todo: [{ send: { action: "pause" } }] }) : run(held, now);
}
/** WHY keeps the programme from being heard for now ("june" speaks, no "link", a voice being tried is a "sample"), or no longer does. */
export function hold(s, why, on, now) {
	if (Boolean(s.holds[why]) === on) return step(s);
	const next = step(s, { holds: Object.assign({}, s.holds, { [why]: on }) });
	return run(on ? next : Object.assign(next, { until: Math.max(s.until, now + SETTLE) }), now);
}

// ---- What the listener does ----
export function pause(s, on, now, why) {
	if (!s.on || !s.mine || s.paused === on) return step(s);
	return run(step(s, { paused: on, why: on ? why || "" : "", until: on ? s.until : 0, todo: [{ send: { action: on ? "pause" : "resume" } }] }), now);
}
/** The user turns to June: it waits until they ask for it again, and one that has not come on yet is given up. */
export const give = (s, now) => (s.wanted && !s.mine ? off(s, now) : pause(s, true, now, "talk"));
export const press = (s, now) => pause(s, !s.paused, now);
const silent = (s) => (sounding(s) ? add(s, { stop: true }) : s);
/** On to the next story; from one said again, back to the programme. */
export function skip(s, now) {
	if (!s.on || !s.mine) return step(s);
	const quiet = Object.assign(hush(silent(step(s)), now), { until: 0, paused: false, why: "", mute: false });
	const woken = s.paused ? add(quiet, { send: { action: "resume" } }) : quiet;
	if (replaying(s)) return run(Object.assign(woken, { again: [], phase: "over" }), now);
	const from = s.line && s.phase !== "" ? s.line.radio.story : s.next.length > 0 ? s.next[0].radio.story : 0;
	const passed = Object.assign({}, s.passed, { [from]: true });
	const asked = s.asked && s.line && s.line.radio.of === s.asked.story ? null : s.asked;
	return run(add(Object.assign(woken, { passed, asked, phase: "over", next: s.next.filter((i) => i.radio.story !== from) }), { send: { action: "skip" } }), now);
}
/** More was asked for, and June has not begun on it: she may be just saying that she will. */
export const coming = (s) => s.asked !== null || s.phase !== "" && s.line !== null && s.line.radio.ack === true || s.next.some((i) => i.radio.kind === "more" && i.radio.ack === true && i.radio.again === undefined);
/** The line whose story the listener means by "tell me more", null for none. SEEN: asked on a screen. */
export function meant(s, now, seen) {
	const line = s.line || s.heard[s.heard.length - 1];
	if (!s.on || !s.mine || !line) return null;
	if (replaying(s) || line.radio.kind === "more") return line;
	const told = (i) => i.radio.kind !== "bridge" && i.radio.kind !== "signoff";
	// Where it began, or was taken up again after a question.
	let from = s.heard.findIndex((i) => i.id === line.id);
	while (from > 0 && s.heard[from - 1].radio.story === line.radio.story) from--;
	// Of having told everything there is no more to tell, nor of being on the way back to a story.
	if (from < 0 || told(line) && !(now - s.heard[from].at < (seen ? SEEN : GRACE))) return line;
	const before = s.heard.slice(0, from).filter(told);
	return before.length > 0 ? before[before.length - 1] : line;
}
/**
 * More of the story just heard, and then on. June says that she will before anything else begins, and what is left of the
 * story under way is said first, unless it was the one before that was meant.
 */
export function more(s, now, seen) {
	const line = coming(s) ? null : meant(s, now, seen);
	if (!line) return step(s);
	const asked = { id: line.id, story: line.radio.story, at: now, got: false };
	const woken = Object.assign(hush(step(s), now), { next: untold(s.next, asked, s.line), asked, until: 0, paused: false, why: "" });
	return run(add(s.paused ? add(woken, { send: { action: "resume" } }) : woken, { send: { action: "more", item: line.id } }), now);
}
/** Line ID again, and the rest of its story after it; then on from where it was. */
export function replay(s, id, now) {
	const at = s.heard.findIndex((i) => i.id === id);
	if (!s.on || !s.mine || at < 0) return step(s);
	const story = s.heard[at].radio.story;
	const live = replaying(s) ? s.back : s.phase === "saying" || s.phase === "paused" || s.phase === "held" ? s.line : null;
	const again = s.heard.slice(at).filter((i) => i.radio.story === story && !(live && i.id === live.id && i.id !== id)).map((i) => (live && i.id === live.id ? Object.assign({}, i, { live: true }) : i));
	const quiet = Object.assign(silent(hush(step(s), now)), { again, back: live && live.id !== id ? live : null, phase: "over", until: 0, paused: false, why: "", mute: false });
	return run(s.paused ? add(quiet, { send: { action: "resume" } }) : quiet, now);
}
/** This story from its beginning, or at its beginning the one before it. */
export function back(s, now) {
	const line = s.line || s.heard[s.heard.length - 1];
	if (!line) return step(s);
	const at = s.heard.findIndex((i) => i.id === line.id), story = line.radio.story;
	let to = s.heard.findIndex((i) => i.radio.story === story);
	if (to >= at || at < 0) {
		const before = s.heard.slice(0, Math.max(0, to)).filter((i) => i.radio.kind !== "bridge");
		if (before.length === 0) return at < 0 ? step(s) : replay(s, line.id, now);
		const was = before[before.length - 1].radio.story;
		to = s.heard.findIndex((i) => i.radio.story === was);
	}
	return replay(s, s.heard[to].id, now);
}

// ---- What is shown ----
/** The programme in a few words: { state, title, who }. STATE is "off", "elsewhere", "live", "again", "paused", "held", "wait" or, once there is no more to tell for now, "quiet". */
export function about(s) {
	const line = s.line || s.heard[s.heard.length - 1], radio = line ? line.radio : null;
	const state = !s.on ? "off" : !s.mine ? "elsewhere" : s.paused ? "paused" : holding(s) ? "held" : replaying(s) ? "again" : s.phase === "over" && s.next.length === 0 || !line ? (radio && (s.dry || radio.kind === "signoff") && !coming(s) ? "quiet" : "wait") : "live";
	return { state, title: s.on && radio ? titleOf(radio) : "", who: s.on && radio ? radio.who || "" : "", why: s.why, device: s.device, asked: coming(s) };
}
const KINDS = { opening: "What is on today", aside: "A look around", signoff: "All caught up", bridge: "" };
export const titleOf = (radio) => radio.title || KINDS[radio.kind === "more" ? radio.look ? "aside" : "opening" : radio.kind] || "Workshop Radio";
const STATES = { WORK: "at work", ASK: "has a question", LOOK: "ready to look at", DONE: "done", AUTO: "queued" };
/**
 * The strip under whoever speaks, null for none: what this is about, whose work it is, and how far along. FACTS go beside
 * it, for what nobody drew a picture of.
 */
export function third(line) {
	const radio = line && line.radio;
	if (!radio || radio.kind === "signoff") return null;
	const steps = radio.steps ? { done: radio.done || 0, all: radio.steps } : null;
	return {
		story: radio.story, task: radio.task || "", title: titleOf(radio), who: radio.who || "", state: radio.kind === "question" ? "has a question" : STATES[radio.state] || "", steps,
		urgent: radio.kind === "question", show: radio.show || null, tone: toneOf(radio), facts: radio.kind === "aside" || radio.kind === "opening" ? radio.facts || [] : [],
	};
}
/**
 * The job card that has the stage to itself for part of LINE, so what it is about is seen as well as heard, null for none:
 * the first line of June's in its story with room for one, HEARD being the lines so far. As a file with slides.mjs slides.
 */
export function cutaway(line, heard) {
	const about = third(line);
	if (!about || line.kind !== "assistant" || about.title === "" || line.radio.kind === "bridge" || !(line.radio.task || about.show !== null || line.radio.kind === "aside" && about.facts.length > 0) || line.radio.look === "bit") return null;
	// What is drawn is taken in faster than what has to be read.
	const words = line.text.trim().split(/\s+/).length, least = about.show !== null ? 9 : 13;
	if (words < least) return null;
	for (const i of heard) { if (i.id === line.id) break; if (i.radio.story === line.radio.story && i.kind === "assistant" && i.text.trim().split(/\s+/).length >= least) return null; }
	const slide = (word, file) => ({ word, file, how: "", box: null });
	// A photo of the listener's own is worth a longer look, and is nobody's card.
	if (about.show !== null && about.show.look === "photo") return { file: { preview: "picture", name: about.show.what, media: `immich/${about.show.photo}.jpg` }, slides: [slide(2, 0), ...(words > 44 ? [slide(42, -1)] : [])] };
	// June begins it, and is back for how it ends.
	return { file: { preview: "picture", name: about.title, ticket: Object.assign({ harness: line.radio.harness || "", org: line.radio.state || "" }, about) }, slides: [slide(words < 13 ? 2 : 4, 0), slide(Math.min(words - (words < 13 ? 2 : 4), 26), -1)] };
}
/** How the line in hand stands, for whoever draws it: "playing", "paused", or "done" while the programme rests. */
export function stands(s) {
	if (!s.mine) return s.paused ? "paused" : "playing";
	if (s.phase === "saying") return "playing";
	if (s.phase === "paused" || s.phase === "held") return "paused";
	// June has said that she will tell more, and is about to.
	if (s.phase === "over" && s.asked && !s.paused) return "playing";
	// Between two lines of one story the words stay up.
	return s.phase === "over" && !s.rests && s.next.length > 0 && !s.paused ? "playing" : "done";
}
/** Why it is not heard, in words for the user; "" when it is, or they paused it themselves. */
export function reason(s) {
	if (s.wanted && !s.mine) return "Tuning in";
	if (s.on && !s.mine) return `On ${s.device || "another device"}`;
	if (s.on && s.mine && s.paused) return { voice: "The voice here stopped working", output: "The sound went somewhere else", talk: "Paused while you talk", focus: "Another app has the sound" }[s.why] || "";
	if (s.on && s.mine && s.holds.link) return "Waiting for June's connection";
	if (s.on && s.mine && s.holds.voice) return "Waiting for the voice here";
	// June's own words take the sound from it as another app's would.
	if (s.on && s.mine && s.holds.june) return "June has the floor";
	if (s.on && s.mine && s.holds.sample) return "A voice is being tried";
	return s.on && s.mine && s.holds.focus ? "Another app has the sound" : "";
}
