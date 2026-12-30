"""Our NFL projections mixed with ESPN's weekly ones (12/29). Role news (who is hurt, who is really starting) reaches ESPN's projections and never our box
scores: our inputs explain none of what they add. log(mean) = a + b * log(ours) + c * log(ESPN), one line per board and position group (log odds for the
anytime TD), fitted on every player the build priced in 2023-26.
Reads the live build's own replays and the saved projections from ~/ron-engine/study/rush2 (y_<season>_<week>.jsonl, D2.pkl; mix.py there holds the
walk-forward test by season and the 2026 closes). Kept out of the repo: the projections are ESPN's.
    python3 research/espn_mix.py            -> research/espn_mix_model.json"""
import os, sys, json, numpy as np, pandas as pd
S = os.path.expanduser('~/ron-engine/study/rush2'); HERE = os.path.dirname(os.path.abspath(__file__)); FL = {'rush': 3, 'rec': 2, 'recn': .2, 'rr': 4, 'td': .01}; E = {'rush': 'e_yd', 'rec': 'e_ryd', 'recn': 'e_rec', 'rr': 'e_rr', 'td': 'e_td'}
GROUPS = [('rush', 'RB', ['RB']), ('rr', 'RB', ['RB']), ('rr', 'WR', ['WR', 'TE']), ('rec', 'all', ['RB', 'WR', 'TE']), ('recn', 'all', ['RB', 'WR', 'TE']), ('td', 'RB', ['RB']), ('td', 'WR', ['WR', 'TE']), ('td', 'QB', ['QB'])]
lg = np.log


def fit(A, y, td):
    mn, sd = A.mean(0), A.std(0); Z = np.column_stack([np.ones(len(A)), (A - mn) / sd]); w = np.zeros(Z.shape[1]); w[0] = lg(y.mean() / (1 - y.mean())) if td else lg(y.mean()); s = 1 if td else y.mean()
    for _ in range(60):
        e = Z @ w; m = 1 / (1 + np.exp(-e)) if td else np.exp(e); v = m * (1 - m) if td else m; w += np.linalg.solve((Z * v[:, None]).T @ Z / s + np.diag([0] + [2.] * A.shape[1]), Z.T @ (y - m) / s - np.r_[0, 2 * w[1:]])
    b = w[1:] / sd; return [round(float(x), 5) for x in (w[0] - (b * mn).sum(), *b)]


def coefs(D, bd, pos, thin=0):
    q = D[(D.b == bd) & (D.thin == thin) & D.pos.isin(pos) & D[E[bd]].notna()]; td = bd == 'td'
    X = np.column_stack([lg(q.p.clip(.005, .95) / (1 - q.p.clip(.005, .95))) if td else lg(q.mu.clip(lower=FL[bd])), lg(q[E[bd]].clip(lower=FL[bd]))]); y = (q[bd] > 0) * 1. if td else q[bd].clip(lower=0)
    return fit(X, y.values.astype(float), td), len(q)


def model(D):
    o = {'floor': FL, 'groups': {}, 'thin': {}}
    for bd, g, pos in GROUPS: c, n = coefs(D, bd, pos); o['groups'][f'{bd}|{g}'] = c; print(f'{bd}|{g}', n, c)
    for bd in ('rec', 'recn', 'rr'): c, n = coefs(D, bd, ['RB', 'WR', 'TE'], 1); o['thin'][bd] = c; print('thin', bd, n, c)
    o['thin']['rush'] = o['thin']['rr']      # 82 rows of its own: priced on rush + receiving's line
    return o


if __name__ == '__main__':
    D = pd.read_pickle(f'{S}/D2.pkl').drop_duplicates(['season', 'week', 'pid', 'b'])
    json.dump({'note': 'research/espn_mix.py: log(mean) = a + b log(ours) + c log(ESPN); td on the log-odds of ours. fitted 2023-26', **model(D)}, open(f'{HERE}/espn_mix_model.json', 'w'), indent=1)
