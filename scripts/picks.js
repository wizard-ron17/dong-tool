// Ron's Tud Tool — anytime-TD picks.
//
// Scores every skill player on the upcoming slate with the model backtested in
// research/. Training stays in Python; this file only computes features and
// applies the exported coefficients (research/model.json), which is why there
// is no maths here beyond a logistic.
//
// The feature definitions MUST match research/build_dataset.py exactly or the
// coefficients are being applied to something they were not fitted on.
// research/validate_port.py checks that on real historical weeks.
//
// What the model is, and what it is not (see research/README.md):
//   * ~87% of the signal is snap share, and last-3-game snap share beats
//     season-to-date by more than every other feature combined.
//   * defense-allowed, red-zone defense, pace, weather, home/away and blowout
//     risk were all tested and are nulls — implied team total already prices
//     the environment. They are deliberately absent.
//   * teammates newly ruled out is in, because it corrects a stale-role bias
//     on the backups this tool most wants to surface.
//   * td_share_prior is in because everything else measures OPPORTUNITY and
//     nothing measured conversion. See the M8 note in research/backtest.py.

import fs from 'node:fs';
import { REL, fetchText, fetchOptional, parseCsv, num } from './nflverse.js';
import { loadWind } from './wind.js';
import { rushRoom } from './rush-room.js';
import { loadProjections, mixMu, mixTd } from './espn-proj.js';
import { recRoom, tdRoomLift } from './rec-room.js';
import { skillYardsFeatures, qbYardsFeatures, startKeys, scoreMu as ydsMu, quantile as ydsQ, qbRushSums, qbRushScale,
         YARDS_MODEL, thinQuantiles, thinTier, thinOver, qMean, qMedian, THIN_MIN_SNAP, recLow } from './yards.js';
import { kickerFeatures, muFgm, muPat, pOverFgm, pOverPat, pOverPts, contributions as kickParts,
         KICK_LINES, KICKERS_MODEL } from './kickers.js';
import { interceptionFeatures, scoreMu as intMu, pOver as intOver, thinFactor as intThin,
         contributions as intParts, INT_LINES, INTERCEPTIONS_MODEL } from './interceptions.js';
import { completionFeatures, scoreMu as cmpMu, pOver as cmpOver, CMP_LINES,
         COMPLETIONS_MODEL, windFactor as cmpWind, defFactor as cmpDef,
         thinFactor as cmpThin } from './completions.js';
import { receptionFeatures, scoreMu, trackRecord, pOver, LINES as REC_LINES,
         RECEPTION_POS, RECEPTION_MODEL } from './receptions.js';
const DEPTH_MODEL = JSON.parse(fs.readFileSync(new URL('../research/depth_model.json', import.meta.url), 'utf8'));

const POS = ['RB', 'WR', 'TE', 'QB', 'FB'];
// PFR labels some running backs "HB" in some seasons (39 rows in 2025, 41 in
// 2020). Unmapped it silently drops whole seasons for real starters, which is
// worse than it sounds: the player keeps his red-zone history from play-by-play
// while losing the snap games that denominate it. Normalise on the way in.
const POS_ALIAS = { HB: 'RB' };
// snap_counts starts in 2016 and is ~2.4MB a season, so the build loads every
// season: snap_share_prior and snap_last3 reach back as far as a player's
// career does, exactly as research/build_dataset.py does.
const SNAP_FROM = 2016;
// play-by-play is ~90MB a season, so rz_touches_prior is bounded to a 2-season
// window on BOTH sides (build_dataset.py passes window_seasons=2). Bounding it
// also happened to improve the model — recent red-zone usage beats career.
const RZ_SEASONS = 2;
// A passing line is quoted for one QB per team — the guy who actually throws —
// and only when he has enough starts for the shrunk rate to mean anything.
//
// Snap share can't make this call. Every team carries two QBs on the board, and
// snap_last3 doesn't separate them: a backup with thin history falls back to the
// position prior and lands at 0.82, indistinguishable from a starter. Passing
// attempts in the loaded window are the direct measure and can't be faked.
// ── Team snap normalisation ───────────────────────────────────────────────
// snap_last3 is a player's share on the team he last played for. In week 1 that
// is always last season's team, and it stays partly stale until week 4, when the
// last three games are finally all from this season. So every board carries
// players wearing a role they no longer have — Tennessee projecting Ridley,
// Robinson, Ayomanor AND Dike at their old shares, Pittsburgh carrying Dowdle
// and Warren both as the lead back.
//
// The fix is an identity rather than a guess: a team fields exactly five skill
// players and one quarterback on every snap, so those shares MUST sum to 5 and
// 1. Measured over 2016-2025 they do — 4.99 and 1.00, with the skill sum sitting
// between 4.84 and 5.01 at the 10th and 90th percentiles. Scaling a team's
// projections back to that budget claims nothing about who wins a job; it only
// refuses to put more players on the field than football allows.
//
// NOT proportional across the board. A uniform factor cut McCaffrey — the same
// team's lead back for years, whose share is accurate — exactly as hard as three
// imports whose shares belong to three different former teams, and took him from
// 75% to 48%. That is not how a crowded room resolves.
//
// What actually happens is in the data. Rank a team's players within their
// position by snap share and the historical distribution is steeply top-heavy:
// the lead man holds and the tail collapses. So when a room is over-subscribed
// the depth is what gives way, not the starter.
//
//   rank    RB      WR      TE
//     1    0.589   0.818   0.701
//     2    0.311   0.722   0.406
//     3    0.169   0.553   0.222
//     4    0.116   0.308   0.150
//
// RB1 is 3.5x RB3; a proportional cut preserves that ratio when reality does not.
// Each player is therefore blended halfway toward the share his DEPTH RANK
// historically earns, then the residual is scaled to the budget. Half, not all:
// pure rank assignment (w=1.0) throws away his own history and tests worse than
// the blend, so the player's measured share still carries half the weight.
//
// UNCONDITIONAL. The first cut of this table averaged the k-th man's share over
// the team-games where he took a snap, which is the wrong quantity: we apply it
// to the k-th man on the DEPTH CHART, most of whom don't dress. A backup QB
// plays in 22% of team-games, so his 0.240-when-he-plays is 0.053 in
// expectation; the fourth running back's is 0.009, not 0.116. Conditional, the
// table summed to 6.81 against a real budget of 5.99, which meant step 2 took a
// mechanical 14% off every starter to pay for tail players who were never going
// to be on the field. Unconditional it sums to 5.95 and reproduces the identity
// on its own, so the residual scaling is close to a no-op.
const DEPTH_PRIOR = {
  RB: [0.589, 0.306, 0.105, 0.009],
  WR: [0.818, 0.722, 0.552, 0.301, 0.132, 0.018],
  TE: [0.701, 0.404, 0.176, 0.018],
  FB: [0.093],
  QB: [0.949, 0.053],
};
const DEPTH_W = 0.5;
//
// Measured on weeks 1-3, 2016-2025, against the two alternatives:
//
//                      log loss    AUC      ECE
//   raw snap_last3      0.41213   0.7254   0.0138
//   proportional        0.41169   0.7267   0.0099
//   rank-blend 50/50    0.41081   0.7288   0.0054
//
// Better on all three, and the calibration error more than halves. The gain
// looks modest only because that data contains just players who actually
// played; a live board carries the whole roster and starts at 7.04 per team.
const SNAP_BUDGET = { skill: 4.99, qb: 1.0 };
const SKILL_POS = ['RB', 'WR', 'TE', 'FB'];

/**
 * Resolve each team's snap shares against what a real depth chart looks like, so
 * the board can't field more players than exist. Mutates rows in place; returns
 * how far each team was out.
 */
export function normaliseTeamSnaps(rows, depth = new Map()) {
  const groupOf = (pos) => (pos === 'QB' ? 'qb' : SKILL_POS.includes(pos) ? 'skill' : null);
  for (const r of rows) r.row.snap_last3_raw = r.row.snap_last3;

  // Step 1: blend toward the share this player's depth rank historically earns.
  const byTeamPos = new Map();
  for (const r of rows) {
    if (!groupOf(r.position)) continue;
    const k = `${r.team}|${r.position}`;
    (byTeamPos.get(k) ?? byTeamPos.set(k, []).get(k)).push(r);
  }
  const sums = new Map();
  for (const [k, arr] of byTeamPos) {
    const [team, pos] = k.split('|');
    // Order by the PUBLISHED depth chart where there is one, falling back to
    // snap share. Inferring depth from snap history is fine for established
    // players and useless for the case that matters most — every player without
    // NFL history carries the identical position prior, so a room of rookies is
    // a pile of exact ties resolved by roster order. With Seattle's starter on
    // IR that put the actual RB1 third in his own backfield.
    arr.sort((a, b) => {
      const ra = depth.get(a.pid)?.rank ?? Infinity;
      const rb = depth.get(b.pid)?.rank ?? Infinity;
      if (ra !== rb) return ra - rb;
      return b.row.snap_last3 - a.row.snap_last3;
    });
    const prior = DEPTH_PRIOR[pos] ?? [];
    arr.forEach((r, i) => {
      r.depthRank = i + 1;
      // Past the listed depth the prior is whatever the last rung was, decayed —
      // a team's seventh receiver is not a rank-6 receiver.
      const p = prior.length
        ? (prior[i] ?? prior[prior.length - 1] * 0.6 ** (i - prior.length + 1))
        : r.row.snap_last3;
      r.row.snap_last3 = (1 - DEPTH_W) * r.row.snap_last3 + DEPTH_W * p;
    });
    // Sum over the likely ROTATION, not the whole roster. A 25-man skill roster
    // whose members each carry a stale share sums past 10, and spreading the
    // 5-snap budget across players who will never take a snap starves the actual
    // starters — the first cut did exactly that and left the board at 3.36.
    const keep = arr.slice(0, PER_TEAM_POS[pos] ?? 3);
    const kk = `${team}|${groupOf(pos)}`;
    sums.set(kk, (sums.get(kk) ?? 0) + keep.reduce((a, r) => a + r.row.snap_last3, 0));
  }

  // Step 2: scale the residual to the budget. After step 1 this is small, and
  // there is no evidence left about who specifically gives way.
  const scale = new Map();
  for (const [k, total] of sums) {
    const g = k.split('|')[1];
    // Only ever scale DOWN toward the budget from above, or up from a thin
    // board — but never by more than 2x, which would mean the roster data is
    // wrong rather than the shares being crowded.
    const f = total > 0.5 ? SNAP_BUDGET[g] / total : 1;
    scale.set(k, Math.max(0.4, Math.min(2, f)));
  }
  for (const r of rows) {
    const g = groupOf(r.position);
    if (!g) continue;
    const f = scale.get(`${r.team}|${g}`) ?? 1;
    r.row.snap_last3 = r.row.snap_last3 * f;
    r.snapScale = f;
  }
  return scale;
}

const PASS_MIN_STARTS = 3;
// A depth-chart starter with fewer than PASS_MIN_STARTS recent starts is still
// priced — the market quotes him — but his shrunk rate overstates him. On the
// exported passing model, 0-start starters threw 0.899 TDs against 1.246
// projected and 1-2-start starters 1.022 against 1.211, both beyond noise,
// while 3+ is calibrated (1.473 vs 1.504). Ratios relative to the 3+ group.
const PASS_THIN_FACTOR = { 0: (0.899 / 1.246) / (1.504 / 1.473), 1: (1.022 / 1.211) / (1.504 / 1.473),
                           2: (1.022 / 1.211) / (1.504 / 1.473) };
// A Questionable tag is real information the features can't see: snap history
// describes a healthy player. Across 2016-2025 the board's price for a
// Questionable player ran 12% above what he actually did (0.213 priced against
// 0.187 scored) while unlisted players came in at 0.997 — so the model is fine
// and the tag is the gap. Fitted on 2016-2021 at 0.889 and checked on
// 2022-2025, where applying it leaves 0.973 of the way to perfect.
// Out and Doubtful are dropped from the board entirely; this is the middle case.
const QUESTIONABLE_MULT = 0.88;
// Players kept per team, BY POSITION. A flat per-team cap looked reasonable and
// was not: it ranks purely on probability, so a team's fringe receivers can fill
// the board while its starting quarterback falls off the bottom — Lamar Jackson
// vanished from Baltimore behind six WRs priced at 16%. A quarterback is a real
// anytime-TD market whatever his number, so coverage is guaranteed per position
// rather than left to the ranking. Counts track how many of each a team actually
// gives offensive snaps to.
const PER_TEAM_POS = { RB: 4, WR: 6, TE: 3, QB: 2, FB: 1 };
const MODEL = JSON.parse(
  fs.readFileSync(new URL('../research/model.json', import.meta.url), 'utf8'));
// Monotone recalibration of the top end. The raw logistic extrapolates linearly
// in log-odds, but scoring saturates: out of sample it predicted 75% where 60%
// actually happened. Fit on walk-forward out-of-sample predictions in
// research/calibrate.py — see that file for why Platt scaling cannot do this.
const CALIB = JSON.parse(
  fs.readFileSync(new URL('../research/calibration.json', import.meta.url), 'utf8'));
// Per-player birthday scoring record, 2016-2025 — see research/birthday_history.py.
// Precomputed because it needs ten seasons of play-by-play to know who scored,
// which the daily build has no reason to carry.
const BDAY = JSON.parse(
  fs.readFileSync(new URL('../research/birthday_history.json', import.meta.url), 'utf8'));

// ── feature helpers, mirroring research/build_dataset.py ──────────────────

// add_form(): career prior mean shrunk toward the player's previous-season mean,
// falling back to the position prior. k = 2 pseudo-games.
function shrunkPrior(priorSum, priorN, prevSeasonMean, posPrior) {
  const k = MODEL.shrink_k;
  const target = prevSeasonMean != null ? prevSeasonMean : posPrior;
  return (priorSum + k * target) / (priorN + k);
}

// position_prior(): the position's mean over strictly EARLIER seasons, which
// varies by season. Only reached for players with no previous season at all.
function priorFor(kind, position, season) {
  const t = MODEL.position_priors[kind];
  return (t[String(season)] ?? t.default)[position];
}

// add_recency(): mean over the last n games strictly before this one. The window
// deliberately spans the season boundary — that is what carries week 1.
function lastN(values, n) {
  if (!values.length) return null;
  const w = values.slice(-n);
  return w.reduce((a, b) => a + b, 0) / w.length;
}

/**
 * The feature row for one player-game. Exported so research/validate_port.py
 * can check it against build_dataset.py on real historical weeks — the one
 * thing that proves the port applies the coefficients to the same quantities.
 */
export function playerFeatures({ pid, position, season, week, snapLog, rzLog,
                                 tdLog = new Map(), touchLog = new Map(), glLog = new Map(),
                                 impliedTotal, matesOut = 0, newAbsence = 0 }) {
  const before = (s) => s.season < season || (s.season === season && s.week < week);
  const snaps = (snapLog.get(pid) ?? []).filter(before);
  const rz = (rzLog.get(pid) ?? []).filter(before);
  const tdh = (tdLog.get(pid) ?? []).filter(before);
  const tch = (touchLog.get(pid) ?? []).filter(before);
  const glh = (glLog.get(pid) ?? []).filter(before);
  // No history at all (a rookie in week 1) is not a reason to skip a player —
  // build_dataset.py keeps those rows, shrinking them to the position prior,
  // so the model was trained on them and can score them. A rookie RB1 is
  // exactly the kind of pick this tool should be able to make.

  const mean = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  const prevSeason = season - 1;
  const snapVals = snaps.map(s => s.pct);
  // rz_touches_prior is bounded to RZ_SEASONS (build_dataset.py passes
  // window_seasons=2), so its DENOMINATOR has to be bounded the same way —
  // the count of games inside the window, not the whole career.
  const rzFrom = season - RZ_SEASONS + 1;
  const rzGames = snaps.filter(s => s.season >= rzFrom).length;
  // Numerator and denominator must describe the same games. If the snap log has
  // no games in the window, there is no rate to compute, and using the red-zone
  // sum anyway divides by the shrink constant alone — which is how a 26-per-game
  // red-zone rate and a 0.999 probability got produced. Guard it explicitly.
  const rzSum = rzGames
    ? rz.filter(s => s.season >= rzFrom).reduce((a, b) => a + b.rz, 0)
    : 0;
  // td_share is bounded to the same 2-season window as rz_touches
  const tdGames = rzGames;
  const prevGames = snaps.filter(s => s.season === prevSeason).length;
  const prevRzSum = rz.filter(s => s.season === prevSeason)
                      .reduce((a, b) => a + b.rz, 0);

  return {
    position,
    snap_share_prior: shrunkPrior(
      snapVals.reduce((a, b) => a + b, 0), snapVals.length,
      mean(snaps.filter(s => s.season === prevSeason).map(s => s.pct)),
      priorFor('snap_share', position, season)),
    rz_touches_prior: shrunkPrior(
      rzSum, rzGames,
      // the previous-season mean is per GAME PLAYED, and the rz log has no row
      // for a game with zero red-zone touches — so the denominator has to come
      // from the snap log or players with quiet seasons get the wrong prior
      prevGames ? prevRzSum / prevGames : null,
      priorFor('rz_touches', position, season)),
    // td_share_prior: of the touchdowns his team scored, how many were his.
    //
    // Same denominator discipline as rz_touches_prior, and for a sharper
    // reason: the TD log only has a row for a game he SCORED in, so counting
    // its own length would compute "his share in games he scored", which is
    // near 1 for everyone and says nothing. The games played come from the snap
    // log, so a quiet game enters as the zero it is.
    td_share_prior: shrunkPrior(
      tdGames ? tdh.filter(s => s.season >= rzFrom).reduce((a, b) => a + b.share, 0) : 0,
      tdGames,
      prevGames
        ? tdh.filter(s => s.season === prevSeason).reduce((a, b) => a + b.share, 0) / prevGames
        : null,
      priorFor('td_share', position, season)),
    // touches (carries + targets) per game, same 2-season window as red-zone
    // touches — and the same denominator discipline: games come from the snap
    // log, since the touch log has no row for a game he never touched the ball
    touches_prior2: shrunkPrior(
      rzGames ? tch.filter(s => s.season >= rzFrom).reduce((a, b) => a + b.touches, 0) : 0,
      rzGames,
      prevGames ? tch.filter(s => s.season === prevSeason).reduce((a, b) => a + b.touches, 0) / prevGames : null,
      priorFor('touches', position, season)),
    // designed carries inside the 5, same window and denominator as touches
    gl5_prior: shrunkPrior(
      rzGames ? glh.filter(s => s.season >= rzFrom).reduce((a, b) => a + b.gl5, 0) : 0,
      rzGames,
      prevGames ? glh.filter(s => s.season === prevSeason).reduce((a, b) => a + b.gl5, 0) / prevGames : null,
      priorFor('gl5', position, season)),
    // a debut has no window; build_dataset.py fills it with the shrunk prior
    snap_last3: lastN(snapVals, 3) ?? shrunkPrior(
      0, 0, null, priorFor('snap_share', position, season)),
    // touches over his last 3 games played — the games from the snap log, so a
    // game without a touch counts as the zero it is. The touch log only spans
    // the red-zone window, so a player whose last games predate it (a lost
    // season) has no reading and falls back to touches_prior2, as a debut does
    // (filled in by addLogScale, as build_dataset.py fills it).
    touch_last3: (() => {
      const last = snaps.slice(-3);
      if (!last.length || last[0].season < rzFrom) return null;
      return lastN(last.map(s => tch.find(t => t.season === s.season && t.week === s.week)?.touches ?? 0), 3);
    })(),
    implied_total: impliedTotal,
    mates_out: matesOut,
    new_absence: newAbsence,
  };
}

/**
 * The model's two skewed inputs on a log1p scale. Both are heavily right-tailed
 * against a term that is linear in the standardised value, which handed a few
 * extreme players enormous leverage over the fit. The raw columns stay for
 * display — the modal shows touches per game, not a logarithm.
 */
export function addLogScale(row) {
  row.rz_touches_log = Math.log1p(row.rz_touches_prior);
  row.td_share_log = Math.log1p(row.td_share_prior);
  row.touches_log2 = Math.log1p(row.touches_prior2);
  row.touch_last3 ??= row.touches_prior2;
  row.touch_last3_log = Math.log1p(row.touch_last3);
  row.qb_gl5 = row.position === 'QB' ? Math.log1p(row.gl5_prior) : 0;
  return row;
}

/** Linear interpolation along an isotonic step function. */
function interpMap(p, x, y) {
  if (p <= x[0]) return y[0];
  if (p >= x[x.length - 1]) return y[y.length - 1];
  let i = 1;
  while (i < x.length && x[i] < p) i++;
  const t = (p - x[i - 1]) / (x[i] - x[i - 1]);
  return y[i - 1] + t * (y[i] - y[i - 1]);
}
export const calibrate  = (p) => interpMap(p, CALIB.x, CALIB.y);
export const calibrate2 = (p) => interpMap(p, CALIB.x2, CALIB.y2);
export const calibrate3 = (p) => interpMap(p, CALIB.x3, CALIB.y3);
export const calibrate4 = (p) => interpMap(p, CALIB.x4, CALIB.y4);

/**
 * P(>=2 TD | >=1 TD). Modelled as a conditional so P(2+) = P(1+) * this can
 * never exceed P(1+). It is emphatically not a constant — it runs from 8% to
 * 28% across red-zone quintiles, and RB 22.7% vs TE 10.9%.
 */
export function scoreCond2(row) {
  const C = MODEL.cond2;
  let z = C.coef.intercept;
  if (row.position !== MODEL.reference_position) z += C.coef[`pos_${row.position}`] ?? 0;
  for (const f of MODEL.features) {
    const s = C.scale[f];
    z += C.coef[f] * ((row[f] - s.mean) / s.sd);
  }
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
}

export function score(row) {
  const c = MODEL.coef;
  let z = c.intercept;
  if (row.position !== MODEL.reference_position) z += c[`pos_${row.position}`] ?? 0;
  for (const f of MODEL.features) {
    const s = MODEL.scale[f];
    z += c[f] * ((row[f] - s.mean) / s.sd);
  }
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
}

// ── passing TDs ───────────────────────────────────────────────────────────
// A separate model, because the TD model treats a QB as a rusher — his `scored`
// there is a rushing TD, so passing TDs sit outside it entirely.
//
// Three features (research/passing_td.py vetted nine). Vegas's implied team
// total carries almost all of the signal; pass volume and the QB's own TD rate
// add a little; red-zone efficiency, weapon quality, defense and game script add
// NOTHING once the implied total is in. They are reliable traits — weapon
// quality split-halves at r=0.89 — which is exactly why the market has already
// priced them.
const PASS_MODEL = JSON.parse(
  fs.readFileSync(new URL('../research/passing_model.json', import.meta.url), 'utf8'));

/**
 * A QB's shrunk pass volume and pass-TD rate, from his own starts inside the
 * loaded window. Mirrors prior_rate() in research/passing_td.py: k games of
 * league prior mixed in, and the window bounded to what the build actually
 * loads so the served feature IS the trained feature.
 */
/**
 * One starting QB per team: whoever threw the most in the most recent season he
 * appears in, preferring the later season when two QBs split a room. Returns
 * team -> pid.
 */
/** nfl/qb-overrides.json: [{ season, week, team, pid (gsis), why }] — hand-entered late QB news. */
function loadQbOverrides() {
  try { return JSON.parse(fs.readFileSync(new URL('../nfl/qb-overrides.json', import.meta.url), 'utf8')); } catch (e) { return []; }
}
export function passStarters(roster, passLog, season, depth = new Map(), ruledOut = new Set()) {
  // The published depth chart decides the starter when it has one. Last
  // season's attempt volume was the only signal before, and it picks the
  // BACKUP whenever the starter missed last year: week 1 of 2026 priced Joe
  // Flacco for Cincinnati, Marcus Mariota for Washington, Shedeur Sanders for
  // Cleveland, J.J. McCarthy over Kyler Murray in Minnesota and Brady Cook in
  // Miami — five of 31 teams, on both the Completions and Pass TD boards.
  const byDepth = new Map();    // team -> { pid, rank }
  for (const [pid, info] of roster) {
    if (info.position !== 'QB' || ruledOut.has(pid)) continue;   // ruled out: next man up
    const d = depth.get(pid);
    if (!d || d.pos !== 'QB') continue;
    const cur = byDepth.get(info.team);
    if (!cur || d.rank < cur.rank) byDepth.set(info.team, { pid, rank: d.rank });
  }
  const best = new Map();       // team -> { pid, season, att }
  for (const [pid, info] of roster) {
    if (info.position !== 'QB' || ruledOut.has(pid)) continue;
    const log = passLog.get(pid);
    if (!log?.length) continue;
    const last = log[log.length - 1].season;
    if (last < season - 1) continue;               // hasn't thrown recently
    const att = log.filter(g => g.season === last).reduce((a, g) => a + g.att, 0);
    const cur = best.get(info.team);
    if (!cur || last > cur.season || (last === cur.season && att > cur.att))
      best.set(info.team, { pid, season: last, att });
  }
  const out = new Map([...best].map(([t, v]) => [t, v.pid]));
  for (const [t, v] of byDepth) out.set(t, v.pid);      // depth chart wins
  return out;
}

export function passFeatures({ pid, season, week, passLog, impliedTotal }) {
  const P = PASS_MODEL.prior;
  // Strictly before the week being scored. Live this is moot — the pbp for a
  // future week doesn't exist — but updateHistory re-scores past weeks off a
  // fully-populated log, and without the week bound a graded week would be
  // priced with its own result already in the feature.
  const log = (passLog.get(pid) ?? []).filter(
    g => g.season < season || (g.season === season && g.week < week));
  // Only real starts inform the rate — a mop-up drive would drag it down.
  const starts = log.filter(g => g.att >= P.min_att && g.season > season - P.window);
  const n = starts.length;
  const att = starts.reduce((a, g) => a + g.att, 0);
  const ptd = starts.reduce((a, g) => a + g.ptd, 0);
  return {
    implied_total: impliedTotal,
    att_pg: (att + P.k * P.lg_att) / (n + P.k),
    ptd_pg: (ptd + P.k * P.lg_ptd) / (n + P.k),
    starts: n,
  };
}

/** Projected passing TDs — the Poisson mean. */
export function scorePass(row) {
  let z = PASS_MODEL.coef[0];
  PASS_MODEL.features.forEach((f, i) => {
    const s = PASS_MODEL.scale[f];
    z += PASS_MODEL.coef[i + 1] * ((row[f] - s.mean) / s.sd);
  });
  return Math.exp(Math.max(-20, Math.min(20, z)));
}

/** P(X >= need) for Poisson(mu). */
export function poissonAtLeast(mu, need) {
  if (!(mu > 0)) return need <= 0 ? 1 : 0;
  if (need <= 0) return 1;
  let term = Math.exp(-mu), cdf = term;
  for (let i = 1; i <= need - 1; i++) { term = term * mu / i; cdf += term; }
  return Math.min(1, Math.max(0, 1 - cdf));
}

/**
 * Calibrated P(X >= need). Passing TDs are underdispersed (variance 1.33 on a
 * mean 1.45), so raw Poisson puts too much weight in both tails — it
 * under-prices Over 1.5 and over-prices Over 2.5. Each line carries its own
 * isotonic map, which takes ECE on Over 1.5 from 0.028 to 0.013.
 */
export function passProb(mu, need) {
  const c = PASS_MODEL.cal[String(need)];
  const raw = poissonAtLeast(mu, need);
  return c ? interpMap(raw, c.x, c.y) : raw;
}
export const PASS_LINES = PASS_MODEL.lines;

// ── data loading ──────────────────────────────────────────────────────────

/**
 * One pass over players.csv for everything it holds: the pfr -> gsis crosswalk
 * and birth dates. weekly_rosters looks like it would do the crosswalk but its
 * pfr_id is null ~36% of the time, and the players it misses skew to low snap
 * share — exactly the low-probability rows, so dropping them silently inflates
 * the base rate.
 */
export async function loadPlayers() {
  const { idx, rows } = parseCsv(await fetchText(`${REL}/players/players.csv`));
  const xwalk = new Map(), birth = new Map(), shot = new Map();
  // ESPN's ids, for grading games off ESPN box scores the night they finish;
  // name|team is the fallback for the handful players.csv has no espn_id for.
  const espn = new Map(), nameTeam = new Map();
  for (const r of rows) {
    const g = r[idx.gsis_id], p = r[idx.pfr_id];
    if (g && p && !xwalk.has(p)) xwalk.set(p, g);
    if (g && r[idx.espn_id]) espn.set(String(r[idx.espn_id]), g);
    if (g && r[idx.display_name] && r[idx.latest_team]) nameTeam.set(`${r[idx.display_name].toLowerCase()}|${r[idx.latest_team]}`, g);
    if (g && r[idx.birth_date]) birth.set(g, r[idx.birth_date]);
    // Headshots ride along on a file we already download. The season stats feed
    // only has one for a player who took a snap last year, which left every
    // rookie and every pocket QB faceless on the board; this covers 437 of 480.
    if (g && r[idx.headshot]) shot.set(g, r[idx.headshot]);
  }
  return { xwalk, birth, shot, espn, nameTeam };
}
export async function loadCrosswalk() { return (await loadPlayers()).xwalk; }

/** Per-player game log of offensive snap share, oldest first, across seasons. */
export async function loadSnapLog(seasons, xwalk) {
  const log = new Map();          // pid -> [{season, week, pct, team}]
  for (const y of seasons) {
    const txt = await fetchOptional(`${REL}/snap_counts/snap_counts_${y}.csv`);
    if (!txt) { console.log(`  snap_counts ${y}: not published yet`); continue; }
    const { idx, rows } = parseCsv(txt);
    let n = 0;
    for (const r of rows) {
      const pos = POS_ALIAS[r[idx.position]] ?? r[idx.position];
      if (!POS.includes(pos)) continue;
      if (!(num(r[idx.offense_snaps]) > 0)) continue;
      const pid = xwalk.get(r[idx.pfr_player_id]);
      if (!pid) continue;
      (log.get(pid) ?? log.set(pid, []).get(pid)).push({
        season: y, week: +r[idx.week], pct: num(r[idx.offense_pct]) || 0,
        team: r[idx.team], position: pos,
      });
      n++;
    }
    console.log(`  snap_counts ${y}: ${n} player-games`);
  }
  for (const v of log.values())
    v.sort((a, b) => a.season - b.season || a.week - b.week);
  return log;
}

/** Per-player red-zone touches per game, from play-by-play. */
/**
 * Both play-by-play-derived logs in ONE pass over each season's file:
 *   rzLog   pid -> [{season, week, rz}]    red-zone touches (rush + target)
 *   passLog pid -> [{season, week, att, ptd}]  a QB's own throwing line
 *
 * Combined deliberately: play_by_play_YYYY.csv is ~90 MB, and the passing-TD
 * market needs the same file the red-zone feature already downloads. Two
 * loaders would double the build's network cost for no reason.
 */
export async function loadPbpLogs(seasons) {
  const rzLog = new Map(), passLog = new Map(), tdLog = new Map(), touchLog = new Map();
  const glLog = new Map();      // pid -> [{season, week, gl5}] designed carries inside the 5
  const recLog = new Map(), teamPassLog = new Map();
  const retAgg = new Map();     // `${pid}|${team}` -> return counts, both seasons
  const windLog = new Map();    // `${team}|${season}|${week}` -> wind mph as played
  const runDef = new Map();     // defteam -> [{season, week, yds}] rushing yards allowed
  const defLog = new Map();     // defteam -> [{season, week, att, cmp}] faced
  const rushLog = new Map();    // pid -> [{season, week, car, yds, team}]
  const kickLog = new Map();    // kicker pid -> [{season, week, team, name, fga, fgm, fga50, fgm50, long, pata, patm}]
  const tempLog = new Map();    // `${team}|${season}|${week}` -> temperature F as played (blank indoors)
  for (const y of seasons) {
    const txt = await fetchOptional(`${REL}/pbp/play_by_play_${y}.csv`);
    if (!txt) { console.log(`  pbp ${y}: not published yet`); continue; }
    const { idx, rows } = parseCsv(txt);
    const per = new Map();        // `${pid}|${week}` -> rz touches
    const tch = new Map();        // `${pid}|${week}` -> touches (carries + targets)
    const gl = new Map();         // `${pid}|${week}` -> designed carries inside the 5
    const qb  = new Map();        // `${pid}|${week}` -> { att, ptd, cmp, team }
    const dfPass = new Map();     // `${defteam}|${week}` -> { att, cmp } faced
    const ru = new Map();         // `${pid}|${week}` -> { car, yds, team }
    const runD = new Map();       // `${defteam}|${week}` -> rushing yards allowed
    const kw = new Map();         // `${kicker}|${week}` -> kicking line
    const td  = new Map();        // `${pid}|${week}` -> { n, team }
    const rc  = new Map();        // `${pid}|${week}` -> { rec, tgt, air, n, team }
    const tmPass = new Map();     // `${team}|${week}` -> pass attempts
    const tmTgt  = new Map();     // `${team}|${week}` -> targets
    const tmTd = new Map();       // `${team}|${week}` -> team offensive TDs
    for (const r of rows) {
      const isPass = r[idx.pass_attempt] === '1';
      // Passing line: every attempt by the passer, and the TDs among them.
      // Sacks carry pass_attempt 0 in nflverse, so they correctly don't count
      // as attempts here — same as the Python that trained the model.
      // Actual wind as played, so the results replay can grade the wind feature
      // instead of assuming every historical game was calm. roof is not in the
      // pbp columns we parse, but nflverse leaves wind blank for indoor games,
      // which is the same thing for this purpose.
      if (r[idx.posteam]) {
        const wk2 = `${r[idx.posteam]}|${y}|${r[idx.week]}`;
        if (!windLog.has(wk2)) {
          const w2 = num(r[idx.wind]);
          if (w2 != null) windLog.set(wk2, w2);
        }
        if (!tempLog.has(wk2)) {
          const t2 = num(r[idx.temp]);
          if (t2 != null) tempLog.set(wk2, t2);
        }
      }
      // Kicking, for the Kickers board's season lines (display only — a
      // kicker's accuracy is noise and is not in the price)
      {
        const isFg = r[idx.field_goal_attempt] === '1', isXp = r[idx.extra_point_attempt] === '1';
        const kid = r[idx.kicker_player_id];
        if ((isFg || isXp) && kid) {
          const k = `${kid}|${r[idx.week]}`;
          const e = kw.get(k) ?? { team: r[idx.posteam], name: r[idx.kicker_player_name] || '', fga: 0, fgm: 0, fga50: 0, fgm50: 0, long: 0, pata: 0, patm: 0 };
          if (isFg) {
            const dist = num(r[idx.kick_distance]) ?? 0, made = r[idx.field_goal_result] === 'made';
            e.fga++; if (dist >= 50) e.fga50++;
            if (made) { e.fgm++; if (dist >= 50) e.fgm50++; e.long = Math.max(e.long, dist); }
          } else {
            e.pata++; if (r[idx.extra_point_result] === 'good') e.patm++;
          }
          kw.set(k, e);
        }
      }
      // Returns. Kept per (pid, TEAM) rather than per pid: a returner who
      // changed teams would otherwise have last season's returns divided by his
      // new team's total, which is not a share of anything.
      {
        const isPunt = r[idx.punt_attempt] === '1', isKick = r[idx.kickoff_attempt] === '1';
        if (isPunt || isKick) {
          const rp = isPunt ? r[idx.punt_returner_player_id] : r[idx.kickoff_returner_player_id];
          // return_team is authoritative for both; posteam means the punting
          // side on a punt and the RECEIVING side on a kickoff.
          const rt = r[idx.return_team];
          if (rp && rt) {
            const k = `${rp}|${rt}`;
            const a = retAgg.get(k) ?? {
              pid: rp, team: rt, pr: 0, kr: 0, prTd: 0, krTd: 0, games: new Set(),
              name: (isPunt ? r[idx.punt_returner_player_name] : r[idx.kickoff_returner_player_name]) || '',
              last: 0,
            };
            a.games.add(r[idx.game_id]);
            a.last = Math.max(a.last, y);
            const td = r[idx.return_touchdown] === '1';
            if (isPunt) { a.pr++; if (td) a.prTd++; } else { a.kr++; if (td) a.krTd++; }
            retAgg.set(k, a);
          }
        }
      }
      // Receptions. Targets are pass attempts with a named receiver; team pass
      // volume counts every attempt, since an unaimed throwaway still consumed
      // a pass play.
      if (isPass && r[idx.posteam]) {
        const tk = `${r[idx.posteam]}|${r[idx.week]}`;
        tmPass.set(tk, (tmPass.get(tk) ?? 0) + 1);
        if (r[idx.receiver_player_id]) {
          tmTgt.set(tk, (tmTgt.get(tk) ?? 0) + 1);
          const k = `${r[idx.receiver_player_id]}|${r[idx.week]}`;
          const e = rc.get(k) ?? { rec: 0, tgt: 0, air: 0, n: 0, yds: 0, team: r[idx.posteam] };
          e.tgt += 1;
          if (r[idx.complete_pass] === '1') e.rec += 1;
          e.yds += num(r[idx.receiving_yards]) || 0;
          const ay = num(r[idx.air_yards]);
          if (ay != null) { e.air += ay; e.n += 1; }
          rc.set(k, e);
        }
      }
      if (isPass && r[idx.passer_player_id]) {
        const k = `${r[idx.passer_player_id]}|${r[idx.week]}`;
        const e = qb.get(k) ?? { att: 0, ptd: 0, cmp: 0, int: 0, bad: 0, pyds: 0, team: r[idx.posteam], name: r[idx.passer_player_name] || '' };
        e.att += 1;
        e.pyds += num(r[idx.passing_yards]) || 0;
        if (r[idx.pass_touchdown] === '1') e.ptd += 1;
        if (r[idx.complete_pass] === '1') e.cmp += 1;
        const intercepted = r[idx.interception] === '1';
        if (intercepted) e.int += 1;
        // a "bad ball": intercepted or broken up — nflverse records a pass
        // defensed on every interception, so this one column counts both
        if (r[idx.pass_defense_1_player_id]) e.bad += 1;
        qb.set(k, e);
        // pass defense faced: every attempt against this defense, any passer —
        // the Completions board's opponent term
        if (r[idx.defteam]) {
          const dk = `${r[idx.defteam]}|${r[idx.week]}`;
          const de = dfPass.get(dk) ?? { att: 0, cmp: 0, int: 0 };
          de.att += 1; if (r[idx.complete_pass] === '1') de.cmp += 1;
          if (intercepted) de.int += 1;
          dfPass.set(dk, de);
        }
      }
      // Rushing, for the Yards board: every rush attempt, scrambles and kneels
      // included — the same rows research/yards.py sums, and how official
      // rushing yards are kept.
      if (r[idx.rush_attempt] === '1' && r[idx.rusher_player_id]) {
        const k = `${r[idx.rusher_player_id]}|${r[idx.week]}`;
        const e = ru.get(k) ?? { car: 0, yds: 0, cy: 0, team: r[idx.posteam] }, ry = num(r[idx.rushing_yards]) || 0;
        e.car += 1; e.yds += ry; e.cy += Math.min(12, Math.max(-3, ry));   // cy: each run capped, for his yards a carry (rush-room.js)
        if (r[idx.defteam]) runD.set(`${r[idx.defteam]}|${r[idx.week]}`, (runD.get(`${r[idx.defteam]}|${r[idx.week]}`) ?? 0) + ry);
        ru.set(k, e);
      }
      // Offensive touchdowns, for td_share. build_dataset.py credits a passing
      // TD to the RECEIVER via td_player_id and never to the passer, so a
      // quarterback's throwing scores correctly stay out of the anytime market.
      if ((r[idx.rush_touchdown] === '1' || r[idx.pass_touchdown] === '1')
          && r[idx.td_player_id]) {
        const k = `${r[idx.td_player_id]}|${r[idx.week]}`;
        const e = td.get(k) ?? { n: 0, team: r[idx.posteam] };
        e.n += 1;
        td.set(k, e);
        if (r[idx.posteam]) {
          const tk = `${r[idx.posteam]}|${r[idx.week]}`;
          tmTd.set(tk, (tmTd.get(tk) ?? 0) + 1);
        }
      }
      const ids = [];
      if (r[idx.rush_attempt] === '1' && r[idx.rusher_player_id]) ids.push(r[idx.rusher_player_id]);
      if (isPass && r[idx.receiver_player_id]) ids.push(r[idx.receiver_player_id]);
      // every touch, then the red-zone subset (build_dataset.py counts both off
      // the same rows: a carry or a target, rz when yardline_100 <= 20)
      for (const pid of ids) {
        const k = `${pid}|${r[idx.week]}`;
        tch.set(k, (tch.get(k) ?? 0) + 1);
      }
      const yl = num(r[idx.yardline_100]);
      // a called run at the goal line — not a scramble, not a kneel
      // (build_dataset.py's gl5; the model reads it for quarterbacks only)
      if (r[idx.rush_attempt] === '1' && r[idx.rusher_player_id] && yl != null && yl <= 5
          && r[idx.qb_scramble] !== '1' && r[idx.qb_kneel] !== '1') {
        const k = `${r[idx.rusher_player_id]}|${r[idx.week]}`;
        gl.set(k, (gl.get(k) ?? 0) + 1);
      }
      if (yl == null || yl > 20) continue;
      for (const pid of ids) {
        const k = `${pid}|${r[idx.week]}`;
        per.set(k, (per.get(k) ?? 0) + 1);
      }
    }
    for (const [k, rz] of per) {
      const [pid, wk] = k.split('|');
      (rzLog.get(pid) ?? rzLog.set(pid, []).get(pid)).push({ season: y, week: +wk, rz });
    }
    for (const [k, n] of tch) {
      const [pid, wk] = k.split('|');
      (touchLog.get(pid) ?? touchLog.set(pid, []).get(pid)).push({ season: y, week: +wk, touches: n });
    }
    for (const [k, n] of gl) {
      const [pid, wk] = k.split('|');
      (glLog.get(pid) ?? glLog.set(pid, []).get(pid)).push({ season: y, week: +wk, gl5: n });
    }
    for (const [k, v] of qb) {
      const [pid, wk] = k.split('|');
      (passLog.get(pid) ?? passLog.set(pid, []).get(pid))
        .push({ season: y, week: +wk, att: v.att, ptd: v.ptd, cmp: v.cmp, int: v.int, bad: v.bad, pyds: v.pyds, team: v.team, name: v.name });
    }
    for (const [k, v] of kw) {
      const [pid, wk] = k.split('|');
      (kickLog.get(pid) ?? kickLog.set(pid, []).get(pid)).push({ season: y, week: +wk, ...v });
    }
    for (const [k, v] of ru) {
      const [pid, wk] = k.split('|');
      (rushLog.get(pid) ?? rushLog.set(pid, []).get(pid)).push({ season: y, week: +wk, car: v.car, yds: v.yds, cy: v.cy, team: v.team });
    }
    for (const [k, v] of runD) {
      const [dt, wk] = k.split('|');
      (runDef.get(dt) ?? runDef.set(dt, []).get(dt)).push({ season: y, week: +wk, yds: v });
    }
    for (const [k, v] of dfPass) {
      const [dt, wk] = k.split('|');
      (defLog.get(dt) ?? defLog.set(dt, []).get(dt)).push({ season: y, week: +wk, att: v.att, cmp: v.cmp, int: v.int });
    }
    for (const [k, v] of tmPass) {
      const [team, wk] = k.split('|');
      teamPassLog.set(`${team}|${y}|${+wk}`, v);
    }
    for (const [k, v] of rc) {
      const [pid, wk] = k.split('|');
      const tt = tmTgt.get(`${v.team}|${wk}`) ?? 0;
      (recLog.get(pid) ?? recLog.set(pid, []).get(pid)).push({
        season: y, week: +wk, team: v.team, rec: v.rec, tgt: v.tgt, yds: v.yds,
        air: v.n ? v.air / v.n : null,
        share: tt > 0 ? v.tgt / tt : 0,
      });
    }
    // td_share needs the player's TDs over his team's, so it can only be
    // resolved once the whole season's team totals are known.
    for (const [k, v] of td) {
      const [pid, wk] = k.split('|');
      const tot = v.team ? (tmTd.get(`${v.team}|${wk}`) ?? 0) : 0;
      (tdLog.get(pid) ?? tdLog.set(pid, []).get(pid))
        .push({ season: y, week: +wk, share: tot > 0 ? v.n / tot : 0 });
    }
  }
  const bySeasonWeek = (a, b) => a.season - b.season || a.week - b.week;
  for (const v of rzLog.values()) v.sort(bySeasonWeek);
  for (const v of passLog.values()) v.sort(bySeasonWeek);
  for (const v of tdLog.values()) v.sort(bySeasonWeek);
  for (const v of recLog.values()) v.sort(bySeasonWeek);
  for (const v of defLog.values()) v.sort(bySeasonWeek);
  for (const v of rushLog.values()) v.sort(bySeasonWeek);
  return { rzLog, passLog, tdLog, recLog, teamPassLog, retAgg, windLog, defLog, rushLog, kickLog, tempLog, touchLog, glLog, runDef };
}

/** Back-compat wrapper — dump-features.js only wants the red-zone half. */
export async function loadRzLog(seasons) {
  return (await loadPbpLogs(seasons)).rzLog;
}

/** Current team + position for every rostered skill player. */
/** The latest published weekly roster, or week `week`'s (a replay of a past week reads that week's actives). */
async function loadRoster(season, week) {
  const txt = await fetchOptional(`${REL}/weekly_rosters/roster_weekly_${season}.csv`);
  if (!txt) return new Map();
  const { idx, rows } = parseCsv(txt);
  const m = new Map();
  let maxWeek = 0;
  for (const r of rows) maxWeek = Math.max(maxWeek, +r[idx.week] || 0);
  if (week != null && rows.some(r => +r[idx.week] === week)) maxWeek = week;
  // ACT only. The feed carries the whole transaction record for the week, and
  // taking every row put 180 of 480 players on the board who could not play:
  // 66 outright CUT, 31 on RES (Charbonnet was the top Seattle pick while on
  // IR), 80 on the DEV practice squad, plus retired and exempt. They held 30%
  // of the board's probability, and once snaps are normalised to a team budget
  // they don't just sit there harmlessly — they take snap share off the players
  // who are actually playing, which is what made every real price too long.
  //
  // ACT = active roster. DEV can be elevated on game day but is a coin flip on
  // a 37% position prior, which costs more than it can add.
  let kept = 0;
  for (const r of rows) {
    if (+r[idx.week] !== maxWeek) continue;          // latest published roster
    const rpos = POS_ALIAS[r[idx.position]] ?? r[idx.position];
    if (!POS.includes(rpos)) continue;
    const pid = r[idx.gsis_id];
    if (!pid) continue;
    if (idx.status != null && r[idx.status] !== 'ACT') continue;
    kept++;
    m.set(pid, { team: r[idx.team], position: rpos, name: r[idx.full_name] });
  }
  // A feed without the column, or a season where it is unpopulated, must not
  // silently empty the board — fall back to unfiltered rather than ship nothing.
  if (!kept) {
    console.log('  roster: no ACT rows, falling back to unfiltered');
    for (const r of rows) {
      if (+r[idx.week] !== maxWeek) continue;
      const rpos = POS_ALIAS[r[idx.position]] ?? r[idx.position];
      if (!POS.includes(rpos)) continue;
      if (!r[idx.gsis_id]) continue;
      m.set(r[idx.gsis_id], { team: r[idx.team], position: rpos, name: r[idx.full_name] });
    }
  }
  console.log(`  roster ${season}: ${m.size} active skill players`);
  return m;
}

/**
 * Published depth chart -> `pid -> rank within his team and position`.
 *
 * The rank-blend needs to know who the lead man in a room IS, and it was
 * inferring that from snap history. That works for established players and
 * fails completely for the ones it matters most for: every player without NFL
 * history gets the same position prior, so a room of rookies is a pile of exact
 * ties broken by roster order. Seattle's backfield behind an injured starter
 * came out in arbitrary order, with the actual RB1 third.
 *
 * pos_rank is already per-position depth within a team, so it is used directly.
 */
/** The published depth chart: the newest snapshot, or the newest on or before `asOf` (a replay of a past week
 *  must not see a chart published after it). */
async function loadDepthChart(season, asOf) {
  const byId = new Map();
  const txt = await fetchOptional(`${REL}/depth_charts/depth_charts_${season}.csv`);
  if (!txt) { console.log('  depth chart: not published'); byId.kickers = new Map(); return byId; }
  const { idx, rows } = parseCsv(txt);
  if (idx.pos_rank == null || idx.dt == null) return byId;
  let latest = '';
  for (const r of rows) if (r[idx.dt] > latest && (!asOf || r[idx.dt].slice(0, 10) <= asOf)) latest = r[idx.dt];
  byId.kickers = new Map();     // team -> [{pid, name, rank}], for the Kickers board
  for (const r of rows) {
    if (r[idx.dt] !== latest) continue;
    if (r[idx.pos_abb] === 'PK' && r[idx.gsis_id] && +r[idx.pos_rank]) {
      const arr = byId.kickers.get(r[idx.team]) ?? byId.kickers.set(r[idx.team], []).get(r[idx.team]);
      if (!arr.some(x => x.pid === r[idx.gsis_id])) arr.push({ pid: r[idx.gsis_id], name: r[idx.player_name], rank: +r[idx.pos_rank] });
    }
    const pid = r[idx.gsis_id];
    const rank = +r[idx.pos_rank];
    if (!pid || !rank) continue;
    const pos = POS_ALIAS[r[idx.pos_abb]] ?? r[idx.pos_abb];
    if (!POS.includes(pos)) continue;
    // A player can appear in several personnel groupings; keep his best rank.
    const cur = byId.get(pid);
    if (!cur || rank < cur.rank) byId.set(pid, { rank, pos });
  }
  console.log(`  depth chart ${latest.slice(0, 10)}: ${byId.size} ranked players`);
  return byId;
}

/**
 * Same-position teammates ruled Out/Doubtful, keyed by team|position|week for
 * the whole season, plus who is ruled out in the target week.
 *
 * Keyed by week rather than just "this week and last" because new_absence
 * compares against the player's PREVIOUS APPEARANCE, which build_dataset.py
 * gets from a groupby-shift. A bye or a missed game makes that not week-1.
 */
export async function loadInjuries(season, week) {
  const byWeek = new Map();       // `${team}|${pos}|${week}` -> n
  const outIds = new Set();
  const txt = await fetchOptional(`${REL}/injuries/injuries_${season}.csv`);
  // Every early return has to carry the same shape as the happy path: an
  // omitted `questionable` here read as undefined at the call site and threw,
  // which the build's try/catch turned into a silently empty board.
  const questionable = new Set();
  if (!txt) { console.log(`  injuries ${season}: not published yet`); return { byWeek, outIds, questionable }; }
  const { idx, rows } = parseCsv(txt);
  for (const r of rows) {
    const st = r[idx.report_status];
    const wk = +r[idx.week];
    // Questionable players still play, so they stay on the board — but they
    // don't play the same. See QUESTIONABLE_MULT.
    if (st === 'Questionable') {
      if (wk === week && r[idx.gsis_id]) questionable.add(r[idx.gsis_id]);
      continue;
    }
    if (st !== 'Out' && st !== 'Doubtful') continue;
    const k = `${r[idx.team]}|${r[idx.position]}|${wk}`;
    byWeek.set(k, (byWeek.get(k) ?? 0) + 1);
    if (wk === week && r[idx.gsis_id]) outIds.add(r[idx.gsis_id]);
  }
  return { byWeek, outIds, questionable };
}

/**
 * ESPN's live injury report, for the statuses nflverse's injuries file is too
 * late to carry. nflverse publishes a week's official report after the fact:
 * every TNF build of 2026 week 4 priced Rico Dowdle (ruled Out Wednesday,
 * inactive Thursday) because his week-4 row only landed the next morning, and
 * his snaps never went back to the backs who played. ESPN has the report as it
 * is issued, game-day inactives included. [{ pid, status, ret }] (ret = the
 * expected return date, YYYY-MM-DD, or null). No User-Agent: ESPN 403s a custom one.
 */
export async function loadEspnInjuries(espnToGsis) {
  try {
    const r = await fetch('https://site.api.espn.com/apis/site/v2/sports/football/nfl/injuries');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const out = [];
    for (const grp of (await r.json()).injuries || []) for (const x of grp.injuries || []) {
      const a = x.athlete || {}, h = (a.links || []).map(l => l.href || '').find(u => /\/id\/\d+/.test(u));
      const pid = espnToGsis.get(h ? h.match(/\/id\/(\d+)/)[1] : String(a.id || ''));
      if (pid && x.status) out.push({ pid, status: String(x.status), ret: x.details?.returnDate || null });
    }
    console.log(`  ESPN injury report: ${out.length} players matched`);
    return out;
  } catch (e) { console.warn('  ESPN injury report unavailable:', e.message); return []; }
}

/**
 * Fold ESPN's live statuses into the week's injury sets, in place. For the
 * team's game this week:
 *   Out           out, unless ESPN expects him back by this game (a stale
 *                 entry from last week: his return date is this game day)
 *   Doubtful      out (as the official report is used everywhere here)
 *   IR, PUP, NFI, suspended   out
 *   Questionable  shaded, if it's for this game (return date on or after it)
 * Only Out and Doubtful add to mates_out, as in training: IR players never
 * appear on the weekly report.
 */
export function mergeEspnInjuries({ live, roster, gameDay, week, byWeek, outIds, questionable }) {
  let out = 0, q = 0;
  for (const x of live) {
    const info = roster.get(x.pid); if (!info) continue;
    const day = gameDay.get(info.team); if (!day) continue;
    const st = x.status.toLowerCase(), ret = x.ret ? x.ret.slice(0, 10) : null;
    const reportOut = st === 'doubtful' || (st === 'out' && (!ret || ret > day));
    const longOut = /injured reserve|physically unable|suspension|non-football/.test(st);
    if (reportOut || longOut) {
      if (outIds.has(x.pid)) continue;
      outIds.add(x.pid); questionable.delete(x.pid); out++;
      if (reportOut) { const k = `${info.team}|${info.position}|${week}`; byWeek.set(k, (byWeek.get(k) ?? 0) + 1); }
    } else if (st === 'questionable' && (!ret || ret >= day) && !outIds.has(x.pid) && !questionable.has(x.pid)) { questionable.add(x.pid); q++; }
  }
  console.log(`  ESPN injury report: +${out} out, +${q} questionable beyond nflverse's`);
}

/**
 * mates_out for this week, and whether that is an increase on what it was at
 * the player's previous appearance this season (new_absence).
 */
export function absenceFeatures({ byWeek, snapLog, pid, team, position, season, week }) {
  const now = byWeek.get(`${team}|${position}|${week}`) ?? 0;
  const earlier = (snapLog.get(pid) ?? [])
    .filter(s => s.season === season && s.week < week);
  // First game of the season has nothing to compare against. build_dataset.py
  // gets NaN from its groupby-shift and fills it with 0, so any absence in
  // place that week counts as new — match that rather than suppressing it.
  const last = earlier[earlier.length - 1];
  const before = last
    ? (byWeek.get(`${last.team}|${last.position}|${last.week}`) ?? 0)
    : 0;
  return { matesOut: now, newAbsence: now > before && now > 0 ? 1 : 0 };
}

/**
 * Games a player left hurt, taken out of his snap log: under half his usual snaps (his last four), then he missed his
 * team's next game. Every role and usage average reads the snap log as "games played", so one of these counted as a full
 * game with next to no work: for his next three games such players caught 1.12-1.24x what we said (2023-26 replays, 12/28;
 * the 2026 lines it moves: log loss .7001 -> .6872, close .6883). Receptions only: on yards and rushing it overshot, and
 * anytime TD got no better.
 * Known only once the next game has been missed, so nothing from the target week on is read.
 */
export function dropLeftHurt(snapLog, season, week) {
  const before = (g) => g.season < season || (g.season === season && g.week < week);
  const weeks = new Map(), out = new Map(); let n = 0;
  for (const l of snapLog.values()) for (const g of l) if (before(g)) { const k = `${g.team}|${g.season}`; (weeks.get(k) ?? weeks.set(k, new Set()).get(k)).add(g.week); }
  for (const [pid, l] of snapLog) {
    const on = new Set(l.map(g => `${g.season}|${g.week}`));
    const keep = l.filter((g, i) => {
      if (!SKILL_POS.includes(g.position) || !before(g) || i < 2) return true;
      const p = l.slice(Math.max(0, i - 4), i), usual = p.reduce((a, x) => a + x.pct, 0) / p.length;
      if (!(usual >= 0.3 && g.pct < 0.5 * usual)) return true;
      const next = Math.min(...[...(weeks.get(`${g.team}|${g.season}`) ?? [])].filter(w => w > g.week));
      return !Number.isFinite(next) || on.has(`${g.season}|${next}`);
    });
    n += l.length - keep.length; out.set(pid, keep);
  }
  return { log: out, n };
}

// ── main ──────────────────────────────────────────────────────────────────

/**
 * @param schedule  the parsed upcoming-season schedule (needs week/total/spread)
 * @param target    {season, week} to score; defaults to the next unplayed week
 */
export async function buildPicks({ schedule, historySeason, upcomingSeason, target, scheduleAll = [], roleUp = 0.5, roomX = 1, rushX = 1, recX = 1, hurtX = 1, tdX = 1, proj = null }) {
  const snapSeasons = [];
  for (let y = SNAP_FROM; y <= upcomingSeason; y++) snapSeasons.push(y);
  const rzSeasons = [];
  for (let y = upcomingSeason - RZ_SEASONS + 1; y <= upcomingSeason; y++) rzSeasons.push(y);

  // Which week are we picking? The earliest week with games that have a line
  // and no final score. Books post lines ~1-2 weeks out, so anything further
  // has no implied total and cannot be scored.
  let week = target?.week;
  if (week == null) {
    const open = schedule
      .filter(g => g.homeScore == null && g.total != null)
      .sort((a, b) => a.week - b.week);
    if (!open.length) { console.log('  no upcoming games with lines — no picks'); return null; }
    week = open[0].week;
  }
  const season = target?.season ?? upcomingSeason;
  const games = schedule.filter(g => g.week === week && g.total != null);
  console.log(`Picks: scoring ${season} week ${week} (${games.length} games)…`);

  const { xwalk, birth, shot, espn } = await loadPlayers();
  const snapLog = await loadSnapLog(snapSeasons, xwalk);
  const hurt = hurtX ? dropLeftHurt(snapLog, season, week) : { log: snapLog, n: 0 };   // receptions only, see dropLeftHurt
  console.log(`  left hurt: ${hurt.n} games out of the receptions averages`);
  const { rzLog, passLog, tdLog, recLog, teamPassLog, retAgg, windLog, defLog, rushLog, kickLog, touchLog, glLog, runDef } = await loadPbpLogs(rzSeasons);
  const roster = await loadRoster(upcomingSeason, target ? week : undefined);
  // a past week (target) sees the chart as it stood the day before its first game
  const depthAsOf = target ? (() => { const d0 = games.map(g => g.gameday).filter(Boolean).sort()[0];
    return d0 ? new Date(Date.parse(d0) - 864e5).toISOString().slice(0, 10) : undefined; })() : undefined;
  const depth = await loadDepthChart(upcomingSeason, depthAsOf);
  // ESPN's projections for the week, mixed into ours at the end of each board (espn-proj.js). A replay of a past week passes its own.
  const byName = new Map(); for (const [pid, i] of roster) { const k = i.name?.toLowerCase(); if (k) byName.set(k, byName.has(k) ? null : pid); }
  if (!proj && !target) proj = await loadProjections({ season, week, toPid: (id, name) => espn.get(id) ?? byName.get(name?.toLowerCase()) ?? null });
  if (!proj) console.log(target ? '  ESPN projections: none passed, our own numbers only' : '::warning::ESPN projections unavailable: NFL priced on our own numbers only');
  const mixed = { on: !!proj, n: 0, of: 0 }, prOf = (pid) => { mixed.of++; const x = proj?.get(pid); if (x) mixed.n++; return x; };
  const { byWeek, outIds, questionable = new Set() } = await loadInjuries(season, week);
  {
    const gameDay = new Map();
    for (const g of games) { gameDay.set(g.home, g.gameday); gameDay.set(g.away, g.gameday); }
    // live statuses only make sense for the week being played next
    if (season === upcomingSeason && !target?.week) mergeEspnInjuries({ live: await loadEspnInjuries(espn), roster, gameDay, week, byWeek, outIds, questionable });
  }

  // Position priors for the shrinkage fallback come from the trained model, so
  // this build does not need all ten seasons loaded to reproduce add_form().
  const teamsInPlay = new Map();
  for (const g of games) {
    const half = g.total / 2, edge = (g.spread ?? 0) / 2;
    // fav: points the team is favoured by — nfldata's spread_line is home minus away
    teamsInPlay.set(g.home, { opp: g.away, implied: half + edge, gameId: g.gameId, home: 1, fav: g.spread ?? 0 });
    teamsInPlay.set(g.away, { opp: g.home, implied: half - edge, gameId: g.gameId, home: 0, fav: -(g.spread ?? 0) });
  }

  const starterQb = passStarters(roster, passLog, season, depth, outIds);
  // How each starter was decided, for the boards' QB tag: the depth chart's
  // own QB1 (projected), the next man up for a QB1 ruled out, or a hand override.
  const depthQb = passStarters(roster, passLog, season, depth);
  const qbStatus = {};
  for (const [team, pid] of starterQb) {
    const qb1 = depthQb.get(team);
    qbStatus[team] = qb1 && qb1 !== pid && outIds.has(qb1)
      ? { pid, how: 'injury', note: `${roster.get(qb1)?.name ?? 'The starter'} is out` }
      : { pid, how: 'depth' };
  }
  // Late QB news no feed carries: a healthy backup benched for the third
  // stringer (CHI wk 3 2026: Bagent "Questionable"/Active, Keenum starting on
  // Glazer's report — the depth chart and ESPN still listed Bagent 2nd). The
  // override names the starter for one season + week, so it lapses by itself.
  for (const o of loadQbOverrides()) {
    if (o.season !== season || o.week !== week || !roster.has(o.pid)) continue;
    console.log(`  QB override: ${o.team} starts ${roster.get(o.pid)?.name ?? o.pid} (was ${roster.get(starterQb.get(o.team))?.name ?? '—'}) — ${o.why || ''}`);
    starterQb.set(o.team, o.pid);
    qbStatus[o.team] = { pid: o.pid, how: 'override', note: o.why || '' };
  }
  console.log(`  passing market: ${starterQb.size} starting QBs identified`);

  // Two passes: gather every player's features first so team snap shares can be
  // normalised against the roster as a whole, then score. Scoring inside the
  // first loop would price each player before we know how crowded his team is.
  const staged = [];
  for (const [pid, info] of roster) {
    const ctx = teamsInPlay.get(info.team);
    if (!ctx) continue;                                 // not playing this week
    if (outIds.has(pid)) continue;                      // ruled out himself
    const pos = info.position;
    const { matesOut, newAbsence } = absenceFeatures({
      byWeek, snapLog, pid, team: info.team, position: pos, season, week });
    const row = addLogScale(playerFeatures({
      pid, position: pos, season, week, snapLog, rzLog, tdLog, touchLog, glLog,
      impliedTotal: ctx.implied, matesOut, newAbsence,
    }));
    if (!row) continue;                                 // no usage history at all
    staged.push({ pid, info, ctx, pos, row, team: info.team, position: pos });
  }
  const snapScale = normaliseTeamSnaps(staged, depth);
  {
    const f = [...snapScale.values()];
    const med = f.sort((a, b) => a - b)[Math.floor(f.length / 2)] ?? 1;
    console.log(`  team snap normalisation: median scale ${med.toFixed(2)}x `
      + `(${f.filter(x => x < 0.95).length} teams scaled down, ${f.filter(x => x > 1.05).length} up)`);
  }

  // ── Role, sitewide ───────────────────────────────────────────────────────
  // The normalisation above is where injuries and the depth chart reach the
  // price: ruled-out players are gone and each room is re-ordered by the
  // published depth chart. Every other board reuses it through one number per
  // player, x = resolved snap share / raw snap share, and scales its last-3
  // ROLE features (snap share, target share, carries, catches, yards) by the
  // square root of x. research/role_adjust.py, walk-forward 2019-2025,
  // inference-only like Picks: receptions MAE t=-7.7, receiving yards t=-9.2,
  // rushing t=-7.0, rush+rec t=-8.4. Full-strength x over-corrected promoted
  // backups (bias +3 -> -2 yards); the square root does not.
  const role = new Map();
  for (const r of staged) {
    const raw = r.row.snap_last3_raw, adj = r.row.snap_last3;
    if (raw == null || adj == null) continue;
    const x = Math.min(2.5, Math.max(0.5, adj / Math.max(raw, 0.05)));
    role.set(r.pid, { raw, adj, f: r.snapScale ?? 1, x, s: Math.pow(x, x > 1 ? roleUp : 0.5), rank: r.depthRank ?? null, snap: adj });
  }
  const roleS = (pid) => role.get(pid)?.s ?? 1;
  // the role step against a cleaned snap average (dropLeftHurt): the same blend with his own half read off the clean one
  const roleClean = (pid) => {
    const o = role.get(pid), a = snapLog.get(pid), b = hurt.log.get(pid);
    if (!o || !a || !b || a.length === b.length) return o;
    const l3 = (l) => { const v = l.filter(g => g.season < season || (g.season === season && g.week < week)).slice(-3); return v.length ? v.reduce((n, g) => n + g.pct, 0) / v.length : null; };
    const c = l3(b); if (c == null || Math.abs(c - l3(a)) < 1e-9) return o;
    const x = Math.min(2.5, Math.max(0.5, (o.adj + 0.5 * o.f * (c - o.raw)) / Math.max(c, 0.05)));
    return { ...o, x, s: Math.pow(x, x > 1 ? roleUp : 0.5) };
  };
  // A starter's projection lifted where the depth chart beat the model in every slice tested: RB1 rushing and
  // rush + receiving, TE1 receptions (research/depth_live.py: the live pipeline replayed over 2025, checked on
  // 2026 weeks 2-6, RB1 rushing ladder log loss 0.6231 -> 0.6125). Rank as the role step reads it.
  const starterX = (board, pid, pos) => role.get(pid)?.rank === 1 ? (DEPTH_MODEL.starter[board]?.[pos] ?? 1) : 1;
  // And the projection itself times x^g per board: the square root on the features under-corrected both ways on the
  // live pipeline (promoted players ran 1.03-1.19x their projection, demoted 0.92-0.97x). research/depth_model.json role_mu.
  const roleMu = (board, pid) => Math.pow(role.get(pid)?.x ?? 1, DEPTH_MODEL.role_mu?.[board] ?? 0);
  // ── The backfield when a back is out (12/28) ──────────────────────────────
  // The role step moves snap shares toward a depth-chart prior, which leaves a backup starting for an absent lead back
  // near his backup number: 2019-2025 such backs ran 1.12x (6-12 carries a game vacated) to 1.27x (12+) their
  // projection. vac = carries per game over the team's last 3 games that went to backs who aren't available tonight
  // (it fades by itself as the new split shows up in the logs), handed out by the present backs' recent carries; the
  // projection moves by (his carries with his cut / without) ^ depth_model.json room. research/backfield.py.
  const roomUp = new Map();
  {
    const isBack = (pid, car) => { const p = roster.get(pid)?.position; return p ? p === 'RB' || p === 'FB' : car >= 4 && !passLog.has(pid); };
    const teamWk = new Map();                                  // team -> Map(week -> [[pid, carries]])
    for (const [pid, arr] of rushLog) for (const g of arr) {
      if (g.season !== season || g.week >= week || !isBack(pid, g.car)) continue;
      const t = teamWk.get(g.team) ?? teamWk.set(g.team, new Map()).get(g.team);
      (t.get(g.week) ?? t.set(g.week, []).get(g.week)).push([pid, g.car]);
    }
    for (const team of teamsInPlay.keys()) {
      const wks = [...(teamWk.get(team) ?? [])].sort((a, b) => b[0] - a[0]).slice(0, 3);
      if (!wks.length) continue;
      const here = (pid) => roster.get(pid)?.team === team && !outIds.has(pid);
      const vac = wks.reduce((n, [, l]) => n + l.reduce((m, [pid, car]) => m + (here(pid) ? 0 : car), 0), 0) / wks.length;
      if (!(vac > 0)) continue;
      const room = staged.filter(r => r.team === team && (r.pos === 'RB' || r.pos === 'FB')).map(r => {
        const car = new Map((rushLog.get(r.pid) ?? []).map(g => [`${g.season}|${g.week}`, g.car]));
        const last = (snapLog.get(r.pid) ?? []).filter(g => g.season < season || (g.season === season && g.week < week)).slice(-3);
        return [r.pid, (last.length ? last.reduce((n, g) => n + (car.get(`${g.season}|${g.week}`) ?? 0), 0) / last.length : 0) + 0.5];
      });
      const T = room.reduce((n, [, c]) => n + c, 0);
      for (const [pid] of room) roomUp.set(pid, 1 + vac / T);  // (c + vac x c/T) / c
    }
  }
  // His share of tonight's backs' carries, the run defense this season, last game's snaps, yards a carry this season.
  const rRoom = rushX ? rushRoom({ season, week, roster, outIds, snapLog, rushLog, runDef }) : null;
  // The same for catches and receiving yards: his share of the available room's targets, and this season's numbers.
  const cRoom = recX ? recRoom({ season, week, roster, outIds, snapLog, recLog }) : null;
  const cRoomN = recX ? recRoom({ season, week, roster, outIds, snapLog: hurt.log, recLog }) : null;
  const roomMu = (board, pid) => Math.pow(roomUp.get(pid) ?? 1, (DEPTH_MODEL.room?.[board] ?? 0) * roomX);
  // ── Returners ───────────────────────────────────────────────────────────
  // Built from TWO seasons rather than one. The old build read a single
  // season's play-by-play, and that season flips to the new one the moment
  // week 1 kicks off — so the board went from a full field to a single name
  // with one game played. Two seasons keeps it populated through the boundary
  // and the current season takes over naturally as it accumulates volume.
  //
  // A player is credited to the team he returns for NOW: entries are keyed by
  // (pid, team), and his current roster team wins when he has one.
  const byPid = new Map();
  for (const a of retAgg.values()) {
    const cur = byPid.get(a.pid);
    const rosterTeam = roster.get(a.pid)?.team;
    const better = !cur
      || (a.team === rosterTeam && cur.team !== rosterTeam)
      || (a.team === rosterTeam) === (cur.team === rosterTeam) && (a.last > cur.last
          || (a.last === cur.last && a.pr + a.kr > cur.pr + cur.kr));
    if (better) byPid.set(a.pid, a);
  }
  const teamRet = new Map();
  for (const a of byPid.values()) {
    const t = teamRet.get(a.team) ?? { pr: 0, kr: 0 };
    t.pr += a.pr; t.kr += a.kr; teamRet.set(a.team, t);
  }
  const returners = [...byPid.values()]
    .filter(a => a.pr + a.kr >= 3 && roster.has(a.pid) && !outIds.has(a.pid))
    .map(a => ({
      pid: a.pid, name: a.name, team: roster.get(a.pid)?.team ?? a.team,
      pr: a.pr, kr: a.kr, prTd: a.prTd, krTd: a.krTd, games: a.games.size,
      prShare: teamRet.get(a.team)?.pr ? +(a.pr / teamRet.get(a.team).pr).toFixed(3) : 0,
      krShare: teamRet.get(a.team)?.kr ? +(a.kr / teamRet.get(a.team).kr).toFixed(3) : 0,
    }))
    .sort((x, y2) => (y2.pr + y2.kr) - (x.pr + x.kr));
  console.log(`  returners: ${returners.length} over ${rzSeasons.join('+')} `
    + `(${returners.reduce((n, r) => n + r.prTd + r.krTd, 0)} return TDs)`);

  // ── Receptions results: replay every past board and grade it ────────────
  // Features are computed strictly from games before the target week, so past
  // boards can be rebuilt exactly as they would have been quoted and graded
  // against what happened — the K/Walks pattern, backfilled instead of logged.
  // No carry-forward state: the replay is deterministic from the same feeds
  // the live board already loads.
  //
  // Starts at week 4 of the PREVIOUS season because recLog spans two seasons:
  // earlier weeks would be scored off materially colder priors than the live
  // board ever runs on, and would grade a pipeline that doesn't exist.
  // Each team's implied total by week, for any season the schedule covers: the replay's context, and the
  // receptions track record scores every past game as it was priced then.
  const ctxBy = new Map();              // `${y}|${wk}` -> Map(team -> implied)
  for (const g of scheduleAll) {
    if (g.total == null) continue;
    const half = g.total / 2, edge = (g.spread ?? 0) / 2;
    const k = `${g.season}|${g.week}`;
    const m = ctxBy.get(k) ?? ctxBy.set(k, new Map()).get(k);
    m.set(g.home, half + edge);
    m.set(g.away, half - edge);
  }
  const impliedOf = (team, y, wk) => ctxBy.get(`${y}|${wk}`)?.get(team);
  const favBy = new Map();              // `${team}|${y}|${wk}` -> points favoured by (home minus away from the home side)
  for (const g of scheduleAll) if (g.spread != null) { favBy.set(`${g.home}|${g.season}|${g.week}`, g.spread); favBy.set(`${g.away}|${g.season}|${g.week}`, -g.spread); }
  const ctxOf = (team, y, wk) => { const i = impliedOf(team, y, wk); return i == null ? null : { implied: i, fav: favBy.get(`${team}|${y}|${wk}`) ?? 0 }; };
  const qbRushBase = new Map();         // the QB-rush track record's memo
  const recBase = new Map();            // the track record's memo: base projection per player-week
  const recTrack = (pid, position, y, wk) => trackRecord({ pid, position, season: y, week: wk, snapLog: hurt.log, recLog, teamPassLog,
    impliedOf, windowFloor: rzSeasons[0], cache: recBase });
  const receptionsHistory = [];
  {
    const poolBy = new Map();           // `${y}|${wk}` -> [{pid, team, position}]
    for (const [pid, arr] of snapLog) for (const e of arr) {
      if (e.season < rzSeasons[0] || !RECEPTION_POS.includes(e.position)) continue;
      if (e.season === rzSeasons[0] && e.week < 4) continue;
      if (e.season === season && e.week >= week) continue;    // not yet played
      const k = `${e.season}|${e.week}`;
      (poolBy.get(k) ?? poolBy.set(k, []).get(k))
        .push({ pid, team: e.team, position: e.position });
    }
    const actBy = new Map();            // `${pid}|${y}|${wk}` -> receptions
    for (const [pid, arr] of recLog) for (const e of arr)
      actBy.set(`${pid}|${e.season}|${e.week}`, e.rec);

    const keys = [...poolBy.keys()].map(k => k.split('|').map(Number))
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [y, wk] of keys) {
      const ctx = ctxBy.get(`${y}|${wk}`);
      if (!ctx) continue;
      const rows = [];
      for (const pl of poolBy.get(`${y}|${wk}`)) {
        const implied = ctx.get(pl.team);
        if (implied == null) continue;
        const row = receptionFeatures({
          pid: pl.pid, position: pl.position, season: y, week: wk,
          snapLog, recLog, teamPassLog, team: pl.team,
          impliedTotal: implied, windowFloor: rzSeasons[0],
          windMph: windLog.get(`${pl.team}|${y}|${wk}`) ?? 0,
        });
        if (!row || row._games < 3) continue;                 // live-board filters
        const mu = scoreMu(row, recTrack(pl.pid, pl.position, y, wk));
        if (mu < 0.35) continue;
        const L = REC_LINES.reduce((b, x) =>
          Math.abs(x - mu) < Math.abs(b - mu) ? x : b, REC_LINES[0]);
        rows.push([+mu.toFixed(2), L, +pOver(L, mu).toFixed(3),
                   actBy.get(`${pl.pid}|${y}|${wk}`) ?? 0,
                   windLog.get(`${pl.team}|${y}|${wk}`) ?? 0]);
      }
      if (!rows.length) continue;
      rows.sort((a, b) => b[0] - a[0]);                       // rank = index
      receptionsHistory.push({ s: y, w: wk, rows: rows.slice(0, 250) });
    }
    const n = receptionsHistory.reduce((a, w2) => a + w2.rows.length, 0);
    console.log(`  receptions history: ${receptionsHistory.length} weeks replayed, ${n} graded rows`);
  }

  // Wind for this week's games. Inert until now: the model has always carried
  // the feature and the build always passed 0.
  const { wind: windByGame, temp: tempByGame = new Map(), skip: windSkip } = await loadWind(games);
  {
    const vals = [...windByGame.values()];
    const windy = vals.filter(v => v >= 15).length;
    console.log(`  wind: ${windByGame.size}/${games.length} games forecast`
      + (vals.length ? `, max ${Math.max(...vals).toFixed(1)} mph, ${windy} at/over 15` : '')
      + ` (indoor ${windSkip.indoor}, no venue ${windSkip.noVenue}, failed ${windSkip.failed}${windSkip.reason ? ': ' + windSkip.reason : ''})`);
  }

  // ── Completions ─────────────────────────────────────────────────────────
  // One starter per team, priced over the full completion ladder. Wind and the
  // opponent's pass defense are multipliers on the usage mean; both only bite at
  // the extreme, and the board ships each factor so the modal can show it.
  const nearestLine = (lines, mu) => lines.reduce((b, x) => Math.abs(x - mu) < Math.abs(b - mu) ? x : b, lines[0]);
  const completions = [];
  const thinStarters = [];
  for (const [team, ctx] of teamsInPlay) {
    const pid = starterQb.get(team);
    if (!pid) continue;
    const row = completionFeatures({ pid, season, week, passLog, defLog, opp: ctx.opp,
                                     impliedTotal: ctx.implied, floor: rzSeasons[0] });
    // The depth chart says he starts, so he is priced — with the measured
    // thin-history discount applied in scoreMu and a flag for the board.
    if (row._starts < 3) thinStarters.push(`${team} ${roster.get(pid)?.name ?? pid} (${row._starts})`);
    const w = windByGame.get(ctx.gameId) ?? 0;
    const mu = cmpMu(row, w);
    completions.push({
      pid, name: roster.get(pid)?.name ?? pid, team, opp: ctx.opp, gameId: ctx.gameId, home: ctx.home,
      mu: +mu.toFixed(2),
      p: Object.fromEntries(CMP_LINES.map(L => [L, +cmpOver(L, mu).toFixed(4)])),
      f: { cmpPrior: +row.cmp_prior.toFixed(2), attPrior: +row.att_prior.toFixed(1),
           rate: +row.rate_prior.toFixed(3), l3: +row._l3.toFixed(1), implied: +row.implied.toFixed(1),
           defRate: +row.def_rate.toFixed(3), windMph: w,
           windX: +cmpWind(w).toFixed(3), defX: +cmpDef(row.def_rate).toFixed(3), starts: row._starts,
           thinX: +cmpThin(row._starts).toFixed(3) },
    });
  }
  completions.sort((a, b) => b.mu - a.mu);
  console.log(`  completions: ${completions.length} starters priced (top ${completions[0]?.name ?? '—'} ${completions[0]?.mu ?? ''})`
    + (thinStarters.length ? ` · thin history, discounted: ${thinStarters.join(', ')}` : ''));

  // Results replay: every past start rebuilt walk-forward and graded, the same
  // way the receptions history works.
  const completionsHistory = [];
  {
    const ctx2 = new Map();                     // `${team}|${y}|${wk}` -> {opp, implied}
    for (const g of scheduleAll) {
      if (g.total == null) continue;
      const half = g.total / 2, edge = (g.spread ?? 0) / 2;
      ctx2.set(`${g.home}|${g.season}|${g.week}`, { opp: g.away, implied: half + edge });
      ctx2.set(`${g.away}|${g.season}|${g.week}`, { opp: g.home, implied: half - edge });
    }
    const top = new Map();                      // `${team}|${y}|${wk}` -> {pid, e}
    for (const [pid, arr] of passLog) for (const e of arr) {
      if (e.att < 10 || !e.team || e.season < rzSeasons[0]) continue;
      if (e.season === rzSeasons[0] && e.week < 4) continue;
      if (e.season === season && e.week >= week) continue;
      const k = `${e.team}|${e.season}|${e.week}`;
      if (!top.has(k) || e.att > top.get(k).e.att) top.set(k, { pid, e });
    }
    const byWk = new Map();
    for (const [k, { pid, e }] of top) {
      const c = ctx2.get(k); if (!c) continue;
      const row = completionFeatures({ pid, season: e.season, week: e.week, passLog, defLog,
                                       opp: c.opp, impliedTotal: c.implied, floor: rzSeasons[0] });
      const w = windLog.get(k) ?? 0;
      const mu = cmpMu(row, w);
      const L = nearestLine(CMP_LINES, mu);
      const wk2 = `${e.season}|${e.week}`;
      (byWk.get(wk2) ?? byWk.set(wk2, []).get(wk2))
        .push([+mu.toFixed(2), L, +cmpOver(L, mu).toFixed(3), e.cmp, w, e.name || pid, e.team, e.att]);
    }
    for (const [k, rows] of [...byWk].sort((a, b) => {
      const [ay, aw] = a[0].split('|').map(Number), [by, bw] = b[0].split('|').map(Number);
      return ay - by || aw - bw; })) {
      const [y2, w2] = k.split('|').map(Number);
      rows.sort((a, b) => b[0] - a[0]);
      completionsHistory.push({ s: y2, w: w2, rows });
    }
    const n = completionsHistory.reduce((a, x) => a + x.rows.length, 0);
    console.log(`  completions history: ${completionsHistory.length} weeks, ${n} graded starts`);
  }

  // ── Interceptions ───────────────────────────────────────────────────────
  // Same starters as Completions. Model in research/interceptions.py: game
  // script, the QB's bad-ball rate and the defense's INT rate. The market with
  // the least signal on the site, so the board says so.
  const interceptions = [];
  for (const [team, ctx] of teamsInPlay) {
    const pid = starterQb.get(team);
    if (!pid) continue;
    const row = interceptionFeatures({ pid, season, week, passLog, defLog, opp: ctx.opp,
                                       impliedTotal: ctx.implied, fav: ctx.fav, floor: rzSeasons[0] });
    const mu = intMu(row);
    const parts = intParts(row);
    interceptions.push({
      pid, name: roster.get(pid)?.name ?? pid, team, opp: ctx.opp, gameId: ctx.gameId, home: ctx.home,
      mu: +mu.toFixed(3),
      p: Object.fromEntries(INT_LINES.map(L => [L, +intOver(L, mu).toFixed(4)])),
      f: { att: +row._att.toFixed(1), bad: +row._bad.toFixed(4), defInt: +row._defInt.toFixed(4),
           implied: +ctx.implied.toFixed(1), fav: +(ctx.fav ?? 0).toFixed(1), starts: row._starts,
           ints: row._int, attSum: row._attSum, thinX: +intThin(row._starts).toFixed(3),
           x: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, +v.toFixed(3)])) },
    });
  }
  interceptions.sort((a, b) => b.mu - a.mu);
  console.log(`  interceptions: ${interceptions.length} starters priced (most likely ${interceptions[0]?.name ?? '—'} `
    + `${interceptions[0] ? (interceptions[0].p['0.5'] * 100).toFixed(0) + '%' : ''})`);

  // Backtest replay, graded, like the completions history.
  const interceptionsHistory = [];
  {
    const ctx3 = new Map();
    for (const g of scheduleAll) {
      if (g.total == null) continue;
      const half = g.total / 2, edge = (g.spread ?? 0) / 2;
      ctx3.set(`${g.home}|${g.season}|${g.week}`, { opp: g.away, implied: half + edge, fav: g.spread ?? 0 });
      ctx3.set(`${g.away}|${g.season}|${g.week}`, { opp: g.home, implied: half - edge, fav: -(g.spread ?? 0) });
    }
    const top = new Map();
    for (const [pid, arr] of passLog) for (const e of arr) {
      if (e.att < 10 || !e.team || e.season < rzSeasons[0]) continue;
      if (e.season === rzSeasons[0] && e.week < 4) continue;
      if (e.season === season && e.week >= week) continue;
      const k = `${e.team}|${e.season}|${e.week}`;
      if (!top.has(k) || e.att > top.get(k).e.att) top.set(k, { pid, e });
    }
    const byWk = new Map();
    for (const [k, { pid, e }] of top) {
      const c = ctx3.get(k); if (!c) continue;
      const row = interceptionFeatures({ pid, season: e.season, week: e.week, passLog, defLog, opp: c.opp,
                                         impliedTotal: c.implied, fav: c.fav, floor: rzSeasons[0] });
      const mu = intMu(row);
      const wk2 = `${e.season}|${e.week}`;
      (byWk.get(wk2) ?? byWk.set(wk2, []).get(wk2))
        .push([+mu.toFixed(3), +intOver(0.5, mu).toFixed(3), e.int, e.name || pid, e.team, e.att]);
    }
    for (const [k, rows] of [...byWk].sort((a, b) => {
      const [ay, aw] = a[0].split('|').map(Number), [by, bw] = b[0].split('|').map(Number);
      return ay - by || aw - bw; })) {
      const [y2, w2] = k.split('|').map(Number);
      rows.sort((a, b) => b[1] - a[1]);
      interceptionsHistory.push({ s: y2, w: w2, rows });
    }
    const n = interceptionsHistory.reduce((a, x) => a + x.rows.length, 0);
    const said = interceptionsHistory.reduce((a, x) => a + x.rows.reduce((b, r) => b + r[1], 0), 0);
    const hit = interceptionsHistory.reduce((a, x) => a + x.rows.filter(r => r[2] >= 1).length, 0);
    console.log(`  interceptions history: ${n} starts, said ${(100 * said / Math.max(n, 1)).toFixed(1)}% 1+ INT, hit ${(100 * hit / Math.max(n, 1)).toFixed(1)}%`);
  }

  // ── Kickers ─────────────────────────────────────────────────────────────
  // One row per team. The price is the game — implied total, spread, the
  // forecast cold and wind — since the kicker's own accuracy tested as noise.
  // The kicker is the depth chart's first place-kicker not ruled out, else
  // whoever kicked for the team most recently.
  const kickers = [];
  {
    const lastKicker = new Map();               // team -> {pid, name, season, week}
    for (const [pid, arr] of kickLog) for (const e of arr) {
      const cur = lastKicker.get(e.team);
      if (!cur || e.season > cur.season || (e.season === cur.season && e.week > cur.week)) lastKicker.set(e.team, { pid, name: e.name, season: e.season, week: e.week });
    }
    const gameOf = new Map(games.map(g => [g.gameId, g]));
    for (const [team, ctx] of teamsInPlay) {
      const g = gameOf.get(ctx.gameId);
      const indoor = !(g?.roof === 'outdoors' || g?.roof === 'open');
      const row = kickerFeatures({ implied: ctx.implied, fav: ctx.fav, indoor,
                                   windMph: windByGame.get(ctx.gameId), tempF: tempByGame.get(ctx.gameId) });
      const dk = (depth.kickers?.get(team) ?? []).sort((a, b) => a.rank - b.rank).find(k => !outIds.has(k.pid));
      const k = dk ?? lastKicker.get(team) ?? null;
      const mf = muFgm(row), mp = muPat(row), mt = 3 * mf + mp;
      // his line this season and last, before this week
      const line = (yy) => (kickLog.get(k?.pid) ?? []).filter(e => e.season === yy && (yy < season || e.week < week))
        .reduce((a, e) => ({ g: a.g + 1, fga: a.fga + e.fga, fgm: a.fgm + e.fgm, fga50: a.fga50 + e.fga50, fgm50: a.fgm50 + e.fgm50,
                              long: Math.max(a.long, e.long), pata: a.pata + e.pata, patm: a.patm + e.patm }),
                { g: 0, fga: 0, fgm: 0, fga50: 0, fgm50: 0, long: 0, pata: 0, patm: 0 });
      const parts = kickParts(row);
      kickers.push({
        team, opp: ctx.opp, gameId: ctx.gameId, home: ctx.home, pid: k?.pid ?? null, name: k?.name || `${team} kicker`,
        mu: { fgm: +mf.toFixed(3), patm: +mp.toFixed(3), pts: +mt.toFixed(2) },
        p: {
          fgm: Object.fromEntries(KICK_LINES.fgm.map(L => [L, +pOverFgm(L, mf).toFixed(4)])),
          patm: Object.fromEntries(KICK_LINES.patm.map(L => [L, +pOverPat(L, mp).toFixed(4)])),
          pts: Object.fromEntries(KICK_LINES.pts.map(L => [L, +pOverPts(L, mt).toFixed(4)])),
        },
        f: { implied: +ctx.implied.toFixed(1), fav: +(ctx.fav ?? 0).toFixed(1), indoor: indoor ? 1 : 0, roof: g?.roof ?? null,
             wind: +row.wind.toFixed(1), windKnown: row._windKnown, temp: tempByGame.get(ctx.gameId) ?? null, cold: +row.cold.toFixed(1),
             x: { fgm: Object.fromEntries(Object.entries(parts.fgm).map(([a, v]) => [a, +v.toFixed(3)])),
                  patm: Object.fromEntries(Object.entries(parts.patm).map(([a, v]) => [a, +v.toFixed(3)])) } },
        s: { cur: line(season), prev: line(season - 1) },
      });
    }
    kickers.sort((a, b) => b.mu.pts - a.mu.pts);
    console.log(`  kickers: ${kickers.length} teams priced (${kickers.filter(r => r.pid).length} with a named kicker; `
      + `temperature for ${tempByGame.size} outdoor games; top ${kickers[0]?.name ?? '—'} ${kickers[0]?.mu.pts ?? ''} pts)`);
  }

  // ── Yards ───────────────────────────────────────────────────────────────
  // Passing, rushing (QB + RB), receiving, rush + receiving. research/yards.py.
  // Rows carry the mean and median; the app prices any line from the model's
  // ratio tables, which ship in yardsModel. Populations match training.
  const yards = { pass: [], rush: [], rec: [], rr: [] };
  {
    const topPasser = startKeys(passLog);
    const r1 = (x) => +x.toFixed(1);
    const row0 = (pid, name, team, pos, ctx) => ({ pid, name, team, pos, opp: ctx.opp, gameId: ctx.gameId, home: ctx.home });
    for (const [team, ctx] of teamsInPlay) {
      const pid = starterQb.get(team);
      if (!pid) continue;
      const f = qbYardsFeatures({ pid, season, week, passLog, rushLog, implied: ctx.implied, spread: ctx.fav, floor: rzSeasons[0], topPasser });
      const name = roster.get(pid)?.name ?? pid;
      const thin = f._games < 3;
      const mp = ydsMu('pass', f);
      const mr = ydsMu('qbrush', f) * qbRushScale(qbRushSums({ pid, season, week, passLog, rushLog, ctxOf, floor: rzSeasons[0], topPasser, cache: qbRushBase }));
      yards.pass.push({ ...row0(pid, name, team, 'QB', ctx), m: 'pass', mu: r1(mp), med: r1(ydsQ('pass', mp)),
        f: { avg: r1(f.pyds_prior), att: r1(f.att_prior), l3: r1(f.pyds_l3), implied: r1(ctx.implied), fav: r1(ctx.fav), games: f._games, thin } });
      yards.rush.push({ ...row0(pid, name, team, 'QB', ctx), m: 'qbrush', mu: r1(mr), med: r1(ydsQ('qbrush', mr)),
        f: { avg: r1(f.rush_prior), car: r1(f.car_prior), l3: r1(f.rush_l3), carL3: r1(f.car_l3), implied: r1(ctx.implied), fav: r1(ctx.fav), games: f._games, thin } });
    }
    for (const [pid, info] of roster) {
      if (!['RB', 'WR', 'TE'].includes(info.position) || outIds.has(pid)) continue;
      const ctx = teamsInPlay.get(info.team);
      if (!ctx) continue;
      const f = skillYardsFeatures({ pid, position: info.position, season, week, snapLog, recLog, rushLog,
                                     implied: ctx.implied, spread: ctx.fav, floor: rzSeasons[0] });
      if (!f || f._games < 3) {
        // Rookie / newcomer: priced from his depth-chart snap estimate against
        // what players at his position and snap tier actually produced.
        const ro = role.get(pid);
        if (!ro || !(ro.snap >= THIN_MIN_SNAP)) continue;
        const base = row0(pid, info.name, info.team, info.position, ctx);
        const ff = { thinRole: true, snapEst: +ro.snap.toFixed(3), tier: thinTier(ro.snap), depth: ro.rank, games: f?._games ?? 0,
                     implied: r1(ctx.implied), fav: r1(ctx.fav), q: questionable.has(pid) };
        const add = (list, m, cellKey) => {
          const tq = thinQuantiles(cellKey, info.position, ro.snap);
          if (!tq || qMedian(tq) < 3) return;       // a baseline of ~0 yards is not a line anyone hangs
          // with a projection he is priced like anyone else on the mixed mean; the newcomers' spread is for a man nobody has a read on
          const pr = m === 'rush' ? null : proj?.get(pid), mu = mixMu(m, info.position, qMean(tq), pr, true);      // too few new backs to prove it on rushing
          if (pr && mu < 3) return;
          list.push(pr ? { ...base, m, mu: r1(mu), med: r1(ydsQ(m, mu)), f: { ...ff, mx: +(mu / qMean(tq)).toFixed(3) } }
                       : { ...base, m, mu: r1(qMean(tq)), med: r1(qMedian(tq)), tq, f: ff });
        };
        add(yards.rec, 'rec', 'ryds');
        if (info.position === 'RB') add(yards.rush, 'rush', 'rush');
        add(yards.rr, 'rr', 'rr');
        continue;
      }
      let rushAdd = 0, recAdd = 0;                  // what the rushing and receiving steps moved, carried into rush + receiving
      const rs = roleS(pid);
      for (const k of ['snap_l3', 'share_l3', 'car_l3', 'ryds_l3', 'rush_l3', 'rr_l3']) f[k] *= rs;
      const base = row0(pid, info.name, info.team, info.position, ctx), pr = prOf(pid);
      const mxd = (m, mu0) => { const mu = mixMu(m, info.position, mu0, pr); return [mu, pr ? { mx: +(mu / mu0).toFixed(3) } : {}]; };
      const common = { snapL3: +f.snap_l3.toFixed(3), implied: r1(ctx.implied), fav: r1(ctx.fav), games: f._games,
                       roleX: +(role.get(pid)?.x ?? 1).toFixed(2), depth: role.get(pid)?.rank ?? null, q: questionable.has(pid) };
      if (info.position === 'RB' && f.car_prior >= 4) {
        const mu0 = ydsMu('rush', f) * starterX('rush', pid, 'RB') * roleMu('rush', pid) * roomMu('rush', pid);
        const rf = rRoom?.features(pid, info.team, ctx.opp), own = rf ? mu0 * rRoom.scale(mu0, rf) : mu0;
        rushAdd = own - mu0;
        const [mu, mx] = mxd('rush', own);
        yards.rush.push({ ...base, m: 'rush', mu: r1(mu), med: r1(ydsQ('rush', mu)),
          f: { ...common, ...mx, avg: r1(f.rush_prior), car: r1(f.car_prior), l3: r1(f.rush_l3), carL3: r1(f.car_l3), ypc: +f.ypc.toFixed(2),
               ...(rf ? { roomSh: +rf.share.toFixed(3), defRush: rf.defYds == null ? null : r1(rf.defYds) } : {}) } });
      }
      const recF = { ...common, avg: r1(f.ryds_prior), tgt: r1(f.tgt_prior), l3: r1(f.ryds_l3), shareL3: +f.share_l3.toFixed(3), ypt: +f.ypt.toFixed(2) };
      if (f.tgt_prior >= 2) {
        const mu0 = ydsMu('rec', f) * roleMu('rec', pid), cf = cRoom?.features(pid, info.team);
        const own = cf ? mu0 * cRoom.scale('rec', mu0, cf) : mu0, [mu, mx] = mxd('rec', own);
        Object.assign(recF, mx);
        recAdd = own - mu0; if (cf) recF.roomSh = +cf.share.toFixed(3);
        if (mu >= 3) yards.rec.push({ ...base, m: 'rec', mu: r1(mu), med: r1(ydsQ('rec', mu)), f: recF });
      } else {
        // a low two-season average but targets lately (a backup back his team
        // throws to): scaled down, with the group's own wider spread
        const lo = recLow(f, roleMu('rec', pid));
        if (lo && qMedian(lo.tq) >= 3) {
          const [mu, mx] = mxd('rec', lo.mu), k = mu / lo.mu, tq = lo.tq.map(v => +(v * k).toFixed(1));
          if (mu >= 3) yards.rec.push({ ...base, m: 'rec', mu: r1(mu), med: r1(qMedian(tq)), tq, f: { ...recF, ...mx, recent: true, tgtL3: r1(f.tgt_l3) } });
        }
      }
      if (f.tgt_prior + f.car_prior >= 5) {
        const own = ydsMu('rr', f) * starterX('rr', pid, info.position) * roleMu('rr', pid) * (info.position === 'RB' ? roomMu('rr', pid) : 1) + rushAdd + recAdd, [mu, mx] = mxd('rr', own);
        yards.rr.push({ ...base, m: 'rr', mu: r1(mu), med: r1(ydsQ('rr', mu)),
          f: { ...common, ...mx, avg: r1(f.rr_prior), l3: r1(f.rr_l3), tgt: r1(f.tgt_prior), car: r1(f.car_prior), rec: r1(f.ryds_prior), rushAvg: r1(f.rush_prior) } });
      }
    }
    for (const k of Object.keys(yards)) yards[k].sort((a, b) => b.med - a.med);
    console.log(`  yards: pass ${yards.pass.length} (top ${yards.pass[0]?.name} ${yards.pass[0]?.med}), rush ${yards.rush.length} `
      + `(top ${yards.rush[0]?.name} ${yards.rush[0]?.med}), rec ${yards.rec.length} (top ${yards.rec[0]?.name} ${yards.rec[0]?.med}), `
      + `rush+rec ${yards.rr.length} (top ${yards.rr[0]?.name} ${yards.rr[0]?.med})`);
  }

  // ── Receptions ──────────────────────────────────────────────────────────
  // A separate market with its own model (research/receptions.py): a Poisson
  // GLM for the mean, priced through a negative binomial because reception
  // counts are over-dispersed. Built here rather than in its own pass so it
  // reuses the roster, schedule context, snap log and play-by-play already
  // loaded — the pbp fetch is the slowest thing in the build and doing it twice
  // would double it.
  const receptions = [];
  for (const [pid, info] of roster) {
    if (!RECEPTION_POS.includes(info.position) || outIds.has(pid)) continue;
    const ctx = teamsInPlay.get(info.team);
    if (!ctx) continue;
    const row = receptionFeatures({
      pid, position: info.position, season, week, snapLog: hurt.log, recLog, teamPassLog,
      team: info.team, impliedTotal: ctx.implied, windowFloor: rzSeasons[0],
      windMph: windByGame.get(ctx.gameId) ?? 0,
    });
    if (!row || row._games < 3) {
      // Rookie / newcomer baseline — see the Yards block above and research/thin.py.
      const ro = role.get(pid);
      const tq = ro && thinQuantiles('rec', info.position, ro.snap);
      if (tq && qMean(tq) >= 0.8) {
        const pr = proj?.get(pid), mu = mixMu('recn', info.position, qMean(tq), pr, true);      // see the Yards block's thin rows
        if (mu < 0.35) continue;
        receptions.push({
          pid, name: info.name, team: info.team, opp: ctx.opp, pos: info.position, gameId: ctx.gameId, home: ctx.home,
          mu: +mu.toFixed(4),
          p: Object.fromEntries(REC_LINES.map(L => [L, +(pr ? pOver(L, mu) : thinOver(tq, L)).toFixed(6)])),
          ...(pr ? {} : { tq }),
          f: { thinRole: true, ...(pr ? { mx: +(mu / qMean(tq)).toFixed(3) } : {}), snapL3: +ro.snap.toFixed(4), snapEst: +ro.snap.toFixed(3), tier: thinTier(ro.snap), depth: ro.rank,
               implied: +ctx.implied.toFixed(2), games: row?._games ?? 0, q: questionable.has(pid) },
        });
      }
      continue;
    }
    const rc = roleClean(pid), rs = rc?.s ?? 1;   // depth chart + injuries, see "Role, sitewide"
    row.snap_l3 *= rs; row.share_l3 *= rs; row.rec_l3 *= rs;
    const track = recTrack(pid, info.position, season, week);
    const mu0 = scoreMu(row, track) * starterX('recn', pid, info.position) * Math.pow(rc?.x ?? 1, DEPTH_MODEL.role_mu?.recn ?? 0), cf = cRoomN?.features(pid, info.team);
    const own = cf && mu0 > 0 ? mu0 * cRoomN.scale('recn', mu0, cf) : mu0;
    if (own < 0.35) continue;                   // nothing to quote
    const pr = proj?.get(pid), mu = mixMu('recn', info.position, own, pr);
    if (mu < 0.35) continue;
    receptions.push({
      pid, name: info.name, team: info.team, opp: ctx.opp, pos: info.position,
      gameId: ctx.gameId, home: ctx.home,
      mu: +mu.toFixed(4),
      p: Object.fromEntries(REC_LINES.map(L => [L, +pOver(L, mu).toFixed(6)])),
      f: {
        recL3: +row.rec_l3.toFixed(3),
        recPrior: +row.rec_prior.toFixed(3),
        shareL3: +row.share_l3.toFixed(4),
        ...(cf ? { roomSh: +cf.share.toFixed(3) } : {}),
        snapL3: +row.snap_l3.toFixed(4),
        ...(pr ? { mx: +(mu / own).toFixed(3) } : {}),
        catch: +row.catch_prior.toFixed(3),
        teamPass: +row.team_pass_prior.toFixed(2),
        implied: +row.implied_total.toFixed(2),
        games: row._games, track: +track.toFixed(3),
        roleX: +(role.get(pid)?.x ?? 1).toFixed(2), depth: role.get(pid)?.rank ?? null, q: questionable.has(pid),
      },
    });
  }
  receptions.sort((a, b) => b.mu - a.mu);
  console.log(`  receptions: ${receptions.length} players priced ` +
              `(top ${receptions[0]?.name ?? '—'} ${receptions[0]?.mu.toFixed(2) ?? ''})`);


  const picks = [];
  for (const { pid, info, ctx, pos, row, depthRank } of staged) {

    // Passing market, one starter per team. Quoting a backup a passing line
    // would be inventing a bet nobody can place. `pass` stays undefined for
    // everyone else, which is how the board knows the market doesn't apply.
    let pass;
    if (pos === 'QB' && starterQb.get(info.team) === pid) {
      const pf = passFeatures({ pid, season, week, passLog, impliedTotal: ctx.implied });
      {
        const mu = scorePass(pf) * (pf.starts >= PASS_MIN_STARTS ? 1 : PASS_THIN_FACTOR[pf.starts]);
        pass = {
          proj: +mu.toFixed(4),
          starts: pf.starts,
          thin: pf.starts < PASS_MIN_STARTS ? 1 : 0,
          attPg: +pf.att_pg.toFixed(3),
          ptdPg: +pf.ptd_pg.toFixed(4),
          // One price per line the board quotes, calibrated.
          p: Object.fromEntries(PASS_LINES.map(n => [n, +passProb(mu, n).toFixed(6)])),
          pRaw: Object.fromEntries(PASS_LINES.map(n => [n, +poissonAtLeast(mu, n).toFixed(6)])),
        };
      }
    }

    const q = questionable.has(pid);
    // A starter (depth rank 1 on the published chart) is lifted on the log-odds scale: every season's starters
    // scored more than priced, the live board's included (research/td_depth_live.py: fitted on the live pipeline
    // over 2025, checked on 2026 weeks 2-6; RB1 / TE1 / WR1 each better, backups left alone - their cells flip).
    // A backup (rank 2+, or off the chart) with no games in the window is priced on his position's MEAN usage,
    // a starter's touches, TD share and red zone: training only saw that on rookies who played. Such backups
    // scored about a third as often as priced, so they're pulled down too (research/td_prior.py: fitted on the
    // live pipeline over 2025, checked on 2026; Jaydn Ott, KC's RB4, was 18.8%).
    const pCal = calibrate(score(row));
    const lift = depthRank === 1 ? (DEPTH_MODEL.td_starter?.[pos] ?? 0) : 0;
    const onPrior = pos !== 'QB' && !(depthRank <= 1) && row.touches_prior2 === priorFor('touches', row.position, season);
    const thin = onPrior ? (DEPTH_MODEL.td_prior ?? 0) : 0;
    const p1 = lift || thin ? 1 / (1 + Math.exp(-(Math.log(pCal / (1 - pCal)) + lift + thin))) : pCal;
    // His share of the carries and targets among the players available tonight, and last game's snaps (research/td_room.py).
    const share = tdX && pos !== 'QB' ? tdRoomLift({ p: p1, pos, rush: rRoom?.features(pid, info.team, ctx.opp), rec: cRoom?.features(pid, info.team) }) : 0;
    const pOwn = share ? 1 / (1 + Math.exp(-(Math.log(p1 / (1 - p1)) + share))) : p1;
    // The mix is fitted on the shaded price (ESPN's number already knows he's Questionable), so it goes in there and the shade comes back out.
    const qx = q ? QUESTIONABLE_MULT : 1, pBase = Math.min(.98, mixTd(pos, pOwn * qx, proj?.get(pid)) / qx), lo = (x) => Math.log(x / (1 - x)), espnD = lo(pBase) - lo(pOwn);
    picks.push({
      pid, name: info.name, team: info.team, opp: ctx.opp, pos,
      gameId: ctx.gameId, home: ctx.home,
      ...(pass ? { pass } : {}),
      // p is the price we show — model output passed through the calibration,
      // then shaded if he's Questionable. Shading HERE rather than afterwards
      // matters: the first/last-TD markets are shares of each game's scoring
      // threat and read p.p, so doing it later would leave those markets
      // pricing a healthy version of him.
      p: +(pBase * (q ? QUESTIONABLE_MULT : 1)).toFixed(6),
      pRaw: +score(row).toFixed(6),
      // the 2+ market, coherent with the 1+ price by construction
      p2: +(calibrate2(pBase * scoreCond2(row)) * (q ? QUESTIONABLE_MULT : 1)).toFixed(6),
      pCond2: +scoreCond2(row).toFixed(6),
      ...(q ? { q: 1 } : {}),
      // Factors, for the UI. Kept at enough precision that the modal's
      // log-odds waterfall reconstructs the shipped price exactly — it claims
      // the bars sum with nothing left over, so they have to.
      f: {
        snap3: +row.snap_last3.toFixed(6),
        snap3Raw: +(row.snap_last3_raw ?? row.snap_last3).toFixed(6),
        ...(depthRank ? { depthRank } : {}),
        ...(lift ? { starter: +lift.toFixed(3) } : {}),   // the starter lift, log-odds (the card shows it as its own step)
        ...(thin ? { prior: +thin.toFixed(3) } : {}),     // the no-history backup pull, log-odds (its own step too)
        ...(Math.abs(espnD) > 1e-6 ? { espn: +espnD.toFixed(4) } : {}),   // the outside projection, log-odds (its own step too)
        ...(share ? { share: +share.toFixed(4) } : {}),   // his share of tonight's work, log-odds (its own step too)
        snapPrior: +row.snap_share_prior.toFixed(6),
        tdShare: +row.td_share_prior.toFixed(6),
        rz: +row.rz_touches_prior.toFixed(6),
        touches: +row.touches_prior2.toFixed(6),
        touch3: +row.touch_last3.toFixed(3),
        gl5: +row.gl5_prior.toFixed(3),
        implied: +row.implied_total.toFixed(4),
        matesOut: row.mates_out, newAbsence: row.new_absence,
      },
    });
  }

  // Cap the board per team. In preseason weekly_rosters is a 90-man roster, so
  // scoring everyone on it yields ~800 rows for a 16-game slate against the ~11
  // players a team actually gives offensive snaps to. The tail is all players
  // who will not dress; keeping it would bloat data.json and bury the board.
  const buckets = new Map();
  for (const p of picks) {
    const k = `${p.team}|${p.pos}`;
    (buckets.get(k) ?? buckets.set(k, []).get(k)).push(p);
  }
  const kept = [];
  for (const [k, arr] of buckets) {
    arr.sort((a, b) => b.p - a.p);
    kept.push(...arr.slice(0, PER_TEAM_POS[k.split('|')[1]] ?? 3));
  }
  picks.length = 0;
  picks.push(...kept);
  // ── first-TD market ───────────────────────────────────────────────────
  // Exactly one player scores the game's opening touchdown, so this is a
  // competition, not an independent event: a player's chance is his share of
  // the scoring threat in HIS game. Two backs with identical anytime prices can
  // sit 2x apart here purely because one of them is boxed in with three other
  // likely scorers. Computed AFTER the per-position cap so the denominator is
  // the board being shown, which is also closest in size to the pool the
  // calibration was fitted on.
  const gameSum = new Map();
  for (const p of picks) gameSum.set(p.gameId, (gameSum.get(p.gameId) ?? 0) + p.p);
  const raw = new Map(), rawL = new Map();
  for (const p of picks) {
    const share = p.p / (gameSum.get(p.gameId) || 1);
    raw.set(p, calibrate3(share * CALIB.first_share));
    rawL.set(p, calibrate4(share * CALIB.first_share));
    p.pFirstRaw = +(share * CALIB.first_share).toFixed(6);
  }
  // Re-normalise AFTER calibrating so each game's first-TD probabilities sum
  // back to first_share. Exactly one player scores first, so that sum is a real
  // constraint, not a nicety — and enforcing it makes the market robust to how
  // many players the board happens to carry. Without it the prices ride on pool
  // composition: this board holds ~30 players a game against the ~24 who
  // actually take a snap in the backtest, which alone would have made every
  // first-TD price roughly a quarter too long.
  const calSum = new Map(), calSumL = new Map();
  for (const p of picks) {
    calSum.set(p.gameId, (calSum.get(p.gameId) ?? 0) + raw.get(p));
    calSumL.set(p.gameId, (calSumL.get(p.gameId) ?? 0) + rawL.get(p));
  }
  for (const p of picks) {
    p.pFirst = +(raw.get(p) * (CALIB.first_share / (calSum.get(p.gameId) || 1))).toFixed(6);
    p.pLast = +(rawL.get(p) * (CALIB.last_share / (calSumL.get(p.gameId) || 1))).toFixed(6);
  }
  for (const [lab, key, want] of [['first', 'pFirst', CALIB.first_share], ['last', 'pLast', CALIB.last_share]]) {
    const chk = [...new Set(picks.map(p => p.gameId))]
      .map(g => picks.filter(p => p.gameId === g).reduce((a, b) => a + b[key], 0));
    console.log(`  ${lab}-TD per-game sums: ${Math.min(...chk).toFixed(3)}-${Math.max(...chk).toFixed(3)}`
              + ` (must equal ${want.toFixed(3)})`);
  }

  console.log(`  ESPN projections mixed in for ${mixed.n} of ${mixed.of} players with yards rows`);
  picks.sort((a, b) => b.p - a.p);
  console.log(`  scored ${picks.length} players; top ${picks[0]?.name} ${picks[0]?.p} (raw ${picks[0]?.pRaw})`);
  // ── birthdays ─────────────────────────────────────────────────────────
  // Who is playing on or near his birthday this week. Carries each player's
  // pick probability so the tool ties back to the board.
  const gameday = new Map(games.map(g => [g.gameId, g.gameday]));
  const bdays = [];
  for (const p of picks) {
    const b = birth.get(p.pid);
    const gd = gameday.get(p.gameId);
    if (!b || !gd) continue;
    const [by, bm, bd] = b.split('-').map(Number);
    const g = new Date(gd + 'T12:00:00Z');
    // distance in days between the birthday and kickoff, wrapping the year
    const thisYear = Date.UTC(g.getUTCFullYear(), bm - 1, bd, 12);
    const raw = Math.round((thisYear - g.getTime()) / 86400000);
    const off = Math.abs(raw) > 182 ? raw - Math.sign(raw) * 365 : raw;
    if (Math.abs(off) > 6) continue;
    const rec = BDAY.players[p.pid];
    bdays.push({
      pid: p.pid, name: p.name, team: p.team, opp: p.opp, pos: p.pos, home: p.home,
      gameId: p.gameId, gameday: gd, birth: b, turning: g.getUTCFullYear() - by, off, p: p.p,
      // [games, TDs] on his birthday and within a few days of it, since 2016
      on: rec?.on || null, near: rec?.near || null,
    });
  }
  bdays.sort((a, b) => Math.abs(a.off) - Math.abs(b.off) || b.p - a.p);
  console.log(`  birthdays within a week of kickoff: ${bdays.length}`
            + ` (${bdays.filter(x => x.off === 0).length} on the day)`);

  // Headshots for everyone this board can surface, from players.csv — already
  // downloaded above, so this costs nothing extra. The build merges them with
  // the recap's own set.
  const shots = {};
  for (const p of picks) { const u = shot.get(p.pid); if (u) shots[p.pid] = u; }
  for (const k of kickers) { const u = k.pid && shot.get(k.pid); if (u) shots[k.pid] = u; }
  for (const b of bdays) { const u = shot.get(b.pid); if (u) shots[b.pid] = u; }

  return {
    season, week, generatedAt: new Date().toISOString(),
    outside: mixed,
    qbStatus,
    shots,
    receptions, receptionModel: { alpha: RECEPTION_MODEL.alpha, varPow: RECEPTION_MODEL.var_pow ?? null, lines: REC_LINES,
                                  windFactor: RECEPTION_MODEL.wind_factor },
    wind: Object.fromEntries(windByGame),
    receptionsHistory,
    completions, completionsHistory,
    completionModel: { alpha: COMPLETIONS_MODEL.alpha, lines: CMP_LINES },
    interceptions, interceptionsHistory,
    kickers,
    kickerModel: { lines: KICK_LINES, disp: { fgm: KICKERS_MODEL.fgm.disp, patm: KICKERS_MODEL.patm.disp },
                   pts: KICKERS_MODEL.pts, league: KICKERS_MODEL.league },
    yards,
    yardsModel: Object.fromEntries(Object.entries(YARDS_MODEL.markets).map(([k, m]) =>
      [k, { label: m.label, edges: m.ratio_edges, q: m.ratio_q }])),
    interceptionModel: { alpha: INTERCEPTIONS_MODEL.alpha, lines: INT_LINES, coef: INTERCEPTIONS_MODEL.coef },
    returners,
    birthdays: bdays, birthdayStats: BDAY.league, birthdaySeasons: BDAY.seasons,
    birthdayBase: BDAY.base_rate,
    // Ship the fitted model with the board so the UI can decompose each price
    // into its parts. A logistic is additive in log-odds, so contribution =
    // coef * (x - mean) / sd — an exact attribution, not a heuristic.
    model: {
      trained_on: MODEL.trained_on, base_rate: MODEL.base_rate,
      features: MODEL.features, coef: MODEL.coef, scale: MODEL.scale,
      reference_position: MODEL.reference_position, calibrated: true,
      cond2: MODEL.cond2, markets: ['1+', '2+', '1st', 'last'],
    },
    picks,
  };
}

/**
 * Who actually scored an offensive TD, as `${pid}|${week}`, for grading past
 * picks. Returns null when the season's play-by-play is not published yet.
 */
export async function loadTdSet(season) {
  const txt = await fetchOptional(`${REL}/pbp/play_by_play_${season}.csv`);
  if (!txt) return null;
  const { idx, rows } = parseCsv(txt);
  const set = new Set();
  for (const r of rows) {
    if (r[idx.pass_touchdown] !== '1' && r[idx.rush_touchdown] !== '1') continue;
    const pid = r[idx.td_player_id];
    if (pid) set.add(`${pid}|${r[idx.week]}`);
  }
  return set;
}

/**
 * Carry the pick log forward and grade whatever can now be graded.
 *
 * Each week is FROZEN the first time it is written, at its pre-game state — the
 * whole point is to keep what the model said before kickoff, so a later rebuild
 * must never rewrite a week's probabilities. Only `scored`/`graded` get filled
 * in afterwards. Same freeze rule as the MLB tool's picksHistory.
 */
export function updateHistory(prevHistory, current, tdSet, keepWeeks = 25) {
  const hist = Array.isArray(prevHistory) ? prevHistory.map(w => ({ ...w })) : [];

  if (current && !hist.some(w => w.season === current.season && w.week === current.week)) {
    hist.push({
      season: current.season, week: current.week,
      generatedAt: current.generatedAt, graded: false,
      rows: current.picks.map(p => ({ pid: p.pid, name: p.name, team: p.team,
                                      pos: p.pos, p: p.p })),
    });
  }
  if (tdSet) {
    for (const w of hist) {
      if (w.graded) continue;
      let any = false;
      for (const r of w.rows) {
        const hit = tdSet.has(`${r.pid}|${w.week}`);
        if (hit) any = true;
        r.scored = hit ? 1 : 0;
      }
      // only mark graded once the week has actually been played, which we infer
      // from at least one of its players having scored
      if (any) w.graded = true;
    }
  }
  hist.sort((a, b) => a.season - b.season || a.week - b.week);
  return hist.slice(-keepWeeks);
}
