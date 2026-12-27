// A cup's research crawl (ucl: Champions League, uel: Europa League): every season's clubs (from the cup's own days), then every game each of them
// played in any competition that season and the one before, reduced by the build's own code. Lines are ESPN's, checked
// in research/soccer_cup_audit.py before use. Files: research/.cache/soccer/<cup>/games-<season>.json.
//   node research/soccer_cup_fetch.mjs ucl
import fs from 'node:fs';
import { get, pool, etDate, shiftDate, compact } from '../scripts/soccer-api.js';
import { LEAGUES, siteOf, seasonOf } from '../scripts/soccer-leagues.js';
import { reduceSummary } from '../scripts/soccer-state.js';
import { summaryLine } from '../scripts/soccer-lines.js';
import { clubFinals, cupSummary, clubKey } from '../scripts/soccer-cup.js';

const L = LEAGUES[process.argv[2] || 'ucl'], DIR = new URL(`./.cache/soccer/${L.key}/`, import.meta.url), today = etDate(), now = seasonOf(L, today);
fs.mkdirSync(DIR, { recursive: true });
const CF = new URL('clubs.json', DIR), clubs = fs.existsSync(CF) ? JSON.parse(fs.readFileSync(CF, 'utf8')) : {};
for (let y = L.from; y <= now; y++) {
  if (clubs[y] && y !== now) continue;
  const days = []; for (let d = `${y}-09-01`; d <= `${y + 1}-06-10` && d <= today; d = shiftDate(d, 1)) days.push(d);
  const set = {};
  await pool(days, 8, async d => { for (const e of (await get(`${siteOf(L.espn)}/scoreboard?dates=${compact(d)}`)).events || []) for (const c of e.competitions[0].competitors) set[c.team.id] = c.team.displayName; });
  clubs[y] = set; console.log(y, Object.keys(set).length, 'clubs');
}
fs.writeFileSync(CF, JSON.stringify(clubs));
// a game another cup's crawl already read is the same game
const got = {}; for (const k of Object.keys(LEAGUES).filter(k => LEAGUES[k].cup && k !== L.key)) { const D = new URL(`./.cache/soccer/${k}/`, import.meta.url); if (fs.existsSync(D)) for (const f of fs.readdirSync(D).filter(f => /^games-/.test(f))) Object.assign(got, JSON.parse(fs.readFileSync(new URL(f, D), 'utf8')).games); }
const pairs = new Map();                                   // season -> the clubs whose games in it are wanted
for (const [y, set] of Object.entries(clubs)) for (const id of Object.keys(set)) for (const s of [+y - 1, +y]) (pairs.get(s) || pairs.set(s, new Set()).get(s)).add(id);
const want = new Map(); for (const [s, ids] of pairs) for (const f of await clubFinals([...ids], [s])) want.set(f.id, f);
const by = {}; for (const f of want.values()) (by[seasonOf(L, f.date)] ||= []).push(f);
for (const [y, list] of Object.entries(by)) {
  const file = new URL(`games-${y}.json`, DIR), have = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { season: +y, games: {} };
  for (const f of list) if (!have.games[f.id] && got[f.id]) have.games[f.id] = { ...got[f.id], season: +y };
  const todo = list.filter(f => !have.games[f.id]); let bad = 0, n = 0;
  await pool(todo, 8, async f => { try { const s = await cupSummary(f.id); have.games[f.id] = { ...reduceSummary(s, f, clubKey), start: f.start, season: +y, line: summaryLine(s) }; if (++n % 400 === 0) console.log(`  ${y}: ${n}/${todo.length}`); } catch (e) { bad++; } });
  fs.writeFileSync(file, JSON.stringify(have));
  console.log(`${y}: ${Object.keys(have.games).length} finals (${todo.length} new, ${bad} failed), ${list.filter(f => f.slug === L.espn).length} in the cup`);
}
