// A cup's research rows (ucl, uel): replay every cached final of its clubs (all competitions, research/soccer_cup_fetch.mjs)
// through the build's own history and features, and before each CUP game write one row per player in either rotation.
// The same columns as research/soccer_goals_rows.mjs, plus the cup-only inputs (cupFeatures), so soccer_goals.py and
// soccer_shots.py run on it unchanged.   node research/soccer_cup_rows.mjs ucl
import fs from 'node:fs';
import { freshGoalState, applyGoalGame, goalFeatures, teamFeatures, cupFeatures, cardFeatures, cardTeam } from '../scripts/soccer-goals.js';
import { xaOf } from '../scripts/soccer-state.js';
import { lineGoals, am2p, devig } from '../scripts/soccer-lines.js';
import { LEAGUES } from '../scripts/soccer-leagues.js';
const L0 = LEAGUES[process.argv[2] || 'ucl'], DIR = new URL(`./.cache/soccer/${L0.key}/`, import.meta.url), CUP = L0.espn;
const games = fs.readdirSync(DIR).filter(f => /^games-\d{4}\.json$/.test(f))
  .flatMap(f => Object.values(JSON.parse(fs.readFileSync(new URL(f, DIR), 'utf8')).games)).filter(g => g.players?.length)
  .sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
// ESPN's lines on these games are true closes (against football-data's on the same league games: within 1 point, every
// season), except Bet365's 2023-24 totals (4.5 on everything). Those games take the over 2.5 that 2021-22's lines put
// beside the same favourite.
const p3 = (L) => devig([am2p(L.mlHome), am2p(L.mlDraw), am2p(L.mlAway)]);
const fitOU = (() => { let n = 0, sx = 0, sy = 0, xx = 0, xy = 0;
  for (const g of games) { const L = g.line; if (L?.book !== 'Bet365' || g.season > 2022 || L.over == null || L.under == null) continue; const P = p3(L); if (!P) continue;
    const x = Math.abs(P[0] - P[2]), y = devig([am2p(L.over), am2p(L.under)])[0]; n++; sx += x; sy += y; xx += x * x; xy += x * y; }
  const b = (n * xy - sx * sy) / (n * xx - sx * sx); return [(sy - b * sx) / n, b]; })();
console.log('over 2.5 beside a favourite:', fitOU.map(x => x.toFixed(3)).join(' + '), 'x gap');
const toAm = (p) => p >= .5 ? -100 * p / (1 - p) : 100 * (1 - p) / p;
function cupLine(L) {
  if (!L || L.book !== 'Bet365' || L.total === 2.5) return L;
  const P = p3(L); if (!P) return null; const o = fitOU[0] + fitOU[1] * Math.abs(P[0] - P[2]); return { ...L, total: 2.5, over: toAm(o), under: toAm(1 - o) };
}
// who made the chances (research/soccer_chances.mjs), and the first goal: 1 his; bfirst 1 = on the pitch before it (or no goal came), so a bet on him stood
const CH = JSON.parse(fs.readFileSync(new URL('chances.json', DIR), 'utf8')), KEYS = ['six', 'mid', 'side', 'out'];
for (const g of games) { const c = CH[g.id]; for (const p of g.players) p.xa = c ? xaOf(c.p[p.pid] && Object.fromEntries(KEYS.map((k, i) => [k, c.p[p.pid][i]]))) : null; }
const firstOf = (g, p) => { if (!p) return { first: 0, bfirst: 0 }; const x = (g.goals || []).find(x => x.kind !== 'Own goal' && x.m <= 90), on = p.starter ? 0 : (g.len || 90) - p.min;
  return { first: x?.pid === p.pid ? 1 : 0, bfirst: p.starter || (on < 90 && on < (x ? x.m : 999)) || x?.pid === p.pid ? 1 : 0 }; };
// fouls (research/soccer_fouls.mjs) and cards, together: a game without fouls has no reliable cards either
const FO = JSON.parse(fs.readFileSync(new URL('./.cache/soccer/fouls.json', import.meta.url), 'utf8'));
for (const g of games) { g.fo = FO[g.id]; for (const p of g.players) p.fo = g.fo ? [...(g.fo[p.pid] || [0, 0]).slice(0, 2), p.yc || p.rc ? 1 : 0] : null; }
const GS = freshGoalState(CUP);
const COLS = ['gid', 'date', 'season', 'slug', 'team', 'opp', 'home', 'imp', 'oppImp', 'uimp', 'tsh', 'tsot', 'osha', 'osota', 'tn', 'on', 'pid', 'name', 'pos', 'min5', 'lastSt', 'subs5', 'stMin', 'subMin', 'nSt', 'nSub', 'st10', 'rmin', 'rsh', 'rsot', 'st5', 'lastMin', 'apps', 'min', 'np', 'sh', 'sot', 'pkShare', 'pkN', 'teamGames', 'xmin', 'xa', 'x8min', 'xa8', 'cupN', 'cupSt', 'rest',
  'cmin', 'cards', 'fc', 'fw', 'c8min', 'fc8', 'lyc', 'tyc', 'oyca', 'tfl', 'ofla', 'lfl', 
  'played', 'started', 'squad', 'mins', 'npg', 'pkg', 'pka', 'goals', 'shots', 'sots', 'asts', 'first', 'bfirst', 'card', 'cknown', 'fouls'];
const out = [COLS.join(',')]; let n = 0;
for (const g of games) {
  const L = lineGoals(cupLine(g.line)); g.imp = L ? { [g.home.ab]: L.impHome, [g.away.ab]: L.impAway } : null;
  if (g.slug === CUP && g.season >= 2021) for (const [ab, opp, home] of [[g.home.ab, g.away.ab, 1], [g.away.ab, g.home.ab, 0]]) {
    const did = new Map(g.players.filter(p => p.team === ab).map(p => [p.pid, p])), tf = teamFeatures(GS, ab, opp), ct = cardTeam(GS, ab, opp), bench = new Set(g.bench?.[ab] || []);
    for (const [pid, P] of Object.entries(GS.players)) {
      if (P.team !== ab) continue;
      const f = goalFeatures(GS, pid, ab); if (!f) continue;
      const p = did.get(pid), c = cupFeatures(GS, pid, ab, g.date);
      const row = { gid: g.id, date: g.date, season: g.season, slug: g.slug, team: ab, opp, home, imp: L ? (home ? L.impHome : L.impAway) : '', oppImp: L ? (home ? L.impAway : L.impHome) : '', ...tf, pid, name: JSON.stringify(P.name || ''), ...f, ...cardFeatures(GS, pid), ...ct, ...c,
        played: p ? 1 : 0, started: p?.starter ? 1 : 0, squad: p || bench.has(pid) ? 1 : 0, mins: p?.min || 0, npg: p ? p.g - (p.pk || 0) : 0, pkg: p?.pk || 0, pka: p?.pka || 0, goals: p?.g || 0, shots: p?.sh || 0, sots: p?.sot || 0, asts: p?.a || 0, ...firstOf(g, p), card: p?.fo?.[2] || 0, cknown: g.fo ? 1 : 0, fouls: p?.fo?.[0] || 0 };
      out.push(COLS.map(c => row[c] ?? '').join(',')); n++;
    }
  }
  applyGoalGame(GS, g);
}
fs.writeFileSync(new URL('goal_rows.csv', DIR), out.join('\n'));
console.log(`${games.length} games replayed, ${n} cup rows`);
