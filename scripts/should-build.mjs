// Should this scheduled build run? Prints `run=true|false` for $GITHUB_OUTPUT.
//
//   node scripts/should-build.mjs <mlb|nhl|nba|soccer> [event_name]
//
// The crons fire on a fixed clock; the season doesn't. On a game day every
// scheduled run goes ahead. On a day without games only the day's first run does
// (it settles yesterday's grading and today's slate). With no games for a week
// either way — the offseason, the All-Star break — only Monday's morning run
// (MLB: none at all until the week before Opening Day).
// A manual run (workflow_dispatch) always builds. If the schedule can't be
// read, build: a wasted run is cheaper than a stale site.
import fs from 'node:fs';
import { LEAGUES, LIVE, fileOf } from './soccer-leagues.js';
const [sport, event] = process.argv.slice(2);
const out = (run, why) => { console.log(`run=${run}`); console.error(`${sport}: ${run ? 'build' : 'skip'} — ${why}`); process.exit(0); };
if (event === 'workflow_dispatch') out(true, 'manual run');

const MORNING_UTC = 11;                       // the daily baseline run in every workflow
const now = new Date(), hour = now.getUTCHours(), monday = now.getUTCDay() === 1;
const et = (d) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const shift = (n) => et(new Date(now.getTime() + n * 86400000));
const today = shift(0), yday = shift(-1);

function firstToday() {
  const files = sport === 'soccer' ? LIVE.map(k => fileOf(LEAGUES[k], 'data.json')) : [`${sport}/data.json`];     // soccer: the newest league's build
  try { const t = files.map(f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')).generated; } catch (e) { return null; } }).filter(Boolean).sort().at(-1); if (t) return et(new Date(t)) < today; } catch (e) {}
  return hour === MORNING_UTC;
}

async function games(from, to) {
  if (sport === 'mlb') {
    const j = await (await fetch(`https://statsapi.mlb.com/api/v1/schedule?sportId=1&gameType=R,F,D,L,W&startDate=${from}&endDate=${to}`)).json();
    return (j.dates || []).flatMap(d => d.games.map(g => ({ date: d.date, done: g.status?.abstractGameState === 'Final' })));
  }
  if (sport === 'nhl') {
    const out = [];
    for (let d = from; d <= to; ) {           // /schedule/{date} returns that date's week
      const j = await (await fetch(`https://api-web.nhle.com/v1/schedule/${d}`)).json();
      for (const day of j.gameWeek || []) for (const g of day.games || [])
        if (day.date >= from && day.date <= to) out.push({ date: day.date, done: ['OFF', 'FINAL'].includes(g.gameState) });
      const last = (j.gameWeek || []).at(-1)?.date;
      if (!last || last < d) break;
      d = new Date(Date.parse(last + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
    }
    return out;
  }
  if (sport === 'nba' || sport === 'soccer') {
    // ESPN's NBA and soccer scoreboards take one date at a time (a range is a 400, or empty)
    const paths = sport === 'nba' ? ['basketball/nba'] : LIVE.map(k => `soccer/${LEAGUES[k].espn}`);     // any league's game is a game day
    const out = [];
    for (let d = from; d <= to; d = new Date(Date.parse(d + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10)) {
      const J = await Promise.all(paths.map(async (path) => (await fetch(`https://site.api.espn.com/apis/site/v2/sports/${path}/scoreboard?dates=${d.replace(/-/g, '')}`)).json()));
      for (const e of J.flatMap(j => j.events || [])) out.push({ date: d, done: e.competitions?.[0]?.status?.type?.state === 'post' });
    }
    return out;
  }
  throw new Error('unknown sport');
}

try {
  const g = await games(shift(-7), shift(7));
  if (g.some(x => x.date === today)) out(true, 'games today');
  if (g.some(x => x.date === yday && !x.done)) out(true, "last night's games still going");
  // MLB's offseason builds nothing: the site is a season wrap until a week before Opening Day (spring
  // training games aren't in this query, so the first regular-season week brings the builds back)
  if (!g.length && sport === 'mlb') out(false, 'MLB offseason — no game within a week; run it by hand to force one');
  // "the morning run" = the first run that starts today (ET), not one at 11 UTC: GitHub starts crons hours late or
  // drops them, so an hour check let MLS go unbuilt 11/08-11/12 (runs began 07:45, 02:32, 21:34 UTC...). The checkout
  // holds the last build's time; no `generated` field (MLB) falls back to the hour.
  if (!g.length) out(monday && firstToday(), 'offseason — first run on Mondays only');
  out(firstToday(), 'no games today — first run of the day only');
} catch (e) {
  out(true, `couldn't read the schedule (${e.message})`);
}
