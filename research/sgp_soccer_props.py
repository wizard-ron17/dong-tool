"""Same-game correlations for assists, 2+ goals and the first goal (12/29): sgp_soccer.py's method and its cached shot and goal
margins, joined to research/soccer_props.py's walk-forward prices (2024 on).   python3 research/sgp_soccer_props.py
Writes research/sgp_soccer_props.json. Nested pairs (2+ goals is a goal, 2+ shots and 2+ on target; the first goal is a goal, a shot and
one on target) and two men's first goals (only one can land) are handled in parlay.js, not fitted. First-goal pairs use only the men who
were on before it: a bet on the rest is refunded."""
import json, os, sys, warnings
warnings.filterwarnings('ignore')
import numpy as np, pandas as pd
from concurrent.futures import ProcessPoolExecutor
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
from sgp_core import fit_rho
from sgp_soccer import LEAGUES, OUT
def job(a):
    name, pa, pb, ya, yb, gr = a; r = fit_rho(pa, pb, ya, yb, groups=gr, boot=12); return name, {**r, 'n': len(pa), 'ship': bool(r['lo'] > 0 or r['hi'] < 0)}
def main():
    W = pd.read_parquet(os.path.join(HERE, '.cache/soccer/props-wf.parquet')).drop(columns=['goals', 'shots', 'sots', 'played', 'started', 'date', 'season', 'pos', 'team'])
    D = pd.concat([pd.read_parquet(OUT(l)) for l in LEAGUES]); D['gid'] = D.gid.astype(str); D['pid'] = D.pid.astype(str)
    D = D.merge(W[W.two_pre.notna()], on=['lg', 'gid', 'pid']).drop_duplicates(['lg', 'gid', 'pid']).reset_index(drop=True); D = D[~((D.goals > D.sots) | (D.sots > D.shots))].reset_index(drop=True)
    G = (D.lg + '|' + D.gid).values; print(f'{len(D):,} player-games, {len(set(G)):,} games')
    Y = {'g': D.goals > 0, 'g2': D.goals > 1, 'gf': D['first'] == 1, 'as': D.asts > 0, **{f'sh{L}': D.shots > L for L in (.5, 1.5, 2.5, 3.5, 4.5)}, **{f'sot{L}': D.sots > L for L in (.5, 1.5, 2.5)}}; Y = {k: v.values for k, v in Y.items()}
    src = {'g2': ('two_pre', 'two_known'), 'gf': ('first_pre', 'first_known'), 'as': ('ast_pre', 'ast_known')}; P = lambda k, z: np.clip(D[src[k][z] if k in src else k + ('k' if z else '')].values, .002, .998)
    on = D.bfirst.values == 1; rng = np.random.default_rng(1); jobs = []; cap = 90_000
    def add(name, pa, pb, ya, yb, gr):
        if len(pa) > cap: i = rng.choice(len(pa), cap, replace=False); pa, pb, ya, yb, gr = pa[i], pb[i], ya[i], yb[i], gr[i]
        jobs.append((name, pa, pb, ya, yb, gr))
    same = [('as', k) for k in ('g', 'g2', 'gf', 'sh1.5', 'sh2.5', 'sh3.5', 'sot0.5', 'sot1.5')] + [('g2', k) for k in ('sh2.5', 'sh3.5', 'sh4.5', 'sot2.5')] + [('gf', k) for k in ('g2', 'sh1.5', 'sh2.5', 'sh3.5', 'sh4.5', 'sot1.5', 'sot2.5')]
    o = pd.Series(range(len(D))).groupby(G).indices; I, J = [], []
    for ix in o.values(): a, b = np.triu_indices(len(ix), 1); I.append(ix[a]); J.append(ix[b])
    I, J = np.concatenate(I), np.concatenate(J); mate = D.team.values[I] == D.team.values[J]
    for z, lab in ((0, ''), (1, ' known')):
        for a, b in same:
            pa, pb = P(a, z), P(b, z); m = (pa > .01) & (pb > .01) & (on | ('gf' not in (a, b))); add(f'same|{a}|{b}{lab}', pa[m], pb[m], Y[a][m], Y[b][m], G[m])
        E = {k: (P(k, z), Y[k], (P(k, z) >= v) & (on | (k != 'gf'))) for k, v in (('g', .06), ('g2', .015), ('gf', .03), ('as', .05))}
        for kind, L in (('sh', (.5, 1.5, 2.5, 3.5, 4.5)), ('sot', (.5, 1.5, 2.5))):
            A = np.column_stack([P(f'{kind}{x}', z) for x in L]); j = np.abs(A - .5).argmin(1); r = np.arange(len(D)); E[kind] = (A[r, j], np.column_stack([Y[f'{kind}{x}'] for x in L])[r, j], A[r, j] >= .15)
        for a, b in [('as', k) for k in ('as', 'g', 'g2', 'gf', 'sh', 'sot')] + [('g2', k) for k in ('g2', 'g', 'gf', 'sh', 'sot')] + [('gf', k) for k in ('g', 'sh', 'sot')]:
            for rel, m0 in (('team', mate), ('opp', ~mate)):
                x, y = I[m0], J[m0]
                if a != b: x, y = np.concatenate([x, y]), np.concatenate([y, x])
                m = E[a][2][x] & E[b][2][y]; x, y = x[m], y[m]; add(f'{rel}|{a}|{b}{lab}', E[a][0][x], E[b][0][y], E[a][1][x], E[b][1][y], G[x])
    res = {}
    with ProcessPoolExecutor(8) as ex:
        for n, r in ex.map(job, jobs, chunksize=2): res[n] = r; print(f"  {n:26s} n {r['n']:7,d} rho {r['rho']:+.3f} [{r['lo']:+.3f}, {r['hi']:+.3f}]  both {r['obs_both']:.4f} vs {r['indep_both']:.4f}  {'SHIP' if r['ship'] else 'indep'}", flush=True)
    json.dump(res, open(os.path.join(HERE, 'sgp_soccer_props.json'), 'w'), indent=1)
    k = [n for n in res if ' known' not in n]; print('JS:', '{ ' + ', '.join(f"'{n}': [{', '.join(str(round(res[m]['rho'], 3)) if res[m]['ship'] else '0' for m in (n, n + ' known'))}]" for n in k) + ' }')
if __name__ == '__main__': main()
