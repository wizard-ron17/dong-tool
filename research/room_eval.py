"""Grades research/room_replay.mjs: the backfield step off / on (and role boosts at .75) on 2026, against results and the
market's main lines.   python3 research/room_eval.py"""
import glob, os, sys, json, subprocess, warnings; warnings.filterwarnings('ignore')
import numpy as np, pandas as pd
H = os.path.dirname(os.path.abspath(__file__)); CV = os.path.expanduser('~/smartstake-data/study/cv'); sys.path[:0] = [CV, os.path.dirname(CV)]
from results import norm
R = pd.concat([pd.read_csv(f) for f in glob.glob(f'{H}/.cache/room_replay_2026_*.csv')])
A = pd.read_csv(f'{H}/.cache/stats_player_week_2026.csv', low_memory=False); A = A[A.season_type == 'REG'].rename(columns={'player_id': 'pid'})
A = A.assign(rush=A.rushing_yards.fillna(0), rec=A.receiving_yards.fillna(0), recn=A.receptions.fillna(0), rr=A.rushing_yards.fillna(0) + A.receiving_yards.fillna(0)).set_index(['pid', 'week'])
P = R.pivot_table(index=['week', 'board', 'pid', 'name', 'team'], columns='v', values='mu').reset_index().merge(R[R.v == 'on'][['week', 'board', 'pid', 'roleX', 'depth']], on=['week', 'board', 'pid'])
P = P[P.board.isin(['rush', 'rr', 'rec', 'recn'])]
P['y'] = [A[b].get((p, w), np.nan) if (p, w) in A.index else np.nan for p, w, b in zip(P.pid, P.week, P.board)]; P = P[P.y.notna()]
P['k'] = P.on / P.off
print(f'{len(P)} rows, weeks {P.week.min()}-{P.week.max()}')
for b in ('rush', 'rr'):
    q = P[P.board == b]
    for l, h in (('all', q), ('lift 1.00', q[q.k < 1.005]), ('1.005-1.1', q[(q.k >= 1.005) & (q.k < 1.1)]), ('1.1-1.3', q[(q.k >= 1.1) & (q.k < 1.3)]), ('1.3+', q[q.k >= 1.3])):
        if len(h): print(f'  {b:4s} {l:10s} n {len(h):4d} actual/off {h.y.sum()/h.off.sum():.3f} actual/on {h.y.sum()/h.on.sum():.3f}  MAE {(h.y-h.off).abs().mean():.2f} -> {(h.y-h.on).abs().mean():.2f}')
for b in ('rec', 'recn', 'rush', 'rr'):
    q = P[P.board == b]; x = pd.cut(q.roleX, [0, .8, .99, 1.01, 1.25, 1.5, 9])
    print(f'  role {b}: ' + '  '.join(f'{k}: {h.y.sum()/h.on.sum():.2f} ({len(h)})' for k, h in q.groupby(x, observed=True)))
W = pd.read_parquet(f'{CV}/nfl_cl.parquet'); W = W[(W.alt == 0) & W.mkt.isin(['player_rush_yds', 'player_rush_reception_yds', 'player_reception_yds'])]
C = W.groupby(['mkt', 'name', 'start', 'line']).agg(f=('fair', 'median'), n=('book', 'nunique')).reset_index(); C = C[C.n >= 3].sort_values('n').drop_duplicates(['mkt', 'name', 'start'], keep='last')
wk = lambda s: int((pd.Timestamp(s) - pd.Timestamp('2026-09-08T12:00Z')).days // 7 + 1); C['week'] = C.start.map(wk); C['nk'] = C.name.map(norm)
C['board'] = C.mkt.map({'player_rush_yds': 'rush', 'player_rush_reception_yds': 'rr', 'player_reception_yds': 'rec'}); P['nk'] = P.name.map(norm)
pos = R.drop_duplicates('pid').set_index('pid')
M = C.merge(P, on=['board', 'nk', 'week']); qb = set(A[A.position == 'QB'].reset_index().pid); M = M[~M.pid.isin(qb)]
js = "import fs from 'node:fs';import {pOver} from '" + H + "/../scripts/yards.js';const r=JSON.parse(fs.readFileSync(0));console.log(JSON.stringify(r.map(([b,l,m])=>pOver(b,l,m))))"
price = lambda c: np.clip(json.loads(subprocess.run(['node', '--input-type=module', '-e', js], input=json.dumps([[a, b, c_] for a, b, c_ in zip(M.board, M.line, M[c])]), capture_output=True, text=True).stdout), .02, .98)
for c in ('off', 'on', 'up75'): M['p_' + c] = price(c)
M['o'] = (M.y > M.line) * 1.0; ll = lambda p: -(M.o * np.log(p) + (1 - M.o) * np.log(1 - p)); L = {c: ll(M['p_' + c]) for c in ('off', 'on', 'up75')}; L['close'] = ll(M.f.clip(.02, .98))
for b in ('rush', 'rr', 'rec'):
    for lab, m in (('all lines', M.board == b), ('lifted 1.05+', (M.board == b) & (M.k >= 1.05)), ('not lifted', (M.board == b) & (M.k < 1.05))):
        if m.sum() < 10: continue
        d = (L['on'] - L['off'])[m]; print(f"  {b:4s} {lab:13s} n {m.sum():4d} hit {M.o[m].mean():.3f} | off {M.p_off[m].mean():.3f} on {M.p_on[m].mean():.3f} close {M.f[m].mean():.3f} | LL off {L['off'][m].mean():.4f} on {L['on'][m].mean():.4f} role.75 {L['up75'][m].mean():.4f} close {L['close'][m].mean():.4f} | on-off t {d.mean()/(d.std()+1e-9)*m.sum()**.5:+.1f}")
print(M[(M.board == 'rush') & (M.k >= 1.05)].sort_values('k').tail(16)[['week', 'name_x', 'line', 'off', 'on', 'p_off', 'p_on', 'f', 'y']].round(2).to_string())
