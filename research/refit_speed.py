"""How often should a model's settings be refit? (Ron, 12/30: a friend uses gradient descent "to sharpen his models each day".)

    python3 research/refit_speed.py nba        # points
    python3 research/refit_speed.py nhl        # shots on goal

Replays every night of past seasons. All arms start a season at the same fit (every earlier season) and price each night
before seeing it; they differ only in how they learn during the season. The features (rates, form, lineups) move daily in all of them.
  frozen            never refit until next season (what we do, roughly)
  monthly / weekly / daily      refit on everything so far, every game counted the same
  decay H           daily refit, a game's weight halves every H game nights
  sgd R             one gradient-descent step a night, on last night's games only, step size R
  level K           only the overall level moves: this season's actual / projected, shrunk by K nights
Decay, sgd and level sizes are PICKED on earlier test seasons only and scored on the next ("picked" rows).
RULE, set before running: an arm ships only if it beats frozen AND monthly on ladder log loss with |t| > 2.5 (clustered by night)
and wins every season it is scored in. If monthly is about as good as daily, the answer is monthly.
RESULT 12/30 (ladder log loss x1000 against frozen, minus = better; frozen is .237 NBA, .322 NHL; both frozen arms match the
existing walk-forwards exactly):
  NBA points, 6 seasons: daily -0.04, sgd -0.01 (size picked on earlier seasons), decay -0.07 (t -1.6), level -0.29 (t -7.5, every season)
  NHL shots, 3 seasons: monthly -0.14, daily -0.17, sgd -0.11 (t -1.5), decay -0.20 (t -2.9; 2025-26 only -0.03), level -0.12
  By the letter of the rule plain DAILY refits pass in both sports (NBA t -4.4 vs frozen, -5.7 vs monthly; NHL -8.5, -6.0; every
  season), but the rule had no size floor and the gain is .02% (NBA) and .05% (NHL) of the log loss, .03-.04 of it over monthly:
  judged too small to automate, a call made after seeing the numbers. Gradient descent with its step picked on earlier seasons fails
  (t -0.1 NBA, -1.5 NHL); the smallest step, .003, does about what a daily refit does; .1 makes prices worse.
  A nightly LEVEL gives the most in the NBA and passes; both live builds already have one
  (build-nba.js statLevel, 14 days; nhl-shots.js sogLevel, 21 days). A season-long level did better here than 14 days
  (NBA -0.31 vs -0.13; NHL shots -0.17 vs about -0.15), but on 19 live NBA days (12/10-12/29) it made no difference: not changed.
Scope: the stat layer only (NBA minutes projections stay as the walk-forward made them), without NBA's later shape calibration.
"""
import os, sys, json
for k in ("OMP_NUM_THREADS", "VECLIB_MAXIMUM_THREADS", "OPENBLAS_NUM_THREADS"): os.environ[k] = "1"
import numpy as np, pandas as pd
from multiprocessing import Pool
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
SP = sys.argv[1] if len(sys.argv) > 1 else "nba"
DECAY, SGD, LEVEL = (40, 120, 400), (0.003, 0.01, 0.03, 0.1), (5, 20, 60)
ARMS = ["frozen", "monthly", "weekly", "daily"] + [f"decay {h}" for h in DECAY] + [f"sgd {r}" for r in SGD] + [f"level {k}" for k in LEVEL]

if SP == "nba":
    import nba_stats as N
    D, _, _ = N.build(); D = D.sort_values(["date", "gid", "pid"]).reset_index(drop=True)
    X0, Y, OFF = N.X_of(D, "pts"), D.pts.to_numpy(float), D.off.to_numpy(float)
    X0 = X0[:, [i for i in range(X0.shape[1]) if i == 0 or X0[:, i].std() > 0]]
    MIN, MP = D["min"].to_numpy(float), D.mproj.to_numpy(float)
    SD = json.load(open(os.path.join(HERE, "nba_model.json")))["minutes"]["lineup"]["sd"]
    RIDGE = 1e-6
    def disp(b, X, n, w):
        m = np.exp(X @ b + OFF[:n]) * MIN[:n] / np.clip(MP[:n], 1, None)
        q = pd.qcut(m, 20, labels=False, duplicates="drop"); k = q.max() + 1
        W = np.bincount(q, w, k); mm = np.bincount(q, w * m, k) / W; v = np.bincount(q, w * (Y[:n] - m) ** 2, k) / W
        pw, la = np.polyfit(np.log(mm.clip(.02)), np.log(v.clip(.02)), 1); return float(np.exp(la)), float(pw)
    def price(mu, i, d): return N.ladder(mu, MP[i], SD, d[0], d[1], N.RUNGS["pts"])
    def hits(i): return (Y[i][:, None] >= np.array(N.RUNGS["pts"])).astype(float)
else:
    import nhl_sog as H
    D = H.D.sort_values(["date"], kind="stable").reset_index(drop=True)
    X0 = np.column_stack([np.ones(len(D))] + [D[f].to_numpy(float) for f in H.SHIPPED] + [(D.role == "D").to_numpy(float)])
    Y, OFF = D.sog.to_numpy(float), np.zeros(len(D)); RIDGE = 1.0
    def disp(b, X, n, w):
        m = np.exp(np.clip(X @ b, -6, 6)); return max(float(np.average(((Y[:n] - m) ** 2 - m) / np.maximum(m ** 2, 1e-9), weights=w)), 1e-4)
    def price(mu, i, d): return np.column_stack([H.nb_sf(l, mu, d) for l in H.LINES])
    def hits(i): return (Y[i][:, None] > np.array(H.LINES)).astype(float)
DATE = pd.to_datetime(D.date).to_numpy(); SEA = D.season.to_numpy()
NIGHT = pd.factorize(DATE)[0]                                   # sorted by date, so this counts game nights

def fit(X, n, w, b, it=30):
    P = RIDGE * np.eye(X.shape[1]); 
    if SP == "nhl": P[0, 0] = 0
    for _ in range(it):
        mu = np.exp(np.clip(X @ b + OFF[:n], -20, 6))
        step = np.linalg.solve(X.T @ (X * (w * mu)[:, None]) + P, X.T @ (w * (Y[:n] - mu)) - (P @ b if SP == "nhl" else 0)); b = b + step
        if np.abs(step).max() < 1e-7: break
    return b

def season(s):
    i0, i1 = np.flatnonzero(SEA == s)[[0, -1]]; i1 += 1
    m, sd = X0[:i0].mean(0), X0[:i0].std(0); m[0], sd[0] = 0, 1; X = (X0 - m) / sd    # scaled on earlier seasons only
    b0 = np.zeros(X.shape[1]); b0[0] = np.log(Y[:i0].mean()) - OFF[:i0].mean()
    one = np.ones(i1); b0 = fit(X[:i0], i0, one[:i0], b0); d0 = disp(b0, X[:i0], i0, one[:i0])
    st = {a: (b0, d0) for a in ARMS}; out = []; ya = mu_a = 0.0; nights = 0; last = {"monthly": None, "weekly": None}
    for nt in np.unique(NIGHT[i0:i1]):
        i = np.flatnonzero(NIGHT == nt); a0 = i[0]; dt = pd.Timestamp(DATE[a0])        # everything before a0 is an earlier date
        if a0 > i0:
            key = {"monthly": dt.strftime("%Y%m"), "weekly": dt.strftime("%G%V")}
            for a in ("monthly", "weekly"):
                if last[a] is None: last[a] = key[a] if a == "weekly" else first
                if key[a] != last[a]:
                    b = fit(X[:a0], a0, one[:a0], st[a][0]); st[a] = (b, disp(b, X[:a0], a0, one[:a0])); last[a] = key[a]
            b = fit(X[:a0], a0, one[:a0], st["daily"][0]); st["daily"] = (b, disp(b, X[:a0], a0, one[:a0]))
            for h in DECAY:
                w = 0.5 ** ((nt - NIGHT[:a0]) / h); b = fit(X[:a0], a0, w, st[f"decay {h}"][0]); st[f"decay {h}"] = (b, disp(b, X[:a0], a0, w))
        else: first = dt.strftime("%Y%m")
        hit, row = hits(i), {"season": s, "date": dt, "n": len(i)}
        for a in ARMS:
            b, d = st[a]; mu = np.exp(np.clip(X[i] @ b + OFF[i], -20, 6))
            if a.startswith("level") and nights: K = float(a.split()[1]) * mu_a / nights; mu = mu * (ya + K) / (mu_a + K)
            p = np.clip(price(mu, i, d), 1e-6, 1 - 1e-6); row[a] = float(-(hit * np.log(p) + (1 - hit) * np.log(1 - p)).mean(1).sum()); row["mu " + a] = float(mu.sum())
        row["y"] = float(Y[i].sum()); out.append(row)
        mu = np.exp(X[i] @ b0 + OFF[i]); ya += Y[i].sum(); mu_a += mu.sum(); nights += 1
        for r in SGD:
            b, d = st[f"sgd {r}"]; mu = np.exp(np.clip(X[i] @ b + OFF[i], -20, 6)); st[f"sgd {r}"] = (b + r * X[i].T @ (Y[i] - mu) / mu.sum(), d)
    return pd.DataFrame(out)

def report(R):
    seas = sorted(R.season.unique()); R = R.copy()
    for fam in ("decay", "sgd", "level"):
        c = [a for a in ARMS if a.startswith(fam)]; R["picked " + fam] = np.nan
        for s in seas[1:]:
            b = R.loc[R.season < s, c].sum().idxmin(); R.loc[R.season == s, "picked " + fam] = R.loc[R.season == s, b]; print(f"  {s}: {fam} picked on earlier seasons = {b}")
    def line(a, base, q):
        q = q[q[a].notna()]; d = (q[a] - q[base]).to_numpy(); n = q.n.to_numpy(); m = d.sum() / n.sum(); r = d - m * n
        return m * 1000, m / (np.sqrt((r ** 2).sum()) / n.sum() + 1e-15)
    print(f"\n{SP}: {int(R.n.sum()):,} player-games, {len(R)} nights. Log loss x1000 against frozen (minus = better), t by night")
    print(f"{'arm':14s}{'all':>8s}{'t':>7s}{'vs mon':>8s}{'t':>7s}{'last 2':>8s}{'t':>7s}   " + " ".join(f"{str(s)[-5:]:>7s}" for s in seas) + "   first 30 nights / rest")
    R["k"] = R.groupby("season").cumcount()
    for a in ARMS[1:] + ["picked decay", "picked sgd", "picked level"]:
        x, t = line(a, "frozen", R); xm, tm = line(a, "monthly", R) if a != "monthly" else (0, 0); y, u = line(a, "frozen", R[R.season.isin(seas[-2:])])
        by = " ".join(f"{line(a, 'frozen', R[R.season == s])[0]:7.2f}" if R.loc[R.season == s, a].notna().any() else "      -" for s in seas)
        print(f"{a:14s}{x:8.2f}{t:7.1f}{xm:8.2f}{tm:7.1f}{y:8.2f}{u:7.1f}   {by}   {line(a, 'frozen', R[R.k < 30])[0]:6.2f} / {line(a, 'frozen', R[R.k >= 30])[0]:.2f}")
    print("level, actual / projected:", {str(s): {a: round(g.y.sum() / g['mu ' + a].sum(), 3) for a in ("frozen", "monthly", "daily")} for s, g in R.groupby("season")})
    print("frozen log loss by season:", {str(s): round(g.frozen.sum() / g.n.sum(), 5) for s, g in R.groupby("season")})

if __name__ == "__main__":
    ss = sorted(np.unique(SEA)); print(SP, f"{len(D):,} rows", ss)
    with Pool(4) as p: R = pd.concat(p.map(season, ss[1:], chunksize=1), ignore_index=True)
    R.to_pickle(os.path.join(HERE, ".cache", f"refit_speed_{SP}.pkl")); report(R)
