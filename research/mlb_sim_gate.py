"""Does the simulated season look like the real one? Results only, no prices.   python3 research/mlb_sim_gate.py [name]
Needs `node research/mlb_engine.mjs sim <N> <part> <parts>` run for every part first."""
import json, glob, os, sys, numpy as np, pandas as pd
H = os.path.dirname(os.path.abspath(__file__)); C = H + '/.cache/'; nm = sys.argv[1] if len(sys.argv) > 1 else 'sim'
G = [g for f in sorted(glob.glob(C + f'mlb_engine/{nm}-*.json')) for g in json.load(open(f))]; B = pd.concat(pd.read_parquet(f) for f in glob.glob(C + 'mlb_bat/*.parquet')); B = B[B.start]; B['hrr'] = B.h + B.r + B.rbi; B['s1'] = B.h - B.d2 - B.d3 - B.hr
P = pd.concat([x[['game_pk', 'top', 'inning', 'bat_score', 'post_bat_score']] for x in (pd.read_parquet(f) for f in glob.glob(C + 'mlb_state/*_pa.parquet')) if len(x)]); R = P.groupby(['game_pk', 'top']).post_bat_score.max().unstack(); I = P.groupby('game_pk').inning.max()
m = lambda p: float(np.dot(p, np.arange(len(p)))); K = ['pa', 'h', 'tb', 'hr', 's1', 'k', 'bb', 'r', 'rbi', 'hrr']; rows = []; T = []
for g in G:
    for s in (0, 1):
        T.append((g['d'], g['runs'][s], int(R.loc[g['g'], s == 0]), s, g['xtra'], I[g['g']] > 9))
        for b in range(9): x = g['bat'][s][b]; rows.append((g['d'], g['g'], g['ids'][s][b], b + 1, s, *[m(x[k]) for k in K], *[1 - sum(x[k][:n]) for k, n in (('r', 1), ('r', 2), ('rbi', 1), ('rbi', 2), ('hrr', 1), ('hrr', 2), ('hrr', 3), ('hrr', 4), ('h', 1), ('tb', 2), ('k', 1), ('s1', 1), ('d2', 1), ('d3', 1), ('hr', 1), ('bb', 1))]))
L = ['r1', 'r2', 'rbi1', 'rbi2', 'hrr1', 'hrr2', 'hrr3', 'hrr4', 'h1', 'tb2', 'k1', 's11', 'd21', 'd31', 'hr1', 'bb1']; D = pd.DataFrame(rows, columns=['date', 'game_pk', 'pid', 'sl', 'home'] + ['m_' + k for k in K] + L).drop(columns='home').merge(B[['game_pk', 'pid', 'home'] + K + ['d2', 'd3']], on=['game_pk', 'pid'])
D['home'] = D.home.astype(int); q = P.copy(); q['run'] = 0.0; q = q.sort_index()
from mlb_audit_slope import slope
for lab, a, z in (('2025', '2025', '2026'), ('2026 to Aug 6', '2026', '2026-08-07')):
    t = [x for x in T if a <= x[0] < z]
    if not t: continue
    p = np.mean([x[1] for x in t], 0); y = np.array([x[2] for x in t]); mu = m(p); v = float(np.dot(p, (np.arange(25) - mu) ** 2)); d = D[(D.date >= a) & (D.date < z)]
    print(f"\n{lab}: {len(t)//2} games | team runs {mu:.3f} / {y.mean():.3f} ({100*(mu/y.mean()-1):+.1f}%) | variance {v:.2f} / {y.var():.2f} | shutouts {100*p[0]:.1f} / {100*(y==0).mean():.1f} | 8+ {100*p[8:].sum():.1f} / {100*(y>=8).mean():.1f} | extras {100*np.mean([x[4] for x in t]):.1f} / {100*np.mean([x[5] for x in t]):.1f} | home {m(np.mean([x[1] for x in t if x[3]],0)):.2f} / {np.mean([x[2] for x in t if x[3]]):.2f}, away {m(np.mean([x[1] for x in t if not x[3]],0)):.2f} / {np.mean([x[2] for x in t if not x[3]]):.2f}")
    for s in (0, 1): e = d[d.home == s]; print('  ' + ('away', 'home')[s], ' '.join(f"{k} {100*(e['m_'+k].mean()/e[k].mean()-1):+.1f}%" for k in K), '| runs by inning ours', np.round(np.mean([g['inn'][s] for g in G if a <= g['d'] < z], 0), 2).tolist())
    print('  slope of results on ours', ' '.join('%s %.2f+-%.2f' % (c, *slope(d[c].values, (d[c[:-1]] >= int(c[-1])).values)) for c in L))
    print('  per start, ours / real:', ' '.join(f"{k} {d['m_'+k].mean():.3f}/{d[k].mean():.3f}({100*(d['m_'+k].mean()/d[k].mean()-1):+.1f}%)" for k in K))
    for k in ('pa', 'r', 'rbi'): q = d.groupby('sl')[['m_' + k, k]].mean(); print(f'  {k} by spot', ' '.join(f'{i}: {r.iloc[0]:.2f}/{r.iloc[1]:.2f}' for i, r in q.iterrows()))
    f = lambda c: (d[c[:-1]] >= int(c[-1])).values; print('  lines, ours / real / log loss:', ' '.join(f"{c} {100*d[c].mean():.1f}/{100*f(c).mean():.1f} {-np.mean(np.where(f(c), np.log(d[c].clip(1e-4)), np.log(1-d[c].clip(1e-4, 1-1e-4)))):.4f} |" for c in L))
