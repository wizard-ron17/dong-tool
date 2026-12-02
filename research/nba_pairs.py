"""Who sits matters, by name (research, 12/02, Ron: "Josh Hart's minutes get affected differently when Brunson is out
than when KAT is out?"). The shipped minutes model gives every teammate the same share of the minutes the absent rotation
players usually play (vacated x .075; same-position vac_pos ~0, nba_vacated.py).

Pair feature, built only from games before tonight on the same team (this season and, at half weight, last season):
  for each rotation teammate j newly out tonight, his teammate i's minutes in games j missed minus i's minutes in games
  j played (both: games i played), shrunk n_out / (n_out + K). F = the sum over tonight's absentees.
Scored on the shipped model's own walk-forward projection (mproj, from 2020-21): does F explain (actual - mproj)? A
coefficient fit on earlier seasons, applied to the next; MAE/RMSE on all rows and on rows with 10+ vacated minutes;
game-clustered t of the per-row squared-error gain.

    python3 research/nba_pairs.py
"""
import os, sys
from collections import defaultdict
import numpy as np, pandas as pd
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import nba_minutes as NM

K = float(os.environ.get('PAIR_K', 4))   # shrink: n_out games of evidence count n/(n+K)
PREV_W = 0.5      # last season's games (same team) at this weight

P = NM.features(NM.load(complete=False))   # add_inferred below does the same inference, with its own report
P['m10_any'] = P.m10_any.fillna(0)


def add_inferred(P):
    """ESPN's box leaves inactive players out on 12-25% of team-games (12/02: OKC 10/31 listed 11, four rotation players
    missing), so a box's DNP rows miss many absences. The build knows them all (injury report) and infers history the same
    way, so research does too: a player missing from a team's box between two games he played for that team sat it (also
    across a summer on the same team), and in the latest season, after his last game while that team is still his.
    His minutes level is the one he carried into his last game played (m10_any, as for a listed DNP)."""
    have = set(zip(P.gid, P.pid))
    tg = P.drop_duplicates(['gid', 'team'])[['team', 'tn', 'gid', 'date', 'season', 'type']].sort_values(['team', 'tn'])
    by_team = {t: g.reset_index(drop=True) for t, g in tg.groupby('team')}
    last_season = P.season.max(); add = []
    pl = P[~P.dnp].sort_values(['pid', 'date', 'gid'])[['pid', 'name', 'team', 'tn', 'season', 'm10_any']]
    for pid, L in pl.groupby('pid', sort=False):
        L = L.values.tolist()
        for k, (_, name, team, tn, season, m10) in enumerate(L):
            nx = L[k + 1] if k + 1 < len(L) else None
            if nx is not None and nx[2] == team: hi = nx[3]
            elif nx is None and season == last_season: hi = 1e9
            else: continue
            T = by_team[team]
            for r in T[(T.tn > tn) & (T.tn < hi)].itertuples():
                if (r.gid, pid) in have: continue
                add.append({'gid': r.gid, 'date': r.date, 'season': r.season, 'type': r.type, 'team': team, 'pid': pid, 'name': name,
                            'dnp': True, 'min': 0.0, 'm10_any': m10, 'tn': r.tn, 'last_played_tn': tn, 'inferred': True})
    A = pd.DataFrame(add)
    print(f'inferred absences: {len(A):,} added to {int(P.dnp.sum()):,} listed DNP rows')
    return pd.concat([P.assign(inferred=False), A], ignore_index=True)


if os.environ.get('PAIR_LISTED_ONLY') != '1': P = add_inferred(P)
P['new_out'] = P.dnp & (P.m10_any >= 10) & ((P.tn - P.last_played_tn) <= 3)
P = P.sort_values(['date', 'gid'])


def pair_feature(P):
    """F per (gid, pid), walk-forward. Keeps per-team running sums: S[(team, i, j)] = [sum_out, n_out, sum_in, n_in]."""
    F = {}; NF = {}
    seasons = sorted(P.season.unique())
    prev = {}
    for s in seasons:
        cur = defaultdict(lambda: np.zeros(4))
        Q = P[P.season == s]
        for (gid, team), g in Q.groupby(['gid', 'team'], sort=False):
            played = g[~g.dnp]; outs = g[g.new_out].pid.tolist()
            allout = set(g[g.dnp].pid)                     # anyone who didn't play (for the history, all absences count)
            rot = g[(g.m10_any >= 10)].pid.tolist()         # rotation players listed for this game
            # tonight's feature from history before tonight
            for i in played.pid:
                f = 0.0; nn = 0
                for j in outs:
                    if j == i: continue
                    a = cur.get((team, i, j)); b = prev.get((team, i, j))
                    so, no, si, ni = (a if a is not None else np.zeros(4)) + (PREV_W * b if b is not None else 0)
                    if no >= 1 and ni >= 1:
                        f += (so / no - si / ni) * no / (no + K); nn += 1
                F[(gid, i)] = f; NF[(gid, i)] = nn
            # then add tonight to the history: for each i who played and each rotation teammate j
            mins = dict(zip(played.pid, played['min']))
            for i, mi in mins.items():
                for j in rot:
                    if j == i: continue
                    v = cur[(team, i, j)]
                    if j in allout: v[0] += mi; v[1] += 1
                    elif j in mins: v[2] += mi; v[3] += 1
        prev = dict(cur)
    return F, NF


F, NF = pair_feature(P)
MP = pd.read_parquet(os.path.join(HERE, 'nba_minutes.parquet'), columns=['gid', 'pid', 'mproj', 'mproj_nolu'])
P = P.merge(MP, on=['gid', 'pid'], how='left')
D = P[(~P.dnp) & P.mproj.notna() & (P.type == 2)].copy()
D['F'] = [F.get((g, p), 0.0) for g, p in zip(D.gid, D.pid)]
D['nF'] = [NF.get((g, p), 0) for g, p in zip(D.gid, D.pid)]
D['r'] = D['min'] - D.mproj
print(f'rows {len(D):,}; with a named absentee and pair history: {(D.nF > 0).sum():,} ({(D.nF > 0).mean():.1%})')
H = D[D.nF > 0]
print(f'corr(residual, F) on those rows: {np.corrcoef(H.r, H.F)[0, 1]:.3f};  mean |F| {H.F.abs().mean():.2f} min')

seasons = sorted(D.season.unique()); rows = []
for s in seasons[1:]:
    tr, te = D[D.season < s], D[D.season == s]
    h = tr[tr.nF > 0]; b = (h.F * h.r).sum() / (h.F * h.F).sum()          # residual ~ b * F, no intercept
    e0 = te.r.values; e1 = te.r.values - b * te.F.values
    rows.append(pd.DataFrame({'season': s, 'b': b, 'e0': e0, 'e1': e1, 'vac': te.vacated.values, 'nF': te.nF.values, 'gid': te.gid.values}))
    print(f'{s}: b {b:.3f}  RMSE all {np.sqrt((e0**2).mean()):.3f} -> {np.sqrt((e1**2).mean()):.3f}   '
          f'named-absentee rows {np.sqrt((e0[te.nF > 0]**2).mean()):.3f} -> {np.sqrt((e1[te.nF > 0]**2).mean()):.3f} (n {(te.nF > 0).sum()})')
R = pd.concat(rows, ignore_index=True); m = R.nF > 0
g = R[m].assign(gain=R.e0**2 - R.e1**2).groupby('gid').gain.sum()
print(f'\nall seasons, named-absentee rows: RMSE {np.sqrt((R.e0[m]**2).mean()):.3f} -> {np.sqrt((R.e1[m]**2).mean()):.3f}; '
      f'MAE {R.e0[m].abs().mean():.3f} -> {R.e1[m].abs().mean():.3f}; game-clustered t {g.mean() / (g.std(ddof=1) / np.sqrt(len(g))):+.2f} ({len(g):,} games)')
big = m & (R.vac >= 20)
print(f'20+ vacated minutes: RMSE {np.sqrt((R.e0[big]**2).mean()):.3f} -> {np.sqrt((R.e1[big]**2).mean()):.3f} (n {big.sum():,})')

# where the adjustment is big enough to move a price: |b*F| >= 1 minute
R['adj'] = R.e0 - R.e1
for lo in (0.5, 1, 2):
    s = R.adj.abs() >= lo
    print(f'|adjustment| >= {lo} min: {s.mean():.1%} of rows; RMSE {np.sqrt((R.e0[s]**2).mean()):.3f} -> {np.sqrt((R.e1[s]**2).mean()):.3f}; '
          f'mean miss before {R.e0[s].mean():+.2f}, after {R.e1[s].mean():+.2f}; signed: misses in the adjustment direction {np.mean(np.sign(R.adj[s]) == np.sign(R.e0[s])):.1%}')

# the pre-lineup projection too (the build prices on it until lineups post)
Dn = D[D.mproj_nolu.notna()].assign(rn=lambda x: x['min'] - x.mproj_nolu); hn = Dn[Dn.nF > 0]
print(f'\npre-lineup projection: b {(hn.F * hn.rn).sum() / (hn.F * hn.F).sum():.3f} (lineup-known, all seasons: {(H.F * H.r).sum() / (H.F * H.F).sum():.3f})')

# ── export (python3 research/nba_pairs.py --export): b fit on every scored season into nba_model.json "pairs", and the
# last complete season's per-team pair sums into nba/pairs-prior.json (the build's half-weight prior, as here). Also the
# current season's F per (gid, pid) for the build's parity replay (scripts/nba-pairs-parity.mjs).
if '--export' in sys.argv:
    import json
    b = float((H.F * H.r).sum() / (H.F * H.F).sum())
    MP_ = os.path.join(HERE, 'nba_model.json'); M = json.load(open(MP_))
    bp = float((hn.F * hn.rn).sum() / (hn.F * hn.F).sum())
    M['pairs'] = {'b': round(b, 4), 'b_pre': round(bp, 4), 'K': K, 'prev_w': PREV_W, 'rotation_min': 10, 'new_absence_games': 3,
                  'note': 'research/nba_pairs.py: + b x sum over tonight\'s new absentees j of (his minutes when j sat - when j played), shrunk n/(n+K)'}
    json.dump(M, open(MP_, 'w'), indent=1)
    seasons_all = sorted(P.season.unique()); last_full = seasons_all[-2]
    # re-run the accumulation for the last full season alone (its end-of-season sums = the build's prior)
    S = defaultdict(lambda: np.zeros(4)); Q = P[P.season == last_full]
    ng = Q.drop_duplicates(['gid', 'team']).team.value_counts(); Q = Q[Q.team.isin(ng[ng >= 40].index)]   # All-Star teams out
    for (gid, team), g in Q.groupby(['gid', 'team'], sort=False):
        played = g[~g.dnp]; allout = set(g[g.dnp].pid); rot = g[g.m10_any >= 10].pid.tolist(); mins = dict(zip(played.pid, played['min']))
        for i, mi in mins.items():
            for j in rot:
                if j == i: continue
                v = S[(team, i, j)]
                if j in allout: v[0] += mi; v[1] += 1
                elif j in mins: v[2] += mi; v[3] += 1
    out = {}
    for (team, i, j), v in S.items():
        if v[1] + v[3] >= 1: out.setdefault(team, {})[f'{i}|{j}'] = [round(float(v[0]), 1), int(v[1]), round(float(v[2]), 1), int(v[3])]
    json.dump({'season': last_full, 'note': 'research/nba_pairs.py --export: per team, "i|j": [i\'s minutes summed in games j sat, n, in games j played, n]', 't': out},
              open(os.path.join(HERE, '..', 'nba', 'pairs-prior.json'), 'w'), separators=(',', ':'))
    cur = P[(P.season == seasons_all[-1]) & ~P.dnp]
    pd.DataFrame({'gid': cur.gid, 'pid': cur.pid, 'F': [F.get((g, p), 0.0) for g, p in zip(cur.gid, cur.pid)]}).to_csv(os.path.join(HERE, 'nba_pairs_parity.csv'), index=False)
    print(f'exported: b {b:.4f} (pre-lineup {bp:.4f}); prior {last_full}, {sum(len(v) for v in out.values()):,} pairs over {len(out)} teams; parity rows {len(cur):,}')
