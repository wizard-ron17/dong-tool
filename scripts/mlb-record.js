// The record of the MLB engine's boards (mlb/engine-record.json). Every night's prices are frozen before first pitch and graded when that day is read.
// Shared by the daily build (build-mlb-engine.js) and the 2026 replay that fills it before the first season (research/mlb_record_seed.mjs).
//   open   { date: [row] }            priced, not graded yet; a game keeps the last prices from before it started
//   nights { date: [row] }            the last few graded nights in full
//   days   { date: { kind: [n, overs, overs we said, top-10 n, top-10 overs, top-10 said, total miss, total log loss] } }
//   cal    { season: { kind: 10 x [n, chance added up, hits] } }     by the chance we gave the Over at the line the board quoted
//   replay the last date that was replayed afterwards, not priced live
// row = [0 hitter / 1 starter, id, name, team, opponent, home, game, { kind: [projection, number he needs, chance, (what he did)] }]
export const BAT = { h: 'h', s1: 's1', d2: 'd2', d3: 'd3', hr: 'hr', tb: 'tb', r: 'r', rbi: 'rbi', hrr: 'hrr', k: 'bk', bb: 'bbb', sb: 'sb' }, ARM = { outs: 'outs', k: 'pk', h: 'ph', bb: 'pbb', er: 'er' };
const KEEP = 5, r3 = (x) => +x.toFixed(3), sum = (A) => A.reduce((s, v) => s + v, 0);
/** His line: the number whose chance is nearest even. A = [chance of 1+, 2+, ...]. mlb/boards.js picks it the same way. */
export const line = (A) => A.reduce((b, p, i) => Math.abs(p - 0.5) < Math.abs(A[b] - 0.5) ? i : b, 0) + 1;
const entry = (A, mu) => { const n = line(A); return [r3(mu ?? sum(A)), n, r3(A[n - 1])]; };
/** One game of engine.json -> its rows. */
export function rowsOf(g) {
  const t = [g.away, g.home], out = [];
  for (const h of [0, 1]) {
    for (const b of g.bats[h]) out.push([0, b.id, b.n, t[h], t[1 - h], h, g.pk, Object.fromEntries(Object.entries(BAT).filter(([k]) => b[k] != null).map(([k, v]) => [v, entry([b[k]].flat())]))]);
    const a = g.arms[h]; if (a) out.push([1, a.id, a.n, t[h], t[1 - h], h, g.pk, Object.fromEntries(Object.entries(ARM).map(([k, v]) => [v, entry(a[k], a.avg?.[k])]))]);
  }
  return out;
}
export const blank = () => ({ replay: null, days: {}, cal: {}, nights: {}, open: {} });
/** Tonight's prices. A started game's rows stay as they were. */
export function freeze(R, date, games) { const was = R.open[date] || [], now = games.filter((g) => !g.started), ids = new Set(now.map((g) => g.pk)); R.open[date] = [...was.filter((r) => !ids.has(r[6])), ...now.flatMap(rowsOf)]; }
/** Grade one day. got(row) = { kind: what he did }, or null when he didn't start (a book would void it, and so do we). */
export function grade(R, date, rows, got) {
  const night = [], by = {};
  for (const r of rows) { const g = got(r); if (!g) continue; const e = {}; for (const [k, x] of Object.entries(r[7])) if (g[k] != null) { e[k] = [...x.slice(0, 3), g[k]]; (by[k] ??= []).push(e[k]); } night.push([...r.slice(0, 7), e]); }
  if (!night.length) return 0; const C = R.cal[date.slice(0, 4)] ??= {}, D = R.days[date] = {};
  for (const [k, L] of Object.entries(by)) {
    L.sort((a, b) => b[0] - a[0]); const over = (x) => x[3] >= x[1] ? 1 : 0, top = L.slice(0, 10), ll = (x) => { const p = Math.min(0.997, Math.max(0.003, x[2])); return -Math.log(over(x) ? p : 1 - p); };
    D[k] = [L.length, sum(L.map(over)), r3(sum(L.map((x) => x[2]))), top.length, sum(top.map(over)), r3(sum(top.map((x) => x[2]))), r3(sum(L.map((x) => Math.abs(x[3] - x[0])))), r3(sum(L.map(ll)))];
    const c = C[k] ??= Array.from({ length: 10 }, () => [0, 0, 0]); for (const x of L) { const b = c[Math.min(9, Math.floor(x[2] * 10))]; b[0]++; b[1] = r3(b[1] + x[2]); b[2] += over(x); }
  }
  R.nights[date] = night; for (const d of Object.keys(R.nights).sort().slice(0, -KEEP)) delete R.nights[d]; return night.length;
}
/** What a day read by mlb-day.js says each man did. */
export function results(day) {
  const B = new Map(day.bats.filter((b) => b.start && b.x).map((b) => [b.g + '|' + b.b, b])), A = new Map(day.arms.filter((a) => a.gs && a.x).map((a) => [a.g + '|' + a.p, a]));
  return ([kind, id, , , , , g]) => {
    if (kind) { const a = A.get(g + '|' + id); return a ? { outs: a.outs, pk: a.k, ph: a.x[0], pbb: a.bb, er: a.x[1] } : null; }
    const b = B.get(g + '|' + id); if (!b) return null; const [h, d2, d3, hr, k, bb, r, rbi] = b.x; return { h, s1: h - d2 - d3 - hr, d2, d3, hr, tb: h + d2 + 2 * d3 + 3 * hr, r, rbi, hrr: h + r + rbi, bk: k, bbb: bb, sb: b.sb };
  };
}
