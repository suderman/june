#!/usr/bin/env node
// Placeholder clankers for the comic (Jon, 2026-12-11): spherical one-eyed floating robots, Wheatley's form, drawn as
// SVG until real art replaces them, as June's own placeholders were. Every clanker shares one shape and one canvas;
// a harness changes only its colours (shared/harnesses.mjs). Each harness June can start has its own; the gray generic
// one stands in for any other, such as a retired or a new one. Each state is one of CLANKER_STATES in desktop/clankers.mjs; the art carries no lettering, so a
// client may mirror it to face June, and draws the state's marks itself.
//
//   node art/clankers.mjs            write templates/avatar/clankers/ and the manifest's `clankers`
//   node art/clankers.mjs --sheet F  also write a contact sheet of every set, an SVG, to F
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HARNESSES, LAUNCHABLE_HARNESSES } from "../shared/harnesses.mjs";
import { CLANKER_STATES, GENERIC } from "../desktop/clankers.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SIZE = 400;
const INK = "#1b1a1f";
const SHELL = "#efeae3";
const SHADE = "#cdc5ba";
const SOCKET = "#26232b";
// The body: a sphere, its centre and radius on the canvas, before the state's tilt and bob.
const BODY = { x: 200, y: 196, r: 118 };
const EYE = { x: 200, y: 176, socket: 62, iris: 44 };

// How each state holds itself: its tilt in degrees, how far it rises (negative) or sinks, where the eye looks
// (-1..1, right is toward what it faces), the top lid's fall (0 open, 1 shut) and slant, the pupil's size, a happy
// crescent, a spiral, the arms, what it holds, the glow's strength, and decorations drawn into the art.
const POSES = {
	idle: { tilt: 0, bob: 0, look: [0.45, 0.05], lid: 0.18, arms: ["rest", "rest"] },
	reporting: { tilt: -4, bob: -4, look: [0.55, 0.2], lid: 0.12, arms: ["rest", "hold"], holds: "clipboard" },
	proud: { tilt: 6, bob: -12, look: [0.2, -0.1], happy: true, arms: ["up", "up"] },
	asking: { tilt: -12, bob: -4, look: [0.55, -0.55], lid: 0.06, arms: ["rest", "raise"] },
	sheepish: { tilt: 9, bob: 4, look: [-0.55, 0.6], lid: 0.48, slant: -14, arms: ["scratch", "rest"] },
	alarmed: { tilt: 0, bob: -10, look: [0, 0], lid: 0, pupil: 0.55, arms: ["fling", "fling"] },
	working: { tilt: -6, bob: 0, look: [0.55, 0.45], lid: 0.4, slant: 6, arms: ["forward", "tool"], holds: "wrench" },
	resting: { tilt: 5, bob: 20, look: [0, 0.3], lid: 1, arms: ["droop", "droop"], glow: 0.14 },
	dizzy: { tilt: 15, bob: 6, look: [0, 0], spiral: true, arms: ["askew", "droop"], stars: true },
};

const round = (n) => Math.round(n * 10) / 10;
const rad = (deg) => (deg * Math.PI) / 180;
/** A point turned by the state's tilt about the body's centre and moved by its bob: where it ends up on the canvas. */
const place = (pose, x, y) => {
	const a = rad(pose.tilt);
	const dx = x - BODY.x;
	const dy = y - BODY.y;
	return [BODY.x + dx * Math.cos(a) - dy * Math.sin(a), BODY.y + pose.bob + dx * Math.sin(a) + dy * Math.cos(a)];
};

// An arm from its shoulder on the body's side: a bent stroke and a two-pronged claw, by pose. Side -1 is the far
// (left) arm, 1 the near (right) arm, toward what it faces.
function arm(kind, side, c) {
	const sx = BODY.x + side * (BODY.r - 6);
	const sy = BODY.y + 14;
	const shapes = {
		rest: [[sx + side * 34, sy + 30], [sx + side * 30, sy + 74], 120],
		droop: [[sx + side * 24, sy + 40], [sx + side * 14, sy + 92], 100],
		up: [[sx + side * 64, sy - 6], [sx + side * 62, sy - 92], -80],
		raise: [[sx + side * 46, sy - 6], [sx + side * 52, sy - 70], -60],
		fling: [[sx + side * 40, sy - 18], [sx + side * 62, sy - 48], side > 0 ? -40 : 220],
		forward: [[sx + side * 40, sy + 26], [sx + side * 62, sy + 52], 40],
		hold: [[sx + side * 36, sy + 34], [sx - side * 6, sy + 74], side > 0 ? 160 : 20],
		tool: [[sx + side * 46, sy + 6], [sx + side * 58, sy - 46], -80],
		scratch: [[sx + side * 40, sy - 30], [sx + side * 6, sy - 116], side > 0 ? -150 : -30],
		askew: [[sx + side * 46, sy + 4], [sx + side * 76, sy + 30], 30],
	};
	const [[bx, by], [hx, hy], angle] = shapes[kind];
	const claw = clawAt(hx, hy, angle, c);
	return `<path d="M ${sx} ${sy} Q ${bx} ${by} ${hx} ${hy}" fill="none" stroke="${INK}" stroke-width="15" stroke-linecap="round"/>`
		+ `<path d="M ${sx} ${sy} Q ${bx} ${by} ${hx} ${hy}" fill="none" stroke="${SHADE}" stroke-width="7" stroke-linecap="round"/>`
		+ `<circle cx="${sx}" cy="${sy}" r="13" fill="${c.band}" stroke="${INK}" stroke-width="5"/>` + claw;
}

// Two curved prongs opening along `angle` (degrees, 0 pointing right), with a knuckle.
function clawAt(x, y, angle, c) {
	const a = rad(angle);
	const ux = Math.cos(a);
	const uy = Math.sin(a);
	const px = -uy;
	const py = ux;
	const prong = (s) => {
		const mx = x + ux * 14 + px * s * 13;
		const my = y + uy * 14 + py * s * 13;
		const ex = x + ux * 30 + px * s * 6;
		const ey = y + uy * 30 + py * s * 6;
		return `<path d="M ${round(x)} ${round(y)} Q ${round(mx)} ${round(my)} ${round(ex)} ${round(ey)}" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round"/>`;
	};
	return prong(1) + prong(-1) + `<circle cx="${round(x)}" cy="${round(y)}" r="9" fill="${c.band}" stroke="${INK}" stroke-width="4"/>`;
}

function prop(kind, c) {
	if (kind === "clipboard") {
		// A clipboard held up beside it, a tick list on it: no words, so it mirrors.
		const lines = [0, 1, 2].map((i) => `<path d="M 312 ${282 + i * 24} l 8 8 l 14 -16" fill="none" stroke="${c.eye}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="M 344 ${286 + i * 24} h 30" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>`).join("");
		return `<rect x="298" y="250" width="92" height="112" rx="8" fill="#fbf6ea" stroke="${INK}" stroke-width="5" transform="rotate(8 344 306)"/>`
			+ `<g transform="rotate(8 344 306)"><rect x="326" y="242" width="36" height="16" rx="4" fill="${c.band}" stroke="${INK}" stroke-width="4"/>${lines}</g>`;
	}
	if (kind === "wrench") {
		return `<g transform="rotate(-30 368 92)"><rect x="360" y="84" width="16" height="84" rx="6" fill="#9aa1ab" stroke="${INK}" stroke-width="5"/>`
			+ `<path d="M 348 96 a 22 22 0 1 1 40 0 l -10 -2 l -2 -16 l -16 0 l -2 16 z" fill="#9aa1ab" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/></g>`;
	}
	return "";
}

// Qt's SVG renderer (SVG Tiny) draws no clip paths and, here, no gradients: every shape is flat and drawn to its edge,
// cel-shaded as June is. A circle's chord at height `y`: half its width there.
const chord = (r, dy) => Math.sqrt(Math.max(0, r * r - dy * dy));

// The eye: its socket, the iris in the harness's colour, the pupil looking, a glint, and the lids or a spiral, each lid
// a segment of the socket's circle.
function eye(pose, c) {
	const ex = EYE.x + pose.look[0] * 8;
	const ey = EYE.y + pose.look[1] * 6;
	const ix = ex + pose.look[0] * 12;
	const iy = ey + pose.look[1] * 12;
	const pupil = 17 * (pose.pupil ?? 1);
	const R = EYE.socket - 3;
	let out = `<circle cx="${ex}" cy="${ey}" r="${EYE.socket}" fill="${SOCKET}" stroke="${INK}" stroke-width="6"/>`;
	if (pose.spiral) {
		out += `<circle cx="${ex}" cy="${ey}" r="${EYE.iris}" fill="${c.band}"/><circle cx="${ex}" cy="${ey}" r="${EYE.iris - 8}" fill="${c.eye}"/>`;
		let d = `M ${ex} ${ey}`;
		for (let t = 0; t <= 4.2 * Math.PI; t += 0.25) d += ` L ${round(ex + Math.cos(t) * t * 3.1)} ${round(ey + Math.sin(t) * t * 3.1)}`;
		out += `<path d="${d}" fill="none" stroke="${SOCKET}" stroke-width="5" stroke-linecap="round"/>`;
	} else {
		out += `<circle cx="${ix}" cy="${iy}" r="${EYE.iris}" fill="${c.band}"/><circle cx="${ix}" cy="${iy}" r="${EYE.iris - 8}" fill="${c.eye}"/>`;
		out += `<circle cx="${ix}" cy="${iy}" r="${pupil}" fill="${SOCKET}"/>`;
		out += `<circle cx="${ix - 14}" cy="${iy - 15}" r="8" fill="#fffdf6"/><circle cx="${ix + 12}" cy="${iy + 12}" r="3.5" fill="#fffdf6" opacity="0.8"/>`;
	}
	if (pose.happy) {
		// Pleased: the lower lid rises in an arc, leaving a crescent.
		const y0 = ey + 26;
		const w = round(chord(R, 26));
		out += `<path d="M ${round(ex - w)} ${y0} Q ${ex} ${ey - 16} ${round(ex + w)} ${y0} A ${R} ${R} 0 0 1 ${round(ex - w)} ${y0} Z" fill="${SHADE}"/>`;
		out += `<path d="M ${round(ex - w)} ${y0} Q ${ex} ${ey - 16} ${round(ex + w)} ${y0}" fill="none" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>`;
	}
	const lid = pose.lid ?? 0;
	if (lid >= 1) {
		// Shut: the lid fills the socket, a lash line across it.
		out += `<circle cx="${ex}" cy="${ey}" r="${R}" fill="${SHADE}"/>`;
		out += `<path d="M ${ex - 40} ${ey + 4} Q ${ex} ${ey + 26} ${ex + 40} ${ey + 4}" fill="none" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>`;
	} else if (lid > 0) {
		// The top lid, falling from the socket's top and slanted: the circle's segment above its edge.
		const dy = -R + lid * 2 * R;
		const w = round(chord(R, dy));
		const y = round(ey + dy);
		const large = dy > 0 ? 1 : 0;
		out += `<g transform="rotate(${pose.slant ?? 0} ${ex} ${ey})"><path d="M ${round(ex - w)} ${y} A ${R} ${R} 0 ${large} 1 ${round(ex + w)} ${y} Z" fill="${SHADE}"/>`;
		out += `<path d="M ${round(ex - w)} ${y} L ${round(ex + w)} ${y}" stroke="${INK}" stroke-width="6" stroke-linecap="round"/></g>`;
	}
	return out;
}

function stars() {
	const star = (x, y, s) => `<path d="M ${x} ${y - s} L ${x + s * 0.3} ${y - s * 0.3} L ${x + s} ${y} L ${x + s * 0.3} ${y + s * 0.3} L ${x} ${y + s} L ${x - s * 0.3} ${y + s * 0.3} L ${x - s} ${y} L ${x - s * 0.3} ${y - s * 0.3} Z" fill="#f2c94c" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>`;
	return star(92, 70, 18) + star(300, 46, 14) + star(336, 118, 11);
}

/** One clanker in one state, in the colours `c` ({ eye, band }). */
export function clankerSvg(state, c) {
	const pose = POSES[state];
	const glow = pose.glow ?? 0.4;
	const { x: cx, y: cy, r } = BODY;
	const inner = r - 3;
	const at = (deg) => [round(cx + inner * Math.cos(rad(deg))), round(cy + inner * Math.sin(rad(deg)))];
	const body = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${SHELL}" stroke="${INK}" stroke-width="7"/>`;
	// Its shadow side, a crescent along the lower right, and a highlight up and left, in flat tones.
	const [s1x, s1y] = at(-35);
	const [s2x, s2y] = at(115);
	const shade = `<path d="M ${s1x} ${s1y} A ${inner} ${inner} 0 0 1 ${s2x} ${s2y} A ${round(inner * 1.3)} ${round(inner * 1.3)} 0 0 0 ${s1x} ${s1y} Z" fill="${SHADE}"/>`;
	const shine = `<ellipse cx="${cx - 58}" cy="${cy - 62}" rx="22" ry="13" transform="rotate(-38 ${cx - 58} ${cy - 62})" fill="#ffffff" opacity="0.9"/>`;
	// A band round its middle, curving with the sphere, its ends on the body's edge; a seam above.
	const bandEdge = (y) => [round(cx - chord(inner, y - cy)), round(cx + chord(inner, y - cy))];
	const [t1, t2] = bandEdge(238);
	const [b1, b2] = bandEdge(282);
	const band = `<path d="M ${t1} 238 Q ${cx} 272 ${t2} 238 A ${inner} ${inner} 0 0 1 ${b2} 282 Q ${cx} 316 ${b1} 282 A ${inner} ${inner} 0 0 1 ${t1} 238 Z" fill="${c.band}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>`;
	const [m1, m2] = bandEdge(122);
	const seam = `<path d="M ${m1} 122 Q ${cx} 98 ${m2} 122" fill="none" stroke="${SHADE}" stroke-width="5"/>`;
	const shell = body + shade + shine + seam + band;
	const antenna = `<path d="M ${BODY.x} ${BODY.y - BODY.r + 2} L ${BODY.x} ${BODY.y - BODY.r - 26}" stroke="${INK}" stroke-width="7" stroke-linecap="round"/>`
		+ `<circle cx="${BODY.x}" cy="${BODY.y - BODY.r - 32}" r="11" fill="${c.eye}" stroke="${INK}" stroke-width="5"/>`;
	const [far, near] = pose.arms;
	const figure = antenna + arm(far, -1, c) + shell + eye(pose, c) + arm(near, 1, c) + prop(pose.holds, c);
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" width="${SIZE}" height="${SIZE}">`
		+ `<ellipse cx="200" cy="378" rx="${96 - pose.bob}" ry="13" fill="${c.eye}" opacity="${glow}"/>`
		+ `<g transform="translate(0 ${pose.bob}) rotate(${pose.tilt} ${BODY.x} ${BODY.y})">${figure}</g>`
		+ (pose.stars ? stars() : "")
		+ `</svg>\n`;
}

/** Where a state's eye and body end up, as fractions of the canvas: tails aim at the eye; balloons keep off the body. */
export function geometry(state) {
	const pose = POSES[state];
	const [ex, ey] = place(pose, EYE.x + pose.look[0] * 8, EYE.y + pose.look[1] * 6);
	const [bx, by] = place(pose, BODY.x, BODY.y);
	const r = BODY.r + 4;
	const f = (n) => Math.round((n / SIZE) * 1000) / 1000;
	return { eye: [f(ex), f(ey)], body: [f(bx - r), f(by - r), f(2 * r), f(2 * r)] };
}

async function main() {
	const dir = join(root, "templates/avatar/clankers");
	const sets = { [GENERIC.name]: GENERIC.colours, ...Object.fromEntries(LAUNCHABLE_HARNESSES.map((name) => [name, { eye: HARNESSES[name].colours.eye, band: HARNESSES[name].colours.band }])) };
	const states = {};
	for (const state of Object.keys(CLANKER_STATES)) states[state] = geometry(state);
	const harnesses = {};
	for (const [name, colours] of Object.entries(sets)) {
		await mkdir(join(dir, name), { recursive: true });
		harnesses[name] = {};
		for (const state of Object.keys(CLANKER_STATES)) {
			await writeFile(join(dir, name, `${state}.svg`), clankerSvg(state, colours));
			harnesses[name][state] = { file: `clankers/${name}/${state}.svg`, play: "still" };
		}
	}
	const manifestPath = join(root, "templates/avatar/manifest.json");
	// The manifest is written by hand, one asset to a line: only its `clankers` block, last, is replaced.
	const text = await readFile(manifestPath, "utf8");
	const inline = (v) => JSON.stringify(v).replace(/([{,])"/g, "$1 \"").replace(/":/g, "\": ").replace(/}/g, " }").replace(/,(?=[\[\d])/g, ", ");
	const block = (pad, entries) => `{\n${entries.map(([k, v]) => `${pad}  ${JSON.stringify(k)}: ${v}`).join(",\n")}\n${pad}}`;
	const clankers = block("  ", [
		["size", JSON.stringify([SIZE, SIZE]).replace(",", ", ")],
		["facing", JSON.stringify("right")],
		["states", block("    ", Object.entries(states).map(([k, v]) => [k, inline(v)]))],
		["harnesses", block("    ", Object.entries(harnesses).map(([name, set]) => [name, block("      ", Object.entries(set).map(([k, v]) => [k, inline(v)]))]))],
	]);
	const head = text.replace(/,\n  "clankers": [\s\S]*$/, "\n}\n").replace(/\n}\n$/, "");
	const written = `${head},\n  "clankers": ${clankers}\n}\n`;
	JSON.parse(written);
	await writeFile(manifestPath, written);
	const at = process.argv.indexOf("--sheet");
	if (at > 0) {
		// Every set in a row, every state in a column, at a quarter size, for looking over.
		const cell = 120;
		const names = Object.keys(sets);
		const list = Object.keys(CLANKER_STATES);
		let sheet = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${(list.length) * cell + 90}" height="${names.length * cell + 30}"><rect width="100%" height="100%" fill="#f6f1e7"/>`;
		list.forEach((s, i) => (sheet += `<text x="${90 + i * cell + cell / 2}" y="20" font-family="sans-serif" font-size="13" text-anchor="middle">${s}</text>`));
		names.forEach((n, j) => {
			sheet += `<text x="8" y="${30 + j * cell + cell / 2}" font-family="sans-serif" font-size="13">${n}</text>`;
			list.forEach((s, i) => (sheet += `<image x="${90 + i * cell}" y="${30 + j * cell}" width="${cell}" height="${cell}" href="${join(dir, n, `${s}.svg`)}"/>`));
		});
		await writeFile(process.argv[at + 1], sheet + "</svg>\n");
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
