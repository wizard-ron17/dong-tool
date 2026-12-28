"""Anytime TD: the same "who's available tonight" shares as rushing and receiving, as a step in log-odds (12/28).
L = a + b.x on the shipped price's log-odds, his share of the room's carries (backs) and targets, and his last game's
snaps against his last three; the price moves half way to it. Fitted on the build replayed 2023-2025 (.cache/rush_room/td_*.csv).
Tested and left out: run defense, pass defense, game total (nothing); this season's efficiency (2025 worse).
    python3 research/td_room.py [--export]"""
import os, sys, glob, json, warnings; warnings.filterwarnings('ignore')
import numpy as np, pandas as pd
H = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, H); C = f'{H}/.cache/rush_room'
import rush_room as RU, rec_room as RC
lg = np.log; FS = ['lp', 'rb', 'te', 'carries', 'targets', 'targets_rb', 'snap']
def fit(a):
    Z = np.column_stack([np.ones(len(a)), a[FS]]); b0 = np.r_[0, 1, np.zeros(len(FS) - 1)]; b = b0.copy()
    for _ in range(30):
        p = 1 / (1 + np.exp(-(Z @ b))); d = np.linalg.solve((Z * (p * (1 - p))[:, None]).T @ Z + np.eye(len(b)), Z.T @ (a.y - p) - (b - b0)); b += d
    return b
if __name__ == '__main__':
    X = pd.concat([pd.read_csv(f) for f in glob.glob(f'{C}/td_20*.csv')]); X = X[X.pos.isin(['RB', 'WR', 'TE']) & (X.p > 0)][['season', 'week', 'pid', 'pos', 'p']].drop_duplicates(['season', 'week', 'pid'])
    F, _ = RC.features(*RC.frames()); ru = RU.features(*RU.frames())[['season', 'week', 'pid', 'q']].rename(columns={'q': 'qc'})
    P = pd.concat([pd.read_parquet(f, columns=['season', 'week', 'rush_touchdown', 'pass_touchdown', 'td_player_id']) for f in [f'{H}/.cache/nfl/pbp_{y}.parquet' for y in (2023, 2024, 2025)] + [f'{C}/play_by_play_2026.parquet']])
    P = P[((P.rush_touchdown == 1) | (P.pass_touchdown == 1)) & P.td_player_id.notna()]; td = set(zip(P.season, P.week, P.td_player_id))
    t = X.merge(F, on=['season', 'week', 'pid']).merge(ru, on=['season', 'week', 'pid'], how='left'); t['y'] = [float((s, w, p) in td) for s, w, p in zip(t.season, t.week, t.pid)]
    p = t.p.clip(.003, .95); t['lp'] = lg(p / (1 - p)); rb = t.pos == 'RB'; t['rb'] = rb * 1.; t['te'] = (t.pos == 'TE') * 1.; t['carries'] = np.where(rb, t.qc.fillna(lg(.1)), 0); t['targets'] = np.where(rb, 0, t.q); t['targets_rb'] = np.where(rb, t.q, 0)
    for s in (2024, 2025, 2026):
        b = fit(t[t.season < s]); e = t[t.season == s]; pn = 1 / (1 + np.exp(-(np.column_stack([np.ones(len(e)), e[FS]]) @ b + e.lp) / 2)); p0 = e.p; d = -(e.y * lg(pn) + (1 - e.y) * lg(1 - pn)) + (e.y * lg(p0) + (1 - e.y) * lg(1 - p0)); print(f'{s} n {len(e)} log loss {d.mean():+.5f} (t {d.mean()/d.std()*len(d)**.5:+.1f}) said {pn.mean():.3f} hit {e.y.mean():.3f}')
    b = fit(t[t.season < 2026]); out = {'a': round(float(b[0]), 5), 'b': dict(zip(FS, [round(float(x), 5) for x in b[1:]]))}; print(out)
    if '--export' in sys.argv:
        f = f'{H}/depth_model.json'; M = json.load(open(f)); M['td_room'] = {**out, 'note': "Anytime TD, backs / receivers / tight ends: log-odds move half way to a + b.x (his share of tonight's carries and targets, last game's snaps). research/td_room.py. 12/28."}; json.dump(M, open(f, 'w'), indent=1); print('exported')
