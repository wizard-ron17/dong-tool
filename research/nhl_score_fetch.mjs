// NHL final score (12/31): every game's play-by-play and closing lines, one small file each, for research/nhl_score.py.
//   node research/nhl_score_fetch.mjs pbp  [season ...]     api-web play-by-play: goals, shots with places, goalies in net, who dressed, how it ended
//   node research/nhl_score_fetch.mjs odds [season ...]     ESPN's lines, every book it keeps (closing where it has one)
// Saved in research/.cache/nhl_score (not /tmp: the 9/30 copy was wiped). Finals only, regular season and playoffs; a re-run gets what's missing.
import fs from 'node:fs';
import path from 'node:path';
const DIR = path.join(import.meta.dirname, '.cache', 'nhl_score'), [what, ...only] = process.argv.slice(2);
const SEASONS = only.length ? only : ['20212022', '20222023', '20232024', '20242025', '20252026', '20262027'];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let slow = 0;
// the league's site answers a fast run with 429 and "retry after 5": one request at a time there, a gap between, and the wait it asks for
let nhlAt = 0, gap = 450;
async function get(url) {
  const nhl = url.includes('nhle.com');
  for (let i = 1; i <= 6; i++) {
    if (nhl) { const t = Math.max(Date.now(), nhlAt); nhlAt = t + gap; await wait(t - Date.now()); }
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(30e3) }); if (r.ok) return await r.json(); if (r.status === 404) return null;
      if (r.status === 429 || r.status === 403) { const s = (+r.headers.get('retry-after') || 5) * 1000 + 1000; slow++; if (nhl) { nhlAt = Math.max(nhlAt, Date.now() + s); gap = Math.min(1500, gap + 50); } else await wait(s * i); continue; }
    } catch {}
    await wait(500 * i);
  }
  return undefined;
}
async function pool(jobs, n, fn) { let i = 0, ok = 0, bad = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < jobs.length) { const j = jobs[i++]; (await fn(j).catch(() => false)) ? ok++ : bad++; if ((ok + bad) % 200 === 0) console.log(`${ok + bad}/${jobs.length}, ${bad} failed, ${slow} slowed, gap ${gap}ms`); } })); console.log(`done: ${ok} saved, ${bad} failed of ${jobs.length}`); }
const KIND = { goal: 'g', 'shot-on-goal': 's', 'missed-shot': 'm' }, sec = (t) => { const [m, s] = String(t || '0:00').split(':'); return +m * 60 + +s; };
const today = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);

async function games(season) {
  const f = path.join(DIR, season, 'games.json'), y = +season.slice(0, 4); fs.mkdirSync(path.dirname(f), { recursive: true });
  if (fs.existsSync(f) && season !== SEASONS.at(-1)) return JSON.parse(fs.readFileSync(f));
  const G = new Map(); let d = `${y}-09-25`;
  while (d && d < `${y + 1}-07-10` && d <= today) {
    const w = await get(`https://api-web.nhle.com/v1/schedule/${d}`); if (!w) throw new Error('schedule ' + d);
    for (const x of w.gameWeek) for (const g of x.games) if ([2, 3].includes(g.gameType) && ['OFF', 'FINAL'].includes(g.gameState) && String(g.season) === season)
      G.set(g.id, { gid: g.id, date: x.date, start: g.startTimeUTC, type: g.gameType, neutral: g.neutralSite ? 1 : 0, home: g.homeTeam.abbrev, away: g.awayTeam.abbrev, hs: g.homeTeam.score, as: g.awayTeam.score, end: g.gameOutcome?.lastPeriodType });
    d = w.nextStartDate;
  }
  const out = [...G.values()].sort((a, b) => a.gid - b.gid); fs.writeFileSync(f, JSON.stringify(out)); return out;
}
if (what === 'pbp') {
  const jobs = []; for (const s of SEASONS) { const g = await games(s); console.log(s, g.length, 'finals'); for (const x of g) if (!fs.existsSync(path.join(DIR, s, `${x.gid}.json`))) jobs.push([s, x]); }
  await pool(jobs, 2, async ([s, x]) => {
    const d = await get(`https://api-web.nhle.com/v1/gamecenter/${x.gid}/play-by-play`); if (!d?.plays?.length || !d.rosterSpots?.length) return false;
    const side = {}, shots = [];
    for (const p of d.plays) {
      const per = p.periodDescriptor?.number, k = KIND[p.typeDescKey], t = p.details || {}; if (per && p.homeTeamDefendingSide) side[per] = p.homeTeamDefendingSide[0];
      if (k) shots.push([per, sec(p.timeInPeriod), k, t.xCoord ?? null, t.yCoord ?? null, t.shotType ?? null, t.shootingPlayerId || t.scoringPlayerId || null, t.goalieInNetId || null, t.eventOwnerTeamId === d.homeTeam.id ? 1 : 0, p.situationCode, p.periodDescriptor?.periodType]);
    }
    const on = (id) => d.rosterSpots.filter((r) => r.teamId === id).map((r) => [r.playerId, r.positionCode]);
    fs.writeFileSync(path.join(DIR, s, `${x.gid}.json`), JSON.stringify({ ...x, hs: d.homeTeam.score, as: d.awayTeam.score, end: d.gameOutcome?.lastPeriodType, side, on: { h: on(d.homeTeam.id), a: on(d.awayTeam.id) }, shots })); return true;
  });
} else if (what === 'odds') {
  const AB = { LA: 'LAK', NJ: 'NJD', SJ: 'SJS', TB: 'TBL', UTAH: 'UTA', MON: 'MTL' }, am = (x) => { const v = parseFloat(String(x ?? '').replace('+', '')); return Number.isFinite(v) ? v : null; }, jobs = [];
  for (const s of SEASONS) for (const d of [...new Set((await games(s)).map((g) => g.date))]) { const f = path.join(DIR, s, `odds-${d}.json`); if (!fs.existsSync(f)) jobs.push([d, f]); }
  await pool(jobs, 5, async ([d, f]) => {
    const sb = await get(`https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard?dates=${d.replace(/-/g, '')}`); if (!sb) return false; const out = [];
    for (const ev of sb.events || []) {
      const t = Object.fromEntries(ev.competitions[0].competitors.map((c) => [c.homeAway, AB[c.team.abbreviation] || c.team.abbreviation])), o = await get(`https://sports.core.api.espn.com/v2/sports/hockey/leagues/nhl/events/${ev.id}/competitions/${ev.id}/odds`); if (o === undefined) return false;
      const bk = (o?.items || []).map((i) => { const c = i.close || {}, ml = (x) => am(x?.close?.moneyLine?.american) ?? x?.moneyLine ?? null; return { b: i.provider?.name, cl: i.close ? 1 : 0, t: am(c.total?.american) ?? i.overUnder ?? null, o: am(c.over?.american) ?? i.overOdds ?? null, u: am(c.under?.american) ?? i.underOdds ?? null, h: ml(i.homeTeamOdds), a: ml(i.awayTeamOdds) }; }).filter((x) => !/live/i.test(x.b || ''));
      if (bk.length) out.push({ home: t.home, away: t.away, bk });
    }
    fs.writeFileSync(f, JSON.stringify(out)); return true;
  });
}
