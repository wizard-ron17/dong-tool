// Soccer anytime-goal research rows: replay every cached MLS final in order
// through the build's own history and features (scripts/soccer-goals.js), and
// before each game write one row per player in either side's rotation: his
// features as the build would see them, the line's expected goals for his team,
// and what happened. Rows go to research/.cache/soccer/goal_rows.csv for
// research/soccer_goals.py. Needs research/soccer_fetch.mjs first.
import fs from 'node:fs';
import { freshGoalState, applyGoalGame, goalFeatures, teamFeatures, cardFeatures, cardTeam } from '../scripts/soccer-goals.js';
import { xaOf } from '../scripts/soccer-state.js';
import { lineGoals } from '../scripts/soccer-lines.js';

const LG = process.argv[2] || 'mls';      // a league key (scripts/soccer-leagues.js)
const DIR = new URL(LG === 'mls' ? './.cache/soccer/' : `./.cache/soccer/${LG}/`, import.meta.url);
const games = fs.readdirSync(DIR).filter(f => /^games-\d{4}\.json$/.test(f))
  .flatMap(f => Object.values(JSON.parse(fs.readFileSync(new URL(f, DIR), 'utf8')).games))
  .filter(g => g.slug !== 'all-star-game')
  .sort((a, b) => (a.start || a.date).localeCompare(b.start || b.date) || a.id.localeCompare(b.id));

// who made the chances (research/soccer_chances.mjs), and the first goal: 1 his; bfirst 1 = on the pitch before it (or no goal came), so a bet on him stood
const CH = JSON.parse(fs.readFileSync(new URL('chances.json', DIR), 'utf8')), KEYS = ['six', 'mid', 'side', 'out'];
for (const g of games) { const c = CH[g.id]; for (const p of g.players) p.xa = c ? xaOf(c.p[p.pid] && Object.fromEntries(KEYS.map((k, i) => [k, c.p[p.pid][i]]))) : null; }
const firstOf = (g, p) => { if (!p) return { first: 0, bfirst: 0 }; const x = (g.goals || []).find(x => x.kind !== 'Own goal' && x.m <= 90), on = p.starter ? 0 : (g.len || 90) - p.min;
  return { first: x?.pid === p.pid ? 1 : 0, bfirst: p.starter || (on < 90 && on < (x ? x.m : 999)) || x?.pid === p.pid ? 1 : 0 }; };
// fouls (research/soccer_fouls.mjs) and cards, together: a game without fouls has no reliable cards either
const FO = JSON.parse(fs.readFileSync(new URL('./.cache/soccer/fouls.json', import.meta.url), 'utf8'));
for (const g of games) { g.fo = FO[g.id]; for (const p of g.players) p.fo = g.fo ? [...(g.fo[p.pid] || [0, 0]).slice(0, 2), p.yc || p.rc ? 1 : 0] : null; }
const GS = freshGoalState();
const COLS = ['gid', 'date', 'season', 'slug', 'team', 'opp', 'home', 'imp', 'oppImp', 'tsh', 'tsot', 'osha', 'osota', 'tn', 'on', 'pid', 'name', 'pos', 'min5', 'lastSt', 'subs5', 'stMin', 'subMin', 'nSt', 'nSub', 'st10', 'rmin', 'rsh', 'rsot', 'st5', 'lastMin', 'apps', 'min', 'np', 'sh', 'sot', 'pkShare', 'pkN', 'teamGames', 'xmin', 'xa', 'x8min', 'xa8',
  'cmin', 'cards', 'fc', 'fw', 'c8min', 'fc8', 'lyc', 'tyc', 'oyca', 'tfl', 'ofla', 'lfl', 
  'played', 'started', 'squad', 'mins', 'npg', 'pkg', 'pka', 'goals', 'shots', 'sots', 'asts', 'first', 'bfirst', 'card', 'cknown', 'fouls'];
const out = [COLS.join(',')];
let n = 0;
for (const g of games) {
  const L = lineGoals(g.line);
  for (const [ab, opp, home] of [[g.home.ab, g.away.ab, 1], [g.away.ab, g.home.ab, 0]]) {
    const did = new Map(g.players.filter(p => p.team === ab).map(p => [p.pid, p]));
    const tf = teamFeatures(GS, ab, opp), ct = cardTeam(GS, ab, opp);
    const bench = new Set(g.bench?.[ab] || []);
    for (const [pid, P] of Object.entries(GS.players)) {
      if (P.team !== ab) continue;
      const f = goalFeatures(GS, pid, ab); if (!f) continue;
      const p = did.get(pid);
      const row = { gid: g.id, date: g.date, season: g.season ?? g.date.slice(0, 4), slug: g.slug, team: ab, opp, home,
        imp: L ? (home ? L.impHome : L.impAway) : '', oppImp: L ? (home ? L.impAway : L.impHome) : '', ...tf, pid, name: JSON.stringify(P.name || ''), ...f, ...cardFeatures(GS, pid), ...ct,
        played: p ? 1 : 0, started: p?.starter ? 1 : 0, squad: p || bench.has(pid) ? 1 : 0, mins: p?.min || 0, npg: p ? p.g - (p.pk || 0) : 0, pkg: p?.pk || 0, pka: p?.pka || 0, goals: p?.g || 0, shots: p?.sh || 0, sots: p?.sot || 0, asts: p?.a || 0, ...firstOf(g, p), card: p?.fo?.[2] || 0, cknown: g.fo ? 1 : 0, fouls: p?.fo?.[0] || 0 };
      out.push(COLS.map(c => row[c] ?? '').join(',')); n++;
    }
  }
  applyGoalGame(GS, g);
}
fs.writeFileSync(new URL('goal_rows.csv', DIR), out.join('\n'));
console.log(`${games.length} games replayed, ${n} player rows -> ${LG} goal_rows.csv`);
