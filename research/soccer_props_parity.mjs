// Parity: the build's assists, 2+, hat-trick and first-goal prices (scripts/soccer-props.js) against research/soccer_props.py on its last
// season's rows, same exported model.   python3 research/soccer_props.py && node research/soccer_props_parity.mjs
import fs from 'node:fs';
import { goalProps, assistPrice } from '../scripts/soccer-props.js';
import { roleProbs } from '../scripts/soccer-shots.js';
const PM = JSON.parse(fs.readFileSync(new URL('../soccer/props-model.json', import.meta.url), 'utf8'));
const [h, ...rows] = fs.readFileSync(new URL('./.cache/soccer/props_preds.csv', import.meta.url), 'utf8').trim().split('\n'), H = h.split(','), worst = {}; let n = 0;
for (const l of rows) {
  const v = l.match(/("(?:[^"]|"")*"|[^,]*)(,|$)/g).map(x => x.replace(/,$/, '')), r = Object.fromEntries(H.map((k, i) => [k, v[i]])), num = (x) => x === '' || x == null ? null : +x;
  const cup = r.lg === 'ucl' || r.lg === 'uel', f = { min5: 1, st5: 0, lastSt: 0, subs5: 0, st10: 0, apps: 10, lastMin: 0, pos: r.pos, stMin: num(r.stMin), subMin: num(r.subMin), xa: +r.xa, xmin: +r.xmin, xa8: +r.xa8, x8min: +r.x8min, sh: +r.sh, min: +r.min, uimp: cup ? num(r.uimp) : null };
  const ctx = { imp: +r.imp, oppImp: +r.oppImp }, ps = +r.ps, pb = +r.pb, P = { ps, pb, S: { mu: +r.ms }, B: { mu: +r.mb } };
  const G = { cal: { pre: { a: +r.a_pre, k: +r.k_pre } }, league: { imp: 1.4 }, roleMin: { start: 80, sub: 21 } }, q = goalProps(P, f, ctx, G, PM);
  // a role model that answers with the research's own ps, pb
  const role = { start: [Math.log(ps / (1 - ps)), 0, 0, 0, 0, 0, 0, 0, 0, 0], sub: [Math.log(pb / (1 - ps) / (1 - pb / (1 - ps))), 0, 0, 0, 0, 0, 0, 0, 0, 0], benchOn: +r.bo }, a = assistPrice(f, ctx, role, PM, r.lg), k = assistPrice(f, ctx, role, PM, r.lg, 'XI');
  if (!(ps < 1 && pb / (1 - ps) < 1)) continue; n++;
  for (const [nm, js, py] of [['2+', q.two.p, r.p2], ['2+ if he starts', q.two.st, r.p2s], ['hat trick', q.three.p, r.p3], ['hat trick if he starts', q.three.st, r.p3s], ['first', q.first.p, r.p1], ['first if he starts', q.first.st, r.p1s], ['assist', a.p, r.pa], ['assist, in the XI', k.p, r.pas]])
    worst[nm] = Math.max(worst[nm] || 0, Math.abs(js - +py));
}
console.log(`${n} players, worst |build - research|:`, Object.fromEntries(Object.entries(worst).map(([k, v]) => [k, v.toExponential(1)])));
if (Object.values(worst).some(v => !(v < 1e-6))) process.exit(1);
