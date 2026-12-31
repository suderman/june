// The living comic on the phone (LivingComic.kt): the desktop's own rules for its scroll and stage (stage-history.mjs,
// stage-talk.mjs, stage.mjs), kept in the engine between calls. Each read hands back only what changed, since a day holds
// hundreds of lines and a reply being written changes many times a second.
import { excerpt } from "../../desktop/Code.mjs";
import * as acts from "../../desktop/clanker-acts.mjs";
import * as habits from "../../desktop/clanker-life.mjs";
import * as clankers from "../../desktop/clankers.mjs";
import * as compose from "../../desktop/compose.mjs";
import * as flags from "../../desktop/flags.mjs";
import * as floor from "../../desktop/floor.mjs";
import * as history from "../../desktop/stage-history.mjs";
import * as light from "../../desktop/light.mjs";
import * as marks from "../../desktop/marks.mjs";
import * as moves from "../../desktop/moves.mjs";
import * as scenery from "../../desktop/scenery.mjs";
import * as stage from "../../desktop/stage.mjs";
import * as direct from "../../desktop/direct.mjs";
import * as talk from "../../desktop/stage-talk.mjs";
import * as show from "../../desktop/slides.mjs";
import * as sounds from "../../desktop/sounds.mjs";
import * as rules from "../../desktop/radio.mjs";
import * as rooms from "../../desktop/rooms.mjs";

const CELS = "daemon:cels/";

/** `art()` gives the avatar sets as june.mjs merged them: { poses, rooms, companions }. */
export function living(art) {
	let cels = {}, cast = {}, castOf = null;
	// The sheet and the app can both have the conversation up, so each screen has its own: T its place in the talk (stage-talk.mjs)
	// on DAY, SENT each line as it last had it, ABOUT how it last asked, MOST the letters its subtitles have room for, and TURN,
	// which counts the times a line has begun.
	const screens = {};
	let opened = 0;

	function poses() {
		const all = art().poses;
		if (castOf === all) return cast;
		castOf = all;
		cast = history.stagePoses(all, cels, CELS);
		// She listens in one pose; art without it lends its nearest.
		if (!cast[stage.LISTENING]) { const p = compose.choosePose(all, { expression: "idle" }); if (p) cast[stage.LISTENING] = cast[p.id]; }
		return cast;
	}
	function poseOf(item) {
		if (item.pose && poses()[item.pose]) return item.pose;
		if (!item.expression) return stage.LISTENING;
		return compose.choosePose(art().poses, { expression: item.expression }, "", item.id)?.id ?? stage.LISTENING;
	}
	/** What ClankerLight.kt draws live on a clanker's drawing, or null where the art does not measure it. */
	const lit = (d) => (d && (d.glass || d.disc) ? { mood: d.mood, state: d.state, light: d.light, glass: d.glass, disc: d.disc } : null);
	/** A clanker in pieces for ClankerPuppet.kt `Kit`, or null where the art has none: they are painted to its idle drawing. */
	function kit(harness) {
		const p = clankers.clankerPuppet(art().companions, harness);
		return p && { pieces: p.pieces, body: p.body, left: p.facing === "left", lit: { mood: "idle", state: "idle", light: p.light, glass: p.glass, disc: p.disc } };
	}
	/** What a clanker does all through an errand of SECONDS, from its ACTS and the states it SHOWS: what begins when, one after another. */
	function plays(a, seconds, roll) {
		const out = [], done = [], at = (list, t) => list.reduce((was, one) => (one[0] <= t + 0.01 ? one[1] : was), "");
		for (let t = 0, dice = roll; t < seconds - 0.2;) {
			const state = at(a.shows, t) || "idle", named = at(a.acts ?? [], t), next = Math.min(seconds, ...(a.acts ?? []).concat(a.shows).map((one) => one[0]).filter((s) => s > t + 0.01));
			dice = (dice * 9301 + 0.49297) % 1;
			const name = named || acts.nextAct(state, false, done, dice), p = acts.perform(state, name, named ? 0 : 0.1 + 0.4 * dice);
			done.push(name);
			// Only as much of it as is seen; an act it was given goes on whatever it shows meanwhile.
			const goes = named ? Math.min(seconds, ...a.acts.map((one) => one[0]).filter((s) => s > t + 0.01)) - t : Math.min(next - t, p.seconds), most = Math.ceil(goes * acts.RATE) + 12;
			out.push([t, Object.assign(p, { joints: p.joints.map((j) => (Array.isArray(j) ? j.slice(0, most) : j)) })]);
			t += Math.min(goes, p.seconds);
		}
		return out;
	}
	/** A clanker's drawing and colours, for the scroll or the stage. */
	function crew(b, about) {
		const drawn = clankers.clankerArt(art().companions, b.harness, clankers.clankerState(b.signal));
		return { name: b.name ?? "", harness: b.harness, url: drawn ? drawn.url : "", size: drawn ? drawn.size : [1, 1], body: drawn ? drawn.body : [0, 0, 1, 1], turned: Boolean(drawn && drawn.facing === "left"), sound: drawn ? drawn.sound ?? "" : "", subtitle: clankers.clankerLook(b.harness, true).ink, eye: clankers.clankerColours(b.harness).eye, eyeAt: drawn && drawn.eye ? drawn.eye : null, lit: lit(drawn), called: drawn ? clankers.clankerName(drawn) : null, mood: drawn ? drawn.mood : "idle", look: clankers.clankerLook(b.harness, about.dark === true) };
	}
	function filesOf(b, files) {
		let n = 0;
		return files.map((f) => f.ticket ? { name: f.name, preview: "ticket", path: "", ticket: Object.assign({}, f.ticket, { crew: f.crew ?? null }) } : ({ name: f.name, size: f.size ?? "", preview: f.preview, expired: f.expired === true, path: f.media ? `media/${f.media}` : f.from ? `${f.id}/file/${f.n}` : f.n === undefined ? `${b.id}/${n++}` : `${b.id}/file/${f.n}` }));
	}
	function row(b, how, about) {
		const out = { id: b.id, plays: b.who !== "note", opens: how.opens, missed: how.missed, who: b.who, text: b.artifact ? "" : b.text, date: b.day, time: talk.clock(b.time), at: (b.day === about.today ? "" : talk.dayName(b.day, about.today).slice(0, 3) + " ") + talk.clock(b.time), day: how.day ? talk.dayName(how.day, about.today) : "", writing: b.writing === true, failed: b.failed === true };
		if (b.artifact) out.artifact = Object.assign({}, b.artifact, { excerpt: excerpt(b.artifact) });
		if (b.who === "clanker") { out.crew = crew(b, about); out.report = b.report; }
		// What marking it keeps, and what an answer of the user's answers.
		if (flags.canFlag(b)) out.flag = flags.flagOf(b);
		if (b.re) out.re = b.re.map((f) => Object.assign({ time: talk.clock(f.at.slice(11)) }, f));
		if (b.still) out.still = poses()[stage.poseOf(b)] ?? null;
		// A picture of the user's is named by its place in the message, every other file by the message and its number.
		if ((b.files ?? []).length > 0) out.files = filesOf(b, b.files);
		return out;
	}
	/** Take up the talk as NEXT has it. AT finds a line of the last one in it, where the lines themselves are others. OVER: from its beginning, though it is the line being said. */
	function take(my, next, at = (i) => i, over = false) {
		const p = next.play, q = my.t === null ? null : my.t.play;
		const same = p !== null && q !== null && at(q.list[q.k]) === p.list[p.k] && q.where === p.where && q.aloud === p.aloud && q.on !== "done";
		if (p !== null && (!same || over)) my.turn++;
		my.t = next;
	}
	/** What was heard of Radio June, as lines for the stage and the list; she is there before its first story is. */
	function aired(items, about) {
		const of = {};
		for (const item of items) of[item.id] = item.radio;
		let story = 0;
		const out = history.beatsOf([{ date: "", items }], about).map((b) => {
			const radio = of[b.id] ?? null, opens = radio !== null && radio.story !== story;
			if (radio) story = radio.story;
			return Object.assign(b, { radio, kind: b.who === "june" ? "assistant" : "worker", still: false }, opens ? { unit: true } : {}, radio && radio.who && b.who === "clanker" ? { name: radio.who } : {});
		});
		if (out.length > 0) return out;
		const d = new Date(about.now);
		return [{ id: "r0", who: "june", text: "", pose: poseOf({ id: "r0", expression: "curious" }), radio: null, kind: "", day: about.today, time: `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}` }];
	}
	/** The programme on screen MY as AIR has it (radio.mjs): { line, turn, stands, mine, mute }. */
	function tuned(my, beats, air, items) {
		const s = my.air ? my.t : talk.open(beats, false), on = beats.some((b) => b.id === air.line), anew = !my.air || my.air.turn !== air.turn;
		my.t = talk.aired(s, beats, on ? air.line : "", air.stands, anew);
		if (anew || my.air.line !== air.line) {
			my.turn++;
			const item = on ? items.find((i) => i.id === air.line) : null, about = item ? item.radio : null;
			my.cut = item ? rules.cutaway(item, items) : null;
			my.third = item ? rules.third(item) : null;
			my.guest = about && about.harness ? { who: "clanker", id: "", text: "", name: about.who ?? "", harness: about.harness, signal: about.state === "ASK" ? "LOOK" : about.state ?? "" } : null;
			if (my.cut && my.guest) my.cut.file.crew = crew(my.guest, my.about);
		}
		my.air = air;
	}
	/** Who stands on the stage, what they say, and how it goes by. */
	function scene({ t, about, most, turn, visit, visits, air, guest, cut, third }) {
		const now = talk.shown(t), b = t.beats[now.at], p = t.play, lead = air ? (b.who === "june" ? guest : null) : now.lead >= 0 ? t.beats[now.lead] : null, over = p === null || p.on === "done";
		const wants = stage.poseOf(b), pose = poses()[wants] ?? null;
		const other = b.who === "clanker" ? b : lead !== null && lead.who === "clanker" ? lead : null;
		const cues = t.play ? talk.subtitles(b.text, null, most) : [];
		return {
			// Where the tape was last taken by hand, and how many times it was, for back and forward.
			visit, visits,
			// When the line was said, for a replay to have the light of then.
			said: talk.saidAt(b),
			line: b.id, who: b.who, time: talk.clock(b.time), wants, pose,
			// How close the camera comes for it, by what she looked like before.
			shot: direct.shotOf(b, pose, other !== null, lastFace(t, now.at)),
			// A drawing whose mouth cannot move gives way to one that can, once she speaks.
			speaks: b.who === "june" && pose && pose.eyes && !pose.mouth ? { wants: stage.LISTENING, pose: poses()[stage.LISTENING] } : null,
			listening: poses()[stage.LISTENING] ?? null,
			// The drawing she idles in, and how long the line's own stays after it is said.
			idle: poses()[stage.idles(poses(), wants)] ?? null, held: stage.HELD,
			crew: other ? crew(other, about) : null, crewSpeaks: b.who === "clanker",
			play: p !== null, writing: b.writing === true,
			// How it is said: heard or only read, on the stage or in a replay beside the scroll, playing, paused or done; the lines
			// still to come with it, the line that opens its exchange, and whether no other is before it. `ring` is for the
			// chime, and more lines are in the scroll once `met` moves.
			turn, met: t.met, ring: t.ring, aloud: p !== null && p.aloud && (!air || (air.mine && !air.mute)), band: p !== null && p.where === "band", on: p === null ? "" : p.on, news: p !== null && p.news === true,
			rest: p === null ? [] : p.list.slice(p.k).map((i) => t.beats[i].id), letters: b.text.length, clock: talk.minutes(b.time), date: b.day,
			// The pictures her words bring up while she says them (slides.mjs), by their place among the files.
			slides: over ? [] : air ? (cut ? cut.slides : []) : show.slidesOf(b, talk.brought(t, now.at)),
			// Radio June is on the stage: what this line is about, for the box in its corner.
			airs: Boolean(air), third: air && !over ? third : null,
			// What she shows with it, and when she is done with it and idles.
			files: air ? (cut && !over ? filesOf(b, [cut.file]) : []) : b.who === "june" ? filesOf(b, talk.brought(t, now.at)) : [], until: talk.until(b), opener: !air && p !== null && p.aloud && p.on !== "done" ? t.beats[talk.exchangeOf(t.beats, p.list[0])[0]].id : "", waiting: t.waiting.length, first: talk.after(t, now.at, -1) < 0, day: b.day === about.today ? "" : talk.dayName(b.day, about.today).slice(0, 3),
			// One still being written keeps its last piece back until that is whole.
			cues: (b.writing ? cues.slice(0, -1) : cues).map((c) => ({ words: c.words, at: c.at, until: c.until, murmur: mouths(stage.murmur(c.words)) })),
		};
	}
	function lastFace(t, at) { for (let i = at - 1; i >= 0; i--) if (t.beats[i].who === "june") return poses()[stage.poseOf(t.beats[i])] ?? null; return null; }
	/** A reaction with all it takes to draw it, or null. */
	/** What she utters ahead of a line, and for how long, or null. */
	function utters(expression) { const name = sounds.ofReply(expression); return name ? { name, s: sounds.lasts(name) } : null; }
	function sign(name) { const m = marks.MARKS[name]; return m ? { name, sound: sounds.ofMark(name), moves: m.moves, grows: m.grows || 1, balloon: marks.BALLOONS[m.balloon], parts: m.parts } : null; }
	/** Where she is seen in a shot, with where a reaction goes beside her there. */
	function framed(shot, drawing, place, width, height, foot, quiet) { const f = direct.frame(shot, drawing, place, width, height, foot, quiet); return Object.assign({}, f, { sign: marks.signPlace(f, width) }); }
	const mouths = (track) => track.split("").map((_, i) => stage.lips(track, i));
	/** The lines of screen MY that show, those of them that changed since the last read, and the stage. */
	function rowsOf(my, how) {
		const ids = [], rows = {}, had = my.sent;
		my.sent = {};
		talk.plan(my.t, { filter: how.filter ?? "" }).forEach((p, i) => {
			if (!p.show) return;
			const r = row(my.t.beats[i], p, how), text = JSON.stringify(r);
			ids.push(r.id); my.sent[r.id] = text;
			if (had[r.id] !== text) rows[r.id] = r;
		});
		return { ids, rows, stage: scene(my) };
	}
	/** How a replay is left at line AT: from there on, or held or let go where that line is the one being said. */
	function replay(t, at) {
		const p = t.play, band = p !== null && p.where === "band" && p.on !== "done", now = band ? p.list[p.k] : -1;
		return band && (now === at || (talk.exchangeOf(t.beats, at)[0] === at && talk.linesFrom(t, at).includes(now))) ? talk.pause(t) : talk.from(t, at);
	}
	/** What the reader or the voice does to the talk. AWAY: the reader is not in the present. */
	function act(t, what, away) {
		const id = what.slice(what.indexOf(":") + 1), p = t.play;
		if (what === "ended") return talk.ended(t, away);
		// The reader skips past what is left of the line.
		if (what === "skip") return talk.skip(t, away);
		if (what === "now") return talk.now(t);
		// Back in the present by hand.
		if (what === "reach") return p === null && (t.waiting.length > 0 || t.met < t.beats.length) ? talk.reach(t) : t;
		if (what === "pause") return talk.pause(t);
		// Only a replay is closed: what she is saying live goes on.
		if (what === "close") return p !== null && p.where === "band" ? talk.close(t) : t;
		if (what === "cut") return p !== null && p.where === "live" ? talk.close(t) : t;
		if (what === "defer") return talk.defer(t, true);
		if (what === "defer-next") return talk.defer(t, false);
		if (what === "more") return talk.more(t);
		// An exchange on or back, or the first of the day, from the replay. Live, back is the one on the stage itself. Past the newest is now.
		if (what === "before" || what === "after" || what === "day") {
			if (p !== null && p.where === "band") return talk.seek(t, what === "day" ? "day" : what === "after" ? 1 : -1) ?? talk.now(t);
			const from = t.scene[t.scene.length - 1], to = what === "day" ? talk.dayStart(t, from) : talk.after(t, from, what === "after" ? 1 : 0);
			return to < 0 ? t : talk.from(t, to);
		}
		const at = t.beats.findIndex((b) => b.id === id);
		if (at < 0) return t;
		return what.startsWith("replay:") ? replay(t, at) : what.startsWith("hold:") ? talk.from(t, at, "paused") : t;
	}

	return {
		/** June's moving drawings (cels.json), or null without any. */
		setCels(made) { cels = made ?? {}; castOf = null; return Object.keys(cels).length; },
		/** A screen of its own, by the number it asks with; it has none of the lines yet. */
		open() { screens[++opened] = { t: null, day: null, days: {}, sent: {}, about: {}, most: 72, turn: 0, visit: "", visits: 0, air: null, guest: null, cut: null, third: null }; return opened; },
		close(id) { return delete screens[id]; },
		/**
		 * For screen ID, the conversation as ITEMS (the live view, or a past day's) have it: every line's id in order, the lines that
		 * changed since the last read, and the stage. HOW: { past, today, attached, now, dark, filter }, and with a voice
		 * (`voiced`) also `auto`, `away` and `fresh`: false when what is new was there before anyone looked.
		 */
		read(id, items, how, snapshot) {
			const my = screens[id];
			// Replace both days in the same call that reads them. Live updates omit the unchanged snapshot.
			if (snapshot != null) my.days = snapshot;
			const days = my.days;
			my.about = how;
			const list = [];
			if (how.air) {
				const about = { attached: how.attached, today: how.today, now: how.now, pose: poseOf };
				tuned(my, history.kept(my.air ? my.t.beats : [], aired(items, about)), how.air, items);
				my.day = null;
				return Object.assign(rowsOf(my, how), { working: how.air.reason !== "" ? how.air.reason : how.air.state === "quiet" ? "all caught up, listening for news" : how.air.state === "wait" ? "getting the next story" : "" });
			}
			my.air = null;
			if (how.past) list.push({ date: how.past, items });
			else {
				const seen = {};
				for (const item of items) seen[item.id] = true;
				for (const date of Object.keys(days).sort()) if (date !== how.today) list.push({ date, items: days[date].filter((item) => !seen[item.id]) });
				list.push({ date: days[how.today] ? how.today : "", items: history.joined(days[how.today] ?? [], items) });
			}
			const same = my.t !== null && my.day === how.past;
			const beats = history.kept(same ? my.t.beats : [], history.beatsOf(list, { attached: how.attached, today: how.today, now: how.now, pose: poseOf }));
			my.day = how.past;
			if (beats.length === 0) { my.t = null; my.sent = {}; return { ids: [], rows: {}, stage: null }; }
			const auto = how.voiced === true && how.auto === true;
			const recording = how.recording === true;
			if (!same) take(my, talk.open(beats, auto));
			else {
				if (my.t.auto !== auto) take(my, talk.setAuto(my.t, auto));
				const changed = beats.length !== my.t.beats.length || beats.some((b, i) => b !== my.t.beats[i]);
				if (changed) take(my, how.voiced ? talk.follow(my.t, beats, how.away === true, how.fresh !== false, recording) : talk.reread(my.t, beats), talk.moved(my.t, beats));
				else if (how.voiced && !recording && !how.away && my.t.waiting.length > 0 && !(my.t.play && (my.t.play.aloud || !my.t.auto))) take(my, talk.step(my.t, my.t.auto));
				else if (my.t.ring) take(my, Object.assign({}, my.t, { ring: false }));
			}
			return Object.assign(rowsOf(my, how), { working: how.past ? "" : history.atWork(how.state, items, auto) });
		},
		/**
		 * What the reader or the voice did, and what the stage shows of it: "ended" (the line has gone by), "skip" (on past it, still held if it was), "now", "reach", "pause",
		 * "close" (the replay), "more" (on to the next that waits), "before", "after" or "day" (its first
		 * exchange), "replay:ID" (from that line on, or hold it), or "hold:ID" (stand there, paused).
		 */
		act(id, what, away) {
			const my = screens[id];
			if (my.t === null) return null;
			const next = act(my.t, what, away === true);
			take(my, next === my.t && next.ring ? Object.assign({}, next, { ring: false }) : next, undefined, next !== my.t && (what === "before" || what === "day"));
			const p = my.t.play;
			if (p !== null && p.where === "band" && (what === "before" || what === "after" || what === "day" || what.startsWith("replay:") || what.startsWith("hold:"))) { my.visit = my.t.beats[p.list[0]].id; my.visits++; }
			return scene(my);
		},
		/** A voice's words so far, PARTS as talk.spoken() takes them, as subtitles for screen ID, and her mouth in each twelfth of a second. */
		words(id, parts, mouth) { return { cues: talk.spoken(parts, screens[id].most), lips: mouths(mouth) }; },
		/** The line a quote RE is of on screen ID, or "" while it is not there. */
		whence(id, re) { const t = screens[id].t, i = t === null ? -1 : flags.whence(t.beats, re); return i < 0 ? "" : t.beats[i].id; },
		/** The line that opens the exchange BY away from line FROM's, or its day's first with "day"; "" past either end. */
		beside(id, from, by) {
			const { t } = screens[id];
			if (t === null) return "";
			const i = t.beats.findIndex((b) => b.id === from), to = i < 0 ? -1 : by === "day" ? talk.dayStart(t, i) : talk.after(t, i, by);
			return to < 0 ? "" : t.beats[to].id;
		},
		/** The messages of the day line FROM was said on, each by the line it opens on, and that day's name. */
		moments(id, from) {
			const { t, about, air } = screens[id], i = t === null ? -1 : t.beats.findIndex((b) => b.id === from);
			return i < 0 ? null : { day: talk.dayName(t.beats[i].day, about.today), list: talk.moments(t, i).filter((m) => !air || (t.beats[m.at].radio && t.beats[m.at].unit)).map((m) => Object.assign(m, { id: t.beats[m.at].id }, air ? { who: "", text: rules.titleOf(t.beats[m.at].radio) } : {})) };
		},
		/** Where everything stands on a WIDTH by HEIGHT stage whose lowest FOOT the media keys stand on, and the room behind her at MOMENT, for the strip's own SceneView. The weather is NOW's, so a moment hours from it has a clear sky. WHERE names another room than her study. */
		stand(id, width, height, moment, sky, dark, foot = 0, now = moment, where = direct.DESK) {
			const place = stage.layout(width, height, foot), rooms = art().rooms;
			const L = light.look(light.hourOf(moment), light.sunFor(moment, sky));
			screens[id].most = place.most;
			const room = scenery.roomNamed(rooms.rooms, where, dark === true);
			const at = room && width > 0 && height > 0 ? scenery.placeRoom(room, width, height, "right") : null;
			const plate = room ? scenery.choosePlate(rooms.plates, scenery.season(new Date(moment)), 0) : null;
			const outside = light.skyLook(L, sky && sky.condition && Math.abs(now - moment) < light.WEATHER_MS ? sky.condition : ""), win = at ? at.window : null;
			return {
				place, size: [width, height, foot], low: height < show.LOW, sign: marks.signPlace(place, width),
				scene: {
					kind: "room", ground: light.graded(dark ? "#34242d" : "#f6dccb", L), room: at ? { url: room.url, place: at } : null, window: win, sky: outside,
					falling: win && outside.falling ? light.fallingPath(outside.falling, win.w, win.h, 0) : "",
					plate: plate ? { url: plate.url, width: plate.width, height: plate.height } : null, props: [], blur: 0.22, grade: L.grade, gradeAmount: L.gradeAmount,
					figure: { grade: L.figureGrade, brightness: L.figureBrightness, saturation: L.figureSaturation }, lamp: 0,
				},
			};
		},
		/**
		 * What June does next, for a stage laid out as `stand` has it: { name, steps }, each step with its drawing, the frame it is
		 * seen in and direct.mjs's timing, or null. WHAT is { shot, wants } for a line (QUIETLY when nobody is saying it), { words, n } for the Nth thing at work,
		 * { poke, asleep }, { crash } for a mishap on the floor behind her, or { done, roll, hour, quiet, where } for a routine (`gag` names one).
		 */
		direct(what, width, height, foot = 0) {
			const place = stage.layout(width, height, foot), all = poses();
			const quiet = what.quietly === true || (what.wants === undefined && what.words === undefined);
			let name = "", steps = [];
			if (what.wants !== undefined) steps = [{ pose: what.wants, shot: what.shot, mark: what.act ? marks.signOf(all[what.wants]?.expression ?? "") : "" }];
			else if (what.words !== undefined) { const does = direct.workOf(what.words, what.n, all); if (does) steps = [Object.assign({}, does, { mark: /thinking/.test(what.words) ? "dots" : "" })]; }
			else { name = what.crash !== undefined ? direct.reactionOf(all, what.minded ?? [], what.crash) : what.poke !== undefined ? direct.pokeOf(what.poke, what.asleep === true, all, what.roll ?? 0) : what.gag || direct.nextGag(all, what.done ?? [], what.roll, what.hour, what.quiet, what.where); steps = direct.stepsOf(name); }
			if (steps.length === 0 || steps.some((step) => !all[step.pose])) return null;
			return { name, steps: steps.map((step, i) => Object.assign({}, step, { cues: what.words !== undefined ? sounds.ofHands(step.pose, direct.WORK_EVERY, what.before ?? "").concat(sounds.ofWait(what.n)) : sounds.ofStep(name, i, step.mark, step, steps[i - 1]), utters: what.act ? utters(all[step.pose].expression) : null, answer: what.words !== undefined || Boolean(direct.POKES[name]), asleep: direct.asleepAt(name, i), curve: direct.curve(step.move), says: direct.says(step.say), every: direct.MOVES[step.move] ?? 0, sign: sign(step.mark), drawing: all[step.pose], frame: framed(step.shot, all[step.pose], place, width, height, foot, quiet) })) };
		},
		/**
		 * Her drawings from pose FROM to pose TO (moves.mjs), or null for a blink instead. On a stage HEIGHT tall she is shown as in NOW
		 * and will be as in NEXT: `there` when NEXT is cut to as she sets off, else it is once she is there.
		 */
		way({ from, to, jump, height, now, next }) {
			const legs = moves.route(cels.moves, poses(), from, to, jump === true);
			if (legs === null) return null;
			const there = moves.reaches(legs, next, height);
			if (!there && !moves.reaches(legs, now, height)) return null;
			return { there, legs: legs.map((l) => ({ url: `${CELS}moves/${l.spec.file}`, size: l.spec.size, columns: l.spec.columns, frames: l.spec.frames, face: l.spec.face, back: l.back, each: l.each })) };
		},
		/** What she does next within POSE (moves.mjs nextAct), not the LAST one again, on a stage HEIGHT tall with her as in NOW; null for nothing. */
		fiddle({ pose, last, height, now, roll }) {
			const spec = moves.nextAct(cels.acts, poses(), pose, String(last).replace(`${CELS}acts/`, ""), roll);
			if (spec === null || !moves.reaches([{ spec }], now, height)) return null;
			return { url: `${CELS}acts/${spec.file}`, size: spec.size, columns: spec.columns, frames: spec.frames, face: spec.face, back: false, each: moves.DOING };
		},
		/** A round of each state's habits (clanker-life.mjs), which ClankerLight.kt plays by itself. */
		habits() { return { loop: habits.LOOP, rate: habits.RATE, states: Object.fromEntries(Object.keys(clankers.CLANKER_STATES).map((state) => [state, habits.track(state)])) }; },
		/** How a clanker's pieces go together (clanker-acts.mjs), which Rig (ClankerPuppet.kt) keeps. */
		rig() {
			return { rig: acts.RIG, joints: acts.JOINTS, hands: acts.HANDS, places: acts.PLACES, stills: Object.fromEntries(Object.keys(clankers.CLANKER_STATES).map((state) => [state, acts.still(state)])), shapes: Object.fromEntries(Object.keys(acts.BITS).map((k) => [k, [floor.SHAPES[k], acts.BITS[k]]])) };
		},
		kit,
		/** What a clanker in STATE does next, WAIT seconds from now: NAME, or `poked:N`, the Nth in a row, or as it likes. */
		perform(state, name, talking, done, roll, wait) { return acts.perform(state, name.startsWith("poked:") ? acts.pokedAct(Number(name.slice(6))) : name || acts.nextAct(state, talking, done, roll), wait); },
		/** How the drawings of a poke are laid out and played (marks.mjs POW), which Pow (StageFloor.kt) plays by itself. */
		pow() { return marks.POW; },
		/** Who is truly at work (floor.mjs onFloor), from the agents board. */
		onFloor(agents, current) { return floor.onFloor(agents, current); },
		/** The next errand on the floor behind her, for CREW as onFloor has it: its tracks, the drawings and shapes it takes, and the wait after it. */
		floor(crew, done, rolls, turn, named) {
			const e = floor.errand(crew.length, done, rolls, named);
			if (e === null) return null;
			const actors = [];
			for (const [i, a] of e.actors.entries()) {
				const who = crew[(turn + i) % crew.length], drawn = {};
				for (const state of a.shows.map((one) => one[1]).concat(floor.THROWN)) { const d = clankers.clankerArt(art().companions, who.harness, state); if (d) drawn[state] = { url: d.url, body: d.body, left: d.facing === "left", lit: lit(d) }; }
				const pieces = kit(who.harness);
				actors.push(Object.assign({}, a, { kit: pieces, plays: pieces ? plays(a, e.seconds, (rolls[2] + i * 0.37) % 1) : [], art: drawn, ink: clankers.clankerLook(who.harness, true).ink }));
			}
			return Object.assign({}, e, { rate: floor.RATE, cues: sounds.ofErrand(e), wait: floor.pause(crew.length, rolls[1]), actors, props: e.props.map((p) => Object.assign({ path: floor.SHAPES[p.kind] ?? "" }, p)) });
		},
		/**
		 * Errand E, as `floor` or this gave it, once actor WHICH has been poked at (X, Y) of a stage WIDTH by HEIGHT, T seconds in (floor.mjs
		 * struck). VIEW is how near the camera has her, { faceX, faceY, face, zoom, back, absent }.
		 */
		struck(e, which, t, view, width, height, x, y, roll) {
			const at = floor.seat(view, width, height, view.back, view.absent, x, y), now = floor.struck(e, which, t, at.x, at.y, at.room, roll), short = (one) => Object.assign({}, one, { track: one.track.map((v) => Math.round(v * 1e4) / 1e4) });
			now.actors = now.actors.map((a, i) => (i === which && a.kit ? Object.assign({}, a, { plays: a.plays.filter((one) => one[0] < t).concat(plays({ shows: a.shows, acts: a.acts.filter((one) => one[0] >= t) }, now.seconds, roll).filter((one) => one[0] >= t)) }) : a));
			return Object.assign(now, { cues: sounds.ofErrand(now).filter((one) => one[1] > t), actors: now.actors.map(short), props: now.props.map((p) => Object.assign({ path: floor.SHAPES[p.kind] ?? "" }, short(p))) });
		},
		/** Where slide ONE's picture of PW by PH stands on a stage (slides.mjs frame), the ring round its part, and the corner she looks on from. */
		slide(one, pw, ph, width, height, foot, size) {
			const f = show.frame(one, pw, ph, width, height, foot, size);
			return Object.assign(f, { loop: f.ring ? show.loop(f.ring).map((p) => [p.x, p.y]) : null, corner: show.corner(f, width, height, foot, size) });
		},
		/**
		 * A poke on the room behind her (rooms.mjs): what answers it, as RoomLife.kt plays it, or null for nothing there. HOW is { where, dark, x, y,
		 * width, height, t, hour, moment, falling, was, visiting, her, seen, did, notices, rolls }, the point where it is without the camera, HER where she stands, { x, half } or null, WAS the last poke
		 * on each thing by its id, and NOTICES whether she is free to make something of it.
		 */
		touch(how) {
			const room = scenery.roomNamed(art().rooms.rooms, how.where || direct.DESK, how.dark === true), index = cels.rooms;
			if (!room || !index) return null;
			const place = scenery.placeRoom(room, how.width, how.height, "right"), at = rooms.pointIn(place, how.x, how.y), thing = rooms.thingAt(rooms.thingsIn(index, room.id, how.dark === true), at[0], at[1], 0.012);
			let key = "", back = false, one = null;
			if (thing) {
				const next = rooms.poked(thing, how.was[thing.id] ?? null, how.t);
				if (!next) return null;
				key = `${room.id}/${thing.id}`; back = next.back;
				one = { thing: { id: thing.id, at: thing.at, each: thing.each || rooms.EACH, stays: thing.stays === true, lit: thing.lit === true, back } };
			} else {
				const win = place.window, who = rooms.onGlass(win, how.x, how.y) && !how.visiting ? rooms.visitorOf(index, how.seen, how.rolls[0], how.hour, scenery.season(new Date(how.moment)), how.falling, rooms.dayOf(new Date(how.moment))) : null;
				if (!who) return null;
				const film = [], rate = 24, seen = rooms.clearOf(win, how.width, how.her || null);
				for (let i = 0; i / rate < rooms.lasts(who); i++) { const v = rooms.visitAt(who, i / rate, win.w, win.h, seen); film.push([v.frame, v.x, v.y, v.w, v.h, v.turn].map((n) => Math.round(n * 100) / 100)); }
				key = who.id; one = { visitor: { id: who.id, rate, film, lit: Number(who.lit || 0) } };
			}
			const spec = thing || rooms.visitorIn(index, key);
			return Object.assign(one, {
				url: `${CELS}rooms/${spec.file}`, size: spec.size, columns: spec.columns, frames: spec.frames, cues: rooms.soundsOf(key, back),
				notice: how.notices ? rooms.noticeOf(key, back, direct.ableTo(poses()), how.did, how.rolls[1], how.rolls[2]) : "",
			});
		},
		/** The room she is in at NOW, as direct.mjs has it. */
		whereabouts(now, hour, alone) { return direct.whereabouts(now, hour, alone.quiet, alone.done, art().rooms.rooms.map((r) => r.id)); },
		/** Seconds until her next routine; ALONE is { quiet, done } for the first since she came into view. */
		lull(roll, hour, alone) { return alone.done ? direct.settle(roll, hour, alone.quiet, alone.done) : direct.lull(roll, hour); },
		/** A clanker's printout at the size its words take: its torn outline, and its stripes and holes in the light look. */
		printout(w, h, line, striped) { return { path: compose.clankerBalloonPath(w, h, null), paper: striped ? compose.clankerPaper(w, h, 15, line) : null }; },
	};
}
