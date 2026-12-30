"""NBA per-minute rate: tune what nba_stats.py set by hand (12/09, Ron: "lets go 1-3 and this").

    python3 research/nba_rate_tune.py

Why: on the fair archive (11/16-12/08) the market's lean against our NBA points / reb / ast / PRA / threes fairs is a stable
per-player trait (split-half r .65-.80) and the market wins it. The rate in statRate is season + 0.5 x last season,
shrunk 300 minutes to his position family's rate, and 0.5 / 300 were never tuned. Alex Sarr: 13.9 pts / 36 this season,
21.6 last; after 22 games last season still outweighs this one.

Each variant rebuilds rate_<st> and r10_<st> exactly as nba_stats.build(), refits the Poisson GLM on earlier seasons and
scores the next (walk-forward). Metric: mean Poisson deviance of the count at his projected minutes, x1000, vs the base.
SHIPPED 12/29 (80 minutes, fade 600) with the team share, nba_stats.RATE / SHARE. The base below is still the old .5 / 300, now with the share term beside it.
Variants:
  pw / k        last season's weight, and the shrink in minutes
  fade          last season's weight fading as this season's minutes come in: pw x tau / (tau + s_min)
  usage k       the shrink scaled by his usage (last season's (fga + .44 fta + to) / min) vs the league: k x (u_lg / u)^g
  type          shrink toward his TYPE's rate (k-means on last season's per-minute box-score profile, 12 types) instead of
                his position family's; GMG types are shot-mix (play-by-play), this is the box-score version we can backfill
"""
import os, sys, json
import numpy as np, pandas as pd
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import nba_stats as NS

STATS = ["pts", "reb", "ast", "pra"]
PROFILE = ["fga", "tpa", "fta", "ast", "oreb", "dreb", "to", "stl", "blk", "pts"]


def kmeans(X, k, seed=0, it=60):
    rng = np.random.default_rng(seed); C = X[rng.choice(len(X), k, replace=False)]
    for _ in range(it):
        lab = ((X[:, None, :] - C[None]) ** 2).sum(-1).argmin(1)
        C2 = np.array([X[lab == j].mean(0) if (lab == j).any() else C[j] for j in range(k)])
        if np.allclose(C, C2): break
        C = C2
    return lab, C


def types_by_season(D, k=12, min_min=500):
    """each player-season's type from THAT season's per-minute profile (used the next season: no peeking)"""
    S = D.groupby(["pid", "season"])[PROFILE + ["min"]].sum().reset_index()
    S = S[S["min"] >= min_min].copy()
    out = []
    for s, G in S.groupby("season"):
        F = G[PROFILE].values / G["min"].values[:, None]
        F = np.column_stack([F, G.tpa.values / np.maximum(G.fga.values, 1)])          # three-point share of shots
        Z = (F - F.mean(0)) / F.std(0)
        lab, _ = kmeans(Z, k, seed=1)
        out.append(pd.DataFrame({"pid": G.pid.values, "season": s, "typ": lab}))
    T = pd.concat(out)
    ss = sorted(D.season.unique()); nxt = {s: ss[i + 1] for i, s in enumerate(ss[:-1])}
    T["season"] = T.season.map(nxt); return T.dropna()


def main():
    D, league, ss = NS.build()
    print(f"{len(D):,} rows, seasons {ss[0]}..{ss[-1]}")
    # usage last season, and the league's
    U = D.groupby(["pid", "season"])[["fga", "fta", "to", "min"]].sum().reset_index()
    U["u"] = (U.fga + 0.44 * U.fta + U.to) / U["min"].clip(1)
    nxt = {s: ss[i + 1] for i, s in enumerate(ss[:-1])}
    Up = U[U["min"] >= 300].assign(season=U.season.map(nxt)).dropna()[["pid", "season", "u"]]
    D = D.merge(Up, on=["pid", "season"], how="left")
    ulg = float(U[U["min"] >= 300].u.median()); D["urel"] = (ulg / D.u).clip(0.4, 2.5).fillna(1.0)
    # types: last season's, and each type's per-minute rate in the season before (what the build could know)
    T = types_by_season(D); D = D.merge(T, on=["pid", "season"], how="left")
    prof = D.merge(T.rename(columns={"typ": "t_prev"}), on=["pid", "season"], how="left")
    for st in STATS:
        # the type's rate = pooled over the players typed that way, in the season their type came from (last season)
        tr_ = D.dropna(subset=["typ"]).groupby(["season", "typ"]).apply(lambda d, st=st: d[f"p_{st}"].sum() / max(d["p_min"].sum(), 1), include_groups=False)
        D = D.merge(tr_.rename(f"tr_{st}").reset_index(), on=["season", "typ"], how="left")
        D[f"tr_{st}"] = D[f"tr_{st}"].fillna(D[f"fr_{st}"])
    rook = D.p_min < 1
    print(f"typed rows {D.typ.notna().mean():.0%}; rookie rows (no last season) {rook.mean():.0%}")

    def rates(D, st, pw=0.5, k=300, tau=None, g=0.0, target="fam", k_rook=None):
        w = pw * (tau / (tau + D.s_min) if tau else 1.0)
        kk = k * (D.urel ** g if g else 1.0)
        if k_rook is not None: kk = np.where(D.p_min < 1, k_rook, kk)
        tgt = D[f"tr_{st}"] if target == "type" else D[f"fr_{st}"]
        return (D[f"s_{st}"] + w * D[f"p_{st}"] + D.k2 * D[f"q_{st}"] + kk * tgt) / (D.s_min + w * D.p_min + D.k2 * D.q_min + kk)

    def score(D, st, rate):
        E = D[["pid", "date", "gid", "season", st, "min", "limp", "share", "usual", *([f"lineup_{st}"] if st in NS.LINEUP else []), "home", "early", "off", "mproj", f"opp_{st}"]].copy()
        E[f"rate_{st}"] = rate
        rs = E.groupby("pid")[st].transform(lambda x: x.shift(1).rolling(10, min_periods=1).sum()).fillna(0)
        rm = E.groupby("pid")["min"].transform(lambda x: x.shift(1).rolling(10, min_periods=1).sum()).fillna(0)
        E[f"r10_{st}"] = np.log(((rs + 120 * E[f"rate_{st}"]) / (rm + 120)).clip(1e-3)) - np.log(E[f"rate_{st}"].clip(1e-3))
        dev, devr, n = [], [], 0
        for s in ss[2:]:
            tr, te = E[E.season < s], E[E.season == s]
            if len(tr) < 1000 or len(te) < 100: continue
            b = NS.glm_poisson(NS.X_of(tr, st), tr[st].values, tr.off.values)
            mu = np.exp(NS.X_of(te, st) @ b + te.off.values); y = te[st].values
            d = 2 * (np.where(y > 0, y * np.log(np.maximum(y, 1e-9) / mu), 0) - (y - mu))
            dev.append(d); devr.append(d[(te.index.isin(D.index[rook]))] if False else d[D.loc[te.index, "p_min"].values < 1])
        a = np.concatenate(dev); r = np.concatenate(devr)
        recent = np.concatenate(dev[-3:])
        return a, r, recent

    V = [("base pw .5 k 300", {}),
         ("k 100 fade 600", {"k": 100, "tau": 600}),
         ("k 80 fade 600", {"k": 80, "tau": 600}), ("k 60 fade 600", {"k": 60, "tau": 600}),
         ("k 80 fade 400", {"k": 80, "tau": 400}), ("k 80 fade 900", {"k": 80, "tau": 900}),
         ("k 80 pw .7 fade 600", {"k": 80, "pw": 0.7, "tau": 600}), ("k 80 pw .35 fade 900", {"k": 80, "pw": 0.35, "tau": 900}),
         ("k 80 fade 600 rookie 40", {"k": 80, "tau": 600, "k_rook": 40}), ("k 80 fade 600 rookie 60", {"k": 80, "tau": 600, "k_rook": 60})]
    res = {}
    pid_recent = None
    for st in STATS:
        base = None
        print(f"\n{st}: walk-forward Poisson deviance x1000 vs base (negative = better): all seasons / rookies / last 3 (se by player)")
        for name, kw in V:
            a, r, rc = score(D, st, rates(D, st, **kw))
            if base is None:
                base = (a, r, rc)
                Eidx = D.index[D.season.isin(sorted(D.season.unique())[-3:])]
            dr = rc - base[2]
            # cluster SE of the last-3 difference by player
            g = pd.Series(dr).groupby(D.loc[Eidx, "pid"].values[:len(dr)] if len(Eidx) == len(dr) else np.arange(len(dr)) // 50).sum()
            se = g.std() * np.sqrt(len(g)) / len(dr)
            res.setdefault(name, {})[st] = ((a.mean() - base[0].mean()) * 1000, (r.mean() - base[1].mean()) * 1000, dr.mean() * 1000, se * 1000)
            print(f"  {name:24s} {(a.mean() - base[0].mean()) * 1000:+7.2f}  {(r.mean() - base[1].mean()) * 1000:+7.2f}  {dr.mean() * 1000:+7.2f} (se {se * 1000:.2f})" + (f"   (base {a.mean():.4f} / {r.mean():.4f} / {rc.mean():.4f})" if name.startswith("base") else ""))
    json.dump(res, open(os.path.join(HERE, "nba_rate_tune.json"), "w"), indent=1)


if __name__ == "__main__":
    main()
