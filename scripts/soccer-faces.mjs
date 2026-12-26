// Ron's Goal Tool: player photos (soccer/faces.json). ESPN has a headshot for about 1 European player in 20, so most of the
// board was initials. UEFA lists every player its clubs and national teams have registered, with a birth date and a photo;
// the Premier League has its own for the rest of England. A player is matched on his exact birth date AND his name: two
// players share a birthday often enough that a first name alone once put Eliáš Piták's face on Kauã Elias.
//   node scripts/soccer-faces.mjs           refresh when the file is a week old (build-soccer.yml runs this every build)
//   node scripts/soccer-faces.mjs --force   now
// { made, season, u: { espnId: "<comp>/<season>/<uefa id>" }, p: { espnId: premier league code } }: the page builds the links.
import fs from 'node:fs';
import { get, pool, etDate } from './soccer-api.js';
import { LEAGUES, LIVE, siteOf } from './soccer-leagues.js';

const OUT = new URL('../soccer/faces.json', import.meta.url), today = etDate();
const old = (() => { try { return JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) { return null; } })();
if (old && !process.argv.includes('--force') && Date.parse(today) - Date.parse(old.made) < 7 * 864e5) { console.log(`Faces: ${old.made} is recent enough`); process.exit(0); }

const [Y, M] = today.split('-').map(Number), season = M >= 7 ? Y + 1 : Y;       // UEFA names a season by the year it ends
const COMPS = [1, 14, 2019, 3, 2014, 17, 13, 2008];                             // the three club cups, then national teams (Euro, Nations League, qualifiers, U21)
export const link = (k) => { const [c, y, id] = k.split('/'); return `https://img.uefa.com/imgml/TP/players/${c}/${y}/324x324/${id}.jpg`; };

// ── names ──
const LAT = { ø: 'o', ł: 'l', đ: 'd', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe', ð: 'd', þ: 'th' };
const toks = (s) => String(s || '').toLowerCase().replace(/[øłđıßæœðþ]/g, c => LAT[c]).normalize('NFD').replace(/[̀-ͯ'’`]/g, '').replace(/[^a-z ]/g, ' ').split(/\s+/).filter(x => x.length > 1);
function near(a, b) {                                                           // 1 = the same letters, by edit distance
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] !== b[j - 1])); p = t; } }
  return 1 - d[b.length] / Math.max(a.length, b.length, 1);
}
export function sameMan(a, b) {
  const A = toks(a), B = toks(b); if (!A.length || !B.length) return false;
  const both = A.filter(x => B.includes(x)).length;
  if (both >= 2 || (both && (A.length === 1 || B.length === 1)) || A.at(-1) === B.at(-1)) return true;
  if (near(A.join(''), B.join('')) >= 0.75) return true;
  return near([...A].sort().join(''), [...B].sort().join('')) >= 0.9 || [...A.join('')].sort().join('') === [...B.join('')].sort().join('');      // Hwang Hee-Chan, Heechan Hwang
}

// ── who we need: every squad ──
const men = new Map();
for (const k of LIVE.filter(k => k !== 'mls')) {                                // MLS: ESPN has most of them, UEFA none
  const S = siteOf(LEAGUES[k].espn), T = (await get(`${S}/teams`)).sports[0].leagues[0].teams.map(x => x.team);
  await pool(T, 6, async t => { try { for (const a of (await get(`${S}/teams/${t.id}/roster`)).athletes || []) men.set(a.id, { id: a.id, n: a.displayName, b: a.dateOfBirth?.slice(0, 10), epl: k === 'epl' || men.get(a.id)?.epl }); } catch (e) { console.warn(`  squad ${t.displayName}: ${e.message}`); } });
}
// ── UEFA's players, each with every season's photo ──
const uefa = new Map(); let pages = 0;
await pool(COMPS.flatMap(c => Array.from({ length: 7 }, (_, i) => [c, season - i])), 3, async ([c, y]) => {
  for (let off = 0; ; off += 500) {
    let r; try { r = await get(`https://comp.uefa.com/v2/players?competitionId=${c}&seasonYear=${y}&offset=${off}&limit=500`, 3); } catch (e) { break; }
    pages++;
    for (const p of r) { if (!p.birthDate) continue; const o = uefa.get(p.id) || { n: [p.internationalName, p.translations?.name?.EN], b: p.birthDate, im: [] }; if (p.imageUrl) o.im.push(`${c}/${y}/${p.id}`); uefa.set(p.id, o); }
    if (r.length < 500) break;
  }
});
const born = Map.groupBy ? Map.groupBy(uefa.values(), p => p.b) : [...uefa.values()].reduce((m, p) => (m.set(p.b, [...(m.get(p.b) || []), p]), m), new Map());
const live = async (u) => { try { const r = await fetch(u, { method: 'HEAD' }); return r.ok && +r.headers.get('content-length') > 4000; } catch (e) { return false; } };     // UEFA links photos it doesn't have (404), and some are a blank
const out = { made: today, season, u: {}, p: {} };
await pool([...men.values()].filter(m => m.b), 10, async m => {
  const hits = (born.get(m.b) || []).filter(p => p.n.some(n => sameMan(m.n, n)));
  const im = hits.flatMap(p => p.im).sort((a, b) => +b.split('/')[1] - +a.split('/')[1] || COMPS.indexOf(+a.split('/')[0]) - COMPS.indexOf(+b.split('/')[0]));
  const was = old?.u[m.id]; if (was && im[0] === was) { out.u[m.id] = was; return; }
  for (const k of [...new Set(im)]) if (await live(link(k))) { out.u[m.id] = k; return; }
});
// ── the Premier League's own, for its players UEFA has no photo of ──
try {
  const E = (await get('https://fantasy.premierleague.com/api/bootstrap-static/', 3)).elements;
  await pool([...men.values()].filter(m => m.epl && m.b && !out.u[m.id]), 6, async m => {
    const e = E.find(e => e.birth_date === m.b && [`${e.first_name} ${e.second_name}`, e.web_name].some(n => sameMan(m.n, n)));
    if (e && await live(`https://resources.premierleague.com/premierleague25/photos/players/110x140/${e.code}.png`)) out.p[m.id] = e.code;
  });
} catch (e) { console.warn(`  Premier League photos: ${e.message}`); }
// a bad day at UEFA keeps last week's file
const n = Object.keys(out.u).length, had = Object.keys(old?.u || {}).length;
if (n < 500 || n < had * 0.8) { console.error(`Faces: only ${n} found (${had} before, ${pages} pages read), keeping the old file`); process.exit(old ? 0 : 1); }
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(`Faces: ${n} from UEFA, ${Object.keys(out.p).length} from the Premier League, of ${men.size} players`);
