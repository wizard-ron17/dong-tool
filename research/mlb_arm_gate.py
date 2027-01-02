"""The simulated starting pitchers against their real lines. Results only, no prices.   python3 research/mlb_arm_gate.py [sim name]"""
import json, glob, os, sys, numpy as np, pandas as pd
from mlb_audit_slope import slope
H = os.path.dirname(os.path.abspath(__file__)); C = H + '/.cache/mlb_engine/'; ST = {(r[1], r[2]): dict(bf=r[4], outs=r[5], k=r[6], bb=r[7], h=r[8], er=r[9], L=r[11]) for r in json.load(open(C + 'starts.json'))}; K = ['bf', 'outs', 'k', 'h', 'bb', 'er']; LN = [('outs', 15), ('outs', 16), ('outs', 17), ('outs', 18), ('k', 4), ('k', 5), ('k', 6), ('k', 8), ('h', 5), ('h', 6), ('bb', 2), ('er', 2), ('er', 3), ('er', 4)]; rows = []
for f in glob.glob(C + (sys.argv[1] if len(sys.argv) > 1 else 'arm') + '-*.json'):
    for g in json.load(open(f)):
        for s in (0, 1):
            a = ST.get((g['g'], g['sp'][s])); x = g['arm'][s]
            if a: rows.append([g['d'], s, a['L']] + [a[k] for k in K] + [float(np.dot(x[k], range(len(x[k])))) for k in K] + [float(np.dot(x[k], np.arange(len(x[k])) ** 2)) for k in K] + [1 - sum(x[k][:n]) for k, n in LN])
D = pd.DataFrame(rows, columns=['d', 's', 'L'] + K + ['m_' + k for k in K] + ['q_' + k for k in K] + [f'{k}{n}' for k, n in LN])
for lab, a, z in (('2025', '2025', '2026'), ('2026 to Aug 6', '2026', '2026-08-07')):
    d = D[(D.d >= a) & (D.d < z)]
    if not len(d): continue
    print(f'\n{lab}: {len(d)} starts'); 
    for k in K: m, y = d['m_' + k], d[k]; print(f"  {k:4} ours {m.mean():.2f} real {y.mean():.2f} ({100*(m.mean()/y.mean()-1):+.1f}%) | spread a start: ours {np.sqrt((d['q_'+k]-m**2).mean()):.2f} real {np.sqrt(((y-m)**2).mean()):.2f} | corr {np.corrcoef(m,y)[0,1]:.3f} slope {np.polyfit(m,y,1)[0]:.2f}")
    for s in (0, 1): e = d[d.s == s]; print('  ' + ('home arm', 'away arm')[s], ' '.join(f"{k} {100*(e['m_'+k].mean()/e[k].mean()-1):+.1f}%" for k in K))
    print('  ' + ' | '.join(f"{k}{n}+ {100*d[f'{k}{n}'].mean():.1f}/{100*(d[k]>=n).mean():.1f} slope {slope(d[f'{k}{n}'].values,(d[k]>=n).values)[0]:.2f}" for k, n in LN))
