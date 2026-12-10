// 過關（串關）計算器。
//
// 規則（台灣運彩官方）：過關 2–12 場，全部要中才贏，賠率相乘；
// 同一場比賽只能選一種玩法、不能自己串自己。計算器會擋下同場加注。
// 各場之間假設獨立：組合機率＝各場機率相乘，組合賠率＝各場賠率相乘，
// 期望值＝組合賠率 × 組合機率 − 1。
// 提醒：串越多組合機率掉得越快，台彩抽水也會被乘上去。
import React, { useEffect, useState } from 'react';
import { TEAM_BY_ID } from '../data/teams';
import { spreadOutcomeProbs, totalOutcomeProbs } from '../lib/sportslottery/markets';
import {
  addLeg,
  combineLegs,
  loadLegs,
  makeLegId,
  removeLeg,
  saveLegs,
  PARLAY_MAX_LEGS,
  type ParlayGame,
  type ParlayLeg,
} from '../lib/sportslottery/parlay';

type MarketChoice = 'moneyline' | 'spread' | 'total';

const MARKET_LABELS: Record<MarketChoice, string> = {
  moneyline: '不讓分',
  spread: '讓分',
  total: '大小',
};

interface ParlayCalculatorProps {
  /** 今天賽程列上的比賽（附賽前分析），供選注用。 */
  games: ParlayGame[];
}

export const ParlayCalculator: React.FC<ParlayCalculatorProps> = ({ games }) => {
  const [legs, setLegs] = useState<ParlayLeg[]>(() => loadLegs());
  const [gameKey, setGameKey] = useState('');
  const [market, setMarket] = useState<MarketChoice>('moneyline');
  const [option, setOption] = useState<'home' | 'away' | 'over' | 'under'>('home');
  const [lineText, setLineText] = useState('');
  const [oddsText, setOddsText] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    saveLegs(legs);
  }, [legs]);

  const selectedGame = games.find((g) => g.gameKey === gameKey);
  const teamName = (id: string) => TEAM_BY_ID[id]?.nameZh ?? id;
  const matchupLabel = (g: ParlayGame) =>
    `${teamName(g.awayTeamId)} @ ${teamName(g.homeTeamId)}`;

  const handleAdd = () => {
    setError(null);
    if (!selectedGame) {
      setError('請先選一場比賽。');
      return;
    }
    const needsLine = market === 'spread' || market === 'total';
    const line = needsLine ? Number(lineText) : undefined;
    if (needsLine && (lineText.trim() === '' || !Number.isFinite(line))) {
      setError(market === 'spread' ? '請輸入讓分線（主隊讓分數，例如 3.5）。' : '請輸入總分線（例如 208.5）。');
      return;
    }
    const odds = oddsText.trim() === '' ? undefined : Number(oddsText);
    if (odds !== undefined && (!Number.isFinite(odds) || odds <= 1)) {
      setError('賠率必須是大於 1 的數字（例如 1.75），不填也可以。');
      return;
    }

    let modelProb = 0;
    let optionLabel = '';
    if (market === 'moneyline') {
      const isHome = option === 'home';
      modelProb = isHome ? selectedGame.homeWinProb : selectedGame.awayWinProb;
      optionLabel = isHome ? '主隊勝' : '客隊勝';
    } else if (market === 'spread') {
      const probs = spreadOutcomeProbs(selectedGame.projectedSpread, line as number);
      const isHome = option === 'home';
      modelProb = isHome ? probs.homeCover : probs.awayCover;
      optionLabel = isHome
        ? `主隊過盤（讓分 ${line})`
        : `客隊過盤（讓分 ${line})`;
    } else {
      const probs = totalOutcomeProbs(selectedGame.projectedTotal, line as number);
      const isOver = option === 'over';
      modelProb = isOver ? probs.over : probs.under;
      optionLabel = isOver ? `大分 ${line}` : `小分 ${line}`;
    }

    const leg: ParlayLeg = {
      id: makeLegId(),
      gameKey: selectedGame.gameKey,
      date: selectedGame.date,
      awayTeamId: selectedGame.awayTeamId,
      homeTeamId: selectedGame.homeTeamId,
      marketLabel: MARKET_LABELS[market],
      optionLabel,
      modelProb,
      odds,
      line,
    };
    const result = addLeg(legs, leg);
    if (result.error) {
      setError(result.error);
      return;
    }
    setLegs(result.legs);
    setOddsText('');
  };

  const summary = combineLegs(legs);

  return (
    <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-800 pb-3">
        <h2 className="text-base font-bold text-white">過關計算器</h2>
        <span className="text-[11px] text-slate-500">
          2–{PARLAY_MAX_LEGS} 場串關，全部要中才贏；同一場只能選一注
        </span>
      </div>

      {/* 加注表單 */}
      <div className="flex flex-wrap items-end gap-2 text-xs">
        <div>
          <label className="mb-1 block text-slate-400">比賽</label>
          <select
            value={gameKey}
            onChange={(e) => {
              setGameKey(e.target.value);
              setError(null);
            }}
            className="w-56 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-200 outline-none focus:border-amber-400"
          >
            <option value="">選擇比賽…</option>
            {games.map((g) => (
              <option key={g.gameKey} value={g.gameKey}>
                {g.date} {matchupLabel(g)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-slate-400">玩法</label>
          <select
            value={market}
            onChange={(e) => {
              const m = e.target.value as MarketChoice;
              setMarket(m);
              setOption(m === 'total' ? 'over' : 'home');
              setError(null);
            }}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-200 outline-none focus:border-amber-400"
          >
            <option value="moneyline">不讓分</option>
            <option value="spread">讓分</option>
            <option value="total">大小</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-slate-400">選項</label>
          <select
            value={option}
            onChange={(e) => setOption(e.target.value as typeof option)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-200 outline-none focus:border-amber-400"
          >
            {market === 'total' ? (
              <>
                <option value="over">大分</option>
                <option value="under">小分</option>
              </>
            ) : (
              <>
                <option value="home">主隊</option>
                <option value="away">客隊</option>
              </>
            )}
          </select>
        </div>
        {(market === 'spread' || market === 'total') && (
          <div>
            <label className="mb-1 block text-slate-400">
              {market === 'spread' ? '讓分線（主隊讓分數）' : '總分線'}
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={lineText}
              onChange={(e) => setLineText(e.target.value)}
              placeholder={market === 'spread' ? '例如 3.5' : '例如 208.5'}
              className="w-28 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-slate-200 outline-none placeholder:text-slate-600 focus:border-amber-400"
            />
          </div>
        )}
        <div>
          <label className="mb-1 block text-slate-400">賠率（可不填）</label>
          <input
            type="text"
            inputMode="decimal"
            value={oddsText}
            onChange={(e) => setOddsText(e.target.value)}
            placeholder="例如 1.75"
            className="w-24 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-slate-200 outline-none placeholder:text-slate-600 focus:border-amber-400"
          />
        </div>
        <button
          type="button"
          onClick={handleAdd}
          className="rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
        >
          加入過關
        </button>
      </div>
      {error && <p className="text-xs font-bold text-rose-300">{error}</p>}
      {games.length === 0 && (
        <p className="text-xs text-slate-500">
          今天賽程列還沒有比賽資料，等 ESPN 載入後就能選。
        </p>
      )}

      {/* 已選注單 */}
      {legs.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-xs">
            <thead>
              <tr className="text-slate-400">
                <th className="py-1.5 pr-3 font-semibold">比賽</th>
                <th className="py-1.5 pr-3 font-semibold">玩法</th>
                <th className="py-1.5 pr-3 text-right font-semibold">模型機率</th>
                <th className="py-1.5 pr-3 text-right font-semibold">賠率</th>
                <th className="py-1.5 text-right font-semibold" />
              </tr>
            </thead>
            <tbody>
              {legs.map((l) => (
                <tr key={l.id} className="border-t border-slate-800 text-slate-200">
                  <td className="py-1.5 pr-3">
                    {l.date} {teamName(l.awayTeamId)} @ {teamName(l.homeTeamId)}
                  </td>
                  <td className="py-1.5 pr-3">
                    {l.marketLabel}・{l.optionLabel}
                  </td>
                  <td className="py-1.5 pr-3 text-right font-mono">
                    {(l.modelProb * 100).toFixed(1)}%
                  </td>
                  <td className="py-1.5 pr-3 text-right font-mono">
                    {l.odds !== undefined ? l.odds.toFixed(2) : '—'}
                  </td>
                  <td className="py-1.5 text-right">
                    <button
                      type="button"
                      onClick={() => setLegs(removeLeg(legs, l.id))}
                      className="rounded-md border border-slate-700 px-2 py-1 text-[11px] text-slate-400 hover:border-rose-500/50 hover:text-rose-300"
                    >
                      移除
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 組合結果 */}
      <div className="rounded-xl border border-slate-800/90 bg-slate-950/70 p-3.5">
        {summary.combinedProb === null ? (
          <p className="text-xs text-slate-400">
            已選 {summary.legCount} 注，至少選 2 注才會算組合機率與期望值。
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <div className="text-[11px] text-slate-400">組合機率</div>
              <div className="mt-0.5 font-mono text-lg font-extrabold text-white">
                {(summary.combinedProb * 100).toFixed(1)}%
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">組合賠率</div>
              <div className="mt-0.5 font-mono text-lg font-extrabold text-white">
                {summary.combinedOdds !== null ? summary.combinedOdds.toFixed(2) : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">組合期望值／1 元</div>
              <div
                className={`mt-0.5 font-mono text-lg font-extrabold ${
                  summary.expectedValue === null
                    ? 'text-slate-500'
                    : summary.expectedValue > 0
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                }`}
              >
                {summary.expectedValue !== null
                  ? `${summary.expectedValue > 0 ? '+' : ''}${summary.expectedValue.toFixed(3)}`
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">組合隱含機率</div>
              <div className="mt-0.5 font-mono text-lg font-extrabold text-white">
                {summary.combinedImpliedProb !== null
                  ? `${(summary.combinedImpliedProb * 100).toFixed(1)}%`
                  : '—'}
              </div>
            </div>
          </div>
        )}
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
          串越多，組合機率掉得越快，台彩抽水也會被乘上去：官方資料估計 2 串平均返還約 69
          元／100 元、3 串約 58 元／100 元。組合機率是各場機率相乘（假設各場獨立），
          組合賠率是各場賠率相乘；任一注沒填賠率時，組合賠率與期望值算不出來。
        </p>
      </div>
    </div>
  );
};
