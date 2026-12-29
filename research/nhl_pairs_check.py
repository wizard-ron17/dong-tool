"""Do the NHL slip's same-game prices come true? (12/29) Same idea as soccer_pairs_check.py: sgp_nhl.py fits each correlation taking both
legs' prices as exact, so the number to test is the PAIR's price against how often both landed.
    python3 research/nhl_pairs_check.py --frame     every player's walk-forward prices from the shipped models (cached, ~1 min)
    python3 research/nhl_pairs_check.py             each pair type in parlay.js SGP_NHL and the lines' rhos: priced as the slip does, landed,
                                                    by season; then the rho that makes the price come true, tested on a season it didn't see
Legs are the ones people bet: scorers 10%+, assists 15%+, points 25%+; shots, hits, blocks, saves at the line nearest even; GA over 2.5."""
import os, sys, re, json, time, warnings
warnings.filterwarnings('ignore')
import numpy as np, pandas as pd
from concurrent.futures import ProcessPoolExecutor
from scipy.special import ndtri
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
from sgp_core import bvn
SK, GO = os.path.join(HERE, '.cache/nhlpairs/skaters.parquet'), os.path.join(HERE, '.cache/nhlpairs/goalies.parquet')
GRID = np.array([-.95, -.6, -.4, -.25, -.15, -.08, -.03, 0, .03, .07, .11, .16, .22, .3, .4, .5, .6, .7, .8, .9, .97])
FL = {'g': .10, 'g2': .015, 'a': .15, 'p': .25, 'p2': .06, 'ppp': .10}


def frame():
    import nhl_saves_data as SD
    if not len(SD.load_goalies()): SD.load_goalies = lambda: pd.read_parquet(os.path.join(HERE, 'nhl_saves.parquet'))      # raw goalie cache gone: only the league's saves a start are read off it, and this has 96% of them
    import sgp_nhl as N, nhl_goals as GL, nhl_points as PT, nhl_saves as SV, nhl_saves_cal as C
    N.SG.D['pptoi_l5_D'] = N.SG.D.pptoi_l5 * (N.SG.D.role == 'D')
    S = N.skaters(); raw = S.p_g.copy()                                            # goals: the shipped isotonic step, fitted on earlier out-of-sample seasons
    for s in sorted(S.season.unique())[1:]:
        e, m = S.season < s, S.season == s; S.loc[m, 'p_g'] = GL.isotonic_apply(raw[e].values, S.y_g[e].values.astype(float), raw[m].values)
    P = PT.D.copy(); P['mu_ppp'] = N.walk_mu(P, PT.SHIPPED['ppp'], 'ppp', PT.design)
    S = S.merge(P[['season', 'date', 'pid', 'mu_ppp', 'ppp']], on=['season', 'date', 'pid'], how='left')
    # points, assists and PP points as the build prices them (scripts/nhl-points.js): PP points through the isotonic step, then last game's PP unit
    e = S.season.values; q = 1 - np.exp(-S.mu_ppp.values); c = q.copy(); ok = np.isfinite(q)
    for s in sorted(set(e))[1:]: c[(e == s) & ok] = GL.isotonic_apply(q[(e < s) & ok], (S.ppp.values[(e < s) & ok] > 0).astype(float), q[(e == s) & ok])
    S['mu_ppp'] = -np.log(1 - np.clip(c, 1e-5, .97))
    import sgp_nhl_lines as L
    U = json.load(open(os.path.join(HERE, 'nhl_points_model.json')))['pp_unit']; last = S.season.values == max(e)
    un = np.array([L.pre[(d, t)][1].get(int(i), -1) + 1 if l and (d, t) in L.pre else -1 for d, t, i, l in zip(S.date.astype(str), S.team, S.pid, last)])
    for col, k in (('mu_p', 'pts'), ('mu_a', 'a'), ('mu_ppp', 'ppp')): S[col] *= np.where(un < 0, 1, np.exp(U[k]['all'] + np.where(un == 1, U[k]['pp1'], np.where(un == 2, U[k]['pp2'], 0))))
    S['p_p'], S['p_a'] = 1 - np.exp(-S.mu_p), 1 - np.exp(-S.mu_a)
    mg = -np.log1p(-S.p_g.clip(upper=.95)); S['p_g2'] = 1 - np.exp(-mg) * (1 + mg); S['y_g2'] = S.goals > 1
    S['p_p2'] = 1 - np.exp(-S.mu_p) * (1 + S.mu_p); S['y_p2'] = S.pts > 1; S['p_ppp'] = 1 - np.exp(-S.mu_ppp); S['y_ppp'] = S.ppp > 0
    ks = ['g', 'g2', 'a', 'p', 'p2', 'ppp', 's', 'h', 'b']
    S = S[['season', 'date', 'gkey', 'pid', 'team'] + [f'{q}_{k}' for k in ks for q in 'py']]; os.makedirs(os.path.dirname(SK), exist_ok=True); S.to_parquet(SK)
    out = []
    for s in SV.SEASONS[1:]:
        tr, te = SV.D[SV.D.season < s], SV.D[SV.D.season == s].copy(); m = SV.sv_fit(tr); mu = m['mu_of'](te); Ls = np.arange(14.5, 41.5)
        M = np.column_stack([SV.sv_sf(L, mu, m) for L in Ls]); j = np.abs(M - .5).argmin(1); te['p_sv'], te['y_sv'] = M[np.arange(len(te)), j], te.sv.values > Ls[j]
        b, ref = SV.fit(tr, SV.GA_SHIPPED, 'ga'); k, c = C.nested_k(tr, SV.GA_SHIPPED, 'ga', 1.0), float(tr.ga.mean()); f = lambda d: c + k * (SV.predict(d, b, ref, SV.GA_SHIPPED) - c)
        te['p_ga'], te['y_ga'] = SV.ga_sf(2.5, f(te), SV.ga_disp(tr.ga.to_numpy(float), f(tr)), SV.GA_KIND), te.ga.values > 2.5; out.append(te)
    G = pd.concat(out); G['gkey'] = G.date.astype(str) + '|' + ['|'.join(sorted(x)) for x in zip(G.team, G.opp)]
    G[['season', 'date', 'gkey', 'pid', 'team', 'p_sv', 'y_sv', 'p_ga', 'y_ga']].to_parquet(GO)
    for n, D, K in (('skaters', S, ks), ('goalies', G, ['sv', 'ga'])):
        print(n, len(D)); print(pd.DataFrame({k: D[D['p_' + k] >= FL.get(k, 0)].groupby('season').apply(lambda d: f"{d['p_' + k].mean():.3f} / {d['y_' + k].mean():.3f}") for k in K}).T.to_string())


def job(a):
    name, p, q, hit, gid, sea, old, mult = a; p, q = np.clip(p, 1e-4, .9999), np.clip(q, 1e-4, .9999); h, k = ndtri(p), ndtri(q); u, ix = np.unique(gid, return_inverse=True); ys = np.zeros(len(u), int); ys[ix] = sea
    S = np.column_stack([np.bincount(ix, bvn(h, k, r) if r else p * q) for r in GRID]); H = np.bincount(ix, hit); O = np.bincount(ix, bvn(h, k, old) if old else p * q) * mult
    solve = lambda m: float(np.interp(H[m].sum(), S[m].sum(0), GRID)); allg = np.ones(len(u), bool); rng = np.random.default_rng(0); n = len(u)
    bs = [(solve(i), H[i].sum() / O[i].sum()) for i in (rng.integers(0, n, n) for _ in range(200))]; rl, rh = np.percentile([b[0] for b in bs], [2.5, 97.5]); ql, qh = np.percentile([b[1] for b in bs], [2.5, 97.5])
    by = {int(s): round(H[ys == s].sum() / O[ys == s].sum(), 3) for s in np.unique(ys)}; last = ys == ys.max(); T = None
    if len(by) == 1: d = np.array([x.split('|')[0] for x in u]); last = d >= np.sort(d)[len(d) // 2]                         # one season: first half against second
    if H[~last].sum() > 40: rt = solve(~last); T = (round(rt, 3), round(float(H[last].sum() / O[last].sum()), 3), round(float(H[last].sum() / np.interp(rt, GRID, S[last].sum(0))), 3), int(H[last].sum()))
    return name, dict(n=len(p), both=int(hit.sum()), old=old, mult=mult, ratio=round(H.sum() / O.sum(), 3), ci=[round(ql, 3), round(qh, 3)], by=by, naive=round(H.sum() / S[:, list(GRID).index(0)].sum(), 3), rho=round(solve(allg), 3), rho_ci=[round(rl, 3), round(rh, 3)], held=T)


def relations(P):
    """How two teammates shared the ice in their team's PREVIOUS game (sgp_nhl_lines.py), 2025-26."""
    import sgp_nhl_lines as L
    return [L.relation(r) for r in P[['date', 'team_a', 'pid_a', 'pid_b']].itertuples(index=False)]


def jobs():
    S, G = pd.read_parquet(SK), pd.read_parquet(GO); S['date'] = S.date.astype(str); js = open(os.path.join(HERE, '../parlay.js')).read(); js = js[js.index('const SGP_NHL ='):]; js = js[:js.index('};')]
    R = {k: float(v) for k, v in re.findall(r'(\w+): (-?[\d.]+),', js)}; LR = json.load(open(os.path.join(HERE, '../nhl/data.json')))['parlay']['lineRho']; J = []
    def add(name, D, ka, kb, sa, sb, old, mult=1., both=False):
        def side(x, y):
            m = ((D[f'p_{ka}{x}'] >= FL.get(ka, 0)) & (D[f'p_{kb}{y}'] >= FL.get(kb, 0))).values; d = D[m]
            return d[f'p_{ka}{x}'].values, d[f'p_{kb}{y}'].values, (d[f'y_{ka}{x}'].astype(bool) & d[f'y_{kb}{y}'].astype(bool)).values, d.gkey.values, d['season'].values
        z = side(sa, sb)
        if both: z = [np.concatenate(v) for v in zip(z, side(sb, sa))]                                # a scorer and a setter: either way round
        J.append((name, z[0].astype(float), z[1].astype(float), z[2].astype(float), z[3], z[4], old, mult))
    for ka, kb, k in (('s', 'g', 'sG'), ('s', 'a', 'sA'), ('h', 'b', 'hB'), ('h', 'p', 'hP'), ('g', 'a', 0), ('s', 'p', 0), ('s', 'p2', 0), ('g', 'p2', 0), ('a', 'p2', 0), ('ppp', 'g', 0), ('ppp', 'a', 0), ('ppp', 'p', 0), ('ppp', 'p2', 0), ('ppp', 's', 0), ('g2', 's', 'sG'), ('h', 'g', 0), ('h', 's', 0), ('b', 's', 0), ('b', 'p', 0)):
        add(f'same {ka}+{kb}', S, ka, kb, '', '', R[k] if k else 0.)
    K = [f'{q}_{k}' for k in ('g', 'g2', 'a', 'p', 'p2', 'ppp', 's', 'h', 'b') for q in 'py']; X = S[['season', 'date', 'gkey', 'pid', 'team'] + K]
    X = X[(X.p_p >= .25) | (X.p_h >= 0)]; P = X.merge(X, on=['season', 'date', 'gkey'], suffixes=('_a', '_b')); P = P[P.pid_a < P.pid_b]; tm, op = P[P.team_a == P.team_b], P[P.team_a != P.team_b]
    MATE = (('g', 'g', None), ('g', 'a', 'gA'), ('a', 'a', 'aA'), ('p', 'p', 'pP'), ('g', 'p', 'gP'), ('a', 'p', 'aP'), ('s', 's', 'sS'), ('s', 'g', 'sGmate'), ('h', 'h', 'hH'), ('b', 'b', 'bB'), ('p2', 'p', 'pP'), ('p2', 'p2', 'pP'), ('g2', 'a', 'gA'), ('ppp', 'ppp', 'pP'), ('ppp', 'p', 'pP'), ('g', 'ppp', 'gP'), ('a', 'ppp', 'aP'), ('s', 'a', 0), ('s', 'p', 0))
    for ka, kb, k in MATE: add(f'mates {ka}+{kb}', tm, ka, kb, '_a', '_b', R[k] if k else 0., .976 if k is None else 1., ka != kb)
    T = tm[tm.season == 20252026].copy(); T['rel'] = relations(T)
    for ka, kb, k in MATE:
        kk = 'gG' if k is None else k
        if kk in LR and kk != 0:
            for rel in ('both', 'line', 'pp', 'apart'): add(f'{rel} {ka}+{kb}', T[T.rel == rel], ka, kb, '_a', '_b', 0. if k is None else LR[kk][rel], .976 if k is None else 1., ka != kb)
    for ka, kb, k in (('g', 'g', None), ('p', 'p', 'pPopp'), ('s', 's', 'sSopp'), ('h', 'h', 'hHopp'), ('b', 's', 'bSopp'), ('g', 'a', 0), ('g', 'p', 0), ('a', 'a', 0), ('a', 'p', 0), ('s', 'g', 0), ('ppp', 'ppp', 'pPopp'), ('g', 'ppp', 0), ('ppp', 'p', 'pPopp')): add(f'opp {ka}+{kb}', op, ka, kb, '_a', '_b', R[k] if k else 0., .969 if k is None else 1., ka != kb)
    Z = G[['gkey', 'pid', 'team', 'p_sv', 'y_sv', 'p_ga', 'y_ga']].merge(X.drop(columns='pid'), on='gkey', suffixes=('_gk', '')); vs, own = Z[Z.team_gk != Z.team], Z[Z.team_gk == Z.team]
    for ka, kb, k in (('sv', 's', 'svS'), ('sv', 'g', 'svG'), ('sv', 'a', 'svA'), ('sv', 'p', 'svP'), ('sv', 'ppp', 'svP'), ('ga', 'ppp', 'gaP'), ('ga', 'g', 'gaG'), ('ga', 'a', 'gaA'), ('ga', 'p', 'gaP')): add(f'goalie {ka}+{kb} opp', vs, ka, kb, '', '', R[k])
    for ka, kb, k in (('sv', 'g', 'svGown'), ('sv', 'p', 0), ('ga', 'g', 0), ('ga', 'p', 0)): add(f'goalie {ka}+{kb} own', own, ka, kb, '', '', R[k] if k else 0.)
    add('goalie sv+ga same', G, 'sv', 'ga', '', '', R['svGa']); Q = G.merge(G, on=['gkey', 'season'], suffixes=('_a', '_b')); Q = Q[Q.team_a < Q.team_b]; add('goalies sv+sv', Q, 'sv', 'sv', '_a', '_b', R['svSv']); add('goalies ga+ga', Q, 'ga', 'ga', '_a', '_b', 0.)
    return J


def main():
    t = time.time(); J = jobs(); print(len(J), 'pair types', round(time.time() - t), 's', flush=True)
    with ProcessPoolExecutor(6) as ex: out = dict(ex.map(job, sorted(J, key=lambda j: -len(j[1]))))
    out = {j[0]: out[j[0]] for j in J}; json.dump(out, open(os.path.join(HERE, 'nhl_pairs_price.json'), 'w'), indent=1)
    print(f"{'pair':22s}{'pairs':>9s}{'landed':>8s}  landed/slip price       by season             needs rho  slip  | held out: refit, slip, refit")
    for k, r in out.items(): print(f"{k:22s}{r['n']:9d}{r['both']:8d}  {r['ratio']:.3f} [{r['ci'][0]:.2f}-{r['ci'][1]:.2f}]  {' '.join(f'{v:.2f}' for v in r['by'].values()):16s} {r['rho']:+.3f} [{r['rho_ci'][0]:+.2f},{r['rho_ci'][1]:+.2f}]  {r['old']:+.3f}{'' if r['mult'] == 1 else ' x' + str(r['mult'])}  | {r['held']}")
    print(round(time.time() - t), 's')


if __name__ == '__main__': frame() if '--frame' in sys.argv else main()
