"""Plate appearances with the game state, and pitch counts by pitcher and batter, from Baseball Savant (regular season 2024-26).

    python3 research/mlb_state_fetch.py            # resumes; three at a time, about half an hour
    python3 research/mlb_state_fetch.py --check

.cache/mlb_state/{date}_pa.parquet   one row per plate appearance: who, hands, event, runners (ids), outs, score before and after, contact, catcher, pitches seen, times through
.cache/mlb_state/{date}_px.parquet   per game x pitcher x batter: pitches, swings, misses, called strikes, in zone, chases, fastball speed
"""
import glob, os, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np, pandas as pd
import mlb_pa_fetch as S, warnings
warnings.filterwarnings("ignore")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '.cache', 'mlb_state')
MISS, CALLED = {'swinging_strike', 'swinging_strike_blocked', 'foul_tip', 'missed_bunt'}, {'called_strike'}
SWING = MISS | {'foul', 'hit_into_play', 'foul_bunt', 'bunt_foul_tip'}
def one(d):
    f = f'{OUT}/{d}_pa.parquet'
    if os.path.exists(f): return d, 'had'
    x = S.csv(d)
    if x is None: return d, 'FAILED'
    if len(x): x = x[x.game_type == 'R']
    if not len(x): pd.DataFrame().to_parquet(f); return d, 'none'
    x = x.sort_values(['game_pk', 'at_bat_number', 'pitch_number']); first = x.drop_duplicates(['game_pk', 'inning_topbot']); sp = set(zip(first.game_pk, first.pitcher))
    g = x.groupby(['game_pk', 'at_bat_number']); p = g.tail(1).copy(); a = g.head(1).set_index(['game_pk', 'at_bat_number']); k = pd.MultiIndex.from_frame(p[['game_pk', 'at_bat_number']])
    for c in ('on_1b', 'on_2b', 'on_3b', 'outs_when_up', 'bat_score'): p['s_' + c] = a[c].reindex(k).values            # the state when he stepped in
    p['top'], p['sp'] = p.inning_topbot == 'Top', [t in sp for t in zip(p.game_pk, p.pitcher)]
    keep = ['game_pk', 'at_bat_number', 'game_date', 'batter', 'pitcher', 'stand', 'p_throws', 'sp', 'events', 'inning', 'top', 'home_team', 'away_team', 's_on_1b', 's_on_2b', 's_on_3b', 's_outs_when_up', 's_bat_score', 'on_1b', 'on_2b', 'on_3b', 'outs_when_up', 'bat_score', 'post_bat_score', 'fld_score', 'fielder_2', 'pitch_number', 'n_thruorder_pitcher', 'bb_type', 'launch_speed', 'launch_angle', 'launch_speed_angle', 'estimated_ba_using_speedangle', 'estimated_slg_using_speedangle', 'hc_x', 'hc_y', 'hit_distance_sc', 'bat_speed', 'pitcher_days_since_prev_game']
    p = p[[c for c in keep if c in p]].rename(columns={'game_date': 'date', 'estimated_ba_using_speedangle': 'xba', 'estimated_slg_using_speedangle': 'xslg'}); p['date'] = d
    x['sw'], x['miss'], x['called'] = x.description.isin(SWING), x.description.isin(MISS), x.description.isin(CALLED); z = x.zone.between(1, 9); x['inz'], x['chase'], x['out'] = z, x.sw & ~z & x.zone.notna(), x.zone.notna() & ~z; x['fb'] = x.release_speed.where(x.pitch_type.isin(S.FB)); x['s2'] = x.strikes == 2; x['s2miss'] = x.s2 & (x.miss | x.called)
    q = x.groupby(['game_pk', 'pitcher', 'batter', 'stand', 'p_throws']).agg(n=('sw', 'size'), sw=('sw', 'sum'), miss=('miss', 'sum'), called=('called', 'sum'), inz=('inz', 'sum'), out=('out', 'sum'), chase=('chase', 'sum'), s2=('s2', 'sum'), s2miss=('s2miss', 'sum'), fbn=('fb', 'count'), fbsum=('fb', 'sum')).reset_index(); q['sp'] = [t in sp for t in zip(q.game_pk, q.pitcher)]; q['date'] = d
    q.to_parquet(f'{OUT}/{d}_px.parquet'); p.to_parquet(f); return d, f'{len(p)}'
def check():
    X = [x for x in (pd.read_parquet(f) for f in sorted(glob.glob(OUT + '/*_pa.parquet'))) if len(x)]; d = pd.concat(X); d['season'] = d.date.str[:4]; d = d[d.events.notna()]
    B = pd.concat(pd.read_parquet(f) for f in glob.glob(OUT + '/../mlb_bat/*.parquet'))
    for y, g in d.groupby('season'):
        b = B[B.season == int(y)]; runs = g.groupby(['game_pk', 'top']).post_bat_score.max().sum(); print(y, g.game_pk.nunique(), 'games | PA', (g.events != 'truncated_pa').sum(), b.pa.sum(), '| runs', int(runs), b.r.sum(), '| no outs state', g.s_outs_when_up.isna().sum())
if __name__ == '__main__':
    if '--check' in sys.argv: check(); sys.exit()
    os.makedirs(OUT, exist_ok=True); D = sorted({d for f in glob.glob(OUT + '/../mlb_bat/*.parquet') for d in pd.read_parquet(f, columns=['date']).date.unique()}); print(len(D), 'days', flush=True); bad = []
    with ThreadPoolExecutor(3) as ex:
        for i, (d, s) in enumerate(ex.map(one, D), 1):
            if s == 'FAILED': bad.append(d)
            if i % 50 == 0 or s == 'FAILED': print(i, d, s, flush=True)
    print('done, failed:', bad); check()
