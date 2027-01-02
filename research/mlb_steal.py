"""Stolen bases, a price: 1+ steal for every starting batter, walk-forward.   python3 research/mlb_steal.py
Chance he's on first x he goes x he's safe, each from the days before: his attempts and success per time on first (this season, last at part), the other
catcher's and starter's record against runners, hands, slot, home. Fitted on 2025 (2024 is history), judged on 2026. Writes .cache/mlb_engine/steal.parquet,
mlb_steal.json (the weights; scripts/mlb-steal.js computes the same inputs) and .cache/mlb_engine/steal.json for the parity check (research/mlb_steal_parity.mjs)."""
import glob, json, os, numpy as np, pandas as pd
H = os.path.dirname(os.path.abspath(__file__)); C = H + '/.cache/'
B = pd.concat(pd.read_parquet(f) for f in sorted(glob.glob(C + 'mlb_bat/*.parquet'))); B['team'], B['opp'] = B.team.replace('OAK', 'ATH'), B.opp.replace('OAK', 'ATH')
B['on'] = B.h - B.d2 - B.d3 - B.hr + B.bb + B.hbp; B['att'] = B.sb + B.cs; B['n'] = 1
P = pd.concat([x[['pitcher', 'p_throws']] for x in (pd.read_parquet(f) for f in glob.glob(C + 'savant_pa/*.parquet') if '_pit' not in f) if len(x)]).drop_duplicates('pitcher').set_index('pitcher').p_throws
def prior(d, key, cols):
    """Sums of cols per key over earlier days: this season, and last season whole."""
    g = d.groupby([key, 'season', 'date'])[cols].sum().reset_index().sort_values([key, 'date']); c = g.groupby([key, 'season'])[cols].cumsum() - g[cols]; o = g[[key, 'season', 'date']].join(c.add_prefix('c_')); t = d.groupby([key, 'season'])[cols].sum().reset_index(); t['season'] += 1
    return o.merge(t.rename(columns={x: 'p_' + x for x in cols}), on=[key, 'season'], how='left').fillna(0)
S = B[B.start].copy(); cat = B[B.start & (B.pos == 'C')].drop_duplicates(['game_pk', 'team'])[['game_pk', 'team', 'pid']].rename(columns={'team': 'opp', 'pid': 'cat'}); S = S.merge(cat, on=['game_pk', 'opp'], how='left')
F = B.merge(cat, on=['game_pk', 'opp'], how='left'); lg = B.groupby(['season', 'date'])[['on', 'att', 'sb']].sum().reset_index(); k = lg.groupby('season')[['on', 'att', 'sb']].cumsum() - lg[['on', 'att', 'sb']]; t = B.groupby('season')[['on', 'att', 'sb']].sum(); pv = lambda y, c: t[c].get(y - 1, t[c][y])
for c in ('on', 'att', 'sb'): lg['l_' + c] = k[c] + [pv(y, c) * .1 for y in lg.season]
S = S.merge(lg[['date', 'l_on', 'l_att', 'l_sb']], on='date')
S = S.merge(prior(B, 'pid', ['on', 'att', 'sb', 'pa', 'n']), on=['pid', 'season', 'date'], how='left')
for key, nm in (('cat', 'k'), ('opp_sp', 's'), ('opp', 't')): q = prior(F.dropna(subset=[key]), key, ['on', 'att', 'sb']); S = S.merge(q.rename(columns={c: nm + c for c in q.columns if c[:2] in ('c_', 'p_')}), on=[key, 'season', 'date'], how='left')
S = S.fillna(0); ar, sr = S.l_att / S.l_on, S.l_sb / S.l_att; lo = lambda p: np.log(p / (1 - p)); W = .5
sh = lambda n, s, K, p: (s + K * p) / (n + K)
S['x_att'] = np.log(sh(S.c_on + W * S.p_on, S.c_att + W * S.p_att, 15, ar) / ar); S['x_suc'] = lo(sh(S.c_att + W * S.p_att, S.c_sb + W * S.p_sb, 15, sr)) - lo(sr)
S['x_onf'] = np.log(sh(S.c_pa + W * S.p_pa, S.c_on + W * S.p_on, 60, .235) / .235); S['x_cat'] = np.log(sh(S.kc_on + W * S.kp_on, S.kc_att + W * S.kp_att, 200, ar) / ar); S['x_cats'] = lo(sh(S.kc_att + W * S.kp_att, S.kc_sb + W * S.kp_sb, 30, sr)) - lo(sr)
S['x_sp'] = np.log(sh(S.sc_on + W * S.sp_on, S.sc_att + W * S.sp_att, 80, ar) / ar); S['x_L'] = (S.opp_sp.map(P) == 'L').astype(float); S['x_home'] = S.home.astype(float); S['x_top'] = (S.slot <= 2).astype(float); S['x_bot'] = (S.slot >= 8).astype(float); S['x_att2'] = S.x_att ** 2; S['x_lg'] = np.log(ar / .09)
X = ['x_att', 'x_att2', 'x_suc', 'x_onf', 'x_cat', 'x_cats', 'x_sp', 'x_L', 'x_home', 'x_top', 'x_bot', 'x_lg']; S['y'] = (S.sb > 0).astype(float)
def fit(A, y, r=2):
    A = np.column_stack([np.ones(len(A)), A]); b = np.zeros(A.shape[1]); b[0] = -2.8
    for _ in range(12): p = 1 / (1 + np.exp(-A @ b)); M = A.T @ (A * (p * (1 - p))[:, None]) + r * np.eye(len(b)); b += np.linalg.solve(M, A.T @ (y - p) - r * b * (np.arange(len(b)) > 0))
    return b, b * np.sqrt(np.diag(M))
tr, te = S[(S.date >= '2025-04-15') & (S.season == 2025)], S[S.season == 2026]; b, z = fit(tr[X].values, tr.y.values); S['p'] = 1 / (1 + np.exp(-(b[0] + S[X].values @ b[1:]))); te = S[S.season == 2026]
auc = lambda y, p: (pd.Series(p).rank().values[y == 1].sum() - y.sum() * (y.sum() + 1) / 2) / (y.sum() * (len(y) - y.sum())); ll = lambda p, y: -np.mean(y * np.log(p) + (1 - y) * np.log(1 - p))
print('weights', '  '.join(f'{n[2:]} {v:.2f} ({q:.1f})' for n, v, q in zip(['x_one'] + X, b, z))); y = te.y.values; print(f'2026: {len(te)} starters, stole {100*y.mean():.1f}%, priced {100*te.p.mean():.1f}%, AUC {auc(y, te.p.values):.3f}, log loss {ll(te.p.values, y):.4f} (everyone the same {ll(np.full(len(y), y.mean()), y):.4f})')
q = pd.qcut(te.p, 10, labels=False); print('tenths priced', (100 * te.p.groupby(q).mean()).round(1).tolist(), '\n       stole ', (100 * te.y.groupby(q).mean()).round(1).tolist()); a = te[te.date < '2026-05-01']; print(f'April: priced {100*a.p.mean():.1f}, stole {100*a.y.mean():.1f}')
S[S.date >= '2025-04-15'][['date', 'game_pk', 'pid', 'p', 'y']].to_parquet(C + 'mlb_engine/steal.parquet')
json.dump({'names': ['one'] + [x[2:] for x in X], 'b': [float(x) for x in b]}, open(H + '/mlb_steal.json', 'w')); F['L'] = (F.opp_sp.map(P) == 'L').astype(int)
Q = S.drop_duplicates(['game_pk', 'pid']).set_index(['game_pk', 'pid']).p.to_dict(); num = lambda v: None if v != v else int(v)
json.dump([[r.date, int(r.game_pk), int(r.pid), num(r.cat), int(r.opp_sp), int(r.L), int(r.home), int(r.slot), int(r.start), int(r.on), int(r.att), int(r.sb), int(r.pa), Q.get((r.game_pk, r.pid))] for r in F.sort_values(['date', 'game_pk']).itertuples()], open(C + 'mlb_engine/steal.json', 'w'))
