// Ron's Tools parlay slip — one module for every app (/mlb /nfl /nhl /nba /soccer).
//
// Every priced row on the site tags itself with parAttr({...}), a small JSON
// payload naming the bet. Parlay mode draws a checkbox on each one, and one
// capture-phase listener takes a click on that box before the row's own onclick
// can open a card, and adds the leg instead. The rest of the row works as it
// always does (parOnBox). No board knows the slip exists.
//
// One slip for the whole site: a real parlay can mix sports, so every app
// shares one storage key and stamps each leg with its sport ('nfl:' + key), so
// ids from two sports never collide.
//
// The price is honest: legs multiply unless we have MEASURED how they move
// together. Each sport's measured rules live here, so a slip prices the same
// on every page. A sport prices its own legs; different sports are independent
// and multiply.
//   MLB  copula over research/sgp_mlb.py's ρs
//   NFL  anytime-TD groups (data.json parlay: research/pair_correlation.py),
//        else the copula over research/sgp_nfl_all.py's table
//   NHL  anytime-goal groups and scorer + assist stacks (data.json parlay),
//        else the copula over research/sgp_nhl.py's ρs
//   NBA  the copula over research/sgp_nba.py's ρs (same player, teammates, opponents)
//   Soccer  the copula over research/sgp_soccer.py's ρs, by line, before and after the lineups
//
// Data some rules need (the NFL/NHL multipliers in each sport's data.json) is
// handed over by that sport's page with RonParlay.provide(sport, {...}) and
// cached in localStorage, so the NHL multipliers still apply on the NFL page.
//
// Loaded as a classic script after /odds.js and /sgp.js; the page's own code
// uses the globals below (PARLAY, parAttr, parLeg, parGame, parMode, ...).
(function () {
  const APP = (location.pathname.split('/')[1] || '').toLowerCase();
  const PAR_SPORT = ['mlb', 'nfl', 'nhl', 'nba', 'soccer'].includes(APP) ? APP : 'mlb';
  const PAR_KEY = 'dtParlay', CTX_KEY = 'dtParlayCtx', SIDE_KEY = 'dtParSides';
  const PAR_SPORT_LBL = { mlb: 'MLB', nfl: 'NFL', nhl: 'NHL', nba: 'NBA', soccer: 'Soccer' };
  const PAR_BOOSTS = [0, 0.25, 0.5, 1];
  const PARLAY = { on: false, open: false, legs: [], boost: 0, book: '' };
  let PAR_SIDES = {};
  try { PAR_SIDES = JSON.parse(localStorage.getItem(SIDE_KEY) || '{}') || {}; } catch (e) {}
  const am = (p) => window.Odds ? Odds.am(p) : String(p);

  const parEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  /** Stamp a leg with its sport. Idempotent — a payload read back off a row already carries it. */
  const parLeg = (leg) => leg.sp ? leg : { ...leg, sp: PAR_SPORT, k: PAR_SPORT + ':' + leg.k };
  /** Attribute for a priced row. Keys are short because this ships on every row. */
  const parAttr = (leg) => leg && leg.p > 0 ? ` data-leg="${parEsc(JSON.stringify(parLeg(leg)))}"` : '';
  // ── Sides ─────────────────────────────────────────────────────────────────
  // Every board prices the over (or the Yes); a toggle at the top of each tool
  // flips the whole board to the under (or the No). The side is kept per tool,
  // per sport, and an under leg is keyed `|u`, which flips its correlations.
  //   const side = parSideGet('rec');                          // 'over' | 'under'
  //   parSideToggleHtml('rec', false, 'renderRec()')           // the toggle; re-renders on click
  //   parAttr(parSideLeg(leg, side))  ·  Odds.both(parSidePrice(p, side))
  //   rows.map(r => parSideRow(r, 'rec'))   then   parAttr(parSideTag(leg, r.side)) and parSideLine(r)
  // A line board can offer Both (the odds build only, where each row's EV picks the side): parSideToggleHtml(..., { both: true })
  // and rows.flatMap(r => parSideRows(r, 'rec')), which hands back the row once, or as an over and an under.
  const parUnder = (side) => side === 'under' || side === 'no';
  /** Re-key and re-label a leg for this side, keeping its p (for rows already priced on that side). */
  function parSideTag(leg, side, binary) {
    if (!leg) return leg;
    const rawKey = String(leg.k || ''), hasSide = /\|[ou]$/.test(rawKey), baseKey = rawKey.replace(/\|[ou]$/, '');
    const under = parUnder(side), label = String(leg.s || '').replace(/^(?:over|under|yes|no)\s+/i, '');
    if (binary == null) binary = !/\d/.test(label);
    return { ...leg, k: under ? baseKey + '|u' : hasSide ? baseKey + '|o' : baseKey,
      s: binary ? (under ? `No ${label}` : label) : `${under ? 'Under' : 'Over'} ${label}` };
  }
  /** The leg for this side from its over / Yes leg: 1 - p, a `|u` key, an Under / No label. */
  function parSideLeg(leg, side, binary) {
    if (!leg || !(leg.p > 0)) return leg;
    const overP = /\|u$/.test(String(leg.k || '')) ? 1 - leg.p : leg.p;
    return { ...parSideTag(leg, side, binary), p: parUnder(side) ? 1 - overP : overP };
  }
  const parSideId = (market) => PAR_SPORT + '|' + market;
  const parSideGet = (market) => PAR_SIDES[parSideId(market)] === 'under' ? 'under' : 'over';
  /** Both sides on one board: only on the odds build (RonLive), where the price columns say which side is worth it. */
  const parSideBoth = (market) => PAR_SIDES[parSideId(market)] === 'both' && !!window.RonLive;
  function parSideSet(market, side) {
    PAR_SIDES[parSideId(market)] = side === 'both' ? 'both' : parUnder(side) ? 'under' : 'over';
    try { localStorage.setItem(SIDE_KEY, JSON.stringify(PAR_SIDES)); } catch (e) {}
  }
  const parSidePrice = (overP, side) => overP == null || !parUnder(side) ? overP : 1 - overP;
  /** Over / Under (or Yes / No) for one tool. `rerender` is the page call that redraws the board. */
  function parSideToggleHtml(market, binary = false, rerender = '', { both = false } = {}) {
    const two = both && !!window.RonLive, b = two && parSideBoth(market), u = !b && parSideGet(market) === 'under', go = (sd) => `setParSide('${market}','${sd}');${rerender}`;
    return `<div class="view-switch par-side-toggle" role="group" aria-label="${binary ? 'Yes or No' : 'Over or Under'}" title="Which side the board prices, and adds to a parlay">
    <button class="view-btn${u || b ? '' : ' active'}" onclick="${go('over')}">${binary ? 'Yes' : 'Over'}</button>
    <button class="view-btn${u ? ' active' : ''}" onclick="${go('under')}">${binary ? 'No' : 'Under'}</button>${two ? `
    <button class="view-btn${b ? ' active' : ''}" onclick="${go('both')}" title="Every player twice, over and under: sort by EV and the side worth betting comes first">Both</button>` : ''}
  </div>`;
  }
  const setParSide = (market, side) => parSideSet(market, side);
  /** A board row on its tool's side: `side`, the over price kept as `pO`, and `key` (default p) flipped for an under. */
  const parSideRow = (r, market, key = 'p') => { const side = parSideGet(market); return { ...r, side, pO: r[key], [key]: parSidePrice(r[key], side) }; };
  /** parSideRow as a list: one row, or with Both an over and an under (each its own leg, line and price). */
  const parSideRows = (r, market, key = 'p') => parSideBoth(market)
    ? ['over', 'under'].map(side => ({ ...r, side, pO: r[key], [key]: parSidePrice(r[key], side) })) : [parSideRow(r, market, key)];
  /** "o4.5" / "u4.5" for a row from parSideRow. */
  const parSideLine = (r, L = r.L) => (parUnder(r.side) ? 'u' : 'o') + L;
  /** A card's add buttons: both sides of its over / Yes leg, so a card never has to go back to the board's toggle.
   *  `call(side)` is the onclick; a line market passes `line`, a yes/no market `binary` and its `lab`. */
  function parAddPair(overLeg, call, { binary = false, line = '', lab = '' } = {}) {
    if (!overLeg || !(overLeg.p > 0)) return '';
    const btn = (side) => {
      const on = PARLAY.legs.some(l => l.k === parLeg(parSideLeg(overLeg, side, binary)).k), under = parUnder(side);
      const tag = binary ? (under ? 'No' : lab) : `${under ? 'u' : 'o'}${line}`;
      return `<button class="par-add${on ? ' on' : ''}" onclick="${call(side)}">${on ? `✓ ${tag} in your parlay` : `+ Add ${tag}`}</button>`;
    };
    return `<span class="par-add2">${btn('over')}${btn('under')}</span>`;
  }
  /** Canonical away@home key, so two legs in the same game always collide. */
  const parGame = (r) => r.home ? `${r.opp}@${r.team}` : `${r.team}@${r.opp}`;
  const parDecAm = (d) => Odds.dec(d);
  /** "+1400", "1400", "-110" and decimal odds ("2.5") all parse; anything else is null. */
  function parAmDec(s) {
    const v = Odds.parse(s); if (v == null) return null;
    return v > 0 ? 1 + v / 100 : 1 + 100 / -v;
  }
  function parSave() {
    try { localStorage.setItem(PAR_KEY, JSON.stringify({ on: PARLAY.on, open: PARLAY.open, legs: PARLAY.legs, boost: PARLAY.boost })); } catch (e) {}
  }
  function parLoad() {
    try {
      const s = JSON.parse(localStorage.getItem(PAR_KEY) || '{}');
      if (Array.isArray(s.legs)) PARLAY.legs = s.legs.filter(l => l && l.k && l.p > 0);
      PARLAY.on = !!s.on; PARLAY.open = !!s.open; PARLAY.boost = +s.boost || 0;
    } catch (e) {}
  }

  // ── What each sport's page hands over ─────────────────────────────────────
  // provide(sport, { ctx, pos, links, onAdd, decorate }):
  //   ctx       its data.json `parlay` block, or a function returning it (read
  //             lazily, so it can be called before the data loads); cached
  //   pos       NFL: pid -> position, to split a TD into WR/TE, RB or QB
  //   links     NHL: (scorer, assister) -> games this season B assisted A, or null
  //   onAdd     called with a leg of that sport when it's added
  //   decorate  (leg) -> leg, before it's stored (stamp what other pages need)
  //   start     (team) -> ISO start of that team's next game; stamped on the leg as
  //             `st`, so Copy for tracker knows when the slip locks
  parLoad();   // now, not at DOMContentLoaded: pages call provide() (and read PARLAY) while they load
  let CTX = {};
  try { CTX = JSON.parse(localStorage.getItem(CTX_KEY) || '{}') || {}; } catch (e) {}
  const HOST = {};
  function ctx(sp) {
    const f = HOST[sp]?.ctx, v = typeof f === 'function' ? f() : f;
    if (v && JSON.stringify(v) !== JSON.stringify(CTX[sp])) {
      CTX[sp] = v; try { localStorage.setItem(CTX_KEY, JSON.stringify(CTX)); } catch (e) {}
    }
    return v || CTX[sp] || null;
  }
  function provide(sp, hooks) {
    HOST[sp] = { ...HOST[sp], ...hooks };
    const live = () => { try { return typeof hooks.ctx === 'function' ? hooks.ctx() : hooks.ctx; } catch (e) { return null; } };
    const had = !!live();
    ctx(sp);
    // a slip restored from storage counts as added on this page (the NHL stack
    // loads its assist history this way)
    if (hooks.onAdd) PARLAY.legs.filter(l => l.sp === sp).forEach(l => { try { hooks.onAdd(l); } catch (e) {} });
    if (document.getElementById('par-body')) parRender();
    // The slip renders before the page's data arrives, so a restored slip would
    // show the fallback price until the next tap. Watch for the data (it's a
    // lazy getter) and re-price once when it lands.
    if (!had && typeof hooks.ctx === 'function') {
      let n = 0;
      const t = setInterval(() => {
        const v = live();
        if (v || ++n > 60) { clearInterval(t); if (v) { ctx(sp); parRender(); } }
      }, 500);
    }
  }

  const side = (l) => /\|u$/.test(l.k) ? -1 : 1;   // an under (or a No) is the other side of the same latent: flips the sign.
  // The measured group multipliers (TD groups, goal groups, scorer + assist stacks) are for Yes legs only.
  const pairs = (legs, f) => { for (let x = 0; x < legs.length; x++) for (let y = x + 1; y < legs.length; y++) f(legs[x], legs[y]); };
  const moreLess = (p, naive) => p > naive ? ((p / naive - 1) * 100).toFixed(0) + '% more' : ((1 - p / naive) * 100).toFixed(0) + '% less';

  // ── MLB ───────────────────────────────────────────────────────────────────
  // Same-game correlations, measured: research/sgp_mlb.py over every 2026 start,
  // each leg's own model probability as its margin (so ρ is only what's left
  // after the prices). Only pairs whose 95% interval excludes zero are here;
  // everything else prices as independent. Positive = they rise together.
  const SGP_MLB = {
    hrTeam:   0.039,   // two teammates' homers [+.026, +.052] — same pitcher, park, night (1.115x at typical prices)
    kBBSame: -0.152,   // one pitcher's K over and his BB over [-.199, -.111] — walks and Ks work against each other
    kHrOpp:  -0.072,   // a starter's K over and a homer off him [-.098, -.047] — the duel
    bbBBOpp: -0.065,   // the two starters' BB overs [-.133, -.003] — borderline, kept because it clears zero
    // batter Ks / walks legs: research/sgp_mlb_batter.py, every 2026 batter-game
    bkSpK:    0.266,   // a batter's K and the K over of the starter he faces [+.250, +.278]
    bbbSpBB:  0.328,   // a batter's walk and the BB over of the starter he faces [+.309, +.341]
    bkSpBB:  -0.022,   // a batter's K and that starter's BB over [-.036, -.008]
    bbbSpK:  -0.098,   // a batter's walk and that starter's K over [-.119, -.083]
    bkBBSame:-0.172,   // one batter's K and his own walk [-.190, -.160] — the PAs are a pie
    bkHrSame:-0.109,   // one batter's K and his own homer [-.132, -.088]
    bbbHrSame:-0.022,  // one batter's walk and his own homer [-.045, -.006]
    bkTeam:   0.013,   // two teammates' Ks [+.006, +.020] — same starter
    bbbTeam:  0.041,   // two teammates' walks [+.032, +.056]
    bbbHrTeam:0.025,   // a batter's walk and a teammate's homer [+.018, +.034] — men on, a starter in trouble
  };
  /** Which measured pair two MLB legs in one game are: { key into SGP_MLB, sign }, or null (independent). */
  function sgpPairMLB(a, b) {
    if (a.sp !== 'mlb' || b.sp !== 'mlb' || !a.g || a.g !== b.g) return null;
    const kind = (l) => l.m === 'hr' ? 'hr' : l.m === 'pK' ? 'k' : l.m === 'pBB' ? 'bb' : l.m === 'bK' ? 'bk' : l.m === 'bBB' ? 'bbb' : null;
    const ka = kind(a), kb = kind(b); if (!ka || !kb) return null;
    const sg = side(a) * side(b), R = (key) => key ? { key, sg } : null;
    const is = (x, y) => (ka === x && kb === y) || (ka === y && kb === x);
    // t is the batter's club and the pitcher's own club: in one game a different t
    // is the starter he faces (and, for two pitchers, the other starter)
    const same = a.i === b.i, mates = a.t === b.t && !same, opp = a.t !== b.t;
    if (is('hr', 'hr')) return R(mates && 'hrTeam');
    if (is('k', 'bb')) return R(same && 'kBBSame');
    if (is('k', 'hr')) return R(opp && 'kHrOpp');
    if (is('bb', 'bb')) return R(!same && 'bbBBOpp');
    if (is('bk', 'k')) return R(opp && 'bkSpK');
    if (is('bbb', 'bb')) return R(opp && 'bbbSpBB');
    if (is('bk', 'bb')) return R(opp && 'bkSpBB');
    if (is('bbb', 'k')) return R(opp && 'bbbSpK');
    if (is('bk', 'bbb')) return R(same && 'bkBBSame');
    if (is('bk', 'hr')) return R(same && 'bkHrSame');
    if (is('bbb', 'hr')) return R(same ? 'bbbHrSame' : mates && 'bbbHrTeam');
    if (is('bk', 'bk')) return R(mates && 'bkTeam');
    if (is('bbb', 'bbb')) return R(mates && 'bbbTeam');
    return null;
  }
  /** ρ between two MLB legs in one game (0 = independent). */
  function sgpRhoMLB(a, b) { const q = sgpPairMLB(a, b); return q ? q.sg * SGP_MLB[q.key] : 0; }
  const SGP_WHY = { hrTeam: 'teammates homer together', kBBSame: 'a pitcher\'s Ks and walks work against each other', kHrOpp: 'a strikeout night takes homers away', bbBBOpp: 'the two starters rarely both walk a lot',
    bkSpK: 'a strikeout night for the starter is one for the bats he faces', bbbSpBB: 'a wild starter walks the bats he faces',
    bkSpBB: 'a wild starter strikes out fewer', bbbSpK: 'a strikeout night means fewer walks', bkBBSame: 'his Ks and walks split the same plate appearances',
    bkHrSame: 'a strikeout is a turn that didn\'t homer', bbbHrSame: 'a walk is a turn that didn\'t homer', bkTeam: 'teammates face the same arm',
    bbbTeam: 'teammates face the same arm', bbbHrTeam: 'walks put men on for a homer' };
  function priceMLB(legs, naive) {
    const res = window.SGP ? SGP.price(legs, sgpRhoMLB) : { p: naive, pairs: [] };
    if (!res.pairs.length) return { p: naive, corr: null };
    const why = [...new Set(res.pairs.map(q => { const m = sgpPairMLB(legs[q.a], legs[q.b]);
      return m ? (m.sg * SGP_MLB[m.key] > 0 ? '▲ ' : '▼ ') + SGP_WHY[m.key] : null; }).filter(Boolean))];
    return { p: res.p, corr: 'sgp', why, notes: [sgpNote(why, res.p, naive)] };
  }

  // ── NFL ───────────────────────────────────────────────────────────────────
  // Same-game correlations, measured: research/sgp_nfl_all.py — EVERY pair of
  // market kinds the slip can hold (same player / teammates / opponents), each
  // leg's own walk-forward probability as its margin, 2019-2025. A ρ is kept
  // where its 95% interval excludes zero; 0 means MEASURED independent (so
  // multiplying is the fair price). A pair missing from the table was never
  // measured (too few games, or can't happen) — only those still multiply blind.
  // The anytime TD splits by position: a WR/TE's TD is his QB's passing TD, an RB's isn't.
  // 12/29 (research/nfl_pairs_check.py): the pair's PRICE against 2019-2025 results. Rushing + receiving yards, 2+ TDs, first / last TD and the
  // kicker's bets were multiplied blind (one player's landed up to 3.7x as often as that); a number changed only where it also did better on 2025.
  const SGP_NFL = { 'opp|cmp|cmp': -0.08, 'opp|cmp|int': -0.134, 'opp|cmp|kfg': 0, 'opp|cmp|kpat': 0, 'opp|cmp|kpts': 0, 'opp|cmp|ptd': 0.192, 'opp|cmp|rec': -0.037, 'opp|cmp|td2': 0.107, 'opp|cmp|td_qb': 0, 'opp|cmp|td_rb': 0.046, 'opp|cmp|td_wr': 0.084, 'opp|cmp|tdf': 0, 'opp|cmp|ypass': 0, 'opp|cmp|yrec': 0, 'opp|cmp|yrr_rb': 0, 'opp|cmp|yrr_wr': 0, 'opp|cmp|yrush': 0, 'opp|int|int': -0.102, 'opp|int|kfg': 0.163, 'opp|int|kpat': 0.217, 'opp|int|kpts': 0.262, 'opp|int|ptd': 0, 'opp|int|rec': -0.047, 'opp|int|td2': 0.09, 'opp|int|td_qb': 0, 'opp|int|td_rb': 0.064, 'opp|int|td_wr': 0, 'opp|int|tdf': 0.057, 'opp|int|ypass': -0.102, 'opp|int|yrec': -0.031, 'opp|int|yrr_rb': 0, 'opp|int|yrr_wr': 0, 'opp|int|yrush': 0.042, 'opp|kfg|kfg': 0, 'opp|kfg|kpat': 0, 'opp|kfg|kpts': 0, 'opp|kfg|ptd': 0, 'opp|kfg|rec': 0, 'opp|kfg|td2': -0.081, 'opp|kfg|td_qb': 0, 'opp|kfg|td_rb': -0.089, 'opp|kfg|td_wr': 0, 'opp|kfg|tdf': 0, 'opp|kfg|ypass': 0, 'opp|kfg|yrec': 0, 'opp|kfg|yrr_rb': -0.083, 'opp|kfg|yrr_wr': 0, 'opp|kfg|yrush': -0.109, 'opp|kpat|kpat': 0, 'opp|kpat|kpts': 0, 'opp|kpat|ptd': 0.182, 'opp|kpat|rec': 0.118, 'opp|kpat|td2': 0, 'opp|kpat|td_qb': 0, 'opp|kpat|td_rb': 0, 'opp|kpat|td_wr': 0.08, 'opp|kpat|tdf': -0.149, 'opp|kpat|ypass': 0.209, 'opp|kpat|yrec': 0.116, 'opp|kpat|yrr_rb': 0, 'opp|kpat|yrr_wr': 0.108, 'opp|kpat|yrush': -0.12, 'opp|kpts|kpts': 0, 'opp|kpts|ptd': 0, 'opp|kpts|rec': 0, 'opp|kpts|td2': 0, 'opp|kpts|td_qb': 0, 'opp|kpts|td_rb': 0, 'opp|kpts|td_wr': 0, 'opp|kpts|tdf': 0, 'opp|kpts|ypass': 0, 'opp|kpts|yrec': 0, 'opp|kpts|yrr_rb': -0.103, 'opp|kpts|yrr_wr': 0, 'opp|kpts|yrush': -0.142, 'opp|ptd|ptd': 0.145, 'opp|ptd|rec': 0.074, 'opp|ptd|td2': 0.117, 'opp|ptd|td_qb': 0, 'opp|ptd|td_rb': 0.083, 'opp|ptd|td_wr': 0.065, 'opp|ptd|tdf': 0, 'opp|ptd|ypass': 0.19, 'opp|ptd|yrec': 0.074, 'opp|ptd|yrr_rb': 0, 'opp|ptd|yrr_wr': 0.089, 'opp|ptd|yrush': 0, 'opp|rec|rec': 0, 'opp|rec|td2': 0, 'opp|rec|td_qb': 0, 'opp|rec|td_rb': 0.025, 'opp|rec|td_wr': 0.041, 'opp|rec|tdf': 0.027, 'opp|rec|ypass': 0, 'opp|rec|yrec': 0, 'opp|rec|yrr_rb': 0, 'opp|rec|yrr_wr': 0, 'opp|rec|yrush': 0, 'opp|td2|td2': 0, 'opp|td2|td_qb': 0, 'opp|td2|td_rb': 0, 'opp|td2|td_wr': 0.049, 'opp|td2|tdf': -0.072, 'opp|td2|ypass': 0.116, 'opp|td2|yrec': 0, 'opp|td2|yrr_rb': -0.048, 'opp|td2|yrr_wr': 0, 'opp|td2|yrush': 0, 'opp|td_qb|td_qb': 0, 'opp|td_qb|td_rb': 0, 'opp|td_qb|td_wr': 0, 'opp|td_qb|tdf': 0, 'opp|td_qb|ypass': 0, 'opp|td_qb|yrec': 0, 'opp|td_qb|yrr_rb': 0, 'opp|td_qb|yrr_wr': 0, 'opp|td_qb|yrush': 0, 'opp|td_rb|td_rb': 0, 'opp|td_rb|td_wr': 0.022, 'opp|td_rb|tdf': -0.077, 'opp|td_rb|ypass': 0.063, 'opp|td_rb|yrec': 0.027, 'opp|td_rb|yrr_rb': 0, 'opp|td_rb|yrr_wr': 0, 'opp|td_rb|yrush': -0.052, 'opp|td_wr|td_wr': 0.025, 'opp|td_wr|tdf': -0.041, 'opp|td_wr|ypass': 0.083, 'opp|td_wr|yrec': 0.05, 'opp|td_wr|yrr_rb': 0, 'opp|td_wr|yrr_wr': 0.047, 'opp|td_wr|yrush': -0.01, 'opp|tdf|ypass': 0, 'opp|tdf|yrec': 0, 'opp|tdf|yrr_rb': 0, 'opp|tdf|yrr_wr': 0, 'opp|tdf|yrush': 0, 'opp|ypass|ypass': 0.139, 'opp|ypass|yrec': 0.045, 'opp|ypass|yrr_rb': 0, 'opp|ypass|yrr_wr': 0, 'opp|ypass|yrush': 0, 'opp|yrec|yrec': 0.022, 'opp|yrec|yrr_rb': 0, 'opp|yrec|yrr_wr': 0, 'opp|yrec|yrush': 0, 'opp|yrr_rb|yrr_rb': 0, 'opp|yrr_rb|yrr_wr': 0, 'opp|yrr_rb|yrush': -0.106, 'opp|yrr_wr|yrr_wr': 0, 'opp|yrr_wr|yrush': 0, 'opp|yrush|yrush': -0.113, 'same|cmp|int': 0.117, 'same|cmp|ptd': 0.29, 'same|cmp|td_qb': 0, 'same|cmp|ypass': 0.792, 'same|int|ptd': -0.159, 'same|int|td_qb': 0, 'same|int|ypass': 0, 'same|kfg|kpat': 0, 'same|kfg|kpts': 0.969, 'same|kpat|kpts': 0.098, 'same|ptd|td_qb': -0.148, 'same|ptd|ypass': 0.455, 'same|rec|td2': 0.333, 'same|rec|td_rb': 0.142, 'same|rec|td_wr': 0.522, 'same|rec|tdf': 0.251, 'same|rec|yrec': 0.842, 'same|rec|yrr_rb': 0.52, 'same|rec|yrr_wr': 0.84, 'same|rec|yrush': 0.193, 'same|td2|td_rb': 0.97, 'same|td2|td_wr': 0.931, 'same|td2|tdf': 0.574, 'same|td2|yrec': 0.395, 'same|td2|yrr_rb': 0.489, 'same|td2|yrr_wr': 0.581, 'same|td2|yrush': 0.5, 'same|td_qb|tdf': 0.893, 'same|td_qb|ypass': 0, 'same|td_rb|tdf': 0.97, 'same|td_rb|yrec': 0.16, 'same|td_rb|yrr_rb': 0.551, 'same|td_rb|yrush': 0.57, 'same|td_wr|tdf': 0.97, 'same|td_wr|yrec': 0.551, 'same|td_wr|yrr_wr': 0.564, 'same|tdf|yrec': 0.257, 'same|tdf|yrr_rb': 0.333, 'same|tdf|yrr_wr': 0.341, 'same|tdf|yrush': 0.375, 'same|yrec|yrr_rb': 0.581, 'same|yrec|yrr_wr': 0.97, 'same|yrec|yrush': 0.143, 'same|yrr_rb|yrush': 0.918, 'team|cmp|kfg': 0, 'team|cmp|kpat': 0, 'team|cmp|kpts': 0, 'team|cmp|rec': 0.336, 'team|cmp|td2': 0, 'team|cmp|td_rb': 0, 'team|cmp|td_wr': 0.097, 'team|cmp|tdf': -0.043, 'team|cmp|yrec': 0.242, 'team|cmp|yrr_rb': 0, 'team|cmp|yrr_wr': 0, 'team|cmp|yrush': -0.141, 'team|int|kfg': 0, 'team|int|kpat': -0.211, 'team|int|kpts': 0, 'team|int|rec': 0.024, 'team|int|td2': -0.117, 'team|int|td_rb': -0.09, 'team|int|td_wr': -0.06, 'team|int|tdf': -0.065, 'team|int|yrec': 0.02, 'team|int|yrr_rb': 0, 'team|int|yrr_wr': 0, 'team|int|yrush': 0, 'team|kfg|ptd': -0.208, 'team|kfg|rec': 0, 'team|kfg|td2': -0.112, 'team|kfg|td_qb': -0.137, 'team|kfg|td_rb': 0, 'team|kfg|td_wr': -0.092, 'team|kfg|tdf': 0, 'team|kfg|ypass': 0.125, 'team|kfg|yrec': 0, 'team|kfg|yrr_rb': 0, 'team|kfg|yrr_wr': 0, 'team|kfg|yrush': 0.085, 'team|kpat|ptd': 0.65, 'team|kpat|rec': 0, 'team|kpat|td2': 0.438, 'team|kpat|td_qb': 0.33, 'team|kpat|td_rb': 0.414, 'team|kpat|td_wr': 0.335, 'team|kpat|tdf': 0.166, 'team|kpat|ypass': 0.256, 'team|kpat|yrec': 0.092, 'team|kpat|yrr_rb': 0.134, 'team|kpat|yrr_wr': 0.117, 'team|kpat|yrush': 0.17, 'team|kpts|ptd': 0, 'team|kpts|rec': 0, 'team|kpts|td2': 0, 'team|kpts|td_qb': 0, 'team|kpts|td_rb': 0.086, 'team|kpts|td_wr': 0, 'team|kpts|tdf': 0.061, 'team|kpts|ypass': 0.185, 'team|kpts|yrec': 0, 'team|kpts|yrr_rb': 0.116, 'team|kpts|yrr_wr': 0.072, 'team|kpts|yrush': 0.132, 'team|ptd|rec': 0.103, 'team|ptd|td2': 0.318, 'team|ptd|td_rb': 0.024, 'team|ptd|td_wr': 0.455, 'team|ptd|tdf': 0.114, 'team|ptd|yrec': 0.15, 'team|ptd|yrr_rb': 0, 'team|ptd|yrr_wr': 0.187, 'team|ptd|yrush': 0, 'team|rec|rec': -0.049, 'team|rec|td2': 0, 'team|rec|td_qb': 0, 'team|rec|td_rb': -0.026, 'team|rec|td_wr': -0.063, 'team|rec|tdf': -0.078, 'team|rec|ypass': 0.275, 'team|rec|yrec': -0.065, 'team|rec|yrr_rb': -0.08, 'team|rec|yrr_wr': -0.077, 'team|rec|yrush': -0.115, 'team|td2|td2': 0, 'team|td2|td_qb': -0.142, 'team|td2|td_rb': -0.087, 'team|td2|td_wr': 0, 'team|td2|tdf': -0.127, 'team|td2|ypass': 0, 'team|td2|yrec': 0, 'team|td2|yrr_rb': 0, 'team|td2|yrr_wr': 0, 'team|td2|yrush': 0, 'team|td_qb|td_rb': -0.05, 'team|td_qb|td_wr': -0.071, 'team|td_qb|tdf': -0.107, 'team|td_qb|yrec': 0, 'team|td_qb|yrr_rb': 0, 'team|td_qb|yrr_wr': 0, 'team|td_qb|yrush': 0.051, 'team|td_rb|td_rb': -0.173, 'team|td_rb|td_wr': -0.062, 'team|td_rb|tdf': -0.122, 'team|td_rb|ypass': 0.05, 'team|td_rb|yrec': 0, 'team|td_rb|yrr_rb': -0.213, 'team|td_rb|yrr_wr': 0, 'team|td_rb|yrush': -0.201, 'team|td_wr|td_wr': -0.052, 'team|td_wr|tdf': -0.119, 'team|td_wr|ypass': 0.167, 'team|td_wr|yrec': -0.046, 'team|td_wr|yrr_rb': 0, 'team|td_wr|yrr_wr': -0.051, 'team|td_wr|yrush': 0, 'team|tdf|ypass': 0, 'team|tdf|yrec': 0, 'team|tdf|yrr_rb': 0, 'team|tdf|yrr_wr': -0.052, 'team|tdf|yrush': 0, 'team|ypass|yrec': 0.32, 'team|ypass|yrr_rb': 0, 'team|ypass|yrr_wr': 0.365, 'team|ypass|yrush': -0.091, 'team|yrec|yrec': -0.074, 'team|yrec|yrr_rb': 0, 'team|yrec|yrr_wr': -0.089, 'team|yrec|yrush': -0.032, 'team|yrr_rb|yrr_rb': 0, 'team|yrr_rb|yrr_wr': 0, 'team|yrr_rb|yrush': 0, 'team|yrr_wr|yrr_wr': -0.116, 'team|yrr_wr|yrush': -0.06, 'team|yrush|yrush': 0, 'opp|cmp|yqb': 0, 'opp|int|yqb': 0, 'opp|kfg|yqb': 0, 'opp|kpat|yqb': 0, 'opp|kpts|yqb': 0, 'opp|ptd|yqb': 0, 'opp|rec|yqb': 0, 'opp|td2|yqb': 0, 'opp|td_qb|yqb': 0, 'opp|td_rb|yqb': 0, 'opp|td_wr|yqb': 0, 'opp|tdf|yqb': 0, 'opp|ypass|yqb': 0, 'opp|yqb|yqb': 0, 'opp|yqb|yrec': 0, 'opp|yqb|yrr_rb': 0, 'opp|yqb|yrr_wr': 0, 'opp|yqb|yrush': 0, 'same|cmp|yqb': 0, 'same|int|yqb': 0, 'same|ptd|yqb': 0, 'same|td_qb|yqb': 0.31, 'same|ypass|yqb': 0, 'team|kfg|yqb': 0, 'team|kpat|yqb': 0, 'team|kpts|yqb': 0, 'team|rec|yqb': 0, 'team|td2|yqb': 0, 'team|td_rb|yqb': 0, 'team|td_wr|yqb': 0, 'team|tdf|yqb': 0, 'team|yqb|yrec': 0, 'team|yqb|yrr_rb': 0, 'team|yqb|yrr_wr': 0, 'team|yqb|yrush': 0 };
  const SGP_NFL_SEASONS = '2019-2025 games';
  // A QB's rushing yards (12/29, ~/ron-engine/study/rush2/qbpair.py): over all QBs it looks independent of the passing game, because a running QB's pulls
  // against it and a pocket QB's doesn't. So these three count only for a QB projected (or lined) at 25+.
  const SGP_NFL_RUN = { 'same|ypass|yqb': -0.272, 'team|rec|yqb': -0.182, 'team|yqb|yrec': -0.145 }, QB_RUN = 25;
  const qbRuns = (l) => l.m === 'yqbrush' && (l.mu ?? +String(l.k).split('|')[2]) >= QB_RUN;
  const SGP_KIND = { yqbrush: 'yqb', td1: 'td', ptd: 'ptd', rec: 'rec', cmp: 'cmp', int: 'int', yrec: 'yrec', yrush: 'yrush', ypass: 'ypass', yrr: 'yrr', td2: 'td2', tdf: 'tdf', tdl: 'tdf', kpts: 'kpts', kfg: 'kfg', kpat: 'kpat' };
  const SGP_LBL = { yqb: 'a QB\'s rushing yards', rec: 'receptions', yrec: 'receiving yards', yrush: 'rushing yards', cmp: 'completions', ypass: 'passing yards', int: 'an interception', ptd: '2+ pass TDs', td_wr: 'a receiver\'s TD', td_rb: 'a back\'s TD', td_qb: 'a QB\'s TD', td2: '2+ TDs', tdf: 'the first or last TD', yrr_rb: 'rushing + receiving yards', yrr_wr: 'rushing + receiving yards', kpts: 'kicker points', kfg: 'field goals', kpat: 'extra points' };
  // the pairs worth a sentence of why; the rest get a generic line
  const SGP_NFL_WHY = {
    'same|td_qb|yqb': 'a big rushing day means a TD shot', 'same|ypass|yqb': 'a running QB\'s rushing comes out of his passing', 'team|rec|yqb': 'when a running QB keeps it, that\'s one less throw', 'team|yqb|yrec': 'when a running QB keeps it, that\'s one less throw',
    'same|rec|yrec': 'his catches carry his yards', 'same|rec|td_wr': 'a busy day means a TD shot', 'same|td_wr|yrec': 'yards and a TD go together',
    'same|td_rb|yrush': 'a big rushing day means a TD shot', 'same|cmp|ypass': 'completions carry passing yards', 'same|ptd|ypass': 'passing TDs come with passing yards',
    'same|cmp|int': 'more throws, more of both', 'same|int|ptd': 'picks and passing TDs work against each other', 'same|cmp|ptd': 'completions come with passing TDs',
    'team|rec|rec': 'a pass-heavy game lifts both', 'team|td_wr|td_wr': 'teammates share a fixed pool of TDs', 'team|td_rb|td_wr': 'teammates share a fixed pool of TDs',
    'team|cmp|rec': 'his completions are the receiver\'s catches', 'team|yrec|ypass': 'his yards are the receiver\'s yards', 'team|cmp|yrec': 'his completions are the receiver\'s yards',
    'team|ptd|td_wr': 'a receiving TD is his passing TD', 'team|int|td_wr': 'a pick costs his team a scoring drive', 'team|int|td_rb': 'a pick costs his team a scoring drive',
    'team|cmp|td_wr': 'more completions, more chances in the end zone', 'team|cmp|yrush': 'a passing day means fewer carries',
    'same|yrec|yrr_wr': 'his receiving yards are most of the total', 'same|yrec|yrr_rb': 'his receiving yards are part of the total', 'same|yrr_rb|yrush': 'his rushing yards are most of the total',
    'team|kpat|td_wr': 'an extra point follows the touchdown', 'team|kpat|td_rb': 'an extra point follows the touchdown', 'team|kpat|td_qb': 'an extra point follows the touchdown', 'team|kpat|td2': 'extra points follow touchdowns', 'team|kpat|ptd': 'extra points follow touchdowns',
    'team|kfg|td_wr': 'a field goal is a drive that stopped short', 'team|kfg|ptd': 'a field goal is a drive that stopped short', 'team|ptd|td2': 'his touchdowns can be his QB\'s',
    'opp|td_wr|td_wr': 'a shootout lifts both sides', 'opp|ypass|ypass': 'shootouts lift both QBs', 'opp|int|int': 'rarely both throw picks',
    'opp|cmp|int': 'a QB piling up completions is usually winning, so the other side isn\'t forced into picks', 'opp|yrush|yrush': 'one team running away with it means the other stops running',
  };
  const nflPos = (l) => l.pos || HOST.nfl?.pos?.(l.i) || null;
  /** The table key for two NFL legs in one game ('rel|kindA|kindB'), or null if they aren't a same-game pair. */
  function sgpRuleNFL(a, b) {
    if (a.sp !== 'nfl' || b.sp !== 'nfl' || !a.g || a.g !== b.g) return null;
    const kind = (l) => { const k = SGP_KIND[l.m]; if (k !== 'td' && k !== 'yrr') return k;
      const p = nflPos(l); if (k === 'yrr') return p && p !== 'WR' && p !== 'TE' ? 'yrr_rb' : 'yrr_wr'; return p === 'RB' || p === 'FB' ? 'td_rb' : p === 'QB' ? 'td_qb' : 'td_wr'; };
    const ka = kind(a), kb = kind(b); if (!ka || !kb) return null;
    const rel = a.i === b.i ? 'same' : a.t && a.t === b.t ? 'team' : a.t && b.t ? 'opp' : null; if (!rel) return null;
    return `${rel}|${[ka, kb].sort().join('|')}`;
  }
  const sgpBaseNFL = (a, b) => { const k = sgpRuleNFL(a, b); return (qbRuns(a) || qbRuns(b)) && SGP_NFL_RUN[k] || SGP_NFL[k] || 0; };
  const sgpRhoNFL = (a, b) => side(a) * side(b) * sgpBaseNFL(a, b);
  function sgpWhyNFL(k, rho) {
    if (SGP_NFL_WHY[k]) return SGP_NFL_WHY[k];
    const [rel, x, y] = k.split('|');
    return `${SGP_LBL[x]} and ${SGP_LBL[y]}${rel === 'same' ? ' (same player)' : rel === 'team' ? ' (teammates)' : ' (opponents)'} ${rho > 0 ? 'tend to land together' : 'tend to pull apart'}`;
  }
  /** For one player: does an Over (or Yes) on a make b's certain? Two TDs or the first are a TD, his receiving or rushing yards count toward both
   *  together, a field goal is three kicker points. The line rides in the key ('yrec|<id>|54.5'). */
  function nflIn(a, b) {
    if (a.sp !== 'nfl' || b.sp !== 'nfl' || !a.i || a.i !== b.i || a.g !== b.g || a.m === b.m) return false;
    const L = (l) => { const x = +String(l.k).replace(/\|u$/, '').split('|')[2]; return Number.isFinite(x) ? x : null; }, x = L(a), y = L(b);
    if (b.m === 'td1') return ['td2', 'tdf', 'tdl'].includes(a.m);
    if (x == null || y == null) return false;
    if (b.m === 'yrr') return (a.m === 'yrec' || a.m === 'yrush') && y <= x;
    if (b.m === 'rec') return a.m === 'yrec' && y < 1;
    return b.m === 'kpts' && (a.m === 'kfg' ? y < 3 * Math.ceil(x) : a.m === 'kpat' && y < Math.ceil(x));
  }
  /** Anytime-TD group: the measured multipliers from the NFL data.json `parlay` block. */
  function tdGroupNFL(legs) {
    const P = ctx('nfl'); if (!P) return null;
    const naive = legs.reduce((a, l) => a * l.p, 1);
    const byTeam = {};
    for (const l of legs) (byTeam[l.t ?? '?'] ??= []).push(l);
    const sizes = Object.values(byTeam).map(v => v.length);
    let mult;
    if (sizes.length === 1) {
      // Pure same-team: the multiplier measured for this exact size (the pairwise
      // rule under-corrects as groups grow: cannibalisation compounds).
      mult = P.same_by_size?.[String(legs.length)] ?? Math.pow(P.rho_same, legs.length * (legs.length - 1) / 2);
    } else {
      let samePairs = 0;
      for (const n of sizes) samePairs += n * (n - 1) / 2;
      let facing = 0; pairs(legs, (a, b) => { if (a.t !== b.t && a.g && a.g === b.g) facing++; });       // opponents only: two games have nothing to do with each other
      mult = Math.pow(P.rho_same, samePairs) * Math.pow(P.rho_cross, facing);
    }
    return Math.min(0.999, Math.max(1e-6, naive * mult));
  }
  function priceNFL(given, naive) {
    for (const a of given) for (const b of given) {
      if (side(a) > 0 && side(b) < 0 && nflIn(a, b)) return { p: 1e-6, corr: 'sgp', why: ['two legs can\'t both win'], notes: [`<b>${parEsc(a.n)}</b>: ${parEsc(a.s)} and ${parEsc(b.s)} can't both win. Take one out.`] };
      if (a !== b && a.g && a.g === b.g && a.i !== b.i && a.m === b.m && ['tdf', 'tdl'].includes(a.m) && side(a) > 0 && side(b) > 0) return { p: 1e-6, corr: 'sgp', why: ['two legs can\'t both win'], notes: [`Two ${a.m === 'tdf' ? 'first' : 'last'} touchdown scorers in one game can't both win. Take <b>${parEsc(b.n)}</b> or the other out.`] };
    }
    // a leg another one settles adds nothing
    const legs = given.filter(l => !given.some(o => o !== l && (side(l) > 0 && side(o) > 0 ? nflIn(o, l) : side(l) < 0 && side(o) < 0 && nflIn(l, o))));
    if (legs.length < given.length) {
      const r = legs.length > 1 ? priceNFL(legs, legs.reduce((q, l) => q * l.p, 1)) : { p: legs[0].p }, why = [...(r.why || []), 'one leg already settles another'];
      return { p: r.p, corr: 'sgp', why, notes: [sgpNote(why, r.p, naive)] };
    }
    const teams = {};
    for (const l of legs) if (l.t) teams[l.t] = (teams[l.t] || 0) + 1;
    const mates = Object.values(teams).some(n => n > 1);
    if (legs.length > 1 && legs.every(l => l.m === 'td1' && l.i && side(l) > 0)) {
      const p = tdGroupNFL(legs);
      if (p != null) return { p, corr: true, notes: [`Priced with the measured touchdown correlation rather than by multiplying${mates ? ': teammates compete for the same end-zone trips' : ''}. Straight multiplication says <b>${am(naive)}</b>.`] };
    }
    // everything else in one game: the copula over the measured ρs.
    // `unmeasured`: same-game pairs research never measured; `indep`: measured, and independent
    let unmeasured = 0, sameGamePairs = 0;
    pairs(legs, (a, b) => { if (!a.g || a.g !== b.g) return; sameGamePairs++; const k = sgpRuleNFL(a, b); if (!k || !(k in SGP_NFL)) unmeasured++; });
    let p = naive, corr = null, why = [];
    if (legs.length > 1 && window.SGP) {
      const res = SGP.price(legs, sgpRhoNFL);
      if (res.pairs.length) {
        p = res.p; corr = 'sgp';
        why = [...new Set(res.pairs.map(q => { const k = sgpRuleNFL(legs[q.a], legs[q.b]); return k ? (q.rho > 0 ? '▲ ' : '▼ ') + sgpWhyNFL(k, sgpBaseNFL(legs[q.a], legs[q.b])) : null; }).filter(Boolean))];
      } else if (sameGamePairs && !unmeasured) corr = 'indep';
    }
    if ((corr === 'sgp' || corr === 'indep') && unmeasured) why.push(`${unmeasured} pair${unmeasured === 1 ? '' : 's'} not measured, multiplied`);
    const notes = corr === 'sgp' ? [sgpNote(why, p, naive)]
      : corr === 'indep' ? [`Same-game legs, but measured independent: these markets don't move together (${SGP_NFL_SEASONS}), so multiplying them is the fair same-game price.`] : [];
    return { p, corr, why, notes };
  }

  // ── NHL ───────────────────────────────────────────────────────────────────
  //   anytime-goal legs   research/nhl_pairs.py — teammates are nearly
  //                       independent as a pair (0.98) but compete as the group
  //                       grows (trio 0.89, four 0.69); opponents 0.97
  //   goal + assist       research/nhl_stacks.py — A scores and his teammate B
  //                       picks up an assist runs 19% above the product, 47%
  //                       once B has set A up 5+ times this season
  /**
   * Multiplier for a group of anytime-goal legs ({t, g}), or null when it's
   * outside what was measured (five or more from one club). Groups split by
   * game — legs in different games are independent — then by club within a game.
   */
  function goalGroupMult(members) {
    const P = ctx('nhl'); if (!P) return null;
    const games = {};
    for (const m of members) ((games[m.g] ??= {})[m.t] ??= []).push(m);
    let mult = 1;
    for (const teams of Object.values(games)) {
      const sizes = Object.values(teams).map(v => v.length);
      for (const n of sizes) {
        if (n < 2) continue;
        const f = P.same_by_size?.[String(n)]; if (f == null) return null;
        mult *= f;
      }
      if (sizes.length === 2) mult *= Math.pow(P.rho_cross, sizes[0] * sizes[1]);
    }
    return mult;
  }
  /** Scorer + assist stack multiplier, by how often B has set A up this season. */
  // The link counts come from the NHL page's goal archive; each one it works
  // out is cached so the same stack prices the same on the other pages.
  function stackMult(a, b) {
    const bins = ctx('nhl')?.stack || [];
    const key = `${a}|${b}`, cache = CTX.nhlLinks ||= {};
    let known = HOST.nhl?.links ? HOST.nhl.links(a, b) : null;
    if (known != null && cache[key] !== known) { cache[key] = known; try { localStorage.setItem(CTX_KEY, JSON.stringify(CTX)); } catch (e) {} }
    if (known == null && key in cache) known = cache[key];
    const n = known ?? 0;
    const bin = bins.find(x => n >= x.lo && n <= x.hi) || bins[0];
    return bin ? { mult: bin.mult, links: n, known: known != null } : null;
  }
  // Same-game correlations, measured: research/sgp_nhl.py (+ sgp_nhl_extra.py),
  // walk-forward, each leg's own model probability as its margin (so ρ is only
  // what's left beyond the prices). Only pairs whose 95% interval excludes
  // zero; the rest price as independent. Positive = rise together.
  const SGP_NHL = {
    // same player
    sG: 0.489,     // his shots over + his goal [.481, .495]
    sA: 0.038,     // his shots over + his assist [.028, .048]
    hB: 0.012,     // his hits over + his blocks over [.005, .018]
    hP: -0.016,    // his hits over + his point [-.025, -.005] — grinders don't score
    // one player's points and power-play points with his other bets: multiplied until 12/29, and landing up to 2.5x as often as that
    // (research/nhl_pairs_check.py: the rho that makes the pair's PRICE come true, better on a season it hadn't seen). Overs one bet settles are nhlIn's.
    sP: 0.205,  // his shots over + his point [0.184, 0.229]
    sP2: 0.207,  // his shots over + 2+ points [0.175, 0.237]
    gP2: 0.66,  // his goal + his 2+ points [0.638, 0.680]
    aP2: 0.727,  // his assist + his 2+ points [0.693, 0.751]
    sK: 0.155,  // his shots over + his power-play point [0.120, 0.197]
    gK: 0.492,  // his goal + his power-play point [0.465, 0.519]
    aK: 0.66,  // his assist + his power-play point [0.627, 0.692]
    kP2: 0.627,  // his power-play point + his 2+ points [0.595, 0.653]
    svGa: -0.143,  // a goalie's saves over + his GA over [-.174, -.116] — a goal is a save that didn't happen
    // teammates
    gA: 0.142,     // goal + a teammate's assist [.135, .151] — the same play
    aA: 0.080,     // two teammates' assists [.073, .087]
    pP: 0.142,     // two teammates' points [.135, .149]
    gP: 0.105,     // goal + a teammate's point [.097, .112]
    aP: 0.134,     // assist + a teammate's point [.127, .141]
    mkK: 0.46,  // two teammates' power-play points [0.430, 0.491]
    mkP: 0.105,  // power-play point + a teammate's point [0.076, 0.131]
    mgK: 0.09,  // goal + a teammate's power-play point [0.070, 0.108]
    maK: 0.089,  // assist + a teammate's power-play point [0.064, 0.110]
    sS: 0.014,     // two teammates' shots overs [.007, .018]
    sGmate: -0.013,// shots over + a teammate's goal [-.021, -.003] — one shooter's volume is another's
    hH: 0.039,     // two teammates' hits overs [.030, .047]
    bB: 0.022,     // two teammates' blocks overs [.014, .027]
    svGown: 0.038, // goalie saves over + his own skater's goal [.027, .046]
    // opponents
    gGopp: -0.021, // goals on opposite sides [-.032, -.010]
    pPopp: -0.015, // points on opposite sides [-.022, -.004]
    sSopp: -0.013, // shots overs on opposite sides [-.017, -.006] — one team's possession
    hHopp: 0.026,  // hits overs on opposite sides [.017, .032] — a physical game
    bSopp: 0.012,  // blocks over + an opponent's shots over [.005, .018]
    kKopp: 0.065,  // power-play points on opposite sides [0.025, 0.111]
    svS: 0.223,    // goalie saves over + an opposing skater's shots over [.215, .230]
    svG: -0.073,   // goalie saves over + an opposing skater's goal [-.082, -.064]
    svA: -0.077,   // … + an opposing skater's assist [-.086, -.068]
    svP: -0.090,   // … + an opposing skater's point [-.104, -.080]
    gaG: 0.347,    // goalie GA over 2.5 + an opposing skater's goal [.339, .356]
    gaA: 0.382,    // … + an opposing skater's assist [.373, .390]
    gaP: 0.430,    // … + an opposing skater's point [.422, .439]
    svK: -0.039,  // saves over + an opposing skater's power-play point [-0.077, -0.003]
    gaK: 0.365,  // GA over 2.5 + an opposing skater's power-play point [0.312, 0.414]
    svSv: -0.097,  // both goalies' saves overs [-.149, -.057] — one team is carrying the play
  };
  const SGP_NHL_WHY = { sG: 'his shots are his goal chances', sA: 'a busy night is a busy night', hB: 'a big-minutes grinder', hP: 'grinders rarely score',
    svGa: 'a goal is a save that didn\'t happen', gA: 'a goal comes with its assists', aA: 'assists come in pairs', pP: 'a scoring line lifts together', gP: 'a goal comes with its points',
    aP: 'a goal comes with its points', sS: 'possession lifts both', sGmate: 'one shooter\'s volume is another\'s', hH: 'a physical night', bB: 'a night under siege',
    svGown: 'a busy goalie, a tilted game', gGopp: 'opposite sides of one scoreboard', pPopp: 'opposite sides of one scoreboard', sSopp: 'one team has the puck',
    hHopp: 'a physical game', bSopp: 'their shots are his blocks', svS: 'their shots are his saves', svG: 'a goal is a save that didn\'t happen',
    svA: 'a goal is a save that didn\'t happen', svP: 'a goal is a save that didn\'t happen', gaG: 'their goals are his goals allowed', gaA: 'their goals are his goals allowed',
    gaP: 'their goals are his goals allowed', svSv: 'one team is carrying the play',
    sP: 'his shots are his points', sP2: 'his shots are his points', gP2: 'his goal is one of his points', aP2: 'his assist is one of his points', sK: 'his shots are his points',
    gK: 'the same goal can be both', aK: 'the same assist can be both', kP2: 'his power-play point is one of his points', mkK: 'one power-play goal pays them both',
    mkP: 'one goal pays them both', mgK: 'one goal pays them both', maK: 'one goal pays them both', kKopp: 'a night of penalties', svK: 'a goal is a save that didn\'t happen', gaK: 'their goals are his goals allowed' };
  const NHL_KIND = { g1: 'g', g2: 'g', g3: 'g', gp1: 'g', gpp: 'g', ast: 'a', pts: 'p', ppp: 'k', sog: 's', hit: 'h', blk: 'b', sv: 'sv', ga: 'ga' };
  /** The measured rule for two NHL legs in one game (null = independent). */
  function sgpRuleNHL(a, b) {
    if (a.sp !== 'nhl' || b.sp !== 'nhl' || !a.g || a.g !== b.g) return null;
    const ka = NHL_KIND[a.m], kb = NHL_KIND[b.m]; if (!ka || !kb) return null;
    const is = (x, y) => (ka === x && kb === y) || (ka === y && kb === x);
    const goalie = (k) => k === 'sv' || k === 'ga';
    const same = a.i === b.i, mate = !same && a.t === b.t, opp = a.t !== b.t;
    if (same) {
      if (is('s', 'g')) return 'sG'; if (is('s', 'a')) return 'sA'; if (is('h', 'b')) return 'hB'; if (is('h', 'p')) return 'hP'; if (is('sv', 'ga')) return 'svGa';
      const p2 = (ka === 'p' ? a : kb === 'p' ? b : {}).L >= 1.5;
      if (is('s', 'p')) return p2 ? 'sP2' : 'sP'; if (p2 && is('g', 'p')) return 'gP2'; if (p2 && is('a', 'p')) return 'aP2'; if (p2 && is('k', 'p')) return 'kP2';
      if (is('s', 'k')) return 'sK'; if (is('g', 'k')) return 'gK'; if (is('a', 'k')) return 'aK';
      return null;
    }
    if (mate) {
      if (goalie(ka) || goalie(kb)) return is('sv', 'g') ? 'svGown' : null;
      if (is('g', 'a')) return 'gA'; if (is('a', 'a')) return 'aA'; if (is('p', 'p')) return 'pP'; if (is('g', 'p')) return 'gP'; if (is('a', 'p')) return 'aP';
      if (is('k', 'k')) return 'mkK'; if (is('k', 'p')) return 'mkP'; if (is('g', 'k')) return 'mgK'; if (is('a', 'k')) return 'maK';
      if (is('s', 's')) return 'sS'; if (is('s', 'g')) return 'sGmate'; if (is('h', 'h')) return 'hH'; if (is('b', 'b')) return 'bB';
      return null;
    }
    if (opp) {
      if (is('sv', 'sv')) return 'svSv';
      if (is('sv', 's')) return 'svS'; if (is('sv', 'g')) return 'svG'; if (is('sv', 'a')) return 'svA'; if (is('sv', 'p')) return 'svP';
      if (is('ga', 'g')) return 'gaG'; if (is('ga', 'a')) return 'gaA'; if (is('ga', 'p')) return 'gaP';
      if (is('k', 'k')) return 'kKopp'; if (is('sv', 'k')) return 'svK'; if (is('ga', 'k')) return 'gaK';
      if (is('g', 'g')) return 'gGopp'; if (is('p', 'p')) return 'pPopp'; if (is('s', 's')) return 'sSopp'; if (is('h', 'h')) return 'hHopp'; if (is('b', 's')) return 'bSopp';
    }
    return null;
  }
  // Teammates' goals, assists and points split by how they share the ice: research/sgp_nhl_lines.py, the
  // same copula fits on 2025-26 with each team's PREVIOUS game's lines (what is known before puck drop).
  // Point + point is 0.50 for linemates on the same PP unit, 0.38 linemates, 0.22 PP unit only and 0.09
  // apart, against 0.14 pooled. The lines and the rhos ride in the NHL data (parlay.lines / parlay.lineRho);
  // without them a pair prices at the pooled rho.
  function nhlLineRel(a, b) {
    const L = ctx('nhl')?.lines; if (!L) return null;
    const x = L[a.i], y = L[b.i]; if (!x || !y || x[0] !== y[0]) return null;
    const sl = !!x[1] && x[1] === y[1], sp = !!x[2] && x[2] === y[2];
    return sl && sp ? 'both' : sl ? 'line' : sp ? 'pp' : 'apart';
  }
  const nhlLineRho = (k, a, b) => { const R = ctx('nhl')?.lineRho?.[k]; if (!R) return null; const rel = nhlLineRel(a, b); return rel && R[rel] != null ? R[rel] : null; };
  const NHL_REL_WORD = { both: 'linemates on the same power play', line: 'linemates', pp: 'the same power-play unit', apart: 'different lines' };
  const nhlWhy = (k, a, b) => { const rel = nhlLineRho(k, a, b) != null ? nhlLineRel(a, b) : null; return SGP_NHL_WHY[k] + (rel ? ` (${NHL_REL_WORD[rel]})` : ''); };
  const sgpRhoNHL = (a, b) => { const k = sgpRuleNHL(a, b); if (!k) return 0; const r = nhlLineRho(k, a, b); return side(a) * side(b) * (r ?? SGP_NHL[k]); };
  /** For one player: does an Over on a make b's Over certain? A goal is a shot and a point, two goals two of each; an assist or a power-play
   *  point is a point; a power-play goal is a power-play point. */
  function nhlIn(a, b) {
    if (a.sp !== 'nhl' || b.sp !== 'nhl' || !a.i || a.i !== b.i || a.g !== b.g || a.m === b.m) return false;
    const n = { g1: 1, gp1: 1, gpp: 1, gf: 1, gl: 1, g2: 2, g3: 3 }, L = (l) => l.L ?? 0.5;
    if (n[a.m]) return n[b.m] ? ['g1', 'g2'].includes(b.m) && n[b.m] <= n[a.m] : ['pts', 'sog'].includes(b.m) ? L(b) < n[a.m] : a.m === 'gpp' && b.m === 'ppp' && L(b) < 1;
    return (a.m === 'ast' || a.m === 'ppp') && b.m === 'pts' && L(b) <= L(a);
  }
  /** Legs another leg already settles add nothing. */
  const impliedNHL = (legs) => legs.filter(l => !(l.m === 'pts' && side(l) > 0 && l.L < 2 && ['g1', 'ast'].every(m => legs.some(o => o.m === m && o.i === l.i && o.g === l.g && side(o) > 0))) && !legs.some(o => o !== l && (side(l) > 0 && side(o) > 0 ? nhlIn(o, l) : side(l) < 0 && side(o) < 0 && nhlIn(l, o))));
  function priceNHL(legs, naive) {
    for (const a of legs) for (const b of legs) if (side(a) > 0 && side(b) < 0 && nhlIn(a, b))
      return { p: 1e-6, corr: 'sgp', why: ['two legs can\'t both win'], notes: [`<b>${parEsc(a.n)}</b>: ${parEsc(a.s)} and ${parEsc(b.s)} can't both win. Take one out.`] };
    for (const m of ['gf', 'gl']) {
      const f = legs.filter(l => l.m === m && side(l) > 0), two = f.find((a, i) => f.some((b, j) => j < i && a.g === b.g && a.i !== b.i));
      if (two) return { p: 1e-6, corr: 'sgp', why: ['two legs can\'t both win'], notes: [`Two ${m === 'gf' ? 'first' : 'last'} goalscorers in one game can't both win. Take <b>${parEsc(two.n)}</b> or the other out.`] };
    }
    if (legs.length > 1 && legs.every(l => l.m === 'g1' && side(l) > 0)) {
      const f = goalGroupMult(legs);
      if (f != null) {
        const p = naive * f, gap = Math.round((p / naive - 1) * 100);
        return { p, corr: 'goals', notes: gap ? [`Priced with the measured goal-scorer correlation: ${gap < 0 ? 'teammates share a fixed number of goals, so a big same-club group lands below' : 'these legs land above'} straight multiplication, which says <b>${am(naive)}</b> (${gap > 0 ? '+' : ''}${gap}%).`] : [] };
      }
    } else if (legs.length === 2) {
      const A = legs.find(l => l.m === 'g1' && side(l) > 0), B = legs.find(l => l.m === 'ast' && l.L === 0.5 && side(l) > 0);
      // the stack's link count is a stand-in for playing together; with tonight's lines known the copula below prices it directly
      if (A && B && A.t === B.t && A.i !== B.i && A.g === B.g && !nhlLineRel(A, B)) {
        const st = stackMult(A.i, B.i);
        if (st) {
          const p = naive * st.mult, gap = Math.round((p / naive - 1) * 100);
          return { p, corr: 'stack', notes: [`A scorer + assist stack: when ${parEsc(A.n)} scores, someone gets the assist, and ${parEsc(B.n)} ${st.known ? (st.links ? `has set him up in <b>${st.links}</b> game${st.links === 1 ? '' : 's'} this season` : `hasn't set him up yet this season`) : (PAR_SPORT === 'nhl' ? '(this season\'s assists are loading)' : '(open the NHL page once for this season\'s assists)')}, so this runs <b>+${gap}%</b> over multiplying (${am(naive)}).`] };
        }
      }
    }
    // everything else in one game: the copula over the measured ρs, with a
    // same-player point that a goal/assist already guarantees dropped
    if (legs.length > 1 && window.SGP) {
      const core = impliedNHL(legs);
      const res = SGP.price(core, sgpRhoNHL);
      if (res.pairs.length || core.length < legs.length) {
        const why = [...new Set(res.pairs.map(q => { const k = sgpRuleNHL(core[q.a], core[q.b]); return k ? (q.rho > 0 ? '▲ ' : '▼ ') + nhlWhy(k, core[q.a], core[q.b]) : null; }).filter(Boolean))];
        if (core.length < legs.length) why.push('one leg already settles another');
        return { p: res.p, corr: 'sgp', why, notes: [sgpNote(why, res.p, naive)] };
      }
    }
    return { p: naive, corr: null };
  }

  // NBA same-game correlations, measured: research/sgp_nba.py, the stat engine's walk-forward ladders as margins
  // (2022-23..2025-26, rotation players, the near-even rung), so ρ is only what's left beyond the prices. Only
  // pairs whose 95% game-bootstrap interval excludes zero; the rest price as independent. Teammates and opponents
  // are small at every pairing (|ρ| <= .042): a book's same-game price far under the legs multiplied is its margin.
  // 12/29 (research/nba_pairs_check.py): the pair's PRICE against 2021-22..2025-26 results. Points, rebounds, assists, PRA and threes held;
  // double-doubles, triple-doubles and first basket were multiplied blind (his triple-double with a high assists line landed 3x as often), and
  // steals or blocks with stocks counted games where one bet already won the other. Three numbers = his other leg's Over at 75%, 50% and 25%.
  const SGP_NBA = {
    // same player: one night's minutes lift every stat; a combo holds its parts
    'same:pts+reb': 0.293,    // [+0.285, +0.301]
    'same:pts+ast': 0.183,    // [+0.175, +0.190]
    'same:pts+pra': 0.919,    // [+0.917, +0.922]
    'same:pts+stl': 0.165,    // [+0.157, +0.175]
    'same:pts+blk': 0.109,    // [+0.100, +0.125]
    'same:pts+stk': 0.185,    // [+0.174, +0.192]
    'same:pts+3pm': 0.685,    // [+0.681, +0.691]
    'same:reb+ast': 0.213,    // [+0.206, +0.220]
    'same:reb+pra': 0.587,    // [+0.584, +0.595]
    'same:reb+stl': 0.099,    // [+0.088, +0.105]
    'same:reb+blk': 0.139,    // [+0.129, +0.150]
    'same:reb+stk': 0.151,    // [+0.141, +0.159]
    'same:reb+3pm': 0.136,    // [+0.125, +0.146]
    'same:ast+pra': 0.429,    // [+0.423, +0.439]
    'same:ast+stl': 0.131,    // [+0.121, +0.141]
    'same:ast+blk': 0.073,    // [+0.064, +0.088]
    'same:ast+stk': 0.140,    // [+0.130, +0.148]
    'same:ast+3pm': 0.125,    // [+0.114, +0.133]
    'same:pra+stl': 0.183,    // [+0.173, +0.193]
    'same:pra+blk': 0.140,    // [+0.129, +0.154]
    'same:pra+stk': 0.213,    // [+0.202, +0.222]
    'same:pra+3pm': 0.611,    // [+0.605, +0.616]
    'same:stl+blk': 0.068,    // [+0.060, +0.078]
    'same:stl+stk': 0.770,    // only where one doesn't settle the other (nbaCore)
    'same:stl+3pm': 0.092,    // [+0.077, +0.100]
    'same:blk+stk': 0.670,    // the same
    'same:blk+3pm': 0.073,    // [+0.064, +0.084]
    'same:stk+3pm': 0.105,    // [+0.091, +0.111]
    'same:pts+dd': [0.54, 0.42, 0.28], 'same:reb+dd': [0.69, 0.75, 0.75], 'same:ast+dd': [0.32, 0.38, 0.44], 'same:pra+dd': [0.77, 0.69, 0.58],
    'same:3pm+dd': 0.09, 'same:stl+dd': 0.08, 'same:blk+dd': 0.10, 'same:stk+dd': 0.11, 'same:fb+dd': 0.11,
    'same:pts+td': [0.26, 0.10, 0], 'same:reb+td': [0.90, 0.67, 0.63], 'same:ast+td': [0.90, 0.85, 0.78], 'same:pra+td': [0.60, 0.53, 0.50], 'same:stl+td': 0.11, 'same:stk+td': 0.10,
    'same:pts+fb': [0.23, 0.205, 0.16], 'same:pra+fb': [0.19, 0.17, 0.14], 'same:3pm+fb': 0.11, 'same:reb+fb': 0.04, 'same:ast+fb': 0.03, 'same:blk+fb': 0.025,
    'mate:dd+dd': -0.074, 'mate:dd+td': -0.08, 'mate:ast+td': -0.08, 'mate:reb+dd': -0.05, 'mate:ast+dd': -0.04, 'mate:pts+fb': -0.03,
    // teammates: one ball (11/04: every pairing of the main stats measured; tiny, the prices hold most of it)
    'mate:pts+pts': -0.038,   // [-0.048, -0.033]
    'mate:pts+reb': -0.008,   // [-0.012, -0.004]
    'mate:pts+ast': 0.041,    // [+0.037, +0.045]
    'mate:pts+3pm': -0.031,   // [-0.035, -0.028]
    'mate:pts+pra': -0.025,   // [-0.031, -0.022]
    'mate:pts+stl': -0.005,   // [-0.010, -0.002]
    'mate:pts+blk': -0.009,   // [-0.013, -0.004]
    'mate:reb+reb': -0.017,   // [-0.021, -0.013]
    'mate:reb+ast': -0.012,   // [-0.016, -0.009]
    'mate:reb+3pm': -0.010,   // [-0.014, -0.007]
    'mate:reb+pra': -0.014,   // [-0.019, -0.011]
    'mate:reb+stl': -0.015,   // [-0.019, -0.013]
    'mate:reb+blk': 0.011,    // [+0.006, +0.016]
    'mate:ast+ast': -0.014,   // [-0.019, -0.008]
    'mate:ast+3pm': 0.042,    // [+0.039, +0.046]
    'mate:ast+pra': 0.023,    // [+0.018, +0.025]
    'mate:ast+blk': -0.006,   // [-0.010, -0.003]
    'mate:3pm+3pm': -0.011,   // [-0.018, -0.005]
    'mate:3pm+pra': -0.016,   // [-0.019, -0.013]
    'mate:3pm+stl': -0.006,   // [-0.010, -0.003]
    'mate:3pm+blk': -0.009,   // [-0.014, -0.005]
    'mate:pra+pra': -0.018,   // [-0.025, -0.015]
    'mate:pra+stl': -0.008,   // [-0.012, -0.005]
    'mate:blk+blk': 0.012,    // [+0.006, +0.018]
    // opponents: one pace, and one side's misses are the other's boards
    'opp:pts+pts': 0.018,     // [+0.012, +0.024]
    'opp:pts+reb': -0.012,    // [-0.016, -0.008]
    'opp:pts+pra': 0.012,     // [+0.006, +0.017]
    'opp:pts+stl': -0.008,    // [-0.013, -0.005]
    'opp:reb+reb': 0.013,     // [+0.007, +0.019]
    'opp:reb+ast': -0.017,    // [-0.021, -0.014]
    'opp:reb+3pm': -0.009,    // [-0.013, -0.006]
    'opp:reb+pra': -0.010,    // [-0.014, -0.006]
    'opp:reb+stl': 0.005,     // [+0.001, +0.009]
    'opp:reb+blk': 0.020,     // [+0.014, +0.024]
    'opp:ast+stl': -0.009,    // [-0.014, -0.005]
    'opp:ast+blk': -0.006,    // [-0.009, -0.002]
    'opp:3pm+blk': -0.008,    // [-0.012, -0.003]
    'opp:pra+pra': 0.007,     // [+0.002, +0.012]
    'opp:pra+stl': -0.007,    // [-0.011, -0.004]
    'opp:stl+stl': 0.007,     // [+0.001, +0.014]
    'opp:blk+blk': 0.010,     // [+0.004, +0.018]
  };
  const NBA_KIND = new Set(['pts', 'reb', 'ast', '3pm', 'pra', 'stl', 'blk', 'stk', 'dd', 'td', 'fb']);
  const NBA_WHY = { same: 'one night\'s minutes lift all his stats', mate: 'teammates share one ball', opp: 'one pace for both sides' };
  /** The measured rule for two NBA legs in one game: 'same:pts+reb' etc., or null (independent). */
  function sgpRuleNBA(a, b) {
    if (a.sp !== 'nba' || b.sp !== 'nba' || !a.g || a.g !== b.g || !NBA_KIND.has(a.m) || !NBA_KIND.has(b.m)) return null;
    const kind = a.i === b.i ? 'same' : a.t === b.t ? 'mate' : 'opp';
    for (const k of [`${kind}:${a.m}+${b.m}`, `${kind}:${b.m}+${a.m}`]) if (k in SGP_NBA) return k;
    return null;
  }
  const sgpRhoNBA = (a, b) => { const k = sgpRuleNBA(a, b); if (!k) return 0;
    let r = SGP_NBA[k];
    if (Array.isArray(r)) { const o = ['dd', 'td', 'fb'].includes(a.m) ? b : a, x = Math.min(2, Math.max(0, (0.75 - (side(o) > 0 ? o.p : 1 - o.p)) * 4)), i = Math.min(1, Math.floor(x)); r = r[i] + (r[i + 1] - r[i]) * (x - i); }
    return side(a) * side(b) * r; };
  /** What a set of one player's legs already guarantees: the least (Overs) or most (Unders) of each stat. 10+ points and 10+ rebounds are a
   *  double-double, parts add up to PRA, a three is three points, a first basket is a point. */
  function nbaBounds(legs) {
    const lo = { pts: 0, reb: 0, ast: 0, '3pm': 0, pra: 0, stl: 0, blk: 0, stk: 0, dd: 0, td: 0, fb: 0 }, hi = Object.fromEntries(Object.keys(lo).map(k => [k, Infinity]));
    for (const l of legs) {
      const L = nbaLine(l); if (L == null || !(l.m in lo)) continue;
      if (side(l) > 0) lo[l.m] = Math.max(lo[l.m], Math.floor(L) + 1); else hi[l.m] = Math.min(hi[l.m], Math.ceil(L) - 1);
    }
    lo.pts = Math.max(lo.pts, 3 * lo['3pm'], lo.fb ? 1 : 0); lo.pra = Math.max(lo.pra, lo.pts + lo.reb + lo.ast); lo.stk = Math.max(lo.stk, lo.stl + lo.blk);
    const tens = ['pts', 'reb', 'ast', 'stl', 'blk'].filter(k => lo[k] >= 10).length; if (tens >= 3) lo.td = 1; if (tens >= 2 || lo.td) lo.dd = 1;
    hi.pra = Math.min(hi.pra, hi.pts + hi.reb + hi.ast); hi.stk = Math.min(hi.stk, hi.stl + hi.blk); for (const k of ['pts', 'reb', 'ast']) hi[k] = Math.min(hi[k], hi.pra);
    for (const k of ['stl', 'blk']) hi[k] = Math.min(hi[k], hi.stk); hi['3pm'] = Math.min(hi['3pm'], Math.floor(hi.pts / 3)); if (hi.dd < 1) hi.td = 0;
    return { lo, hi };
  }
  const nbaLine = (l) => ['dd', 'td', 'fb'].includes(l.m) ? 0.5 : Number.isFinite(+l.L) && l.L != null ? +l.L : ((x) => Number.isFinite(x) ? x : null)(parseFloat(String(l.k).split('|')[2]));
  const nbaMan = (a, b) => a.i === b.i && a.g === b.g;
  /** The legs that still matter (one another leg settles adds nothing), or null when they can't all win. */
  function nbaCore(given) {
    for (const l of given) { const b = nbaBounds(given.filter(o => nbaMan(o, l))); if (Object.keys(b.lo).some(k => b.lo[k] > b.hi[k])) return null; }
    const core = [...given];
    for (const l of given) {
      const L = nbaLine(l), rest = core.filter(o => o !== l && nbaMan(o, l)); if (L == null || !rest.length) continue;
      const b = nbaBounds(rest); if (side(l) > 0 ? b.lo[l.m] > L : b.hi[l.m] < L) core.splice(core.indexOf(l), 1);
    }
    return core;
  }
  function priceNBA(given, naive) {
    // the league's 10/16/2026 memo: its partner books take no parlay of 2+ unders on one player (exchanges aren't partners)
    const unders = {}; for (const l of given) if (side(l) < 0) unders[l.i] = (unders[l.i] || 0) + 1;
    const banned = Object.values(unders).some(n => n >= 2);
    const ban = banned ? ['NBA partner books won\'t take 2+ unders on one player (league rule, 10/16/2026); the exchanges can'] : [];
    const cant = (note) => ({ p: 1e-6, corr: 'sgp', why: ['two legs can\'t both win'], notes: [note] });
    const fb = given.filter(l => l.m === 'fb'), two = fb.find(l => fb.some(o => o !== l && o.g && o.g === l.g && o.i !== l.i));
    if (two) return cant(`Two first baskets in one game can't both win. Take <b>${parEsc(two.n)}</b> or the other out.`);
    const legs = nbaCore(given);
    if (!legs) return cant('Two of one player\'s legs can\'t both win. Take one out.');
    if (given.length > 1 && window.SGP) {
      const res = legs.length > 1 ? SGP.price(legs, sgpRhoNBA) : { p: legs[0].p, pairs: [] };
      if (res.pairs.length || legs.length < given.length) {
        const why = [...new Set(res.pairs.map(q => { const k = sgpRuleNBA(legs[q.a], legs[q.b]); return k ? (q.rho > 0 ? '▲ ' : '▼ ') + (/^same:.*(dd|td)$/.test(k) ? 'the same stats make his double-double or triple-double' : /^same:.*fb$/.test(k) ? 'a first basket is a start on his points' : NBA_WHY[k.split(':')[0]]) : null; }).filter(Boolean))];
        if (legs.length < given.length) why.push('one leg already settles another');
        return { p: res.p, corr: 'sgp', why, notes: [sgpNote(why, res.p, naive), ...ban] };
      }
    }
    return { p: naive, corr: null, ...(ban.length ? { notes: ban } : {}) };
  }

  // ── Soccer ────────────────────────────────────────────────────────────────
  // Same-game correlations, measured: research/sgp_soccer.py, 336,000 player-games in 11,253 games across the eight leagues, the
  // shipped models' walk-forward if-he-plays prices as margins. [before the lineups, his role known]; 0 = measured independent.
  // One player's markets are nested: a goal is a shot on target, a shot on target is a shot. So a goal with 1+ shot is just the
  // goal, and only the pairs where neither settles the other carry a rho. Set by research/soccer_pairs_check.py (12/29) so that the
  // PRICE of a pair comes true: two men's prices are each a touch high together (one side's goals are shared), so rhos fitted on the
  // prices as given left goal and assist pairs landing 8 to 20% less often than the slip said. A pair type took the refit only where
  // it priced seasons it hadn't seen better.
  const SGP_SOC = { 'same|g|sh1.5': [0.503, 0.458], 'same|g|sh2.5': [0.451, 0.423], 'same|g|sh3.5': [0.395, 0.362], 'same|g|sh4.5': [0.363, 0.337], 'same|g|sot1.5': [0.66, 0.646], 'same|g|sot2.5': [0.594, 0.575], 'same|sot0.5|sh1.5': [0.714, 0.69], 'same|sot0.5|sh2.5': [0.659, 0.622], 'same|sot0.5|sh3.5': [0.601, 0.573], 'same|sot0.5|sh4.5': [0.572, 0.544], 'same|sot1.5|sh2.5': [0.775, 0.745], 'same|sot1.5|sh3.5': [0.687, 0.664], 'same|sot1.5|sh4.5': [0.655, 0.632], 'same|sot2.5|sh3.5': [0.76, 0.742], 'same|sot2.5|sh4.5': [0.719, 0.704], 'team|g|g': [-0.093, -0.087], 'opp|g|g': [-0.044, -0.052], 'team|g|sh': [-0.072, -0.074], 'opp|g|sh': [0.011, 0.013], 'team|g|sot': [0, 0], 'opp|g|sot': [0, 0], 'team|sh|sh': [0.031, 0.042], 'opp|sh|sh': [-0.024, -0.028], 'team|sh|sot': [0.01, 0.015], 'opp|sh|sot': [0, 0], 'team|sot|sot': [0.018, 0.013], 'opp|sot|sot': [0.025, 0.03], 'same|as|g': [0.032, 0], 'same|as|g2': [0, 0], 'same|as|gf': [-0.061, -0.106], 'same|as|sh1.5': [0.112, 0.077], 'same|as|sh2.5': [0.087, 0.055], 'same|as|sh3.5': [0.082, 0.046], 'same|as|sot0.5': [0.091, 0.054], 'same|as|sot1.5': [0.108, 0.059], 'same|g2|sh2.5': [0.645, 0.639], 'same|g2|sh3.5': [0.547, 0.515], 'same|g2|sh4.5': [0.448, 0.421], 'same|g2|sot2.5': [0.755, 0.745], 'same|gf|g2': [0.678, 0.625], 'same|gf|sh1.5': [0.467, 0.391], 'same|gf|sh2.5': [0.39, 0.308], 'same|gf|sh3.5': [0.313, 0.235], 'same|gf|sh4.5': [0.263, 0.185], 'same|gf|sot1.5': [0.575, 0.517], 'same|gf|sot2.5': [0.469, 0.398], 'team|as|as': [-0.061, -0.061], 'opp|as|as': [0, -0.03], 'team|as|g': [0.126, 0.143], 'opp|as|g': [-0.023, -0.055], 'team|as|g2': [0.19, 0.206], 'opp|as|g2': [0, 0], 'team|as|gf': [0.075, 0.104], 'opp|as|gf': [-0.078, -0.129], 'team|as|sh': [0, -0.012], 'opp|as|sh': [0, 0.016], 'team|as|sot': [0.071, 0.082], 'opp|as|sot': [0, 0], 'team|g2|g2': [-0.094, -0.079], 'opp|g2|g2': [0, 0], 'team|g2|g': [-0.082, -0.077], 'opp|g2|g': [0, 0], 'team|g2|gf': [-0.193, -0.18], 'opp|g2|gf': [-0.079, -0.092], 'team|g2|sh': [-0.033, -0.022], 'opp|g2|sh': [0, 0], 'team|g2|sot': [-0.02, 0], 'opp|g2|sot': [0.036, 0.049], 'team|gf|g': [-0.165, -0.157], 'opp|gf|g': [-0.112, -0.121], 'team|gf|sh': [-0.068, -0.052], 'opp|gf|sh': [0.03, 0.015], 'team|gf|sot': [-0.046, -0.049], 'opp|gf|sot': [0, 0], 'same|cd|g': [0.034, 0], 'same|cd|as': [0, -0.044], 'same|cd|sh1.5': [0.03, -0.034], 'same|cd|sh2.5': [0.038, -0.024], 'same|cd|sh3.5': [0.052, 0], 'same|cd|sot0.5': [0.041, 0], 'same|cd|sot1.5': [0.067, 0], 'team|cd|cd': [-0.023, -0.04], 'team|cd|as': [-0.031, -0.027], 'team|cd|g': [-0.029, -0.035], 'opp|cd|cd': [0.03, 0], 'opp|cd|as': [-0.036, -0.038], 'opp|cd|g': [-0.027, -0.033] };
  const SOC_KIND = { g1: 'g', g2: 'g2', g3: 'g3', gf: 'gf', ast: 'as', cd: 'cd', sh: 'sh', sot: 'sot' }, SOC_SEQ = ['cd', 'as', 'g2', 'gf', 'g', 'sh', 'sot'];
  // a hat trick reads 2+ goals' numbers (soccer_pairs_check.py --three: 80 to 700 landed per pair type and 2+'s fits them), but for his own
  // assist beside it: 12 landed where multiplying said 22, so halfway to that
  const SOC_AS3 = -0.08;
  const socKind = (l) => SOC_KIND[l.m] || null;
  const socWhy = (a, b) => { const K = [socKind(a), socKind(b)], as = K.includes('as'), goal = K.some(k => ['g', 'g2', 'g3', 'gf'].includes(k));
    if (K.includes('cd')) return a.i === b.i ? 'the longer he\'s on, the more of both' : K[0] === K[1] ? (a.t === b.t ? 'one side\'s cards spread around' : 'a heated game books both sides') : 'a card and a goal land together a touch less than their prices say';
    if (a.i === b.i) return as ? K.includes('g3') ? 'three of his own leave fewer to set up' : (K.includes('gf') ? 'if he scores first he didn\'t set it up' : 'a busy night in attack lifts both') : 'his shots are his goal chances';
    if (K[0] === 'gf' && K[1] === 'gf') return 'only one man scores first';
    if (K.includes('gf')) return a.t === b.t && as ? 'a goal comes with its assist' : 'only one goal is the first';
    return a.t !== b.t ? 'one side has the ball' : as && goal ? 'a goal comes with its assist' : as && K.includes('sot') ? 'his passes are their chances' : ['g', 'g2', 'g3'].includes(K[0]) && ['g', 'g2', 'g3'].includes(K[1]) ? 'teammates share the goals' : 'teammates share the ball'; };
  /** For one player: does an Over on a make b's Over certain? A goal is 1+ on target and 1+ shot, two are 2+ of each, three 3+, the first goal is a
   *  goal, 2+ on target is 2+ shots. */
  function socIn(a, b) {
    const ka = socKind(a), kb = socKind(b);
    if (a.i !== b.i || ka === kb || !ka || !kb) return false;
    if (ka === 'as' || kb === 'as' || ka === 'cd' || kb === 'cd') return false;
    if (ka === 'g') return (kb === 'sh' || kb === 'sot') && b.L === 0.5;
    if (ka === 'g3') return kb === 'g2' || kb === 'g' || (kb === 'sh' || kb === 'sot') && b.L <= 2.5;
    if (ka === 'gf' || ka === 'g2') return kb === 'g' || (kb === 'sh' || kb === 'sot') && b.L <= (ka === 'g2' ? 1.5 : 0.5);
    return ka === 'sot' && kb === 'sh' && b.L <= a.L;
  }
  const socRho = (a, b) => {
    if (a.sp !== 'soccer' || b.sp !== 'soccer' || !a.g || a.g !== b.g) return 0;
    let ka = socKind(a), kb = socKind(b); if (!ka || !kb) return 0;
    const sg = side(a) * side(b);
    if (socIn(a, b) || socIn(b, a)) return 0.98 * sg;
    const h3 = ka === 'g3' || kb === 'g3'; if (ka === 'g3') ka = 'g2'; if (kb === 'g3') kb = 'g2';
    if (a.i === b.i) {
      if (ka === kb) return 0;
      if (h3 && (ka === 'as' || kb === 'as')) return sg * SOC_AS3;
      const as = ['as', 'cd'].includes(ka) || ['as', 'cd'].includes(kb), nm = (l, k) => k !== 'sh' && k !== 'sot' ? k : k + (as ? k === 'sh' ? Math.min(3.5, Math.max(1.5, l.L)) : Math.min(1.5, l.L) : h3 && k === 'sh' ? 2.5 : Math.min(l.L, k === 'sh' ? 4.5 : 2.5)), x = nm(a, ka), y = nm(b, kb);
      const r = SGP_SOC[`same|${x}|${y}`] || SGP_SOC[`same|${y}|${x}`];
      return r ? sg * r[a.xi && b.xi ? 1 : 0] : 0;
    }
    if (ka === 'gf' && kb === 'gf') return -0.98 * sg;                   // one first goal a game
    const [x, y] = SOC_SEQ.filter(k => k === ka || k === kb).concat(ka === kb ? [ka] : []);
    const r = SGP_SOC[`${a.t === b.t ? 'team' : 'opp'}|${x}|${y}`]; return r ? sg * r[a.xi && b.xi ? 1 : 0] : 0;
  };
  function priceSoccer(legs, naive) {
    if (legs.length < 2 || !window.SGP) return { p: naive, corr: null };
    const f1 = legs.filter(l => l.m === 'gf' && side(l) > 0), f2 = f1.find((a, i) => f1.some((b, j) => j < i && a.g === b.g && a.i !== b.i));
    if (f2) return { p: 1e-6, corr: 'sgp', why: ['two legs can\'t both win'], notes: [`Two first goalscorers in one game can't both win. Take <b>${parEsc(f2.n)}</b> or the other out.`] };
    // his goal with his Under 0.5 shots: they can't both land
    for (const a of legs) for (const b of legs) if (side(a) > 0 && side(b) < 0 && socIn(a, b))
      return { p: 1e-6, corr: 'sgp', why: ['two legs can\'t both win'], notes: [`<b>${parEsc(a.n)}</b>: ${parEsc(a.s)} and ${parEsc(b.s)} can't both win. Take one out.`] };
    // a leg another one settles adds nothing: 1+ shot beside his goal, or No goal beside Under 0.5 on target
    const core = legs.filter(l => !legs.some(o => o !== l && (side(l) > 0 && side(o) > 0 ? socIn(o, l) : side(l) < 0 && side(o) < 0 && socIn(l, o))));
    const res = SGP.price(core, socRho), why2 = (q) => socWhy(core[q.a], core[q.b]);
    const shared = legs.some((a, i) => legs.some((b, j) => j > i && a.g && a.g === b.g));
    if (!res.pairs.length && core.length === legs.length) return shared ? { p: naive, corr: 'indep', notes: ['Same-game legs, but measured independent over thousands of games: multiplying them is the fair same-game price.'] } : { p: naive, corr: null };
    const why = [...new Set(res.pairs.map(q => (q.rho > 0 ? '▲ ' : '▼ ') + why2(q)))];
    if (core.length < legs.length) why.push('one leg already settles another');
    return { p: res.p, corr: 'sgp', why, notes: [sgpNote(why, res.p, naive)] };
  }

  const sgpNote = (why, p, naive) => `Priced as a same-game parlay with measured correlations, not by multiplying: ${why.join('; ')}. Straight multiplication says <b>${am(naive)}</b>; this slip hits <b>${moreLess(p, naive)}</b> often than that.`;
  const RULES = { mlb: priceMLB, nfl: priceNFL, nhl: priceNHL, nba: priceNBA, soccer: priceSoccer };

  /**
   * The slip's fair price. Each sport prices its own legs with its measured
   * rules; sports multiply. Returns the overall p and naive product, `corr`
   * ('sgp' when anything was correlation-priced, 'indep' when same-game legs
   * were measured independent, else null), the notes to print, and the
   * same-game groups / same-player markets that were multiplied blind.
   */
  function parPrice(given) {
    const legs = given ? given.map(parLeg) : PARLAY.legs;
    const naive = legs.reduce((a, l) => a * l.p, 1);
    const bySport = {};
    for (const l of legs) (bySport[l.sp] ??= []).push(l);
    const mixed = Object.keys(bySport).length > 1;
    let p = 1, corr = null;
    const notes = [], shared = [], samePlayer = [], why = [];
    for (const [sp, sl] of Object.entries(bySport)) {
      const sn = sl.reduce((a, l) => a * l.p, 1);
      const r = (sl.length > 1 && RULES[sp]) ? RULES[sp](sl, sn) : { p: sn, corr: null };
      p *= r.p;
      if (r.corr && r.corr !== 'indep') corr = 'sgp'; else if (r.corr === 'indep' && !corr) corr = 'indep';
      why.push(...(r.why || []));
      for (const n of r.notes || []) notes.push(mixed ? `<b>${PAR_SPORT_LBL[sp] || sp.toUpperCase()}:</b> ${n}` : n);
      if (!r.corr) {
        // multiplied blind: say so for same-game legs and for two markets on one player
        const games = {}, who = {};
        for (const l of sl) { if (l.g) (games[l.g] ??= []).push(l); if (l.i) (who[l.i] ??= []).push(l); }
        shared.push(...Object.values(games).filter(v => v.length > 1));
        samePlayer.push(...Object.values(who).filter(v => v.length > 1).map(v => v[0].n));
      }
    }
    return { p: Math.min(0.999, legs.length ? p : 0), naive, corr, why, notes, shared, samePlayer };
  }

  // ── The slip ──────────────────────────────────────────────────────────────
  function parMode(on) {
    PARLAY.on = on;
    if (!on) PARLAY.open = false;
    document.body.classList.toggle('par-mode', on);
    parRender(); parPaint(); parSave();
  }
  function parToggleOpen(e) {
    if (e && e.target.closest('.par-x, .par-mode-btn')) return;
    PARLAY.open = !PARLAY.open;
    document.getElementById('par-slip').classList.toggle('open', PARLAY.open);
    parRender(); parSave();
  }
  function parToggleLeg(leg) {
    leg = parLeg(leg);
    const i = PARLAY.legs.findIndex(l => l.k === leg.k);
    if (i >= 0) PARLAY.legs.splice(i, 1);
    else {
      if (HOST[leg.sp]?.decorate) leg = HOST[leg.sp].decorate(leg) || leg;
      leg = parStamp(leg);
      // Two lines in one player's market are not a parlay: over 7.5 and under
      // 7.5 can never both land, and over 7.5 with over 8.5 is one bet priced
      // twice. A new selection replaces the old one, like any bet slip.
      const clash = PARLAY.legs.findIndex(l => l.i && l.sp === leg.sp && l.i === leg.i && l.m === leg.m);
      if (clash >= 0) PARLAY.legs.splice(clash, 1);
      PARLAY.legs.push(leg);
      HOST[leg.sp]?.onAdd?.(leg);
    }
    // Opening the slip on the first leg shows the boost controls exist, but on
    // a phone the expanded sheet covers the board you are picking from — so
    // there it stays collapsed and the header carries the price.
    if (PARLAY.legs.length === 1 && i < 0 && window.innerWidth > 600) PARLAY.open = true;
    document.getElementById('par-slip').classList.toggle('open', PARLAY.open);
    PARLAY.book = '';   // a typed price was for the old legs
    parRender(); parPaint(); parSave();
  }
  function parRemove(k) { PARLAY.legs = PARLAY.legs.filter(l => l.k !== k); PARLAY.book = ''; parRender(); parPaint(); parSave(); }
  function parClear() { PARLAY.legs = []; PARLAY.book = ''; parRender(); parPaint(); parSave(); }
  function parSetBoost(v) { PARLAY.boost = +v || 0; PARLAY.boostTxt = null; parRender(); parSave(); }
  // what's typed stays in the box: "5" on the way to "50" (a preset) mustn't light the chip and empty it
  // (a text box, not a number one, so the focus keeper in /app.js can put the caret back where it was)
  function parCustomBoost(el) { PARLAY.boostTxt = el.value.replace(/[^\d.]/g, ''); PARLAY.boost = Math.max(0, Math.min(10, (parseFloat(PARLAY.boostTxt) || 0) / 100)); parRender(); parSave(); }
  function parBook(el) { PARLAY.book = el.value; parRenderEv(); }

  /** Mark selected rows, and show the button only where there is something to pick. */
  function parPaint() {
    const keys = new Set(PARLAY.legs.map(l => l.k));
    for (const el of document.querySelectorAll('[data-leg]')) {
      let k = el._plk;
      if (k === undefined) { try { k = JSON.parse(el.dataset.leg).k; } catch (e) { k = null; } el._plk = k; }
      el.classList.toggle('par-pick', keys.has(k));
    }
    // Panels are hidden, not destroyed, so "anything to pick here" has to mean
    // the visible one — otherwise the button follows you onto boards that price nothing.
    document.body.classList.toggle('par-has', !!document.querySelector('.panel.visible [data-leg]'));
  }
  function parRenderEv() {
    const out = document.getElementById('par-ev-out'); if (!out) return;
    const { p } = parPrice(), d = parAmDec(PARLAY.book);
    if (!d || !(p > 0) || !PARLAY.legs.length) { out.textContent = ''; out.className = 'par-ev-out'; return; }
    const boosted = 1 + (d - 1) * (1 + PARLAY.boost);
    // EV against our fair; with market odds (the local odds build) also against the blend and the market's
    const f = window.RonLive?.slipFairs?.(PARLAY.legs, p);
    const evs = f ? [['Ron', p], ['Blend', f.blend], ['Mkt', f.mkt]].filter(([, q]) => q > 0) : [['', p]];
    const pc = (q) => { const e = q * boosted - 1; return `<b class="${e >= 0 ? 'good' : 'bad'}">${e >= 0 ? '+' : '−'}${Math.abs(e * 100).toFixed(1)}%</b>`; };
    out.innerHTML = `${PARLAY.boost ? `Boosted to ${parDecAm(boosted)} · ` : ''}EV ${evs.map(([l, q]) => `${l ? l + ' ' : ''}${pc(q)}`).join(' · ')}`;
    out.className = 'par-ev-out';
  }
  // the slip as text for Ron's odds-viewer bet tracker (its "Import from Ron's Tools")
  function parCopyTracker(btn) {
    const { p, corr } = parPrice();
    if (PARLAY.legs.length && window.RonTracker) RonTracker.copy(PARLAY.legs.map(parStamp), p, { corr, book: PARLAY.book, boost: PARLAY.boost, mkt: window.RonLive?.slipMkt?.(PARLAY.legs) ?? null,
      extra: window.RonLive?.slipTrackCopy?.(PARLAY.legs, p) || null,
      bookName: window.RonLive?.slipPick?.()?.name || '', bookPrice: window.RonLive?.slipPick?.()?.price || '' }, btn);
  }
  // For a page's start hook: a team's next game in [{ start, away, home, done }]: the
  // earliest not final that started under 6h ago (a leg added live keeps its game)
  function nextStart(games, team) {
    const now = Date.now();
    const g = (games || []).filter(x => !x.done && (x.away === team || x.home === team) && Date.parse(x.start) > now - 6 * 3600e3)
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];
    return g ? new Date(g.start).toISOString() : null;
  }
  // the leg's game start, from its sport's page (a leg restored from storage gets it here too)
  function parStamp(leg) {
    if (leg.st || !leg.t) return leg;
    let st = null; try { st = HOST[leg.sp]?.start?.(leg.t) || null; } catch (e) {}
    return st ? { ...leg, st } : leg;
  }

  // Gambly line-shops a slip, SGPs included, from a chat prompt; its site takes the
  // prompt in the URL (gambly.com/chat?q= pre-fills the chat box). A link, not an API:
  // it opens in your browser and you press Enter there.
  function parGamblyURL() {
    const legs = PARLAY.legs, games = [...new Set(legs.map(l => String(l.g || '').replace('@', ' @ ')).filter(Boolean))];
    const sport = [...new Set(legs.map(l => String(l.sp || '').toUpperCase()).filter(Boolean))].join('/');
    const sgp = new Set(legs.map(l => l.g)).size < legs.length;
    const leg = (l) => `${l.n}${l.s ? ' ' + l.s : ''}${l.t ? ` (${l.t})` : ''}`;
    const q = legs.length === 1
      ? `Find me the best price for ${leg(legs[0])}${games.length ? ` (${sport ? sport + ' ' : ''}${games[0]})` : ''}`
      : `Build me a betslip${sgp ? ' (same game parlay)' : ''} and find the best price: ${legs.map(leg).join(' + ')}${games.length ? ` (${sport ? sport + ' ' : ''}${games.join(', ')})` : ''}`;
    return 'https://gambly.com/chat?q=' + encodeURIComponent(q);
  }

  function parRender() {
    const slip = document.getElementById('par-slip'); if (!slip) return;
    slip.classList.toggle('open', PARLAY.open);
    document.body.classList.toggle('par-legs', PARLAY.legs.length > 0);
    document.getElementById('par-mode-btn')?.classList.toggle('on', PARLAY.on);
    const legs = PARLAY.legs, { p, naive, notes, shared, samePlayer } = parPrice();
    const hn = document.getElementById('par-head-n'), ho = document.getElementById('par-head-od');
    hn.innerHTML = legs.length
      ? `${legs.length} leg${legs.length === 1 ? '' : 's'} <span>· ${PARLAY.on ? (window.RonLive ? "Ron's fair" : 'fair') : 'selection off'}</span>`
      : 'Parlay mode <span>· tick picks to add</span>';
    ho.className = 'par-head-od' + (legs.length ? '' : ' par-none');
    ho.textContent = legs.length ? Odds.both(p) : '0 legs';
    const body = document.getElementById('par-body');
    if (!legs.length) {
      body.innerHTML = `<div class="par-empty">Tap any priced row to add it.<br>One slip for the whole site: legs from every tool and every sport combine here.</div>`;
      return;
    }
    const mixed = new Set(legs.map(l => l.sp)).size > 1;
    const boostPct = Math.round(PARLAY.boost * 100);
    const typed = PARLAY.boostTxt != null && PARLAY.boostTxt !== '';
    const custom = typed || !PAR_BOOSTS.includes(PARLAY.boost);
    // With a boost, the worst book price that still beats fair: boosts lift
    // profit, not stake, so 1 + (d-1)(1+b) >= 1/p solves to this.
    const need = 1 + (1 / p - 1) / (1 + PARLAY.boost);
    body.innerHTML =
      `<div class="par-legs-hd"><span class="par-lbl2">${legs.length} leg${legs.length === 1 ? '' : 's'}</span><button class="par-clear" onclick="parClear()" title="Remove every leg"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg> Clear all</button></div>`
      + legs.map(l => `<div class="par-leg">
        <span class="par-leg-nm">${mixed ? `<span class="par-sp">${PAR_SPORT_LBL[l.sp] || ''}</span>` : ''}${parEsc(l.n)}</span>
        <span class="par-leg-sel">${parEsc(l.s)}${l.t ? ` · ${parEsc(l.t)}` : ''}</span>
        <span class="par-leg-od">${Odds.inline(l.p)}</span>
        <button class="par-leg-x" onclick="parRemove('${l.k.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;')}')" aria-label="Remove">×</button>
        ${window.RonLive ? RonLive.legHtml(l) : ''}
      </div>`).join('')
      + `<p class="par-fair">${window.RonLive ? "Ron's fair" : 'Fair'} <b>${am(p)}</b> · ${(p * 100).toFixed(p < 0.1 ? 2 : 1)}% · ${PARLAY.boost
        ? `with the ${boostPct}% boost, longer than <b>${parDecAm(need)}</b> beats it`
        : `longer than <b>${am(p)}</b> beats it`}</p>
      <div class="par-boost"><span class="par-lbl2">Boost</span>
        ${PAR_BOOSTS.map(b => `<button class="par-chip${!custom && PARLAY.boost === b ? ' on' : ''}" onclick="parSetBoost(${b})">${b ? Math.round(b * 100) + '%' : 'None'}</button>`).join('')}
        <span class="par-chip${custom ? ' on' : ''}"><input type="text" id="par-boost" inputmode="decimal" maxlength="5" placeholder="custom" value="${typed ? parEsc(PARLAY.boostTxt) : custom ? boostPct : ''}" oninput="parCustomBoost(this)">%</span>
      </div>
      ${window.RonLive ? RonLive.slipHtml(legs, p) : ''}
      ${notes.map(n => `<p class="par-note">${n}</p>`).join('')}
      ${samePlayer.length ? `<p class="par-note par-warn">Two markets on ${samePlayer.map(parEsc).join(' and ')}: one player's lines move together, so multiplying them overstates the price.</p>` : ''}
      ${shared.length ? `<p class="par-note par-warn">${shared.map(v => `${v.length} legs in ${parEsc(v[0].g)}`).join(', ')}: we haven't measured how these same-game legs move together, so this is a multiplied estimate, not a fair same-game price.</p>` : ''}
      <div class="par-ev">
        <label for="par-book">${window.RonLive ? 'Book quotes different (SGP, boost)?' : "Your book's price"}</label>
        <input type="text" id="par-book" inputmode="text" placeholder="${Odds.txt(parEsc(window.RonLive?.slipPick?.()?.price || '+1400'))}" value="${parEsc(PARLAY.book)}" oninput="parBook(this)">
        <span class="par-ev-out" id="par-ev-out"></span>
      </div>
      <div class="par-outs">
        <a class="par-copy par-gambly" href="${parEsc(parGamblyURL())}" target="_blank" rel="noopener" title="Opens Gambly with this slip typed in: press Enter there and it finds the best price, SGPs included"><img src="https://www.google.com/s2/favicons?domain=gambly.com&amp;sz=64" alt="" width="14" height="14" onerror="this.remove()">Shop on Gambly ↗</a>
        ${window.RonBets ? `<button class="par-copy" onclick="RonBets.trackSlip()" title="Save this bet in your tracker (Ron's Plays → Tracker), in this browser only">Track</button>
        <button class="par-copy" onclick="parCopyTracker(this)" title="Copies this slip as text">Copy slip</button>` : `<button class="par-copy" onclick="parCopyTracker(this)" title="Copies this slip as text for the odds-viewer tracker's Import">Copy for tracker</button>`}
      </div>`;
    parRenderEv();
    // on Ron's machine with the odds server (odds-live.js): fetch every book's price for new legs
    window.RonLive?.legsChanged();
  }

  // ── Markup + styles, injected once ────────────────────────────────────────
  const BOLT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L4.5 13.5H11l-1 8.5 8.5-11.5H12l1-8.5z"/></svg>';
  const MARKUP = `<button class="par-fab" id="par-fab" onclick="parMode(true)" aria-label="Build a parlay">${BOLT} Parlay</button>
<div class="par-slip" id="par-slip">
  <div class="par-head" onclick="parToggleOpen(event)">
    <button class="par-mode-btn" id="par-mode-btn" onclick="parMode(!PARLAY.on)" aria-label="Select picks" title="Tick a row's box to add it">${BOLT}</button>
    <span class="par-head-n" id="par-head-n">Parlay mode <span>· tap picks to add</span></span>
    <span class="par-head-od par-none" id="par-head-od">0 legs</span>
    <svg class="par-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg>
    <button class="par-x" onclick="parMode(false)" aria-label="Exit parlay mode">×</button>
  </div>
  <div class="par-body" id="par-body"></div>
</div>`;
  // Every app defines the same theme tokens (--accent, --surface0/1/2,
  // --border/2, --dim, --muted, --text, --text-strong, --good, --bad, --ok,
  // --font-b/d/m, --nav-bottom/-h/-side), so one stylesheet fits all four.
  const CSS = `
  .par-fab { position: fixed; right: 1rem; bottom: 1.15rem; z-index: 225; display: none; align-items: center; gap: 0.4rem; font-family: var(--font-d); font-size: 0.82rem; font-weight: 700; letter-spacing: 0.03em; color: #04210f; background: var(--accent); border: none; border-radius: 999px; padding: 0.6rem 1rem 0.6rem 0.85rem; cursor: pointer; box-shadow: 0 8px 26px rgba(0,0,0,0.45); transition: transform 0.12s ease, filter 0.15s; }
  .par-fab:hover { transform: translateY(-1px); filter: brightness(1.06); }
  .par-fab svg { width: 16px; height: 16px; }
  body.par-has .par-fab { display: inline-flex; }
  body.par-mode .par-fab, body.par-legs .par-fab { display: none; }
  .lb-toolbar .par-side-toggle { margin-left: auto; }
  body.par-mode [data-leg] { position: relative; cursor: pointer; }
  body.par-mode div[data-leg], body.par-mode a[data-leg] { padding-left: 2.15rem; }
  body.par-mode tr[data-leg] td:first-child { position: relative; padding-left: 1.9rem; }
  body.par-mode [data-leg]::after,
  body.par-mode tr[data-leg] td:first-child::after { content: ''; position: absolute; left: 0.62rem; top: 50%; transform: translateY(-50%); width: 17px; height: 17px; border-radius: 6px; border: 1.5px solid var(--border2); background: var(--surface0); box-sizing: border-box; pointer-events: none; transition: background 0.12s, border-color 0.12s; }
  body.par-mode tr[data-leg]::after { content: none; }
  body.par-mode [data-leg].par-pick::after,
  body.par-mode tr[data-leg].par-pick td:first-child::after { border-color: var(--accent); background: var(--accent) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2304210f' stroke-width='3.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 12.5l5.5 5.5L20 6.5'/%3E%3C/svg%3E") center / 11px no-repeat; }
  body.par-mode div[data-leg].par-pick { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
  body.par-mode tr[data-leg].par-pick td { background: color-mix(in srgb, var(--accent) 9%, transparent); }
  .par-slip { position: fixed; left: 50%; transform: translateX(-50%); bottom: 1rem; z-index: 232; width: min(440px, calc(100vw - 1.5rem)); background: var(--surface1); border: 1px solid var(--border2); border-radius: 18px; box-shadow: 0 14px 44px rgba(0,0,0,0.55); display: none; overflow: hidden; }
  body.par-mode .par-slip, body.par-legs .par-slip { display: block; }
  .par-head { display: flex; align-items: center; gap: 0.6rem; padding: 0.62rem 0.7rem 0.62rem 0.85rem; cursor: pointer; }
  .par-mode-btn { flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 999px; border: 1px solid var(--border2); background: var(--surface0); color: var(--dim); cursor: pointer; padding: 0; transition: background 0.14s, color 0.14s, border-color 0.14s; }
  .par-mode-btn svg { width: 14px; height: 14px; }
  .par-mode-btn.on { background: var(--accent); border-color: var(--accent); color: #04210f; }
  body.par-legs:not(.par-mode) .par-mode-btn { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 55%, transparent); }
  .par-head-n { font-family: var(--font-d); font-size: 0.83rem; font-weight: 700; color: var(--text-strong); }
  .par-head-n span { color: var(--dim); font-weight: 600; }
  .par-head-od { margin-left: auto; font-family: var(--font-d); font-size: 1.12rem; font-weight: 700; color: var(--accent); }
  .par-head-od.par-none { color: var(--dim); font-size: 0.78rem; font-weight: 600; font-family: var(--font-b); }
  .par-x { background: none; border: none; color: var(--dim); font-size: 1.25rem; line-height: 1; padding: 0 0.15rem; cursor: pointer; }
  .par-x:hover { color: var(--text); }
  .par-caret { color: var(--dim); transition: transform 0.18s ease; width: 14px; height: 14px; }
  .par-slip.open .par-caret { transform: rotate(180deg); }
  .par-body { display: none; border-top: 1px solid var(--border); padding: 0.6rem 0.85rem 0.8rem; max-height: min(58vh, 460px); overflow-y: auto; -webkit-overflow-scrolling: touch; }
  .par-slip.open .par-body { display: block; }
  .par-leg { display: flex; align-items: center; gap: 0.5rem; padding: 0.36rem 0; border-bottom: 1px solid var(--border); font-size: 0.766rem; }
  .par-leg:last-of-type { border-bottom: none; }
  .par-leg-nm { font-weight: 700; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .par-sp { font-family: var(--font-m); font-size: 0.6rem; font-weight: 700; letter-spacing: 0.06em; color: var(--dim); background: var(--surface0); border: 1px solid var(--border2); border-radius: 4px; padding: 0.05rem 0.26rem; margin-right: 0.35rem; }
  .par-leg-sel { color: var(--dim); font-size: 0.692rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1 1 0; min-width: 0; }
  .par-leg-od { font-family: var(--font-d); font-weight: 700; color: var(--muted); margin-left: auto; }
  .par-leg-x { background: none; border: none; color: var(--dim); cursor: pointer; font-size: 1rem; line-height: 1; padding: 0 0.1rem; }
  .par-leg-x:hover { color: var(--bad); }
  .par-empty { color: var(--dim); font-size: 0.766rem; text-align: center; padding: 0.8rem 0.4rem; line-height: 1.5; }
  .par-lbl2 { font-family: var(--font-d); font-size: 0.642rem; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: var(--dim); margin: 0.75rem 0 0.35rem; }
  .par-chips { display: flex; flex-wrap: wrap; gap: 0.32rem; }
  .par-chip { background: var(--surface0); border: 1px solid var(--border2); color: var(--muted); font-family: var(--font-b); font-size: 0.723rem; font-weight: 700; padding: 0.26rem 0.6rem; border-radius: 999px; cursor: pointer; transition: background 0.12s, color 0.12s, border-color 0.12s; }
  .par-chip:hover { color: var(--text); border-color: var(--dim); }
  .par-chip.on { background: color-mix(in srgb, var(--accent) 14%, transparent); border-color: var(--accent); color: var(--accent); }
  .par-chip input { width: 2.6rem; background: none; border: none; color: inherit; font: inherit; text-align: right; outline: none; padding: 0; -moz-appearance: textfield; }
  .par-chip input::-webkit-outer-spin-button, .par-chip input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
  .par-fair { margin: 0.6rem 0 0; font-size: 0.74rem; color: var(--muted); }
  .par-fair b { color: var(--text-strong); font-family: var(--font-d); }
  .par-boost { display: flex; flex-wrap: wrap; align-items: center; gap: 0.3rem; margin-top: 0.45rem; }
  .par-boost .par-lbl2 { margin: 0 0.2rem 0 0; }
  .par-boost .par-chip { padding: 0.2rem 0.5rem; }
  .par-boost .par-chip input { width: 2.7rem; }
  .par-note { font-size: 0.692rem; color: var(--dim); line-height: 1.5; margin-top: 0.55rem; }
  .par-note b { color: var(--muted); }
  .par-warn { color: var(--ok); }
  .par-ev { display: flex; align-items: center; gap: 0.45rem; margin-top: 0.6rem; font-size: 0.723rem; color: var(--dim); flex-wrap: wrap; }
  .par-ev input { width: 5.2rem; background: var(--surface0); border: 1px solid var(--border2); border-radius: 8px; color: var(--text); font-family: var(--font-d); font-size: 0.8rem; font-weight: 700; padding: 0.3rem 0.45rem; outline: none; }
  .par-ev input:focus { border-color: var(--accent); }
  .par-ev-out { font-family: var(--font-d); font-weight: 700; }
  .par-ev-out.good { color: var(--good); }
  .par-ev-out b.good { color: var(--good); } .par-ev-out b.bad { color: var(--bad); }
  .par-ev-out.bad { color: var(--bad); }
  .par-legs-hd { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; margin-bottom: 0.1rem; }
  .par-legs-hd .par-lbl2 { margin: 0; }
  .par-clear { display: inline-flex; align-items: center; gap: 0.25rem; background: none; border: 1px solid transparent; border-radius: 999px; color: var(--bad); font-family: var(--font-b); font-size: 0.667rem; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; cursor: pointer; padding: 0.14rem 0.45rem; transition: background 0.14s, border-color 0.14s; }
  .par-clear:hover { background: color-mix(in srgb, var(--bad) 13%, transparent); border-color: color-mix(in srgb, var(--bad) 45%, transparent); }
  .par-clear svg { width: 11px; height: 11px; }
  .par-add { display: inline-flex; align-items: center; gap: 0.4rem; background: var(--surface1); border: 1px solid var(--border2); color: var(--muted); font-family: var(--font-b); font-size: 0.754rem; font-weight: 700; padding: 0.38rem 0.8rem; border-radius: 999px; cursor: pointer; transition: background 0.12s, color 0.12s, border-color 0.12s; }
  .par-add:hover { color: var(--text); border-color: var(--dim); }
  .par-add2 { display: inline-flex; flex-wrap: wrap; justify-content: center; gap: 0.4rem; }
  .par-add.on { background: color-mix(in srgb, var(--accent) 14%, transparent); border-color: var(--accent); color: var(--accent); }
  @media (max-width: 600px) {
    body.par-mode div[data-leg] { padding-left: 1.75rem; }
    body.par-mode [data-leg]::after { left: 0.4rem; width: 15px; height: 15px; }
    .par-slip { bottom: calc(var(--nav-bottom) + var(--nav-h) + 0.5rem); left: var(--nav-side); right: var(--nav-side); transform: none; width: auto; }
    .par-fab { bottom: calc(var(--nav-bottom) + var(--nav-h) + 0.6rem); right: var(--nav-side); }
    .par-body { max-height: 60vh; }
  }
  .par-copy { display: block; width: 100%; margin: 0.55rem 0 0.2rem; padding: 0.42rem; border-radius: 8px; cursor: pointer; font: 600 0.74rem inherit; background: transparent; color: var(--muted); border: 1px dashed var(--border2); }
  .par-copy:hover { color: var(--accent); border-color: var(--accent); }
  .par-outs { display: flex; gap: 0.4rem; }
  .par-outs .par-copy { flex: 1; text-align: center; text-decoration: none; }
  .par-gambly { display: inline-flex !important; align-items: center; justify-content: center; gap: 0.35rem; }
  .par-gambly img { border-radius: 3px; }
`;
  if (!document.getElementById('par-css')) document.head.insertAdjacentHTML('beforeend', `<style id="par-css">${CSS}</style>`);

  // Did this click land on a leg's checkbox? It's drawn in the row's left gutter (a ::after, which a click can't target),
  // so the gutter is the box. A leg with nothing of its own to open, or one drawn with no box (Schedule's box-score
  // cells), is its own tap target, so any click there counts.
  function parOnBox(e, el) {
    const act = e.target.closest('[onclick],a[href],button');
    if (!act || !el.contains(act)) return true;
    const cell = el.tagName === 'TR' ? el.cells[0] : el, css = getComputedStyle(cell);
    if (getComputedStyle(cell, '::after').display === 'none') return true;
    return e.clientX - cell.getBoundingClientRect().left <= Math.max(30, parseFloat(css.paddingLeft) || 0);
  }

  function parInit() {
    if (!document.getElementById('par-slip')) document.body.insertAdjacentHTML('beforeend', MARKUP);
    parLoad();
    document.body.classList.toggle('par-mode', PARLAY.on);
    // Capture phase: a click on the box has to die before it reaches the row's
    // own onclick, which would open a card on top of the board.
    document.addEventListener('click', (e) => {
      if (!PARLAY.on) return;
      const el = e.target.closest?.('[data-leg]');
      if (!el || !parOnBox(e, el)) return;
      e.preventDefault(); e.stopPropagation();
      let leg; try { leg = JSON.parse(el.dataset.leg); } catch (err) { return; }
      if (leg && leg.k && leg.p > 0) parToggleLeg(leg);
    }, true);
    // Boards re-render on every filter, search and tab change, so rather than
    // teach each one to repaint, watch the tree they all write into.
    let raf = 0;
    new MutationObserver(() => {
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; parPaint(); });
    }).observe(document.querySelector('.wrap') || document.body, { childList: true, subtree: true });
    // another tab changed the slip: follow it
    window.addEventListener('storage', (e) => { if (e.key === PAR_KEY) { parLoad(); parRender(); parPaint(); } });
    parRender(); parPaint();
  }

  window.RonParlay = { provide, nextStart, price: parPrice, priceLegs: (legs) => parPrice(legs), rho: { mlb: sgpRhoMLB, nfl: sgpRhoNFL, nhl: sgpRhoNHL }, goalGroupMult, stackMult };
  Object.assign(window, {
    PARLAY, PAR_SPORT, parLeg, parAttr, parGame, parSideGet, parSideSet, parSideLeg, parSideTag, parSideRow, parSideRows, parSideBoth, parSideLine, parSidePrice, parSideToggleHtml, parAddPair, setParSide, parEsc, parDecAm, parAmDec, parSave, parPrice,
    parMode, parToggleOpen, parToggleLeg, parRemove, parClear, parSetBoost, parCustomBoost, parBook,
    parPaint, parRender, parRenderEv, parCopyTracker,
    // older names the apps' own tools still call
    sgpRhoMLB, goalGroupMult, stackMult,
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', parInit);
  else parInit();
})();
