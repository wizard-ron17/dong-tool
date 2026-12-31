// Every game we hold, replayed in kickoff order by the build's own scripts/soccer-score.js: one row a side, as it stood before the game, for
// research/soccer_score.py. --state also writes soccer/score-state.json, where the live build carries on.   node research/soccer_score_rows.mjs [--state]
import fs from 'node:fs';
import { freshScore, applyScore, feats, trimScore, lgOf, in90, K } from '../scripts/soccer-score.js';
const C = new URL('./.cache/soccer/', import.meta.url), G = new Map(), ID = {}, cup = new Map(), rd = (u) => Object.values(JSON.parse(fs.readFileSync(u, 'utf8')).games), files = (d) => fs.readdirSync(d).filter((f) => /^games-\d{4}\.json$/.test(f)).map((f) => new URL(f, d));
for (const kv of process.argv.slice(2).filter((x) => x.includes('='))) { const [k, v] = kv.split('='); K[k] = +v; }
for (const l of ['ucl', 'uel']) for (const f of files(new URL(`${l}/`, C))) for (const g of rd(f)) cup.set(g.id, g);
for (const l of ['epl', 'laliga', 'seriea', 'bundesliga', 'ligue1', 'mls']) for (const f of files(l === 'mls' ? C : new URL(`${l}/`, C))) for (const g of rd(f)) { G.set(g.id, [l, g]); const c = cup.get(g.id); if (c) { ID[`${l}|${g.home.ab}`] = c.home.ab; ID[`${l}|${g.away.ab}`] = c.away.ab; } }
for (const [id, g] of cup) if (!G.has(id)) G.set(id, [lgOf(g.slug), g]);
const TM = JSON.parse(fs.readFileSync(new URL('../soccer/data.json', import.meta.url), 'utf8')).teams, mls = Object.fromEntries((Array.isArray(TM) ? TM : Object.values(TM)).map((t) => [t.ab, t.id]));
const S = freshScore(), out = ['gid,lg,d,hm,y,bg,rg,bx,rx,n,on,datt,pres,opres,mlH,mlD,mlA,tot,over,under'], MAIN = new Set(['epl', 'laliga', 'seriea', 'bundesliga', 'ligue1', 'mls', 'uefa.champions', 'uefa.europa']); let last = '', miss = new Set();
for (const [l, g] of [...G.values()].sort((a, b) => a[1].start < b[1].start ? -1 : a[1].start > b[1].start ? 1 : a[1].id < b[1].id ? -1 : 1)) {
  const id = (ab) => { if (/^\d+$/.test(ab)) return ab; const x = ID[`${l}|${ab}`] || (l === 'mls' && mls[ab]); if (!x) miss.add(`${l}|${ab}`); return x || `${l}:${ab}`; }, H = id(g.home.ab), A = id(g.away.ab); S.warm = g.date > '2022-07';
  const pl = g.players.map((p) => ({ ...p, side: p.team === g.home.ab ? 'h' : 'a' })), r = { id: g.id, date: g.date, home: g.home, away: g.away, goals: g.goals, players: pl, box: { h: g.box?.[g.home.ab], a: g.box?.[g.away.ab] } };
  if (MAIN.has(l)) { const xh = pl.filter((p) => p.side === 'h' && p.starter), xa = pl.filter((p) => p.side === 'a' && p.starter), s = in90(g), L = g.line || {}, v = (x) => x == null ? '' : typeof x === 'number' ? +x.toFixed(5) : x;
    for (const hm of [1, 0]) { const f = feats(S, l, H, A, !!hm, hm ? xh : xa, hm ? xa : xh); out.push([g.id, l, g.date, hm, s[1 - hm], f.bg, f.rg, f.bx, f.rx, f.n, f.on, f.datt, f.pres, f.opres, L.mlHome, L.mlDraw, L.mlAway, L.total, L.over, L.under].map(v).join(',')); } }
  applyScore(S, l, H, A, r); last = g.date;
}
fs.writeFileSync(process.env.ROWS || new URL('score_rows.csv', C), out.join('\n')); console.log(G.size, 'games through', last, '; clubs with no ESPN id:', [...miss].join(' ') || 'none', '; league strengths', Object.fromEntries(Object.entries(S.LS).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, x]) => [k, +x.toFixed(2)])));
if (process.argv.includes('--state')) { delete S.warm; trimScore(S, last); const f = new URL('../soccer/score-state.json', import.meta.url); fs.writeFileSync(f, JSON.stringify(S)); console.log('state', Math.round(fs.statSync(f).size / 1024), 'KB,', Object.keys(S.T).length, 'clubs', Object.keys(S.P).length, 'men'); }
