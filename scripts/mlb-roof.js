// The chance a moving roof is shut tonight, from the forecast: each park shuts for cold, for heat and for rain at its own points (research/mlb_roof.py, graded on seasons it hadn't seen: right 9 times in 10).
import fs from 'node:fs'; const Q = JSON.parse(fs.readFileSync(new URL('../research/mlb_roof.json', import.meta.url), 'utf8'));
/** venue id, mean temperature over the first three hours (F), rain from three hours before first pitch to three after (inches). null = a park we have no rule for */
export function shut(id, temp, rain) { const q = Q[id]; if (!q || temp == null) return null; return 1 / (1 + Math.exp(-(q[0] + q[1] * Math.max(0, q[2] - temp) / 5 + q[3] * Math.max(0, temp - q[4]) / 5 + q[5] * (rain > 0.01 ? 1 : 0)))); }
