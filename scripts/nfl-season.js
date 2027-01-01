// The NFL season, played out (12/30): standings with the league's own tiebreakers, playoff seeds, the bracket, and a simulator over the games left.
// Used by research/nfl_futures.mjs (the backtest) and the live futures sim, so both run the same rules.
// Tiebreakers: nfl.com/standings/tie-breaking-procedures (read 12/30/2026). Proved on every season 2002-2025 (nfl_futures.mjs seeds).
// Format: 7 clubs a conference since 2020 (1 bye, 2v7 3v6 4v5), 6 before (1 and 2 rest, 3v6 4v5); the top seed left meets the lowest left; the title game is neutral.
export const DIVS = {
  'AFC East': ['BUF', 'MIA', 'NE', 'NYJ'], 'AFC North': ['BAL', 'CIN', 'CLE', 'PIT'], 'AFC South': ['HOU', 'IND', 'JAX', 'TEN'], 'AFC West': ['DEN', 'KC', 'LAC', 'LV'],
  'NFC East': ['DAL', 'NYG', 'PHI', 'WAS'], 'NFC North': ['CHI', 'DET', 'GB', 'MIN'], 'NFC South': ['ATL', 'CAR', 'NO', 'TB'], 'NFC West': ['ARI', 'LA', 'SEA', 'SF'] };
export const TEAMS = Object.values(DIVS).flat(), IX = Object.fromEntries(TEAMS.map((t, i) => [t, i]));
export const DIV_OF = TEAMS.map((_, i) => i >> 2), CONF_OF = TEAMS.map((_, i) => i >> 4), DIV_NAMES = Object.keys(DIVS);
Object.assign(IX, { OAK: IX.LV, SD: IX.LAC, STL: IX.LA, LAR: IX.LA, WSH: IX.WAS, JAC: IX.JAX });
const N = 32, E = 1e-9;

/** One season's tally. add() a final; copy() to branch a sim off the games already played. */
export class Tally {
  constructor() { this.w = new Float64Array(N * N); this.n = new Float64Array(N * N); this.pd = new Float64Array(N * N); this.pf = new Float64Array(N); this.pa = new Float64Array(N); }
  copy() { const t = new Tally(); t.w.set(this.w); t.n.set(this.n); t.pd.set(this.pd); t.pf.set(this.pf); t.pa.set(this.pa); return t; }
  add(h, a, hs, as) {
    const x = hs > as ? 1 : hs < as ? 0 : 0.5;
    this.w[h * N + a] += x; this.w[a * N + h] += 1 - x; this.n[h * N + a]++; this.n[a * N + h]++; this.pd[h * N + a] += hs - as; this.pd[a * N + h] += as - hs;
    this.pf[h] += hs; this.pa[h] += as; this.pf[a] += as; this.pa[a] += hs;
  }
}
/** Seeds: { div: [club in order x4] x8, seeds: [[..], [..]], wins } ; rnd breaks what the rules leave to a coin (or to touchdowns, which aren't kept). */
export function standings(T, nPlayoff = 7, rnd = Math.random) {
  const { w, n, pd, pf, pa } = T, W = new Float64Array(N), G = new Float64Array(N);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { W[i] += w[i * N + j]; G[i] += n[i * N + j]; }
  const pct = Array.from(W, (x, i) => G[i] ? x / G[i] : 0);
  const rec = (i, ok) => { let a = 0, b = 0; for (let j = 0; j < N; j++) if (n[i * N + j] && ok(j)) { a += w[i * N + j]; b += n[i * N + j]; } return [a, b]; };
  const per = ([a, b]) => b ? a / b : 0;
  const sov = (i) => { let a = 0, b = 0; for (let j = 0; j < N; j++) { const x = w[i * N + j]; if (x) { a += x * W[j]; b += x * G[j]; } } return b ? a / b : 0; };
  const sos = (i) => { let a = 0, b = 0; for (let j = 0; j < N; j++) { const x = n[i * N + j]; if (x) { a += x * W[j]; b += x * G[j]; } } return b ? a / b : 0; };
  const rank = (i, ok) => { let r = 2; for (let j = 0; j < N; j++) if (ok(j)) { if (pf[j] > pf[i]) r++; if (pa[j] < pa[i]) r++; } return -r; };
  const net = (i, ok) => { let s = 0; for (let j = 0; j < N; j++) if (ok(j)) s += pd[i * N + j]; return s; };
  const common = (L) => { const c = new Uint8Array(N); for (let j = 0; j < N; j++) c[j] = L.every((i) => n[i * N + j] > 0) ? 1 : 0; return (j) => c[j] === 1; };
  const all = () => true, conf = (i) => (j) => CONF_OF[j] === CONF_OF[i];
  const best = (L, f) => { const v = L.map(f), m = Math.max(...v); return L.filter((_, k) => v[k] >= m - E); };
  // the one club that comes out on top of a tie. Fewer left at any step = back to the first step
  function top(L, wild) {
    if (L.length === 1) return L[0];
    if (wild) {
      const d = new Map(); for (const i of L) (d.get(DIV_OF[i]) ?? d.set(DIV_OF[i], []).get(DIV_OF[i])).push(i);
      if (d.size === 1) return top(L, false);
      if (d.size < L.length) return top([...d.values()].map((x) => top(x, false)), true);
    }
    const inL = (j) => L.includes(j), cm = common(L), steps = [];
    if (!wild || L.length === 2) steps.push((i) => per(rec(i, inL)));
    else {
      const played = (i) => L.every((j) => j === i || n[i * N + j] > 0), won = (i) => L.every((j) => j === i || w[i * N + j] > n[i * N + j] / 2), lost = (i) => L.every((j) => j === i || w[i * N + j] < n[i * N + j] / 2);
      const s = L.find((i) => played(i) && won(i)); if (s != null) return s;
      const l = L.find((i) => played(i) && lost(i)); if (l != null) return top(L.filter((i) => i !== l), true);
    }
    const cmPct = (i) => per(rec(i, cm)), cfPct = (i) => per(rec(i, conf(i)));
    if (!wild) steps.push((i) => per(rec(i, (j) => DIV_OF[j] === DIV_OF[i])), cmPct, cfPct);
    else { steps.push(cfPct); if (L.every((i) => rec(i, cm)[1] >= 4)) steps.push(cmPct); }
    steps.push(sov, sos, (i) => rank(i, conf(i)), (i) => rank(i, all), (i) => net(i, wild ? conf(i) : cm), (i) => net(i, all));
    for (const f of steps) { const k = best(L, f); if (k.length < L.length) return top(k, wild); }
    return L[Math.floor(rnd() * L.length)];
  }
  const order = (L, wild, upto = L.length) => { const out = []; let left = [...L]; while (left.length && out.length < upto) { const x = top(best(left, (i) => pct[i]), wild); out.push(x); left = left.filter((i) => i !== x); } return out; };
  const div = Array.from({ length: 8 }, (_, d) => order([0, 1, 2, 3].map((k) => d * 4 + k), false));
  const seeds = [0, 1].map((c) => { const win = [0, 1, 2, 3].map((k) => div[c * 4 + k][0]), rest = []; for (let i = c * 16; i < c * 16 + 16; i++) if (!win.includes(i)) rest.push(i); return [...order(win, true), ...order(rest, true, nPlayoff - 4)]; });
  return { div, seeds, W, G, pct };
}
/** The bracket. play(home, away, round, neutral) returns the winner; rounds 1 wild card, 2 divisional, 3 conference, 4 title. */
export function bracket(seeds, play, seen) {
  const champs = seeds.map((S) => {
    let left; const bye = S.length === 7 ? 1 : 2, rk = new Map(S.map((t, i) => [t, i])), by = (L) => L.sort((a, b) => rk.get(a) - rk.get(b));
    const first = S.slice(bye), adv = []; for (let i = 0; i < first.length / 2; i++) { const h = first[i], a = first[first.length - 1 - i]; seen?.(h, a, 1); adv.push(play(h, a, 1, false)); }
    left = by([...S.slice(0, bye), ...adv]);
    for (const r of [2, 3]) { const nx = []; for (let i = 0; i < left.length / 2; i++) { const h = left[i], a = left[left.length - 1 - i]; seen?.(h, a, r); nx.push(play(h, a, r, false)); } left = by(nx); }
    return left[0];
  });
  return { champs, title: play(champs[0], champs[1], 4, true) };
}

// ── The simulator ──
/** Team strengths (points against an average club) from closing spreads. L: [{ h, a, w, sp (home favored by), neu }]; a line's weight halves every 3 weeks. */
export const HALF = 3, RIDGE = 0.1, HFA = 1.7, HFA_POST = 2.3;
export function ratings(L, now, hfa = HFA) {
  const A = Array.from({ length: N }, (_, i) => { const r = new Float64Array(N); r[i] = RIDGE; return r; }), b = new Float64Array(N);
  for (const g of L) { const w = 0.5 ** ((now - g.w) / HALF), y = g.sp - (g.neu ? 0 : hfa); A[g.h][g.h] += w; A[g.a][g.a] += w; A[g.h][g.a] -= w; A[g.a][g.h] -= w; b[g.h] += w * y; b[g.a] -= w * y; }
  for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) { const f = A[j][i] / A[i][i]; if (f) { for (let k = i; k < N; k++) A[j][k] -= f * A[i][k]; b[j] -= f * b[i]; } }
  for (let i = N - 1; i >= 0; i--) { for (let j = i + 1; j < N; j++) b[i] -= A[i][j] * b[j]; b[i] /= A[i][i]; }
  return b;
}
export function rng(s) { return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const normal = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
/** What the last week means to each club: 0 something to play for, 1 its seed is already set, 2 out. From k random finishes of the week. */
export function stakes(T, last, nP, r, k = 10) {
  const lo = new Int8Array(N).fill(99), hi = new Int8Array(N).fill(-1);
  for (let i = 0; i < k; i++) { const t = T.copy(); for (const g of last) { const m = r() < 0.5 ? 7 : -7; t.add(g.h, g.a, 22 + m / 2, 22 - m / 2); }
    const sd = new Int8Array(N); standings(t, nP, r).seeds.forEach((s) => s.forEach((c, j) => { sd[c] = j + 1; })); for (let c = 0; c < N; c++) { lo[c] = Math.min(lo[c], sd[c]); hi[c] = Math.max(hi[c], sd[c]); } }
  return Array.from(lo, (x, c) => hi[c] === 0 ? 2 : x === hi[c] ? 1 : 0);
}
// SD: the final margin around the closing line. DRIFT: how far a club's strength moves from tonight's rating (one draw a sim, kept to the title game).
// LAST_SD: extra miss in the last week. REST (320 games, 2006-25, t -13 and -3; 7.2 then 9.4 by decade): points a club gives up in the last week with its seed set / when it's out (research/nfl_futures.mjs rest)
// K: finishes looked at to call a seed set (same in the fit). BYE: a rested club at home in the divisional round is favored by 2.26 + .72 x the gap (68 games; .85 then .63 by decade)
export const SIM = { SD: 12.4, DRIFT: 1.8, REST: [0, 8.2, 1], LAST_SD: 2.8, K: 50, BYE: [2.26, 0.72] };
/** left: [{ h, a, w, sp? (this game's own line), neu }]. Out: chances by club for seed 1, division, playoffs, conference, title, and wins as counts. */
/** post: playoff games already played or priced, 'H|A' -> { win?, sp? } (ids; sp = home favored by). A played one is its result, a priced one its own line. */
export function simulate({ T, left, R, last, nP = 7, n = 20000, seed = 1, P = SIM, keep, post }) {
  const r = rng(seed), Z = () => new Float64Array(N), O = { seed1: Z(), div: Z(), po: Z(), conf: Z(), title: Z(), wins: Array.from({ length: N }, () => new Float64Array(19)), sb: new Map() };
  const early = left.filter((g) => g.w < last), fin = left.filter((g) => g.w >= last);
  for (let q = 0; q < n; q++) {
    const t = T.copy(), s = Float64Array.from(R, (x) => x + P.DRIFT * normal(r));
    const go = (h, a, sp) => { const u = r(); if (u < 0.002) return 0; const m = sp + P.SD * normal(r); return Math.sign(m || 1) * Math.max(1, Math.round(Math.abs(m))); };
    const put = (g, sp) => { const m = go(g.h, g.a, sp), tt = Math.max(Math.abs(m) + 6, 45 + 13 * normal(r)); t.add(g.h, g.a, Math.round((tt + m) / 2), Math.round((tt + m) / 2) - m); };
    for (const g of early) put(g, g.sp ?? s[g.h] - s[g.a] + (g.neu ? 0 : HFA));
    const st = fin.length && fin.some((g) => g.sp == null) && (P.REST[1] || P.REST[2]) ? stakes(t, fin, nP, r, P.K) : null;
    for (const g of fin) put(g, g.sp ?? s[g.h] - s[g.a] + (g.neu ? 0 : HFA) + (st ? P.REST[st[g.a]] - P.REST[st[g.h]] : 0) + P.LAST_SD * normal(r));
    const S = standings(t, nP, r);
    S.div.forEach((d) => O.div[d[0]]++); S.seeds.forEach((x) => { O.seed1[x[0]]++; x.forEach((c) => O.po[c]++); }); for (let c = 0; c < N; c++) O.wins[c][Math.floor(S.W[c] + 1e-6)]++;
    const rested = new Set(S.seeds.flatMap((x) => x.slice(0, nP === 7 ? 1 : 2)));
    const b = bracket(S.seeds, (h, a, rd, neu) => { const k = post?.get(`${h}|${a}`), k2 = !k && neu ? post?.get(`${a}|${h}`) : null, kw = (k || k2)?.win, ks = k?.sp ?? (k2?.sp != null ? -k2.sp : null); if (kw != null) return kw;
      if (ks != null) { let m = 0; while (!m) m = ks + P.SD * normal(r); return m > 0 ? h : a; }
      const by = P.BYE && rd === 2 && rested.has(h), e = by ? P.BYE[0] + P.BYE[1] * (s[h] - s[a]) : s[h] - s[a]; let m = 0; while (!m) m = e + (neu ? 0 : HFA_POST) + P.SD * normal(r); return m > 0 ? h : a; });
    b.champs.forEach((c) => O.conf[c]++); O.title[b.title]++; keep?.(S, b, t, st);
  }
  for (const k of ['seed1', 'div', 'po', 'conf', 'title']) O[k] = O[k].map((x) => x / n); O.wins = O.wins.map((w) => w.map((x) => x / n)); return O;
}

// ── The season as it stands, for the site (1/01): nfl/season.json, written by scripts/build-nfl.js, shown as Ours on the Futures page ──
export const LAST_WEEK = (s) => s >= 2021 ? 18 : 17, N_PLAYOFF = (s) => s >= 2020 ? 7 : 6;
/** games: one season's, [{ s, t: REG | WC | DIV | CON | SB, w, h, a, hs, as, sp, neu }] (ids, nulls where unknown). Only results and posted spreads go in. */
export function seasonOdds(games, { s, n = 20000, seed = 2026 }) {
  const reg = games.filter((g) => g.t === 'REG'), po = games.filter((g) => g.t !== 'REG'), last = LAST_WEEK(s), T = new Tally(), post = new Map(), wc = new Set(po.filter((g) => g.t === 'WC').flatMap((g) => [g.h, g.a]));
  for (const g of reg) if (g.hs != null) T.add(g.h, g.a, g.hs, g.as);
  // a playoff line says the same about two clubs as any other once its own home edge, or a rested club's, is out
  const L = reg.filter((g) => g.sp != null), line = (g) => ({ ...g, sp: HFA + (g.t === 'DIV' && !wc.has(g.h) ? (g.sp - HFA_POST - SIM.BYE[0]) / SIM.BYE[1] : g.sp - HFA_POST) });
  for (const g of po) { if (g.sp != null) L.push(g.t === 'SB' ? { ...g, neu: 1 } : line(g)); post.set(`${g.h}|${g.a}`, { win: g.hs != null ? (g.hs > g.as ? g.h : g.a) : null, sp: g.sp }); }
  const open = [...reg, ...po].filter((g) => g.hs == null).map((g) => g.w), now = open.length ? Math.min(...open) : Math.max(...L.map((g) => g.w)), R = ratings(L, now);
  const O = simulate({ T, left: reg.filter((g) => g.hs == null), R, last, nP: N_PLAYOFF(s), n, seed, post }), q = (x) => +x.toFixed(4), t = {};
  TEAMS.forEach((ab, c) => { t[ab] = { title: q(O.title[c]), conf: q(O.conf[c]), div: q(O.div[c]), seed1: q(O.seed1[c]), playoffs: q(O.po[c]), wins: Object.fromEntries([...O.wins[c]].map((p, w) => [w, q(p)]).filter((x) => x[1] > 0)), r: +R[c].toFixed(1) }; });
  return { s, n, week: now, left: open.length, t };
}
