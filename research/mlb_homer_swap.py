"""The homer boards on the engine's price (1/02): is it better than the old one, does Value's screen hold up on it, do 2+ / first homer / homer pairs come true?
   2026 replayed with 2025's weights, results and (for Value) Kalshi's pre-game asks. First: B25=1 node research/mlb_engine.mjs sim 4000 <0-4> 5 '{"tt":1}' first
   python3 research/mlb_homer_swap.py price | value | pairs        (each on its own, so they can run side by side)"""
import json, os, sys
import numpy as np, pandas as pd
from scipy.special import ndtri
H = os.path.dirname(os.path.abspath(__file__)); C = os.path.join(H, '.cache', 'mlb_engine'); MODE = sys.argv[1]; sys.argv = sys.argv[:1]; sys.path.insert(0, H)
def engine():
    R, G = [], []
    for p in range(5):
        for g in json.load(open(f'{C}/first-{p}.json')):
            if g['d'][:4] != '2026': continue
            G.append((g['g'], g['d'], g['nohr']))
            for h in (0, 1):
                for i, b in enumerate(g['ids'][h]): D = g['bat'][h][i]['hr']; R.append((g['g'], b, h, i + 1, 1 - D[0], 1 - D[0] - D[1], g['first'][h][i]))
    return pd.DataFrame(R, columns=['game_pk', 'pid', 'h', 'sl', 'e1', 'e2', 'ef']), pd.DataFrame(G, columns=['game_pk', 'date', 'nohr'])
def frame():
    import mlb_hr_factors as F
    d = F.frame().reset_index(drop=True).dropna(subset=['bat_rate', 'bat_brl', 'bat_bls', 'sp_bpf', 'park']).reset_index(drop=True)
    p, ix = F.walk(d, extra=('temp_x', 'wind_out', 'day', 'velo_td', 'pull_air_rate', 'vuln_level', 'days_since_hr')); t = d.iloc[ix].assign(old=p).copy(); t['pid'] = t.pid.astype(int); t['game_pk'] = t.game_pk.astype(int)
    for c in ('bplat_ship', 'vuln_ship', 'recent_ship'): t[c + '_pct'] = t.groupby('date')[c].rank(pct=True)
    t['green'] = (t.bplat_ship_pct >= .6) & (t.vuln_ship_pct >= .6) & (t.recent_ship_pct >= .6); return t.merge(engine()[0], on=['game_pk', 'pid'])
ll = lambda p, y: -(y * np.log(np.clip(p, 1e-4, 1 - 1e-4)) + (1 - y) * np.log(1 - np.clip(p, 1e-4, 1 - 1e-4)))
def auc(y, p): r = pd.Series(p).rank().to_numpy(); n1 = y.sum(); return (r[y == 1].sum() - n1 * (n1 + 1) / 2) / (n1 * (len(y) - n1))
def said(n, p, y): p, y = np.asarray(p, float), np.asarray(y, float); print(f'  {n:34} n {len(y):7,}  said {100*p.mean():6.2f}%  happened {100*y.mean():6.2f}%  z {(y.mean()-p.mean())/(np.sqrt((p*(1-p)).sum())/len(p)):+.1f}')
if MODE == 'price':
    t = frame(); y = t.y.to_numpy(float); print(len(t), 'starts', t.date.min(), t.date.max())
    for n in ('old', 'e1'): print(f'  {n:4} log loss {ll(t[n], y).mean():.5f}  AUC {auc(y, t[n].to_numpy()):.4f}')
    d = (ll(t.old, y) - ll(t.e1, y)).groupby(t.game_pk).sum(); print('  engine better by t %+.1f' % (d.mean() / d.std() * len(d) ** .5))
    for n in ('old', 'e1'):
        r = t.groupby('date')[n].rank(ascending=False); said(n + " day's top 15", t[n][r <= 15], y[r <= 15]); said(n + " day's top 3", t[n][r <= 3], y[r <= 3])
        for lo, hi in ((0, .05), (.05, .1), (.1, .15), (.15, .2), (.2, 1)): m = (t[n] >= lo) & (t[n] < hi); said(f'  {n} {lo:.2f}-{hi:.2f}', t[n][m], y[m])
    said('2+ homers', t.e2, t.hr >= 2); said('2+ homers, e2 2%+', t.e2[t.e2 >= .02], t.hr[t.e2 >= .02] >= 2)
    I = json.load(open(C + '/in.json'))['pa']; P = pd.DataFrame({'game_pk': I['g'], 'pid': I['b'], 'e': I['e']}); f = P[P.e == 4].drop_duplicates('game_pk'); E, G = engine(); G['no'] = ~G.game_pk.isin(f.game_pk); said('nobody homers', G.nohr, G.no)
    E = E.merge(f[['game_pk', 'pid']].rename(columns={'pid': 'fp'}), on='game_pk', how='left'); E['f'] = E.fp == E.pid; said('first homer', E.ef, E.f); m = E.ef >= .08; said('first homer, 8%+', E.ef[m], E.f[m]); said('first homer, 11%+', E.ef[E.ef >= .11], E.f[E.ef >= .11])
if MODE == 'value':
    import mlb_hr_factors_check as K
    t = frame(); print('Value = green on all three and under 10%')
    for n in ('old', 'e1'):
        m = t.green & (t[n] < .10); said(f'{n}: the screen', t[n][m], t.y[m]); m2 = ~t.green & (t[n] < .10); said(f'{n}: other longshots', t[n][m2], t.y[m2])
        r = t[m].groupby('date')[n].rank(ascending=False); q = t[m][r <= 12]; said(f'{n}: the 12 listed', q[n], q.y)
    P = json.load(open(H + '/.cache/kalshi_hr/prices.json')); I = json.load(open(H + '/.cache/kalshi_hr/index.json')); k = pd.DataFrame([{**i, **P[i['ticker']]} for i in I if (P.get(i['ticker']) or {}).get('ask') is not None]); k['mid'] = (k.ask + k.bid.fillna(k.ask)) / 2; k = k[(k.mid > .005) & (k.mid < .8)]
    norm = K.norm if hasattr(K, 'norm') else None; t['key'] = t.name.map(norm); m = t.merge(k[['date', 'key', 'mid', 'ask']], on=['date', 'key']).drop_duplicates(['date', 'key']); y = m.y.to_numpy(float); print(f'with a Kalshi price: {len(m):,}')
    for n in ('mid', 'old', 'e1'): print(f'  {n:4} log loss {ll(m[n], y).mean():.5f}  AUC {auc(y, m[n].to_numpy()):.4f}')
    q = (ll(m.e1, y) - ll(m.mid, y)).groupby(m.game_pk).sum(); q0 = (ll(m.old, y) - ll(m.e1, y)).groupby(m.game_pk).sum(); print('  the market better than the engine by t %+.1f; the engine better than the old price by t %+.1f' % (q.mean() / q.std() * len(q) ** .5, q0.mean() / q0.std() * len(q0) ** .5))
    def roi(n, s): g = m[s]; x = g.y / g.ask; print(f'  {n:40} n {len(g):5,}  hit {100*g.y.mean():.1f}%  mid {100*g.mid.mean():.1f}  at the ask {100*(x.mean()-1):+.1f}% +- {100*x.std()/len(g)**.5:.1f}')
    roi('every bat', m.y >= 0)
    for n in ('old', 'e1'):
        v = m.green & (m[n] < .10); roi(f'{n}: Value', v); roi(f'{n}: other longshots', ~m.green & (m[n] < .10)); r = m[v].groupby('date')[n].rank(ascending=False); roi(f'{n}: the 12 listed', m.index.isin(m[v].index[r <= 12])); roi(f'{n}: top 15 (Chalk)', m.groupby('date')[n].rank(ascending=False) <= 15); roi(f'{n}: our price beats the ask', m[n] > m.ask)
if MODE == 'pairs':      # the teammate bump that makes the pair's PRICE come true. 2026 is pulled in to the live model's spread (M.damp .93; the replay used 2025's .97)
    from sgp_core import bvn; from scipy.optimize import brentq
    I = json.load(open(C + '/in.json'))['pa']; hit = {(g, b) for g, b, e in zip(I['g'], I['b'], I['e']) if e == 4}; R = []
    for f in range(5):
        for g in json.load(open(f'{C}/first-{f}.json')):
            for h in (0, 1):
                for i, b in enumerate(g['ids'][h]): R.append((g['d'], g['g'], h, i, 1 - g['bat'][h][i]['hr'][0], (g['g'], b) in hit))
    d = pd.DataFrame(R, columns=['d', 'g', 'h', 'i', 'p', 'y']); L = np.log(.115 / .885); d['q'] = 1 / (1 + np.exp(-(L + (np.log(d.p / (1 - d.p)) - L) * np.where(d.d < '2026', 1, .93 / .97)))); d['z'] = ndtri(d.q); d['n'] = d.h * 9 + d.i
    p = d.merge(d, on='g', suffixes=('', '_b')); p = p[p.n < p.n_b]; p['hit'] = p.y & p.y_b
    for nm, s in (('teammates', p[p.h == p.h_b]), ('opponents', p[p.h != p.h_b])):
        for lab, x in (('2025', s[s.d < '2026']), ('2026', s[s.d >= '2026']), ('both', s)): print(f'{nm:10} {lab:5} n {len(x):7,}  multiplied {100*(x.q*x.q_b).mean():.3f}%  happened {100*x.hit.mean():.3f}%  rho that makes the price true {brentq(lambda r: bvn(x.z, x.z_b, r).sum() - x.hit.sum(), -.2, .3):+.4f}')
        for r in (0, .023, .039): print(f'   at {r}: price against what happened', ' | '.join(f'{l} {100*(bvn(x.z, x.z_b, r).mean()/x.hit.mean()-1):+.1f}%' for l, x in (('all', s), ('both 13%+', s[(s.q >= .13) & (s.q_b >= .13)]))))
