import type { NBATeam } from '../../data/teams';
import { clamp, normalCDF } from './math';
import { applyDelta, loadOnlineState, type PredictionFeatures } from './onlineUpdate';
import {
  TRAINED_MODEL_BASE_VERSION,
  TRAINED_MODEL_CALIBRATION,
  TRAINED_MODEL_WEIGHTS,
  type ModelCalibration,
  type ModelWeights,
} from './trainedWeights';

export type { ModelCalibration, ModelWeights } from './trainedWeights';

/**
 * 呼叫端可以傳入部分權重來覆寫訓練權重（例如測試、或 train.py 產出
 * 新權重後的試算）。沒傳的欄位一律用訓練好的權重，不再寫死。
 * 沒有覆寫時，用的是「基礎權重＋線上學習 delta」（持續學習的目前權重）。
 */
export type ModelWeightsInput = Partial<ModelWeights> & {
  calibration?: ModelCalibration | null;
};

export function resolveModelWeights(
  input?: ModelWeightsInput
): { weights: ModelWeights; calibration: ModelCalibration | null } {
  if (input) {
    return {
      weights: { ...TRAINED_MODEL_WEIGHTS, ...input },
      calibration:
        'calibration' in input ? (input.calibration ?? null) : TRAINED_MODEL_CALIBRATION,
    };
  }
  // 沒有覆寫：預測用基礎權重＋線上學習的 delta。
  const onlineState = loadOnlineState(TRAINED_MODEL_BASE_VERSION);
  return {
    weights: applyDelta(TRAINED_MODEL_WEIGHTS, onlineState.delta),
    calibration: TRAINED_MODEL_CALIBRATION,
  };
}

/** Platt scaling：p_cal = sigmoid(a + b * logit(p))。沒有校準參數時原樣回傳。 */
export function applyCalibration(
  p: number,
  calibration: ModelCalibration | null
): number {
  if (!calibration) return p;
  const clamped = clamp(p, 0.001, 0.999);
  const logit = Math.log(clamped / (1 - clamped));
  const z = calibration.a + calibration.b * logit;
  return clamp(1 / (1 + Math.exp(-z)), 0.005, 0.995);
}

export type RestStatus = 'normal' | 'b2b' | '3_in_4' | 'rested_3plus';

export interface PreGameSituationalContext {
  homeTeam: NBATeam;
  awayTeam: NBATeam;
  isNeutralSite?: boolean;
  homeRestStatus?: RestStatus;
  awayRestStatus?: RestStatus;
  /** Expected point impact from home injuries (negative or 0, e.g. -4.5) */
  homeInjuryImpact?: number;
  /** Expected point impact from away injuries (negative or 0, e.g. -4.5) */
  awayInjuryImpact?: number;
  enableFourFactors?: boolean;
  enableMomentum?: boolean;
  /** 覆寫訓練權重（選填；不傳就用 model_weights.json 的訓練權重）。 */
  weights?: ModelWeightsInput;
}

export interface SituationalFactorItem {
  id: string;
  label: string;
  /** Positive favors home team, negative favors away team (in expected points) */
  homeDelta: number;
  description: string;
}

export interface PreGameAnalysis {
  homeWinProb: number;
  awayWinProb: number;
  /** Positive means home team is favored by X points */
  projectedSpread: number;
  projectedTotal: number;
  projectedHomeScore: number;
  projectedAwayScore: number;
  factors: SituationalFactorItem[];
  /**
   * 預測當下的 probit 模型特徵值（與 backend 歷史特徵 CSV 同一單位與定義），
   * 預測紀錄會把它存下來，比賽結算後線上學習就用這組特徵更新權重。
   * 注意：顯示的勝率還包含高原、傷兵、四因子其餘三項等額外調整，
   * 那些不在學習範圍內；線上學習只調整這 5 項特徵對應的權重。
   */
  features: PredictionFeatures;
}

export interface InGameContext {
  /** Pre-game projected spread (positive = home favored) */
  preGameSpread: number;
  homeScore: number;
  awayScore: number;
  /** Remaining minutes (0..48 for regulation, 0..5 for OT) */
  minutesRemaining: number;
  isOvertime?: boolean;
  possession?: 'home' | 'away' | 'neutral';
  homeBonus?: boolean;
  awayBonus?: boolean;
  homeTimeouts?: number;
  awayTimeouts?: number;
  /** Recent scoring run momentum (-10 to +10; positive = home run) */
  scoringRun?: number;
  /** 覆寫訓練權重（選填；不傳就用 model_weights.json 的訓練權重）。 */
  weights?: ModelWeightsInput;
}

export interface InGameCurvePoint {
  minuteLabel: string;
  minutesRemaining: number;
  homeWinProb: number;
}

export interface InGameAnalysis {
  homeWinProb: number;
  awayWinProb: number;
  scoreDiff: number;
  isClutchTime: boolean;
  isGarbageTime: boolean;
  situationalAdjustment: number;
  remainingPreGameComponent: number;
  projectedCurve: InGameCurvePoint[];
}

/** 訓練權重的比賽標準差（model_weights.json 的 gameStdDev）。 */
export const NBA_GAME_STD_DEV = TRAINED_MODEL_WEIGHTS.gameStdDev;
const LEAGUE_AVG_ORTG = 114.5;

function restPenaltyPoints(
  status: RestStatus,
  isHome: boolean,
  weights: ModelWeights
): number {
  switch (status) {
    // 背靠背罰分來自訓練權重（homeB2BPenalty / awayB2BPenalty）。
    case 'b2b':
      return isHome ? weights.homeB2BPenalty : weights.awayB2BPenalty;
    // 4 天 3 戰與充分休息不在訓練權重欄位內，沿用原本的經驗值。
    case '3_in_4':
      return isHome ? -1.0 : -1.6;
    case 'rested_3plus':
      return 0.7;
    case 'normal':
    default:
      return 0;
  }
}

export function calculatePreGameWinProb(
  ctx: PreGameSituationalContext
): PreGameAnalysis {
  const {
    homeTeam,
    awayTeam,
    isNeutralSite = false,
    homeRestStatus = 'normal',
    awayRestStatus = 'normal',
    homeInjuryImpact = 0,
    awayInjuryImpact = 0,
    enableFourFactors = true,
    enableMomentum = true,
    weights: weightsInput,
  } = ctx;
  const { weights, calibration } = resolveModelWeights(weightsInput);

  const avgPace = (homeTeam.pace + awayTeam.pace) / 2;
  const paceFactor = avgPace / 100;

  // 1. Base Net Rating differential, scaled by pace and the trained
  // netRatingWeight (0.575). Without the weight the spread would be
  // systematically too large.
  const homeNet = homeTeam.ortg - homeTeam.drtg;
  const awayNet = awayTeam.ortg - awayTeam.drtg;
  const baseNetSpread = (homeNet - awayNet) * paceFactor * weights.netRatingWeight;

  const factors: SituationalFactorItem[] = [
    {
      id: 'base-net',
      label: '基礎攻防效率差 (Net Rating)',
      homeDelta: Number(baseNetSpread.toFixed(2)),
      description: `主隊 Net ${homeNet >= 0 ? '+' : ''}${homeNet.toFixed(1)} vs 客隊 ${awayNet >= 0 ? '+' : ''}${awayNet.toFixed(1)}（節奏 ${avgPace.toFixed(1)}）`,
    },
  ];

  // 2. Home Court & Altitude Advantage — 主場優勢來自訓練權重 (1.93)。
  let hcaDelta = 0;
  if (!isNeutralSite) {
    hcaDelta = weights.homeCourtAdvantage + homeTeam.altitudeBonus;
    factors.push({
      id: 'hca',
      label: homeTeam.altitudeBonus > 0 ? '主場與高原優勢' : '主場優勢 (HCA)',
      homeDelta: Number(hcaDelta.toFixed(2)),
      description:
        homeTeam.altitudeBonus > 0
          ? `訓練權重主場 +${weights.homeCourtAdvantage} 分 + 高原加成 +${homeTeam.altitudeBonus} 分`
          : `訓練權重主場優勢 +${weights.homeCourtAdvantage} 分`,
    });
  } else {
    factors.push({
      id: 'hca',
      label: '中立場地',
      homeDelta: 0,
      description: '無主客場優勢加成',
    });
  }

  // 3. Schedule / Fatigue (B2B & Rest)
  const homeRestPts = restPenaltyPoints(homeRestStatus, true, weights);
  const awayRestPts = restPenaltyPoints(awayRestStatus, false, weights);
  const netRestDelta = homeRestPts - awayRestPts;
  if (netRestDelta !== 0 || homeRestStatus !== 'normal' || awayRestStatus !== 'normal') {
    factors.push({
      id: 'rest',
      label: '賽程體能與背靠背 (Rest/B2B)',
      homeDelta: Number(netRestDelta.toFixed(2)),
      description: `主隊調整 ${homeRestPts >= 0 ? '+' : ''}${homeRestPts.toFixed(1)} / 客隊調整 ${awayRestPts >= 0 ? '+' : ''}${awayRestPts.toFixed(1)}`,
    });
  }

  // 4. Injuries / Lineup Absence
  const netInjuryDelta = homeInjuryImpact - awayInjuryImpact;
  if (netInjuryDelta !== 0 || homeInjuryImpact !== 0 || awayInjuryImpact !== 0) {
    factors.push({
      id: 'injuries',
      label: '傷兵與陣容缺損',
      homeDelta: Number(netInjuryDelta.toFixed(2)),
      description: `主隊戰力 ${homeInjuryImpact.toFixed(1)} / 客隊戰力 ${awayInjuryImpact.toFixed(1)}`,
    });
  }

  // 5. Recent Form / Momentum (Last 10) — 動能權重來自訓練權重 (1.53)。
  let momentumDelta = 0;
  if (enableMomentum) {
    momentumDelta = (homeTeam.last10WinPct - awayTeam.last10WinPct) * weights.momentumWeight;
    factors.push({
      id: 'momentum',
      label: '近期狀態動能 (Last 10)',
      homeDelta: Number(momentumDelta.toFixed(2)),
      description: `近 10 場勝率 ${(homeTeam.last10WinPct * 100).toFixed(0)}% vs ${(awayTeam.last10WinPct * 100).toFixed(0)}%`,
    });
  }

  // 6. Four Factors Style Matchup — eFG 權重來自訓練權重 (0.02，單位為百分點)；
  // 失誤、籃板、罰球三項不在訓練權重欄位內，沿用原本的經驗係數。
  let fourFactorsDelta = 0;
  if (enableFourFactors) {
    const efgDiff = (homeTeam.fourFactors.efgPct - awayTeam.fourFactors.efgPct) * weights.efgWeight;
    const tovDiff = (awayTeam.fourFactors.tovPct - homeTeam.fourFactors.tovPct) * 0.14;
    const orbDiff = (homeTeam.fourFactors.orbPct - awayTeam.fourFactors.orbPct) * 0.08;
    const ftrDiff = (homeTeam.fourFactors.ftr - awayTeam.fourFactors.ftr) * 0.05;
    fourFactorsDelta = clamp(efgDiff + tovDiff + orbDiff + ftrDiff, -2.5, 2.5);

    factors.push({
      id: 'four-factors',
      label: '四因子對位微調 (Four Factors)',
      homeDelta: Number(fourFactorsDelta.toFixed(2)),
      description: '綜合比較 eFG%、失誤率、進攻籃板率與罰球率',
    });
  }

  const projectedSpread =
    baseNetSpread +
    hcaDelta +
    netRestDelta +
    netInjuryDelta +
    momentumDelta +
    fourFactorsDelta;

  const homeWinProbRaw = clamp(
    normalCDF(projectedSpread / weights.gameStdDev),
    0.005,
    0.995
  );
  // 若 train.py 產出過 Platt scaling 校準參數，在這裡套用。
  const homeWinProb = applyCalibration(homeWinProbRaw, calibration);
  const awayWinProb = 1 - homeWinProb;

  // Projected team totals
  const baseTotal =
    ((homeTeam.ortg + awayTeam.drtg) / 2 + (awayTeam.ortg + homeTeam.drtg) / 2) *
      paceFactor +
    (homeInjuryImpact + awayInjuryImpact) * 0.4;
  const projectedTotal = clamp(
    Number.isFinite(baseTotal) ? baseTotal : LEAGUE_AVG_ORTG * 2 * paceFactor,
    185,
    265
  );
  const projectedHomeScore = (projectedTotal + projectedSpread) / 2;
  const projectedAwayScore = (projectedTotal - projectedSpread) / 2;

  // 線上學習用的特徵值：與 backend 歷史特徵 CSV 同一單位與定義
  //（netDiff 是淨效率差 × 節奏因子；動量是近 10 場勝率差（小數）；
  // eFG 是百分點差）。動量／四因子關掉時該項特徵記 0，
  // 因為預測當下本來就沒用到它，學習時也要一致。
  const features: PredictionFeatures = {
    netDiff: (homeNet - awayNet) * paceFactor,
    homeB2B: homeRestStatus === 'b2b' ? 1 : 0,
    awayB2B: awayRestStatus === 'b2b' ? 1 : 0,
    momentumDiff: enableMomentum ? homeTeam.last10WinPct - awayTeam.last10WinPct : 0,
    efgDiff: enableFourFactors
      ? homeTeam.fourFactors.efgPct - awayTeam.fourFactors.efgPct
      : 0,
  };

  return {
    homeWinProb,
    awayWinProb,
    projectedSpread,
    projectedTotal,
    projectedHomeScore,
    projectedAwayScore,
    factors,
    features,
  };
}

export function calculateInGameWinProb(ctx: InGameContext): InGameAnalysis {
  const {
    preGameSpread,
    homeScore,
    awayScore,
    minutesRemaining,
    isOvertime = false,
    possession = 'neutral',
    homeBonus = false,
    awayBonus = false,
    homeTimeouts = 4,
    awayTimeouts = 4,
    scoringRun = 0,
    weights: weightsInput,
  } = ctx;
  const { weights } = resolveModelWeights(weightsInput);
  const gameStdDev = weights.gameStdDev;

  const scoreDiff = homeScore - awayScore;
  const clampedMinutes = clamp(minutesRemaining, 0, isOvertime ? 5 : 48);

  const isClutchTime = clampedMinutes <= 5 && Math.abs(scoreDiff) <= 5;
  const isGarbageTime = !isOvertime && clampedMinutes <= 6 && Math.abs(scoreDiff) >= 20;

  // Terminal state when clock is 0
  if (clampedMinutes <= 0) {
    const winProb = scoreDiff > 0 ? 1 : scoreDiff < 0 ? 0 : 0.5;
    return {
      homeWinProb: winProb,
      awayWinProb: 1 - winProb,
      scoreDiff,
      isClutchTime: false,
      isGarbageTime: false,
      situationalAdjustment: 0,
      remainingPreGameComponent: 0,
      projectedCurve: [{ minuteLabel: '終場', minutesRemaining: 0, homeWinProb: winProb }],
    };
  }

  // Situational micro-adjustments
  // 1. Possession value (~1.1 pts per possession, amplified slightly in clutch time)
  const possBase = possession === 'home' ? 1.1 : possession === 'away' ? -1.1 : 0;
  const possWeight = clampedMinutes <= 2 ? 1.25 : 1.0;
  const possessionPts = possBase * possWeight;

  // 2. Bonus (Free throw advantage when opponent is over foul limit)
  const bonusPts = (homeBonus ? 0.65 : 0) - (awayBonus ? 0.65 : 0);

  // 3. Timeouts value in final 3 minutes
  const timeoutWeight = clampedMinutes <= 3 ? 0.3 : 0.08;
  const timeoutPts = clamp((homeTimeouts - awayTimeouts) * timeoutWeight, -1.2, 1.2);

  // 4. Scoring run / momentum (dampened if clock is very short)
  const runPts = clamp(scoringRun, -10, 10) * 0.15;

  const situationalAdjustment = possessionPts + bonusPts + timeoutPts + runPts;

  // Remaining pre-game drift shrinks linearly with time
  const remainingPreGameComponent = preGameSpread * (clampedMinutes / 48);

  // Standard deviation scales with sqrt(t / 48)
  const remainingStdDev = Math.max(0.8, gameStdDev * Math.sqrt(clampedMinutes / 48));

  const expectedFinalMargin =
    scoreDiff + remainingPreGameComponent + situationalAdjustment;

  const homeWinProb = clamp(normalCDF(expectedFinalMargin / remainingStdDev), 0.001, 0.999);

  // Generate projected probability curve from current time down to 0:00
  const steps = 8;
  const projectedCurve: InGameCurvePoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = clampedMinutes * (1 - i / steps);
    if (t <= 0.01) {
      const endProb =
        expectedFinalMargin > 0.5
          ? clamp(homeWinProb + (1 - homeWinProb) * 0.5, 0.5, 0.999)
          : expectedFinalMargin < -0.5
            ? clamp(homeWinProb * 0.5, 0.001, 0.5)
            : 0.5;
      projectedCurve.push({
        minuteLabel: '0:00',
        minutesRemaining: 0,
        homeWinProb: i === 0 ? homeWinProb : endProb,
      });
    } else {
      const driftAtT = preGameSpread * (t / 48);
      const sdAtT = Math.max(0.8, gameStdDev * Math.sqrt(t / 48));
      const pAtT = clamp(
        normalCDF((scoreDiff + driftAtT + situationalAdjustment * (t / clampedMinutes)) / sdAtT),
        0.001,
        0.999
      );
      const mins = Math.floor(t);
      const secs = Math.round((t - mins) * 60)
        .toString()
        .padStart(2, '0');
      projectedCurve.push({
        minuteLabel: `${mins}:${secs}`,
        minutesRemaining: Number(t.toFixed(2)),
        homeWinProb: i === 0 ? homeWinProb : pAtT,
      });
    }
  }

  return {
    homeWinProb,
    awayWinProb: 1 - homeWinProb,
    scoreDiff,
    isClutchTime,
    isGarbageTime,
    situationalAdjustment,
    remainingPreGameComponent,
    projectedCurve,
  };
}
