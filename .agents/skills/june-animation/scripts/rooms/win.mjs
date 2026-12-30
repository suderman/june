// win.mjs OUT.json: the clankers who come to the window, as drawings for win.py. Each is a run of [act, from, to, drawings] on a kind.
import { writeFileSync } from "node:fs";
const A = await import(`${process.env.JUNE}/desktop/clanker-acts.mjs`);
const sh = (joint, a, b, size, fast, late = 0) => ({ joint, a, b, size, fast, late });
Object.assign(A.ACTS, {
  // Flat on the glass, both hands up, and slipping down it.
  flat: { for: [], long: 6, keys: { tall: [[0.05, 0.5, "in"], [0.3, 0.86, "over"], [5.8, 0.86]], lu: [[0.02, 128], [3, 150], [5.8, 160]], lf: [[0.02, 150], [3, 178], [5.8, 186]], ls: [[0.02, 1.1], [3, 1.45], [5.8, 1.5]], lh: [[0.01, "open"], [5.9, "open"]], ru: [[0.02, 120], [3, 140], [5.8, 150]], rf: [[0.02, 150], [3, 176], [5.8, 184]], rs: [[0.02, 1.1], [3, 1.45], [5.8, 1.5]], rh: [[0.01, "open"], [5.9, "open"]], hurt: [[0, 1], [5.9, 1]], lump: [[0.3, 0], [0.9, 1, "over"], [5.8, 1]], top: [[0.05, 80, "in"], [5.8, 80]], tilt: [[1.2, 0], [2.4, 9], [5.8, 16]] }, shakes: [sh("top", 0.1, 1.2, 40, 7), sh("tall", 0.3, 1, 0.07, 5)] },
  hello: { for: [], long: 3.4, keys: { ru: [[0.3, 66, "over"], [3, 66]], rf: [[0.3, 172, "over"], [3, 172]], rs: [[0.3, 1], [3, 1]], rh: [[0.1, "open"], [3.2, "open"]], tilt: [[0.4, -8, "over"], [3, -8]] }, shakes: [sh("rf", 0.4, 2.9, 30, 2.2)] },
  // Its arm goes round and round on the glass, and it steps back to look.
  wipe: { for: [], long: 6, keys: { rh: [[0.01, "fist"], [5.9, "fist"]], ru: [[0.3, 58], [4.2, 58], [4.7, 20]], rf: [[0.3, 160], [4.2, 160], [4.7, 60]], rs: [[0.3, 1.25], [4.2, 1.25], [4.7, 0.9]], lu: [[4.4, 20], [4.8, 76, "over"], [5.8, 76]], lf: [[4.4, 100], [4.8, 170, "over"], [5.8, 170]], lh: [[0.1, "claw"], [4.4, "open"]], tilt: [[4.3, 0], [4.8, 10, "over"], [5.8, 10]] }, shakes: [sh("ru", 0.4, 4.1, 34, 0.9), sh("rf", 0.4, 4.1, 30, 0.9, 0.25), sh("tilt", 0.4, 4.1, 6, 0.9), sh("y", 0.4, 4.1, 0.02, 0.9)] },
  // Let down from above by nothing at all: it looks in, waves, and is hauled up again.
  bat: { for: [], long: 6, keys: { lu: [[0.1, 150], [5.8, 150]], lf: [[0.1, 176], [5.8, 176]], ls: [[0.1, 1.2], [5.8, 1.2]], lh: [[0.02, "open"], [5.9, "open"]], rh: [[0.02, "open"], [5.9, "open"]], ru: [[0.1, 150], [1.4, 150], [1.8, 60, "over"], [3.8, 60], [4.2, 150]], rf: [[0.1, 176], [1.4, 176], [1.8, 170, "over"], [3.8, 170], [4.2, 176]], rs: [[0.1, 1.2], [5.8, 1.2]] }, shakes: [sh("lf", 0.1, 5.8, 10, 1.2), sh("rf", 1.9, 3.7, 32, 2.2), sh("tilt", 0.1, 5.8, 5, 0.7), sh("top", 0.1, 5.8, 20, 2)] },
  // Both hands on a string.
  held: { for: [], long: 6, keys: { lu: [[0.01, 152], [5.9, 152]], lf: [[0.01, 236], [5.9, 236]], ls: [[0.01, 1.42], [5.9, 1.42]], lh: [[0.01, "fist"], [5.9, "fist"]], ru: [[0.01, 152], [5.9, 152]], rf: [[0.01, 236], [5.9, 236]], rs: [[0.01, 1.42], [5.9, 1.42]], rh: [[0.01, "fist"], [5.9, "fist"]], top: [[0.01, 0], [5.9, 0]] }, shakes: [sh("tilt", 0.01, 5.95, 9, 0.5), sh("top", 0.01, 5.9, 24, 3)] },
});
const WHO = {
  splat: ["claude", [["tossed", 0.6, 1.5, 9], ["flat", 0.04, 1.3, 11], ["flat", 1.4, 5, 18]]],
  flyby: ["codex", [["soar", 1, 1.4, 4], ["hello", 0.1, 3.3, 20], ["soar", 1, 1.4, 4]]],
  cleaner: ["pi", [["wipe", 0.05, 4.2, 28], ["wipe", 4.3, 5.6, 8]]],
  bat: ["generic", [["bat", 0.05, 5.8, 32]]],
  sofa: ["generic", [["hello", 0, 0.05, 1], ["hello", 0.3, 3.2, 12]]],
  inside: ["claude", [["hello", 0, 0.05, 1]]],
  balloons: ["agy", [["held", 0.1, 4.1, 28], ["tossed", 0.4, 1.2, 8]]],
};
const flat = (a) => ({ body: a.body, pieces: A.PLACES.filter((n) => a.pieces[n]).map((n) => ({ place: n, piece: A.pieceOf(n), m: a.pieces[n].m, alpha: a.pieces[n].alpha })) }), out = {};
for (const [id, [kind, runs]] of Object.entries(WHO)) {
  const frames = [];
  for (const [act, a, b, n] of runs) { const p = A.perform("idle", act, 0); for (let i = 0; i < n; i++) frames.push(flat(A.assembled(A.jointsAt(p, a + ((b - a) * i) / Math.max(1, n - 1), [])))); }
  out[id] = { kind, frames };
}
writeFileSync(process.argv[2], JSON.stringify(out));
