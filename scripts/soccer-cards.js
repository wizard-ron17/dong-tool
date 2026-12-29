// Ron's Goal Tool — player cards ("to be booked": a yellow or a red, 12/29): the price, off the same history as goals.
// Fitted in research/soccer_cards.py for all eight leagues at once and read from soccer/cards-model.json; nothing here fits.
// research/soccer_cards_parity.mjs checks this file against the research. The price is IF HE PLAYS; st is the same if he starts.
import { roleProbs } from './soccer-shots.js';

/** f: goalFeatures + cardFeatures; t: cardTeam; ctx: { imp, oppImp, home }; role: his league's role model. null before the history has fouls for his games' sides. */
export function cardPrice(f, t, ctx, role, M, lg, xi = null) {
  if (f.cmin == null) return null;
  const { ps, pb } = xi == null ? roleProbs(f, role) : { ps: xi === 'XI' ? 1 : 0, pb: xi === 'bench' ? role.benchOn : 0 };
  const pos = M.priors[f.pos] ? f.pos : 'MID', q = M.priors[pos], K = M.k, c = M.coef, n = f.cmin / 90, ln = Math.log, imp = ctx.imp ?? M.imp0, opp = ctx.oppImp ?? M.imp0;
  const c90 = (f.cards + K.c * q.c90) / (n + K.c), f90 = (f.fc + K.f * q.f90) / (n + K.f), w90 = (f.fw + K.f * q.w90) / (n + K.f), f8 = (f.fc8 + K.f8 * f90) / (f.c8min / 90 + K.f8);
  const base = c.b0 + c.lc * ln(c90 / q.c90) + c.lf * ln(f90) + c.form * ln(f8 / f90) + c.lw * ln(w90) + c.ltc * ln(t.tyc / t.lyc) + c.loc * ln(t.oyca / t.lyc) + c.ltf * ln(t.tfl / t.lfl) + c.lof * ln(t.ofla / t.lfl)
    + c.lev * ln(t.lyc / M.lyc0) + c.gap * ln(imp / opp) + c.tot * ln((imp + opp) / (2 * M.imp0)) + c.home * (ctx.home ? 1 : 0) + (c['is' + pos] || 0);
  const cal = M.cal[lg][xi == null ? 'pre' : 'known'], at = (st) => 1 - Math.exp(-cal.a * Math.exp(base + c.lrm * ln(Math.max(st ? f.stMin ?? M.roleMin.start : f.subMin ?? M.roleMin.sub, 1) / 90) + c.st * st) ** cal.k), s = at(1), b = at(0);
  return { p: (ps * s + pb * b) / (ps + pb), st: s, sub: b, c90, f90, f8, w90 };
}
