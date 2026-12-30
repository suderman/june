// show.mjs OUT.json stance|act...: matrices for sheet.py. An act is NAME or STATE:NAME.
import { writeFileSync } from "node:fs";
const A = await import(`${process.env.JUNE ?? process.env.HOME + "/src/suderman/june"}/desktop/clanker-acts.mjs`);
const flat = (a) => ({ body: a.body, pieces: A.PLACES.filter((n) => a.pieces[n]).map((n) => ({ piece: A.pieceOf(n), m: a.pieces[n].m, alpha: a.pieces[n].alpha })) });
const [out, many, ...names] = process.argv.slice(2), all = [];
for (const one of names) {
  const [s, n] = one.split(":"), state = n ? s : A.ACTS[s] ? A.ACTS[s].for[0] ?? "idle" : s, act = n ?? (A.ACTS[s] ? s : "");
  if (!act) { all.push({ label: state, frames: [Object.assign(flat(A.assembled(A.still(state))), { t: 0, bits: [], eye: "" })] }); continue; }
  const p = A.perform(state, act, 0), frames = [], N = +many;
  for (let i = 0; i < N; i++) { const t = (p.seconds * (i + 0.5)) / N, last = (l, long) => { const k = l.filter((e) => e[0] <= t).pop(); return k && (!long || t < k[0] + long) ? k[1] : ""; };
    frames.push(Object.assign(flat(A.assembled(A.jointsAt(p, t, []))), { t, eye: last(p.eyes), says: last(p.says, 1.1), bits: p.bits.map((b) => { const k = Math.round((t - b.from) * A.RATE) * 5; return k >= 0 && k < b.track.length ? { kind: b.kind, size: b.size, at: b.track.slice(k, k + 5) } : null; }).filter(Boolean) })); }
  all.push({ label: `${state}: ${act} ${p.seconds}s`, frames });
}
writeFileSync(out, JSON.stringify(all));
