// 「運彩對照」面板：放在賽前預測頁下方。
//
// 設計（使用者要求）：沿用 App 現有的視覺語言（深 slate 底、amber 強調色、
// 等寬數字），長得像 App 原生的一部分；不要 AI 味介面（不要漸層、發光、
// 重陰影、粉彩卡片牆、emoji）。版面參考真正的運彩盤口板：密集、表格化、
// 數字等寬對齊，顏色只用來表達意義（正 edge 才上色）。
import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { NBATeam } from '../data/teams';
import type { PreGameAnalysis } from '../lib/probability/situationalModel';
import {
  bivariateParamsFromAnalysis,
  monteCarloMarkets,
} from '../lib/sportslottery/bivariate';
import {
  formatEnteredAt,
  hasAnyLines,
  isStaleLine,
  loadGameLines,
  saveGameLines,
  type EnteredOdds,
  type GameLines,
} from '../lib/sportslottery/lines';
import {
  AWAY_SCORE_STD_DEV,
  HOME_SCORE_STD_DEV,
  marginBands12,
  marginBands3,
  marginBands6,
  oddEvenProbs,
  projectedAwayScore,
  projectedHomeScore,
  spreadOutcomeProbs,
  teamTotalOutcomeProbs,
  totalOutcomeProbs,
} from '../lib/sportslottery/markets';
import {
  edge as edgeOf,
  expectedValue,
  impliedProb,
  impliedProbSum,
  isValidOdds,
} from '../lib/sportslottery/odds';
import { SPREAD_STD_DEV, TOTAL_STD_DEV } from '../lib/sportslottery/params';
import {
  buildSnapshot,
  type SportslotterySnapshot,
} from '../lib/sportslottery/snapshot';

interface SportslotteryPanelProps {
  awayTeam: NBATeam;
  homeTeam: NBATeam;
  analysis: PreGameAnalysis;
  /** 預測紀錄 id（`<gameId>@<date>` 或手動對戰 id），盤口與快照都用它對齊。 */
  gameKey: string;
  gameDate: string;
  onSnapshotChange: (recordId: string, snapshot: SportslotterySnapshot) => void;
}

const fmtPct = (p: number) => `${(p * 100).toFixed(1)}%`;
const fmtOdds = (o: number) => o.toFixed(2);

/** 全部輸入過的盤口／賠率裡，最近一次輸入的時間。 */
function latestEnteredAt(lines: GameLines): string | null {
  const times: string[] = [];
  const collect = (o?: EnteredOdds) => {
    if (o) times.push(o.enteredAt);
  };
  collect(lines.moneyline?.home);
  collect(lines.moneyline?.away);
  for (const s of lines.spreads ?? []) {
    collect(s.home);
    collect(s.away);
  }
  collect(lines.total?.over);
  collect(lines.total?.under);
  for (const m of [lines.margin12, lines.margin6, lines.margin3, lines.compound]) {
    if (m) for (const o of Object.values(m)) collect(o);
  }
  collect(lines.oddEven?.odd);
  collect(lines.oddEven?.even);
  collect(lines.homeTeamTotal?.over);
  collect(lines.homeTeamTotal?.under);
  collect(lines.awayTeamTotal?.over);
  collect(lines.awayTeamTotal?.under);
  if (times.length === 0) return null;
  const sorted = times.sort();
  return sorted[sorted.length - 1] ?? null;
}

/** 賠率輸入框：小、等寬、沒填就是空的（代表暫無賠率）。 */
function OddsInput({
  value,
  onCommit,
  ariaLabel,
}: {
  value?: number;
  onCommit: (v: number | undefined) => void;
  ariaLabel: string;
}) {
  const [text, setText] = useState(value !== undefined ? fmtOdds(value) : '');
  useEffect(() => {
    setText(value !== undefined ? fmtOdds(value) : '');
  }, [value]);
  const commit = () => {
    const trimmed = text.trim();
    if (trimmed === '') {
      onCommit(undefined);
      return;
    }
    const parsed = Number(trimmed);
    if (isValidOdds(parsed)) {
      onCommit(parsed);
      setText(fmtOdds(parsed));
    } else {
      setText(value !== undefined ? fmtOdds(value) : '');
    }
  };
  return (
    <input
      type="text"
      inputMode="decimal"
      value={text}
      aria-label={ariaLabel}
      placeholder="—"
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
      className="w-16 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-right font-mono text-xs text-slate-100 outline-none placeholder:text-slate-600 focus:border-amber-400"
    />
  );
}

/** 盤口數字輸入框（可填負數、半分，例如 3.5、−1.5、208.5）。 */
function LineInput({
  value,
  onCommit,
  ariaLabel,
  widthClass = 'w-20',
}: {
  value?: number;
  onCommit: (v: number | undefined) => void;
  ariaLabel: string;
  widthClass?: string;
}) {
  const [text, setText] = useState(value !== undefined ? String(value) : '');
  useEffect(() => {
    setText(value !== undefined ? String(value) : '');
  }, [value]);
  const commit = () => {
    const trimmed = text.trim();
    if (trimmed === '') {
      onCommit(undefined);
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) {
      onCommit(parsed);
      setText(String(parsed));
    } else {
      setText(value !== undefined ? String(value) : '');
    }
  };
  return (
    <input
      type="text"
      inputMode="decimal"
      value={text}
      aria-label={ariaLabel}
      placeholder="—"
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
      className={`${widthClass} rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-right font-mono text-xs text-slate-100 outline-none placeholder:text-slate-600 focus:border-amber-400`}
    />
  );
}

interface MarketRowDef {
  key: string;
  label: string;
  prob: number;
  odds?: number;
  onOddsChange?: (v: number | undefined) => void;
  /** 整數盤走盤機率（有才顯示）。 */
  pushProb?: number;
  /** edge 特別標示（例如勝分差最高 edge）。 */
  tag?: string;
}

function MarketRow({ row }: { row: MarketRowDef }) {
  const hasOdds = row.odds !== undefined;
  const implied = hasOdds ? impliedProb(row.odds as number) : null;
  const edge = hasOdds ? edgeOf(row.prob, row.odds as number) : null;
  const ev =
    hasOdds && row.pushProb !== undefined
      ? expectedValue(row.prob, row.odds as number, row.pushProb)
      : hasOdds
        ? expectedValue(row.prob, row.odds as number)
        : null;
  return (
    <tr className="border-t border-slate-800/80 text-slate-200">
      <td className="py-1.5 pr-2">
        {row.label}
        {row.tag && (
          <span className="ml-1.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
            {row.tag}
          </span>
        )}
      </td>
      <td className="py-1.5 pr-2 text-right font-mono">{fmtPct(row.prob)}</td>
      <td className="py-1.5 pr-2 text-right">
        {row.onOddsChange ? (
          <OddsInput value={row.odds} onCommit={row.onOddsChange} ariaLabel={`${row.label} 賠率`} />
        ) : (
          <span className="font-mono text-slate-500">—</span>
        )}
      </td>
      <td className="py-1.5 pr-2 text-right font-mono text-slate-400">
        {implied !== null ? fmtPct(implied) : '—'}
      </td>
      <td
        className={`py-1.5 pr-2 text-right font-mono font-bold ${
          edge === null ? 'text-slate-500' : edge > 0 ? 'text-emerald-400' : 'text-rose-400'
        }`}
      >
        {edge !== null ? `${edge > 0 ? '+' : ''}${(edge * 100).toFixed(1)}pp` : '—'}
      </td>
      <td
        className={`py-1.5 text-right font-mono font-bold ${
          ev === null ? 'text-slate-500' : ev > 0 ? 'text-emerald-400' : 'text-rose-400'
        }`}
      >
        {ev !== null ? `${ev > 0 ? '+' : ''}${ev.toFixed(3)}` : '—'}
      </td>
    </tr>
  );
}

function MarketTable({
  title,
  hint,
  rows,
  footer,
}: {
  title: string;
  hint?: string;
  rows: MarketRowDef[];
  footer?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-slate-800/90 bg-slate-950/70 p-3.5">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-bold text-white">{title}</h3>
        {hint && <span className="text-[11px] text-slate-500">{hint}</span>}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-left text-xs">
          <thead>
            <tr className="text-slate-400">
              <th className="py-1 pr-2 font-semibold">選項</th>
              <th className="py-1 pr-2 text-right font-semibold">模型機率</th>
              <th className="py-1 pr-2 text-right font-semibold">賠率（手動輸入）</th>
              <th className="py-1 pr-2 text-right font-semibold">隱含機率</th>
              <th className="py-1 pr-2 text-right font-semibold">Edge</th>
              <th className="py-1 text-right font-semibold">期望值／1 元</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <MarketRow key={r.key} row={r} />
            ))}
          </tbody>
        </table>
      </div>
      {footer}
    </div>
  );
}

export const SportslotteryPanel: React.FC<SportslotteryPanelProps> = ({
  awayTeam,
  homeTeam,
  analysis,
  gameKey,
  gameDate,
  onSnapshotChange,
}) => {
  const [lines, setLines] = useState<GameLines>(() => loadGameLines(gameKey));

  // 換場時重讀該場的盤口。
  useEffect(() => {
    setLines(loadGameLines(gameKey));
  }, [gameKey]);

  // 盤口一改就存 localStorage。
  useEffect(() => {
    saveGameLines(gameKey, lines);
  }, [gameKey, lines]);

  const snapshot = useMemo(
    () => (hasAnyLines(lines) ? buildSnapshot(lines, analysis) : null),
    [lines, analysis]
  );

  // 有輸入盤口時，把快照同步進預測紀錄（待結算時才會被寫入）。
  useEffect(() => {
    if (snapshot) onSnapshotChange(gameKey, snapshot);
  }, [snapshot, gameKey, onSnapshotChange]);

  const update = (patch: Partial<GameLines>) => {
    setLines((prev) => ({ ...prev, ...patch }));
  };
  const stamp = () => new Date().toISOString();
  /** 賠率相同時保留原本的輸入時間，只有賠率變了才重設時間。 */
  const setOdds = (prev: EnteredOdds | undefined, v: number | undefined): EnteredOdds | undefined => {
    if (v === undefined) return undefined;
    if (prev && prev.odds === v) return prev;
    return { odds: v, enteredAt: stamp() };
  };
  /** 在賠率 map 裡設定／清除某一項（清除時刪 key，不留 undefined）。 */
  const setOddsInMap = (
    map: Record<string, EnteredOdds> | undefined,
    key: string,
    v: number | undefined
  ): Record<string, EnteredOdds> => {
    const next = { ...(map ?? {}) };
    const updated = setOdds(next[key], v);
    if (updated === undefined) delete next[key];
    else next[key] = updated;
    return next;
  };

  const { projectedSpread, projectedTotal, homeWinProb, awayWinProb } = analysis;
  const firstSpreadLine = lines.spreads?.[0]?.line;

  // 蒙地卡羅（複合玩法聯合機率）：20,000 次抽樣，固定種子，同一場結果穩定。
  const mc = useMemo(() => {
    if (typeof lines.total?.line !== 'number') return null;
    return monteCarloMarkets(bivariateParamsFromAnalysis(projectedSpread, projectedTotal), {
      spreadLine: firstSpreadLine,
      totalLine: lines.total.line,
      samples: 20000,
    });
  }, [projectedSpread, projectedTotal, firstSpreadLine, lines.total?.line]);

  const enteredAt = latestEnteredAt(lines);
  const stale = enteredAt !== null && isStaleLine(enteredAt);

  // 勝分差 12 選項：找出 edge 最高的 2–3 個選項標示（只標正 edge）。
  const bands12 = useMemo(() => marginBands12(projectedSpread), [projectedSpread]);
  const topEdgeBandIds = useMemo(() => {
    const scored = bands12
      .map((b) => {
        const odds = lines.margin12?.[b.id]?.odds;
        return { id: b.id, edge: odds !== undefined ? edgeOf(b.prob, odds) : null };
      })
      .filter((s): s is { id: string; edge: number } => s.edge !== null && s.edge > 0)
      .sort((a, b) => b.edge - a.edge)
      .slice(0, 3)
      .map((s) => s.id);
    return new Set(scored);
  }, [bands12, lines.margin12]);

  const bands6 = useMemo(() => marginBands6(projectedSpread), [projectedSpread]);
  const bands3 = useMemo(() => marginBands3(projectedSpread), [projectedSpread]);
  const { odd, even } = useMemo(() => oddEvenProbs(), []);

  const moneylineTakeout =
    lines.moneyline?.home?.odds !== undefined && lines.moneyline?.away?.odds !== undefined
      ? impliedProbSum(lines.moneyline.home.odds, lines.moneyline.away.odds)
      : null;

  const spreadRows: MarketRowDef[] = [];
  for (const s of lines.spreads ?? []) {
    const probs = spreadOutcomeProbs(projectedSpread, s.line);
    const idx = lines.spreads?.indexOf(s) ?? 0;
    const setSpreadOdds = (side: 'home' | 'away') => (v: number | undefined) => {
      setLines((prev) => {
        const spreads = [...(prev.spreads ?? [])];
        spreads[idx] = {
          ...spreads[idx],
          [side]: setOdds(spreads[idx]?.[side], v),
        };
        return { ...prev, spreads };
      });
    };
    const lineLabel =
      s.line > 0 ? `主隊讓 ${s.line} 分` : s.line < 0 ? `客隊讓 ${Math.abs(s.line)} 分` : '平手盤';
    spreadRows.push({
      key: `spread-${s.line}-home`,
      label: `${lineLabel}・主隊過盤`,
      prob: probs.homeCover,
      odds: s.home?.odds,
      onOddsChange: setSpreadOdds('home'),
      pushProb: probs.push,
    });
    spreadRows.push({
      key: `spread-${s.line}-away`,
      label: `${lineLabel}・客隊過盤`,
      prob: probs.awayCover,
      odds: s.away?.odds,
      onOddsChange: setSpreadOdds('away'),
      pushProb: probs.push,
    });
  }

  const totalProbs =
    typeof lines.total?.line === 'number'
      ? totalOutcomeProbs(projectedTotal, lines.total.line)
      : null;

  const homeTeamTotalProbs =
    typeof lines.homeTeamTotal?.line === 'number'
      ? teamTotalOutcomeProbs(
          projectedHomeScore(projectedSpread, projectedTotal),
          lines.homeTeamTotal.line,
          HOME_SCORE_STD_DEV
        )
      : null;
  const awayTeamTotalProbs =
    typeof lines.awayTeamTotal?.line === 'number'
      ? teamTotalOutcomeProbs(
          projectedAwayScore(projectedSpread, projectedTotal),
          lines.awayTeamTotal.line,
          AWAY_SCORE_STD_DEV
        )
      : null;

  const compoundRows: MarketRowDef[] = [];
  if (mc) {
    const combos: { key: string; label: string; prob: number | null }[] = [
      { key: 'win-over', label: '主隊勝 ＋ 大分', prob: mc.winAndOver },
      { key: 'win-under', label: '主隊勝 ＋ 小分', prob: mc.winAndUnder },
      { key: 'lose-over', label: '客隊勝 ＋ 大分', prob: mc.loseAndOver },
      { key: 'lose-under', label: '客隊勝 ＋ 小分', prob: mc.loseAndUnder },
    ];
    if (mc.coverAndOver !== null) {
      combos.push(
        { key: 'cover-over', label: '主隊過盤 ＋ 大分', prob: mc.coverAndOver },
        { key: 'cover-under', label: '主隊過盤 ＋ 小分', prob: mc.coverAndUnder },
        { key: 'cover-away-over', label: '客隊過盤 ＋ 大分', prob: mc.coverAwayAndOver },
        { key: 'cover-away-under', label: '客隊過盤 ＋ 小分', prob: mc.coverAwayAndUnder }
      );
    }
    for (const c of combos) {
      if (c.prob === null) continue;
      compoundRows.push({
        key: `compound-${c.key}`,
        label: c.label,
        prob: c.prob,
        odds: lines.compound?.[c.key]?.odds,
        onOddsChange: (v) => {
          update({ compound: setOddsInMap(lines.compound, c.key, v) });
        },
      });
    }
  }

  return (
    <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-800 pb-3">
        <h2 className="text-base font-bold text-white">運彩對照</h2>
        <span className="text-[11px] text-slate-500">
          全場玩法含延長賽・{homeTeam.nameZh}（主）vs {awayTeam.nameZh}（客）・{gameDate}
        </span>
      </div>

      <p className="text-xs leading-relaxed text-slate-400">
        賠率與盤口請對照台灣運彩官網當日賽事表手動輸入；玩法有開但暫無賠率時是正常狀態，只顯示模型機率。
        模型機率用分差殘差標準差 {SPREAD_STD_DEV} 分、總分殘差標準差 {TOTAL_STD_DEV}{' '}
        分計算（由 2796 場歷史驗證）。限 18 歲以上，理性投注。
      </p>

      {enteredAt && (
        <p className={`text-xs ${stale ? 'font-bold text-amber-400' : 'text-slate-500'}`}>
          盤口輸入時間：{formatEnteredAt(enteredAt)}
          {stale && (
            <span className="ml-2 inline-flex items-center gap-1">
              <AlertTriangle className="h-3 w-3" />
              已超過 24 小時，賠率可能已變動，請對照官網重新輸入
            </span>
          )}
        </p>
      )}

      {/* 不讓分 */}
      <MarketTable
        title="不讓分"
        hint="模型機率來自訓練權重勝率"
        rows={[
          {
            key: 'ml-home',
            label: `主隊勝（${homeTeam.nameZh}）`,
            prob: homeWinProb,
            odds: lines.moneyline?.home?.odds,
            onOddsChange: (v) =>
              update({ moneyline: { ...lines.moneyline, home: setOdds(lines.moneyline?.home, v) } }),
          },
          {
            key: 'ml-away',
            label: `客隊勝（${awayTeam.nameZh}）`,
            prob: awayWinProb,
            odds: lines.moneyline?.away?.odds,
            onOddsChange: (v) =>
              update({ moneyline: { ...lines.moneyline, away: setOdds(lines.moneyline?.away, v) } }),
          },
        ]}
        footer={
          moneylineTakeout !== null ? (
            <p className="mt-2 text-[11px] text-slate-500">
              兩邊隱含機率合計 {(moneylineTakeout * 100).toFixed(1)}%，超過 100% 的{' '}
              {((moneylineTakeout - 1) * 100).toFixed(1)} 個百分點是台彩抽水。
            </p>
          ) : undefined
        }
      />

      {/* 讓分 */}
      <div className="rounded-xl border border-slate-800/90 bg-slate-950/70 p-3.5">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-bold text-white">讓分</h3>
          <span className="text-[11px] text-slate-500">
            官網上 3.5／4.5／5.5 是各自獨立的玩法群組，可分別輸入
          </span>
        </div>
        <div className="space-y-2">
          {(lines.spreads ?? []).map((s, idx) => (
            <div key={`${s.line}-${idx}`} className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-400">主隊讓分數</span>
              <LineInput
                value={s.line}
                ariaLabel={`第 ${idx + 1} 條讓分線`}
                onCommit={(v) => {
                  setLines((prev) => {
                    const spreads = [...(prev.spreads ?? [])];
                    if (v === undefined) {
                      spreads.splice(idx, 1);
                    } else {
                      spreads[idx] = { ...spreads[idx], line: v };
                    }
                    return { ...prev, spreads };
                  });
                }}
              />
              <span className="text-slate-500">
                正數＝主隊讓分（官網主隊欄 −3.5 就填 3.5），負數＝客隊讓分（官網主隊欄 +1.5
                就填 −1.5）
              </span>
              <button
                type="button"
                onClick={() => {
                  setLines((prev) => ({
                    ...prev,
                    spreads: (prev.spreads ?? []).filter((_, i) => i !== idx),
                  }));
                }}
                className="ml-auto rounded-md border border-slate-700 px-2 py-1 text-[11px] text-slate-400 hover:border-rose-500/50 hover:text-rose-300"
              >
                移除這條線
              </button>
            </div>
          ))}
          {(lines.spreads ?? []).length === 0 && (
            <p className="text-xs text-slate-500">尚未輸入讓分線。按下面新增，照官網當日盤口填。</p>
          )}
          {(lines.spreads ?? []).length < 3 && (
            <button
              type="button"
              onClick={() => {
                setLines((prev) => ({
                  ...prev,
                  spreads: [...(prev.spreads ?? []), { line: 0 }],
                }));
              }}
              className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              ＋ 新增讓分線
            </button>
          )}
        </div>
        {spreadRows.length > 0 && (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead>
                <tr className="text-slate-400">
                  <th className="py-1 pr-2 font-semibold">選項</th>
                  <th className="py-1 pr-2 text-right font-semibold">模型機率</th>
                  <th className="py-1 pr-2 text-right font-semibold">賠率（手動輸入）</th>
                  <th className="py-1 pr-2 text-right font-semibold">隱含機率</th>
                  <th className="py-1 pr-2 text-right font-semibold">Edge</th>
                  <th className="py-1 text-right font-semibold">期望值／1 元</th>
                </tr>
              </thead>
              <tbody>
                {spreadRows.map((r) => (
                  <MarketRow key={r.key} row={r} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {spreadRows.some((r) => r.pushProb !== undefined && (r.pushProb ?? 0) > 0) && (
          <p className="mt-2 text-[11px] text-slate-500">
            整數盤分差剛好等於盤口時走盤退費，期望值已把走盤算進去。
          </p>
        )}
      </div>

      {/* 大小 */}
      <div className="rounded-xl border border-slate-800/90 bg-slate-950/70 p-3.5">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold text-white">大小</h3>
          <span className="text-xs text-slate-400">總分線</span>
          <LineInput
            value={lines.total?.line}
            ariaLabel="總分線"
            widthClass="w-24"
            onCommit={(v) => update({ total: { ...lines.total, line: v } })}
          />
          <span className="text-[11px] text-slate-500">預測總分 {projectedTotal.toFixed(1)} 分</span>
        </div>
        {totalProbs ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead>
                <tr className="text-slate-400">
                  <th className="py-1 pr-2 font-semibold">選項</th>
                  <th className="py-1 pr-2 text-right font-semibold">模型機率</th>
                  <th className="py-1 pr-2 text-right font-semibold">賠率（手動輸入）</th>
                  <th className="py-1 pr-2 text-right font-semibold">隱含機率</th>
                  <th className="py-1 pr-2 text-right font-semibold">Edge</th>
                  <th className="py-1 text-right font-semibold">期望值／1 元</th>
                </tr>
              </thead>
              <tbody>
                <MarketRow
                  row={{
                    key: 'total-over',
                    label: `大分 ${lines.total?.line}`,
                    prob: totalProbs.over,
                    odds: lines.total?.over?.odds,
                    onOddsChange: (v) =>
                      update({ total: { ...lines.total, over: setOdds(lines.total?.over, v) } }),
                    pushProb: totalProbs.push,
                  }}
                />
                <MarketRow
                  row={{
                    key: 'total-under',
                    label: `小分 ${lines.total?.line}`,
                    prob: totalProbs.under,
                    odds: lines.total?.under?.odds,
                    onOddsChange: (v) =>
                      update({ total: { ...lines.total, under: setOdds(lines.total?.under, v) } }),
                    pushProb: totalProbs.push,
                  }}
                />
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-slate-500">先輸入總分線（例如 208.5），才會算出大小機率。</p>
        )}
      </div>

      {/* 勝分差 12 選項 */}
      <MarketTable
        title="勝分差・12 選項"
        hint="模型機率由分差分布算出，edge 為正的選項會標示"
        rows={[
          ...bands12
            .filter((b) => b.side === 'home')
            .map((b) => ({
              key: `margin12-${b.id}`,
              label: `主勝 ${b.label}`,
              prob: b.prob,
              odds: lines.margin12?.[b.id]?.odds,
              onOddsChange: (v: number | undefined) =>
                update({ margin12: setOddsInMap(lines.margin12, b.id, v) }),
              tag: topEdgeBandIds.has(b.id) ? 'edge 較高' : undefined,
            })),
          ...bands12
            .filter((b) => b.side === 'away')
            .map((b) => ({
              key: `margin12-${b.id}`,
              label: `客勝 ${b.label}`,
              prob: b.prob,
              odds: lines.margin12?.[b.id]?.odds,
              onOddsChange: (v: number | undefined) =>
                update({ margin12: setOddsInMap(lines.margin12, b.id, v) }),
              tag: topEdgeBandIds.has(b.id) ? 'edge 較高' : undefined,
            })),
        ]}
      />

      {/* 勝分差 6 / 3 選項 */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <MarketTable
          title="勝分差・6 選項"
          rows={bands6.map((b) => ({
            key: `margin6-${b.id}`,
            label: `${b.side === 'home' ? '主勝' : '客勝'} ${b.label}`,
            prob: b.prob,
            odds: lines.margin6?.[b.id]?.odds,
            onOddsChange: (v: number | undefined) =>
              update({ margin6: setOddsInMap(lines.margin6, b.id, v) }),
          }))}
        />
        <MarketTable
          title="勝分差・3 選項"
          rows={bands3.map((b) => ({
            key: `margin3-${b.id}`,
            label:
              b.id === 'home-6-plus'
                ? '主勝 6 分以上'
                : b.id === 'away-6-plus'
                  ? '客勝 6 分以上'
                  : '其他（分差 5 分內）',
            prob: b.prob,
            odds: lines.margin3?.[b.id]?.odds,
            onOddsChange: (v: number | undefined) =>
              update({ margin3: setOddsInMap(lines.margin3, b.id, v) }),
          }))}
        />
      </div>

      {/* 單雙 */}
      <MarketTable
        title="單雙"
        hint="總分單數或雙數"
        rows={[
          {
            key: 'odd-even-odd',
            label: '單',
            prob: odd,
            odds: lines.oddEven?.odd?.odds,
            onOddsChange: (v) =>
              update({ oddEven: { ...lines.oddEven, odd: setOdds(lines.oddEven?.odd, v) } }),
          },
          {
            key: 'odd-even-even',
            label: '雙',
            prob: even,
            odds: lines.oddEven?.even?.odds,
            onOddsChange: (v) =>
              update({ oddEven: { ...lines.oddEven, even: setOdds(lines.oddEven?.even, v) } }),
          },
        ]}
        footer={
          <p className="mt-2 text-[11px] text-slate-500">
            單雙約 50%，模型沒有優勢：三季 2796 場實際總分單數比例是 50.5%，不建議以此下注。
          </p>
        }
      />

      {/* 主隊／客隊大小 */}
      <div className="rounded-xl border border-slate-800/90 bg-slate-950/70 p-3.5">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold text-white">主隊／客隊大小</h3>
          <span className="text-[11px] text-slate-500">
            預測得分：主隊 {projectedHomeScore(projectedSpread, projectedTotal).toFixed(1)}／客隊{' '}
            {projectedAwayScore(projectedSpread, projectedTotal).toFixed(1)}
          </span>
        </div>
        <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-400">{homeTeam.nameZh} 大小線</span>
            <LineInput
              value={lines.homeTeamTotal?.line}
              ariaLabel="主隊大小線"
              widthClass="w-24"
              onCommit={(v) => update({ homeTeamTotal: { ...lines.homeTeamTotal, line: v } })}
            />
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-400">{awayTeam.nameZh} 大小線</span>
            <LineInput
              value={lines.awayTeamTotal?.line}
              ariaLabel="客隊大小線"
              widthClass="w-24"
              onCommit={(v) => update({ awayTeamTotal: { ...lines.awayTeamTotal, line: v } })}
            />
          </div>
        </div>
        {homeTeamTotalProbs || awayTeamTotalProbs ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead>
                <tr className="text-slate-400">
                  <th className="py-1 pr-2 font-semibold">選項</th>
                  <th className="py-1 pr-2 text-right font-semibold">模型機率</th>
                  <th className="py-1 pr-2 text-right font-semibold">賠率（手動輸入）</th>
                  <th className="py-1 pr-2 text-right font-semibold">隱含機率</th>
                  <th className="py-1 pr-2 text-right font-semibold">Edge</th>
                  <th className="py-1 text-right font-semibold">期望值／1 元</th>
                </tr>
              </thead>
              <tbody>
                {homeTeamTotalProbs && (
                  <>
                    <MarketRow
                      row={{
                        key: 'team-total-home-over',
                        label: `${homeTeam.nameZh} 大 ${lines.homeTeamTotal?.line}`,
                        prob: homeTeamTotalProbs.over,
                        odds: lines.homeTeamTotal?.over?.odds,
                        onOddsChange: (v) =>
                          update({
                            homeTeamTotal: {
                              ...lines.homeTeamTotal,
                              over: setOdds(lines.homeTeamTotal?.over, v),
                            },
                          }),
                        pushProb: homeTeamTotalProbs.push,
                      }}
                    />
                    <MarketRow
                      row={{
                        key: 'team-total-home-under',
                        label: `${homeTeam.nameZh} 小 ${lines.homeTeamTotal?.line}`,
                        prob: homeTeamTotalProbs.under,
                        odds: lines.homeTeamTotal?.under?.odds,
                        onOddsChange: (v) =>
                          update({
                            homeTeamTotal: {
                              ...lines.homeTeamTotal,
                              under: setOdds(lines.homeTeamTotal?.under, v),
                            },
                          }),
                        pushProb: homeTeamTotalProbs.push,
                      }}
                    />
                  </>
                )}
                {awayTeamTotalProbs && (
                  <>
                    <MarketRow
                      row={{
                        key: 'team-total-away-over',
                        label: `${awayTeam.nameZh} 大 ${lines.awayTeamTotal?.line}`,
                        prob: awayTeamTotalProbs.over,
                        odds: lines.awayTeamTotal?.over?.odds,
                        onOddsChange: (v) =>
                          update({
                            awayTeamTotal: {
                              ...lines.awayTeamTotal,
                              over: setOdds(lines.awayTeamTotal?.over, v),
                            },
                          }),
                        pushProb: awayTeamTotalProbs.push,
                      }}
                    />
                    <MarketRow
                      row={{
                        key: 'team-total-away-under',
                        label: `${awayTeam.nameZh} 小 ${lines.awayTeamTotal?.line}`,
                        prob: awayTeamTotalProbs.under,
                        odds: lines.awayTeamTotal?.under?.odds,
                        onOddsChange: (v) =>
                          update({
                            awayTeamTotal: {
                              ...lines.awayTeamTotal,
                              under: setOdds(lines.awayTeamTotal?.under, v),
                            },
                          }),
                        pushProb: awayTeamTotalProbs.push,
                      }}
                    />
                  </>
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-slate-500">先輸入主隊或客隊的大小線，才會算出機率。</p>
        )}
      </div>

      {/* 複合玩法 */}
      <div className="rounded-xl border border-slate-800/90 bg-slate-950/70 p-3.5">
        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-bold text-white">複合玩法</h3>
          <span className="text-[11px] text-slate-500">
            蒙地卡羅 20,000 次抽樣，標準誤約 ±0.35 個百分點
          </span>
        </div>
        {mc ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-xs">
                <thead>
                  <tr className="text-slate-400">
                    <th className="py-1 pr-2 font-semibold">選項</th>
                    <th className="py-1 pr-2 text-right font-semibold">模型機率</th>
                    <th className="py-1 pr-2 text-right font-semibold">賠率（手動輸入）</th>
                    <th className="py-1 pr-2 text-right font-semibold">隱含機率</th>
                    <th className="py-1 pr-2 text-right font-semibold">Edge</th>
                    <th className="py-1 text-right font-semibold">期望值／1 元</th>
                  </tr>
                </thead>
                <tbody>
                  {compoundRows.map((r) => (
                    <MarketRow key={r.key} row={r} />
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11px] text-slate-500">
              勝負與總分不是獨立的（主隊大勝時總分也容易偏大），所以聯合機率用二元得分模型一次抽樣算出，
              不是把兩個機率直接相乘。這裡的勝率來自二元模型（分差標準差 14.5 分），
              與上方不讓分的訓練權重勝率（11.5 分）尺度不同，數字會略有差異。
            </p>
          </>
        ) : (
          <p className="text-xs text-slate-500">
            先在上面輸入總分線（不讓分／大小），讓分複合另外需要一條讓分線。
          </p>
        )}
      </div>

      {/* 免責與說明 */}
      <div className="rounded-xl border border-slate-800/90 bg-slate-950/70 p-3.5 text-[11px] leading-relaxed text-slate-500">
        <p>
          限 18 歲以上。理性投注：期望值＝模型機率 × 賠率 − 1；台彩抽水高，多數選項期望值為負，
          edge 為正也不代表穩賺。本 App 只算機率，不經手金錢、不代下注。
        </p>
        <p className="mt-1">
          回測只能驗證「機率準不準」，不能驗證「照著買賺不賺」——歷史台彩賠率沒有公開存檔，
          期望值要從今天開始每天記錄盤口與賠率才能往前驗證。勝分差 12 選項在 2796 場歷史上的
          平均校準誤差是 0.54 個百分點，3 選項的「其他（分差 5 分內）」誤差較大（約 3 個百分點），
          代表實際比賽分差比常態分布更常拉開。
        </p>
      </div>
    </div>
  );
};
