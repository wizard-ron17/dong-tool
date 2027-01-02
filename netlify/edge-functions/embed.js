// Per-route social embeds. This is a static single-page app — Netlify serves the
// same index.html for every route — so a shared /picks link would otherwise
// preview identically to /due. Social crawlers (Discord, iMessage, Twitter,
// Slack) don't run JavaScript, so the ONLY place a route-specific preview can be
// produced is here, at the edge, by rewriting the <head> before it's served.
//
// Defensive by design: anything unexpected falls through to the unmodified page,
// so a bug here can never break page serving.
const SITE = 'https://dong-tool.netlify.app';
const BASE_DESC = 'Daily MLB home run picks, value bats, due hitters, and any batter-vs-pitcher matchup breakdown. Inspired by Green Means Go.';

// Keyed by the first path segment (the client-side route).
const ROUTES = {
  futures:    { title: "Futures · Ron's Dong Tool", desc: "World Series odds from every book, side by side, with the market's fair and the best price for each team." },
  '':        { title: "Ron's Dong Tool", desc: BASE_DESC },
  picks:     { title: "Today's HR Picks · Ron's Dong Tool", desc: "Today's home run picks — every starting bat's fair odds, with the longshots in a good spot." },
  due:       { title: "Most Due for a Bomb · Ron's Dong Tool", desc: "Hitters overdue for a home run, ranked by drought length and proven power." },
  schedule:  { title: "Today's Schedule · Ron's Dong Tool", desc: "Today's MLB slate with per-game Homer Scores, weather, park factors, and probable pitchers." },
  matchups:  { title: "Matchup Lab · Ron's Dong Tool", desc: "Break down any batter vs any pitcher — power, platoons, arm stuff, and park, scored like our Picks board." },
  stats:     { title: "Stats · Ron's Dong Tool", desc: "League home-run trends and leaderboards with stock-style technical-analysis overlays." },
  recap:     { title: "Recap · Ron's Dong Tool", desc: "Every home run from the last slate — distances, pitchers, and matchups." },
  pairs:     { title: "Homer Pairs · Ron's Dong Tool", desc: "Tonight's likeliest two bats to go deep, priced together, across games or in one." },
  prospects: { title: "Prospects · Ron's Dong Tool", desc: "Fresh call-ups and debut bombers to watch, ranked by minor-league power." },
  daylate:   { title: "Day Late · Ron's Dong Tool", desc: "Yesterday's picks that didn't go yard — bounce-back candidates for today." },
  returning: { title: "Returning Boppers · Ron's Dong Tool", desc: "Injured sluggers on their way back and the first-games-back home-run window." },
  birthdays: { title: "Birthdays · Ron's Dong Tool", desc: "Which boppers are celebrating a birthday today 🎂." },
  milestones: { title: "Milestone Watch · Ron's Dong Tool", desc: "Hitters closing in on a career home-run milestone — 100, 200, 300 and up — plus who just crossed one 🏆." },
  hits:       { title: "Hits · Ron's Dong Tool", desc: "Hits, singles, doubles and triples for every hitter tonight: projection, his line and fair odds, graded every night." },
  bases:      { title: "Total Bases · Ron's Dong Tool", desc: "How many bases each hitter should pile up tonight, with fair odds at every line." },
  runs:       { title: "Runs & RBIs · Ron's Dong Tool", desc: "Runs, RBIs and hits + runs + RBIs for every hitter tonight, with fair odds at every line." },
  steals:     { title: "Steals · Ron's Dong Tool", desc: "Who is likeliest to steal a base tonight, against this arm and this catcher, with fair odds." },
  pitcherks:  { title: "Strikeouts · Ron's Dong Tool", desc: "Every starter and every hitter tonight, each at his own strikeout line with fair odds." },
  pitcherwalks: { title: "Walks · Ron's Dong Tool", desc: "Every starter and every hitter tonight, each at his own walk line with fair odds." },
  starters:   { title: "Starters · Ron's Dong Tool", desc: "Outs, hits allowed and earned runs for every starting pitcher tonight, with fair odds at every line." },
  pitchtypes: { title: "Pitch Types · Ron's Dong Tool", desc: "How every MLB team and hitter performs against each pitch type this season — BA, SLG, barrel%, and more, by pitch." },
  pitchervuln: { title: "Pitcher Vuln · Ron's Dong Tool", desc: "Tonight's starters ranked by how homer-prone they are — arm stuff (velo + barrel%-allowed) × park — plus the bats that punish each one ⚾." },
};

const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// The multi-sport landing + the Tud, Puck, Hoop and Goal Tools live outside the MLB (/mlb) route tree.
const LANDING = { title: "Ron's Tools", desc: "Pick your sport — MLB home runs, strikeouts and walks; NFL touchdowns and yards; NHL goals, shots, saves and hits; NBA threes, points, rebounds and assists; goals, assists and shots in Europe's top five soccer leagues and MLS. Every prop priced, with parlays and line movement. Inspired by Green Means Go." };
const NFL_ROUTES = {
  futures:    { title: "Futures · Ron's Tud Tool", desc: "Super Bowl, conference, division, win total and award odds from every book, side by side, with the market's fair." },
  '':      { title: "Ron's Tud Tool", desc: "NFL player props, every line priced — anytime touchdowns, yards, receptions, completions, interceptions and kickers — plus fantasy projections, same-game parlays and a touchdown recap with replays." },
  fantasy: { title: "Fantasy · Ron's Tud Tool", desc: "Half-PPR fantasy points for every player on the slate, added up from our own stat projections — receptions, yards, touchdowns, passing and picks." },
  picks:   { title: "TD Picks · Ron's Tud Tool", desc: "Every skill player on the slate, priced to score a touchdown — and every starting QB, priced to throw one." },
  receptions: { title: "Receptions · Ron's Tud Tool", desc: "Projected catches for every pass-catcher on the slate, priced against the standard lines." },
  completions: { title: "Completions · Ron's Tud Tool", desc: "Projected completions for every starting quarterback, priced against the standard lines." },
  kickers: { title: "Kickers · Ron's Tud Tool", desc: "Field goals made, PATs made and kicker points for every team on the slate — priced from the spread, total and forecast wind and cold." },
  // /nfl/yards/<market>: each tab its own link and card
  'yards/pass': { title: "Passing Yards · Ron's Tud Tool", desc: "Passing yards for every starting quarterback — median projections and fair odds at any line." },
  'yards/rush': { title: "Rushing Yards · Ron's Tud Tool", desc: "Rushing yards for the slate — median projections and fair odds at any line." },
  'yards/rec':  { title: "Receiving Yards · Ron's Tud Tool", desc: "Receiving yards for every pass-catcher — median projections and fair odds at any line." },
  'yards/rr':   { title: "Rush + Rec Yards · Ron's Tud Tool", desc: "Rushing plus receiving yards for the slate — median projections and fair odds at any line." },
  yards:   { title: "Yards · Ron's Tud Tool", desc: "Passing, rushing, receiving and rush + receiving yards for the slate — median projections and fair odds at any line." },
  interceptions: { title: "Interceptions · Ron's Tud Tool", desc: "Every starting quarterback, priced to throw an interception — game script, bad balls and the defense across the field." },
  returners: { title: "Returners · Ron's Tud Tool", desc: "Who takes the punts and kickoffs, and what that adds to his anytime touchdown price." },
  due:     { title: "Due for a TD · Ron's Tud Tool", desc: "Heavy red-zone workload, no touchdown to show for it — the guys whose usage has outrun their scoring." },
  milestones: { title: "TD Milestones · Ron's Tud Tool", desc: "Who is closing in on a career touchdown milestone — 50, 100, 150, 200." },
  birthdays: { title: "Birthdays · Ron's Tud Tool", desc: "Who is playing on or near his birthday — and whether birthday boys actually find the end zone." },
  pairs:   { title: "TD Pairs · Ron's Tud Tool", desc: "Which players score touchdowns in the same week — the correlated lens for building weekly TD parlays." },
  recap:   { title: "TD Recap · Ron's Tud Tool", desc: "Every touchdown of the season by week — rushing, receiving, and defensive/ST scores with distances." },
  stats:   { title: "TD Leaders · Ron's Tud Tool", desc: "Season touchdown leaders — total, rushing, receiving, defensive, special-teams, and first-TD counts." },
  schedule:{ title: "Schedule · Ron's Tud Tool", desc: "The full NFL slate by week with spreads and over/unders." },
};

const NHL_ROUTES = {
  futures:    { title: "Futures · Ron's Puck Tool", desc: "Stanley Cup, conference, division, season points and trophy odds from every book, side by side, with the market's fair." },
  '':         { title: "Ron's Puck Tool", desc: "NHL player props, every line priced — anytime goals, points, shots on goal, saves, hits and blocked shots — plus parlays, live win probability and a goal-by-goal recap with clips." },
  picks:      { title: "Goal Picks · Ron's Puck Tool", desc: "Every skater on the slate priced to score — anytime, 2+, first goal, last goal, first period and power-play goal." },
  points:     { title: "Points · Ron's Puck Tool", desc: "Projected points, assists and power-play points for every skater, priced at every line." },
  shots:      { title: "Shots on Goal · Ron's Puck Tool", desc: "Projected shots on goal for every skater, priced at every line — with a nightly Results tab." },
  hits:       { title: "Hits · Ron's Puck Tool", desc: "Projected hits for every skater, priced at every line — with each rink's scorekeeper built in." },
  blocks:     { title: "Blocked Shots · Ron's Puck Tool", desc: "Projected blocked shots for every skater, priced at every line — defencemen and penalty-killers first." },
  saves:      { title: "Saves · Ron's Puck Tool", desc: "Projected saves for every projected starting goalie, priced at every line." },
  allowed:    { title: "Goals Allowed · Ron's Puck Tool", desc: "Projected goals against for every projected starting goalie, priced at every line." },
  pairs:      { title: "Pairs · Ron's Puck Tool", desc: "Which skaters score together and who sets up whom — priced with the correlation straight multiplication misses." },
  due:        { title: "Due · Ron's Puck Tool", desc: "Goal droughts on tonight's board — games, shots and ice time since his last goal (and why nobody is owed one)." },
  milestones: { title: "Milestones · Ron's Puck Tool", desc: "Who's closing on a round number — career goals, assists, points, games and goalie wins — and who just got there 🏆." },
  birthdays:  { title: "Birthdays · Ron's Puck Tool", desc: "Who's celebrating this week, who plays on the day, and whether birthday boys actually score 🎂." },
  stats:      { title: "Leaders · Ron's Puck Tool", desc: "Season skater and goalie leaders — goals, points, shots, ice time, save percentage and GAA." },
  recap:      { title: "Goal Recap · Ron's Puck Tool", desc: "Every goal of the night, game by game — scorer, assists, distance, shot speed and the clip." },
  schedule:   { title: "Schedule · Ron's Puck Tool", desc: "Every game with its DraftKings lines and line movement, our favourite to score, projections, the matchup, and live win probability." },
};

const NBA_ROUTES = {
  futures:    { title: "Futures · Ron's Hoop Tool", desc: "Champion, conference, division, win total and award odds from every book, side by side, with the market's fair." },
  '':         { title: "Ron's Hoop Tool", desc: "NBA player props, every line priced — threes, points, rebounds, assists, PRA, steals and blocks, double- and triple-doubles and the first basket — plus droughts, milestones and a nightly recap." },
  threes:     { title: "Threes · Ron's Hoop Tool", desc: "Every rotation player priced 1+ to 5+ made threes — his minutes, his shooting rate and the matchup." },
  points:     { title: "Points · Ron's Hoop Tool", desc: "Projected points, rebounds, assists and PRA for every rotation player, priced at every line." },
  pra:        { title: "Pts + Reb + Ast · Ron's Hoop Tool", desc: "Points, rebounds and assists together — projected PRA for every rotation player, priced at every line." },
  stocks:     { title: "Steals & Blocks · Ron's Hoop Tool", desc: "Projected steals, blocks and stocks for every rotation player, priced at every line." },
  doubles:    { title: "Double & Triple-Doubles · Ron's Hoop Tool", desc: "Every rotation player priced for a double-double and a triple-double — two or three categories at 10+, priced together over his minutes." },
  first:      { title: "First Basket · Ron's Hoop Tool", desc: "Who scores the game's first points — the opening tip, the line, each starter's own first-basket record and his shot volume." },
  due:        { title: "Due · Ron's Hoop Tool", desc: "Droughts on tonight's board — threes, double-doubles, triple-doubles and first baskets (and why nobody is owed one)." },
  milestones: { title: "Milestones · Ron's Hoop Tool", desc: "Who's closing on a round number — career points, rebounds, assists, threes, steals, blocks and triple-doubles — and who just got there 🏆." },
  birthdays:  { title: "Birthdays · Ron's Hoop Tool", desc: "Who's celebrating this week, who plays on the day, and whether birthday boys actually score 🎂." },
  stats:      { title: "Leaders · Ron's Hoop Tool", desc: "Season leaders — points, rebounds, assists, threes, steals and blocks per game." },
  recap:      { title: "Recap · Ron's Hoop Tool", desc: "Every final of the night, game by game — each side's points, rebounds and assists leaders." },
  schedule:   { title: "Schedule · Ron's Hoop Tool", desc: "Every game with its spread and total, each game's top threes pick, and the matchup." },
};

// {L} is the league in the link: /soccer/epl/shots says Premier League, /soccer/shots all of them
const SOCCER_LG = { epl: 'Premier League', ucl: 'Champions League', uel: 'Europa League', laliga: 'La Liga', seriea: 'Serie A', bundesliga: 'Bundesliga', ligue1: 'Ligue 1', mls: 'MLS' };
const SOCCER_ROUTES = {
  futures:    { title: "Futures · Ron's Goal Tool", desc: "{L} winner, top 4, relegation and top scorer odds from every book, side by side, with the market's fair." },
  '':         { title: "Ron's Goal Tool", desc: "{L} anytime goalscorers, every player priced — plus the schedule with DraftKings' lines and the goals they imply, every goal of the round graded against our price, and the season's scorers and shooters." },
  stats:      { title: "Leaders · Ron's Goal Tool", desc: "{L} season leaders — goals, assists, shots, shots on target and per-90 rates — plus the league's goals-per-game trend." },
  recap:      { title: "Recap · Ron's Goal Tool", desc: "Every {L} goal of the round, game by game — scorer, assist, the running score, and our price on him — with the team box and who shot." },
  shots:      { title: "Shots · Ron's Goal Tool", desc: "Every {L} player's shots and shots on target for his next game, priced at every line — whether he starts, his shooting, and what the opponent allows." },
  goals:      { title: "Goals · Ron's Goal Tool", desc: "Every {L} player priced to score, score first or score twice in his next game — his minutes, his shooting, his penalties and the goals the line expects from his team." },
  cards:      { title: "Cards · Ron's Goal Tool", desc: "Every {L} player priced to be booked in his next game — the fouls he gives away, his cards, his minutes and how often this opponent gets men carded." },
  assists:    { title: "Assists · Ron's Goal Tool", desc: "Every {L} player priced to set up a goal in his next game — the chances he makes, his minutes and the goals the line expects from his team." },
  pairs:      { title: "Pairs · Ron's Goal Tool", desc: "Two {L} players, priced together: a goal and the teammate who sets it up, both to score, both on target — in the same game, priced as the pair really lands, or across games and leagues." },
  due:        { title: "Due · Ron's Goal Tool", desc: "{L} players on long runs without a goal, an assist or a card, with his price next game (and why nobody is owed one)." },
  milestones: { title: "Milestones · Ron's Goal Tool", desc: "{L}: who's closing on a round number of career goals, assists or games, and who just got there 🏆." },
  birthdays:  { title: "Birthdays · Ron's Goal Tool", desc: "{L} birthdays this week, who plays on the day, and whether birthday boys actually score 🎂." },
  schedule:   { title: "Schedule · Ron's Goal Tool", desc: "Every {L} game with its three-way moneyline, total and the goals each side is expected to score, plus form and the box score." },
};

const MODELS = { title: "The Models · Ron's Tools",
  desc: "Every model on the site, scored walk-forward over millions of player-games: how well it ranks, how honest its prices are, where the market still knows more, and what didn't work." };
const PLAYS = { title: "Ron's Plays · Ron's Tools",
  desc: "Every player prop whose best book price beats both our fair and the market's, across NHL, NBA and NFL: the best options without the bad ones." };
const PLAYS_LANE = {
  grind: { title: "Grind · Ron's Plays", desc: "Unders and near-even lines where the best book price beats both our fair and the market's, across NHL, NBA and NFL." },
  fun: { title: "Fun · Ron's Plays", desc: "Goals, touchdowns, threes and doubles where the best book price beats both our fair and the market's." },
  grind10: { title: "Grind 10%+ · Ron's Plays", desc: "The short list: unders and near-even lines with a 10%+ edge on both our fair and the market's, up at least 30 minutes." },
  fun10: { title: "Fun 10%+ · Ron's Plays", desc: "The short list of longshots: a 10%+ edge on both our fair and the market's, up at least 30 minutes." },
};
const PLAYS_ARBS = { title: "Arbs · Ron's Plays",
  desc: "Both sides of one player prop at two books, for less than they pay: the stake for each, the profit after fees and how long the gap has been open." };
const PLAYS_PROMOS = { title: "Promos · Ron's Plays",
  desc: "Turn a free bet, odds boost or no-sweat bet into cash: the best bet for it, the hedge at another book, and what you keep whichever side wins." };
const PLAYS_RECORD = { title: "Ron's Plays Record · Ron's Tools",
  desc: "Every pick Ron's Plays has shown, graded: wins, units, ROI and how each price did against the close." };
const PLAYS_TRACKER = { title: "Bet Tracker · Ron's Tools",
  desc: "Log your bets from any pick or parlay: graded from the box score, with your price against the close. Saved in your browser, no account, export any time." };
function metaFor(pathname) {
  const segs = (pathname || '/').split('/').filter(Boolean);
  if (segs[0] === 'mlb') return ROUTES[segs[1] || ''] || ROUTES['']; // /mlb, /mlb/picks, /mlb/due/results
  if (segs[0] === 'nfl') return NFL_ROUTES[segs.slice(1, 3).join('/')] || NFL_ROUTES[segs[1] || ''] || NFL_ROUTES['']; // /nfl, /nfl/pairs, /nfl/yards/rush …
  if (segs[0] === 'nhl') return NHL_ROUTES[segs[1] || ''] || NHL_ROUTES['']; // /nhl, /nhl/recap …
  if (segs[0] === 'nba') return NBA_ROUTES[segs[1] || ''] || NBA_ROUTES['']; // /nba, /nba/threes …
  if (segs[0] === 'soccer') {                                               // /soccer, /soccer/recap, /soccer/epl/shots …
    const lg = SOCCER_LG[segs[1]], R = SOCCER_ROUTES[segs[lg ? 2 : 1] || ''] || SOCCER_ROUTES[''];
    return { title: lg ? R.title.replace(' · ', ` · ${lg} · `) : R.title, desc: R.desc.replace('{L}', lg || 'Champions League, Europa League, European top-five and MLS') };
  }
  if (segs[0] === 'models') return MODELS;
  if (segs[0] === 'plays') return segs[1] === 'arbs' ? PLAYS_ARBS : segs[1] === 'promos' ? PLAYS_PROMOS : segs[1] === 'record' ? PLAYS_RECORD : segs[1] === 'tracker' ? PLAYS_TRACKER : PLAYS_LANE[String(segs[1] || '').toLowerCase().replace('-', '')] || PLAYS;
  return LANDING; // "/" and anything else -> the sport picker
}

// A shared replay (/nfl/recap/<gameId>-<playId>) previews as that touchdown.
// plays.json is small and on the same deploy; cached per edge instance.
const TD_KIND = { rec: 'receiving', rush: 'rushing', pick6: 'pick-six', fumble: 'fumble-return', kick: 'kick-return', punt: 'punt-return', blk: 'blocked-kick' };
// Data files are read from the repo, like the pages do: data-only commits no
// longer redeploy the site, so the deployed copies can be hours behind.
const DATA_RAW = 'https://raw.githubusercontent.com/wizard-ron17/dong-tool/main';
const dataUrl = (path) => new URL(path, DATA_RAW + '/');
let playsCache = { at: 0, data: null };
async function replayMeta(pathname, requestUrl) {
  const m = pathname.match(/^\/nfl\/recap\/(\d{4}_(\d{2})_[A-Z]{2,3}_[A-Z]{2,3})-(\d+)\/?$/);
  if (!m) return null;
  if (!playsCache.data || Date.now() - playsCache.at > 10 * 60 * 1000) {
    const r = await fetch(dataUrl('nfl/plays.json')).catch(() => null) ?? await fetch(new URL('/nfl/plays.json', requestUrl));
    if (!r.ok) return null;
    playsCache = { at: Date.now(), data: await r.json() };
  }
  const d = playsCache.data[`${m[1]}|${m[3]}`];
  if (!d) return null;
  const desc = (d.desc || '')
    .replace(/^\(\d+:\d+\)\s*/, '')
    .replace(/(?:\d+-[A-Z][\w.'-]+(?:,\s*|\s+and\s+)?)+\s*reported in as eligible\.\s*/g, '')   // "73-J.Ezeudu and 77-J.Moore reported in as eligible."
    .replace(/\([^)]*\)\s*/g, '')                    // (Shotgun), tacklers
    .replace(/\[[^\]]*\]\s*/g, '')
    .replace(/\b(?:[A-Z]{2,3}-)?\d{1,2}-(?=[A-Z])/g, '')  // jersey numbers
    .replace(/\s+([.,])/g, '$1').trim();
  const yd = d.yd ?? +((d.desc || '').match(/for (-?\d+) yards?, TOUCHDOWN/)?.[1] ?? NaN);
  const week = +m[2];
  const title = d.nm
    ? `${d.nm} ${Number.isFinite(yd) ? yd + '-yd ' : ''}${TD_KIND[d.ty] || ''} TD${d.tm ? ` · ${d.tm} vs ${d.op}` : ''} · Ron's Tud Tool`.replace(/\s+/g, ' ')
    : "Touchdown replay · Ron's Tud Tool";
  return { title, desc: `▶ Watch the replay — Week ${week}. ${desc}`.slice(0, 300) };
}

// A shared player (/nfl/stats/<gsis id>) previews as his season line.
let playersCache = { at: 0, data: null };
async function playerMeta(pathname, requestUrl) {
  const m = pathname.match(/^\/nfl\/stats\/(\d{2}-\d{7})\/?$/);
  if (!m) return null;
  if (!playersCache.data || Date.now() - playersCache.at > 10 * 60 * 1000) {
    const r = await fetch(dataUrl('nfl/players.json')).catch(() => null) ?? await fetch(new URL('/nfl/players.json', requestUrl));
    if (!r.ok) return null;
    playersCache = { at: Date.now(), data: await r.json() };
  }
  const { cols, p } = playersCache.data, pl = p?.[m[1]];
  if (!pl) return null;
  const tot = {};
  cols.slice(2).forEach((c, i) => { tot[c] = pl.g.reduce((n, g) => n + (g[i + 2] || 0), 0); });
  const G = pl.g.length, tds = tot.rtd + tot.ctd + tot.dtd + tot.sttd;
  const line = pl.pos === 'QB' ? `${tot.pyd} pass yds, ${tot.ptd} TD, ${tot.int} INT${tot.rtd ? `, ${tot.rtd} rush TD` : ''}`
    : pl.pos === 'RB' || pl.pos === 'FB' ? `${tot.ryd} rush yds, ${tot.rec} catch${tot.rec === 1 ? "" : "es"} for ${tot.cyd}, ${tds} TD`
    : pl.pos === 'WR' || pl.pos === 'TE' ? `${tot.rec} catch${tot.rec === 1 ? "" : "es"}, ${tot.cyd} yds, ${tds} TD`
    : `${tot.tkl + tot.ast} tackles, ${tot.dsk} sacks, ${tot.dint} INT${tot.dtd ? `, ${tot.dtd} TD` : ''}`;
  return { title: `${pl.n} · ${pl.pos} ${pl.tm} · Season stats · Ron's Tud Tool`, desc: `${G} game${G === 1 ? '' : 's'}: ${line}. Game log, every touchdown and its replay.` };
}

const SPORT = { mlb: 'MLB', nfl: 'NFL', nhl: 'NHL', nba: 'NBA', soccer: 'Soccer' };
/** Slack's extra preview rows: the sport, and the tool when the link is to one. */
function labels(pathname, title) {
  const segs = (pathname || '/').split('/').filter(Boolean), sport = SPORT[segs[0]];
  if (segs[0] === 'soccer' && SOCCER_LG[segs[1]]) segs.splice(1, 1);
  const tool = (segs.length === 2 || (segs[1] === 'yards' && segs.length === 3)) && title.includes(' · ') ? title.split(' · ')[0] : null;   // a tool page, not a replay or player link
  const rows = sport ? [['Sport', sport], ...(tool ? [['Tool', tool]] : [])] : [['Sports', 'MLB · NFL · NHL · NBA · Soccer']];
  return rows.map(([l, v], i) => `<meta name="twitter:label${i + 1}" content="${esc(l)}">\n<meta name="twitter:data${i + 1}" content="${esc(v)}">`).join('\n');
}

/** A tool page's live board card (edge-functions/og.js); null keeps the page's own static card. */
function cardFor(pathname, title, desc) {
  const segs = (pathname || '/').split('/').filter(Boolean), lg = segs[0] === 'soccer' && SOCCER_LG[segs[1]] ? segs.splice(1, 1)[0] : null;     // a league link's tool is its next part
  const sub = segs[0] === 'nfl' && segs[1] === 'yards' && segs.length === 3 && ['pass', 'rush', 'rec', 'rr'].includes(segs[2]);   // /nfl/yards/<market>
  if (segs[0] === 'mlb' && segs.length === 3 && segs[2] !== 'results' && ['hits', 'runs', 'starters', 'pitcherks', 'pitcherwalks'].includes(segs[1])) segs.splice(1, 2, `${segs[1]}-${segs[2]}`);      // /mlb/hits/doubles
  if (!(segs.length === 2 || sub) || !SPORT[segs[0]] || !/^[a-z-]+$/.test(segs[1])) return null;
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });   // a new URL each day, so crawlers re-fetch
  const q = new URLSearchParams({ d: day, t: title.split(' · ')[0], s: desc });
  return `${SITE}/og/${segs[0]}/${sub ? `yards-${segs[2]}` : (lg ? lg + '-' : '') + segs[1]}.png?${q}`;
}

function inject(html, title, desc, url, pathname = '/') {
  const t = esc(title), d = esc(desc), u = esc(url);
  const card = cardFor(pathname, title, desc);
  if (card) {
    const c = esc(card), alt = esc(`${title.split(' · ')[0]} — the board right now, from ${title.split(' · ').slice(-1)[0]}`);
    html = html
      .replace(/(<meta property="og:image" content=")[^"]*(")/, `$1${c}$2`)
      .replace(/(<meta property="og:image:secure_url" content=")[^"]*(")/, `$1${c}$2`)
      .replace(/(<meta name="twitter:image" content=")[^"]*(")/, `$1${c}$2`)
      .replace(/(<meta property="og:image:alt" content=")[^"]*(")/, `$1${alt}$2`)
      .replace(/(<meta name="twitter:image:alt" content=")[^"]*(")/, `$1${alt}$2`);
  }
  return html
    .replace(/<meta name="twitter:(label|data)\d"[^>]*>\s*/g, '')
    .replace('</head>', `${labels(pathname, title)}\n</head>`)
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${t}</title>`)
    .replace(/(<meta name="description" content=")[\s\S]*?("\s*\/?>)/, `$1${d}$2`)
    .replace(/(<meta property="og:title" content=")[\s\S]*?("\s*\/?>)/, `$1${t}$2`)
    .replace(/(<meta property="og:description" content=")[\s\S]*?("\s*\/?>)/, `$1${d}$2`)
    .replace(/(<meta property="og:url" content=")[\s\S]*?("\s*\/?>)/, `$1${u}$2`)
    .replace(/(<meta name="twitter:title" content=")[\s\S]*?("\s*\/?>)/, `$1${t}$2`)
    .replace(/(<meta name="twitter:description" content=")[\s\S]*?("\s*\/?>)/, `$1${d}$2`);
}

export default async (request, context) => {
  const res = await context.next();
  try {
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('text/html')) return res; // only touch HTML documents
    if (res.status === 404) return res;         // keep the 404 page's own title
    const url = new URL(request.url);
    const m = (await replayMeta(url.pathname, request.url).catch(() => null))
      || (await playerMeta(url.pathname, request.url).catch(() => null)) || metaFor(url.pathname);
    const html = await res.text();
    const out = inject(html, m.title, m.desc, SITE + url.pathname, url.pathname);
    const headers = new Headers(res.headers);
    headers.delete('content-length');   // body length changed
    headers.delete('content-encoding'); // we return plain text; let the CDN re-encode
    return new Response(out, { status: res.status, headers });
  } catch (_e) {
    return res; // any failure → serve the page untouched
  }
};

export const config = {
  path: '/*',
  // Skip assets/data so the function only runs on HTML navigations.
  excludedPath: ['/data.json', '/matchup-cards.json', '/sw.js', '/manifest.webmanifest', '/icons/*', '/*.json', '/*.js', '/*.css', '/*.png', '/*.svg', '/*.ico', '/*.webmanifest'],
};
