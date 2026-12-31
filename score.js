// Final scores and game lines on the Schedule (12/31, NBA and NFL): our own score beside the market's and a blend, and every book's lines.
//   RonScore.load(sport, cb)            the market's own score per game (odds-live.js gameLines), now and every 5 minutes; cb() when it changed
//   RonScore.game(sport, away, home, startMs)   its row, or null: { m, t, p, n, c: [home spread, total], b: [...] } (the odds branch's lines.mjs mainOf)
//   RonScore.lines(row)                 { sp, tot, mlH, mlA }: the spread and total most books hang and the middle moneyline, for a header or a rail
//   RonScore.card({ away, home, our, model, row, espn, pre, how })   Ours / Market / Blend, or ''
//   RonScore.soccer({ away, home, our, line, model })   the same for soccer: goals, win / draw / win, over 2.5, both score, the likeliest score
//   RonScore.books({ away, home, row })  every book's spread, total or moneyline, or ''
// Everything is read off two numbers, each team's expected points. The close beats ours, so: no EV, no green on it, nothing in Ron's Plays.
(function () {
  'use strict';
  const G = {}, esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const imp = (o) => o > 0 ? 100 / (o + 100) : -o / (-o + 100), f1 = (x) => x.toFixed(1), sgn = (x) => x === 0 ? 'PK' : (x > 0 ? '+' : '−') + Math.abs(x);
  const Phi = (z) => { const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2), y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z / 2); return z >= 0 ? (1 + y) / 2 : (1 - y) / 2; };
  // names for before the odds board has loaded (odds-live.js knows them after that)
  const NAME = { draftkings: 'DraftKings', fanduel: 'FanDuel', betmgm: 'BetMGM', caesars: 'Caesars', betrivers: 'BetRivers', fanatics: 'Fanatics', bet365: 'bet365', thescore: 'theScore Bet', circa: 'Circa', hard_rock: 'Hard Rock Bet', novig: 'Novig', prophetx: 'ProphetX', kalshi: 'Kalshi', polymarket_us: 'Polymarket US', cdna: 'Crypto.com', '4cx': '4Cx', betopenly: 'BetOpenly', pinnacle: 'Pinnacle', bovada: 'Bovada', betonline: 'BetOnline' };
  const nm = (b) => { const n = window.RonLive?.book?.(b); return n && n !== b ? n : NAME[b] || b; };
  let tab = 'sp', css = false;
  function style() {
    if (css) return; css = true; const s = document.createElement('style');
    s.textContent = `.fs { position: relative; margin-bottom: 1.1rem; border: 1px solid color-mix(in srgb, var(--accent) 34%, var(--border)); border-radius: 18px; padding: 1rem 1.1rem 0.9rem; font-family: var(--font-b); font-variant-numeric: tabular-nums;
  background: radial-gradient(120% 130% at 0% 0%, color-mix(in srgb, var(--ca) 20%, transparent), transparent 46%), radial-gradient(120% 130% at 100% 0%, color-mix(in srgb, var(--ch) 20%, transparent), transparent 46%), var(--surface1); }
.fs-tag { display: block; width: max-content; margin: 0 auto 0.5rem; padding: 0.22rem 0.7rem; border-radius: 999px; font-size: 0.68rem; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; color: var(--accent); background: color-mix(in srgb, var(--accent) 15%, transparent); }
.fs-score { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 0.9rem; }
.fs-t { display: flex; align-items: center; gap: 0.7rem; min-width: 0; }
.fs-t.h { flex-direction: row-reverse; }
.fs-t img { width: 44px; height: 44px; object-fit: contain; flex-shrink: 0; }
.fs-t span { font: 700 0.95rem var(--font-d); color: var(--muted); }
.fs-t b { margin-left: auto; font: 700 2.7rem/1 var(--font-d); color: var(--muted); }
.fs-t.h b { margin: 0 auto 0 0; }
.fs-t.w b, .fs-t.w span { color: var(--text-strong); }
.fs-dash { width: 14px; height: 3px; border-radius: 2px; background: var(--border2, var(--border)); }
.fs-say { text-align: center; margin: 0.5rem 0 0.85rem; font-size: 0.86rem; color: var(--text); }
.fs-say b { color: var(--text-strong); }
.fs-bar { display: flex; gap: 3px; height: 12px; }
.fs-bar i { display: block; min-width: 4px; border-radius: 4px; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 16%, transparent); }
.fs-bar i:first-child { border-radius: 999px 4px 4px 999px; } .fs-bar i:last-child { border-radius: 4px 999px 999px 4px; }
.fs-pct { display: flex; justify-content: space-between; margin-top: 0.35rem; font-size: 0.78rem; color: var(--muted); }
.fs-pct b { color: var(--text-strong); font-size: 0.95rem; }
.fs-tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.55rem; margin-top: 0.95rem; }
.fs-tile { min-width: 0; border: 1px solid var(--border); border-radius: 12px; padding: 0.55rem 0.7rem 0.5rem; background: var(--surface0, transparent); }
.fs-tile > small { display: block; font-size: 0.72rem; font-weight: 600; color: var(--muted); }
.fs-tile > b { display: block; margin: 0.05rem 0 0.4rem; font: 700 1.3rem/1.2 var(--font-d); color: var(--text-strong); white-space: nowrap; }
.fs-tile > b em { font: 600 0.78rem var(--font-b); color: var(--muted); }
.fs-tile div { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 0.4rem; padding-top: 0.22rem; font-size: 0.74rem; color: var(--muted); }
.fs-tile div span:last-child { color: var(--text); font-weight: 600; white-space: nowrap; }
.fs-note { margin-top: 0.75rem; font-size: 0.7rem; line-height: 1.5; color: var(--dim); }
.fs-note summary { cursor: pointer; font-weight: 600; color: var(--muted); }
.fs-note p { margin: 0.35rem 0 0; }
@media (max-width: 560px) { .fs { padding: 0.8rem 0.75rem 0.7rem; } .fs-score { gap: 0.45rem; } .fs-t { gap: 0.4rem; } .fs-t img { width: 30px; height: 30px; } .fs-t span { display: none; } .fs-t b { font-size: 2.1rem; } .fs-tiles { gap: 0.4rem; } .fs-tile { padding: 0.45rem 0.5rem; } .fs-tile > b { font-size: 1.02rem; } .fs-tile > b em { display: block; font-size: 0.68rem; line-height: 1.2; } .fs-tile div { font-size: 0.68rem; } }
.fsc-note { margin-top: 0.4rem; font-size: 0.68rem; line-height: 1.5; color: var(--dim); }
.fsb { margin-bottom: 1rem; }
.fsb-t { display: flex; gap: 0.35rem; margin-bottom: 0.4rem; }
.fsb-t button { font: 600 0.72rem var(--font-b); padding: 0.4rem 0.8rem; border-radius: 999px; border: 1px solid var(--border); background: transparent; color: var(--muted); cursor: pointer; }
.fsb-t button.on { background: var(--accent); border-color: var(--accent); color: #fff; }
.fsb-r { display: grid; grid-template-columns: minmax(0, 1.2fr) repeat(2, minmax(0, 1fr)); gap: 0.4rem; align-items: center; padding: 0.28rem 0; border-top: 1px solid var(--border); font: 500 0.84rem var(--font-b); font-variant-numeric: tabular-nums; color: var(--muted); }
.fsb-r > span:not(:first-child) { text-align: right; }
.fsb-r > span:first-child { display: flex; align-items: center; gap: 0.4rem; min-width: 0; color: var(--text); font-family: var(--font-b); }
.fsb-r > span:first-child i { font-style: normal; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fsb-r .ol-lg { width: 16px; height: 16px; border-radius: 4px; flex-shrink: 0; object-fit: contain; margin: 0; }
.fsb-r > span { word-spacing: 0.35em; } .fsb-r > span:first-child { word-spacing: normal; }
.fsb-r b { color: var(--text-strong); padding: 0.14rem 0.45rem; margin-right: -0.45rem; border-radius: 7px; background: color-mix(in srgb, var(--accent) 16%, transparent); }
.fsb-r.fsb-h { border-top: 0; font: 600 0.64rem var(--font-b); letter-spacing: 0.08em; text-transform: uppercase; }`;
    document.head.appendChild(s);
  }
  async function load(sport, cb) {
    style();
    const go = async () => { const was = JSON.stringify(G[sport] || []); G[sport] = await window.RonLive?.gameLines?.(sport) || []; if (JSON.stringify(G[sport]) !== was) cb?.(); };
    setInterval(() => { if (!document.hidden) go(); }, 5 * 60e3); await go();
  }
  const game = (sport, away, home, start) => Date.now() < start ? (G[sport] || []).find((r) => r.h === home && r.a === away && Math.abs(Date.parse(r.s) - start) < 12 * 3600e3) || null : null;
  const mid = (a) => { a = a.filter((x) => x != null).sort((x, y) => imp(x) - imp(y)); return a.length ? a[a.length >> 1] : null; };
  function lines(r) { return r?.b ? { sp: r.c[0], tot: r.c[1], mlH: mid(r.b.map((x) => x[7])), mlA: mid(r.b.map((x) => x[8])) } : null; }

  // a team's colour that shows on this theme's background: its first, else its second, else a neutral
  const rgb = (h) => { const m = /^#?([0-9a-f]{6})/i.exec(h || ''); return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null; };
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  function colours(away, home) {
    const dark = document.documentElement.getAttribute('data-theme') !== 'light', bg = dark ? 0.008 : 1, con = (c) => { const l = lum(c); return (Math.max(l, bg) + 0.05) / (Math.min(l, bg) + 0.05); };
    const opts = (ab) => [].concat(window.ronTeamColor?.(ab) || []).filter((h) => rgb(h) && con(rgb(h)) >= 1.9), far = (x, y) => rgb(x).reduce((t, v, i) => t + Math.abs(v - rgb(y)[i]), 0) > 110;
    const h = opts(home)[0] || 'var(--accent)', a = opts(away).find((x) => h[0] !== '#' || far(x, h)) || 'var(--muted)'; return [a, h];
  }
  // the card itself: our score, our win chance, then a tile per market with ours big and the market's and the blend under it
  function draw({ away, home, logo, C, d, bar, say, tiles, tag, note }) {
    const [ca, ch] = colours(away, home), u = C[0], A = esc(away), H = esc(home), side = (ab, v, o, cls) => `<div class="fs-t ${cls}${+v.toFixed(d) >= +o.toFixed(d) ? ' w' : ''}">${logo?.(ab) || ''}<span>${esc(ab)}</span><b>${v.toFixed(d)}</b></div>`;
    return `<div class="fs" style="--ca:${ca};--ch:${ch}"><span class="fs-tag">${tag}</span>${u.a == null ? '' : `<div class="fs-score">${side(away, u.a, u.h, 'a')}<span class="fs-dash"></span>${side(home, u.h, u.a, 'h')}</div>`}
      ${say ? `<div class="fs-say">${say}</div>` : ''}<div class="fs-bar">${bar.map((x, i) => `<i style="flex:${x.p.toFixed(4)};background:${x.c || (i ? ch : ca)}"></i>`).join('')}</div><div class="fs-pct">${bar.map((x) => `<span>${x.n} <b>${x.r}%</b></span>`).join('')}</div>
      ${tiles.length ? `<div class="fs-tiles">${tiles.map(([k, f]) => `<div class="fs-tile"><small>${k}</small><b>${f(u, 1)}</b>${C.slice(1).map((c) => `<div><span>${c.k}</span><span>${f(c)}</span></div>`).join('')}</div>`).join('')}</div>` : ''}
      <details class="fs-note"><summary>How this works</summary><p>${note}</p></details></div>`;
  }
  const TRUST = 'The closing line has been closer than ours, so read it as a second opinion, not an edge.';

  function card({ away, home, our, model, row, espn, pre = true, how, logo, unit = 'points' }) {
    style(); if (!model || (!our && row?.p == null && !(row?.m != null && row?.t != null))) return '';
    const R = (k, a, h, p) => ({ k, a, h, p: p ?? Phi((h - a) / model.sdW) }), w = model.w;
    const src = row && row.m != null && row.t != null ? { a: (row.t - row.m) / 2, h: (row.t + row.m) / 2, p: row.p, n: row.n } : espn;
    const us = our ? R('Ours', our.a, our.h) : null, mk = src ? R('Market', src.a, src.h, src.p) : row?.p != null ? { k: 'Market', p: row.p } : null;
    const bl = src && us ? R('Blend', w * us.a + (1 - w) * mk.a, w * us.h + (1 - w) * mk.h, w * us.p + (1 - w) * mk.p) : null, C = [us, mk, bl].filter(Boolean), A = esc(away), H = esc(home), u = C[0];
    const fav = (c) => { const m = c.h - c.a; return Math.abs(m) < 0.05 ? 'Even' : `${m > 0 ? H : A} −${f1(Math.abs(m))}`; }, up = u.p >= 0.5, rh = Math.round(u.p * 100);
    const win = (c, big) => { const p = up ? c.p : 1 - c.p; return `${Math.round(p * 100)}% ${big ? `<em>${Odds.am(p)}</em>` : Odds.am(p)}`; }, na = (f) => (c, b) => c.a == null ? '—' : f(c, b);
    const m = u.a == null ? 0 : u.h - u.a, say = u.a == null ? 'Only win prices are up so far. Our own score is added closer to the game.' : Math.abs(m) < 0.05 ? 'Dead even' : `<b>${m > 0 ? H : A}</b> by <b>${f1(Math.abs(m))}</b>, <b>${f1(u.a + u.h)}</b> total ${unit}`;
    return draw({ away, home, logo, C, d: 1, say, tag: us ? (pre ? 'Our projection' : 'Our projection before the game') : 'Market', bar: [{ n: A, p: 1 - u.p, r: 100 - rh }, { n: H, p: u.p, r: rh }],
      tiles: u.a == null ? [] : [['Spread', na(fav)], ['Total', na((c) => f1(c.a + c.h))], [`${up ? H : A} to win`, win]],
      note: `${us ? `${how} There's no betting line in it. ` : ''}${src ? `Market is ${src.n ? `the middle of up to ${src.n} books` : 'the posted line'}. ${bl ? `Blend is ${Math.round(100 * (1 - w))}% market. ` : ''}` : mk ? 'Market is the middle of the books with a win price up. ' : ''}${us ? TRUST : ''}` });
  }

  // Soccer: two scores make win / draw / win, the total and the exact scores (Poisson, with a tilt that gives draws their due)
  function table(h, a, rho) {
    const p = (l) => { const o = [Math.exp(-l)]; for (let i = 1; i < 11; i++) o.push(o[i - 1] * l / i); return o; }, H = p(h), A = p(a), M = []; let s = 0;
    for (let i = 0; i < 11; i++) for (let j = 0; j < 11; j++) { const t = i + j === 0 ? 1 + h * a * rho : i === 0 && j === 1 ? 1 - h * rho : i === 1 && j === 0 ? 1 - a * rho : i === 1 && j === 1 ? 1 + rho : 1, x = H[i] * A[j] * t; s += x; M.push([i, j, x]); }
    const o = { pH: 0, pD: 0, pA: 0, o25: 0, both: 0, top: null }; for (const m of M) { const x = m[2] /= s; o[m[0] > m[1] ? 'pH' : m[0] === m[1] ? 'pD' : 'pA'] += x; if (m[0] + m[1] > 2) o.o25 += x; if (m[0] && m[1]) o.both += x; if (!o.top || x > o.top[2]) o.top = m; } return o;
  }
  /** our = { h, a, xi }, line = { impHome, impAway, pHome, pDraw, pAway } (one book's, off ESPN), model = { rho, w }. */
  function soccer({ away, home, our, line, model, pre = true, logo }) {
    style(); if (!our || !model) return ''; const w = model.w, C = [{ k: 'Ours', a: our.a, h: our.h, ...table(our.h, our.a, model.rho) }];
    if (line?.impHome != null && line.pHome != null) { const t = table(line.impHome, line.impAway, model.rho), m = { k: 'Market', a: line.impAway, h: line.impHome, ...t, pH: line.pHome, pD: line.pDraw, pA: line.pAway }, u = C[0], x = (k) => w * u[k] + (1 - w) * m[k], b = table(x('h'), x('a'), model.rho); C.push(m, { k: 'Blend', ...b, ...Object.fromEntries(['a', 'h', 'pH', 'pD', 'pA', 'o25', 'both'].map((k) => [k, x(k)])) }); }
    const A = esc(away), H = esc(home), u = C[0], pc = (k) => (c, big) => `${Math.round(c[k] * 100)}% ${big ? `<em>${Odds.am(c[k])}</em>` : Odds.am(c[k])}`, ra = Math.round(u.pA * 100), rh = Math.round(u.pH * 100);
    return draw({ away, home, logo, C, d: 2, tag: pre ? (our.xi ? 'Our projection, lineups in' : 'Our projection') : 'Our projection before kickoff', say: `Likeliest score <b>${A} ${u.top[1]}, ${H} ${u.top[0]}</b> (${Math.round(u.top[2] * 100)}%)`,
      bar: [{ n: A, p: u.pA, r: ra }, { n: 'Draw', p: u.pD, r: 100 - ra - rh, c: 'color-mix(in srgb, var(--muted) 55%, transparent)' }, { n: H, p: u.pH, r: rh }],
      tiles: [[`${A} win`, pc('pA')], ['Draw', pc('pD')], [`${H} win`, pc('pH')], ['Total goals', (c) => (c.a + c.h).toFixed(2)], ['Over 2.5', pc('o25')], ['Both score', pc('both')]],
      note: `Expected goals in 90 minutes, from both clubs' goals and shots for and against in every competition, home field and how strong each league is${our.xi ? ', and the lineups' : '; the lineups join about an hour before kickoff'}. There's no betting line in it. ${C.length > 1 ? `Market is the posted line. Blend is ${Math.round(100 * (1 - w))}% market. ` : ''}${TRUST}` });
  }

  // the best number for each side, then the best price at it, among the books in your list
  function books({ away, home, row, sport }) {
    style(); if (!row?.b?.length) return '';
    const mine = (b) => window.RonLive?.useBook?.(b) ?? true, B = row.b.filter((x) => mine(x[0])), has = { sp: B.some((x) => x[1] != null), to: B.some((x) => x[4] != null), ml: B.some((x) => x[7] != null) }, T = has[tab] ? tab : Object.keys(has).find((k) => has[k]);
    if (!T) return '';
    const cut = { sp: (x) => x[1] == null ? null : [[-x[1], x[3]], [x[1], x[2]]], to: (x) => x[4] == null ? null : [[x[4], x[5]], [x[4], x[6]]], ml: (x) => x[7] == null ? null : [[null, x[8]], [null, x[7]]] }[T];
    const cost = (b, o) => window.RonLive?.cost?.(b, o, sport) ?? imp(o), L = B.map((x) => [x[0], cut(x)?.map((p) => [...p, cost(x[0], p[1])])]).filter((x) => x[1]), up = (i) => T === 'to' && i === 0 ? -1 : 1, better = (i, p, q) => ((p[0] ?? 0) - (q[0] ?? 0)) * up(i) || q[2] - p[2];
    const best = [0, 1].map((i) => L.reduce((a, x) => !a || better(i, x[1][i], a) > 0 ? x[1][i] : a, null)), top = (i, p) => Math.abs(better(i, p, best[i])) < 1e-9;
    L.sort((x, y) => (top(0, y[1][0]) + top(1, y[1][1])) - (top(0, x[1][0]) + top(1, x[1][1])) || nm(x[0]).localeCompare(nm(y[0])));
    const cell = (i, p) => { const v = `${T === 'ml' ? '' : T === 'to' ? p[0] + ' ' : sgn(p[0]) + ' '}<em style="font-style:normal">${Odds.px(p[1])}</em>`; return `<span>${top(i, p) ? `<b title="Best">${v}</b>` : v}</span>`; };
    return `<div class="fsb"><div class="fsb-t">${[['sp', 'Spread'], ['to', 'Total'], ['ml', 'Moneyline']].filter(([k]) => has[k]).map(([k, n]) => `<button class="${k === T ? 'on' : ''}" onclick="RonScore.pick('${k}')">${n}</button>`).join('')}</div>
      <div class="fsb-r fsb-h"><span>Book</span><span>${T === 'to' ? 'Over' : esc(away)}</span><span>${T === 'to' ? 'Under' : esc(home)}</span></div>
      ${L.map(([b, c]) => `<div class="fsb-r"><span>${window.RonLive?.logo?.(b) || ''}<i>${esc(nm(b))}</i></span>${c.map((p, i) => cell(i, p)).join('')}</div>`).join('')}
      <div class="fsc-note">Each book's own main line, as posted. Bold is the best number for that side, then the best price at it once an exchange's fee is in.</div></div>`;
  }
  let redraw = null;
  window.RonScore = { load, game, lines, card, books, soccer, pick: (k) => { tab = k; redraw?.(); }, onPick: (f) => { redraw = f; }, phi: Phi };
})();
