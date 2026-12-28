"""Soccer same-game parlay correlations: sgp_core's copula rho per pair type, all eight leagues, walk-forward.

    python3 research/sgp_soccer.py            # prices each league (cached), fits, writes research/sgp_soccer.json

Margins are the shipped models' own walk-forward prices IF HE PLAYS (a book voids a leg whose man doesn't, so only
players who took part are rows), twice: before the lineups (start and bench mixed) and with his role known. The
correlation is what's left after the price, so before lineups it also carries "he turned out to start".
  same player   every line of shots, on target and the goal against each other. A goal is a shot on target and a shot
                (ESPN counts it so), so some pairs are one bet: P(goal and 1+ shot) = P(goal). Those are listed, not fitted.
  teammates, opponents   his line nearest even and his goal, each against the other man's
A pair ships when its 95% game-bootstrap interval excludes zero; the rest are measured independent.
"""
import itertools, json, os, subprocess, sys, warnings
warnings.filterwarnings('ignore')
import numpy as np, pandas as pd
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
LEAGUES = ['mls', 'epl', 'laliga', 'seriea', 'bundesliga', 'ligue1', 'ucl', 'uel']
OUT = lambda lg: os.path.join(HERE, f'.cache/soccer/sgp-{lg}.parquet')
SH, ST = [0.5, 1.5, 2.5, 3.5, 4.5], [0.5, 1.5, 2.5]

def price():
    """One league (SOC): every walk-forward player-game who played, each market's chance before and after lineups."""
    import soccer_shots as S, soccer_goals as G
    from soccer_role import role_p
    from soccer_env import LG
    parts = {}
    for kind, lines in (('sh', SH), ('sot', ST)):
        out = []
        for s in S.TEST:
            tr, te = S.d[S.d.season < s], S.d[S.d.season == s]; M = S.fit(tr, kind)
            ps, pb = role_p(te, M['role']); play = np.maximum(ps + pb, 1e-6)
            P, _ = S.pmf(te, M, kind); K, _ = S.pmf(te, M, kind, known=(te.started.values, np.ones(len(te))))
            on = np.where(te.started.values == 1, 1.0, M['role']['benchOn'])
            o = te[['gid', 'date', 'season', 'team', 'pid', 'pos', 'played', 'started', 'goals', 'shots', 'sots']].copy()
            for L in lines:
                o[f'{kind}{L}'] = (ps + pb - P[:int(L) + 1].sum(axis=0) + (1 - ps - pb)) / play        # P(over) / P(plays)
                o[f'{kind}{L}k'] = (1 - K[:int(L) + 1].sum(axis=0)) / on
            out.append(o)
        parts[kind] = pd.concat(out)
    g = []
    for s in G.TEST:
        tr, te = G.d[G.d.season < s], G.d[G.d.season == s]; M = G.fit(tr, {'g': 25 if LG == 'mls' else 40, 'sh': 3})
        ps, pb = role_p(te, M['role'])
        o = te[['gid', 'pid']].copy(); o['g'] = G.predict(te, M) / np.maximum(ps + pb, 1e-6)
        o['gk'] = G.predict(te, M, (te.started.values, np.ones(len(te)))) / np.where(te.started.values == 1, 1.0, M['role']['benchOn']); g.append(o)
    k = ['gid', 'pid']
    F = parts['sh'].merge(parts['sot'][k + [c for c in parts['sot'] if c.startswith('sot') and c != 'sots']], on=k).merge(pd.concat(g), on=k)
    F = F[F.played == 1].copy(); F['lg'] = LG; F.to_parquet(OUT(LG)); print(LG, len(F), 'player-games', F.gid.nunique(), 'games')

def main():
    from sgp_core import fit_rho
    from concurrent.futures import ThreadPoolExecutor
    need = [l for l in LEAGUES if not os.path.exists(OUT(l))]
    with ThreadPoolExecutor(4) as ex:
        for r in ex.map(lambda l: subprocess.run([sys.executable, __file__, '--price'], env={**os.environ, 'SOC': l}, capture_output=True, text=True), need): print(r.stdout.strip(), r.stderr.strip()[-400:] if r.returncode else '')
    D = pd.concat([pd.read_parquet(OUT(l)) for l in LEAGUES]).reset_index(drop=True); D['G'] = D.lg + '|' + D.gid.astype(str)
    D = D.drop_duplicates(['G', 'pid'])
    print(f'{len(D):,} player-games, {D.G.nunique():,} games'); bad = ((D.goals > D.sots) | (D.sots > D.shots)); print(f'goals > on target or on target > shots: {bad.mean():.3%}')
    D = D[~bad].reset_index(drop=True)
    for c in [c for c in D if c[:2] in ('sh', 'so') and c not in ('shots', 'sots') or c in ('g', 'gk')]: D[c] = D[c].clip(.002, .998)
    Y = {'g': D.goals > 0, **{f'sh{L}': D.shots > L for L in SH}, **{f'sot{L}': D.sots > L for L in ST}}
    for k, y in Y.items(): print(f"  {k:7s} hit {y.mean():.4f}  priced {D[k].mean():.4f}  role known {D[k + 'k'].mean():.4f}")
    res = {}; rng = np.random.default_rng(1)
    def fit(name, pa, pb, ya, yb, gr, boot=24, cap=250_000):
        if len(pa) > cap: ix = rng.choice(len(pa), cap, replace=False); pa, pb, ya, yb, gr = pa[ix], pb[ix], ya[ix], yb[ix], gr[ix]
        r = fit_rho(pa, pb, ya, yb, groups=gr, boot=boot); ok = r['lo'] > 0 or r['hi'] < 0; res[name] = {**r, 'ship': bool(ok)}
        print(f"  {name:30s} n {len(pa):7,d} rho {r['rho']:+.3f} [{r['lo']:+.3f}, {r['hi']:+.3f}]  both hit {r['obs_both']:.4f} vs multiplied {r['indep_both']:.4f}  {'SHIP' if ok else 'indep'}", flush=True)
    print('\nSAME PLAYER (pre-lineup | role known)')
    IMPLIED = lambda a, b: a == 'g' and b in ('sh0.5', 'sot0.5') or a.startswith('sot') and b.startswith('sh') and float(b[2:]) <= float(a[3:])
    V = D.g.values >= .02
    for a, b in [('g', k) for k in Y if k != 'g'] + [(f'sot{x}', f'sh{y}') for x in ST for y in SH]:
        if IMPLIED(a, b): continue
        for sfx, lab in (('', ''), ('k', ' known')):
            m = V & (D[a + sfx].values > .01) & (D[b + sfx].values > .01)
            fit(f'same|{a}|{b}{lab}', D[a + sfx].values[m], D[b + sfx].values[m], Y[a].values[m], Y[b].values[m], D.G.values[m], boot=12, cap=150_000)
    print('\nTWO MEN')
    for sfx, lab in (('', ''), ('k', ' known')):
        E = {'g': (D['g' + sfx].values, Y['g'].values, D['g' + sfx].values >= .06)}
        for kind, lines in (('sh', SH), ('sot', ST)):
            A = D[[f'{kind}{L}{sfx}' for L in lines]].values; j = np.abs(A - .5).argmin(axis=1); r = np.arange(len(D))
            E[kind] = (A[r, j], np.column_stack([Y[f'{kind}{L}'].values for L in lines])[r, j], A[r, j] >= .15)
        order = D.groupby('G').indices; I, J = [], []
        for ix in order.values():
            a, b = np.triu_indices(len(ix), 1); I.append(ix[a]); J.append(ix[b])
        I, J = np.concatenate(I), np.concatenate(J); mate = (D.team.values[I] == D.team.values[J])
        for a, b in itertools.combinations_with_replacement(['g', 'sh', 'sot'], 2):
            for rel, m0 in (('team', mate), ('opp', ~mate)):
                x, y = (I, J)
                if a != b: x, y, m0 = np.concatenate([I, J]), np.concatenate([J, I]), np.concatenate([m0, m0])
                m = m0 & E[a][2][x] & E[b][2][y]; x, y = x[m], y[m]
                fit(f'{rel}|{a}|{b}{lab}', E[a][0][x], E[b][0][y], E[a][1][x], E[b][1][y], D.G.values[x])
    json.dump(res, open(os.path.join(HERE, 'sgp_soccer.json'), 'w'), indent=1); print('wrote research/sgp_soccer.json')

if __name__ == '__main__': price() if '--price' in sys.argv else main()
