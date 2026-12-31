// Rows for research/nhl_score.py: scripts/nhl-score.js run over the saved games (research/nhl_score_fetch.mjs).
//   node research/nhl_score_rows.mjs --shots     every shot of the first season for the shot-quality fit
//   node research/nhl_score_rows.mjs --closes    every game's close, every book's vig out: home win, over, and the two expected goals they mean
//   node research/nhl_score_rows.mjs [--state]   one row a side; --state also writes the ratings as of today (research/nhl_score_start.json, where the build starts;
//                                                delete nhl/score-state.json in CI's next commit to restart from it)
import fs from 'node:fs'; import path from 'node:path';
import { K, COLS, eachShot, digest, scoreState, invert, MODEL } from '../scripts/nhl-score.js';
const C = path.join(import.meta.dirname, '.cache', 'nhl_score'), A = process.argv.slice(2); for (const x of A) if (/^\w+=/.test(x)) { const [k, v] = x.split('='); K[k] = +v; }
const seasons = fs.readdirSync(C).filter((x) => /^\d{8}$/.test(x)).sort(), games = (s) => fs.readdirSync(path.join(C, s)).filter((f) => /^\d{10}\.json$/.test(f)).map((f) => JSON.parse(fs.readFileSync(path.join(C, s, f))));
if (A.includes('--shots')) {
  const s = seasons.find((x) => games(x).length > 1000), out = []; for (const g of games(s)) eachShot(g, (r, X) => { if (X) out.push([r[2] === 'g' ? 1 : 0, ...X.map((v) => +v.toFixed(4))].join(',')); });
  fs.writeFileSync(path.join(C, 'shots.csv'), out.join('\n')); console.log(s, out.length, 'shots'); process.exit();
}
if (A.includes('--closes')) {
  const imp = (o) => o > 0 ? 100 / (o + 100) : -o / (-o + 100), med = (v) => { v.sort((x, y) => x - y); const h = v.length >> 1; return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2; }, M = MODEL || { tie: [1.2, 1, 1], ot: 0.1 }, out = ['date,home,away,p,line,over,n,mh,ma'];
  const two = (x, y) => { if (x == null || y == null) return null; const a = imp(x), b = imp(y), h = a + b; return h > 1 && h < 1.13 ? a / h : null; };
  for (const s of seasons) for (const f of fs.readdirSync(path.join(C, s)).filter((f) => f.startsWith('odds-'))) for (const g of JSON.parse(fs.readFileSync(path.join(C, s, f)))) {
    const closed = g.bk.some((b) => b.cl) ? g.bk.filter((b) => b.cl) : g.bk, P = [], T = {}; for (const b of closed) { const p = two(b.h, b.a), o = b.t >= 4 && b.t <= 9 ? two(b.o, b.u) : null; if (p) P.push(p); if (o && o > 0.3 && o < 0.7) (T[b.t] ||= []).push(o); }
    const L = Object.entries(T).sort((x, y) => y[1].length - x[1].length); if (!P.length || !L.length) continue; const p = med(P), m = invert(p, L.map(([l, v]) => [+l, med([...v]), v.length]), M);
    if (m) out.push([f.slice(5, 15), g.home, g.away, p.toFixed(4), L[0][0], med(L[0][1]).toFixed(4), P.length, m.h.toFixed(3), m.a.toFixed(3)].join(','));
  }
  fs.writeFileSync(path.join(C, 'closes.csv'), out.join('\n')); console.log(out.length - 1, 'closes'); process.exit();
}
const xg = JSON.parse(fs.readFileSync(path.join(C, 'xg.json'))), dg = path.join(C, 'digest.json'); let D;
if (fs.existsSync(dg) && !A.includes('--fresh')) D = JSON.parse(fs.readFileSync(dg)); else { D = []; for (const s of seasons) for (const g of games(s)) D.push({ ...digest(g, xg), neutral: g.neutral }); fs.writeFileSync(dg, JSON.stringify(D)); }
const R = [], st = scoreState().replay(D, (g, fh, fa, lv, k) => { for (const [me, op, f, hm, act, hit] of [[g.h, g.a, fh, 1, k.ha, k.sa], [g.a, g.h, fa, 0, k.aa, k.sh]]) R.push([g.gid, g.date, g.season, g.type, hm, me.t, op.t, me.rg, me.en, hm ? g.hs : g.as, g.end, lv.toFixed(4), ...COLS.map((c) => +f[c].toFixed(5)), act.toFixed(5), hit].join(',')); });
fs.writeFileSync(A.find((x) => x.endsWith('.csv')) || path.join(C, 'rows.csv'), ['gid,date,season,type,hm,t,o,rg,en,fin,end,lv', ...COLS, 'gkact,gkhit'].join(',') + '\n' + R.join('\n')); if (!A.includes('--quiet')) console.log(D.length, 'games', R.length, 'rows, level', st.lv().toFixed(2));
if (A.includes('--state')) {
  const S = st.S, last = D.reduce((a, g) => (g.date > a ? g.date : a), ''); S.done = D.filter((g) => g.season === S.season).map((g) => g.gid);
  // a man who hasn't dressed in the last two seasons is dropped; numbers to 4 places
  const on = new Set(D.filter((g) => g.date > `${+last.slice(0, 4) - 2}${last.slice(4)}`).flatMap((g) => [g.h, g.a].flatMap((x) => [...Object.keys(x.s), String(x.go)]))); for (const k of ['P', 'G']) for (const id in S[k]) if (!on.has(id)) delete S[k][id];
  fs.writeFileSync(path.join(import.meta.dirname, 'nhl_score_start.json'), JSON.stringify(S, (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? +v.toFixed(4) : v))); console.log(`start written: through ${last}, ${S.done.length} games of ${S.season}, ${Object.keys(S.T).length} clubs`);
}
