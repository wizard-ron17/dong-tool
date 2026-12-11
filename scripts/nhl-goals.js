// Anytime goal scorer — the NHL Picks board.
//
// Model and methodology in research/nhl_goals.py. Training stays in Python;
// this file computes the features and applies the exported coefficients.
//
// Goals are Poisson (variance/mean 1.004 per skater), so the anytime price is
// 1 - exp(-mu), then an isotonic map fitted on walk-forward out-of-sample
// predictions — that halves the calibration error without moving the ranking.
//
// The link is log, so every feature's push is EXACTLY a multiplier on expected
// goals: exp(coef * z). contribs() hands those to the modal's factor bars.
import fs from 'node:fs';

const MODEL = JSON.parse(
  fs.readFileSync(new URL('../research/nhl_goals_model.json', import.meta.url), 'utf8'));
const KG = MODEL.shrink?.goals ?? 16, KS = MODEL.shrink?.shpct_shots ?? 120, K8 = 8;

/** Features for one skater's upcoming game. All inputs are strictly pre-game. */
export function goalFeatures({ role, gp, goals, sog, toi, toiL5, pptoiL5, sogL10, oppGa, teamGf, isHome }) {
  if (!(gp >= 10)) return null;
  const R = MODEL.role[role] || MODEL.role.F, L = MODEL.league;
  const sogPrior = (sog + K8 * R.sog) / (gp + K8);
  return {
    goals_prior: (goals + KG * R.goals) / (gp + KG),
    sog_prior: sogPrior,
    shpct_prior: (goals + KS * (R.goals / R.sog)) / (sog + KS),
    toi_prior: (toi + K8 * R.toi) / (gp + K8),
    toi_l5: toiL5 ?? toi / gp,
    pptoi_l5: pptoiL5 ?? 0,
    pptoi_l5_D: role === 'D' ? (pptoiL5 ?? 0) : 0,   // a D-man's PP minutes get their own slope (12/10)
    sog_l10: sogL10 ?? sogPrior,
    opp_ga_prior: oppGa ?? L.opp_ga,
    team_gf_prior: teamGf ?? L.team_gf,
    is_home: isHome ? 1 : 0,
    is_D: role === 'D' ? 1 : 0,
  };
}

/** Per-term log-multipliers on expected goals, plus the league-average base. */
export function contribs(f) {
  let base = MODEL.coef.intercept + (MODEL.coef.is_D || 0) * f.is_D;
  const parts = {};
  for (const k of MODEL.features) {
    const s = MODEL.scale[k];
    parts[k] = MODEL.coef[k] * ((f[k] - s.mean) / s.sd);
  }
  return { base, parts };
}

// Past either end knot the map is extended PROPORTIONALLY, not held flat. The
// top knot sits at raw 0.442 -> 0.398, and a flat clamp gave every star above
// it the identical price, so the head of the board tied. Scaling by that
// knot's own ratio keeps the correction and the ranking.
function iso(p) {
  const { x, y } = MODEL.iso, n = x.length;
  if (p <= x[0]) return p * (y[0] / x[0]);
  if (p >= x[n - 1]) return p * (y[n - 1] / x[n - 1]);
  let i = 1; while (x[i] < p) i++;
  const t = (p - x[i - 1]) / (x[i] - x[i - 1]);
  return y[i - 1] + t * (y[i] - y[i - 1]);
}

/** mu, raw P(1+), calibrated P(1+). */
export function priceGoal(f) {
  const { base, parts } = contribs(f);
  const eta = base + Object.values(parts).reduce((a, b) => a + b, 0);
  const mu = Math.exp(Math.max(-8, Math.min(3, eta)));
  const pRaw = 1 - Math.exp(-mu);
  return { mu, pRaw, p: Math.min(0.97, Math.max(0.003, iso(pRaw))), base, parts };
}

export const GOAL_MODEL = MODEL;

// ── Goal-scorer markets beyond anytime ──────────────────────────────────
// research/nhl_goal_types.py. Every one hangs off the calibrated anytime price
// except the power-play goal, which has its own model; all were checked out of
// sample (ECE: 2+ 0.18pp, 3+ 0.06, 1st period 0.31, first 0.17, last 0.21,
// PP 0.14).
const TM = JSON.parse(
  fs.readFileSync(new URL('../research/nhl_goal_types_model.json', import.meta.url), 'utf8'));

function calibrateGoalMarket(key, p) {
  const scale = TM.cal_scale?.[key];
  if (scale != null) return Math.max(1e-6, Math.min(1 - 1e-6, p * scale));
  const coeff = TM.cal?.[key];
  if (!coeff) return p;
  const bounded = Math.max(1e-6, Math.min(1 - 1e-6, p));
  const x = Math.log(bounded / (1 - bounded));
  return 1 / (1 + Math.exp(-(coeff[0] + coeff[1] * x)));
}

/** Power-play goal features — rates on a log scale, the same transforms as the research. */
export function ppFeatures({ role, gp, ppg, sogPrior, shpct, pptoiL5, pptoiL10, oppPk, teamGf, isHome }) {
  const P = TM.pp, R = P.role[role] || P.role.F, off = P.log_offset;
  const ppgPrior = (ppg + P.shrink_games * R.ppg) / (gp + P.shrink_games);
  return {
    log_ppg_prior: Math.log(Math.max(0, ppgPrior) + off.ppg_prior),
    log_pptoi_l5: Math.log(Math.max(0, pptoiL5 ?? 0) + off.pptoi_l5),
    log_pptoi_l10: Math.log(Math.max(0, pptoiL10 ?? pptoiL5 ?? 0) + off.pptoi_l10),
    log_sog_prior: Math.log(Math.max(0, sogPrior) + off.sog_prior),
    shpct_prior: shpct, opp_pk_prior: oppPk ?? P.league.opp_pk, team_gf_prior: teamGf,
    is_home: isHome ? 1 : 0, is_D: role === 'D' ? 1 : 0,
  };
}
/** P(1+ power-play goal): Poisson on PP goals, then its own isotonic map. */
export function pricePp(f) {
  const P = TM.pp;
  let eta = P.coef.intercept + (P.coef.is_D || 0) * f.is_D;
  for (const k of P.features) eta += P.coef[k] * ((f[k] - P.scale[k].mean) / P.scale[k].sd);
  const raw = 1 - Math.exp(-Math.exp(Math.max(-12, Math.min(3, eta))));
  const { x, y } = P.iso, n = x.length;
  let p;
  if (raw <= x[0]) p = raw * (y[0] / x[0]);
  else if (raw >= x[n - 1]) p = raw * (y[n - 1] / x[n - 1]);
  else { let i = 1; while (x[i] < raw) i++; const t = (raw - x[i - 1]) / (x[i] - x[i - 1]); p = y[i - 1] + t * (y[i] - y[i - 1]); }
  return Math.min(0.9, Math.max(1e-4, p));
}

/**
 * 2+, 3+, 1st-period, first and last goal for a whole board, in place.
 * `dressed(pick)` says whether he's in the projected lineup: first/last goal
 * are races, so his price is his share of the expected goals of the skaters
 * who actually dress — pricing the healthy scratches into the pool would make
 * every price about a fifth too long.
 */
export function goalMarkets(picks, dressed) {
  const mu = (p) => -Math.log(1 - p.p);
  const M = new Map();
  for (const p of picks) if (dressed(p)) M.set(p.gameId, (M.get(p.gameId) || 0) + mu(p));
  for (const p of picks) {
    const m = mu(p), g = M.get(p.gameId) || m;
    p.p2 = +calibrateGoalMarket('p2', 1 - Math.exp(-m) * (1 + m)).toFixed(5);
    p.p3 = +calibrateGoalMarket('p3', 1 - Math.exp(-m) * (1 + m + m * m / 2)).toFixed(6);
    p.pP1 = +calibrateGoalMarket('p1', 1 - Math.exp(-TM.s1 * m)).toFixed(5);
    const share = m / (dressed(p) ? g : g + m) * (1 - Math.exp(-g));
    p.pFirst = +calibrateGoalMarket('first', share).toFixed(5);
    p.pLast = +calibrateGoalMarket('last', share).toFixed(5);   // same race, its own layer: it ran cold where first ran hot
  }
}
export const MARKET_CUTS = TM.cuts;
