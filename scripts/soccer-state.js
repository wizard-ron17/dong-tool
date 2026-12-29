// Ron's Goal Tool: one final's ESPN summary, reduced to what the app keeps:
// each player who got on the pitch (minutes, goals, assists, shots, shots on
// target, cards), every goal in order, and the two teams' box. The player
// state (soccer/players.json) is the season's running totals, rolled forward
// from these reductions only, never re-fetched.

export const STATE_VERSION = 1;
const num = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };

/** "45'+2'" -> { base: 45, add: 2 }: the stoppage minute stays attached to its half. */
export function clockMin(display, seconds) {
  const m = String(display || '').match(/(\d+)'?(?:\s*\+\s*(\d+))?/);
  if (m) return { base: +m[1], add: +(m[2] || 0) };
  const s = Math.round((seconds || 0) / 60);
  return { base: s, add: 0 };
}

// ESPN's game positions (CD-L, CM-R, AM, CF-L, LWB…) and roster positions (G/D/M/F) -> four families.
// Families are categories, not ratings: the page gives each its own hue, none from the good/bad ramp.
export function posFam(p) {
  const x = String(p || '').toUpperCase().replace(/-[LR]$/, '');
  if (!x || x === 'SUB') return null;
  if (x === 'G' || x === 'GK') return 'GK';
  if (x === 'D' || /^(CD|CB|LB|RB|LWB|RWB|SW|DEF)$/.test(x)) return 'DEF';
  if (x === 'F' || /^(CF|ST|LW|RW|LF|RF|FW)$/.test(x)) return 'FWD';
  return 'MID';                                  // M, CM, DM, AM, LM, RM
}

// ESPN gives Monaco and Montpellier both "MON": two clubs under one key would share a history, so Montpellier gets its own.
const AB_FIX = { 274: 'MTP', 256: 'CLT' };           // and Celtic beside Celta Vigo (both CEL, in one Europa League)
export const abOf = (t) => AB_FIX[t?.id] || t?.abbreviation;

// Where a shot was taken from, off the play-by-play's words: [code, pattern]. The order matters ("the right side of the six yard box").
const SPOT = [['six', /six yard box/], ['mid', /centre of the box/], ['side', /side of the box|difficult angle/], ['out', /outside the box|long range|yards/]];
/**
 * The chances each player made (12/29): every shot in the play-by-play that names who set it up, scored or not, counted by where
 * the shot came from. { pid: { six, mid, side, out, dead } }; dead = how many came from a corner or a set piece (measured: worth
 * no more or less than the rest). null when the game has no play-by-play (a gap, never a zero). The feed names men without ids, so a name is read against his own side's sheet.
 */
export function chancesOf(s) {
  const C = (s.commentary || []).filter(x => /^(goal|shot-|penalty)|attempt|woodwork/.test(x.play?.type?.type || '') && !/own-goal/.test(x.play.type.type) && /^(Goal!|Attempt |.* hits the )/.test(x.text || ''));
  if (!C.length) return null;
  const who = {}; for (const r of s.rosters || []) for (const x of r.roster || []) ((who[r.team?.displayName] ||= {})[x.athlete?.displayName] = x.athlete?.id);
  const all = Object.assign({}, ...Object.values(who)), out = {};
  for (const x of C) {
    if (!/Assisted by /.test(x.text)) continue;
    const nm = x.play.participants?.[1]?.athlete?.displayName, pid = who[x.play.team?.displayName]?.[nm] || all[nm]; if (!pid) continue;
    const shot = x.text.split('Assisted by')[0], o = (out[pid] ||= { six: 0, mid: 0, side: 0, out: 0, dead: 0 });
    o[SPOT.find(([, re]) => re.test(shot))?.[0] || 'out']++;
    if (/corner|set piece/.test(x.text.split('Assisted by')[1])) o.dead++;
  }
  Object.defineProperty(out, 'shots', { value: C.length });      // the shots it read, to hold against the box score
  return out;
}

// Expected assists: what a chance from each spot turned into, every league's finals since 2021 (338,001 player-games, 59,751 assists).
export const XA = { six: 0.147, mid: 0.138, side: 0.074, out: 0.082 };
export const xaOf = (o) => o ? +Object.entries(XA).reduce((a, [k, w]) => a + w * (o[k] || 0), 0).toFixed(3) : 0;

/** The fouls each man gave away and won, and whether he was carded (yellow or red),
 *  off a summary's box score: { player: [committed, won, card] }; null when ESPN has no fouls for the game (then no cards means nothing). */
export function foulsOf(s) {
  const out = {}; let n = 0;
  for (const r of s.rosters || []) for (const x of r.roster || []) {
    if (!x.athlete?.id || !(x.starter || x.subbedIn)) continue;
    const v = Object.fromEntries((x.stats || []).map(q => [q.name, q.value])), c = num(v.foulsCommitted) || 0, w = num(v.foulsSuffered) || 0;
    out[x.athlete.id] = [c, w, num(v.yellowCards) + num(v.redCards) > 0 ? 1 : 0]; n += c;
  }
  return n ? out : null;
}

/** One final's summary -> { id, date, slug, len, home, away, players[], goals[], box{} }. key: what a club is filed under
 *  (its abbreviation; the Champions League's history spans leagues that share abbreviations, so it files by ESPN's club id). */
export function reduceSummary(s, f, key = abOf) {
  const comp = s.header?.competitions?.[0] || {};
  const side = Object.fromEntries((comp.competitors || []).map(c => [c.homeAway, c]));
  const abById = Object.fromEntries((comp.competitors || []).map(c => [c.team?.id, key(c.team)]));
  const period = comp.status?.period || 2;
  const len = period > 2 ? 120 : 90;              // extra time in the playoffs
  const KE = s.keyEvents || [];
  const isShootout = (k) => k.shootout || (k.period?.number ?? 0) >= 5;

  // substitutions [in, out] and red cards set each player's time on the pitch
  const subIn = {}, subOut = {}, sentOff = {};
  for (const k of KE) {
    const t = String(k.type?.type || k.type?.text || '').toLowerCase();
    const { base } = clockMin(k.clock?.displayValue, k.clock?.value);
    const ids = (k.participants || []).map(p => p.athlete?.id).filter(Boolean);
    if (t.startsWith('substitution') && ids.length >= 2) { subIn[ids[0]] = Math.min(base, len); subOut[ids[1]] = Math.min(base, len); }
    else if (/red-card|red card/.test(t) && ids[0] && !isShootout(k)) sentOff[ids[0]] = Math.min(base, len);
  }

  // goals in order: the benefiting team (an own goal is credited to the other side), scorer, the assist
  const goals = []; let h = 0, a = 0;
  const pens = {}, pka = {};
  // every penalty taken in play (scored, saved, missed): who takes them is the penalty term's input
  for (const k of KE) {
    if (isShootout(k) || !/penalty/i.test(String(k.type?.text || '')) || /awarded|conceded|won/i.test(String(k.type?.text || ''))) continue;
    const pid = k.participants?.[0]?.athlete?.id; if (pid) pka[pid] = (pka[pid] || 0) + 1;
  }
  for (const k of KE) {
    if (!k.scoringPlay || isShootout(k)) continue;
    const team = abById[k.team?.id]; if (!team) continue;
    const txt = String(k.type?.text || 'Goal');
    const og = /own goal/i.test(txt), pen = /penalty/i.test(txt);
    const P = (k.participants || []).map(p => ({ pid: p.athlete?.id || null, name: p.athlete?.displayName || '' }));
    if (team === key(side.home?.team)) h++; else a++;
    const { base, add } = clockMin(k.clock?.displayValue, k.clock?.value);
    if (pen && P[0]?.pid) pens[P[0].pid] = (pens[P[0].pid] || 0) + 1;
    goals.push({ m: base, add, team, pid: P[0]?.pid || null, name: P[0]?.name || '',
      ast: !og && !pen && P[1]?.pid ? { pid: P[1].pid, name: P[1].name } : null,
      kind: og ? 'Own goal' : pen ? 'Penalty' : txt.replace(/^Goal\s*-?\s*/i, '').trim(), h, a });
  }

  const players = [], bench = {}, CH = chancesOf(s), FO = foulsOf(s);
  for (const r of s.rosters || []) {
    const ab = key(r.team);
    for (const x of r.roster || []) {
      const pid = x.athlete?.id; if (!pid) continue;
      if (!x.starter && !x.subbedIn) { (bench[ab] ||= []).push(pid); continue; }   // an unused sub: in the squad, didn't play
      const st = Object.fromEntries((x.stats || []).map(v => [v.name, v.value]));
      const on = x.starter ? 0 : (subIn[pid] ?? len);
      const off = Math.min(subOut[pid] ?? len, sentOff[pid] ?? len);
      players.push({ pid, name: x.athlete.displayName, hs: x.athlete.headshot ? 1 : 0, team: ab, gpos: x.position?.abbreviation || '', starter: !!x.starter,
        min: Math.max(1, off - on), g: num(st.totalGoals), a: num(st.goalAssists), sh: num(st.totalShots), sot: num(st.shotsOnTarget),
        yc: num(st.yellowCards), rc: num(st.redCards), og: num(st.ownGoals), pk: pens[pid] || 0, pka: pka[pid] || 0, xa: CH ? xaOf(CH[pid]) : null, fo: FO ? FO[pid] || [0, 0, 0] : null });
    }
  }

  const box = {};
  for (const t of s.boxscore?.teams || []) {
    const v = Object.fromEntries((t.statistics || []).map(x => [x.name, x.displayValue]));
    box[key(t.team)] = { sh: num(v.totalShots), sot: num(v.shotsOnTarget), poss: num(v.possessionPct), cor: num(v.wonCorners),
      fouls: num(v.foulsCommitted), yc: num(v.yellowCards), rc: num(v.redCards), saves: num(v.saves) };
  }
  return { id: f.id, date: f.date, slug: f.slug, len,
    home: { ab: key(side.home?.team), score: num(side.home?.score) },
    away: { ab: key(side.away?.team), score: num(side.away?.score) },
    players, bench, goals, box };
}

export function freshState(season, prev) {
  return { version: STATE_VERSION, season, done: [], players: {},
    // last season's totals, kept for the Stats page until this season has its own
    prev: prev && prev.season !== season && Object.keys(prev.players || {}).length ? { season: prev.season, players: prev.players } : (prev?.prev || null) };
}

/** Roll one reduced final into the season totals. */
export function applyGame(state, r) {
  if (state.done.includes(r.id)) return;
  state.done.push(r.id);
  for (const x of r.players) {
    const p = (state.players[x.pid] ||= { name: x.name, team: x.team, gp: 0, gs: 0, min: 0, g: 0, a: 0, sh: 0, sot: 0, pk: 0, yc: 0, rc: 0, fam: {} });
    p.name = x.name; p.team = x.team; p.last = r.date; if (x.hs) p.hs = 1;
    p.gp++; if (x.starter) p.gs++;
    for (const k of ['min', 'g', 'a', 'sh', 'sot', 'pk', 'yc', 'rc']) p[k] += x[k] || 0;
    const f = posFam(x.gpos); if (f) p.fam[f] = (p.fam[f] || 0) + 1;
  }
}
