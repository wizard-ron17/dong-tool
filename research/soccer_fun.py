"""Is anyone "due", and do birthday boys score? The numbers behind /soccer/due and /soccer/birthdays.

    python3 research/soccer_fun.py            -> research/soccer_fun.json

Every league and both cups, 2022 on, starters only, each at the walk-forward price the models gave him with the line-ups out (the files the
research scripts cache: goal_preds, props-wf, cards-wf; shots on target aren't here, their stored price has the chance he sits in it). A drought is the games he has PLAYED in that league since his last one,
across seasons, the way the page counts them; a man with none on record has no start to his, and is left out. "Due" would be a
positive slope on drought x price, with the model's price as the offset.
Birthdays: dates of birth are ESPN's for today's squads (research/.cache/soccer/dob.json: { espn id: date }, from
`node research/soccer_dob.mjs`), so men who have left
these leagues aren't in it. Each game is set against the goals price, and again for the days either side."""
import json, os
import numpy as np, pandas as pd
from nba_due import droughts, offset_logit
H = os.path.dirname(os.path.abspath(__file__)); C = os.path.join(H, '.cache/soccer/'); LG = ['mls', 'epl', 'laliga', 'seriea', 'bundesliga', 'ligue1', 'ucl', 'uel']
W = pd.read_parquet(C + 'props-wf.parquet'); W['gid'] = W.gid.astype(str); W['pid'] = W.pid.astype(str); W = W[W.played == 1]
def lg(f, cols, name):
    out = []
    for k in LG:
        d = pd.read_csv(C + ('' if k == 'mls' else k + '/') + f, usecols=['gid', 'pid'] + cols, dtype={'gid': str, 'pid': str}); d['lg'] = k; out.append(d)
    return pd.concat(out).drop_duplicates(['lg', 'gid', 'pid']).rename(columns=name)
W = W.merge(lg('goal_preds.csv', ['pk'], {'pk': 'p_g'}), on=['lg', 'gid', 'pid'], how='left')
K = pd.read_parquet(C + 'cards-wf.parquet')[['lg', 'gid', 'pid', 'card', 'card_known']].rename(columns={'card_known': 'p_cd'}); K['gid'] = K.gid.astype(str); K['pid'] = K.pid.astype(str)
W = W.merge(K, on=['lg', 'gid', 'pid'], how='left'); W['p_as'] = W.ast_known; W['date'] = W.date.astype(str); W['key'] = W.lg + W.pid
OUT = {'due': {}, 'bday': {}}
for m, y, p in (('g', 'goals', 'p_g'), ('as', 'asts', 'p_as'), ('cd', 'card', 'p_cd')):
    R = W[W[y].notna()].copy(); R['hit'] = (R[y] > 0).astype(int); R = droughts(R, 'key', 'hit'); R = R[(R.started == 1) & R[p].notna() & R.drought.notna() & (R[p] > .01) & (R[p] < .99)]
    R['x'] = R.drought * R[p]; L = np.log(R[p] / (1 - R[p])); b, se, gain = offset_logit(R.hit.values.astype(float), L.values, np.log1p(R.x.values))
    print(f"\n{m}: {len(R):,} starts, said {R[p].mean():.3f} happened {R.hit.mean():.3f}; slope {b:+.3f} +- {se:.3f} (t {b/se:+.1f})"); lv = R.hit.mean() / R[p].mean()
    for a, z in ((-.1, .5), (.5, 1), (1, 2), (2, 3), (3, 5), (5, 99)):
        q = R[(R.x > a) & (R.x <= z)]
        if len(q): print(f"   {max(a,0)}-{z} owed  n {len(q):7,}  said {q[p].mean():.3f}  happened {q.hit.mean():.3f}  ratio {q.hit.mean()/q[p].mean():.3f}")
    q = R[R.x > 3]; e = np.sqrt((q[p] * (1 - q[p])).sum()) / len(q)
    OUT['due'][m] = dict(n=len(R), t=round(b / se, 1), long=dict(n=len(q), games=int(q.drought.median()), p=round(q[p].mean(), 4), hit=round(q.hit.mean(), 4), z=round((q.hit.mean() - q[p].mean()) / e, 1)))
D = json.load(open(C + 'dob.json')); R = W[W.pid.isin(D) & W.p_g.notna() & (W.started == 1)].copy(); R['g'] = (R.goals > 0).astype(int)
dt = pd.to_datetime(R.date); md = pd.to_datetime(R.pid.map(D), errors='coerce'); off = []
for a, b in zip(dt, md):
    if pd.isna(b): off.append(999); continue
    c = [(a - pd.Timestamp(year=y, month=b.month, day=min(b.day, 28) if b.month == 2 else b.day)).days for y in (a.year - 1, a.year, a.year + 1)]; off.append(min(c, key=abs))
R['off'] = off
def sm(q): return dict(games=len(q), hit=round(float(q.g.mean()), 4), p=round(float(q.p_g.mean()), 4), goals=int(q.g.sum()), z=round(float((q.g - q.p_g).sum() / np.sqrt((q.p_g * (1 - q.p_g)).sum())), 1))
OUT['bday'] = dict(on=sm(R[R.off == 0]), near=sm(R[(R.off != 0) & (R.off.abs() <= 3)]), all=sm(R), since=R.date.min()[:4])
# his own record: games he played on his birthday and how many he scored in (every game, off the bench too)
A = W[W.pid.isin(D)].drop_duplicates(['gid', 'pid']); hit = A[[str(D[p])[5:] == d[5:] for p, d in zip(A.pid, A.date)]]
OUT['bday']['rec'] = {p: [len(q), int((q.goals > 0).sum())] for p, q in hit.groupby('pid')}
print('\nbirthdays', {k: v for k, v in OUT['bday'].items() if k != 'rec'}, len(OUT['bday']['rec']), 'men with one'); json.dump(OUT, open(os.path.join(H, 'soccer_fun.json'), 'w'), separators=(',', ':'))
