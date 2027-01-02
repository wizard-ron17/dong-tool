// Fills mlb/engine-record.json with 2026 as a replay: every game priced by the final engine from what was known before it, with the line-up that really
// started and the closing total where we have one. First: node research/mlb_engine.mjs sim 4000 <0-4> 5 '{"tt":1}' site   (with B25=1: 2025's weights), and python3 research/mlb_record_truth.py
import fs from 'node:fs'; import * as Q from '../scripts/mlb-record.js';
const C = new URL('./.cache/mlb_engine/', import.meta.url), J = (f) => JSON.parse(fs.readFileSync(new URL(f, C))), T = J('truth.json'), R = Q.blank(), by = {}, atLeast = (D) => { let x = 1; return D.slice(0, -1).map((p) => Math.max(0, x -= p)); }, mean = (D) => D.reduce((s, p, i) => s + p * i, 0);
for (let i = 0; i < 5; i++) for (const g of J(`site-${i}.json`)) if (g.d > '2026') (by[g.d] ??= []).push(g);
let n = 0, miss = 0;
for (const d of Object.keys(by).sort()) {
  const rows = []; for (const g of by[d]) for (const h of [0, 1]) {
    g.ids[h].forEach((b, i) => { const t = T.bat[g.g + '|' + b]; if (!t) { miss++; return; } const e = {}; for (const [k, v] of Object.entries(Q.BAT)) { const A = k === 'sb' ? (t.sb == null ? null : [t.sb]) : atLeast(g.bat[h][i][k]), L = A && Q.line(A); if (A) e[v] = [+(k === 'sb' ? A[0] : mean(g.bat[h][i][k])).toFixed(3), L, +A[L - 1].toFixed(3)]; } rows.push([0, b, t.n, t.t, t.o, h, g.g, e]); });
    const p = g.sp[h], t = T.arm[g.g + '|' + p]; if (!t) { miss++; continue; } const e = {}; for (const [k, v] of Object.entries(Q.ARM)) { const A = atLeast(g.arm[h][k]), L = Q.line(A); e[v] = [+mean(g.arm[h][k]).toFixed(3), L, +A[L - 1].toFixed(3)]; } rows.push([1, p, t.n, t.t, t.o, 1 - h, g.g, e]);
  }
  const x = (r) => r[0] ? T.arm[r[6] + '|' + r[1]].y : T.bat[r[6] + '|' + r[1]].y; n += Q.grade(R, d, rows, (r) => { const v = x(r), K = Object.values(r[0] ? Q.ARM : Q.BAT); return Object.fromEntries(K.map((k, i) => [k, v[i]])); });
}
R.replay = Object.keys(R.days).sort().at(-1); fs.writeFileSync(new URL('../mlb/engine-record.json', import.meta.url), JSON.stringify(R)); console.log(Object.keys(R.days).length, 'days', n, 'rows', miss, 'without a box score', (JSON.stringify(R).length / 1024).toFixed(0) + ' KB');
const S = {}; for (const D of Object.values(R.days)) for (const [k, v] of Object.entries(D)) v.forEach((x, i) => { (S[k] ??= new Array(8).fill(0))[i] += x; }); for (const [k, v] of Object.entries(S)) console.log(k.padEnd(5), 'n', v[0], 'over', (v[1] / v[0] * 100).toFixed(1), 'said', (v[2] / v[0] * 100).toFixed(1), '| top 10 over', (v[4] / v[3] * 100).toFixed(1), 'said', (v[5] / v[3] * 100).toFixed(1), '| miss', (v[6] / v[0]).toFixed(2), 'll', (v[7] / v[0]).toFixed(4));
