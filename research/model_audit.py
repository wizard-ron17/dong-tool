"""One scorecard for every model that prices a market — NHL, NFL, NBA and MLB.

Each model is re-run exactly as it ships, walk-forward (every season predicted
by a model fitted only on the seasons before it), and scored on the SAME
metrics at a headline line books actually hang:

  AUC        ranking: how often a hit is priced above a miss (0.5 = coin flip)
  skill      1 - logloss / logloss(base rate): information over guessing the
             average (0 = none). Unlike raw log loss or Brier, this is
             comparable across markets with different base rates.
  ECE        calibration: mean |priced - actual| across price deciles, in
             percentage points
  top10      hit rate of the top tenth of the board, and its lift over base

MLB is scored from the site's own LIVE graded history (mlb/data.json), since
its research data isn't on disk; its models publish a score, not a probability,
so it gets ranking metrics only where that's all there is.

    python3 research/model_audit.py            # -> research/model_audit.json + a table
    python3 research/model_audit.py nba        # just NBA, merged into the existing json
    NHL_CACHE=research/.cache/nhl python3 research/model_audit.py nhl-goals
    python3 research/model_audit.py nfl-receptions
"""
import json, os, sys, traceback
import numpy as np
import pandas as pd
from scipy.stats import poisson, binom

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
_ARGV = list(sys.argv); sys.argv = sys.argv[:1]
RESULTS = []


def auc(p, y):
    p, y = np.asarray(p, float), np.asarray(y, float)
    o = np.argsort(p, kind="mergesort"); r = np.empty(len(p)); r[o] = np.arange(1, len(p) + 1)
    # average ranks on ties
    s = pd.Series(p).rank(method="average").to_numpy()
    n1 = y.sum(); n0 = len(y) - n1
    return float((s[y == 1].sum() - n1 * (n1 + 1) / 2) / (n1 * n0)) if n1 and n0 else float("nan")


def score(sport, market, line, p, y, n_seasons, note="", tool=""):
    p = np.clip(np.asarray(p, float), 1e-6, 1 - 1e-6); y = np.asarray(y, float)
    base = y.mean()
    ll = float(-(y * np.log(p) + (1 - y) * np.log(1 - p)).mean())
    llb = float(-(base * np.log(base) + (1 - base) * np.log(1 - base)))
    q = pd.qcut(pd.Series(p).rank(method="first"), 10, labels=False)
    t = pd.DataFrame({"p": p, "y": y, "q": q}).groupby("q").agg(p=("p", "mean"), y=("y", "mean"), n=("p", "size"))
    ece = float(np.average((t.p - t.y).abs(), weights=t.n))
    r = dict(sport=sport, market=market, line=line, tool=tool, n=int(len(y)), seasons=n_seasons, base=float(base),
             auc=auc(p, y), skill=float(1 - ll / llb), brier_skill=float(1 - ((p - y) ** 2).mean() / (base * (1 - base))),
             ece=ece * 100, top10=float(t.y.iloc[-1]), top10_priced=float(t.p.iloc[-1]), lift=float(t.y.iloc[-1] / base),
             bottom10=float(t.y.iloc[0]), note=note)
    RESULTS.append(r)
    print(f"  {sport} {market:28s} n {r['n']:>7,}  AUC {r['auc']:.3f}  skill {r['skill'] * 100:5.1f}%  ECE {r['ece']:.2f}pp  "
          f"top10 {r['top10'] * 100:4.1f}% (x{r['lift']:.2f})  base {base * 100:4.1f}%", flush=True)


def guard(name, fn):
    try:
        fn()
    except Exception as e:
        print(f"  !! {name} failed: {e}", flush=True)
        traceback.print_exc(limit=2)


def merge_report():
    """Replace only the report rows emitted by a targeted audit command."""
    path = os.path.join(HERE, "model_audit.json")
    existing = json.load(open(path))
    replace = {(r["sport"], r["market"]): r for r in RESULTS}
    merged = [replace.pop((r["sport"], r["market"]), r) for r in existing]
    merged.extend(replace.values())
    json.dump(merged, open(path, "w"), indent=1, default=float)
    print(f"\nupdated {path} — {len(RESULTS)} audit rows")


# ── NHL ─────────────────────────────────────────────────────────────────────
def nhl_goals():
    import nhl_goal_types as T, nhl_goals as G, nhl_goal_cal as C
    from nhl_goals import isotonic_fit
    F = T.seq_flags(); games = F[F.pid < 0]; F = F[F.pid > 0]
    O = T.oos_anytime().merge(F, on=["season", "date", "pid"], how="left")
    for c in ("first", "last", "p1"): O[c] = O[c].fillna(0)
    have = set(zip(games.season, games.date)); O = O[[(s, d) in have for s, d in zip(O.season, O.date)]].copy()
    O["mu"] = -np.log(1 - O.p_any); ns = O.season.nunique()
    score("NHL", "Anytime goal", "1+", O.p_any, O.scored, ns, tool="Picks")
    _, calibrated = C.walkforward()
    for key, market, line in (("p2", "2+ goals", "2+"), ("p3", "Hat trick", "3+"),
                              ("first", "First goal", "1st"), ("last", "Last goal", "last"), ("p1", "1st-period goal", "1+ in P1")):
        item = calibrated[key]
        note = ("top-decile scale with a 50-hit prior fit on earlier seasons" if key == "p3"
            else "logistic calibration fit on earlier seasons")
        score("NHL", market, line, item["calibrated_prices"], item["outcomes"], item["test_seasons"],
              tool="Picks", note=note)
    O["game"] = O.groupby(["season", "date"]).ngroup().astype(str) + "|" + O[["team", "opp"]].apply(lambda r: "|".join(sorted(r)), axis=1)
    M = O.groupby("game").mu.transform("sum"); pf = O.mu / M * (1 - np.exp(-M))
    # PP goal: its own model, nested isotonic
    D = G.D
    for c, off in T.PP_LOG.items(): D["log_" + c] = np.log(D[c].clip(lower=0) + off)
    seasons = sorted(D.season.unique()); P, Y, prev = [], [], []
    for s in seasons[1:]:
        tr, te = D[D.season < s], D[D.season == s]
        mu, *_ = G.fit_mu(tr, te, T.PP_FEATS, "ppg"); p = 1 - np.exp(-mu); y = (te.ppg > 0).to_numpy(float)
        if prev:
            kx, ky = isotonic_fit(np.concatenate([a for a, _ in prev]), np.concatenate([b for _, b in prev]))
            prev.append((p, y)); p = np.clip(np.interp(p, kx, ky), 1e-5, 0.9)
        else: prev.append((p, y))
        P.append(p); Y.append(y)
    score("NHL", "PP goal", "1+", np.concatenate(P), np.concatenate(Y), len(P), tool="Picks")


def nhl_sog():
    import nhl_sog as S
    from nhl_sog import poisson_irls, nb_dispersion, nb_sf
    D = S.D; P, Y = [], []
    for s in sorted(D.season.unique())[1:]:
        tr, te = D[D.season < s], D[D.season == s]
        ref = {f: (tr[f].mean(), tr[f].std() or 1.0) for f in S.SHIPPED}
        b = poisson_irls(S.design(tr, S.SHIPPED, ref), tr.sog.to_numpy(float))
        mu = np.exp(np.clip(S.design(te, S.SHIPPED, ref) @ b, -6, 6))
        a = nb_dispersion(tr.sog.to_numpy(float), np.exp(np.clip(S.design(tr, S.SHIPPED, ref) @ b, -6, 6)))
        P.append(nb_sf(2.5, mu, a)); Y.append((te.sog > 2.5).to_numpy(float))
    score("NHL", "Shots on goal", "o2.5", np.concatenate(P), np.concatenate(Y), len(P), tool="Shots")


def nhl_saves():
    import nhl_saves as S
    P, Y, PG, YG = [], [], [], []
    import nhl_saves_cal as C
    for s in S.SEASONS[1:]:
        tr, te = S.D[S.D.season < s], S.D[S.D.season == s]
        m = S.sv_fit(tr); mu = m["mu_of"](te)
        P.append(S.sv_sf(24.5, mu, m)); Y.append((te.sv > 24.5).to_numpy(float))
        b, ref = S.fit(tr, S.GA_SHIPPED, "ga"); k = C.nested_k(tr, S.GA_SHIPPED, "ga", 1.0); mbar = tr.ga.mean()
        mg = mbar + k * (S.predict(te, b, ref, S.GA_SHIPPED) - mbar)
        mg_tr = mbar + k * (S.predict(tr, b, ref, S.GA_SHIPPED) - mbar)
        d = S.ga_disp(tr.ga.to_numpy(float), mg_tr)
        PG.append(S.ga_sf(2.5, mg, d, "binom")); YG.append((te.ga > 2.5).to_numpy(float))
    score("NHL", "Saves", "o24.5", np.concatenate(P), np.concatenate(Y), len(P), tool="Saves")
    score("NHL", "Goals allowed", "o2.5", np.concatenate(PG), np.concatenate(YG), len(PG), tool="Goals Allowed")


def nhl_points():
    import nhl_points as N
    from nhl_goals import isotonic_fit
    for key, lab in (("pts", "Points"), ("a", "Assists"), ("ppp", "PP points")):
        r = N.walk(key, N.SHIPPED[key])
        mu, y = r["mu"], r["y"]
        p = 1 - np.exp(-mu)
        if key == "ppp":   # nested isotonic, as it ships
            n_s = [len(N.D[N.D.season == s]) for s in N.SEASONS[1:]]
            cuts = np.cumsum([0] + n_s); out = [p[:cuts[1]]]
            for i in range(1, len(n_s)):
                kx, ky = isotonic_fit(p[:cuts[i]], (y[:cuts[i]] > 0).astype(float))
                out.append(np.clip(np.interp(p[cuts[i]:cuts[i + 1]], kx, ky), 1e-5, 0.97))
            p = np.concatenate(out)
        score("NHL", lab, "o0.5", p, y > 0.5, len(N.SEASONS) - 1, tool="Points")
        if key == "pts":
            score("NHL", "Points 2+", "o1.5", 1 - np.exp(-mu) * (1 + mu), y > 1.5, len(N.SEASONS) - 1, tool="Points")


# ── NFL ─────────────────────────────────────────────────────────────────────
def nfl_td():
    o = pd.read_parquet(os.path.join(HERE, "oos_preds.parquet"))
    score("NFL", "Anytime TD", "1+", o.p, o.y, o.season.nunique(), tool="Picks",
          note="saved walk-forward predictions of the shipped model (oos_preds.parquet)")


def nfl_passing():
    import passing_export as PE
    from passing_td import fit_poisson, pois_at_least, SEASONS
    df = pd.read_parquet(os.path.join(HERE, "passing_td.parquet"))
    mu_, sd_ = df[PE.FEATS].mean(), df[PE.FEATS].std().replace(0, 1)
    M, Y = [], []
    for ts in [s for s in SEASONS if s >= PE.TEST_FROM]:
        tr, te = df[df.season < ts], df[df.season == ts]
        if len(tr) < 500 or not len(te): continue
        w = fit_poisson(PE.design(tr, mu_, sd_), tr.ptd.values)
        M.append(np.exp(np.clip(PE.design(te, mu_, sd_) @ w, -20, 20))); Y.append(te.ptd.values)
    m, y = np.concatenate(M), np.concatenate(Y)
    score("NFL", "Passing TDs", "o1.5", pois_at_least(m, 2), y >= 2, len(M), tool="Picks",
          note="raw Poisson; the board adds a per-line isotonic map, so live calibration is tighter")


def nfl_receptions():
    # Scored at a line on each player's own projection (rounded down to .5), players projected 1.5+: the
    # setting a book's main line puts him in. A fixed o3.5 for everyone mostly scored who is a receiver
    # at all (AUC .86), which no bettor gets paid for.
    import receptions_disp as D
    M, P, seasons, _ = D.walkforward()
    ps, ys = [], []
    for s in seasons[1:]:
        tr, te = P[P.season < s], P[P.season == s]
        x, y = D.fit_mu_map(tr.mu.to_numpy(), tr.y.to_numpy())
        train_m = D.apply_mu_map(tr.mu.to_numpy(), x, y, extend=True)
        m = D.apply_mu_map(te.mu.to_numpy(), x, y, extend=True)
        c, pw = D.fit_pow(train_m, tr.y.to_numpy())
        k = m >= 1.5; m = m[k]; act = te.y.to_numpy()[k]
        L = np.floor(m) + 0.5; a = D.alpha_of(m, c, pw); p = np.empty(len(m))
        for v in np.unique(L):                   # nb_sf takes one line at a time
            w = L == v; p[w] = D.nb_sf(v, m[w], a[w])
        ps.append(p); ys.append((act > L).astype(float))
    score("NFL", "Receptions", "line at projection", np.concatenate(ps), np.concatenate(ys), len(seasons) - 1, tool="Receptions",
          note="line = projection rounded down to .5 (players projected 1.5+), so every player sits near a coin flip")


def nfl_yards():
    import yards as Y
    d = Y.load_pbp(port=True); ctx = Y.game_ctx(d)
    skill, lg = Y.skill_frame(d); qb = Y.qb_frame(d, ctx)
    for key, (lab, y, pop, fs) in Y.MARKETS.items():
        base = qb if key in ("pass", "qbrush") else skill
        q = base[pop(base) & (base.games_prior >= 3)].dropna(subset=fs + [y]).copy()
        q["line"] = np.floor(q[y + "_prior"]) + 0.5
        if key in Y.LOG_MARKETS: q = Y.logged(q, fs)          # as shipped since 12/09
        _, _, t = Y.walk(q, fs, y, "line")
        score("NFL", lab, "prior-based line", t.p, (t[y] > t.line), t.season.nunique(), tool="Yards",
              note="line = his own prior rounded to .5, the way the research prices it")


def nfl_completions():
    import completions as C
    q = C.build(); q = q[q.cmp_n >= 3].copy()
    _, _, t = C.walk(q, C.BASE)
    m = json.load(open(os.path.join(HERE, "completions_model.json")))
    a = m["alpha"]
    L = (np.floor(t.mu) + 0.5).to_numpy(); mu = t.mu.to_numpy(); p = np.empty(len(mu))
    for v in np.unique(L):                       # nb_sf takes one line at a time
        w = L == v; p[w] = C.nb_sf(v, mu[w], a)
    score("NFL", "Completions", "line at projection", p, t.cmp.to_numpy() > L, t.season.nunique(), tool="Completions",
          note="line = projection rounded down to .5, so every start sits near a coin flip")


def nfl_interceptions():
    import interceptions as I
    q = I.build(window=2)
    m = json.load(open(os.path.join(HERE, "interceptions_model.json")))
    fs = m["features"]
    _, _, t = I.walk(q, fs)
    p1, _ = I.probs(t.mu.to_numpy())
    score("NFL", "Interceptions", "o0.5", p1, t.ints >= 1, t.season.nunique(), tool="Interceptions")


def nfl_kickers():
    import kickers as K
    d = K.load(); g = K.features(K.team_games(d)); q = g[g.season >= 2017].copy()
    for y, fs, lab in (("fgm", K.FGM_FS, "Kicker FG made"), ("patm", K.PAT_FS, "Kicker PATs made")):
        t = K.walk(q, fs, y)
        score("NFL", lab, f"o{K.LINES[y]}", t.p, t[y] > K.LINES[y], t.season.nunique(), tool="Kickers")


# ── MLB (live graded history) ───────────────────────────────────────────────
def mlb_live():
    d = json.load(open(os.path.join(HERE, "..", "mlb", "data.json")))
    rows = [(x["score"], float(x["hit"])) for day in d.get("picksHistory", []) for x in day["picks"]]
    s, y = np.array([r[0] for r in rows]), np.array([r[1] for r in rows])
    days = len(d.get("picksHistory", []))
    RESULTS.append(dict(sport="MLB", market="HR Picks (Chalk)", line="1+ HR", tool="Picks", n=len(y), seasons=f"{days} live days",
                        base=float(y.mean()), auc=auc(s, y), skill=None, brier_skill=None, ece=None,
                        top10=float(y[s >= np.quantile(s, 0.9)].mean()), top10_priced=None, lift=None, bottom10=float(y[s <= np.quantile(s, 0.1)].mean()),
                        note="live picks only (~16 a day, the top of the board), scored by pick score, not a probability; AUC is WITHIN the picks"))
    print(f"  MLB HR Picks (live)  n {len(y)}  hit {y.mean() * 100:.1f}%  AUC within picks {auc(s, y):.3f}")
    vr = [(x["score"], float(x["hit"])) for day in d.get("valueHistory", []) for x in day.get("value", [])]
    if vr:
        s2, y2 = np.array([r[0] for r in vr]), np.array([r[1] for r in vr])
        RESULTS.append(dict(sport="MLB", market="HR Picks (Value)", line="1+ HR", tool="Picks", n=len(y2), seasons=f"{len(d['valueHistory'])} live days",
                            base=float(y2.mean()), auc=auc(s2, y2), skill=None, brier_skill=None, ece=None, top10=None, top10_priced=None,
                            lift=None, bottom10=None, note="live, within the Value list"))
        print(f"  MLB HR Value (live)  n {len(y2)}  hit {y2.mean() * 100:.1f}%  AUC within {auc(s2, y2):.3f}")


# The engine (1/02): every 2026 game replayed by the finished model from what was known before it, the real line-up and the closing total in.
# First: node research/mlb_engine.mjs sim 4000 <0-4> 5 '{"tt":1}' site   (with B25=1: 2025's weights), and python3 research/mlb_record_truth.py
def mlb_engine():
    C = os.path.join(HERE, ".cache/mlb_engine/"); T = json.load(open(C + "truth.json")); P = {}
    BAT = dict(h=0, s1=1, d2=2, d3=3, tb=5, r=6, rbi=7, hrr=8, k=9, bb=10); ARM = dict(outs=0, k=1, h=2, bb=3, er=4)
    L = [("b", "h", 1, "Hits", "Hits"), ("b", "h", 2, "2+ hits", "Hits"), ("b", "s1", 1, "Singles", "Hits"), ("b", "d2", 1, "Doubles", "Hits"), ("b", "d3", 1, "Triples", "Hits"), ("b", "tb", 2, "Total bases", "Total Bases"),
         ("b", "r", 1, "Runs", "Runs & RBIs"), ("b", "rbi", 1, "RBIs", "Runs & RBIs"), ("b", "hrr", 2, "H+R+RBI", "Runs & RBIs"), ("b", "k", 1, "Batter strikeouts", "Strikeouts"), ("b", "bb", 1, "Batter walks", "Walks"),
         ("a", "k", 6, "Pitcher strikeouts", "Strikeouts"), ("a", "bb", 2, "Pitcher walks", "Walks"), ("a", "outs", 18, "Pitcher outs", "Starters"), ("a", "h", 5, "Hits allowed", "Starters"), ("a", "er", 3, "Earned runs", "Starters")]
    add = lambda m, D, n, y: P.setdefault(m, []).append((sum(D[n:]), float(y >= n)))
    for f in range(5):
        for g in json.load(open(C + f"site-{f}.json")):
            if g["d"] < "2026": continue
            for h in (0, 1):
                for b, D in zip(g["ids"][h], g["bat"][h]):
                    t = T["bat"].get(f"{g['g']}|{b}")
                    if not t: continue
                    for w, k, n, m, _ in L:
                        if w == "b": add(m, D[k], n, t["y"][BAT[k]])
                    if t["sb"] is not None: P.setdefault("Stolen base", []).append((t["sb"], float(t["y"][11] > 0)))
                t = T["arm"].get(f"{g['g']}|{g['sp'][h]}")
                for w, k, n, m, _ in L:
                    if w == "a" and t: add(m, g["arm"][h][k], n, t["y"][ARM[k]])
    for m, n, w, tool in [(m, n, w, tool) for w, k, n, m, tool in L] + [("Stolen base", 1, "b", "Steals")]:
        A = np.array(P[m]); score("MLB", m, f"o{n - .5:g}" if w == "a" or n > 1 else "1+", A[:, 0], A[:, 1], 1, tool=tool,
              note="every 2026 game, starters only, replayed with what was known before first pitch and the closing total; parts of the model were chosen on games before Aug 7")


# ── NBA ─────────────────────────────────────────────────────────────────────
# Walk-forward predictions saved by the research scripts (each season priced by
# a model fit only on the seasons before it), scored as they ship.
def nba_threes():
    R = pd.read_parquet(os.path.join(HERE, "nba_threes_form_oos.parquet")); ns = R.season.nunique()
    for k, lab in ((1, "1+"), (2, "2+"), (3, "3+")):
        score("NBA", f"Made threes {lab}", lab, R[f"n_{k}"], R.tpm >= k, ns, tool="Threes")


def nba_points():
    path = os.path.join(HERE, "nba_stats_oos.parquet")
    if not os.path.exists(path):
        raise FileNotFoundError("Run python3 research/nba_stats.py oos to score the shipped NBA stats engine")
    R = pd.read_parquet(path)
    for k in (20, 25):
        rows = R[(R.stat == "pts") & (R.rung == k)]
        score("NBA", f"Points {k}+", f"{k}+", rows.p, rows.y, rows.season.nunique(), tool="Points",
              note="walk-forward predictions from the shipped negative-binomial engine")


def nba_ddtd():
    # the shipped price (stats engine + his last-40 blend), written by nba_stats.py oos. Until 12/30 this read nba_ddtd.py's older model
    D = pd.read_parquet(os.path.join(HERE, "nba_stats_dd_oos.parquet"))
    for c, lab in (("dd", "Double-double"), ("td", "Triple-double")):
        R = D[D.stat == c]; score("NBA", lab, "yes", R.p, R.y, R.season.nunique(), tool="Doubles")


def nba_first():
    import nba_firstbasket2 as F
    R = F.main(export=False)
    score("NBA", "First basket", "starters", R.tip_line_own, R.y, R.season.nunique(), tool="First Basket",
          note="starters only; tip records + the line x his own first-basket record")


# ── Soccer (12/28) ──────────────────────────────────────────────────────────
# Walk-forward prices IF HE PLAYS, before the lineups, that research/sgp_soccer.py saves for all eight leagues (each
# season priced by a fit on the ones before it). Run that first: it caches research/.cache/soccer/sgp-<league>.parquet.
def soccer():
    from sgp_soccer import LEAGUES, OUT
    D = pd.concat([pd.read_parquet(OUT(l)) for l in LEAGUES]).drop_duplicates(["lg", "gid", "pid"])
    ns = D.season.nunique(); note = "all eight leagues, players who took part, priced before the lineups"
    score("Soccer", "Anytime goal", "1+", D.g, D.goals > 0, ns, tool="Goals", note=note)
    W = pd.read_parquet(os.path.join(HERE, ".cache/soccer/props-wf.parquet")); W = W[(W.played == 1) & W.two_pre.notna()].drop_duplicates(["lg", "gid", "pid"]); wn = W.season.nunique()      # research/soccer_props.py
    O = W[W.bfirst == 1]; score("Soccer", "First goal", "first", O.first_pre, O["first"] == 1, wn, tool="Goals", note="all eight leagues since 2024, players on the pitch before the first goal (books refund the rest)")
    score("Soccer", "2+ goals", "2+", W.two_pre, W.goals > 1, wn, tool="Goals", note="all eight leagues since 2024, players who took part, priced before the lineups")
    score("Soccer", "Hat trick", "3+", W.three_pre, W.goals > 2, wn, tool="Goals", note="all eight leagues since 2024, players who took part, priced before the lineups")
    A = W[W.ast_pre.notna()]; score("Soccer", "Assist", "1+", A.ast_pre, A.asts > 0, wn, tool="Assists", note="all eight leagues since 2024, players who took part, priced before the lineups")
    C = pd.read_parquet(os.path.join(HERE, ".cache/soccer/cards-wf.parquet")); C = C[(C.played == 1) & C.card_pre.notna()].drop_duplicates(["lg", "gid", "pid"]); score("Soccer", "To be booked", "card", C.card_pre, C.card > 0, C.season.nunique(), tool="Cards", note="all eight leagues since 2024, players who took part, priced before the lineups")      # research/soccer_cards.py
    for k in (1, 2, 3): score("Soccer", f"Shots {k}+", f"{k}+", D[f"sh{k - .5}"], D.shots >= k, ns, tool="Shots", note=note)
    for k in (1, 2): score("Soccer", f"On target {k}+", f"{k}+", D[f"sot{k - .5}"], D.sots >= k, ns, tool="Shots", note=note)


# ── Final scores (12/31): the home side's win chance, read off our two expected scores. Run nba_score.py / nfl_score.py first (they save wf.parquet).
def finals():
    for sp, note in (("Soccer", "the home side's win in 90 minutes, all eight competitions since 2022, priced before the lineups; no betting line in it"), ("NHL", "every game since 2023-24, overtime and shootouts included, each season priced on earlier ones; no betting line in it"), ("NFL", "every game since 2021, playoffs included, ties left out; no betting line in it"), ("NBA", "regular season and playoffs, each season priced on earlier ones; no betting line in it")):
        W = pd.read_parquet(os.path.join(HERE, ".cache/soccer/score-wf.parquet" if sp == "Soccer" else ".cache/nhl_score/score-wf.parquet" if sp == "NHL" else f".cache/{sp.lower()}_score/wf.parquet")); score(sp, "Final score", "home team wins", W.p, W.y, W.season.nunique(), tool="Schedule", note=note)

# ── NFL season odds (1/01): scripts/nfl-season.js two weeks from the end of 2006-2025. First: node research/nfl_futures.mjs back games.csv 2006 2025 out.json,
# its 'rest' rows kept as .cache/nfl_season/back.parquet.
def season():
    D = pd.read_parquet(os.path.join(HERE, ".cache/nfl_season/back.parquet"))
    for k, m in (("po", "Make the playoffs"), ("conf", "Win the conference")):
        Q = D[D.k == k]; score("NFL", m, "yes", Q.p, Q.y, Q.season.nunique(), tool="Futures", note="all 32 clubs, two weeks before the regular season ends, 2006 to 2025; team strength from closing spreads, no futures prices in it")


if __name__ == "__main__" and _ARGV[1:] == ["mlb-engine"]:
    print("MLB engine"); guard("mlb engine", mlb_engine); merge_report(); sys.exit(0)
if __name__ == "__main__" and _ARGV[1:] == ["season"]:
    print("NFL season"); guard("season", season); merge_report(); sys.exit(0)
if __name__ == "__main__" and _ARGV[1:] == ["finals"]:
    print("Final scores"); guard("finals", finals); merge_report(); sys.exit(0)
if __name__ == "__main__" and _ARGV[1:] == ["soccer"]:
    print("Soccer"); guard("soccer", soccer); merge_report(); sys.exit(0)
if __name__ == "__main__" and _ARGV[1:] == ["nhl-goals"]:
    print("NHL goals")
    guard("goals", nhl_goals)
    affected = {"2+ goals", "Hat trick", "First goal", "Last goal", "1st-period goal"}
    RESULTS[:] = [r for r in RESULTS if r["sport"] == "NHL" and r["market"] in affected]
    merge_report()
    sys.exit(0)
if __name__ == "__main__" and _ARGV[1:] == ["nfl-receptions"]:
    print("NFL receptions")
    guard("receptions", nfl_receptions)
    merge_report()
    sys.exit(0)
if __name__ == "__main__" and _ARGV[1:] == ["nba"]:
    print("NBA"); [guard(n, f) for n, f in (("threes", nba_threes), ("points", nba_points), ("ddtd", nba_ddtd), ("first", nba_first))]
    # every NBA row: the minutes model under all of them moved (11/04, depth); a row that failed to score keeps its old one
    RESULTS[:] = [r for r in RESULTS if r["sport"] == "NBA"]
    merge_report()
    sys.exit(0)
if __name__ == "__main__":
    print("NHL"); [guard(n, f) for n, f in (("goals", nhl_goals), ("sog", nhl_sog), ("saves", nhl_saves), ("points", nhl_points))]
    print("NFL"); [guard(n, f) for n, f in (("td", nfl_td), ("passing", nfl_passing), ("receptions", nfl_receptions),
                                            ("interceptions", nfl_interceptions), ("kickers", nfl_kickers),
                                            ("completions", nfl_completions), ("yards", nfl_yards))]
    print("NBA"); [guard(n, f) for n, f in (("threes", nba_threes), ("points", nba_points), ("ddtd", nba_ddtd), ("first", nba_first))]
    print("Final scores"); guard("finals", finals); guard("season", season)
    print("Soccer"); guard("soccer", soccer)
    print("MLB"); guard("mlb", mlb_live); guard("mlb engine", mlb_engine)
    json.dump(RESULTS, open(os.path.join(HERE, "model_audit.json"), "w"), indent=1, default=float)
    print(f"\nwrote research/model_audit.json — {len(RESULTS)} markets")
