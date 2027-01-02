"""The engine's replay input: every plate appearance and every starting batter, 2024-26, as one JSON of columns.   python3 research/mlb_engine_export.py"""
import glob, json, os, pandas as pd, numpy as np
H = os.path.dirname(os.path.abspath(__file__)); C = H + '/.cache/'
# 0 out, 1 strikeout, 2 walk, 3 hit by pitch, 4 homer, 5 single, 6 double, 7 triple. Anything unlisted stops the run.
EV = {**dict.fromkeys(['field_out', 'force_out', 'grounded_into_double_play', 'sac_fly', 'field_error', 'sac_bunt', 'fielders_choice', 'double_play', 'fielders_choice_out', 'sac_fly_double_play', 'sac_bunt_double_play', 'triple_play'], 0),
      'strikeout': 1, 'strikeout_double_play': 1, 'walk': 2, 'intent_walk': 2, 'hit_by_pitch': 3, 'catcher_interf': 3, 'home_run': 4, 'single': 5, 'double': 6, 'triple': 7}
d = pd.concat([x for x in (pd.read_parquet(f) for f in sorted(glob.glob(C + 'savant_pa/*.parquet')) if '_pit' not in f) if len(x)]); d = d[d.events.notna() & (d.events != 'truncated_pa')]
bad = set(d.events) - set(EV); assert not bad, bad
d['date'] = pd.to_datetime(d.date).dt.strftime('%Y-%m-%d'); d['ev'] = d.events.map(EV); d = d.sort_values(['date', 'game_pk', 'at_bat_number'])
B = pd.concat(pd.read_parquet(f) for f in sorted(glob.glob(C + 'mlb_bat/*.parquet'))).sort_values(['date', 'game_pk'])
for y in (2024, 2025, 2026): a, b = d[d.date.str[:4] == str(y)], B[B.season == y]; assert len(a) == b.pa.sum() and (a.ev == 1).sum() == b.k.sum() and (a.ev >= 4).sum() == b.h.sum() and (a.ev == 6).sum() == b.d2.sum(), y
m = pd.read_parquet(C + 'mlb_game_meta.parquet').drop_duplicates('game_pk'); g = B.drop_duplicates('game_pk')[['game_pk', 'date', 'venue']].merge(m[['game_pk', 'day', 'cond', 'temp', 'wind_mph', 'wind_dir']], on='game_pk', how='left')
s = B[B.start]; L = lambda x: [None if v != v else v for v in x.tolist()]
out = {'pa': {'d': L(d.date), 'g': L(d.game_pk), 'b': L(d.batter), 'p': L(d.pitcher), 's': L((d.stand == 'L').astype(int)), 't': L((d.p_throws == 'L').astype(int)), 'sp': L(d.sp.astype(int)), 'e': L(d.ev), 'top': L(d.top.astype(int)), 'pt': L(pd.Series(np.where(d.top, d.home_team, d.away_team))), 'q': L(d.barrel.astype(int)), 'i': L(d.inning)},
       'st': {k: L(s[c].astype(int) if s[c].dtype == bool else s[c]) for k, c in {'g': 'game_pk', 'd': 'date', 'b': 'pid', 'n': 'name', 'tm': 'team', 'op': 'opp', 'h': 'home', 'sl': 'slot', 'sp': 'opp_sp', 'pa': 'pa', 'hit': 'h', 's1': None, 'd2': 'd2', 'd3': 'd3', 'hr': 'hr', 'tb': 'tb', 'k': 'k', 'bb': 'bb', 'r': 'r', 'rbi': 'rbi', 'sb': 'sb'}.items() if c},
       'gm': {str(r.game_pk): [r.date, r.venue, None if r.temp != r.temp else float(r.temp), None if r.wind_mph != r.wind_mph else float(r.wind_mph), r.wind_dir if isinstance(r.wind_dir, str) else None, r.cond if isinstance(r.cond, str) else None, r.day if isinstance(r.day, (str, bool)) else None] for r in g.itertuples()}}
os.makedirs(C + 'mlb_engine', exist_ok=True); json.dump(out, open(C + 'mlb_engine/in.json', 'w'), separators=(',', ':'))
print(len(d), 'PA', len(s), 'starters', s.groupby('game_pk').size().value_counts().to_dict(), g.venue.nunique(), 'parks', 'no weather', g.temp.isna().sum(), g.wind_dir.value_counts().to_dict(), g.cond.value_counts().head(8).to_dict(), 'team codes', sorted(set(d.home_team) ^ set(B.team)))
