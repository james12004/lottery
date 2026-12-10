import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Clock,
  Radio,
  RotateCcw,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import type { NBATeam } from '../data/teams';
import type { InGameAnalysis } from '../lib/probability/situationalModel';
import type { LiveNBAGame } from '../services/espnApi';
import { ProbabilityBar } from './ProbabilityBar';

interface InGameSimulatorProps {
  awayTeam: NBATeam;
  homeTeam: NBATeam;
  awayScore: number;
  homeScore: number;
  onChangeAwayScore: (val: number) => void;
  onChangeHomeScore: (val: number) => void;
  minutesRemaining: number;
  onChangeMinutesRemaining: (val: number) => void;
  isOvertime: boolean;
  onChangeIsOvertime: (val: boolean) => void;
  preGameSpread: number;
  analysis: InGameAnalysis;
  syncedLiveGame: LiveNBAGame | null;
  onSyncFromLiveGame: () => void;
  onResetSimulator: () => void;
}

function formatClock(totalMinutes: number, isOT: boolean): string {
  if (totalMinutes <= 0) return '終場 0:00';
  if (isOT) {
    const mins = Math.floor(totalMinutes);
    const secs = Math.round((totalMinutes - mins) * 60)
      .toString()
      .padStart(2, '0');
    return `OT ${mins}:${secs}`;
  }
  const elapsed = 48 - totalMinutes;
  const quarter = Math.min(4, Math.floor(elapsed / 12) + 1);
  const qRemaining = totalMinutes - (4 - quarter) * 12;
  const mins = Math.floor(Math.max(0, qRemaining));
  const secs = Math.round((Math.max(0, qRemaining) - mins) * 60)
    .toString()
    .padStart(2, '0');
  return `Q${quarter} ${mins}:${secs}`;
}

export const InGameSimulator: React.FC<InGameSimulatorProps> = ({
  awayTeam,
  homeTeam,
  awayScore,
  homeScore,
  onChangeAwayScore,
  onChangeHomeScore,
  minutesRemaining,
  onChangeMinutesRemaining,
  isOvertime,
  onChangeIsOvertime,
  preGameSpread,
  analysis,
  syncedLiveGame,
  onSyncFromLiveGame,
  onResetSimulator,
}) => {
  const [showWhatIf, setShowWhatIf] = useState(true);

  const clockLabel = formatClock(minutesRemaining, isOvertime);
  const diff = homeScore - awayScore;
  const diffLabel =
    diff === 0
      ? '平手'
      : diff > 0
        ? `${homeTeam.id} 領先 ${diff} 分`
        : `${awayTeam.id} 領先 ${Math.abs(diff)} 分`;

  // SVG Curve geometry
  const svgW = 540;
  const svgH = 180;
  const padX = 28;
  const padY = 18;
  const plotW = svgW - padX * 2;
  const plotH = svgH - padY * 2;

  const points = analysis.projectedCurve;
  const pathD = points
    .map((pt, idx) => {
      const x = padX + (idx / Math.max(1, points.length - 1)) * plotW;
      const y = padY + (1 - pt.homeWinProb) * plotH;
      return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');

  const areaD = `${pathD} L ${padX + plotW} ${padY + plotH} L ${padX} ${padY + plotH} Z`;

  return (
    <div className="space-y-6">
      {/* Probability Banner */}
      <ProbabilityBar
        awayTeam={awayTeam}
        homeTeam={homeTeam}
        awayWinProb={analysis.homeWinProb === 1 ? 0 : analysis.awayWinProb}
        homeWinProb={analysis.homeWinProb}
        detailLines={[
          `${clockLabel} ｜ ${diffLabel}`,
          `賽前讓分基準 ${preGameSpread >= 0 ? '+' : ''}${preGameSpread.toFixed(1)}`,
        ]}
      />

      {/* Situational Alerts */}
      {(analysis.isClutchTime || analysis.isGarbageTime) && (
        <div className="flex flex-wrap gap-3">
          {analysis.isClutchTime && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs font-medium text-amber-300">
              <Zap className="h-4 w-4 text-amber-400" />
              <span>
                <strong>關鍵時刻 (Clutch Time)</strong>：比賽最後 5 分鐘分差在 5 分以內，每一波得分都將大幅改變勝率。
              </span>
            </div>
          )}
          {analysis.isGarbageTime && (
            <div className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/70 px-4 py-2 text-xs font-medium text-slate-300">
              <AlertTriangle className="h-4 w-4 text-slate-400" />
              <span>
                <strong>勝負大致底定 (Garbage Time)</strong>：分差達 20 分以上且時間所剩不多。
              </span>
            </div>
          )}
        </div>
      )}

      {/* Main Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Automatic Live Scoreboard + Optional Simple What-If */}
        <div className="space-y-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-rose-400" />
              <h2 className="text-base font-bold text-white">即時賽況與比分</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onSyncFromLiveGame}
                disabled={!syncedLiveGame}
                title={
                  syncedLiveGame
                    ? '把上方選取比賽的 ESPN 即時比分帶入模擬器'
                    : '目前沒有選取進行中的比賽，所以無法同步'
                }
                className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-emerald-500/10"
              >
                同步 ESPN 即時比分
              </button>
              {!syncedLiveGame && (
                <span className="text-[11px] text-slate-500">
                  尚未選取進行中的比賽
                </span>
              )}
              <button
                type="button"
                onClick={() => setShowWhatIf((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                {showWhatIf ? '收合比分試算' : '假設比分試算'}
              </button>
            </div>
          </div>

          {/* Scoreboard Display */}
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4 rounded-2xl border border-slate-800 bg-slate-950/80 p-5 text-center">
            <div>
              <div className="text-xs font-semibold text-slate-400">
                客隊 {awayTeam.nameZh} ({awayTeam.id})
              </div>
              <div className="mt-2 font-mono text-5xl font-black text-white">{awayScore}</div>
            </div>

            <div className="flex flex-col items-center gap-1.5 px-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-3 py-1 font-mono text-xs font-bold text-amber-300">
                <Clock className="h-3.5 w-3.5" />
                {clockLabel}
              </span>
              <span className="text-[11px] text-slate-400">{diffLabel}</span>
            </div>

            <div>
              <div className="text-xs font-semibold text-slate-400">
                主隊 {homeTeam.nameZh} ({homeTeam.id})
              </div>
              <div className="mt-2 font-mono text-5xl font-black text-amber-400">{homeScore}</div>
            </div>
          </div>

          {/* Optional Simple What-If Controls */}
          {showWhatIf && (
            <div className="space-y-4 rounded-xl border border-slate-700/80 bg-slate-950/70 p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-amber-300">簡易比分假設試算 (What-if)</span>
                <button
                  type="button"
                  onClick={onResetSimulator}
                  className="inline-flex items-center gap-1 text-slate-400 hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" /> 歸零重設
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 text-center">
                <div className="space-y-1.5">
                  <div className="text-[11px] text-slate-400">{awayTeam.id} 得分調整</div>
                  <input
                    type="number"
                    min={0}
                    value={awayScore}
                    aria-label={`${awayTeam.nameZh}目前得分，直接輸入數字`}
                    onChange={(e) => {
                      const v = Math.floor(Number(e.target.value));
                      onChangeAwayScore(Number.isNaN(v) ? 0 : Math.max(0, v));
                    }}
                    className="mx-auto block w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-center font-mono text-lg font-bold text-white outline-none focus:border-amber-400"
                  />
                  <div className="flex justify-center gap-1.5">
                    {[-1, 1, 2, 3].map((delta) => (
                      <button
                        key={delta}
                        type="button"
                        onClick={() => onChangeAwayScore(Math.max(0, awayScore + delta))}
                        className="rounded-lg bg-slate-800 px-2.5 py-1 font-mono text-xs font-bold text-sky-300 hover:bg-slate-700"
                      >
                        {delta > 0 ? `+${delta}` : delta}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] text-slate-400">{homeTeam.id} 得分調整</div>
                  <input
                    type="number"
                    min={0}
                    value={homeScore}
                    aria-label={`${homeTeam.nameZh}目前得分，直接輸入數字`}
                    onChange={(e) => {
                      const v = Math.floor(Number(e.target.value));
                      onChangeHomeScore(Number.isNaN(v) ? 0 : Math.max(0, v));
                    }}
                    className="mx-auto block w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-center font-mono text-lg font-bold text-amber-400 outline-none focus:border-amber-400"
                  />
                  <div className="flex justify-center gap-1.5">
                    {[-1, 1, 2, 3].map((delta) => (
                      <button
                        key={delta}
                        type="button"
                        onClick={() => onChangeHomeScore(Math.max(0, homeScore + delta))}
                        className="rounded-lg bg-slate-800 px-2.5 py-1 font-mono text-xs font-bold text-amber-300 hover:bg-slate-700"
                      >
                        {delta > 0 ? `+${delta}` : delta}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {[
                    { label: 'Q1 開始', mins: 48, ot: false },
                    { label: '半場', mins: 24, ot: false },
                    { label: 'Q4 開始', mins: 12, ot: false },
                    { label: '最後 2 分', mins: 2, ot: false },
                    { label: 'OT 延長', mins: 5, ot: true },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        onChangeIsOvertime(preset.ot);
                        onChangeMinutesRemaining(preset.mins);
                      }}
                      className="rounded-md bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-700"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                  <span>← 開賽</span>
                  <span>終場 →</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={isOvertime ? 5 : 48}
                  step={0.5}
                  aria-label="比賽進行時間，左邊是開賽，右邊是終場"
                  value={
                    isOvertime
                      ? 5 - Math.min(5, minutesRemaining)
                      : 48 - Math.min(48, minutesRemaining)
                  }
                  onChange={(e) =>
                    onChangeMinutesRemaining(
                      (isOvertime ? 5 : 48) - parseFloat(e.target.value),
                    )
                  }
                  className="w-full accent-amber-400"
                />
              </div>
            </div>
          )}
        </div>

        {/* Right: Win Probability Projection Curve */}
        <div className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-6">
          <div>
            <div className="mb-3 flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-sky-400" />
                <h2 className="text-base font-bold text-white">主隊勝率預測走勢</h2>
              </div>
              <span className="font-mono text-xs text-slate-400">
                剩餘時間期待分差 {analysis.remainingPreGameComponent >= 0 ? '+' : ''}
                {analysis.remainingPreGameComponent.toFixed(1)}
              </span>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3">
              <svg viewBox={`0 0 ${svgW} ${svgH}`} className="h-48 w-full overflow-visible">
                <defs>
                  <linearGradient id="winProbGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.35" />
                    <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.02" />
                  </linearGradient>
                </defs>

                <line
                  x1={padX}
                  y1={padY + plotH / 2}
                  x2={padX + plotW}
                  y2={padY + plotH / 2}
                  stroke="#475569"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />
                <text x={4} y={padY + 4} fill="#94a3b8" fontSize="10">
                  100%
                </text>
                <text x={8} y={padY + plotH / 2 + 3} fill="#94a3b8" fontSize="10">
                  50%
                </text>
                <text x={12} y={padY + plotH + 3} fill="#94a3b8" fontSize="10">
                  0%
                </text>

                {points.length > 1 && (
                  <>
                    <path d={areaD} fill="url(#winProbGrad)" />
                    <path
                      d={pathD}
                      fill="none"
                      stroke="#fbbf24"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </>
                )}

                {points.map((pt, idx) => {
                  const x = padX + (idx / Math.max(1, points.length - 1)) * plotW;
                  const y = padY + (1 - pt.homeWinProb) * plotH;
                  if (idx !== 0 && idx !== points.length - 1 && idx !== Math.floor(points.length / 2)) {
                    return null;
                  }
                  return (
                    <g key={pt.minuteLabel}>
                      <circle cx={x} cy={y} r="3.5" fill="#fbbf24" />
                      <text
                        x={x}
                        y={svgH - 2}
                        textAnchor="middle"
                        fill="#94a3b8"
                        fontSize="10"
                      >
                        {pt.minuteLabel}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          <div className="mt-4 space-y-2 rounded-xl border border-slate-800/80 bg-slate-950/60 p-3.5 text-xs text-slate-300">
            <div className="flex justify-between">
              <span className="text-slate-400">目前比分差 (主 - 客)</span>
              <span className="font-mono font-bold text-white">
                {analysis.scoreDiff >= 0 ? '+' : ''}
                {analysis.scoreDiff} 分
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">剩餘時間賽前實力期望修正</span>
              <span className="font-mono font-bold text-sky-300">
                {analysis.remainingPreGameComponent >= 0 ? '+' : ''}
                {analysis.remainingPreGameComponent.toFixed(2)} 分
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
