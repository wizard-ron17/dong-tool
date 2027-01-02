"""Prices made before the line-ups post (the club's last line-up against that hand) against the same games priced with the real one: men who did start, 2026 to Aug 6.
GUESS=1 node research/mlb_engine.mjs sim 1200 <part> <parts> '{"tt":1,"from":"2026-04-05","to":"2026-08-07"}' spot; the same without GUESS named arm; python3 research/mlb_spot_gate.py"""
import json, glob, os, numpy as np, pandas as pd
C = os.path.dirname(os.path.abspath(__file__)) + '/.cache/'; B = pd.concat(pd.read_parquet(f) for f in glob.glob(C + 'mlb_bat/2026*.parquet')); B = B[B.start]; B['hrr'] = B.h + B.r + B.rbi; R = {(r.game_pk, r.pid): r for r in B.itertuples()}
def load(n): return {(g['g'], b): (g['bat'][s][i], i + 1) for f in glob.glob(C + f'mlb_engine/{n}-*.json') for g in json.load(open(f)) for s in (0, 1) for i, b in enumerate(g['ids'][s])}
a, s = load('arm'), load('spot'); K = [k for k in s if k in a and k in R]; named = len(s); print(f'{named} named, {len(K)} started ({len(K)/named:.3f}), same spot {np.mean([a[k][1] == s[k][1] for k in K]):.3f}'); ll = lambda p, y: -np.log(np.where(y, p, 1 - p).clip(1e-4))
for st, n in (('h', 1), ('h', 2), ('tb', 2), ('hr', 1), ('k', 1), ('bb', 1), ('r', 1), ('rbi', 1), ('hrr', 2), ('hrr', 3)):
    y = np.array([getattr(R[k], st) >= n for k in K]); p, q = (np.array([1 - sum(x[k][0][st][:n]) for k in K]) for x in (a, s)); d = ll(q, y) - ll(p, y); print(f'{st}{n}+  real {100*y.mean():.1f}  line-up known {100*p.mean():.1f} {ll(p, y).mean():.4f}  guessed {100*q.mean():.1f} {ll(q, y).mean():.4f}  cost {d.mean():+.4f} (t {d.mean()/d.std()*len(d)**.5:.1f})')
