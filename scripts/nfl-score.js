// NFL final score (12/31): one expected score a team; spread, total, win chance and team totals come off the two. research/nfl_score.py is the
// model and its grade (no betting line goes in); this replays the season the same way (parity: research/nfl_score_parity.mjs).
import fs from 'node:fs';
import { fetchText, fetchOptional, parseCsv, num, REL } from './nflverse.js';
import { Tally, stakes, rng, IX, TEAMS } from './nfl-season.js';
export const SCORE = JSON.parse(fs.readFileSync(new URL('../research/nfl_score_model.json', import.meta.url), 'utf8'));
const K = SCORE.k, U = SCORE.unit;

/** This season's box scores, snaps, rosters and injury reports, straight from nflverse. */
export async function loadInputs(season, read = null) {
  const get = read || (async (n) => await fetchOptional(`${REL}/${n.replace('.csv', '').replace(/_\d{4}$/, '')}/${n}`.replace('/stats_player_week/', '/stats_player/').replace('/roster_weekly/', '/weekly_rosters/')));
  const [sp, sn, ro, inj] = await Promise.all([`stats_player_week_${season}.csv`, `snap_counts_${season}.csv`, `roster_weekly_${season}.csv`, `injuries_${season}.csv`].map(get));
  const tab = (t) => { if (!t) return []; const { idx, rows } = parseCsv(t); return rows.map((r) => (k) => r[idx[k]]); };
  const D = { TM: {}, QB: {}, SN: {}, RO: {}, IN: new Set(), rows: { players: 0, snaps: 0 } };
  for (const r of tab(sp)) {
    const k = `${r('game_id')}|${r('team')}`, e = (num(r('passing_epa')) || 0) + (num(r('rushing_epa')) || 0), at = num(r('attempts')) || 0, n = at + (num(r('sacks_suffered')) || 0) + (num(r('carries')) || 0);
    const t = (D.TM[k] ||= [0, 0]); t[0] += e; t[1] += n; D.rows.players++; if (at >= 1) (D.QB[k] ||= []).push([r('player_id'), e, n]);
  }
  for (const q of Object.values(D.QB)) q.sort((a, b) => a[0] < b[0] ? -1 : 1);
  for (const r of tab(sn)) { const u = U[r('position')], p = r('pfr_player_id'); if (!u || !p || p === 'NA') continue; (D.SN[`${r('game_id')}|${r('team')}`] ||= {})[p] = [u, num(r(u === 'ol' || u === 'sk' ? 'offense_pct' : 'defense_pct')) || 0]; D.rows.snaps++; }
  for (const r of tab(inj)) if (/^(out|doubtful)$/i.test(r('report_status') || '')) D.IN.add(`${r('week')}|${r('gsis_id')}`);
  for (const r of tab(ro)) { const p = r('pfr_id'); if (!p || p === 'NA') continue; ((D.RO[+r('week')] ||= {})[r('team')] ||= {})[p] = { ok: ['ACT', 'INA', 'DEV'].includes(r('status')), id: r('gsis_id') }; }
  D.lastRo = Math.max(0, ...Object.keys(D.RO).map(Number)); return D;
}

/** games: [{ id, week, type, day, h, a, hs, as, qh, qa, rh, ra (days off), roof, temp, wind, neu }] */
export function scoreState(D) {
  const S = JSON.parse(JSON.stringify(SCORE.start)); S.h = {};
  const rate = (p) => { const [e, n] = S.qb[p] || [0, 0]; return (e + K.QK * K.Q0) / (n + K.QK); };
  /** Who's on and healthy that week; isOut(gsis) adds the late news. A week with no roster yet reads the latest one. */
  const on = (week, t, isOut) => { const r = (D.RO[week] || D.RO[Math.min(week, D.lastRo)])?.[t]; return r ? (p) => !!r[p]?.ok && !D.IN.has(`${week}|${r[p].id}`) && !isOut?.(r[p].id) : null; };
  const miss = (t, ok) => {
    const L = (S.h[t] || []).slice(-K.LAST), m = { ol: 0, sk: 0, db: 0, fr: 0 }, use = {}, who = []; if (L.length < 2 || !ok) return { m, who };
    for (const x of L) for (const [p, [u, v]] of Object.entries(x)) (use[p] ||= [u, 0])[1] += v / L.length;
    for (const [p, [u, v]] of Object.entries(use)) if (v >= K.USE && !ok(p)) { m[u] += v; who.push(p); }
    return { m, who };
  };
  const feat = (g, home, m, om, st) => {
    const me = home ? g.h : g.a, op = home ? g.a : g.h, dome = g.roof === 'dome' || g.roof === 'closed' ? 1 : 0, r = rate(home ? g.qh : g.qa);
    const wind = Math.max(0, (dome ? 0 : g.wind ?? 8) - 8), cold = Math.max(0, 40 - (dome ? 60 : g.temp ?? 60)) / 10, ix = (t) => st ? st[IX[t]] : 0;
    return [S.o[me] || 0, S.d[op] || 0, g.neu ? 0 : home ? 1 : -1, S.eo[me] || 0, S.ed[op] || 0, (home ? 1 : -1) * ((g.rh || 0) - (g.ra || 0)), dome, wind, cold, g.type === 'REG' ? 0 : 1,
      r, r - (S.mix[me] ?? r), m.ol, m.sk, om.db, om.fr, ix(me) === 1 ? 1 : 0, ix(op) === 1 ? 1 : 0];
  };
  const dot = (F) => S.lg + SCORE.b0 + F.reduce((x, v, i) => x + v * SCORE.b[i], 0);
  /** Expected points { h, a }, and what each side is missing. */
  const price = (g, st = null, isOut = null) => { const H = miss(g.h, on(g.week, g.h, isOut)), A = miss(g.a, on(g.week, g.a, isOut)), fh = feat(g, true, H.m, A.m, st), fa = feat(g, false, A.m, H.m, st); return { h: dot(fh), a: dot(fa), fh, fa, mh: H, ma: A }; };
  const after = (g) => {
    const hm = g.neu ? 0 : K.HOME, z = (o, k) => o[k] || 0, eh = g.hs - (S.lg + z(S.o, g.h) + z(S.d, g.a) + hm), ea = g.as - (S.lg + z(S.o, g.a) + z(S.d, g.h) - hm); S.lg += .005 * (eh + ea);
    for (const [x, k, e] of [[S.o, g.h, eh], [S.d, g.a, eh], [S.o, g.a, ea], [S.d, g.h, ea]]) x[k] = z(x, k) + K.KP * e;
    for (const [t, op] of [[g.h, g.a], [g.a, g.h]]) {
      const k = `${g.id}|${t}`, [E, n] = D.TM[k] || [0, 0];
      if (n > 20) { const e = 60 * E / n - (S.le + z(S.eo, t) + z(S.ed, op)); S.le += .005 * e; S.eo[t] = z(S.eo, t) + K.KE * e; S.ed[op] = z(S.ed, op) + K.KE * e; }
      const Q = D.QB[k] || [], N = Q.reduce((x, q) => x + q[2], 0);
      if (N) { const m = Q.reduce((x, q) => x + q[2] * rate(q[0]), 0) / N; S.mix[t] = t in S.mix ? (1 - K.MIX) * S.mix[t] + K.MIX * m : m; }
      if (Q.length) (S.qbLast ||= {})[t] = Q.reduce((x, q) => q[2] > x[2] ? q : x)[0];
      for (const [p, e, n] of Q) { const w = .5 ** (n / K.QHL), b = S.qb[p] || [0, 0]; S.qb[p] = [b[0] * w + e, b[1] * w + n]; }
      if (D.SN[k]) (S.h[t] ||= []).push(D.SN[k]);
    }
  };
  /** The last week's stakes by club (1 seed locked, 2 out), once every earlier game is final. */
  const last = (games, nP = 7, lw = 18) => {
    const R = games.filter((g) => g.type === 'REG'), T = new Tally(); if (R.some((g) => g.week < lw && g.hs == null)) return null;
    for (const g of R) if (g.week < lw) T.add(IX[g.h], IX[g.a], g.hs, g.as); return stakes(T, R.filter((g) => g.week === lw).map((g) => ({ h: IX[g.h], a: IX[g.a] })), nP, rng(SCORE.start.season), 50);
  };
  /** The man who started the team's last game (most plays), or null if isOut says he can't go. */
  const passer = (t, isOut) => { const p = S.qbLast?.[t]; return p && !isOut?.(p) ? p : null; };
  return { price, after, last, passer, S, replay(games, say) { for (const g of games.filter((x) => x.hs != null).sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : a.id < b.id ? -1 : 1)) { say?.(g, price(g)); after(g); } return this; } };
}
export function gamesOf(rows, idx) {
  const v = (r, k) => { const x = r[idx[k]]; return x === '' || x === 'NA' ? null : x; };
  return rows.map((r) => ({ id: v(r, 'game_id'), week: +v(r, 'week'), type: v(r, 'game_type'), day: v(r, 'gameday'), h: v(r, 'home_team'), a: v(r, 'away_team'), hs: num(v(r, 'home_score')), as: num(v(r, 'away_score')), qh: v(r, 'home_qb_id'), qa: v(r, 'away_qb_id'),
    rh: +v(r, 'home_rest') || 0, ra: +v(r, 'away_rest') || 0, roof: v(r, 'roof'), temp: num(v(r, 'temp')), wind: num(v(r, 'wind')), neu: v(r, 'location') === 'Neutral' }));
}
