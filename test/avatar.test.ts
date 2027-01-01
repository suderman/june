import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { ACTIVITIES, EXPRESSIONS, FRAMINGS, LIVE_STATES, MARKS, POSE_ACTIVITIES, SEASONS, SETTINGS, fallbacks, parseManifest, resolveExpression } from "../src/avatar.ts";
import { TEMPLATES } from "../src/init.ts";

const base = new URL("avatar/", `file://${TEMPLATES}`);
const image = (bytes: Buffer) => ({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) });

test("the vocabulary stays small, every chain ends at idle, and no expression shares a name with an activity", () => {
	const names = Object.keys(EXPRESSIONS);
	assert.ok(names.length >= 12 && names.length <= 18, `${names.length} expressions`);
	for (const name of names) assert.equal(fallbacks(name).at(-1), "idle", name);
	for (const activity of Object.keys(ACTIVITIES)) assert.ok(!names.includes(activity), activity);
	assert.deepEqual(fallbacks("indignant"), ["indignant", "exasperated", "skeptical", "wry", "idle"]);
	assert.deepEqual(fallbacks("no-such-face"), ["idle"]);
});

test("the placeholder set covers the whole vocabulary with images of the declared size", async () => {
	const manifest = parseManifest(JSON.parse(await readFile(new URL("manifest.json", base), "utf8")), { base: true });
	assert.deepEqual(Object.keys(manifest.expressions).sort(), Object.keys(EXPRESSIONS).sort());
	for (const [name, asset] of Object.entries(manifest.expressions)) {
		const { width, height } = image(await readFile(new URL(asset.file, base)));
		assert.deepEqual([width / (asset.frames ?? 1), height], manifest.size, name);
	}
});

test("a theme's set falls back to the base for the same face before trying the next name", () => {
	const still = (file: string) => ({ file, play: "still" as const });
	const theme = parseManifest({ version: 1, size: [64, 64], expressions: { exasperated: still("roll.webp") } });
	const baseSet = parseManifest({ version: 1, size: [64, 64], expressions: { idle: still("idle.png"), indignant: still("huff.png") } }, { base: true });
	assert.deepEqual(resolveExpression("indignant", [theme, baseSet]), { expression: "indignant", set: 1, asset: still("huff.png") });
	assert.deepEqual(resolveExpression("smug", [theme, baseSet]), { expression: "idle", set: 1, asset: still("idle.png") });
	assert.equal(resolveExpression("smug", [theme]), undefined);
});

test("a bad manifest names each problem", () => {
	assert.throws(
		() =>
			parseManifest(
				{ version: 2, size: [0, 64], expressions: { thinking: { file: "a.png", play: "still" }, pout: { file: "../x.png", play: "bounce" }, smug: { file: "s.webp", play: "still", frames: 3, fps: 4 } } },
				{ base: true },
			),
		(e: Error) =>
			["version must be 1", "size must be", "thinking: not in the vocabulary", "pout: file must be", "pout: play must be", "smug: a still has no frames", "smug: sprite sheets are PNG", "must have idle"].every((s) =>
				e.message.includes(s),
			),
	);
	assert.throws(() => parseManifest(null), /not an object/);
	assert.throws(() => parseManifest({ version: 1, size: [1, 1] }), /expressions must be an object/);
});

test("the placeholder poses validate, exist at their declared size, and keep the mouth inside the face", async () => {
	const manifest = parseManifest(JSON.parse(await readFile(new URL("manifest.json", base), "utf8")), { base: true });
	const poses = Object.entries(manifest.poses ?? {});
	assert.ok(poses.length >= 6, `${poses.length} poses`);
	assert.ok(poses.some(([, p]) => p.expression === "idle" && !p.activity), "an idle pose ends every chain");
	for (const activity of ["working", "thinking"]) assert.ok(poses.some(([, p]) => p.activity === activity), `a placeholder ${activity} pose`);
	for (const [name, pose] of poses) {
		const svg = await readFile(new URL(pose.file, base), "utf8");
		const [width, height] = [Number(/width="(\d+)"/.exec(svg)?.[1]), Number(/height="(\d+)"/.exec(svg)?.[1])];
		assert.deepEqual([width, height], pose.size, name);
		assert.ok(FRAMINGS.length >= (pose.framings?.length ?? 0), name);
		for (const mark of pose.marks ?? []) assert.ok((MARKS as readonly string[]).includes(mark), `${name}: ${mark}`);
	}
});

test("a bad pose names each problem, and a base set's poses need an idle one", () => {
	const idle = { idle: { file: "idle.png", play: "still" as const } };
	const good = { file: "p/a.webp", size: [800, 1000], expression: "smug", face: [0.3, 0.1, 0.4, 0.3], mouth: [0.5, 0.35], facing: "right" };
	assert.doesNotThrow(() => parseManifest({ version: 1, size: [64, 64], expressions: idle, poses: { "smug-chin-on-hand": good } }));
	assert.throws(
		() =>
			parseManifest(
				{
					version: 1,
					size: [64, 64],
					expressions: idle,
					poses: {
						Smug_Pose: { ...good, file: "../x.gif" },
						"bad-geometry": { ...good, expression: "thinking", face: [0.8, 0.1, 0.4, 0.3], mouth: [0.1, 0.9], facing: "up", mirror: "no" },
						"bad-lists": { ...good, framings: ["portrait"], marks: [], props: [3], activity: "busy" },
					},
				},
				{ base: true },
			),
		(e: Error) =>
			[
				"pose Smug_Pose: name must be",
				"pose Smug_Pose: file must be",
				"pose bad-geometry: expression must be",
				"pose bad-geometry: face must be",
				"pose bad-geometry: facing must be",
				"pose bad-geometry: mirror must be",
				"pose bad-lists: framings must list",
				"pose bad-lists: marks must list",
				"pose bad-lists: props must be words",
				"pose bad-lists: activity must be one of thinking, working, watching",
				"must have an idle pose",
			].every((s) => e.message.includes(s)),
	);
	assert.throws(() => parseManifest({ version: 1, size: [64, 64], expressions: idle, poses: { "mouth-out": { ...good, mouth: [0.9, 0.9] } } }), /mouth must be inside the face/);
	const gestures = [{ name: "open-palm", box: [0.02, 0.6, 0.24, 0.12], primary: true }, { name: "lower-hand", box: [0.1, 0.8, 0.2, 0.1] }];
	assert.doesNotThrow(() => parseManifest({ version: 1, size: [64, 64], expressions: idle, poses: { waving: { ...good, gestures, added: "2026-11-05T12:00:00.000Z", special: false } } }), "gestures, when it was added, and a special flag");
	assert.throws(() => parseManifest({ version: 1, size: [64, 64], expressions: idle, poses: { waving: { ...good, gestures: [{ name: "Palm", box: [0.9, 0.6, 0.24, 0.12] }] } } } as never), /gestures must list/);
	assert.throws(() => parseManifest({ version: 1, size: [64, 64], expressions: idle, poses: { waving: { ...good, gestures: gestures.map((g) => ({ ...g, primary: true })) } } }), /at most one gesture is primary/);
	assert.throws(() => parseManifest({ version: 1, size: [64, 64], expressions: idle, poses: { waving: { ...good, added: "yesterday" } } }), /added must be an ISO 8601 time/);
	assert.doesNotThrow(() => parseManifest({ version: 1, size: [64, 64], expressions: idle, poses: { waving: { ...good, figure: [0.263, 0.051, 0.479, 0.748] } } }), "where her drawn figure lies");
	assert.throws(() => parseManifest({ version: 1, size: [64, 64], expressions: idle, poses: { waving: { ...good, figure: [0.5, 0.5, 0.8, 0.1] } } } as never), /figure must be/);
	assert.doesNotThrow(() => parseManifest({ version: 1, size: [64, 64], expressions: idle, poses: { patting: { ...good, companion: [0.56, 0.43, 0.44, 0.34] } } }), "where a clanker goes beside her");
	assert.throws(() => parseManifest({ version: 1, size: [64, 64], expressions: idle, poses: { patting: { ...good, companion: [0.7, 0.43, 0.44, 0.34] } } } as never), /companion must be/);
	assert.throws(() => parseManifest({ version: 1, size: [64, 64], expressions: idle, poses: { patting: { ...good, activity: "working", companion: [0.5, 0.4, 0.4, 0.3] } } } as never), /a pose with a clanker is a reaction/);
	assert.deepEqual(POSE_ACTIVITIES, ["thinking", "working", "watching", "idling"]);
	assert.throws(
		() => parseManifest({ version: 1, size: [64, 64], expressions: idle, poses: { "idle-working": { ...good, expression: "idle", activity: "working" } } }, { base: true }),
		/must have an idle pose/,
		"an idle working pose does not end the chains: a reaction never shows an activity",
	);
});

test("live June's art validates by state, and the placeholder set covers every state", async () => {
	const manifest = parseManifest(JSON.parse(await readFile(new URL("manifest.json", base), "utf8")), { base: true });
	assert.deepEqual(Object.keys(manifest.live ?? {}).sort(), [...LIVE_STATES].sort());
	for (const [state, asset] of Object.entries(manifest.live ?? {})) await readFile(new URL(asset.file, base)).catch(() => assert.fail(`${state}: ${asset.file} missing`));
	const idle = { idle: { file: "idle.png", play: "still" as const } };
	assert.doesNotThrow(() => parseManifest({ version: 1, size: [64, 64], expressions: idle, live: { typing: { file: "live/typing.png", play: "loop", frames: 8, fps: 8 } } }));
	assert.throws(
		() => parseManifest({ version: 1, size: [64, 64], expressions: idle, live: { dancing: { file: "d.png", play: "loop" }, typing: { file: "../t.gif", play: "bounce", frames: 1, fps: 0 } } }),
		(e: Error) => ["live dancing: not a live state", "live typing: file must be", "live typing: play must be", "live typing: a sprite sheet needs"].every((s) => e.message.includes(s)),
	);
});

test("chibi reactions validate by expression, and the placeholder set has the ten the art list names", async () => {
	const manifest = parseManifest(JSON.parse(await readFile(new URL("manifest.json", base), "utf8")), { base: true });
	assert.deepEqual(Object.keys(manifest.chibi ?? {}).sort(), ["bashful", "cheering", "curious", "delighted", "determined", "exasperated", "idle", "smug", "surprised", "warm"]);
	for (const [name, asset] of Object.entries(manifest.chibi ?? {})) await readFile(new URL(asset.file, base)).catch(() => assert.fail(`${name}: ${asset.file} missing`));
	const idle = { idle: { file: "idle.png", play: "still" as const } };
	assert.doesNotThrow(() => parseManifest({ version: 1, size: [64, 64], expressions: idle, chibi: { smug: { file: "c/smug.webp", play: "still" } } }));
	assert.throws(
		() => parseManifest({ version: 1, size: [64, 64], expressions: idle, chibi: { thinking: { file: "t.png", play: "still" }, smug: { file: "/abs.png", play: "spin" } } }),
		(e: Error) => ["chibi thinking: not in the vocabulary", "chibi smug: file must be", "chibi smug: play must be"].every((s) => e.message.includes(s)),
	);
});


test("the placeholder backgrounds validate, cover every setting and season, and exist at their declared size", async () => {
	const manifest = parseManifest(JSON.parse(await readFile(new URL("manifest.json", base), "utf8")), { base: true });
	const b = manifest.backgrounds!;
	const rooms = Object.values(b.rooms ?? {});
	for (const setting of SETTINGS) assert.ok(rooms.some((r) => r.settings.includes(setting)), `a room for ${setting}`);
	for (const season of SEASONS) assert.ok(Object.values(b.plates ?? {}).some((p) => p.season === season), `a view for ${season}`);
	assert.ok(Object.values(manifest.poses ?? {}).some((p) => p.setting && p.setting !== "desk"), "poses name their settings");
	for (const [name, item] of [...Object.entries(b.rooms ?? {}), ...Object.entries(b.plates ?? {}), ...Object.entries(b.props ?? {})]) {
		assert.ok(item.file, `${name} has a stock image`);
		const svg = await readFile(new URL(item.file, base), "utf8");
		assert.deepEqual([Number(/width="(\d+)"/.exec(svg)?.[1]), Number(/height="(\d+)"/.exec(svg)?.[1])], item.size, name);
	}
	const props = Object.values(b.props ?? {});
	assert.ok(props.some((p) => p.when.dates) && props.some((p) => p.when.weather) && props.some((p) => p.when.temperature), "props by holiday, weather, and temperature");
});

test("face mark overrides name known marks and in-set WebPs", () => {
	const parse = (faceMarks: unknown) => parseManifest({ version: 1, size: [64, 64], expressions: {}, faceMarks });
	assert.deepEqual(parse({ sparkle: "marks/sparkle.webp" }).faceMarks, { sparkle: "marks/sparkle.webp" });
	for (const map of [null, [], "marks/sparkle.webp"])
		assert.throws(() => parse(map), /faceMarks must be an object/);
	assert.throws(() => parse({ star: "marks/star.webp" }), /faceMarks.star: not in the mark vocabulary/);
	for (const file of [null, "marks/sparkle.svg", "/sparkle.webp", "../sparkle.webp", "marks/./sparkle.webp", "marks//sparkle.webp", "marks/%2e%2e/sparkle.webp"])
		assert.throws(() => parse({ sparkle: file }), /faceMarks.sparkle: file must be a .webp path inside the set/);
});

test("bad backgrounds name each problem", () => {
	const idle = { idle: { file: "idle.png", play: "still" as const } };
	const room = { file: "rooms/study.svg", size: [1600, 1000], settings: ["desk"], window: [0.5, 0.1, 0.3, 0.4], spots: { desk: [[0.2, 0.6]] } };
	const prop = { file: "props/fan.svg", size: [100, 200], spots: ["desk"], when: { temperature: [26, 60] }, rooms: ["study"] };
	const plate = { file: "plates/hills.svg", size: [800, 500], season: "autumn" };
	assert.doesNotThrow(() => parseManifest({ version: 1, size: [64, 64], expressions: idle, backgrounds: { rooms: { study: room }, plates: { hills: plate }, props: { fan: prop } } }));
	const bad = (backgrounds: unknown) => () => parseManifest({ version: 1, size: [64, 64], expressions: idle, backgrounds } as never);
	assert.doesNotThrow(bad({
		backdrops: Object.fromEntries(["focus", "gloom", "calm", "bubbles", "sparkle", "burst"].map((name) => [name, `backgrounds/${name}.webp`])),
		foregroundDesk: "backgrounds/foreground-desk.webp",
	}));
	assert.throws(bad({ backdrops: { thunder: "thunder.webp" } }), /backgrounds.backdrops.thunder: must be one of/);
	assert.throws(bad({ backdrops: { gloom: "../gloom.webp", calm: "calm.svg" } }), /gloom: file must be a .webp[\s\S]*calm: file must be a .webp/);
	const variant = { file: "rooms/study-dark.webp", size: [3200, 2000], window: [0.4, 0.1, 0.3, 0.4], windowHeader: [0.55, 0.08], spots: { sill: [[0.5, 0.52]] } };
	const themed = { settings: ["desk"], variants: { dark: variant } };
	assert.doesNotThrow(bad({ rooms: { study: themed }, props: { fan: prop } }));
	assert.throws(bad({ rooms: { study: { ...themed, variants: {} } } }), /variants must contain light or dark art/);
	assert.throws(bad({ rooms: { study: { ...themed, variants: { neon: variant } } } }), /unknown variant neon/);
	assert.throws(bad({ rooms: { study: { ...themed, variants: { dark: { ...variant, window: [0.8, 0.1, 0.3, 0.4] } } } } }), /room study variants.dark: window must be/);
	assert.throws(bad({ rooms: { study: { ...themed, variants: { dark: { ...variant, windowHeader: [0.55, -0.01] } } } } }), /room study variants.dark: windowHeader must be/);
	assert.throws(bad({ rooms: { study: { ...room, windowHeader: [0.55] } } }), /room study: windowHeader must be/);
	assert.throws(bad({ rooms: { study: { ...themed, variants: { dark: { ...variant, file: "../study.webp" } } } } }), /room study variants.dark: file must be/);
	assert.throws(bad({ rooms: { study: { ...room, settings: ["garden"] } } }), /room study: settings must list/);
	assert.throws(bad({ rooms: { study: { ...room, window: [0.8, 0.1, 0.3, 0.4] } } }), /room study: window must be/);
	assert.throws(bad({ rooms: { study: { ...room, spots: { roof: [[0.1, 0.1]] } } } }), /roof is not one of/);
	assert.throws(bad({ plates: { hills: { ...plate, season: "monsoon" } } }), /plate hills: season must be/);
	assert.throws(bad({ props: { fan: { ...prop, when: {} } } }), /prop fan: when must name at least one condition/);
	assert.throws(bad({ props: { fan: { ...prop, when: { dates: [["13-01", "12-31"]] } } } }), /when.dates must list/);
	assert.throws(bad({ props: { fan: { ...prop, when: { temperature: [30, 20] } } } }), /when.temperature must be/);
	assert.throws(bad({ rooms: { study: room }, props: { fan: { ...prop, rooms: ["attic"] } } }), /rooms must name rooms of this set/);
	assert.doesNotThrow(bad({ foregroundDesk: "backgrounds/foreground-desk.webp" }));
	for (const foregroundDesk of ["../foreground-desk.webp", "a//desk.webp", "a/./desk.webp", "desk.svg"])
		assert.throws(bad({ foregroundDesk }), /foregroundDesk must be a .webp path inside the set/);
	assert.doesNotThrow(bad({ cutaways: { "digging-ground": "cutaways/digging-ground.webp", "digging-folder-rose": "cutaways/digging-folder-rose.webp" } }));
	assert.throws(bad({ cutaways: [] }), /backgrounds.cutaways must be an object/);
	assert.throws(bad({ cutaways: { "delegating-pane": "cutaways/delegating-pane.webp" } }), /delegating-pane is not one of digging-ground/);
	for (const file of ["../digging-ground.webp", "cutaways//ground.webp", "digging-ground.png", 7])
		assert.throws(bad({ cutaways: { "digging-ground": file } }), /cutaways.digging-ground must be a .webp path inside the set/);
	assert.throws(bad({ lawns: {} }), /backgrounds: unknown field lawns/);
	assert.throws(() => parseManifest({ version: 1, size: [64, 64], expressions: idle, poses: { "idle-sat": { file: "a.svg", size: [10, 10], expression: "idle", face: [0, 0, 1, 1], mouth: [0.5, 0.5], facing: "front", setting: "garden" } } } as never), /setting must be one of/);
});

test("the small clankers' files stay inside the set", () => {
	const with_ = (small: unknown) => ({ version: 1, size: [8, 8], expressions: {}, clankers: { size: [8, 8], states: {}, harnesses: {}, small } });
	assert.doesNotThrow(() => parseManifest(with_({ pi: "clankers/pi/small" })));
	const turning = (turns: unknown) => ({ ...with_({ pi: "clankers/pi/small" }), clankers: { ...with_({ pi: "clankers/pi/small" }).clankers, turns } });
	assert.doesNotThrow(() => parseManifest(turning({ pi: [17, 11] })));
	const moving = (moves: unknown) => ({ ...with_({ pi: "clankers/pi/small" }), clankers: { ...with_({ pi: "clankers/pi/small" }).clankers, moves } });
	assert.doesNotThrow(() => parseManifest(moving({ pi: 13 })));
	for (const bad of [{ pi: 0 }, { pi: [13] }, 13]) assert.throws(() => parseManifest(moving(bad)), /clankers moves/);
	for (const bad of [{ pi: 17 }, { pi: [17] }, { pi: [17, 0] }, 17]) assert.throws(() => parseManifest(turning(bad)), /clankers turns/);
	for (const bad of [{ pi: "../small" }, { pi: "/small" }, { pi: 3 }, "clankers"]) assert.throws(() => parseManifest(with_(bad)), /clankers small/);
});
