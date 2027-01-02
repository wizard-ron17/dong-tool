// Every squad's dates of birth, for research/soccer_fun.py: node research/soccer_dob.mjs -> research/.cache/soccer/dob.json. Adds to what's there, so men who leave stay.
import fs from 'node:fs'; import { get, pool } from '../scripts/soccer-api.js'; import { LEAGUES, LIVE, siteOf } from '../scripts/soccer-leagues.js';
const F = new URL('./.cache/soccer/dob.json', import.meta.url), out = fs.existsSync(F) ? JSON.parse(fs.readFileSync(F)) : {}; let bad = 0;
for (const k of LIVE) { const S = siteOf(LEAGUES[k].espn), T = (await get(`${S}/teams`)).sports[0].leagues[0].teams.map(x => x.team);
  await pool(T, 6, async (t) => { try { for (const a of (await get(`${S}/teams/${t.id}/roster`)).athletes || []) if (a.dateOfBirth) out[a.id] = a.dateOfBirth.slice(0, 10); } catch (e) { bad++; } }); }
fs.writeFileSync(F, JSON.stringify(out)); console.log(Object.keys(out).length, 'men', bad, 'squads not read');
