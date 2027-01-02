"""The market's runs for each side (closing total + moneyline) against our simulation's: ln(market / ours), for fitting how a trip moves with it.   python3 research/mlb_total_join.py [sim name]
-> .cache/mlb_engine/tt.json { "game|side": [market's runs, ln(market / ours)] }, side 1 = home. Needs mlb_odds_fetch.py and a simulation run WITHOUT the total (env off)."""
import json, glob, sys, os, numpy as np, pandas as pd
from statistics import NormalDist
H = os.path.dirname(os.path.abspath(__file__)); C = H + '/.cache/'; ND = NormalDist(); AB = {'CHW': 'CWS', 'ARI': 'AZ', 'OAK': 'ATH', 'WAS': 'WSH'}; nm = sys.argv[1:] or ['full', 'look']
Y = (2025, 2026); B = pd.concat(pd.read_parquet(f, columns=['game_pk', 'date', 'team', 'opp', 'home']) for y in Y for f in glob.glob(C + f'mlb_bat/{y}*.parquet')); S = pd.concat([x[['game_pk', 'top', 'post_bat_score']] for x in (pd.read_parquet(f) for y in Y for f in glob.glob(C + f'mlb_state/{y}*_pa.parquet')) if len(x)]).groupby(['game_pk', 'top']).post_bat_score.max().unstack()
key = {}
for r in B[B.home == 1].drop_duplicates('game_pk').itertuples(): key.setdefault((str(r.date)[:10], r.opp, r.team, int(S.loc[r.game_pk, True]), int(S.loc[r.game_pk, False])), []).append(r.game_pk)
def implied(T, away, home, over=None, under=None):
    """Runs each side is expected to score: the total (moved by its own price), split by the win chance."""
    q = lambda m: -m / (100 - m) if m < 0 else 100 / (100 + m); p = q(home) / (q(home) + q(away))
    if over and under: T += ND.inv_cdf(min(.9, max(.1, (1 / over) / (1 / over + 1 / under)))) * 4.4
    d = ND.inv_cdf(p) * 4.3; return (T - d) / 2, (T + d) / 2
tt = {}
for f in glob.glob(C + 'mlb_odds/*.json'):
    for e in json.load(open(f)):
        o = [x for x in e['odds'] if x[1] and x[2] and x[3]]
        if e['st'] != 'STATUS_FINAL' or not o: continue
        for g in key.get((f[-15:-5], AB.get(e['away'], e['away']), AB.get(e['home'], e['home']), int(e['as']), int(e['hs'])), []): tt[g] = implied(o[0][1], o[0][2], o[0][3], o[0][4], o[0][5])
out = {}
for n in nm:
    for f in glob.glob(C + f'mlb_engine/{n}-*.json'):
        for x in json.load(open(f)):
            if x['g'] in tt:
                for s in (0, 1): m = tt[x['g']][s]; out[f"{x['g']}|{s}"] = [round(m, 3), round(float(np.log(m / np.dot(x['runs'][s], range(25)))), 4)]
json.dump(out, open(C + 'mlb_engine/tt.json', 'w')); v = np.array([x[1] for x in out.values()]); print(len(out), 'sides, ln(market / ours) mean %.3f sd %.3f' % (v.mean(), v.std()))
