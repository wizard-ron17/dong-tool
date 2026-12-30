"""Do the NBA slip's same-game prices come true? (12/29) nhl_pairs_check.py's test on the stat engine's walk-forward ladders, 2022-23..2025-26:
each pair type priced as parlay.js SGP_NBA does (none = multiplied) against how often both landed, then the rho that makes the price come true,
tested on 2025-26 after fitting on the seasons before. New here: double-doubles, triple-doubles and first basket (multiplied blind until now),
and lines away from even money (_lo about 75%, _hi about 25%): sgp_nba.py only looked at the main one.
    python3 research/nba_pairs_check.py --frame    margins (cached)        python3 research/nba_pairs_check.py    the test (nba_pairs_price.json)"""
import os, sys, re, json, glob, time, itertools, warnings
from collections import defaultdict
warnings.filterwarnings('ignore')
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import numpy as np, pandas as pd
from concurrent.futures import ProcessPoolExecutor
from nhl_pairs_check import job
OUT = os.path.join(HERE, '.cache/nbapairs.parquet')
R = {'pts': range(4, 41), 'reb': range(2, 17), 'ast': range(1, 15), 'pra': range(8, 56), 'stl': range(1, 4), 'blk': range(1, 4), 'stk': range(1, 5)}
LV = {'': .5, '_lo': .75, '_hi': .25}
FL = {'dd': .05, 'td': .02, 'fb': .03}


def fit_one(a):
    import nba_stats as NS
    D, s, sd = a; tr, te = D[D.season < s], D[D.season == s]; te = te[te.mproj >= 15]; o = []
    for st in R:
        b, al, pw = NS.fit_stat(tr, st); r = np.array(list(R[st])); L = NS.ladder(np.exp(NS.X_of(te, st) @ b + te.off.values), te.mproj.values, sd, al, pw, r); o += rungs(te, st, L, r, te[st].values)
    return pd.concat(o)


def rungs(te, st, L, r, act):
    o = []
    for lv, t in LV.items():
        j = np.abs(L - t).argmin(1); p = L[np.arange(len(te)), j]; ok = np.abs(p - t) < (.5 if lv == '' else .12)
        o.append(pd.DataFrame(dict(gid=te.gid.values, pid=te.pid.values, team=te.team.values, season=te.season.values, kind=st + lv, k=r[j], p=p, y=act >= r[j]))[ok])
    return o


def first():
    """First points: his team's half (even), times his share of the five's trailing shots and accuracy (nba_firstbasket4.py's exponents)."""
    W = json.load(open(os.path.join(HERE, 'nba_model.json')))['first']['within']; G = []
    for f in glob.glob(os.path.join(HERE, '.cache/nba/*/*.json')):
        d = json.load(open(f)); g = d['game']
        if g['type'] == 2 and isinstance(g.get('first_pts'), dict) and g['first_pts'].get('pid'): G.append((g['date'], g, d['players']))
    G.sort(key=lambda x: x[0]); a, m, n, fb, sc = (defaultdict(float) for _ in range(5)); o = []
    for _, g, pl in G:
        st = [p for p in pl if p['starter']]; s = g['season']
        if len(st) == 10:
            w = {p['pid']: ((fb[p['pid']] + 4.) / (sc[p['pid']] + 40)) ** W['b_own'] * ((a[s, p['pid']] + 60) / (n[s, p['pid']] + 5)) ** W['b_fga'] * ((m[s, p['pid']] + 23.5) / (a[s, p['pid']] + 50)) ** W['b_pct'] for p in st}
            for p in st: o.append((str(g['id']), str(p['pid']), p['team'], s, 'fb', 1, .5 * w[p['pid']] / sum(w[q['pid']] for q in st if q['team'] == p['team']), str(p['pid']) == str(g['first_pts']['pid'])))
        for p in st: sc[p['pid']] += 1; fb[p['pid']] += str(p['pid']) == str(g['first_pts']['pid'])
        for p in pl:
            if (p.get('min') or 0) > 0: k = (s, p['pid']); a[k] += float(p.get('fga') or 0); m[k] += float(p.get('fgm') or 0); n[k] += 1
    return pd.DataFrame(o, columns=['gid', 'pid', 'team', 'season', 'kind', 'k', 'p', 'y'])


def frame():
    import nba_stats as NS
    D, _, _ = NS.build(); sd = json.load(open(os.path.join(HERE, 'nba_model.json')))['minutes']['lineup']['sd']; ss = [s for s in sorted(D.season.unique()) if s <= '2025-26'][1:]
    with ProcessPoolExecutor(4) as ex: F = list(ex.map(fit_one, [(D, s, sd) for s in ss]))
    K = D[['gid', 'pid', 'team']].drop_duplicates(); T = pd.read_parquet(os.path.join(HERE, 'nba_threes_form_oos.parquet')); T = T[T.mproj >= 15].merge(K, on=['gid', 'pid']); F += rungs(T, '3pm', T[[f'n_{i}' for i in range(1, 6)]].values, np.arange(1, 6), T.tpm.values)
    X = pd.read_parquet(os.path.join(HERE, 'nba_ddtd_oos.parquet')); X = X[X.mproj >= 15].merge(K, on=['gid', 'pid'])
    for c in ('dd', 'td'): F.append(X[['gid', 'pid', 'team', 'season']].assign(kind=c, k=1, p=X['c_' + c], y=X[c] > 0))
    F.append(first()); F = pd.concat(F, ignore_index=True).dropna(subset=['p']); F['gid'], F['pid'] = F.gid.astype(str), F.pid.astype(str); F = F[(F.season >= ss[0]) & (F.season <= '2025-26')]; F['y'] = F.y.astype(bool); F.to_parquet(OUT)
    F = F[F.p >= F.kind.map(FL).fillna(0)]; print(F.groupby('kind').agg(n=('p', 'size'), priced=('p', 'mean'), hit=('y', 'mean'), line=('k', 'mean')).round(3).to_string()); print(F.season.unique())


def level(F):
    """Each market back on its own hit rate, season by season: a pair must not look off because its stand-in price was (double-doubles ran 11% high in 2025-26)."""
    from scipy.optimize import brentq
    from scipy.special import expit, logit
    o = []
    for _, d in F.groupby(['kind', 'season']): x = logit(d.p.clip(1e-4, .9999).values); m = d.y.mean(); o.append(d.assign(p=expit(x + brentq(lambda c: expit(x + c).mean() - m, -3, 3))))
    return pd.concat(o)


base = lambda k: k.split('_')[0]


def sure(ka, kb, A, B):
    """Rows where one leg's Over makes the other's certain (parlay.js nbaIn)."""
    f = lambda a, b, x, y: (x >= y) if b == 'pra' and a in ('pts', 'reb', 'ast') or b == 'stk' and a in ('stl', 'blk') else (3 * x >= y) if a == '3pm' and b in ('pts', 'pra') else (y <= 1) if a == 'fb' and b in ('pts', 'pra') else np.ones(len(x), bool) if a == 'td' and b == 'dd' else np.zeros(len(x), bool)
    return f(base(ka), base(kb), A, B) | f(base(kb), base(ka), B, A)


def main():
    t = time.time(); F = pd.read_parquet(OUT); F = level(F[F.p >= F.kind.map(FL).fillna(0)]); js = open(os.path.join(HERE, '../parlay.js')).read(); js = js[js.index('const SGP_NBA ='):]; old = {k: float(v) for k, v in re.findall(r"'([\w:+]+)': (-?[\d.]+)", js[:js.index('};')])}
    by = {k: d for k, d in F.groupby('kind')}; J, un, ns = [], set(), {}; rng = np.random.default_rng(0)
    rule = lambda r, a, b: next((old[k] for k in (f'{r}:{base(a)}+{base(b)}', f'{r}:{base(b)}+{base(a)}') if k in old), None)
    for ka, kb in itertools.combinations(sorted(by), 2):
        if base(ka) == base(kb): continue
        P = by[ka].merge(by[kb], on=['gid', 'season', 'pid'], suffixes=('_a', '_b')); s = sure(ka, kb, P.k_a.values, P.k_b.values); key = f'same|{ka}|{kb}'; ns[key] = float(s.mean()); P = P[~s]
        if len(P) < 1500 or (P.y_a & P.y_b).sum() < 60: continue
        q = rule('same', ka, kb); un |= {key} if q is None else set(); J.append((key, P.p_a.values, P.p_b.values, (P.y_a & P.y_b).values.astype(float), P.gid.values, P.season.str[:4].astype(int).values, q or 0., 1.))
    mains = [k for k in sorted(by) if '_' not in k]; hs = [k for k in sorted(by) if k.endswith('_hi') and base(k) in ('pts', 'reb', 'ast', '3pm')]
    for ka, kb in [*itertools.combinations_with_replacement(mains, 2), *itertools.combinations_with_replacement(hs, 2)]:
        gs = F.gid.unique(); g = rng.choice(gs, 2600 if 'fb' not in (ka, kb) and 'dd' not in (ka, kb) and 'td' not in (ka, kb) else len(gs), replace=False); A, B = by[ka], by[kb]; P = A[A.gid.isin(g)].merge(B, on=['gid', 'season'], suffixes=('_a', '_b')); P = P[P.pid_a != P.pid_b]
        if ka == kb: P = P[P.pid_a < P.pid_b]
        for rel, d in (('mate', P[P.team_a == P.team_b]), ('opp', P[P.team_a != P.team_b])):
            key = f'{rel}|{ka}|{kb}'
            if len(d) < 1500 or (d.y_a & d.y_b).sum() < 60: ns[key] = f'{len(d)} pairs, both {(d.y_a & d.y_b).sum()}, multiplied {(d.p_a * d.p_b).sum():.0f}'; continue
            q = rule(rel, ka, kb); un |= {key} if q is None else set(); J.append((key, d.p_a.values, d.p_b.values, (d.y_a & d.y_b).values.astype(float), d.gid.values, d.season.str[:4].astype(int).values, q or 0., 1.))
    cut = lambda j: j if len(j[1]) <= 60000 else (lambda i: (j[0], *(v[i] for v in j[1:6]), *j[6:]))(np.sort(rng.choice(len(j[1]), 60000, replace=False))); J = [cut(j) for j in J]
    print(len(J), 'pair types', round(time.time() - t), 's', flush=True)
    with ProcessPoolExecutor(6) as ex: o = dict(ex.map(job, sorted(J, key=lambda j: -len(j[1]))))
    o = {j[0]: {**o[j[0]], 'unmeasured': j[0] in un} for j in J}; json.dump(o, open(os.path.join(HERE, 'nba_pairs_price.json'), 'w'), indent=1)
    off = {k: r for k, r in o.items() if abs(r['ratio'] - 1) >= .03 and (r['ci'][0] > 1 or r['ci'][1] < 1)}
    print(f"off by 3%+ beyond noise: {len(off)} of {len(o)} ({sum(r['unmeasured'] for r in off.values())} with no rule)")
    for k, r in sorted(off.items(), key=lambda x: (x[0].split('|')[0], -abs(x[1]['ratio'] - 1))): h = r['held']; print(f"{k:22s}{'NEW ' if r['unmeasured'] else '    '}n {r['n']:6d} both {r['both']:5d} {r['ratio']:.3f} [{r['ci'][0]:.2f}-{r['ci'][1]:.2f}] needs {r['rho']:+.3f} [{r['rho_ci'][0]:+.2f},{r['rho_ci'][1]:+.2f}] slip {r['old']:+.3f} | last: {h and h[1]} -> {h and h[2]} ({h and h[3]}){'' if not h or abs(h[2] - 1) < abs(h[1] - 1) else ' WORSE'}")
    near = [r for k, r in o.items() if k not in off]; print('the rest:', len(near), 'within', round(max(abs(r['ratio'] - 1) for r in near), 3)); print('settled share / too few:', {k: v if isinstance(v, str) else round(v, 2) for k, v in ns.items() if isinstance(v, str) or v > .01}); print(round(time.time() - t), 's')


if __name__ == '__main__': frame() if '--frame' in sys.argv else main()
