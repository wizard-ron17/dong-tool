"""Minutes model on COMPLETE absences (research, 12/02).

ESPN's box leaves inactive players out on 12-25% of team-games (nba_pairs.py), so the shipped minutes fit
(nba_minutes.py) built vacated / vac_pos / depth from the absences a box happened to list. The build counts every
injury-report OUT. This adds the missing absences (a player missing from a team's box between two games he played for
it sat it, also across a summer; latest season: after his last game too) as DNP rows, recomputes the features, and
compares on the SAME complete-absence inputs (what the build feeds it):
  shipped-style  coefficients fit on box-listed absences
  refit          coefficients fit on complete absences
walk-forward by season, lineup-known and pre-lineup, MAE / RMSE, game-clustered t on the squared-error gain.

    python3 research/nba_minutes_absences.py

RESULT 12/02: research says ship (lineup RMSE 5.972 -> 5.911, bias +0.72 -> +0.12, t +24 over 7,418 games), LIVE says
no. Since the 11/13 depth rule the build's minutes are unbiased (-0.01 over 2,838 player-games, 11/13-11/30 boards); the
refit would move them -1.0 to -1.2. "Complete" absences include coach's-decision DNPs no injury report carries, so it
assumes knowledge the build doesn't have. NOT SHIPPED; nba_minutes.load() defaults to the box as listed.
"""
import os, sys
import numpy as np, pandas as pd
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import nba_minutes as NM

RAW = NM.load(complete=False)
inferred_rows = NM.inferred_rows


def design(P):
    D = P[(~P.dnp) & P.m5.notna() & (P.type == 2)].copy()
    D['mprev'] = D.mprev.fillna(D.m10); D['mseason'] = D.mseason.fillna(D.m10)
    D['abs_sp'] = D.spread.abs().fillna(D.spread.abs().median())
    D['st'] = D.starter.astype(float)
    D['early'] = np.exp(-D.n_prior.fillna(0) / 3)
    D['st_x_sp'] = D.st * D.abs_sp; D['vac_x_st'] = D.vacated * D.st
    NM.depth_cols(D)
    return D.set_index(['gid', 'pid']).sort_index()


A = inferred_rows(RAW)
print(f'inferred absences: {len(A):,} (box-listed DNP rows {int(RAW.dnp.sum()):,})')
Dg = design(NM.features(RAW))                                                     # box-listed absences
Dc = design(NM.features(pd.concat([RAW, A], ignore_index=True)))                  # complete absences
idx = Dg.index.intersection(Dc.index); Dg, Dc = Dg.loc[idx], Dc.loc[idx]
print(f'rows {len(idx):,}; rows with vacated > 0: box {(Dg.vacated > 0).mean():.1%}, complete {(Dc.vacated > 0).mean():.1%}; '
      f'mean vacated where > 0: box {Dg.vacated[Dg.vacated > 0].mean():.1f}, complete {Dc.vacated[Dc.vacated > 0].mean():.1f}')

seasons = sorted(Dc.season.unique())
for name, cols in (('lineup known', NM.BASE_COLS + ['st', 'st_x_sp', 'vac_x_st']), ('pre-lineup', NM.BASE_COLS)):
    E0, E1, G = [], [], []
    print(f'\n{name}')
    for s in seasons[2:]:
        trg, trc, te = Dg[Dg.season < s], Dc[Dc.season < s], Dc[Dc.season == s]
        X = lambda d: np.column_stack([np.ones(len(d))] + [d[c].values for c in cols])
        b0 = np.linalg.lstsq(X(trg), trg['min'].values, rcond=None)[0]
        b1 = np.linalg.lstsq(X(trc), trc['min'].values, rcond=None)[0]
        y = te['min'].values; p0 = np.minimum(X(te) @ b0, 37); p1 = np.minimum(X(te) @ b1, 37)   # the build's cap
        e0, e1 = p0 - y, p1 - y; E0.append(e0); E1.append(e1); G.append(te.index.get_level_values('gid').values)
        hv = (te.vacated >= 10).values
        print(f'  {s}: RMSE {np.sqrt((e0**2).mean()):.3f} -> {np.sqrt((e1**2).mean()):.3f}; bias {e0.mean():+.2f} -> {e1.mean():+.2f}; '
              f'10+ vacated rows bias {e0[hv].mean():+.2f} -> {e1[hv].mean():+.2f} (n {hv.sum():,})')
        if s == seasons[-1]:
            for c, v0, v1 in zip(['const'] + cols, b0, b1):
                if c in ('vacated', 'vac_pos', 'few_rot', 'slack_share', 'few_rot_b', 'slack_b', 'vac_x_st', 'const'): print(f'     {c:12s} {v0:+.4f} -> {v1:+.4f}')
    e0, e1, g = np.concatenate(E0), np.concatenate(E1), np.concatenate(G)
    gain = pd.Series(e0**2 - e1**2).groupby(g).sum()
    print(f'  ALL: MAE {np.abs(e0).mean():.3f} -> {np.abs(e1).mean():.3f}; RMSE {np.sqrt((e0**2).mean()):.3f} -> {np.sqrt((e1**2).mean()):.3f}; '
          f'bias {e0.mean():+.3f} -> {e1.mean():+.3f}; game-clustered t {gain.mean() / (gain.std(ddof=1) / np.sqrt(len(gain))):+.2f} ({len(gain):,} games)')
