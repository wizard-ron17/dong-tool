"""Every minor league outing (rehab starts too) of every man who started an MLB game, 2024-26, from the league's public stats.   python3 research/mlb_minors_fetch.py
-> .cache/mlb_minors/{year}-{level}.json { pid: [[date, pitches, started, batters, strikeouts, outs, walks, hits]] }. Levels 11 AAA, 12 AA, 13 High-A, 14 Single-A. Resumes by level."""
import json, os, subprocess, time
from concurrent.futures import ThreadPoolExecutor
H = os.path.dirname(os.path.abspath(__file__)); O = H + '/.cache/mlb_minors/'; os.makedirs(O, exist_ok=True); K = sorted({(r[2], r[0][:4]) for r in json.load(open(H + '/.cache/mlb_engine/starts.json'))})
def get(a):
    pid, y, lv = a
    for i in range(3):
        try: j = json.loads(subprocess.run(['curl', '-s', '-m', '20', f'https://statsapi.mlb.com/api/v1/people/{pid}/stats?stats=gameLog&group=pitching&season={y}&sportId={lv}'], capture_output=True).stdout); return pid, [[z['date'], z['stat'].get('numberOfPitches', 0), z['stat'].get('gamesStarted', 0), z['stat'].get('battersFaced', 0), z['stat'].get('strikeOuts', 0), z['stat'].get('outs', 0), z['stat'].get('baseOnBalls', 0), z['stat'].get('hits', 0)] for q in j['stats'] for z in q['splits']]
        except Exception: time.sleep(2 + 3 * i)
    return pid, None
bad = 0
for lv in (11, 12, 13, 14):
    for y in ('2026', '2025', '2024'):
        f = O + f'{y}-{lv}.json'
        if os.path.exists(f): continue
        with ThreadPoolExecutor(6) as ex: R = list(ex.map(get, [(p, y, lv) for p, s in K if s == y]))
        m = [p for p, v in R if v is None]; bad += len(m)
        if not m: json.dump({p: v for p, v in R if v}, open(f, 'w'))
        print(y, lv, len(R), 'men', sum(len(v or []) for _, v in R), 'outings', 'failed', len(m), flush=True)
print('done, failed', bad)
