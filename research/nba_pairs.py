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

P = NM.features(NM.load())
P['m10_any'] = P.m10_any.fillna(0)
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
