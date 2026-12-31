// Market odds beside our fair prices. On Ron's machine: the odds server, live. On the public site (12/22): the Mac's
// snapshot (local/publish.mjs, on the odds branch), read from raw GitHub.
//
// Book logos (11/18, Ron): one table for every page (board, Plays, tracker, line history). A book listed here draws this
// file; any other book draws Google's favicon for its site. Caesars: the sportsbook's green trophy (Google's is the casino
// laurel). Fanatics: the F from its sportsbook app icon on white (the plain black F vanished on the dark board).
// PropBuilder: the PropKingz-branded tile OddsJam uses (Ron's image).
// our own copies, so a share card can draw them (share.js); a book not here falls back to its site's icon
window.RON_BOOK_LOGO = Object.assign(window.RON_BOOK_LOGO || {}, Object.fromEntries('bet365 betmgm betonline betopenly betrivers bovada caesars cdna circa draftkings fanatics fanduel fliff hard_rock kalshi novig pinnacle polymarket_us propbuilder prophetx thescore'.split(' ').map((b) => [b, `/icons/books/${b}.png`])));
//
// local/odds-server.mjs keeps a live board of every book's price for the markets we price;
// this asks it for the page's sport every 10s and fills the board's market columns. On any
// host but localhost, or with no odds server answering, it does nothing and the page is
// exactly the public site.
//
//   RonLive.start('nhl', () => renderPicks())   once the page's data is in; calls back when odds arrive
//   RonLive.on                                  true once a board has loaded
//   RonLive.th(sortCell)                        the Blend / Market / Best / EV Ron / EV Blend / EV Mkt header cells (sortCell(key, label, tip) draws a sortable one)
//   RonLive.cells(row, mkt, p, side)            those six cells for one row; row = { name, team, start }
//   RonLive.card(row, mkt, p, side)             the same as one line, for a card
//   RonLive.ladder(row, fam, {pick, line, over})   a ladder card's { mark, price, panel } for ladder.js (below)
//   RonLive.head(row, mkt, p, side)             a board card's headline: EV at the best price, the book, our fair small (below)
//   RonLive.rung(row, mkt, p, side)             a ladder rung's best book and price, with EV ('' when none)
//   RonLive.ev / evM / evB(row, mkt, p, side)   EV against our fair / the market's / the blend, for sorting (-Infinity when no price)
//   RonLive.mktP / blendP / bestP(...)          the market fair's, the blend's and the best price's chance, for sorting
//   RonLive.evOnly / RonLive.evToggle(redraw)   the "+EV only" switch
//   RonLive.lineUp(row, r)                      a player card's market row moved to the books' main line (below)
//   RonLive.mainLine(row, fam, near)            that main line for an O/U family (pra, sog...), or null
//   RonLive.booksBtn()                          the button that opens Settings on the visitor's books; bookPref / setBooks hold the choice (below)
//   RonLive.legHtml(leg) / RonLive.slipHtml(legs, p)   the parlay slip's prices: each leg's best, and a book with every leg
//
// It polls from page load: the page's own sport, plus any sport with a leg on the parlay slip (one
// slip for the whole site, so an NHL leg on the NFL page still gets its prices).
//
// mkt is the odds board's key (any, g2, g3, first, last, p1, td2, pass2, or family@line for an O/U:
// sog@2.5, yrec@49.5); p is OUR chance of Yes (the Over),
// side 'yes' or 'no'. EV is shown three ways, each labelled: against OUR fair (EV Ron, what "EV" means
// on its own), against the market's devigged fair (EV Mkt), and against their blend (EV Blend: the two
// mixed in log-odds with the weight our model earned in that market on closing lines, Ron's Plays'
// plays-weights.json; no grade = 50/50). The check mark says Ron and the market both call it +EV (the
// gate Ron's Plays found carried the edge: both-agree +19.9% vs model-only -2.9%). Taker fees in.
(function () {
  // localhost, or the Mac's LAN / Tailscale / .local address from a phone; never the deployed site
  // ?pub on Ron's machine shows the page exactly as the public site does
  const local = !/[?&]pub\b/.test(location.search) && /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|[\w-]+\.local)$/.test(location.hostname);
  const SERVED = ['nhl', 'nfl', 'nba', 'soccer'];
  // The public site (12/22, Ron: free and locked down whatever the traffic): the Mac pushes a snapshot every 5 minutes to
  // its own repo, wizard-ron17/ron-odds, and the page reads it from raw.githubusercontent.com. GitHub serves it (nothing on
  // Netlify, nothing on the Mac to reach) and caches each file 5 minutes for every visitor: the URL carries no cache-busting
  // query, so every visitor shares one copy. Every book's prices for a game sit in that game's own file, fetched when its
  // market opens. Nothing else leaves the page: no Novig quotes, no tracker, no line history.
  const PUB = 'https://raw.githubusercontent.com/wizard-ron17/ron-odds/main/';
  const gameFile = (id) => String(id).replace(/[^\w@-]+/g, '_').replace(/@/g, '-at-');      // as publish.mjs names them
  const src = { board: (sp) => local ? `/api/odds/${sp}` : `${PUB}${sp}.json`, weights: () => local ? '/api/odds/weights' : `${PUB}weights.json`,
    px: (sp) => local ? `/api/odds/${sp}/px` : `${PUB}${sp}-px.json`, lines: (sp) => local ? `/api/lines/${sp}` : `${PUB}${sp}-lines.json` };
  // the market's own score per game (all books, 12/30), or [] when the Mac has been quiet 30 minutes
  const gameLines = async (sp) => { try { const r = await fetch(src.lines(sp), fopt), j = r.ok ? await r.json() : null; return j && Date.now() - j.at < 30 * 60e3 ? j.rows : []; } catch (e) { return []; } };
  const fopt = local ? { cache: 'no-store' } : {};
  // S: sport -> { B, idx }, every board we hold; B / idx are the page's own sport's
  let sport = (location.pathname.split('/')[1] || '').toLowerCase() || null, B = null, idx = null, css = false;
  const S = {}, onLoad = [], views = new Map();   // views: every board drawn so far, to redraw when your books change
  let evOnly = false, evMode = 'blend';
  try { evOnly = localStorage.getItem('ronLiveEvOnly') === '1'; evMode = localStorage.getItem('ronLiveEvMode') || 'blend'; } catch (e) {}
  // +EV only keeps a row whose best price beats this fair (all = Ron's, the blend's and the market's at once)
  const EV_MODES = [['blend', 'Blend'], ['all', 'All 3'], ['ron', 'Ron'], ['mkt', 'Market']];
  // a soccer line with no market fair never passes: edges only our model saw lost there (12/25)
  const passV = (v) => !!v && !(v.m.w != null && v.mev == null) && (evMode === 'ron' ? v.ev > 0 : evMode === 'mkt' ? v.mev > 0 : evMode === 'all' ? v.ev > 0 && v.mev > 0 && (v.evb ?? v.ev) > 0 : (v.evb ?? v.ev) > 0);

  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/\s*\([^)]*\)\s*$/, '').replace(/^([^,]+),\s*(.+)$/, '$2 $1').replace(/[.'’]/g, '').replace(/-/g, ' ').replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/\s+/g, ' ').trim();
  const short = (n) => { const w = norm(n).split(' '); return w.length > 1 ? w[0][0] + ' ' + w.slice(1).join(' ') : w[0]; };
  const imp = (o) => o > 0 ? 100 / (o + 100) : -o / (-o + 100);
  const amStr = (o) => Odds.px(o);
  // A prediction market's price also shows as the app shows it, a percentage (Kalshi, Polymarket, Novig: +129 43.5%, Ron
  // 11/11); every other book prints the price only.
  const PM = new Set(['kalshi', 'polymarket_us', 'polymarket', 'novig']);
  // American odds reach the page rounded, so the chance is snapped back onto the venue's grid (Kalshi / Polymarket a cent;
  // Novig half a cent, a tenth under 10c and over 90c: plays.mjs TICK) to print exactly what the app shows
  const pmPct = (b, o) => { const q = (o > 0 ? 100 / (o + 100) : -o / (-o + 100)) * 100, st = b !== 'novig' ? 1 : q < 10 || q > 90 ? 0.1 : 0.5;
    return (Math.round(q / st) * st).toFixed(1).replace(/\.0$/, '') + '%'; };
  // American first, the app's percentage beside it (Ron: "not solely % odds, just next to american"): text for chips and
  // tooltips, a small second figure in price cells
  const bpx = (b, o) => o == null || !isFinite(o) ? '—' : PM.has(b) ? `${amStr(o)} (${pmPct(b, o)})` : amStr(o);
  const hbpx = (b, o) => o == null || !isFinite(o) ? '—' : PM.has(b) ? `${amStr(o)}<small class="pm-pct">${pmPct(b, o)}</small>` : amStr(o);
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function index(board) {
    const ix = { full: new Map(), short: new Map(), id: new Map() };   // id: soccer's board carries ESPN's ids, the page's own
    for (const g of board.games) for (const p of g.players) {
      const t = Date.parse(g.start);
      ix.id.set(`${g.id}|${p.id}`, { g, p, t });
      for (const [map, k] of [[ix.full, norm(p.n)], [ix.short, short(p.n)]]) (map.get(k) || map.set(k, []).get(k)).push({ g, p, t });
    }
    return ix;
  }
  // his line on the board: same name, a game within 12h of ours, team to break a tie. SmartStake tags a name it
  // shares with another player ("Chase Brown (CAN)"), so norm drops a trailing (...); the initial + surname
  // fallback must also be his team, or a lone "C Brown" on the slate (Camden Brown, DAL) takes his row
  // his board entry, { g, p } (find: just the player)
  const find = (row, sp) => findE(row, sp)?.p ?? null;
  function findE(row, sp) {
    const idx = !sp || sp === sport ? S[sport]?.idx : S[sp]?.idx;
    if (!idx || !row?.name) return null;
    if (row.pid) return idx.id.get(row.pid) || null;               // 'game|player', on boards that share the page's ids (soccer)
    const t = typeof row.start === 'number' ? row.start : Date.parse(row.start || '');
    const pick = (list) => {
      let c = (list || []).filter(x => !t || Math.abs(x.t - t) < 12 * 3600e3);
      if (c.length > 1 && row.team) { const same = c.filter(x => x.p.t === row.team); if (same.length) c = same; }
      // same name, same team: a defenceman vs a forward (Vancouver's two Elias Petterssons)
      if (c.length > 1 && row.pos) { const d = (x) => /^D/.test(x || ''); const same = c.filter(x => d(x.p.pos) === d(row.pos)); if (same.length) c = same; }
      return c.length ? c[0] : null;
    };
    return pick(idx.full.get(norm(row.name))) || (() => {
      const s = (idx.short.get(short(row.name)) || []).filter(x => !row.team || !x.p.t || x.p.t === row.team);
      return s.length === 1 ? pick(s) : null;
    })();
  }

  // mf: a leg's market fair from Ron's Plays (the Over/Yes side), used where this rung's own market is thin (no fair, or
  // under 3 books, or one-sided): Plays priced it off the ladder, and the slip has to agree with the card it came from (11/12)
  function view(row, mkt, p, side, sp, mf) {
    const e = findE(row, sp), m = e?.p.m?.[mkt];
    if (!m) return null;
    const yes = side !== 'no', ours = yes ? p : 1 - p;
    // a thin rung (the server's ladderize decided, by Plays' rule): the ladder fair, the same one Plays uses; before the
    // server has it, a Plays leg's own; else the rung's own books
    const thin = m.f == null || m.how !== 'two' || (m.nf ?? 0) < 3;
    const fY = m.lf > 0 && m.lf < 1 ? m.lf : mf > 0 && mf < 1 && thin ? mf : m.f, lad = fY !== m.f;
    const fair = fY == null ? null : yes ? fY : 1 - fY;
    const best = bestOf(e, mkt, yes, sp), none = best || !(yes ? m.y : m.n) ? null : S[sp || sport]?.px ? 'mine' : 'px';   // none: a book posts it, but not one of yours ('px': your books' prices didn't load)
    const us = best && ours > 0 ? ours / best.e - 1 : null;
    const mev = best && fair != null ? fair / best.e - 1 : null;
    const wt = m.w != null ? { w: m.w, trust: 'soccer closes, Aug to Nov' } : weightOf(sp || sport, mkt), w = wt?.w ?? 0.5;   // m.w: the board's own weight (soccer's moves once lineups are in)
    const blend = fair == null ? null : sg(w * lg(ours) + (1 - w) * lg(fair));
    const evb = best && blend != null ? blend / best.e - 1 : null;
    return { m, fair, best, ev: us, mev, blend, w, wt, evb, agree: us > 0 && mev > 0, side: yes ? 'yes' : 'no', lad, none };
  }
  const lg = (q) => { q = Math.min(0.999, Math.max(0.001, q)); return Math.log(q / (1 - q)); }, sg = (z) => 1 / (1 + Math.exp(-z));
  const blendTip = (v) => `${Math.round(v.w * 100)}% Ron, ${100 - Math.round(v.w * 100)}% market, in log-odds: ${v.wt ? `the weight our model earned in this market on closing lines (${v.wt.trust})` : 'no grade for this market yet, so an even split'}`;
  const pc = (x) => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x * 100).toFixed(1) + '%';
  // the tooltip: what the market alone says at that price
  const evTip = (v) => v.mev == null ? 'EV against our fair. No market fair here (no book posts both sides).'
    : `EV at the best price. Ron ${pc(v.ev)} · blend ${pc(v.evb)} · market ${pc(v.mev)}.${v.agree ? ' Ron and the market both say +EV.' : ''}`;

  // Soccer (12/28): some books void the bet unless he STARTS (the board's books carry vs, the markets it's so for). Such a price is worth
  // its payout x P(if he starts) over P(if he plays), m.sk = [yes, no], against our if-he-plays price; costM is cost() with that in.
  const voidsSub = (b, mkt, sp) => (sp || sport) === 'soccer' && !!info(b)?.vs?.split(' ').includes(String(mkt).split('@')[0]);
  const costM = (b, o, sp, m, mkt, yes) => cost(b, o, sp || sport) / (m?.sk && voidsSub(b, mkt, sp) ? m.sk[yes ? 0 : 1] : 1);
  const info = (b) => B?.books?.[b] || Object.values(S).map(x => x.B.books?.[b]).find(Boolean) || null;
  // an opt-in book (the board's opt flag, 11/16: Hard Rock, which Ron bets only in VA) is hidden until he turns it on in My books
  const optOff = (bk) => !!info(bk)?.opt;
  // ── Your books (12/27, a user's ask: "you have no way of turning ones off that you don't have"). Settings (settings.js, the gear
  // by the light/dark button) keeps the books a visitor has in localStorage (ronBooks, a list of ids; none = every book). Every
  // best price, EV and +EV list, a card's main line and the parlay slip then use only those. The market's fair still counts every
  // book: it says what the line is worth, not where to bet it. Ron's Plays keeps its own Books filter.
  // The board carries one best price a side, so with a list set the page also reads the sport's bare prices (<sport>-px.json).
  const BKEY = 'ronBooks';
  let mine = null;
  const readBooks = () => { try { const v = JSON.parse(localStorage.getItem(BKEY) || 'null'); mine = Array.isArray(v) ? new Set(v.filter(b => /^[a-z0-9_]{2,30}$/.test(b))) : null; } catch (e) { mine = null; } };
  // One list for every page (12/31, Ron: "we have book settings/filters in multiple places"). Ron's Plays kept its own until then: it
  // moves here once. With no list here it becomes the list; with one, this list wins and that one stays on Plays as its Show only.
  try {
    if (!localStorage.getItem('ronBooks1')) {
      const F = JSON.parse(localStorage.getItem('rpF') || 'null'), l = Array.isArray(F?.books) ? F.books.filter(b => /^[a-z0-9_]{2,30}$/.test(b)) : [];
      if (F?.books && !(l.length && localStorage.getItem(BKEY))) { if (l.length) localStorage.setItem(BKEY, JSON.stringify(l)); F.books = null; localStorage.setItem('rpF', JSON.stringify(F)); }
      localStorage.setItem('ronBooks1', '1');
    }
  } catch (e) {}
  readBooks();
  const bookOff = (b) => mine ? !mine.has(b) : optOff(b);
  // the best price among your books: the board's own when it's at one of them, else the cheapest of theirs, fees in
  function bestOf(e, mkt, yes, sp) {
    const m = e.p.m[mkt], top = yes ? m.y : m.n;
    if (!mine) return top;
    const at = top && mine.has(top.b) ? top : null, X = S[sp || sport]?.px, a = X?.g?.[e.g.id]?.[e.p.id]?.[mkt];
    let best = at;
    // an opt-in book (Hard Rock) is never the board's best, so it's checked even when the board's is yours
    if (a) for (let i = 0; i < a.length; i += 3) {
      const b = X.b[a[i]], o = a[i + (yes ? 1 : 2)];
      if (!o || !mine.has(b) || b === at?.b || (at && !info(b)?.opt)) continue;
      const c = costM(b, o, sp, m, mkt, yes);
      if (!best || c < best.e) best = { o, e: c, b, x: null };
    }
    return best;
  }
  const loadPx = async (sp) => {
    try { const r = await fetch(src.px(sp), fopt), j = r.ok ? await r.json() : null; return j && Date.now() - j.at < 30 * 60e3 ? j : null; } catch (e) { return null; }
  };
  const booksBtn = () => `<button class="pbf-chip ol-books${mine ? ' set' : ''}" onclick="event.stopPropagation();RonChrome.settings()" title="Pick the books you have: best prices, EV and the parlay slip then use only those">My books${mine ? ` · ${mine.size}` : ''}</button>`;
  // Settings closed with a new list (or another tab saved one): fetch what it needs, then redraw every board drawn so far
  async function booksChanged() {
    readBooks(); window.dispatchEvent(new Event('ronbooks'));       // Ron's Plays redraws on it
    if (mine) await Promise.all(Object.keys(S).map(async (sp) => { S[sp].px = await loadPx(sp) || S[sp].px; }));
    for (const f of views.values()) try { f(); } catch (e) { console.error(e); }
    window.RonSlate?.redraw?.();
    if (window.PARLAY?.legs?.length) window.parRender?.();
    paint();
  }
  function setBooks(list) { try { if (list) localStorage.setItem(BKEY, JSON.stringify(list)); else localStorage.removeItem(BKEY); } catch (e) {} return booksChanged(); }
  window.addEventListener('storage', (e) => { if (e.key === BKEY) booksChanged(); });
  const NONE = { mine: 'None of your books post this', px: "Your books' prices didn't load" };
  const book = (b) => info(b)?.n || b;
  // the book's logo (Google's favicon for its site); no site, or the image fails, shows its initial
  const badLogo = new Set();
  function logo(b) {
    const d = !badLogo.has(info(b)?.d) && info(b)?.d, n = book(b), ch = esc((n[0] || '?').replace(/[^\w]/, '?'));
    // Caesars: the sportsbook's green trophy (Google's favicon for caesars.com is the casino laurel; Ron 11/16)
    if (RON_BOOK_LOGO[b]) return `<img class="ol-lg" src="${RON_BOOK_LOGO[b]}" alt="" loading="lazy">`;
    return d ? `<img class="ol-lg" src="https://www.google.com/s2/favicons?domain=${d}&sz=64" alt=""" loading="lazy" onerror="RonLive.badLogo('${d}');this.replaceWith(Object.assign(document.createElement('span'),{className:'ol-lg ol-lt',textContent:'${ch}'}))">`
      : `<span class="ol-lg ol-lt">${ch}</span>`;
  }

  function tip(v) {
    const n = nBooks(v);
    if (v.none) return NONE[v.none];
    return `${n} book${n === 1 ? '' : 's'} post this${v.best?.x ? `; max bet at ${book(v.best.b)}: $${Math.round(v.best.x).toLocaleString()}` : ''}\nClick for every book and how the market fair is made`;
  }
  const evHtml = (v) => v?.ev == null ? '<span class="ol-na">—</span>'
    : `<span class="ol-ev ${v.ev > 0 ? 'pos' : 'neg'}" title="${esc(evTip(v))}">${pc(v.ev)}</span>${v.agree ? '<span class="ol-ok" title="The market agrees: its fair says +EV too">✓</span>' : ''}`;
  const ev2Html = (e, t) => e == null ? '<span class="ol-na">—</span>' : `<span class="ol-ev ${e > 0 ? 'pos' : 'neg'}" title="${esc(t)}">${pc(e)}</span>`;
  const evmHtml = (v) => ev2Html(v?.mev, "EV against the market's devigged fair at the best price");
  const evbHtml = (v) => v?.evb == null ? '<span class="ol-na">—</span>' : ev2Html(v.evb, 'EV against the blend at the best price: ' + blendTip(v));
  const blendHtml = (v) => v?.blend == null ? '<span class="ol-na">—</span>' : `<span title="${esc(blendTip(v))}">${Odds.am(v.blend)}</span><small>${Odds.pct(v.blend)}</small>`;
  const HTML = { mkt: (v) => mktHtml(v), blend: blendHtml, best: (v) => bestHtml(v), ev: evHtml, evm: evmHtml, evb: evbHtml };
  // price over its implied chance; the best price over its book
  const bestHtml = (v) => !v?.best ? '<span class="ol-na">—</span>' : `<span class="ol-bp">${logo(v.best.b)}${hbpx(v.best.b, v.best.o)}</span><small>${esc(book(v.best.b))}</small>`;
  const mktHtml = (v) => v?.fair == null ? '<span class="ol-na">—</span>' : v.lad
    ? `<span title="${esc(`Ladder: too few books post this line, so the market's fair here is moved from the nearest well-traded line${v.m.ln ? ` (${v.m.ln} books)` : ''} by our model's shape, the way Ron's Plays prices it`)}">${Odds.am(v.fair)}<small class="ol-lad"> lad</small></span><small>${Odds.pct(v.fair)}</small>`
    : `<span${v.m.fe ? ' title="An estimate: no book posts both sides"' : ''}>${Odds.am(v.fair)}${v.m.fe ? '~' : ''}</span><small>${Odds.pct(v.fair)}</small>`;

  // what a cell / strip / modal needs to find its market again: [name, team, start, mkt, p, side, pos, sport]
  const key = (row, mkt, p, side, sp) => esc(JSON.stringify([row.name, row.team || '', row.start || '', mkt, p, side || 'yes', row.pos || '', sp || sport, ...(row.pid ? [row.pid] : [])]));
  const rowOf = (a) => ({ name: a[0], team: a[1], start: a[2], pos: a[6], pid: a[8] });
  // what a board's click-to-sort (board.js) sorts these cells on: the market's chance, the best price's, the edge
  const svOf = (v, kind) => ({ mkt: v?.fair, blend: v?.blend, best: v?.best?.e, ev: v?.ev, evm: v?.mev, evb: v?.evb })[kind] ?? null;
  const sv = (v, kind) => { const x = svOf(v, kind); return x == null ? '' : ` data-sv="${x}"`; };
  function cells(row, mkt, p, side) {
    const v = view(row, mkt, p, side), k = key(row, mkt, p, side), t = v ? ` title="${esc(tip(v))}"` : '';
    const go = v ? ' onclick="event.stopPropagation();RonLive.open(this)"' : '';
    const td = (kind, cls, extra = '') => `<td class="num ol-c${cls}" data-ol="${kind}" data-k="${k}"${sv(v, kind)}${extra}>${HTML[kind](v)}</td>`;
    // the blend sits between the page's Ron column and the market's, as it does between the two
    return td('blend', ' ol-click', go) + td('mkt', ' ol-click', go) + td('best', ' ol-best ol-click', t + go) + td('ev', ' ol-evc') + td('evb', ' ol-evc') + td('evm', ' ol-evc');
  }
  // a card's market strip, along its foot: the best book and price, the edge, the market's own fair
  const cardInner = (v) => !v?.best ? `<span class="ol-na">${v?.none ? NONE[v.none] : 'No book has posted this yet'}</span>`
    : `<span class="ol-bk">${logo(v.best.b)}<b>${hbpx(v.best.b, v.best.o)}</b><span class="ol-bn">${esc(book(v.best.b))}</span></span>`
    + (v.fair != null ? `<span class="ol-mkt">Mkt <b>${Odds.am(v.fair)}</b> ${Odds.pct(v.fair)}${v.m.fe ? '<i title="An estimate: no book posts both sides">~</i>' : ''}</span>`
       : nBooks(v) === 1 ? '<span class="ol-mkt" title="Only one book has posted this: no market to check it against">one book</span>' : '')
    + (v.ev == null ? '' : `<span class="ol-pill ${v.ev > 0 ? 'pos' : 'neg'}" title="${esc(evTip(v))}">${pc(v.ev)} EV${v.agree ? ' ✓' : ''}</span>`)
    + (v.mev == null ? '' : `<span class="ol-mkt ol-evs" title="${esc(evTip(v))}">Blend <b class="ol-ev ${v.evb > 0 ? 'pos' : 'neg'}">${pc(v.evb)}</b> · Mkt <b class="ol-ev ${v.mev > 0 ? 'pos' : 'neg'}">${pc(v.mev)}</b></span>`)
    + '<span class="ol-more" aria-hidden="true">›</span>';
  const nBooks = (v) => (v.side === 'yes' ? v.m.cy : v.m.cn) ?? 0;
  // one ladder rung's market: the best book's logo and price, and its EV against our fair ('' when no book posts it)
  function rung(row, mkt, p, side) {
    const v = B && view(row, mkt, p, side);
    if (!v?.best) return '';
    return `${logo(v.best.b)}<b title="${esc(book(v.best.b))}">${hbpx(v.best.b, v.best.o)}</b>${v.ev == null ? '' : `<span class="ol-ev ${v.ev > 0 ? 'pos' : 'neg'}">${pc(v.ev)}${v.agree ? '✓' : ''}</span>`}`;
  }
  /**
   * A ladder card's odds (ladder.js): the books' main line to mark, each rung's best price, and the market panel,
   * for the selected line when a book posts it, else for the main line. over(x) is our chance of going over x.
   * Off the odds build (no board) it's all empty, and the card is the public site's.
   */
  function ladder(row, fam, { pick, line, over }) {
    const mark = B ? mainLine(row, fam, pick) : null;
    if (mark == null) return { mark: null, price: null, panel: '' };
    const price = (x, sd) => rung(row, `${fam}@${x}`, over(x), sd);
    const posted = (x) => price(x, 'yes') || price(x, 'no');
    const L = line !== mark && posted(line) ? line : mark, p = over(L);
    const o = card(row, `${fam}@${L}`, p, 'yes'), u = card(row, `${fam}@${L}`, p, 'no');
    if (!o && !u) return { mark, price, panel: '' };
    const head = L === mark ? `The market's line: ${L}` : `The market at ${L}`;
    const note = L === mark ? `${sport === 'soccer' ? 'The line closest to even that most books post (Overs only)' : 'The line the most books post both sides of'}. Ours is ${pick}${L === pick ? ', the same' : ''}` : `An alt line; the books' main line is ${mark}`;
    const panel = `<section class="ydm-panel ol-lm"><h4>${head}</h4><p class="ydl-help">${note}: we say ${Odds.pct(p)} over ${L}.</p>
      <div class="ol-lm-s"><span class="u-sd o">O ${L}</span>${o}</div><div class="ol-lm-s"><span class="u-sd u">U ${L}</span>${u}</div></section>`;
    return { mark, price, panel };
  }
  // ── A board card's headline (Ron 11/10: "EV should be the headline", not our fair or projection; he finds
  // mispriced lines, he doesn't pick winners). The big number is EV against the blend at the best price. It lights
  // only when Ron and the market both say +EV: blend-only edges lost 8.3% on closes, both-agree made 6.0% (lanes.py).
  // Under it the side, the best book and price; our fair is the small print. No book: no headline, just our fair.
  function headHtml(v, a) {
    const [, , , mkt, p, side] = a, yes = side !== 'no', ours = yes ? p : 1 - p, L = String(mkt).split('@')[1];
    const sd = L != null ? `${yes ? 'O' : 'U'} ${L}` : yes ? '' : 'No';
    const fair = `<span class="ol-hd-f">fair ${Odds.am(ours)} · ${Odds.pct(ours)}</span>`;
    if (!v?.best) return `<span class="ol-hd-ev none" title="Our fair: ${v?.none ? NONE[v.none] : 'no book has posted this yet'}, so no edge to show">${Odds.am(ours)}<small>fair</small></span><span class="ol-hd-bk">${sd ? `<b>${sd}</b>` : ''}${v?.none === 'mine' ? 'not at your books' : v?.none ? 'no prices' : 'no book yet'}</span><span class="ol-hd-f">${Odds.pct(ours)}</span>`;
    // green needs a real two-sided market fair: an estimated one (Yes-only books, v.m.fe) is the Plays gate's no too
    // (one-sided fairs filled the closes study with fake +EV longshots); it prints grey with a ~
    const e = v.evb ?? v.ev, est = !!v.m.fe, lit = v.agree && e > 0 && !est;
    const cls = lit ? 'lit' : e > 0 ? 'soft' : 'neg';
    const t = lit ? 'Ron and the market both say +EV at this price' : e > 0 && est && v.agree ? "The market's fair here is an estimate (no book posts the No side), so it isn't a Plays pick"
      : e > 0 ? 'Only the blend says +EV here: Ron and the market disagree (blend-only edges lost on closes)' : 'No edge at the best price';
    return `<span class="ol-hd-ev ${cls}" title="${esc(t + '. ' + evTip(v))}">${pc(e)}<small>EV${lit ? ' ✓' : est && e > 0 ? ' ~' : ''}</small></span>`
      + `<span class="ol-hd-bk">${sd ? `<b>${sd}</b>` : ''}${logo(v.best.b)}${hbpx(v.best.b, v.best.o)}</span>${fair}`;
  }
  function head(row, mkt, p, side) {
    const k = key(row, mkt, p, side), a = [row.name, row.team || '', row.start || '', mkt, p, side || 'yes'];
    // tap it for every book and how the market fair is made (the card's strip did this; the headline replaces it)
    return `<div class="ol-hd ol-click" data-ol="head" data-k="${k}" onclick="event.stopPropagation();RonLive.open(this)" title="Every book on this line">${headHtml(B && view(row, mkt, p, side), a)}</div>`;
  }
  function card(row, mkt, p, side) {
    if (!B) return '';
    const v = view(row, mkt, p, side);
    // a game under way has no pregame prices: say nothing rather than "no book yet"
    if (!v?.best && row.start && (typeof row.start === 'number' ? row.start : Date.parse(row.start)) < Date.now()) return '';
    return `<div class="ol-strip${v?.best ? ' ol-click' : ''}" data-ol="card" data-k="${key(row, mkt, p, side)}"${v?.best ? ' onclick="event.stopPropagation();RonLive.open(this)" title="See every book and how the market fair is made"' : ''}>${cardInner(v)}</div>`;
  }
  function th(sortCell) {
    if (!B) return '';
    const mt = "The market's own fair price: every book holding both sides, devigged, the median", bt = mine ? 'The longest price at your books (taker fees in)' : 'The longest price at any book (taker fees in)';
    const H = [['blend', 'Blend', "Ron and the market's fair mixed in log-odds, weighted by what our model earned in this market on closing lines (no grade: 50/50)"], ['mkt', 'Market', mt], ['best', 'Best', bt],
      ['ev', 'EV Ron', 'EV against our fair at the best price: our chance × its payout − 1. ✓ = the market says +EV too'],
      ['evb', 'EV Blend', 'EV against the blend at the best price'], ['evm', 'EV Mkt', "EV against the market's devigged fair at the best price"]];
    return H.map(([k, l, t]) => sortCell ? sortCell(k, l, t) : `<th class="static num" title="${esc(t)}">${l}</th>`).join('');
  }
  // An O/U on a player card is priced at our own near-even line, which books may not post. Move it to
  // the market's main line: the one the most books post both sides of (then the most books at all, then
  // the nearest to ours), and price ours there with r.ol.at(L) -> { p, leg }. r.ol is { mkt } for a
  // yes/no market or { fam, at } for an O/U; r.line is ours ('o2.5'). Adds r.olm, the board key.
  // the books' main line of an O/U family for one player (most books posting both sides, then the most books at all,
  // then the nearest to `near`), or null when no book posts the family
  function mainLine(row, fam, near = 0) {
    if (!B) return null;
    const e = findE(row);
    let top = null, M = Object.entries(e?.p.m || {}).filter(([k]) => k.startsWith(fam + '@'));
    // your books only: a line none of them posts isn't one you can bet, unless they post nothing here at all
    if (mine) { const own = M.filter(([k]) => bestOf(e, k, true) || bestOf(e, k, false)); if (own.length) M = own; }
    for (const [k, m] of M) {
      const L = +k.slice(fam.length + 1);
      const s = [m.how === 'two' ? m.nf : 0, m.cy ?? 0, -Math.abs(L - near)];
      const i = top ? s.findIndex((v, j) => v !== top.s[j]) : 0;
      if (!top || (i >= 0 && s[i] > top.s[i])) top = { L, s };
    }
    // soccer: every book posts a whole ladder of Overs and no Unders, so the most-posted line is just the lowest. His line is the
    // one nearest ours among those nearly as many books post
    if (sport === 'soccer' && top && !top.s[0]) {
      const L = M.filter(([, m]) => (m.cy ?? 0) >= Math.max(1, 0.6 * top.s[1])).map(([k]) => +k.slice(fam.length + 1));
      return L.sort((a, b) => Math.abs(a - near) - Math.abs(b - near) || a - b)[0] ?? top.L;
    }
    return top ? top.L : null;
  }
  function lineUp(row, r) {
    if (!B || !r?.ol) return r;
    if (r.ol.mkt) return { ...r, olm: r.ol.mkt };
    const fam = r.ol.fam, ours = parseFloat(String(r.line).replace(/^o/, ''));
    const L = mainLine(row, fam, ours), top = L == null ? null : { L };
    if (!top || top.L === ours) return { ...r, olm: `${fam}@${ours}` };
    const x = r.ol.at(top.L);
    return x?.p != null ? { ...r, line: 'o' + top.L, p: x.p, leg: x.leg ?? r.leg, olm: `${fam}@${top.L}` } : { ...r, olm: `${fam}@${ours}` };
  }
  // A board row by its parlay leg (a row's leg already names its market, line and side), for boards
  // that build legs: the cells, the card strip and the EV, and the books' line in Best-line mode
  // (at(L) is our over chance at L; null when the books' line is ours or no book posts one).
  const legArgs = (leg) => { const x = legOf({ ...leg, sp: leg?.sp || sport }); return x && [x.row, x.mkt, x.p, x.side, x.sp, leg?.mf]; };
  // the slip's market fair for Copy for tracker: each leg's devigged market chance multiplied, null unless every leg has one
  // the slip's market and blend fairs: each leg's multiplied, then moved by the same correlation our fair took
  // (our copula fair over our legs multiplied), so a same-game stack isn't priced as independent on two of three
  // A leg's market and blend fairs, held past the game's listed start. Books and SmartStake pull a game's pregame
  // prices at its LISTED start, often minutes before the real tip, while the book you're betting still deals (11/09:
  // a slip copied at 7:01 for 7:00-listed games lost every market fair). So each leg's last pregame fairs are kept
  // and stand in for up to HELD_MS after the listed start; never for a leg first seen after it. In memory and
  // sessionStorage (a reload keeps them), never sent anywhere.
  const HELD_MS = 20 * 60e3, HELD = new Map();
  try { for (const [k, v] of JSON.parse(sessionStorage.getItem('ron-held-fairs') || '[]')) HELD.set(k, v); } catch {}
  function legFairs(l) {
    const a = legArgs(l), v = a && view(...a), st = Date.parse(l?.st || ''), now = Date.now();
    if (v?.fair != null && v.blend != null) {
      if (!(st <= now)) { HELD.set(l.k, { fair: v.fair, blend: v.blend, at: now });
        try { sessionStorage.setItem('ron-held-fairs', JSON.stringify([...HELD].filter(([, h]) => now - h.at < 6 * 3600e3))); } catch {} }
      return { fair: v.fair, blend: v.blend };
    }
    const h = HELD.get(l?.k);
    return h && st <= now && now - st < HELD_MS && h.at <= st + 60e3 ? { fair: h.fair, blend: h.blend, held: true } : null;
  }
  function slipFairs(legs, p) {
    if (!Object.keys(S).length || !legs?.length || !(p > 0)) return null;
    let naive = 1, m = 1, b = 1;
    for (const l of legs) { const v = legFairs(l); if (v?.fair == null || v.blend == null) return null; naive *= l.p; m *= v.fair; b *= v.blend; }
    const r = p / naive;
    return { mkt: Math.min(0.999, m * r), blend: Math.min(0.999, b * r) };
  }
  const slipMkt = (legs) => { if (!Object.keys(S).length || !legs?.length) return null;
    let p = 1; for (const l of legs) { const v = legFairs(l); if (v?.fair == null) return null; p *= v.fair; } return p; };
  // a leg's own market on the board (mybets.js): the ids its result and close come back under, and its fairs
  function legRef(l) {
    const a = legArgs(l), e = a && findE(a[0], a[4]); if (!e) return null;
    const v = legFairs(l), w = view(...a);
    return { g: e.g.id, p: e.p.id, m: a[1], side: a[3], start: e.g.start, f: v?.fair ?? null, b: v?.blend ?? null, w: w?.w ?? null };
  }
  const legCells = (leg) => { const a = B && legArgs(leg); return a ? cells(...a) : B ? cells({ name: '' }, '', 0, 'yes') : ''; };
  const legCard = (leg) => { const a = B && legArgs(leg); return a ? card(...a) : ''; };
  const legEv = (leg) => { const a = B && legArgs(leg); return a ? ev(...a) : -Infinity; };
  const legEvB = (leg) => { const a = B && legArgs(leg); return a ? evB(...a) : -Infinity; };
  // a leg's card headline ('' when the leg isn't a market we price, so the page keeps its own price block)
  const legHead = (leg) => { const a = B && legArgs(leg); return a ? head(...a) : ''; };
  const keepLeg = (leg) => { const a = B && legArgs(leg); return !!a && passV(view(...a)); };
  function legLine(leg, at) {
    const x = B && legOf({ ...leg, sp: leg?.sp || sport }); if (!x || !x.mkt.includes('@')) return null;
    const [fam, L0] = x.mkt.split('@'), r = lineUp(x.row, { line: 'o' + L0, p: x.p, ol: { fam, at: (L) => ({ p: at(L) }) } });
    return r.line === 'o' + L0 || r.p == null ? null : { L: +r.line.slice(1), p: r.p };
  }
  // The board tables' bands (board.js uiBand) count the page's own columns. With odds on, a table's Market /
  // Best / EV sit inside its Price band, so once a table is drawn, widen that band and its colgroup by the
  // columns the header row has beyond the band's, and call it Odds & value. Boards that price no market add none.
  let fitQ = 0;
  function fitBands() {
    fitQ = 0;
    for (const t of document.querySelectorAll('table.u-tbl')) {
      const band = t.querySelector('thead tr.u-band'), head = band?.nextElementSibling, px = band?.querySelector('.u-b-price');
      if (!head || !px) continue;
      const n = (tr) => [...tr.cells].reduce((a, c) => a + c.colSpan, 0), extra = n(head) - n(band);
      if (extra <= 0) continue;
      px.colSpan += extra; px.textContent = 'Odds & value';
      const cols = t.querySelectorAll('colgroup col.u-g-price'), last = cols[cols.length - 1];
      if (!last) continue;
      if (cols.length > 1) last.span += extra; else last.insertAdjacentHTML('afterend', `<col span="${extra}" class="u-g-price">`);
    }
  }
  new MutationObserver(() => { if (!fitQ) fitQ = requestAnimationFrame(fitBands); }).observe(document.documentElement, { childList: true, subtree: true });
  function ev(row, mkt, p, side) { const v = B && view(row, mkt, p, side); return v?.ev ?? -Infinity; }
  /** The +EV only filter: this row's best price beats the chosen fair (evMode). */
  function keep(row, mkt, p, side) { return passV(B && view(row, mkt, p, side)); }
  // for a table's own sort: the market fair's chance, and the best price's (a shorter price sorts first)
  function mktP(row, mkt, p, side) { const v = B && view(row, mkt, p, side); return v?.fair ?? -Infinity; }
  function bestP(row, mkt, p, side) { const v = B && view(row, mkt, p, side); return v?.best?.e ?? -Infinity; }
  function blendP(row, mkt, p, side) { const v = B && view(row, mkt, p, side); return v?.blend ?? -Infinity; }
  function evM(row, mkt, p, side) { const v = B && view(row, mkt, p, side); return v?.mev ?? -Infinity; }
  function evB(row, mkt, p, side) { const v = B && view(row, mkt, p, side); return v?.evb ?? -Infinity; }

  // ── The market, one row at a time: every book's price, what each one says the fair is, and how the
  // median was made. Opened from a card's strip or the table's Mkt / Best cells; it refills as prices move.
  const LABEL = {
    nhl: { any: 'Anytime goal', g2: '2+ goals', g3: 'Hat trick', first: 'First goal', last: 'Last goal', p1: '1st-period goal' },
    nfl: { any: 'Anytime TD', td2: '2+ TDs', first: 'First TD', last: 'Last TD', pass2: 'Over 1.5 pass TDs' },
    nba: { dd: 'Double-double', td: 'Triple-double', first: 'First basket' },
    soccer: { any: 'Anytime goal', first: 'First goal', g2: '2+ goals', g3: 'Hat trick', ast: 'Assist', card: 'To be booked' },
  };
  const FAM = {
    nhl: { sog: 'Shots on goal', pts: 'Points', ast: 'Assists', ppp: 'PP points', blk: 'Blocked shots', sv: 'Saves' },
    nfl: { ypass: 'Passing yards', yrush: 'Rushing yards', yrec: 'Receiving yards', yrr: 'Rush + rec yards', rec: 'Receptions',
           cmp: 'Completions', int: 'Interceptions', kpts: 'Kicker points', kfgm: 'FG made', kpatm: 'PATs made' },
    soccer: { sh: 'Shots', sot: 'Shots on target' },
    nba: { pts: 'Points', reb: 'Rebounds', ast: 'Assists', '3pm': 'Threes', pra: 'PRA', stl: 'Steals', blk: 'Blocks', stk: 'Steals + blocks' },
  };
  const label = (mkt, sp = sport) => { const [f, L] = mkt.split('@'); return L == null ? LABEL[sp]?.[mkt] || mkt : `${FAM[sp]?.[f] || f} ${L}`; };
  const FEE = { kalshi: 0.07, polymarket_us: 0.11, polymarket: 0.11 };          // Polymarket: 0.11 is an app user under $10,000 a month (docs.polymarket.us/fees, 12/30); 0.0695 is API traders' (odds-core polyFee)
  // Novig's pre-game taker fee from 12/01/2026, 0.03 x P(1-P) a contract (docs.novig.com fees; odds-core novigFee)
  const NOVIG_FROM = Date.parse('2026-12-01T05:00:00Z');
  const feeOf = (b) => FEE[b] ?? (b === 'novig' && Date.now() >= NOVIG_FROM ? 0.03 : 0);
  const FEE2 = { prophetx: 'Taker fee 0.025 × P(1−P) a contract', betopenly: '1% of winnings', cdna: 'Taker fee 0.07 × P(1−P) a contract' };
  // the fee tag beside a book's name: Kalshi / Polymarket always, Novig too (its pre-game taker fee starts 12/01, Ron 11/25: show it like the others)
  const feeTag = (b) => FEE2[b] ? `<small title="${FEE2[b]}; the price is before it, the EV after">&nbsp;fee</small>` : feeOf(b) || b === 'novig' ? `<small title="${b === 'novig' ? (Date.now() >= NOVIG_FROM ? 'Taker fee 0.03 × P(1−P) a contract pre-game (0.06 live); the price is before it, the EV after' : 'Taker fee from 12/1: 0.03 × P(1−P) a contract pre-game (0.06 live). Free until then') : 'Taker fee on the price paid; the price is before it, the EV after'}">&nbsp;fee</small>` : '';
  // what $1 of payout costs at this price, fees in: the same rules as the board's own best (odds-core feeDec, where each fee's
  // source is). 12/27: ProphetX, BetOpenly and Crypto.com were missing here, so The Market's EV ran high for them
  const cost = (b, o, sp) => {
    const q = imp(o);
    if (b === 'betopenly') return 1 / (1 + (1 / q - 1) * 0.99);
    const f = b === 'cdna' ? 0.07 : b === 'prophetx' ? 0.025 : feeOf(b);      // ProphetX: every sport since 12/09 (its fee sheet 1.1)
    return f ? q + f * q * (1 - q) : q;
  };
  // every book's row for the open market, fetched when it opens and on each poll after
  let openArgs = null, rowsOf = null, showOff = false;   // showOff: The Market lists the books you don't have too
  // Ron's Plays' weight on ours per market, graded against the closes (odds-viewer plays-weights.json via the odds server),
  // for The Market's Blend row. Keyed the Odds API way: league|market.
  const WLEAGUE = { nhl: 'icehockey_nhl', nfl: 'americanfootball_nfl', nba: 'basketball_nba' };
  const WKEY = {
    nhl: { any: 'player_goals', g2: 'player_goals', g3: 'player_goals', p1: 'player_goals', first: 'player_goal_scorer_first', last: 'player_goal_scorer_last',
           sog: 'player_shots_on_goal', pts: 'player_points', ast: 'player_assists', ppp: 'player_power_play_points', blk: 'player_blocked_shots', sv: 'player_total_saves' },
    nfl: { any: 'player_anytime_td', td2: 'player_tds_over', first: 'player_1st_td', last: 'player_last_td', pass2: 'player_pass_tds',
           ypass: 'player_pass_yds', yrush: 'player_rush_yds', yrec: 'player_reception_yds', yrr: 'player_rush_reception_yds', rec: 'player_receptions',
           cmp: 'player_pass_completions', int: 'player_pass_interceptions', kpts: 'player_kicking_points', kfgm: 'player_field_goals', kpatm: 'player_pats' },
    nba: { pts: 'player_points', reb: 'player_rebounds', ast: 'player_assists', '3pm': 'player_threes', pra: 'player_points_rebounds_assists',
           stl: 'player_steals', blk: 'player_blocks', stk: 'player_blocks_steals', dd: 'player_double_double', first: 'player_first_basket' },
  };
  let W = null;
  const loadW = () => { if (W) return; W = {}; fetch(src.weights(), fopt).then(r => r.json()).then(j => { W = j.markets || {}; paint(); }).catch(() => {}); };
  const weightOf = (sp, mkt) => { const k = WKEY[sp]?.[mkt.split('@')[0]]; return k ? W?.[`${WLEAGUE[sp]}|${k}`] || null : null; };
  // the modal's two tabs: Prices (every book now) and History (history.js: every book since it opened, with the fairs)
  let mTab = 'px';
  const loadHist = () => window.RonHistory ? Promise.resolve() : (loadHist.p ||= new Promise((ok) => { const s = document.createElement('script'); s.src = '/history.js'; s.onload = ok; s.onerror = ok; document.head.appendChild(s); }));
  function histTab(dlg, a, v) {
    const sp = a[7] || sport, e = findE(rowOf(a), sp), box = dlg.querySelector('.rh-box');
    if (!e) { box.innerHTML = '<div class="rh-load">This line isn\'t on the board, so its history can\'t be matched here.</div>'; return; }
    loadHist().then(() => window.RonHistory?.render(box, { sp, g: e.g.id, p: e.p.id, m: a[3], side: v?.side || (a[5] === 'no' ? 'no' : 'yes'), start: e.g.start, n: e.p.n }));
  }
  function setTab(t) { mTab = t; const d = document.querySelector('#ol-mkt-back [role="dialog"]'); if (d) d.dataset.tab = ''; fillModal(); }
  function open(el) {
    let a; try { a = JSON.parse(el.dataset.k); } catch (e) { return; }
    loadW();
    openArgs = a; rowsOf = null; mTab = 'px'; showOff = false;
    RonModal.open('ol-mkt-back', { cls: 'pm model-help-dialog ol-modal', label: 'The market for this bet', onClose: () => { openArgs = null; } });
    fillModal(); loadRows();
  }
  // every book's row for one market (the poll leaves them out)
  const GF = new Map();             // the public site's game files: url -> { at, p: Promise }
  async function marketRows(row, mkt, sp) {
    const e = findE(row, sp), pl = e?.p; if (!pl) return null;
    if (!local) {
      // the game's file, held 2 minutes (GitHub's copy changes every 5 at most)
      const u = `${PUB}${sp || sport}/${gameFile(e.g.id)}.json`, c = GF.get(u);
      if (!c || Date.now() - c.at > 120e3) GF.set(u, { at: Date.now(), p: fetch(u).then(r => r.ok ? r.json() : null).catch(() => null) });
      const j = await GF.get(u).p;
      return j?.p?.[pl.id]?.[mkt] || [];
    }
    try {
      const r = await fetch(`/api/odds/${sp || sport}/market?p=${encodeURIComponent(pl.id)}&m=${encodeURIComponent(mkt)}`, { cache: 'no-store' });
      return (await r.json()).all;
    } catch (e) { return null; }
  }
  async function loadRows() {
    const a = openArgs; if (!a) return;
    const all = await marketRows(rowOf(a), a[3], a[7]);
    if (all && openArgs === a) { rowsOf = { a, all }; fillModal(); }
  }
  // Novig prices its straights in percent (19% is +426), so its prices carry that beside them: the number to find in its app
  function fillModal() {
    const dlg = document.querySelector('#ol-mkt-back [role="dialog"]'); if (!dlg || !openArgs) return;
    const a = openArgs, v = view(rowOf(a), a[3], a[4], a[5], a[7]);
    const x = (html) => `<button class="pm-x" onclick="RonModal.close('ol-mkt-back')" aria-label="Close">×</button>${html}`;
    // (12/23) the History tab shows publicly too: history.js reads the snapshot's history there
    const tabs = `<div class="ol-tabs" role="tablist"><button role="tab" class="${mTab === 'px' ? 'on' : ''}" onclick="RonLive.tab('px')">Prices</button><button role="tab" class="${mTab === 'hist' ? 'on' : ''}" onclick="RonLive.tab('hist')">History</button></div>`;
    if (mTab === 'hist') {
      // drawn once per open: the live poll leaves the chart (and its hover) alone
      if (dlg.dataset.tab === 'hist') return;
      dlg.dataset.tab = 'hist'; dlg.classList.add('rh-wide');
      const yes = (v?.side || 'yes') === 'yes', ou = a[3].includes('@');
      dlg.innerHTML = x(`<div class="model-help-title">The market</div><div class="ol-sub">${esc(a[0])} · ${esc(label(a[3], a[7]))} · <b>${yes ? (ou ? 'Over' : 'Yes') : (ou ? 'Under' : 'No')}</b></div>${tabs}<div class="rh-box"></div>`);
      histTab(dlg, a, v); return;
    }
    dlg.dataset.tab = 'px'; dlg.classList.remove('rh-wide');
    if (!v) { dlg.innerHTML = x(`<div class="model-help-title">The market</div>${tabs}<p class="model-help-intro">No book has this one posted right now.</p>`); return; }
    const yes = v.side === 'yes', col = yes ? 1 : 2, ours = yes ? a[4] : 1 - a[4], m = v.m;
    const lab = label(a[3], a[7]), ou = a[3].includes('@'), Y = ou ? 'Over' : 'Yes', N = ou ? 'Under' : 'No';
    const pctx = (q) => (q * 100).toFixed(q < 0.1 ? 1 : 0) + '%';
    const all = rowsOf?.a === a ? rowsOf.all : null;
    const sp = a[7] || sport, posted = (all || []).filter(r => r[col] != null), offN = mine ? posted.filter(r => bookOff(r[0])).length : 0;
    const rows = posted.filter(r => !bookOff(r[0]) || (mine && showOff)).sort((p, q) => costM(p[0], p[col], sp, m, a[3], yes) - costM(q[0], q[col], sp, m, a[3], yes));
    const fairOf = (r) => r[3] == null ? null : yes ? r[3] : 1 - r[3];
    const how = {
      two: `Each book that posts <b>both</b> ${Y} and ${N} is devigged on its own (${m.dv === 'add' ? 'additive: the same points off both sides, which matched results on anytime TDs where power ran longshots too long' : 'the power method, which held up best on 36,000 closing lines'}), and the market fair is the <b>median of those ${m.nf}</b>. A book posting one side only can't say where its margin is, so it doesn't count toward it.`,
      field: `Every player in the game is on this list and exactly one wins it, so each book's <b>whole list</b> is devigged together (power) to ${Math.round((m.T || 1) * 100)}%, the share of games won by someone books list, once it lists at least ${m.min}. The market fair is the <b>median of ${m.nf} books</b>.`,
      est: ou ? `No book posts both sides of this line for him (often an alternate, Over only), so this is an <b>estimate</b>. Each book's Over is de-margined by how that book shades this market's other lines where a two-way fair exists (fair = its price<sup>k</sup>), and the market fair is the median of ${m.nf}.`
        : `No book posts both sides for him, so this is an <b>estimate</b>. Each book's Yes is de-margined by how that book shades this market where a two-way fair exists (fair = its price<sup>k</sup>, k fit on tonight's other players), and the market fair is the median of ${m.nf}.`,
      'est-any': `No book posts both sides of this market, so this is an <b>estimate</b>. Each book's Yes is de-margined by how that book shades its <b>anytime</b> prices against the two-way fair (fair = its price<sup>k</sup>), and the market fair is the median of ${m.nf}.`,
      'est-other': `No book posts a No in this league at all, so this is an <b>estimate</b>. Each book's Yes is de-margined by how that same book shades anytime prices on our other boards, where a two-way fair exists (fair = its price<sup>k</sup>); the market fair is the median of ${m.nf}.`,
      role: `No book posts the ${N} on these, and a book prices a player as if he starts, so this is an <b>estimate</b>. Each book's ${Y} goes through the margin it has carried in this market, measured on results from the closing prices of Aug to Nov, once for starters and once for players off the bench. ${m.qs === 1 ? 'He starts, so it uses the starters\'.' : m.qs === 0 ? 'He is on the bench, so it uses the bench players\'.' : `The two are mixed by his chance to start (${Math.round((m.qs ?? 0) * 100)}% of the time he plays).`} The market fair is the median of ${m.nf}. <b>These margins are large:</b> the best price on every starter's Over lost about a third of the money bet.`,
    }[m.how] || '';
    const bestB = v.best?.b;
    // Ron, the market and their blend as the table's first rows, priced like books: both sides at no vig, and
    // what the best price is worth against each
    const pBlend = v.blend;
    const bestCost = v.best ? v.best.e : null, evAt = (q) => q != null && bestCost ? q / bestCost - 1 : null;
    const refs = [
      ['Ron', '◆', ours, 'Our model', ''],
      pBlend != null ? ['Blend', '◑', pBlend, blendTip(v), `${Math.round(v.w * 100)}% Ron${v.wt ? '' : ' · no grade'}`] : null,
      v.fair != null ? ['Market', '≡', v.fair, `The median of ${m.nf} books' devigged prices${m.fe ? ' (estimated)' : ''}`, `median of ${m.nf}${m.fe ? ' · est' : ''}`] : null,
    ].filter(Boolean);
    const evCell = (e) => e == null ? '<span class="ol-na">—</span>' : `<span class="ol-ev ${e > 0 ? 'pos' : 'neg'}">${e > 0 ? '+' : ''}${(e * 100).toFixed(1)}%</span>`;
    const refRows = refs.map(([n, ic, q, tip, sub], i) => `<tr class="ol-ref${i === refs.length - 1 ? ' ol-ref-last' : ''}" title="${esc(tip)}">
        <td><span class="ol-bkc"><span class="ol-refic">${ic}</span><span class="ol-bkn">${n}</span>${sub ? `<small>&nbsp;${esc(sub)}</small>` : ''}</span></td>
        <td class="num"><b>${Odds.am(q)}</b></td><td class="num ol-dim ol-wide">${Odds.am(1 - q)}</td><td class="num ol-dim ol-wide">no vig</td>
        <td class="num">${Odds.inline(q)}</td><td class="num">${evCell(evAt(q))}</td><td class="ol-wide"></td><td></td></tr>`).join('');
    const body = rows.map(r => {
      const o = r[col], f = fairOf(r), e = ours / costM(r[0], o, sp, m, a[3], yes) - 1, hold = r[1] != null && r[2] != null ? imp(r[1]) + imp(r[2]) - 1 : null;
      const max = r[col + 3], url = betLink(r[0], r[col + 5]);
      return `<tr class="${r[0] === bestB ? 'ol-top' : ''}${bookOff(r[0]) ? ' ol-offb' : ''}">
        <td><span class="ol-bkc">${logo(r[0])}<span class="ol-bkn">${esc(book(r[0]))}</span>${info(r[0])?.s ? '<small class="ol-sharp" title="A sharp book or exchange">sharp</small>' : ''}${feeTag(r[0])}${voidsSub(r[0], a[3], sp) ? '<small class="ol-vs" title="This book voids the bet if he comes off the bench: only a start counts">must start</small>' : ''}</span></td>
        <td class="num"><b>${hbpx(r[0], o)}</b></td>
        <td class="num ol-dim ol-wide">${r[yes ? 2 : 1] != null ? hbpx(r[0], r[yes ? 2 : 1]) : '—'}</td>
        <td class="num ol-dim ol-wide">${hold != null ? (hold * 100).toFixed(1) + '%' : '—'}</td>
        <td class="num">${f != null ? Odds.inline(f) : '<span class="ol-na">—</span>'}</td>
        <td class="num"><span class="ol-ev ${e > 0 ? 'pos' : 'neg'}">${e > 0 ? '+' : ''}${(e * 100).toFixed(1)}%</span></td>
        <td class="num ol-dim ol-wide">${max ? '$' + Math.round(max).toLocaleString() : ''}</td>
        <td>${url ? `<a class="ol-betgo" href="${esc(url)}" target="_blank" rel="noopener" title="Bet ${esc(lab)} ${yes ? Y : N} at ${esc(book(r[0]))}">Bet ↗</a>` : ''}</td>
      </tr>`;
    }).join('');
    dlg.innerHTML = x(`<div class="model-help-title">The market</div>
      <div class="ol-sub">${esc(a[0])} · ${esc(lab)} · <b>${yes ? Y : N}</b></div>${tabs}
      <div class="model-help-eq">
        <span><b>${v.best ? hbpx(v.best.b, v.best.o) : '—'}</b><small>${v.best ? `best · ${esc(book(v.best.b))}` : v.none === 'mine' ? 'not at your books' : 'best'}</small></span>
        ${refs.map(([n, , q]) => { const e = evAt(q); return `<span><b class="ol-ev ${e > 0 ? 'pos' : 'neg'}">${e == null ? '—' : pc(e)}</b><small>vs ${n.toLowerCase()} · ${Odds.am(q)}</small></span>`; }).join('')}
      </div>
      <p class="model-help-intro"><b>How the market fair is made.</b> ${how}</p>
      <div class="ol-tw"><table class="ol-tbl"><thead><tr><th>Book</th><th class="num">${yes ? Y : N}</th><th class="num ol-wide">${yes ? N : Y}</th><th class="num ol-wide" title="Both sides' implied chances added, minus 100%">Hold</th><th class="num" title="What this book's own prices say the fair is, with its margin taken out">Its fair</th><th class="num" title="Our chance x this price's payout - 1, fees in">EV</th><th class="num ol-wide" title="The most it takes, where it says">Max</th><th></th></tr></thead><tbody>${refRows}${all ? body : '<tr><td colspan="8" class="ol-na">Loading every book…</td></tr>'}</tbody></table></div>
      <div class="ol-mb">${booksBtn()}${offN ? `<button class="pbf-chip" onclick="RonLive.showOff()">${showOff ? 'Hide' : 'Show'} ${offN} you don't have</button>` : ''}</div>
      <p class="model-help-note">${rows.length} book${rows.length === 1 ? '' : 's'}${mine ? '' : ': the US books and the sharps'}, longest price first, ${B?.px ? 'read about every 10 minutes' : local ? 'updating live' : `as of ${B?.at ? new Date(B.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'the last snapshot'}, refreshed every 5 minutes`}.${m.moreF ? ` The fair also counts ${m.moreF} other book${m.moreF === 1 ? "" : "s"} (Canadian, offshore, sweepstakes) not listed here.` : ''} A book tagged fee shows its price before the fee; its EV includes it.${mine ? ' The market fair counts every book, yours or not.' : ''} The top rows are ours, their blend and the market's, priced like books with no vig: their EV is the best price against each. A book's EV is against ours; ✓ means the market's own fair says the same.</p>`);
  }

  // new prices land in place: no redraw, so scroll, hover and an open row stay put
  function paint() {
    document.querySelectorAll('[data-ol]').forEach(el => {
      let a; try { a = JSON.parse(el.dataset.k); } catch (e) { return; }
      const v = view(rowOf(a), a[3], a[4], a[5], a[7]), kind = el.dataset.ol;
      const html = HTML[kind] ? HTML[kind](v) : kind === 'tag' ? tagHtml(v) : kind === 'head' ? headHtml(v, a) : cardInner(v);
      if (el.innerHTML !== html) el.innerHTML = html;
      if (v && kind === 'best') el.title = tip(v);
      if (el.tagName === 'TD' && kind !== 'tag') { const x = svOf(v, kind); if (x == null) delete el.dataset.sv; else el.dataset.sv = x; }
    });
    document.querySelectorAll('[data-olleg]').forEach(el => {
      const leg = (window.PARLAY?.legs || []).find(l => l.k === el.dataset.olleg), html = leg ? legInner(leg) : '';
      if (el.innerHTML !== html) el.innerHTML = html;
    });
    const sl = document.getElementById('ol-slip');
    if (sl && !sl.contains(document.activeElement)) { const html = slipInner(window.PARLAY?.legs || [], window.parPrice?.().p); if (sl.innerHTML !== html) sl.innerHTML = html; }
    if (openArgs) { fillModal(); loadRows(); }
    const st = document.querySelectorAll('.ol-state');
    st.forEach(el => { el.outerHTML = stateHtml(); });
  }
  function stateHtml() {
    if (!B) return '';
    if (B.px) {
      // soccer's own feed reads the books every 10 minutes: the age of that read, on the Mac and the public site alike
      const age = Math.max(0, Math.round((Date.now() - B.px) / 60e3)), stale = age > 25;
      return `<span class="ol-state${stale ? ' warn' : ''}" title="${stale ? 'The odds have not refreshed in a while: prices may be stale' : 'Book prices are read about every 10 minutes'}">${stale ? '○' : '●'} odds ${age < 1 ? 'just now' : `${age}m old`}</span>`;
    }
    if (B.pub) {
      // the public snapshot: how old it is (a fresh one every 5 minutes; past 20 the Mac has stopped sending)
      const age = Math.max(0, Math.round((Date.now() - B.at) / 60e3)), stale = age > 20;
      return `<span class="ol-state${stale ? ' warn' : ''}" title="${stale ? 'The odds snapshot has not refreshed in a while: prices may be stale' : 'Book prices refresh every 5 minutes'}">${stale ? '○' : '●'} odds ${age < 1 ? 'just now' : `${age}m old`}</span>`;
    }
    const s = Object.values(B.status || {})[0] || {}, live = s.state === 'live', poll = s.state === 'polling';
    const age = s.loadedAt ? Math.round((Date.now() - s.loadedAt) / 60e3) : null;
    if (s.state === 'ended') return '<span class="ol-state warn" title="SmartStake early access ended 11/09/2026: no odds source until a new one is wired in">○ no odds source</span>';
    return `<span class="ol-state${live ? '' : ' warn'}" title="${live ? 'SmartStake stream open' : poll ? 'No stream slot free (odds-viewer holds 4 of 7): prices refresh every 5 minutes' : 'Odds board ' + (s.state || 'off') + ': prices may be stale'}">${live ? '● live odds' : poll ? `◐ odds ${age ?? 0}m old` : '○ odds ' + (s.state || 'off')}</span>`;
  }
  function evToggle(redraw) {
    if (!B) return '';
    const sel = evOnly ? `<select class="ol-evm" onchange="RonLive.setEvMode(this.value);${redraw.replace(/"/g, '&quot;')}" title="+EV against which fair">${EV_MODES.map(([v, l]) => `<option value="${v}"${v === evMode ? ' selected' : ''}>vs ${l}</option>`).join('')}</select>` : '';
    return `${stateHtml()}${booksBtn()}<span class="ol-evw"><button class="pbf-chip ol-tog${evOnly ? ' on' : ''}" onclick="RonLive.setEvOnly(${!evOnly});${redraw}" title="Only rows whose best price is +EV against the fair you pick: the blend, all three at once, Ron's or the market's">+EV only</button>${sel}</span>`;
  }
  function setEvOnly(v) { evOnly = !!v; try { localStorage.setItem('ronLiveEvOnly', evOnly ? '1' : '0'); } catch (e) {} }
  function setEvMode(v) { if (EV_MODES.some(([k]) => k === v)) evMode = v; try { localStorage.setItem('ronLiveEvMode', evMode); } catch (e) {} }

  const slipSports = () => [...new Set((window.PARLAY?.legs || []).map(l => l.sp))].filter(x => SERVED.includes(x));
  async function poll() {
    if (document.hidden) return;
    let any = false, first = false;
    for (const sp of new Set([...(SERVED.includes(sport) ? [sport] : []), ...slipSports()])) {
      try {
        const r = await fetch(src.board(sp), fopt);
        if (!r.ok) continue;
        const b = await r.json();
        if (b.pub) {
          // the public snapshot: none at all once it's 30+ minutes old (the Mac stopped sending: old prices make wrong EVs),
          // and no game that has started (a snapshot can be a few minutes behind the puck drop)
          if (!(Date.now() - b.at < 30 * 60e3)) { delete S[sp]; if (sp === sport) { B = null; idx = null; } continue; }
          b.games = b.games.filter(g => Date.parse(g.start) > Date.now());
        }
        S[sp] = { B: b, idx: index(b), px: mine ? await loadPx(sp) || S[sp]?.px : null }; any = true;
        if (sp === sport) { first = !B; B = b; idx = S[sp].idx; }
      } catch (e) { /* no odds server: the public page */ }
    }
    if (!any) return;
    if (!css) { injectCss(); css = true; }
    await loadLegRows();
    if (first) onLoad.splice(0).forEach(f => f());
    // a slip drawn before any board was in (a page with no sport of its own, Ron's Plays) has no
    // price spots to fill: draw it again now that its legs' boards are here
    if (window.PARLAY?.legs?.some(legOf) && !document.getElementById('ol-slip') && document.getElementById('par-body') && window.parRender) parRender();
    paint();
  }
  // every caller (the board, the player card) is called back once, when its sport's first odds land
  function start(sp, cb) {
    loadW();                                    // the blend's graded weights; cells repaint when they land
    if (!sport) sport = sp;
    if (cb) views.set(String(cb), cb);
    if (cb && !B && !onLoad.some(f => String(f) === String(cb))) onLoad.push(cb);
  }

  // ── The parlay slip ────────────────────────────────────────────────────────
  // A leg names its own market (parlay.js keys: g1, sog|pid|2.5, yrec|pid|49.5|u ...); this turns it
  // into the odds board's key and side. Under / No legs are keyed |u and carry the under's p.
  const LEGM = { nhl: { g1: 'any', g2: 'g2', g3: 'g3', gf: 'first', gl: 'last', gp1: 'p1' },
                 nfl: { td1: 'any', td2: 'td2', tdf: 'first', tdl: 'last', ptd: 'pass2' },
                 nba: { dd: 'dd', td: 'td', fb: 'first' },
                 soccer: { g1: 'any', g2: 'g2', g3: 'g3', gf: 'first', ast: 'ast', cd: 'card' } };
  function legOf(leg) {
    if (!S[leg?.sp]) return null;
    const parts = String(leg.k).replace(/^\w+:/, '').split('|'), under = parts[parts.length - 1] === 'u';
    let mkt = LEGM[leg.sp]?.[leg.m];
    const fm = leg.m === 'yqbrush' ? 'yrush' : leg.m;               // a QB's rushing yards is the books' rushing-yards market
    if (!mkt && FAM[leg.sp]?.[fm]) { const L = leg.L ?? parseFloat(parts[2]); if (Number.isFinite(+L)) mkt = `${fm}@${+L}`; }
    return mkt ? { sp: leg.sp, mkt, row: { name: leg.n, team: leg.t, start: leg.st || '', ...(leg.pid ? { pid: leg.pid } : {}) }, p: under ? 1 - leg.p : leg.p, side: under ? 'no' : 'yes' } : null;
  }
  // every book's price on each leg, for "a book with every leg"
  const legRows = new Map();          // leg key -> all rows
  let legLoading = null;
  function loadLegRows() {
    return legLoading ||= (async () => {
      const legs = window.PARLAY?.legs || [];
      for (const l of legs) { const x = legOf(l), all = x && await marketRows(x.row, x.mkt, x.sp); if (all) legRows.set(l.k, all); }
      for (const k of legRows.keys()) if (!legs.some(l => l.k === k)) legRows.delete(k);
    })().finally(() => { legLoading = null; });
  }
  // the slip's book: Auto (the longest with every leg) on every page load and every new slip; a pick lasts only for the slip it was made on
  let slipBook = 'auto';
  try { localStorage.removeItem('ronLiveSlipBook'); } catch (e) {}
  const dec = (o) => o > 0 ? 1 + o / 100 : 1 + 100 / -o;
  const decAm = (d) => Odds.dec(d);
  // each book that posts every leg, longest multiplied price first: [{ b, d, at: { legKey: odds } }]
  // 11/16 (Ron: Poly US legs at +3233 / +4900 he couldn't put a cent on priced the slip at +145823): an exchange leg with under
  // $3 behind it isn't a price, so that book doesn't post the leg here. Same floor and venues as the board's Best (odds-core THIN)
  const SIZED = new Set(['novig', 'kalshi', 'prophetx', '4cx', 'betopenly', 'cdna', 'polymarket_us']), LIQ_MIN = 3;
  // soccer: at a book that voids a sub, a leg is worth its chance if he STARTS (m.sk). k = that over if-he-plays, across the slip's legs
  function legStart(b, legs) {
    let k = 1; const vs = [];
    for (const l of legs) { const x = legOf(l); if (!x || !voidsSub(b, x.mkt, x.sp)) continue; vs.push(l.n); const s = view(x.row, x.mkt, x.p, x.side, x.sp, l.mf)?.m?.sk; if (s) k *= s[x.side === 'no' ? 1 : 0]; }
    return vs.length ? { k, vs: [...new Set(vs)] } : {};
  }
  function slipBooks(legs) {
    const by = new Map(), nv = [];
    for (const l of legs) {
      const x = legOf(l), all = legRows.get(l.k); if (!x || !all) return null;
      for (const r of all) { const o = r[x.side === 'no' ? 2 : 1], sz = r[x.side === 'no' ? 5 : 4];
        if (o != null && SIZED.has(r[0]) && sz != null && sz < LIQ_MIN) continue;
        if (o != null && (!bookOff(r[0]) || r[0] === slipBook)) (by.get(r[0]) || by.set(r[0], {}).get(r[0]))[l.k] = o;
        if (r[0] === 'novig' && o != null) nv.push(nvId(r[x.side === 'no' ? 7 : 6])); }
    }
    // a taker-fee venue (Kalshi, Polymarket) charges its fee on the price paid: taken off the legs' combined price, so a
    // straight here pays exactly what the market modal says (11/11: the slip had Kalshi best where the modal, after fees,
    // had Novig)
    const net = (b, d) => { const f = feeOf(b); if (!f) return d; const P = 1 / d; return 1 / (P + f * P * (1 - P)); };
    const list = [...by].map(([b, at]) => ({ b, at, n: Object.keys(at).length, d: legs.length === 1 ? 1 / cost(b, Object.values(at)[0], legs[0].sp) : net(b, Object.values(at).reduce((a, o) => a * dec(o), 1)),
      ...legStart(b, legs.filter(l => at[l.k] != null)) }));
    // a book missing a leg or two: its own legs multiplied, the missing ones at the market's fair with this book's vig
    // put back (its two-sided legs' median hold, else 5%), so a thin leg doesn't hide the book. An estimate, never Auto's pick
    const imp = (o) => o > 0 ? 100 / (o + 100) : -o / (-o + 100);
    for (const x of list) {
      const miss = legs.filter(l => x.at[l.k] == null);
      if (!miss.length || miss.length >= legs.length) continue;
      const holds = legs.flatMap(l => (legRows.get(l.k) || []).filter(r => r[0] === x.b && r[1] != null && r[2] != null).map(r => imp(r[1]) + imp(r[2]) - 1)).filter(h => h > -0.01 && h < 0.25).sort((a, b) => a - b);
      const h = holds.length ? holds[holds.length >> 1] : 0.05;
      let est = x.d;
      for (const l of miss) { const a = legArgs(l), v = a && view(...a); if (!(v?.fair > 0)) { est = null; break; } est *= 1 / Math.min(0.99, v.fair * (1 + h)); }
      if (est) { x.est = est; x.miss = miss.length; }
    }
    // Novig with every leg: its own quote, when we have one, in place of the legs multiplied
    const N = list.find(x => x.b === 'novig' && x.n === legs.length), key = local && N && legs.length > 1 && nv.length === legs.length && nv.every(Boolean) ? [...nv].sort().join(',') : null;
    if (key) { const q = nvQuote(key); N.mult = N.d; if (q?.p) { N.d = q.d; N.q = q; } else if (q) N.qe = q; else N.wait = 1; }
    return list.sort((p, q) => (q.n - p.n) || (q.d - p.d));
  }
  // Novig prices a parlay itself: ask the local server (its public quote endpoint), redraw the slip when it answers
  const NQ = new Map(), nqWait = new Set();
  const nvId = (u) => String(u || '').match(/novig\.com\/events\/([0-9a-f-]{36})/)?.[1] || null;
  function nvQuote(key) {
    const q = NQ.get(key), now = Date.now();
    const stale = !q || (q.p ? now > q.exp : now - q.at > (q.status === 400 ? 600e3 : 60e3));
    if (stale && !nqWait.has(key)) {
      nqWait.add(key);
      fetch('/api/novig/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: key.split(',') }) })
        .then(r => r.json()).catch(() => ({ err: 'no answer', status: 0, at: Date.now() }))
        .then(j => { NQ.set(key, j); nqWait.delete(key); window.parRender?.(); });
    }
    return q;
  }
  const nvTag = (x) => x.q ? `<span class="ol-dim" title="${esc(`What Novig's app pays for this parlay: its quote ${x.q.dQuote ? decAm(x.q.dQuote) : ''} less its parlay taker fee (0.038 × log₂(1/P) of the stake, since 11/19). The app shows it as ${x.d.toFixed(2)}x, stake included. The legs multiply to ${decAm(x.mult)}`)}">quoted ${x.d.toFixed(2)}x</span>`
    : x.qe ? `<span class="ol-dim" title="${esc(`Novig: ${x.qe.err}`)}">${x.qe.status === 400 ? "won't take" : 'no quote'}</span>` : x.wait ? '<span class="ol-dim">quoting…</span>' : '';
  // exchanges quote their own parlay price, so their legs multiplied is an estimate to check there
  const QUOTED = new Set(['kalshi', 'novig', 'prophetx', '4cx', 'polymarket_us', 'polymarket']);
  // 11/24 Ron: 4Cx takes no parlays, but its legs multiplied are a decent baseline of what one should pay (Novig's own
  // quote often lands under it). So it stays in the book list, greyed and flagged, never Auto's pick or pickable.
  // Every other parlay book takes SGPs (Ron 11/24); which correlations each refuses is the parked SGP probe's job
  const NO_PARLAY = new Set(['4cx']);
  const cantTake = (b) => NO_PARLAY.has(b);
  const chosen = (list, n) => { const full = (list || []).filter(x => x.n === n && !cantTake(x.b)); const c = slipBook === 'auto' ? full[0] || null : (list || []).find(x => x.b === slipBook) || null; return c && cantTake(c.b) ? null : c; };
  // under each leg: its best price anywhere (what you clicked it for), the chosen book's price beside it
  function legInner(leg) {
    const x = legOf(leg); if (!x) return '';
    const v = view(x.row, x.mkt, x.p, x.side, x.sp, leg.mf);
    if (!v?.best) return `<span class="ol-na">${v?.none ? NONE[v.none] : 'No book posts this'}</span>`;
    const legs = (window.PARLAY?.legs || []).filter(legOf), c = chosen(slipBooks(legs), legs.length);
    const at = c && c.b !== v.best.b ? (c.at[leg.k] != null ? `<span class="ol-at">${esc(book(c.b))} <b>${hbpx(c.b, c.at[leg.k])}</b></span>` : `<span class="ol-at ol-miss">${esc(book(c.b))}: not posted</span>`) : '';
    return `<span class="ol-bk ol-click" onclick="event.stopPropagation();RonLive.open(this)" data-k="${key(x.row, x.mkt, x.p, x.side, x.sp)}" title="Every book on this leg">${logo(v.best.b)}<b>${hbpx(v.best.b, v.best.o)}</b><span class="ol-bn">${esc(book(v.best.b))}</span></span>${at}`
      + (v.ev == null ? '' : (() => { const e = v.evb ?? v.ev, tip = [['Ron', v.ev], ['Blend', v.evb], ['Mkt', v.mev]].filter(([, x]) => x != null).map(([l, x]) => `${l} ${pctS(x)}`).join(' · ');
        return `<span class="ol-e ${e > 0 ? 'pos' : 'neg'}" title="${esc(`EV ${tip}${v.agree ? ' · Ron and the market both say +EV' : ''}`)}">${pctS(e)}${v.agree ? ' ✓' : ''}</span>`; })());
  }
  const pctS = (e) => `${e > 0 ? '+' : e < 0 ? '−' : ''}${Math.abs(e * 100).toFixed(1)}%`;
  const legHtml = (leg) => legOf(leg) ? `<div class="ol-leg" data-olleg="${esc(leg.k)}">${legInner(leg)}</div>` : '';
  // under our fair: the books that post every leg, one of them picked (the longest, or yours), its legs
  // multiplied against our copula fair. A same-game parlay at a book prices shorter than that.
  function slipInner(legs, p) {
    const priced = legs.filter(legOf);
    if (!priced.length || !(p > 0)) return '';
    const list = slipBooks(priced);
    const head = '<div class="par-lbl2">At the books</div>';
    if (!list) return head + '<p class="par-note">Loading every book\'s price…</p>';
    // a same-game set: a book prices the correlation in, so (as Ron's Plays' parlay cards) its price is the legs
    // multiplied with our correlation taken out, ≈, unless it's a real quote (Novig's) or you type the book's own
    const sgp = new Set(priced.map(l => l.g)).size < priced.length, naive = priced.reduce((a, l) => a * l.p, 1), lift = naive > 0 ? p / naive : 1;
    if (sgp && Math.abs(lift - 1) > 0.005) for (const x of list) if (!x.q) {
      x.mult = x.d; x.d = 1 + Math.max(0.01, x.d / lift - 1); x.sgpE = 1;
      if (x.est) x.est = 1 + Math.max(0.01, x.est / lift - 1);
    }
    const full = list.filter(x => x.n === priced.length), c = chosen(list, priced.length);
    const boost = window.PARLAY?.boost || 0, fb = slipFairs(priced, p)?.blend;
    // the book picker: every book that posts the legs, its parlay price and EV Blend, the longest first
    const evAt = (x) => fb > 0 ? fb * (x.k || 1) * (1 + (x.d - 1) * (1 + boost)) - 1 : null;
    const bkRow = (x) => { const miss = priced.length - x.n, e = miss ? (x.est ? evAt({ d: x.est }) : null) : evAt(x), off = cantTake(x.b);
      const flag = off ? ` <span class="ol-bkp-flag" title="${esc(`${book(x.b)} doesn't take parlays. Its legs multiplied stay here as a baseline of what this should pay`)}">no parlays</span>` : '';
      return `<button class="ol-bkp-row${slipBook === x.b && !off ? ' on' : ''}${off ? ' off' : ''}"${off ? ' disabled' : ` onclick="RonLive.pickSlipBook('${esc(x.b)}')"`}>${logo(x.b)}<span class="ol-bkp-n">${esc(book(x.b))}${flag}${off ? '' : x.b === 'novig' && !miss ? ' ' + nvTag(x) : QUOTED.has(x.b) ? ' <span class="ol-dim" title="Quotes its own parlay price: check the odds there">· check</span>' : ''}</span>`
        + (miss && !x.est ? `<span class="ol-dim">misses ${miss}</span>`
          : `${miss ? `<span class="ol-dim" title="${esc(`${book(x.b)} doesn't post ${miss} of these legs: its other legs multiplied, the missing one${miss > 1 ? 's' : ''} at the market's fair with its usual vig. Check whether it has the line.`)}">${miss} leg${miss > 1 ? 's' : ''} est.</span>` : ''}<b class="ol-bkp-od${miss ? ' ol-est' : ''}">${miss ? '≈ ' : ''}${decAm(miss ? x.est : x.d)}</b>${e == null ? '' : `<span class="ol-e ${e > 0 ? 'pos' : 'neg'}${miss ? ' ol-est' : ''}">${pctS(e)}</span>`}`) + '</button>'; };
    const list2 = `<div class="ol-bkp-list"><button class="ol-bkp-row${slipBook === 'auto' ? ' on' : ''}" onclick="RonLive.pickSlipBook('auto')"><span class="ol-bkp-n">Auto: the longest with every leg</span></button>${full.map(bkRow).join('')}${list.filter(x => x.n < priced.length && x.n > 0).sort((p, q) => (q.est || 0) - (p.est || 0)).map(bkRow).join('')}<div class="ol-bkp-ev">${booksBtn()}<span>EV against the blend${boost ? ', boosted' : ''}</span></div></div>`;
    const nTake = full.filter(x => !cantTake(x.b)).length, more = `<span title="${esc(`${nTake} book${nTake === 1 ? ' posts' : 's post'} every leg${list.some(x => x.est) ? `, ${list.filter(x => x.est).length} more estimated` : ''}`)}">${nTake + list.filter(x => x.est).length} books</span>`;
    const whole = c && c.n === priced.length;
    let cur, out = '';
    if (!whole) {
      cur = `<span class="ol-bkp-cur">${c ? `${logo(c.b)}${esc(book(c.b))}: misses ${priced.length - c.n}` : full.length ? 'Pick a book' : mine ? 'None of your books posts every leg' : 'No one book posts every leg'}</span>`;
    } else {
      const d = 1 + (c.d - 1) * (1 + boost), f = slipFairs(priced, p);
      const ev = (q) => q > 0 ? q * (c.k || 1) * d - 1 : null, eB = ev(f?.blend) ?? ev(p);
      const tag = c.b === 'novig' && (c.q || c.qe || c.wait) ? nvTag(c) : QUOTED.has(c.b) ? `<span class="ol-dim" title="${esc(book(c.b))} quotes its own parlay price: the real odds will differ from the legs multiplied. Check them there.">check</span>` : '';
      cur = `<span class="ol-bkp-cur">${logo(c.b)}${esc(book(c.b))}${slipBook === 'auto' ? '<span class="ol-dim">auto</span>' : ''}</span><b class="ol-sb-od"${c.sgpE ? ` title="${esc(`The legs multiply to ${decAm(c.mult)}; as a same-game parlay ${book(c.b)} prices the correlation in, about ${decAm(c.d)}`)}"` : ''}>${c.sgpE ? '≈ ' : ''}${decAm(c.d)}</b>${tag}`
        + (eB == null ? '' : `<span class="ol-e big ${eB > 0 ? 'pos' : 'neg'}" title="EV against the ${f?.blend > 0 ? 'blend' : 'our fair'}">${pctS(eB)}<small> EV</small></span>`);
      const sub = [['Ron', ev(p)], ['Mkt', ev(f?.mkt)]].filter(([, e]) => e != null).map(([l, e]) => `${l} <span class="ol-e ${e > 0 ? 'pos' : 'neg'}">${pctS(e)}</span>`).join(' · ');
      const go = openLinks(c.b, priced);
      out = `<div class="ol-sb-sub">${f?.blend > 0 ? `EV vs the blend (fair ${decAm(1 / f.blend)})` : 'EV vs ours'}${boost ? `, boosted to ${decAm(d)}` : ''}${f?.blend > 0 && sub ? ' · vs ' + sub : ''}</div>`
        + (go ? `<div class="ol-go">${go}</div>` : '')
        + (!local ? '' : `<div class="ol-track"><input id="ol-stake" type="text" inputmode="decimal" placeholder="Stake $" value="${esc(slipStake)}" oninput="RonLive.setStake(this.value)"><label title="A free (bonus) bet: a win pays the profit only"><input type="checkbox" id="ol-free"${slipFree ? ' checked' : ''} onchange="RonLive.setFree(this.checked)"> Free bet</label>
        <button class="par-chip" onclick="RonLive.trackSlip(this)" title="Into your tracker (Ron's Plays → Tracker), with the price, every leg and both fairs: it lands the next time you open the tracker">Track</button><span class="ol-track-msg" id="ol-track-msg">${esc(trackMsg)}</span></div>`)
        + (c.sgpE ? `<p class="par-note">A same-game parlay: the legs multiply to <b>${decAm(c.mult)}</b>, and ${esc(book(c.b))} prices the correlation in, so it should come to about <b>${decAm(c.d)}</b>. Type its real SGP price below.</p>`
          : sgp && !c.q ? `<p class="par-note">That's its legs <b>multiplied</b>. A same-game parlay at ${esc(book(c.b))} may price it differently: type its real SGP price below.</p>` : '');
    }
    const picker = `<div class="ol-bkp${bookOpen ? ' open' : ''}"><button class="ol-bkp-btn" onclick="RonLive.toggleBooks()" aria-expanded="${bookOpen}" title="Change book">${cur}<span class="ol-bkp-more">${more}<span class="ol-bkp-chev">▾</span></span></button>${bookOpen ? list2 : ''}</div>`;
    const vs = whole && c.vs ? `<p class="par-note">${esc(book(c.b))} voids ${esc(c.vs.join(' and '))} unless he starts, so that leg would drop out. The EV here counts it as if he does.</p>` : '';
    return `${head}${picker}${out}${vs}`
      + (priced.length < legs.length ? `<p class="par-note">${legs.length - priced.length} leg${legs.length - priced.length === 1 ? '' : 's'} no odds board carries, left out.</p>` : '');
  }
  // Formats read off the feed's own links (11/02). theScore's indexed market_selection_id[] and Fanatics' legs list are
  // multi-leg by design; DraftKings' outcomes, FanDuel's indexed ids, Caesars' selectionIds and bet365's bs are the
  // formats share links use for a parlay. A combined link the book doesn't take still opens its slip with a leg.
  const COMBINE = {
    // theScore: none. Its links open only the game (SharpAPI lists no theScore deep links; Ron 11/12), so a parlay gets one
    // link per leg, each opening its own game, instead of one link opening only the first
    fanatics: (us) => { try { const legs = us.flatMap(u => JSON.parse(new URL(u).searchParams.get('deep_link_sub1')).legs);
      const u = new URL(us[0]); u.searchParams.set('deep_link_sub1', JSON.stringify({ legs })); return u.href; } catch (e) { return null; } },
    draftkings: (us) => { const o = us.map(u => new URL(u).searchParams.get('outcomes')); if (o.some(x => !x)) return null;
      // the site root, not the first leg's /event/<id> page (Ron 11/12: legs from two games under /event/ didn't land); the
      // root form is what other DK slip builders use (MJACode/betting-model #788, DEMON-X13/nfl-hub #223)
      return `${new URL(us[0]).origin}/?outcomes=${o.map(encodeURIComponent).join('+')}`; },
    fanduel: (us) => { const q = us.map(u => new URL(u).searchParams); if (q.some(x => !x.get('marketId') || !x.get('selectionId'))) return null;
      const u = new URL(us[0]); u.search = ''; q.forEach((x, i) => { u.searchParams.set(`marketId[${i}]`, x.get('marketId')); u.searchParams.set(`selectionId[${i}]`, x.get('selectionId')); }); return u.href; },
    caesars: (us) => { const ids = us.map(u => new URL(u).searchParams.get('selectionIds')); if (ids.some(x => !x)) return null;
      const u = new URL(us[0]); u.searchParams.set('selectionIds', ids.join(',')); return u.href; },
    // BetMGM's documented form (sportsapi.<state>.betmgm.com/restapi/generatedeeplink.html): options comma-joined, type=combo
    betmgm: (us) => { const o = us.map(u => new URL(u).searchParams.get('options')); if (o.some(x => !x)) return null;
      const u = new URL(us[0]); return `${u.origin}${u.pathname}?options=${o.join(',')}&type=combo`; },
    novig: (us) => { const ids = us.map(u => String(u).match(/events\/([0-9a-f-]{36})/)?.[1]); return ids.some(x => !x) ? null : novigLink(ids); },
    bet365: (us) => { const bs = us.map(u => new URL(u).searchParams.get('bs')); if (bs.some(x => !x)) return null;
      const u = new URL(us[0]); u.searchParams.set('bs', bs.join('|')); return u.href; },
  };
  // Novig's documented deeplinks (docs.novig.com/affiliates/deeplinking): outcome ids, comma-joined for a parlay; the app
  // scheme on a phone (web links don't open the app), the web one elsewhere, with the slip's stake filled in. The feed's own
  // Novig link is a web and an app link run together, so it's rebuilt from the outcome id.
  const PHONE = /iPhone|iPad|Android/i.test(navigator.userAgent);
  const novigLink = (ids) => { const amt = Math.round(parseFloat(String(slipStake).replace('$', ''))) || 0;
    return PHONE ? `novigapp://events/${ids.join(',')}/novig` : `https://novig.com/events/${ids.join(',')}/novig${amt > 0 ? '/' + amt : ''}`; };
  // one leg's bet link at one book, as the slip opens it: Novig rebuilt from its outcome id (the app on a phone), any other
  // book's own link if it's a link at all. The market modal's Bet buttons use it too.
  const safeLink = (u) => /^(https?|[a-z]+app|courtside|hardrock):/i.test(u || '') ? u : null;   // novigapp: matches [a-z]+app
  // Books with no app link at all (11/12: BetRivers registers none with Apple and publishes no scheme): on an iPhone its
  // App Store page instead (id from its own site, checked against Apple's lookup), where Open starts the app in one tap.
  // The bet itself isn't carried; on desktop the web link with the bet stays.
  const IOS = /iPhone|iPad/i.test(navigator.userAgent), APPSTORE = { betrivers: 'https://apps.apple.com/us/app/id1635357259' };
  // BetMGM's app takes only /<lang>/sportsapp/* links on www.<state>.betmgm.com (its Apple app-link file; Ron's phone test
  // 11/12: sports.<state>. stays in the browser). The app opens the game from /sportsapp/sports/events/<fixture> but ignores
  // ?options= (no bet in the slip), so on an iPhone the bet opens its game in the app; desktop keeps the web slip link.
  // A prefixed fixture (6:44040, untested as an event page) opens the app's home.
  const mgmApp = (u) => { try { const x = new URL(u), o = x.searchParams.get('options'); if (!o) return u; const fx = o.split('-')[0];
    return `https://${x.host.replace(/^sports\./, 'www.')}/en/sportsapp/sports${/^\d+$/.test(fx) ? '/events/' + fx : ''}?options=${o}`; } catch (e) { return u; } };
  const betLink = (b, u) => { if (b === 'novig') { const id = nvId(u); return id ? novigLink([id]) : null; } if (IOS && APPSTORE[b]) return APPSTORE[b];
    if (IOS && b === 'betmgm' && safeLink(u)) return mgmApp(u); return safeLink(u); };
  function openLinks(b, legs) {
    let us = legs.map(l => { const x = legOf(l), r = (legRows.get(l.k) || []).find(r => r[0] === b); return r && x ? r[x.side === 'no' ? 7 : 6] : null; });
    if (b === 'novig') us = us.map(u => { const id = nvId(u); return id ? novigLink([id]) : null; });
    if (IOS && b === 'betmgm' && legs.length === 1) us = us.map(u => u && mgmApp(u));   // one leg: its game in the app; a parlay stays on the web slip
    if (IOS && APPSTORE[b]) return `<a class="ol-open" href="${APPSTORE[b]}" target="_blank" rel="noopener" title="No app link exists for ${esc(book(b))}: opens its App Store page, tap Open">Open ${esc(book(b))} app ↗</a>`;
    if (!us.some(Boolean)) return '';
    const safe = safeLink;
    let one = null; if (legs.length > 1 && us.every(Boolean) && COMBINE[b]) try { one = safe(COMBINE[b](us)); } catch (e) {}
    const each = us.map((u, i) => safe(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener" title="${esc(`${legs[i].n} ${legs[i].s || ''}`.trim())}">${i + 1}</a>` : `<span class="ol-dim" title="No link for this leg">${i + 1}</span>`).join('');
    if (legs.length === 1) return safe(us[0]) ? `<a class="ol-open" href="${esc(us[0])}" target="_blank" rel="noopener">Open at ${esc(book(b))} ↗</a>` : '';
    return (one ? `<a class="ol-open" href="${esc(one)}" target="_blank" rel="noopener" title="Opens ${esc(book(b))}'s bet slip with every leg; if it shows only one, add the rest leg by leg">Open the parlay at ${esc(book(b))} ↗</a>` : '')
      + `<span class="ol-legby">${one ? 'or leg' : `Add at ${esc(book(b))}, leg`} by leg <span class="ol-legn">${each}</span></span>`;
  }
  // ── The Schedule's box score: a +EV cell is tinted with its edge on a tag (the tag opens The Market),
  // and under the box, the game's +EV list. A box cell carries its parlay leg, so legOf() reads it.
  const boxOf = (leg) => { const x = leg && legOf({ ...leg, sp: leg.sp || sport }); return x ? { x, v: view(x.row, x.mkt, x.p, x.side, x.sp, leg.mf) } : null; };
  const tagHtml = (v) => v?.ev > 0 ? `+${(v.ev * 100).toFixed(1)}%${v.agree ? ' ✓' : ''}` : '';
  // soccer: only where the market's fair says so too. Bets our price alone liked lost badly in the Premier League closes (12/25)
  const boxOk = (o) => o?.v?.ev > 0 && (o.x.sp !== 'soccer' || o.v.agree);
  function boxCell(leg) {
    const o = boxOf(leg); if (!o?.v?.best) return { cls: '', html: '' };
    const k = key(o.x.row, o.x.mkt, o.x.p, o.x.side, o.x.sp);
    const good = boxOk(o);
    return { cls: good ? ' ol-pos' : '', html: `<span class="bx-ol ol-click" data-ol="tag" data-k="${k}" onclick="event.stopPropagation();RonLive.open(this)" title="${esc(`Best ${bpx(o.v.best.b, o.v.best.o)} at ${book(o.v.best.b)}: tap for every book`)}">${good ? tagHtml(o.v) : ''}</span>` };
  }
  // items: [{ leg, name }]
  // { n, html }: the game's +EV prices, for the box score's +EV view (slate.js)
  function boxList(items) {
    const rows = items.map(it => ({ it, o: boxOf(it.leg) })).filter(r => boxOk(r.o))
      // the market agreeing first (Ron's Plays: both-agree +19.9%, model-only -2.9%), then the edge
      .sort((a, b) => (b.o.v.agree - a.o.v.agree) || (b.o.v.ev - a.o.v.ev));
    if (!rows.length) return { n: 0, html: '' };
    return { n: rows.length, html: `<div class="bx-team" style="flex-wrap:wrap;gap:0 0.5rem">+EV at the books<small>${rows.length} of ${items.length} priced, best price ${mine ? 'at your books' : 'anywhere'} · ✓ the market agrees, listed first</small></div><div class="ol-bxl">${rows.map(({ it, o }) => {
      const { x, v } = o;
      return `<div class="ol-bxl-row ol-click"${window.parAttr && !it.look ? parAttr(it.leg) : ''} data-k="${key(x.row, x.mkt, x.p, x.side, x.sp)}" onclick="RonLive.open(this)">
        <span class="ol-bxl-nm"><b>${esc(it.name)}</b><small>${esc(label(x.mkt, x.sp).replace(/ (\d)/, ' o$1'))}</small></span>
        <span class="ol-bxl-us">${Odds.am(x.p)}<small>ours</small></span>
        <span class="ol-bk">${logo(v.best.b)}<b>${hbpx(v.best.b, v.best.o)}</b><span class="ol-bn">${esc(book(v.best.b))}</span></span>
        <span class="ol-pill pos">+${(v.ev * 100).toFixed(1)}%${v.agree ? ' ✓' : ''}</span></div>`;
    }).join('')}</div>` };
  }
  const slipHtml = (legs, p) => Object.keys(S).length && legs.some(legOf) ? `<div id="ol-slip">${slipInner(legs, p)}</div>` : '';
  // the tracker writes a book's name out in full (odds-viewer BOOK_NAMES), where the slip shortens it
  const TRACK_NAME = { draftkings: 'DraftKings', fanduel: 'FanDuel', betmgm: 'BetMGM', caesars: 'Caesars', hard_rock: 'Hard Rock Bet',
    thescore: 'theScore Bet', espnbet: 'theScore Bet', bally_bet: 'Bally Bet', polymarket_us: 'Polymarket' };
  // the book the slip shows for Copy for tracker: its name and its price for the legs, when it posts every one
  function slipPick() {
    const legs = (window.PARLAY?.legs || []).filter(legOf), list = legs.length ? slipBooks(legs) : null, c = list && chosen(list, legs.length);
    return c && c.n === legs.length ? { name: TRACK_NAME[c.b] || book(c.b), price: Odds.usDec(c.d) } : null;
  }
  // ── Track: the slip straight into the odds-viewer's tracker inbox (local/plays.mjs track), the same bet
  // Copy for tracker writes, plus the stake, Cash / Free, and every leg with the chosen book's price on it
  async function trackSlip(btn) {
    const legs = window.PARLAY?.legs || [], msg = document.getElementById('ol-track-msg'), say = (t, bad) => { if (msg) { msg.textContent = t; msg.className = 'ol-track-msg' + (bad ? ' bad' : ''); } };
    if (!legs.length || !window.RonTracker || !window.parPrice) return;
    const { p, corr } = parPrice(), pick = slipPick();
    const text = RonTracker.text(legs, p, { corr, book: PARLAY.book, boost: PARLAY.boost, mkt: slipMkt(legs), bookName: pick?.name || '', bookPrice: pick?.price || '' });
    const bet = JSON.parse(text.match(/RONBET:(\{.*\})/)[1]), stake = parseFloat(String(document.getElementById('ol-stake')?.value || '').replace('$', ''));
    if (bet.odds == null) return say('No price: pick a book above or type yours below.', true);
    if (!(stake > 0)) return say('Enter a stake.', true);
    delete bet.v; bet.stake = stake;
    if (document.getElementById('ol-free')?.checked) bet.kind = 'free';
    const list = slipBooks(legs.filter(legOf)), c = list && chosen(list, legs.length);
    // One fair for the tracker's EV, the same on every Track button: the blend, the number Ron's Plays ranks on
    // (a single leg from the slip used to send Ron's alone, the Plays modal the lower of the two). Ron's and the
    // market's ride beside it, and the note says where it came from rather than repeating a price.
    Object.assign(bet, slipTrackFairs(legs, p, bet.book || '', c));
    bet.fair = bet.fairBlend ?? bet.fairRon;
    bet.note = location.pathname.startsWith('/plays') ? "Ron's Plays" : "Ron's Tools";
    btn.disabled = true;
    try {
      const j = await (await fetch('/api/plays/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bet }) })).json();
      if (!j.id) throw new Error(j.error || 'not tracked');
      say('Tracked ✓'); trackMsg = 'Tracked ✓'; slipStake = ''; slipFree = false;
    } catch (e) { say(e.message, true); btn.disabled = false; }
  }
  // The slip's three fairs for the tracker, and each leg with its own: every leg blended at its market's graded
  // weight, then multiplied and moved by our correlation (slipFairs), so a parlay's blend borrows its legs' weights
  // rather than one flat default. Track and Copy for tracker both send this. c: the chosen book's quote, for leg prices.
  // a soccer leg goes to the tracker with ESPN's ids: its grader (bets_grade.py) reads the box score by them, not by name
  const socRef = (l) => { const r = l?.sp === 'soccer' ? legRef(l) : null; return r ? { ref: { sport: 'soccer', g: r.g, p: r.p, m: r.m, side: r.side } } : {}; };
  function slipTrackFairs(legs, p, bookName = '', c = null) {
    const am = (q) => q > 0 && q < 1 && Number.isFinite(+Odds.us(q)) ? +Odds.us(q) : null;
    const legView = (l) => legFairs(l);
    const F = slipFairs(legs, p), out = { fairRon: am(p), fairMkt: am(F?.mkt), fairBlend: am(F?.blend) };
    // fairs held from before the listed start: say so in the tracker's note
    if (legs.some(l => legFairs(l)?.held)) out.heldFairs = 'market/blend = last pregame (listed start passed)';
    if (legs.length > 1) out.legs = legs.map(l => { const v = legView(l); return { pick: `${l.n} ${l.s || ''}`.trim(), market: l.s || '', game: String(l.g || '').replace('@', ' @ '),
      book: bookName, odds: c?.at?.[l.k] ?? null, fair: am(v?.blend) ?? am(l.p), fairRon: am(l.p), fairMkt: am(v?.fair), fairBlend: am(v?.blend), ...socRef(l) }; });
    else if (legs[0]?.sp === 'soccer') Object.assign(out, socRef(legs[0]));
    return out;
  }
  // the same for Copy for tracker, which has no Track box: the slip's legs and the book it shows
  function slipTrackCopy(legs, p) {
    if (!legs?.length) return null;
    const list = slipBooks(legs.filter(legOf)), c = list && chosen(list, legs.length), pick = slipPick();
    const out = slipTrackFairs(legs, p, pick?.name || '', c);
    for (const k of Object.keys(out)) if (out[k] == null) delete out[k];
    return out;
  }
  let bookOpen = false, slipStake = '', slipFree = false, trackMsg = '';
  const setStake = (v) => { slipStake = v; trackMsg = ''; }, setFree = (v) => { slipFree = !!v; };
  function toggleBooks() { bookOpen = !bookOpen; window.parRender?.(); }
  function pickSlipBook(b) { bookOpen = false; setSlipBook(b); }
  function setSlipBook(b) { slipBook = b; window.parRender?.(); }
  // a leg just added: fetch its books now rather than at the next poll
  let legKeys = '';
  function legsChanged() {
    const k = (window.PARLAY?.legs || []).map(l => l.k).join(',');
    if (k === legKeys) return;
    // a new slip (no leg kept from the last one; the slip doesn't call here when it empties) starts on Auto
    const was = new Set(legKeys.split(',').filter(Boolean));
    if (!k || !k.split(',').some(x => was.has(x))) slipBook = 'auto';
    legKeys = k; trackMsg = '';
    if (slipSports().some(sp => !S[sp])) poll(); else loadLegRows().then(paint);
  }

  function injectCss() {
    const s = document.createElement('style');
    s.textContent = `
  .ol-hd { text-align: right; flex-shrink: 0; min-width: 5.6rem; display: flex; flex-direction: column; align-items: flex-end; gap: 0.12rem; }
  .ol-hd-ev { font-family: var(--font-d); font-size: 1.45rem; font-weight: 700; line-height: 1; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .ol-hd-ev small { font-size: 0.62rem; margin-left: 0.2rem; letter-spacing: 0.06em; font-weight: 700; }
  .ol-hd-ev.lit { color: var(--good); }
  .ol-hd-ev.soft { color: var(--text); opacity: 0.55; font-weight: 600; }
  .ol-hd-ev.neg, .ol-hd-ev.none { color: var(--muted); font-weight: 500; font-size: 0.98rem; }
  .ol-hd-bk { display: inline-flex; align-items: center; gap: 0.3rem; font-size: 0.78rem; font-weight: 700; color: var(--text); white-space: nowrap; }
  .ol-hd-bk .ol-lg { margin-right: -0.1rem; width: 14px; height: 14px; }
  .ol-hd-bk b { color: var(--muted); font-weight: 600; }
  .ol-hd-f { font-size: 0.66rem; color: var(--muted); white-space: nowrap; }
  @media (max-width: 600px) { .ol-hd { min-width: 4.9rem; } .ol-hd-ev.lit, .ol-hd-ev.soft { font-size: 1.25rem; } }
  .ol-lm-box { display: contents; }
  .ol-lm h4 { margin: 0 0 0.3rem; }
  .ol-lm-s { display: flex; align-items: center; gap: 0.6rem; margin-top: 0.45rem; }
  .ol-lm-s > .u-sd { flex: none; min-width: 4.2rem; }
  .ol-lm-s > .ol-strip { flex: 1; min-width: 0; margin: 0; }
  @media (max-width: 600px) { .ol-lm-s { flex-wrap: wrap; gap: 0.3rem; } .ol-lm-s > .ol-strip { flex-basis: 100%; flex-wrap: wrap; row-gap: 0.3rem; } }
  /* a card's narrow side column (NBA first basket, 320px): the strip wraps under its side tag, as on a phone */
  .dc-side .ol-lm-s { flex-wrap: wrap; gap: 0.3rem; } .dc-side .ol-lm-s > .ol-strip { flex-basis: 100%; flex-wrap: wrap; row-gap: 0.3rem; }
  .ol-evw { display: inline-flex; align-items: center; gap: 0.3rem; }
  .ol-evm { font: 700 0.72rem var(--font-b, system-ui); color: var(--text); background: var(--surface1, transparent); border: 1px solid var(--border2, #333); border-radius: 999px; padding: 0.2rem 0.5rem; cursor: pointer; }
      .ol-c { white-space: nowrap; }
      .ol-c small { display: block; font-size: 0.66rem; font-weight: 400; color: var(--muted); line-height: 1.1; }
      .ol-best { font-weight: 600; cursor: help; }
      .ol-ev { font-weight: 700; font-variant-numeric: tabular-nums; }
      .ol-ev.pos { color: var(--good); } .ol-ev.neg { color: var(--muted); font-weight: 500; }
      .ol-ok { color: var(--good); margin-left: 3px; font-weight: 700; }
      .ol-na { color: var(--muted); }
      .ol-lg { width: 16px; height: 16px; border-radius: 4px; flex-shrink: 0; object-fit: contain; vertical-align: -3px; margin-right: 5px; background: #fff; }
      .ol-lt { display: inline-flex; align-items: center; justify-content: center; font-size: 0.6rem; font-weight: 700; color: var(--text); background: var(--surface2); }
      .ol-bp { display: inline-flex; align-items: center; justify-content: flex-end; }
      .pb-card:has(.ol-strip) { flex-wrap: wrap; row-gap: 0.4rem; }
      .ol-strip { flex-basis: 100%; order: 99; display: flex; align-items: center; gap: 0.6rem; padding-top: 0.4rem; border-top: 1px dashed var(--border); font-size: 0.78rem; color: var(--dim); min-width: 0; }
      .ol-bk { display: inline-flex; align-items: center; gap: 0; min-width: 0; }
      .ol-bk b { color: var(--text-strong, var(--text)); font-variant-numeric: tabular-nums; }
      .ol-bn { margin-left: 5px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ol-pill { padding: 1px 7px; border-radius: 999px; font-weight: 700; font-size: 0.72rem; white-space: nowrap; font-variant-numeric: tabular-nums; }
      .ol-pill.pos { color: var(--good); background: color-mix(in srgb, var(--good) 14%, transparent); }
      .ol-pill.neg { color: var(--muted); background: var(--surface2); font-weight: 600; }
      .ol-mkt { white-space: nowrap; color: var(--muted); }
      .plw-row:has(.ol-strip) { flex-wrap: wrap; }
      .fb-pl:has(.ol-strip) { flex-wrap: wrap; row-gap: 0.3rem; }
      .plw-row .ol-strip { padding: 0.35rem 0.9rem 0.45rem; }
      .ol-mkt b { color: var(--text); font-weight: 600; }
      .ol-mkt i { font-style: normal; margin-left: 1px; }
      .ol-strip .ol-pill { margin-left: auto; }
      .ol-pill small { font-weight: 500; opacity: 0.75; margin-left: 0.4rem; font-size: 0.64rem; }
      .ol-strip .ol-bk { flex: 0 1 auto; min-width: 3.8rem; }
      .ol-strip .ol-bk > b, .ol-strip .ol-bk > .ol-lg { flex-shrink: 0; }
      .ol-strip .ol-mkt { flex-shrink: 0; }
      @media (max-width: 600px) { .ol-strip .ol-pill small { display: none; } }
      .ol-leg .ol-pill small, .ol-bxl-row .ol-pill small { display: none; }
      /* a board table with odds on: the body font, a price over its implied chance, the EV column lit */
      /* (the :not()s only add weight: each page's own table rules set a mono font at two classes deep) */
      table tr:has(td.ol-c) td:not(.ol-x):not(.ol-x), table tr:has(td.ol-c) td:not(.ol-x):not(.ol-x) * { font-family: var(--font-b); font-variant-numeric: tabular-nums; }
      table tr:has(td.ol-c) td:not(.ol-x):not(.ol-x) small { display: block; font-size: 0.68rem; font-weight: 500; color: var(--muted); margin-top: 1px; line-height: 1.15; }
      table td.ol-c.ol-c { font-size: 0.86rem; }
      .ol-tbl tr.ol-ref td { background: color-mix(in srgb, var(--accent) 7%, transparent); }
      .ol-tbl tr.ol-ref .ol-bkn { font-weight: 800; }
      .ol-tbl tr.ol-ref small { color: var(--muted); }
      .ol-tbl tr.ol-ref-last td { border-bottom: 2px solid var(--border2); }
      .ol-refic { display: inline-flex; width: 18px; height: 18px; align-items: center; justify-content: center; border-radius: 4px; margin-right: 6px; font-size: 0.75rem; color: var(--accent); background: color-mix(in srgb, var(--accent) 16%, transparent); }
      table td.ol-evc.ol-evc { background: color-mix(in srgb, var(--accent) 9%, transparent); font-size: 1rem; }
      table td.ol-evc .ol-ev.pos { font-weight: 800; }
      /* the edge cells filled by sign, so a row that's green across reads at a glance (the cell's text changes live, its class doesn't) */
      table td.ol-evc:has(.ol-ev.pos) { background: color-mix(in srgb, var(--good) 17%, transparent); }
      table td.ol-evc:has(.ol-ev.neg) { background: color-mix(in srgb, var(--bad) 13%, transparent); }
      table td.ol-evc .ol-ev.neg { color: var(--bad); font-weight: 600; }
      table td.ol-c .ol-ev { font-size: 0.86rem; }
      .ol-more { color: var(--muted); font-size: 1rem; line-height: 1; margin-left: -0.2rem; }
      .ol-click { cursor: pointer; }
      .ol-strip.ol-click:hover { color: var(--text); }
      .ol-strip.ol-click:hover .ol-more { color: var(--accent); }
      td.ol-click:hover { background: var(--surface2); }
      .ol-modal { max-width: 640px; }
      .ol-tabs { display: flex; gap: 4px; margin: 6px 0 8px; }
      .ol-tabs button { background: none; border: 1px solid var(--border); color: var(--muted); border-radius: 8px; padding: 4px 12px; font: inherit; font-size: 0.8rem; cursor: pointer; }
      .ol-tabs button.on { color: var(--text); border-color: var(--border2); background: color-mix(in srgb, var(--accent) 12%, transparent); font-weight: 700; }
      .ol-sub { text-align: center; color: var(--dim); font-size: 0.85rem; margin: -0.4rem 0 0.8rem; }
      .ol-modal .model-help-eq span { display: flex; flex-direction: column; align-items: center; min-width: 5.5rem; }
      .ol-modal .model-help-eq small { color: var(--muted); font-size: 0.68rem; }
      .ol-tw { overflow-x: auto; margin: 0 -0.3rem 0.6rem; }
      .ol-tbl { width: 100%; border-collapse: collapse; font-size: 0.8rem; font-variant-numeric: tabular-nums; }
      .ol-tbl th { font-size: 0.66rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); font-weight: 600; padding: 0.3rem 0.4rem; text-align: left; border-bottom: 1px solid var(--border); white-space: nowrap; }
      .ol-tbl td { padding: 0.32rem 0.4rem; border-bottom: 1px solid var(--border); white-space: nowrap; }
      .ol-tbl .num { text-align: right; }
      .ol-tbl td small { color: var(--muted); font-size: 0.66rem; }
      .ol-tbl tr.ol-top td { background: color-mix(in srgb, var(--good) 10%, transparent); }
      .ol-bkc { display: inline-flex; align-items: center; }
      .ol-vs { margin-left: 5px; font-size: .62rem; font-weight: 700; color: var(--muted); white-space: nowrap; }
      .ol-sharp { margin-left: 5px; font-size: .58rem; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: var(--accent); border: 1px solid var(--accent); border-radius: 4px; padding: 0 3px; line-height: 1.35; }
      .ol-bkn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      @media (max-width: 560px) {
        .ol-tbl .ol-wide { display: none; }
        .ol-tbl th, .ol-tbl td { padding: 0.3rem 0.25rem; }
        .ol-bkc { max-width: 8.5rem; }
        .ol-tbl .ol-sharp { font-size: 0; letter-spacing: 0; overflow: hidden; border: 0; margin-left: 4px; padding: 0; width: 6px; height: 6px; border-radius: 50%; background: var(--accent); flex: none; }
        .ol-tw { margin: 0 -0.6rem 0.6rem; }
      }
      .ol-dim { color: var(--muted); }
      .ol-est { opacity: 0.62; font-style: italic; }
      .ol-go { color: var(--accent); text-decoration: none; font-weight: 700; }
      .ol-betgo { display: inline-block; padding: 0.2rem 0.55rem; border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent); border-radius: 999px; color: var(--accent); font-weight: 700; font-size: 0.74rem; text-decoration: none; white-space: nowrap; }
      .pm-pct { margin-left: 0.3em; font-size: 0.8em; font-weight: 500; color: var(--muted); }
      .ol-betgo:hover { background: color-mix(in srgb, var(--accent) 14%, transparent); }
      .ol-state { font-size: 0.7rem; color: var(--good); margin-right: 6px; white-space: nowrap; }
      .ol-state.warn { color: var(--warn, var(--muted)); }
      .par-leg:has(.ol-leg) { flex-wrap: wrap; row-gap: 0.15rem; }
      .ol-leg { flex-basis: 100%; display: flex; align-items: center; gap: 0.5rem; font-size: 0.7rem; color: var(--dim); min-width: 0; }
      .ol-leg .ol-lg { width: 14px; height: 14px; }
      .ol-at { white-space: nowrap; color: var(--muted); } .ol-at b { color: var(--text); }
      .ol-miss { color: var(--bad); }
      .ol-bkp { border: 1px solid var(--border2); border-radius: 10px; background: var(--surface0); overflow: hidden; }
      .ol-bkp-btn { display: flex; align-items: center; gap: 0.5rem; width: 100%; background: none; border: 0; color: var(--text); font: 600 0.78rem var(--font-b); padding: 0.45rem 0.6rem; cursor: pointer; text-align: left; }
      .ol-bkp-cur { display: inline-flex; align-items: center; gap: 0.35rem; font-weight: 700; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ol-bkp-chev { color: var(--muted); transition: transform 0.15s; }
      .ol-bkp.open .ol-bkp-chev { transform: rotate(180deg); }
      .ol-bkp-list { max-height: 260px; overflow-y: auto; border-top: 1px solid var(--border); padding: 0.25rem; }
      .ol-bkp-row { display: flex; align-items: center; gap: 0.5rem; width: 100%; background: none; border: 0; border-radius: 7px; color: var(--text); font: 600 0.78rem var(--font-b); padding: 0.38rem 0.45rem; cursor: pointer; text-align: left; }
      .ol-bkp-row:hover { background: var(--surface2); }
      .ol-bkp-row.off { opacity: 0.5; cursor: default; } .ol-bkp-row.off:hover { background: none; }
      .ol-bkp-flag { font: 700 0.62rem var(--font-b); text-transform: uppercase; letter-spacing: 0.03em; color: var(--text-muted, var(--muted)); border: 1px solid var(--border); border-radius: 4px; padding: 0 0.28rem; margin-left: 0.3rem; vertical-align: 1px; }
      .ol-bkp-row.on { background: color-mix(in srgb, var(--accent) 14%, transparent); }
      .ol-bkp-row img, .ol-bkp-btn img { width: 16px; height: 16px; border-radius: 3px; flex: none; }
      .ol-bkp-n { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ol-bkp-od { font-family: var(--font-m); color: var(--text-strong, var(--text)); }
      .ol-bkp-ev { font-size: 0.64rem; color: var(--muted); text-align: right; padding: 0.2rem 0.45rem 0.1rem; }
      .ol-e { font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .ol-e.pos { color: var(--good); } .ol-e.neg { color: var(--bad); font-weight: 600; }
      .ol-e.big { font: 700 0.95rem var(--font-d); }
      .ol-e.big small { font: 600 0.6rem var(--font-b); opacity: 0.8; }
      .ol-bkp-btn .ol-bkp-cur { flex: none; overflow: visible; }
      .ol-leg .ol-e { margin-left: auto; font-size: 0.72rem; }
      .ol-bkp-row .ol-e { min-width: 3.4rem; text-align: right; }
      .ol-bkp-btn .ol-sb-od { font-size: 0.95rem; }
      .ol-bkp-btn .ol-bkp-cur .ol-dim { font-weight: 500; font-size: 0.66rem; margin-left: 0.15rem; }
      .ol-bkp-more { display: inline-flex; align-items: center; gap: 0.3rem; font-size: 0.64rem; color: var(--muted); white-space: nowrap; margin-left: auto; padding-left: 0.4rem; }
      .ol-sb-sub { font-size: 0.7rem; color: var(--muted); margin-top: 0.3rem; }
      .ol-go { display: flex; align-items: center; flex-wrap: wrap; gap: 0.35rem 0.6rem; margin-top: 0.45rem; font-size: 0.72rem; color: var(--muted); }
      .ol-open { display: inline-flex; align-items: center; padding: 0.32rem 0.7rem; border-radius: 8px; background: var(--accent); color: #04210f; font-weight: 700; text-decoration: none; white-space: nowrap; }
      .ol-open:hover { filter: brightness(1.06); }
      .ol-legn { display: inline-flex; gap: 0.25rem; margin-left: 0.2rem; }
      .ol-legn a, .ol-legn span { display: inline-grid; place-items: center; min-width: 1.5rem; height: 1.5rem; border-radius: 6px; border: 1px solid var(--border2); color: var(--text); font-weight: 700; text-decoration: none; }
      .ol-legn a:hover { border-color: var(--accent); color: var(--accent); }
      .ol-evs { display: inline-flex; flex-wrap: wrap; gap: 0.25rem; align-items: center; }
      .ol-ok { color: var(--good); font-weight: 800; }
      .ol-track { display: flex; align-items: center; gap: 0.45rem; margin-top: 0.5rem; font-size: 0.78rem; flex-wrap: wrap; }
      .ol-track input[type=text] { width: 6.2rem; background: var(--surface1); border: 1px solid var(--border); border-radius: 7px; color: var(--text); font: 600 0.8rem var(--font-b); padding: 0.32rem 0.45rem; }
      .ol-track label { display: inline-flex; align-items: center; gap: 0.25rem; color: var(--muted); cursor: pointer; }
      .ol-track-msg { color: var(--good); font-weight: 700; } .ol-track-msg.bad { color: var(--bad); }
      .ol-sb-od { font-family: var(--font-d); font-weight: 700; color: var(--text-strong, var(--text)); font-variant-numeric: tabular-nums; }
      .bx-c.ol-pos { background: color-mix(in srgb, var(--good) 11%, transparent); }
      .bx-ol { display: block; margin-top: 2px; font: 700 0.6rem var(--font-m); color: var(--good); white-space: nowrap; }
      .bx-ol:empty { display: none; }
      .ol-bxl { border: 1px solid var(--border); border-radius: 12px; background: var(--surface1); overflow: hidden; }
      .ol-bxl-row { display: flex; align-items: center; gap: 0.7rem; padding: 0.45rem 0.7rem; border-bottom: 1px solid var(--border); font-size: 0.78rem; }
      .ol-books::before { content: ''; display: inline-block; width: 0.5em; height: 0.5em; margin-right: 0.35em; border-radius: 50%; border: 1.5px solid currentColor; vertical-align: 0.02em; }
      .ol-books.set::before { background: var(--accent); border-color: var(--accent); }
      .ol-books { white-space: nowrap; }
      .ol-bkp-ev .ol-books { margin-right: 0.6rem; }
      .ol-mb { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0.6rem 0; }
      .ol-offb { opacity: 0.5; }
      .ol-bxl-row:last-child { border-bottom: none; }
      .ol-bxl-row:hover { background: color-mix(in srgb, var(--accent) 5%, transparent); }
      .ol-bxl-nm { flex: 1 1 auto; min-width: 0; line-height: 1.2; }
      .ol-bxl-nm b { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ol-bxl-nm small, .ol-bxl-us small { display: block; color: var(--dim); font-size: 0.66rem; }
      .ol-bxl-us { text-align: right; font-weight: 700; font-variant-numeric: tabular-nums; }
      .ol-bxl-row .ol-bk { width: 8.5rem; }
      @media (max-width: 600px) { .ol-bxl-row .ol-bn { display: none; } .ol-bxl-row .ol-bk { width: auto; } }
    `;
    document.head.appendChild(s);
  }

  window.RonLive = { gameLines, book: (b) => book(b), logo: (b) => logo(b), useBook: (b) => !bookOff(b), cost: (b, o, sp) => cost(b, o, sp), tab: setTab, history: (spec) => (local || !(spec.by || spec.at)) && loadHist().then(() => window.RonHistory?.open(spec)), historyBet: (bet) => local && loadHist().then(() => window.RonHistory?.openBet(bet)), start, th, cells, card, ev, keep, keepLeg, evM, evB, mktP, blendP, bestP, lineUp, mainLine, rung, ladder, head, evToggle, setEvOnly, setEvMode, paint, open, badLogo: (d) => badLogo.add(d),
    legCells, legRef, betLink, cost, feeTag, slipMkt, slipFairs, slipTrackCopy, slipPick, trackSlip, legCard, legEv, legEvB, legHead, legLine, legHtml, slipHtml, setSlipBook, pickSlipBook, toggleBooks, openBooks: () => { bookOpen = true; window.parRender?.(); }, setStake, setFree, legsChanged, boxCell, boxList, booksBtn, setBooks, showOff: () => { showOff = !showOff; fillModal(); },
    /** The visitor's books as a list, or null for every book; and the ones any loaded board names. */
    bookPref: () => mine && [...mine], seenBooks: () => Object.assign({}, ...Object.values(S).map(x => x.B.books)), setEv: (v) => { setEvMode(v); booksChanged(); }, get evMode() { return evMode; },
    get on() { return !!B; }, get evOnly() { return !!B && evOnly; } };
  {
    // the public snapshot moves every 5 minutes: a look every 2.5 is enough (and each is GitHub's cached copy)
    poll(); setInterval(poll, local ? 10000 : 150000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  }
})();
