// RB rushing yards: his share of the carries among the backs available tonight, the run defense this season, his last
// game's snaps and his yards a carry this season, on top of the shipped projection (12/28). research/rush_room.py has
// the test and the fit; the numbers live in research/depth_model.json `rush_room`.
import fs from 'node:fs';
const P = JSON.parse(fs.readFileSync(new URL('../research/depth_model.json', import.meta.url), 'utf8')).rush_room;
const isBack = (p) => p === 'RB' || p === 'FB';

/**
 * What the correction reads, for one target week. runDef: defteam -> [{season, week, yds}] (every rush allowed).
 * Returns { features(pid, team, opp), scale(mu, f) }; scale is the multiplier on the shipped projection.
 */
export function rushRoom({ season, week, roster, outIds, snapLog, rushLog, runDef }) {
  const before = (g) => g.season < season || (g.season === season && g.week < week);
  const games = new Map();                                       // pid -> his games since last season, snaps joined to carries
  const logOf = (pid) => {
    if (games.has(pid)) return games.get(pid);
    const ru = new Map((rushLog.get(pid) ?? []).map(g => [`${g.season}|${g.week}`, g]));
    const l = (snapLog.get(pid) ?? []).filter(g => g.season >= season - 1 && before(g) && g.pct > 0)
      .map(g => { const r = ru.get(`${g.season}|${g.week}`); return { season: g.season, week: g.week, snap: g.pct, car: r?.car ?? 0, cy: r?.cy ?? 0 }; });
    games.set(pid, l); return l;
  };
  // the team's own weeks this season, from its runs
  const weeks = new Map();
  for (const l of rushLog.values()) for (const g of l) if (g.season === season && g.week < week) (weeks.get(g.team) ?? weeks.set(g.team, new Set()).get(g.team)).add(g.week);
  const carries = (pid, team) => {
    const l = logOf(pid); if (!l.length) return 0.6;
    let c = 0, n = 0;
    l.forEach((g, i) => { const d = 0.5 ** ((l.length - 1 - i) / P.half_life) * P.off ** (season - g.season); c += d * g.car; n += d; });
    const last = l[l.length - 1], miss = [...(weeks.get(team) ?? [])].filter(w => last.season < season || w > last.week).length;
    return (c + P.k * P.car0) / (n + P.k) * 0.5 ** (miss / P.stale) + 0.3;
  };
  const rooms = new Map();
  const room = (team) => {
    if (rooms.has(team)) return rooms.get(team);
    const m = new Map(); let T = 0;
    for (const [pid, p] of roster) if (p.team === team && isBack(p.position) && !outIds.has(pid)) { const c = carries(pid, team); m.set(pid, c); T += c; }
    const r = { m, T }; rooms.set(team, r); return r;
  };
  return {
    features(pid, team, opp) {
      const { m, T } = room(team), c = m.get(pid) ?? carries(pid, team), tot = m.has(pid) ? T : T + c;
      const l = logOf(pid), l3 = l.slice(-3), now = l.filter(g => g.season === season), sum = (a, k) => a.reduce((n, g) => n + g[k], 0);
      const d = (runDef.get(opp) ?? []).filter(before), cur = d.filter(g => g.season === season), prev = d.filter(g => g.season === season - 1);
      const base = 0.5 * (prev.length ? sum(prev, 'yds') / prev.length : 115) + 57.5;
      return { share: c / tot, q: Math.log(c / tot + 0.05), def: Math.log((sum(cur, 'yds') + 4 * base) / (cur.length + 4) / 115),
        defYds: cur.length ? sum(cur, 'yds') / cur.length : null,
        snap: l.length ? Math.log((l[l.length - 1].snap + 0.1) / (sum(l3, 'snap') / l3.length + 0.1)) : 0,
        ypc: Math.log((sum(now, 'cy') + 80 * 3.7) / (sum(now, 'car') + 80) / 3.7) };
    },
    scale(mu, f) {
      if (!P || !(mu > 0)) return 1;
      const z = P.a + P.b.lmu * Math.log(mu) + P.b.q * f.q + P.b.def * f.def + P.b.snap * f.snap + P.b.ypc * f.ypc;
      return Math.sqrt(Math.exp(z) / mu);                        // the geometric mean of the two projections, over the shipped one
    },
  };
}
