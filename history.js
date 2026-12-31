// Line history (11/16, Ron): one market's prices at every book from when it opened to the close, with our fair, the
// market's and their blend on the same chart. The odds server reads them from its logs (local/history.mjs, /api/history).
// On the Mac it reads the odds server (/api/history: every change at every book since 11/09). On the public site (12/23)
// it reads the snapshot's history (publish.mjs, raw GitHub: hist/<sport>/<game>/, 5-minute steps since the game first
// appeared, gone at the start), so there only the market modal and the Picks card use it; Plays' Record and the tracker
// look past games up by name and stay on the Mac. Used by the market modal's History tab (odds-live.js) and, through
// RonHistory.open, by Ron's Plays (Picks, Open, Record) and the tracker.
//
//   RonHistory.render(el, spec)   draw into el; spec = { sp, g (game id), p (player id), m (board market), side: 'yes'|'no',
//                                 start?, n? (player name), mark?: { t, o (odds), b (book), label } }
//   RonHistory.open(spec)         the same in its own modal (spec.title for its heading)
(function () {
  if (window.RonHistory) return;
  const imp = (o) => o > 0 ? 100 / (o + 100) : -o / (-o + 100);
  const am = (p) => { const a = Math.round(p >= 0.5 ? -100 * p / (1 - p) : 100 * (1 - p) / p); return a === -100 ? 100 : a; };
  const amS = (p) => Odds.px(am(p));
  const lg = (p) => Math.log(p / (1 - p));
  const pct = (p) => (p * 100).toFixed(p < 0.1 ? 1 : 0) + '%';
  function power2(po, pu) { let lo = 0.5, hi = 3; for (let i = 0; i < 40; i++) { const k = (lo + hi) / 2; if (po ** k + pu ** k > 1) lo = k; else hi = k; } return po ** ((lo + hi) / 2); }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const SIZED = new Set(['novig', 'kalshi', 'prophetx', '4cx', 'betopenly', 'cdna', 'polymarket_us']), LIQ_MIN = 3;
  const cache = new Map();                                   // spec key -> promise of the server's answer
  // the same test as odds-live.js: the Mac (or the LAN) reads the server, anything else the public snapshot
  const LOCAL = !/[?&]pub\b/.test(location.search) && /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|[\w-]+\.local)$/.test(location.hostname);
  const PUB = 'https://raw.githubusercontent.com/wizard-ron17/ron-odds/main/';
  const gameFile = (id) => String(id).replace(/[^\w@-]+/g, '_').replace(/@/g, '-at-');
  const pj = (u) => fetch(PUB + u).then(r => { if (!r.ok) throw new Error(r.status === 404 ? 'gone' : 'HTTP ' + r.status); return r.json(); });
  const GAMES = new Map();                                   // sport/game -> promise of { index, blocks: [chunk] }, kept 2 minutes
  // the public answer, in the server's shape: a game's blocks merged for one player's market
  async function pubHistory(s) {
    if (s.at || s.by) return { error: 'Line history for past picks is on Ron\'s Mac only.' };
    const k = s.sp + '/' + gameFile(s.g);
    if (!GAMES.has(k)) {
      GAMES.set(k, (async () => {
        const ix = await pj(`hist/${k}/index.json`);
        const [blocks, board] = await Promise.all([Promise.all((ix.blocks || []).map(b => pj(`hist/${k}/${b}.json`).catch(() => null))), pj(`${s.sp}.json`).catch(() => ({}))]);
        return { ix, blocks: blocks.filter(Boolean), info: board.books || {} };
      })());
      setTimeout(() => GAMES.delete(k), 120e3);
    }
    let G; try { G = await GAMES.get(k); } catch (e) { GAMES.delete(k); return { error: e.message === 'gone' ? 'This game has started: its history is off the public site.' : e.message }; }
    const books = {}, fair = [];
    for (const c of G.blocks) {
      const h = c.p?.[s.p]?.[s.m]; if (!h) continue;
      for (const r of h.f || []) fair.push([r[0] * 60e3, r[1], r[2], r[3], r[4]]);
      for (const [b, rows] of Object.entries(h.k || {})) {
        const o = books[b] ||= { y: [], n: [] };
        for (const r of rows) { o.y.push([r[0] * 60e3, r[1], r[3]]); o.n.push([r[0] * 60e3, r[2], r[4]]); }
      }
    }
    for (const o of Object.values(books)) for (const sd of ['y', 'n']) if (o[sd].every(r => r[1] == null)) o[sd] = [];
    return { pub: 1, sp: s.sp, gid: s.g, pid: s.p, mkt: s.m, name: s.n || '', start: s.start || G.ix.start, books, info: G.info, mreb: [], fair, plays: [], who: null };
  }

  // Colour by kind (11/16, Ron: "color code books"): sportsbooks blue, exchanges orange (a validated pair, both themes; a dozen
  // books can't each get a hue anyone tells apart, so a book is named by tapping its chip or hovering). The three fairs are
  // ink, told apart by pattern and a label at the right edge: Market solid, Ron dashed, Blend dotted.
  const dark = () => { const c = getComputedStyle(document.body).backgroundColor.match(/\d+/g) || [255, 255, 255]; return (+c[0] + +c[1] + +c[2]) / 3 < 110; };
  const COL = () => dark() ? { book: '#3987e5', exch: '#d95926' } : { book: '#2a78d6', exch: '#eb6834' };
  // each book in its own logo's colour (11/16, Ron), its logo at the end of its line names it, so two alike still read apart.
  // Mid-tone versions that hold on both themes; a black logo (Novig) takes a light grey. Unknown books: a stable pick from SPARE.
  const BRAND = { draftkings: '#5cb84a', fanduel: '#1493ff', betmgm: '#d2b46e', caesars: '#a8854f', betrivers: '#f5b324', thescore: '#4f7dff',
    bet365: '#2aa35f', propbuilder: '#9b8afb', fanatics: '#e4485d', hard_rock: '#9a6cf6', pinnacle: '#f26522', bookmaker: '#d9534f', espnbet: '#e5484d',
    novig: '#b4bcc8', polymarket_us: '#5b7cff', polymarket: '#5b7cff', prophetx: '#3fcf7a', cdna: '#2d9cfa', '4cx': '#8a86f2', kalshi: '#19c99a',
    betopenly: '#ff8a65', fliff: '#7b61ff', courtside: '#5cb84a', bally_bet: '#e86a92', betonline: '#e04b3c', bovada: '#e2342d', circa: '#c8a24a' };
  const SPARE = ['#e08bd0', '#6cc5d9', '#c9a0ff', '#ffb36b', '#8fd16a', '#ff8fa3'];
  const brand = (id) => BRAND[id] || SPARE[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % SPARE.length];
  const EXCHS = new Set(['novig', 'prophetx', 'kalshi', 'polymarket_us', 'polymarket', '4cx', 'betopenly', 'sporttrade', 'stx', 'cdna']);
  const DASH = { mkt: '', ron: '7 4', blend: '1.5 3.5' };
  const swatch = (color, dash) => `<svg width="18" height="6" aria-hidden="true"><line x1="1" y1="3" x2="17" y2="3" stroke="${color}" stroke-width="2.5" stroke-linecap="round"${dash ? ` stroke-dasharray="${dash}"` : ''}/></svg>`;

  // spec.by = { sport, game, start, player, mkt (viewer key), point }: a Plays log row or a tracker leg, matched by name
  const keyOf = (s) => s.at ? JSON.stringify(s.at) : s.by ? JSON.stringify(s.by) : [s.sp, s.g, s.p, s.m, s.start || ''].join('|');
  function load(s) {
    const k = keyOf(s);
    if (!LOCAL) { if (!cache.has(k)) { cache.set(k, pubHistory(s)); setTimeout(() => cache.delete(k), 120e3); } return cache.get(k); }
    if (s.at && !cache.has(k)) cache.set(k, fetch('/api/history/at?m=' + encodeURIComponent(JSON.stringify(s.at)), { cache: 'no-store' }).then(r => r.json()).catch(e => ({ error: String(e.message || e) })));
    if (!cache.has(k)) {
      const q = new URLSearchParams(s.by ? Object.fromEntries(Object.entries(s.by).filter(([, v]) => v != null)) : { sp: s.sp, g: s.g, p: s.p, m: s.m, ...(s.start ? { start: s.start } : {}), ...(s.n ? { n: s.n } : {}) });
      cache.set(k, fetch('/api/history?' + q, { cache: 'no-store' }).then(r => r.json()).catch(e => ({ error: String(e.message || e) })));
      setTimeout(() => cache.delete(k), 60e3);               // a live market grows: refetch after a minute
    }
    return cache.get(k);
  }

  const state = new WeakMap();                              // el -> { mode, pick, hide }
  async function render(el, spec) {
    if (!el) return;
    const st = state.get(el) || { mode: 'price', pick: null, hide: {} }; state.set(el, st);
    el.classList.add('rh');
    if (!el.querySelector('.rh-plot')) el.innerHTML = '<div class="rh-load">Reading every book\'s prices…</div>';
    const h = await load(spec);
    head(el, h);
    if (!spec.m && h.mkt) spec = { ...spec, m: h.mkt };
    if (!spec.m) spec = { ...spec, m: '' };
    if (h.error) { el.innerHTML = `<div class="rh-load">Couldn't read the history: ${esc(h.error)}</div>`; return; }
    draw(el, spec, h, st);
  }

  // turn the server's change points into one series per line, each a list of [t, p|null] in the chosen side's terms
  function series(spec, h, st) {
    const yes = spec.side !== 'no', startMs = Date.parse(h.start), now = Date.now(), end = Math.min(startMs, now);
    const out = [];
    // the market's fair over time: the fair log where it exists (as the board showed it), else rebuilt from the books
    const logT0 = h.fair.find(r => r[2] != null)?.[0] ?? Infinity;
    const mk = [...h.mreb.filter(r => r[0] < logT0).map(r => [r[0], r[1]]), ...h.fair.map(r => [r[0], r[2]])];
    const ronS = h.fair.some(r => r[1] != null) ? h.fair.map(r => [r[0], r[1]]) : h.plays.map(r => [r[0], r[1]]);
    const blS = h.fair.some(r => r[3] != null) ? h.fair.map(r => [r[0], r[3]]) : h.plays.map(r => [r[0], r[3]]);
    const flip = (s) => s.map(([t, p]) => [t, p == null ? null : yes ? p : 1 - p]);
    const mkt = flip(mk);
    // a price far off the market at that moment is an empty order, not a price (Poly's 1-cent asks before 11/16, sizes under $3)
    const mAt = (t) => { let v = null; for (const [tt, p] of mkt) { if (tt > t) break; v = p; } return v; };
    for (const [b, s] of Object.entries(h.books)) {
      const info = h.info[b] || {};
      if (info.opt) continue;
      const mine = yes ? s.y : s.n, other = yes ? s.n : s.y, pts = [];
      // merge both sides' change times so a no-vig point exists whenever both are up
      const times = [...new Set([...mine.map(x => x[0]), ...other.map(x => x[0])])].sort((a, b) => a - b);
      let i = 0, j = 0, cm = null, co = null;
      for (const t of times) {
        while (i < mine.length && mine[i][0] <= t) cm = mine[i++];
        while (j < other.length && other[j][0] <= t) co = other[j++];
        let p = null;
        if (cm && cm[1] != null && !(SIZED.has(b) && cm[2] != null && cm[2] < LIQ_MIN)) {
          const q = imp(cm[1]);
          if (st.mode === 'novig') { if (co && co[1] != null) { const qo = imp(co[1]), hold = q + qo - 1; if (hold > -0.01 && hold < 0.25) p = power2(q, qo); } }
          else p = feeP(b, q, h.sp, t);
          const m = mAt(t);
          if (p != null && m != null && SIZED.has(b) && Math.abs(lg(p) - lg(m)) > 1.0) p = null;
        }
        const last = pts[pts.length - 1];
        // the price shown is the fee-in one (a book with no fee keeps its own quote, so a -110 never reads -111)
        const o = cm?.[1] == null ? null : st.mode !== 'novig' && FEED.has(b) && p != null ? am(p) : cm[1];
        if (!last || last[1] !== p) pts.push([t, p, o]);
      }
      if (pts.some(x => x[1] != null)) out.push({ id: b, name: info.n || b, kind: 'book', sharp: !!info.s, hidden: !!info.h, d: info.d || null, pts });
    }
    const fairLine = (id, name, s) => { const pts = s.filter(([t]) => t < end); if (pts.some(x => x[1] != null)) out.push({ id, name, kind: 'fair', pts }); };
    fairLine('mkt', 'Market', mkt);
    fairLine('blend', 'Blend', flip(blS));
    fairLine('ron', 'Ron', flip(ronS));
    return { out, end, startMs, yes };
  }

  const FEEX = { kalshi: 0.07, polymarket_us: 0.0695, cdna: 0.07 }, POLY_FROM = Date.parse('2026-12-31T00:30:00Z');      // Polymarket 0.11 from here (odds-core polyFee); older points stay as the board had them
  // an exchange's price after its taker fee (odds-core feeDec, keep the two the same): Kalshi / Poly / Crypto.com f x P(1-P);
  // ProphetX 0.035 x P(1-P) on NHL, else 2% of net winnings; Novig none on pre-game straights (Ron 11/17). Ron 11/17: the
  // chart showed Poly's raw +526 beside the board's Best of FD +500 (Poly is +500-ish after its fee)
  // Novig: pre-game takers pay 0.03 x P(1-P) from 12/01/2026 (docs.novig.com fees), so a point from then on is fee-in; older
  // points stay as quoted
  const NOVIG_FROM = Date.parse('2026-12-01T05:00:00Z');
  const PX_FROM = Date.parse('2026-12-09T05:00:00Z');        // ProphetX's 12/09 fee sheet: 0.025 x P(1-P) in every sport (odds-core PX_FROM); older points keep the old fee
  const feeP = (b, q, sp, t) => {
    if (b === 'prophetx' && t >= PX_FROM) return q + 0.025 * q * (1 - q);
    if (b === 'prophetx') return /nhl|hockey/.test(sp || '') ? q + 0.035 * q * (1 - q) : 1 / (1 + (1 / q - 1) * 0.98);
    if (b === 'novig') return t >= NOVIG_FROM ? q + 0.03 * q * (1 - q) : q;
    const f = b === 'polymarket_us' && t >= POLY_FROM ? 0.11 : FEEX[b]; return f ? q + f * q * (1 - q) : q;
  };
  const FEED = new Set([...Object.keys(FEEX), 'prophetx', 'novig']);
  // the sharp shown by default: the first of these still up at the end
  const SHARP_ORDER = ['pinnacle', 'circa', 'bookmaker', 'betcris', 'novig', 'prophetx', 'kalshi', 'polymarket_us', '4cx', 'cdna', 'betopenly'];
  const AUTO_MAX = 6;                                        // books shown by default, at most
  let clipN = 0;
  // a book's logo (Google's favicon for its site, as the board's cards draw it); none, or a failed load, shows nothing
  // Google's favicon for caesars.com is the casino's laurel; the sportsbook's own icon is the green trophy (Ron 11/16)
  const LOGO = { caesars: 'https://www.caesars.com/sportsbook-and-casino/astro-favicons/sbk-favicon-512x512.png' };
  const logoUrl = (s) => (window.RON_BOOK_LOGO || {})[s.id] || LOGO[s.id] || (s.d ? `https://www.google.com/s2/favicons?domain=${s.d}&sz=64` : null);
  const logoH = (s) => logoUrl(s) ? `<img class="rh-lg" src="${logoUrl(s)}" alt="" loading="lazy" onerror="this.remove()">` : '';
  const RANGES = [['1h', 3600e3], ['6h', 6 * 3600e3], ['24h', 24 * 3600e3], ['All', 0]];
  // a line's last price and how long it held (until the end, or until the book pulled it)
  const lastUp = (s, end) => {
    let v = null, until = -Infinity;
    for (const p of s.pts) { if (p[0] > end) break; if (p[1] != null && p[1] > 0 && p[1] < 1) { v = p[1]; until = Infinity; } else if (until === Infinity) until = p[0]; }
    return v == null ? null : { v, until: Math.min(until, end) };
  };
  // its last price, if it held until near the close
  const endP = (s, end, near) => { const u = lastUp(s, end); return u && u.until >= near ? u.v : null; };

  // Which books the chart shows before you pick (11/16, Ron: a dozen books at one price is a jumble; show the ones far apart).
  // The book with the best price at the end, one sharp, then the book farthest from every label already shown, again and again,
  // while it ends at least a label's height from all of them (on this view's scale), up to AUTO_MAX. A book sitting on another
  // line's price adds nothing you can see; its chip shows it.
  function autoPick(cb, cf, bestId, end, near, plotH, must = new Set()) {
    const pick = new Set();
    const live = cb.map(s => ({ s, e: endP(s, end, near) })).filter(o => o.e != null).map(o => ({ ...o, z: lg(o.e) }));
    if (!live.length) return pick;
    const all = [...cb, ...cf].flatMap(s => s.pts.map(x => x[1])).filter(v => v != null && v > 0 && v < 1).map(lg);
    const gap = Math.max(0.12, (Math.max(...all) - Math.min(...all)) * 1.14) * 18 / plotH;
    const taken = cf.map(s => endP(s, end, near)).filter(v => v != null).map(lg);
    const add = (o) => { pick.add(o.s.id); taken.push(o.z); };
    const b = live.find(o => o.s.id === bestId); if (b) add(b);
    for (const id of must) { const o = live.find(o => o.s.id === id); if (o && !pick.has(id)) add(o); else if (!o && cb.some(s => s.id === id)) pick.add(id); }
    const sh = SHARP_ORDER.map(id => live.find(o => o.s.id === id)).find(Boolean); if (sh && !pick.has(sh.s.id)) add(sh);
    const cap = Math.max(AUTO_MAX, pick.size + 2);
    while (pick.size < cap) {
      let far = null;
      for (const o of live) { if (pick.has(o.s.id)) continue; const d = taken.length ? Math.min(...taken.map(z => Math.abs(z - o.z))) : Infinity; if (!far || d > far.d) far = { o, d }; }
      if (!far || far.d < gap) break;
      add(far.o);
    }
    return pick;
  }

  // the book a pick or bet names, however the page wrote it: an id (Plays), the Record's label, or the tracker's book name
  const ALIAS = { courtside: 'draftkings', dk: 'draftkings', fd: 'fanduel', mgm: 'betmgm', polymarket: 'polymarket_us', polyus: 'polymarket_us',
    cryptocom: 'cdna', crypto: 'cdna', fanaticsmarkets: 'cdna', fdpredicts: 'cdna', rivers: 'betrivers', score: 'thescore', espnbet: 'thescore' };
  const nrm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const markBook = (mark, books) => {
    if (!mark) return null;
    for (const v of [mark.id, mark.b].filter(Boolean)) {
      const n = nrm(v), id = ALIAS[n] || n;
      const b = books.find(b => nrm(b.id) === id || b.id === v || nrm(b.name) === n); if (b) return b;
    }
    return null;
  };

  function draw(el, spec, h, st) {
    const { out, end, startMs, yes } = series(spec, h, st);
    const ou = spec.m.includes('@'), Y = ou ? 'Over' : 'Yes', N = ou ? 'Under' : 'No', col = COL();
    st.ov ||= {};
    const books = out.filter(s => s.kind === 'book' && !s.hidden), fairs = out.filter(s => s.kind === 'fair');
    // the best price at every moment among a set of books (longest after an exchange's fee)
    const bestOf = (list) => {
      if (!list.length) return null;
      const times = [...new Set(list.flatMap(s => s.pts.map(x => x[0])))].sort((a, b) => a - b);
      const idx = list.map(() => 0), cur = list.map(() => null), pts = [];
      for (const t of times) {
        list.forEach((s, k) => { while (idx[k] < s.pts.length && s.pts[idx[k]][0] <= t) cur[k] = s.pts[idx[k]++]; });
        let top = null;
        list.forEach((s, k) => { const c = cur[k]; if (!c || c[1] == null || c[2] == null) return; const q = imp(c[2]), cost = q; if (!top || cost < top.cost) top = { cost, p: q, b: s.name, o: c[2], id: s.id }; });   // c[2] is fee-in already
        const last = pts[pts.length - 1];
        if (!last || last[1] !== (top?.p ?? null) || last[3] !== top?.b) pts.push([t, top?.p ?? null, top?.o ?? null, top?.b ?? null, top?.id ?? null]);
      }
      return pts.some(x => x[1] != null) ? { id: 'best', name: 'Best', kind: 'best', pts } : null;
    };
    // across every book: picks which book Spread always shows (the best at the close)
    const bestAll = bestOf(books);
    const tAll = Math.min(...[...books, ...fairs].flatMap(s => s.pts.filter(x => x[1] != null).map(x => x[0])).filter(Number.isFinite));
    const rg = st.range || 0, t0 = rg && Number.isFinite(tAll) ? Math.max(tAll, end - rg) : tAll;
    // each line inside the window: its value at the window's start carried in, then its changes
    const clip = (pts) => { let v = null; const o = []; for (const p of pts) { if (p[0] <= t0) v = p; else o.push(p); } return v ? [[t0, v[1], v[2], v[3], v[4]], ...o] : o; };
    const W = Math.max(280, el.clientWidth || 600), narrow = W < 600;
    const H = W < 480 ? 300 : Math.round(Math.max(320, Math.min(420, W * 0.48)));
    const cb = books.map(s => ({ ...s, pts: clip(s.pts) })), cf = fairs.filter(s => !st.hide[s.id]).map(s => ({ ...s, pts: clip(s.pts) }));
    // the close: when the last book pulled (the feed drops a game a few minutes before it starts), else the end
    const closeT = Math.max(-Infinity, ...cb.map(b => lastUp(b, end)?.until ?? -Infinity)), nearE = (Number.isFinite(closeT) ? closeT : end) - (end - t0) * 0.03;
    const bestEnd = bestAll ? (() => { let v = null; for (const p of bestAll.pts) { if (p[0] > end) break; if (p[4] != null) v = p; } return v?.[4] ?? null; })() : null;
    // Spread always shows the books that held the best price in this view (11/17, Ron: else the glow marks a false best), and
    // the book a pick or bet was taken at. A book that was best for under a tenth of the view is left to its chip, or a long
    // view brings every book back (the glow then traces the next best shown for that blip).
    const must = new Set(), held = {};
    if (bestAll) for (let i = 0; i < bestAll.pts.length; i++) { const p = bestAll.pts[i], nx = bestAll.pts[i + 1]; if (p[0] > end) break; const a = Math.max(p[0], t0), z = Math.min(nx ? nx[0] : end, end); if (p[4] != null && z > a) held[p[4]] = (held[p[4]] || 0) + z - a; }
    for (const [id, ms] of Object.entries(held)) if (ms >= (end - t0) * 0.1) must.add(id);
    { const mb = markBook(spec.mark, books); if (mb) must.add(mb.id); }
    const auto = Number.isFinite(t0) ? autoPick(cb, cf, bestEnd, end, nearE, H - 34, must) : new Set();
    const isOff = (s) => s.kind === 'book' ? (st.ov[s.id] != null ? !st.ov[s.id] : !(st.all || auto.has(s.id))) : !!st.hide[s.id];
    const onBooks = books.filter(s => !isOff(s));
    // the band: the best among the books shown, so it follows the lines you see (11/17, Ron: it stayed when its book was off)
    const best = bestOf(onBooks);
    const showBest = best && st.mode === 'price' && !st.hide.best;
    const shown = [...onBooks, ...fairs.filter(s => !isOff(s)), ...(showBest ? [best] : [])];
    const tools = `<div class="rh-tools">
        <div class="rh-seg" role="group" aria-label="Plot">
          <button class="${st.mode === 'price' ? 'on' : ''}" data-mode="price" title="Each book's own price on this side, its margin in">Price</button>
          <button class="${st.mode === 'novig' ? 'on' : ''}" data-mode="novig" title="Each book with both sides up, its margin taken out (power)">No vig</button>
        </div>
        <div class="rh-seg" role="group" aria-label="Time frame">${RANGES.map(([l, ms]) => `<button class="${(st.range || 0) === ms ? 'on' : ''}" data-range="${ms}" title="${ms ? 'The last ' + l + ' before ' + (startMs > Date.now() ? 'now' : 'the start') : 'Since the line opened'}">${l}</button>`).join('')}</div>
        <div class="rh-seg" role="group" aria-label="Books shown">
          <button class="${!st.all && !Object.keys(st.ov).length ? 'on' : ''}" data-books="auto" title="The best price, a sharp and the books whose prices sit apart from the rest">Spread</button>
          <button class="${st.all && !Object.keys(st.ov).length ? 'on' : ''}" data-books="all" title="Every book">All</button>
        </div>
        <span class="rh-side">${esc(yes ? Y : N)}</span>
      </div>`;
    const chipTitle = (s) => s.kind !== 'book' ? 'Show or hide' : !isOff(s) ? (st.ov[s.id] ? 'Shown (you turned it on). Tap to hide' : 'Tap to hide') : st.ov[s.id] === false ? 'Hidden (you turned it off). Tap to show' : 'Hidden to keep the chart readable: its price sits near a line already shown. Tap to show';
    const chip = (s) => `<button class="rh-chip${isOff(s) ? ' off' : ''}" data-id="${esc(s.id)}" data-kind="${s.kind}" data-on="${isOff(s) ? 0 : 1}" aria-pressed="${!isOff(s)}" title="${esc(chipTitle(s))}">${s.kind === 'book' ? `<i class="rh-dot" style="background:${stroke(s)}"></i>${logoH(s)}` : swatch(stroke(s), dashOf(s))}${esc(s.name)}</button>`;
    const stroke = (s) => s.kind === 'fair' || s.kind === 'best' ? 'var(--text)' : brand(s.id);
    const dashOf = (s) => s.kind === 'fair' ? DASH[s.id] : '';
    const sbs = books.filter(s => !EXCHS.has(s.id)), exs = books.filter(s => EXCHS.has(s.id));
    const legend = `<div class="rh-legend">${fairs.map(chip).join('')}${best && st.mode === 'price' ? `<button class="rh-chip rh-bestchip${st.hide.best ? ' off' : ''}" data-id="best" data-kind="best" aria-pressed="${!st.hide.best}" title="The longest price among the books shown, at every moment (an exchange's after its fee)"><svg width="18" height="10" aria-hidden="true"><line x1="3" y1="5" x2="15" y2="5" stroke="var(--good, #33d07c)" stroke-opacity=".45" stroke-width="7" stroke-linecap="round" filter="url(#rh-glow-k)"/><defs><filter id="rh-glow-k" filterUnits="userSpaceOnUse" x="0" y="0" width="18" height="10"><feGaussianBlur stdDeviation="1.2"/></filter></defs></svg>Best price</button>` : ''}</div>
      <div class="rh-legend rh-bks">${sbs.length ? `<button class="rh-grp" data-grp="book" title="All books on or off">Books</button>${sbs.map(chip).join('')}` : ''}${exs.length ? `<button class="rh-grp" data-grp="exch" title="All exchanges on or off">Exchanges</button>${exs.map(chip).join('')}` : ''}</div>`;
    if (!out.length || !Number.isFinite(t0) || !shown.length) {
      el.innerHTML = tools + `<div class="rh-load">${out.length ? 'Every line is off: turn a book on below.' : `No prices logged for this market before ${startMs > Date.now() ? 'now' : 'the start'}.${h.pub ? ' The public history starts when a game first shows on the board and runs in 5-minute steps.' : ' The log runs from 11/09 (book prices) and 11/16 (our fair and the blend).'}`}</div>${out.length ? legend : ''}`;
      wire(el, spec, h, st, books); return;
    }
    const vis = shown.map(s => ({ ...s, pts: clip(s.pts) }));
    // the end labels are pills: the book's name with a small logo (11/16, Ron); the right margin fits the widest one
    const CH = narrow ? 5.1 : 5.7, pillW = (name, logo) => Math.ceil((logo ? 16 : 8) + name.length * CH + 7);
    const pillName = (s) => narrow && s.id === 'mkt' ? 'Mkt' : s.name;
    const maxPill = Math.max(...vis.filter(s => s.kind !== 'best').map(s => pillW(pillName(s), s.kind === 'book')), 40);
    const PL = 44, PR = 16 + maxPill + 4, PT = 10, PB = 24;
    // the price axis (11/16, Ron): a longer price sits higher (the line goes up when the price goes up), spaced in log odds so
    // +3000 vs +5000 separates like -110 vs -130, and fit to this view: the books inside it (their middle 96% once there are 20+
    // points, so one odd quote can't flatten the rest) and the fair lines, whole
    const lv = (kinds) => vis.filter(s => kinds.includes(s.kind)).flatMap(s => s.pts.map(x => x[1])).filter(v => v != null && v > 0 && v < 1).map(lg).sort((a, b) => a - b);
    const bv = lv(['book', 'best']), fv = lv(['fair']), qt = (a, q) => a[Math.max(0, Math.min(a.length - 1, Math.round(q * (a.length - 1))))];
    // 11/16 (Ron: books ran off the bottom): every point in view, untrimmed; junk quotes are already out (history.mjs clean)
    let L0 = Math.min(bv.length ? bv[0] : Infinity, fv.length ? fv[0] : Infinity);
    let L1 = Math.max(bv.length ? bv[bv.length - 1] : -Infinity, fv.length ? fv[fv.length - 1] : -Infinity);
    if (!(L1 - L0 > 0.06)) { const c = (L0 + L1) / 2; L0 = c - 0.06; L1 = c + 0.06; }
    const padL = (L1 - L0) * 0.07; L0 -= padL; L1 += padL;
    const x = (t) => PL + (t - t0) / (end - t0 || 1) * (W - PL - PR), y = (p) => PT + (lg(p) - L0) / (L1 - L0) * (H - PT - PB);
    const sgm = (z) => 1 / (1 + Math.exp(-z)), clipId = 'rhc' + (++clipN);
    // step paths: a price holds until the next change; null breaks the line
    const path = (pts) => {
      const segs = []; let cur = null;
      for (const [t, p] of pts) {
        if (t > end) break;
        if (cur) { cur.d += `H${x(t).toFixed(1)}`; cur.x1 = x(t); }
        if (p == null) { if (cur) segs.push(cur); cur = null; continue; }
        if (cur) cur.d += `V${y(p).toFixed(1)}`; else cur = { d: `M${x(t).toFixed(1)},${y(p).toFixed(1)}`, x0: x(t), x1: x(t) };
      }
      if (cur) { cur.d += `H${x(end).toFixed(1)}`; cur.x1 = x(end); segs.push(cur); }
      return segs.filter(g => g.x1 - g.x0 >= 1.5).map(g => g.d).join('');
    };
    // ticks: five even steps in log odds, labelled as American odds (no-vig odds in that view), rounded to a readable step
    const nice = (a) => { const m = Math.abs(a), r = m < 200 ? 5 : m < 1000 ? 10 : m < 5000 ? 50 : 100; return Math.sign(a) * Math.round(m / r) * r; };
    const ticks = []; for (let k = 0; k <= 4; k++) ticks.push(sgm(L0 + (L1 - L0) * k / 4));
    const yLab = (p) => { const a = nice(am(p)); return Odds.px(a === -100 ? 100 : a); };
    const short = end - t0 < 30 * 3600e3;
    const tFmt = (t) => { const d = new Date(t); return (short ? d.toLocaleString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleString([], { weekday: 'short', hour: 'numeric' })).replace(':00', '').replace(' AM', 'a').replace(' PM', 'p'); };
    const NT = narrow ? 2 : 4, xt = []; for (let k = 0; k <= NT; k++) xt.push(t0 + (end - t0) * k / NT);
    const line = (s) => {
      if (s.kind === 'best') return `<path d="${path(s.pts)}" fill="none" stroke="var(--good, #33d07c)" stroke-opacity="0.38" stroke-width="10" stroke-linejoin="round" stroke-linecap="round" filter="url(#${clipId}g)"/>`;
      const fair = s.kind === 'fair';
      return `<path data-id="${esc(s.id)}" class="rh-ln${fair ? ' f' : ''}" d="${path(s.pts)}" fill="none" stroke="${stroke(s)}" stroke-width="${fair ? 2.5 : 1.6}"${dashOf(s) ? ` stroke-dasharray="${dashOf(s)}"` : ''} stroke-opacity="${fair ? 1 : 0.85}" stroke-linejoin="round" stroke-linecap="round" />`;
    };
    // the best-price band under everything, books over it, fairs on top
    const order = [...vis.filter(s => s.kind === 'best'), ...vis.filter(s => s.kind === 'book'), ...vis.filter(s => s.kind === 'fair')].map(line);
    // the right edge names every line still up at the end: each book's logo in a ring of its colour (a short leader back to its
    // line when crowding moves it), and the fairs' names in a column beside them. A book whose line ended earlier wears its
    // logo where it ended.
    const lastOf = (s) => { const r = [...s.pts].reverse(); const i = r.findIndex(p => p[0] <= end); const p = r[i]; return p && p[1] != null ? { at: end, p: p[1] } : (() => { const q = r.find(x => x[1] != null && x[0] <= end); if (!q) return null; const nx = s.pts[s.pts.indexOf(q) + 1]; return { at: nx ? nx[0] : end, p: q[1] }; })(); };
    const spread = (L, gap) => {
      L.sort((a, b) => a.y0 - b.y0); const top = PT + 7, bot = H - PB - 7, g = L.length > 1 ? Math.min(gap, (bot - top) / (L.length - 1)) : gap;
      L.forEach((l, i) => { l.yy = Math.max(top, Math.min(bot, l.y0)); if (i && l.yy - L[i - 1].yy < g) l.yy = L[i - 1].yy + g; });
      const over = L.length ? L[L.length - 1].yy - bot : 0; if (over > 0) L.forEach(l => { l.yy -= over; });
      return L;
    };
    const ends = vis.filter(s => s.kind !== 'best').map(s => { const e = lastOf(s); return e ? { s, y0: y(e.p), at: e.at } : null; }).filter(Boolean);
    // the logos (11/16, Ron's idea): one column, each as close to its line's height as the others allow. Logos that would
    // overlap move together as a group centred on their lines' average height, so each moves as little as it can. A leader
    // runs flat from the line's end to the column, then turns to the logo's nearest edge (its side, if the line is level with
    // it), so a logo can slide up or down instead of being pushed out to a new column. A second column only when one can't
    // hold them all.
    const xe = W - PR, px0 = xe + 16, top = PT + 8, bot = H - PB - 8;
    const near = nearE;
    // one stack of pills, books and the three fairs together, each as near its line's height as the others allow: pills that
    // would overlap move as a group centred on their lines' average height. The leader runs flat from the line's end, then
    // turns into the pill's nearest edge (Ron's idea), thin and dotted. Very crowded charts tighten the spacing a little.
    const items = ends.filter(e => e.s.kind === 'fair' || e.at >= near).sort((a, b) => a.y0 - b.y0);
    const SLOT = items.length > 1 ? Math.max(12.5, Math.min(16, (bot - top) / (items.length - 1))) : 16;
    {
      const place = (g) => { const n = g.m.length; let st0 = g.mean - (n - 1) * SLOT / 2; st0 = Math.max(top, Math.min(bot - (n - 1) * SLOT, st0)); g.m.forEach((it, i) => { it.yy = st0 + i * SLOT; }); g.s = st0; g.e = st0 + (n - 1) * SLOT; };
      let groups = items.map(it => { const g = { m: [it], mean: it.y0 }; place(g); return g; });
      for (let i = 1; i < groups.length;) {
        if (groups[i].s - groups[i - 1].e < SLOT) { const m = [...groups[i - 1].m, ...groups[i].m], g = { m, mean: m.reduce((t, it) => t + it.y0, 0) / m.length }; place(g); groups.splice(i - 1, 2, g); i = Math.max(1, i - 1); }
        else i++;
      }
    }
    const midLogos = ends.filter(e => e.s.kind === 'book' && e.at < near);
    const PH = Math.min(14, SLOT - 1.5);
    const pill = (l) => {
      const s = l.s, book = s.kind === 'book', name = pillName(s), w = pillW(name, book), y0 = l.yy - PH / 2, u = book ? logoUrl(s) : null;
      return `<g class="rh-end" data-id="${esc(s.id)}"><rect x="${px0}" y="${y0.toFixed(1)}" width="${w}" height="${PH}" rx="${PH / 2}" ${book ? `fill="var(--surface1)" stroke="${stroke(s)}" stroke-width="1.3"` : 'fill="var(--text)"'}/>`
        + (u ? `<image href="${u}" x="${px0 + 3}" y="${(l.yy - 5).toFixed(1)}" width="10" height="10"/>` : '')
        + `<text x="${px0 + (book ? 16 : 7)}" y="${(l.yy + 3.2).toFixed(1)}" class="rh-pt${book ? '' : ' f'}">${esc(name)}</text><title>${esc(s.name)}</title></g>`;
    };
    const lead = (l) => {
      const from = Math.min(xe, x(l.at)), cx = px0 + 7, y0 = l.y0, yy = l.yy, h = PH / 2;
      const d = y0 < yy - h ? `M${from.toFixed(1)},${y0.toFixed(1)}H${cx.toFixed(1)}V${(yy - h).toFixed(1)}` : y0 > yy + h ? `M${from.toFixed(1)},${y0.toFixed(1)}H${cx.toFixed(1)}V${(yy + h).toFixed(1)}` : `M${from.toFixed(1)},${y0.toFixed(1)}H${px0}`;
      return `<path class="rh-end rh-lead" data-id="${esc(l.s.id)}" d="${d}" stroke="${stroke(l.s)}" fill="none"/>`;
    };
    const endMarks = items.map(lead).join('') + items.map(pill).join('')
      // a book whose line stopped before the end: a dot where it stopped (its name is in the hover readout and the chips)
      + midLogos.map(l => `<circle class="rh-end" data-id="${esc(l.s.id)}" cx="${x(l.at).toFixed(1)}" cy="${l.y0.toFixed(1)}" r="3" fill="${stroke(l.s)}"/>`).join('');
    const mark = spec.mark && spec.mark.t >= t0 && spec.mark.t <= end ? spec.mark : null;
    // the pick or bet: a gold star where it was taken (11/17, Ron: no line down the chart)
    const star = (cx, cy, r) => { let d = ''; for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? r * 0.45 : r; d += (k ? 'L' : 'M') + (cx + rr * Math.cos(a)).toFixed(1) + ',' + (cy + rr * Math.sin(a)).toFixed(1); } return d + 'Z'; };
    const svg = `<svg class="rh-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Price history for this market">
      ${ticks.map(p => `<line x1="${PL}" x2="${W - PR}" y1="${y(p).toFixed(1)}" y2="${y(p).toFixed(1)}" class="rh-grid"/><text x="${PL - 6}" y="${(y(p) + 3.5).toFixed(1)}" class="rh-ax" text-anchor="end">${yLab(p)}</text>`).join('')}
      ${xt.map((t, k) => `<text x="${x(t).toFixed(1)}" y="${H - 6}" class="rh-ax" text-anchor="${k === 0 ? 'start' : k === NT ? 'end' : 'middle'}">${k === NT && end === startMs ? 'Start' : k === NT ? 'Now' : tFmt(t)}</text>`).join('')}
      <defs><filter id="${clipId}g" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><feGaussianBlur stdDeviation="2.2"/></filter></defs>
      <clipPath id="${clipId}"><rect x="${PL - 4}" y="${PT - 4}" width="${W - PL - PR + 8}" height="${H - PT - PB + 8}"/></clipPath>
      <g clip-path="url(#${clipId})">${order.join('')}</g>
      ${mark ? `<path class="rh-markdot" d="${star(x(mark.t), y(imp(mark.o)), 9)}"><title>${esc(mark.label || 'Your bet')}</title></path>` : ''}
      ${endMarks}
      <line class="rh-cross" x1="0" x2="0" y1="${PT}" y2="${H - PB}" style="display:none"/>
      <rect class="rh-hit" x="${PL}" y="0" width="${W - PL - PR}" height="${H}" fill="transparent"/>
    </svg>`;
    const note = `${h.pub ? 'Every book\'s price as the board showed it, in 5-minute steps from when the game first showed (changes only), our fair and the blend beside them.' : 'Prices from 11/09, our fair and the blend from 11/16 (before that, only lines that were a Plays pick).'} The market line is the board's fair where logged, else rebuilt from these books (each two-sided book devigged, the median). ${st.mode === 'novig' ? 'No vig: a book shows only while both its sides are up.' : 'Price: each book\'s own price, Kalshi, Polymarket and Novig before their fee (Novig\'s pre-game fee from 12/1); the green glow is the best price among the books shown, after fees.'} Books: Spread shows the best price at the end, one sharp, and the books whose prices sit apart from the lines already shown (a book on another line\'s price adds nothing you can see); tap a chip to show or hide any book. Stops at the start: the last point is the close.`;
    el.innerHTML = tools + `<div class="rh-plot">${svg}<div class="rh-tip" style="display:none"></div></div>${legend}
      ${mark ? `<p class="rh-note"><b class="rh-star">★</b> ${esc(mark.label || 'Your bet')}: ${esc(mark.b || '')} ${amS(imp(mark.o))}, ${new Date(mark.t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</p>` : ''}
      <details class="rh-how"><summary>How this chart works</summary><p class="rh-note">${note}</p></details>`;
    wire(el, spec, h, st, books);
    // the crosshair: the nearest time, every shown line's value there (values lead, names follow); the best price first
    const svgEl = el.querySelector('.rh-svg'), hit = el.querySelector('.rh-hit'), cross = el.querySelector('.rh-cross'), tip = el.querySelector('.rh-tip');
    const valAt = (s, t) => { let v = null; for (const p of s.pts) { if (p[0] > t) break; v = p; } return v; };
    const move = (ev) => {
      const r = svgEl.getBoundingClientRect(), px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left, sx = px * W / r.width;
      const t = t0 + (sx - PL) / (W - PL - PR) * (end - t0);
      if (t < t0 || t > end) { cross.style.display = 'none'; tip.style.display = 'none'; return; }
      cross.setAttribute('x1', sx); cross.setAttribute('x2', sx); cross.style.display = '';
      const bv = vis.find(s => s.kind === 'best'), bAt = bv && valAt(bv, t);
      const rows = vis.filter(s => s.kind !== 'best').map(s => { const v = valAt(s, t); return !v || v[1] == null ? null : { s, v: v[1], o: v[2] }; }).filter(Boolean)
        .sort((a, b) => (a.s.kind === 'fair') === (b.s.kind === 'fair') ? a.v - b.v : a.s.kind === 'fair' ? -1 : 1);   // best price first (Ron 11/17)
      tip.innerHTML = '';
      const hd = document.createElement('div'); hd.className = 'rh-tiph'; hd.textContent = new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }); tip.appendChild(hd);
      if (bAt && bAt[1] != null) { const row = document.createElement('div'); row.className = 'rh-tipr rh-tipbest'; const b = document.createElement('b'); b.textContent = bAt[2] != null ? Odds.px(bAt[2]) : amS(bAt[1]); row.appendChild(b); const n = document.createElement('span'); n.textContent = 'Best · ' + bAt[3]; row.appendChild(n); tip.appendChild(row); }
      for (const { s, v, o } of rows.slice(0, 14)) {
        const row = document.createElement('div'); row.className = 'rh-tipr' + (s.kind === 'fair' ? ' f' : '') + (bAt && s.name === bAt[3] ? ' top' : '');
        const k = document.createElement('span'); k.className = 'rh-k'; k.innerHTML = swatch(stroke(s), dashOf(s)) + (s.kind === 'book' ? logoH(s) : ''); row.appendChild(k);
        const b = document.createElement('b'); b.textContent = st.mode === 'price' && s.kind === 'book' && o != null ? Odds.px(o) : amS(v); row.appendChild(b);
        if (st.mode === 'novig') { const q = document.createElement('small'); q.textContent = pct(v); row.appendChild(q); }
        const n = document.createElement('span'); n.textContent = s.name + (st.mode === 'price' && s.kind === 'fair' ? ' fair' : ''); row.appendChild(n);
        tip.appendChild(row);
      }
      tip.style.display = '';
      const tw = tip.offsetWidth, left = px + 14 + tw > r.width ? px - tw - 14 : px + 14;
      tip.style.left = Math.max(0, left) + 'px';
    };
    const leave = () => { cross.style.display = 'none'; tip.style.display = 'none'; };
    hit.addEventListener('pointermove', move); hit.addEventListener('pointerdown', move); hit.addEventListener('pointerleave', leave);
  }

  function wire(el, spec, h, st, books) {
    el.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { st.mode = b.dataset.mode; draw(el, spec, h, st); });
    el.querySelectorAll('[data-range]').forEach(b => b.onclick = () => { st.range = +b.dataset.range; draw(el, spec, h, st); });
    el.querySelectorAll('[data-books]').forEach(b => b.onclick = () => { st.all = b.dataset.books === 'all'; st.ov = {}; draw(el, spec, h, st); });
    el.querySelectorAll('.rh-chip').forEach(b => {
      const id = b.dataset.id, kind = b.dataset.kind;
      b.onclick = () => {
        if (kind === 'book') st.ov[id] = b.dataset.on !== '1';
        else st.hide[id] = !st.hide[id];
        draw(el, spec, h, st);
      };
      // hovering a book's chip lifts its line out of the others
      if (kind === 'book') {
        b.onpointerenter = () => el.querySelectorAll('.rh-ln:not(.f), .rh-end').forEach(p => p.classList.toggle(p.dataset.id === id ? 'hi' : 'lo', true));
        b.onpointerleave = () => el.querySelectorAll('.rh-ln, .rh-end').forEach(p => p.classList.remove('hi', 'lo'));
      }
    });
    // a group label shows its whole group (or hides it, when it's all shown already)
    el.querySelectorAll('[data-grp]').forEach(b => b.onclick = () => {
      const chips = [...el.querySelectorAll('.rh-bks .rh-chip')].filter(c => (b.dataset.grp === 'exch') === EXCHS.has(c.dataset.id));
      const allOn = chips.every(c => c.dataset.on === '1');
      for (const c of chips) st.ov[c.dataset.id] = !allOn;
      draw(el, spec, h, st);
    });
  }

  // the modal's header (11/17, Ron: like the other cards): the player's face, his name in bold, his team's logo, the bet
  function head(el, h) {
    const sub = el.closest('[role="dialog"]')?.querySelector('.rh-sub');
    if (!sub || sub.dataset.who || !h?.who) return;
    const w = h.who, t = sub.textContent, i = t.indexOf(' · '), name = i < 0 ? t : t.slice(0, i), rest = i < 0 ? '' : t.slice(i + 3);
    const logo = w.logo ? (dark() ? w.logo.d || w.logo.l : w.logo.l) : null;
    sub.dataset.who = 1; sub.classList.add('rh-who');
    sub.innerHTML = (w.img ? `<img class="rh-face" src="${esc(w.img)}" alt="" onerror="this.remove()">` : '')
      + `<div><b>${esc(name)}</b><span>${logo ? `<img class="rh-tm" src="${esc(logo)}" alt="" onerror="this.remove()">` : ''}${w.team ? esc(w.team) + (rest ? ' · ' : '') : ''}${esc(rest)}</span></div>`;
  }

  function open(spec) {
    const id = 'rh-back';
    RonModal.open(id, { cls: 'pm model-help-dialog ol-modal', label: 'Line history' });
    const dlg = document.querySelector(`#${id} [role="dialog"]`); if (!dlg) return;
    dlg.innerHTML = `<button class="pm-x" onclick="RonModal.close('${id}')" aria-label="Close">×</button>
      <div class="model-help-title">Line history</div>${spec.title ? `<div class="ol-sub rh-sub">${esc(spec.title)}</div>` : ''}<div class="rh-box"></div>`;
    render(dlg.querySelector('.rh-box'), spec);
  }

  // a tracker bet: its legs as its CLV matched them (bets_clv.py --where on the server), a chart per leg, the bet marked
  async function openBet(bet) {
    const id = 'rh-back';
    RonModal.open(id, { cls: 'pm model-help-dialog ol-modal', label: 'Line history' });
    const dlg = document.querySelector(`#${id} [role="dialog"]`); if (!dlg) return;
    const head = `<button class="pm-x" onclick="RonModal.close('${id}')" aria-label="Close">×</button><div class="model-help-title">Line history</div><div class="ol-sub${(bet.legs || []).length > 1 ? '' : ' rh-sub'}">${esc(bet.betname || bet.pick || '')}${bet.book ? ' · ' + esc(bet.book) : ''}</div>`;
    dlg.innerHTML = head + '<div class="rh-load">Finding this bet\'s line…</div>';
    let w; try { w = await (await fetch('/api/history/bet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bet), cache: 'no-store' })).json(); } catch (e) { w = { error: String(e.message || e) }; }
    const legs = w.legs || [];
    if (w.error || !legs.length) { dlg.innerHTML = head + `<div class="rh-load">${esc(w.error || 'Not matched to a market.')}</div>`; return; }
    const t = Date.parse(bet.placed || '') || null;
    const show = (i) => {
      const L = legs[i];
      dlg.querySelectorAll('.rh-leg').forEach((b, j) => b.classList.toggle('on', j === i));
      const box = dlg.querySelector('.rh-box');
      if (L.miss) { box.innerHTML = `<div class="rh-load">${esc(L.pick || 'This leg')}: ${esc(L.miss)}</div>`; return; }
      const odds = legs.length > 1 ? L.odds : bet.odds;
      render(box, { at: L, side: L.side === 'under' || L.side === 'no' ? 'no' : 'yes', m: '',
        mark: t && odds != null ? { t, o: +odds, b: L.book || bet.book || '', label: legs.length > 1 ? 'Your leg' : 'Your bet' } : null });
    };
    dlg.innerHTML = head + (legs.length > 1 ? `<div class="rh-legs">${legs.map((L, i) => `<button class="rh-leg" data-i="${i}">${esc(L.player || L.pick || 'Leg ' + (i + 1))}</button>`).join('')}</div>` : '') + '<div class="rh-box"></div>';
    dlg.querySelectorAll('.rh-leg').forEach(b => b.onclick = () => show(+b.dataset.i));
    show(0);
  }

  const css = document.createElement('style');
  css.textContent = `
    /* its own modal's frame: the backdrop and box are each app's CSS (the tracker has none), so this one carries them */
    #rh-back.pm-back { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.66); backdrop-filter: blur(3px); z-index: 300; display: flex; align-items: flex-start; justify-content: center; padding: 1.5rem 0.9rem; overflow-y: auto; }
    #rh-back .pm { position: relative; margin: auto; background: var(--surface0, var(--surface1, var(--bg))); border: 1px solid var(--border2); border-radius: 14px; width: 100%; max-width: 900px; box-shadow: rgba(0, 0, 0, 0.6) 0 18px 50px; padding: 1.1rem 1.2rem 1.3rem; }
    .rh { position: relative; }
    .rh-who { display: flex; align-items: center; gap: 0.7rem; text-align: left; }
    .rh-who > div { display: flex; flex-direction: column; min-width: 0; }
    .rh-who b { font-size: 1.15rem; font-weight: 800; color: var(--text-strong, var(--text)); line-height: 1.2; }
    .rh-who span { display: flex; align-items: center; gap: 0.35rem; font-size: 0.85rem; color: var(--text-dim, var(--muted)); }
    .rh-face { width: 52px; height: 52px; border-radius: 50%; object-fit: cover; background: var(--surface2, var(--surface1)); border: 1px solid var(--border); flex: none; }
    .rh-tm { width: 18px; height: 18px; object-fit: contain; }
    /* desktop: the title rides the player row (Ron 11/17: too much empty space up top); phones keep it stacked */
    @media (min-width: 700px) {
      #rh-back .pm:has(.rh-who) .model-help-title { position: absolute; top: calc(1.1rem + 26px); right: 3.4rem; transform: translateY(-50%); margin: 0; }
      #rh-back .pm:has(.rh-who) .rh-who { padding-right: 11rem; }
    }
    .rh-legs { display: flex; flex-wrap: wrap; gap: 4px; margin: 6px 0 8px; }
    .rh-legs button { background: none; border: 1px solid var(--border); color: var(--muted); border-radius: 8px; padding: 4px 12px; font: inherit; font-size: 0.8rem; cursor: pointer; }
    .rh-legs button.on { color: var(--text); border-color: var(--border2); background: color-mix(in srgb, var(--accent) 12%, transparent); font-weight: 700; }
    .rh-load { color: var(--muted); padding: 24px 4px; font-size: 0.85rem; }
    .rh-tools { display: flex; align-items: center; gap: 10px; margin: 4px 0 8px; }
    .rh-seg { display: inline-flex; border: 1px solid var(--border2); border-radius: 8px; overflow: hidden; }
    .rh-seg button { background: none; border: 0; color: var(--muted); font: inherit; font-size: 0.78rem; padding: 4px 10px; cursor: pointer; }
    .rh-seg button.on { background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--text); font-weight: 700; }
    .rh-side { font-size: 0.78rem; color: var(--muted); }
    .rh-plot { position: relative; }
    .rh-svg { display: block; width: 100%; height: auto; touch-action: pan-y; }
    .rh-grid { stroke: var(--border); stroke-width: 1; }
    .rh-ax { fill: var(--dim); font-size: 10px; font-variant-numeric: tabular-nums; }
    .rh-lab { font-size: 10.5px; font-weight: 700; }
    .rh-cross { stroke: var(--muted); stroke-width: 1; }
    .rh-markdot { fill: #f5c542; stroke: var(--surface1); stroke-width: 1.5; stroke-linejoin: round; }
    .rh-star { color: #f5c542; }
    .rh-tip { position: absolute; top: 4px; pointer-events: none; background: var(--surface1); border: 1px solid var(--border2); border-radius: 8px; padding: 6px 8px; font-size: 0.74rem; min-width: 120px; box-shadow: 0 4px 14px rgba(0,0,0,.25); z-index: 2; }
    .rh-tiph { color: var(--muted); margin-bottom: 3px; }
    .rh-tipr { display: flex; align-items: center; gap: 6px; line-height: 1.5; color: var(--muted); }
    .rh-tipr b { color: var(--text); font-variant-numeric: tabular-nums; min-width: 3.2em; }
    .rh-tipr.f span { color: var(--text); }
    .rh-k { display: inline-flex; flex: none; align-items: center; gap: 3px; min-width: 38px; }
    .rh-lg { width: 14px; height: 14px; border-radius: 3px; flex: none; }
    .rh-tipr small { color: var(--dim); font-size: 0.66rem; }
    .rh-tipr.top span, .rh-tipr.top b { font-weight: 800; color: var(--text); }
    .rh-tipr.top { background: color-mix(in srgb, var(--good, #33d07c) 16%, transparent); box-shadow: inset 2px 0 0 var(--good, #33d07c); border-radius: 4px; margin: 0 -4px; padding: 0 4px; }
    .rh-tipbest { border-bottom: 1px solid var(--border); padding-bottom: 2px; margin-bottom: 2px; color: var(--text); }
    .rh-ln { transition: stroke-opacity .12s, stroke-width .12s; }
    .rh-lt { fill: var(--text); font-size: 9px; font-weight: 800; }
    .rh-ln.hi { stroke-opacity: 1; stroke-width: 2.75; }
    .rh-ln.lo { stroke-opacity: 0.12; }
    .rh-end.lo { opacity: 0.2; }
    .rh-pt { font-size: 9.5px; font-weight: 700; fill: var(--text); } .rh-pt.f { fill: var(--surface1); }
    .rh-lead { stroke-width: 1.1; stroke-dasharray: 1.5 2.5; stroke-linecap: round; opacity: .75; }
    #rh-back .pm.ol-modal, .ol-modal.rh-wide { max-width: 900px; }
    .rh-tools { flex-wrap: wrap; }
    .rh-legend { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 8px; align-items: center; }
    .rh-how { margin-top: 6px; } .rh-how summary { cursor: pointer; color: var(--muted); font-size: 0.72rem; } .rh-how .rh-note { margin-top: 4px; }
    .rh-bks { gap: 3px; } .rh-bks .rh-chip { padding: 1px 7px; font-size: 0.68rem; gap: 4px; }
    .rh-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
    .rh-chip { display: inline-flex; align-items: center; gap: 5px; background: none; border: 1px solid var(--border); color: var(--text); border-radius: 999px; padding: 2px 8px; font: inherit; font-size: 0.72rem; cursor: pointer; }
    .rh-grp { display: inline-flex; align-items: center; gap: 4px; font: inherit; font-size: 0.66rem; color: var(--muted); font-weight: 700; margin: 0 2px 0 6px; background: none; border: 0; padding: 2px 0; cursor: pointer; text-transform: uppercase; letter-spacing: .04em; }
    .rh-grp:first-child { margin-left: 0; }
    .rh-grp:hover { color: var(--text); }
    .rh-chip.off { opacity: 0.4; text-decoration: line-through; }
    .rh-chip.pick { border-color: var(--text); font-weight: 700; }
    .rh-note { color: var(--muted); font-size: 0.72rem; margin: 8px 0 0; }
  `;
  document.head.appendChild(css);
  window.RonHistory = { render, open, openBet };
})();
