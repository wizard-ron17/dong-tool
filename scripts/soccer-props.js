// Ron's Goal Tool — assists, 2+ goals, hat tricks and the first goal (12/29): the prices, off the same history as goals and shots.
// Fitted in research/soccer_props.py for all eight leagues at once and read from soccer/props-model.json; nothing here fits.
// research/soccer_props_parity.mjs checks this file against the research. How each works is written up in soccer_props.py.
//
// Every price is IF HE PLAYS, as the others, except the first goal: books refund a man who comes on after it, so that one is
// if he is on the pitch BEFORE it. `st` is the same price if he starts (Novig, ProphetX and Polymarket void a sub).
import { roleProbs } from './soccer-shots.js';

const two = (l) => 1 - Math.exp(-l) * (1 + l), three = (l) => 1 - Math.exp(-l) * (1 + l + l * l / 2);

/** The share of a game's goals scored by minute t (the profile's steps, straight lines between). */
function goalsBy(F, t) {
  const x = Math.min(Math.max(t, 0), 90) / F.step, i = Math.min(Math.floor(x), F.prof.length - 2);
  return F.prof[i] + (x - i) * (F.prof[i + 1] - F.prof[i]);
}

/** P: goalPrice's answer for him; GM: his league's goal model; ctx: { imp, oppImp }. */
export function goalProps(P, f, ctx, GM, PM, xi = null) {
  const c = GM.cal[xi == null ? 'pre' : 'known'], S = c.a * P.S.mu ** c.k, B = c.a * P.B.mu ** c.k, play = P.ps + P.pb, T = PM.two, H = PM.three, F = PM.first;
  const s2 = two(T.start.c * S ** T.start.k), b2 = two(T.sub.c * B ** T.sub.k);
  const s3 = three(H.start.c * S ** H.start.k), b3 = three(H.sub.c * B ** H.sub.k);
  // the race to the first goal: his goals spread over the minutes he is on, the game's over all of it
  const tot = (ctx.imp ?? GM.league.imp) + (ctx.oppImp ?? GM.league.imp), L = F.c * 2.8 * (tot / 2.8) ** F.s;
  const race = (l, w) => l / w * (1 - Math.exp(-L * w)) / L;
  const on = 90 - Math.min(Math.max(f.subMin ?? GM.roleMin.sub, 1), 89), gone = goalsBy(F, on);
  const s1 = race(S, goalsBy(F, Math.min(Math.max(f.stMin ?? GM.roleMin.start, 1), 90))), b1 = race(B, 1 - gone), w = P.pb * Math.exp(-L * gone);
  return { two: { p: (P.ps * s2 + P.pb * b2) / play, st: s2 }, three: { p: (P.ps * s3 + P.pb * b3) / play, st: s3 }, first: { p: (P.ps * s1 + w * b1) / (P.ps + w), st: s1 } };
}

/** An assist. null when the history has no play-by-play for him yet. */
export function assistPrice(f, ctx, role, PM, lg, xi = null) {
  const M = PM.assist, K = M.k, c = M.coef; if (f.xa == null) return null;
  const { ps, pb } = xi == null ? roleProbs(f, role) : { ps: xi === 'XI' ? 1 : 0, pb: xi === 'bench' ? role.benchOn : 0 };
  const pr = M.priors[f.pos] || M.priors.MID, xa90 = (f.xa + K.xa * pr.xa90) / (f.xmin / 90 + K.xa), sh90 = (f.sh + K.sh * pr.sh90) / (f.min / 90 + K.sh);
  const form = (f.xa8 + K.form * xa90) / (f.x8min / 90 + K.form), imp = ctx.imp ?? M.imp0;
  const at = (st) => Math.exp(c.b0 + c.lrm * Math.log(Math.max(st ? f.stMin ?? M.roleMin.start : f.subMin ?? M.roleMin.sub, 1) / 90) + c.lxa * Math.log(xa90)
    + c.form * Math.log(form / xa90) + c.lsh * Math.log(sh90) + c.limp * Math.log(imp / M.imp0) + (f.uimp != null ? c.du * Math.log(imp / f.uimp) : 0) + c.st * st);
  const cal = M.cal[lg][xi == null ? 'pre' : 'known'], one = (mu) => 1 - Math.exp(-cal.a * mu ** cal.k), s = one(at(1)), b = one(at(0));
  return { p: (ps * s + pb * b) / (ps + pb), st: s, xa90, xa8: form, sub: b };
}
