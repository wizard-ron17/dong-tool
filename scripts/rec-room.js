// Receptions and receiving yards: his share of the targets among the receivers, tight ends and backs available tonight, his
// last game's snaps, how much his team throws this season, and his own yards a target and catch rate this season, on top of
// the shipped projection (12/28). The rushing step's twin (rush-room.js). research/rec_room.py has the test and the fit;
// the numbers live in research/depth_model.json `rec_room`.
import fs from 'node:fs';
const P = JSON.parse(fs.readFileSync(new URL('../research/depth_model.json', import.meta.url), 'utf8')).rec_room;
const CATCHES = new Set(['WR', 'TE', 'RB', 'FB']);

/** What the step reads, for one target week: { features(pid, team), scale(board, mu, f) }; board 'rec' (yards) | 'recn' (catches). */
export function recRoom({ season, week, roster, outIds, snapLog, recLog }) {
  const before = (g) => g.season < season || (g.season === season && g.week < week);
  const sum = (a, k) => a.reduce((n, g) => n + g[k], 0);
  const games = new Map();
  const logOf = (pid) => {
    if (games.has(pid)) return games.get(pid);
    const rc = new Map((recLog.get(pid) ?? []).map(g => [`${g.season}|${g.week}`, g]));
    const l = (snapLog.get(pid) ?? []).filter(g => g.season >= season - 1 && before(g) && g.pct > 0)
      .map(g => { const r = rc.get(`${g.season}|${g.week}`); return { season: g.season, week: g.week, snap: g.pct, tgt: r?.tgt ?? 0, rec: r?.rec ?? 0, yds: r?.yds ?? 0 }; });
    games.set(pid, l); return l;
  };
  const team$ = new Map();                                      // team -> Map(week -> targets), this season
  for (const l of recLog.values()) for (const g of l) if (g.season === season && g.week < week) { const m = team$.get(g.team) ?? team$.set(g.team, new Map()).get(g.team); m.set(g.week, (m.get(g.week) ?? 0) + g.tgt); }
  const targets = (pid, team) => {
    const l = logOf(pid); if (!l.length) return 0.5;
    let c = 0, n = 0;
    l.forEach((g, i) => { const d = 0.5 ** ((l.length - 1 - i) / P.half_life) * P.off ** (season - g.season); c += d * g.tgt; n += d; });
    const last = l[l.length - 1], miss = [...(team$.get(team)?.keys() ?? [])].filter(w => last.season < season || w > last.week).length;
    return (c + P.k * P.tgt0) / (n + P.k) * 0.5 ** (miss / P.stale) + 0.2;
  };
  const rooms = new Map();
  const room = (team) => {
    if (rooms.has(team)) return rooms.get(team);
    const m = new Map(); let T = 0;
    for (const [pid, p] of roster) if (p.team === team && CATCHES.has(p.position) && !outIds.has(pid)) { const c = targets(pid, team); m.set(pid, c); T += c; }
    const r = { m, T }; rooms.set(team, r); return r;
  };
  return {
    features(pid, team) {
      const { m, T } = room(team), c = m.get(pid) ?? targets(pid, team), tot = m.has(pid) ? T : T + c;
      const l = logOf(pid), l3 = l.slice(-3), now = l.filter(g => g.season === season), tm = [...(team$.get(team)?.values() ?? [])], tg = sum(now, 'tgt') + 25;
      return { n: l.length, share: c / tot, q: Math.log(c / tot + 0.02),
        snap: l.length ? Math.log((l[l.length - 1].snap + 0.1) / (sum(l3, 'snap') / l3.length + 0.1)) : 0,
        tv: Math.log((tm.reduce((a, b) => a + b, 0) + 4 * P.team0) / (tm.length + 4) / P.team0),
        ypt: Math.log((sum(now, 'yds') + 25 * P.ypt0) / tg / P.ypt0), cr: Math.log((sum(now, 'rec') + 25 * P.cr0) / tg / P.cr0) };
    },
    scale(board, mu, f) {
      const B = P?.boards?.[board]; if (!B || !(mu > 0)) return 1;
      return Math.sqrt(Math.exp(B.a + B.b.lmu * Math.log(mu) + B.b.q * f.q + B.b.snap * f.snap + B.b.tv * f.tv + B.b.ypt * f.ypt + B.b.cr * f.cr) / mu);
    },
  };
}

const T = JSON.parse(fs.readFileSync(new URL('../research/depth_model.json', import.meta.url), 'utf8')).td_room;
/** Anytime TD: the log-odds step from his shares of tonight's carries and targets and last game's snaps (research/td_room.py). */
export function tdRoomLift({ p, pos, rush, rec }) {
  if (!T || !rec || rec.n < 3 || !(p > 0 && p < 1)) return 0;
  const q = Math.min(0.95, Math.max(0.003, p)), lp = Math.log(q / (1 - q)), rb = pos === 'RB' || pos === 'FB', b = T.b;
  const L = T.a + b.lp * lp + (rb ? b.rb + b.carries * (rush?.q ?? Math.log(0.1)) + b.targets_rb * rec.q : b.targets * rec.q) + (pos === 'TE' ? b.te : 0) + b.snap * rec.snap;
  return (L - lp) / 2;
}
