"""Closing game total and moneyline for every MLB game, from ESPN's public feed (DraftKings; ESPN BET / Caesars in older years).   python3 research/mlb_odds_fetch.py 2025 2026
-> .cache/mlb_odds/{date}.json, one list a day. Resumes. No User-Agent of our own (ESPN answers 403)."""
import json, os, subprocess, sys, glob, time
from concurrent.futures import ThreadPoolExecutor
import pandas as pd
H = os.path.dirname(os.path.abspath(__file__)); O = H + '/.cache/mlb_odds/'; os.makedirs(O, exist_ok=True)
def get(u):
    for i in range(3):
        r = subprocess.run(['curl', '-s', '-m', '20', u], capture_output=True).stdout
        try: return json.loads(r)
        except Exception: time.sleep(2 + 3 * i)
    return None
num = lambda x: None if x in (None, '', 0) else float(x)
def day(d):
    f = O + d + '.json'
    if os.path.exists(f): return 0
    s = get(f"https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/scoreboard?dates={d.replace('-', '')}")
    if s is None: return 1
    out = []
    for e in s['events']:
        c = e['competitions'][0]; t = {x['homeAway']: x for x in c['competitors']}; o = get(f"https://sports.core.api.espn.com/v2/sports/baseball/leagues/mlb/events/{e['id']}/competitions/{e['id']}/odds")
        if o is None: return 1
        L = [x for x in o.get('items', []) if 'Live' not in x['provider']['name']]
        out.append({'id': e['id'], 't': e['date'], 'away': t['away']['team']['abbreviation'], 'home': t['home']['team']['abbreviation'], 'as': t['away'].get('score'), 'hs': t['home'].get('score'), 'st': e['status']['type']['name'],
                    'odds': [[x['provider']['name'], num(x.get('overUnder')), *[num((x.get(k) or {}).get('moneyLine')) for k in ('awayTeamOdds', 'homeTeamOdds')], *[num(((x.get('close') or {}).get(k) or {}).get('decimal')) for k in ('over', 'under')], ((x.get('close') or {}).get('total') or {}).get('american')] for x in L]})
    json.dump(out, open(f, 'w')); return 0
B = pd.concat(pd.read_parquet(f, columns=['date']) for y in sys.argv[1:] for f in sorted(glob.glob(H + f'/.cache/mlb_bat/{y}*.parquet'))); D = sorted(B.date.astype(str).str[:10].unique(), reverse=True)
with ThreadPoolExecutor(6) as ex: bad = sum(ex.map(day, D))
print(len(D), 'days, failed', bad)
