"""Do our same-game prices come true? (12/29, built with the Pairs tool.) sgp_soccer.py and sgp_soccer_props.py fit each correlation by
likelihood, which takes both legs' prices as exact. They aren't: a side with four good attackers shares its goals between them, so two
men's prices are each a touch high together, and a pair priced off that correlation landed 8 to 18% less often than it said.
So the slip's correlations are set here instead: for each pair type, the one that makes the PRICE of the pair land as often as it says.
    python3 research/soccer_pairs_check.py          every key in parlay.js SGP_SOC: priced now, refit, and the refit tested on a season it
                                                    didn't see; writes sgp_soccer_price.json (--write: parlay.js too)
    python3 research/soccer_pairs_check.py --cards [--write]    player cards' pairs only (soccer_cards.py's prices), from independent: added
                                                    to SGP_SOC where the season it didn't see is priced better
    python3 research/soccer_pairs_check.py --three      a hat trick's pairs: too few to test on a season held out, so each keeps 2+ goals' number
                                                    (parlay.js socRho reads it so) unless that falls outside what the hat tricks themselves say
Run it once, straight after sgp_soccer.py / sgp_soccer_props.py's numbers go into parlay.js: 'slip' is whatever parlay.js holds."""
import os, sys, re, json, warnings
warnings.filterwarnings('ignore')
import numpy as np, pandas as pd
from concurrent.futures import ProcessPoolExecutor
from scipy.special import ndtri
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
from sgp_core import bvn
from sgp_soccer import LEAGUES, OUT
GRID = np.array([-.4, -.25, -.15, -.08, -.03, 0, .04, .09, .15, .22, .3, .4, .5, .6, .7, .8]); FL = {'g': .06, 'g2': .015, 'g3': .003, 'gf': .03, 'as': .05, 'sh': .15, 'sot': .15, 'cd': .05}; CAP = 160_000
def job(a):
    """Per game and season: how often both landed, and the summed price at each correlation. One refit is then a lookup."""
    name, p, q, hit, gid, sea, old = a; h, k = ndtri(p), ndtri(q); u, ix = np.unique(gid, return_inverse=True); ys = np.zeros(len(u)); ys[ix] = sea
    S = np.column_stack([np.bincount(ix, bvn(h, k, r) if r else p * q) for r in GRID]); H = np.bincount(ix, hit)
    def solve(m): c = S[m].sum(0); return float(np.interp(H[m].sum(), c, GRID))                                    # price rises with the correlation
    rng = np.random.default_rng(0); n = len(u); allg = np.ones(n, bool); r = solve(allg); B = [solve(rng.integers(0, n, n)) for _ in range(200)]; lo, hi = np.percentile(B, [2.5, 97.5])
    at = lambda m, r: H[m].sum() / np.interp(r, GRID, S[m].sum(0)); T = {}
    for s in (2025, 2026):
        tr, te = ys < s, ys == s
        if H[tr].sum() > 60 and H[te].sum() > 30: rt = solve(tr); T[s] = (rt, at(te, old), at(te, rt))
    return name, {'rho': round(r, 3), 'lo': round(lo, 3), 'hi': round(hi, 3), 'old': old, 'n': len(p), 'both': int(hit.sum()), 'ratioOld': round(at(allg, old), 3), 'test': T, 'ship': bool(lo > 0 or hi < 0)}
def main():
    js = open(os.path.join(HERE, '../parlay.js')).read(); js = js[js.index('const SGP_SOC'):]; js = js[:js.index('};')]
    KEYS = {k: (float(a), float(b)) for k, a, b in re.findall(r"'([\w|.]+)': \[(-?[\d.]+), (-?[\d.]+)\]", js)}
    CARDS = '--cards' in sys.argv
    if CARDS: KEYS = {k: (0., 0.) for k in ['same|cd|g', 'same|cd|as', 'same|cd|sh1.5', 'same|cd|sh2.5', 'same|cd|sh3.5', 'same|cd|sot0.5', 'same|cd|sot1.5'] + [f'{t}|cd|{k}' for t in ('team', 'opp') for k in ('cd', 'as', 'g', 'sh', 'sot')]}
    THREE = '--three' in sys.argv
    if THREE: KEYS = {k: KEYS.get(re.sub('sh3.5', 'sh2.5', re.sub('sh4.5', 'sh3.5', k.replace('sh2.5', 'x'))).replace('g3', 'g2') if k[:4] == 'same' else k.replace('g3', 'g2'), (0., 0.)) for k in ['same|g3|sh3.5', 'same|g3|sh4.5', 'same|gf|g3', 'same|as|g3'] + [f'{t}|{p}' for t in ('team', 'opp') for p in ('as|g3', 'g3|g', 'g3|gf', 'g3|g2', 'g3|sh', 'g3|sot')]}
    F = pd.concat([pd.read_parquet(OUT(l)) for l in LEAGUES]); F['gid'] = F.gid.astype(str); F['pid'] = F.pid.astype(str); F = F.drop_duplicates(['gid', 'pid']); F = F[~((F.goals > F.sots) | (F.sots > F.shots))]
    W = pd.read_parquet(os.path.join(HERE, '.cache/soccer/props-wf.parquet')).drop(columns=['goals', 'shots', 'sots', 'played', 'started', 'date', 'season', 'pos', 'team']); W['gid'] = W.gid.astype(str); W['pid'] = W.pid.astype(str)
    F = F.merge(W[W.two_pre.notna()].drop(columns=['lg']).drop_duplicates(['gid', 'pid']), on=['gid', 'pid'], how='left')
    Z = pd.read_parquet(os.path.join(HERE, '.cache/soccer/cards-wf.parquet'), columns=['gid', 'pid', 'card', 'card_pre', 'card_known']); Z['gid'] = Z.gid.astype(str); Z['pid'] = Z.pid.astype(str)
    F = F.merge(Z[Z.card_pre.notna()].drop_duplicates(['gid', 'pid']), on=['gid', 'pid'], how='left').reset_index(drop=True); has = F.two_pre.notna().values; hasC = F.card_pre.notna().values
    on = (F.bfirst == 1).values; rng = np.random.default_rng(1); PRICE = {'g': ('g', 'gk'), 'g2': ('two_pre', 'two_known'), 'g3': ('three_pre', 'three_known'), 'gf': ('first_pre', 'first_known'), 'as': ('ast_pre', 'ast_known'), 'cd': ('card_pre', 'card_known')}
    HIT = {'g': F.goals.values > 0, 'g2': F.goals.values > 1, 'g3': F.goals.values > 2, 'gf': (F['first'] == 1).values, 'as': (F.asts > 0).values, 'cd': (F.card == 1).values}
    def leg(k, z):
        if k in PRICE: return np.clip(np.nan_to_num(F[PRICE[k][z]].values), 1e-4 if k == 'g3' else .002, .998), HIT[k]
        m = re.match(r'(sh|sot)([\d.]+)?$', k); kind, L = m[1], m[2]; ln = [.5, 1.5, 2.5, 3.5, 4.5] if kind == 'sh' else [.5, 1.5, 2.5]; col = 'shots' if kind == 'sh' else 'sots'; sf = 'k' if z else ''
        if L: return np.clip(F[f'{kind}{L}{sf}'].values, .002, .998), F[col].values > float(L)
        A = np.clip(F[[f'{kind}{x}{sf}' for x in ln]].values, .002, .998); j = np.abs(A - .5).argmin(1); return A[np.arange(len(F)), j], F[col].values > np.array(ln)[j]
    I, J = [], []
    for ix in F.groupby('gid').indices.values(): a, b = np.triu_indices(len(ix), 1); I.append(ix[a]); J.append(ix[b])
    I, J = np.concatenate(I), np.concatenate(J); mate = F.team.values[I] == F.team.values[J]; gid, sea = F.gid.values, F.season.values; jobs = []; LEG = {}
    for key, old in KEYS.items():
        rel, a, b = key.split('|')
        for z in (0, 1):
            (pa, ha), (pb, hb) = LEG.setdefault((a, z), leg(a, z)), LEG.setdefault((b, z), leg(b, z)); need = any(k in ('g2', 'g3', 'gf', 'as') for k in (a, b)); ok = (has if need else True) & (hasC if 'cd' in (a, b) else True) & (on if 'gf' in (a, b) else True)
            if rel == 'same':
                m = ok & (pa > (.003 if THREE else .01)) & (pb > (.003 if THREE else .01)) & (F.g.values >= .02 if not need else True); x = y = np.flatnonzero(np.broadcast_to(m, len(F)))
            else:
                m0 = mate if rel == 'team' else ~mate; x, y = I[m0], J[m0]
                if a != b: x, y = np.concatenate([x, y]), np.concatenate([y, x])
                okA, okB = ((pa >= FL[a.rstrip('.0123456789') if a not in FL else a]) & ok & (on if a == 'gf' else True)), ((pb >= FL[b.rstrip('.0123456789') if b not in FL else b]) & ok & (on if b == 'gf' else True)); m = okA[x] & okB[y]; x, y = x[m], y[m]
            if len(x) > CAP: i = rng.choice(len(x), CAP, replace=False); x, y = x[i], y[i]
            jobs.append((key + (' known' if z else ''), pa[x], pb[y], ha[x] & hb[y], gid[x], sea[x], old[z]))
    res = {}
    with ProcessPoolExecutor(8) as ex:
        for n, r in ex.map(job, jobs, chunksize=2):
            res[n] = r; print(f"{n:24s} n {r['n']:7,d} both {r['both']:6,d}  slip {r['old']:+.3f} landed {r['ratioOld']:.3f}x  ->  {r['rho']:+.3f} [{r['lo']:+.3f}, {r['hi']:+.3f}]{'' if r['ship'] else ' 0'}  held out: " + '  '.join(f'{s} {o:.3f} -> {v:.3f}' for s, (_, o, v) in r['test'].items()), flush=True)
    if THREE: json.dump(res, open(os.path.join(HERE, 'sgp_soccer_three.json'), 'w'), indent=1, default=float); print('outside 2+\'s number:', [k for k, v in res.items() if not v['lo'] <= v['old'] <= v['hi']]); return
    # a pair type takes its refit only if it priced the held-out seasons better, before the lineups and after together; else it keeps the old
    miss = lambda k, i: sum(abs(np.log(t[i])) * r['both'] ** .5 for r in (res[k], res[k + ' known']) for t in r['test'].values())
    for k in KEYS:
        take = miss(k, 2) < miss(k, 1) or not (res[k]['test'] or res[k + ' known']['test'])
        for q in (k, k + ' known'): r = res[q]; r['take'] = bool(take); r['use'] = (r['rho'] if r['ship'] else 0) if take else r['old']
    err = lambda f, K: np.average([abs(np.log(t[f(r)])) for q, r in res.items() if K(q) for t in r['test'].values()], weights=[r['both'] ** .5 for q, r in res.items() if K(q) for _ in r['test']])
    if not CARDS:
     for lab, K in (('two men, goals and assists', lambda q: q[:4] != 'same' and 'sh' not in q and 'sot' not in q), ('two men, a shots leg', lambda q: q[:4] != 'same' and ('sh' in q or 'sot' in q)), ('one man', lambda q: q[:4] == 'same')):
         print(f"held out, average miss, {lab}: {err(lambda r: 1, K):.1%} before, {err(lambda r: 2 if r['take'] else 1, K):.1%} now")
    print('refit taken:', ', '.join(k for k in KEYS if res[k]['take']))
    json.dump({k: {**v, 'test': {str(s): [round(x, 3) for x in t] for s, t in v['test'].items()}} for k, v in res.items()}, open(os.path.join(HERE, 'sgp_soccer_cards.json' if CARDS else 'sgp_soccer_price.json'), 'w'), indent=1)
    new = '{ ' + ', '.join(f"'{k}': [{res[k]['use']:g}, {res[k + ' known']['use']:g}]" for k in KEYS) + ' }'
    if CARDS and '--write' in sys.argv:        # beside the others, the independent ones left out (parlay.js reads a missing key as 0)
        got = ', '.join(f"'{k}': [{res[k]['use']:g}, {res[k + ' known']['use']:g}]" for k in KEYS if res[k]['use'] or res[k + ' known']['use']); f = os.path.join(HERE, '../parlay.js'); src = open(f).read(); assert '|cd|' not in src; i = src.index('const SGP_SOC = '); j = src.index(' };', i); open(f, 'w').write(src[:j] + ', ' + got + src[j:]); print('added:', got)
    elif '--write' in sys.argv:
        f = os.path.join(HERE, '../parlay.js'); src = open(f).read(); i = src.index('const SGP_SOC = ') + 16; j = src.index('};', i) + 1; open(f, 'w').write(src[:i] + new + src[j:]); print('parlay.js SGP_SOC written')
    else: print('JS:', new)
if __name__ == '__main__': main()
