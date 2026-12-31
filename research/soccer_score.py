"""Soccer final score (12/31): each side's expected goals, fitted on the rows scripts/soccer-score.js makes (node research/soccer_score_rows.mjs first).

    python3 research/soccer_score.py [--write]        # soccer/score-model.json

Two fits: `pre` before the lineups (what the site shows until about an hour out) and `xi` once both elevens are known. Poisson, then a tilt (rho) that
moves a little weight to draws. Graded season by season on earlier seasons, against the closing three-way line and the 2.5 total.
"""
import json, math, os, sys
import numpy as np, pandas as pd
HERE = os.path.dirname(os.path.abspath(__file__)); C = os.path.join(HERE, ".cache", "soccer"); R = pd.read_csv(os.environ.get("ROWS", os.path.join(C, "score_rows.csv")))
R["yr"] = R.d.str[:4].astype(int) - ((R.lg != "mls") & (R.d.str[5:7].astype(int) < 7)); PRE = ["bg", "rg", "bx", "rx"]; XI = PRE + ["datt", "pres", "opres"]; KM = 11; RHO = .08
F = np.array([math.factorial(i) for i in range(KM)]); I, J = np.indices((KM, KM)); quiet = "--quiet" in sys.argv
def markets(lh, la, rho):
    i = np.arange(KM); M = (np.exp(-lh)[:, None] * lh[:, None] ** i / F)[:, :, None] * (np.exp(-la)[:, None] * la[:, None] ** i / F)[:, None, :]
    M[:, 0, 0] *= 1 + lh * la * rho; M[:, 0, 1] *= 1 - lh * rho; M[:, 1, 0] *= 1 - la * rho; M[:, 1, 1] *= 1 + rho; M /= M.sum((1, 2), keepdims=True); return np.stack([(M * (I > J)).sum((1, 2)), (M * (I == J)).sum((1, 2)), (M * (I < J)).sum((1, 2))], 1), (M * (I + J > 2.5)).sum((1, 2))
def fit(cols, tr, l=2.0):
    X = R.loc[tr, cols].astype(float); mu, sd = X.mean(), X.std(); Z = np.column_stack([np.ones(len(X)), (X - mu) / sd]); y = R.y[tr].values; b = np.zeros(Z.shape[1]); b[0] = math.log(y.mean()); P = l * np.eye(len(b)); P[0, 0] = 0
    for _ in range(12): m = np.exp(Z @ b); b += np.linalg.solve(Z.T @ (Z * m[:, None]) + P, Z.T @ (y - m) - P @ b)
    w = b[1:] / sd.values; return b[0] - float(mu.values @ w), w
ok = (R.n >= 4) & (R.on >= 4) & R.datt.notna(); R["pre"] = np.nan; R["xi"] = np.nan
for s in range(2022, R.yr.max() + 1):
    te = ok & (R.yr == s); tr = ok & (R.yr < s) & (R.yr >= 2021)
    for k, c in (("pre", PRE), ("xi", XI)): b0, w = fit(c, tr); R.loc[te, k] = np.exp(b0 + R.loc[te, c].values.astype(float) @ w)
imp = lambda o: np.where(o > 0, 100 / (o + 100), -o / (-o + 100))
def devig(P):
    lo, hi = np.full(len(P), .5), np.full(len(P), 2.0)
    for _ in range(45): k = (lo + hi) / 2; up = (P ** k[:, None]).sum(1) > 1; lo, hi = np.where(up, k, lo), np.where(up, hi, k)
    return P ** ((lo + hi) / 2)[:, None]
h = R[R.hm == 1].set_index("gid"); a = R[R.hm == 0].set_index("gid").reindex(h.index); q = pd.DataFrame(dict(lg=h.lg, yr=h.yr, hs=h.y, as_=a.y, ph=h.pre, pa=a.pre, xh=h.xi, xa=a.xi, o1=h.mlH, o2=h.mlD, o3=h.mlA, tot=h.tot, ov=h.over, un=h.under, pres=h.pres + a.pres)).dropna()
C3 = devig(imp(q[["o1", "o2", "o3"]].values)); CO = devig(imp(q[["ov", "un"]].values))[:, 0]; r = np.where(q.hs > q.as_, 0, np.where(q.hs == q.as_, 1, 2)); ix = np.arange(len(q)); k25 = (q.tot == 2.5).values; big = (q.hs + q.as_ > 2.5).values
ll = lambda P: -np.log(P[ix, r]); lo = lambda p: -np.log(np.where(big, p, 1 - p))[k25]; PP, PO = markets(q.ph.values, q.pa.values, RHO); XP, XO = markets(q.xh.values, q.xa.values, RHO); q["lp"], q["lx"], q["lc"] = ll(PP), ll(XP), ll(C3)
base = np.tile(np.bincount(r) / len(r), (len(r), 1)); t = lambda d: d.mean() / d.std() * len(d) ** .5; oldnew = [(m, round(float(q.lp[m2].mean()), 4)) for m, m2 in (("2022-24", q.yr <= 2024), ("2025-26", q.yr > 2024))]
print(f"{len(q)} games. Win / draw / win log loss: always the average {ll(base).mean():.4f}, before lineups {q.lp.mean():.4f}, with lineups {q.lx.mean():.4f} (t {t(q.lp - q.lx):.1f}), close {q.lc.mean():.4f}. {oldnew}")
if quiet: print(q.groupby("lg").lp.mean().round(4).to_dict()); sys.exit()
rm = lambda e: float(np.sqrt((e ** 2).mean())); m, T = q.hs - q.as_, q.hs + q.as_
print(f"over 2.5 log loss: before {lo(PO).mean():.4f}, with {lo(XO).mean():.4f}, close {lo(CO).mean():.4f} ({k25.sum()} games). goals off: margin {rm(m - q.ph + q.pa):.3f}, total {rm(T - q.ph - q.pa):.3f} (home by .3 / 2.9: {rm(m - .3):.3f}, {rm(T - 2.9):.3f})")
print("blend, share ours:", {x: round(float(ll(x * PP + (1 - x) * C3).mean()), 4) for x in (0, .1, .2, .3)}, "with lineups", {x: round(float(ll(x * XP + (1 - x) * C3).mean()), 4) for x in (.1, .2, .3)})
print(q.groupby("lg")[["lp", "lx", "lc"]].mean().round(4).assign(n=q.groupby("lg").size(), lean=(q.ph + q.pa - T).groupby(q.lg).mean().round(2)).to_string())
print("total lean by league and season\n", (q.ph + q.pa - T).groupby([q.lg, q.yr]).mean().unstack().round(2).to_string())
for nm, j in (("home", 0), ("draw", 1), ("away", 2)): b = pd.cut(PP[:, j], np.arange(0, 1.01, .1)); print(nm, "said / happened / games:", " ".join(f"{PP[b == c, j].mean():.2f}/{(r == j)[b == c].mean():.2f}/{(b == c).sum()}" for c in b.categories if (b == c).sum() > 40))
pd.concat([pd.DataFrame(dict(p=PP[:, 0], y=(r == 0).astype(int), season=q.yr.values))]).to_parquet(os.path.join(C, "score-wf.parquet"))
if "--write" in sys.argv:
    out = {"v": 1, "rho": RHO, "w": .1, "fitted": R.d.max(), "wf": {"n": len(q), "pre": round(float(q.lp.mean()), 4), "xi": round(float(q.lx.mean()), 4), "close": round(float(q.lc.mean()), 4)}}
    for k, c in (("pre", PRE), ("xi", XI)): b0, w = fit(c, ok & (R.yr >= 2021)); out[k] = {"cols": c, "b0": round(b0, 5), "b": [round(float(x), 5) for x in w]}
    json.dump(out, open(os.path.join(HERE, "..", "soccer", "score-model.json"), "w")); print(out)
