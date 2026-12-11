import React, { useMemo } from 'react';
import { AlertCircle, Calendar, ListOrdered, RefreshCw } from 'lucide-react';
import type { LiveNBAGame } from '../services/espnApi';
import { resolveTeamByAbbr } from '../data/teams';
import { buildPickList, type PickListPrediction, type PickRow } from '../lib/pickList';
import type { GameCardPrediction } from './LiveScoreboardBar';

/**
 * 今日清單（大改計畫任務 1）：打開網頁第一眼看到的畫面。
 *
 * 還沒開打的每一場一列，寫好對戰、選誰、贏的機率幾%、
 * 預測贏幾分、預測總分幾分，照把握程度由高到低排。
 * 不用點、不用填；點一列可以進賽前預測詳細頁。
 * 已開打／已結束的沉到底部並標明狀態，不跟還沒開打的混在一起。
 */

interface PickListViewProps {
  games: LiveNBAGame[];
  predictionsByGameId: Record<string, GameCardPrediction>;
  loading: boolean;
  source: 'espn-live' | 'fallback';
  errorMessage?: string;
  lastUpdated: string | null;
  onRefresh: () => void;
  onSelectGame: (game: LiveNBAGame) => void;
  modelTrainedAt: string;
  modelBaseVersion: string;
  modelTotalGames: number;
}

const taipeiDayFormat = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});
const taipeiTimeFormat = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const taipeiMonthDayFormat = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  month: 'numeric',
  day: 'numeric',
});

/** 開打時間（台灣時間）：今天／明天標出來，其他天顯示日期。 */
function formatTipTime(game: LiveNBAGame): string {
  if (!game.date) return game.statusDetail;
  const tip = new Date(game.date);
  if (Number.isNaN(tip.getTime())) return game.statusDetail;

  const now = new Date();
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const tipDay = taipeiDayFormat.format(tip);
  const time = taipeiTimeFormat.format(tip);
  if (tipDay === taipeiDayFormat.format(now)) return `今天 ${time}`;
  if (tipDay === taipeiDayFormat.format(tomorrow)) return `明天 ${time}`;
  return `${taipeiMonthDayFormat.format(tip)} ${time}`;
}

function teamNameZh(espnAbbr: string, fallback: string): string {
  return resolveTeamByAbbr(espnAbbr)?.nameZh ?? fallback;
}

const GRID =
  'grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 ' +
  'md:grid-cols-[104px_minmax(230px,1fr)_190px_124px_116px_116px] md:gap-y-0';

function UpcomingRow({
  row,
  rank,
  prediction,
  onSelectGame,
}: {
  row: PickRow;
  rank: number;
  prediction: GameCardPrediction | undefined;
  onSelectGame: (game: LiveNBAGame) => void;
}) {
  const { game } = row;
  const awayName = teamNameZh(game.away.espnAbbr, game.away.displayName);
  const homeName = teamNameZh(game.home.espnAbbr, game.home.displayName);
  const pickName = row.pickSide === 'home' ? homeName : awayName;
  const pickPct = Math.round(row.pickProb * 100);

  return (
    <button
      type="button"
      onClick={() => onSelectGame(game)}
      className={`${GRID} w-full border-t border-slate-800/80 text-left transition first:border-t-0 hover:bg-slate-800/40`}
      title="點一下看這場的詳細分析"
    >
      {/* 開打時間 */}
      <span className="order-1 text-xs font-medium tabular-nums text-slate-400 md:order-none">
        {formatTipTime(game)}
      </span>

      {/* 把握程度（手機版排在右上） */}
      <span className="order-2 text-right md:order-none md:hidden">
        <span className="font-mono text-xl font-extrabold tabular-nums text-amber-300">
          {pickPct}%
        </span>
      </span>

      {/* 對戰 */}
      <span className="order-3 col-span-2 min-w-0 md:order-none md:col-span-1">
        <span className={row.pickSide === 'away' ? 'font-bold text-white' : 'text-slate-300'}>
          {awayName}
        </span>
        <span className="mx-1.5 text-xs text-slate-500">@</span>
        <span className={row.pickSide === 'home' ? 'font-bold text-white' : 'text-slate-300'}>
          {homeName}
        </span>
        <span className="ml-2 text-[11px] tabular-nums text-slate-500">
          {game.away.teamId} {game.away.record} · {game.home.teamId} {game.home.record}
        </span>
        {(prediction?.awayB2B || prediction?.homeB2B) && (
          <span className="ml-2 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-bold text-amber-300">
            {prediction.awayB2B && prediction.homeB2B
              ? '兩隊都 B2B'
              : prediction.awayB2B
                ? `${game.away.teamId} B2B`
                : `${game.home.teamId} B2B`}
          </span>
        )}
      </span>

      {/* 選誰 */}
      <span className="order-4 md:order-none">
        <span className="mr-1.5 text-[11px] text-slate-500 md:hidden">選</span>
        <span className="font-bold text-amber-300">{pickName}</span>
        <span className="ml-1 text-[11px] text-slate-500">
          ({row.pickSide === 'home' ? '主' : '客'})
        </span>
      </span>

      {/* 贏的機率 */}
      <span className="order-5 hidden md:order-none md:block">
        <span className="font-mono text-xl font-extrabold tabular-nums text-amber-300">
          {pickPct}%
        </span>
        <span className="mt-1 block h-1 w-20 overflow-hidden rounded-full bg-slate-800">
          <span
            className="block h-full rounded-full bg-amber-400"
            style={{ width: `${pickPct}%` }}
          />
        </span>
      </span>

      {/* 預測贏幾分／預測總分 */}
      <span className="order-6 text-right md:order-none md:text-left">
        <span className="text-[11px] text-slate-500 md:hidden">預測贏 </span>
        <span className="font-mono text-sm font-bold tabular-nums text-slate-100">
          {row.predictedMargin.toFixed(1)}
        </span>
        <span className="text-[11px] text-slate-500"> 分</span>
        <span className="ml-3 text-[11px] text-slate-500 md:hidden">總分 </span>
        <span className="font-mono text-sm font-bold tabular-nums text-slate-100 md:hidden">
          {row.projectedTotal.toFixed(1)}
        </span>
      </span>
      <span className="hidden md:block">
        <span className="font-mono text-sm font-bold tabular-nums text-slate-100">
          {row.projectedTotal.toFixed(1)}
        </span>
        <span className="text-[11px] text-slate-500"> 分</span>
      </span>

      <span className="sr-only">把握程度第 {rank} 名</span>
    </button>
  );
}

function StartedRow({
  row,
  onSelectGame,
}: {
  row: PickRow;
  onSelectGame: (game: LiveNBAGame) => void;
}) {
  const { game } = row;
  const awayName = teamNameZh(game.away.espnAbbr, game.away.displayName);
  const homeName = teamNameZh(game.home.espnAbbr, game.home.displayName);
  const pickName = row.pickSide === 'home' ? homeName : awayName;
  const isLive = game.statusState === 'in';

  return (
    <button
      type="button"
      onClick={() => onSelectGame(game)}
      className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-800/80 px-4 py-2.5 text-left opacity-70 transition first:border-t-0 hover:bg-slate-800/40 hover:opacity-100"
      title="點一下看這場的詳細分析"
    >
      <span
        className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
          isLive ? 'text-rose-400' : 'text-slate-400'
        }`}
      >
        {isLive && <span className="h-1.5 w-1.5 animate-ping rounded-full bg-rose-500" />}
        {isLive ? `進行中 · ${game.statusDetail}` : '已結束'}
      </span>
      <span className="text-sm text-slate-300">
        {awayName} @ {homeName}
      </span>
      <span className="font-mono text-sm font-bold tabular-nums text-slate-100">
        {game.away.score} : {game.home.score}
      </span>
      <span className="text-xs text-slate-500">
        賽前預測：選{pickName}，贏的機率 {Math.round(row.pickProb * 100)}%
      </span>
    </button>
  );
}

export const PickListView: React.FC<PickListViewProps> = ({
  games,
  predictionsByGameId,
  loading,
  source,
  errorMessage,
  lastUpdated,
  onRefresh,
  onSelectGame,
  modelTrainedAt,
  modelBaseVersion,
  modelTotalGames,
}) => {
  const { upcoming, started } = useMemo(
    () =>
      buildPickList(
        games,
        predictionsByGameId as Record<string, PickListPrediction>
      ),
    [games, predictionsByGameId]
  );

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/90 shadow-xl">
      {/* 標題列 */}
      <div className="flex flex-wrap items-end justify-between gap-3 px-4 pb-3 pt-4">
        <div>
          <h2 className="flex items-center gap-2 text-base font-extrabold tracking-tight text-white sm:text-lg">
            <ListOrdered className="h-5 w-5 text-amber-400" />
            今日清單：選誰、贏的機率
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            還沒開打的比賽照把握程度排，最有把握的在最上面。不用輸入任何東西，點一列可以看詳細分析。
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-400">
          <span className="hidden tabular-nums sm:inline">
            模型 {modelTrainedAt} · {modelTotalGames} 場
            {modelBaseVersion ? ` · ${modelBaseVersion}` : ''}
          </span>
          {lastUpdated && (
            <span className="hidden tabular-nums lg:inline">
              更新於 {new Date(lastUpdated).toLocaleTimeString('zh-TW', { hour12: false })}
            </span>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            重新整理
          </button>
        </div>
      </div>

      {source === 'fallback' && errorMessage && (
        <div className="mx-4 mb-3 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>無法連線至 ESPN API（{errorMessage}），清單可能不完整。</span>
        </div>
      )}

      {loading && games.length === 0 ? (
        <p className="border-t border-slate-800/80 px-4 py-10 text-center text-sm text-slate-400">
          載入比賽中……
        </p>
      ) : upcoming.length === 0 && started.length === 0 ? (
        <p className="flex items-center justify-center gap-2 border-t border-slate-800/80 px-4 py-10 text-center text-sm text-slate-400">
          <Calendar className="h-4 w-4 text-slate-500" />
          今天沒有比賽，下一批比賽出來會自動出現在這裡。
        </p>
      ) : (
        <>
          {upcoming.length > 0 ? (
            <>
              {/* 欄位標題（桌面版） */}
              <div className="hidden grid-cols-[104px_minmax(230px,1fr)_190px_124px_116px_116px] items-center gap-x-4 border-t border-slate-800/80 bg-slate-950/50 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 md:grid">
                <span>開打時間</span>
                <span>對戰（客隊 @ 主隊）</span>
                <span>選誰</span>
                <span>贏的機率</span>
                <span>預測贏幾分</span>
                <span>預測總分</span>
              </div>
              <div>
                {upcoming.map((row, i) => (
                  <UpcomingRow
                    key={row.game.id}
                    row={row}
                    rank={i + 1}
                    prediction={predictionsByGameId[row.game.id]}
                    onSelectGame={onSelectGame}
                  />
                ))}
              </div>
            </>
          ) : (
            <p className="border-t border-slate-800/80 px-4 py-6 text-center text-sm text-slate-400">
              今天的比賽都已經開打或結束了，下一批比賽出來會自動出現在這裡。
            </p>
          )}

          {started.length > 0 && (
            <>
              <div className="border-t border-slate-800 bg-slate-950/50 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                已開打／已結束（賽前預測僅供對照）
              </div>
              <div>
                {started.map((row) => (
                  <StartedRow key={row.game.id} row={row} onSelectGame={onSelectGame} />
                ))}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
};
