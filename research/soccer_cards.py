"""Player cards ("to be booked": yellow or red in the 90), all eight leagues: walk-forward fit, report, export (12/29).

    node research/soccer_fouls.mjs                   # fouls, once
    node research/soccer_goals_rows.mjs <league>     # (soccer_cup_rows.mjs for ucl, uel)
    python3 research/soccer_cards.py                 # report + write soccer/cards-model.json     (--cached: rows already priced)
    node research/soccer_cards_parity.mjs

He starts, or comes off the bench (the goal model's own chances, soccer_props.py --league); given the role, a card is 1 - e^(-a mu^k),
mu log-linear in that role's minutes, his cards and his fouls per 90 (shrunk to his position's), both sides' cards and fouls against the
league's, the league's level this season, and the line. The referee is not in it: ESPN names none before the big leagues' games."""
import json, os, subprocess, sys, warnings
warnings.filterwarnings('ignore')
import numpy as np, pandas as pd
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
from soccer_props import LGS, TMP, grid, bins
from soccer_fit import poisson_glm, log_loss, roc_auc_score
OUT = os.path.join(HERE, '..', 'soccer', 'cards-model.json')
K_C, K_F, K_F8, IMP0, LYC0 = 12.0, 4.0, 4.0, 1.4, 2.0
FE = ['lrm', 'st', 'lc', 'lf', 'form', 'lw', 'ltc', 'loc', 'ltf', 'lof', 'lev', 'gap', 'tot', 'home', 'isDEF', 'isFWD', 'isGK']

def main():
    from concurrent.futures import ThreadPoolExecutor
    if '--cached' not in sys.argv:
        with ThreadPoolExecutor(4) as ex:
            for r in ex.map(lambda l: subprocess.run([sys.executable, os.path.join(HERE, 'soccer_props.py'), '--league'], env={**os.environ, 'SOC': l}, capture_output=True, text=True), LGS):
                if r.returncode: sys.exit(r.stderr[-1500:])
    D = pd.concat([pd.read_parquet(TMP(l)) for l in LGS]).reset_index(drop=True); n0 = len(D); D = D[D.cknown == 1].reset_index(drop=True)
    D['yr'] = D.season.astype(int); YRS = sorted(D.yr.unique()); EV = [y for y in YRS if y >= YRS[0] + 2]
    print(f'{len(D):,} rows of {n0:,} (the rest: ESPN has no fouls), {D.gid.nunique():,} games, {YRS[0]}-{YRS[-1]}; graded {EV[0]}-{EV[-1]}')
    st, pl, y = (D.started == 1).values, (D.played == 1).values, D.card.values.astype(int); ps, pb, play = D.ps.values, D.pb.values, (D.ps + D.pb).values
    def pri(m):
        t = D[m & pl]; return {p: {'c90': round(x.card.sum() / (x.mins.sum() / 90), 4), 'f90': round(max(x.fouls.sum() / (x.mins.sum() / 90), .01), 4), 'w90': round(max(x.fw.sum() / (x.cmin.sum() / 90), .01), 4)} for p, x in t.groupby('pos')}
    pos = D.pos.where(D.pos.isin(['GK', 'DEF', 'MID', 'FWD']), 'MID')
    def X_(PR, role):
        q = lambda k: pos.map({p: v[k] for p, v in PR.items()}).values.astype(float); n = D.cmin / 90; em = np.where(role, D.stMin.fillna(80), D.subMin.fillna(21))
        c90, f90, w90 = (D.cards + K_C * q('c90')) / (n + K_C), (D.fc + K_F * q('f90')) / (n + K_F), (D.fw + K_F * q('w90')) / (n + K_F)
        X = {'lrm': np.log(np.maximum(em, 1) / 90), 'st': np.asarray(role, float), 'lc': np.log(c90 / q('c90')), 'lf': np.log(f90), 'form': np.log((D.fc8 + K_F8 * f90) / (D.c8min / 90 + K_F8)) - np.log(f90), 'lw': np.log(w90),
             'ltc': np.log(D.tyc / D.lyc), 'loc': np.log(D.oyca / D.lyc), 'ltf': np.log(D.tfl / D.lfl), 'lof': np.log(D.ofla / D.lfl), 'lev': np.log(D.lyc / LYC0), 'gap': np.log(D.imp / D.oppImp), 'tot': np.log((D.imp + D.oppImp) / (2 * IMP0)), 'home': D.home.astype(float),
             **{f'is{p}': (pos == p).values.astype(float) for p in ('DEF', 'FWD', 'GK')}}
        return pd.DataFrame(X)
    def fit(m, use):
        PR = pri(m); g = m & pl; b0, b = poisson_glm(X_(PR, st)[use].values[g], y[g].astype(float)); A = {'priors': PR, 'coef': {'b0': float(b0), **{f: float(v) for f, v in zip(use, b)}}, 'cal': {}}
        ms, mb = mus(A, use)
        for l in LGS:
            h = m & (D.lg == l).values; o = {}
            for md, (qs, qb) in (('pre', (ps, pb)), ('known', (st.astype(float), np.where((D.squad == 1) & ~st, D.bo, 0)))):
                S, B, u, v, Y = ms[h], mb[h], qs[h], qb[h], y[h]; a, k = grid(Y, lambda a, k: u * (1 - np.exp(-a * S ** k)) + v * (1 - np.exp(-a * B ** k)), np.arange(.8, 1.36, .03), np.arange(.85, 1.22, .03)); o[md] = {'a': a, 'k': k}
            A['cal'][l] = o
        return A
    def mus(A, use): return [np.exp(A['coef']['b0'] + X_(A['priors'], np.full(len(D), r))[use].values @ [A['coef'][f] for f in use]) for r in (True, False)]
    def price(A, use):
        ms, mb = mus(A, use); f = lambda mu, m: 1 - np.exp(-D.lg.map({l: A['cal'][l][m]['a'] for l in LGS}).values * mu ** D.lg.map({l: A['cal'][l][m]['k'] for l in LGS}).values)
        return (ps * f(ms, 'pre') + pb * f(mb, 'pre')) / play, f(ms, 'known'), f(mb, 'known')
    e = np.isin(D.yr, EV) & pl
    def wf(use):
        pr, kn = np.full(len(D), np.nan), np.full(len(D), np.nan)
        for s in EV: A = fit((D.yr < s).values, use); h = (D.yr == s).values; p, a, b = price(A, use); pr[h] = p[h]; kn[h] = np.where(st, a, b)[h]
        return pr, kn
    say = lambda nm, q: print(f"  {nm:26s} log loss {log_loss(y[e], q[0][e]):.5f} / {log_loss(y[e], q[1][e]):.5f}  AUC {roc_auc_score(y[e], q[0][e]):.4f} / {roc_auc_score(y[e], q[1][e]):.4f}  starters {roc_auc_score(y[e & st], q[1][e & st]):.4f}")
    if '--ablate' in sys.argv:
        with ThreadPoolExecutor(3) as ex:
            T = [('role, position', ['lrm', 'st', 'isDEF', 'isFWD', 'isGK'])] + [('all', FE)] + [(f'without {"+".join(d)}', [f for f in FE if f not in d]) for d in (['lc'], ['lf', 'form'], ['form'], ['lw'], ['ltc', 'loc'], ['ltf', 'lof'], ['lev'], ['gap', 'tot'], ['tot'], ['home'])]
            for (nm, _), q in zip(T, ex.map(lambda t: wf(t[1]), T)): say(nm, q)
        return
    pr, kn = wf(FE); say('all', (pr, kn)); A = {**fit(np.ones(len(D), bool), FE), 'k': {'c': K_C, 'f': K_F, 'f8': K_F8}, 'imp0': IMP0, 'lyc0': LYC0, 'roleMin': {'start': 80.0, 'sub': 21.0}}
    A['wf'] = {l: {'auc': round(roc_auc_score(y[g], pr[g]), 4), 'aucKnown': round(roc_auc_score(y[g], kn[g]), 4), 'seasons': [int(EV[0]), int(EV[-1])]} for l in LGS for g in [e & (D.lg == l).values]}
    print({k: round(v, 3) for k, v in A['coef'].items()}); print(A['priors'])
    print(f"  he played: carded {y[e].mean():.4f}, pre-lineup {pr[e].mean():.4f}, role known {kn[e].mean():.4f}; starters {y[e & st].mean():.4f} / {kn[e & st].mean():.4f}, subs {y[e & ~st].mean():.4f} / {kn[e & ~st].mean():.4f}")
    C = [0, .03, .06, .09, .12, .15, .18, .21, .25, .3, .36, 1]; print('  pre-lineup:', bins(pr[e], y[e], C)); print('  starters:  ', bins(kn[e & st], y[e & st], C)); print('  subs:      ', bins(kn[e & ~st], y[e & ~st], C))
    for l in LGS: g = e & (D.lg == l).values; print(f"   {l:10s} carded {y[g].mean():.4f} priced {pr[g].mean():.4f} known {kn[g].mean():.4f}  AUC {A['wf'][l]['auc']} / {A['wf'][l]['aucKnown']}  {'  '.join(f'{s}: {y[g & (D.yr == s).values].mean():.3f} / {kn[g & (D.yr == s).values].mean():.3f}' for s in EV)}")
    D['card_pre'], D['card_known'] = pr, kn
    D[['lg', 'gid', 'pid', 'name', 'team', 'season', 'date', 'pos', 'played', 'started', 'squad', 'card', 'card_pre', 'card_known']].to_parquet(os.path.join(HERE, '.cache/soccer/cards-wf.parquet'))
    A['meta'] = {'fitted': pd.Timestamp.now().strftime('%Y-%m-%d'), 'rows': int(len(D))}
    if '--no-write' not in sys.argv:
        json.dump(A, open(OUT, 'w'), indent=1); print('wrote soccer/cards-model.json'); p, a, b = price(A, FE); X = D[D.yr == YRS[-1]].index
        D.loc[X].assign(p=p[X], pst=a[X], psub=b[X]).to_csv(os.path.join(HERE, '.cache/soccer/cards_preds.csv'), index=False)

if __name__ == '__main__': main()
