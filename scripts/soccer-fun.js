// Due, Milestones and Birthdays: soccer's three watch lists that are for fun (1/02, after scripts/nba-fun.js). None is a signal, and the pages say so with
// soccer's own numbers (research/soccer_fun.py).
//   due         the board's men with a long run since their last goal, assist or booking. League pages count league games, the cups every competition
//               (each league's own history, soccer-goals.js); past what that history holds it says "40+".
//   milestones  career goals, assists and games in THIS competition against the next round number. Past seasons are ESPN's club rows, added up
//               (<key>-career.json, read once a season per man), this season is the build's own count. ESPN's own all-time total is NOT used: it is wrong
//               for veterans (Neuer 524 Bundesliga games, his seasons add up to 550), and the "total" row of a season he changed clubs in repeats one club.
//               Checked against every game cached since 2021: goals agree on 99.6-100% of player-seasons.
//   birthdays   every squad's, three days back to a week out
import fs from 'node:fs';
import { pool } from './soccer-api.js';
const CORE = 'https://sports.core.api.espn.com/v2/sports/soccer', DAY = 864e5, dnum = (d) => Date.parse(d + 'T00:00:00Z') / DAY;
const read = (u, d) => { try { return JSON.parse(fs.readFileSync(u, 'utf8')); } catch (e) { return d; } };
const FUN = read(new URL('../research/soccer_fun.json', import.meta.url), { due: {}, bday: { rec: {} } });
const MS = { g: { every: 25, within: 3, label: 'Goals' }, a: { every: 25, within: 3, label: 'Assists' }, gp: { every: 100, within: 3, label: 'Games' } };
const MS_CUP = { g: { every: 10, within: 2, label: 'Goals' }, a: { every: 10, within: 2, label: 'Assists' }, gp: { every: 50, within: 2, label: 'Games' } };
const PER_BUILD = 350, BUDGET = 45e3;      // careers read a build, and the time they may take (lineups wait on this build): a new season's fill takes a few, and ESPN starts refusing a faster crawl
const ALL_STARS = '9817';                   // MLS All-Stars: an exhibition, filed under usa.1 like a club

/** ESPN's answer; null only when it says there is none (404). Anything else throws, so a refusal is never read as a zero. */
async function core(url) {
  for (let i = 0; ; i++) {
    let r = null; try { r = await fetch(url.replace('http:', 'https:'), { signal: AbortSignal.timeout(8000) }); } catch (e) { /* dropped */ }
    if (r?.ok) return r.json(); if (r?.status === 404) return null;
    if (i === 2) throw new Error(`${r?.status || 'no answer'} ${url}`);
    await new Promise(ok => setTimeout(ok, 1500 * (i + 1)));
  }
}
/** [games, goals, assists] in this competition through the season before `season`: each club's row of each season. */
export async function careerBefore(pid, espn, season) {
  const j = await core(`${CORE}/athletes/${pid}/statisticslog?limit=100`), sum = [0, 0, 0];
  const refs = new Set((j?.entries || []).flatMap(e => e.statistics.filter(s => s.type === 'team').map(s => s.statistics.$ref)));
  for (const u of refs) {
    const m = u.match(/leagues\/([^/]+)\/seasons\/(\d+)\/.*?teams\/(\d+)\//); if (!m || m[1] !== espn || +m[2] >= season || m[3] === ALL_STARS) continue;
    const s = Object.fromEntries(((await core(u))?.splits?.categories || []).flatMap(c => c.stats.map(x => [x.name, x.value])));
    ['appearances', 'totalGoals', 'goalAssists'].forEach((k, i) => { sum[i] += s[k] || 0; });
  }
  return sum;
}

/** @param o.L the league; o.file(name) its file; o.season the year it started; o.rosters Map club -> squad; o.squad pid -> { pos, hs }; o.state this season's totals;
 *  o.apps pid -> his games (soccer-goals.js); o.rows the priced board; o.schedule; o.games the recap's box scores; o.prices the kept pre-kickoff prices by day */
export async function buildFun({ L, file, dir, season, today, rosters, squad, state, apps, rows, schedule, games, prices }) {
  const men = new Map(); for (const [team, list] of rosters) for (const a of list || []) men.set(String(a.id), { pid: String(a.id), name: a.displayName, team, pos: squad[a.id]?.pos || null, hs: squad[a.id]?.hs || 0, bd: a.dateOfBirth?.slice(0, 10) || null });
  // ── careers ──
  let car = read(file('career.json'), null); if (car?.before !== season) car = { before: season, p: {} };
  const need = [...men.keys()].filter(p => !car.p[p]).sort((a, b) => (state.players[b]?.g || 0) - (state.players[a]?.g || 0)).slice(0, PER_BUILD); let bad = 0; const t0c = Date.now();
  await pool(need, 8, async (pid) => { if (bad > 15 || Date.now() - t0c > BUDGET) return; try { car.p[pid] = await careerBefore(pid, L.espn, season); } catch (e) { bad++; } });
  fs.writeFileSync(file('career.json'), JSON.stringify(car));
  const career = (pid) => { const c = car.p[pid], s = state.players[pid]; return c && { gp: c[0] + (s?.gp || 0), g: c[1] + (s?.g || 0), a: c[2] + (s?.a || 0) }; };
  // ── milestones: the chases, and the ones reached this season ──
  // MLS credits a second assist on a goal and our count of this season doesn't, so the two can't be added (63% of careers agree; everywhere else 96-98%)
  const { a: _a, ...noA } = MS, R = L.cup ? MS_CUP : L.key === 'mls' ? noA : MS, milestones = [];
  let log = read(file('milestones.json'), null); if (log?.season !== season) log = { season, snap: {}, watch: {}, reached: [] };
  const on = new Set(), lastGame = (pid) => apps[pid]?.apps?.at(-1);
  for (const [pid, m] of men) {
    const c = career(pid); if (!c) continue; const was = log.snap[pid];
    for (const [k, r] of Object.entries(R)) {
      const next = (Math.floor(c[k] / r.every) + 1) * r.every, key = (n) => `${pid}|${k}|${n}`;
      if (c[k] && next - c[k] <= r.within) { const { bd, ...x } = m; milestones.push({ ...x, stat: k, now: c[k], next, away: next - c[k] }); on.add(key(next)); log.watch[key(next)] ??= today; }
      if (was) for (let n = (Math.floor(was[k] / r.every) + 1) * r.every; n <= c[k]; n += r.every) {
        const g = lastGame(pid), { bd, ...x } = m; if (!log.reached.some(e => e.pid === pid && e.stat === k && e.n === n)) log.reached.push({ ...x, stat: k, n, date: g?.[1] || today, since: log.watch[key(n)] || null });
      }
    }
    log.snap[pid] = c;
  }
  for (const k of Object.keys(log.watch)) if (!on.has(k)) delete log.watch[k];
  milestones.sort((a, b) => a.away - b.away || b.next / R[b.stat].every - a.next / R[a.stat].every || a.name.localeCompare(b.name)); log.reached.sort((a, b) => b.date.localeCompare(a.date));
  fs.writeFileSync(file('milestones.json'), JSON.stringify(log));
  // ── due ──
  const G = {}; let from = '9999';        // who set up each goal, by game (soccer-links.js); a game before it starts says nothing
  for (const f of fs.readdirSync(dir).filter(f => /(^|-)links(-prior)?\.json$/.test(f))) { const j = read(new URL(f, dir), {}); Object.assign(G, j.games || {}); if (j.from && j.from < from) from = j.from; }
  const made = (a) => a[1] < from ? null : (G[a[0]]?.[1] || '').split(',').some(x => x.split(':')[1] === a.pid);
  // null = ESPN has no scorers, or no cards, for that game (some cup games). A game missing from the links had no assist in it: they keep only games with one
  const DUE = { g: [(r) => r.p, (a) => a[11] ? null : a[5] + a[7] > 0], as: [(r) => r.as?.[0], made], cd: [(r) => r.cd?.[0], (a) => a[13] == null ? null : a[13] > 0] }, due = { g: [], as: [], cd: [] };
  const soonest = new Map(); for (const r of rows) if (Date.parse(r.start) > Date.now() && r.pos !== 'GK' && !(soonest.get(r.pid)?.start <= r.start)) soonest.set(r.pid, r);
  for (const r of soonest.values()) for (const [k, [price, hit]] of Object.entries(DUE)) {
    const p = price(r), A = apps[r.pid]?.apps || []; if (!(p > 0)) continue;
    let n = 0, last = null, open = true, gap = false;
    for (let i = A.length - 1; i >= 0; i--) { const h = hit(Object.assign([...A[i]], { pid: r.pid })); if (h == null) { gap = true; break; } /* not known: the run is at least this long */ if (h) { last = A[i][1]; open = false; break; } n++; }
    if (n < 3 || n * p < 1 || (open && !gap && n < 20)) continue;       // a few games with none on record isn't a drought, it's a new man
    due[k].push({ pid: r.pid, name: r.name, team: r.team, opp: r.opp, home: r.home, pos: r.pos, hs: r.hs, gid: r.gid, start: r.start, n, ...(open ? { more: 1, ...(gap ? { gap: 1 } : {}) } : {}), last, p });
  }
  for (const k of Object.keys(due)) due[k].sort((a, b) => b.p - a.p);
  // ── birthdays ──
  const t0 = dnum(today), yr = +today.slice(0, 4), onDay = {}; for (const g of schedule) for (const t of [g.home.ab, g.away.ab]) onDay[t + g.date] = g;
  const birthdays = [];
  for (const m of men.values()) {
    if (!m.bd) continue; const md = m.bd.slice(4) === '-02-29' ? '-02-28' : m.bd.slice(4), day = [yr - 1, yr, yr + 1].map(y => y + md).find(d => dnum(d) - t0 >= -3 && dnum(d) - t0 <= 7); if (!day) continue;
    const g = onDay[m.team + day], r = g && rows.find(r => r.gid === g.id && r.pid === m.pid), was = g && prices?.[day]?.[g.id]?.[m.pid], box = g && games[g.id]?.players.find(p => String(p[0]) === m.pid), { bd, ...x } = m;
    birthdays.push({ ...x, day, turning: +day.slice(0, 4) - +bd.slice(0, 4), game: g ? { gid: g.id, opp: g.home.ab === m.team ? g.away.ab : g.home.ab, home: g.home.ab === m.team, start: g.start } : null,
      p: r?.p ?? was?.g ?? null, rec: FUN.bday.rec[m.pid] || null, res: box ? { min: box[5], g: box[6], a: box[7] } : null });
  }
  birthdays.sort((a, b) => a.day.localeCompare(b.day) || (b.game ? 1 : 0) - (a.game ? 1 : 0) || a.name.localeCompare(b.name));
  console.log(`Watch lists: due ${Object.entries(due).map(([k, v]) => `${k} ${v.length}`).join(', ')}; ${milestones.length} milestone chases, ${log.reached.length} reached; ${birthdays.length} birthdays; careers ${Object.keys(car.p).length}/${men.size} (${need.length ? `${Math.round((Date.now() - t0c) / 1e3)}s` : 'none to read'})${bad ? `, ${bad} not read (tried again next build)` : ''}`);
  const { rec, ...bd } = FUN.bday; return { due, dueTest: FUN.due, milestones, rungs: R, reached: log.reached.slice(0, 80), birthdays, bday: bd };
}
