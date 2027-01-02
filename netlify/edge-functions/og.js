// Live share cards: /og/<sport>/<tool>.png — a 1200x630 snippet of the board
// as it stands, for link previews (embed.js points og:image / twitter:image
// here per route). The data is the same file the pages read (raw GitHub, so a
// data-only commit shows up without a deploy); the image is cached ~15 min at
// the CDN and embed.js tags each day's URL (?d=) so a crawler re-fetches daily.
// A tool without a ranked board gets its name and one line on the app's card.
// Anything that fails falls back to the app's static card — a preview never breaks.
import React from 'https://esm.sh/react@18.2.0';
import { ImageResponse } from 'https://deno.land/x/og_edge@0.0.6/mod.ts';

const SITE = 'https://dong-tool.netlify.app';
const DATA_RAW = 'https://raw.githubusercontent.com/wizard-ron17/dong-tool/main';
const APP = {
  mlb: { name: ['Ron\'s', 'Dong', 'Tool'], logo: '/icons/icon-512.png', card: '/icons/og-mlb.png' },
  nfl: { name: ['Ron\'s', 'Tud', 'Tool'], logo: '/icons/nfl-icon-512.png', card: '/icons/og-nfl.png' },
  nhl: { name: ['Ron\'s', 'Puck', 'Tool'], logo: '/icons/nhl-icon-512.png', card: '/icons/og-nhl.png', accent: '#3cc4f0' },
  nba: { name: ['Ron\'s', 'Hoop', 'Tool'], logo: '/icons/nba-icon-512.png', card: '/icons/og-nba.png', accent: '#ff6a1f' },
  soccer: { name: ['Ron\'s', 'Goal', 'Tool'], logo: '/icons/soccer-icon-512.png', card: '/icons/og-soccer.png', accent: '#ff4fa3' },
};
const GREEN = '#33d07c', BG = '#05080f', INK = '#e8edf5', MUTED = '#8a94a6';

// ── cached fetches (per edge instance) ───────────────────────────────────
const memo = new Map();
async function cached(key, ttl, fn) {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.v;
  const v = await fn(); memo.set(key, { at: Date.now(), v }); return v;
}
const fontUrl = (fam, w) => `https://cdn.jsdelivr.net/fontsource/fonts/${fam}@latest/latin-${w}-normal.ttf`;
const fonts = () => cached('fonts', 864e5, async () => {
  const want = [['Chakra', 'chakra-petch', 700], ['Jakarta', 'plus-jakarta-sans', 700], ['Jakarta', 'plus-jakarta-sans', 500], ['Jakarta', 'plus-jakarta-sans', 600], ['Mono', 'jetbrains-mono', 600]];
  return Promise.all(want.map(async ([name, fam, weight]) => ({ name, weight, style: 'normal', data: await (await fetch(fontUrl(fam, weight))).arrayBuffer() })));
});
const SOCCER = { epl: ['epl-data.json', 'Premier League'], ucl: ['ucl-data.json', 'Champions League'], uel: ['uel-data.json', 'Europa League'], laliga: ['laliga-data.json', 'La Liga'], seriea: ['seriea-data.json', 'Serie A'],
  bundesliga: ['bundesliga-data.json', 'Bundesliga'], ligue1: ['ligue1-data.json', 'Ligue 1'], mls: ['data.json', 'MLS'] };      // league -> its file, its name
/** UEFA's photo, then ESPN's, then the Premier League's, as the page does (soccer/index.html faceUrl). */
const soccerFace = (F, r) => { const [c, y, id] = (F?.u?.[r.pid] || '').split('/');
  return id ? `https://img.uefa.com/imgml/TP/players/${c}/${y}/324x324/${id}.jpg` : r.hs ? `https://a.espncdn.com/i/headshots/soccer/players/full/${r.pid}.png`
    : F?.p?.[r.pid] ? `https://resources.premierleague.com/premierleague25/photos/players/110x140/${F.p[r.pid]}.png` : null; };
/** Soccer: one league's board, or every league's side by side (a league that fails to load is left out). */
async function soccerData(lg) {
  const F = await fetch(`${DATA_RAW}/soccer/faces.json`).then(r => r.ok ? r.json() : null).catch(() => null);
  const ks = lg ? [lg] : Object.keys(SOCCER);
  const got = (await Promise.all(ks.map(async (k) => { try { const r = await fetch(`${DATA_RAW}/soccer/${SOCCER[k][0]}`); return r.ok ? [k, await r.json()] : null; } catch { return null; } }))).filter(Boolean);
  const live = got.filter(([, d]) => (d.goals?.rows || []).some(r => new Date(r.start) > new Date())), use = live.length ? live : got;
  const f = use.filter(([, d]) => d.fun), faced = (k) => f.flatMap(([, d]) => (k === 'due' ? d.fun.due?.g : d.fun[k]) || []).map(r => ({ ...r, face: soccerFace(F, r) }));
  return { today: use[0]?.[1].today, fun: { due: { g: Object.values(Object.fromEntries(faced('due').sort((a, b) => b.start.localeCompare(a.start)).map(r => [r.pid, r]))) }, milestones: faced('milestones').sort((a, b) => a.away - b.away || (a.stat === 'gp') - (b.stat === 'gp') || b.now - a.now) },
    lgName: use.length > 2 ? 'All leagues' : use.map(([k]) => SOCCER[k][1]).join(' · ') || 'Soccer', goals: { from: use.map(([, d]) => d.goals?.from).filter(Boolean).sort()[0], rows: use.flatMap(([, d]) => d.goals?.rows || []).map(r => ({ ...r, face: soccerFace(F, r) })) } };
}
const data = (sport, lg) => cached('data:' + sport + (lg || ''), 5 * 60e3, async () => {
  if (sport === 'soccer') return soccerData(lg);
  const r = await fetch(`${DATA_RAW}/${sport}/data.json`); if (!r.ok) throw new Error('data ' + r.status); const d = await r.json();
  if (sport === 'mlb') { const get = (f) => fetch(`${DATA_RAW}/mlb/${f}`).then(x => x.ok ? x.json() : null).catch(() => null);
    if ((await get('lockout.json'))?.photos === false) d._espn = (await get('faces.json'))?.f || null;
    d._eng = await get('engine.json'); }
  return d;
});
/** An image as a data URI (satori won't fetch remote WebP, and a dead headshot mustn't sink the card). */
async function img(url) {
  if (!url) return null;
  return cached('img:' + url, 864e5, async () => {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(2500) });
      const type = r.headers.get('content-type') || '';
      if (!r.ok || !/png|jpe?g/.test(type)) return null;
      const b = new Uint8Array(await r.arrayBuffer()); let s = '';
      for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
      return `data:${type.split(';')[0]};base64,${btoa(s)}`;
    } catch (e) { return null; }
  });
}

// ── numbers the way the boards print them ────────────────────────────────
const odds = (p) => !(p > 0.004 && p < 0.97) ? '—' : p >= 0.5 ? String(-Math.round(100 * p / (1 - p))) : '+' + Math.round(100 * (1 - p) / p);
const vs = (r) => `${r.team} ${r.home ? 'vs' : '@'} ${r.opp}`;
const bestLine = (p) => { if (!p) return null; const e = Object.entries(p).map(([k, v]) => [+k, v]).sort((a, b) => Math.abs(a[1] - 0.5) - Math.abs(b[1] - 0.5))[0]; return e ? `o${e[0]} ${odds(e[1])}` : null; };
const dayLbl = (ymd) => ymd ? new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) : '';
const top = (a, by, n = 5) => [...(a || [])].sort((x, y) => by(y) - by(x)).slice(0, n);

// ── one extractor per board: { title, sub, when, rows: [{ face, name, meta, val, unit, tag, color }] } ──
// nfl.com serves the 4 MB original unless asked for a size
const nflFace = (d, pid) => (d.headshots?.[pid] || '').replace('f_auto,q_auto', 'f_png,q_auto,w_160') || null;
const nflCol = (d, t) => d.teamColors?.[t]?.[0] || GREEN;
const nhlFace = (r) => r.mug || null;
const nbaFace = (pid) => `https://a.espncdn.com/i/headshots/nba/players/full/${pid}.png`;
const MLB_ENGINE = { hits: ['Hits', 'h', 'Hits'], 'hits-singles': ['Singles', 's1', 'Singles'], 'hits-doubles': ['Doubles', 'd2', 'Doubles'], 'hits-triples': ['Triples', 'd3', 'A triple', 0, 1], bases: ['Total Bases', 'tb', 'Total bases'],
  runs: ['Runs', 'r', 'Runs'], 'runs-rbis': ['RBIs', 'rbi', 'RBIs'], 'runs-hrr': ['H+R+RBI', 'hrr', 'Hits + runs + RBIs'], steals: ['Steals', 'sb', 'A stolen base', 0, 1], pitcherks: ['Strikeouts', 'k', 'Starting pitchers', 1], 'pitcherks-hitters': ['Strikeouts', 'k', 'Hitters'],
  pitcherwalks: ['Walks', 'bb', 'Starting pitchers', 1], 'pitcherwalks-hitters': ['Walks', 'bb', 'Hitters'], starters: ['Outs', 'outs', 'Starting pitchers', 1], 'starters-hits': ['Hits Allowed', 'h', 'Starting pitchers', 1], 'starters-runs': ['Earned Runs', 'er', 'Starting pitchers', 1] };      // route: title, engine key, small print, a starter's, yes / no
/** MLB's own, or ESPN's while MLB serves everyone one generic picture (the lockout; mlb/index.html playerPhotoUrl). */
const mlbFace = (d, pid) => d._espn ? (d._espn[pid] ? `https://a.espncdn.com/combiner/i?img=/i/headshots/mlb/players/full/${d._espn[pid]}.png&w=180&h=180&scale=crop` : null) : `https://img.mlbstatic.com/mlb-photos/image/upload/w_180,q_auto:best/v1/people/${pid}/headshot/67/current`;
const BOARDS = {
  nfl: {
    picks: (d) => ({ title: 'TD Picks', sub: 'Anytime touchdown · fair odds', when: `Week ${d.picks?.week}`,
      rows: top(d.picks?.picks, r => r.p).map(r => ({ face: nflFace(d, r.pid), name: r.name, meta: `${r.pos} · ${vs(r)}`, val: odds(r.p), unit: `${Math.round(r.p * 100)}% to score`, color: nflCol(d, r.team) })) }),
    receptions: (d) => ({ title: 'Receptions', sub: 'Projected catches · best line', when: `Week ${d.picks?.week}`,
      rows: top(d.receptions, r => r.mu).map(r => ({ face: nflFace(d, r.pid), name: r.name, meta: `${r.pos} · ${vs(r)}`, val: r.mu.toFixed(1), unit: bestLine(r.p) || 'proj', color: nflCol(d, r.team) })) }),
    // one card per Yards tab (/nfl/yards/<market>); bare /nfl/yards is the page's default, receiving
    yards: (d) => nflYards(d, 'rec'),
    'yards-pass': (d) => nflYards(d, 'pass'), 'yards-rush': (d) => nflYards(d, 'rush'),
    'yards-rec': (d) => nflYards(d, 'rec'), 'yards-rr': (d) => nflYards(d, 'rr'),
    completions: (d) => ({ title: 'Completions', sub: 'Starting QBs · projected completions', when: `Week ${d.picks?.week}`,
      rows: top(d.completions, r => r.mu).map(r => ({ face: nflFace(d, r.pid), name: r.name, meta: `QB · ${vs(r)}`, val: r.mu.toFixed(1), unit: bestLine(r.p) || 'proj', color: nflCol(d, r.team) })) }),
    interceptions: (d) => ({ title: 'Interceptions', sub: 'Starting QBs · to throw a pick', when: `Week ${d.picks?.week}`,
      rows: top(d.interceptions, r => r.p?.['0.5'] ?? 0).map(r => ({ face: nflFace(d, r.pid), name: r.name, meta: `QB · ${vs(r)}`, val: odds(r.p['0.5']), unit: `${Math.round(r.p['0.5'] * 100)}% · 1+ INT`, color: nflCol(d, r.team) })) }),
    kickers: (d) => ({ title: 'Kickers', sub: 'Projected kicker points', when: `Week ${d.picks?.week}`,
      rows: top(d.kickers, r => r.mu?.pts ?? 0).map(r => ({ face: nflFace(d, r.pid), name: r.name, meta: `K · ${vs(r)}`, val: r.mu.pts.toFixed(1), unit: `${r.mu.fgm.toFixed(1)} FG · ${r.mu.patm.toFixed(1)} PAT`, color: nflCol(d, r.team) })) }),
    fantasy: (d) => ({ title: 'Fantasy', sub: 'Half-PPR points from our projections', when: `Week ${d.picks?.week}`,
      rows: nflFantasy(d).slice(0, 5).map(r => ({ face: nflFace(d, r.pid), name: r.name, meta: `${r.pos} · ${vs(r)}`, val: r.total.toFixed(1), unit: 'half-PPR pts', color: nflCol(d, r.team) })) }),
    stats: (d) => ({ title: 'TD Leaders', sub: 'Season touchdowns', when: String(d.upcomingSeason || ''),
      rows: top(d.tdLeaders, r => r.tds).map(r => ({ face: nflFace(d, r.pid), name: r.name, meta: `${r.pos} · ${r.team}`, val: String(r.tds), unit: `TDs in ${r.games} games`, color: nflCol(d, r.team) })) }),
    milestones: (d) => ({ title: 'TD Milestones', sub: 'Closing on a round number', when: `Week ${d.picks?.week}`,
      rows: [...(d.milestones || [])].sort((a, b) => a.away - b.away).slice(0, 5).map(r => ({ face: nflFace(d, r.pid), name: r.name, meta: `${r.pos} · ${r.team} · ${r.career} career TDs`, val: String(r.away), unit: `from ${r.next}`, color: nflCol(d, r.team) })) }),
  },
  nhl: {
    picks: (d) => ({ title: 'Goal Picks', sub: 'Anytime goal · fair odds', when: dayLbl(d.picks?.date),
      rows: top(d.picks?.picks, r => r.p).map(r => ({ face: nhlFace(r), name: r.name, meta: `${r.pos} · ${vs(r)}`, val: odds(r.p), unit: `${Math.round(r.p * 100)}% to score` })) }),
    points: (d) => ({ title: 'Points', sub: 'Projected points · fair odds for 1+', when: dayLbl(d.points?.date),
      rows: top(d.points?.board, r => r.mu?.pts ?? 0).map(r => ({ face: nhlFace(r), name: r.name, meta: `${r.pos} · ${vs(r)}`, val: odds(1 - Math.exp(-r.mu.pts)), unit: `${r.mu.pts.toFixed(2)} pts proj` })) }),
    shots: (d) => ({ title: 'Shots on Goal', sub: 'Projected shots · best line', when: dayLbl(d.shots?.date),
      rows: top(d.shots?.board, r => r.mu).map(r => ({ face: nhlFace(r), name: r.name, meta: `${r.pos} · ${vs(r)}`, val: r.mu.toFixed(1), unit: bestLine(r.p) || 'proj' })) }),
    saves: (d) => ({ title: 'Saves', sub: 'Projected starting goalies', when: dayLbl(d.saves?.date),
      rows: top(d.saves?.board, r => r.mu).map(r => ({ face: nhlFace(r), name: r.name, meta: `G · ${vs(r)}`, val: r.mu.toFixed(1), unit: bestLine(r.p) || 'saves' })) }),
    allowed: (d) => ({ title: 'Goals Allowed', sub: 'Projected goals against', when: dayLbl(d.saves?.date),
      rows: top(d.saves?.board, r => -(r.muGa ?? 9)).map(r => ({ face: nhlFace(r), name: r.name, meta: `G · ${vs(r)}`, val: r.muGa.toFixed(2), unit: 'GA proj · fewest first' })) }),
    hits: (d) => ({ title: 'Hits', sub: 'Projected hits · best line', when: dayLbl(d.hits?.date),
      rows: top(d.hits?.board, r => r.mu).map(r => ({ face: nhlFace(r), name: r.name, meta: `${r.pos} · ${vs(r)}`, val: r.mu.toFixed(1), unit: bestLine(r.p) || 'proj' })) }),
    blocks: (d) => ({ title: 'Blocked Shots', sub: 'Projected blocks · best line', when: dayLbl(d.blocks?.date),
      rows: top(d.blocks?.board, r => r.mu).map(r => ({ face: nhlFace(r), name: r.name, meta: `${r.pos} · ${vs(r)}`, val: r.mu.toFixed(1), unit: bestLine(r.p) || 'proj' })) }),
    milestones: (d) => ({ title: 'Milestone Watch', sub: 'Closing on a round number', when: dayLbl(d.picks?.date),
      rows: (d.fun?.milestones || []).slice(0, 5).map(r => ({ face: r.mug, name: r.name, meta: `${r.team} · ${r.career.toLocaleString()} career`, val: String(r.away), unit: `from ${r.next.toLocaleString()}` })) }),
  },
  nba: {
    threes: (d) => ({ title: 'Threes', sub: '2+ made threes · fair odds', when: dayLbl(d.threes?.date),
      rows: top(d.threes?.rows, r => r.p[1]).map(r => ({ face: nbaFace(r.pid), name: r.name, meta: `${r.pos} · ${vs(r)}`, val: odds(r.p[1]), unit: `${r.mu.toFixed(1)} proj · 2+` })) }),
    points: (d) => ({ title: 'Points', sub: 'Projected points', when: dayLbl(d.stats?.date),
      rows: top(d.stats?.boards?.pts?.rows, r => r.mu).map(r => ({ face: nbaFace(r.pid), name: r.name, meta: `${r.pos} · ${vs(r)}`, val: r.mu.toFixed(1), unit: `${r.min.toFixed(0)} min proj` })) }),
    stocks: (d) => ({ title: 'Steals & Blocks', sub: 'Projected stocks', when: dayLbl(d.stats?.date),
      rows: top(d.stats?.boards?.stk?.rows, r => r.mu).map(r => ({ face: nbaFace(r.pid), name: r.name, meta: `${r.pos} · ${vs(r)}`, val: r.mu.toFixed(1), unit: 'stl + blk' })) }),
    doubles: (d) => ({ title: 'Double-Doubles', sub: 'Two categories at 10+ · fair odds', when: dayLbl(d.stats?.date),
      rows: top(d.stats?.doubles, r => r.dd).map(r => ({ face: nbaFace(r.pid), name: r.name, meta: `${r.pos} · ${vs(r)}`, val: odds(r.dd), unit: `${r.pts}·${r.reb}·${r.ast} proj` })) }),
    first: (d) => ({ title: 'First Basket', sub: 'The game\'s first points · fair odds', when: dayLbl(d.first?.date),
      rows: top((d.first?.games || []).flatMap(g => g.players.map(x => ({ ...x, g }))), r => r.p).map(r => ({ face: nbaFace(r.pid), name: r.name,
        meta: `${r.pos} · ${r.team} ${r.team === r.g.home ? 'vs' : '@'} ${r.team === r.g.home ? r.g.away : r.g.home}${r.jumper ? ' · tip' : ''}`, val: odds(r.p), unit: `${(r.p * 100).toFixed(1)}%` })) }),
    milestones: (d) => ({ title: 'Milestone Watch', sub: 'Closing on a round number', when: dayLbl(d.today),
      rows: (d.fun?.milestones || []).slice(0, 5).map(r => ({ face: nbaFace(r.pid), name: r.name, meta: `${r.team} · ${r.career.toLocaleString()} career`, val: String(r.away), unit: `from ${r.next.toLocaleString()}` })) }),
  },
  soccer: {
    due: (d) => ({ title: 'Due', sub: `${d.lgName} · games without a goal`, when: dayLbl(d.goals?.from),
      rows: top((d.fun?.due?.g || []).filter(r => new Date(r.start) > new Date()), r => r.p).map(r => ({ face: r.face, name: r.name, meta: `${r.pos} · ${vs(r)} · ${odds(r.p)} to score`, val: `${r.n}${r.more ? '+' : ''}`, unit: 'games without' })) }),
    milestones: (d) => ({ title: 'Milestone Watch', sub: `${d.lgName} · closing on a round number`, when: dayLbl(d.today),
      rows: (d.fun?.milestones || []).slice(0, 5).map(r => ({ face: r.face, name: r.name, meta: `${r.team} · ${r.now} ${{ g: 'goals', a: 'assists', gp: 'games' }[r.stat]}`, val: String(r.away), unit: `from ${r.next}` })) }),
    shots: (d) => ({ title: 'Shots', sub: `${d.lgName} · projected shots, next game`, when: dayLbl(d.goals?.from),
      rows: top((d.goals?.rows || []).filter(r => r.sh && new Date(r.start) > new Date()), r => r.sh.mu).map(r => ({ face: r.face,
        name: r.name, meta: `${r.pos} · ${vs(r)}`, val: r.sh.mu.toFixed(1), unit: `shots · ${r.sot.mu.toFixed(1)} on target` })) }),
    cards: (d) => ({ title: 'Cards', sub: `${d.lgName} · to be booked · fair odds`, when: dayLbl(d.goals?.from),
      rows: top((d.goals?.rows || []).filter(r => r.cd && new Date(r.start) > new Date()), r => r.cd[0]).map(r => ({ face: r.face,
        name: r.name, meta: `${r.pos} · ${vs(r)}`, val: odds(r.cd[0]), unit: `${r.cb[1].toFixed(1)} fouls/90` })) }),
    assists: (d) => ({ title: 'Assists', sub: `${d.lgName} · an assist · fair odds`, when: dayLbl(d.goals?.from),
      rows: top((d.goals?.rows || []).filter(r => r.as && new Date(r.start) > new Date()), r => r.as[0]).map(r => ({ face: r.face,
        name: r.name, meta: `${r.pos} · ${vs(r)}`, val: odds(r.as[0]), unit: `${r.xa90.toFixed(2)} xA/90` })) }),
    goals: (d) => ({ title: 'Anytime Goal', sub: `${d.lgName} · to score · fair odds`, when: dayLbl(d.goals?.from),
      rows: top((d.goals?.rows || []).filter(r => new Date(r.start) > new Date()), r => r.p).map(r => ({ face: r.face,
        name: r.name, meta: `${r.pos} · ${vs(r)}`, val: odds(r.p), unit: `${Math.round(r.p * 100)}% to score` })) }),
  },
  mlb: {
    picks: (d) => mlbHr(d, d.picks, 'HR Picks', 'Home run · fair odds'),
    value: (d) => mlbHr(d, d.value, 'Value Bats', 'Longer shots in great spots · fair odds'),
    ...Object.fromEntries(Object.entries(MLB_ENGINE).map(([k, a]) => [k, (d) => mlbEngine(d, ...a)])),
    due: (d) => ({ title: 'Most Due', sub: 'Home run droughts against proven power', when: dayLbl(d.todayDate),
      rows: top(d.dueRows, r => r.dueScore).map(r => ({ face: mlbFace(d, r.pid), name: r.name, meta: `${r.team} · ${r.hrs} HR`, val: String(r.droughtABs), unit: 'AB since a HR' })) }),
  },
};
const YD = { pass: ['Passing Yards', 'Starting QBs'], rush: ['Rushing Yards', 'Projected rushing yards'], rec: ['Receiving Yards', 'Projected receiving yards'], rr: ['Rush + Rec Yards', 'Projected rushing plus receiving yards'] };
function nflYards(d, m) {
  return { title: YD[m][0], sub: `${YD[m][1]} · median and mean`, when: `Week ${d.picks?.week}`,
    rows: top(d.yards?.[m], r => r.mu).map(r => ({ face: nflFace(d, r.pid), name: r.name, meta: `${r.pos} · ${vs(r)}`, val: String(Math.round(r.mu)), unit: `median ${Math.round(r.med)}`, color: nflCol(d, r.team) })) };
}
/** The engine's boards (mlb/engine.json), each man at the line nearest even, as mlb/boards.js draws them. */
function mlbEngine(d, title, key, unit, arm, yes) {
  const E = d._eng, now = new Date(), rows = E?.date !== d.todayDate ? [] : E.games.filter(g => !g.started && new Date(g.start) > now).flatMap(g => [0, 1].flatMap(h => { const t = [g.away, g.home], who = arm ? [g.arms[h]].filter(Boolean) : g.bats[h];
    return who.filter(b => b[key] != null).map(b => { const ov = [b[key]].flat(), i = ov.reduce((m, p, j) => Math.abs(p - 0.5) < Math.abs(ov[m] - 0.5) ? j : m, 0); return { b, mu: arm ? b.avg?.[key] ?? 0 : ov.reduce((s, p) => s + p, 0), p: ov[i], L: i + 0.5, team: t[h], opp: t[1 - h], home: h, foe: arm ? null : g.arms[1 - h]?.n }; }); }));
  return { title, sub: `${unit} \u00b7 fair odds`, when: dayLbl(d.todayDate), rows: top(rows, r => r.mu).map(r => ({ face: mlbFace(d, r.b.id), name: r.b.n, meta: r.foe ? `${r.team} vs ${r.foe}` : vs(r), val: odds(r.p), unit: `${yes ? '1+' : 'o' + r.L} \u00b7 ${r.mu.toFixed(arm ? 1 : 2)} projected` })) };
}
function mlbHr(d, list, title, sub) {
  return { title, sub, when: dayLbl(d.todayDate), rows: (list || []).slice(0, 5).map(r => ({ face: mlbFace(d, r.pid), name: d.playerNames?.[r.pid] || r.pid,
    meta: `${r.team} vs ${r.oppName} (${r.oppHand}HP)`, val: odds(r.pHR), unit: `${(r.pHR * 100).toFixed(1)}% · HR` })) };
}
/** nfl/index.html renderFantasy, the same sums: half-PPR from the boards' projections. */
function nflFantasy(d) {
  const by = (a) => new Map((a || []).map(r => [r.pid, r]));
  const rec = by(d.receptions), yr = by(d.yards?.rec), yu = by(d.yards?.rush), yp = by(d.yards?.pass), it = by(d.interceptions);
  const out = [];
  for (const r of d.picks?.picks || []) {
    if (!['QB', 'RB', 'WR', 'TE'].includes(r.pos)) continue;
    const R = rec.get(r.pid), YR = yr.get(r.pid), YU = yu.get(r.pid), YP = r.pos === 'QB' ? yp.get(r.pid) : null;
    if (r.pos === 'QB' ? !YP : !(YR || YU)) continue;
    const p1 = r.p || 0, p2 = Math.min(r.p2 || 0, p1 * 0.95), td = p1 > 0 ? p1 / (1 - p2 / p1) : 0;
    const total = (R?.mu || 0) * 0.5 + ((YR ? YR.mu : (R?.mu || 0) * 10.5) + (YU?.mu || 0)) * 0.1 + td * 6
      + (YP?.mu || 0) * 0.04 + (r.pass?.proj || 0) * 4 - (YP ? (it.get(r.pid)?.mu || 0) : 0) * 2;
    out.push({ ...r, total });
  }
  return out.sort((a, b) => b.total - a.total);
}

// ── the card ─────────────────────────────────────────────────────────────
const h = (type, style, ...kids) => React.createElement(type, { style: { display: 'flex', ...style } }, ...kids.flat().filter(k => k != null && k !== false));
const I = (src, style) => React.createElement('img', { src, width: style.width, height: style.height, style });
function card(app, B, path, logo, faces) {
  const [a, b, c] = app.name, G = app.accent || GREEN;      // the tool's own accent (the app's --accent)
  const wash = (o) => `rgba(${[1, 3, 5].map(i => parseInt(G.slice(i, i + 2), 16)).join(',')},${o})`;     // the renderer has no color-mix
  const header = h('div', { alignItems: 'center', justifyContent: 'space-between' },
    h('div', { alignItems: 'center', gap: 16 },
      logo ? I(logo, { width: 44, height: 44, borderRadius: 10 }) : null,
      h('div', { fontFamily: 'Chakra', fontSize: 26, color: INK, letterSpacing: 1 }, `${a} `, h('span', { color: G, marginLeft: 8, marginRight: 8 }, b), ` ${c}`)),
    h('div', { fontFamily: 'Mono', fontSize: 22, color: MUTED }, B.when || ''));
  const title = h('div', { flexDirection: 'column', marginTop: 12 },
    h('div', { fontFamily: 'Chakra', fontSize: 58, color: '#fff', lineHeight: 1 }, B.title),
    B.sub ? h('div', { fontFamily: 'Jakarta', fontWeight: 500, fontSize: 22, color: MUTED, marginTop: 6 }, B.sub) : null);
  const rows = (B.rows || []).map((r, i) => h('div', { alignItems: 'center', height: 60, marginTop: i ? 6 : 0, padding: '0 18px', borderRadius: 14,
      background: i === 0 ? wash(0.10) : 'rgba(255,255,255,0.035)', borderLeft: `5px solid ${r.color || G}` },
    h('div', { width: 34, fontFamily: 'Mono', fontSize: 22, color: MUTED }, String(i + 1)),
    faces[i] ? I(faces[i], { width: 48, height: 48, borderRadius: 24, objectFit: 'cover', background: '#111a2b' })
             : h('div', { width: 48, height: 48, borderRadius: 24, background: '#111a2b' }),
    h('div', { flexDirection: 'column', marginLeft: 16, flexGrow: 1 },
      h('div', { fontFamily: 'Jakarta', fontWeight: 700, fontSize: 25, color: '#fff', lineHeight: 1.15 }, r.name),
      h('div', { fontFamily: 'Jakarta', fontWeight: 500, fontSize: 17, color: MUTED }, r.meta || '')),
    h('div', { flexDirection: 'column', alignItems: 'flex-end' },
      h('div', { fontFamily: 'Chakra', fontSize: 32, color: G, lineHeight: 1 }, r.val),
      h('div', { fontFamily: 'Mono', fontSize: 15, color: MUTED, marginTop: 3 }, r.unit || ''))));
  // no board: what the tool does, big, beside the app's mark
  const body = rows.length ? h('div', { flexDirection: 'column', marginTop: 18 }, rows)
    : h('div', { flexGrow: 1, alignItems: 'center', justifyContent: 'space-between' },
        h('div', { fontFamily: 'Jakarta', fontWeight: 600, fontSize: 36, lineHeight: 1.3, color: '#c9d2df', maxWidth: 740 }, B.desc || ''),
        logo ? I(logo, { width: 250, height: 250, borderRadius: 48, opacity: 0.9 }) : null);
  const foot = h('div', { justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: 10, fontFamily: 'Mono', fontSize: 18, color: MUTED },
    h('div', {}, h('span', { color: G }, 'dong-tool.netlify.app'), path),
    h('div', {}, 'Fair odds, no vig · Inspired by Green Means Go'));
  return h('div', { width: 1200, height: 630, flexDirection: 'column', padding: '32px 56px 26px', color: INK, fontFamily: 'Jakarta',
    backgroundColor: BG, backgroundImage: `linear-gradient(135deg, ${wash(0.16)} 0%, rgba(5,8,15,0) 45%)` },
    header, title, body, foot);
}

export default async (request) => {
  const url = new URL(request.url);
  const m = url.pathname.match(/^\/og\/(mlb|nfl|nhl|nba|soccer)\/([a-z-]*)\.png$/);
  const app = m && APP[m[1]];
  if (!app) return new Response('not found', { status: 404 });
  const [, sport, slug] = m, lg = sport === 'soccer' ? Object.keys(SOCCER).find(k => slug.startsWith(k + '-')) : null, tool = lg ? slug.slice(lg.length + 1) : slug;     // epl-shots: one league's board
  const fallback = () => Response.redirect(SITE + app.card, 302);
  try {
    const d = await data(sport, lg);
    const fn = BOARDS[sport]?.[tool];
    let B = fn ? fn(d) : null;
    if (!B || !B.rows?.length) {
      // no ranked board here (or nothing on it yet): the tool's name and what it does
      const title = url.searchParams.get('t'), desc = url.searchParams.get('s');
      if (!title) return fallback();
      B = { title, sub: '', desc, when: B?.when || '', rows: [] };
    }
    const [f, logo, faces] = await Promise.all([fonts(), img(SITE + app.logo), Promise.all((B.rows || []).map(r => img(r.face)))]);
    const res = new ImageResponse(card(app, B, `/${sport}${lg ? '/' + lg : ''}${tool ? '/' + tool.replace(/^yards-/, 'yards/') : ''}`, logo, faces), { width: 1200, height: 630, fonts: f });
    // render fully here: satori streams, and a failure mid-stream would escape to a 500
    const out = new Response(await res.arrayBuffer(), { headers: { 'Content-Type': 'image/png' } });
    out.headers.set('Cache-Control', 'public, max-age=600');
    out.headers.set('Netlify-CDN-Cache-Control', 'public, max-age=900, stale-while-revalidate=3600');
    return out;
  } catch (e) {
    return fallback();
  }
};

export const config = { path: '/og/*' };
