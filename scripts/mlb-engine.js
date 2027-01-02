// The MLB batter engine: one chance for everything a trip to the plate can become, then a night's worth of trips.
// The live build and the research replay (research/mlb_engine.mjs) both run THIS file, so they can't drift apart.
//
// A trip is a tree, each branch asked only of the trips that reach it:
//   strikeout -> walk -> hit by pitch -> homer -> hit in play -> extra base -> triple
// Each branch's odds = the league's, moved by the batter, the arm (starter or tonight's pen), hands, home, park, weather and how
// often he's seen this starter. Every rate is pulled toward the league by its own amount (model.k); last season counts for part (model.w).
const NODE = ['k', 'bb', 'hbp', 'hr', 'hit', 'xb', 'd3'], J = NODE.length, CH = ['brl', 'xba', 'xs', 'pull', 'hard', 'blast', 'fast', 'whiff', 'called', 'chase', 'zone'], BRL = J, W = 2 * (J + CH.length);      // CH: contact quality, kept per ball in play: barrels, expected hits, expected bases / 4, pulled in the air, hard hit, blasts (squared up on a fast swing), 75+ mph swings; then per pitch: misses per swing, called strikes, chases, pitches in the zone
// event: 0 out, 1 strikeout, 2 walk, 3 hit by pitch, 4 homer, 5 single, 6 double, 7 triple -> each branch: 1 yes, 0 no, -1 never asked
const ASK = [[0, 0, 0, 0, 0, -1, -1], [1, -1, -1, -1, -1, -1, -1], [0, 1, -1, -1, -1, -1, -1], [0, 0, 1, -1, -1, -1, -1], [0, 0, 0, 1, -1, -1, -1], [0, 0, 0, 0, 1, 0, -1], [0, 0, 0, 0, 1, 1, 0], [0, 0, 0, 0, 1, 1, 1]];
const PARK_K = [300, 300, 60, 120, 400, 150, 60], BASE_K = [[60, 150], [120, 200], [250, 400], [220, 500], [400, 900], [250, 600], [200, 400]];      // for judging a park only: enough to take out who batted there
const logit = (p) => Math.log(p / (1 - p)), expit = (x) => 1 / (1 + Math.exp(-x)), clip = (p) => Math.min(1 - 1e-5, Math.max(1e-5, p));

const newState = () => ({ bat: {}, pit: {}, pen: {}, lg: [new Float64Array(W), new Float64Array(W)], park: {}, bf: {}, penL: {}, trips: {}, spd: {}, vel: {}, farm: {}, farmB: {}, cal: new Float64Array(2 * J) });
const two = (m, id) => m[id] ?? (m[id] = [new Float64Array(W), new Float64Array(W)]);      // [this season, last]
/** A new season: this one becomes last one (and last one fades into it by `fade`). */
function roll(st, fade = 0.6) {
  const r = (x) => { for (let i = 0; i < W; i++) { x[1][i] = x[0][i] + fade * x[1][i]; x[0][i] = 0; } };
  for (const m of [st.bat, st.pit, st.pen]) Object.values(m).forEach(r); r(st.lg); st.cal = st.cal.map((x) => x * 0.3);
  for (const m of [st.farm, st.farmB]) for (const f of Object.values(m)) for (let i = 0; i < f.length; i++) f[i] *= 0.5;
  for (const b of Object.values(st.bf)) { b[2] = b[0] + fade * b[2]; b[3] = b[1] + fade * b[3]; b[0] = b[1] = 0; }
}
const LG_PRIOR = 8000, CAL_K = 300;      // trips of last season kept behind the league's rate; how slowly our own misses are believed
/** The league's rate on a branch: this season, leaning on last season's for the first week or two. */
function lgRate(st, j) { const [c, p] = st.lg, f = p[2 * j] ? Math.min(1, LG_PRIOR / p[0]) : 0, n = c[2 * j] + f * p[2 * j], s = c[2 * j + 1] + f * p[2 * j + 1]; return n ? clip(s / n) : 0.1; }
const dev = (x, j, k, w, lg, L) => { if (!x) return 0; const n = x[0][2 * j] + w * x[1][2 * j], s = x[0][2 * j + 1] + w * x[1][2 * j + 1]; return logit(clip((s + k * lg) / (n + k))) - L; };
const CAL = new Float64Array(2 * J), parkKey = (v, s) => `${v}|${s ? 'L' : 'R'}`;
const parkDev = (st, v, s, j) => { const x = st.park[parkKey(v, s)]; return x ? x[2 * j + 1] / (x[2 * j] + PARK_K[j]) : 0; };

/** How far this season's trips have run from what we priced, on the log-odds scale: the ball and the strike zone change from year to year. */
const drift = (st, j, M) => st.cal[2 * j + 1] / (st.cal[2 * j] + (M.calK ?? CAL_K));

/** Call once a day, before its games are added: our older misses fade (M.fade), and so does this season's record of every hitter, arm and bullpen (M.rec: half its weight after about 70 days). */
function newDay(st, M) {
  const f = M.fade ?? 1, r = M.rec ?? 1; for (let i = 0; i < st.cal.length; i++) st.cal[i] *= f;
  if (r < 1) for (const m of [st.bat, st.pit, st.pen]) for (const k in m) { const c = m[k][0]; for (let i = 0; i < c.length; i++) c[i] *= r; }
}
/** One finished trip (with M and the night's h, tto, slot, temp, wind, it also keeps score of our own price): { b, p, pt (fielding team), sp (1 = the starter), s (1 = bats left), t (1 = throws left), e, c (the CH values of a ball in play, null = not measured), v (park) }. */
function add(st, a, M) {
  const ask = ASK[a.e], B = two(st.bat, a.b), P = two(st.pit, a.p), N = a.sp ? null : two(st.pen, a.pt), K = st.park[parkKey(a.v, a.s)] ?? (st.park[parkKey(a.v, a.s)] = new Float64Array(2 * J));
  if (M) { const c = { ...a, pen: a.sp ? 0 : 1 }; for (let j = 0; j < J; j++) if (ask[j] >= 0) { const { x, L } = feats(st, j, c, M), b = M.node[NODE[j]].b; let z = L; for (let i = 0; i < b.length; i++) z += b[i] * x[i]; const p = expit(z); CAL[2 * j] += p * (1 - p); CAL[2 * j + 1] += ask[j] - p; } for (let i = 0; i < CAL.length; i++) { st.cal[i] += CAL[i]; CAL[i] = 0; } }
  for (let j = 0; j < J; j++) {
    if (ask[j] < 0) continue;
    const lg = lgRate(st, j), L = logit(lg), p = expit(L + dev(B, j, BASE_K[j][0], 0.5, lg, L) + dev(P, j, BASE_K[j][1], 0.5, lg, L)); K[2 * j] += p * (1 - p); K[2 * j + 1] += ask[j] - p;
  }
  for (const x of N ? [B, P, N, st.lg] : [B, P, st.lg]) { for (let j = 0; j < J; j++) if (ask[j] >= 0) { x[0][2 * j]++; x[0][2 * j + 1] += ask[j]; } if (ask[3] >= 0) for (let i = 0; i < 7; i++) if (a.c[i] != null) { x[0][2 * (J + i)]++; x[0][2 * (J + i) + 1] += a.c[i]; } }
  if (!a.sp) { const l = st.penL[a.pt] ?? (st.penL[a.pt] = [0, 0]); l[0]++; l[1] += a.t; }
}
/** A day's pitches between one batter and one arm: { b, p, pt, sp, n, sw, m, c, z, o, ch } = pitches, swings, misses, called strikes, in the zone, out of it, chases. */
function addPitches(st, a) { const V = [[a.sw, a.m], [a.n, a.c], [a.o, a.ch], [a.z + a.o, a.z]]; for (const x of [two(st.bat, a.b), two(st.pit, a.p), a.sp ? null : two(st.pen, a.pt), st.lg]) if (x) V.forEach(([n, s], i) => { x[0][2 * (J + 7 + i)] += n; x[0][2 * (J + 7 + i) + 1] += s; }); }
/** A day's fastballs from one arm: how many, and their speeds added up. vel = [long memory: count, sum; short memory: count, sum]. */
function addVelo(st, p, n, s) { if (!n) return; const v = st.vel[p] ?? (st.vel[p] = [0, 0, 0, 0]); v[0] = v[0] * 0.93 + n; v[1] = v[1] * 0.93 + s; v[2] = v[2] * 0.5 + n; v[3] = v[3] * 0.5 + s; }
/** [how hard he throws against 94 mph, how much harder than that lately], both pulled toward 0 when we've seen little of him. */
function velo(st, p) { const v = st.vel[p]; if (!v) return [0, 0]; const l = v[1] / v[0]; return [(l - 94) / 2 * v[0] / (v[0] + 40), (v[3] / v[2] - l) * v[2] / (v[2] + 20)]; }
/** A AAA outing: batters, strikeouts, walks. */
function addFarm(st, p, n, k, bb) { const f = st.farm[p] ?? (st.farm[p] = [0, 0, 0]); f[0] += n; f[1] += k; f[2] += bb; }
/** What AAA says about an arm we've hardly seen (strikeouts and walks only), fading as he faces big-league hitters. */
function farm(st, p, j) { const f = st.farm[p]; if (!f || j > 1) return 0; const r = j ? 0.1 : 0.225, a = st.pit[p], n = a ? a[0][0] + a[1][0] : 0; return (logit((f[1 + j] + 100 * r) / (f[0] + 100)) - logit(r)) * 200 / (n + 200); }
/** A hitter's AAA day: [trips, strikeouts, walks, hit by pitch, homers, hits, doubles, triples] -> each branch's tries and successes. */
function addFarmBat(st, b, [n, k, bb, hp, hr, h, d2, d3]) { const f = st.farmB[b] ?? (st.farmB[b] = new Array(2 * J).fill(0)), c = n - k - bb - hp, x = [n, k, n - k, bb, n - k - bb, hp, c, hr, c - hr, h - hr, h - hr, d2 + d3, d2 + d3, d3]; for (let i = 0; i < x.length; i++) f[i] += x[i]; }
const FARM_LG = [0.219, 0.146, 0.02, 0.046, 0.316, 0.256, 0.099], FARM_K = [60, 100, 300, 150, 300, 200, 100];      // AAA's own level, and how much of it to keep behind a short record
/** What AAA says about a bat we've hardly seen, branch by branch, fading as he gets big-league trips. */
function farmBat(st, b, j) { const f = st.farmB[b]; if (!f) return 0; const r = FARM_LG[j], a = st.bat[b], n = a ? a[0][0] + a[1][0] : 0; return (logit(clip((f[2 * j + 1] + FARM_K[j] * r) / (f[2 * j] + FARM_K[j]))) - logit(r)) * 200 / (n + 200); }
/** A finished start: how many batters he faced. */
function addStart(st, p, n) { const b = st.bf[p] ?? (st.bf[p] = [0, 0, 0, 0, null]); b[0]++; b[1] += n; b[4] = b[4] == null ? n : 0.7 * b[4] + 0.3 * n; }
/** A starting batter's trips against what his spot usually gets: lifted for a pinch hitter, or not. same = he and the starter share a side. */
const usualPA = (M, h, slot) => M.pa[h ? 1 : 0][slot - 1].reduce((s, x, n) => s + x * (n + 1), 0);
function addTrips(st, b, same, pa, M, h, slot) { const r = pa - usualPA(M, h, slot), t = st.trips[b] ?? (st.trips[b] = [0, 0, 0, 0, 0, 0]), k = same ? 2 : 0; t[4] = t[4] * 0.9659 + r; t[5] = t[5] * 0.9659 + 1; t[k]++; t[k + 1] += r; }
/** How many trips more or fewer than his spot to expect tonight (M.lift: fitted on 2025). */
function lift(st, b, same, M) { const t = st.trips[b], L = M.lift; if (!L) return 0; const n = t ? t[0] + t[2] : 0, k = same ? 2 : 0; return L[0] + L[1] * (t ? t[4] / t[5] : 0) + L[2] * (t ? t[k + 1] / (t[k] + 10) : 0) + L[3] * (same ? 1 : 0) + L[4] * 20 / (n + 20); }
/** His usual batters faced: season so far, last season at half, pulled toward 22, leaning a little on his last few. */
function usualBF(st, p) { const b = st.bf[p]; if (!b) return 21; const n = b[0] + 0.5 * b[2], m = (b[1] + 0.5 * b[3] + 4 * 21.5) / (n + 4); return b[4] == null ? m : 0.75 * m + 0.25 * b[4]; }

// What moves a branch. Each is 0 on an average night, so the league's rate is the starting point.
const FEAT = ['one', 'bat', 'sp', 'pen', 'isPen', 'batL', 'same', 'sameL', 'home', 'park', 'tto2', 'tto3', 'slot', 'temp', 'wind', 'newBat', 'newArm', 'speed', ...CH.flatMap((c) => ['bat_' + c, 'arm_' + c]), 'velo', 'veloUp', 'farm', 'farmBat'];
const VX = FEAT.length - 4;
/** Which contact measures a branch uses. Blasts alone help homers, but add nothing once barrels and bat speed are in (1/01), so they are counted, not priced. */
const QUAL = { k: [7, 8, 9], bb: [8, 9, 10], hr: [0, 3, 4, 6], hit: [1, 4], xb: [0, 2, 3], d3: [] };
/** c = { b, p (the starter) or pt (a pen), pen, s, t (0-1: a pen's share of lefties), h, v, tto (0, 1, 2), slot, temp, wind } */
function feats(st, j, c, M) {
  const m = M.node[NODE[j]], w = m.w ?? M.w, lg = lgRate(st, j), L = logit(lg), B = st.bat[c.b], A = c.pen ? st.pen[c.pt] : st.pit[c.p], a = dev(A, j, c.pen ? m.k[2] : m.k[1], w, lg, L), x = new Float64Array(FEAT.length);
  x[0] = 1; x[1] = dev(B, j, m.k[0], w, lg, L); x[c.pen ? 3 : 2] = a; x[4] = c.pen ? 1 : 0; x[5] = c.s; const same = c.s ? c.t : 1 - c.t; x[6] = same; x[7] = same * c.s; x[8] = c.h; x[9] = parkDev(st, c.v, c.s, j); x[10] = c.tto === 1 ? 1 : 0; x[11] = c.tto >= 2 ? 1 : 0; x[12] = (c.slot - 5) / 4;
  const seen = (y) => y ? y[0][0] + y[1][0] : 0; x[15] = 100 / (seen(B) + 100); x[16] = c.pen ? 0 : 100 / (seen(A) + 100); if (j > 3) x[17] = ((st.spd[c.b] ?? 27.3) - 27.3) / 1.5;      // how little we've seen of each; sprint speed in ft/s
  if (j >= 3) { x[13] = (c.temp - 72) / 10; x[14] = c.wind / 10; }
  for (const i of QUAL[NODE[j]] || []) { { const b = lgRate(st, J + i), bl = logit(b), q = m.q[i]; x[18 + 2 * i] = dev(B, J + i, q[0], w, b, bl); x[19 + 2 * i] = dev(A, J + i, q[1], w, b, bl); } }
  x[VX + 3] = farmBat(st, c.b, j);
  if (!c.pen && j < 2) { const [v, u] = velo(st, c.p); x[VX] = v; x[VX + 1] = u; x[VX + 2] = farm(st, c.p, j); }
  return { x, L };
}
/** Every branch's log-odds for one matchup. */
function odds(st, c, M) { return NODE.map((n, j) => { const { x, L } = feats(st, j, c, M), b = M.node[n].b; let z = 0; for (let i = 1; i < b.length; i++) z += b[i] * x[i]; return L + drift(st, j, M) + b[0] + (M.damp?.[j] ?? 1) * z; }); }      // damp: how much of a branch's spread held up on games it wasn't fitted on
/** Branch log-odds -> the eight outcomes, on a night `t` above or below normal (a good night lifts every branch by its own `swing`). */
function spread(z, M, t = 0, v = 1) {      // v = how much nights vary in all, so the average stays put
  const q = z.map((x, j) => { const s = M.swing?.[j] ?? 0, p = expit(x); return expit(x + s * t - 0.5 * v * s * s * (1 - 2 * p)); });
  const [k, bb, hp, hr, hit, xb, d3] = q, c1 = 1 - k, c2 = c1 * (1 - bb), c3 = c2 * (1 - hp), c4 = c3 * (1 - hr), h = c4 * hit;
  return [c4 * (1 - hit), k, c1 * bb, c2 * hp, c3 * hr, h * (1 - xb), h * xb * (1 - d3), h * xb * d3];
}
const trip = (st, c, M) => spread(odds(st, c, M), M);
// A night's form: good nights bring both more hits and more trips (the line-up turns over). Five points of a bell curve.
const NIGHT = [[-2.857, 0.011257], [-1.3556, 0.222076], [0, 0.533333], [1.3556, 0.222076], [2.857, 0.011257]];
const tilt = (pa, a) => { let base = pa; for (let it = 0; it < 12; it++) { const R = NIGHT.map(([t]) => { const r = base.map((x, n) => x * Math.exp(a * t * (n - 3))), s = r.reduce((u, v) => u + v, 0); return r.map((x) => x / s); }), m = pa.map((_, n) => R.reduce((s, r, i) => s + NIGHT[i][1] * r[n], 0)); if (it === 11) return R; base = base.map((x, n) => m[n] ? x * pa[n] / m[n] : x); } };
/** The same spread of trips, leaned until its average moves by d. */
const shift = (pa, d) => { if (!d) return pa; const mean = (r) => r.reduce((s, x, n) => s + x * n, 0), m0 = mean(pa) + d; let a = 0, r = pa; for (let it = 0; it < 6; it++) { r = pa.map((x, n) => x * Math.exp(a * (n - 3))); const z = r.reduce((s, x) => s + x, 0); r = r.map((x) => x / z); const m = mean(r), v = r.reduce((s, x, n) => s + x * (n - m) ** 2, 0); a += (m0 - m) / v; } return r; };
const ncdf = (z) => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; };
const VAL = { h: [0, 0, 0, 0, 1, 1, 1, 1], s1: [0, 0, 0, 0, 0, 1, 0, 0], d2: [0, 0, 0, 0, 0, 0, 1, 0], d3: [0, 0, 0, 0, 0, 0, 0, 1], hr: [0, 0, 0, 0, 1, 0, 0, 0], tb: [0, 0, 0, 0, 4, 1, 2, 3], k: [0, 1, 0, 0, 0, 0, 0, 0], bb: [0, 0, 1, 0, 0, 0, 0, 0] };
/** A starting batter's night. g = { b, sp, opp, s, sS (side he bats against the pen: a switch hitter's is mixed), tSp, h, v, slot, temp, wind, bf } -> { stat: [P(0), P(1), ...] }, if he starts. */
function night(st, g, M) {
  const pa0 = M.pa[g.h ? 1 : 0][g.slot - 1], pa = shift(pa0, lift(st, g.b, g.s === g.tSp, M)), mu = g.bf ?? usualBF(st, g.sp), l = st.penL[g.opp], tl = l ? (l[1] + 60) / (l[0] + 220) : 0.27, base = { b: g.b, h: g.h, v: g.v, slot: g.slot, temp: g.temp ?? 72, wind: g.wind ?? 0 };
  const sp = [0, 1, 2].map((tto) => odds(st, { ...base, p: g.sp, t: g.tSp, s: g.s, tto }, M)), pen = odds(st, { ...base, pen: 1, pt: g.opp, t: tl, s: g.sPen ?? g.s, tto: 0 }, M), N = M.night ? NIGHT : [[0, 1]], W = M.night ? tilt(pa, M.night) : [pa];
  const see = pa.map((_, n) => 1 - ncdf((9 * n + g.slot - 0.5 - mu) / M.bfSd)), out = {};      // the chance the starter is still in for each trip
  for (const s of Object.keys(VAL)) out[s] = new Float64Array(4 * pa.length + 1);
  N.forEach(([t0, w0], zi) => {
  const a = sp.map((z) => spread(z, M, t0)), q = spread(pen, M, t0), T = pa.map((_, n) => a[Math.min(2, n)].map((x, e) => see[n] * x + (1 - see[n]) * q[e]));
  for (const [s, val] of Object.entries(VAL)) { let F = [1]; const D = out[s]; T.forEach((t, n) => { const G = new Array(F.length + (s === 'tb' ? 4 : 1)).fill(0); F.forEach((x, i) => { if (x) t.forEach((y, e) => { G[i + val[e]] += x * y; }); }); F = G; F.forEach((x, i) => { D[i] += w0 * W[zi][n] * x; }); }); }
  });
  return out;
}
const atLeast = (D, n) => { let x = 1; for (let i = 0; i < n; i++) x -= D[i]; return Math.max(0, x); };
export { CH, QUAL, NODE, FEAT, ASK, BRL, newState, roll, add, addPitches, addVelo, velo, addFarm, farm, addFarmBat, farmBat, newDay, addStart, addTrips, lift, usualPA, usualBF, lgRate, feats, odds, trip, night, drift, atLeast, parkDev, spread, NIGHT, ncdf, logit, expit };
