// The chances each player made (scripts/soccer-state.js chancesOf), for every final in the research cache: ESPN's play-by-play,
// one summary a game, kept in research/.cache/soccer/<league>/chances.json. Resumable; a game that fails is tried again next run.
//   node research/soccer_chances.mjs epl [season ...]
import fs from 'node:fs';
import { chancesOf } from '../scripts/soccer-state.js';
import { pool } from '../scripts/soccer-api.js';
const LG = process.argv[2] || 'mls', only = process.argv.slice(3), DIR = new URL(LG === 'mls' ? './.cache/soccer/' : `./.cache/soccer/${LG}/`, import.meta.url), OUT = new URL('chances.json', DIR);
const files = fs.readdirSync(DIR).filter(f => /^games-\d{4}\.json$/.test(f) && (!only.length || only.includes(f.slice(6, 10))));
const games = files.flatMap(f => Object.values(JSON.parse(fs.readFileSync(new URL(f, DIR), 'utf8')).games));
const H = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
const save = () => fs.writeFileSync(OUT, JSON.stringify(H));
// games with no player shots at all have no play-by-play either
const todo = games.filter(g => !(g.id in H) && g.players.some(p => p.sh > 0)); let n = 0, bad = 0; const t0 = Date.now();
await pool(todo, 12, async (g) => {
  try {
    const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${g.id}`, { signal: AbortSignal.timeout(20e3) }); if (!r.ok) throw new Error(r.status);
    const c = chancesOf(await r.json()); H[g.id] = c && { n: c.shots, p: Object.fromEntries(Object.entries(c).map(([k, o]) => [k, [o.six, o.mid, o.side, o.out, o.dead]])) };
  } catch (e) { bad++; }
  if (++n % 250 === 0) { save(); console.log(LG, n, '/', todo.length, 'failed', bad, Math.round((Date.now() - t0) / 1000) + 's'); }
});
save();
let box = 0, got = 0, none = 0; for (const g of games) { const h = H[g.id]; if (h === undefined) continue; if (!h) { none++; continue; } box += g.players.reduce((a, p) => a + p.sh, 0); got += h.n; }
console.log(`${LG}: ${Object.keys(H).length} of ${games.length} games, ${none} with no play-by-play, ${bad} failed; ${got} of the box score's ${box} shots read (${(got / box * 100).toFixed(1)}%)`);
