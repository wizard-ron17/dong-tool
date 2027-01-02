"""The engine against the prices /mlb already shows, on the same 2026 starts and hitter-games, scored on results only (no closes).
   node research/mlb_engine.mjs sim 4000 <0-4> 5 '{"tt":1}' site   (with B25=1: 2025's weights)   first. Needs mlb_kbb_replay.parquet (the boards' old projections)."""
import json, glob, os, sys
import numpy as np, pandas as pd
from scipy.stats import poisson
H = os.path.dirname(os.path.abspath(__file__)); C = os.path.join(H, '.cache', 'mlb_engine')
def games(y='2026'):
    for f in sorted(glob.glob(os.path.join(C, 'site-*.json'))):
        for g in json.load(open(f)):
            if g['d'][:4] == y: yield g
def ll(p, y): p = np.clip(p, .003, .997); return -(y * np.log(p) + (1 - y) * np.log(1 - p))
def vs(n, a, b, y, c):
    d = pd.Series(ll(b, y) - ll(a, y)).groupby(np.asarray(c)).sum(); print(f'  {n:18} n {len(y):6}  hit {y.mean()*100:5.1f}  old {a.mean()*100:5.1f} {ll(a,y).mean():.4f}  engine {b.mean()*100:5.1f} {ll(b,y).mean():.4f}  t {d.mean()/d.std()*len(d)**.5:+.1f}')
if __name__ == '__main__':
    K = pd.read_parquet(os.path.join(H, 'mlb_kbb_replay.parquet')); K['pid'] = K.pid.astype(int); A = []; B = []
    for g in games():
        for h in (0, 1):
            a = g['arm'][h]; A.append((g['d'], g['g'], g['sp'][h], a['k'], a['bb']))
            for i, b in enumerate(g['ids'][h]): B.append((g['d'], g['g'], b, 1 - g['bat'][h][i]['k'][0], 1 - sum(g['bat'][h][i]['k'][:2]), 1 - g['bat'][h][i]['bb'][0]))
    A = pd.DataFrame(A, columns=['date', 'g', 'pid', 'ek', 'ebb']).drop_duplicates(['date', 'pid'], keep=False); m = K.drop_duplicates(['date', 'pid'], keep=False).merge(A, on=['date', 'pid']); print(len(K), 'old starts,', len(m), 'matched')
    for s, lines in (('k', (3, 4, 5, 6)), ('bb', (0, 1, 2))):
        print('pitcher', s, ' corr old %.3f engine %.3f' % (np.corrcoef(m[s + '_proj'], m[s])[0, 1], np.corrcoef([np.dot(x, range(len(x))) for x in m['e' + s]], m[s])[0, 1]))
        mu = np.minimum(m.bb_proj, 2.4) if s == 'bb' else m.k_proj; O = {L: poisson.sf(L, mu) for L in lines}; E = {L: m['e' + s].map(lambda x: 1 - sum(x[:L + 1])).to_numpy() for L in lines}
        for L in lines: vs(f'over {L}.5', np.asarray(O[L]), E[L], (m[s] > L).to_numpy().astype(float), m.g)
        late = m.date >= '2026-08-07'; n = np.floor(mu).clip(1).astype(int); pick = np.array([min((q, q + 1), key=lambda t: abs(poisson.sf(t - 1, u) - .5)) for q, u in zip(n, mu)]); o = poisson.sf(pick - 1, mu); e = np.array([1 - sum(x[:t]) for x, t in zip(m['e' + s], pick)]); y = (m[s].to_numpy() >= pick).astype(float)
        vs("at the board's line", np.asarray(o), e, y, m.g); vs('  Aug 7 on', np.asarray(o)[late], e[late], y[late], m.g[late])
    sys.path.insert(0, H); import sgp_mlb_batter as SB; bt = SB.batter_frame(); B = pd.DataFrame(B, columns=['date', 'g', 'pid', 'e1', 'e2', 'w1']).drop_duplicates(['date', 'pid'], keep=False)
    bt['date'] = bt.date.astype(str).str[:10]; bt['pid'] = bt.pid.astype(int); q = bt.drop_duplicates(['date', 'pid'], keep=False).merge(B, on=['date', 'pid']); print(len(bt), 'old hitter-games,', len(q), 'matched')
    for n, a, b, y in (('hitter 1+ K', 'pk1', 'e1', 'yk1'), ('hitter 2+ K', 'pk2', 'e2', 'yk2'), ('hitter 1+ walk', 'pbb1', 'w1', 'ybb1')): vs(n, q[a].to_numpy(), q[b].to_numpy(), q[y].to_numpy().astype(float), q.g)
