"""NFL final score (12/31): one expected score a team; spread, total, win chance and team totals come off the two. No betting line goes in.

    python3 research/nfl_score.py [--write]        # files in research/.cache/nfl_score (nflverse: games, stats_player, snap_counts, roster_weekly, injuries)

  o, d     points scored / allowed against the average, opponent-adjusted, a step a game        eo, ed   the same in EPA per 60 plays
  q, dq    tonight's quarterback: his EPA a dropback or run, and that against the passers the ratings were earned with
  mol msk  usual offensive linemen / skill men who are out, in men (his usual share of snaps); omdb omfr = the other side's backs / front
  home rest dome wind cold po, and set / oset: the last week with the seed already locked (stakes(), scripts/nfl-season.js)
"Out" is only what was known: ruled out or doubtful on the report, or off the active roster. Same replay in scripts/nfl-score.js (parity: nfl_score_parity.mjs).
"""
import json, os, sys, time
import numpy as np, pandas as pd
HERE = os.path.dirname(os.path.abspath(__file__)); D = os.path.join(HERE, ".cache", "nfl_score") + "/"; T0 = time.time()
K = dict(KP=.07, KEEP=.6, KE=.07, HOME=1.0, QK=250.0, QHL=1200.0, Q0=-.06, MIX=.15, LAST=4, USE=.35)
FEATS = "o d home eo ed rest dome wind cold po q dq mol msk omdb omfr set oset".split()
UNIT = {"T": "ol", "G": "ol", "C": "ol", "OL": "ol", "WR": "sk", "TE": "sk", "RB": "sk", "HB": "sk", "FB": "sk", "CB": "db", "S": "db", "FS": "db", "SS": "db", "DB": "db", "LB": "fr", "DE": "fr", "DT": "fr", "NT": "fr", "DL": "fr"}
g = pd.read_csv(D + "games.csv", low_memory=False); g = g[(g.season >= 2015) & g.home_score.notna()].sort_values(["gameday", "game_id"]).reset_index(drop=True); YS = sorted(g.season.unique())
rd = lambda n, **k: pd.concat([pd.read_parquet(D + f"{n}_{y}.parquet", **k) for y in YS if os.path.exists(D + f"{n}_{y}.parquet")])
P = rd("stats_player_week")
for c in ("attempts", "sacks_suffered", "carries", "passing_epa", "rushing_epa"): P[c] = P[c].astype(float).fillna(0)
P["e"] = P.passing_epa + P.rushing_epa; P["n"] = P.attempts + P.sacks_suffered + P.carries
TM = {k: (e, n) for k, e, n in P.groupby(["game_id", "team"])[["e", "n"]].sum().itertuples()}
QB = {k: [(p, e, n) for p, e, n in zip(v.player_id, v.e, v.n)] for k, v in P[P.attempts >= 1].sort_values("player_id").groupby(["game_id", "team"])}
S = rd("snap_counts", columns=["game_id", "team", "pfr_player_id", "position", "offense_pct", "defense_pct"]); S["u"] = S.position.map(UNIT); S = S[S.u.notna() & S.pfr_player_id.notna()]
S["v"] = np.where(S.u.isin(["ol", "sk"]), S.offense_pct, S.defense_pct); SN = {k: {p: (u, float(v)) for p, u, v in zip(x.pfr_player_id, x.u, x.v)} for k, x in S.groupby(["game_id", "team"])}
R0 = rd("roster_weekly", columns=["season", "week", "team", "status", "gsis_id", "pfr_id"]); I = rd("injuries", columns=["season", "week", "team", "gsis_id", "report_status"]); ruled = set(zip(I.season[I.report_status.isin(["Out", "Doubtful"])], I.week[I.report_status.isin(["Out", "Doubtful"])], I.gsis_id[I.report_status.isin(["Out", "Doubtful"])]))
R0 = R0[R0.pfr_id.notna()]; ON = {}
for s, w, t, st, gs, pf in R0.itertuples(index=False): ON.setdefault((s, w, t), {})[pf] = st in ("ACT", "INA", "DEV") and (s, w, gs) not in ruled
ST = json.load(open(D + "stakes.json"))
class State:
    def __init__(s): s.o, s.d, s.eo, s.ed, s.qb, s.mix, s.h, s.lg, s.le, s.si = {}, {}, {}, {}, {}, {}, {}, 22.5, 0.0, None
    def season(s, y):
        if s.si is not None:
            for x in (s.o, s.d, s.eo, s.ed):
                for k in x: x[k] *= K["KEEP"]
        s.h = {}; s.si = y
    def rate(s, p): e, n = s.qb.get(p, (0.0, 0.0)); return (e + K["QK"] * K["Q0"]) / (n + K["QK"])
    def miss(s, t, on):
        L = s.h.get(t, [])[-K["LAST"]:]; m = dict(ol=0.0, sk=0.0, db=0.0, fr=0.0); use = {}
        if len(L) < 2 or on is None: return m
        for x in L:
            for p, (u, v) in x.items(): use.setdefault(p, [u, 0.0]); use[p][1] += v / len(L)
        for p, (u, v) in use.items():
            if v >= K["USE"] and not on.get(p, False): m[u] += v
        return m
    def feat(s, me, op, sgn, qb, rest, dome, wind, cold, po, m, om, st, ost):
        r = s.rate(qb); return [s.o.get(me, 0), s.d.get(op, 0), sgn, s.eo.get(me, 0), s.ed.get(op, 0), rest, dome, wind, cold, po, r, r - s.mix.get(me, r), m["ol"], m["sk"], om["db"], om["fr"], 1.0 if st == 1 else 0.0, 1.0 if ost == 1 else 0.0]
    def after(s, gid, h, a, neu, hp, ap):
        hm = 0 if neu else K["HOME"]; eh = hp - (s.lg + s.o.get(h, 0) + s.d.get(a, 0) + hm); ea = ap - (s.lg + s.o.get(a, 0) + s.d.get(h, 0) - hm); s.lg += .005 * (eh + ea)
        for x, k, e in ((s.o, h, eh), (s.d, a, eh), (s.o, a, ea), (s.d, h, ea)): x[k] = x.get(k, 0) + K["KP"] * e
        for t, op in ((h, a), (a, h)):
            E, n = TM.get((gid, t), (0, 0))
            if n > 20: e = 60 * E / n - (s.le + s.eo.get(t, 0) + s.ed.get(op, 0)); s.le += .005 * e; s.eo[t] = s.eo.get(t, 0) + K["KE"] * e; s.ed[op] = s.ed.get(op, 0) + K["KE"] * e
            Q = QB.get((gid, t), []); N = sum(x[2] for x in Q)
            if N: m = sum(x[2] * s.rate(x[0]) for x in Q) / N; s.mix[t] = (1 - K["MIX"]) * s.mix[t] + K["MIX"] * m if t in s.mix else m
            for p, e, n in Q: w = .5 ** (n / K["QHL"]); b = s.qb.get(p, (0.0, 0.0)); s.qb[p] = (b[0] * w + e, b[1] * w + n)
            if (gid, t) in SN: s.h.setdefault(t, []).append(SN[(gid, t)])
S_, rows, snap = State(), [], None
for r in g.itertuples():
    if r.season != S_.si:
        S_.season(r.season)
        if r.season == YS[-1]: snap = json.loads(json.dumps({"season": int(r.season), "o": S_.o, "d": S_.d, "eo": S_.eo, "ed": S_.ed, "qb": S_.qb, "mix": S_.mix, "lg": S_.lg, "le": S_.le}))
    h, a, neu = r.home_team, r.away_team, r.location == "Neutral"; dome = 1.0 if r.roof in ("dome", "closed") else 0.0; po = 0.0 if r.game_type == "REG" else 1.0
    wind = max(0.0, (0.0 if dome else 8.0 if r.wind != r.wind else r.wind) - 8); cold = max(0.0, 40 - (60.0 if dome or r.temp != r.temp else r.temp)) / 10
    mh, ma = S_.miss(h, ON.get((r.season, r.week, h))), S_.miss(a, ON.get((r.season, r.week, a))); last = r.game_type == "REG" and r.week == (18 if r.season >= 2021 else 17)
    sh, sa = (ST.get(f"{r.season}|{h}", 0), ST.get(f"{r.season}|{a}", 0)) if last else (0, 0)
    for t, op, hm, sg, pts, q, rs, m, om, st, ost in ((h, a, 1, 1, r.home_score, r.home_qb_id, r.home_rest - r.away_rest, mh, ma, sh, sa), (a, h, 0, -1, r.away_score, r.away_qb_id, r.away_rest - r.home_rest, ma, mh, sa, sh)):
        rows.append((r.game_id, r.season, r.week, r.game_type, hm, pts, S_.lg, *S_.feat(t, op, 0 if neu else sg, q, rs, dome, wind, cold, po, m, om, st, ost), r.spread_line * sg, r.total_line))
    S_.after(r.game_id, h, a, neu, r.home_score, r.away_score)
R = pd.DataFrame(rows, columns=["gid", "season", "week", "type", "hm", "pts", "lg", *FEATS, "sp", "tt"]); y = (R.pts - R.lg).values; print(f"{len(g)} games replayed, last {g.gameday.max()}, {time.time() - T0:.0f}s")
def fit(cols, tr, l=3.0):
    X = R.loc[tr, cols].values.astype(float); mu, sd = X.mean(0), X.std(0) + 1e-9; sd = np.where(sd < 1e-6, 1e9, sd); Z = np.column_stack([np.ones(len(X)), (X - mu) / sd]); A = l * np.eye(Z.shape[1]); A[0, 0] = 0
    b = np.linalg.solve(Z.T @ Z + A, Z.T @ y[tr]); w = b[1:] / sd; return b[0] - mu @ w, w
def grade(cols, first=2020):
    p = np.full(len(R), np.nan)
    for s in YS:
        if s >= first: b0, w = fit(cols, ((R.season < s) & (R.season > 2015)).values); te = (R.season == s).values; p[te] = b0 + R.loc[te, cols].values.astype(float) @ w
    X = R.assign(p=p + R.lg); h, a = X[X.hm == 1].set_index("gid"), X[X.hm == 0].set_index("gid"); a = a.reindex(h.index)
    return pd.DataFrame(dict(season=h.season, week=h.week, type=h.type, m=h.pts - a.pts, t=h.pts + a.pts, cm=h.sp, ct=h.tt, pm=h.p - a.p, pt=h.p + a.p, set=(h.set + a.set))).dropna()
rm = lambda e: float(np.sqrt((e ** 2).mean())); B = ["o", "d", "home"]; E = B + ["eo", "ed", "rest", "dome", "wind", "cold", "po"]; ref = None
for nm, c in (("scores only", B), ("+ EPA, weather, rest", E), ("+ quarterback", E + ["q", "dq"]), ("+ who's out", FEATS[:-2]), ("+ seed locked", FEATS)):
    G = grade(c); ref = G if ref is None else ref; e = (G.m - ref.pm) ** 2 - (G.m - G.pm) ** 2; f = (G.t - ref.pt) ** 2 - (G.t - G.pt) ** 2; d, d2 = G.pm - G.cm, G.pt - G.ct; tt = lambda x: x.mean() / (x.std() + 1e-9) * len(x) ** .5
    if nm == "scores only": print(f"{len(G)} games, each season on earlier ones. close: margin {rm(G.m - G.cm):.2f}, total {rm(G.t - G.ct):.2f}; home by 2 / 45: {rm(G.m - 2):.2f}, {rm(G.t - 45):.2f}")
    print(f"{nm:22s} margin {rm(G.m - G.pm):.2f} (t {tt(e):.1f})  total {rm(G.t - G.pt):.2f} (t {tt(f):.1f})  weight beside the close {(d * (G.m - G.cm)).sum() / (d * d).sum():+.2f} / {(d2 * (G.t - G.ct)).sum() / (d2 * d2).sum():+.2f}")
for x in (.1, .2, .3): print(f"blend {x:.0%} ours: margin {rm(G.m - G.cm - x * d):.3f} (close {rm(G.m - G.cm):.3f}), total {rm(G.t - G.ct - x * d2):.3f} ({rm(G.t - G.ct):.3f})")
print("lean by season (margin, total):", {int(s): (round(float((q.pm - q.m).mean()), 1), round(float((q.pt - q.t).mean()), 1)) for s, q in G.groupby("season")}, "| the close's total:", {int(s): round(float((q.ct - q.t).mean()), 1) for s, q in G.groupby("season")})
L = G[(G.set > 0)]; print(f"games with a locked seed: {len(L)}, ours {rm(L.m - L.pm):.1f}, close {rm(L.m - L.cm):.1f}")
from math import erf
won = lambda v, sd: np.array([.5 * (1 + erf(x / sd / 2 ** .5)) for x in v]).clip(1e-4, 1 - 1e-4); N = G[G.m != 0]
def wfit(q): return min(np.arange(8, 18.01, .1), key=lambda s: -np.mean(np.where(q.m > 0, np.log(won(q.pm, s)), np.log(1 - won(q.pm, s)))))
pw = pd.Series(np.nan, N.index)
for s in YS:
    if s >= 2021: pw[N.season == s] = won(N.pm[N.season == s], wfit(N[N.season < s]))
sw = float(wfit(N)); k = pw.notna(); w_ = (N.m > 0).astype(float); print(f"win chance spread {sw:.1f}; said / happened / games:", " ".join(f"{pw[q].mean():.2f}/{w_[q].mean():.2f}/{q.sum()}" for i in range(10) for q in [(pw >= i / 10) & (pw < (i + 1) / 10)] if q.sum() > 25))
pd.DataFrame(dict(p=pw[k], y=w_[k], season=N.season[k])).to_parquet(D + "wf.parquet")      # model_audit.py scores these
b0, w = fit(FEATS, (R.season > 2015).values); print("weights:", {"base": round(float(b0), 2), **{f: round(float(x), 3) for f, x in zip(FEATS, w)}})
if "--write" in sys.argv:
    rr = lambda o: {a: rr(v) for a, v in o.items()} if isinstance(o, dict) else [rr(v) for v in o] if isinstance(o, (list, tuple)) else round(o, 5) if isinstance(o, float) else o
    snap["qb"] = {p: v for p, v in snap["qb"].items() if v[1] > 0}; f = os.path.join(HERE, "nfl_score_model.json")
    json.dump({"v": 1, "b0": round(float(b0), 5), "b": [round(float(x), 6) for x in w], "feats": FEATS, "sdM": round(rm(G.m - G.pm), 2), "sdT": round(rm(G.t - G.pt), 2), "sdW": round(sw, 1), "k": K, "unit": UNIT, "start": rr(snap)}, open(f, "w"), separators=(",", ":")); print("wrote", os.path.getsize(f) // 1024, "KB")
    c = R[R.season == YS[-1]]; p = c.lg + b0 + c[FEATS].values.astype(float) @ w; json.dump({f"{x.gid}|{x.hm}": [round(float(v), 4), [round(float(z), 4) for z in q]] for x, v, q in zip(c.itertuples(), p, c[FEATS].values)}, open(D + "parity.json", "w"))
