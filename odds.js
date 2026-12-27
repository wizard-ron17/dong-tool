// One way to print a price, site-wide: American odds with the chance beside it.
// They're the same number — the % is what our models produce and what Kalshi and
// the exchanges trade in (cents), the odds are what a US book shows — so every
// app prints both, the same way. Loaded in <head> (not deferred) so each page's
// own scripts can use it at once.
//
//   Odds.am(p)      "-112" / "+464"             the odds alone
//   Odds.pct(p)     "53%" / "6.7%" / "<0.1%"    the chance alone
//   Odds.inline(p)  -112 <small>53%</small>     HTML: cards, tables, compact rows, chips
//   Odds.both(p)    "-112 · 53%"                plain text: slip headers, shared text
//
// Settings has an odds format (localStorage ronOdds: 'dec' = decimal, else American). Only what's shown and typed changes;
// everything kept, sent or compared stays American. So a posted price prints through one of these too, never '+' + o:
//   Odds.px(o)      a posted American price, in the visitor's format      Odds.dec(d)   the same from decimal odds
//   Odds.txt(s)     a label with American odds written in it ("+300 or longer"). A static element does it with data-od
//   Odds.box(o)     a price to fill a text box with (exact, so it reads back as the same price)
//   Odds.parse(s)   what someone typed, as an American number; null if it isn't a price
// Always American, for data: Odds.us(p) from a chance ("+464"), Odds.usDec(d) from decimal odds, Odds.usO(o) signs a number.
(function () {
  const ok = (p) => p > 0 && p < 1;
  // even money prints +100, never -100
  let fmt = 'us'; try { if (!window.RON_US && localStorage.getItem('ronOdds') === 'dec') fmt = 'dec'; } catch (e) {}   // RON_US: a page that stays American (Ron's own tracker)
  const D = () => fmt === 'dec';
  const us = (p) => { if (!ok(p)) return '—'; const v = Math.round(p >= 0.5 ? 100 * p / (1 - p) : 100 * (1 - p) / p); return p >= 0.5 && v !== 100 ? '-' + v : '+' + v; };
  const usO = (o) => o > 0 ? '+' + o : String(o);
  const usDec = (d) => !(d > 1) ? '—' : d >= 2 ? '+' + Math.round((d - 1) * 100) : '-' + Math.round(100 / (d - 1));
  const toDec = (o) => o > 0 ? 1 + o / 100 : 1 + 100 / -o;
  // two decimals; three under 1.10, where they're most of the price; fewer on a longshot
  const decS = (d) => d.toFixed(d < 1.1 ? 3 : d < 20 ? 2 : d < 100 ? 1 : 0);
  const am = (p) => !ok(p) ? '—' : D() ? decS(1 / p) : us(p);
  const px = (o) => { if (o == null || o === '') return '—'; const n = +o; return !(Math.abs(n) >= 100) ? String(o) : D() ? decS(toDec(n)) : usO(n); };
  const dec = (d) => !(d > 1) ? '—' : D() ? decS(d) : usDec(d);
  const box = (o) => { if (o == null || !(Math.abs(o) >= 100)) return ''; if (!D()) return usO(+o);
    for (let n = 2; n < 9; n++) { const t = toDec(+o).toFixed(n); if (parse(t) === +o) return t; } return String(toDec(+o)); };
  const txt = (s) => !D() ? s : String(s).replace(/(?<![\w.\-−])[+\-−]\d{3,6}(?![\w%]|[.,]\d)/g, (m) => px(+m.replace('−', '-')));
  // signed is always American; a bare number is read in the visitor's format (2.5 is decimal in either)
  function parse(s) {
    const t = String(s ?? '').replace(/−/g, '-').replace(/[\s,]/g, ''); if (!/^[+-]?\d*\.?\d+$|^[+-]?\d+\.$/.test(t)) return null;
    const n = parseFloat(t);
    if (!/^[+-]/.test(t) && (D() || (n < 100 && t.includes('.')))) return n > 1 ? parseInt(usDec(n), 10) : null;
    return Math.abs(n) >= 100 ? Math.round(n) : null;
  }
  function setFmt(v) { fmt = v === 'dec' ? 'dec' : 'us'; try { if (D()) localStorage.setItem('ronOdds', 'dec'); else localStorage.removeItem('ronOdds'); } catch (e) {} }
  // whole percent from 10% up; a decimal below, where 7% vs 6.7% is a real gap on a longshot
  const pct = (p) => !ok(p) ? '—' : p >= 0.095 ? Math.round(p * 100) + '%' : p >= 0.001 ? (p * 100).toFixed(1) + '%' : '<0.1%';
  const inline = (p) => !ok(p) ? '—' : `${am(p)}<small class="oz-p">${pct(p)}</small>`;
  const both = (p) => !ok(p) ? '—' : `${am(p)} · ${pct(p)}`;
  window.Odds = { am, pct, inline, both, px, dec, txt, box, parse, us, usO, usDec, setFmt, get fmt() { return fmt; } };
  if (D()) document.addEventListener('DOMContentLoaded', () => {
    for (const el of document.querySelectorAll('[data-od]')) { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); while (w.nextNode()) w.currentNode.data = txt(w.currentNode.data); }
  });

  // ── Copy for tracker: the parlay slip -> Ron's odds-viewer bet tracker ──────
  // A readable block for you, ending in one RONBET: line of JSON the tracker's
  // "Import from Ron's Tools" reads into its Add Bet form (you still enter the
  // book, the price you got and the stake — only you know those).
  const amNum = (p) => { const s = us(p); return s === '—' ? null : parseInt(s, 10); };
  function trackerText(legs, p, { corr = false, book = '', boost = 0, mkt = null, bookName = '', bookPrice = '', extra = null } = {}) {
    const sports = [...new Set(legs.map(l => String(l.sp || '').toUpperCase()).filter(Boolean))];
    const games = [...new Set(legs.map(l => String(l.g || '').replace('@', ' @ ')).filter(Boolean))];
    const one = legs.length === 1;
    const sgp = new Set(legs.map(l => l.g)).size < legs.length;   // two legs from one game
    const legName = (l) => `${l.n}${l.s ? ' ' + l.s : ''}`;
    const bet = {
      v: 1, league: sports.join(' / '), event: games.join(', '),
      market: one ? (legs[0].s || 'Player prop') : `${sgp ? 'SGP' : 'Parlay'} · ${legs.length} legs`,
      betname: legs.map(legName).join(' + '),
      // the price you typed; else the book the slip picked (the local odds build), with its name either way
      odds: parse(book) ?? parse(bookPrice), fair: amNum(p), fairRon: amNum(p), ...(bookName ? { book: bookName } : {}),
      // the market's fair for the slip when the page has one (the local odds build); the tracker blends the two
      ...(mkt > 0 && mkt < 1 ? { fairMkt: amNum(mkt) } : {}),
      note: `Ron's Tools fair ${am(p)} (${pct(p)})${corr === true || corr === 'sgp' ? ', correlation-priced' : ''}`,
    };
    // the odds build's per-leg fairs (RonLive.slipTrackCopy): market and blend fairs, and each leg with its own
    if (extra) { const { fairRon, ...rest } = extra; Object.assign(bet, rest); }
    // A profit boost on the book's price: the tracker logs the boosted odds, with the
    // price before it and the boost %
    if (boost > 0 && bet.odds != null) {
      const d = 1 + (bet.odds > 0 ? bet.odds / 100 : 100 / -bet.odds) * (1 + boost);
      Object.assign(bet, { kind: 'boost', baseOdds: bet.odds, boostPct: Math.round(boost * 100),
        odds: d >= 2 ? Math.round((d - 1) * 100) : -Math.round(100 / (d - 1)) });
    }
    // the first leg's start: when the slip locks
    const starts = legs.map(l => l.st).filter(s => s && !isNaN(Date.parse(s))).sort((a, b) => Date.parse(a) - Date.parse(b));
    if (starts.length) bet.gametime = new Date(starts[0]).toISOString();
    const lines = [`Ron's Tools · ${one ? 'Single' : `${bet.market}`} · fair ${both(p)}`,
      ...legs.map(l => `  ${legName(l)}${l.g ? ' · ' + String(l.g).replace('@', ' @ ') : ''} · ${both(l.p)}`),
      `RONBET:${JSON.stringify(bet)}`];
    return lines.join('\n');
  }
  async function trackerCopy(legs, p, opts, btn) {
    const text = trackerText(legs, p, opts);
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {
      // older browsers / no permission: a hidden textarea and execCommand
      const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); try { ok = document.execCommand('copy'); } catch (e2) {} ta.remove();
    }
    if (btn) { const t = btn.textContent; btn.textContent = ok ? 'Copied ✓' : 'Copy failed'; setTimeout(() => { btn.textContent = t; }, 1600); }
    return ok;
  }
  window.RonTracker = { text: trackerText, copy: trackerCopy };
  // the % beside odds: smaller, lighter, never wrapping away from its price
  const css = '.oz-p{font-size:0.72em;font-weight:500;opacity:0.72;margin-left:0.3em;letter-spacing:0;white-space:nowrap;font-family:inherit}';
  const add = () => document.head.insertAdjacentHTML('beforeend', `<style id="oz-css">${css}</style>`);
  if (document.head) add(); else document.addEventListener('DOMContentLoaded', add);
})();
