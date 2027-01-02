"""Every batter's box score line, regular season 2024-26 (steals, runs and RBIs aren't in the plate-appearance data).

    python3 research/mlb_bat_fetch.py 2024 2025 2026      # resumes; about 5 games a second
    python3 research/mlb_bat_fetch.py --check             # totals against the league's own

One parquet per month under research/.cache/mlb_bat: game_pk, date, season, venue, home, team, opp, pid, name, slot (1-9), start (he started),
pos, pa, ab, h, d2, d3, hr, bb, ibb, hbp, k, r, rbi, sb, cs, sf, sh, tb, opp_sp.
"""
import gzip, json, os, ssl, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
import pandas as pd
try:
    import certifi; SSL = ssl.create_default_context(cafile=certifi.where())
except ImportError: SSL = ssl.create_default_context()
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '.cache', 'mlb_bat'); API = 'https://statsapi.mlb.com/api/v1'
ST = {'pa': 'plateAppearances', 'ab': 'atBats', 'h': 'hits', 'd2': 'doubles', 'd3': 'triples', 'hr': 'homeRuns', 'bb': 'baseOnBalls', 'ibb': 'intentionalWalks', 'hbp': 'hitByPitch', 'k': 'strikeOuts', 'r': 'runs', 'rbi': 'rbi', 'sb': 'stolenBases', 'cs': 'caughtStealing', 'sf': 'sacFlies', 'sh': 'sacBunts', 'tb': 'totalBases'}
F = 'teams,away,home,team,abbreviation,pitchers,players,person,id,fullName,battingOrder,position,stats,batting,' + ','.join(ST.values())
def get(u):
    for i in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'Mozilla/5.0', 'Accept-Encoding': 'gzip'}), timeout=30, context=SSL) as r:
                b = r.read(); return json.loads(gzip.decompress(b) if r.headers.get('Content-Encoding') == 'gzip' else b)
        except Exception as e:
            if i == 4: raise
            time.sleep(3 * (i + 1))
def game(g):
    t0 = time.time(); x = get(f"{API}/game/{g['pk']}/boxscore?fields={F}")['teams']; rows = []
    for me, op in (('away', 'home'), ('home', 'away')):
        sp = (x[op].get('pitchers') or [None])[0]
        for p in x[me]['players'].values():
            o, s = p.get('battingOrder'), (p.get('stats') or {}).get('batting') or {}
            if not o: continue
            rows.append({'game_pk': g['pk'], 'date': g['date'], 'season': int(g['date'][:4]), 'venue': g['venue'], 'home': me == 'home', 'team': x[me]['team']['abbreviation'], 'opp': x[op]['team']['abbreviation'],
                         'pid': p['person']['id'], 'name': p['person']['fullName'], 'slot': int(o) // 100, 'start': int(o) % 100 == 0, 'pos': (p.get('position') or {}).get('abbreviation'), **{k: s.get(v, 0) for k, v in ST.items()}, 'opp_sp': sp})
    time.sleep(max(0, .8 - (time.time() - t0))); return rows
def main(years):
    os.makedirs(OUT, exist_ok=True)
    for y in years:
        S = get(f'{API}/schedule?sportId=1&season={y}&gameType=R&startDate={y}-03-01&endDate={y}-11-15&fields=dates,date,games,gamePk,officialDate,status,abstractGameState,detailedState,venue,name')
        G = {}
        for d in S['dates']:
            for g in d['games']:
                if g['status']['abstractGameState'] == 'Final' and g['status']['detailedState'] not in ('Postponed', 'Cancelled'): G[g['gamePk']] = {'pk': g['gamePk'], 'date': g['officialDate'], 'venue': g['venue']['name']}
        M = {}
        for g in G.values(): M.setdefault(g['date'][:7], []).append(g)
        for m, L in sorted(M.items()):
            f = f'{OUT}/{m}.parquet'
            if os.path.exists(f) and pd.read_parquet(f, columns=['game_pk']).game_pk.nunique() == len(L): continue
            with ThreadPoolExecutor(4) as p: R = [r for x in p.map(game, L) for r in x]
            pd.DataFrame(R).to_parquet(f); print(m, len(L), 'games', len(R), 'rows', time.strftime('%H:%M:%S'), flush=True)
def check():
    d = pd.concat([pd.read_parquet(f'{OUT}/{f}') for f in sorted(os.listdir(OUT))])
    for y, g in d.groupby('season'):
        s = [x['stat'] for x in get(f'{API}/teams/stats?season={y}&group=hitting&stats=season&sportIds=1&gameType=R')['stats'][0]['splits']]
        print(y, g.game_pk.nunique(), 'games', {k: (int(g[k].sum()), sum(x[v] for x in s)) for k, v in ST.items() if k in ('pa', 'h', 'hr', 'r', 'rbi', 'sb', 'cs', 'k', 'bb', 'tb')})
if __name__ == '__main__': check() if '--check' in sys.argv else main(sys.argv[1:] or ['2024', '2025', '2026'])
