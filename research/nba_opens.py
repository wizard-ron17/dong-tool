"""Opening lines against our no-news NBA lines (research, 12/30).   python3 research/nba_opens.py [fetch]
ESPN keeps open and close per book from 2023-24 on. Question: when ours disagrees with the OPEN, does the line move our way, and does the bet win?

RESULT on cleaned openers (~3,650 games): with no news about tonight, no: the line drifts our way a little (.12 of the gap on spreads, .20 on totals)
and the bets win 50%. Knowing who played, 3+ points off the opening spread won 54.5% (674 bets, 2.3 sd; hindsight, a best case): knowing
only who sat, as an injury report tells you: 51.5% (646 bets), under the 52.4 it takes. No proven edge on openers. Raw openers showed 64-67% winners: all bad data."""
import json, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np, pandas as pd
HERE = os.path.dirname(os.path.abspath(__file__)); C = os.path.join(HERE, ".cache", "nba_opens.json"); H = pd.read_pickle(os.path.join(HERE, ".cache", "nba_lines_oos.pkl")); H = H[H.si >= 5].copy(); H["gid"] = H.gid.astype(str)
O = json.load(open(C)) if os.path.exists(C) else {}
def one(g):
    try: o = json.loads(subprocess.run(["curl", "-s", "-m", "20", f"https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/events/{g}/competitions/{g}/odds?limit=50"], capture_output=True, text=True).stdout)
    except Exception: return g, None
    if "items" not in o: return g, None
    f = lambda x: float(x) if x not in (None, "", "OFF") and x != "EVEN" else None; r = []
    for i in o["items"]:
        if "Live" in i["provider"]["name"]: continue
        s = lambda k: ((i.get("homeTeamOdds") or {}).get(k) or {}).get("pointSpread", {}).get("american"); t = lambda k: ((i.get(k) or {}).get("total") or {}).get("american")
        try: r.append([i["provider"]["name"], f(s("open")), f(s("close")), f(t("open")), f(t("close"))])
        except ValueError: pass
    return g, r
if "fetch" in sys.argv:
    need = [g for g in H.gid if g not in O]
    with ThreadPoolExecutor(8) as e:
        for n, (g, r) in enumerate(e.map(one, need)):
            if r is not None: O[g] = r
    json.dump(O, open(C, "w")); print("fetched", len(need), "have", len(O))
# Openers are dirty: ESPN BET's of October to 12/05/2024 were posted long before the games (27% of totals moved 8+), and single books carry wrong
# numbers (245.5 where six others had 235). So: the middle of the books, that stretch left out, and any move past 7 points / 10 on the total dropped
# (it also drops real news games, so it can only hurt us).
def pick(r):
    r = [x for x in r if None not in x[1:3]]; m = lambda j: (lambda v: float(np.median(v)) if v else None)([x[j] for x in r if x[j] is not None]); return [r[0][0], m(1), m(2), m(3), m(4)] if r else [None] * 5
B = pd.DataFrame([pick(O.get(g, [])) for g in H.gid], columns=["book", "os", "cs", "ot", "ct2"], index=H.index); H = H.join(B); H["om"], H["cm2"] = -H.os, -H.cs
print("games", len(H), "with an open", H.om.notna().sum(), H.book.value_counts().to_dict(), "| our close vs this book's", f"off by over 1.5: {((H.cm - H.cm2).abs() > 1.5).mean():.3f}", "| typical move", round(float((H.cm2 - H.om).abs().mean()), 2), "total", round(float((H.ct2 - H.ot).abs().mean()), 2))
H = H[H.om.notna() & H.cm2.notna() & ~H.date.between("2024-10-01", "2024-12-05")]
for a, b, w in (("om", "cm2", 7), ("ot", "ct2", 10)): k = (H[a] - H[b]).abs() > w; print(f"dropped, {a} moved over {w}:", int(k.sum())); H.loc[k, a] = np.nan
print("typical miss, open / close: spread", *[round(float(np.sqrt(((H.m - H[c])[H.om.notna()] ** 2).mean())), 3) for c in ("om", "cm2")], "total", *[round(float(np.sqrt(((H.t - H[c])[H.ot.notna()] ** 2).mean())), 3) for c in ("ot", "ct2")])
def reg(y, x): x = x - x.mean(); y = y - y.mean(); b = (x * y).sum() / (x * x).sum(); r = y - b * x; return f"{b:+.3f} (t {b / np.sqrt((r ** 2).sum() / (len(x) - 2) / (x * x).sum()):.1f})"
for nm in ("blind|scores", "blind|+impact", "blind|past lines", "blind|lines+all", "report|lines+all", "played|lines+all"):
    for w, op, cl, res in (("m", "om", "cm2", "m"), ("t", "ot", "ct2", "t")):
        d = H[H[op].notna() & H[cl].notna()]; g = d[f"{nm}|{w}"] - d[op]; print(f"\n{nm} {'spread' if w == 'm' else 'total'}: line moves our way {reg(d[cl] - d[op], g)}, result against the open {reg(d[res] - d[op], g)}, by season", " ".join(reg(d[res][d.si == s] - d[op][d.si == s], g[d.si == s]) for s in sorted(d.si.unique())))
        for th in ((2, 3, 4, 6) if w == "m" else (3, 5, 7, 9)):
            k = g.abs() >= th; q = d[k]; sg = np.sign(g[k]); x = sg * (q[res] - q[op]); win, los = (x > 0).sum(), (x < 0).sum(); mv = sg * (q[cl] - q[op]); print(f"   {th}+ off the open: {k.sum()} bets, won {win / (win + los) * 100:.1f}% {(lambda z: f'[{z:+.1f} sd]')((win - los * 1.0) / np.sqrt(max(win + los, 1)))} (need 52.4), {(win * 100 / 110 - los) / k.sum() * 100:+.1f}% a bet | line moved {mv.mean():+.2f} our way", end="")
        print()

# does ours size an absence the way the market does? close less our no-news line, on how far the lineup moved ours
d0 = H[H.cm2.notna() & H.ct2.notna()]
for a in ("report", "played"):
    for w, cl, res in (("m", "cm2", "m"), ("t", "ct2", "t")):
        x = d0[f"{a}|lines+all|{w}"] - d0[f"blind|lines+all|{w}"]; print(f"\n{a} {'spread' if w == 'm' else 'total'}: lineup moves ours {x.abs().mean():.2f} on average; market moves {reg(d0[cl] - d0[f'blind|lines+all|{w}'], x)} for each 1 of ours; results {reg(d0[res] - d0[f'blind|lines+all|{w}'], x)}", end="")
print("\nweight against the close by month, no news:", {int(m): reg(g[f"m"] - g.cm2, g["blind|lines+all|m"] - g.cm2) for m, g in d0.groupby(d0.date.str[5:7])})
