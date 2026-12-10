// 預測紀錄裡的運彩快照：這場比賽當時算出的各玩法機率、
// 使用者輸入的盤口／賠率，以及結算後的命中結果。
//
// 流程：使用者在「運彩對照」輸入盤口／賠率後，App 把快照存進
// 該場比賽的預測紀錄（待結算）；比賽打完，settlePredictions
// 用終場比分算出每個有填賠率的選項是中／沒中／走盤。
import type { PreGameAnalysis } from '../probability/situationalModel';
import {
  bivariateParamsFromAnalysis,
  monteCarloMarkets,
} from './bivariate';
import type { GameLines } from './lines';
import {
  AWAY_SCORE_STD_DEV,
  HOME_SCORE_STD_DEV,
} from './markets';
import {
  marginBandId12,
  marginBandId3,
  marginBandId6,
  marginBands12,
  marginBands3,
  marginBands6,
  oddEvenProbs,
  projectedAwayScore,
  projectedHomeScore,
  spreadOutcomeProbs,
  teamTotalOutcomeProbs,
  totalOutcomeProbs,
} from './markets';

export type SportslotteryOutcomeResult = 'hit' | 'miss' | 'push';

export interface SportslotteryOutcome {
  /** 穩定 key，例如 ml:home、spread:3.5:home、margin12:home-1-5。 */
  optionId: string;
  label: string;
  result: SportslotteryOutcomeResult;
}

export interface SportslotterySnapshot {
  enteredAt: string;
  /** 使用者輸入的盤口／賠率原樣存下來，結算時用。 */
  lines: GameLines;
  /** 當時算出的各玩法模型機率。 */
  probs: {
    moneylineHome: number;
    moneylineAway: number;
    /** key 是讓分數（例如 "3.5"），值是過盤機率。 */
    spread: Record<string, { homeCover: number; awayCover: number; push: number }>;
    totalOver: number | null;
    totalUnder: number | null;
    totalPush: number | null;
    /** key 是 margin band id。 */
    margin12: Record<string, number>;
    margin6: Record<string, number>;
    margin3: Record<string, number>;
    odd: number;
    even: number;
    homeTeamTotalOver: number | null;
    awayTeamTotalOver: number | null;
    /** 複合玩法聯合機率，key 是組合 id（見 lines.ts 的 compound 說明）。 */
    compound: Record<string, number>;
  };
  /** 結算後才有：每個有填賠率的選項命中與否。 */
  outcomes?: SportslotteryOutcome[];
}

/**
 * 由賽前分析＋使用者輸入的盤口／賠率，算出快照。
 * 沒有輸入的玩法，機率欄位會是 null 或空物件，不影響其他玩法。
 */
export function buildSnapshot(
  lines: GameLines,
  analysis: PreGameAnalysis,
  now: Date = new Date()
): SportslotterySnapshot {
  const { projectedSpread, projectedTotal, homeWinProb, awayWinProb } = analysis;

  const spread: SportslotterySnapshot['probs']['spread'] = {};
  for (const s of lines.spreads ?? []) {
    spread[String(s.line)] = spreadOutcomeProbs(projectedSpread, s.line);
  }

  let totalOver: number | null = null;
  let totalUnder: number | null = null;
  let totalPush: number | null = null;
  if (typeof lines.total?.line === 'number') {
    const t = totalOutcomeProbs(projectedTotal, lines.total.line);
    totalOver = t.over;
    totalUnder = t.under;
    totalPush = t.push;
  }

  const margin12: Record<string, number> = {};
  for (const b of marginBands12(projectedSpread)) margin12[b.id] = b.prob;
  const margin6: Record<string, number> = {};
  for (const b of marginBands6(projectedSpread)) margin6[b.id] = b.prob;
  const margin3: Record<string, number> = {};
  for (const b of marginBands3(projectedSpread)) margin3[b.id] = b.prob;

  const { odd, even } = oddEvenProbs();

  let homeTeamTotalOver: number | null = null;
  if (typeof lines.homeTeamTotal?.line === 'number') {
    homeTeamTotalOver = teamTotalOutcomeProbs(
      projectedHomeScore(projectedSpread, projectedTotal),
      lines.homeTeamTotal.line,
      HOME_SCORE_STD_DEV
    ).over;
  }
  let awayTeamTotalOver: number | null = null;
  if (typeof lines.awayTeamTotal?.line === 'number') {
    awayTeamTotalOver = teamTotalOutcomeProbs(
      projectedAwayScore(projectedSpread, projectedTotal),
      lines.awayTeamTotal.line,
      AWAY_SCORE_STD_DEV
    ).over;
  }

  // 複合玩法：蒙地卡羅聯合機率。需要總分線；讓分複合另外需要讓分線。
  const compound: Record<string, number> = {};
  const firstSpreadLine = lines.spreads?.[0]?.line;
  if (typeof lines.total?.line === 'number') {
    const mc = monteCarloMarkets(
      bivariateParamsFromAnalysis(projectedSpread, projectedTotal),
      {
        spreadLine: firstSpreadLine,
        totalLine: lines.total.line,
        samples: 20000,
      }
    );
    if (mc.winAndOver !== null) compound['win-over'] = mc.winAndOver;
    if (mc.winAndUnder !== null) compound['win-under'] = mc.winAndUnder;
    if (mc.loseAndOver !== null) compound['lose-over'] = mc.loseAndOver;
    if (mc.loseAndUnder !== null) compound['lose-under'] = mc.loseAndUnder;
    if (mc.coverAndOver !== null) compound['cover-over'] = mc.coverAndOver;
    if (mc.coverAndUnder !== null) compound['cover-under'] = mc.coverAndUnder;
    if (mc.coverAwayAndOver !== null) compound['cover-away-over'] = mc.coverAwayAndOver;
    if (mc.coverAwayAndUnder !== null) compound['cover-away-under'] = mc.coverAwayAndUnder;
  }

  return {
    enteredAt: now.toISOString(),
    lines,
    probs: {
      moneylineHome: homeWinProb,
      moneylineAway: awayWinProb,
      spread,
      totalOver,
      totalUnder,
      totalPush,
      margin12,
      margin6,
      margin3,
      odd,
      even,
      homeTeamTotalOver,
      awayTeamTotalOver,
      compound,
    },
  };
}

/**
 * 用終場比分結算快照：只結算「有填賠率」的選項，沒填賠率的代表
 * 當時沒下注，不列入對帳。回傳每個選項的中／沒中／走盤。
 */
export function settleSnapshot(
  snapshot: SportslotterySnapshot,
  actualHomePts: number,
  actualAwayPts: number
): SportslotteryOutcome[] {
  const { lines } = snapshot;
  const margin = actualHomePts - actualAwayPts;
  const total = actualHomePts + actualAwayPts;
  const outcomes: SportslotteryOutcome[] = [];
  const push = (optionId: string, label: string, result: SportslotteryOutcomeResult) => {
    outcomes.push({ optionId, label, result });
  };

  if (lines.moneyline?.home) {
    push('ml:home', '不讓分 主隊勝', margin > 0 ? 'hit' : 'miss');
  }
  if (lines.moneyline?.away) {
    push('ml:away', '不讓分 客隊勝', margin < 0 ? 'hit' : 'miss');
  }

  for (const s of lines.spreads ?? []) {
    const label = `讓分 ${s.line > 0 ? `主讓 ${s.line}` : `客讓 ${Math.abs(s.line)}`}`;
    if (s.home) {
      push(
        `spread:${s.line}:home`,
        `${label} 主隊過盤`,
        margin > s.line ? 'hit' : margin === s.line ? 'push' : 'miss'
      );
    }
    if (s.away) {
      push(
        `spread:${s.line}:away`,
        `${label} 客隊過盤`,
        margin < s.line ? 'hit' : margin === s.line ? 'push' : 'miss'
      );
    }
  }

  if (typeof lines.total?.line === 'number') {
    const line = lines.total.line;
    if (lines.total.over) {
      push(
        'total:over',
        `大小 大分 ${line}`,
        total > line ? 'hit' : total === line ? 'push' : 'miss'
      );
    }
    if (lines.total.under) {
      push(
        'total:under',
        `大小 小分 ${line}`,
        total < line ? 'hit' : total === line ? 'push' : 'miss'
      );
    }
  }

  const band12 = marginBandId12(margin);
  for (const [id] of Object.entries(lines.margin12 ?? {})) {
    push(`margin12:${id}`, `勝分差 12 選 ${id}`, id === band12 ? 'hit' : 'miss');
  }
  const band6 = marginBandId6(margin);
  for (const [id] of Object.entries(lines.margin6 ?? {})) {
    push(`margin6:${id}`, `勝分差 6 選 ${id}`, id === band6 ? 'hit' : 'miss');
  }
  const band3 = marginBandId3(margin);
  for (const [id] of Object.entries(lines.margin3 ?? {})) {
    push(`margin3:${id}`, `勝分差 3 選 ${id}`, id === band3 ? 'hit' : 'miss');
  }

  if (lines.oddEven?.odd) {
    push('odd-even:odd', '單雙 單', total % 2 === 1 ? 'hit' : 'miss');
  }
  if (lines.oddEven?.even) {
    push('odd-even:even', '單雙 雙', total % 2 === 0 ? 'hit' : 'miss');
  }

  if (typeof lines.homeTeamTotal?.line === 'number') {
    const line = lines.homeTeamTotal.line;
    if (lines.homeTeamTotal.over) {
      push(
        'team-total:home:over',
        `主隊大小 大 ${line}`,
        actualHomePts > line ? 'hit' : actualHomePts === line ? 'push' : 'miss'
      );
    }
    if (lines.homeTeamTotal.under) {
      push(
        'team-total:home:under',
        `主隊大小 小 ${line}`,
        actualHomePts < line ? 'hit' : actualHomePts === line ? 'push' : 'miss'
      );
    }
  }
  if (typeof lines.awayTeamTotal?.line === 'number') {
    const line = lines.awayTeamTotal.line;
    if (lines.awayTeamTotal.over) {
      push(
        'team-total:away:over',
        `客隊大小 大 ${line}`,
        actualAwayPts > line ? 'hit' : actualAwayPts === line ? 'push' : 'miss'
      );
    }
    if (lines.awayTeamTotal.under) {
      push(
        'team-total:away:under',
        `客隊大小 小 ${line}`,
        actualAwayPts < line ? 'hit' : actualAwayPts === line ? 'push' : 'miss'
      );
    }
  }

  // 複合玩法：兩隻腳都要中。讓分複合用第一條輸入的讓分線。
  const firstSpreadLine = lines.spreads?.[0]?.line;
  const homeWin = margin > 0;
  const totalOver = typeof lines.total?.line === 'number' && total > lines.total.line;
  const totalUnder = typeof lines.total?.line === 'number' && total < lines.total.line;
  const homeCover =
    typeof firstSpreadLine === 'number' ? margin > firstSpreadLine : false;
  const awayCover =
    typeof firstSpreadLine === 'number' ? margin < firstSpreadLine : false;
  const compoundHit: Record<string, boolean> = {
    'win-over': homeWin && totalOver,
    'win-under': homeWin && totalUnder,
    'lose-over': !homeWin && totalOver,
    'lose-under': !homeWin && totalUnder,
    'cover-over': homeCover && totalOver,
    'cover-under': homeCover && totalUnder,
    'cover-away-over': awayCover && totalOver,
    'cover-away-under': awayCover && totalUnder,
  };
  for (const [id] of Object.entries(lines.compound ?? {})) {
    if (id in compoundHit) {
      push(`compound:${id}`, `複合 ${id}`, compoundHit[id] ? 'hit' : 'miss');
    }
  }

  return outcomes;
}

/** 對帳摘要：「3 中 2」這種寫法，走盤不算中也不算沒中。 */
export function summarizeOutcomes(outcomes: SportslotteryOutcome[]): {
  total: number;
  hit: number;
  push: number;
} {
  const hit = outcomes.filter((o) => o.result === 'hit').length;
  const push = outcomes.filter((o) => o.result === 'push').length;
  return { total: outcomes.length, hit, push };
}
