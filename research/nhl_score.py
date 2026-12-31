"""NHL final score (12/31): each side's expected goals, fitted on the rows scripts/nhl-score.js makes and graded a season at a time on earlier ones.

    node research/nhl_score_fetch.mjs pbp ; node research/nhl_score_fetch.mjs odds
    node research/nhl_score_rows.mjs --shots ; python3 research/nhl_score.py --xg       # shot quality, off the first season only
    node research/nhl_score_rows.mjs --closes ; node research/nhl_score_rows.mjs --fresh
    python3 research/nhl_score.py [--write]                                             # nhl_score_model.json

Full game as every venue settles it: overtime counts and a shootout win is one goal. A Poisson for each side's regulation goals, then two things two
separate Poissons miss: how often games end level or a goal or two apart (tie), and how far the better side leans after 60 minutes (ot).
"""
import json, math, os, sys
import numpy as np, pandas as pd
HERE = os.path.dirname(os.path.abspath(__file__)); C = os.path.join(HERE, ".cache", "nhl_score"); N = 13; quiet = "--quiet" in sys.argv
def newton(Z, y, l, off=0, pois=True, it=25):
    b = np.zeros(Z.shape[1]); P = l * np.eye(len(b)); P[0, 0] = 0
    for _ in range(it):
        e = Z @ b + off; m = np.exp(e) if pois else 1 / (1 + np.exp(-e)); w = m if pois else m * (1 - m); b = b + np.linalg.solve(Z.T @ (Z * w[:, None]) + P, Z.T @ (y - m) - P @ b)
    return b
if "--xg" in sys.argv:
    S = np.loadtxt(os.path.join(C, "shots.csv"), delimiter=","); b = newton(S[:, 1:], S[:, 0], 1.0, pois=False); p = 1 / (1 + np.exp(-S[:, 1:] @ b)); o = np.argsort(p)
    print(len(S), "shots; said / scored by fifth:", [(round(p[i].mean(), 3), round(S[i, 0].mean(), 3)) for i in np.array_split(o, 5)]); json.dump([round(float(x), 5) for x in b], open(os.path.join(C, "xg.json"), "w")); sys.exit()
R = pd.read_csv(os.environ.get("ROWS", os.path.join(C, "rows.csv")), low_memory=False); CL = pd.read_csv(os.path.join(C, "closes.csv"))
COLS = os.environ.get("COLS", "go gd xo xd home b2b ob2b gk miss omiss po").split(); F = np.array([math.factorial(i) for i in range(N)]); I, J = np.indices((N, N)); D = np.abs(I - J); i = np.arange(N)
def fit(tr, cols, l=3.0):
    X = R.loc[tr, cols].astype(float); mu, sd = X.mean(), X.std().replace(0, 1); Z = np.column_stack([np.ones(len(X)), (X - mu) / sd]); b = newton(Z, R.rg[tr].values, l, np.log(R.lv[tr].values)); w = b[1:] / sd.values; return b[0] - float(mu.values @ w), w
lam = lambda m, r, cols: r.lv.values * np.exp(m[0] + r[cols].values.astype(float) @ m[1])
TS = float(os.environ.get("TS", .3))                  # how much of a game's own total to believe: the rest is the league's level (the ratings say little about totals)
def lams(m, rh, ra, cols, c=None):
    x, y = lam(m, rh, cols), lam(m, ra, cols); g = np.log(x * y) / 2 - np.log(rh.lv.values * ra.lv.values) / 2; c = g.mean() if c is None else c; k = np.exp((TS - 1) * (g - c)); return x * k, y * k, c
def grid(lh, la, tie=None):
    M = (np.exp(-lh)[:, None] * lh[:, None] ** i / F)[:, :, None] * (np.exp(-la)[:, None] * la[:, None] ** i / F)[:, None, :]
    if tie is not None:
        for k, v in enumerate(tie): M = np.where(D == k, M * v, M)
    return M / M.sum((1, 2), keepdims=True)
def shape(lh, la, rh, ra, win):                       # the margins' real shares over what two Poissons give, solved together; the overtime lean
    d = np.abs(rh - ra); tie = np.ones(3)
    for _ in range(8): M = grid(lh, la, tie); tie = tie * np.array([(d == k).mean() / M[:, D == k].sum(1).mean() for k in range(3)]) / ((d > 2).mean() / M[:, D > 2].sum(1).mean())
    t = d == 0; x = (lh - la)[t]; y = win[t]; b = 0.0
    for _ in range(20): p = 1 / (1 + np.exp(-b * x)); b += ((y - p) @ x - 4 * b) / ((p * (1 - p) * x * x).sum() + 4)
    return tie, b
def markets(lh, la, tie, ot):
    M = grid(lh, la, tie); w = 1 / (1 + np.exp(-ot * (lh - la))); t = M[:, D == 0].sum(1); win = M[:, I > J].sum(1) + t * w; tot = np.stack([M[:, (I + J + (D == 0)) == k].sum(1) for k in range(2 * N)], 1)
    return dict(win=win, tie=t, tot=tot, h=(M * I).sum((1, 2)) + t * w, a=(M * J).sum((1, 2)) + t * (1 - w), h15=M[:, (I - J) > 1.5].sum(1), a15=M[:, (J - I) > 1.5].sum(1))
over = lambda T, L: (T * (np.arange(2 * N) > L[:, None])).sum(1) / (T * (np.arange(2 * N) != L[:, None])).sum(1)
h = R[R.hm == 1].set_index("gid"); a = R[R.hm == 0].set_index("gid").loc[h.index]; q = pd.DataFrame(dict(date=h.date, yr=h.season, type=h.type, home=h.t, away=h.o, hs=h.fin, as_=a.fin, rh=h.rg, ra=a.rg, end=h.end)); q["win"] = (q.hs > q.as_).astype(int)
FIRST = int(R.season.min()); yrs = sorted(R.season.unique()); out = []
for s in yrs[2:]:
    tr = (R.season < s) & (R.season > FIRST); m = fit(tr, COLS); T = q.yr.between(FIRST + 1, s - 1).values; te = (q.yr == s).values; x, y, c = lams(m, h[T], a[T], COLS); tie, ot = shape(x, y, q.rh.values[T], q.ra.values[T], q.win.values[T]); lh, la, _ = lams(m, h[te], a[te], COLS, c); k = markets(lh, la, tie, ot)
    e = q[te].copy(); e["lh"], e["la"], e["ph"], e["pa"], e["pw"], e["pt"], e["h15"], e["a15"] = lh, la, k["h"], k["a"], k["win"], k["tie"], k["h15"], k["a15"]; e["T"] = list(k["tot"]); out.append(e)
E = pd.concat(out); G = E.reset_index().merge(CL, on=["date", "home", "away"], how="left"); n0 = len(G); G = G.dropna(subset=["p"]).reset_index(drop=True)
bl = lambda p, y: -np.log(np.where(y, p, 1 - p)); rm = lambda e: float(np.sqrt((e ** 2).mean())); t = lambda d: d.mean() / d.std() * len(d) ** .5
G["po"] = over(np.stack(G["T"]), G.line.values); tot = G.hs + G.as_; G["lw"], G["cw"] = bl(G.pw, G.win == 1), bl(G.p, G.win == 1); nk = (tot != G.line).values; ov = (tot > G.line).values; lo, co = bl(G.po, ov)[nk], bl(G.over, ov)[nk]
base = bl(np.full(len(G), G.win.mean()), G.win == 1).mean(); b2 = bl(np.full(nk.sum(), ov[nk].mean()), ov[nk]).mean()
print(f"{len(G)} games ({n0 - len(G)} with no close). Winner log loss: always home {base:.4f}, ours {G.lw.mean():.4f}, close {G.cw.mean():.4f} (t {t(G.lw - G.cw):.1f}). Over: a coin {b2:.4f}, ours {lo.mean():.4f}, close {co.mean():.4f}")
if quiet: sys.exit()
m, mk = G.hs - G.as_, G.mh - G.ma; tk = G.mh + G.ma; pm, pt = G.ph - G.pa, G.ph + G.pa
print(f"goals off: margin ours {rm(m - pm):.3f}, close {rm(m - mk):.3f}, always {rm(m - m.mean()):.3f}; total ours {rm(tot - pt):.3f}, close {rm(tot - tk):.3f}, always {rm(tot - tot.mean()):.3f}. lean: margin {(pm - m).mean():+.3f}, total ours {(pt - tot).mean():+.3f}, close {(tk - tot).mean():+.3f}")
print("winner, share ours in the blend:", {x: round(float(bl(x * G.pw + (1 - x) * G.p, G.win == 1).mean()), 5) for x in (0, .1, .2, .3, .4, .5)}, " over:", {x: round(float(bl(x * G.po + (1 - x) * G.over, ov)[nk].mean()), 5) for x in (0, .1, .2, .3, .4)})
G["lo"], G["co"] = bl(G.po, ov), bl(G.over, ov); print(G.assign(lean=pt - tot, clean=tk - tot).groupby("yr")[["lw", "cw", "lo", "co", "lean", "clean"]].mean().round(4).assign(n=G.groupby("yr").size()).to_string())
print("ties said", round(float(G.pt.mean()), 3), "happened", round(float((G.rh == G.ra).mean()), 3), "| home -1.5 said", round(float(G.h15.mean()), 3), "happened", round(float((m > 1.5).mean()), 3), "| away -1.5", round(float(G.a15.mean()), 3), round(float((m < -1.5).mean()), 3))
for nm, p, y in (("win", G.pw, G.win == 1), ("over", G.po[nk], ov[nk]), ("home -1.5", G.h15, m > 1.5)): b = pd.cut(p, np.arange(0, 1.01, .1)); print(nm, "said / happened / games:", " ".join(f"{p[b == c].mean():.2f}/{np.asarray(y)[b == c].mean():.2f}/{(b == c).sum()}" for c in b.cat.categories if (b == c).sum() > 40))
tr = R.season > FIRST; mm = fit(tr, COLS); T = (q.yr > FIRST).values; x, y, c = lams(mm, h[T], a[T], COLS); tie, ot = shape(x, y, q.rh.values[T], q.ra.values[T], q.win.values[T]); X = R.loc[tr, COLS].astype(float)
print("weights (per sd):", {c: round(float(v * X[c].std()), 4) for c, v in zip(COLS, mm[1])}, "b0", round(mm[0], 3), "tie", tie.round(3), "ot", round(ot, 3), "| starter guessed right", round(float(R[R.season > FIRST].gkhit.mean()), 3))
pd.DataFrame(dict(p=G.pw, y=G.win, season=G.yr)).to_parquet(os.path.join(C, "score-wf.parquet")); G.drop(columns="T").to_parquet(os.path.join(C, "wf.parquet"))
if "--write" in sys.argv:
    M = {"v": 1, "cols": COLS, "b0": round(mm[0], 5), "b": [round(float(x), 5) for x in mm[1]], "tie": [round(float(x), 4) for x in tie], "ot": round(float(ot), 4), "ts": TS, "c": round(float(c), 5), "w": float(os.environ.get("W", .1)), "xg": json.load(open(os.path.join(C, "xg.json"))), "fitted": R.date.max(),
         "wf": {"n": len(G), "win": round(float(G.lw.mean()), 4), "winClose": round(float(G.cw.mean()), 4), "margin": round(rm(m - pm), 3), "marginClose": round(rm(m - mk), 3), "total": round(rm(tot - pt), 3), "totalClose": round(rm(tot - tk), 3)}}
    json.dump(M, open(os.path.join(HERE, "nhl_score_model.json"), "w")); print(M)
if os.environ.get("CHECK"):                           # what the last fit says about every game, unrounded: nhl_score_check.mjs runs the live code on the same rows
    x, y, _ = lams(mm, h, a, COLS, c); K = markets(x, y, tie, ot); pd.DataFrame(dict(gid=h.index, lh=x, la=y, pw=K["win"])).to_csv(os.path.join(C, "check.csv"), index=False)
    json.dump({"cols": COLS, "b0": float(mm[0]), "b": [float(v) for v in mm[1]], "tie": [float(v) for v in tie], "ot": float(ot), "ts": TS, "c": float(c)}, open(os.path.join(C, "check-model.json"), "w"))
