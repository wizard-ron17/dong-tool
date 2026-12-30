// NBA board models — applies research/nba_model.json (research/nba_model_export.py).
// Nothing is fitted here. Every input is computed the way research defines it,
// from nba/players.json; research/nba_parity.mjs replays a cached season through
// these same functions and checks them against research's own numbers.
import fs from 'node:fs';

export const MODEL = JSON.parse(fs.readFileSync(new URL('../research/nba_model.json', import.meta.url), 'utf8'));
const POS = MODEL.positions;
export const fam = (pos) => POS[pos] || 'F';
const mean = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const clip = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const days = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);

/** Early season: 1 in his first game, fading by his tenth — his recent windows then reach back past the summer. */
export const earlyOf = (s) => Math.exp(-(s?.gp || 0) / 3);

/**
 * His minutes inputs before tonight, from his state row. `last10` holds played
 * games only (applyGame skips DNPs), oldest first — research's rolling windows
 * over played games, carried across the season break.
 */
export function minutesInputs(s, prev) {
  const L = s.last10 || [];
  const m = (n) => mean(L.slice(-n).map(g => g.min));
  const m10 = m(10);
  return {
    m3: m(3), m5: m(5), m10,
    mseason: s.gp > 0 ? s.min / s.gp : m10,                         // season to date, else last 10
    mprev: prev?.gp > 0 ? prev.min / prev.gp : m10,                  // last season, else last 10
    start10: mean(L.slice(-10).map(g => g.st)),
    lastDate: L.length ? L[L.length - 1].d : null,
    early: earlyOf(s),
  };
}

/**
 * Tonight's projected minutes. ctx: { date, teamLast, absSpread, b2b, vacated, vacPos, nRot, m10Sum, starting? }.
 * nRot / m10Sum: the team tonight as the build knows it (roster minus the injury report's OUT and anyone not seen in
 * the team's last 3 games): its rotation players (10+ min last 10) and the minutes they usually play. Depth inputs
 * (research/nba_vacated.py): rotation players short of 9, and the 240-minute shortfall at his share, both also x bench.
 * Rest is days since his TEAM's last game (teamLast), as research defines it.
 * `starting` known (lineups posted) switches to the lineup model.
 */
export function projectMinutes(inp, ctx) {
  const M = MODEL.minutes, useLineup = ctx.starting != null, m = useLineup ? M.lineup : M.pre;
  const st = useLineup ? (ctx.starting ? 1 : 0) : 0;
  const abs = ctx.absSpread ?? M.abs_sp_median;
  const x = {
    m3: inp.m3, m5: inp.m5, m10: inp.m10, mseason: inp.mseason, mprev: inp.mprev, start10: inp.start10,
    vacated: ctx.vacated || 0, vac_pos: ctx.vacPos || 0, abs_sp: abs, b2b: ctx.b2b ? 1 : 0,
    rest: ctx.teamLast ? clip(days(ctx.teamLast, ctx.date), 0, 7) : 7,
    st, st_x_sp: st * abs, vac_x_st: (ctx.vacated || 0) * st, early: inp.early ?? 0,
  };
  const m10Sum = ctx.m10Sum ?? 240, bench = 1 - (inp.start10 ?? 0);
  x.few_rot = Math.max(0, 9 - (ctx.nRot ?? 9));
  x.slack_share = clip(240 - m10Sum, -60, 120) * (inp.m10 ?? 0) / Math.max(m10Sum, 1);
  x.few_rot_b = x.few_rot * bench; x.slack_b = x.slack_share * bench;
  let v = m.coef.const;
  for (const c of m.cols) v += m.coef[c] * (x[c] ?? 0);
  // a hard cap (research/nba_teamcap.py, 11/13): the linear fit runs ~3 min high above 38, where coaches stop adding
  return { min: clip(v, 0, M.cap ?? 44), sd: m.sd, lineup: useLineup };
}

/**
 * Who sits, by name (research/nba_pairs.py, 12/02): per team, each player's minutes in games a rotation teammate sat
 * vs games he played, from this season's game log (nba/gamelog.json, games before `before`) plus last season's sums
 * (nba/pairs-prior.json) at half weight. Research's rules: the history counts a teammate j as sitting a game if he was
 * on the team that night (played for it before, and his next game is for it too, or he's still on it) and had 10+
 * minutes a game over his last 10 played (as of his last game played; last season's last 10 from nba/priors.json seed
 * the window, as research's rolling minutes run across seasons). teamNow: pid -> his club
 * now (the build's rosters), for a player with no game this season. Returns { cur: Map "team|i|j" -> sums, prior, pl, games }.
 */
export function pairHistory(GL, prior, before, { priorPlayers = {}, teamNow = {} } = {}) {
  const P = MODEL.pairs || {}, ROT = P.rotation_min ?? 10, I = Object.fromEntries((GL?.cols || []).map((c, k) => [c, k]));
  const cur = new Map(); if (!GL?.p) return { cur, prior: prior?.t || {} };
  const side = new Map();                                      // gid -> { home, away }
  for (const rows of Object.values(GL.p)) for (const r of rows) {
    const s = side.get(r[I.gid]) || {}; if (r[I.home]) s.away = r[I.opp]; else s.home = r[I.opp]; side.set(r[I.gid], s);
  }
  const teamOf = (r) => { const s = side.get(r[I.gid]) || {}; return r[I.home] ? s.home : s.away; };
  const pl = {};                                               // pid -> played rows sorted [date, gid, team, min, m10 before]
  for (const pid of new Set([...Object.keys(GL.p), ...Object.keys(priorPlayers)])) {
    const pp = priorPlayers[pid], seed = (pp?.last10 || []).filter(g => g.min > 0).map(g => [g.d, null, pp.team, g.min]);
    const L = [...seed, ...(GL.p[pid] || []).filter(r => r[I.min] > 0 && r[I.date] < before).map(r => [r[I.date], r[I.gid], teamOf(r), r[I.min]])]
      .sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    L.forEach((x, k) => { const w = L.slice(Math.max(0, k - 10), k); x.push(w.length ? w.reduce((a, y) => a + y[3], 0) / w.length : null); });
    if (L.length) pl[pid] = L;
  }
  const games = new Map();                                     // team -> Map gid -> date
  for (const L of Object.values(pl)) for (const [d, gid, t] of L) { if (!t || !gid) continue; (games.get(t) || games.set(t, new Map()).get(t)).set(gid, d); }
  const nowTeam = (pid) => teamNow[pid] ?? GL.n?.[pid]?.[1] ?? priorPlayers[pid]?.team;
  for (const [team, gm] of games) {
    const mine = Object.entries(pl).filter(([pid, L]) => L.some(x => x[2] === team));
    for (const [gid, d] of gm) {
      const mins = {}, sat = [];
      for (const [pid, L] of mine) {
        const k = L.findIndex(x => x[1] === gid);
        if (k >= 0) { if (L[k][4] != null && L[k][4] >= ROT) mins[pid] = [L[k][3], true]; else mins[pid] = [L[k][3], false]; continue; }
        let b = -1; for (let q = 0; q < L.length && L[q][0] < d; q++) b = q;          // his last game before tonight
        if (b < 0 || L[b][2] !== team) continue;
        const nx = L[b + 1]; if (nx ? nx[2] !== team : nowTeam(pid) !== team) continue;
        if ((L[b][4] ?? -1) >= ROT) sat.push(pid);
      }
      const rotIn = Object.keys(mins).filter(p => mins[p][1]);
      for (const i of Object.keys(mins)) {
        const mi = mins[i][0];
        for (const j of sat) { const key = `${team}|${i}|${j}`; const v = cur.get(key) || [0, 0, 0, 0]; v[0] += mi; v[1]++; cur.set(key, v); }
        for (const j of rotIn) { if (j === i) continue; const key = `${team}|${i}|${j}`; const v = cur.get(key) || [0, 0, 0, 0]; v[2] += mi; v[3]++; cur.set(key, v); }
      }
    }
  }
  return { cur, prior: prior?.t || {}, pl, games };
}

/** Sum over tonight's new absentees `outs` of (i's minutes when j sat - when j played), shrunk n_out/(n_out+K): minutes. */
export function pairF(H, team, i, outs) {
  const P = MODEL.pairs; if (!P || !H) return 0;
  let f = 0;
  for (const j of outs) {
    if (String(j) === String(i)) continue;
    const a = H.cur.get(`${team}|${i}|${j}`) || [0, 0, 0, 0], b = H.prior[team]?.[`${i}|${j}`] || [0, 0, 0, 0];
    const so = a[0] + P.prev_w * b[0], no = a[1] + P.prev_w * b[1], si = a[2] + P.prev_w * b[2], ni = a[3] + P.prev_w * b[3];
    if (no >= 1 && ni >= 1) f += (so / no - si / ni) * no / (no + P.K);
  }
  return f;
}

/** His made threes per minute: season to date + last season at half weight (fading, models' rate), shrunk to his position family. */
export function threesRate(s, prev, pos, famRates = MODEL.threes.league.fam_rate, prev2) {
  const T = MODEL.threes, fr = famRates[fam(pos)] ?? 0.05;
  const pt = prev?.tpm || 0, pm = prev?.min || 0, w = fadeOf(T.prev_weight, T.fade_min, s.min);
  const k2 = prev2 && T.prev2_weight ? T.prev2_weight * clip(1 - pm / T.prev2_full, 0, 1) : 0;   // as statRate
  return (s.tpm + w * pt + k2 * (prev2?.tpm || 0) + T.shrink_min * fr) / (s.min + w * pm + k2 * (prev2?.min || 0) + T.shrink_min);
}

/** Opponent's threes allowed per game so far, shrunk 10 games to the league, as a ratio. */
export function oppThreesRatio(team, lgAllowed) {
  const T = MODEL.threes, lg = lgAllowed || T.league.allowed;
  const n = team?.gp || 0, allowed = n ? team.tpm_allowed / n : lg;
  return ((allowed * n + T.opp_shrink_games * lg) / (n + T.opp_shrink_games)) / lg;
}

/**
 * Expected made threes tonight at his projected minutes (research/nba_threes_form2.py):
 * the stats engine's columns for threes — his rate, his last-10 form, the
 * team's implied points, the opponent, home, early season — plus how long since
 * his last made three (log(1 + games), capped, and its square: the player who
 * has stopped shooting them). drought: the state's dr.t1, null = none on record.
 */
export function threesMu({ rate, form = 0, implied, share = 0, oppRatio, home, mproj, early = 0, drought = null }) {
  const T = MODEL.threes, c = T.coef;
  const impR = implied != null ? implied / T.league.implied : 1;
  const l = Math.log1p(Math.min(drought ?? T.drought_cap, T.drought_cap));
  const z = c.const + c.lrate * Math.log(Math.max(rate, 1e-4)) + c.form * form + c.limp * Math.log(clip(impR, ...T.clip.imp))
          + c.lopp * Math.log(clip(oppRatio, ...T.clip.opp)) + c.home * (home ? 1 : 0) + c.early * early + c.form_x_early * form * early + (c.share || 0) * share
          + c.ldr * l + c.ldr2 * l * l;
  return Math.exp(z + Math.log(Math.max(mproj, 1)));
}

// ── The ladder: NB (alpha) mixed over his minutes, 9-node Gauss–Hermite ─────
const GH = (() => {                     // probabilists' Hermite nodes/weights, n = 9, normalised
  const x = [-4.512745863399783, -3.205429002856470, -2.076847978677830, -1.023255663789133, 0,
    1.023255663789133, 2.076847978677830, 3.205429002856470, 4.512745863399783];
  const w = [2.234584400774658e-5, 2.789141321231769e-3, 4.991640676521788e-2, 2.440975028949394e-1,
    4.063492063492063e-1, 2.440975028949394e-1, 4.991640676521788e-2, 2.789141321231769e-3, 2.234584400774658e-5];
  return { x, w };
})();
function lgamma(z) {                    // Lanczos
  const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  z -= 1; let a = c[0]; const t = z + g + 0.5;
  for (let i = 1; i < g + 2; i++) a += c[i] / (z + i);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}
/** P(X >= k) for NB with mean lam, dispersion alpha (variance lam + alpha lam^2). */
function nbSf(k, lam, alpha) {
  const r = 1 / alpha, p = r / (r + lam);
  let cdf = 0;
  for (let j = 0; j < k; j++) cdf += Math.exp(lgamma(j + r) - lgamma(r) - lgamma(j + 1) + r * Math.log(p) + j * Math.log(1 - p));
  return Math.max(0, 1 - cdf);
}
/** The ladder P(3PM >= k) for each rung, averaged over minutes N(mproj, sd). */
export function threesLadder(mu, mproj, sd) {
  const T = MODEL.threes, out = T.rungs.map(() => 0);
  for (let i = 0; i < GH.x.length; i++) {
    const m = clip(mproj + sd * GH.x[i], 1, 48), lam = mu * m / Math.max(mproj, 1);
    T.rungs.forEach((k, j) => { out[j] += GH.w[i] * nbSf(k, lam, T.alpha); });
  }
  return out;
}

// ── First basket (research/nba_firstbasket2.py) ─────────────────────────────
const lgt = (p) => Math.log(p / (1 - p)), sig = (z) => 1 / (1 + Math.exp(-z));
/** His tip record, shrunk k_tip jumps toward .500. */
export const tipRate = (s) => { const F = MODEL.first; return ((s?.tipw || 0) + F.k_tip * 0.5) / ((s?.tipn || 0) + F.k_tip); };
/** P(home wins the tip): log5 of the two jumpers' shrunk records. */
export function pWinTip(home, away) {
  const a = tipRate(home), b = tipRate(away);
  return a * (1 - b) / (a * (1 - b) + b * (1 - a));
}
/** P(his team scores the first basket): the tip, then the line (his team's implied margin). */
export function pTeamFirst(pWin, margin) {
  const F = MODEL.first, e = F.e;
  const ptTip = pWin * e + (1 - pWin) * (1 - e);
  return sig(F.team.const + F.team.tip * lgt(Math.min(Math.max(ptTip, 1e-4), 1 - 1e-4)) + F.team.line * (margin || 0));
}
/** A starter's weight on his team's first basket (research/nba_firstbasket4.py, 11/13): his record, shrunk k_fb
 *  starts to his position's, times his shot volume and his FG% this season (both shrunk), each to a fitted power.
 *  Within the team that scores first, own^.52 x fga^.40 x pct^.67 beat his record alone in 4 of 5 held-out seasons
 *  (log loss 1.5826 vs 1.5891, one-in-five 1.6094). First-shot share added nothing over these. */
export function fbWeight(s, pos) {
  const F = MODEL.first, r = F.pos_rate[fam(pos)] ?? 0.1, own = ((s?.fb || 0) + F.k_fb * r) / ((s?.starts || 0) + F.k_fb), W = F.within;
  if (!W) return own;
  const fga = ((s?.fga || 0) + W.fga_k * W.fga0) / ((s?.gp || 0) + W.fga_k), pct = ((s?.fgm || 0) + W.pct_k * W.pct0) / ((s?.fga || 0) + W.pct_k);
  return own ** W.b_own * fga ** W.b_fga * pct ** W.b_pct;
}
/** His weight on his team's free throws (research/nba_firstpoints.py, 11/24): free throws a game (this season + half of
 *  last), to the power b. The books settle first basket on first POINTS; in the ~9% of games that open at the line, this
 *  picks the shooter (log loss 1.504 among his five vs 1.580 on shots, 1.609 flat, every season). */
export function ftWeight(s, prev) {
  const T = MODEL.first.ft, gp = (s?.gp || 0) + T.prev_w * (prev?.gp || 0);
  const pg = gp ? ((s?.fta || 0) + T.prev_w * (prev?.fta || 0)) / gp : 0;
  return Math.max(pg, T.floor) ** T.b;
}

// ── Counting stats: points, rebounds, assists, PRA, steals, blocks, stocks ──
// research/nba_stats.py. One shape for all: projected minutes x his per-minute
// rate x the game; variance given minutes a x lam^p; mixed over his minutes.
const STAT_PARTS = { tpm: ['tpm'], pts: ['pts'], reb: ['reb'], ast: ['ast'], pra: ['pts', 'reb', 'ast'], stl: ['stl'], blk: ['blk'], stk: ['stl', 'blk'] };
const sumParts = (o, st) => STAT_PARTS[st].reduce((a, k) => a + (o?.[k] || 0), 0);
/** Last season's weight: fading as this season's minutes come in (12/29, research/nba_rate_tune.py), or fixed when the stat has no fade. */
const fadeOf = (w, fade, min) => w * (fade ? fade / (fade + (min || 0)) : 1);
/**
 * Tonight's game for points, assists, PRA and threes (12/29, research/nba_stats.py SHARE): the team's implied points over what
 * its nine men with the most projected minutes would score at their own rates over a full 240, on the log scale. Above 0 there
 * are more points to go round than this group usually scores (a star is out, or the spot is better than their usual one).
 * team: [{ mproj, rate, form }], rate and form for POINTS (statRate / statForm).
 */
export function teamShare(team, implied) {
  const C = MODEL.stats.share; if (!C || implied == null) return 0;
  const top = [...team].sort((a, b) => b.mproj - a.mproj).slice(0, C.top); let M = 0, E = 0;
  for (const p of top) { M += p.mproj; E += p.mproj * Math.exp(C.lrate * Math.log(Math.max(p.rate, 1e-4)) + C.form * p.form); }
  return E > 0 ? clip(Math.log(implied * M / 240 / E) - C.c0, -C.clip, C.clip) : 0;
}
/** Assists and rebounds (12/30, nba_stats.py LINEUP): above 0 when tonight's nine usually make fewer than a normal lineup, so
 *  there are more left for each. team: [{ mproj, rate, form }] for that stat. */
export function teamLineup(st, team) {
  const C = MODEL.stats.lineup, c = C?.[st]; if (!c) return 0;
  const top = [...team].sort((a, b) => b.mproj - a.mproj).slice(0, MODEL.stats.share.top); let M = 0, E = 0;
  for (const p of top) { M += p.mproj; E += p.mproj * Math.exp(c.lrate * Math.log(Math.max(p.rate, 1e-4)) + c.form * p.form); }
  return E > 0 ? clip(c.c0 - Math.log(E * 240 / M), -C.clip, C.clip) : 0;
}
/** The team's own assists per game so far, against a normal team's. games: its assist totals. */
export function teamUsual(games) {
  const C = MODEL.stats.lineup; if (!C) return 0;
  return Math.log((games.reduce((a, x) => a + x, 0) + C.usual_k * C.usual_c) / (games.length + C.usual_k) / C.usual_c);
}
/**
 * A team only has 240 minutes (12/30). Each man's projection is "if he plays", and 10th men and deeper play about half the
 * time, so a list adds up past 240 on its own; weighted by his chance to play it should not. Part of what's over or short is
 * shared out, most to the men with room to move (none at 0 or 48). Live boards 11/20-12/27, fit on one half and scored on the
 * other: minutes error down in both (t -3.2 / -3.7); a plain sum forced to 240 was not.
 * team: [{ min }] -> [{ min, plays }]
 */
export function balanceMinutes(team) {
  const B = MODEL.balance; if (!B) return team.map(p => ({ min: p.min, plays: null }));
  const plays = team.map(p => { const m = p.min / 10; return 1 / (1 + Math.exp(-(B.play[0] + B.play[1] * m + B.play[2] * m * m))); });
  const room = team.map(p => p.min * (48 - p.min) / 48); let E = 0, Q = 0;
  team.forEach((p, i) => { E += plays[i] * p.min; Q += plays[i] * room[i]; });
  return team.map((p, i) => ({ min: Q > 0 ? clip(p.min + B.k * (240 - E) * room[i] / Q, 0, MODEL.minutes.cap ?? 44) : p.min, plays: plays[i] }));
}
/** His per-minute rate for a stat: season to date + half of last season, shrunk to his position (last season's).
 *  A thin last season (injury) lets the one before it in: weight prev2_weight x (1 - last season's minutes / prev2_full). */
export function statRate(st, s, prev, pos, prev2) {
  const S = MODEL.stats, fr = S.league.fam_rate[st][fam(pos)] ?? Object.values(S.league.fam_rate[st])[0];
  const k2 = prev2 && S.prev2_weight ? S.prev2_weight * clip(1 - (prev?.min || 0) / S.prev2_full, 0, 1) : 0;
  const R = S.rate[st], w = fadeOf(S.prev_weight, R.fade, s?.min);
  return (sumParts(s, st) + w * sumParts(prev, st) + k2 * sumParts(prev2, st) + R.k * fr)
    / ((s?.min || 0) + w * (prev?.min || 0) + k2 * (prev2?.min || 0) + R.k);
}
/** How many games a team has played since a date: its games are the nights 5+ of tonight's roster played (nba/gamelog.json p rows, date at [1], minutes at [5]). */
export function teamGap(ids, logP, before) {
  const n = {}; for (const id of ids) for (const g of logP[id] || []) if (g[1] < before && g[5] > 0) n[g[1]] = (n[g[1]] || 0) + 1;
  const days = Object.keys(n).filter(d => n[d] >= 5);
  return (last) => days.filter(d => d > last).length;
}
/** Recent form: his last-10 rate against the longer one, on the log scale (shrunk form_k minutes). */
export function statForm(st, s, rate) {
  const L = (s?.reg10 || []).slice(-10), k = MODEL.stats.form_k;          // regular season only, as research
  const x = L.reduce((a, g) => a + sumParts(g, st), 0), m = L.reduce((a, g) => a + (g.min || 0), 0);
  return Math.log(Math.max((x + k * rate) / (m + k), 1e-3)) - Math.log(Math.max(rate, 1e-3));
}
/** The opponent's allowance of this stat per game so far, shrunk to last season's league mean, as a ratio. */
export function statOpp(st, team) {
  const S = MODEL.stats, lg = sumParts(Object.fromEntries(STAT_PARTS[st].map(k => [k, S.league.allowed[k]])), st) || S.league.allowed[st];
  const n = team?.gp || 0, allowed = n ? STAT_PARTS[st].reduce((a, k) => a + (team[k + '_allowed'] || 0), 0) / n : lg;
  return ((allowed * n + S.opp_shrink_games * lg) / (n + S.opp_shrink_games)) / lg;
}
/** Expected count tonight at his projected minutes. */
export function statMu(st, { rate, form, implied, share = 0, lineup = 0, usual = 0, oppRatio, home, mproj, early = 0 }) {
  const S = MODEL.stats, b = S.models[st].coef;
  const impR = implied != null ? implied / S.league.implied : 1;
  const z = b[0] + b[1] * Math.log(Math.max(rate, 1e-4)) + b[2] * form + b[3] * Math.log(clip(impR, ...S.clip.imp))
          + b[4] * Math.log(clip(oppRatio, ...S.clip.opp)) + b[5] * (home ? 1 : 0) + b[6] * early + b[7] * form * early + (b[8] || 0) * share + (b[9] || 0) * lineup + (b[10] || 0) * usual;
  return Math.exp(z + Math.log(Math.max(mproj, 1)));
}
/** P(X >= k), NB with variance a x lam^p (floored at Poisson). */
function sfPow(k, lam, a, p) {
  const l = Math.max(lam, 0.02), alpha = Math.max((a * Math.pow(l, p) - l) / (l * l), 1e-4);
  return nbSf(k, l, alpha);
}
/** Points / PRA shape (research/nba_shape.py): P(X >= k) remapped on the logit scale by log mu. */
export function shapeCal(p, mu, C) {
  if (!C) return p;
  const c = C.c, m = clip(Math.log(Math.max(mu, 1e-3)), C.m[0], C.m[1]), q = clip(p, 1e-9, 1 - 1e-9), z = Math.log(q / (1 - q));
  return 1 / (1 + Math.exp(-(c[0] + c[1] * z + c[2] * m + c[3] * z * m + c[4] * m * m + c[5] * z * m * m)));
}
/** A stat's ladder over its rungs, mixed over minutes N(mproj, sd); g scales the rate (the shared night). */
export function statLadder(st, mu, mproj, sd, g = 1, rungs = MODEL.stats.models[st].rungs, spread = null) {
  const m = spread || MODEL.stats.models[st], out = rungs.map(() => 0);
  for (let i = 0; i < GH.x.length; i++) {
    const lam = mu * g * clip(mproj + sd * GH.x[i], 1, 48) / Math.max(mproj, 1);
    rungs.forEach((k, j) => { out[j] += GH.w[i] * sfPow(k, lam, m.a, m.p); });
  }
  const C = spread ? spread.cal : MODEL.stats.shape_cal?.[st];
  return C ? out.map(p => shapeCal(p, mu * g, C)) : out;
}
/** The line a stat board quotes: nearest even money over the page's range (nba/index.html LC), as [mu, line, P(over)].
 *  spread: a board's own { a, p, cal } (data.json stats.spread), to re-derive a past night exactly as it was priced. */
export const ST_RANGE = { pts: [4.5, 45.5], reb: [1.5, 18.5], ast: [0.5, 15.5], pra: [9.5, 60.5], stl: [0.5, 4.5], blk: [0.5, 5.5], stk: [0.5, 7.5] };
export function statNearEven(st, r, spread = null) {
  const [lo, hi] = ST_RANGE[st] || [0.5, 9.5], ks = [];
  for (let L = lo; L <= hi; L++) ks.push(L + 0.5);                   // over L.5 is P(X >= L + 1)
  const p = statLadder(st, r.mu, r.min, r.sd ?? 6, 1, ks, spread);
  let j = 0; p.forEach((x, i) => { if (Math.abs(x - 0.5) < Math.abs(p[j] - 0.5)) j = i; });
  return [r.mu, ks[j] - 0.5, +p[j].toFixed(4)];
}
/**
 * Double / triple-double: pts, reb, ast independent GIVEN minutes and a shared
 * night factor, each at the 10 line; then blended with his own last-40 rate.
 * mus: { pts, reb, ast } at projected minutes; cats40: his digit history.
 */
export function doublesPrice(mus, mproj, sd, cats40) {
  const DD = MODEL.stats.dd, gs = DD.g_nodes, gw = 1 / gs.length;
  let pdd = 0, ptd = 0;
  // for the doubles card (11/13): each category's chance of 10+ and each pair's chance of both, over the same mixture
  const p10 = { pts: 0, reb: 0, ast: 0 }, pair = { pr: 0, pa: 0, ra: 0 };
  for (const g of gs) for (let i = 0; i < GH.x.length; i++) {
    const sc = clip(mproj + sd * GH.x[i], 1, 48) / Math.max(mproj, 1);
    const [p1, p2, p3] = ['pts', 'reb', 'ast'].map(st => { const m = MODEL.stats.models[st]; return sfPow(10, mus[st] * sc * g, m.a, m.p); });
    const w = GH.w[i] * gw;
    pdd += w * (p1 * p2 + p1 * p3 + p2 * p3 - 2 * p1 * p2 * p3); ptd += w * p1 * p2 * p3;
    p10.pts += w * p1; p10.reb += w * p2; p10.ast += w * p3; pair.pr += w * p1 * p2; pair.pa += w * p1 * p3; pair.ra += w * p2 * p3;
  }
  const h = (cats40 || '').slice(-40), n = h.length;
  const rate = (min) => { const hit = [...h].filter(c => +c >= min).length; const base = min === 2 ? DD.base_dd : DD.base_td;
    return ((n ? hit / n : 0) * n + DD.l40_prior * base) / (n + DD.l40_prior); };
  const lg = (p) => { const q = Math.min(Math.max(p, 1e-6), 1 - 1e-6); return Math.log(q / (1 - q)); };
  const blend = (p, own, b) => 1 / (1 + Math.exp(-(b[0] + b[1] * lg(p) + b[2] * lg(own))));
  return { dd: blend(pdd, rate(2), DD.blend_dd), td: blend(ptd, rate(3), DD.blend_td), ddModel: pdd, tdModel: ptd, ddOwn: rate(2), tdOwn: rate(3), p10, pair };
}
