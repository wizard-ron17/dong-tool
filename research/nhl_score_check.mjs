// The live maths against the fit's: every row through scripts/nhl-score.js pair() / chances() with the numbers research/nhl_score.py just wrote (it prints
// its own with CHECK=1 to .cache/nhl_score/check.csv).   CHECK=1 python3 research/nhl_score.py ; node research/nhl_score_check.mjs
import fs from 'node:fs'; import path from 'node:path'; import { pair, chances, COLS } from '../scripts/nhl-score.js';
const C = path.join(import.meta.dirname, '.cache', 'nhl_score'), csv = (f) => { const [h, ...L] = fs.readFileSync(path.join(C, f), 'utf8').trim().split('\n').map((l) => l.split(',')); return L.map((l) => Object.fromEntries(h.map((k, i) => [k, l[i]]))); };
const K = JSON.parse(fs.readFileSync(path.join(C, 'check-model.json'))), S = new Map(); for (const r of csv('rows.csv')) { const g = S.get(r.gid) || {}; g[r.hm] = Object.fromEntries([...COLS, 'lv'].map((c) => [c, +r[c]])); S.set(r.gid, g); }
let n = 0, a = 0, b = 0; for (const x of csv('check.csv')) { const g = S.get(x.gid), v = pair(g[1], g[0], g[1].lv, K), c = chances(v.h, v.a, K); n++; a = Math.max(a, Math.abs(v.h - x.lh), Math.abs(v.a - x.la)); b = Math.max(b, Math.abs(c.win - x.pw)); }
console.log(`${n} games: goals off by at most ${a.toExponential(1)}, win chance ${b.toExponential(1)}`); if (!n || a > 1e-6 || b > 1e-6) process.exit(1);
