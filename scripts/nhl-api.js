// Shared NHL API helper. Two hosts, both free and unauthenticated:
//   api-web.nhle.com  — schedule, scores, standings (the "web" feed the site uses)
//   api.nhle.com/stats/rest — the stats warehouse (skater/goalie summaries)
// api-web answers 307 to the same path, so every fetch has to follow redirects
// (Node's fetch does by default; curl needs -L and python's urllib needs a UA).
import { renameApi } from './same-name.js';
const WEB = 'https://api-web.nhle.com/v1';
const REST = 'https://api.nhle.com/stats/rest/en';

// The league limits how many requests it takes in a minute (since 12/31, GitHub's builds too): a 429 names its wait in Retry-After, 20 to 60 seconds.
// The builds ask for many things at once, so each host has ONE line: requests leave it GAP ms apart, a 429 holds everybody for the time it asked, and
// that hold counts once however many requests ran into it. After PATIENCE of holds in a run, a 429 fails like any other error.
const GAP = 120, PATIENCE = 15 * 60e3, HOSTS = {};
const nap = (ms) => new Promise(res => setTimeout(res, ms));
async function turn(H) {
  for (;;) {
    const at = Math.max(H.next, H.until), now = Date.now();
    if (at <= now) { H.next = now + GAP; return; }
    if (H.until > now) { await nap(H.until - now + 5); continue; }   // everyone wakes together and lines up again
    H.next += GAP; await nap(at - now);
    if (H.until <= Date.now()) return;
  }
}
function hold(H, r, sent) {
  if (sent < H.until) return true;                                    // it left before the hold began: the same 429, already counted
  const ms = Math.min(120, Math.max(1, +r.headers.get('retry-after') || 20)) * 1000 + 1000;
  if (H.held + ms > PATIENCE) return false;
  H.held += ms; H.until = Date.now() + ms; console.log(`  the league asked for a ${ms / 1000 - 1}s wait`); return true;
}
async function getJson(url, tries = 3) {
  const H = HOSTS[new URL(url).host] ||= { next: 0, until: 0, held: 0 };
  for (let i = 1; i <= tries; i++) {
    try {
      await turn(H); const sent = Date.now(), r = await fetch(url);
      if (r.status === 429 && hold(H, r, sent)) { await r.body?.cancel(); i--; continue; }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return renameApi(await r.json());
    } catch (e) {
      if (i === tries) throw new Error(`${url} failed after ${tries}: ${e.message}`);
      await nap(400 * i);
    }
  }
}

export const web  = (path) => getJson(WEB + path);
// cayenneExp is a query language, not an identifier — its spaces, quotes and
// >= operators have to be percent-encoded or the warehouse answers 400.
export const rest = (path) => getJson(REST + path.replace(/ /g, '%20'));

// The stats warehouse caps `limit` at 100 rows no matter what you ask for, and
// refuses start >= 10000. Leader boards only ever want the top few hundred, so
// page until we have `want` rows or the well runs dry. Pass want=Infinity for
// the whole table (a season of skaters is ~940 rows, ten requests).
//
// `sort` must name fields the REPORT actually carries: /skater/timeonice has no
// `points` column and answers 400 rather than ignoring it.
//
// Since 12/17/2026 (between 06:20 and 13:35 UTC) the warehouse answers only
// requests shaped like nhl.com's own stats pages, and 400s anything else with
// "Unsupported request (SEASON | CANONICAL_ORDER | GAME_DATE | PARAM |
// MISSING_RANGE)". Probed by hand that day; what it takes:
//   - params exactly isAggregate=false&isGame=…&sort=…&start=…&limit=…&cayenneExp=…
//     (a sort is required; any sort the report carries is fine; limit=100 is fine)
//   - the filter's terms in sorted order: gameTypeId=2 and seasonId<=X and seasonId>=X
//   - a season as that range, never seasonId=X (SEASON, any season)
//   - a date as gameDate<="d 23:59:59" and gameDate>="d" with isGame=true (one row
//     per player-game; isGame=false answers MISSING_RANGE)
// Callers keep writing filters the old way; canonExp() and restPaged() reshape them.
export function canonExp(exp) {
  const terms = exp.split(/\s+and\s+/i).map(t => t.trim()).filter(Boolean).flatMap(t => {
    let m = t.match(/^seasonId=(\d+)$/);
    if (m) return [`seasonId<=${m[1]}`, `seasonId>=${m[1]}`];
    m = t.match(/^gameDate<="(\d{4}-\d{2}-\d{2})"$/);
    if (m) return [`gameDate<="${m[1]} 23:59:59"`];
    return [t];
  });
  return terms.sort().join(' and ');   // '<' sorts before '>', so <= then >=, as nhl.com sends
}

export function restUrl(path, sort, start, limit = 100) {
  const m = path.match(/^(\/[\w/]+)\?cayenneExp=(.+)$/);
  if (!m) throw new Error(`restPaged ${path}: expected /report?cayenneExp=… and nothing else`);
  if (!sort) throw new Error(`restPaged ${path}: the stats API now refuses a request without a sort`);
  const exp = canonExp(m[2]);
  const isGame = /\bgameDate\b/.test(exp);
  const enc = (s) => encodeURIComponent(s).replace(/%3D/g, '=');
  return `${REST}${m[1]}?isAggregate=false&isGame=${isGame}&sort=${encodeURIComponent(JSON.stringify(sort))}`
    + `&start=${start}&limit=${limit}&cayenneExp=${enc(exp)}`;
}

export async function restPaged(path, want, sort) {
  const out = [];
  for (let start = 0; start < want && start < 10000; start += 100) {
    const j = await getJson(restUrl(path, sort, start));
    const rows = j?.data || [];
    // Per-game rows (isGame=true) name the club teamAbbrev; season rows teamAbbrevs.
    for (const r of rows) if (r.teamAbbrevs == null && r.teamAbbrev != null) r.teamAbbrevs = r.teamAbbrev;
    out.push(...rows);
    if (rows.length < 100) break;
  }
  return out.slice(0, want);
}

// yyyy-mm-dd in a fixed zone. The NHL's day boundary is US Eastern: a 10pm PT
// game belongs to the Eastern date its puck dropped on, which is how every
// endpoint keys its dates.
export function etDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
export function shiftDate(ymd, days) {
  const d = new Date(ymd + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
