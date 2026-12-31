// The Schedule card's hockey maths (score.js rink) against the model's (scripts/nhl-score.js chances), and invert() there and back.
//   node research/nhl_score_parity.mjs
import fs from 'node:fs'; import { chances, invert, MODEL } from '../scripts/nhl-score.js';
const src = fs.readFileSync(new URL('../score.js', import.meta.url), 'utf8'), at = src.indexOf('function rink('), end = src.indexOf('\n  }\n', at) + 4, rink = new Function(`${src.slice(at, end)}; return rink;`)();
const M = MODEL || { tie: [1.2, 1, 1], ot: 0.1, w: 0.1 }; let worst = 0, back = 0, n = 0;
for (let h = 1.6; h < 4.7; h += 0.3) for (let a = 1.6; a < 4.7; a += 0.3) {
  const x = rink(h, a, M), y = chances(h, a, M); n++;
  for (const k of ['h', 'a', 'win', 'tie', 'h15', 'a15']) worst = Math.max(worst, Math.abs(x[k] - y[k])); y.tot.forEach((v, i) => { worst = Math.max(worst, Math.abs(v - x.tot[i])); });
  const rung = [5.5, 6.5, 7.5].map((L) => [L, y.tot.reduce((s, v, i) => s + (i > L ? v : 0), 0), 5]), m = invert(y.win, rung, M); back = Math.max(back, Math.abs(m.lh - h), Math.abs(m.la - a));
}
console.log(`${n} games: page against model, worst gap ${worst.toExponential(1)}; market's price back to goals, worst gap ${back.toFixed(4)}`); if (worst > 1e-12 || back > 0.02) process.exit(1);
