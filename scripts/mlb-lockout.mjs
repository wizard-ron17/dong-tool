// The MLB lockout, for the home page: when the markets think baseball comes back, and whether MLB's player photos are up (mlb/lockout.json).
// Kalshi: first game of 2027 before a date, and a new labor deal before a date. Public prices, no key. `node scripts/mlb-lockout.mjs`, every 3 hours in mlb-lockout.yml.
// { built, photos: false while MLB serves everyone the same picture, over: a deal is done, start: [[date it's played BY, chance, bid, ask]], deal: [[...]], opening: MLB's own calendar }
import fs from 'node:fs'; import crypto from 'node:crypto';
const OUT = new URL('../mlb/lockout.json', import.meta.url), old = (() => { try { return JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) { return null; } })(), get = async (u) => { for (let i = 0; ; i++) { try { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(r.status); return r; } catch (e) { if (i > 2) throw new Error(`${u}: ${e.message}`); await new Promise((x) => setTimeout(x, 2000 * (i + 1))); } } };
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'], dayBefore = (d) => new Date(Date.parse(d) - 864e5).toISOString().slice(0, 10), r3 = (x) => Math.round(x * 1000) / 1000;
/** Chances by date can only rise. Each is the middle of its bid and ask; where neighbours disagree they're averaged, tighter prices counting more. */
export function rising(L) { const B = []; for (const x of L) { B.push({ p: x[1], w: 1 / (x[3] - x[2] + 0.02), n: 1 }); while (B.length > 1 && B.at(-2).p > B.at(-1).p) { const b = B.pop(), a = B.pop(), w = a.w + b.w; B.push({ p: (a.p * a.w + b.p * b.w) / w, w, n: a.n + b.n }); } } const P = B.flatMap((b) => Array(b.n).fill(b.p)); return L.map((x, i) => [x[0], r3(P[i]), x[2], x[3]]); }
async function series(t, words) {
  const J = await (await get(`https://api.elections.kalshi.com/trade-api/v2/markets?series_ticker=${t}&limit=200`)).json(), L = []; let done = false;
  for (const m of J.markets || []) {
    const k = /-(\d\d)([A-Z]{3})(\d\d)$/.exec(m.ticker), q = k && `20${k[1]}-${String(MON.indexOf(k[2]) + 1).padStart(2, '0')}-${k[3]}`; if (!q || !words.test(m.title) || !/2027/.test(m.title)) continue; if (m.result === 'yes') done = true; if (m.status !== 'active') continue;
    const b = +m.yes_bid_dollars, a = +m.yes_ask_dollars; if (!(a > 0) || a - b > 0.25) continue; L.push([dayBefore(q), (a + b) / 2, b, a]);      // "before May 1" = by April 30
  } return { L: rising(L.sort((x, y) => x[0] < y[0] ? -1 : 1)), done };
}
if (old?.over && old.photos && old.opening < new Date().toISOString().slice(0, 10)) { console.log('Lockout: over, photos back, season started'); process.exit(0); }
const note = [], safe = async (n, f, d) => { try { return await f(); } catch (e) { note.push(`${n}: ${e.message}`); return d; } };
const photos = await safe('photos', async () => { const h = await Promise.all([656941, 592450, 660271].map(async (p) => crypto.createHash('md5').update(Buffer.from(await (await get(`https://img.mlbstatic.com/mlb-photos/image/upload/w_213,q_auto:best/v1/people/${p}/headshot/67/current`)).arrayBuffer())).digest('hex'))); return new Set(h).size === 3; }, old?.photos ?? true);      // Schwarber, Judge, Ohtani: three different pictures, or one generic one
const S = await safe('start', () => series('KXMLBOPENINGDAY', /first regular season game/i), null), D = await safe('deal', () => series('KXMLBCBA', /agree to a new CBA/i), null);
const cal = await safe('calendar', async () => (await (await get('https://statsapi.mlb.com/api/v1/seasons/2027?sportId=1')).json()).seasons[0].regularSeasonStartDate, old?.opening ?? null);      // MLB moves this when the season moves
if (!S && !D) { console.error('Lockout: no market could be read, kept the last file\n  ' + note.join('\n  ')); process.exit(1); }
const out = { photos, over: !!(D?.done || old?.over), start: S ? S.L : old?.start || [], deal: D ? D.L : old?.deal || [], opening: cal }, same = old && JSON.stringify({ ...old, built: 0 }) === JSON.stringify({ built: 0, ...out });
if (same && Date.now() - Date.parse(old.built) < 6 * 36e5) console.log('Lockout: nothing moved'); else fs.writeFileSync(OUT, JSON.stringify({ built: new Date().toISOString(), ...out })); console.log(JSON.stringify(out), note.join(' | '));
