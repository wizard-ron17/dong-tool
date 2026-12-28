"""Backs out / backs returning: does the team's vacated work say more than the snap-share role step?

Live miss (2026 weeks 14-16 against the close): RB rushing log loss .731 vs the market's .671, and the worst rows
were backups starting for an absent lead back, priced near their backup number.

For each back in tonight's room, over his team's last 3 games:
  vac = carries per game that went to backs who are NOT in tonight's pool (fades by itself once the room has reset)
  ret = usual carries (2-season prior) of backs in tonight's pool x the share of those games they missed
  up   = log((c + vac * share) / c),  c = his last-3 carries + .5, share = c / the present room's c
  down = log(T / (T + ret)) for everyone but the returner, T = the present room's recent carries
Correction on the shipped projection (raw fit, role features x sqrt(x), mean x^role_mu): mu * exp(a*up + b*down),
fitted on earlier seasons only, scored 2019-2025.     python3 research/backfield.py [--export]
"""
import os, sys, json, warnings
warnings.filterwarnings("ignore")
import numpy as np, pandas as pd
sys.path.insert(0, os.path.dirname(__file__))
import yards as Y
from role_adjust import adjust
HERE = os.path.dirname(os.path.abspath(__file__))

def room(sk, wt="car", pos=("RB", "FB")):
    s = sk[sk.position.isin(pos)][["game_id", "season", "week", "team", "pid", wt, wt + "_prior", wt + "_l3"]].copy()
    out = []
    for (_, tm), g in s.groupby(["season", "team"], sort=False):
        weeks = sorted(g.week.unique()); by = {w: h for w, h in g.groupby("week")}
        for i, w in enumerate(weeks):
            h = by[w]; prev = [by[k] for k in weeks[max(0, i - 3):i]]
            now = set(h.pid)
            if not prev:
                out.append(h.assign(vac=0.0, ret=0.0, up=0.0, down=0.0)); continue
            n = len(prev)
            vac = sum(p[~p.pid.isin(now)][wt].sum() for p in prev) / n
            miss = {p: sum(p not in set(q.pid) for q in prev) / n for p in now}
            r = h.pid.map(miss) * h[wt + "_prior"]
            c = h[wt + "_l3"] + .5; share = c / c.sum(); T = c.sum()
            ro = r.sum() - r                                            # returners other than himself
            out.append(h.assign(vac=vac, ret=ro, up=np.log((c + vac * share) / c), down=np.log(T / (T + ro))))
    return pd.concat(out)[["game_id", "pid", "vac", "ret", "up", "down"]]

def base(sk, adj, key, g):
    lab, y, pop, fs = Y.MARKETS[key]
    raw = sk[pop(sk) & (sk.games_prior >= 3)].dropna(subset=fs + [y])
    ad = adj.set_index(["game_id", "pid"]).loc[list(zip(raw.game_id, raw.pid))].reset_index()
    lr, la = (Y.logged(raw, fs), Y.logged(ad, fs)) if key in Y.LOG_MARKETS else (raw, ad)
    parts = []
    for s in range(2018, 2026):
        tr, te = lr[lr.season < s], la[la.season == s]
        mu_tr, mu = Y.fit_predict(tr, te, fs, y)
        o = ad[ad.season == s].copy(); o["mu"] = mu * o.x ** g; o["y"] = o[y]; parts.append(o)
    return pd.concat(parts)

def fit(t, cols, ridge=2.0):
    X = t[cols].to_numpy(float); b = np.zeros(len(cols)); a = 0.0; y = t.y.clip(lower=0).to_numpy() / 10; m = t.mu.to_numpy() / 10
    Z = np.column_stack([np.ones(len(X)), X]); B = np.zeros(Z.shape[1])
    for _ in range(40):
        mu = m * np.exp(np.clip(Z @ B, -3, 3)); R = np.eye(len(B)) * ridge; R[0, 0] = 0
        st = np.linalg.solve(Z.T @ (Z * mu[:, None]) + R, Z.T @ (y - mu) - R @ B); B += st
        if abs(st).max() < 1e-7: break
    return B

if __name__ == "__main__":
    d = Y.load_pbp(port=True); sk, _ = Y.skill_frame(d)
    a = adjust(sk); a["s"] = np.sqrt(a.x)
    for c in ("snap_l3", "share_l3", "car_l3", "ryds_l3", "rush_l3", "rr_l3"): a[c] *= a.s
    R = room(sk); M = json.load(open(os.path.join(HERE, "depth_model.json"))); res = {}
    for key, g in (("rush", .2), ("rr", .3)):
        t = base(sk, a, key, g).merge(R, on=["game_id", "pid"], how="left")
        if key == "rr": t = t[t.position == "RB"]
        t["st"] = 0.0
        for c in ("vac", "ret", "up", "down"): t[c] = t[c].fillna(0)
        print(f"\n== {key} (RB) n={len(t)}")
        for lab, q in (("vac 0-2", t.vac < 2), ("vac 2-6", t.vac.between(2, 6)), ("vac 6-12", t.vac.between(6, 12)), ("vac 12+", t.vac > 12), ("ret 0-3", t.ret < 3), ("ret 3-8", t.ret.between(3, 8)), ("ret 8+", t.ret > 8)):
            h = t[q]; print(f"  {lab:9s} n={len(h):5d} actual/proj {h.y.sum() / h.mu.sum():.3f}  proj {h.mu.mean():.1f}")
        for cols in (["up"], ["up", "down"]):
            ps = []
            for s in range(2019, 2026):
                B = fit(t[t.season < s], cols); e = t[t.season == s].copy()
                B0 = np.log(t[t.season < s].y.sum() / t[t.season < s].mu.sum())
                e["m0"] = e.mu * np.exp(B0); e["m1"] = e.mu * np.exp(B[0] + e[cols].to_numpy() @ B[1:]); ps.append(e)
            e = pd.concat(ps); dv = lambda y, m: 2 * (np.where(y > 0, y * np.log(np.clip(y, 1e-9, None) / m), 0) - (y - m)) / 10
            yy = e.y.clip(lower=0)
            # a line hung near the corrected median, priced by each version from its own out-of-sample ratio table
            def pov(mm):
                L = np.floor(.87 * (e.m0 * e.m1) ** .5) + .5; out = np.zeros(len(e))
                for s in range(2019, 2026):
                    k = (e.season != s).to_numpy(); ed, bk = Y.ratio_table(e[k].assign(mu=mm[k], yy=e.y[k]), "y")
                    out[~k] = Y.p_over_tab(L[~k].to_numpy(), mm[~k].to_numpy(), ed, bk)
                return out, (e.y > L).to_numpy(float)
            (p0, o), (p1, _) = pov(e.m0), pov(e.m1); L = lambda p: -(o * np.log(p) + (1 - o) * np.log(1 - p)); dd = L(p1) - L(p0)
            dm = (e.y - e.m1).abs() - (e.y - e.m0).abs(); hot = (e.vac >= 6).to_numpy()
            print(f"  {'+'.join(cols):8s} coef {np.round(B[1:], 3)}  MAE {(e.y-e.m0).abs().mean():.3f} -> {(e.y-e.m1).abs().mean():.3f} (t {dm.mean()/dm.std()*len(dm)**.5:+.1f})  LL {L(p0).mean():.4f} -> {L(p1).mean():.4f} (t {dd.mean()/dd.std()*len(dd)**.5:+.1f})"
                  f" | vac 6+: n {hot.sum()} LL {L(p0)[hot].mean():.4f} -> {L(p1)[hot].mean():.4f}, a/p {e.y[hot].sum()/e.m0[hot].sum():.3f} -> {e.y[hot].sum()/e.m1[hot].sum():.3f}")
            print("     by season t:", " ".join(f"{s}:{dm[e.season==s].mean():+.2f}" for s in range(2019, 2026)))
        res[key] = dict(zip(["c0", "up", "down"], map(float, fit(t, ["up", "down"])))); print("  final", res[key])
