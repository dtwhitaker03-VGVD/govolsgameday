import { useState, useEffect, useRef, useCallback } from 'react';
import { supabase } from '../../lib/supabase';
import { UpcomingGameCard } from '../game/UpcomingGameCard';
import { LiveGameStatsPanel, type LiveGame } from '../game/LiveGameStatsPanel';
import { BasketballUpcomingCard } from '../game/BasketballUpcomingCard';
import { BasketballScoreboard } from '../game/BasketballScoreboard';

const isBasketball = (g: LiveGame) => g.sport === 'basketball' || g.sport === 'womens_basketball';

// Calendar-day difference in America/New_York, not raw elapsed hours — a
// Saturday night game should still count as "recent" through all of the
// following Sunday regardless of what time it kicked off.
function daysAgoInET(dateStr: string): number {
  const dateOnly = (d: Date) =>
    new Date(
      `${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)}T00:00:00Z`
    ).getTime();
  return Math.round((dateOnly(new Date()) - dateOnly(new Date(dateStr))) / 86400000);
}

// How long a 'pregame' game still counts as "current" after its own kickoff
// time passes — covers the real gap between actual kickoff and live-cfbd-sync
// detecting the game as live via CFBD (which only starts polling every 15s in
// the hour before kickoff, and needs CFBD's /live/plays feed to actually
// report data). Without this, a game sitting in 'pregame' for even a couple
// minutes past its own kickoff drops out of the "upcoming" filter (kickoff no
// longer >= now) while not yet qualifying as 'live' either, so the picker
// falls through to the NEXT scheduled game — the banner appears to skip the
// game that's actually about to start. Long enough to cover a full game plus
// startup delay margin; a game still stuck in 'pregame' after that is a
// system_health issue, not something to keep showing as "current" forever.
const KICKOFF_PASSED_GRACE_MS = 4 * 60 * 60 * 1000;

const etDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso));

/**
 * When men's and women's basketball both play on the same ET day, the
 * banner shows the men's game (David's rule), whichever tips first.
 */
function preferMensSameDay(pick: LiveGame, games: LiveGame[]): LiveGame {
  if (pick.sport !== 'womens_basketball') return pick;
  const day = etDay(pick.kickoff_time);
  return games.find((g) => g.sport === 'basketball' && etDay(g.kickoff_time) === day) ?? pick;
}

/**
 * Picks the game the banner should show, across football, men's and women's
 * basketball: a live game first, else a game that just finished (football
 * keeps its final through the next ET day, so a Saturday score shows all of
 * Sunday; basketball plays often, so its final only holds the rest of that
 * day), else the soonest upcoming game of any sport.
 *
 * "Finished recently" has to come BEFORE "upcoming": a future game sits in
 * the DB as 'pregame' from the moment its row is created (days or weeks
 * ahead), so its kickoff_time is always ">= now" and it would otherwise
 * permanently outrank a game that just finished.
 */
function pickBannerGame(games: LiveGame[]): LiveGame | null {
  const pick = (() => {
    const live = games.find((g) => g.status === 'live');
    if (live) return live;

    const now = Date.now();

    const finishedRecently = games
      .filter((g) => {
        if (!['final', 'calculated'].includes(g.status)) return false;
        const holdDays = g.sport === 'basketball' || g.sport === 'womens_basketball' ? 0 : 1;
        return daysAgoInET(g.kickoff_time) <= holdDays;
      })
      .sort((a, b) => new Date(b.kickoff_time).getTime() - new Date(a.kickoff_time).getTime())[0];

    const upcoming = games
      .filter((g) => {
        if (g.status !== 'pregame') return false;
        const kickoffMs = new Date(g.kickoff_time).getTime();
        return kickoffMs >= now || now - kickoffMs <= KICKOFF_PASSED_GRACE_MS;
      })
      .sort((a, b) => new Date(a.kickoff_time).getTime() - new Date(b.kickoff_time).getTime())[0];

    // A held-over final (e.g. Saturday's football score on Sunday) gives way
    // to another sport's game that is on today.
    if (finishedRecently && !(upcoming && etDay(upcoming.kickoff_time) === etDay(new Date().toISOString()))) {
      return finishedRecently;
    }
    return upcoming;
  })();
  return pick ? preferMensSameDay(pick, games) : null;
}

/**
 * Site-wide two-column row that sits above the header on every page.
 * Left: hero banner image. Right: Upcoming Game Card (pre-kickoff) or
 * live panel (from kickoff onward) for whichever Tennessee game is next
 * across football, men's and women's basketball, on every page.
 *
 * The card swap fires at the exact scheduled kickoff_time — not based
 * on CFBD's detected live status, which can lag by several minutes.
 */
export function GameDayBanner() {
  const [liveGame, setLiveGame] = useState<LiveGame | null>(null);
  const [loading, setLoading] = useState(true);
  const [pastKickoff, setPastKickoff] = useState(false);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchActiveGame = useCallback(() => {
    return supabase
      .from('live_games')
      .select(
        'id, cfbd_game_id, home_team, away_team, kickoff_time, status, home_score, away_score, ' +
        'home_total_yards, away_total_yards, home_rushing_yards, away_rushing_yards, ' +
        'home_passing_yards, away_passing_yards, home_turnovers, away_turnovers, ' +
        'home_timeouts_remaining, away_timeouts_remaining, current_quarter, game_clock, ' +
        'possession, down, distance, yardline, sport, venue, bb_stats, spread_line_tn, total_points_line'
      )
      .in('sport', ['football', 'basketball', 'womens_basketball'])
      .in('status', ['pregame', 'live', 'final', 'calculated'])
      // Only recent and future rows matter (the newest final is at most a
      // couple of days old); ascending from there keeps the soonest games.
      .gte('kickoff_time', new Date(Date.now() - 3 * 86400000).toISOString())
      .order('kickoff_time', { ascending: true })
      .limit(40)
      .then(({ data }) => {
        const picked = pickBannerGame((data as unknown as LiveGame[]) ?? []);
        setLiveGame(picked);
        setPastKickoff(picked ? new Date(picked.kickoff_time).getTime() <= Date.now() : false);
      });
  }, []);

  // Fetch the active Tennessee game (any sport) for the banner
  useEffect(() => {
    fetchActiveGame().then(() => setLoading(false));
  }, [fetchActiveGame]);

  // Subscribe to any live_games change — not just the currently-shown row,
  // since game-sync's weekly runs create a brand-new row for the next game
  // rather than updating the old one.
  useEffect(() => {
    const channel = supabase
      .channel('gameday-banner:live_games')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'live_games' },
        () => { fetchActiveGame(); }
      )
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [fetchActiveGame]);

  // Countdown timer to check if we've crossed kickoff
  useEffect(() => {
    if (!liveGame || pastKickoff) return;

    const check = () => {
      if (new Date(liveGame.kickoff_time).getTime() <= Date.now()) {
        setPastKickoff(true);
        if (tickRef.current) {
          clearInterval(tickRef.current);
          tickRef.current = null;
        }
      }
    };

    check();
    tickRef.current = setInterval(check, 1000);
    return () => {
      if (tickRef.current) clearInterval(tickRef.current);
    };
  }, [liveGame?.kickoff_time, pastKickoff]);

  return (
    <div className="w-full bg-vgd-bg">
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_1fr] gap-3 lg:gap-3 items-stretch">
          {/* Left: Banner image — column fills full 50%, image centered within */}
          <div className="flex items-center justify-center min-h-0 w-full">
            <img
              src="/GoVolsGameDayBanner2100x1000.png"
              alt="GoVolsGameDay — Tennessee Volunteers fan platform"
              className="w-full max-h-[220px] lg:max-h-[320px] object-contain"
              draggable={false}
            />
          </div>

          {/* Right: Game card — fills full 50% of the row */}
          <div className="w-full flex">
            {loading ? (
              <div className="w-full bg-vgd-card border border-white/[0.07] rounded-lg h-[220px] lg:h-[320px] animate-pulse" />
            ) : liveGame && isBasketball(liveGame) ? (
              pastKickoff ? (
                <div className="w-full h-[220px] lg:h-[320px]"><BasketballScoreboard game={liveGame} /></div>
              ) : (
                <BasketballUpcomingCard game={liveGame} />
              )
            ) : pastKickoff && liveGame ? (
              <LiveGameStatsPanel initialGame={liveGame} />
            ) : (
              <UpcomingGameCard />
            )}
          </div>
        </div>
      </div>
      {/* Blend bottom edge into page background */}
      <div className="h-4 bg-gradient-to-t from-vgd-bg to-transparent pointer-events-none" />
    </div>
  );
}
