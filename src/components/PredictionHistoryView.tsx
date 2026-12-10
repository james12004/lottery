import React, { useMemo, useRef, useState } from 'react';
import { Download, History, Trash2, Upload } from 'lucide-react';
import { TEAM_BY_ID } from '../data/teams';
import {
  calibrationBuckets,
  computeMetrics,
  extractOnlineStateFromImport,
  historyToCsv,
  historyToJson,
  mergeHistories,
  parseImportedHistory,
  type PredictionRecord,
} from '../lib/predictionHistory';
import { loadOnlineState, saveOnlineState } from '../lib/probability/onlineUpdate';
import { TRAINED_MODEL_BASE_VERSION } from '../lib/probability/trainedWeights';
import { summarizeOutcomes } from '../lib/sportslottery/snapshot';
import type { GameLines } from '../lib/sportslottery/lines';

interface PredictionHistoryViewProps {
  records: PredictionRecord[];
  onRecordsChange: (records: PredictionRecord[]) => void;
}

type ResultFilter = 'all' | 'correct' | 'wrong' | 'pending';

function fmtPct(v: number | null): string {
  return v === null ? '—' : `${(v * 100).toFixed(1)}%`;
}

function fmtNum(v: number | null, digits = 3): string {
  return v === null ? '—' : v.toFixed(digits);
}

function download(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const PredictionHistoryView: React.FC<PredictionHistoryViewProps> = ({
  records,
  onRecordsChange,
}) => {
  const [teamQuery, setTeamQuery] = useState('');
  const [resultFilter, setResultFilter] = useState<ResultFilter>('all');
  const [importError, setImportError] = useState<string | null>(null);
  const [importInfo, setImportInfo] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const metrics = useMemo(() => computeMetrics(records), [records]);
  const buckets = useMemo(() => calibrationBuckets(records), [records]);

  const filtered = useMemo(() => {
    const q = teamQuery.trim().toUpperCase();
    return records.filter((r) => {
      if (resultFilter === 'correct' && r.correct !== true) return false;
      if (resultFilter === 'wrong' && r.correct !== false) return false;
      if (resultFilter === 'pending' && r.status !== 'pending') return false;
      if (!q) return true;
      const away = TEAM_BY_ID[r.awayTeamId];
      const home = TEAM_BY_ID[r.homeTeamId];
      const haystack = [
        r.awayTeamId,
        r.homeTeamId,
        away?.nameZh ?? '',
        home?.nameZh ?? '',
        away?.name ?? '',
        home?.name ?? '',
      ]
        .join(' ')
        .toUpperCase();
      return haystack.includes(q);
    });
  }, [records, teamQuery, resultFilter]);

  const handleImportFile = async (file: File) => {
    setImportError(null);
    setImportInfo(null);
    try {
      const text = await file.text();
      const imported = parseImportedHistory(text);
      if (imported.length === 0) {
        setImportError('這個檔案裡沒有可匯入的預測紀錄，請確認是從本頁匯出的 JSON。');
        return;
      }
      const merged = mergeHistories(records, imported);
      onRecordsChange(merged);
      // 匯入檔裡若有線上學習狀態（baseVersion 相同、且比目前的狀態新），
      // 一併還原 delta，避免清掉瀏覽器資料後學習進度歸零。
      // 舊的備份不會覆蓋比較新的狀態。
      const importedState = extractOnlineStateFromImport(text);
      let restoredNote = '';
      if (importedState) {
        const current = loadOnlineState(TRAINED_MODEL_BASE_VERSION);
        if (importedState.updatedGames > current.updatedGames) {
          saveOnlineState(importedState);
          restoredNote = `線上學習狀態也已還原（已學 ${importedState.updatedGames} 場）。`;
        }
      }
      setImportInfo(`已匯入 ${imported.length} 筆，合併後共 ${merged.length} 筆。${restoredNote}`);
    } catch {
      setImportError('讀取檔案失敗，請確認檔案沒有損壞。');
    }
  };

  const teamName = (id: string): string => TEAM_BY_ID[id]?.nameZh ?? id;

  /** 運彩對帳欄：已結算顯示「中／總」，待結算顯示已輸了幾個盤口。 */
  const sportslotteryCell = (r: PredictionRecord): string => {
    const snap = r.sportslottery;
    if (!snap) return '—';
    if (snap.outcomes) {
      const s = summarizeOutcomes(snap.outcomes);
      if (s.total === 0) return '—';
      return `${s.hit} 中／${s.total}${s.push > 0 ? `（${s.push} 走盤）` : ''}`;
    }
    const lines: GameLines = snap.lines;
    let count = 0;
    if (lines.moneyline?.home) count++;
    if (lines.moneyline?.away) count++;
    for (const s of lines.spreads ?? []) {
      if (s.home) count++;
      if (s.away) count++;
    }
    if (lines.total?.over) count++;
    if (lines.total?.under) count++;
    for (const m of [lines.margin12, lines.margin6, lines.margin3, lines.compound]) {
      if (m) count += Object.keys(m).length;
    }
    if (lines.oddEven?.odd) count++;
    if (lines.oddEven?.even) count++;
    if (lines.homeTeamTotal?.over) count++;
    if (lines.homeTeamTotal?.under) count++;
    if (lines.awayTeamTotal?.over) count++;
    if (lines.awayTeamTotal?.under) count++;
    return count > 0 ? `已輸 ${count} 個盤口` : '—';
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-amber-400" />
            <h2 className="text-base font-bold text-white">過往預測結果</h2>
          </div>
          <span className="text-xs text-slate-400">
            紀錄存在這台瀏覽器本機（localStorage），換電腦不會跟著走；要帶走或拿去訓練請先匯出。
          </span>
        </div>

        {/* Summary */}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: '預測總數', value: String(metrics.total), hint: '含待結算' },
            { label: '已結算', value: String(metrics.settled), hint: '已有終場比分' },
            { label: '待結算', value: String(metrics.pending), hint: '比賽還沒打完' },
            {
              label: '準確率',
              value: fmtPct(metrics.accuracy),
              hint: '猜對 / 已結算',
            },
            {
              label: 'Brier 分數',
              value: fmtNum(metrics.brierScore),
              hint: '預測機率與結果差平方的平均，越低越好',
            },
            {
              label: 'Log Loss',
              value: fmtNum(metrics.logLoss),
              hint: '預測機率的對數損失平均，越低越好',
            },
          ].map((c) => (
            <div key={c.label} className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="text-[11px] text-slate-400">{c.label}</div>
              <div className="mt-1 font-mono text-xl font-extrabold text-white">{c.value}</div>
              <div className="mt-0.5 text-[10px] leading-snug text-slate-500">{c.hint}</div>
            </div>
          ))}
        </div>

        {/* Calibration */}
        <div className="mt-5">
          <h3 className="text-sm font-bold text-white">校準：預測說會贏幾成，實際就贏幾成？</h3>
          <p className="mt-0.5 text-[11px] text-slate-400">
            例如「預測主隊 70–80% 會贏」那一欄有 10 場，實際主隊贏了 7 場，代表校準得不錯；若只贏 3 場，代表模型在這個區間太過自信。
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[480px] text-left text-xs">
              <thead>
                <tr className="text-slate-400">
                  <th className="py-1.5 pr-3 font-semibold">預測主隊勝率</th>
                  <th className="py-1.5 pr-3 font-semibold">場數</th>
                  <th className="py-1.5 pr-3 font-semibold">實際主隊勝率</th>
                  <th className="py-1.5 font-semibold">判斷</th>
                </tr>
              </thead>
              <tbody>
                {buckets.map((b) => (
                  <tr key={b.label} className="border-t border-slate-800 text-slate-200">
                    <td className="py-1.5 pr-3 font-mono">{b.label}</td>
                    <td className="py-1.5 pr-3 font-mono">{b.count}</td>
                    <td className="py-1.5 pr-3 font-mono">{fmtPct(b.actualHomeWinRate)}</td>
                    <td className="py-1.5 text-slate-400">
                      {b.count === 0
                        ? '尚無資料'
                        : b.actualHomeWinRate === null
                          ? '—'
                          : Math.abs(b.actualHomeWinRate - (b.min + b.max) / 2) <= 0.15
                            ? '校準不錯'
                            : b.actualHomeWinRate > (b.min + b.max) / 2
                              ? '實際比預測更常贏'
                              : '模型在這區間太過自信'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Actions */}
        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() =>
              download(
                `prediction-history-${new Date().toISOString().slice(0, 10)}.json`,
                historyToJson(records),
                'application/json'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
          >
            <Download className="h-3.5 w-3.5" /> 匯出 JSON（給 train.py）
          </button>
          <button
            type="button"
            onClick={() =>
              download(
                `prediction-history-${new Date().toISOString().slice(0, 10)}.csv`,
                historyToCsv(records),
                'text/csv'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" /> 匯出 CSV
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <Upload className="h-3.5 w-3.5" /> 匯入 JSON
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImportFile(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => {
              if (
                window.confirm(
                  `確定要清除全部 ${records.length} 筆預測紀錄嗎？這個動作無法復原，建議先按「匯出 JSON」備份。`
                )
              ) {
                onRecordsChange([]);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
          >
            <Trash2 className="h-3.5 w-3.5" /> 清除紀錄
          </button>
        </div>
        {importError && <p className="mt-2 text-xs text-rose-300">{importError}</p>}
        {importInfo && <p className="mt-2 text-xs text-emerald-300">{importInfo}</p>}
      </div>

      {/* Filters + table */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex flex-wrap gap-3">
          <input
            type="text"
            value={teamQuery}
            onChange={(e) => setTeamQuery(e.target.value)}
            placeholder="搜尋球隊（中文、英文或縮寫，例如：湖人、LAL）"
            className="min-w-[220px] flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white outline-none placeholder:text-slate-500 focus:border-amber-400"
          />
          <select
            value={resultFilter}
            onChange={(e) => setResultFilter(e.target.value as ResultFilter)}
            className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-amber-400"
          >
            <option value="all">全部結果</option>
            <option value="correct">猜對的</option>
            <option value="wrong">猜錯的</option>
            <option value="pending">待結算</option>
          </select>
        </div>

        {filtered.length === 0 ? (
          <p className="mt-4 text-sm text-slate-400">
            {records.length === 0
              ? '目前沒有預測紀錄。去「賽前情勢預測」看一場比賽，系統就會自動記下來；比賽打完會自動結算。'
              : '沒有符合篩選條件的紀錄，換個關鍵字或篩選條件試試。'}
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs sm:text-sm">
              <thead>
                <tr className="text-slate-400">
                  <th className="py-2 pr-3 font-semibold">日期</th>
                  <th className="py-2 pr-3 font-semibold">對戰</th>
                  <th className="py-2 pr-3 font-semibold">預測主隊勝率</th>
                  <th className="py-2 pr-3 font-semibold">預測讓分</th>
                  <th className="py-2 pr-3 font-semibold">實際比分</th>
                  <th className="py-2 pr-3 font-semibold">運彩對帳</th>
                  <th className="py-2 font-semibold">結果</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.id} className="border-t border-slate-800 text-slate-200">
                    <td className="py-2 pr-3 font-mono whitespace-nowrap">{r.date}</td>
                    <td className="py-2 pr-3">
                      {teamName(r.awayTeamId)}（{r.awayTeamId}） @ {teamName(r.homeTeamId)}（
                      {r.homeTeamId}）
                      {r.source === 'backtest' && (
                        <span className="ml-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                          回測
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-3 font-mono">
                      {(r.predictedHomeWinProb * 100).toFixed(1)}%
                    </td>
                    <td className="py-2 pr-3 font-mono">
                      {r.projectedSpread >= 0 ? '+' : ''}
                      {r.projectedSpread.toFixed(1)}
                    </td>
                    <td className="py-2 pr-3 font-mono">
                      {r.actualAwayPts !== undefined && r.actualHomePts !== undefined
                        ? `${r.actualAwayPts} - ${r.actualHomePts}`
                        : '—'}
                    </td>
                    <td className="py-2 pr-3 font-mono whitespace-nowrap">
                      {sportslotteryCell(r)}
                    </td>
                    <td className="py-2">
                      {r.status === 'pending' ? (
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-bold text-slate-300">
                          待結算
                        </span>
                      ) : r.correct ? (
                        <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[11px] font-bold text-emerald-300">
                          猜對
                        </span>
                      ) : (
                        <span className="rounded bg-rose-500/20 px-2 py-0.5 text-[11px] font-bold text-rose-300">
                          猜錯
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
