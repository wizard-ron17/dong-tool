"""The public track record: every live price we posted before a game, against what happened, kept all season.

    python3 research/track_record.py [--local]        # daily in CI (.github/workflows/track-record.yml)

The sports' own frozen boards (calibration_watch.py's loaders) are the source, but some keep only ~30 days, so this accumulates:
research/track_state.json holds each market's counts by day (the last 40) and everything older folded into one total.
Writes research/track_record.json, what the Models page reads: per market n, average price, hit rate, the calibration bands,
AUC over the days still on file, and since when. Nothing is ever removed for looking bad: a market stays once it's listed.
"""
import json, os, sys
from datetime import date, timedelta
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import calibration_watch as W
EDGE = [0, .05, .1, .2, .35, .5, .65, .8, 1.0001]; NB = len(EDGE) - 1; KEEP = 40
# the loaders' market -> (sport, tool on the site, label)
A = {
 'MLB': {'Home runs': ('picks', 'Home runs'), 'Hits': ('hits', 'Hits'), 'Singles': ('hits', 'Singles'), 'Doubles': ('hits', 'Doubles'), 'Triples': ('hits', 'Triples'), 'Total bases': ('bases', 'Total bases'), 'Runs': ('runs', 'Runs'), 'RBIs': ('runs', 'RBIs'), 'H+R+RBI': ('runs', 'H+R+RBI'),
         'Batter strikeouts': ('pitcherks', 'Batter strikeouts'), 'Batter walks': ('pitcherwalks', 'Batter walks'), 'Steals': ('steals', 'Steals'), 'Pitcher strikeouts': ('pitcherks', 'Pitcher strikeouts'), 'Pitcher walks': ('pitcherwalks', 'Pitcher walks'),
         'Outs': ('starters', 'Outs'), 'Hits allowed': ('starters', 'Hits allowed'), 'Earned runs': ('starters', 'Earned runs')},
 'NHL': {'Anytime goal': ('picks', 'Anytime goal'), '2+ goals': ('picks', '2+ goals'), 'Hat trick': ('picks', 'Hat trick'), 'First goal': ('picks', 'First goal'), 'Last goal': ('picks', 'Last goal'),
         '1st-period goal': ('picks', '1st-period goal'), 'Power-play goal': ('picks', 'Power-play goal'), 'Shots on goal over the line': ('shots', 'Shots on goal'), 'Hits over the line': ('hits', 'Hits'),
         'Blocks over the line': ('blocks', 'Blocked shots'), 'Saves over the line': ('saves', 'Saves'), 'Goals allowed over the line': ('allowed', 'Goals allowed'),
         'Points over the line': ('points', 'Points'), 'Assists over the line': ('points', 'Assists'), 'PP points over the line': ('points', 'Power-play points')},
 'NBA': {'Threes 1+': ('threes', 'Made threes 1+'), 'Threes 2+': ('threes', 'Made threes 2+'), 'Threes 3+': ('threes', 'Made threes 3+'), 'PTS over the line': ('points', 'Points'), 'REB over the line': ('points', 'Rebounds'),
         'AST over the line': ('points', 'Assists'), 'PRA over the line': ('points', 'PRA'), 'STL over the line': ('stocks', 'Steals'), 'BLK over the line': ('stocks', 'Blocks'), 'STK over the line': ('stocks', 'Steals + blocks'),
         'First basket': ('first', 'First basket'), 'Double-double': ('doubles', 'Double-double'), 'Triple-double': ('doubles', 'Triple-double')},
 'NFL': {'Anytime TD': ('picks', 'Anytime TD'), '2+ TDs': ('picks', '2+ TDs'), 'First TD': ('picks', 'First TD'), 'Last TD': ('picks', 'Last TD'), 'Passing TDs 1+': ('picks', 'Passing TDs 1+'), 'Passing TDs 2+': ('picks', 'Passing TDs 2+'),
         'Passing TDs 3+': ('picks', 'Passing TDs 3+'), 'Receptions over the line': ('receptions', 'Receptions'), 'Completions over the line': ('completions', 'Completions'), 'Interceptions 1+': ('interceptions', 'Interceptions 1+'),
         'Interceptions 2+': ('interceptions', 'Interceptions 2+')},
}
SOC = {'Anytime goal': ('goals', 'Anytime goal'), 'First goal': ('goals', 'First goal'), '2+ goals': ('goals', '2+ goals'), 'Hat trick': ('goals', 'Hat trick'), 'Assist': ('assists', 'Assist'), 'Card': ('cards', 'To be booked'), **{f'Shots {k}+': ('shots', f'Shots {k}+') for k in (1, 2, 3)}, **{f'Shots on target {k}+': ('shots', f'On target {k}+') for k in (1, 2, 3)}}


def rows():
    """{'NHL|picks|Anytime goal': [(day, price, hit)]}; soccer's leagues pooled."""
    out = {}
    for sp, fn in W.SPORTS.items():
        if sp == 'Soccer': continue
        try: M = fn()
        except Exception as e: print(f'{sp}: not read ({e})'); continue
        s, names = ('Soccer', SOC) if sp in W.SOC else (sp, A[sp])
        for m, L in M.items():
            if m not in names: print('unlisted market', sp, m); continue
            nav, lab = names[m]; out.setdefault(f'{s}|{nav}|{lab}', []).extend(L)
    return out


def main():
    sf, of = os.path.join(HERE, 'track_state.json'), os.path.join(HERE, 'track_record.json')
    try: S = json.load(open(sf))
    except Exception: S = {}
    R = rows(); today = date.today().isoformat(); cut = (date.today() - timedelta(days=KEEP)).isoformat(); out = []
    for k, L in R.items():
        st = S.setdefault(k, {'from': None, 'upto': '', 'old': [0.0] * (3 * NB), 'days': {}}); D = {}
        for d, p, y in L:
            if d <= st['upto'] or d >= today: continue                            # folded already; today is still being played
            b = D.setdefault(d, [0.0] * (3 * NB)); i = int(np.searchsorted(EDGE, p, side='right')) - 1; i = min(max(i, 0), NB - 1)
            b[3 * i] += 1; b[3 * i + 1] += p; b[3 * i + 2] += y
        for d, b in D.items(): st['days'][d] = [round(x, 4) for x in b]
        for d in sorted(st['days']):
            if d < cut: st['old'] = [round(a + b, 4) for a, b in zip(st['old'], st['days'].pop(d))]; st['upto'] = max(st['upto'], d)
        first = min([x for x in (st['from'], *D) if x] or [None], default=None); st['from'] = first
    for k, st in S.items():
        T = np.array(st['old']) + sum((np.array(b) for b in st['days'].values()), np.zeros(3 * NB)); n = T[0::3].sum()
        if n < 30: continue
        sp, nav, lab = k.split('|'); P = np.array([p for _, p, _ in R.get(k, [])]); Y = np.array([y for _, _, y in R.get(k, [])], float)
        auc = W.auc(P, Y) if len(P) > 100 else None
        bands = [[f'{EDGE[i]:.0%}-{min(EDGE[i + 1], 1):.0%}'.replace('%-', '-'), int(T[3 * i]), round(T[3 * i + 1] / T[3 * i], 4), round(T[3 * i + 2] / T[3 * i], 4)] for i in range(NB) if T[3 * i] >= 25]
        out.append({'s': sp, 't': nav, 'm': lab, 'n': int(n), 'p': round(T[1::3].sum() / n, 4), 'h': round(T[2::3].sum() / n, 4), 'from': st['from'], 'auc': round(auc, 3) if auc else None, 'b': bands})
    order = {f'{s}|{nav}|{lab}': i for i, (s, nav, lab) in enumerate([(s, *v) for s, X in A.items() for v in X.values()] + [('Soccer', *v) for v in SOC.values()])}
    out.sort(key=lambda r: order.get(f"{r['s']}|{r['t']}|{r['m']}", 999))
    json.dump(S, open(sf, 'w'), separators=(',', ':')); json.dump({'at': today, 'rows': out}, open(of, 'w'), separators=(',', ':'))
    print(f"{len(out)} markets, {sum(r['n'] for r in out):,} graded prices")
    for r in out: print(f"  {r['s']:7s} {r['m']:22s} n {r['n']:7,} priced {r['p']:.1%} hit {r['h']:.1%} since {r['from']}")


if __name__ == '__main__': main()
