// Ron's Dong Tool: ESPN's photo of every MLB player (mlb/faces.json). During the lockout MLB swapped every headshot it serves for one generic picture
// (12/2026), so the page shows ESPN's until MLB's are back (mlb/lockout.json's `photos`, checked by mlb-lockout.mjs). A player is matched on his birth date AND name.
//   node scripts/mlb-faces.mjs           refresh when the file is a week old
//   node scripts/mlb-faces.mjs --force   now
// { made, f: { mlbId: espnId } }, only men whose ESPN photo is really there.
import fs from 'node:fs';
const OUT = new URL('../mlb/faces.json', import.meta.url), today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const old = (() => { try { return JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) { return null; } })(); if (old && !process.argv.includes('--force') && Date.parse(today) - Date.parse(old.made) < 7 * 864e5) { console.log(`Faces: ${old.made} is recent enough`); process.exit(0); }
async function get(u) { for (let i = 0; ; i++) { try { const r = await fetch(u, { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error(r.status); return await r.json(); } catch (e) { if (i > 3) throw new Error(`${u}: ${e.message}`); await wait(1500 * (i + 1)); } } }
async function pool(L, n, f) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < L.length) await f(L[i++]); })); }
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, '').replace(/[^a-z]/g, ''), last = (s) => norm(String(s || '').replace(/\s+(jr|sr|ii|iii|iv)\.?$/i, '').split(' ').at(-1));
const Y = +today.slice(0, 4), ours = new Map(); for (const y of [Y, Y - 1, Y - 2]) for (const p of (await get(`https://statsapi.mlb.com/api/v1/sports/1/players?season=${y}`)).people || []) if (!ours.has(p.id)) ours.set(p.id, p);
const E = new Map(), first = await get('https://sports.core.api.espn.com/v3/sports/baseball/mlb/athletes?limit=1000&page=1'), pages = [first]; await pool(Array.from({ length: first.pageCount - 1 }, (_, i) => i + 2), 4, async (p) => { pages.push(await get(`https://sports.core.api.espn.com/v3/sports/baseball/mlb/athletes?limit=1000&page=${p}`)); });
for (const a of pages.flatMap((p) => p.items || [])) { const d = (a.dateOfBirth || '').slice(0, 10); if (!d) continue; if (!E.has(d)) E.set(d, []); E.get(d).push(a); }
/** Only a 404 means no photo; anything else is tried again, then fails the run (the last file stays). */
async function there(e) { for (let i = 0; ; i++) { try { const r = await fetch(`https://a.espncdn.com/i/headshots/mlb/players/full/${e}.png`, { method: 'HEAD', signal: AbortSignal.timeout(20000) }); if (r.ok) return true; if (r.status === 404) return false; throw new Error(r.status); } catch (x) { if (i > 3) throw new Error(`photo ${e}: ${x.message}`); await wait(1000 * (i + 1)); } } }
const f = {}, none = []; let n = 0;
for (const [id, p] of ours) {
  const C = E.get(p.birthDate) || [], names = [p.fullName, p.nameFirstLast, `${p.useName || ''} ${p.useLastName || p.lastName || ''}`, `${p.firstName || ''} ${p.lastName || ''}`].map(norm), full = (a) => a.fullName || a.displayName || `${a.firstName || ''} ${a.lastName || ''}`, init = norm(p.useName || p.firstName)[0];
  let m = C.filter((a) => names.includes(norm(full(a)))); if (!m.length) m = C.filter((a) => last(full(a)) === last(p.fullName) && norm(full(a))[0] === init); if (m.length > 1) { const act = m.filter((a) => a.active); if (act.length) m = act; }
  if (m.length) f[id] = m.map((a) => +a.id); else none.push(p.fullName);
}
await pool(Object.keys(f), 8, async (id) => { const C = f[id]; delete f[id]; for (const e of C) { if (await there(e)) { f[id] = e; return; } } n++; });
const got = Object.keys(f).length; console.log(`Faces: ${ours.size} players, ${got} with an ESPN photo, ${n} matched without one, ${none.length} not matched (${none.slice(0, 8).join(', ')})`);
if (got < 800 || (old && got < 0.9 * Object.keys(old.f).length)) { console.error('Faces: too few, kept the last file'); process.exit(old ? 0 : 1); }
fs.writeFileSync(OUT, JSON.stringify({ made: today, f }));
