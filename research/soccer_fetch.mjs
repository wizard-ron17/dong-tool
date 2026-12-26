// Soccer research crawl: every league final, reduced by the build's own
// reducer (scripts/soccer-state.js) so research and build read a game the same
// way, plus the game's pre-game line. MLS lines come off ESPN's summary
// (scripts/soccer-lines.js summaryLine). Europe's come from football-data.co.uk
// (the average closing 1X2 and over/under 2.5), because ESPN's stored odds for
// old European games were taken in play. One file per season in
// research/.cache/soccer/ (MLS) or research/.cache/soccer/<league>/
// (gitignored, rebuildable); a season already cached is only topped up.
//
//   node research/soccer_fetch.mjs              # MLS, 2022 .. this season
//   node research/soccer_fetch.mjs epl          # a league, every season
//   node research/soccer_fetch.mjs epl 2025     # one season (2025 = 2025-26)
import fs from 'node:fs';
import { get, pool, etDate, compact } from '../scripts/soccer-api.js';
import { LEAGUES, siteOf, seasonOf, midSeason } from '../scripts/soccer-leagues.js';
import { reduceSummary } from '../scripts/soccer-state.js';
import { summaryLine } from '../scripts/soccer-lines.js';

const args = process.argv.slice(2), L = LEAGUES[args.find(a => LEAGUES[a]) || 'mls'], one = args.find(a => /^\d{4}$/.test(a));
const DIR = new URL(L.key === 'mls' ? './.cache/soccer/' : `./.cache/soccer/${L.key}/`, import.meta.url), SITE = siteOf(L.espn);
fs.mkdirSync(DIR, { recursive: true });
const today = etDate(), now = seasonOf(L, today);
const seasons = one ? [+one] : Array.from({ length: now - L.from + 1 }, (_, i) => L.from + i);

// ── football-data.co.uk: a season's closing odds, matched to ESPN's games by score, date and club name ──
const amer = (d) => (d > 1 ? (d >= 2 ? Math.round((d - 1) * 1e4) / 100 : -Math.round(1e4 / (d - 1)) / 100) : null);
async function fdRows(yr) {
  const code = `${String(yr).slice(2)}${String(yr + 1).slice(2)}`;
  const txt = (await (await fetch(`https://www.football-data.co.uk/mmz4281/${code}/${L.fd}.csv`)).text()).replace(/^﻿|^ï»¿/, '');
  const [h, ...rows] = txt.trim().split(/\r?\n/), H = h.split(',');
  return rows.map(r => Object.fromEntries(r.split(',').map((v, i) => [H[i], v]))).filter(r => r.HomeTeam).map(r => {
    const [d, m, y] = r.Date.split('/'), n = (k) => { const x = parseFloat(r[k]); return Number.isFinite(x) ? x : null; };
    return { date: `${y.length === 2 ? '20' + y : y}-${m}-${d}`, home: r.HomeTeam, away: r.AwayTeam, hg: +r.FTHG, ag: +r.FTAG, hs: n('HS'), as: n('AS'), hst: n('HST'), ast: n('AST'),
      line: { book: 'fd avg close', mlHome: amer(n('AvgCH')), mlDraw: amer(n('AvgCD')), mlAway: amer(n('AvgCA')), total: 2.5, over: amer(n('AvgC>2.5')), under: amer(n('AvgC<2.5')) } };
  });
}
/** Which ESPN club each football-data name is: the club sharing the most (date, home/away, score) results with it over the season. */
function clubMap(rows, G) {
  const tally = {}, day = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= 864e5;
  for (const r of rows) for (const g of G) if (g.home.score === r.hg && g.away.score === r.ag && day(g.date, r.date))
    for (const [n, ab] of [[r.home, g.home.ab], [r.away, g.away.ab]]) ((tally[n] ||= {})[ab] = (tally[n][ab] || 0) + 1);
  const map = {}; for (const [n, t] of Object.entries(tally)) map[n] = Object.entries(t).sort((a, b) => b[1] - a[1])[0][0];
  return map;
}

for (const yr of seasons) {
  const file = new URL(`games-${yr}.json`, DIR);
  const have = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { season: yr, games: {} };
  const sb = await get(`${SITE}/scoreboard?dates=${midSeason(L, yr)}`);
  const cal = [...new Set((sb.leagues?.[0]?.calendar || []).map(d => (typeof d === 'string' ? d : d.startDate || '').slice(0, 10)))]
    .filter(d => d && seasonOf(L, d) === yr && d <= today).sort();
  let lost = 0;
  const evs = (await pool(cal, 6, async (d) => { try { return (await get(`${SITE}/scoreboard?dates=${compact(d)}`)).events || []; } catch (e) { lost++; return []; } })).flat();
  const finals = [...new Map(evs.filter(e => e.competitions?.[0]?.status?.type?.state === 'post' && e.competitions[0].status.type.completed !== false)
    .map(e => [e.id, { id: e.id, date: etDate(new Date(e.date)), start: e.date, slug: e.season?.slug || null }])).values()];
  const todo = finals.filter(f => !have.games[f.id]);
  let n = 0, bad = 0;
  await pool(todo, 6, async (f) => {
    try {
      const s = await get(`${SITE}/summary?event=${f.id}`);
      const r = reduceSummary(s, f);
      have.games[f.id] = { ...r, start: f.start, season: yr, line: L.fd ? null : summaryLine(s) };
      if (++n % 100 === 0) console.log(`  ${L.key} ${yr}: ${n}/${todo.length}`);
    } catch (e) { bad++; console.warn(`  ${f.id}: ${e.message}`); }
  });
  const G = Object.values(have.games);
  let note = '';
  if (L.fd) {
    const rows = await fdRows(yr), map = clubMap(rows, G);
    const by = new Map(rows.map(r => [`${map[r.home]}|${map[r.away]}`, r]));
    let miss = [], score = 0;
    for (const g of G) { const r = by.get(`${g.home.ab}|${g.away.ab}`); if (!r) { miss.push(`${g.date} ${g.away.ab}@${g.home.ab}`); continue; }
      if (r.hg !== g.home.score || r.ag !== g.away.score) { score++; g.line = null; g.fd = null; continue; }      // a play-off between the same two clubs, not this row's game
      g.line = r.line.mlHome != null && r.line.over != null ? r.line : null; g.fd = [r.hs, r.as, r.hst, r.ast]; }
    const clubs = Object.keys(map).length, uniq = new Set(Object.values(map)).size;
    note = `; football-data ${rows.length} rows, ${clubs} clubs (${uniq} distinct), ${miss.length} games unmatched${miss.length ? ' ' + miss.slice(0, 4).join(', ') : ''}, ${score} scores differ`;
  }
  fs.writeFileSync(file, JSON.stringify(have));
  console.log(`${L.key} ${yr}: ${G.length} finals (${todo.length} new, ${bad} failed, ${lost} days lost), ${G.filter(g => g.line).length} with a full line, ${cal.length} match days${note}`);
}
