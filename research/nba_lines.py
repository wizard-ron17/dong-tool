"""NBA game lines built up from the players (research, 12/30). Ron: "one model using many other models as inputs".

    python3 research/nba_lines.py

No betting line goes into any input: our live player projections read the team's implied points, so summing THEM only returns the market.
Here: tonight's minutes x each man's own rates (points, shots, threes, rebounds, assists, steals, blocks, turnovers), summed over the team.
  scores   team ratings from final scores only (offense and defense, opponent-adjusted): the usual team model
  box      + the summed player rates of both lineups
  impact   + each man's effect on the margin beyond his box line (ridge on who played how long in past games; refit monthly)
  delta    + how tonight's lineup compares with the ones the team's rating was earned with
Lineups three ways: `report` = the usual rotation less the men who sat (what an injury report tells you); `played` = who really played and started (hindsight: late news included, the best case); `blind` = the last-10 rotation, no news.
Judged against the closing line: result = close + w x (ours - close). w is the test: 0 = we know nothing the close doesn't.

RESULT (6,325 games, 2021-22 to 11/12/2026): players make the team model better: margin miss 13.96 -> 13.75 knowing who played (t 5.3, better every
season; the close is 13.45), 13.81 knowing only who sat (t 3.9), 13.92 with no news (t 1.3, not proven).
Totals: 2.3 / 1.0 / 0.0 sd, unproven without tonight's real lineup. An absence moves ours as far as it moves the market (1.05 for 1, spreads; 1.17 totals). Taught by past closes too: 13.66 / 13.82, 2.1 / 3.0 points from the close.
Nothing here beats the close: w is about 0 or below for every version (totals taught by lines: -.10, t -2.2 to -2.8). Opening lines: nba_opens.py.
"""
import glob, json, os, time
import numpy as np, pandas as pd
HERE = os.path.dirname(os.path.abspath(__file__)); T0 = time.time()
ST = ["pts", "fga", "fta", "tpm", "oreb", "dreb", "ast", "stl", "blk", "to"]
D = pd.read_parquet(os.path.join(HERE, "nba_minutes.parquet")).sort_values(["date", "gid", "team", "pid"]).reset_index(drop=True)
for c in ST + ["min"]: D[c] = D[c].astype(float).fillna(0)
SS = sorted(D.season.unique()); SI = {s: i for i, s in enumerate(SS)}; D["si"] = D.season.map(SI)

# ── games, one row each, home side first; audit
G = D.groupby(["gid", "team"], sort=False).agg(date=("date", "first"), si=("si", "first"), type=("type", "first"), home=("home", "first"), opp=("opp", "first"), spread=("spread", "first"), total=("total", "first"), box=("pts", "sum"), tmin=("min", "sum"), b2b=("b2b", "max")).reset_index()
real = {}
for f in glob.glob(os.path.join(HERE, ".cache", "nba", "*", "*.json")):
    g = json.load(open(f))["game"]; real[(str(g["id"]), g["home"])] = g["home_pts"]; real[(str(g["id"]), g["away"])] = g["away_pts"]
G["pts"] = [real.get(k, np.nan) for k in zip(G.gid.astype(str), G.team)]; print("no final score:", int(G.pts.isna().sum())); G["pts"] = G.pts.fillna(G.box)
print(f"audit: {len(G)} team-games, box points off the team's {(G.box != G.pts).sum()}, by at most {(G.box - G.pts).abs().max():.0f} (typical {(G.box - G.pts).abs()[G.box != G.pts].median():.0f}, by season {(G.box != G.pts).groupby(G.si).sum().to_dict()}), minutes per team {G.tmin.median():.0f}, no spread {G.spread.isna().mean():.3f}, no total {G.total.isna().mean():.3f}")
H = G[G.home].merge(G[~G.home], on="gid", suffixes=("", "_a")).sort_values(["date", "gid"]).reset_index(drop=True)
H["m"] = H.pts - H.pts_a; H["t"] = H.pts + H.pts_a; H["cm"] = -H.spread; H["ct"] = H.total
print(f"games {len(H)}, away spread mirrors home {(H.spread + H.spread_a).abs().max():.1f}; close: margin rmse {np.sqrt(((H.m - H.cm) ** 2).mean()):.2f}, bias {(H.m - H.cm).mean():+.2f}")

# ── player rates before each game: this season + fading last 60% by minutes (half-life ~ 900 min), shrunk to the position family
D["fam"] = D.fam.fillna("?"); n = len(D); pid = D.pid.values; mn = D["min"].values; X = D[ST].values; si = D.si.values
fr = D.groupby(["si", "fam"])[ST].sum().div(D.groupby(["si", "fam"])["min"].sum(), axis=0); prior = np.array([fr.loc[(max(s - 1, 0), f)].values if (max(s - 1, 0), f) in fr.index else fr.loc[(s, f)].values for s, f in zip(si, D.fam)])
K, HL = 120.0, 900.0; st = {}; R = np.zeros((n, len(ST)))
for i in range(n):
    p = pid[i]; a = st.get(p)
    if a is None: a = st[p] = [0.0, np.zeros(len(ST)), si[i]]
    if a[2] != si[i]: f = 0.6 ** (si[i] - a[2]); a[0] *= f; a[1] = a[1] * f; a[2] = si[i]
    R[i] = (a[1] + K * prior[i]) / (a[0] + K)
    if mn[i] > 0: f = 0.5 ** (mn[i] / HL); a[0] = a[0] * f + mn[i]; a[1] = a[1] * f + X[i]

# ── minutes two ways, each scaled so a team adds to 240
mf = ["m3", "m5", "m10", "mseason", "start10", "vacated", "vac_pos", "b2b", "early", "mprev"]; P = D[~D.dnp & (D["min"] > 0)].copy(); Q = P[mf].fillna(P[mf].median()).assign(st=P.starter.astype(float), k=1.0, st_v=P.starter * P.vacated.fillna(0)).values
P["mp"] = np.nan
for s in range(1, len(SS)): tr = (P.si < s).values; te = (P.si == s).values; b = np.linalg.lstsq(Q[tr], P["min"].values[tr], rcond=None)[0]; P.loc[te, "mp"] = Q[te] @ b
P = P[P.si > 0]; P["mp"] = P.mp.clip(1, 42); P = P[P.groupby(["gid", "team"]).mp.rank(ascending=False, method="first") <= 10]
P["mp"] *= 240 / P.groupby(["gid", "team"]).mp.transform("sum"); played = P[["gid", "team", "pid", "mp"]].assign(i=P.index)
rows = []; hist = {}; last_i = {}
for (gid, team), g in D.groupby(["gid", "team"], sort=False):            # D is in date order
    h = hist.setdefault(team, []); use = {}
    for k, gm in enumerate(reversed(h[-10:])):
        for p, m in gm.items(): use[p] = use.get(p, 0) + m * 0.85 ** k
    if use and g.si.iloc[0] > 0:
        L = sorted(use.items(), key=lambda x: -x[1])[:10]; z = sum(v for _, v in L); rows += [(gid, team, p, 240 * v / z, last_i[p]) for p, v in L if p in last_i]
    for p, m, i in zip(g.pid.values, g["min"].values, g.index.values):
        if m > 0: last_i[p] = i
    h.append({p: m for p, m in zip(g.pid.values, g["min"].values) if m > 0})
blind = pd.DataFrame(rows, columns=["gid", "team", "pid", "mp", "i"])
on = set(zip(D.gid[D["min"] > 0], D.pid[D["min"] > 0])); report = blind[[k in on for k in zip(blind.gid, blind.pid)]].copy(); report["mp"] *= (240 / report.groupby(["gid", "team"]).mp.transform("sum")).clip(upper=1.6)
print(f"men in the usual rotation who sat: {1 - len(report) / len(blind):.3f}")
print(f"minutes per man, typical miss with who played known: {np.sqrt(((P['mp'] - P['min']) ** 2).mean()):.2f}   {time.time() - T0:.0f}s")

# ── score-only ratings, updated game by game
def ratings(k, keep, yh=None, ya=None):
    yh, ya = (H.pts, H.pts_a) if yh is None else (yh, ya)
    o, d = {}, {}; O = np.zeros((len(H), 4)); lg = 112.0; s0 = 0
    for i, (h, a, s, ph, pa) in enumerate(zip(H.team, H.team_a, H.si, yh, ya)):
        if s != s0: o = {t: v * keep for t, v in o.items()}; d = {t: v * keep for t, v in d.items()}; s0 = s
        oh, dh, oa, da = o.get(h, 0), d.get(h, 0), o.get(a, 0), d.get(a, 0); O[i] = oh, dh, oa, da
        eh, ea = ph - (lg + oh + da + 1.2), pa - (lg + oa + dh - 1.2); lg += .01 * (eh + ea) / 2
        o[h] = oh + k * eh; d[a] = da + k * eh; o[a] = oa + k * ea; d[h] = dh + k * ea
    return O
best = min(((np.sqrt(((H.m - (O[:, 0] - O[:, 1] - O[:, 2] + O[:, 3]) - 2.2) ** 2)[H.si.between(1, 2)].mean()), k, kp) for k in (.04, .06, .08) for kp in (.5, .7) for O in [ratings(k, kp)])); O = ratings(best[1], best[2]); print("score-only rating picked on the first seasons: step, carry =", best[1:])

# the same ratings fed yesterday's closing lines instead of scores: what the market thought of each team going in
ci = H.cm.notna() & H.ct.notna(); LO = ratings(.15, .8, ((H.ct + H.cm) / 2).where(ci, H.pts), ((H.ct - H.cm) / 2).where(ci, H.pts_a))

# ── a man's effect beyond his box line: ridge on minutes shares, residual after the box model, refit monthly on the past
def lineup(M):
    V = R[M.i.values] * M.mp.values[:, None]; A = pd.DataFrame(V, columns=ST); A["gid"], A["team"] = M.gid.values, M.team.values; return A.groupby(["gid", "team"]).sum()
def side(A, col): return A.reindex(pd.MultiIndex.from_arrays([H.gid, H[col]])).values
act = D[D["min"] > 0]; act = act.assign(sh=act["min"] / act.groupby(["gid", "team"])["min"].transform("sum") * 5); gi = {g: i for i, g in enumerate(H.gid)}
sg = np.where(act.home, 1.0, -1.0); act = act.assign(g=act.gid.map(gi), x=act.sh * sg).dropna(subset=["g"]); mon = (H.date.str[:7]).values
actual = lineup(act.assign(mp=act.sh * 48, i=act.index)[["gid", "team", "pid", "mp", "i"]]); BA = side(actual, "team") - side(actual, "team_a")
def ridge(X, y, l): X = np.column_stack([np.ones(len(X)), X]); Z = l * np.eye(X.shape[1]); Z[0, 0] = 0; return np.linalg.solve(X.T @ X + Z, X.T @ y)
def fit_scaled(X, y, Xt, l=20.0):
    mu, sd = X.mean(0), X.std(0) + 1e-9; b = ridge((X - mu) / sd, y, l); return b[0] + ((Xt - mu) / sd) @ b[1:], b[1:]
pcodes = {p: j for j, p in enumerate(act.pid.unique())}; gx, px, vx = act.g.values.astype(int), act.pid.map(pcodes).values, act.x.values; ym = H.m.values.astype(float)
imp = {}
for mo in sorted(set(mon)):
    upto = mon < mo; f = np.where(upto)[0]; f = f[f >= max(0, len(f) - 2600)]
    if len(f) < 600: imp[mo] = np.zeros(len(pcodes)); continue
    pr, _ = fit_scaled(BA[f], ym[f], BA[f]); r = ym[f] - pr; w = 0.5 ** ((len(f) - np.arange(len(f))) / 1000); pos = -np.ones(len(H), int); pos[f] = np.arange(len(f)); k = pos[gx] >= 0
    X_ = np.zeros((len(f), len(pcodes))); X_[pos[gx][k], px[k]] = vx[k]; use = np.abs(X_).sum(0) > 0; Xs = X_[:, use] * np.sqrt(w)[:, None]; A = Xs @ Xs.T + 120.0 * np.eye(len(f)); e = np.zeros(len(pcodes)); e[use] = Xs.T @ np.linalg.solve(A, r * np.sqrt(w)); imp[mo] = e
print(f"player effects for {len(imp)} months   {time.time() - T0:.0f}s")

# ── the layered model, walk-forward by season
def impact(M):
    gm = M.gid.map(gi); ok = gm.notna().values; v = np.zeros(len(M)); mm = mon[gm[ok].astype(int).values]; pj = M.pid.map(pcodes).values[ok].astype(int); v[ok] = [imp[a][b] for a, b in zip(mm, pj)]
    return pd.Series(v * M.mp.values / 48).groupby([M.gid.values, M.team.values]).sum()
def usual(A):                                                              # the team's own lineups so far (last ~15 games)
    a = A.reset_index(); a.columns = ["gid", "team"] + list(a.columns[2:]); a["d"] = a.gid.map(H.set_index("gid").date); a = a.sort_values(["d", "gid"]); c = [x for x in a.columns if x not in ("gid", "team", "d")]
    u = a.groupby("team")[c].transform(lambda x: x.shift(1).ewm(halflife=8).mean()); u[["gid", "team"]] = a[["gid", "team"]]; return u.set_index(["gid", "team"])[c]
b2 = np.nan_to_num((H.b2b - H.b2b_a).values.astype(float)); sc_m = np.column_stack([O[:, 0] - O[:, 1], O[:, 2] - O[:, 3], b2]); sc_t = np.column_stack([O.sum(1), O[:, 0] + O[:, 2], np.nan_to_num((H.b2b + H.b2b_a).values.astype(float))])
UA = usual(actual); out = {}
def before(v, days):                                                       # the league's level through YESTERDAY (a same-day game never sees another's score or line)
    d = pd.Series(v).groupby(H.date.values).mean().sort_index(); return pd.Series(H.date).map(d.ewm(halflife=days).mean().shift(1)).fillna(220).values
for nm, M in (("played", played), ("report", report), ("blind", blind)):
    A = lineup(M); h, a = side(A, "team"), side(A, "team_a"); im = impact(M); ih, ia = side(im, "team"), side(im, "team_a"); dh, da = h - side(UA, "team"), a - side(UA, "team_a")
    sets = {"scores": (sc_m, sc_t), "box only": (h - a, h + a), "scores+box": (np.column_stack([sc_m, h - a]), np.column_stack([sc_t, h + a])),
            "+impact": (np.column_stack([sc_m, h - a, ih - ia]), np.column_stack([sc_t, h + a])), "+delta": (np.column_stack([sc_m, h - a, ih - ia, dh - da]), np.column_stack([sc_t, h + a, dh + da]))}
    for k, (Xm, Xt) in sets.items():
        pm, pt = np.full(len(H), np.nan), np.full(len(H), np.nan)
        gd = np.isfinite(Xm).all(1) & np.isfinite(Xt).all(1)
        for s in range(3, len(SS)):
            tr, te = gd & (H.si < s).values, gd & (H.si == s).values; pm[te], bm = fit_scaled(Xm[tr], ym[tr], Xm[te]); lv = H.t.values.astype(float); base = before(lv, 25); pt[te], bt = fit_scaled(Xt[tr], (lv - base)[tr], Xt[te]); pt[te] += base[te]
        out[(nm, k)] = (pm, pt)
        if k == "+impact" : print(nm, "margin weights (last fit, per sd):", dict(zip(["home rating", "away rating", "b2b"] + ST + ["impact"], bm.round(2))))
    # taught: trained to hit the CLOSE of past games (a far cleaner teacher than one final score), on past lines, scores and lineups
    lm = np.column_stack([LO[:, 0] - LO[:, 1], LO[:, 2] - LO[:, 3], sc_m, h - a, ih - ia, dh - da]); lt = np.column_stack([LO.sum(1), sc_t, h + a, dh + da])
    for k, Xm, Xt in (("past lines", lm[:, [0, 1, 4]], lt[:, [0, 3]]), ("lines+all", lm, lt)):
        pm, pt = np.full(len(H), np.nan), np.full(len(H), np.nan); gd = np.isfinite(Xm).all(1) & np.isfinite(Xt).all(1); cb = before(H.ct.fillna(220).values, 10)
        for s in range(3, len(SS)):
            tr, te = gd & (H.si < s).values & ci.values, gd & (H.si == s).values; pm[te], bm = fit_scaled(Xm[tr], H.cm.values[tr], Xm[te]); pt[te], _ = fit_scaled(Xt[tr], (H.ct.values - cb)[tr], Xt[te]); pt[te] += cb[te]
        out[(nm, k)] = (pm, pt)
ok = ci.values.copy()
for v in out.values(): ok &= np.isfinite(v[0]) & np.isfinite(v[1])
S = H.si.values[ok]; print(f"\nscored on {ok.sum()} games, {SS[S.min()]} to {SS[S.max()]}; close alone: margin {np.sqrt(((H.m - H.cm)[ok] ** 2).mean()):.3f}, total {np.sqrt(((H.t - H.ct)[ok] ** 2).mean()):.3f}")
def wt(y, c, p):
    d = p - c; Z = np.column_stack([np.ones(len(d)), d]); b = np.linalg.lstsq(Z, y - c, rcond=None)[0]; r = y - c - Z @ b; se = np.sqrt((r ** 2).sum() / (len(d) - 2) / ((d - d.mean()) ** 2).sum()); return b[1], b[1] / se
print(f"{'lineup':7s} {'model':11s} margin miss  weight (t)       total miss  weight (t)       margin weight by season")
for (nm, k), (pm, pt) in out.items():
    y, c, p = H.m.values[ok], H.cm.values[ok], pm[ok]; w = wt(y, c, p); y2, c2, p2 = H.t.values[ok], H.ct.values[ok], pt[ok]; w2 = wt(y2, c2, p2)
    print(f"{nm:7s} {k:11s} {np.sqrt(((y - p) ** 2).mean()):8.3f}   {w[0]:+.3f} ({w[1]:+.1f})   {np.sqrt(((y2 - p2) ** 2).mean()):8.3f}   {w2[0]:+.3f} ({w2[1]:+.1f})   " + " ".join(f"{SS[s][2:]} {wt(y[S == s], c[S == s], p[S == s])[0]:+.2f}" for s in sorted(set(S))))
print("\ndistance from the close (points), margin / total:"); [print(f"  {a:7s} {b:11s} {np.sqrt(((v[0] - H.cm)[ok] ** 2).mean()):.2f} / {np.sqrt(((v[1] - H.ct)[ok] ** 2).mean()):.2f}") for (a, b), v in out.items()]
def gain(a, b, j=0):
    y = (H.m if j == 0 else H.t).values[ok]; d = (y - out[a][j][ok]) ** 2 - (y - out[b][j][ok]) ** 2; q = pd.Series(d).groupby(H.date.values[ok]).sum(); return d.mean(), q.sum() / (q.std() * len(q) ** .5), [round(float(d[S == s].mean()), 1) for s in sorted(set(S))]
for a, b in ((("played", "scores"), ("played", "+impact")), (("report", "scores"), ("report", "+impact")), (("blind", "scores"), ("blind", "+impact")), (("blind", "past lines"), ("blind", "lines+all")), (("played", "past lines"), ("played", "lines+all"))):
    for j, w in ((0, "margin"), (1, "total")): g_, t_, by = gain(a, b, j); print(f"players on top of {a[1]} ({a[0]}) {w}: squared miss -{g_:.2f} (t {t_:.1f}), by season {by}")
pd.DataFrame({"gid": H.gid, "date": H.date, "si": H.si, "m": H.m, "t": H.t, "cm": H.cm, "ct": H.ct, **{f"{a}|{b}|m": v[0] for (a, b), v in out.items()}, **{f"{a}|{b}|t": v[1] for (a, b), v in out.items()}}).to_pickle(os.path.join(HERE, ".cache", "nba_lines_oos.pkl")); print(f"{time.time() - T0:.0f}s")
