# MLB audit (started 1/01/2027)

Every number on /mlb today, before the new engine is designed. Benchmark: the books' close on 698 regular-season games,
Aug 7 - Sep 27 2026, all 17 player markets, starters only. Scripts that read raw quotes stay on Ron's Mac
(`~/ron-engine/smartstake/study/mlb_flat.py`, `mlb_yard.py`, `mlb_audit.py`); only totals are written here.

## Inputs
| Input | Check | Result |
|---|---|---|
| Plate appearances (`.cache/savant_pa`) | vs the league's season totals, 2024 / 2025 / 2026 | PA, HR, hits, 2B, 3B all equal to the unit; no duplicates. No postseason. |
| Starters' box scores (`mlb_hr_replay_raw`) | games per season | 2025 and 2026 complete, no 2024 and no steals. Replaced by the next row. |
| Every batter's box score (`mlb_bat_fetch.py` -> `.cache/mlb_bat`) | vs the league's totals, 2024 / 2025 / 2026 | New 1/01. PA, hits, HR, walks, strikeouts, runs, RBIs, steals, caught, total bases: all ten equal to the unit in all three seasons. |
| Pitchers' box scores (`.cache/mlb_box`) | days per season | All three regular seasons. |
| Closing prices | games per market | 696-698 regular-season games in each of the 17 markets. |

## The yardstick
Taking the margin out with the power method is right within about 1 point on the main lines (total bases 1.5: 34.8 priced, 34.7 hit; hits .5: 60.7 / 60.5;
H+R+RBI 1.5: 45.5 / 45.7; runs: 37.4 / 37.4; doubles: 14.4 / 14.7; outs 17.5 is 3 high on 445). On long prices the power method is too LOW and the
proportional one too HIGH (homers 8.9 / 13.2, hit 11.4; RBIs 1.5 7.9 / 13.0, hit 10.2; triples 1.0 / 4.3, hit 2.3).
So each market's fair needs its own mix of the two, fitted on results.

## What we price today, against the close
Log loss, lower is better. "Ours adds" = the weight ours earns beside the market's, and its z.

| Number | Line | Games | Hit | Ours said | Market LL | Ours LL | Ours adds | Verdict |
|---|---|---|---|---|---|---|---|---|
| Batter strikeouts | 0.5 | 9,274 | 57.2 | 58.0 | .6611 | .6625 | .45, z 4.2 | KEEP. Nearly level with the close and adds to it |
| Batter strikeouts | 1.5 | 2,767 | 35.9 | 32.6 | .6481 | .6563 | -.04 | FIX. 3 points low where books hang 1.5; spread too wide |
| Batter walks | 0.5 | 11,698 | 30.2 | 30.0 | .5989 | .5999 | .42, z 4.1 | KEEP. Nearly level, adds to it |
| Pitcher walks | 1.5 | 1,062 | 56.1 | 53.5 | .6728 | .6703 | .50, z 2.5 | KEEP. Level with the close, adds to it |
| Pitcher walks | 2.5 | 704 | 27.8 | 29.5 | .5509 | .5550 | .55, z 2.1 | KEEP |
| Home run | 0.5 | 11,255 | 11.4 | 11.2 | .3437 | .3467 | -.02 | REBUILD from the engine. Priced right on average, but adds nothing |
| Pitcher strikeouts | 1.5 - 7.5 | 709-970 each | | | | worse on all 7 | -.21 to -.39 | REBUILD. The gap to the market is the wrong way round |
| Steals | score | 658 | 22.0 | no price | | | | REBUILD as a price. Top fifth by score stole 22.1%, middle fifth 29.0% |

2+ homers and the first homer are worked out from the home run price, so they follow its verdict. 

**Chalk and Value lists** (Aug 7 - Sep 27). They hit what the market said: Chalk 20.1% of 541 (market 20.1), Value 14.5% of 598 (market 14.8). Inside each list the
market's price ranks hitters better than our score (AUC .561 / .544 and .595 / .536), and the score adds nothing certain beside it (z .8 and 1.3).
Verdict: fine as lists of good homer spots, not an edge. Re-rank them off the new engine's price.

**Due.** A long drought adds nothing beside the home run price: z -1.1 by at-bats since the last one, -1.3 against his own rate (12,470 games). The least overdue
fifth homered 12.7% (priced 11.7), the most overdue 10.5% (priced 10.9). Verdict: keep as a watch list, never as a reason to bet.

**Pairs.** Teammates who homered on the same days early in a season don't keep doing it: early surplus against late surplus, correlation +.015 over 2,239 pairs
(noise is .021). The page says a high count means their homers "tend to cluster" and is what a parlay wants. That isn't true: reword it, or rebuild the tool off tonight's prices as soccer's Pairs is.

**Homer pairs in the slip.** Two in one game landed 0.95x (+- 0.06) as often as priced, teammates and opponents alike. Verdict: keep.

## Live build vs research
- Batter strikeouts and walks: the live build prices trips against the bullpen off a league-average pen, the research off the real opposing pen.
  It makes no difference (.6625 / .6622 and .5999 / .5999).
- Home run price: the live build has only carried it since late September (32 rows in the benchmark window), too few to compare. Moot: it's being rebuilt, and the rebuild gets a parity replay.

## The page
`npm run check -- --only mlb` passes on desktop and phone. Still its own older copy: the Stats chart (not on `trend.js`). No tool removed: that's Ron's call.

# The engine (started 1/01/2027)

`scripts/mlb-engine.js` (one tree per trip: strikeout, walk, hit by pitch, homer, hit, extra base, triple; then a night of trips), replayed by `research/mlb_engine.mjs`.
The bar, set before the first run: on the main line, log loss within .002 of the close, priced within 1.5 points of what hit; "adds" = a weight of .2+ beside the market with z 2+.
After contact quality, pitch-by-pitch skill, rookies, early exits and sprint speed (1/01, graded on Aug 7 - Sep 27 2026; choices made on games before Aug 7):

| Market | Market LL | Ours LL | Weight beside it | Bar |
|---|---|---|---|---|
| Hits .5 | .6610 | .6620 | .33, z 1.9 | passes |
| Singles .5 | .6781 | .6785 | .59, z 3.2 | passes, adds |
| Doubles .5 | .4150 | .4158 | .23, z 1.0 | passes |
| Triples .5 (thin books) | .1073 | .1046 | .98, z 4.6 | passes, adds, beats the close |
| Home run .5 | .3439 | .3455 | .09, z .6 | passes (on the site today: .3467) |
| Total bases 1.5 | .6353 | .6375 | -.01 | misses by .0002 |
| Batter strikeouts .5 | .6617 | .6620 | .44, z 3.8 | passes, adds (on the site today: .6625) |
| Batter strikeouts 1.5 | .6491 | .6529 | .19, z 1.1 | misses |
| Batter walks .5 | .5977 | .5986 | .39, z 3.9 | passes, adds (on the site today: .5999) |
| Steals .5 (`mlb_steal.py`) | .2601 | .2603 | .51, z 4.5 | passes, adds |

The closes window has been looked at about six times while building, so treat these as slightly flattering. Grade again on 2027's first month.

**Power, one measure at a time** (homer branch, log loss on Apr - Aug 6 2026, lower is better): none .17947, blast .17928, hard hit .17927, bat speed .17923,
barrels .17922, barrels + blast .17919, barrels + hard hit + pulled in the air + bat speed .17890 (used), with blast added too .17886. Blast is real and adds to barrels (z 4.4),
but bat speed carries the same information: with both in, blast's weight goes to zero or below. Pulled air balls matter for hitters (z 6.7) and pitchers (z 6.9).

**What the market knew that we didn't** (found by who it disagreed with us on): rookies, platoon bats who get pinch hit for, fast contact hitters.

Open: steals into the engine file with a parity check; a grade with his usual spot instead of the real one; runs, RBIs and H+R+RBI (the game simulation).

## Stage 2: the game simulation (`scripts/mlb-sim.js`, 1/01)

Every game played out trip by trip. Checks on results only, 2,000 games each, ours / real:

| | 2025 | 2026 to Aug 6 |
|---|---|---|
| Runs a team | 4.48 / 4.45 | 4.49 / 4.49 |
| Variance of team runs | 10.2 / 10.5 | 10.3 / 10.5 |
| Shutouts | 6.5% / 6.9% | 6.5% / 6.3% |
| 8+ runs | 16.1% / 16.3% | 16.2% / 16.9% |
| Extra innings | 9.1% / 8.6% | 9.1% / 8.4% |
| 1+ run | 38.1 / 37.6 | 38.1 / 38.0 |
| 1+ RBI | 29.9 / 29.8 | 29.8 / 29.4 |
| H+R+RBI 2+ | 46.2 / 45.9 | 45.7 / 45.4 |

The table is the first version; after it a hitter got a night of his own (`own`), and the home edge in the first inning went in (`first`: home sides really score .54-.60 in it, visitors
.45-.49). `run` and `rbi` (.985) are flat stand-ins for pinch runners and for runs let in by errors. Tested and left out: easing off on hits and power (`damp`), no gain.
Still open: on 2026 our prices are a little too spread out (slope of results on ours about .85-.9 on runs and RBIs, 1 is right).

Bar, written before the closes were opened: main line within .002 log loss of the close and within 1.5 points of what hit; an addition needs a weight of .2+ and z 2+.
The speed leak (a rookie's full-year sprint speed) is fixed: triples went from .1046 to .1049, still ahead of the close's .1073.

### The look at the closes (1/01, Aug 7 - Sep 27 2026, 10,000 games each, t clustered by game)

| Market | Close | Simulation alone | With the game's closing total | Bar |
|---|---|---|---|---|
| Runs .5 | .6479 | +.0033 | +.0015 | passes with it |
| RBIs .5 | .5973 | +.0024 | +.0018 | passes with it |
| H+R+RBI 1.5 | .6768 | +.0022 | +.0012 | passes with it |
| Hits .5 | .6610 | +.0010 | +.0009 | passes |
| Total bases 1.5 | .6352 | +.0023 | +.0016 | passes with it |
| Home run .5 | .3438 | +.0019 | +.0016 | passes |

The simulation alone missed on all three new markets and adds nothing beside the market there. Half the gap on runs was the team's night: the market's team total (game total and moneyline,
ESPN's DraftKings close, `mlb_odds_fetch.py`) predicts team runs better than our sum of players (corr .193 against .167 before Aug 7), and beside it ours gets about no weight. So the total goes in as an
input, the way the NFL and NBA builds read it. How far each price moves with ln(market's team runs / ours) was fitted on games before Aug 7 (runs .90, RBIs .70, H+R+RBI .75,
hits .50, total bases .71, homers .92; z 6.5 to 11.5).

Read with care: this was the closing total, and a build reads an earlier one. Adding the total was decided after the first look, so this window is now used up for these markets too. With the total in, hits no longer
clearly add beside the market (.13, was .33): part of what we'd be saying is the market's own number. The true test is April 2027.

Next: move the total inside the simulation (shift both line-ups until their runs match a blend), then the pitchers' markets (earned runs need who put each runner on; the hook has to read the score).

## Stage 3: starting pitchers (1/01)

The total is inside the simulation now (`env`): where the market expects more runs than we do, it has really meant more homers (+.77 per ln of the gap, z 8) and fewer strikeouts (-.35, z -10), some hits
and doubles, hardly any walks. It grades the same as the after-the-fact version: H+R+RBI +.0010, RBIs +.0016, runs +.0015.

When a starter is pulled is one chance before each batter (`mlb_hook.py`, 194,000 decisions, 2024-25): pitches against his usual, runs allowed, men on, the score, the inning. On 2026: pulled 5.09%,
priced 5.20%, right in every tenth. Strikeout stuff varies by night (`sharp` .24, set on the spread of results before Aug 7).

2026 to Aug 6, ours / real a start: outs 15.23 / 15.27, strikeouts 4.74 / 4.75, hits 4.71 / 4.76, walks 1.81 / 1.78, earned runs 2.39 / 2.39. 5+ strikeouts 51.0 / 50.7, 8+ 13.3 / 13.6; 18+ outs 37.3 / 37.1.

Bar, written before the pitcher closes were opened: each pitcher's main line pooled (the line most books post), log loss within .004 of the close (about 1,000 starts, so the noise is larger than for hitters)
and within 2 points of what hit; weight .2+ beside the market with z 2+ = adds.

Before the look two things changed, on results before Aug 7: a home term beside the total (the line gives home sides .34 more runs, they really score .05 more because they skip the ninth when ahead; home
was 4.63 against a real 4.51, now 4.53), and the hook learned the third, fourth and sixth innings. Known miss: 16+ outs 47.8 against 49.9 on 2026 (49.7 / 50.8 on 2025).

### The looks at the pitcher closes (1/01, Aug 7 - Sep 27 2026, about 1,370 starts, each start's main line; no betting total / with it)

| Market | Close | First look | Second look | Bar .004 |
|---|---|---|---|---|
| Strikeouts | .6809 | +.0330 / +.0324 | +.0164 / +.0152 | misses |
| Outs | .6871 | +.0571 / +.0564 | +.0352 / +.0335 | misses |
| Hits allowed | .6933 | +.0310 / +.0318 | +.0145 / +.0153 | misses |
| Earned runs | .6833 | +.0231 / +.0181 | +.0178 / +.0128 | misses |
| Walks | .6690 | +.0131 / +.0132 | +.0064 / +.0056 | misses |

None adds beside the market. The first look showed the cause of half of it: men with few starts (openers, spot starts, back from injury), whom we gave a normal 82 pitches. `mlb_leash.py` reads relief outings and
days off: pitches on 2026 to Aug 6 went from corr .62 to .75 (a tree model on the same inputs gets .754, so the inputs are used up), outs .53 to .61, strikeouts .48 to .50, hits .36 to .41.
What is left: on men with 4+ starts the market still has strikeouts .506 to our .474 and outs .540 to our .498. On results alone (not prices) the simulated starters are right in level and spread.

### Ideas tried after that (1/01), each judged on results only: 2025, then 2026 to Aug 6

| Idea | Result |
|---|---|
| Fastball speed, and lately against his usual | real for strikeouts (z 5.5 and 3.4 on trips), nothing for homers or hits |
| A call-up's AAA strikeout and walk rates | real, close to one for one (1.15, z 8; walks 1.00, z 4.6), fading as he faces big-league hitters |
| Rehab and minor league outings, short rest, a worked bullpen | real for pitches thrown: corr .748 to .760 (tree model .764) |
| How often he has got through six | real: he's left in longer; 18+ outs slope 1.32 to 1.19 |
| Our own recent strikeout misses, recent swing-and-miss | nothing |

Starts on 2026 to Aug 6, correlation with the result: strikeouts .504 to .525, outs .609 to .618, hits .408 to .418, walks .315 to .322, earned runs .249 to .259.

Third and last look at the closes, no betting total / with it, main lines (+- is one standard error, clustered by game):

| Market | Gap | Bar .004 | Beside the market |
|---|---|---|---|
| Hits allowed | +.0040 / +.0051 (+-.0045) | at the mark without the total | .34, z 2.2 |
| Walks | +.0071 / +.0065 (+-.0043) | misses | .10 |
| Earned runs | +.0121 / +.0076 (+-.003) | misses | none |
| Strikeouts | +.0089 / +.0088 (+-.0046) | misses | .19, z 1.1 |
| Outs | +.0197 / +.0188 (+-.0075) | misses | .14, z 1.3 |

Three looks at one seven-week window: read the hits allowed result as "may help", not proven. These closes are used up; the next grade is April 2027. Until then strikeouts, outs, walks and earned runs lean
on the market's price, with ours beside it. Not tried: announced pitch limits and roles from team news (no free feed known), AAA rates for hitters just called up.

### AAA rates for hitters (1/01)

Every AAA game of the 606 hitters with under 600 big-league trips in 2021-23 (`mlb_farm_bats_fetch.py`), one number a branch, fading as he gets big-league trips. They carry over at about 80%: strikeouts .78 (z 10),
walks .76 (z 5), homers .91 (z 5), hits .80 (z 2), hit by pitch .85 (z 3); doubles .57 and triples .82 are too thin to tell. Results on 2026 to Aug 6, before -> after:

| Hitters | 1+ strikeout | 1+ walk | Home run | 1+ hit | 2+ bases |
|---|---|---|---|---|---|
| Under 200 trips (3,496 games) | .6468 -> .6407, t -4.6 | .5659 -> .5634, t -3.3 | .3058 -> .3051, t -.8 | .6788 -> .6782, t -1.3 | .6182 -> .6182 |
| 200-600 | .6378 -> .6372 | .5827 -> .5825 | no change | .6720 -> .6717 | no change |
| 600+ | no change | no change | .3635 -> .3634 | no change | no change |

Left: a new hitter's 1+ strikeout still runs 2 points high (64.2 against 62.0) and his 1+ hit 1.4 low. The closes were not opened for this.

### The daily build (1/01-1/02)

`scripts/mlb-day.js` reads one finished day from its sources, `scripts/mlb-live.js` is the memory and tonight's prices, `scripts/build-mlb-engine.js` runs both after build-data.js and writes `mlb/engine.json` (and `mlb/engine-state.json` when a day is added; the first run starts from `research/mlb_live_start.json`).
Held to the research replay by `mlb_live_check.mjs`:

- every 2026 trip and pitch of a day read again from the sources: identical (two days compared field by field, then Sep 21-30 on top of the saved memory, same to nine digits)
- 9,718 starts, pitches expected: within .01. 83,070 steal prices: identical. 377 simulated games across the 2025-26 winter and both ends of 2026: 375 identical, two differ only by that .01
- five real September days priced from that day's own pre-game file: correlation with the hindsight version .95-.99; 51 of 104 line-ups were guesses. Runs ran .18 a side high on the 25 games with no betting total (the site saved no lines before Sep 23) and .015 on the 27 with one: a game without a line is priced on our own runs, which are a little high for late September

Minor league lines now come a day at a time from one request a level (`mlb_minors_days.mjs`), for every player, in research and live alike; all seven branches, the leash and the hook were refitted on it (nothing moved by more than a hair).

**Before line-ups post** (`mlb_spot_gate.py`, 3,184 sides of 2026): the club's last line-up against that hand gets 81% of its nine right and two thirds of the spots. For the men who do start, pricing off the guess costs next to nothing: runs +.0009, 2+ hits +.0007, the rest .0005 or less.
**April** (final model, 2026): as sharp as the rest of the year on every market; rates within about a point (1+ hit 59.5 against 60.7, 1+ strikeout 62.8 against 61.5).
**Weather forecasts** (`mlb_forecast_check.py`, 67 open-air games of last season's own builds): wind toward center corr .84, .88 mph for each one forecast; temperature .86. Half of the 18 games in parks with a roof were played with it open; they were priced as shut until 1/02 (below).

Simulated doubles, triples, singles, homers and walks on 2026 to Aug 6, ours / real: 15.5/15.5, 1.4/1.4, 44.4/44.7, 11.8/11.6, 30.9/29.9.

**Moving roofs (1/02)** (`mlb_roof_fetch.sh`, `mlb_roof.py`, `scripts/mlb-roof.js`): shut for cold, heat or rain at each park's own points. Held out on 2025-26 (1,131 games): right 90.5% of the time, log loss .233 against .433 for each park's average; said 4 / 18 / 80 / 98%, were shut 5 / 16 / 74 / 99%. A game is priced on the mix (72 and still if shut, the forecast if not) until the league's own weather line says which. Houston is always shut.

**Openers and the man behind them (1/02)** (`mlb_bulk.py`, `mlb_bulk_sim.mjs`; `follower` in mlb-live.js, `bulk` in mlb-sim.js). A starter with nothing over 45 pitches in his last five outings is out within three innings 94% of the time; a long man (9+ outs) followed on 61% of those days in 2026, was on our list 83% of the time and was our first name 64% of the time. Openers last .85 of what their outings say (set on 2025; 2026 said 6.78 batters, real 6.79). Hitters on 234 such days of 2026, pen only against named: 1+ K .6533 to .6504 (t 3.2), 1+ walk .5998 to .5979 (t 2.3), hits / homers / bases nothing. His own line given he's the second man in (104): outs 14.1 said, 13.4 real; K 3.9 / 3.5; he can leave early more often than we say, and his hits and runs run about 12-30% high. Not graded against a book. Games without an opener are priced exactly as before (`mlb_live_check.mjs`).

Refit order now: mlb_engine_export.py, `fit` each branch, `join`, mlb_leash.py, mlb_hook.py, gates, mlb_steal.py, then the two chk runs and `mlb_live_check.mjs` (it writes the start memory: always rerun it after any refit), then `mlb_live_check.mjs sources`, then `mlb_bulk.py --write` and `mlb_bulk_sim.mjs` (2025 with a few factors, then 2026).

### On the page, and against the old prices (1/02)

`mlb/boards.js` draws every engine market (Hits, Total Bases, Runs & RBIs, Steals, Strikeouts, Walks, Starters); `scripts/mlb-record.js` freezes each board before first pitch and grades it (`mlb/engine-record.json`). 2026 is in it as a replay (`mlb_record_seed.mjs`): real line-ups and the closing total, so slightly kinder than a live night.
The old boards came off because the engine beat them on the same 2026 games (`mlb_engine_vs_old.py`, log loss): pitcher strikeouts .6895 -> .6643 (t -7.6), pitcher walks .6785 -> .6701, a hitter's 1+ strikeout .6426 -> .6390, 1+ walk .5968 -> .5946.

### Homers ran too high at the top (1/02)

First look: the top 2% of 2026 homer prices said 28.0%, 23.5% happened. Three causes, in order of size:

1. **The replay had no betting total in it.** The `site` runs were started without `{"tt":1}`, though the Results and Models pages said the closing total was in. Found because the market's gap carried a leftover weight of z 5-7 on every market. With it in: 28.2 said, 25.7 happened. Everything reseeded; the run command in the scripts is fixed.
2. **Old trips counted as much as new ones.** From August on every season (2024, 2025, 2026), homers, strikeouts and walks were all about .1 too spread out. A record now keeps 99% of its weight each game day (`M.rec`, half after about 70 days). Chosen on 2024 and late 2025, and 2026 picked nearly the same value on all five branches tested. Walks gained most (1+ walk 2026 .59325 -> .59257, t -4); homers and strikeouts a little; hits nothing.
3. **Homers were still spread too wide over a whole game**: slope .97 in 2025, .90 in 2026, .932 +-.022 together. One number pulls them in (`M.damp`, .93 live).

The live model's weights come from all three seasons (`b`). A replay of 2026 (`B25=1`) uses 2025's weights (`b25`) and 2025's spread (.97), so the record stays a test: top 10 homers a night 24.5 said, 22.7 happened; RBIs 42.3 / 38.9; runs 54.4 / 52.8. 2026 was a flatter year than 2025 and no honest setting makes it perfect.

**Left alone:** part of the August drop is still there after the fade (homers about -.1 in each of three seasons, z -3; milder on walks and strikeouts). Not tied to sample size (two-season test) and no single input carries it, so no "from August" rule was written. Check it again in August 2027. Shrinks re-picked on a late season didn't help.

**One grade against the closes after everything was frozen** (`mlb_site_grade.py site`, `mlb_arm_grade.py site`), main lines, ours minus the close: hits +.0006, singles +.0002, doubles +.0008, triples -.0019, homers +.0012, total bases 1.5 +.0010, runs +.0016, RBIs +.0013, H+R+RBI 1.5 +.0013, batter strikeouts -.0004, batter walks +.0005; starters: strikeouts +.0084, outs +.0182, hits +.0049, earned runs +.0074, walks +.0055. Strikeouts (z 4.3), walks (4.0), singles (2.8) and triples (3.9) add beside the market.

Refit order: `fit` each branch (3 at a time, about 2 min), `join` and then the sims with no total (`B25=1 ... sim 4000 <0-4> 5 '' site`), `mlb_total_join.py site`, `env`, paste it into `blank()` and the model, sims again with `{"tt":1}`, the chk runs, `mlb_live_check.mjs`, `sources`, `mlb_record_seed.mjs`, `model_audit.py mlb-engine`. `judge` compares two models branch by branch.

## Homers on the engine (1/02, `research/mlb_homer_swap.py`)
2026 replayed with 2025's weights, 44,244 starts. Log loss .3451 against the old homer price's .3469 (t 4.7), AUC .630 against .620. 2+ homers said .73% / happened .71%, nobody homers 11.4 / 12.2, first homer 4.87 / 4.78. Bats at 20%+ ran hot in the replay (23.5 / 21.6); the live model's `damp` (.93 against the replay's .97) takes about a third of that off (23.3 / 22.2, z -1.4), so it was left alone.
Value's screen: on the old price said 7.3, happened 8.8; on the new one 7.3 / 7.6 (606 bats). At Kalshi's asks +8% +- 25 on 195, no evidence either way. Against Kalshi's mid (13,053): .3463, engine .3484 (market better, t 3.7), old .3492.
Pairs: teammates' homers need a correlation of .023 for the pair's price to come true (2025 .031, 2026 .015); the slip's .039 was 4% high. Opponents: none. The slip's other homer pairs, same test: his own K -.132 (was -.109), his own walk -.039 (was -.022), a teammate's walk nothing (was .025), the starter's strikeouts -.072 unchanged.
Different games have no tie, but the day's top 60 pairs still landed 3.83% where we said 4.07% (t -1.3): level to June 2026, then 20% short from July, the late-season drop squared.
