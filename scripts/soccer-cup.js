// Ron's Goal Tool: a cup's history (the Champions League, the Europa League). A club plays its cup a dozen times a season and its league
// thirty-odd, so a player's minutes and shooting are read off every competition his club plays, not the cup alone.
// ESPN lists one club's games across all of them. Clubs are filed by ESPN's club id: leagues share abbreviations.
// Shared by the build and the research crawl (research/soccer_cup_fetch.mjs), so both see the same history.
import { get, pool, etDate } from './soccer-api.js';

const ALL = 'https://site.api.espn.com/apis/site/v2/sports/soccer/all';
const SKIP = /friendly|all-star/;                 // preseason minutes say nothing about who plays
export const clubKey = (t) => t?.id;

/** Every final the clubs played in these seasons: { id, date, start, slug (the competition), home, away (club ids) }, in order. */
export async function clubFinals(ids, seasons) {
  const lost = [], got = new Map();
  await pool(ids.flatMap(id => seasons.map(y => [id, y])), 6, async ([id, y]) => {
    try {
      for (const e of (await get(`${ALL}/teams/${id}/schedule?season=${y}`)).events || []) {
        const c = e.competitions?.[0], st = c?.status?.type, slug = e.league?.slug || '';
        if (st?.state !== 'post' || st.completed === false || SKIP.test(slug)) continue;
        const side = Object.fromEntries(c.competitors.map(x => [x.homeAway, x.team?.id]));
        got.set(e.id, { id: e.id, date: etDate(new Date(e.date)), start: e.date, slug, home: side.home, away: side.away });
      }
    } catch (e) { if (!/^Error: 404/.test(String(e))) lost.push(`${id}/${y}`); }
  });
  if (lost.length) console.warn(`  club schedules not read: ${lost.join(', ')}`);
  return [...got.values()].sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
}
export const cupSummary = (id) => get(`${ALL}/summary?event=${id}`);
