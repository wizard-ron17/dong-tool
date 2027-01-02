// Ron's Dong Tool: every board the MLB engine prices (hits, singles, doubles, triples, total bases, runs, RBIs, H+R+RBI, steals, strikeouts and
// walks for hitters and starters, a starter's outs, hits allowed and earned runs), the one player card they share, and their Results.
// No modelling here: mlb/engine.json (scripts/build-mlb-engine.js) carries the chance of 1+, 2+, 3+ ... for every man and market, and this page
// prints it. mlb/engine-record.json (scripts/mlb-record.js) is the record. The homer is not here: its price is still the Picks boards' own.
//   MlbBoards.row(pid, kind)    tonight's row for one man, or null       MlbBoards.top(kind, n)   the first n of a board
//   MlbBoards.open(kind, pid)   his card                                 MlbBoards.render(nav)    draws a board into #<nav>-content
(function () {
  // kind: what it is, the array in engine.json, hitter or starter, the slip's leg kind, one unit / many
  const K = {
    h: { a: 'h', one: 'hit', many: 'hits', name: 'Hits' }, s1: { a: 's1', one: 'single', many: 'singles', name: 'Singles' }, d2: { a: 'd2', one: 'double', many: 'doubles', name: 'Doubles' },
    d3: { a: 'd3', one: 'triple', many: 'triples', name: 'Triples', yes: 1 }, tb: { a: 'tb', one: 'total base', many: 'total bases', name: 'Total bases', tab: 'Bases' },
    r: { a: 'r', one: 'run', many: 'runs', name: 'Runs' }, rbi: { a: 'rbi', one: 'RBI', many: 'RBIs', name: 'RBIs' }, hrr: { a: 'hrr', one: 'H+R+RBI', many: 'hits + runs + RBIs', name: 'H+R+RBI' },
    bk: { a: 'k', one: 'strikeout', many: 'strikeouts', name: 'Strikeouts', tab: 'Ks', m: 'bK' }, bbb: { a: 'bb', one: 'walk', many: 'walks', name: 'Walks', m: 'bBB' }, sb: { a: 'sb', one: 'steal', many: 'steals', name: 'Steals', yes: 1 },
    pk: { a: 'k', arm: 1, one: 'strikeout', many: 'strikeouts', name: 'Strikeouts', m: 'pK' }, outs: { a: 'outs', arm: 1, one: 'out', many: 'outs', name: 'Outs' }, ph: { a: 'h', arm: 1, one: 'hit allowed', many: 'hits allowed', name: 'Hits allowed', tab: 'Hits' },
    pbb: { a: 'bb', arm: 1, one: 'walk', many: 'walks', name: 'Walks', m: 'pBB' }, er: { a: 'er', arm: 1, one: 'earned run', many: 'earned runs', name: 'Earned runs' },
  };
  const BATS = Object.keys(K).filter(k => !K[k].arm), ARMS = Object.keys(K).filter(k => K[k].arm);
  // tool: its markets in order, [kind, button, address]
  const NAV = {
    hits: { title: 'Hits', tabs: [['h', 'Hits', ''], ['s1', 'Singles', 'singles'], ['d2', 'Doubles', 'doubles'], ['d3', 'Triples', 'triples']] },
    bases: { title: 'Total Bases', tabs: [['tb', 'Total bases', '']] },
    runs: { title: 'Runs & RBIs', tabs: [['r', 'Runs', ''], ['rbi', 'RBIs', 'rbis'], ['hrr', 'H+R+RBI', 'hrr']] },
    steals: { title: 'Steals', tabs: [['sb', 'Steals', '']] },
    pitcherks: { title: 'Strikeouts', tabs: [['pk', 'Pitchers', ''], ['bk', 'Hitters', 'hitters']] },
    pitcherwalks: { title: 'Walks', tabs: [['pbb', 'Pitchers', ''], ['bbb', 'Hitters', 'hitters']] },
    starters: { title: 'Starters', tabs: [['outs', 'Outs', ''], ['ph', 'Hits allowed', 'hits'], ['er', 'Earned runs', 'runs']] },
  };
  const NAV_OF = Object.fromEntries(Object.entries(NAV).flatMap(([n, c]) => c.tabs.map(([k]) => [k, n])));
  // legs the slip knows how to price together (parlay.js, research/sgp_mlb.py and sgp_mlb_batter.py)
  const LEGS = new Set(['bk', 'bbb', 'pk', 'pbb']);

  const CSS = `
  .eb .u-tabs { background: transparent; border: none; border-bottom: 1px solid var(--border); border-radius: 0; padding: 0; gap: 1.5rem; justify-content: flex-start; margin-bottom: 1rem; }
  .eb .u-tabs .sub-btn { flex: 0 0 auto; background: transparent; border-radius: 0; padding: 0.5rem 0.15rem 0.55rem; color: var(--muted); position: relative; }
  .eb .u-tabs .sub-btn.active { background: transparent; color: var(--text-strong); }
  .eb .u-tabs .sub-btn.active::after { content: ''; position: absolute; left: 0; right: 0; bottom: -1px; height: 2.5px; background: var(--accent); border-radius: 2px 2px 0 0; }
  .eb-mode .picks-mode-btn.active { background: var(--accent); border-color: var(--accent); color: #fff; }
  .eb-list { display: flex; flex-direction: column; gap: 0.4rem; }
  .eb-card { display: flex; align-items: center; gap: 0.65rem; background: var(--surface1); border: 1px solid var(--border); border-radius: 10px; padding: 0.5rem 0.7rem; cursor: pointer; }
  .eb-card:hover { border-color: var(--border2); }
  .eb-off { opacity: 0.5; }
  .eb-rank { font-family: var(--font-m); font-size: 0.742rem; color: var(--dim); min-width: 1.5rem; text-align: right; flex-shrink: 0; }
  .eb-face { width: 40px; height: 40px; border-radius: 50%; object-fit: cover; object-position: center 18%; background: var(--surface2); flex-shrink: 0; }
  .eb-info { min-width: 0; flex: 1 1 0%; }
  .eb-nm { font-weight: 700; font-size: 0.85rem; color: var(--text-strong); display: flex; align-items: center; gap: 0.35rem; flex-wrap: wrap; }
  .eb-line { font-size: 0.723rem; color: var(--muted); margin-top: 0.12rem; }
  .eb-line img { width: 18px; height: 18px; object-fit: contain; vertical-align: -0.25em; }
  .eb-line .eb-pj { margin-left: 0.4rem; white-space: nowrap; }
  .eb-pj b { font-family: var(--font-d); color: var(--accent); font-size: 0.86rem; }
  .eb-tag { font-family: var(--font-m); font-size: 0.62rem; font-weight: 700; padding: 0.05rem 0.3rem; border-radius: 4px; background: var(--surface2); color: var(--silver); border: 1px solid var(--border2); }
  .eb-facts { display: flex; gap: 0.3rem; flex-wrap: wrap; justify-content: flex-end; flex-shrink: 0; }
  .eb-f { font-family: var(--font-m); font-size: 0.692rem; color: var(--silver); background: var(--surface2); border: 1px solid var(--border); border-radius: 5px; padding: 0.1rem 0.34rem; white-space: nowrap; }
  .eb-f b { color: var(--text-strong); font-weight: 700; }
  .eb-price { text-align: right; flex-shrink: 0; min-width: 4.1rem; }
  .eb-odds { display: block; font-family: var(--font-d); font-size: 1.45rem; font-weight: 700; line-height: 1; color: var(--gold); }
  .eb-odds.dog { color: var(--good); }
  .eb-pct { display: block; font-family: var(--font-m); font-size: 0.692rem; color: var(--dim); margin-top: 0.16rem; white-space: nowrap; }
  .eb-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 10px; background: var(--surface0); }
  .eb-tbl { width: 100%; border-collapse: collapse; min-width: 560px; }
  .eb-tbl th, .eb-tbl td { white-space: nowrap; text-align: left; }
  .eb-tbl td { border-top: 1px solid var(--border); }
  .eb-tbl .num { text-align: right; }
  .eb-tbl .dim { color: var(--muted); }
  .eb-tbl tbody tr[onclick] { cursor: pointer; }
  .eb-tbl tbody tr:hover { background: var(--surface1); }
  .eb-tbl tr.on { background: color-mix(in srgb, var(--accent) 10%, transparent); }
  .eb-h { margin: 1rem 0 0.35rem; font: 700 0.72rem var(--font-b); letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
  .eb-wk { display: flex; align-items: center; justify-content: center; gap: 0.8rem; margin: 1rem 0 0.5rem; font-family: var(--font-d); font-weight: 700; color: var(--text); }
  .eb-more { display: block; margin: 0.6rem auto; }
  .eb .hm-tiles { margin-bottom: 0.7rem; }
  .eb-tabs { overflow-x: auto; scrollbar-width: none; justify-content: flex-start; }
  .eb-tabs::-webkit-scrollbar { display: none; }
  .eb-tabs .sub-btn { flex: 1 0 auto; white-space: nowrap; padding-left: 0.6rem; padding-right: 0.6rem; font-size: 0.86rem; letter-spacing: 0.02em; }
  .eb-bat { display: grid; grid-template-columns: 1.4rem 34px minmax(0, 1fr) repeat(3, 3.6rem); align-items: center; gap: 0.55rem; padding: 0.35rem 0; border-top: 1px solid var(--border); cursor: pointer; }
  .eb-bat.hd { cursor: default; border-top: none; font-size: 0.66rem; letter-spacing: 0.07em; text-transform: uppercase; color: var(--muted); }
  .eb-bat .eb-face { width: 34px; height: 34px; }
  .eb-bat > b { font-family: var(--font-d); text-align: right; color: var(--silver); } .eb-bat > b.on { color: var(--text-strong); }
  .eb-bat.hd > span:nth-child(n+4) { text-align: right; }
  .eb-title { margin: 0.2rem 0 0.7rem; font-family: var(--font-d); font-size: 1.5rem; line-height: 1.1; color: var(--text-strong); }
  #eb-back .pk-side-prev { left: max(6px, calc(50% - 510px - 52px)); } #eb-back .pk-side-next { right: max(6px, calc(50% - 510px - 52px)); }
  #eb-back .ydm-tip { justify-content: flex-start; flex-wrap: nowrap; margin-top: 0.9rem; } #eb-back .ydm-hero .rc-photo { object-position: center 18%; background: var(--surface2); }
  .ydm-grid.eb-one { grid-template-columns: minmax(0, 1fr); } .ydm-probs.eb-yn { display: grid; grid-template-columns: 1fr 1fr; margin-top: 0.7rem; } .eb-yn .ydp + .ydp { border-top: none; border-left: 1px solid var(--border); } .eb-ynp { color: var(--muted); font-size: 0.85rem; }
  @media (max-width: 620px) { #eb-back .pk-side-prev { left: 0.3rem; } #eb-back .pk-side-next { right: 0.3rem; } .eb-facts { display: none; } .eb-rank { min-width: 1.1rem; } .eb-odds { font-size: 1.28rem; } .eb-bat { grid-template-columns: 1rem 28px minmax(0, 1fr) repeat(3, 2.35rem); gap: 0.35rem; font-size: 0.85rem; } .eb-bat .eb-face { width: 28px; height: 28px; } .eb-bat .eb-nm { font-size: 0.78rem; } }
  `;
  if (!document.getElementById('eb-css')) document.head.insertAdjacentHTML('beforeend', `<style id="eb-css">${CSS}</style>`);

  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const nm = (r) => esc(compactPlayerName(r.name)), face = (pid, w = 120, cls = 'eb-face') => `<img class="${cls}" src="${playerPhotoUrl(pid, w)}" alt="" loading="lazy">`;
  const tm = (d) => new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }), vs = (r) => `${esc(r.team)} ${r.home ? 'vs' : '@'} ${esc(r.opp)}`;
  const yes = (k) => !!K[k].yes, lineTxt = (k, r) => yes(k) ? (r.side === 'under' ? 'No' : '1+') : parSideLine(r), price = (p) => p >= 0.005 && p <= 0.995 ? Odds.am(p) : '—';
  const dp = (k) => K[k].arm && k !== 'pbb' && k !== 'er' ? 1 : 2;

  // ── Data ──
  let E = null, eState = 'idle', R = null, rState = 'idle', wait = null; const cache = {};
  /** Tonight's prices. Called once the page's own data is in; the panel on screen redraws when they land. */
  function load() {
    if (OFFSEASON) { eState = 'ready'; return Promise.resolve(); } if (wait) return wait; if (!E) eState = 'loading';
    return wait = dataFetch('engine.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null).then(j => { E = j || E; eState = 'ready'; wait = null; for (const k in cache) delete cache[k]; if (live()) renderCurrentPanel(); else if (NAV[activeNav]) render(activeNav); });
  }
  /** The prices are for the slate the page is showing. */
  const live = () => !!E?.games?.length && E.date === todayDate && !OFFSEASON;
  function record(nav) { if (rState !== 'idle') return; rState = 'loading'; dataFetch('engine-record.json').then(r => r.ok ? r.json() : Promise.reject()).then(j => { R = j; rState = 'ready'; }).catch(() => { rState = 'error'; }).then(() => { if (NAV[activeNav]) render(activeNav); }); }
  /** Every row of one market tonight, biggest projection first. */
  function rows(kind) {
    if (!live()) return []; if (cache[kind]) return cache[kind]; const c = K[kind], out = [], now = Date.now();
    for (const g of E.games) {
      const S = (todaySchedule || []).find(x => x.gamePk === g.pk), sd = [S?.away, S?.home], t = [g.away, g.home], base = (h) => ({ team: t[h], opp: t[1 - h], home: !!h, gid: String(g.pk), start: g.start, off: !!g.started || Date.parse(g.start) <= now, how: g.how[c.arm ? 1 - h : h], runs: g.runs[c.arm ? 1 - h : h], wx: g.wx, roof: g.roof, v: g.v });
      for (const h of [0, 1]) {
        if (c.arm) { const a = g.arms[h]; if (a?.[c.a]) out.push({ ...base(h), pid: String(a.id), name: a.n, hand: sd[h]?.probablePitcherThrows, ov: a[c.a], mu: a.avg?.[c.a] ?? 0, pit: a.pit, guess: a.guess, opener: a.opener, then: a.then, outs: a.avg?.outs, h }); continue; }
        const a = g.arms[1 - h]; g.bats[h].forEach((b, i) => { const ov = [b[c.a]].flat(); if (ov[0] == null) return; out.push({ ...base(h), pid: String(b.id), name: b.n, slot: i + 1, ov, mu: ov.reduce((s, p) => s + p, 0), pa: b.pa, arm: a?.n, armId: a?.id, armHand: sd[1 - h]?.probablePitcherThrows, armOpener: a?.opener, h }); });
      }
    }
    return cache[kind] = out.sort((a, b) => b.mu - a.mu);
  }
  /** His line: the one whose chance is nearest even (scripts/mlb-record.js grades the same one). */
  const pick = (ov) => ov.reduce((b, p, i) => Math.abs(p - 0.5) < Math.abs(ov[b] - 0.5) ? i : b, 0) + 0.5, over = (ov, L) => ov[Math.floor(L)] ?? 0;
  const pmf = (ov) => [1 - ov[0], ...ov.map((p, i) => Math.max(0, p - (ov[i + 1] ?? 0)))];
  const row = (pid, kind, gid) => { const r = rows(kind).find(x => x.pid === String(pid) && (gid == null || x.gid === String(gid))); if (!r) return null; const L = pick(r.ov); return { ...r, L, p: over(r.ov, L), unit: K[kind].many, label: K[kind].name }; };
  const leg = (kind, r, L, p) => { const c = K[kind]; return { k: `${c.m || kind}|${r.pid}|${L}|o`, n: compactPlayerName(r.name), t: r.team, g: [r.team, r.opp].sort().join(' vs '), m: c.m || kind, s: yes(kind) ? `1+ ${c.one}` : `Over ${L} ${c.many}`, p, i: r.pid, L, st: r.start }; };

  // ── Boards ──
  const ST = {}, setFn = (nav) => 'setEb_' + nav;
  const st = (nav) => ST[nav] ||= RonUf.state(setFn(nav), { tab: null, kind: NAV[nav].tabs[0][0], open: false, line: 'auto', game: 'all', spot: 'all', lineup: 'all', sort: 'proj', q: '', view: 'cards', night: null, all: false });
  for (const nav in NAV) window[setFn(nav)] = (k, v) => { const F = st(nav); F[k] = v; if (k === 'kind') { F.line = 'auto'; F.night = null; F.all = false; if (F.sort !== 'proj' && F.sort !== 'odds') F.sort = 'proj'; } render(nav); if (k === 'kind' || k === 'tab') commitRoute(); };
  const tabOf = (nav) => st(nav).tab || (live() || !OFFSEASON ? 'board' : 'results');
  const NOTE = {
    bat: 'Each game is played out 30,000 times, trip by trip: his strikeout, walk, homer and hit rates (this season and the last ones, how hard and how far he hits it, his bat speed, his minor league numbers if he is new) against this arm, then the bullpen, in this park and weather, in his spot in the order. The game\'s betting total sets how many runs there are to go around.',
    arm: 'Each game is played out 30,000 times, trip by trip, against the line-up he faces. How long he lasts comes from his recent pitch counts, rest, how he is doing that night and the score. On last season\'s closing lines the books were sharper than us on starters, so read these beside the market, not instead of it.',
    sb: 'How often he runs when he is on, how often he makes it, how often he gets on, and the arm and catcher he runs on.',
  };
  function empty(nav) {
    if (eState !== 'ready') return '<div class="empty">Loading tonight\'s prices…</div>';
    if (OFFSEASON) return `<div class="empty">This board opens with the season. Every 2026 game is already replayed and graded on <a href="javascript:void(0)" onclick="${setFn(nav)}('tab','results')">Results</a>.</div>`;
    return `<div class="empty">Tonight's prices aren't in yet. They come once the starters are named. ${E?.date && E.date !== todayDate ? `The last ones were for ${fmtDateLong(E.date)}.` : ''}</div>`;
  }
  function render(nav) {
    const el = document.getElementById(nav + '-content'); if (!el) return; if (eState === 'idle' && todayDate) load();
    const F = st(nav), set = setFn(nav), kind = F.kind, c = K[kind], tab = tabOf(nav), tabs = NAV[nav].tabs;
    const head = `<h2 class="eb-title">${esc(NAV[nav].title)}</h2>` + (tabs.length > 1 ? `<div class="picks-mode eb-mode">${tabs.map(([k, l]) => `<button class="picks-mode-btn${k === kind ? ' active' : ''}" onclick="${set}('kind','${k}')">${l}</button>`).join('')}</div>` : '') + uiTabs(set, tab);
    el.classList.add('eb'); if (tab === 'results') { el.innerHTML = head + results(nav, kind); return; }
    const all = rows(kind); if (!all.length) { el.innerHTML = head + empty(nav); return; }
    const games = [...new Map(all.map(r => [r.gid, r])).values()].sort((a, b) => a.start.localeCompare(b.start)); if (F.game !== 'all' && !games.some(g => g.gid === F.game)) F.game = 'all';
    const top = Math.max(...all.map(r => pick(r.ov))), lines = []; for (let L = 0.5; L <= Math.min(top + 1, all[0].ov.length - 0.5); L++) if (!c.arm || kind !== 'outs' || L >= 8.5) lines.push(L);
    let list = all.filter(r => (F.game === 'all' || r.gid === F.game) && (F.lineup === 'all' || r.how === 'posted') && (F.spot === 'all' || (F.spot === 'top' ? r.slot <= 5 : r.slot > 5)) && matchQ(r, F.q)).flatMap(r => { const L = F.line === 'auto' ? pick(r.ov) : F.line; return parSideRows({ ...r, L, p: over(r.ov, L) }, nav + ':' + kind); });
    const SORT = { proj: ['Projection', r => r.mu], odds: ['Shortest price', r => r.p], ...(c.arm ? { pit: ['Pitches', r => r.pit], runs: ['Fewest runs against', r => r.runs, 'asc'] } : { spot: ['Batting order', r => r.slot, 'asc'], pa: ['Trips', r => r.pa], runs: ['Team runs', r => r.runs] }), time: ['First pitch', r => r.start, 'asc'] };
    list = uiSorted(list, F.sort, SORT); list.forEach((r, i) => { r.rank = i + 1; }); ST[nav]._deck = [...new Map(list.map(r => [r.pid, r])).values()];
    const lbl = NAV[nav].title + (tabs.length > 1 && tabs[0][1] !== NAV[nav].title ? ' · ' + tabs.find(t => t[0] === kind)[1] : tabs.length > 1 && kind !== tabs[0][0] ? ' · ' + c.name : '');
    RonShare.set(set, () => ({ title: lbl, sub: fmtDateLong(E.date), rows: list.filter(r => !r.off).map(r => ({ name: compactPlayerName(r.name), img: playerPhotoUrl(r.pid, 120), logo: teamLogoUrl(r.team), line: `${vs(r)} · ${r.mu.toFixed(dp(kind))} proj`, p: r.p, tag: yes(kind) ? lineTxt(kind, r) : parSideLine(r) })) }));
    const chips = (k, L) => L.map(([v, l]) => uiChip(set, k, v, l, F[k])).join(''), guess = all.some(r => r.how !== 'posted');
    const controls = uiFilters(set, F.open, [
      ...(yes(kind) ? [] : [['Line', chips('line', [['auto', 'His line'], ...lines.map(L => [L, (parSideGet(nav + ':' + kind) === 'under' ? 'u' : 'o') + L])])]]),
      ['Game', chips('game', [['all', 'All games'], ...games.map(g => [g.gid, g.home ? `${g.opp} @ ${g.team}` : `${g.team} @ ${g.opp}`])])],
      ...(c.arm ? [] : [['Spot', chips('spot', [['all', 'All'], ['top', '1 to 5'], ['low', '6 to 9']])]]),
      ...(guess ? [['Line-ups', chips('lineup', [['all', 'All'], ['posted', 'Posted only']])]] : []),
      ...(F.view === 'table' ? [] : [['Sort', uiSort(set, F.sort, SORT)]]),
    ], 0) + uiSearch(nav + '-search', set, F.q, 'Search a player or team…');
    const gone = (todaySchedule || []).filter(g => !g.started && !E.games.some(x => x.pk === g.gamePk)).length, late = Date.parse(E.built) < Date.now() - 4.5 * 36e5;
    const meta = `<div class="result-meta"><b>${fmtDateLong(E.date)}</b> · <b>${ST[nav]._deck.length}</b> of ${all.length} ${c.arm ? 'starters' : 'hitters'} · fair odds, no vig${gone ? ` · ${gone} game${gone > 1 ? 's' : ''} waiting on a starter` : ''}${late ? ` · priced ${tm(E.built)}` : ''}</div>` + uiView(set, F.view, parSideToggleHtml(nav + ':' + kind, yes(kind), `MlbBoards.render('${nav}')`));
    const note = `<div class="t3-note">${NOTE[kind] || NOTE[c.arm ? 'arm' : 'bat']} ${c.arm ? '' : '<b>Exp</b> means the club hasn\'t posted its line-up, so he is in the nine we expect.'}</div>`;
    if (!list.length) { el.innerHTML = head + controls + meta + '<div class="empty">Nothing matches that filter.</div>'; return; }
    const shown = F.all ? list : list.slice(0, 60), open = (r) => `MlbBoards.open('${kind}','${r.pid}',1)`, at = (r) => r.off || !LEGS.has(kind) ? '' : parAttr(parSideTag(leg(kind, r, r.L, r.p), r.side, yes(kind)));
    const body = F.view === 'table' ? table(kind, shown, open, at) : `<div class="eb-list">${shown.map(r => card(kind, r, open, at)).join('')}</div>`;
    el.innerHTML = head + controls + meta + body + (shown.length < list.length ? `<button class="due-filter-chip eb-more" onclick="${set}('all',true)">Show all ${list.length}</button>` : '') + note;
  }
  const flags = (kind, r) => (r.how !== 'posted' && !K[kind].arm ? `<span class="eb-tag" title="${r.how === 'expected' ? 'The expected line-up, not posted yet' : 'No line-up yet: the nine this club last used against this hand'}">EXP</span>` : '') + (r.guess ? '<span class="eb-tag" title="Our guess at the starter: the club hasn\'t named one">PROJ</span>' : '') + (r.opener ? '<span class="eb-tag" title="He usually goes an inning or two">OPENER</span>' : '');
  /** Late-season flags (research/mlb_motivation.py): measured, shown, not in the price. */
  function late(kind, r) { if (kind !== 'pk' && kind !== 'pbb') return ''; return kbbStatusFlags({ own: teamStatus[r.team] || null, oppStatus: teamStatus[r.opp] || null }, kind === 'pk'); }
  const run = (r) => (steals || []).find(s => String(s.pid) === r.pid);
  function facts(kind, r) {
    if (K[kind].arm) return [[Math.round(r.pit), 'pitches'], [r.outs?.toFixed(1), 'outs'], [r.runs.toFixed(1), `${r.opp} runs`]];
    if (kind === 'sb') { const s = run(r); if (s) return [[s.sb, 'SB'], ...(s.sprint ? [[s.sprint.toFixed(1), 'ft/s']] : []), [Math.round(s.successPct) + '%', 'safe']]; }
    return [['#' + r.slot, 'spot'], [r.pa.toFixed(1), 'trips'], [r.runs.toFixed(1), `${r.team} runs`]];
  }
  const card = (kind, r, open, at) => `<div class="eb-card${r.off ? ' eb-off' : ''}" onclick="${open(r)}"${at(r)}>
      <div class="eb-rank">${r.rank}</div>${face(r.pid)}
      <div class="eb-info"><div class="eb-nm">${nm(r)}${injChip(r.pid)}${flags(kind, r)}${late(kind, r)}</div>
        <div class="eb-line">${teamLogoImg(r.team, 'team-logo')} ${K[kind].arm ? vs(r) : `${esc(r.team)} vs ${esc(compactPlayerName(r.arm || r.opp))}`} · <span style="white-space:nowrap">${tm(r.start)}</span> <span class="eb-pj"><b>${r.mu.toFixed(dp(kind))}</b> proj</span></div></div>
      <div class="eb-facts">${facts(kind, r).map(([v, l]) => `<span class="eb-f"><b>${v ?? '—'}</b> ${l}</span>`).join('')}</div>
      <div class="eb-price"><span class="eb-odds${r.p < 0.5 ? ' dog' : ''}">${price(r.p)}</span><span class="eb-pct">${yes(kind) ? lineTxt(kind, r) : uiSd(parSideLine(r))} · ${Odds.pct(r.p)}</span></div></div>`;
  function table(kind, list, open, at) {
    const c = K[kind], sbk = kind === 'sb', cols = c.arm ? [['Pitches', r => Math.round(r.pit)], ['Outs', r => r.outs?.toFixed(1)], ['Runs', r => r.runs.toFixed(1), 'What the other side should score tonight']] : sbk ? [['SB', r => run(r)?.sb], ['Speed', r => run(r)?.sprint?.toFixed(1), 'Sprint speed, feet a second'], ['Safe', r => run(r) ? Math.round(run(r).successPct) + '%' : null, 'How often he makes it against this battery']] : [['Spot', r => r.slot], ['Trips', r => r.pa.toFixed(1), 'Trips to the plate we expect'], ['Runs', r => r.runs.toFixed(1), 'What his team should score tonight']];
    const G = [['Player', 2], ['Price', 2, 'price'], ['Tonight', cols.length, 'sit'], ['Game', 1, 'game']];
    return `<div class="eb-wrap"><table class="eb-tbl u-tbl">${uiCols(G)}<thead>${uiBand(G)}<tr><th></th><th>Player</th><th class="num">Proj</th><th class="num u-fair" title="Ron's fair price: our model, no vig, with its chance">Ron</th>${cols.map(([l, , t]) => `<th class="num"${t ? ` title="${t}"` : ''}>${l}</th>`).join('')}<th>Game</th></tr></thead>
      <tbody>${list.map(r => `<tr onclick="${open(r)}"${r.off ? ' class="eb-off"' : ''}${at(r)}><td class="num dim">${r.rank}</td><td><b>${nm(r)}</b> ${flags(kind, r)}</td><td class="num"><b>${r.mu.toFixed(dp(kind))}</b></td>${uiFair(r.p, yes(kind) ? lineTxt(kind, r) : parSideLine(r))}${cols.map(([, f]) => `<td class="num dim">${f(r) ?? '—'}</td>`).join('')}<td class="dim">${c.arm ? vs(r) : `${esc(r.team)} vs ${esc(compactPlayerName(r.arm || r.opp))}`}</td></tr>`).join('')}</tbody></table></div>`;
  }

  // ── Results: every night at the line each man was quoted ──
  function results(nav, kind) {
    record(); if (rState !== 'ready') return rState === 'error' ? '<div class="empty">Couldn\'t load the record.</div>' : '<div class="empty">Loading the record…</div>';
    const F = st(nav), set = setFn(nav), c = K[kind], yrs = [...new Set(Object.keys(R.days).map(d => d.slice(0, 4)))].sort(), y = yrs.at(-1), days = Object.keys(R.days).filter(d => d.startsWith(y) && R.days[d][kind]).sort(); if (!days.length) return '<div class="empty">No graded nights yet.</div>';
    const D = days.map(d => R.days[d][kind]), T = D.reduce((a, v) => a.map((x, i) => x + v[i]), new Array(8).fill(0)), pc = (a, b) => b ? (a / b * 100).toFixed(1) + '%' : '—', rep = R.replay && days[0] <= R.replay, word = yes(kind) ? 'did it' : 'went over';
    const nights = Object.keys(R.nights).filter(d => R.nights[d].some(r => r[7][kind])).sort(); if (!nights.includes(F.night)) F.night = nights.at(-1); const ni = nights.indexOf(F.night);
    const N = F.night ? R.nights[F.night].filter(r => r[7][kind]).sort((a, b) => b[7][kind][0] - a[7][kind][0]) : [], hit = (r) => r[7][kind][3] >= r[7][kind][1];
    const cal = (R.cal[y]?.[kind] || []).map((v, i) => [i, ...v]).filter(v => v[1] >= 20), G1 = [['Night', 1], ['Top 10', 2, 'price'], ['Everyone', 3, 'plain']], G2 = [['Player', 2], ['Price', 2, 'price'], ['Result', 2, 'prod'], ['Game', 1, 'game']], shown = F.all ? days : days.slice(-14);
    const tile = (b, s) => `<div class="hm-tile"><b>${b}</b><span>${s}</span></div>`;
    return `<div class="result-meta"><b>${y} ${rep ? 'replayed' : 'priced live'}</b> · ${days.length} nights · ${T[0].toLocaleString('en-US')} ${c.arm ? 'starts' : 'hitter games'} graded</div>
      <div class="hm-tiles">${tile(pc(T[1], T[0]), `${word} · we said ${pc(T[2], T[0])}`)}${tile(pc(T[4], T[3]), `top 10 a night · we said ${pc(T[5], T[3])}`)}${tile((T[6] / T[0]).toFixed(2), `average miss, ${c.many}`)}</div>
      <div class="eb-h">Does a price mean what it says?</div><div class="eb-wrap"><table class="eb-tbl u-tbl" style="min-width:0"><thead><tr><th>We said</th><th class="num">Times</th><th class="num">Average said</th><th class="num">Happened</th></tr></thead><tbody>${cal.map(([i, n, p, h]) => `<tr><td data-sv="${i}">${i * 10} to ${i * 10 + 10}%</td><td class="num dim" data-sv="${n}">${n.toLocaleString('en-US')}</td><td class="num">${pc(p, n)}</td><td class="num"><b>${pc(h, n)}</b></td></tr>`).join('')}</tbody></table></div>
      <div class="eb-h">By night</div><div class="eb-wrap"><table class="eb-tbl u-tbl">${uiCols(G1)}<thead>${uiBand(G1)}<tr><th>Night</th><th class="num">${yes(kind) ? 'Did it' : 'Over'}</th><th class="num">We said</th><th class="num">${yes(kind) ? 'Did it' : 'Over'}</th><th class="num">We said</th><th class="num">Avg miss</th></tr></thead><tbody>${[...shown].reverse().map(d => { const v = R.days[d][kind], on = nights.includes(d); return `<tr${on ? ` onclick="${set}('night','${d}')"` : ''}${d === F.night ? ' class="on"' : ''}><td data-sv="${d.replace(/-/g, '')}"><b>${fmtDate(d)}</b></td><td class="num" data-sv="${v[4] / v[3]}"><b>${v[4]}/${v[3]}</b></td><td class="num dim">${v[5].toFixed(1)}</td><td class="num" data-sv="${v[1] / v[0]}">${v[1]}/${v[0]}</td><td class="num dim">${v[2].toFixed(1)}</td><td class="num dim">${(v[6] / v[0]).toFixed(2)}</td></tr>`; }).join('')}</tbody></table></div>
      ${shown.length < days.length ? `<button class="due-filter-chip eb-more" onclick="${set}('all',true)">Show all ${days.length} nights</button>` : ''}
      ${N.length ? `<div class="eb-wk"><button class="due-filter-chip" onclick="${set}('night','${nights[ni - 1]}')"${ni <= 0 ? ' disabled' : ''} aria-label="Earlier night">‹</button><span>${fmtDateLong(F.night)} · ${N.filter(hit).length}/${N.length} ${yes(kind) ? 'did it' : 'over'}</span><button class="due-filter-chip" onclick="${set}('night','${nights[ni + 1]}')"${ni >= nights.length - 1 ? ' disabled' : ''} aria-label="Later night">›</button></div>
      <div class="eb-wrap"><table class="eb-tbl u-tbl">${uiCols(G2)}<thead>${uiBand(G2)}<tr><th></th><th>Player</th><th class="num">Proj</th><th class="num u-fair">Ron</th><th class="num">Got</th><th class="num">Result</th><th>Game</th></tr></thead><tbody>${N.slice(0, 60).map((r, i) => { const [mu, n, p, got] = r[7][kind], o = got >= n; return `<tr onclick="openMlbPlayer('${r[1]}')"><td class="num"${i < 10 ? ' style="color:var(--accent);font-weight:700"' : ''}>${i + 1}</td><td><b>${esc(compactPlayerName(r[2]))}</b></td><td class="num"><b>${mu.toFixed(dp(kind))}</b></td>${uiFair(p, yes(kind) ? '1+' : 'o' + (n - 0.5))}<td class="num"><b>${got}</b></td><td class="num" style="font-weight:700;color:${o ? 'var(--good)' : 'var(--dim)'}">${yes(kind) ? (o ? 'YES' : 'NO') : o ? 'OVER' : 'UNDER'}</td><td class="dim">${esc(r[3])} ${r[5] ? 'vs' : '@'} ${esc(r[4])}</td></tr>`; }).join('')}</tbody></table></div>` : ''}
      <div class="t3-note">Each man is graded at the line the board quoted, the one nearest even money. A man who didn't start is left out, the way a book voids him. The top 10 are the night's highest projections. ${rep ? `<b>${y} is a replay:</b> the finished model priced every game afterwards from what was known before it, with the line-up that really started and the closing betting total. Parts of the model were chosen on games before Aug 7, so live nights are the real test.` : 'Every night was frozen before first pitch.'}</div>`;
  }

  // ── The card: one man, every market (/ladder.js draws the chart and the ladder) ──
  const cd = { kind: 'h', pid: null, line: null, deck: null };
  const cur = () => cd.kind === 'lineup' ? rows('pk').find(r => r.pid === cd.pid) : rows(cd.kind).find(r => r.pid === cd.pid);
  const P = { ball: '<circle cx="12" cy="12" r="8.5"/><path d="M7 4.6c2.2 3 2.2 11.8 0 14.8M17 4.6c-2.2 3-2.2 11.8 0 14.8"/>', bars: '<path d="M5 20V11M12 20V5M19 20v-7"/>', clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>', team: '<circle cx="9" cy="9" r="3"/><circle cx="16.5" cy="10" r="2.4"/><path d="M3.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6M14.5 14.8c2.6-.3 4.8 1 5.6 3.7"/>', target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="0.8"/>', wind: '<path d="M3 9h11a2.5 2.5 0 1 0-2.5-2.5M3 13h15a2.5 2.5 0 1 1-2.5 2.5M3 17h7"/>', bulb: '<path d="M9 17.5h6M10 20.5h4M12 3.5a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V17h5v-.6c0-.8.4-1.5 1-2A6 6 0 0 0 12 3.5z"/>' };
  const ico = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${P[k]}</svg>`;
  /** A yes / no market (a triple, a steal): both sides and their price, no ladder of lines. */
  const yesNo = (r) => { const c = K[cd.kind], p = r.ov[0], row = (l, q, u) => `<div class="ydp${u ? ' under' : ''}"><span>${l}</span><b>${Odds.am(q)}</b><i><em style="width:${(q * 100).toFixed(1)}%"></em></i><small class="eb-ynp">${Odds.pct(q)}</small></div>`; return `<div class="ydm-probs eb-yn">${row(`At least one ${c.one}`, p)}${row(`No ${c.one}`, 1 - p, 1)}</div>`; };
  const range = (r) => [0.5, r.ov.length - 0.5], side = (r) => RonLadder.side(pmf(r.ov), { line: cd.line, pick: pick(r.ov), range: range(r), set: 'ebLine' }), chart = (r) => RonLadder.chart(pmf(r.ov), cd.line, { unit: K[cd.kind].many, trimTail: true, plus: false });
  function weather(r) { if (r.roof != null && r.roof > 0 && r.roof < 1) return [`${Math.round(r.roof * 100)}%`, 'Chance the roof is shut']; if (!r.wx) return ['Roof', r.v]; const w = Math.round(Math.abs(r.wx[1])); return [`${r.wx[0]}°`, w < 2 ? 'Little wind' : `Wind ${w} mph ${r.wx[1] > 0 ? 'out' : 'in'}`]; }
  function metrics(r) {
    const c = K[cd.kind], pct = (a, b) => b ? (a / b * 100).toFixed(1) + '%' : null, m = [];
    if (c.arm) { const s = pitcherStats[r.pid]; m.push(['ball', Math.round(r.pit), 'Pitches expected'], ['clock', r.outs?.toFixed(1), 'Outs expected'], ['team', r.runs.toFixed(1), `${r.opp} runs expected`]); if (s?.bf) { if (cd.kind === 'pk') m.push(['target', pct(s.k, s.bf), 'His strikeout rate']); if (cd.kind === 'pbb') m.push(['target', pct(s.bb, s.bf), 'His walk rate']); } }
    else { const b = batterDiscipline[r.pid], s = cd.kind === 'sb' && run(r); m.push(['bars', '#' + r.slot, 'In the order'], ['clock', r.pa.toFixed(1), 'Trips expected'], ['team', r.runs.toFixed(1), `${r.team} runs expected`]); if (cd.kind === 'bk' && b?.pa) m.push(['target', pct(b.k, b.pa), 'His strikeout rate']); if (cd.kind === 'bbb' && b?.pa) m.push(['target', pct(b.bb, b.pa), 'His walk rate']); if (s) m.push(['target', s.sb, `Steals in ${s.sb + s.cs} tries`], ['clock', s.sprint?.toFixed(1), 'Sprint speed, ft/s'], ...(s.catName ? [['ball', s.catCsRate != null ? Math.round(s.catCsRate * 100) + '%' : s.catPop != null ? s.catPop + 's' : null, `${compactPlayerName(s.catName)} ${s.catCsRate != null ? 'throws out' : 'pop time'}`]] : [])); }
    m.push(['wind', ...weather(r)]); return m.map(([i, v, l]) => `<div class="ydk"><span class="ydk-ic">${ico(i)}</span><b>${v ?? '—'}</b><span>${esc(l)}</span></div>`).join('');
  }
  function addBtn(r) { const c = K[cd.kind]; if (r.off || !LEGS.has(cd.kind)) return ''; const p = over(r.ov, cd.line); return parAddPair(leg(cd.kind, r, cd.line, p), (s) => `ebAdd('${s}')`, yes(cd.kind) ? { binary: true, lab: '1+ ' + c.one } : { line: cd.line }); }
  function lineup(r) {
    const g = E.games.find(x => String(x.pk) === r.gid), B = g.bats[1 - r.h], f = (v) => Math.round(v * 100) + '%';
    return `<section class="ydm-panel"><div class="ydm-chart-head"><div><h3>${esc(r.opp)} line-up</h3><p>${r.how === 'posted' ? 'Posted' : 'Expected, not posted yet'}. Each hitter's chance of at least one tonight, bullpen included.</p></div></div>
      <div class="eb-bat hd"><span></span><span></span><span></span><span>K</span><span>Walk</span><span>Hit</span></div>${B.map((b, i) => `<div class="eb-bat" onclick="MlbBoards.open('bk','${b.id}')"><span class="eb-rank">${i + 1}</span>${face(b.id)}<span class="eb-nm">${esc(compactPlayerName(b.n))}</span><b class="on">${f(b.k[0])}</b><b>${f(b.bb[0])}</b><b>${f(b.h[0])}</b></div>`).join('')}</section>`;
  }
  function draw() {
    const r = cur(); if (!r) return; const lu = cd.kind === 'lineup', kind = lu ? 'pk' : cd.kind, c = K[kind], deck = cd.deck || [], at = deck.findIndex(x => x.pid === r.pid), D = pmf(r.ov), group = c.arm ? [...ARMS, 'lineup'] : BATS.filter(k => rows(k).some(x => x.pid === r.pid));
    let s = 0, lo = null, hi = null; D.forEach((v, i) => { s += v; if (lo == null && s >= 0.1) lo = i; if (hi == null && s >= 0.9) hi = i; }); const med = D.reduce((a, v, i) => a.s >= 0.5 ? a : { s: a.s + v, i }, { s: 0, i: 0 }).i, sd = lu || yes(kind) ? null : side(r), hand = c.arm ? r.hand : null;
    const then = c.arm && r.opener ? ` He is used as an opener, so expect him out early.${r.then ? ` <b>${esc(r.then.n || 'A long man')}</b> is the likeliest to follow (about ${Math.round(r.then.chance * 100)}%): ${r.then.avg.outs.toFixed(1)} outs and ${r.then.avg.k.toFixed(1)} strikeouts if he does.` : ''}` : !c.arm && r.armOpener ? ` ${esc(compactPlayerName(r.arm))} is an opener, so most of his trips come against the men behind him.` : '';
    document.querySelector('#eb-back .ydm').innerHTML = `<button class="pm-x" onclick="RonModal.close('eb-back')" aria-label="Close">×</button>
      <header class="ydm-hero">${face(r.pid, 180, 'rc-photo')}<div class="ydm-id"><h2>${nm(r)}</h2><div class="ydm-meta">${hand ? `<b>${hand}HP</b><span>•</span>` : ''}${vs(r)}<img src="${teamLogoUrl(r.team)}" alt="" loading="lazy">${at >= 0 && deck.length > 1 ? `<span class="ydm-count">${at + 1} / ${deck.length}</span>` : ''}<button class="mp-hub" onclick="ebPlayer('${r.pid}')">Player card →</button></div></div>
        <div class="ydm-big"><div><span>Projected ${c.many}</span><span>Median <b>${med}</b></span></div><strong>${r.mu.toFixed(dp(kind))}</strong></div></header>
      <div class="sub-tabs eb-tabs">${group.map(k => `<button class="sub-btn${k === cd.kind ? ' active' : ''}" onclick="ebKind('${k}')">${k === 'lineup' ? 'Line-up' : K[k].tab || K[k].name}</button>`).join('')}</div>
      ${lu ? `<div class="ydm-main">${lineup(r)}</div>` : `<div class="ydm-grid${yes(kind) ? ' eb-one' : ''}"><div class="ydm-main"><section class="ydm-panel"><div class="ydm-chart-head"><div><h3>${c.name}</h3><p>${c.arm ? `Against the ${esc(r.opp)} line-up, ${r.how === 'posted' ? 'as posted' : 'as we expect it'}` : `Against ${esc(r.arm || r.opp)}${r.armHand ? ` (${r.armHand}HP)` : ''}, then the ${esc(r.opp)} bullpen${r.how === 'posted' ? '' : '. Line-up not posted yet'}`}</p></div></div>
          ${yes(kind) ? yesNo(r) : `<div class="ydm-chart-row"><div class="ydc-wrap" id="eb-chart">${chart(r)}</div><div class="ydm-probs" id="eb-probs">${sd.probs}</div></div><div class="ydl-mob-wrap"><div class="ydl ydl-mob" id="lc-ladder-m">${sd.ladder}</div></div>`}</section>
        <section class="ydm-panel ydm-keys"><h4>Key metrics</h4><div class="ydk-row">${metrics(r)}</div></section></div>
        ${yes(kind) ? '' : `<aside class="ydm-panel ydm-side"><div class="ydm-side-in"><h4 class="accent">The ladder</h4><p class="ydl-help">Tap a line to see it on the chart. Fair odds, no vig.</p><div class="ydl-head"><span>Line</span><span>Chance</span><span>Over</span><span>Under</span></div><div class="ydl" id="eb-ladder">${sd.ladder}</div></div></aside>`}</div>
      <div class="lc-add" id="eb-add" style="text-align:center;margin:0.6rem 0">${addBtn(r)}</div>`}
      <footer class="ydm-tip">${ico('bulb')}<span>${yes(kind) ? `About <b>1 game in ${Math.max(2, Math.round(1 / r.ov[0]))}</b> at this price.` : lo === hi ? `Most nights land at <b>${lo}</b>.` : `Most nights land between <b>${lo}</b> and <b>${hi}</b> ${c.many}.`}${then}${c.arm ? ' The books have been sharper than us on starters: read this beside their price.' : ''}</span></footer>`;
    RonModal.navState('eb-back', at, deck.length); RonLadder.center(); document.querySelector('#eb-back .eb-tabs .active')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  function keys(e) { if (RonModal.top()?.id !== 'eb-back' || cd.kind === 'lineup' || yes(cd.kind) || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.target.closest?.('input, textarea, select')) return; e.preventDefault(); const r = cur(), [lo, hi] = range(r), x = cd.line + (e.key === 'ArrowUp' ? -1 : 1); if (x >= lo && x <= hi) ebLine(x); }
  /** His card. fromBoard: the arrows walk the board as it's filtered and sorted. */
  function open(kind, pid, fromBoard) {
    cd.kind = kind; cd.pid = String(pid); const r = cur(); if (!r) { openMlbPlayer(String(pid)); return; } const F = ST[NAV_OF[kind]];
    cd.deck = fromBoard && F?._deck ? F._deck : rows(kind); cd.line = fromBoard && F && F.line !== 'auto' ? F.line : pick(r.ov);
    if (!document.getElementById('eb-back')) document.addEventListener('keydown', keys);
    RonModal.open('eb-back', { cls: 'pm ydm', nav: { prev: 'ebStep(-1)', next: 'ebStep(1)' }, onClose: () => { document.removeEventListener('keydown', keys); cd.pid = null; } }); draw();
  }
  window.ebLine = (x) => { cd.line = x; const r = cur(), s = side(r), put = (id, h) => { const el = document.getElementById(id); if (el) el.innerHTML = h; }; put('eb-chart', chart(r)); put('eb-probs', s.probs); put('eb-ladder', s.ladder); put('lc-ladder-m', s.ladder); put('eb-add', addBtn(r)); RonLadder.center(); };
  window.ebKind = (k) => { cd.kind = k; const r = cur(); if (!r) return; if (k !== 'lineup') cd.line = pick(r.ov); draw(); };
  window.ebStep = (d) => { const at = cd.deck.findIndex(x => x.pid === cd.pid), n = cd.deck[at + d]; if (!n) return; cd.pid = n.pid; const r = cur(); if (!r) return; if (cd.kind !== 'lineup') cd.line = pick(r.ov); draw(); };
  window.ebAdd = (s) => { const r = cur(); if (!PARLAY.on) parMode(true); parToggleLeg(parSideLeg(leg(cd.kind, r, cd.line, over(r.ov, cd.line)), s, yes(cd.kind))); document.getElementById('eb-add').innerHTML = addBtn(r); };
  window.ebPlayer = (pid) => { RonModal.close('eb-back'); openMlbPlayer(String(pid)); };

  /** The home page's rows for one market. */
  const home = (kind, n = 4) => rows(kind).filter(r => !r.off).slice(0, n).map(r => { const L = pick(r.ov), p = over(r.ov, L); return `<div class="hm-row"><img class="hm-photo" src="${playerPhotoUrl(r.pid, 120)}" alt="" loading="lazy"><span class="hm-name">${nm(r)}<span class="hm-subtle">${K[kind].arm ? vs(r) : `${esc(r.team)} vs ${esc(compactPlayerName(r.arm || r.opp))}`} · ${r.mu.toFixed(dp(kind))} proj</span></span><span class="hm-score">${price(p)}<span class="hm-subtle" style="font-size:0.766rem"> ${yes(kind) ? '1+' : 'o' + L}</span></span></div>`; }).join('');
  const path = (nav) => { const t = NAV[nav].tabs.find(x => x[0] === st(nav).kind)[2], res = tabOf(nav) === 'results'; return (t ? '/' + t : '') + (res ? '/results' : ''); };
  /** /mlb/hits/doubles/results -> the board's market and tab. */
  function route(nav, parts) { const F = st(nav), t = NAV[nav].tabs.find(x => x[2] && parts.includes(x[2])); F.kind = (t || NAV[nav].tabs[0])[0]; F.tab = parts.includes('results') ? 'results' : null; }
  /** Tonight's homer chance for a man in the expected nine against the starter he faces, or null. */
  const homer = (pid, sp) => { if (live()) for (const g of E.games) for (const h of [0, 1]) if (String(g.arms[1 - h]?.id) === String(sp)) { const b = [...g.bats[h], ...(g.more || []).filter(x => x.h === h)].find(x => String(x.id) === String(pid)); if (b) return b.hr[0]; } return null; };
  window.MlbBoards = { homer, NAV, K, load, live, rows, row, leg, top: (kind, n = 8) => rows(kind).slice(0, n).map(r => row(r.pid, kind)), open, render, home, path, route, games: () => live() ? E.games : [] };
})();
