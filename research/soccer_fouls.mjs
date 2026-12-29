// Fouls each player gave away and won, for every final in the research cache (12/29, player cards): ESPN's box score has them,
// research/soccer_fetch.mjs didn't keep them. One file for all eight leagues, by game: research/.cache/soccer/fouls.json,
// { game: { player: [committed, won] } }; null = ESPN has no fouls for that game. Resumable; a game that fails is tried again next run.
//   node research/soccer_fouls.mjs
import fs from 'node:fs';
import { LEAGUES } from '../scripts/soccer-leagues.js';
import { foulsOf } from '../scripts/soccer-state.js';
import { pool } from '../scripts/soccer-api.js';
const ROOT = new URL('./.cache/soccer/', import.meta.url), OUT = new URL('fouls.json', ROOT), H = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
const ids = new Map();
for (const k of Object.keys(LEAGUES)) { const D = new URL(k === 'mls' ? './' : `./${k}/`, ROOT); if (!fs.existsSync(D)) continue;
  for (const f of fs.readdirSync(D).filter(f => /^games-\d{4}\.json$/.test(f))) for (const g of Object.values(JSON.parse(fs.readFileSync(new URL(f, D), 'utf8')).games)) if (g.players?.length) ids.set(g.id, g.date); }
const todo = [...ids].filter(([id]) => !(id in H)).sort((a, b) => b[1].localeCompare(a[1])).map(x => x[0]), t0 = Date.now(); let n = 0, bad = 0;
const save = () => { fs.writeFileSync(new URL('fouls.tmp', ROOT), JSON.stringify(H)); fs.renameSync(new URL('fouls.tmp', ROOT), OUT); };
console.log(`${ids.size} games, ${todo.length} to read`);
await pool(todo, 14, async (id) => {
  try { const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${id}`, { signal: AbortSignal.timeout(20e3) }); if (!r.ok) throw new Error(r.status); H[id] = foulsOf(await r.json()); } catch (e) { bad++; }
  if (++n % 1000 === 0) { save(); console.log(n, '/', todo.length, 'failed', bad, Math.round((Date.now() - t0) / 1000) + 's'); }
});
save(); console.log(`done: ${Object.values(H).filter(Boolean).length} of ${ids.size} games with fouls, ${bad} failed, ${Math.round((Date.now() - t0) / 1000)}s`);
