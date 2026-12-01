import { useEffect, useState } from 'react';
import { Zap } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useNow } from '../../lib/useNow';
import { teamLogoUrl } from '../../lib/teamLogos';
import { DashboardCard } from '../ui/DashboardCard';
import type { LiveGame } from './LiveGameStatsPanel';

// Top-of-page "Upcoming Game" card for men's and women's basketball. The
// football card (UpcomingGameCard) is built on ESPN's football schedule and
// season stat ranks; basketball works from the live_games row itself, plus
// Tennessee's record and last result computed from that sport's finished rows.

const SPORT_LABEL = { basketball: "Men's Basketball", womens_basketball: "Women's Basketball" } as const;

interface FinishedRow { home_team: string; away_team: string; home_score: number; away_score: number; kickoff_time: string }

function TeamLogo({ name, size = 26 }: { name: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const src = teamLogoUrl(name);
  if (src && !failed) {
    return (
      <img
        src={src}
        alt={name}
        width={size}
        height={size}
        className="object-contain rounded-md bg-white/5 flex-shrink-0"
        style={{ width: size, height: size }}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <div
      className="rounded-full bg-vgd-orange/20 flex items-center justify-center text-vgd-orange font-black flex-shrink-0"
      style={{ width: size, height: size, fontSize: size * 0.35 }}
    >
      {name.slice(0, 2).toUpperCase()}
    </div>
  );
}

function formatTip(iso: string) {
  return new Date(iso).toLocaleString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York', timeZoneName: 'short',
  });
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[auto_1fr] items-center py-0.5 border-b border-white/[0.05] last:border-0 gap-3">
      <span className="text-[9px] text-white uppercase tracking-wider w-24">{label}</span>
      <span className="text-white text-xs font-semibold text-right truncate">{value}</span>
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');

export function BasketballUpcomingCard({ game }: { game: LiveGame }) {
  const sport = game.sport === 'womens_basketball' ? 'womens_basketball' : 'basketball';
  const tnHome = game.home_team === 'Tennessee';
  const opponent = tnHome ? game.away_team : game.home_team;
  const [finished, setFinished] = useState<FinishedRow[] | null>(null);

  useEffect(() => {
    // Season = finished games of this sport since the summer before tip-off.
    const tip = new Date(game.kickoff_time);
    const seasonStart = new Date(Date.UTC(tip.getUTCMonth() >= 6 ? tip.getUTCFullYear() : tip.getUTCFullYear() - 1, 6, 1));
    supabase
      .from('live_games')
      .select('home_team, away_team, home_score, away_score, kickoff_time')
      .eq('sport', sport)
      .in('status', ['final', 'calculated'])
      .gte('kickoff_time', seasonStart.toISOString())
      .lt('kickoff_time', game.kickoff_time)
      .order('kickoff_time', { ascending: false })
      .then(({ data }) => setFinished((data as FinishedRow[]) ?? []));
  }, [sport, game.kickoff_time]);

  const now = useNow();
  const msLeft = Math.max(0, new Date(game.kickoff_time).getTime() - now);
  const secs = Math.floor(msLeft / 1000);
  const days = Math.floor(secs / 86400);

  const tnPts = (g: FinishedRow) => (g.home_team === 'Tennessee' ? g.home_score : g.away_score);
  const oppPts = (g: FinishedRow) => (g.home_team === 'Tennessee' ? g.away_score : g.home_score);
  const wins = finished?.filter((g) => tnPts(g) > oppPts(g)).length ?? 0;
  const losses = finished?.filter((g) => tnPts(g) < oppPts(g)).length ?? 0;
  const last = finished?.[0];
  const lastStr = last
    ? `${tnPts(last) > oppPts(last) ? 'W' : tnPts(last) < oppPts(last) ? 'L' : 'T'} ${tnPts(last)}–${oppPts(last)} ${last.home_team === 'Tennessee' ? 'vs' : 'at'} ${last.home_team === 'Tennessee' ? last.away_team : last.home_team}`
    : '—';

  const spread = game.spread_line_tn != null ? `Tennessee ${game.spread_line_tn > 0 ? '+' : ''}${game.spread_line_tn}` : '—';
  const total = game.total_points_line != null ? String(game.total_points_line) : '—';

  return (
    <DashboardCard
      title={`UPCOMING GAME · ${SPORT_LABEL[sport]}`}
      metadataTag={
        <span className="flex items-center gap-1 text-vgd-orange text-[10px] font-bold uppercase tracking-wider">
          <Zap className="w-3 h-3" />
          UPCOMING
        </span>
      }
      className="w-full h-[220px] lg:h-[320px]"
    >
      <div className="px-3 py-2 flex flex-col h-full">
        <div className="flex items-center justify-center gap-2 py-0.5 lg:py-1 flex-shrink-0">
          <TeamLogo name="Tennessee" />
          <span className="text-white font-bold text-sm">Tennessee</span>
          <span className="text-white text-xs font-bold uppercase tracking-wider mx-1">{tnHome ? 'vs' : 'at'}</span>
          <span className="text-white font-bold text-sm truncate">{opponent}</span>
          <TeamLogo name={opponent} />
        </div>

        {msLeft > 0 ? (
          <div className="bg-gradient-to-b from-vgd-orange/[0.12] to-vgd-orange/[0.02] border border-vgd-orange/25 rounded-lg px-1 py-1.5 lg:py-2 mb-1 text-center flex-shrink-0">
            <div className="flex items-center justify-center gap-0.5">
              <span className="text-3xl lg:text-6xl font-black text-white leading-none tabular-nums">{days}</span>
              <span className="text-xl lg:text-4xl font-extrabold text-vgd-orange animate-pulse">:</span>
              <span className="text-3xl lg:text-6xl font-black text-white leading-none tabular-nums">{pad(Math.floor((secs % 86400) / 3600))}</span>
              <span className="text-xl lg:text-4xl font-extrabold text-vgd-orange animate-pulse">:</span>
              <span className="text-3xl lg:text-6xl font-black text-white leading-none tabular-nums">{pad(Math.floor((secs % 3600) / 60))}</span>
              <span className="text-xl lg:text-4xl font-extrabold text-vgd-orange animate-pulse">:</span>
              <span className="text-3xl lg:text-6xl font-black text-vgd-orange leading-none tabular-nums">{pad(secs % 60)}</span>
            </div>
            <p className="text-[8px] lg:text-[10px] text-white mt-0.5 lg:mt-1 leading-tight">{formatTip(game.kickoff_time)}</p>
          </div>
        ) : (
          <div className="flex items-center justify-center pb-2">
            <span className="text-[11px] text-white">{formatTip(game.kickoff_time)}</span>
          </div>
        )}

        <div className="h-px bg-white/[0.06] mb-1" />

        <div className="flex-1 flex flex-col justify-center">
          <Row label="TN Record" value={finished ? `${wins}-${losses}` : '—'} />
          <Row label="Last Game" value={lastStr} />
          <Row label="Venue" value={game.venue ?? '—'} />
          <Row label="Spread" value={spread} />
          <Row label="Over/Under" value={total} />
        </div>
      </div>
    </DashboardCard>
  );
}
