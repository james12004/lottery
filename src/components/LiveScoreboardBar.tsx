import React, { useRef } from 'react';
import {
  Radio,
  RefreshCw,
  Calendar,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import type { LiveNBAGame } from '../services/espnApi';
import { resolveTeamByAbbr } from '../data/teams';

export interface GameCardPrediction {
  awayWinProb: number;
  homeWinProb: number;
  projectedSpread: number;
  projectedTotal: number;
  awayB2B: boolean;
  homeB2B: boolean;
  awayInjuriesCount: number;
  homeInjuriesCount: number;
}

interface LiveScoreboardBarProps {
  games: LiveNBAGame[];
  predictionsByGameId: Record<string, GameCardPrediction>;
  loading: boolean;
  source: 'espn-live' | 'fallback';
  errorMessage?: string;
  selectedGameId: string | null;
  lastUpdated: string | null;
  onRefresh: () => void;
  onSelectGame: (game: LiveNBAGame) => void;
}

function formatStatusInTaiwanTime(game: LiveNBAGame): string {
  if (game.statusState === 'in') {
    return game.statusDetail;
  }
  if (game.statusState === 'post') {
    return '已結束 (Final)';
  }
  if (!game.date) {
    return game.statusDetail;
  }
  const parsed = new Date(game.date);
  if (Number.isNaN(parsed.getTime())) {
    return game.statusDetail;
  }
  const formatted = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(parsed);
  return `${formatted} 台灣時間`;
}

export const LiveScoreboardBar: React.FC<LiveScoreboardBarProps> = ({
  games,
  predictionsByGameId,
  loading,
  source,
  errorMessage,
  selectedGameId,
  lastUpdated,
  onRefresh,
  onSelectGame,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const handleScroll = (direction: 'left' | 'right') => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const offset = direction === 'left' ? -520 : 520;
    el.scrollBy({ left: offset, behavior: 'smooth' });
  };

  return (
    <section className="border-b border-slate-800/80 bg-slate-900/70 backdrop-blur">
      <div className="mx-auto max-w-7xl px-4 py-3">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 font-medium text-emerald-400 ring-1 ring-emerald-500/30">
              <Radio className="h-3 w-3 animate-pulse" />
              近期賽程與自動勝率預測
            </span>
            <span className="text-slate-400">
              {games.length > 0
                ? `已自動載入近期 ${games.length} 場賽事（含 B2B 與傷兵自動評估）。點一場比賽只會選取它，不會自動跳頁；可左右滑動查看更多賽事。`
                : '近期無排定賽事，可直接使用下方模擬器'}
            </span>
          </div>

          <div className="flex items-center gap-3 text-slate-400">
            {lastUpdated && (
              <span className="hidden sm:inline">
                更新於 {new Date(lastUpdated).toLocaleTimeString('zh-TW', { hour12: false })}
              </span>
            )}
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              重新整理
            </button>
          </div>
        </div>

        {source === 'fallback' && errorMessage && (
          <div className="mb-2 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>無法連線至 ESPN API（{errorMessage}），目前使用內建 30 隊數據模式。</span>
          </div>
        )}

        {games.length > 0 ? (
          <div className="relative flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleScroll('left')}
              aria-label="往左捲動賽程"
              title="往左看更多賽事"
              className="flex h-10 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-800/90 text-slate-300 shadow transition hover:border-amber-400/70 hover:bg-slate-700 hover:text-amber-300"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>

            <div
              ref={scrollContainerRef}
              className="no-scrollbar flex flex-1 gap-3 overflow-x-auto pb-1.5 scroll-smooth"
            >
              {games.map((game) => {
                const isSelected = game.id === selectedGameId;
                const isLive = game.statusState === 'in';
                const isPost = game.statusState === 'post';
                const pred = predictionsByGameId[game.id];
                const awayTeamObj = resolveTeamByAbbr(game.away.espnAbbr);
                const homeTeamObj = resolveTeamByAbbr(game.home.espnAbbr);

                const awayPct = pred ? Math.round(pred.awayWinProb * 100) : 50;
                const homePct = pred ? 100 - awayPct : 50;

                return (
                  <button
                    key={game.id}
                    type="button"
                    onClick={() => onSelectGame(game)}
                    className={`group flex min-w-[235px] shrink-0 flex-col justify-between rounded-xl border p-3 text-left transition ${
                      isSelected
                        ? 'border-amber-400/80 bg-slate-800/95 shadow-lg shadow-amber-500/10'
                        : 'border-slate-800 bg-slate-900/95 hover:border-slate-700 hover:bg-slate-800/70'
                    }`}
                  >
                    {/* Top status row */}
                    <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          isLive
                            ? 'text-rose-400'
                            : isPost
                              ? 'text-slate-400'
                              : 'text-sky-400'
                        }`}
                      >
                        {isLive && (
                          <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-ping" />
                        )}
                        {isLive
                          ? `進行中 · ${formatStatusInTaiwanTime(game)}`
                          : isPost
                            ? '已結束'
                            : `未開賽 · ${formatStatusInTaiwanTime(game)}`}
                      </span>
                      {isSelected && (
                        <span className="rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-slate-950">
                          目前查看中
                        </span>
                      )}
                      {game.oddsDetail && (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                          {game.oddsDetail}
                        </span>
                      )}
                    </div>

                    {/* Teams & Scores */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-slate-100">{game.away.teamId}</span>
                          <span className="text-[11px] text-slate-400">{game.away.record}</span>
                          {pred?.awayB2B && (
                            <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-bold text-amber-300">
                              B2B
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-sm font-bold text-slate-100">
                          {game.statusState === 'pre' ? '–' : game.away.score}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-slate-100">
                            {game.home.teamId}{' '}
                            <span className="text-[10px] font-normal text-slate-500">(主)</span>
                          </span>
                          <span className="text-[11px] text-slate-400">{game.home.record}</span>
                          {pred?.homeB2B && (
                            <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-bold text-amber-300">
                              B2B
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-sm font-bold text-amber-300">
                          {game.statusState === 'pre' ? '–' : game.home.score}
                        </span>
                      </div>
                    </div>

                    {/* Embedded Pre-Game Win Probability Bar */}
                    {pred && (
                      <div className="mt-2.5 border-t border-slate-800/80 pt-2">
                        <div className="mb-1 flex items-center justify-between text-[10px] text-slate-400">
                          <span>賽前預測：{game.away.teamId} {awayPct}%</span>
                          <span>{game.home.teamId} {homePct}%</span>
                        </div>
                        <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                          <div
                            style={{
                              width: `${awayPct}%`,
                              backgroundColor: awayTeamObj?.color ?? '#38bdf8',
                            }}
                          />
                          <div
                            style={{
                              width: `${homePct}%`,
                              backgroundColor:
                                homeTeamObj?.color === awayTeamObj?.color
                                  ? '#f59e0b'
                                  : (homeTeamObj?.color ?? '#f59e0b'),
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => handleScroll('right')}
              aria-label="往右捲動賽程"
              title="往右看更多賽事"
              className="flex h-10 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-800/90 text-slate-300 shadow transition hover:border-amber-400/70 hover:bg-slate-700 hover:text-amber-300"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2 rounded-xl border border-dashed border-slate-800 bg-slate-900/40 px-4 py-2.5 text-xs text-slate-400">
            <Calendar className="h-4 w-4 text-slate-500" />
            <span>目前沒有近期 NBA 賽程資料；你可以自由選擇下方 30 支球隊進行模擬。</span>
          </div>
        )}
      </div>
    </section>
  );
};
