// Pairs, Tonight (1/02): two men to homer, off the board's own prices (the engine's, scripts/mlb-homers.js), so it's never a second opinion. Across games the two prices multiply;
// in one game they go through the slip's pricing (parlay.js), where teammates' homers rise together a little: a bump set so the pair's PRICE came true on 2025 and 2026 (research/mlb_homer_swap.py pairs).
// The other tab, Together, is the page's older count of who has gone deep on the same day: a look back, tested, and not in any price. CSS prefix: hz-.
(() => {
  const TOP = 60, EACH = 3, POOL = 120, set = 'setHz';      // drawn; how many pairs one man may be in, so a star doesn't fill the list; the likeliest bats paired up
  const F = RonUf.state(set, { tab: null, span: 'any', who: 'all', game: 'all', open: false, q: '', view: 'cards' });
  const tab = () => F.tab || (OFFSEASON ? 'together' : 'tonight');
  let shown = []; const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const gameOf = (r) => { const G = (todaySchedule || []).filter(g => g.away.teamAbbr === r.team || g.home.teamAbbr === r.team), foe = (g) => g.away.teamAbbr === r.team ? g.home : g.away; return G.find(g => r.oppPid && String(foe(g).probablePitcherId) === String(r.oppPid)) || (G.length === 1 ? G[0] : null); };
  const begun = (g) => g.started || Date.parse(g.gameDate) <= Date.now(), at = (g) => `${g.away.teamAbbr} @ ${g.home.teamAbbr}`, tm = (g) => new Date(g.gameDate).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const leg = (r) => hrLegObj(r.pid, r.pHR, r.team, r.oppTeam), name = (r) => compactPlayerName(playerNames[r.pid] || r.pid);
  function bats() { const seen = new Set(); return (picks || []).filter(r => r.pHR > 0 && !isUnavailableToday(r.pid)).map(r => ({ ...r, name: playerNames[r.pid] || r.pid, opp: r.oppTeam, g: gameOf(r) })).filter(r => r.g && !begun(r.g) && !seen.has(r.pid) && seen.add(r.pid)).sort((a, b) => b.pHR - a.pHR); }
  function build(all) {
    const T = F.q.split(',').map(t => t.trim()).filter(Boolean), hit = new Map(all.map(r => [r, T.reduce((m, t, i) => m | (matchQ(r, t) ? 1 << i : 0), 0)])), full = (1 << T.length) - 1, across = F.span === 'any', pk = (r) => String(r.g.gamePk);
    const pool = all.filter((r, i) => i < POOL || hit.get(r) || pk(r) === F.game), out = [];
    pool.forEach((a, i) => { for (let j = i + 1; j < pool.length; j++) { const b = pool[j], one = pk(a) === pk(b), mates = a.team === b.team;
      if (across ? one || mates || a.opp === b.team : !one) continue; if ((hit.get(a) | hit.get(b)) !== full) continue; if (F.game !== 'all' && pk(a) !== F.game && pk(b) !== F.game) continue;      // a doubleheader's two games are left out: the slip would take them for one
      if (!across && (F.who === 'mates' && !mates || F.who === 'opp' && mates)) continue; out.push({ A: a, B: b, mates, naive: a.pHR * b.pHR, p: across ? a.pHR * b.pHR : RonParlay.priceLegs([leg(a), leg(b)]).p }); } });
    const n = {}, L = []; for (const x of out.sort((x, y) => y.p - x.p)) { const k = [x.A, x.B].filter(r => !hit.get(r)).map(r => r.pid); if (k.some(p => (n[p] || 0) >= EACH)) continue; for (const p of k) n[p] = (n[p] || 0) + 1; L.push(x); if (L.length >= TOP) break; } return L;
  }
  const isIn = (x) => [x.A, x.B].every(r => PARLAY.legs.some(l => l.k === parLeg(leg(r)).k));
  window.hzAdd = (i) => { const x = shown[i]; if (!x) return; if (!PARLAY.on) parMode(true); const on = isIn(x); for (const r of [x.A, x.B]) if (PARLAY.legs.some(l => l.k === parLeg(leg(r)).k) === on) parToggleLeg(leg(r)); render(); };
  window[set] = (k, v) => { F[k] = v; render(); if (k === 'tab') commitRoute(); };
  function tonight(el) {
    const all = bats(), across = F.span === 'any';
    if (!all.length) { el.innerHTML = `<div class="empty">${OFFSEASON ? 'Pairs price up again with the season.' : 'No bats priced yet, or every game has started.'} <a href="javascript:void(0)" onclick="${set}('tab','together')">Together</a> has who has gone deep on the same day.</div>`; return; }
    const games = [...new Map(all.map(r => [String(r.g.gamePk), r.g])).entries()].sort((a, b) => a[1].gameDate.localeCompare(b[1].gameDate)); if (F.game !== 'all' && !games.some(g => g[0] === F.game)) F.game = 'all';
    const list = shown = build(all), chip = (k, v, l) => uiChip(set, k, v, l, F[k]), rough = list.some(x => !x.A.eng || !x.B.eng);
    RonShare.set(set, () => ({ title: 'Homer pairs', sub: `${fmtDateLong(todayDate)}${across ? ' · across games' : ' · same game'} · fair odds`, rows: list.map(x => ({ name: `${name(x.A)} + ${name(x.B)}`, p: x.p, tag: 'Both', img: playerPhotoUrl(x.A.pid, 120), logo: teamLogoUrl(x.A.team), line: across ? `${at(x.A.g)}, ${at(x.B.g)}` : at(x.A.g) })) }));
    const head = `<div class="pairs-filter-row">${chip('span', 'any', 'Across games')}${chip('span', 'same', 'Same game')}</div>` + uiFilters(set, F.open, [['Game', chip('game', 'all', 'All games') + games.map(([k, g]) => chip('game', k, at(g))).join('')], ...(across ? [] : [['Who', chip('who', 'all', 'Any two') + chip('who', 'mates', 'Teammates') + chip('who', 'opp', 'Opponents')]])], 0) + uiSearch('hz-search', set, F.q, 'Search a player or team, commas for both…')
      + `<div class="result-meta"><b>${fmtDateLong(todayDate)}</b> · top ${list.length} pairs · up to ${EACH} a player · both to homer, fair odds</div>` + uiView(set, F.view);
    if (!list.length) { el.innerHTML = head + `<div class="empty">${F.q ? 'No pair matches that search.' : across ? 'It takes two games still to play. Try Same game.' : 'No pair fits those filters.'}</div>`; return; }
    const gap = (x) => { const g = Math.round((x.p / x.naive - 1) * 100); return `<span class="hz-gap" title="Against just multiplying the two prices (${Odds.am(x.naive)})">${g > 0 ? '+' : ''}${g}% together</span>`; }, add = (x, i) => `<button class="par-add${isIn(x) ? ' on' : ''}" onclick="event.stopPropagation(); hzAdd(${i})">${isIn(x) ? '✓ In parlay' : '+ Parlay'}</button>`;
    const man = (r) => `<button class="hz-man" onclick="openPickModal('${r.pid}')"><img src="${playerPhotoUrl(r.pid, 120)}" alt="" loading="lazy"><span><b>${esc(name(r))}</b>${roughTag(r)}<small>${teamLogoImg(r.team, 'team-logo')} ${Odds.am(r.pHR)} · vs ${esc(r.oppName || r.opp)}</small></span></button>`;
    el.innerHTML = head + (F.view === 'table'
      ? `<div class="tbl-scroll"><table class="lb-table"><thead><tr><th></th><th>First bat</th><th>Second bat</th><th class="r">Both</th>${across ? '' : '<th class="r">Multiplied</th>'}<th></th></tr></thead><tbody>${list.map((x, i) => `<tr><td class="lb-rank">${i + 1}</td>${[x.A, x.B].map(r => `<td class="due-row-clickable" onclick="openPickModal('${r.pid}')"><div class="lb-name">${esc(name(r))}</div><div class="lb-team">${teamLogoImg(r.team, 'team-logo')}${r.team} · ${Odds.am(r.pHR)}</div></td>`).join('')}${hrFairCell(x.p)}${across ? '' : `<td class="lb-num">${Odds.am(x.naive)}</td>`}<td>${add(x, i)}</td></tr>`).join('')}</tbody></table></div>`
      : `<div class="hz-list">${list.map((x, i) => `<div class="hz-card"><div class="hz-rank">${i + 1}</div><div class="hz-men">${man(x.A)}${man(x.B)}</div><div class="hz-end"><div class="hz-price"><b>${Odds.am(x.p)}</b><small>both · ${Odds.pct(x.p)}</small></div><div class="hz-act"><small>${across ? `${tm(x.A.g)}${tm(x.B.g) !== tm(x.A.g) ? ` and ${tm(x.B.g)}` : ''}` : x.mates ? gap(x) : tm(x.A.g)}</small>${add(x, i)}</div></div></div>`).join('')}</div>`)
      + `<div class="t3-note">${across ? `Two men in different games. One game doesn't change the other, so the fair price is the two multiplied. No one is in more than ${EACH} pairs; search a player to see all of his. Replayed over two seasons, the day\'s top 60 landed <b>3.8%</b> of the time where we said <b>4.1%</b>, nearly all of the gap in late 2026.` : 'Two men in one game. Teammates go deep together a little more often than chance, same arm and same night, and the price has that in it. Two opponents don\'t.'} ${rough ? '<b>Rough price</b> means the game isn\'t fully priced yet, usually because a starter isn\'t named.' : ''} How often two men have homered on the same day before is on <b>Together</b>: we tested it and it doesn\'t repeat, so it isn\'t in the price.</div>`;
  }
  /** The whole panel: the tabs, then tonight's pairs or the season's count. */
  function render() {
    const el = document.getElementById('pairs-tonight'), old = document.getElementById('pairs-together'), t = tab(); if (!el) return;
    document.getElementById('pairs-tabs').innerHTML = uiTabs(set, t, [['tonight', 'Tonight'], ['together', 'Together']]); el.style.display = t === 'tonight' ? '' : 'none'; old.style.display = t === 'tonight' ? 'none' : '';
    if (t === 'tonight') tonight(el); else _render(activePairSize);
  }
  /** The home card's rows: the likeliest pairs across games, whatever the tab is set to. */
  function home(n = 4) { const keep = { ...F }; Object.assign(F, { span: 'any', game: 'all', q: '' }); let L; try { L = build(bats()).slice(0, n); } finally { Object.assign(F, keep); } return L.map(x => `<div class="hm-row"><img class="hm-photo" src="${playerPhotoUrl(x.A.pid, 120)}" alt="" loading="lazy"><span class="hm-name">${esc(name(x.A))} + ${esc(name(x.B))}<span class="hm-subtle">${x.A.team} · ${x.B.team}</span></span><span class="hm-score" style="color:var(--accent)">${Odds.am(x.p)}</span></div>`).join(''); }
  const css = document.createElement('style'); css.textContent = `
  #pairs-tonight .empty a { color: var(--accent); }
  .hz-list { display: grid; gap: 0.5rem; }
  .hz-card { display: flex; align-items: center; gap: 0.8rem; padding: 0.65rem 0.8rem; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; }
  .hz-rank { flex: 0 0 1.5rem; text-align: center; font-family: var(--font-d); font-weight: 700; color: var(--muted); }
  .hz-men { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; flex: 1 1 0%; min-width: 0; }
  .hz-man { display: flex; align-items: center; gap: 0.55rem; min-width: 0; padding: 0; background: none; border: 0; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
  .hz-man > img { width: 42px; height: 42px; border-radius: 50%; object-fit: cover; background: var(--surface2); flex-shrink: 0; }
  .hz-man > span { min-width: 0; }
  .hz-man small img { width: 15px; height: 15px; object-fit: contain; flex-shrink: 0; }
  .hz-man b { font-size: 0.9rem; color: var(--text-strong, var(--text)); }
  .hz-man small { display: flex; align-items: center; gap: 0.25rem; margin-top: 0.1rem; font-size: 0.745rem; color: var(--muted); white-space: nowrap; overflow: hidden; }
  .hz-end { display: flex; align-items: center; gap: 0.9rem; flex-shrink: 0; }
  .hz-price { text-align: right; }
  .hz-price b { display: block; font-family: var(--font-d); font-size: 1.35rem; line-height: 1.1; color: var(--accent); }
  .hz-price small, .hz-act small { font-size: 0.723rem; color: var(--muted); white-space: nowrap; }
  .hz-act { display: flex; flex-direction: column; align-items: flex-end; gap: 0.3rem; min-width: 7rem; }
  .hz-gap { cursor: help; }
  @media (max-width: 640px) {
    .hz-card { flex-wrap: wrap; row-gap: 0.55rem; }
    .hz-men { grid-template-columns: 1fr; flex: 1 1 calc(100% - 3rem); }
    .hz-end { flex: 1 1 100%; justify-content: space-between; padding-left: 2.3rem; }
    .hz-price { text-align: left; }
    .hz-act { flex-direction: row; align-items: center; gap: 0.6rem; }
  }`; document.head.appendChild(css);
  window.MlbPairs = { render, home, tab, go: (t) => { F.tab = t; } };
})();
