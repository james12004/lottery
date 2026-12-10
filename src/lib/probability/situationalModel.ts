import type { NBATeam } from '../../data/teams';
import { clamp, normalCDF } from './math';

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

export const NBA_GAME_STD_DEV = 11.5;
const BASE_HOME_COURT_ADVANTAGE = 2.6;
const LEAGUE_AVG_ORTG = 114.5;

function restPenaltyPoints(status: RestStatus, isHome: boolean): number {
  switch (status) {
    case 'b2b':
      return isHome ? -1.5 : -2.7;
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
  } = ctx;

  const avgPace = (homeTeam.pace + awayTeam.pace) / 2;
  const paceFactor = avgPace / 100;

  // 1. Base Net Rating differential scaled by pace
  const homeNet = homeTeam.ortg - homeTeam.drtg;
  const awayNet = awayTeam.ortg - awayTeam.drtg;
  const baseNetSpread = (homeNet - awayNet) * paceFactor;

  const factors: SituationalFactorItem[] = [
    {
      id: 'base-net',
      label: '基礎攻防效率差 (Net Rating)',
      homeDelta: Number(baseNetSpread.toFixed(2)),
      description: `主隊 Net ${homeNet >= 0 ? '+' : ''}${homeNet.toFixed(1)} vs 客隊 ${awayNet >= 0 ? '+' : ''}${awayNet.toFixed(1)}（節奏 ${avgPace.toFixed(1)}）`,
    },
  ];

  // 2. Home Court & Altitude Advantage
  let hcaDelta = 0;
  if (!isNeutralSite) {
    hcaDelta = BASE_HOME_COURT_ADVANTAGE + homeTeam.altitudeBonus;
    factors.push({
      id: 'hca',
      label: homeTeam.altitudeBonus > 0 ? '主場與高原優勢' : '主場優勢 (HCA)',
      homeDelta: Number(hcaDelta.toFixed(2)),
      description:
        homeTeam.altitudeBonus > 0
          ? `標準主場 +${BASE_HOME_COURT_ADVANTAGE} 分 + 高原加成 +${homeTeam.altitudeBonus} 分`
          : `NBA 歷史主場優勢約 +${BASE_HOME_COURT_ADVANTAGE} 分`,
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
  const homeRestPts = restPenaltyPoints(homeRestStatus, true);
  const awayRestPts = restPenaltyPoints(awayRestStatus, false);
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

  // 5. Recent Form / Momentum (Last 10)
  let momentumDelta = 0;
  if (enableMomentum) {
    // Max swing ~ +-1.8 pts when 0.9 vs 0.2
    momentumDelta = (homeTeam.last10WinPct - awayTeam.last10WinPct) * 2.5;
    factors.push({
      id: 'momentum',
      label: '近期狀態動能 (Last 10)',
      homeDelta: Number(momentumDelta.toFixed(2)),
      description: `近 10 場勝率 ${(homeTeam.last10WinPct * 100).toFixed(0)}% vs ${(awayTeam.last10WinPct * 100).toFixed(0)}%`,
    });
  }

  // 6. Four Factors Style Matchup
  let fourFactorsDelta = 0;
  if (enableFourFactors) {
    const efgDiff = (homeTeam.fourFactors.efgPct - awayTeam.fourFactors.efgPct) * 0.12;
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

  const homeWinProb = clamp(normalCDF(projectedSpread / NBA_GAME_STD_DEV), 0.005, 0.995);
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

  return {
    homeWinProb,
    awayWinProb,
    projectedSpread,
    projectedTotal,
    projectedHomeScore,
    projectedAwayScore,
    factors,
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
  } = ctx;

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
  const remainingStdDev = Math.max(0.8, NBA_GAME_STD_DEV * Math.sqrt(clampedMinutes / 48));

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
      const sdAtT = Math.max(0.8, NBA_GAME_STD_DEV * Math.sqrt(t / 48));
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
