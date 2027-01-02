// The MLB models' memory, and tonight's prices. One memory for everything: the trip engine (mlb-engine.js), how far starters go (leash, hook, trust),
// and steals (mlb-steal.js). A finished day (mlb-day.js) is added once, whole, in order. The live build (build-mlb-engine.js) and the replay
// (research/mlb_live_check.mjs) both run THIS file.
import * as E from './mlb-engine.js'; import { playNight, leash, addLeash } from './mlb-sim.js'; import { newRun, rollRun, addRun, steal } from './mlb-steal.js';
const day = 864e5, before = (d, n) => new Date(Date.parse(d) - n * day).toISOString().slice(0, 10), gap = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / day), rd = (x, n) => +x.toFixed(n);
export const newMemory = (y) => ({ y, d: null, wait: [], st: E.newState(), run: newRun(), use: {}, trust: {}, out: {}, pen: {}, hand: {}, th: {}, line: {}, sprint: {} });
/** A new season, before its first day is priced or added. */
export function newYear(m, y) {
  if (+y === +m.y) return; E.roll(m.st, 0.6); rollRun(m.run); for (const a of Object.values(m.use)) { a[0] *= 0.5; a[1] *= 0.5; a[2] = 0; a[3] *= 0.5; } for (const a of Object.values(m.trust)) for (let i = 0; i < 4; i++) a[i] *= 0.5; m.y = +y; speeds(m);
}
export const speeds = (m) => { m.st.spd = { ...m.sprint[m.y - 2], ...m.sprint[m.y - 1] }; };      // past seasons only, as fitted
/** The side a batter takes against a hand: what he has done before, or (never seen) his listed side. */
const side = (m, b, t, code) => { const h = m.hand[b]; if (!h) return code === 'L' ? 1 : code === 'R' ? 0 : code === 'S' ? 1 - t : 0; const s = h[t] || h[1 - t]; return s === 2 ? 1 : s === 1 ? 0 : 1 - t; };
/** Add one finished day (mlb-day.js's readDay). M = mlb_engine_model.json, hook = mlb_hook.json. score = keep track of our own misses (off only for the first replayed season). */
export function addDay(m, D, M, hook, score = true) {
  if (D.pa.length || D.farmB.length || D.farmP.length) newYear(m, D.d.slice(0, 4)); const st = m.st, W = new Map(D.games.map((g) => [g.g, g])), slot = new Map(), starters = D.bats.filter((b) => b.start);
  for (const a of D.pa) { m.th[a.p] = a.t; (m.hand[a.b] ??= [0, 0])[a.t] |= a.s ? 2 : 1; } for (const b of starters) slot.set(b.g + '|' + b.b, b.slot);
  if (D.pa.length) {
    E.newDay(st, M); for (const b of starters) { const t = m.th[b.sp] ?? 0; E.addTrips(st, b.b, side(m, b.b, t) === t, b.pa, M, b.h, b.slot); }
    const bf = new Map(), seen = new Map(), est = new Map(); for (const a of D.pa) { const g = W.get(a.g), k = a.g + '|' + a.b + '|' + a.p, n = seen.get(k) || 0; seen.set(k, n + 1); E.add(st, { ...a, v: g.v, temp: g.w[0], wind: g.w[1], tto: a.sp ? n : 0, slot: slot.get(a.g + '|' + a.b) ?? 9 }, score ? M : undefined); if (a.sp) { const q = a.g + '|' + a.p; bf.set(q, (bf.get(q) || 0) + 1); est.set(q, (est.get(q) || 0) + hook.pc[a.e]); } } for (const [k, n] of bf) E.addStart(st, k.split('|')[1], n);
    for (const b of D.bats) addRun(m.run, { b: b.b, cat: b.cat, sp: b.sp, on: b.on, att: b.att, sb: b.sb, pa: b.pa });
    for (const a of D.arms) {
      if (a.gs) { m.use[a.p] = addLeash(m.use[a.p], a.pit, est.get(a.g + '|' + a.p) ?? a.pit); const t = m.trust[a.p] ?? [0, 0, 0, 0]; m.trust[a.p] = [0.93 * t[0] + 1, 0.93 * t[1] + (a.outs >= 18 ? 1 : 0), t[2] + a.bf, t[3] + a.k - a.bb]; } else { const p = m.pen[a.team] ??= {}; p[D.d] = (p[D.d] || 0) + a.pit; }
      (m.out[a.p] ??= []).push([D.d, a.pit, a.gs, 0, a.team, a.outs]);
    }
  }
  for (const [b, ...x] of D.farmB) E.addFarmBat(st, b, x); for (const [p, l, pit, gs, n, k, bb] of D.farmP) { if (l === 11) E.addFarm(st, p, n, k, bb); if (pit) (m.out[p] ??= []).push([D.d, pit, gs, 1]); }
  for (const x of D.px) E.addPitches(st, x); const f = new Map(); for (const x of D.px) { const y = f.get(x.p) ?? [0, 0]; y[0] += x.fn; y[1] += x.fs; f.set(x.p, y); } for (const [p, [n, s]] of f) E.addVelo(st, p, n, s);
  const side9 = new Map(); for (const b of starters) { const k = b.g + '|' + b.h; if (!side9.has(k)) side9.set(k, []); side9.get(k).push(b); }
  for (const [k, x] of side9) if (x.length === 9 && x[0].team) { const [g, h] = k.split('|'), t = m.th[x[0].sp] ?? 0, v = { d: D.d, b: x.sort((p, q) => p.slot - q.slot).map((b) => b.b), c: side9.get(g + '|' + (1 - h))?.[0].cat ?? null }, o = m.line[x[0].team] ??= {}; o[t] = v; o.last = t; }
  const old = before(D.d, 36); for (const p in m.pen) for (const d in m.pen[p]) if (d < before(D.d, 4)) delete m.pen[p][d]; for (const p in m.out) { const h = m.out[p]; while (h.length > 1 && h[0][0] < old) h.shift(); } m.d = D.d;
}
/** The line-up to expect before one is posted: the club's last one against this hand if it's from the past week, else its last one. skip(id) = can't play; the other line-up's men fill in. Graded in research/mlb_spot_gate.py: 81% of the nine start, and it costs the prices nothing. -> { b: nine ids, c: catcher } */
export function expect(m, team, t, d, skip = () => false) { const o = m.line[team]; if (!o) return null; const a = o[t], z = o[o.last], x = a && gap(a.d, d) <= 7 ? a : z, more = [z, a, o[0], o[1]].filter(Boolean).flatMap((q) => q.b), use = new Set(x.b.filter((b) => !skip(b))), b = x.b.map((p) => { if (!skip(p)) return p; const n = more.find((q) => !use.has(q) && !skip(q)); if (n) use.add(n); return n ?? null; }); return { b, c: x.c && !skip(x.c) ? x.c : null }; }
/** What the hook needs to know about tonight's starter (research/mlb_leash.py, same inputs in the same order). -> [pitches he should go, starts this season, his pitches a trip against average, how often he gets through six less .37, strikeouts less walks a batter less .135] */
export function starter(m, p, team, d, L) {
  const [u0, ns, eff] = leash(m.use[p]), U = (rd(u0, 3) - 82) / 10, t = m.trust[p] ?? [0, 0, 0, 0], h = (m.out[p] ?? []).filter((a) => a[0] < d), rec = h.filter((a) => gap(a[0], d) <= 35), on = rec.length ? 1 : 0, avg = (x) => x.reduce((s, v) => s + v, 0) / x.length, pen = on ? avg(rec.map((a) => 1 - a[2])) : 0, mx = Math.max(0, ...rec.map((a) => a[1])) / 10, l3 = on ? avg(rec.slice(-3).map((a) => a[1])) / 10 : 0, la = on ? rec.at(-1)[1] / 10 : 0, z = h.at(-1), off = z ? gap(z[0], d) : 99, mo = d.slice(5, 7), fm = on && rec.at(-1)[3] ? 1 : 0, pen3 = [1, 2, 3].reduce((s, i) => s + (m.pen[team]?.[before(d, i)] || 0), 0) / 150;
  const x = [1, U, on * (mx - 9), on * (la - 8.5), on * (l3 - 8.5), pen, pen * mx, (pen > 0) * Math.max(0, 4 - mx), 1 - on, (1 - on) * U, +(off > 60 && !!z), +!z, +(ns < 3), on * Math.max(0, 6 - mx), U * pen, +(mo === '03' || mo === '04'), +(mo === '09'), +(off <= 4 && !!z && !!z[2]), +(off === 5 && !!z && !!z[2]), pen3 - 1, fm, fm * (mx - 9), fm * Math.max(0, 6 - la)];
  return [rd(Math.min(105, Math.max(15, 10 * x.reduce((s, v, i) => s + v * L.b[i], 0))), 2), ns, rd(eff, 4), rd((t[1] + 5 * 0.37) / (t[0] + 5) - 0.37, 4), rd((t[3] + 150 * 0.135) / (t[2] + 150) - 0.135, 4)];
}
/** Is tonight's listed starter an opener, and who takes over? (research/mlb_bulk.py, same inputs in the same order.) Flagged when nothing in his last five outings passed 45 pitches. skip(id) = can't be him tonight: hurt, gone, or starting in the next two days.
 *  -> null (an ordinary starter) or [[id, chance he's the long man], ...], likeliest first; what's left over is the whole pen */
export function follower(m, p, team, d, K, skip = () => false) {
  const own = (q) => (m.out[q] ?? []).filter((a) => !a[3] && a[0] < d && a[0].slice(0, 4) === d.slice(0, 4) && gap(a[0], d) <= 35), me = own(p).slice(-5); if (me.length < 3 || Math.max(...me.map((a) => a[1])) > K.max) return null;
  const C = []; for (const q in m.out) { if (+q === +p || m.out[q].at(-1)[0] < before(d, K.back) || skip(+q)) continue; const h = own(q).filter((a) => a[4] === team && gap(a[0], d) <= K.back); if (!h.length) continue; const rest = gap(h.at(-1)[0], d), mx = Math.max(...h.slice(-4).map((a) => a[1])), gs = h.reduce((s, a) => s + a[2], 0) / h.length; if (rest < 3 || mx < K.min) continue;
    const x = [1, rest === 3, rest === 4, rest === 5 || rest === 6, rest === 7 || rest === 8, rest >= 10, h.some((a) => !a[2] && a[5] >= 9), gs > 0 && gs < 1, gs === 1, (h.at(-1)[1] - 60) / 20, (mx - 75) / 20]; C.push([+q, Math.exp(x.reduce((s, v, i) => s + v * K.w[i], 0))]); }
  const z = 1 + C.reduce((s, c) => s + c[1], 0); return C.map(([q, e]) => [q, e / z]).sort((a, b) => b[1] - a[1]);
}
/** An opener is pulled sooner than his own recent outings say (mlb_bulk.json's open, fitted in mlb_bulk_sim.mjs). */
const short = (L, f) => f ? [rd(f > 2 ? f : L[0] * f, 2), ...L.slice(1)] : L;      // over 2 = an announced plan, in pitches
/** Tonight. g = { pk, v (park), d, temp, wind (mph toward center, minus = in), sides: [away, home] each { team, opp, sp (the starter they FACE), spT ('L' / 'R'), cat (the catcher they face), runs (what the market expects them to score, if known), bats: 9 x { b, s ('L' / 'R' / 'S') } } }.
 *  A side facing an opener carries opener: mlb_bulk.json's open (or the pitches an announced plan gives him), and bulk: { p, q }, the long man behind the opener they face and his chance of coming in; -> r.arm2[side], his line if he does.
 *  C = { M, R (compiled runs), L (mlb_leash.json), S (mlb_steal.json), N } -> mlb-sim.js's result, with sb: [side][spot] the chance of 1+ steal. */
export function price(m, g, C) {
  newYear(m, g.d.slice(0, 4)); const sides = g.sides.map((x) => { const t = m.th[x.sp] ?? (x.spT === 'L' ? 1 : 0), l = m.st.penL[x.opp], tl = l ? l[1] / l[0] : 0.27; return { sp: x.sp, tSp: t, opp: x.opp, runs: x.runs, leash: short(starter(m, x.sp, x.opp, g.d, C.L), x.opener), ...(x.bulk ? { bulk: { ...x.bulk, t: m.th[x.bulk.p] ?? 0, s: x.bats.map((b) => side(m, b.b, m.th[x.bulk.p] ?? 0, b.s)), leash: starter(m, x.bulk.p, x.opp, g.d, C.L) } } : {}), bats: x.bats.map((b) => ({ b: b.b, s: side(m, b.b, t, b.s), sPen: side(m, b.b, 0, b.s) * (1 - tl) + side(m, b.b, 1, b.s) * tl })) }; });
  const r = playNight(m.st, { pk: g.pk, v: g.v, temp: g.temp, wind: g.wind, sides }, C.M, C.R, C.N ?? 10000); r.sb = g.sides.map((x, h) => x.bats.map((b, i) => steal(m.run, { b: b.b, cat: x.cat, sp: x.sp, L: sides[h].tSp, h, slot: i + 1 }, C.S))); r.leash = sides.map((x) => x.leash); r.leash2 = sides.map((x) => x.bulk?.leash[0] ?? 0); r.why = g.sides.map((x, h) => x.bats.map((b, i) => homerWhy(m, g, r, h, b, i + 1, C.M))); return r;
}
/** Homers for men who aren't in the nine we expect, if they start: the trip model's own night (no game played out), brought to the level the played-out game gave the nine beside them. g and r = price()'s, men = [{ h (side), b, s, slot }]. -> [{ hr: [1+, 2+], why }] */
export function ifHeStarts(m, g, r, C, men) {
  const one = (h, b, slot) => { const x = g.sides[h], t = m.th[x.sp] ?? (x.spT === 'L' ? 1 : 0), l = m.st.penL[x.opp], tl = l ? l[1] / l[0] : 0.27, s = side(m, b.b, t, b.s), q = { b: b.b, s, sPen: side(m, b.b, 0, b.s) * (1 - tl) + side(m, b.b, 1, b.s) * tl }, D = E.night(m.st, { b: b.b, sp: x.sp, opp: x.opp, s, sPen: q.sPen, tSp: t, h, v: g.v, slot, temp: g.temp, wind: g.wind, bf: r.leash[h][0] / 3.9 }, C.M).hr; return { p: [1 - D[0], 1 - D[0] - D[1]], why: homerWhy(m, g, r, h, b, slot, C.M) }; };
  const up = [0, 1].map((h) => { let a = [0, 0], z = [0, 0]; g.sides[h].bats.forEach((b, i) => { const q = one(h, b, i + 1).p, D = r.bat[h][i].hr; a[0] += 1 - D[0]; a[1] += 1 - D[0] - D[1]; z[0] += q[0]; z[1] += q[1]; }); return [a[0] / z[0], a[1] / z[1]]; });
  return men.map((x) => { const q = one(x.h, x, x.slot); return { hr: q.p.map((p, i) => rd(Math.min(0.6, p * up[x.h][i]), 4)), why: q.why }; });
}
/** Why his homer price is what it is, on the log scale: what each group of inputs adds to his chance on a trip (strikeouts and walks count too: they're trips that can't be a homer), his trips against the starter, the long man
 *  behind an opener and the pen weighed by how many of each he'll see. 'game' = the betting total against what we'd have said (g.x), and home field. Against the league's average, so the caller takes the slate's average out (mlb-homers.js). */
export const PARTS = ['power', 'pitcher', 'hand', 'park', 'weather', 'slot', 'game'];
const PART = E.FEAT.map((f) => /^(bat|newBat|farmBat|speed|bat_.*)$/.test(f) ? 'power' : /^(sp|pen|isPen|newArm|arm_.*|velo|veloUp|farm|tto.)$/.test(f) ? 'pitcher' : /^(batL|same|sameL)$/.test(f) ? 'hand' : f === 'park' ? 'park' : /^(temp|wind)$/.test(f) ? 'weather' : f === 'slot' ? 'slot' : f === 'home' ? 'game' : null);
function homerWhy(m, g, r, h, b, slot, M) {
  const st = m.st, x = g.sides[h], t = m.th[x.sp] ?? (x.spT === 'L' ? 1 : 0), l = st.penL[x.opp], tl = l ? (l[1] + 60) / (l[0] + 220) : 0.27, c = { b: b.b, h, v: g.v, slot, temp: g.temp ?? 72, wind: g.wind ?? 0 }, hand = (q) => side(m, b.b, q, b.s), pa = E.usualPA(M, h, slot) + E.lift(st, b.b, hand(t) === t, M);
  const seen = (n) => Math.min(0.95, Math.max(0.1, (n - slot + 5) / 9 / pa)), bf = r.leash[h][0] / 3.9, a = seen(bf), B = x.bulk, tb = B && (m.th[B.p] ?? 0), a2 = B ? B.q * Math.max(0, seen(bf + r.leash2[h] / 3.9) - a) : 0, out = Object.fromEntries(PARTS.map((k) => [k, 0])), up = r.x?.[h] ?? null; out.slot = Math.log(pa);
  for (const [w, q] of [[a, { ...c, p: x.sp, t, s: hand(t), tto: 0 }], ...(a2 ? [[a2, { ...c, p: B.p, t: tb, s: hand(tb), tto: 0 }]] : []), [1 - a - a2, { ...c, pen: 1, pt: x.opp, t: tl, s: hand(0) * (1 - tl) + hand(1) * tl, tto: 0 }]]) for (let j = 0; j < 4; j++) {
    const { x: f, L } = E.feats(st, j, q, M), n = M.node[E.NODE[j]].b, d = M.damp?.[j] ?? 1; let z = L + n[0]; for (let i = 1; i < n.length; i++) z += d * n[i] * f[i]; const p = E.expit(z), k = w * (j === 3 ? 1 - p : -p); for (let i = 1; i < n.length; i++) if (PART[i] && f[i]) out[PART[i]] += k * d * n[i] * f[i]; if (up !== null && M.env) out.game += k * (M.env[1][j] * up + (M.env[2]?.[j] ?? 0) * (h - 0.5));
  }
  return PARTS.map((k) => rd(out[k], 3));
}
// The memory as JSON: numbers cut to what matters, arrays brought back as the typed arrays the engine expects.
const cut = (x) => Array.from(x, (v) => +v.toPrecision(9)), cut7 = (x) => Array.from(x, (v) => +v.toPrecision(7)), each = (o, f) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]));
export function save(m) { const s = m.st; return JSON.stringify({ ...m, st: { ...s, bat: each(s.bat, (x) => x.map(cut7)), pit: each(s.pit, (x) => x.map(cut7)), pen: each(s.pen, (x) => x.map(cut7)), lg: s.lg.map(cut), park: each(s.park, cut), bf: each(s.bf, (b) => b.map((v) => v == null ? null : +v.toPrecision(9))), trips: each(s.trips, cut), vel: each(s.vel, cut), farm: each(s.farm, cut), farmB: each(s.farmB, cut), cal: cut(s.cal), spd: undefined }, use: each(m.use, cut), trust: each(m.trust, cut) }); }
export function load(text) { const m = JSON.parse(text), s = m.st, F = (x) => Float64Array.from(x); for (const k of ['bat', 'pit', 'pen']) s[k] = each(s[k], (x) => x.map(F)); s.lg = s.lg.map(F); s.park = each(s.park, F); s.cal = F(s.cal); speeds(m); return m; }
