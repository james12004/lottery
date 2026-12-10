import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BatteryCharging,
  ChevronDown,
  ChevronUp,
  HeartPulse,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { type NBATeam } from '../data/teams';
import type {
  PreGameAnalysis,
  RestStatus,
} from '../lib/probability/situationalModel';
import type { TeamInjuryReport } from '../services/espnApi';
import { ProbabilityBar } from './ProbabilityBar';
import { TeamPicker } from './TeamPicker';
import { ParlayCalculator } from './ParlayCalculator';
import { SportslotteryPanel } from './SportslotteryPanel';
import type { ParlayGame } from '../lib/sportslottery/parlay';
import type { SportslotterySnapshot } from '../lib/sportslottery/snapshot';

interface PreGameViewProps {
  awayTeam: NBATeam;
  homeTeam: NBATeam;
  onChangeAwayTeam: (team: NBATeam) => void;
  onChangeHomeTeam: (team: NBATeam) => void;
  onSwapTeams: () => void;
  todayTeamIds: ReadonlySet<string>;
  isNeutralSite: boolean;
  onChangeNeutralSite: (val: boolean) => void;
  awayRestStatus: RestStatus;
  homeRestStatus: RestStatus;
  onChangeAwayRestStatus: (val: RestStatus) => void;
  onChangeHomeRestStatus: (val: RestStatus) => void;
  awayInjuryImpact: number;
  homeInjuryImpact: number;
  onChangeAwayInjuryImpact: (val: number) => void;
  onChangeHomeInjuryImpact: (val: number) => void;
  awayInjuryReport?: TeamInjuryReport;
  homeInjuryReport?: TeamInjuryReport;
  isManualOverride: boolean;
  onResetToAuto: () => void;
  enableFourFactors: boolean;
  onChangeEnableFourFactors: (val: boolean) => void;
  enableMomentum: boolean;
  onChangeEnableMomentum: (val: boolean) => void;
  analysis: PreGameAnalysis;
  /** 訓練權重的訓練時間（例如 2026-12-06），顯示在勝率條下方。 */
  modelTrainedAt?: string;
  onGoToLiveSimulator: () => void;
  /** 運彩對照用的比賽 key（預測紀錄 id），盤口與快照都用它對齊。 */
  sportslotteryGameKey: string;
  /** 運彩對照用的比賽日期（YYYY-MM-DD）。 */
  sportslotteryGameDate: string;
  /** 今天賽程列上的比賽（附賽前分析），供過關計算器選注。 */
  parlayGames: ParlayGame[];
  /** 運彩快照變更時（使用者輸入盤口／賠率），同步進預測紀錄。 */
  onSportslotterySnapshotChange: (recordId: string, snapshot: SportslotterySnapshot) => void;
}

const REST_LABELS: Record<RestStatus, string> = {
  normal: '正常休息 (1-2天)',
  b2b: '背靠背出賽 (B2B)',
  '3_in_4': '4天3戰疲勞',
  rested_3plus: '充分休息 (3天+)',
};

const REST_OPTIONS: { value: RestStatus; label: string }[] = [
  { value: 'normal', label: '正常休息 (1-2天)' },
  { value: 'b2b', label: '背靠背 (B2B)' },
  { value: '3_in_4', label: '4天3戰疲勞' },
  { value: 'rested_3plus', label: '充分休息 (3天+)' },
];

export const PreGameView: React.FC<PreGameViewProps> = ({
  awayTeam,
  homeTeam,
  onChangeAwayTeam,
  onChangeHomeTeam,
  onSwapTeams,
  todayTeamIds,
  isNeutralSite,
  onChangeNeutralSite,
  awayRestStatus,
  homeRestStatus,
  onChangeAwayRestStatus,
  onChangeHomeRestStatus,
  awayInjuryImpact,
  homeInjuryImpact,
  onChangeAwayInjuryImpact,
  onChangeHomeInjuryImpact,
  awayInjuryReport,
  homeInjuryReport,
  isManualOverride,
  onResetToAuto,
  enableFourFactors,
  onChangeEnableFourFactors,
  enableMomentum,
  onChangeEnableMomentum,
  analysis,
  modelTrainedAt,
  onGoToLiveSimulator,
  sportslotteryGameKey,
  sportslotteryGameDate,
  parlayGames,
  onSportslotterySnapshotChange,
}) => {
  const [showManualOverride, setShowManualOverride] = useState(false);

  // Show an explicit "just switched to manual" note the first time the
  // mode flips, so the change is never silent.
  const [justSwitchedToManual, setJustSwitchedToManual] = useState(false);
  const prevManualRef = useRef(false);
  useEffect(() => {
    if (isManualOverride && !prevManualRef.current) {
      setJustSwitchedToManual(true);
    }
    if (!isManualOverride) {
      setJustSwitchedToManual(false);
    }
    prevManualRef.current = isManualOverride;
  }, [isManualOverride]);

  const spreadText =
    analysis.projectedSpread >= 0
      ? `${homeTeam.id} -${analysis.projectedSpread.toFixed(1)}`
      : `${awayTeam.id} -${Math.abs(analysis.projectedSpread).toFixed(1)}`;

  const renderInjuryList = (team: NBATeam, report?: TeamInjuryReport, impact?: number) => {
    const players = report?.players ?? [];
    return (
      <div className="rounded-xl border border-slate-800/90 bg-slate-950/70 p-3.5">
        <div className="mb-2 flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 font-semibold text-slate-200">
            <HeartPulse className="h-3.5 w-3.5 text-rose-400" />
            {team.nameZh} 傷兵報告
          </span>
          <span className="font-mono text-xs font-bold text-rose-300">
            {(impact ?? 0) === 0 ? '無戰力減損' : `${impact?.toFixed(1)} 分`}
          </span>
        </div>

        {players.length > 0 ? (
          <ul className="max-h-32 space-y-1.5 overflow-y-auto pr-1 text-[11px]">
            {players.map((p, idx) => (
              <li
                key={`${p.name}-${idx}`}
                className="flex items-center justify-between rounded-lg bg-slate-900/90 px-2.5 py-1.5"
              >
                <div className="truncate pr-2">
                  <span className="font-semibold text-slate-100">{p.name}</span>
                  {p.position && (
                    <span className="ml-1 text-[10px] text-slate-400">({p.position})</span>
                  )}
                </div>
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                    p.status.toUpperCase().includes('OUT')
                      ? 'bg-rose-500/20 text-rose-300'
                      : 'bg-amber-500/20 text-amber-300'
                  }`}
                >
                  {p.status}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="rounded-lg bg-slate-900/60 px-3 py-2 text-[11px] text-emerald-400">
            目前 ESPN 無回報傷兵（全員健康可出賽）
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Main Probability Banner */}
      <ProbabilityBar
        awayTeam={awayTeam}
        homeTeam={homeTeam}
        awayWinProb={analysis.awayWinProb}
        homeWinProb={analysis.homeWinProb}
        detailLines={[
          `預測讓分：${spreadText}`,
          `預測總分：${analysis.projectedTotal.toFixed(1)}（${analysis.projectedAwayScore.toFixed(0)} - ${analysis.projectedHomeScore.toFixed(0)}）`,
        ]}
      />
      {modelTrainedAt && (
        <p className="text-xs text-slate-500">
          模型版本：{modelTrainedAt.slice(0, 10)} 訓練權重（backend/model_weights.json，2701
          場）— 主場、Net 評分、B2B、動能與 eFG 係數都來自這組權重，不是寫死數字。
        </p>
      )}

      {/* Auto / Manual status — always visible so the mode never changes silently */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
          isManualOverride
            ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
            : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
        }`}
      >
        <span>
          {isManualOverride ? (
            <>
              <strong>手動微調中</strong>
              {justSwitchedToManual
                ? ' — 你剛才改了設定，已從 ESPN 自動偵測切換為手動，自動偵測已暫停。'
                : ' — 下面的體能、傷兵與場地設定是你手動指定的，ESPN 自動偵測已暫停。'}
            </>
          ) : (
            <>
              <strong>自動偵測中（ESPN）</strong>
              {' — 體能與傷兵由 ESPN 自動帶入，你不用自己填。'}
            </>
          )}
        </span>
        {isManualOverride && (
          <button
            type="button"
            onClick={onResetToAuto}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
          >
            <RotateCcw className="h-3 w-3" /> 恢復自動偵測
          </button>
        )}
      </div>

      {/* Team Selection + Swap */}
      <div className="grid grid-cols-1 items-end gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 md:grid-cols-[1fr_auto_1fr]">
        <TeamPicker
          label="客隊 (Away)"
          value={awayTeam}
          onChange={onChangeAwayTeam}
          todayTeamIds={todayTeamIds}
          disabledId={homeTeam.id}
          disabledNote="已選為主隊"
        />

        <button
          type="button"
          onClick={onSwapTeams}
          title="主客隊互換"
          className="mx-auto flex items-center gap-2 rounded-full border border-slate-700 bg-slate-800 px-4 py-2.5 text-xs font-bold text-slate-300 transition hover:border-amber-400 hover:text-amber-300"
        >
          <ArrowLeftRight className="h-4 w-4" />
          互換主客
        </button>

        <TeamPicker
          label="主隊 (Home)"
          value={homeTeam}
          onChange={onChangeHomeTeam}
          todayTeamIds={todayTeamIds}
          disabledId={awayTeam.id}
          disabledNote="已選為客隊"
        />
      </div>
      <p className="text-xs text-slate-500">
        點球隊名稱可以搜尋中文、英文或縮寫；今日有比賽的球隊會排在最前面。
      </p>

      {/* Two-Column: Auto-Detected Intelligence & Factor Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Auto-Detected Schedule & Injury Intelligence */}
        <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-emerald-400" />
              <h2 className="text-base font-bold text-white">系統自動偵測情報（賽前情勢）</h2>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowManualOverride((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
              >
                <SlidersHorizontal className="h-3 w-3" />
                假設調整（What-if）
                {showManualOverride ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          {/* Auto-detected Fatigue / B2B */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-800/90 bg-slate-950/70 p-3.5">
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-slate-300">
                  <BatteryCharging className="h-3.5 w-3.5 text-sky-400" />
                  {awayTeam.nameZh} 賽程體能
                </span>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                  {isManualOverride ? '手動' : '自動偵測'}
                </span>
              </div>
              <div
                className={`mt-1.5 text-sm font-bold ${
                  awayRestStatus === 'b2b'
                    ? 'text-amber-400'
                    : awayRestStatus === 'rested_3plus'
                      ? 'text-emerald-400'
                      : 'text-slate-100'
                }`}
              >
                {REST_LABELS[awayRestStatus]}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800/90 bg-slate-950/70 p-3.5">
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-slate-300">
                  <BatteryCharging className="h-3.5 w-3.5 text-amber-400" />
                  {homeTeam.nameZh} 賽程體能
                </span>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                  {isManualOverride ? '手動' : '自動偵測'}
                </span>
              </div>
              <div
                className={`mt-1.5 text-sm font-bold ${
                  homeRestStatus === 'b2b'
                    ? 'text-amber-400'
                    : homeRestStatus === 'rested_3plus'
                      ? 'text-emerald-400'
                      : 'text-slate-100'
                }`}
              >
                {REST_LABELS[homeRestStatus]}
              </div>
            </div>
          </div>

          {/* Auto-detected Real ESPN Injury Lists */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {renderInjuryList(awayTeam, awayInjuryReport, awayInjuryImpact)}
            {renderInjuryList(homeTeam, homeInjuryReport, homeInjuryImpact)}
          </div>

          {/* Optional Collapsed Manual Override */}
          {showManualOverride && (
            <div className="space-y-3 rounded-xl border border-slate-700/80 bg-slate-950/80 p-4 text-xs">
              <div className="font-semibold text-amber-300">假設調整（What-if 假設測試）</div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-slate-400">{awayTeam.nameZh} 體能覆寫</label>
                  <select
                    value={awayRestStatus}
                    onChange={(e) => onChangeAwayRestStatus(e.target.value as RestStatus)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200"
                  >
                    {REST_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-slate-400">{homeTeam.nameZh} 體能覆寫</label>
                  <select
                    value={homeRestStatus}
                    onChange={(e) => onChangeHomeRestStatus(e.target.value as RestStatus)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200"
                  >
                    {REST_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <div className="mb-1 flex justify-between text-slate-400">
                    <span>{awayTeam.nameZh} 傷兵影響程度</span>
                    <span className="font-mono text-rose-300">
                      {(-awayInjuryImpact).toFixed(1)} 分（0＝無影響）
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={10}
                    step={0.5}
                    value={Math.min(10, -awayInjuryImpact)}
                    onChange={(e) =>
                      onChangeAwayInjuryImpact(-parseFloat(e.target.value))
                    }
                    className="w-full accent-rose-500"
                  />
                  <div className="mt-0.5 flex justify-between text-[10px] text-slate-500">
                    <span>0：全員健康</span>
                    <span>10：影響最大</span>
                  </div>
                </div>
                <div>
                  <div className="mb-1 flex justify-between text-slate-400">
                    <span>{homeTeam.nameZh} 傷兵影響程度</span>
                    <span className="font-mono text-rose-300">
                      {(-homeInjuryImpact).toFixed(1)} 分（0＝無影響）
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={10}
                    step={0.5}
                    value={Math.min(10, -homeInjuryImpact)}
                    onChange={(e) =>
                      onChangeHomeInjuryImpact(-parseFloat(e.target.value))
                    }
                    className="w-full accent-rose-500"
                  />
                  <div className="mt-0.5 flex justify-between text-[10px] text-slate-500">
                    <span>0：全員健康</span>
                    <span>10：影響最大</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex cursor-pointer items-start gap-2 text-slate-300">
                  <input
                    type="checkbox"
                    checked={isNeutralSite}
                    onChange={(e) => onChangeNeutralSite(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-slate-600 bg-slate-800 text-amber-500"
                  />
                  <span>
                    中立場地
                    <span className="block text-[11px] text-slate-500">
                      不在任一隊主場比賽，主場優勢不計。
                    </span>
                  </span>
                </label>
                <label className="flex cursor-pointer items-start gap-2 text-slate-300">
                  <input
                    type="checkbox"
                    checked={enableFourFactors}
                    onChange={(e) => onChangeEnableFourFactors(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-slate-600 bg-slate-800 text-amber-500"
                  />
                  <span>
                    四因子風格對位
                    <span className="block text-[11px] text-slate-500">
                      比較兩隊投籃、失誤、籃板與罰球風格的對位優劣。
                    </span>
                  </span>
                </label>
                <label className="flex cursor-pointer items-start gap-2 text-slate-300">
                  <input
                    type="checkbox"
                    checked={enableMomentum}
                    onChange={(e) => onChangeEnableMomentum(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-slate-600 bg-slate-800 text-amber-500"
                  />
                  <span>
                    近 10 場狀態動能
                    <span className="block text-[11px] text-slate-500">
                      把兩隊近 10 場的勝率與手感納入考量。
                    </span>
                  </span>
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Right: Factor Breakdown */}
        <div className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-5">
          <div>
            <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-emerald-400" />
                <h2 className="text-base font-bold text-white">情勢影響拆解 (對主隊)</h2>
              </div>
              <span className="font-mono text-sm font-bold text-amber-400">
                淨讓分 {analysis.projectedSpread >= 0 ? '+' : ''}
                {analysis.projectedSpread.toFixed(2)} 分
              </span>
            </div>

            <p className="mb-3 text-[11px] text-slate-400">
              「+」代表對主隊有利，「−」代表對客隊有利；數字是這項因素讓主隊預期多贏或少贏的分數。
            </p>
            <div className="space-y-3">
              {analysis.factors.map((f) => {
                const isPositive = f.homeDelta > 0;
                const isNeutral = f.homeDelta === 0;
                const barWidth = Math.min(100, Math.abs(f.homeDelta) * 8);

                return (
                  <div
                    key={f.id}
                    className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-3"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-200">{f.label}</span>
                      <span
                        className={`font-mono font-bold ${
                          isNeutral
                            ? 'text-slate-400'
                            : isPositive
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                        }`}
                      >
                        {isPositive ? '+' : ''}
                        {f.homeDelta.toFixed(2)} 分
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400">{f.description}</p>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className={`h-full rounded-full ${
                          isNeutral
                            ? 'bg-slate-600'
                            : isPositive
                              ? 'bg-emerald-500'
                              : 'bg-rose-500'
                        }`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={onGoToLiveSimulator}
            className="mt-5 w-full rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-amber-400"
          >
            切換至「即時賽況勝率追蹤」 →
          </button>
        </div>
      </div>

      {/* 台灣運彩對照（階段一＋階段二） */}
      <SportslotteryPanel
        awayTeam={awayTeam}
        homeTeam={homeTeam}
        analysis={analysis}
        gameKey={sportslotteryGameKey}
        gameDate={sportslotteryGameDate}
        onSnapshotChange={onSportslotterySnapshotChange}
      />
      <ParlayCalculator games={parlayGames} />
    </div>
  );
};
