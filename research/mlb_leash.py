"""How many pitches a starter has in him tonight: his recent outings (relief too), the time since the last, and his usual.   python3 research/mlb_leash.py
Fitted on June 2024 - 2025, checked on 2026 to Aug 6. -> mlb_leash.json, and starts.json gets the new number in place of the old (the old stays as its last column)."""
import json, glob, os, numpy as np, pandas as pd
H_ = os.path.dirname(os.path.abspath(__file__)); C = H_ + '/.cache/'; b = []
for f in sorted(glob.glob(C + 'mlb_box/*.json')):
    d = json.load(open(f)); b += [x for x in (d if isinstance(d, list) else [d]) if isinstance(x, dict)]
X = pd.DataFrame(b); X['pid'] = X.pid.astype(int); X['D'] = pd.to_datetime(X.date); X = X.sort_values(['date', 'gpk']).drop_duplicates(['gpk', 'pid']); raw = json.load(open(C + 'mlb_engine/starts.json')); lea = {(r[1], r[2]): (r[14] if len(r) > 14 else r[11], r[12], r[13]) for r in raw}
NAMES = ['one', 'usual', 'max35', 'last', 'last3', 'pen', 'penMax', 'short', 'off', 'offUsual', 'off60', 'debut', 'first3', 'max<60', 'usual*pen', 'april', 'sept', 'rest4', 'rest5', 'pen3', 'farm', 'farmMax', 'farmShort']
def feats(h, day, D, L, ns, pen3=0):
    """h = his outings before tonight, minors too [date, day, pitches, started, in the minors]; pen3 = pitches his own pen threw the last three days / 150. Everything is in tens of pitches."""
    rec = [a for a in h if (D - a[1]).days <= 35]; pen = float(np.mean([1 - a[3] for a in rec])) if rec else 0; mx = max([a[2] for a in rec], default=0) / 10; l3 = float(np.mean([a[2] for a in rec[-3:]])) / 10 if rec else 0; la = rec[-1][2] / 10 if rec else 0; off = (D - h[-1][1]).days if h else 99; U = (L - 82) / 10; on = int(bool(rec))
    return [1, U, on * (mx - 9), on * (la - 8.5), on * (l3 - 8.5), pen, pen * mx, int(pen > 0) * max(0, 4 - mx), 1 - on, (1 - on) * U, int(off > 60 and bool(h)), int(not h), int(ns < 3), on * max(0, 6 - mx), U * pen, int(day[5:7] in ('03', '04')), int(day[5:7] == '09'), int(off <= 4 and bool(h) and h[-1][3]), int(off == 5 and bool(h) and h[-1][3]), pen3 - 1, int(bool(rec) and rec[-1][4]), int(bool(rec) and rec[-1][4]) * (mx - 9), int(bool(rec) and rec[-1][4]) * max(0, 6 - la)]
if __name__ == '__main__':
    H, R, K = {}, [], []
    F = {}
    for f in glob.glob(C + 'mlb_minors/*.json'):
        for p, v in json.load(open(f)).items(): F.setdefault(int(p), []).extend([a[0], pd.Timestamp(a[0]), a[1] or 0, int(bool(a[2])), 1] for a in v if a[1])
    for v in F.values(): v.sort(key=lambda a: a[0], reverse=True)
    PEN = X[X.gs != 1].groupby(['team', 'D']).pitches.sum().to_dict(); day = pd.Timedelta(days=1); print('minor league outings', sum(map(len, F.values())))
    for r in X.itertuples():
        h = H.setdefault(r.pid, []); q = F.get(r.pid, [])
        while q and q[-1][0] < r.date: h.append(q.pop())
        h.sort(key=lambda a: a[0])
        if r.gs and (r.gpk, r.pid) in lea: L, ns, _ = lea[(r.gpk, r.pid)]; R.append(feats(h, r.date, r.D, L, ns, sum(PEN.get((r.team, r.D - i * day), 0) for i in (1, 2, 3)) / 150)); K.append((r.date, r.gpk, r.pid, r.pitches, r.outs, L, ns))
        h.append((r.date, r.D, r.pitches, r.gs, 0))
    R = np.array(R, float); K = pd.DataFrame(K, columns=['date', 'g', 'pid', 'y', 'outs', 'L', 'ns']); tr = ((K.date > '2024-06') & (K.date < '2026')).values; te = ((K.date > '2026') & (K.date < '2026-08-07')).values
    w = np.linalg.solve(R[tr].T @ R[tr] + np.eye(R.shape[1]), R[tr].T @ (K.y[tr] / 10)); p = np.clip(10 * R @ w, 15, 105); o = np.polyval(np.polyfit(K.L[tr], K.y[tr], 1), K.L); print(' '.join(f'{n} {x:.2f}' for n, x in zip(NAMES, w)))
    K['p'], K['o'] = p, o; K['grp'] = np.select([R[:, 11] == 1, R[:, 5] > .5, R[:, 8] == 1, K.ns < 3], ['debut', 'from the pen', '35+ days off', '1st-3rd start'], 'regular'); t = K[te]; c = lambda a, b: np.corrcoef(a, b)[0, 1]
    print('2026 to Aug 6, pitches: corr %.3f -> %.3f, miss %.1f -> %.1f; outs corr %.3f -> %.3f; regulars %.3f -> %.3f' % (c(t.o, t.y), c(t.p, t.y), ((t.y - t.o) ** 2).mean() ** .5, ((t.y - t.p) ** 2).mean() ** .5, c(t.o, t.outs), c(t.p, t.outs), *[c(t[t.grp == 'regular'][k], t[t.grp == 'regular'].y) for k in 'op'])); print(t.groupby('grp').agg(n=('y', 'size'), real=('y', 'mean'), old=('o', 'mean'), new=('p', 'mean'), miss=('y', 'std')).round(1))
    try:
        import xgboost as xgb; m = xgb.train(dict(eta=.04, max_depth=4, min_child_weight=40, subsample=.8), xgb.DMatrix(np.column_stack([R, K.L, K.ns])[tr], K.y[tr]), 250); q = m.predict(xgb.DMatrix(np.column_stack([R, K.L, K.ns])[te])); print('a tree model on the same inputs: corr %.3f' % c(q, t.y))
    except ImportError: pass
    json.dump({'names': NAMES, 'b': [round(float(x), 5) for x in w]}, open(H_ + '/mlb_leash.json', 'w')); P = {(g, i): x for g, i, x in zip(K.g, K.pid, p)}; json.dump([r[:11] + [round(float(P[(r[1], r[2])]), 2), r[12], r[13], lea[(r[1], r[2])][0]] + r[15:17] for r in raw], open(C + 'mlb_engine/starts.json', 'w'))
