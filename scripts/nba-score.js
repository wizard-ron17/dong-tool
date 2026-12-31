// NBA final score (12/30): one expected score a team; the winner, spread, total and team totals all come off the two.
// research/nba_score.py is the model and its grade (no betting line goes in); this replays the season off the game log exactly
// as that file does (parity: research/nba_score_parity.mjs). Weights and where last season left everyone: nba_score_model.json.
import fs from 'node:fs';
import { fam } from './nba-models.js';
export const SCORE = JSON.parse(fs.readFileSync(new URL('../research/nba_score_model.json', import.meta.url), 'utf8'));
const C = SCORE.k;

/** The season's games from nba/gamelog.json: [{ gid, date, po, h: { t, pts, m: { pid: [min, pts, fam] } }, a }] */
export function gamesOf(GL, playoffs) {
  const ix = Object.fromEntries(GL.cols.map((c, i) => [c, i])), G = {};
  for (const [pid, rows] of Object.entries(GL.p)) for (const r of rows) {
    if (!(r[ix.min] > 0)) continue;
    const g = (G[r[ix.gid]] ||= { gid: String(r[ix.gid]), date: r[ix.date], po: playoffs && r[ix.date] >= playoffs ? 1 : 0, h: { m: {} }, a: { m: {} } });
    const me = r[ix.home] ? g.h : g.a, op = r[ix.home] ? g.a : g.h;
    me.m[pid] = [r[ix.min], r[ix.pts] || 0, fam(GL.n[pid]?.[2])]; op.t = r[ix.opp]; me.pts = r[ix.tsc] ?? me.pts; op.pts = r[ix.osc] ?? op.pts;
  }
  const full = (s) => s.t && s.pts > 0 && Object.values(s.m).reduce((x, v) => x + v[0], 0) >= 200;
  return Object.values(G).filter(g => full(g.h) && full(g.a));
}

export function scoreState() {
  const S = JSON.parse(JSON.stringify(SCORE.start));
  const team = (t) => (S.T[t] ||= { o: 0, d: 0, h: [], un: 0, ud: 0, last: null });
  const rate = (p, f) => { const [m, q] = S.P[p] || [0, 0]; return (q + C.K * (S.prior[f] ?? 0.45)) / (m + C.K); };
  const mid = (k) => { const v = Object.values(S.T).map(t => k === 'q' ? (t.ud ? t.un / t.ud : null) : t[k]).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : k === 'q' ? 112 : 0; };
  /** Tonight's rotation: the last ten games' minutes, faded; play(pid) = his chance to play, 0 for a man who's out. */
  const rot = (t, play) => {
    const use = {}, h = team(t).h;
    for (let k = 0; k < h.length; k++) for (const [p, [m, f]] of Object.entries(h[h.length - 1 - k])) (use[p] ||= [0, f])[0] += m * C.FADE ** k;
    const L = Object.entries(use).sort((a, b) => b[1][0] - a[1][0] || (a[0] < b[0] ? -1 : 1)).slice(0, C.NROT), z = L.reduce((x, [, v]) => x + v[0], 0);
    const M = L.map(([p, v]) => [p, 240 * v[0] / z * play(p), v[1]]).filter(x => x[1] > 0), s = M.reduce((x, v) => x + v[1], 0), c = s ? Math.min(240 / s, 1.6) : 0;
    return M.map(([p, m, f]) => [p, m * c, f]);
  };
  const feat = (me, opp, home, date, po, play, b2b) => {
    const A = team(me), B = team(opp), q = rot(me, play).reduce((x, [p, m, f]) => x + m * rate(p, f), 0);
    return [q - mid('q'), B.d - mid('d'), A.o - mid('o'), home ? 1 : -1, A.ud ? q - A.un / A.ud : 0, b2b ?? (A.last && Math.round((Date.parse(date) - Date.parse(A.last)) / 864e5) === 1) ? 1 : 0, po];
  };
  const dot = (F) => F.reduce((x, v, i) => x + v * SCORE.b[i], 0), level = () => S.L[1] ? S.L[0] / S.L[1] : 112;
  /** Both sides' expected points: { h, a }. play(id, team) = his chance to play for that team tonight;
   *  b2bH / b2bA: played the night before, when the log can't know yet (tonight's games, for tomorrow's). */
  const price = (g, play = () => 1) => ({ h: level() + dot(feat(g.home, g.away, 1, g.date, g.po || 0, (id) => play(id, g.home), g.b2bH)), a: level() + dot(feat(g.away, g.home, 0, g.date, g.po || 0, (id) => play(id, g.away), g.b2bA)) });
  /** One night's finals, all at once; say(gid, price) hears what we had before each. */
  const night = (date, day, say) => {
    day.sort((a, b) => a.gid < b.gid ? -1 : 1);
    let r = 0; const lv = level();
    for (const g of day) {
      const p = price({ home: g.h.t, away: g.a.t, date, po: g.po }, (id, t) => (t === g.h.t ? g.h : g.a).m[id] ? 1 : 0);
      r += g.h.pts - (p.h - lv) + g.a.pts - (p.a - lv); say?.(g.gid, p);
    }
    const f = 0.5 ** (1 / C.LV); S.L = [S.L[0] * f + r / (2 * day.length), S.L[1] * f + 1];
    for (const g of day) {
      const h = team(g.h.t), a = team(g.a.t), eh = g.h.pts - (S.lg + h.o + a.d + C.HOME), ea = g.a.pts - (S.lg + a.o + h.d - C.HOME);
      S.lg += 0.01 * (eh + ea) / 2; h.o += C.STEP * eh; a.d += C.STEP * eh; a.o += C.STEP * ea; h.d += C.STEP * ea;
      for (const s of [g.h, g.a]) {
        const t = team(s.t), L = Object.entries(s.m), z = L.reduce((x, [, v]) => x + v[0], 0), u = 0.5 ** (1 / C.HU);
        t.un = t.un * u + L.reduce((x, [p, [m, , fm]]) => x + 240 * m / z * rate(p, fm), 0); t.ud = t.ud * u + 1;
        t.h = [...t.h, Object.fromEntries(L.map(([p, [m, , fm]]) => [p, [m, fm]]))].slice(-10); t.last = date;
      }
      for (const s of [g.h, g.a]) for (const [p, [m, q]] of Object.entries(s.m)) { const e = S.P[p] || [0, 0], w = 0.5 ** (m / C.HL); S.P[p] = [e[0] * w + m, e[1] * w + q]; }
    }
  };
  return { price, level, team, replay(games, say) { const D = {}; for (const g of games) (D[g.date] ||= []).push(g); for (const d of Object.keys(D).sort()) night(d, D[d], say); return this; } };
}
