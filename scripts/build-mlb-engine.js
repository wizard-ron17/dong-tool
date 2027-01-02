// Tonight's MLB prices for every market the books post, from the engine (mlb-engine.js, mlb-sim.js, mlb-steal.js). Runs right after build-data.js and reads
// its line-ups, starters, weather and game lines from mlb/data.json.
//   1. Adds every finished day since the last run to the memory (mlb/engine-state.json; the first run starts from research/mlb_live_start.json). A day goes in
//      once, whole, and only when every game's trips match its box score.
//   2. Plays tonight's games 30,000 times each and writes mlb/engine.json.
//   3. Freezes each game's prices before it starts and grades them when its day is added: mlb/engine-record.json, the boards' Results.
// Tests never touch mlb/: node scripts/build-mlb-engine.js --data <data.json> --state <file> --out <folder> [--now 2026-09-24T20:00:00Z] [--frozen (add no days)] [--n 30000]
import fs from 'node:fs'; import * as V from './mlb-live.js'; import { compile } from './mlb-sim.js'; import { readDay, weatherOf } from './mlb-day.js'; import * as Q from './mlb-record.js'; import { swap, relog } from './mlb-homers.js';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1] ?? true; }, has = (k) => process.argv.includes('--' + k), U = (p) => new URL('../' + p, import.meta.url), J = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const OUT = arg('out') ? arg('out') + '/' : U('mlb/').pathname, STATE = arg('state', U('mlb/engine-state.json').pathname), N = +arg('n', 30000), now = new Date(arg('now', Date.now())), et = (d) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), today = et(now), plus = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const R = (f) => J(U('research/' + f)), hook = R('mlb_hook.json'), C = { M: R('mlb_engine_model.json'), R: compile(R('mlb_runs.json'), hook), L: R('mlb_leash.json'), S: R('mlb_steal.json'), N }, B = R('mlb_bulk.json');
const m = V.load(fs.readFileSync(fs.existsSync(STATE) ? STATE : U('research/mlb_live_start.json'), 'utf8')), notes = [];
const RECORD = (arg('out') ? OUT : U('mlb/').pathname) + 'engine-record.json', rec = fs.existsSync(RECORD) ? J(RECORD) : Q.blank();      // every board graded against what happened (mlb-record.js)

// ---- 1. the days since last time
async function sprint(y) {      // last season's sprint speeds: once a year
  if (m.sprint[y]) return; try { const t = await (await fetch(`https://baseballsavant.mlb.com/leaderboard/sprint_speed?year=${y}&min=5&csv=true`, { headers: { 'User-Agent': 'Mozilla/5.0' } })).text(), q = (l) => [...l.matchAll(/"([^"]*)"|([^,]+)|(?<=,)(?=,|$)/g)].map((x) => x[1] ?? x[2] ?? ''), [h, ...L] = t.replace(/^\uFEFF/, '').trim().split(/\r?\n/).map(q), i = h.indexOf('player_id'), s = h.indexOf('sprint_speed'); if (i < 0 || s < 0) throw new Error('no such columns'); const o = {}; for (const r of L) if (+r[s] > 15) o[r[i]] = +r[s]; if (Object.keys(o).length < 300) throw new Error('only ' + Object.keys(o).length); m.sprint[y] = o; delete m.sprint[y - 3]; V.speeds(m); } catch (e) { notes.push('sprint speeds ' + y + ': ' + e.message); }
}
const inSeason = (d) => d.slice(5) >= '03-15' && d.slice(5) <= '10-10'; let added = 0;
if (!has('frozen')) {
  const D = []; for (let d = plus(m.d, 1); d < today; d = plus(d, 1)) if (inSeason(d)) D.push(d); if (D.length) await sprint(+D.at(-1).slice(0, 4) - 1);
  add: for (let i = 0; i < D.length; i += 3) {
    const part = D.slice(i, i + 3); let got; try { got = await Promise.all(part.map((d, k) => readDay(d, { extra: k ? [] : m.wait }))); } catch (e) { notes.push(`${part[0]} waits: ${e.message}`); break; }      // a source is down: price off what we have, try again next run
    for (const x of got) {
      const age = (Date.parse(today) - Date.parse(x.d)) / 864e5, late = x.open.filter((g) => !g.susp); if (late.length && age < 3) { notes.push(`${x.d} waits: ${late.length} games not final`); break add; }
      if (x.off.length) { if (age < 3) { notes.push(`${x.d} waits: trips don't match the box score in ${x.off.map((o) => o.join('/')).join(', ')}`); break add; } notes.push(`${x.d} taken with a mismatch: ${x.off.map((o) => o.join('/')).join(', ')}`); }
      const done = new Set(x.games.map((g) => g.g)); m.wait = [...m.wait.filter((g) => !done.has(g.g)), ...x.open.map(({ g, d }) => ({ g, d }))].filter((g) => Date.parse(x.d) - Date.parse(g.d) < 60 * 864e5); V.addDay(m, x, C.M, hook); added++; if (rec.open[x.d]) { Q.grade(rec, x.d, rec.open[x.d], Q.results(x)); delete rec.open[x.d]; } console.log(`  added ${x.d}: ${x.games.length} games, ${x.pa.length} trips, ${x.farmB.length + x.farmP.length} minor league lines`);
    }
  }
  if (added) fs.writeFileSync(arg('out') ? OUT + 'engine-state.json' : STATE, V.save(m));
}

// ---- 2. tonight
const data = J(arg('data', U('mlb/data.json').pathname)), slate = data.todayDate, G = data.todaySchedule || [],      // the build's own slate: still yesterday's after midnight while games run, the next one on an off day
   was = fs.existsSync(OUT + 'engine.json') ? J(OUT + 'engine.json') : null, kept = new Map((was?.date === slate ? was.games : []).map((g) => [g.pk, g])), hurt = data.injuryStatus || {}, names = data.playerNames || {}, club = data.playerTeams || {};
/** Runs each side is expected to score: the posted total (moved by its own price), split by the win chance (research/mlb_total_join.py). */
const inv = (p) => { let a = -6, b = 6; for (let i = 0; i < 50; i++) { const x = (a + b) / 2, t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804 * Math.exp(-x * x / 2) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); if ((x > 0 ? 1 - d : d) < p) a = x; else b = x; } return (a + b) / 2; }, q = (o) => o < 0 ? -o / (100 - o) : 100 / (100 + o), dec = (o) => o < 0 ? 1 + 100 / -o : 1 + o / 100;
export function implied(c) { if (!c?.tot || !c.mlH || !c.mlA) return null; let T = c.tot; const p = q(c.mlH) / (q(c.mlH) + q(c.mlA)); if (c.oO && c.uO) T += inv(Math.min(0.9, Math.max(0.1, (1 / dec(c.oO)) / (1 / dec(c.oO) + 1 / dec(c.uO))))) * 4.4; const d = inv(p) * 4.3; return [(T - d) / 2, (T + d) / 2]; }
/** Tonight's nine: the club's own, else RotoWire's expected one, else the one it used last against this hand. Holes are filled from the last one. */
function nine(s, t) {
  const g = V.expect(m, s.teamAbbr, t, slate, (id) => !!hurt[id] || (club[id] && club[id] !== s.teamAbbr)), L = s.lineup?.length >= 9 ? s.lineup : s.rwLineup?.length >= 7 ? s.rwLineup : null; if (!L) return g && g.b.every(Boolean) ? { how: 'guess', cat: g.c, bats: g.b.map((b) => ({ b, s: data.batMeta?.[b]?.b ?? undefined })) } : null;
  const bats = Array.from({ length: 9 }, (_, i) => { const p = L.find((x) => x.order === i + 1); return p ? { b: +p.pid, s: p.bats ?? undefined, n: p.name } : null; }), got = new Set(bats.filter(Boolean).map((b) => b.b)); for (let i = 0; i < 9; i++) if (!bats[i]) { const b = g?.b.find((x) => x && !got.has(x)); if (!b) return null; got.add(b); bats[i] = { b }; }
  return { how: s.lineup?.length >= 9 || s.rwStatus === 'confirmed' ? 'posted' : 'expected', cat: +(L.find((x) => x.position === 'C')?.pid ?? g?.c ?? 0) || null, bats };
}
// The league's own word on tonight: a roof once it's called, and who starts the next two days (he isn't tonight's long man). Plus our hand-entered pitching plans.
const ahead = new Set(), sky = new Map(), plans = (() => { try { return J(U('mlb/pitching-overrides.json')).filter((o) => o.date === slate); } catch (e) { return []; } })();
if (G.some((g) => !g.started)) try { for (const x of (await (await fetch(`https://statsapi.mlb.com/api/v1/schedule?sportId=1&startDate=${slate}&endDate=${plus(slate, 2)}&hydrate=weather,probablePitcher`, { signal: AbortSignal.timeout(30000) })).json()).dates || []) for (const g of x.games) { if (x.date > slate) for (const s of ['away', 'home']) { const p = g.teams?.[s]?.probablePitcher?.id; if (p) ahead.add(p); } else if (g.weather?.condition) sky.set(g.gamePk, g.weather); } } catch (e) { notes.push('the league\'s schedule: ' + e.message); }
/** Tonight's weather as the engine takes it: [temperature, wind toward center, chance the roof is shut (null = no roof)]. A moving roof is the forecast and a shut roof mixed by how likely each is, until the league says. */
function air(g) {
  const w = data.weatherByVenue?.[g.venue], f = g.weather; if (f?.roofed) { const said = g.roofType === 'Retractable' && sky.get(g.gamePk); if (said) return [...weatherOf(said), /Roof Closed|Dome/.test(said.condition) ? 1 : 0]; const s = f.sky; return s ? [72 * s.shut + s.temp * (1 - s.shut), s.wind * (1 - s.shut), s.shut] : [72, 0, 1]; }
  return !w || f?.temp == null ? [72, 0, null] : [f.temp, (w.windForR + w.windForL) / (2 * 0.55 * Math.cos(Math.PI / 6)), null];      // build-data.js softens its wind by WX_WIND_DAMPEN (.55); the engine was fitted on the real thing
}
/** The arm this side faces opens tonight? -> { opener, bulk } for V.price, or nothing. */
function opens(s) {
  const o = plans.find((x) => x.team === s.teamAbbr), sp = +s.probablePitcherId, gone = (id) => !!hurt[id] || ahead.has(id) || (club[id] && club[id] !== s.teamAbbr) || G.some((g) => [g.away, g.home].some((q) => +q.probablePitcherId === id));
  if (o) return { opener: o.openerIP * 16, ...(o.bulk ? { bulk: { p: +o.bulk, q: 0.95 } } : {}) }; const c = V.follower(m, sp, s.teamAbbr, slate, B, gone); return c ? { opener: B.open, ...(c[0]?.[1] > 0.1 ? { bulk: { p: c[0][0], q: c[0][1] } } : {}) } : {};
}
const MAX = { h: 4, s1: 3, d2: 2, d3: 1, hr: 2, tb: 8, k: 4, bb: 3, r: 3, rbi: 5, hrr: 8 }, AMAX = { outs: 27, k: 14, h: 12, bb: 7, er: 8 }, over = (D, n) => { let x = 1; return Array.from({ length: n }, (_, i) => +Math.max(0, x -= D[i]).toFixed(4)); }, mean = (D) => +D.reduce((s, p, i) => s + p * i, 0).toFixed(3), games = [], t0 = Date.now(); let skipped = 0;
for (const g of G) {
  if (g.started) { const k = kept.get(g.gamePk); if (k) games.push({ ...k, started: 1 }); continue; }
  const S = [g.away, g.home]; if (S.some((s) => !s.probablePitcherId)) { skipped++; continue; }
  const th = S.map((s) => m.th[s.probablePitcherId] ?? (s.probablePitcherThrows === 'L' ? 1 : 0)), L = S.map((s, i) => nine(s, th[1 - i])); if (L.some((x) => !x)) { skipped++; notes.push(`${g.away.teamAbbr} @ ${g.home.teamAbbr}: no line-up to price`); continue; }
  const [temp, wind, roof] = air(g), op = S.map(opens), mk = implied(g.lines?.cur);
  const GM = { pk: g.gamePk, v: g.venue, d: slate, temp, wind, sides: S.map((s, i) => ({ team: s.teamAbbr, opp: S[1 - i].teamAbbr, sp: +S[1 - i].probablePitcherId, spT: S[1 - i].probablePitcherThrows, cat: L[1 - i].cat, runs: mk?.[i], ...op[1 - i], bats: L[i].bats })) }, r = V.price(m, GM, C), out = (data.picks || []).flatMap((x) => S.flatMap((s, h) => x.team === s.teamAbbr && (!x.oppPid || +x.oppPid === +S[1 - h].probablePitcherId) && !L[h].bats.some((b) => b.b === +x.pid) ? [{ h, b: +x.pid, s: x.bHand ?? undefined, slot: x.lineupOrder >= 1 && x.lineupOrder <= 9 ? x.lineupOrder : 6 }] : []));
  const more = out.length ? V.ifHeStarts(m, GM, r, C, out).map((x, i) => ({ id: out[i].b, h: out[i].h, hr: x.hr, w: x.why })) : [];      // on the homer board but not in the nine we expect
  games.push({ pk: g.gamePk, start: g.gameDate, away: g.away.teamAbbr, home: g.home.teamAbbr, v: g.venue, nohr: +r.nohr.toFixed(4), how: L.map((x) => x.how), mkt: mk && mk.map((x) => +x.toFixed(2)), runs: r.runs.map(mean), win: +[...r.runs[1]].reduce((s, p, i) => s + p * (r.runs[0].slice(0, i).reduce((a, b) => a + b, 0) + r.runs[0][i] / 2), 0).toFixed(4), wx: roof === 1 || (roof === null && g.weather?.temp == null) ? null : [Math.round(temp), +wind.toFixed(1)], ...(roof != null ? { roof } : {}),
    ...(more.length ? { more } : {}), bats: [0, 1].map((h) => L[h].bats.map((b, i) => ({ id: b.b, n: b.n ?? names[b.b] ?? String(b.b), ...Object.fromEntries(Object.entries(MAX).map(([k, n]) => [k, over(r.bat[h][i][k], n)])), ...(L[h].how === 'guess' ? {} : { f1: +r.first[h][i].toFixed(4) }), sb: +r.sb[h][i].toFixed(4), w: r.why[h][i], pa: mean(r.bat[h][i].pa) }))),
    arms: [0, 1].map((h) => { const s = S[h], a = r.arm[1 - h]; return { id: +s.probablePitcherId, n: s.probablePitcher, ...(s.probableProjected ? { guess: 1 } : {}), pit: r.leash[1 - h][0], ...Object.fromEntries(Object.entries(AMAX).map(([k, n]) => [k, over(a[k], n)])), avg: Object.fromEntries(Object.keys(AMAX).map((k) => [k, mean(a[k])])), ...(op[h].opener ? { opener: 1 } : {}), ...(r.arm2[1 - h] ? { then: { id: op[h].bulk.p, n: names[op[h].bulk.p] ?? null, chance: +op[h].bulk.q.toFixed(3), pit: V.starter(m, op[h].bulk.p, s.teamAbbr, slate, C.L)[0], ...Object.fromEntries(Object.entries(AMAX).map(([k, n]) => [k, over(r.arm2[1 - h][k], n)])), avg: Object.fromEntries(Object.keys(AMAX).map((k) => [k, mean(r.arm2[1 - h][k])])) } } : {}) }; }) });      // arms[h] pitches FOR side h; then = the long man likely to follow an opener, his line given that he does
}
{ const q = games.flatMap((g) => g.arms.filter((a) => a.then && !a.then.n).map((a) => a.then)); if (q.length) try { for (const p of (await (await fetch('https://statsapi.mlb.com/api/v1/people?personIds=' + [...new Set(q.map((a) => a.id))].join(','), { signal: AbortSignal.timeout(30000) })).json()).people || []) for (const a of q) if (a.id === p.id) a.n = p.fullName; } catch (e) { notes.push('names: ' + e.message); } for (const a of q) a.n ??= String(a.id); }
if (games.length) Q.freeze(rec, slate, games); for (const d of Object.keys(rec.open)) if (d < plus(today, -10)) delete rec.open[d]; fs.writeFileSync(RECORD, JSON.stringify(rec));
if (!games.length && kept.size) { console.log('engine: nothing to price, kept the last file'); process.exit(0); }
fs.writeFileSync(OUT + 'engine.json', JSON.stringify({ built: now.toISOString(), date: slate, through: m.d, n: N, notes, games }));
if (games.length) try {      // the homer boards, on these prices (mlb-homers.js). Last, and on its own: if it fails, they keep the old price and everything above still goes out
  const n = swap(data, games); fs.writeFileSync(arg('out') ? OUT + 'data.json' : U('mlb/data.json').pathname, JSON.stringify(data)); const k = arg('out') ? 0 : relog(U(`research/logs/mlb-slate/${slate}.json`).pathname, games);
  console.log(`homers: ${n} of ${(data.picks || []).length} board rows on the engine's price, Value ${data.value.length}, ${k} logged`);
} catch (e) { console.error('homer boards kept the old price: ' + e.stack); process.exitCode = 1; }
if (!games.length && G.some((g) => !g.started && g.away.probablePitcherId && g.home.probablePitcherId)) { console.error('engine: games to price and none priced\n  ' + notes.join('\n  ')); process.exitCode = 1; }      // the job fails, so the alert opens
console.log(`engine: memory through ${m.d}${added ? ` (${added} days added)` : ''}; ${games.length} games priced, ${skipped} skipped in ${Math.round((Date.now() - t0) / 1e3)}s${notes.length ? '\n  ' + notes.join('\n  ') : ''}`);
