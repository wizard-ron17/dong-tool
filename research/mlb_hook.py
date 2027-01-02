"""When does a manager pull his starter? One chance before every batter after the third, learned from every start of 2024-25, checked on 2026 to Aug 6.   python3 research/mlb_hook.py
-> mlb_hook.json (weights; scripts/mlb-sim.js computes the same inputs) and .cache/mlb_engine/starts.json (every start's line, for the replay).
Pitches are counted from what each trip became, at the league's average, because that is all a simulated game knows."""
import glob, json, os, re, numpy as np, pandas as pd
H = os.path.dirname(os.path.abspath(__file__)); C = H + '/.cache/'
EV = eval(re.search(r"EV = (\{\*\*.*?\n.*?\})\n", open(H + '/mlb_engine_export.py').read(), re.S).group(1))
bx = []
for f in sorted(glob.glob(C + 'mlb_box/*.json')):
    d = json.load(open(f)); bx += [x for x in (d if isinstance(d, list) else [d]) if isinstance(x, dict) and x.get('gs')]
X = pd.DataFrame(bx).rename(columns={'gpk': 'game_pk'}); X['pid'] = X.pid.astype(int); X = X.drop_duplicates(['game_pk', 'pid']).sort_values(['date', 'game_pk']); print('box starts', X.groupby(X.date.str[:4]).size().to_dict())
d = pd.concat([x for x in (pd.read_parquet(f) for f in sorted(glob.glob(C + 'mlb_state/*_pa.parquet'))) if len(x)]).sort_values(['date', 'game_pk', 'at_bat_number']); d['ev'] = d.events.map(EV); d = d[d.ev.notna()]; d['ev'] = d.ev.astype(int)
PC = [round(float(x), 3) for x in d.groupby('ev').pitch_number.mean()]; print('pitches by outcome', PC)
# how much he's trusted: how often he has got through six (newest counting most), and his strikeouts less walks a batter, both pulled to the average
trust, T, yr = {}, {}, None
for r in X.itertuples():
    if r.date[:4] != yr: yr = r.date[:4]; T = {p: [.5 * v for v in a] for p, a in T.items()}
    a = T.get(r.pid, [0, 0, 0, 0]); trust[(r.game_pk, r.pid)] = (round((a[1] + 5 * .37) / (a[0] + 5) - .37, 4), round((a[3] + 150 * .135) / (a[2] + 150) - .135, 4)); T[r.pid] = [.93 * a[0] + 1, .93 * a[1] + (r.outs >= 18), a[2] + r.bf, a[3] + r.k - r.bb]
# how long he usually goes: his last starts, newest counting most; a new season halves what we knew
sp = d[d.pitcher == d.groupby(['game_pk', 'top']).pitcher.transform('first')]; EST = sp.assign(e=sp.ev.map(dict(enumerate(PC)))).groupby(['game_pk', 'pitcher']).e.sum().to_dict()      # the pitches an average arm would have needed for the same trips
lea, st, yr = {}, {}, None
for r in X.itertuples():
    if r.date[:4] != yr: yr = r.date[:4]; st = {p: [.5 * a, .5 * b, 0, .5 * c] for p, (a, b, _, c) in st.items()}
    a = st.get(r.pid, [0, 0, 0, 0]); lea[(r.game_pk, r.pid)] = ((a[1] + 1.5 * 82) / (a[0] + 1.5), a[2], (a[1] + 400) / (a[3] + 400)); lea[(r.game_pk, r.pid)] += trust[(r.game_pk, r.pid)]; st[r.pid] = [.8 * a[0] + 1, .8 * a[1] + r.pitches, a[2] + 1, .8 * a[3] + EST.get((r.game_pk, r.pid), r.pitches)]
SF = C + 'mlb_engine/starts.json'; old = json.load(open(SF)) if os.path.exists(SF) else []; new = {(r[1], r[2]): r[11] for r in old if len(r) > 14}      # mlb_leash.py's better number for how far he goes tonight, once it has run
if new: lea = {k: (new.get(k, v[0]), *v[1:]) for k, v in lea.items()}; json.dump([r[:15] + list(trust.get((r[1], r[2]), (0, 0))) for r in old], open(SF, 'w')); print('usual pitches from mlb_leash.py')
else: json.dump([[r.date, int(r.game_pk), int(r.pid), int(r.pitches), int(r.bf), int(r.outs), int(r.k), int(r.bb), int(r.h), int(r.er), int(r.r), round(lea[(r.game_pk, r.pid)][0], 3), lea[(r.game_pk, r.pid)][1], round(lea[(r.game_pk, r.pid)][2], 4)] for r in X.itertuples()], open(C + 'mlb_engine/starts.json', 'w'))
NAMES = ['one', 'pc', 'near', 'over', 'far', 'fresh', 'freshPc', 'third', 'thirdFirst', 'runs', 'innRuns', 'on', 'on2', 'blow', 'behind', 'late', 'usual', 'early', 'short', 'in5', 'in5lead', 'after5', 'after6', 'after7', 'outs', 'in4', 'after4', 'in3', 'in6', 'deep', 'deepLate', 'kbb', 'kbbLate']
def feats(pc, L, n, fresh, runs, ir, on, lead, inn, starts, outs, deep, kbb):
    a = (pc - L) / 10; return [1, a, max(0, a + 1.5), max(0, a), max(0, (pc - 95) / 10), fresh, fresh * a, n >= 18, n == 18, min(runs, 7), min(ir, 5), 0 if fresh else on, (not fresh) and on >= 2, abs(lead) >= 5, lead < 0, inn >= 7, (L - 82) / 10, starts < 3, L < 60, (not fresh) and inn == 5, (not fresh) and inn == 5 and lead > 0, fresh and inn == 6, fresh and inn == 7, fresh and inn == 8, outs, (not fresh) and inn == 4, fresh and inn == 5, (not fresh) and inn <= 3, (not fresh) and inn == 6, deep, deep * (inn >= 6), kbb * 10, kbb * 10 * (inn >= 6)]
R, y, yy = [], [], []; cur = None
for ou, g, t, p, ev, inn, o1, o2, o3, s0, s1, dt in zip(d.s_outs_when_up.values, d.game_pk.values, d.top.values, d.pitcher.values, d.ev.values, d.inning.values, d.s_on_1b.notna().values, d.s_on_2b.notna().values, d.s_on_3b.notna().values, d.s_bat_score.values, d.post_bat_score.values, d.date.values):
    if g != cur: cur = g; S = {True: None, False: None}; sc = {True: 0, False: 0}
    q = S[t]; sc[t] = s0
    if q is None: q = S[t] = dict(p=p, n=0, pc=0, inn=inn, r0=0, done=False, L=lea.get((g, p)))
    if not q['done'] and q['L']:
        fresh = inn != q['inn']
        if fresh: q['inn'] = inn; q['r0'] = s0
        if q['n'] >= 3: R.append(feats(q['pc'], q['L'][0], q['n'], fresh, s0, s0 - q['r0'], int(o1) + int(o2) + int(o3), sc[not t] - s0, inn, q['L'][1], int(ou), q['L'][3], q['L'][4])); y.append(p != q['p']); yy.append(dt)
        if p != q['p']: q['done'] = True
        else: q['n'] += 1; q['pc'] += PC[ev] * q['L'][2]
    sc[t] = s1
R = np.array(R, float); y = np.array(y, float); yy = np.array(yy).astype(str); a = yy < '2026'; v = (yy > '2026') & (yy < '2026-08-07'); b = np.zeros(R.shape[1])
for _ in range(25): z = 1 / (1 + np.exp(-R[a] @ b)); Hs = (R[a] * (z * (1 - z))[:, None]).T @ R[a] + 1e-3 * np.eye(len(b)); b = b + np.linalg.solve(Hs, R[a].T @ (y[a] - z) - 1e-3 * b)
se = np.linalg.inv(Hs).diagonal() ** .5; z = 1 / (1 + np.exp(-R[v] @ b)); print(int(a.sum()), 'decisions;', ' '.join(f'{n} {w:.2f}({w/s:.0f})' for n, w, s in zip(NAMES, b, se))); print('2026: pulled %.4f priced %.4f' % (y[v].mean(), z.mean()), 'by tenth', [(round(100 * z[i].mean(), 1), round(100 * y[v][i].mean(), 1)) for i in np.array_split(np.argsort(z), 10)][4:])
er = X[(X.date < '2026')]; json.dump({'pc': PC, 'b': [round(float(x), 5) for x in b], 'names': NAMES, 'er': round(float(er.er.sum() / er.r.sum()), 4)}, open(H + '/mlb_hook.json', 'w')); print('earned share', er.er.sum() / er.r.sum())
