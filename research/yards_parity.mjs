// Parity replay (2026-12-09): the build's skillYardsFeatures() + scoreMu() for every 2025 player-week, to diff
// against research/yards.py's skill frame row by row (research/yards_parity.py). The live yards board ran ~6% low
// (receiving) through 2026 week 13 while research's own walk-forward ran a little high.
//   node research/yards_parity.mjs   -> research/.cache/yds_parity_<season>.csv
import fs from 'node:fs';
import { loadPlayers, loadSnapLog, loadPbpLogs } from '../scripts/picks.js';
import { skillYardsFeatures, scoreMu } from '../scripts/yards.js';
const SEASON = +(process.argv[2] || 2025);
const { xwalk } = await loadPlayers();
const snapLog = await loadSnapLog([2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026].filter(y => y <= SEASON), xwalk);
const { recLog, rushLog } = await loadPbpLogs([SEASON - 1, SEASON]);
const cols = ['ryds_prior', 'tgt_prior', 'rush_prior', 'car_prior', 'rr_prior', 'snap_l3', 'share_l3', 'ryds_l3', 'rush_l3', 'car_l3', 'rr_l3', 'ypt', 'ypc', '_games'];
const out = ['pid,season,week,position,' + cols.join(',') + ',mu_rec,mu_rush,mu_rr'];
for (const [pid, arr] of snapLog) for (const e of arr) {
  if (e.season !== SEASON || !['RB', 'WR', 'TE'].includes(e.position)) continue;
  const f = skillYardsFeatures({ pid, position: e.position, season: SEASON, week: e.week, snapLog, recLog, rushLog, implied: 22.5, spread: 0, floor: SEASON - 1 });
  if (!f) continue;
  out.push([pid, SEASON, e.week, e.position, ...cols.map(c => f[c]), scoreMu('rec', f), scoreMu('rush', f), scoreMu('rr', f)].join(','));
}
fs.mkdirSync('research/.cache', { recursive: true });
fs.writeFileSync(`research/.cache/yds_parity_${SEASON}.csv`, out.join('\n'));
console.log(out.length - 1, 'rows');
