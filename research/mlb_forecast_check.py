"""How good were the build's own weather forecasts? The last build before each game's first pitch (from git), Aug 8 - Sep 27 2026, against the weather the league recorded.   python3 research/mlb_forecast_check.py"""
import json, os, re, subprocess, collections, numpy as np, pandas as pd
from concurrent.futures import ThreadPoolExecutor
H = os.path.dirname(os.path.abspath(__file__)); R = os.path.dirname(H); run = lambda *a: subprocess.run(a, cwd=R, capture_output=True).stdout
C = [l.split() for l in run('git', 'log', '--since=2026-08-08', '--until=2026-09-28', '--format=%h %ct', '--', 'mlb/data.json').decode().split('\n') if l][::3]
damp = float(re.search(r'WX_WIND_DAMPEN\s*=\s*([\d.]+)', open(R + '/scripts/build-data.js').read()).group(1)); G = json.load(open(H + '/.cache/mlb_engine/in.json'))['gm']; WD = {'Out To CF': 1, 'Out To LF': .8, 'Out To RF': .8, 'In From CF': -1, 'In From LF': -.8, 'In From RF': -.8}
def one(c):
    d = json.loads(run('git', 'show', c[0] + ':mlb/data.json')); out = []
    for g in d.get('todaySchedule') or []:
        w, v = g.get('weather') or {}, (d.get('weatherByVenue') or {}).get(g['venue'])
        if not g['started'] and v and g.get('gameType', 'R') == 'R': out.append((g['gamePk'], int(c[1]), g['gameDate'], bool(w.get('roofed')), w.get('temp'), (v['windForR'] + v['windForL']) / (2 * damp * np.cos(np.pi / 6)), w.get('windMph')))
    return out
with ThreadPoolExecutor(6) as ex: D = pd.DataFrame([x for r in ex.map(one, C) for x in r], columns=['g', 't', 'start', 'roof', 'temp', 'out', 'mph'])
D = D.sort_values('t').drop_duplicates('g', keep='last'); D['x'] = D.g.map(lambda g: G.get(str(g))); D = D[D.x.notna()]; D['shut'] = D.x.map(lambda x: bool(re.search('Roof Closed|Dome', x[5] or ''))); D['rt'] = D.x.map(lambda x: x[2]); D['rmph'] = D.x.map(lambda x: x[3]); D['rw'] = D.x.map(lambda x: (x[3] or 0) * WD.get(x[4], 0))
print(len(D), 'games; called roofed', D.roof.sum(), 'of which really shut', (D.roof & D.shut).sum(), '| called open but shut', (~D.roof & D.shut).sum()); o = D[~D.roof & ~D.shut & D.temp.notna() & D.rt.notna()].astype({'temp': float, 'rt': float, 'rmph': float})
fit = lambda a, b: 'corr %.2f, real = %.2f + %.2f x forecast' % (np.corrcoef(a, b)[0, 1], *np.polyfit(a, b, 1)[::-1]); print(len(o), 'open-air | temp', fit(o.temp, o.rt), 'miss %.1f' % (o.temp - o.rt).abs().mean(), '| wind toward center', fit(o.out, o.rw), '| mph', fit(o.mph.astype(float), o.rmph), 'mean %.1f vs %.1f' % (o.mph.mean(), o.rmph.mean()))
