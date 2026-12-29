// Parity: the build's card price (scripts/soccer-cards.js) against research/soccer_cards.py on its last season's rows, same exported model.
//   python3 research/soccer_cards.py && node research/soccer_cards_parity.mjs
import fs from 'node:fs';
import { cardPrice } from '../scripts/soccer-cards.js';
const M = JSON.parse(fs.readFileSync(new URL('../soccer/cards-model.json', import.meta.url), 'utf8'));
const [h, ...rows] = fs.readFileSync(new URL('./.cache/soccer/cards_preds.csv', import.meta.url), 'utf8').trim().split('\n'), H = h.split(','), worst = {}; let n = 0;
for (const l of rows) {
  const v = l.match(/("(?:[^"]|"")*"|[^,]*)(,|$)/g).map(x => x.replace(/,$/, '')), r = Object.fromEntries(H.map((k, i) => [k, v[i] === '' ? null : isNaN(v[i]) ? v[i] : +v[i]]));
  const f = { ...r, min5: 1, st5: 0, lastSt: 0, subs5: 0, st10: 0 }, { ps, pb } = r; if (!(ps < 1 && pb / (1 - ps) < 1)) continue; n++;
  // a role model that answers with the research's own ps, pb
  const role = { start: [Math.log(ps / (1 - ps)), 0, 0, 0, 0, 0, 0, 0, 0, 0], sub: [Math.log(pb / (1 - ps) / (1 - pb / (1 - ps))), 0, 0, 0, 0, 0, 0, 0, 0, 0], benchOn: r.bo };
  const ctx = { imp: r.imp, oppImp: r.oppImp, home: r.home }, a = cardPrice(f, r, ctx, role, M, r.lg), x = cardPrice(f, r, ctx, role, M, r.lg, 'XI'), b = cardPrice(f, r, ctx, role, M, r.lg, 'bench');
  for (const [k, js, py] of [['card', a.p, r.p], ['in the XI', x.p, r.pst], ['off the bench', b.p, r.psub]]) worst[k] = Math.max(worst[k] || 0, Math.abs(js - py));
}
console.log(`${n} players, worst |build - research|:`, Object.fromEntries(Object.entries(worst).map(([k, v]) => [k, v.toExponential(1)])));
if (!n || Object.values(worst).some(v => !(v < 1e-6))) process.exit(1);
