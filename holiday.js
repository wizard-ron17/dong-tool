// Holiday touches, a few days a year. Each holiday is on for three days, the day before, the day itself and the day
// after (US Eastern), then it's gone with no deploy. Loaded on every page (chrome.js loads it in the apps; the picker has its own tag).
// ?holiday=halloween turns one on any day, to preview it; ?holiday=off turns them all off.
//
//   halloween  a night scene behind the page (the sides and the gaps between cards): moon and a witch, bats, a haunted
//              house, a graveyard with a black cat, bare trees, pumpkins, a potion, cobwebs and a spider; a purple night
//              sky; the accent goes pumpkin orange and borders purple; a jack-o'-lantern for each tool's logo; and a
//              few bats flutter across the top once per visit (none for reduced motion, never in the way of a click)
//   neon       11/19/2026, a big crime-sandbox game's release day (Ron 11/17): a Miami-style neon beach city at sunset behind
//              the page, a striped retro sun over the water, palms, an 80s wedge supercar with side strakes and underglow,
//              art-deco towers trimmed in pink and blue neon (a neon flamingo on one), a police helicopter with its searchlight,
//              and across the middle a distant skyline, a lit causeway and the bay's neon reflections; hot pink accent, neon borders; a palm for each tool's logo; the helicopter
//              crosses the top once per visit. Its own art, no game logos or names. A one-off (year: 2026).
//   thanksgiving  the fourth Thursday of November: an autumn dusk behind the page, a maple in full colour with a hay bale,
//              a corn shock and pumpkins on the left; a turkey in a pilgrim hat by a split-rail fence on the right; rolling
//              hills and a fence line across the middle; amber accent on plum-brown cards; a turkey for each tool's logo;
//              a flurry of leaves drifts down once per visit
//   christmas  12/24-12/26 (Ron 12/24, from his mockup): a snowy night behind the page, a lit Christmas tree with a star,
//              ornaments and lights over a pile of presents on the left; a log cabin with lights on the eaves, a wreath and lit
//              windows, and a snowman in a top hat and scarf on the right; snowy hills, pines and far houses across the middle;
//              snow falling behind the cards the whole visit; navy cards with a green accent; the home cards frozen (Ron 12/24):
//              a deep lumpy pile of snow on each top with icicles under it, an icy rim and glow, frost in two corners,
//              a string of lights under the snow, and the news bar iced to match; every tool's own logo wears a Santa hat; Santa's sleigh crosses the top once per visit
(function () {
  if (window.RonHoliday) return;
  const HOLIDAYS = [
    { key: 'halloween', date: '10-31' },
    { key: 'neon', date: '11-19', year: 2026 },
    { key: 'christmas', date: '12-25' },
    // the fourth Thursday of November
    { key: 'thanksgiving', date: (y) => { const dow = new Date(Date.UTC(y, 10, 1)).getUTCDay(); return `11-${1 + (4 - dow + 7) % 7 + 21}`; } },
  ];
  let q = new URLSearchParams(location.search).get('holiday');
  try { q = q || sessionStorage.getItem('ronHoliday'); } catch (e) {}       // a preview kept by chrome.js for the tab
  // today in US Eastern, and whether a holiday's month-day is within a day of it (across a month or year end)
  const et = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const today = Date.UTC(+et.slice(0, 4), +et.slice(5, 7) - 1, +et.slice(8, 10));
  const near = (h) => [-1, 0, 1].some(dy => { const y = +et.slice(0, 4) + dy; if (h.year && y !== h.year) return false; const md = typeof h.date === 'function' ? h.date(y) : h.date; const d = Date.UTC(y, +md.slice(0, 2) - 1, +md.slice(3, 5)); return Math.abs(d - today) <= 864e5; });
  // the sport backgrounds (scene.js) are on by default and a holiday takes over from them on its dates; ?bg=night in the
  // address is a choice someone made (kept for the tab by chrome.js), so the date's holiday steps aside for it
  let scene = /[?&]bg=night\b/.test(location.search);
  try { scene = scene || sessionStorage.getItem('ronScene') === 'night'; } catch (e) {}
  const on = q === 'off' ? null : HOLIDAYS.find(h => h.key === q) || (q || scene ? null : HOLIDAYS.find(near));
  window.RonHoliday = { on: on?.key || null };
  if (!on) return;
  const root = document.documentElement;
  root.setAttribute('data-holiday', on.key);
  // a background already up (scene.js ran first) comes down: the holiday has the page
  if (root.hasAttribute('data-scene')) { root.removeAttribute('data-scene'); document.getElementById('scene-css')?.remove(); document.querySelector('.scn')?.remove(); if (window.RonScene) window.RonScene.on = null; }

  if (on.key === 'halloween') {
    const H = 'html[data-holiday="halloween"]', DARK = `${H}:not([data-theme="light"])`, LIGHT = `${H}[data-theme="light"]`;
    // a lit jack-o'-lantern, the tools' logo for the holiday
    const JACK = '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M33 15c0-5 2-8 6-10" fill="none" stroke="#5e8f2b" stroke-width="4" stroke-linecap="round"/>'
      + '<ellipse cx="20" cy="38" rx="15" ry="20" fill="#d9621a"/><ellipse cx="44" cy="38" rx="15" ry="20" fill="#d9621a"/><ellipse cx="32" cy="38" rx="13" ry="22" fill="#f28a2e"/>'
      + '<path fill="#ffd25e" d="M16 31l8-7 4 9zM48 31l-8-7-4 9zM29 38h6l-3 5zM14 44q18 14 36 0l-4 1-2 4-4-3-3 4-3-4-3 4-3-4-4 3-2-4z"/></svg>';
    const SIL = 'var(--hol-sil)';
    // the left edge: a bare tree, a graveyard with a black cat on a stone, pumpkins, a cobweb and a spider
    const LEFT = `<svg class="hol-side hol-left" viewBox="0 0 420 900" preserveAspectRatio="xMinYMax meet" aria-hidden="true">
      <g fill="none" stroke="var(--hol-web)" stroke-width="1.3">
        <path d="M0 0L230 0M0 0L215 95M0 0L160 175M0 0L85 225M0 0L0 240"/>
        <path d="M55 0Q50 22 51 23Q38 40 39 41Q19 52 20 53Q0 56 0 58"/><path d="M110 0Q100 44 103 47Q76 80 79 83Q38 104 41 107Q0 114 0 116"/>
        <path d="M170 0Q155 66 159 71Q115 121 119 125Q58 157 62 160Q0 172 0 175"/><path d="M225 0Q206 88 211 94Q152 162 157 168Q78 210 83 214Q0 232 0 236"/></g>
      <path d="M182 0V150" stroke="var(--hol-web)" stroke-width="1"/>
      <g class="hol-spider" fill="${SIL}"><circle cx="182" cy="156" r="6"/><ellipse cx="182" cy="170" rx="8" ry="10"/>
        <path d="M176 160l-12-6-4 6M176 165l-14 0-3 8M176 170l-12 6-2 8M178 175l-8 10M188 160l12-6 4 6M188 165l14 0 3 8M188 170l12 6 2 8M186 175l8 10" stroke="${SIL}" stroke-width="2" fill="none"/></g>
      <path fill="${SIL}" d="M0 905V815Q90 780 210 800T420 815V905Z"/>
      <path fill="${SIL}" d="M58 905L72 640Q62 560 36 498L50 494Q74 550 82 600Q94 538 132 466L144 472Q106 548 98 640L118 905Z"/>
      <g fill="none" stroke="${SIL}" stroke-width="6" stroke-linecap="round"><path d="M78 612Q42 566 8 552"/><path d="M96 566Q150 526 190 474"/><path d="M58 524Q30 480 22 436"/><path d="M120 506Q152 470 182 466"/><path d="M40 552Q20 540 6 520"/><path d="M160 496Q178 468 176 446"/></g>
      <path fill="${SIL}" d="M100 826V788Q100 764 124 764Q148 764 148 788V826ZM160 834V806Q160 788 178 788Q196 788 196 806V834ZM212 834V772H204V758H212V740H224V758H232V772H224V834Z"/>
      <g fill="${SIL}"><ellipse cx="124" cy="744" rx="12" ry="17"/><circle cx="124" cy="722" r="9"/><path d="M115 718l2-12 6 8zM133 718l-2-12-6 8z"/>
        <path d="M135 756q20-2 14-26" stroke="${SIL}" stroke-width="4.5" fill="none" stroke-linecap="round"/></g>
      <circle cx="120" cy="721" r="1.6" fill="#ffd25e"/><circle cx="128" cy="721" r="1.6" fill="#ffd25e"/>
      <g transform="translate(14 836)"><path d="M14 4q1-7 6-9" stroke="#5e8f2b" stroke-width="3" fill="none"/><ellipse cx="7" cy="20" rx="12" ry="15" fill="#c95a17"/><ellipse cx="23" cy="20" rx="12" ry="15" fill="#c95a17"/><ellipse cx="15" cy="20" rx="10" ry="16" fill="#e8792a"/><path fill="#ffd25e" d="M6 16l5-4 2 6zM24 16l-5-4-2 6zM5 24q10 9 20 0l-3 1-2 3-3-2-2 3-2-3-3 2-2-3z"/></g>
      <g transform="translate(58 860) scale(.62)"><path d="M14 4q1-7 6-9" stroke="#5e8f2b" stroke-width="3" fill="none"/><ellipse cx="7" cy="20" rx="12" ry="15" fill="#c95a17"/><ellipse cx="23" cy="20" rx="12" ry="15" fill="#c95a17"/><ellipse cx="15" cy="20" rx="10" ry="16" fill="#e8792a"/></g>
    </svg>`;
    // the right edge: the moon with a witch across it, bats, a haunted house with lit windows, a potion, a cobweb
    const RIGHT = `<svg class="hol-side hol-right" viewBox="0 0 420 900" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
      <defs><radialGradient id="hol-moon" cx="40%" cy="38%"><stop offset="0" stop-color="#ffe2a3"/><stop offset=".7" stop-color="#f5a04a"/><stop offset="1" stop-color="#e07a2a"/></radialGradient>
        <radialGradient id="hol-halo"><stop offset=".45" stop-color="#ff9a3c" stop-opacity=".28"/><stop offset="1" stop-color="#ff9a3c" stop-opacity="0"/></radialGradient></defs>
      <circle cx="330" cy="128" r="150" fill="url(#hol-halo)"/><circle cx="330" cy="128" r="74" fill="url(#hol-moon)"/>
      <g fill="#b8642a" opacity=".35"><circle cx="306" cy="104" r="11"/><circle cx="352" cy="152" r="14"/><circle cx="348" cy="98" r="6"/><circle cx="300" cy="160" r="7"/></g>
      <g fill="${SIL}" transform="translate(318 132) rotate(-10) scale(.92)">
        <path d="M-96 16L70 -2" stroke="${SIL}" stroke-width="5" stroke-linecap="round"/>
        <path d="M-92 16l-34 -16 8 14-14 4 14 6-10 14z"/>
        <path d="M-2 4q-30 0-58 18l18-24q-14 2-26 0 30-14 52-22z"/>
        <path d="M-8 6q-2-20 6-36l16 6q-2 18-4 30z"/>
        <circle cx="10" cy="-36" r="8"/><path d="M17 -36l8 4-8 1z"/>
        <path d="M-6 -42l30 2q-6-4-12-4l-2-32q-6 2-8 8l6-2q-2 12-4 24q-6 0-10 4z"/>
        <path d="M8 -24q12 6 22 22l-4 3q-10-12-20-16z"/>
        <path d="M2 6l14 14 8-2 2 4-12 2-16-14z"/></g>
      <g fill="${SIL}"><path transform="translate(226 196) scale(.7)" d="M32 13c-1.6-1.8-2.6-1.6-3.2-.2C24 9 15 4.6 3 7.4c5 1.6 7.8 4.6 8.4 9 3-1.8 6.4-1.6 8.6.4 2.2-2 5.6-1.6 7.6 1.4 1.4-.6 3-.4 4.4.6 1.4-1 3-1.2 4.4-.6 2-3 5.4-3.4 7.6-1.4 2.2-2 5.6-2.2 8.6-.4.6-4.4 3.4-7.4 8.4-9C49 4.6 40 9 36.8 13.8z"/>
        <path transform="translate(352 210) scale(.55)" d="M32 13c-1.6-1.8-2.6-1.6-3.2-.2C24 9 15 4.6 3 7.4c5 1.6 7.8 4.6 8.4 9 3-1.8 6.4-1.6 8.6.4 2.2-2 5.6-1.6 7.6 1.4 1.4-.6 3-.4 4.4.6 1.4-1 3-1.2 4.4-.6 2-3 5.4-3.4 7.6-1.4 2.2-2 5.6-2.2 8.6-.4.6-4.4 3.4-7.4 8.4-9C49 4.6 40 9 36.8 13.8z"/>
        <path transform="translate(230 40) scale(.5)" d="M32 13c-1.6-1.8-2.6-1.6-3.2-.2C24 9 15 4.6 3 7.4c5 1.6 7.8 4.6 8.4 9 3-1.8 6.4-1.6 8.6.4 2.2-2 5.6-1.6 7.6 1.4 1.4-.6 3-.4 4.4.6 1.4-1 3-1.2 4.4-.6 2-3 5.4-3.4 7.6-1.4 2.2-2 5.6-2.2 8.6-.4.6-4.4 3.4-7.4 8.4-9C49 4.6 40 9 36.8 13.8z"/></g>
      <path fill="${SIL}" d="M0 905V846Q160 820 420 830V905Z"/>
      <path fill="${SIL}" d="M276 905V656H262L340 584L418 656H404V905ZM244 905V610H238L268 520L298 610H292V905ZM384 905V628H378L402 556L426 628H420V905Z"/>
      <g fill="#ffbe55" opacity=".9"><path d="M260 652v-18q8-10 16 0v18zM300 708v-22q10-12 20 0v22zM354 708v-22q10-12 20 0v22zM300 788v-22q10-12 20 0v22zM396 676v-16q6-9 12 0v16z"/></g>
      <path fill="#0d0816" d="M332 905v-42q12-16 24 0v42z" opacity=".8"/>
      <g transform="translate(212 822)"><path d="M-8 -34h16v8h-16z" fill="#8a5a3c"/><path d="M-6 -26h12v14h-12z" fill="var(--hol-glass)"/><circle cy="10" r="26" fill="var(--hol-glass)"/>
        <path d="M-24 14a26 26 0 0 0 48 0q-12-8-24 0t-24 0z" fill="#9b6bff"/><circle cx="-6" cy="4" r="3" fill="#cdb6ff"/><circle cx="6" cy="-8" r="2" fill="#cdb6ff"/><circle cx="-10" cy="-2" r="5" fill="#ffffff" opacity=".18"/></g>
      <g fill="none" stroke="var(--hol-web)" stroke-width="1.3">
        <path d="M420 900L190 900M420 900L205 805M420 900L260 725M420 900L335 675M420 900L420 660"/>
        <path d="M365 900Q370 878 369 877Q382 860 381 859Q401 848 400 847Q420 844 420 842"/><path d="M310 900Q320 856 317 853Q344 820 341 817Q382 796 379 793Q420 786 420 784"/>
        <path d="M250 900Q265 834 261 829Q305 779 301 775Q362 743 358 740Q420 728 420 725"/></g>
    </svg>`;
    const css = `
      ${DARK} { --accent: #ff8a1f; --glow: rgba(255,138,31,0.08); --bg: #0b0716; --surface0: #100b1e; --surface1: #151029; --surface2: #1d1638;
        --border: #2d2148; --border2: #3d2e62; --card: #120c22; --card2: #181030; --hol-sil: #05030a; --hol-web: rgba(205,190,240,0.30); --hol-glass: rgba(200,220,255,0.16); }
      ${LIGHT} { --accent: #d9620b; --glow: rgba(217,98,11,0.07); --border: #ddd0ee; --border2: #cbb8e4; --hol-sil: #3b2d55; --hol-web: rgba(80,60,120,0.30); --hol-glass: rgba(80,60,120,0.12); }
      ${DARK} body { background: radial-gradient(1100px 700px at 92% 0%, rgba(140,70,210,0.30), transparent 62%),
          radial-gradient(900px 600px at 0% 100%, rgba(242,138,46,0.12), transparent 60%), linear-gradient(#120a24, #0a0614) fixed; }
      ${LIGHT} body { background: linear-gradient(#efe4ff, #ffe8d4) fixed; }
      ${DARK} { background-color: #0a0614; } ${LIGHT} { background-color: #ffe8d4; }   /* overscroll past the page ends: the sky's colour, not white */
      ${H} .hol-scene { position: fixed; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; }
      ${DARK} .hol-scene { background-image: radial-gradient(1.2px 1.2px at 8% 12%, #fff 50%, transparent 51%), radial-gradient(1px 1px at 22% 30%, #fff 50%, transparent 51%),
          radial-gradient(1.4px 1.4px at 41% 8%, #fff 50%, transparent 51%), radial-gradient(1px 1px at 63% 22%, #fff 50%, transparent 51%), radial-gradient(1.2px 1.2px at 78% 38%, #fff 50%, transparent 51%),
          radial-gradient(1px 1px at 93% 52%, #fff 50%, transparent 51%), radial-gradient(1.3px 1.3px at 5% 60%, #fff 50%, transparent 51%), radial-gradient(1px 1px at 52% 46%, #fff 50%, transparent 51%); opacity: .9; }
      ${H} .hol-side { position: absolute; bottom: 0; height: 100vh; width: auto; max-width: 48vw; }
      ${H} .hol-left { left: 0; } ${H} .hol-right { right: 0; }
      ${LIGHT} .hol-side { opacity: .55; }
      @media (max-width: 760px) { ${H} .hol-side { opacity: .4; } }
      ${H} .wrap { position: relative; z-index: 1; }
      ${H} .tb-brand h1 em { color: #ff8a1f; } ${LIGHT} .tb-brand h1 em { color: #d9620b; }
      ${H} .brand-home > :not(.hol-jack) { display: none !important; }
      .hol-jack { display: inline-flex; width: 34px; height: 34px; } .hol-jack svg { width: 100%; height: 100%; }
      .hol-jack-title { width: 0.85em; height: 0.85em; margin-left: 0.2em; vertical-align: -0.08em; display: inline-block; }
      .hol-spider { animation: hol-dangle 5s ease-in-out infinite alternate; }
      @keyframes hol-dangle { to { transform: translateY(26px); } }
      @media (prefers-reduced-motion: reduce) { .hol-spider { animation: none; } }
      .hol-bats { position: fixed; inset: 0 0 auto 0; height: 45vh; pointer-events: none; z-index: 2147483000; overflow: hidden; }
      .hol-bat { position: absolute; left: 0; top: 0; width: 46px; height: 23px; color: #d9cdf5; opacity: 0.88; }
      ${LIGHT} .hol-bat { color: #2a2140; }
      .hol-bat svg { width: 100%; height: 100%; display: block; animation: hol-flap 0.16s ease-in-out infinite alternate; transform-origin: 50% 60%; }
      @keyframes hol-flap { to { transform: scaleY(0.62); } }`;
    const style = document.createElement('style'); style.id = 'holiday-css'; style.textContent = css; document.head.appendChild(style);

    // the scene behind the page, a jack-o'-lantern for each tool's logo (the picker's title gets one beside it)
    const deco = () => {
      if (document.body && !document.querySelector('.hol-scene')) document.body.insertAdjacentHTML('afterbegin', `<div class="hol-scene" aria-hidden="true">${LEFT}${RIGHT}</div>`);
      for (const a of document.querySelectorAll('.brand-home')) if (!a.querySelector('.hol-jack')) a.insertAdjacentHTML('afterbegin', `<span class="hol-jack">${JACK}</span>`);
      const brand = document.querySelector('body > .wrap > .brand');
      if (brand && !brand.querySelector('.hol-jack-title')) brand.insertAdjacentHTML('beforeend', JACK.replace('<svg ', '<svg class="hol-jack-title" '));
    };

    // a handful of bats across the top, once a visit
    const BAT = '<svg viewBox="0 0 64 32" aria-hidden="true"><path fill="currentColor" d="M32 13c-1.6-1.8-2.6-1.6-3.2-.2-.3-1.6-.9-2.2-1.6-2.4.5 1.2.4 2.4 0 3.4C24 9 15 4.6 3 7.4c5 1.6 7.8 4.6 8.4 9 3-1.8 6.4-1.6 8.6.4 2.2-2 5.6-1.6 7.6 1.4 1.4-.6 3-.4 4.4.6 1.4-1 3-1.2 4.4-.6 2-3 5.4-3.4 7.6-1.4 2.2-2 5.6-2.2 8.6-.4.6-4.4 3.4-7.4 8.4-9C49 4.6 40 9 36.8 13.8c-.4-1-.5-2.2 0-3.4-.7.2-1.3.8-1.6 2.4-.6-1.4-1.6-1.6-3.2.2z"/></svg>';
    const bats = () => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      try { if (!q && sessionStorage.getItem('holBats') === on.key) return; sessionStorage.setItem('holBats', on.key); } catch (e) {}
      const box = document.createElement('div'); box.className = 'hol-bats'; box.setAttribute('aria-hidden', 'true');
      document.body.appendChild(box);
      const W = window.innerWidth, Hh = box.clientHeight, n = W < 600 ? 3 : 5;
      let last = 0;
      for (let i = 0; i < n; i++) {
        const b = document.createElement('div'); b.className = 'hol-bat'; b.innerHTML = BAT;
        const s = 0.75 + Math.random() * 0.6, y0 = Hh * (0.12 + Math.random() * 0.6), amp = 18 + Math.random() * 36;
        const dur = 2600 + Math.random() * 1800, delay = i * 260 + Math.random() * 300, rtl = Math.random() < 0.35;
        const frames = [0, 0.25, 0.5, 0.75, 1].map((t, k) => {
          const x = rtl ? W + 40 - t * (W + 120) : -80 + t * (W + 120), y = y0 + Math.sin(t * Math.PI * 2.2 + i) * amp - t * Hh * 0.18;
          return { transform: `translate(${x}px, ${y}px) scale(${rtl ? -s : s}, ${s})`, opacity: k === 0 || k === 4 ? 0 : 1 };
        });
        box.appendChild(b);
        b.animate(frames, { duration: dur, delay, easing: 'linear', fill: 'both' });
        last = Math.max(last, dur + delay);
      }
      setTimeout(() => box.remove(), last + 200);
    };

    const go = () => { deco(); setTimeout(bats, 500); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
    // the apps draw their header late on some routes: a second look once everything has loaded
    window.addEventListener('load', deco);
  }
  if (on.key === 'neon') {
    const H = 'html[data-holiday="neon"]', DARK = `${H}:not([data-theme="light"])`, LIGHT = `${H}[data-theme="light"]`;
    const SIL = 'var(--neo-sil)';
    // a palm: a curved trunk and drooping fronds, its crown at (x - lean, y - h)
    const palm = (x, y, h, lean, s = 1) => {
      const tx = x - lean, ty = y - h, fr = [[-118, 34], [-84, 58], [-40, 70], [10, 66], [56, 52], [96, 30], [-70, -14], [64, -18]];
      return `<g fill="${SIL}"><path d="M${x - 7 * s} ${y}Q${x - lean * 0.35} ${y - h * 0.55} ${tx - 3 * s} ${ty}L${tx + 3 * s} ${ty}Q${x - lean * 0.35 + 9 * s} ${y - h * 0.55} ${x + 7 * s} ${y}Z"/>`
        + fr.map(([dx, dy]) => { const ex = tx + dx * s, ey = ty + dy * s, mx = tx + dx * 0.5 * s, my = ty + Math.min(dy, 0) * s - 26 * s;
          return `<path d="M${tx} ${ty}Q${mx} ${my - 8 * s} ${ex} ${ey}Q${mx} ${my + 10 * s} ${tx} ${ty + 4 * s}Z"/>`; }).join('')
        + `<circle cx="${tx - 3 * s}" cy="${ty + 6 * s}" r="${4 * s}"/><circle cx="${tx + 4 * s}" cy="${ty + 7 * s}" r="${4 * s}"/></g>`;
    };
    // a palm in the tools' logo: cyan over a pink sun
    const PALM = '<svg viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="neo-lg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd166"/><stop offset="1" stop-color="#ff3d9a"/></linearGradient></defs>'
      + '<circle cx="34" cy="38" r="20" fill="url(#neo-lg)"/><g fill="#0b0618"><rect x="12" y="44" width="44" height="3"/><rect x="12" y="50" width="44" height="4"/></g>'
      + '<g fill="#2ee6f0"><path d="M28 62Q31 44 26 24L30 24Q36 44 33 62Z"/><path d="M28 23Q16 14 4 20Q16 18 27 26Z"/><path d="M28 23Q22 8 10 6Q22 12 26 25Z"/><path d="M29 23Q34 8 46 6Q36 14 31 25Z"/><path d="M29 23Q42 14 56 20Q42 19 31 26Z"/><path d="M28 24Q20 26 14 36Q22 30 29 26Z"/><path d="M30 24Q38 26 44 36Q36 30 30 26Z"/></g></svg>';
    // the left edge: the striped sun setting into the water, palms, the beach road with a sports car and its underglow
    const LEFT = `<svg class="hol-side hol-left" viewBox="0 0 420 900" preserveAspectRatio="xMinYMax meet" aria-hidden="true">
      <defs><linearGradient id="neo-sun" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe066"/><stop offset=".55" stop-color="#ff7a59"/><stop offset="1" stop-color="#ff2e88"/></linearGradient>
        <radialGradient id="neo-halo"><stop offset=".35" stop-color="#ff4f9a" stop-opacity=".45"/><stop offset="1" stop-color="#ff4f9a" stop-opacity="0"/></radialGradient>
        <mask id="neo-stripes"><rect width="420" height="900" fill="#fff"/><g fill="#000"><rect y="600" width="420" height="5"/><rect y="618" width="420" height="7"/><rect y="638" width="420" height="9"/><rect y="660" width="420" height="11"/></g></mask>
        <linearGradient id="neo-sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a1260"/><stop offset="1" stop-color="#14082a"/></linearGradient>
        <radialGradient id="neo-glow"><stop offset="0" stop-color="#ff2e88" stop-opacity=".85"/><stop offset="1" stop-color="#ff2e88" stop-opacity="0"/></radialGradient>
        <filter id="neo-neon" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter><linearGradient id="neo-fl"><stop offset=".6" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient><mask id="neo-ml"><rect width="420" height="905" fill="url(#neo-fl)"/></mask></defs>
      <circle cx="150" cy="600" r="230" fill="url(#neo-halo)"/>
      <circle cx="150" cy="600" r="118" fill="url(#neo-sun)" mask="url(#neo-stripes)"/>
      <g mask="url(#neo-ml)"><rect y="686" width="420" height="120" fill="url(#neo-sea)"/>
      <g stroke="#ff7ab8" stroke-linecap="round" opacity=".75"><path d="M70 700h160M96 714h108M50 728h70M150 728h120M110 744h80M60 762h50M180 760h90" stroke-width="2.5"/></g>
      <g stroke="#2ee6f0" stroke-linecap="round" opacity=".35"><path d="M250 708h60M300 736h70M20 750h30" stroke-width="2"/></g>
      ${palm(70, 830, 330, -40, 1.05)}${palm(205, 840, 230, 30, .8)}${palm(18, 850, 200, -20, .7)}
      <path fill="${SIL}" d="M0 905V806Q120 794 260 806T420 812V905Z"/>
      <path d="M0 846H420" stroke="#ff2e88" stroke-width="1.5" opacity=".5"/></g>
      <ellipse cx="250" cy="866" rx="130" ry="14" fill="url(#neo-glow)"/>
      <g transform="translate(96 788) scale(1.18)">
        <path fill="#0a0612" stroke="#ff4fa3" stroke-width="1.6" stroke-linejoin="round" filter="url(#neo-neon)" d="M0 40L3 31L36 27L86 12Q94 9 106 9L160 10Q170 11 178 16L204 24L250 27Q262 29 263 37L263 49H0Z"/>
        <path fill="#0a0612" d="M0 40L3 31L36 27L86 12Q94 9 106 9L160 10Q170 11 178 16L204 24L250 27Q262 29 263 37L263 49H0Z"/>
        <path fill="#2ee6f0" opacity=".55" d="M92 14Q98 11 108 11L156 12L172 24H96Z"/><path d="M128 12V24" stroke="#0a0612" stroke-width="3"/>
        <g stroke="#ff4fa3" stroke-width="1.2" opacity=".85"><path d="M150 30H214M152 34H216M154 38H218M156 42H220M158 46H222"/></g>
        <path d="M36 28H250" stroke="#2ee6f0" stroke-width="1" opacity=".6"/>
        <rect x="0" y="33" width="34" height="5" fill="#ff2a4a"/><g stroke="#0a0612" stroke-width="1.4"><path d="M6 33V38M12 33V38M18 33V38M24 33V38M30 33V38"/></g>
        <rect x="254" y="32" width="9" height="3" rx="1" fill="#fff4c2"/>
        <g fill="#0a0612" stroke="#2ee6f0" stroke-width="1.6"><circle cx="54" cy="49" r="14"/><circle cx="214" cy="49" r="14"/></g>
        <g stroke="#2ee6f0" stroke-width="1.2" opacity=".8"><path d="M54 41V57M46 49H62M48 43L60 55M60 43L48 55"/><path d="M214 41V57M206 49H222M208 43L220 55M220 43L208 55"/></g>
        <path d="M0 50H263" stroke="#ff4fa3" stroke-width="2" filter="url(#neo-neon)"/></g>
    </svg>`;
    // the right edge: a lit skyline over the water, one tower in neon, a police helicopter and its searchlight, a palm in front
    // an art-deco tower: a stepped or rounded crown, a lit window grid, neon trim (pink or cyan) on its edges and bands
    const WIN = ['#ffd166', '#ff7ab8', '#2ee6f0', '#ffe9a8'];
    const tower = (x, w, top, o = {}) => {
      const neon = o.neon || '#2ee6f0', c = x + w / 2;
      let r = `<rect x="${x}" y="${top}" width="${w}" height="${905 - top}" fill="${SIL}"/>`;
      if (o.crown === 'step') r += `<rect x="${x + w * 0.15}" y="${top - 18}" width="${w * 0.7}" height="19" fill="${SIL}"/><rect x="${x + w * 0.32}" y="${top - 34}" width="${w * 0.36}" height="17" fill="${SIL}"/>`
        + `<path d="M${x} ${top}H${x + w * 0.15}V${top - 18}H${x + w * 0.32}V${top - 34}H${x + w * 0.68}V${top - 18}H${x + w * 0.85}V${top}H${x + w}" fill="none" stroke="${neon}" stroke-width="1.6" filter="url(#neo-neon)"/>`;
      if (o.crown === 'dome') r += `<path d="M${x} ${top}A${w / 2} ${w * 0.42} 0 0 1 ${x + w} ${top}Z" fill="${SIL}"/><path d="M${x} ${top}A${w / 2} ${w * 0.42} 0 0 1 ${x + w} ${top}" fill="none" stroke="${neon}" stroke-width="1.6" filter="url(#neo-neon)"/>`
        + `<path d="M${c} ${top - w * 0.42}V${top - w * 0.42 - 34}" stroke="${SIL}" stroke-width="3"/><circle cx="${c}" cy="${top - w * 0.42 - 36}" r="3" fill="#ff2a4a"/>`;
      if (o.crown === 'spire') r += `<path d="M${x + 4} ${top}L${c} ${top - 40}L${x + w - 4} ${top}Z" fill="${SIL}"/><path d="M${c} ${top - 40}V${top - 78}" stroke="${SIL}" stroke-width="3"/><circle cx="${c}" cy="${top - 80}" r="3.5" fill="#ff2a4a"/>`
        + `<path d="M${x + 4} ${top}L${c} ${top - 40}L${x + w - 4} ${top}" fill="none" stroke="${neon}" stroke-width="1.6" filter="url(#neo-neon)"/>`;
      for (let yy = top + 12; yy < 800; yy += 14) for (let xx = x + 5; xx < x + w - 6; xx += 9) { const k = (xx * 7 + yy * 3) % 13; if (k < 5) r += `<rect x="${xx}" y="${yy}" width="4" height="6" fill="${WIN[k % WIN.length]}" opacity="${k < 2 ? 1 : 0.7}"/>`; }
      if (o.bands) for (let yy = top + 60; yy < 760; yy += o.bands) r += `<path d="M${x} ${yy}H${x + w}" stroke="${neon}" stroke-width="1.3" opacity=".8" filter="url(#neo-neon)"/>`;
      if (o.fin) r += `<path d="M${c} ${top + 8}V780" stroke="${o.fin}" stroke-width="2.2" filter="url(#neo-neon)"/>`;
      if (o.edge) r += `<path d="M${x + 0.5} 790V${top}M${x + w - 0.5} ${top}V790" stroke="${neon}" stroke-width="1.4" opacity=".9" filter="url(#neo-neon)"/>`;
      if (o.balc) for (let yy = top + 30; yy < 780; yy += 22) r += `<path d="M${x - 3} ${yy}H${x + w + 3}" stroke="${SIL}" stroke-width="3"/>`;
      return r;
    };
    // a neon flamingo on a rooftop, pink tubing
    const FLAMINGO = (x, y) => `<g transform="translate(${x} ${y})" fill="none" stroke="#ff4fa3" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" filter="url(#neo-neon)">
        <path d="M0 0Q-6 -10 2 -14Q10 -16 8 -6Q6 4 12 12"/><path d="M-2 -13L-9 -10L-3 -9"/><ellipse cx="22" cy="18" rx="14" ry="8"/><path d="M34 16L42 12"/><path d="M20 26V48M24 26L28 36L22 40"/></g>`;
    const RIGHT = `<svg class="hol-side hol-right" viewBox="0 0 420 900" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
      <defs><linearGradient id="neo-beam" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".38"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
        <linearGradient id="neo-fr"><stop offset="0" stop-color="#000"/><stop offset=".45" stop-color="#fff"/></linearGradient><mask id="neo-mr"><rect width="420" height="905" fill="url(#neo-fr)"/></mask></defs>
      <path d="M262 132L150 540L240 540Z" fill="url(#neo-beam)"/>
      <g fill="${SIL}" transform="translate(240 104)"><ellipse cx="26" cy="22" rx="28" ry="14"/><path d="M48 18L118 14L120 20L50 28Z"/><path d="M112 6L122 4L124 22L116 22Z"/>
        <path d="M-38 2H92" stroke="${SIL}" stroke-width="3" stroke-linecap="round"/><path d="M26 8V2" stroke="${SIL}" stroke-width="4"/>
        <path d="M2 40H56M10 34V40M44 34V40" stroke="${SIL}" stroke-width="3" fill="none"/><path fill="#2ee6f0" opacity=".6" d="M2 20Q4 12 16 10L18 22Z"/>
        <circle cx="54" cy="12" r="2.5" fill="#ff2a4a"/><circle cx="18" cy="34" r="2.5" fill="#3d7bff"/></g>
      ${tower(150, 44, 520, { crown: 'step', neon: '#ff4fa3', balc: 1 })}${tower(200, 62, 340, { crown: 'dome', neon: '#2ee6f0', fin: '#ff4fa3', bands: 90 })}
      ${tower(268, 42, 450, { crown: 'step', neon: '#2ee6f0', edge: 1 })}${tower(316, 58, 250, { crown: 'spire', neon: '#ff4fa3', bands: 70, edge: 1 })}${tower(380, 44, 410, { crown: 'step', neon: '#2ee6f0', balc: 1 })}
      ${FLAMINGO(280, 380)}
      <g transform="translate(206 300)"><rect width="50" height="14" rx="3" fill="${SIL}" stroke="#2ee6f0" stroke-width="1.4" filter="url(#neo-neon)"/><path d="M8 7H42" stroke="#ff4fa3" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="5 3" filter="url(#neo-neon)"/></g>
      <g mask="url(#neo-mr)"><rect y="790" width="420" height="115" fill="#14082a"/></g>
      <g stroke-linecap="round" opacity=".7"><path d="M210 800V880M226 806V870M232 800V890" stroke="#ff4fa3" stroke-width="2" stroke-dasharray="6 5"/><path d="M344 802V890M352 808V880" stroke="#2ee6f0" stroke-width="2" stroke-dasharray="6 5"/><path d="M180 812h30M300 818h24M390 806h20" stroke="#ffd166" stroke-width="2"/></g>
      ${palm(372, 890, 260, 40, .9)}${palm(412, 900, 180, -10, .65)}
      <path fill="${SIL}" mask="url(#neo-mr)" d="M0 905V860Q300 846 420 856V905Z"/>
      <path d="M150 872Q300 858 420 866" stroke="#2ee6f0" stroke-width="1.5" fill="none" opacity=".6" mask="url(#neo-mr)"/>
    </svg>`;
    // the middle, full width behind the sides: sunset cloud streaks, a distant skyline on the horizon, the lit causeway
    // across the bay, and the water with neon reflections, so the space between the cards is a view, not a blank sky
    const MID = (() => {
      let city = '', lights = '';
      for (let x = 0, k = 0; x < 1600; k++) { const w = 18 + (k * 37) % 30, h = 22 + (k * 53) % 70; city += `<rect x="${x}" y="${120 - h}" width="${w}" height="${h + 2}"/>`;
        for (let j = 0; j < 3; j++) if ((k + j) % 3) lights += `<rect x="${x + 4 + (j * 11) % Math.max(6, w - 8)}" y="${120 - h + 6 + ((k * 7 + j * 13) % Math.max(6, h - 12))}" width="2.5" height="3"/>`; x += w + 2; }
      let pier = ''; for (let x = 20; x < 1600; x += 34) pier += `<circle cx="${x}" cy="150" r="1.8"/>`;
      let arch = ''; for (let x = 0; x < 1600; x += 68) arch += `<path d="M${x} 158Q${x + 34} 138 ${x + 68} 158"/>`;
      return `<svg class="neo-mid" viewBox="0 0 1600 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
        <defs><linearGradient id="neo-bay" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3d1466"/><stop offset="1" stop-color="#10061f"/></linearGradient></defs>
        <g fill="var(--neo-far)">${city}</g><g fill="#ffd9a0" opacity=".55">${lights}</g>
        <path d="M0 120H1600" stroke="#ff4fa3" stroke-width="1.5" opacity=".7" filter="url(#neo-neon)"/>
        <rect y="120" width="1600" height="180" fill="url(#neo-bay)"/>
        <path d="M0 150H1600" stroke="var(--neo-far)" stroke-width="5"/><g fill="none" stroke="var(--neo-far)" stroke-width="3">${arch}</g><g fill="#ffd166">${pier}</g>
        <g stroke-linecap="round" opacity=".55"><path d="M120 190h90M420 214h140M760 200h110M1040 222h160M1320 196h120M260 250h70M600 262h150M980 258h90M1400 246h80" stroke="#ff4fa3" stroke-width="2.5"/>
          <path d="M60 230h60M500 236h80M880 236h60M1180 240h90M700 284h120M1240 280h70" stroke="#2ee6f0" stroke-width="2"/></g>
      </svg>`;
    })();
    const CLOUDS = `<svg class="neo-sky" viewBox="0 0 1600 400" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><g fill="none" stroke-linecap="round">
        <path d="M80 300h420M560 280h300M980 310h460M300 340h260M760 350h380M1180 260h260" stroke="#ff7ab8" stroke-width="7" opacity=".18"/>
        <path d="M200 240h260M700 230h220M1100 220h300M40 360h200M1300 370h220" stroke="#b28cff" stroke-width="5" opacity=".16"/></g></svg>`;
    const css = `
      ${DARK} { --accent: #ff3d9a; --glow: rgba(255,61,154,0.10); --bg: #11061f; --surface0: #150926; --surface1: #1a0c31; --surface2: #241242;
        --border: #4a1d63; --border2: #6b2a86; --card: #140928; --card2: #1b0e36; --neo-sil: #07030d; }
      ${LIGHT} { --accent: #d4157a; --glow: rgba(212,21,122,0.07); --border: #f0c6e2; --border2: #e2a6d0; --neo-sil: #4a2366; }
      ${DARK} body { background: radial-gradient(1000px 640px at 10% 100%, rgba(255,90,120,0.28), transparent 62%),
          radial-gradient(900px 600px at 95% 0%, rgba(120,60,220,0.30), transparent 62%), linear-gradient(#1a0833, #3a0f4f 55%, #5a1650) fixed; }
      ${LIGHT} body { background: linear-gradient(#ffe6f4, #ffd6c2) fixed; }
      ${DARK} { background-color: #5a1650; } ${LIGHT} { background-color: #ffd6c2; }
      ${H} .hol-scene { position: fixed; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; }
      ${DARK} .hol-scene { background-image: radial-gradient(1.2px 1.2px at 12% 10%, #fff 50%, transparent 51%), radial-gradient(1px 1px at 30% 22%, #fff 50%, transparent 51%),
          radial-gradient(1.3px 1.3px at 47% 6%, #fff 50%, transparent 51%), radial-gradient(1px 1px at 70% 16%, #fff 50%, transparent 51%), radial-gradient(1.1px 1.1px at 88% 30%, #fff 50%, transparent 51%); opacity: .7; }
      ${H} .hol-side { position: absolute; bottom: 0; height: 100vh; width: auto; max-width: 48vw; }
      ${H} .neo-mid { position: absolute; left: 0; bottom: 0; width: 100%; height: 40vh; }
      ${H} .neo-sky { position: absolute; left: 0; bottom: 34vh; width: 100%; height: 40vh; }
      ${DARK} { --neo-far: #2a1046; } ${LIGHT} { --neo-far: #c9a3d9; }
      ${LIGHT} .neo-mid, ${LIGHT} .neo-sky { opacity: .5; }
      ${H} .hol-left { left: 0; } ${H} .hol-right { right: 0; }
      ${LIGHT} .hol-side { opacity: .55; }
      @media (max-width: 760px) { ${H} .hol-side { opacity: .4; } }
      ${H} .wrap { position: relative; z-index: 1; }
      ${H} .tb-brand h1 em { color: #ff3d9a; } ${LIGHT} .tb-brand h1 em { color: #d4157a; }
      ${DARK} .tb-brand h1 em { text-shadow: 0 0 14px rgba(255,61,154,.55); }
      ${H} .brand-home > :not(.hol-jack) { display: none !important; }
      .hol-jack { display: inline-flex; width: 34px; height: 34px; } .hol-jack svg { width: 100%; height: 100%; }
      .hol-jack-title { width: 0.85em; height: 0.85em; margin-left: 0.2em; vertical-align: -0.08em; display: inline-block; }
      .neo-heli { position: fixed; left: 0; top: 0; width: 120px; height: 46px; pointer-events: none; z-index: 2147483000; color: #e9d8ff; opacity: .9; }
      ${LIGHT} .neo-heli { color: #3a1f55; }
      .neo-heli svg { width: 100%; height: 100%; display: block; }
      .neo-rotor { animation: neo-spin .09s linear infinite alternate; transform-origin: 50% 50%; transform-box: fill-box; }
      @keyframes neo-spin { to { transform: scaleX(0.25); } }`;
    const style = document.createElement('style'); style.id = 'holiday-css'; style.textContent = css; document.head.appendChild(style);

    const deco = () => {
      if (document.body && !document.querySelector('.hol-scene')) document.body.insertAdjacentHTML('afterbegin', `<div class="hol-scene" aria-hidden="true">${CLOUDS}${MID}${LEFT}${RIGHT}</div>`);
      for (const a of document.querySelectorAll('.brand-home')) if (!a.querySelector('.hol-jack')) a.insertAdjacentHTML('afterbegin', `<span class="hol-jack">${PALM}</span>`);
      const brand = document.querySelector('body > .wrap > .brand');
      if (brand && !brand.querySelector('.hol-jack-title')) brand.insertAdjacentHTML('beforeend', PALM.replace('<svg ', '<svg class="hol-jack-title" '));
    };
    // the police helicopter crosses the top once a visit, its lights blinking
    const HELI = '<svg viewBox="0 0 120 46" aria-hidden="true"><path class="neo-rotor" d="M6 6H96" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M51 6V11" stroke="currentColor" stroke-width="4"/>'
      + '<g fill="currentColor"><ellipse cx="50" cy="22" rx="24" ry="11"/><path d="M70 18L110 15L111 20L72 26Z"/><path d="M106 8L114 7L115 21L108 21Z"/></g>'
      + '<path d="M30 38H68M36 33V38M62 33V38" stroke="currentColor" stroke-width="2.5" fill="none"/><path fill="#2ee6f0" opacity=".7" d="M28 21Q30 14 40 13L41 22Z"/>'
      + '<circle cx="74" cy="13" r="2.4" fill="#ff2a4a"><animate attributeName="opacity" values="1;0;1" dur=".8s" repeatCount="indefinite"/></circle>'
      + '<circle cx="44" cy="33" r="2.4" fill="#3d7bff"><animate attributeName="opacity" values="0;1;0" dur=".8s" repeatCount="indefinite"/></circle></svg>';
    const heli = () => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      try { if (!q && sessionStorage.getItem('holBats') === on.key) return; sessionStorage.setItem('holBats', on.key); } catch (e) {}
      const h = document.createElement('div'); h.className = 'neo-heli'; h.innerHTML = HELI; h.setAttribute('aria-hidden', 'true');
      document.body.appendChild(h);
      const W = window.innerWidth, y = Math.min(140, window.innerHeight * 0.14), s = W < 600 ? 0.6 : 0.85;
      const a = h.animate([0, 0.5, 1].map((t, k) => ({ transform: `translate(${W + 40 - t * (W + 200)}px, ${y + Math.sin(t * Math.PI) * 22}px) scale(${s}) rotate(${k === 1 ? -4 : -6}deg)`, opacity: k === 1 ? 0.9 : 0 })),
        { duration: 7000, delay: 600, easing: 'linear', fill: 'both' });
      a.onfinish = () => h.remove();
    };
    const go = () => { deco(); heli(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
    window.addEventListener('load', deco);
  }
  if (on.key === 'thanksgiving') {
    const H = 'html[data-holiday="thanksgiving"]', DARK = `${H}:not([data-theme="light"])`, LIGHT = `${H}[data-theme="light"]`;
    const SIL = 'var(--tg-sil)';
    const LEAFC = ['#c8381f', '#e8742a', '#f2b33d', '#a8401c', '#d9561c'];
    // a maple leaf, 40 x 40, its stem at the bottom
    const LEAF_D = 'M20 0L23 9L28 6L27 15L35 11L32 19L40 20L32 25L34 30L24 28L21 34L21 40L19 40L19 34L16 28L6 30L8 25L0 20L8 19L5 11L13 15L12 6L17 9Z';
    const leaf = (x, y, s, r, c) => `<path d="${LEAF_D}" fill="${c}" transform="translate(${x} ${y}) rotate(${r} ${20 * s} ${20 * s}) scale(${s})"/>`;
    // a pumpkin (no face), x/y its top-left, s its scale
    const pumpkin = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M30 8q1-7 6-9" stroke="#5e7f2b" stroke-width="4" fill="none" stroke-linecap="round"/>`
      + `<ellipse cx="18" cy="30" rx="16" ry="20" fill="#c95a17"/><ellipse cx="42" cy="30" rx="16" ry="20" fill="#c95a17"/><ellipse cx="30" cy="30" rx="14" ry="22" fill="#e8792a"/>`
      + `<path d="M30 9v42" stroke="#b44f12" stroke-width="1.5" opacity=".6"/></g>`;
    // a turkey in a pilgrim hat: fan tail, round body, the tools' logo is the same bird small
    const fan = (cx, cy, layers, n, spread, w) => layers.map(([L, c, tip]) => Array.from({ length: n }, (_, i) => { const a = -spread + (2 * spread * i) / (n - 1);
      return `<g transform="rotate(${a} ${cx} ${cy})"><ellipse cx="${cx}" cy="${cy - L / 2}" rx="${w}" ry="${L / 2}" fill="${c}"/>${tip ? `<ellipse cx="${cx}" cy="${cy - L + w * 0.9}" rx="${w * 0.45}" ry="${w * 0.6}" fill="${tip}"/>` : ''}</g>`; }).join('')).join('');
    const TURKEY = `<svg viewBox="0 0 64 64" aria-hidden="true">${fan(32, 40, [[34, '#b8321f', '#f2b33d'], [27, '#e8742a'], [20, '#f2b33d']], 7, 72, 6)}
      <ellipse cx="32" cy="44" rx="13" ry="14" fill="#7a4626"/><ellipse cx="29" cy="47" rx="8" ry="9" fill="#9a6036"/>
      <circle cx="26" cy="29" r="7.5" fill="#9a6036"/><circle cx="24" cy="28" r="2.4" fill="#fff"/><circle cx="23.6" cy="28.2" r="1.2" fill="#111"/>
      <path d="M19 30l-5 2 5 1.6z" fill="#f2b33d"/><path d="M19.5 32.5q-1.5 5 1 7q1.5-3.5 0.5-7z" fill="#d8262a"/>
      <path d="M36 57v5M30 57v5" stroke="#e0902a" stroke-width="2.2" stroke-linecap="round"/></svg>`;
    const BIG_TURKEY = `<g>${fan(320, 700, [[160, '#9e2a1c', '#3a1a10'], [132, '#d4561f'], [104, '#f0a030'], [76, '#b8321f']], 9, 78, 24)}
      <path d="M302 802l-4 40M338 802l4 40" stroke="#e0902a" stroke-width="6" stroke-linecap="round"/>
      <path d="M298 842l-14 4M298 842l-4 8M298 842l8 4M342 842l-8 4M342 842l4 8M342 842l14 4" stroke="#e0902a" stroke-width="4" stroke-linecap="round"/>
      <ellipse cx="320" cy="748" rx="62" ry="66" fill="#6b3d22"/><ellipse cx="304" cy="760" rx="38" ry="46" fill="#8a5530"/>
      <path d="M300 732q6 10 0 20M310 758q6 10 0 20M294 778q6 10 0 20" stroke="#6b3d22" stroke-width="3" fill="none" stroke-linecap="round" opacity=".7"/>
      <ellipse cx="352" cy="752" rx="26" ry="42" fill="#55301a" transform="rotate(-14 352 752)"/>
      <path d="M342 730q14 14 10 44M354 726q12 16 8 46" stroke="#3f2213" stroke-width="2.5" fill="none" opacity=".8"/>
      <path d="M296 700q-10 -20 -8 -40l22 2q0 20 14 34z" fill="#8a5530"/>
      <circle cx="292" cy="648" r="27" fill="#8a5530"/>
      <circle cx="281" cy="642" r="8" fill="#fff"/><circle cx="300" cy="642" r="8" fill="#fff"/><circle cx="279" cy="643" r="4" fill="#111"/><circle cx="298" cy="643" r="4" fill="#111"/>
      <circle cx="277.5" cy="641.5" r="1.4" fill="#fff"/><circle cx="296.5" cy="641.5" r="1.4" fill="#fff"/>
      <path d="M282 654l-20 6 20 6z" fill="#f2b33d"/><path d="M276 664q-8 12 -2 26q8 -4 6 -24z" fill="#d8262a"/>
      <ellipse cx="292" cy="624" rx="36" ry="7" fill="#1c1418"/><path d="M272 622l5 -40h32l5 40z" fill="#1c1418"/>
      <rect x="273" y="608" width="40" height="9" fill="#5a3a26"/><rect x="286" y="606" width="13" height="13" rx="1.5" fill="none" stroke="#f2c14e" stroke-width="3"/></g>`;
    // the left edge: a maple in full colour, a hay bale, a corn shock, pumpkins, leaves on the ground
    // the maple's crown: ~90 overlapping blobs inside an oval, lit from the upper left (deep red at the back and bottom right,
    // gold at the front top left), its edge broken up with loose leaves. A seeded random, so it draws the same every load
    const CROWN = (() => {
      let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const SH = ['#7a2414', '#9c2e18', '#c0401c', '#d9581e', '#e8762a', '#f29a34', '#f5bd48'];
      const cx = 150, cy = 340, rx = 150, ry = 145, B = [];
      for (let i = 0; i < 110; i++) { const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()); const x = cx + Math.cos(a) * d * rx, y = cy + Math.sin(a) * d * ry;
        const lit = (-(x - cx) / rx * 0.45 - (y - cy) / ry * 0.75 + 1) / 2;       // 0 shadow .. 1 lit
        B.push([x, y, 20 + rnd() * 18, Math.max(0, Math.min(SH.length - 1, Math.round(lit * (SH.length - 1) + (rnd() - 0.5) * 2)))]); }
      B.sort((a, b) => a[3] - b[3]);                                              // shadow first, lit on top
      let out = B.map(([x, y, r, k]) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="${SH[k]}"/>`).join('');
      for (let i = 0; i < 34; i++) { const a = rnd() * Math.PI * 2, x = cx + Math.cos(a) * rx * (0.9 + rnd() * 0.2) - 12, y = cy + Math.sin(a) * ry * (0.9 + rnd() * 0.2) - 12;
        out += leaf(x.toFixed(1), y.toFixed(1), (0.45 + rnd() * 0.35).toFixed(2), Math.round(rnd() * 360), SH[2 + Math.floor(rnd() * 5)]); }
      return out;
    })();
    const LEFT = `<svg class="hol-side hol-left" viewBox="0 0 420 900" preserveAspectRatio="xMinYMax meet" aria-hidden="true">
      <path fill="${SIL}" d="M106 905L116 690Q118 650 108 628H162Q152 650 154 690L168 905Z"/>
      <g fill="none" stroke="${SIL}" stroke-linecap="round">
        <g stroke-width="20"><path d="M132 650Q96 570 70 430"/><path d="M136 650Q142 520 150 380"/><path d="M140 650Q196 570 240 420"/></g>
        <g stroke-width="9"><path d="M92 540Q62 480 42 420"/><path d="M206 530Q240 470 255 410"/><path d="M146 470Q118 420 106 360"/><path d="M152 480Q196 420 206 350"/><path d="M78 470Q100 420 96 380"/></g></g>
      <g>${CROWN}</g>
      <g opacity=".9">${[[330, 560, .7, 40, 1], [20, 560, .6, -10, 3], [260, 640, .55, 60, 2], [340, 700, .5, 10, 0]].map(([x, y, s, r, c]) => leaf(x, y, s, r, LEAFC[c])).join('')}</g>
      <path fill="var(--tg-near)" d="M0 905V812Q110 784 230 798T420 818V905Z"/>
      <g transform="translate(228 744)"><path d="M0 76L30 0L42 0L72 76Z" fill="#b8913f"/><path d="M8 76L33 4M20 76L36 2M36 76L37 0M52 76L40 2M64 76L42 4" stroke="#8a6a2a" stroke-width="2"/>
        <path d="M14 40H58" stroke="#6b4a1e" stroke-width="5"/><path d="M30 0q-12 -16 -20 -18M38 0q4 -18 14 -22M34 0q0 -20 -4 -26" stroke="#b8913f" stroke-width="3" fill="none" stroke-linecap="round"/></g>
      <g transform="translate(150 786)"><rect width="96" height="46" rx="8" fill="#d2a74a"/><path d="M6 12H90M4 24H92M6 36H90" stroke="#a8802e" stroke-width="2"/><path d="M30 0V46M66 0V46" stroke="#7a5a22" stroke-width="3"/></g>
      ${pumpkin(18, 790, 1.15)}${pumpkin(86, 820, .8)}${pumpkin(250, 830, .6)}
      <g transform="translate(296 792)">
        <path d="M26 14C66 8 96 14 110 -4C116 -12 110 -18 104 -14C98 26 66 50 26 58Z" fill="#b88a3e"/>
        <g stroke="#8a6224" stroke-width="2.2" fill="none"><path d="M40 13Q46 36 40 56M56 12Q62 34 56 51M72 10Q76 30 72 44M86 6Q88 22 84 34M98 0Q98 12 96 20"/><path d="M28 26Q66 24 104 0M28 42Q64 36 98 14"/></g>
        <ellipse cx="26" cy="36" rx="10" ry="22" fill="#5a3a18"/>
        <circle cx="8" cy="52" r="11" fill="#c8302a"/><path d="M8 41q2-5 6-6" stroke="#5e3a1e" stroke-width="2" fill="none"/>
        <path d="M18 30q12-6 18 8q-4 14-16 10q-8-8-2-18z" fill="#9bb83a"/>
        <g fill="#6b3a8e"><circle cx="-8" cy="60" r="5"/><circle cx="-2" cy="66" r="5"/><circle cx="-14" cy="66" r="5"/><circle cx="-8" cy="72" r="5"/><circle cx="4" cy="58" r="5"/></g>
        <g transform="translate(-30 50) rotate(-20)"><ellipse cx="0" cy="12" rx="7" ry="16" fill="#f2c14e"/><path d="M-2 -2q-10 6-12 22M2 -2q10 6 10 22" stroke="#9bb83a" stroke-width="3" fill="none"/></g>
        <ellipse cx="22" cy="62" rx="10" ry="8" fill="#e8792a"/></g>
      ${[[10, 860, .6, 30, 1], [70, 872, .5, -40, 0], [200, 868, .55, 70, 2], [320, 864, .6, 10, 3], [370, 876, .45, -60, 1]].map(([x, y, s, r, c]) => leaf(x, y, s, r, LEAFC[c])).join('')}
    </svg>`;
    // the right edge: a big harvest sun low behind, a split-rail fence, the turkey, pumpkins at his feet
    const RIGHT = `<svg class="hol-side hol-right" viewBox="0 0 420 900" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
      <path fill="var(--tg-near)" d="M0 905V830Q180 808 420 820V905Z"/>
      <g fill="var(--tg-wood)"><rect x="160" y="740" width="12" height="100" rx="2"/><rect x="404" y="736" width="12" height="104" rx="2"/>
        <path d="M120 758L420 750V762L120 770ZM120 792L420 786V798L120 804Z"/></g>
      ${BIG_TURKEY}
      ${pumpkin(206, 806, .75)}
      <g transform="translate(384 852) rotate(-18)"><ellipse rx="26" ry="14.5" fill="#8a4524"/><path d="M-26 0Q0 -22 26 0" fill="none" stroke="#6a3218" stroke-width="1.5" opacity=".6"/>
        <path d="M-17 -9V9M17 -9V9" stroke="#f4ece0" stroke-width="2.4"/><path d="M-8 -1H8" stroke="#f4ece0" stroke-width="2"/><path d="M-5 -4V2M-1 -4V2M3 -4V2M7 -4V2" stroke="#f4ece0" stroke-width="1.6"/></g>
      ${[[180, 870, .5, 20, 0], [250, 878, .45, -30, 2], [370, 874, .5, 50, 4], [120, 300, .7, -20, 1], [380, 220, .6, 35, 0], [220, 420, .55, 70, 2]].map(([x, y, s, r, c]) => leaf(x, y, s, r, LEAFC[c])).join('')}
    </svg>`;
    // the middle, full width behind the sides: far hills with a tree line, a near hill with a fence along it
    const MID = (() => {
      let trees = ''; for (let x = 6, k = 0; x < 1600; x += 12 + (k * 17) % 14, k++) { const r = 12 + (k * 7) % 8; trees += `<circle cx="${x}" cy="${118 - r * 0.4 - (k * 11) % 10}" r="${r}"/>`; }
      let posts = ''; for (let x = 30; x < 1600; x += 90) posts += `<rect x="${x}" y="${196 + Math.sin(x / 260) * 8}" width="6" height="40"/>`;
      return `<svg class="tg-mid" viewBox="0 0 1600 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
        <g fill="var(--tg-far)">${trees}<path d="M0 300V120Q200 90 420 112T860 104T1280 116T1600 100V300Z"/></g>
        <path fill="var(--tg-near)" d="M0 300V200Q260 176 540 196T1080 190T1600 196V300Z"/>
        <g fill="var(--tg-wood)">${posts}</g>
        <g stroke="var(--tg-wood)" stroke-width="4" fill="none"><path d="M0 206Q260 190 540 208T1080 202T1600 208"/><path d="M0 222Q260 206 540 224T1080 218T1600 224"/></g>
      </svg>`;
    })();
    const css = `
      ${DARK} { --accent: #ff9a2e; --glow: rgba(255,154,46,0.09); --bg: #170b13; --surface0: #1c0f18; --surface1: #23121d; --surface2: #2e1826;
        --border: #4d2a22; --border2: #74401f; --card: #1d0f19; --card2: #261420; --tg-sil: #12070d; --tg-wood: #3a2014; --tg-far: #3b1a26; --tg-near: #24101a; }
      ${LIGHT} { --accent: #c95a0b; --glow: rgba(201,90,11,0.07); --border: #ecd2b8; --border2: #ddb48c; --tg-sil: #6b3f2a; --tg-wood: #8a5a3a; --tg-far: #e8c0a0; --tg-near: #d9a47e; }
      ${DARK} body { background: radial-gradient(1200px 520px at 50% 100%, rgba(255,140,40,0.32), transparent 65%),
          radial-gradient(900px 600px at 95% 0%, rgba(120,50,140,0.28), transparent 62%), linear-gradient(#1f0c22, #3a1428 50%, #6a2a1e) fixed; }
      ${LIGHT} body { background: linear-gradient(#fff1de, #ffd9b8) fixed; }
      ${DARK} { background-color: #6a2a1e; } ${LIGHT} { background-color: #ffd9b8; }
      ${H} .hol-scene { position: fixed; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; }
      ${H} .hol-side { position: absolute; bottom: 0; height: 100vh; width: auto; max-width: 48vw; }
      ${H} .tg-mid { position: absolute; left: 0; bottom: 0; width: 100%; height: 34vh; }
      ${LIGHT} .tg-mid { opacity: .6; }
      ${H} .hol-left { left: 0; } ${H} .hol-right { right: 0; }
      ${LIGHT} .hol-side { opacity: .6; }
      @media (max-width: 760px) { ${H} .hol-side { opacity: .4; } }
      ${H} .wrap { position: relative; z-index: 1; }
      ${H} .tb-brand h1 em { color: #ff9a2e; } ${LIGHT} .tb-brand h1 em { color: #c95a0b; }
      ${H} .brand-home > :not(.hol-jack) { display: none !important; }
      .hol-jack { display: inline-flex; width: 36px; height: 36px; } .hol-jack svg { width: 100%; height: 100%; }
      .hol-jack-title { width: 0.9em; height: 0.9em; margin-left: 0.2em; vertical-align: -0.1em; display: inline-block; }
      .tg-leaves { position: fixed; inset: 0; pointer-events: none; z-index: 2147483000; overflow: hidden; }
      .tg-leaf { position: absolute; left: 0; top: 0; width: 26px; height: 26px; }
      .tg-leaf svg { width: 100%; height: 100%; display: block; }`;
    const style = document.createElement('style'); style.id = 'holiday-css'; style.textContent = css; document.head.appendChild(style);

    const deco = () => {
      if (document.body && !document.querySelector('.hol-scene')) document.body.insertAdjacentHTML('afterbegin', `<div class="hol-scene" aria-hidden="true">${MID}${LEFT}${RIGHT}</div>`);
      for (const a of document.querySelectorAll('.brand-home')) if (!a.querySelector('.hol-jack')) a.insertAdjacentHTML('afterbegin', `<span class="hol-jack">${TURKEY}</span>`);
      const brand = document.querySelector('body > .wrap > .brand');
      if (brand && !brand.querySelector('.hol-jack-title')) brand.insertAdjacentHTML('beforeend', TURKEY.replace('<svg ', '<svg class="hol-jack-title" '));
    };
    // a flurry of leaves drifts down once a visit, swaying and turning, gone in a few seconds
    const leaves = () => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      try { if (!q && sessionStorage.getItem('holBats') === on.key) return; sessionStorage.setItem('holBats', on.key); } catch (e) {}
      const box = document.createElement('div'); box.className = 'tg-leaves'; box.setAttribute('aria-hidden', 'true');
      document.body.appendChild(box);
      const W = window.innerWidth, Hh = window.innerHeight, n = W < 600 ? 6 : 12;
      let last = 0;
      for (let i = 0; i < n; i++) {
        const b = document.createElement('div'); b.className = 'tg-leaf';
        b.innerHTML = `<svg viewBox="0 0 40 40"><path d="${LEAF_D}" fill="${LEAFC[i % LEAFC.length]}"/></svg>`;
        const s = 0.7 + Math.random() * 0.7, x0 = Math.random() * W, sway = 40 + Math.random() * 70, spin = (Math.random() < 0.5 ? -1 : 1) * (200 + Math.random() * 300);
        const dur = 4200 + Math.random() * 2600, delay = i * 220 + Math.random() * 400, drop = Hh * (0.55 + Math.random() * 0.35);
        const frames = [0, 0.25, 0.5, 0.75, 1].map((t, k) => ({ transform: `translate(${x0 + Math.sin(t * Math.PI * 2 + i) * sway}px, ${-40 + t * drop}px) rotate(${t * spin}deg) scale(${s})`,
          opacity: k === 0 ? 0 : k === 4 ? 0 : 0.95 }));
        box.appendChild(b);
        b.animate(frames, { duration: dur, delay, easing: 'ease-in-out', fill: 'both' });
        last = Math.max(last, dur + delay);
      }
      setTimeout(() => box.remove(), last + 200);
    };
    const go = () => { deco(); setTimeout(leaves, 500); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
    window.addEventListener('load', deco);
  }
  if (on.key === 'christmas') {
    const H = 'html[data-holiday="christmas"]', DARK = `${H}:not([data-theme="light"])`, LIGHT = `${H}[data-theme="light"]`;
    const BULB = ['#ff4d5e', '#ffd25e', '#3fd17a', '#5ab4ff', '#ff9a3c'];
    // a Santa hat, worn by each tool's own logo (the logo stays: Ron's mockup has the football in the hat)
    const HAT = '<svg viewBox="0 0 64 52" aria-hidden="true"><path d="M8 40Q12 10 36 5Q54 2 60 22Q50 14 42 16Q49 26 50 40Z" fill="#d6262f"/>'
      + '<path d="M36 5Q46 4 52 10Q44 8 38 12Z" fill="#ff5a63" opacity=".55"/><circle cx="58" cy="26" r="6.5" fill="#fff"/>'
      + '<rect x="3" y="37" width="52" height="12" rx="6" fill="#fff"/><path d="M8 43h42" stroke="#dfe6f0" stroke-width="2" stroke-linecap="round"/></svg>';
    const snowflake = (x, y, r, o = 0.8) => `<g transform="translate(${x} ${y})" stroke="var(--xm-flake)" stroke-width="${Math.max(1.2, r / 9)}" stroke-linecap="round" opacity="${o}" fill="none">`
      + [0, 60, 120].map(a => `<g transform="rotate(${a})"><path d="M0 ${-r}V${r}"/><path d="M${-r * 0.28} ${-r * 0.72}L0 ${-r * 0.5}L${r * 0.28} ${-r * 0.72}M${-r * 0.28} ${r * 0.72}L0 ${r * 0.5}L${r * 0.28} ${r * 0.72}"/></g>`).join('') + '</g>';
    // a string of lights along a sagging wire: points [[x, y], ...], a bulb every `step`
    const lights = (pts, step = 26, tw = true) => {
      let wire = `M${pts[0][0]} ${pts[0][1]}`, bulbs = '', k = 0;
      for (let i = 1; i < pts.length; i++) {
        const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], mx = (x0 + x1) / 2, my = Math.max(y0, y1) + 14;
        wire += `Q${mx} ${my} ${x1} ${y1}`;
        const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / step));
        for (let j = 0; j < n; j++) { const t = (j + 0.5) / n, x = (1 - t) ** 2 * x0 + 2 * (1 - t) * t * mx + t * t * x1, y = (1 - t) ** 2 * y0 + 2 * (1 - t) * t * my + t * t * y1;
          const c = BULB[k % BULB.length];
          bulbs += `<g class="${tw ? 'xm-tw xm-tw' + (k % 3) : ''}"><circle cx="${x.toFixed(1)}" cy="${(y + 6).toFixed(1)}" r="7" fill="${c}" opacity=".28"/><ellipse cx="${x.toFixed(1)}" cy="${(y + 6).toFixed(1)}" rx="3" ry="4.2" fill="${c}"/></g>`
            + `<rect x="${(x - 1.8).toFixed(1)}" y="${(y + 0.5).toFixed(1)}" width="3.6" height="2.6" fill="#3a4250"/>`; k++; }
      }
      return `<path d="${wire}" stroke="#1d2a22" stroke-width="1.6" fill="none"/>${bulbs}`;
    };
    // a wrapped present: x, y its top-left, w x h, box and ribbon colours
    const gift = (x, y, w, h, box, rib) => `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" fill="${box}"/><rect x="${x - 3}" y="${y - 7}" width="${w + 6}" height="10" rx="2" fill="${box}"/>`
      + `<rect x="${x - 3}" y="${y - 7}" width="${w + 6}" height="10" rx="2" fill="#000" opacity=".12"/><rect x="${x + w / 2 - 4}" y="${y - 7}" width="8" height="${h + 7}" fill="${rib}"/>`
      + `<path d="M${x + w / 2} ${y - 7}q-14-14-18-2q4 6 18 2zM${x + w / 2} ${y - 7}q14-14 18-2q-4 6-18 2z" fill="${rib}"/></g>`;
    // the left edge: a Christmas tree with a lit star, ornaments and strings of lights, presents under it, snow on the ground
    const TREE = (() => {
      const cx = 112, tiers = [[300, 400, 60], [360, 490, 88], [440, 590, 114], [530, 700, 140], [630, 800, 162]];   // [top, bottom, half-width]
      let g = '';
      for (const [t, b, w] of tiers) {
        let scal = ''; const n = Math.round(w / 22);
        for (let i = 0; i < n; i++) { const x0 = cx - w + (2 * w * i) / n, x1 = cx - w + (2 * w * (i + 1)) / n; scal += `Q${((x0 + x1) / 2).toFixed(1)} ${b + 16} ${x1.toFixed(1)} ${b}`; }
        g += `<path d="M${cx} ${t}L${cx - w} ${b}${scal}Z" fill="var(--xm-tree)"/><path d="M${cx} ${t}L${cx - w} ${b}${scal.split('Q').slice(0, Math.ceil(n / 2) + 1).join('Q')}L${cx} ${b}Z" fill="var(--xm-tree-lit)" opacity=".55"/>`;
        // snow along the tier's lower edge
        g += `<path d="M${cx - w + 6} ${b - 2}Q${cx - w * 0.5} ${b + 6} ${cx} ${b - 3}T${cx + w - 6} ${b - 2}" stroke="var(--xm-snow)" stroke-width="5" fill="none" stroke-linecap="round" opacity=".85"/>`;
      }
      // garlands of lights across each tier, then ornaments
      const garl = tiers.map(([t, b, w]) => lights([[cx - w * 0.82, b - 22], [cx + w * 0.82, b - 46]], 24)).join('');
      let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const OC = ['#d6262f', '#ffd25e', '#5ab4ff', '#e7e9ef', '#b23bd6'];
      let orn = '';
      for (const [t, b, w] of tiers) for (let i = 0; i < 4; i++) { const yy = t + (b - t) * (0.45 + rnd() * 0.45), half = w * (yy - t) / (b - t) * 0.78, x = cx - half + rnd() * half * 2, c = OC[Math.floor(rnd() * OC.length)], r = 7 + rnd() * 4;
        orn += `<circle cx="${x.toFixed(1)}" cy="${yy.toFixed(1)}" r="${r.toFixed(1)}" fill="${c}"/><circle cx="${(x - r * 0.35).toFixed(1)}" cy="${(yy - r * 0.35).toFixed(1)}" r="${(r * 0.3).toFixed(1)}" fill="#fff" opacity=".55"/>`; }
      const star = `<g transform="translate(${cx} 292)"><circle r="58" fill="url(#xm-glow)"/><path d="M0 -30L8.8 -9.3L31 -9.3L13 4.2L19.4 26L0 13L-19.4 26L-13 4.2L-31 -9.3L-8.8 -9.3Z" fill="#ffd25e" stroke="#fff3c4" stroke-width="2" stroke-linejoin="round"/></g>`;
      return `<rect x="${cx - 16}" y="790" width="32" height="50" fill="#5a3a24"/>${g}${garl}${orn}${star}`;
    })();
    const LEFT = `<svg class="hol-side hol-left" viewBox="0 0 420 900" preserveAspectRatio="xMinYMax meet" aria-hidden="true">
      <defs><radialGradient id="xm-glow"><stop offset="0" stop-color="#ffe9a0" stop-opacity=".75"/><stop offset=".4" stop-color="#ffd25e" stop-opacity=".25"/><stop offset="1" stop-color="#ffd25e" stop-opacity="0"/></radialGradient></defs>
      ${snowflake(60, 120, 22)}${snowflake(330, 200, 16, .6)}${snowflake(40, 420, 12, .5)}${snowflake(372, 470, 10, .5)}
      ${TREE}
      <path fill="var(--xm-snow)" d="M0 905V828Q120 806 250 822T420 834V905Z"/>
      ${gift(40, 806, 50, 38, '#c8202c', '#ffd25e')}${gift(150, 796, 60, 48, '#1f8a4c', '#e7e9ef')}${gift(100, 826, 44, 28, '#2f6fd6', '#ff4d5e')}${gift(232, 820, 40, 30, '#ffd25e', '#c8202c')}${gift(8, 836, 32, 22, '#b23bd6', '#ffd25e')}
      <path fill="var(--xm-snow)" d="M0 905V862Q140 848 300 860T420 866V905Z"/>
    </svg>`;
    // the right edge: a snowy log cabin with lit windows, a wreath and lights on the eaves; a snowman in front
    const RIGHT = `<svg class="hol-side hol-right" viewBox="0 0 420 900" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
      ${snowflake(330, 90, 26)}${snowflake(120, 160, 14, .6)}${snowflake(380, 330, 12, .5)}${snowflake(70, 380, 10, .45)}
      <g>
        <rect x="350" y="500" width="30" height="80" fill="#6b4a3a"/><rect x="344" y="494" width="42" height="12" rx="3" fill="var(--xm-snow)"/>
        <path d="M150 640L285 520L420 640V760H150Z" fill="#5a3a24"/>
        <g stroke="#3e2616" stroke-width="3" opacity=".8"><path d="M150 662H420M150 684H420M150 706H420M150 728H420M150 750H420"/></g>
        <path d="M128 648L285 508L440 648L426 658L285 534L142 658Z" fill="#2a1a14"/>
        <path d="M124 650Q160 616 200 590L285 512L372 590Q410 618 444 650Q420 642 400 652Q380 636 358 646Q336 632 318 644Q298 630 278 642Q256 628 236 642Q214 630 194 644Q170 632 150 648Q136 640 124 650Z" fill="var(--xm-snow)"/>
        ${lights([[146, 660], [214, 660], [285, 660], [356, 660], [424, 660]], 20)}
        <g fill="#ffcf6a"><rect x="176" y="686" width="44" height="40" rx="2"/><rect x="352" y="686" width="44" height="40" rx="2"/></g>
        <g stroke="#5a3a24" stroke-width="4"><path d="M198 686V726M176 706H220M374 686V726M352 706H396"/></g>
        <g fill="#ffe9a8" opacity=".35"><rect x="170" y="680" width="56" height="52" rx="4"/><rect x="346" y="680" width="56" height="52" rx="4"/></g>
        <rect x="260" y="680" width="50" height="80" rx="3" fill="#3e2616"/>
        <circle cx="285" cy="706" r="15" fill="none" stroke="#1f8a4c" stroke-width="8"/><circle cx="279" cy="696" r="2.6" fill="#d6262f"/><circle cx="294" cy="701" r="2.6" fill="#d6262f"/><circle cx="283" cy="719" r="2.6" fill="#d6262f"/>
        <path d="M278 720l7 7 7-7" fill="#d6262f"/>
      </g>
      <path fill="var(--xm-snow)" d="M0 905V864Q90 846 170 800Q250 758 420 756V905Z"/>
      <g transform="translate(228 0)">
        <g fill="var(--xm-snowman)" stroke="var(--xm-shade)" stroke-width="2"><circle cx="120" cy="806" r="62"/><circle cx="120" cy="722" r="46"/><circle cx="120" cy="652" r="34"/></g>
        <path d="M120 806m-62 0a62 62 0 0 0 124 0" fill="#000" opacity=".06"/>
        <g fill="#1b1d24"><circle cx="108" cy="644" r="4"/><circle cx="132" cy="644" r="4"/>
          <circle cx="104" cy="664" r="2.4"/><circle cx="111" cy="669" r="2.4"/><circle cx="119" cy="671" r="2.4"/><circle cx="127" cy="669" r="2.4"/><circle cx="134" cy="664" r="2.4"/>
          <circle cx="120" cy="708" r="4.5"/><circle cx="120" cy="728" r="4.5"/><circle cx="120" cy="790" r="5"/></g>
        <path d="M120 652L94 660L120 658Z" fill="#ff8a2a"/>
        <ellipse cx="120" cy="620" rx="44" ry="8" fill="#15161c"/><rect x="94" y="568" width="52" height="54" rx="4" fill="#15161c"/><rect x="94" y="606" width="52" height="10" fill="#c8202c"/>
        <g transform="translate(140 606)"><path d="M0 0q8-10 14-2q-8 6-14 2z" fill="#1f8a4c"/><path d="M0 0q-2-12 8-14q0 10-8 14z" fill="#1f8a4c"/><circle cx="-2" cy="2" r="3" fill="#d6262f"/><circle cx="3" cy="4" r="3" fill="#d6262f"/></g>
        <path d="M82 690Q120 706 158 690L160 702Q120 718 80 702Z" fill="#d6262f"/><path d="M138 700L150 752L134 754L128 704Z" fill="#c8202c"/>
        <g stroke="#e7e9ef" stroke-width="3" opacity=".7"><path d="M142 712L146 730M136 708L140 726"/></g>
        <g stroke="#5a3a24" stroke-width="5" stroke-linecap="round" fill="none"><path d="M76 718L30 690M48 702L38 682M164 718L208 692M190 703L200 684"/></g>
      </g>
      <path fill="var(--xm-snow)" d="M0 905V868Q200 852 420 862V905Z"/>
    </svg>`;
    // the middle, full width behind the sides: snowy hills, a line of pines and a few far houses with lit windows
    const MID = (() => {
      let pines = ''; for (let x = 10, k = 0; x < 1600; x += 22 + (k * 13) % 26, k++) { const h = 34 + (k * 29) % 40, y = 132 + Math.sin(x / 210) * 8; pines += `<path d="M${x} ${y - h}L${x - h * 0.32} ${y}H${x + h * 0.32}Z"/>`; }
      let homes = ''; for (const [x, y] of [[180, 150], [560, 160], [980, 146], [1380, 156]]) homes += `<g><rect x="${x}" y="${y}" width="44" height="26" fill="var(--xm-far)"/><path d="M${x - 6} ${y}L${x + 22} ${y - 18}L${x + 50} ${y}Z" fill="var(--xm-snow)" opacity=".8"/><rect x="${x + 8}" y="${y + 8}" width="8" height="8" fill="#ffcf6a"/><rect x="${x + 28}" y="${y + 8}" width="8" height="8" fill="#ffcf6a"/></g>`;
      return `<svg class="xm-mid" viewBox="0 0 1600 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
        <path fill="var(--xm-far)" d="M0 300V140Q220 110 460 132T920 124T1340 134T1600 122V300Z"/>
        <g fill="var(--xm-pine)">${pines}</g>${homes}
        <path fill="var(--xm-near)" d="M0 300V196Q260 172 540 192T1080 186T1600 194V300Z"/>
        <path fill="var(--xm-snow)" d="M0 300V222Q300 208 640 220T1240 214T1600 222V300Z"/>
      </svg>`;
    })();
    // snow caps on the home cards, a string of lights under them (an SVG tile, repeated)
    const enc = (s) => 'data:image/svg+xml,' + encodeURIComponent(s);
    // a pile of snow for a card's top (Ron 12/24: "how snow piles up on container tops"): lumpy, deepest in the middle, rounded
    // over both ends, a few icicles under it. 600 wide, stretched to the card; drawn twice (two seeds) so neighbours differ
    const pile = (seed) => {
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, W = 600, B = 30;     // B: the card's top edge
      const top = (x) => 22 - 17 * Math.pow(Math.sin(Math.PI * x / W), 0.6);
      let d = `M0 ${B + 7}Q-2 ${B - 2} 8 ${top(8).toFixed(1)}`;
      for (let x = 8; x < W - 8;) { const step = 22 + rnd() * 34, nx = Math.min(W - 8, x + step), bump = 3 + rnd() * 6;
        d += `Q${((x + nx) / 2).toFixed(1)} ${(Math.min(top(x), top(nx)) - bump).toFixed(1)} ${nx.toFixed(1)} ${(top(nx) + rnd() * 1.5).toFixed(1)}`; x = nx; }
      d += `Q${W + 2} ${B - 2} ${W} ${B + 7}`;
      // the underside: hugs the edge, with a few soft drips
      for (let x = W; x > 0;) { const nx = Math.max(0, x - (40 + rnd() * 60)), drip = rnd() < 0.35 ? 4 + rnd() * 4 : 1 + rnd() * 1.5;
        d += `Q${((x + nx) / 2).toFixed(1)} ${(B + 3 + drip).toFixed(1)} ${nx.toFixed(1)} ${B + 3}`; x = nx; }
      let ice = '';
      for (let x = 30 + rnd() * 40; x < W - 30; x += 55 + rnd() * 80) { const L = 5 + rnd() * 9, w = 2.5 + rnd() * 2;
        ice += `<path d="M${(x - w).toFixed(1)} ${B + 3}L${x.toFixed(1)} ${(B + 3 + L).toFixed(1)}L${(x + w).toFixed(1)} ${B + 3}Z"/>`; }
      return enc(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} 46" preserveAspectRatio="none">`
        + `<g fill="#bfe0ff" fill-opacity=".85">${ice}</g><path d="${d}Z" fill="#f5f9ff"/>`
        + `<path d="${d}Z" fill="none" stroke="#cfe0f7" stroke-width="1.2"/><path d="M14 ${B + 1}Q300 ${B + 4} 586 ${B + 1}" stroke="#d4e2f6" stroke-width="3" fill="none" opacity=".9"/></svg>`);
    };
    const CAP = pile(7), CAP2 = pile(31);
    // frost creeping in from a corner: thin branching crystals, low contrast
    const frost = (corner, color, op) => {
      let seed = corner === 'bl' ? 5 : 23; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; let p = '';
      const [ox, oy, a0] = corner === 'bl' ? [0, 120, -Math.PI / 2] : [120, 0, Math.PI / 2];
      const br = (x, y, a, len, depth) => { if (depth > 3 || len < 6) return; const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
        p += `M${x.toFixed(1)} ${y.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`;
        for (let k = 1; k <= 3; k++) { const t = k / 4, bx = x + (x2 - x) * t, by = y + (y2 - y) * t; br(bx, by, a - 0.9, len * 0.38, depth + 1); br(bx, by, a + 0.9, len * 0.38, depth + 1); } };
      for (let i = 0; i < 6; i++) br(ox, oy, a0 + (i / 5) * Math.PI / 2 + (rnd() - 0.5) * 0.2, 40 + rnd() * 70, 0);
      return enc(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><path d="${p}" stroke="${color}" stroke-opacity="${op}" stroke-width=".8" fill="none" stroke-linecap="round"/></svg>`);
    };
    const FROST = [frost('bl', '#dcefff', 0.26), frost('tr', '#dcefff', 0.2)], FROST_L = [frost('bl', '#6f9bd6', 0.32), frost('tr', '#6f9bd6', 0.24)];
    const STRING = enc(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 16" preserveAspectRatio="none"><path d="M0 2Q15 8 30 2T60 2T90 2T120 2" stroke="#2b3a30" stroke-width="1.2" fill="none"/>`
      + [[15, '#ff4d5e'], [45, '#ffd25e'], [75, '#3fd17a'], [105, '#5ab4ff']].map(([x, c]) => `<circle cx="${x}" cy="10" r="5.5" fill="${c}" opacity=".3"/><ellipse cx="${x}" cy="10" rx="2.6" ry="3.6" fill="${c}"/><rect x="${x - 1.6}" y="4.6" width="3.2" height="2.4" fill="#3a4250"/>`).join('') + '</svg>');
    const css = `
      ${DARK} { --accent: #3fd17a; --glow: rgba(63,209,122,0.09); --bg: #070d22; --surface0: #0b1430; --surface1: #101b3d; --surface2: #17244d;
        --border: #22345f; --border2: #31497f; --card: #0a1330; --card2: #101a3a;
        --xm-snow: #e6eefb; --xm-snowman: #f2f6fd; --xm-shade: #b9c8e4; --xm-flake: #cfe0ff; --xm-tree: #145a34; --xm-tree-lit: #2a8a4e; --xm-far: #1f2f5c; --xm-pine: #0f1c3d; --xm-near: #8fa4cc; }
      ${LIGHT} { --accent: #13893f; --glow: rgba(19,137,63,0.07); --border: #c9d8f0; --border2: #a9c0e4;
        --xm-snow: #ffffff; --xm-snowman: #ffffff; --xm-shade: #b5c7e6; --xm-flake: #8fb0e0; --xm-tree: #1a6b3c; --xm-tree-lit: #2f9a58; --xm-far: #c9d8f0; --xm-pine: #7f9cc8; --xm-near: #e3ecfa; }
      ${DARK} body { background: radial-gradient(1100px 700px at 88% 0%, rgba(90,120,230,0.28), transparent 62%),
          radial-gradient(900px 600px at 6% 100%, rgba(255,210,94,0.10), transparent 60%), linear-gradient(#0a1233, #16255a 60%, #22386e) fixed; }
      ${LIGHT} body { background: linear-gradient(#dbe8ff, #f6f9ff) fixed; }
      ${DARK} { background-color: #22386e; } ${LIGHT} { background-color: #f6f9ff; }
      ${H} .hol-scene { position: fixed; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; }
      ${DARK} .hol-scene { background-image: radial-gradient(1.2px 1.2px at 8% 12%, #fff 50%, transparent 51%), radial-gradient(1px 1px at 24% 28%, #fff 50%, transparent 51%),
          radial-gradient(1.4px 1.4px at 43% 7%, #fff 50%, transparent 51%), radial-gradient(1px 1px at 61% 20%, #fff 50%, transparent 51%), radial-gradient(1.2px 1.2px at 77% 36%, #fff 50%, transparent 51%),
          radial-gradient(1px 1px at 92% 10%, #fff 50%, transparent 51%), radial-gradient(1.1px 1.1px at 52% 40%, #fff 50%, transparent 51%); }
      ${H} .hol-side { position: absolute; bottom: 0; height: 100vh; width: auto; max-width: 48vw; }
      ${H} .xm-mid { position: absolute; left: 0; bottom: 0; width: 100%; height: 32vh; }
      ${LIGHT} .xm-mid { opacity: .7; }
      ${H} .hol-left { left: 0; } ${H} .hol-right { right: 0; }
      ${LIGHT} .hol-side { opacity: .62; }
      @media (max-width: 760px) { ${H} .hol-side { opacity: .4; } }
      ${H} .wrap { position: relative; z-index: 1; }
      ${H} .tb-brand h1 em { color: #3fd17a; } ${LIGHT} .tb-brand h1 em { color: #13893f; }
      /* snowfall behind the cards: two layers of flakes drifting down, endless and cheap (no motion when asked for less) */
      ${H} .xm-fall { position: absolute; inset: -20px 0 0 0; opacity: .75;
        background-image: radial-gradient(2px 2px at 20px 30px, #fff 50%, transparent 52%), radial-gradient(1.6px 1.6px at 120px 140px, #fff 50%, transparent 52%), radial-gradient(2.4px 2.4px at 210px 60px, #fff 50%, transparent 52%),
          radial-gradient(1.4px 1.4px at 70px 220px, #fff 50%, transparent 52%), radial-gradient(2px 2px at 260px 250px, #fff 50%, transparent 52%), radial-gradient(1.5px 1.5px at 160px 20px, #fff 50%, transparent 52%);
        background-size: 300px 300px; animation: xm-fall 26s linear infinite; }
      ${H} .xm-fall.b { background-size: 200px 200px; opacity: .45; animation-duration: 40s; filter: blur(.4px); }
      ${LIGHT} .xm-fall { filter: drop-shadow(0 0 1px rgba(60,90,150,.55)); opacity: .9; }
      @keyframes xm-fall { from { background-position: 0 0, 0 0, 0 0, 0 0, 0 0, 0 0; } to { background-position: 40px 300px, -30px 300px, 20px 300px, -20px 300px, 30px 300px, -10px 300px; } }
      ${H} .xm-fall.b { animation-name: xm-fall-b; }
      @keyframes xm-fall-b { from { background-position: 0 0, 0 0, 0 0, 0 0, 0 0, 0 0; } to { background-position: -20px 200px, 20px 200px, -10px 200px, 10px 200px, -20px 200px, 10px 200px; } }
      .xm-tw { animation: xm-tw 2.4s ease-in-out infinite alternate; } .xm-tw1 { animation-delay: -.8s; } .xm-tw2 { animation-delay: -1.6s; }
      @keyframes xm-tw { from { opacity: 1; } to { opacity: .45; } }
      @media (prefers-reduced-motion: reduce) { ${H} .xm-fall, .xm-tw { animation: none; } }
      /* each tool's logo wears a Santa hat; the picker's title gets one beside it */
      ${H} .brand-home { position: relative; }
      .xm-hat { position: absolute; width: 1.5em; left: -0.5em; top: -0.78em; transform: rotate(-22deg); pointer-events: none; filter: drop-shadow(0 1px 1px rgba(0,0,0,.35)); }
      .xm-hat svg, .hol-jack-title { display: block; width: 100%; height: auto; }
      .hol-jack-title { display: inline-block; width: 0.95em; margin-left: 0.2em; vertical-align: 0.05em; }
      /* the home cards: snow on top, a string of lights hung under it */
      ${H} #home-content .hm-card { position: relative; }
      ${H} #home-content .hm-card::before { content: ''; position: absolute; left: -9px; right: -9px; top: -30px; height: 46px; pointer-events: none; z-index: 2;
        background: url("${CAP}") no-repeat 0 0 / 100% 100%; filter: drop-shadow(0 2px 2px rgba(0,0,0,.28)); }
      /* room for the piles: they rise ~22px over a card's top edge */
      ${H} #home-content .hm-card { margin-top: 12px; } ${H} .nt { margin-bottom: 10px; }
      ${LIGHT} #home-content .hm-card::before { filter: drop-shadow(0 1px 0 #93afd8) drop-shadow(0 3px 4px rgba(60,100,170,.28)); }
      @media (max-width: 760px) { ${H} #home-content .hm-card::before { left: 0; right: 0; } }   /* cards meet the screen edge: no overhang, no sideways scroll */
      ${H} #home-content .hm-card:nth-child(even)::before { background-image: url("${CAP2}"); }
      /* frozen: an icy rim with a cold glow, a frosty sheen along the top, frost crystals in two corners */
      ${DARK} #home-content .hm-card, ${DARK} .nt { border-color: rgba(150,200,255,0.42);
        box-shadow: 0 0 0 1px rgba(150,200,255,0.10), 0 0 22px -6px rgba(110,170,255,0.45), inset 0 1px 0 rgba(255,255,255,0.14), inset 0 18px 26px -20px rgba(200,230,255,0.40); }
      ${DARK} #home-content .hm-card:hover { border-color: rgba(185,220,255,0.75); box-shadow: 0 0 0 1px rgba(170,215,255,0.25), 0 0 30px -4px rgba(120,180,255,0.6), inset 0 18px 26px -20px rgba(200,230,255,0.5); }
      ${LIGHT} #home-content .hm-card, ${LIGHT} .nt { border-color: rgba(90,140,210,0.45); box-shadow: 0 0 18px -6px rgba(90,150,230,0.45), inset 0 16px 22px -18px rgba(120,170,235,0.35); }
      ${H} #home-content .hm-card { background-image: url("${FROST[0]}"), url("${FROST[1]}"), radial-gradient(160px 90px at 0 100%, rgba(190,225,255,0.10), transparent 70%),
          radial-gradient(160px 90px at 100% 0, rgba(190,225,255,0.08), transparent 70%), linear-gradient(180deg, color-mix(in srgb, #9fd0ff 7%, var(--surface0)), var(--surface0) 60px);
        background-repeat: no-repeat; background-position: 0 100%, 100% 0; background-size: 96px 96px, 76px 76px, auto, auto, auto; }
      ${LIGHT} #home-content .hm-card { background-image: url("${FROST_L[0]}"), url("${FROST_L[1]}"), radial-gradient(160px 90px at 0 100%, rgba(120,170,235,0.10), transparent 70%),
          radial-gradient(160px 90px at 100% 0, rgba(120,170,235,0.08), transparent 70%), linear-gradient(180deg, color-mix(in srgb, #9fd0ff 12%, var(--surface0)), var(--surface0) 60px); }
      ${H} #home-content .hm-card::after { content: ''; position: absolute; left: 22px; right: 22px; top: 5px; height: 13px; pointer-events: none; z-index: 2;
        background: url("${STRING}") repeat-x 0 0 / 96px 13px; opacity: .9; }
      .xm-sleigh { position: fixed; left: 0; top: 0; width: 230px; height: 70px; pointer-events: none; z-index: 2147483000; color: #e9eefc; opacity: .92; }
      ${LIGHT} .xm-sleigh { color: #24345e; }
      .xm-sleigh svg { width: 100%; height: 100%; display: block; }`;
    const style = document.createElement('style'); style.id = 'holiday-css'; style.textContent = css; document.head.appendChild(style);

    const deco = () => {
      if (document.body && !document.querySelector('.hol-scene')) document.body.insertAdjacentHTML('afterbegin', `<div class="hol-scene" aria-hidden="true"><div class="xm-fall b"></div>${MID}${LEFT}${RIGHT}<div class="xm-fall"></div></div>`);
      for (const a of document.querySelectorAll('.brand-home')) if (!a.querySelector('.xm-hat')) a.insertAdjacentHTML('beforeend', `<span class="xm-hat">${HAT}</span>`);
      const brand = document.querySelector('body > .wrap > .brand');
      if (brand && !brand.querySelector('.hol-jack-title')) brand.insertAdjacentHTML('beforeend', HAT.replace('<svg ', '<svg class="hol-jack-title" '));
    };
    // Santa's sleigh and reindeer cross the top once a visit, the lead one's nose lit
    const deer = (x) => `<g transform="translate(${x} 0)"><path d="M0 34Q2 24 14 24H34Q42 24 44 18L48 10L52 12L50 22Q54 24 52 30L44 32Q40 36 34 36H14Z"/>`
      + `<path d="M6 36L0 50M12 36L14 50M30 36L24 50M36 36L42 50" stroke="currentColor" stroke-width="3" stroke-linecap="round" fill="none"/>`
      + `<path d="M48 10L44 0M48 10L52 0M46 4L40 2M50 4L56 2" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></g>`;
    const SLEIGH = `<svg viewBox="0 0 230 70" aria-hidden="true"><g fill="currentColor">${deer(118)}${deer(170)}
      <path d="M10 30H70Q84 30 86 18L92 18Q92 40 74 44H24Q12 44 10 30Z"/><path d="M8 52H90Q98 52 100 44" stroke="currentColor" stroke-width="3" fill="none" stroke-linecap="round"/>
      <path d="M22 44V52M74 44V52" stroke="currentColor" stroke-width="3"/>
      <circle cx="40" cy="18" r="8"/><path d="M30 30Q30 20 40 22Q50 20 50 30Z"/><path d="M34 12L44 4L50 12Z"/><circle cx="51" cy="5" r="2.6"/>
      <rect x="54" y="14" width="18" height="16" rx="3"/></g>
      <path d="M86 26Q104 30 124 30M86 26Q130 26 176 30" stroke="currentColor" stroke-width="1.2" fill="none" opacity=".8"/>
      <circle cx="223" cy="30" r="3.2" fill="#ff4d5e"><animate attributeName="opacity" values="1;.4;1" dur="1s" repeatCount="indefinite"/></circle></svg>`;
    const sleigh = () => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      try { if (!q && sessionStorage.getItem('holBats') === on.key) return; sessionStorage.setItem('holBats', on.key); } catch (e) {}
      const h = document.createElement('div'); h.className = 'xm-sleigh'; h.innerHTML = SLEIGH; h.setAttribute('aria-hidden', 'true');
      document.body.appendChild(h);
      const W = window.innerWidth, y = Math.min(120, window.innerHeight * 0.12), s = W < 600 ? 0.55 : 0.8;
      const a = h.animate([0, 0.25, 0.5, 0.75, 1].map((t, k) => ({ transform: `translate(${-260 + t * (W + 300)}px, ${y + 40 - t * 50 + Math.sin(t * Math.PI * 3) * 10}px) scale(${s}) rotate(-5deg)`, opacity: k === 0 || k === 4 ? 0 : 0.92 })),
        { duration: 8000, delay: 700, easing: 'linear', fill: 'both' });
      a.onfinish = () => h.remove();
    };
    const go = () => { deco(); sleigh(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
    window.addEventListener('load', deco);
  }
})();
