// Two men, one name (12/30, Ron: "they are different people"): Vancouver has two Elias Petterssons. The NHL spells both the same;
// the books, ESPN and the feed tell them apart by a middle name, number, position or birth year. Our ids always did, but every join by
// NAME (odds, injuries, live scores, grading) mixed them up. So on our side the defenseman always goes by his full name:
//   8480012  Elias Pettersson        C  #40  born 1998
//   8483678  Elias Nils Pettersson   D  #25  born 2004
// The same rule lives in the feed (normalize.ts playerKey), the odds branch (local/same-name.mjs), the graders (match.py canon) and
// nhl/index.html (nhlNameKey). A new pair: add it in all five, after checking on prices which man a bare name means.
const NAMED = { 8483678: ['Elias Nils', 'Pettersson'] };
/** anyone's spelling -> ours: "Elias N. Pettersson", "Elias Pettersson (D)", "... (#25)", "... (2004)" are the defenseman */
export const oneName = (s) => { const w = String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9]+/);
  return !w.includes('elias') || !w.includes('pettersson') ? s : w.some((x) => /^(nils|n|25|2004|d|def)$/.test(x)) ? 'Elias Nils Pettersson' : 'Elias Pettersson'; };
/** JSON.stringify's replacer for every NHL file: his name wherever his id is, history included */
export function sameName(key, v) {
  if (typeof v === 'string') return NAMED[key] && /^E\S* Pettersson$/.test(v) ? NAMED[key].join(' ') : v;
  if (!v || typeof v !== 'object') return v;
  if (Array.isArray(v)) return NAMED[v[0]] && v.includes('Elias Pettersson') ? v.map((x) => x === 'Elias Pettersson' ? NAMED[v[0]].join(' ') : x) : v;
  const N = NAMED[v.pid ?? v.playerId] || NAMED[key]; if (!N) return v;
  for (const k of ['name', 'n']) if (v[k] === 'Elias Pettersson') v = { ...v, [k]: N.join(' ') };
  return v;
}
/** the NHL's own answers, renamed as they come in (nhl-api.js) */
export function renameApi(o) {
  if (!o || typeof o !== 'object') return o;
  if (Array.isArray(o)) { for (const x of o) renameApi(x); return o; }
  const N = NAMED[o.playerId ?? o.id];
  if (N) { if (o.skaterFullName) o.skaterFullName = N.join(' '); if (o.firstName?.default) o.firstName = { default: N[0] }; }
  for (const k in o) if (o[k] && typeof o[k] === 'object') renameApi(o[k]);
  return o;
}
