// Ron's Tools share cards: any board's top 10 as an image, drawn once here.
//
// The Compact view was the screenshot view; this replaces it. A board says
// what its card holds each time it renders, keyed by its toolbar's setter, and
// the toolbar's Share button (board.js uiView) opens it:
//
//   RonShare.set('setRc', () => ({
//     title: 'Receptions', sub: 'Week 4 · best line, fair odds',
//     rows: rows.map(r => ({ name, img, logo, line: 'CIN vs JAX · 6.3 proj', p: r.p, tag: 'o5.5' })),
//   }));
//   RonShare.open('setRc')        // what the Share button does
//
// rows: name, line (the small second line), p (the price, printed through
// Odds.am), tag (the line, e.g. "o5.5" or "Yes"), img (headshot URL), logo
// (team logo URL). A board without prices (Fantasy) passes big / small text
// instead of p. spec.text, if given, is the board's own "Copy as text". Only the first ten draw; text() lists the same ten.
// Pictures load cross-origin; one that won't (or would taint the canvas) is
// skipped rather than breaking the image.
//
// Ron's Plays (12/30, Ron: "find my self screenshotting that alot") has two of its own, since its rows are bets:
//   kind: 'bets'   rows: name, img, flag, side ['O 2.5', 'o' | 'u'], bet, line, then either price [book, name, price], fair [big, small]
//                  and big / small; or legs [{ role, side, book, bname, price, amt }] and big / small; or lines [[name, side, bet, price]]
//                  (a parlay) with price, fair, big / small. txt is its line in Copy as text. cols: the three headings
//   kind: 'pick'   one bet: hero (a bets row), boxes [[label, big, small]], books [[book, name, price, ev]]
// A spec may be a promise. Book logos are our own copies in /icons/books, and NHL pictures come through /nhl-img, because neither
// server allows its images on a canvas.
(function () {
  const CSS = `
  .rsc-btn { display: inline-flex; align-items: center; gap: 0.32rem; background: var(--surface1); border: 1px solid var(--border2); color: var(--text); font-family: var(--font-b); font-size: 0.717rem; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; padding: 0.34rem 0.66rem; border-radius: 7px; cursor: pointer; }
  .rsc-btn:hover { border-color: var(--accent); color: var(--accent); }
  .rsc-modal { max-width: 640px; padding: 1.1rem 1.1rem 1rem; }
  .rsc-img { display: block; width: 100%; border-radius: 10px; background: #070b14; min-height: 120px; }
  .rsc-acts { display: flex; flex-wrap: wrap; gap: 0.45rem; margin-top: 0.8rem; justify-content: center; }
  .rsc-act { background: var(--accent); color: #04170f; border: 1px solid var(--accent); border-radius: 8px; padding: 0.45rem 0.8rem; font: 700 0.78rem var(--font-b); cursor: pointer; }
  .rsc-act.alt { background: none; color: var(--text); border-color: var(--border2); }
  .rsc-note { margin-top: 0.6rem; text-align: center; color: var(--muted); font-size: 0.76rem; }
`;
  if (!document.getElementById('rsc-css')) document.head.insertAdjacentHTML('beforeend', `<style id="rsc-css">${CSS}</style>`);

  const C = { bg: '#070b14', card: '#0e1626', line: '#1c2740', text: '#eef3fb', muted: '#8d9bb2', dim: '#5d6b84' };
  const APP = (location.pathname.split('/')[1] || '').toLowerCase();
  const BRAND = { mlb: "Ron's Dong Tool", nfl: "Ron's Tud Tool", nhl: "Ron's Puck Tool", nba: "Ron's Hoop Tool", soccer: "Ron's Goal Tool", plays: "Ron's Plays" }[APP] || "Ron's Tools";
  const specs = {};
  let blob = null, cur = null;

  const accent = () => (getComputedStyle(document.documentElement).getPropertyValue('--accent') || '#35c96e').trim() || '#35c96e';
  const amOf = (p) => Odds.am(p);
  const pctOf = (p) => (p * 100).toFixed(p < 0.1 ? 1 : 0) + '%';
  function loadImg(src) {
    return new Promise(res => {
      if (!src) return res(null);
      const im = new Image(); im.crossOrigin = 'anonymous';
      const t = setTimeout(() => res(null), 5000);
      // a picture whose server doesn't allow cross-origin use would taint the canvas and
      // block the export: test it on a scrap canvas and leave just that one out
      im.onload = () => { clearTimeout(t);
        try { const c = document.createElement('canvas'); c.width = c.height = 1; const g = c.getContext('2d'); g.drawImage(im, 0, 0, 1, 1); g.getImageData(0, 0, 1, 1); res(im); }
        catch (e) { res(null); } };
      im.onerror = () => { clearTimeout(t); res(null); };
      im.src = String(src).replace(/^https:\/\/assets\.nhle\.com\/(?=(mugs|logos)\/nhl\/)/, '/nhl-img/');
    });
  }
  const get = async (key) => { const s = specs[key]; try { return await (typeof s === 'function' ? s() : s); } catch (e) { console.error(e); return null; } };

  // ── Bets: Ron's Plays ──
  const F = (w, px, d) => `${w} ${px}px ${d ? "'Chakra Petch'" : "'Plus Jakarta Sans'"}, sans-serif`;
  const SIDE = { o: ['#b794f6', 'rgba(183,148,246,.16)'], u: ['#63b3ed', 'rgba(99,179,237,.16)'], w: ['#f0a94b', 'rgba(240,169,75,.16)'], g: [C.muted, 'rgba(141,155,178,.14)'], m: ['#fff', '#6a5af0'] };
  const FOOT_BETS = 'Prices move: check yours before you bet.';
  function kit(x) {
    const T = (s, px, py, font, fill, al = 'left', max = 0) => { x.font = font; x.fillStyle = fill; x.textAlign = al; s = String(s ?? '');
      if (max && x.measureText(s).width > max) { while (s.length > 2 && x.measureText(s + '…').width > max) s = s.slice(0, -1); s = s.trimEnd() + '…'; }
      x.fillText(s, px, py); const w = x.measureText(s).width; x.textAlign = 'left'; return w; };
    // a rounded tag, its text's baseline at py; returns the width it took
    const chip = (s, k, px, py, sz = 13) => { const [fg, bg] = SIDE[k] || SIDE.g; x.font = F(700, sz, true); const w = x.measureText(s).width + 12; x.fillStyle = bg; x.beginPath(); x.roundRect(px, py - sz - 1, w, sz + 6, 5); x.fill(); x.fillStyle = fg; x.fillText(s, px + 6, py); return w + 7; };
    const face = (im, name, px, py, s) => { x.save(); x.beginPath(); x.arc(px + s / 2, py + s / 2, s / 2, 0, Math.PI * 2); x.fillStyle = C.line; x.fill(); x.clip();
      if (im) { const w = im.naturalWidth, h = im.naturalHeight, side = Math.min(w, h); x.drawImage(im, (w - side) / 2, Math.min(h - side, h * 0.06), side, side, px, py, s, s); }
      else T(String(name || '').split(/\s+/).map(w => w[0]).filter(Boolean).slice(0, 2).join(''), px + s / 2, py + s * 0.62, F(700, s * 0.34, true), C.muted, 'center');
      x.restore(); };
    const logo = (im, name, px, py, s) => { x.save(); x.beginPath(); x.roundRect(px, py, s, s, s * 0.22); x.clip(); x.fillStyle = im ? '#fff' : C.line; x.fillRect(px, py, s, s);
      if (im) x.drawImage(im, px, py, s, s); else T(String(name || '?')[0], px + s / 2, py + s * 0.72, F(700, s * 0.6, true), C.text, 'center'); x.restore(); };
    return { T, chip, face, logo };
  }
  const canvas = async (W, H) => { const cv = document.createElement('canvas'); cv.width = W * 2; cv.height = H * 2; const x = cv.getContext('2d'); x.scale(2, 2);
    await Promise.all([document.fonts?.load?.("700 20px 'Chakra Petch'"), document.fonts?.load?.("600 16px 'Plus Jakarta Sans'"), document.fonts?.ready]);
    x.fillStyle = C.bg; x.fillRect(0, 0, W, H); x.textBaseline = 'alphabetic'; return [cv, x]; };
  const png = (cv) => new Promise((res, rej) => { try { cv.toBlob(b => b ? res(b) : rej(new Error('empty')), 'image/png'); } catch (e) { rej(e); } });
  const bookImg = (b) => window.RON_BOOK_LOGO?.[b] || null;
  async function pics(rows, books, on) {
    const M = new Map(), S = on ? [...new Set([...rows.map(r => r.img), ...books.map(bookImg)].filter(Boolean))] : [];
    await Promise.all(S.map(u => loadImg(u).then(im => M.set(u, im)))); return M;
  }
  const footer = (x, K, W, H, PAD, spec) => { x.fillStyle = C.line; x.fillRect(PAD, H - 44, W - PAD * 2, 1);
    K.T(spec.foot || FOOT_BETS, PAD, H - 19, F(500, 13), C.dim, 'left', W - PAD * 2 - 250); K.T(`dong-tool.netlify.app/${spec.path || APP}`, W - PAD, H - 19, F(700, 14, true), C.muted, 'right'); };

  async function drawBets(spec, withImages) {
    const rows = (spec.rows || []).slice(0, spec.max || 10), W = 940, PAD = 26, HEAD = 126, acc = accent(), hOf = (r) => r.lines ? 38 + r.lines.length * 27 : 80;
    const H = HEAD + rows.reduce((s, r) => s + hOf(r) + 8, rows.length ? 0 : 60) + 54, [cv, x] = await canvas(W, H), K = kit(x), { T } = K;
    const im = await pics(rows, rows.flatMap(r => [r.price?.[0], ...(r.legs || []).map(l => l.book)]).filter(Boolean), withImages);
    T(spec.title, PAD, 54, F(700, 33, true), C.text); T(spec.sub, PAD, 82, F(600, 16), C.muted, 'left', W - PAD * 2);
    T(BRAND, W - PAD, 54, F(700, 23, true), acc, 'right');
    const cP = 466, cF = spec.promo ? 752 : spec.two ? 775 : 716, c2 = spec.promo ? 396 : 420, cE = W - PAD - 16, hd = F(700, 12, true), [h1, h2, h3] = spec.cols || [];
    T((h1 || '').toUpperCase(), spec.two ? c2 : cP, HEAD - 10, hd, C.dim); T((h2 || '').toUpperCase(), cF, HEAD - 10, hd, C.dim, 'right'); T((h3 || '').toUpperCase(), cE, HEAD - 10, hd, C.dim, 'right');
    let y = HEAD;
    for (const r of rows) {
      const h = hOf(r), mid = y + h / 2; x.fillStyle = C.card; x.beginPath(); x.roundRect(PAD, y, W - PAD * 2, h, 11); x.fill();
      if (r.lines) {
        r.lines.forEach(([n, side, bet, price], i) => { const ly = y + 28 + i * 27; let lx = PAD + 16; T(price, cP - 26, ly, F(700, 15, true), C.muted, 'right'); lx += T(n, lx, ly, F(700, 16), C.text, 'left', 190) + 9; if (side) lx += K.chip(side[0], side[1], lx, ly); T(bet, lx, ly, F(500, 14), C.muted, 'left', cP - 90 - lx); });
        T(r.line, PAD + 16, y + h - 13, F(500, 12.5), C.dim, 'left', cP - PAD - 40);
      } else {
        const nx = PAD + 78, max = (r.legs ? c2 - 12 : cP - 14) - nx; K.face(im.get(r.img), r.name, PAD + 14, y + 14, 52);
        const nw = T(r.name, nx, y + 28, F(700, 18.5), C.text, 'left', max - (r.flag ? 80 : 0)); if (r.flag) K.chip(r.flag, r.flagK || 'w', nx + nw + 8, y + 27, 11);
        let bx = nx; if (r.side) bx += K.chip(r.side[0], r.side[1], bx, y + 49); T(r.bet, bx, y + 49, F(600, 14.5), C.text, 'left', nx + max - bx);
        T(r.line, nx, y + 68, F(500, 12.5), C.muted, 'left', max);
      }
      if (r.legs) r.legs.forEach((l, i) => { const ly = y + 32 + i * 30; let lx = c2; if (l.role) { K.chip(l.role, 'g', lx, ly, 11); lx += 62; } if (l.side) K.chip(l.side[0], l.side[1], lx, ly); lx += 66; K.logo(im.get(bookImg(l.book)), l.bname, lx, ly - 16, 21); const pw = T(l.price, lx + 29, ly, F(700, 18, true), C.text); T(l.bname, lx + 37 + pw, ly, F(500, 13), C.muted, 'left', cF - 40 - lx - 45 - pw); T(l.amt, cF, ly, F(700, 16, true), C.text, 'right'); });
      else {
        const [b, bn, px] = r.price; K.logo(im.get(bookImg(b)), bn, cP, mid - 15, 30); T(px, cP + 40, mid + 1, F(700, 23, true), C.text); T(bn, cP + 40, mid + 19, F(500, 12.5), C.muted, 'left', 90);
        T(r.fair[0], cF, mid + 1, F(700, 20, true), C.text, 'right'); T(r.fair[1], cF, mid + 19, F(500, 11.5), C.muted, 'right');
      }
      T(r.big, cE, mid + 2, F(700, 25, true), r.dull ? C.text : acc, 'right'); T(r.small, cE, mid + 21, spec.promo ? F(700, 13.5) : F(500, 11.5), spec.promo ? acc : C.muted, 'right');
      y += h + 8;
    }
    if (!rows.length) T('Nothing on this board right now.', PAD, HEAD + 34, F(500, 18), C.muted);
    footer(x, K, W, H, PAD, spec); return png(cv);
  }

  async function drawPick(spec, withImages) {
    const r = spec.hero, bk = spec.books.slice(0, 6), W = 760, PAD = 30, n = Math.ceil(bk.length / 2), H = 330 + n * 46 + 50, acc = accent(), [cv, x] = await canvas(W, H), K = kit(x), { T } = K;
    const im = await pics([r], [r.price[0], ...bk.map(b => b[0])], withImages);
    T(BRAND, W - PAD, 42, F(700, 20, true), acc, 'right'); T(spec.sub, PAD, 42, F(600, 14), C.muted);
    K.face(im.get(r.img), r.name, PAD, 64, 92);
    const nx = PAD + 112, nw = T(r.name, nx, 96, F(700, 27), C.text, 'left', 330); if (r.flag) K.chip(r.flag, 'w', nx + nw + 10, 94, 12);
    let bx = nx; if (r.side) bx += K.chip(r.side[0], r.side[1], bx, 124, 17); T(r.bet, bx, 124, F(600, 18), C.text, 'left', W - PAD - 190 - bx); T(r.line, nx, 149, F(500, 14), C.muted, 'left', W - PAD - 190 - nx);
    const pw = T(r.price[2], W - PAD, 106, F(700, 38, true), C.text, 'right'); K.logo(im.get(bookImg(r.price[0])), r.price[1], W - PAD - pw - 46, 76, 34); T(`at ${r.price[1]}`, W - PAD, 128, F(600, 14), C.muted, 'right');
    const bw = (W - PAD * 2 - 24) / 3; spec.boxes.forEach(([l, b, s, ev], i) => { const X = PAD + i * (bw + 12); x.fillStyle = C.card; x.beginPath(); x.roundRect(X, 176, bw, 98, 12); x.fill(); if (i === 1) { x.strokeStyle = acc; x.lineWidth = 1.5; x.stroke(); }
      T(l, X + 16, 201, F(700, 13), C.muted); T(b, X + 16, 233, F(700, 25, true), C.text); T(s, X + 16, 257, F(500, 12.5), C.muted); T(ev, X + bw - 16, 233, F(700, 22, true), acc, 'right'); T('EV', X + bw - 16, 257, F(500, 12.5), C.muted, 'right'); });
    T('BEST PRICES, EV AGAINST THE BLEND AFTER FEES', PAD, 306, F(700, 12, true), C.dim);
    const cw = (W - PAD * 2 - 12) / 2; bk.forEach(([b, name, px, ev, up], i) => { const X = PAD + (i % 2) * (cw + 12), Y = 318 + (i >> 1) * 46; x.fillStyle = C.card; x.beginPath(); x.roundRect(X, Y, cw, 38, 9); x.fill(); K.logo(im.get(bookImg(b)), name, X + 10, Y + 8, 22); T(name, X + 42, Y + 25, F(600, 14.5), C.text, 'left', 130); T(px, X + cw - 88, Y + 25, F(700, 17, true), C.text, 'right'); T(ev, X + cw - 12, Y + 25, F(700, 14, true), up ? acc : C.dim, 'right'); });
    footer(x, K, W, H, PAD, spec); return png(cv);
  }

  async function draw(spec, withImages) {
    if (spec.kind === 'bets') return drawBets(spec, withImages);
    if (spec.kind === 'pick') return drawPick(spec, withImages);
    const rows = (spec.rows || []).filter(r => r && (r.p > 0 || r.big)).slice(0, 10);
    const W = 900, PAD = 32, ROW = 64, HEAD = 118, FOOT = 64;
    const H = HEAD + Math.max(rows.length, 1) * ROW + FOOT;
    const cv = document.createElement('canvas'); cv.width = W * 2; cv.height = H * 2;
    const x = cv.getContext('2d'); x.scale(2, 2);
    await document.fonts?.ready;
    const acc = accent();
    x.fillStyle = C.bg; x.fillRect(0, 0, W, H);
    x.textBaseline = 'alphabetic';
    x.fillStyle = C.text; x.font = F(700, 34, true); x.fillText(spec.title || 'Board', PAD, 58);
    x.fillStyle = C.muted; x.font = F(600, 17); x.fillText(spec.sub || '', PAD, 88);
    x.textAlign = 'right'; x.fillStyle = acc; x.font = F(700, 22, true); x.fillText(BRAND, W - PAD, 58);
    x.fillStyle = C.dim; x.font = F(500, 14); x.fillText('fair odds · no vig', W - PAD, 86); x.textAlign = 'left';
    const imgs = new Map();
    if (withImages) await Promise.all(rows.flatMap((r, i) => [loadImg(r.img).then(im => imgs.set('p' + i, im)), loadImg(r.logo).then(im => imgs.set('t' + i, im))]));
    rows.forEach((r, i) => {
      const y = HEAD + i * ROW;
      x.fillStyle = C.card; x.beginPath(); x.roundRect(PAD, y, W - PAD * 2, ROW - 8, 10); x.fill();
      x.fillStyle = i < 3 ? C.text : C.dim; x.font = F(700, 19, true); x.textAlign = 'center'; x.fillText(String(i + 1), PAD + 22, y + 35); x.textAlign = 'left';
      const ph = imgs.get('p' + i), px0 = PAD + 44, py0 = y + 6, ps = 44;
      x.save(); x.beginPath(); x.arc(px0 + ps / 2, py0 + ps / 2, ps / 2, 0, Math.PI * 2); x.fillStyle = C.line; x.fill(); x.clip();
      if (ph) { const w = ph.naturalWidth, h = ph.naturalHeight, side = Math.min(w, h); x.drawImage(ph, (w - side) / 2, Math.min(h - side, h * 0.06), side, side, px0, py0, ps, ps); }
      x.restore();
      const nx = px0 + ps + 14, maxName = W - PAD - nx - 190;
      x.fillStyle = C.text; x.font = F(700, 19);
      let nm = r.name || ''; while (x.measureText(nm).width > maxName && nm.length > 4) nm = nm.slice(0, -2);
      x.fillText(nm === r.name ? nm : nm.trimEnd() + '…', nx, y + 27);
      const lg = imgs.get('t' + i);
      if (lg) x.drawImage(lg, nx, y + 34, 15, 15);
      x.fillStyle = C.muted; x.font = F(500, 13.5);
      x.fillText(r.line || '', nx + (lg ? 20 : 0), y + 46);
      x.textAlign = 'right';
      x.fillStyle = r.p >= 0.5 ? acc : C.text; x.font = F(700, 24, true); x.fillText(r.big ?? amOf(r.p), W - PAD - 16, y + 31);
      x.fillStyle = C.dim; x.font = F(600, 12); x.fillText(r.small ?? `${r.tag ? r.tag + ' · ' : ''}${pctOf(r.p)}`, W - PAD - 16, y + 48);
      x.textAlign = 'left';
    });
    if (!rows.length) { x.fillStyle = C.muted; x.font = F(500, 18); x.fillText('Nothing on this board right now.', PAD, HEAD + 34); }
    x.fillStyle = C.line; x.fillRect(PAD, H - 48, W - PAD * 2, 1);
    x.fillStyle = C.dim; x.font = F(500, 13); x.fillText(spec.foot || 'Fair odds from our own backtested models. A book always prices worse.', PAD, H - 22);
    x.textAlign = 'right'; x.fillStyle = C.muted; x.font = F(700, 14, true); x.fillText(`dong-tool.netlify.app/${APP}`, W - PAD, H - 22); x.textAlign = 'left';
    return new Promise((res, rej) => { try { cv.toBlob(b => b ? res(b) : rej(new Error('empty')), 'image/png'); } catch (e) { rej(e); } });
  }

  function text(spec) {
    if (spec.kind) { const L = spec.kind === 'pick' ? [spec.hero.txt] : (spec.rows || []).slice(0, spec.max || 10).map((r, i) => `${i + 1}. ${r.txt}`);
      return [`${BRAND}${spec.title ? ' — ' + spec.title : ''} · ${spec.sub}`, '', ...L, '', `dong-tool.netlify.app/${spec.path || APP}`].join('\n'); }
    const rows = (spec.rows || []).filter(r => r && (r.p > 0 || r.big)).slice(0, 10);
    return [`${BRAND} — ${spec.title}${spec.sub ? ' · ' + spec.sub : ''}`, '',
      ...rows.map((r, i) => `${i + 1}. ${r.name}${r.tag ? ' ' + r.tag : ''} — ${r.p > 0 ? 'fair ' + (window.Odds ? Odds.both(r.p) : amOf(r.p)) : `${r.big}${r.small ? ' ' + r.small : ''}`}${r.line ? ' · ' + r.line : ''}`),
      '', `dong-tool.netlify.app/${APP}`].join('\n');
  }
  const fileName = (spec) => `${APP}-${String(spec.title || 'board').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
  const say = (t) => { const n = document.getElementById('rsc-note'); if (n) n.textContent = t; };

  async function open(key) {
    const spec = await get(key) || { title: 'Board', rows: [] };
    cur = spec; blob = null;
    const dlg = window.RonModal ? RonModal.open('rsc-back', { cls: 'pm rsc-modal', label: 'Share card' }) : null;
    if (!dlg) return;
    dlg.innerHTML = `<button class="pm-x" onclick="RonModal.close('rsc-back')" aria-label="Close">×</button>
      <img class="rsc-img" id="rsc-img" alt="${(spec.title || 'Board').replace(/"/g, '&quot;')}, top 10">
      <div class="rsc-acts">
        <button class="rsc-act" onclick="RonShare.copy()">Copy image</button>
        <button class="rsc-act alt" onclick="RonShare.save()">Save PNG</button>
        ${navigator.canShare ? '<button class="rsc-act alt" onclick="RonShare.share()">Share…</button>' : ''}
        <button class="rsc-act alt" onclick="RonShare.copyText()">Copy as text</button>
      </div>
      <div class="rsc-note" id="rsc-note">Drawing…</div>`;
    try { blob = await draw(spec, true); } catch (e) { blob = await draw(spec, false).catch(() => null); }   // a picture that won't export: draw without them
    const img = document.getElementById('rsc-img');
    if (!img) return;
    if (!blob) { say("Couldn't draw the image."); return; }
    img.src = URL.createObjectURL(blob);
    say('Copy it and paste straight into Discord, or long-press the image on a phone.');
  }
  async function copy() {
    if (!blob) return;
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); say('Copied. Paste it anywhere.'); }
    catch (e) { say('This browser won’t copy images: use Save PNG (or long-press the image).'); }
  }
  function save() {
    if (!blob) return;
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fileName(cur); a.click();
  }
  async function share() {
    if (!blob) return;
    const f = new File([blob], fileName(cur), { type: 'image/png' });
    try { if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f], title: cur.title }); else save(); } catch (e) { /* cancelled */ }
  }
  async function copyText() {
    if (typeof cur.text === 'function') return cur.text();   // a board with its own text share
    try { await navigator.clipboard.writeText(text(cur)); say('Copied as text.'); } catch (e) { window.prompt('Copy this:', text(cur)); }
  }
  /** The toolbar button. */
  const button = (key, tip = "The board's top 10 as an image to share") => `<button class="rsc-btn" onclick="RonShare.open('${key}')" title="${tip}">↗ Share</button>`;

  window.RonShare = { set: (key, spec) => { specs[key] = spec; }, open, button, copy, save, share, copyText, draw, text };
})();
