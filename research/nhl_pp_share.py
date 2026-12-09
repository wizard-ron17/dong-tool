"""PP unit from more than one game (research, 2026-12-09). Ron's 12/01 grade: NHL PP points trail the close
(log loss +.019, AUC .589 vs .625). The build takes each skater's PP unit from his team's PREVIOUS game only
(research/nhl_pp_unit.py); one game's units are noisy (a shuffle, an injury, a 5-on-3). Here, the same
offset-and-cross-fit test as nhl_pp_unit.py, scoring signals known before puck drop:
  prev     previous game's unit (shipped: PP1 / PP2 dummies)
  freq3    share of the team's last 3 games he was on PP1 / PP2
  share3   his PP time / the team's PP time (top skater's PP seconds), mean over the last 3 games
  share5   the same over 5
  prev+share3
    python3 research/nhl_pp_share.py       (prints only)
"""
import json, os, sys
sys.argv = sys.argv[:1] + ['--export']
import numpy as np, pandas as pd
import nhl_points as NP
from nhl_sog import poisson_irls
from nhl_goals import isotonic_fit

HERE = os.path.dirname(os.path.abspath(__file__))
S = 20252026
combos = json.load(open(os.path.join(HERE, '.cache/nhl_combos_2025.json')))
hist = {}                                         # team -> list of (date, {pid: unit}, {pid: pp share})
for gid, g in sorted(((k, v) for k, v in combos.items() if v), key=lambda kv: kv[1]['date'] + kv[0]):
    for team, t in g['teams'].items():
        unit = {int(p): i + 1 for i, grp in enumerate(t['pp']) for p in grp}
        pp = {int(p): v[1] for p, v in t.get('toi', {}).items()}
        top = max(pp.values()) if pp else 0
        share = {p: (s / top if top > 0 else 0.0) for p, s in pp.items()}
        hist.setdefault(team, []).append((g['date'], unit, share))

def feats(date, team, pid):
    h = [x for x in hist.get(team, []) if x[0] < date]
    if not h: return None
    l3, l5 = h[-3:], h[-5:]
    return dict(ppu=h[-1][1].get(pid, 0),
                f1=np.mean([x[1].get(pid, 0) == 1 for x in l3]), f2=np.mean([x[1].get(pid, 0) == 2 for x in l3]),
                s3=np.mean([x[2].get(pid, 0.0) for x in l3]), s5=np.mean([x[2].get(pid, 0.0) for x in l5]))

D = NP.D
tr, te = D[D.season < S], D[D.season == S].copy()
F = [feats(d, t, int(p)) for d, t, p in zip(te.date, te.team, te.pid)]
ok = np.array([f is not None for f in F]); te = te[ok].copy()
for k in ('ppu', 'f1', 'f2', 's3', 's5'): te[k] = [f[k] for f in F if f is not None]
te['pp1'] = (te.ppu == 1).astype(float); te['pp2'] = (te.ppu == 2).astype(float)
print(f'{len(te):,} 2025-26 skater-games')

def offset(target):
    feats_ = NP.SHIPPED[target]
    ref = {f: (tr[f].mean(), tr[f].std() or 1.0) for f in feats_}
    b = poisson_irls(NP.design(tr, feats_, ref), tr[target].to_numpy(float))
    mu = np.exp(np.clip(NP.design(te, feats_, ref) @ b, -8, 3))
    if target == 'ppp':
        mtr = np.exp(np.clip(NP.design(tr, feats_, ref) @ b, -8, 3))
        kx, ky = isotonic_fit(1 - np.exp(-mtr), (tr.ppp.to_numpy() > 0).astype(float))
        mu = -np.log(1 - np.clip(np.interp(1 - np.exp(-mu), kx, ky), 1e-5, 0.97))
    return np.log(mu)

def fit(off, X, y):
    w = np.zeros(X.shape[1])
    for _ in range(40):
        mu = np.exp(off + X @ w); w += np.linalg.solve((X * mu[:, None]).T @ X + 1e-6 * np.eye(len(w)), X.T @ (y - mu))
    return w

def lls(mu, y):
    h = (y > 0).astype(float); p = np.clip(1 - np.exp(-mu), 1e-6, 1 - 1e-6)
    return -(h * np.log(p) + (1 - h) * np.log(1 - p))

def auc(p, h):
    o = np.argsort(p); r = np.empty(len(p)); r[o] = np.arange(1, len(p) + 1)
    n1 = h.sum(); return (r[h == 1].sum() - n1 * (n1 + 1) / 2) / (n1 * (len(h) - n1))

one = np.ones(len(te))
V = {'level': [one], 'prev': [one, te.pp1, te.pp2], 'freq3': [one, te.f1, te.f2],
     'share3': [one, te.s3], 'share5': [one, te.s5], 'prev+share3': [one, te.pp1, te.pp2, te.s3],
     'freq3+share3': [one, te.f1, te.f2, te.s3]}
h1 = (te.date < '2026-01-01').to_numpy()
for target in ('pts', 'a', 'ppp'):
    off, y = offset(target), te[target].to_numpy(float)
    res = {}
    for name, cols in V.items():
        X = np.column_stack(cols); mu = np.empty(len(te))
        for a, b in ((h1, ~h1), (~h1, h1)):
            w = fit(off[a], X[a], y[a]); mu[b] = np.exp(off[b] + X[b] @ w)
        res[name] = (lls(mu, y), 1 - np.exp(-mu))
    base = res['prev'][0]
    print(f'\n{target}  (vs shipped prev-game unit; per-1000 log loss, paired se; AUC)')
    for name, (l, p) in res.items():
        d = l - base
        print(f'  {name:14s} ll {l.mean():.5f}  {1000 * d.mean():+6.2f} (se {1000 * d.std() / np.sqrt(len(d)):.2f})  AUC {auc(p, (y > 0).astype(int)):.4f}')
