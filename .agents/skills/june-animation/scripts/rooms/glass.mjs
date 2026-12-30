// glass.mjs JUNE ID...: where each visitor is at sixteen moments, on a wide and on a tall window, for glass.py. Uses the app's own rule.
import { readFileSync } from "node:fs";
const [june, ...ids] = process.argv.slice(2), R = await import(`${june}/desktop/rooms.mjs`), out = [];
for (const id of ids) { const v = JSON.parse(readFileSync(`out/${id}-w.json`)), n = 14; for (const [w, h] of [[300, 210], [130, 310]]) out.push({ id, v, w, h, at: Array.from({ length: n }, (_, i) => R.visitAt(v, ((i + 0.3) / n) * R.lasts(v), w, h)) }); }
console.log(JSON.stringify(out));
