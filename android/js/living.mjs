// The living comic on the phone (LivingComic.kt): the desktop's own rules for its scroll and stage (stage-history.mjs,
// stage-talk.mjs, stage.mjs), kept in the engine between calls. Each read hands back only what changed, since a day holds
// hundreds of lines and a reply being written changes many times a second.
import { excerpt } from "../../desktop/Code.mjs";
import * as clankers from "../../desktop/clankers.mjs";
import * as compose from "../../desktop/compose.mjs";
import * as history from "../../desktop/stage-history.mjs";
import * as light from "../../desktop/light.mjs";
import * as scenery from "../../desktop/scenery.mjs";
import * as stage from "../../desktop/stage.mjs";
import * as talk from "../../desktop/stage-talk.mjs";

const CELS = "daemon:cels/";

/** `art()` gives the avatar sets as june.mjs merged them: { poses, rooms, companions }. */
export function living(art) {
	let cels = {}, cast = {}, castOf = null;
	// Whole days by date, which the live view, holding only the newest items, goes on the end of.
	let days = {};
	// The sheet and the app can both have the conversation up, so each screen has its own: T its place in the talk (stage-talk.mjs)
	// on DAY, SENT each line as it last had it, ABOUT how it last asked, and MOST the letters its subtitles have room for.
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
	/** A clanker's drawing and colours, for the scroll or the stage. */
	function crew(b, about) {
		const drawn = clankers.clankerArt(art().companions, b.harness, clankers.clankerState(b.signal));
		return { name: b.name ?? "", harness: b.harness, url: drawn ? drawn.url : "", size: drawn ? drawn.size : [1, 1], body: drawn ? drawn.body : [0, 0, 1, 1], turned: Boolean(drawn && drawn.facing === "left"), sound: drawn ? drawn.sound ?? "" : "", subtitle: clankers.clankerLook(b.harness, true).ink, look: clankers.clankerLook(b.harness, about.dark === true) };
	}
	function row(b, how, about) {
		const out = { id: b.id, who: b.who, text: b.artifact ? "" : b.text, time: talk.clock(b.time), day: how.day ? talk.dayName(how.day, about.today) : "", writing: b.writing === true, failed: b.failed === true };
		if (b.artifact) out.artifact = Object.assign({}, b.artifact, { excerpt: excerpt(b.artifact) });
		if (b.who === "clanker") out.crew = crew(b, about);
		if (b.still) out.still = poses()[stage.poseOf(b)] ?? null;
		// A picture of the user's is named by its place in the message, every other file by the message and its number.
		const files = b.files ?? [];
		let n = 0;
		if (files.length > 0) out.files = files.map((f) => ({ name: f.name, preview: f.preview, expired: f.expired === true, path: f.from ? `${f.id}/file/${f.n}` : f.n === undefined ? `${b.id}/${n++}` : `${b.id}/file/${f.n}` }));
		return out;
	}
	/** Who stands on the stage, what they say, and how it goes by. */
	function scene({ t, about, most }) {
		const now = talk.shown(t), b = t.beats[now.at], lead = now.lead >= 0 ? t.beats[now.lead] : null;
		const wants = stage.poseOf(b), pose = poses()[wants] ?? null;
		const other = b.who === "clanker" ? b : lead !== null && lead.who === "clanker" ? lead : null;
		const cues = t.play ? talk.subtitles(b.text, null, most) : [];
		return {
			line: b.id, who: b.who, time: talk.clock(b.time), wants, pose,
			// A drawing whose mouth cannot move gives way to one that can, once she speaks.
			speaks: b.who === "june" && pose && pose.eyes && !pose.mouth ? { wants: stage.LISTENING, pose: poses()[stage.LISTENING] } : null,
			listening: poses()[stage.LISTENING] ?? null,
			// The drawing she idles in, and how long the line's own stays after it is said.
			idle: poses()[stage.idles(poses(), wants)] ?? null, held: stage.HELD,
			crew: other ? crew(other, about) : null, crewSpeaks: b.who === "clanker",
			play: t.play !== null, writing: b.writing === true,
			// One still being written keeps its last piece back until that is whole.
			cues: (b.writing ? cues.slice(0, -1) : cues).map((c) => ({ words: c.words, at: c.at, until: c.until, murmur: mouths(stage.murmur(c.words)) })),
		};
	}
	const mouths = (track) => track.split("").map((_, i) => stage.lips(track, i));

	return {
		/** June's moving drawings (cels.json), or null without any. */
		setCels(made) { cels = made ?? {}; castOf = null; return Object.keys(cels).length; },
		/** A whole day fetched from the daemon; null for ITEMS forgets every day. */
		day(date, items) { if (items) days[date] = items; else days = {}; return Object.keys(days).length; },
		/** A screen of its own, by the number it asks with; it has none of the lines yet. */
		open() { screens[++opened] = { t: null, day: null, sent: {}, about: {}, most: 72 }; return opened; },
		close(id) { return delete screens[id]; },
		/**
		 * For screen ID, the conversation as ITEMS (the live view, or a past day's) have it: every line's id in order, the lines that
		 * changed since the last read, and the stage. HOW: { past, today, attached, now, dark, filter }.
		 */
		read(id, items, how) {
			const my = screens[id];
			my.about = how;
			const list = [];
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
			if (!same) my.t = talk.open(beats, false);
			else if (beats.length !== my.t.beats.length || beats.some((b, i) => b !== my.t.beats[i])) my.t = talk.reread(my.t, beats);
			const ids = [], rows = {}, had = my.sent;
			my.sent = {};
			talk.plan(my.t, { filter: how.filter ?? "" }).forEach((p, i) => {
				if (!p.show) return;
				const r = row(my.t.beats[i], p, how), text = JSON.stringify(r);
				ids.push(r.id); my.sent[r.id] = text;
				if (had[r.id] !== text) rows[r.id] = r;
			});
			return { ids, rows, stage: scene(my), working: how.past ? "" : history.atWork(how.state, items) };
		},
		/** The line on the stage has gone by: what it shows next. */
		ended(id) { const my = screens[id]; if (my.t === null) return null; my.t = talk.ended(my.t, false); return scene(my); },
		/** The hours something was said in, newest last, each with the line it opens on. */
		hours(id) { const { t, about } = screens[id]; return t === null ? [] : talk.hours(t).map((h) => ({ id: t.beats[h.at].id, day: talk.dayName(h.day, about.today), hour: talk.hourName(h.hour), count: h.count, text: h.text.slice(0, 80) })); },
		/** Where everything stands on a WIDTH by HEIGHT stage, and the room behind her, for the strip's own SceneView. */
		stand(id, width, height, now, hour, sky, dark) {
			const place = stage.layout(width, height), rooms = art().rooms;
			const L = light.look(hour >= 0 ? hour : light.hourOf(now), light.sunFor(now, sky));
			screens[id].most = place.most;
			const room = scenery.chooseRoom(rooms.rooms, "desk", 0, dark === true);
			const at = room && width > 0 && height > 0 ? scenery.placeRoom(room, width, height, "right") : null;
			const plate = room ? scenery.choosePlate(rooms.plates, scenery.season(new Date(now)), 0) : null;
			const outside = light.skyLook(L, sky && sky.condition ? sky.condition : ""), win = at ? at.window : null;
			return {
				place,
				scene: {
					kind: "room", ground: light.graded(dark ? "#34242d" : "#f6dccb", L), room: at ? { url: room.url, place: at } : null, window: win, sky: outside,
					falling: win && outside.falling ? light.fallingPath(outside.falling, win.w, win.h, 0) : "",
					plate: plate ? { url: plate.url, width: plate.width, height: plate.height } : null, props: [], blur: 0.22, grade: L.grade, gradeAmount: L.gradeAmount,
					figure: { grade: L.figureGrade, brightness: L.figureBrightness, saturation: L.figureSaturation }, lamp: 0,
				},
			};
		},
		/** A clanker's printout at the size its words take: its torn outline, and its stripes and holes in the light look. */
		printout(w, h, line, striped) { return { path: compose.clankerBalloonPath(w, h, null), paper: striped ? compose.clankerPaper(w, h, 15, line) : null }; },
	};
}
