// NFL futures simulator, proved on past seasons (12/30). games.csv = github.com/nflverse/nfldata/raw/master/data/games.csv
//   node research/nfl_futures.mjs seeds games.csv            every seed, pairing and host, 2002-2025: 24 of 24 seasons, no coin tosses
//   node research/nfl_futures.mjs rest games.csv             the last week by what it means: seed set -8.2 pts (t -13), out -1.0 (t -3)
//   node research/nfl_futures.mjs back games.csv 2006 2025 out.json    20 seasons from two weeks out
// RESULT: calibrated (said 5% / happened 6%, 36 / 39, 62 / 54, 82 / 91, 95 / 93; conference and title 5 / 5, 16 / 11, 33 / 37). The rest term and the
// drift were fit on these same seasons, and neither moves log loss past noise here. No past futures prices exist to test against: it is not known
// to beat the market. Live copy beside the market: nfl_futures_live.mjs, saved to ~/ron-engine/study/nfl-futures.
import fs from 'node:fs';
import { Tally, standings, bracket, TEAMS, IX } from '../scripts/nfl-season.js';
export function games(f) {
  const [h, ...L] = fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => l.replace(/"[^"]*"/g, (x) => x.replace(/,/g, ' ')).split(',')), c = Object.fromEntries(h.map((x, i) => [x.trim(), i])), num = (x) => x === '' || x === 'NA' || x == null ? null : +x;
  return L.map((r) => ({ s: +r[c.season], t: r[c.game_type], w: +r[c.week], d: r[c.gameday], h: IX[r[c.home_team]], a: IX[r[c.away_team]], hn: r[c.home_team], an: r[c.away_team], hs: num(r[c.home_score]), as: num(r[c.away_score]), sp: num(r[c.spread_line]), tot: num(r[c.total_line]), hm: num(r[c.home_moneyline]), am: num(r[c.away_moneyline]), neu: r[c.location] === 'Neutral' }));
}
if (process.argv[2] === 'seeds') {
  const G = games(process.argv[3]); let ok = 0, tot = 0, coin = 0;
  for (let s = 2002; s <= 2025; s++) {
    const T = new Tally(); for (const g of G) if (g.s === s && g.t === 'REG' && g.hs != null) T.add(g.h, g.a, g.hs, g.as);
    const st = standings(T, s >= 2020 ? 7 : 6, () => { coin++; return 0; }), P = G.filter((g) => g.s === s && g.t !== 'REG'), key = (h, a) => `${TEAMS[a]}@${TEAMS[h]}`;
    // the bracket with every game's real winner: each pairing and host it asks for has to be a game that was played
    const real = new Map(P.map((g) => [g.t === 'SB' ? 'SB' : key(g.h, g.a), g.hs > g.as ? g.h : g.a])), bad = []; let n = 0;
    try { bracket(st.seeds, (h, a, r) => { const k = r === 4 ? 'SB' : key(h, a); n++; if (!real.has(k)) { bad.push(`${k} (round ${r})`); return h; } return real.get(k); }); } catch (e) { bad.push(e.message); }
    tot++; if (!bad.length && n === P.length) ok++; else console.log(s, 'WRONG', bad.join(', '), '| seeds', st.seeds.map((x) => x.map((i) => TEAMS[i]).join(' ')).join(' / '));
  }
  console.log(`${ok} of ${tot} seasons: every seed, pairing and host right; ${coin} coin tosses used`);
}
const LASTW = (s) => s >= 2021 ? 18 : 17, NP = (s) => s >= 2020 ? 7 : 6;
if (process.argv[2] === 'rest') {
  // the last week's closing line against the ratings, by what the week means to each side
  const { ratings, stakes, rng, HFA } = await import('../scripts/nfl-season.js'); const G = games(process.argv[3]), X = [];
  for (let s = 2006; s <= 2025; s++) { const l = LASTW(s), A = G.filter((g) => g.s === s && g.t === 'REG' && g.sp != null), R = ratings(A.filter((g) => g.w < l), l), T = new Tally(); for (const g of A) if (g.w < l && g.hs != null) T.add(g.h, g.a, g.hs, g.as);
    const F = A.filter((g) => g.w === l), st = stakes(T, F, NP(s), rng(s), 200); for (const g of F) X.push([s, g.sp - (R[g.h] - R[g.a] + (g.neu ? 0 : HFA)), (st[g.h] === 1) - (st[g.a] === 1), (st[g.h] === 2) - (st[g.a] === 2), g.hs - g.as - g.sp]); }
  for (const [nm, Q] of [['2006-15', X.filter((x) => x[0] < 2016)], ['2016-25', X.filter((x) => x[0] >= 2016)], ['all', X]]) {
    let a = 0, b = 0, c = 0, d = 0, e = 0; for (const [, y, u, v] of Q) { a += u * u; b += u * v; c += v * v; d += u * y; e += v * y; } const D = a * c - b * b, k1 = (d * c - e * b) / D, k2 = (a * e - b * d) / D, res = Q.map(([, y, u, v]) => y - k1 * u - k2 * v), sd = (z) => Math.sqrt(z.reduce((p, q) => p + q * q, 0) / z.length);
    console.log(nm, Q.length, `seed set ${k1.toFixed(2)} pts (t ${(k1 / (sd(res) * Math.sqrt(c / D))).toFixed(1)}), out ${k2.toFixed(2)} (t ${(k2 / (sd(res) * Math.sqrt(a / D))).toFixed(1)}) | miss ${sd(Q.map((x) => x[1])).toFixed(2)} -> ${sd(res).toFixed(2)}`); }
}
if (process.argv[2] === 'back') {
  // every season from two weeks out, that week's lines known: chances against what happened.  back games.csv [first] [last]
  const { ratings, simulate, SIM } = await import('../scripts/nfl-season.js'); const G = games(process.argv[3]), [, , , , f = 2006, t = 2025] = process.argv.map((x) => +x || x), V = { plain: { ...SIM, REST: [0, 0, 0], LAST_SD: 0 }, rest: SIM, nodrift: { ...SIM, DRIFT: 0 } }, out = [];
  for (let s = +f; s <= +t; s++) { const l = LASTW(s), A = G.filter((g) => g.s === s && g.t === 'REG'), T = new Tally(), F = new Tally(); for (const g of A) if (g.hs != null) { F.add(g.h, g.a, g.hs, g.as); if (g.w < l - 1) T.add(g.h, g.a, g.hs, g.as); }
    const R = ratings(A.filter((g) => g.w <= l - 1 && g.sp != null), l - 1), left = A.filter((g) => g.w >= l - 1).map((g) => ({ h: g.h, a: g.a, w: g.w, neu: g.neu, sp: g.w === l - 1 ? g.sp : null })), st = standings(F, NP(s)), PO = G.filter((g) => g.s === s && g.t !== 'REG'), wn = (g) => g.hs > g.as ? g.h : g.a;
    const y = { seed1: st.seeds.map((x) => x[0]), div: st.div.map((d) => d[0]), po: st.seeds.flat(), conf: PO.filter((g) => g.t === 'CON').map(wn), title: PO.filter((g) => g.t === 'SB').map(wn) };
    for (const [v, P] of Object.entries(V)) { const O = simulate({ T, left, R, last: l, nP: NP(s), n: 6000, seed: s, P }); for (const k in y) for (let c = 0; c < 32; c++) out.push([s, v, k, c, O[k][c], y[k].includes(c) ? 1 : 0]);
      for (let c = 0; c < 32; c++) { let m = 0; O.wins[c].forEach((p, w) => { m += p * w; }); out.push([s, v, 'wins', c, m, Math.floor(st.W[c] + 1e-6)]); } } }
  fs.writeFileSync(process.argv[6] || '/dev/stdout', JSON.stringify(out));
}
