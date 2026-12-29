"""Do the NFL slip's same-game prices come true? (12/29) nhl_pairs_check.py's test on sgp_nfl.py's walk-forward margins, 2019-2025: each pair
type the slip can hold, priced as parlay.js SGP_NFL does (0 = multiplied) against how often both landed, then the rho that makes the price
come true, tested on 2025 after fitting on the seasons before. New here: rushing + receiving yards (by position: a receiver's is nearly his
receiving yards), 2+ TDs, first TD, and the kicker's bets, which the slip multiplied blind.
    python3 research/nfl_pairs_check.py --frame    margins (cached)        python3 research/nfl_pairs_check.py    the test (nfl_pairs_price.json)"""
import os, sys, re, json, time, itertools, warnings
warnings.filterwarnings('ignore')
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE); os.environ.setdefault('PICKS_CACHE', os.path.join(HERE, '.cache/nfl'))
import numpy as np, pandas as pd
from concurrent.futures import ProcessPoolExecutor
from nhl_pairs_check import job
OUT = os.path.join(HERE, '.cache/nflpairs.parquet')
FL = {'td_wr': .12, 'td_rb': .15, 'td_qb': .08, 'td2': .02, 'tdf': .03}          # the ones people bet


def frame():
    import sgp_nfl as S
    R, U, Q, Kx, T = S.margins(); d = S.load(); ctx = S.game_ctx(d); sk, _, kk = S.tables(d); sk = S.priors(sk.merge(ctx, on=['game_id', 'team']), ['rec', 'tgt', 'ryds', 'rush', 'car'])
    sk['yrr'] = (sk.ryds + sk.rush).clip(lower=0); sk = sk.sort_values(['pid', 'season', 'week']).reset_index(drop=True); g = sk.groupby('pid', sort=False).yrr
    sk['yrr_prior'] = sk.ryds_prior + sk.rush_prior; sk['yrr_l3'] = g.transform(lambda x: x.shift(1).rolling(3, min_periods=1).mean()).fillna(sk.yrr_prior)
    Z = sk[(sk.games_prior >= 3) & ((sk.tgt_prior >= 3) | (sk.car_prior >= 6))].copy(); Z['mu'], Z['al'] = S.walk(Z, 'yrr', ['yrr_prior', 'yrr_l3', 'tgt_prior', 'car_prior', 'tgt_l3', 'car_l3', 'implied', 'spread_own'])
    Z = Z.dropna(subset=['mu']); Z['p'], Z['y'] = S.at_even(Z, 'yrr', Z.mu, Z.al, maxL=230)
    # kicks: made field goals and extra points beside his points
    k = d[d.kicker_player_id.notna() & (d.field_goal_result.notna() | d.extra_point_result.notna())]; k = k.assign(fg=(k.field_goal_result == 'made') * 1., pat=(k.extra_point_result == 'good') * 1.).groupby(['game_id', 'posteam', 'kicker_player_id'], as_index=False)[['fg', 'pat']].sum().rename(columns={'posteam': 'team', 'kicker_player_id': 'pid'})
    k = S.priors(k.merge(ctx, on=['game_id', 'team']), ['fg', 'pat']); k = k[k.games_prior >= 3].copy()
    for c in ('fg', 'pat'): k['mu'], k['al'] = S.walk(k, c, [c + '_prior', c + '_l3', 'implied', 'spread_own']); k['p_' + c], k['y_' + c] = S.at_even(k, c, k.mu.fillna(1), k.al.fillna(0), maxL=8); k.loc[k.mu.isna(), 'p_' + c] = np.nan
    T = T.merge(pd.read_parquet(S.BT.DATA)[['game_id', 'pid', 'tds', 'first_td']], on=['game_id', 'pid']); lam = -np.log1p(-T.p_td.clip(upper=.95)); T['p_2'] = 1 - np.exp(-lam) * (1 + lam); T['y_2'] = T.tds >= 2
    tot = lam.groupby(T.game_id).transform('sum'); T['p_f'] = lam / tot * (1 - np.exp(-tot)); T['y_f'] = T.first_td > 0; T['p_f'] *= T.y_f.sum() / T.p_f.sum()
    pos = pd.read_parquet(S.BT.DATA)[['game_id', 'pid', 'position']].drop_duplicates(['game_id', 'pid']); Z = Z.merge(pos, on=['game_id', 'pid']); part = lambda df, p, y, kind: df[['game_id', 'team', 'pid', p, y]].set_axis(['game_id', 'team', 'pid', 'p', 'y'], axis=1).assign(kind=kind)
    L = [part(R, 'p_rec', 'y_rec', 'rec'), part(R, 'p_ryds', 'y_ryds', 'yrec'), part(U, 'p_rush', 'y_rush', 'yrush'), part(Q, 'p_cmp', 'y_cmp', 'cmp'), part(Q, 'p_pyds', 'y_pyds', 'ypass'), part(Q, 'p_int', 'y_int', 'int'), part(Q, 'p_ptd', 'y_ptd', 'ptd'),
         part(Kx, 'p_kp', 'y_kp', 'kpts'), part(k, 'p_fg', 'y_fg', 'kfg'), part(k, 'p_pat', 'y_pat', 'kpat'), part(Z[Z.position == 'RB'], 'p', 'y', 'yrr_rb'), part(Z[Z.position.isin(['WR', 'TE'])], 'p', 'y', 'yrr_wr'), part(T, 'p_2', 'y_2', 'td2'), part(T, 'p_f', 'y_f', 'tdf')]
    for q, n in ((['WR', 'TE'], 'td_wr'), (['RB'], 'td_rb'), (['QB'], 'td_qb')): L.append(part(T[T.position.isin(q)], 'p_td', 'y_td', n))
    L = pd.concat(L, ignore_index=True).dropna(subset=['p']); L['season'] = L.game_id.str[:4].astype(int); L['y'] = L.y.astype(bool); L.to_parquet(OUT)
    L = L[L.p >= L.kind.map(FL).fillna(0)]; print(L.groupby('kind').agg(n=('p', 'size'), priced=('p', 'mean'), hit=('y', 'mean')).round(3).to_string()); print(L.assign(r=L.y).groupby(['kind', 'season'])[['p', 'y']].mean().eval('y / p').unstack().round(2).to_string())


def level(L):
    """sgp_nfl.py's margins are stand-ins, and some sit off their level (yards 2-3 points high, kicks 6): a pair would look overpriced for
    that alone. The live models are calibrated, so each market is put back on its own hit rate, by position, before pairing."""
    from scipy.optimize import brentq
    from scipy.special import expit, logit
    pos = pd.read_parquet(os.path.join(HERE, 'dataset.parquet'), columns=['pid', 'position']).drop_duplicates('pid').set_index('pid').position; L = L.assign(pos=L.pid.map(pos).fillna('K'), p=L.p.clip(1e-4, .9999)); out = []
    for _, d in L.groupby(['kind', 'pos']):
        x = logit(d.p.values); m = d.y.mean(); out.append(d.assign(p=expit(x + brentq(lambda c: expit(x + c).mean() - m, -3, 3)) if len(d) >= 300 and 0 < m < 1 else d.p))
    return pd.concat(out)


def main():
    t = time.time(); L = pd.read_parquet(OUT); L = L[L.p >= L.kind.map(FL).fillna(0)]; L = level(L); js = open(os.path.join(HERE, '../parlay.js')).read(); js = js[js.index('const SGP_NFL ='):]; R = {k: float(v) for k, v in re.findall(r"'([\w|]+)': (-?[\d.]+)", js[:js.index('};')])}
    by = {k: d for k, d in L.groupby('kind')}; J, un = [], set()
    for ka, kb in itertools.combinations_with_replacement(sorted(by), 2):
        A, B = by[ka], by[kb]
        for rel in ('same', 'team', 'opp'):
            if rel == 'same':
                if ka == kb: continue
                P = A.merge(B, on=['game_id', 'season', 'pid'], suffixes=('_a', '_b'))
            else:
                P = A.merge(B, on=['game_id', 'season'], suffixes=('_a', '_b')); P = P[(P.team_a == P.team_b) & (P.pid_a != P.pid_b)] if rel == 'team' else P[P.team_a != P.team_b]
                if ka == kb: P = P[P.pid_a < P.pid_b]
            if len(P) < 1500 or (P.y_a & P.y_b).sum() < 60: continue
            key = f'{rel}|{ka}|{kb}'
            if key not in R: un.add(key)
            J.append((key, P.p_a.values, P.p_b.values, (P.y_a & P.y_b).values.astype(float), P.game_id.values, P.season.values, R.get(key, 0.), 1.))
    print(len(J), 'pair types', round(time.time() - t), 's', flush=True)
    with ProcessPoolExecutor(6) as ex: o = dict(ex.map(job, sorted(J, key=lambda j: -len(j[1]))))
    o = {j[0]: {**o[j[0]], 'unmeasured': j[0] in un} for j in J}; json.dump(o, open(os.path.join(HERE, 'nfl_pairs_price.json'), 'w'), indent=1)
    # worth a change: the slip's price is off by 3%+, beyond noise, and the refit is closer on 2025
    off = {k: r for k, r in o.items() if abs(r['ratio'] - 1) >= .03 and (r['ci'][0] > 1 or r['ci'][1] < 1)}
    print(f"off by 3%+ beyond noise: {len(off)} of {len(o)} ({sum(r['unmeasured'] for r in off.values())} of them never measured)")
    for k, r in sorted(off.items(), key=lambda x: (x[0].split('|')[0], -abs(x[1]['ratio'] - 1))): h = r['held']; print(f"{k:24s}{'NEW ' if r['unmeasured'] else '    '}n {r['n']:6d} both {r['both']:5d}  {r['ratio']:.3f} [{r['ci'][0]:.2f}-{r['ci'][1]:.2f}] needs {r['rho']:+.3f} [{r['rho_ci'][0]:+.2f},{r['rho_ci'][1]:+.2f}] slip {r['old']:+.3f} | 2025: slip {h and h[1]} refit {h and h[2]} ({h and h[3]}){'' if not h or abs(h[2] - 1) < abs(h[1] - 1) else '  WORSE'}")
    near = [r for k, r in o.items() if k not in off]; print('the rest:', len(near), 'within', round(max(abs(r['ratio'] - 1) for r in near), 3)); print(round(time.time() - t), 's')


if __name__ == '__main__': frame() if '--frame' in sys.argv else main()
