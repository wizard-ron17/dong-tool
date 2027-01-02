// A baseball game played out trip by trip: who bats is the line-up, what each trip becomes is the engine's (mlb-engine.js), and how the
// runners move is how they really moved in that spot (research/mlb_runs.json). Runs, RBIs and H+R+RBI need this: they depend on who's on base.
import { odds, spread, usualPA, lift } from './mlb-engine.js';
export const STATS = { pa: 8, h: 6, tb: 13, hr: 4, s1: 5, k: 6, bb: 5, r: 6, rbi: 9, hrr: 15, d2: 5, d3: 4 }, ARMS = { outs: 28, k: 17, h: 16, bb: 10, er: 13, bf: 40 };
const TB = [0, 0, 0, 0, 4, 1, 2, 3], HIT = [0, 0, 0, 0, 1, 1, 1, 1];
/** How many pitches a starter usually goes: his last starts, newest counting most. t = [weight, pitches, starts this season, pitches an average arm needs for the same trips]; a new season halves all but the third.
 *  -> [usual pitches, starts this season, his pitches a trip against average] */
export const leash = (t) => t ? [(t[1] + 1.5 * 82) / (t[0] + 1.5), t[2], (t[1] + 400) / (t[3] + 400)] : [82, 0, 1], addLeash = (t, pitches, est) => t ? [0.8 * t[0] + 1, 0.8 * t[1] + pitches, t[2] + 1, 0.8 * t[3] + est] : [1, pitches, 1, est];
/** The chance he's pulled before the next batter (research/mlb_hook.py, same inputs in the same order). L = [usual pitches, starts this season, pitches a trip against average, how often he gets through six less .37, strikeouts less walks a batter less .135], lead = his side's. */
export function pull(b, pc, L, n, fresh, runs, ir, on, lead, inn, outs) {
  const a = (pc - L[0]) / 10; let z = b[0] + b[1] * a + b[2] * Math.max(0, a + 1.5) + b[3] * Math.max(0, a) + b[4] * Math.max(0, (pc - 95) / 10) + b[9] * Math.min(runs, 7) + b[10] * Math.min(ir, 5) + b[16] * (L[0] - 82) / 10;
  if (fresh) z += b[5] + b[6] * a; else { z += b[11] * on; if (on > 1) z += b[12]; } if (n >= 18) z += b[7]; if (n === 18) z += b[8]; if (lead >= 5 || lead <= -5) z += b[13]; if (lead < 0) z += b[14]; if (inn >= 7) z += b[15]; if (L[1] < 3) z += b[17]; if (L[0] < 60) z += b[18]; if (inn === 5 && !fresh) { z += b[19]; if (lead > 0) z += b[20]; } if (fresh && inn > 5 && inn < 9) z += b[15 + inn]; z += b[24] * outs; if (fresh) { if (inn === 5) z += b[26]; } else if (inn === 4) z += b[25]; else if (inn < 4) z += b[27]; else if (inn === 6) z += b[28]; z += b[29] * L[3] + b[31] * 10 * L[4]; if (inn > 5) z += b[30] * L[3] + b[32] * 10 * L[4]; return 1 / (1 + Math.exp(-z));
}
/** mlb_runs.json -> flat tables. A situation = (bases * 3 + outs) * 8 + what the trip became. */
export function compile(J, hook) {
  const at = new Int32Array(193), cum = [], mv = [];
  for (let i = 0; i < 192; i++) { at[i] = cum.length; const L = J.move[`${i >> 3 === 0 ? 0 : Math.floor((i >> 3) / 3)}${(i >> 3) % 3}${i % 8}`] || []; const n = L.reduce((s, x) => s + x[6], 0); let c = 0; for (const x of L) { c += x[6] / n; cum.push(c); mv.push(x[0], x[1], x[2], x[3], x[4], x[5]); } }
  at[192] = cum.length; return { hook, at, cum: Float64Array.from(cum), mv: Int8Array.from(mv), cut: Float64Array.from({ length: 24 }, (_, i) => J.cut[`${Math.floor(i / 3)}${i % 3}`] || 0), lev: J.lev, first: J.first, tail: J.tail, stay: J.stay };
}
/** How sharply a man's chance to stay in falls, so his trips average what we expect of him. */
const pace = (tail, stay, want) => { let lo = 0, hi = 30; for (let i = 0; i < 30; i++) { const g = (lo + hi) / 2, m = tail.reduce((s, t, n) => s + t * stay[n] ** g, 0); if (m > want) lo = g; else hi = g; } return (lo + hi) / 2; };
/** The game with the market's total in it. Each side may carry `runs`, what the market expects it to score: a first pass without it says what we'd have said, and the
 *  gap moves every branch by what it has really been worth (M.env: mostly homers and strikeouts). No `runs` = our own number. */
export function playNight(st, g, M, R, N = 10000) {
  if (!g.sides.some((S) => S.runs > 0 && S.x === undefined)) return play(st, g, M, R, N);
  const r = play(st, { ...g, sides: g.sides.map(({ x, ...S }) => S) }, M, R, 2000); const x = g.sides.map((S, i) => S.runs > 0 ? Math.log(S.runs / r.runs[i].reduce((s, p, n) => s + p * n, 0)) : null); return { ...play(st, { ...g, sides: g.sides.map((S, i) => x[i] === null ? S : { ...S, x: x[i] }) }, M, R, N), x };      // x: how far the market's runs are from ours, each side
}
/** g = { pk, v, temp, wind, sides: [away bats, home bats] each { sp (the starter they face), tSp, opp (whose pen), bats: 9 x { b, s, sPen } } }.
 *  A side may carry bulk: { p, t, s: 9 x side they bat from against him, leash, q }, the long man who takes over from an opener with chance q.
 *  -> { bat: [side][spot]{stat: [P(0), P(1), ...]}, arm: [side]{...} (the starter that side faces), runs: [side][P(n)], xtra, first: [side][spot] he hits the game's first homer, nohr: nobody homers } */
export function play(st, g, M, R, N = 10000) {
  const F = 13, form = M.form ?? 0.5, own = M.own ?? 0, vary = form * form + own * own, GRID = Array.from({ length: F }, (_, i) => (i - 6) / 2), P = new Float64Array(2 * 10 * 14 * F * 8), idx = (s, b, k, f) => (((s * 10 + b) * 14 + k) * F + f) * 8, keep = new Float64Array(2 * 9 * 8);
  g.sides.forEach((S, h) => {
    const l = st.penL[S.opp], tl = l ? (l[1] + 60) / (l[0] + 220) : 0.27, base = { h, v: g.v, temp: g.temp ?? 72, wind: g.wind ?? 0 };
    const env = new Array(7).fill(0).map((_, j) => S.x === undefined || !M.env ? 0 : M.env[0][j] + M.env[1][j] * S.x + (M.env[2]?.[j] ?? 0) * (h - 0.5));
    for (let b = 0; b < 10; b++) {
      const B = S.bats[b] ?? { b: -1, s: 0.4, sPen: 0.4 }, c = { ...base, b: B.b, slot: b < 9 ? b + 1 : 9 }, pen = odds(st, { ...c, pen: 1, pt: S.opp, t: tl, s: B.sPen ?? B.s, tto: 0 }, M);      // the tenth man is whoever comes off the bench
      for (let k = 0; k < (S.bulk ? 14 : 11); k++) { const z = k > 10 ? odds(st, { ...c, p: S.bulk.p, t: S.bulk.t, s: S.bulk.s[b] ?? 0.4, tto: k - 11 }, M).map((x, j) => x + env[j]) : k === 10 ? odds(st, { ...c, p: S.sp, t: S.tSp, s: B.s, tto: 0 }, M).map((x, j) => x + env[j] + (M.first ?? 1) * (h ? 1 : -1) * R.first[j]) : k > 2 ? pen.map((x, j) => x + env[j] + (M.lev ?? 1) * R.lev[k - 3][j]) : odds(st, { ...c, p: S.sp, t: S.tSp, s: B.s, tto: k }, M).map((x, j) => x + env[j]); GRID.forEach((t, f) => { const q = spread(z, M, t, vary), o = idx(h, b, k, f); let s = 0; for (let e = 0; e < 8; e++) { s += q[e]; P[o + e] = s; } P[o + 7] = 1; }); }
      if (b < 9) { const want = usualPA(M, h, b + 1) + lift(st, B.b, B.s === S.tSp, M), y = R.stay[h][b], ga = pace(R.tail[h][b], y, want); let was = 1; for (let n = 0; n < 8; n++) { const now = (y[Math.min(6, n)] || 0.5) ** ga; keep[(h * 9 + b) * 8 + n] = Math.min(1, now / was); was = Math.min(was, now); } }
    }
  });
  let a = (g.pk * 2654435761) >>> 0 || 1; const rnd = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }, bell = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(6.283185307 * rnd());
  const names = Object.keys(STATS), C = names.map((n) => new Float64Array(18 * STATS[n])), NS = names.length, XW = 11, an = Object.keys(ARMS), A = an.map((n) => new Float64Array(2 * ARMS[n])), runs = [new Float64Array(25), new Float64Array(25)], AN = an.length, X = new Int16Array(18 * XW), Y = new Int16Array(2 * an.length), LS = g.sides.map((S) => S.leash ?? [82, 0, 1, 0, 0]), gone = [0, 0], A2 = an.map((n) => new Float64Array(2 * ARMS[n])), Y2 = new Int16Array(2 * an.length), came = [0, 0], BK = g.sides.map((S) => S.bulk ?? null), at2 = [0, 0], sc2 = [0, 0], pc2 = [0, 0], sharp2 = [1, 1], sharp = [1, 1], pc = [0, 0], HB = R.hook.b, PC = R.hook.pc, ER = R.hook.er, pos = [0, 0], sc = [0, 0], fm = new Uint8Array(20), alive = new Uint8Array(18), IN = [new Float64Array(9), new Float64Array(9)]; const F1 = new Float64Array(20); let xtra = 0, trips = 0, f1 = 19;      // F1: who hit the game's first homer (18 = a substitute, 19 = nobody did)
  const { at, cum, mv, cut } = R, lead = [2, 1, 0], on = new Int8Array(3), nx = new Int8Array(3);
  for (let n = 0; n < N; n++) {
    f1 = 19; X.fill(0); Y.fill(0); Y2.fill(0); alive.fill(1); pos[0] = pos[1] = sc[0] = sc[1] = gone[0] = gone[1] = pc[0] = pc[1] = 0;
    for (const s of [0, 1]) { const T = bell(); for (let b = 0; b < 10; b++) { const x = (form * T + own * bell()) * 2 + 6, f = Math.floor(x) + (rnd() < x - Math.floor(x) ? 1 : 0); fm[s * 10 + b] = f < 0 ? 0 : f > 12 ? 12 : f; } sharp[s] = Math.exp((M.sharp ?? 0) * bell() - 0.28 * (M.sharp ?? 0) ** 2); }      // sharp: a starter's strikeout stuff comes and goes; a good or bad night: part the whole line-up's, part his own
    let inn = 1;
    for (; inn < 25; inn++) {
      for (let s = 0; s < 2; s++) {
        if (s && inn >= 9 && sc[1] > sc[0]) break; let outs = 0, over = false, fresh = true; const r0 = sc[s]; on.fill(0); if (inn > 9) { const w = (pos[s] + 8) % 9; on[1] = alive[s * 9 + w] ? w + 1 : 10; }
        while (!over) {
          const bs = ((on[0] ? 1 : 0) | (on[1] ? 2 : 0) | (on[2] ? 4 : 0)) * 3 + outs; if (cut[bs] && rnd() < cut[bs]) { if (!gone[s]) Y[s * AN] += 3 - outs; else if (gone[s] === 2) Y2[s * AN] += 3 - outs; break; }
          if (!gone[s] && pos[s] >= 3 && rnd() < pull(HB, pc[s], LS[s], pos[s], fresh, sc[s], sc[s] - r0, (on[0] ? 1 : 0) + (on[1] ? 1 : 0) + (on[2] ? 1 : 0), sc[1 - s] - sc[s], inn, outs)) { gone[s] = 1; if (BK[s] && inn < 5 && rnd() < BK[s].q) { gone[s] = 2; came[s]++; at2[s] = pos[s]; sc2[s] = sc[s]; pc2[s] = 0; sharp2[s] = Math.exp((M.sharp ?? 0) * bell() - 0.28 * (M.sharp ?? 0) ** 2); } }
          else if (gone[s] === 2 && pos[s] - at2[s] >= 3 && rnd() < pull(HB, pc2[s], BK[s].leash, pos[s] - at2[s], fresh, sc[s] - sc2[s], sc[s] - Math.max(r0, sc2[s]), (on[0] ? 1 : 0) + (on[1] ? 1 : 0) + (on[2] ? 1 : 0), sc[1 - s] - sc[s], inn, outs)) gone[s] = 1; fresh = false;
          const w = pos[s] % 9, t = (pos[s] / 9) | 0, i = s * 9 + w; if (alive[i] && t && rnd() > keep[i * 8 + Math.min(7, t)]) alive[i] = 0;
          const ld = sc[s] - sc[1 - s], lv = inn > 9 ? (ld ? 0 : 6) : inn < 7 ? 0 : ld <= -5 ? 1 : ld < 0 ? 2 : ld === 0 ? 3 : ld <= 3 ? 4 : 5, live = alive[i], sp = !gone[s], b2 = gone[s] === 2, sh = sp ? sharp[s] : b2 ? sharp2[s] : 1, o = idx(s, live ? w : 9, b2 ? 11 + Math.min(2, ((pos[s] - at2[s]) / 9) | 0) : sp ? inn === 1 && !t ? 10 : Math.min(2, t) : 3 + lv, fm[s * 10 + (live ? w : 9)]); let u = rnd(), e = 0; if (sh !== 1) { const a0 = P[o], k0 = P[o + 1] - a0, k1 = k0 * sh / (1 - k0 + k0 * sh); if (u < k1) e = 1; else { u = (u - k1) / (1 - k1) * (1 - k0); if (u >= a0) { u += k0; e = 2; while (P[o + e] < u) e++; } } } else while (P[o + e] < u) e++; trips++; if (e === 4 && f1 === 19) f1 = live ? i : 18;
          const q = bs * 8 + e, v = rnd(); let m = at[q]; while (m < at[q + 1] - 1 && cum[m] < v) m++; m *= 6; over = mv[m + 5] === 1; let rb = mv[m + 4], need = s && inn >= 9 && e !== 4 ? sc[0] - sc[1] + 1 : 99, got = 0, ot = 0; nx.fill(0);
          for (let k = 0; k < 4; k++) { const b = k < 3 ? lead[k] : 3, tag = b < 3 ? on[b] : (live ? w + 1 : 10) + (sp ? 16 : b2 ? 32 : 0), who = tag & 15, to = mv[m + b]; if (b < 3 && !tag) continue; if (to === 4) { if (got < need) { got++; if (tag > 15 && rnd() < ER) (tag > 31 ? Y2 : Y)[s * AN + 4]++; if (who < 10 && (M.run === undefined || rnd() < M.run)) X[(s * 9 + who - 1) * XW + 6]++; } } else if (to === 0) ot++; else if (to < 4) nx[to - 1] = tag; }
          sc[s] += got; if (inn < 10) IN[s][inn - 1] += got; rb = Math.min(rb, got); if (rb && M.rbi !== undefined && rnd() > M.rbi) rb--;
          if (live) { const x = i * XW; X[x]++; X[x + 1] += HIT[e]; X[x + 2] += TB[e]; if (e === 4) X[x + 3]++; else if (e === 1) X[x + 4]++; else if (e === 2) X[x + 5]++; else if (e === 5) X[x + 8]++; else if (e === 6) X[x + 9]++; else if (e === 7) X[x + 10]++; X[x + 7] += rb; }
          if (sp) { const y = s * AN; pc[s] += PC[e] * LS[s][2]; Y[y + 5]++; Y[y] += over ? 3 - outs : ot; if (e === 1) Y[y + 1]++; else if (e === 2) Y[y + 3]++; Y[y + 2] += HIT[e]; }
          else if (b2) { const y = s * AN; pc2[s] += PC[e] * BK[s].leash[2]; Y2[y + 5]++; Y2[y] += over ? 3 - outs : ot; if (e === 1) Y2[y + 1]++; else if (e === 2) Y2[y + 3]++; Y2[y + 2] += HIT[e]; }
          pos[s]++; if (over) break; outs += ot; if (outs > 2) break; on[0] = nx[0]; on[1] = nx[1]; on[2] = nx[2]; if (s && inn >= 9 && sc[1] > sc[0]) break;
        }
      }
      if (inn >= 9 && sc[0] !== sc[1]) break;
    }
    F1[f1]++; if (inn > 9) xtra++;
    for (const s of [0, 1]) runs[s][Math.min(24, sc[s])]++;
    for (let i = 0; i < 18; i++) { const x = i * XW, V = [X[x], X[x + 1], X[x + 2], X[x + 3], X[x + 8], X[x + 4], X[x + 5], X[x + 6], X[x + 7], X[x + 1] + X[x + 6] + X[x + 7], X[x + 9], X[x + 10]]; for (let j = 0; j < NS; j++) { const L = STATS[names[j]]; C[j][i * L + Math.min(L - 1, V[j])]++; } }
    for (const s of [0, 1]) for (let j = 0; j < AN; j++) { A[j][s * ARMS[an[j]] + Math.min(ARMS[an[j]] - 1, Y[s * AN + j])]++; if (Y2[s * AN + 5]) A2[j][s * ARMS[an[j]] + Math.min(ARMS[an[j]] - 1, Y2[s * AN + j])]++; }
  }
  const arm2 = [0, 1].map((s) => came[s] ? { ...Object.fromEntries(an.map((n, j) => [n, Array.from(A2[j].subarray(s * ARMS[n], (s + 1) * ARMS[n]), (x) => +(x / came[s]).toFixed(5))])), came: came[s] / N } : null);      // the long man's night, given that he pitches
  const cutOut = (T, L, i) => Array.from(T.subarray(i * L, i * L + L), (x) => +(x / N).toFixed(5));
  return { bat: [0, 1].map((s) => Array.from({ length: 9 }, (_, b) => Object.fromEntries(names.map((n, j) => [n, cutOut(C[j], STATS[n], s * 9 + b)])))), arm: [0, 1].map((s) => Object.fromEntries(an.map((n, j) => [n, cutOut(A[j], ARMS[n], s)]))), arm2, first: [0, 1].map((s) => Array.from(F1.subarray(s * 9, s * 9 + 9), (x) => +(x / N).toFixed(5))), nohr: F1[19] / N, runs: runs.map((r) => Array.from(r, (x) => +(x / N).toFixed(5))), inn: IN.map((r) => Array.from(r, (x) => +(x / N).toFixed(4))), xtra: xtra / N, trips: trips / N };
}
