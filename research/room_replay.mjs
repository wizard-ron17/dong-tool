// 2026 boards rebuilt through the real buildPicks with the backfield step off and on, plus role boosts at other
// strengths (the 12/23 role re-run on the log-scale model).   node research/room_replay.mjs [season first last] -> research/.cache/room_replay_<season>_<first>.csv
import fs from 'node:fs';
import { fetchText, parseCsv, num } from '../scripts/nflverse.js';
import { buildPicks } from '../scripts/picks.js';
const S = +(process.argv[2] || 2026), first = +(process.argv[3] || 2), last = +(process.argv[4] || 16);
const { idx: gi, rows } = parseCsv(await fetchText('https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv'));
const G = (r, k) => r[gi[k]];
const schedule = rows.filter(r => +G(r, 'season') === S).map(r => ({ gameId: G(r, 'game_id'), week: +G(r, 'week'), type: G(r, 'game_type'),
  gameday: G(r, 'gameday'), gametime: G(r, 'gametime') || null, away: G(r, 'away_team'), home: G(r, 'home_team'),
  spread: num(G(r, 'spread_line')), total: num(G(r, 'total_line')), awayScore: num(G(r, 'away_score')), homeScore: num(G(r, 'home_score')), roof: G(r, 'roof'), stadium: G(r, 'stadium') }));
const scheduleAll = rows.filter(r => +G(r, 'season') >= S - 1 && +G(r, 'season') <= S).map(r => ({ season: +G(r, 'season'), week: +G(r, 'week'), home: G(r, 'home_team'), away: G(r, 'away_team'),
  spread: num(G(r, 'spread_line')), total: num(G(r, 'total_line')) }));
const out = ['v,season,week,board,pid,name,team,mu,roleX,depth'];
for (let wk = first; wk <= last; wk++) {
  for (const [v, o] of [['off', { roomX: 0 }], ['on', {}], ['up75', { roleUp: 0.75 }]]) {
    let P; try { P = await buildPicks({ schedule, historySeason: S, upcomingSeason: S, target: { season: S, week: wk }, scheduleAll, ...o }); } catch (e) { console.log('fail', wk, v, e.message); continue; }
    if (!P) continue;
    const add = (m, l) => { for (const r of l) if (!r.f?.thinRole) out.push([v, S, wk, m, r.pid, r.name.replace(/,/g, ''), r.team, r.mu, r.f?.roleX ?? 1, r.f?.depth ?? ''].join(',')); };
    for (const [m, l] of Object.entries(P.yards || {})) add(m, l);
    add('recn', P.receptions || []);
  }
  console.error('week', wk, out.length - 1); fs.writeFileSync(`research/.cache/room_replay_${S}_${first}.csv`, out.join('\n'));
}
