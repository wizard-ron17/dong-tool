"""One engine for the NBA counting-stat boards: points, rebounds, assists, PRA,
steals, blocks, stocks — plus double/triple-doubles built from pts/reb/ast (research).

    python3 research/nba_stats.py            # walk-forward check, then export into nba_model.json
    python3 research/nba_stats.py oos        # walk-forward only: save nba_stats_oos.parquet (the model audit scores it), no export

Every stat is the same shape (nba_points.py found it, round three):
  mu = projected minutes (nba_minutes.py) x his per-minute rate, times the game
     his rate   season to date + 0.5 x last season (fading, see RATE), shrunk 80 minutes (steals / blocks 300) to his
                position family's rate — LAST season's family rate (the build
                can't know this season's; research/nba_parity.mjs). When last
                season was thin (injury), the season before it counts too:
                weight 0.5 x (1 - last season's minutes / 1500), so a full
                season leaves it out (10/28: deviance better on every stat,
                0.7-1.2% on the thin-season players)
     form       his last-10 rate against that rate (shrunk 120 minutes)
     the game   his team's implied points against what tonight's nine would score (SHARE; rebounds, steals and
                blocks: against last season's league mean), the
                opponent's allowance of this stat per game so far (shrunk 10
                games) / last season's league mean, home
  Poisson GLM on log mu, log(projected minutes) as the offset.
  spread: variance given minutes = a x lam^p, fit on the training rows at the
  minutes he actually played; the ladder mixes over minutes N(proj, sd).
Double/triple-double (nba_ddtd.py): pts, reb, ast independent GIVEN minutes
(residual r <= .07), a shared night factor g ~ Gamma(1, v) on all three, and
his own last-40 double-double rate blended in on the logit scale.
"""
import json, sys, os
import numpy as np
import pandas as pd
from scipy.stats import nbinom, gamma as gamma_dist

HERE = os.path.dirname(os.path.abspath(__file__))
PREV2_W, PREV2_FULL = 0.5, 1500
STATS = ["pts", "reb", "ast", "pra", "stl", "blk", "stk"]
# 12/29, both walk-forward on 2021-22..2026-27 and replayed on the live boards of 11/20-12/27:
# RATE: how hard his rate is shrunk (minutes) and how fast last season fades as this season's minutes come in,
#   weight 0.5 x tau / (tau + minutes so far) (nba_rate_tune.py). Steals and blocks got worse with it: they keep 300 / no fade.
# SHARE: tonight's game for points, assists, PRA and threes = the team's implied points over what the nine men with the most
#   projected minutes would score at their own rates over a full 240. The implied total alone fit NEGATIVE: it falls when a star
#   sits, exactly when the men left shoot more, so the two cancelled. It takes the implied total's place for these four.
#   Deviance x1000: points -50 (t -14), PRA -48, assists -7, threes -2; with RATE -63 / -62 / -12 / -9. Rebounds: nothing live.
RATE = {**{st: (80, 600) for st in ("pts", "reb", "ast", "pra", "tpm")}, **{st: (300, None) for st in ("stl", "blk", "stk")}}
SHARE = ("pts", "ast", "pra", "tpm")
SHARE_TOP, SHARE_LR, SHARE_FORM, SHARE_C0, SHARE_CLIP = 9, 1.1, 0.6, 0.0599, 0.35
# LINEUP (12/30): for assists and rebounds, what tonight's top nine usually make between them over a full 240: when the men who
#   pass (or rebound) are out, somebody else does it. {stat: (rate power, form power, center)}. USUAL: his team's own assists per
#   game so far, shrunk 8 games to the center: a team that passes keeps passing. Walk-forward: assists -10.4 (t -14, every season),
#   rebounds -4.6 (t -10). PRA -3 there, nothing live, left out.
LINEUP = {"ast": (1.0, 0.45, 3.25052), "reb": (1.0, 0.27, 3.77974)}
LINEUP_CLIP, USUAL_K, USUAL_C = 0.4, 8, 25.775
HELD = ("stl", "blk", "stk")   # an export keeps these three as they stand in nba_model.json: nothing about them changed, so nothing was re-tested
LAST_FULL = "2025-26"          # exports fit on finished seasons only (the league constants are last season's)
RUNGS = {"pts": [10, 15, 20, 25, 30, 35], "reb": [4, 6, 8, 10, 12, 14], "ast": [2, 4, 6, 8, 10, 12],
         "pra": [15, 20, 25, 30, 35, 40, 45], "stl": [1, 2, 3], "blk": [1, 2, 3], "stk": [1, 2, 3, 4]}
NODES = np.polynomial.hermite_e.hermegauss(9)


def glm_poisson(X, y, off, iters=30):
    b = np.zeros(X.shape[1]); b[0] = np.log(max(y.mean(), 1e-3)) - off.mean()
    for _ in range(iters):
        mu = np.exp(np.clip(X @ b + off, -20, 6))
        b += np.linalg.solve(X.T @ (X * mu[:, None]) + 1e-6 * np.eye(len(b)), X.T @ (y - mu))
    return b


def ll(p, y): p = np.clip(p, 1e-6, 1 - 1e-6); return float(-(y * np.log(p) + (1 - y) * np.log(1 - p)).mean())


def sf_pow(k, lam, a, pw):
    """P(X >= k), NB whose variance is a x lam^p (floored at Poisson)."""
    var = a * np.power(np.clip(lam, 0.02, None), pw)
    alpha = np.clip((var - lam) / np.clip(lam, 0.02, None) ** 2, 1e-4, None); r = 1 / alpha
    return nbinom.sf(k - 1, r, r / (r + lam))


def ladder(mu, mproj, sd, a, pw, rungs, g=1.0):
    x, w = NODES; w = w / w.sum(); out = np.zeros((len(mu), len(rungs)))
    for xi, wi in zip(x, w):
        lam = mu * g * np.clip(mproj + sd * xi, 1, 48) / np.clip(mproj, 1, None)
        out += wi * np.column_stack([sf_pow(k, lam, a, pw) for k in rungs])
    return out


def build(through=None):
    """through: the last season to read (an export passes LAST_FULL, so a season in progress never becomes "last season")."""
    D = pd.read_parquet(os.path.join(HERE, "nba_minutes.parquet"))
    if through: D = D[D.season <= through]
    D = D.sort_values(["pid", "date", "gid"]).reset_index(drop=True)
    for c in ("pts", "reb", "ast", "stl", "blk", "min"): D[c] = D[c].astype(float).fillna(0)
    D["pra"] = D.pts + D.reb + D.ast; D["stk"] = D.stl + D.blk
    D["fam"] = D.fam.fillna("?")
    ss = sorted(D.season.unique()); nxt = {s: ss[i + 1] for i, s in enumerate(ss[:-1])}; nxt2 = {s: ss[i + 2] for i, s in enumerate(ss[:-2])}
    g = D.groupby(["pid", "season"])
    D["s_min"] = g["min"].cumsum() - D["min"]
    pm = D.groupby(["pid", "season"])["min"].sum().reset_index()
    D = D.merge(pm.assign(season=pm.season.map(nxt)).dropna().rename(columns={"min": "p_min"}), on=["pid", "season"], how="left").fillna({"p_min": 0})
    D = D.merge(pm.assign(season=pm.season.map(nxt2)).dropna().rename(columns={"min": "q_min"}), on=["pid", "season"], how="left").fillna({"q_min": 0})
    D["k2"] = PREV2_W * (1 - D.p_min / PREV2_FULL).clip(0, 1)              # the season before last, when last was thin
    D["implied"] = D.total / 2 - D.spread / 2
    imp_s = D.groupby("season").implied.mean(); D["limp"] = np.log((D.implied / D.season.map(imp_s.shift(1).fillna(imp_s))).fillna(1.0).clip(0.6, 1.4))
    D["home"] = D.home.astype(float)
    TG = pd.read_parquet(os.path.join(HERE, "nba_team_games.parquet"))   # every played row, as the build counts
    if through: TG = TG[TG.season <= through]
    league = {"implied": float(D[D.season == ss[-1]].implied.mean()), "fam_rate": {}, "allowed": {}}
    for st in dict.fromkeys(["pts", *STATS]):                              # points always: the share term is built from it
        D[f"s_{st}"] = g[st].cumsum() - D[st]
        pt = D.groupby(["pid", "season"])[st].sum().reset_index()
        D = D.merge(pt.assign(season=pt.season.map(nxt)).dropna().rename(columns={st: f"p_{st}"}), on=["pid", "season"], how="left").fillna({f"p_{st}": 0})
        D = D.merge(pt.assign(season=pt.season.map(nxt2)).dropna().rename(columns={st: f"q_{st}"}), on=["pid", "season"], how="left").fillna({f"q_{st}": 0})
        fr = D.groupby(["season", "fam"]).apply(lambda d, st=st: d[st].sum() / d["min"].sum(), include_groups=False).rename(f"fr_{st}").reset_index()
        league["fam_rate"][st] = {k: float(v) for k, v in fr[fr.season == ss[-1]].set_index("fam")[f"fr_{st}"].items()}
        frp = fr.assign(season=fr.season.map(nxt)).dropna()
        fr = pd.concat([frp, fr[fr.season == ss[0]]]).drop_duplicates(["season", "fam"])
        D = D.merge(fr, on=["season", "fam"], how="left")
        k, tau = RATE[st]; w = 0.5 * (tau / (tau + D.s_min) if tau else 1.0)
        D[f"rate_{st}"] = (D[f"s_{st}"] + w * D[f"p_{st}"] + D.k2 * D[f"q_{st}"] + k * D[f"fr_{st}"]) / (D.s_min + w * D.p_min + D.k2 * D.q_min + k)
        rs = D.groupby("pid")[st].transform(lambda x: x.shift(1).rolling(10, min_periods=1).sum()).fillna(0)
        rm = D.groupby("pid")["min"].transform(lambda x: x.shift(1).rolling(10, min_periods=1).sum()).fillna(0)
        D[f"r10_{st}"] = np.log(((rs + 120 * D[f"rate_{st}"]) / (rm + 120)).clip(1e-3)) - np.log(D[f"rate_{st}"].clip(1e-3))
        tg = TG.assign(pra=TG.pts + TG.reb + TG.ast, stk=TG.stl + TG.blk)[["gid", "team", "opp", "date", "season", st]].sort_values("date")
        n = tg.groupby(["season", "opp"]).cumcount()
        allowed = tg.groupby(["season", "opp"])[st].transform(lambda x: x.shift(1).expanding().mean())
        al = tg.groupby("season")[st].mean(); lg = tg.season.map(al.shift(1).fillna(al))
        league["allowed"][st] = float(al.loc[ss[-1]])
        tg[f"opp_{st}"] = ((allowed.fillna(lg) * n + 10 * lg) / (n + 10)) / lg
        D = D.merge(tg[["gid", "team", f"opp_{st}"]], on=["gid", "team"], how="left")
    D = D[D.mproj.notna() & (D.mproj > 3)].copy()
    D["off"] = np.log(D.mproj.clip(1))
    top = D.groupby(["gid", "team"]).mproj.rank(ascending=False, method="first") <= SHARE_TOP
    own = D.mproj * np.exp(SHARE_LR * np.log(D.rate_pts.clip(1e-4)) + SHARE_FORM * D.r10_pts); tk = [D.gid, D.team]
    D["share"] = (np.log(D.implied * (D.mproj * top).groupby(tk).transform("sum") / 240 / (own * top).groupby(tk).transform("sum")) - SHARE_C0).clip(-SHARE_CLIP, SHARE_CLIP).fillna(0)
    for st, (a, f, c0) in LINEUP.items():
        if st not in STATS: continue
        make = D.mproj * np.exp(a * np.log(D[f"rate_{st}"].clip(1e-4)) + f * D[f"r10_{st}"])
        D[f"lineup_{st}"] = (-np.log((make * top).groupby(tk).transform("sum") * 240 / (D.mproj * top).groupby(tk).transform("sum")) + c0).clip(-LINEUP_CLIP, LINEUP_CLIP).fillna(0)
    tg = TG[["gid", "team", "date", "season", "ast"]].sort_values("date"); gg = tg.groupby(["season", "team"]).ast; n = gg.cumcount()
    tg["usual"] = np.log((gg.cumsum() - tg.ast + USUAL_K * USUAL_C) / (n + USUAL_K) / USUAL_C)
    D = D.merge(tg[["gid", "team", "usual"]], on=["gid", "team"], how="left").fillna({"usual": 0})
    D["early"] = np.exp(-D.n_prior.fillna(0) / 3)                       # 1 in his first game of the season, ~0 by the tenth
    cats = D[["pts", "reb", "ast", "stl", "blk"]] >= 10
    D["dd"] = (cats.sum(axis=1) >= 2).astype(float); D["td"] = (cats.sum(axis=1) >= 3).astype(float)
    D = D.sort_values(["pid", "date", "gid"])
    for c in ("dd", "td"):
        base = D.groupby("season")[c].transform("mean"); nn = D.groupby("pid").cumcount().clip(upper=40)
        l = D.groupby("pid")[c].transform(lambda s: s.shift(1).rolling(40, min_periods=1).mean()).fillna(0)
        D[f"l40_{c}"] = (l * nn + 10 * base) / (nn + 10)
    return D, league, ss


def X_of(d, st):
    """COLS below. A stat has the share term or the implied total, never both: the other column is zeros (its coefficient stays 0)."""
    sh = st in SHARE
    return np.column_stack([np.ones(len(d)), np.log(d[f"rate_{st}"].clip(1e-4)), d[f"r10_{st}"], d.limp * (not sh),
                            np.log(d[f"opp_{st}"].fillna(1).clip(0.7, 1.3)), d.home, d.early, d[f"r10_{st}"] * d.early, d.share * sh,
                            d[f"lineup_{st}"] if st in LINEUP else np.zeros(len(d)), d.usual * (st == "ast")]).astype(float)


COLS = ["const", "lrate", "r10", "limp", "lopp", "home", "early", "r10_x_early", "share", "lineup", "usual"]


def fit_stat(tr, st):
    X = X_of(tr, st); b = glm_poisson(X, tr[st].values, tr.off.values)
    mu_act = np.exp(X @ b + tr.off.values) * (tr["min"].values / tr.mproj.values.clip(1))   # at the minutes he played
    bins = pd.qcut(mu_act, 20, labels=False, duplicates="drop")
    bv = pd.DataFrame({"m": mu_act, "v": (tr[st].values - mu_act) ** 2, "b": bins}).groupby("b").mean()
    pw, la = np.polyfit(np.log(bv.m.clip(0.02)), np.log(bv.v.clip(0.02)), 1)
    return b, float(np.exp(la)), float(pw)


def main():
    D, league, _ = build()
    ss = sorted(D.season.unique())                          # seasons with a walk-forward minutes projection
    ss = [ss[0]] + ss                                       # so ss[2:] scores from the second of them
    SD = json.load(open(os.path.join(HERE, "nba_model.json")))["minutes"]["lineup"]["sd"]
    print(f"{len(D):,} player-games · walk-forward {ss[2]}..{ss[-1]} · minutes spread {SD:.2f}\n")
    res, ddrows = {st: [] for st in STATS}, []
    for s in ss[2:]:
        tr, te = D[D.season < s], D[D.season == s].copy()
        fits = {st: fit_stat(tr, st) for st in STATS}
        for st in STATS:
            b, a, pw = fits[st]; mu = np.exp(X_of(te, st) @ b + te.off.values)
            L = ladder(mu, te.mproj.values, SD, a, pw, RUNGS[st])
            res[st].append((te[st].values, L, te.pid.values))
            te[f"mu_{st}"] = mu
        # double / triple-double: pts, reb, ast independent given minutes, a shared night factor, his own rate
        def dd_price(d, v):
            x, w = NODES; w = w / w.sum()
            gs, gw = (gamma_dist.ppf((np.arange(7) + 0.5) / 7, 1 / v, scale=v), np.full(7, 1 / 7)) if v > 0 else (np.array([1.0]), np.array([1.0]))
            pdd = np.zeros(len(d)); ptd = np.zeros(len(d))
            for xi, wi in zip(x, w):
                sc = np.clip(d.mproj.values + SD * xi, 1, 48) / np.clip(d.mproj.values, 1, None)
                for gi, gwi in zip(gs, gw):
                    p = [sf_pow(10, d[f"mu_{st}"].values * sc * gi, fits[st][1], fits[st][2]) for st in ("pts", "reb", "ast")]
                    pdd += wi * gwi * (p[0] * p[1] + p[0] * p[2] + p[1] * p[2] - 2 * p[0] * p[1] * p[2]); ptd += wi * gwi * p[0] * p[1] * p[2]
            return pdd, ptd
        smp = tr.sample(min(30000, len(tr)), random_state=2).copy()
        for st in ("pts", "reb", "ast"): smp[f"mu_{st}"] = np.exp(X_of(smp, st) @ fits[st][0] + smp.off.values)
        v = min((ll(dd_price(smp, v)[0], smp.dd.values) + ll(dd_price(smp, v)[1], smp.td.values), v) for v in (0.0, 0.02, 0.04, 0.06))[1]
        te["p_dd"], te["p_td"] = dd_price(te, v); te["v"] = v
        ddrows.append(te[["season", "pid", "dd", "td", "p_dd", "p_td", "l40_dd", "l40_td", "v"]])
    print(f"{'stat':5s} rungs → log loss (model / his last-20 hit rate)")
    for st in STATS:
        Y = np.concatenate([y for y, _, _ in res[st]]); L = np.vstack([l for _, l, _ in res[st]]); P = np.concatenate([p for _, _, p in res[st]])
        cells = []
        for j, k in enumerate(RUNGS[st]):
            y = (Y >= k).astype(float)
            h = pd.Series(y).groupby(P).transform(lambda s: s.shift(1).rolling(20, min_periods=1).mean()).fillna(y.mean()).values
            cells.append(f"{k}+ {ll(L[:, j], y):.4f}/{ll(h, y):.4f}")
        print(f"{st:5s} " + "  ".join(cells))
    R = pd.concat(ddrows); lgt = lambda x: np.log(np.clip(x, 1e-6, 1 - 1e-6) / (1 - np.clip(x, 1e-6, 1 - 1e-6)))
    blend, DDOUT = {}, {"dd": [], "td": []}
    for c in ("dd", "td"):
        # his own rate blended on the logit scale — fit on earlier seasons, scored on the next
        out = []
        for s in sorted(R.season.unique())[1:]:
            tr, te = R[R.season < s], R[R.season == s]
            X = np.column_stack([np.ones(len(tr)), lgt(tr[f"p_{c}"]), lgt(tr[f"l40_{c}"])]); bb = np.array([0, 1.0, 0]); yy = tr[c].values
            for _ in range(40):
                q = 1 / (1 + np.exp(-X @ bb)); W = q * (1 - q); bb += np.linalg.solve(X.T @ (X * W[:, None]) + 1e-8 * np.eye(3), X.T @ (yy - q))
            out.append((te[c].values, 1 / (1 + np.exp(-(bb[0] + bb[1] * lgt(te[f"p_{c}"]) + bb[2] * lgt(te[f"l40_{c}"])))), te[f"l40_{c}"].values, te[f"p_{c}"].values, s))
            DDOUT[c].append(out[-1])
            blend[c] = [float(x) for x in bb]
        y = np.concatenate([o[0] for o in out]); pb = np.concatenate([o[1] for o in out]); pl = np.concatenate([o[2] for o in out]); pm = np.concatenate([o[3] for o in out])
        top = np.argsort(-pb)[:2000]
        print(f"\n{c}: log loss his last-40 {ll(pl, y):.5f} · model {ll(pm, y):.5f} · blended {ll(pb, y):.5f} · top 2,000 priced {pb[top].mean():.3f} hit {y[top].mean():.3f}")

    if ONLY_OOS:
        # Keep the diagnostic export opt-in; normal model builds should not write extra artifacts.
        oos = []
        for st in STATS:
            for (y, L, _), s in zip(res[st], ss[2:]):
                for j, k in enumerate(RUNGS[st]):
                    oos.append(pd.DataFrame({"season": s, "stat": st, "rung": k, "p": L[:, j], "y": (y >= k).astype(float)}))
        O = pd.concat(oos, ignore_index=True)
        O.to_parquet(os.path.join(HERE, "nba_stats_oos.parquet"))
        DD = pd.concat([pd.DataFrame({"season": o[4], "stat": c, "rung": 1, "p": o[1], "y": o[0].astype(float)}) for c, outs in DDOUT.items() for o in outs], ignore_index=True)
        DD.to_parquet(os.path.join(HERE, "nba_stats_dd_oos.parquet"))
        print(f"\nsaved nba_stats_oos.parquet ({len(O):,} rows) and nba_stats_dd_oos.parquet ({len(DD):,})")
        return

    # export: every stat fit on all finished seasons
    D, league, _ = build(LAST_FULL); fits = {st: fit_stat(D, st) for st in STATS}
    M = json.load(open(os.path.join(HERE, "nba_model.json")))
    held = {st: {**M["stats"]["models"][st], "coef": (M["stats"]["models"][st]["coef"] + [0.0] * len(COLS))[:len(COLS)]} for st in HELD}
    M["stats"] = {
        "note": "research/nba_stats.py — mu = projected minutes x his rate x the game (Poisson GLM, log(minutes) offset); variance given minutes = a x lam^p; ladder mixed over minutes.",
        "cols": COLS, "prev_weight": 0.5, "form_k": 120, "rate": {st: {"k": RATE[st][0], "fade": RATE[st][1]} for st in STATS},
        "share": {"stats": [st for st in SHARE if st in STATS], "top": SHARE_TOP, "lrate": SHARE_LR, "form": SHARE_FORM, "c0": SHARE_C0, "clip": SHARE_CLIP},
        "lineup": {**{st: {"lrate": a, "form": f, "c0": c0} for st, (a, f, c0) in LINEUP.items()}, "clip": LINEUP_CLIP, "usual_k": USUAL_K, "usual_c": USUAL_C},
        "prev2_weight": PREV2_W, "prev2_full": PREV2_FULL,
        "opp_shrink_games": 10, "clip": {"imp": [0.6, 1.4], "opp": [0.7, 1.3]},
        "models": {st: {"coef": [float(x) for x in fits[st][0]], "a": fits[st][1], "p": fits[st][2], "rungs": RUNGS[st]} for st in STATS if st not in HELD} | held,
        "league": league,
        "dd": {"v": float(R.v.iloc[-1]), "g_nodes": [float(x) for x in (gamma_dist.ppf((np.arange(7) + 0.5) / 7, 1 / R.v.iloc[-1], scale=R.v.iloc[-1]) if R.v.iloc[-1] > 0 else [1.0])], "blend_dd": blend["dd"], "blend_td": blend["td"], "l40_prior": 10,
               "base_dd": float(D[D.season == LAST_FULL].dd.mean()), "base_td": float(D[D.season == LAST_FULL].td.mean())},
    }
    json.dump(M, open(os.path.join(HERE, "nba_model.json"), "w"), indent=1)
    print("\nexported stats models:", {st: (round(fits[st][1], 2), round(fits[st][2], 2)) for st in STATS}, "dd", M["stats"]["dd"])


ONLY_OOS = len(sys.argv) > 1 and sys.argv[1] == "oos"
if __name__ == "__main__":
    main()
