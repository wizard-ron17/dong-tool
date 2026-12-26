"""Audit a league's crawl before modelling on it: ESPN's player rows against football-data.co.uk's team shots, plus the
shape every game must have (11 starters, sane minutes, goals that add up).   python3 research/soccer_audit.py epl"""
import glob, json, os, sys, collections
import numpy as np
lg = sys.argv[1] if len(sys.argv) > 1 else 'epl'; R = os.path.dirname(os.path.abspath(__file__))
base = os.path.join(R, '.cache/soccer', '' if lg == 'mls' else lg)
print(f"{'season':8s}{'games':>6s}{'clubs':>6s}{'line':>6s} | {'11 v 11':>8s}{'min/side':>9s}{'subs':>5s}{'bench':>6s} | {'goals ok':>8s}{'pens/g':>7s}{'pens miss':>10s} | {'sh/side':>8s}{'fd':>6s}{'exact':>7s}{'sot':>6s}{'fd':>6s}{'exact':>7s}")
for f in sorted(glob.glob(base + '/games-*.json')):
    G = list(json.load(open(f))['games'].values()); a = collections.defaultdict(list); clubs = set()
    for g in G:
        for i, s in enumerate(['home', 'away']):
            ab = g[s]['ab']; clubs.add(ab); P = [p for p in g['players'] if p['team'] == ab]
            a['xi'].append(sum(p['starter'] for p in P) == 11); a['min'].append(sum(p['min'] for p in P)); a['subs'].append(sum(not p['starter'] for p in P)); a['bench'].append(len(g['bench'].get(ab, [])))
            a['goals'].append(sum(p['g'] for p in P) + sum(1 for x in g['goals'] if x['team'] == ab and x['kind'] == 'Own goal') == g[s]['score'])
            sh, so = sum(p['sh'] for p in P), sum(p['sot'] for p in P); a['sh'].append(sh); a['so'].append(so)
            fd = g.get('fd')
            if fd: fd = [x or 0 for x in fd]; a['fsh'].append(fd[i]); a['fso'].append(fd[2 + i]); a['dsh'].append(sh == fd[i]); a['dso'].append(so == fd[2 + i])
        a['pka'].append(sum(p.get('pka', 0) for p in g['players'])); a['pk'].append(sum(p['pk'] for p in g['players']))
    m = lambda k: np.mean(a[k]) if a[k] else float('nan')
    print(f"{os.path.basename(f)[6:10]:8s}{len(G):6d}{len(clubs):6d}{sum(bool(g.get('line')) for g in G):6d} | {m('xi'):8.1%}{m('min'):9.1f}{m('subs'):5.1f}{m('bench'):6.1f} | {m('goals'):8.1%}{m('pka'):7.3f}{m('pka') - m('pk'):10.3f} | {m('sh'):8.2f}{m('fsh'):6.2f}{m('dsh'):7.1%}{m('so'):6.2f}{m('fso'):6.2f}{m('dso'):7.1%}")
