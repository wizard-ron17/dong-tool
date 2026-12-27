"""Which league the soccer research runs on: SOC=epl python3 research/soccer_goals.py (default MLS).
CACHE: the league's crawl and rows. OUT(name): where its fitted model lives, e.g. soccer/epl-goals-model.json."""
import os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LG = os.environ.get('SOC', 'mls')
CACHE = os.path.join(ROOT, 'research/.cache/soccer', '' if LG == 'mls' else LG)
# The cups, fitted first on the Champions League (12/26): each season is ~150 games, so its counts (goals, shots, on target given the role) are fitted on
# the five leagues' rows too; the role model, dispersion and stretch are its own. Walk-forward 2023-26 that beat the cup alone
# in every season. lu, the goals a side's lines usually expect, marks down numbers made for a heavy favourite at home (goals
# z 3.0). His starts in the club's last five cup games go in the role model (start given he plays: log loss .4423 -> .4361).
CUP = LG in ('ucl', 'uel')
def pool(cols):
    """The five leagues' rows, with uimp (a side's average line over its last 20 games) worked out as the cup's rows have it."""
    import pandas as pd
    out = []
    for lg in ['epl', 'laliga', 'seriea', 'bundesliga', 'ligue1']:
        q = pd.read_csv(os.path.join(ROOT, 'research/.cache/soccer', lg, 'goal_rows.csv')); q = q[q.imp.notna() & q.tsh.notna() & q.osha.notna() & (q.played == 1)]
        t = q.drop_duplicates(['gid', 'team']).sort_values('date')[['gid', 'team', 'imp']].copy()
        t['uimp'] = t.groupby('team').imp.transform(lambda x: x.shift().rolling(20, min_periods=5).mean())
        out.append(q.merge(t[['gid', 'team', 'uimp']], on=['gid', 'team']))
    return pd.concat(out).reset_index(drop=True)
OUT = lambda name: os.path.join(ROOT, 'soccer', name if LG == 'mls' else f'{LG}-{name}')
