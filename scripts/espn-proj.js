/**
 * ESPN's weekly projections, mixed into ours (12/29, research/espn_mix.py). They hold role news no box score does: who is hurt, who is really starting,
 * who is splitting work. A player ESPN doesn't list, or a feed that fails, keeps our own number.
 * Their numbers stay in memory: only the mixed price is written out, never ESPN's projection.
 */
import fs from 'node:fs';

export const MIX = JSON.parse(fs.readFileSync(new URL('../research/espn_mix_model.json', import.meta.url), 'utf8'));
const URL_ = (season, week) => `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${season}/segments/0/leaguedefaults/3?view=kona_player_info&scoringPeriodId=${week}`;
const LIMIT = 700;

/** One week's players -> Map of our id -> { rush, rec, recn, rr, td }. toPid(espnId, fullName) gives our id. */
export function readProjections(json, { season, week, toPid }) {
  const out = new Map();
  for (const { player: a } of json?.players ?? []) {
    const s = (a?.stats ?? []).find(x => x.scoringPeriodId === week && x.seasonId === season && x.statSourceId === 1)?.stats;
    const pid = s && toPid(String(a.id), a.fullName);
    if (!pid) continue;
    const v = (k) => +s[k] || 0, rush = v('24'), rec = v('42');
    out.set(pid, { rush, rec, recn: v('53'), rr: rush + rec, td: v('25') + v('43') });
  }
  return out;
}

export async function loadProjections({ season, week, toPid, tries = 3 }) {
  const filter = { players: { filterSlotIds: { value: [0, 2, 4, 6] }, limit: LIMIT, sortPercOwned: { sortPriority: 1, sortAsc: false },
                              filterStatsForTopScoringPeriodIds: { value: 1, additionalValue: [`11${season}${week}`] } } };
  for (let i = 1; i <= tries; i++) {
    try {
      const r = await fetch(URL_(season, week), { headers: { 'x-fantasy-filter': JSON.stringify(filter) }, signal: AbortSignal.timeout(45000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const m = readProjections(await r.json(), { season, week, toPid });
      // before a week's projections are posted every line is blank or zero: nothing to mix
      const real = [...m.values()].filter(x => x.rr >= 5).length;
      if (real < 60) throw new Error(`only ${real} real projections`);
      return m;
    } catch (e) {
      console.warn(`  ESPN projections, try ${i}: ${e.message}`);
      if (i < tries) await new Promise(ok => setTimeout(ok, 4000 * i));
    }
  }
  return null;
}

const lin = (c, x, e, fl) => c[0] + c[1] * x + c[2] * Math.log(Math.max(e, fl));
/** Our mean for a board ('rush' | 'rec' | 'recn' | 'rr') -> the mixed mean. pr = the player's projections or undefined. */
export function mixMu(board, pos, mu, pr, thin = false) {
  if (!pr || !(mu > 0)) return mu;
  const g = MIX.groups, c = thin ? MIX.thin[board] : g[`${board}|all`] ?? g[`${board}|${pos === 'RB' ? 'RB' : 'WR'}`], fl = MIX.floor[board];
  // under the floor both sides sit on it, so his own size is kept
  return Math.exp(lin(c, Math.log(Math.max(mu, fl)), pr[board], fl)) * Math.min(1, mu / fl);
}
/** The anytime TD chance, mixed on the log-odds. */
export function mixTd(pos, p, pr) {
  const c = pr && MIX.groups[`td|${pos === 'TE' ? 'WR' : pos}`];
  if (!c) return p;
  const q = Math.min(.95, Math.max(.005, p));
  return 1 / (1 + Math.exp(-lin(c, Math.log(q / (1 - q)), pr.td, MIX.floor.td)));
}
