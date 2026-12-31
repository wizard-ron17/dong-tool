// My bets: the public bet tracker (12/24, a user's ask). No account and no server: a visitor's bets live in this browser's
// localStorage (ronBets) and never leave it. Results and closing prices come to them: the odds snapshot publishes a file per
// started game (done/<sport>/<game>.json, odds branch local/publish.mjs), and this file grades the bets against it.
//   RonBets.trackPick(row, book, odds)   Ron's Plays' pick card
//   RonBets.trackSlip()                  the parlay slip, on every page
//   RonBets.panel(el)                    the Tracker tab on Ron's Plays
//   RonBets.held(rows)                   Plays' "Already bet" tags
// Off on Ron's Mac, where the Tracker is his own (/plays/tracker/). ?pub shows the public one.
(function () {
  const local = !/[?&]pub\b/.test(location.search) && /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|[\w-]+\.local)$/.test(location.hostname);
  if (local) return;
  const PUB = 'https://raw.githubusercontent.com/wizard-ron17/ron-odds/main/', KEY = 'ronBets', META = 'ronBetsMeta';
  const gameFile = (id) => String(id).replace(/[^\w@-]+/g, '_').replace(/@/g, '-at-');      // as publish.mjs names them
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dec = (o) => o > 0 ? 1 + o / 100 : 1 + 100 / -o;
  const decAm = (d) => d >= 2 ? Math.round((d - 1) * 100) : -Math.round(100 / (d - 1));
  const am = (o) => Odds.px(o);
  const pc = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%`;
  const usd = (x, sign) => `${x < 0 ? '−' : sign && x > 0 ? '+' : ''}$${Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const amNum = (p) => p > 0 && p < 1 ? parseInt(Odds.us(p), 10) : null;
  const SP = { nhl: 'NHL', nba: 'NBA', nfl: 'NFL', mlb: 'MLB', soccer: 'Soccer' };
  const RES = { open: 'Open', win: 'Won', loss: 'Lost', push: 'Push / void', check: 'Check' };

  // ── Storage ──
  // everything read back (or restored from a file) goes through clean(): only the fields below, each of its own type
  const str = (x, n = 200) => typeof x === 'string' ? x.slice(0, n) : '', num = (x) => typeof x === 'number' && isFinite(x) ? x : null;
  const prob = (x) => (x = num(x)) > 0 && x < 1 ? +x.toFixed(4) : null, iso = (x) => typeof x === 'string' && !isNaN(Date.parse(x)) ? new Date(x).toISOString() : null;
  function clean(b) {
    const odds = num(b?.odds), stake = num(b?.stake);
    if (!/^[\w-]{4,40}$/.test(b?.id) || !str(b.n) || !(Math.abs(odds) >= 100) || !(stake > 0)) return null;
    const legs = (Array.isArray(b.legs) ? b.legs : []).slice(0, 30).map((l) => ({ sp: SP[l?.sp] ? l.sp : null, n: str(l?.n), s: str(l?.s), gm: str(l?.gm), st: iso(l?.st),
      g: str(l?.g, 80) || null, p: str(l?.p, 80) || null, m: str(l?.m, 30) || null, side: l?.side === 'no' ? 'no' : 'yes', o: prob(l?.o), f: prob(l?.f), b: prob(l?.b), res: ['win', 'loss', 'void'].includes(l?.res) ? l.res : null, act: num(l?.act) }));
    return { id: b.id, at: iso(b.at) || new Date().toISOString(), n: str(b.n, 600), book: str(b.book, 60), odds: Math.round(odds), stake, free: b.free ? 1 : 0, start: iso(b.start), legs,
      o: prob(b.o), f: prob(b.f), b: prob(b.b), w: num(b.w), status: RES[b.status] ? b.status : 'open', hand: b.hand ? 1 : 0, cm: prob(b.cm), cb: prob(b.cb), note: str(b.note, 400) };
  }
  function read() { try { const j = JSON.parse(localStorage.getItem(KEY) || '[]'); return (Array.isArray(j) ? j : []).map(clean).filter(Boolean); } catch (e) { return []; } }
  const meta = () => { try { return JSON.parse(localStorage.getItem(META) || '{}') || {}; } catch (e) { return {}; } };
  const setMeta = (o) => { try { localStorage.setItem(META, JSON.stringify({ ...meta(), ...o })); } catch (e) {} };
  function write(bets) {
    try { localStorage.setItem(KEY, JSON.stringify(bets)); } catch (e) { return false; }
    changed(); return true;
  }
  const subs = [];
  function changed() { for (const f of subs) try { f(); } catch (e) {} draw(); }
  window.addEventListener('storage', (e) => { if (e.key === KEY) changed(); });          // another tab
  const put = (b) => { const all = read(), i = all.findIndex((x) => x.id === b.id); if (i < 0) all.unshift(b); else all[i] = b; return write(all); };

  // ── Grading ──
  // a market's stat and line: 'any' counts goals (NHL) or touchdowns (NFL)
  const BIN = { any: ['any', 0.5], first: ['first', 0.5], last: ['last', 0.5], g2: ['any', 1.5], g3: ['any', 2.5], td2: ['any', 1.5], pass2: ['pass2', 1.5], dd: ['dd', 0.5], td: ['td', 0.5], ast: ['ast', 0.5], card: ['card', 0.5], ml: ['ml', 0.5] };     // ast: soccer's Assist (NHL's carry their line)
  const statOf = (m) => { const [f, L] = String(m).split('@'); return L != null ? [f, +L] : BIN[f] || null; };
  const canGrade = (b) => b.legs.length > 0 && b.legs.every((l) => l.sp && l.g && l.p && l.m && statOf(l.m));
  // Soccer: some books void a man who comes off the bench (the odds board's soccer.mjs VOID_SUB holds the sources; keep the two the same)
  const VOID_SUB = [[/prophet|novig|polymarket|pinnacle/i, /^(any|sh|sot|ast|first|card)$/], [/bovada/i, /^(sh|sot)$/]];
  const subVoid = (book, f) => VOID_SUB.some(([b, m]) => b.test(book || '') && m.test(f));
  function gradeLeg(l, d, book) {
    if (!d?.final || !d.r) return null;
    const [f, L] = statOf(l.m), r = d.r[l.p]; if (!r) return null;
    if (f === 'ml' && r.ml === 0.5 && /kalshi|polymarket/i.test(book || '')) return null;      // a tie pays half there, not a refund: left for you to mark
    if (l.sp === 'soccer' && r.sub && subVoid(book, f)) return { res: 'void', act: r[f] ?? null };
    if (d.et && l.sp === 'soccer' && (f === 'sh' || f === 'sot')) return null;            // extra time: his shots in the 90 aren't split out
    // soccer: no 'first' on a man who played = he came on after the first goal, a refund; null = nobody knows who scored it
    if (l.sp === 'soccer' && r.any != null && (r[f] === null || (f === 'ast' || f === 'card') && r[f] == null)) return null;      // card: a box written before 12/29, or extra time, carries none
    const a = r[f]; if (a == null) return /^line/.test(l.p) ? null : { res: 'void', act: null };                    // no box-score line: he didn't play
    return { act: a, res: a === L ? 'void' : (a > L) === (l.side === 'yes') ? 'win' : 'loss' };
  }
  const STALE = 20 * 60e3;                       // the last look was over 20 min before the start (Ron's Mac was off): no close
  function closeOf(l, d) {
    if (!d || !(Date.parse(d.start) - d.at < STALE)) return null;
    const c = d.c?.[l.p]?.[l.m]; if (!c || c[0] == null) return null;
    const s = (q) => q == null ? null : l.side === 'yes' ? q : 1 - q;
    return [s(c[0]), s(c[1])];
  }
  function settle(b, G) {
    const x = { ...b, legs: b.legs.map((l) => ({ ...l })) };
    const D = x.legs.map((l) => G.get(`${l.sp}/${gameFile(l.g)}`));
    // the close: each leg's, multiplied, moved by whatever the price at the bet took for same-game legs
    if (x.cm == null) {
      const c = x.legs.map((l, i) => closeOf(l, D[i]));
      if (c.length && c.every(Boolean)) {
        const one = x.legs.length === 1, k = (at, i) => { if (one) return 1; let p = 1; for (const l of x.legs) { if (l[i] == null) return null; p *= l[i]; } return at == null ? null : at / p; };
        const km = k(x.f, 'f'), kb = k(x.b, 'b');
        if (km != null) x.cm = prob(c.reduce((a, q) => a * q[0], 1) * km);
        if (kb != null && c.every((q) => q[1] != null)) x.cb = prob(c.reduce((a, q) => a * q[1], 1) * kb);
      }
    }
    x.legs.forEach((l, i) => { const r = gradeLeg(l, D[i], x.book); if (r) Object.assign(l, r); });
    if (!x.hand && x.status === 'open') {
      const r = x.legs.map((l) => l.res);
      if (r.includes('loss')) x.status = 'loss';
      else if (r.every(Boolean)) x.status = r.every((q) => q === 'void') ? 'push' : r.includes('void') ? 'check' : 'win';   // a void leg changes the payout: ask
    }
    return x;
  }
  let busy = false;
  async function grade() {
    const now = Date.now(), need = read().filter((b) => canGrade(b) && ((b.status === 'open' && !b.hand) || (b.cm == null && now - Date.parse(b.start) < 7 * 864e5)) && b.legs.some((l) => Date.parse(l.st) <= now && !l.res || Date.parse(l.st) <= now && b.cm == null));
    if (busy || !need.length) return;
    busy = true;
    try {
      const files = new Set(need.flatMap((b) => b.legs.filter((l) => Date.parse(l.st) <= now).map((l) => `${l.sp}/${gameFile(l.g)}`))), G = new Map();
      await Promise.all([...files].map(async (f) => { try { const r = await fetch(`${PUB}done/${f}.json`); if (r.ok) G.set(f, await r.json()); } catch (e) {} }));
      if (!G.size) return;
      const ids = new Set(need.map((b) => b.id)), all = read(), out = all.map((b) => ids.has(b.id) ? clean(settle(b, G)) || b : b);   // read again: a bet may have been added meanwhile
      if (JSON.stringify(out) !== JSON.stringify(all)) write(out);
    } finally { busy = false; }
  }

  // ── Sums ──
  const profit = (b) => b.status === 'win' ? b.stake * (dec(b.odds) - 1) : b.status === 'loss' ? (b.free ? 0 : -b.stake) : 0;
  const clv = (b) => b.cm == null ? null : b.cm * dec(b.odds) - 1;
  // wCLV, as the Record's: the edge on our fair and the CLV, weighted as the blend weighed them (straights only)
  const wclv = (b) => { const c = clv(b); return c == null || b.o == null || b.w == null || b.legs.length !== 1 ? null : b.w * (b.o * dec(b.odds) - 1) + (1 - b.w) * c; };
  const mean = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  function sums(bets) {
    const done = bets.filter((b) => ['win', 'loss', 'push'].includes(b.status)), n = (s) => done.filter((b) => b.status === s).length;
    const cash = done.filter((b) => !b.free && b.status !== 'push'), staked = cash.reduce((a, b) => a + b.stake, 0);
    const c = bets.map(clv).filter((x) => x != null), w = bets.map(wclv).filter((x) => x != null);
    return { w: n('win'), l: n('loss'), p: n('push'), profit: done.reduce((a, b) => a + profit(b), 0), staked, roi: staked ? cash.reduce((a, b) => a + profit(b), 0) / staked : null,
      open: bets.filter((b) => b.status === 'open').length, risk: bets.filter((b) => b.status === 'open' && !b.free).reduce((a, b) => a + b.stake, 0), clv: mean(c), nc: c.length, wclv: mean(w), nw: w.length };
  }

  // ── The bet form: one for every way in (a pick, the slip, by hand, an edit) ──
  let cur = null;
  const BOOKS = ['DraftKings', 'FanDuel', 'BetMGM', 'Caesars', 'Fanatics', 'bet365', 'theScore Bet', 'BetRivers', 'Hard Rock Bet', 'Kalshi', 'Novig', 'ProphetX', 'Polymarket', 'Crypto.com', 'BetOnline', 'Bovada', 'Pinnacle', 'Circa'];
  const localDT = (s) => { const d = new Date(s); return new Date(d - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16); };
  function form(b, { isNew = true, hint = '' } = {}) {
    css(); cur = { b, isNew };
    const byHand = !b.legs.length, dlg = RonModal.open('mb-form', { cls: 'pm mb-sheet', label: isNew ? 'Track a bet' : 'Edit bet' });
    const legs = b.legs.length > 1 ? `<div class="mb-legs">${b.legs.map((l) => `<div>${esc(l.n)} ${esc(l.s)}${l.res ? ` <span class="mb-r ${l.res}">${l.res === 'win' ? 'won' : l.res === 'loss' ? 'lost' : 'void'}${l.act != null ? ` · ${l.act}` : ''}</span>` : ''}</div>`).join('')}</div>` : '';
    dlg.innerHTML = `<button class="pm-x" onclick="RonModal.close('mb-form')" aria-label="Close">×</button>
      <h3 class="mb-h">${isNew ? 'Track a bet' : 'Edit bet'}</h3>
      ${byHand ? `<label class="mb-f mb-wide">Bet<input id="mb-n" type="text" maxlength="200" placeholder="LeBron James o24.5 points" value="${esc(b.n)}"></label>`
        : `<div class="mb-what">${b.legs.length > 1 ? `${b.legs.length}-leg parlay${legs}` : esc(b.n)}</div>`}
      <div class="mb-grid">
        <label class="mb-f">Book<input id="mb-book" type="text" list="mb-books" maxlength="60" value="${esc(b.book)}"></label>
        <label class="mb-f">Odds you got<input id="mb-odds" type="text" inputmode="text" placeholder="${Odds.txt('-110')}" value="${Odds.box(b.odds)}"></label>
        <label class="mb-f">Stake<input id="mb-stake" type="text" inputmode="decimal" placeholder="$" value="${b.stake || ''}"></label>
        ${byHand ? `<label class="mb-f">Starts<input id="mb-start" type="datetime-local" value="${b.start ? localDT(b.start) : ''}"></label>` : ''}
        ${isNew && !byHand ? '' : `<label class="mb-f">Result<select id="mb-res">${b.status === 'check' ? '<option value="check" selected>Check the payout</option>' : ''}${['open', 'win', 'loss', 'push'].map((s) => `<option value="${s}"${b.status === s ? ' selected' : ''}>${s === 'open' && !byHand ? 'Grade it for me' : RES[s]}</option>`).join('')}</select></label>`}
      </div>
      <datalist id="mb-books">${BOOKS.map((x) => `<option value="${x}">`).join('')}</datalist>
      <label class="mb-chk"><input id="mb-free" type="checkbox"${b.free ? ' checked' : ''}> Free bet (a win pays the profit only)</label>
      ${b.status === 'check' ? '<p class="mb-hint">A leg was voided, so the book repriced the parlay. Enter the odds it paid and set the result.</p>' : ''}
      ${hint ? `<p class="mb-hint">${hint}</p>` : ''}
      ${!byHand && !canGrade(b) ? '<p class="mb-hint">We have no box score for this one, so you\'ll mark the result yourself.</p>' : ''}
      <div class="mb-acts"><button class="go" onclick="RonBets.save()">${isNew ? 'Track it' : 'Save'}</button>${isNew ? '' : `<button class="del" onclick="RonBets.del(this)">Delete</button>`}</div>
      <div class="mb-msg" id="mb-msg" role="status"></div>`;
    if (isNew && innerWidth > 700) dlg.querySelector(byHand ? '#mb-n' : '#mb-stake')?.focus();
  }
  function saveForm() {
    if (!cur) return;
    const v = (id) => document.getElementById(id)?.value?.trim() ?? '', say = (t) => { document.getElementById('mb-msg').textContent = t; };
    const b = { ...cur.b }, odds = Odds.parse(v('mb-odds')), stake = parseFloat(v('mb-stake').replace(/[^\d.]/g, ''));
    if (!b.legs.length) { b.n = v('mb-n'); if (!b.n) return say('Say what the bet is.'); b.start = v('mb-start') ? new Date(v('mb-start')).toISOString() : null; }
    if (!(Math.abs(odds) >= 100 && Math.abs(odds) < 1e8)) return say(Odds.fmt === 'dec' ? 'Enter decimal odds, like 1.91 or 2.50.' : 'Enter American odds, like -110 or +150.');
    if (!(stake > 0 && stake < 1e8)) return say('Enter a stake.');
    Object.assign(b, { book: v('mb-book'), odds, stake, free: document.getElementById('mb-free').checked ? 1 : 0 });
    const res = document.getElementById('mb-res')?.value;
    if (res) { if (res === 'check') return say('Set the result.'); if (res !== b.status || b.hand) b.hand = res === 'open' ? 0 : 1; b.status = res; }
    const c = clean(b); if (!c) return say('Something in this bet doesn\'t read right.');
    if (!put(c)) return say('Your browser wouldn\'t save it (private browsing, or storage is full).');
    if (cur.isNew) try { navigator.storage?.persist?.(); } catch (e) {}                  // ask the browser not to clear it on its own
    const isNew = cur.isNew; cur = null; RonModal.close('mb-form');
    if (isNew) toast('Tracked. It\'s in Ron\'s Plays → Tracker.');
    grade();
  }
  function del(btn) {
    if (!btn.dataset.sure) { btn.dataset.sure = 1; btn.textContent = 'Tap again to delete'; return; }
    const id = cur?.b.id; cur = null; write(read().filter((b) => b.id !== id)); RonModal.close('mb-form');
  }
  function toast(t) {
    css(); document.getElementById('mb-toast')?.remove();
    document.body.insertAdjacentHTML('beforeend', `<div id="mb-toast" class="mb-toast" role="status">${esc(t)}</div>`);
    setTimeout(() => document.getElementById('mb-toast')?.remove(), 3500);
  }
  const blank = () => ({ id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8), at: new Date().toISOString(), n: '', book: '', odds: null, stake: null, free: 0, start: null, legs: [], o: null, f: null, b: null, w: null, status: 'open', hand: 0, cm: null, cb: null, note: '' });

  // from Ron's Plays: r is the pick's row, x the chosen book's price { o: posted, d: decimal after its fee }
  function trackPick(r, x, bookName, s) {
    const leg = { sp: r.sp, n: r.n, s, gm: `${r.g.aa || r.g.away} @ ${r.g.ha || r.g.home}`, st: r.g.start, g: r.g.id, p: r.pid, m: r.mkt, side: r.side, o: r.p, f: r.cons, b: r.blend };
    const fee = Math.abs(x.d - dec(x.o)) > 1e-6;
    form({ ...blank(), n: `${r.n} ${s}`, book: bookName, odds: fee ? decAm(x.d) : x.o, start: r.g.start, legs: [leg], o: r.p, f: r.cons, b: r.blend, w: r.w }, { hint: fee ? `${esc(bookName)} shows ${am(x.o)}; this is what it pays after its fee.` : '' });
  }
  // both sides of an arb in one tap (Ron's Plays → Arbs): [{ r: row with side, o: the price typed, d: decimal after fees, stake, book, s: "Over 2.5 Points", f: fair or null, free: a bonus bet, note }]
  function trackArb(list) {
    const made = list.map((x) => clean({ ...blank(), n: `${x.r.n} ${x.s}`.trim(), book: x.book, odds: Math.abs(x.d - dec(x.o)) > 1e-6 ? decAm(x.d) : x.o, stake: x.stake, free: x.free ? 1 : 0, start: x.r.g.start, f: x.f, note: x.note,
      legs: [{ sp: x.r.sp, n: x.r.n, s: x.s, gm: `${x.r.g.aa || x.r.g.away} @ ${x.r.g.ha || x.r.g.home}`, st: x.r.g.start, g: x.r.g.id, p: x.r.pid, m: x.r.mkt, side: x.r.side, f: x.f }] }));
    if (made.some((b) => !b) || !write([...made, ...read()])) return false;                 // both or neither
    try { navigator.storage?.persist?.(); } catch (e) {}
    toast('Both bets tracked. They\'re in Ron\'s Plays → Tracker.');
    return true;
  }
  function trackSlip() {
    const legs = (window.PARLAY?.legs || []).map((l) => window.parStamp?.(l) || l); if (!legs.length) return;
    const { p, corr } = parPrice(), pick = window.RonLive?.slipPick?.(), F = window.RonLive?.slipFairs?.(legs, p);
    let odds = null, book = pick?.name || '';
    try { const j = JSON.parse(RonTracker.text(legs, p, { corr, book: PARLAY.book, boost: PARLAY.boost, bookName: book, bookPrice: pick?.price || '' }).match(/RONBET:(\{.*\})/)[1]); odds = j.odds; } catch (e) {}
    const L = legs.map((l) => { const r = window.RonLive?.legRef?.(l); return { sp: l.sp, n: l.n, s: l.s || '', gm: String(l.g || '').replace('@', ' @ '), st: r?.start || l.st || null, g: r?.g || null, p: r?.p || null, m: r?.m || null, side: r?.side || 'yes', o: l.p, f: r?.f ?? null, b: r?.b ?? null, w: r?.w ?? null }; });
    const st = L.map((l) => l.st).filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b))[0] || null;
    form({ ...blank(), n: L.map((l) => `${l.n} ${l.s}`.trim()).join(' + '), book, odds, start: st, legs: L, o: p, f: F?.mkt ?? null, b: F?.blend ?? null, w: L.length === 1 ? L[0].w : null },
      { hint: PARLAY.boost && odds ? `Odds include your ${Math.round(PARLAY.boost * 100)}% boost.` : L.length > 1 && pick && !PARLAY.book ? 'That\'s the legs multiplied: enter the odds the book gave you.' : '' });
  }

  // ── Export, back up, restore ──
  function download(name, type, text) {
    const file = new File([text], name, { type });
    // a phone's share sheet saves to Files (a Home Screen app has no downloads)
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).then(() => true, (e) => { if (e.name === 'AbortError') return false; return save(); });
    return Promise.resolve(save());
    function save() { const a = document.createElement('a'), u = URL.createObjectURL(file); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60e3); return true; }
  }
  const today = () => new Date().toLocaleDateString('en-CA');
  function csv() {
    const t = (s) => { s = String(s ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };   // text a spreadsheet would run as a formula is quoted off
    const n = (x, d = 2) => x == null ? '' : +x.toFixed(d), when = (s) => s ? new Date(s).toLocaleString('sv-SE').slice(0, 16) : '';
    const H = ['Placed', 'Starts', 'Sport', 'Bet', 'Game', 'Book', 'Odds', 'Stake', 'Free bet', 'Result', 'Profit', "Ron's fair", 'Market fair', 'Blend fair', 'Market close', 'CLV %', 'wCLV %'];
    const rows = read().map((b) => [when(b.at), when(b.start), t([...new Set(b.legs.map((l) => SP[l.sp]).filter(Boolean))].join(' / ')), t(b.n), t([...new Set(b.legs.map((l) => l.gm).filter(Boolean))].join(', ')), t(b.book), b.odds, n(b.stake), b.free ? 'yes' : '',
      RES[b.status], ['open', 'check'].includes(b.status) ? '' : n(profit(b)), amNum(b.o) ?? '', amNum(b.f) ?? '', amNum(b.b) ?? '', amNum(b.cm) ?? '', clv(b) == null ? '' : n(clv(b) * 100, 1), wclv(b) == null ? '' : n(wclv(b) * 100, 1)]);
    return '﻿' + [H, ...rows].map((r) => r.join(',')).join('\r\n');
  }
  const exportCsv = () => download(`my-bets-${today()}.csv`, 'text/csv', csv());
  async function backup() { const bets = read(); if (await download(`my-bets-backup-${today()}.json`, 'application/json', JSON.stringify({ ronBets: 1, at: new Date().toISOString(), bets }))) { setMeta({ backup: Date.now() }); draw(); } }
  async function restore(input) {
    const f = input.files?.[0]; input.value = ''; if (!f) return;
    let got; try { const j = JSON.parse(await f.text()); if (!j?.ronBets || !Array.isArray(j.bets)) throw 0; got = j.bets.map(clean).filter(Boolean); } catch (e) { return toast('That isn\'t a backup file from this tracker.'); }
    const all = read(), have = new Set(all.map((b) => b.id)), add = got.filter((b) => !have.has(b.id) && have.add(b.id));
    if (!write([...all, ...add].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)))) return toast('Your browser wouldn\'t save them.');
    toast(`${add.length} bet${add.length === 1 ? '' : 's'} added${got.length - add.length ? `, ${got.length - add.length} already here` : ''}.`); grade();
  }

  // ── The Tracker tab ──
  let host = null, tab = 'open', show = 100;
  const day = (s) => s ? new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  function row(b) {
    const c = clv(b), w = wclv(b), P = profit(b), settled = ['win', 'loss', 'push'].includes(b.status), ev = b.b != null ? b.b * dec(b.odds) - 1 : null;
    const games = [...new Set(b.legs.map((l) => l.gm).filter(Boolean))], one = b.legs.length === 1 ? b.legs[0] : null;
    const late = b.status === 'open' && b.start && Date.parse(b.start) <= Date.now();
    return `<button class="mb-row" onclick="RonBets.edit('${b.id}')">
      <span class="mb-main"><b>${b.legs.length > 1 ? `${b.legs.length}-leg parlay` : esc(b.n)}</b>
        ${b.legs.length > 1 ? `<span class="mb-legs">${b.legs.map((l) => `<span>${esc(l.n)} ${esc(l.s)}${l.res ? ` <i class="mb-r ${l.res}">${l.res === 'win' ? 'won' : l.res === 'loss' ? 'lost' : 'void'}</i>` : ''}</span>`).join('')}</span>` : ''}
        <small>${[games.length > 2 ? `${games.length} games` : games.map(esc).join(', '), day(b.start), /^(Arb|Middle) with /.test(b.note) ? esc(b.note) : '', one?.act == null ? '' : !/^line/.test(one.p) ? `finished with ${one.act}` : /^ml/.test(one.m) ? '' : /^sp/.test(one.m) ? (one.act ? `won by ${Math.abs(one.act)}: ${one.gm.split(' @ ')[one.act > 0 ? 1 : 0]}` : 'tied') : `${one.act} ${one.sp === 'nhl' ? 'goals' : 'points'}`].filter(Boolean).join(' · ')}</small></span>
      <span class="mb-px"><b>${am(b.odds)}</b><small>${esc(b.book)}</small><small>${usd(b.stake)}${b.free ? ' free' : ''}</small></span>
      <span class="mb-out"><b class="${settled ? (P > 0 ? 'pos' : P < 0 ? 'neg' : '') : ''}">${settled ? (b.status === 'push' ? 'Push' : usd(P, true)) : b.status === 'check' ? 'Check payout' : late ? (canGrade(b) ? 'Started' : 'Mark result') : `to win ${usd(b.stake * (dec(b.odds) - 1))}`}</b>
        <small>${c != null ? `${w != null ? `wCLV ${pc(w)} · ` : ''}CLV ${pc(c)}` : !settled && ev != null ? `EV ${pc(ev)}` : settled ? RES[b.status] : ''}</small></span></button>`;
  }
  function draw() {
    if (!host?.isConnected) return;
    css();
    const all = read(), s = sums(all), open = all.filter((b) => ['open', 'check'].includes(b.status)).sort((a, b) => (Date.parse(a.start) || Infinity) - (Date.parse(b.start) || Infinity)), done = all.filter((b) => !['open', 'check'].includes(b.status)).sort((a, b) => Date.parse(b.start || b.at) - Date.parse(a.start || a.at));
    const list = tab === 'open' ? open : done, bk = meta().backup, fresh = all.filter((b) => !(bk > Date.parse(b.at))).length;
    const tile = (l, v, sub, cls = '', tip = '') => `<div class="mb-tile"${tip ? ` title="${esc(tip)}"` : ''}><span>${l}</span><b class="${cls}">${v}</b><small>${sub}</small></div>`;
    const sg = (x) => x == null ? '' : x > 0 ? 'pos' : x < 0 ? 'neg' : '';
    const file = `<label class="mb-btn">Restore<input type="file" accept=".json,application/json" onchange="RonBets.restore(this)"></label>`;
    host.innerHTML = `<div class="mb-bar"><button class="mb-btn go" onclick="RonBets.add()">+ Add a bet</button>${all.length ? '<button class="mb-btn" onclick="RonBets.exportCsv()" title="Every bet, for Excel or Google Sheets">Export CSV</button><button class="mb-btn" onclick="RonBets.backup()" title="A file you can restore here or on another device">Back up</button>' : ''}${file}</div>
      ${!all.length ? `<div class="mb-empty"><b>No bets yet.</b><p>Open any pick and tap <b>Track</b>, or build a parlay on any page and tap <b>Track</b> in the slip. We grade it from the box score and show how your price did against the close.</p><p>Your bets stay in this browser. We never see them.</p><button class="mb-btn go" onclick="switchNav('picks')">See the picks</button></div>`
      : `<div class="mb-tiles">${tile('Profit', usd(s.profit, true), `${s.w}-${s.l}${s.p ? `-${s.p}` : ''}`, sg(s.profit))}
        ${tile('ROI', s.roi == null ? '—' : pc(s.roi), `${usd(s.staked)} staked`, sg(s.roi), 'Profit over dollars staked on settled bets. Free bets and pushes are left out.')}
        ${tile('wCLV', s.wclv == null ? '—' : pc(s.wclv), s.clv == null ? 'after your bets start' : `CLV ${pc(s.clv)} · ${s.nc} bet${s.nc === 1 ? '' : 's'}`, sg(s.wclv), 'CLV: what your price was worth against the market\'s fair at the start. wCLV mixes that with our own fair, by how sharp our model has been in that market. Straight bets only.')}
        ${tile('Open', s.open, `${usd(s.risk)} at risk`)}</div>
      <div class="mb-tabs" role="tablist">${[['open', 'Open', open.length], ['done', 'Settled', done.length]].map(([k, l, n]) => `<button role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" onclick="RonBets.tab('${k}')">${l} <small>${n}</small></button>`).join('')}</div>
      <div class="mb-list">${list.slice(0, show).map(row).join('') || `<div class="mb-empty">${tab === 'open' ? 'Nothing open.' : 'Nothing settled yet.'}</div>`}</div>${list.length > show ? `<button class="mb-btn" onclick="RonBets.more()">Show ${Math.min(100, list.length - show)} more</button>` : ''}
      <p class="mb-foot">Saved in this browser only, never sent to us. ${bk ? `Last backup ${new Date(bk).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}${fresh ? `, ${fresh} bet${fresh === 1 ? '' : 's'} since` : ''}.` : 'Not backed up yet.'} Safari can clear a site you haven\'t opened in a week, so back up now and then. Bets grade about 15 minutes after a final. A player with no box-score line counts as void, and so does a soccer substitute at a book that only counts starters; if your book ruled it differently, tap the bet to change it.</p>`}`;
  }
  function panel(el) { if (host !== el || !el.querySelector('.mb-bar')) { host = el; draw(); } grade(); }
  setInterval(() => { if (!document.hidden && host?.isConnected && host.offsetParent) grade(); }, 5 * 60e3);

  // Plays' tags: this very player and market, him in another market, or his game
  function held(rows) {
    const L = read().filter((b) => b.status === 'open').flatMap((b) => b.legs.map((l) => ({ ...l, what: `${b.n} ${am(b.odds)} ${b.book}`.trim() })));
    const fam = (m) => String(m).split('@')[0].replace(/^(g2|g3|td2)$/, 'any');
    for (const r of rows || []) {
      delete r.held; if (!L.length) continue;
      const g = L.filter((l) => l.g === r.g.id), him = g.filter((l) => l.p === r.pid), same = him.filter((l) => fam(l.m) === fam(r.mkt)), of = same.length ? ['bet', same] : him.length ? ['corr', him] : g.length ? ['game', g] : null;
      if (of) r.held = { k: of[0], what: [...new Set(of[1].map((l) => l.what))] };
    }
  }

  let styled = false;
  function css() {
    if (styled) return; styled = true;
    document.head.insertAdjacentHTML('beforeend', `<style id="mb-css">
  .mb-bar, .mb-acts { display: flex; flex-wrap: wrap; gap: 0.5rem; }
  .mb-btn, .mb-acts button { display: inline-flex; align-items: center; justify-content: center; font: 700 0.84rem var(--font-b); padding: 0.55rem 0.85rem; border-radius: 9px; border: 1px solid var(--border2); background: var(--surface1); color: var(--text); cursor: pointer; }
  .mb-btn.go, .mb-acts .go { background: var(--accent); border-color: var(--accent); color: #04140a; }
  .mb-btn:hover { border-color: var(--accent); }
  .mb-btn input[type=file] { position: absolute; width: 1px; height: 1px; opacity: 0; }
  .mb-btn:focus-within { outline: 2px solid var(--accent); }
  .mb-tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.6rem; margin: 0.9rem 0; }
  .mb-tile { background: var(--surface0); border: 1px solid var(--border); border-radius: 12px; padding: 0.7rem 0.85rem; min-width: 0; }
  .mb-tile span { display: block; font-size: 0.72rem; font-weight: 700; color: var(--muted); }
  .mb-tile b { display: block; font: 700 1.35rem var(--font-d); color: var(--text-strong); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  .mb-tile small { color: var(--muted); font-size: 0.74rem; }
  .mb-tile b.pos, .mb-out b.pos { color: var(--good); } .mb-tile b.neg, .mb-out b.neg { color: var(--bad); }
  .mb-tabs { display: flex; gap: 0.3rem; margin-bottom: 0.6rem; }
  .mb-tabs button { background: none; border: 1px solid transparent; border-radius: 8px; padding: 0.45rem 0.8rem; font: 700 0.86rem var(--font-b); color: var(--muted); cursor: pointer; }
  .mb-tabs button.on { background: var(--surface1); border-color: var(--border2); color: var(--text-strong); }
  .mb-list { background: var(--surface0); border: 1px solid var(--border); border-radius: 12px; overflow: hidden; margin-bottom: 0.7rem; }
  .mb-row { display: grid; grid-template-columns: minmax(0, 1fr) 7.5rem 11rem; gap: 0.8rem; align-items: center; width: 100%; text-align: left; background: none; border: none; border-top: 1px solid var(--border); padding: 0.7rem 0.9rem; color: var(--text); font: 500 0.88rem var(--font-b); cursor: pointer; }
  .mb-row:first-child { border-top: none; } .mb-row:hover { background: var(--surface1); }
  .mb-row small { display: block; color: var(--muted); font-size: 0.76rem; }
  .mb-main { min-width: 0; overflow-wrap: anywhere; } .mb-px, .mb-out { text-align: right; font-variant-numeric: tabular-nums; }
  .mb-legs { display: block; font-size: 0.8rem; margin: 0.15rem 0; font-weight: 500; } .mb-legs > * { display: block; }
  .mb-r { font-style: normal; color: var(--muted); font-weight: 700; } .mb-r.win { color: var(--good); } .mb-r.loss { color: var(--bad); }
  .mb-empty { padding: 1.4rem 1rem; text-align: center; color: var(--muted); font-size: 0.9rem; } .mb-empty b { color: var(--text-strong); } .mb-empty p { max-width: 34rem; margin: 0.5rem auto; }
  .mb-foot { color: var(--muted); font-size: 0.78rem; line-height: 1.5; max-width: 46rem; background: var(--surface0); border: 1px solid var(--border); border-radius: 10px; padding: 0.6rem 0.8rem; }
  .mb-sheet { max-width: 460px; padding: 1.1rem 1.2rem 1.2rem; }
  .mb-h { margin: 0 1.5rem 0.6rem 0; font: 700 1.05rem var(--font-d); color: var(--text-strong); }
  .mb-what { font-weight: 700; margin-bottom: 0.8rem; color: var(--text); overflow-wrap: anywhere; }
  .mb-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; }
  .mb-f { display: flex; flex-direction: column; gap: 0.25rem; min-width: 0; font-size: 0.74rem; font-weight: 700; color: var(--muted); } .mb-wide { margin-bottom: 0.6rem; }
  .mb-f input, .mb-f select { width: 100%; box-sizing: border-box; min-width: 0; background: var(--surface1); border: 1px solid var(--border2); border-radius: 8px; color: var(--text); font: 600 1rem var(--font-b); padding: 0.5rem 0.6rem; }
  .mb-f input:focus, .mb-f select:focus { outline: none; border-color: var(--accent); }
  .mb-chk { display: flex; align-items: center; gap: 0.45rem; margin: 0.75rem 0; font-size: 0.84rem; color: var(--text); }
  .mb-hint { margin: 0 0 0.7rem; font-size: 0.8rem; color: var(--muted); line-height: 1.45; }
  .mb-acts .go { flex: 1; } .mb-acts .del { color: var(--bad); }
  .mb-msg { min-height: 1.1em; margin-top: 0.5rem; font-size: 0.8rem; color: var(--bad); }
  .mb-toast { position: fixed; left: 50%; bottom: 6.5rem; transform: translateX(-50%); z-index: 9999; max-width: calc(100vw - 2rem); box-sizing: border-box; background: var(--text-strong); color: var(--surface0); font: 700 0.86rem var(--font-b); padding: 0.65rem 1rem; border-radius: 10px; }
  @media (max-width: 640px) { .mb-tiles { grid-template-columns: 1fr 1fr; } .mb-row { grid-template-columns: minmax(0, 1fr) auto; gap: 0.3rem 0.8rem; } .mb-out { grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: baseline; text-align: left; } }
</style>`);
  }

  window.RonBets = { trackPick, trackArb, trackSlip, save: saveForm, del, add: () => form(blank()), edit: (id) => { const b = read().find((x) => x.id === id); if (b) form(b, { isNew: false }); }, tab: (k) => { tab = k; show = 100; draw(); }, more: () => { show += 100; draw(); },
    panel, held, grade, exportCsv, backup, restore, onChange: (f) => subs.push(f), get count() { return read().filter((b) => b.status === 'open').length; } };
  window.dispatchEvent(new Event('ronbets'));                                            // Plays waits for this
  if (window.PARLAY?.legs?.length) window.parRender?.();                                 // the slip drew before this file loaded
})();
