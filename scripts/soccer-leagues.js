// Ron's Goal Tool: the leagues it covers. One line per league; everything else
// (build, research, page) reads this. `espn` is ESPN's league slug, `fd` the
// football-data.co.uk code whose closing odds train the model (Europe only:
// ESPN's stored odds for old European games were taken in play), `from` the
// first season crawled for research. MLS plays a calendar year, Europe's
// leagues August to May, so a season is named by the year it starts.
export const LEAGUES = {
  mls: { key: 'mls', espn: 'usa.1', name: 'MLS', from: 2022, crossYear: false },
  epl: { key: 'epl', espn: 'eng.1', name: 'Premier League', from: 2021, crossYear: true, fd: 'E0' },
  laliga: { key: 'laliga', espn: 'esp.1', name: 'La Liga', from: 2021, crossYear: true, fd: 'SP1' },
  seriea: { key: 'seriea', espn: 'ita.1', name: 'Serie A', from: 2021, crossYear: true, fd: 'I1' },
  bundesliga: { key: 'bundesliga', espn: 'ger.1', name: 'Bundesliga', from: 2021, crossYear: true, fd: 'D1' },
  ligue1: { key: 'ligue1', espn: 'fra.1', name: 'Ligue 1', from: 2021, crossYear: true, fd: 'F1' },
  // a cup: its players' form is mostly in their home leagues, so its history is every club's games in every competition
  // (soccer-cup.js). Its lines are ESPN's own (football-data carries no cups), and its next round can be a month away.
  ucl: { key: 'ucl', espn: 'uefa.champions', name: 'Champions League', from: 2021, crossYear: true, cup: true, ahead: 30 },
  uel: { key: 'uel', espn: 'uefa.europa', name: 'Europa League', from: 2021, crossYear: true, cup: true, ahead: 30 },
};
export const siteOf = (espn) => `https://site.api.espn.com/apis/site/v2/sports/soccer/${espn}`;
export const site2Of = (espn) => `https://site.api.espn.com/apis/v2/sports/soccer/${espn}`;
/** The season a day belongs to, by the year it started. */
export const seasonOf = (L, ymd) => { const [y, m] = ymd.split('-').map(Number); return L.crossYear && m < 7 ? y - 1 : y; };
/** A day in the middle of a season, whose scoreboard carries that season's calendar. */
export const midSeason = (L, yr) => (L.crossYear ? `${yr}1015` : `${yr}0510`);
/** The leagues the site carries today (a model fitted and a board to show), in switcher order. */
export const LIVE = ['epl', 'ucl', 'uel', 'laliga', 'seriea', 'bundesliga', 'ligue1', 'mls'];
/** A league's file: soccer/data.json for MLS (it came first), soccer/epl-data.json for the rest. */
export const fileOf = (L, name) => `soccer/${L.key === 'mls' ? '' : L.key + '-'}${name}`;
