// Fetches the season's box scores from the MLB Stats API, computes everything
// the client used to compute in-browser, and writes the result to data.json.
// Run on a schedule (see .github/workflows/build-data.yml) so phones never
// have to do this work themselves.

import { fetchEspnLines, trackLine } from './espn-lines.js';
import { batterZ, pitcherZ, gameZ, contactCounts, pulledAir, oddsConstants, hrProb } from './hr-odds.js';
import { shut } from './mlb-roof.js';
import { logSlate, gradeSlates, fetchKalshiHR } from './slate-log.js';
import { BUENO_LIMIT, isBueno } from './mlb-homers.js';      // the engine reprices these boards right after this build

const MLB          = 'https://statsapi.mlb.com/api/v1';
const SEASON_START = '2026-03-25'; // true opening day — a single NYY@SF game (season opened a day before the full slate)

const dailyHRs        = {};  // date -> { pid -> hrCount }
const hrTypes         = {};  // date -> { pid -> { gs, itp } } — grand-slam / inside-the-park counts (from play-by-play, only games with a HR)
const hrDetails       = {};  // date -> { pid -> [ { pitcher, ppid, hand, pitch, mph, dist, ev, inning, gs, itp } ] } — one per HR, in game order
const dailyGames      = {};  // date -> gameCount
const hrTotals        = {};  // pid -> total HRs
const playerNames     = {};  // pid -> fullName
const playerTeams     = {};  // pid -> teamAbbr
const playerABs       = {};  // pid -> atBats
const playerGames     = {};  // pid -> gamesPlayed
const playerLastHR    = {};  // pid -> latest date string
const playerLastGame  = {};  // pid -> latest date they appeared in a boxscore at all (HR or not)
const playerAbsByDate = {};  // pid -> { date -> abs that day } (dropped from output, only used to compute "Due")
const dailySB         = {};  // date -> { pid -> stolen bases that day } (build-only, resolves the steal board's Results)
const dailyCS         = {};  // date -> { pid -> caught stealing that day } (build-only)
// Starting-pitcher lines and team batting lines, per date — the raw material for
// the Ks / Walks Results tracker. Both are scraped off boxscores the build already
// fetches, so backfilling the whole season costs zero extra requests. Build-only.
const dailyStarts     = {};  // date -> [ { pid, name, team, opp, k, bb, bf, ip } ] (starters only)
const dailyTeamBat    = {};  // date -> { teamAbbr -> { k, bb, pa } }
const fetchedGameIds  = new Set();
// Strip sponsorship renames the MLB feed carries so a park reads by its common
// name everywhere (schedule, picks, digest, matchup cards). Applied wherever a
// venue name is first ingested, so the normalized name is the key used for park
// aggregation too — keeping history under one key if the feed's name changes.
const VENUE_RENAMES = { 'UNIQLO Field at Dodger Stadium': 'Dodger Stadium' };
function normalizeVenue(name) { return name ? (VENUE_RENAMES[name] ?? name) : name; }
const teamGameDays    = {};
const venueGameDays   = {};  // venue name -> date -> gameCount
const venueHRsByDate  = {};  // venue name -> date -> total HRs (both teams), e.g. Sutter Health Park (A's
                              // current home), Las Vegas Ballpark / Estadio Alfredo Harp Helu (special series)
                              // — pulled straight from each game's actual venue, never a hardcoded team->park map,
                              // since the A's haven't played "at home" in Oakland since 2024

function dateRange(start, end) {
  const dates = [], cur = new Date(start + 'T12:00:00Z'), last = new Date(end + 'T12:00:00Z');
  while (cur <= last) { dates.push(cur.toISOString().split('T')[0]); cur.setUTCDate(cur.getUTCDate() + 1); }
  return dates;
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
// Regular season plus the postseason rounds: Wild Card, Division Series, LCS, World Series.
const GAME_TYPES = 'R,F,D,L,W';
const postDates = new Set();   // dates that had a postseason game
// date -> Set of clubs in a postseason game that day. teamGameDays leaves playoff
// games out (it feeds the season's club rates), but grading a playoff day still
// needs to know who played — the Due board's denominator.
const postTeamDays = {};
function daysSince(d) {
  const [y,m,day] = d.split('-').map(Number);
  return Math.round((new Date() - new Date(y,m-1,day)) / 86400000);
}
// "Played lately" for a lineup projection: within a week of his club's own latest game, not of
// today, so a club idle between rounds (the Brewers' 8 days before the World Series) or over the
// All-Star break keeps its regulars.
function teamLastGame(teamAbbr) {
  let last = '';
  for (const pid in playerTeams) if (playerTeams[pid] === teamAbbr && (playerLastGame[pid] || '') > last) last = playerLastGame[pid];
  return last;
}
const playedLately = (pid, teamLast) => !!playerLastGame[pid] && !!teamLast && (Date.parse(teamLast) - Date.parse(playerLastGame[pid])) / 86400000 <= 7;

async function fetchDay(date) {
  const sched = await fetch(`${MLB}/schedule?sportId=1&date=${date}&gameType=${GAME_TYPES}`).then(r => r.json());
  const games = sched.dates?.[0]?.games ?? [];
  // Postseason games count for the day — Recap, clips, grading every board —
  // but not toward the season's totals (HR, AB, games, park and club rates):
  // player power and park factors stay regular-season, the bigger sample.
  const postIds = new Set(games.filter(g => g.gameType && g.gameType !== 'R').map(g => g.gamePk));
  // A postponed/cancelled game still reports abstractGameState 'Final' on its
  // ORIGINAL date (detailedState 'Postponed'), with the SAME gamePk it keeps
  // when made up later. Without the detailedState guard the build counts it on
  // the wrong date (0 HRs) AND — because gamePks are deduped across the whole
  // run via fetchedGameIds — blocks the real, played game on its makeup date,
  // dropping that day's game count and every homer in it.
  const finalGames = games.filter(g => g.status?.abstractGameState === 'Final'
    && !/Postponed|Cancel/i.test(g.status?.detailedState || '')
    && !fetchedGameIds.has(g.gamePk));
  const ids = finalGames.map(g => g.gamePk);
  const venueByGame = {};
  finalGames.forEach(g => { venueByGame[g.gamePk] = normalizeVenue(g.venue?.name) || null; });
  ids.forEach(id => fetchedGameIds.add(id));
  if (!ids.length) return;
  dailyGames[date] = (dailyGames[date] || 0) + ids.length;

  await Promise.all(ids.map(async id => {
    try {
      const box = await fetch(`${MLB}/game/${id}/boxscore`).then(r => r.json());
      const post = postIds.has(id);
      if (post) postDates.add(date);
      const venue = post ? null : venueByGame[id];
      let gameHadHR = false;
      if (venue) {
        if (!venueGameDays[venue]) venueGameDays[venue] = {};
        venueGameDays[venue][date] = (venueGameDays[venue][date] || 0) + 1;
      }
      for (const side of ['home','away']) {
        const t = box.teams?.[side] ?? {};
        const teamAbbr = t.team?.abbreviation ?? '';
        const batters  = t.batters ?? [];
        const players  = t.players ?? {};
        if (teamAbbr && post) (postTeamDays[date] ??= new Set()).add(teamAbbr);
        if (teamAbbr && !post) {
          if (!teamGameDays[teamAbbr]) teamGameDays[teamAbbr] = {};
          teamGameDays[teamAbbr][date] = (teamGameDays[teamAbbr][date] || 0) + 1;
        }
        // Ks / Walks tracker: this side's batting line and its starting pitcher.
        // Captured here because the boxscore is already in hand — grading those
        // boards from scratch later would re-fetch every game of the season.
        const oppAbbr = box.teams?.[side === 'home' ? 'away' : 'home']?.team?.abbreviation ?? '';
        const tb = t.teamStats?.batting;
        if (teamAbbr && tb?.plateAppearances) {
          const e = ((dailyTeamBat[date] ??= {})[teamAbbr] ??= { k: 0, bb: 0, pa: 0 });
          e.k += tb.strikeOuts ?? 0; e.bb += tb.baseOnBalls ?? 0; e.pa += tb.plateAppearances;
        }
        for (const ppid of (t.pitchers ?? [])) {
          const pp = players[`ID${ppid}`], st = pp?.stats?.pitching;
          if (!st || (st.gamesStarted ?? 0) < 1) continue; // the board only ever ranks starters
          (dailyStarts[date] ??= []).push({
            pid: String(ppid), name: pp.person?.fullName ?? `ID${ppid}`, team: teamAbbr, opp: oppAbbr,
            k: st.strikeOuts ?? 0, bb: st.baseOnBalls ?? 0,
            bf: st.battersFaced ?? 0, ip: ipToFloat(st.inningsPitched),
          });
        }
        for (const pid of batters) {
          const p = players[`ID${pid}`];
          if (!p) continue;
          const hrs    = p?.stats?.batting?.homeRuns ?? 0;
          const abs    = p?.stats?.batting?.atBats   ?? 0;
          const name   = p.person?.fullName ?? `ID${pid}`;
          const pidStr = String(pid);
          if (!post) {
            playerABs[pidStr]   = (playerABs[pidStr]   || 0) + abs;
            playerGames[pidStr] = (playerGames[pidStr]  || 0) + 1;
          }
          playerNames[pidStr] = name;
          if (teamAbbr) playerTeams[pidStr] = teamAbbr;
          if (!playerLastGame[pidStr] || date > playerLastGame[pidStr]) playerLastGame[pidStr] = date;
          if (!playerAbsByDate[pidStr]) playerAbsByDate[pidStr] = {};
          playerAbsByDate[pidStr][date] = (playerAbsByDate[pidStr][date] || 0) + abs;
          // Steals that day — resolves the Steal Board's Results tab. A base-stealer
          // often doesn't homer, so capture this before the HR early-out below.
          const sbs = p?.stats?.batting?.stolenBases ?? 0, css = p?.stats?.batting?.caughtStealing ?? 0;
          if (sbs) (dailySB[date] ??= {})[pidStr] = (dailySB[date][pidStr] || 0) + sbs;
          if (css) (dailyCS[date] ??= {})[pidStr] = (dailyCS[date][pidStr] || 0) + css;
          if (hrs < 1) continue;
          gameHadHR = true;
          if (!dailyHRs[date]) dailyHRs[date] = {};
          dailyHRs[date][pidStr] = (dailyHRs[date][pidStr] || 0) + hrs;
          if (!post) hrTotals[pidStr] = (hrTotals[pidStr] || 0) + hrs;
          if (!playerLastHR[pidStr] || date > playerLastHR[pidStr]) playerLastHR[pidStr] = date;
          if (venue) {
            if (!venueHRsByDate[venue]) venueHRsByDate[venue] = {};
            venueHRsByDate[venue][date] = (venueHRsByDate[venue][date] || 0) + hrs;
          }
        }
      }
      // Grand-slam / inside-the-park are only knowable from play-by-play, not the
      // boxscore's HR count. Fetch it just for games that actually had a homer,
      // and tag each HR by batter so the recap can badge them.
      if (gameHadHR) {
        try {
          const pbp = await fetch(`${MLB}/game/${id}/playByPlay`).then(r => r.json());
          for (const play of (pbp.allPlays ?? [])) {
            const r = play.result ?? {};
            if (r.eventType !== 'home_run') continue;
            const bpid = play.matchup?.batter?.id;
            if (!bpid) continue;
            const desc = r.description ?? '';
            const gs  = r.rbi === 4 || /grand slam/i.test(desc);        // a HR with 4 RBI is by definition bases-loaded
            const itp = /inside[- ]the[- ]park/i.test(desc);
            const bp = String(bpid);
            // The HR swing is the last pitch of the plate appearance — pull the
            // pitch type/velo and the batted-ball distance/exit velo off it.
            const pitch = [...(play.playEvents ?? [])].reverse().find(e => e.isPitch) ?? {};
            (hrDetails[date] ??= {})[bp] ??= [];
            hrDetails[date][bp].push({
              pitcher: play.matchup?.pitcher?.fullName ?? null,
              // The id, not just the name, so a homer is addressable from the
              // arm's side too — the player card lists the dongs he allowed.
              ppid:    play.matchup?.pitcher?.id != null ? String(play.matchup.pitcher.id) : null,
              hand:    play.matchup?.pitchHand?.code ?? null,
              pitch:   pitch.details?.type?.description ?? null,
              mph:     pitch.pitchData?.startSpeed ?? null,
              dist:    pitch.hitData?.totalDistance ?? null,
              ev:      pitch.hitData?.launchSpeed ?? null,
              inning:  play.about?.inning ?? null,
              gs, itp,
            });
            if (gs || itp) {                                            // keep the badge counts
              const t = ((hrTypes[date] ??= {})[bp] ??= { gs: 0, itp: 0 });
              if (gs)  t.gs++;
              if (itp) t.itp++;
            }
          }
        } catch (e) {}
      }
    } catch (e) {}
  }));
}

async function fetchAll() {
  const to    = new Date().toISOString().split('T')[0];
  const dates = dateRange(SEASON_START, to);
  const BATCH = 8, PAUSE = 40;

  for (let i = 0; i < dates.length; i += BATCH) {
    const batch = dates.slice(i, i + BATCH);
    console.log(`Fetching ${batch[0]}..${batch[batch.length - 1]} (${i + batch.length}/${dates.length})`);
    await Promise.all(batch.map(d => fetchDay(d).catch(() => {})));
    if (i + BATCH < dates.length) await sleep(PAUSE);
  }
}

// ── Combinatorics: groups of players who all homered on the same day, 2 through 5 ──
// Built bottom-up (Apriori-style): any group of size N that repeats must have every
// (N-1)-subset of it also repeat, so each size is built by extending the *previous*
// size's groups by one more player instead of brute-forcing every C(n,size) combo
// from scratch each day. That's what made a 5-man tier feasible at all — brute force
// on it alone ran for minutes without finishing; this chain does 2 through 5 in ~3s.
//
// minDays(size) = how many total HR days (anywhere, not necessarily with this group)
// each individual member must have this season — same per-size floor the old
// brute-force version used, preserved exactly so 2/3/4-man results don't change.
// minCount(size) = how many times the group itself must have repeated to be shown.
function computeAllGroups(dHRs) {
  const minDaysFor  = size => size >= 4 ? 3 : size >= 3 ? 2 : 1;
  const minCountFor = size => size === 2 ? 3 : size === 5 ? 3 : 2;

  const pdc = {}; // pid -> total HR days this season (any group, or none)
  for (const day of Object.values(dHRs)) for (const pid of Object.keys(day)) pdc[pid] = (pdc[pid] || 0) + 1;

  function buildPairs() {
    const counts = {};
    for (const [date, day] of Object.entries(dHRs)) {
      const pids = Object.keys(day);
      for (let i = 0; i < pids.length; i++) for (let j = i + 1; j < pids.length; j++) {
        const key = [pids[i], pids[j]].sort().join(',');
        (counts[key] ??= new Set()).add(date);
      }
    }
    return Object.entries(counts).map(([key, dates]) => ({ pids: key.split(','), dates: [...dates], count: dates.size }));
  }
  function extend(baseGroups, minDays) {
    const counts = {};
    for (const g of baseGroups) {
      for (const date of g.dates) {
        for (const extra of Object.keys(dHRs[date])) {
          if (g.pids.includes(extra) || pdc[extra] < minDays) continue;
          const key = [...g.pids, extra].sort().join(',');
          (counts[key] ??= new Set()).add(date);
        }
      }
    }
    return Object.entries(counts).map(([key, dates]) => ({ pids: key.split(','), dates: [...dates], count: dates.size }));
  }
  const finalize = groups => groups
    .map(g => ({ ...g, dates: g.dates.sort() }))
    .sort((a,b) => b.count - a.count || b.dates[b.dates.length-1].localeCompare(a.dates[a.dates.length-1]));

  const pairsRaw = buildPairs();
  const out = { 2: finalize(pairsRaw.filter(g => g.count >= minCountFor(2))) };

  let prevOut = pairsRaw.filter(g => g.count >= 2); // loosest valid chaining seed, not the display-filtered list
  for (const size of [3, 4, 5]) {
    const minDays = minDaysFor(size);
    const base = prevOut.filter(g => g.pids.every(p => pdc[p] >= minDays));
    const raw = extend(base, minDays);
    out[size] = finalize(raw.filter(g => g.count >= minCountFor(size)));
    prevOut = raw.filter(g => g.count >= 2);
  }
  return out;
}

// ── "Due" sluggers: ABs-since-last-HR vs their usual gap, as a z-score ──
// Excludes anyone who hasn't appeared in a boxscore recently — the AB-drought
// math has no idea about injuries/benching/demotions, so a guy on the IL just
// freezes at whatever z-score he had instead of falling off the list. Teams
// play almost daily (only real gap is the ~4-day All-Star break), so a multi-
// day absence from boxscores is a strong signal he isn't actually playing.
const DUE_MIN_HRS = 5, DUE_MIN_ABS = 40, DUE_MAX_AB_PER_HR = 30, DUE_MIN_Z = 1.0, DUE_MIN_DROUGHT_ABS = 10;
const DUE_MAX_INACTIVE_DAYS = 5;
// A day is gradable for Due results if ANY MLB game was played. We used to
// require a 4-game "real slate" to avoid phantom 0-fers on tiny All-Star-break
// makeup days — but the honest fix is to score only due guys whose team
// actually played (see dueEligibleCount), so the denominator shrinks to the
// handful who could plausibly homer instead of the full ~24-man list. A single
// makeup game (e.g. 7/16's lone Mets–Phillies makeup) now grades fairly.

// How many of the player's TEAM's game days he's missed since he last appeared —
// the real "injured/benched/demoted" signal. Counting CALENDAR days (the old
// way) breaks over a league-wide gap: the All-Star break sat everyone 4-5
// calendar days with no games, tripping DUE_MAX_INACTIVE_DAYS for the whole
// league and gutting the Due list. Team game days ignore days nobody played.
function inactiveGameDays(pid, lastGame, upto) {
  if (!lastGame) return Infinity;
  const tg = teamGameDays[playerTeams[pid]];
  if (!tg) return upto ? Math.round((new Date(upto) - new Date(lastGame)) / 86400000) : daysSince(lastGame);
  let n = 0;
  for (const d in tg) if (d > lastGame && (!upto || d <= upto)) n++;
  return n;
}

function cumAbsThrough(pid, date) {
  const byDate = playerAbsByDate[pid];
  if (!byDate) return 0;
  let sum = 0;
  for (const d of Object.keys(byDate)) { if (d <= date) sum += byDate[d]; }
  return sum;
}
function hrDatesFor(pid) {
  const dates = [];
  for (const [date, day] of Object.entries(dailyHRs)) { if (day[pid]) dates.push(date); }
  return dates.sort();
}
function avg(arr) { return arr.reduce((a,b) => a+b, 0) / arr.length; }
function sampleStd(arr) {
  if (arr.length < 2) return null;
  const m = avg(arr); return Math.sqrt(arr.reduce((s,x) => s+(x-m)**2, 0) / (arr.length - 1));
}

// Core due-row math shared by the live list and the as-of reconstruction below.
// The caller supplies the date-scoped inputs (season totals, last HR/game, HR
// dates, inactivity); this applies the gates and the z/dueScore formula.
function dueRowFor(pid, { hrs, abs, lastHR, lastGame, hrDates, inactiveDays, lastAgo }) {
  if (hrs < DUE_MIN_HRS || abs < DUE_MIN_ABS) return null;
  const seasonAbPerHR = abs / hrs;
  if (seasonAbPerHR > DUE_MAX_AB_PER_HR) return null;
  if (!lastHR) return null;
  if (!lastGame || inactiveDays > DUE_MAX_INACTIVE_DAYS) return null; // likely injured/benched/demoted
  const droughtABs = abs - cumAbsThrough(pid, lastHR);
  if (droughtABs < DUE_MIN_DROUGHT_ABS) return null;
  const intervals = [];
  for (let i = 1; i < hrDates.length; i++) {
    const gap = cumAbsThrough(pid, hrDates[i]) - cumAbsThrough(pid, hrDates[i-1]);
    if (gap > 0) intervals.push(gap);
  }
  // Longest gap of the season so far, for display only — kept out of avgGap/stdGap
  // (and thus z/dueScore) below so it doesn't change how "due" anyone is ranked,
  // it just adds context once they're already on the list. Includes the season-
  // opening gap (Opening Day through his first HR), since a slow start is a real
  // drought too even though it's not a "gap between two HRs."
  const leadGap = hrDates.length ? cumAbsThrough(pid, hrDates[0]) : 0;
  const longestPriorGap = Math.max(leadGap, ...intervals, 0);
  let avgGap, stdGap;
  if (intervals.length >= 2)       { avgGap = avg(intervals); stdGap = sampleStd(intervals); }
  else if (intervals.length === 1) { avgGap = (intervals[0] + seasonAbPerHR) / 2; stdGap = avgGap * 0.35; }
  else                              { avgGap = seasonAbPerHR; stdGap = seasonAbPerHR * 0.35; }
  if (!stdGap || stdGap < 1) stdGap = Math.max(avgGap * 0.35, 1);
  const z = (droughtABs - avgGap) / stdGap;
  if (z < DUE_MIN_Z) return null;

  // Raw z rewards mechanical consistency (low std dev) regardless of whether
  // the guy is an established power threat — a 3-HR part-timer with freakishly
  // even gaps can out-z a 25-HR slugger. dueScore weights z by HR volume (proven
  // bopper, sqrt-scaled so it doesn't run away) and by how many historical gaps
  // it's actually based on (2 gaps — the minimum possible here — is a guess, not
  // a pattern).
  const powerWeight      = Math.sqrt(hrs / DUE_MIN_HRS);
  const confidenceWeight = Math.min(1, intervals.length / 3);
  const dueScore = z * powerWeight * confidenceWeight;

  return { pid, name: playerNames[pid] || pid, team: playerTeams[pid] || '', hrs, seasonAbPerHR,
    avgGap, droughtABs, stdGap, z, dueScore, rawDueScore: dueScore, lastHR, lastAgo, lastGame,
    intervals, hrDates, longestPriorGap, isLongestEver: droughtABs >= longestPriorGap };
}

function computeDueRows() {
  const rows = [];
  for (const pid of Object.keys(hrTotals)) {
    const lastGame = playerLastGame[pid];
    const row = dueRowFor(pid, {
      hrs: hrTotals[pid],
      abs: playerABs[pid] || 0,
      lastHR: playerLastHR[pid],
      lastGame,
      hrDates: hrDatesFor(pid),
      inactiveDays: inactiveGameDays(pid, lastGame),
      lastAgo: playerLastHR[pid] ? daysSince(playerLastHR[pid]) : null,
    });
    if (row) rows.push(row);
  }
  rows.sort((a,b) => b.dueScore - a.dueScore || b.z - a.z);
  return rows;
}

// Reconstruct the due list as it would have appeared ON a past date — built
// only from games strictly before `asOf`, mirroring how the live list lags a
// day behind (Final games only). Used to backfill dueHistory for days before
// tracking existed and to self-heal gaps if the cron misses a day. One known
// difference from the list users actually saw: scores here are raw (no ±15%
// contact-quality nudge), since that would need per-date Statcast pulls.
function computeDueRowsAsOf(asOf) {
  const hrsBy = {}, hrDatesBy = {}, lastHRBy = {};
  for (const date of Object.keys(dailyHRs).sort()) {
    if (date >= asOf) continue;
    for (const [pid, n] of Object.entries(dailyHRs[date])) {
      hrsBy[pid] = (hrsBy[pid] || 0) + n;
      (hrDatesBy[pid] ??= []).push(date);
      lastHRBy[pid] = date;
    }
  }
  const rows = [];
  for (const pid of Object.keys(hrsBy)) {
    const byDate = playerAbsByDate[pid] ?? {};
    let abs = 0, lastGame = null;
    for (const d of Object.keys(byDate)) {
      if (d >= asOf) continue;
      abs += byDate[d];
      if (!lastGame || d > lastGame) lastGame = d;
    }
    const dayMs = 86400000;
    const row = dueRowFor(pid, {
      hrs: hrsBy[pid],
      abs,
      lastHR: lastHRBy[pid],
      lastGame,
      hrDates: hrDatesBy[pid],
      inactiveDays: inactiveGameDays(pid, lastGame, asOf),
      lastAgo: Math.round((new Date(asOf) - new Date(lastHRBy[pid])) / dayMs),
    });
    if (row) rows.push(row);
  }
  rows.sort((a,b) => b.dueScore - a.dueScore || b.z - a.z);
  return rows;
}

// Estimate the date a due row first crossed the list's entry gate — the earliest
// date after his last HR where his drought reached both DUE_MIN_DROUGHT_ABS and
// z >= DUE_MIN_Z (i.e. droughtABs >= avgGap + DUE_MIN_Z*stdGap). Uses his
// *current* avgGap/stdGap rather than replaying how they evolved day by day, so
// it's an approximation — but it's only used to seed "days on the list" for
// players who were already due before tracking existed, and to score a
// graduation that happens before a streak was recorded. Once seeded, real
// streaks are carried forward build to build and never re-estimated.
function estimateDueSince(row) {
  const byDate = playerAbsByDate[row.pid];
  if (!byDate || !row.lastHR) return null;
  const gate = Math.max(DUE_MIN_DROUGHT_ABS, (row.avgGap ?? 0) + DUE_MIN_Z * (row.stdGap ?? 0));
  let cum = 0;
  for (const date of Object.keys(byDate).sort()) {
    if (date <= row.lastHR) continue;
    cum += byDate[date];
    if (cum >= gate) return date;
  }
  return null;
}

// ── Contact quality: is a "due" guy's recent drought just bad luck, or has
// his actual contact gotten worse too? ──
// AB-gap math alone can't tell the difference between a guy still scalding
// the ball who just hasn't connected at the right angle, and a guy who's
// genuinely seeing/hitting it worse lately. Baseball Savant's Statcast Search
// (the same backend that powers its public CSV export — undocumented, but
// it's the only public source for exit velo/launch angle/barrels; MLB Stats
// API doesn't have these at all) gives us real batted-ball data we can split
// into "season" vs "since his last HR" ourselves.
// Baseball Savant sits behind Cloudflare and sometimes returns an HTML error
// page (with status 200) to requests that look like bots — which GitHub
// Actions very much does. Two mitigations:
//   1. Browser-like headers (User-Agent, Accept, Referer) so Cloudflare lets
//      the request through rather than serving a JS-challenge page.
//   2. Retry up to 3 times with brief backoff; a transient block or rate-limit
//      usually clears within a few seconds.
// If all retries fail the caller gets an empty array and the feature degrades
// gracefully (contact factor stays null) rather than crashing the build.
async function savantFetch(url, retries = 3) {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Referer': 'https://baseballsavant.mlb.com/',
  };
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { headers });
      const text = await res.text();
      // Cloudflare challenge / error pages start with '<!DOCTYPE' or '<html'
      if (text.trimStart().startsWith('<')) {
        console.warn(`  Savant returned HTML (attempt ${attempt}/${retries}) — retrying...`);
        if (attempt < retries) await new Promise(r => setTimeout(r, 2000 * attempt));
        continue;
      }
      return text;
    } catch (e) {
      console.warn(`  Savant fetch error (attempt ${attempt}/${retries}): ${e.message}`);
      if (attempt < retries) await new Promise(r => setTimeout(r, 2000 * attempt));
    }
  }
  console.warn('  Savant fetch failed after all retries — contact data will be empty for this batch.');
  return '';
}

function parseCsv(text) {
  const lines = text.replace(/^﻿/, '').split('\n').filter(Boolean);
  const parseLine = line => {
    const out = []; let cur = '', inQ = false;
    for (const c of line) {
      if (c === '"') { inQ = !inQ; continue; }
      if (c === ',' && !inQ) { out.push(cur); cur = ''; continue; }
      cur += c;
    }
    out.push(cur);
    return out;
  };
  const header = parseLine(lines[0]);
  return lines.slice(1).map(line => {
    const vals = parseLine(line), row = {};
    header.forEach((h, i) => { row[h] = vals[i]; });
    return row;
  });
}

// Savant's CSV search endpoint hard-caps every request at 25,000 rows and
// silently truncates the OLDEST data past that — a full 16-game candidate pool
// (~180 batters × ~140 pitch-detail rows) blows past it, so each batter's
// HR-pitch profile and contact stats were being built from only their most
// recent games (e.g. Wood showing 13 of 24 HRs, missing his March fastballs).
// Chunk small enough that even a heavy pool stays well under the cap, then
// concatenate — the callers already bucket rows by batter, so order is moot.
const BATTED_BALLS_BATCH = 60; // ~8k rows/request, comfortable margin under 25k
async function fetchBattedBallsChunk(pids) {
  const lookup = pids.map(pid => `&batters_lookup%5B%5D=${pid}`).join('');
  const url = `https://baseballsavant.mlb.com/statcast_search/csv?all=true&hfGT=R%7C&hfSea=${SEASON_YEAR}%7C` +
    `&player_type=batter&game_date_gt=${SEASON_START}&game_date_lt=${todayET()}&group_by=name&min_pitches=0` +
    `&min_results=0&type=details&hfBBT=ground_ball%7Cline_drive%7Cfly_ball%7Cpopup%7C${lookup}`;
  const text = await savantFetch(url);
  return text ? parseCsv(text) : [];
}
async function fetchBattedBalls(pids) {
  if (!pids.length) return [];
  const batches = chunk(pids, BATTED_BALLS_BATCH);
  const results = await Promise.all(batches.map(fetchBattedBallsChunk));
  return results.flat();
}

// Sweet Spot% = launch angle 8-32°, Statcast's standard window for the
// trajectory that actually has a shot at clearing the fence — exit velo
// and "hard-hit%" are both blind to launch angle, so a hitter could be
// scalding line drives or grounders and look "better" on those alone with
// zero home-run-shaped contact. Barrel%, Sweet Spot%, and avg EV are all
// kept here for the modal's display (people read those more easily than a
// 1-6 grade), but none of them drive the score directly anymore — see
// avgContactQ below and the comment in attachContactQuality.
function battedBallStats(rows) {
  const valid = rows.filter(r => !isNaN(parseFloat(r.launch_speed)));
  if (!valid.length) return null;
  const evs = valid.map(r => parseFloat(r.launch_speed));
  const las = valid.map(r => parseFloat(r.launch_angle)).filter(v => !isNaN(v));
  const lsas = valid.map(r => parseFloat(r.launch_speed_angle)).filter(v => !isNaN(v) && v >= 1 && v <= 6);
  const hardHit = evs.filter(v => v >= 95).length;
  const barrels = valid.filter(r => r.launch_speed_angle === '6').length;
  const sweetSpot = las.filter(v => v >= 8 && v <= 32).length;
  return {
    n: valid.length,
    barrels,
    avgEV: avg(evs),
    avgLA: las.length ? avg(las) : null,
    hardHitPct: 100 * hardHit / valid.length,
    barrelPct: 100 * barrels / valid.length,
    sweetSpotPct: las.length ? 100 * sweetSpot / las.length : null,
    // Statcast's own per-batted-ball contact-quality grade (1=Weak, 2=Topped,
    // 3=Under, 4=Flare/Burner, 5=Solid Contact, 6=Barrel) — already a joint
    // calibration of EV+LA against real outcomes, so averaging it gives one
    // composite score instead of re-measuring EV and LA a second and third
    // time via avgEV/sweetSpotPct (which is what the old formula did).
    avgContactQ: lsas.length ? avg(lsas) : null,
    contactQN: lsas.length,
  };
}

// ── Blast% (Statcast bat tracking) ──────────────────────────────────────
// A "blast" is the swing that produces homers: squared-up contact (you got
// >= 80% of the exit velo physically available given bat + pitch speed) taken
// on a fast swing (bat speed >= 75 mph). Squared-up% = EV / (1.23*bat_speed +
// 0.23*pitch_speed) — Statcast's collision-physics max-EV formula. Blast% is a
// leading indicator of power: it forecasts next month's HR/AB better than this
// month's HR/AB (and is ~3x more stable), because it measures the swing rather
// than waiting on the outcome. Drives the Chalk base-power prior and the Value
// board's ranking.
const BLAST_SQUARED_MIN = 0.80, BLAST_FAST_MIN = 75;
function isBlast(row) {
  const ev = parseFloat(row.launch_speed), bs = parseFloat(row.bat_speed), ps = parseFloat(row.effective_speed);
  if (isNaN(ev) || isNaN(bs) || isNaN(ps) || bs <= 0) return false;
  return bs >= BLAST_FAST_MIN && ev / (1.23 * bs + 0.23 * ps) >= BLAST_SQUARED_MIN;
}
// Per-batter blast tallies over his batted balls. tracked = batted balls that
// carry bat-tracking (~96%), the denominator for blast%; bbe/hrbbe are over all
// batted balls (for the HR-per-contact rate the blend regresses).
function blastStats(rows) {
  let bbe = 0, hrbbe = 0, tracked = 0, blasts = 0;
  for (const r of rows) {
    if (isNaN(parseFloat(r.launch_speed))) continue;
    bbe++;
    if (r.events === 'home_run') hrbbe++;
    if (!isNaN(parseFloat(r.bat_speed))) { tracked++; if (isBlast(r)) blasts++; }
  }
  return { bbe, hrbbe, tracked, blasts, blastPct: tracked ? blasts / tracked : null };
}

// Contact factor nudges dueScore rather than overriding it — the AB-gap z
// stays the primary signal, this just tempers it when recent contact quality
// has genuinely diverged from the season norm.
//
// Earlier version blended barrelPct + sweetSpotPct + avgEV as three weighted
// "votes," but barrel% is itself an AND-threshold on EV and launch angle, so
// that blend was really just EV and LA double- and triple-counted under
// different names — and barrel% specifically, being a strict all-or-nothing
// zone, qualifies so few batted balls per drought (commonly 0-3) that its
// rate is mostly noise: going from 1 to 2 barrels reads as "+100%" even
// though it's one swing of randomness. Using avgContactQ (Statcast's 1-6
// grade per batted ball, see battedBallStats) fixes both problems at once —
// one composite number instead of three correlated proxies, averaged across
// every batted ball instead of counting a rare event, so it moves gently
// instead of swinging on a single swing.
//
// Still shrink the drought average toward the baseline rate before taking
// the ratio: even an averaged 1-6 grade over ~15-30 batted balls has real
// sampling noise, and blending in CONTACT_SHRINK_K pseudo-batted-balls at
// the baseline rate keeps a thin drought sample from swinging the result as
// hard as the raw average would.
const CONTACT_MIN_DROUGHT_BBE = 8;
const CONTACT_SHRINK_K = 20;
async function attachContactQuality(dueRows) {
  const allBalls = await fetchBattedBalls(dueRows.map(r => r.pid));
  const byPid = {};
  for (const row of allBalls) { (byPid[row.batter] ??= []).push(row); }

  for (const r of dueRows) {
    const balls = byPid[r.pid] ?? [];
    // baseline = before the drought started, drought = since his last HR.
    // These must NOT overlap: a drought is a stretch with zero HRs, and
    // barrels are the batted-ball type most likely to produce one, so any
    // baseline that includes the drought itself will mechanically look
    // "better" than the drought no matter what — that's not a real signal,
    // just restating the premise that he hasn't homered lately.
    // Also exclude his own home-run swings from the baseline: a HR is
    // virtually always a "barrel," so a baseline that includes N home runs
    // out of ~150-200 batted balls has its barrel rate structurally
    // inflated by the very thing the drought mechanically can't have any
    // of — same bias as the date-overlap issue, just via outcome instead
    // of date. Excluding them compares like-for-like: non-HR contact quality
    // before the drought vs during it.
    const baselineBalls = balls.filter(b => b.game_date <= r.lastHR && b.events !== 'home_run');
    const droughtBalls = balls.filter(b => b.game_date > r.lastHR);
    const baseline = battedBallStats(baselineBalls);
    const drought = battedBallStats(droughtBalls);
    r.contact = { baseline, drought };
    // Most recent barrel, full season — a HR is itself a barrel, so this is
    // never older than lastHR; during a drought it answers "is he still
    // squaring anything up, and how recently?"
    r.lastBarrel = balls.reduce((m, b) => (b.launch_speed_angle === '6' && b.game_date > (m ?? '')) ? b.game_date : m, null);
    if (!baseline || !drought || drought.n < CONTACT_MIN_DROUGHT_BBE || !baseline.avgContactQ || !drought.avgContactQ) continue;

    const shrunkDroughtQ = (drought.avgContactQ * drought.contactQN + baseline.avgContactQ * CONTACT_SHRINK_K) / (drought.contactQN + CONTACT_SHRINK_K);
    const contactRatio = shrunkDroughtQ / baseline.avgContactQ;
    r.contactFactor = Math.max(0.85, Math.min(1.15, contactRatio));
    r.dueScore = r.rawDueScore * r.contactFactor;
  }
  dueRows.sort((a,b) => b.dueScore - a.dueScore || b.z - a.z);
  return dueRows;
}

// ── Picks: today's best HR matchups ───────────────────────────────────
// Distinct from Due on purpose — Due flags an overdue drought regardless of
// today's matchup; Picks ranks today's confirmed-lineup batters purely on
// how good *today's specific matchup* is: recent contact quality, platoon
// edge (both sides — is this a good matchup for the batter AND is this
// pitcher specifically vulnerable to this side), pitch-type overlap between
// what the batter homers off and what the pitcher actually throws, and park.
// Floors stay permissive on purpose: ship the full board and let the client
// filters do the trimming, so the graded history keeps one consistent
// population. (A 2026-07-16 backtest vs sportsbook closing lines found score
// >= 9 plus top-tier power (~15 HR in July) hit 26-34% in-sample vs 19.7%
// overall — briefly baked in as server floors, reverted same day as
// overfit-prone; that cut lives in the client filter chips instead.)
const PICKS_MIN_HR        = 3;
const PICKS_MIN_SCORE     = 9; // Chalk pool floor (Full board). Proven adds the power floor on top.
// Chalk is the shortest fair prices, not a Pick Score floor (2026-10-02): the
// factor scan (research/mlb_hr_factors.py) found the score's matchup factors at
// their weights made the odds WORSE, and Chalk lost 14.7% at Kalshi's asks.
// Every priced bat is on the board, shortest first (like the NFL and NHL boards);
// the page's max-price filter narrows it. The top CHALK_TOP is what the daily
// record grades, so it stays comparable with the capped boards before it.
const CHALK_TOP = 15;
// Value is Ron and Bueno's screen from the Matchup table: a longshot whose
// batter platoon, pitching vuln (starter + pen) and recent contact all sit in
// the top 40% of the day's slate. The one idea that survived against Kalshi
// (+6.5% ± 8.8 at the ask vs -4.1% for every bat, 945 picks), not yet proven.
const POWER_FLOOR_MULT    = 1.25; // Chalk "proven power" = basePower ≥ this × the regular-hitter median HR/AB
const PICKS_RATIO_MIN     = 0.7;
const PICKS_RATIO_MAX     = 1.4;
// Pitcher "stuff" → HR-vulnerability factor. Validated (Aug 2026) as far and away
// the best forward predictor of a pitcher's homer-proneness: 4-seam velocity
// (r≈−0.37 vs future HR) + contact quality allowed reach R≈0.46, versus HR/9's
// ≈0 — and movement/spin added ~nothing, so we skip them. Contact quality was
// hard-hit% until a leak-free walk-forward (Aug 2026, ~1,700 HR out-of-sample)
// showed barrel%-allowed *subsumes* it: with both in the model hard-hit's signal
// dies (z 3.34→1.37) while barrel holds (z=3.10). Barrel is the exit-velo/launch-
// angle combo that actually leaves the yard, so it's the sharper knife. Weights
// convert each unit of deviation from the day's median into a multiplier: slower
// velo / more barrels allowed = more vulnerable (>1), a flamethrower who muffles
// contact = <1.
const STUFF_W_VELO   = 0.05;  // per mph below the day's median 4-seam velo
const STUFF_W_BARREL = 4.2;   // per unit of (barrel%−median), as a fraction = the old
                              // hard-hit weight (1.7) rescaled by the measured spread
                              // ratio SD(hardPct)/SD(barrelPct)=2.49 across the pitcher
                              // pool, so Arm Stuff's overall lever is unchanged — only
                              // the metric sharpens. Refine off picksHistory's logged
                              // `f` factors once they accrue.
const STUFF_MIN_BBE  = 40;    // batted balls needed for a contact-quality read
const STUFF_MIN_FB   = 20;    // 4-seam pitches needed for a velo read
// Lineup position → plate-appearance multiplier. A HR bet is a single-game
// event, and expected PAs fall ~0.1 per lineup slot — leadoff sees roughly a
// full extra look vs the bottom third, ≈+9% / −9% of single-game HR chances.
// Curve is expected-PA-by-slot normalized to the lineup average (slot 5 ≈ 1.0);
// an unknown slot (projected lineup, order 0) stays neutral.
const LINEUP_PA_FACTOR = [1.094, 1.071, 1.047, 1.024, 1.0, 0.976, 0.953, 0.929, 0.906];
function lineupPAFactor(order) { return (order >= 1 && order <= 9) ? LINEUP_PA_FACTOR[order - 1] : 1; }
// Value board: the candidate pool re-ranked by (shrunk) Blast% × matchup — the
// leading-indicator lens that surfaces underpriced power (often lower-HR bats
// blasting the ball before the book catches up). Replaces the old Longshots.
// Trimmed 30 → 8 (Aug 2026). Over 16 tracked days the hit rate held ~21% through
// the top 8 (picks 1-8 ≈ 21%), then cliffed: picks 9-12 hit ~11% combined — BELOW
// the 14.8% base, i.e. dead weight that dilutes the board. The edge is concentrated
// in the top 8, so that's the cut. Rank cap beat an HR floor ~3:1 and keeps the
// low-HR surplus bats the board exists to surface. Backtest also confirmed blast
// SURPLUS is real signal (over-performs power baseline by ~+0.36pp).
const VALUE_LIMIT        = 8;
const VALUE_SURPLUS_MIN  = 1.1; // blast must imply ≥10% more HR than he's produced to count as "value" (underpriced)
const VALUE_CONTACT_GAIN = 2; // recent-form amplification, display cue only (not in score)
const BASE_POWER_SHRINK_AB = 100; // pseudo-ABs of league-average prior; half-regressed at 100 AB, lightly at 300+
// Matchup Lab: qualifying floors for the per-entity cards shipped to matchup-cards.json.
const MATCHUP_MIN_AB = 20; // matches the Picks candidate floor, so anyone scoreable on Chalk/Value (e.g. a recent call-up like Abimelec Ortiz, ~30 AB) is also searchable in the Matchup Lab. Thin samples just shrink toward neutral.
const MATCHUP_MIN_GS = 5;   // pitchers with a real starter sample this season
// Platoon splits are HR-based rate stats, and HRs are rare enough that a
// hard "minimum PA/IP, then trust it fully" gate still let small samples
// swing wildly once they cleared the bar (1 HR vs 4 HR over ~50 PA each
// pinned 66% of batter ratios and 60% of pitcher ratios at the clamp ceiling
// in testing — the same failure mode as Due's barrel% bug). Shrinking each
// side's rate toward the player's own overall rate before taking the ratio
// fixes it the same way: a thin split sample gets pulled back toward "no
// real difference yet" instead of being taken at face value.
// These weights look large, but HR are rare enough (~3-4% of PA) that even
// a few hundred PA of "evidence" barely outweighs them — tested k=40 still
// left roughly half of all batter ratios pinned at the clamp, and didn't
// meaningfully improve until k reached the few-hundred range. At these
// weights only players with genuinely large platoon samples (a near-full
// season's worth vs both hands) can move far from the league-average
// platoon effect, which is the honest outcome when single-season HR-rate
// splits this thin don't support much more precision than that.
const PLATOON_SHRINK_PA = 400; // pseudo-PA weight, batter platoon splits
const PLATOON_SHRINK_IP = 100; // pseudo-IP weight, pitcher platoon splits
function shrunkRate(events, sample, priorRate, k) {
  return (events + priorRate * k) / (sample + k);
}

// Generic vs-L/vs-R platoon split fetch, batched in one request regardless
// of how many ids — confirmed this endpoint handles 300+ personIds fine
// (unlike the Statcast CSV export, which silently truncates past a row cap).
async function fetchPlatoonSplits(ids, group) {
  if (!ids.length) return {};
  try {
    const res = await fetch(`${MLB}/people?personIds=${ids.join(',')}&hydrate=stats(group=[${group}],type=[statSplits],sitCodes=[vl,vr])`).then(r => r.json());
    const out = {};
    for (const p of res.people ?? []) {
      const splits = p.stats?.[0]?.splits ?? [];
      const vl = splits.find(s => s.split?.code === 'vl')?.stat;
      const vr = splits.find(s => s.split?.code === 'vr')?.stat;
      out[String(p.id)] = {
        hand: group === 'pitching' ? (p.pitchHand?.code ?? null) : (p.batSide?.code ?? null),
        vsL: vl ? { hr: vl.homeRuns ?? 0, pa: (vl.atBats ?? 0) + (vl.baseOnBalls ?? 0), ip: parseFloat(vl.inningsPitched) || 0, hr9: parseFloat(vl.homeRunsPer9) || 0 } : null,
        vsR: vr ? { hr: vr.homeRuns ?? 0, pa: (vr.atBats ?? 0) + (vr.baseOnBalls ?? 0), ip: parseFloat(vr.inningsPitched) || 0, hr9: parseFloat(vr.homeRunsPer9) || 0 } : null,
      };
    }
    return out;
  } catch (e) { return {}; }
}

// "Recent form" reuses the same Statcast 1-6 contact-quality grade as Due's
// contact factor, but the window is time-based (last 15 game-dates) instead
// of drought-anchored — Picks isn't about droughts, it's about how he's
// hitting the ball right now, full stop.
const PICKS_RECENT_GAME_DATES = 15;
const PICKS_MIN_RECENT_BBE    = 8;
function computeRecentFormRatio(balls) {
  const dates = [...new Set(balls.map(b => b.game_date))].sort();
  if (dates.length < 5) return null;
  const recentSet = new Set(dates.slice(Math.max(0, dates.length - PICKS_RECENT_GAME_DATES)));
  const recentBalls   = balls.filter(b => recentSet.has(b.game_date));
  const baselineBalls = balls.filter(b => !recentSet.has(b.game_date));
  const recent   = battedBallStats(recentBalls);
  const baseline = battedBallStats(baselineBalls);
  if (!recent || !baseline || recent.contactQN < PICKS_MIN_RECENT_BBE || !baseline.avgContactQ || !recent.avgContactQ) return null;
  const shrunkRecentQ = (recent.avgContactQ * recent.contactQN + baseline.avgContactQ * CONTACT_SHRINK_K) / (recent.contactQN + CONTACT_SHRINK_K);
  return Math.max(0.85, Math.min(1.15, shrunkRecentQ / baseline.avgContactQ));
}

// What pitch types has this guy actually gone deep on this season? Top 3,
// by share of his home runs — the other half of the pitch-type matchup
// (the pitcher's mix) reuses fetchPitchMix, already built for bullpens.
function computeHRPitchProfile(balls) {
  const hrBalls = balls.filter(b => b.events === 'home_run' && b.pitch_name);
  if (!hrBalls.length) return [];
  const counts = {};
  for (const b of hrBalls) counts[b.pitch_name] = (counts[b.pitch_name] ?? 0) + 1;
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, n]) => ({ name, pct: Math.round(100 * n / hrBalls.length), n }));
}

// A batter's HR-pitch profile is only as trustworthy as the number of HRs it's
// built from: 3-of-4 on fastballs is a coin flip that says almost nothing,
// while 30-of-40 is a real tendency the pitcher has to worry about. Both look
// identical as a percentage, so the raw synergy overlap treats them the same
// and both slam into the +1.40 clamp. This regresses a synergy ratio toward
// neutral (1.0 = no special pitch-matchup edge) by HR sample size — same
// shrink shape as the platoon splits — so a 4-HR hitter can't ride a fluky
// overlap to #1 the way a genuine slugger with the same overlap legitimately
// can. Confidence approaches 1 as a batter piles up real HRs.
const SYNERGY_HR_FULL = 10; // pseudo-HRs; ~this many before the profile is taken near full strength
function synergyConfidenceFor(hrs) { return hrs / (hrs + SYNERGY_HR_FULL); }
function regressSynergyRatio(ratio, hrs) { return 1 + (ratio - 1) * synergyConfidenceFor(hrs); }
// Overlap between "pitches he homers on" and "pitches this guy throws" —
// e.g. batter hits 50% of his HRs off sliders, today's pitcher throws 40%
// sliders, overlap credit = 0.5 * 0.4 * 100 = 20. Summed across shared types.
function pitchSynergyScore(hrProfile, pitcherMix) {
  if (!hrProfile.length || !pitcherMix?.length) return 0;
  const usage = {};
  for (const m of pitcherMix) usage[m.name] = m.pct;
  let score = 0;
  for (const b of hrProfile) score += (b.pct * (usage[b.name] ?? 0)) / 100;
  return score;
}
// Min pitches to a given batter side before we trust that side's split on its
// own; under it (a side this pitcher has barely faced) fall back to overall.
const PITCH_MIX_MIN_SIDE = 100;
// Select a pitcher's arsenal for the side a batter will actually stand on.
// Returns { mix, split }: split=true means a real handedness split was used,
// false means we fell back to the overall mix (thin sample or unknown side).
function pitcherMixVs(entry, stand) {
  if (!entry) return { mix: [], split: false };
  if (Array.isArray(entry)) return { mix: entry, split: false }; // legacy/overall-only shape
  if (stand === 'L' && entry.nL >= PITCH_MIX_MIN_SIDE && entry.L?.length) return { mix: entry.L, split: true };
  if (stand === 'R' && entry.nR >= PITCH_MIX_MIN_SIDE && entry.R?.length) return { mix: entry.R, split: true };
  return { mix: entry.all ?? [], split: false };
}
// The side a batter stands on against a given pitcher: a switch hitter bats
// opposite the pitcher's hand; everyone else bats their own side.
function batStandVs(bHand, pHand) {
  if (bHand === 'S') return pHand === 'L' ? 'R' : (pHand === 'R' ? 'L' : null);
  return bHand ?? null;
}

// How much of the pitcher-side signal comes from the starter vs the pen is
// driven by how deep THIS starter actually goes: his avg innings per start
// over the season (a workhorse averaging 6.5+ IP leaves the pen ~2 innings;
// a 4.5-IP guy hands nearly half the game to relievers). Clamped so neither
// side ever fully vanishes — even a 9-inning machine gets pulled sometimes,
// and even an opener's team uses SOME starter innings. STARTER_WEIGHT is the
// flat fallback when the starter has no starts on record yet.
const STARTER_WEIGHT = 0.55;
const STARTER_SHARE_MIN = 0.45;
const STARTER_SHARE_MAX = 0.85;
function ipToFloat(ip) { // "88.1" = 88 innings + 1 out, not 88.1
  const [whole, outs] = String(ip ?? '0').split('.');
  return (+whole || 0) + (+(outs || 0)) / 3;
}
function starterShareFor(stat) {
  if (!stat || stat.avgStartIP == null) return STARTER_WEIGHT;
  return Math.max(STARTER_SHARE_MIN, Math.min(STARTER_SHARE_MAX, stat.avgStartIP / 9));
}

// Build a positionally-valid lineup from candidates already sorted best-first
// (by games played): one starter per infield spot, up to three outfielders,
// then the best remaining bats fill DH + any spot with no eligible player.
// posOf(pid) -> a primary-position abbreviation ('1B','LF','DH',…) or ''.
// Prevents the "two 3B, no 1B" projection when raw playing time clusters at a
// position. Returned in games-desc order (most-established first).
function pickPositionalLineup(pids, posOf, limit = 9) {
  const used = new Set();
  const isOF = p => p === 'LF' || p === 'CF' || p === 'RF' || p === 'OF';
  const take = test => {
    for (const pid of pids) { if (!used.has(pid) && test(posOf(pid))) { used.add(pid); return; } }
  };
  for (const spot of ['C', '1B', '2B', '3B', 'SS']) take(p => p === spot); // one of each infield
  for (let i = 0; i < 3; i++) take(isOF);                                   // up to three outfielders
  for (const pid of pids) { if (used.size >= limit) break; used.add(pid); } // DH + unfilled spots → best remaining
  return pids.filter(pid => used.has(pid)).slice(0, limit);
}

// ── HR odds (scripts/hr-odds.js) ────────────────────────────────────────
const ODDS = oddsConstants(normalizeVenue);
// PA from the season stats; a hitter under their 30-PA cut gets AB x 1.12, the
// league's PA per AB — the shrink swamps a thin sample either way.
function oddsBatterZ(pid, hr, ab, balls, discipline) {
  const { barrels, blasts } = contactCounts(balls);
  const pa = discipline?.[pid]?.pa ?? Math.round(ab * 1.12);
  return batterZ({ pid, hr, ab, pa, barrels, blasts, pulled: pulledAir(balls), daysSinceHr: daysSinceHR(pid) });
}
/** Days since his last homer before today (null = none this season; the model caps it at 60). */
function daysSinceHR(pid) {
  const today = todayET(), last = hrDatesFor(pid).filter(d => d < today).pop();
  return last ? Math.round((Date.parse(today) - Date.parse(last)) / 86400000) : null;
}
/** The game's part of the odds: its forecast (none under a roof) and whether it's a day game. */
const oddsGameZ = (game, wx) => gameZ({ roofed: !!wx?.roofed, temp: wx?.temp ?? null, windMph: wx?.windMph ?? 0,
  windTo: wx?.windTo ?? null, cfAzimuth: wx?.cfAzimuth ?? null, day: game?.dayNight === 'day' });
// Barrels allowed from the stuff pull (barrel% of his batted balls) over batters
// faced from his season line. No stuff read = no barrels counted, so he shrinks
// to last season and the league like any thin sample.
function oddsPitcherZ(pid, stuff, seasonStats) {
  const bf = seasonStats?.[pid]?.bf ?? 0;
  const barrels = stuff?.barrelPct != null && stuff.bbe ? Math.round(stuff.barrelPct * stuff.bbe) : 0;
  return pitcherZ({ pid, barrels: bf ? barrels : 0, bf, velo: stuff?.hrVeloN >= 15 ? stuff.hrVelo : null });
}

// A team's likely everyday starters when its official lineup hasn't posted:
// season-long regulars (15+ games, 1.5+ AB/game, some power, seen in the last
// week, not on the IL), fielded as a positionally valid nine. No batting order.
// minHr: the HR board's power floor. Other markets (batter Ks / walks) pass 0, so every
// bat the page projects into a lineup (index.html projectedLineupFor, which has no
// floor) gets a price.
function projectLineupFor(teamAbbr, batMetaMap = {}, injuryStatus = {}, minHr = PICKS_MIN_HR) {
  const tl = teamLastGame(teamAbbr);
  const eligible = Object.keys(playerTeams)
    .filter(pid =>
      playerTeams[pid] === teamAbbr &&
      (playerGames[pid] ?? 0) >= 15 &&
      (playerABs[pid] ?? 0) / Math.max(playerGames[pid] ?? 1, 1) >= 1.5 &&
      (hrTotals[pid] ?? 0) >= minHr &&
      !injuryStatus[pid] &&
      playedLately(pid, tl)
    )
    .sort((a, b) => (playerGames[b] ?? 0) - (playerGames[a] ?? 0));
  // Field a positionally-valid lineup (one per spot + DH), not just the 9
  // most-played — sorting by games alone could start two 3B and skip 1B.
  return pickPositionalLineup(eligible, pid => batMetaMap[pid]?.p || '')
    .map(pid => ({ pid, name: playerNames[pid] || pid, position: '', order: 0 }));
}

async function computePicks(todaySchedule, bullpensMap, pitcherSeasonStats = {}, openerBulk = {}, weatherByVenue = {}, batMetaMap = {}, injuryStatus = {}, batterDiscipline = {}) {
  // each park's game part of the odds today (weather, day/night): same for every bat in it
  const gameZByVenue = {};
  for (const g of todaySchedule) if (g.venue && !(g.venue in gameZByVenue)) gameZByVenue[g.venue] = Math.round(oddsGameZ(g, weatherByVenue[g.venue]) * 10000) / 10000;
  try {
    // A side's batters: its posted lineup, else RotoWire's Expected one, else our own
    // projection of likely everyday starters (projectLineupFor): guys who've appeared in at
    // least 15 games, average 1.5+ AB/game (filters pitchers out naturally
    // under universal DH), have some power this season, and showed up in a
    // game within the last 7 days (catches injuries/demotions without needing
    // the IL feed, which runs AFTER this function in main()).
    // (posted lineup, else RotoWire's Expected, else projectLineupFor: lineupForSide)

    const candidates = [];
    for (const g of todaySchedule) {
      for (const [me, opp] of [[g.home, g.away], [g.away, g.home]]) {
        if (!opp.probablePitcherId) continue; // need a pitcher to score the matchup
        const batters = lineupForSide(me, batMetaMap, injuryStatus);
        for (const p of batters) {
          if (p.position === 'P') continue;
          if (injuryStatus[p.pid]) continue; // on the IL — never a pick, even off a posted lineup
          if ((hrTotals[p.pid] ?? 0) < PICKS_MIN_HR) continue;
          if ((playerABs[p.pid] ?? 0) < 20) continue;
          candidates.push({ pid: p.pid, team: me.teamAbbr, oppTeam: opp.teamAbbr, oppPid: opp.probablePitcherId, oppName: opp.probablePitcher, ...(opp.probableProjected ? { oppProjected: true } : {}), venue: g.venue, projected: p.projected, order: p.order });
        }
      }
    }
    if (!candidates.length) return { picks: [], value: [], cards: null, stuff: null };   // no slate (the offseason): the same shape, empty
    const seen = new Set();
    const uniq = candidates.filter(c => seen.has(c.pid) ? false : (seen.add(c.pid), true));

    const batterIds  = uniq.map(c => c.pid);
    // Likely bulk arms behind openers ride along in the pitcher fetches so
    // they get real platoon splits and a real pitch mix, same as starters.
    const bulkPids   = Object.values(openerBulk).map(o => o.bulk?.pid).filter(Boolean);
    const pitcherIds = [...new Set([...uniq.map(c => c.oppPid), ...bulkPids])];

    const [batterSplits, pitcherSplits, batterBalls, pitchData] = await Promise.all([
      fetchPlatoonSplits(batterIds, 'hitting'),
      fetchPlatoonSplits(pitcherIds, 'pitching'),
      fetchBattedBalls(batterIds),
      fetchPitchMix(pitcherIds),
    ]);
    const pitcherMixByPid = pitchData.mix, pitcherStuffByPid = pitchData.stuff;
    const ballsByPid = {};
    for (const row of batterBalls) (ballsByPid[row.batter] ??= []).push(row);

    // League-wide platoon baselines, pooled across this build's own candidate
    // pool (same self-calibration idea as the chalk meter's "regular player"
    // threshold) — used as the shrinkage prior instead of each player's own
    // overall rate, since a guy with 5 HRs this season doesn't have enough
    // volume in HIS split to anchor against.
    //
    // First attempt pooled raw vs-L/vs-R splits regardless of each batter's
    // own handedness, which washes the real platoon effect out almost
    // completely: lefty batters do better vs RHP and worse vs LHP, righties
    // the opposite, so pooled together they nearly cancel (tested: 0.0348 vs
    // 0.0365, basically nothing to shrink toward). The actual platoon effect
    // lives in "same-handed-as-the-batter" vs "opposite-handed," not in raw
    // vs-L/vs-R — so pool it that way instead, using each player's own
    // batSide/pitchHand to classify which of their two splits is which.
    // Switch hitters always swing opposite the pitcher's hand by design, so
    // both of their splits count as "opposite-handed," never "same."
    let totalHRsame = 0, totalPAsame = 0, totalHRopp = 0, totalPAopp = 0;
    for (const pid of batterIds) {
      const s = batterSplits[pid];
      if (!s) continue;
      if (s.hand === 'L') {
        if (s.vsL) { totalHRsame += s.vsL.hr; totalPAsame += s.vsL.pa; }
        if (s.vsR) { totalHRopp  += s.vsR.hr; totalPAopp  += s.vsR.pa; }
      } else if (s.hand === 'R') {
        if (s.vsR) { totalHRsame += s.vsR.hr; totalPAsame += s.vsR.pa; }
        if (s.vsL) { totalHRopp  += s.vsL.hr; totalPAopp  += s.vsL.pa; }
      } else { // switch hitter — every PA is "opposite-handed" by design
        if (s.vsL) { totalHRopp += s.vsL.hr; totalPAopp += s.vsL.pa; }
        if (s.vsR) { totalHRopp += s.vsR.hr; totalPAopp += s.vsR.pa; }
      }
    }
    const leagueBatterRateSame = totalPAsame ? totalHRsame / totalPAsame : 0;
    const leagueBatterRateOpp  = totalPAopp  ? totalHRopp  / totalPAopp  : 0;

    let totalPHRsame = 0, totalPIPsame = 0, totalPHRopp = 0, totalPIPopp = 0;
    for (const pid of pitcherIds) {
      const s = pitcherSplits[pid];
      if (!s) continue;
      if (s.hand === 'L') {
        if (s.vsL) { totalPHRsame += s.vsL.hr; totalPIPsame += s.vsL.ip; }
        if (s.vsR) { totalPHRopp  += s.vsR.hr; totalPIPopp  += s.vsR.ip; }
      } else if (s.hand === 'R') {
        if (s.vsR) { totalPHRsame += s.vsR.hr; totalPIPsame += s.vsR.ip; }
        if (s.vsL) { totalPHRopp  += s.vsL.hr; totalPIPopp  += s.vsL.ip; }
      }
    }
    const leaguePitcherRateSame = totalPIPsame ? totalPHRsame / totalPIPsame : 0;
    const leaguePitcherRateOpp  = totalPIPopp  ? totalPHRopp  / totalPIPopp  : 0;

    const totalGames = Object.values(dailyGames).reduce((a, b) => a + b, 0);
    const totalHRs   = Object.values(dailyHRs).reduce((sum, day) => sum + Object.values(day).reduce((a, b) => a + b, 0), 0);
    const leagueHRPerGame = totalGames ? totalHRs / totalGames : 0;

    // League-wide HR per AB — the prior that a batter's own HR rate is shrunk
    // toward when his AB sample is thin (see basePower below). Summed over
    // every tracked batter so it's the true population rate, not the
    // power-skewed pick pool.
    const leagueTotalAB = Object.values(playerABs).reduce((a, b) => a + b, 0);
    const leagueTotalHR = Object.values(hrTotals).reduce((a, b) => a + b, 0);
    const leagueHRPerAB = leagueTotalAB ? leagueTotalHR / leagueTotalAB : 0.034;

    // "Proven power" floor for the Chalk board — self-calibrating like recap's
    // chalk meter: the median HR/AB among REGULARS (≥60% of the league's max AB,
    // so the pool grows with the season) × a cushion. Keys off real, sample-
    // shrunk power (blast-blend basePower) instead of a raw HR count, so it means
    // the same thing in April or August and no longer needs a Min-HR knob.
    const _maxAB = Math.max(0, ...Object.values(playerABs));
    const _regThresh = _maxAB * 0.6;
    const _regRates = Object.keys(hrTotals)
      .filter(p => hrTotals[p] >= 1 && (playerABs[p] || 0) >= _regThresh)
      .map(p => hrTotals[p] / playerABs[p]).sort((a, b) => a - b);
    const _regMedianRate = _regRates.length ? _regRates[Math.floor(_regRates.length / 2)] : leagueHRPerAB;
    const powerBaseline = _regMedianRate * POWER_FLOOR_MULT;

    // Blast calibration across this build's batted-ball pool: HR rate on blasts
    // vs non-blasts (typically ~15% vs ~3%), plus league blast% / contact rate as
    // fallbacks. A batter's Blast% becomes a blast-implied HR rate the Chalk base
    // power regresses toward, and (shrunk) powers the Value board's ranking.
    let bl_hr = 0, bl_n = 0, nb_hr = 0, nb_n = 0, lgBBE = 0, lgTracked = 0, lgBlasts = 0, lgABpool = 0;
    for (const pid of batterIds) {
      lgABpool += (playerABs[pid] ?? 0);
      for (const r of (ballsByPid[pid] ?? [])) {
        if (isNaN(parseFloat(r.launch_speed))) continue;
        lgBBE++; const hr = r.events === 'home_run' ? 1 : 0;
        if (isNaN(parseFloat(r.bat_speed))) continue;
        lgTracked++;
        if (isBlast(r)) { lgBlasts++; bl_n++; bl_hr += hr; } else { nb_n++; nb_hr += hr; }
      }
    }
    const pHRblast = bl_n ? bl_hr / bl_n : 0.15;
    const pHRnon   = nb_n ? nb_hr / nb_n : 0.025;
    const leagueBlastPct    = lgTracked ? lgBlasts / lgTracked : 0.15;
    const leagueContactRate = lgABpool ? lgBBE / lgABpool : 0.68;

    // Shrunk same-vs-other platoon ratio for any pitcher's splits against a
    // given batter hand — used for today's starter and, on opener days, the
    // likely bulk arm.
    function pitcherPlatoonVs(pInfo, bHand) {
      const effectiveSide = bHand === 'S' ? (pInfo?.hand === 'L' ? 'R' : 'L') : bHand;
      if (!pInfo || !effectiveSide) return null;
      const vsLPrior = pInfo.hand === 'L' ? leaguePitcherRateSame : leaguePitcherRateOpp;
      const vsRPrior = pInfo.hand === 'R' ? leaguePitcherRateSame : leaguePitcherRateOpp;
      const shrunkVsL = pInfo.vsL ? shrunkRate(pInfo.vsL.hr, pInfo.vsL.ip, vsLPrior, PLATOON_SHRINK_IP) : null;
      const shrunkVsR = pInfo.vsR ? shrunkRate(pInfo.vsR.hr, pInfo.vsR.ip, vsRPrior, PLATOON_SHRINK_IP) : null;
      const sameSplit  = effectiveSide === 'L' ? shrunkVsL : shrunkVsR;
      const otherSplit = effectiveSide === 'L' ? shrunkVsR : shrunkVsL;
      if (sameSplit == null || otherSplit == null || !(otherSplit > 0)) return null;
      return Math.max(PICKS_RATIO_MIN, Math.min(PICKS_RATIO_MAX, sameSplit / otherSplit));
    }
    // Batter's HR ratio facing a pitcher of hand `pHand` — his same/opposite
    // split each shrunk toward its own handedness prior, then compared. Extracted
    // so the Matchup Lab cards use the exact same math as the pick loop below.
    function batterPlatoonVs(bInfo, pHand) {
      if (!bInfo || !pHand) return null;
      const vsLPrior = bInfo.hand === 'L' ? leagueBatterRateSame : leagueBatterRateOpp;
      const vsRPrior = bInfo.hand === 'R' ? leagueBatterRateSame : leagueBatterRateOpp;
      const shrunkVsL = bInfo.vsL ? shrunkRate(bInfo.vsL.hr, bInfo.vsL.pa, vsLPrior, PLATOON_SHRINK_PA) : null;
      const shrunkVsR = bInfo.vsR ? shrunkRate(bInfo.vsR.hr, bInfo.vsR.pa, vsRPrior, PLATOON_SHRINK_PA) : null;
      const todaySplit = pHand === 'L' ? shrunkVsL : shrunkVsR;
      const otherSplit = pHand === 'L' ? shrunkVsR : shrunkVsL;
      if (todaySplit == null || otherSplit == null || !(otherSplit > 0)) return null;
      return Math.max(PICKS_RATIO_MIN, Math.min(PICKS_RATIO_MAX, todaySplit / otherSplit));
    }

    const rows = [];
    for (const c of uniq) {
      const abs = playerABs[c.pid] ?? 0, hrs = hrTotals[c.pid] ?? 0;
      // Raw HR/AB is the foundation of the pick score, but off a thin AB
      // sample it's as unreliable as the pitch profile — 4 HR in 51 AB reads
      // as an elite .078 rate that a full season rarely sustains. Shrink it
      // toward the league HR/AB prior weighted by AB, same Bayesian move as
      // the platoon splits: a 51-AB hitter gets pulled most of the way to
      // league average, a 300+-AB hitter barely moves. Keeps low-HR guys on
      // the board (per design) without letting a tiny hot streak top it.
      const rawBasePower = hrs / abs;
      const balls = ballsByPid[c.pid] ?? [];

      // Blast-blend (Chalk base power): instead of regressing the noisy actual
      // HR/AB toward the flat league mean, regress it toward this hitter's
      // blast-IMPLIED HR/AB — his Blast% run through the league blast→HR rates,
      // scaled by his contact rate. Blast% is a stable leading indicator, so a
      // guy squaring up the ball but not yet homering gets credited before the
      // HRs land; a proven slugger (big AB) barely moves off his real rate.
      const bstat = blastStats(balls);
      const blastPct = bstat.blastPct ?? leagueBlastPct;
      const contactRate = (bstat.bbe && abs) ? bstat.bbe / abs : leagueContactRate;
      const blastImpliedHRperAB = (blastPct * pHRblast + (1 - blastPct) * pHRnon) * contactRate;
      const basePower = shrunkRate(hrs, abs, blastImpliedHRperAB, BASE_POWER_SHRINK_AB);
      // Shrunk Blast% (its own Bayesian move) — the quality floor for Value.
      const blastPower = shrunkRate(bstat.blasts, bstat.tracked, leagueBlastPct, 60);
      // Blast SURPLUS = how much his contact (blast-implied HR/AB) outruns his
      // actual production (HR/AB shrunk toward league). >1 = blasting harder than
      // he's homering, so the book — pricing off HR totals — is behind him =
      // underpriced. This is what Value ranks on now, which orthogonalizes it
      // from Chalk: a slugger already cashing his blast (surplus ≤ 1) drops off
      // Value and lives on Chalk alone, killing the top-of-both-boards overlap.
      const actualHRperAB = shrunkRate(hrs, abs, leagueHRPerAB, BASE_POWER_SHRINK_AB);
      const blastSurplus = actualHRperAB > 0 ? blastImpliedHRperAB / actualHRperAB : 1;

      const recentFormRatio = computeRecentFormRatio(balls);
      const hrProfile = computeHRPitchProfile(balls);
      // The odds model's batter part (scripts/hr-odds.js): power and contact
      // quality, each his season shrunk toward last season and the league.
      const hrZb = oddsBatterZ(c.pid, hrs, abs, balls, batterDiscipline);

      const pInfo = pitcherSplits[c.oppPid] ?? null;
      const pHand = pInfo?.hand ?? null;
      const bInfo = batterSplits[c.pid] ?? null;

      // Shrink each of the batter's two splits toward the prior that matches
      // *that split's own* same/opposite-handed classification (relative to
      // his own batSide) before comparing today's relevant split against the
      // other — not toward a flat vs-L/vs-R prior, which has no real platoon
      // signal once pooled across both lefty and righty batters.
      const batterPlatoonRatio = batterPlatoonVs(bInfo, pHand);

      const bHand = bInfo?.hand ?? null;
      const pitcherPlatoonRatio = pitcherPlatoonVs(pInfo, bHand);

      const venueGames = Object.values(venueGameDays[c.venue] ?? {}).reduce((a, b) => a + b, 0);
      const venueHRs   = Object.values(venueHRsByDate[c.venue] ?? {}).reduce((a, b) => a + b, 0);
      const parkHRG    = venueGames ? venueHRs / venueGames : leagueHRPerGame;
      const parkRatio  = leagueHRPerGame ? Math.max(PICKS_RATIO_MIN, Math.min(PICKS_RATIO_MAX, parkHRG / leagueHRPerGame)) : 1;

      // Score the batter's HR-pitch profile against the arsenal the pitcher
      // actually shows HIS side, not the blended overall mix (see fetchPitchMix).
      const oppStand = batStandVs(bHand, pHand);
      const starterMix = pitcherMixVs(pitcherMixByPid[c.oppPid], oppStand);
      const synergyScore = pitchSynergyScore(hrProfile, starterMix.mix);

      rows.push({
        pid: c.pid, team: c.team, oppTeam: c.oppTeam, hrs, abs,
        oppPid: c.oppPid, oppName: c.oppName, ...(c.oppProjected ? { oppProjected: true } : {}), oppHand: pHand, venue: c.venue,
        projected: c.projected ?? false, lineupOrder: c.order ?? 0,
        bHand, basePower, rawBasePower, recentFormRatio, batterPlatoonRatio, pitcherPlatoonRatio, parkRatio,
        hrProfile, pitcherMix: starterMix.mix, pitcherMixHand: starterMix.split ? oppStand : null, synergyScore,
        blastPct: bstat.blastPct, blastBBE: bstat.tracked, blastPower,
        blastSurplus: Math.round(blastSurplus * 100) / 100,
        provenPower: basePower >= powerBaseline, // clears Chalk's relative power floor
        hrZb,
      });
    }

    // Pitch-type synergy is on its own raw 0-100ish scale, not a ratio, so
    // normalize it against the median synergy score across today's actual
    // candidate pool rather than a guessed constant — self-calibrating the
    // same way the chalk meter's "regular player" threshold is, instead of
    // assuming what a "typical" overlap looks like.
    const synergyScores = rows.map(r => r.synergyScore).filter(s => s > 0).sort((a, b) => a - b);
    const medianSynergy = synergyScores.length ? synergyScores[Math.floor(synergyScores.length / 2)] : 0;
    const avgPitcherRate = (leaguePitcherRateSame + leaguePitcherRateOpp) / 2 || 1;
    // A club's available relievers (skipping arms that worked yesterday with 25+
    // pitches), and how hittable they are for a batter from one side: each arm's
    // league platoon rate vs that side, weighted by games pitched. It depends
    // only on the pen and the batter's side, so it also ships per team (penVuln)
    // for the Matchup Lab's table, which scores bats that never reach a board.
    const penArms = (team) => (bullpensMap?.[team] ?? []).filter(rel => {
      if (!rel.lastOuting) return true;
      return !(daysSince(rel.lastOuting.date) <= 1 && (rel.lastOuting.pitches ?? 0) >= 25);
    });
    const penPlatoon = (arms, bHand) => {
      if (!arms.length) return null;
      let totalW = 0, platoonSum = 0;
      for (const rel of arms) {
        const w = rel.gamesPitched || 1;
        totalW += w;
        const effectiveSide = bHand === 'S' ? (rel.hand === 'L' ? 'R' : 'L') : bHand;
        platoonSum += ((rel.hand === effectiveSide ? leaguePitcherRateSame : leaguePitcherRateOpp) / avgPitcherRate) * w;
      }
      return Math.max(PICKS_RATIO_MIN, Math.min(PICKS_RATIO_MAX, platoonSum / totalW));
    };

    // Pitcher stuff → HR-vulnerability. Baseline is the median 4-seam velo /
    // hard-hit% across today's actual starters (deduped), self-calibrating like
    // medianSynergy — no hardcoded league constant to drift with the era.
    const med = (arr) => { const s = arr.filter(v => v != null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
    const starterStuff = [...new Map(rows.map(r => [r.oppPid, pitcherStuffByPid[r.oppPid]])).values()].filter(Boolean);
    const medVelo = med(starterStuff.filter(s => s.fbN >= STUFF_MIN_FB).map(s => s.fbVelo)) ?? 94;
    const medBarrel = med(starterStuff.filter(s => s.bbe >= STUFF_MIN_BBE).map(s => s.barrelPct)) ?? 0.075;
    // >1 = more homer-prone (slow velo / more barrels allowed), <1 = tougher.
    function pitcherStuffRatio(s) {
      if (!s) return null;
      let logit = 0, have = false;
      if (s.fbVelo != null && s.fbN >= STUFF_MIN_FB) { logit += STUFF_W_VELO * (medVelo - s.fbVelo); have = true; }
      if (s.barrelPct != null && s.bbe >= STUFF_MIN_BBE) { logit += STUFF_W_BARREL * (s.barrelPct - medBarrel); have = true; }
      return have ? Math.max(PICKS_RATIO_MIN, Math.min(PICKS_RATIO_MAX, 1 + logit)) : null;
    }

    for (const r of rows) {
      // How much to trust this batter's pitch profile at all, given how many
      // HRs it's built from. Also shipped to the client so the modal can say
      // when a pick's pitch-matchup edge was dialed back for a thin sample.
      r.synergyConfidence = Math.round(synergyConfidenceFor(r.hrs) * 100) / 100;

      const rawSynergyRatio = medianSynergy > 0
        ? Math.max(PICKS_RATIO_MIN, Math.min(PICKS_RATIO_MAX, r.synergyScore > 0 ? r.synergyScore / medianSynergy : 0.9))
        : 1;
      r.synergyRatio = regressSynergyRatio(rawSynergyRatio, r.hrs);

      // Blend starter and bullpen for the two pitcher-side components.
      // Skip fatigued arms (worked yesterday with 25+ pitches — likely unavailable).
      const bullpenArms = penArms(r.oppTeam);
      const bullpenPlatoonFactor = penPlatoon(bullpenArms, r.bHand);
      let bullpenSynergyRaw = 0;
      if (bullpenArms.length) {
        let totalW = 0, synergySum = 0;
        for (const rel of bullpenArms) {
          const w = rel.gamesPitched || 1;
          totalW += w;
          synergySum += pitchSynergyScore(r.hrProfile, rel.pitchMix) * w;
        }
        bullpenSynergyRaw = synergySum / totalW;
      }
      r.bullpenPlatoonFactor = bullpenPlatoonFactor;
      const rawBullpenSynergyRatio = medianSynergy > 0 && bullpenSynergyRaw > 0
        ? Math.max(PICKS_RATIO_MIN, Math.min(PICKS_RATIO_MAX, bullpenSynergyRaw / medianSynergy))
        : (bullpenSynergyRaw === 0 ? 0.9 : 1);
      r.bullpenSynergyRatio = regressSynergyRatio(rawBullpenSynergyRatio, r.hrs);

      // Blended pitcher signal, weighted by how deep this starter usually
      // goes (avg IP per start) rather than a flat league split — Misiorowski
      // averaging 7 IP means his pen barely matters; a 4.5-IP starter's pen
      // is nearly half the matchup.
      const startStat = r.oppPid ? pitcherSeasonStats[r.oppPid] : null;
      const startAvgIP = startStat?.avgStartIP ?? null;
      r.starterAvgIP = startAvgIP != null ? Math.round(startAvgIP * 10) / 10 : null;

      // Opener day: the announced "starter" covers an inning or two, a likely
      // bulk arm covers the middle, and the pen closes it out — a confirmed
      // opener escapes the normal 45% starter-share floor, and the bulk arm
      // (invisible to both the starter matchup AND the bullpen scan) gets his
      // own slice of the platoon/synergy blend.
      const ob = openerBulk[r.oppTeam];
      const bulk = ob?.bulk ?? null;
      r.openerLikely = !!ob?.openerLikely;

      let sW = starterShareFor(startStat);
      if (r.openerLikely && ob.openerIP) sW = ob.openerIP / 9;                        // an announced plan (pitching override)
      else if (r.openerLikely && startAvgIP != null) sW = Math.max(0.12, Math.min(0.35, startAvgIP / 9));
      let bulkW = 0, bulkPlatoon = null, bulkSynergyRatio = null;
      if (r.openerLikely && bulk) {
        bulkW = Math.min(bulk.ipPerApp / 9, (1 - sW) * 0.8);
        bulkPlatoon = pitcherPlatoonVs(pitcherSplits[bulk.pid], r.bHand);
        if (bulkPlatoon == null && bulk.hand && r.bHand) {
          // No real splits fetched — fall back to the league-prior hand
          // effect, same treatment as a pen arm.
          const effSide = r.bHand === 'S' ? (bulk.hand === 'L' ? 'R' : 'L') : r.bHand;
          bulkPlatoon = Math.max(PICKS_RATIO_MIN, Math.min(PICKS_RATIO_MAX,
            (bulk.hand === effSide ? leaguePitcherRateSame : leaguePitcherRateOpp) / avgPitcherRate));
        }
        const bulkMix = pitcherMixVs(pitcherMixByPid[bulk.pid], batStandVs(r.bHand, bulk.hand));
        const bulkSynergyRaw = pitchSynergyScore(r.hrProfile, bulkMix.mix);
        const rawBulkSynergyRatio = medianSynergy > 0 && bulkSynergyRaw > 0
          ? Math.max(PICKS_RATIO_MIN, Math.min(PICKS_RATIO_MAX, bulkSynergyRaw / medianSynergy))
          : (bulkSynergyRaw === 0 ? 0.9 : 1);
        bulkSynergyRatio = regressSynergyRatio(rawBulkSynergyRatio, r.hrs);
        r.bulkPid = bulk.pid; r.bulkName = bulk.name; r.bulkHand = bulk.hand;
        r.bulkIPPerApp = bulk.ipPerApp; r.bulkRestDays = bulk.restDays;
        r.bulkMix = bulkMix.mix; r.bulkMixHand = bulkMix.split ? batStandVs(r.bHand, bulk.hand) : null;
      }
      const penW = 1 - sW - bulkW;
      // 3dp, not 2: the Matchup tool reproduces the board's matchupFactor from
      // this weight, and 2dp left a 0.1% disagreement between the two tools.
      r.starterShare = Math.round(sW * 1000) / 1000;
      r.bulkShare    = bulkW ? Math.round(bulkW * 100) / 100 : null;

      // Weighted average over whichever components actually have data,
      // renormalized so missing pieces don't drag the blend toward nothing.
      const wavg = parts => {
        const have = parts.filter(([, v]) => v != null);
        const tw = have.reduce((a, [w]) => a + w, 0);
        return tw > 0 ? have.reduce((a, [w, v]) => a + w * v, 0) / tw : null;
      };
      const effectivePitcherPlatoon = wavg([
        [sW, r.pitcherPlatoonRatio], [bulkW, bulkPlatoon], [penW, bullpenPlatoonFactor],
      ]);
      // Pitch-mix SYNERGY is no longer scored. A leak-free walk-forward (Aug 2026,
      // ~1,700 HR out-of-sample) showed it adds nothing to HR prediction beyond base
      // power in ANY form — type-share, barrel, xSLG, HR-rate, one- or two-sided, or
      // within-hitter relative (residual-corr ≈ 0.00). The raw "great matchup homers
      // more" signal is almost entirely base power (a masher mashes every pitch), not
      // the pitch overlap. We still compute + ship synergyScore/synergyRatio so the
      // modal can SHOW the pitch overlap as info, but it no longer moves the score.

      // Pitcher stuff (velo + hard-hit%) is the pitcher's overall HR-vulnerability
      // LEVEL — the platoon ratios only carry his L/R skew, so this is genuinely
      // new signal. Applied over the starter's share of the game; the pen/bulk
      // portion stays neutral (we don't fetch their velo yet), so a flamethrower
      // starter only protects his own innings.
      const starterStuffRatio = pitcherStuffRatio(pitcherStuffByPid[r.oppPid]);
      const effectiveStuff = starterStuffRatio != null ? sW * starterStuffRatio + (1 - sW) * 1 : null;
      r.pitcherStuffRatio = starterStuffRatio != null ? Math.round(starterStuffRatio * 1000) / 1000 : null;
      const pstuff = pitcherStuffByPid[r.oppPid];
      r.pitcherFbVelo = pstuff?.fbVelo != null && pstuff.fbN >= STUFF_MIN_FB ? Math.round(pstuff.fbVelo * 10) / 10 : null;
      r.pitcherHardPct = pstuff?.hardPct != null && pstuff.bbe >= STUFF_MIN_BBE ? Math.round(pstuff.hardPct * 1000) / 10 : null;
      r.pitcherBarrelPct = pstuff?.barrelPct != null && pstuff.bbe >= STUFF_MIN_BBE ? Math.round(pstuff.barrelPct * 1000) / 10 : null;
      // P(HR today) — the calibrated odds (scripts/hr-odds.js). A separate layer:
      // it reads batter power, contact quality, the starter's barrels per batter
      // faced, his slot and the park, and none of the matchup factors above.
      const hrZp = oddsPitcherZ(r.oppPid, pstuff, pitcherSeasonStats);
      r.pHR = Math.round(hrProb(r.hrZb, hrZp, r.lineupOrder, r.venue, ODDS, gameZByVenue[r.venue] ?? 0) * 10000) / 10000;
      r._parts = { power: r.hrZb, pitcher: hrZp, weather: gameZByVenue[r.venue] ?? 0,
                   park: ODDS.park * Math.log(ODDS.parkTable[r.venue] ?? 1),
                   slot: ODDS.slot[r.lineupOrder >= 1 && r.lineupOrder <= 9 ? r.lineupOrder : 5] ?? 0 };
      delete r.hrZb;

      // Lineup-position PA multiplier — extra plate appearances up top mean more
      // single-game HR chances. Neutral (1.0) when the slot is unknown (projected).
      const paFactor = lineupPAFactor(r.lineupOrder);
      r.lineupPAFactor = Math.round(paFactor * 1000) / 1000;

      // Game-time weather (air density + wind), a multiplier next to the park
      // factor. 1.0 for roofed parks and when no forecast is available.
      // Weather is now hand-aware: carry (air density, hand-neutral) × the wind
      // along THIS batter's pull gap. Switch hitters take the side they'll bat
      // from vs this pitcher. So wind out to LF lifts righties, out to RF lefties.
      const wx = weatherByVenue[r.venue];
      if (wx && typeof wx === 'object') {
        const effHand = r.bHand === 'S' ? (r.oppHand === 'L' ? 'R' : 'L') : r.bHand;
        const windPull = effHand === 'L' ? wx.windForL : effHand === 'R' ? wx.windForR : (wx.windForL + wx.windForR) / 2;
        r.weatherRatio = Math.round(Math.max(WX_CLAMP[0], Math.min(WX_CLAMP[1], wx.carry * (1 + WX_WIND_PER_MPH * windPull))) * 1000) / 1000;
      } else r.weatherRatio = 1;

      const factors = [r.recentFormRatio, r.batterPlatoonRatio, effectivePitcherPlatoon, effectiveStuff, paFactor, r.parkRatio, r.weatherRatio]
        .filter(f => f != null);
      const contactKnown = r.recentFormRatio != null;
      r.matchupFactor = factors.reduce((a, b) => a * b, contactKnown ? 1 : 0.95);
      r.pickScore = r.basePower * r.matchupFactor * 100;

      // Value score: identical matchup, but power comes from (shrunk) Blast%
      // instead of HR/AB — the leading-indicator lens. Recent form is amplified
      // for a "hot bat" display cue only; it isn't in the score.
      const recentAmp = r.recentFormRatio != null
        ? Math.max(0.5, Math.min(1.7, 1 + (r.recentFormRatio - 1) * VALUE_CONTACT_GAIN))
        : 0.9;
      r.recentFormAmplified = Math.round(recentAmp * 100) / 100;
      // Blast quality × matchup, weighted by surplus so the ranking rewards guys
      // whose contact is running ahead of their HR total (the underpriced ones)
      // and demotes those already cashing it. Surplus clamped so a divide-by-thin
      // actual rate can't run away with the board.
      const surplusW = Math.max(0.5, Math.min(2.5, r.blastSurplus ?? 1));
      r.valueScore = (r.blastPower ?? 0) * r.matchupFactor * 100 * surplusW;
    }

    // Value board: only the underpriced slice (blast implies meaningfully more
    // than he's produced), re-ranked by that surplus-weighted blast score. A
    // slugger already homering at his blast rate falls below the surplus gate and
    // stays on Chalk — so Value and Chalk no longer surface the same names.
    // Why each price is what it is: the odds' parts as multipliers on the odds
    // against today's average starter (the log-odds slope included), so
    // Power × Pitcher × Park × Weather × Slot reads the way the price moves.
    {
      const mean = (k) => rows.reduce((a, r) => a + (r._parts?.[k] ?? 0), 0) / Math.max(1, rows.length);
      const avg = Object.fromEntries(['power', 'pitcher', 'park', 'weather', 'slot'].map(k => [k, mean(k)]));
      for (const r of rows) if (r._parts) {
        r.why = Object.fromEntries(Object.entries(r._parts).map(([k, v]) => [k, Math.round(Math.exp(ODDS.platt.b * (v - avg[k])) * 100) / 100]));
        delete r._parts;
      }
    }
    // Value: Bueno's screen (BUENO_*), ranked by fair price. The vuln read is the
    // score's blend: the starter's platoon split over his share, the pen's over the rest.
    {
      const pct = (key) => {
        const vals = rows.map(key).map(v => v ?? 1).sort((a, b) => a - b);
        return (r) => { const v = key(r) ?? 1; let lo = 0, hi = vals.length; while (lo < hi) { const m = (lo + hi) >> 1; if (vals[m] < v) lo = m + 1; else hi = m; } return vals.length ? (lo + 1) / vals.length : 0; };
      };
      const vuln = (r) => r.pitcherPlatoonRatio == null && r.bullpenPlatoonFactor == null ? null
        : (r.starterShare ?? 1) * (r.pitcherPlatoonRatio ?? 1) + (1 - (r.starterShare ?? 1)) * (r.bullpenPlatoonFactor ?? 1);
      const pPlat = pct(r => r.batterPlatoonRatio), pVuln = pct(vuln), pForm = pct(r => r.recentFormRatio);
      for (const r of rows) {
        r.green = { platoon: Math.round(pPlat(r) * 100) / 100, vuln: Math.round(pVuln(r) * 100) / 100, recent: Math.round(pForm(r) * 100) / 100 };
        r.bueno = isBueno(r);
      }
    }
    const value = rows.filter(r => r.bueno).sort((a, b) => (b.pHR ?? 0) - (a.pHR ?? 0)).slice(0, BUENO_LIMIT);

    rows.sort((a, b) => (b.pHR ?? 0) - (a.pHR ?? 0));
    // ── Matchup Lab cards ────────────────────────────────────────────────
    // Ship per-entity components (a batter card × a pitcher card) so the client
    // can reproduce this exact breakdown for ANY batter vs ANY pitcher — the
    // matchup factor is separable, so we ship each side's finished pieces and the
    // client just multiplies. Isolated in try/catch: nothing here may break
    // picks / value / data.json. Cards use league-wide baselines (stuff medians,
    // synergy median) instead of the day's tiny pool, so they're stable slate-to-slate.
    let cards = null;
    try {
      const cardBatterIds = Object.keys(playerABs).filter(pid => (playerABs[pid] ?? 0) >= MATCHUP_MIN_AB);
      const lb = await fetch(`${MLB}/stats?stats=season&group=pitching&season=${SEASON_YEAR}&sportId=1&gameType=R&limit=3000&playerPool=all`).then(r => r.json()).catch(() => null);
      const pMeta = {};
      for (const sp of (lb?.stats?.[0]?.splits ?? [])) {
        const pid = sp.player?.id ? String(sp.player.id) : null;
        if (!pid) continue;
        const st = sp.stat ?? {};
        const gs = st.gamesStarted ?? 0, gp = st.gamesPitched ?? 0, sv = st.saves ?? 0;
        const ipRaw = parseFloat(st.inningsPitched || 0);
        // Inclusive: any real pitcher who's thrown (a start, or 2+ relief outings),
        // so fresh call-ups / spot starters / surprise bullpen arms are searchable —
        // the ones you didn't plan for. Exclude ONLY position players who mopped up:
        // a real AB total with no starts and trivial innings. Keyed on pitching
        // workload, not AB alone, so genuine two-way pitchers (Ohtani hits AND makes
        // real starts) stay in. Thin samples shrink toward a neutral matchup anyway.
        if (!(gs >= 1 || gp >= 2)) continue;
        if ((playerABs[pid] ?? 0) >= 50 && gs === 0 && ipRaw < 10) continue;
        const role = (gs >= 5 || (gs >= 1 && gs >= gp - gs)) ? 'SP' : (sv >= 5 ? 'CL' : 'RP');
        pMeta[pid] = { name: sp.player.fullName, team: sp.team?.abbreviation ?? playerTeams[pid] ?? '', role, ip: Math.round(ipRaw) };
      }
      const cardPitcherIds = Object.keys(pMeta);
      const [cBat, cPit, cBalls, cPitch] = await Promise.all([
        fetchPlatoonSplits(cardBatterIds, 'hitting'),
        fetchPlatoonSplits(cardPitcherIds, 'pitching'),
        fetchBattedBalls(cardBatterIds),
        fetchPitchMix(cardPitcherIds),
      ]);
      const cMix = cPitch.mix, cStuff = cPitch.stuff;
      const cBallsByPid = {};
      for (const row of cBalls) (cBallsByPid[row.batter] ??= []).push(row);
      // League-wide stuff medians — a stable baseline, not today's ~15-starter pool.
      const cStuffArr = Object.values(cStuff).filter(Boolean);
      const cMedVelo = med(cStuffArr.filter(s => s.fbN >= STUFF_MIN_FB).map(s => s.fbVelo)) ?? 94;
      const cMedBarrel = med(cStuffArr.filter(s => s.bbe >= STUFF_MIN_BBE).map(s => s.barrelPct)) ?? 0.075;
      const cardStuff = s => {
        if (!s) return null;
        let logit = 0, have = false;
        if (s.fbVelo != null && s.fbN >= STUFF_MIN_FB) { logit += STUFF_W_VELO * (cMedVelo - s.fbVelo); have = true; }
        if (s.barrelPct != null && s.bbe >= STUFF_MIN_BBE) { logit += STUFF_W_BARREL * (s.barrelPct - cMedBarrel); have = true; }
        return have ? Math.max(PICKS_RATIO_MIN, Math.min(PICKS_RATIO_MAX, 1 + logit)) : null;
      };
      const r3 = x => x == null ? null : Math.round(x * 1000) / 1000;
      const batters = [];
      for (const pid of cardBatterIds) {
        const abs = playerABs[pid] ?? 0, hrs = hrTotals[pid] ?? 0;
        const balls = cBallsByPid[pid] ?? [];
        const bstat = blastStats(balls);
        const blastPct = bstat.blastPct ?? leagueBlastPct;
        const contactRate = (bstat.bbe && abs) ? bstat.bbe / abs : leagueContactRate;
        const blastImplied = (blastPct * pHRblast + (1 - blastPct) * pHRnon) * contactRate;
        const basePower = shrunkRate(hrs, abs, blastImplied, BASE_POWER_SHRINK_AB);
        const blastPower = shrunkRate(bstat.blasts, bstat.tracked, leagueBlastPct, 60);
        const actualHRperAB = shrunkRate(hrs, abs, leagueHRPerAB, BASE_POWER_SHRINK_AB);
        const bInfo = cBat[pid] ?? null;
        batters.push({
          pid, name: playerNames[pid] || pid, team: playerTeams[pid] || '', hand: bInfo?.hand ?? null, hrs, abs,
          basePower: r3(basePower), blastPct: bstat.blastPct != null ? Math.round(bstat.blastPct * 1000) / 1000 : null,
          blastPower: r3(blastPower), blastSurplus: actualHRperAB > 0 ? Math.round(blastImplied / actualHRperAB * 100) / 100 : 1,
          provenPower: basePower >= powerBaseline, form: r3(computeRecentFormRatio(balls)),
          hrZ: Math.round(oddsBatterZ(pid, hrs, abs, balls, batterDiscipline) * 10000) / 10000,
          platoonVsL: r3(batterPlatoonVs(bInfo, 'L')), platoonVsR: r3(batterPlatoonVs(bInfo, 'R')),
          hrProfile: computeHRPitchProfile(balls),
        });
      }
      const pitchers = [];
      for (const pid of cardPitcherIds) {
        const pInfo = cPit[pid] ?? null, st = cStuff[pid];
        pitchers.push({
          pid, name: pMeta[pid].name, team: pMeta[pid].team, role: pMeta[pid].role, ip: pMeta[pid].ip,
          hand: pInfo?.hand ?? null,
          stuffRatio: r3(cardStuff(st)),
          fbVelo: st?.fbVelo != null && st.fbN >= STUFF_MIN_FB ? Math.round(st.fbVelo * 10) / 10 : null,
          hardPct: st?.hardPct != null && st.bbe >= STUFF_MIN_BBE ? Math.round(st.hardPct * 1000) / 10 : null,
          barrelPct: st?.barrelPct != null && st.bbe >= STUFF_MIN_BBE ? Math.round(st.barrelPct * 1000) / 10 : null,
          platoonVsL: r3(pitcherPlatoonVs(pInfo, 'L')), platoonVsR: r3(pitcherPlatoonVs(pInfo, 'R')),
          mix: cMix[pid] ?? null,
          hrZ: Math.round(oddsPitcherZ(pid, st, pitcherSeasonStats) * 10000) / 10000,
        });
      }
      // Stable synergy baseline: median overlap across all card pairs (batter HR
      // profile × pitcher overall mix), so the client normalizes synergy the same
      // way picks do — against a league-wide median instead of the day's pool.
      const synScores = [];
      for (const b of batters) { if (!b.hrProfile?.length) continue;
        for (const p of pitchers) { const mix = p.mix?.all ?? (Array.isArray(p.mix) ? p.mix : null);
          if (!mix) continue; const s = pitchSynergyScore(b.hrProfile, mix); if (s > 0) synScores.push(s); } }
      synScores.sort((a, b) => a - b);
      const synergyBaseline = synScores.length ? synScores[Math.floor(synScores.length / 2)] : 0;
      const parkFactors = {};
      for (const v of Object.keys(venueGameDays)) {
        const g = Object.values(venueGameDays[v] ?? {}).reduce((a, b) => a + b, 0);
        const h = Object.values(venueHRsByDate[v] ?? {}).reduce((a, b) => a + b, 0);
        if (g >= 10 && leagueHRPerGame) parkFactors[v] = Math.round(Math.max(PICKS_RATIO_MIN, Math.min(PICKS_RATIO_MAX, (h / g) / leagueHRPerGame)) * 1000) / 1000;
      }
      const shipped = rows.filter(r => Math.round(r.pickScore * 10) / 10 >= PICKS_MIN_SCORE);
      const top = shipped[0] ?? null;
      cards = {
        generatedAt: new Date().toISOString(), ratioClamp: [PICKS_RATIO_MIN, PICKS_RATIO_MAX],
        synergyBaseline: Math.round(synergyBaseline * 1000) / 1000, synergyHrFull: SYNERGY_HR_FULL,
        valueContactGain: VALUE_CONTACT_GAIN, parkFactors, lineupPA: LINEUP_PA_FACTOR,
        hrOdds: { ...ODDS, gameZ: gameZByVenue },   // the odds model's constants: the page adds slot, park and the game's part to a batter's and a starter's hrZ
        default: top ? { batterPid: top.pid, pitcherPid: top.oppPid, venue: top.venue } : null,
        batters, pitchers,
      };
      console.log(`  Matchup cards: ${batters.length} batters × ${pitchers.length} pitchers`);
    } catch (e) { console.warn('  Matchup cards skipped:', e.message); cards = null; }

    // Gate on the *rounded* score so a pick that displays "9.0" (toFixed(1)) always
    // ships — the UI shows one decimal, so a raw 8.95–8.99 read as 9.0 shouldn't be cut.
    // Stuff coverage on the day's probable starters — how many got a real
    // Savant pitch-mix. main() guards on this: if it's 0 of a full slate the
    // pitch-mix feed failed, and the Stuff factor is neutral-for-everyone
    // (silently sinking every score under the Chalk floor).
    const starterPids = [...new Set(uniq.map(c => c.oppPid).filter(Boolean))];
    const stuff = { ok: starterPids.filter(pid => pitcherStuffByPid[pid]).length, total: starterPids.length };
    // Each club's best-scoring bat, floor or not — the schedule shows a top
    // pick for EVERY game, and the Chalk floor leaves half the slate uncovered.
    // Kept per opposing starter: in a doubleheader a club's bats were scored
    // against one game's starter, and only that game should show them.
    const topByTeam = {};
    for (const r of rows) {
      const l = topByTeam[r.team] ??= [];
      if (!l.some(t => t.oppPid === r.oppPid)) l.push({ pid: r.pid, team: r.team, oppPid: r.oppPid ?? null, score: Math.round(r.pickScore * 10) / 10, pHR: r.pHR ?? null });
    }
    const board = rows.filter(r => r.pHR > 0);   // rows are in fair-price order
    const penVuln = {};
    for (const team of Object.keys(bullpensMap || {})) {
      const arms = penArms(team);
      if (arms.length) penVuln[team] = { L: penPlatoon(arms, 'L'), R: penPlatoon(arms, 'R'), S: penPlatoon(arms, 'S') };
    }
    return { picks: board, value, cards, stuff, topByTeam, penVuln, slate: rows };
  } catch (e) { return { picks: [], value: [] }; }
}

// ── Prospects: fresh debuts who've gone deep, plus a "just called up" watchlist ──
// "Debut Bombs" = rookies (debuted this season) who've already homered, with
// which exact game the HR came in (their AB log this season *is* their whole
// MLB career so far). "Just Called Up" = recent AAA/AA selections who haven't
// debuted yet or have 0 HR so far — catches a hot prospect's callup before
// he's already all over ESPN for going deep in his first game.
const PROSPECT_LOOKBACK_DAYS = 14;
const PROSPECT_MAX_AB_PER_HR = 35; // minors power cutoff — a callup slower than this has no business on a homer watch
const PROSPECT_CENSOR_GAMES  = 5;  // team game-days a watched callup can miss before we treat him as sent down / not getting ABs and stop tracking him (a send-down before he homers can't be counted)
const PROSPECT_WASHOUT_EXPECTED_HR = 2; // drop a still-homerless watch guy once his minors pace already "owed" this many HR off his MLB ABs — the power isn't translating, he's had his look (e.g. a 0-HR bat 123 AB into the season)
const MINOR_SPORT_IDS = { aaa: 11, aa: 12 };
const SEASON_YEAR = SEASON_START.slice(0, 4);

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function fetchPeopleInfo(ids) {
  const info = {};
  for (const group of chunk([...new Set(ids)], 100)) {
    if (!group.length) continue;
    try {
      const res = await fetch(`${MLB}/people?personIds=${group.join(',')}`).then(r => r.json());
      for (const p of res.people ?? []) {
        info[String(p.id)] = {
          fullName: p.fullName,
          debutDate: p.mlbDebutDate ?? null,
          positionCode: p.primaryPosition?.code ?? '',
          birthDate: p.birthDate ?? null,          // "YYYY-MM-DD"
          birthCity: p.birthCity ?? null,
          birthState: p.birthStateProvince ?? null,
          birthCountry: p.birthCountry ?? null,
        };
      }
    } catch (e) {}
  }
  return info;
}

// "City, State" for US-born players (Baltimore, MD), "City, Country" otherwise
// (Valencia, Venezuela) — a US state is more meaningful than a bare "USA".
function birthPlaceOf(info) {
  if (!info?.birthCity) return null;
  const isUS = /^(USA|US|United States)$/i.test(info.birthCountry || '');
  const region = (isUS && info.birthState) ? info.birthState : info.birthCountry;
  return [info.birthCity, region].filter(Boolean).join(', ') || null;
}
// Birthday tool — simple and silly: which of this season's hitters is celebrating
// a birthday today (ET). Matches month-day, computes the age he's turning.
async function computeBirthdays() {
  const ids = Object.keys(playerNames);
  if (!ids.length) return [];
  const info = await fetchPeopleInfo(ids);
  const [ty, tm, td] = todayET().split('-');
  const out = [];
  for (const pid of ids) {
    if (info[pid]?.positionCode === '1') continue;          // pitcher who batted — this is a hitters' app
    const bd = info[pid]?.birthDate;
    if (!bd) continue;
    const [by, bm, bday] = bd.split('-');
    if (bm !== tm || bday !== td) continue;                 // not today
    out.push({
      pid, name: playerNames[pid], team: playerTeams[pid] || '',
      birthDate: bd, age: (+ty) - (+by),                     // the age he turns today
      hrs: hrTotals[pid] || 0,
      birthPlace: birthPlaceOf(info[pid]),
    });
  }
  // Most notable first (season HR), then name.
  out.sort((a, b) => b.hrs - a.hrs || a.name.localeCompare(b.name));
  return out;
}

// ── CAREER HR MILESTONES ───────────────────────────────────────────────
// "Milestone watch": who's closing in on a round-number career HR total (100,
// 200, 300, …). Round hundreds only — the 50s aren't a real milestone. Also
// celebrates anyone who crossed a hundred *this* season. Regular-season career
// HR, batched from the people endpoint (one aggregated split per player).
const MILESTONE_STEP   = 100;   // only the round hundreds count as a milestone
const MILESTONE_WINDOW = 3;     // "in the hunt" = this many or fewer from the next hundred
const MILESTONE_MIN_AB = 10;    // must be an actual current hitter, not a spot pitcher

async function fetchCareerHR(ids) {
  const out = {};
  for (const group of chunk([...new Set(ids)], 120)) {
    if (!group.length) continue;
    try {
      const res = await fetch(`${MLB}/people?personIds=${group.join(',')}&hydrate=stats(group=[hitting],type=[career])`).then(r => r.json());
      for (const p of res.people ?? []) {
        const sp = p.stats?.[0]?.splits ?? [];
        const hr = sp.length ? (sp[0].stat?.homeRuns ?? null) : null;
        if (hr != null) out[String(p.id)] = hr;
      }
    } catch (e) {}
  }
  return out;
}

async function computeMilestones() {
  const ids = Object.keys(playerTeams).filter(pid => (playerABs[pid] ?? 0) >= MILESTONE_MIN_AB);
  if (!ids.length) return [];
  const career = await fetchCareerHR(ids);
  const out = [];
  for (const pid of ids) {
    const total = career[pid];
    if (total == null || total < 1) continue;
    const seasonHrs   = hrTotals[pid] || 0;
    const games       = playerGames[pid] || 0;
    const startCareer = total - seasonHrs;                       // career HR entering this season
    const next        = (Math.floor(total / MILESTONE_STEP) + 1) * MILESTONE_STEP;
    const away        = next - total;
    // Highest hundred crossed *this* season (0 if none) → the celebration flag.
    let reached = 0;
    for (let m = MILESTONE_STEP; m <= total; m += MILESTONE_STEP) if (startCareer < m) reached = m;
    if (reached === 0 && away > MILESTONE_WINDOW) continue;       // not close, and didn't just cross
    out.push({ pid, name: playerNames[pid] || pid, team: playerTeams[pid] || '',
               career: total, next, away, seasonHrs, games, reached });
  }
  // Celebrations up top (biggest milestone first), then the closest chasers.
  out.sort((a, b) => (b.reached - a.reached) || (a.away - b.away) || (b.career - a.career));
  return out.slice(0, 60);
}

// ── STOLEN BASES ───────────────────────────────────────────────────────
// A daily "steal environment" board: today's likely base-stealers ranked
// against the battery they'll actually face. Backtested (n=493 attempts +
// season leaderboards): attempts are driven by the runner (speed, lead, his own
// rate) and pitcher HANDEDNESS (LHP suppress ~26%); success is driven by the
// CATCHER (pop/arm → CS rate), not raw runner speed or pitcher tempo. So the
// model is two-stage: P(attempt) from the runner + pitcher hand, P(success)
// from a runner-vs-catcher log5. Data is three small Savant leaderboards.
const STEAL_RUN_VALUE = 0.175;   // linear-weight value of a stolen base
const STEAL_CS_COST   = 0.42;    // linear-weight cost of a caught stealing
const LEAGUE_SB_SUCC  = 0.795;   // league SB success rate (backtest, attempt-weighted)
const LEAGUE_CS_RATE  = 0.205;
const STEAL_SUCC_SHRINK = 8;     // pseudo-attempts pulling a runner's success toward league
const STEAL_CS_SHRINK   = 15;    // pseudo-attempts pulling a catcher's CS rate toward league
const STEAL_HAND_MULT = { L: 0.814, R: 1.096 }; // LHP suppress attempts, RHP invite them (backtest)
const STEAL_MIN_ATT   = 2;       // must have actually run this year to make the board
const STEAL_MIN_SCORE = 3;       // expected successful steals per 100 opps — floors out the "average runner, average spot" cluster
const STEAL_LIMIT     = 25;

// Log5 (Bill James matchup odds): combine two rates against a shared baseline.
function log5(a, b, base) {
  const num = (a * b) / base, den = num + ((1 - a) * (1 - b)) / (1 - base);
  return den ? num / den : a;
}

// ── Ks / Walks history ──────────────────────────────────────────────────
// Reconstructs what each tool's board WOULD have said on every past slate, then
// grades it against what those starters actually did. Unlike the other Results
// tabs (which can only log forward from the day they shipped), this one is
// backfilled to opening day — the board is a pure function of season-to-date
// rates, so it can be replayed. Strictly walk-forward: every rate feeding a
// given date is accumulated from games BEFORE it, so a start never helps rank
// itself.
//
// The formula is a deliberate mirror of renderPitcherProp() in mlb/index.html —
// same log5 blend, same K0 regression, same batters-faced-per-start projection.
// If that changes, change this too or the tracker stops grading the live board.
const KBB_K0        = { k: 70, bb: 120 }; // regression pseudo-batters (K% stabilizes faster than BB%)
const KBB_TOP       = 8;    // board depth graded per slate — the actionable slice
const KBB_MIN_BF    = 40;   // ~2 starts of prior work before a pitcher is rankable
const KBB_MIN_TM_PA = 200;  // opponent needs a real offensive sample too
const KBB_WARMUP_PA = 3000; // ~2 weeks — before this, league rates are noise
const KBB_DAYS      = 120;  // day-level detail retained (season totals span all of it)
// The two half-numbers straddling a pitcher's projection, as the whole number he
// needs to clear each. A 9.2 projection gets Over 8.5 and Over 9.5; a 2.4 gets
// Over 1.5 and Over 2.5.
//
// This replaced a fixed pair per market (5.5/6.5 for K, 1.5/2.5 for BB). Fixed
// lines are fine where projections cluster, but strikeout projections run 2.2 to
// 10.9, so an elite arm at 9.2 was quoted -886 on Over 5.5 and a soft one at 3.5
// was +1388 on Over 6.5 — prices nobody can bet and no book would hang. Books
// move the line to the pitcher; so do we. For the common cases this reproduces
// the old fixed pairs exactly (6.4 -> 5.5/6.5, 2.4 -> 1.5/2.5), so nothing is
// lost in the middle of the distribution.
const kbbNeeds = proj => { const n = Math.max(1, Math.floor(proj)); return [n, n + 1]; };
const KBB_TIERS = ['low', 'high'];
// Walks projections are capped here: above ~2.4 a pitcher does not walk more,
// however wild his rate looks. Measured on a full-season replay of every
// starter (research/mlb_kbb_replay.py, 3,899 starts): the walk-forward slope of
// actual walks on projection above 2.7 was 0 in every month, and the cap that
// minimised log loss on the months before was 2.3-2.4 every month. Uncapped,
// arms projected 2.7+ priced Over 1.5 at -361 and hit like -212; capped, -224.
// Extreme walk rates regress, and a wild arm gets pulled. The board still SORTS
// by the raw projection — the cap changes the price, not who is on top.
// Strikeouts are calibrated at every rung and are not capped.
const KBB_BB_CAP = 2.4;
// How many of the board's top arms (by raw projection, the board's order) get
// their Over 1.5 record kept by rank.
const KBB_RANK_DEPTH = 8;
const kbbHit        = (act, need) => act >= need;   // "Over need-0.5"
// Books only post half numbers, so a push is impossible by construction. An
// earlier version graded `act > proj`, which made a 2.1 projection need 3 — an
// arm we expected to walk 2 was scored a miss for walking 2 — and called an
// exact 2.0 a push. Both were wrong.
// P(X >= n) for a Poisson with mean mu — the chance he clears his own line.
// Deliberately parameter-free: a fitted shrink beat plain Poisson on strikeouts
// out of sample but lost on walks, and picking per-market after seeing which is
// how you overfit 480 rows. Walks come out well calibrated raw (predicted 59.2%
// vs 59.2% actual OOS); strikeouts run optimistic, and the Results tab reports
// that rather than hiding it behind a tuned constant.
function poissonAtLeast(mu, n) {
  if (!(mu > 0)) return n <= 0 ? 1 : 0;
  if (n <= 0) return 1;
  let term = Math.exp(-mu), cdf = term;          // P(X = 0)
  for (let i = 1; i <= n - 1; i++) { term = term * mu / i; cdf += term; }
  return Math.min(1, Math.max(0, 1 - cdf));      // 1 - P(X <= n-1)
}
// `scorable` is main()'s slate-complete predicate. Without it the current date
// gets graded off whichever games happen to be Final mid-slate, so the newest row
// shows a half board of four arms. The replay is rebuilt from scratch each build,
// so the day appears in full the moment its last game ends.
function computeKbbHistory(scorable = () => true) {
  const dates = Object.keys(dailyStarts).sort();
  const pit = {};                 // pid -> { k, bb, bf, ip, gs } through yesterday
  const tm  = {};                 // teamAbbr -> { k, bb, pa } through yesterday
  let lgK = 0, lgBB = 0, lgPA = 0;
  const out = { k: [], bb: [] };
  const rankO15 = [];             // walks Over 1.5 by board rank, every graded slate

  for (const date of dates) {
    const starts = dailyStarts[date] ?? [];
    if (lgPA >= KBB_WARMUP_PA && scorable(date)) {
      for (const kind of ['k', 'bb']) {
        const isK = kind === 'k', K0 = KBB_K0[kind];
        const lg = (isK ? lgK : lgBB) / lgPA;
        const rows = [];
        for (const s of starts) {
          const ps = pit[s.pid], to = tm[s.opp];
          if (!ps || ps.bf < KBB_MIN_BF || !to || to.pa < KBB_MIN_TM_PA) continue;
          const cnt = isK ? ps.k : ps.bb;
          const pRate = (cnt + K0 * lg) / (ps.bf + K0);        // shrunk toward league
          const tRate = (isK ? to.k : to.bb) / to.pa;
          const exp = log5(pRate, tRate, lg);
          const projBF = ps.gs ? ps.bf / ps.gs : null;   // avg batters faced per start
          const rawProj = projBF != null ? exp * projBF : null;
          const proj = rawProj != null && !isK ? Math.min(rawProj, KBB_BB_CAP) : rawProj;
          rows.push({ s, raw: cnt / ps.bf, tRate, exp, proj, rawProj });
        }
        // A slate too thin to rank (early season, a two-game Monday) is skipped
        // rather than graded on three arms.
        if (rows.length >= KBB_TOP) {
          // Over 1.5 by board rank, walks only: the board's own order (raw
          // projection), priced at the capped projection as the board prices it.
          if (!isK) {
            const byProj = rows.filter(r => r.rawProj != null).sort((a, b) => b.rawProj - a.rawProj);
            byProj.slice(0, KBB_RANK_DEPTH).forEach((r, i) => {
              const t = (rankO15[i] ??= { rank: i + 1, n: 0, hits: 0, priced: 0 });
              t.n++; t.hits += r.s.bb >= 2 ? 1 : 0; t.priced += poissonAtLeast(r.proj, 2);
            });
          }
          rows.sort((a, b) => b.exp - a.exp);
          const act = r => isK ? r.s.k : r.s.bb;
          const r3 = v => v == null ? null : Math.round(v * 1000) / 1000;
          out[kind].push({
            date,
            lg: r3(lg),
            // Slate baseline: every rankable starter that day, so the board's
            // hit rate is read against the field it was picked from — not
            // against the league, which includes arms we never would have shown.
            slateN: rows.length,
            slateK: rows.reduce((a, r) => a + act(r), 0),
            slateBF: rows.reduce((a, r) => a + r.s.bf, 0),
            board: rows.slice(0, KBB_TOP).map(r => ({
              pid: r.s.pid, name: r.s.name, team: r.s.team, opp: r.s.opp,
              exp: r3(r.exp), raw: r3(r.raw), tRate: r3(r.tRate),
              proj: r.proj == null ? null : Math.round(r.proj * 10) / 10,
              ...(r.rawProj != null && r.rawProj > r.proj ? { rawProj: Math.round(r.rawProj * 10) / 10 } : {}),
              act: act(r), bf: r.s.bf, ip: Math.round(r.s.ip * 10) / 10,
            })),
          });
        }
      }
    }
    // Fold the slate in only after it has been graded — this is what keeps the
    // replay honest.
    for (const s of starts) {
      const e = (pit[s.pid] ??= { k: 0, bb: 0, bf: 0, ip: 0, gs: 0 });
      e.k += s.k; e.bb += s.bb; e.bf += s.bf; e.ip += s.ip; e.gs += 1;
    }
    for (const [abbr, v] of Object.entries(dailyTeamBat[date] ?? {})) {
      const e = (tm[abbr] ??= { k: 0, bb: 0, pa: 0 });
      e.k += v.k; e.bb += v.bb; e.pa += v.pa;
      lgK += v.k; lgBB += v.bb; lgPA += v.pa;
    }
  }

  // Season totals are computed over every graded slate, then the day-level detail
  // is trimmed — so the headline rates keep their full sample even once the day
  // list is capped.
  const wrap = {};
  for (const kind of ['k', 'bb']) {
    const days = out[kind], all = days.flatMap(d => d.board);
    const lines = KBB_TIERS;
    const bAct = all.reduce((a, r) => a + r.act, 0), bBF = all.reduce((a, r) => a + r.bf, 0);
    const sAct = days.reduce((a, d) => a + d.slateK, 0), sBF = days.reduce((a, d) => a + d.slateBF, 0);
    const withProj = all.filter(r => r.proj != null);
    wrap[kind] = {
      lines,
      slates: days.length,
      starts: all.length,
      expMean: all.length ? Math.round(all.reduce((a, r) => a + r.exp, 0) / all.length * 10000) / 10000 : null,
      actRate: bBF ? Math.round(bAct / bBF * 10000) / 10000 : null,
      slateRate: sBF ? Math.round(sAct / sBF * 10000) / 10000 : null,
      // Both lines are graded the same way and against the price we quoted for
      // them, so the odds report their own calibration rather than being taken
      // on faith. { need, hits, n, modelWin } per line.
      lineStats: lines.map((tier, i) => ({
        tier,
        n: withProj.length,
        hits: withProj.filter(r => kbbHit(r.act, kbbNeeds(r.proj)[i])).length,
        modelWin: withProj.length
          ? Math.round(withProj.reduce((a, r) => a + poissonAtLeast(r.proj, kbbNeeds(r.proj)[i]), 0) / withProj.length * 10000) / 10000
          : null,
      })),
      // The projection isn't just high, it's too WIDE — the arms we project
      // biggest miss by the most. Split at the mean so the tab can say which
      // half to fade instead of telling everyone to shade down equally.
      projBias: (() => {
        if (!withProj.length) return null;
        const mean = withProj.reduce((a, r) => a + r.proj, 0) / withProj.length;
        const side = g => g.length ? {
          n: g.length,
          proj: Math.round(g.reduce((a, r) => a + r.proj, 0) / g.length * 100) / 100,
          act:  Math.round(g.reduce((a, r) => a + r.act,  0) / g.length * 100) / 100,
        } : null;
        return { lo: side(withProj.filter(r => r.proj < mean)), hi: side(withProj.filter(r => r.proj >= mean)) };
      })(),
      days: days.slice(-KBB_DAYS).reverse(), // newest first, the order the tab reads
      ...(kind === 'bb' ? { cap: KBB_BB_CAP, o15ByRank: rankO15.map(t => ({ rank: t.rank, n: t.n, hits: t.hits,
                                  priced: Math.round(t.priced / t.n * 10000) / 10000 })) } : {}),
    };
  }
  return wrap;
}

async function fetchStealData() {
  const Y = SEASON_YEAR;
  const grab = async url => { const t = await savantFetch(url); return t ? parseCsv(t) : []; };
  const [sprintRows, runnerRows, catcherRows] = await Promise.all([
    grab(`https://baseballsavant.mlb.com/leaderboard/sprint_speed?year=${Y}&min=5&csv=true`),
    grab(`https://baseballsavant.mlb.com/leaderboard/basestealing-run-value?type=runner&year=${Y}&min=1&csv=true`),
    grab(`https://baseballsavant.mlb.com/leaderboard/catcher-throwing?year=${Y}&min=q&csv=true`),
  ]);
  const sprint = {};
  for (const r of sprintRows) if (r.player_id) sprint[r.player_id] = parseFloat(r.sprint_speed) || null;
  const runners = {};
  for (const r of runnerRows) {
    if (!r.player_id) continue;
    runners[r.player_id] = {
      sb: +r.n_sb || 0, cs: +r.n_cs || 0, pk: +r.n_pk || 0, init: +r.n_init || 0,
      rate: parseFloat(r.rate_sbx) || 0,                 // attempts per opportunity
      prim: parseFloat(r.r_primary_lead) || null, sec: parseFloat(r.r_secondary_lead) || null,
      rv: parseFloat(r.runs_stolen_on_running_act) || 0,
    };
  }
  const catchers = {};
  for (const c of catcherRows) {
    if (!c.player_id) continue;
    catchers[c.player_id] = {
      att: +c.sb_attempts || 0, cs: +c.n_cs || 0, rateCs: parseFloat(c.rate_cs) || 0,
      pop: parseFloat(c.pop_time) || null, arm: parseFloat(c.arm_strength) || null,
      exch: parseFloat(c.exchange_time) || null,
    };
  }
  return { sprint, runners, catchers };
}

// Statcast's catcher-throwing leaderboard only covers ~72 established catchers,
// so rookies/backups (e.g. a September call-up making a start) come back blank.
// MLB's basic fielding line still has their caught-stealing + steals-allowed, so
// backfill a real CS rate from there — a rookie who's been run on 12-for-12 is
// a very different matchup than the league-average default.
async function fetchCatcherCS(pids) {
  const out = {};
  await Promise.all([...new Set(pids)].map(async pid => {
    try {
      const res = await fetch(`${MLB}/people/${pid}/stats?stats=season&group=fielding&season=${SEASON_YEAR}`).then(r => r.json());
      const splits = res.stats?.[0]?.splits ?? [];
      const c = splits.find(s => (s.stat?.position?.abbreviation ?? s.position?.abbreviation) === 'C');
      if (!c) return;
      const cs = c.stat.caughtStealing ?? 0, sb = c.stat.stolenBases ?? 0, att = cs + sb;
      if (att > 0) out[pid] = { att, cs, rateCs: cs / att, pop: null, arm: null };
    } catch {}
  }));
  return out;
}

async function computeSteals(todaySchedule, batMetaMap, stealData, injuryStatus = {}) {
  const { sprint, runners, catchers } = stealData;
  // regular-season steals from the box scores (fetchDay), postseason left out
  const officialSB = {};
  for (const [d, m] of Object.entries(dailySB)) if (!postDates.has(d)) for (const [pid, n] of Object.entries(m)) (officialSB[pid] ??= { sb: 0, cs: 0 }).sb += n;
  for (const [d, m] of Object.entries(dailyCS)) if (!postDates.has(d)) for (const [pid, n] of Object.entries(m)) (officialSB[pid] ??= { sb: 0, cs: 0 }).cs += n;
  if (!Object.keys(runners).length) return [];

  // Likely everyday bats for a team whose lineup hasn't posted (no power floor —
  // base-stealers are often light hitters). Reuses the positional projector.
  const everyday = teamAbbr => {
    const tl = teamLastGame(teamAbbr);
    const el = Object.keys(playerTeams).filter(pid =>
      playerTeams[pid] === teamAbbr && (playerGames[pid] ?? 0) >= 15 &&
      (playerABs[pid] ?? 0) / Math.max(playerGames[pid] ?? 1, 1) >= 1.5 &&
      !injuryStatus[pid] &&
      playedLately(pid, tl))
      .sort((a, b) => (playerGames[b] ?? 0) - (playerGames[a] ?? 0));
    return pickPositionalLineup(el, pid => batMetaMap[pid]?.p || '');
  };
  // The catcher the runners will face: confirmed starter if posted, else the
  // opponent's most-played catcher.
  const catcherOf = (side, teamAbbr) => {
    if (side.lineup?.length) { const c = side.lineup.find(p => p.position === 'C'); if (c) return c.pid; }
    return Object.keys(playerTeams)
      .filter(pid => playerTeams[pid] === teamAbbr && batMetaMap[pid]?.p === 'C' && (playerGames[pid] ?? 0) >= 10)
      .sort((a, b) => (playerGames[b] ?? 0) - (playerGames[a] ?? 0))[0] || null;
  };

  // Backfill CS rate for today's catchers that Statcast doesn't track (rookies/backups).
  const catcherPids = new Set();
  for (const g of todaySchedule) for (const [, opp] of [[g.home, g.away], [g.away, g.home]]) {
    if (!opp.probablePitcherId) continue;
    const cp = catcherOf(opp, opp.teamAbbr);
    if (cp && !catchers[cp]) catcherPids.add(cp);
  }
  if (catcherPids.size) Object.assign(catchers, await fetchCatcherCS([...catcherPids]));

  const rows = [];
  for (const g of todaySchedule) {
    for (const [me, opp] of [[g.home, g.away], [g.away, g.home]]) {
      if (!opp.probablePitcherId) continue;
      const pHand = opp.probablePitcherThrows === 'L' ? 'L' : 'R';
      const catPid = catcherOf(opp, opp.teamAbbr);
      const cat = catPid ? catchers[catPid] : null;
      const projected = !me.lineup?.length;       // no posted lineup → these are likely-starter guesses
      const battersPids = projected
        ? everyday(me.teamAbbr)
        : me.lineup.filter(p => p.position !== 'P').map(p => p.pid);
      for (const pid of battersPids) {
        const run = runners[pid];
        if (!run) continue;
        // Official SB / CS, summed off the season's box scores. Savant's runner
        // board counts only the steal situations it tracks (Crow-Armstrong: 31
        // SB there, 39 official), so it stays the source for attempt RATE and
        // leads, while the counts shown — and the success rate — are the real ones.
        const off = officialSB[pid], sb = off ? off.sb : run.sb, cs = off ? off.cs : run.cs;
        const att = sb + cs;
        if (att < STEAL_MIN_ATT) continue;               // hasn't run — not a threat
        // Stage 1 — P(attempt) per time-on-base, adjusted for pitcher hand.
        const runPct = Math.min(25, run.rate * STEAL_HAND_MULT[pHand] * 100);
        // Stage 2 — P(success) from runner (shrunk) vs catcher (shrunk) via log5.
        const runnerSucc = (sb + STEAL_SUCC_SHRINK * LEAGUE_SB_SUCC) / (att + STEAL_SUCC_SHRINK);
        const catCs = cat && cat.att > 0
          ? (cat.cs + STEAL_CS_SHRINK * LEAGUE_CS_RATE) / (cat.att + STEAL_CS_SHRINK)
          : LEAGUE_CS_RATE;
        const pCaught = log5(1 - runnerSucc, catCs, LEAGUE_CS_RATE);
        const successPct = (1 - pCaught) * 100;
        const ev = (successPct / 100) * STEAL_RUN_VALUE - (1 - successPct / 100) * STEAL_CS_COST;
        rows.push({
          pid, name: playerNames[pid] || pid, team: me.teamAbbr,
          sprint: sprint[pid] ?? null, sb, cs, pk: run.pk,
          prim: run.prim != null ? Math.round(run.prim * 10) / 10 : null,
          sec: run.sec != null ? Math.round(run.sec * 10) / 10 : null,
          oppTeam: opp.teamAbbr, oppPid: opp.probablePitcherId, oppName: opp.probablePitcher, pHand,
          catPid, catName: catPid ? (playerNames[catPid] || null) : null,
          catPop: cat?.pop != null ? Math.round(cat.pop * 100) / 100 : null,
          catArm: cat?.arm != null ? Math.round(cat.arm * 10) / 10 : null,
          catCsRate: cat && cat.att > 0 ? Math.round(catCs * 1000) / 1000 : null,
          runPct: Math.round(runPct * 10) / 10,
          successPct: Math.round(successPct * 10) / 10,
          ev: Math.round(ev * 1000) / 1000,
          stealScore: Math.round(runPct * successPct / 100 * 10) / 10,   // exp. successful steals per 100 opps
          projected,   // true = pre-lineup guess (no confirmed lineup yet)
        });
      }
    }
  }
  rows.sort((a, b) => b.stealScore - a.stealScore);
  return rows.filter(r => r.stealScore >= STEAL_MIN_SCORE).slice(0, STEAL_LIMIT);
}

// ── PITCH-TYPE HITTING (Pitch Types tool) ──────────────────────────────
// Per-batter BA/SLG/whiff/hard-hit vs each pitch type from Savant's batter
// pitch-arsenal leaderboard (one CSV), plus barrel%/sweet-spot%/contact-quality
// computed from that batter's own raw batted balls split by pitch. Teams are
// aggregated client-side (volume-weighted). Ships as a separate lazy-loaded file.
const PITCH_ARSENAL_MIN = 10; // min pitches of a type for a batter to qualify — low so rare pitches (splitters) still get team-wide coverage; team numbers are PA-weighted so small samples barely move them

const flipName = lf => { const m = /^\s*([^,]+),\s*(.+)$/.exec(lf || ''); return m ? `${m[2].trim()} ${m[1].trim()}` : (lf || '').trim(); };

async function computePitchArsenal() {
  const url = `https://baseballsavant.mlb.com/leaderboard/pitch-arsenal-stats?type=batter&year=${SEASON_YEAR}&min=${PITCH_ARSENAL_MIN}&csv=true`;
  const text = await savantFetch(url);
  const arsenal = text ? parseCsv(text) : [];
  if (!arsenal.length) return null;
  const nameKey = Object.keys(arsenal[0]).find(k => /last_name/.test(k));
  const rows = {};              // "pid|pitch" -> row
  const pids = new Set();
  for (const r of arsenal) {
    const pid = r.player_id, pitch = r.pitch_name;
    if (!pid || !pitch) continue;
    const ba = parseFloat(r.ba), slg = parseFloat(r.slg);
    if (isNaN(ba) || isNaN(slg)) continue;
    pids.add(pid);
    rows[`${pid}|${pitch}`] = {
      pid, pitch,
      name: playerNames[pid] || flipName(r[nameKey]),
      // Prefer Savant's team over our boxscore-derived one: Savant updates on
      // trade (current team), while playerTeams stays stale until the player
      // appears in a boxscore for his new club (e.g. Curtis Mead → BOS, not the
      // Nats he last played for with us). Same abbr convention (AZ/CWS/ATH), so
      // logos still resolve. A player's season pitch data rolls to his new team.
      team: r.team_name_alt || playerTeams[pid] || '',
      pa: +r.pa || 0, pitches: +r.pitches || 0,
      ba, slg, whiff: parseFloat(r.whiff_percent),
      bbe: 0, barrel: null, sweetspot: null, hardhit: parseFloat(r.hard_hit_percent), cq: null,
    };
  }
  // Raw batted balls for these batters, split by pitch → barrel / sweet-spot /
  // hard-hit / contact-quality (launch_speed_angle 1-6, 6 = barrel).
  // Raw data splits curves/sliders finer than the arsenal's 8 buckets — roll the
  // variants into the canonical type so batted-ball rates match the BA/SLG bucket.
  const PITCH_CANON = { 'Knuckle Curve': 'Curveball', 'Slow Curve': 'Curveball', 'Slurve': 'Slider', 'Forkball': 'Split-Finger' };
  const balls = await fetchBattedBalls([...pids]);
  const agg = {};
  for (const b of balls) {
    const canon = PITCH_CANON[b.pitch_name] || b.pitch_name;
    const k = `${b.batter}|${canon}`;
    if (!rows[k]) continue;      // only pitch types that cleared the arsenal min
    const a = agg[k] || (agg[k] = { bbe: 0, barrels: 0, ss: 0, hh: 0, cqSum: 0, cqN: 0 });
    a.bbe++;
    if (b.launch_speed_angle === '6') a.barrels++;
    const la = parseFloat(b.launch_angle); if (!isNaN(la) && la >= 8 && la <= 32) a.ss++;
    const ev = parseFloat(b.launch_speed); if (!isNaN(ev) && ev >= 95) a.hh++;
    const lsa = parseFloat(b.launch_speed_angle); if (!isNaN(lsa) && lsa >= 1 && lsa <= 6) { a.cqSum += lsa; a.cqN++; }
  }
  for (const [k, a] of Object.entries(agg)) {
    const row = rows[k];
    row.bbe = a.bbe;
    if (a.bbe) { row.barrel = 100 * a.barrels / a.bbe; row.sweetspot = 100 * a.ss / a.bbe; row.hardhit = 100 * a.hh / a.bbe; }
    row.cq = a.cqN ? a.cqSum / a.cqN : null;
  }
  const r1 = v => v == null || isNaN(v) ? null : Math.round(v * 10) / 10;
  const r3 = v => v == null || isNaN(v) ? null : Math.round(v * 1000) / 1000;
  const out = Object.values(rows).map(r => ({
    pid: r.pid, name: r.name, team: r.team, pitch: r.pitch,
    pa: r.pa, pitches: r.pitches, bbe: r.bbe,
    ba: r3(r.ba), slg: r3(r.slg), whiff: r1(r.whiff),
    barrel: r1(r.barrel), sweetspot: r1(r.sweetspot), hardhit: r1(r.hardhit),
    cq: r.cq != null ? Math.round(r.cq * 100) / 100 : null,
  }));
  const freq = {};
  for (const r of out) freq[r.pitch] = (freq[r.pitch] || 0) + r.pitches;
  const pitches = [...new Set(out.map(r => r.pitch))].sort((a, b) => (freq[b] || 0) - (freq[a] || 0));
  return { generatedAt: new Date().toISOString(), pitches, rows: out };
}

async function fetchRecentRosterMoves(days, teamIdToAbbr) {
  const end = new Date(), start = new Date();
  start.setUTCDate(start.getUTCDate() - days);
  const fmt = d => d.toISOString().split('T')[0];
  try {
    const res = await fetch(`${MLB}/transactions?startDate=${fmt(start)}&endDate=${fmt(end)}`).then(r => r.json());
    const txns = res.transactions ?? [];
    const callUps = txns
      .filter(t => (t.typeDesc === 'Recalled' || t.typeDesc === 'Selected') && t.person?.id)
      // toTeam is always the MLB club, so resolve it to the same abbreviation
      // used everywhere else (and that team-logo lookups key off of) — but
      // fromTeam is usually a minor league affiliate, which won't be in
      // teamIdToAbbr (that's MLB-only), so leave it as the full name.
      .map(t => ({ pid: String(t.person.id), name: t.person.fullName, fromTeam: t.fromTeam?.name ?? '', toTeam: teamIdToAbbr[t.toTeam?.id] || t.toTeam?.name || '', date: t.date }));
    // Sent back down since being called up (e.g. optioned to AAA after a brief
    // look) — track the latest such date per player so we can drop them from
    // "Just Called Up" instead of still watching a guy who isn't even on the
    // active roster anymore.
    const sentDownByPid = {};
    for (const t of txns) {
      if (t.typeDesc !== 'Optioned' || !t.person?.id) continue;
      const pid = String(t.person.id);
      if (!sentDownByPid[pid] || t.date > sentDownByPid[pid]) sentDownByPid[pid] = t.date;
    }
    return { callUps, sentDownByPid };
  } catch (e) { return { callUps: [], sentDownByPid: {} }; }
}

async function fetchTeamAbbreviations() {
  try {
    const res = await fetch(`${MLB}/teams?sportId=1`).then(r => r.json());
    const idToAbbr = {}, abbrToId = {};
    for (const t of res.teams ?? []) { idToAbbr[t.id] = t.abbreviation; abbrToId[t.abbreviation] = t.id; }
    return { idToAbbr, abbrToId };
  } catch (e) { return { idToAbbr: {}, abbrToId: {} }; }
}

// The baseball "day" doesn't end at midnight ET — west-coast games routinely
// run past it. Rather than guess a cutoff time, resolve the active date from
// the actual slate: if yesterday's games are still live (ran past midnight),
// we're still on yesterday. Resolved once per build (see main) and cached so
// every synchronous todayET() consumer gets the same answer.
let _activeGameDate = null;
function calDateET() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}
function shiftDateStr(str, delta) {
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().split('T')[0];
}
function todayET() { return _activeGameDate || calDateET(); }
async function resolveActiveGameDate() {
  const cal = calDateET();
  try {
    const prev = shiftDateStr(cal, -1);
    const sched = await fetch(`${MLB}/schedule?sportId=1&date=${prev}&gameType=${GAME_TYPES}`).then(r => r.json());
    const games = sched.dates?.[0]?.games ?? [];
    // Any of yesterday's games still being played (past midnight)? Then the
    // slate isn't over and we're still on that day. Postponed/suspended games
    // aren't "Live", so they don't keep us stuck.
    if (games.some(g => g.status?.abstractGameState === 'Live')) return prev;
  } catch (e) { /* fall back to the calendar date */ }
  // Look ahead across a dark day: once today's slate is over (or there never
  // was one) and TOMORROW has no games, move on to the next slate within three
  // days, so an off day shows what's next instead of a finished slate. The
  // regular-season end (Sunday done, Monday dark, Wild Card Tuesday) and the
  // off days between playoff rounds. A normal night doesn't jump — tomorrow has
  // games — so grading and Recap keep their usual day boundary.
  try {
    const on = async (d) => (await fetch(`${MLB}/schedule?sportId=1&date=${d}&gameType=${GAME_TYPES}`).then(r => r.json())).dates?.[0]?.games ?? [];
    const today = await on(cal);
    const over = (g) => g.status?.abstractGameState === 'Final' || /Postponed|Cancelled|Suspended/i.test(g.status?.detailedState || '');
    if (today.every(over)) {
      for (let d = 1; d <= 3; d++) {
        const day = shiftDateStr(cal, d);
        if (!(await on(day)).length) continue;
        return d === 1 && today.length ? cal : day;
      }
    }
  } catch (e) { /* fall back to the calendar date */ }
  return cal;
}

// Powers both the new Schedule tab and the lineup-based call-up/bench
// detection below — one fetch, hydrated with lineups + probable pitchers, so
// the rest of the build never has to hit /schedule for "today" a second time.
// ── Weather → HR carry factor ───────────────────────────────────────────
// Two physical effects, one factor: (1) air density — hot / humid / low-
// pressure / high-altitude air is thinner, so the ball carries; (2) wind
// projected onto the home-plate→CF axis — blowing out helps, in hurts.
// Roofed parks (Retractable/Dome) are treated weather-neutral. Knobs are
// physically motivated, not fit to any one source; the 10m forecast wind is
// dampened to what a fly ball actually feels in the bowl.
const WX_CARRY_EXP    = 1.4;
const WX_WIND_DAMPEN  = 0.55;
const WX_WIND_PER_MPH = 0.010;
const WX_CLAMP        = [0.85, 1.20];
function airDensity(tempF, rh, hpa) {
  const Tc = (tempF - 32) * 5 / 9, T = Tc + 273.15, P = hpa * 100;
  const Psat = 6.1078 * Math.pow(10, (7.5 * Tc) / (Tc + 237.3)) * 100;
  const Pv = (rh / 100) * Psat;
  return (P - Pv) / (287.058 * T) + Pv / (461.495 * T);
}
const WX_RHO0 = airDensity(70, 50, 1013.25); // league-typical baseline density
function windAlongCF(spd, fromDeg, cf) { // + out to CF, - in from CF
  const to = (fromDeg + 180) % 360;
  return spd * Math.cos(((((cf - to + 540) % 360) - 180)) * Math.PI / 180);
}
function windLabelFor(fromDeg, cf) {
  const to = (fromDeg + 180) % 360;
  const d = Math.abs((((cf - to + 540) % 360) - 180));
  return d <= 45 ? 'out' : d >= 135 ? 'in' : 'across';
}
// Wind component along an arbitrary field bearing (+ when the wind blows toward
// that bearing). Used for each hand's pull gap, not just dead-center.
function windAlongBearing(spd, toDeg, targetDeg) {
  return spd * Math.cos(((((targetDeg - toDeg + 540) % 360) - 180)) * Math.PI / 180);
}
// Directional read relative to the park's CF bearing, plus the handedness it
// favors: RHB pull to LF, LHB pull to RF — so wind out to LF helps righties,
// out to RF helps lefties. `to` = the bearing the wind blows TOWARD.
function windRead(toDeg, cf, spd) {
  if (spd < 3) return { dir: 'calm', favors: null };
  const s = (((toDeg - cf + 540) % 360) - 180); // + = toward RF side, − = toward LF side
  const a = Math.abs(s);
  if (a <= 50) return s < -18 ? { dir: 'out to LF', favors: 'R' } : s > 18 ? { dir: 'out to RF', favors: 'L' } : { dir: 'out to CF', favors: null };
  if (a >= 130) return { dir: 'in', favors: null };
  return s > 0 ? { dir: 'cross to RF', favors: 'L' } : { dir: 'cross to LF', favors: 'R' };
}
// A moving roof: the boards still price it as shut, but the engine (build-mlb-engine.js) needs the chance it is, and the weather if it isn't.
async function roofSky(g) {
  if (g.lat == null || g.cfAzimuth == null) return;
  try {
    const h = (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${g.lat}&longitude=${g.lon}&hourly=temperature_2m,precipitation,wind_speed_10m,wind_direction_10m&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=GMT&past_days=1`).then(r => r.json())).hourly;
    const i = h?.time?.indexOf(g.gameDate.slice(0, 13) + ':00') ?? -1; if (i < 0) return;
    const I = [i, i + 1, i + 2].filter(k => k < h.time.length), avg = (f) => I.reduce((s, k) => s + f(k), 0) / I.length;
    let rain = 0; for (let k = Math.max(0, i - 3); k <= i + 3 && k < h.time.length; k++) rain += h.precipitation[k] || 0;
    const temp = avg(k => h.temperature_2m[k]), p = shut(g.venueId, temp, rain);
    if (p != null) g.weather.sky = { shut: Math.round(p * 1000) / 1000, temp: Math.round(temp), wind: Math.round(10 * avg(k => windAlongCF(h.wind_speed_10m[k], h.wind_direction_10m[k], g.cfAzimuth))) / 10 };
  } catch (e) { /* no forecast: shut, as before */ }
}
// Attaches g.weather to each game and returns { venueName -> ratio } for Picks.
async function fetchWeather(games) {
  const OM = 'https://api.open-meteo.com/v1/forecast';
  const byVenue = {};
  await Promise.all(games.map(async g => {
    if (g.roofType && g.roofType !== 'Open') { g.weather = { roofed: true, ratio: 1 }; byVenue[g.venue] = { carry: 1, windForR: 0, windForL: 0, roofed: true }; if (g.roofType === 'Retractable') await roofSky(g); return; }
    if (g.lat == null || g.cfAzimuth == null) { g.weather = null; return; }
    try {
      const q = `latitude=${g.lat}&longitude=${g.lon}&hourly=temperature_2m,relative_humidity_2m,surface_pressure,wind_speed_10m,wind_direction_10m&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=GMT`;
      const wx = await fetch(`${OM}?${q}`).then(r => r.json());
      const h = wx.hourly;
      const i0 = h?.time?.indexOf(g.gameDate.slice(0, 13) + ':00') ?? -1;
      if (i0 < 0) { g.weather = null; return; }
      const idx = [i0, i0 + 1, i0 + 2].filter(i => i < h.time.length);
      const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
      const temp = avg(idx.map(i => h.temperature_2m[i]));
      const rh   = avg(idx.map(i => h.relative_humidity_2m[i]));
      const pres = avg(idx.map(i => h.surface_pressure[i]));
      const carry = Math.pow(WX_RHO0 / airDensity(temp, rh, pres), WX_CARRY_EXP);
      const uTo = avg(idx.map(i => h.wind_speed_10m[i] * Math.sin(((h.wind_direction_10m[i] + 180) % 360) * Math.PI / 180)));
      const vTo = avg(idx.map(i => h.wind_speed_10m[i] * Math.cos(((h.wind_direction_10m[i] + 180) % 360) * Math.PI / 180)));
      const spd = Math.hypot(uTo, vTo);
      const to = (Math.atan2(uTo, vTo) * 180 / Math.PI + 360) % 360; // bearing the wind blows TOWARD
      // Along-CF (hand-neutral, for display + Homer Score) and along each hand's
      // pull gap — RHB ≈ CF−30° (LF), LHB ≈ CF+30° (RF) — for hand-aware scoring.
      const outCF    = WX_WIND_DAMPEN * windAlongBearing(spd, to, g.cfAzimuth);
      const windForR = WX_WIND_DAMPEN * windAlongBearing(spd, to, (g.cfAzimuth - 30 + 360) % 360);
      const windForL = WX_WIND_DAMPEN * windAlongBearing(spd, to, (g.cfAzimuth + 30) % 360);
      const ratio = Math.max(WX_CLAMP[0], Math.min(WX_CLAMP[1], carry * (1 + WX_WIND_PER_MPH * outCF)));
      const read = windRead(to, g.cfAzimuth, spd);
      g.weather = {
        roofed: false, ratio: Math.round(ratio * 1000) / 1000,
        temp: Math.round(temp), rh: Math.round(rh),
        windMph: Math.round(spd), windDir: read.dir, windFavors: read.favors,
      };
      byVenue[g.venue] = { carry, windForR, windForL, temp, windMph: spd, windTo: to, cfAzimuth: g.cfAzimuth };
    } catch (e) { g.weather = null; }
  }));
  return byVenue;
}

// Per-game Homer Score (0–99): a betting-confidence read on how homer-friendly
// the whole game is, blending what we already track — both lineups' power, both
// starters' HR-proneness, both pens, the park, and the weather. Not a forecast,
// a synthesis of today's inputs. Weighted geometric mean of neutral-centered
// factors so nothing dominates; 50 = league-average game.
const HOMER_W = { bat: 0.28, sp: 0.24, park: 0.20, pen: 0.16, weather: 0.12 };
function computeHomerScores(games, pitcherStats, bullpens) {
  const leagueTotalAB = Object.values(playerABs).reduce((a, b) => a + b, 0);
  const leagueTotalHR = Object.values(hrTotals).reduce((a, b) => a + b, 0);
  const leagueHRPerAB = leagueTotalAB ? leagueTotalHR / leagueTotalAB : 0.034;
  const totalGames = Object.values(dailyGames).reduce((a, b) => a + b, 0);
  const totalHRs = Object.values(dailyHRs).reduce((s, d) => s + Object.values(d).reduce((a, b) => a + b, 0), 0);
  const leagueHRPerGame = totalGames ? totalHRs / totalGames : 1;
  const spHR9 = games.flatMap(g => [g.home.probablePitcherId, g.away.probablePitcherId])
    .map(pid => parseFloat(pitcherStats[pid]?.hr9)).filter(x => x > 0);
  const leagueHR9 = spHR9.length ? spHR9.reduce((a, b) => a + b, 0) / spHR9.length : 1.2;
  const allPenEra = Object.values(bullpens || {}).flat().map(r => parseFloat(r.era)).filter(x => x > 0);
  const leaguePenERA = allPenEra.length ? allPenEra.reduce((a, b) => a + b, 0) / allPenEra.length : 4.1;
  const clampR = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

  // Avg regressed HR/AB of a team's hitters — the set lineup when posted,
  // otherwise everyone on the roster with a real AB sample.
  const teamPower = (abbr, lineup) => {
    const pids = (lineup && lineup.length) ? lineup.map(p => p.pid)
      : Object.keys(playerTeams).filter(pid => playerTeams[pid] === abbr && (playerABs[pid] ?? 0) >= 50);
    const rates = pids.map(pid => {
      const a = playerABs[pid] ?? 0;
      return a >= 20 ? shrunkRate(hrTotals[pid] ?? 0, a, leagueHRPerAB, BASE_POWER_SHRINK_AB) : null;
    }).filter(x => x != null);
    return rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : leagueHRPerAB;
  };
  const penERA = abbr => {
    const arms = (bullpens?.[abbr] ?? []).map(r => parseFloat(r.era)).filter(x => x > 0);
    return arms.length ? arms.reduce((a, b) => a + b, 0) / arms.length : leaguePenERA;
  };

  for (const g of games) {
    const vG = Object.values(venueGameDays[g.venue] ?? {}).reduce((a, b) => a + b, 0);
    const vH = Object.values(venueHRsByDate[g.venue] ?? {}).reduce((a, b) => a + b, 0);
    const park = clampR((vG ? vH / vG : leagueHRPerGame) / leagueHRPerGame, 0.7, 1.4);
    const weather = g.weather?.ratio ?? 1;
    const bat = clampR(((teamPower(g.away.teamAbbr, g.away.lineup) + teamPower(g.home.teamAbbr, g.home.lineup)) / 2) / leagueHRPerAB, 0.7, 1.5);
    const spVals = [g.home.probablePitcherId, g.away.probablePitcherId]
      .map(pid => parseFloat(pitcherStats[pid]?.hr9)).filter(x => x > 0);
    const sp = clampR((spVals.length ? spVals.reduce((a, b) => a + b, 0) / spVals.length : leagueHR9) / leagueHR9, 0.6, 1.6);
    const pen = clampR(((penERA(g.away.teamAbbr) + penERA(g.home.teamAbbr)) / 2) / leaguePenERA, 0.85, 1.2);
    const rawMult = Math.pow(bat, HOMER_W.bat) * Math.pow(sp, HOMER_W.sp) * Math.pow(park, HOMER_W.park)
      * Math.pow(pen, HOMER_W.pen) * Math.pow(weather, HOMER_W.weather);
    g.homer = {
      score: Math.max(1, Math.min(99, Math.round(50 + (rawMult - 1) * 100))),
      bat: Math.round(bat * 100) / 100, sp: Math.round(sp * 100) / 100,
      park: Math.round(park * 100) / 100, pen: Math.round(pen * 100) / 100,
      weather: Math.round(weather * 100) / 100,
    };
  }
}

async function fetchTodaySchedule(teamIdToAbbr) {
  try {
    const sched = await fetch(`${MLB}/schedule?sportId=1&date=${todayET()}&gameType=${GAME_TYPES}&hydrate=lineups,probablePitcher,venue(location,fieldInfo),seriesStatus`).then(r => r.json());
    const games = sched.dates?.[0]?.games ?? [];
    return games.map(g => {
      const side = s => {
        const team = g.teams?.[s]?.team ?? {};
        return {
          teamId: team.id ?? null, teamName: team.name ?? '', teamAbbr: teamIdToAbbr[team.id] ?? '',
          probablePitcher: g.teams?.[s]?.probablePitcher?.fullName ?? null,
          probablePitcherId: g.teams?.[s]?.probablePitcher?.id ? String(g.teams[s].probablePitcher.id) : null,
          score: g.teams?.[s]?.score ?? null,
          lineup: (g.lineups?.[`${s}Players`] ?? []).map((p, i) => ({
            pid: String(p.id), name: p.fullName,
            position: p.primaryPosition?.abbreviation ?? '', order: i + 1,
          })),
        };
      };
      // Venue geometry for the weather model — the MLB API carries it directly:
      // location.azimuthAngle is the home-plate→CF bearing, fieldInfo.roofType
      // is Open/Retractable/Dome, plus coords. Nothing hardcoded.
      const loc = g.venue?.location ?? {};
      return {
        gamePk: g.gamePk, gameDate: g.gameDate, status: g.status?.detailedState ?? '',
        started: (g.status?.abstractGameState ?? 'Preview') !== 'Preview', // Live or Final
        // a traditional doubleheader's game 2 has no clock time — MLB sends a
        // placeholder gameDate and startTimeTBD; the page shows "after Game 1"
        ...(g.status?.startTimeTBD ? { startTimeTBD: true } : {}),
        ...(g.doubleHeader && g.doubleHeader !== 'N' ? { gameNumber: g.gameNumber ?? null } : {}),
        venue: normalizeVenue(g.venue?.name) ?? '', home: side('home'), away: side('away'),
        venueId: g.venue?.id ?? null,
        lat: loc.defaultCoordinates?.latitude ?? null,
        lon: loc.defaultCoordinates?.longitude ?? null,
        cfAzimuth: loc.azimuthAngle ?? null,
        roofType: g.venue?.fieldInfo?.roofType ?? null,
        dayNight: g.dayNight ?? null,
        gameType: g.gameType ?? 'R',
        // postseason: the round, which game of the series, and where it stands
        series: g.gameType && g.gameType !== 'R' ? {
          round: g.seriesDescription ?? null, num: g.seriesGameNumber ?? null, of: g.gamesInSeries ?? null,
          status: g.seriesStatus?.result ?? null,
        } : null,
      };
    });
  } catch (e) { return []; }
}

// RotoWire's daily lineups: before a club posts, its Expected lineup (in batting order,
// with rest days and platoons from the news) beats our "most games lately" guess, which
// can't know the order at all (an unplaced bat was priced as a 5-hole hitter). Attached
// as side.rwLineup [{pid, name, position, order}] + side.rwStatus 'expected'|'confirmed'.
// The page is fetched as any browser would (robots.txt allows it); credited on the page.
const RW_ABBR = { ARI: 'AZ', WAS: 'WSH', OAK: 'ATH', CHW: 'CWS', SDP: 'SD', SFG: 'SF', TBR: 'TB', KCR: 'KC' };
const rwNorm = (n) => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[.'’]/g, '').replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/\s+/g, ' ').trim();
async function attachRotowireLineups(games) {
  const cal = calDateET(), day = todayET();
  const url = day === cal ? 'https://www.rotowire.com/baseball/daily-lineups.php'
    : day === shiftDateStr(cal, 1) ? 'https://www.rotowire.com/baseball/daily-lineups.php?date=tomorrow' : null;
  if (!url || !games.length) return;
  let html;
  try { html = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (dong-tool)' } }).then(r => r.ok ? r.text() : ''); }
  catch (e) { console.warn(`  RotoWire lineups skipped: ${e.message}`); return; }
  if (!html || !html.includes(`-${day}-`)) { console.warn(`  RotoWire lineups: page isn't for ${day}, skipped`); return; }
  // name -> pid, by club first (two players can share a name across MLB)
  const byTeam = {}, byName = {};
  for (const [pid, nm] of Object.entries(playerNames)) {
    const k = rwNorm(nm), t = playerTeams[pid];
    if (t) (byTeam[t] ??= {})[k] = pid;
    (byName[k] ??= []).push(pid);
  }
  const lookup = (team, nm) => { const k = rwNorm(nm); return byTeam[team]?.[k] ?? (byName[k]?.length === 1 ? byName[k][0] : null); };
  const blocks = html.split('<div class="lineup is-mlb').slice(1);
  let used = 0, teams = 0;
  for (const b of blocks) {
    const abbrs = [...b.matchAll(/lineup__abbr">([A-Z]+)</g)].map(m => RW_ABBR[m[1]] || m[1]);
    if (abbrs.length < 2) continue;
    const [visit, home] = abbrs;
    const g = games.find(x => x.home.teamAbbr === home && x.away.teamAbbr === visit && !x.started);
    if (!g) continue;
    for (const [cls, side, team] of [['is-visit', g.away, visit], ['is-home', g.home, home]]) {
      const i = b.indexOf(`lineup__list ${cls}`); if (i < 0) continue;
      const list = b.slice(i, b.indexOf('</ul>', i));
      const status = /lineup__status is-confirmed/.test(list) ? 'confirmed' : /lineup__status is-expected/.test(list) ? 'expected' : null;
      const players = [...list.matchAll(/<li class="lineup__player">[\s\S]*?lineup__pos">([^<]*)<[\s\S]*?title="([^"]+)"/g)]
        .map((m, k) => ({ name: m[2], position: m[1].trim(), order: k + 1, pid: lookup(team, m[2]) }));
      teams++;
      const mapped = players.filter(p => p.pid);
      if (!status || players.length < 9 || mapped.length < 7) continue;   // too few we can place: keep our own guess
      side.rwLineup = mapped.map(p => ({ pid: String(p.pid), name: playerNames[p.pid] || p.name, position: p.position, order: p.order }));
      side.rwStatus = status;
      used++;
    }
  }
  console.log(`  RotoWire lineups: ${used}/${teams} clubs placed (${day})`);
}
// The lineup a side will bat: posted, else RotoWire's, else our projection. Each bat
// carries order and whether it's projected.
function lineupForSide(side, batMetaMap = {}, injuryStatus = {}, minHr = PICKS_MIN_HR) {
  if (side.lineup?.length) return side.lineup.map(p => ({ ...p, projected: false }));
  if (side.rwLineup?.length) return side.rwLineup.map(p => ({ ...p, projected: true, src: 'rotowire' }));
  return projectLineupFor(side.teamAbbr, batMetaMap, injuryStatus, minHr).map(p => ({ ...p, projected: true }));
}

// Batting/throwing hand for everyone in a posted lineup and every probable
// starter, so the Schedule tab can show handedness. One batched /people call
// (batSide.code / pitchHand.code come back without any stats hydrate).
async function attachHands(games) {
  const ids = new Set();
  for (const g of games) for (const side of [g.home, g.away]) {
    if (side.probablePitcherId) ids.add(side.probablePitcherId);
    for (const p of [...side.lineup, ...(side.rwLineup || [])]) ids.add(p.pid);
  }
  if (!ids.size) return;
  const hands = {}; // pid -> { bats, throws }
  for (const group of chunk([...ids], 100)) {
    try {
      const res = await fetch(`${MLB}/people?personIds=${group.join(',')}`).then(r => r.json());
      for (const p of res.people ?? []) hands[String(p.id)] = { bats: p.batSide?.code ?? null, throws: p.pitchHand?.code ?? null };
    } catch (e) { /* leave those unmarked */ }
  }
  for (const g of games) for (const side of [g.home, g.away]) {
    side.probablePitcherThrows = side.probablePitcherId ? (hands[side.probablePitcherId]?.throws ?? null) : null;
    for (const p of [...side.lineup, ...(side.rwLineup || [])]) p.bats = hands[p.pid]?.bats ?? null;
  }
}
// A starter nobody has named yet, projected — so a TBD game still gets its
// lineups scored on Picks, the Matchup table and the Schedule instead of
// dropping out. Flagged probableProjected; an announced starter always wins.
// Candidates: his team's starters from the last three weeks on 4+ days' rest,
// not already named for another game today.
//   Postseason — the ace: the best rested established arm (15+ starts; else
//     5+) by ERA and FIP averaged. Checked against the two Wild Card Game 1s
//     announced by 2026-09-27: it names Schlittler (NYY) and King (SD), where
//     K-BB% alone picked Pivetta (8 starts).
//   Regular season — his turn: the rested regular (3+ starts, back within 8
//     days) who has gone longest since his last start.
async function projectStarters(games) {
  const date = todayET();
  const days = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
  const named = new Set(games.flatMap(g => [g.home.probablePitcherId, g.away.probablePitcherId]).filter(Boolean));
  const need = [];
  for (const g of games) for (const s of [g.home, g.away]) if (!s.probablePitcherId && s.teamAbbr && !g.started) need.push([g, s]);
  if (!need.length) return;
  const last = {};                               // team -> pid -> { date, name }
  for (const d of Object.keys(dailyStarts).sort()) {
    if (d >= date || days(d, date) > 21) continue;
    for (const st of dailyStarts[d]) (last[st.team] ??= {})[st.pid] = { date: d, name: st.name };
  }
  const pool = (team) => Object.entries(last[team] ?? {}).filter(([pid, x]) => days(x.date, date) >= 4 && !named.has(pid))
    .map(([pid, x]) => ({ pid, name: x.name, rest: days(x.date, date) }));
  const stats = await fetchPitcherHRStats(need.flatMap(([, s]) => pool(s.teamAbbr).map(p => p.pid)));
  const gs = (p) => stats[p.pid]?.gamesStarted ?? 0;
  const runs = (p) => {                          // ERA and FIP averaged, lower is better
    const st = stats[p.pid], ip = ipToFloat(st?.ip);
    if (!st || !ip) return 99;
    const fip = (13 * st.hr + 3 * st.bb - 2 * st.k) / ip + 3.1, era = parseFloat(st.era);
    return isFinite(era) ? (era + fip) / 2 : fip;
  };
  for (const [g, s] of need) {
    const c = pool(s.teamAbbr);
    let pick;
    if (g.gameType && g.gameType !== 'R') {
      const est = c.filter(p => gs(p) >= 15), src = est.length ? est : c.filter(p => gs(p) >= 5);
      pick = src.sort((a, b) => runs(a) - runs(b))[0];
    } else {
      pick = c.filter(p => gs(p) >= 3 && p.rest <= 8).sort((a, b) => b.rest - a.rest || runs(a) - runs(b))[0];
    }
    if (!pick) continue;
    s.probablePitcherId = pick.pid; s.probablePitcher = pick.name; s.probableProjected = true;
    named.add(pick.pid);
    console.log(`  projected starter ${s.teamAbbr}: ${pick.name} (${pick.rest} days' rest)`);
  }
}
// Handedness + primary position for likely projected-lineup bats (15+ games), so
// the Schedule can show them on teams whose lineup hasn't posted yet. Pitchers
// dropped — they don't project into a lineup under the universal DH.
async function fetchBatMeta() {
  const ids = Object.keys(playerGames).filter(pid => (playerGames[pid] ?? 0) >= 15);
  const meta = {};
  for (const group of chunk(ids, 100)) {
    try {
      const res = await fetch(`${MLB}/people?personIds=${group.join(',')}`).then(r => r.json());
      for (const p of res.people ?? []) {
        const pos = p.primaryPosition?.abbreviation ?? '';
        if (pos === 'P') continue;
        meta[String(p.id)] = { b: p.batSide?.code ?? null, p: pos };
      }
    } catch (e) { /* leave unmarked */ }
  }
  return meta;
}

// HR-focused season line for each of today's probable pitchers — just enough
// to answer "is this guy a homer-prone matchup or not" at a glance.
// Each club's playoff status going into today — clinched, eliminated (out of the
// division AND the wild card), or in the race — off last night's standings. The
// Walks and Ks boards flag the matchups research/mlb_motivation.py measured
// (Aug-Sep 2023-26, every club and starter against itself): clinched clubs pull
// starters 5.4 pitches early, eliminated 2.5; clinched and eliminated lineups
// strike out 1.6-1.9pp more; starters facing an eliminated lineup walk 1.2pp
// less. Flags only — folded into the price, the effects didn't beat the live
// projection on held-out 2026 starts.
async function fetchTeamStatus(idToAbbr) {
  try {
    const y = new Date(Date.parse(todayET() + 'T12:00:00Z') - 864e5);
    const mdY = `${String(y.getUTCMonth() + 1).padStart(2, '0')}/${String(y.getUTCDate()).padStart(2, '0')}/${y.getUTCFullYear()}`;
    const res = await fetch(`${MLB}/standings?leagueId=103,104&season=${SEASON_YEAR}&date=${mdY}&standingsTypes=regularSeason&hydrate=team`).then(r => r.json());
    const out = {};
    for (const rec of res.records || []) for (const t of rec.teamRecords || []) {
      const ab = idToAbbr?.[t.team?.id] || t.team?.abbreviation;     // the build's own codes (AZ, CWS, ATH …)
      if (!ab) continue;
      const elim = t.eliminationNumber === 'E' && (t.wildCardEliminationNumber === 'E' || t.wildCardEliminationNumber == null);
      out[ab] = t.clinched ? 'clinched' : elim ? 'eliminated' : 'race';
    }
    const n = (s) => Object.values(out).filter(x => x === s).length;
    console.log(`  team status: ${n('clinched')} clinched, ${n('eliminated')} eliminated, ${n('race')} in the race`);
    return out;
  } catch (e) { console.warn(`  team status skipped: ${e.message}`); return {}; }
}

// Clubs still alive in the postseason: everyone in a series that isn't over, plus
// the winner of any finished series (between rounds the next one can still read
// "NL Low"); a finished series' loser is out. null outside the postseason or on a
// failed fetch, so the page shows everyone rather than no one.
async function fetchPostAlive(idToAbbr) {
  try {
    const res = await fetch(`${MLB}/schedule/postseason/series?season=${SEASON_YEAR}&sportId=1&hydrate=seriesStatus,team`).then(r => r.json());
    const alive = new Set(), out = new Set();
    for (const s of res.series ?? []) {
      const g = s.games?.[s.games.length - 1]; if (!g) continue;
      const ss = g.seriesStatus ?? {};
      // real clubs only: a round not yet set lists placeholders ("NL Low", "AL High")
      const ab = (side) => { const t = g.teams?.[side]?.team, c = t?.id && (idToAbbr?.[t.id] || t.abbreviation); return /^[A-Z]{2,3}$/.test(c || '') ? c : null; };
      const both = [ab('away'), ab('home')].filter(Boolean);
      if (!ss.isOver) { both.forEach(t => alive.add(t)); continue; }
      const win = (ss.result || '').match(/^(\S+) wins/)?.[1];
      for (const t of both) (t === win ? alive : out).add(t);
    }
    for (const t of out) alive.delete(t);
    console.log(`  postseason: ${alive.size} clubs alive (${[...alive].sort().join(' ')})`);
    return alive.size ? [...alive].sort() : null;
  } catch (e) { console.warn(`  postseason alive skipped: ${e.message}`); return null; }
}

async function fetchPitcherHRStats(pids) {
  const stats = {};
  const BATCH = 6;
  const unique = [...new Set(pids)];
  for (let i = 0; i < unique.length; i += BATCH) {
    const batch = unique.slice(i, i + BATCH);
    await Promise.all(batch.map(async pid => {
      try {
        const res = await fetch(`${MLB}/people/${pid}/stats?stats=season&group=pitching&sportId=1`).then(r => r.json());
        const stat = res.stats?.[0]?.splits?.find(s => s.season === SEASON_YEAR)?.stat;
        if (!stat) return;
        stats[pid] = {
          hr: stat.homeRuns ?? 0, hr9: stat.homeRunsPer9 ?? null,
          k9: stat.strikeoutsPer9Inn ?? (ipToFloat(stat.inningsPitched) ? Math.round((stat.strikeOuts ?? 0) / ipToFloat(stat.inningsPitched) * 90) / 10 : null),
          // Strikeouts + walks per batter faced, for the Pitcher Ks / Pitcher Walks
          // tools. K% and BB% stabilize fast, so season rate is a solid base.
          k: stat.strikeOuts ?? 0, bb: stat.baseOnBalls ?? 0, bf: stat.battersFaced ?? null,
          bb9: stat.walksPer9Inn ?? (ipToFloat(stat.inningsPitched) ? Math.round((stat.baseOnBalls ?? 0) / ipToFloat(stat.inningsPitched) * 90) / 10 : null),
          ip: stat.inningsPitched ?? '0.0', era: stat.era ?? null,
          // pitches and strikes, for his ball rate on the Walks board — shown,
          // not priced: research/mlb_walks_discipline.py found it adds only when
          // the whole projection is refit, which mis-prices the top of the board
          pitches: stat.numberOfPitches ?? null, strikes: stat.strikes ?? null,
          gamesStarted: stat.gamesStarted ?? 0,
          gamesPlayed: stat.gamesPlayed ?? 0,
        };
      } catch (e) {}
    }));
  }
  // avgStartIP: how deep this guy goes when he STARTS. Swingmen and
  // reliever-openers bank most of their innings out of the pen, so season
  // IP / gamesStarted wildly overstates them (a 27-IP reliever with one
  // 2-inning start is not a 27-IP-per-start workhorse — it also hid them
  // from opener detection and handed them a max starter share). Anyone with
  // relief appearances on the season line gets his starts averaged from the
  // game log instead; pure starters keep the cheap division.
  //
  // avgStartBF rides along the same pass: how many batters he actually faces in
  // a start. The Ks/Walks tools used to derive that as avgStartIP x 4.3, but a
  // flat batters-per-inning constant is wrong twice over — the real league rate
  // is 4.242, and BF/IP isn't a pitcher trait worth modelling anyway (split-half
  // r = 0.29 across 129 arms, i.e. mostly noise). Averaging his BF per start
  // directly beats the IP route on every measure: MAE 2.73 vs 2.91 and RMSE 3.70
  // vs 3.92 over 3,258 walk-forward starts. It matters because the old route
  // overstated batters faced by ~0.6 a start (23.5 vs 22.9 actual), which
  // inflated ~Proj K enough to misprice the strikeout overs by 4-5 points; on
  // the replayed season it takes Over 5.5 from 4.8 points rich to 0.7 and Over
  // 6.5 from 4.4 rich to spot on.
  await Promise.all(Object.entries(stats).map(async ([pid, st]) => {
    if (!(st.gamesStarted > 0)) { st.avgStartIP = null; st.avgStartBF = null; return; }
    const naiveIP = ipToFloat(st.ip) / st.gamesStarted;
    const naiveBF = st.bf != null ? st.bf / st.gamesStarted : null;
    if (st.gamesPlayed <= st.gamesStarted) { st.avgStartIP = naiveIP; st.avgStartBF = naiveBF; return; }
    try {
      const res = await fetch(`${MLB}/people/${pid}/stats?stats=gameLog&group=pitching&season=${SEASON_YEAR}&sportId=1`).then(r => r.json());
      const starts = (res.stats?.[0]?.splits ?? []).filter(s => (s.stat?.gamesStarted ?? 0) > 0);
      st.avgStartIP = starts.length
        ? starts.reduce((a, s) => a + ipToFloat(s.stat.inningsPitched), 0) / starts.length
        : naiveIP; // game log empty — better than nothing
      const withBF = starts.filter(s => s.stat?.battersFaced != null);
      st.avgStartBF = withBF.length
        ? withBF.reduce((a, s) => a + s.stat.battersFaced, 0) / withBF.length
        : naiveBF;
    } catch (e) { st.avgStartIP = naiveIP; st.avgStartBF = naiveBF; }
  }));
  return stats;
}

// Team plate discipline (K% and BB% drawn) for the Pitcher Ks / Walks tools —
// "does this offense strike out / walk a lot?" One call for all 30 clubs. Keyed
// by team abbreviation; also returns league rates for the log5 blend.
async function fetchTeamOffense(teamIdToAbbr = {}) {
  try {
    const res = await fetch(`${MLB}/teams/stats?stats=season&group=hitting&season=${SEASON_YEAR}&sportId=1&gameType=R`).then(r => r.json());
    const splits = res.stats?.[0]?.splits ?? [];
    const teams = {};
    let totK = 0, totBB = 0, totPA = 0;
    for (const s of splits) {
      // The team-stats payload carries only { id, name, link } — no abbreviation —
      // so map the id to our abbr.
      const abbr = teamIdToAbbr[s.team?.id], st = s.stat;
      if (!abbr || !st?.plateAppearances) continue;
      const pa = st.plateAppearances, k = st.strikeOuts ?? 0, bb = st.baseOnBalls ?? 0;
      teams[abbr] = { pa, kPct: Math.round(k / pa * 1000) / 1000, bbPct: Math.round(bb / pa * 1000) / 1000 };
      totK += k; totBB += bb; totPA += pa;
    }
    const lg = totPA ? { kPct: Math.round(totK / totPA * 1000) / 1000, bbPct: Math.round(totBB / totPA * 1000) / 1000 } : { kPct: 0.22, bbPct: 0.083 };
    return { teams, lg };
  } catch (e) { return { teams: {}, lg: { kPct: 0.22, bbPct: 0.083 } }; }
}

// Per-batter K% / BB% so the Pitcher Ks/Walks tools can drill into a lineup and
// rank the individual bats most likely to whiff or walk. One leaderboard call;
// kept to hitters with enough PA to mean something (drops pitchers-batting and
// one-off callups). Keyed by pid → { k, bb, pa }.
async function fetchBatterDiscipline() {
  try {
    const res = await fetch(`${MLB}/stats?stats=season&group=hitting&season=${SEASON_YEAR}&sportId=1&gameType=R&limit=2000&playerPool=All`).then(r => r.json());
    const splits = res.stats?.[0]?.splits ?? [];
    const out = {};
    for (const s of splits) {
      const pid = s.player?.id, st = s.stat;
      if (!pid || !st?.plateAppearances || st.plateAppearances < 30) continue;
      out[String(pid)] = { k: st.strikeOuts ?? 0, bb: st.baseOnBalls ?? 0, pa: st.plateAppearances };
    }
    return out;
  } catch (e) { return {}; }
}

// ── Batter strikeouts and walks (research/mlb_batter_kbb.py) ─────────────
// Per-PA rates: batter (this season + half of last, shrunk K0B PA toward league)
// log5 the starter (same, K0P batters faced); league for the pen PAs (the pen's own
// rate added 0.0003 log loss: not worth a fetch). PAs: the slot's count
// distribution; the k-th PA of slot j is the (9(k-1)+j)-th batter his opponents
// face, so it's against the starter while that's within his usual batters faced
// (shrunk to 22; flat 22 tested as well). P(count >= m) mixes over the PA count.
// Walk-forward on 2026 (tuned on 2025): 1+ K logloss .6420 vs .6457 batter-only,
// .6684 league; calibrated within ~1pt per decile; 1+ BB .5962 vs .5983.
const BKBB = {
  k:  { K0B: 60,  K0P: 200 },
  bb: { K0B: 100, K0P: 200 },
  PREV_W: 0.5,
  // P(PA = 1..7 | slot), 2025 starters (research/mlb_batter_kbb.json)
  PA: {
    1: [0.0012, 0.0051, 0.0426, 0.4352, 0.4648, 0.0489, 0.0020],     2: [0.0031, 0.0061, 0.0458, 0.5177, 0.3894, 0.0361, 0.0018],
    3: [0.0029, 0.0086, 0.0546, 0.5799, 0.3286, 0.0248, 0.0006],     4: [0.0008, 0.0114, 0.0706, 0.6260, 0.2696, 0.0210, 0.0006],
    5: [0.0021, 0.0198, 0.1094, 0.6490, 0.2057, 0.0138, 0.0002],     6: [0.0035, 0.0361, 0.1595, 0.6337, 0.1590, 0.0079, 0.0002],
    7: [0.0025, 0.0514, 0.2310, 0.5870, 0.1213, 0.0068, 0.0000],     8: [0.0022, 0.0670, 0.3138, 0.5208, 0.0902, 0.0058, 0.0002],
    9: [0.0045, 0.1070, 0.3773, 0.4449, 0.0620, 0.0041, 0.0002],
  },
};
async function fetchSeasonCounts(season, group) {
  try {
    const res = await fetch(`${MLB}/stats?stats=season&group=${group}&season=${season}&sportId=1&gameType=R&limit=3000&playerPool=All`).then(r => r.json());
    const out = {};
    for (const s of res.stats?.[0]?.splits ?? []) {
      const pid = s.player?.id, st = s.stat; if (!pid || !st) continue;
      out[String(pid)] = group === 'hitting'
        ? { k: st.strikeOuts ?? 0, bb: st.baseOnBalls ?? 0, pa: st.plateAppearances ?? 0 }
        : { k: st.strikeOuts ?? 0, bb: st.baseOnBalls ?? 0, bf: st.battersFaced ?? 0, gs: st.gamesStarted ?? 0 };
    }
    return out;
  } catch (e) { return {}; }
}
/** P(X >= m) for m = 1..M: nSp PAs at pSp plus nPen at pPen, both binomial. */
function bkbbAtLeast(nSp, pSp, nPen, pPen, M) {
  const pmf = (n, p) => { const out = [Math.pow(1 - p, n)]; for (let k = 1; k <= n; k++) out.push(out[k - 1] * (n - k + 1) / k * p / (1 - p)); return out; };
  const a = pmf(nSp, pSp), b = pmf(nPen, pPen), tot = new Array(a.length + b.length).fill(0);
  a.forEach((x, i) => b.forEach((y, j) => { tot[i + j] += x * y; }));
  const res = []; let below = 0;
  for (let m = 1; m <= M; m++) { below += tot[m - 1] ?? 0; res.push(Math.max(0, 1 - below)); }
  return res;
}
async function computeBatterKBB(todaySchedule, pitcherStats, batterDiscipline, batMetaMap, injuryStatus) {
  try {
    const prevYear = String(+SEASON_YEAR - 1);
    const [prevBat, prevPit] = await Promise.all([fetchSeasonCounts(prevYear, 'hitting'), fetchSeasonCounts(prevYear, 'pitching')]);
    const W = BKBB.PREV_W, sum = (o, k) => Object.values(o).reduce((t, x) => t + (x[k] ?? 0), 0);
    const lgN = sum(batterDiscipline, 'pa') + W * sum(prevBat, 'pa');
    if (!(lgN > 0)) return [];
    const lg = { k: (sum(batterDiscipline, 'k') + W * sum(prevBat, 'k')) / lgN, bb: (sum(batterDiscipline, 'bb') + W * sum(prevBat, 'bb')) / lgN };
    const log5 = (b, p, l) => { const num = b * p / l; return num / (num + (1 - b) * (1 - p) / (1 - l)); };
    const shr = (cur, prv, cnt, n, K0, l) => ((cur?.[cnt] ?? 0) + W * (prv?.[cnt] ?? 0) + K0 * l) / ((cur?.[n] ?? 0) + W * (prv?.[n] ?? 0) + K0);
    const rows = [];
    for (const g of todaySchedule) {
      for (const [me, opp] of [[g.home, g.away], [g.away, g.home]]) {
        const spid = opp.probablePitcherId ? String(opp.probablePitcherId) : null;
        if (!spid) continue;
        const ps = pitcherStats[spid] || {}, pp = prevPit[spid];
        const cur = { k: ps.k ?? 0, bb: ps.bb ?? 0, bf: ps.bf ?? 0 };
        // his usual batters faced per start, shrunk to 22; an announced opener covers only his stint
        // (a flat 22 tested as good: this is a small refinement, not a driver)
        const gs = ps.gamesStarted ?? 0;
        const bf = opp.openerIP ? opp.openerIP * 4.242 : ((ps.avgStartBF ?? 22) * gs + 5 * 22) / (gs + 5);
        const posted = me.lineup?.length > 0;
        const bats = lineupForSide(me, batMetaMap, injuryStatus, 0).filter(p => p.position !== 'P').map(p => ({ pid: String(p.pid), order: p.order || 0 }));
        for (const { pid, order } of bats) {
          if (injuryStatus[pid]) continue;
          const bd = batterDiscipline[pid], bp = prevBat[pid];
          if ((bd?.pa ?? 0) + W * (bp?.pa ?? 0) < 30) continue;            // research floor: 30 PA of history
          const slot = order >= 1 && order <= 9 ? order : 5;
          const out = {};
          for (const which of ['k', 'bb']) {
            const { K0B, K0P } = BKBB[which];
            const b = shr(bd, bp, which, 'pa', K0B, lg[which]), s = shr(cur, pp, which, 'bf', K0P, lg[which]);
            const pSp = log5(b, s, lg[which]), pPen = b;               // pen PAs: the batter vs a league-average pen
            const M = which === 'k' ? 3 : 2, at = new Array(M).fill(0);
            let exp = 0;
            BKBB.PA[slot].forEach((w, i) => {
              const n = i + 1;
              let nSp = 0; for (let k = 1; k <= n; k++) if (9 * (k - 1) + slot <= bf) nSp++;
              bkbbAtLeast(nSp, pSp, n - nSp, pPen, M).forEach((v, m) => { at[m] += w * v; });
              exp += w * (nSp * pSp + (n - nSp) * pPen);
            });
            out[which] = at.map(v => Math.round(v * 10000) / 10000);
            out[which + 'Exp'] = Math.round(exp * 1000) / 1000;
            out[which + 'Rate'] = { bat: Math.round(b * 1000) / 1000, sp: Math.round(s * 1000) / 1000, pa: Math.round(pSp * 1000) / 1000 };
          }
          rows.push({ pid, name: playerNames[pid] || pid, team: me.teamAbbr, opp: opp.teamAbbr, spid, spName: playerNames[spid] || opp.probablePitcher || spid,
                      slot: order >= 1 && order <= 9 ? order : null, projected: !posted, start: g.gameDate, ...out });
        }
      }
    }
    return rows;
  } catch (e) { console.warn('batter K/BB failed:', e.message); return []; }
}

// ── 2+ HRs and the game's first homer (research/mlb_hr_multi.py) ─────────
// Both come off the HR model's P(1+). Per-PA rate q: P(1+) = 1 - sum_n w_n (1-q)^n
// over his slot's PA distribution; P(2+) from the same mix. First homer: both
// posted lineups, half-innings of 3-12 PAs (2025's distribution), the order
// carrying over, each PA a homer at the batter's q; a seeded simulation per game.
// Walk-forward Aug-Sep 2026: 2+ predicted 0.62% vs 0.64% actual (logloss .03754
// vs .03848 base); first homer 4.99% vs 4.86% per bat, calibrated, beating the
// naive P(any) x share split (.19039 vs .19057); no homer 10.2% vs 10.3%.
const HR_HALF_PA = { 3: 0.3823, 4: 0.2853, 5: 0.1712, 6: 0.0884, 7: 0.0397, 8: 0.0191, 9: 0.0079, 10: 0.0034, 11: 0.0016, 12: 0.0011 };
const HR_DEFAULT_P = 0.05;   // a lineup bat the HR model didn't price (little power): still takes his turns
const HR_SIMS = 20000;
function hrPerPA(p1, slot) {
  const W = BKBB.PA[slot] || BKBB.PA[5];
  let lo = 0, hi = 0.5;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    const f = 1 - W.reduce((t, w, j) => t + w * Math.pow(1 - mid, j + 1), 0);
    if (f > p1) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}
function hrTwoPlus(q, slot) {
  const W = BKBB.PA[slot] || BKBB.PA[5];
  let p0 = 0, p1 = 0;
  W.forEach((w, j) => { const n = j + 1; p0 += w * Math.pow(1 - q, n); p1 += w * n * q * Math.pow(1 - q, n - 1); });
  return Math.max(0, 1 - p0 - p1);
}
function seededRandom(seed) {            // mulberry32: the same game prices the same on every build
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** Adds p2HR (every priced bat) and pFirstHR (bats in games with both lineups posted); returns { gamePk: { pNoHR } }. */
function computeHRMulti(rowSets, todaySchedule) {
  const p1Of = new Map();
  for (const rows of rowSets) for (const r of rows) if (r.pHR > 0) p1Of.set(String(r.pid), { p: r.pHR, slot: r.lineupOrder >= 1 && r.lineupOrder <= 9 ? r.lineupOrder : 5 });
  const out = new Map();
  for (const [pid, { p, slot }] of p1Of) out.set(pid, { p2HR: Math.round(hrTwoPlus(hrPerPA(p, slot), slot) * 10000) / 10000 });
  const halves = Object.entries(HR_HALF_PA).map(([n, w]) => [+n, w]);
  const games = {};
  for (const g of todaySchedule) {
    const sides = [g.away, g.home].map(t => (t.lineup || []).filter(x => x.position !== 'P' && x.order >= 1 && x.order <= 9).sort((a, b) => a.order - b.order));
    if (sides.some(s => s.length !== 9)) continue;                     // the order decides who bats first: posted lineups only
    const q = sides.map(s => s.map(x => hrPerPA(p1Of.get(String(x.pid))?.p ?? HR_DEFAULT_P, x.order)));
    const rnd = seededRandom(g.gamePk || 1), counts = new Array(19).fill(0);
    const half = () => { let u = rnd(); for (const [n, w] of halves) { if ((u -= w) <= 0) return n; } return 4; };
    for (let sim = 0; sim < HR_SIMS; sim++) {
      const pos = [0, 0]; let first = -1;
      outer: for (let inning = 0; inning < 9; inning++) for (let side = 0; side < 2; side++) {
        const n = half();
        for (let k = 0; k < n; k++) { const i = (pos[side] + k) % 9; if (rnd() < q[side][i]) { first = i + 9 * side; break outer; } }
        pos[side] = (pos[side] + n) % 9;
      }
      counts[first + 1]++;
    }
    games[g.gamePk] = { pNoHR: Math.round(counts[0] / HR_SIMS * 10000) / 10000 };
    sides.forEach((s, side) => s.forEach((x, i) => {
      const e = out.get(String(x.pid)) || {}; e.pFirstHR = Math.round(counts[1 + i + 9 * side] / HR_SIMS * 10000) / 10000; out.set(String(x.pid), e);
    }));
  }
  for (const rows of rowSets) for (const r of rows) { const e = out.get(String(r.pid)); if (e) Object.assign(r, e); }
  return games;
}

// ── Opener / bulk-arm detection ─────────────────────────────────────────
// Some teams run "the opener": a reliever starts the 1st, then a rotation
// arm throws the bulk innings (WSH 7/4: Palmquist 1 IP, then Littell 6 IP).
// The announced probable is then nearly meaningless as the matchup — he
// covers an inning while an unannounced arm covers five or six, and that
// bulk arm is excluded from the bullpen scan by design (he's a rotation
// guy, BULLPEN_MAX_STARTS drops him). Without this, an opener day scores
// the wrong pitcher AND the wrong pen.
//
// Opener signal: today's probable has 2+ starts but averages ≤3 IP per
// start — AND his team has actually shown the piggyback pattern recently
// (a relief outing of 10+ outs in their last games). The second condition
// keeps a legit young starter with two short blowup starts from being
// mislabeled.
//
// Likely bulk arm: rotation-type pitchers (2+ GS, 3+ IP per appearance
// season-long) on the active roster who aren't a probable today or in the
// next few days, and are rested 4+ days — bulk guys run on rotation rest,
// so "whose turn is it" ≈ "who's been down the longest". Proven recent
// bulk outings rank first, then days of rest. Verified against WSH 7/4:
// picks Littell (6 days rest) over Mikolas/Cavalli, with Alvarez (proven
// bulk but only 3 days rest) correctly excluded.
const OPENER_MAX_AVG_IP  = 3.0;
const OPENER_MIN_STARTS  = 2;
const BULK_MIN_OUTS      = 10; // 3.1+ IP in relief = a bulk outing
const BULK_MIN_REST_DAYS = 4;
const BULK_SCAN_GAMES    = 10; // recent completed games to scan per team
// Hand-entered pitching plans the feeds can't see: an announced opener /
// bullpen game (mlb/pitching-overrides.json — [{ date, team, openerIP, bulk?,
// bulkIP?, why }]). The listed starter covers openerIP innings (his share of
// the HR blend, and the batters the K / walk boards price him for), the bulk
// arm bulkIP, the pen the rest. Keyed by game date, so an entry lapses by itself.
//   2026-09-29 WC G1: PHI opens with Luzardo into Painter; HOU goes to the pen
//   behind Blubaugh — detectOpenerBulk flags neither (Luzardo is a 6-inning
//   starter; Blubaugh has no starts, so he'd have got the flat 55% share).
async function applyPitchingOverrides(todaySchedule, openerBulk) {
  const fs = await import('node:fs');
  let list = [];
  try { list = JSON.parse(fs.readFileSync(new URL('../mlb/pitching-overrides.json', import.meta.url), 'utf8')); } catch (e) { return; }
  const date = todayET();
  for (const o of list) {
    if (o.date !== date) continue;
    const side = todaySchedule.flatMap(g => [g.home, g.away]).find(x => x.teamAbbr === o.team);
    if (!side) continue;
    side.openerIP = o.openerIP;
    let bulk = null;
    if (o.bulk) {
      try {
        const p = (await fetch(`${MLB}/people/${o.bulk}?hydrate=stats(group=[pitching],type=[season])`).then(r => r.json())).people?.[0];
        bulk = { pid: String(o.bulk), name: p?.fullName ?? String(o.bulk), hand: p?.pitchHand?.code ?? null,
                 ipPerApp: o.bulkIP, restDays: null, provenBulk: false, manual: true };
      } catch (e) { bulk = { pid: String(o.bulk), name: String(o.bulk), hand: null, ipPerApp: o.bulkIP, restDays: null, provenBulk: false, manual: true }; }
    }
    openerBulk[o.team] = { openerLikely: true, openerIP: o.openerIP, bulk, why: o.why || null };
    console.log(`Pitching override: ${o.team} ${side.probablePitcher ?? '?'} opens (${o.openerIP} IP)${bulk ? ` into ${bulk.name} (${o.bulkIP} IP)` : ', then the pen'} — ${o.why || ''}`);
  }
}
async function detectOpenerBulk(todaySchedule, pitcherStats) {
  const out = {}; // teamAbbr -> { openerLikely: true, bulk: {...} | null }
  const todayProbables = new Set(
    todaySchedule.flatMap(g => [g.home.probablePitcherId, g.away.probablePitcherId]).filter(Boolean)
  );

  const openerSides = [];
  for (const g of todaySchedule) {
    for (const s of [g.home, g.away]) {
      const st = s.probablePitcherId ? pitcherStats[s.probablePitcherId] : null;
      if (!st || (st.gamesStarted ?? 0) < OPENER_MIN_STARTS || !s.teamId) continue;
      if ((st.avgStartIP ?? Infinity) <= OPENER_MAX_AVG_IP) openerSides.push(s);
    }
  }

  for (const side of openerSides) {
    try {
      const tid = side.teamId, today = todayET();
      const fmt = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
      // One schedule call covers both needs: recent finals (bulk-pattern scan,
      // last-outing dates) and upcoming probables (whose turn it ISN'T).
      const sched = await fetch(`${MLB}/schedule?sportId=1&teamId=${tid}&startDate=${fmt(Date.now() - 16 * 86400000)}&endDate=${fmt(Date.now() + 5 * 86400000)}&gameType=R&hydrate=probablePitcher`).then(r => r.json());
      const games = (sched.dates ?? []).flatMap(d => d.games);

      const upcomingProbables = new Set();
      for (const g of games) {
        if (g.officialDate <= today) continue;
        for (const s of ['home', 'away']) {
          if (g.teams?.[s]?.team?.id === tid && g.teams[s].probablePitcher?.id)
            upcomingProbables.add(String(g.teams[s].probablePitcher.id));
        }
      }

      const finals = games
        .filter(g => g.status?.detailedState === 'Final' && g.officialDate < today)
        .slice(-BULK_SCAN_GAMES);
      const lastOuting = {};  // pid -> most recent date pitched
      const bulkOutings = {}; // pid -> most recent 10+ out relief outing
      for (const g of finals) {
        try {
          const box = await fetch(`${MLB}/game/${g.gamePk}/boxscore`).then(r => r.json());
          const t = box.teams.home.team.id === tid ? box.teams.home : box.teams.away;
          for (const id of t.pitchers ?? []) {
            const st = t.players?.[`ID${id}`]?.stats?.pitching ?? {};
            const pid = String(id);
            if (!lastOuting[pid] || g.officialDate > lastOuting[pid]) lastOuting[pid] = g.officialDate;
            if (!(st.gamesStarted > 0) && (st.outs ?? 0) >= BULK_MIN_OUTS) {
              if (!bulkOutings[pid] || g.officialDate > bulkOutings[pid]) bulkOutings[pid] = g.officialDate;
            }
          }
        } catch { /* skip unreadable boxscore */ }
      }
      if (!Object.keys(bulkOutings).length) continue; // no piggyback history — don't flag

      const roster = await fetch(`${MLB}/teams/${tid}/roster?rosterType=active&hydrate=person(pitchHand)`).then(r => r.json());
      const arms = (roster.roster ?? []).filter(x => x.position?.code === '1');
      const armMeta = {};
      for (const x of arms) armMeta[String(x.person.id)] = { name: x.person.fullName, hand: x.person.pitchHand?.code ?? null };
      const armIds = Object.keys(armMeta);
      const seasonRes = armIds.length
        ? await fetch(`${MLB}/people?personIds=${armIds.join(',')}&hydrate=stats(group=[pitching],type=[season])`).then(r => r.json())
        : { people: [] };

      const candidates = [];
      for (const p of seasonRes.people ?? []) {
        const pid = String(p.id);
        const st = p.stats?.[0]?.splits?.find(s => s.season === SEASON_YEAR)?.stat;
        if (!st) continue;
        const gp = st.gamesPlayed ?? 0;
        const ipPerApp = gp ? ipToFloat(st.inningsPitched) / gp : 0;
        if ((st.gamesStarted ?? 0) < 2 || ipPerApp < 3) continue;       // not a rotation-type arm
        if (todayProbables.has(pid) || upcomingProbables.has(pid)) continue; // his turn is another day
        const restDays = lastOuting[pid] ? daysSince(lastOuting[pid]) : null; // null = no outing in scan window
        if (restDays != null && restDays < BULK_MIN_REST_DAYS) continue;
        candidates.push({
          pid, name: armMeta[pid]?.name ?? p.fullName, hand: armMeta[pid]?.hand ?? null,
          ipPerApp: Math.round(ipPerApp * 10) / 10, restDays,
          provenBulk: !!bulkOutings[pid],
        });
      }
      candidates.sort((a, b) => (b.provenBulk - a.provenBulk) || ((b.restDays ?? 99) - (a.restDays ?? 99)));
      out[side.teamAbbr] = { openerLikely: true, bulk: candidates[0] ?? null };
      console.log(`Opener flagged: ${side.teamAbbr} (${side.probablePitcher}) — likely bulk arm: ${candidates[0]?.name ?? 'unknown'}`);
    } catch { /* leave team unflagged on any failure */ }
  }
  return out;
}

// Pitch-type mix from Statcast, for relief-arm scouting on the Schedule tab.
// Chunked at 15 pitchers per request rather than one big batch — testing
// showed the CSV export silently truncates around ~25k rows when too many
// pitchers_lookup params are combined with a full-season date range (no
// error, just quietly missing data), so this keeps each request's row count
// comfortably under that ceiling instead of guessing it'll be fine.
// Each pitcher contributes ~1500-2400 unfiltered pitch rows per season, so a
// batch of 15 busy arms (~25k+ rows) blows Savant's 25,000-row cap and silently
// truncates the OLDEST games (see the fetchBattedBalls note). The overall top-3
// mix tolerated that, but the by-side split needs COMPLETE data to get accurate
// L/R pitch counts — a truncated batch made established starters (Eovaldi, H.
// Brown) fall back to their overall mix despite 300-900 pitches vs a side. Keep
// batches small enough (~15k rows worst case) that no batch ever truncates.
const PITCH_MIX_BATCH = 6;
// Top-5 pitch types (by usage%) from a { pitchName -> count } tally — enough to
// show a starter's whole real arsenal, so a low-usage pitch a batter happens to
// crush isn't hidden (and the synergy score sees it too).
function topPitchMix(countObj) {
  const total = Object.values(countObj).reduce((a, b) => a + b, 0);
  if (!total) return [];
  return Object.entries(countObj)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, n]) => ({ name, pct: Math.round(100 * n / total) }));
}
// One side's pitch-name tally ({ pid -> {name->count} }) for a chunk of
// pitchers, filtered server-side by batter handedness (batter_stands=L|R) so
// every row is unambiguously that side — no dependence on parsing the mixed
// CSV's per-row `stand` column, which the CI runner sometimes got as a partial
// body (leaving splits empty while the overall mix still populated).
async function fetchPitchMixSide(chunk, stands) {
  const lookup = chunk.map(pid => `&pitchers_lookup%5B%5D=${pid}`).join('');
  const url = `https://baseballsavant.mlb.com/statcast_search/csv?all=true&hfGT=R%7C&hfSea=${SEASON_YEAR}%7C` +
    `&batter_stands=${stands}&player_type=pitcher&game_date_gt=${SEASON_START}&game_date_lt=${todayET()}` +
    `&group_by=name&min_pitches=0&min_results=0&type=details${lookup}`;
  const text = await savantFetch(url);
  const counts = {}, stuff = {};
  if (text) for (const row of parseCsv(text)) {
    const pid = row.pitcher, name = row.pitch_name;
    if (!pid || !name) continue;
    (counts[pid] ??= {})[name] = (counts[pid][name] ?? 0) + 1;
    // Stuff, from the same rows: 4-seam velo (over every fastball) + hard-hit%
    // allowed (over batted balls, rows that carry a launch_speed).
    const s = (stuff[pid] ??= { vSum: 0, vN: 0, hvSum: 0, hvN: 0, hard: 0, brl: 0, bbe: 0 });
    const velo = parseFloat(row.release_speed);
    if (name === '4-Seam Fastball' && !isNaN(velo)) { s.vSum += velo; s.vN++; }
    // the odds' velo (research/mlb_hr_factors.py): 4-seams and sinkers together
    if ((name === '4-Seam Fastball' || name === 'Sinker' || name === '2-Seam Fastball') && !isNaN(velo)) { s.hvSum += velo; s.hvN++; }
    const ev = parseFloat(row.launch_speed);
    if (!isNaN(ev)) { s.bbe++; if (ev >= 95) s.hard++; if (row.launch_speed_angle === '6') s.brl++; }
  }
  return { counts, stuff };
}
// A pitcher's arsenal, overall AND split by batter side. Pitchers attack lefties
// and righties with materially different mixes — across the league's top arms the
// L-vs-R usage reshuffles ~27% of the arsenal on average (Cristopher Sánchez
// throws RHB 47% changeups but LHB 60% sinkers; Skenes leans a sweeper vs RHB and
// a change/splitter vs LHB). Matching a batter's HR-by-pitch profile against the
// side he'll actually see is sharper than against the blended overall mix.
// Fetched per side (batter_stands), chunks sequential — the older all-at-once
// concurrent mixed fetch got throttled into partial responses on the CI runner,
// silently emptying splits for established starters. `all` = L + R (every pitch
// has a batter side), so no third request is needed.
async function fetchPitchMix(pids) {
  const chunks = [];
  for (let i = 0; i < pids.length; i += PITCH_MIX_BATCH) chunks.push(pids.slice(i, i + PITCH_MIX_BATCH));
  const byPid = {}; // pid -> { L:{name->n}, R:{name->n} }
  const stuffRaw = {}; // pid -> { vSum, vN, hard, brl, bbe } aggregated across both sides
  for (const chunk of chunks) {
    const [lc, rc] = await Promise.all([fetchPitchMixSide(chunk, 'L'), fetchPitchMixSide(chunk, 'R')]);
    for (const pid of chunk) {
      byPid[pid] = { L: lc.counts[pid] ?? {}, R: rc.counts[pid] ?? {} };
      const agg = (stuffRaw[pid] ??= { vSum: 0, vN: 0, hvSum: 0, hvN: 0, hard: 0, brl: 0, bbe: 0 });
      for (const src of [lc.stuff[pid], rc.stuff[pid]]) if (src) { agg.vSum += src.vSum; agg.vN += src.vN; agg.hvSum += src.hvSum; agg.hvN += src.hvN; agg.hard += src.hard; agg.brl += src.brl; agg.bbe += src.bbe; }
    }
  }
  const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
  const mix = {};
  for (const pid of Object.keys(byPid)) {
    const { L, R } = byPid[pid];
    if (!sum(L) && !sum(R)) continue; // no data at all — leave undefined so callers fall back
    const all = { ...L };
    for (const [name, n] of Object.entries(R)) all[name] = (all[name] ?? 0) + n;
    mix[pid] = {
      all: topPitchMix(all),
      L: topPitchMix(L), nL: sum(L),
      R: topPitchMix(R), nR: sum(R),
    };
  }
  const stuff = {};
  for (const pid in stuffRaw) {
    const s = stuffRaw[pid];
    stuff[pid] = { fbVelo: s.vN ? s.vSum / s.vN : null, fbN: s.vN, hrVelo: s.hvN ? s.hvSum / s.hvN : null, hrVeloN: s.hvN,
                   hardPct: s.bbe ? s.hard / s.bbe : null, barrelPct: s.bbe ? s.brl / s.bbe : null, bbe: s.bbe };
  }
  return { mix, stuff };
}

// Bullpen scouting for today's games: who a team typically brings in once the
// starter's pulled, their handedness, what they throw, and whether they're
// fresh or were just worked the day before.
//
// "Typical reliever" = active roster, a real sample of appearances (a 1-2 game
// guy is a recent call-up, not yet a typical pen arm), and — the important
// part — no more than a handful of starts. A flat "zero starts" excludes real
// relievers who took a spot start (Brad Lord: 1 GS, 25 relief apps, 6 holds is
// plainly bullpen), so instead we allow up to BULLPEN_MAX_STARTS. That keeps
// spot-starters while still dropping rotation regulars and openers — a team's
// opener (e.g. WSH's Poulin "starting for Littell" with 10 GS) is in the
// rotation cycle, not the available pen, and matches RotoWire's own list
// exactly for WSH (7/7). Today's probable starters are excluded outright as a
// safety net for a low-start swingman who happens to open today. Trimmed to the
// busiest arms per team (saves+holds, then games) to cap payload.
const BULLPEN_MIN_GAMES   = 3;
const BULLPEN_MAX_STARTS   = 3;
const BULLPEN_MAX_PER_TEAM = 8;
async function fetchBullpens(todaySchedule, teamIdToAbbr) {
  try {
    const teamIds = new Set();
    for (const g of todaySchedule) {
      if (g.home.teamId) teamIds.add(g.home.teamId);
      if (g.away.teamId) teamIds.add(g.away.teamId);
    }
    if (!teamIds.size) return {};

    // Today's probable starters — excluded from their own pen even if they'd
    // otherwise pass the start threshold (e.g. a low-start opener starting today).
    const probableStarterIds = new Set(
      todaySchedule.flatMap(g => [g.home.probablePitcherId, g.away.probablePitcherId])
        .filter(Boolean).map(String)
    );

    const rosters = await Promise.all([...teamIds].map(async tid => {
      try {
        const r = await fetch(`${MLB}/teams/${tid}/roster?rosterType=active&hydrate=person(pitchHand)`).then(r => r.json());
        return { tid, pitchers: (r.roster ?? []).filter(x => x.position?.code === '1') };
      } catch (e) { return { tid, pitchers: [] }; }
    }));
    const meta = {}; // pid -> { name, hand, teamId }
    for (const { tid, pitchers } of rosters) {
      for (const x of pitchers) meta[x.person.id] = { name: x.person.fullName, hand: x.person.pitchHand?.code ?? null, teamId: tid };
    }
    const allIds = Object.keys(meta);
    if (!allIds.length) return {};

    // One batched call for every pitcher on every active roster playing
    // today — this endpoint handles 300+ personIds in a single request fine
    // (confirmed by testing), unlike the Statcast CSV export above.
    const seasonRes = await fetch(`${MLB}/people?personIds=${allIds.join(',')}&hydrate=stats(group=[pitching],type=[season])`).then(r => r.json());
    const relievers = [];
    for (const p of seasonRes.people ?? []) {
      const stat = p.stats?.[0]?.splits?.find(s => s.season === SEASON_YEAR)?.stat;
      if (!stat || (stat.gamesStarted ?? 0) > BULLPEN_MAX_STARTS || (stat.gamesPlayed ?? 0) < BULLPEN_MIN_GAMES) continue;
      if (probableStarterIds.has(String(p.id))) continue; // starting today — not available in relief
      relievers.push({ pid: String(p.id), gamesPitched: stat.gamesPlayed, holds: stat.holds ?? 0, saves: stat.saves ?? 0, era: stat.era ?? null, inningsPitched: parseFloat(stat.inningsPitched) || 0 });
    }
    relievers.sort((a, b) => (b.saves + b.holds) - (a.saves + a.holds) || b.gamesPitched - a.gamesPitched);
    const byTeam = {};
    for (const r of relievers) (byTeam[meta[r.pid].teamId] ??= []).push(r);
    const trimmed = [];
    for (const tid of Object.keys(byTeam)) trimmed.push(...byTeam[tid].slice(0, BULLPEN_MAX_PER_TEAM));
    if (!trimmed.length) return {};
    const trimmedIds = trimmed.map(r => r.pid);

    // Last outing only — the gameLog hydrate returns every game of the
    // season per pitcher (multiple MB for 100+ arms), so pull the most
    // recent split and let the rest get garbage-collected immediately rather
    // than holding onto it or shipping it to the client.
    const gameLogRes = await fetch(`${MLB}/people?personIds=${trimmedIds.join(',')}&hydrate=stats(group=[pitching],type=[gameLog])`).then(r => r.json());
    const lastOuting = {};
    for (const p of gameLogRes.people ?? []) {
      const splits = p.stats?.[0]?.splits ?? [];
      const last = splits[splits.length - 1];
      if (last) lastOuting[String(p.id)] = { date: last.date, pitches: last.stat?.numberOfPitches ?? null };
    }

    const pitchMix = await fetchPitchMix(trimmedIds);

    const out = {};
    for (const r of trimmed) {
      const m = meta[r.pid];
      const abbr = teamIdToAbbr[m.teamId];
      if (!abbr) continue;
      (out[abbr] ??= []).push({
        pid: r.pid, name: m.name, hand: m.hand,
        era: r.era, saves: r.saves, holds: r.holds, gamesPitched: r.gamesPitched, inningsPitched: r.inningsPitched,
        lastOuting: lastOuting[r.pid] ?? null,
        // Relievers face far fewer batters per side than starters — keep them on
        // the overall mix rather than a noisy L/R split (the pen is a weighted,
        // secondary component of the blend anyway).
        pitchMix: pitchMix[r.pid]?.all ?? [],
      });
    }
    for (const abbr of Object.keys(out)) assignBullpenRoles(out[abbr]);
    return out;
  } catch (e) { return {}; }
}

// Assign a realistic role to each arm, RELATIVE to its own team's pen. The old
// flat "saves >= 3 → Closer / holds >= 3 → Setup" tagged every spot-save arm,
// so teams showed 2-3 "closers" and nobody as middle/long relief. Now:
//   Closer — the team's lone save leader (with a closer-sized save count)
//   Setup  — the top holds arms behind him (8th-inning, high-leverage)
//   Long   — multi-inning arms (innings per appearance well above one)
//   Middle — everyone else: standard 5th-7th middle relief (the common case)
// Rank-based where it can be, so it stays sane at any point in the season.
function assignBullpenRoles(pen) {
  if (!pen.length) return;
  let leader = pen[0];
  for (const r of pen) if (r.saves > leader.saves) leader = r;
  const closerPid = leader.saves >= 4 ? leader.pid : null;
  const setupPids = new Set(
    pen.filter(r => r.pid !== closerPid && r.holds >= 4)
       .sort((a, b) => b.holds - a.holds)
       .slice(0, 2)
       .map(r => r.pid)
  );
  for (const r of pen) {
    const ipa = r.gamesPitched ? r.inningsPitched / r.gamesPitched : 0;
    r.role = r.pid === closerPid ? 'Closer'
           : setupPids.has(r.pid) ? 'Setup'
           : ipa >= 1.8           ? 'Long'
           : 'Middle';
  }
}

// MLB's transactions feed can lag the actual roster move by hours — a call-up
// reported by beat writers in the morning sometimes doesn't post there until
// the player physically arrives at the park. Today's official starting
// lineups are a faster, equally official signal: anyone batting today with
// zero box-score appearances all season is, almost by definition, a
// brand-new call-up, transaction or not.
function lineupNewcomersFrom(todaySchedule) {
  const newcomers = [], date = todayET();
  for (const g of todaySchedule) {
    for (const side of [g.home, g.away]) {
      for (const p of side.lineup) {
        if (p.position === 'P') continue; // pitchers can't homer
        if (playerNames[p.pid]) continue; // already has a box-score appearance this season — not a newcomer
        newcomers.push({ pid: p.pid, name: p.name, toTeam: side.teamAbbr || side.teamName, date });
      }
    }
  }
  return newcomers;
}

async function fetchMinorLeaguePedigree(pid) {
  const pedigree = {};
  for (const [key, sportId] of Object.entries(MINOR_SPORT_IDS)) {
    try {
      const res = await fetch(`${MLB}/people/${pid}/stats?stats=yearByYear&group=hitting&sportId=${sportId}`).then(r => r.json());
      const splits = res.stats?.[0]?.splits ?? [];
      const thisSeason = splits.find(s => s.season === SEASON_YEAR);
      if (!thisSeason) continue; // no current-season record at this level — stale prior-year stats aren't useful context
      pedigree[key] = {
        season: thisSeason.season, team: thisSeason.team?.name ?? '',
        games: thisSeason.stat.gamesPlayed, abs: thisSeason.stat.atBats, hrs: thisSeason.stat.homeRuns,
        avg: thisSeason.stat.avg, ops: thisSeason.stat.ops,
      };
    } catch (e) {}
  }
  return pedigree;
}

async function attachPedigree(rows) {
  const BATCH = 6;
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    await Promise.all(batch.map(async row => { row.milb = await fetchMinorLeaguePedigree(row.pid); }));
  }
}

async function computeProspects(todaySchedule, teamIdToAbbr, prevProspectWatch = {}, prevProspectHistory = []) {
  const seasonBatterIds = Object.keys(playerNames);
  const { callUps: selections, sentDownByPid } = await fetchRecentRosterMoves(PROSPECT_LOOKBACK_DAYS, teamIdToAbbr);
  const selectionByPid = {};
  for (const s of selections) selectionByPid[s.pid] = s; // later selections overwrite earlier ones

  // Fill in anyone starting today that the transactions feed hasn't caught up
  // to yet — only if there's no real transaction for them already, since the
  // actual transaction (when it exists) has more reliable fromTeam/date info.
  const lineupNewcomers = lineupNewcomersFrom(todaySchedule);
  for (const n of lineupNewcomers) if (!selectionByPid[n.pid]) selectionByPid[n.pid] = n;

  const allIds = new Set([...seasonBatterIds, ...Object.keys(selectionByPid)]);
  const peopleInfo = await fetchPeopleInfo([...allIds]);

  // ── Eligible callup pool ──────────────────────────────────────────────
  // Rookie, non-pitcher, recently called up, with a real AAA/AA power pedigree
  // UNDER the AB/HR cutoff. The bulk of call-ups are glove-first bats with no
  // homer upside; they're dropped here rather than shown and never going deep.
  const abPerHR = level => (level && level.hrs) ? level.abs / level.hrs : null;
  const candidates = [];
  for (const [pid, sel] of Object.entries(selectionByPid)) {
    const info = peopleInfo[pid];
    if (info?.positionCode === '1') continue;                    // pitcher — can't homer
    const isRookie = !info?.debutDate || info.debutDate >= SEASON_START;
    if (!isRookie) continue;                                     // established recall, not a prospect
    candidates.push({
      pid, name: playerNames[pid] || info?.fullName || sel.name,
      team: playerTeams[pid] || sel.toTeam, fromTeam: sel.fromTeam,
      callupDate: sel.date, debutDate: info?.debutDate ?? null,
      status: info?.debutDate ? 'debuted' : 'selected',
    });
  }
  await attachPedigree(candidates);
  for (const c of candidates) c.milbAbPerHR = abPerHR(c.milb.aaa ?? c.milb.aa);
  const eligByPid = {};
  for (const c of candidates) {
    if (!(c.milb.aaa || c.milb.aa)) continue;                    // no current-season minors record to judge by
    if (c.milbAbPerHR == null || c.milbAbPerHR > PROSPECT_MAX_AB_PER_HR) continue; // too little power to bother
    eligByPid[c.pid] = c;
  }

  // ── Callup tracker ────────────────────────────────────────────────────
  // From his callup date, watch a rookie until he homers (graduates, with the
  // days he waited) or leaves the pool. A guy optioned back down before homering
  // is CENSORED — dropped with no record — since he never got his full shot;
  // only those who stayed up and either went deep or are still waiting count.
  // Send-downs are caught explicitly (the transactions feed) and by proxy (he's
  // stopped getting MLB ABs). State persists across builds so the wait clock and
  // graduations survive a callup aging out of the 14-day transactions window.
  const sortedHRDates = Object.keys(dailyHRs).sort();
  const firstHRSince = (pid, since) => { for (const d of sortedHRDates) if (d >= since && dailyHRs[d][pid]) return d; return null; };
  const daysBetween = (a, b) => Math.max(0, Math.round((new Date(b) - new Date(a)) / 86400000));

  let prospectHistory = [...prevProspectHistory];
  const graduated = new Set(prospectHistory.map(h => h.pid));
  const prospectWatch = {};
  const trackedPids = new Set([...Object.keys(eligByPid), ...Object.keys(prevProspectWatch)]);
  for (const pid of trackedPids) {
    if (graduated.has(pid)) continue;                            // already homered earlier this season
    const prev = prevProspectWatch[pid];
    const c = eligByPid[pid];
    // Anchor the wait to his SEASON DEBUT, not a mid-season recall — a rookie who
    // debuted in May and was optioned/recalled since has been waiting since May,
    // not since the recall (which made him look freshly called up).
    const since = c?.debutDate ?? prev?.since ?? c?.callupDate;
    if (!since) continue;
    const base = {
      pid, since,
      name: playerNames[pid] || c?.name || prev?.name || pid,
      team: playerTeams[pid] || c?.team || prev?.team || '',
      fromTeam: c?.fromTeam ?? prev?.fromTeam ?? '',
      milbAbPerHR: c?.milbAbPerHR ?? prev?.milbAbPerHR ?? null,
      milb: c?.milb ?? prev?.milb ?? {},
      debutDate: c?.debutDate ?? prev?.debutDate ?? null,
      status: c?.status ?? prev?.status ?? 'debuted',
    };
    const hrDate = firstHRSince(pid, since);
    if (hrDate) {                                                // graduated
      prospectHistory.push({ pid: base.pid, name: base.name, team: base.team, fromTeam: base.fromTeam,
        callupDate: since, hrDate, daysWaited: daysBetween(since, hrDate), milbAbPerHR: base.milbAbPerHR });
      graduated.add(pid);
      continue;
    }
    const sentDown = sentDownByPid[pid] && sentDownByPid[pid] > since;
    // Idle only counts once he's actually played — a just-selected guy who hasn't
    // debuted yet is waiting, not sent down (no lastGame ⇒ don't censor him).
    const idle = playerLastGame[pid] ? inactiveGameDays(pid, playerLastGame[pid]) : 0;
    if (sentDown || idle >= PROSPECT_CENSOR_GAMES) continue;     // censored — sent down / not getting ABs, can't be tracked to a HR
    // Wash-out: his minors pace already "owed" a couple HR off the MLB ABs he's
    // taken, yet he has none — the power isn't translating, so he's no longer a
    // live watch (drop, no record). This is what a 123-AB, 0-HR bat trips.
    const expectedHR = base.milbAbPerHR ? (playerABs[pid] || 0) / base.milbAbPerHR : 0;
    if (expectedHR >= PROSPECT_WASHOUT_EXPECTED_HR) continue;
    prospectWatch[pid] = { ...base, abs: playerABs[pid] || 0, gamesPlayed: playerGames[pid] || 0 };
  }
  prospectHistory = prospectHistory.slice(-100);
  prospectHistory.sort((a, b) => (a.hrDate < b.hrDate ? -1 : 1));

  // Still-waiting watch = the client's "Just Called Up" board, ranked by minors
  // AB/HR (power pedigree), independent of MLB sample size — a fresh elite-power
  // callup with 4 ABs still outranks a mediocre bat who's had a longer look.
  const justCalledUp = Object.values(prospectWatch).map(w => ({
    pid: w.pid, name: w.name, team: w.team, fromTeam: w.fromTeam,
    selectedDate: w.since, debutDate: w.debutDate, status: w.status,
    gamesPlayed: w.gamesPlayed, abs: w.abs, hrs: 0,
    milb: w.milb, milbAbPerHR: w.milbAbPerHR,
    breakoutScore: w.milbAbPerHR ? w.abs / w.milbAbPerHR : 0,
  })).sort((a, b) => (a.milbAbPerHR ?? Infinity) - (b.milbAbPerHR ?? Infinity));

  return { justCalledUp, history: prospectHistory, watch: prospectWatch };
}

// Real injured-list status (not a guess from "hasn't played in N days") — MLB's
// transactions feed logs every IL placement/activation with the stint length and
// often the injury itself, e.g. "...placed SS Elly De La Cruz on the 10-day
// injured list. Right hamstring strain." We take each tracked batter's most
// recent IL-related transaction this season: if it's an activation, he's off
// the list and gets no badge; if it's a placement/transfer, he's presumed still
// out — UNLESS he's actually played an MLB game since that placement date, which
// happens when a guy comes off a long minors IL stint via a roster move (e.g.
// "Selected") rather than a logged "activated from the injured list" transaction.
// Real game appearances are ground truth; the transaction feed's wording isn't.
async function fetchInjuryStatus() {
  const today = new Date().toISOString().split('T')[0];
  let txns = [];
  try {
    const res = await fetch(`${MLB}/transactions?startDate=${SEASON_START}&endDate=${today}`).then(r => r.json());
    txns = res.transactions ?? [];
  } catch (e) { return {}; }

  const byPid = {};
  for (const t of txns) {
    if (t.typeDesc !== 'Status Change' || !t.person?.id || !/injured list/i.test(t.description || '')) continue;
    const pid = String(t.person.id);
    (byPid[pid] ??= []).push(t);
  }

  const status = {};
  for (const [pid, list] of Object.entries(byPid)) {
    if (!playerNames[pid]) continue; // not a batter we're otherwise tracking
    list.sort((a, b) => a.date.localeCompare(b.date));
    const last = list[list.length - 1];
    const desc = last.description || '';
    if (/\bactivated\b/i.test(desc)) continue; // back off the IL — no badge
    if (playerLastGame[pid] && playerLastGame[pid] > last.date) continue; // played since — clearly active
    const dayMatch = desc.match(/to the (\d+)-day injured list/i) || desc.match(/on the (\d+)-day injured list/i);
    const reasonMatch = desc.match(/injured list\.\s*(.+)$/i);
    status[pid] = {
      date: last.date,
      ilDays: dayMatch ? Number(dayMatch[1]) : null,
      reason: reasonMatch ? reasonMatch[1].trim().replace(/\.$/, '') : null,
    };
  }
  return status;
}

// Day-to-day and other non-IL "out today" statuses never touch MLB's
// transactions feed, so a knock that doesn't trigger an IL move leaves a hitter
// looking like a plain healthy scratch. ESPN's injuries feed does separate
// Day-To-Day / Out / Questionable from the IL, so we layer it on to tell a real
// injury from a rest day. Matched to our players by normalized name (ESPN uses
// its own athlete IDs); ambiguous names are skipped, and IL always wins.
function normName(s) {
  return (s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv|v)\b/g, '')
    .replace(/[^a-z ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
// One ESPN pass feeds two things: dtdStatus (the non-IL day-to-day layer) and
// the full injured-hitter list for the Returning Boppers tool. ESPN's
// details.returnDate is the only public estimated-return field around, so it
// rides along even when it's a rough guess. ok:false means the fetch failed —
// the caller keeps the previous build's data instead of emptying the tool.
//
// RETURNING_MIN_HR gates the pool: MLB's boxscore `batters` array lists
// pitchers who entered the game, so relievers end up in playerNames (with games
// but zero at-bats) and match ESPN's injury feed — a hurt reliever is not a
// returning bopper. Requiring at least one HR this season drops every pitcher
// and zero-power bench bat while keeping the Min-HR filter's low end meaningful.
const RETURNING_MIN_HR = 12; // Returning Boppers is a real-power list: a ≥1 gate let ~everyone through
async function fetchESPNInjuries() {
  let data;
  try {
    data = await fetch('https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/injuries', {
      headers: { 'User-Agent': 'Mozilla/5.0' },
    }).then(r => r.json());
  } catch (e) {
    console.warn('  ESPN injuries fetch failed — no day-to-day or returning data this build.');
    return { dtdStatus: {}, returning: [], ok: false };
  }
  // normalized name -> [pids] for the batters we track
  const nameToPids = {};
  for (const [pid, name] of Object.entries(playerNames)) {
    const k = normName(name);
    if (k) (nameToPids[k] ??= []).push(pid);
  }
  const dtdStatus = {};
  const returning = [];
  const seen = new Set();
  for (const team of (data.injuries ?? [])) {
    for (const it of (team.injuries ?? [])) {
      const status = (it.status || '').trim();
      const isDTD = /^(day-to-day|out|questionable)$/i.test(status);
      const ilMatch = status.match(/^(\d+)-day[- ]il$/i);
      if (!isDTD && !ilMatch) continue; // suspension / bereavement — not an injury return
      const pids = nameToPids[normName(it.athlete?.displayName)];
      if (!pids || pids.length !== 1) continue; // unmatched or ambiguous name — skip
      const pid = pids[0];
      if (isDTD) dtdStatus[pid] ??= { status, type: it.details?.type || it.type || null }; // DTD layer keeps everyone (Due tool decides who's relevant)
      if (isDTD) continue; // day-to-day isn't a "returning bopper" — only real IL stints, where the market actually lags. (dtdStatus above still feeds the Due tool.)
      if ((hrTotals[pid] ?? 0) < RETURNING_MIN_HR) continue; // pitchers / zero-power bats aren't returning boppers
      if (seen.has(pid)) continue; // feed lists newest entry first — keep it
      seen.add(pid);
      returning.push({
        pid,
        status: ilMatch ? `${ilMatch[1]}-Day IL` : status,
        dtd: isDTD,
        type: it.details?.type ?? null,
        detail: it.details?.detail ?? null,
        side: it.details?.side ?? null,
        returnDate: it.details?.returnDate ?? null,
        comment: (it.shortComment || '').trim().slice(0, 260) || null,
        updated: (it.date || '').slice(0, 10) || null,
      });
    }
  }
  returning.sort((a, b) =>
    (a.returnDate ?? '9999').localeCompare(b.returnDate ?? '9999') ||
    (hrTotals[b.pid] ?? 0) - (hrTotals[a.pid] ?? 0));
  return { dtdStatus, returning, ok: true };
}

// Once a player's game starts, the day's own results shouldn't retroactively
// change what was a pre-game projection (a pick/due score for a game he's
// already homered in). So we freeze: rows whose team's game has started keep
// their previous-build (pre-game) value; only not-yet-started games get fresh
// scores. Applied to picks and the due list; homer scores freeze the same way
// per game. Carries forward only when the previous build was this same slate.
function startedTeams(schedule) {
  const m = {}; // teamAbbr -> its game has started (Live/Final)
  for (const g of schedule) for (const side of [g.home, g.away]) m[side.teamAbbr] = !!g.started;
  return m;
}
function freezeStartedRows(fresh, prev, sameSlate, started, cmp) {
  const frozen = sameSlate ? (prev ?? []).filter(r => started[r.team]) : [];
  const seen = new Set(frozen.map(r => r.pid));
  const live = fresh.filter(r => !started[r.team] && !seen.has(r.pid));
  return [...frozen, ...live].sort(cmp);
}
function freezeStartedHomer(schedule, prevSchedule, sameSlate) {
  if (!sameSlate) return;
  const prevHomer = {};
  for (const g of prevSchedule ?? []) if (g.homer) prevHomer[g.gamePk] = g.homer;
  for (const g of schedule) if (g.started && prevHomer[g.gamePk]) g.homer = prevHomer[g.gamePk];
}

// Trades move a player's club faster than his game log reflects it. playerTeams
// is inferred from his last box score (build-data.js line ~87), so a just-traded
// hitter still reads as his OLD team until he plays a game in the new uniform —
// and the pre-lineup projection then matches him into the old team's game vs the
// wrong pitcher all day. Override playerTeams from each *playing* team's active
// roster so the move corrects the instant MLB posts it, not a game later. Failed
// or empty fetches are skipped (keep the game-log team) so a network blip can't
// scramble assignments.
async function correctTeamsFromRosters(todaySchedule, teamIdToAbbr) {
  const tids = [...new Set(todaySchedule.flatMap(g => [g.home.teamId, g.away.teamId]).filter(Boolean))];
  let moved = 0;
  await Promise.all(tids.map(async tid => {
    const abbr = teamIdToAbbr[tid];
    if (!abbr) return;
    try {
      const r = await fetch(`${MLB}/teams/${tid}/roster?rosterType=active`).then(r => r.json());
      const members = r?.roster ?? [];
      if (!members.length) return; // empty/failed payload — leave game-log teams intact
      for (const m of members) {
        const pid = m.person?.id != null ? String(m.person.id) : null;
        if (!pid) continue;
        if (playerTeams[pid] && playerTeams[pid] !== abbr) moved++;
        playerTeams[pid] = abbr;
      }
    } catch { /* keep existing playerTeams for this team on a fetch error */ }
  }));
  if (moved) console.log(`  Roster correction: moved ${moved} player(s) to their current team (trades/call-ups)`);
}

async function main() {
  console.log(`Building data.json — season start ${SEASON_START}`);

  // Resolve the active game date before anything reads todayET() — holds on
  // yesterday while its late games are still live instead of jumping ahead.
  _activeGameDate = await resolveActiveGameDate();
  console.log(`Active game date: ${_activeGameDate}${_activeGameDate < calDateET() ? ` (yesterday's slate still live; calendar is ${calDateET()})` : _activeGameDate > calDateET() ? ` (no games until then; calendar is ${calDateET()})` : ''}`);

  // Read the existing data.json BEFORE we overwrite it, so we can carry forward
  // yesterday's picks and score them against actual HR results. This runs before
  // fetchAll() so we have the old data in hand; we cross-reference after fetchAll
  // once dailyHRs is fully populated for the previous date.
  let prevPicks = [], prevValue = [], prevDate = null, prevHrGames = {}, picksHistory = [], valueHistory = [], prevSchedule = [], schedHistory = [];
  let prevBirthdays = [], birthdayHistory = [];
  let prevDueRows = [], dueStreaks = null, dueHistory = [];
  let prevReturning = [], prevJustBack = [], prevReturningHistory = [];
  let prevProspectWatch = {}, prevProspectHistory = [];
  let prevMilestones = [];
  let prevSteals = [], stealsHistory = [];
  try {
    const fs = await import('node:fs');
    const raw = fs.readFileSync(new URL('../mlb/data.json', import.meta.url), 'utf8');
    const old = JSON.parse(raw);
    prevPicks    = old.picks       ?? [];
    prevValue    = old.value       ?? [];
    prevHrGames  = old.hrGames     ?? {};
    prevDate     = old.todayDate   ?? null;
    picksHistory = old.picksHistory ?? [];
    schedHistory = old.schedHistory ?? [];
    valueHistory = old.valueHistory ?? [];
    prevBirthdays    = old.birthdays ?? [];
    birthdayHistory  = old.birthdayHistory ?? [];
    prevSchedule = old.todaySchedule ?? [];  // for freezing started games' Homer Score
    prevDueRows  = old.dueRows     ?? [];
    dueStreaks   = old.dueStreaks  ?? null;  // null (not {}) = first run, triggers backfill seeding
    dueHistory   = old.dueHistory  ?? [];
    prevReturning = old.returningInjured ?? [];
    prevJustBack  = old.justBack ?? [];
    prevReturningHistory = old.returningHistory ?? [];
    prevProspectWatch   = old.prospects?.watch ?? {};
    prevProspectHistory = old.prospects?.history ?? [];
    prevMilestones      = old.milestones ?? [];
    prevSteals          = old.steals ?? [];
    stealsHistory       = old.stealsHistory ?? [];
  } catch { /* first run or file missing — start fresh */ }

  await fetchAll();

  const groups = computeAllGroups(dailyHRs);
  // what the home page's "Top Pairings" card shows: per size, how many distinct
  // groups tie the highest co-occurrence, and what that peak is
  const groupSummary = Object.fromEntries([2, 3, 4, 5].map(size => {
    const arr = groups[size] ?? [];
    const max = arr.reduce((m, g) => Math.max(m, g.count), 0);
    return [size, { max, atMax: arr.filter(g => g.count === max).length, n: arr.length }];
  }));
  let dueRows = computeDueRows();

  console.log("Fetching Statcast contact-quality data for Due candidates...");
  await attachContactQuality(dueRows);

  console.log("Fetching today's schedule and lineups...");
  const { idToAbbr: teamIdToAbbr, abbrToId: teamIds } = await fetchTeamAbbreviations();
  const todaySchedule = await fetchTodaySchedule(teamIdToAbbr);
  // Degraded-build guard #1: fetchTodaySchedule swallows fetch errors into [],
  // which once shipped a "0 games today" data.json on a 15-game day. If the
  // hydrated call came back empty, double-check against the bare schedule
  // endpoint — if MLB says games exist, abort so the previous build survives
  // (cron only commits on a zero exit).
  if (!todaySchedule.length) {
    const check = await fetch(`${MLB}/schedule?sportId=1&date=${todayET()}&gameType=${GAME_TYPES}`).then(r => r.json()).catch(() => null);
    const expected = check?.totalGames ?? 0;
    if (expected > 0) throw new Error(`Degraded build: schedule hydrate returned 0 games but MLB lists ${expected} for ${todayET()} — refusing to write data.json`);
  }
  await projectStarters(todaySchedule);
  await attachRotowireLineups(todaySchedule);
  await attachHands(todaySchedule);

  // Sportsbook lines for the schedule — DraftKings via ESPN: run line, total
  // and moneyline, as opened and as they stand, plus every move a build saw
  // (scripts/espn-lines.js). Only read before first pitch; a started game keeps
  // its last pre-game line. Display only, never a model input.
  try {
    const fresh = await fetchEspnLines('mlb', [todayET()], { ARI: 'AZ', CHW: 'CWS' });
    const prevLines = new Map(prevSchedule.filter(g => g.lines).map(g => [g.gamePk, g.lines]));
    let n = 0;
    for (const g of todaySchedule) {
      const prev = prevLines.get(g.gamePk);
      if (g.started) { if (prev) g.lines = prev; continue; }
      // doubleheaders: same clubs twice — take the reading whose start is nearest
      const cands = fresh.filter(x => x.away === g.away.teamAbbr && x.home === g.home.teamAbbr);
      const x = cands.sort((a, b) => Math.abs(Date.parse(a.start) - Date.parse(g.gameDate)) - Math.abs(Date.parse(b.start) - Date.parse(g.gameDate)))[0];
      if (x) { g.lines = trackLine(prev, x.line); n++; } else if (prev) g.lines = prev;
    }
    console.log(`  lines: ${n} of ${todaySchedule.length} games`);
  } catch (e) { console.warn(`  lines skipped: ${e.message}`); }

  // Correct team assignments from live rosters BEFORE anything reads playerTeams
  // for today (projected lineups, teamPower, picks) so trades match the player
  // into his new club's game instead of his old one.
  await correctTeamsFromRosters(todaySchedule, teamIdToAbbr);

  const batMeta = await fetchBatMeta();

  // Freeze scores for games already underway (see freezeStartedRows): a due
  // hitter whose game has started keeps his pre-game score instead of dropping
  // off the moment he homers, so the day's due list stays put until the slate
  // is over. Picks and Homer Score freeze the same way below.
  const started = startedTeams(todaySchedule);
  const sameSlate = prevDate === todayET();
  dueRows = freezeStartedRows(dueRows, prevDueRows, sameSlate, started, (a, b) => b.dueScore - a.dueScore || b.z - a.z);

  console.log("Fetching today's probable pitchers' HR stats...");
  const probablePitcherIds = todaySchedule.flatMap(g => [g.home.probablePitcherId, g.away.probablePitcherId]).filter(Boolean);
  const pitcherStats = await fetchPitcherHRStats(probablePitcherIds);
  const teamStatus = await fetchTeamStatus(teamIdToAbbr);
  const postAlive = (postDates.size || todaySchedule.some(g => g.gameType && g.gameType !== 'R')) ? await fetchPostAlive(teamIdToAbbr) : null;

  console.log('Fetching team plate discipline (K% / BB%) for the Pitcher Ks/Walks tools...');
  const teamOffense = await fetchTeamOffense(teamIdToAbbr);
  const batterDiscipline = await fetchBatterDiscipline();

  console.log('Checking for opener situations...');
  const openerBulk = await detectOpenerBulk(todaySchedule, pitcherStats);
  await applyPitchingOverrides(todaySchedule, openerBulk);
  const bulkPids = Object.values(openerBulk).map(o => o.bulk?.pid).filter(Boolean);
  if (bulkPids.length) Object.assign(pitcherStats, await fetchPitcherHRStats(bulkPids)); // so the client can show the bulk arm's line

  console.log("Fetching game-time weather for outdoor parks...");
  const weatherByVenue = await fetchWeather(todaySchedule);

  console.log("Fetching bullpen data for today's games...");
  const bullpens = await fetchBullpens(todaySchedule, teamIdToAbbr);

  // IL status must be known BEFORE picks so a hitter who's on the injured list
  // can't be projected into a lineup or chalk-picked. The client already excludes
  // IL players from its projection; fetching here keeps the two in lockstep.
  console.log('Checking injured-list status...');
  const injuryStatus = await fetchInjuryStatus();

  console.log("Computing today's HR picks (matchups, splits, pitch-type profiles)...");
  const { picks: freshPicks, value: freshValue, cards: matchupCards, stuff: stuffCov, topByTeam = {}, penVuln = {}, slate: slateRows = [] } = await computePicks(todaySchedule, bullpens, pitcherStats, openerBulk, weatherByVenue, batMeta, injuryStatus, batterDiscipline);
  // Degraded-build guard #2: fetchPlatoonSplits swallows fetch errors into {},
  // which once collapsed a 28-pick slate to 1 pick (every pick null-handed,
  // platoon factors gone, scores under the floor). On a real build with games,
  // hands are always known for at least some picks — all-null means the splits
  // fetch failed, so abort rather than ship a gutted board.
  if (freshPicks.length && freshPicks.every(p => !p.bHand && !p.oppHand)) {
    throw new Error(`Degraded build: batter/pitcher handedness missing on all ${freshPicks.length} picks — platoon splits fetch failed; refusing to write data.json`);
  }
  // Degraded-build guard #3: the Savant pitch-mix feed powers pitcher arsenals
  // AND the Stuff matchup factor. When it comes back empty, Stuff goes neutral
  // for every pitcher, quietly shaving all pick scores under the Chalk floor —
  // so the board can collapse to 0 chalk with NO handedness symptom (guard #2
  // only fires when picks survive). Detect it directly from starter Stuff
  // coverage: zero of a full slate means the fetch failed. Abort so the last
  // good build survives (same call the schedule/splits guards make).
  if (stuffCov && stuffCov.total >= 5 && stuffCov.ok === 0) {
    throw new Error(`Degraded build: pitcher Stuff/pitch-mix empty for all ${stuffCov.total} probable starters — Savant pitch-mix fetch failed; refusing to ship a Stuff-less board (Chalk collapses).`);
  }

  // Freeze picks whose game has already started (pre-game score from the last
  // build); only not-yet-started games get fresh scores.
  const picks = freezeStartedRows(freshPicks, prevPicks, sameSlate, started, (a, b) => (b.pHR ?? 0) - (a.pHR ?? 0));
  // Value board freezes the same way — a started game shouldn't shift the board.
  const value = freezeStartedRows(freshValue, prevValue, sameSlate, started, (a, b) => (b.pHR ?? 0) - (a.pHR ?? 0));

  // The schedule's top pick per game: the better of the two clubs' best bats.
  // A started game keeps the pick it had at first pitch, so it grades honestly.
  {
    const prevTop = new Map(sameSlate ? prevSchedule.filter(g => g.topPick).map(g => [g.gamePk, g.topPick]) : []);
    for (const g of todaySchedule) {
      if (g.started && prevTop.has(g.gamePk)) { g.topPick = prevTop.get(g.gamePk); continue; }
      // a club's best bat faced THIS game's starter (the page's otherGameExclude
      // rule): with one game today any row fits; in a doubleheader the row must
      // have faced this game's starter, or — starter TBD — not the other game's
      const fits = (team, oppSide) => {
        const sides = todaySchedule.filter(x => x.home.teamAbbr === team || x.away.teamAbbr === team)
          .map(x => x.home.teamAbbr === team ? x.away : x.home);
        const here = oppSide.probablePitcherId ? String(oppSide.probablePitcherId) : null;
        return (topByTeam[team] || []).find(t => sides.length < 2 || !t.oppPid ? true
          : here ? String(t.oppPid) === here
          : !sides.some(sd => sd !== oppSide && String(sd.probablePitcherId || '') === String(t.oppPid)));
      };
      const a = fits(g.away.teamAbbr, g.home), h = fits(g.home.teamAbbr, g.away);
      const t = !a ? h : !h ? a : (a.pHR ?? 0) >= (h.pHR ?? 0) ? a : h;
      if (t) { const { oppPid, ...top } = t; g.topPick = { ...top, name: playerNames[t.pid] ?? t.pid }; }
    }
  }

  console.log('Scoring per-game Homer Scores...');
  computeHomerScores(todaySchedule, pitcherStats, bullpens);
  const batterKBB = await computeBatterKBB(todaySchedule, pitcherStats, batterDiscipline, batMeta, injuryStatus);
  const hrGames = computeHRMulti([freshPicks, freshValue], todaySchedule);
  if (sameSlate) for (const g of todaySchedule) if (g.started && prevHrGames[g.gamePk]) hrGames[g.gamePk] = prevHrGames[g.gamePk];      // under way: what it was at first pitch (the engine's)
  console.log(`2+ HR / first HR: ${freshPicks.filter(r => r.p2HR != null).length} bats, first homer in ${Object.keys(hrGames).length} games`);
  console.log(`batter K/BB: ${batterKBB.length} bats priced`);
  freezeStartedHomer(todaySchedule, prevSchedule, sameSlate); // keep started games' Homer Score pre-game

  console.log('Checking for rookie debuts and recent call-ups...');
  const prospects = await computeProspects(todaySchedule, teamIdToAbbr, prevProspectWatch, prevProspectHistory);

  console.log('Checking for birthdays...');
  const birthdays = await computeBirthdays();
  if (birthdays.length) console.log(`  🎂 ${birthdays.length} birthday${birthdays.length===1?'':'s'} today: ${birthdays.map(b => b.name).join(', ')}`);

  console.log('Checking career HR milestones...');
  let milestones = [];
  try { milestones = await computeMilestones(); }
  catch (e) { console.warn('  milestone fetch failed — reusing previous:', e.message); milestones = prevMilestones; }
  if (milestones.length) console.log(`  🏆 ${milestones.length} on milestone watch (closest: ${milestones.map(m => `${m.name} ${m.career}→${m.next}`).slice(0,3).join(', ')})`);

  console.log('Scoring stolen-base matchups...');
  let steals = [];
  try {
    const stealData = await fetchStealData();
    steals = await computeSteals(todaySchedule, batMeta, stealData, injuryStatus);
    if (!steals.length && prevSteals.length && sameSlate) steals = prevSteals; // Savant blip on same slate — keep last good
  } catch (e) { console.warn('  steal board failed — reusing previous:', e.message); steals = prevSteals; }
  if (steals.length) console.log(`  🏃 ${steals.length} on the steal board (top: ${steals.slice(0,3).map(s => `${s.name} ${s.stealScore}`).join(', ')})`);

  console.log('Building pitch-type hitting (Pitch Types tool)...');
  let pitchArsenal = null;
  try { pitchArsenal = await computePitchArsenal(); }
  catch (e) { console.warn('  pitch arsenal failed — keeping last good file:', e.message); }
  if (pitchArsenal) console.log(`  ⚾ ${pitchArsenal.rows.length} batter-pitch rows across ${pitchArsenal.pitches.length} pitch types`);

  console.log('Checking day-to-day + returning injured hitters via ESPN...');
  const espnInj = await fetchESPNInjuries();
  const dtdStatus = espnInj.dtdStatus;
  for (const pid of Object.keys(dtdStatus)) if (injuryStatus[pid]) delete dtdStatus[pid]; // IL wins
  // If ESPN was down this build, carry the previous list — an empty feed would
  // otherwise both blank the tool and mark every injured hitter "just back".
  const returningInjured = espnInj.ok ? espnInj.returning : prevReturning;
  let justBack = prevJustBack;
  if (espnInj.ok) {
    // A hitter who was on the injured feed last build and is gone now (and not
    // on the IL per MLB's own feed) has been activated — that's the "Trout
    // homers first game back" window. Flag him for 3 days, then age out.
    const injuredNow = new Set(returningInjured.map(r => r.pid));
    const isBopper = pid => (hrTotals[pid] ?? 0) >= RETURNING_MIN_HR; // same pool gate — drops pitchers carried from a pre-floor build
    const ageDays = d => Math.round((new Date(todayET()) - new Date(d)) / 86400000);
    const wasDTD = from => /day-to-day|questionable|^out$/i.test(from || ''); // origin string on a just-back entry
    justBack = prevJustBack.filter(e =>
      !wasDTD(e.from) && isBopper(e.pid) && !injuredNow.has(e.pid) && !injuryStatus[e.pid] && ageDays(e.backDate) <= 3);
    const carried = new Set(justBack.map(e => e.pid));
    for (const r of prevReturning) {
      if (r.dtd || wasDTD(r.status)) continue; // DTD no longer feeds Returning Boppers (clears DTD entries carried from a pre-change build)
      if (injuredNow.has(r.pid) || injuryStatus[r.pid] || carried.has(r.pid) || !isBopper(r.pid)) continue;
      justBack.push({ pid: r.pid, backDate: todayET(), from: r.status, type: r.type });
    }
    justBack.sort((a, b) => (hrTotals[b.pid] ?? 0) - (hrTotals[a.pid] ?? 0));
  }

  // Return tracking: the tool's whole thesis is "he homers his first game(s)
  // back," so grade it. Every just-back guy gets a persistent history entry the
  // first build he's flagged; we then check whether he homered inside his flag
  // window (backDate .. backDate+RETURN_WINDOW_DAYS). Idempotent across the
  // ~48 same-day rebuilds: HRs only accrue in dailyHRs, so we lock a HIT the
  // first build that sees one, and a MISS only once the window has fully
  // elapsed with none. Keyed by pid@backDate so a later re-injury and second
  // return this season tracks as its own separate event.
  // Tracking is stricter than the display pool: the return-day-HR RATE should
  // reflect genuine boppers, not a 2-HR utility bat who returns and (predictably)
  // doesn't go deep. RETURN_TRACK_MIN_HR filters new entries and purges any that
  // slipped in under an earlier, looser rule.
  const RETURN_WINDOW_DAYS = 3;
  const RETURN_TRACK_MIN_HR = 5;
  let returningHistory = prevReturningHistory.filter(h => (hrTotals[h.pid] ?? 0) >= RETURN_TRACK_MIN_HR);
  if (espnInj.ok) {
    const keyOf = e => `${e.pid}@${e.backDate}`;
    const known = new Map(returningHistory.map(h => [keyOf(h), h]));
    for (const e of justBack) {
      if (known.has(keyOf(e)) || (hrTotals[e.pid] ?? 0) < RETURN_TRACK_MIN_HR) continue;
      const entry = { pid: e.pid, name: playerNames[e.pid] ?? e.pid, team: playerTeams[e.pid] ?? '',
                      backDate: e.backDate, from: e.from, type: e.type, hrDate: null, done: false };
      returningHistory.push(entry);
      known.set(keyOf(e), entry);
    }
    for (const h of returningHistory) {
      if (h.done) continue;
      const windowEnd = shiftDateStr(h.backDate, RETURN_WINDOW_DAYS);
      let hrDate = null;
      for (let i = 0; i <= RETURN_WINDOW_DAYS; i++) {
        const date = shiftDateStr(h.backDate, i);
        if ((dailyHRs[date]?.[h.pid] ?? 0) > 0) { hrDate = date; break; }
      }
      if (hrDate) { h.hrDate = hrDate; h.done = true; }       // homered in his window
      else if (todayET() > windowEnd) { h.done = true; }      // window elapsed, no HR
    }
    returningHistory = returningHistory.slice(-200); // keep data.json lean
  }
  const returnedHR = returningHistory.filter(h => h.hrDate).length;
  console.log(`  ${Object.keys(dtdStatus).length} day-to-day, ${returningInjured.length} injured hitters, ${justBack.length} just back, ${returningHistory.length} tracked returns (${returnedHR} homered).`);

  // A slate is scorable once every one of its games is Final — dailyHRs is then
  // complete for that date, so no pick can be wrongly locked at hit:false by the
  // dedup guard. That's automatically true for any past date, and ALSO true for
  // the active date the moment tonight's games all end — so results advance as
  // soon as the slate finishes instead of waiting for the calendar to roll.
  const slateComplete = todaySchedule.length > 0 && todaySchedule.every(g => g.status === 'Final');
  const scorable = date => !!date && (date < todayET() || (date === todayET() && slateComplete));

  // Score the previous build's picks against actual HR results now that dailyHRs
  // is fresh. Guard: only once per date (cron fires many times a day), and only
  // once that slate is complete (see scorable).
  // The schedule's memory of a finished slate: each game's closing line, Homer
  // Score and top pick (graded), so paging back a day still shows them — ESPN
  // drops a game's odds once it's played. Scores come live from MLB, not here.
  if (prevSchedule.length && scorable(prevDate) && !schedHistory.some(e => e.date === prevDate)) {
    const dayHRs = dailyHRs[prevDate] ?? {};
    schedHistory = [...schedHistory, { date: prevDate, games: prevSchedule.map(g => ({
      pk: g.gamePk, away: g.away.teamAbbr, home: g.home.teamAbbr,
      lines: g.lines?.cur ? { cur: g.lines.cur, open: g.lines.open ?? null } : null,
      homer: g.homer?.score ?? null,
      top: g.topPick ? { ...g.topPick, hit: !!dayHRs[g.topPick.pid] } : null,
    })) }].slice(-14);
    console.log(`Schedule history: logged ${prevDate} (${prevSchedule.length} games)`);
  }
  // The full-slate HR log (research/logs/mlb-slate/): grade finished days, then
  // log today's every scored bat with its odds, factors and Kalshi's price.
  {
    const graded = gradeSlates(scorable, dailyHRs);
    if (slateRows.length) {
      const n = logSlate(todayET(), slateRows, todaySchedule, playerNames, await fetchKalshiHR());
      console.log(`Slate log: ${n} bats logged${graded ? `, ${graded} day(s) graded` : ''}`);
    }
  }
  if (prevPicks.length && scorable(prevDate) && !picksHistory.some(e => e.date === prevDate)) {
    const dayHRs = dailyHRs[prevDate] ?? {};
    const entry = {
      date: prevDate,
      picks: prevPicks.slice().sort((a, b) => (b.pHR ?? 0) - (a.pHR ?? 0)).slice(0, CHALK_TOP).map(p => {
        const r3 = v => v == null ? null : Math.round(v * 1000) / 1000;
        return {
          pid:   p.pid,
          name:  playerNames[p.pid] ?? p.pid,
          score: Math.round(p.pickScore * 10) / 10,
          p:     p.pHR ?? null,              // fair P(HR) at bet time (the board's ranking since 2026-10-02)
          ...(p.eng ? { eng: 1 } : {}),     // the engine's price (2027 on); without it, the old model's
          hr:    hrTotals[p.pid] ?? 0,      // season HR total at time of scoring
          hit:   !!(dayHRs[p.pid]),          // did they go deep that day?
          projected: p.projected ?? false,
          provenPower: p.provenPower ?? true, // which proven-power board it was on
          // Factor multipliers as scored (bet-time), so the log-linear model
          // homer ~ Σ ln(factor) can be fit once enough days accumulate — separates
          // base power from each matchup lever. Logged going forward only.
          f: {
            base: p.basePower != null ? Math.round(p.basePower * 1e5) / 1e5 : null,
            mf:   r3(p.matchupFactor),
            recent: r3(p.recentFormRatio), bplat: r3(p.batterPlatoonRatio),
            svuln: r3(p.pitcherPlatoonRatio), stuff: r3(p.pitcherStuffRatio),
            pa: r3(p.lineupPAFactor), syn: r3(p.synergyRatio),
            penv: r3(p.bullpenPlatoonFactor), pensyn: r3(p.bullpenSynergyRatio),
            park: r3(p.parkRatio), wx: r3(p.weatherRatio),
          },
        };
      }),
    };
    picksHistory = [...picksHistory, entry].slice(-90); // cap at 90 days
    const hits = entry.picks.filter(p => p.hit).length;
    console.log(`Picks history: scored ${prevDate} — ${hits}/${entry.picks.length} hit`);
  }

  // Value history — same shape and guards as picks, tracked separately so the
  // Picks → Value tab shows how the Blast%-ranked board actually lands (a
  // different bet than Chalk, so it earns its own hit-rate record).
  if (prevValue.length && scorable(prevDate) && !valueHistory.some(e => e.date === prevDate)) {
    const dayHRs = dailyHRs[prevDate] ?? {};
    const entry = {
      date: prevDate,
      value: prevValue.map(p => ({
        pid:   p.pid,
        name:  playerNames[p.pid] ?? p.pid,
        score: Math.round((p.valueScore ?? 0) * 10) / 10,
        p:     p.pHR ?? null,                  // fair P(HR) at bet time
        ...(p.eng ? { eng: 1 } : {}),
        green: p.green ?? null,                // Bueno's screen (2026-10-02 on): slate percentile of platoon, vuln, recent contact
        hr:    p.hrs ?? hrTotals[p.pid] ?? 0, // season HR when LISTED (bet-time)
        blastPct: p.blastPct != null ? Math.round(p.blastPct * 1000) / 10 : null, // % at bet-time
        hit:   !!(dayHRs[p.pid]),
        projected: p.projected ?? false,
      })),
    };
    valueHistory = [...valueHistory, entry].slice(-90);
    const hits = entry.value.filter(p => p.hit).length;
    console.log(`Value history: scored ${prevDate} — ${hits}/${entry.value.length} hit`);
  }

  // Birthday history — the silly one: did the day's birthday boys hit a dinger on
  // their birthday? prevBirthdays are last build's celebrants (for prevDate); once
  // that slate's final, log who went deep. `played` (had an AB) lets the Results
  // rate honestly exclude guys whose team was off / who sat.
  if (prevBirthdays.length && scorable(prevDate) && !birthdayHistory.some(e => e.date === prevDate)) {
    const dayHRs = dailyHRs[prevDate] ?? {};
    const entry = {
      date: prevDate,
      players: prevBirthdays.map(b => ({
        pid:  b.pid,
        name: b.name ?? playerNames[b.pid] ?? b.pid,
        team: b.team ?? playerTeams[b.pid] ?? '',
        age:  b.age ?? null,
        hit:  !!(dayHRs[b.pid]),
        played: (playerAbsByDate[b.pid]?.[prevDate] ?? 0) > 0,
      })),
    };
    birthdayHistory = [...birthdayHistory, entry].slice(-200);
    const hits = entry.players.filter(p => p.hit).length;
    console.log(`Birthday history: scored ${prevDate} — ${hits}/${entry.players.length} birthday boy(s) homered 🎂`);
  }

  // Steal-board history — once prevDate's slate is final, log which of that day's
  // ranked base-stealers actually swiped a bag. `played` (had an AB) lets the
  // Results rate honestly exclude guys who sat or whose team was off.
  if (prevSteals.length && scorable(prevDate) && !stealsHistory.some(e => e.date === prevDate)) {
    const daySB = dailySB[prevDate] ?? {}, dayCS = dailyCS[prevDate] ?? {};
    const entry = {
      date: prevDate,
      players: prevSteals.map(s => ({
        pid: s.pid, name: s.name, team: s.team,
        stealScore: s.stealScore, runPct: s.runPct, successPct: s.successPct,
        oppName: s.oppName, catName: s.catName,
        sb: daySB[s.pid] ?? 0, cs: dayCS[s.pid] ?? 0,
        stole: (daySB[s.pid] ?? 0) > 0,
        attempted: ((daySB[s.pid] ?? 0) + (dayCS[s.pid] ?? 0)) > 0,
        played: (playerAbsByDate[s.pid]?.[prevDate] ?? 0) > 0,
      })),
    };
    stealsHistory = [...stealsHistory, entry].slice(-120);
    const stole = entry.players.filter(p => p.stole).length;
    console.log(`Steal history: scored ${prevDate} — ${stole}/${entry.players.length} ranked runners stole a bag 🏃`);
  }

  // Ks / Walks history — replayed from scratch every build rather than appended
  // to, so it self-heals and needs no carry-forward state.
  const kbbHistory = computeKbbHistory(scorable);
  for (const kind of ['k', 'bb']) {
    const h = kbbHistory[kind], lbl = kind === 'k' ? 'K' : 'BB';
    if (!h.slates) { console.log(`${lbl} history: no gradable slates yet`); continue; }
    console.log(`${lbl} history: ${h.slates} slates, ${h.starts} board starts — `
      + `actual ${(h.actRate * 100).toFixed(1)}% vs slate ${(h.slateRate * 100).toFixed(1)}% `
      + `(${(h.actRate / h.slateRate).toFixed(2)}x), exp ${(h.expMean * 100).toFixed(1)}%, `
      + h.lineStats.map(s => `over ${s.tier} line ${(100 * s.hits / s.n).toFixed(1)}% vs ${(100 * s.modelWin).toFixed(1)}% priced`).join(', '));
  }

  // ── Due tracking ──────────────────────────────────────────────────────
  // Same shape as picks history: when a player who was on the Due list homers,
  // he "graduates" — record how long he sat on the list, his due score, and his
  // rank at his last appearance. Uses the previous build's dueRows (the list as
  // the day ended — Final-games-only lag keeps him listed all day even after he
  // homers), with the same guards as picks: only once per date, and only once
  // that slate is complete (scorable).
  const daysOnList = (since, until) =>
    since ? Math.max(1, Math.round((new Date(until) - new Date(since)) / 86400000) + 1) : null;

  // A day is gradable if any game was played; the denominator is only the due
  // guys whose team actually played that date (dueEligibleCount) — so a tiny
  // makeup slate grades against the handful who could homer, not the whole
  // ~24-man list. grads keeps each guy's FULL due-list rank (i+1), so ranks read
  // the same as on the live board.
  const hadGames        = date => (dailyGames[date] ?? 0) >= 1;
  const dueEligibleCount = (rows, date) => rows.reduce((n, r) => {
    const t = playerTeams[r.pid];
    return n + (teamGameDays[t]?.[date] || postTeamDays[date]?.has(t) ? 1 : 0);
  }, 0);
  if (prevDueRows.length && scorable(prevDate) && hadGames(prevDate) && !dueHistory.some(e => e.date === prevDate)) {
    const dayHRs = dailyHRs[prevDate] ?? {};
    const grads = [];
    prevDueRows.forEach((row, i) => {
      if (!dayHRs[row.pid]) return;
      const streak = dueStreaks?.[row.pid];
      const since = streak?.since ?? estimateDueSince(row);
      grads.push({
        pid: row.pid,
        name: row.name,
        rank: i + 1,
        score: Math.round(row.dueScore * 10) / 10,
        maxScore: Math.round((streak?.maxScore ?? row.dueScore) * 10) / 10,
        daysOn: daysOnList(since, prevDate),
        droughtABs: row.droughtABs,
      });
    });
    const of = dueEligibleCount(prevDueRows, prevDate);
    // Skip a day where none of the listed guys' teams even played (of 0 ⇒ no
    // possible graduate) — a 0/0 entry is noise. Append otherwise (marks the
    // date processed, even at 0/of).
    if (of > 0) {
      dueHistory = [...dueHistory, { date: prevDate, of, grads }].slice(-90);
      console.log(`Due history: scored ${prevDate} — ${grads.length}/${of} graduated (${prevDueRows.length} listed)`);
    }
  }
  // Heal phantom no-game entries already persisted (the July 2026 All-Star break
  // logged 0-fers for 3 gameless days before any guard existed).
  dueHistory = dueHistory.filter(e => hadGames(e.date));

  // Rebuild streaks from today's list: carry since/maxScore/bestRank for anyone
  // still on it, start new streaks at today for newcomers. First run ever
  // (dueStreaks === null) backfills since via estimateDueSince so "days on the
  // list" is meaningful immediately instead of everyone starting at day 1.
  // A player who leaves the list without homering (IL, benched, demoted) simply
  // drops out here — if he returns later, his streak restarts.
  const seeding = dueStreaks === null;
  const newStreaks = {};
  dueRows.forEach((row, i) => {
    const prev = dueStreaks?.[row.pid];
    newStreaks[row.pid] = {
      since: prev?.since ?? (seeding ? (estimateDueSince(row) ?? todayET()) : todayET()),
      maxScore: Math.round(Math.max(prev?.maxScore ?? 0, row.dueScore) * 10) / 10,
      bestRank: Math.min(prev?.bestRank ?? Infinity, i + 1),
    };
  });
  dueStreaks = newStreaks;

  // Backfill / self-heal: reconstruct any missing dueHistory date in the last
  // 7 days via computeDueRowsAsOf. Covers the week before tracking existed and
  // automatically fills holes if the cron ever misses a day. Backfilled scores
  // are raw (no contact nudge) and daysOn comes from estimateDueSince — both
  // approximations of what the live tracker records; entries are flagged.
  const DUE_BACKFILL_DAYS = 7;
  for (let i = DUE_BACKFILL_DAYS; i >= 1; i--) {
    const dt = new Date(todayET() + 'T12:00:00Z');
    dt.setUTCDate(dt.getUTCDate() - i);
    const D = dt.toISOString().split('T')[0];
    if (D < SEASON_START || !hadGames(D)) continue;        // no games played that day (All-Star break gap)
    if (dueHistory.some(e => e.date === D)) continue;      // already scored live
    const rows = computeDueRowsAsOf(D);
    if (!rows.length) continue;
    const dayHRs = dailyHRs[D] ?? {};
    const grads = [];
    rows.forEach((row, idx) => {
      if (!dayHRs[row.pid]) return;
      grads.push({
        pid: row.pid, name: row.name, rank: idx + 1,
        score: Math.round(row.dueScore * 10) / 10,
        maxScore: Math.round(row.dueScore * 10) / 10,
        daysOn: daysOnList(estimateDueSince(row), D),
        droughtABs: row.droughtABs,
      });
    });
    const of = dueEligibleCount(rows, D);
    if (of === 0) continue;                                 // nobody's team played — no possible graduate
    dueHistory.push({ date: D, of, grads, backfilled: true });
    console.log(`Due history: backfilled ${D} — ${grads.length}/${of} graduated (${rows.length} listed)`);
  }
  dueHistory.sort((a, b) => (a.date < b.date ? -1 : 1));
  dueHistory = dueHistory.slice(-90);

  const allDates = Object.keys(dailyHRs).sort();
  const totalHRCount = Object.values(hrTotals).reduce((a,b) => a+b, 0);

  const output = {
    generatedAt: new Date().toISOString(),
    seasonStart: SEASON_START,
    dateRangeStart: allDates[0] ?? null,
    dateRangeEnd: allDates[allDates.length - 1] ?? null,
    daysWithData: allDates.length,
    totalHRCount,
    dailyHRs, hrTypes, hrDetails, dailyGames, hrTotals, playerNames, playerTeams, playerABs, playerGames, playerLastHR, playerLastGame,
    teamGameDays, venueGameDays, venueHRsByDate, groupSummary, dueRows, prospects, injuryStatus, dtdStatus,
    todayDate: todayET(), todaySchedule, teamIds, pitcherStats, teamStatus, teamOffense, batterDiscipline, batterKBB, hrGames, bullpens, penVuln, batMeta, picks, value, valueLimit: VALUE_LIMIT, picksHistory, valueHistory, schedHistory,
    // postseason mode: on from the first playoff slate, and through the off days between rounds
    postseason: postDates.size > 0 || todaySchedule.some(g => g.gameType && g.gameType !== 'R') || null, postDates: [...postDates].sort(), postAlive, birthdays, birthdayHistory,
    // { venue -> { carry, windForL, windForR } }. The picks rows already bake
    // this into weatherRatio, but only for the two dozen bats on those boards —
    // the Matchup tool has to score anyone in a posted lineup, so it needs the
    // raw per-venue numbers to apply the same hand-aware formula itself.
    weatherByVenue,
    dueStreaks, dueHistory, returningInjured, justBack, returningHistory, milestones, steals, stealsHistory, kbbHistory,
  };

  const fs = await import('node:fs');
  // Pairs co-occurrence groups ship as their own file: 7.7MB of the 9.5MB
  // data.json, redeployed every build and downloaded by every visitor on page
  // load, for a tool most of them never open. The home card needs only the
  // one-line summary, which stays in data.json.
  fs.writeFileSync(new URL('../mlb/groups.json', import.meta.url), JSON.stringify(groups));
  fs.writeFileSync(new URL('../mlb/data.json', import.meta.url), JSON.stringify(output));

  // News for the boards: ESPN's injury report + transaction wire, matched to
  // our ids (scripts/news.js) — every bat seen this season and every starter.
  try {
    const { buildNews } = await import('./news.js');
    const seen = new Map();
    for (const pid of Object.keys(playerNames)) seen.set(pid, { pid, name: playerNames[pid], team: playerTeams[pid] });
    for (const day of Object.values(dailyStarts)) for (const st of day) if (!seen.has(st.pid)) seen.set(st.pid, { pid: st.pid, name: st.name, team: st.team });
    const news = await buildNews('mlb', { players: [...seen.values()] });
    fs.writeFileSync(new URL('../mlb/news.json', import.meta.url), JSON.stringify(news));
    console.log(`News: ${news.matched}/${news.total} injuries matched, ${news.tx.length} transactions, ${Object.keys(news.espn).length} ESPN ids`);
  } catch (e) { console.warn('News skipped:', e.message); }
  console.log(`Wrote data.json — ${allDates.length} game days, ${totalHRCount} HRs, ${dueRows.length} due rows, ${prospects.history.length} callup graduations, ${prospects.justCalledUp.length} on watch, ${todaySchedule.length} games today, ${picks.length} picks`);

  // Matchup Lab cards ship as a SEPARATE file, lazy-loaded only when the tool is
  // opened, so the ~200 KB of per-entity cards never weighs down the main app
  // load. Only overwrite on a good build (cards present) — a skipped card build
  // keeps the last good file instead of blanking the tool.
  if (matchupCards) {
    fs.writeFileSync(new URL('../mlb/matchup-cards.json', import.meta.url), JSON.stringify(matchupCards));
    console.log(`Wrote matchup-cards.json — ${matchupCards.batters.length} batters, ${matchupCards.pitchers.length} pitchers`);
  }

  // Pitch-type hitting also ships as a separate lazy-loaded file (only fetched
  // when the Pitch Types tool opens). Keep the last good file on a failed build.
  if (pitchArsenal) {
    fs.writeFileSync(new URL('../mlb/pitch-arsenal.json', import.meta.url), JSON.stringify(pitchArsenal));
    console.log(`Wrote pitch-arsenal.json — ${pitchArsenal.rows.length} rows`);
  }

  // Stamp the service worker with a short hash of index.html. sw.js only
  // changes when the app code changes (not on data-only rebuilds), which is
  // exactly what makes the browser detect a new PWA version. Idempotent: if
  // index.html is unchanged, the version line is unchanged and this is a no-op.
  const crypto = await import('node:crypto');
  const idxPath = new URL('../mlb/index.html', import.meta.url);
  const swPath = new URL('../mlb/sw.js', import.meta.url);
  const appVersion = crypto.createHash('sha1').update(fs.readFileSync(idxPath)).digest('hex').slice(0, 10);
  const sw = fs.readFileSync(swPath, 'utf8');
  const stamped = sw.replace(/const APP_VERSION = '[^']*';/, `const APP_VERSION = '${appVersion}';`);
  if (stamped !== sw) { fs.writeFileSync(swPath, stamped); console.log(`Stamped sw.js APP_VERSION = ${appVersion}`); }
}

main().catch(e => { console.error(e); process.exit(1); });
