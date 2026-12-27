"""Audit a cup's crawl: whole lineups, player shots by competition and season, and whether ESPN's old lines
were taken before kickoff (its old league lines were not).   python3 research/soccer_cup_audit.py ucl"""
import glob, json, os, sys, collections
import numpy as np
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), '.cache/soccer', sys.argv[1] if len(sys.argv) > 1 else 'ucl')
G = [g for f in sorted(glob.glob(D + '/games-*.json')) for g in json.load(open(f))['games'].values()]
t = collections.defaultdict(list)
for g in G:
    P = g['players']; t[(g['slug'], g['season'])].append((sum(p['starter'] for p in P) == 22, sum(p['sh'] for p in P) > 0, sum(p['sh'] for p in P), sum(p['sot'] for p in P),
        sum(p['g'] for p in P) + sum(x['kind'] == 'Own goal' for x in g['goals']) == g['home']['score'] + g['away']['score']))
for k in sorted(t, key=lambda k: (k[0], k[1])):
    a = np.array(t[k], float); s = a[a[:, 1] == 1]
    if len(a) >= 15 or k[0].startswith('uefa'): print(f"{k[0]:24s}{k[1]} {len(a):5d} games  XI {a[:,0].mean():5.0%}  shots {a[:,1].mean():5.0%}  sh/g {s[:,2].mean() if len(s) else 0:5.1f}  sot/g {s[:,3].mean() if len(s) else 0:4.1f}  goals add up {a[:,4].mean():4.0%}")
print('\nESPN lines on cup games')
imp = lambda o: 100 / (o + 100) if o > 0 else -o / (-o + 100)
q = collections.defaultdict(list); tot = collections.defaultdict(list)
for g in G:
    if g['slug'] not in ('uefa.champions', 'uefa.europa', 'eng.1', 'esp.1', 'ger.1'): continue
    L = g.get('line'); k = (g['slug'] if 'uefa' in g['slug'] else 'league', g['season'], L['book'] if L else None)
    if not L or not all((L['mlHome'], L['mlDraw'], L['mlAway'])): q[k].append(None); continue
    p = np.array([imp(L['mlHome']), imp(L['mlDraw']), imp(L['mlAway'])]); s = p.sum(); p /= s
    h, a = g['home']['score'], g['away']['score']; r = 0 if h > a else 1 if h == a else 2
    q[k].append((-np.log(p[r]), -np.sum(p * np.log(p)), s, L['total'], h + a, imp(L['over']) if L['over'] else np.nan))
for k in sorted(q, key=str):
    v = [x for x in q[k] if x]
    if v: a = np.array(v, float); print(k, len(q[k]), 'log loss %.3f vs its own entropy %.3f, margin %.3f, total %.2f (sd %.2f) corr w/ goals %.2f, over imp %.2f, actual %.2f' % (a[:,0].mean(), a[:,1].mean(), a[:,2].mean(), a[:,3].mean(), a[:,3].std(), np.corrcoef(a[:,3], a[:,4])[0,1], np.nanmean(a[:,5]), a[:,4].mean()))
    else: print(k, len(q[k]), 'none')
