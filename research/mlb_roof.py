"""Will the roof be open? Per park, off the forecast for the first three hours (mlb_roof_fetch.sh) and what the league recorded (.cache/mlb_game_meta.parquet), 2024-26.
   python3 research/mlb_roof.py            fit on the years before, grade on the next
   python3 research/mlb_roof.py --write    fit on all three -> mlb_roof.json, which scripts/mlb-roof.js reads
z = a + cold * max(0, c - T) / 5 + hot * max(0, T - h) / 5 + wet * (rain within three hours) ; chance shut = 1 / (1 + e^-z)"""
import glob, json, os, sys, numpy as np, pandas as pd
from scipy.optimize import minimize
H = os.path.dirname(os.path.abspath(__file__)); ID = {'American Family Field': 32, 'Daikin Park': 2392, 'Minute Maid Park': 2392, 'T-Mobile Park': 680, 'loanDepot park': 4169, 'Globe Life Field': 5325, 'Rogers Centre': 14, 'Chase Field': 15}
m = pd.read_parquet(H + '/.cache/mlb_game_meta.parquet'); m['id'] = m.venue.map(ID); m = m[m.id.notna()].copy(); m['id'] = m.id.astype(int); m['y'] = m.date.str[:4]; m['shut'] = m.cond.fillna('').str.contains('Roof Closed|Dome').astype(int)
st = {}
for f in glob.glob(H + '/.cache/mlb_box/2*.json'):
    for r in json.load(open(f)): st[r['gpk']] = r['start_time']
W = {(int(f.split('/')[-1][:-10]), f[-9:-5]): pd.DataFrame(json.load(open(f))['hourly']).set_index('time') for f in glob.glob(H + '/.cache/mlb_roof/*.json')}
def at(r):
    w = W[r.id, r.y]; i = w.index.get_loc(st[r.game_pk][:13] + ':00'); return w.temperature_2m.iloc[i:i + 3].mean(), w.precipitation.iloc[max(0, i - 3):i + 4].sum()
m = m[m.game_pk.isin(st)]; m[['T', 'rain']] = [at(r) for r in m.itertuples()]; m['wet'] = (m.rain > 0.01).astype(int)
z = lambda q, T, wet: q[0] + q[1] * np.maximum(0, q[2] - T) / 5 + q[3] * np.maximum(0, T - q[4]) / 5 + q[5] * wet
LO, HI = [-8, 0, 45, 0, 78, 0], [8, 8, 76, 8, 100, 8]
def fit(d):
    T, w, y = d['T'].values, d.wet.values, d.shut.values; best = None
    for c in (55, 62, 70):
        for h in (82, 90, 96):
            def loss(q):
                x = z(q, T, w); return np.logaddexp(0, x).sum() - (y * x).sum() + 0.05 * (q[0] ** 2 + q[1] ** 2 + q[3] ** 2 + (q[5] - 3) ** 2)
            r = minimize(loss, [-1, 1, c, 1, h, 3], bounds=list(zip(LO, HI)))
            if best is None or r.fun < best.fun: best = r
    return best.x
ll = lambda y, p: -(y * np.log(p) + (1 - y) * np.log(1 - p)).mean(); cl = lambda p: np.clip(p, .01, .99); out = []
for Y in ('2025', '2026'):
    for i, d in m[m.y == Y].groupby('id'):
        tr = m[(m.id == i) & (m.y < Y)]; q = fit(tr); p = cl(1 / (1 + np.exp(-z(q, d['T'].values, d.wet.values)))); out.append(d.assign(p=p, base=cl(tr.shut.mean())))
o = pd.concat(out); print(len(o), 'games held out | log loss', round(ll(o.shut, o.p), 3), 'against', round(ll(o.shut, o.base), 3), 'for the park average | right', round(((o.p > .5) == o.shut).mean(), 3), 'always shut', round(o.shut.mean(), 3))
print(o.assign(b=pd.cut(o.p, [0, .1, .3, .5, .7, .9, 1])).groupby('b', observed=True).agg(n=('p', 'size'), said=('p', 'mean'), shut=('shut', 'mean')).round(3).to_string()); print(o.groupby('venue').apply(lambda d: pd.Series({'n': len(d), 'shut': d.shut.mean(), 'said': d.p.mean(), 'right': ((d.p > .5) == d.shut).mean()}), include_groups=False).round(2).to_string())
if '--write' in sys.argv: json.dump({str(i): [round(float(v), 4) for v in fit(d)] for i, d in m.groupby('id')}, open(H + '/mlb_roof.json', 'w')); print(open(H + '/mlb_roof.json').read())
