// What the last regular-season week meant to each club (1 = seed already set, 2 = out), for research/nfl_score.py: node research/nfl_score_stakes.mjs games.csv out.json
import fs from 'node:fs';
import { games } from './nfl_futures.mjs';
import { Tally, stakes, rng, TEAMS } from '../scripts/nfl-season.js';
const G = games(process.argv[2]), out = {};
for (let s = 2015; s <= Math.max(...G.map((g) => g.s)); s++) {
  const l = s >= 2021 ? 18 : 17, A = G.filter((g) => g.s === s && g.t === 'REG'), T = new Tally(); if (A.some((g) => g.w < l && g.hs == null)) continue;
  for (const g of A) if (g.w < l) T.add(g.h, g.a, g.hs, g.as);
  stakes(T, A.filter((g) => g.w === l), s >= 2020 ? 7 : 6, rng(s), 50).forEach((x, c) => { if (x) out[`${s}|${TEAMS[c]}`] = x; });
}
fs.writeFileSync(process.argv[3], JSON.stringify(out)); console.log(Object.keys(out).length, 'clubs with nothing to play for');
