// Ron's Tools futures (12/30): season-long odds on every sport, every book side by side. A page adds a "futures" tool and calls
//
//   RonFutures.render(el, { sport, logo: (ab) => url, lg: 'epl' | 'all' | null, leagues: { epl: 'Premier League' }, ours: 'season.json' })
//
// The data is the odds branch's local/futures.mjs: /api/futures/<sport> on Ron's Mac, <sport>-futures.json in the public snapshot, read about
// hourly. Each book carries its own time and one read over 6 hours ago is already gone, so the boards' 30-minute rule doesn't apply here.
// DraftKings, BetMGM, theScore, Caesars and BetOnline are read in a browser, a sport at a time, about every 3 hours: they last 10, and past 5
// they still show but are never the best price.
// `ours` (NFL, 1/01) is the page's own file: the season played out from results and posted spreads (scripts/nfl-season.js). It's for reading only: no EV,
// colour or order comes off it, and where it sits far from the market it gets a ?. Nothing here is tracked, logged or paired (the venues settle ties and
// awards differently). The fees are below. Polymarket is 0.11, what an app user under $10,000 a month pays (docs.polymarket.us/fees).
// Novig charges futures 0.06, twice its game lines (docs.novig.com fees, and each market's own field). ProphetX is 0.025 (its 12/09 fee sheet).
(function () {
  const local = !/[?&]pub\b/.test(location.search) && /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|[\w-]+\.local$)/.test(location.hostname);
  const url = (sp) => local ? `/api/futures/${sp}` : `https://raw.githubusercontent.com/wizard-ron17/ron-odds/main/${sp}-futures.json`;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const BK = { fanduel: 'FanDuel', draftkings: 'DraftKings', betmgm: 'BetMGM', caesars: 'Caesars', thescore: 'theScore', betrivers: 'BetRivers', betonline: 'BetOnline', kalshi: 'Kalshi', polymarket_us: 'Polymarket', novig: 'Novig', prophetx: 'ProphetX', cdna: 'Crypto.com', bovada: 'Bovada', pinnacle: 'Pinnacle', circa: 'Circa' }, ORDER = Object.keys(BK);
  const FEE = { kalshi: 0.07, polymarket_us: 0.11, novig: 0.06, prophetx: 0.025, cdna: 0.07 }, SIZED = new Set(['kalshi', 'polymarket_us', 'novig', 'prophetx', 'cdna']), MINUSD = 3;
  const imp = (o) => o > 0 ? 100 / (o + 100) : -o / (-o + 100), net = (b, o) => { const p = imp(o), f = FEE[b] || 0; return 1 / (p + f * p * (1 - p)); };
  const SLOW = new Set(['draftkings', 'betmgm', 'thescore', 'caesars', 'betonline']), H = 3600e3, srcAt = (b) => S[cur?.opt.sport]?.D?.src[b] ?? 0, aged = (b) => SLOW.has(b) && Date.now() - srcAt(b) > 5 * H;
  // an exchange price counts as the best only with real money behind it (Polymarket: only once its order book has been read), a slow book's only while it's recent
  const real = (b, q) => !aged(b) && (!SIZED.has(b) || (q[1] != null && q[1] >= MINUSD));
  const N = { nfl: { title: 'Super Bowl', 'conf:AFC': 'AFC champion', 'conf:NFC': 'NFC champion', wins: 'Win totals' }, nba: { title: 'Champion', 'conf:East': 'East champion', 'conf:West': 'West champion', wins: 'Win totals' },
    nhl: { title: 'Stanley Cup', 'conf:East': 'East champion', 'conf:West': 'West champion' }, mlb: { title: 'World Series', 'conf:AL': 'AL pennant', 'conf:NL': 'NL pennant' }, soccer: { title: 'Winner' } };
  const W = { playoffs: 'Make the playoffs', points: 'Season points', pres: "Presidents' Trophy", top4: 'Top 4', relegated: 'Relegated', scorer: 'Top scorer', assists: 'Most assists', mvp: 'MVP', opoy: 'Offensive Player', dpoy: 'Defensive Player', oroy: 'Offensive Rookie', droy: 'Defensive Rookie',
    cpoy: 'Comeback Player', coy: 'Coach of the Year', roy: 'Rookie of the Year', smoy: 'Sixth Man', mip: 'Most Improved', clutch: 'Clutch Player', fmvp: 'Finals MVP', efmvp: 'East Finals MVP', wfmvp: 'West Finals MVP', hart: 'Hart (MVP)', calder: 'Calder (rookie)', norris: 'Norris (defenseman)', vezina: 'Vezina (goalie)', artross: 'Art Ross (points)', richard: 'Richard (goals)' };
  const name = (sp, k) => N[sp]?.[k] || W[k] || (k.startsWith('div:') ? k.slice(4) : k.startsWith('seed1:') ? `${k.slice(6)} #1 seed` : k);
  // the row of buttons: conferences, divisions and seeds are one button each, a table per group under it
  const TAB = (k) => /^(conf|div|seed1):/.test(k) ? k.split(':')[0] : k;
  const TABN = (sp, t) => t === 'conf' ? (sp === 'mlb' ? 'Pennants' : 'Conferences') : t === 'div' ? 'Divisions' : t === 'seed1' ? '#1 seed' : name(sp, t);
  const RANK = ['title', 'conf', 'div', 'seed1', 'playoffs', 'top4', 'relegated', 'wins', 'points', 'pres', 'scorer', 'assists', 'mvp', 'hart', 'opoy', 'dpoy', 'norris', 'vezina', 'oroy', 'droy', 'roy', 'calder', 'artross', 'richard', 'smoy', 'mip', 'clutch', 'cpoy', 'coy', 'fmvp', 'efmvp', 'wfmvp'];
  const PERSON = new Set(RANK.slice(RANK.indexOf('scorer')));
  const S = {}, F = { tab: 'title', side: 'y', q: '', view: innerWidth < 760 ? 'cards' : 'table', all: {} };   // S: sport -> { D, at, busy, err }
  let cur = null, card = null;

  function load(sp) {
    const s = S[sp] ||= {}; if (s.busy || (s.at && Date.now() - s.at < 5 * 60e3)) return; s.busy = true;
    fetch(url(sp), local ? { cache: 'no-store' } : {}).then((r) => r.ok ? r.json() : Promise.reject(new Error(r.status))).then((d) => { s.D = d; s.err = null; }).catch((e) => { s.err = e; }).finally(() => { s.busy = false; s.at = Date.now(); draw(); });
  }
  // ours: this season's only, by club. A win total is read off the wins it finishes with, a tie at the number given back
  function loadOurs(sp, f) { const s = S[sp] ||= {}; if (!f || !window.dataFetch || (s.oAt && Date.now() - s.oAt < 10 * 60e3)) return; s.oAt = Date.now(); dataFetch(f).then((r) => r.ok ? r.json() : Promise.reject()).then((o) => { s.O = o; draw(); if (card != null) fill(); }).catch(() => {}); }
  function oursP(r, m, no) {
    const O = cur.opt.ours && S[cur.opt.sport]?.O, t = O && r.ab && m.s - 1 === O.s ? O.t[r.ab] : null; if (!t) return null;
    const k = TAB(m.k); let p = null;
    if (k === 'wins') { let o = 0, u = 0; for (const [w, q] of Object.entries(t.wins)) { if (+w > r.L) o += q; else if (+w < r.L) u += q; } p = o + u > 0 ? o / (o + u) : null; } else if (!PERSON.has(k)) p = t[k] ?? null;
    return p == null ? null : no ? 1 - p : p;
  }
  // the top and bottom of 20,000 runs aren't a price
  const oTxt = (p) => p < 0.001 ? '&lt;0.1%' : p > 0.999 ? '&gt;99.9%' : pct(p), oAm = (p) => p < 0.001 || p > 0.999 ? '' : Odds.am(p), oFar = (p, f) => p != null && f != null && Math.abs(p - f) >= 0.06;
  const oQ = (p, f) => oFar(p, f) ? '<span class="fu-q" title="Ours and the market are far apart here. Read it as a question, not a bet">?</span>' : '';
  // a book read too long ago is dropped here too: if the Mac stops, the snapshot stays up and its prices don't
  const live = (D) => { const ok = Object.keys(D.src).filter((b) => Date.now() - D.src[b] < (SLOW.has(b) ? 10 : 6) * H), keep = (q) => Object.fromEntries(Object.entries(q).filter(([b]) => ok.includes(b)));
    return ok.length === Object.keys(D.src).length ? D : { ...D, src: Object.fromEntries(ok.map((b) => [b, D.src[b]])), m: ok.length ? D.m.map((m) => ({ ...m, r: m.r.map((r) => ({ ...r, y: keep(r.y), x: keep(r.x) })).filter((r) => Object.keys(r.y).length + Object.keys(r.x).length) })).filter((m) => m.r.length) : [] }; };
  const mine = () => window.RonLive?.bookPref?.() || null;
  /** A row's prices on one side: every book's, the best you can bet (fees in), and its EV against the market's fair. */
  function side(r, no) {
    const q = no ? r.x : r.y, f = r.f == null ? null : no ? 1 - r.f : r.f, own = mine(); let best = null;
    for (const b of ORDER) if (q[b] && (!own || own.includes(b)) && real(b, q[b])) { const d = net(b, q[b][0]); if (!best || d > best.d) best = { b, o: q[b][0], d, max: q[b][1] }; }
    return { q, f, best, ev: best && f != null && r.n >= 2 ? best.d * f - 1 : null };
  }
  /** A win total shows one line a team: the one most books post, then the one nearest even. The rest are in its card. */
  function lines(rows) {
    const T = new Map(); for (const r of rows) (T.get(r.ab) ?? T.set(r.ab, []).get(r.ab)).push(r);
    const two = (r) => ORDER.filter((b) => r.y[b] && r.x[b]).length;
    return [...T.values()].map((a) => ({ ...a.sort((x, y) => two(y) - two(x) || Math.abs((x.f ?? 0) - 0.5) - Math.abs((y.f ?? 0) - 0.5))[0], alt: a.sort((x, y) => x.L - y.L) }));
  }
  const pct = (p) => Odds.pct(p);
  const lg = (b) => `<img class="fu-bk" src="${window.RON_BOOK_LOGO?.[b] || ''}" alt="" loading="lazy">`;
  // an edge this big is usually a slow or odd price, not a gift (Arbs hides them): shown, never green
  const FAR = 0.25;
  const evH = (v) => v == null ? '<span class="fu-no">·</span>' : v > FAR ? `<b class="fu-ev far" title="Far off the other books: check it before you bet">+${Math.round(v * 100)}%?</b>` : `<b class="fu-ev ${v > 0 ? 'up' : ''}">${v > 0 ? '+' : ''}${(v * 100).toFixed(1)}%</b>`;
  const who = (r, m) => { const src = r.ab && cur.opt.logo ? cur.opt.logo(r.ab, m.lg) : '', L = r.L != null ? ` <span class="fu-ln">${F.side === 'n' ? 'U' : 'O'} ${r.L}</span>` : ''; return `${src ? `<img class="fu-tm" src="${esc(src)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : '<span class="fu-tm"></span>'}<span class="fu-nm">${esc(r.w)}${L}</span>`; };

  function pick(D) {          // the league(s) on show, their markets, the button picked
    const L = cur.opt.lg, M = D.m.filter((m) => !m.lg || !L || L === 'all' || m.lg === L), tabs = [...new Set(M.map((m) => TAB(m.k)))].sort((a, b) => RANK.indexOf(a) - RANK.indexOf(b));
    if (!tabs.includes(F.tab)) F.tab = tabs[0]; return { tabs, on: M.filter((m) => TAB(m.k) === F.tab) };
  }
  function draw() {
    if (!cur?.el?.isConnected) return; const { el, opt } = cur, s = S[opt.sport]; css();
    if (!s?.D) { el.innerHTML = `<div class="empty">${s?.err ? 'The futures didn\'t load. Try again in a few minutes.' : 'Loading futures…'}</div>`; return; }
    const D = live(s.D), { tabs, on } = pick(D);
    if (!tabs.length) { el.innerHTML = `<div class="empty">${s.D.m.length && !D.m.length ? 'These odds are too old to show. They come back with the next read.' : 'No futures posted here right now.'}</div>`; return; }
    const kind = on[0].t, no = kind !== 'one' && F.side === 'n', q = F.q.trim(), keys = on.flatMap((m) => m.r.flatMap((r) => [...Object.keys(r.y), ...Object.keys(r.x)])), books = ORDER.filter((b) => keys.includes(b));
    const chip = (t) => `<button class="pbf-chip ${F.tab === t ? 'active on' : ''}" aria-pressed="${F.tab === t}" onclick="RonFutures.set('tab','${t}')">${esc(TABN(opt.sport, t))}</button>`;
    const sw = kind === 'one' ? '' : `<div class="fu-sw" role="group" aria-label="Side">${(kind === 'ou' ? [['y', 'Over'], ['n', 'Under']] : [['y', 'Yes'], ['n', 'No']]).map(([v, l]) => `<button class="${(F.side === 'n') === (v === 'n') ? 'on' : ''}" aria-pressed="${(F.side === 'n') === (v === 'n')}" onclick="RonFutures.set('side','${v}')">${l}</button>`).join('')}</div>`;
    const old = Object.entries(D.src).filter(([b]) => books.includes(b)), ago = (t) => { const m = Math.round((Date.now() - t) / 6e4); return m < 60 ? `${Math.max(1, m)}m` : `${Math.round(m / 60)}h`; }, last = Math.min(...old.map((x) => x[1]));
    let shown = 0, owned = false; const deck = [];
    const parts = on.map((m) => {
      let rows = kind === 'ou' ? lines(m.r) : m.r; rows = rows.map((r) => ({ r, m, ...side(r, no), o: oursP(r, m, no) })).filter((x) => Object.keys(x.q).length && (!q || matchQ({ name: x.r.w, team: x.r.ab || '', opp: '' }, q)));
      if (no || kind === 'ou') rows.sort((a, b) => (b.f ?? 0) - (a.f ?? 0));
      if (!rows.length) return ''; const key = `${m.lg || ''}|${m.k}|${m.s}`, cap = q || F.all[key] ? 1e9 : on.length > 1 ? 10 : 25, more = rows.length - cap; rows = rows.slice(0, cap); shown += rows.length;
      const at = deck.length, ow = rows.some((x) => x.o != null); deck.push(...rows); if (ow) owned = true;
      const ttl = m.lg && (!opt.lg || opt.lg === 'all') ? `${opt.leagues?.[m.lg] || m.lg} · ${name(opt.sport, m.k)}` : name(opt.sport, m.k), top = `<h3 class="fu-h">${esc(ttl)} <small>${m.s - 1}-${String(m.s).slice(2)}</small></h3>`.replace(/(\d{4})-(\d\d)(?=<\/small>)/, opt.sport === 'mlb' ? String(m.s) : '$1-$2');
      const body = F.view === 'cards' ? `<div class="fu-cards">${rows.map((x, i) => `<button class="fu-card" onclick="RonFutures.open(${at + i})"><span class="fu-who">${who(x.r, m)}</span><span class="fu-px">${x.best ? `${lg(x.best.b)}<b>${Odds.px(x.best.o)}</b>` : `<span class="fu-no">${mine() && !Object.keys(x.q).some((b) => mine().includes(b)) ? 'not at your books' : 'too little money up'}</span>`}</span><span class="fu-sub">${x.o != null ? `<b class="fu-o">Ours ${[oAm(x.o), oTxt(x.o)].filter(Boolean).join(' · ')}${oQ(x.o, x.f)}</b><br>` : ''}${x.f != null ? `Market ${Odds.am(x.f)} · ${pct(x.f)}` : 'No market fair'}</span><span class="fu-sub r">${x.ev != null ? `EV ${evH(x.ev)}` : ''}</span></button>`).join('')}</div>`
        : `<div class="fu-wrap"><table class="u-tbl fu-t${books.length > 7 ? ' many' : ''}${books.length > 10 ? ' lots' : ''}"><thead><tr><th>${PERSON.has(m.k) ? (m.k === 'coy' ? 'Coach' : 'Player') : 'Team'}</th>${ow ? '<th class="num">Ours</th>' : ''}<th class="num">Market</th><th class="num">Best</th><th class="num">EV</th>${books.map((b) => `<th class="num" title="${BK[b]}">${lg(b)}<span class="fu-bn">${BK[b]}</span></th>`).join('')}</tr></thead><tbody>${rows.map((x, i) => `<tr onclick="RonFutures.open(${at + i})"><td><span class="fu-who">${who(x.r, m)}</span></td>${ow ? `<td class="u-fair fu-ot" data-sv="${x.o ?? ''}">${x.o != null ? `<b>${oAm(x.o) || oTxt(x.o)}</b>${oQ(x.o, x.f)}${oAm(x.o) ? `<small>${oTxt(x.o)}</small>` : ''}` : '<span class="fu-no">·</span>'}</td>` : ''}${x.f != null ? uiFair(x.f, x.r.n === 1 ? '1 book' : '') : '<td class="u-fair"><span class="fu-no">·</span></td>'}<td class="num" data-sv="${x.best ? x.best.d : ''}">${x.best ? `<span class="fu-px">${lg(x.best.b)}<b>${Odds.px(x.best.o)}</b></span>` : '<span class="fu-no">·</span>'}</td><td class="num" data-sv="${x.ev ?? ''}">${evH(x.ev)}</td>${books.map((b) => { const z = x.q[b]; return `<td class="num${x.best?.b === b ? ' fu-top' : ''}" data-sv="${z ? net(b, z[0]) : ''}">${z ? `<span class="${real(b, z) ? '' : 'fu-thin'}"${real(b, z) ? '' : ` title="${aged(b) ? `Read ${Math.round((Date.now() - srcAt(b)) / H)}h ago` : z[1] == null ? 'Size not checked' : 'Almost nothing up at this price'}"`}>${Odds.px(z[0])}</span>` : '<span class="fu-no">·</span>'}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>`;
      return `<section class="fu-sec">${top}${body}${more > 0 ? `<button class="pbf-chip fu-more" onclick="RonFutures.more('${esc(key)}')">Show ${more} more</button>` : ''}</section>`;
    }).join('');
    cur.deck = deck;
    window.RonShare?.set('RonFutures.set', () => ({ kind: 'bets', title: `${on.length === 1 ? name(opt.sport, on[0].k) : TABN(opt.sport, F.tab)} odds`, sub: `Best price at ${mine() ? 'my books' : `${books.length} books`} · fair = the market without the books' cut`, cols: ['Best price', 'Fair', 'Chance'],
      rows: (on.length === 1 ? deck : [...deck].sort((a, b) => (b.f ?? 0) - (a.f ?? 0))).filter((x) => x.best).slice(0, 10).map((x) => ({ name: x.r.w, img: x.r.ab && opt.logo ? opt.logo(x.r.ab, x.m.lg) : null, ...(x.r.L != null ? { side: [`${no ? 'U' : 'O'} ${x.r.L}`, no ? 'u' : 'o'] } : kind === 'yn' ? { side: [no ? 'No' : 'Yes', no ? 'u' : 'o'] } : {}),
        bet: name(opt.sport, x.m.k), line: x.m.lg ? opt.leagues?.[x.m.lg] || '' : x.o != null ? `Ours ${oTxt(x.o).replace('&lt;', '<').replace('&gt;', '>')}` : '', price: [x.best.b, BK[x.best.b], Odds.px(x.best.o)], fair: x.f != null ? [Odds.am(x.f), ''] : ['', ''], big: x.f != null ? pct(x.f) : '', small: x.ev != null && x.ev <= FAR ? `EV ${x.ev > 0 ? '+' : ''}${(x.ev * 100).toFixed(1)}%` : '' })) }));
    el.innerHTML = `<div class="fu-tabs" role="group" aria-label="Market">${tabs.map(chip).join('')}</div>
      ${uiSearch('fu-q', 'RonFutures.set', F.q, 'Search a team or player')}
      <div class="fu-bar">${sw}<div class="lb-toolbar"><div class="view-switch">${[['table', 'Table'], ['cards', 'Cards']].map(([v, l]) => `<button class="view-btn${F.view === v ? ' active' : ''}" aria-pressed="${F.view === v}" onclick="RonFutures.set('view','${v}')">${l}</button>`).join('')}</div>${F.view === 'table' && window.uiZoomBtn ? uiZoomBtn() : ''}${window.RonLive?.booksBtn?.() || ''}${window.RonShare ? RonShare.button('RonFutures.set', 'The top 10 as an image to share') : ''}</div></div>
      <div class="result-meta"><b>${shown} shown</b> · Odds read ${ago(Math.max(...old.map((x) => x[1])))} to ${ago(last)} ago · <b>${books.length} book${books.length === 1 ? '' : 's'}</b></div>
      ${parts || '<div class="empty">Nobody matches.</div>'}
      <div class="t3-note">Market is the average the books agree on with their cut taken out: each book's whole list, or both sides of a yes / no or over / under price, then the middle book. ${owned ? `Ours is our own number: the rest of the season and the playoffs played out 20,000 times, from the results so far, how good the sportsbooks' weekly spreads say each team is, and the league's own tiebreakers. It never looks at futures prices. No past futures prices exist to test it against, so a gap isn't a bet: a ? marks the big ones. ` : "It is not our own number: we don't have a futures model here yet. "}EV is the best price against it, fees in, and needs at least two books. A bet here can tie your money up for months, and books settle ties and awards by their own rules, so read those first. An EV with a ? is far off the other books, usually a slow price, so check it. A faded price has almost no money behind it, or its size hasn't been checked, so it's never called the best.</div>`;
    const t = el.querySelector('.fu-tabs .on'), w = t?.parentElement; if (w) w.scrollLeft = t.offsetLeft - (w.clientWidth - t.offsetWidth) / 2;
  }
  const onBooks = () => { if (cur?.el?.isConnected) draw(); };       // your books changed in Settings
  let dlg = null;
  function open(i) { if (!cur?.deck?.[i]) return; card = i; dlg = RonModal.open('fu-back', { cls: 'pm fu-m', label: 'Every book', nav: { prev: 'RonFutures.step(-1)', next: 'RonFutures.step(1)' }, onClose: () => { card = null; } }); fill(); }
  function fill() {
    const { r, m } = cur.deck[card]; RonModal.navState('fu-back', card, cur.deck.length);
    const S2 = m.t === 'one' ? [['To win', false]] : m.t === 'ou' ? [['Over', false], ['Under', true]] : [['Yes', false], ['No', true]];
    const list = (row) => S2.map(([l, no]) => { const z = side(row, no), bs = ORDER.filter((b) => z.q[b]).sort((a, b) => net(b, z.q[b][0]) - net(a, z.q[a][0])); if (!bs.length) return '';
      return `<div class="fu-ms"><h4>${l}${row.L != null ? ` ${row.L}` : ''}${(() => { const o = oursP(row, m, no); return o != null ? ` <small class="fu-o">Ours ${[oAm(o), oTxt(o)].filter(Boolean).join(' · ')}${oQ(o, z.f)}</small>` : ''; })()}${z.f != null ? ` <small>Market ${Odds.am(z.f)} · ${pct(z.f)}</small>` : ''}</h4>${bs.map((b) => { const [o, max] = z.q[b], ok = real(b, z.q[b]), ev = z.f != null && row.n >= 2 ? net(b, o) * z.f - 1 : null; return `<div class="fu-mr${z.best?.b === b ? ' top' : ''}">${lg(b)}<span>${BK[b]}${SIZED.has(b) ? `<small>${max == null ? 'size not checked' : ok ? `$${Math.round(max).toLocaleString('en-US')} up` : 'almost nothing up'}</small>` : max ? `<small>max $${Math.round(max).toLocaleString('en-US')}</small>` : ''}</span><b>${Odds.px(o)}</b>${evH(ok ? ev : null)}</div>`; }).join('')}</div>`; }).join('');
    const rest = m.t === 'ou' ? r.alt.filter((a) => a.L !== r.L) : [];
    dlg.innerHTML = `<button class="pm-x" onclick="RonModal.close('fu-back')" aria-label="Close">×</button><div class="fu-mh"><span class="fu-who">${who({ ...r, L: null }, m)}</span><small>${esc(m.lg ? `${cur.opt.leagues?.[m.lg] || m.lg} · ` : '')}${esc(name(cur.opt.sport, m.k))}</small></div>${list(r)}${rest.length ? `<details class="fu-alt"><summary>${rest.length} other line${rest.length === 1 ? '' : 's'}</summary>${rest.map(list).join('')}</details>` : ''}`;
  }
  let styled = false;
  function css() {
    if (styled) return; styled = true; const st = document.createElement('style');
    st.textContent = `.fu-tabs { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-bottom: 0.7rem; position: relative; } .fu-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.7rem; margin-bottom: 0.4rem; }
    .fu-sw { display: inline-flex; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; } .fu-sw button { background: var(--surface1); color: var(--muted); border: none; font: 700 0.78rem var(--font-b); padding: 0.4rem 0.8rem; cursor: pointer; } .fu-sw button.on { background: var(--accent); color: #04120a; }
    .fu-o { color: var(--accent); font-weight: 700; } .fu-ms h4 small { display: inline-block; white-space: nowrap; } .fu-ms h4 small.fu-o { color: var(--accent); font-weight: 700; margin-right: 0.35rem; } .fu-q { color: var(--warn, var(--gold)); font-weight: 800; margin-left: 0.15rem; cursor: help; } .fu-t.u-tbl.u-tbl td.fu-ot b { color: var(--accent); }
    .fu-h { font: 700 1rem var(--font-d); color: var(--text-strong); margin: 1rem 0 0.5rem; } .fu-h small { font: 500 0.74rem var(--font-b); color: var(--muted); }
    .fu-who { display: inline-flex; align-items: center; gap: 0.5rem; font-weight: 700; color: var(--text-strong); text-align: left; } .fu-tm { width: 24px; height: 24px; object-fit: contain; flex: 0 0 24px; } .fu-ln { color: var(--muted); font-weight: 600; white-space: nowrap; }
    .fu-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; border: 1px solid var(--border); border-radius: 10px; background: var(--surface0); } .fu-t { width: 100%; border-collapse: collapse; } .fu-t tbody td { border-top: 1px solid var(--border); } .fu-t tbody tr:hover td { background-color: var(--surface1); }
    .fu-bar .lb-toolbar { margin: 0; flex: 1 1 auto; justify-content: flex-start; } .fu-t tbody tr { cursor: pointer; } .fu-t th .fu-bk { vertical-align: -3px; margin-right: 0.3rem; } .fu-bk { width: 16px; height: 16px; border-radius: 4px; object-fit: cover; flex: 0 0 16px; } .fu-px { display: inline-flex; align-items: center; gap: 0.35rem; }
    .fu-t.u-tbl.u-tbl th.num, .fu-t.u-tbl.u-tbl td.num { text-align: right; white-space: nowrap; } .fu-t.u-tbl.u-tbl td.fu-top { background-color: color-mix(in srgb, var(--accent) 10%, transparent); } .fu-t td.fu-top span { font-weight: 700; color: var(--text-strong); }
    .fu-no { color: var(--dim); } .fu-thin { opacity: 0.45; } .fu-ev { color: var(--muted); font-weight: 600; } .fu-t.u-tbl.u-tbl td b.fu-ev { color: var(--muted); } .fu-ev.up, .fu-t.u-tbl.u-tbl td b.fu-ev.up { color: var(--good); font-weight: 800; } .fu-ev.far { color: var(--warn, var(--gold)); font-weight: 700; } .fu-more { margin-top: 0.6rem; } .fu-t.many .fu-bn { display: none; } .fu-t.many th .fu-bk { width: 20px; height: 20px; flex-basis: 20px; margin-right: 0; } .fu-t.many .fu-who > span:last-child { white-space: nowrap; } .fu-t.u-tbl.u-tbl.lots th, .fu-t.u-tbl.u-tbl.lots td { padding-left: 0.28rem; padding-right: 0.28rem; } .fu-t.u-tbl.u-tbl.lots td { font-size: 0.75rem; letter-spacing: -0.015em; } .fu-t.lots tbody td:first-child, .fu-t.lots th:first-child { padding-left: 0.6rem !important; } .fu-t.lots .fu-who { gap: 0.35rem; font-size: 0.8rem; }
    .fu-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 0.55rem; } .fu-card { display: grid; grid-template-columns: 1fr auto; gap: 0.3rem 0.7rem; align-items: center; padding: 0.7rem 0.85rem; background: var(--surface1); border: 1px solid var(--border); border-radius: 10px; color: var(--text); font: inherit; cursor: pointer; text-align: left; } .fu-card:hover { border-color: var(--border2); }
    .fu-card .fu-px { justify-self: end; } .fu-card .fu-px b { font-size: 1.05rem; color: var(--text-strong); } .fu-sub { font-size: 0.76rem; color: var(--muted); } .fu-sub.r { justify-self: end; }
    .pm.fu-m { max-width: 520px; padding: 1.1rem 1.15rem 1.15rem; } .fu-mh { display: flex; flex-direction: column; gap: 0.15rem; padding-right: 2.2rem; } .fu-mh .fu-who { font-size: 1.15rem; } .fu-mh small { color: var(--muted); } .fu-ms h4 { font: 700 0.9rem var(--font-d); color: var(--text-strong); margin: 0.95rem 0 0.35rem; } .fu-ms h4 small { font: 500 0.78rem var(--font-b); color: var(--muted); }
    .fu-mr { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto 3.9rem; align-items: center; gap: 0.6rem; padding: 0.45rem 0.55rem; border-top: 1px solid var(--border); } .fu-mr.top { background: color-mix(in srgb, var(--accent) 10%, transparent); } .fu-mr small { color: var(--muted); font-size: 0.74rem; margin-left: 0.45rem; display: inline-block; } .fu-mr > b, .fu-mr > :last-child { text-align: right; } .fu-alt { margin-top: 1rem; } .fu-alt summary { cursor: pointer; color: var(--accent); font-weight: 700; }
    @media (max-width: 760px) { .fu-tabs { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; padding: 1px 0 2px; } .fu-t.u-tbl.u-tbl td .fu-nm { white-space: normal; overflow-wrap: anywhere; min-width: 0; line-height: 1.2; } .fu-t.u-tbl.u-tbl td:first-child { min-width: 9.5rem; } .fu-t.u-tbl.u-tbl .u-pin-wrap { max-width: 10.5rem; } html.u-zoom-60 .fu-t.u-tbl.u-tbl .u-pin-wrap { max-width: 12.5rem; } .fu-t .fu-who { gap: 0.4rem; } .fu-t .fu-tm { width: 20px; height: 20px; flex-basis: 20px; } .fu-tabs::-webkit-scrollbar { display: none; } .fu-tabs button { flex: 0 0 auto; } .fu-bn { display: none; } .fu-cards { grid-template-columns: 1fr; } }`;
    document.head.appendChild(st);
  }
  window.RonFutures = {
    render(el, opt) { if (!el) return; cur = { el, opt, deck: [] }; window.RonLive?.start?.(opt.sport, onBooks); load(opt.sport); loadOurs(opt.sport, opt.ours); draw(); },
    set(k, v) { F[k] = v; if (k === 'tab') F.side = 'y'; draw(); }, more(k) { F.all[k] = 1; draw(); }, redraw: draw, open,
    step(d) { const n = card + d; if (cur?.deck[n]) { card = n; fill(); } },
  };
  setInterval(() => { if (cur?.el?.isConnected && cur.el.closest('.visible') && !document.hidden && card == null && document.activeElement?.id !== 'fu-q') { load(cur.opt.sport); loadOurs(cur.opt.sport, cur.opt.ours); } }, 60e3);
})();
