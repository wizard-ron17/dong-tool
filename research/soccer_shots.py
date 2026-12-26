"""MLS player shots and shots on target: walk-forward fit, report, and export.

    node research/soccer_fetch.mjs && node research/soccer_goals_rows.mjs
    python3 research/soccer_shots.py            # report + write soccer/shots-model.json

Same rows as the goals model (research/soccer_goals_rows.mjs, made by the
build's own scripts/soccer-goals.js), pre-lineup: a player who then didn't
play is a row with zero shots.

A shot count is a mixture over the player's role, because one distribution
can't be both "he sits: 0" and "he starts: 2.5": a single negative binomial
fitted the top shooters' MEAN but underpriced their 2+ by ~5pp (10% of them
don't play, and when they start they average 2.5, not 2.0).
  role:  P(start) and P(comes off the bench | doesn't start), logistic on his
         starts in the team's last five, whether he started its last game, his
         sub appearances in the last five, his expected minutes, his start
         share over his last ten appearances, his shooting (a quality proxy),
         and their pairwise products. Once the
         lineups post the build knows the first, and uses P(on | named sub).
  count: given the role, a negative binomial with
         log mu = b0 + b . [log the minutes that role gets him (his last ten
         starts or sub appearances) and its square, his shots (and for on
         target, on target) per 90 shrunk to his position's, that x started,
         the opponent's shots allowed a game (last 20, vs the league), home,
         started]
         and dispersion alpha = exp(c0 + c1 log mu) per role.
Every line (o0.5 .. o4.5 shots, o0.5 .. o2.5 on target) is read off the mixture.
The line's goals for his team and the team's own shot volume were tried as
terms and each made the fit worse walk-forward; recent form (last five
appearances) added nothing. Walk-forward by season, 2022 burn-in.
Known misses (2024-26), priced if he plays (books void a player who doesn't): the top
decile at o1.5 shots prices ~.66 and hits ~.69, though stars' projected mean and their
start-given-plays are both calibrated; curving the dispersion, a quadratic on the
rate and recency weights each failed to close it (10/19). On target ran ~4% under as
the league's on-target rate rose; a 365-day half-life on its counts trims that.
"""
import json, math, os, sys, warnings
warnings.filterwarnings('ignore')
import numpy as np, pandas as pd
from scipy.special import gammaln
from soccer_fit import poisson_glm, logistic_glm, log_loss, roc_auc_score

from soccer_env import LG, CACHE, OUT, CUP, pool
d = pd.read_csv(os.path.join(CACHE, 'goal_rows.csv'))
d = d[d.imp.notna() & d.tsh.notna() & d.osha.notna()].copy().reset_index(drop=True)
SEASONS = sorted(d.season.unique()); TEST = SEASONS[1:]
POOL = pool(None) if CUP else None
MK = {'sh': {'y': 'shots', 'lines': [0.5, 1.5, 2.5, 3.5, 4.5]}, 'sot': {'y': 'sots', 'lines': [0.5, 1.5, 2.5]}}
ST_MIN, SUB_MIN = 80.0, 21.0      # a role's minutes when he has no history in it (the league's typical)

from soccer_role import role_X, fit_role, role_p

# ── count given role ──
def priors(t):
    p = t[t.played == 1]; out = {}
    for pos, g in p.groupby('pos'):
        n90 = g.mins.sum() / 90; out[pos] = {'sh90': max(g.shots.sum() / n90, 0.003), 'sot90': max(g.sots.sum() / n90, 0.001)}      # a season of keepers without a shot
    return out
def count_X(t, M, kind, started):
    pr = pd.DataFrame(M['priors']).T
    P = pr.reindex(t.pos.fillna('MID')).fillna(pr.loc['MID']).reset_index(drop=True)
    K = M['shrink']; n90 = (t['min'] / 90).values
    sh90 = (t['sh'].values + K * P.sh90.values) / (n90 + K)
    sot90 = (t['sot'].values + K * P.sot90.values) / (n90 + K)
    st = np.asarray(started, float)
    em = np.where(st == 1, t.stMin.fillna(ST_MIN).values, t.subMin.fillna(SUB_MIN).values)
    X = {'lrm': np.log(np.maximum(em, 1) / 90), 'lsh': np.log(sh90), 'lsot': np.log(sot90),
         'losha': np.log(t.osha.values / M['league']['tsh']), 'home': t.home.values.astype(float), 'st': st}
    X['lrm2'] = X['lrm'] ** 2; X['lsh_st'] = X['lsh'] * st          # a starter's shooting counts for more than a sub's
    X['lsh2'] = X['lsh'] ** 2; X['lsot2'] = X['lsot'] ** 2          # the best shooters bend up (10/19: +0.0005 / +0.0007 log loss)
    if EU:                                                          # Europe's extra inputs (12/25), see FEATS_EU
        X['limp'] = np.log(t.imp.values / M['league']['imp']); X['loimp'] = np.log(t.oppImp.values / M['league']['imp']); X['ltsh'] = np.log(t.tsh.values / M['league']['tsh'])
        X['form'] = np.log((t.rsh.values + 4 * sh90) / (t.rmin.values / 90 + 4)) - X['lsh']
        X['lg'] = np.log((t['np'].values + 1.5) / (n90 + 15))
        if CUP: X['lu'] = np.log(t.uimp.fillna(t.imp).values / M['league']['imp'])
        for p in ['DEF', 'FWD', 'GK']: X['is' + p] = (t.pos.values == p).astype(float)
    return pd.DataFrame(X)
FEATS = {'sh': ['lrm', 'lrm2', 'lsh', 'lsh2', 'lsh_st', 'losha', 'home', 'st'], 'sot': ['lrm', 'lrm2', 'lsot', 'lsot2', 'lsh', 'lsh_st', 'losha', 'home', 'st']}
# on target's rate has risen season on season (2025-26 ran ~4% over a flat fit): its counts weight recent games,
# a 365-day half-life back from the newest row (shots showed no drift and stay flat)
HALF_LIFE = {'sot': 365}
# Europe (12/25, Premier League walk-forward 2023-26, starters' count log loss): the line's goals for each side, his team's
# own shots, his last five against his norm, his finishing and his position each helped, and together beat the MLS set in
# every season (shots -0.0034, z 7; on target -0.0018, z 5). In MLS the line and team shots made it worse, so MLS keeps its
# own list. ESPN's 2021-24 rows miss ~7% of on-target shots (none since); correcting for that, or a half-life, added nothing.
EU = LG != 'mls'
if EU:
    X_EU = ['limp', 'loimp', 'ltsh', 'form', 'lg', 'isDEF', 'isFWD', 'isGK'] + (['lu'] if CUP else [])
    FEATS = {'sh': FEATS['sh'] + ['lsot'] + X_EU, 'sot': FEATS['sot'] + X_EU}; HALF_LIFE = {}
SHRINK = 4.0 if EU else 3.0
def mu_role(t, M, kind, started):
    X = count_X(t, M, kind, started); c = M['coef']
    return np.exp(c['b0'] + sum(c[f] * X[f].values for f in FEATS[kind]))

def nb_logpmf(y, mu, a):
    r = 1 / a
    return gammaln(y + r) - gammaln(r) - gammaln(y + 1) + r * np.log(r / (r + mu)) + y * np.log(mu / (r + mu))
def nb_pmf_upto(mu, a, K):
    """[P(X=0..K)] per row."""
    r = 1 / a; out = [(r / (r + mu)) ** r]
    for x in range(1, K + 1): out.append(out[-1] * (x - 1 + r) / x * (mu / (r + mu)))
    return np.array(out)
def disp(M, mu, role):
    c = M['disp'][role]; return np.exp(c[0] + c[1] * np.log(mu))

def fit(t, kind, shrink=SHRINK):
    more = pd.concat([t, POOL[POOL.season <= t.season.max()]]).reset_index(drop=True) if CUP else t        # what the counts are fitted on
    M = {'priors': priors(more), 'shrink': shrink, 'league': {'tsh': float(t.drop_duplicates(['gid', 'team']).tsh.mean()), **({'imp': float(t.drop_duplicates(['gid', 'team']).imp.mean())} if EU else {})}, 'role': fit_role(t)}
    p = t[t.played == 1]; y = p[MK[kind]['y']].values.astype(float)
    q = more[more.played == 1]; X = count_X(q, M, kind, q.started.values); yq = q[MK[kind]['y']].values.astype(float)
    w = None
    if kind in HALF_LIFE:
        age = (pd.to_datetime(p.date).max() - pd.to_datetime(p.date)).dt.days.values; w = 0.5 ** (age / HALF_LIFE[kind])
    b0, b = poisson_glm(X[FEATS[kind]].values, yq, w=w)
    M['coef'] = {'b0': float(b0), **{f: float(v) for f, v in zip(FEATS[kind], b)}}
    M['disp'] = {}
    for role, sel in [('start', p.started.values == 1), ('sub', p.started.values == 0)]:
        mu = mu_role(p[sel], M, kind, np.full(sel.sum(), 1 if role == 'start' else 0)); yy = y[sel]
        best = min(((c0, c1) for c0 in np.arange(-3, 1.01, 0.1) for c1 in np.arange(-1.5, 0.51, 0.1)),
                   key=lambda c: -nb_logpmf(yy, mu, np.exp(c[0] + c[1] * np.log(mu))).sum())
        M['disp'][role] = [round(float(best[0]), 2), round(float(best[1]), 2)]
    return M

def pmf(t, M, kind, K=10, known=None):
    """The mixture's P(X=0..K) per row. known: None (pre-lineup), or arrays started / squad (lineups out)."""
    n = len(t); ms = mu_role(t, M, kind, np.ones(n)); mb = mu_role(t, M, kind, np.zeros(n))
    if known is None: ps, pb = role_p(t, M['role'])
    else:
        st, sq = known; ps = st.astype(float); pb = np.where((st == 0) & (sq == 1), M['role']['benchOn'], 0.0)
    P = ps * nb_pmf_upto(ms, disp(M, ms, 'start'), K) + pb * nb_pmf_upto(mb, disp(M, mb, 'sub'), K)
    P[0] += 1 - ps - pb
    return P, ps * ms + pb * mb

def walk(kind):
    out = []
    for s in TEST:
        tr, te = d[d.season < s], d[d.season == s].copy()
        M = fit(tr, kind)
        P, mu = pmf(te, M, kind); te['mu'] = mu
        for i in range(11): te[f'p{i}'] = P[i]
        Pk, muk = pmf(te, M, kind, known=(te.started.values, te.squad.values))
        for i in range(11): te[f'k{i}'] = Pk[i]
        out.append(te)
    return pd.concat(out)

# The league's current level (12/26, five European leagues, 2023-26): shots run a few percent over or under a fit on past
# seasons for months at a time (2026-27 is up everywhere), so the build scales every mean by recent actual over projected,
# (sum w y + K) / (sum w mu + K), w halving every 45 days, players who played, role known. Walk-forward count log loss
# better by .00028 on shots (z 4.4) and .00021 on target (z 5.7); one league alone couldn't show it. scripts/soccer-shots.js
# levelOf applies it, build-soccer.js adds each new final; the days below start it off.
LEVEL_DAYS = 270
def level_days(t, M, kind):
    p = t[(t.played == 1) & (pd.to_datetime(t.date) > pd.to_datetime(t.date).max() - pd.Timedelta(days=LEVEL_DAYS))]
    q = pd.DataFrame({'date': p.date.values, 'y': p[MK[kind]['y']].values, 'mu': mu_role(p, M, kind, p.started.values)}).groupby('date').sum()
    return {k: [int(r.y), round(float(r.mu), 4)] for k, r in q.iterrows()}

def over(P, L, pre='p'): return 1 - sum(P[f'{pre}{i}'] for i in range(int(L) + 1))

if __name__ == '__main__':
    models = {}
    for kind in ['sh', 'sot']:
        y_ = MK[kind]['y']
        print(f"\n════ {'SHOTS' if kind == 'sh' else 'SHOTS ON TARGET'} ════")
        P = walk(kind); ev = P[P.season > TEST[0]]; y = np.minimum(ev[y_].values, 10)
        ll = -np.mean(np.log(np.clip(np.choose(y, [ev[f'p{i}'].values for i in range(11)]), 1e-12, 1)))
        print(f"walk-forward {TEST[1]}-{TEST[-1]}: {len(ev):,} player-games, mean {ev[y_].mean():.3f} vs projected {ev.mu.mean():.3f}, count log lik/row {ll:.4f}")
        print(f"{'line':>6} {'rate':>6} | {'pre-lineup LL':>13} {'AUC':>6} {'top 10%':>14} | {'lineups-out LL':>14} {'AUC':>6}")
        for L in MK[kind]['lines']:
            h = (ev[y_].values > L).astype(int); p = np.clip(over(ev, L).values, 1e-6, 1 - 1e-6); pk = np.clip(over(ev, L, 'k').values, 1e-6, 1 - 1e-6)
            top = p >= np.quantile(p, .9)
            print(f"  o{L:<4} {h.mean():6.3f} | {log_loss(h, p):13.5f} {roc_auc_score(h, p):6.3f} {p[top].mean():6.3f}→{h[top].mean():.3f} | {log_loss(h, pk):14.5f} {roc_auc_score(h, pk):6.3f}")
        L = 1.5 if kind == 'sh' else 0.5
        p = over(ev, L).values; h = ev[y_].values > L; q = pd.qcut(p, 10, labels=False, duplicates='drop')
        print(f'calibration o{L} (pre-lineup):', '  '.join(f"{p[q == i].mean():.2f}→{h[q == i].mean():.2f}" for i in range(int(q.max()) + 1)))
        pk = over(ev, L, 'k').values; q = pd.qcut(pk, 10, labels=False, duplicates='drop')
        print(f'calibration o{L} (lineups out):', '  '.join(f"{pk[q == i].mean():.2f}→{h[q == i].mean():.2f}" for i in range(int(q.max()) + 1)))
        for s, g in P.groupby('season'): print(f"  {s}: projected {g.mu.mean():.3f} vs {g[y_].mean():.3f}")
        M = fit(d, kind); M['lines'] = MK[kind]['lines']
        M['meta'] = {'walkForward': {'seasons': [int(s) for s in TEST[1:]], 'countLogLik': round(float(ll), 5),
                     'auc': {str(L): round(roc_auc_score((ev[y_].values > L).astype(int), over(ev, L).values), 4) for L in MK[kind]['lines']}}}
        if EU: M['level'] = {'to': str(d.date.max()), 'days': level_days(d, M, kind)}
        models[kind] = M
        print('export', M['coef'], M['disp'], M['role'])

    if '--no-write' not in sys.argv:
        models['meta'] = {'fitted': pd.Timestamp.now().strftime('%Y-%m-%d'), 'rows': int(len(d)), 'stMin': ST_MIN, 'subMin': SUB_MIN}
        json.dump(models, open(OUT('shots-model.json'), 'w'), indent=1)
        print('\nwrote', OUT('shots-model.json'))
        # every row's pre-lineup ladder by the exported models, for the build-side parity check
        out = d[['gid', 'pid', 'team']].copy()
        for kind in ['sh', 'sot']:
            P, mu = pmf(d, models[kind], kind); out[f'mu_{kind}'] = mu
            for L in models[kind]['lines']: out[f'{kind}_{L}'] = 1 - P[:int(L) + 1].sum(axis=0)
        out.to_csv(os.path.join(CACHE, 'shot_preds.csv'), index=False)
