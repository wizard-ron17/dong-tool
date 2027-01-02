"""How runners really move: for every (bases, outs, what the trip became), where the batter and each runner ended up before the next batter's first pitch.
    python3 research/mlb_runs_table.py      -> mlb_runs.json (fitted on 2024-25) and the checks, 2026 kept apart
Read from Savant's runner ids, so errors, double plays, sac flies, steals and wild pitches are already in it. 0 = out, 1-3 = base, 4 = scored."""
import glob, json, os, collections, numpy as np, pandas as pd
H = os.path.dirname(os.path.abspath(__file__)); C = H + '/.cache/'
import importlib.util, re
EV = eval(re.search(r"EV = (\{\*\*.*?\n.*?\})\n", open(H + '/mlb_engine_export.py').read(), re.S).group(1))
d = pd.concat([x for x in (pd.read_parquet(f) for f in sorted(glob.glob(C + 'mlb_state/*_pa.parquet'))) if len(x)]).sort_values(['date', 'game_pk', 'at_bat_number']); d = d.reset_index(drop=True)
d['ev'] = d.events.map(EV); d['half'] = d.game_pk.astype(str) + '_' + d.inning.astype(str) + d.top.map({True: 'T', False: 'B'}); d['y'] = d.date.str[:4].astype(int)
n = d.shift(-1); same = n.half == d.half; B3 = ['s_on_1b', 's_on_2b', 's_on_3b']
S, N = d[B3].fillna(0).astype(int).values, n[B3].fillna(0).astype(int).values; bat = d.batter.values; so, no = d.s_outs_when_up.values.astype(int), n.s_outs_when_up.fillna(0).values.astype(int)
last = ~d.half.duplicated(keep='last'); end = d.post_bat_score.values; runs = np.where(same, n.s_bat_score.fillna(0).values, end) - d.s_bat_score.values; play = (d.post_bat_score - d.bat_score).values
lastgame = ~d.game_pk.duplicated(keep='last')
D = np.full((len(d), 4), 9); prob = collections.Counter()
for i in range(len(d)):
    who = [S[i, 0], S[i, 1], S[i, 2], bat[i]]; r = int(runs[i]); out = (no[i] if same[i] else 3) - so[i]; t = [9, 9, 9, 9]; left = []
    nx = list(N[i]) if same[i] else [0, 0, 0]; new = [b for b in range(3) if nx[b] and nx[b] not in who]
    for k in (2, 1, 0, 3):
        if not who[k] or (k == 3 and not (d.ev.values[i] == d.ev.values[i])): continue
        if who[k] in nx: t[k] = nx.index(who[k]) + 1
        else: left.append(k)
    for b in sorted(new, reverse=True):                     # a pinch runner (or a new batter's name mid-trip): he stands for the lead man not accounted for who could be there
        c = [k for k in left if k == 3 or k + 1 <= b + 1]
        if c: k = c[0]; t[k] = b + 1; left.remove(k)
    for k in left:                                          # the lead men scored, the rest are out
        if r > 0: t[k] = 4; r -= 1
        elif same[i] or out > 0: t[k] = 0; out -= 1
        else: t[k] = 0
    if same[i]:
        if r or out: prob['runs or outs left over'] += 1
    D[i] = t
ok = same | last; pa = d.ev.notna(); first = d.inning.values <= 9
T = collections.defaultdict(collections.Counter); o = {}
base = (S > 0) @ np.array([1, 2, 4])
# runs batted in: runs on the play itself, none on an error or a double play
ERR = d.events.isin(['field_error', 'grounded_into_double_play', 'double_play', 'strikeout_double_play', 'catcher_interf', 'triple_play']).values & ~d.events.isin(['catcher_interf']).values
rbi = np.where(ERR, 0, np.maximum(play, 0)).astype(int); d['rbi'] = np.where(pa, rbi, 0)
b = pd.concat(pd.read_parquet(f) for f in glob.glob(C + 'mlb_bat/*.parquet'))
if os.environ.get('WHY'):
    q = d[pa].groupby(['game_pk', 'batter']).agg(mine=('rbi', 'sum'), n=('rbi', lambda x: (x > 0).sum())).reset_index().merge(b[['game_pk', 'pid', 'rbi']].rename(columns={'pid': 'batter', 'rbi': 'box'}), on=['game_pk', 'batter']); q['gap'] = q.mine - q.box
    for lab, w in (('ours high', q[(q.gap > 0) & (q.n == 1)]), ('ours low', q[(q.gap < 0)])):
        z = d[pa].merge(w[['game_pk', 'batter', 'gap']], on=['game_pk', 'batter']); z = z[(z.rbi > 0) if lab == 'ours high' else ((z.post_bat_score > z.bat_score) & (z.rbi == 0))]; print(lab, int(w.gap.sum()), z.events.value_counts().head(8).to_dict())
g = d.groupby(['game_pk', 'batter']).rbi.sum().rename('mine').reset_index().merge(b[['game_pk', 'pid', 'rbi', 'season']].rename(columns={'pid': 'batter'}), on=['game_pk', 'batter'], how='right').fillna(0)
print('RBIs', {int(y): (int(x.mine.sum()), int(x.rbi.sum()), 'batter-games wrong', f'{100*(x.mine!=x.rbi).mean():.2f}%') for y, x in g.groupby('season')})
R = np.zeros(len(d)); scored = collections.Counter()
for i in range(len(d)):
    for k, w in enumerate((S[i, 0], S[i, 1], S[i, 2], bat[i])):
        if D[i, k] == 4: scored[(d.game_pk.values[i], w)] += 1
g2 = b[['game_pk', 'pid', 'r', 'season']].copy(); g2['mine'] = [scored.get((a, p), 0) for a, p in zip(g2.game_pk, g2.pid)]; print('runs scored by man', {int(y): (int(x.mine.sum()), int(x.r.sum()), 'wrong', f'{100*(x.mine!=x.r).mean():.2f}%') for y, x in g2.groupby('season')}); print('trips', int(pa.sum()), 'no result (inning ended on the bases)', int((~pa).sum()), 'breaks', dict(prob))
walk = (lastgame & ~d.top)          # the last play of a game the home side ended: cut short, not how runners normally move
E3 = ((~same) & ~walk)
for i in np.where(pa.values & ~walk.values & (d.y.values < 2026))[0]:
    k = (int(base[i]), int(so[i]), int(d.ev.values[i])); over = int(not same[i]); T[k][(*D[i], int(d.rbi.values[i]), over)] += 1
# trips that never finish: a runner caught to end the inning
ca = {f'{b}{o}': round(float(((~pa) & (base == b) & (so == o) & (d.y < 2026)).sum() / max(1, ((base == b) & (so == o) & (d.y < 2026)).sum())), 5) for b in range(8) for o in range(3)}
# how often a spot comes up an nth time, and how often the man who started there is still in it (2024-25)
z = d[pa & (d.y < 2026)]; k = z.groupby(['game_pk', 'top']).cumcount(); tr = pd.DataFrame({'game_pk': z.game_pk, 'home': ~z.top.astype(bool), 'slot': k % 9 + 1, 'n': k // 9}); ct = tr.groupby(['game_pk', 'home', 'slot']).size().rename('n').reset_index()
st = b[b.start & (b.season < 2026)][['game_pk', 'home', 'slot', 'pa']].copy(); st['home'] = st.home.astype(bool); ct = ct.merge(st, on=['game_pk', 'home', 'slot']); print('spots', len(ct), 'starter with more trips than his spot', int((ct.pa > ct.n).sum()))
TAIL = [[[round(float((x.n > i).mean()), 4) for i in range(7)] for _, x in ct[ct.home == h].groupby('slot')] for h in (False, True)]; STAY = [[[round(float((x.pa > i)[x.n > i].mean()), 4) if (x.n > i).sum() > 30 else .5 for i in range(7)] for _, x in ct[ct.home == h].groupby('slot')] for h in (False, True)]
# which reliever comes in depends on the score: each branch's odds from the 7th on by the batting side's lead, against that line-up's and that pen's own season (2024-25)
q = d[pa].copy(); lead = np.zeros(len(q)); cur = None
for i, (gm, t, s0, s1) in enumerate(zip(q.game_pk.values, q.top.values, q.s_bat_score.values, q.post_bat_score.values)):
    if gm != cur: cur = gm; sc = [0, 0]
    u = 0 if t else 1; sc[u] = s0; lead[i] = s0 - sc[1 - u]; sc[u] = s1
q['lead'] = lead; q = q[(q.y < 2026) & (q.pitcher != q.groupby(['game_pk', 'top']).pitcher.transform('first'))]; q['bt'] = np.where(q.top, q.away_team, q.home_team) + q.y.astype(str); q['ft'] = np.where(q.top, q.home_team, q.away_team) + q.y.astype(str)
q['w'] = np.where(q.inning > 9, np.where(q.lead == 0, 6, 0), np.where(q.inning < 7, 0, np.select([q.lead <= -5, q.lead < 0, q.lead == 0, q.lead <= 3], [1, 2, 3, 4], 5)))
lo = lambda p: np.log(p / (1 - p)); LEV = [[0.0] * 7 for _ in range(7)]; ASK = [[0, 0, 0, 0, 0, -1, -1], [1, -1, -1, -1, -1, -1, -1], [0, 1, -1, -1, -1, -1, -1], [0, 0, 1, -1, -1, -1, -1], [0, 0, 0, 1, -1, -1, -1], [0, 0, 0, 0, 1, 0, -1], [0, 0, 0, 0, 1, 1, 0], [0, 0, 0, 0, 1, 1, 1]]
for j in range(6):
    a = np.array(ASK)[q.ev.astype(int).values, j]; z = q[a >= 0].assign(hit=a[a >= 0]); m = z.hit.mean(); z['x'] = lo(np.clip(z.groupby('bt').hit.transform('mean') * z.groupby('ft').hit.transform('mean') / m, 1e-4, .9))
    for w in range(7): v = z[z.w == w]; LEV[w][j] = round(float((lo(v.hit.mean()) - lo((1 / (1 + np.exp(-v.x))).mean())) * len(v) / (len(v) + 1500)), 4)
# the home edge is biggest in the first inning (the visitors' starter is cold, the home one isn't): half of how much wider the home / away gap is then than in innings 2-6, 2024-25
q = d[pa & (d.y < 2026) & (d.inning < 7)]; FIRST = [0.0] * 7
for j in range(6):
    a = np.array(ASK)[q.ev.astype(int).values, j]; z = q[a >= 0].assign(hit=a[a >= 0]); r = lambda one, top: lo(z[((z.inning == 1) == one) & (z.top.astype(bool) == top)].hit.mean()); FIRST[j] = round(float(((r(True, False) - r(True, True)) - (r(False, False) - r(False, True))) / 2), 4)
print('first inning, home side', FIRST)
print('pen by score (k bb hbp hr hit xb)', dict(zip(['early', 'down 5+', 'down 1-4', 'tied', 'up 1-3', 'up 4+', 'extras tied'], LEV)))
J = {f'{k[0]}{k[1]}{k[2]}': [[int(x) for x in t] + [int(c)] for t, c in v.most_common()] for k, v in sorted(T.items())}; json.dump({'move': J, 'cut': ca, 'tail': TAIL, 'stay': STAY, 'lev': LEV, 'first': FIRST}, open(H + '/mlb_runs.json', 'w'), separators=(',', ':'))
print(len(J), 'of 192 situations,', sum(len(v) for v in J.values()), 'endings,', os.path.getsize(H + '/mlb_runs.json') // 1000, 'KB; cut short', ca)
for k in ('101', '100', '105', '125', '306', '700', '710'): print(k, J.get(k, [])[:5], sum(x[-1] for x in J.get(k, [])))
