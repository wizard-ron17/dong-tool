"""Who sets up whom (12/29): does a pair's own history move P(A scores and B assists) past the pooled teammate correlation?
Counts are walk-forward (goals before that day only), by ESPN player id, over every game cached for the eight competitions.
Prices are sgp_soccer_props.py's (its floors too).   python3 research/soccer_links.py [--export]
--export writes soccer/links-prior.json: the last two years of goals, scorer and assister, which build-soccer.js carries forward."""
import json, glob, os, sys, collections, bisect, warnings
warnings.filterwarnings('ignore')
import numpy as np, pandas as pd
from concurrent.futures import ProcessPoolExecutor
from datetime import date, timedelta
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
from sgp_core import bvn
from scipy.special import ndtri
from sgp_soccer import LEAGUES, OUT
DAYS = 730; GRID = np.linspace(-.15, .6, 26)
def games():
    out = {}
    for f in glob.glob(os.path.join(HERE, '.cache/soccer/**/games-*.json'), recursive=True):
        g = json.load(open(f))['games']
        for x in (g.values() if isinstance(g, dict) else g):
            L = [(str(q['pid']), str(q['ast']['pid']) if q.get('ast') else '') for q in x.get('goals') or [] if q.get('pid') and q.get('kind') != 'Own goal']
            if str(x['id']) not in out or len(L) > len(out[str(x['id'])][1]): out[str(x['id'])] = (x['date'], L)
    return out
def ll(a):
    pa, pb, ya, yb, r = a; p = np.clip(bvn(ndtri(pa), ndtri(pb), r), 1e-12, 1)      # sgp_core.pair_loglik, a pair at a time
    return np.log(np.clip(np.where(ya & yb, p, np.where(ya, pa - p, np.where(yb, pb - p, 1 - pa - pb + p))), 1e-12, 1))
def main():
    G = games(); print(f'{len(G):,} games, {sum(len(v[1]) for v in G.values()):,} goals')
    if '--export' in sys.argv:
        to = max(v[0] for v in G.values()); lo = (date.fromisoformat(to) - timedelta(days=DAYS)).isoformat()
        X = {i: [d, ','.join(f'{a}:{b}' for a, b in L)] for i, (d, L) in sorted(G.items(), key=lambda t: (t[1][0], t[0])) if d >= lo and L}
        json.dump({'from': lo, 'to': to, 'games': X}, open(os.path.join(HERE, '../soccer/links-prior.json'), 'w'), separators=(',', ':')); print('exported', len(X), 'games since', lo); return
    link, both = collections.defaultdict(list), collections.defaultdict(list)       # sorted day lists: B set up A; A and B both scored
    for i, (d, L) in sorted(G.items(), key=lambda t: t[1][0]):
        for k in {q for q in L if q[1]}: link[k].append(d)
        s = sorted({a for a, _ in L})
        for x in range(len(s)):
            for y in range(x + 1, len(s)): both[(s[x], s[y])].append(d)
    W = pd.read_parquet(os.path.join(HERE, '.cache/soccer/props-wf.parquet')).drop(columns=['goals', 'shots', 'sots', 'played', 'started', 'date', 'season', 'pos', 'team'])
    D = pd.concat([pd.read_parquet(OUT(l)) for l in LEAGUES]); D['gid'] = D.gid.astype(str); D['pid'] = D.pid.astype(str)
    D = D.merge(W[W.two_pre.notna()], on=['lg', 'gid', 'pid']).drop_duplicates(['gid', 'pid']).reset_index(drop=True)
    o = D.groupby(['gid', 'team']).indices; I, J = [], []
    for ix in o.values(): a, b = np.triu_indices(len(ix), 1); I.append(ix[a]); J.append(ix[b])
    I, J = np.concatenate(I), np.concatenate(J); I, J = np.concatenate([I, J]), np.concatenate([J, I])
    pid, day, sea = D.pid.values, D.date.astype(str).str[:10].values, D.season.values
    lo_of = {d: (date.fromisoformat(d) - timedelta(days=DAYS)).isoformat() for d in set(day)}
    def cnt(T, k, d):
        v = T.get(k); return (0, 0) if not v else (lambda e: (e, e - bisect.bisect_left(v, lo_of[d])))(bisect.bisect_left(v, d))
    rng = np.random.default_rng(1)
    with ProcessPoolExecutor(8) as ex:
        for name, a, b, fa, fb, T in (('goal + assist', 'g', 'as', .06, .05, link), ('first + assist', 'gf', 'as', .03, .05, link), ('2+ + assist', 'g2', 'as', .015, .05, link), ('both score', 'g', 'g', .06, .06, both)):
            src = {'g': 'gk', 'gf': 'first_known', 'g2': 'two_known', 'as': 'ast_known'}; y = {'g': D.goals.values > 0, 'g2': D.goals.values > 1, 'gf': D['first'].values == 1, 'as': D.asts.values > 0}
            PA, PB = np.clip(D[src[a]].values, .002, .998), np.clip(D[src[b]].values, .002, .998); m = (PA[I] >= fa) & (PB[J] >= fb) & ((I < J) if a == b else True) & ((D.bfirst.values == 1)[I] if a == 'gf' else True); i, j = I[m], J[m]
            c = np.array([cnt(T, (pid[x], pid[z]) if a != b else tuple(sorted((pid[x], pid[z]))), day[x]) for x, z in zip(i, j)]); n, n2 = c[:, 0], c[:, 1]
            keep = (n > 0) | (rng.random(len(i)) < .35); w = np.where(n > 0, 1, 1 / .35)[keep]; i, j, n, n2 = i[keep], j[keep], n[keep], n2[keep]       # the empty pairs are most of them: a third, weighted back
            M = np.column_stack(list(ex.map(ll, [(PA[i], PB[j], y[a][i], y[b][j], r) for r in GRID])))
            def at(r): r = np.clip(r, GRID[0], GRID[-1]); k = np.clip(((r - GRID[0]) / (GRID[1] - GRID[0])).astype(int), 0, len(GRID) - 2); t = (r - GRID[k]) / (GRID[1] - GRID[0]); q = np.arange(len(k)); return M[q, k] * (1 - t) + M[q, k + 1] * t
            F = {'pooled': (lambda s, r0, k: np.full(len(n), r0)), 'all years': (lambda s, r0, k: r0 + k * np.log1p(n)), 'two years': (lambda s, r0, k: r0 + k * np.log1p(n2))}
            def fit(f, tr):                                  # the counts take few values, so sum each one's curve first
                nn = n2 if f is F['two years'] else n; u, ix = np.unique(nn[tr], return_inverse=True); C = np.stack([np.bincount(ix, (M[:, g] * w)[tr]) for g in range(len(GRID))], 1); x = np.log1p(u) if f is not F['pooled'] else 0 * u
                return max(((sum(np.interp(r0 + k * x[q], GRID, C[q]) for q in range(len(u))), r0, k) for r0 in np.arange(-.1, .32, .01) for k in (np.arange(-.02, .14, .01) if f is not F['pooled'] else [0])), key=lambda t: t[0])[1:]
            print(f'\n{name}: {len(i):,} pairs')
            for S in (2025, 2026):
                tr, te = sea[i] < S, sea[i] == S; B = at(F['pooled'](None, *fit(F['pooled'], tr)))
                for k, f in F.items():
                    q = fit(f, tr); d = ((at(f(None, *q)) - B) * w)[te]; g = pd.Series(d).groupby(D.gid.values[i][te]).sum(); print(f'  test {S} {k:10s} rho {q[0]:+.2f} {q[1]:+.2f}/ln(1+n)  gain {d.sum():+7.1f} nats  t {g.sum() / (g.std() * len(g) ** .5 + 1e-9):+.2f}', flush=True)
            for k in ('pooled', 'two years'): print('  all seasons', k, [round(float(v), 3) for v in fit(F[k], np.ones(len(i), bool))])
            for u, v in ((0, 0), (1, 1), (2, 2), (3, 4), (5, 99)):
                z = (n2 >= u) & (n2 <= v); R = max(GRID, key=lambda r: float((at(np.full(len(n), r)) * w)[z].sum())); print(f'    {u}-{v} in two years: {z.sum():7,d} pairs, rho {R:+.2f}, both landed {np.average(y[a][i][z] & y[b][j][z], weights=w[z]):.4f} vs {np.average(PA[i][z] * PB[j][z], weights=w[z]):.4f} multiplied')
if __name__ == '__main__': main()
