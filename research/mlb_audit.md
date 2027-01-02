# MLB audit (started 1/01/2027)

Every number on /mlb today, before the new engine is designed. Benchmark: the books' close on 698 regular-season games,
Aug 7 - Sep 27 2026, all 17 player markets, starters only. Scripts that read raw quotes stay on Ron's Mac
(`~/ron-engine/smartstake/study/mlb_flat.py`, `mlb_yard.py`, `mlb_audit.py`); only totals are written here.

## Inputs
| Input | Check | Result |
|---|---|---|
| Plate appearances (`.cache/savant_pa`) | vs the league's season totals, 2024 / 2025 / 2026 | PA, HR, hits, 2B, 3B all equal to the unit; no duplicates. No postseason. |
| Starters' box scores (`mlb_hr_replay_raw`) | games per season | 2025 and 2026 complete. No 2024, and no steals or strikeouts: needs a refetch for the engine. |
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

2+ homers and the first homer are worked out from the home run price, so they follow its verdict. Not yet checked here: Due, Pairs, HR parlay
correlations, batter K 2.5, homer picks (Chalk / Value).

## Live build vs research
- Batter strikeouts and walks: the live build prices trips against the bullpen off a league-average pen, the research off the real opposing pen.
  It makes no difference (.6625 / .6622 and .5999 / .5999).
