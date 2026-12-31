// NHL final score (12/31): each side's expected goals; the winner, total and puck line all come off the two.
// This file is both the live model and the research replay (research/nhl_score_rows.mjs runs it over the saved seasons), so they can't drift apart.
// research/nhl_score.py fits the weights and grades it. No betting line goes in, and nothing known only after the game: the goalie is the one the
// club's recent starts point to, and a regular counts as missing only if he also missed its last game.
//   Full game everywhere = regulation and overtime goals, plus ONE goal for a shootout win (every venue read 12/31 settles that way).
import fs from 'node:fs';
const read = (f) => { try { return JSON.parse(fs.readFileSync(new URL(f, import.meta.url), 'utf8')); } catch { return null; } };
export const MODEL = read('../research/nhl_score_model.json');
// STEP: how far one game moves a rating (goals, shot quality); KEEP: what a rating keeps over the summer; GK: expected goals faced before a goalie's
// own record counts half; GF: how fast it fades (per goal faced); LV: games the league's level looks back over; REG: skaters who count as regulars
export const K = { SG: 0.02, SX: 0.1, KEEP: 0.6, GK: 60, GF: 250, LV: 400, NREC: 10 };

/** One game's play-by-play as the league sends it, kept small. The shape the saved research files have. */
const KIND = { goal: 'g', 'shot-on-goal': 's', 'missed-shot': 'm' }, sec = (t) => { const [m, s] = String(t || '0:00').split(':'); return +m * 60 + +s; };
export function fromPbp(d, x = {}) {
  if (!d?.plays?.length || !d.rosterSpots?.length) return null;
  const side = {}, shots = [], h = d.homeTeam.id;
  for (const p of d.plays) {
    const per = p.periodDescriptor?.number, k = KIND[p.typeDescKey], t = p.details || {}; if (per && p.homeTeamDefendingSide) side[per] = p.homeTeamDefendingSide[0];
    if (k) shots.push([per, sec(p.timeInPeriod), k, t.xCoord ?? null, t.yCoord ?? null, t.shotType ?? null, t.shootingPlayerId || t.scoringPlayerId || null, t.goalieInNetId || null, t.eventOwnerTeamId === h ? 1 : 0, p.situationCode, p.periodDescriptor?.periodType]);
  }
  const on = (id) => d.rosterSpots.filter((r) => r.teamId === id).map((r) => [r.playerId, r.positionCode]);
  return { ...x, hs: d.homeTeam.score, as: d.awayTeam.score, end: d.gameOutcome?.lastPeriodType, side, on: { h: on(h), a: on(d.awayTeam.id) }, shots };
}

/** The shot features the shot-quality model reads (weights: MODEL.xg). Null for an empty net, a shootout or a shot with no place. */
const TYPES = ['snap', 'slap', 'backhand', 'tip-in', 'deflected', 'wrap-around'];
export function shotX(s, side, prev) {
  const [per, t, , x, y, type, , goalie, home, sit, pt] = s; if (pt === 'SO' || x == null || y == null) return null;
  const c = String(sit || '1551').padStart(4, '0'), [ag, as, hs, hg] = [...c].map(Number); if (!goalie || (home ? ag : hg) === 0) return null;
  const d = side[per], net = d === 'l' || d === 'r' ? ((d === 'l') === !!home ? 89 : -89) : x >= 0 ? 89 : -89, dx = Math.abs(net - x), dy = Math.abs(y);
  const dist = Math.min(100, Math.max(1, Math.hypot(dx, dy))), ang = Math.atan2(dy, Math.abs(x) <= 89 ? dx : -dx) / (Math.PI / 2), own = home ? hs : as, opp = home ? as : hs;
  const reb = prev && prev[0] === per && t - prev[1] >= 0 && t - prev[1] <= 3 ? 1 : 0;
  return [1, Math.log(dist), dist / 30, ang, ang * ang, reb, own > opp ? 1 : 0, own < opp ? 1 : 0, reb * ang, ...TYPES.map((k) => type === k ? 1 : 0)];
}
export const eachShot = (g, fn) => { const last = {}; for (const s of g.shots) { const p = last[s[8]]; last[s[8]] = s; const X = shotX(s, g.side || {}, p); fn(s, X); } };

/** One final boiled down to what the ratings read: per side goals in regulation (rg), of them into an empty net (en), shot quality (x),
 *  the goalie who started and what he faced, and each skater's own shot quality. */
export function digest(g, xg = MODEL.xg) {
  const o = { gid: g.gid, date: g.date, type: g.type, season: +String(g.gid).slice(0, 4), end: g.end, hs: g.hs, as: g.as, h: { t: g.home, rg: 0, en: 0, x: 0, go: null, gx: 0, ga: 0, s: {} }, a: { t: g.away, rg: 0, en: 0, x: 0, go: null, gx: 0, ga: 0, s: {} } };
  for (const [k, S] of [['h', o.h], ['a', o.a]]) for (const [p, pos] of g.on[k]) if (pos !== 'G') S.s[p] = 0;
  eachShot(g, (s, X) => {
    const me = s[8] ? o.h : o.a, op = s[8] ? o.a : o.h; if (s[10] === 'SO') return;
    const goal = s[2] === 'g'; if (goal && s[10] === 'REG') { me.rg++; if (!X && !s[7]) me.en++; }
    if (s[7] && op.go == null) op.go = s[7];
    if (!X) return; const e = 1 / (1 + Math.exp(-X.reduce((z, v, i) => z + v * xg[i], 0)));
    me.x += e; if (me.s[s[6]] != null) me.s[s[6]] += e; if (s[7] === op.go) { op.gx += e; op.ga += goal ? 1 : 0; }
  });
  return o;
}

export const COLS = ['go', 'gd', 'xo', 'xd', 'home', 'b2b', 'ob2b', 'gk', 'miss', 'omiss', 'po'];
export function scoreState(start) {
  const S = start ? structuredClone(start) : { v: 1, season: 0, L: [3 * K.LV, K.LV, 2.9 * K.LV], T: {}, G: {}, P: {}, done: [] };
  const team = (t) => (S.T[t] ||= { go: 0, gd: 0, xo: 0, xd: 0, last: null, st: [], on: [] });
  const lv = () => S.L[0] / S.L[1], lx = () => S.L[2] / S.L[1], days = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
  /** A goalie's goals saved per goal the average one would allow on the same shots, pulled hard to 0. */
  const gk = (id) => { const [x, ga] = S.G[id] || [0, 0]; return (x - ga) / (x + K.GK); };
  /** The likely starter: most of the club's last ten starts; the night after he played, the other one. */
  function starter(t, date, b2b) {        // b2b: the schedule says he plays the night before, a game not played yet
    const T = team(t), n = {}; T.st.forEach((g, i) => { n[g] = (n[g] || 0) + 1 + i * 0.01; }); const o = Object.keys(n).sort((a, b) => n[b] - n[a]), y = T.last && days(date, T.last) === 1;
    return o.length > 1 && (y ? String(T.st.at(-1)) === o[0] : b2b) ? +o[1] : o.length ? +o[0] : null;
  }
  /** Shot quality a game the club is missing: skaters in at least half its last ten who also sat out the last one. out(id) adds tonight's known news. */
  function miss(t, out) {
    const T = team(t), H = T.on; if (H.length < 5) return 0; const c = {}; for (const g of H) for (const p of g) c[p] = (c[p] || 0) + 1; const last = new Set(H.at(-1).map(String)); let m = 0;
    for (const p in c) { const gone = out ? out(+p, last.has(p)) : !last.has(p); if (gone && c[p] >= H.length * 0.4) { const [x, n] = S.P[p] || [0, 0]; m += Math.max(0, (x + 0.1 * 10) / (n + 10) - 0.08); } }
    return m;
  }
  function feat(me, op, home, date, po, o) {
    const A = team(me), B = team(op), y = (T) => T.last && days(date, T.last) === 1 ? 1 : 0, l = lv(), g = starter(op, date, o?.b2b?.[op]);
    return { go: A.go / l, gd: B.gd / l, xo: A.xo / lx(), xd: B.xd / lx(), home: home ? 1 : 0, b2b: o?.b2b?.[me] ?? y(A), ob2b: o?.b2b?.[op] ?? y(B), gk: g ? gk(g) : 0, miss: miss(me, o?.out?.[me]), omiss: miss(op, o?.out?.[op]), po: po ? 1 : 0, g };
  }
  const roll = (s) => { if (s === S.season) return; if (S.season) for (const T of Object.values(S.T)) { for (const k of ['go', 'gd', 'xo', 'xd']) T[k] *= K.KEEP; T.on = []; T.last = null; } S.season = s; };
  /** One night's finals together: say(digest, featuresHome, featuresAway) hears what we had before them. */
  function night(date, D, say) {
    roll(D[0].season);
    if (say) for (const g of D) { const o = { neutral: g.neutral }; say(g, feat(g.h.t, g.a.t, !g.neutral, date, g.type === 3, o), feat(g.a.t, g.h.t, 0, date, g.type === 3, o), lv(), { ha: g.a.go ? gk(g.a.go) : 0, aa: g.h.go ? gk(g.h.go) : 0, sh: starter(g.h.t, date) === g.h.go ? 1 : 0, sa: starter(g.a.t, date) === g.a.go ? 1 : 0 }); }
    const l = lv(), x = lx(), f = 0.5 ** (1 / K.LV);
    for (const g of D) {
      const h = team(g.h.t), a = team(g.a.t);
      for (const [k, i, base, st] of [['g', 'rg', l, K.SG], ['x', 'x', x, K.SX]]) {
        const v = (s) => i === 'rg' ? s.rg - s.en : s.x, eh = v(g.h) - (base * 1.03 + h[k + 'o'] + a[k + 'd']), ea = v(g.a) - (base * 0.97 + a[k + 'o'] + h[k + 'd']);
        h[k + 'o'] += st * eh; a[k + 'd'] += st * eh; a[k + 'o'] += st * ea; h[k + 'd'] += st * ea;
      }
      S.L = [S.L[0] * f + (g.h.rg - g.h.en + g.a.rg - g.a.en) / 2, S.L[1] * f + 1, S.L[2] * f + (g.h.x + g.a.x) / 2];
      for (const s of [g.h, g.a]) {
        const T = team(s.t); T.last = date; if (s.go) { T.st = [...T.st, s.go].slice(-K.NREC); const e = S.G[s.go] || [0, 0], w = 0.5 ** (s.gx / K.GF); S.G[s.go] = [e[0] * w + s.gx, e[1] * w + s.ga]; }
        T.on = [...T.on, Object.keys(s.s).map(Number)].slice(-K.NREC); for (const [p, v] of Object.entries(s.s)) { const e = S.P[p] || [0, 0]; S.P[p] = [e[0] * 0.98 + v, e[1] * 0.98 + 1]; }
      }
    }
  }
  return { S, lv, feat, starter, night, replay(G, say) { const D = {}; for (const g of G) (D[g.date] ||= []).push(g); for (const d of Object.keys(D).sort()) night(d, D[d].sort((x, y) => x.gid - y.gid), say); return this; } };
}

/** Both sides' regulation goals -> the full-game chances. M = { tie: [k0, k1, k2], ot }: how much more often games end level or one or two apart after
 *  60 minutes than two separate Poissons say (late pressure, empty nets), and how far the better side leans in overtime. */
export function chances(h, a, M = MODEL) {
  const N = 13, p = (l) => { const o = [Math.exp(-l)]; for (let i = 1; i < N; i++) o.push(o[i - 1] * l / i); return o; }, H = p(h), A = p(a), T = []; let z = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { const x = H[i] * A[j] * (M.tie[Math.abs(i - j)] ?? 1); z += x; T.push([i, j, x]); }
  const w = 1 / (1 + Math.exp(-M.ot * (h - a))), o = { h: 0, a: 0, win: 0, tie: 0, h15: 0, a15: 0, tot: new Array(2 * N).fill(0) };
  for (const [i, j, y] of T) { const x = y / z, t = i === j; o.h += x * (i + (t ? w : 0)); o.a += x * (j + (t ? 1 - w : 0)); o.win += t ? x * w : i > j ? x : 0; o.tie += t ? x : 0; if (i - j > 1.5) o.h15 += x; if (j - i > 1.5) o.a15 += x; o.tot[i + j + (t ? 1 : 0)] += x; }
  return o;
}
export const lambda = (f, lv, M = MODEL) => lv * Math.exp(M.b0 + M.cols.reduce((z, c, i) => z + f[c] * M.b[i], 0));
/** Both sides together. The ratings say a lot about who wins and little about how many goals there'll be, so a game's own total counts only `ts` of the way
 *  from the league's level (12/31: totals went from well behind the close to level with it; the winner didn't move). */
export function pair(fh, fa, lv, M = MODEL) { const x = lambda(fh, lv, M), y = lambda(fa, lv, M), k = Math.exp(((M.ts ?? 1) - 1) * (Math.log(x * y) / 2 - Math.log(lv) - (M.c ?? 0))); return { h: x * k, a: y * k }; }
/** The market's own expected goals: p = the home side's fair chance, R = [[line, fair over (pushes out), weight]]. The same tables as ours, run backwards.
 *  Returns { h, a (final goals, the overtime / shootout one included), lh, la (regulation) } or null. */
export function invert(p, R, M = MODEL) {
  if (!(p > 0.03 && p < 0.97) || !R?.length) return null;
  const over = (o, L) => { let u = 0, d = 0; o.tot.forEach((x, i) => { if (i > L) u += x; else if (i < L) d += x; }); return u / (u + d); }, lg = (x) => Math.log(x / (1 - x)), W = R.reduce((z, r) => z + (r[2] || 1), 0);
  const at = (T) => { let lo = 0.15, hi = 0.85, o; for (let i = 0; i < 22; i++) { const s = (lo + hi) / 2; o = chances(T * s, T * (1 - s), M); if (o.win < p) lo = s; else hi = s; } return [o, (lo + hi) / 2]; };
  let lo = 2, hi = 12; for (let i = 0; i < 18; i++) { const T = (lo + hi) / 2, [o] = at(T); if (R.reduce((z, [L, f, w]) => z + (w || 1) * (lg(over(o, L)) - lg(f)), 0) / W < 0) lo = T; else hi = T; }
  const T = (lo + hi) / 2, [o, s] = at(T); return { h: o.h, a: o.a, lh: T * s, la: T * (1 - s) };
}

/** The build's step: roll the ratings over new finals, then price the next nights. Sets g.our = { h, a }, each side's regulation goals (chances() makes the
 *  rest); a started game keeps what it had. Returns { state, log, model } to save; nhl/score-log.json is ours beside the last posted line, for grading. */
export async function buildScores(schedule, { web, today, ahead, prev = [], say = console.log }) {
  if (!MODEL) return null;
  const st = scoreState(read('../nhl/score-state.json') || read('../research/nhl_score_start.json')), S = st.S, log = read('../nhl/score-log.json') || {}, had = new Set(S.done), was = new Map(prev.map((g) => [g.gameId, g.our]));
  const real = schedule.filter((g) => g.type === 2 || g.type === 3), fin = real.filter((g) => !had.has(g.gameId) && (g.state === 'OFF' || (g.state === 'FINAL' && g.date < today))), D = [];
  for (const g of fin) { const x = fromPbp(await web(`/gamecenter/${g.gameId}/play-by-play`).catch(() => null), { gid: g.gameId, date: g.date, type: g.type, neutral: g.neu || 0, home: g.home, away: g.away }); if (x) D.push(digest(x)); }
  // nights in order: a game that couldn't be read holds back every later night until the next build, for a day; then it's left out
  const got = new Set(D.map((g) => g.gid)), miss = fin.filter((g) => !got.has(g.gameId) && Date.parse(today) - Date.parse(g.date) < 2 * 864e5).map((g) => g.date).sort()[0], use = D.filter((g) => !miss || g.date < miss);
  st.replay(use); S.done = [...S.done, ...use.map((g) => g.gid)].filter((id) => Math.floor(id / 1e6) === S.season);
  const on = new Map(); for (const g of real) for (const t of [g.home, g.away]) on.set(`${t}|${g.date}`, 1);
  const until = new Date(Date.parse(today) + ahead * 864e5).toISOString().slice(0, 10); let n = 0;
  for (const g of real) {
    if (!['FUT', 'PRE'].includes(g.state) || g.date < today || g.date > until) { if (was.get(g.gameId)) g.our = was.get(g.gameId); continue; }
    const y = new Date(Date.parse(g.date) - 864e5).toISOString().slice(0, 10), o = { b2b: { [g.home]: on.has(`${g.home}|${y}`) ? 1 : 0, [g.away]: on.has(`${g.away}|${y}`) ? 1 : 0 } };
const v = pair(st.feat(g.home, g.away, !g.neu, g.date, g.type === 3, o), st.feat(g.away, g.home, 0, g.date, g.type === 3, o), st.lv()); g.our = { h: +v.h.toFixed(3), a: +v.a.toFixed(3) }; n++;
    const L = g.lines; if (L?.ml?.h != null && L.tot?.line != null) log[g.gameId] = [g.date, g.away, g.home, g.our.a, g.our.h, L.ml.a, L.ml.h, L.tot.line, L.tot.o, L.tot.u];
  }
  say(`  final scores: ${use.length} of ${fin.length} new finals read, ${n} games priced, league ${st.lv().toFixed(2)} goals a side`);
  return { state: S, log, model: { tie: MODEL.tie, ot: MODEL.ot, w: MODEL.w } };
}
