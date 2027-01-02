// scripts/mlb-steal.js replayed on every game since 2024 against research/mlb_steal.py's own prices.   python3 research/mlb_steal.py; node research/mlb_steal_parity.mjs
import fs from 'node:fs'; import { newRun, rollRun, addRun, steal } from '../scripts/mlb-steal.js';
const H = new URL('.', import.meta.url), R = JSON.parse(fs.readFileSync(new URL('.cache/mlb_engine/steal.json', H))), S = JSON.parse(fs.readFileSync(new URL('mlb_steal.json', H))), r = newRun(); let i = 0, yr = R[0][0].slice(0, 4), n = 0, worst = 0;
while (i < R.length) {
  const d = R[i][0]; let e = i; while (e < R.length && R[e][0] === d) e++; if (d.slice(0, 4) !== yr) { rollRun(r); yr = d.slice(0, 4); }
  if (d >= '2025-04-15') for (let k = i; k < e; k++) { const [, , b, cat, sp, L, h, slot, start, , , , , p] = R[k]; if (!start || p == null) continue; const q = steal(r, { b, cat, sp, L, h, slot }, S), x = Math.abs(q - p); n++; if (x > worst) worst = x; }
  for (let k = i; k < e; k++) { const [, , b, cat, sp, , , , , on, att, sb, pa] = R[k]; addRun(r, { b, cat, sp, on, att, sb, pa }); } i = e;
}
console.log(n, 'prices, worst gap', worst); if (!(n > 80000 && worst < 1e-9)) process.exit(1);
