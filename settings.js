// Ron's Tools settings (12/27): the gear in every app's header. chrome.js loads this on first use
// (RonChrome.settings()). Everything is kept in this browser's localStorage, as the rest of the site's choices are; nothing is sent.
//   Your books   which books you have. odds-live.js holds the list (ronBooks) and does the work: every best price, EV, +EV list
//                and the parlay slip use only those. The market's fair still counts every book. Ron's Plays has its own filter.
//   +EV against  which fair the "+EV only" filter uses (the same choice as the select beside that filter)
//   Odds         American or decimal, site-wide (odds.js, ronOdds). The page reloads on closing, so nothing is left in the old one
//   Theme        this is its only switch; a new theme is one more entry in THEMES
(function () {
  // Every book the boards carry, so the list is whole on a page or a day with no odds up; any other a loaded board names is added.
  // s: a sharp or exchange, f: offshore, opt: off until you turn it on (the board's opt flag)
  const BOOKS = {
    draftkings: ['DraftKings', 'draftkings.com'], fanduel: ['FanDuel', 'fanduel.com'], betmgm: ['BetMGM', 'betmgm.com'], caesars: ['Caesars', 'caesars.com'],
    betrivers: ['BetRivers', 'betrivers.com'], fanatics: ['Fanatics', 'sportsbook.fanatics.com'], bet365: ['bet365', 'bet365.com'], thescore: ['theScore Bet', 'thescorebet.com'],
    hard_rock: ['Hard Rock Bet', 'hardrock.bet', 'us', 1],
    novig: ['Novig', 'novig.us', 's'], prophetx: ['ProphetX', 'prophetx.co', 's'], kalshi: ['Kalshi', 'kalshi.com', 's'], polymarket_us: ['Polymarket US', 'polymarket.com', 's'],
    cdna: ['Crypto.com', 'crypto.com', 's'], '4cx': ['4Cx', '4cx.io', 's'], betopenly: ['BetOpenly', 'betopenly.com', 's'],
    propbuilder: ['PropBuilder', null, 'f'],
  };
  const GROUPS = [['us', 'Sportsbooks'], ['s', 'Exchanges & prediction markets'], ['f', 'Offshore']];
  const OFFSHORE = /^(betonline|propbuilder|betus|mybookie|bovada|bodog|jazzsports|heritage|bet105)$/;
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function books() {
    const out = Object.entries(BOOKS).map(([id, [n, d, g = 'us', opt]]) => ({ id, n, d, g, opt }));
    for (const [id, b] of Object.entries(window.RonLive?.seenBooks?.() || {})) if (!BOOKS[id] && !b.h && !/^(pinnacle|circa)$/.test(id))
      out.push({ id, n: b.n, d: b.d, g: b.s ? 's' : OFFSHORE.test(id) ? 'f' : 'us', opt: b.opt });
    return out;
  }
  const logo = (b) => window.RON_BOOK_LOGO?.[b.id] || b.d ? `<img src="${window.RON_BOOK_LOGO?.[b.id] || `https://www.google.com/s2/favicons?domain=${b.d}&sz=64`}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<i>${esc(b.n[0])}</i>`;

  const CSS = `
  .rs-dlg { max-width: 560px; padding: 1rem 1.2rem 1.3rem; }
  .rs-sec { padding: 0.9rem 0; border-top: 1px solid var(--border); }
  .rs-sec:first-of-type { border-top: 0; padding-top: 0; }
  .rs-h { display: flex; align-items: center; justify-content: space-between; gap: 0.6rem; }
  .rs-h h3 { margin: 0; font: 700 0.95rem var(--font-d); color: var(--text-strong); }
  .rs-h h3 small { margin-left: 0.4rem; font: 500 0.75rem var(--font-b); color: var(--dim); }
  .rs-p { margin: 0.35rem 0 0; color: var(--muted); font-size: 0.78rem; line-height: 1.45; }
  .rs-p.warn { color: var(--text-strong); font-weight: 700; }
  .rs-g { display: flex; align-items: center; justify-content: space-between; margin: 0.85rem 0 0.4rem; font-size: 0.74rem; font-weight: 700; color: var(--muted); }
  .rs-lnk { background: none; border: 0; padding: 0.3rem 0.4rem; color: var(--accent); font: 700 0.74rem var(--font-b); cursor: pointer; }
  .rs-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 0.4rem; }
  .rs-b { display: flex; align-items: center; gap: 0.5rem; min-height: 40px; padding: 0.4rem 0.6rem; border: 1px solid var(--border2); border-radius: 9px; background: none; color: var(--dim); font: 600 0.8rem var(--font-b); text-align: left; cursor: pointer; }
  .rs-b img, .rs-b i { flex: none; width: 18px; height: 18px; border-radius: 4px; object-fit: contain; filter: grayscale(1); opacity: 0.5; }
  .rs-b i { display: grid; place-items: center; background: var(--surface2); font: 700 0.65rem var(--font-b); }
  .rs-b span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rs-b::after { content: ''; flex: none; width: 15px; height: 15px; border: 1.5px solid var(--border2); border-radius: 4px; font: 700 11px/14px var(--font-b); text-align: center; }
  .rs-b.on { background: var(--surface1); border-color: color-mix(in srgb, var(--accent) 55%, var(--border2)); color: var(--text-strong); }
  .rs-b.on img, .rs-b.on i { filter: none; opacity: 1; }
  .rs-b.on::after { content: '✓'; background: var(--accent); border-color: var(--accent); color: #04120a; }
  .rs-seg { display: inline-flex; flex: none; border: 1px solid var(--border2); border-radius: 8px; overflow: hidden; }
  .rs-seg button { border: 0; padding: 0.45rem 0.75rem; background: var(--surface1); color: var(--muted); font: 700 0.76rem var(--font-b); cursor: pointer; }
  .rs-seg button + button { border-left: 1px solid var(--border2); }
  .rs-seg button.on { background: var(--accent); color: #04120a; }
  @media (max-width: 480px) { .rs-h { flex-wrap: wrap; } .rs-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } .rs-b { padding: 0.4rem 0.45rem; gap: 0.4rem; font-size: 0.75rem; line-height: 1.15; } .rs-b span { white-space: normal; } }
  `;

  const THEMES = [['dark', 'Dark'], ['light', 'Light']];
  let sel = null, was = '', fmtWas = '';                 // sel: the ids turned on while the sheet is open
  const every = () => books().filter(b => !b.opt).map(b => b.id);
  // every book but the opt-in ones is the site's default, so it's saved as no list at all (a book added later is then on)
  const listOf = () => { const d = every(); return sel.size === d.length && d.every(b => sel.has(b)) ? null : [...sel]; };
  const playsBooks = () => { try { const F = JSON.parse(localStorage.getItem('rpF') || '{}'); return Array.isArray(F.books) && F.books.length ? F.books : null; } catch (e) { return null; } };
  const same = (a) => a && a.length === sel.size && a.every(b => sel.has(b));

  function open() {
    if (!document.getElementById('rs-css')) document.head.insertAdjacentHTML('beforeend', `<style id="rs-css">${CSS}</style>`);
    sel = new Set(window.RonLive?.bookPref?.() || every()); was = JSON.stringify(listOf()); fmtWas = Odds.fmt;
    RonModal.open('rs-back', { cls: 'pm rs-dlg', label: 'Settings', onClose: save });
    // over any card it was opened from (The Market, a game)
    const back = document.getElementById('rs-back'); back.style.zIndex = 400;
    draw();
  }
  // saved once, on closing: the boards behind redraw then. No book at all reads as every book.
  function save() {
    if (!sel.size) sel = new Set(every());
    const l = listOf(); if (JSON.stringify(l) !== was) window.RonLive?.setBooks(l);
    if (Odds.fmt !== fmtWas) location.reload();
  }
  function draw() {
    const dlg = document.querySelector('#rs-back [role="dialog"]'); if (!dlg) return;
    const y = dlg.scrollTop, B = books(), P = playsBooks(), ev = window.RonLive?.evMode || 'blend', th = currentTheme();
    const seg = (fn, cur, opts) => `<div class="rs-seg">${opts.map(([v, l]) => `<button class="${v === cur ? 'on' : ''}" aria-pressed="${v === cur}" onclick="RonSettings.${fn}('${v}')">${l}</button>`).join('')}</div>`;
    dlg.innerHTML = `<button class="pm-x" onclick="RonModal.close('rs-back')" aria-label="Close">×</button><div class="model-help-title">Settings</div>
      <section class="rs-sec"><div class="rs-h"><h3>Your books<small>${sel.size} of ${B.length}</small></h3><span>${P && !same(P) ? `<button class="rs-lnk" onclick="RonSettings.plays()">Copy from Ron's Plays</button>` : ''}<button class="rs-lnk" onclick="RonSettings.all()">Reset</button></span></div>
        ${sel.size ? `<p class="rs-p">Turn off the ones you don't have. Best prices, EV and the parlay slip then use only yours. The market's fair price still counts every book. Ron's Plays has its own book filter.</p>` : '<p class="rs-p warn">Pick at least one book, or every book will be used.</p>'}
        ${GROUPS.map(([g, l]) => { const bs = B.filter(b => b.g === g), on = bs.every(b => b.opt || sel.has(b.id)); return !bs.length ? '' : `<div class="rs-g"><span>${l}</span>${bs.length > 1 ? `<button class="rs-lnk" onclick="RonSettings.group('${g}',${!on})">${on ? 'None' : 'All'}</button>` : ''}</div>
          <div class="rs-grid">${bs.map(b => `<button class="rs-b${sel.has(b.id) ? ' on' : ''}" role="switch" aria-checked="${sel.has(b.id)}" onclick="RonSettings.toggle('${esc(b.id)}')">${logo(b)}<span>${esc(b.n)}</span></button>`).join('')}</div>`; }).join('')}</section>
      <section class="rs-sec"><div class="rs-h"><h3>Odds format</h3>${seg('fmt', Odds.fmt, [['us', 'American'], ['dec', 'Decimal']])}</div><p class="rs-p">${Odds.fmt === 'dec' ? '2.50 pays $2.50 back on a $1 bet, stake included.' : '+150 pays $150 profit on a $100 bet.'}</p></section>
      <section class="rs-sec"><div class="rs-h"><h3>+EV against</h3>${seg('ev', ev, [['blend', 'Blend'], ['ron', 'Ron'], ['mkt', 'Market'], ['all', 'All 3']])}</div><p class="rs-p">Which fair price the "+EV only" filter on the boards has to beat.</p></section>
      <section class="rs-sec"><div class="rs-h"><h3>Theme</h3>${seg('theme', th, THEMES)}</div></section>
      <p class="rs-p">Saved in this browser only.</p>`;
    dlg.scrollTop = y;
  }
  const act = (f) => (...a) => { f(...a); draw(); };
  window.RonSettings = { open,
    toggle: act((b) => { sel.has(b) ? sel.delete(b) : sel.add(b); }),
    group: act((g, on) => { for (const b of books()) if (b.g === g) { if (!on) sel.delete(b.id); else if (!b.opt) sel.add(b.id); } }),
    all: act(() => { sel = new Set(every()); }),
    plays: act(() => { const ids = new Set(books().map(b => b.id)); sel = new Set(playsBooks().filter(b => ids.has(b))); }),
    ev: act((v) => window.RonLive?.setEv(v)),
    fmt: act((v) => Odds.setFmt(v)),
    theme: act((v) => { if (v !== currentTheme()) RonChrome.setTheme(v); }) };
})();
