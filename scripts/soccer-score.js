// Soccer final score (12/31): one expected score a team; win / draw / win, the total and exact scores come off the two. No betting line goes in
// (the goalscorer model reads the line's goals, so it can't be the source). research/soccer_score.py fits it on rows this same file makes.
//   A club's attack and defense, on goals and on shot quality, stepped a game across every competition we read; clubs filed by ESPN id.
//   lv / lx / hm = a competition's level and home edge; LS = a league's strength, learned from games between leagues.
//   Once the lineups are out: datt = the eleven's shooting and creating against his usual eleven's, pres / opres = how many of the usual men start.
import fs from 'node:fs';
export const K = { kg: .015, kx: .05, dec: .95, kl: .003, kh: .001, kL: .005, qt: .22, qs: .06, new: -.12, out: -.15, last: 8, pn: 8, ph: 30, hu: .85 };
const LG = { 'usa.1': 'mls', 'eng.1': 'epl', 'esp.1': 'laliga', 'ita.1': 'seriea', 'ger.1': 'bundesliga', 'fra.1': 'ligue1', ucl: 'uefa.champions', uel: 'uefa.europa' };
export const lgOf = (s) => LG[s] || s;
const isLeague = (l) => /\.1$/.test(l) || ['mls', 'epl', 'laliga', 'seriea', 'bundesliga', 'ligue1'].includes(l), CROSS = /^uefa\./, YEAR = /^(mls|nor\.1|swe\.1|fin\.1|irl\.1|isl\.1)/;
const TOP = new Set(['epl', 'laliga', 'seriea', 'bundesliga', 'ligue1', 'mls']);
const seasonNo = (l, d) => { const [y, m] = d.split('-').map(Number); return YEAR.test(l) || m >= 7 ? y : y - 1; };
export const freshScore = () => ({ v: 1, T: {}, L: {}, LS: {}, P: {}, H: {}, done: {} });
const r4 = (x) => Math.round(x * 1e4) / 1e4, pri = (pos) => /^(F|CF|ST|LW|RW|LF|RF)/.test(pos || '') ? .36 : /^(D|G|CB|LB|RB|CD|SW)/.test(pos || '') ? .06 : .18;
const rate = (S, p) => { const [s, n] = S.P[p.pid] || [0, 0]; return (s + pri(p.gpos) * K.pn) / (n + K.pn); };
const club = (S, id) => S.T[id] || { ag: 0, dg: 0, ax: 0, dx: 0 }, level = (S, l) => S.L[l] || { g: .3, x: .3, h: .1 };
/** The 90 minutes' score: an extra-time goal doesn't count (books settle on 90). goals = [{ m, h, a }], the running score after each. */
export function in90(g) { const late = (g.goals || []).some((x) => x.m > 90); if (!late) return [g.home.score, g.away.score]; const b = g.goals.filter((x) => x.m <= 90).at(-1); return b ? [b.h, b.a] : [0, 0]; }
const across = (S, l, H, A) => { if (!CROSS.test(l)) return 0; const f = (t) => { const h = S.H[t]; return h ? S.LS[h] || 0 : K.out; }; return 2 * (f(H) - f(A)); };
function usual(S, t) { const G = S.T[t]?.g || [], u = {}; for (const b of G) for (const [p, m] of Object.entries(b)) u[p] = (u[p] || 0) + m / 90 / G.length; return { u, n: G.length }; }
/** The inputs for one side. xi / oxi = the eleven starters [{ pid, gpos }], or null before the lineups. */
export function feats(S, l, H, A, home, xi = null, oxi = null) {
  const me = club(S, home ? H : A), op = club(S, home ? A : H), L = level(S, l), sg = home ? 1 : -1, c = sg * across(S, l, H, A), a = usual(S, home ? H : A), b = usual(S, home ? A : H);
  const F = { bg: L.g + sg * L.h, rg: me.ag - op.dg + c, bx: L.x + sg * L.h, rx: me.ax - op.dx + c, n: a.n, on: b.n, datt: null, pres: null, opres: null };
  if (xi?.length === 11 && oxi?.length === 11 && a.n >= 4 && b.n >= 4 && me.u != null) { F.datt = xi.reduce((x, p) => x + rate(S, p), 0) - me.u; F.pres = xi.reduce((x, p) => x + (a.u[p.pid] || 0), 0) / 11; F.opres = oxi.reduce((x, p) => x + (b.u[p.pid] || 0), 0) / 11; }
  return F;
}
/** A final joins the ratings, once. g = { id, date, home: { score }, away, goals, players: [{ pid, side: 'h'|'a', gpos, starter, min, g, a, sh, sot, pk }], box: { h: { sh, sot }, a } }. */
export function applyScore(S, l, H, A, g) {
  l = lgOf(l); if (!H || !A || S.done[g.id] || g.home.score == null) return false; S.done[g.id] = g.date;
  const y = seasonNo(l, g.date), L = (S.L[l] ||= { g: .3, x: .3, h: .1 });
  if (isLeague(l)) for (const t of [H, A]) S.H[t] = l;
  for (const t of [H, A]) {
    const T = S.T[t];
    if (!T) { const z = TOP.has(l) && S.warm ? K.new : 0; S.T[t] = { ag: z, dg: z, ax: z, dx: z, y, g: [] }; }      // just promoted
    else { if (y > T.y) { for (const k of ['ag', 'dg', 'ax', 'dx']) T[k] *= K.dec; T.y = y; } T.d = g.date; }
    S.T[t].d = g.date;
  }
  const [hs, as] = in90(g), c = across(S, l, H, A), shots = (g.box?.h?.sh || 0) + (g.box?.a?.sh || 0) > 0, x = S.H[H] && S.H[A] && S.H[H] !== S.H[A] && CROSS.test(l);
  for (const [me, op, sg, pts, b, side] of [[H, A, 1, hs, g.box?.h, 'h'], [A, H, -1, as, g.box?.a, 'a']]) {
    const M = S.T[me], O = S.T[op], e = pts - Math.exp(L.g + sg * L.h + M.ag - O.dg + sg * c);
    if (x) { S.LS[S.H[me]] = (S.LS[S.H[me]] || 0) + K.kL * e / 2; S.LS[S.H[op]] = (S.LS[S.H[op]] || 0) - K.kL * e / 2; }
    M.ag += K.kg * e; O.dg -= K.kg * e; L.g += K.kl * e; L.h += K.kh * e * sg;
    if (shots) { const q = Math.max(.05, K.qt * (b?.sot || 0) + K.qs * Math.max((b?.sh || 0) - (b?.sot || 0), 0)), f = q - Math.exp(L.x + sg * L.h + M.ax - O.dx + sg * c); M.ax += K.kx * f; O.dx -= K.kx * f; L.x += K.kl * f; }
    const men = g.players.filter((p) => p.side === side), xi = men.filter((p) => p.starter);
    if (xi.length === 11) { const v = xi.reduce((s, p) => s + rate(S, p), 0); M.u = M.u == null ? v : K.hu * M.u + (1 - K.hu) * v; M.g = [...(M.g || []), Object.fromEntries(men.filter((p) => p.min > 0).map((p) => [p.pid, p.min]))].slice(-K.last); }
    for (const p of men) if (p.min > 0) { const [s, n] = S.P[p.pid] || [0, 0], w = .5 ** (p.min / 90 / K.ph); S.P[p.pid] = [s * w + .15 * ((p.g || 0) - (p.pk || 0)) + .2 * (p.sot || 0) + .03 * ((p.sh || 0) - (p.sot || 0)) + .4 * (p.a || 0), n * w + p.min / 90, g.date]; }
  }
  return true;
}
/** Smaller file: rounded, and only men and games from the last 400 / 60 days. */
export function trimScore(S, today) {
  const ago = (n) => new Date(Date.parse(today) - n * 864e5).toISOString().slice(0, 10), a = ago(400), b = ago(60);
  for (const [k, v] of Object.entries(S.P)) if (v[2] < a) delete S.P[k]; else S.P[k] = [r4(v[0]), r4(v[1]), v[2]];
  for (const [k, d] of Object.entries(S.done)) if (d < b) delete S.done[k];
  for (const [k, T] of Object.entries(S.T)) if (T.d < ago(800)) delete S.T[k]; else for (const z of ['ag', 'dg', 'ax', 'dx', 'u']) if (T[z] != null) T[z] = r4(T[z]);
  return S;
}
export const modelAt = (url) => { try { return JSON.parse(fs.readFileSync(url, 'utf8')); } catch (e) { return null; } };
/** Expected goals { h, a, xi } off the fitted weights: M.pre before the lineups, M.xi once both are out. */
export function scoreOf(S, M, l, H, A, xh = null, xa = null, neutral = false) {
  l = lgOf(l); const f = [feats(S, l, H, A, true, xh, xa), feats(S, l, H, A, false, xa, xh)]; if (neutral) { const L = level(S, l); for (const x of f) { x.bg = L.g; x.bx = L.x; } }
  if (f.some((x) => x.n < 4 || x.on < 4)) return null;
  const w = f[0].datt != null && f[1].datt != null ? M.xi : M.pre, mu = (x) => Math.exp(w.b0 + w.cols.reduce((s, c, i) => s + w.b[i] * x[c], 0)); return { h: mu(f[0]), a: mu(f[1]), xi: w === M.xi ? 1 : 0 };
}
