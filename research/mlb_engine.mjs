// Fit and replay the MLB batter engine (scripts/mlb-engine.js) on every trip since 2024, each priced off the days before it.
//   python3 research/mlb_engine_export.py; node research/mlb_engine.mjs fit      shrinks picked on May - Sep 2024 and 2026 to Aug 6 with weights from 2025, the rest of 2026 only checked; the model ships weights from all three seasons (b) and keeps 2025's alone (b25), which is what a replay of 2026 runs on (B25=1)
//   node research/mlb_engine.mjs rows     prices every starting batter of 2025-26 -> .cache/mlb_engine/rows.json
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import * as E from '../scripts/mlb-engine.js';
const H = path.dirname(fileURLToPath(import.meta.url)), C = H + '/.cache/mlb_engine/', J = E.NODE.length, NF = E.FEAT.length;
const I = JSON.parse(fs.readFileSync(C + 'in.json')), P = I.pa, S = I.st, N = P.d.length, FIX = (t) => t === 'OAK' ? 'ATH' : t;
const WD = { 'Out To CF': 1, 'Out To LF': 0.8, 'Out To RF': 0.8, 'In From CF': -1, 'In From LF': -0.8, 'In From RF': -0.8 };
const wx = (g) => { const [, , t, w, d, c] = I.gm[g], shut = /Roof Closed|Dome/.test(c || ''); return shut ? [72, 0] : [t ?? 72, (w ?? 0) * (WD[d] ?? 0)]; };
const WX = Object.fromEntries(Object.keys(I.gm).map((g) => [g, wx(g)]));
const SLOT = new Map(S.g.map((g, i) => [g * 1e6 + S.b[i] % 1e6, S.sl[i]]));
const paRow = (i) => ({ b: P.b[i], p: P.p[i], pt: FIX(P.pt[i]), sp: P.sp[i], s: P.s[i], t: P.t[i], e: P.e[i], c: [P.q[i], P.cx[i], P.cz[i], P.cp[i], P.ch[i], P.cb[i], P.cf[i]], v: I.gm[P.g[i]][1] });
const PXD = new Map(); I.px.d.forEach((d, i) => { const x = PXD.get(d); if (x) x[1] = i + 1; else PXD.set(d, [i, i + 1]); });
const MIN = fs.readdirSync(C + '../mlb_minors/days').filter((f) => /^\d.*json$/.test(f)).sort().map((f) => [f.slice(0, 10), JSON.parse(fs.readFileSync(C + '../mlb_minors/days/' + f))]);      // every AAA day, days without a big-league game too (mlb_minors_days.mjs)
const SPD = JSON.parse(fs.readFileSync(C + 'sprint.json')), TH = new Map(), HAND = new Map(), BYD = new Map(); S.g.forEach((g, i) => { const d = S.d[i]; if (!BYD.has(d)) BYD.set(d, []); BYD.get(d).push(i); });
for (let i = 0; i < N; i++) { TH.set(P.p[i], P.t[i]); const k = P.b[i]; if (!HAND.has(k)) HAND.set(k, [new Set(), new Set()]); HAND.get(k)[P.t[i]].add(P.s[i]); }      // the side he bats from against each hand (a fixed trait, known beforehand)
const side = (b, t) => { const h = HAND.get(b); if (!h) return 0; const s = h[t].size ? h[t] : h[1 - t]; return s.has(1) && !s.has(0) ? 1 : s.has(0) && !s.has(1) ? 0 : 1 - t; };
const SEED = JSON.parse(fs.readFileSync(C + 'seed.json')), FADE = +(process.env.FADE ?? 0.6), REC = +(process.env.REC ?? 0.99);      // REC: how much of this season's record is kept a day (older trips count less)
/** 2021-23 as 'last season', each year back counting FADE as much. */
function seed(st) { for (const y of ['2023', '2022', '2021']) { const f = FADE ** (2023 - y); for (const m of ['bat', 'pit']) for (const [id, v] of Object.entries(SEED[y][m])) { const x = (st[m][id] ??= [new Float64Array(2 * (J + E.CH.length)), new Float64Array(2 * (J + E.CH.length))])[1]; for (let i = 0; i < 16; i++) x[i] += f * v[i]; } if (y === '2023') for (const v of Object.values(SEED[y].bat)) for (let i = 0; i < 16; i++) st.lg[1][i] += v[i]; } }
/** Walks the seasons a day at a time: onDay(date, first, last, state) sees only earlier days. */
function walk(onDay, M) {
  const st = E.newState(); seed(st); let mi = 0; const minors = (to) => { for (; mi < MIN.length && MIN[mi][0] <= to; mi++) { for (const [b, ...x] of MIN[mi][1].farmB) E.addFarmBat(st, b, x); for (const [p, l, , , n, k, bb] of MIN[mi][1].farmP) if (l === 11) E.addFarm(st, p, n, k, bb); } }; let i = 0, yr = P.d[0].slice(0, 4);
  while (i < N) {
    const d = P.d[i]; let e = i; while (e < N && P.d[e] === d) e++; if (d.slice(0, 4) !== yr) { minors(yr + '-12-31'); E.roll(st, FADE); yr = d.slice(0, 4); }
    if (d.slice(0, 4) !== st.y) { st.y = d.slice(0, 4); st.spd = { ...SPD[st.y - 2], ...SPD[st.y - 1] }; }      // past seasons only: this season's figure would hold games not played yet
    minors(new Date(Date.parse(d) - 864e5).toISOString().slice(0, 10)); onDay(d, i, e, st); E.newDay(st, M ?? { rec: REC }); if (M) for (const k of BYD.get(d) || []) { const t = TH.get(S.sp[k]) ?? 0; E.addTrips(st, S.b[k], side(S.b[k], t) === t, S.pa[k], M, S.h[k], S.sl[k]); } const bf = new Map(), seen = new Map(); for (let x = i; x < e; x++) { const a = paRow(x); if (M && d > '2025-04-14') { const k = P.g[x] + '|' + a.b + '|' + a.p, n = seen.get(k) || 0; seen.set(k, n + 1); [a.temp, a.wind] = WX[P.g[x]]; a.h = P.top[x] ? 0 : 1; a.tto = a.sp ? n : 0; a.slot = SLOT.get(P.g[x] * 1e6 + a.b % 1e6) ?? 9; E.add(st, a, M); } else E.add(st, a); if (a.sp) { const k = P.g[x] + '|' + a.p; bf.set(k, (bf.get(k) || 0) + 1); } } for (const [k, n] of bf) E.addStart(st, k.split('|')[1], n);
    const q = PXD.get(d); if (q) for (let x = q[0]; x < q[1]; x++) { const r = {}; for (const k of ['b', 'p', 'pt', 'sp', 'n', 'sw', 'm', 'c', 'z', 'o', 'ch']) r[k] = I.px[k][x]; r.pt = FIX(r.pt); E.addPitches(st, r); }
    if (q) { const f = new Map(); for (let x = q[0]; x < q[1]; x++) { const p = I.px.p[x], y = f.get(p) ?? [0, 0]; y[0] += I.px.fn[x]; y[1] += I.px.fs[x]; f.set(p, y); } for (const [p, [n, s]] of f) E.addVelo(st, p, n, s); }
    i = e;
  }
  return st;
}
const model = () => { const M = JSON.parse(fs.readFileSync(H + '/mlb_engine_model.json')); if (process.env.B25) { for (const n of Object.values(M.node)) n.b = n.b25; M.damp = M.damp25; } return M; };
if (process.env.QUAL) Object.assign(E.QUAL, JSON.parse(process.env.QUAL));
const K0 = { k: [60, 120, 400], bb: [120, 200, 600], hbp: [250, 500, 1500], hr: [220, 600, 1500], hit: [450, 1500, 3000], xb: [300, 1000, 2000], d3: [200, 800, 2000] };
const LIFT = [-0.0078, 0.3477, 0.4069, 0.0547, -0.1251];
const Q0 = [[15, 50], [150, 400], [60, 300], [80, 400], [40, 300], [40, 300], [30, 600], [80, 150], [300, 600], [200, 400], [300, 600]];
// damp: homers were spread too wide over whole games in 2025 (slope .97) and 2026 (.90): .93 is both together, and a replay of 2026 (B25) gets 2025's alone
const blank = () => ({ rec: REC, damp: [1, 1, 1, 0.93, 1, 1, 1], damp25: [1, 1, 1, 0.97, 1, 1, 1], w: 0.5, bfSd: 4.3, form: 0.4, own: 0.92, sharp: 0.24, env: [[-0.0261, 0.0176, 0.0295, 0.055, 0.0176, 0.016, 0.0587], [-0.329, 0.1151, 0.2321, 0.8839, 0.2442, 0.3443, 0.5281], [0.0302, -0.0081, -0.037, -0.0507, -0.0277, -0.0362, -0.0045]], run: 0.985, rbi: 0.985, night: 0.55, fade: 0.96, calK: 300, lift: LIFT, swing: [-0.1, 0.28, 0, 0.05, 0.3, 0, 0], node: Object.fromEntries(E.NODE.map((n) => [n, { k: K0[n], q: Q0, b: new Array(NF).fill(0) }])) });
// Counts behind every rate, kept raw, so shrinks can be tried without walking the seasons again
function gather(from) {
  const R = []; const seen = new Map(); let g0 = null;
  walk((d, a, z, st) => {
    if (d < from) return; const lg = Array.from({ length: J + E.CH.length }, (_, j) => E.lgRate(st, j));
    for (let i = a; i < z; i++) {
      if (P.g[i] !== g0) { g0 = P.g[i]; seen.clear(); } const r = paRow(i), k = r.b + '|' + r.p, tto = seen.get(k) || 0; seen.set(k, tto + 1);
      const B = st.bat[r.b], A = r.sp ? st.pit[r.p] : st.pen[r.pt], [T, W] = WX[P.g[i]], cp = (x) => x ? [Float32Array.from(x[0]), Float32Array.from(x[1])] : null;
      R.push({ fb: Float32Array.from({ length: J }, (_, j) => E.farmBat(st, r.b, j)), ve: r.sp ? [...E.velo(st, r.p), E.farm(st, r.p, 0), E.farm(st, r.p, 1)] : [0, 0, 0, 0], g: P.g[i], b: r.b, nb: 100 / ((B ? B[0][0] + B[1][0] : 0) + 100), na: r.sp ? 100 / ((A ? A[0][0] + A[1][0] : 0) + 100) : 0, v: ((st.spd[r.b] ?? 27.3) - 27.3) / 1.5, d, e: r.e, sp: r.sp, B: cp(B), A: cp(A), lg, park: Float32Array.from({ length: J }, (_, j) => E.parkDev(st, r.v, r.s, j)), s: r.s, t: r.t, h: P.top[i] ? 0 : 1, tto, sl: SLOT.get(P.g[i] * 1e6 + r.b % 1e6) ?? 9, T, W });
    }
  }); return R;
}
const clip = (p) => Math.min(1 - 1e-5, Math.max(1e-5, p)), dv = (x, j, k, w, lg, L) => { if (!x) return 0; const n = x[0][2 * j] + w * x[1][2 * j], s = x[0][2 * j + 1] + w * x[1][2 * j + 1]; return E.logit(clip((s + k * lg) / (n + k))) - L; };
const USE = E.NODE.map((n, j) => E.FEAT.map((f) => !(j < 3 && /temp|wind/.test(f)) && !(j < 4 && f === 'speed') && !(j > 1 && /^velo/.test(f)) && !(j > 1 && f === 'farm') && !(j > 5 && /tto|sameL/.test(f)) && (!/^(bat|arm)_/.test(f) || !!E.QUAL[n]?.includes(E.CH.indexOf(f.slice(4))))));
/** The branch's table: one row a trip that reached it. */
function table(R, j, k, w, qk) {
  const Q = R.filter((r) => E.ASK[r.e][j] >= 0), n = Q.length, X = new Float64Array(n * NF), y = new Uint8Array(n), o = new Float64Array(n);
  Q.forEach((r, i) => {
    const lg = r.lg[j], L = E.logit(lg), q = i * NF, same = r.s ? r.t : 1 - r.t; y[i] = E.ASK[r.e][j]; o[i] = L; X[q] = 1; X[q + 1] = dv(r.B, j, k[0], w, lg, L); X[q + (r.sp ? 2 : 3)] = dv(r.A, j, r.sp ? k[1] : k[2], w, lg, L); X[q + 4] = r.sp ? 0 : 1; X[q + 5] = r.s; X[q + 6] = same; X[q + 7] = same * r.s; X[q + 8] = r.h; X[q + 9] = r.park[j]; if (r.sp) { X[q + 10] = r.tto === 1 ? 1 : 0; X[q + 11] = r.tto >= 2 ? 1 : 0; } X[q + 12] = (r.sl - 5) / 4;
    X[q + 15] = r.nb; X[q + 16] = r.na; if (j > 3) X[q + 17] = r.v;
    if (j >= 3) { X[q + 13] = (r.T - 72) / 10; X[q + 14] = r.W / 10; }
    if (j < 5) { X[q + NF - 4] = r.ve[0]; X[q + NF - 3] = r.ve[1]; if (j < 2) X[q + NF - 2] = r.ve[2 + j]; } X[q + NF - 1] = r.fb[j];
    { for (const c of E.QUAL[E.NODE[j]] || []) { const b = r.lg[J + c], bl = E.logit(b); X[q + 18 + 2 * c] = dv(r.B, J + c, qk[c][0], w, b, bl); X[q + 19 + 2 * c] = dv(r.A, J + c, qk[c][1], w, b, bl); } }
  }); return { X, y, o, n, Q };
}
function newton({ X, y, o, n }, use, ridge = 2) {
  const id = use.map((u, i) => u ? i : -1).filter((i) => i >= 0), m = id.length, b = new Float64Array(NF); let A;
  for (let it = 0; it < 6; it++) {
    A = Array.from({ length: m }, (_, r) => { const a = new Float64Array(m + 1); a[r] = ridge; a[m] = -ridge * b[id[r]]; return a; });
    for (let i = 0; i < n; i++) { const q = i * NF; let z = o[i]; for (const f of id) z += b[f] * X[q + f]; const p = E.expit(z), v = p * (1 - p), e = y[i] - p; for (let r = 0; r < m; r++) { const x = X[q + id[r]]; if (!x) continue; const a = A[r]; a[m] += x * e; for (let c = r; c < m; c++) a[c] += v * x * X[q + id[c]]; } }
    for (let r = 0; r < m; r++) for (let c = 0; c < r; c++) A[r][c] = A[c][r]; const H0 = A.map((r) => Float64Array.from(r));
    for (let r = 0; r < m; r++) { const d = A[r][r]; for (let c = r; c <= m; c++) A[r][c] /= d; for (let k = 0; k < m; k++) if (k !== r) { const f = A[k][r]; if (f) for (let c = r; c <= m; c++) A[k][c] -= f * A[r][c]; } } let s = 0; for (let r = 0; r < m; r++) { b[id[r]] += A[r][m]; s += Math.abs(A[r][m]); } A = H0; if (s < 1e-5) break;
  }
  return { b: Array.from(b), z: id.map((f, r) => [E.FEAT[f], b[f], b[f] * Math.sqrt(A[r][r])]) };
}
const loss = ({ X, y, o, n }, b) => { let s = 0; for (let i = 0; i < n; i++) { let z = o[i]; const q = i * NF; for (let f = 0; f < NF; f++) z += b[f] * X[q + f]; s += y[i] ? Math.log1p(Math.exp(-z)) : Math.log1p(Math.exp(z)); } return s / n; };
if (process.argv[2] === 'fit') {
  const t0 = Date.now(), R = gather('2024-05-01'), A = R.filter((r) => r.d > '2025' && r.d < '2026'), V = R.filter((r) => r.d < '2025' || (r.d > '2026' && r.d < '2026-08-07')), M = blank(); console.log(A.length, 'to fit,', V.length, 'to pick on', Math.round((Date.now() - t0) / 1e3) + 's');
  const only = process.argv[3]?.split(',');
  E.NODE.forEach((nm, j) => {
    if (only && !only.includes(nm)) return; let k = [...K0[nm]], brl = Q0; let w = M.w; const run = (k, w1 = w, b1 = brl) => { const f = newton(table(A, j, k, w1, b1), USE[j]); return [loss(table(V, j, k, w1, b1), f.b), f]; }; let best = run(k); const base = loss(table(V, j, k, M.w, brl), new Array(NF).fill(0));
    for (const q of [0, 1, 2]) for (const m of [0.5, 2]) for (let s = 0; s < 5; s++) { const t = [...k]; t[q] = Math.round(t[q] * m); const r = run(t); if (r[0] < best[0] - 1e-7) { best = r; k = t; } else break; }
    for (const w1 of [0.2, 0.35, 0.7, 1]) { const r = run(k, w1); if (r[0] < best[0] - 1e-7) { best = r; w = w1; } }
    for (const c of E.QUAL[nm] || []) for (const q of [0, 1]) for (const m of [0.5, 2]) for (let s = 0; s < 2; s++) { const t = brl.map((x) => [...x]); t[c][q] = Math.round(t[c][q] * m); const r = run(k, w, t); if (r[0] < best[0] - 1e-7) { best = r; brl = t; } else break; }
    const all = newton(table(R, j, k, w, brl), USE[j]).b, T6 = table(R.filter((r) => r.d > '2026-08-06'), j, k, w, brl); console.log(nm, 'check after Aug 6 2026', loss(T6, best[1].b).toFixed(6)); M.node[nm] = { k, w, q: brl, b: all.map((x) => +x.toFixed(5)), b25: best[1].b.map((x) => +x.toFixed(5)) }; const cut = USE[j].map((_, f) => f === 0); console.log(`${nm.padEnd(4)} w ${w} q ${JSON.stringify(brl)} shrink ${k.join('/')}  log loss ${best[0].toFixed(5)}  league only ${loss(table(V, j, k, M.w, brl), newton(table(A, j, k, M.w, brl), cut).b).toFixed(5)}  | ` + best[1].z.map(([f, b, z]) => `${f} ${b.toFixed(3)} (${z.toFixed(1)})`).join('  '), Math.round((Date.now() - t0) / 1e3) + 's');
  });
  const pa = [0, 1].map((h) => Array.from({ length: 9 }, (_, s) => { const c = new Array(7).fill(0); let n = 0; S.g.forEach((_, i) => { if (S.d[i] < '2026' && +!!S.h[i] === h && S.sl[i] === s + 1 && S.pa[i] > 0) { c[Math.min(7, S.pa[i]) - 1]++; n++; } }); return c.map((x) => +(x / n).toFixed(4)); })); M.pa = pa;
  fs.writeFileSync(only ? C + `part-${only[0]}.json` : H + '/mlb_engine_model.json', JSON.stringify(M)); 
} else if (process.argv[2] === 'join') {
  const M = blank(); for (const n of E.NODE) { const x = JSON.parse(fs.readFileSync(C + `part-${n}.json`)); M.node[n] = x.node[n]; M.pa = x.pa; } fs.writeFileSync(H + '/mlb_engine_model.json', JSON.stringify(M));
} else if (process.argv[2] === 'parts') {
  const REGS = new Set(S.g.map((g, i) => g + '|' + S.b[i]));      // is each part of a branch's price as strong as it should be on games it wasn't fitted on? 1 = yes, under 1 = leaned on too hard
  const M = model(), R = gather('2025-04-15'), V = R.filter((r) => r.d > '2026' && r.d < '2026-08-07' && (!process.env.REG || REGS.has(r.g + '|' + r.b))), GR = { batter: /^(bat$|bat_|newBat|speed)/, arm: /^(sp|pen|isPen|arm_|newArm|tto)/, park: /^park/, air: /^(temp|wind)/, rest: /^(batL|same|sameL|home|slot)/ };
  for (const nm of process.argv[3] ? process.argv[3].split(',') : E.NODE) { const j = E.NODE.indexOf(nm), m = M.node[nm], t = table(V, j, m.k, m.w, m.q), G = Object.entries(GR), X = new Float64Array(t.n * NF); let sz = 0, s2 = 0; for (let i = 0; i < t.n; i++) { const q = i * NF; X[q] = 1; for (let f = 1; f < NF; f++) { const c = G.findIndex(([, re]) => re.test(E.FEAT[f])); if (c >= 0) X[q + 1 + c] += (m.b[f] || 0) * t.X[q + f]; } } const f = newton({ X, y: t.y, o: t.o, n: t.n }, Array.from({ length: NF }, (_, i) => i <= G.length), 1e-6), all = new Float64Array(t.n * NF); for (let i = 0; i < t.n; i++) { all[i * NF] = 1; for (let c = 1; c <= G.length; c++) all[i * NF + 1] += X[i * NF + c]; } const a = newton({ X: all, y: t.y, o: t.o, n: t.n }, Array.from({ length: NF }, (_, i) => i < 2), 1e-6); console.log(nm.padEnd(4), 'all', a.b[1].toFixed(2), '+-' + Math.abs(a.b[1] / a.z[1][2] || 0).toFixed(2), ' | ', G.map(([n], c) => { const z = f.z[c + 1]; return `${n} ${z[1].toFixed(2)}+-${Math.abs(z[1] / z[2]).toFixed(2)}`; }).join('  ')); }
} else if (process.argv[2] === 'dump') {      // dump <branch>: every trip that reached a branch, its inputs as the model reads them, for studies in Python -> .cache/mlb_engine/dump-<branch>.{bin,json}
  const nm = process.argv[3], j = E.NODE.indexOf(nm), M = model(), m = M.node[nm], TT = JSON.parse(fs.readFileSync(C + 'tt.json')), t = table(gather(process.argv[4] ?? '2025-04-15'), j, m.k, m.w, m.q), W = NF + 11, F = new Float32Array(t.n * W), sl = new Set(S.g.map((g, i) => g + '|' + S.b[i]));
  for (let i = 0; i < t.n; i++) { const r = t.Q[i], x = TT[r.g + '|' + r.h]; for (let f = 0; f < NF; f++) F[i * W + f] = t.X[i * NF + f]; F.set([t.o[i], t.y[i], r.d.slice(0, 4), +r.d.slice(5, 7) + r.d.slice(8) / 100, x ? x[1] : NaN, r.sp, sl.has(r.g + '|' + r.b) ? 1 : 0, r.g % 1e6, r.b % 1e6, r.B ? r.B[0][2 * j] : 0, r.B ? r.B[1][2 * j] : 0], i * W + NF); }
  fs.writeFileSync(C + `dump-${nm}.bin`, Buffer.from(F.buffer)); fs.writeFileSync(C + `dump-${nm}.json`, JSON.stringify({ n: t.n, cols: [...E.FEAT, 'o', 'y', 'yr', 'md', 'x', 'start', 'reg', 'g', 'b', 'now', 'past'], b: m.b, env: M.env.map((e) => e[j]) })); console.log(t.n);
} else if (process.argv[2] === 'judge') {      // judge <model.json> [b25|b]: each branch's log loss (level taken out) and slope on seasons and stretches
  const M = JSON.parse(fs.readFileSync(process.argv[3])), R = gather('2024-05-01'), W = { '2024': ['2024', '2025'], '2025 late': ['2025-08', '2026'], '2026 to 8/6': ['2026', '2026-08-07'], '2026 after': ['2026-08-07', '2027'] };
  for (const [j, nm] of E.NODE.entries()) { const m = M.node[nm], b = m[process.argv[4] ?? 'b25'] ?? m.b; console.log(nm.padEnd(4), Object.entries(W).map(([l, [a, z]]) => { const t = table(R.filter((r) => r.d >= a && r.d < z), j, m.k, m.w, m.q), X = new Float64Array(t.n * NF); for (let i = 0; i < t.n; i++) { let v = 0; for (let f = 0; f < NF; f++) v += b[f] * t.X[i * NF + f]; X[i * NF] = 1; X[i * NF + 1] = v; } const T = { X, y: t.y, o: t.o, n: t.n }, f = newton(T, Array.from({ length: NF }, (_, i) => i < 2), 1e-6).b; return `${l} ${loss(T, [f[0], 1, ...new Array(NF - 2).fill(0)]).toFixed(6)} (${f[1].toFixed(2)})`; }).join(' | ')); }
} else if (process.argv[2] === 'rec') {      // rec <branch>: weights on 2025, then log loss and slope early (to July) and late in each season, for one REC
  const nm = process.argv[3], j = E.NODE.indexOf(nm), M = model(), m = M.node[nm], R = gather('2024-05-01'), run = (r, b) => { const t = table(r, j, m.k, m.w, m.q), X = new Float64Array(t.n * NF); for (let i = 0; i < t.n; i++) { let z = 0; for (let f = 0; f < NF; f++) z += b[f] * t.X[i * NF + f]; X[i * NF] = 1; X[i * NF + 1] = z; } const f = newton({ X, y: t.y, o: t.o, n: t.n }, Array.from({ length: NF }, (_, i) => i < 2), 1e-6).b; return [loss({ X, y: t.y, o: t.o, n: t.n }, [f[0], 1, ...new Array(NF - 2).fill(0)]).toFixed(6), f[1].toFixed(3)]; };
  const w25 = newton(table(R.filter((r) => r.d > '2025' && r.d < '2026'), j, m.k, m.w, m.q), USE[j]).b, w5 = newton(table(R.filter((r) => r.d > '2025' && r.d < '2025-08'), j, m.k, m.w, m.q), USE[j]).b; const P5 = [[R.filter((r) => r.d < '2025'), w25], [R.filter((r) => r.d >= '2025-08' && r.d < '2026'), w5], [R.filter((r) => r.d > '2026'), w25]].map(([r, b]) => [r.length, ...run(r, b).map(Number)]), late = ['2024', '2026'].map((y) => run(R.filter((r) => r.d >= y + '-08' && r.d < y + '-12'), w25)[1]); console.log(nm, REC, 'pick', ((P5[0][0] * P5[0][1] + P5[1][0] * P5[1][1]) / (P5[0][0] + P5[1][0])).toFixed(6), 'check 2026', P5[2][1].toFixed(6), 'late slopes', P5[1][2], late.join(' '));
} else if (process.argv[2] === 'env') {      // how each branch really moves when the market sees more or fewer runs than we do (games before Aug 7 2026)
  const M = model(), TT = JSON.parse(fs.readFileSync(C + 'tt.json')), R = gather('2025-04-15').filter((r) => r.d < '2026-08-07' && TT[r.g + '|' + r.h]);
  for (const nm of process.argv[3].split(',')) { const j = E.NODE.indexOf(nm), m = M.node[nm], t = table(R, j, m.k, m.w, m.q), X = new Float64Array(t.n * NF), o = new Float64Array(t.n); for (let i = 0; i < t.n; i++) { let z = t.o[i]; for (let f = 0; f < NF; f++) z += (m.b[f] || 0) * t.X[i * NF + f]; o[i] = z; const x = TT[t.Q[i].g + '|' + t.Q[i].h][1]; X[i * NF] = 1; X[i * NF + 1] = x; X[i * NF + 2] = t.Q[i].h - 0.5; } const f = newton({ X, y: t.y, o, n: t.n }, Array.from({ length: NF }, (_, i) => i < 3), 1e-6); console.log(JSON.stringify([nm, +f.b[0].toFixed(4), +f.b[1].toFixed(4), +f.b[2].toFixed(4), 'z ' + f.z[1][2].toFixed(1), 'home z ' + f.z[2][2].toFixed(1)])); }
} else if (process.argv[2] === 'sim') {      // sim <games each> <part> <parts> [modelOverrideJson] [name]: play every game out, one part of the games per process
  const [, , , N0, part, parts, ov, name = 'sim'] = process.argv, { compile, play } = await import('../scripts/mlb-sim.js'), M = model(); if (ov) Object.assign(M, JSON.parse(ov)); const TT = M.tt ? JSON.parse(fs.readFileSync(C + 'tt.json')) : null, R = compile(JSON.parse(fs.readFileSync(H + '/mlb_runs.json')), JSON.parse(fs.readFileSync(H + '/mlb_hook.json'))), LEA = new Map(JSON.parse(fs.readFileSync(C + 'starts.json')).map((r) => [r[1] + '|' + r[2], [r[11], r[12], r[13], r[15] ?? 0, r[16] ?? 0]])), out = [], LAST = new Map(), NEXT = new Map(), guess = (tm, t, d) => { const a = LAST.get(tm + '|' + t), b = LAST.get(tm); return a && Date.parse(d) - Date.parse(a.d) <= 7 * 864e5 ? a.x : b?.x ?? null; }, t0 = Date.now(), from = M.from ?? '2025-04-01', to = M.to ?? '2027'; let bad = 0;
  walk((d, a, z, st) => {
    if (process.env.GUESS) { for (const [k, v] of NEXT) LAST.set(k, v); NEXT.clear(); const Q = new Map(); for (const i of BYD.get(d) || []) { const k = S.g[i] + '|' + S.h[i]; if (!Q.has(k)) Q.set(k, []); Q.get(k).push(i); } for (const x of Q.values()) if (x.length === 9) { const v = { d, x: x.sort((p, q) => S.sl[p] - S.sl[q]) }; NEXT.set(S.tm[x[0]] + '|' + (TH.get(S.sp[x[0]]) ?? 0), v); NEXT.set(S.tm[x[0]], v); } }
    if (d < from || d >= to) return; const G = new Map(); for (const i of BYD.get(d) || []) { const g = S.g[i]; if (g % +parts !== +part) continue; if (!G.has(g)) G.set(g, [[], []]); G.get(g)[S.h[i] ? 1 : 0].push(i); }
    for (const [g, sd] of G) {
      if (sd.some((x) => x.length !== 9)) { bad++; continue; } const [T, W] = WX[g];
      const sides = sd.map((x) => { x.sort((p, q) => S.sl[p] - S.sl[q]); const i0 = x[0], t = TH.get(S.sp[i0]) ?? 0, LQ = process.env.GUESS ? guess(S.tm[i0], t, d) : null, opp = FIX(S.op[i0]), l = st.penL[opp], tl = l ? l[1] / l[0] : 0.27; return { sp: S.sp[i0], leash: LEA.get(g + '|' + S.sp[i0]), tSp: t, opp, bats: (LQ ?? x).map((i) => ({ b: S.b[i], s: side(S.b[i], t), sPen: side(S.b[i], 0) * (1 - tl) + side(S.b[i], 1) * tl })) }; });
      if (TT) sides.forEach((x, h) => { if (TT[g + '|' + h]) x.x = TT[g + '|' + h][1]; }); const r = play(st, { pk: g, v: I.gm[g][1], temp: T, wind: W, sides }, M, R, +N0); out.push({ d, g, ids: sides.map((x) => x.bats.map((q) => q.b)), sp: sides.map((x) => x.sp), ...r });
    }
  }, M);
  fs.writeFileSync(C + `${name}-${part}.json`, JSON.stringify(out)); console.log('part', part, out.length, 'games, skipped', bad, Math.round((Date.now() - t0) / 1e3) + 's');
} else {
  const M = model(); if (process.argv[3]) Object.assign(M, JSON.parse(process.argv[3])); const OUT = process.argv[4] || 'rows.json', th = TH, by = BYD, out = [], t0 = Date.now();
  const L = { h: 4, s1: 3, d2: 2, d3: 1, hr: 2, tb: 8, k: 3, bb: 2 };
  walk((d, a, z, st) => {
    if (d < '2025-04-01') return;
    for (const i of by.get(d) || []) { const t = th.get(S.sp[i]) ?? 0, [T, W] = WX[S.g[i]], l = st.penL[FIX(S.op[i])], tl = l ? l[1] / l[0] : 0.27; const D = E.night(st, { b: S.b[i], sp: S.sp[i], opp: FIX(S.op[i]), s: side(S.b[i], t), sPen: side(S.b[i], 0) * (1 - tl) + side(S.b[i], 1) * tl, tSp: t, h: S.h[i] ? 1 : 0, v: I.gm[S.g[i]][1], slot: S.sl[i], temp: T, wind: W }, M); out.push([d, S.g[i], S.b[i], S.sl[i], ...Object.entries(L).flatMap(([s, n]) => Array.from({ length: n }, (_, x) => +E.atLeast(D[s], x + 1).toFixed(5)))]); }
  }, M);
  fs.writeFileSync(C + OUT, JSON.stringify({ cols: ['date', 'game_pk', 'pid', 'slot', ...Object.entries(L).flatMap(([s, n]) => Array.from({ length: n }, (_, x) => `${s}${x + 1}`))], rows: out })); console.log(out.length, 'batter nights', Math.round((Date.now() - t0) / 1e3) + 's');
}
