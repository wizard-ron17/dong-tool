"""Opener days: will the listed starter come out early, and who takes over? From box scores alone (.cache/mlb_box), 2024-26.
   python3 research/mlb_bulk.py            fit on 2024-25, grade on 2026
   python3 research/mlb_bulk.py --write    fit on all three -> mlb_bulk.json (scripts/mlb-live.js reads it) and .cache/mlb_engine/bulk.json (every flagged day, for mlb_bulk_sim.mjs)
A day is flagged when the starter's biggest outing of his last five this season (the past 35 days) is 45 pitches or fewer. Candidates: men who pitched for the club in the last 25 days, threw 40+ in one of their last
four, have three days' rest and aren't starting in the next two days. One score each, and one for nobody (the pen shares it): chance = e^score / the sum."""
import glob, json, os, sys, numpy as np, pandas as pd
from scipy.optimize import minimize
H = os.path.dirname(os.path.abspath(__file__)); L = []
for f in sorted(glob.glob(H + '/.cache/mlb_box/2*.json')): L += json.load(open(f))
B = pd.DataFrame(L); B = B[B.date > '2024'].drop_duplicates(['gpk', 'pid']).sort_values(['date', 'start_time', 'order']); B['dn'] = (pd.to_datetime(B.date) - pd.Timestamp('2024-01-01')).dt.days; B['y'] = B.date.str[:4]
P = {k: g for k, g in B.groupby(['pid', 'y'])}; T = {k: g for k, g in B.groupby(['team', 'y'])}; S = B[B.gs == 1]; F2 = B[B.order == 1].set_index(['gpk', 'team'])
NAMES = ['rest3', 'rest4', 'rest56', 'rest7', 'rest10', 'proven', 'mix', 'starter', 'last', 'big']
def feat(rest, proven, gs, last, mx): return [rest == 3, rest == 4, rest in (5, 6), rest in (7, 8), rest >= 10, proven, 0 < gs < 1, gs == 1, (last - 60) / 20, (mx - 75) / 20]
D = []
for r in S.itertuples():
    me = P[r.pid, r.y]; me = me[(me.dn < r.dn) & (me.dn >= r.dn - 35)].tail(5)
    if len(me) < 3 or me.pitches.max() > 45 or (r.gpk, r.team) not in F2.index: continue
    t = T[r.team, r.y]; h = t[(t.dn < r.dn) & (t.dn >= r.dn - 25)]; nxt = set(t[(t.gs == 1) & (t.dn > r.dn) & (t.dn <= r.dn + 2)].pid); two = F2.loc[(r.gpk, r.team)]; C = []
    for p, q in h.groupby('pid'):
        rest, l = r.dn - q.dn.iloc[-1], q.tail(4)
        if p == r.pid or p in nxt or rest < 3 or l.pitches.max() < 40: continue
        C.append((p, feat(rest, bool(((q.gs == 0) & (q.outs >= 9)).any()), q.gs.mean(), q.pitches.iloc[-1], l.pitches.max())))
    long = two.outs >= 9 and r.outs <= 9; D.append(dict(g=int(r.gpk), team=r.team, d=r.date, sp=int(r.pid), y=r.y, outs=r.outs, C=C, who=two.pid, long=bool(long), hit=next((i for i, c in enumerate(C) if long and c[0] == two.pid), -1)))
def lp(w, d):
    s = np.array([0.0] + [w[0] + np.dot(w[1:], np.asarray(c[1], float)) for c in d['C']]); return s - np.logaddexp.reduce(s)
fit = lambda E: minimize(lambda w: -sum(lp(w, d)[d['hit'] + 1] for d in E) + 0.1 * (w[1:] ** 2).sum(), np.zeros(1 + len(NAMES))).x
a, b = [d for d in D if d['y'] < '2026'], [d for d in D if d['y'] == '2026']; w = fit(a); Q = [np.exp(lp(w, d)) for d in b]; top = np.array([q[1:].max() if len(q) > 1 else 0 for q in Q]); ok = np.array([len(q) > 1 and q[1:].argmax() == d['hit'] for q, d in zip(Q, b)]); lng = np.array([d['long'] for d in b])
print(len(a), len(b), 'flagged days | 2026: starter out within 3 innings', round(np.mean([d['outs'] <= 9 for d in b]), 3), 'a long man followed', round(lng.mean(), 3), '| he was on our list', round(np.mean([d['hit'] >= 0 for d in b if d['long']]), 3), '| top name right', round(ok[lng].mean(), 3), 'of those days')
for lo, hi in ((0, .25), (.25, .4), (.4, .55), (.55, .7), (.7, 1)): k = (top >= lo) & (top < hi); print(f'  said {lo:.2f}-{hi:.2f}: {k.sum()} days, mean {top[k].mean() if k.any() else 0:.3f}, happened {ok[k].mean() if k.any() else 0:.3f}')
print({n: round(x, 2) for n, x in zip(['base'] + NAMES, w)})
if '--write' in sys.argv:
    w = fit(D); json.dump(dict(open=0.85, max=45, min=40, back=25, names=NAMES, w=[round(float(x), 4) for x in w]), open(H + '/mlb_bulk.json', 'w'))
    json.dump([dict(g=d['g'], team=d['team'], d=d['d'], sp=d['sp'], who=int(d['who']), long=d['long'], outs=int(d['outs']), c=sorted([[int(c[0]), round(float(q), 4)] for c, q in zip(d['C'], np.exp(lp(w if d['y'] < '2026' else w, d))[1:])], key=lambda x: -x[1])) for d in D], open(H + '/.cache/mlb_engine/bulk.json', 'w'))
