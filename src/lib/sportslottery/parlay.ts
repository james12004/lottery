// 過關（串關）計算器。
//
// 規則（台灣運彩官方）：過關 2–12 場，全部要中才贏，賠率相乘；
// 同一場比賽只能選一種玩法、不能自己串自己，UI 必須擋下來。
// 各場之間假設獨立：組合機率 = 各場機率相乘，組合賠率 = 各場賠率相乘，
// 期望值 = 組合賠率 × 組合機率 − 1。
// 提醒：串越多，組合機率掉得越快，台彩抽水也會被乘上去——
// 官方資料估計 2 串平均返還約 69 元／100 元、3 串約 58 元／100 元。
import { expectedValue } from './odds';

export const PARLAY_MIN_LEGS = 2;
export const PARLAY_MAX_LEGS = 12;

export const PARLAY_STORAGE_KEY = 'nba-sportslottery-parlay-v1';

/** 過關計算器裡一場比賽的賽前分析（由 App 從賽程列帶入）。 */
export interface ParlayGame {
  gameKey: string;
  date: string;
  awayTeamId: string;
  homeTeamId: string;
  projectedSpread: number;
  projectedTotal: number;
  homeWinProb: number;
  awayWinProb: number;
}

export interface ParlayLeg {
  id: string;
  gameKey: string;
  date: string;
  awayTeamId: string;
  homeTeamId: string;
  /** 玩法名稱，例如「不讓分」「讓分」「大小」。 */
  marketLabel: string;
  /** 選項名稱，例如「主隊勝」「主隊過盤 −3.5」「大分 208.5」。 */
  optionLabel: string;
  modelProb: number;
  odds?: number;
  /** 有盤口的玩法才有（讓分數或總分線）。 */
  line?: number;
}

export function makeLegId(): string {
  return `leg-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/** 這場比賽是不是已經有一注在過關裡（官方禁止同場串關）。 */
export function hasLegForGame(legs: ParlayLeg[], gameKey: string): boolean {
  return legs.some((l) => l.gameKey === gameKey);
}

export interface AddLegResult {
  legs: ParlayLeg[];
  error?: string;
}

/** 加入一注：同場已有注、或已滿 12 注時擋下來並回傳原因。 */
export function addLeg(legs: ParlayLeg[], leg: ParlayLeg): AddLegResult {
  if (hasLegForGame(legs, leg.gameKey)) {
    return { legs, error: '同一場比賽只能選一注，不能自己串自己（台灣運彩規定）。' };
  }
  if (legs.length >= PARLAY_MAX_LEGS) {
    return { legs, error: `過關最多 ${PARLAY_MAX_LEGS} 場。` };
  }
  return { legs: [...legs, leg] };
}

export function removeLeg(legs: ParlayLeg[], legId: string): ParlayLeg[] {
  return legs.filter((l) => l.id !== legId);
}

export interface ParlaySummary {
  legCount: number;
  /** 組合機率（各場機率相乘），未滿 2 注時為 null。 */
  combinedProb: number | null;
  /** 組合賠率（各場賠率相乘），任一注沒填賠率時為 null。 */
  combinedOdds: number | null;
  /** 組合期望值，未滿 2 注或缺賠率時為 null。 */
  expectedValue: number | null;
  /** 組合賠率的隱含機率，未滿 2 注或缺賠率時為 null。 */
  combinedImpliedProb: number | null;
}

/** 組合機率／賠率／期望值。未滿 2 注時不算（官方規定至少 2 場）。 */
export function combineLegs(legs: ParlayLeg[]): ParlaySummary {
  if (legs.length < PARLAY_MIN_LEGS) {
    return {
      legCount: legs.length,
      combinedProb: null,
      combinedOdds: null,
      expectedValue: null,
      combinedImpliedProb: null,
    };
  }
  const combinedProb = legs.reduce((acc, l) => acc * l.modelProb, 1);
  const hasAllOdds = legs.every(
    (l) => typeof l.odds === 'number' && Number.isFinite(l.odds) && l.odds > 1
  );
  const combinedOdds = hasAllOdds
    ? legs.reduce((acc, l) => acc * (l.odds as number), 1)
    : null;
  return {
    legCount: legs.length,
    combinedProb,
    combinedOdds,
    expectedValue:
      combinedOdds === null ? null : expectedValue(combinedProb, combinedOdds),
    combinedImpliedProb: combinedOdds === null ? null : 1 / combinedOdds,
  };
}

function isLeg(v: unknown): v is ParlayLeg {
  if (!v || typeof v !== 'object') return false;
  const l = v as Record<string, unknown>;
  return (
    typeof l.id === 'string' &&
    typeof l.gameKey === 'string' &&
    typeof l.date === 'string' &&
    typeof l.awayTeamId === 'string' &&
    typeof l.homeTeamId === 'string' &&
    typeof l.marketLabel === 'string' &&
    typeof l.optionLabel === 'string' &&
    typeof l.modelProb === 'number' &&
    Number.isFinite(l.modelProb) &&
    l.modelProb >= 0 &&
    l.modelProb <= 1
  );
}

export function loadLegs(): ParlayLeg[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PARLAY_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isLeg).slice(0, PARLAY_MAX_LEGS);
  } catch {
    return [];
  }
}

export function saveLegs(legs: ParlayLeg[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PARLAY_STORAGE_KEY, JSON.stringify(legs));
  } catch {
    // localStorage 滿了或被停用時不讓 App 壞掉。
  }
}
