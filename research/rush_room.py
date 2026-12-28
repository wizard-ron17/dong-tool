"""RB rushing yards: his share of the carries among the backs available tonight, the run defense this season, his last
game's snaps and his yards a carry this season (12/28).

On ordinary main lines the shipped projection scored .726 against the close's .678 (779 lines, 2026 weeks 2-16; a coin
.693), and where the two disagreed the books' number was right. The books lean on what this adds. All of it is known
before the game:
  q    log(share + .05), share = his decayed carries / the room's. Decay: half-life 3 games, halved per season change,
       halved per 4 team games missed. The room = backs on the active roster and not ruled out.
  def  log(rushing yards a game the opponent has allowed this season, shrunk 4 games to last season / the league, over 115)
       (the old "defense is a null" used a two-season average, which hides it)
  snap log((last game's snap share + .1) / (last three's + .1))
  ypc  log(yards a carry this season, each run capped at -3..12, 80 carries of 3.7, over 3.7)
new = exp(a + b.x) with log(shipped) as one of x; the board ships sqrt(shipped x new). Averaging beat either alone:
2024 and 2025 (the real build replayed, research/room_replay.mjs) and 2026 against results and the close.

    python3 research/rush_room.py [--export]     inputs in .cache/rush_room (nflverse files, room_replay.mjs csvs)
"""
import os, sys, glob, json, subprocess, warnings; warnings.filterwarnings('ignore')
import numpy as np, pandas as pd
H = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, H); C = f'{H}/.cache/rush_room'
import yards as Y, backfield as B
from role_adjust import adjust
lg = np.log; HL, OFF, STALE, K0, CAR0 = 3, .5, 4, .7, 2.0
FS = ['lmu', 'q', 'def', 'snap', 'ypc']

def frames():
    cols = ['game_id', 'season', 'week', 'posteam', 'defteam', 'rush_attempt', 'rusher_player_id', 'rushing_yards']
    P = pd.concat([pd.read_parquet(f, columns=cols) for f in sorted(glob.glob(f'{H}/.cache/nfl/pbp_20*.parquet')) + [f'{C}/play_by_play_2026.parquet']], ignore_index=True)
    r = P[P.posteam.notna() & (P.rush_attempt == 1) & P.rusher_player_id.notna()]
    r = r.assign(cy=r.rushing_yards.clip(-3, 12)); g = r.groupby(['game_id', 'rusher_player_id'], as_index=False).agg(car=('rush_attempt', 'sum'), rush=('rushing_yards', 'sum'), cy=('cy', 'sum')).rename(columns={'rusher_player_id': 'pid'})
    base = f'{C}/base.parquet'
    if not os.path.exists(base):                       # the shipped projection rebuilt for 2018-2022 (no replay that far back)
        d = Y.load_pbp(port=True); sk, _ = Y.skill_frame(d); a = adjust(sk); a['s'] = np.sqrt(a.x)
        for c in ('snap_l3', 'share_l3', 'car_l3', 'ryds_l3', 'rush_l3', 'rr_l3'): a[c] *= a.s
        t = B.base(sk, a, 'rush', .2).merge(B.room(sk), on=['game_id', 'pid'], how='left'); t['mu'] *= np.exp(.43 * t.up.fillna(0))
        t[['game_id', 'season', 'week', 'pid', 'mu', 'y']].to_parquet(base); sk[['game_id', 'season', 'week', 'pid', 'position', 'team', 'snap_pct']].to_parquet(f'{C}/snaps.parquet')
    s = pd.read_parquet(f'{C}/snaps.parquet'); ro = pd.read_parquet(f'{C}/roster_weekly_2026.parquet')
    pos = ro.drop_duplicates('gsis_id', keep='last').set_index('gsis_id').position; pf = ro.dropna(subset=['pfr_id']).drop_duplicates('pfr_id', keep='last').set_index('pfr_id').gsis_id
    n = pd.read_parquet(f'{C}/snap_counts_2026.parquet'); n['pid'] = n.pfr_player_id.map(pf); n = n[n.pid.notna() & (n.offense_snaps > 0)].rename(columns={'offense_pct': 'snap_pct'}); n['position'] = n.pid.map(pos)
    sk = pd.concat([s, n[s.columns]], ignore_index=True); sk = sk[sk.position.isin(['RB', 'FB'])].merge(g, on=['game_id', 'pid'], how='left').fillna({'car': 0, 'rush': 0, 'cy': 0})
    de = r.groupby(['season', 'week', 'game_id', 'defteam'], as_index=False).rushing_yards.sum()
    rs = pd.concat([pd.read_parquet(f, columns=['season', 'week', 'team', 'position', 'status', 'gsis_id']) for f in glob.glob(f'{C}/roster_weekly_20*.parquet')])
    rs = rs[rs.position.isin(['RB', 'FB', 'HB']) & rs.gsis_id.notna() & (rs.status == 'ACT')]
    return sk.sort_values(['pid', 'season', 'week']).reset_index(drop=True), de, rs

def features(sk, de, rs):
    fx = {'OAK': 'LV', 'SD': 'LAC', 'STL': 'LA', 'LAR': 'LA'}; sk['t'] = sk.team.replace(fx); rs['t'] = rs.team.replace(fx)
    log_ = {p: h[['season', 'week', 'car', 'snap_pct', 'cy']].to_numpy(float) for p, h in sk.groupby('pid')}
    tw = {k: sorted(v) for k, v in sk.groupby(['t', 'season']).week.unique().to_dict().items()}
    def carries(p, s, w):                               # decayed carries a game going into (s, w), stale-adjusted
        l = log_.get(p); l = l[(l[:, 0] >= s - 1) & ((l[:, 0] < s) | ((l[:, 0] == s) & (l[:, 1] < w)))] if l is not None else ()
        if not len(l): return .6
        n = np.arange(len(l))[::-1]; d = .5 ** (n / HL) * OFF ** (s - l[:, 0]); return (l[:, 2] @ d + K0 * CAR0) / (d.sum() + K0), l[-1]
    out = {}
    for (s, w, t), h in rs.groupby(['season', 'week', 't']):
        wk = tw.get((t, s), [])
        if w not in wk: continue
        v = {}
        for p in h.gsis_id.unique():
            c = carries(p, s, w)
            if isinstance(c, tuple):
                c, last = c; miss = sum(1 for x in wk if x < w and (last[0] < s or x > last[1])); c = c * .5 ** (miss / STALE) + .3
            v[p] = c
        T = sum(v.values()); out.update({(s, w, p): lg(c / T + .05) for p, c in v.items()})
    sk['q'] = [out.get(k, np.nan) for k in zip(sk.season, sk.week, sk.pid)]
    G = sk.groupby('pid').snap_pct; l1, l3 = G.shift(1), G.transform(lambda x: x.shift(1).rolling(3, min_periods=1).mean()); sk['snap'] = lg((l1 + .1) / (l3 + .1))
    S = sk.groupby(['pid', 'season']); sk['ypc'] = lg((S.cy.cumsum() - sk.cy + 80 * 3.7) / (S.car.cumsum() - sk.car + 80) / 3.7)
    de = de.sort_values(['defteam', 'season', 'week']); D = de.groupby(['defteam', 'season']); n = D.cumcount(); sm = D.rushing_yards.cumsum() - de.rushing_yards
    ls = de.groupby(['defteam', 'season']).rushing_yards.mean(); prev = np.array([ls.get((t, s - 1), 115.) for t, s in zip(de.defteam, de.season)])
    de['def'] = lg((sm + 4 * (.5 * prev + 57.5)) / (n + 4) / 115)
    gm = sk[['game_id', 'team']].drop_duplicates().merge(de[['game_id', 'defteam', 'def']], on='game_id'); gm = gm[gm.defteam != gm.team]
    return sk.merge(gm[['game_id', 'team', 'def']], on=['game_id', 'team'], how='left')

def fit(a):
    mn, sd = a[FS].mean(), a[FS].std() + 1e-9; w = Y.irls(np.column_stack([np.ones(len(a)), (a[FS] - mn) / sd]), a.y.clip(lower=0).to_numpy() / 10)
    b = w[1:] / sd.to_numpy(); a0 = w[0] - b @ mn.to_numpy() + lg(10); m = np.exp(a0 + a[FS].to_numpy() @ b)
    return a0 + lg(a.mu.sum() / m.sum()), b             # the overall level stays the shipped model's

if __name__ == '__main__':
    X = features(*frames()); b0 = pd.read_parquet(f'{C}/base.parquet')
    R = pd.concat([pd.read_csv(f) for f in glob.glob(f'{C}/replay_20*.csv')]); R = R[R.board == 'rush'].drop_duplicates(['season', 'week', 'pid'])
    t = pd.concat([b0[b0.season < 2023][['season', 'week', 'pid', 'mu']], R[['season', 'week', 'pid', 'mu']]]).merge(X, on=['season', 'week', 'pid']); t['y'] = t.rush; t['lmu'] = lg(t.mu); t = t.dropna(subset=['q', 'def']).fillna({'snap': 0})
    print(len(t), t.season.value_counts().sort_index().to_dict())
    js = "import fs from 'node:fs';import {pOver} from '" + H + "/../scripts/yards.js';console.log(JSON.stringify(JSON.parse(fs.readFileSync(0)).map(([l,m])=>pOver('rush',l,m))))"
    pov = lambda l, m: np.clip(json.loads(subprocess.run(['node', '--input-type=module', '-e', js], input=json.dumps(np.column_stack([l, m]).tolist()), capture_output=True, text=True).stdout), .02, .98)
    for s in (2023, 2024, 2025):
        a0, b = fit(t[t.season < s]); e = t[t.season == s]; m = np.sqrt(e.mu * np.exp(a0 + e[FS].to_numpy() @ b)); L = np.floor(.87 * np.sqrt(e.mu * m)) + .5; o = (e.y > L) * 1.
        ll = lambda p: -(o * lg(p) + (1 - o) * lg(1 - p)); d = ll(pov(L, m)) - ll(pov(L, e.mu)); k = e.mu >= 30
        print(f'{s} n {len(e)} log loss {d.mean():+.4f} (t {d.mean()/d.std()*len(d)**.5:+.1f}), 30+ yds {d[k].mean():+.4f} (t {d[k].mean()/d[k].std()*k.sum()**.5:+.1f}); b {np.round(b, 3)}')
    a0, b = fit(t[t.season < 2026]); P = {'a': round(float(a0), 5), 'b': dict(zip(FS, [round(float(x), 5) for x in b])), 'half_life': HL, 'off': OFF, 'stale': STALE, 'k': K0, 'car0': CAR0}; print(P)
    X[X.season == 2026][['season', 'week', 'pid', 'q', 'def', 'snap', 'ypc']].to_csv(f'{C}/features_2026.csv', index=False)
    if '--export' in sys.argv:
        f = f'{H}/depth_model.json'; M = json.load(open(f)); M['rush_room'] = {**P, 'note': "RB rushing (scripts/rush-room.js): new = exp(a + b.x) on log(projection), his share of tonight's backs' carries, the run defense this season, last game's snaps and yards a carry this season; the board shows sqrt(projection x new). Fitted 2018-2025, research/rush_room.py. 12/28."}
        json.dump(M, open(f, 'w'), indent=1); print('exported')
