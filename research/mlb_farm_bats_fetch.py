"""Every AAA game of every hitter with under 600 big-league trips in 2021-23 who batted in the majors since, from the league's public stats.   python3 research/mlb_farm_bats_fetch.py
-> .cache/mlb_minors/bat-{year}.json { pid: [[date, trips, strikeouts, walks, hit by pitch, homers, hits, doubles, triples]] }"""
import json, glob, os, subprocess, time
from concurrent.futures import ThreadPoolExecutor
import pandas as pd
H = os.path.dirname(os.path.abspath(__file__)); O = H + '/.cache/mlb_minors/'; B = pd.concat(pd.read_parquet(f, columns=['pid', 'season', 'pa']) for f in glob.glob(H + '/.cache/mlb_bat/*.parquet')); I = json.load(open(H + '/.cache/mlb_engine/seed.json'))
def old(p):      # big-league trips in the seasons before our data
    return sum((y['bat'].get(str(p)) or [0])[0] for y in I.values())
P = sorted(int(p) for p in B[B.pa > 0].pid.unique() if old(p) < 600); S = ('pa', 'strikeOuts', 'baseOnBalls', 'hitByPitch', 'homeRuns', 'hits', 'doubles', 'triples'); print(B.pid.nunique(), 'hitters,', len(P), 'to read', flush=True)
def get(a):
    for i in range(3):
        try: j = json.loads(subprocess.run(['curl', '-s', '-m', '20', f'https://statsapi.mlb.com/api/v1/people/{a[0]}/stats?stats=gameLog&group=hitting&season={a[1]}&sportId=11'], capture_output=True).stdout); return a[0], [[z['date'], z['stat'].get('plateAppearances', 0)] + [z['stat'].get(k, 0) for k in S[1:]] for q in j['stats'] for z in q['splits']]
        except Exception: time.sleep(2 + 3 * i)
    return a[0], None
for y in (2026, 2025, 2024):
    f = O + f'bat-{y}.json'
    if os.path.exists(f): continue
    with ThreadPoolExecutor(6) as ex: R = list(ex.map(get, [(p, y) for p in P]))
    bad = sum(v is None for _, v in R)
    if not bad: json.dump({p: v for p, v in R if v}, open(f, 'w'))
    print(y, 'men', sum(bool(v) for _, v in R), 'games', sum(len(v or []) for _, v in R), 'failed', bad, flush=True)
