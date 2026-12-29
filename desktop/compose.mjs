// The comic layout engine: given a panel's width, June's pose, and the measured sizes of its balloons and notes, it
// decides where everything goes. The art is framed like a hero image, scaled and cropped by the face box rather than
// sizing the panel; the panel's height comes from its words. QML measures the text and draws; this module holds every
// decision, so test/desktop.test.mjs can check the compositions without Qt. Plain JavaScript as QML's engine knows
// it: no Array.prototype.at, Object.hasOwn, or object spread. See "Look: a comic strip" and "Poses" in
// docs/interfaces.org for the contract with the art.

/** Each expression's fallback; a copy of src/avatar.ts, kept in step by test/desktop.test.mjs. */
export const FALLBACK = {
	warm: "idle",
	wry: "idle",
	curious: "idle",
	skeptical: "wry",
	determined: "idle",
	serious: "idle",
	gentle: "warm",
	smug: "wry",
	exasperated: "skeptical",
	laughing: "wry",
	surprised: "curious",
	confused: "curious",
	indignant: "exasperated",
	pout: "wry",
	bashful: "warm",
	delighted: "warm",
	cheering: "delighted",
};
export const FRAMINGS = ["close-up", "head", "bust", "waist", "full"];
// A pose that names no framings fills these; `full` (a three-quarter or full figure) only when it says so.
const USUAL = ["close-up", "head", "bust", "waist"];
const MARKS = ["sparkle", "heart", "sweat", "vein", "steam", "emphasis"];

/**
 * How each mark is drawn: an SVG path in a 100-unit box, scaled to the mark's size, stroked 7 units wide with round
 * ends, and filled where it has a fill. A stroke of "ink" takes the look's ink.
 */
export const MARK_SHAPES = {
	sparkle: { stroke: "#f2b81c", fill: "transparent", path: "M 50 8 L 50 34 M 20 22 L 34 40 M 80 22 L 66 40 M 8 56 L 30 58 M 92 56 L 70 58" },
	emphasis: { stroke: "ink", fill: "transparent", path: "M 10 30 L 34 44 M 18 8 L 38 34 M 46 2 L 50 30 M 74 8 L 62 34 M 92 30 L 68 44" },
	heart: { stroke: "#e2557a", fill: "#ffb3c7", path: "M 50 86 C 18 64 6 46 14 28 C 22 12 44 12 50 30 C 56 12 78 12 86 28 C 94 46 82 64 50 86 Z" },
	sweat: { stroke: "#3a7bc8", fill: "#bfe0ff", path: "M 50 6 C 66 34 78 50 78 66 C 78 82 64 94 50 94 C 36 94 22 82 22 66 C 22 50 34 34 50 6 Z" },
	vein: { stroke: "#d0342c", fill: "transparent", path: "M 14 38 Q 38 38 38 14 M 62 14 Q 62 38 86 38 M 86 62 Q 62 62 62 86 M 38 86 Q 38 62 14 62" },
	steam: { stroke: "#7b7f8c", fill: "#ffffff", path: "M 20 70 C 4 70 4 46 22 46 C 22 28 46 24 54 38 C 64 22 92 30 86 52 C 100 58 94 80 76 78 C 70 92 44 92 40 80 C 32 86 20 82 20 70 Z" },
};
// What a pose can show her doing; a copy of POSE_ACTIVITIES in src/avatar.ts, kept in step by test/desktop.test.mjs.
export const ACTIVITIES = ["thinking", "working", "watching", "idling"];
/** Where a pose has her: at her desk, on the couch, in the kitchen, or standing. A copy of SETTINGS in src/avatar.ts. */
export const SETTINGS = ["desk", "couch", "kitchen", "standing"];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** A stable number for a string, for choices that must not change between redraws. */
export function hash(text) {
	let h = 0;
	for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
	return Math.abs(h);
}

/** The expressions to try for a name: itself, its fallbacks, then idle. */
export function chain(expression) {
	const out = [];
	let next = expression === "idle" || Object.prototype.hasOwnProperty.call(FALLBACK, expression) ? expression : "idle";
	while (next !== undefined && !out.includes(next)) {
		out.push(next);
		next = FALLBACK[next];
	}
	if (!out.includes("idle")) out.push("idle");
	return out;
}

const fraction = (n) => typeof n === "number" && n >= 0 && n <= 1;

/**
 * A pose's gestures (its manifest =gestures=): each a name and a box in fractions of the image, the primary one first.
 * A pose whose defining gesture lies away from her face lists one; the strip checks the primary one is seen.
 */
function readGestures(list) {
	if (!Array.isArray(list)) return [];
	const out = list
		.filter((g) => g && typeof g.name === "string" && Array.isArray(g.box) && g.box.length === 4 && g.box.every(fraction) && g.box[2] > 0 && g.box[3] > 0)
		.map((g) => ({ name: g.name, box: { x: g.box[0], y: g.box[1], w: g.box[2], h: g.box[3] }, primary: g.primary === true }));
	const primary = out.findIndex((g) => g.primary);
	if (primary > 0) out.unshift(...out.splice(primary, 1));
	return out;
}

/** A pose's gestures with its clanker's box among them, so framing keeps it in view: primary unless one already is. */
function withCompanion(gestures, box) {
	if (!box) return gestures;
	const it = { name: "companion", box, primary: !gestures.some((g) => g.primary) };
	return it.primary ? [it, ...gestures] : [...gestures, it];
}

/** A box in fractions of the image ([x, y, w, h] inside it) as { x, y, w, h }; null when absent or malformed. */
function readBox(b) {
	if (!Array.isArray(b) || b.length !== 4 || !b.every(fraction) || !(b[2] > 0 && b[3] > 0) || b[0] + b[2] > 1.0005 || b[1] + b[3] > 1.0005) return null;
	return { x: b[0], y: b[1], w: b[2], h: b[3] };
}

/** Where her drawn figure ends, as a share of the image's height: the canvas bottom unless the manifest says otherwise. */
const feetOf = (pose) => (pose.figure ? pose.figure.y + pose.figure.h : 1);

/** Whether the drawing itself cuts off her crown: ingest then starts the image at the cut. It must meet an edge, never float. */
const crownCut = (pose) => pose.figure !== null && pose.figure !== undefined && pose.figure.y <= 0.002;

/**
 * The usable poses of one avatar set, with image URLs under `base`. Lenient where src/avatar.ts is strict: a pose the
 * desktop client cannot place is skipped, so one bad entry never blanks the strip.
 */
export function readPoses(manifest, base) {
	const faceMarks = {};
	const replacements = manifest?.faceMarks;
	if (replacements && typeof replacements === "object" && !Array.isArray(replacements)) {
		for (const [kind, file] of Object.entries(replacements))
			if (MARKS.includes(kind) && typeof file === "string" && /^[\w./-]+\.webp$/i.test(file) && file.split("/").every((part) => part && part !== "." && part !== ".."))
				faceMarks[kind] = base + file;
	}
	const out = [];
	for (const [id, p] of Object.entries(manifest?.poses ?? {})) {
		if (typeof p?.file !== "string" || typeof p.expression !== "string") continue;
		if (!Array.isArray(p.size) || !(p.size[0] > 0 && p.size[1] > 0)) continue;
		if (!Array.isArray(p.face) || p.face.length !== 4 || !p.face.every(fraction) || !(p.face[2] > 0 && p.face[3] > 0)) continue;
		if (!Array.isArray(p.mouth) || p.mouth.length !== 2 || !p.mouth.every(fraction)) continue;
		const framings = Array.isArray(p.framings) ? p.framings.filter((f) => FRAMINGS.includes(f)) : [];
		out.push({
			id,
			url: base + p.file,
			width: p.size[0],
			height: p.size[1],
			expression: p.expression,
			activity: ACTIVITIES.includes(p.activity) ? p.activity : null,
			setting: SETTINGS.includes(p.setting) ? p.setting : "desk",
			face: { x: p.face[0], y: p.face[1], w: p.face[2], h: p.face[3] },
			mouth: { x: p.mouth[0], y: p.mouth[1] },
			facing: ["left", "right"].includes(p.facing) ? p.facing : "front",
			mirror: p.mirror !== false,
			framings: framings.length > 0 ? framings : [...USUAL],
			marks: Array.isArray(p.marks) ? p.marks.filter((m) => MARKS.includes(m)) : [],
			faceMarks,
			gestures: withCompanion(readGestures(p.gestures), readBox(p.companion)),
			// Where a worker's clanker goes when she reacts to it in person (under her palm, at her fingertip): such a
			// pose answers only a panel with a clanker, which the layout puts there (plan).
			companion: readBox(p.companion),
			figure: readBox(p.figure),
			added: typeof p.added === "string" && !Number.isNaN(Date.parse(p.added)) ? Date.parse(p.added) : null,
			special: p.special === true,
			// The set it came from, so a tall stand-in can prefer the personal set's art to the base set's placeholders.
			set: base,
		});
	}
	return out;
}

/**
 * June's poses from her avatar sets, in order, the first set winning a shared name. The last is the package's base set:
 * once any other set has art, its drawn stand-ins are left out, so the strip never shows a placeholder June. Her real
 * poses cover what they lacked: a working panel without working art, or a face without its own pose, takes a real pose
 * through the face's chain (choosePose). Without real art the base set
 * is all she has, and stays.
 */
export function mergePoses(sets) {
	const real = sets.slice(0, -1).some((set) => set.length > 0);
	const seen = {};
	const out = [];
	for (const set of real ? sets.slice(0, -1) : sets)
		for (const pose of set) if (!seen[pose.id]) { seen[pose.id] = true; out.push(pose); }
	return out;
}

/**
 * The pose for a request: the named pose; for an `activity`, a pose showing her doing it; otherwise one with the
 * requested expression or the next in its chain. A pose that shows an activity never answers an expression, so a
 * settled panel never shows her still at work. `avoid` is the previous panel's pose, skipped when another fits, and
 * `seed` picks among equals so a panel keeps its choice. Given her `side`, poses that can stand there come first.
 * Personal art comes first; tall portraits may look outward without mirroring.
 */
export function choosePose(poses, request = {}, avoid = "", seed = "", side = null) {
	if (poses.length === 0) return null;
	// A pose with a clanker in it (=companion=) answers only a panel a worker's clanker joined, and there comes first.
	if (!request.companion) poses = poses.filter((p) => !p.companion).length > 0 ? poses.filter((p) => !p.companion) : poses;
	if (request.pose) {
		const named = poses.find((p) => p.id === request.pose);
		if (named) return named;
	}
	const pick = (all) => {
		const own = all.filter((p) => p.set === poses[0]?.set);
		if (own.length) all = own;
		const standing = side ? all.filter((p) => standsOn(p, side)) : all;
		const fits = standing.length > 0 ? standing : all;
		const fresh = fits.filter((p) => p.id !== avoid);
		const pool = (fresh.length > 0 ? fresh : fits).slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
		return pool[hash(seed) % pool.length];
	};
	if (request.activity) {
		const doing = poses.filter((p) => p.activity === request.activity);
		if (doing.length > 0) return pick(doing);
	}
	const reactions = poses.filter((p) => !p.activity);
	for (const expression of chain(request.expression ?? "idle")) {
		const fits = reactions.filter((p) => p.expression === expression);
		if (fits.length === 0) continue;
		const withIt = request.companion ? fits.filter((p) => p.companion && (!side || standsOn(p, side))) : [];
		return pick(withIt.length > 0 ? withIt : fits);
	}
	return reactions[0] ?? poses[0];
}

/**
 * What the panel June is answering in should show her doing, from runtime state alone: thinking before her first words,
 * working while tool calls run or patter comes through after them, or tidying while compacting. Null once she is
 * writing her reply (her expression shows then) or when no run is busy, so the panel settles to her reaction.
 */
export function liveActivity(state, panel) {
	if (!state || !(state.running || state.compacting)) return null;
	if (state.compacting) return "working";
	const elements = panel.elements;
	const last = elements[elements.length - 1];
	if (last && last.kind === "june" && last.streaming && last.text.trim() !== "") return null;
	const since = elements.slice(elements.map((e) => e.kind).lastIndexOf("june") + 1);
	if (since.some((e) => e.kind === "tools")) return "working";
	return "thinking";
}

// Until the daemon sends June's expression (see "Send expression and activity to clients"), the desktop client picks one from
// what it can see. Listening faces only, never a reaction: the stand-in has not read her reply, and a laugh or a smirk on
// a serious reply reads as meant until the director's face replaces it.
const STAND_IN = ["idle", "curious"];

/**
 * What a settled panel asks for: the face the daemon picked for its latest reply (the expression and, when named, the
 * pose), or null before one has arrived.
 */
export function picked(panel) {
	for (let i = panel.elements.length - 1; i >= 0; i--) {
		const e = panel.elements[i];
		if (e.kind === "june" && e.expression) {
			const request = e.pose ? { pose: e.pose, expression: e.expression } : { expression: e.expression };
			if (e.side) request.side = e.side;
			return request;
		}
	}
	return null;
}

/** The reply whose picked face a settled panel shows, or "" before one has arrived. */
function pickedReply(panel) {
	for (let i = panel.elements.length - 1; i >= 0; i--) {
		const e = panel.elements[i];
		if (e.kind === "june" && e.expression) return e.replyId || "";
	}
	return "";
}

/** How many calls a run needs for a settled panel to keep it as its peak moment (light.mjs backdrop, composeStrip). */
export const PEAK_CALLS = 3;

/**
 * A settled panel's peak moment (Jon, 2026-12-11: the digging and delegating went when a panel settled): its busiest
 * run of tool calls between her words, the latest of equals, or [] when none.
 */
export function peakRun(panel) {
	let best = [];
	let run = [];
	for (const e of panel.elements ?? []) {
		if (e.kind === "june") {
			if (run.length > 0 && run.length >= best.length) best = run;
			run = [];
		} else if (e.kind === "tools") for (const t of e.items ?? []) run.push(t);
	}
	return run.length > 0 && run.length >= best.length ? run : best;
}

/** A stand-in request for a panel: a failure gets exasperation, a reply in progress curiosity, the rest a listening face. */
export function standIn(panel, live) {
	if (panel.elements.some((e) => e.kind === "burst")) return { expression: "exasperated" };
	if (live) return { expression: "curious" };
	return { expression: STAND_IN[hash(panel.id) % STAND_IN.length] };
}

/**
 * Each panel's pose and side, oldest first, as every client composes the strip. Recorded choices win. A panel without
 * one takes the other side from the latest earlier recorded pose, as the daemon will record it, so her side is set when
 * the panel opens and kept through streaming, settling, and reloads; her pose may change, preferring poses that can
 * stand there. Before any recorded pose, a panel derives its side and stand-in from its id and the art available at
 * selection time, never from client memory.
 * `memory` ({ sides, poseIds, livePoses }) keeps live presentation state between calls. The panel she is answering in
 * shows the pose of the moment; when the run ends, `holding` (the client's few seconds after a run) keeps her talking
 * pose there until the daemon's picked face arrives, then a
 * stand-in. Returns the panels with `side`, `pose`, and `live` added.
 */
export function composeStrip(panels, state, poses, memory, holding = false) {
	// One of June's private checks adds nothing to the newest panel, so the panel keeps its settled face through it.
	const running = Boolean(state && ((state.running && !state.looking) || state.compacting));
	let previousPose = "";
	let previousReply = "";
	// The side of the latest panel so far whose picked face named a pose: the reply the daemon alternates from.
	let anchor = null;
	return panels.map((p, i) => {
		const live = i === panels.length - 1 && running;
		// While she works or thinks, a pose showing that; while she writes, her expression; settled, the face the daemon
		// picked for her reply, or a kept stand-in until it arrives.
		const doing = live ? liveActivity(state, p) : null;
		const recorded = picked(p);
		const face = live ? null : recorded;
		// A long reply runs on into later panels. Those show another pose of the same face where one can stand on her
		// side, so the strip does not print one picture twice; the panel's id keeps the choice for every client.
		const reply = pickedReply(p);
		const continued = face !== null && reply !== "" && reply === previousReply;
		// Her side is settled before her pose and kept while the pose changes: the recorded side, even while a later run
		// makes this panel live again; else the other side from the latest earlier recorded pose, which is the side the
		// daemon will record for this reply (resolvePick in expression.ts); else, with no record before it, from its id.
		const held = recorded?.side ?? (anchor === null ? null : anchor === "left" ? "right" : "left");
		const hold = !live && !face && i === panels.length - 1 && holding && memory.livePoses[p.id] !== undefined;
		// A panel a worker's clanker joined may show her reacting to it in person (a pose's =companion=).
		const clanker = p.elements.some((e) => e.kind === "worker");
		const find = (id) => poses.find((x) => x.id === id && (clanker || !x.companion)) ?? null;
		const ask = (request) => (clanker ? Object.assign({}, request, { companion: true }) : request);
		// A settled panel chooses only among poses in the set when it happened, so adding art never changes it.
		const time = selectionMoment(p);
		const pool = poses.filter((x) => availableAt(x, time));
		let pose = live
			? choosePose(poses, doing ? { activity: doing, expression: "curious" } : ask(standIn(p, true)), previousPose, p.id, held)
			: face
				? continued
					? choosePose(pool, ask({ expression: face.expression }), previousPose, p.id, held)
					: (face.pose ? find(face.pose) : null) ?? choosePose(pool, ask(face), "", p.id, held)
				: hold
					? find(memory.livePoses[p.id])
					// A settled panel with no picked face that did real work (a long run's earlier panels) keeps her
					// working, its peak moment, rather than a listening stand-in.
					: choosePose(pool, peakRun(p).length >= PEAK_CALLS && !p.elements.some((e) => e.kind === "burst") ? { activity: "working", expression: "curious" } : ask(standIn(p, false)), "", p.id, held);
		if (live && pose) memory.livePoses[p.id] = pose.id;
		if (!pose && !live) {
			pose = choosePose(pool, ask(standIn(p, false)), "", p.id, held);
			if (pose) memory.poseIds[p.id] = pose.id;
		}
		// The pose yields only when none that can stand on her side answers the request.
		const preferred = held ?? (hash(p.id) % 2 === 0 ? "left" : "right");
		memory.sides[p.id] = chooseSide(preferred === "left" ? "right" : "left", pose);
		if (recorded?.pose) anchor = recorded.side ?? "";
		previousPose = pose ? pose.id : "";
		previousReply = reply;
		return Object.assign({}, p, { side: memory.sides[p.id], pose, live });
	});
}

/** When a panel happened, in epoch milliseconds: the latest time on its words; null when none carries one. */
export function moment(panel) {
	let at = null;
	for (const e of panel.elements ?? []) {
		const t = e.kind === "user" || e.kind === "worker" ? e.item?.at : e.kind === "june" ? e.at : undefined;
		if (typeof t === "number" && (at === null || t > at)) at = t;
	}
	return at;
}

/** The last picked reply's selection time, separate from the words' time used for lighting. */
export function selectionMoment(panel) {
	for (let i = panel.elements.length - 1; i >= 0; i--) {
		const e = panel.elements[i];
		if (e.kind === "june" && e.expression) return typeof e.expressionAt === "number" ? e.expressionAt : e.at ?? moment(panel);
	}
	return moment(panel);
}

/** Shared native-menu decisions; input gestures and menu drawing belong to each client. */
export function takeMenu(panel, busy = false) {
	if (panel.live) return [];
	const reply = panel.elements.slice().reverse().find((e) => e.kind === "june" && e.replyId);
	if (!reply || reply.streaming) return [];
	const action = (op, label) => ({ op, label, reply: reply.replyId, revision: reply.artVersion ?? "", enabled: !busy });
	const menu = [action("retake", "Another take")];
	if (reply.canRestore) menu.push(action("restore", "Back"));
	if (reply.canAdvance) menu.push(action("advance", "Forward"));
	return menu;
}

/** Whether `pose` was in the set when a panel at `time` was composed: poses added later never change an old panel. */
export function availableAt(pose, time) {
	return pose.added === null || pose.added === undefined || time === null || time === undefined || pose.added <= time;
}

/** How much of a pose's primary gesture must be seen, and how small her face may grow to show it, as shares. */
export const GESTURE_SHOWN = 0.7;
export const GESTURE_FACE = 0.75;
export const COMPANION_FACE = 0.6;
// Jon approved a standing portrait with 47% of the board visible. Cropped standing art keeps a recognisable part
// of its gesture, without sacrificing the face to show the whole prop. Full-action and other portraits stay stricter.
export const STANDING_CROP_SHOWN = 0.4;
/** The least face height, in px, that reads in a panel; below it art zooms in, unless it shows her doing something. */
export const READABLE_FACE = 89;

/**
 * How much of the primary gesture of `pose` (or its gesture at `index`), as framed by `layout`, is seen: inside the
 * art's clip and under none of the panel's elements (balloons, notes, chips, cards), sampled on a grid. 1 for a pose
 * without that gesture.
 */
export function gestureShown(layout, pose, index = 0) {
	const g = pose?.gestures?.[index];
	if (!g || !layout?.art) return 1;
	const art = layout.art;
	const bx = layout.mirror ? 1 - g.box.x - g.box.w : g.box.x;
	const box = { x: art.x + bx * art.w, y: art.y + g.box.y * art.h, w: g.box.w * art.w, h: g.box.h * art.h };
	const clip = layout.clip;
	const covers = (layout.elements ?? []).filter(Boolean);
	const inside = (r, x, y) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
	const N = 12;
	let seen = 0;
	for (let i = 0; i < N; i++)
		for (let j = 0; j < N; j++) {
			const x = box.x + ((i + 0.5) / N) * box.w;
			const y = box.y + ((j + 0.5) / N) * box.h;
			if (inside(clip, x, y) && !covers.some((r) => inside(r, x, y))) seen++;
		}
	return seen / (N * N);
}

/**
 * The framings of `pose` (face and gesture boxes as fractions) that keep its primary gesture in view, judged by height
 * alone as =frame= crops around her face. Ingest writes them, so a pose never offers a crop that loses its gesture; the
 * panel's own check, after the words are placed, has the last word.
 */
export function framingsShowing(pose) {
	const g = pose.gestures?.[0];
	if (!g) return [...USUAL];
	const cy = pose.face.y + pose.face.h / 2;
	return USUAL.filter((framing) => {
		const area = pose.face.h / FACE_SHARE[framing];
		const top = cy - FACE_Y[framing] * area;
		const seen = Math.max(0, Math.min(g.box.y + g.box.h, top + area) - Math.max(g.box.y, top));
		return seen / g.box.h >= GESTURE_SHOWN;
	});
}

/**
 * Lay out a composed panel in the pose it was given: the director's pick is the art at every width (Jon, 2026-11-08), so
 * width and length change only its framing. A pose with a gesture shows it where framing can: the same pose framed wider
 * while her face keeps most of its size, or restricted art contained beside the words (above them on a narrow panel).
 * Failing that the first framing stands. A drawn special (=special=) that loses its gesture is marked =cropped=, so a
 * client can offer it whole. Returns the layout and the pose. Standing crops may retain a partial gesture
 * (STANDING_CROP_SHOWN).
 */
export function panelLayout({ panel, width, sizes, companion = null }) {
	const pose = panel.pose;
	const lay = (framing) => plan({ width, side: panel.side, pose, elements: sizes, framing: framing ?? panel.framing, companion });
	const first = lay();
	if (!pose || first.framing === "full") return { layout: first, pose };
	// Her face's size and the crop this panel would give any pose: the yardstick for how far out she may be framed.
	const reach = [...new Set([...USUAL, ...pose.framings])].filter((f) => f !== "full");
	const natural = plan({ width, side: panel.side, pose: Object.assign({}, pose, { framings: reach }), elements: sizes, framing: panel.framing, companion });
	const faceH = natural.face?.h ?? 0;
	const shown = pose.framings.includes("full") ? STANDING_CROP_SHOWN : GESTURE_SHOWN;
	const restricted = pose.framings.every((f) => f === "bust" || f === "waist");
	const seen = (layout) => (restricted ? pose.gestures.every((_, i) => gestureShown(layout, pose, i) >= shown) : gestureShown(layout, pose) >= shown);
	// A pose made for a clanker may frame her smaller to keep it in view: it is the point of the panel.
	const faceShare = pose.companion && companion ? COMPANION_FACE : GESTURE_FACE;
	// Such a pose counts only with the clanker in it, never with its hand on empty air and the clanker in its usual slot.
	const fits = (layout) => (layout.face?.h ?? 0) >= faceH * faceShare && seen(layout) && (faceShare !== COMPANION_FACE || layout.companion?.posed === true);
	if (fits(first)) return { layout: first, pose };
	const from = Math.max(0, USUAL.indexOf(natural.framing));
	for (const framing of USUAL.slice(from).filter((f) => pose.framings.includes(f) && f !== first.framing)) {
		const wider = lay(framing);
		if (fits(wider)) return { layout: wider, pose };
	}
	// Restricted activity and waist-only gestures need their low hands. When ordinary framing fails, contain her beside
	// the words (above them on a narrow panel).
	if (!panel.framing && !pose.special && restricted && pose.gestures.length > 0 && (pose.activity || pose.framings.every((f) => f === "waist"))) {
		const illustration = plan({ width, side: panel.side, pose, elements: sizes, illustration: true, companion });
		const shows = pose.activity ? illustration.face.h >= 48 : illustration.face.h >= READABLE_FACE && !illustration.metrics.stacked;
		if (shows && pose.gestures.every((_, i) => gestureShown(illustration, pose, i) >= 0.95)) return { layout: illustration, pose };
	}
	if (pose.special) return { layout: Object.assign({}, first, { cropped: gestureShown(first, pose) < GESTURE_SHOWN }), pose };
	// Too small to read: zoom in on her face, whatever crops the pose names for its gesture (Jon, 2026-11-08).
	if (!panel.framing && first.face.h < READABLE_FACE) return { layout: plan({ width, side: panel.side, pose, elements: sizes, zoom: true, companion }), pose };
	return { layout: first, pose };
}

/**
 * Which side June stands on: the other side from the panel before, unless the pose faces away from the text there and
 * may not be mirrored, in which case she takes the side where she faces in. Tall art may look out.
 */
export function chooseSide(previous, pose) {
	const preferred = previous === "left" ? "right" : "left";
	return standsOn(pose, preferred) ? preferred : preferred === "left" ? "right" : "left";
}

/** Whether `pose` stands on `side`: facing in, front, mirrorable, or tall art allowed to look out. */
export function standsOn(pose, side) {
	if (!pose || pose.mirror || pose.facing === "front" || pose.framings.includes("full")) return true;
	return side === "left" ? pose.facing === "right" : pose.facing === "left";
}

/** How far a clanker's balloon may cross into its square, a fraction of its size: its body leaves that much clear. */
const CLANKER_INSET = 0.1;

/**
 * The panel's proportions at `width`. From 480 px June stands beside the words, with less of the width as it narrows;
 * below that she is stacked: a band across the panel, what comes before her first balloon above it, and her words at
 * full width beneath it.
 */
export function metrics(width) {
	const stacked = width < 480;
	const pad = stacked ? 12 : 18;
	const artZone = stacked ? 0 : width * (width >= 700 ? 0.4 : 0.34);
	const overlap = stacked ? 0 : width * 0.05;
	const band = stacked ? Math.round(clamp(width * 0.44, 120, 190)) : 0;
	const textWidth = Math.floor(width - artZone + overlap - 2 * pad);
	// A worker's clanker: wide, it hovers at the outer edge of the words, its balloon beside it; stacked, in June's band
	// on her open side, its balloon above the band.
	// Its body, about 60% of its square, comes out about the size of June's head (Jon, 2026-12-11).
	const companion = stacked ? Math.round(clamp(band, 110, 190)) : Math.round(clamp(textWidth * 0.42, 120, 230));
	return {
		stacked,
		pad,
		gap: 12,
		artZone,
		overlap,
		band,
		// The words' column: everything except the art's side, plus a little overlap onto the art (never onto her face).
		textWidth,
		// The clanker's square, and how wide its balloon may be beside it.
		companion,
		// Its balloon may cross the clear margin of the clanker's square, and the tip of an arm (Jon, 2026-12-11: fine).
		workerWidth: stacked ? textWidth : textWidth - Math.round(companion * (1 - CLANKER_INSET)) - 12,
		// As wide as it may grow out over June's side, used when it then clears her head (plan; Jon, 2026-12-11).
		workerWide: stacked ? textWidth : width - 2 * pad - (companion - Math.round(companion * CLANKER_INSET)) - 12,
		minHeight: Math.round(clamp(width * 0.27, 140, 230)),
		// Past this the art stops growing with the panel and sits in an inset at the top instead.
		maxArt: Math.round(clamp(width * 0.62, 240, 480)),
	};
}



// The lane between June's face and the words, where balloon tails run.
const FACE_GAP = 26;
// How much of the art area's height her face fills, and where its centre sits, per framing. A close-up still keeps her
// hair and the top of her shoulders in frame, as a comic close-up does.
const FACE_SHARE = { "close-up": 0.6, head: 0.46, bust: 0.34, waist: 0.25, full: 0.15 };
const FACE_Y = { "close-up": 0.5, head: 0.44, bust: 0.38, waist: 0.3, full: 0.15 };
// How much of a tall panel her whole figure may fill, leaving some air above her hair.
const FULL_FIGURE_SHARE = 0.92;
// An illustration contains her to this many face heights below her face's centre: the waist-up view the art was framed for.
const ILLUSTRATION_BELOW_FACE = 2.5;
// How far a hip-cut drawing runs behind its desk's top edge, so the cut never shows.
const DESK_LIP = 6;
const DESKS = { desk: { top: "#b9946d", front: "#94714f" }, counter: { top: "#ece6da", front: "#d2cabb" } };

/** The desk (or, where she is in the kitchen or standing, a counter) across the bottom of a panel `height` tall. */
function deskFor(pose, height) {
	const h = Math.round(clamp(height * 0.1, 44, 72));
	const look = DESKS[["kitchen", "standing"].includes(pose.setting) ? "counter" : "desk"];
	return { y: height - h, h, top: look.top, front: look.front };
}

/** The framing for an art area `height` tall in a panel `width` wide, honouring a hint and what the pose supports. */
export function chooseFraming(width, height, pose, hint) {
	const allowed = pose?.framings ?? USUAL;
	if (hint && allowed.includes(hint)) return hint;
	// Against at least a desktop-ish width, so a phone-narrow strip does not read every panel as tall and pull back.
	const ratio = height / Math.max(width, 560);
	const want = ratio < 0.32 ? "close-up" : ratio < 0.45 ? "head" : ratio < 0.62 ? "bust" : ratio < 0.85 ? "waist" : "full";
	const order = [...FRAMINGS].sort((a, b) => Math.abs(FRAMINGS.indexOf(a) - FRAMINGS.indexOf(want)) - Math.abs(FRAMINGS.indexOf(b) - FRAMINGS.indexOf(want)));
	return order.find((f) => allowed.includes(f)) ?? want;
}

/** The face height that fits her whole figure, head to boots, into `area`. */
function fullHeightFit(pose, area) {
	return (area.h * FULL_FIGURE_SHARE) / ((feetOf(pose) - (pose.figure ? pose.figure.y : 0)) / pose.face.h);
}

/** The face height that keeps all of her on the outer side of her face inside `room`, Infinity without a drawn figure. */
function fullWidthFit(pose, side, room, mirror) {
	if (!pose.figure) return Infinity;
	const face = mirror ? 1 - pose.face.x - pose.face.w : pose.face.x;
	const left = mirror ? 1 - pose.figure.x - pose.figure.w : pose.figure.x;
	const outer = side === "left" ? face + pose.face.w - left : left + pose.figure.w - face;
	return outer > 0 ? (room / (outer * pose.width)) * pose.face.h * pose.height : Infinity;
}

/**
 * Frame a pose into `area` (x, y, w, h in panel coordinates) with June's face hugging `edge`, the x the words begin
 * (side left) or end (side right). Returns the image's rectangle, which may run past the area and is clipped to it, and
 * where her face and mouth land. `floor` is where her feet should reach, when that is below the area.
 */
export function frame(pose, area, side, edge, framing, mirror, floor = area.y + area.h) {
	const faceAspect = (pose.face.w * pose.width) / (pose.face.h * pose.height);
	let faceH = area.h * FACE_SHARE[framing];
	// Her face stays clear of the words, with a lane between for balloon tails, and inside the area.
	const room = side === "left" ? edge - area.x - FACE_GAP - 4 : area.x + area.w - edge - FACE_GAP - 4;
	// Drawn to her feet, she fits whole in the panel where it has room: tall enough for head to boots, and wide enough
	// for whatever of her lies on the outer side of her face. Only a panel too small for a readable face crops her.
	const fitted = framing === "full" ? Math.max(READABLE_FACE, Math.min(fullHeightFit(pose, area), fullWidthFit(pose, side, room, mirror))) : Infinity;
	const shrunk = fitted < faceH;
	faceH = Math.min(faceH, fitted);
	faceH = Math.min(faceH, (room * 0.98) / faceAspect, area.h - 8);
	let scale = faceH / (pose.face.h * pose.height);
	const fx = mirror ? 1 - pose.face.x - pose.face.w : pose.face.x;
	const mx = mirror ? 1 - pose.mouth.x : pose.mouth.x;
	const fcy = pose.face.y + pose.face.h / 2;
	// No floating torso: her drawn figure (to the image's bottom, or to `figure`'s when the manifest gives it) reaches the
	// area's bottom when the pose has body enough, growing a little if needed.
	const feet = feetOf(pose);
	const centerY = area.y + area.h * FACE_Y[framing];
	const reach = (floor - centerY) / (pose.height * Math.max(feet - fcy, 0.01));
	if (reach > scale && !shrunk) scale = Math.min(reach, scale * 1.35, ((room * 0.98) / faceAspect) / (pose.face.h * pose.height));
	const w = pose.width * scale;
	const h = pose.height * scale;
	const faceW = pose.face.w * w;
	faceH = pose.face.h * h;
	const centerX = side === "left" ? edge - FACE_GAP - faceW / 2 : edge + FACE_GAP + faceW / 2;
	const x = centerX - (fx + pose.face.w / 2) * w;
	let y = centerY - fcy * h;
	// Still short of the bottom: move her down to meet it, but never so far that her chin leaves the area.
	if (y + feet * h < area.y + area.h) y = Math.max(y, Math.min(area.y + area.h - feet * h, area.y + area.h - 4 - (pose.face.y + pose.face.h) * h));
	if (crownCut(pose) && y > area.y) y = area.y;
	const face = { x: x + fx * w, y: y + pose.face.y * h, w: faceW, h: faceH };
	return { image: { x, y, w, h }, face, mouth: { x: x + mx * w, y: y + pose.mouth.y * h } };
}

const TAIL_BASE = 22;
const TAIL_LEAN = (50 * Math.PI) / 180;
const NORMALS = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };

/** How far a ray from (x, y) along (ux, uy) travels before entering `box` grown by `margin`; Infinity if it misses. */
function entry(x, y, ux, uy, box, margin) {
	let near = 0;
	let far = Infinity;
	for (const [p, u, lo, hi] of [
		[x, ux, box.x - margin, box.x + box.w + margin],
		[y, uy, box.y - margin, box.y + box.h + margin],
	]) {
		if (Math.abs(u) < 1e-9) {
			if (p < lo || p > hi) return Infinity;
			continue;
		}
		const t1 = (lo - p) / u;
		const t2 = (hi - p) / u;
		near = Math.max(near, Math.min(t1, t2));
		far = Math.min(far, Math.max(t1, t2));
	}
	return near <= far ? near : Infinity;
}

/**
 * A balloon's tail toward June's mouth. It may leave the balloon's side facing her (when the side has a straight run) or
 * its top or bottom edge near her, whichever faces her mouth; beside her face the side is preferred, and otherwise the
 * candidate with the longer clear path wins. The tip stops short of her face and of every box in `obstacles`.
 * `stacked` (a narrow panel, her band above the words) allows only the top edge, under her mouth, so a balloon boxed
 * in from above goes without a tail rather than pointing out of the panel. Coordinates are relative to the balloon.
 */
export function aimTail(box, mouth, face, side, obstacles = [], stacked = false) {
	const r = Math.min(box.h / 2, 26);
	const straight = box.h - 2 * r;
	const beside = box.y < face.y + face.h && face.y < box.y + box.h;
	const candidates = [];
	// Stacked, she is above the words, never beside them: a side tail would point out of the panel.
	if (straight >= 12 && !stacked) {
		const base = Math.min(TAIL_BASE, straight - 2);
		const at = clamp(mouth.y - box.y, r + base / 2, box.h - r - base / 2);
		candidates.push({ edge: side, at, base, bx: side === "left" ? box.x : box.x + box.w, by: box.y + at });
	}
	// The top or bottom edge, near her side, when it has a straight run wide enough for a base, and only when her mouth
	// lies beyond it: an edge that does not face her would send its tail out of the panel, away from her.
	const across = box.w - 2 * r;
	const vertical = mouth.y >= box.y + box.h ? "bottom" : mouth.y <= box.y ? "top" : null;
	if (across >= 12 && vertical !== null) {
		const base = Math.min(TAIL_BASE, across - 2);
		// Stacked, the tail leaves the top under her mouth; otherwise near her side.
		const at = stacked ? clamp(mouth.x - box.x, r + base / 2, box.w - r - base / 2) : side === "left" ? r + base / 2 : box.w - r - base / 2;
		candidates.push({ edge: vertical, at, base, bx: box.x + at, by: vertical === "bottom" ? box.y + box.h : box.y });
	}
	// A balloon too small for any base has no tail; Balloon.qml keeps balloons above that size.
	if (candidates.length === 0) return null;
	let best = null;
	for (const c of candidates) {
		const dx = mouth.x - c.bx;
		const dy = mouth.y - c.by;
		const dist = Math.hypot(dx, dy) || 1;
		// A tail leans at most TAIL_LEAN from its edge's outward normal: past that it reads as a bent spike, so it
		// points as near her mouth as that allows.
		const normal = NORMALS[c.edge];
		const want = Math.atan2(dy / dist, dx / dist);
		const out = Math.atan2(normal[1], normal[0]);
		let lean = want - out;
		while (lean > Math.PI) lean -= 2 * Math.PI;
		while (lean < -Math.PI) lean += 2 * Math.PI;
		const angle = out + clamp(lean, -TAIL_LEAN, TAIL_LEAN);
		const ux = Math.cos(angle);
		const uy = Math.sin(angle);
		// Stop short of where the line enters her face box, or runs into another balloon.
		const blocked = Math.min(entry(c.bx, c.by, ux, uy, face, 8), ...obstacles.map((o) => entry(c.bx + ux, c.by + uy, ux, uy, o, 4)));
		// Less than this much clear room and the tail would sit on something: this edge cannot have one.
		if (blocked - 2 < 12) continue;
		const length = Math.min(blocked - 2, 46);
		const tail = { edge: c.edge, at: c.at, base: c.base, tip: { x: c.bx + ux * length - box.x, y: c.by + uy * length - box.y }, length, lean: Math.abs(lean) };
		// Beside her face the side facing her wins; otherwise the edge that needs the least bending, then the longer tail.
		const preferred = beside && c.edge === side;
		const better = best === null || preferred || (!(beside && best.edge === side) && (tail.lean < best.lean - 0.2 || (Math.abs(tail.lean - best.lean) <= 0.2 && length > best.length + 4)));
		if (better) best = tail;
	}
	// Every edge is boxed in: no tail is better than one drawn over another balloon.
	if (best === null) return null;
	delete best.length;
	delete best.lean;
	return best;
}

// A thought trail's circles: how far along the trail each sits, and its diameter, as Panel.qml draws them.
export const TRAIL = [
	{ at: 14, size: 13 },
	{ at: 30, size: 8 },
];

/**
 * Where a thought cloud's trail of circles starts, relative to the cloud, and the unit direction it drifts: from the
 * cloud's corner nearest her face, toward her face, skipping a corner whose circles would land on one of `obstacles`.
 * Null when every corner is boxed in: the cloud alone still reads as a thought.
 */
export function aimTrail(box, face, obstacles = []) {
	const cx = face.x + face.w / 2;
	const cy = face.y + face.h / 2;
	const corners = [
		[box.x + 18, box.y + 6],
		[box.x + box.w - 18, box.y + 6],
		[box.x + 18, box.y + box.h - 6],
		[box.x + box.w - 18, box.y + box.h - 6],
	].sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
	const hits = (x, y, r) => obstacles.some((o) => x + r > o.x - 2 && x - r < o.x + o.w + 2 && y + r > o.y - 2 && y - r < o.y + o.h + 2);
	for (const [x, y] of corners) {
		const dist = Math.hypot(cx - x, cy - y) || 1;
		const dx = (cx - x) / dist;
		const dy = (cy - y) / dist;
		if (TRAIL.some((c) => hits(x + dx * c.at, y + dy * c.at, c.size / 2))) continue;
		// A trail leaves the cloud: from a far corner it would cross the cloud itself.
		const last = TRAIL[TRAIL.length - 1];
		const ex = x + dx * last.at;
		const ey = y + dy * last.at;
		if (ex > box.x && ex < box.x + box.w && ey > box.y && ey < box.y + box.h) continue;
		return { x: x - box.x, y: y - box.y, dx, dy };
	}
	return null;
}

/**
 * Lay out one panel. `elements` are in reading order with their measured sizes: `user` (the user's notes, set to the
 * outer edge, away from June), `june` (her balloons, toward her, staggered), `thought`, `chip` (one tool, above the
 * balloon after it), `card` (several tools, beside the next balloon when both fit), and `burst`. The panel's height
 * follows the words; the art is framed into it, or into an inset at the top when the words run long.
 */
export function plan(args) {
	// A pose made for a clanker (=companion=) puts it where her hand or look is: kept when it comes out in view, clear
	// enough of the words; otherwise the clanker takes its usual slot.
	const narrow = planOnce(args);
	if (args.companion && args.pose?.companion) {
		// As tall as the panel would be with the clanker in its own slot, so she is drawn as large.
		const posed = planOnce(Object.assign({}, args, { posed: true, atLeast: narrow.height }));
		if (posedFits(posed)) return posed;
		// Words on it: within their column's slack, they keep clear of its body. Her framing stays as it was.
		const c = posed.companion;
		if (c && c.posed) {
			const clear = args.side === "left" ? c.body.x + c.body.w + posed.metrics.gap : c.body.x - posed.metrics.gap;
			const moved = planOnce(Object.assign({}, args, { posed: true, atLeast: narrow.height, clear }));
			if (posedFits(moved)) return moved;
		}
	}
	// A worker's balloon measured at metrics' workerWide too (`wide`, { w, h }) stretches out over June's side when the
	// panel has room, as a printout would: when it then clears her head, the marks above it and her hands. Otherwise,
	// as when her head is up beside it, it keeps to the words' column.
	const i = args.companion ? args.elements.findIndex((e) => e.kind === "worker" && e.wide) : -1;
	if (i < 0 || narrow.metrics.stacked || !narrow.face || args.elements[i].wide.h >= args.elements[i].h) return narrow;
	const elements = args.elements.map((e, j) => (j === i ? Object.assign({}, e, e.wide) : e));
	const wide = planOnce(Object.assign({}, args, { elements, wideWorker: true }));
	const box = wide.elements[i];
	const f = wide.face;
	if (!f || !wide.companion) return narrow;
	const head = { x: f.x - f.w * 0.3, y: f.y - f.h * 0.5, w: f.w * 1.6, h: f.h * 1.5 };
	const clear = (r) => box.y + box.h + wide.metrics.gap <= r.y || box.x >= r.x + r.w || box.x + box.w <= r.x;
	const art = wide.art;
	const hands = art ? (args.pose.gestures ?? []).map((g) => ({ x: art.x + (wide.mirror ? 1 - g.box.x - g.box.w : g.box.x) * art.w, y: art.y + g.box.y * art.h, w: g.box.w * art.w, h: g.box.h * art.h })) : [];
	const ok = clear(head) && wide.marks.every(clear) && hands.every(clear) && !(wide.clip.inset && !clear(wide.clip));
	return ok ? wide : narrow;
}

/** Whether a posed clanker (plan) shows: its body in her clip and the panel, little of it under words. */
function posedFits(l) {
	const c = l.companion;
	if (!c || !c.posed) return false;
	const within = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
	const view = { x: Math.max(0, l.clip.x), y: Math.max(0, l.clip.y), w: Math.min(l.width, l.clip.x + l.clip.w) - Math.max(0, l.clip.x), h: Math.min(l.height, l.clip.y + l.clip.h) - Math.max(0, l.clip.y) };
	if (within(c.body, view) < 0.9 * c.body.w * c.body.h) return false;
	const covered = l.elements.filter(Boolean).reduce((sum, e) => sum + within(c.body, e), 0);
	return covered <= 0.25 * c.body.w * c.body.h;
}

function planOnce({ width, side, pose, elements, framing: hint, mirror: allowMirror = true, illustration = false, zoom = false, companion = null, wideWorker = false, posed = false, atLeast = 0, clear = null }) {
	const m = metrics(width);
	// A worker's clanker: its square, and its eye and body as fractions of it (clankerArt), placed with its balloon.
	const pal = { size: m.companion, balloonWidth: wideWorker ? m.workerWide : m.workerWidth };
	const eyeAt = companion && companion.eye ? companion.eye : [0.5, 0.44];
	const bodyAt = companion && companion.body ? companion.body : [0.2, 0.18, 0.6, 0.6];
	let mate = null;
	const column = m.artZone - m.overlap + m.pad - m.gap - 4;
	if (illustration && pose && !m.stacked && column * pose.height / pose.width * pose.face.h < 48) {
		m.stacked = true;
		m.textWidth = width - 2 * m.pad;
	}
	const textLeft = side === "left" && !m.stacked ? m.artZone - m.overlap + m.pad : m.pad;
	const textRight = textLeft + m.textWidth;
	// Keep the complete measured canvas in its own space. This does not invent a full-body framing or change face
	// measurements. The narrow band grows; the wide text column keeps its measured width and position.
	const room = m.stacked ? width - 8 : (side === "left" ? textLeft : width - textRight) - m.gap - 4;
	// How much of the canvas to contain: down to her waist. Ingest keeps whatever is drawn below that, which runs on
	// past this window rather than making her smaller.
	const contained = pose ? Math.min(1, pose.face.y + pose.face.h * (0.5 + ILLUSTRATION_BELOW_FACE)) : 1;
	const windowRatio = pose ? contained * pose.height / pose.width : 1;
	const imageH = illustration && pose ? Math.min(m.maxArt, room * windowRatio) : 0;
	const imageW = pose ? imageH / windowRatio : 0;
	if (imageH && m.stacked) m.band = Math.ceil(imageH + 8);
	const placed = [];
	// Stacked, everything before her first balloon (the user's note, the tools she ran, her thought) sits above her
	// band, and her words below it, so the panel reads in order and her balloon is right under her, its tail up to
	// her mouth.
	let bandTop = m.stacked && elements.length > 0 && elements[0].kind !== "june" ? -1 : 0;
	let y = bandTop === 0 ? m.band + m.pad : m.pad;
	const placeBand = () => {
		bandTop = Math.round(y - m.gap + m.pad);
		y = bandTop + m.band + m.pad;
	};
	let stagger = 0;
	for (let i = 0; i < elements.length; i++) {
		const e = elements[i];
		if (bandTop < 0 && e.kind === "june") placeBand();
		const w = Math.min(e.w, m.textWidth);
		const outer = (width) => (side === "left" ? textRight - width : textLeft);
		const inner = (width, shift) => (side === "left" ? textLeft + shift : textRight - width - shift);
		if (!m.stacked && e.kind === "card" && elements[i + 1]?.kind === "june" && w + m.gap + Math.min(elements[i + 1].w, m.textWidth) <= m.textWidth) {
			// A status card and the balloon after it share a row: the card outside, the balloon toward June. Never when
			// stacked, where the card goes above her band and the balloon under it.
			const next = elements[i + 1];
			const nw = Math.min(next.w, m.textWidth);
			placed.push({ x: outer(w), y, w, h: e.h });
			placed.push({ x: inner(nw, 0), y, w: nw, h: next.h, june: true });
			y += Math.max(e.h, next.h) + m.gap;
			i++;
			continue;
		}
		if (e.kind === "worker" && companion && !m.stacked && !posed) {
			// Its clanker at the outer edge of the words, facing in, its balloon beside it toward June, level with its eye.
			const size = pal.size;
			const bw = Math.min(e.w, pal.balloonWidth);
			const cx = side === "left" ? textRight - size : textLeft;
			const inset = Math.round(size * CLANKER_INSET);
			const bx = side === "left" ? cx + inset - m.gap - bw : cx + size - inset + m.gap;
			const by = y + Math.max(0, size * eyeAt[1] - e.h / 2);
			const cy = y + Math.max(0, e.h / 2 - size * eyeAt[1]);
			mate = { x: cx, y: cy, size, index: placed.length };
			placed.push({ x: bx, y: by, w: bw, h: e.h, worker: true });
			// Below its body; the next words may cover the tips of its claws and what they hold (Jon, 2026-12-11: fine).
			y = Math.max(by + e.h, cy + size * 0.74) + m.gap;
			continue;
		}
		let x;
		// Posed, its clanker is beside her: its balloon starts at her side of the words, so its tail reaches it.
		if (e.kind === "worker" && posed) x = inner(w, 0);
		else if (e.kind === "user" || e.kind === "card" || e.kind === "worker") x = outer(w);
		else if (e.kind === "burst") x = textLeft + (m.textWidth - w) / 2;
		else {
			const shift = e.kind === "thought" ? 30 : e.kind === "june" ? stagger : 0;
			x = inner(w, Math.min(shift, m.textWidth - w));
			if (e.kind === "june") stagger = stagger === 0 ? 22 : 0;
		}
		// Posed, the words keep clear of its clanker's body (`clear`, an edge) as far as their column allows.
		if (clear !== null && e.kind !== "burst") x = side === "left" ? Math.max(x, Math.min(clear, textRight - w)) : Math.min(x, Math.max(clear - w, textLeft));
		placed.push({ x, y, w, h: e.h, june: e.kind === "june", thought: e.kind === "thought", worker: e.kind === "worker" });
		// Without its art (a set from before the clankers), its balloon stands alone at the outer edge, as a note does.
		if (e.kind === "worker" && companion) mate = { x: 0, y: 0, size: pal.size, index: placed.length - 1, stacked: true };
		y += e.h + (e.kind === "chip" ? 6 : m.gap);
	}
	// No balloon yet (her answer has not begun): the band closes the panel.
	const bandLast = bandTop < 0;
	if (bandLast) placeBand();
	const contentBottom = placed.length > 0 && !bandLast ? y - m.gap : m.pad;
	const height = Math.round(m.stacked ? (bandLast ? bandTop + m.band : Math.max(bandTop + m.band + 60, contentBottom + m.pad + 6)) : Math.max(m.minHeight, atLeast, contentBottom + m.pad + 6, imageH + 8));

	let art = null;
	let clip = { x: 0, y: 0, w: width, h: height, inset: false };
	// In a stacked panel, the band she is framed in; her clip reaches past it, up to the top and down behind her first balloon.
	let band = null;
	let desk = null;
	let face = null;
	let mouth = null;
	let framing = null;
	let mirror = false;
	if (pose) {
		mirror = allowMirror && pose.mirror && ((side === "left" && pose.facing === "left") || (side === "right" && pose.facing === "right"));
		const tall = !m.stacked && height > m.maxArt + m.pad;
		const edgeOf = (area) => (m.stacked ? (side === "left" ? width * 0.62 : width * 0.38) : side === "left" ? Math.min(textLeft, area.x + area.w) : Math.max(textRight, area.x));
		let framed = null;
		if (imageH) {
			framing = pose.framings.includes("waist") ? "waist" : "bust";
			const edge = crownCut(pose) ? 0 : 4;
			clip = { x: side === "left" ? 4 : width - imageW - 4, y: (m.stacked ? bandTop : 0) + edge, w: imageW, h: imageH, inset: false };
			const artH = imageH / contained;
			const drawnTo = clip.y + feetOf(pose) * artH;
			if (m.stacked) {
				band = { y: bandTop, h: m.band };
				// Her body runs on behind her first balloon, as it does in a band, rather than stopping in the gap above it.
				const under = placed.find((e) => e.y >= bandTop + m.band);
				if (under) clip.h = Math.max(clip.h, Math.min(under.y + under.h, drawnTo) - clip.y);
			} else if (drawnTo >= height - 1) clip.h = height - clip.y;
			else if (height > clip.y + imageH + m.pad) {
				// A drawing that ends above the panel's bottom would float: it goes behind a desk at the bottom, or into a
				// framed inset when its cut crown has to stay on the top edge.
				if (crownCut(pose)) clip.inset = true;
				else {
					desk = deskFor(pose, height);
					clip.y = Math.max(clip.y, desk.y - imageH);
					clip.h = desk.y - clip.y;
				}
			}
			const fx = mirror ? 1 - pose.face.x - pose.face.w : pose.face.x;
			const mx = mirror ? 1 - pose.mouth.x : pose.mouth.x;
			framed = {
				image: { x: clip.x, y: clip.y, w: imageW, h: artH },
				face: { x: clip.x + fx * imageW, y: clip.y + pose.face.y * artH, w: pose.face.w * imageW, h: pose.face.h * artH },
				mouth: { x: clip.x + mx * imageW, y: clip.y + pose.mouth.y * artH },
			};
		} else if (tall && pose.framings.includes("full")) {
			// Long words and a pose drawn to her feet: she stands on the panel's floor, however tall the panel is.
			framing = "full";
			framed = frame(pose, clip, side, edgeOf(clip), framing, mirror);
		}
		if (framed === null) {
			let area = null;
			if (m.stacked) {
				// A band across the panel, under any opening notes: her face toward the middle, the rest of her running off
				// her side.
				clip = { x: 0, y: bandTop, w: width, h: m.band, inset: false };
				band = { y: bandTop, h: m.band };
			} else if (tall && !crownCut(pose)) {
				// Long words and a drawing that ends at her hips: she stands behind a desk at the bottom of the panel.
				desk = deskFor(pose, height);
				const h = Math.min(m.maxArt, desk.y + DESK_LIP - m.pad);
				area = { x: 0, y: desk.y + DESK_LIP - h, w: width, h };
				clip = { x: 0, y: 0, w: width, h: desk.y, inset: false };
			} else if (tall) {
				// A crown the drawing cuts must meet an edge, so that art keeps an inset at the top of her side.
				const w = Math.round(side === "left" ? textLeft - m.pad - 6 : width - textRight - m.pad - 6);
				clip = { x: side === "left" ? m.pad : width - m.pad - w, y: m.pad, w, h: Math.round(Math.min(m.maxArt * 0.75, w * 1.25)), inset: true };
			}
			// A pose's named crops keep its gesture in view; a phone's band, or a zoom, goes in on her face regardless.
			const kept = pose.framings.filter((f) => f !== "full");
			const zoomed = (m.stacked || zoom) && !pose.special ? USUAL : kept;
			framing = chooseFraming(width, (area ?? clip).h, Object.assign({}, pose, { framings: zoomed.length > 0 ? zoomed : USUAL }), m.stacked ? (hint ?? "close-up") : hint);
			// On a phone, art drawn to her feet stands on the panel's floor, behind the words below her band.
			const drawnToFeet = m.stacked && pose.framings.includes("full");
			framed = frame(pose, area ?? clip, side, edgeOf(area ?? clip), framing, mirror, drawnToFeet && ["close-up", "head"].includes(framing) ? height : undefined);
			// Framed in her band, but seen on down behind her first balloon under it, so her body runs on behind the words
			// rather than stopping at a gap above them, and up to the panel's top behind any notes over the band, so her hair
			// is cut only where the panel ends, never flat along the band's edge.
			if (m.stacked) {
				const under = placed.find((e) => e.y >= bandTop + m.band);
				const bottom = drawnToFeet ? height : under ? Math.min(height, under.y + under.h) : bandTop + m.band;
				clip = Object.assign({}, clip, { y: 0, h: bottom });
			}
		}
		art = framed.image;
		face = framed.face;
		mouth = framed.mouth;
		// Posed beside the words: she slides out, her far side cropped, until the clanker's box clears them, never so far
		// that her face leaves the panel.
		if (posed && pose.companion && !m.stacked && !imageH && companion) {
			const b = pose.companion;
			const left = art.x + (mirror ? 1 - b.x - b.w : b.x) * art.w;
			const over = side === "left" ? left + b.w * art.w - (textLeft - m.gap) : textRight + m.gap - left;
			const room = side === "left" ? face.x - m.pad : width - m.pad - face.x - face.w;
			const d = Math.max(0, Math.min(over, room)) * (side === "left" ? -1 : 1);
			if (d !== 0) {
				art = Object.assign({}, art, { x: art.x + d });
				face = Object.assign({}, face, { x: face.x + d });
				mouth = Object.assign({}, mouth, { x: mouth.x + d });
			}
		}
	}

	const out = placed.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), w: p.w, h: p.h }));
	// The worker's clanker, facing June: stacked, it hovers in her band on her open side, under its balloon.
	let mateOut = null;
	if (mate) {
		let size = mate.size;
		let cx = m.stacked ? (side === "left" ? width - m.pad - size : m.pad) : mate.x;
		let cy = m.stacked ? bandTop + Math.round((m.band - size) / 2) : mate.y;
		const there = posed && art && pose && pose.companion;
		if (there) {
			// Posed: the largest square in the pose's box, mirrored with her.
			const b = pose.companion;
			const bx = art.x + (mirror ? 1 - b.x - b.w : b.x) * art.w;
			const by = art.y + b.y * art.h;
			const bw = b.w * art.w;
			const bh = b.h * art.h;
			size = Math.round(Math.min(bw, bh));
			cx = bx + (bw - size) / 2;
			cy = by + (bh - size) / 2;
		}
		// Facing June from whichever side of her face it is on.
		const right = face ? cx + size / 2 > face.x + face.w / 2 : side === "left";
		const turned = right === ((companion && companion.facing) !== "left");
		const fx = (f, w) => (turned ? 1 - f - w : f);
		const eye = { x: cx + fx(eyeAt[0], 0) * size, y: cy + eyeAt[1] * size };
		const body = { x: cx + fx(bodyAt[0], bodyAt[2]) * size, y: cy + bodyAt[1] * size, w: bodyAt[2] * size, h: bodyAt[3] * size };
		const marks = [];
		const markSize = Math.round(clamp(size * 0.3, 22, 40));
		for (const [i, kind] of ((companion && companion.marks) || []).slice(0, 1).entries()) {
			// Above its body on the outside, away from June.
			const mx = right ? body.x + body.w - markSize * (0.35 - i) : body.x - markSize * (0.65 + i);
			marks.push({ kind, size: markSize, x: Math.round(clamp(mx, 2, width - markSize - 2)), y: Math.round(Math.max(2, body.y - markSize * 0.45)) });
		}
		// Its sound effect, lettered by its head on the side away from June, tilted, kept in the panel.
		const outward = right ? 1 : -1;
		const soundSize = Math.round(clamp(size * 0.24, 26, 40));
		let sound = null;
		if (companion && companion.sound) {
			// Lettered about half an em a character; kept clear of its antenna's ball (art/clankers.mjs: centred, 0.115
			// down its square), which a panel's edge would otherwise push the word onto. Pushed in, it rises over the ball.
			// At the panel's top it cannot rise, so it letters smaller between the ball and the edge.
			let letter = soundSize;
			const halfOf = (size) => companion.sound.length * size * 0.27 + 4;
			const ball = { x: cx + size * 0.5, y: cy + size * 0.115, r: size * 0.06 };
			let half = halfOf(letter);
			let x = clamp(eye.x + outward * size * 0.36, half + 6, width - half - 6);
			let y = Math.max(letter * 0.7, cy + size * 0.08);
			const onBall = (x, y) => Math.abs(x - ball.x) < half + ball.r && Math.abs(y - ball.y) < letter * 0.5 + ball.r;
			// Posed, the words are on its far side from her: it letters over its antenna instead.
			if (there) {
				x = clamp(ball.x, half + 6, width - half - 6);
				y = Math.max(letter * 0.55, ball.y - ball.r - letter * 0.5 - 4);
			}
			if (onBall(x, y)) y = Math.max(letter * 0.55, ball.y - ball.r - letter * 0.5 - 2);
			if (onBall(x, y)) {
				const room = outward > 0 ? width - 4 - (ball.x + ball.r) : ball.x - ball.r - 4;
				letter = Math.round(clamp((room / 2 - 4) / (companion.sound.length * 0.27), 18, letter));
				half = halfOf(letter);
				x = outward > 0 ? Math.min(width - half - 2, ball.x + ball.r + half) : Math.max(half + 2, ball.x - ball.r - half);
				y = Math.max(letter * 0.7, cy + size * 0.08);
			}
			sound = { text: companion.sound, size: letter, angle: -10 * outward, x: Math.round(x), y: Math.round(y) };
		}
		mateOut = { x: Math.round(cx), y: Math.round(cy), size, mirror: turned, eye: { x: Math.round(eye.x), y: Math.round(eye.y) }, body, marks, sound };
		if (there) mateOut.posed = true;
		const i = mate.index;
		out[i].tail = aimTail(out[i], eye, body, eye.x > out[i].x + out[i].w / 2 ? "right" : "left", out.filter((_, j) => j !== i), m.stacked);
	}
	// What her hands are doing (the pose's gestures, as gestureShown places them) is no place for a tail: a tail across
	// the mug she holds hides the action the art is for. A gesture at her mouth, such as a sip, cannot be avoided, and
	// stays open to tails.
	const held = art && mouth
		? (pose.gestures ?? [])
				// The clanker's own box is not a hand: its body, where it is drawn, is already in a tail's way.
				.filter((g) => g.name !== "companion")
				.map((g) => ({ x: art.x + (mirror ? 1 - g.box.x - g.box.w : g.box.x) * art.w, y: art.y + g.box.y * art.h, w: g.box.w * art.w, h: g.box.h * art.h }))
				.filter((g) => !(mouth.x >= g.x && mouth.x <= g.x + g.w && mouth.y >= g.y && mouth.y <= g.y + g.h))
		: [];
	if (mouth) {
		// Consecutive balloons are one speech: each beside her face gets its own tail; otherwise only the one nearest her
		// mouth does, so tails never stack up across a run of balloons.
		const beside = (b) => b.y < face.y + face.h && face.y < b.y + b.h;
		const distance = (b) => (mouth.y < b.y ? b.y - mouth.y : mouth.y > b.y + b.h ? mouth.y - b.y - b.h : 0);
		let run = [];
		const close = () => {
			const tailed = run.some((i) => beside(out[i])) ? run.filter((i) => beside(out[i])) : run.length > 0 ? [run.reduce((a, b) => (distance(out[b]) < distance(out[a]) ? b : a))] : [];
			for (const i of tailed) out[i].tail = aimTail(out[i], mouth, face, side, [...out.filter((_, j) => j !== i), ...held, ...(mateOut ? [mateOut.body] : [])], m.stacked);
			run = [];
		};
		// Tool chips, status cards, and thoughts are narration inside her speech, so they do not end a run; the user's
		// notes and bursts do.
		placed.forEach((p, i) => {
			if (p.june) run.push(i);
			else if (["user", "burst", "worker"].includes(elements[i]?.kind)) close();
		});
		close();
	}
	for (const [i, p] of placed.entries()) if (p.thought && face) out[i].trail = aimTrail(out[i], face, out.filter((_, j) => j !== i));

	const marks = [];
	if (pose && face) {
		const size = Math.round(clamp(face.h * 0.34, 26, 64));
		for (const [i, kind] of pose.marks.slice(0, 2).entries()) {
			// Above her head on the outside, away from the words.
			const x = side === "left" ? face.x - size * (0.4 + i * 0.9) : face.x + face.w - size * (0.6 - i * 0.9);
			marks.push({ kind, size, x: Math.round(clamp(x, clip.x + 2, clip.x + clip.w - size - 2)), y: Math.round(clamp(face.y - size * 0.55, clip.y + 2, clip.y + clip.h - size - 2)) });
		}
	}

	return { width, height, side, framing, mirror, clip, band, desk, art, face, mouth, elements: out, marks, companion: mateOut, metrics: m, illustration: imageH > 0 };
}

/**
 * A clanker's balloon and its tail as one SVG outline, the clunky counterpart of balloonPath: a box `w` by `h` with
 * chamfered corners and zigzag top and bottom edges, and a tail kinked like a lightning bolt, its base `base` wide
 * centred `at` along `edge`, ending at `tip`. The teeth bite inward, so the outline stays inside the box.
 */
export function clankerBalloonPath(w, h, tail) {
	const c = 9;
	const tooth = 4;
	const step = 7;
	const r = (n) => Math.round(n * 10) / 10;
	const pts = [];
	const edges = [
		{ name: "top", from: [c, 0], to: [w - c, 0], out: [0, -1], zig: true },
		{ name: "right", from: [w, c], to: [w, h - c], out: [1, 0], zig: false },
		{ name: "bottom", from: [w - c, h], to: [c, h], out: [0, 1], zig: true },
		{ name: "left", from: [0, h - c], to: [0, c], out: [-1, 0], zig: false },
	];
	for (const e of edges) {
		const horizontal = e.from[1] === e.to[1];
		const a = horizontal ? e.from[0] : e.from[1];
		const b = horizontal ? e.to[0] : e.to[1];
		const fixed = horizontal ? e.from[1] : e.from[0];
		const point = (s, inward) => (horizontal ? [s, fixed - e.out[1] * inward] : [fixed - e.out[0] * inward, s]);
		const t = tail && tail.edge === e.name ? tail : null;
		const dir = b > a ? 1 : -1;
		const lo = t ? t.at - t.base / 2 : 0;
		const hi = t ? t.at + t.base / 2 : 0;
		let pending = t !== null;
		const bolt = () => {
			// Base start and end in the order the outline runs, a kink on each side of the tail, both the same way.
			const A = point(dir > 0 ? lo : hi, 0);
			const B = point(dir > 0 ? hi : lo, 0);
			const T = [t.tip.x, t.tip.y];
			const half = t.base / 2;
			const u = [(B[0] - A[0]) / (2 * half), (B[1] - A[1]) / (2 * half)];
			const along = (P, f) => [P[0] + (T[0] - P[0]) * f + u[0] * half, P[1] + (T[1] - P[1]) * f + u[1] * half];
			pts.push(A, along(A, 0.55), T, along(B, 0.45), B);
			pending = false;
		};
		pts.push(point(a, 0));
		const n = e.zig ? Math.max(2, 2 * Math.round(Math.abs(b - a) / (2 * step))) : 1;
		for (let k = 1; k <= n; k++) {
			const s = a + ((b - a) * k) / n;
			const inside = t !== null && s > lo && s < hi;
			if (inside) {
				if (pending) bolt();
				continue;
			}
			if (pending && (dir > 0 ? s >= hi : s <= lo)) bolt();
			pts.push(point(s, e.zig && k < n && k % 2 === 1 ? tooth : 0));
		}
	}
	return "M " + pts.map((p) => `${r(p[0])} ${r(p[1])}`).join(" L ") + " Z";
}

/**
 * The printout a clanker's balloon is on in the light look (Jon, 2026-12-11: it read as dot-matrix paper, so lean in):
 * tractor-feed holes down both sides behind dashed perforations at `margin`, and green-bar stripes two lines deep,
 * aligned to its words, which start at `top` with lines `line` apart. All inside the balloon's outline.
 */
export function clankerPaper(w, h, top, line) {
	const margin = 16;
	const holes = [];
	for (let y = 14; y <= h - 12; y += 13) holes.push({ x: 8, y }, { x: w - 8, y });
	const stripes = [];
	const band = 2 * line;
	if (band > 0) {
		for (let k = Math.floor((5 - top) / band); top + k * band < h - 5; k++) {
			if (((k % 2) + 2) % 2 !== 1) continue;
			const y0 = Math.max(5, top + k * band);
			const y1 = Math.min(h - 5, top + (k + 1) * band);
			if (y1 > y0) stripes.push({ x: margin, y: Math.round(y0 * 10) / 10, w: w - 2 * margin, h: Math.round((y1 - y0) * 10) / 10 });
		}
	}
	return { margin, hole: 3.2, holes, stripes, perforations: `M ${margin - 0.5} 5 L ${margin - 0.5} ${h - 5} M ${w - margin + 0.5} 5 L ${w - margin + 0.5} ${h - 5}` };
}

/**
 * A June balloon and its tail as one SVG outline, so the tail joins without a seam: a rounded rectangle `w` by `h`
 * from the origin, the tail's base `base` wide centred `at` along `edge` (top, right, bottom, or left), ending at `tip`.
 */
export function balloonPath(w, h, tail) {
	const r = Math.min(h / 2, 26);
	const n = (v) => Math.round(v * 10) / 10;
	const arc = (x, y) => `A ${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y)}`;
	const t = tail ?? null;
	const tip = t ? `L ${n(t.tip.x)} ${n(t.tip.y)}` : "";
	let d = `M ${n(r)} 0`;
	d += t?.edge === "top" ? ` H ${n(t.at - t.base / 2)} ${tip} L ${n(t.at + t.base / 2)} 0` : "";
	d += ` H ${n(w - r)} ${arc(w, r)}`;
	d += t?.edge === "right" ? ` V ${n(t.at - t.base / 2)} ${tip} L ${n(w)} ${n(t.at + t.base / 2)}` : "";
	d += ` V ${n(h - r)} ${arc(w - r, h)}`;
	d += t?.edge === "bottom" ? ` H ${n(t.at + t.base / 2)} ${tip} L ${n(t.at - t.base / 2)} ${n(h)}` : "";
	d += ` H ${n(r)} ${arc(0, h - r)}`;
	d += t?.edge === "left" ? ` V ${n(t.at + t.base / 2)} ${tip} L 0 ${n(t.at - t.base / 2)}` : "";
	d += ` V ${n(r)} ${arc(r, 0)} Z`;
	return d;
}

/**
 * A thought bubble's outline: a cloud of shallow scallops around a `w` by `h` box. Neighbouring points about
 * `2 × bump` apart sit on a rectangle inset by `depth`, and each scallop is an arc bulging `depth` past its chord, so
 * the cloud never leaves the box. A depth well under the spacing keeps it subtle rather than poofy.
 */
export function cloudPath(w, h, bump = 14, depth = bump) {
	const n = (v) => Math.round(v * 10) / 10;
	const points = [];
	const edge = (x0, y0, x1, y1) => {
		// Rounded up, so no bump is wider than the margin it bulges into.
		const count = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (bump * 2)));
		for (let i = 0; i < count; i++) points.push([x0 + ((x1 - x0) * i) / count, y0 + ((y1 - y0) * i) / count]);
	};
	const b = depth;
	edge(b, b, w - b, b);
	edge(w - b, b, w - b, h - b);
	edge(w - b, h - b, b, h - b);
	edge(b, h - b, b, b);
	let d = `M ${n(points[0][0])} ${n(points[0][1])}`;
	for (let i = 1; i <= points.length; i++) {
		const [x0, y0] = points[i - 1];
		const [x1, y1] = points[i % points.length];
		// The circle through both points whose arc rises `depth` above the chord: r = (c²/4 + depth²) / 2·depth.
		const half = Math.hypot(x1 - x0, y1 - y0) / 2;
		const rise = Math.min(depth, half);
		const r = Math.max((half * half + rise * rise) / (2 * rise), 1);
		d += ` A ${n(r)} ${n(r)} 0 0 1 ${n(x1)} ${n(y1)}`;
	}
	return `${d} Z`;
}

/** A burst balloon's outline: a rectangle `w` by `h` whose edges zigzag out by `spike`, about every `step` pixels. */
export function jagged(w, h, spike, step = 24) {
	const n = (v) => Math.round(v * 10) / 10;
	const points = [];
	const edge = (x0, y0, x1, y1, ox, oy) => {
		const teeth = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / (2 * step)));
		for (let i = 0; i < 2 * teeth; i++) {
			const t = i / (2 * teeth);
			const out = i % 2 === 1 ? spike : 0;
			points.push(`${n(x0 + (x1 - x0) * t + ox * out)} ${n(y0 + (y1 - y0) * t + oy * out)}`);
		}
	};
	const s = spike;
	edge(s, s, w - s, s, 0, -1);
	edge(w - s, s, w - s, h - s, 1, 0);
	edge(w - s, h - s, s, h - s, 0, 1);
	edge(s, h - s, s, s, -1, 0);
	return `M ${points.join(" L ")} Z`;
}
