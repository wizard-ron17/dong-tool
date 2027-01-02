// Ron's Tools chrome: the parts every app shares, drawn once. The main nav
// (Home / Stats / Recap / Schedule / Tools), the tools menu, the sport
// switcher, the light/dark toggle and the footer.
//
// Each app keeps empty placeholders with the same ids and classes it always
// had (so its own CSS and code still find them) and passes what differs:
//
//   <nav id="main-nav"></nav>
//   <div class="nav-tools-menu" id="nav-tools-menu"></div>
//   <footer class="site-foot"></footer>
//   <script>RonChrome.mount({ sport: 'nba', season: '2026-27', credit: 'A hoop tool', tools: [...] })</script>
//
// mount() fills whichever placeholders exist when it's called and remembers
// the config, so a page whose footer comes later just calls RonChrome.mount()
// again after it. The sport menu builds itself. Loaded in <head>, before the
// page's own scripts, which use the globals at the bottom (currentTheme,
// closeNavTools, ...).
// the holiday touches (/holiday.js): on a few days a year, by date. A ?holiday= preview is kept for the tab here, in <head>,
// before the app's router strips the query (WebKit runs the deferred holiday.js after that)
try { const hq = new URLSearchParams(location.search).get('holiday'); if (hq === 'off') sessionStorage.removeItem('ronHoliday'); else if (hq) sessionStorage.setItem('ronHoliday', hq); } catch (e) {}
if (!document.querySelector('script[src^="/holiday.js"]')) { const h = document.createElement('script'); h.src = '/holiday.js'; h.defer = true; document.head.appendChild(h); }
// the backgrounds (/scene.js): each sport's playing surface, on by default; ?bg=off turns them off for the tab. The choice is
// kept here, in <head>, before the app's router can strip the query: scene.js (deferred) reads it from sessionStorage.
try { const bg = new URLSearchParams(location.search).get('bg'); if (bg === 'off') sessionStorage.setItem('ronScene', 'off'); else if (bg === 'night') sessionStorage.setItem('ronScene', 'night'); } catch (e) {}
if (!document.querySelector('script[src^="/scene.js"]')) { const h = document.createElement('script'); h.src = '/scene.js'; h.defer = true; document.head.appendChild(h); }
// brief.js: a board's small print as pills, a heading and one How it works sheet
if (!document.querySelector('script[src^="/brief.js"]')) { const h = document.createElement('script'); h.src = '/brief.js'; h.defer = true; document.head.appendChild(h); }
// mybets.js: a visitor's own bet tracker, kept in their browser (off on Ron's Mac, which has his)
if (!document.querySelector('script[src^="/mybets.js"]')) { const h = document.createElement('script'); h.src = '/mybets.js'; h.defer = true; document.head.appendChild(h); }
// home.js: the home cards' icon chips, elevation and glow, the same on every sport
if (!document.querySelector('script[src^="/home.js"]')) { const h = document.createElement('script'); h.src = '/home.js'; h.defer = true; document.head.appendChild(h); }
(function () {
  // Styles for the header, main nav, tools menu, sport switcher and footer: the rules that were identical in all four apps.
  // Injected from <head>, so each page's own <style> (loaded after) still wins.
  // A rule with a page-specific override of the same selector stays in the page.
  const CSS = `
  .tb-brand { display: flex; align-items: center; gap: 0.4rem; flex-shrink: 0; }
  .tb-right { display: flex; align-items: center; gap: 0.5rem; margin-left: auto; }
  .ron-fresh { font-size: 0.72rem; font-weight: 600; color: var(--muted); white-space: nowrap; padding: 0.22rem 0.55rem; border-radius: 999px; background: var(--surface1); border: 1px solid var(--border); }
  .ron-fresh:empty { display: none; }
  .ron-fresh.stale { color: var(--gold); }
  .ron-fresh[onclick] { cursor: pointer; }
  .ron-fresh[onclick]:hover { color: var(--text); }
  .lb-toolbar .ron-fresh { margin-right: auto; }
  .ron-stale { margin: 0 0 0.8rem; padding: 0.55rem 0.8rem; border: 1px solid var(--gold); border-radius: 9px; background: color-mix(in srgb, var(--gold) 10%, transparent); color: var(--text); font-size: 0.78rem; line-height: 1.45; }
  .ron-stale b { color: var(--gold); }
  /* Support Ron: the footer's one ask, in the tool's accent with a cup */
  .foot-support { color: var(--accent); font-weight: 700; text-decoration: none; white-space: nowrap; }
  .foot-support::before { content: ''; display: inline-block; width: 0.95em; height: 0.95em; margin-right: 0.25em; vertical-align: -0.12em; background: currentColor; -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23000' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 8h13v5a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6z'/%3E%3Cpath d='M17 10h1.5a2.5 2.5 0 0 1 0 5H17'/%3E%3Cpath d='M8 2.5v2M12 2.5v2'/%3E%3C/svg%3E") center / contain no-repeat; mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23000' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 8h13v5a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6z'/%3E%3Cpath d='M17 10h1.5a2.5 2.5 0 0 1 0 5H17'/%3E%3Cpath d='M8 2.5v2M12 2.5v2'/%3E%3C/svg%3E") center / contain no-repeat; }
  .foot-support:hover { text-decoration: underline; text-underline-offset: 2px; }
  .site-foot { position: relative; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem 1rem; margin: 2.2rem 0 0; padding: 0.9rem 0 0.4rem; border-top: 1px solid var(--border); font-size: 0.75rem; color: var(--muted); }
  .social-links { display: inline-flex; align-items: center; gap: 0.55rem; margin-left: 0.5rem; vertical-align: middle; }
  .social-links a { color: var(--muted); display: inline-flex; transition: color 0.15s; }
  .social-links a:hover { color: var(--accent); }
  .social-links svg { width: 15px; height: 15px; display: block; }
  .foot-data { font-size: 0.7rem; letter-spacing: 0.18em; text-transform: uppercase; display: flex; align-items: center; gap: 0.5rem; }
  .nav-shell { position: relative; z-index: 210; }
  .nav-btn { position: relative; display: flex; align-items: center; justify-content: center; gap: 0.35rem; background: transparent; border: none; border-radius: 8px; color: var(--muted); font-family: var(--font-d); font-size: 1.02rem; font-weight: 700; letter-spacing: 0.03em; padding: 0.45rem 0.7rem; cursor: pointer; transition: color 0.15s; white-space: nowrap; }
  .nav-btn.active::after { content: ''; position: absolute; left: 0.7rem; right: 0.7rem; bottom: -0.1rem; height: 2px; border-radius: 2px; background: var(--accent); }
  .nav-btn:disabled { opacity: 0.32; cursor: not-allowed; }
  .nav-btn svg { display: none; width: 20px; height: 20px; }
  .set-btn:hover { color: var(--accent); border-color: var(--accent); background: var(--surface2); }
  .set-btn svg { width: 18px; height: 18px; display: block; }
  :root[data-theme="light"] .status-badge.fetching { background: rgba(176,125,10,0.14); border-color: rgba(176,125,10,0.4); }
  .sport-switch { position: relative; display: inline-flex; vertical-align: middle; }
  .sport-switch-btn { margin-left: 0.5rem; width: 1.55rem; height: 1.55rem; display: inline-flex; align-items: center; justify-content: center; padding: 0; background: var(--surface1); border: 1px solid var(--border); border-radius: 8px; color: var(--muted); cursor: pointer; font-size: 0.766rem; line-height: 1; transition: color 0.12s, border-color 0.12s, background 0.12s; }
  .sport-switch-btn:hover { color: var(--text); border-color: var(--border2); background: var(--surface2); }
  .sport-switch-btn.open { color: var(--accent); border-color: var(--accent); }
  .sport-menu { position: fixed; top: 0; left: 0; z-index: 260; min-width: 230px; width: max-content; max-width: calc(100vw - 1.5rem); background: var(--surface0); border: 1px solid var(--border2); border-radius: 14px; padding: 0.4rem; box-shadow: 0 18px 48px rgba(0,0,0,0.55); display: none; }
  .sport-menu.open { display: block; animation: sportMenuIn 0.14s ease; }
  .sport-backdrop { position: fixed; inset: 0; z-index: 255; background: rgba(4,8,16,0.55); backdrop-filter: blur(3px); -webkit-backdrop-filter: blur(3px); opacity: 0; pointer-events: none; transition: opacity 0.18s; }
  .sport-backdrop.open { opacity: 1; pointer-events: auto; }
  body.sport-open { overflow: hidden; }
  .sport-item { display: flex; align-items: center; gap: 0.65rem; padding: 0.55rem 0.6rem; border-radius: 10px; text-decoration: none; color: var(--text); min-width: 0; }
  .sport-item .sport-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  a.sport-item:hover { background: var(--surface2); }
  .sport-item.current { background: color-mix(in srgb, var(--accent) 12%, transparent); }
  .sport-ico { font-size: 1.25rem; line-height: 1; width: 1.5rem; text-align: center; }
  .sport-ico img { width: 1.35rem; height: 1.35rem; object-fit: contain; display: block; margin: 0 auto; }
  /* a sport's logo inline in text, where an emoji used to sit: RonChrome.logo(sport) */
  .sp-logo { width: 1.15em; height: 1.15em; object-fit: contain; vertical-align: -0.2em; display: inline-block; }
  .sport-name { font-family: var(--font-d); font-weight: 700; font-size: 0.92rem; }
  .sport-sub { margin-left: auto; font-size: 0.692rem; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  .sport-item.current .sport-sub { color: var(--accent); }
  #nav-tools-btn.active::after { display: none; }
  .nav-caret { display: inline-block; font-size: 0.766rem; font-weight: 900; line-height: 1; transition: transform 0.18s ease; }
  nav.tools-open .nav-caret { transform: rotate(90deg); }
  .nav-tools-backdrop { position: fixed; inset: 0; backdrop-filter: blur(3px); z-index: 235; background: rgba(4,8,16,0.55); opacity: 0; pointer-events: none; transition: opacity 0.2s; }
  .nav-tools-backdrop.open { opacity: 1; pointer-events: auto; }
  #nav-tools-btn { position: relative; color: var(--accent); background: color-mix(in srgb, var(--accent) 11%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 45%, transparent); }
  #nav-tools-btn:hover:not(.active):not(:disabled) { color: var(--accent); background: color-mix(in srgb, var(--accent) 19%, transparent); }
  #nav-tools-btn.active { color: #04170f; background: var(--accent); }
  /* Tools menu (1/02: redrawn, every rule here and none in the pages). Small tiles, an icon and a name; what a tool does shows when it's pointed at. Futures, on
     every sport, is the one row along the bottom. A section has one colour, never from the good / bad ramp. */
  .nav-tools-menu { --g1: #2a9fb5; --g2: #7a7ae8; --g3: #d24e8e; --g4: #c79a46; position: fixed; z-index: 240; background: var(--surface1); border: 1px solid var(--border2); border-radius: 20px; overflow-y: auto; }
  :root[data-theme="light"] .nav-tools-menu { --g1: #0097b3; --g2: #6060d8; --g3: #c73c80; --g4: #a87a22; }
  .nav-tools-menu .g1 { --gc: var(--g1); } .nav-tools-menu .g2 { --gc: var(--g2); } .nav-tools-menu .g3 { --gc: var(--g3); } .nav-tools-menu .g4 { --gc: var(--g4); }
  .nav-menu-group { font-size: 0.655rem; font-weight: 800; letter-spacing: 0.09em; text-transform: uppercase; color: var(--gc); }
  .nt-row { display: grid; gap: 0.4rem; }
  .nav-menu-item { position: relative; display: flex; align-items: center; min-width: 0; width: 100%; cursor: pointer; border-radius: 12px; background: color-mix(in srgb, var(--gc) 7%, var(--surface0)); border: 1px solid color-mix(in srgb, var(--gc) 20%, var(--border)); transition: background 0.15s, border-color 0.15s; }
  .nav-menu-item:hover:not(:disabled), .nav-menu-item:focus-visible { border-color: var(--gc); background: color-mix(in srgb, var(--gc) 16%, var(--surface0)); }
  .nav-menu-item.active { border-color: var(--gc); box-shadow: inset 0 0 0 1px var(--gc); }
  .nav-menu-item:disabled { opacity: 0.32; cursor: not-allowed; }
  .nm-chip { width: 32px; height: 32px; border-radius: 50%; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; background: color-mix(in srgb, var(--gc) 18%, transparent); color: var(--gc); }
  .nm-chip svg { width: 17px; height: 17px; }
  .nm-name { font-family: var(--font-d); font-size: 1rem; font-weight: 700; color: var(--text); line-height: 1.15; min-width: 0; }
  .nav-menu-item.active .nm-name { color: var(--gc); }
  .nav-menu-item .nm-vs { display: table; margin: 0.22rem 0 0; top: 0; font-size: 0.53rem; padding: 0.14rem 0.3rem; }
  .nav-menu-item .nm-soon { position: absolute; top: -0.3rem; right: -0.15rem; font-size: 0.56rem; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; line-height: 1.3; color: var(--text); background: var(--surface2); border-radius: 4px; padding: 0.02rem 0.26rem; }
  .nav-menu-item .nm-new { position: absolute; top: -0.3rem; right: -0.15rem; margin: 0; line-height: 1.3; font-family: var(--font-d); font-size: 0.56rem; font-weight: 700; letter-spacing: 0.06em; color: #0b1220; background: var(--accent); border-radius: 4px; padding: 0.02rem 0.26rem; }
  .tools-up .nw-toast { visibility: hidden; }      /* a news pop-up waits while the menu is open */
  .nt-foot { display: flex; align-items: center; gap: 0.9rem; border-top: 1px solid var(--border); }
  .nt-foot .nav-menu-item { padding: 0.42rem 0.7rem; gap: 0.6rem; text-align: left; }
  .nt-foot .nm-chip { width: 28px; height: 28px; }
  .nt-sub { font-size: 0.735rem; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .nm-go { margin-left: auto; color: var(--dim); font-size: 0.9rem; line-height: 1; }
  .nt-hint { flex: 1; min-width: 0; min-height: 2.1rem; display: flex; align-items: center; font-size: 0.766rem; line-height: 1.35; color: var(--muted); }
  @media (max-width: 600px) {
    .tb-brand { gap: 0.25rem; min-width: 0; }
    .nav-btn { flex: 1 1 0; min-width: 0; flex-direction: column; gap: 0.18rem; font-size: 0.692rem; font-weight: 700; letter-spacing: 0.02em; padding: 0.42rem 0.1rem 0.3rem; border-radius: 10px; }
    .nav-btn svg { display: block; }
    .sport-menu { min-width: 0; width: min(260px, calc(100vw - 1.5rem)); }
    .nav-caret { display: none; }
    .nav-tools-backdrop { background: rgba(0,0,0,0.45); bottom: calc(var(--nav-bottom) + var(--nav-h)); }
    #nav-tools-btn { border-radius: 14px; }
    .nav-tools-menu { left: var(--nav-side); right: var(--nav-side); bottom: calc(var(--nav-bottom) + var(--nav-h) + 0.5rem); max-height: calc(100dvh - var(--nav-bottom) - var(--nav-h) - 2rem); padding: 0.7rem 0.65rem 0.65rem; box-shadow: 0 10px 34px rgba(0,0,0,0.5); transform: translateY(135%); visibility: hidden; transition: transform 0.24s ease, visibility 0s linear 0.24s; -webkit-overflow-scrolling: touch; }
    .nav-tools-menu.open { transform: none; visibility: visible; transition: transform 0.24s ease; }
    .nt-grp { margin-bottom: 0.6rem; }
    .nav-menu-group { padding: 0 0.2rem 0.3rem; }
    .nt-row { grid-template-columns: repeat(6, minmax(0, 1fr)); }
    .nt-row .nav-menu-item { grid-column: span 2; }
    .nt-row .nav-menu-item.nt-half { grid-column: span 3; }
    .nt-row .nav-menu-item { flex-direction: column; justify-content: flex-start; gap: 0.28rem; padding: 0.5rem 0.2rem 0.48rem; text-align: center; }
    .nt-row .nm-chip { width: 28px; height: 28px; }
    .nt-row .nm-chip svg { width: 15px; height: 15px; }
    .nt-row .nm-name { font-size: 0.86rem; }
    .nt-row .nm-vs { margin: 0.2rem auto 0; font-size: 0.5rem; letter-spacing: 0.02em; }
    .nt-foot { padding-top: 0.6rem; }
    .nt-hint { display: none; }
  }
  @media (min-width: 601px) {
    .nav-tools-menu { top: 50%; left: 50%; width: min(880px, 92vw); max-height: min(84vh, 760px); padding: 1.1rem 1.2rem 1rem; box-shadow: 0 30px 90px rgba(0,0,0,0.6); opacity: 0; transform: translate(-50%, -46%) scale(0.94); pointer-events: none; transition: opacity 0.18s ease, transform 0.22s cubic-bezier(.2,.9,.3,1.1); }
    .nav-tools-menu.open { opacity: 1; transform: translate(-50%, -50%) scale(1); pointer-events: auto; }
    .nt-grp { display: grid; grid-template-columns: 6.6rem minmax(0, 1fr); gap: 0.8rem; margin-bottom: 0.85rem; }
    .nav-menu-group { padding-top: 1.15rem; line-height: 1.35; }
    .nt-row { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 0.5rem; }
    .nt-row .nav-menu-item { gap: 0.6rem; padding: 0.5rem 0.65rem; min-height: 50px; text-align: left; }
    .nt-foot { padding-top: 0.85rem; }
    .nt-foot .nav-menu-item { width: auto; flex: 0 0 auto; }
  }
  @media (min-width: 601px) and (prefers-reduced-motion: reduce) { .nav-tools-menu { transition: opacity 0.18s ease; transform: translate(-50%, -50%) scale(1); } }
`;
  if (!document.getElementById('chrome-css')) document.head.insertAdjacentHTML('beforeend', `<style id="chrome-css">${CSS}</style>`);

  // One list for the switcher, in launch order. A new sport is one line here.
  const SPORTS = [
    ['mlb', '/icons/logo.svg', "Ron's Dong Tool", 'MLB'],
    ['nfl', '/icons/nfl-logo.svg', "Ron's Tud Tool", 'NFL'],
    ['nhl', '/icons/nhl-logo.svg', "Ron's Puck Tool", 'NHL'],
    ['nba', '/icons/nba-logo.svg', "Ron's Hoop Tool", 'NBA'],
    ['soccer', '/icons/soccer-logo.svg', "Ron's Goal Tool", 'Soccer'],
  ];
  const NAV = [
    ["home", "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M3 11.2 12 4l9 7.2M5.5 9.4V20h13V9.4\"/></svg>", "Home"],
    ["stats", "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><path d=\"M5 20v-7M12 20V5.5M19 20v-10\"/></svg>", "Stats"],
    ["recap", "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><circle cx=\"12\" cy=\"12\" r=\"8.5\"/><path d=\"M12 7.5V12l3.2 1.9\"/></svg>", "Recap"],
    ["schedule", "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><rect x=\"4\" y=\"5.5\" width=\"16\" height=\"14.5\" rx=\"2\"/><path d=\"M8 3.5v4M16 3.5v4M4 10.5h16\"/></svg>", "Schedule"],
    [null, "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linejoin=\"round\"><rect x=\"4\" y=\"4\" width=\"6.5\" height=\"6.5\" rx=\"1.5\"/><rect x=\"13.5\" y=\"4\" width=\"6.5\" height=\"6.5\" rx=\"1.5\"/><rect x=\"4\" y=\"13.5\" width=\"6.5\" height=\"6.5\" rx=\"1.5\"/><rect x=\"13.5\" y=\"13.5\" width=\"6.5\" height=\"6.5\" rx=\"1.5\"/></svg>", "Tools"],
  ];
  const SOCIAL = [
    ["YouTube", "<svg viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M23.5 6.2s-.2-1.6-.9-2.3c-.8-.9-1.8-.9-2.2-1C17.6 2.6 12 2.6 12 2.6h0s-5.6 0-8.4.3c-.4.1-1.4.1-2.2 1-.7.7-.9 2.3-.9 2.3S0 8.1 0 10v1.9c0 1.9.2 3.8.2 3.8s.2 1.6.9 2.3c.8.9 1.9.8 2.4.9 1.7.2 7.5.3 7.5.3s5.6 0 8.4-.3c.4 0 1.4-.1 2.2-1 .7-.7.9-2.3.9-2.3s.2-1.9.2-3.8V10c0-1.9-.2-3.8-.2-3.8zM9.5 14.7V7.3l6.4 3.7-6.4 3.7z\"/></svg>", "https://www.youtube.com/@greenmeansgosports"],
    ["X", "<svg viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M18.9 2H22l-7.6 8.7L23 22h-6.6l-5.2-6.8L5 22H2l8.1-9.3L1.5 2h6.8l4.7 6.2L18.9 2z\"/></svg>", "https://x.com/GMGoBetting"],
    ["Discord", "<svg viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M20.3 4.4A19.5 19.5 0 0 0 15.6 3c-.2.4-.5.9-.7 1.3a18 18 0 0 0-5.8 0c-.2-.4-.4-.9-.7-1.3a19.6 19.6 0 0 0-4.7 1.4C1.7 8 1 11.5 1.3 15a19.8 19.8 0 0 0 5.6 2.8c.4-.6.8-1.2 1.1-1.9-.6-.2-1.2-.5-1.7-.9.1-.1.3-.2.4-.3a14 14 0 0 0 11.8 0c.1.1.3.2.4.3-.5.4-1.1.7-1.7.9.3.7.7 1.3 1.1 1.9A19.8 19.8 0 0 0 22.7 15c.4-4-.6-7.5-2.4-10.6zM8.5 12.8c-.8 0-1.4-.7-1.4-1.6 0-.9.6-1.6 1.4-1.6.8 0 1.5.7 1.4 1.6 0 .9-.6 1.6-1.4 1.6zm7 0c-.8 0-1.4-.7-1.4-1.6 0-.9.6-1.6 1.4-1.6.8 0 1.5.7 1.4 1.6 0 .9-.6 1.6-1.4 1.6z\"/></svg>", "https://gmgsports.buildr.bet/"],
  ];
  const GEAR_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.8 1.17V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 7.18 19.7l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 3.09 14H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.3 7.18l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 10 3.09V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 2.82 1.21l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 20.91 10H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

  let CFG = null;
  const themeHooks = [];

  // ── Markup ────────────────────────────────────────────────────────────────
  function navHtml(c) {
    const dis = c.navDisabled ? ' disabled' : '';
    // a page that isn't a sport (Ron's Plays) brings its own buttons: [[nav, icon, label]], the first one lit
    if (c.nav) return c.nav.map(([nav, icon, label], i) => `<button class="nav-btn${i ? '' : ' active'}" data-nav="${nav}" onclick="switchNav('${nav}')">${icon}<span>${label}</span></button>`).join('');
    return NAV.map(([nav, icon, label]) => nav
      ? `<button class="nav-btn${nav === 'home' ? ' active' : ''}" data-nav="${nav}" onclick="switchNav('${nav}')"${nav === 'home' ? '' : dis}>${icon}<span>${label}</span></button>`
      : `<button class="nav-btn" id="nav-tools-btn" onclick="toggleNavTools(event)"${dis}>${icon}<span>${label}</span><span class="nav-caret">▶</span></button>`).join('');
  }
  /**
   * tools: [{ group: 'Offense', g: 'g1' } | { nav, g, icon, name, desc, soon? }]. `futures` goes along the bottom, in no section.
   * g1-g4 pick the group's colour; `name` may carry a badge (<span class="nm-new">NEW</span>).
   * A `soon` item (or every item, with toolsDisabled, until the page enables them) is disabled.
   */
  const plainDesc = (h) => { const d = document.createElement('div'); d.innerHTML = h || ''; return d.textContent.replace(/"/g, '&quot;'); };
  function toolsHtml(c) {
    // half: three across on a phone, the last two or four two across, so none sits alone on a row
    const item = (t, sub = '', half) => `<button class="nav-menu-item ${t.g}${half ? ' nt-half' : ''}"${t.nav ? ` data-nav="${t.nav}" onclick="switchNav('${t.nav}')"` : ''} data-desc="${plainDesc(t.desc)}" aria-description="${plainDesc(t.desc)}"${t.soon || c.toolsDisabled ? ' disabled' : ''}><span class="nm-chip">${t.icon}</span><span class="nm-name">${t.name}</span>${sub}</button>`;
    const secs = []; for (const t of c.tools || []) if (t.group != null) secs.push({ ...t, of: [] }); else if (t.nav !== 'futures') secs.at(-1).of.push(t);
    const fut = (c.tools || []).find(t => t.nav === 'futures');
    return secs.filter(s => s.of.length).map(s => `<div class="nt-grp ${s.g}"><div class="nav-menu-group">${s.group}</div><div class="nt-row">${s.of.map((t, i, L) => item(t, '', L.length - i <= [0, 4, 2][L.length % 3])).join('')}</div></div>`).join('')
      + `<div class="nt-foot">${fut ? item(fut, '<span class="nt-sub">Season-long odds at every book</span><span class="nm-go" aria-hidden="true">&rarr;</span>') : ''}<span class="nt-hint" aria-hidden="true"></span></div>`;
  }
  // what a tool does, along the bottom while it's pointed at or tabbed to
  for (const ev of ['mouseover', 'focusin']) document.addEventListener(ev, (e) => {
    const b = e.target.closest?.('#nav-tools-menu .nav-menu-item'), h = b && document.querySelector('.nt-hint'); if (h) h.textContent = b.dataset.desc;
  });
  function sportMenuHtml(cur) {
    return SPORTS.map(([sp, ico, name, sub]) =>
      `<a class="sport-item${sp === cur ? ' current' : ''}" href="/${sp}/"><span class="sport-ico"><img src="${ico}" alt=""></span><span class="sport-name">${name}</span><span class="sport-sub">${sub}</span></a>`).join('');
  }
  function footHtml(c) {
    const lbl = (SPORTS.find(s => s[0] === c.sport) || [])[3] || c.sport.toUpperCase();
    return `<span class="foot-data">${lbl} · <span id="eyebrow-season">${c.season}</span> · ${c.source ? c.source + ' · ' : ''}<span id="status-badge" class="status-badge fetching">Loading</span></span>
    <span class="foot-credit">${c.credit} inspired by Green Means Go · <a class="rw-about" href="javascript:void(0)" onclick="RonWelcome.open()" style="color:inherit;text-decoration:underline;text-underline-offset:2px">About</a> · <a class="rw-about" href="/models/" style="color:inherit;text-decoration:underline;text-underline-offset:2px">Models</a> · <a class="rw-about foot-support" href="javascript:void(0)" onclick="RonChrome.support()">Support Ron</a>
      <span class="social-links">${SOCIAL.map(([label, svg, href]) => `<a href="${href}" target="_blank" rel="noopener" aria-label="${label}">${svg}</a>`).join('')}</span>
    </span>`;
  }

  /** Fill the placeholders that exist now; remember the config for the ones that come later. */
  function mount(cfg) {
    if (cfg) CFG = { ...CFG, ...cfg };
    const c = CFG; if (!c) return;
    const fill = (el, html) => { if (el && !el.dataset.rt) { el.innerHTML = html; el.dataset.rt = '1'; } };
    fill(document.getElementById('main-nav'), navHtml(c));
    if (c.tools) fill(document.getElementById('nav-tools-menu'), toolsHtml(c));
    fill(document.querySelector('footer.site-foot'), footHtml(c));
    if (!document.getElementById('sport-menu') && document.body) {
      document.body.insertAdjacentHTML('beforeend', `<div class="sport-menu" id="sport-menu">${sportMenuHtml(c.sport)}</div>`);
    }
    fill(document.getElementById('settings-btn'), GEAR_SVG);
    if (c.tools && document.body) vsLoad();
  }

  // ── Ours vs the close (/vsmarket.js), loaded once a page has tools ──
  // A chip on each tool in the Tools menu and beside each board's "Updated ... ago" (the board's panel names the tool),
  // from vsmarket.js's per-market table. Boards redraw their toolbars, so a light observer puts the chip back.
  let vsP = null, vsQ = false;
  function vsLoad() {
    vsP ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/vsmarket.js?v=4'; s.onload = ok; s.onerror = no; document.head.appendChild(s); })
      .then(() => window.RonVs.ready).then(() => { vsPaint(); new MutationObserver(() => { if (!vsQ) { vsQ = true; requestAnimationFrame(() => { vsQ = false; vsPaint(); }); } }).observe(document.body, { childList: true, subtree: true }); }, () => {});
  }
  function vsPaint() {
    const V = window.RonVs, sp = CFG?.sport; if (!V || !V.TOOLS[sp]) return;
    for (const b of document.querySelectorAll('.nav-menu-item[data-nav]')) {
      const n = b.querySelector('.nm-name'); if (!n || n.querySelector('.nm-vs')) continue;
      const h = V.chip(sp, b.dataset.nav, { menu: true }); if (h && !h.includes('vs-none')) n.insertAdjacentHTML('beforeend', h);
    }
    for (const el of document.querySelectorAll('.ron-fresh')) {
      const nav = (el.closest('.panel')?.id || '').replace(/^panel-/, ''), next = el.nextElementSibling;
      const have = next?.classList.contains('ron-vs') ? next : null;
      if (have && have.dataset.nav === nav && !window.ronVsOff?.()) continue;
      const h = V.chip(sp, nav); have?.remove();
      if (h) { el.insertAdjacentHTML('afterend', h); el.nextElementSibling.dataset.nav = nav; }
    }
  }

  // ── Theme ─────────────────────────────────────────────────────────────────
  // The pre-paint script in each page's <head> already set data-theme; this
  // sets it from Settings and tells the page.
  function currentTheme() { return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'; }
  function setTheme(n) {
    document.documentElement.setAttribute('data-theme', n);
    try { localStorage.setItem('theme', n); } catch (e) {}
    themeHooks.forEach(f => { try { f(n); } catch (e) { console.error(e); } });
  }
  /** Run on every flip: pages repaint their theme-matched team logos here. */
  const onTheme = (f) => { themeHooks.push(f); };

  // ── Sport switcher ────────────────────────────────────────────────────────
  // Jump straight to another app; the logo goes to the full landing page.
  function sportBackdrop(on) {
    let el = document.getElementById('sport-backdrop');
    if (!el) {
      el = document.createElement('div');
      el.id = 'sport-backdrop';
      el.className = 'sport-backdrop';
      el.addEventListener('click', closeSportMenu);
      document.body.appendChild(el);
    }
    el.classList.toggle('open', on);
    document.body.classList.toggle('sport-open', on);
  }
  /** Hang the menu under the arrow, right-aligned to it, clamped to the screen. */
  function placeSportMenu(menu, btn) {
    const r = btn.getBoundingClientRect(), w = menu.offsetWidth, pad = 12;
    menu.style.top = Math.round(r.bottom + 8) + 'px';
    menu.style.left = Math.round(Math.max(pad, Math.min(r.right - w, window.innerWidth - w - pad))) + 'px';
  }
  function toggleSportMenu(e) {
    e.stopPropagation();
    const menu = document.getElementById('sport-menu'), btn = document.getElementById('sport-switch-btn');
    if (!menu || !btn) return;
    const open = menu.classList.toggle('open');
    btn.classList.toggle('open', open);
    sportBackdrop(open);
    if (open) placeSportMenu(menu, btn);   // after .open, so offsetWidth is real
  }
  function closeSportMenu() {
    document.getElementById('sport-menu')?.classList.remove('open');
    document.getElementById('sport-switch-btn')?.classList.remove('open');
    if (document.getElementById('sport-backdrop')) sportBackdrop(false);
  }

  // ── Tools menu ────────────────────────────────────────────────────────────
  let navToolsOpen = false;
  const toolsEls = () => ['nav-tools-menu', 'nav-tools-backdrop', 'main-nav'].map(id => document.getElementById(id));
  function openNavTools() { navToolsOpen = true; document.documentElement.classList.toggle('tools-up', true); const [m, b, n] = toolsEls(); m?.classList.add('open'); b?.classList.add('open'); n?.classList.add('tools-open'); }
  function closeNavTools() { navToolsOpen = false; document.documentElement.classList.toggle('tools-up', false); const [m, b, n] = toolsEls(); m?.classList.remove('open'); b?.classList.remove('open'); n?.classList.remove('tools-open'); }
  function toggleNavTools(e) { e?.stopPropagation(); navToolsOpen ? closeNavTools() : openNavTools(); }

  // A tap outside either menu closes it (the sport menu lives at body level, not
  // inside .sport-switch, so both have to be named), and so does Escape.
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.sport-switch, .sport-menu')) closeSportMenu();
    if (navToolsOpen && !e.target.closest('#nav-tools-menu') && !e.target.closest('#nav-tools-btn')) closeNavTools();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (navToolsOpen) closeNavTools();
    closeSportMenu();
  });
  document.addEventListener('DOMContentLoaded', () => mount());

  // ── Showing a page ────────────────────────────────────────────────────────
  /**
   * The part of every app's switchNav that's the same everywhere: show the
   * panel, light its nav button (the Tools button on a tool's page, and the
   * tool in the menu), set the tab title, close the menu. The app keeps its
   * own state, rendering and URL.
   */
  function show(nav, { title } = {}) {
    document.querySelectorAll('.panel').forEach(p => p.classList.toggle('visible', p.id === 'panel-' + nav));
    document.querySelectorAll('.nav-btn[data-nav]').forEach(b => b.classList.toggle('active', b.dataset.nav === nav));
    document.getElementById('nav-tools-btn')?.classList.toggle('active', (CFG?.tools || []).some(t => t.nav === nav));
    document.querySelectorAll('.nav-menu-item[data-nav]').forEach(b => b.classList.toggle('active', b.dataset.nav === nav));
    // a page with no title of its own gets one from its tools-menu name
    const app = (SPORTS.find(x => x[0] === CFG?.sport) || [])[2] || document.title;
    const t = (CFG?.tools || []).find(x => x.nav === nav), btn = NAV.find(x => x[0] === nav);
    const plain = (html) => { const d = document.createElement('div'); d.innerHTML = html; d.querySelectorAll('.nm-new, .nm-soon, .nm-vs').forEach(x => x.remove()); return d.textContent.trim(); };
    const name = t ? plain(t.name) : nav !== 'home' && btn ? btn[2] : '';
    document.title = title || (name ? `${name} · ${app}` : app);
    closeNavTools();
  }

  // ── Freshness ─────────────────────────────────────────────────────────────
  // How old the prices are, on every board, and a banner when they're too old
  // to trust: a build cron can fail (NHL's opening day) and the page would
  // keep serving yesterday's scratches without a word. Each app reports its
  // data's build time once it loads, with the start times of its unfinished games:
  //   RonChrome.fresh(data.generatedAt, { starts: [iso, ...] })
  // and boards print RonChrome.freshHtml() wherever they want the label; every
  // label on the page ticks once a minute. The banner shows only around games
  // (one in progress or starting within 6 hours) and only once the build is
  // over STALE_MIN old: off days build once a morning, and NHL's afternoon has
  // a 4-hour gap between builds by design.
  const STALE_MIN = 270;
  let FRESH = null;
  function freshAgo(t) {
    const m = Math.floor((Date.now() - t) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + 'm ago';
    if (m < 48 * 60) return Math.floor(m / 60) + 'h' + (m < 6 * 60 && m % 60 ? ' ' + (m % 60) + 'm' : '') + ' ago';
    return Math.floor(m / 1440) + 'd ago';
  }
  const freshLive = () => { const now = Date.now(); return !!FRESH && FRESH.starts.some(s => s > now - 4 * 3600e3 && s < now + 6 * 3600e3); };
  const freshStale = () => freshLive() && (Date.now() - FRESH.t) / 60000 > STALE_MIN;
  const freshTitle = () => FRESH ? `Prices built ${new Date(FRESH.t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : '';
  function freshHtml() {
    if (!FRESH) return '<span class="ron-fresh"></span>';
    return `<span class="ron-fresh${freshStale() ? ' stale' : ''}" title="${freshTitle()} · tap for status" onclick="RonChrome.status()">Updated ${freshAgo(FRESH.t)}</span>`;
  }
  function freshPaint() {
    if (!FRESH) return;
    for (const el of document.querySelectorAll('.ron-fresh')) {
      el.textContent = 'Updated ' + freshAgo(FRESH.t); el.title = freshTitle() + ' · tap for status'; el.classList.toggle('stale', freshStale());
    }
    let b = document.getElementById('ron-stale');
    if (freshStale()) {
      if (!b) {
        const top = document.querySelector('header.topbar'); if (!top) return;
        top.insertAdjacentHTML('afterend', '<div class="ron-stale" id="ron-stale" role="status"></div>');
        b = document.getElementById('ron-stale');
      }
      b.innerHTML = `<b>These prices are ${freshAgo(FRESH.t).replace(' ago', '')} old.</b> Lineup news, scratches and line moves since then aren't in them. Our hourly update is late; check back soon.`;
    } else b?.remove();
  }
  function fresh(iso, { starts = [] } = {}) {
    const t = Date.parse(iso); if (!(t > 0)) return;
    FRESH = { t, starts: starts.map(x => Date.parse(x)).filter(x => x > 0) };
    freshPaint();
  }
  setInterval(freshPaint, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) freshPaint(); });

  // ── Status (/status.js): every sport's builds and data, loaded on first use ──
  // ?status in the URL opens it once the page is up; so does tapping any "Updated ... ago".
  let statusP = null;
  function status() {
    statusP ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/status.js'; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
    return statusP.then(() => window.RonStatus.open());
  }
  if (new URLSearchParams(location.search).has('status')) {
    const go = () => setTimeout(status, 0);
    if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
  }

  // ── Support Ron (/support.js): Ko-fi tips, loaded on first use ──
  let supportP = null;
  function support() {
    supportP ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/support.js'; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
    return supportP.then(() => window.RonSupport.open(), () => { supportP = null; window.open('https://ko-fi.com/tipron', '_blank', 'noopener'); });
  }

  // ── Settings (/settings.js): the books you have, the theme and what +EV counts against; loaded on first use ──
  // A settings link from another device (#set=...; settings.js makes and reads it). After the #, so it's never sent to a server;
  // taken off the address here, before the page's router sees it, and nothing changes until the visitor says yes
  const setLink = () => {
    const m = location.hash.match(/^#set=(.{1,1500})$/); if (!m) return;
    history.replaceState(history.state, '', location.pathname + location.search);
    const go = () => settings(m[1]);
    if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
  };
  window.addEventListener('popstate', setLink, true);   // opened in a tab already here: this comes before the router's own popstate, which clears the #
  let setP = null;
  function settings(link) {
    setP ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/settings.js'; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
    return setP.then(() => typeof link === 'string' ? window.RonSettings.offer(link) : window.RonSettings.open(), () => { setP = null; });
  }
  setLink();

  const logo = (sp) => { const s = SPORTS.find(x => x[0] === sp); return s ? `<img class="sp-logo" src="${s[1]}" alt="">` : ''; };
  /** nav -> { svg, g }: each tool's icon and group from the Tools menu, plus the main nav's (home.js puts them on home cards). */
  function icons() {
    if (!CFG) return null;
    const m = {};
    for (const [nav, svg] of NAV) if (nav) m[nav] = { svg };
    for (const t of CFG.tools || []) if (t.nav && t.icon) m[t.nav] = { svg: t.icon, g: t.g };
    return m;
  }
  window.RonChrome = { mount, onTheme, setTheme, show, fresh, freshHtml, SPORTS, logo, status, support, settings, cfg: () => CFG, freshInfo: () => FRESH, icons };
  Object.assign(window, { currentTheme, sportBackdrop, placeSportMenu, toggleSportMenu, closeSportMenu, openNavTools, closeNavTools, toggleNavTools });
  Object.defineProperty(window, 'navToolsOpen', { get: () => navToolsOpen, configurable: true });
})();
