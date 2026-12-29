"""Assists, 2+ goals, hat tricks and the first goal, all eight leagues: walk-forward fit, report, export (12/29).

    node research/soccer_chances.mjs <league>        # the play-by-play, once
    node research/soccer_goals_rows.mjs <league>     # (soccer_cup_rows.mjs for ucl, uel)
    python3 research/soccer_props.py                 # report + write soccer/props-model.json
    node research/soccer_props_parity.mjs

2+ goals and the first goal come off the goal model (soccer_goals.py): lam = a mu^k, his goals given the role he plays.
  2+      his count is Poisson on c lam^k (one c for starters, one for subs): the stars' second goal comes a little less
          often than their first says.
  3+      the same with its own c and k, starters only (12/29; 306 of them in five seasons, 12 more by subs, who keep c = k = 1).
          On 2024-26, each priced by the seasons before: 171 expected, 201 landed, a touch better than borrowing 2+'s numbers.
  first   a race. Goals fall over the 90 by a fixed profile G(t); his come while he is on, the game's at L (the two sides'
          goals off the line, less own goals: every book skips those). For a man on from t0 to t1, with W = G(t1) - G(t0),
          P(first | 0-0 at t0) = lam / W x (1 - e^(-L W)) / L.
          Books refund a sub who comes on after the first goal (DraftKings, FanDuel, BetMGM, Fanatics, Bovada), so the price is
          IF HE IS ON BEFORE IT: a sub counts only as often as it is still 0-0 when he comes on.
assists   Poisson given his role: that role's minutes, the chances he makes (every shot ESPN's play-by-play says he set up, worth
          what a chance from that spot turns into: scripts/soccer-state.js XA), his last eight games of them, his shots, and his
          side's goals off the line. One fit for every league, then each league's own two-number stretch.
          Tested and left out: his assists themselves (chances carry it), the share from dead balls,
          position, home, his side's chances, recent seasons counting more.
"""
import json, os, subprocess, sys, warnings
warnings.filterwarnings('ignore')
import numpy as np, pandas as pd
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
LGS = ['mls', 'epl', 'laliga', 'seriea', 'bundesliga', 'ligue1', 'ucl', 'uel']
TMP = lambda lg: os.path.join(HERE, f'.cache/soccer/props-{lg}.parquet'); OUT = os.path.join(HERE, '..', 'soccer', 'props-model.json')
K_XA, K_FORM, K_SH, IMP0, CAPT = 6.0, 3.0, 3.0, 1.4, np.arange(0, 91, 5)

def league():
    """One league (SOC): every rotation row priced by a goal model fitted on the seasons before it."""
    import soccer_goals as G
    from soccer_env import LG
    SH = json.load(open(G.OUT('goals-model.json')))['shrink']; out = []
    for s in G.TEST:
        M = G.fit(G.d[G.d.season < s], SH); te = G.d[G.d.season == s].copy()
        te['ms'], te['mb'], te['ps'], te['pb'] = G.parts(te, M); te['bo'] = M['role']['benchOn']
        for m in ('pre', 'known'): te[f'a_{m}'], te[f'k_{m}'] = M['cal'][m]['a'], M['cal'][m]['k']
        out.append(te)
    P = pd.concat(out); P['lg'] = LG
    for c in ('gid', 'pid', 'team', 'opp'): P[c] = P[c].astype(str)
    P.to_parquet(TMP(LG))

def grid(y, f, A, K):
    best = None
    for a in A:
        for k in K:
            p = np.clip(f(a, k), 1e-9, 1 - 1e-9); ll = -np.mean(y * np.log(p) + (1 - y) * np.log(1 - p))
            if best is None or ll < best[0]: best = (ll, a, k)
    return round(float(best[1]), 3), round(float(best[2]), 3)
P2 = lambda l: 1 - np.exp(-l) * (1 + l)
P3 = lambda l: 1 - np.exp(-l) * (1 + l + l * l / 2)
def bins(p, y, cuts):
    q = pd.cut(p, cuts); g = pd.DataFrame({'p': p, 'y': y}).groupby(q, observed=True); return '  '.join(f"{a:.3f}→{b:.3f}" for a, b, n in zip(g.p.mean(), g.y.mean(), g.size()) if n >= 60)

def main():
    from concurrent.futures import ThreadPoolExecutor
    from soccer_fit import poisson_glm, log_loss, roc_auc_score
    if '--cached' not in sys.argv:
        with ThreadPoolExecutor(4) as ex:
            for r in ex.map(lambda l: subprocess.run([sys.executable, __file__, '--league'], env={**os.environ, 'SOC': l}, capture_output=True, text=True), LGS):
                if r.returncode: sys.exit(r.stderr[-1500:])
    D = pd.concat([pd.read_parquet(TMP(l)) for l in LGS]).reset_index(drop=True); D['uimp'] = D.uimp.fillna(D.imp)
    D['yr'] = D.season.astype(int); YRS = sorted(D.yr.unique()); EV = [y for y in YRS if y >= YRS[0] + 2]      # the pooled layers' own walk-forward
    st = (D.started == 1).values; pl = (D.played == 1).values; play = (D.ps + D.pb).values
    print(f'{len(D):,} rows, {D.gid.nunique():,} games, seasons {YRS[0]}-{YRS[-1]}; graded {EV[0]}-{EV[-1]}'); M = {}
    lam = lambda m, r: (D[f'a_{m}'] * D['ms' if r else 'mb'] ** D[f'k_{m}']).values

    # ── 2+ goals ──
    y2 = (D.goals >= 2).astype(int).values
    def fit2(m):
        o = {}
        for r, g in (('start', m & pl & st), ('sub', m & pl & ~st)):
            l = lam('known', r == 'start')[g]; Y = y2[g]
            o[r] = grid(Y, lambda c, k: P2(c * l ** k), np.arange(.7, 1.6, .02), np.arange(.8, 1.21, .02) if r == 'start' else [1.0])
        return {'start': {'c': o['start'][0], 'k': o['start'][1]}, 'sub': {'c': o['sub'][0], 'k': 1.0}}
    def two(T, m):
        a, b = P2(T['start']['c'] * lam(m, 1) ** T['start']['k']), P2(T['sub']['c'] * lam(m, 0) ** T['sub']['k'])
        return (D.ps * a + D.pb * b).values / play, a, b
    pr, kn = np.full(len(D), np.nan), np.full(len(D), np.nan)
    for s in EV:
        T = fit2((D.yr < s).values); e = (D.yr == s).values; p, _, _ = two(T, 'pre'); _, a, b = two(T, 'known'); pr[e] = p[e]; kn[e] = np.where(st, a, b)[e]
    e = np.isin(D.yr, EV) & pl; CUT = [0, .005, .01, .02, .04, .07, .1, .15, .25, 1]; M['two'] = fit2(np.ones(len(D), bool))
    M['two']['wf'] = {'auc': round(roc_auc_score(y2[e], pr[e]), 4), 'aucKnown': round(roc_auc_score(y2[e], kn[e]), 4), 'seasons': [int(EV[0]), int(EV[-1])]}
    print('\n2+ GOALS', M['two'], f"\n  he played: hit {y2[e].mean():.4f}, pre-lineup {pr[e].mean():.4f}, role known {kn[e].mean():.4f}; starters {y2[e & st].mean():.4f} / {kn[e & st].mean():.4f}, subs {y2[e & ~st].mean():.4f} / {kn[e & ~st].mean():.4f}")
    print('  role known:', bins(kn[e], y2[e], CUT)); D['two_pre'], D['two_known'] = pr, kn

    # ── a hat trick ──
    y3 = (D.goals >= 3).astype(int).values
    def fit3(m):
        g = m & pl & st; l, Y = lam('known', 1)[g], y3[g]; c, k = grid(Y, lambda c, k: P3(c * l ** k), np.arange(.6, 1.6, .02), np.arange(.6, 1.21, .02)); return {'start': {'c': c, 'k': k}, 'sub': {'c': 1.0, 'k': 1.0}}
    def three(T, m):
        a, b = P3(T['start']['c'] * lam(m, 1) ** T['start']['k']), P3(T['sub']['c'] * lam(m, 0) ** T['sub']['k'])
        return (D.ps * a + D.pb * b).values / play, a, b
    pr, kn = np.full(len(D), np.nan), np.full(len(D), np.nan)
    for s in EV:
        T = fit3((D.yr < s).values); e = (D.yr == s).values; p, _, _ = three(T, 'pre'); _, a, b = three(T, 'known'); pr[e] = p[e]; kn[e] = np.where(st, a, b)[e]
    e = np.isin(D.yr, EV) & pl; M['three'] = fit3(np.ones(len(D), bool))
    M['three']['wf'] = {'auc': round(roc_auc_score(y3[e], pr[e]), 4), 'aucKnown': round(roc_auc_score(y3[e], kn[e]), 4), 'seasons': [int(EV[0]), int(EV[-1])]}
    print('\nHAT TRICK', M['three'], f"\n  he played: {y3[e].sum()} landed, pre-lineup {pr[e].sum():.1f}, role known {kn[e].sum():.1f}; starters {y3[e & st].sum()} / {kn[e & st].sum():.1f}, subs {y3[e & ~st].sum()} / {kn[e & ~st].sum():.1f}")
    print('  role known:', bins(kn[e], y3[e], [0, .001, .003, .006, .01, .02, .04, 1])); D['three_pre'], D['three_known'] = pr, kn

    # ── the first goal ──
    mins = [min(x['m'], 90) for l in LGS for f in sorted(os.listdir(os.path.dirname(TMP(l)) + ('' if l == 'mls' else f'/{l}'))) if f.startswith('games-') and l not in ('ucl', 'uel')
            for g in json.load(open(os.path.dirname(TMP(l)) + ('/' if l == 'mls' else f'/{l}/') + f))['games'].values() for x in g['goals'] if x['kind'] != 'Own goal' and x['m'] <= 90]
    c = np.cumsum(np.histogram(mins, bins=CAPT)[0]); prof = np.r_[0, c / c[-1]].round(4); Gt = lambda t: np.interp(t, CAPT, prof)
    yf, act = D['first'].values, (D.bfirst == 1).values; TOT = (D.imp + D.oppImp).values
    WS, t0 = Gt(D.stMin.fillna(80).clip(1, 90).values), 90 - D.subMin.fillna(21).clip(1, 89).values; WB = 1 - Gt(t0)
    def race(F, m):
        L = F['c'] * 2.8 * (TOT / 2.8) ** F['s']; f = lambda l, W: l / W * (1 - np.exp(-L * W)) / L
        a, b, q0 = f(lam(m, 1), WS), f(lam(m, 0), WB), np.exp(-L * Gt(t0)); w = D.pb.values * q0
        return (D.ps.values * a + w * b) / (D.ps.values + w), a, b
    def fit1(m):
        g = m & pl & st; l, T, W, Y = lam('known', 1)[g], TOT[g], WS[g], yf[g]
        def f(c, s): L = c * 2.8 * (T / 2.8) ** s; return l / W * (1 - np.exp(-L * W)) / L
        c, s = grid(Y, f, np.arange(.8, 1.15, .02), np.arange(.6, 2.01, .1)); return {'c': c, 's': s}
    pr, kn = np.full(len(D), np.nan), np.full(len(D), np.nan)
    for s in EV:
        F = fit1((D.yr < s).values); e = (D.yr == s).values; p, _, _ = race(F, 'pre'); _, a, b = race(F, 'known'); pr[e] = p[e]; kn[e] = np.where(st, a, b)[e]
    e = np.isin(D.yr, EV) & pl & act; M['first'] = {**fit1(np.ones(len(D), bool)), 'step': 5, 'prof': prof.tolist()}
    M['first']['wf'] = {'auc': round(roc_auc_score(yf[e], pr[e]), 4), 'aucKnown': round(roc_auc_score(yf[e], kn[e]), 4), 'seasons': [int(EV[0]), int(EV[-1])]}
    print('\nFIRST GOAL', {k: M['first'][k] for k in 'cs'}, f"\n  on before it: hit {yf[e].mean():.4f}, pre-lineup {pr[e].mean():.4f}, role known {kn[e].mean():.4f}; starters {yf[e & st].mean():.4f} / {kn[e & st].mean():.4f}, subs {yf[e & ~st].mean():.4f} / {kn[e & ~st].mean():.4f} (n {(e & ~st).sum():,})")
    print('  pre-lineup:', bins(pr[e], yf[e], CUT)); print('  role known:', bins(kn[e], yf[e], CUT))
    T5 = pd.qcut(TOT[e], 5); print('  by the game total:', '  '.join(f'{a:.4f}→{b:.4f}' for a, b in pd.DataFrame({'p': kn[e], 'y': yf[e]}).groupby(T5).mean().values)); D['first_pre'], D['first_known'] = pr, kn

    # ── assists ──
    ya = (D.asts > 0).astype(int).values; FE = ['lrm', 'lxa', 'form', 'lsh', 'limp', 'du', 'st']
    def pri(m):
        t = D[m & pl]; g = t.groupby('pos'); return {p: {'xa90': round(max(x.asts.sum() / (x.mins.sum() / 90), .002), 4), 'sh90': round(max(x.shots.sum() / (x.mins.sum() / 90), .003), 4)} for p, x in g}
    def X_(PR, role):
        pos = D.pos.where(D.pos.isin(PR), 'MID'); xa0, sh0 = pos.map({p: v['xa90'] for p, v in PR.items()}).values, pos.map({p: v['sh90'] for p, v in PR.items()}).values
        em = np.where(role, D.stMin.fillna(80), D.subMin.fillna(21)); lxa = np.log((D.xa + K_XA * xa0) / (D.xmin / 90 + K_XA)); cup = D.lg.isin(['ucl', 'uel'])
        return np.column_stack([np.log(np.maximum(em, 1) / 90), lxa, np.log((D.xa8 + K_FORM * np.exp(lxa)) / (D.x8min / 90 + K_FORM)) - lxa, np.log((D.sh + K_SH * sh0) / (D['min'] / 90 + K_SH)),
                                np.log(D.imp / IMP0), np.where(cup, np.log(D.imp / D.uimp), 0), np.asarray(role, float)]).astype(float)
    def fitA(m):
        PR = pri(m); g = m & pl; b0, b = poisson_glm(X_(PR, st)[g], D.asts.values[g].astype(float)); A = {'priors': PR, 'coef': {'b0': float(b0), **{f: float(v) for f, v in zip(FE, b)}}}
        ms, mb = mus(A); A['cal'] = {}; ps, pb = D.ps.values, D.pb.values
        for l in LGS:
            h = m & (D.lg == l).values; o = {}
            for md, (qs, qb) in (('pre', (ps, pb)), ('known', (st.astype(float), np.where((D.squad == 1) & ~st, D.bo, 0)))):
                S, B, u, v, Y = ms[h], mb[h], qs[h], qb[h], ya[h]; a, k = grid(Y, lambda a, k: u * (1 - np.exp(-a * S ** k)) + v * (1 - np.exp(-a * B ** k)), np.arange(.75, 1.26, .03), np.arange(.94, 1.13, .03)); o[md] = {'a': a, 'k': k}
            A['cal'][l] = o
        return A
    def mus(A):
        c = A['coef']; return [np.exp(c['b0'] + X_(A['priors'], np.full(len(D), r)) @ [c[f] for f in FE]) for r in (True, False)]
    def priceA(A):
        ms, mb = mus(A); f = lambda mu, m, z: 1 - np.exp(-D.lg.map({l: A['cal'][l][m]['a'] for l in LGS}).values * mu ** D.lg.map({l: A['cal'][l][m]['k'] for l in LGS}).values)
        return (D.ps.values * f(ms, 'pre', 0) + D.pb.values * f(mb, 'pre', 0)) / play, f(ms, 'known', 0), f(mb, 'known', 0)
    pr, kn, kr = [np.full(len(D), np.nan) for _ in range(3)]
    for s in EV:
        A = fitA((D.yr < s).values); e = (D.yr == s).values; p, a, b = priceA(A); pr[e] = p[e]; kn[e] = np.where(st, a, b)[e]
    e = np.isin(D.yr, EV) & pl; A = M['assist'] = {**fitA(np.ones(len(D), bool)), 'k': {'xa': K_XA, 'form': K_FORM, 'sh': K_SH}, 'imp0': IMP0, 'roleMin': {'start': 80.0, 'sub': 21.0}}
    A['wf'] = {l: {'auc': round(roc_auc_score(ya[g], pr[g]), 4), 'aucKnown': round(roc_auc_score(ya[g], kn[g]), 4), 'seasons': [int(EV[0]), int(EV[-1])]} for l in LGS for g in [e & (D.lg == l).values]}
    base = D[e].groupby(['lg', 'pos']).asts.transform(lambda x: (x > 0).mean()).values
    print('\nASSISTS', {k: round(v, 3) for k, v in A['coef'].items()}, f"\n  log loss: position base rate {log_loss(ya[e], base):.5f}, pre-lineup {log_loss(ya[e], pr[e]):.5f}, role known {log_loss(ya[e], kn[e]):.5f}; AUC {roc_auc_score(ya[e], pr[e]):.4f} / {roc_auc_score(ya[e], kn[e]):.4f}")
    print(f"  he played: hit {ya[e].mean():.4f}, pre-lineup {pr[e].mean():.4f}, role known {kn[e].mean():.4f}; starters {ya[e & st].mean():.4f} / {kn[e & st].mean():.4f}, subs {ya[e & ~st].mean():.4f} / {kn[e & ~st].mean():.4f}")
    CA = [0, .01, .02, .04, .07, .1, .15, .2, .25, .3, .4, 1]; print('  pre-lineup:', bins(pr[e], ya[e], CA)); print('  role known:', bins(kn[e], ya[e], CA))
    for l in LGS: g = e & (D.lg == l).values; print(f"   {l:10s} hit {ya[g].mean():.4f} priced {pr[g].mean():.4f} known {kn[g].mean():.4f}  AUC {A['wf'][l]['auc']} / {A['wf'][l]['aucKnown']}  cal {A['cal'][l]}")
    D['ast_pre'], D['ast_known'] = pr, kn
    D[['lg', 'gid', 'pid', 'team', 'season', 'date', 'pos', 'played', 'started', 'squad', 'goals', 'asts', 'first', 'bfirst', 'shots', 'sots'] + [f'{a}_{b}' for a in ('two', 'three', 'first', 'ast') for b in ('pre', 'known')]].to_parquet(os.path.join(HERE, '.cache/soccer/props-wf.parquet'))
    M['meta'] = {'fitted': pd.Timestamp.now().strftime('%Y-%m-%d'), 'rows': int(len(D))}
    if '--no-write' not in sys.argv:
        json.dump(M, open(OUT, 'w'), indent=1); print('\nwrote soccer/props-model.json')
        # the exported numbers on the last season's rows, the goal lam as the walk-forward had it, for the parity check
        p2, a2, b2 = two(M['two'], 'pre'); p3, a3, b3 = three(M['three'], 'pre'); p1, a1, b1 = race(M['first'], 'pre'); pa, aa, ba = priceA(A)
        X = D[D.yr == YRS[-1]].index; D.loc[X].assign(p2=p2[X], p2s=a2[X], p3=p3[X], p3s=a3[X], p1=p1[X], p1s=a1[X], pa=pa[X], pas=aa[X], pab=ba[X]).to_csv(os.path.join(HERE, '.cache/soccer/props_preds.csv'), index=False)

if __name__ == '__main__': league() if '--league' in sys.argv else main()
