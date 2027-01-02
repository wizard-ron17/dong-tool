// One finished day of baseball, read from its public sources and boiled down to what the MLB models learn from: every trip to the plate and pitch
// (Baseball Savant), every batter's and pitcher's line (the league's box scores), the weather at first pitch, and the minor leagues' lines.
// scripts/mlb-live.js adds a day to the models' memory; research/mlb_live_check.mjs holds this reader to the research tables.
const API = 'https://statsapi.mlb.com/api/v1', wait = (ms) => new Promise((r) => setTimeout(r, ms)), FIX = (t) => t === 'OAK' ? 'ATH' : t;
async function get(u, as = 'json', tries = 4) { for (let i = 0; ; i++) { try { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(150000) }); if (!r.ok) throw new Error(r.status); return await r[as](); } catch (e) { if (i >= tries - 1) throw new Error(`${u.slice(0, 90)}: ${e.message}`); await wait(3000 * (i + 1)); } } }
export async function pool(list, n, f) { const out = new Array(list.length); let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; out[k] = await f(list[k], k); } })); return out; }

// What a trip became. Anything unlisted stops the day: a new word must be placed by hand, never guessed.
export const EV = { strikeout: 1, strikeout_double_play: 1, walk: 2, intent_walk: 2, hit_by_pitch: 3, catcher_interf: 3, home_run: 4, single: 5, double: 6, triple: 7 }; for (const e of ['field_out', 'force_out', 'grounded_into_double_play', 'sac_fly', 'field_error', 'sac_bunt', 'fielders_choice', 'double_play', 'fielders_choice_out', 'sac_fly_double_play', 'sac_bunt_double_play', 'triple_play']) EV[e] = 0;
const MISS = new Set(['swinging_strike', 'swinging_strike_blocked', 'foul_tip', 'missed_bunt']), SWING = new Set([...MISS, 'foul', 'hit_into_play', 'foul_bunt', 'bunt_foul_tip']), FB = new Set(['FF', 'SI', 'FT']), WD = { 'Out To CF': 1, 'Out To LF': 0.8, 'Out To RF': 0.8, 'In From CF': -1, 'In From LF': -0.8, 'In From RF': -0.8 };
const rint = (x) => { const r = Math.round(x); return Math.abs(x % 1) === 0.5 && r % 2 ? r - 1 : r; }, r3 = (x) => rint(x * 1000) / 1000, num = (s) => s === '' || s == null || s === 'null' ? null : +s;
/** A CSV with quoted fields -> rows holding only the columns asked for. */
function csv(text, want) {
  const rows = []; let f = [], a = 0, i = text.charCodeAt(0) === 0xFEFF ? 1 : 0, cols = null; a = i; const n = text.length, end = () => { if (cols) { if (f.length >= cols.length0) rows.push(cols.map((c) => f[c])); } else { const h = f; cols = want.map((w) => { const k = h.indexOf(w); if (k < 0) throw new Error('Savant has no column ' + w); return k; }); cols.length0 = h.length; } f = []; };
  while (i <= n) { const c = i < n ? text[i] : '\n'; if (c === '"' && i === a) { let j = i + 1, s = ''; for (;;) { const q = text.indexOf('"', j); if (q < 0) throw new Error('broken CSV'); s += text.slice(j, q); if (text[q + 1] === '"') { s += '"'; j = q + 2; } else { i = q + 1; break; } } f.push(s); if (text[i] === '\r') i++; if (i >= n || text[i] === '\n') end(); i++; a = i; continue; } if (c === ',' || c === '\n') { if (i > a || c === ',' || f.length) { f.push(text.slice(a, text[i - 1] === '\r' ? i - 1 : i)); if (c === '\n') end(); } i++; a = i; continue; } i++; }
  return rows;
}
const COL = ['game_pk', 'at_bat_number', 'pitch_number', 'game_type', 'batter', 'pitcher', 'stand', 'p_throws', 'events', 'type', 'description', 'zone', 'pitch_type', 'release_speed', 'inning_topbot', 'home_team', 'away_team', 'launch_speed', 'launch_angle', 'launch_speed_angle', 'estimated_ba_using_speedangle', 'estimated_slg_using_speedangle', 'hc_x', 'hc_y', 'bat_speed'];
/** Savant's pitches -> trips (the c list is mlb-engine.js's CH for a ball in play) and a day's pitches by batter and arm. */
export function readPitches(text) {
  const R = csv(text, COL).map((r) => ({ g: +r[0], ab: +r[1], n: +r[2], gt: r[3], b: +r[4], p: +r[5], s: r[6] === 'L' ? 1 : 0, t: r[7] === 'L' ? 1 : 0, ev: r[8], type: r[9], desc: r[10], zone: num(r[11]), pt: r[12], v: num(r[13]), top: r[14] === 'Top', ht: FIX(r[15]), at: FIX(r[16]), ls: num(r[17]), la: num(r[18]), lsa: num(r[19]), xba: num(r[20]), xs: num(r[21]), hx: num(r[22]), hy: num(r[23]), bs: num(r[24]) })).filter((r) => r.gt === 'R').sort((a, b) => a.g - b.g || a.ab - b.ab || a.n - b.n);
  const first = new Map(); for (const r of R) { const k = r.g + '|' + r.top; if (!first.has(k)) first.set(k, r.p); }
  const pa = [], side = new Map(), px = new Map();
  for (const r of R) {
    if (!r.ev || r.ev === 'null' || r.ev === 'truncated_pa') continue; if (EV[r.ev] === undefined) throw new Error('unknown outcome: ' + r.ev); const e = EV[r.ev], con = (e === 0 || e > 3) && r.xba != null, bs = con && r.bs != null, pt = r.top ? r.ht : r.at, inPlay = r.type === 'X'; side.set(r.g + '|' + r.p, side.get(r.g + '|' + r.p) ?? pt);
    const ang = Math.atan2(r.hx - 125.42, 198.27 - r.hy) * 180 / Math.PI * (r.s ? 1 : -1), sq = r.ls != null && bs && r.v != null ? Math.min(1, r.ls / (1.23 * r.bs + 0.23 * r.v)) * 100 + r.bs >= 164 : false;
    pa.push({ g: r.g, b: r.b, p: r.p, pt, sp: first.get(r.g + '|' + r.top) === r.p ? 1 : 0, s: r.s, t: r.t, e, h: r.top ? 0 : 1, c: [inPlay && r.lsa === 6 ? 1 : 0, con ? r3(r.xba) : null, con && r.xs != null ? r3(r.xs / 4) : null, con && r.hx != null ? +(r.hy != null && ang > 15 && r.la != null && r.la >= 15 && r.la <= 45) : null, con ? +(r.ls != null && r.ls >= 95) : null, bs ? +(inPlay && sq) : null, bs ? +(r.bs >= 75) : null] });
  }
  for (const r of R) {
    const pt = side.get(r.g + '|' + r.p); if (!pt) continue; const k = r.g + '|' + r.p + '|' + r.b, x = px.get(k) ?? { g: r.g, b: r.b, p: r.p, pt, sp: first.get(r.g + '|' + r.top) === r.p ? 1 : 0, n: 0, sw: 0, m: 0, c: 0, z: 0, o: 0, ch: 0, fn: 0, fs: 0 }; px.set(k, x); const sw = SWING.has(r.desc), z = r.zone != null && r.zone >= 1 && r.zone <= 9, o = r.zone != null && !z;
    x.n++; if (sw) x.sw++; if (MISS.has(r.desc)) x.m++; if (r.desc === 'called_strike') x.c++; if (z) x.z++; if (o) { x.o++; if (sw) x.ch++; } if (FB.has(r.pt) && r.v != null) { x.fn++; x.fs += r.v; }
  }
  for (const x of px.values()) x.fs = rint(x.fs * 10) / 10; return { pa, px: [...px.values()] };
}
/** One game's box score -> its batters and pitchers. */
export async function readBox(pk) {
  const T = (await get(`${API}/game/${pk}/boxscore`)).teams, bats = [], arms = [];
  for (const [me, op] of [['away', 'home'], ['home', 'away']]) {
    const sp = T[op].pitchers?.[0] ?? null, team = FIX(T[me].team.abbreviation), cat = Object.values(T[op].players).find((p) => p.battingOrder && +p.battingOrder % 100 === 0 && p.position?.abbreviation === 'C')?.person.id ?? null;
    for (const p of Object.values(T[me].players)) { const o = p.battingOrder, s = p.stats?.batting || {}; if (!o) continue; const v = (k) => s[k] || 0; bats.push({ g: pk, b: p.person.id, n: p.person.fullName, team, h: me === 'home' ? 1 : 0, slot: Math.floor(+o / 100), start: +o % 100 === 0 ? 1 : 0, pa: v('plateAppearances'), on: v('hits') - v('doubles') - v('triples') - v('homeRuns') + v('baseOnBalls') + v('hitByPitch'), att: v('stolenBases') + v('caughtStealing'), sb: v('stolenBases'), sp, cat, x: ['hits', 'doubles', 'triples', 'homeRuns', 'strikeOuts', 'baseOnBalls', 'runs', 'rbi'].map(v) }); }
    (T[me].pitchers || []).forEach((id) => { const p = T[me].players['ID' + id], s = p?.stats?.pitching; if (!s) return; const v = (k) => s[k] || 0; arms.push({ g: pk, p: id, n: p.person.fullName, team, gs: v('gamesStarted') > 0 ? 1 : 0, bf: v('battersFaced'), pit: v('numberOfPitches'), outs: v('outs'), k: v('strikeOuts'), bb: v('baseOnBalls'), x: [v('hits'), v('earnedRuns')] }); });
  } return { bats, arms };
}
/** Every minor league line of a day: one request a level. AAA hitters, and pitchers at four levels (rehab starts are pitched anywhere). */
export async function readMinors(d) {
  const S = async (g, l) => (await get(`${API}/stats?stats=byDateRange&gameType=R&playerPool=All&limit=5000&group=${g}&sportId=${l}&startDate=${d}&endDate=${d}`)).stats?.[0]?.splits || [], farmB = [], farmP = [];
  for (const s of await S('hitting', 11)) { const v = (k) => s.stat[k] || 0; if (v('plateAppearances')) farmB.push([s.player.id, v('plateAppearances'), v('strikeOuts'), v('baseOnBalls'), v('hitByPitch'), v('homeRuns'), v('hits'), v('doubles'), v('triples')]); }
  for (const l of [11, 12, 13, 14]) for (const s of await S('pitching', l)) { const v = (k) => s.stat[k] || 0; if (v('battersFaced') || v('numberOfPitches')) farmP.push([s.player.id, l, v('numberOfPitches'), v('gamesStarted') ? 1 : 0, v('battersFaced'), v('strikeOuts'), v('baseOnBalls')]); }
  return { farmB, farmP };
}
export function weatherOf(w) { const c = w?.condition || '', m = /^(\d+) mph,?\s*(.*)/.exec(w?.wind || ''); return /Roof Closed|Dome/.test(c) ? [72, 0] : [w?.temp ? +w.temp : 72, m ? +m[1] * (WD[m[2].trim()] ?? 0) : 0]; }
/** A whole day. extra = games from earlier days that were suspended and have now finished ([{ g, d }]). -> { d, games, pa, px, bats, arms, farmB, farmP, open (games not finished yet), off (games whose trips don't match their box score) } */
export async function readDay(d, { extra = [], minors = true } = {}) {
  const S = (await get(`${API}/schedule?sportId=1&date=${d}&gameType=R&hydrate=weather,venue`)).dates?.flatMap((x) => x.games) || [], dead = (g) => /postpon|cancel/i.test(g.status?.detailedState || ''), L = S.filter((g) => g.officialDate === d && !dead(g)), fin = L.filter((g) => g.status.abstractGameState === 'Final' && !/suspend/i.test(g.status.detailedState || ''));
  const day = { d, games: fin.map((g) => ({ g: g.gamePk, v: g.venue.name, w: weatherOf(g.weather) })), pa: [], px: [], bats: [], arms: [], farmB: [], farmP: [], open: L.filter((g) => !fin.includes(g)).map((g) => ({ g: g.gamePk, d, susp: /suspend/i.test(g.status.detailedState || '') })), off: [] };
  const back = []; for (const x of extra) { const g = (await get(`${API}/schedule?sportId=1&gamePk=${x.g}&hydrate=weather,venue`)).dates?.flatMap((q) => q.games).find((q) => q.status.abstractGameState === 'Final' && !/suspend/i.test(q.status.detailedState || '')); if (g) { back.push(x); day.games.push({ g: x.g, v: g.venue.name, w: weatherOf(g.weather) }); } }
  const ids = new Set(day.games.map((g) => g.g)), boxes = await pool([...ids], 4, readBox); for (const b of boxes) { day.bats.push(...b.bats); day.arms.push(...b.arms); }
  for (const q of ids.size ? [...new Set([...(fin.length ? [d] : []), ...back.map((x) => x.d)])] : []) { const t = await get(`https://baseballsavant.mlb.com/statcast_search/csv?all=true&type=details&game_date_gt=${q}&game_date_lt=${q}&hfGT=R%7C`, 'text'); if (!t.replace(/^\uFEFF/, '').startsWith('"pitch_type"')) { if (t.length < 200) continue; throw new Error('Savant sent something else for ' + q); } const r = readPitches(t); day.pa.push(...r.pa.filter((a) => ids.has(a.g))); day.px.push(...r.px.filter((a) => ids.has(a.g))); }
  for (const k of ['pa', 'px', 'bats', 'arms']) day[k].sort((a, b) => a.g - b.g); const n = new Map(), m = new Map(); for (const a of day.pa) n.set(a.g, (n.get(a.g) || 0) + 1); for (const b of day.bats) m.set(b.g, (m.get(b.g) || 0) + b.pa); for (const g of ids) if (n.get(g) !== m.get(g)) day.off.push([g, n.get(g) || 0, m.get(g) || 0]);
  if (minors) Object.assign(day, await readMinors(d)); return day;
}
