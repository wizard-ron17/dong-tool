// The homer boards on the engine's price (1/02). build-data.js makes the rows (matchup factors, Bueno's screen) with the old price; build-mlb-engine.js runs next and
// calls swap(), which puts the engine's in: his price, 2+ homers, the game's first homer, why it is what it is, the Value list, each game's top pick, the slate log.
// So every page, preview, parlay leg and record reads one number. A game under way keeps what it had at first pitch. A row the engine priced says eng: 1; one it couldn't
// (no starter named yet) keeps the old price without it, and the page says it's a rough one. Graded in research/mlb_homer_swap.py.
import fs from 'node:fs'; import { PARTS } from './mlb-live.js';
export const BUENO_MAX_P = 0.10;      // longshots: about +900 or longer
export const BUENO_PCT = 0.6;         // "green" = top 40% of the slate on each of the three
export const BUENO_LIMIT = 12;
export const isBueno = (r) => r.pHR != null && r.pHR < BUENO_MAX_P && r.recentFormRatio != null && !!r.green && r.green.platoon >= BUENO_PCT && r.green.vuln >= BUENO_PCT && r.green.recent >= BUENO_PCT;
const byPrice = (a, b) => (b.pHR ?? 0) - (a.pHR ?? 0), r2 = (x) => Math.round(x * 100) / 100, lo = (p) => Math.log(p / (1 - p)), id = (x) => String(x ?? '');
/** data = mlb/data.json (changed in place), games = the engine's: bats (the nine) and more (men on the board but not in our expected nine, priced as if they start), each { id, hr, f1, w (why, on the log scale) }. -> how many rows it priced. */
export function swap(data, games) {
  const sched = data.todaySchedule || [], E = new Map(games.map((g) => [g.pk, g])), P = new Map(), sides = (g) => [[g.away, g.home], [g.home, g.away]];
  for (const g of sched) { const e = E.get(g.gamePk); if (!e || g.started) continue; sides(g).forEach(([s, o], h) => { for (const b of [...e.bats[h], ...(e.more || []).filter((x) => x.h === h)]) { const k = `${b.id}|${id(o.probablePitcherId)}`; P.set(k, b); if (!P.has(id(b.id))) P.set(id(b.id), b); } }); }
  const done = new Set(), open = new Set(); for (const g of sched) for (const [s, o] of sides(g)) { if (g.started) done.add(s.teamAbbr + '|' + id(o.probablePitcherId)); else open.add(s.teamAbbr); }
  const begun = (r) => !open.has(r.team) || done.has(r.team + '|' + id(r.oppPid)), rows = (data.picks || []).filter((r) => !begun(r));
  // his parts against the whole slate's line-ups, games under way too, so they don't drift as the day goes on
  const all = games.flatMap((g) => g.bats.flat()).filter((b) => b.w), avg = PARTS.map((_, i) => all.reduce((s, b) => s + b.w[i], 0) / Math.max(1, all.length)); let n = 0;
  for (const r of rows) {
    const b = P.get(`${r.pid}|${id(r.oppPid)}`) ?? (r.oppPid ? null : P.get(id(r.pid))); if (!(b?.hr[0] > 0)) { delete r.eng; continue; }
    r.eng = 1; r.pHR = b.hr[0]; r.p2HR = b.hr[1]; if (b.f1 != null) r.pFirstHR = b.f1; else delete r.pFirstHR; if (b.w) r.why = Object.fromEntries(PARTS.map((k, i) => [k, r2(Math.exp(b.w[i] - avg[i]))])); else delete r.why; n++;
  }
  for (const r of rows) r.bueno = isBueno(r); data.picks?.sort(byPrice);
  const kept = (data.value || []).filter(begun); data.value = [...kept, ...rows.filter((r) => r.bueno).sort(byPrice).slice(0, Math.max(0, BUENO_LIMIT - kept.length))].sort(byPrice);
  for (const g of sched) {      // the game's top pick: the likeliest man on the board, in this game
    const e = E.get(g.gamePk); if (!e || g.started) continue; const r = rows.filter((x) => x.eng && sides(g).some(([s, o]) => x.team === s.teamAbbr && (!x.oppPid || id(x.oppPid) === id(o.probablePitcherId)))).sort(byPrice)[0];
    if (r) g.topPick = { pid: r.pid, team: r.team, ...(r.pickScore != null ? { score: Math.round(r.pickScore * 10) / 10 } : {}), pHR: r.pHR, name: data.playerNames?.[r.pid] ?? r.pid }; if (e.nohr != null) (data.hrGames ??= {})[g.gamePk] = { pNoHR: e.nohr };
  }
  data.hrFrom = 'engine'; return n;
}
/** The slate log (slate-log.js) keeps the price the site showed; the old model's stays beside it as pOld, to grade the two against each other. Running it twice changes nothing. */
export function relog(file, games) {
  let j; try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return 0; } if (j.graded) return 0; let n = 0; const P = new Map(games.filter((g) => !g.started).flatMap((g) => [...g.bats.flat(), ...(g.more || [])].map((b) => [`${b.id}|${g.pk}`, b.hr[0]])));
  for (const r of j.rows) { const p = P.get(`${r.pid}|${r.pk}`); if (p > 0) { r.pOld ??= r.pHR; r.pHR = p; n++; } } if (n) fs.writeFileSync(file, JSON.stringify(j)); return n;
}
