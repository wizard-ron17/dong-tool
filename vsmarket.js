// Ours vs the market, per tool: each market a tool prices, scored against the median of every book's closing price (log loss, each
// player's main line). One table, read by the Tools menu and each board's freshness line (chrome.js, loaded on first use) and the
// Models page. Since 12/28 it's data: research/vs_close.json, written by ~/ron-engine/tools/vs_close.py at each re-grade and read
// from raw GitHub, so a re-grade needs no deploy. A verdict is us or mkt only past |t| 1.5 (games clustered); inside that, even.
// none: no closing lines to grade against. A tool's chip sums its markets.
(function () {
  if (window.RonVs) return;
  const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname), PATH = 'research/vs_close.json';
  const V = { AS_OF: '', SINCE: '', SINCE_OF: {}, TO_OF: {}, GAMES: {}, TOOLS: {}, ROWS: {} };
  const day = (d) => d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '';
  const l4 = (x) => x.toFixed(4).replace(/^0/, '');
  const ready = fetch(LOCAL ? '/' + PATH : 'https://raw.githubusercontent.com/wizard-ron17/dong-tool/main/' + PATH).then((r) => r.ok ? r : Promise.reject())
    .catch(() => fetch('/' + PATH)).then((r) => r.json()).then((j) => {
      V.AS_OF = day(j.to); V.SINCE = day(j.since); V.GAMES = j.games; V.ROWS = j.tools;
      for (const [k, d] of Object.entries(j.sinceOf || {})) V.SINCE_OF[k] = day(d);
      for (const [k, d] of Object.entries(j.toOf || {})) V.TO_OF[k] = day(d);
      for (const [sp, T] of Object.entries(j.tools)) V.TOOLS[sp] = Object.fromEntries(Object.entries(T).map(([nav, L]) => [nav, L.map((r) =>
        [r.m, r.v, r.v === 'none' ? 'too few closing lines to grade' : `${l4(r.ours)} vs ${l4(r.close)}${r.n && r.n < 400 ? `, ${r.n} lines: a small sample` : ''}`])]));
      document.querySelectorAll('.nm-vs, .ron-vs').forEach((e) => e.remove());           // chrome.js's observer draws them again
      return V;
    });
  ready.catch(() => {});
  // the tools' names as their menus show them (for the Models page)
  const NAMES = { nhl: { picks: 'Goals', points: 'Points', shots: 'Shots', blocks: 'Blocked Shots', saves: 'Saves', allowed: 'Goals Allowed', hits: 'Hits' },
    nfl: { picks: 'Tuds', yards: 'Yards', receptions: 'Receptions', kickers: 'Kickers', completions: 'Completions', interceptions: 'Interceptions' },
    nba: { threes: 'Threes', points: 'Points', first: 'First Basket', stocks: 'Steals & Blocks', doubles: 'Double & Triple-Doubles' },
    soccer: { goals: 'Goals', assists: 'Assists', cards: 'Cards', shots: 'Shots' } };
  const WORD = { us: 'Ours sharper', even: 'Even', mkt: 'Close sharper', none: 'Not graded' };
  const SUM = { us: ['us', 'Beats the close'], mix: ['mix', 'Mixed'], even: ['even', 'Even'], mkt: ['mkt', 'Close sharper'], none: ['none', 'Not graded'] };

  function summary(sport, nav) {
    const M = V.TOOLS[sport]?.[nav]; if (!M) return null;
    const v = new Set(M.map(m => m[1]).filter((x, _, L) => x !== 'none' || L.every((y) => y === 'none')));
    const k = v.has('us') && v.has('mkt') ? 'mix' : v.has('us') ? 'us' : v.has('mkt') ? 'mkt' : v.has('even') ? 'even' : 'none';
    const n = V.GAMES[sport];
    const tip = `${SUM[k][1]} ${k === 'mix' ? '(some markets ahead, some behind) ' : ''}vs the close, ${n ? `${n} games since ${V.SINCE_OF[sport] || V.SINCE}` : `as of ${V.AS_OF}`} (log loss, lower is better):\n` + M.map(([m, x, s]) => `${m}: ${WORD[x]} (${s})`).join('\n');
    return { k: SUM[k][0], label: SUM[k][1], tip, markets: M, games: n };
  }
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  /** The chip: `menu` inside a Tools-menu item (no link, a button can't hold one), else a link to the Models page. */
  function chip(sport, nav, { menu = false } = {}) {
    const s = summary(sport, nav); if (!s || (!menu && window.ronVsOff?.())) return '';      // a board on a league with no grades carries none
    return menu ? `<span class="nm-vs vs-${s.k}" title="${esc(s.tip)}">${s.label}</span>`
      : `<a class="ron-vs vs-${s.k}" href="/models/#t-${sport}-${nav}" title="${esc(s.tip)}">${s.label}</a>`;
  }

  const CSS = `
  .nm-vs, .ron-vs { display: inline-block; vertical-align: middle; font: 800 0.58rem/1 var(--font-b, system-ui, sans-serif); letter-spacing: 0.05em; text-transform: uppercase;
    padding: 0.2rem 0.38rem; border-radius: 5px; white-space: nowrap; text-decoration: none; border: 1px solid transparent; }
  .nm-vs { margin-left: 0.4rem; position: relative; top: -0.08rem; }
  .ron-vs { margin-left: 0.45rem; }
  @media (max-width: 700px) { .nav-menu-item .nm-vs { display: table; margin: 0.25rem 0 0; top: 0; white-space: normal; line-height: 1.15; } }
  .ron-vs:hover { text-decoration: none; filter: brightness(1.1); }
  .vs-us { color: var(--green, #33d07c); background: color-mix(in srgb, var(--green, #33d07c) 14%, var(--surface1, #18181a)); border-color: color-mix(in srgb, var(--green, #33d07c) 35%, transparent); }
  .vs-mix, .vs-even { color: var(--gold, #e8b64c); background: color-mix(in srgb, var(--gold, #e8b64c) 14%, var(--surface1, #18181a)); border-color: color-mix(in srgb, var(--gold, #e8b64c) 35%, transparent); }
  .vs-mkt { color: var(--bad, var(--red, #ff6b6b)); background: color-mix(in srgb, var(--bad, var(--red, #ff6b6b)) 12%, var(--surface1, #18181a)); border-color: color-mix(in srgb, var(--bad, var(--red, #ff6b6b)) 32%, transparent); }
  .vs-none { color: var(--muted, #8a94a6); background: color-mix(in srgb, var(--muted, #8a94a6) 10%, var(--surface1, #18181a)); border-color: color-mix(in srgb, var(--muted, #8a94a6) 25%, transparent); }`;
  if (!document.getElementById('vs-css')) { const s = document.createElement('style'); s.id = 'vs-css'; s.textContent = CSS; document.head.appendChild(s); }

  window.RonVs = Object.assign(V, { NAMES, WORD, summary, chip, ready });
})();
