"""What every 2026 starter did, for mlb_record_seed.mjs -> .cache/mlb_engine/truth.json. Hitters in mlb-record.js's BAT order, starters in its ARM order."""
import glob, json, os
import pandas as pd
C = os.path.join(os.path.dirname(os.path.abspath(__file__)), '.cache'); b = pd.concat(pd.read_parquet(f) for f in sorted(glob.glob(C + '/mlb_bat/2026-*.parquet'))); b = b[b.start]
s = pd.read_parquet(C + '/mlb_engine/steal.parquet'); S = {(g, p): q for g, p, q in zip(s.game_pk, s.pid, s.p)}; bat = {}; arm = {}
for r in b.itertuples(): q = S.get((r.game_pk, r.pid)); bat[f'{r.game_pk}|{r.pid}'] = dict(n=r.name, t=r.team, o=r.opp, sb=None if q is None else round(float(q), 4), y=[int(v) for v in (r.h, r.h - r.d2 - r.d3 - r.hr, r.d2, r.d3, r.hr, r.tb, r.r, r.rbi, r.h + r.r + r.rbi, r.k, r.bb, r.sb)])
for f in sorted(glob.glob(C + '/mlb_box/2026-*.json')):
    for r in json.load(open(f)):
        if r.get('gs'): arm[f"{r['gpk']}|{r['pid']}"] = dict(n=r['name'], t=r['team'], o=r['opp'], y=[r['outs'], r['k'], r['h'], r['bb'], r['er']])
json.dump(dict(bat=bat, arm=arm), open(C + '/mlb_engine/truth.json', 'w')); print(len(bat), 'hitter-games', len(arm), 'starts')
