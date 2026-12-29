# Ron's Tools (dong-tool)

A free sports-betting data site at dong-tool.netlify.app: fair odds from our own
backtested models, next to the market. "Not picks, not a capper." Five apps, Ron's Plays and a
landing page, all static HTML deployed by Netlify from `main`:

| Path | App | Page |
|---|---|---|
| `/` | sport picker | `index.html` |
| `/mlb` | Dong Tool | `mlb/index.html` (~12.6k lines) |
| `/nfl` | Tud Tool | `nfl/index.html` (~9.5k) |
| `/nhl` | Puck Tool | `nhl/index.html` (~6.5k) |
| `/nba` | Hoop Tool | `nba/index.html` (~2.5k) |
| `/soccer` | Goal Tool (Premier League, Champions League, Europa League, La Liga, Serie A, Bundesliga, Ligue 1, MLS) | `soccer/index.html` (~1.7k) |
| `/plays` | Ron's Plays (Picks, Record, Tracker) | `plays/index.html`: public since 12/22 from the odds snapshot. The public Tracker is the visitor's own (`mybets.js`); on the Mac it's Ron's, plus the bot |

Shared by every app:
- `odds.js`: `Odds.am/pct/inline/both` for a chance, `Odds.px(o)` for a posted American price, `Odds.dec(d)` for decimal odds, `Odds.txt(s)` for a label with odds written in it (`data-od` on static HTML): the only ways to print a price, because Settings has an odds format (American or decimal, 12/27). Typed prices go through `Odds.parse`, a filled-in box through `Odds.box`. What's stored, sent or compared stays American: `Odds.us / usO / usDec`. Also `RonTracker` (the parlay slip's Copy for tracker).
- `sgp.js`: the same-game parlay copula.
- `parlay.js`: the parlay slip (state, pricing, markup, styles), on every sport including soccer since 12/28. Every sport's measured correlation rules live here, so a slip prices the same on every page. A page only tags rows with `parAttr({...})` and hands over its data with `RonParlay.provide(sport, {...})`. Every parlay board has an Over/Under (Yes/No for binary props) toggle, `parSideToggleHtml(tool, binary, rerender)`: rows go through `parSideRow`, legs through `parSideTag` / `parSideLeg`, and an under leg is keyed `|u`, which flips its correlations. In parlay mode only a row's checkbox adds the leg (`parOnBox`); the rest of the row opens its card as usual. A card's add buttons are `parAddPair`, both sides at once.
- `app.js`: `dataFetch(file)`, which reads `/<sport>/<file>` from raw GitHub, falls back to the deployed copy, and on localhost reads the local file first. It also keeps typing focus: when a board redraws its own search box mid-keystroke, focus and the cursor move to the new box (same id), so give every typed input an id and don't hand-roll a refocus.
- `chrome.js`: the shared chrome. It draws the main nav, tools menu, sport switcher, settings button and footer. Each app keeps empty placeholders (`#main-nav`, `#nav-tools-menu`, `footer.site-foot`) and calls `RonChrome.mount({ sport, season, credit, tools: [...] })`. The Tools menu is data in that call. A new sport is one line in `SPORTS`. Page extras on a theme flip go in `RonChrome.onTheme(fn)`. Its styles live there too (rules that were identical in all four apps; page-specific overrides stay in the page). An app's `switchNav` calls `RonChrome.show(nav)` for the panel, active states and tab title (derived from the tools menu when the app has none). Data age: each app calls `RonChrome.fresh(builtAt, { starts })` once its data loads; boards print `RonChrome.freshHtml()` (uiView does it for you), and a stale-data banner appears around game time when a build is over 4.5h old.
- `modal.js`: the modal stack manager. Every card and sheet is a body-level backdrop that closes on its own click. This file owns the scroll lock (held while any modal is open) and the keys: Escape closes only the top modal, and ← → step only the top one through its ‹ › buttons. New modals use `RonModal.open(id, { cls, nav, onClose })` / `RonModal.close(id)` (NBA's ladder card is the example). Never add another per-modal keydown or `body.style.overflow` toggle. The modal frame's styles (backdrop, ‹ ›, close) live there too.
- `ladder.js`: the ladder card (distribution chart, over/under bars, ladder of lines) for NFL counts and Yards, NHL and NBA: its styles, plus `RonLadder.chart / side / center / over`. Each app keeps its pmf, metrics and lines, and passes its drift as options (`trimTail`, `plus`, `even`).
- `board.js`: the board toolbar (Filters card and chips, Board/Results tabs, Table/Cards/Compact switch, search box): its styles, plus `uiFilters / uiChip / uiTabs / uiView / uiSearch / matchQ`. New boards build their toolbar from these. `.u-tabs` stays in each app's CSS, because it resets the app's own `.sub-tabs` box and must load after it.
- `slate.js`: the Schedule on every sport. Desktop is a split view: a rail of the day's games, and the picked game on the right. Phone is the list plus a pop-up. The game card leads with a box score, one row per priced player and a column per market, showing projection, even-money line and fair odds. Each cell is a parlay leg, and final games grade themselves. Each page supplies `*Rail(games)`, a panel `(gid) => html` and a box spec. `openGame` starts with `RonSlate.select(gid)`. It also holds the shared game-header styles (`.gm-hero`).
- `share.js`: share cards. A board registers its top rows with `RonShare.set(setFn, () => spec)` each render, and the toolbar's Share button (`uiView`, or `RonShare.button(key)`) draws the top 10 as an image with Copy / Save / Share / Copy as text. Views are Table (the price beside what drives it) and Cards; Compact is retired.
- `trend.js`: the League trend chart on NHL / NFL / NBA Stats tabs (`RonTrend.render(el, spec)`): a per-game rate with rolling averages, σ bands, MACD, zoom. Each page hands it a `series(team)`: NHL goals/game by day (from the schedule's scores), NFL TDs/game by week (tdRecap), NBA threes/game by day (`nba/league-days.json`, a row per regular-season final, written by build-nba). MLB's Stats chart is its own older copy and has not been moved onto this module.
- `status.js`: the site-wide status view (`?status` on any page, or tap a board's "Updated ... ago"; chrome.js loads it on first use). It shows every sport's data build time and each build workflow's runs, with how many of its scheduled runs GitHub actually started in the last 24h (crons are read from the workflow files). A page adds its own rows by defining `window.ronStatusPage = () => html`, built with `RonStatus.row / sec` (MLB and NFL do).
- `brief.js`: a board's small print. chrome.js loads it, and it sorts every `.result-meta`, `.pt-meta`, `.t3-note` and `.pb-head` as a board draws them: short facts become pills, method text moves to the board's one How it works sheet, a table's title becomes a heading. So write a meta line as before: facts under 34 characters, one ` · ` apart. Never leave a paragraph floating over the background.
- `home.js`: the home cards' dressing on every sport (chrome.js loads it): an icon chip on each `.hm-card` title (the tool's Tools-menu icon in its group colour, found from the card's `switchNav('x')`; a card with no tool sets `data-hm-ico`), an accent-tinted border, shadow and hover glow, tinted stat tiles, and each row's photo on a team-colour disc zoomed to the face (MLB swaps in the matchup tool's spot image). The team comes from the row's small print or the NHL mug path, its colour from the page's `window.ronTeamColor(ab)` (a colour or [primary, alt]; near-black primaries take the alt). Token colours otherwise, so holidays carry through. Rules are scoped to `#home-content` to beat the page's own `.hm-*`.
- `welcome.js`: the About modal.
- `odds-live.js`: market odds beside our fair on every board, card, ladder, Schedule box and the parlay slip (12/22). On Ron's Mac it polls the odds server (`/api/odds/*`, odds branch). Everywhere else it reads the public snapshot from `raw.githubusercontent.com/wizard-ron17/ron-odds/main/`: `<sport>.json`, `<sport>/<game>.json` (every book, loaded when a market opens) `weights.json` and Plays' `plays*.json` (Picks board, Open, Record as one array per field, parlay index, faces), and `hist/<sport>/<game>/` (line history, 12/23: `history.js` builds the market modal's and the Picks card's History tab from it; 5-minute change-only steps in 2-hour blocks from when a game first shows, gone at the start; the Record's by-name history stays on the Mac). The odds branch's `local/publish.mjs` pushes that snapshot from the Mac every 5 min. Delete `~/ron-engine/odds-pub/PUSH` to stop it. The page drops a snapshot 30+ min old and any started game, fetches with no cache-busting query (GitHub's 5-min cache is shared), and never calls `/api` off the Mac. `?pub` on localhost previews the public view. Netlify serves none of it, and nothing on the Mac is reachable from outside. Never add a public endpoint on the Mac, and never put the tracker, bot, server status or keys in the snapshot. Page changes still land on main first, then merge into odds.
- `settings.js`: Settings (12/27), the gear in every header (`RonChrome.settings()`, loaded on first use): the visitor's books, the odds format (the page reloads on closing when it changed), what +EV only counts against, and the theme. The theme's only switch is here; a new theme is an entry in its `THEMES` plus the page's colours, applied by `RonChrome.setTheme`. Copy link (12/27) carries them to another device in `#set=`: the other side asks before changing anything, and a new setting needs a key in `linkUrl`, `readLink`, `offer` and `take`. The books live in localStorage (`ronBooks`, a list; none = every book but the opt-in ones) and `odds-live.js` does the work in `bestOf`: every best price, EV, +EV list, main line and the slip use only those, while the market's fair counts every book. The board file carries one best price a side, so a visitor with a list also loads `<sport>-px.json` (every shown book's bare prices, `pxFile` in publish.mjs; `/api/odds/<sport>/px` on the Mac). `cost()` must match odds-core's `feeDec`, or the two disagree on the best. Any new place that shows a price goes through `view()`; `RonLive.booksBtn()` is the button that opens the list. Ron's Plays keeps its own Books filter. No hidden books (12/27): Pinnacle, Circa and Bovada are shown, pickable and in the fair like any other. `AWAY` (odds-core) names the three Ron can't bet: the Record, Lists, parlay index and the rule for which lines qualify leave them out, and picks at them log to `plays-log-away.jsonl`. Bovada's soccer shots void unless he starts, so they show only once he's in the lineup. Hard Rock stays off by default and out of the fair.
- `mybets.js`: the public bet tracker (12/24). Bets live only in the visitor's localStorage (`ronBets`): no account, no server, nothing sent. Track is on a Plays pick card and in the parlay slip on every page; the tab is `/plays/tracker`, with Export CSV, Back up and Restore. It grades from the snapshot's `done/<sport>/<game>.json` (closing fairs written at the start by publish.mjs, box scores added by the odds branch's `local/results_pub.py` every 15 min, kept 45 days). Off on Ron's Mac, where the Tracker is his own; test with `?pub`. Anything read from storage or a file goes through its `clean()`.
- Filter links on Plays (12/24): Copy link puts what differs from the defaults in `?f=`; a new Plays filter needs a line in `LK` or links drop it.
- Soccer leagues (12/25; La Liga, Serie A, Bundesliga, Ligue 1 on 12/26): read a club through `abOf` (soccer-state.js; ESPN gives Monaco and Montpellier both MON). The European shots price is scaled by the league's current level (`levelOf`). One line each in `scripts/soccer-leagues.js` (build, research) and in the page's `LEAGUES`. Files are `soccer/<key>-*.json`; MLS, the first, has no prefix. `/soccer/shots` is every league, `/soccer/epl/shots` one; the pick is remembered (`socLeague`). `D` is the picked leagues merged, every row and game tagged `lg`; Stats shows one league. To add one: `node research/soccer_fetch.mjs <key>`, `python3 research/soccer_audit.py <key>`, `node research/soccer_goals_rows.mjs <key>`, `SOC=<key> python3 research/soccer_goals.py` and `soccer_shots.py`, both parity checks with `<key>`, then `LIVE`, the page's `LEAGUES`, `netlify.toml`'s headers, `SOCCER_LG` (embed.js), `SOCCER` (og.js), `stats.js`. `watch-soccer.yml` rebuilds every 10 min before kickoffs for the lineups. Odds (12/26): its own feed and board (odds branch `local/soccer.mjs`), matched on ESPN ids. Books sell Overs only and price a man as if he starts, so the market's fair is each book's price through a margin fitted on results (`soccer-shade.json`, refit with `~/ron-engine/smartstake/study/soccer_shade.py`), mixed by his chance to start. Margins are huge (every starter's Over: about -33%), and bets both fairs liked didn't pay, so soccer stays OFF Ron's Plays while it's on trial (12/28): every line both fairs like is logged to `plays-log-soccer.jsonl` and graded daily. **Substitute rules (12/28, each from the book's own document):** every book prices a man as if he starts, but FanDuel, Fanatics, theScore, DraftKings and Caesars count a sub (the last two were read as void until 12/29, wrongly), Bovada voids him on shots and on target, and ProphetX / Novig / Polymarket void him on everything. The table is `VOID_SUB` in the odds branch's `soccer.mjs`, copied in `mybets.js` and `bets_grade.py`: change all three. The build carries if-he-starts prices (`pSt`, `sh.st`, `sot.st`) and the board's `m.sk` turns them into EV at those books. A benched player's Over left up at DraftKings or Caesars is a trap: it stands, at a starter's price. **First goal, 2+ goals, assists (12/29):** `scripts/soccer-props.js` prices all three off the goals history plus expected assists (`xa`, the shots he set up, read from ESPN's play-by-play by `chancesOf`; missing play-by-play is null, never 0). One fit for every league: `soccer/props-model.json` from `research/soccer_props.py`, parity `research/soccer_props_parity.mjs`; refit order `soccer_chances.mjs <key>`, the rows scripts, `soccer_props.py`. Rows carry `g2 / gf / as` = [price, price if he starts]. First goal is IF HE'S ON BEFORE IT (books refund the rest), so graders skip a man who came on after it. The Goals board's tabs are `GK` in the page; odds keys `g2 / first / ast`, legs `g2 / gf / ast`; same-game rhos from `research/sgp_soccer_props.py`; market margins from `soccer_shade_props.py`. Starters are even with the close on all three.
- Soccer is first-class (12/28, Ron: "we need to stop ignoring soccer", "keep a special eye on all things soccer"): he rarely opens these pages, so nobody else will notice a wrong number. A feature for the other sports ships here too. `~/ron-engine/soccer-watch.txt` (tools/soccer_watch.py, daily after the calibration watch) flags stale builds, odds that don't match, calibration by starter / sub, prices set without a lineup and missing photos: read it at session start. Parlays: `SGP_SOC` in parlay.js (research/sgp_soccer.py); one player's markets are nested, so a goal with 1+ shot is just the goal.
- Champions League and Europa League (12/26, `ucl`, `uel`): cups, so the history is every game the clubs play in ANY competition (`scripts/soccer-cup.js`, ESPN's per-club schedule), filed by ESPN club id because leagues share abbreviations. Games ESPN has no player shots for (Austria, some cups) count for minutes, never rates. The model adds his starts in the club's last five cup games and the goals its lines usually expect, and its counts are fitted on the five leagues' rows too. Its board looks 30 days ahead. Refit: `node research/soccer_cup_fetch.mjs ucl`, `python3 research/soccer_cup_audit.py ucl`, `node research/soccer_cup_rows.mjs ucl`, then `SOC=ucl` on `soccer_goals.py` / `soccer_shots.py` (the five leagues' rows must be cached) and both parity checks. ESPN's old lines ARE true closes (checked against football-data, 12/26) except Bet365's 2023-24 totals.
- Soccer photos (12/26): ESPN has about 1 European in 20, so the page reads `soccer/faces.json` (`scripts/soccer-faces.mjs`, weekly inside build-soccer): UEFA's photo first, ESPN's next, the Premier League's last. Matched on birth date AND name. Print a face only through the page's `faceUrl` / `faceHtml`.
- `vsmarket.js`: ours vs the closing market, per tool and market. chrome.js loads it and puts a chip on each tool in the Tools menu and beside each board's "Updated ... ago" (it links to that tool on the Models page). Since 12/28 its table is data, `research/vs_close.json`, written by `~/ron-engine/tools/vs_close.py` after a re-grade and read from raw GitHub (a data commit, no deploy). A verdict needs |t| 1.5 or it says Even. A re-grade means all three: `vs_close.py`, `weights_refit.py` applied to `plays-weights.json` (cap .7 under 500 lines; hold a weight the 3+ book closes disagree with), and the Models page's three "vs the closing line" rows.
- `models/index.html`: the walk-forward scorecard (`research/model_audit.json`, re-run `model_audit.py` when a model changes; `NHL_CACHE=research/.cache/nhl` for NHL goals) and the live Track record (`research/track_record.json`, `track_record.py`, daily in `track-record.yml`: every sport's frozen boards against results; `track_state.json` keeps the nights the histories drop). A new market needs a line in track_record.py's `A` and vs_close.py's `T`.

Builds live in `scripts/build-*.js` (GitHub Actions crons in `.github/workflows/`). Link previews live in `netlify/edge-functions/` (`embed.js` meta per route, `og.js` live board cards, `stats.js`). Research lives in `research/` (Python + a few `.mjs` parity replays).

## Rules

**No loose ends (11/12).** Ron wants no follow-ups or reworks.
- Audit a new input before building on it: coverage counted against a trusted reference, and its errors read (the exchange indexer was wired in missing about half its lines).
- Rules, steps, fees and formats come from the primary source (docs, API responses, app code), never assumed (Polymarket's price steps).
- Exhaust docs, stored data and a site's own bundle before asking Ron to do something; ask only for what needs him (bet links were doable all along).
- Session start: read `~/ron-engine/OPEN.md` (private ledger of loose ends and unanswered recs) and flag anything due.
- Done means done where Ron sees it: every page, card and modal that shows the thing, phone width, a server restart for `.mjs` changes, and the sibling sports, books and markets.
- A rec, question, skipped step or unverified piece never lives only in chat: it goes in OPEN.md with a date and the default taken if Ron never answers.
- End a task with Done / Not done / Needs you (at most 3, each with a recommended default). Keep TODO.md and OPEN.md current as you finish work.

**Pushing.**
- A code push is a Netlify deploy and costs build minutes. Commit as work lands.
- Push when Ron says so, or on your own once there are **5+ unpushed commits** (`git log origin/main..main`).
- Below that, don't ask; just report "committed, N unpushed".
- Data-only commits (`{mlb,nfl,nhl,nba}/*.json`, `scripts/`, `research/`, `.github/`) don't deploy (netlify.toml `ignore`).

**Data files.**
- Never commit a locally built data file. Local builds time out or quietly produce worse data.
- Rebuild in CI (`gh workflow run build-<sport>.yml`, after asking), and `git checkout` any local data you built.
- Never blindly take `--theirs` on a data.json conflict.
- Pages read data through `dataFetch` from raw.githubusercontent.com. A new data file must be `<sport>/*.json` and go through `dataFetch`, or it goes stale, because deploys skip data commits.

**Verify before you say done.**
- `npm run check` (setup once: `npm install --prefix tools`). It runs static checks, then every app and key routes in Chromium at desktop and phone width: page errors, CSS rules the browser dropped, sideways scroll, empty renders.
- Flags: `--static` (1s), `--only nhl`, `--webkit` (iPhone crashes are WebKit memory kills; headless Chrome won't show them).
- Screenshots land in `tools/shots/`.

**Moving CSS into a module.** Remove a rule from an app only if the browser parses it identically. Never move a rule whose selector still has an override left in any app, or one that a later top-level rule overrides: module CSS loads before the page's `<style>`. Prove it with a computed-style diff against a worktree of HEAD (the recipe is in Claude's memory).

**Editing the big pages.**
- **Grep the stylesheet, not just the markup, before choosing a class or function prefix.** nfl/index.html carries MLB's dead-but-live `.pk-*` CSS, and NBA's birthdays had to be `bday*` because `bd*` was taken.
- **Shared chrome is a module, not a copy.** The nav, tools menu, sport switcher, settings button, footer (`chrome.js`) and parlay slip (`parlay.js`) are drawn once. Change them there, never per app. What's still copied per app (the header's brand block, the schedule row, the chrome's CSS) is copied verbatim from an existing app, never redrawn: the nav icons were redrawn wrong twice.
- `.wrap` is `z-index: 1`. An overlay inside it paints under a body-level backdrop, so re-parent it to `<body>`.
- Colour: a position, type or tag never gets a hue from the good/bad ramp (green/amber/red). That ramp means quality.
- Prices print through `Odds.*` only, never a hand-built `'+' + o`: the visitor's odds format (American by default) with the % beside it.
- The Schedule is one design across sports (`slate.js`): a split view with a box score, and a graded top pick on every game.

**Porting a tool or sport.**
- A research-vs-build parity replay.
- Price off current rosters.
- Hit-test overlays.
- Grep prefixes.
- CSS rule count equals what the browser parsed, with no empty values (`npm run check`).
- CI builds only.
- Link previews: `embed.js` ROUTES and metaFor, `og.js` board, `scripts/make-<sport>-icons.sh`, manifest.

**Late news no feed carries** is hand-entered, and `npm run check` validates the shape:
- `nfl/qb-overrides.json`: the starting QB per team-week.
- `mlb/pitching-overrides.json`: openers, bulk arms and bullpen games per date.

**GitHub drops scheduled runs.** On 11/1 it started 3 of build-nfl's 18 crons in a day. Game windows that matter run as one long job that dispatches its own successor (`scripts/pregame-watch.mjs`, `watch-nba.yml` / `watch-nfl.yml` / `watch-soccer.yml`), not as hourly crons. Check `?status` before trusting that a cron ran. Since 11/13 a build guard on Ron's Mac (`~/ron-engine/tools/build-guard.mjs`, launchd every 15 min) dispatches a sport's build when it's a game day, 10 AM ET or later (11/18: earlier dispatches spent the daily cap before the evening slate), and its data.json is over 2h old (NFL 4h), capped at one per sport per 2h (a failed build doesn't hold the gap), 6 per sport and 15 in all per day; Plays badges any model over 4h old. Since 11/23 it also dispatches on NEWS: a player ruled out after a sport's last build, where that touches a Plays pick (the odds server's injury hold), rebuilds that sport now (30 min apart, 4 per sport and 8 in all per day, apart from the stale caps).

**Injuries (11/23, Ron: "a huge blind spot; these markets move big on this news").** The odds server's `local/injuries.mjs` (odds branch) reads ESPN's live injury report for NBA / NFL / NHL every 2 min and tags held picks `r.inj`: the unsure player's own props, a key teammate's Unders (his Overs go: the builds have the unsure player playing and give an out player's share to the rest), and every prop on a team whose QB is unsure. Plays shows the tag, Lists skip it, the trader skips it.

**Runaway guards** (11/02: the NBA watcher handed on to itself ~2,300 times overnight, each a full build).
- Every CI data commit carries `[skip netlify]`, so Netlify never starts a build for it. Keep it on any new data commit.
- `commit-data.sh` refuses past 20 data commits per sport per hour.
- `pregame-watch.mjs` hands on only from a run near its 5.5h limit.
- The watch workflows refuse a hand-off after 3 dispatches in 3h.
- Each guard fails its step, which opens a build-alert issue.
- To stop a builder now: `gh workflow disable <file>.yml`.

**Network traps.**
- ESPN returns 403 to a custom User-Agent. Send none.
- Kalshi from Python needs an unverified SSL context plus a UA.
- nba.com blocks us, so NBA uses ESPN only.
- The NHL stats API caps pages at 100 rows / 10k, and sorts points-DESC by default.
- Since 12/17 the NHL stats API answers only nhl.com's own request shape (fixed param order, a sort, sorted filter terms, seasons as a range, dates with isGame=true); anything else is "Unsupported request (...)" 400. `restPaged` in `scripts/nhl-api.js` reshapes every query, so always go through it.
- Season rollovers break builds on opening day (NHL `HIST` 9/29). Test a date change before it happens.

**Research.**
- Walk-forward only.
- Priors in research must match what the build computes.
- A feature that's a stable trait (split-half reliable) is the one most likely to add nothing over the market's implied total.
- Many things have been tested and found null. The list is in Claude's memory; check it before rebuilding an idea.

## Never
- Read secrets: `/Users/ron/exchange-odds/.env`, `keys/*.pem`, `~/Desktop/odds-viewer/keys.json` or `circa.key`. Trading keys never go in this public repo.
- `pkill` by app name (it killed Ron's real Chrome once). Kill only PIDs you started, and use an isolated `--user-data-dir`.
- Solve captchas or forge a site's signed request headers. A stealth browser is fine (Ron 11/15), with an isolated `--user-data-dir`, never his own Chrome profile.

## Related local repos
- `~/Desktop/odds-viewer`: Ron's Odds API screener and bet tracker (local only, no remote). It reads our fair prices from raw GitHub and imports slips via `RONBET:` lines. Keep API calls light.
- `/Users/ron/exchange-odds`: the exchange indexer and edge snapshots/grades (`data/edges/`).

Open work and dates are in `TODO.md`.
