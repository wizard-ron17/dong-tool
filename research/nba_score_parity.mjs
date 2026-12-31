// scripts/nba-score.js against research/nba_score.py (run `python3 research/nba_score.py --write` first): this season's games off
// the same box scores must match to the hundredth; then off the live game log, which is what the build reads.
import fs from 'node:fs';
import { SCORE, gamesOf, scoreState } from '../scripts/nba-score.js';
const J = JSON.parse(fs.readFileSync(new URL('./.cache/nba_score_parity.json', import.meta.url), 'utf8'));
const run = (games, lab) => {
  let n = 0, worst = 0, sum = 0, miss = 0; const got = {};
  scoreState().replay(games, (gid, p) => { got[gid + '|1'] = p.h; got[gid + '|0'] = p.a; });
  for (const [k, v] of Object.entries(J.want)) { if (got[k] == null) { miss++; continue; } const d = Math.abs(got[k] - v); n++; sum += d; worst = Math.max(worst, d); }
  console.log(`${lab}: ${n} team scores, average gap ${(sum / n).toFixed(4)}, worst ${worst.toFixed(3)}, missing ${miss}, extra ${Object.keys(got).length - n}`); return worst;
};
const w = run(J.games, 'same box scores');
const GL = JSON.parse(fs.readFileSync(new URL('../nba/gamelog.json', import.meta.url), 'utf8'));
run(gamesOf(GL, null), 'live game log   ');
if (w > 0.02 || SCORE.b.length !== SCORE.feats.length) { console.error('PARITY FAILED'); process.exit(1); }
