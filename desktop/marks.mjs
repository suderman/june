// June's wordless reactions (Jon, 2026-12-28): a small comic balloon beside her head with a sign in it and no words. It lies
// over the picture, so it takes no room and never changes her size. The shapes are SVG paths on a hundred by a hundred, drawn
// alike by the desktop (StageMark.qml) and the phone (LivingComic.kt).

/** The balloon, with its tail toward her at the lower right, and one that has gone off with a start. */
export const BALLOONS = {
	soft: "M50 8 C76 8 94 24 94 45 C94 58 88 68 77 74 C79 82 84 89 92 94 C79 94 69 89 62 81 C58 82 54 82 50 82 C24 82 6 66 6 45 C6 24 24 8 50 8 Z",
	thought: "M30 20 C36 8 54 6 62 14 C74 8 90 18 88 32 C98 40 96 58 84 62 C82 74 66 80 56 73 C46 82 28 80 25 68 C10 68 3 52 12 42 C6 30 16 18 30 20 Z M80 78 A6.5 6 0 1 1 79.9 78 Z M92 90 A4 3.6 0 1 1 91.9 90 Z",
	sharp: "M50 4 L58 17 L74 7 L74 22 L92 20 L84 34 L98 42 L85 51 L95 64 L79 64 L92 94 L66 74 L56 88 L49 74 L34 86 L33 71 L15 77 L21 62 L4 58 L17 47 L5 34 L21 31 L16 14 L32 20 L36 6 L45 16 Z",
};
const dot = (x, y, r) => `M${x - r} ${y} A${r} ${r} 0 1 0 ${x + r} ${y} A${r} ${r} 0 1 0 ${x - r} ${y} Z`;
/**
 * Each sign: its balloon, its parts ({ d, ink, line } as a filled path, or a stroked one `line` wide), and how it moves: "wait" (part
 * after part), "bob", "shake", "beat" or "still".
 */
export const MARKS = {
	dots: { balloon: "thought", moves: "wait", parts: [{ d: dot(30, 44, 6.5), ink: "#2a2730" }, { d: dot(50, 44, 6.5), ink: "#2a2730" }, { d: dot(70, 44, 6.5), ink: "#2a2730" }] },
	note: { balloon: "soft", moves: "bob", parts: [{ d: "M40 58 A9 7 -18 1 1 39.9 57.8 Z M66 52 A9 7 -18 1 1 65.9 51.8 Z M39 57 L39 26 L66 20 L66 51 L61.5 51 L61.5 31 L43.5 35 L43.5 57 Z", ink: "#7b4bd8" }] },
	what: { balloon: "soft", moves: "bob", parts: [{ d: "M37 32 C37 18 64 17 64 33 C64 43 51 43 51 54", line: 8, ink: "#2f6fd0" }, { d: dot(51, 66, 5), ink: "#2f6fd0" }] },
	bang: { balloon: "sharp", moves: "shake", parts: [{ d: "M44 20 L58 20 L54 50 L48 50 Z", ink: "#d8342c" }, { d: dot(51, 61, 5.4), ink: "#d8342c" }] },
	heart: { balloon: "soft", moves: "beat", parts: [{ d: "M50 68 C24 50 26 26 40 26 C46 26 50 31 50 35 C50 31 54 26 60 26 C74 26 76 50 50 68 Z", ink: "#e8476a" }] },
	sparkle: { balloon: "soft", moves: "beat", parts: [{ d: "M44 20 C46 36 50 41 66 44 C50 47 46 52 44 68 C42 52 38 47 22 44 C38 41 42 36 44 20 Z", ink: "#eda21b" }, { d: "M70 18 C71 26 73 28 81 30 C73 32 71 34 70 42 C69 34 67 32 59 30 C67 28 69 26 70 18 Z", ink: "#eda21b" }] },
	bulb: { balloon: "soft", moves: "beat", parts: [{ d: "M50 18 C36 18 28 28 28 39 C28 48 35 52 39 59 L61 59 C65 52 72 48 72 39 C72 28 64 18 50 18 Z", ink: "#f4b41f" }, { d: "M41 64 L59 64 M43 70 L57 70", line: 4, ink: "#55505e" }] },
	// The crossed veins of comics.
	anger: { balloon: "sharp", moves: "shake", parts: [{ d: "M44 23 C44 34 40 38 29 38 M57 23 C57 34 61 38 72 38 M44 62 C44 51 40 47 29 47 M57 62 C57 51 61 47 72 47", line: 6.5, ink: "#d8342c" }] },
	sweat: { balloon: "soft", moves: "bob", parts: [{ d: "M50 20 C60 36 66 44 66 53 C66 63 59 69 50 69 C41 69 34 63 34 53 C34 44 40 36 50 20 Z", ink: "#58a9e8" }, { d: "M42 53 C42 58 45 61 49 62", line: 4, ink: "#e6f4ff" }] },
	laugh: { balloon: "soft", moves: "shake", parts: [{ d: "M24 40 C27 31 37 31 40 40 M60 40 C63 31 73 31 76 40", line: 5.5, ink: "#2a2730" }, { d: "M30 50 L70 50 C68 66 60 71 50 71 C40 71 32 66 30 50 Z", ink: "#d8342c" }] },
	// A bigger cloud than the rest have, with all three well inside it (Jon, 2026-12-29).
	sleep: { balloon: "thought", grows: 1.3, moves: "wait", parts: [{ d: "M31 50 L41 50 L31 62 L41 62", line: 3.8, ink: "#5d6bb8" }, { d: "M45 38 L57 38 L45 51.5 L57 51.5", line: 4.2, ink: "#5d6bb8" }, { d: "M61 25 L74 25 L61 39 L74 39", line: 4.6, ink: "#5d6bb8" }] },
};
/** The sign for a line said with an expression, "" for the calm ones: her words say what those feel. */
export const signOf = (expression) => ({ exasperated: "anger", indignant: "anger", confused: "what", surprised: "bang", laughing: "laugh", cheering: "sparkle", bashful: "sweat" })[expression] || "";
/** How long a sign stays beside what she says, in seconds. */
export const SIGN_S = 2.4;
/** Where sign NAME goes for a FRAME (direct.mjs) on a stage W wide: beside her crown on the left, where there is room, and always whole. */
export function signPlace(frame, w, name) {
	const size = Math.max(44, Math.min(120, frame.face * 0.46)) * ((MARKS[name] || {}).grows || 1);
	return { x: Math.max(8, Math.min(w - size - 8, frame.faceX - frame.face * 0.62 - size)), y: Math.max(8, frame.faceY - frame.face * 0.72 - size * 0.35), size };
}

// ---- A poke, where it landed (Jon, 2026-12-29) ----
// A jagged star, uneven as a drawn one is: POINTS of them, out to FAR and in to NEAR on a hundred by a hundred.
function jagged(points, far, near) {
	const out = [];
	for (let i = 0; i < points * 2; i++) {
		const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2, r = i % 2 ? near : far * (1 - 0.16 * ((i * 7) % 5) / 4);
		out.push(`${(50 + Math.cos(a) * r).toFixed(1)} ${(50 + Math.sin(a) * r).toFixed(1)}`);
	}
	return "M" + out.join(" L") + " Z";
}
/** The burst: how long it lasts, its star and the white inside, its colour by how often she has been poked, and the angles its dashes fly at. */
export const POW = { s: 0.6, star: jagged(9, 47, 25), core: jagged(9, 25, 14), inks: ["#ffc93a", "#ff9a3c", "#f2557a"], dashes: [12, 64, 115, 158, 211, 262, 318] };
/** How wide it is over a FACE that size, for the Nth poke in a row. */
export const powSize = (face, n) => Math.max(56, Math.min(130, face * 0.6)) * (1 + 0.12 * Math.min(n, 3));
/** Its look T seconds after it landed: the star's scale, turn in degrees and strength, and each dash's near and far end from the middle, in hundredths of its width. */
export function powAt(t) {
	const k = Math.max(0, Math.min(1, t / POW.s)), pop = Math.min(1, t / 0.1), gone = Math.max(0, (k - 0.55) / 0.45), fly = 1 - (1 - k) * (1 - k) * (1 - k);
	return { scale: (0.3 + 0.9 * pop - 0.2 * Math.max(0, Math.min(1, (t - 0.1) / 0.1))) * (1 - 0.35 * gone), turn: -14 + 20 * fly, alpha: 1 - gone * gone, near: 34 + 54 * fly, far: 48 + 54 * fly - 12 * k };
}
