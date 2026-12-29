// /stats.json — how much the site is pricing right now, for the welcome's numbers.
// Counts every priced line on the four apps' current boards, rungs included (a
// ladder of o0.5 … o4.5 is five lines), and the players behind them, from the
// same data files the pages read (raw GitHub). Cached 30 min at the CDN.
const DATA_RAW = 'https://raw.githubusercontent.com/wizard-ron17/dong-tool/main';

/** Priced lines in a board value: a probability, a ladder object/array of them, or nested ladders (kickers). */
const lines = (v) => typeof v === 'number' ? (v > 0 && v < 1 ? 1 : 0)
  : Array.isArray(v) ? v.reduce((a, x) => a + lines(x), 0)
  : v && typeof v === 'object' ? Object.values(v).reduce((a, x) => a + lines(x), 0) : 0;

// per app: [rows, which fields of a row are prices]
const BOARDS = {
  nfl: (d) => [
    [d.picks?.picks, ['p', 'p2', 'pFirst', 'pLast', (r) => r.pass?.p]],
    [d.receptions, ['p']], [d.completions, ['p']], [d.interceptions, ['p']], [d.kickers, ['p']],
    [[...(d.yards?.pass || []), ...(d.yards?.rush || []), ...(d.yards?.rec || []), ...(d.yards?.rr || [])], [() => 1]],   // priced at any line; counted once
  ],
  nhl: (d) => [
    [d.picks?.picks, ['p', 'p2', 'p3', 'pP1', 'pFirst', 'pLast', 'pPP']],
    [d.points?.board, [(r) => Object.keys(r.mu || {}).length]],
    [d.shots?.board, ['p']], [d.saves?.board, ['p', 'pGa']], [d.hits?.board, ['p']], [d.blocks?.board, ['p']],
  ],
  nba: (d) => [
    [d.threes?.rows, ['p']],
    ...Object.values(d.stats?.boards || {}).map(b => [b.rows, ['p']]),
    [d.stats?.doubles, ['dd', 'td']],
    [(d.first?.games || []).flatMap(g => g.players), ['p']],
  ],
  // goal, first goal, 2+ goals, hat trick, assist and card, plus every shots (o0.5-o5.5) and on-target (o0.5-o3.5) line the board offers
  soccer: (d) => [[d.goals?.rows, ['p', (r) => (r.g2 ? 1 : 0) + (r.g3 ? 1 : 0) + (r.gf ? 1 : 0) + (r.as ? 1 : 0) + (r.cd ? 1 : 0), (r) => r.sh ? 6 : 0, (r) => r.sot ? 4 : 0]]],
  mlb: (d) => [[[...(d.picks || []), ...(d.value || [])].filter((r, i, a) => a.findIndex(x => x.pid === r.pid) === i), ['pHR']]],
};

async function count(sport) {
  const files = sport === 'soccer' ? ['epl-data', 'ucl-data', 'uel-data', 'laliga-data', 'seriea-data', 'bundesliga-data', 'ligue1-data', 'data'].map(f => `soccer/${f}.json`) : [`${sport}/data.json`];      // one per league
  const ds = (await Promise.all(files.map(f => fetch(`${DATA_RAW}/${f}`).then(r => r.ok ? r.json() : null).catch(() => null)))).filter(Boolean);
  let n = 0; const who = new Set();
  for (const [rows, fields] of ds.flatMap(d => BOARDS[sport](d))) for (const row of rows || []) {
    let k = 0;
    for (const f of fields) k += typeof f === 'function' ? (typeof f(row) === 'number' ? f(row) : lines(f(row))) : lines(row[f]);
    if (k) { n += k; who.add(String(row.pid)); }
  }
  return { lines: n, players: who.size };
}

export default async () => {
  const sports = ['mlb', 'nfl', 'nhl', 'nba', 'soccer'];
  const each = await Promise.all(sports.map(s => count(s).catch(() => ({ lines: 0, players: 0 }))));
  const by = Object.fromEntries(sports.map((s, i) => [s, each[i]]));
  const body = { lines: each.reduce((a, x) => a + x.lines, 0), players: each.reduce((a, x) => a + x.players, 0), by, generated: new Date().toISOString() };
  return new Response(JSON.stringify(body), { headers: {
    'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'public, max-age=600', 'Netlify-CDN-Cache-Control': 'public, max-age=1800, stale-while-revalidate=7200' } });
};

export const config = { path: '/stats.json' };
