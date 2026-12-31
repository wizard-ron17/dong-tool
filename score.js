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
    s.textContent = `.fsc { margin-bottom: 1rem; padding-bottom: 0.8rem; border-bottom: 1px solid var(--border); }
.fsc-r { display: grid; grid-template-columns: minmax(var(--c, 4.2rem), 1fr) repeat(var(--n), minmax(0, 1.35fr)); gap: 0.4rem; padding: 0.2rem 0; font-family: var(--font-m); font-size: 0.78rem; color: var(--text); }
.fsc-r > span:first-child { color: var(--muted); }
.fsc-r > span:not(:first-child) { text-align: right; }
.fsc-r em { font-style: normal; color: var(--muted); }
.fsc-h { font-family: var(--font-b); font-size: 0.64rem; letter-spacing: 0.08em; text-transform: uppercase; }
.fsc-note { margin-top: 0.4rem; font-size: 0.68rem; line-height: 1.5; color: var(--dim); }
.fsb { margin-bottom: 1rem; }
.fsb-t { display: flex; gap: 0.35rem; margin-bottom: 0.4rem; }
.fsb-t button { font: 600 0.72rem var(--font-b); padding: 0.4rem 0.8rem; border-radius: 999px; border: 1px solid var(--border); background: transparent; color: var(--muted); cursor: pointer; }
.fsb-t button.on { background: var(--accent); border-color: var(--accent); color: #fff; }
.fsb-r { display: grid; grid-template-columns: minmax(0, 1.2fr) repeat(2, minmax(0, 1fr)); gap: 0.4rem; align-items: center; padding: 0.28rem 0; border-top: 1px solid var(--border); font-family: var(--font-m); font-size: 0.78rem; color: var(--muted); }
.fsb-r > span:not(:first-child) { text-align: right; }
.fsb-r > span:first-child { display: flex; align-items: center; gap: 0.4rem; min-width: 0; color: var(--text); font-family: var(--font-b); }
.fsb-r > span:first-child i { font-style: normal; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fsb-r .ol-lg { width: 16px; height: 16px; border-radius: 4px; flex-shrink: 0; object-fit: contain; margin: 0; }
.fsb-r b { color: var(--text-strong); }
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

  function card({ away, home, our, model, row, espn, pre = true, how }) {
    style(); if (!model || (!our && row?.p == null && !(row?.m != null && row?.t != null))) return '';
    const R = (k, a, h, p) => ({ k, a, h, p: p ?? Phi((h - a) / model.sdW) }), w = model.w;
    const src = row && row.m != null && row.t != null ? { a: (row.t - row.m) / 2, h: (row.t + row.m) / 2, p: row.p, n: row.n } : espn;
    const us = our ? R('Ours', our.a, our.h) : null, mk = src ? R('Market', src.a, src.h, src.p) : row?.p != null ? { k: 'Market', p: row.p } : null;
    const bl = src && us ? R('Blend', w * us.a + (1 - w) * mk.a, w * us.h + (1 - w) * mk.h, w * us.p + (1 - w) * mk.p) : null, C = [us, mk, bl].filter(Boolean), A = esc(away), H = esc(home);
    const pts = (f) => (c) => c.a == null ? '—' : f(c), fav = (c) => { const m = c.h - c.a; return Math.abs(m) < 0.05 ? 'Even' : `${m > 0 ? H : A} −${f1(Math.abs(m))}`; }, win = (p, n) => `${n}% <em>${Odds.am(p)}</em>`;
    const L = [[A, pts((c) => f1(c.a))], [H, pts((c) => f1(c.h))], ['Spread', pts(fav)], ['Total', pts((c) => f1(c.a + c.h))], [`${A} win`, (c) => win(1 - c.p, 100 - Math.round(c.p * 100))], [`${H} win`, (c) => win(c.p, Math.round(c.p * 100))]].slice(C.some((c) => c.a != null) ? 0 : 4);
    return `<div class="fsc" style="--n:${C.length}"><div class="fsc-r fsc-h"><span>${pre ? 'Score' : 'Before'}</span>${C.map((c) => `<span>${c.k}</span>`).join('')}</div>
      ${L.map(([k, f]) => `<div class="fsc-r"><span>${k}</span>${C.map((c) => `<span>${f(c)}</span>`).join('')}</div>`).join('')}
      <div class="fsc-note">${us ? `${how} There's no betting line in it. ` : ''}${src ? `Market is ${src.n ? `the middle of up to ${src.n} books` : `${esc(src.book)}'s line`}. ${bl ? `Blend is ${Math.round(100 * (1 - w))}% market. ` : ''}` : mk ? 'Only win prices are up at enough books so far. ' : ''}${us ? 'The closing line has been closer than ours, so read it as a second opinion, not an edge.' : 'Our own score is added closer to the game.'}</div></div>`;
  }

  // Soccer: two scores make win / draw / win, the total and the exact scores (Poisson, with a tilt that gives draws their due)
  function table(h, a, rho) {
    const p = (l) => { const o = [Math.exp(-l)]; for (let i = 1; i < 11; i++) o.push(o[i - 1] * l / i); return o; }, H = p(h), A = p(a), M = []; let s = 0;
    for (let i = 0; i < 11; i++) for (let j = 0; j < 11; j++) { const t = i + j === 0 ? 1 + h * a * rho : i === 0 && j === 1 ? 1 - h * rho : i === 1 && j === 0 ? 1 - a * rho : i === 1 && j === 1 ? 1 + rho : 1, x = H[i] * A[j] * t; s += x; M.push([i, j, x]); }
    const o = { pH: 0, pD: 0, pA: 0, o25: 0, both: 0, top: null }; for (const m of M) { const x = m[2] /= s; o[m[0] > m[1] ? 'pH' : m[0] === m[1] ? 'pD' : 'pA'] += x; if (m[0] + m[1] > 2) o.o25 += x; if (m[0] && m[1]) o.both += x; if (!o.top || x > o.top[2]) o.top = m; } return o;
  }
  /** our = { h, a, xi }, line = { impHome, impAway, pHome, pDraw, pAway, book } (DraftKings' via ESPN), model = { rho, w }. */
  function soccer({ away, home, our, line, model, pre = true }) {
    style(); if (!our || !model) return ''; const w = model.w, C = [{ k: 'Ours', a: our.a, h: our.h, ...table(our.h, our.a, model.rho) }];
    if (line?.impHome != null && line.pHome != null) { const t = table(line.impHome, line.impAway, model.rho), m = { k: 'Market', a: line.impAway, h: line.impHome, ...t, pH: line.pHome, pD: line.pDraw, pA: line.pAway }, u = C[0], x = (k) => w * u[k] + (1 - w) * m[k], b = table(x('h'), x('a'), model.rho); C.push(m, { k: 'Blend', ...b, ...Object.fromEntries(['a', 'h', 'pH', 'pD', 'pA', 'o25', 'both'].map((k) => [k, x(k)])) }); }
    const A = esc(away), H = esc(home), pc = (k) => (c) => `${Math.round(c[k] * 100)}% <em>${Odds.am(c[k])}</em>`, g2 = (k) => (c) => c[k].toFixed(2);
    const L = [[A, g2('a')], [H, g2('h')], [`${A} win`, pc('pA')], ['Draw', pc('pD')], [`${H} win`, pc('pH')], ['Over 2.5', pc('o25')], ['Both score', pc('both')], ['Likeliest', (c) => `${c.top[1]}-${c.top[0]} <em>${Math.round(c.top[2] * 100)}%</em>`]];
    return `<div class="fsc" style="--n:${C.length};--c:5rem"><div class="fsc-r fsc-h"><span>${pre ? '90 min' : 'Before'}</span>${C.map((c) => `<span>${c.k}</span>`).join('')}</div>${L.map(([k, f]) => `<div class="fsc-r"><span>${k}</span>${C.map((c) => `<span>${f(c)}</span>`).join('')}</div>`).join('')}
      <div class="fsc-note">Ours comes from both clubs' goals and shots for and against in every competition, home field and how strong each league is${our.xi ? ', and tonight\'s lineups' : '; the lineups join about an hour before kickoff'}. There's no betting line in it. ${C.length > 1 ? `Market is ${esc(line.book || 'the book')}'s line. Blend is ${Math.round(100 * (1 - w))}% market. ` : ''}The closing line has been closer than ours, so read it as a second opinion, not an edge. Scores read ${A} first.</div></div>`;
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
