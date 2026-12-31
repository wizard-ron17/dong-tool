"""NBA final score (12/30, Ron: "all we need to do is predict a final score ... could it be as simple as adding up our player point projections?").

    python3 research/nba_score.py            # walk-forward grade
    python3 research/nba_score.py --write    # and write research/nba_score_model.json (weights + where last season left everyone)

One expected score a team, and the winner, spread, total and team totals all come off the two. NO betting line goes in.
  sum     tonight's rotation (last 10 games' minutes, faded, less the men who are out, scaled to 240) x each man's own points per minute
  opp     what the opponent allows, own = what the team scores (score-only ratings, opponent-adjusted), home court
  miss    tonight's sum against the team's usual one (who's missing), b2b
RESULT (7,068 games, 2021-22 to 12/30/2026, each season on weights from the ones before): margin miss 13.97, total 18.63; the close 13.58 / 17.89.
The players earn their place (margin 14.09 without them, t 7.0; most when a lineup is unusual), but beside the close ours is worth ~0 (-.04, t -.7;
totals -.12, t -2.6): shown as Ours / Market / Blend (90% market), never as an edge.
A plain sum of points is WORSE than guessing the home team by 2 every night (margin miss 15.8-16.0 against 15.45): it knows nothing of
the other defense and takes small rate differences at face value. Weighted, it gets most of the way to the close.
The constant is the last ten nights' own level (no season then leans more than about 1.3 points a game).
A day-by-day replay, so scripts/nba-score.js can do exactly the same off nba/gamelog.json (parity: research/nba_score_parity.mjs).
"""
import glob, json, os, sys, time
import numpy as np, pandas as pd
HERE = os.path.dirname(os.path.abspath(__file__)); T0 = time.time()
K, HL, CARRY, STEP, KEEP, HOME, FADE, NROT, HU, HD = 120.0, 900.0, 0.6, 0.04, 0.5, 1.2, 0.85, 10, 8, float(os.environ.get("HD", 25))
FEATS = ["sum", "opp", "own", "home", "miss", "b2b", "po"]
FAM = {"PG": "G", "SG": "G", "G": "G", "SF": "F", "PF": "F", "F": "F", "C": "C"}
games, tot, bad = {}, {}, 0
G0 = [json.load(open(f)) for f in glob.glob(os.path.join(HERE, ".cache", "nba", "*", "*.json"))]; G0 = [g for g in G0 if g["game"]["type"] in (2, 3, 5) and g["game"]["home_pts"]]
SS = sorted({g["game"]["season"] for g in G0})
for j in G0:                                          # straight off the box scores (nba_minutes.parquet stops where it was last built)
    g = j["game"]; si = SS.index(g["season"]); x = {"si": si, "po": 1.0 if g["type"] == 3 else 0.0, "sp": g.get("spread"), "tt": g.get("total")}
    for k, t in (("h", g["home"]), ("a", g["away"])):
        x[k] = {"t": t, "m": {str(p["pid"]): (float(p["min"]), float(p.get("pts") or 0), FAM.get(p.get("pos") or "", "F")) for p in j["players"] if p["team"] == t and (p.get("min") or 0) > 0}, "pts": float(g["home_pts"] if k == "h" else g["away_pts"])}
        for m, q, f in x[k]["m"].values(): e = tot.setdefault((si, f), [0.0, 0.0]); e[0] += q; e[1] += m
    if min(sum(v[0] for v in x[k]["m"].values()) for k in "ha") < 200: bad += 1; continue      # All-Star games, a box cut short
    games[(g["date"], str(g["id"]))] = x
fr = {k: q / m for k, (q, m) in tot.items()}
class State:
    def __init__(s): s.P, s.T, s.lg, s.dn, s.dd, s.si = {}, {}, 112.0, 0.0, 0.0, None; s.prior = {}
    def season(s, i):
        if s.si is not None and i != s.si:
            for p in s.P.values(): p[0] *= CARRY; p[1] *= CARRY
            for t in s.T.values(): t["o"] *= KEEP; t["d"] *= KEEP
        s.si = i; j = max(i - 1, 0); s.prior = {f: float(v) for (a, f), v in fr.items() if a == j}
    def team(s, t): return s.T.setdefault(t, {"o": 0.0, "d": 0.0, "h": [], "un": 0.0, "ud": 0.0, "last": None})
    def rate(s, p, f): m, q = s.P.get(p, (0.0, 0.0))[:2]; return (q + K * s.prior.get(f, 0.45)) / (m + K)
    def level(s): return s.dn / s.dd / 2 if s.dd else 112.0
    def mid(s, k):                                   # the average team tonight, so a feature is only ever this team against the league
        v = [(t["un"] / t["ud"] if t["ud"] else None) if k == "q" else t[k] for t in s.T.values()]; v = [x for x in v if x is not None]; return sum(v) / len(v) if v else (112.0 if k == "q" else 0.0)
    def rot(s, t, ok):
        use = {}
        for k, g in enumerate(reversed(s.team(t)["h"])):
            for p, (m, f) in g.items(): use[p] = [use.get(p, [0, f])[0] + m * FADE ** k, use.get(p, [0, f])[1]]
        L = sorted(use.items(), key=lambda x: (-x[1][0], x[0]))[:NROT]; z = sum(v[0] for _, v in L); L = [(p, 240 * v[0] / z, v[1]) for p, v in L if ok(p)]
        s2 = sum(x[1] for x in L); c = min(240 / s2, 1.6) if s2 else 0; return [(p, m * c, f) for p, m, f in L]
    def feat(s, me, opp, home, date, ok):
        A, B = s.team(me), s.team(opp); q = sum(m * s.rate(p, f) for p, m, f in s.rot(me, ok))
        return [q - s.mid("q"), B["d"] - s.mid("d"), A["o"] - s.mid("o"), 1.0 if home else -1.0, q - A["un"] / A["ud"] if A["ud"] else 0.0, 1.0 if A["last"] and (pd.Timestamp(date) - pd.Timestamp(A["last"])).days == 1 else 0.0]
    def after(s, date, day):                         # a night's finals, all at once
        tot = [g["h"]["pts"] + g["a"]["pts"] for g in day]; f = 0.5 ** (1 / HD); s.dn = s.dn * f + float(np.mean(tot)); s.dd = s.dd * f + 1
        for g in day:
            h, a = s.team(g["h"]["t"]), s.team(g["a"]["t"]); eh, ea = g["h"]["pts"] - (s.lg + h["o"] + a["d"] + HOME), g["a"]["pts"] - (s.lg + a["o"] + h["d"] - HOME); s.lg += .01 * (eh + ea) / 2
            h["o"] += STEP * eh; a["d"] += STEP * eh; a["o"] += STEP * ea; h["d"] += STEP * ea
            for S in (g["h"], g["a"]):
                t = s.team(S["t"]); z = sum(m for m, _, _ in S["m"].values()); q = sum(240 * m / z * s.rate(p, f) for p, (m, _, f) in S["m"].items()) if z else 0
                u = 0.5 ** (1 / HU); t["un"] = t["un"] * u + q; t["ud"] = t["ud"] * u + 1; t["h"] = (t["h"] + [{p: (m, f) for p, (m, _, f) in S["m"].items()}])[-10:]; t["last"] = date
            for S in (g["h"], g["a"]):
                for p, (m, q, f) in S["m"].items(): e = s.P.setdefault(p, [0.0, 0.0]); w = 0.5 ** (m / HL); e[0] = e[0] * w + m; e[1] = e[1] * w + q
days = {}
for (d, gid), g in games.items():
    if "h" in g and "a" in g: days.setdefault(d, []).append((gid, g))
S, rows, snap = State(), [], None
for d in sorted(days):
    days[d].sort(key=lambda x: x[0])
    si = days[d][0][1]["si"]
    if si != S.si: S.season(si); snap = json.loads(json.dumps({"season": SS[si], "prior": S.prior, "P": S.P, "T": S.T, "lg": S.lg, "dn": S.dn, "dd": S.dd})) if si == len(SS) - 1 else snap
    for gid, g in days[d]:
        for k, o, hm in (("h", "a", 1), ("a", "h", 0)):
            on = g[k]["m"]; F = S.feat(g[k]["t"], g[o]["t"], hm, d, lambda p: p in on); F0 = S.feat(g[k]["t"], g[o]["t"], hm, d, lambda p: True)
            rows.append((gid, d, si, hm, g[k]["pts"], S.level(), *F, g["po"], F0[0], F0[4], g["sp"], g["tt"]))
    S.after(d, [g for _, g in days[d]])
R = pd.DataFrame(rows, columns=["gid", "date", "si", "hm", "pts", "lg", *FEATS, "sum0", "miss0", "sp", "tt"]); print(f"{bad} games without a box; last {R.date.max()}; {len(R) // 2} games replayed, {time.time() - T0:.0f}s")
y = (R.pts - R.lg).values
def ols(X, y): X = np.column_stack([np.ones(len(X)), X]); return np.linalg.solve(X.T @ X + 1e-6 * np.eye(X.shape[1]), X.T @ y)
X = R[FEATS].values; X0 = R[["sum0", "opp", "own", "home", "miss0", "b2b", "po"]].values; XT = R[["opp", "own", "home", "b2b", "po"]].values; P, P0, PT = (np.full(len(R), np.nan) for _ in range(3))
for s in range(2, len(SS)):
    tr, te = ((R.si < s) & (R.si > 0)).values, (R.si == s).values; b = ols(X[tr], y[tr]); P[te] = b[0] + X[te] @ b[1:]; b = ols(X0[tr], y[tr]); P0[te] = b[0] + X0[te] @ b[1:]; b = ols(XT[tr], y[tr]); PT[te] = b[0] + XT[te] @ b[1:]
R["p"], R["p0"], R["p2"] = P + R.lg, P0 + R.lg, PT + R.lg

def rolled(pred, hd):                                # the constant is the last weeks' own: what teams scored less what the features said, faded by night
    r = R.pts - pred; f = 0.5 ** (1 / hd); n = dd = 0.0; out = {}
    for d, v in r.groupby(R.date, sort=True):
        out[d] = n / dd if dd else 0.0; v = v.dropna()
        if len(v): n = n * f + v.mean(); dd = dd * f + 1
    return pred + R.date.map(out), (n / dd if dd else 0.0)
LV = float(os.environ.get("LV", 10))
for c in ("p", "p0", "p2"): R[c] = rolled(R[c] - R.lg, LV)[0]
h, a = R[R.hm == 1].set_index("gid"), R[R.hm == 0].set_index("gid").reindex(R[R.hm == 1].gid)
G = pd.DataFrame({"si": h.si, "m": h.pts - a.pts, "t": h.pts + a.pts, "cm": -h.sp, "ct": h.tt, "pm": h.p - a.p, "pt": h.p + a.p, "qm": h.p0 - a.p0, "qt": h.p0 + a.p0, "rm": h.p2 - a.p2, "rt": h.p2 + a.p2, "po": h.po, "s0": h["sum"] - a["sum"], "tm": (h.miss - a.miss).abs()}).dropna(); G = G[G.si >= 3]
rm = lambda e: float(np.sqrt((e ** 2).mean()))
def w(y, c, p): d = p - c; b = (d * (y - c)).sum() / (d * d).sum(); r = y - c - b * d; return b, b / np.sqrt((r ** 2).mean() / (d * d).sum())
print(f"{len(G)} games graded (each season on weights from the ones before)\n              margin   total   weight beside the close: margin (t), total (t)\nclose         {rm(G.m - G.cm):6.2f}  {rm(G.t - G.ct):6.2f}")
for n, m, t in (("who sat known", "pm", "pt"), ("no news", "qm", "qt"), ("no players", "rm", "rt")): a1, a2 = w(G.m, G.cm, G[m]), w(G.t, G.ct, G[t]); print(f"{n:13s} {rm(G.m - G[m]):6.2f}  {rm(G.t - G[t]):6.2f}   {a1[0]:+.2f} ({a1[1]:+.1f}), {a2[0]:+.2f} ({a2[1]:+.1f})")
for x in (.1, .2, .3): print(f"blend {int(x * 100)}% ours: margin {rm(G.m - (1 - x) * G.cm - x * G.pm):.3f} (close {rm(G.m - G.cm):.3f}), total {rm(G.t - (1 - x) * G.ct - x * G.pt):.3f} (close {rm(G.t - G.ct):.3f})")
for lab, q in (("players against no players, all", G), ("  lineups most unusual (top fifth)", G[G.tm >= G.tm.quantile(.8)]), ("  the rest", G[G.tm < G.tm.quantile(.8)])):
    e = (q.m - q.rm) ** 2 - (q.m - q.pm) ** 2; print(f"{lab}: margin {rm(q.m - q.rm):.2f} -> {rm(q.m - q.pm):.2f} (t {e.mean() / e.std() * len(e) ** .5:.1f}), {len(q)} games")
from math import erf
sm, stt = rm(G.m - G.pm), rm(G.t - G.pt); win = (G.m > 0).astype(float)
def won(v, sd): return np.array([.5 * (1 + erf(x / sd / 2 ** .5)) for x in v]).clip(1e-4, 1 - 1e-4)
def fit(q):                                          # the spread that turns our margin into a win chance, fit on who won (the margin's own miss is too wide)
    return min(np.arange(8, 18.01, .1), key=lambda sd: -np.mean(np.where(q.m > 0, np.log(won(q.pm, sd)), np.log(1 - won(q.pm, sd)))))
pw = pd.Series(np.nan, G.index); by = {}
for s_ in range(4, len(SS)): by[SS[s_]] = round(float(fit(G[G.si < s_])), 1); pw[G.si == s_] = won(G.pm[G.si == s_], by[SS[s_]])
os.makedirs(os.path.join(HERE, ".cache", "nba_score"), exist_ok=True); pd.DataFrame(dict(p=pw, y=win, season=G.si)).dropna().to_parquet(os.path.join(HERE, ".cache", "nba_score", "wf.parquet"))      # model_audit.py scores these
sw = float(fit(G)); k = pw.notna(); ll = lambda p, w_: float(-np.mean(np.where(w_ > 0, np.log(p), np.log(1 - p))))
print(f"win chance spread {sw:.1f} (walk-forward {by}); log loss {ll(pw[k], win[k]):.4f} against {ll(won(G.pm[k], sm), win[k]):.4f} off the margin's miss")
print(f"off by {G.pm.sub(G.m).mean():+.2f} margin, {G.pt.sub(G.t).mean():+.2f} total; win chance by tenth (said / happened / games):", " ".join(f"{pw[q].mean():.2f}/{win[q].mean():.2f}/{q.sum()}" for i in range(10) for q in [(pw >= i / 10) & (pw < (i + 1) / 10)] if q.sum() > 40))
print("close's own total lean by season:", {SS[x]: round(float((q.ct - q.t).mean()), 1) for x, q in G.groupby("si")}); sl = np.polyfit(G.pm, G.m, 1); print("margin slope", sl.round(3), "total slope", np.polyfit(G.pt - 2 * h.lg.reindex(G.index), G.t - 2 * h.lg.reindex(G.index), 1).round(3))
print("by season, total miss and lean:", {SS[s]: (round(rm(q.t - q.pt), 1), round((q.pt - q.t).mean(), 1), round((q.pm - q.m).mean(), 1)) for s, q in G.groupby("si")})
b = ols(X[(R.si > 0).values], y[(R.si > 0).values]); print("weights:", dict(zip(["base"] + FEATS, b.round(3))))
R.to_pickle(os.path.join(HERE, ".cache", "nba_score_rows.pkl"))
if "--write" in sys.argv:
    cur = len(SS) - 1; R["z"] = X @ b[1:]; pre = R[R.si < cur]; r = (pre.pts - pre.z).groupby(pre.date).mean(); n = dd = 0.0
    for v in r.sort_index(): n = n * 0.5 ** (1 / LV) + v; dd = dd * 0.5 ** (1 / LV) + 1
    now = R[R.si == cur]; full = rolled(R.z, LV)[0][now.index]
    rd = lambda o, k=5: {a: rd(v, k) for a, v in o.items()} if isinstance(o, dict) else [rd(v, k) for v in o] if isinstance(o, (list, tuple)) else round(o, k) if isinstance(o, float) else o
    snap.pop("dn", 0); snap.pop("dd", 0); snap["P"] = {p: v for p, v in snap["P"].items() if v[0] >= 5}; snap["L"] = [n, dd]
    M = {"v": 1, "b": [round(float(x), 5) for x in b[1:]], "feats": FEATS, "sdM": round(sm, 2), "sdT": round(stt, 2), "sdW": round(sw, 1), "k": {"K": K, "HL": HL, "STEP": STEP, "HOME": HOME, "FADE": FADE, "NROT": NROT, "HU": HU, "LV": LV}, "start": rd(snap)}
    json.dump(M, open(os.path.join(HERE, "nba_score_model.json"), "w"), separators=(",", ":")); print("wrote", os.path.getsize(os.path.join(HERE, "nba_score_model.json")) // 1024, "KB")
    # for research/nba_score_parity.mjs: this season's box scores, and what this file says before each game
    json.dump({"games": [{"gid": gid, "date": d, "po": g["po"], **{k: {"t": g[k]["t"], "pts": g[k]["pts"], "m": g[k]["m"]} for k in "ha"}} for (d, gid), g in games.items() if g["si"] == cur],
               "want": {f"{x.gid}|{x.hm}": round(float(v), 4) for x, v in zip(now.itertuples(), full)}}, open(os.path.join(HERE, ".cache", "nba_score_parity.json"), "w"))
