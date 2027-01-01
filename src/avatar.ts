// The avatar's two signals: an expression chosen for character from a fixed vocabulary, and an activity derived from
// runtime state. An avatar set is a directory holding manifest.json and its images; templates/avatar/ is the base set.
// See docs/interfaces.org, "Avatar", for what each name is grounded in.

export type Frequency = "common" | "occasional" | "rare";

/** Each expression's meaning, how often it should appear, and the name to show when a set has no image for it. */
export const EXPRESSIONS = {
	idle: { meaning: "composed and attentive; a plain reply with no feeling to show", frequency: "common" },
	warm: { meaning: "a sincere, open smile", frequency: "common", fallback: "idle" },
	wry: { meaning: "a dry half-smile; cheek or affectionate teasing", frequency: "common", fallback: "idle" },
	curious: { meaning: "interested, a little head tilt; asking or looking into something", frequency: "common", fallback: "idle" },
	skeptical: { meaning: "one eyebrow up; unconvinced by a claim or an idea", frequency: "common", fallback: "wry" },
	determined: { meaning: "chin up, taking charge; an attitude, not a sign that work is running", frequency: "common", fallback: "idle" },
	serious: { meaning: "level and plain, no smile; bad news or a matter that drops the teasing", frequency: "common", fallback: "idle" },
	gentle: { meaning: "soft and kind; the user is worried, tired, or upset", frequency: "common", fallback: "warm" },
	smug: { meaning: "pleased with herself; something went right or she was right", frequency: "occasional", fallback: "wry" },
	exasperated: { meaning: "an eye roll; a worker or a plan went sideways", frequency: "occasional", fallback: "skeptical" },
	laughing: { meaning: "laughing at something genuinely funny", frequency: "occasional", fallback: "wry" },
	surprised: { meaning: "caught off guard by something unexpected, good or bad", frequency: "occasional", fallback: "curious" },
	confused: { meaning: "not following; something does not add up", frequency: "occasional", fallback: "curious" },
	indignant: { meaning: "a brief theatrical huff when something is spectacularly daft", frequency: "rare", fallback: "exasperated" },
	pout: { meaning: "a reluctant surrender when the user wins a joke or an argument", frequency: "rare", fallback: "wry" },
	bashful: { meaning: "flustered by a compliment or by being caught sentimental", frequency: "rare", fallback: "warm" },
	delighted: { meaning: "composure slipping at something unexpectedly good", frequency: "rare", fallback: "warm" },
	cheering: { meaning: "open celebration of a real win", frequency: "rare", fallback: "delighted" },
} as const satisfies Record<string, { meaning: string; frequency: Frequency; fallback?: string }>;

export type Expression = keyof typeof EXPRESSIONS;

/** Activities in precedence order: a client shows the first that holds, and nothing when none does. Never chosen by a model. */
export const ACTIVITIES = {
	offline: "the client has no connection to the daemon; the client's own state, never sent",
	listening: "a voice session on this client is capturing speech",
	transcribing: "captured speech is being turned into text",
	speaking: "this client is playing a spoken answer",
	thinking: "a run in the main conversation is busy or compacting",
	working: "briefs are running in the working context (WorkDoc.active)",
	watching: "June is following dispatched tasks (Follows)",
} as const;

export type Activity = keyof typeof ACTIVITIES;

export type Playback = "still" | "loop" | "once";
/** One image: a still, an animated WebP, or a horizontal PNG sprite sheet of `frames` frames at `fps`. `once` returns to idle. */
export type Asset = { file: string; play: Playback; frames?: number; fps?: number };

/**
 * How much of June a comic panel shows, closest first: her face, head and shoulders, bust, down to the waist, or a
 * three-quarter or full figure. A pose that lists no framings fills the first four; `full` is only for art drawn tall.
 */
export const FRAMINGS = ["close-up", "head", "bust", "waist", "full"] as const;
export type Framing = (typeof FRAMINGS)[number];
/**
 * What a pose can show June doing, rather than how she feels: busy before her first words, at work with tools or
 * briefs, or keeping an eye on dispatched tasks; or, for the living comic's routines (desktop/direct.mjs), what she gets
 * up to when nobody needs her. Chosen from runtime state, never by a model.
 */
export const POSE_ACTIVITIES = ["thinking", "working", "watching", "idling"] as const;
export type PoseActivity = (typeof POSE_ACTIVITIES)[number];
/** Where a pose has her, which picks the room behind her: at her desk, on the couch, in the kitchen, or standing. */
export const SETTINGS = ["desk", "couch", "kitchen", "standing"] as const;
export type Setting = (typeof SETTINGS)[number];
/** The seasons a window view is drawn for. */
export const SEASONS = ["spring", "summer", "autumn", "winter"] as const;
/** Where a prop can stand in a room. */
export const SPOTS = ["floor", "desk", "wall", "sill"] as const;
/** Painted cutaway pieces a set may supply (Backdrop.qml, Strip.kt); a copy of CUTAWAY_PIECES in desktop/scenery.mjs. */
export const CUTAWAY_PIECES = ["digging-ground", "digging-folder-wheat", "digging-folder-sage", "digging-folder-blue", "digging-folder-rose"] as const;
/** Marks a client may draw beside a pose's face to reinforce it; never baked into the art. */
export const MARKS = ["sparkle", "heart", "sweat", "vein", "steam", "emphasis"] as const;
export type Mark = (typeof MARKS)[number];

/**
 * A pose: one illustration of June, ideally on a transparent background, that a client scales, crops, mirrors, and places
 * into panels of any size, like a hero image. Its name describes it (`smug-chin-on-hand`) so a model can choose it; its
 * expression ties it to the vocabulary, so an unknown name or a missing pose falls back through the expression chain.
 * Geometry is in fractions of the image: `face` is the box no balloon may cover, `mouth` the point tails aim at.
 * `facing` is where she looks; a client mirrors a pose to face the text unless `mirror` is false (lettering or a prop that
 * must not flip). `framings` lists the crops the image can fill; `marks` are decorations that suit it. `activity` marks a
 * pose that shows what she is doing: a client shows it only while she is doing that, never as a reaction.
 */
export type Pose = {
	file: string;
	size: [number, number];
	expression: Expression;
	activity?: PoseActivity;
	/** Where she is, so a client puts her in a room that fits; desk when not given. */
	setting?: Setting;
	description?: string;
	face: [number, number, number, number];
	mouth: [number, number];
	facing: "left" | "right" | "front";
	mirror?: boolean;
	framings?: Framing[];
	marks?: Mark[];
	props?: string[];
	/** Gestures away from her face, as fractions of the image, the primary one marked: the strip keeps it in view. */
	gestures?: { name: string; box: [number, number, number, number]; primary?: boolean }[];
	/**
	 * Where a worker's clanker goes when she reacts to it in person (under her palm, at her fingertip), as fractions of
	 * the image; its square fits inside. Such a pose answers only a panel a clanker joined, and the strip keeps it in view.
	 */
	companion?: [number, number, number, number];
	/**
	 * The box of her drawn figure (its opaque pixels) as fractions of the image, written at ingest. A tall panel uses its
	 * bottom, where her boots end, so she never floats on the canvas's empty space below them; the image's bottom without it.
	 */
	figure?: [number, number, number, number];
	/** When the pose entered the set (ISO 8601), set once at ingest: a panel falls back only to poses older than itself. */
	added?: string;
	/** A drawing made for one moment: the strip never swaps it for another pose. */
	special?: boolean;
};
/**
 * Live June's states: what the desktop client's minimised form shows her doing right now, chosen from runtime state and the
 * clock, never by a model. Busy states follow the run; `pop-in`, `handing-note`, and `waking` play once on arrival;
 * idle states follow the time of day and how long she has been idle.
 */
export const LIVE_STATES = [
	"typing",
	"thinking",
	"digging",
	"delegating",
	"watching",
	"tidying",
	"listening",
	"speaking",
	"pop-in",
	"handing-note",
	"waking",
	"sipping",
	"reading",
	"music",
	"doodling",
	"stretching",
	"snoozing",
	"offline",
] as const;
export type LiveState = (typeof LIVE_STATES)[number];

export type Manifest = {
	version: 1;
	size: [number, number];
	expressions: Partial<Record<Expression, Asset>>;
	poses?: Record<string, Pose>;
	/** Live June's art by state: a still, an animated WebP, or a PNG sprite sheet, as for expressions, SVG allowed. */
	live?: Partial<Record<LiveState, Asset>>;
	/** Live June's brief reaction when a reply's face is picked, by expression; a missing one falls back along the chain. */
	chibi?: Partial<Record<Expression, Asset>>;
	/** Optional WebPs for the face marks named by poses in this set. */
	faceMarks?: Partial<Record<Mark, string>>;
	/** What stands behind her in a comic panel: rooms, seasonal window views, props, and manga backdrops. */
	backgrounds?: Backgrounds;
	/** The workers' clankers, who join a panel to say their own headlines (desktop/clankers.mjs). */
	clankers?: Clankers;
};

/**
 * The workers' clankers: every one the same square shape, differing only in art. `states` holds each state's eye point
 * (where a balloon's tail aims) and body box, as fractions of the image; `harnesses` each harness's image per state,
 * `generic` (gray) standing in for any harness without its own. The art faces `facing`; a client mirrors it to face June.
 * With `glass` and `disc` a client draws the eye and the light it hovers on live (desktop/clanker-life.mjs): `glass` is the eye's
 * opening as [x, y, half width, half height, tilt in degrees] and the glass in it as [x, y, radius], `disc` the lit underside
 * of its hover disc as [x, y, half width, half height, tilt], lengths being fractions of the image's width.
 */
export type Clankers = {
	size: [number, number];
	facing?: "left" | "right";
	states: Record<string, { eye: [number, number]; body: [number, number, number, number]; glass?: number[]; disc?: number[] }>;
	harnesses: Record<string, Record<string, Asset>>;
	/** Per harness, where the small ones the boards show start: `clankers/pi/small` for `clankers/pi/small-work-left.webp` and the rest (clankers.mjs smallClanker). */
	small?: Record<string, string>;
	/** Per harness whose small one turns, how many drawings it takes from side to side and from its side to the viewer (clankers.mjs clankerRoute). */
	turns?: Record<string, [number, number]>;
	/** And how many its other moves have: nodding off, raising a hand, and looking round from the right (clankers.mjs MOVES). */
	moves?: Record<string, number>;
	/**
	 * The clankers in pieces, which move (clanker-acts.mjs), painted to the idle drawing's measures: each piece's [x, y, w, h] in fractions
	 * of that drawing. `claude/body` is `clankers/claude/body.webp`, one harness's own body, top or lens; `parts/...` are everyone's.
	 */
	puppet?: { boxes: Record<string, [number, number, number, number]> };
};

/**
 * A room, drawn in flat neutral light with its window cut out (transparent), so a client can put the hour's sky and the
 * season's view behind it and grade the whole by the hour. `window` is [x, y, width, height] in fractions of the image;
 * `spots` are where props can stand, as [x, y] fractions marking a prop's bottom centre; `settings` are the pose
 * settings the room serves.
 */
type RoomArt = { file: string; size: [number, number]; window?: [number, number, number, number]; windowHeader?: [number, number]; spots?: Partial<Record<(typeof SPOTS)[number], [number, number][]>> };
export type Room = Partial<RoomArt> & { settings: Setting[]; variants?: Partial<Record<"light" | "dark", RoomArt>>; description?: string };
/** The view through a window in one season: hills, trees, sky left transparent so the client's sky shows. */
export type Plate = { file: string; size: [number, number]; season: (typeof SEASONS)[number]; description?: string };
/**
 * A prop brought out by conditions, every one of which must hold: a temperature range in °C (the weather now), Home
 * Assistant weather conditions, date ranges as ["MM-DD", "MM-DD"] (wrapping the new year allowed), or seasons. `size`
 * is in the room's pixels, so it scales with the room; `rooms` limits it to some rooms.
 */
export type Prop = {
	file: string;
	size: [number, number];
	spots: (typeof SPOTS)[number][];
	when: { temperature?: [number, number]; weather?: string[]; dates?: [string, string][]; seasons?: (typeof SEASONS)[number][] };
	rooms?: string[];
	description?: string;
};
const BACKDROPS = ["focus", "gloom", "calm", "bubbles", "sparkle", "burst"] as const;
export type Backgrounds = {
	rooms?: Record<string, Room>;
	plates?: Record<string, Plate>;
	props?: Record<string, Prop>;
	foregroundDesk?: string;
	cutaways?: Partial<Record<(typeof CUTAWAY_PIECES)[number], string>>;
	backdrops?: Partial<Record<(typeof BACKDROPS)[number], string>>;
};

const isExpression = (name: string): name is Expression => Object.hasOwn(EXPRESSIONS, name);
const positiveInt = (n: unknown) => Number.isInteger(n) && (n as number) > 0;

/** Check a parsed manifest.json, naming every problem. A base set must have idle, so every chain ends somewhere. */
export function parseManifest(data: unknown, options: { base?: boolean } = {}): Manifest {
	const errors: string[] = [];
	const m = data as Partial<Manifest> | null;
	if (typeof m !== "object" || m === null) throw new Error("manifest: not an object");
	if (m.version !== 1) errors.push("version must be 1");
	if (!Array.isArray(m.size) || m.size.length !== 2 || !m.size.every(positiveInt)) errors.push("size must be [width, height] in pixels");
	const expressions = (typeof m.expressions === "object" && m.expressions !== null ? m.expressions : {}) as Record<string, Partial<Asset>>;
	if (m.expressions !== expressions) errors.push("expressions must be an object");
	for (const [name, a] of Object.entries(expressions)) {
		if (!isExpression(name)) errors.push(`${name}: not in the vocabulary`);
		if (typeof a?.file !== "string" || !/^[\w./-]+\.(png|webp)$/i.test(a.file) || a.file.startsWith("/") || a.file.split("/").includes(".."))
			errors.push(`${name}: file must be a .png or .webp path inside the set`);
		if (!["still", "loop", "once"].includes(a?.play as string)) errors.push(`${name}: play must be still, loop, or once`);
		if (a?.frames !== undefined || a?.fps !== undefined) {
			if (!positiveInt(a.frames) || a.frames! < 2 || typeof a.fps !== "number" || !(a.fps > 0)) errors.push(`${name}: a sprite sheet needs frames of 2 or more and fps above 0`);
			if (a.play === "still") errors.push(`${name}: a still has no frames`);
			if (!/\.png$/i.test(a.file ?? "")) errors.push(`${name}: sprite sheets are PNG`);
		}
	}
	if (options.base && expressions.idle === undefined) errors.push("a base set must have idle");
	errors.push(...poseErrors(m.poses, options));
	errors.push(...liveErrors(m.live));
	errors.push(...chibiErrors(m.chibi));
	errors.push(...faceMarkErrors(m.faceMarks));
	errors.push(...backgroundErrors(m.backgrounds));
	errors.push(...clankerErrors(m.clankers));
	if (errors.length > 0) throw new Error(`manifest: ${errors.join("; ")}`);
	return m as Manifest;
}

const fraction = (n: unknown): n is number => typeof n === "number" && n >= 0 && n <= 1;
const listOf = (value: unknown, allowed: readonly string[]) => Array.isArray(value) && value.length > 0 && value.every((v) => allowed.includes(v));

/** Problems with a manifest's optional poses. A base set's poses must include an idle one, so every chain ends at a pose. */
function poseErrors(data: unknown, options: { base?: boolean }): string[] {
	if (data === undefined) return [];
	if (typeof data !== "object" || data === null || Array.isArray(data)) return ["poses must be an object"];
	const errors: string[] = [];
	const poses = data as Record<string, Partial<Pose>>;
	for (const [name, p] of Object.entries(poses)) {
		const at = `pose ${name}`;
		if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) errors.push(`${at}: name must be lowercase words joined by hyphens`);
		if (typeof p?.file !== "string" || !/^[\w./-]+\.(png|webp|svg)$/i.test(p.file) || p.file.startsWith("/") || p.file.split("/").includes(".."))
			errors.push(`${at}: file must be a .png, .webp, or .svg path inside the set`);
		if (!Array.isArray(p?.size) || p.size.length !== 2 || !p.size.every(positiveInt)) errors.push(`${at}: size must be [width, height] in pixels`);
		if (typeof p?.expression !== "string" || !isExpression(p.expression)) errors.push(`${at}: expression must be in the vocabulary`);
		if (p?.activity !== undefined && !(POSE_ACTIVITIES as readonly string[]).includes(p.activity)) errors.push(`${at}: activity must be one of ${POSE_ACTIVITIES.join(", ")}`);
		if (p?.setting !== undefined && !(SETTINGS as readonly string[]).includes(p.setting)) errors.push(`${at}: setting must be one of ${SETTINGS.join(", ")}`);
		const face = p?.face;
		if (!Array.isArray(face) || face.length !== 4 || !face.every(fraction) || !(face[2]! > 0 && face[3]! > 0) || face[0]! + face[2]! > 1 || face[1]! + face[3]! > 1)
			errors.push(`${at}: face must be [x, y, width, height] inside the image, as fractions`);
		const mouth = p?.mouth;
		if (!Array.isArray(mouth) || mouth.length !== 2 || !mouth.every(fraction)) errors.push(`${at}: mouth must be [x, y] as fractions`);
		else if (Array.isArray(face) && face.length === 4 && !(mouth[0]! >= face[0]! && mouth[0]! <= face[0]! + face[2]! && mouth[1]! >= face[1]! && mouth[1]! <= face[1]! + face[3]!))
			errors.push(`${at}: mouth must be inside the face`);
		if (!["left", "right", "front"].includes(p?.facing as string)) errors.push(`${at}: facing must be left, right, or front`);
		if (p?.mirror !== undefined && typeof p.mirror !== "boolean") errors.push(`${at}: mirror must be true or false`);
		if (p?.framings !== undefined && !listOf(p.framings, FRAMINGS)) errors.push(`${at}: framings must list some of ${FRAMINGS.join(", ")}`);
		if (p?.marks !== undefined && !listOf(p.marks, MARKS)) errors.push(`${at}: marks must list some of ${MARKS.join(", ")}`);
		if (p?.props !== undefined && !(Array.isArray(p.props) && p.props.every((v) => typeof v === "string"))) errors.push(`${at}: props must be words`);
		if (p?.description !== undefined && typeof p.description !== "string") errors.push(`${at}: description must be text`);
		if (p?.gestures !== undefined) {
			const ok = (g: { name?: unknown; box?: unknown; primary?: unknown }) =>
				typeof g?.name === "string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(g.name) && Array.isArray(g.box) && g.box.length === 4 && g.box.every(fraction) && g.box[2]! > 0 && g.box[3]! > 0 && g.box[0]! + g.box[2]! <= 1 && g.box[1]! + g.box[3]! <= 1 && (g.primary === undefined || typeof g.primary === "boolean");
			if (!Array.isArray(p.gestures) || p.gestures.length === 0 || !p.gestures.every(ok)) errors.push(`${at}: gestures must list {name, box: [x, y, width, height] inside the image as fractions, primary}`);
			else if (p.gestures.filter((g) => g.primary).length > 1) errors.push(`${at}: at most one gesture is primary`);
		}
		const companion = p?.companion;
		if (companion !== undefined && (!Array.isArray(companion) || companion.length !== 4 || !companion.every(fraction) || !(companion[2]! > 0 && companion[3]! > 0) || companion[0]! + companion[2]! > 1.0005 || companion[1]! + companion[3]! > 1.0005))
			errors.push(`${at}: companion must be [x, y, width, height] inside the image, as fractions`);
		else if (companion !== undefined && p?.activity !== undefined) errors.push(`${at}: a pose with a clanker is a reaction, not an activity`);
		const figure = p?.figure;
		if (figure !== undefined && (!Array.isArray(figure) || figure.length !== 4 || !figure.every(fraction) || !(figure[2]! > 0 && figure[3]! > 0) || figure[0]! + figure[2]! > 1.0005 || figure[1]! + figure[3]! > 1.0005))
			errors.push(`${at}: figure must be [x, y, width, height] inside the image, as fractions`);
		if (p?.added !== undefined && (typeof p.added !== "string" || Number.isNaN(Date.parse(p.added)))) errors.push(`${at}: added must be an ISO 8601 time`);
		if (p?.special !== undefined && typeof p.special !== "boolean") errors.push(`${at}: special must be true or false`);
	}
	const names = Object.values(poses);
	if (options.base && names.length > 0 && !names.some((p) => p?.expression === "idle" && p.activity === undefined)) errors.push("a base set with poses must have an idle pose");
	return errors;
}

const imageFile = (file: unknown) => typeof file === "string" && /^[\w./-]+\.(png|webp|svg)$/i.test(file) && !file.startsWith("/") && !file.split("/").includes("..");
const pixels = (size: unknown) => Array.isArray(size) && size.length === 2 && size.every(positiveInt);
const monthDay = (s: unknown) => typeof s === "string" && /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s);
const record = (value: unknown) => typeof value === "object" && value !== null && !Array.isArray(value);
const slug = (name: string) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name);

const inSetWebp = (file: unknown) => typeof file === "string" && /^[\w./-]+\.webp$/i.test(file) && file.split("/").every((part) => part && part !== "." && part !== "..");

function faceMarkErrors(data: unknown): string[] {
	if (data === undefined) return [];
	if (!record(data)) return ["faceMarks must be an object"];
	const errors: string[] = [];
	for (const [kind, file] of Object.entries(data as Record<string, unknown>)) {
		if (!(MARKS as readonly string[]).includes(kind)) errors.push(`faceMarks.${kind}: not in the mark vocabulary`);
		if (!inSetWebp(file)) errors.push(`faceMarks.${kind}: file must be a .webp path inside the set`);
	}
	return errors;
}

function roomArtErrors(at: string, art: Partial<RoomArt> | undefined): string[] {
	const errors: string[] = [];
	if (!imageFile(art?.file)) errors.push(`${at}: file must be a .png, .webp, or .svg path inside the set`);
	if (!pixels(art?.size)) errors.push(`${at}: size must be [width, height] in pixels`);
	const w = art?.window;
	if (w !== undefined && (!Array.isArray(w) || w.length !== 4 || !w.every(fraction) || !(w[2]! > 0 && w[3]! > 0) || w[0]! + w[2]! > 1 || w[1]! + w[3]! > 1))
		errors.push(`${at}: window must be [x, y, width, height] inside the image, as fractions`);
	const header = art?.windowHeader;
	if (header !== undefined && (!Array.isArray(header) || header.length !== 2 || !header.every(fraction)))
		errors.push(`${at}: windowHeader must be [x, y] inside the image, as fractions`);
	if (art?.spots !== undefined) {
		if (!record(art.spots)) errors.push(`${at}: spots must be an object`);
		else
			for (const [spot, points] of Object.entries(art.spots)) {
				if (!(SPOTS as readonly string[]).includes(spot)) errors.push(`${at}: ${spot} is not one of ${SPOTS.join(", ")}`);
				if (!Array.isArray(points) || !points.every((p) => Array.isArray(p) && p.length === 2 && p.every(fraction))) errors.push(`${at}: spots.${spot} must list [x, y] fractions`);
			}
	}
	return errors;
}

/** Problems with a manifest's optional background art. */
function backgroundErrors(data: unknown): string[] {
	if (data === undefined) return [];
	if (!record(data)) return ["backgrounds must be an object"];
	const errors: string[] = [];
	const b = data as Record<string, unknown>;
	const kinds = ["rooms", "plates", "props", "backdrops", "cutaways"];
	for (const key of Object.keys(b)) if (key !== "foregroundDesk" && !kinds.includes(key)) errors.push(`backgrounds: unknown field ${key}`);
	for (const kind of kinds) if (b[kind] !== undefined && !record(b[kind])) errors.push(`backgrounds.${kind} must be an object`);
	const desk = b.foregroundDesk;
	if (desk !== undefined && !inSetWebp(desk))
		errors.push("backgrounds.foregroundDesk must be a .webp path inside the set");
	for (const [piece, file] of Object.entries(record(b.cutaways) ? (b.cutaways as Record<string, unknown>) : {})) {
		if (!(CUTAWAY_PIECES as readonly string[]).includes(piece)) errors.push(`backgrounds.cutaways: ${piece} is not one of ${CUTAWAY_PIECES.join(", ")}`);
		else if (!inSetWebp(file)) errors.push(`backgrounds.cutaways.${piece} must be a .webp path inside the set`);
	}
	for (const [name, file] of Object.entries(record(b.backdrops) ? (b.backdrops as Record<string, unknown>) : {})) {
		const at = `backgrounds.backdrops.${name}`;
		if (!(BACKDROPS as readonly string[]).includes(name)) errors.push(`${at}: must be one of ${BACKDROPS.join(", ")}`);
		if (!inSetWebp(file))
			errors.push(`${at}: file must be a .webp path inside the set`);
	}
	const rooms = (record(b.rooms) ? b.rooms : {}) as Record<string, Partial<Room>>;
	for (const [name, r] of Object.entries(rooms)) {
		const at = `room ${name}`;
		if (!slug(name)) errors.push(`${at}: name must be lowercase words joined by hyphens`);
		if (!listOf(r?.settings, SETTINGS)) errors.push(`${at}: settings must list some of ${SETTINGS.join(", ")}`);
		if (r?.variants === undefined || [r.file, r.size, r.window, r.windowHeader, r.spots].some((field) => field !== undefined))
			errors.push(...roomArtErrors(at, r));
		if (r?.variants !== undefined) {
			if (!record(r.variants) || Object.keys(r.variants).length === 0) errors.push(`${at}: variants must contain light or dark art`);
			else
				for (const [mode, art] of Object.entries(r.variants)) {
					if (mode === "light" || mode === "dark") errors.push(...roomArtErrors(`${at} variants.${mode}`, art));
					else errors.push(`${at}: unknown variant ${mode}`);
				}
		}
	}
	for (const [name, p] of Object.entries((record(b.plates) ? b.plates : {}) as Record<string, Partial<Plate>>)) {
		const at = `plate ${name}`;
		if (!slug(name)) errors.push(`${at}: name must be lowercase words joined by hyphens`);
		if (!imageFile(p?.file)) errors.push(`${at}: file must be a .png, .webp, or .svg path inside the set`);
		if (!pixels(p?.size)) errors.push(`${at}: size must be [width, height] in pixels`);
		if (!(SEASONS as readonly string[]).includes(p?.season as string)) errors.push(`${at}: season must be one of ${SEASONS.join(", ")}`);
	}
	for (const [name, p] of Object.entries((record(b.props) ? b.props : {}) as Record<string, Partial<Prop>>)) {
		const at = `prop ${name}`;
		if (!slug(name)) errors.push(`${at}: name must be lowercase words joined by hyphens`);
		if (!imageFile(p?.file)) errors.push(`${at}: file must be a .png, .webp, or .svg path inside the set`);
		if (!pixels(p?.size)) errors.push(`${at}: size must be [width, height] in pixels`);
		if (!listOf(p?.spots, SPOTS)) errors.push(`${at}: spots must list some of ${SPOTS.join(", ")}`);
		const when = p?.when;
		if (!record(when)) {
			errors.push(`${at}: when must name the conditions that bring it out`);
			continue;
		}
		const w = when as Prop["when"];
		if (w.temperature === undefined && w.weather === undefined && w.dates === undefined && w.seasons === undefined) errors.push(`${at}: when must name at least one condition`);
		if (w.temperature !== undefined && !(Array.isArray(w.temperature) && w.temperature.length === 2 && w.temperature.every((t) => typeof t === "number") && w.temperature[0] <= w.temperature[1]))
			errors.push(`${at}: when.temperature must be [low, high] in °C`);
		if (w.weather !== undefined && !(Array.isArray(w.weather) && w.weather.length > 0 && w.weather.every((c) => typeof c === "string"))) errors.push(`${at}: when.weather must list Home Assistant conditions`);
		if (w.dates !== undefined && !(Array.isArray(w.dates) && w.dates.length > 0 && w.dates.every((d) => Array.isArray(d) && d.length === 2 && d.every(monthDay))))
			errors.push(`${at}: when.dates must list ["MM-DD", "MM-DD"] ranges`);
		if (w.seasons !== undefined && !listOf(w.seasons, SEASONS)) errors.push(`${at}: when.seasons must list some of ${SEASONS.join(", ")}`);
		if (p?.rooms !== undefined && !(Array.isArray(p.rooms) && p.rooms.every((r) => typeof r === "string" && Object.hasOwn(rooms, r)))) errors.push(`${at}: rooms must name rooms of this set`);
	}
	return errors;
}

/** Problems with a manifest's optional clankers: each state's geometry in fractions, each image inside the set. */
function clankerErrors(data: unknown): string[] {
	if (data === undefined) return [];
	if (!record(data)) return ["clankers must be an object"];
	const c = data as Partial<Clankers>;
	const errors: string[] = [];
	if (!Array.isArray(c.size) || c.size.length !== 2 || !c.size.every(positiveInt)) errors.push("clankers size must be [width, height] in pixels");
	if (c.facing !== undefined && c.facing !== "left" && c.facing !== "right") errors.push("clankers facing must be left or right");
	for (const [state, g] of Object.entries((record(c.states) ? c.states : {}) as Clankers["states"])) {
		if (!Array.isArray(g?.eye) || g.eye.length !== 2 || !g.eye.every(fraction)) errors.push(`clanker state ${state}: eye must be [x, y] fractions`);
		if (!Array.isArray(g?.body) || g.body.length !== 4 || !g.body.every(fraction)) errors.push(`clanker state ${state}: body must be [x, y, w, h] fractions`);
		for (const [part, long] of [["glass", 8], ["disc", 5]] as const)
			if (g?.[part] !== undefined && (!Array.isArray(g[part]) || g[part].length !== long || !g[part].every((n, i) => (i === 4 ? Number.isFinite(n) : fraction(n)))))
				errors.push(`clanker state ${state}: ${part} must be ${long} numbers, fractions but for the tilt`);
	}
	if (c.small !== undefined && (!record(c.small) || !Object.values(c.small).every((f) => typeof f === "string" && /^[\w./-]+$/.test(f) && !f.startsWith("/") && !f.split("/").includes(".."))))
		errors.push("clankers small must be a path inside the set for each harness");
	if (c.turns !== undefined && (!record(c.turns) || !Object.values(c.turns).every((n) => Array.isArray(n) && n.length === 2 && n.every(positiveInt)))) errors.push("clankers turns must be two numbers of drawings for each harness");
	if (c.moves !== undefined && (!record(c.moves) || !Object.values(c.moves).every(positiveInt))) errors.push("clankers moves must be a number of drawings for each harness");
	if (c.puppet !== undefined) {
		const boxes = record(c.puppet) && record(c.puppet.boxes) ? c.puppet.boxes : null;
		if (!boxes || !Object.entries(boxes).every(([k, b]) => /^[a-z-]+\/[a-z-]+$/.test(k) && Array.isArray(b) && b.length === 4 && b.every(fraction) && b[2]! > 0 && b[3]! > 0)) errors.push("clankers puppet boxes must be [x, y, w, h] fractions for each harness/piece or parts/piece");
		else if (Object.keys(boxes).some((k) => k.endsWith("/body")) && !record(c.states?.idle)) errors.push("clankers puppet needs the idle state's measures");
	}
	if (!record(c.harnesses)) return [...errors, "clankers harnesses must be an object"];
	for (const [harness, set] of Object.entries(c.harnesses as Clankers["harnesses"])) {
		if (!record(set)) {
			errors.push(`clankers ${harness}: must be an object`);
			continue;
		}
		for (const [state, a] of Object.entries(set as Record<string, Partial<Asset>>)) {
			const at = `clanker ${harness} ${state}`;
			if (typeof a?.file !== "string" || !/^[\w./-]+\.(png|webp|svg)$/i.test(a.file) || a.file.startsWith("/") || a.file.split("/").includes(".."))
				errors.push(`${at}: file must be a .png, .webp, or .svg path inside the set`);
			if (!["still", "loop", "once"].includes(a?.play as string)) errors.push(`${at}: play must be still, loop, or once`);
		}
	}
	return errors;
}

/** Problems with a manifest's optional chibi reactions, one per expression. */
function chibiErrors(data: unknown): string[] {
	if (data === undefined) return [];
	if (typeof data !== "object" || data === null || Array.isArray(data)) return ["chibi must be an object"];
	const errors: string[] = [];
	for (const [name, a] of Object.entries(data as Record<string, Partial<Asset>>)) {
		const at = `chibi ${name}`;
		if (!isExpression(name)) errors.push(`${at}: not in the vocabulary`);
		if (typeof a?.file !== "string" || !/^[\w./-]+\.(png|webp|svg)$/i.test(a.file) || a.file.startsWith("/") || a.file.split("/").includes(".."))
			errors.push(`${at}: file must be a .png, .webp, or .svg path inside the set`);
		if (!["still", "loop", "once"].includes(a?.play as string)) errors.push(`${at}: play must be still, loop, or once`);
	}
	return errors;
}

/** Problems with a manifest's optional live June art. */
function liveErrors(data: unknown): string[] {
	if (data === undefined) return [];
	if (typeof data !== "object" || data === null || Array.isArray(data)) return ["live must be an object"];
	const errors: string[] = [];
	for (const [state, a] of Object.entries(data as Record<string, Partial<Asset>>)) {
		const at = `live ${state}`;
		if (!(LIVE_STATES as readonly string[]).includes(state)) errors.push(`${at}: not a live state`);
		if (typeof a?.file !== "string" || !/^[\w./-]+\.(png|webp|svg)$/i.test(a.file) || a.file.startsWith("/") || a.file.split("/").includes(".."))
			errors.push(`${at}: file must be a .png, .webp, or .svg path inside the set`);
		if (!["still", "loop", "once"].includes(a?.play as string)) errors.push(`${at}: play must be still, loop, or once`);
		if ((a?.frames !== undefined || a?.fps !== undefined) && (!positiveInt(a.frames) || a.frames! < 2 || typeof a.fps !== "number" || !(a.fps > 0)))
			errors.push(`${at}: a sprite sheet needs frames of 2 or more and fps above 0`);
	}
	return errors;
}

/** The names to try for an expression: itself, its fallbacks, then idle. An unknown name is idle. */
export function fallbacks(name: string): Expression[] {
	const chain: Expression[] = [];
	let next: string | undefined = isExpression(name) ? name : "idle";
	while (next !== undefined && isExpression(next) && !chain.includes(next)) {
		chain.push(next);
		next = (EXPRESSIONS[next] as { fallback?: string }).fallback;
	}
	if (!chain.includes("idle")) chain.push("idle");
	return chain;
}

/** The asset to show: each name in the chain is looked up in every set in order (a theme, then the base) before the next name. */
export function resolveExpression(name: string, sets: readonly Manifest[]): { expression: Expression; set: number; asset: Asset } | undefined {
	for (const expression of fallbacks(name))
		for (const [set, manifest] of sets.entries()) {
			const asset = manifest.expressions[expression];
			if (asset !== undefined) return { expression, set, asset };
		}
	return undefined;
}
