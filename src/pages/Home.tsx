import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { DiscussionBoard } from '../components/chat/DiscussionBoard';
import { PreGamePredictions } from '../components/predictions/PreGamePredictions';
import { LiveDrivePrediction } from '../components/predictions/LiveDrivePrediction';
import { GameLeaderboard } from '../components/predictions/GameLeaderboard';
import { BasketballPregamePredictions, LOCK_BEFORE_TIP_MS } from '../components/predictions/BasketballPregamePredictions';
import { BasketballLivePrediction } from '../components/predictions/BasketballLivePrediction';
import { UpcomingGamesStrip } from '../components/game/UpcomingGamesStrip';
import { VideoGrid } from '../components/video/VideoGrid';
import { VolNewsWire } from '../components/news/VolNewsWire';
import { ForumThreadsPanel } from '../components/forums/ForumThreadsPanel';
import { DailyTrivia } from '../components/trivia/DailyTrivia';
import { DailyPoll } from '../components/polls/DailyPoll';
import { LastGameLeaders, SeasonLeaders, AllSportLeaders } from '../components/leaderboard/SeasonLeaderboards';
import { useNow } from '../lib/useNow';
import type { LiveGame } from '../components/game/LiveGameStatsPanel';

// Main-board Question of the Day: men's and women's basketball only, now that
// football is over (requested by David, Dec 25 2026). DiscussionBoard alternates
// between the two by day. Module-level so the array identity is stable across renders.
const MAIN_QOTD_CATEGORIES = ['basketball', 'lady-vols'];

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

/**
 * Picks the single Tennessee game the predictor column should track — the
 * same "upcoming game" concept the GameDayBanner/UpcomingGameCard uses,
 * not just whatever happens to kick off today. Priority: a game in
 * progress, else a game that finished today or yesterday (ET) — so a
 * Saturday final score, and its pregame-prediction summary, keeps showing
 * through all of Sunday — else the soonest not-yet-started game.
 *
 * The "finished recently" check has to come BEFORE "upcoming": a future
 * game already sits in the DB as 'pregame' from the moment game-sync
 * creates its row (days or weeks out), so its kickoff_time is always
 * ">= now" and it would otherwise permanently outrank a game that just
 * finished — the "through all of Sunday" guarantee was never actually
 * reachable with the reverse order, since next week's opponent is always
 * "upcoming" the instant this week's game ends.
 */
// How long a 'pregame' game still counts as "current" after its own kickoff
// time passes — covers the real gap between actual kickoff and live-cfbd-sync
// detecting the game as live via CFBD (which only starts polling every 15s in
// the hour before kickoff, and needs CFBD's /live/plays feed to actually
// report data). Without this, a game sitting in 'pregame' for even a couple
// minutes past its own kickoff drops out of the "upcoming" filter (kickoff no
// longer >= now) while not yet qualifying as 'live' either, so the picker
// falls through to the NEXT scheduled game instead — the predictor column
// appears to skip the game that's actually about to start.
const KICKOFF_PASSED_GRACE_MS = 4 * 60 * 60 * 1000;

function pickActiveGame(games: LiveGame[], holdDays = 1): LiveGame | null {
  const live = games.find((g) => g.status === 'live');
  if (live) return live;

  const now = Date.now();

  // Most recent game that finished within the last day (ET).
  const lastFinal = games
    .filter((g) => ['final', 'calculated'].includes(g.status) && daysAgoInET(g.kickoff_time) <= 1)
    .sort((a, b) => new Date(b.kickoff_time).getTime() - new Date(a.kickoff_time).getTime())[0];
  // holdDays: how many ET days after the game its result keeps the panel (football: through
  // Sunday = 1; basketball plays often, so the result goes the day after = 0).
  const finishedRecently = lastFinal && daysAgoInET(lastFinal.kickoff_time) <= holdDays ? lastFinal : undefined;
  if (finishedRecently) return finishedRecently;

  const upcoming = games
    .filter((g) => {
      if (g.status !== 'pregame') return false;
      const kickoffMs = new Date(g.kickoff_time).getTime();
      return kickoffMs >= now || now - kickoffMs <= KICKOFF_PASSED_GRACE_MS;
    })
    .sort((a, b) => new Date(a.kickoff_time).getTime() - new Date(b.kickoff_time).getTime())[0];
  // Nothing scheduled yet: keep showing the last result rather than an empty tab.
  return upcoming ?? lastFinal ?? null;
}

type PredictorSport = 'football' | 'basketball' | 'womens_basketball';

/**
 * The basketball predictor itself: pregame picks, live stretches, or the post-game summary.
 * The live predictor takes over when pregame picks lock, because that is when the tip-off
 * window opens (live-espn-sync-bb).
 */
function BasketballMain({ game }: { game: LiveGame }) {
  const now = useNow();
  const tippingOff = game.status === 'pregame' && now >= new Date(game.kickoff_time).getTime() - LOCK_BEFORE_TIP_MS;
  return game.status === 'live' || tippingOff ? <BasketballLivePrediction game={game} /> : <BasketballPregamePredictions game={game} />;
}

/** Basketball tab body: picks alone before tip (the scoreboard is empty then), picks/live + leaderboard after. */
function BasketballColumn({ game }: { game: LiveGame }) {
  if (game.status === 'pregame') return <BasketballMain game={game} />;
  return (
    <div className={`flex flex-col gap-4 h-full ${game.status === 'live' ? '' : 'lg:overflow-y-auto'}`}>
      {/* Live: the (compact) predictor keeps its natural height when it fits, but on desktop it
          may shrink and scroll inside its own card so the leaderboard always keeps at least
          ~220px on screen instead of being pushed below the fixed-height column.
          After the game the stretch-by-stretch summary can be long, so the column scrolls instead. */}
      <div className={game.status === 'live' ? 'flex-none lg:flex-initial lg:min-h-0' : 'flex-none'}><BasketballMain game={game} /></div>
      <div className={`flex-1 min-h-[320px] ${game.status === 'live' ? 'lg:min-h-[220px]' : ''}`}><GameLeaderboard game={game} /></div>
    </div>
  );
}

function SportTabs({
  tabs, active, onSelect,
}: {
  tabs: { sport: PredictorSport; label: string; live: boolean }[];
  active: PredictorSport;
  onSelect: (s: PredictorSport) => void;
}) {
  return (
    <div role="tablist" className="flex gap-1 p-1 bg-vgd-card border border-white/[0.07] rounded-lg flex-shrink-0">
      {tabs.map(({ sport, label, live }) => (
        <button
          key={sport}
          role="tab"
          aria-selected={active === sport}
          onClick={() => onSelect(sport)}
          className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-2 rounded-md text-[11px] font-extrabold tracking-wider uppercase transition-colors ${
            active === sport ? 'bg-vgd-orange text-vgd-bg' : 'text-white hover:bg-white/10'
          }`}
        >
          {label}
          {live && (
            <span className="flex items-center gap-1 text-[9px] font-bold text-red-500">
              <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />LIVE
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

export default function Home() {
  const [liveGame, setLiveGame] = useState<LiveGame | null>(null);
  const [bbGame, setBbGame] = useState<LiveGame | null>(null);
  const [wbbGame, setWbbGame] = useState<LiveGame | null>(null);
  const [layoutReady, setLayoutReady] = useState(false);
  const [pickedSport, setPickedSport] = useState<PredictorSport | null>(null);

  const fetchActiveGame = useCallback(() => {
    return supabase
      .from('live_games')
      .select(
        'id, sport, bb_stats, cfbd_game_id, home_team, away_team, kickoff_time, status, home_score, away_score, ' +
        'home_total_yards, away_total_yards, home_rushing_yards, away_rushing_yards, ' +
        'home_passing_yards, away_passing_yards, home_turnovers, away_turnovers, ' +
        'home_timeouts_remaining, away_timeouts_remaining, current_quarter, game_clock, possession, ' +
        'down, distance, yardline, spread_line_tn, total_points_line, ' +
        'lines_provider, lines_captured_at, tn_rushing_tds, tn_receiving_tds, tn_turnovers_forced'
      )
      // Only the sports with a predictor: baseball rows would eat into the limit.
      .in('sport', ['football', 'basketball', 'womens_basketball'])
      .in('status', ['pregame', 'live', 'final', 'calculated'])
      // Only recent and upcoming games: pickActiveGame never looks further back than
      // yesterday, and without this floor the season's finished games fill the
      // limit and push every upcoming game out of the result.
      .gte('kickoff_time', new Date(Date.now() - 3 * 86400000).toISOString())
      .order('kickoff_time', { ascending: true })
      .limit(40)
      .then(({ data }) => {
        const games = (data as LiveGame[]) ?? [];
        // Football, men's and women's basketball each get their own predictor
        // (shared slot, one tab each); football wins when several are live.
        setLiveGame(pickActiveGame(games.filter((g) => g.sport === 'football')));
        setBbGame(pickActiveGame(games.filter((g) => g.sport === 'basketball'), 0));
        setWbbGame(pickActiveGame(games.filter((g) => g.sport === 'womens_basketball'), 0));
      });
  }, []);

  useEffect(() => {
    fetchActiveGame().then(() => setLayoutReady(true));
  }, [fetchActiveGame]);

  useEffect(() => {
    const channel = supabase
      .channel('home:live_games')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'live_games' },
        () => { fetchActiveGame(); }
      )
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [fetchActiveGame]);

  // Live CFBD data (live_games/drive_windows) is kept in sync by a single
  // server-side pg_cron job (invoke_live_cfbd_sync, every 15s) rather than
  // client-side polling here — client-side polling meant CFBD call volume
  // scaled with concurrent viewers instead of staying constant. The
  // Realtime subscriptions elsewhere on this page still pick up the
  // resulting changes live. See supabase/functions/live-cfbd-sync.

  // One predictor slot shared by every sport that has a game. It always opens
  // on football when there is a football game (a LIVE dot on the other tabs
  // flags a game in progress); otherwise on whichever game is soonest.
  const byTab: Record<PredictorSport, LiveGame | null> = { football: liveGame, basketball: bbGame, womens_basketball: wbbGame };
  const available = (['football', 'basketball', 'womens_basketball'] as PredictorSport[]).filter((s) => byTab[s]);
  const defaultSport: PredictorSport =
    available.includes('football')
      ? 'football'
      : [...available].sort((a, b) => new Date(byTab[a]!.kickoff_time).getTime() - new Date(byTab[b]!.kickoff_time).getTime())[0]
        ?? 'football';
  const activeSport = pickedSport && byTab[pickedSport] ? pickedSport : defaultSport;
  const basketballSelected = activeSport === 'football' ? null : byTab[activeSport];
  const TAB_LABEL: Record<PredictorSport, string> = { football: 'Football', basketball: "Men's", womens_basketball: "Women's" };

  const isLive = liveGame?.status === 'live';
  const isFinal = liveGame?.status === 'final' || liveGame?.status === 'calculated';

  // Fixed height for the predictor column — matches the natural height of
  // the Pregame Predictions panel (Winner/Score/Yards/TN Stat Guesses +
  // the 7-row Over/Under table). The chat card matches it; live mode splits
  // it between the Live Drive Predictor and Leaderboard.
  const PREDICTOR_COLUMN_HEIGHT = 723;

  return (
    <div className="w-full max-w-[1400px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* ── Layer 3: Discussion Board + Predictor Column ─────────────────────
          The right column shows the Pregame Predictor until the admin sets
          the game's status to "live", at which point it swaps to the Live
          Drive Predictor + Leaderboard. Once the game ends (final/
          calculated), it keeps the Leaderboard up alongside the Pregame
          Predictor's own post-game summary — a user's pregame results and
          the game's overall (pregame + live-drive) leaderboard stay visible
          together instead of reverting to a bare picks form. */}
      <UpcomingGamesStrip
        shownGameIds={{ football: liveGame?.id ?? null, basketball: bbGame?.id ?? null, womens_basketball: wbbGame?.id ?? null }}
        panelId="predictor-panel"
        onPick={setPickedSport}
      />

      <div className="grid grid-cols-1 lg:grid-cols-[3fr_2fr] gap-4 items-start">
        <DiscussionBoard
          roomCategory="main"
          title="VOL DISCUSSION BOARD"
          qotdSportCategories={MAIN_QOTD_CATEGORIES}
          style={{ height: `${PREDICTOR_COLUMN_HEIGHT}px` }}
        />

        {!layoutReady ? (
          <div className="bg-vgd-card border border-white/[0.07] rounded-lg animate-pulse" style={{ height: `${PREDICTOR_COLUMN_HEIGHT}px` }} />
        ) : (
          <div id="predictor-panel" className="flex flex-col gap-3 scroll-mt-16 lg:h-[723px]">
            {available.length > 1 && (
              <SportTabs
                tabs={available.map((sport) => ({ sport, label: TAB_LABEL[sport], live: byTab[sport]!.status === 'live' }))}
                active={activeSport}
                onSelect={setPickedSport}
              />
            )}
            <div className="lg:flex-1 lg:min-h-0">
              {basketballSelected ? (
                <BasketballColumn game={basketballSelected} />
              ) : liveGame ? (
                <div className="flex flex-col gap-4 lg:h-full">
                  {isLive ? (
                    <>
                      {/* Live mode: Live Drive Predictor on top, Leaderboard on bottom — split evenly */}
                      <div className="flex-1 min-h-0">
                        <LiveDrivePrediction game={liveGame} />
                      </div>
                      <div className="flex-1 min-h-[320px] lg:min-h-0">
                        <GameLeaderboard game={liveGame} />
                      </div>
                    </>
                  ) : isFinal ? (
                    <>
                      {/* Final mode: this user's pregame results on top, overall
                          leaderboard on bottom — split evenly. */}
                      <div className="flex-1 min-h-0">
                        <PreGamePredictions game={liveGame} />
                      </div>
                      <div className="flex-1 min-h-[320px] lg:min-h-0">
                        <GameLeaderboard game={liveGame} />
                      </div>
                    </>
                  ) : (
                    <PreGamePredictions game={liveGame} />
                  )}
                </div>
              ) : (
                <PreGamePredictions game={null} />
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── Layer 4: Daily Trivia + Daily Poll (always, side by side) ──────── */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
        <DailyTrivia />
        <DailyPoll />
      </div>

      {/* ── Video Grid (§17) — curated cross-sport selection ────────────────── */}
      <VideoGrid sportCategory="main" mainPageMode />

      {/* ── News Wire + Forum Threads ──────────────────────────────────────── */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
        <VolNewsWire crossSport />
        <ForumThreadsPanel mode="new" />
        <ForumThreadsPanel mode="popular" />
      </div>

      {/* ── Season Leaderboards ────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
        <LastGameLeaders />
        <SeasonLeaders sport="basketball" />
        <AllSportLeaders />
      </div>
    </div>
  );
}
