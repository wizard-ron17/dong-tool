// Parity replay (12/02): the build's who-sits-by-name feature (nba-models.js pairHistory / pairF, off nba/gamelog.json
// + nba/pairs-prior.json + nba/priors.json) vs research/nba_pairs.py's own values (research/nba_pairs_parity.csv, from
// the research cache) on this season's games. Outs are research's: rotation players (10+ min) on the team who sat and
// played in one of its last 3 games.
//   python3 research/nba_pairs.py --export && node scripts/nba-pairs-parity.mjs
import fs from 'node:fs';
import { pairHistory, pairF, MODEL } from './nba-models.js';
const rd = (f) => JSON.parse(fs.readFileSync(new URL(f, import.meta.url), 'utf8'));
const GL = rd('../nba/gamelog.json'), prior = rd('../nba/pairs-prior.json'), priorPlayers = rd('../nba/priors.json').players;
const R = new Map(fs.readFileSync(new URL('../research/nba_pairs_parity.csv', import.meta.url), 'utf8').trim().split('\n').slice(1)
  .map(l => l.split(',')).map(([g, p, f]) => [`${g}|${p}`, +f]));
const P = MODEL.pairs;
const all = pairHistory(GL, prior, '9999', { priorPlayers });          // every game: who played, each team's games
const rG = new Set([...R.keys()].map(k => k.split('|')[0]));
const dates = [...new Set([...all.games.values()].flatMap(m => [...m].filter(([g]) => rG.has(g)).map(([, d]) => d)))].sort();
let n = 0, ae = 0, big = 0, sx = 0, sy = 0, sxy = 0, sxx = 0, syy = 0, miss = 0; const worst = [];
for (const d of dates) {
  const H = pairHistory(GL, prior, d, { priorPlayers });
  for (const [team, gm] of all.games) {
    const order = [...gm.entries()].sort((a, b) => a[1] < b[1] ? -1 : 1).map(x => x[0]);
    for (const [gid, gd] of gm) {
      if (gd !== d || !rG.has(gid)) continue;
      const tn = order.indexOf(gid), played = [], outs = [];
      for (const [pid, L] of Object.entries(all.pl)) {
        const k = L.findIndex(x => x[1] === gid); if (k >= 0) { if (L[k][2] === team) played.push(pid); continue; }
        let b = -1; for (let q = 0; q < L.length && L[q][0] < d; q++) b = q; if (b < 0 || L[b][2] !== team || !L[b][1]) continue;
        const nx = L[b + 1]; if (nx ? nx[2] !== team : (GL.n?.[pid]?.[1] ?? priorPlayers[pid]?.team) !== team) continue;
        if ((L[b][4] ?? -1) >= P.rotation_min && tn - order.indexOf(L[b][1]) <= P.new_absence_games) outs.push(pid);
      }
      for (const i of played) {
        const r = R.get(`${gid}|${i}`); if (r === undefined) { miss++; continue; }
        const f = pairF(H, team, i, outs), e = Math.abs(f - r);
        n++; ae += e; if (e > 0.5) { big++; worst.push([e, gid, team, i, f, r, outs.join(' ')]); }
        sx += f; sy += r; sxy += f * r; sxx += f * f; syy += r * r;
      }
    }
  }
}
const corr = (sxy / n - sx * sy / n / n) / Math.sqrt((sxx / n - (sx / n) ** 2) * (syy / n - (sy / n) ** 2));
console.log(`rows ${n} (${miss} not in research); corr ${corr.toFixed(4)}; mean |build - research| ${(ae / n).toFixed(4)} min of F (${(ae / n * P.b_pre).toFixed(4)} min projected); |diff| > 0.5: ${big}`);
for (const w of worst.sort((a, b) => b[0] - a[0]).slice(0, +(process.argv[2] || 0))) console.log(w.map(x => typeof x === 'number' ? x.toFixed(2) : x).join('  '));
