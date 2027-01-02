// The desktop client's logic without Qt: the view and its panels (desktop/strip.mjs) and the comic layout engine
// (desktop/compose.mjs), which its QML imports. Plain JavaScript, so tsc leaves it out.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { activity, applyView, beats, caption, dateKey, dayLabel, emptyView, fileSize, markup, markWords, panelOf, panels, previewKind, readInput, shiftDay, stepDay, noteText, weekEnd, weekStrip, youSaid } from "../desktop/strip.mjs";
import { ACTIVITIES, FALLBACK, aimTail, clankerBalloonPath, clankerPaper, mergePoses, aimTrail, balloonPath, chain, cloudPath, chooseFraming, choosePose, chooseSide, composeStrip, panelLayout, jagged, liveActivity, metrics, peakRun, picked, plan, readPoses, selectionMoment, standIn, takeMenu } from "../desktop/compose.mjs";
import { EXPRESSIONS, LIVE_STATES, POSE_ACTIVITIES, fallbacks } from "../src/avatar.ts";
import { PAGE, pageTarget, rest, step, wheel } from "../desktop/scroll.mjs";
import { CALM_GROUND, PATTERNS, TIMES, WEATHER_MS, backdrop, cutaway, drawerPaper, fallingPath, graded, hourOf, look, moment, patternPath, place, skyLook, sunFor, sunKeys, sunTimes } from "../desktop/light.mjs";
import { CUTAWAY_PIECES as SCENE_CUTAWAY_PIECES, MAX_PROPS, focusBlur, panelScene, SEASONS as SCENE_SEASONS, SETTINGS as SCENE_SETTINGS, SPOTS, choosePlate, chooseProps, chooseRoom, mergeScenery, placeProps, placeRoom, readScenery, roomPoint, season } from "../desktop/scenery.mjs";
import { CUTAWAY_PIECES, SEASONS, SETTINGS, SPOTS as AVATAR_SPOTS } from "../src/avatar.ts";
import { DND_MODE, HYPR_REFRESH_EVENTS, MIN_USABLE_WINDOW_HEIGHT, MIN_USABLE_WINDOW_WIDTH, MODES_CALL, SCHEMES, SCHEME_CALL, TABS, appLaunchCommand, findJuneToplevel, frameIdentity, frameTarget, focusWindowDispatch, hyprAddress, isDark, isUsableWindowSize, juneWindowVisibility, normalizePage, normalizeTab, PAGES, parseModes, parseScheme, quietIn, setQuietCall } from "../desktop/desktop.mjs";
import { FACES, LOOKS, face, lines as consoleLines } from "../desktop/console.mjs";
import { LIVE_STATES as LIVE, RECENT_MS, cycleAction, excerpt, idleState, liveState, newReply, nextPatrolStep, patrolSeed, patrolStartX, readingTime, recent, shouldPopReply } from "../desktop/live.mjs";
import { AGENT_SECTIONS, COLUMNS, LEADER_HINTS, PROJECT_SECTIONS, bounceSection, cycleSection, dispatchNormalKey, helpSections, initialNormalMode, panelActions, panelCopyText, recallStep, suggestionStep } from "../desktop/keys.mjs";

import { replyParts } from "../src/artifact.ts";
import { fold } from "../src/transcript.ts";
import { LATE_MS } from "../src/written.ts";
import { excerpt as codeExcerpt, html as codeHtml } from "../desktop/Code.mjs";
import { panels as phonePanels, layout as phoneLayout, consoleStrip as phoneConsole, momentPanel } from "../android/js/june.mjs";
import { CLANKER_STATES, clankerArt, clankerColours, clankerLook, clankerPose, clankerRoute, clankerState, mergeClankers, readClankers, smallClanker } from "../desktop/clankers.mjs";
import { LAUNCHABLE_HARNESSES } from "../shared/harnesses.mjs";

test("Android keeps late timestamps beside the original words in receipt order", () => {
	const arrived = new Date(2026, 10, 30, 0, 50).getTime();
	const cases = [
		[undefined, undefined],
		[{ at: arrived - LATE_MS, received: arrived }, undefined],
		[{ at: arrived - LATE_MS - 1, received: arrived }, "written Mon 00:47 · arrived 00:50"],
		[{ at: new Date(2026, 10, 29, 22, 15).getTime(), received: arrived }, "written 2026-11-29 Sun 22:15 · arrived 00:50"],
		[{ at: arrived + 1, received: arrived, uncertain: true }, "written time unknown, device clock was wrong · arrived 00:50"],
	];
	const entries = cases.map(([written], id) => ({
		id, kind: "june.input", data: { source: "app", text: `message ${id}\nsecond line`, written, ref: `out-${id}` },
	}));
	const { items, state } = fold(entries, {});
	const expected = entries.map(({ data }, i) => [data.text, cases[i][1]]);
	const wordsAndLabel = ({ text, writtenLabel }) => [text, writtenLabel];
	assert.deepEqual(items.map(wordsAndLabel), expected);
	assert.deepEqual(items.map(({ ref }) => ref), entries.map(({ data }) => data.ref));
	assert.deepEqual(phonePanels(items, state, false).map(({ elements: [note] }) => [note.text, note.item.writtenLabel]), expected);
	assert.deepEqual(phoneConsole(items, state, false).map(({ lines: [line] }) => wordsAndLabel(line)), expected);
});

test("a captured TODO says so under its words on desktop and phone, with where the desk said it was made", () => {
	const arrived = new Date(2026, 11, 10, 10, 50).getTime();
	const entries = [
		{ id: 1, kind: "june.input", data: { source: "gui", text: "Fix the downspout", capture: true, where: "the desk, projects lens: work, nothing found", ref: "out-1" } },
		{ id: 2, kind: "june.input", data: { source: "app", text: "Buy milk", capture: true, ref: "out-2", written: { at: arrived - LATE_MS - 1, received: arrived } } },
		{ id: 3, kind: "june.input", data: { source: "gui", text: "hello", ref: "out-3" } },
	];
	const { items, state } = fold(entries, {});
	assert.deepEqual(items.map((i) => i.captureLabel), ["TODO capture · the desk, projects lens: work, nothing found", "TODO capture", undefined]);
	// The console style: marked + rather than ›, the capture's words above a late message's times.
	assert.deepEqual(phoneConsole(items, state, false).map(({ lines: [line] }) => [line.prefix, line.writtenLabel]), [
		["gui +", "TODO capture · the desk, projects lens: work, nothing found"],
		["+", "TODO capture\nwritten Thu 10:47 · arrived 10:50"],
		["gui ›", undefined],
	]);
});

test("artifacts remain whole beats on desktop and phone, including console, replay and streaming", () => {
	const body = '  “Email”—<literal>\n\n=source=\n' + "line\n".repeat(20);
	const text = `Here is the draft.\n\n#+begin_example\n${body}\n#+end_example\n\nKeep this explanation outside.`;
	const item = { ...june("a", text), parts: replyParts(text) };
	const artifact = result => result.flatMap(p => p.elements).find(e => e.artifact).artifact;
	const desktop = panels([item]);
	assert.equal(artifact(desktop).text, body);
	assert.equal(desktop.flatMap(p => p.elements).filter(e => e.artifact).length, 1);
	const state = { running: false };
	const phone = phonePanels([item], state, false);
	assert.equal(artifact(phone).text, body);
	assert.deepEqual(artifact(phone).excerpt, codeExcerpt(artifact(desktop)));
	assert.equal(phoneConsole([item], state, false).flatMap(p => p.lines).find(l => l.artifact).artifact.text, body);
	assert.equal(consoleLines(desktop.find(p => p.elements.some(e => e.artifact))).find(l => l.artifact).artifact.text, body);
	const view = applyView(emptyView(), { type: "view", reset: true, items: [item] });
	assert.deepEqual(panels(view.items), desktop);
	const live = { ...item, streaming: true };
	assert.equal(panels([live]).flatMap(p => p.elements).at(-1).streaming, true);
	assert.equal(panels([live]).flatMap(p => p.elements).find(e => e.artifact).streaming, false);
});

test("phone artifact previews use the existing host overlay, with a snapshot outside streaming balloons", async () => {
	const phone = await readFile(new URL("../android/src/main/kotlin/net/suderman/june/Strip.kt", import.meta.url), "utf8");
	assert.doesNotMatch(phone, /compose\.ui\.window\.Dialog/);
	assert.doesNotMatch(phone, /viewing by remember\(source\)/);
	assert.match(phone, /LocalArtifactPreview provides \{ viewing = listOf\(it\) to 0 \}/);
	assert.match(phone, /LocalArtifactPreview provides \{ viewing = it \}/);
});

test("artifact excerpts bound lines and characters without changing the copy source; token HTML stays escaped", () => {
	for (const body of ["", "short", "x".repeat(200000), "x\n".repeat(20000), "<script>&\t😀\n".repeat(200)]) {
		const a = { text: body, lines: body.split("\n").map(line => [["string", line]]) };
		const short = codeExcerpt(a);
		assert.ok(short.text.length <= 1600);
		assert.ok(short.text.split("\n").length <= 8);
		assert.equal(short.lines.map(l => l.map(t => t[1]).join("")).join("\n"), short.text);
		assert.equal(short.truncated, short.text !== body);
		assert.equal(a.text, body);
	}
	assert.doesNotMatch(codeHtml([[["string", "<img src=x>&"]]]), /<img/);
	assert.match(codeHtml([[["string", "<img src=x>&"]]]), /&lt;img src=x&gt;&amp;/);
});

const user = (id, text = "hi", source = "gui") => ({ kind: "user", id, source, text });
const june = (id, text = "hello", streaming = false) => ({ kind: "assistant", id, text, streaming, answers: "gui" });
const tool = (id, name = "read", summary = "x", status = "done") => ({ kind: "tool", id, name, summary, status });
const patter = (id, text = "hmm") => ({ kind: "patter", id, text });

const manifest = JSON.parse(await readFile(new URL("../templates/avatar/manifest.json", import.meta.url), "utf8"));
const POSES = readPoses(manifest, "file:///set/");
const pose = (id) => POSES.find((p) => p.id === id);

test("a reset replaces the view and changes put, replace, and drop items in order", () => {
	let view = applyView(emptyView(), { type: "view", reset: true, items: [user("u1"), june("a1")], state: { running: true, background: 0 }, earlier: true });
	assert.deepEqual(view.items.map((i) => i.id), ["u1", "a1"]);
	assert.equal(view.earlier, true);
	view = applyView(view, { type: "view", changes: [{ op: "put", item: june("a1", "hello there", true), after: "u1" }] });
	assert.equal(view.items[1].text, "hello there");
	view = applyView(view, { type: "view", changes: [{ op: "put", item: patter("p1"), after: null }, { op: "drop", id: "u1" }] });
	assert.deepEqual(view.items.map((i) => i.id), ["p1", "a1"]);
	assert.equal(view.state.running, true, "a change without state keeps the old state");
	const same = applyView(view, { type: "accepted", requestId: "r", submissionId: 3 });
	assert.equal(same, view, "other replies leave the view alone");
});

test("a reply splits into beats: short paragraphs join the next, a list stays with its introduction, four at most", () => {
	assert.deepEqual(beats("ok."), ["ok."]);
	assert.deepEqual(beats("here's the shape of today.\n\nWork\n\n- servers\n- tabs"), ["here's the shape of today.\n\nWork\n\n- servers\n- tabs"]);
	const long = (n) => `${"word ".repeat(30)}${n}`;
	assert.deepEqual(beats(`${long(1)}\n\n${long(2)}\n\n- a\n- b`), [long(1), `${long(2)}\n\n- a\n- b`]);
	assert.equal(beats([1, 2, 3, 4, 5, 6].map(long).join("\n\n")).length, 4);
	assert.deepEqual(beats("\n\n  \n\n"), []);
	// While a list streams in, its marker arrives before its words; the beats must not split and rejoin around it.
	const reply = `${long(1)}\n\n1. The north entrance.\n2. The piano.\n\n${long(2)}`;
	let count = 0;
	for (let n = 1; n <= reply.length; n++) {
		const next = beats(reply.slice(0, n)).length;
		assert.ok(next >= count, `beats never shrink while the reply grows (${JSON.stringify(reply.slice(0, n).slice(-8))})`);
		count = next;
	}
	assert.deepEqual(beats(reply), [`${long(1)}\n\n1. The north entrance.\n2. The piano.`, long(2)]);
});

test("panels hold elements: the user's note, June's beats, tools gathered, one thought, and bursts", () => {
	const strip = panels([
		june("a0", "earlier"),
		user("u1", "check the servers"),
		patter("p1", "first"),
		tool("t1"),
		tool("t2"),
		june("a1", "  "),
		patter("p2", "second"),
		june("a2", `${"x".repeat(150)}\n\n${"y".repeat(150)}`, true),
		{ kind: "note", id: "n1", text: "model failed, retrying" },
		{ ...june("a3"), private: true },
		user("u2"),
		{ ...june("a4", ""), error: "boom" },
	]);
	assert.deepEqual(strip.map((p) => p.id), ["a0", "u1", "u2"]);
	assert.equal(strip[0].user, null);
	assert.deepEqual(strip[1].elements.map((e) => e.kind), ["user", "tools", "thought", "june", "june", "burst"]);
	assert.deepEqual(strip[1].elements[1].items.map((i) => i.id), ["t1", "t2"]);
	assert.equal(strip[1].elements[2].item.text, "second", "a panel keeps only its latest thought");
	assert.deepEqual(strip[1].elements.filter((e) => e.kind === "june").map((e) => e.streaming), [false, true], "only the last beat is still being written");
	assert.deepEqual(strip[2].elements.map((e) => e.kind), ["user", "burst"]);
});

test("a note carries the files it brought as cards, in words only for the console, closed once the inbox drops them", () => {
	const at = Date.UTC(2026, 10, 1, 12);
	const day = 24 * 60 * 60_000;
	const item = { ...user("u1", "read these"), at, imageCount: 1, files: [{ name: "Report.pdf", size: 3_400_000, path: "/inbox/a", mimeType: "application/pdf" }, { name: "notes.txt", size: 812, path: "/inbox/b" }] };
	const [fresh] = panels([item], at + day);
	const note = fresh.elements[0];
	assert.equal(note.text, "read these", "the comic draws pictures and files, so the note says only the words");
	assert.deepEqual(note.files, [{ n: 0, name: "Report.pdf", size: "3.2 MB", type: "application/pdf", preview: "pdf", expired: false }, { n: 1, name: "notes.txt", size: "812 B", type: "", preview: "file", expired: false }]);
	assert.deepEqual(["image/jpeg", "application/pdf", "text/html", "text/markdown", "application/json", "video/mp4", "audio/mpeg", "application/zip", ""].map(previewKind), ["picture", "pdf", "html", "text", "text", "video", "audio", "file", "file"]);
	assert.equal(noteText(item), "read these\n+ picture\n+ Report.pdf\n+ notes.txt", "the console still says them");
	assert.deepEqual(panels([item], at + 31 * day)[0].elements[0].files.map((f) => f.expired), [true, true], "past the inbox's 30 days");
	assert.deepEqual(panels([user("u2", "hi")])[0].elements[0].files, []);
	assert.deepEqual([fileSize(0), fileSize(14_336), fileSize(undefined)], ["0 B", "14 KB", ""]);
});

test("a crowded exchange continues in the next panel, taking the tools and thought that lead into the balloon", () => {
	// Jon's panel: a long message, a first reply, tool calls, a second reply, and a thought.
	const strip = panels([user("u1", "x".repeat(420)), june("a1", "got it on the retakes."), tool("t1", "work"), tool("t2", "journal"), june("a2", "that clears three things off the plate."), patter("p1", "a minute of calendar plumbing")]);
	assert.deepEqual(strip.map((p) => p.elements.map((e) => e.kind)), [["user", "june"], ["tools", "june", "thought"]]);
	assert.equal(strip[1].id, "t1", "the new panel is named for what opens it");
	assert.equal(strip[1].user, null);
});

test("a long exchange continues in the next panel at a beat, and its ids stay stable", () => {
	const para = (n) => `${"words ".repeat(50)}${n}`;
	const strip = panels([user("u1"), june("a1", [1, 2, 3, 4].map(para).join("\n\n"))]);
	assert.ok(strip.length >= 2, `${strip.length} panels`);
	assert.equal(strip[0].id, "u1");
	assert.match(strip[1].id, /^a1#\d$/);
	const short = panels([user("u1", "a quick joke"), june("a1", "and the punchline.")]);
	assert.equal(short.length, 1, "a joke and its punchline share a panel");
	assert.equal(strip[1].user, null);
	assert.ok(strip.every((p) => p.elements.length > 0));
});

test("a failed tool keeps its first line in the caption, and summaries read as narration", () => {
	assert.equal(caption({ name: "bash", summary: "khal new", status: "error", error: "no such calendar" }), "bash · khal new · failed: no such calendar");
	assert.equal(caption({ name: "read", summary: "path=/home/jon/.local/share/june/MEMORY.org offset=1 limit=100", status: "done" }), "read · MEMORY.org");
	assert.equal(caption({ name: "org_read_task", summary: "file=projects/nterchange/nterchange.org heading=Remove old migration servers", status: "done" }), "org_read_task · nterchange.org Remove old migration servers");
});

test("markup draws June's Org, escapes everything, and still reads the Markdown a model slips into", () => {
	const out = markup("update their **résumés**.\nrun `nix flake check`, see [the notes](https://x.y) & <b>this</b>", { stress: "S", code: "C" });
	assert.equal(out, 'update their <span style="S">résumés</span>.<br>run <span style="C">nix flake check</span>, see <a href="https://x.y">the notes</a> &amp; &lt;b&gt;this&lt;/b&gt;');
	assert.equal(markup("a *bold* and _under_, but not snake_case_name or 2*3*4", { stress: "S" }), 'a <span style="S">bold</span> and <u>under</u>, but not snake_case_name or 2*3*4');
	assert.equal(markup("Some /italic/ and +gone+; /home/alex/src/ stays a path."), "Some <i>italic</i> and <s>gone</s>; /home/alex/src/ stays a path.");
	assert.equal(markup("Open =~/org/x.org= or run ~ls -la~.", { code: "C" }), 'Open <span style="C">~/org/x.org</span> or run <span style="C">ls -la</span>.');
	assert.equal(markup("* Plan\n#+TITLE: gone\n#+begin_src sh\n  echo *x*\n#+end_src\nafter", { stress: "S", code: "C" }), '<span style="S">Plan</span><br><span style="C">&nbsp;&nbsp;echo *x*</span><br>after', "a heading loses its stars, keywords go, and a block stays as written");
	assert.equal(markup("## Heading\n> quoted"), '<span style="font-weight:800">Heading</span><br>quoted');
});

test("input reads commands, refuses /new, and submits anything else; the badge says what June is doing", () => {
	assert.deepEqual(readInput("/compact keep the server notes"), { kind: "command", name: "compact", args: "keep the server notes" });
	assert.equal(readInput("/new").kind, "refuse");
	assert.deepEqual(readInput("/nonsense here"), { kind: "submit", text: "/nonsense here" });
	assert.deepEqual(readInput("  "), { kind: "empty" });
	const idle = { running: false, background: 0, compacting: false };
	assert.equal(activity(idle, false), "offline");
	assert.equal(activity({ ...idle, running: true }, true), "thinking");
	assert.equal(activity({ ...idle, background: 2 }, true), "2 briefs running");
	assert.equal(activity(idle, true), "");
});

test("the desktop client's expression chains match the daemon's vocabulary", () => {
	assert.deepEqual(Object.keys(FALLBACK).sort(), Object.keys(EXPRESSIONS).filter((e) => e !== "idle").sort());
	for (const name of [...Object.keys(EXPRESSIONS), "no-such-face"]) assert.deepEqual(chain(name), fallbacks(name), name);
});

test("June's activity in the live panel comes from runtime state: thinking, then working, then her own words", () => {
	const busy = { running: true, background: 0, compacting: false };
	const panel = (...kinds) => ({ id: "p", elements: kinds.map((k) => (typeof k === "string" ? { kind: k } : k)) });
	const writing = { kind: "june", text: "two need a reply", streaming: true };
	assert.equal(liveActivity(busy, panel("user")), "thinking", "before her first words");
	assert.equal(liveActivity(busy, panel("user", "thought")), "thinking", "patter alone is still thinking");
	assert.equal(liveActivity(busy, panel("user", { kind: "june", text: "i'll check.", streaming: false }, "tools", "thought")), "working", "tools since her last words, patter coming through");
	assert.equal(liveActivity(busy, panel("user", "tools", writing)), null, "writing her reply: her expression shows");
	assert.equal(liveActivity(busy, panel("user", { kind: "june", text: "", streaming: true })), "thinking", "a reply with no words yet");
	assert.equal(liveActivity({ ...busy, running: false, compacting: true }, panel("user")), "working", "tidying up while compacting");
	assert.equal(liveActivity({ ...busy, running: false }, panel("user", "tools")), null, "no run: the panel settles");
	assert.deepEqual(ACTIVITIES, [...POSE_ACTIVITIES], "the desktop client's activities match the daemon's");
});

test("activity poses show only while she is doing it, never as a reaction", () => {
	const doing = POSES.filter((p) => p.activity);
	assert.ok(doing.some((p) => p.activity === "working") && doing.some((p) => p.activity === "thinking"));
	assert.equal(choosePose(POSES, { activity: "working" }).activity, "working");
	assert.equal(choosePose(POSES, { activity: "thinking" }).id, "thinking-finger-tapping");
	assert.equal(choosePose(POSES, { activity: "watching", expression: "curious" }).id, "curious-head-tilt", "no watching pose: her expression instead");
	for (const expression of [...Object.keys(EXPRESSIONS), "no-such-face"])
		for (const seed of ["a", "b", "c", "d"]) assert.equal(choosePose(POSES, { expression }, "", seed).activity, null, `${expression}: a reaction pose`);
	const twoAtWork = POSES.filter((p) => p.activity === "working").map((p) => p.id);
	assert.notEqual(choosePose(POSES, { activity: "working" }, twoAtWork[0], "x").id, twoAtWork[0], "variety among working poses too");
});

test("poses are read leniently from a manifest, and chosen by name, expression chain, and variety", () => {
	assert.equal(POSES.length, Object.keys(manifest.poses).length);
	assert.equal(pose("playful-wink-pointing").mirror, false);
	assert.equal(pose("idle-attentive").url, "file:///set/poses/idle-attentive.svg");
	const read = readPoses({ poses: { ok: { file: "a.png", size: [10, 10], expression: "idle", face: [0.1, 0.1, 0.5, 0.5], mouth: [0.3, 0.4], facing: "up" }, "no-face": { file: "b.png", size: [10, 10], expression: "idle", mouth: [0.3, 0.4] } } }, "");
	assert.deepEqual(read.map((p) => [p.id, p.facing]), [["ok", "front"]], "a pose without a face is skipped; an unknown facing reads as front");

	assert.equal(choosePose(POSES, { pose: "thoughtful-pen" }).id, "thoughtful-pen");
	assert.equal(choosePose(POSES, { expression: "indignant" }).id, "exasperated-facepalm", "indignant falls back to exasperated");
	assert.equal(choosePose(POSES, { expression: "bashful" }).expression, "warm");
	assert.equal(choosePose(POSES, { pose: "no-such-pose", expression: "smug" }).id, "smug-chin-on-hand");
	const twins = [...POSES, { ...pose("smug-chin-on-hand"), id: "smug-arms-folded" }];
	assert.notEqual(choosePose(twins, { expression: "smug" }, "smug-chin-on-hand", "x").id, "smug-chin-on-hand", "the previous panel's pose is avoided when another fits");
	assert.equal(choosePose(twins, { expression: "smug" }, "", "seed").id, choosePose(twins, { expression: "smug" }, "", "seed").id, "a seed keeps the choice");
	assert.equal(choosePose([], {}), null);
	assert.deepEqual(standIn({ id: "x", elements: [{ kind: "burst" }] }, false), { expression: "exasperated" });
	assert.deepEqual(standIn({ id: "x", elements: [] }, true), { expression: "curious" });
	// A settled panel waiting for the director listens; it never reacts to a reply it has not read.
	const work = [{ kind: "tools", items: [{}, {}, {}] }];
	for (const id of Array.from({ length: 50 }, (_, i) => `panel-${i}`)) for (const elements of [[], work]) assert.ok(["idle", "curious"].includes(standIn({ id, elements }, false).expression), id);
});

test("face mark overrides follow their source set and leave the pose's marks intact", () => {
	const poses = { wink: { ...manifest.poses["playful-wink-pointing"], marks: ["sparkle", "sweat"] } };
	const faceMarks = { sparkle: "marks/sparkle.webp", sweat: "../sweat.webp", star: "marks/star.webp" };
	const [local] = readPoses({ poses, faceMarks }, "file:///personal/");
	const [phone] = readPoses({ poses, faceMarks }, "daemon:");
	const [base] = readPoses({ poses }, "file:///base/");
	assert.deepEqual(local.faceMarks, { sparkle: "file:///personal/marks/sparkle.webp" });
	assert.deepEqual(phone.faceMarks, { sparkle: "daemon:marks/sparkle.webp" });
	assert.deepEqual(base.faceMarks, {});
	assert.deepEqual(local.marks, ["sparkle", "sweat"]);
});

test("June alternates sides, except when a pose that may not be mirrored would face away from the words", () => {
	assert.equal(chooseSide(undefined, pose("idle-attentive")), "left");
	assert.equal(chooseSide("left", pose("idle-attentive")), "right");
	assert.equal(chooseSide("right", pose("smug-chin-on-hand")), "left", "a mirrorable pose keeps the alternation");
	assert.equal(chooseSide("left", pose("smug-chin-on-hand")), "right");
	assert.equal(chooseSide("left", pose("playful-wink-pointing")), "left", "she faces right and may not be flipped, so she stays on the left");
	assert.equal(chooseSide("right", pose("playful-wink-pointing")), "left");
	let side;
	const sides = ["idle-attentive", "curious-head-tilt", "laughing-head-back", "thoughtful-pen"].map((id) => (side = chooseSide(side, pose(id))));
	assert.deepEqual(sides, ["left", "right", "left", "right"]);
});

const overlaps = (a, b, slack = 0) => a.x < b.x + b.w - slack && b.x < a.x + a.w - slack && a.y < b.y + b.h - slack && b.y < a.y + a.h - slack;
const inside = (a, b, slack = 0.5) => a.x >= b.x - slack && a.y >= b.y - slack && a.x + a.w <= b.x + b.w + slack && a.y + a.h <= b.y + b.h + slack;

// Element sets measured as QML would, each no wider than the column it was given.
const sets = (width) => {
	const t = metrics(width).textWidth;
	const w = (f) => Math.min(t, Math.round(t * f));
	return {
		joke: [{ kind: "user", w: w(0.7), h: 44 }, { kind: "june", w: w(0.85), h: 70 }],
		report: [{ kind: "user", w: w(0.5), h: 44 }, { kind: "card", w: Math.min(220, w(0.4)), h: 110 }, { kind: "june", w: w(0.55), h: 160 }, { kind: "june", w: w(0.9), h: 70 }],
		musing: [{ kind: "thought", w: w(0.6), h: 54 }, { kind: "chip", w: w(0.4), h: 28 }, { kind: "june", w: w(1), h: 120 }],
		wall: [{ kind: "user", w: w(1), h: 120 }, { kind: "june", w: w(1), h: 760 }, { kind: "burst", w: w(0.8), h: 80 }],
		alone: [{ kind: "june", w: w(0.4), h: 44 }],
	};
};

test("every composition keeps words in the panel, apart from each other, and off June's face, at every width", () => {
	for (const width of [820, 640, 460, 340]) {
		for (const [name, elements] of Object.entries(sets(width))) {
			for (const side of ["left", "right"]) {
				for (const p of [pose("idle-attentive"), pose("smug-chin-on-hand"), pose("playful-wink-pointing"), pose("content-standing-mug")]) {
					const at = `${width} ${name} ${side} ${p.id}`;
					const out = plan({ width, side, pose: p, elements });
					const panel = { x: 0, y: 0, w: width, h: out.height };
					assert.equal(out.elements.length, elements.length, at);
					for (const [i, e] of out.elements.entries()) {
						assert.ok(inside(e, panel), `${at}: element ${i} leaves the panel`);
						assert.ok(!overlaps(e, out.face, 1), `${at}: element ${i} covers her face`);
						for (const other of out.elements.slice(i + 1)) assert.ok(!overlaps(e, other), `${at}: elements overlap`);
					}
					assert.ok(inside(out.clip, panel), `${at}: art area leaves the panel`);
					assert.ok(inside(out.face, out.clip, 1), `${at}: her face is cropped`);
					assert.ok(inside(out.face, out.art, 1), `${at}: her face is outside her image`);
					assert.ok(out.face.w >= Math.min(60, width * 0.15), `${at}: face only ${Math.round(out.face.w)} px wide`);
					for (const mark of out.marks) assert.ok(inside({ x: mark.x, y: mark.y, w: mark.size, h: mark.size }, out.clip), `${at}: a mark leaves the art`);
				}
			}
		}
	}
});

test("words take the far side from June: her balloons sit toward her, the user's notes away", () => {
	const els = sets(820).joke;
	const left = plan({ width: 820, side: "left", pose: pose("idle-attentive"), elements: els });
	assert.ok(left.face.x + left.face.w < left.elements[1].x, "June on the left, her balloon to her right");
	assert.ok(left.elements[0].x + left.elements[0].w > left.elements[1].x + left.elements[1].w, "the user's note reaches further from her");
	const right = plan({ width: 820, side: "right", pose: pose("idle-attentive"), elements: els });
	assert.ok(right.face.x > right.elements[1].x + right.elements[1].w, "June on the right, her balloon to her left");
	assert.ok(right.elements[0].x < right.elements[1].x, "the user's note starts further from her");
	const report = plan({ width: 820, side: "left", pose: pose("thoughtful-pen"), elements: sets(820).report });
	assert.equal(report.elements[1].y, report.elements[2].y, "a status card shares a row with the balloon after it");
	assert.ok(report.elements[1].x > report.elements[2].x, "the card on the outside, the balloon toward June");
});

test("tails leave the side facing June, join the outline, and point at her mouth without reaching her face", () => {
	for (const side of ["left", "right"]) {
		const out = plan({ width: 820, side, pose: pose("idle-attentive"), elements: sets(820).report });
		for (const e of out.elements.filter((e) => e.tail)) {
			const { edge, at, tip } = e.tail;
			const base = edge === "bottom" || edge === "top" ? { x: e.x + at, y: edge === "top" ? e.y : e.y + e.h } : { x: edge === "left" ? e.x : e.x + e.w, y: e.y + at };
			const end = { x: e.x + tip.x, y: e.y + tip.y };
			assert.ok(["top", "bottom", side].includes(edge), `${side}: tail on the ${edge}`);
			assert.ok(edge === side || (end.y < e.y) === (edge === "top"), `${side}: a top or bottom tail points out of the balloon`);
			assert.ok(Math.hypot(end.x - out.mouth.x, end.y - out.mouth.y) < Math.hypot(base.x - out.mouth.x, base.y - out.mouth.y), `${side}: the tail points toward her mouth`);
			assert.ok(!overlaps({ x: end.x, y: end.y, w: 1, h: 1 }, out.face), `${side}: the tail stops short of her face`);
			assert.ok(end.x >= 0 && end.x <= 820 && end.y >= 0 && end.y <= out.height, `${side}: the tail stays in the panel`);
			for (const other of out.elements.filter((o) => o !== e)) assert.ok(!overlaps({ x: end.x, y: end.y, w: 1, h: 1 }, other), `${side}: the tail runs into another balloon`);
		}
	}
	// A long note pushes two consecutive balloons below her face: they are one speech and share one tail.
	const run = plan({ width: 820, side: "left", pose: pose("idle-attentive"), elements: [{ kind: "user", w: 400, h: 420 }, { kind: "june", w: 300, h: 70 }, { kind: "june", w: 300, h: 70 }] });
	assert.ok(run.elements[1].y > run.face.y + run.face.h, "the balloons start below her face");
	assert.deepEqual(run.elements.map((e) => Boolean(e.tail)), [false, true, false], "only the balloon nearest her mouth has a tail");
	const { edge, at, tip } = run.elements[1].tail;
	assert.ok(["top", "left"].includes(edge), `it leaves an edge toward her, not the ${edge}`);
	const base = edge === "top" ? { x: at, y: 0 } : { x: 0, y: at };
	assert.ok(Math.hypot(tip.x - base.x, tip.y - base.y) >= 20, "a real tail, not a stub");
	// Jon's case: June in an inset above and to the right of a balloon, far up the panel. The tail may not bend past 50°.
	const below = aimTail({ x: 40, y: 640, w: 620, h: 100 }, { x: 760, y: 300 }, { x: 700, y: 120, w: 200, h: 230 }, "right");
	const normal = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }[below.edge];
	const root = below.edge === "top" || below.edge === "bottom" ? [below.at, below.edge === "top" ? 0 : 100] : [below.edge === "left" ? 0 : 620, below.at];
	const v = [below.tip.x - root[0], below.tip.y - root[1]];
	const lean = Math.acos((v[0] * normal[0] + v[1] * normal[1]) / Math.hypot(...v));
	assert.ok(lean <= (50 * Math.PI) / 180 + 1e-6, `the tail leans ${Math.round((lean * 180) / Math.PI)}° from its edge`);
	assert.equal(below.edge, "top", "far below her, the top edge bends least");
	assert.equal(aimTail({ x: 400, y: 20, w: 40, h: 40 }, { x: 250, y: 120 }, { x: 180, y: 40, w: 120, h: 140 }, "left"), null, "a balloon too small for a base gets no tail rather than a broken one");
	const pill = aimTail({ x: 400, y: 20, w: 90, h: 40 }, { x: 250, y: 120 }, { x: 180, y: 40, w: 120, h: 140 }, "left");
	assert.ok(pill.at - pill.base / 2 >= 20 && pill.at + pill.base / 2 <= 90 - 20, "a narrow pill's base stays on its straight run");
	const short = aimTail({ x: 400, y: 20, w: 200, h: 40 }, { x: 250, y: 120 }, { x: 180, y: 40, w: 120, h: 140 }, "left");
	assert.equal(short.edge, "bottom", "a balloon too short for a side tail takes it from the bottom when her mouth is lower");
	assert.equal(aimTail({ x: 400, y: 200, w: 200, h: 40 }, { x: 250, y: 120 }, { x: 180, y: 40, w: 120, h: 140 }, "left").edge, "top", "and from the top when it is higher");
});

test("tool cards and thoughts do not end a speech: the balloon after them shares the tail", () => {
	// As in Jon's panel: a tall first balloon beside her inset, then a card, then a balloon below her face.
	const out = plan({ width: 820, side: "right", pose: pose("thoughtful-pen"), elements: [{ kind: "june", w: 420, h: 300 }, { kind: "card", w: 380, h: 70 }, { kind: "june", w: 420, h: 70 }, { kind: "thought", w: 420, h: 70 }] });
	assert.ok(out.elements[2].y > out.face.y + out.face.h, "the second balloon is below her face");
	assert.ok(out.elements[0].tail, "the first balloon points at her");
	assert.equal(out.elements[2].tail, undefined, "the balloon after the card is the same speech");
	const t = out.elements[3].trail;
	if (t) for (const c of [14, 30]) {
		const p = { x: out.elements[3].x + t.x + t.dx * c, y: out.elements[3].y + t.y + t.dy * c, w: 1, h: 1 };
		for (const other of out.elements.slice(0, 3)) assert.ok(!overlaps(p, other), "the trail stays off the balloons");
	}
	const boxed = aimTrail({ x: 100, y: 100, w: 200, h: 60 }, { x: 600, y: 0, w: 100, h: 100 }, [{ x: 0, y: 0, w: 800, h: 98 }, { x: 0, y: 162, w: 800, h: 100 }, { x: 302, y: 0, w: 400, h: 400 }, { x: 0, y: 0, w: 98, h: 400 }]);
	assert.equal(boxed, null, "boxed in on every side: no trail");
	assert.equal(aimTail({ x: 100, y: 100, w: 300, h: 80 }, { x: 600, y: 140 }, { x: 560, y: 60, w: 120, h: 160 }, "right", [{ x: 402, y: 0, w: 140, h: 400 }, { x: 0, y: 0, w: 800, h: 98 }, { x: 0, y: 182, w: 800, h: 100 }]), null, "boxed in on every edge: no tail");
});

test("a thought's trail starts at the cloud's corner nearest her face and drifts toward it", () => {
	const face = { x: 700, y: 40, w: 200, h: 230 };
	const below = aimTrail({ x: 40, y: 600, w: 560, h: 110 }, face);
	assert.deepEqual([below.x, below.y], [560 - 18, 6], "the top right corner, toward her above and to the right");
	assert.ok(below.dx > 0 && below.dy < 0, "drifting up and right");
	const level = aimTrail({ x: 300, y: 100, w: 300, h: 80 }, { x: 40, y: 60, w: 180, h: 200 });
	assert.ok(level.x < 150 && level.dx < 0, "she is to the left: it leaves the left side, heading left");
	for (const side of ["left", "right"]) {
		const out = plan({ width: 820, side, pose: pose("idle-attentive"), elements: sets(820).musing });
		const t = out.elements[0].trail;
		const fx = out.face.x + out.face.w / 2 - (out.elements[0].x + t.x);
		assert.ok(Math.sign(t.dx) === Math.sign(fx), `${side}: the trail heads toward her`);
	}
});

test("the words set the panel's height; the art is framed to it, and long words stand June behind a desk", () => {
	const m = metrics(820);
	const small = plan({ width: 820, side: "left", pose: pose("idle-attentive"), elements: sets(820).alone });
	assert.equal(small.height, m.minHeight, "a short reply gets a compact panel");
	assert.equal(small.framing, "close-up", "a compact panel gets a close-up");
	assert.equal(small.clip.inset, false);
	const medium = plan({ width: 820, side: "left", pose: pose("idle-attentive"), elements: sets(820).report });
	assert.ok(medium.height > small.height);
	assert.ok(["head", "bust"].includes(medium.framing), medium.framing);
	assert.ok(medium.art.y + medium.art.h >= medium.height - 1, "her image reaches the bottom of the panel: no floating torso");
	const wall = plan({ width: 820, side: "right", pose: pose("idle-attentive"), elements: sets(820).wall });
	assert.ok(wall.height > m.maxArt, "the panel grows with the words");
	assert.equal(wall.clip.inset, false, "and June stays in the panel");
	assert.equal(wall.desk.y + wall.desk.h, wall.height, "behind a desk at its bottom");
	assert.ok(wall.face.x > 820 / 2, "on her side");
	assert.equal(chooseFraming(820, 600, { framings: ["bust"] }), "bust", "only framings the pose supports");
	assert.equal(chooseFraming(820, 200, pose("idle-attentive"), "waist"), "waist", "a hint wins when the pose supports it");
});

test("a long panel stands art drawn to her feet on its floor, and puts art cut at her hips behind a desk", () => {
	const m = metrics(820);
	const words = sets(820).wall;
	assert.ok(!pose("idle-attentive").framings.includes("full"), "a pose that names no framings never claims full");
	for (const side of ["left", "right"]) {
		const out = plan({ width: 820, side, pose: pose("content-standing-mug"), elements: words });
		assert.ok(out.height > m.maxArt + m.pad, "a long panel");
		assert.equal(out.clip.inset, false, `${side}: no inset`);
		assert.equal(out.desk, null, `${side}: she needs no desk`);
		assert.equal(out.framing, "full");
		assert.ok(out.art.y + out.art.h >= out.height - 1, `${side}: her figure reaches the bottom of the panel`);
		for (const e of out.elements) assert.ok(!overlaps(e, out.face, 1), `${side}: words stay off her face`);
	}
	// A long figure, ten faces tall: whole on the floor when there is room; legs cropped only to keep a readable face.
	const longFigure = { ...pose("content-standing-mug"), face: { x: 0.42, y: 0.09, w: 0.16, h: 0.095 }, figure: { x: 0.2, y: 0.04, w: 0.6, h: 0.96 } };
	const roomy = plan({ width: 820, side: "left", pose: longFigure, elements: [{ kind: "june", w: 400, h: 1800 }] });
	assert.equal(roomy.framing, "full");
	assert.ok(roomy.art.y + 0.04 * roomy.art.h >= -0.5 && roomy.art.y + roomy.art.h <= roomy.height + 1 && roomy.art.y + roomy.art.h >= roomy.height - 1, "all of her, standing on the floor");
	const snug = plan({ width: 820, side: "left", pose: longFigure, elements: [{ kind: "june", w: 400, h: 600 }] });
	assert.ok(snug.face.h >= 89, `a readable face before all of her, ${snug.face.h}`);
	assert.ok(snug.art.y + snug.art.h > snug.height, "so her legs run off the panel");
	// Leaning, most of her lies to one side of her face: she shrinks to keep it on the panel rather than lose it off the edge.
	const leaning = { ...pose("content-standing-mug"), mirror: false, face: { x: 0.2, y: 0.09, w: 0.16, h: 0.1 }, figure: { x: 0.05, y: 0.04, w: 0.85, h: 0.9 } };
	const leanRight = plan({ width: 1040, side: "right", pose: leaning, elements: [{ kind: "june", w: 400, h: 1400 }] });
	assert.equal(leanRight.framing, "full");
	const figureRight = leanRight.art.x + (leaning.figure.x + leaning.figure.w) * leanRight.art.w;
	assert.ok(figureRight <= leanRight.width + 0.5, `all of her is on the panel, to ${figureRight}`);
	assert.ok(leanRight.face.h >= 89, "and her face stays readable");
	// On a phone, art drawn to her feet runs the length of the panel behind the words; art cut at her hips does not.
	const standing = { ...pose("content-standing-mug"), figure: { x: 0.2, y: 0.05, w: 0.6, h: 0.75 } };
	const phone = plan({ width: 390, side: "left", pose: standing, elements: [{ kind: "june", w: 340, h: 900 }] });
	assert.ok(phone.metrics.stacked);
	assert.equal(phone.clip.h, phone.height, "seen down to the bottom of the panel");
	const feet = phone.art.y + (standing.figure.y + standing.figure.h) * phone.art.h;
	assert.ok(feet > phone.elements[0].y, `her feet run on behind the words, at ${feet}`);
	const hipPhone = plan({ width: 390, side: "left", pose: pose("idle-attentive"), elements: [{ kind: "june", w: 340, h: 900 }, { kind: "june", w: 340, h: 300 }] });
	assert.ok(hipPhone.clip.h < hipPhone.height, "art cut at her hips stops behind her first balloon");
	const huge = plan({ width: 820, side: "left", pose: pose("content-standing-mug"), elements: [{ kind: "june", w: 400, h: 3000 }] });
	assert.equal(huge.clip.inset, false, "however tall the panel, drawn feet need no inset");
	assert.equal(huge.framing, "full");
	assert.ok(huge.art.y + huge.art.h >= huge.height - 1, "she stands on the floor");

	for (const side of ["left", "right"]) {
		const out = plan({ width: 820, side, pose: pose("idle-attentive"), elements: [{ kind: "june", w: 400, h: 1500 }] });
		assert.equal(out.clip.inset, false, `${side}: no inset for hip art`);
		assert.equal(out.desk.y + out.desk.h, out.height, `${side}: the desk is at the bottom of the panel`);
		assert.equal(out.clip.h, out.desk.y, `${side}: her art stops at the desk`);
		assert.ok(out.art.y + out.art.h >= out.desk.y, `${side}: her cut is behind the desk's edge`);
		assert.ok(out.face.y >= 0 && out.face.y + out.face.h < out.desk.y, `${side}: her face above the desk`);
	}
	const front = (setting) => plan({ width: 820, side: "left", pose: { ...pose("idle-attentive"), setting }, elements: [{ kind: "june", w: 400, h: 1500 }] }).desk.front;
	assert.notEqual(front("kitchen"), front("desk"), "a counter in the kitchen, a desk at her desk");
	assert.equal(front("standing"), front("kitchen"));
	const cutCrown = plan({ width: 820, side: "left", pose: { ...pose("idle-attentive"), figure: { x: 0.1, y: 0, w: 0.8, h: 1 } }, elements: [{ kind: "june", w: 400, h: 1500 }] });
	assert.equal(cutCrown.desk, null, "a crown the drawing cuts has to meet an edge");
	assert.equal(cutCrown.clip.inset, true);
	assert.ok(cutCrown.art.y <= cutCrown.clip.y, "the cut sits on or above the inset's top edge");
	const short = plan({ width: 820, side: "left", pose: pose("content-standing-mug"), elements: sets(820).joke });
	assert.notEqual(short.framing, "full", "a tall pose in a short panel is framed like any other");
	assert.equal(short.desk, null);
	assert.equal(chooseFraming(820, 800, pose("idle-attentive")), "waist", "full only for poses that name it");
});

test("a pose facing away from the words is mirrored where allowed, and a lettered one never is", () => {
	const els = sets(820).joke;
	assert.equal(plan({ width: 820, side: "left", pose: pose("curious-head-tilt"), elements: els }).mirror, true, "facing left, placed left: flipped to face the words");
	assert.equal(plan({ width: 820, side: "right", pose: pose("curious-head-tilt"), elements: els }).mirror, false);
	assert.equal(plan({ width: 820, side: "right", pose: pose("playful-wink-pointing"), elements: els }).mirror, false, "never mirrored");
	assert.equal(plan({ width: 820, side: "left", pose: null, elements: els }).art, null, "no art set: words only");
});

test("narrow strips give the words more of the width, and a phone-narrow one stacks June above them", () => {
	assert.ok(metrics(560).textWidth / 560 > metrics(820).textWidth / 820);
	assert.equal(metrics(340).textWidth, 340 - 2 * metrics(340).pad, "full width for the words");
	const elements = sets(360).report;
	const out = plan({ width: 360, side: "right", pose: pose("idle-attentive"), elements });
	assert.equal(out.clip.w, 360, "a band across the panel");
	const lead = elements.findIndex((e) => e.kind === "june");
	assert.ok(lead > 1, "the report set opens with the user's note and a status card");
	assert.ok(out.elements.slice(0, lead).every((e) => e.y + e.h <= out.band.y), "the note and the tools above her band");
	assert.equal(out.clip.y, 0, "her art runs up behind them to the panel's top, so her hair is not cut flat at the band");
	assert.ok(out.elements.slice(lead).every((e) => e.y >= out.clip.y + out.metrics.band), "her words below her band");
	assert.equal(out.elements[lead].tail?.edge, "top", "her first balloon right under her, its tail up to her mouth");
	const bare = plan({ width: 360, side: "right", pose: pose("idle-attentive"), elements: elements.slice(lead) });
	assert.equal(bare.clip.y, 0, "a panel that opens with her words has the band at the top");
	const waiting = plan({ width: 360, side: "right", pose: pose("idle-attentive"), elements: elements.slice(0, lead) });
	assert.equal(waiting.height, waiting.clip.y + waiting.clip.h, "only a note so far: her band closes the panel");
	assert.ok(out.face.x + out.face.w / 2 > 180, "on her side of the band");
	assert.ok(out.face.w >= 80, `a face worth seeing: ${Math.round(out.face.w)} px`);
});

test("a balloon and its tail are one closed outline from any side, and a burst stays in its box", () => {
	const tail = (edge, at, tip) => ({ edge, at, base: 22, tip });
	const left = balloonPath(200, 80, tail("left", 40, { x: -30, y: 70 }));
	assert.match(left, /^M 26 0 H 174 /);
	assert.match(left, / V 51 L -30 70 L 0 29 V 26 /, "up the left side: base, tip, back to the side");
	assert.match(left, / Z$/);
	assert.match(balloonPath(200, 80, tail("right", 40, { x: 230, y: 60 })), / V 29 L 230 60 L 200 51 V 54 /);
	assert.match(balloonPath(200, 40, tail("bottom", 31, { x: -10, y: 70 })), / H 42 L -10 70 L 20 40 H 20 /);
	assert.match(balloonPath(200, 40, tail("top", 31, { x: -10, y: -30 })), /^M 20 0 H 20 L -10 -30 L 42 0 H 180 /);
	assert.doesNotMatch(balloonPath(200, 60, null), / L /);
	const cloud = cloudPath(260, 90, 18, 6);
	assert.match(cloud, /^M 6 6 A /);
	assert.match(cloud, / Z$/);
	const ends = [[14, 14], ...[...cloud.matchAll(/A ([\d.]+) [\d.]+ 0 0 1 ([\d.]+) ([\d.]+)/g)].map((m) => [Number(m[2]), Number(m[3]), Number(m[1])])];
	assert.ok(ends.length >= 12, `${ends.length} bumps`);
	for (let i = 1; i < ends.length; i++) {
		// Each scallop rises its sagitta above the chord between two points on the inset rectangle: at most the depth.
		const [x0, y0] = ends[i - 1];
		const [x1, y1, r] = ends[i];
		const half = Math.hypot(x1 - x0, y1 - y0) / 2;
		const sagitta = r - Math.sqrt(Math.max(r * r - half * half, 0));
		assert.ok(sagitta <= 6.5, `scallop ${i} bulges ${sagitta.toFixed(1)} px`);
		assert.ok([x1, y1].every((v, k) => v >= 6 - 0.5 && v <= [260, 90][k] - 6 + 0.5), `scallop ${i} ends off the inset rectangle`);
	}
	const burst = jagged(300, 120, 9);
	const points = burst.slice(2, -2).split(" L ").map((p) => p.split(" ").map(Number));
	assert.ok(points.every(([x, y]) => x >= 0 && x <= 300 && y >= 0 && y <= 120));
});

test("the shared modules use only JavaScript that QML's engine runs", async () => {
	// Each of these loaded under Node but failed in Quickshell, blanking the desktop client.
	for (const file of ["strip.mjs", "compose.mjs", "live.mjs", "scroll.mjs", "light.mjs", "scenery.mjs", "console.mjs", "desktop.mjs", "Code.mjs", "draft.mjs"]) {
		const source = (await readFile(new URL(`../desktop/${file}`, import.meta.url), "utf8")).replace(/^\s*(\/\/|\*).*$/gm, "");
		assert.doesNotMatch(source, /\.at\(/, `${file}: Array.prototype.at`);
		assert.doesNotMatch(source, /\.flatMap\(/, `${file}: Array.prototype.flatMap`);
		assert.doesNotMatch(source, /Object\.hasOwn\(/, `${file}: Object.hasOwn`);
		assert.doesNotMatch(source, /\{\s*\.\.\./, `${file}: object spread`);
		assert.doesNotMatch(source, /\bString\.raw\s*`/, `${file}: tagged template literal (Qt 6.12 GC bug)`);
	}
});

test("live June's state follows the run: thinking, digging or delegating, typing, tidying, offline", () => {
	const now = new Date(2026, 10, 3, 14, 0);
	const at = (items, state, extra = {}) => liveState({ view: { items, state }, linked: true, now, idleSince: now.getTime(), ...extra });
	const busy = { running: true, background: 0, compacting: false };
	const ask = user("u1", "any emails worth responding to?");
	assert.equal(at([ask], busy), "thinking", "a run with no words or tools yet");
	assert.equal(at([ask, tool("t1", "bash", "notmuch search")], busy), "digging", "her own tools");
	assert.equal(at([ask, june("a1", "i'll check."), tool("t1", "work", "brief=Find replies")], busy), "delegating", "handing work to a brief");
	assert.equal(at([ask, tool("t1"), june("a2", "two need a reply", true)], busy), "typing", "her reply streaming");
	assert.equal(at([ask, june("a2", "", true)], busy), "thinking", "a reply with no words yet");
	assert.equal(at([ask], { ...busy, running: false, compacting: true }), "tidying");
	assert.equal(at([ask], { running: false, background: 2 }), "delegating", "briefs running in the background");
	assert.equal(liveState({ view: { items: [], state: busy }, linked: false, now }), "offline");
	assert.equal(at([ask], busy, { once: { state: "pop-in", until: now.getTime() + 1000 } }), "pop-in", "a one-shot plays first");
	assert.equal(at([ask], busy, { once: { state: "pop-in", until: now.getTime() - 1 } }), "thinking", "then the run shows again");
	assert.deepEqual(LIVE, [...LIVE_STATES], "the desktop client's live states match the daemon's");
});

test("idle, she sips her mug, then reads, doodles, listens to music in the evening, and snoozes late", () => {
	const at = (h) => new Date(2026, 10, 3, h, 30);
	assert.equal(idleState(at(14), 2), "sipping", "just finished");
	assert.equal(idleState(at(14), 20), "reading");
	assert.equal(idleState(at(14), 90), "doodling");
	assert.equal(idleState(at(20), 20), "music");
	assert.equal(idleState(at(23), 20), "snoozing");
	assert.equal(idleState(at(3), 20), "snoozing");
	assert.equal(idleState(at(3), 2), "sipping", "even late, a moment of sipping first");
	const now = at(20);
	assert.equal(liveState({ view: { items: [], state: { running: false, background: 0 } }, linked: true, now, idleSince: now.getTime() - 30 * 60000 }), "music");
});

test("she pops up for a newly finished desktop reply, once, with its opening lines", () => {
	const done = (id, text, alert = "gui") => ({ ...june(id, text), alert });
	assert.equal(newReply([user("u1"), done("a1", "two need a reply.")], null).id, "a1");
	assert.equal(newReply([user("u1"), done("a1", "two need a reply.")], "a1"), null, "already shown");
	assert.equal(newReply([user("u1"), { ...june("a1", "writing", true), alert: "gui" }], null), null, "still streaming");
	assert.equal(newReply([user("u1"), done("a1", "on telegram", "tgm")], null), null, "meant for another surface");
	assert.equal(newReply([done("a0", "older"), user("u1"), done("a1", "  ")], null).id, "a0", "an empty reply is skipped");
	assert.equal(excerpt("short reply.\n\nmore detail"), "more detail", "the last paragraph: the most recent thing she said");
	assert.equal(
		excerpt("i read two reviews and now i'm apparently the authority on handheld emulation.\n\nnext i'll be explaining frame pacing to Davy while he just wants to play Mario.\n\n"),
		"next i'll be explaining frame pacing to Davy while he just wants to play Mario.",
		"Jon's case: the second paragraph, trailing blank lines ignored",
	);
	assert.equal(excerpt("one part only."), "one part only.");
	const long = `${"word ".repeat(30)}ends here. ${"more ".repeat(40)}`;
	assert.equal(excerpt(`earlier.\n\n${long}`, 200), `${"word ".repeat(30)}ends here.`, "a long last paragraph is cut at a sentence");
	assert.ok(excerpt("a".repeat(50) + " " + "b".repeat(300), 200).endsWith("…"), "or at a word, with an ellipsis");
});

test("a popped-up reply stays as long as it takes to read, and a recent one shows again when she is summoned", () => {
	assert.equal(readingTime("hi!"), 5180, "a word: about five seconds");
	assert.equal(readingTime("x".repeat(200)), 17000, "a few sentences: longer");
	assert.equal(readingTime("x".repeat(2000)), 30000, "never more than thirty seconds");
	assert.equal(readingTime(""), 5000);
	assert.ok(readingTime("a longer reply with more to read") > readingTime("ok"));
	const now = 1_000_000_000;
	assert.equal(recent(now - 60_000, now), true, "a minute ago");
	assert.equal(recent(now - RECENT_MS, now), true, "ten minutes ago, just");
	assert.equal(recent(now - RECENT_MS - 1, now), false, "older");
	assert.equal(recent(0, now), false, "none yet");
});

// Run frames at `fps` until the motion stops; return the total distance and how long it took.
const glide = (state, now, fps = 60) => {
	let moved = 0;
	let t = now;
	for (let i = 0; i < 2000; i++) {
		t += 1000 / fps;
		const r = step(state, 1 / fps, t);
		moved += r.dy;
		state = r.state;
		if (r.done) return { moved, ms: t - now };
	}
	return { moved, ms: Infinity };
};

test("a wheel notch glides up toward earlier panels and slows to a stop, the same at any frame rate", () => {
	const up = wheel(rest(), { angleY: 120, now: 0 });
	assert.equal(up.dy, 0, "a wheel moves nothing at once: it glides");
	const at60 = glide(up.state, 0, 60);
	const at144 = glide(up.state, 0, 144);
	assert.ok(at60.moved < -120 && at60.moved > -220, `one notch glides about 170 px up, not ${Math.round(at60.moved)}`);
	assert.ok(Math.abs(at60.moved - at144.moved) < 4, "the same glide at 60 and 144 fps");
	assert.ok(at60.ms < 1200, `and settles in about a second, not ${Math.round(at60.ms)} ms`);
	const twice = wheel(up.state, { angleY: 120, now: 20 });
	assert.ok(glide(twice.state, 20).moved < at60.moved, "a second notch goes further");
	const back = wheel(up.state, { angleY: -120, now: 20 });
	assert.ok(glide(back.state, 20).moved > 0, "a notch the other way reverses at once");
});

test("a touchpad follows the fingers, then coasts on when they lift", () => {
	let state = rest();
	let moved = 0;
	for (let t = 0; t <= 160; t += 16) {
		const r = wheel(state, { pixelY: -12, now: t });
		state = r.state;
		moved += r.dy;
	}
	assert.equal(moved, 12 * 11, "each event moves exactly as far as the fingers did");
	const held = step(state, 1 / 60, 170);
	assert.equal(held.dy, 0, "no coast while the fingers are still on the pad");
	const coast = glide(state, 160 + 50);
	assert.ok(coast.moved > 60, `released at about 750 px/s, it coasts on down, ${Math.round(coast.moved)} px`);
	assert.ok(coast.ms < 2500);
});

test("a gesture that says when it ends coasts from the lift, not from a pause, and not when the fingers had stopped", () => {
	let state = rest();
	for (let t = 0; t <= 160; t += 8) state = wheel(state, { pixelY: -12, phased: true, now: t }).state;
	// Events that arrive in bunches, two at once, measure the same speed.
	let bunched = rest();
	for (let t = 0; t <= 160; t += 16) for (let i = 0; i < 2; i++) bunched = wheel(bunched, { pixelY: -12, phased: true, now: t }).state;
	assert.ok(Math.abs(bunched.v - state.v) < state.v * 0.15, `${Math.round(bunched.v)} and ${Math.round(state.v)} px/s`);
	assert.equal(step(state, 1 / 60, 260).dy, 0, "resting fingers move nothing");
	const lifted = wheel(state, { phased: true, lifted: true, now: 168 });
	assert.equal(lifted.dy, 0);
	assert.ok(glide(lifted.state, 168).moved > 200, "the empty event that ends the gesture starts the coast");
	assert.equal(glide(wheel(state, { phased: true, lifted: true, now: 400 }).state, 400).moved, 0, "fingers that stopped first leave it where it is");
	assert.equal(wheel(state, { angleY: -4, phased: true, now: 168 }).dy, 0, "a move too small for a pixel is not a wheel's notch");
	assert.equal(step(state, 1 / 60, 2000).done, true, "a gesture whose end never came does not keep the frames running");
});

test("a page turn moves most of a view, toward newer or earlier panels, and stops at the ends", () => {
	assert.equal(PAGE, 0.85);
	assert.equal(pageTarget(1000, 800, 0, 4000, 1), 1680, "Ctrl+N: down toward newer panels");
	assert.equal(pageTarget(1000, 800, 0, 4000, -1), 320, "Ctrl+P: up toward earlier ones");
	assert.equal(pageTarget(3800, 800, 0, 4000, 1), 4000, "not past the newest");
	assert.equal(pageTarget(200, 800, 0, 4000, -1), 0, "not past the earliest");
	assert.equal(pageTarget(-500, 800, -3000, 0, 1), 0, "a list laid out bottom to top has negative positions; the same rules hold");
});

test("a settled panel shows the face the daemon picked for its reply, the pose when named, else a stand-in until it comes", () => {
	const strip = panels([user("u1", "you win."), { ...june("a1", "a hollow victory, but i'll take it."), expression: "wry", pose: "smug-chin-on-hand" }]);
	assert.deepEqual(strip[0].elements[1].expression, "wry", "the reply's face rides on its balloon");
	assert.deepEqual(picked(strip[0]), { pose: "smug-chin-on-hand", expression: "wry" });
	assert.equal(choosePose(POSES, picked(strip[0])).id, "smug-chin-on-hand");
	const noPose = panels([user("u1", "thanks"), { ...june("a1", "anytime."), expression: "warm" }]);
	assert.deepEqual(picked(noPose[0]), { expression: "warm" });
	assert.equal(choosePose(POSES, picked(noPose[0])).expression, "warm");
	assert.equal(picked(panels([user("u1"), june("a1", "not yet")])[0]), null, "before the pick: none, so the stand-in shows");
});


test("the hour's look blends between the day's palettes, holds night from late evening, and keeps morning ungraded", () => {
	assert.deepEqual(look(9), { name: "morning", ...TIMES.morning }, "morning is the reference look");
	assert.equal(look(23.5).name, "night");
	assert.deepEqual(look(2), look(23.75), "night holds until dawn");
	assert.equal(look(5).name, "night", "still nearer night than dawn");
	assert.equal(look(5.5).name, "dawn");
	const between = look(16.25);
	assert.ok(between.gradeAmount > TIMES.afternoon.gradeAmount && between.gradeAmount < TIMES.golden.gradeAmount, "blended, not jumped");
	assert.match(between.grade, /^#[0-9a-f]{6}$/);
	assert.equal(look(24).name, look(0).name, "the clock wraps");
	assert.equal(hourOf(new Date(2026, 10, 3, 18, 30).getTime()), 18.5);
	for (const [name, t] of Object.entries(TIMES)) {
		assert.ok(t.figureGrade < t.gradeAmount || t.gradeAmount === 0, `${name}: June is graded more gently than her room`);
		assert.equal(t.lampOn > 0, name === "evening" || name === "night", `${name}: the lamp only after dark`);
	}
});

test("a ground is multiplied by the hour's grade, so night darkens and morning leaves it alone", () => {
	assert.equal(graded("#e6d7ea", look(9)), "#e6d7ea");
	const night = graded("#ffffff", look(1));
	assert.ok(parseInt(night.slice(1, 3), 16) < 140 && parseInt(night.slice(5, 7), 16) > parseInt(night.slice(1, 3), 16), "night is dim and blue");
	assert.equal(graded("#000000", look(1)), "#000000");
});

test("a panel is lit by when its words were written, and a live one by the clock", () => {
	const strip = panels([{ ...user("u1", "morning"), at: 1000 }, { ...june("a1", "Morning."), at: 2000 }]);
	assert.equal(moment(strip[0]), 2000);
	assert.equal(moment(panels([user("u1"), june("a1", "no times")])[0]), null);
});

test("behind her: a cutaway while tools run, a calm ground or a rare face's effect when settled, the room otherwise", () => {
	const tool = (id, name, summary, status = "running") => ({ kind: "tool", id, name, summary, status });
	const digging = panels([user("u1", "anything new?"), tool("t1", "notmuch_search", "query=tag:inbox"), tool("t2", "read", "path=/home/jon/org/projects/june/june.org")]);
	const dig = backdrop(digging[0], { live: true });
	assert.equal(dig.kind, "cutaway");
	assert.equal(dig.scene, "digging");
	assert.deepEqual(cutaway(dig, 600, 300).drawers.map((d) => d.label), ["mail", "june.org"], "named by where her calls looked");
	const words = { x: 0, y: 0, w: 600, h: 150 };
	const overlapsWords = (d) => d.y - 14 < words.y + words.h && d.x < words.x + words.w;
	assert.ok(cutaway(dig, 600, 300).drawers.some(overlapsWords), "unobstructed, drawers stand near the top");
	assert.ok(!cutaway(dig, 600, 400, 0, [words]).drawers.some(overlapsWords), "under the words, they move clear");
	const briefing = panels([user("u1", "farm it out"), tool("t1", "work", "task=email triage"), tool("t2", "bash", "command=ls", "done")]);
	const brief = backdrop(briefing[0], { live: true });
	assert.equal(brief.scene, "delegating");
	const scene = cutaway(brief, 600, 300);
	assert.deepEqual(scene.panes.map((p) => p.name), ["email triage"], "a pane per brief, nothing invented");
	assert.equal(scene.nodes.length, 2, "the run's calls as a chain");
	assert.equal(scene.nodes[1].fill, "#86e08f", "coloured by status");
	assert.equal(backdrop(panels([user("u1"), june("a1", "thinking...")])[0], { live: true }).kind, "room", "no calls yet: her room");
	assert.equal(backdrop(digging[0], { live: false }).kind, "room", "settled, a run of two calls leaves her room");
	const busy = panels([user("u1", "look around"), tool("t2", "notmuch_search", "query=x", "done"), tool("t3", "read", "path=/a/b.org", "done"), tool("t4", "work", "task=triage", "error"), june("a2", "Done.")]);
	assert.equal(busy.length, 1);
	assert.deepEqual(peakRun(busy[0]).map((t) => t.id), ["t2", "t3", "t4"], "the run before her words");
	const runs = { elements: [{ kind: "tools", items: [tool("x1")] }, { kind: "june", text: "a" }, { kind: "tools", items: [tool("x2"), tool("x3")] }, { kind: "june", text: "b" }, { kind: "tools", items: [tool("x4")] }] };
	assert.deepEqual(peakRun(runs).map((t) => t.id), ["x2", "x3"], "the busiest run between her words");
	const kept = backdrop(busy[0], { live: false });
	assert.deepEqual([kept.kind, kept.scene, kept.settled, kept.tools.length], ["cutaway", "delegating", true, 3], "settled, a run of three or more stays as its peak moment");
	assert.equal(cutaway(kept, 600, 300).nodes[2].fill, "#ff8f80", "coloured by how its calls ended");
	assert.equal(backdrop({ ...busy[0], elements: [...busy[0].elements.slice(0, -1), { ...busy[0].elements.at(-1), expression: "serious" }] }).kind, "calm", "a picked face's own effect still wins");

	const faced = (expression) => panels([user("u1"), { ...june("a1", "ok"), expression }])[0];
	assert.deepEqual(backdrop(faced("surprised")), { kind: "abstract", pattern: "focus" });
	assert.deepEqual(backdrop(faced("cheering")), { kind: "abstract", pattern: "sparkle" });
	assert.deepEqual(backdrop(faced("serious")), { kind: "calm" });
	assert.deepEqual(backdrop(faced("gentle")), { kind: "calm" });
	assert.deepEqual(backdrop(faced("warm")), { kind: "room" }, "a common face keeps her room");
	assert.deepEqual(backdrop(panels([user("u1"), june("a1", "ok")])[0]), { kind: "room" }, "a stand-in never earns an effect");
	assert.ok(CALM_GROUND && Object.keys(PATTERNS).length === 5);
	assert.equal(place({ name: "bash", summary: "command=git status" }), "shell");
	assert.equal(place({ name: "org_search", summary: "query=june" }), "org");
});

test("dense panels keep the backdrop picked for their reply at desktop and phone widths", () => {
	for (const width of [360, 820]) {
		const sizes = [{ kind: "june", w: metrics(width).textWidth, h: 1000 }];
		for (const [expression, kind] of [["warm", "room"], ["gentle", "calm"], ["surprised", "abstract"]]) {
			const panel = { ...panels([{ ...june("a1", "ok"), expression }])[0], side: "left", pose: null };
			const { layout } = panelLayout({ panel, width, sizes });
			assert.ok(sizes[0].w * sizes[0].h > width * layout.height / 2, "exercise the old cutoff");
			assert.equal(panelScene({ panel, layout, pose: null, width, now: 0 }).backdrop.kind, kind);
			assert.equal(phoneLayout(panel, width, sizes, 0).scene.kind, kind);
		}
	}
});

test("abstract patterns fill the panel, and focus lines and a burst centre on her face", () => {
	for (const kind of Object.keys(PATTERNS)) {
		const path = patternPath(kind, 600, 320, { x: 150, y: 120 }, 7);
		assert.ok(path.length > 20, kind);
		assert.equal(path, patternPath(kind, 600, 320, { x: 150, y: 120 }, 7), `${kind}: stable between redraws`);
		assert.doesNotMatch(path, /NaN|undefined/, kind);
	}
	const focus = patternPath("focus", 600, 320, { x: 150, y: 120 });
	const [, x, y] = /^M (\S+) (\S+)/.exec(focus).map(Number);
	assert.ok(Math.hypot(x - 150, y - 120) >= 70, "lines start clear of her face");
});

test("the sun rises and sets on the desktop client's clock for home's location, and the day's light follows it", () => {
	// Calgary, to a tenth of a degree, as the daemon sends it. Published times: 5:20 and 21:58 at midsummer, 8:37 and
	// 16:32 at midwinter (local clock, daylight time in summer).
	const hm = (h) => Math.round(h * 60);
	const sun = (y, m, d) => sunTimes(new Date(y, m, d), 50.9, -114);
	if (new Date(2026, 5, 21).getTimezoneOffset() === 360 && new Date(2026, 11, 21).getTimezoneOffset() === 420) {
		assert.ok(Math.abs(hm(sun(2026, 5, 21).rise) - hm(5 + 20 / 60)) <= 6);
		assert.ok(Math.abs(hm(sun(2026, 5, 21).set) - hm(21 + 58 / 60)) <= 8);
		assert.ok(Math.abs(hm(sun(2026, 11, 21).rise) - hm(8 + 37 / 60)) <= 6);
		assert.ok(Math.abs(hm(sun(2026, 11, 21).set) - hm(16 + 32 / 60)) <= 6);
	}
	const winter = sun(2026, 11, 21);
	assert.ok(winter.rise < winter.noon && winter.noon < winter.set);
	assert.equal(sunTimes(new Date(2026, 5, 21), 80, 0), null, "no sunset under the midnight sun");
	const keys = sunKeys(winter);
	assert.ok(keys.every((k, i) => i === 0 || k.hour > keys[i - 1].hour), "keys stay in order");
	assert.equal(look(winter.set - 0.5, winter).name, "golden", "golden hour is when the sun sets, not at a fixed hour");
	assert.equal(look(winter.set + 2.5, winter).name, "night");
	const summer = sun(2026, 5, 21);
	assert.equal(look(summer.set - 4, summer).name, "afternoon", "four hours before a midsummer sunset is still day");
	assert.equal(look(summer.set + 3, summer).name, "night", "keys past midnight wrap");
	assert.equal(sunFor(Date.now(), null), null);
	assert.equal(sunFor(Date.now(), { latitude: 50.9, longitude: -114 }) !== null, true);
});

test("the window's sky greys with cloud, drops the sun and stars, and lets rain or snow fall", () => {
	const night = look(1);
	assert.deepEqual(skyLook(night, "").stars, night.stars);
	const cloudy = skyLook(look(13), "cloudy");
	assert.ok(cloudy.sunOpacity < look(13).sunOpacity, "the sun goes behind cloud");
	assert.notEqual(cloudy.top, look(13).skyTop);
	assert.equal(skyLook(look(13), "rainy").falling, "rain");
	assert.equal(skyLook(look(13), "snowy").falling, "snow");
	assert.equal(skyLook(look(13), "sunny").falling, null);
	assert.ok(fallingPath("rain", 300, 200, 4).length > 0);
	assert.doesNotMatch(fallingPath("snow", 300, 200, 4), /NaN/);
	assert.equal(fallingPath("hail", 300, 200), "");
	assert.ok(WEATHER_MS >= 60 * 60 * 1000);
});

const scenery = readScenery(manifest, "file:///set/");

test("the desktop client's settings, seasons, and spots match the daemon's, and the base set's scenery reads whole", () => {
	assert.deepEqual(SCENE_SETTINGS, [...SETTINGS]);
	assert.deepEqual(SCENE_SEASONS, [...SEASONS]);
	assert.deepEqual(SPOTS, [...AVATAR_SPOTS]);
	assert.equal(scenery.rooms.length, Object.keys(manifest.backgrounds.rooms).length);
	assert.equal(scenery.plates.length, Object.keys(manifest.backgrounds.plates).length);
	assert.equal(scenery.props.length, Object.keys(manifest.backgrounds.props).length);
	assert.equal(pose("laughing-head-back").setting, "couch");
	assert.equal(pose("idle-attentive").setting, "desk");
	const leniently = readScenery({ backgrounds: { rooms: { bad: { file: 3 }, ok: { file: "r.svg", size: [10, 10], window: [2, 0, 1, 1] } }, props: { always: { file: "p.svg", size: [1, 1], spots: ["desk"] } } } }, "");
	assert.deepEqual(leniently.rooms.map((r) => [r.id, r.window, r.settings]), [["ok", null, ["desk"]]], "a bad room skipped, a bad window dropped");
	assert.equal(leniently.props.length, 0, "a prop with no conditions is room art, not a prop");
	const merged = mergeScenery([{ rooms: [{ id: "study", url: "mine" }], plates: [], props: [] }, scenery]);
	assert.equal(merged.rooms.find((r) => r.id === "study").url, "mine", "the first set wins a shared id");
});

test("the optional foreground desk comes from the first usable set and only loads for a desk layout", () => {
	const set = (file, base) => readScenery({ backgrounds: { foregroundDesk: file } }, base);
	const personal = set("backgrounds/foreground-desk.webp", "daemon:");
	const other = set("desk.webp", "file:///other/");
	assert.equal(mergeScenery([set("./invalid.webp", "daemon:"), other]).deskUrl, "file:///other/desk.webp");
	const art = mergeScenery([personal, other]);
	const sceneFor = (desk, scenery) => panelScene({
		panel: { id: "desk", side: "left", elements: [] }, layout: { height: 520, elements: [], desk }, sizes: [], width: 820, now: 0, scenery,
	});
	assert.equal(sceneFor({ y: 468, h: 52 }, art).deskUrl, "daemon:backgrounds/foreground-desk.webp");
	assert.equal(sceneFor({ y: 468, h: 52 }, scenery).deskUrl, "");
	assert.equal(sceneFor(null, art).deskUrl, "");
});

test("painted cutaway pieces come per piece from the first set that has them, only behind a cutaway", async () => {
	assert.deepEqual(SCENE_CUTAWAY_PIECES, [...CUTAWAY_PIECES]);
	const pieces = (cutaways, base) => readScenery({ backgrounds: { cutaways } }, base);
	const personal = pieces({ "digging-ground": "cutaways/digging-ground.webp", "digging-folder-rose": "../rose.webp", "delegating-pane": "pane.webp" }, "daemon:");
	assert.deepEqual(personal.cutaways, { "digging-ground": "daemon:cutaways/digging-ground.webp" }, "unknown or unsafe pieces are dropped");
	const other = pieces({ "digging-ground": "ground.webp", "digging-folder-rose": "rose.webp" }, "file:///other/");
	const art = mergeScenery([personal, other, null]).cutaways;
	assert.deepEqual(art, { "digging-ground": "daemon:cutaways/digging-ground.webp", "digging-folder-rose": "file:///other/rose.webp" });
	const tool = (id, name, summary) => ({ kind: "tool", id, name, summary, status: "running" });
	const run = panels([user("u1", "find it"), tool("t1", "notmuch_search", "query=tag:inbox"), tool("t2", "read", "path=/tmp/stage-map.pdf")])[0];
	const sceneOf = (panel) => panelScene({ panel, layout: { height: 400, elements: [] }, sizes: [], width: 820, now: 0, scenery: mergeScenery([personal, other]) });
	assert.deepEqual(sceneOf({ ...run, live: true }).cutawayArt, art);
	assert.deepEqual(sceneOf(run).cutawayArt, {}, "settled, her room, so no cutaway art");
	assert.deepEqual(panelScene({ panel: { ...run, live: true }, layout: { height: 400, elements: [] }, sizes: [], width: 820, now: 0, scenery }).cutawayArt, {});

	const drawers = cutaway(backdrop({ ...run, live: true }, { live: true }), 820, 400).drawers;
	const skins = { "#fbf0c9": "wheat", "#dfead6": "sage", "#d7e4f2": "blue", "#f6dccb": "rose" };
	for (const d of drawers) {
		assert.equal(d.skin, skins[d.fill], "each fill has its colourway");
		assert.deepEqual(d.paper, drawerPaper(d.w));
	}
	const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} is not ${b}`);
	const wide = drawerPaper(150);
	near(wide.x, 16.67);
	near(wide.y, 23.17);
	near(wide.w, 116.67);
	assert.deepEqual(drawerPaper(108), { x: 12, y: 14, w: 84 }, "the approved narrow folder keeps the painter's inset");

	// The phone gets the same pieces and drawers, through its bundle's own module state.
	const phone = await import("../android/js/june.mjs?cutaway-art");
	phone.setArt(manifest, { version: 1, size: [64, 64], backgrounds: { cutaways: { "digging-folder-rose": "cutaways/digging-folder-rose.webp" } } });
	const live = phone.panels([user("u1", "find it"), tool("t1", "notmuch_search", "query=tag:inbox"), tool("t2", "read", "path=/tmp/stage-map.pdf")], "working")[0];
	const laid = phone.layout({ ...live, live: true }, 360, live.elements.map((e) => ({ kind: e.kind, w: 120, h: 40 })), 0, 13, null, false);
	assert.equal(laid.scene.cutaway.scene, "digging");
	assert.deepEqual(laid.scene.cutaway.art, { "digging-folder-rose": "daemon:cutaways/digging-folder-rose.webp" });
	assert.ok(laid.scene.cutaway.drawers.every((d) => d.skin && d.paper.w > 0));
});

test("a pose's setting picks the room, the season the view, and a panel's seed keeps the choice", () => {
	assert.ok(chooseRoom(scenery.rooms, "couch").settings.includes("couch"));
	assert.ok(chooseRoom(scenery.rooms, "kitchen").settings.includes("kitchen"));
	assert.equal(chooseRoom(scenery.rooms, "desk", 5).id, chooseRoom(scenery.rooms, "desk", 5).id);
	assert.equal(chooseRoom([], "desk"), null);
	assert.equal(season(new Date(2026, 0, 10)), "winter");
	assert.equal(season(new Date(2026, 3, 10)), "spring");
	assert.equal(season(new Date(2026, 6, 10)), "summer");
	assert.equal(season(new Date(2026, 9, 10)), "autumn");
	assert.equal(season(new Date(2026, 11, 1)), "winter");
	assert.equal(choosePlate(scenery.plates, "autumn").season, "autumn");
	assert.equal(choosePlate([], "autumn"), null);
	assert.ok(focusBlur("close-up") > focusBlur("head") && focusBlur("head") > focusBlur("bust") && focusBlur("full") === 0, "the closer the shot, the softer the room");
});

test("room theme uses the same id with its own geometry, falling through the sets for missing art", () => {
	const light = { file: "light.webp", size: [1600, 1000], window: [0.1, 0.2, 0.3, 0.4], spots: { sill: [[0.2, 0.61]] } };
	const dark = { file: "dark.webp", size: [3200, 2000], window: [0.3, 0.2, 0.3, 0.4], spots: { sill: [[0.4, 0.63]] } };
	const personal = readScenery({ backgrounds: { rooms: {
		study: { settings: ["desk", "standing"], variants: { light, dark } },
		"living-room": { settings: ["couch"], variants: { dark, light: { file: 42 } } },
		"reading-nook": { settings: ["couch"], variants: { dark } },
	}, plates: { "hills-winter": { file: "snow.webp", size: [1600, 1000], season: "winter" } } } }, "mine/");
	const sets = [personal, scenery];
	const merged = mergeScenery(sets);
	assert.deepEqual(mergeScenery(sets), merged, "reloading the same inputs leaves the first set untouched");
	assert.equal(merged.rooms.length, scenery.rooms.length + 1);
	const choose = (setting, seed, darkMode) => chooseRoom(merged.rooms, setting, seed, darkMode);
	const paper = choose("desk", 3, false);
	const neon = choose("desk", 3, true);
	assert.equal(paper.id, "study");
	assert.equal(neon.id, paper.id);
	assert.equal(paper.url, "mine/light.webp");
	assert.equal(neon.url, "mine/dark.webp");
	assert.equal(neon.width, 3200);
	assert.equal(paper.window.x, 0.1);
	assert.equal(neon.window.x, 0.3);
	assert.deepEqual(paper.spots.sill, light.spots.sill);
	assert.deepEqual(neon.spots.sill, dark.spots.sill);
	assert.deepEqual(choose("couch", 0, false), chooseRoom(scenery.rooms, "couch"));
	assert.equal(choose("couch", 0, true).id, "living-room");
	assert.equal(choose("couch", 1, false).id, "reading-nook");
	assert.equal(choose("couch", 1, false).url, choose("couch", 1, true).url);
	assert.deepEqual(choose("kitchen", 0, true), chooseRoom(scenery.rooms, "kitchen"));
	assert.equal(merged.plates.length, scenery.plates.length);
	assert.equal(choosePlate(merged.plates, "winter", 3).url, "mine/snow.webp");
	assert.deepEqual(choosePlate(merged.plates, "summer"), choosePlate(scenery.plates, "summer"));
});

test("props come out by holiday, weather, and temperature, holidays first, never more than two", () => {
	const ids = (opts) => chooseProps(scenery.props, opts).map((p) => p.id);
	assert.deepEqual(ids({ date: new Date(2026, 6, 15) }), [], "an ordinary summer day without weather: none");
	assert.ok(ids({ date: new Date(2026, 9, 31) }).includes("pumpkin"));
	assert.ok(!ids({ date: new Date(2026, 10, 1) }).includes("pumpkin"), "pumpkins go with October");
	const december = ids({ date: new Date(2026, 11, 20), weather: { condition: "snowy", temperature: -18, unit: "°C" } });
	assert.ok(december.includes("mini-tree") && december.includes("string-lights") && december.includes("space-heater"));
	assert.ok(december.indexOf("space-heater") > december.indexOf("mini-tree"), "holidays before the weather");
	assert.ok(ids({ date: new Date(2027, 0, 3) }).includes("string-lights"), "a range can wrap the new year");
	assert.ok(ids({ date: new Date(2026, 6, 15), weather: { condition: "sunny", temperature: 88, unit: "°F" } }).includes("fan"), "Fahrenheit is converted");
	assert.ok(ids({ date: new Date(2026, 6, 15), weather: { condition: "rainy", temperature: 18, unit: "°C" } }).includes("umbrella"));
	assert.ok(!ids({ date: new Date(2026, 6, 15), weather: null }).includes("fan"), "without the weather, no weather props");
});

test("window lights follow the room's visible header and omit the stock sprite", () => {
	const art = { file: "room.webp", size: [4000, 2400], window: [0.55, 0.25, 0.3, 0.4], windowHeader: [0.7, 0.24], spots: { wall: [[0.7, 0.22]] } };
	const stock = manifest.backgrounds.props["string-lights"];
	const rooms = { study: { settings: ["desk"], variants: { light: art, dark: { ...art, windowHeader: ["0.7", 0.24] } } } };
	const personal = readScenery({ backgrounds: { rooms, props: { "string-lights": { ...stock, file: "lights.webp", size: [1400, 240] } } } }, "mine/");
	const [prop] = personal.props;
	const room = chooseRoom(personal.rooms, "desk");
	const place = placeRoom(room, 1000, 600, "left");
	const mirrored = placeRoom(room, 1000, 600, "right");
	const at = (room, place, obstacles = []) => placeProps([prop], room, place, 1000, 600, obstacles);
	assert.deepEqual(at(room, place), [{ id: prop.id, url: prop.url, x: 525, y: 84, w: 350, h: 60, mirror: false }]);
	const [reflected] = at(room, mirrored);
	assert.ok(reflected.mirror && Math.abs(reflected.x - 125) < 1e-9);
	assert.deepEqual(at(chooseRoom(personal.rooms, "desk", 0, true), place), []);
	assert.deepEqual(at({ ...room, windowHeader: [0.7, 0.26] }, place), []);
	assert.deepEqual(at({ ...room, windowHeader: [0.3, 0.24] }, place), []);
	assert.deepEqual(at(room, place, [{ x: 530, y: 90, w: 20, h: 40 }]), []);
	const stockSprite = scenery.props.find((p) => p.id === prop.id);
	assert.deepEqual(placeProps([stockSprite], room, place, 1000, 600), []);
	assert.deepEqual(placeProps([{ ...stockSprite, url: "stock.webp" }], room, place, 1000, 600), []);

	const scene = (month, day, hourOverride) => panelScene({
		panel: { id: "lights", side: "left", elements: [] },
		layout: { height: 600, framing: "head", elements: [] },
		pose: { setting: "desk" }, sizes: [], width: 1000, now: new Date(2026, month - 1, day, 12).getTime(),
		hourOverride, scenery: personal,
	});
	assert.equal(scene(11, 30, 13).windowLights, null);
	assert.equal(scene(1, 7, 13).windowLights, null);
	const day = scene(12, 1, 13);
	const night = scene(1, 6, 22);
	assert.equal(day.windowLights.blur, day.blur);
	assert.equal(night.windowLights.blur, night.blur * (1 - 0.58 * night.light.lampOn));
	assert.equal(night.windowLights.gradeAmount, night.light.gradeAmount * (1 - 0.55 * night.light.lampOn));
	assert.ok(night.windowLights.blur < day.windowLights.blur);
	assert.deepEqual(night.props, []);
});

test("an inset has its own room, covering the inset, and the panel around it has none", () => {
	const study = scenery.rooms.find((r) => r.id === "study");
	const pose = { setting: "desk", id: "p" };
	const panel = { id: "p", side: "right", elements: [] };
	const clip = { x: 500, y: 18, w: 240, h: 300, inset: true };
	const layout = { height: 700, framing: "bust", clip, face: { x: 560, y: 60, w: 90, h: 110 }, elements: [{ x: 18, y: 18, w: 460, h: 660 }] };
	const scene = panelScene({ panel, layout, pose, width: 760, now: Date.UTC(2026, 10, 8, 18), hourOverride: 12, scenery: { rooms: [study], plates: [], props: scenery.props } });
	assert.equal(scene.inset, clip);
	assert.ok(scene.room, "the inset keeps its own room above the outer tint");
	const place = scene.roomPlace;
	assert.ok(place.x <= 0.01 && place.y <= 0.01 && place.x + place.w >= clip.w - 0.01 && place.y + place.h >= clip.h - 0.01, "the room covers the inset, in its coordinates");
	assert.deepEqual(scene.props, [], "no props in so small a picture");
});

test("a room covers the panel with its window on the open side, and props stand at its spots clear of her face and the words", () => {
	const study = scenery.rooms.find((r) => r.id === "study");
	for (const side of ["left", "right"]) {
		const place = placeRoom(study, 820, 300, side);
		assert.ok(place.x <= 0.01 && place.y <= 0.01 && place.x + place.w >= 820 - 0.01 && place.y + place.h >= 300 - 0.01, `${side}: covers`);
		const centre = place.window.x + place.window.w / 2;
		assert.ok(side === "left" ? centre > 410 : centre < 410, `${side}: the window on the open side`);
		const p = roomPoint(place, study.window.x + study.window.w / 2, study.window.y);
		assert.ok(Math.abs(p.x - centre) < 1, `${side}: room points follow the mirror`);
	}
	const place = placeRoom(study, 820, 420, "left");
	const tree = scenery.props.filter((p) => p.id === "mini-tree" || p.id === "pumpkin" || p.id === "fan");
	const face = { x: 60, y: 40, w: 160, h: 180 };
	const words = [{ x: 300, y: 30, w: 460, h: 120 }];
	const placed = placeProps(tree, study, place, 820, 420, [face, words[0]]);
	assert.ok(placed.length <= MAX_PROPS);
	const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
	for (const p of placed) {
		assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.w <= 820 && p.y + p.h <= 420, `${p.id} inside`);
		assert.ok(!overlap(p, face) && !overlap(p, words[0]), `${p.id} clear`);
	}
	assert.deepEqual(placeProps(tree, study, place, 820, 420, [{ x: 0, y: 0, w: 820, h: 420 }]), [], "no room, no props");
});

test("the console style gives every expression a text face, never an emoji", () => {
	assert.deepEqual(LOOKS, ["comic", "console"]);
	assert.deepEqual(Object.keys(FACES).sort(), Object.keys(EXPRESSIONS).sort());
	for (const [name, text] of Object.entries(FACES)) {
		assert.ok(text.length > 0 && text.length <= 4, `${name}: ${text}`);
		assert.doesNotMatch(text, /\p{Extended_Pictographic}/u, `${name}: an emoji`);
	}
	assert.equal(new Set(Object.values(FACES)).size, Object.keys(FACES).length, "each face distinct");
	assert.equal(face("wry"), ";)");
	assert.equal(face("nonsense"), FACES.idle);
	assert.equal(face(undefined), FACES.idle);
});

test("messages keep their own sent time across comic beats and console lines", () => {
	const items = [
		{ kind: "user", id: "u", text: "Hello", at: 1000 },
		{ kind: "assistant", id: "a", text: "First. ".repeat(20) + "\n\nSecond.", at: 2000 },
	];
	const [panel] = panels(items);
	assert.deepEqual(panel.elements.map(e => e.at ?? e.item.at), [1000, 2000, 2000]);
	assert.deepEqual(consoleLines(panel).map(line => line.at), [1000, 2000, 2000]);
	assert.deepEqual(phoneConsole(items, {})[0].lines.map(line => line.at), [1000, 2000, 2000]);
});

test("a panel becomes console lines: her name and face once a reply, tools as marked lines", () => {
	const items = [
		{ kind: "user", id: "u1", text: "is the deploy done?", source: "tgm" },
		{ kind: "tool", id: "t1", name: "bash", summary: "command=git log", status: "ok" },
		{ kind: "tool", id: "t2", name: "read", summary: "path=/a/b/notes.org", status: "error", error: "missing" },
		{ kind: "patter", id: "p1", text: "checking the logs" },
		{ kind: "assistant", id: "a1", text: "It went out at noon, after the migration finished, the caches warmed up again on both hosts, and the queue drained to nothing by quarter past.\n\nNothing failed, and the smoke tests passed on every host.", expression: "smug" },
	];
	const [panel] = panels(items);
	const out = consoleLines(panel);
	assert.deepEqual(out.map((l) => [l.kind, l.prefix]), [
		["user", "tgm ›"],
		["tool", "✓"],
		["tool", "✗"],
		["thought", "~"],
		["june", "june :>"],
		["june", ""],
	]);
	assert.equal(out[2].status, "error");
	assert.match(out[2].text, /failed: missing/);
	const streaming = consoleLines(panels([{ kind: "user", id: "u2", text: "hi", source: "gui" }, { kind: "assistant", id: "a2", text: "Hel", streaming: true }])[0]);
	assert.deepEqual(streaming.map((l) => l.prefix), ["›", "june"]);
	assert.equal(streaming[1].streaming, true);
	const codes = ["cli", "tui", "kitty", "gui", "app", "apk", "tgm", "telegram", "web"];
	const deskPrefixes = codes.map((source) => consoleLines(panels([{ kind: "user", id: `u-${source}`, text: "hi", source }])[0])[0].prefix);
	assert.deepEqual(deskPrefixes, ["cli ›", "tui ›", "tui ›", "›", "app ›", "app ›", "tgm ›", "tgm ›", "web ›"]);
	const appPrefixes = codes.map((source) => consoleLines(panels([{ kind: "user", id: `u-${source}`, text: "hi", source }])[0], "app")[0].prefix);
	assert.deepEqual(appPrefixes, ["cli ›", "tui ›", "tui ›", "gui ›", "›", "›", "tgm ›", "tgm ›", "web ›"]);
	const fenced = consoleLines(panels([{ kind: "assistant", id: "a3", text: "run this:\n\n```sh\nls -la\n```" }])[0]);
	assert.equal(fenced[0].text, "run this:\n\n```sh\nls -la\n```", "the console keeps the block; markup draws it");
	assert.equal(markup(fenced[0].text, { code: "C" }), 'run this:<br><br><span style="C">ls -la</span>');
	const failed = consoleLines(panels([{ kind: "notice", id: "n1", text: "kit rebooted" }])[0]);
	assert.deepEqual(failed, [{ kind: "burst", prefix: "!", text: "kit rebooted" }]);
});

test("the desktop's do-not-disturb comes from mako's modes, and June's toggle sets them", () => {
	assert.deepEqual(parseModes('as 1 "default"'), ["default"]);
	assert.deepEqual(parseModes('as 2 "default" "do-not-disturb"\n'), ["default", DND_MODE]);
	assert.equal(parseModes("Call failed: The name is not activatable"), null);
	assert.equal(parseModes('as 3 "default"'), null);
	assert.equal(quietIn(["default", DND_MODE]), true);
	assert.equal(quietIn(["default"]), false);
	assert.equal(quietIn(null), false);
	assert.deepEqual(setQuietCall(["default"], true).slice(-4), ["as", "2", "default", DND_MODE]);
	assert.deepEqual(setQuietCall(["default", DND_MODE], false).slice(-3), ["as", "1", "default"]);
	assert.deepEqual(setQuietCall(["default", DND_MODE], true).slice(-4), ["as", "2", "default", DND_MODE]);
	assert.deepEqual(setQuietCall(null, true).slice(-4), ["as", "2", "default", DND_MODE]);
	assert.equal(MODES_CALL[0], "busctl");
});

test("dark mode follows the portal's colour scheme unless the device holds to one", () => {
	assert.equal(parseScheme("v u 1"), "dark");
	assert.equal(parseScheme("v u 2\n"), "light");
	assert.equal(parseScheme("v u 0"), null);
	assert.equal(parseScheme("Call failed"), null);
	assert.deepEqual(SCHEMES, ["system", "dark", "light"]);
	assert.equal(isDark("system", "dark"), true);
	assert.equal(isDark("system", null), false);
	assert.equal(isDark("light", "dark"), false);
	assert.equal(isDark("dark", "light"), true);
	assert.equal(SCHEME_CALL.includes("color-scheme"), true);
});

test("live June watches while the daemon says she follows tasks, after anything busier", () => {
	const at = new Date(2026, 10, 4, 14, 0);
	const view = (state) => ({ items: [], state: { running: false, background: 0, compacting: false, ...state } });
	assert.equal(liveState({ view: view({ following: 2 }), linked: true, now: at, idleSince: at.getTime() }), "watching");
	assert.equal(liveState({ view: view({ following: 2, background: 1 }), linked: true, now: at, idleSince: at.getTime() }), "delegating");
	assert.notEqual(liveState({ view: view({ following: 0 }), linked: true, now: at, idleSince: at.getTime() }), "watching");
	assert.equal(activity({ running: false, background: 0, following: 1 }, true), "following 1 task");
	assert.equal(activity({ running: false, background: 0, following: 3 }, true), "following 3 tasks");
	assert.equal(activity({ running: false, background: 0 }, true), "");

	assert.equal(noteText({ text: "what's this?", imageCount: 1 }), "what's this?\n+ picture", "a picture sent with words");
	assert.equal(noteText({ text: "", imageCount: 2 }), "+ 2 pictures", "or with none");
	assert.equal(noteText({ text: "look", files: [{ name: "invoice.pdf", size: 1, path: "/x" }] }), "look\n+ invoice.pdf");
	const note = panels([{ kind: "user", id: "u1", source: "app", text: "", imageCount: 1 }])[0].elements[0];
	assert.deepEqual([note.text, note.pictures], ["", 1], "the comic draws the picture itself");
	assert.equal(consoleLines(panels([{ kind: "user", id: "u1", source: "app", text: "look", imageCount: 1 }])[0])[0].text, "look\n+ picture", "the console says it in words");
});

test("in a stacked panel a tail leaves the top under her mouth, or there is none", () => {
	const face = { x: 120, y: 20, w: 110, h: 120 };
	const mouth = { x: 175, y: 120 };
	// Right under her band: up from the top edge, under her mouth, not out of the side.
	const top = aimTail({ x: 12, y: 190, w: 380, h: 90 }, mouth, face, "left", [], true);
	assert.equal(top.edge, "top");
	assert.ok(Math.abs(top.at - (mouth.x - 12)) < 1, "the base sits under her mouth");
	// The user's note right above it: no tail rather than one out of the panel's side.
	assert.equal(aimTail({ x: 12, y: 270, w: 380, h: 90 }, mouth, face, "left", [{ x: 12, y: 190, w: 380, h: 70 }], true), null);
	// Not stacked, the same balloon may still use its side.
	assert.equal(aimTail({ x: 12, y: 270, w: 380, h: 90 }, mouth, face, "left", [{ x: 12, y: 190, w: 380, h: 70 }])?.edge, "left");
	// A whole narrow panel: no balloon's tail leaves by a side.
	const pose = { width: 1000, height: 1300, face: { x: 0.35, y: 0.196, w: 0.3, h: 0.269 }, mouth: { x: 0.5, y: 0.412 }, facing: "front", mirror: true, framings: ["close-up", "head", "bust", "waist"], marks: [] };
	const laid = plan({ width: 411, side: "left", pose, elements: [{ kind: "user", w: 380, h: 60 }, { kind: "june", w: 380, h: 110 }] });
	assert.ok(laid.metrics.stacked);
	assert.ok(laid.elements[0].y + laid.elements[0].h <= laid.band.y, "the note above her band");
	assert.equal(laid.clip.y, 0, "and her hair behind it, cut only by the panel");
	assert.equal(laid.elements[1].tail?.edge, "top", "her balloon right under her, its tail up to her mouth");
	const balloon = laid.elements[1];
	assert.equal(laid.clip.y + laid.clip.h, balloon.y + balloon.h, "she runs on behind her balloon, no gap above it");
	assert.ok(laid.face.y + laid.face.h <= balloon.y, "her face stays clear of it");
});

test("a tail never crosses what her hands are doing, unless it is at her mouth", () => {
	const base = { width: 1000, height: 1300, face: { x: 0.35, y: 0.196, w: 0.3, h: 0.269 }, mouth: { x: 0.5, y: 0.412 }, facing: "front", mirror: true, framings: ["close-up", "head", "bust", "waist"], marks: [] };
	const elements = [{ kind: "june", w: 380, h: 110 }];
	assert.equal(plan({ width: 411, side: "left", pose: base, elements }).elements[0].tail?.edge, "top", "without a gesture, the tail goes up to her mouth");
	// Both hands around a mug under her chin, between her mouth and the balloon under her band: no tail across it.
	const mug = { ...base, gestures: [{ name: "mug-and-both-hands", box: { x: 0.27, y: 0.47, w: 0.47, h: 0.21 }, primary: true }] };
	const laid = plan({ width: 411, side: "left", pose: mug, elements });
	assert.equal(laid.elements[0].tail, null, "no tail rather than one over the mug");
	// A sip, with the mug at her mouth, cannot be avoided: the tail goes to her mouth as before.
	const sip = { ...base, gestures: [{ name: "sip", box: { x: 0.4, y: 0.38, w: 0.2, h: 0.1 }, primary: true }] };
	assert.equal(plan({ width: 411, side: "left", pose: sip, elements }).elements[0].tail?.edge, "top");
});

test("a tail leaves only an edge that faces her mouth, so one that cannot reach her never points out of the panel", () => {
	const face = { x: 500, y: 20, w: 120, h: 110 };
	const mouth = { x: 560, y: 100 };
	const beside = { x: 40, y: 20, w: 420, h: 130 };
	// Beside her face the side facing her is used.
	assert.equal(aimTail(beside, mouth, face, "right")?.edge, "right");
	// Her raised hand right at that side: no tail, rather than one up from the top edge, away from her mouth below it.
	assert.equal(aimTail(beside, mouth, face, "right", [{ x: 462, y: 20, w: 40, h: 150 }]), null);
	// Above her mouth entirely, the bottom edge still serves.
	assert.equal(aimTail({ x: 40, y: 20, w: 420, h: 80 }, { x: 560, y: 200 }, { x: 500, y: 110, w: 120, h: 130 }, "right", [{ x: 462, y: 20, w: 40, h: 90 }])?.edge, "bottom");
});

test("placeholders give way to real art: a working panel without working art shows a real pose of her face", () => {
	const real = readPoses({ poses: { calm: { file: "c.webp", size: [10, 13], expression: "serious", face: [0.3, 0.1, 0.4, 0.3], mouth: [0.5, 0.35] }, attentive: { file: "a.webp", size: [10, 13], expression: "idle", face: [0.3, 0.1, 0.4, 0.3], mouth: [0.5, 0.35] } } }, "personal/");
	const base = readPoses(manifest, "");
	const poses = mergePoses([real, base]);
	assert.deepEqual(poses.map((p) => p.id), ["calm", "attentive"], "no packaged pose once there is real art");
	assert.ok(poses.every((p) => !p.url.endsWith(".svg")));
	assert.equal(choosePose(poses, { activity: "working", expression: "serious" }).id, "calm", "working, she shows the real pose of her face");
	assert.equal(choosePose(poses, { activity: "working" }).id, "attentive", "or her idle one");
	assert.equal(choosePose(poses, { pose: "working-typing-laptop", expression: "determined" }).id, "attentive", "a placeholder named by an old panel gives way through the chain");
	assert.deepEqual(mergePoses([[], base]).map((p) => p.id), base.map((p) => p.id), "without real art the base set stays");
});

test("the strip is composed the same way on every client: sides and poses kept once chosen", () => {
	const poses = readPoses(manifest, "");
	const items = [
		{ kind: "user", id: "u1", text: "hello" },
		{ kind: "assistant", id: "a1", text: "hi there, how was the walk?", expression: "warm" },
		{ kind: "user", id: "u2", text: "good" },
		{ kind: "assistant", id: "a2", text: "glad to hear it." },
	];
	const memory = { sides: {}, poseIds: {}, livePoses: {} };
	const first = composeStrip(panels(items), { running: false }, poses, memory);
	assert.equal(first.length, 2);
	assert.ok(first.every((p) => p.pose && ["left", "right"].includes(p.side) && p.live === false));
	assert.equal(first[0].pose.expression, "warm", "the picked face");
	const again = composeStrip(panels(items), { running: false }, poses, memory);
	assert.deepEqual(again.map((p) => [p.side, p.pose.id]), first.map((p) => [p.side, p.pose.id]), "nothing rearranges");
	// A new reply streaming: the newest panel is live, the earlier one stays as it was.
	const streaming = items.concat([{ kind: "user", id: "u3", text: "and you?" }, { kind: "assistant", id: "a3", text: "busy", streaming: true }]);
	const live = composeStrip(panels(streaming), { running: true }, poses, memory);
	assert.equal(live[2].live, true);
	assert.equal(live[0].pose.id, first[0].pose.id);
	// Settled with no face picked yet: within the hold, her talking pose stays; after it, a stand-in.
	const settled = streaming.slice(0, 5).concat([{ kind: "assistant", id: "a3", text: "busy" }]);
	assert.equal(composeStrip(panels(settled), { running: false }, poses, memory, true)[2].pose.id, memory.livePoses[live[2].id]);
	assert.ok(composeStrip(panels(settled), { running: false }, poses, memory, false)[2].pose);
	// Settled without a picked face after real work: she keeps working, not a listening stand-in.
	const worked = [{ kind: "user", id: "u9", text: "dig" }, ...[1, 2, 3].map((k) => ({ kind: "tool", id: "t" + k, name: "read", summary: "x", status: "done" })), { kind: "assistant", id: "a9", text: "found it" }];
	const working = composeStrip(panels(worked), { running: false }, poses, { sides: {}, poseIds: {}, livePoses: {} });
	assert.equal(working[0].pose.id, choosePose(poses, { activity: "working", expression: "curious" }, "", working[0].id, null).id);
});

test("recorded art and legacy stand-ins survive view-window changes, inventory order, and later additions", () => {
	const at = Date.UTC(2026, 10, 5, 12);
	const warm = POSES.find((p) => p.expression === "warm" && !p.activity);
	const choices = POSES.map((p) => ({ ...p, added: at - 1000 }));
	const items = [
		{ ...user("first"), at }, { ...june("named"), expression: "warm", pose: warm.id, side: "right", expressionAt: at, at },
		{ ...user("second"), at }, { ...june("legacy"), expression: "warm", at },
		{ ...user("third"), at }, { ...june("unpicked"), at },
	];
	const render = (rows, art = choices, memory = { sides: {}, poseIds: {}, livePoses: {} }) => composeStrip(panels(rows), {}, art, memory).map((p) => [p.id, p.pose?.id, p.side]);
	const original = render(items);
	assert.equal(original[0][1], warm.id, "the recorded name wins");
	assert.equal(original[0][2], "right", "the recorded side wins");
	const enlarged = [{ ...warm, id: "a-future-warm", added: at + 1000 }, ...choices.slice().reverse()];
	assert.deepEqual(render(items, enlarged), original, "later poses and manifest order cannot reshuffle history");
	assert.deepEqual(render(items.slice(0, 2), enlarged), [original[0]], "the panels around a recorded choice are not part of it");
	assert.deepEqual(original.slice(1).map((row) => row[2]), ["left", "left"], "a panel without a recorded side takes the other side from the latest recorded pose, as the daemon will record it");
	assert.deepEqual(render(items.slice(4), enlarged), render(items.slice(2), enlarged).slice(1), "with no recorded pose before them, legacy panels derive from their own ids");
	assert.deepEqual(render(items, enlarged, { sides: { first: "left" }, poseIds: { first: "missing" }, livePoses: {} }), original, "a client's discarded memory changes nothing");
	const missing = choices.filter((p) => p.id !== warm.id);
	assert.equal(render(items.slice(0, 2), missing)[0][1], choosePose(missing, { expression: "warm" }, "", "first").id, "a missing recorded file follows its expression chain");
});

test("June keeps one side through a panel: thinking, working, writing, settling, her picked face, reloads, later runs, and another take", async () => {
	const { resolvePick } = await import("../src/expression.ts");
	const at = Date.UTC(2026, 10, 6, 12);
	// A front-facing wry pose beside the base set's wry pose that faces right and may not be mirrored.
	const art = { ...manifest, poses: { ...manifest.poses, "wry-front": { ...manifest.poses["playful-wink-pointing"], facing: "front", mirror: true } } };
	const poses = readPoses(art, "");
	const fresh = () => ({ sides: {}, poseIds: {}, livePoses: {} });
	const before = [{ ...user("u1"), at }, { ...june("a1", "first"), expression: "warm", pose: "content-holding-mug", side: "left", expressionAt: at, at }];
	const asked = [...before, { ...user("u2", "and now?"), at }, tool("t1")];
	const reply = (streaming) => ({ ...june("a2", "a wry answer", streaming), at });
	const stages = [
		[[...before, { ...user("u2", "and now?"), at }], { running: true }, false],
		[asked, { running: true }, false],
		[[...asked, reply(true)], { running: true }, false],
		[[...asked, reply(false)], { running: false }, true],
		[[...asked, reply(false)], { running: false }, false],
	];
	const memory = fresh();
	const shown = stages.map(([items, state, holding]) => composeStrip(panels(items), state, poses, memory, holding).at(-1));
	assert.deepEqual(shown.slice(0, 3).map((p) => p.pose.activity ?? p.pose.expression), ["thinking", "working", "curious"], "her pose still follows what she is doing");
	assert.deepEqual(shown.map((p) => p.side), Array(stages.length).fill("right"), "the other side from the last recorded pose, from the moment the panel opens");
	for (const pick of [{ expression: "wry" }, { expression: "wry", pose: "playful-wink-pointing" }]) {
		const chosen = resolvePick(pick, art, before[1], at + 1, () => 0);
		assert.deepEqual([chosen.side, chosen.pose], ["right", "wry-front"], "the daemon records that side, with a pose of her expression that can stand there");
		const settled = [...asked, { ...reply(false), expression: chosen.expression, pose: chosen.pose, side: chosen.side, expressionAt: chosen.selectedAt }];
		for (const [label, mem, state] of [["settled", memory, { running: false }], ["reloaded", fresh(), { running: false }], ["live again in a later run", memory, { running: true }]])
			assert.equal(composeStrip(panels(settled), state, poses, mem).at(-1).side, "right", label);
		const again = resolvePick({ expression: "wry", pose: "playful-wink-pointing" }, art, settled.at(-1), at + 2, () => 0, "right");
		assert.equal(again.side, "right", "another take keeps the panel's side");
	}
	// Only when no pose of her expression can stand there does her side follow the pose.
	assert.deepEqual(resolvePick({ expression: "wry" }, manifest, before[1], at + 1, () => 0), { expression: "wry", pose: "playful-wink-pointing", side: "left", selectedAt: at + 1 });
});

test("a long reply's later panels show another pose of its face on the same side, the same for every client", () => {
	const at = Date.UTC(2026, 10, 6, 12);
	const poses = readPoses(manifest, "");
	const fresh = () => ({ sides: {}, poseIds: {}, livePoses: {} });
	const long = [1, 2, 3, 4].map((n) => `${"words ".repeat(50)}${n}`).join("\n\n");
	const reply = (id, expression, pose) => ({ ...june(id, long), expression, pose, side: "left", expressionAt: at, at });
	const items = [{ ...user("u1"), at }, reply("a1", "warm", "content-holding-mug"), { ...user("u2"), at }, { ...june("a2", "short"), expression: "warm", pose: "content-holding-mug", side: "right", expressionAt: at, at }];
	const strip = composeStrip(panels(items), { running: false }, poses, fresh());
	const first = strip.filter((p) => p.elements.some((e) => e.replyId === "a1"));
	assert.ok(first.length >= 2, `${first.length} panels`);
	assert.equal(first[0].pose.id, "content-holding-mug", "the first panel shows the picked pose");
	for (const [i, p] of first.entries()) {
		assert.equal(p.pose.expression, "warm", "every panel keeps the picked face");
		assert.equal(p.side, "left", "and the side");
		if (i > 0) assert.notEqual(p.pose.id, first[i - 1].pose.id, "no two panels of the reply in a row show the same picture");
	}
	assert.equal(strip.at(-1).pose.id, "content-holding-mug", "the next reply shows its own picked pose");
	assert.deepEqual(composeStrip(panels(items), { running: false }, poses, fresh()).map((p) => p.pose.id), strip.map((p) => p.pose.id), "a reload or another client shows the same poses");
	// With one pose for the face, the reply keeps it rather than changing face.
	const wry = composeStrip(panels([{ ...user("u1"), at }, reply("a1", "wry", "playful-wink-pointing")]), { running: false }, poses, fresh());
	assert.ok(wry.length >= 2);
	assert.ok(wry.every((p) => p.pose.id === "playful-wink-pointing"));
});

test("one of June's private checks leaves the settled panel's face alone; a run answering the user still animates it", () => {
	const at = Date.UTC(2026, 10, 6, 12);
	const poses = readPoses(manifest, "");
	const items = [{ ...user("u1"), at }, { ...june("a1", "all done"), expression: "warm", pose: "content-holding-mug", side: "left", expressionAt: at, at }];
	const memory = { sides: {}, poseIds: {}, livePoses: {} };
	const settled = composeStrip(panels(items), { running: false }, poses, memory).at(-1);
	const looking = composeStrip(panels(items), { running: true, looking: true }, poses, memory).at(-1);
	assert.deepEqual([looking.live, looking.pose.id, looking.side], [false, settled.pose.id, settled.side], "a heartbeat or work report keeps the face she settled on");
	const answering = composeStrip(panels(items), { running: true }, poses, memory).at(-1);
	assert.deepEqual([answering.live, answering.pose.activity, answering.side], [true, "thinking", "left"], "a run for the user is live, on the same side");
	assert.equal(composeStrip(panels(items), { running: true, looking: true, compacting: true }, poses, memory).at(-1).live, true, "tidying still shows");
});

test("both native menus use the settled reply's revision and expose saved takes in both directions", () => {
	const at = 1234;
	const item = { ...june("answer", "one paragraph.\\n\\nAnother paragraph."), expression: "warm", expressionAt: at, side: "left", artVersion: "revision", take: 1, takes: [{ take: 0 }, { take: 1, previous: 0 }] };
	const [panel] = panels([user("question"), item]);
	assert.deepEqual(takeMenu(panel), [{ op: "retake", label: "Another take", reply: "answer", revision: "revision", enabled: true }, { op: "restore", label: "Back", reply: "answer", revision: "revision", enabled: true }]);
	assert.equal(selectionMoment(panel), at);
	assert.equal(picked(panel).side, "left");
	assert.ok(takeMenu(panel, true).every((a) => !a.enabled));
	assert.deepEqual(takeMenu({ ...panel, live: true }), []);
	assert.equal(takeMenu(panels([user("q"), { ...june("a"), streaming: true }])[0]).length, 0);
	assert.equal(takeMenu(panels([user("q"), june("a")])[0]).length, 1);
	const takes = [{ take: 2, previous: 0 }, { take: 0 }, { take: 1, previous: 0 }];
	const menuAt = (take) => takeMenu(panels([user("q"), { ...item, take, takes }])[0]);
	assert.deepEqual(menuAt(0).map((a) => [a.op, a.label]), [["retake", "Another take"], ["advance", "Forward"]]);
	assert.deepEqual(menuAt(1).map((a) => a.op), ["retake", "restore", "advance"]);
	assert.deepEqual(menuAt(2).map((a) => a.op), ["retake", "restore"]);
	assert.ok(menuAt(1).every((a) => a.reply === "answer" && a.revision === "revision"));
});

test("new replies cannot replace an older performance's art or saved-take menu", () => {
	const at = Date.UTC(2026, 10, 5, 12);
	const art = POSES.find((p) => p.expression === "warm" && !p.activity);
	const takes = [{ take: 0 }, { take: 1 }, { take: 2 }];
	const render = (items, state = {}) => composeStrip(panels(items), state, POSES, { sides: {}, poseIds: {}, livePoses: {} });
	for (const text of ["a short reply", `${"first ".repeat(60)}\n\n${"second ".repeat(60)}`]) {
		for (const take of [0, 1, 2]) {
			const items = [user("question"), { ...june("answer", text), expression: "warm", pose: art.id, side: "left", expressionAt: at, at, artVersion: "saved", take, takes }];
			const before = render(items);
			for (const streaming of [true, false]) {
				const after = render([...items, tool("later-tool"), patter("later-thought"), { ...june("notice", "a later update", streaming), ...(streaming ? {} : { expression: "serious", artVersion: "new" }) }], { running: streaming });
				assert.deepEqual(after.slice(0, before.length), before, "new words keep every earlier panel's art, side, time, and reply");
				assert.deepEqual(after.slice(0, before.length).map((p) => takeMenu(p)), before.map((p) => takeMenu(p)), "Back and Forward still target the saved reply");
				assert.deepEqual(after.at(-1).elements.map((e) => e.kind), ["tools", "thought", "june"], "the newer reply keeps its own tools and thought");
				assert.deepEqual(takeMenu(after.at(-1)).map((a) => a.reply), streaming ? [] : ["notice"]);
			}
		}
	}
	const short = panels([user("q"), june("first"), june("second")]);
	assert.equal(short.length, 2, "distinct short replies get distinct panels even before faces arrive");
});

test("a panel's scene is decided once for every client: the hour's light, her room, its window, and what is behind her", () => {
	const poses = readPoses(manifest, "");
	const sceneryAll = readScenery(manifest, "");
	const at = new Date(2026, 9, 14, 21, 30).getTime();
	const items = [
		{ kind: "user", id: "u1", text: "evening", at },
		{ kind: "assistant", id: "a1", text: "evening yourself; the lamp is on.", expression: "warm", at },
	];
	const [panel] = composeStrip(panels(items), { running: false }, poses, { sides: {}, poseIds: {}, livePoses: {} });
	const sizes = [{ kind: "user", w: 140, h: 44 }, { kind: "june", w: 260, h: 70 }];
	const { layout, pose } = panelLayout({ panel, width: 700, sizes, poses });
	const scene = panelScene({ panel, layout, pose, width: 700, now: at, sky: null, scenery: sceneryAll });
	assert.equal(scene.when, at, "lit by its own time");
	assert.equal(scene.backdrop.kind, "room");
	assert.ok(scene.room && scene.roomPlace && scene.roomPlace.window, "her room for her pose, with its window");
	assert.ok(scene.light.lampOn > 0, "the lamp on at half past nine");
	assert.equal(scene.weather, null, "no sky, no weather");
	assert.ok(scene.props.some((p) => p.id === "pumpkin"), "October brings the pumpkin out where it fits");
	const noon = panelScene({ panel, layout, pose, width: 700, now: at, hourOverride: 12, sky: null, scenery: sceneryAll });
	assert.equal(noon.light.lampOn, 0, "a previewed noon turns the lamp off");
});

test("a gesture is seen past the words or framed wider, and the director's pick is never swapped", async () => {
	const { readPoses, panelLayout, gestureShown, framingsShowing, composeStrip, availableAt } = await import("../desktop/compose.mjs");
	const pose = (expression, gestures, extra = {}) => ({ file: "x.webp", size: [2560, 2662], expression, face: [0.4, 0.195, 0.23, 0.27], mouth: [0.51, 0.4], facing: "front", gestures, ...extra });
	const at = Date.UTC(2026, 10, 5, 12);
	const manifest = {
		poses: {
			"gentle-palm": pose("gentle", [{ name: "open-palm", box: [0.02, 0.6, 0.24, 0.12], primary: true }, { name: "lower-hand", box: [0.1, 0.8, 0.2, 0.1] }], { framings: ["bust", "waist"], added: new Date(at - 1000).toISOString() }),
			"gentle-palm-high": pose("gentle", [{ name: "open-palm", box: [0.7, 0.3, 0.2, 0.15], primary: true }], { added: new Date(at - 1000).toISOString() }),
			"gentle-plain": pose("gentle", undefined),
		},
	};
	const poses = readPoses(manifest, "");
	assert.equal(poses[0].gestures[0].name, "open-palm", "the primary gesture first");
	assert.deepEqual(framingsShowing(poses[0]), ["bust", "waist"], "a low palm needs her shown to the bust at least");
	assert.deepEqual(framingsShowing(poses[2]), ["close-up", "head", "bust", "waist"], "no gesture, every framing");

	// Visibility counts the words, not only the crop, and follows a mirrored pose.
	const box = { art: { x: 0, y: 0, w: 100, h: 100 }, clip: { x: 0, y: 0, w: 100, h: 100 }, elements: [{ x: 0, y: 50, w: 100, h: 50 }] };
	assert.equal(gestureShown(box, { gestures: [] }), 1, "a pose without a gesture has nothing to hide");
	assert.equal(gestureShown(box, { gestures: [{ box: { x: 0.1, y: 0.6, w: 0.3, h: 0.3 } }] }), 0, "behind a balloon is not seen");
	assert.equal(gestureShown(box, { gestures: [{ box: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 } }] }), 1);
	assert.equal(gestureShown({ ...box, clip: { x: 50, y: 0, w: 50, h: 50 }, mirror: true }, { gestures: [{ box: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 } }] }), 1, "mirrored, it is on the other side");

	const items = [{ kind: "user", id: "u1", text: "hm", at }, { kind: "assistant", id: "a1", text: "it's ok.", expression: "gentle", pose: "gentle-palm", at }];
	const [panel] = composeStrip(panels(items), { running: false }, poses, { sides: {}, poseIds: {}, livePoses: {} });
	assert.equal(panel.pose.id, "gentle-palm", "the director's pose is the intent");
	const short = [{ kind: "user", w: 120, h: 44 }, { kind: "june", w: 300, h: 70 }];
	const long = [{ kind: "user", w: 120, h: 44 }, { kind: "june", w: 300, h: 160 }, { kind: "june", w: 300, h: 160 }];
	for (const width of [360, 480, 700, 820]) for (const sizes of [short, long]) assert.equal(panelLayout({ panel, width, sizes }).pose.id, "gentle-palm", `the director's pick at ${width}`);
	assert.ok(gestureShown(panelLayout({ panel, width: 820, sizes: long }).layout, poses[0]) >= 0.7, "framed to show the palm where the panel allows");
	assert.equal(availableAt(readPoses({ poses: { p: { ...manifest.poses["gentle-plain"], added: new Date(at + 1000).toISOString() } } }, "")[0], at), false, "art added after a panel is not available to its stand-in");

	// A drawn special is never swapped: framed wider when that shows it, else kept and marked cropped.
	const special = readPoses({ poses: { ...manifest.poses, "gentle-palm": { ...manifest.poses["gentle-palm"], special: true } } }, "");
	const kept = panelLayout({ panel: { ...panel, pose: special[0] }, width: 360, sizes: short, poses: special });
	assert.equal(kept.pose.id, "gentle-palm");
	assert.equal(typeof kept.layout.cropped, "boolean");
	const tall = { ...special[1], id: "generic-tall", framings: ["full"] };
	const longSpecial = panelLayout({ panel: { ...panel, pose: special[0] }, width: 820, sizes: [{ kind: "june", w: 300, h: 1500 }], poses: [...special, tall] });
	assert.equal(longSpecial.pose.id, "gentle-palm", "an inset must not replace a special with a generic tall pose");
});

test("restricted action art gets an illustration before losing its performance", async () => {
	const { gestureShown } = await import("../desktop/compose.mjs");
	// Measured canvases and gesture boxes from accepted 2026-11-08 art, not enlarged face boxes or deleted hands.
	const entry = (size, face, mouth, gestures, extra = {}) => ({ file: "action.webp", expression: "determined", size, face, mouth, mirror: false, framings: ["waist"], gestures: gestures.map((box, i) => ({ name: `part-${i}`, box, primary: i === 0 })), ...extra });
	const entries = {
		typing: entry([2432, 2662], [0.382, 0.198, 0.276, 0.27], [0.497, 0.423], [[0.145, 0.657, 0.373, 0.16], [0.04, 0.506, 0.548, 0.373]], { activity: "working", facing: "left", framings: ["bust", "waist"] }),
		folded: entry([2304, 2662], [0.35, 0.195, 0.301, 0.27], [0.494, 0.406], [[0.258, 0.824, 0.612, 0.169]], { expression: "wry" }),
		"folded-warm": entry([2048, 2662], [0.359, 0.195, 0.282, 0.27], [0.519, 0.416], [[0.216, 0.791, 0.63, 0.15]], { expression: "wry" }),
		sleeve: entry([2688, 2662], [0.455, 0.216, 0.226, 0.27], [0.558, 0.429], [[0.195, 0.727, 0.196, 0.258], [0.035, 0.416, 0.2, 0.21]]),
		plain: entry([2048, 2662], [0.35, 0.195, 0.28, 0.27], [0.5, 0.42], [], { framings: ["close-up", "head", "bust", "waist"] }),
		"plain-wry": entry([2048, 2662], [0.35, 0.195, 0.28, 0.27], [0.5, 0.42], [], { expression: "wry", framings: ["close-up", "head", "bust", "waist"] }),
	};
	const poses = readPoses({ poses: entries }, "file:///art/");
	for (const pose of poses.slice(0, 4)) for (const width of [360, 480, 820]) for (const side of ["left", "right"]) for (const h of [70, 1500]) {
		const sizes = [{ kind: "user", w: 120, h: 44 }, { kind: "june", w: Math.min(300, metrics(width).textWidth), h }];
		const panel = { id: "action", side, pose, elements: [] };
		const out = panelLayout({ panel, width, sizes, poses });
		assert.equal(out.pose.id, pose.id, `${pose.id}, ${width}, ${side}, ${h}: keep the requested action`);
		assert.ok(out.layout.face.h >= 48, "the contained action still has a readable face");
		if (out.layout.illustration) for (let i = 0; i < pose.gestures.length; i++) assert.ok(gestureShown(out.layout, pose, i) >= 0.95, `${pose.id} ${width} ${side} ${h}: both hands and props stay clear`);
		assert.equal(out.layout.mirror, false, "never flip the non-mirrorable source");
		assert.equal(out.layout.side, side, "layout never changes the panel's side");
		assert.deepEqual(panelLayout({ panel, width, sizes, poses }), out, "repeated measurement is stable");
		for (const e of out.layout.elements) assert.ok(e.x >= 0 && e.x + e.w <= width && e.y + e.h <= out.layout.height, "dialogue stays inside the panel");
	}
	// Performance art zooms to her face rather than shrink; art of her doing something keeps its hands.
	const words = (width) => [{ kind: "june", w: Math.min(300, metrics(width).textWidth), h: 400 }];
	const folded = poses.find((p) => p.id === "folded-warm");
	for (const width of [360, 460, 480, 600]) {
		const out = panelLayout({ panel: { id: "zoom", side: "right", pose: folded, elements: [] }, width, sizes: words(width) });
		assert.equal(out.layout.illustration, false, `${width}: not contained`);
		assert.ok(out.layout.face.h >= 80, `${width}: zoomed as far as her column allows, ${out.layout.face.h}`);
		assert.equal(out.pose.id, folded.id);
	}
	const wide = panelLayout({ panel: { id: "zoom", side: "right", pose: folded, elements: [] }, width: 1040, sizes: words(1040) });
	assert.equal(wide.layout.illustration, true, "with room to spare she is contained whole");
	assert.ok(panelLayout({ panel: { id: "zoom", side: "right", pose: poses[0], elements: [] }, width: 360, sizes: words(360) }).layout.illustration, "typing keeps its hands on a phone");
	const typing = poses[0], sizes = [{ kind: "june", w: 300, h: 70 }];
	const bustOnly = { ...typing, framings: ["bust"] };
	const contained = panelLayout({ panel: { id: "bust", side: "right", pose: bustOnly, elements: [] }, width: 360, sizes, poses });
	assert.equal(contained.pose.id, typing.id);
	assert.equal(contained.layout.framing, "bust", "illustration does not invent an unsupported framing");
	const hinted = panelLayout({ panel: { id: "hint", side: "right", pose: typing, elements: [], framing: "bust" }, width: 820, sizes, poses });
	assert.ok(!hinted.layout.illustration, "an explicit framing request does not opt into illustration");
	const special = { ...typing, special: true };
	assert.ok(!panelLayout({ panel: { id: "special", side: "right", pose: special, elements: [] }, width: 360, sizes, poses }).layout.illustration, "special artwork keeps its own framing contract");
});

// Tall standing art, modelled on real staged studies (2026-11-07): face, mouth, gesture boxes and measured figure bounds
// as fractions, with the text sizes QML measured for one, three and six paragraphs of a report.
const flatPose = (expression, extra = {}) => ({ file: "f.webp", size: [2176, 2662], expression, face: [0.363, 0.195, 0.274, 0.27], mouth: [0.508, 0.407], facing: "front", mirror: false, framings: ["close-up", "head", "bust"], ...extra });
const standing = (expression, facing, face, mouth, gestures, figure, extra = {}) => ({ file: "t.webp", size: [2048, 4096], expression, facing, mirror: false, setting: "standing", framings: ["bust", "waist", "full"], face, mouth, gestures: gestures.map((box, i) => ({ name: `part-${i}`, box, ...(i === 0 ? { primary: true } : {}) })), figure, ...extra });
const STANDING = {
	"report-front": flatPose("serious"),
	"sigh-front": flatPose("exasperated"),
	// A front clipboard report: board toward viewer-right, the supporting forearm behind it.
	"clipboard-front": standing("serious", "front", [0.418, 0.08, 0.164, 0.1], [0.507, 0.157], [[0.448, 0.226, 0.241, 0.122], [0.348, 0.31, 0.112, 0.036]], [0.263, 0.051, 0.479, 0.748]),
	// A smaller centred board with resting hands, drawn facing left: it may also look outward on the left.
	"clipboard-left": standing("serious", "left", [0.416, 0.081, 0.169, 0.1], [0.503, 0.162], [[0.37, 0.182, 0.236, 0.132], [0.371, 0.182, 0.218, 0.048]], [0.224, 0.04, 0.557, 0.791]),
	// A two-palm shrug: each palm a gesture, so one hidden palm spoils it.
	"shrug-front": standing("exasperated", "front", [0.426, 0.08, 0.148, 0.1], [0.502, 0.159], [[0.274, 0.19, 0.17, 0.051], [0.554, 0.189, 0.167, 0.053]], [0.276, 0.05, 0.445, 0.768]),
};
const REPORT = {
	1: { 820: [{ kind: "june", w: 497, h: 288 }] },
	3: { 480: [{ kind: "june", w: 304, h: 1448 }], 560: [{ kind: "june", w: 361, h: 1148 }], 700: [{ kind: "june", w: 419, h: 1028 }], 820: [{ kind: "june", w: 497, h: 848 }] },
	6: { 700: [{ kind: "june", w: 419, h: 2048 }], 820: [{ kind: "june", w: 497, h: 1688 }] },
};
const standingPool = (personal = STANDING) => {
	const mine = readPoses({ poses: personal }, "file:///personal/");
	const ids = new Set(mine.map((p) => p.id));
	return [...mine, ...readPoses(manifest, "file:///base/").filter((p) => !ids.has(p.id))];
};
const standingLayout = (pool, request, side, paragraphs, width, id = "a") =>
	panelLayout({ panel: { id, side, pose: pool.find((p) => p.id === request), elements: [] }, width, sizes: REPORT[paragraphs][width], poses: pool });

test("existing and new replies keep approved standing crops", async () => {
	const pool = standingPool();
	const sizes = [{ kind: "thought", w: 476, h: 91 }, { kind: "june", w: 476, h: 184 }, { kind: "june", w: 476, h: 106 }];
	const panel = (id) => ({ id: "36017", side: "left", pose: pool.find((p) => p.id === id), elements: [{ kind: "june", expression: "serious" }] });
	const front = panelLayout({ panel: panel("clipboard-front"), width: 788, sizes, poses: pool });
	assert.equal(front.pose.id, "clipboard-front", "Jon approved this bust crop despite the partial board");
	assert.equal(front.layout.framing, "bust");
	assert.equal(front.layout.height, 447);
	assert.ok(front.layout.face.h > 150, "keep the expressive face rather than shrink for the prop");
	const at = Date.UTC(2026, 10, 7, 19);
	const entries = [
		{ id: 1, kind: "pi.assistant", model: [{ role: "assistant", content: [{ type: "text", text: "A serious report." }], timestamp: at }] },
		{ id: 2, kind: "june.expression", data: { for: "1", take: 0, expression: "serious", pose: "clipboard-left", side: "left", selectedAt: at } },
	];
	const composed = () => composeStrip(panels(fold(entries, {}).items), {}, pool, { sides: {}, poseIds: {}, livePoses: {} })[0];
	assert.equal(composed().side, "left", "an outward-facing named tall portrait keeps its recorded side");
	const compactSizes = [{ kind: "thought", w: 367, h: 126 }, { kind: "june", w: 367, h: 262 }, { kind: "june", w: 367, h: 132 }];
	const compact = panelLayout({ panel: panel("clipboard-left"), width: 620, sizes: compactSizes, poses: pool });
	assert.equal(compact.pose.id, "clipboard-left");
	assert.equal(compact.layout.framing, "full");
	assert.equal(compact.layout.mirror, false);
});

test("standing placements Jon un-rejected at 620 and 700 px need no new take or policy flag", () => {
	const pool = standingPool();
	// Exact reply 36025 measurements, with the production fonts and newest-panel lettering.
	const cases = [
		[620, "clipboard-front", [{ kind: "thought", w: 404, h: 91 }, { kind: "june", w: 404, h: 210 }, { kind: "june", w: 404, h: 132 }]],
		[700, "clipboard-front", [{ kind: "thought", w: 419, h: 91 }, { kind: "june", w: 419, h: 210 }, { kind: "june", w: 419, h: 106 }]],
		[700, "clipboard-left", [{ kind: "thought", w: 419, h: 91 }, { kind: "june", w: 419, h: 210 }, { kind: "june", w: 419, h: 106 }]],
	];
	for (const [width, id, sizes] of cases) for (const side of ["left", "right"]) {
		const panel = { id: "36017", side, pose: pool.find((p) => p.id === id), elements: [{ kind: "june", expression: "serious" }] };
		const out = panelLayout({ panel, width, sizes, poses: pool });
		assert.equal(out.pose.id, id, `${id} at ${width}/${side}: keep the approved drawing, not another pose`);
		assert.equal(out.layout.framing, "full");
		assert.equal(out.layout.mirror, false);
		assert.ok(out.layout.face.h >= 70.9 && gestureShownAt(out, 0) >= 0.8 && gestureShownAt(out, 1) >= 0.5);
		const f = out.layout.face;
		for (const b of out.layout.elements) assert.ok(f.x + f.w <= b.x || b.x + b.w <= f.x || f.y + f.h <= b.y || b.y + b.h <= f.y, "the admitted face stays clear of the text");
	}
	// Jon also approved the narrower front standing view, with 75% of the board visible.
	const sizes = [{ kind: "thought", w: 304, h: 110 }, { kind: "june", w: 304, h: 288 }, { kind: "june", w: 304, h: 158 }];
	const panel = { id: "36017", side: "left", pose: pool.find((p) => p.id === "clipboard-front"), elements: [{ kind: "june", expression: "serious" }] };
	const narrow = panelLayout({ panel, width: 480, sizes, poses: pool });
	assert.equal(narrow.pose.id, "clipboard-front");
	assert.equal(narrow.layout.framing, "full");
	assert.equal(narrow.layout.mirror, false);
	assert.ok(narrow.layout.face.h >= 89 && gestureShownAt(narrow, 0) >= 0.75 && gestureShownAt(narrow, 1) >= 0.5, `face ${narrow.layout.face.h}, board ${gestureShownAt(narrow, 0)}`);
});

test("an existing standing take survives the real iris-review panel becoming older", () => {
	const pool = standingPool();
	// Reply 36725: production QML at 788 px, first newest (19 px), then older (17 px).
	const newest = [{ kind: "thought", w: 476, h: 91 }, { kind: "june", w: 476, h: 158 }, { kind: "june", w: 476, h: 138 }, { kind: "june", w: 476, h: 158 }];
	const older = [{ kind: "thought", w: 476, h: 91 }, { kind: "june", w: 476, h: 143 }, { kind: "june", w: 476, h: 108 }, { kind: "june", w: 476, h: 143 }];
	for (const side of ["left", "right"]) {
		const panel = { id: "36717", side, pose: pool.find((p) => p.id === "clipboard-front"), elements: [{ kind: "june", expression: "serious" }] };
		for (const sizes of [newest, older]) {
			const out = panelLayout({ panel, width: 788, sizes, poses: pool });
			assert.equal(out.pose.id, "clipboard-front", "both sides keep the approved named drawing as lettering shrinks");
			assert.equal(out.layout.framing, "full");
			assert.ok(out.layout.face.h >= 84 && gestureShownAt(out, 0) >= 0.75 && gestureShownAt(out, 1) >= 0.5);
			assert.equal(out.layout.mirror, false);
		}
	}
});

const gestureShownAt = (out, index) => {
	const g = out.pose.gestures[index];
	const a = out.layout.art, c = out.layout.clip;
	const box = { x: a.x + g.box.x * a.w, y: a.y + g.box.y * a.h, w: g.box.w * a.w, h: g.box.h * a.h };
	let seen = 0;
	for (let i = 0; i < 12; i++)
		for (let j = 0; j < 12; j++) {
			const x = box.x + ((i + 0.5) / 12) * box.w, y = box.y + ((j + 0.5) / 12) * box.h;
			if (x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h && !out.layout.elements.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h)) seen++;
		}
	return seen / 144;
};

test("a panel shows the director's pick at every width and length, only reframed", () => {
	const pool = standingPool();
	for (const id of ["report-front", "clipboard-front"]) for (const side of ["left", "right"])
		for (const [paragraphs, width] of [[1, 820], [3, 480], [3, 560], [3, 700], [3, 820], [6, 700], [6, 820]])
			assert.equal(standingLayout(pool, id, side, paragraphs, width).pose.id, id, `${id} ${side} ${paragraphs}/${width}`);
	const phone = panelLayout({ panel: { id: "a", side: "left", pose: pool.find((p) => p.id === "clipboard-front"), elements: [] }, width: 360, sizes: [{ kind: "june", w: 336, h: 1310 }] });
	assert.ok(["close-up", "head"].includes(phone.layout.framing), `the phone zooms in on tall art, framed ${phone.layout.framing}`);
});

test("a pose's figure box is read leniently and stands her on its bottom, not the canvas's", () => {
	const pool = standingPool();
	assert.deepEqual(pool.find((p) => p.id === "clipboard-front").figure, { x: 0.263, y: 0.051, w: 0.479, h: 0.748 });
	assert.equal(pool.find((p) => p.id === "report-front").figure, null);
	const [bad] = readPoses({ poses: { odd: { ...STANDING["clipboard-front"], figure: [0.5, 0.5, 0.8, 0.1] } } }, "");
	assert.equal(bad.figure, null, "a box past the image is ignored");
	// The same drawing without its figure box: the empty canvas below her boots would pass for body, so she floats.
	const blind = { ...pool.find((p) => p.id === "clipboard-front"), figure: null };
	const seen = plan({ width: 480, side: "right", pose: pool.find((p) => p.id === "clipboard-front"), elements: REPORT[3][480] });
	const unseen = plan({ width: 480, side: "right", pose: blind, elements: REPORT[3][480] });
	const boots = (l, _p) => l.art.y + (STANDING["clipboard-front"].figure[1] + STANDING["clipboard-front"].figure[3]) * l.art.h;
	assert.ok(unseen.framing !== "full" || boots(unseen) < unseen.height - 100, "without it, a full framing leaves her boots well above the bottom");
	if (seen.framing === "full") assert.ok(boots(seen) >= seen.height - 1, "with it, a full framing puts her boots on the bottom");
});

test("browsing June's days: header names, calendar keys, stepping between days with conversation, and a moment's panel", () => {
	assert.equal(dayLabel("2026-11-17", "2026-11-20"), "Tuesday, November 17");
	assert.equal(dayLabel("2025-12-31", "2026-11-20"), "Wednesday, December 31, 2025", "another year says so");
	assert.equal(dateKey(new Date(2026, 0, 5)), "2026-01-05");
	const days = [{ date: "2026-11-10", count: 3 }, { date: "2026-11-17", count: 9 }, { date: "2026-11-20", count: 2 }];
	assert.equal(stepDay(days, "2026-11-20", -1, "2026-11-20"), "2026-11-17", "back from today skips silent days");
	assert.equal(stepDay(days, "2026-11-17", -1, "2026-11-20"), "2026-11-10");
	assert.equal(stepDay(days, "2026-11-10", -1, "2026-11-20"), null, "nothing before the first day");
	assert.equal(stepDay(days, "2026-11-10", 1, "2026-11-20"), "2026-11-17");
	assert.equal(stepDay(days.slice(0, 2), "2026-11-17", 1, "2026-11-21"), "2026-11-21", "forward always reaches today, said or not");
	assert.equal(stepDay(days, "2026-11-20", 1, "2026-11-20"), null);
	assert.equal(shiftDay("2026-11-28", 5), "2026-12-03", "across a month");
	// The days lens's week strip: the week ending on its last day, dots for how much was said, or with a search's hits.
	const week = weekStrip(days, "2026-11-20", "2026-11-20", "2026-11-17");
	assert.deepEqual(week.map((c) => c.date), ["2026-11-14", "2026-11-15", "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20"]);
	assert.deepEqual(week[3], { date: "2026-11-17", weekday: "TUE", day: 17, dots: 4, today: false, picked: true, open: true });
	assert.deepEqual(week.map((c) => c.open), [false, false, false, true, false, false, true], "a silent day opens nothing; today always does");
	const found = weekStrip(days, "2026-11-20", "2026-11-20", "", [{ date: "2026-11-17" }, { date: "2026-11-17" }]);
	assert.deepEqual(found.map((c) => c.dots), [0, 0, 0, 2, 0, 0, 0], "searching, the dots count hits");
	assert.deepEqual(found.map((c) => c.open), [false, false, false, true, false, false, false], "and only a day with hits opens");
	assert.equal(weekEnd("2026-11-20", "2026-11-17", "2026-11-20"), "2026-11-20", "a day on show keeps the week");
	assert.equal(weekEnd("2026-11-20", "2026-11-10", "2026-11-20"), "2026-11-13", "an earlier day brings its week, with it near the middle");
	assert.equal(weekEnd("2026-11-13", "2026-11-19", "2026-11-20"), "2026-11-20", "never past today");
	assert.equal(markWords("the boat <leaves>\nat nine", "BOAT nine", "#ff0000"), 'the <font color="#ff0000"><b>boat</b></font> &lt;leaves&gt;<br>at <font color="#ff0000"><b>nine</b></font>');
	assert.equal(markWords("a+b", "", "#000"), "a+b");
	assert.equal(markWords("1+1 is (two)", "(two", "#000"), '1+1 is <font color="#000"><b>(two</b></font>)', "words are not patterns");
	const items = [
		{ kind: "user", id: "10", source: "gui", text: "where's the boat?" },
		{ kind: "tool", id: "11", name: "read", summary: "", status: "done" },
		{ kind: "assistant", id: "12", text: "At the marina.", streaming: false },
		{ kind: "user", id: "20", source: "gui", text: "thanks" },
		{ kind: "assistant", id: "21", text: "Any time.", streaming: false },
	];
	const list = panels(items);
	assert.equal(panelOf(list, "10"), list[0].id);
	assert.equal(panelOf(list, "11"), list[0].id, "a tool inside a gathered card");
	assert.equal(panelOf(list, "12"), list[0].id, "a reply by its beats");
	assert.equal(panelOf(list, "21"), list[1].id);
	assert.equal(panelOf(list, "99"), "");
	assert.equal(momentPanel(items, "21"), list[1].id, "the phone finds the moment's panel from the items, in either look");
	assert.deepEqual(phoneConsole(items, emptyView().state, false).map((p) => p.id), list.map((p) => p.id), "the console's panels share the comic's ids");
});

test("desktop tab names normalize strip to chat and companion app launchers respect overrides", () => {
	assert.deepEqual(TABS, ["agents", "chat", "projects"]);
	assert.equal(normalizeTab("strip"), "chat");
	assert.equal(normalizeTab("chat"), "chat");
	assert.equal(normalizeTab("agents"), "agents");
	assert.equal(normalizeTab("projects"), "projects");
	assert.equal(normalizeTab("other"), null);
	assert.deepEqual(PAGES, ["terminal", "floor", "june", "desk", "tasks"]);
	assert.equal(normalizePage("open"), "open", "its older name");
	assert.deepEqual(PAGES.map(normalizePage), ["terminal", "agents", "chat", "projects", "open"], "the five pages by the names the user sees");
	const term = appLaunchCommand("terminal");
	assert.equal(term[0], "sh");
	assert.match(term[2], /herdr-app/);
	const editor = appLaunchCommand("editor");
	assert.equal(editor[0], "sh");
	assert.match(editor[2], /emacs/);
	assert.deepEqual(appLaunchCommand("terminal", { JUNE_DESKTOP_TERMINAL: "alacritty" }), ["sh", "-c", "setsid -f alacritty >/dev/null 2>&1 </dev/null"]);
	assert.deepEqual(appLaunchCommand("editor", { JUNE_DESKTOP_EDITOR: "nvim" }), ["sh", "-c", "setsid -f nvim >/dev/null 2>&1 </dev/null"]);
	assert.equal(appLaunchCommand("unknown"), null);
});

test("modal keyboard navigation (keys.mjs): Tab, Z bottom/top toggle, hjkl/np, SPC leader, mini shelf, and DWIM panel actions", () => {
	assert.deepEqual(COLUMNS, ["agents", "chat", "projects"]);
	assert.deepEqual([AGENT_SECTIONS, PROJECT_SECTIONS], [["capacity", "activity", "clankers"], ["projects", "agenda", "tasks"]], "each default in the middle");
	assert.equal(cycleSection(AGENT_SECTIONS, "activity", 1), "clankers");
	assert.equal(cycleSection(AGENT_SECTIONS, "clankers", 1), "capacity");
	assert.equal(cycleSection(AGENT_SECTIONS, "activity", -1), "capacity");
	// A page's icon pressed again goes from end to end and turns there, never round.
	const walk = (sections, from, n) => { let at = { section: from, heading: 1 }; return Array.from({ length: n }, () => (at = bounceSection(sections, at.section, at.heading)).section); };
	assert.deepEqual(walk(AGENT_SECTIONS, "activity", 5), ["clankers", "activity", "capacity", "activity", "clankers"]);
	assert.deepEqual(walk(PROJECT_SECTIONS, "agenda", 4), ["tasks", "agenda", "projects", "agenda"]);
	assert.deepEqual(walk(["days", "chat"], "chat", 3), ["days", "chat", "days"], "June without a radio");
	assert.equal(cycleSection(PROJECT_SECTIONS, "agenda", 1), "tasks");
	assert.equal(initialNormalMode({ tab: "chat", narrow: true, past: false }), false);
	assert.equal(initialNormalMode({ tab: "agents", narrow: true, past: false }), true, "board tab starts in NORMAL");
	assert.equal(initialNormalMode({ tab: "chat", narrow: false, past: true }), true, "past day starts in NORMAL");

	const win = { surface: "window", column: "chat", leader: false, helpOpen: false, previewOpen: false };
	assert.deepEqual(dispatchNormalKey({ key: "Tab", text: "\t" }, win), { action: "cycleFold" });
	assert.deepEqual(dispatchNormalKey({ key: "Tab", shift: true }, win), { action: "cycleAll" });
	assert.deepEqual(dispatchNormalKey({ text: "o" }, win), { action: "fold" });
	assert.deepEqual(dispatchNormalKey({ text: "i" }, win), { action: "enterInsert" });
	assert.deepEqual(dispatchNormalKey({ key: "Escape" }, win), { action: "escape" });
	assert.deepEqual(dispatchNormalKey({ key: "Backspace" }, win), { action: "escape" });
	assert.deepEqual(dispatchNormalKey({ key: "Backspace" }, { ...win, previewOpen: true }), { action: "closePreview" });
	assert.deepEqual(dispatchNormalKey({ text: "q" }, win), { action: "quit" });
	assert.deepEqual(dispatchNormalKey({ text: "Z", shift: true }, win), { action: "toggleBottomTop" });
	assert.equal(dispatchNormalKey({ text: "g" }, win), null, "bare g is left unassigned (Emacs Meow meaning)");
	assert.deepEqual(dispatchNormalKey({ text: "j" }, win), { action: "step", delta: 1 });
	assert.deepEqual(dispatchNormalKey({ text: "k" }, win), { action: "step", delta: -1 });
	assert.deepEqual(dispatchNormalKey({ text: "n" }, win), { action: "jumpHeading", delta: 1 });
	assert.deepEqual(dispatchNormalKey({ text: "p" }, win), { action: "jumpHeading", delta: -1 });
	assert.deepEqual(dispatchNormalKey({ text: "N", shift: true }, win), { action: "page", delta: 1 });
	assert.deepEqual(dispatchNormalKey({ text: "P", shift: true }, win), { action: "page", delta: -1 });
	assert.deepEqual(dispatchNormalKey({ text: "h" }, win), { action: "moveColumn", delta: -1 });
	assert.deepEqual(dispatchNormalKey({ text: "l" }, win), { action: "moveColumn", delta: 1 });
	assert.deepEqual(dispatchNormalKey({ text: "[" }, win), { action: "lens", delta: -1 });
	assert.deepEqual(dispatchNormalKey({ text: "]" }, win), { action: "lens", delta: 1 });
	assert.deepEqual(dispatchNormalKey({ text: "/" }, win), { action: "search" });
	assert.deepEqual(dispatchNormalKey({ text: "<" }, win), { action: "stepDay", delta: -1 });
	assert.deepEqual(dispatchNormalKey({ text: ">" }, win), { action: "stepDay", delta: 1 });
	for (const column of ["agents", "projects"]) {
		for (const text of ["<", ">"]) assert.equal(dispatchNormalKey({ text }, { ...win, column }), null, "a board key cannot change June's date");
	}
	assert.deepEqual(dispatchNormalKey({ text: "." }, win), { action: "today" }, ". is today, between < and >");
	assert.equal(dispatchNormalKey({ text: "T" }, win), null);
	assert.deepEqual(dispatchNormalKey({ text: " " }, win), { action: "openLeader" });
	assert.deepEqual(dispatchNormalKey({ text: "q" }, { ...win, leader: true }), { action: "toggleQuiet" });
	assert.deepEqual(dispatchNormalKey({ text: "c" }, { ...win, leader: true }), { action: "toggleLook" });
	assert.deepEqual(dispatchNormalKey({ text: "d" }, { ...win, leader: true }), { action: "cycleScheme" });
	assert.deepEqual(dispatchNormalKey({ text: "w" }, { ...win, leader: true }), { action: "swapRadio" });
	// Every key the strip along the bottom names does something.
	for (const { key } of LEADER_HINTS) assert.notEqual(dispatchNormalKey({ text: key }, { ...win, leader: true }).action, "cancelLeader", key);
	assert.deepEqual(dispatchNormalKey({ text: "?" }, { ...win, helpOpen: true }), { action: "closeHelp" });
	assert.deepEqual(dispatchNormalKey({ text: "l" }, { ...win, previewOpen: true }), { action: "previewNext" });
	assert.deepEqual(dispatchNormalKey({ text: "n" }, { ...win, previewOpen: true }), { action: "previewPage", delta: 1 });
	assert.deepEqual(dispatchNormalKey({ text: "p" }, { ...win, previewOpen: true }), { action: "previewPage", delta: -1 });
	assert.deepEqual(dispatchNormalKey({ text: "c" }, { ...win, previewOpen: true }), { action: "previewCopy" });
	assert.deepEqual(dispatchNormalKey({ text: "f" }, { ...win, previewOpen: true }), { action: "previewWindow" });
	assert.deepEqual(dispatchNormalKey({ text: "s" }, { ...win, previewOpen: true }), { action: "previewSource" });
	// Only the preview over the window can go to one of its own; that one already is.
	const rows = (sheet) => helpSections("window", "chat", sheet)[0].rows.map((r) => r[0]);
	assert.deepEqual(rows("preview").filter((k) => !rows("media").includes(k)), ["f"]);
	assert.equal(dispatchNormalKey({ text: "n", ctrl: true }, win), null, "Ctrl+N passes through to window shortcut");

	const panel = {
		id: "p1",
		elements: [
			{ kind: "user", text: "check it", files: [{ n: 0, name: "quote.pdf", preview: "pdf", expired: false }] },
			{ kind: "june", text: "see [[file:~/org/todo.org][the task]] and [site](https://example.com)" },
		],
	};
	assert.equal(panelCopyText(panel), "see [[file:~/org/todo.org][the task]] and [site](https://example.com)");
	assert.equal(panelCopyText({ elements: [{ kind: "june", text: "intro" }, { kind: "june", artifact: { text: "literal code" } }] }), "literal code");
	const acts = panelActions(panel, "https://june.kit/att/");
	assert.deepEqual(acts.map((a) => [a.kind, a.label]), [["file", "quote.pdf"], ["link", "the task"], ["link", "site"]]);
	// A long pasted note, which the panel shows only the start of, offers all of it; a short one offers nothing.
	const wall = Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n");
	const long = panelActions({ id: "p2", elements: [{ kind: "user", text: wall }] }, "");
	assert.deepEqual(long.map((a) => [a.kind, a.label, a.item.text, a.item.note]), [["artifact", "your message", wall, true]]);
	assert.deepEqual(panelActions({ id: "p3", elements: [{ kind: "user", text: "short" }] }, ""), []);
	assert.ok(LEADER_HINTS.length >= 6 && helpSections("window", "chat").length === 2);
});

test("shelf clanker patrol stays within track bounds, alternates direction, and varies by session key", () => {
	const track = 740, bot = 40;
	const a0 = patrolStartX("kit|t1", track, bot);
	const b0 = patrolStartX("kit|t2", track, bot);
	assert.ok(a0 >= 0 && a0 <= track - bot);
	assert.ok(b0 >= 0 && b0 <= track - bot);
	assert.notEqual(patrolSeed("kit|t1"), patrolSeed("kit|t2"));
	let x = a0;
	const dirs = new Set();
	for (let step = 0; step < 8; step++) {
		const leg = nextPatrolStep("kit|t1", x, track, bot, step);
		assert.ok(leg.targetX >= 0 && leg.targetX <= track - bot, `step ${step}: ${leg.targetX}`);
		assert.ok(leg.durationMs >= 900 && leg.durationMs <= 5400);
		assert.ok(leg.pauseMs >= 700 && leg.pauseMs <= 2300);
		assert.equal(leg.facing, leg.targetX >= x ? 1 : -1);
		dirs.add(leg.facing);
		x = leg.targetX;
	}
	assert.deepEqual([...dirs].sort(), [-1, 1], "travels both left and right along the shelf");
	assert.equal(nextPatrolStep("kit|t1", 0, 30, 40, 0).targetX, 0, "tiny track clamps safely");
});

test("no reply pops up while the June window is visibly shown at a usable size on any monitor, and Left Alt is always live June", () => {
	assert.equal(shouldPopReply({ windowVisible: false, liveEnabled: true, quiet: false }), true);
	assert.equal(shouldPopReply({ windowVisible: true, liveEnabled: true, quiet: false }), false, "no popup when June window is visible");
	assert.equal(shouldPopReply({ windowVisible: false, liveEnabled: false, quiet: false }), false);
	assert.equal(shouldPopReply({ windowVisible: false, liveEnabled: true, quiet: true }), false);

	assert.equal(cycleAction({ liveEnabled: true, miniShown: false, miniInput: false }), "showMini");
	assert.equal(cycleAction({ liveEnabled: true, miniShown: true, miniInput: false }), "answerMini");
	assert.equal(cycleAction({ liveEnabled: true, miniShown: true, miniInput: true }), "hideMini");
	assert.equal(cycleAction({ liveEnabled: false, miniShown: false, miniInput: false }), "window");

	assert.equal(isUsableWindowSize(MIN_USABLE_WINDOW_WIDTH, MIN_USABLE_WINDOW_HEIGHT), true);
	assert.equal(isUsableWindowSize(MIN_USABLE_WINDOW_WIDTH - 1, 800), false);
	assert.equal(isUsableWindowSize(800, MIN_USABLE_WINDOW_HEIGHT - 1), false);
	assert.equal(hyprAddress("55abc"), "0x55abc");
	assert.equal(hyprAddress("0x55abc"), "0x55abc");
	assert.equal(hyprAddress(""), "");
	assert.equal(focusWindowDispatch("55abc", true), 'hl.dsp.focus({ window = "address:0x55abc" })');
	assert.equal(focusWindowDispatch("0x55abc", false), "focuswindow address:0x55abc");
	assert.ok(HYPR_REFRESH_EVENTS.includes("activespecial") && HYPR_REFRESH_EVENTS.includes("changegroupactive"));

	const monitors = [
		{ id: 0, activeWorkspaceId: 1, specialWorkspaceId: 0 },
		{ id: 1, activeWorkspaceId: 4, specialWorkspaceId: -98 },
	];
	const baseTl = { address: "abc123", title: "June", appId: "org.quickshell", className: "org.quickshell", pid: 4242, workspaceId: 4, workspaceActive: true, workspaceHasFullscreen: false, mapped: true, hidden: false, fullscreen: false };
	const otherJune = { address: "def999", title: "June", appId: "firefox", className: "firefox", pid: 9999, workspaceId: 1, workspaceActive: true, workspaceHasFullscreen: false, mapped: true, hidden: false, fullscreen: false };
	assert.equal(findJuneToplevel([otherJune, baseTl], 4242, "org.quickshell")?.address, "abc123", "matches own PID over unrelated window titled June");

	const base = { windowShown: true, windowWidth: 620, windowHeight: 880, windowFocused: false, pid: 4242, appId: "org.quickshell", monitors, toplevels: [otherJune, baseTl] };
	assert.deepEqual(juneWindowVisibility(base), { visible: true, address: "0xabc123" }, "visible on second monitor active workspace even when unfocused");
	assert.deepEqual(juneWindowVisibility({ ...base, windowWidth: 260 }), { visible: false, address: "" }, "tiny width does not count as visible");
	assert.deepEqual(juneWindowVisibility({ ...base, windowHeight: 280 }), { visible: false, address: "" }, "tiny height does not count as visible");
	assert.deepEqual(juneWindowVisibility({ ...base, windowShown: false }), { visible: false, address: "" });
	assert.deepEqual(juneWindowVisibility({ ...base, toplevels: [{ ...baseTl, workspaceId: 2, workspaceActive: false }] }), { visible: false, address: "0xabc123" }, "hidden on inactive workspace");
	assert.deepEqual(juneWindowVisibility({ ...base, toplevels: [{ ...baseTl, hidden: true }] }), { visible: false, address: "0xabc123" }, "inactive tab in window group is hidden");
	assert.deepEqual(juneWindowVisibility({ ...base, toplevels: [{ ...baseTl, workspaceHasFullscreen: true, fullscreen: false }] }), { visible: false, address: "0xabc123" }, "covered by fullscreen window");
	assert.deepEqual(juneWindowVisibility({ ...base, toplevels: [{ ...baseTl, workspaceHasFullscreen: true, fullscreen: true }] }), { visible: true, address: "0xabc123" }, "June itself fullscreen is visible");
	assert.deepEqual(juneWindowVisibility({ ...base, toplevels: [{ ...baseTl, workspaceId: -98, workspaceActive: false }] }), { visible: true, address: "0xabc123" }, "visible on active special workspace");
	assert.deepEqual(juneWindowVisibility({ ...base, toplevels: [{ ...baseTl, workspaceId: -99, workspaceActive: false }] }), { visible: false, address: "0xabc123" }, "hidden on closed special workspace");
	assert.deepEqual(juneWindowVisibility({ ...base, monitors: [], toplevels: [], windowFocused: true }), { visible: true, address: "" }, "outside Hyprland falls back to focus");
	assert.deepEqual(juneWindowVisibility({ ...base, monitors: [], toplevels: [], windowFocused: true, windowWidth: 200 }), { visible: false, address: "" }, "tiny size still rejected outside Hyprland");
});

test("a started session shows in the Herdr app through hc and herdr-app, its host and terminal kept out of the script", async () => {
	const { showStartedCommand } = await import("../desktop/desktop.mjs");
	const argv = showStartedCommand("cog", "t7; rm -rf ~");
	assert.deepEqual(argv.slice(0, 2), ["sh", "-c"]);
	assert.deepEqual(argv.slice(3), ["june-show", "cog", "t7; rm -rf ~"], "host and terminal are arguments, never script text");
	assert.doesNotMatch(argv[2], /t7|cog/);
	assert.match(argv[2], /hc label "\$a" "herdr\.space=\$space"/);
	assert.match(argv[2], /herdr-app do agent\.focus --terminal "\$a"$/);
});

test("board cursor lists, state quick-pick mnemonics, ISO date stepping, and sheet cheatsheets (keys.mjs)", async () => {
	const K = await import(new URL("../desktop/keys.mjs", import.meta.url));
	assert.equal(K.stepCursor(0, 0, 1), 0);
	assert.equal(K.stepCursor(5, 0, -1), 0);
	assert.equal(K.stepCursor(5, 3, 10), 4);
	assert.equal(K.stepIsoDate("2026-11-30", 1), "2026-12-01");
	assert.equal(K.stepIsoDate("2026-12-01", -1), "2026-11-30");
	assert.equal(K.stepIsoDate("2026-11-27", 7), "2026-12-04");

	// Quick-pick keeps the same order as the task sheet, even without a prior assignment.
	const opts = K.taskStateOptions({ next: ["", "AUTO", "WORK", "HOLD", "DONE"] }, false);
	assert.deepEqual(opts.map(o => o.key + ":" + o.state), ["x:", "a:AUTO", "w:WORK", "h:HOLD", "d:DONE", "D:trash"]);
	const locked = K.taskStateOptions({ next: ["TODO", "DONE"] }, true);
	assert.deepEqual(locked.map(o => o.key + ":" + o.state), ["t:TODO", "d:DONE"]);
	// Any task can be deleted, DONE ones archived too, but not one whose dispatched worker runs.
	assert.deepEqual(K.taskStateOptions({ state: "DONE", next: ["TODO"] }, false).map(o => o.key + ":" + o.state), ["t:TODO", "$:archive", "D:trash"]);
	assert.deepEqual(K.taskStateOptions({ state: "WORK", tags: ["live"], next: ["LOOK"] }, false).map(o => o.key + ":" + o.state), ["e:LOOK"]);

	// Agents board flattening across hosts, clankers, and activity (with queue/idle toggles).
	const aView = {
		hosts: [{ host: "kit" }, { host: "cog" }],
		roster: [{ slug: "pax" }, { slug: "wrench" }],
		clankerLeaderboard: [{ slug: "wrench" }, { slug: "pax" }],
		needs: [{ task: "t1", link: "herdr://1" }],
		working: [{ task: "t2", link: "" }],
		queued: [{ task: "q1" }, { task: "q2" }, { task: "q3" }, { task: "q4" }],
		reviewing: [{ task: "r1" }],
		idle: [{ task: "i1" }],
		recent: [{ task: "rec1" }],
	};
	assert.deepEqual(K.agentsItems(aView, "clankers", {}).map(x => x.key), ["clanker:pax", "clanker:wrench"], "the clankers lens");
	assert.deepEqual(K.agentsItems(aView, "capacity", {}).map(x => x.key), ["host:kit", "host:cog"], "the capacity lens: its hosts");
	const actClosed = K.agentsItems(aView, "activity", { idleOpen: false }).map(x => x.key);
	assert.deepEqual(actClosed, [
		"sec:needs", "need:0",
		"sec:working", "work:0",
		"sec:idle",
		"sec:recent", "rec:0",
		"sec:reviewing", "rev:0",
	], "the queue is on the desk's open lens, not the floor");
	const actCollapsed = K.agentsItems(aView, "activity", { openSections: { needs: false, working: false, queued: false, reviewing: false, idle: false, recent: false } });
	assert.deepEqual(actCollapsed.map(x => x.key), ["sec:needs", "sec:working", "sec:idle", "sec:recent", "sec:reviewing"], "the floor's order: needs you, at work, resting, earlier today, then agent review");
	const actItems = K.agentsItems(aView, "activity", { openSections: { needs: true, working: true, queued: true, reviewing: true, idle: false, recent: true } });
	assert.equal(actItems[K.stepGroup(actItems, 0, 1)].key, "sec:working");
	assert.equal(actItems[K.stepGroup(actItems, 2, 1)].key, "sec:idle");
	assert.equal(actItems[K.stepGroup(actItems, 4, 1)].key, "sec:recent");
	assert.equal(actItems[K.stepGroup(actItems, 6, 1)].key, "sec:reviewing");
	const actOpen = K.agentsItems(aView, "activity", { openSections: { idle: true } }).map(x => x.key);
	assert.ok(!actOpen.includes("q:0"));
	assert.ok(actOpen.includes("idle:0"));

	// On the desk, Insert mode is its find or capture field.
	const deskHelp = K.helpSections("window", "projects")[1];
	assert.equal(deskHelp.title, "Desk");
	assert.ok(deskHelp.rows.some(([k, v]) => k === "i / a / /" && /find or capture/.test(v)));
	assert.ok(!deskHelp.rows.some(([k]) => k === "o" || k.indexOf("Tab") === 0), "its sections do not fold");
	// The desk's items: each section's rows, its "all N ›", and while finding the capture row last.
	const dView = { searching: false, sections: [{ id: "overdue", rows: [{ title: "A" }] }, { id: "st|TODO", pick: "key:TODO", rows: [{ title: "B" }, { title: "C" }] }] };
	assert.deepEqual(K.deskItems(dView).map(x => [x.key, x.kind]), [["overdue#0", "row"], ["st|TODO#0", "row"], ["st|TODO#1", "row"], ["st|TODO#more", "more"]]);
	assert.equal(K.deskItems(dView)[3].pick, "key:TODO");
	assert.deepEqual(K.deskItems({ searching: true, sections: [{ id: "found", rows: [{ title: "Q" }] }] }).map(x => x.key), ["found#0", "capture"]);
	assert.deepEqual(K.deskItems(null), []);

	// Preview scrolling & fold dispatch + sheet-specific help sections.
	assert.deepEqual(K.dispatchNormalKey({ text: "j" }, { surface: "window", previewOpen: true }), { action: "previewScroll", delta: 1 });
	assert.deepEqual(K.dispatchNormalKey({ text: "Z", shift: true }, { surface: "window", previewOpen: true }), { action: "previewBottomTop" });
	assert.deepEqual(K.dispatchNormalKey({ text: "o" }, { surface: "window", column: "agents" }), { action: "fold" });
	assert.equal(K.helpSections("window", "agents", "task")[0].title, "Task · Move");
	assert.equal(K.helpSections("window", "agents", "document")[0].title, "Reading a document");
	assert.equal(K.helpSections("window", "agents", "host")[0].title, "Host page");
	const td = K.taskDetailItems({ renamable: true, hasAsked: false, earlierCount: 3, editable: true, stateCount: 4, assignable: true, assignCount: 5 });
	assert.deepEqual(td.map(x => x.key), ["title", "entry:0", "entry:1", "entry:2", "reply", "moveTo", "handTo", "schedule", "deadline"]);
	assert.equal(td[K.stepGroup(td, 0, 1)].key, "entry:0");
	assert.equal(td[K.stepGroup(td, 1, 1)].key, "reply");
	assert.equal(td[K.stepGroup(td, 4, 1)].key, "moveTo");
	// The redesigned page: the ticket is one stop (its change rows join only while open), then the view shown.
	const tv = (o) => K.taskDetailItems({ editable: true, stateCount: 0, assignCount: 2, ...o }).map(x => x.key);
	assert.deepEqual(tv({ view: "task", viewCount: 2 }), ["ticket", "row:0", "row:1"]);
	assert.deepEqual(tv({ view: "properties", viewCount: 1, renamable: true }), ["ticket", "title", "prop:0"]);
	// Everything clickable on the ticket is a stop, in reading order (December 7), and Sessions' links lead its view.
	assert.deepEqual(tv({ view: "dialog", band: ["project", "id", "emacs", "herdr"], renamable: true, fields: ["handTo", "schedule", "deadline"], sessionCount: 2, earlierCount: 1 }),
		["band:project", "band:id", "band:emacs", "band:herdr", "ticket", "title", "field:handTo", "field:schedule", "field:deadline", "session:0", "session:1", "entry:0", "reply"]);
	const field = K.taskDetailItems({ view: "task", fields: ["schedule"] }).find(x => x.kind === "field");
	assert.deepEqual([field.opens, field.group], ["schedule", "ticket"]);
	assert.deepEqual(tv({ view: "dialog", hasAsked: true, askedKey: "a", earlierCount: 1, stateCount: 3, assignable: true, datable: true }), ["ticket", "moveTo", "handTo", "schedule", "deadline", "entry:0", "asked", "reply"]);
	assert.deepEqual(tv({ view: "dialog", hasAsked: true, earlierFold: true }), ["ticket", "earlier", "asked", "reply"]);
	assert.deepEqual(tv({ view: "task", viewCount: 0 }), ["ticket", "view"]);
	// An entry's file and session links follow it as stops of their own, named by the entry and their place in it.
	assert.deepEqual(tv({ view: "dialog", hasAsked: true, askedKey: "a", askedLinks: 1, earlierCount: 2, earlierLinks: [0, 2] }), ["ticket", "entry:0", "entry:1", "link:1:0", "link:1:1", "asked", "link:asked:0", "reply"]);
	const linkStop = K.taskDetailItems({ view: "dialog", earlierCount: 2, earlierKeys: ["k0", "k1"], earlierLinks: [0, 2] }).find(x => x.key === "link:1:1");
	assert.deepEqual([linkStop.kind, linkStop.group, linkStop.entry, linkStop.link, linkStop.entryKey], ["link", "view", 1, 1, "k1"]);
	assert.deepEqual(tv({ view: "task", viewCount: 1, earlierCount: 1, earlierLinks: [3] }), ["ticket", "row:0"]);
	assert.equal(K.taskDetailItems({ view: "task" }).at(-1).group, "view");
	// The desk tab lists the properties after the text, so j and k walk on into them (Jon, 2026-12-14).
	assert.deepEqual(tv({ view: "task", viewCount: 2, propCount: 2 }), ["ticket", "row:0", "row:1", "prop:0", "prop:1"]);
	assert.deepEqual(tv({ view: "dialog", propCount: 2 }).filter(k => k.startsWith("prop")), []);

	// The thread's messages are stops, each of the user's starting a turn for [ and ]; a folded middle is one stop, and
	// once open its messages are too, with the way to fold them again after them.
	const said = ["you", "work", "agent", "you", "agent", "you", "agent"].map((kind, i) => ({ kind, key: i }));
	const middle = { from: 2, to: 5, hidden: 3, at: 2, left: 3 };
	assert.deepEqual(K.threadStops(said, middle).map(x => x.key), ["msg:0", "msg:1", "middle", "msg:5", "msg:6"]);
	assert.deepEqual(K.threadStops(said, { ...middle, at: 3, left: 2 }).map(x => x.key), ["msg:0", "msg:1", "msg:2", "middle", "msg:5", "msg:6"]);
	assert.deepEqual(K.threadStops(said, { ...middle, at: 5, left: 0 }).map(x => x.key), ["msg:0", "msg:1", "msg:2", "msg:3", "msg:4", "middle", "msg:5", "msg:6"]);
	const floor = K.taskDetailItems({ view: "dialog", runCount: 2, thread: K.threadStops(said, middle), live: true, editable: true });
	assert.deepEqual(floor.map(x => x.key), ["ticket", "run", "msg:0", "msg:1", "middle", "msg:5", "msg:6", "live", "reply"]);
	const walk = [];
	for (let i = 0, next; walk.length < 20; i = next) { next = K.stepGroup(floor, i, 1); if (next === i) break; walk.push(floor[next].key); }
	assert.deepEqual(walk, ["run", "msg:0", "msg:5", "live", "reply"]);
	assert.deepEqual(K.taskDetailItems({ view: "dialog", runCount: 2, runsOpen: true }).map(x => x.key), ["ticket", "run", "run:0", "run:1"]);
	// Typing a hint's letters: more to come, the one meant, a letter taken back, and anything else cancels.
	const letters = [{ code: "a" }, { code: "sd" }, { code: "sf" }];
	assert.deepEqual(K.typeHint(letters, "", { text: "s" }), { typed: "s" });
	assert.deepEqual(K.typeHint(letters, "s", { text: "F" }), { done: true, hint: letters[2] });
	assert.deepEqual(K.typeHint(letters, "s", { key: "Backspace" }), { typed: "" });
	assert.deepEqual(K.typeHint(letters, "s", { text: "1" }), { done: true });

	// Continuous horizontal navigation across columns + visual section bars.
	// h and l walk the pages as the navbar lays them out, keeping each page's lens (Jon, 2026-12-10); [ and ] step lenses.
	assert.deepEqual(K.stepHorizontal({ column: "chat", agentSection: "clankers", projectSection: "tasks", delta: -1 }), { column: "agents", section: "" });
	assert.deepEqual(K.stepHorizontal({ column: "agents", agentSection: "activity", projectSection: "agenda", delta: -1 }), { column: "terminal", section: "" });
	assert.deepEqual(K.stepHorizontal({ column: "agents", agentSection: "clankers", projectSection: "agenda", delta: 1 }), { column: "chat", section: "" });
	assert.deepEqual(K.stepHorizontal({ column: "chat", agentSection: "activity", projectSection: "projects", delta: 1 }), { column: "projects", section: "" });
	assert.deepEqual(K.stepHorizontal({ column: "projects", agentSection: "activity", projectSection: "agenda", delta: 1 }), { column: "open", section: "" });
	assert.deepEqual(K.stepHorizontal({ column: "projects", agentSection: "activity", projectSection: "tasks", delta: -1 }), { column: "chat", section: "" });

	// Org-style sibling heading jump ([ / ]) across collapsible agenda days, agent activity sections, and scrollable sheets.
	const ag = K.deskItems({
		sections: [
			{ id: "overdue", rows: [{ title: "O1" }, { title: "O2" }] },
			{ id: "today", rows: [{ title: "T1" }, { title: "T2" }, { title: "T3" }] },
			{ id: "tomorrow", rows: [{ title: "M1" }] },
		],
	});
	assert.equal(ag[K.stepGroup(ag, 0, 1)].key, "today#0", "Overdue -> Today's first row");
	assert.equal(ag[K.stepGroup(ag, 3, 1)].key, "tomorrow#0", "mid-Today -> Tomorrow");
	assert.equal(ag[K.stepGroup(ag, 5, 1)].key, "tomorrow#0", "clamps at the last section");
	assert.equal(ag[K.stepGroup(ag, 4, -1)].key, "overdue#0", "mid-Today -> Overdue");
	assert.equal(ag[K.stepGroup(ag, 2, -1)].key, "overdue#0", "Today's first row -> Overdue");
	const flat = [{ group: "clankers" }, { group: "clankers" }, { group: "clankers" }];
	assert.equal(K.stepGroup(flat, 1, 1), 1, "flat list without sections is a no-op");
	assert.equal(K.stepGroup(flat, 1, -1), 1, "flat list without sections is a no-op");
	assert.equal(K.stepSectionY([0, 200, 520], 0, 1, 600), 200);
	assert.equal(K.stepSectionY([0, 200, 520], 200, 1, 600), 520);
	assert.equal(K.stepSectionY([0, 200, 520], 520, -1, 600), 200);
	assert.equal(K.stepSectionY([0, 200, 520], 200, -1, 600), 0);

	// Org-style Tab visibility cycle (repeat Tab expands/collapses all; Shift+Tab cycles globally).
	const ids = ["WORK", "LOOK", "HOLD", "TODO"];
	const def = s => s === "WORK";
	// Starting from WORK open, rest closed: Tab on WORK -> closes WORK (all closed) -> Tab expands all -> Tab collapses all.
	const c1 = K.cycleSections(ids, {}, def, "WORK", null, false);
	assert.deepEqual(c1.openMap, { WORK: false, LOOK: false, HOLD: false, TODO: false });
	const c2 = K.cycleSections(ids, c1.openMap, def, "WORK", c1.nextCycle, false);
	assert.deepEqual(c2.openMap, { WORK: true, LOOK: true, HOLD: true, TODO: true });
	const c3 = K.cycleSections(ids, c2.openMap, def, "WORK", c2.nextCycle, false);
	assert.deepEqual(c3.openMap, { WORK: false, LOOK: false, HOLD: false, TODO: false });
	// Starting from closed LOOK: Tab opens LOOK -> Tab expands all -> Tab collapses all.
	const e1 = K.cycleSections(ids, {}, def, "LOOK", null, false);
	assert.deepEqual(e1.openMap, { WORK: true, LOOK: true, HOLD: false, TODO: false });
	const e2 = K.cycleSections(ids, e1.openMap, def, "LOOK", e1.nextCycle, false);
	assert.deepEqual(e2.openMap, { WORK: true, LOOK: true, HOLD: true, TODO: true });
	// Starting from all open (Agenda): Tab closes today -> Tab collapses all -> Tab expands all.
	const aIds = ["overdue", "today", "tomorrow"];
	const a1 = K.cycleSections(aIds, {}, () => true, "today", null, false);
	assert.deepEqual(a1.openMap, { overdue: true, today: false, tomorrow: true });
	const a2 = K.cycleSections(aIds, a1.openMap, () => true, "today", a1.nextCycle, false);
	assert.deepEqual(a2.openMap, { overdue: false, today: false, tomorrow: false });
	const a3 = K.cycleSections(aIds, a2.openMap, () => true, "today", a2.nextCycle, false);
	assert.deepEqual(a3.openMap, { overdue: true, today: true, tomorrow: true });
	// Shift+Tab cycles global visibility immediately.
	const g1 = K.cycleSections(ids, {}, def, "WORK", null, true);
	assert.deepEqual(g1.openMap, { WORK: true, LOOK: true, HOLD: true, TODO: true });
	const g2 = K.cycleSections(ids, g1.openMap, def, "WORK", g1.nextCycle, true);
	assert.deepEqual(g2.openMap, { WORK: false, LOOK: false, HOLD: false, TODO: false });
});

test("Avy/Vimium hint mode labels, prefix matching, and shown/user media extraction (keys.mjs)", async () => {
	const K = await import(new URL("../desktop/keys.mjs", import.meta.url));
	assert.deepEqual(K.hintLabels(0), []);
	assert.deepEqual(K.hintLabels(4), ["a", "s", "d", "f"]);
	const big = K.hintLabels(30);
	assert.equal(big.length, 30);
	assert.equal(new Set(big).size, 30);
	assert.equal(big[0].length, 2);

	const hints = [{ code: "a", id: 1 }, { code: "sa", id: 2 }, { code: "sd", id: 3 }];
	assert.deepEqual(K.matchHint(hints, "a"), { kind: "exact", hint: hints[0] });
	assert.equal(K.matchHint(hints, "s").kind, "prefix");
	assert.equal(K.matchHint(hints, "s").remaining.length, 2);
	assert.deepEqual(K.matchHint(hints, "sd"), { kind: "exact", hint: hints[2] });
	assert.deepEqual(K.matchHint(hints, "z"), { kind: "none" });

	// m hints (Meow's m selects); f and b went to forward and back (Jon, 2026-12-11).
	assert.deepEqual(K.dispatchNormalKey({ text: "m" }, { surface: "window", column: "chat" }), { action: "hint" });
	for (const column of ["chat", "agents", "projects"]) {
		assert.deepEqual(K.dispatchNormalKey({ text: "b" }, { surface: "window", column }), { action: "history", delta: -1 });
		assert.deepEqual(K.dispatchNormalKey({ text: "f" }, { surface: "overlay", column }), { action: "history", delta: 1 });
	}
	assert.deepEqual(K.terminalKey({ text: "b" }), { action: "history", delta: -1 });
	assert.deepEqual(K.terminalKey({ text: "f" }), { action: "history", delta: 1 });
	assert.equal(K.terminalKey({ text: "f", alt: true }), null);

	const panel = {
		id: "p9",
		elements: [
			{ kind: "user", item: { id: "m42" }, pictures: 1, files: [{ n: 0, name: "plan.pdf", preview: "pdf", expired: false }] },
			{ kind: "shown", files: [{ id: "s7", n: 0, name: "shot.png", preview: "picture" }] },
			{ kind: "june", artifact: { title: "script.sh", language: "bash", text: "echo hi", lines: null } },
		],
	};
	const acts = K.panelActions(panel, "http://127.0.0.1:4242/a/");
	assert.equal(acts.length, 4);
	assert.equal(acts[0].item.url, "http://127.0.0.1:4242/a/m42/0");
	assert.equal(acts[1].item.url, "http://127.0.0.1:4242/a/m42/file/0");
	assert.equal(acts[2].item.url, "http://127.0.0.1:4242/a/s7/file/0");
	assert.equal(acts[3].item.kind, "artifact");
	assert.equal(acts[3].item.text, "echo hi");
});

test("boards and Terminal use one workspace to fetch headings", async () => {
	const qml = await readFile(new URL("../desktop/StripWindow.qml", import.meta.url), "utf8");
	// Each board's own block, by counting its braces.
	const boards = [];
	for (const m of qml.matchAll(/\b(?:AgentsBoard|ProjectsBoard|TerminalOverlay) \{/g)) {
		let depth = 0, end = m.index;
		for (let i = m.index; i < qml.length; i++) {
			if (qml[i] === "{") depth++;
			else if (qml[i] === "}" && --depth === 0) { end = i + 1; break; }
		}
		boards.push(qml.slice(m.index, end));
	}
	assert.equal(boards.length, 6, "four boards and two terminal surfaces");
	const workspace = /TaskWorkspace \{\s+id: (\w+)/.exec(qml)?.[1];
	assert.ok(workspace);
	for (const b of boards) assert.equal(/workspace: (\w+)/.exec(b)?.[1], workspace);
	assert.match(qml, /TaskWorkspace \{[^}]*shell: (?:root|win\.shell)\n/);
	const page = await readFile(new URL("../desktop/OpenTask.qml", import.meta.url), "utf8");
	assert.match(page, /heading: threads\.headings\[/);
	assert.match(page, /onWantHeading: key => threads\.fetchHeading\(key\)/);
});

test("the terminal switcher lists the board's agents as the phone does: working, blocked, then the most recently changed", async () => {
	const { terminalAgents, isTarget, ago, terminalOrder } = await import("../desktop/terminal.mjs");
	const board = {
		workers: [
			{ host: "kit", terminal: "t8", agent: "pi", status: "done", changedAt: 3000, cwd: "/home/jon/src/suderman/june/" },
			{ host: "cog", terminal: "t2", agent: "claude", rosterAgent: "null", status: "blocked", changedAt: 1000, herdrLink: "herdr:cog/claude:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa@t2", session: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" },
			{ host: "kit", terminal: "t12z", agent: "codex", status: "working", changedAt: 500 },
			{ host: "kit", terminal: "t8t", agent: "pi", status: "done", changedAt: 3000 },
			{ host: "", terminal: "t1", agent: "pi" },
			{ terminal: "t3" },
		],
	};
	const agents = terminalAgents(board);
	assert.deepEqual(agents.map((a) => `${a.target.host}/${a.target.terminal}`), ["kit/t12z", "cog/t2", "kit/t8t", "kit/t8"]);
	assert.deepEqual([agents[1].name, agents[1].detail, agents[1].target.link], ["Null", "claude · cog/t2", board.workers[1].herdrLink]);
	assert.deepEqual([agents[3].name, agents[3].detail, agents[3].folder], ["Pi", "kit/t8", "june"]);
	assert.ok(terminalOrder("t12z") > terminalOrder("t8t") && terminalOrder("t8t") > terminalOrder("t8"));
	assert.deepEqual(terminalAgents(null), []);
	// As QML can hand it over: a list-like that is not an Array.
	const listLike = { length: board.workers.length, ...Object.fromEntries(board.workers.map((w, i) => [i, w])) };
	assert.equal(terminalAgents({ workers: listLike }).length, 4);
	// A herdr: link finds its agent by session, even with another pane suffix; an address by host and terminal.
	assert.ok(isTarget(agents[1], { link: "herdr:cog/claude:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa@t9" }));
	assert.ok(isTarget(agents[3], { host: "kit", terminal: "t8" }));
	assert.ok(!isTarget(agents[3], { host: "cog", terminal: "t8" }));
	assert.equal(ago(0, 10_000), "");
	assert.deepEqual([ago(5_000, 30_000), ago(0.5, 300_001), ago(1, 7_200_001), ago(1, 172_800_001)], ["now", "5 min", "2 h", "2 d"]);
});

test("juneOscReader parses leave and preview OSC 6973 commands across chunk splits", async () => {
	const { juneOscReader } = await import("../desktop/terminal.mjs");
	const enc = (s) => new TextEncoder().encode(s);
	const read = juneOscReader();
	assert.deepEqual(read(enc("hello\x1b]6973;leave\x07world")), [{ kind: "leave" }]);
	const split = "\x1b]6973;preview;%2Ftmp%2Fmy%20shot.png\x07";
	assert.deepEqual(read(enc(split.slice(0, 12))), []);
	assert.deepEqual(read(enc(split.slice(12))), [{ kind: "preview", host: "", path: "/tmp/my shot.png" }]);
	assert.deepEqual(read(enc("\x1b]6973;preview;@kit:%2Fhome%2Fjon%2FPictures%2Fa.jpg\x1b\\")), [
		{ kind: "preview", host: "kit", path: "/home/jon/Pictures/a.jpg" },
	]);
	assert.deepEqual(read(enc("\x1b]6973;evidence;42;%2Fhome%2Fjon%2F.local%2Fshare%2Frecall%2Ftelegram%2Fdata%2Fnormalized%2F2026%2F2026-12-18.jsonl\x07")), [
		{ kind: "evidence", line: 42, path: "/home/jon/.local/share/recall/telegram/data/normalized/2026/2026-12-18.jsonl" },
	]);
});

test("the terminal's heads follow the latest-first picker and keep the floor's marks", async () => {
	const { terminalAgents, floorAgents, pickAgents, endWarning } = await import("../desktop/terminal.mjs");
	const board = {
		workers: [
			{ host: "kit", terminal: "t1", agent: "pi", status: "done", changedAt: 9000 },
			{ host: "kit", terminal: "t2", agent: "claude", status: "working", changedAt: 100, taskKey: "id:w" },
			{ host: "cog", terminal: "t3", agent: "claude", status: "blocked", changedAt: 50 },
			{ host: "cog", terminal: "t4", agent: "codex", status: "done", changedAt: 8000, taskKey: "id:ask" },
			{ host: "bot", terminal: "t5", agent: "pi", status: "done", changedAt: 7000 },
		],
	};
	const floor = {
		needs: [
			{ key: "blocked|cog|t3", kind: "blocked", mark: "!", harness: "claude", state: "", title: "an agent" },
			{ key: "asks|id:ask", kind: "asks", task: "id:ask", mark: "?", harness: "codex", state: "LOOK", title: "Pick a name" },
		],
		working: [{ key: "kit|t2", task: "id:w", harness: "claude", state: "WORK", title: "Fix the stream", project: "june" }],
		// QML hands lists over as list-likes.
		idle: { length: 1, 0: { key: "kit|t1", harness: "pi", state: "" } },
	};
	const heads = floorAgents(terminalAgents(board), floor);
	const order = pickAgents(terminalAgents(board), "").map((a) => a.target.terminal);
	assert.deepEqual(order, ["t1", "t4", "t5", "t2", "t3"]);
	assert.deepEqual(heads.map((a) => a.target.terminal), order);
	assert.deepEqual(heads.map((a) => a.mood), ["rest", "alert", "rest", "work", "alert"]);
	assert.deepEqual(heads.map((a) => a.mark), ["", "?", "", "", "!"]);
	// A push ends a session at once only when it rests, waits on nothing and has a task to find it by.
	const why = (a) => endWarning(a);
	assert.deepEqual(heads.map(why), [
		"It has no task, so its conversation will be harder to find again.", "It is waiting on you.",
		"It has no task, so its conversation will be harder to find again.", "It is at work.",
		"It is waiting on you. It has no task, so its conversation will be harder to find again.",
	]);
	const resting = { key: "cog|t4", harness: "codex", state: "LOOK" };
	const t4 = (needs) => floorAgents(terminalAgents(board), { needs, idle: [resting] }).find((a) => a.target.terminal === "t4");
	assert.deepEqual([why(t4([])), why(t4([{ key: "review|id:ask", kind: "review", task: "id:ask", mark: "?" }]))], ["", ""], "a report to read is no question");
	assert.equal(why(t4(floor.needs)), "It is waiting on you.", "listed at rest, with its task's question open");
	assert.match(why(null), /no task/);
	assert.deepEqual([heads[3].harness, heads[3].state, heads[3].taskTitle, heads[3].project], ["claude", "WORK", "Fix the stream", "june"]);
	assert.deepEqual([heads[1].state, heads[1].taskTitle], ["LOOK", "Pick a name"]);
	assert.deepEqual([heads[2].harness, heads[2].taskTitle], ["other", ""]);
	assert.deepEqual(floorAgents(terminalAgents(board), null).map((a) => a.target.terminal), order);
});

test("recent files are named, found and headed by the day, and open from where the daemon serves them", async () => {
	const { fileRef, fileKey, fileItem, matchingFiles, seenDay } = await import("../desktop/files.mjs");
	const kit = { kind: "pdf", url: "https://june.test/media/k/kit/%2Ftmp%2Fseat%20plan.pdf", name: "seat plan.pdf" };
	assert.deepEqual(fileRef(kit), { kind: "media", key: "media:kit:/tmp/seat plan.pdf", mediaKind: "pdf", host: "kit", path: "/tmp/seat plan.pdf", name: "seat plan.pdf" });
	assert.deepEqual(fileRef({ url: "https://june.test/attached/k/42/file/0", name: "" }), { kind: "media", key: "media:att:42/file/0", mediaKind: "picture", path: "42/file/0", name: "42/file/0" });
	assert.equal(fileRef({ kind: "evidence", url: "https://june.test/evidence/k/7/chat%2Fa.jsonl" }).key, "evidence:7:chat/a.jsonl");
	assert.deepEqual([null, { url: "data:image/png;base64,AA" }, { url: "https://example.test/a.png" }, { ...kit, terminalKey: "t1" }].map(fileRef), [null, null, null, null], "nothing of a picture only this device has");
	assert.deepEqual([fileKey(kit), fileKey({ url: "x", terminalKey: "t1" }), fileKey({ url: "data:x" })], ["media:kit:/tmp/seat plan.pdf", "terminal:t1", "media:data:x"]);

	const files = [
		{ key: "a", kind: "pdf", host: "kit", path: "/tmp/seat plan.pdf", name: "seat plan.pdf", from: "Draw the hall" },
		{ key: "b", kind: "picture", path: "42/file/0", name: "kite.jpg" },
	];
	assert.deepEqual(fileItem(files[0], "https://june.test/media/k/", "https://june.test/attached/k/"), { ...kit, from: "Draw the hall" });
	assert.equal(fileItem(files[1], "", "https://june.test/attached/k/").url, "https://june.test/attached/k/42/file/0");
	assert.deepEqual([fileItem(files[0], "", "").url, fileItem(files[1], "", "").url], ["", ""]);
	assert.deepEqual([matchingFiles(files, "HALL seat").map((f) => f.key), matchingFiles(files, "kite").map((f) => f.key), matchingFiles(files, " ").length, matchingFiles(undefined, "x")], [["a"], ["b"], 2, []]);
	const at = (day, hour) => new Date(2027, 0, day, hour).getTime();
	assert.deepEqual([seenDay(at(8, 1), at(8, 9)), seenDay(at(7, 23), at(8, 0)), seenDay(at(4, 12), at(8, 9))], ["today", "yesterday", "monday"]);
});

test("the terminal page's list goes by what each session needs, and its head counts them", async () => {
	const { terminalGroups, inGroups, terminalTally, matching, matchingBuffers, fewBuffers, fewSessions } = await import("../desktop/terminal.mjs");
	const agents = [
		{ name: "Pi", mood: "rest", mark: "" }, { name: "Pax", mood: "work", mark: "" }, { name: "Fuss", mood: "alert", mark: "?" },
		{ name: "Neon", mood: "work", mark: "" }, { name: "Biggs", mood: "rest", mark: "!" },
	];
	assert.deepEqual(terminalGroups(agents).map((g) => [g.title, g.agents.map((a) => a.name)]), [["Needs you", ["Fuss", "Biggs"]], ["At work", ["Pax", "Neon"]], ["Resting", ["Pi"]]], "one marked ! needs the user wherever the floor has it");
	assert.deepEqual(inGroups(agents).map((a) => a.name), ["Fuss", "Biggs", "Pax", "Neon", "Pi"], "the order [ and ] and the digits take");
	// The few that the terminal's icon lists when held: the same order, and what each is on and how it stands.
	const now = 10 * 3600_000;
	assert.deepEqual(fewSessions([{ ...agents[0], title: "π - jon", changedAt: now - 3 * 3600_000 }, { ...agents[1], taskTitle: "Show the quota", title: "x", changedAt: now - 300_000 }, { ...agents[2], folder: "june" }, agents[4]], now, 4).map((f) => [f.title, f.detail, f.agent.name === f.title]),
		[["Fuss", "june · asks", true], ["Biggs", "no task · stuck", true], ["Pax", "Show the quota · 5 min", true], ["Pi", "π - jon · 3 h", true]]);
	assert.equal(fewSessions(agents, now, 2).length, 2);
	assert.deepEqual(fewSessions([], now), []);
	assert.equal(terminalTally(terminalGroups(agents)), "2 need you, 2 at work");
	assert.equal(terminalTally(terminalGroups([agents[2]])), "1 needs you");
	assert.equal(terminalTally(terminalGroups([agents[0]])), "1 resting");
	assert.deepEqual([terminalGroups([]), terminalGroups(null), terminalTally([])], [[], [], ""]);
	assert.deepEqual(matching(agents, "p").map((a) => a.name), ["Pi", "Pax"], "a search keeps the order");
	// The first few keep their order whichever is on show, which is always among them.
	const shows = (n) => fewBuffers([0, 1, 2, 3].map((i) => ({ name: i, current: i === n })), 2).map((b) => b.name);
	assert.deepEqual([shows(0), shows(1), shows(3)], [[0, 1], [0, 1], [0, 1, 3]]);
	const buffers = [{ name: "house.org", file: "~/org/house.org" }, { name: "*Help*", file: "" }];
	assert.deepEqual([matchingBuffers(buffers, "ORG house").length, matchingBuffers(buffers, "help").length, matchingBuffers(buffers, "").length, matchingBuffers(undefined, "x").length], [1, 1, 2, 0]);
});

test("the terminal's session picker filters by words and puts the latest first", async () => {
	const { pickAgents } = await import("../desktop/terminal.mjs");
	const agents = [
		{ name: "Pax", detail: "claude · kit/t2", folder: "june", title: "Typecheck", taskTitle: "Show the AGY quota", project: "june", changedAt: 100 },
		{ name: "Agy", detail: "kit/t2p", folder: "recall", title: "", taskTitle: "", project: "", changedAt: 300 },
		{ name: "Biggs", detail: "codex · kit/t4", folder: "herdr-app", title: "Drop the patch", taskTitle: "", project: "", changedAt: 200 },
	];
	assert.deepEqual(pickAgents(agents, "").map((a) => a.name), ["Agy", "Biggs", "Pax"], "no words: all of them, latest first");
	assert.deepEqual(pickAgents(agents, "agy").map((a) => a.name), ["Agy", "Pax"], "by name, or by the words of a task");
	assert.deepEqual(pickAgents(agents, "KIT codex").map((a) => a.name), ["Biggs"], "every word, ignoring case");
	assert.deepEqual(pickAgents(agents, "nothing here"), []);
});

test("Ctrl+click finds the link in what it clicked", async () => {
	const { linkIn } = await import("../desktop/terminal.mjs");
	assert.equal(linkIn("https://example.com/a?b=1."), "https://example.com/a?b=1");
	assert.equal(linkIn("(see https://en.wikipedia.org/wiki/Foo_(bar))"), "https://en.wikipedia.org/wiki/Foo_(bar)");
	assert.equal(linkIn("[docs](https://example.com/docs)"), "https://example.com/docs");
	assert.equal(linkIn("herdr:kit/claude:01a1b773-ab2d-7241-b463-6da5ad4d8827@t2q,"), "herdr:kit/claude:01a1b773-ab2d-7241-b463-6da5ad4d8827@t2q");
	assert.equal(linkIn("june:at/42"), "june:at/42");
	assert.equal(linkIn("/home/jon/src/suderman/june/desktop/shell.qml:232:5"), "file:/home/jon/src/suderman/june/desktop/shell.qml");
	assert.equal(linkIn("~/org/projects/june/june.org."), "file:~/org/projects/june/june.org");
	assert.equal(linkIn("`~/src/x.ts`"), "file:~/src/x.ts");
	// A run of text ends at a space; a heading with spaces arrives whole only as an OSC 8 hyperlink.
	assert.equal(linkIn("file:~/org/todo.org::*Call"), "file:~/org/todo.org::*Call");
	assert.equal(linkIn("hello"), null);
	assert.equal(linkIn("/"), null);
	assert.equal(linkIn("ftp://x"), null);
	assert.equal(linkIn(""), null);
});

test("the phone's bundle has the shared code its floor, June's rail and the terminal's heads call", async () => {
	const phone = await import("../android/js/june.mjs");
	for (const [ns, fn] of [["board", "agentsView"], ["board", "floorFind"], ["heading", "orgRows"], ["page", "rail"], ["terminal", "terminalAgents"], ["terminal", "floorAgents"], ["terminal", "endWarning"]]) {
		assert.equal(typeof phone[ns]?.[fn], "function", `${ns}.${fn}`);
	}
});

test("the terminal's NORMAL keys are June's until i or a, and h and l stop at the ends", async () => {
	const K = await import("../desktop/keys.mjs");
	const k = (text, more) => K.terminalKey(Object.assign({ text, key: "", shift: false, ctrl: false, alt: false }, more));
	assert.deepEqual(k("i"), { action: "compose" });
	assert.deepEqual(k("A"), { action: "type" });
	assert.deepEqual(k("a", { shift: true }), { action: "type" }, "Shift+a is A");
	assert.deepEqual(k("l"), { action: "move", delta: 1 });
	assert.deepEqual(k("", { key: "Escape", shift: true }), { action: "programEscape" }, "Shift+Esc is the program's Escape");
	assert.deepEqual(k("", { key: "Escape" }), { action: "noop" });
	assert.deepEqual(k("j"), { action: "scroll", rows: 3 });
	assert.deepEqual(k("]"), { action: "session", delta: 1 });
	assert.deepEqual(k("/"), { action: "pick" });
	assert.deepEqual(k("", { key: "Return" }), { action: "task" });
	assert.deepEqual(k("2"), { action: "head", n: 2 });
	assert.equal(k("c", { ctrl: true }), null, "Ctrl and Alt keys are not June's here");
	assert.equal(k("y"), null);
	assert.deepEqual([k("w"), k("x")], [{ action: "away" }, { action: "end" }]);
	assert.deepEqual(K.stepHorizontal({ column: "terminal", delta: 1 }), { column: "agents", section: "" }, "l from the terminal lands on the floor at its lens");
	assert.deepEqual(K.stepHorizontal({ column: "terminal", delta: -1 }), { column: "terminal", section: "" });
	assert.deepEqual(K.stepHorizontal({ column: "open", delta: -1 }), { column: "projects", section: "" });
	assert.deepEqual(K.stepHorizontal({ column: "editor", delta: 1 }), { column: "agents", section: "" }, "June's Emacs is the terminal page's");
	assert.equal(K.helpSections("window", "terminal", "")[0].title, "Terminal · NORMAL");
});

// Clankers in the comic (desktop/clankers.mjs): a worker's own headline brings its clanker into the panel June answers in.
const worker = (id, text = "Docs tidied.", harness = "pi", signal = "LOOK") => ({ kind: "worker", id, text, harness, title: "Tidy the docs", signal });
const CLANKERS = mergeClankers([readClankers(manifest, "file:///set/")]);
const PERSONAL_CLANKERS = { clankers: {
	size: [1024, 1024],
	facing: "left",
	states: { reporting: { eye: [0.42, 0.35], body: [0.26, 0.21, 0.47, 0.51] } },
	harnesses: {
		generic: { reporting: { file: "generic/reporting.png" } },
		pi: { reporting: { file: "pi/reporting.png" } },
		pax: { idle: { file: "pax/idle.png" } },
	},
} };

test("a worker's headline opens its own panel, its clanker's state from the task's signal, and June's answer joins it", () => {
	const strip = panels([user("1"), june("2"), worker("3#w0", "Build fixed.", "claude-code", "DONE"), june("4", "Well done.")]);
	assert.equal(strip.length, 2);
	assert.deepEqual(strip[1].elements.map((e) => e.kind), ["worker", "june"]);
	const [said] = strip[1].elements;
	assert.deepEqual([said.text, said.harness, said.state], ["Build fixed.", "claude", "proud"], "exactly its words; claude-code is claude");
	assert.deepEqual(["LOOK", "DONE", "HOLD", "asks", "blocked", "?"].map(clankerState), ["reporting", "proud", "sheepish", "asking", "alarmed", "idle"]);
	assert.deepEqual(panels([worker("1#w0"), worker("1#w1", "B waits.")]).map((p) => p.elements.length), [1, 1], "a clanker to a panel");
	assert.deepEqual(consoleLines(strip[1])[0], { kind: "worker", prefix: "claude:", text: "Build fixed.", colour: clankerColours("claude").eye });
});

test("the base set has every clanker state for the gray generic set and every harness June can start, one shape for all", () => {
	for (const name of ["generic", ...LAUNCHABLE_HARNESSES]) for (const state of Object.keys(CLANKER_STATES)) assert.ok(CLANKERS.harnesses[name][state], `${name} ${state}`);
	for (const state of Object.keys(CLANKER_STATES)) assert.ok(manifest.clankers.states[state], `${state} geometry`);
	assert.equal(clankerArt(CLANKERS, "pi", "proud").url, "file:///set/clankers/pi/proud.svg");
	assert.deepEqual(clankerArt(CLANKERS, "pi", "proud").marks, ["sparkle"]);
	assert.equal(clankerArt(CLANKERS, "", "reporting").harness, "generic", "no Herdr link: the generic clanker");
	assert.equal(clankerArt(CLANKERS, "hermes", "reporting").url, "file:///set/clankers/generic/reporting.svg", "a harness without art: generic");
	assert.equal(clankerArt(CLANKERS, "opencode", "reporting").url, "file:///set/clankers/generic/reporting.svg", "a retired harness: generic");
	assert.equal(clankerArt(null, "pi", "idle"), null);
});

test("a clanker's selected image keeps its source's facing, size and geometry", () => {
	const personal = readClankers(PERSONAL_CLANKERS, "mine/");
	const base = readClankers(manifest, "base/");
	const mixed = mergeClankers([personal, base]);
	for (const [design, state, url, source] of [
		["pi", "reporting", "mine/pi/reporting.png", PERSONAL_CLANKERS.clankers],
		["pi", "working", "base/clankers/pi/working.svg", manifest.clankers],
		["agy", "reporting", "base/clankers/agy/reporting.svg", manifest.clankers],
		["pax", "reporting", "mine/generic/reporting.png", PERSONAL_CLANKERS.clankers],
		["pax", "idle", "mine/pax/idle.png", PERSONAL_CLANKERS.clankers],
	]) {
		const art = clankerArt(mixed, design, state);
		const { eye = [0.5, 0.44], body = [0.2, 0.18, 0.6, 0.6] } = source.states[state] ?? {};
		assert.deepEqual([art.url, art.facing, art.size, art.eye, art.body], [url, source.facing, source.size, eye, body], `${design} ${state}`);
	}
	const minimal = readClankers({ clankers: { harnesses: { pi: { idle: { file: "idle.png" } } } } }, "older/");
	const idle = clankerArt(mergeClankers([minimal, personal, base]), "pi", "unknown");
	assert.deepEqual([idle.url, idle.state, idle.facing, idle.size, idle.eye, idle.body], [
		"older/idle.png", "idle", "right", [400, 400], [0.5, 0.44], [0.2, 0.18, 0.6, 0.6],
	]);
	assert.equal(clankerArt(mergeClankers([base, personal]), "pi", "reporting").url, "base/clankers/pi/reporting.svg");
});

test("the boards' small clanker is the painted one for its harness, mood, arms and the way it faces, or none", () => {
	const set = readClankers({ clankers: { small: { pi: "clankers/pi/small", generic: "clankers/generic/small" }, harnesses: {} } }, "mine/");
	const all = mergeClankers([set, readClankers(manifest, "base/")]);
	assert.equal(smallClanker(all, "pi", "work", false, 1), "mine/clankers/pi/small-work-right.webp");
	assert.equal(smallClanker(all, "pi", "alert", true, -1), "mine/clankers/pi/small-alert-arms-left.webp");
	assert.equal(smallClanker(all, "other", "", false, -1), "mine/clankers/generic/small-work-left.webp", "without its own, the gray one; no mood is at work");
	assert.equal(smallClanker(CLANKERS, "pi", "work", false, 1), "", "the base set has none: the client draws its own");
	assert.equal(smallClanker(null, "pi", "work", false, 1), "");
});

test("a small clanker goes from any pose to any other through its set's own drawings, never as paper", () => {
	const set = (small, turns, moves, base) => readClankers({ clankers: { small, turns, moves, harnesses: {} } }, base);
	const all = mergeClankers([set({ pi: "pi/simple", generic: "generic/simple" }, { pi: [17, 11], generic: [17, 11] }, { pi: 13, generic: 13 }, "mine/"), set({ pi: "pi/small", claude: "claude/small" }, { pi: [5, 5] }, undefined, "older/")]);
	const names = (arms, at, to, kind = "pi") => clankerRoute(all, kind, arms, at, to)?.map((m) => `${m.url.split("/").at(-1).slice(7, -5)}${m.from < m.to ? "+" : "-"}`);
	assert.equal(clankerPose("alert", 1), "alert:0", "one that wants the user faces them");
	assert.equal(clankerPose("rest", 1), "rest:-1", "one asleep has one side");
	assert.deepEqual(names(false, "work:-1", "work:1"), ["work-turn+"]);
	assert.deepEqual(names(true, "work:1", "work:-1"), ["work-arms-turn-"], "back is the same strip backward");
	// Every pose can be reached from every other, each move beginning where the one before it ended.
	const poses = ["work:-1", "work:0", "work:1", "rest:-1", "rest:0", "alert:0"];
	for (const kind of ["pi", "other"]) for (const arms of [false, true]) for (const at of poses) for (const to of poses) {
		const route = clankerRoute(all, kind, arms, at, to);
		if (at === to) { assert.deepEqual(route, []); continue; }
		assert.ok(route?.length, `${at} to ${to}`);
		let here = at;
		for (const m of route) { assert.equal(m.start, here, `${at} to ${to}`); here = m.end; }
		assert.equal(here, to);
	}
	// Turned back halfway, it goes back the way it came from the drawing it is at.
	const half = clankerRoute(all, "pi", false, "work:-1", "work:1")[0];
	const back = clankerRoute(all, "pi", false, { move: half, turn: 0.4 }, "work:-1");
	assert.equal(back.length, 1);
	assert.equal(back[0].url, half.url);
	assert.deepEqual([back[0].from, back[0].to], [0.4, 0]);
	// Without the drawings for it, no way: the client changes the picture, and squeezes nothing.
	assert.equal(clankerRoute(all, "claude", false, "work:-1", "work:1"), null);
	assert.equal(clankerRoute(null, "pi", false, "work:-1", "work:1"), null);
	const old = mergeClankers([set({ pi: "pi/simple" }, { pi: [17, 11] }, undefined, "mine/")]);
	assert.equal(clankerRoute(old, "pi", false, "work:-1", "work:1").length, 1, "a set from before the moves still turns");
	assert.equal(clankerRoute(old, "pi", false, "work:-1", "alert:0"), null);
	assert.equal(smallClanker(all, "pi", "alert", false, 0), "mine/pi/simple-alert-front.webp");
	assert.equal(smallClanker(all, "claude", "work", false, 0), "older/claude/small-work-left.webp", "drawn, but not from the front");
	const over = mergeClankers([set({ pi: "pi/simple" }, undefined, undefined, "mine/"), set({ pi: "pi/small" }, { pi: [5, 5] }, { pi: 13 }, "older/")]);
	assert.equal(clankerRoute(over, "pi", false, "work:-1", "work:1"), null, "another set's turn does not go with this one's drawing");
});

test("a worker's clanker hovers clear of June and the words, facing her, its balloon's tail at its eye, at desktop and phone widths", () => {
	for (const width of [900, 600, 360]) for (const side of ["left", "right"]) {
		const companion = clankerArt(CLANKERS, "pi", "reporting");
		const m = metrics(width);
		const sizes = [{ kind: "worker", w: Math.min(320, m.workerWidth), h: 84 }, { kind: "june", w: 300, h: 90 }];
		const l = plan({ width, side, pose: pose("idle-attentive"), elements: sizes, companion });
		const c = l.companion;
		const at = `${width} ${side}`;
		assert.ok(c, at);
		const square = { x: c.x, y: c.y, w: c.size, h: c.size };
		assert.ok(inside(square, { x: 0, y: 0, w: width, h: l.height }), `${at}: inside the panel`);
		assert.ok(!overlaps(c.body, l.face), `${at}: clear of her face`);
		for (const e of l.elements) assert.ok(!overlaps(c.body, e), `${at}: clear of the words`);
		assert.equal(c.mirror, side === "left", `${at}: facing June`);
		assert.equal(c.eye.x > l.face.x + l.face.w / 2, side === "left", `${at}: on her open side`);
		const tail = l.elements[0].tail;
		assert.ok(tail, `${at}: the worker's balloon has a tail`);
		const tip = { x: l.elements[0].x + tail.tip.x, y: l.elements[0].y + tail.tip.y };
		assert.ok(Math.hypot(tip.x - c.eye.x, tip.y - c.eye.y) < Math.hypot(l.elements[0].x + l.elements[0].w / 2 - c.eye.x, l.elements[0].y + l.elements[0].h / 2 - c.eye.y), `${at}: toward its eye`);
		assert.ok(!overlaps({ x: tip.x - 1, y: tip.y - 1, w: 2, h: 2 }, c.body), `${at}: stopping short of its body`);
		const juneTail = l.elements[1].tail;
		if (juneTail) assert.ok(Math.hypot(l.elements[1].x + juneTail.tip.x - l.mouth.x, l.elements[1].y + juneTail.tip.y - l.mouth.y) < Math.hypot(l.elements[1].x + juneTail.tip.x - c.eye.x, l.elements[1].y + juneTail.tip.y - c.eye.y), `${at}: June's tail is hers`);
	}
	assert.equal(plan({ width: 900, side: "left", pose: pose("idle-attentive"), elements: [{ kind: "june", w: 300, h: 90 }] }).companion, null, "no worker, no clanker");
	for (const width of [900, 360]) {
		const bare = plan({ width, side: "left", pose: pose("idle-attentive"), elements: [{ kind: "worker", w: 300, h: 84 }, { kind: "june", w: 300, h: 90 }] });
		assert.equal(bare.companion, null, `${width}: no art, no clanker`);
		assert.equal(bare.elements[0].tail, undefined, `${width}: and no tail to nothing`);
	}
});

test("a worker's printout stretches out over June's head when the panel leaves room above it, and keeps to the words beside her face", () => {
	const companion = clankerArt(CLANKERS, "claude", "reporting");
	const lay = (width, side, between = true) => {
		const m = metrics(width);
		const sizes = [{ kind: "worker", w: m.workerWidth, h: 290, wide: { w: m.workerWide, h: 150 } }, ...(between ? [{ kind: "shown", w: 70, h: 80 }] : []), { kind: "june", w: m.textWidth, h: 370 }];
		return { m, l: plan({ width, side, pose: pose("idle-attentive"), elements: sizes, companion }) };
	};
	for (const side of ["left", "right"]) {
		const { m, l } = lay(587, side);
		const b = l.elements[0];
		assert.equal(b.w, m.workerWide, `${side}: wide over her head`);
		assert.equal(b.h, 150, `${side}: at its wide height`);
		assert.ok(b.y + b.h < l.face.y - l.face.h * 0.5, `${side}: above her hair`);
		assert.ok(b.x >= m.pad - 1 && b.x + b.w <= 587 - m.pad + 1, `${side}: inside the panel`);
		assert.ok(!overlaps(b, l.companion.body), `${side}: clear of its clanker`);
		assert.ok(b.tail, `${side}: its tail still at its clanker`);
	}
	for (const width of [826, 700]) {
		const { m, l } = lay(width, "left", false);
		assert.equal(l.elements[0].w, m.workerWidth, `${width}: her head beside it, it keeps to the words`);
		assert.equal(l.elements[0].h, 290);
	}
	const m = metrics(360);
	assert.equal(m.workerWide, m.workerWidth, "stacked, it already spans the panel");
});

test("a clanker's sound effect stays inside the panel and off its antenna's ball, even pushed in from the edge", () => {
	for (const [state, sound] of [["reporting", "BEEP"], ["proud", "DING!"], ["alarmed", "BZZT!"], ["sheepish", "whrrr…"]]) for (const width of [312, 360, 494, 620, 786, 843, 1000]) for (const side of ["left", "right"]) {
		const companion = Object.assign({}, clankerArt(CLANKERS, "claude", state), { sound });
		const m = metrics(width);
		const l = plan({ width, side, pose: pose("idle-attentive"), elements: [{ kind: "worker", w: m.workerWidth, h: 150 }, { kind: "june", w: m.textWidth, h: 300 }], companion });
		const c = l.companion;
		const s = c.sound;
		const half = sound.length * s.size * 0.27;
		const ball = { x: c.x + c.size * 0.5, y: c.y + c.size * 0.115, r: c.size * 0.045 };
		const at = `${state} ${width} ${side}`;
		assert.ok(!(Math.abs(s.x - ball.x) < half + ball.r && Math.abs(s.y - ball.y) < s.size / 2 + ball.r), `${at}: off the ball`);
		assert.ok(s.x - half >= 0 && s.x + half <= width && s.y - s.size / 2 >= 0, `${at}: inside the panel`);
		assert.ok(s.size >= 18, `${at}: still readable`);
	}
});

test("a pose made for a clanker answers only a panel a clanker joined, and there wins its face", () => {
	const pat = pose("warm-patting-clanker");
	assert.deepEqual(pat.companion, { x: 0.56, y: 0.431, w: 0.44, h: 0.338 });
	assert.equal(pat.gestures[0].name, "companion", "framing keeps its box in view");
	assert.equal(pat.gestures[0].primary, true);
	for (const seed of ["a", "b", "c", "d", "e"]) {
		assert.notEqual(choosePose(POSES, { expression: "warm" }, "", seed).id, "warm-patting-clanker", "never without a clanker");
		assert.equal(choosePose(POSES, { expression: "warm", companion: true }, "", seed).id, "warm-patting-clanker", "first with one");
		assert.equal(choosePose(POSES, { expression: "exasperated", companion: true }, "", seed).id, "exasperated-pointing-clanker");
	}
	assert.notEqual(choosePose(POSES, { pose: "warm-patting-clanker", expression: "warm" }).id, "warm-patting-clanker", "named without a clanker, another of its face");
	const report = [
		{ kind: "worker", id: "w#w0", text: "Docs tidied.", harness: "pi", title: "Docs", signal: "DONE" },
		{ kind: "assistant", id: "r", text: "Good work, little one.", streaming: false, answers: "follow", expression: "warm" },
	];
	assert.equal(composeStrip(panels(report), { running: false }, POSES, { sides: {}, poseIds: {}, livePoses: {} })[0].pose.id, "warm-patting-clanker", "a worker's panel");
	const chat = [user("u", "hi"), { ...june("r2", "Good to see you."), expression: "warm", pose: "warm-patting-clanker", side: "left" }];
	assert.notEqual(composeStrip(panels(chat), { running: false }, POSES, { sides: {}, poseIds: {}, livePoses: {} })[0].pose.id, "warm-patting-clanker", "not in a panel without one, even named");
});

test("a pose made for a clanker puts it in its box, facing June, the words clear of it and its balloon's tail at its eye", () => {
	const companion = clankerArt(CLANKERS, "pi", "proud");
	for (const id of ["warm-patting-clanker", "exasperated-pointing-clanker"]) for (const width of [360, 600, 900]) for (const side of ["left", "right"]) {
		const p = pose(id);
		const m = metrics(width);
		const sizes = [{ kind: "worker", w: Math.min(330, m.workerWidth), h: 90 }, { kind: "june", w: Math.min(300, m.textWidth), h: 110 }];
		const { layout: l } = panelLayout({ panel: { side, pose: p, elements: [{ kind: "worker" }, { kind: "june" }] }, width, sizes, companion });
		const c = l.companion;
		const at = `${id} ${width} ${side}`;
		assert.equal(c.posed, true, `${at}: posed`);
		const b = p.companion;
		const box = { x: l.art.x + (l.mirror ? 1 - b.x - b.w : b.x) * l.art.w, y: l.art.y + b.y * l.art.h, w: b.w * l.art.w, h: b.h * l.art.h };
		assert.ok(inside({ x: c.x, y: c.y, w: c.size, h: c.size }, { x: box.x - 1, y: box.y - 1, w: box.w + 2, h: box.h + 2 }), `${at}: in its box`);
		assert.ok(inside(c.body, { x: 0, y: 0, w: width, h: l.height }), `${at}: its body in the panel`);
		assert.ok(!overlaps(c.body, l.face), `${at}: clear of her face`);
		assert.ok(l.face.x >= 0 && l.face.x + l.face.w <= width, `${at}: her face in the panel`);
		const toward = c.eye.x > l.face.x + l.face.w / 2;
		assert.equal(toward, side === "left", `${at}: on her open side`);
		assert.equal(c.mirror, toward === (companion.facing !== "left"), `${at}: facing her`);
		for (const e of l.elements) assert.ok(!overlaps(c.body, e), `${at}: the words clear of it`);
		const tail = l.elements[0].tail;
		assert.ok(tail, `${at}: its balloon has a tail`);
		const tip = { x: l.elements[0].x + tail.tip.x, y: l.elements[0].y + tail.tip.y };
		assert.ok(Math.hypot(tip.x - c.eye.x, tip.y - c.eye.y) < Math.hypot(l.elements[0].x + l.elements[0].w / 2 - c.eye.x, l.elements[0].y + l.elements[0].h / 2 - c.eye.y), `${at}: toward its eye`);
	}
	// Its box out of view: the clanker keeps its usual slot.
	const lost = Object.assign({}, pose("warm-patting-clanker"), { companion: { x: 0.6, y: 0.95, w: 0.4, h: 0.05 }, gestures: [] });
	const l = plan({ width: 900, side: "left", pose: lost, elements: [{ kind: "worker", w: 300, h: 90 }, { kind: "june", w: 300, h: 110 }], companion });
	assert.equal(l.companion.posed, undefined);
	assert.equal(l.companion.size, metrics(900).companion);
});

test("the phone lays out the worker's clanker with its art's url", async () => {
	const phone = await import("../android/js/june.mjs?clankers");
	phone.setArt(manifest, null);
	const items = [worker("3#w0", "Build fixed.", "claude", "DONE"), june("4", "Well done.")];
	const [panel] = phone.panels(items, { running: false }, false);
	const sizes = panel.elements.map((e) => ({ kind: e.kind, w: 260, h: 80 }));
	const laid = phone.layout(panel, 360, sizes, Date.now(), -1, null, false);
	assert.equal(laid.companion.url, "clankers/claude/proud.svg");
	assert.ok(laid.elements[0].path.startsWith("M"), "an outline for the worker's balloon");
	assert.deepEqual(laid.companion.marks.map((mark) => mark.kind), ["sparkle"]);

	phone.setArt(manifest, PERSONAL_CLANKERS);
	for (const [harness, signal, url, facing] of [
		["pi", "LOOK", "daemon:pi/reporting.png", "left"],
		["pi", "WORK", "clankers/pi/working.svg", "right"],
		["agy", "LOOK", "clankers/agy/reporting.svg", "right"],
	]) {
		const [mixed] = phone.panels([worker("4#w0", "Docs tidied.", harness, signal), june("5", "Well done.")], { running: false }, false);
		for (const width of [900, 360]) for (const side of ["left", "right"]) {
			const result = phone.layout(Object.assign({}, mixed, { side }), width, sizes, 0, -1, null, false);
			assert.equal(result.companion.url, url);
			assert.equal(result.companion.mirror, side !== facing, `${harness} ${signal} at ${width} on the ${side}`);
		}
	}
});

test("terminal selection accepts a split OSC 52 clipboard write, never a query or another selection", async () => {
	const { clipboardReader } = await import("../desktop/terminal.mjs");
	const encoded = Buffer.from("two lines\n雪").toString("base64");
	for (const osc of [`\x1b]52;c;${encoded}\x07`, `\x1b]52;;${encoded}\x1b\\`]) {
		const frame = Buffer.from(`\x1b[0mtext${osc}`);
		for (let i = 0; i < frame.length; i++) {
			const read = clipboardReader();
			assert.equal(read(frame.subarray(0, i)), null);
			assert.equal(Buffer.from(read(frame.subarray(i))).toString(), encoded);
		}
	}
	for (const body of ["c;?", "p;YWJj", "c;", "c;!bad"]) {
		assert.equal(clipboardReader()(Buffer.from(`\x1b]52;${body}\x07`)).length, 0);
	}
});

test("the terminal's grid is as long as whole physical pixels allow, so it is never resampled", async () => {
	const { wholeLength } = await import("../desktop/terminal.mjs");
	assert.equal(wholeLength(1163.4, 1), 1163);
	assert.equal(wholeLength(1163, 2), 1163);
	assert.equal(wholeLength(1163, 1.15), 1160);
	assert.equal(wholeLength(811, 1.15), 800);
	assert.equal(wholeLength(1163, (4 / 3) * 1.15), 1155);
	// A ratio with no whole length near still gives one close to what was asked.
	assert.ok(wholeLength(1000, 1.2345) > 1000 - 24);
	assert.equal(wholeLength(-5, 1.15), 0);
});

test("a clanker's balloon is its own: zigzag and chamfered, its tail a kinked bolt to the tip, in its harness's colours", () => {
	const pointsOf = (d) => d.replace(/^M /, "").replace(/ Z$/, "").split(" L ").map((p) => p.split(" ").map(Number));
	const plain = pointsOf(clankerBalloonPath(300, 84, null));
	assert.ok(plain.every(([x, y]) => x >= 0 && x <= 300 && y >= 0 && y <= 84), "inside its box without a tail");
	assert.ok(plain.filter(([, y]) => y === 4).length > 10, "teeth along the top");
	for (const tail of [{ edge: "right", at: 40, base: 22, tip: { x: 340, y: 42 } }, { edge: "bottom", at: 150, base: 22, tip: { x: 170, y: 128 } }, { edge: "left", at: 30, base: 22, tip: { x: -36, y: 26 } }, { edge: "top", at: 240, base: 22, tip: { x: 236, y: -40 } }]) {
		const pts = pointsOf(clankerBalloonPath(300, 84, tail));
		assert.equal(pts.filter(([x, y]) => x === tail.tip.x && y === tail.tip.y).length, 1, `${tail.edge}: one tip`);
		assert.equal(pts.filter(([x, y]) => x < 0 || x > 300 || y < 0 || y > 84).length, 3, `${tail.edge}: only the bolt leaves the box`);
	}
	const light = clankerLook("pi", false);
	assert.notEqual(light.fill, clankerLook("claude", false).fill, "each harness its own screen");
	assert.equal(clankerLook("hermes", false).fill, clankerLook("", false).fill, "the rest gray");
	assert.equal(clankerLook("pi", true).ink, clankerColours("pi").neon, "neon: lettered in its light");
	const l = plan({ width: 900, side: "left", pose: pose("idle-attentive"), elements: [{ kind: "worker", w: 300, h: 84 }], companion: clankerArt(CLANKERS, "pi", "proud") });
	assert.equal(l.companion.sound.text, "DING!");
	assert.ok(l.companion.sound.x > l.companion.eye.x, "on its side away from June");
	assert.equal(clankerArt(CLANKERS, "pi", "alarmed").sound, "BZZT!");
});

test("in the light look a clanker's balloon is a printout: feed holes down both sides and green-bar stripes two lines deep, all inside it", () => {
	const paper = clankerPaper(260, 120, 15, 24);
	assert.ok(paper.holes.length >= 14 && paper.holes.every(({ x, y }) => (x === 8 || x === 252) && y >= 14 && y <= 108), "holes in both feed strips");
	assert.deepEqual(paper.stripes.map(({ y, h }) => [y, h]), [[5, 10], [63, 48]], "every other two lines from its words, clipped to the paper");
	assert.ok(paper.stripes.every(({ x, w }) => x === 16 && w === 228), "between the perforations");
	assert.match(paper.perforations, /^M 15\.5 5 L 15\.5 115 M 244\.5 5 L 244\.5 115$/);
	assert.deepEqual(clankerPaper(260, 120, 15, 0).stripes, [], "no stripes without a line height");
	assert.ok(clankerLook("pi", false).stripe, "paper in the light look");
	assert.equal(clankerLook("pi", true).stripe, undefined, "a screen in neon");
});

test("a selection in an agent's terminal is copied as the agent wrote it, whatever drew it", async () => {
	const { cleanCopy, sessionMessages } = await import("../desktop/terminal.mjs");
	const message = [
		"Here's a draft you can paste:", "",
		"> Hi Robin, could you take the **reply** on the domain? It expires in April, so it needs to move before then.", ">",
		"> The plan:",
		"> • January: they open an account, with `2FA` on. Then they invite us.",
		"> 1. Is it billed?", "> 2. Who is her contact?", "",
		"See [the notes](file:///home/u/notes.org).", "",
		"```sh", "for f in *.txt; do", "  echo \"$f\" | sed 's/__a__/b/' >> out.log", "done", "```",
	].join("\n");
	const draft = [
		"Hi Robin, could you take the reply on the domain? It expires in April, so it needs to move before then.", "",
		"The plan:", "• January: they open an account, with 2FA on. Then they invite us.", "1. Is it billed?", "2. Who is her contact?",
	].join("\n");
	const copy = (rows, messages = ["something else entirely", message]) => cleanCopy(rows.join("\n"), messages);
	// Claude: bars, padding, and its own wrapping; the drag started on the first bar, or past it.
	const claude = [
		"  ▎ Hi Robin, could you take the reply on the domain? It expires", "  ▎ in April, so it needs to move before then.", "  ▎",
		"  ▎ The plan:", "  ▎ • January: they open an account, with 2FA on. Then they", "  ▎ invite us.", "  ▎ 1. Is it billed?", "  ▎ 2. Who is her contact?",
	];
	assert.deepEqual(copy(claude), { text: draft, found: true });
	assert.equal(copy([claude[0].slice(4), ...claude.slice(1)]).text, draft);
	// pi and Codex: a margin and no bars; a panel beside the conversation.
	const bare = claude.map((l) => ` ${l.slice(4)}`);
	assert.equal(copy(bare).text, draft);
	assert.equal(copy(bare.map((l, i) => `${l.padEnd(70)} │  ${50 + i} `)).text, draft);
	// Only what was selected: from within a word, and from a bullet to a full stop.
	assert.equal(copy(["the reply on the domain? It expires", "  ▎ in Apr"]).text, "the reply on the domain? It expires in Apr");
	assert.equal(copy(claude.slice(4, 6)).text, "• January: they open an account, with 2FA on. Then they invite us.");
	// Code keeps its marks and its indent, though the screen wrapped it.
	assert.equal(copy(["  for f in *.txt; do", "    echo \"$f\" | sed 's/__a__/b/' >>", "  out.log", "  done"]).text, "for f in *.txt; do\n  echo \"$f\" | sed 's/__a__/b/' >> out.log\ndone");
	// A harness that shows a link's address, or both, and one that numbers a list anew.
	const around = ["2. Who is her contact?", "", "See notes.org and nothing else here at all."];
	const linked = "2. Who is her contact?\n\nSee [the page](https://example.com/a) and nothing else here at all.";
	assert.deepEqual(copy(around, [linked]), { text: "2. Who is her contact?\n\nSee the page and nothing else here at all.", found: true });
	assert.equal(copy(["See the notes", "(file:///home/u/notes.org)."]).text, "See the notes (file:///home/u/notes.org).");
	// Words no message holds keep their breaks and lose only what every line shares; a table's edges stay.
	assert.deepEqual(copy(["  total 8", "    drwx a", "  -rw- b  "]), { text: "total 8\n  drwx a\n-rw- b", found: false });
	assert.equal(copy(["  ▎ not in", "  ▎", "  ▎ any message"]).text, "not in\n\nany message");
	assert.equal(copy(["│ a │ b │", "│ c │ d │"], []).text, "│ a │ b │\n│ c │ d │");
	// Both ends in different messages are not one stretch.
	assert.equal(copy(["The first message ends with these words", "a tool ran here", "and the second starts with those words"], ["and the second starts with those words", "The first message ends with these words"]).found, false);
	// One row is what it is.
	assert.deepEqual(copy(["~/x/*.md"]), { text: "~/x/*.md", found: true });
	assert.equal(copy(["  ▎ The plan:"]).text, "The plan:");
	const board = { workers: [{ host: "kit", terminal: "t1", said: { text: "newest" } }, { host: "bot", terminal: "t1", said: { text: "other" } }] };
	const thread = { items: [{ kind: "you", text: "ask" }, { kind: "tools", count: 2, names: [] }, { kind: "said", text: "answer" }] };
	assert.deepEqual(sessionMessages(board, { host: "kit", terminal: "t1" }, thread), ["newest", "answer", "ask"]);
	assert.deepEqual(sessionMessages(null, null, null), []);
});

test("a reply's one quote copies on its own, without its introduction or marks", async () => {
	const { quoteIn } = await import("../desktop/terminal.mjs");
	assert.equal(quoteIn("Here's a draft:\n\n> Hi **Robin**,\n>\n> • One\n\n> Thanks\n\nSend it?"), "Hi Robin,\n\n• One\n\nThanks");
	assert.equal(quoteIn("```\n> a shell prompt\n```"), "");
	assert.equal(quoteIn("> one\n\nor\n\n> two"), "");
});

test("Up in June's compose bar recalls what the user said to her, newest first, each once, and none of hers", () => {
	const items = [
		{ kind: "user", text: "first", id: "u1" },
		{ kind: "assistant", text: "a reply", id: "a1" },
		{ kind: "user", text: "kept to myself", private: true, id: "u2" },
		{ kind: "user", text: "second ", id: "u3" },
		{ kind: "user", text: "first", id: "u4" },
		{ kind: "user", text: "", imageCount: 1, id: "u5" },
	];
	assert.deepEqual(youSaid(items), ["first", "second"]);
	assert.deepEqual(youSaid(items, 1), ["first"]);
	assert.deepEqual(youSaid(undefined), []);
});

test("over an empty box a suggestion is sent by Ctrl+Enter and edited by Right; typed words or other keys leave it", () => {
	assert.equal(suggestionStep("", "push it", "enter", { ctrl: true }), "send");
	assert.equal(suggestionStep("", "push it", "right", {}), "edit");
	assert.equal(suggestionStep("", "push it", "enter", {}), null, "plain Enter never sends it");
	assert.equal(suggestionStep("", "push it", "enter", { ctrl: true, shift: true }), null);
	assert.equal(suggestionStep("", "push it", "right", { ctrl: true }), null, "Ctrl+Right is the cursor's");
	assert.equal(suggestionStep("w", "push it", "enter", { ctrl: true }), null, "words in the box are a new message");
	assert.equal(suggestionStep("", "", "enter", { ctrl: true }), null, "no suggestion");
});

test("Up and Down step through what was said: from the empty box, at a recalled one's first or last line, and back to empty", () => {
	const history = ["newest", "older\ntwo lines"];
	assert.deepEqual(recallStep("", 0, history, -1, true), { at: 0, text: "newest" });
	assert.deepEqual(recallStep("newest", 6, history, 0, true), { at: 1, text: "older\ntwo lines" });
	assert.deepEqual(recallStep("older\ntwo lines", 15, history, 1, true), { at: 1, text: null }, "on its last line Up moves the cursor");
	assert.deepEqual(recallStep("older\ntwo lines", 2, history, 1, true), { at: 1, text: null }, "nothing older");
	assert.deepEqual(recallStep("older\ntwo lines", 2, history, 1, false), { at: 1, text: null }, "Down on its first line moves the cursor");
	assert.deepEqual(recallStep("older\ntwo lines", 15, history, 1, false), { at: 0, text: "newest" });
	assert.deepEqual(recallStep("newest", 6, history, 0, false), { at: -1, text: "" }, "past the newest, empty");
	assert.deepEqual(recallStep("newestx", 7, history, 0, true), { at: -1, text: null }, "an edited one stays");
	assert.deepEqual(recallStep("words", 5, history, -1, true), { at: -1, text: null }, "typed words are left alone");
	assert.deepEqual(recallStep("", 0, [], -1, true), { at: -1, text: null });
});


test("native windows follow the session across moves, and an address only where there is no session yet", () => {
	const key = "herdr:kit/pi:12345678-abcd-1234-abcd-123456789abc";
	assert.equal(frameIdentity(key + "@t1"), key);
	assert.equal(frameIdentity(key + "@t99"), key);
	assert.notEqual(frameIdentity(key.replace("kit", "cog")), key);
	assert.notEqual(frameIdentity(key.replace("12345678-", "12345679-") + "@t1"), key);
	assert.equal(frameIdentity("id:asana-123456789"), "id:asana-123456789");
	assert.equal(frameIdentity("herdr:kit/t3y"), "herdr:kit/t3y");
	assert.deepEqual(frameTarget("herdr:kit/t3y"), { host: "kit", terminal: "t3y", link: "" });
	assert.deepEqual(frameTarget(key), { host: "kit", terminal: "", link: key });
	for (const unstable of ["kit/t1", "herdr:kit/pi", "herdr:kit/", "file::*Work", "id:", undefined]) assert.equal(frameIdentity(unstable), "");
	for (const side of ["june-task", "june-media", "june-terminal", "june-frame"]) for (const key of ["className", "appId"]) assert.equal(findJuneToplevel([{ pid: 42, [key]: side }], 42, "june"), null, side);
	assert.equal(findJuneToplevel([{ pid: 42, className: "june-pip" }, { pid: 42, className: "june", title: "June" }], 42, "june").className, "june", "nor is the radio's small picture");
	assert.equal(findJuneToplevel([{ pid: 42, title: "June · Task 1234 · 1" }], 42, "june"), null);
});
