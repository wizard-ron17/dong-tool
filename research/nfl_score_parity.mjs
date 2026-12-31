// scripts/nfl-score.js against research/nfl_score.py (run it with --write first), every game this season, live nflverse files.
import fs from 'node:fs';
import { parseCsv, fetchText } from '../scripts/nflverse.js';
import { SCORE, loadInputs, scoreState, gamesOf } from '../scripts/nfl-score.js';
const W = JSON.parse(fs.readFileSync(new URL('./.cache/nfl_score/parity.json', import.meta.url), 'utf8')), y = SCORE.start.season;
const { idx, rows } = parseCsv(await fetchText('https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv')), G = gamesOf(rows.filter((r) => +r[idx.season] === y), idx);
const D = await loadInputs(y); console.log(D.rows, 'rosters through week', D.lastRo); let n = 0, worst = 0, sum = 0; const off = {};
scoreState(D).replay(G, (g, p) => { for (const [k, v, F] of [[1, p.h, p.fh], [0, p.a, p.fa]]) { const w = W[`${g.id}|${k}`]; if (!w) continue; const d = Math.abs(v - w[0]); n++; sum += d; worst = Math.max(worst, d); F.forEach((x, i) => { if (Math.abs(x - w[1][i]) > .005) off[SCORE.feats[i]] = (off[SCORE.feats[i]] || 0) + 1; }); } });
console.log(`${n} team scores of ${Object.keys(W).length}, average gap ${(sum / n).toFixed(4)}, worst ${worst.toFixed(3)}; inputs that differ:`, off); if (worst > .05 || !n) { console.error('PARITY FAILED'); process.exit(1); }
