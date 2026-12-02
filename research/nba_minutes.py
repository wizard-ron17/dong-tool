"""Minutes: the NBA's snap share / ice time (research).

    python3 research/nba_minutes.py

nba_dispersion.py showed that given his minutes, most box stats are close to
Poisson — the pre-game variance IS minutes. So every NBA ladder rests on a
minutes projection. Target: minutes in a game he plays (books void a prop
when a player sits). Everything below is knowable before tip:

  recent     minutes over his last 3 / 5 / 10 played games, season to date,
             last season (all strictly before this game)
  role       starting tonight (lineups post ~30 min before tip — shown both
             with and without it), share of his last 10 he started
  vacated    minutes his rotation teammates usually play (last-10 average,
             10+ min players) who are out tonight — the NFL "mates out"
  script     |spread| (blowouts sit starters) and its interaction with
             starting; team back-to-back; days since his last game
Least squares on his minutes, fit on earlier seasons, scored on the next.
Baselines: last-5 average and season average. Reports MAE / RMSE and the
residual spread, which the ladders need (a minutes distribution, not a point).
"""
import glob, json, os
import numpy as np
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "nba_minutes.parquet")


def load(complete=False):
    """Every cached box row, absences as the box lists them (the shipped minutes fit). complete=True (12/02) adds the
    absences ESPN's box omits (inactives, 12-25% of team-games), inferred: a player missing from a team's box between
    two games he played for it sat it (also across a summer), and in the latest season, after his last game.
    NOT for the minutes fit: research/nba_minutes_absences.py fit on complete absences beat the box fit in research
    (t +24) but would have put the LIVE build ~1.1 min low (11/13-11/30 boards: live bias -0.01 as shipped). The build
    can't know coach's-decision absences; the box-listed fit + the 11/13 depth rule already match what it knows."""
    raw = _load_box()
    return pd.concat([raw, inferred_rows(raw)], ignore_index=True) if complete else raw


def inferred_rows(raw):
    """Absences the box didn't list, as DNP rows with load()'s columns."""
    P = features(raw)
    have = set(zip(P.gid, P.pid))
    tg = P.drop_duplicates(["gid", "team"])[["team", "tn", "gid"]].sort_values(["team", "tn"])
    by_team = {t: g.reset_index(drop=True) for t, g in tg.groupby("team")}
    meta = raw.drop_duplicates(["gid", "team"]).set_index(["gid", "team"])[["date", "season", "type", "home", "spread", "opp", "total"]]
    last_season = P.season.max(); add = []
    pl = P[~P.dnp].sort_values(["pid", "date", "gid"])[["pid", "name", "pos", "team", "tn", "season"]]
    for pid, L in pl.groupby("pid", sort=False):
        L = L.values.tolist()
        for k, (_, name, pos, team, tn, season) in enumerate(L):
            nx = L[k + 1] if k + 1 < len(L) else None
            if nx is not None and nx[3] == team: hi = nx[4]
            elif nx is None and season == last_season: hi = 1e9
            else: continue
            T = by_team[team]
            for gid in T[(T.tn > tn) & (T.tn < hi)].gid:
                if (gid, pid) in have: continue
                add.append({"gid": gid, "team": team, "pid": pid, "name": name, "pos": pos, "starter": False, "dnp": True,
                            "min": 0.0, **meta.loc[(gid, team)].to_dict()})
    return pd.DataFrame(add)


def _load_box():
    rows = []
    for f in glob.glob(os.path.join(HERE, ".cache", "nba", "*", "*.json")):
        d = json.load(open(f)); g = d["game"]
        sp = g.get("spread")
        for p in d["players"]:
            home = p["team"] == g["home"]
            rows.append({"gid": g["id"], "date": g["date"], "season": g["season"], "type": g["type"], "team": p["team"],
                         "home": home, "spread": (sp if home else -sp) if sp is not None else np.nan,   # his team's line (negative = favoured)
                         "pid": p["pid"], "name": p["name"], "pos": p.get("pos"), "starter": p["starter"],
                         "dnp": p["dnp"] or not (p.get("min") or 0) > 0, "min": p.get("min") or 0.0,
                         "opp": g["away"] if home else g["home"], "total": g.get("total"),
                         **{k: p.get(k) for k in ("pts", "fgm", "fga", "tpm", "tpa", "ftm", "fta", "oreb", "dreb", "reb", "ast", "stl", "blk", "to")}})
    return pd.DataFrame(rows)


def features(P):
    P = P.sort_values(["pid", "date", "gid"]).reset_index(drop=True)
    P["dt"] = pd.to_datetime(P.date)
    played = P[~P.dnp].copy()
    g = played.groupby("pid")["min"]
    for n in (3, 5, 10):
        played[f"m{n}"] = g.transform(lambda s: s.shift(1).rolling(n, min_periods=1).mean())
    played["start10"] = played.groupby("pid").starter.transform(lambda s: s.astype(float).shift(1).rolling(10, min_periods=1).mean())
    played["n_prior"] = played.groupby(["pid", "season"]).cumcount()
    played["mseason"] = played.groupby(["pid", "season"])["min"].transform(lambda s: s.shift(1).expanding().mean())
    # last season: REGULAR season only — the build's nba/priors.json carries regular-season totals
    last = played[played.type == 2].groupby(["pid", "season"])["min"].mean().rename("mprev").reset_index()
    seasons = sorted(P.season.unique()); nxt = {s: seasons[i + 1] for i, s in enumerate(seasons[:-1])}
    last["season"] = last.season.map(nxt); played = played.merge(last.dropna(), on=["pid", "season"], how="left")
    # carry each player's latest pre-game rolling minutes onto EVERY row (played or not), for vacated minutes
    P = P.merge(played[["gid", "pid", "m3", "m5", "m10", "start10", "n_prior", "mseason", "mprev"]], on=["gid", "pid"], how="left")
    P = P.sort_values(["pid", "date", "gid"])
    P["m10_any"] = P.groupby("pid").m10.transform(lambda s: s.ffill())
    # a DNP row carries his last-10 as it stood (the ffill from his last played game shifts by one game — close enough pre-game)
    # vacated = NEW absences only: rotation players (10+ min last-10) who played in one of the
    # team's last three games and are out tonight. A player out for months keeps his old
    # last-10, but his minutes were redistributed long ago — counting him hides the signal.
    tgo = P.drop_duplicates(["gid", "team"])[["team", "date", "gid"]].sort_values(["team", "date", "gid"])
    tgo["tn"] = tgo.groupby("team").cumcount()
    P = P.merge(tgo[["gid", "team", "tn"]], on=["gid", "team"], how="left")
    P = P.sort_values(["pid", "team", "tn"])
    P["played_tn"] = np.where(~P.dnp, P.tn, np.nan)
    P["last_played_tn"] = P.groupby(["pid", "team"]).played_tn.transform(lambda s: s.shift(1).ffill())
    new_out = P.dnp & (P.m10_any >= 10) & ((P.tn - P.last_played_tn) <= 3)
    vac = P[new_out].groupby(["gid", "team"]).m10_any.sum().rename("vacated")
    P = P.merge(vac, on=["gid", "team"], how="left"); P["vacated"] = P.vacated.fillna(0.0)
    # his share of it: same listed position as the absentee (G/F/C family)
    fam = lambda x: {"PG": "G", "SG": "G", "G": "G", "SF": "F", "PF": "F", "F": "F", "C": "C"}.get(x or "", "?")
    P["fam"] = P.pos.map(fam)
    vp = P[new_out].groupby(["gid", "team", "fam"]).m10_any.sum().rename("vac_pos")
    P = P.merge(vp, on=["gid", "team", "fam"], how="left"); P["vac_pos"] = P.vac_pos.fillna(0.0)
    # depth (research/nba_vacated.py, 11/04): who the team has tonight as a pre-game reader knows it, everyone listed
    # except the new absences above and anyone not seen in the team's last 3 games (long-term out). A bench player who
    # ends up sitting still counts: nobody knew. few_rot = rotation players (10+ min last 10) short of 9; slack = the
    # minutes they usually play short of 240, his share by his own last 10. Both also x bench (1 - start10) in the fit.
    # Who's known out is conservative: a rotation player counts as out only if he also missed the team's last game
    # (a continuing absence, on any injury report). A first-game absence (rest, a late scratch) counts as available,
    # since research can't tell which of those the report carried; fit on hindsight absences, the build (which knows
    # less) sat ~1.2 min low across a whole slate (11/04). Same gain either way: MAE 5.035 -> 4.842 vs 4.982 -> 4.797.
    long_out = P.dnp & ~((P.tn - P.last_played_tn) <= 3)
    P = P.sort_values(["pid", "team", "tn"])
    prev_dnp = P.groupby(["pid", "team"]).dnp.shift(1).fillna(False).astype(bool)
    known_out = new_out & prev_dnp
    A = P[~(known_out | long_out)]
    m10f = A.m10_any.fillna(0).clip(lower=0)
    dep = pd.DataFrame({"gid": A.gid, "team": A.team, "rot": (m10f >= 10).astype(int), "m": m10f}).groupby(["gid", "team"]).agg(n_rot=("rot", "sum"), m10_sum=("m", "sum")).reset_index()
    P = P.merge(dep, on=["gid", "team"], how="left")
    P["few_rot"] = (9 - P.n_rot.fillna(9)).clip(lower=0)
    P["slack_share"] = (240 - P.m10_sum.fillna(240)).clip(-60, 120) * P.m10_any.fillna(0) / P.m10_sum.fillna(240).clip(lower=1)
    # rest: days since his TEAM's last game (a player sitting out still gets his team's rest) —
    # what the build knows from the schedule
    tg = P.drop_duplicates(["gid", "team"])[["team", "dt", "gid"]].sort_values(["team", "dt"])
    gap = tg.groupby("team").dt.diff().dt.days
    tg["b2b"] = (gap == 1).astype(float); tg["rest"] = gap.clip(upper=7).fillna(7)
    P = P.merge(tg[["gid", "team", "b2b", "rest"]], on=["gid", "team"], how="left")
    return P


# the minutes model's inputs (the export and the build read the same list)
BASE_COLS = ["m3", "m5", "m10", "mseason", "mprev", "start10", "vacated", "vac_pos", "abs_sp", "b2b", "rest", "early",
             "few_rot", "slack_share", "few_rot_b", "slack_b"]


def depth_cols(D):
    """The depth inputs split by role: missing rotation players and the minutes to fill land on the bench."""
    bench = 1 - D.start10.fillna(0)
    D["few_rot_b"] = D.few_rot * bench; D["slack_b"] = D.slack_share * bench
    return D


def main():
    P = features(load())
    D = P[(~P.dnp) & P.m5.notna() & (P.type == 2)].copy()
    D["mprev"] = D.mprev.fillna(D.m10); D["mseason"] = D.mseason.fillna(D.m10)
    D["abs_sp"] = D.spread.abs().fillna(D.spread.abs().median())
    D["st"] = D.starter.astype(float)
    # early season: 1 in his first game, fading by his tenth — his windows then reach back past the summer
    # (playoff minutes, last spring's form). The build knows it: his regular-season games played so far.
    D["early"] = np.exp(-D.n_prior.fillna(0) / 3)
    D["st_x_sp"] = D.st * D.abs_sp
    D["vac_x_st"] = D.vacated * D.st
    depth_cols(D)
    base_cols = BASE_COLS
    with_st = base_cols + ["st", "st_x_sp", "vac_x_st"]
    seasons = sorted(D.season.unique())
    res = {k: [] for k in ("last 5", "season avg", "model, no lineup", "model + starting tonight")}
    for s in seasons[2:]:
        tr, te = D[D.season < s], D[D.season == s]
        y = te["min"].values
        res["last 5"].append(te.m5.values - y); res["season avg"].append(te.mseason.values - y)
        for name, cols in (("model, no lineup", base_cols), ("model + starting tonight", with_st)):
            X = np.column_stack([np.ones(len(tr))] + [tr[c].values for c in cols])
            b = np.linalg.lstsq(X, tr["min"].values, rcond=None)[0]
            Xe = np.column_stack([np.ones(len(te))] + [te[c].values for c in cols])
            res[name].append(Xe @ b - y)
            if name.startswith("model +"): D.loc[te.index, "mproj"] = Xe @ b
            else: D.loc[te.index, "mproj_nolu"] = Xe @ b
            if s == seasons[-1] and name.startswith("model +"): coef = dict(zip(["const"] + cols, b))
    D.to_parquet(OUT)                       # every row's walk-forward minutes projection, for the ladders
    # each club's totals per regular-season game from EVERY player who played (debuts included) —
    # the opponent "allowed" inputs, as the build accumulates them in nba/players.json
    Pl = P[(~P.dnp) & (P.type == 2)].copy()
    for c in ("pts", "reb", "ast", "stl", "blk", "tpm"): Pl[c] = Pl[c].astype(float).fillna(0)
    Pl.groupby(["gid", "team", "opp", "date", "season"])[["pts", "reb", "ast", "stl", "blk", "tpm"]].sum().reset_index().to_parquet(os.path.join(HERE, "nba_team_games.parquet"))
    print(f"{len(D):,} played regular-season games scored walk-forward from {seasons[2]}\n")
    print(f"{'minutes projection':28s} {'MAE':>6s} {'RMSE':>6s}")
    for k, v in res.items():
        e = np.concatenate(v); print(f"{k:28s} {np.abs(e).mean():6.2f} {np.sqrt((e ** 2).mean()):6.2f}")
    print("\nlast fit (with the lineup):")
    for k, v in coef.items(): print(f"  {k:10s} {v:+.3f}")
    e = np.concatenate(res["model + starting tonight"]); te = D[D.season.isin(seasons[2:])]
    print(f"\nresidual SD by projected band (the minutes distribution the ladders need):")
    proj = te["min"].values + e
    for lo, hi in ((0, 15), (15, 25), (25, 32), (32, 48)):
        m = (proj >= lo) & (proj < hi); print(f"  projected {lo}-{hi}: SD {e[m].std():.2f}  (n {m.sum():,})")
    V = te.assign(err=e)
    print(f"\nnew absences: {(te.vacated > 0).mean():.1%} of rows have some; the last-5 average misses by {(te.m5 - te['min'])[te.vacated >= 20].mean():+.2f} min when 20+ are vacated, the model by {V[V.vacated >= 20].err.mean():+.2f}")
    print(f"vacated minutes: rows with 20+ vacated, mean error {V[V.vacated >= 20].err.mean():+.2f} (n {(V.vacated >= 20).sum():,}) vs {V[V.vacated == 0].err.mean():+.2f} with none")


if __name__ == "__main__":
    main()
