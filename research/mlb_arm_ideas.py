"""Ideas for the starters, each asked one thing: does it explain what our simulation got wrong? Fitted on 2025, read on 2026 to Aug 6. Results only.   python3 research/mlb_arm_ideas.py [sim name]"""
import json, glob, os, sys, collections, numpy as np, pandas as pd
H = os.path.dirname(os.path.abspath(__file__)); C = H + '/.cache/'; ST = {(r[1], r[2]): r for r in json.load(open(C + 'mlb_engine/starts.json'))}; rows = []
for f in glob.glob(C + f"mlb_engine/{sys.argv[1] if len(sys.argv) > 1 else 'arm'}-*.json"):
    for g in json.load(open(f)):
        for s in (0, 1):
            r = ST.get((g['g'], g['sp'][s]))
            if r: m = {k: float(np.dot(g['arm'][s][k], range(len(g['arm'][s][k])))) for k in ('bf', 'outs', 'k', 'h', 'er', 'bb')}; rows.append(dict(date=g['d'], g=g['g'], pid=g['sp'][s], usual=r[11], ns=r[12], r_k=r[6] - m['k'], r_outs=r[5] - m['outs'], r_h=r[8] - m['h'], r_er=r[9] - m['er'], r_bb=r[7] - m['bb'], r_bf=r[4] - m['bf'], r_kr=r[6] / max(r[4], 1) - m['k'] / m['bf'], r_pit=r[3] - r[11], m_k=m['k'], m_bf=m['bf']))
D = pd.DataFrame(rows).sort_values(['date', 'g']).reset_index(drop=True)
P = pd.concat([x for x in (pd.read_parquet(f) for f in sorted(glob.glob(C + 'mlb_state/*_px.parquet'))) if len(x)]); G = P.groupby(['date', 'game_pk', 'pitcher']).agg(n=('n', 'sum'), sw=('sw', 'sum'), miss=('miss', 'sum'), called=('called', 'sum'), fbn=('fbn', 'sum'), fbs=('fbsum', 'sum'), inz=('inz', 'sum'), sp=('sp', 'max')).reset_index().sort_values('date')
hist = {p: x.reset_index(drop=True) for p, x in G.groupby('pitcher')}; b = []
for f in sorted(glob.glob(C + 'mlb_box/*.json')):
    d = json.load(open(f)); b += [x for x in (d if isinstance(d, list) else [d]) if isinstance(x, dict)]
B = pd.DataFrame(b); B['D'] = pd.to_datetime(B.date); pen = B[B.gs != 1].groupby(['team', 'D']).pitches.sum(); tm = {(x.gpk, int(x.pid)): x.team for x in B.itertuples()}; days = {}
for (t, d), v in pen.items(): days.setdefault(t, {})[d] = v
out = []; past = collections.defaultdict(list)
for r in D.itertuples():
    h = hist.get(r.pid); x = {}; d0 = str(r.date)
    if h is not None:
        p = h[h.date.astype(str).str[:10] < d0]; q = p[p.date.astype(str).str[:4] == d0[:4]]; v = lambda z: z.fbs.sum() / z.fbn.sum() if z.fbn.sum() > 15 else np.nan; wh = lambda z: (z.miss.sum() + .24 * 60) / (z.sw.sum() + 60); csw = lambda z: (z.miss.sum() + z.called.sum() + .275 * 100) / (z.n.sum() + 100)
        ly = p[p.date.astype(str).str[:4] == str(int(d0[:4]) - 1)]; x = dict(veloLast=v(q.tail(1)) - v(p.iloc[:-1].tail(12)) if len(p) > 3 else np.nan, velo3=v(q.tail(3)) - v(p.iloc[:-3].tail(25)) if len(p) > 6 else np.nan, whiff3=wh(q.tail(3)) - wh(p.tail(40)) if len(p) > 6 else np.nan, csw3=csw(q.tail(3)) - csw(p.tail(40)) if len(p) > 6 else np.nan, velo=v(p.tail(10)) - 94)
    z = past[r.pid][-8:]; w = .8 ** np.arange(len(z))[::-1]; x['missK'] = float(np.dot(w, [a[0] for a in z]) / (w.sum() + 3)) if z else 0; x['missOuts'] = float(np.dot(w, [a[1] for a in z]) / (w.sum() + 3)) if z else 0; x['missPit'] = float(np.dot(w, [a[2] for a in z]) / (w.sum() + 3)) if z else 0; x['missH'] = float(np.dot(w, [a[3] for a in z]) / (w.sum() + 3)) if z else 0; x['missER'] = float(np.dot(w, [a[4] for a in z]) / (w.sum() + 3)) if z else 0
    t = days.get(tm.get((r.g, r.pid)), {}); D0 = pd.Timestamp(d0); x['pen1'] = t.get(D0 - pd.Timedelta(days=1), 0) / 50; x['pen3'] = sum(t.get(D0 - pd.Timedelta(days=i), 0) for i in (1, 2, 3)) / 150
    if h is not None and len(p): x['rest'] = min((D0 - pd.Timestamp(str(p.date.iloc[-1])[:10])).days, 20); x['rest4'] = float(x['rest'] <= 4); x['rest5'] = float(x['rest'] == 5)
    out.append(x); past[r.pid].append((r.r_k, r.r_outs, r.r_pit, r.r_h, r.r_er))
F = pd.DataFrame(out); D = pd.concat([D, F], axis=1); D.to_pickle(C + 'mlb_engine/arm_ideas.pkl'); tr, te = D[D.date < '2026'], D[(D.date >= '2026')]
def one(c, y):
    a, e = tr[[c, y]].dropna(), te[[c, y]].dropna(); s = a[c].std(); b = np.cov(a[c], a[y])[0, 1] / a[c].var(); z = np.corrcoef(a[c], a[y])[0, 1] * len(a) ** .5; z2 = np.corrcoef(e[c], e[y])[0, 1] * len(e) ** .5; return f'{b*s:+.3f} z {z:+.1f} / {z2:+.1f}'
Y = ['r_k', 'r_kr', 'r_outs', 'r_pit', 'r_h', 'r_er', 'r_bb']; print('move per sd on 2025, z 2025 / z 2026'); print(pd.DataFrame({y: {c: one(c, y) for c in F.columns} for y in Y}).to_string())
