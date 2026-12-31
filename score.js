// Final scores and game lines on the Schedule (12/31, NBA, NFL and NHL): our own score beside the market's and a blend, and every book's lines.
//   RonScore.load(sport, cb)            the market's own score per game (odds-live.js gameLines), now and every 5 minutes; cb() when it changed
//   RonScore.game(sport, away, home, startMs)   its row, or null: { m, t, p, n, c: [home spread, total], b: [...] } (the odds branch's lines.mjs mainOf)
//   RonScore.lines(row)                 { sp, tot, mlH, mlA }: the spread and total most books hang and the middle moneyline, for a header or a rail
//   RonScore.card({ away, home, our, model, row, espn, pre, how })   Ours / Market / Blend, or ''
//   RonScore.soccer({ away, home, our, line, model })   the same for soccer: goals, win / draw / win, over 2.5, both score, the likeliest score
//   RonScore.hockey({ away, home, our, model, row, line, pre })   the same for hockey: winner, total, puck line, overtime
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
.fsb-r.fsb-4 { grid-template-columns: minmax(0, 1.25fr) 1fr 1fr 1fr; }
.fsb-r small { color: var(--muted); font-size: 0.85em; }
.fsb-px { display: flex; align-items: center; justify-content: flex-end; gap: 0.4rem; }
@media (max-width: 560px) { .fsb-4 small { display: block; line-height: 1.1; } }
.fsb-sc { font-weight: 700; color: var(--text-strong); }
.fsb-more { width: 100%; margin-top: 0.5rem; padding: 0.5rem; border: 1px solid var(--border); border-radius: 10px; background: none; color: var(--text); font: 600 0.78rem var(--font-b); cursor: pointer; }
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
  function table(h, a, rho, each) {
    const p = (l) => { const o = [Math.exp(-l)]; for (let i = 1; i < 11; i++) o.push(o[i - 1] * l / i); return o; }, H = p(h), A = p(a), M = []; let s = 0;
    for (let i = 0; i < 11; i++) for (let j = 0; j < 11; j++) { const t = i + j === 0 ? 1 + h * a * rho : i === 0 && j === 1 ? 1 - h * rho : i === 1 && j === 0 ? 1 - a * rho : i === 1 && j === 1 ? 1 + rho : 1, x = H[i] * A[j] * t; s += x; M.push([i, j, x]); }
    const o = { pH: 0, pD: 0, pA: 0, o25: 0, both: 0, top: null }; for (const m of M) { const x = m[2] /= s; o[m[0] > m[1] ? 'pH' : m[0] === m[1] ? 'pD' : 'pA'] += x; if (m[0] + m[1] > 2) o.o25 += x; if (m[0] && m[1]) o.both += x; if (!o.top || x > o.top[2]) o.top = m; each?.(m[0], m[1], x); } return o;
  }
  /** our = { h, a, xi }, row = the market's own (gameLines('soccer')), line = the one posted line, for when no books are up. */
  function soccer({ away, home, our, row, line, model, pre = true, logo }) {
    style(); if (!our || !model) return ''; const w = model.w, C = [{ k: 'Ours', a: our.a, h: our.h, ...table(our.h, our.a, model.rho) }];
    const L = row?.l ? { h: row.l[0], a: row.l[1], p: row.r, o25: row.o25, both: row.bt, n: row.n } : line?.impHome != null && line.pHome != null ? { h: line.impHome, a: line.impAway, p: [line.pHome, line.pDraw, line.pAway] } : null;
    if (L) { const t = table(L.h, L.a, model.rho), m = { k: 'Market', a: L.a, h: L.h, ...t, pH: L.p[0], pD: L.p[1], pA: L.p[2], o25: L.o25 ?? t.o25, both: L.both ?? t.both }, u = C[0], x = (k) => w * u[k] + (1 - w) * m[k], b = table(x('h'), x('a'), model.rho); C.push(m, { k: 'Blend', ...b, ...Object.fromEntries(['a', 'h', 'pH', 'pD', 'pA', 'o25', 'both'].map((k) => [k, x(k)])) }); }
    const A = esc(away), H = esc(home), u = C[0], pc = (k) => (c, big) => `${Math.round(c[k] * 100)}% ${big ? `<em>${Odds.am(c[k])}</em>` : Odds.am(c[k])}`, ra = Math.round(u.pA * 100), rh = Math.round(u.pH * 100);
    return draw({ away, home, logo, C, d: 2, tag: pre ? (our.xi ? 'Our projection, lineups in' : 'Our projection') : 'Our projection before kickoff', say: `Likeliest score <b>${A} ${u.top[1]}, ${H} ${u.top[0]}</b> (${Math.round(u.top[2] * 100)}%)`,
      bar: [{ n: A, p: u.pA, r: ra }, { n: 'Draw', p: u.pD, r: 100 - ra - rh, c: 'color-mix(in srgb, var(--muted) 55%, transparent)' }, { n: H, p: u.pH, r: rh }],
      tiles: [[`${A} win`, pc('pA')], ['Draw', pc('pD')], [`${H} win`, pc('pH')], ['Total goals', (c) => (c.a + c.h).toFixed(2)], ['Over 2.5', pc('o25')], ['Both score', pc('both')]],
      note: `Expected goals in 90 minutes, from both clubs' goals and shots for and against in every competition, home field and how strong each league is${our.xi ? ', and the lineups' : '; the lineups join about an hour before kickoff'}. There's no betting line in it. ${L ? `Market is ${L.n ? `the middle of up to ${L.n} books` : 'the posted line'}. Blend is ${Math.round(100 * (1 - w))}% market. ` : ''}${TRUST}` });
  }
  /** Soccer's books: exact scores (ours beside the market's, with the best price), then each book's result, total and both teams to score. */
  let stab = 'cs', smore = false;
  function soccerBooks({ away, home, our, row, model }) {
    style(); if (!row?.b?.length) return '';
    const mine = (b) => window.RonLive?.useBook?.(b) ?? true, cost = (b, o) => window.RonLive?.cost?.(b, o, 'soccer') ?? imp(o), B = row.b.filter((x) => mine(x[0])), lg = (b) => window.RonLive?.logo?.(b) || '', any = (i) => B.some((x) => x[i] != null);
    const CS = (row.cs || []).map(([k, p, n, all]) => [k, p, all.filter((x) => mine(x[0])).sort((x, y) => cost(x[0], x[1]) - cost(y[0], y[1]))[0]]), has = { cs: CS.some((x) => x[2]), r: any(1), to: any(5), bt: any(7) }, T = has[stab] ? stab : Object.keys(has).find((k) => has[k]); if (!T) return '';
    const names = { cs: 'Exact score', r: 'Result', to: 'Total', bt: 'Both score' }, tabs = `<div class="fsb-t">${Object.keys(has).filter((k) => has[k]).map((k) => `<button class="${k === T ? 'on' : ''}" onclick="RonScore.pickS('${k}')">${names[k]}</button>`).join('')}</div>`;
    if (T === 'cs') {
      const M = our && model ? score2(our.h, our.a, model.rho) : null, pct = (p) => p == null ? '—' : `${(p * 100).toFixed(1)}% <small>${Odds.am(p)}</small>`, S = smore ? CS : CS.slice(0, 8);
      return `<div class="fsb">${tabs}<div class="fsb-r fsb-h fsb-4"><span>${esc(away)} – ${esc(home)}</span><span>Ours</span><span>Market</span><span>Best price</span></div>
        ${S.map(([k, p, o]) => { const [h, a] = k.split('-'); return `<div class="fsb-r fsb-4"><span class="fsb-sc">${a} – ${h}</span><span>${pct(M?.[k])}</span><span>${pct(p)}</span><span class="fsb-px">${o ? `${lg(o[0])}${Odds.px(o[1])}` : '—'}</span></div>`; }).join('')}
        ${CS.length > 8 ? `<button class="fsb-more" onclick="RonScore.moreS()">${smore ? 'Show fewer' : `Show all ${CS.length} scores`}</button>` : ''}
        <div class="fsc-note">The score after 90 minutes and stoppage time, ${esc(away)}'s goals first. Books keep a big cut on these (often a quarter or more), so a price longer than Ours isn't rare and isn't proof of value.</div></div>`;
    }
    const cut = { r: (x) => [x[3], x[2], x[1]], to: (x) => [x[5], x[6]], bt: (x) => [x[7], x[8]] }[T], heads = { r: [esc(away), 'Draw', esc(home)], to: [`Over ${row.b[0][4]}`, `Under ${row.b[0][4]}`], bt: ['Yes', 'No'] }[T], L = B.map((x) => [x[0], cut(x)]).filter((x) => x[1].every((o) => o != null));
    const best = heads.map((_, i) => Math.min(...L.map((x) => cost(x[0], x[1][i])))), top = (x, i) => cost(x[0], x[1][i]) < best[i] + 1e-9, n = (x) => x[1].filter((_, i) => top(x, i)).length; L.sort((x, y) => n(y) - n(x) || nm(x[0]).localeCompare(nm(y[0])));
    return `<div class="fsb">${tabs}<div class="fsb-r fsb-h${T === 'r' ? ' fsb-4' : ''}"><span>Book</span>${heads.map((x) => `<span>${x}</span>`).join('')}</div>
      ${L.map((x) => `<div class="fsb-r${T === 'r' ? ' fsb-4' : ''}"><span>${lg(x[0])}<i>${esc(nm(x[0]))}</i></span>${x[1].map((o, i) => `<span>${top(x, i) ? `<b title="Best">${Odds.px(o)}</b>` : Odds.px(o)}</span>`).join('')}</div>`).join('')}
      <div class="fsc-note">90 minutes and stoppage time only. Bold is the best price once an exchange's fee is in.</div></div>`;
  }
  const score2 = (h, a, rho) => { const o = {}; table(h, a, rho, (i, j, x) => { o[`${i}-${j}`] = x; }); return o; };

  // Hockey: each side's regulation goals make the winner, total, puck line and overtime. The tables are scripts/nhl-score.js's `chances`
  // (research/nhl_score_parity.mjs keeps the two the same).
  function rink(h, a, M) {
    const N = 13, p = (l) => { const o = [Math.exp(-l)]; for (let i = 1; i < N; i++) o.push(o[i - 1] * l / i); return o; }, H = p(h), A = p(a), T = []; let z = 0;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { const x = H[i] * A[j] * (M.tie[Math.abs(i - j)] ?? 1); z += x; T.push([i, j, x]); }
    const w = 1 / (1 + Math.exp(-M.ot * (h - a))), o = { h: 0, a: 0, win: 0, tie: 0, h15: 0, a15: 0, tot: new Array(2 * N).fill(0) };
    for (const [i, j, y] of T) { const x = y / z, t = i === j; o.h += x * (i + (t ? w : 0)); o.a += x * (j + (t ? 1 - w : 0)); o.win += t ? x * w : i > j ? x : 0; o.tie += t ? x : 0; if (i - j > 1.5) o.h15 += x; if (j - i > 1.5) o.a15 += x; o.tot[i + j + (t ? 1 : 0)] += x; }
    return o;
  }
  /** our = { h, a } and row.l = [h, a]: regulation goals; line = { h, a }: the posted line's, for when no books are up. model = { tie, ot, w }. */
  function hockey({ away, home, our, model, row, line, pre = true, logo }) {
    style(); const src = row?.l ? { h: row.l[0], a: row.l[1], p: row.p, n: row.n } : line; if (!model || (!our && !src)) return '';
    const A = esc(away), H = esc(home), w = model.w, L = row?.c?.[1] ?? 6.5, mk = (k, h, a, p) => { const x = rink(h, a, model); let u = 0, d = 0; x.tot.forEach((v, i) => { if (i > L) u += v; else if (i < L) d += v; }); return { ...x, k, p: p ?? x.win, ov: u / (u + d) }; };
    const us = our ? mk('Ours', our.h, our.a) : null, m = src ? mk('Market', src.h, src.a, src.p) : null, C = [us, m].filter(Boolean);
    if (us && m) { const x = (k) => w * us[k] + (1 - w) * m[k]; C.push({ k: 'Blend', ...Object.fromEntries(['h', 'a', 'p', 'ov', 'tie', 'h15', 'a15'].map((k) => [k, x(k)])) }); }
    const u = C[0], up = u.p >= 0.5, F = up ? H : A, rh = Math.round(u.p * 100), g = u.h - u.a, pc = (f) => (c, big) => { const v = f(c); return `${Math.round(v * 100)}% ${big ? `<em>${Odds.am(v)}</em>` : Odds.am(v)}`; };
    return draw({ away, home, logo, C, d: 1, tag: us ? (pre ? 'Our projection' : 'Our projection before the game') : 'Market', say: Math.abs(g) < 0.05 ? `Dead even, <b>${f1(u.h + u.a)}</b> total goals` : `<b>${g > 0 ? H : A}</b> by <b>${f1(Math.abs(g))}</b>, <b>${f1(u.h + u.a)}</b> total goals`,
      bar: [{ n: A, p: 1 - u.p, r: 100 - rh }, { n: H, p: u.p, r: rh }],
      tiles: [[`${F} to win`, pc((c) => up ? c.p : 1 - c.p)], ['Total goals', (c) => f1(c.h + c.a)], [`Over ${L}`, pc((c) => c.ov)], [`${A} −1.5`, pc((c) => c.a15)], [`${H} −1.5`, pc((c) => c.h15)], ['Goes to overtime', pc((c) => c.tie)]],
      note: `${us ? "Expected goals for each team, from both clubs' goals and shot quality for and against, the likely goalies, who's missing, rest and home ice. A shootout win counts as one goal, as it does at the books. There's no betting line in it. " : ''}${m ? `Market is ${src.n ? `the middle of up to ${src.n} books: the winner and total come from their prices, and the puck line and overtime follow from those` : 'the posted line'}. ` : ''}${us && m ? `Blend is ${Math.round(100 * (1 - w))}% market. ` : ''}${us ? TRUST : ''}` });
  }

  // the best number for each side, then the best price at it, among the books in your list
  function books({ away, home, row, sport, spread = 'Spread' }) {
    style(); if (!row?.b?.length) return '';
    const mine = (b) => window.RonLive?.useBook?.(b) ?? true, B = row.b.filter((x) => mine(x[0])), has = { sp: B.some((x) => x[1] != null), to: B.some((x) => x[4] != null), ml: B.some((x) => x[7] != null) }, T = has[tab] ? tab : Object.keys(has).find((k) => has[k]);
    if (!T) return '';
    const cut = { sp: (x) => x[1] == null ? null : [[-x[1], x[3]], [x[1], x[2]]], to: (x) => x[4] == null ? null : [[x[4], x[5]], [x[4], x[6]]], ml: (x) => x[7] == null ? null : [[null, x[8]], [null, x[7]]] }[T];
    const cost = (b, o) => window.RonLive?.cost?.(b, o, sport) ?? imp(o), L = B.map((x) => [x[0], cut(x)?.map((p) => [...p, cost(x[0], p[1])])]).filter((x) => x[1]), up = (i) => T === 'to' && i === 0 ? -1 : 1, better = (i, p, q) => ((p[0] ?? 0) - (q[0] ?? 0)) * up(i) || q[2] - p[2];
    const best = [0, 1].map((i) => L.reduce((a, x) => !a || better(i, x[1][i], a) > 0 ? x[1][i] : a, null)), top = (i, p) => Math.abs(better(i, p, best[i])) < 1e-9;
    L.sort((x, y) => (top(0, y[1][0]) + top(1, y[1][1])) - (top(0, x[1][0]) + top(1, x[1][1])) || nm(x[0]).localeCompare(nm(y[0])));
    const cell = (i, p) => { const v = `${T === 'ml' ? '' : T === 'to' ? p[0] + ' ' : sgn(p[0]) + ' '}<em style="font-style:normal">${Odds.px(p[1])}</em>`; return `<span>${top(i, p) ? `<b title="Best">${v}</b>` : v}</span>`; };
    return `<div class="fsb"><div class="fsb-t">${[['sp', spread], ['to', 'Total'], ['ml', 'Moneyline']].filter(([k]) => has[k]).map(([k, n]) => `<button class="${k === T ? 'on' : ''}" onclick="RonScore.pick('${k}')">${n}</button>`).join('')}</div>
      <div class="fsb-r fsb-h"><span>Book</span><span>${T === 'to' ? 'Over' : esc(away)}</span><span>${T === 'to' ? 'Under' : esc(home)}</span></div>
      ${L.map(([b, c]) => `<div class="fsb-r"><span>${window.RonLive?.logo?.(b) || ''}<i>${esc(nm(b))}</i></span>${c.map((p, i) => cell(i, p)).join('')}</div>`).join('')}
      <div class="fsc-note">Each book's own main line, as posted. Bold is the best number for that side, then the best price at it once an exchange's fee is in.</div></div>`;
  }
  let redraw = null;
  window.RonScore = { load, game, lines, mid, card, books, soccer, soccerBooks, hockey, row: (sport, id) => (G[sport] || []).find((r) => r.id === String(id)) || null, pickS: (k) => { stab = k; redraw?.(); }, moreS: () => { smore = !smore; redraw?.(); }, pick: (k) => { tab = k; redraw?.(); }, onPick: (f) => { redraw = f; }, phi: Phi };
})();
