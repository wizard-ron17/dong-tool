// 1+ stolen base, a price for every starting batter: the chance he's on first, how often he goes, how often he's safe, and who's trying to stop him.
// Weights: research/mlb_steal.json (research/mlb_steal.py). The live build and research/mlb_steal_parity.mjs both run THIS file.
// Every record is [on first, attempts, steals, trips] for this season, then the same four for last season, which counts half.
const logit = (p) => Math.log(p / (1 - p)), sh = (n, s, K, p) => (s + K * p) / (n + K);
export const newRun = () => ({ bat: {}, cat: {}, arm: {}, lg: new Array(8).fill(0) });
/** A new season: this one becomes last one, and the one before that is forgotten. */
export function rollRun(r) { const f = (x) => { for (let i = 0; i < 4; i++) { x[i + 4] = x[i]; x[i] = 0; } return x; }; for (const m of [r.bat, r.cat, r.arm]) for (const [k, x] of Object.entries(m)) if (!f(x).some((v) => v)) delete m[k]; f(r.lg); }
/** One batter's finished game. a = { b, cat (the other side's starting catcher), sp (their starter), on (times on first: singles, walks, hit by pitch), att, sb, pa }. */
export function addRun(r, a) { const v = [a.on, a.att, a.sb, a.pa]; for (const x of [r.bat[a.b] ??= new Array(8).fill(0), a.cat ? r.cat[a.cat] ??= new Array(8).fill(0) : null, a.sp ? r.arm[a.sp] ??= new Array(8).fill(0) : null, r.lg]) if (x) for (let i = 0; i < 4; i++) x[i] += v[i]; }
const Z = new Array(8).fill(0);
/** g = { b, cat, sp, L (1 = the starter throws left), h (1 = home), slot }, S = mlb_steal.json -> the chance of 1+ steal, if he starts. */
export function steal(r, g, S) {
  const u = (x, i) => x[i] + 0.5 * x[i + 4], l = r.lg, lg = (i) => l[i] + 0.1 * (l[4] ? l[i + 4] : l[i]), ar = lg(1) / lg(0), sr = lg(2) / lg(1), B = r.bat[g.b] ?? Z, C = r.cat[g.cat] ?? Z, A = r.arm[g.sp] ?? Z;
  const att = Math.log(sh(u(B, 0), u(B, 1), 15, ar) / ar), x = [1, att, att ** 2, logit(sh(u(B, 1), u(B, 2), 15, sr)) - logit(sr), Math.log(sh(u(B, 3), u(B, 0), 60, 0.235) / 0.235), Math.log(sh(u(C, 0), u(C, 1), 200, ar) / ar), logit(sh(u(C, 1), u(C, 2), 30, sr)) - logit(sr), Math.log(sh(u(A, 0), u(A, 1), 80, ar) / ar), g.L ? 1 : 0, g.h ? 1 : 0, g.slot <= 2 ? 1 : 0, g.slot >= 8 ? 1 : 0, Math.log(ar / 0.09)];
  return 1 / (1 + Math.exp(-x.reduce((s, v, i) => s + v * S.b[i], 0)));
}
