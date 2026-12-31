// This season, simulated from tonight and set beside the market's futures (research only, 12/30).
//   node research/nfl_futures_live.mjs games.csv out.json      reads Ron's Mac: the feed's lines.json and /api/futures/nfl
import fs from 'node:fs'; import os from 'node:os';
import { games } from './nfl_futures.mjs';
import { Tally, ratings, simulate, SIM, TEAMS, IX, DIV_NAMES, DIV_OF, CONF_OF } from '../scripts/nfl-season.js';
const G = games(process.argv[2]).filter((g) => g.s === 2026 && g.t === 'REG'), T = new Tally(); for (const g of G) if (g.hs != null) T.add(g.h, g.a, g.hs, g.as);
const med = (a) => { const s = [...a].sort((x, y) => x - y), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; }, ip = (o) => o > 0 ? 100 / (o + 100) : -o / (-o + 100);
const inv = (p) => { let lo = -6, hi = 6; const P = (x) => { const t = 1 / (1 + .2316419 * Math.abs(x)), d = .3989423 * Math.exp(-x * x / 2), q = d * t * (.3193815 + t * (-.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - q : q; }; for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (P(m) < p) lo = m; else hi = m; } return lo; };
// this week's games: every book's moneyline, its cut out, the median, as a point spread
const L = JSON.parse(fs.readFileSync(os.homedir() + '/ron-engine/feed/data/lines.json')).rows.filter((r) => r.lg === 'NFL' && r.mk === 'ml' && !r.rules?.length), by = {};
for (const r of L) if (r.team === r.ha || r.team === r.aa) ((by[`${r.ha}|${r.aa}`] ||= {})[r.book] ||= {})[r.team === r.ha ? 'h' : 'a'] = ip(r.am);
const left = [], fit = G.filter((g) => g.hs != null && g.sp != null).map((g) => ({ ...g })), next = Math.min(...G.filter((g) => g.hs == null).map((g) => g.w));
for (const g of G) if (g.hs == null) { let sp = g.sp, nb = 0; for (const [k, B] of Object.entries(by)) { const [h, a] = k.split('|'); if (IX[h] !== g.h || IX[a] !== g.a) continue; const f = Object.values(B).filter((x) => x.h && x.a && x.h + x.a < 1.12).map((x) => x.h / (x.h + x.a)); nb = f.length; if (nb >= 3) sp = SIM.SD * inv(med(f)); }
  if (sp != null) { console.log(`wk${g.w} ${TEAMS[g.a]}@${TEAMS[g.h]} home by ${sp.toFixed(1)} (${nb} books; posted spread ${g.sp})`); fit.push({ ...g, sp }); } left.push({ h: g.h, a: g.a, w: g.w, neu: g.neu, sp }); }
const R = ratings(fit, next), O = simulate({ T, left, R, last: 18, n: 60000, seed: 1230 });
console.log('\nstrength:', TEAMS.map((t, i) => [t, R[i]]).sort((a, b) => b[1] - a[1]).map(([t, r]) => `${t} ${r.toFixed(1)}`).join(', ')); const sum = (a) => a.reduce((x, y) => x + y, 0); console.log('sums', 'title', sum(O.title).toFixed(3), 'conf', sum(O.conf).toFixed(3), 'playoffs', sum(O.po).toFixed(2), 'div', sum(O.div).toFixed(2), 'seed1', sum(O.seed1).toFixed(2));
const M = (await (await fetch('http://localhost:5600/api/futures/nfl')).json()).m, rows = [];
for (const m of M) { const [k, of] = m.k.split(':'), A = { title: O.title, conf: O.conf, div: O.div, seed1: O.seed1, playoffs: O.po }[k]; if (!A && k !== 'wins') continue;
  for (const r of m.r) { const c = IX[r.ab]; if (c == null) { console.log('no team', r.ab); continue; } const p = k === 'wins' ? sum(O.wins[c].filter((_, w) => w > r.L)) : A[c]; rows.push({ k: m.k, ab: TEAMS[c], L: r.L, p, f: r.f, n: r.n, y: r.y, x: r.x }); } }
for (const k of [...new Set(rows.map((r) => r.k))]) { const q = rows.filter((r) => r.k === k && r.f != null && (r.f > .01 && r.f < .99 || r.p > .01 && r.p < .99)); if (q.length) console.log('\n' + k + '\n ' + q.sort((a, b) => b.f - a.f).map((r) => `${r.ab}${r.L != null ? ' o' + r.L : ''} sim ${(r.p * 100).toFixed(1)} mkt ${(r.f * 100).toFixed(1)}`).join(' | ')); }
const none = DIV_NAMES.map((d, i) => [d, Math.max(...O.div.slice(i * 4, i * 4 + 4))]).filter(([d]) => !M.some((m) => m.k === 'div:' + d)); console.log('\ndivisions with no market:', none.map(([d, p]) => `${d} ${p.toFixed(3)}`).join(', ')); console.log('playoff market missing:', TEAMS.filter((t, i) => !M.find((m) => m.k === 'playoffs')?.r.some((r) => IX[r.ab] === i)).map((t) => `${t} ${O.po[IX[t]].toFixed(3)}`).join(', '));
fs.writeFileSync(process.argv[3], JSON.stringify({ at: new Date().toISOString(), R: Object.fromEntries(TEAMS.map((t, i) => [t, +R[i].toFixed(2)])), rows, O: Object.fromEntries(['seed1', 'div', 'po', 'conf', 'title'].map((k) => [k, Object.fromEntries(TEAMS.map((t, i) => [t, +O[k][i].toFixed(5)]))])) }));
