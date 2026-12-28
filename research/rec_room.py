"""Receptions and receiving yards: his share of the targets among the receivers, tight ends and backs available tonight,
his last game's snaps, how much his team throws this season, and his own yards a target and catch rate this season (12/28).
The rushing step's twin (rush_room.py); same decay, same average with the shipped projection.
  q    log(share + .02), share = his decayed targets / the room's (half-life 3 games, halved per season change and per 4
       team games missed); the room = active roster, not ruled out
  snap log((last game's snap share + .1) / (last three's + .1))
  tv   log(team targets a game this season, 4 games of the league average, over it)
  ypt  log(yards a target this season, 25 targets of 7.6, over 7.6);  cr  the same for catch rate, .68
Fitted only on the real build replayed over 2023-2025 (room_replay.mjs), judged on later seasons and 2026's closing lines.
    python3 research/rec_room.py [--export]     inputs in .cache/rush_room
"""
import os, sys, glob, json, subprocess, warnings; warnings.filterwarnings('ignore')
import numpy as np, pandas as pd
H = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, H); C = f'{H}/.cache/rush_room'
import yards as Y
lg = np.log; FS = ['lmu', 'q', 'snap', 'tv', 'ypt', 'cr']; P0 = dict(half_life=3, off=.5, stale=4, k=.7, tgt0=1.5, ypt0=7.6, cr0=.68)
FX = {'LAR': 'LA', 'OAK': 'LV'}

def frames():
    cols = ['game_id', 'season', 'week', 'posteam', 'pass_attempt', 'receiver_player_id', 'receiving_yards', 'complete_pass']
    P = pd.concat([pd.read_parquet(f, columns=cols) for f in [f'{H}/.cache/nfl/pbp_{y}.parquet' for y in range(2021, 2026)] + [f'{C}/play_by_play_2026.parquet']], ignore_index=True)
    t = P[P.posteam.notna() & (P.pass_attempt == 1) & P.receiver_player_id.notna()].assign(ry=lambda d: d.receiving_yards.fillna(0))
    g = t.groupby(['game_id', 'receiver_player_id'], as_index=False).agg(tgt=('pass_attempt', 'sum'), rec=('complete_pass', 'sum'), yds=('ry', 'sum')).rename(columns={'receiver_player_id': 'pid'})
    ro = pd.concat([pd.read_parquet(f'{C}/roster_weekly_{y}.parquet') for y in range(2021, 2027)]); pf = ro.dropna(subset=['pfr_id']).drop_duplicates('pfr_id', keep='last').set_index('pfr_id').gsis_id; pos = ro.drop_duplicates('gsis_id', keep='last').set_index('gsis_id').position
    s = pd.concat([pd.read_parquet(f'{C}/snap_counts_{y}.parquet') for y in range(2021, 2027)]); s['pid'] = s.pfr_player_id.map(pf); s = s[s.pid.notna() & (s.offense_snaps > 0)]
    s = s[s.pid.map(pos).isin(['WR', 'TE', 'RB', 'FB', 'HB'])].drop_duplicates(['game_id', 'pid'])
    k = s[['game_id', 'season', 'week', 'pid', 'team', 'offense_pct']].rename(columns={'offense_pct': 'snap'}).merge(g, on=['game_id', 'pid'], how='left').fillna({'tgt': 0, 'rec': 0, 'yds': 0}); k['team'] = k.team.replace(FX)
    tt = t.groupby(['season', 'week', 'posteam'], as_index=False).pass_attempt.sum().rename(columns={'posteam': 'team', 'pass_attempt': 'tt'}); tt['team'] = tt.team.replace(FX)
    rs = ro[(ro.status == 'ACT') & ro.position.isin(['WR', 'TE', 'RB', 'FB', 'HB']) & ro.gsis_id.notna()][['season', 'week', 'team', 'gsis_id']]; rs['team'] = rs.team.replace(FX)
    return k.sort_values(['pid', 'season', 'week']).reset_index(drop=True), tt, rs

def features(k, tt, rs):
    L = {p: h[['season', 'week', 'tgt', 'snap', 'rec', 'yds']].to_numpy(float) for p, h in k.groupby('pid')}; tm = {x: h[['week', 'tt']].to_numpy(float) for x, h in tt.groupby(['team', 'season'])}
    room = {x: h.gsis_id.unique() for x, h in rs.groupby(['season', 'week', 'team'])}; mt = float(tt[tt.season < 2026].tt.mean()); p = P0; out = []
    def before(pid, s, w):
        l = L.get(pid)
        return l[(l[:, 0] >= s - 1) & ((l[:, 0] < s) | ((l[:, 0] == s) & (l[:, 1] < w)))] if l is not None else np.zeros((0, 6))
    for (s, w, t), h in k[k.season >= 2023].groupby(['season', 'week', 'team']):
        if (s, w, t) not in room: continue
        wk = tm.get((t, s), np.zeros((0, 2))); wk = wk[wk[:, 0] < w]; v = {}
        for x in room[(s, w, t)]:
            l = before(x, s, w)
            if not len(l): v[x] = .5; continue
            d = .5 ** (np.arange(len(l))[::-1] / p['half_life']) * p['off'] ** (s - l[:, 0]); a = l[-1]; miss = sum(1 for z in wk[:, 0] if a[0] < s or z > a[1])
            v[x] = (l[:, 2] @ d + p['k'] * p['tgt0']) / (d.sum() + p['k']) * .5 ** (miss / p['stale']) + .2
        T = sum(v.values())
        for x in h.pid:
            l = before(x, s, w)
            if len(l) < 3 or x not in v: continue
            c = l[l[:, 0] == s]; l3 = l[-3:]
            out.append((s, w, x, len(l), (l[:, 2].sum() + 9) / (len(l) + 3), lg(v[x] / T + .02), lg((l[-1, 3] + .1) / (l3[:, 3].mean() + .1)), lg((wk[:, 1].sum() + 4 * mt) / (len(wk) + 4) / mt),
                        lg((c[:, 5].sum() + 25 * p['ypt0']) / (c[:, 2].sum() + 25) / p['ypt0']), lg((c[:, 4].sum() + 25 * p['cr0']) / (c[:, 2].sum() + 25) / p['cr0'])))
    return pd.DataFrame(out, columns=['season', 'week', 'pid', 'n', 'tp', 'q', 'snap', 'tv', 'ypt', 'cr']), mt

def fit(a, sc):
    mn, sd = a[FS].mean(), a[FS].std() + 1e-9; w = Y.irls(np.column_stack([np.ones(len(a)), (a[FS] - mn) / sd]), a.y.clip(lower=0).to_numpy(float) / sc); b = w[1:] / sd.to_numpy(); a0 = w[0] - b @ mn.to_numpy() + lg(sc)
    h = np.sqrt(a.mu * np.exp(a0 + a[FS].to_numpy() @ b)); return a0 + 2 * lg(a.mu.sum() / h.sum()), b      # the averaged projection keeps the shipped level

if __name__ == '__main__':
    k, tt, rs = frames(); F, mt = features(k, tt, rs); R = pd.concat([pd.read_csv(f) for f in glob.glob(f'{C}/replay_20*.csv')]).drop_duplicates(['season', 'week', 'board', 'pid']); out = {**P0, 'team0': round(mt, 3), 'boards': {}}
    js = "import fs from 'node:fs';import {pOver as y} from '" + H + "/../scripts/yards.js';import {pOver as r} from '" + H + "/../scripts/receptions.js';const o=JSON.parse(fs.readFileSync(0));console.log(JSON.stringify(o.r.map(([l,m])=>o.b==='rec'?y('rec',l,m):r(l,m))))"
    pov = lambda b, l, m: np.clip(json.loads(subprocess.run(['node', '--input-type=module', '-e', js], input=json.dumps({'b': b, 'r': np.column_stack([l, m]).tolist()}), capture_output=True, text=True).stdout), .02, .98)
    for b, sc, lo in (('rec', 10, 20), ('recn', 1, 2)):
        t = R[R.board == b].merge(F, on=['season', 'week', 'pid']).merge(k[['season', 'week', 'pid', 'rec', 'yds']], on=['season', 'week', 'pid']); t['y'] = t.yds if b == 'rec' else t.rec; t['lmu'] = lg(t.mu)
        if b == 'rec': t = t[t.tp >= 2]
        for s in (2024, 2025):
            a0, c = fit(t[t.season < s], sc); e = t[(t.season == s) & (t.mu >= lo)]; m = np.sqrt(e.mu * np.exp(a0 + e[FS].to_numpy() @ c)); g = np.sqrt(m * e.mu); L = np.floor(.85 * g) + .5 if b == 'rec' else np.maximum(np.round(g - .65) + .5, .5); o = (e.y > L) * 1.
            ll = lambda p: -(o * lg(p) + (1 - o) * lg(1 - p)); d = ll(pov(b, L, m)) - ll(pov(b, L, e.mu)); print(f'{b} {s} n {len(e)} log loss {d.mean():+.4f} (t {d.mean()/d.std()*len(d)**.5:+.1f})  b {np.round(c, 2)}')
        if b == 'rec' and '--export' in sys.argv:    # the spread of outcomes around the sharper projection: each season projected from the other two
            u = t[t.season < 2026]; x = pd.concat([u[u.season == s].assign(m=lambda e: np.sqrt(e.mu * np.exp(z[0] + e[FS].to_numpy() @ z[1]))) for s in (2023, 2024, 2025) for z in [fit(u[u.season != s], sc)]])
            f = f'{H}/yards_model.json'; Q = json.load(open(f)); R_ = Q['markets']['rec']; n = len(R_['ratio_q'][0]); ed = np.quantile(x.m, [.2, .4, .6, .8]); i5 = np.searchsorted(ed, x.m)
            R_['ratio_edges'] = [round(float(v), 2) for v in ed]; R_['ratio_q'] = [[round(float(v), 4) for v in np.quantile((x.y / x.m)[i5 == i], np.linspace(0, 1, n))] for i in range(5)]
            R_['ratio_note'] = 'research/rec_room.py --export, after yards.py export'; json.dump(Q, open(f, 'w'), indent=1); print('receiving spread refit on', len(x))
        a0, c = fit(t[t.season < 2026], sc); out['boards'][b] = {'a': round(float(a0), 5), 'b': dict(zip(FS, [round(float(x), 5) for x in c]))}
    print(json.dumps(out)); F[F.season == 2026].to_csv(f'{C}/rec_features_2026.csv', index=False)
    if '--export' in sys.argv:
        f = f'{H}/depth_model.json'; M = json.load(open(f)); M['rec_room'] = {**out, 'note': "Receptions and receiving yards (scripts/rec-room.js): new = exp(a + b.x) on log(projection), his share of tonight's room's targets, last game's snaps, team targets, yards a target and catch rate this season; the board shows sqrt(projection x new). Fitted on the build replayed 2023-2025, research/rec_room.py. 12/28."}
        json.dump(M, open(f, 'w'), indent=1); print('exported')
