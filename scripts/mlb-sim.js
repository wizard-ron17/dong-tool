// A baseball game played out trip by trip: who bats is the line-up, what each trip becomes is the engine's (mlb-engine.js), and how the
// runners move is how they really moved in that spot (research/mlb_runs.json). Runs, RBIs and H+R+RBI need this: they depend on who's on base.
import { odds, spread, usualBF, usualPA, lift } from './mlb-engine.js';
export const STATS = { pa: 8, h: 6, tb: 13, hr: 4, s1: 5, k: 6, bb: 5, r: 6, rbi: 9, hrr: 15 }, ARMS = { outs: 28, k: 16, h: 15, bb: 9 };
const TB = [0, 0, 0, 0, 4, 1, 2, 3], HIT = [0, 0, 0, 0, 1, 1, 1, 1];
/** mlb_runs.json -> flat tables. A situation = (bases * 3 + outs) * 8 + what the trip became. */
export function compile(J) {
  const at = new Int32Array(193), cum = [], mv = [];
  for (let i = 0; i < 192; i++) { at[i] = cum.length; const L = J.move[`${i >> 3 === 0 ? 0 : Math.floor((i >> 3) / 3)}${(i >> 3) % 3}${i % 8}`] || []; const n = L.reduce((s, x) => s + x[6], 0); let c = 0; for (const x of L) { c += x[6] / n; cum.push(c); mv.push(x[0], x[1], x[2], x[3], x[4], x[5]); } }
  at[192] = cum.length; return { at, cum: Float64Array.from(cum), mv: Int8Array.from(mv), cut: Float64Array.from({ length: 24 }, (_, i) => J.cut[`${Math.floor(i / 3)}${i % 3}`] || 0), lev: J.lev, first: J.first, tail: J.tail, stay: J.stay };
}
/** How sharply a man's chance to stay in falls, so his trips average what we expect of him. */
const pace = (tail, stay, want) => { let lo = 0, hi = 30; for (let i = 0; i < 30; i++) { const g = (lo + hi) / 2, m = tail.reduce((s, t, n) => s + t * stay[n] ** g, 0); if (m > want) lo = g; else hi = g; } return (lo + hi) / 2; };
/** g = { pk, v, temp, wind, sides: [away bats, home bats] each { sp (the starter they face), tSp, opp (whose pen), bats: 9 x { b, s, sPen } } }.
 *  -> { bat: [side][spot]{stat: [P(0), P(1), ...]}, arm: [side]{...} (the starter that side faces), runs: [side][P(n)], xtra } */
export function play(st, g, M, R, N = 10000) {
  const F = 13, form = M.form ?? 0.5, own = M.own ?? 0, vary = form * form + own * own, GRID = Array.from({ length: F }, (_, i) => (i - 6) / 2), P = new Float64Array(2 * 10 * 11 * F * 8), idx = (s, b, k, f) => (((s * 10 + b) * 11 + k) * F + f) * 8, keep = new Float64Array(2 * 9 * 8), mu = [0, 0];
  g.sides.forEach((S, h) => {
    mu[h] = S.bf ?? usualBF(st, S.sp); const l = st.penL[S.opp], tl = l ? (l[1] + 60) / (l[0] + 220) : 0.27, base = { h, v: g.v, temp: g.temp ?? 72, wind: g.wind ?? 0 };
    for (let b = 0; b < 10; b++) {
      const B = S.bats[b] ?? { b: -1, s: 0.4, sPen: 0.4 }, c = { ...base, b: B.b, slot: b < 9 ? b + 1 : 9 }, pen = odds(st, { ...c, pen: 1, pt: S.opp, t: tl, s: B.sPen ?? B.s, tto: 0 }, M);      // the tenth man is whoever comes off the bench
      for (let k = 0; k < 11; k++) { const z = k === 10 ? odds(st, { ...c, p: S.sp, t: S.tSp, s: B.s, tto: 0 }, M).map((x, j) => x + (M.first ?? 1) * (h ? 1 : -1) * R.first[j]) : k > 2 ? pen.map((x, j) => x + (M.lev ?? 1) * R.lev[k - 3][j]) : odds(st, { ...c, p: S.sp, t: S.tSp, s: B.s, tto: k }, M); GRID.forEach((t, f) => { const q = spread(z, M, t, vary), o = idx(h, b, k, f); let s = 0; for (let e = 0; e < 8; e++) { s += q[e]; P[o + e] = s; } P[o + 7] = 1; }); }
      if (b < 9) { const want = usualPA(M, h, b + 1) + lift(st, B.b, B.s === S.tSp, M), y = R.stay[h][b], ga = pace(R.tail[h][b], y, want); let was = 1; for (let n = 0; n < 8; n++) { const now = (y[Math.min(6, n)] || 0.5) ** ga; keep[(h * 9 + b) * 8 + n] = Math.min(1, now / was); was = Math.min(was, now); } }
    }
  });
  let a = (g.pk * 2654435761) >>> 0 || 1; const rnd = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }, bell = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(6.283185307 * rnd());
  const names = Object.keys(STATS), C = names.map((n) => new Float64Array(18 * STATS[n])), an = Object.keys(ARMS), A = an.map((n) => new Float64Array(2 * ARMS[n])), runs = [new Float64Array(25), new Float64Array(25)], X = new Int16Array(18 * 9), Y = new Int16Array(8), pos = [0, 0], sc = [0, 0], lim = [0, 0], fm = new Uint8Array(20), alive = new Uint8Array(18), IN = [new Float64Array(9), new Float64Array(9)]; let xtra = 0, trips = 0;
  const { at, cum, mv, cut } = R, lead = [2, 1, 0], on = new Int8Array(3), nx = new Int8Array(3);
  for (let n = 0; n < N; n++) {
    X.fill(0); Y.fill(0); alive.fill(1); pos[0] = pos[1] = sc[0] = sc[1] = 0;
    for (const s of [0, 1]) { const T = bell(); for (let b = 0; b < 10; b++) { const x = (form * T + own * bell()) * 2 + 6, f = Math.floor(x) + (rnd() < x - Math.floor(x) ? 1 : 0); fm[s * 10 + b] = f < 0 ? 0 : f > 12 ? 12 : f; } lim[s] = Math.max(3, Math.round(mu[s] - (M.hook ?? 0) * T + M.bfSd * bell())); }      // a good or bad night: part the whole line-up's, part his own
    let inn = 1;
    for (; inn < 25; inn++) {
      for (let s = 0; s < 2; s++) {
        if (s && inn >= 9 && sc[1] > sc[0]) break; let outs = 0, over = false; on.fill(0); if (inn > 9) { const w = (pos[s] + 8) % 9; on[1] = alive[s * 9 + w] ? w + 1 : 10; }
        while (!over) {
          const bs = ((on[0] ? 1 : 0) | (on[1] ? 2 : 0) | (on[2] ? 4 : 0)) * 3 + outs; if (cut[bs] && rnd() < cut[bs]) { if (pos[s] < lim[s]) Y[s * 4] += 3 - outs; break; }
          const w = pos[s] % 9, t = (pos[s] / 9) | 0, i = s * 9 + w; if (alive[i] && t && rnd() > keep[i * 8 + Math.min(7, t)]) alive[i] = 0;
          const ld = sc[s] - sc[1 - s], lv = inn > 9 ? (ld ? 0 : 6) : inn < 7 ? 0 : ld <= -5 ? 1 : ld < 0 ? 2 : ld === 0 ? 3 : ld <= 3 ? 4 : 5, live = alive[i], sp = pos[s] < lim[s], o = idx(s, live ? w : 9, sp ? inn === 1 && !t ? 10 : Math.min(2, t) : 3 + lv, fm[s * 10 + (live ? w : 9)]), u = rnd(); let e = 0; while (P[o + e] < u) e++; trips++;
          const q = bs * 8 + e, v = rnd(); let m = at[q]; while (m < at[q + 1] - 1 && cum[m] < v) m++; m *= 6; over = mv[m + 5] === 1; let rb = mv[m + 4], need = s && inn >= 9 && e !== 4 ? sc[0] - sc[1] + 1 : 99, got = 0, ot = 0; nx.fill(0);
          for (let k = 0; k < 4; k++) { const b = k < 3 ? lead[k] : 3, who = b < 3 ? on[b] : live ? w + 1 : 10, to = mv[m + b]; if (b < 3 && !who) continue; if (to === 4) { if (got < need) { got++; if (who < 10 && (M.run === undefined || rnd() < M.run)) X[(s * 9 + who - 1) * 9 + 6]++; } } else if (to === 0) ot++; else if (to < 4) nx[to - 1] = who; }
          sc[s] += got; if (inn < 10) IN[s][inn - 1] += got; rb = Math.min(rb, got); if (rb && M.rbi !== undefined && rnd() > M.rbi) rb--;
          if (live) { const x = i * 9; X[x]++; X[x + 1] += HIT[e]; X[x + 2] += TB[e]; if (e === 4) X[x + 3]++; else if (e === 1) X[x + 4]++; else if (e === 2) X[x + 5]++; else if (e === 5) X[x + 8]++; X[x + 7] += rb; }
          if (sp) { const y = s * 4; Y[y] += over ? 3 - outs : ot; if (e === 1) Y[y + 1]++; else if (e === 2) Y[y + 3]++; Y[y + 2] += HIT[e]; }
          pos[s]++; if (over) break; outs += ot; if (outs > 2) break; on[0] = nx[0]; on[1] = nx[1]; on[2] = nx[2]; if (s && inn >= 9 && sc[1] > sc[0]) break;
        }
      }
      if (inn >= 9 && sc[0] !== sc[1]) break;
    }
    if (inn > 9) xtra++;
    for (const s of [0, 1]) runs[s][Math.min(24, sc[s])]++;
    for (let i = 0; i < 18; i++) { const x = i * 9, V = [X[x], X[x + 1], X[x + 2], X[x + 3], X[x + 8], X[x + 4], X[x + 5], X[x + 6], X[x + 7], X[x + 1] + X[x + 6] + X[x + 7]]; for (let j = 0; j < 10; j++) { const L = STATS[names[j]]; C[j][i * L + Math.min(L - 1, V[j])]++; } }
    for (const s of [0, 1]) for (let j = 0; j < 4; j++) A[j][s * ARMS[an[j]] + Math.min(ARMS[an[j]] - 1, Y[s * 4 + j])]++;
  }
  const cutOut = (T, L, i) => Array.from(T.subarray(i * L, i * L + L), (x) => +(x / N).toFixed(5));
  return { bat: [0, 1].map((s) => Array.from({ length: 9 }, (_, b) => Object.fromEntries(names.map((n, j) => [n, cutOut(C[j], STATS[n], s * 9 + b)])))), arm: [0, 1].map((s) => Object.fromEntries(an.map((n, j) => [n, cutOut(A[j], ARMS[n], s)]))), runs: runs.map((r) => Array.from(r, (x) => +(x / N).toFixed(5))), inn: IN.map((r) => Array.from(r, (x) => +(x / N).toFixed(4))), xtra: xtra / N, trips: trips / N };
}
