"""Season totals 2021-23, batters and pitchers, as the engine's memory from before its first replayed day.   python3 research/mlb_seed_fetch.py
-> .cache/mlb_engine/seed.json { year: { bat|pit: { id: [n, s per branch, then balls in play and barrels] } } }"""
import io, json, os, subprocess, pandas as pd
from mlb_bat_fetch import get, API
out = {}
for y in (2021, 2022, 2023):
    o = out[y] = {}
    for g, n, t in (('hitting', 'bat', 'batter'), ('pitching', 'pit', 'pitcher')):
        S = get(f'{API}/stats?stats=season&group={g}&season={y}&sportId=1&gameType=R&limit=5000&playerPool=All')['stats'][0]['splits']; A = {}
        for s in S:
            x = s['stat']; i = str(s['player']['id']); pa = x.get('plateAppearances') or x.get('battersFaced') or 0
            if not pa: continue
            k, bb, hp, hr, h, d2, d3 = (x.get(c) or 0 for c in ('strikeOuts', 'baseOnBalls', 'hitByPitch' if g == 'hitting' else 'hitBatsmen', 'homeRuns', 'hits', 'doubles', 'triples')); hip = h - hr; con = pa - k - bb - hp
            v = [pa, k, pa - k, bb, pa - k - bb, hp, con, hr, con - hr, hip, hip, d2 + d3, d2 + d3, d3, 0, 0]; A[i] = [a + b for a, b in zip(A.get(i, [0] * 16), v)]
        r = subprocess.run(['curl', '-s', '-A', 'Mozilla/5.0', f'https://baseballsavant.mlb.com/leaderboard/statcast?type={t}&year={y}&position=&team=&min=1&csv=true'], capture_output=True).stdout; d = pd.read_csv(io.BytesIO(r)); m = 0
        for q in d.itertuples():
            a = A.get(str(q.player_id))
            if a: a[14], a[15] = int(q.attempts), int(q.barrels); m += 1
        o[n] = A; T = [sum(a[i] for a in A.values()) for i in range(16)]; print(y, n, len(A), 'PA', T[0], 'K', T[1], 'HR', T[7], 'hits', T[7] + T[9], 'barrels', T[15], 'of', T[14], 'players', m)
json.dump(out, open(os.path.dirname(os.path.abspath(__file__)) + '/.cache/mlb_engine/seed.json', 'w'), separators=(',', ':'))
