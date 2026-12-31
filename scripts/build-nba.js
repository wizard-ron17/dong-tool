// Ron's Hoop Tool — NBA data build. Mirrors build-nhl.js: fetch the open ESPN
// endpoints (no key), shape them, write nba/data.json. Sources:
//   core /seasons/{year}             -> which season we're in, and its phases
//   site /teams, v2 /standings       -> every club, its record
//   site /scoreboard?dates=a-b       -> the schedule window, lines, scores
//   site /summary?event=             -> each final's box score, the opening tip
//                                       and the first basket (player state)
//   site /injuries                   -> who's out
//
// Player state (nba/players.json) is the models' memory: every player's season
// totals, his last 10 games, starts, first baskets and tip record — updated from
// new finals only, never re-fetched. nba/priors.json (research/nba_priors_export.py)
// carries last season and seeds it, so opening night already has recent form.
// Nothing here needs editing next October: the season is read off the feed.
import fs from 'node:fs';
import { get, pool, SITE, SITE2, CORE, etDate, shiftDate, compact } from './nba-api.js';
import { reduceSummary, freshState, applyGame, BOX, STATE_VERSION } from './nba-state.js';
import { MODEL, fam, minutesInputs, projectMinutes, pairHistory, pairF, threesRate, oppThreesRatio, threesMu, threesLadder, pWinTip, pTeamFirst, fbWeight, ftWeight,
  teamGap, teamShare, teamLineup, teamUsual, balanceMinutes, statRate, statForm, statOpp, statMu, statLadder, statNearEven, doublesPrice } from './nba-models.js';
import { buildFun } from './nba-fun.js';
import { SCORE, gamesOf, scoreState } from './nba-score.js';
import { recapDetail, saveRecap, recapHas, savePrices, leagueRow, saveLeagueDays } from './nba-recap.js';
import { updateVideos } from './nba-video.js';

const AHEAD = 10;        // schedule days ahead
const BEHIND = 3;        // ...and behind (yesterday's finals stay on the schedule)
const RECAP_DAYS = 21;   // finals kept for the recap
const LEADERS = 250;     // players on the Stats board
const STATE_PATH = new URL('../nba/players.json', import.meta.url);
const PRIORS_PATH = new URL('../nba/priors.json', import.meta.url);
const OUT = new URL('../nba/data.json', import.meta.url);

const readJSON = (u, d) => { try { return JSON.parse(fs.readFileSync(u, 'utf8')); } catch (e) { return d; } };
const num = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? x : null; };
const PHASE = { 1: 'pre', 2: 'reg', 3: 'post', 4: 'off', 5: 'playin' };

// The NBA scoreboard takes one day at a time (a dates=a-b range is a 400, unlike
// the NFL's), so a window is fetched day by day and merged.
async function events(from, to) {
  const days = []; for (let d = from; d <= to; d = shiftDate(d, 1)) days.push(d);
  const all = await pool(days, 6, async (d) => { try { return (await get(`${SITE}/scoreboard?dates=${compact(d)}&limit=100`)).events || []; } catch (e) { return []; } });
  const byId = new Map(); for (const e of all.flat()) byId.set(e.id, e);
  return [...byId.values()];
}

// RotoWire's NBA lineups: each club's starting five, Expected until it's Confirmed
// (~30 min before tip). Starting tonight switches the minutes to research's lineup
// model (nba_minutes.py: a bench player moved into the five was 6.0 minutes short
// without it, 0.3 with it) — and the stat ladders were fit on those minutes.
// Fetched as any browser would, as the MLB build does; only a full five we can
// place on the roster is used. Returns gid -> team -> { status, ids: Set }.
const RW_NBA = { NYK: 'NY', SAS: 'SA', GSW: 'GS', NOP: 'NO', UTA: 'UTAH', WAS: 'WSH', PHO: 'PHX' };
const rwNorm = (n) => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[.'’-]/g, '').replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/\s+/g, ' ').trim();
async function rotowireStarters(boardDate, today, slate, rosters) {
  const url = boardDate === today ? 'https://www.rotowire.com/basketball/nba-lineups.php'
    : boardDate === shiftDate(today, 1) ? 'https://www.rotowire.com/basketball/nba-lineups.php?date=tomorrow' : null;
  const out = {}; if (!url || !slate.length) return out;
  let html = '';
  try { html = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (dong-tool)' } }).then(r => r.ok ? r.text() : ''); }
  catch (e) { console.warn(`  RotoWire lineups skipped: ${e.message}`); return out; }
  let used = 0, seen = 0;
  for (const b of html.split('<div class="lineup is-nba').slice(1)) {
    const abbrs = [...b.matchAll(/lineup__abbr">([A-Z]+)</g)].map(m => RW_NBA[m[1]] || m[1]);
    if (abbrs.length < 2) continue;
    const [visit, home] = abbrs, g = slate.find(x => x.home.ab === home && x.away.ab === visit);
    if (!g) continue;
    for (const [cls, team] of [['is-visit', visit], ['is-home', home]]) {
      const i = b.indexOf(`lineup__list ${cls}`); if (i < 0) continue;
      const list = b.slice(i, b.indexOf('</ul>', i)), cut = list.indexOf('MAY NOT PLAY');
      const five = (cut < 0 ? list : list.slice(0, cut));
      const status = /lineup__status is-confirmed/.test(five) ? 'confirmed' : /lineup__status is-expected/.test(five) ? 'expected' : null;
      const names = [...five.matchAll(/<li class="lineup__player[^"]*"[\s\S]*?<a title="([^"]+)"/g)].map(m => m[1]);
      seen++;
      const byName = new Map((rosters.get(team) || []).map(a => [rwNorm(a.displayName), a.id]));
      const ids = names.map(n => byName.get(rwNorm(n))).filter(Boolean);
      if (!status || names.length !== 5 || ids.length !== 5) {
        if (status && names.length === 5) console.warn(`  RotoWire ${team}: couldn't place ${names.filter(n => !byName.has(rwNorm(n))).join(', ')}`);
        continue;
      }
      (out[g.id] ||= {})[team] = { status, ids: new Set(ids.map(String)) };
      used++;
    }
  }
  console.log(`  RotoWire lineups: ${used}/${seen} starting fives placed (${boardDate})`);
  return out;
}

async function main() {
  const today = etDate();
  // ── 1) The season and its phases ──────────────────────────────────────
  const [y, m] = today.split('-').map(Number);
  const year = m >= 7 ? y + 1 : y;                 // ESPN names a season by its ending year
  const S = await get(`${CORE}/seasons/${year}`);
  const types = await get(S.types.$ref.replace('http:', 'https:'));
  const phases = [];
  for (const it of types.items || []) {
    const t = await get(it.$ref.replace('http:', 'https:'));
    phases.push({ id: +t.id, key: PHASE[+t.id] || String(t.id), name: t.name, start: t.startDate?.slice(0, 10), end: t.endDate?.slice(0, 10) });
  }
  const now = phases.find(p => p.start <= today && today < p.end) || phases[0];
  const label = S.displayName;
  console.log(`Season ${label}: ${now.name} (${now.start} → ${now.end})`);

  // ── 2) Teams and standings ────────────────────────────────────────────
  const tj = await get(`${SITE}/teams`);
  const teams = {};
  for (const x of tj.sports?.[0]?.leagues?.[0]?.teams || []) {
    const t = x.team;
    teams[t.abbreviation] = { id: t.id, ab: t.abbreviation, name: t.shortDisplayName, full: t.displayName, loc: t.location,
      color: t.color ? '#' + t.color : null, alt: t.alternateColor ? '#' + t.alternateColor : null,
      // both cuts, by what the feed labels them (ESPN's 500-dark folder is incomplete)
      logo: (t.logos || []).find(l => l.rel?.includes('default'))?.href || t.logos?.[0]?.href || null,
      logoDark: (t.logos || []).find(l => l.rel?.includes('dark') && !l.rel.includes('scoreboard'))?.href || null };
  }
  const st = await get(`${SITE2}/standings`);
  for (const conf of st.children || []) for (const e of conf.standings?.entries || []) {
    const t = teams[e.team.abbreviation]; if (!t) continue;
    const v = Object.fromEntries(e.stats.map(s => [s.name, s]));
    Object.assign(t, { conf: conf.abbreviation || (conf.name.startsWith('East') ? 'East' : 'West'),
      w: +(v.wins?.value ?? 0), l: +(v.losses?.value ?? 0), seed: +(v.playoffSeed?.value ?? 0) || null,
      ppg: num(v.avgPointsFor?.value), oppg: num(v.avgPointsAgainst?.value), streak: v.streak?.displayValue || null });
  }

  // ── 3) Schedule window: lines and scores ──────────────────────────────
  // ESPN's odds object (DraftKings): spread is the home line (negative = home favoured). The moneylines, the spread and
  // total prices and the opening numbers sit in moneyline / pointSpread / total { home|away|over|under: { open, close } }
  // (homeTeamOdds.moneyLine went empty in 2026-27). A game's odds drop off the scoreboard once it tips: carried below.
  const amN = (x) => { const v = parseFloat(String(x ?? '').replace(/^[ou]/, '')); return Number.isFinite(v) ? v : null; };
  function gameLines(o) {
    if (!o) return null;
    const sp = num(o.spread), tot = num(o.overUnder), M = o.moneyline || {}, S = o.pointSpread || {}, T = o.total || {};
    return { book: o.provider?.name || null, spread: sp, total: tot, detail: o.details || null,
      mlHome: amN(M.home?.close?.odds) ?? num(o.homeTeamOdds?.moneyLine), mlAway: amN(M.away?.close?.odds) ?? num(o.awayTeamOdds?.moneyLine),
      spHomeOdds: amN(S.home?.close?.odds), spAwayOdds: amN(S.away?.close?.odds), overOdds: amN(T.over?.close?.odds), underOdds: amN(T.under?.close?.odds),
      open: { spread: amN(S.home?.open?.line), total: amN(T.over?.open?.line), mlHome: amN(M.home?.open?.odds), mlAway: amN(M.away?.open?.odds) },
      // implied points: total/2 minus half the home spread (negative spread = home favoured)
      impHome: sp != null && tot != null ? +(tot / 2 - sp / 2).toFixed(1) : null,
      impAway: sp != null && tot != null ? +(tot / 2 + sp / 2).toFixed(1) : null };
  }
  const schedule = (await events(shiftDate(today, -BEHIND), shiftDate(today, AHEAD))).map(e => {
    const c = e.competitions[0], side = Object.fromEntries(c.competitors.map(x => [x.homeAway, x]));
    const lines = gameLines(c.odds?.[0]);
    const team = (x) => ({ ab: x.team.abbreviation, score: num(x.score), rec: x.records?.[0]?.summary || null });
    return { id: e.id, start: e.date, date: etDate(new Date(e.date)), type: e.season?.type ?? null,
      state: c.status?.type?.state || 'pre', detail: c.status?.type?.shortDetail || '', venue: c.venue?.fullName || null,
      note: c.notes?.[0]?.headline || null, home: team(side.home), away: team(side.away), lines };
  }).sort((a, b) => a.start.localeCompare(b.start));
  console.log(`Schedule: ${schedule.length} games ${shiftDate(today, -BEHIND)} → ${shiftDate(today, AHEAD)}`);

  // ── 4) Player state from new finals (regular season, play-in, playoffs) ─
  const priors = readJSON(PRIORS_PATH, null);
  let state = readJSON(STATE_PATH, null);
  // a new season, or a state from before a shape change (re-seeded only while no games of the season are in it)
  if (!state || state.season !== label || (state.version !== STATE_VERSION && !state.done.length)) state = freshState(label, priors);
  const seasonStart = phases.find(p => p.key === 'reg')?.start || now.start;
  const scanFrom = state.done.length ? shiftDate(today, -RECAP_DAYS) : seasonStart;
  // the recap also covers preseason finals (never the models' state), so its window always reaches back
  const recapFrom = shiftDate(today, -RECAP_DAYS);
  const finalsAll = [];
  var pastEvents = await events(scanFrom < recapFrom ? scanFrom : recapFrom, today);
  for (const e of pastEvents) {
    if (e.competitions?.[0]?.status?.type?.state !== 'post') continue;
    if (![1, 2, 3, 5].includes(e.season?.type)) continue;
    finalsAll.push({ id: e.id, date: etDate(new Date(e.date)), type: e.season.type });
  }
  const finals = finalsAll.filter(f => f.type !== 1 && f.date >= scanFrom);
  const seen = new Set(state.done), inRecap = recapHas();
  const todo = finals.filter(f => !seen.has(f.id)).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const recapTodo = finalsAll.filter(f => f.date >= recapFrom && !inRecap.has(f.id));
  const want = [...new Map([...todo, ...recapTodo].map(f => [f.id, f])).values()];
  const got = new Map(await pool(want, 6, async (f) => {
    try { const s = await get(`${SITE}/summary?event=${f.id}`); return [f.id, { s, r: reduceSummary(s, f) }]; } catch (e) { return [f.id, null]; }
  }));
  for (const f of todo) { const x = got.get(f.id); if (x?.r) applyGame(state, x.r); }

  console.log(`Player state: ${todo.length} new finals applied (${state.done.length} this season)`);
  console.log(`League days: ${saveLeagueDays(todo.map(f => { const x = got.get(f.id); return x?.r ? leagueRow(x.r) : null; }), label)} regular-season finals logged`);
  const recapKept = saveRecap(recapTodo.map(f => { const x = got.get(f.id); return x?.r ? recapDetail(x.s, f, x.r) : null; }), today, RECAP_DAYS, shiftDate);
  console.log(`Recap detail: ${recapTodo.length} new finals, ${recapKept} kept`);
  // the Recap's video: each final's YouTube reel, each double-double's own video or ESPN clips (scripts/nba-video.js); never fails the build
  try { await updateVideos(readJSON(new URL('../nba/recap.json', import.meta.url), { games: {} }).games, teams, { get }); }
  catch (e) { console.log(`Videos: skipped (${e.message})`); }
  // the season's game log, one row per player per game (the page's player card), from the same new finals
  {
    const GL_PATH = new URL('../nba/gamelog.json', import.meta.url);
    let GL = readJSON(GL_PATH, null);
    if (!GL || GL.season !== label) GL = { season: label, n: {},
      cols: ['gid', 'date', 'opp', 'home', 'st', 'min', 'pts', 'reb', 'ast', 'tpm', 'tpa', 'stl', 'blk', 'fgm', 'fga', 'to', 'tsc', 'osc'], p: {} };
    const evById = new Map(pastEvents.map(e => [e.id, e]));
    let added = 0;
    for (const f of todo) {
      const x = got.get(f.id); if (!x?.r || ![2, 3, 5].includes(f.type)) continue;
      const { g, players } = x.r, ev = evById.get(f.id);
      const score = Object.fromEntries((ev?.competitions?.[0]?.competitors || []).map(c => [c.team.abbreviation, num(c.score)]));
      for (const q of players) {
        if (q.dnp) continue;
        const rows = (GL.p[q.pid] ||= []); if (rows.some(r => r[0] === g.id)) continue;
        const opp = q.team === g.home ? g.away : g.home;
        rows.push([g.id, g.date, opp, q.team === g.home ? 1 : 0, q.st, Math.round(q.min), q.pts, q.reb, q.ast, q.tpm, q.tpa, q.stl, q.blk, q.fgm, q.fga, q.to, score[q.team] ?? null, score[opp] ?? null]);
        GL.n[q.pid] = [q.name, q.team, q.pos || null]; added++;
      }
    }
    // a final already applied before the log existed (or by a build that lost its log) is filled from the recap's box,
    // which keeps every recent final's line per player (no shooting splits there: those stay empty)
    let filled = 0;
    try {
      const RJ = JSON.parse(fs.readFileSync(new URL('../nba/recap.json', import.meta.url), 'utf8'));
      const have = new Set(Object.values(GL.p).flatMap(rows => rows.map(r => r[0])));
      for (const G of Object.values(RJ.games || {})) {
        if (have.has(G.gid) || ![2, 3, 5].includes(G.type) || G.date < (phases.find(p => p.key === 'reg')?.start || '')) continue;
        for (const [pid, b] of Object.entries(G.box || {})) {
          const [name, team, st, min, pts, reb, ast, stl, blk, tpm, tpa] = b, home = team === G.home, opp = home ? G.away : G.home;
          (GL.p[pid] ||= []).push([G.gid, G.date, opp, home ? 1 : 0, st, min, pts, reb, ast, tpm, tpa, stl, blk, null, null, null, home ? G.hs : G.as, home ? G.as : G.hs]);
          GL.n[pid] ||= [name, team, null]; filled++;
        }
      }
    } catch (e) { /* no recap yet */ }
    for (const rows of Object.values(GL.p)) rows.sort((a, b) => a[1].localeCompare(b[1]));
    fs.writeFileSync(GL_PATH, JSON.stringify(GL));
    console.log(`Game log: ${added} player-games added${filled ? `, ${filled} filled from the recap` : ''}, ${Object.keys(GL.p).length} players this season`);
  }

  // ── 5) Recap: the finals of the last three weeks, with each side's leaders ─
  const recap = [];
  if (finalsAll.length) {
    const recent = finalsAll.filter(f => f.date >= recapFrom).map(f => f.id);
    const byId = new Map(pastEvents.map(e => [e.id, e]));
    for (const id of recent) {
      const e = byId.get(id); if (!e) continue;
      const c = e.competitions[0], side = Object.fromEntries(c.competitors.map(x => [x.homeAway, x]));
      const lead = (x) => Object.fromEntries((x.leaders || []).map(L => [L.name, L.leaders?.[0] ? { pid: L.leaders[0].athlete?.id, name: L.leaders[0].athlete?.shortName, v: L.leaders[0].displayValue } : null]));
      recap.push({ id, date: etDate(new Date(e.date)), type: e.season?.type, note: c.notes?.[0]?.headline || null,
        home: { ab: side.home.team.abbreviation, score: num(side.home.score), leaders: lead(side.home) },
        away: { ab: side.away.team.abbreviation, score: num(side.away.score), leaders: lead(side.away) } });
    }
  }

  // ── 6) Injuries ───────────────────────────────────────────────────────
  const injuries = {};
  try {
    const ij = await get(`${SITE}/injuries`);
    for (const t of ij.injuries || []) for (const x of t.injuries || []) {
      const id = x.athlete?.links?.[0]?.href?.match(/\/id\/(\d+)/)?.[1] || x.athlete?.id; if (!id) continue;
      injuries[id] = { status: x.status || x.type?.description || null, detail: x.shortComment || null, date: x.date?.slice(0, 10) || null };
    }
  } catch (e) { console.log('injuries unavailable'); }

  // ── 7) Leader boards: this season, or last season's before opening night ─
  const played = Object.entries(state.players).filter(([, p]) => p.gp > 0);
  const fromPriors = played.length < 30;
  const src = fromPriors
    ? Object.entries(priors?.players || {}).filter(([, p]) => p.prev?.gp >= 10).map(([pid, p]) => [pid, { ...p, ...p.prev }])
    : played;
  const leaders = src.map(([pid, p]) => {
    const g = p.gp || 1, r = (k) => +(p[k] / g).toFixed(1);
    return { pid, name: p.name, team: p.team, pos: p.pos, gp: p.gp, gs: p.gs, min: r('min'), pts: r('pts'), reb: r('reb'), ast: r('ast'),
      tpm: r('tpm'), stl: r('stl'), blk: r('blk'), tpPct: p.tpa ? +(p.tpm / p.tpa).toFixed(3) : null, fgPct: p.fga ? +(p.fgm / p.fga).toFixed(3) : null };
  }).filter(x => x.gp >= (fromPriors ? 20 : 1)).sort((a, b) => b.pts - a.pts).slice(0, LEADERS);

  // ── 8) The threes board: the next regular-season / playoff slate ──────────
  // Priced off CURRENT rosters (a player files under the club he last played
  // for — offseason movers would be priced for the wrong team), with tonight's
  // injury report: OUT sits and his minutes count as vacated for the rotation.
  // A started game's rows are frozen as they stood before tip.
  const OUT_STATUS = /^(out|doubtful|suspension|suspended)/i;
  let slate = schedule.filter(g => [2, 3, 5].includes(g.type) && g.date >= today);
  if (!slate.length) {
    for (let d = shiftDate(today, AHEAD + 1); d <= shiftDate(today, 40) && !slate.length; d = shiftDate(d, 1)) {
      const ev = await events(d, d);
      slate = ev.filter(e => [2, 3, 5].includes(e.season?.type)).map(e => {
        const c = e.competitions[0], side = Object.fromEntries(c.competitors.map(x => [x.homeAway, x])), o = c.odds?.[0];
        const sp = num(o?.spread), tot = num(o?.overUnder);
        return { id: e.id, start: e.date, date: etDate(new Date(e.date)), type: e.season.type, state: c.status?.type?.state || 'pre',
          home: { ab: side.home.team.abbreviation }, away: { ab: side.away.team.abbreviation },
          lines: sp != null && tot != null ? { spread: sp, total: tot, impHome: +(tot / 2 - sp / 2).toFixed(1), impAway: +(tot / 2 + sp / 2).toFixed(1) } : null };
      });
    }
  }
  const boardDate = slate.length ? slate[0].date : null;
  slate = slate.filter(g => g.date === boardDate);
  const prevData = readJSON(OUT, {});
  // a started game's odds are gone from the scoreboard: keep the last pregame lines a build saw (the close, near enough)
  { const was = Object.fromEntries((prevData.schedule || []).filter(g => g.lines).map(g => [g.id, g.lines]));
    for (const g of schedule) if (!g.lines && was[g.id]) g.lines = was[g.id]; }
  const frozen = (prevData.threes?.date === boardDate ? prevData.threes.rows : []) || [];
  const rows = [];
  const teamCtx = {};                          // gid -> team -> the priced players, for first basket
  const STATS = Object.keys(MODEL.stats.models);
  const statRows = Object.fromEntries(STATS.map(st => [st, []])), ddRows = [];
  const frozenStats = prevData.stats?.date === boardDate ? prevData.stats : null;
  // ── Rolling level (11/13): live, the boards projected points 5.5% high (PRA 5.1, reb 4.3, ast 4.6) week after week:
  // the build's minutes run ~0.6 high against research on the same games (it knows every absence from the report, the
  // minutes fit was made on a conservative absence rule), the per-minute rate matches. Each build scales a stat's mean by
  // scored / projected over the last 14 days of boards (players who played), shrunk one average day toward 1, held
  // 0.85-1.15. Measured on the RAW mean (history row [3]) so a corrected board never reads as unbiased and switches it
  // off. Live walk-forward 11/03-11/12, every rung: points -0.87%, PRA -1.40%, reb -0.19%, ast -0.16%. Doubles take the
  // corrected means too (live 10/30-11/12 repriced: DD log loss -0.7%, TD -1.1%; the blend was fit on research means,
  // which have the minutes right).
  const clip = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const LEVEL_STATS = ['pts', 'reb', 'ast', 'pra'];
  // raw-projection version (2 = the depth rule of 11/13; 3 = the tuned rate and team share of 12/29, 4 = with the lineup terms and 240-minute balance of 12/30). A day logged on 2 is
  // scaled by what 3 does to the same boards (12/10-12/27 rebuilt both ways, [20+ projected minutes, under 20]), so the level
  // doesn't correct the same thing twice. Version-2 days age out of the 14 by 1/12.
  const MIN_V = 4, V3 = { pts: [1.0012, 0.9987], reb: [1.0019, 1.0007], ast: [0.9931, 0.9898], pra: [1.0013, 0.9988] }, V2 = { pts: [0.9840, 0.9546], reb: [0.9963, 0.9977], ast: [0.9683, 0.9527], pra: [0.9846, 0.9641] };
  // Split by role (12/09, Ron's weak-models dig, fair archive 11/14-12/08): before the level, players projected 20+ minutes
  // scored 0.994-1.000 of their raw means (lined players 0.999 points, 1.002 PRA); the bench under 20 scored 0.84-0.93
  // (their per-minute rate, not their minutes: 15-20 min players played 1.00 of projection and scored 0.92). One level for
  // all took the bench's miss to the regulars, the ones the market lines: after it they scored ~2% over our prices (Overs
  // priced low). So the level is fit and applied per group: f for 20+ projected minutes, fBench under. Rows logged before
  // the build saved minutes (prices-history st v[4]) count only toward the old single level, which the bench keeps until
  // its own fit has LEVEL_BENCH_N rows; the regulars start at 1 (their measured level).
  const LEVEL_MIN = 20, LEVEL_BENCH_N = 300;
  const RECENT_MIN = { b3: 0.15, b10: 0.13 };   // recent-minutes weights (see the minutes block below)
  let recentMoved = 0;
  // each club's assists by game this season, from the game log (one side of a game = its id and home flag; the club is the other side's opponent)
  const teamAst = (() => {
    const G = {}, T = {}, L = readJSON(new URL('../nba/gamelog.json', import.meta.url), null); if (!L?.p) return () => [];
    const ix = Object.fromEntries(L.cols.map((c, i) => [c, i]));
    for (const rows of Object.values(L.p)) for (const g of rows) { const x = (G[g[ix.gid] + '|' + g[ix.home]] ||= { gid: g[ix.gid], h: +g[ix.home], opp: g[ix.opp], a: 0 }); x.a += g[ix.ast] || 0; }
    for (const x of Object.values(G)) { const o = G[x.gid + '|' + (1 - x.h)]; if (o) (T[o.opp] ||= []).push(x.a); }
    return (ab) => T[ab] || [];
  })();
  const lineupLog = [], teamMinWas = [], teamMin = [];                           // each priced team's minutes, weighted by the chance to play, for the log
  const shares = [];                            // each priced team's share term, for the log
  const statLevel = (() => {
    const out = Object.fromEntries(LEVEL_STATS.map(st => [st, { f: 1, n: 0, fBench: 1, nBench: 0 }]));
    try {
      const PH = JSON.parse(fs.readFileSync(new URL('../nba/prices-history.json', import.meta.url), 'utf8')).days || {};
      const from = shiftDate(boardDate || today, -14), days = Object.keys(PH).filter(d => d >= from && d < (boardDate || today));
      const box = new Map();
      for (const [pid, s] of Object.entries(state.players || {})) for (const g of s.last10 || []) if (g.min > 0) box.set(pid + '|' + g.d, g);
      for (const st of LEVEL_STATS) {
        const parts = st === 'pra' ? ['pts', 'reb', 'ast'] : [st];
        const S = { all: [0, 0, 0], reg: [0, 0, 0], bench: [0, 0, 0] };      // [scored, raw projected, rows]
        const add = (k, a, r) => { S[k][0] += a; S[k][1] += r; S[k][2]++; };
        for (const d of days) for (const [pid, v] of Object.entries(PH[d].st?.[st] || {})) {
          const g = box.get(pid + '|' + d); if (!g) continue;
          const a = parts.reduce((x, k) => x + (g[k] || 0), 0), r = (v[3] ?? v[0]) * (PH[d].minV === MIN_V ? 1 : (PH[d].minV === 3 ? V3 : V2)[st][v[4] >= LEVEL_MIN ? 0 : 1]);
          add('all', a, r);
          if (v[4] != null) add(v[4] >= LEVEL_MIN ? 'reg' : 'bench', a, r);
        }
        const lev = ([A, R, n]) => { const K = days.length ? R / days.length : 0; return n ? +clip((A + K) / (R + K), 0.85, 1.15).toFixed(4) : 1; };  // shrunk one average day toward 1
        const fAll = lev(S.all);
        out[st] = { f: lev(S.reg), n: S.reg[2], fBench: S.bench[2] >= LEVEL_BENCH_N ? lev(S.bench) : fAll, nBench: S.bench[2], fAll, nAll: S.all[2], days: days.length, min: LEVEL_MIN };
      }
    } catch (e) { console.warn(`stat level: ${e.message}`); }
    return out;
  })();
  console.log('Stat level: ' + LEVEL_STATS.map(st => `${st} x${statLevel[st].f} (${statLevel[st].n}) bench x${statLevel[st].fBench} (${statLevel[st].nBench})`).join(', '));
  const priorPrev = priors?.players || {};
  // every club's current roster, once: the boards price off it, and the watch lists read birthdays and faces from it
  const rosters = new Map(await pool(Object.values(teams), 6, async (t) => {
    try { return [t.ab, (await get(`${SITE}/teams/${t.id}/roster`)).athletes || []]; } catch (e) { return [t.ab, null]; }
  }));
  const fives = await rotowireStarters(boardDate, today, slate.filter(g => g.state === 'pre'), rosters);
  // who sits, by name (12/02, research/nba_pairs.py): each player's minutes when a given teammate sat vs played, this
  // season's log + last season's sums (nba/pairs-prior.json) at half weight. Adds b x the sum over tonight's absentees.
  const pairsH = (() => {
    try {
      const teamNow = {}; for (const [ab, r] of rosters) for (const a of r || []) teamNow[String(a.id)] = ab;
      return pairHistory(readJSON(new URL('../nba/gamelog.json', import.meta.url), null), readJSON(new URL('../nba/pairs-prior.json', import.meta.url), null),
        boardDate || today, { priorPlayers: priorPrev, teamNow });
    } catch (e) { console.warn(`pairs: ${e.message}`); return null; }
  })();
  let pairsMoved = 0;
  const GHOST_GAMES = 10, ghosts = [], logP = readJSON(new URL('../nba/gamelog.json', import.meta.url), null)?.p || {};
  for (const g of slate) {
    if (g.state !== 'pre') {
      rows.push(...frozen.filter(r => r.gid === g.id));
      for (const st of STATS) statRows[st].push(...(frozenStats?.boards?.[st]?.rows || []).filter(r => r.gid === g.id));
      ddRows.push(...(frozenStats?.doubles || []).filter(r => r.gid === g.id));
      continue;
    }
    for (const [me, opp, home] of [[g.home.ab, g.away.ab, true], [g.away.ab, g.home.ab, false]]) {
      const roster = rosters.get(me); if (!roster) continue;
      const T = state.teams?.[me], tDates = (T?.dates || []).filter(d => d < g.date);   // games before tonight's
      const recent3 = tDates.slice(-3)[0] || null;
      const teamLastD = tDates[tDates.length - 1] || null;     // the team's last game
      const isOut = (a) => OUT_STATUS.test(injuries[a.id]?.status || '');
      // minutes newly vacated: rotation (10+ min last 10) teammates out tonight who played in the team's last 3 games
      let vac = 0; const vacFam = {}, outIds = [];
      for (const a of roster) {
        if (!isOut(a)) continue;
        const s = state.players[a.id]; if (!s?.last10?.length) continue;
        const inp = minutesInputs(s, priorPrev[a.id]?.prev);
        const lastD = s.last10[s.last10.length - 1].d;
        if ((inp.m10 ?? 0) >= MODEL.minutes.rotation_min && recent3 && lastD >= recent3) {
          vac += inp.m10; const f = fam(a.position?.abbreviation || s.pos); vacFam[f] = (vacFam[f] || 0) + inp.m10; outIds.push(String(a.id));
        }
      }
      // the team tonight as a pre-game reader knows it (depth): roster minus OUT and anyone not seen in the team's last
      // 3 games, its rotation players (10+ min last 10) and the minutes they usually play (research/nba_vacated.py)
      // An OUT rotation player leaves the depth count only if he also missed the team's last game: the rule the minutes
      // fit was made on (research nba_minutes.py known_out; ESPN tags most absences "coach's decision", so history can't
      // say which first-game absences a report carried). Counting every report OUT here put the build 0.6-0.8 min high
      // on the same games (11/13: research depth from all new absences, bias +0.03 -> +0.61 lineup / +0.77 pre). His
      // minutes still count as vacated above, as in the fit.
      let nRot = 0, m10Sum = 0;
      for (const a of roster) {
        const s = state.players[a.id]; if (!s?.last10?.length) continue;
        if (isOut(a)) {
          const lastD = s.last10[s.last10.length - 1].d, m10o = minutesInputs(s, priorPrev[a.id]?.prev).m10 ?? 0;
          if (!recent3 || lastD < recent3 || (m10o >= MODEL.minutes.rotation_min && lastD < teamLastD)) continue;
        }
        // not seen in 3 games: out long-term, unless the report lists him and not as out (a return: research counts
        // him, he played); a deep-bench name the report doesn't carry stays out of it
        if ((!recent3 || s.last10[s.last10.length - 1].d < recent3) && !injuries[a.id]) continue;
        const m10 = minutesInputs(s, priorPrev[a.id]?.prev).m10 ?? 0;
        m10Sum += Math.max(0, m10); if (m10 >= MODEL.minutes.rotation_min) nRot++;
      }
      const L = g.lines, sp = L?.spread != null ? (home ? L.spread : -L.spread) : null;
      const implied = L ? (home ? L.impHome : L.impAway) : null;
      const teamLast = T?.last || null, b2b = teamLast === shiftDate(g.date, -1);
      const gap = teamGap(roster.map(a => String(a.id)), logP, g.date);
      const ctxList = ((teamCtx[g.id] ||= {})[me] = []);
      const priced = [];                                          // everyone on the boards tonight: the team share needs them all first
      for (const a of roster) {
        if (isOut(a)) continue;
        const s = state.players[a.id]; if (!s?.last10?.length) continue;
        const prevTot = priorPrev[a.id]?.prev || null, pos = a.position?.abbreviation || s.pos;
        const inp = minutesInputs(s, prevTot);
        const five = fives[g.id]?.[me];
        const M = projectMinutes(inp, { date: g.date, teamLast, absSpread: sp != null ? Math.abs(sp) : null, b2b,
          vacated: vac, vacPos: vacFam[fam(pos)] || 0, nRot, m10Sum, starting: five ? five.ids.has(String(a.id)) : undefined });
        const pm = pairsH && outIds.length ? (M.lineup ? MODEL.pairs.b : MODEL.pairs.b_pre) * pairF(pairsH, me, String(a.id), outIds) : 0;
        if (pm) { M.min = clip(M.min + pm, 0, MODEL.minutes.cap ?? 44); if (Math.abs(pm) >= 0.5) pairsMoved++; }
        // Recent minutes (12/09, Ron's weak-models dig): live, our projection underweighted a player's recent role. On the last
        // pre-tip boards 11/14-12/08 (3,242 player-games) his last-3 and last-10 averages minus our projection predicted our
        // miss (slopes .15 / .13, fit on earlier days, scored on later ones): minutes RMSE for lined players 5.20 -> 5.05, and
        // replayed on the fair archive it closed 7-23% of the market's lead in points / reb / ast / PRA / threes (log loss
        // -0.4 to -2.0 per 1000, every market the same way). It lined up with where the market's center sat above ours (r .36).
        // Played games only, 5+ of them; the weights are re-checked ~12/20 on the boards that carry it (recentMoved below).
        { const RG = (s.reg10 || []).filter(x => (x.min || 0) > 0);
          if (RG.length >= 5) {
            const avg = (L) => L.reduce((t, x) => t + x.min, 0) / L.length, l3 = avg(RG.slice(-3)), l10 = avg(RG.slice(-10));
            const adj = RECENT_MIN.b3 * (l3 - M.min) + RECENT_MIN.b10 * (l10 - M.min);
            if (adj) { M.min = clip(M.min + adj, 0, MODEL.minutes.cap ?? 44); if (Math.abs(adj) >= 1) recentMoved++; }
          } }
        const ctx = { a, s, prev: prevTot, pos, min: M.min, start10: inp.start10 ?? 0, margin: sp != null ? -sp : 0 }; ctxList.push(ctx);
        if (M.min < 8) continue;                                  // not a rotation player tonight
        // ghosts (12/29): ESPN's report leaves some long absences off, so a man unseen for weeks kept his old minutes and a full
        // set of prices. Missed the team's last 10+, not on the report, not in the posted five: 20% of them played (11/12-12/27),
        // for 10 minutes against 16 projected, and their Overs hit 27% priced 45%. Back in the five: 6 of 6 played, so he stays.
        if (five && !five.ids.has(String(a.id)) && !injuries[a.id] && gap(s.last10[s.last10.length - 1].d) >= GHOST_GAMES) { ghosts.push(`${a.displayName} (${me})`); continue; }
        const ptsRate = statRate('pts', s, prevTot, pos, priorPrev[a.id]?.prev2);
        priced.push({ a, s, prevTot, pos, inp, five, M, pm, ctx, mproj: M.min, rate: ptsRate, form: statForm('pts', s, ptsRate) });
      }
      // the team's total against what these men would score at their usual rates (12/29, teamShare)
      // first the 240 minutes (balanceMinutes): what the list is over or short, weighted by each man's chance to play
      balanceMinutes(priced.map(p => ({ min: p.M.min }))).forEach((b, i) => {
        const p = priced[i]; p.was = p.M.min; p.M.min = p.mproj = p.ctx.min = b.min; p.plays = b.plays; });
      if (priced.length) teamMinWas.push(priced.reduce((x, p) => x + p.was * (p.plays ?? 1), 0)); if (priced.length) teamMin.push(priced.reduce((x, p) => x + p.mproj * (p.plays ?? 1), 0));
      const share = teamShare(priced, implied); if (priced.length) shares.push(share);
      const lineup = Object.fromEntries(['ast', 'reb'].map(st => [st, teamLineup(st, priced.map(p => { const r = statRate(st, p.s, p.prevTot, p.pos, priorPrev[p.a.id]?.prev2); return { mproj: p.mproj, rate: r, form: statForm(st, p.s, r) }; }))]));
      const usual = teamUsual(teamAst(me));
      if (priced.length) lineupLog.push({ me, n: teamAst(me).length, usual, ast: lineup.ast, reb: lineup.reb });
      for (const { a, s, prevTot, pos, inp, five, M, pm, plays } of priced) {
        // every counting-stat ladder and the double / triple-double, off the same minutes (research/nba_stats.py)
        const base = { gid: g.id, start: g.start, pid: a.id, name: a.displayName, team: me, opp, home, pos, min: +M.min.toFixed(1), sd: +M.sd.toFixed(2), q: injuries[a.id]?.status || null, ...(pm ? { pm: +pm.toFixed(2) } : {}), ...(plays != null && plays < 0.8 ? { pl: +plays.toFixed(2) } : {}),
          ...(five ? { st: five.ids.has(String(a.id)) ? 1 : 0, lu: five.status } : {}) };
        const mus = {};
        for (const st of STATS) {
          const r0 = statRate(st, s, prevTot, pos, priorPrev[a.id]?.prev2);
          const muRaw = statMu(st, { rate: r0, form: statForm(st, s, r0), implied, share, lineup: lineup[st], usual, oppRatio: statOpp(st, state.teams?.[opp]), home, mproj: M.min, early: inp.early });
          const L = statLevel[st], mu = muRaw * ((M.min >= LEVEL_MIN ? L?.f : L?.fBench) ?? 1);   // the rolling level above, by role
          mus[st] = mu;                                                      // doubles price off the same means
          // the card's key metrics: his per-game rate (this season, else last), his last ten, the matchup
          const parts = { pra: ['pts', 'reb', 'ast'], stk: ['stl', 'blk'] }[st] || [st];
          const per = (o, n) => n ? +(parts.reduce((x, k) => x + (o?.[k] || 0), 0) / n).toFixed(1) : null;
          const R10 = s.reg10 || [];
          statRows[st].push({ ...base, mu: +mu.toFixed(2), mr: +muRaw.toFixed(2), p: statLadder(st, mu, M.min, M.sd).map(x => +x.toFixed(4)),
            f: { avg: s.gp ? per(s, s.gp) : per(prevTot, prevTot?.gp), avgWhen: s.gp ? 'season' : 'last season',
                 l10: per(R10.reduce((o, g) => { for (const k of parts) o[k] = (o[k] || 0) + (g[k] || 0); return o; }, {}), R10.length),
                 opp: +statOpp(st, state.teams?.[opp]).toFixed(3), imp: implied, sh: +share.toFixed(3), st10: +(inp.start10 ?? 0).toFixed(2) } });
        }
        const dbl = doublesPrice(mus, M.min, M.sd, s.cats40);
        ddRows.push({ ...base, pts: +mus.pts.toFixed(1), reb: +mus.reb.toFixed(1), ast: +mus.ast.toFixed(1),
          dd: +dbl.dd.toFixed(4), td: +dbl.td.toFixed(5), ddOwn: +dbl.ddOwn.toFixed(3), tdOwn: +dbl.tdOwn.toFixed(4),
          // the doubles card (11/13): the model's own price before the last-40 blend, each category's 10+ and each pair
          ddModel: +dbl.ddModel.toFixed(4), tdModel: +dbl.tdModel.toFixed(5), min: +M.min.toFixed(1),
          p10: Object.fromEntries(Object.entries(dbl.p10).map(([k, v]) => [k, +v.toFixed(4)])), pair: Object.fromEntries(Object.entries(dbl.pair).map(([k, v]) => [k, +v.toFixed(4)])),
          l40: (s.cats40 || '').length, dd40: [...(s.cats40 || '')].filter(c => +c >= 2).length, td40: [...(s.cats40 || '')].filter(c => +c >= 3).length });
        const rate = threesRate(s, prevTot, pos, undefined, priorPrev[a.id]?.prev2);
        const form3 = statForm('tpm', s, rate);
        const mu = threesMu({ rate, form: form3, implied, share, oppRatio: oppThreesRatio(state.teams?.[opp]), home, mproj: M.min,
          early: inp.early, drought: s.dr?.t1 ?? null });
        const p = threesLadder(mu, M.min, M.sd);
        rows.push({ gid: g.id, start: g.start, pid: a.id, name: a.displayName, team: me, opp, home, pos,
          min: +M.min.toFixed(1), sd: +M.sd.toFixed(2), mu: +mu.toFixed(3), p: p.map(x => +x.toFixed(4)),
          f: { m10: +(inp.m10 ?? 0).toFixed(1), st10: +(inp.start10 ?? 0).toFixed(2), rate: +(rate * 36).toFixed(2),
               tpa: s.gp ? +(s.tpa / s.gp).toFixed(1) : (prevTot?.gp ? +(prevTot.tpa / prevTot.gp).toFixed(1) : null),
               vac: +vac.toFixed(1), opp: +oppThreesRatio(state.teams?.[opp]).toFixed(3), imp: implied, sh: +share.toFixed(3), q: injuries[a.id]?.status || null, ...(pm ? { pm: +pm.toFixed(2) } : {}),
               l10: (s.reg10 || []).length ? +((s.reg10 || []).reduce((x, g) => x + (g.tpm || 0), 0) / s.reg10.length).toFixed(1) : null,
               form: +form3.toFixed(3), dr: s.dr?.t1 ?? null } });
      }
    }
  }
  rows.sort((a, b) => b.p[0] - a.p[0]);
  // 🎯 Value (Bueno's screen for threes, like MLB's): the matchup alone, Form (his last ten against his longer rate,
  // the model's own term) x the opponent's threes allowed (its lopp term). Value = 2+ threes at +200 or longer with
  // both in the top 40% of the slate. Logged with the pre-tip prices (prices-history v3) so it grades on its own.
  {
    const c = MODEL.threes.coef, clipO = MODEL.threes.clip.opp;
    for (const r of rows) { r.bf = +Math.exp(c.form * (r.f?.form || 0)).toFixed(3); r.bo = +Math.exp(c.lopp * Math.log(Math.min(clipO[1], Math.max(clipO[0], r.f?.opp ?? 1)))).toFixed(3); r.bueno = +(r.bf * r.bo).toFixed(3); }
    // a component with no spread tonight (opening night: every opponent at the league rate) can't screen anyone: it passes
    const pc = (k) => { const a = rows.map(r => r[k]); if (!a.length || Math.max(...a) - Math.min(...a) < 1e-6) return () => 1; return (v) => { let lt = 0, le = 0; for (const x of a) { if (x < v) lt++; if (x <= v) le++; } return (lt + le) / 2 / a.length; }; };
    const pf = pc('bf'), po = pc('bo');
    for (const r of rows) r.val = r.p[1] <= 1 / 3 && pf(r.bf) >= 0.6 && po(r.bo) >= 0.6 ? 1 : 0;
  }

  // ── 9) First basket, the same slate ──────────────────────────────────────
  // Lineups post ~30 min before tip, so the five are PROJECTED until then: the
  // five who've started most of his team's last ten, minutes breaking ties. The
  // jumper is the projected starter with the most opening tips (nearly always
  // the centre). A starter scored the first basket in every game researched.
  // ── First basket shrink, rolling (11/13, research/calibration_watch.py): live, the order of our ten prices carried
  // almost nothing (the first scorer was our top price 11% of games, rank 9 as often as rank 1; slope 0.45). The closes
  // split it (11/13, 131 games): our team-first half ties the market (.6830 vs .6834); the miss was all WITHIN the team
  // (ours worse than one-in-five; the market .019 better). So v2 (fbV 2): the within-team weight now carries shot volume
  // and FG% (fbWeight), and the shrink works within each team only: each team's five are raised to a power s and
  // re-scaled to the team's total, so the tip-and-line half is never flattened. s is fit on graded v2 days only (raw
  // prices: the day's fbS is undone); under 50 games, 0.75 (research's walk-forward choice for projected fives).
  const FB_V = 2;
  const fbShrink = (() => {
    try {
      const PH = JSON.parse(fs.readFileSync(new URL('../nba/prices-history.json', import.meta.url), 'utf8')).days || {};
      const RC = JSON.parse(fs.readFileSync(new URL('../nba/recap.json', import.meta.url), 'utf8')).games || {};
      const won = new Map(Object.values(RC).filter(g => g.fb?.pid).map(g => [String(g.gid), String(g.fb.pid)]));
      const teamOf = (pid) => state.players[pid]?.team || '?';
      const G = [];                                                     // one entry per team: [[raw p, scored], ...]
      for (const day of Object.values(PH)) {
        if (day.fbV !== FB_V) continue;
        for (const [gid, ps] of Object.entries(day.fb || {})) {
          const w = won.get(String(gid)); if (!w) continue;
          const by = {};
          for (const [pid, p] of Object.entries(ps)) (by[teamOf(pid)] ||= []).push([pid, p]);
          for (const E of Object.values(by)) {
            // undo the shrink that day shipped with (fbS), so the fit always works on the raw prices: a power is reversible
            const k = 1 / (day.fbS || 1), tot = E.reduce((a, [, p]) => a + p, 0), z = E.reduce((a, [, p]) => a + p ** k, 0);
            G.push(E.map(([pid, p]) => [p ** k / z * tot, pid === w ? 1 : 0]));
          }
        }
      }
      const n = Math.round(G.length / 2);
      if (n < 50) return { s: 0.75, n, v: FB_V };
      const ll = (s) => { let t = 0; for (const g of G) { const z = g.reduce((a, [p]) => a + p ** s, 0), tot = g.reduce((a, [p]) => a + p, 0);
        for (const [p, y] of g) { const q = Math.min(Math.max(p ** s / z * tot, 1e-6), 1 - 1e-6); t -= y ? Math.log(q) : Math.log(1 - q); } } return t; };
      let best = 1, bl = Infinity; for (let s = 0.3; s <= 1.0001; s += 0.05) { const v = ll(s); if (v < bl) { bl = v; best = +s.toFixed(2); } }
      return { s: best, n, v: FB_V };
    } catch (e) { return { s: 0.75, n: 0, v: FB_V }; }
  })();
  console.log(`First basket shrink: power ${fbShrink.s} from ${fbShrink.n} graded games`);
  const frozenFb = (prevData.first?.date === boardDate ? prevData.first.games : []) || [];
  const fbGames = [];
  for (const g of slate) {
    if (g.state !== 'pre') { fbGames.push(...frozenFb.filter(x => x.gid === g.id)); continue; }
    const side = {};
    for (const ab of [g.home.ab, g.away.ab]) {
      // the posted (or RotoWire's expected) five when we have it, else the five who usually start
      const five = fives[g.id]?.[ab], all = teamCtx[g.id]?.[ab] || [];
      const known = five ? all.filter(x => five.ids.has(String(x.a.id))) : [];
      const L = known.length === 5 ? known : all.filter(x => x.min >= 12)
        .sort((x, y) => y.start10 - x.start10 || y.min - x.min).slice(0, 5);
      if (L.length < 5) { side[ab] = null; continue; }
      const jumper = [...L].sort((x, y) => (y.s.tipn || 0) - (x.s.tipn || 0) || (fam(y.pos) === 'C') - (fam(x.pos) === 'C') || y.min - x.min)[0];
      side[ab] = { L, jumper, margin: L[0].margin };
    }
    const H = side[g.home.ab], A = side[g.away.ab];
    if (!H || !A) continue;
    const pHomeTip = pWinTip(H.jumper.s, A.jumper.s);
    const pHome = pTeamFirst(pHomeTip, H.margin), pAway = pTeamFirst(1 - pHomeTip, A.margin);
    const norm = pHome + pAway;                                        // the two teams' chances, made to sum to 1
    const players = [];
    for (const [ab, S, pt] of [[g.home.ab, H, pHome / norm], [g.away.ab, A, pAway / norm]]) {
      const w = S.L.map(x => fbWeight(x.s, x.pos)), W = w.reduce((a, b) => a + b, 0);
      S.L.forEach((x, i) => players.push({ pid: x.a.id, name: x.a.displayName, team: ab, pos: x.pos, jumper: x === S.jumper,
        p: +(pt * w[i] / W).toFixed(4), fb: x.s.fb || 0, starts: x.s.starts || 0, st10: +x.start10.toFixed(2),
        // what his weight is made of, for the page's first basket card: tip record, shots a game, FG%
        tipn: x.s.tipn || 0, tipw: x.s.tipw || 0, fga: x.s.gp ? +(x.s.fga / x.s.gp).toFixed(1) : null, fgp: x.s.fga ? +(x.s.fgm / x.s.fga).toFixed(3) : null,
        fta: x.s.gp ? +(x.s.fta / x.s.gp).toFixed(1) : null, ftw: ftWeight(x.s, x.prev) }));
    }
    for (const ab of [g.home.ab, g.away.ab]) {                                          // the rolling shrink above, per team
      const T = players.filter(x => x.team === ab), tot = T.reduce((a, x) => a + x.p, 0), z = T.reduce((a, x) => a + x.p ** fbShrink.s, 0);
      for (const x of T) x.p = +(x.p ** fbShrink.s / z * tot).toFixed(4);
      // first POINTS (11/24, research/nba_firstpoints.py): what the books settle (FanDuel, DraftKings, theScore, Hard Rock,
      // PropBuilder: free throws count). The field-goal price above stays as pfg (the shrink is fit on field-goal results);
      // in the FT.open share of games that open at the line, his team's chance goes by free throws a game instead
      const FT = MODEL.first.ft, fw = T.reduce((a, x) => a + x.ftw, 0);
      for (const x of T) { x.pfg = x.p; x.p = +((1 - FT.open) * x.p + FT.open * tot * x.ftw / fw).toFixed(4); delete x.ftw; }
    }
    players.sort((a, b) => b.p - a.p);
    fbGames.push({ gid: g.id, start: g.start, home: g.home.ab, away: g.away.ab,
      tip: { home: H.jumper.a.displayName, away: A.jumper.a.displayName, pHome: +pHomeTip.toFixed(3) },
      pHomeFirst: +(pHome / norm).toFixed(3), margin: +(H.margin || 0).toFixed(1), players });
  }
  const first = boardDate ? { date: boardDate, generated: new Date().toISOString(), projected: true, shrink: fbShrink,
    e: +MODEL.first.e.toFixed(3), posRate: MODEL.first.pos_rate, games: fbGames } : null;
  console.log(`First basket: ${fbGames.length} games priced`);
  for (const st of STATS) statRows[st].sort((a, b) => b.mu - a.mu);
  ddRows.sort((a, b) => b.dd - a.dd);
  // the spread each distribution uses, so the page's ladder card draws what the build priced
  const stats = boardDate ? { date: boardDate, generated: new Date().toISOString(), level: statLevel,
    spread: Object.fromEntries(STATS.map(st => [st, { a: MODEL.stats.models[st].a, p: MODEL.stats.models[st].p, ...(MODEL.stats.shape_cal?.[st] ? { cal: MODEL.stats.shape_cal[st] } : {}) }])),
    boards: Object.fromEntries(STATS.map(st => [st, { rungs: MODEL.stats.models[st].rungs, rows: statRows[st] }])), doubles: ddRows } : null;
  console.log(`Stats boards: ${STATS.map(st => `${st} ${statRows[st].length}`).join(', ')} · doubles ${ddRows.length}`);
  // the model's terms, so the page's factor table splits each price exactly the way the build made it
  const T3 = MODEL.threes, factors = { coef: T3.coef, league: { fam_rate: T3.league.fam_rate, implied: T3.league.implied }, clip: T3.clip, drought_cap: T3.drought_cap };
  const threes = boardDate ? { date: boardDate, generated: new Date().toISOString(), rungs: MODEL.threes.rungs, alpha: MODEL.threes.alpha, factors, rows } : null;
  console.log(`Threes board: ${rows.length} players, ${boardDate || 'no slate'}${frozen.length ? ` (${rows.filter(r => frozen.includes(r)).length} frozen)` : ''}`);

  // the stat boards at the line the page quotes, nearest even money (statNearEven), for their Results
  savePrices(boardDate, { threes: rows, doubles: ddRows, first: fbGames, stats: statRows, nearEven: (st, r) => [...statNearEven(st, r), r.mr ?? r.mu, r.min], fbShrink: fbShrink.s, fbV: FB_V, minV: MIN_V }, today, shiftDate);

  // ── 11) Watch lists: Milestones, Due, Birthdays ──────────────────────────
  let fun = null;
  try {
    fun = await buildFun({ year, today, rosters, state, schedule, recap,
      boards: { threes: rows, doubles: ddRows, first: fbGames, pts: statRows.pts } });
    console.log(`Watch lists: ${fun.milestones.length} milestone chases (${fun.careerFetched} careers fetched), ${fun.birthdays.length} birthdays, due ${Object.entries(fun.due).map(([k, v]) => `${k} ${v.length}`).join(' ')}`);
    delete fun.careerFetched;
  } catch (e) { console.warn(`  watch lists not built: ${e.message}`); }

  // ── 12) Final score, ours (12/30, scripts/nba-score.js): no betting line in it. Games still to tip through the day after the
  // boards'; a started game keeps the last one a build saw. score-log.json keeps each beside the last lines, for grading.
  let score = null;
  try {
    const was = Object.fromEntries((prevData.schedule || []).filter(g => g.our).map(g => [g.id, g.our])), LOG = new URL('../nba/score-log.json', import.meta.url);
    const post = phases.find(p => p.key === 'post')?.start || null, S = scoreState().replay(gamesOf(readJSON(new URL('../nba/gamelog.json', import.meta.url), { cols: [], p: {} }), post));
    const log = readJSON(LOG, { cols: ['date', 'away', 'home', 'awayPts', 'homePts', 'spread', 'total'], games: {} }), last = shiftDate(boardDate || today, 1);
    // a day-to-day man counts for 60% of his minutes; one no longer on the roster for none
    const play = (id, t) => { const r = rosters.get(t); if (r?.length && !r.some(a => String(a.id) === id)) return 0;
      const st = injuries[id]?.status || ''; return OUT_STATUS.test(st) ? 0 : /day-to-day|questionable/i.test(st) ? 0.6 : 1; };
    if (label !== SCORE.start.season) throw new Error(`the model starts from ${SCORE.start.season}: refit research/nba_score.py --write`);
    const played = (t, d) => schedule.some(x => x.date === d && [2, 3, 5].includes(x.type) && (x.home.ab === t || x.away.ab === t) && !/postpon|cancel/i.test(x.detail));
    // the market's own score, every book (the public odds snapshot; 30+ minutes old = not used), kept for grading
    let ML = []; try { const r = await fetch('https://raw.githubusercontent.com/wizard-ron17/ron-odds/main/nba-lines.json', { signal: AbortSignal.timeout(8000) }), j = r.ok ? await r.json() : null; if (j && Date.now() - j.at < 30 * 60e3) ML = j.rows; } catch (e) { /* no snapshot: the ESPN line alone */ }
    log.cols = ['date', 'away', 'home', 'awayPts', 'homePts', 'spread', 'total', 'mktMargin', 'mktTotal', 'mktHomeWin', 'books'];
    let n = 0;
    for (const g of schedule) {
      if (g.state !== 'pre') { if (was[g.id]) g.our = was[g.id]; continue; }
      if (![2, 3, 5].includes(g.type) || g.date > last || !teams[g.home.ab] || !teams[g.away.ab]) continue;
      const p = S.price({ home: g.home.ab, away: g.away.ab, date: g.date, po: g.type === 3 ? 1 : 0, b2bH: played(g.home.ab, shiftDate(g.date, -1)), b2bA: played(g.away.ab, shiftDate(g.date, -1)) }, play); if (!(p.h > 70 && p.a > 70)) continue;
      g.our = { h: +p.h.toFixed(1), a: +p.a.toFixed(1) }; n++;
      const old = log.games[g.id]; log.games[g.id] = [g.date, g.away.ab, g.home.ab, g.our.a, g.our.h, g.lines?.spread ?? null, g.lines?.total ?? null];
      const x = ML.find(r => r.h === g.home.ab && r.a === g.away.ab && Math.abs(Date.parse(r.s) - Date.parse(g.start)) < 12 * 3600e3);
      if (x) log.games[g.id].push(x.m, x.t, x.p, x.n); else if (old?.length > 7) log.games[g.id].push(...old.slice(7));
    }
    score = { sdM: SCORE.sdM, sdT: SCORE.sdT, sdW: SCORE.sdW, w: 0.1 }; fs.writeFileSync(LOG, JSON.stringify(log));
    console.log(`Final scores: ${n} games, league level ${S.level().toFixed(1)}`);
  } catch (e) { console.warn(`  final scores not built: ${e.message}`); }

  const data = { generated: new Date().toISOString(), today, season: label, phase: now.key, phaseName: now.name, phases,
    leadersFrom: fromPriors ? state.priorsSeason : label, teams, schedule, recap, injuries, leaders, threes, first, stats, fun, score };
  fs.writeFileSync(OUT, JSON.stringify(data));
  fs.writeFileSync(STATE_PATH, JSON.stringify(state));
  console.log(`Ghosts left off the boards: ${ghosts.length}${ghosts.length ? ' · ' + ghosts.join(', ') : ''}`);
  console.log(`Who sits (pairs): ${pairsMoved} players moved 0.5+ min${pairsH ? '' : ' (off: no history)'}`);
  console.log(`Recent minutes: ${recentMoved} players moved 1+ min`);
  if (teamMin.length) console.log(`Team minutes (by chance to play): average ${(teamMinWas.reduce((a, x) => a + x, 0) / teamMinWas.length).toFixed(0)} -> ${(teamMin.reduce((a, x) => a + x, 0) / teamMin.length).toFixed(0)}, range ${Math.min(...teamMin).toFixed(0)} to ${Math.max(...teamMin).toFixed(0)}`);
  if (lineupLog.length) console.log('Lineup (team: games, its own assists, lineup assists, lineup rebounds): ' + lineupLog.map(x => `${x.me} ${x.n} ${x.usual.toFixed(2)} ${x.ast.toFixed(2)} ${x.reb.toFixed(2)}`).join(' · '));
  if (shares.length) console.log(`Team share: ${shares.length} teams, average ${(shares.reduce((a, x) => a + x, 0) / shares.length).toFixed(3)}, range ${Math.min(...shares).toFixed(2)} to ${Math.max(...shares).toFixed(2)}`);
  console.log(`Wrote nba/data.json — ${Object.keys(teams).length} teams, ${schedule.length} scheduled, ${recap.length} recapped, ${leaders.length} leaders (${fromPriors ? 'last season' : 'this season'}), ${Object.keys(injuries).length} injured`);
}

main().catch(e => { console.error(e); process.exit(1); });
