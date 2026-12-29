// Who set up whom (12/29, the Pairs tool). Every goal's scorer and assister over the last two years, by ESPN player id, so a pair's
// history follows both men across leagues and cups. soccer/links-prior.json is the start (research/soccer_links.py --export, off the
// cached games); each build adds its own finals to <key>-links.json; <key>-pairs.json is what the page reads: for the players priced
// now, the days one set up the other and the days both scored.
import fs from 'node:fs';
import path from 'node:path';
const DAYS = 730, back = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') - n * 864e5).toISOString().slice(0, 10);
const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
/** A game's goals as "scorer:assister,scorer:": own goals are nobody's, a penalty has no assist. */
export const linkText = (goals) => (goals || []).filter(g => g.pid && g.kind !== 'Own goal').map(g => `${g.pid}:${g.ast?.pid || ''}`).join(',');
/** file: this league's own links. note(id, date, goals) adds a final; save() writes it, two years deep; pairs(rows) is the page's file. */
export function openLinks(dir, file, today) {
  const prior = read(path.join(dir, 'links-prior.json')), old = read(path.join(dir, file)), games = { ...(old?.games || {}) }, from = back(today, DAYS);
  return {
    fresh: !old, priorTo: prior?.to || null,
    note(id, date, goals) { if (id in games || id in (prior?.games || {})) return; const t = linkText(goals); if (t && date >= from) games[id] = [date, t]; },
    save() { for (const id of Object.keys(games)) if (games[id][0] < from) delete games[id]; fs.writeFileSync(path.join(dir, file), JSON.stringify({ games })); return Object.keys(games).length; },
    pairs(rows) {
      const G = { ...(prior?.games || {}) };
      for (const f of fs.readdirSync(dir).filter(f => /(^|-)links\.json$/.test(f) && f !== file)) Object.assign(G, read(path.join(dir, f))?.games || {});
      Object.assign(G, games);
      const team = new Map(rows.map(r => [String(r.pid), r.team])), set = {}, both = {}, add = (o, k, d) => { (o[k] ||= new Set()).add(d); };
      for (const [d, t] of Object.values(G)) {
        if (d < from) continue;
        const L = t.split(',').map(x => x.split(':')), S = [...new Set(L.map(x => x[0]))].filter(p => team.has(p)).sort();
        for (const [a, b] of L) if (b && team.has(a) && team.get(a) === team.get(b)) add(set, `${a}|${b}`, d);
        for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) if (team.get(S[i]) === team.get(S[j])) add(both, `${S[i]}|${S[j]}`, d);
      }
      const out = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, [...v].sort()]));
      return { from, set: out(set), both: out(both) };
    },
  };
}
