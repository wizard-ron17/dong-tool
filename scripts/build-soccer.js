// Ron's Goal Tool — soccer data build, one league at a time (scripts/soccer-leagues.js).
// Mirrors build-nba.js: fetch the open ESPN endpoints (no key), shape them, write
// soccer/data.json (MLS) or soccer/<league>-data.json, and likewise every file below.
//   node scripts/build-soccer.js          the leagues with something to build (due(), below)
//   node scripts/build-soccer.js epl      this league, whatever the day
//   site /scoreboard?dates=  -> the season, its calendar of match days, the
//                               schedule window, DraftKings lines, scores
//   site /teams, v2 /standings -> every club, its table row
//   site /teams/{id}/roster  -> current squads (who plays where, and for whom)
//   site /summary?event=     -> each final: lineups, subs, goals, player box
//
// Player state (soccer/players.json) is the season's running totals, rolled
// forward from new finals only. The recap's per-player box scores live in
// soccer/recap.json (lazy-loaded), the league trend's rows in
// soccer/league-days.json. Nothing here needs editing next season: the season
// and its match days are read off the feed.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { get, pool, etDate, shiftDate, compact } from './soccer-api.js';
import { LEAGUES, LIVE, siteOf, site2Of, seasonOf, midSeason, fileOf } from './soccer-leagues.js';
import { reduceSummary, freshState, applyGame, posFam, abOf, chancesOf, xaOf, STATE_VERSION } from './soccer-state.js';
import { am2p, devig, impliedGoals, summaryLine, lineGoals } from './soccer-lines.js';
import { clubFinals, cupSummary, clubKey } from './soccer-cup.js';
import { freshGoalState, applyGoalGame, goalFeatures, teamFeatures, cupFeatures, goalPrice, goalFactors, GOALS_VERSION, cardFeatures, cardTeam, cardLine } from './soccer-goals.js';
import { fileURLToPath } from 'node:url';
import { openLinks } from './soccer-links.js';
import { buildFun } from './soccer-fun.js';
import { shotLadder, muRole, levelOf } from './soccer-shots.js';
import { goalProps, assistPrice } from './soccer-props.js';
import { cardPrice } from './soccer-cards.js';
import { applyScore, scoreOf, trimScore, modelAt } from './soccer-score.js';

const AHEAD = 14;        // schedule days ahead (a week has a weekend and maybe a midweek round)
const BEHIND = 4;        // ...and behind (last weekend's finals stay on the schedule)
const RECAP_DAYS = 28;   // finals kept for the recap
const LEADERS = 300;     // players on the Stats board
const PMF_TOP = { sh: 7, sot: 4 };   // a stored distribution's last bucket holds the tail (7+ shots, 4+ on target)
const SEED_SEASONS = 2;    // the goal history starts this many seasons back (a player's last 40 appearances)
const HIST_DAYS = 35;      // graded prices kept

const readJSON = (u, d) => { try { return JSON.parse(fs.readFileSync(u, 'utf8')); } catch (e) { return d; } };
const num = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? x : null; };

// DraftKings' three-way moneyline and total off the scoreboard, devigged, and the goals they imply
function linesOf(o) {
  if (!o) return null;
  const close = (x) => x?.close?.odds ?? x?.open?.odds;
  const mlHome = num(close(o.moneyline?.home)), mlAway = num(close(o.moneyline?.away)), mlDraw = num(o.drawOdds?.moneyLine);
  const total = num(o.overUnder);
  const over = num(o.total?.over?.close?.odds ?? o.total?.over?.open?.odds), under = num(o.total?.under?.close?.odds ?? o.total?.under?.open?.odds);
  const spread = num(o.pointSpread?.home?.close?.line ?? o.pointSpread?.home?.open?.line);
  const L = { book: o.provider?.name || null, mlHome, mlDraw, mlAway, total, over, under, spread,
    spreadHome: num(o.pointSpread?.home?.close?.odds), spreadAway: num(o.pointSpread?.away?.close?.odds),
    openHome: num(o.moneyline?.home?.open?.odds), openAway: num(o.moneyline?.away?.open?.odds) };
  const P = devig([am2p(mlHome), am2p(mlDraw), am2p(mlAway)]);
  if (P) {
    const T = over != null && under != null ? devig([am2p(over), am2p(under)]) : null;
    [L.pHome, L.pDraw, L.pAway] = P.map(p => +p.toFixed(3));
    if (total != null) [L.impHome, L.impAway] = impliedGoals(P, total, T ? T[0] : null);
  }
  return L;
}

// Our own final score (12/31, soccer-score.js): one set of ratings across every competition, so the leagues' builds share the file
const SCORE_STATE = new URL('../soccer/score-state.json', import.meta.url), SCORE_LOG = new URL('../soccer/score-log.json', import.meta.url), SCORE_MODEL = new URL('../soccer/score-model.json', import.meta.url);

async function build(L) {
  const ahead = L.ahead || AHEAD;                 // a cup's next round can be a month off
  const F = (name) => new URL(`../${fileOf(L, name)}`, import.meta.url), SITE = siteOf(L.espn), SITE2 = site2Of(L.espn);
  const STATE_PATH = F('players.json'), RECAP_PATH = F('recap.json'), DAYS_PATH = F('league-days.json'), OUT = F('data.json');
  const GOAL_STATE = F('goal-state.json');       // the goal model's history (soccer-goals.js)
  const GOAL_MODEL = F('goals-model.json');      // research/soccer_goals.py
  const GOAL_HIST = F('goals-history.json');     // each game's last pre-kickoff prices, for grading
  const SHOT_MODEL = F('shots-model.json');      // research/soccer_shots.py
  // Europe names its one phase after the season ("2026-27-english-premier-league"); the page and the log call it what MLS does
  const slugOf = (e) => { const s = e.season?.slug || null; return s && L.crossYear && /^\d{4}-\d{2}-/.test(s) ? 'regular-season' : s; };
  fs.mkdirSync(new URL('../soccer/', import.meta.url), { recursive: true });   // the first build makes the folder
  const today = etDate();
  // ── 1) The season and its calendar of match days ────────────────────────
  const sb0 = await get(`${SITE}/scoreboard?dates=${compact(today)}`);
  const lg = sb0.leagues?.[0] || {};
  const season = lg.season?.displayName || String(lg.season?.year || today.slice(0, 4));   // "2026 MLS"
  let calendar = [...new Set((lg.calendar || []).map(d => (typeof d === 'string' ? d : d.startDate || '').slice(0, 10)).filter(Boolean))].sort();
  if (L.cup) {                                    // a cup's calendar lists its rounds, not its days: any day from the first to the last
    const R = (lg.calendar || []).flatMap(d => d.entries || []).map(e => [e.startDate.slice(0, 10), e.endDate.slice(0, 10)]).sort();
    calendar = []; if (R.length) for (let d = R[0][0]; d <= R.at(-1)[1]; d = shiftDate(d, 1)) calendar.push(d);
  }
  let seasonStart = calendar[0] || today;
  console.log(`Season ${season}: ${calendar.length} match days, ${seasonStart} → ${calendar[calendar.length - 1]} (${lg.season?.type?.name || ''})`);

  // events on the calendar's days in [from, to] (one scoreboard each)
  const dayCache = new Map([[today, sb0.events || []]]);
  async function events(from, to) {
    const days = calendar.filter(d => d >= from && d <= to);
    const all = await pool(days, 6, async (d) => {
      if (!dayCache.has(d)) { try { dayCache.set(d, (await get(`${SITE}/scoreboard?dates=${compact(d)}`)).events || []); } catch (e) { dayCache.set(d, []); } }
      return dayCache.get(d);
    });
    const byId = new Map(); for (const e of all.flat()) byId.set(e.id, e);
    return [...byId.values()];
  }

  // ── 2) Teams, the table, current squads ─────────────────────────────────
  const tj = await get(`${SITE}/teams`);
  const teams = {};
  for (const x of tj.sports?.[0]?.leagues?.[0]?.teams || []) {
    const t = x.team;
    teams[abOf(t)] = { id: t.id, ab: abOf(t), name: t.shortDisplayName, full: t.displayName,
      color: t.color ? '#' + t.color : null, alt: t.alternateColor ? '#' + t.alternateColor : null,
      logo: (t.logos || []).find(l => l.rel?.includes('default'))?.href || t.logos?.[0]?.href || null,
      logoDark: (t.logos || []).find(l => l.rel?.includes('dark') && l.rel.includes('full') && l.href.includes('500-dark'))?.href || null };
  }
  try {
    const st = await get(`${SITE2}/standings`);
    for (const conf of st.children || []) for (const e of conf.standings?.entries || []) {
      const t = teams[abOf(e.team)]; if (!t) continue;
      const v = Object.fromEntries((e.stats || []).map(s => [s.name, s]));
      Object.assign(t, { conf: conf.abbreviation || conf.name?.split(' ')[0], rank: num(v.rank?.value), gp: num(v.gamesPlayed?.value),
        w: num(v.wins?.value) ?? 0, d: num(v.ties?.value) ?? 0, l: num(v.losses?.value) ?? 0, pts: num(v.points?.value),
        gf: num(v.pointsFor?.value), ga: num(v.pointsAgainst?.value) });
    }
  } catch (e) { console.log('standings unavailable'); }
  const rosters = new Map(await pool(Object.values(teams), 6, async (t) => {
    try { return [t.ab, (await get(`${SITE}/teams/${t.id}/roster`)).athletes || []]; } catch (e) { return [t.ab, null]; }
  }));
  const squad = {};                                // pid -> { team, pos, jersey, age }
  for (const [ab, list] of rosters) for (const a of list || [])
    squad[a.id] = { team: ab, pos: posFam(a.position?.abbreviation), hs: a.headshot ? 1 : 0 };

  // ── 3) The schedule window: lines and scores ────────────────────────────
  const schedule = (await events(shiftDate(today, -BEHIND), shiftDate(today, ahead))).map(e => {
    const c = e.competitions[0], side = Object.fromEntries(c.competitors.map(x => [x.homeAway, x]));
    const team = (x) => ({ ab: abOf(x.team), score: num(x.score), rec: x.records?.[0]?.summary || null, form: x.form || null });
    return { id: e.id, start: e.date, date: etDate(new Date(e.date)), slug: slugOf(e),
      state: c.status?.type?.state || 'pre', ...(c.neutralSite ? { neu: 1 } : {}), detail: c.status?.type?.shortDetail || '', venue: c.venue?.fullName || null,
      note: c.notes?.[0]?.headline || null, conf: c.group?.abbreviation || null, tv: c.broadcasts?.[0]?.names?.[0] || null,
      home: team(side.home), away: team(side.away), lines: linesOf(c.odds?.[0]) };
  }).sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  let nextDay = calendar.find(d => d > shiftDate(today, ahead)) || null;   // past the window: the Home page's "next up"
  if (L.cup) {                                    // its calendar is every day: look for the next one with a game
    nextDay = null;
    if (!schedule.some(g => g.state === 'pre')) for (let d = shiftDate(today, ahead + 1), i = 0; i < 60 && !nextDay && d <= calendar.at(-1); d = shiftDate(d, 1), i++) if ((await events(d, d)).length) nextDay = d;
  }
  console.log(`Schedule: ${schedule.length} games ${shiftDate(today, -BEHIND)} → ${shiftDate(today, ahead)}, ${schedule.filter(g => g.lines?.impHome != null).length} with implied goals`);

  // ── 4) Player state from new finals ─────────────────────────────────────
  let state = readJSON(STATE_PATH, null);
  if (!state || state.season !== season || (state.version !== STATE_VERSION && !state.done.length)) state = freshState(season, state);
  const scanFrom = state.done.length ? shiftDate(today, -RECAP_DAYS) : seasonStart;
  const past = (await events(scanFrom < shiftDate(today, -RECAP_DAYS) ? scanFrom : shiftDate(today, -RECAP_DAYS), today))
    .filter(e => e.competitions?.[0]?.status?.type?.state === 'post' && e.competitions[0].status.type.completed !== false);
  const finals = past.map(e => ({ id: e.id, date: etDate(new Date(e.date)), slug: slugOf(e) }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const seen = new Set(state.done);
  const recapOld = readJSON(RECAP_PATH, { games: {} });
  const recapFrom = shiftDate(today, -RECAP_DAYS);
  const todo = finals.filter(f => !seen.has(f.id) && !/all-star/.test(f.slug || ''));       // an all-star game is nobody's season
  const recapTodo = finals.filter(f => f.date >= recapFrom && !recapOld.games?.[f.id]);
  const want = [...new Map([...todo, ...recapTodo].map(f => [f.id, f])).values()];
  const got = new Map(await pool(want, 6, async (f) => {
    try { return [f.id, reduceSummary(await get(`${SITE}/summary?event=${f.id}`), f)]; } catch (e) { return [f.id, null]; }
  }));
  let applied = 0;
  for (const f of todo) { const r = got.get(f.id); if (r) { applyGame(state, r); applied++; } }

  // the league's shooting level (soccer-shots.js levelOf): each new final's shots against what the model had for the
  // players who played, their role known. It starts from the research's own days and starts over with each refit.
  const SM = readJSON(SHOT_MODEL, null), wasRows = readJSON(OUT, {}).goals?.rows || [];
  const wasImp = new Map(wasRows.map(r => [`${r.gid}|${r.team}`, r.imp]));       // the line's goals as they stood before kickoff
  // a cup's history is filed by club id (soccer-cup.js), a league's by abbreviation
  const keyOf = (ab) => L.cup ? teams[ab]?.id : ab, abBy = Object.fromEntries(Object.values(teams).map(t => [t.id, t.ab])), abFor = (k) => L.cup ? abBy[k] : k;
  const feats = (pid, ab, date) => { const f = goalFeatures(GS, pid, keyOf(ab)); return f && L.cup ? { ...f, ...cupFeatures(GS, pid, keyOf(ab), date) } : f; };
  const LK = openLinks(fileURLToPath(new URL('../soccer/', import.meta.url)), fileOf(L, 'links.json').slice(7), today);       // who set up whom (soccer-links.js)
  const SS = readJSON(SCORE_STATE, null); let rated = 0; if (SS) SS.warm = true;
  // a final joins the team ratings, whichever league's build reads it first (a club goes by its ESPN id in all of them)
  const rate = (r) => {
    if (!SS) return; const id = (ab) => L.cup ? ab : teams[ab]?.id, H = r.home.ab, A = r.away.ab;
    if (applyScore(SS, L.cup ? r.slug : L.key, id(H), id(A), { ...r, players: r.players.map(p => ({ ...p, side: p.team === H ? 'h' : 'a' })), box: { h: r.box?.[H], a: r.box?.[A] } })) rated++;
  };
  const rollIn = (r) => {
    LK.note(r.id, r.date, r.goals); rate(r);
    if (SM?.sh.level && (!L.cup || r.slug === L.espn) && !GS.teams[r.home.ab]?.games.some(g => g.id === r.id)) {
      const fit = SM.meta.fitted + SM.sh.level.to;
      if (GS.level?.fit !== fit) GS.level = { fit, sh: { ...SM.sh.level.days }, sot: { ...SM.sot.level.days } };
      if (r.date > SM.sh.level.to) for (const [ab, opp, home] of [[r.home.ab, r.away.ab, true], [r.away.ab, r.home.ab, false]]) {
        const tf = teamFeatures(GS, ab, opp), ctx = { home, imp: wasImp.get(`${r.id}|${abFor(ab)}`) ?? r.imp?.[ab] ?? null, oppImp: wasImp.get(`${r.id}|${abFor(opp)}`) ?? r.imp?.[opp] ?? null };
        for (const p of r.players) {
          const f = p.team === ab ? feats(p.pid, abFor(ab), r.date) : null; if (!f) continue;
          for (const k of ['sh', 'sot']) { const q = (GS.level[k][r.date] ||= [0, 0]); q[0] += p[k] || 0; q[1] = +(q[1] + muRole(f, tf, ctx, SM[k], k, p.starter ? 1 : 0, SM.meta).mu).toFixed(4); }
        }
      }
    }
    applyGoalGame(GS, r);
  };

  // ── 4b) The goal model's history: two seasons back on the first run, then new finals ──
  let GS = readJSON(GOAL_STATE, null);
  if (L.cup) {                                  // every club's games in every competition: two seasons on the first run, then the new ones
    const yr = seasonOf(L, today), ids = Object.values(teams).map(t => t.id), first = !GS || GS.version !== GOALS_VERSION;
    if (first) GS = freshGoalState(L.espn);
    const spring = +today.slice(5, 7) <= 6;      // leagues that play a calendar year (Norway) have started their next season by then
    const have = new Set(Object.values(GS.teams).flatMap(t => t.games.map(g => g.id))), from = first ? '' : shiftDate(today, -21);
    const fresh = (await clubFinals(ids, first ? [yr - 1, yr, ...(spring ? [yr + 1] : [])] : [yr, ...(spring ? [yr + 1] : [])])).filter(f => f.date >= from && !have.has(f.id));
    // the links file's first build: the finals this history already has, played since the two-year start was made
    if (LK.fresh && !first && LK.priorTo) for (const r of await pool((await clubFinals(ids, [yr])).filter(f => f.date >= LK.priorTo && have.has(f.id)), 6, async (f) => { try { return reduceSummary(await cupSummary(f.id), f, clubKey); } catch (e) { return null; } })) if (r) LK.note(r.id, r.date, r.goals);
    let bad = 0;
    const red = await pool(fresh, 6, async (f) => { try {
      const s = await cupSummary(f.id), r = reduceSummary(s, f, clubKey), g = lineGoals(summaryLine(s));
      return { ...r, imp: g ? { [r.home.ab]: g.impHome, [r.away.ab]: g.impAway } : null };
    } catch (e) { bad++; return null; } });
    if (first && bad > fresh.length * 0.02) throw new Error(`cup history: ${bad} of ${fresh.length} games not read`);      // half a history would be kept for good
    for (const r of red) if (r) rollIn(r);
    console.log(`Cup history: ${red.filter(r => r?.players.length).length} new finals across every competition${bad ? `, ${bad} not read (tried again next build)` : ''}`);
  } else if (!GS || GS.version !== GOALS_VERSION) {
    GS = freshGoalState();
    const yr = +season.slice(0, 4) || seasonOf(L, today), seed = [];
    for (let y = yr - SEED_SEASONS; y <= yr; y++) {
      const cal = y === yr ? calendar : [...new Set(((await get(`${SITE}/scoreboard?dates=${midSeason(L, y)}`)).leagues?.[0]?.calendar || [])
        .map(d => (typeof d === 'string' ? d : d.startDate || '').slice(0, 10)))].filter(d => d && seasonOf(L, d) === y);
      const evs = (await pool(cal.filter(d => d <= today), 6, async (d) => { try { return (await get(`${SITE}/scoreboard?dates=${compact(d)}`)).events || []; } catch (e) { return []; } })).flat();
      seed.push(...evs.filter(e => e.competitions?.[0]?.status?.type?.state === 'post').map(e => ({ id: e.id, date: etDate(new Date(e.date)), start: e.date, slug: slugOf(e) })));
    }
    const uniq = [...new Map(seed.map(f => [f.id, f])).values()].sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
    const red = await pool(uniq, 6, async (f) => got.get(f.id) || (await get(`${SITE}/summary?event=${f.id}`).then(s => reduceSummary(s, f)).catch(() => null)));
    for (const r of red) if (r) rollIn(r);
    console.log(`Goal history seeded: ${red.filter(Boolean).length} finals since ${SEED_SEASONS} seasons back`);
  } else {
    for (const f of finals) { const r = got.get(f.id); if (r) rollIn(r); }   // applyGoalGame skips a game it has
  }
  // the chances each man made in the games kept from before the history carried them (12/29): read once, a game that fails is tried again next build
  const lack = new Map(); for (const [pid, P] of Object.entries(GS.players)) for (const a of P.apps) if (a.length < 13) { if (a[11]) { a[12] = null; continue; } if (!lack.has(a[0])) lack.set(a[0], []); lack.get(a[0]).push([pid, a]); }
  if (lack.size) {
    let bad = 0;
    await pool([...lack], 8, async ([id, list]) => { try { const c = chancesOf(await (L.cup ? cupSummary(id) : get(`${SITE}/summary?event=${id}`))); for (const [pid, a] of list) { a[11] = 0; a[12] = c ? xaOf(c[pid]) : null; } } catch (e) { bad++; } });
    console.log(`Chances made: ${lack.size - bad} older games read${bad ? `, ${bad} not (tried again next build)` : ''}`);
  }
  // and the fouls and cards (12/29, soccer-cards.js), the same way: each man's own, and both sides' totals on the team's game
  const lackF = new Map(); for (const [pid, P] of Object.entries(GS.players)) for (const a of P.apps) if (a.length < 16) { if (!lackF.has(a[0])) lackF.set(a[0], []); lackF.get(a[0]).push([pid, a]); }
  if (lackF.size) {
    let bad = 0; const TG = new Map(); for (const [ab, T] of Object.entries(GS.teams)) for (const g of T.games) { if (!TG.has(g.id)) TG.set(g.id, []); TG.get(g.id).push([ab, g]); }
    await pool([...lackF], 8, async ([id, list]) => { try {
      const s = await (L.cup ? cupSummary(id) : get(`${SITE}/summary?event=${id}`)), r = reduceSummary(s, { id }, L.cup ? clubKey : undefined), by = new Map(r.players.map(p => [p.pid, p.fo]));
      for (const [pid, a] of list) { const fo = by.get(pid); a[12] ??= null; a[13] = fo ? fo[2] : null; a[14] = fo ? fo[0] : null; a[15] = fo ? fo[1] : null; }
      for (const [ab, g] of TG.get(id) || []) Object.assign(g, cardLine(r.players, ab));
    } catch (e) { bad++; } });
    console.log(`Fouls and cards: ${lackF.size - bad} older games read${bad ? `, ${bad} not (tried again next build)` : ''}`);
  }
  // a player not seen in 400 days has left the league's rotations
  const cut = shiftDate(today, -400);
  for (const [pid, P] of Object.entries(GS.players)) if (!(P.apps.at(-1)?.[1] >= cut)) delete GS.players[pid];
  if (L.cup) {                                    // the clubs they met along the way: nothing here is priced off them
    const ids = new Set(Object.values(teams).map(t => t.id));
    for (const k of Object.keys(GS.teams)) if (!ids.has(k)) delete GS.teams[k];
    for (const [pid, P] of Object.entries(GS.players)) if (!ids.has(P.team) && !squad[pid]) delete GS.players[pid];
  }
  console.log(`Player state: ${applied}/${todo.length} new finals applied (${state.done.length} this season)`);

  // ── 5) Recap: the last four weeks of finals ─────────────────────────────
  // data.json carries each game's goals and team box (Home, Recap, Schedule);
  // recap.json the per-player box, loaded when a final is opened.
  const recapGames = { ...(recapOld.games || {}) };
  for (const f of recapTodo) {
    const r = got.get(f.id); if (!r) continue;
    recapGames[f.id] = { date: r.date, slug: r.slug, len: r.len, home: r.home, away: r.away, goals: r.goals, box: r.box,
      // [pid, name, team, gamePos, starter, min, g, a, sh, sot, yc, rc, headshot]
      players: r.players.map(p => [p.pid, p.name, p.team, p.gpos, p.starter ? 1 : 0, p.min, p.g, p.a, p.sh, p.sot, p.yc, p.rc, p.hs]) };
  }
  for (const [id, g] of Object.entries(recapGames)) { if (g.date < recapFrom) delete recapGames[id]; else LK.note(id, g.date, g.goals); }
  fs.writeFileSync(RECAP_PATH, JSON.stringify({ season, games: recapGames }));
  const recap = Object.entries(recapGames).map(([id, g]) => ({ id, date: g.date, slug: g.slug, len: g.len, home: g.home, away: g.away, goals: g.goals, box: g.box }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  console.log(`Recap: ${recap.length} finals since ${recapFrom} (${recapTodo.length} new)`);

  // ── 6) League days: one row per regular-season final, for the Stats trend ─
  const LD = readJSON(DAYS_PATH, null);
  const days = LD?.season === season ? LD : { season, games: {} };
  for (const f of todo) {
    const r = got.get(f.id); if (!r || (!L.cup && f.slug !== 'regular-season')) continue;
    const b = r.box;
    days.games[f.id] = [r.date, r.away.ab, r.home.ab, r.away.score, r.home.score, b[r.away.ab]?.sh ?? null, b[r.home.ab]?.sh ?? null, b[r.away.ab]?.sot ?? null, b[r.home.ab]?.sot ?? null];
  }
  fs.writeFileSync(DAYS_PATH, JSON.stringify(days));
  if (L.cup) seasonStart = Object.values(days.games).map(g => g[0]).sort()[0] || seasonStart;
  console.log(`League days: ${Object.keys(days.games).length} regular-season finals logged`);

  // ── 6b) Goals, shots and shots on target: every player in a rotation, priced for his team's next game ──
  // Each team's next game still to play (the rest of the schedule's two weeks
  // can wait for fresher minutes), priced off current squads; a game that has
  // kicked off keeps its rows as they stood before kickoff for the day.
  // Lineups post about an hour out: once they do, a player outside the
  // matchday squad drops off, and goals, shots and on target re-price off the
  // known role (XI, or a named sub, who comes on about 56% of the time).
  const GM = readJSON(GOAL_MODEL, null), PM = readJSON(new URL('../soccer/props-model.json', import.meta.url), null), CM = readJSON(new URL('../soccer/cards-model.json', import.meta.url), null);     // research/soccer_props.py
  let goals = null; const posted = new Map();             // game -> both elevens, once they're out
  if (GM) {
    const src = GS.level || (SM?.sh.level && { sh: SM.sh.level.days, sot: SM.sot.level.days });
    const level = src ? { sh: levelOf(src.sh, today), sot: levelOf(src.sot, today) } : undefined;
    if (level) console.log(`Shooting level: shots x${level.sh.toFixed(3)}, on target x${level.sot.toFixed(3)}`);
    const next = new Map();                               // team -> its next game still to play
    for (const g of schedule) if (g.state === 'pre' && g.date >= today) for (const ab of [g.home.ab, g.away.ab]) if (!next.has(ab)) next.set(ab, g);
    const prevData = readJSON(OUT, {});
    const frozen = prevData.goals?.rows || [];
    const started = schedule.filter(g => g.state !== 'pre' && Date.now() - Date.parse(g.start) < 18 * 3600e3 && frozen.some(r => r.gid === g.id));
    const round = [...new Map([...started, ...next.values()].map(g => [g.id, g])).values()].sort((a, b) => a.start.localeCompare(b.start));
    const first = round.find(g => g.state === 'pre')?.date || round[0]?.date;
    const rows = [];
    for (const g of round) {
      if (g.state !== 'pre') { rows.push(...frozen.filter(r => r.gid === g.id)); continue; }
      let squads = null;                                     // the matchday squads, once posted
      if (Date.parse(g.start) - Date.now() < 3 * 3600e3) {
        try {
          const s = await get(`${SITE}/summary?event=${g.id}`);
          const R = (s.rosters || []).filter(r => r.roster?.length);
          if (R.length === 2) squads = Object.fromEntries(R.map(r => [abOf(r.team), new Map(r.roster.map(x => [x.athlete?.id, x.starter ? 'XI' : 'bench']))]));
          if (squads) posted.set(g.id, squads);
        } catch (e) { /* no lineups yet */ }
      }
      for (const [ab, opp, home] of [[g.home.ab, g.away.ab, true], [g.away.ab, g.home.ab, false]]) {
        const imp = g.lines?.impHome != null ? (home ? g.lines.impHome : g.lines.impAway) : null, oppImp = imp == null ? null : home ? g.lines.impAway : g.lines.impHome;
        const tf = teamFeatures(GS, keyOf(ab), keyOf(opp)), ct = cardTeam(GS, keyOf(ab), keyOf(opp));
        for (const a of rosters.get(ab) || []) {
          const f = feats(a.id, ab, g.date); if (!f) continue;
          const xi = squads?.[ab] ? squads[ab].get(a.id) || 'out' : null;
          if (xi === 'out') continue;
          // every price is "if he plays": books void a player prop when he doesn't take part, so his
          // chance of sitting comes out (it put a fringe player at +4595 against a book's +307)
          const P0 = goalPrice(f, { imp, home }, GM, xi), play = P0.ps + P0.pb;
          if (!(play > 0.01)) continue;
          // some books void the bet unless he STARTS (DraftKings and Caesars on shots, ProphetX and Polymarket on everything,
          // 12/28), so before the lineups each row also carries its prices if he starts: pSt, and st per line (sh / sot)
          const split = xi == null && P0.ps / play < 0.995;
          const P = { ...P0, p: P0.p / play }, FX = goalFactors(f, { imp, home }, GM, P);
          // shots and on target: the distribution (its last bucket the tail) and the role it assumes
          const shot = {};
          if (SM && (tf.osha != null || L.crossYear)) for (const kind of ['sh', 'sot']) {
            const S = shotLadder(f, tf, { home, imp, oppImp, level }, SM, kind, xi);
            const cond = S.pmf.map((v, i) => Math.max(0, i === 0 ? v - (1 - play) : v) / play);    // if he plays
            const top = PMF_TOP[kind], pmf = cond.slice(0, top); pmf.push(Math.max(0, 1 - pmf.reduce((x, y) => x + y, 0)));
            shot[kind] = { pmf: pmf.map(v => +v.toFixed(4)), ps: +S.ps.toFixed(3), pb: +S.pb.toFixed(3),
              mu: +(S.mu / play).toFixed(3), muSt: +S.muStart.toFixed(2), muSub: +S.muSub.toFixed(2), r90: +(kind === 'sh' ? S.sh90 : S.sot90).toFixed(2),
              ...(split ? { st: SM[kind].lines.map(L => +Math.max(0, 1 - S.pmfSt.slice(0, Math.floor(L) + 1).reduce((x, y) => x + y, 0)).toFixed(4)) } : {}) };
          }
          // 2+ goals, a hat trick, the first goal (if he's on before it) and an assist: [the price, and before the lineups the price if he starts]
          const more = {}, two = (v) => +Math.max(v, 1e-5).toFixed(5);     // a keeper's 2+ would round to 0
          if (PM) {
            const Q = goalProps(P0, f, { imp, oppImp }, GM, PM, xi), A = assistPrice(f, { imp }, GM.role, PM, L.key, xi);
            for (const [k, v] of [['g2', Q.two], ['g3', Q.three], ['gf', Q.first], ['as', A]]) if (v) more[k] = split ? [two(v.p), two(v.st)] : [two(v.p)];
            if (A) Object.assign(more, { xa90: +A.xa90.toFixed(3), xa8: +A.xa8.toFixed(3)});
          }
          // to be booked, the same two prices; cb: his cards and fouls per 90, then the cards a game the other side's opponents get and the level
          const C = CM && cardPrice({ ...f, ...cardFeatures(GS, a.id) }, ct, { imp, oppImp, home }, GM.role, CM, L.key, xi);
          if (C) Object.assign(more, { cd: split ? [two(C.p), two(C.st)] : [two(C.p)], cb: [+C.c90.toFixed(3), +C.f90.toFixed(2), +ct.oyca.toFixed(2), +ct.lyc.toFixed(2), +C.w90.toFixed(2)] });
          if (shot.sh) Object.assign(shot, { stMin: f.stMin, subMin: f.subMin, osha: tf.osha == null ? null : +tf.osha.toFixed(1) });
          rows.push({ gid: g.id, start: g.start, pid: a.id, name: a.displayName, team: ab, opp, home, pos: squad[a.id]?.pos || f.pos, hs: squad[a.id]?.hs || 0,
            p: +P.p.toFixed(4), ...(split ? { pSt: +P0.pSt.toFixed(4) } : {}), pAll: +P0.p.toFixed(4), play: +play.toFixed(3), ps: +P.ps.toFixed(3), pb: +P.pb.toFixed(3), mu: +(P.mu / play).toFixed(3), muPk: +P.muPk.toFixed(3), em: +P.x.em.toFixed(1), st5: f.st5, imp, noLine: imp == null ? 1 : 0, xi,
            g90: +P.x.g90.toFixed(3), sh90: +P.x.sh90.toFixed(2), sot90: +P.x.sot90.toFixed(2), pk: +(f.pkShare || 0).toFixed(2), pkN: f.pkN,
            apps: f.apps, np: f.np, shots: f.sh, sots: f.sot, min: f.min, fx: FX, ...shot, ...more });
        }
      }
    }
    rows.sort((a, b) => b.p - a.p);
    goals = { from: first || null, to: round.at(-1)?.date || null, generated: new Date().toISOString(),
      model: GM.meta?.walkForward || null, shotsModel: SM ? { sh: SM.sh.meta?.walkForward, sot: SM.sot.meta?.walkForward, lines: { sh: SM.sh.lines, sot: SM.sot.lines } } : null, rows, propsModel: PM ? { assist: PM.assist.wf[L.key], two: PM.two.wf, three: PM.three.wf, first: PM.first.wf } : null, cardsModel: CM?.wf[L.key] || null };
    // the last pre-kickoff price of every priced player, by date and game: Recap and Schedule grade off it
    const H = readJSON(GOAL_HIST, { days: {} });
    // { g: P(goal), g2, g3, gf, as, cd, sh: [mu, P(o0.5), P(o1.5) …], sot: […] } per player (a bare number is an older goal-only entry)
    const lad = (S, kind) => S ? [S.mu, ...SM[kind].lines.map(L => +Math.max(0, 1 - S.pmf.slice(0, Math.floor(L) + 1).reduce((x, y) => x + y, 0)).toFixed(4))] : undefined;
    for (const r of rows) if (new Date(r.start) > new Date()) {
      const d = etDate(new Date(r.start));
      ((H.days[d] ||= {})[r.gid] ||= {})[r.pid] = { g: r.p, g2: r.g2?.[0], g3: r.g3?.[0], gf: r.gf?.[0], as: r.as?.[0], cd: r.cd?.[0], sh: lad(r.sh, 'sh'), sot: lad(r.sot, 'sot') };
    }
    for (const d of Object.keys(H.days)) if (d < shiftDate(today, -HIST_DAYS)) delete H.days[d];
    fs.writeFileSync(GOAL_HIST, JSON.stringify(H));
    const topSh = rows.filter(r => r.sh).sort((a, b) => b.sh.mu - a.sh.mu)[0];
    console.log(`Goals: ${rows.length} players priced across ${round.length} games (${first || 'no round'}), top ${rows[0] ? `${rows[0].name} ${(rows[0].p * 100).toFixed(1)}%` : '—'}; shots ${rows.filter(r => r.sh).length}${topSh ? `, top ${topSh.name} ${topSh.sh.mu.toFixed(2)}` : ''}`);
  } else console.log(`Goals: no ${fileOf(L, 'goals-model.json')}, board skipped`);

  // ── 7) Leaders: season totals; last season's until 30 players have played ─
  const played = Object.entries(state.players).filter(([, p]) => p.gp > 0);
  const fromPrev = played.length < 30 && state.prev;
  const src = fromPrev ? Object.entries(state.prev.players) : played;
  const famOf = (pid, p) => squad[pid]?.pos || Object.entries(p.fam || {}).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  // a player files under his current squad (he may have moved since), else the club he last played for
  const row = ([pid, p]) => ({ pid, name: p.name, team: (fromPrev ? p.team : squad[pid]?.team || p.team), pos: famOf(pid, p),
    hs: squad[pid]?.hs || p.hs ? 1 : 0, gp: p.gp, gs: p.gs, min: p.min, g: p.g, a: p.a, sh: p.sh, sot: p.sot, pk: p.pk, yc: p.yc, rc: p.rc });
  const leaders = src.filter(([, p]) => p.min > 0).map(row)
    .sort((a, b) => b.g - a.g || b.a - a.a || b.sot - a.sot || b.min - a.min).slice(0, LEADERS);
  // ...plus everyone else's attacking totals, so a sort by shots or assists isn't cut off by the goals ranking
  const inTop = new Set(leaders.map(l => l.pid));
  leaders.push(...src.filter(([pid, p]) => p.min > 0 && !inTop.has(pid) && (p.sh >= 10 || p.a >= 2 || p.min >= 900)).map(row));

  // a final the ratings missed (a failed build, an older copy of the file) joins off the recap, which keeps four weeks
  if (SS) for (const [gid, g] of Object.entries(recapGames).filter(([k]) => !SS.done[k]).sort((a, b) => a[1].date < b[1].date ? -1 : 1)) {
    const pk = {}; for (const x of g.goals) if (x.kind === 'Penalty' && x.pid) pk[x.pid] = (pk[x.pid] || 0) + 1;
    if (applyScore(SS, L.cup ? L.espn : L.key, teams[g.home.ab]?.id, teams[g.away.ab]?.id, { id: gid, date: g.date, home: g.home, away: g.away, goals: g.goals, box: { h: g.box?.[g.home.ab], a: g.box?.[g.away.ab] },
      players: g.players.map(x => ({ pid: x[0], side: x[2] === g.home.ab ? 'h' : 'a', gpos: x[3], starter: !!x[4], min: x[5], g: x[6], a: x[7], sh: x[8], sot: x[9], pk: pk[x[0]] || 0 })) })) rated++;
  }
  // ── 7b) Final scores, ours: no betting line in it. A started game keeps the last one from before kickoff; score-log.json is for grading.
  const SC = modelAt(SCORE_MODEL); let score = null;
  if (SS && SC) try {
    const was = new Map((readJSON(OUT, {}).schedule || []).filter(g => g.our).map(g => [g.id, g.our])), log = readJSON(SCORE_LOG, { games: {} }); let n = 0, nx = 0;
    log.cols = ['date', 'league', 'away', 'home', 'awayGoals', 'homeGoals', 'lineupsKnown', 'mktAwayGoals', 'mktHomeGoals', 'mktAway', 'mktDraw', 'mktHome', 'total'];
    for (const g of schedule) {
      if (g.state !== 'pre' || Date.parse(g.start) <= Date.now()) { if (was.has(g.id)) g.our = was.get(g.id); continue; }
      const sq = posted.get(g.id), xi = (ab) => sq?.[ab] ? [...sq[ab]].filter(x => x[1] === 'XI').map(x => ({ pid: x[0], gpos: squad[x[0]]?.pos })) : null;
      const p = scoreOf(SS, SC, L.cup ? L.espn : L.key, teams[g.home.ab]?.id, teams[g.away.ab]?.id, xi(g.home.ab), xi(g.away.ab), !!g.neu); if (!p) continue;
      g.our = { h: +p.h.toFixed(2), a: +p.a.toFixed(2), ...(p.xi ? { xi: 1 } : {}) }; n++; nx += p.xi;
      const l = g.lines || {}; log.games[g.id] = [g.date, L.key, g.away.ab, g.home.ab, g.our.a, g.our.h, p.xi, l.impAway ?? null, l.impHome ?? null, l.pAway ?? null, l.pDraw ?? null, l.pHome ?? null, l.total ?? null];
    }
    score = { rho: SC.rho, w: SC.w }; delete SS.warm; fs.writeFileSync(SCORE_STATE, JSON.stringify(trimScore(SS, today))); fs.writeFileSync(SCORE_LOG, JSON.stringify(log));
    console.log(`Final scores: ${n} games (${nx} with both lineups), ${rated} new finals rated`);
  } catch (e) { console.warn(`Final scores not built: ${e.message}`); }

  const nl = LK.save();
  let fun = readJSON(OUT, {}).fun || null;       // the watch lists (soccer-fun.js): a bad day there keeps the last ones
  try {
    fun = await buildFun({ L, file: F, dir: new URL('../soccer/', import.meta.url), season: +season.slice(0, 4) || seasonOf(L, today), today, rosters, squad, state, apps: GS.players, rows: goals?.rows || [], schedule, games: recapGames, prices: readJSON(GOAL_HIST, { days: {} }).days });
  } catch (e) { console.warn(`Watch lists not built: ${e.message}`); }

  const data = { generated: new Date().toISOString(), today, league: L.name, lg: L.key, season, seasonStart, calendar: L.cup ? [...new Set(schedule.map(g => g.date))] : calendar, nextDay,
    leadersFrom: fromPrev ? state.prev.season : season, teams, schedule, recap, leaders, goals, score, fun };
  fs.writeFileSync(OUT, JSON.stringify(data));
  fs.writeFileSync(STATE_PATH, JSON.stringify(state));
  fs.writeFileSync(GOAL_STATE, JSON.stringify(GS));
  const PR = LK.pairs(goals?.rows || []);
  fs.writeFileSync(F('pairs.json'), JSON.stringify(PR));
  console.log(`Pairs: ${nl} games of this league's own links, ${Object.keys(PR.set).length} set-up pairs and ${Object.keys(PR.both).length} who scored together, since ${PR.from}`);
  console.log(`Wrote ${fileOf(L, 'data.json')} — ${Object.keys(teams).length} teams, ${schedule.length} scheduled, ${recap.length} recapped, ${leaders.length} players (${fromPrev ? 'last season' : 'this season'})`);
}

/** Worth building on this tick: a game today or still on from last night; else once a day (once a week with nothing on the schedule). */
function due(L) {
  const d = readJSON(new URL(`../${fileOf(L, 'data.json')}`, import.meta.url), null), today = etDate(), yday = shiftDate(today, -1);
  if (!d?.schedule) return true;
  if (d.schedule.some(g => g.date === today || (g.date === yday && g.state !== 'post'))) return true;
  if (etDate(new Date(d.generated)) >= today) return false;
  return d.schedule.length > 0 || new Date().getDay() === 1 || Date.now() - Date.parse(d.generated) > 7 * 864e5;
}

const asked = process.argv.slice(2), unknown = asked.filter(k => !LEAGUES[k]);
if (unknown.length) { console.error(`unknown league ${unknown.join(', ')}: ${Object.keys(LEAGUES).join(', ')}`); process.exit(1); }
// on GitHub, start from main as it is now: the lineup watcher runs for hours and refreshes scripts/ itself, but the fitted models
// are in soccer/, so new code met old models, and its next push would have put them back (12/29). Never on Ron's Mac.
if (process.env.GITHUB_ACTIONS === 'true') {
  try { execFileSync('git', ['fetch', '-q', 'origin', 'main'], { stdio: 'inherit' }); execFileSync('git', ['reset', '-q', '--hard', 'FETCH_HEAD'], { stdio: 'inherit' }); }
  catch { console.log('could not refresh from main: building with what we have'); }
}
const run = (asked.length ? asked : LIVE).map(k => LEAGUES[k]).filter(L => asked.length || due(L) || (console.log(`${L.name}: nothing new to build`), false));
// one league's failure doesn't cost the others their build, but the run still fails (a build alert)
for (const L of run) { console.log(`\n── ${L.name} ──`); try { await build(L); } catch (e) { console.error(`${L.name} failed:`, e); process.exitCode = 1; } }
