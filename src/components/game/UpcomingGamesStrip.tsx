import { useEffect, useState } from 'react';
import { Calendar, Clock, MapPin } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useNow } from '../../lib/useNow';
import { teamLogoUrl } from '../../lib/teamLogos';
import type { LiveGame } from './LiveGameStatsPanel';

/** Sports with a predictor on the homepage. */
type PredictorSport = 'football' | 'basketball' | 'womens_basketball';
type CardSport = PredictorSport | 'baseball';

interface Props {
  /** The game each predictor panel is currently showing; its card jumps to that panel. */
  shownGameIds: Partial<Record<CardSport, string | null>>;
  /** DOM id of the shared predictor panel. */
  panelId: string;
  /** Switches the panel to this sport before scrolling to it. */
  onPick: (sport: PredictorSport) => void;
}

const SPORT_LABEL: Record<CardSport, string> = { football: 'Football', basketball: "Men's Basketball", womens_basketball: "Women's Basketball", baseball: 'Baseball' };
// Both basketball teams play home games in the same arena.
// Baseball's venue always comes from the row, since "home" games can be at neutral sites.
const VENUE: Record<CardSport, string | null> = { football: 'Neyland Stadium', basketball: 'Food City Center', womens_basketball: 'Food City Center', baseball: null };

/**
 * Card order. A sport only gets a card while it has a game coming up, so one whose
 * season is over drops off by itself and comes back once its next schedule is synced.
 */
const SPORTS: CardSport[] = ['football', 'basketball', 'womens_basketball', 'baseball'];
// ESPN lists the whole baseball season months ahead; hold its card back until opening
// week. In season the next game is always closer than this.
const BASEBALL_LEAD_DAYS = 7;

const etParts = (iso: string) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true,
  }).formatToParts(new Date(iso));

const part = (ps: Intl.DateTimeFormatPart[], t: string) => ps.find((p) => p.type === t)?.value ?? '';

function formatWhen(iso: string) {
  const ps = etParts(iso);
  const date = `${part(ps, 'weekday')}, ${part(ps, 'month')} ${part(ps, 'day')}`;
  // Midnight ET is the "time not announced yet" placeholder.
  const tba = part(ps, 'hour') === '12' && part(ps, 'minute') === '00' && part(ps, 'dayPeriod') === 'AM';
  return { date, time: tba ? 'Time TBA' : `${part(ps, 'hour')}:${part(ps, 'minute')} ${part(ps, 'dayPeriod')} ET` };
}

function daysUntil(iso: string): number {
  const day = (d: Date) =>
    new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)}T00:00:00Z`).getTime();
  return Math.max(0, Math.round((day(new Date(iso)) - day(new Date())) / 86400000));
}

const pad = (n: number) => String(n).padStart(2, '0');

function opponentOf(g: { home_team: string; away_team: string }) {
  const home = g.home_team === 'Tennessee';
  return { name: home ? g.away_team : g.home_team, home };
}

/** A school's logo (Tennessee's is the Power T), or its monogram when we have no logo for it (or the image fails). */
function TeamBadge({ name, fallbackClass = 'bg-white text-vgd-bg', fallbackText }: { name: string; fallbackClass?: string; fallbackText?: string }) {
  const [failed, setFailed] = useState(false);
  const src = teamLogoUrl(name);
  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        width={36}
        height={36}
        className="w-9 h-9 object-contain flex-shrink-0"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <div className={`w-9 h-9 rounded-lg font-black text-[11px] flex items-center justify-center flex-shrink-0 ${fallbackClass}`}>
      {fallbackText ?? monogram(name)}
    </div>
  );
}

const monogram = (name: string) => name.replace(/[^A-Za-z ]/g, '').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

/** First row of each sport (rows arrive already sorted). */
function firstPerSport(rows: LiveGame[]): Partial<Record<CardSport, LiveGame>> {
  return Object.fromEntries(
    SPORTS.map((sport) => [sport, rows.find((g) => g.sport === sport)]).filter(([, g]) => g)
  );
}

export function UpcomingGamesStrip({ shownGameIds, panelId, onPick }: Props) {
  const [games, setGames] = useState<Partial<Record<CardSport, LiveGame>>>({});
  const [loading, setLoading] = useState(true);
  // Each sport's most recent finished game, shown above the countdown.
  const [lastGames, setLastGames] = useState<Partial<Record<CardSport, LiveGame>>>({});

  useEffect(() => {
    supabase
      .from('live_games')
      .select('id, sport, home_team, away_team, kickoff_time, status, venue')
      .in('status', ['pregame', 'live'])
      // A game stays on its card while it is live (until it goes final), not just before tip-off.
      .gte('kickoff_time', new Date(Date.now() - 8 * 3600 * 1000).toISOString())
      .order('kickoff_time', { ascending: true })
      .limit(200)
      .then(({ data }) => {
        const rows = (data as unknown as LiveGame[]) ?? [];
        setGames(firstPerSport(rows));
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    supabase
      .from('live_games')
      .select('id, sport, home_team, away_team, kickoff_time, status, home_score, away_score')
      .in('status', ['final', 'calculated'])
      .order('kickoff_time', { ascending: false })
      .limit(100)
      .then(({ data }) => {
        const rows = (data as unknown as LiveGame[]) ?? [];
        setLastGames(firstPerSport(rows));
      });
  }, []);

  const jump = (sport: PredictorSport) => {
    onPick(sport);
    document.getElementById(panelId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const sports = SPORTS.filter((sport) => {
    const g = games[sport];
    return g && (sport !== 'baseball' || daysUntil(g.kickoff_time) <= BASEBALL_LEAD_DAYS);
  });
  // Nothing coming up in any sport: no empty section.
  if (!loading && sports.length === 0) return null;
  const columns = ['', 'md:grid-cols-2', 'md:grid-cols-3', 'md:grid-cols-2 xl:grid-cols-4'][sports.length - 1] ?? 'md:grid-cols-2';

  return (
    <section aria-label="Upcoming games" className="space-y-3">
      <h2 className="text-sm font-extrabold tracking-[0.12em] uppercase text-white">Upcoming Games</h2>
      <div className={`grid grid-cols-1 ${columns} gap-4`}>
        {loading && [0, 1].map((i) => <div key={i} className="h-[206px] bg-vgd-card border border-white/[0.07] rounded-lg animate-pulse" />)}
        {sports.map((sport) => {
          const g = games[sport]!;
          // Only offer the jump when the panel is showing this very game;
          // otherwise (e.g. last night's game still on the panel) it would
          // scroll to picks for a different game.
          // Baseball has no predictor yet.
          const canPick = sport !== 'baseball' && shownGameIds[sport] === g.id;
          return (
            <GameCard
              key={sport}
              sport={sport}
              game={g}
              last={lastGames[sport]}
              status={g.status === 'live' ? 'Live now' : canPick ? 'Picks open' : 'Up next'}
              live={g.status === 'live'}
              onPick={canPick ? () => jump(sport) : undefined}
            />
          );
        })}
      </div>
    </section>
  );
}

function GameCard({
  sport, game, status, onPick, last, live = false,
}: {
  last?: { home_team: string; away_team: string; home_score: number; away_score: number };
  live?: boolean;
  sport: CardSport;
  game: { kickoff_time: string; home_team: string; away_team: string; venue?: string | null };
  status: string;
  onPick?: () => void;
}) {
  const { name, home } = opponentOf(game);
  const when = formatWhen(game.kickoff_time);
  const now = useNow();
  // A midnight ET kickoff is the "time not announced" placeholder: count whole
  // calendar days only, since an hours/minutes timer would be counting to nothing.
  const timeKnown = when.time !== 'Time TBA';
  const msLeft = Math.max(0, new Date(game.kickoff_time).getTime() - now);
  const days = timeKnown ? Math.floor(msLeft / 86400000) : daysUntil(game.kickoff_time);
  const rem = Math.floor((msLeft % 86400000) / 1000);
  const clock = `${pad(Math.floor(rem / 3600))}:${pad(Math.floor((rem % 3600) / 60))}:${pad(rem % 60)}`;
  return (
    <div className="bg-vgd-card border border-white/[0.07] rounded-lg overflow-hidden">
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-white/[0.07]">
        <span className="text-[10px] font-bold tracking-[0.12em] uppercase text-white">{SPORT_LABEL[sport]}</span>
        <span className="text-[10px] font-bold text-vgd-orange">{status}</span>
      </div>
      <div className="p-3.5 space-y-3">
        <div className="flex items-center gap-2.5">
          <TeamBadge name="Tennessee" fallbackClass="bg-vgd-orange text-vgd-bg" fallbackText="UT" />
          <span className="text-[10px] font-extrabold text-white/60">{home ? 'VS' : 'AT'}</span>
          <TeamBadge name={name} />
          <div className="text-lg font-extrabold leading-tight min-w-0 truncate text-white">{name}</div>
        </div>
        <div className="text-xs text-white/70 space-y-1">
          <div className="flex items-center gap-2"><Calendar className="w-3.5 h-3.5 text-vgd-orange" /><span className="font-bold text-white">{when.date}</span></div>
          <div className="flex items-center gap-2"><Clock className="w-3.5 h-3.5 text-vgd-orange" />{when.time}</div>
          {(game.venue ?? (home ? VENUE[sport] : null)) && (
            <div className="flex items-center gap-2"><MapPin className="w-3.5 h-3.5 text-vgd-orange flex-shrink-0" /><span className="truncate">{game.venue ?? VENUE[sport]}</span></div>
          )}
        </div>
        {last && <LastResult game={last} />}
        <div className="flex items-center justify-between gap-3">
          {/* "11:05:33:22" — days in orange, then hh:mm:ss. With no kickoff time yet it's the day count alone. */}
          {live ? (
            <div className="flex items-center gap-2 text-lg font-black text-vgd-orange uppercase tracking-wider">
              <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />Live
            </div>
          ) : timeKnown && msLeft === 0 ? (
            <span className="text-lg font-black text-vgd-orange uppercase tracking-wider">Game time</span>
          ) : (
          <div className="flex items-baseline">
            <span className="text-3xl font-black text-vgd-orange leading-none tabular-nums">{days}</span>
            {timeKnown ? (
              <span className="text-lg font-extrabold text-white leading-none tabular-nums">:{clock}</span>
            ) : (
              <span className="ml-1.5 text-[10px] font-bold tracking-widest uppercase text-white/60">{days === 1 ? 'day' : 'days'}</span>
            )}
          </div>
          )}
          {onPick && (
            <button
              onClick={onPick}
              className="px-3.5 py-2 rounded-lg bg-vgd-orange text-vgd-bg text-xs font-extrabold hover:bg-orange-400 transition-colors"
            >
              {live ? 'Play live' : 'Make your picks'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** "Last game · W 90–59 vs Wofford" from Tennessee's side. */
function LastResult({ game }: { game: { home_team: string; away_team: string; home_score: number; away_score: number } }) {
  const { name, home } = opponentOf(game);
  const tn = home ? game.home_score : game.away_score;
  const opp = home ? game.away_score : game.home_score;
  const won = tn > opp;
  return (
    <div className="flex items-center gap-2 text-xs text-white/70">
      <span className="text-[10px] font-bold tracking-widest uppercase text-white/50">Last game</span>
      <span className={`font-black ${won ? 'text-green-400' : tn < opp ? 'text-vgd-red' : 'text-white'}`}>{won ? 'W' : tn < opp ? 'L' : 'T'}</span>
      <span className="font-bold text-white tabular-nums">{tn}–{opp}</span>
      <span className="truncate">{home ? 'vs' : 'at'} {name}</span>
    </div>
  );
}
