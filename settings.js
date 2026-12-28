// Ron's Tools settings (12/27): the gear in every app's header. chrome.js loads this on first use
// (RonChrome.settings()). Everything is kept in this browser's localStorage, as the rest of the site's choices are; nothing is sent.
// Copy link carries them to another device (#set=b:draftkings.novig;o:dec;e:blend;t:dark): that side asks first (offer), because
// anyone can send one. Read only through readLink(), which keeps known values and drops the rest.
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
    circa: ['Circa', 'circasports.com'], hard_rock: ['Hard Rock Bet', 'hardrock.bet', 'us', 1],
    novig: ['Novig', 'novig.us', 's'], prophetx: ['ProphetX', 'prophetx.co', 's'], kalshi: ['Kalshi', 'kalshi.com', 's'], polymarket_us: ['Polymarket US', 'polymarket.com', 's'],
    cdna: ['Crypto.com', 'crypto.com', 's'], '4cx': ['4Cx', '4cx.io', 's'], betopenly: ['BetOpenly', 'betopenly.com', 's'],
    pinnacle: ['Pinnacle', 'pinnacle.com', 'f'], bovada: ['Bovada', 'bovada.lv', 'f'], propbuilder: ['PropBuilder', null, 'f'],
  };
  const GROUPS = [['us', 'Sportsbooks'], ['s', 'Exchanges & prediction markets'], ['f', 'Offshore & international']];
  const OFFSHORE = /^(betonline|propbuilder|betus|mybookie|bovada|bodog|jazzsports|heritage|bet105)$/;
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function books() {
    const out = Object.entries(BOOKS).map(([id, [n, d, g = 'us', opt]]) => ({ id, n, d, g, opt }));
    for (const [id, b] of Object.entries(window.RonLive?.seenBooks?.() || {})) if (!BOOKS[id] && !b.h)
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
  .rs-out { width: 100%; margin-top: 0.5rem; padding: 0.5rem 0.6rem; border: 1px solid var(--border2); border-radius: 8px; background: var(--surface1); color: var(--text); font: 500 0.76rem var(--font-b); }
  .rs-dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0.55rem 1rem; margin: 0.9rem 0 1.1rem; font-size: 0.82rem; line-height: 1.45; }
  .rs-dl dt { color: var(--muted); } .rs-dl dd { margin: 0; color: var(--text-strong); font-weight: 600; }
  .rs-act { display: flex; gap: 0.6rem; }
  .rs-act button { flex: 1; min-height: 42px; border: 1px solid var(--border2); border-radius: 9px; background: var(--surface1); color: var(--text-strong); font: 700 0.84rem var(--font-b); cursor: pointer; }
  .rs-act .go { background: var(--accent); border-color: var(--accent); color: #04120a; }
  @media (max-width: 480px) { .rs-h { flex-wrap: wrap; } .rs-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } .rs-b { padding: 0.4rem 0.45rem; gap: 0.4rem; font-size: 0.75rem; line-height: 1.15; } .rs-b span { white-space: normal; } }
  `;

  const THEMES = [['dark', 'Dark'], ['light', 'Light']];
  let sel = null, was = '', fmtWas = '';                 // sel: the ids turned on while the sheet is open
  const every = () => books().filter(b => !b.opt).map(b => b.id);
  // every book but the opt-in ones is the site's default, so it's saved as no list at all (a book added later is then on)
  const listOf = () => { const d = every(); return sel.size === d.length && d.every(b => sel.has(b)) ? null : [...sel]; };
  const playsBooks = () => { try { const F = JSON.parse(localStorage.getItem('rpF') || '{}'); return Array.isArray(F.books) && F.books.length ? F.books : null; } catch (e) { return null; } };
  const same = (a) => a && a.length === sel.size && a.every(b => sel.has(b));

  // ── Copy link ──
  const FMTS = [['us', 'American'], ['dec', 'Decimal']], EVS = [['blend', 'Blend'], ['ron', 'Ron'], ['mkt', 'Market'], ['all', 'All 3']];
  const evNow = () => window.RonLive?.evMode || 'blend', known = (opts, v) => opts.some(([k]) => k === v);
  function linkUrl() {
    const l = sel.size ? listOf() : null, seg = '/' + (location.pathname.split('/')[1] || '');
    return (/\.netlify\.app$/.test(location.hostname) ? location.origin : 'https://dong-tool.netlify.app') + seg   // from Ron's Mac too, the public site
      + `#set=b:${l ? l.join('.') : 'all'};o:${Odds.fmt};e:${evNow()};t:${currentTheme()}`;
  }
  async function copyLink(btn) {
    const u = linkUrl(); let ok = false;
    try { await navigator.clipboard.writeText(u); ok = true; } catch (e) {}
    if (ok) { btn.textContent = 'Copied ✓'; setTimeout(() => { btn.textContent = 'Copy link'; }, 1600); return; }
    // no clipboard: the link itself, selected
    if (!document.getElementById('rs-out')) btn.closest('.rs-sec').insertAdjacentHTML('beforeend', '<input id="rs-out" class="rs-out" readonly aria-label="Your settings link">');
    const i = document.getElementById('rs-out'); i.value = u; i.focus(); i.select();
  }
  function readLink(s) {
    try { s = decodeURIComponent(s); } catch (e) { return null; }
    const q = Object.fromEntries(s.split(';').map(x => { const i = x.indexOf(':'); return [x.slice(0, i), x.slice(i + 1)]; })), o = {}, ids = new Set(books().map(b => b.id));
    if (q.b === 'all') o.b = null; else if (q.b) { const l = [...new Set(q.b.split('.'))].filter(b => ids.has(b)); if (l.length) o.b = l; }
    if (known(FMTS, q.o)) o.o = q.o; if (known(EVS, q.e)) o.e = q.e; if (known(THEMES, q.t)) o.t = q.t;
    return Object.keys(o).length ? o : null;
  }
  let inc = null;
  function offer(s) {
    inc = readLink(s); css();
    RonModal.open('rs-in', { cls: 'pm rs-dlg', label: 'Settings link', onClose: () => { inc = null; } });
    document.getElementById('rs-in').style.zIndex = 650;                          // over the About card a new browser opens with
    const dlg = document.querySelector('#rs-in [role="dialog"]'), nm = Object.fromEntries(books().map(b => [b.id, b.n])), lab = (opts, v) => opts.find(([k]) => k === v)[1];
    const x = '<button class="pm-x" onclick="RonModal.close(\'rs-in\')" aria-label="Close">×</button>';
    if (!inc) { dlg.innerHTML = `${x}<div class="model-help-title">Settings link</div><p class="rs-p">This link didn't come through whole. Copy it again from Settings on your other device.</p>`; return; }
    dlg.innerHTML = `${x}<div class="model-help-title">Use these settings?</div>
      <dl class="rs-dl">${'b' in inc ? `<dt>Books</dt><dd>${inc.b ? inc.b.map(b => esc(nm[b])).join(', ') : 'Every book'}</dd>` : ''}${inc.o ? `<dt>Odds format</dt><dd>${lab(FMTS, inc.o)}</dd>` : ''}${inc.e ? `<dt>+EV against</dt><dd>${lab(EVS, inc.e)}</dd>` : ''}${inc.t ? `<dt>Theme</dt><dd>${lab(THEMES, inc.t)}</dd>` : ''}</dl>
      <div class="rs-act"><button onclick="RonModal.close('rs-in')">Keep mine</button><button class="go" onclick="RonSettings.take()">Use these</button></div>
      <p class="rs-p">They replace the settings in this browser. You can change them any time with the gear.</p>`;
  }
  function take() {
    const o = inc; if (!o) return;
    if ('b' in o) window.RonLive?.setBooks(o.b);
    if (o.e) window.RonLive?.setEv(o.e);
    if (o.t && o.t !== currentTheme()) RonChrome.setTheme(o.t);
    const re = o.o && o.o !== Odds.fmt; if (re) Odds.setFmt(o.o);
    RonModal.close('rs-in'); if (re) location.reload();
  }

  const css = () => { if (!document.getElementById('rs-css')) document.head.insertAdjacentHTML('beforeend', `<style id="rs-css">${CSS}</style>`); };
  function open() {
    css();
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
    const y = dlg.scrollTop, B = books(), P = playsBooks(), ev = evNow(), th = currentTheme();
    const seg = (fn, cur, opts) => `<div class="rs-seg">${opts.map(([v, l]) => `<button class="${v === cur ? 'on' : ''}" aria-pressed="${v === cur}" onclick="RonSettings.${fn}('${v}')">${l}</button>`).join('')}</div>`;
    dlg.innerHTML = `<button class="pm-x" onclick="RonModal.close('rs-back')" aria-label="Close">×</button><div class="model-help-title">Settings</div>
      <section class="rs-sec"><div class="rs-h"><h3>Your books<small>${sel.size} of ${B.length}</small></h3><span>${P && !same(P) ? `<button class="rs-lnk" onclick="RonSettings.plays()">Copy from Ron's Plays</button>` : ''}<button class="rs-lnk" onclick="RonSettings.all()">Reset</button></span></div>
        ${sel.size ? `<p class="rs-p">Turn off the ones you don't have. Best prices, EV and the parlay slip then use only yours. The market's fair price still counts every book. Ron's Plays has its own book filter.</p>` : '<p class="rs-p warn">Pick at least one book, or every book will be used.</p>'}
        ${GROUPS.map(([g, l]) => { const bs = B.filter(b => b.g === g), on = bs.every(b => b.opt || sel.has(b.id)); return !bs.length ? '' : `<div class="rs-g"><span>${l}</span>${bs.length > 1 ? `<button class="rs-lnk" onclick="RonSettings.group('${g}',${!on})">${on ? 'None' : 'All'}</button>` : ''}</div>
          <div class="rs-grid">${bs.map(b => `<button class="rs-b${sel.has(b.id) ? ' on' : ''}" role="switch" aria-checked="${sel.has(b.id)}" onclick="RonSettings.toggle('${esc(b.id)}')">${logo(b)}<span>${esc(b.n)}</span></button>`).join('')}</div>`; }).join('')}</section>
      <section class="rs-sec"><div class="rs-h"><h3>Odds format</h3>${seg('fmt', Odds.fmt, FMTS)}</div><p class="rs-p">${Odds.fmt === 'dec' ? '2.50 pays $2.50 back on a $1 bet, stake included.' : '+150 pays $150 profit on a $100 bet.'}</p></section>
      <section class="rs-sec"><div class="rs-h"><h3>+EV against</h3>${seg('ev', ev, EVS)}</div><p class="rs-p">Which fair price the "+EV only" filter on the boards has to beat.</p></section>
      <section class="rs-sec"><div class="rs-h"><h3>Theme</h3>${seg('theme', th, THEMES)}</div></section>
      <section class="rs-sec"><div class="rs-h"><h3>Use on another device</h3><button class="rs-lnk" onclick="RonSettings.copyLink(this)">Copy link</button></div><p class="rs-p">Settings are saved in this browser only. Open the link on your phone or computer to use the same ones there. It doesn't include Ron's Plays filters or tracked bets, which have their own Copy link and Back up.</p></section>`;
    dlg.scrollTop = y;
  }
  const act = (f) => (...a) => { f(...a); draw(); };
  window.RonSettings = { open, offer, take, copyLink,
    toggle: act((b) => { sel.has(b) ? sel.delete(b) : sel.add(b); }),
    group: act((g, on) => { for (const b of books()) if (b.g === g) { if (!on) sel.delete(b.id); else if (!b.opt) sel.add(b.id); } }),
    all: act(() => { sel = new Set(every()); }),
    plays: act(() => { const ids = new Set(books().map(b => b.id)); sel = new Set(playsBooks().filter(b => ids.has(b))); }),
    ev: act((v) => window.RonLive?.setEv(v)),
    fmt: act((v) => Odds.setFmt(v)),
    theme: act((v) => { if (v !== currentTheme()) RonChrome.setTheme(v); }) };
})();
