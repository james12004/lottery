// 預測紀錄：每次賽前預測存一筆，比賽打完自動對帳。
//
// 儲存位置：瀏覽器 localStorage（key 見 STORAGE_KEY），不靠後端，
// 所以紀錄只存在這台瀏覽器；換電腦或清掉瀏覽器資料就會不見。
// 要帶走或拿去訓練，請用「預測紀錄」頁的匯出 JSON / CSV。
// 匯出的 JSON 可以直接餵給 backend/train.py。
import { TRAINED_MODEL_RECENT_BACKTEST, TRAINED_MODEL_TRAINED_AT } from './probability/trainedWeights';
import type { RestStatus, SituationalFactorItem } from './probability/situationalModel';
import {
  settleSnapshot,
  type SportslotterySnapshot,
} from './sportslottery/snapshot';

export const PREDICTION_HISTORY_STORAGE_KEY = 'nba-prediction-history-v1';
export const PREDICTION_HISTORY_VERSION = 1;

export type PredictionStatus = 'pending' | 'settled';

export interface PredictionRecord {
  /** 比賽唯一鍵：`<gameId>@<date>`，手動對戰為 `manual:<date>:<away>-at-<home>` */
  id: string;
  date: string;
  awayTeamId: string;
  homeTeamId: string;
  predictedHomeWinProb: number;
  predictedAwayWinProb: number;
  projectedSpread: number;
  projectedTotal: number;
  projectedHomeScore: number;
  projectedAwayScore: number;
  factors: SituationalFactorItem[];
  homeRestStatus: RestStatus;
  awayRestStatus: RestStatus;
  homeInjuryImpact: number;
  awayInjuryImpact: number;
  isNeutralSite: boolean;
  modelVersion: string;
  source: 'live' | 'manual' | 'backtest';
  status: PredictionStatus;
  actualHomePts?: number;
  actualAwayPts?: number;
  actualHomeWin?: boolean;
  correct?: boolean;
  createdAt: string;
  settledAt?: string;
  /**
   * 運彩快照（有在「運彩對照」輸入盤口／賠率時才有）：
   * 當時算出的各玩法機率、使用者輸入的盤口／賠率，
   * 結算後再補上每個選項的中／沒中／走盤。
   */
  sportslottery?: SportslotterySnapshot;
}

export interface PredictionInput {
  id: string;
  date: string;
  awayTeamId: string;
  homeTeamId: string;
  predictedHomeWinProb: number;
  predictedAwayWinProb: number;
  projectedSpread: number;
  projectedTotal: number;
  projectedHomeScore: number;
  projectedAwayScore: number;
  factors: SituationalFactorItem[];
  homeRestStatus: RestStatus;
  awayRestStatus: RestStatus;
  homeInjuryImpact: number;
  awayInjuryImpact: number;
  isNeutralSite: boolean;
  source: 'live' | 'manual';
}

export function makeRecordId(gameId: string, date: string): string {
  return `${gameId}@${date}`;
}

export function makeManualRecordId(date: string, awayTeamId: string, homeTeamId: string): string {
  return `manual:${date}:${awayTeamId}-at-${homeTeamId}`;
}

function isRecord(v: unknown): v is PredictionRecord {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    typeof r.date === 'string' &&
    typeof r.awayTeamId === 'string' &&
    typeof r.homeTeamId === 'string' &&
    typeof r.predictedHomeWinProb === 'number' &&
    Number.isFinite(r.predictedHomeWinProb) &&
    typeof r.projectedSpread === 'number' &&
    (r.status === 'pending' || r.status === 'settled')
  );
}

function normalizeRecord(v: unknown): PredictionRecord | null {
  if (!isRecord(v)) return null;
  const r = v as PredictionRecord;
  return {
    ...r,
    predictedAwayWinProb:
      typeof r.predictedAwayWinProb === 'number'
        ? r.predictedAwayWinProb
        : 1 - r.predictedHomeWinProb,
    projectedTotal: typeof r.projectedTotal === 'number' ? r.projectedTotal : 0,
    projectedHomeScore: typeof r.projectedHomeScore === 'number' ? r.projectedHomeScore : 0,
    projectedAwayScore: typeof r.projectedAwayScore === 'number' ? r.projectedAwayScore : 0,
    factors: Array.isArray(r.factors) ? r.factors : [],
    homeRestStatus: r.homeRestStatus ?? 'normal',
    awayRestStatus: r.awayRestStatus ?? 'normal',
    homeInjuryImpact: r.homeInjuryImpact ?? 0,
    awayInjuryImpact: r.awayInjuryImpact ?? 0,
    isNeutralSite: Boolean(r.isNeutralSite),
    modelVersion: typeof r.modelVersion === 'string' ? r.modelVersion : '未知',
    source: r.source === 'manual' || r.source === 'backtest' ? r.source : 'live',
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString(),
    sportslottery:
      r.sportslottery && typeof r.sportslottery === 'object'
        ? (r.sportslottery as SportslotterySnapshot)
        : undefined,
  };
}

function readStorage(): PredictionRecord[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PREDICTION_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: PredictionRecord[] = [];
    for (const item of parsed) {
      const rec = normalizeRecord(item);
      if (rec && !seen.has(rec.id)) {
        seen.add(rec.id);
        out.push(rec);
      }
    }
    return out;
  } catch {
    return [];
  }
}

function writeStorage(records: PredictionRecord[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PREDICTION_HISTORY_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // localStorage 滿了或被停用時不讓 App 壞掉：這次的紀錄就只留在記憶體。
  }
}

function seedFromBacktest(): PredictionRecord[] {
  return TRAINED_MODEL_RECENT_BACKTEST.map((g) => {
    const predictedHomeWinProb = g.predictedHomeWinProb;
    return {
      id: makeRecordId(`backtest-${g.date}-${g.awayTeam}-at-${g.homeTeam}`, g.date),
      date: g.date,
      awayTeamId: g.awayTeam,
      homeTeamId: g.homeTeam,
      predictedHomeWinProb,
      predictedAwayWinProb: 1 - predictedHomeWinProb,
      projectedSpread: 0,
      projectedTotal: g.awayPts + g.homePts,
      projectedHomeScore: g.homePts,
      projectedAwayScore: g.awayPts,
      factors: [],
      homeRestStatus: 'normal' as RestStatus,
      awayRestStatus: 'normal' as RestStatus,
      homeInjuryImpact: 0,
      awayInjuryImpact: 0,
      isNeutralSite: false,
      modelVersion: TRAINED_MODEL_TRAINED_AT,
      source: 'backtest' as const,
      status: 'settled' as const,
      actualHomePts: g.homePts,
      actualAwayPts: g.awayPts,
      actualHomeWin: g.actualHomeWin,
      correct: g.correct,
      createdAt: `${g.date}T00:00:00.000Z`,
      settledAt: `${g.date}T00:00:00.000Z`,
    };
  });
}

/**
 * 讀取全部紀錄。第一次開啟且完全沒有紀錄時，會用
 * model_weights.json 的 10 場回測當作種子（標示為回測），
 * 讓使用者一進來就有過往結果可以看。
 */
export function loadHistory(): PredictionRecord[] {
  const existing = readStorage();
  if (existing.length > 0) return existing;
  const seeded = seedFromBacktest();
  if (seeded.length > 0) writeStorage(seeded);
  return seeded;
}

export function saveHistory(records: PredictionRecord[]): void {
  writeStorage(records);
}

function sortNewestFirst(records: PredictionRecord[]): PredictionRecord[] {
  return [...records].sort((a, b) => {
    const byDate = b.date.localeCompare(a.date);
    if (byDate !== 0) return byDate;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

/**
 * 記下一筆預測。同一場（同 id）重複記時，已結算的不動；
 * 未結算的更新為最新預測值（例如使用者改了假設條件）。
 * 回傳的陣列若和傳入的內容完全一樣，會是同一個參照，
 * 方便 App 判斷這次有沒有真的變動。
 */
export function recordPrediction(
  records: PredictionRecord[],
  input: PredictionInput
): PredictionRecord[] {
  const now = new Date().toISOString();
  const idx = records.findIndex((r) => r.id === input.id);
  if (idx >= 0) {
    const existing = records[idx];
    if (existing.status === 'settled') return records;
    const updated: PredictionRecord = {
      ...existing,
      ...input,
      modelVersion: TRAINED_MODEL_TRAINED_AT,
      status: 'pending',
    };
    if (JSON.stringify(updated) === JSON.stringify(existing)) return records;
    const next = [...records];
    next[idx] = updated;
    return sortNewestFirst(next);
  }
  const created: PredictionRecord = {
    ...input,
    modelVersion: TRAINED_MODEL_TRAINED_AT,
    source: input.source,
    status: 'pending',
    createdAt: now,
  };
  return sortNewestFirst([created, ...records]);
}

export function recordManyPredictions(
  records: PredictionRecord[],
  inputs: PredictionInput[]
): PredictionRecord[] {
  let next = records;
  for (const input of inputs) {
    next = recordPrediction(next, input);
  }
  return next;
}

/**
 * 把運彩快照存進一筆待結算的預測紀錄（使用者在「運彩對照」
 * 輸入盤口／賠率時呼叫）。已結算的紀錄不動；找不到該筆紀錄
 * 時回傳原陣列。快照內容沒變時回傳同一個參照，避免 App 多餘重算。
 */
export function updateSportslottery(
  records: PredictionRecord[],
  recordId: string,
  snapshot: SportslotterySnapshot
): PredictionRecord[] {
  const idx = records.findIndex((r) => r.id === recordId);
  if (idx < 0) return records;
  const existing = records[idx];
  if (existing.status === 'settled') return records;
  if (
    existing.sportslottery &&
    JSON.stringify(existing.sportslottery.lines) === JSON.stringify(snapshot.lines)
  ) {
    return records;
  }
  const next = [...records];
  next[idx] = { ...existing, sportslottery: snapshot };
  return next;
}

export interface FinalScore {
  gameId: string;
  date: string;
  homeScore: number;
  awayScore: number;
}

/**
 * 用 ESPN 的終場比分結算待結算的紀錄。
 * 回傳 { records, settledCount }；沒有可結算的比賽時回傳原陣列。
 */
export function settlePredictions(
  records: PredictionRecord[],
  finals: FinalScore[]
): { records: PredictionRecord[]; settledCount: number } {
  if (finals.length === 0) return { records, settledCount: 0 };
  const byId = new Map(finals.map((f) => [makeRecordId(f.gameId, f.date), f]));
  let settledCount = 0;
  const now = new Date().toISOString();
  const next = records.map((r) => {
    if (r.status === 'settled') return r;
    const final = byId.get(r.id);
    if (!final) return r;
    settledCount += 1;
    const actualHomeWin = final.homeScore > final.awayScore;
    const predictedHomeWin = r.predictedHomeWinProb >= 0.5;
    // 有運彩快照時，一併用終場比分對帳每個有填賠率的選項。
    const sportslottery =
      r.sportslottery && !r.sportslottery.outcomes
        ? {
            ...r.sportslottery,
            outcomes: settleSnapshot(r.sportslottery, final.homeScore, final.awayScore),
          }
        : r.sportslottery;
    return {
      ...r,
      status: 'settled' as const,
      actualHomePts: final.homeScore,
      actualAwayPts: final.awayScore,
      actualHomeWin,
      correct: predictedHomeWin === actualHomeWin,
      settledAt: now,
      sportslottery,
    };
  });
  if (settledCount === 0) return { records, settledCount: 0 };
  return { records: next, settledCount };
}

export interface HistoryMetrics {
  total: number;
  settled: number;
  pending: number;
  correct: number;
  accuracy: number | null;
  brierScore: number | null;
  logLoss: number | null;
}

function clampProb(p: number): number {
  return Math.min(0.999, Math.max(0.001, p));
}

/**
 * 只用「已結算」的紀錄算指標。
 * 準確率 = 猜對 / 已結算；Brier = 預測機率與實際結果（0/1）差平方的平均，
 * 越低越好；logLoss = 預測機率的對數損失平均，越低越好，猜錯又很有把握時罰最重。
 */
export function computeMetrics(records: PredictionRecord[]): HistoryMetrics {
  const settled = records.filter(
    (r) => r.status === 'settled' && typeof r.actualHomeWin === 'boolean'
  );
  const correct = settled.filter((r) => r.correct).length;
  if (settled.length === 0) {
    return { total: records.length, settled: 0, pending: records.length, correct: 0, accuracy: null, brierScore: null, logLoss: null };
  }
  let brierSum = 0;
  let logLossSum = 0;
  for (const r of settled) {
    const p = clampProb(r.predictedHomeWinProb);
    const y = r.actualHomeWin ? 1 : 0;
    brierSum += (p - y) ** 2;
    logLossSum += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
  }
  return {
    total: records.length,
    settled: settled.length,
    pending: records.length - settled.length,
    correct,
    accuracy: correct / settled.length,
    brierScore: brierSum / settled.length,
    logLoss: logLossSum / settled.length,
  };
}

export interface CalibrationBucket {
  label: string;
  min: number;
  max: number;
  count: number;
  actualHomeWinRate: number | null;
}

/** 校準：預測說主隊有 X% 會贏的比賽，實際上主隊真的贏了幾成。 */
export function calibrationBuckets(records: PredictionRecord[]): CalibrationBucket[] {
  const ranges: { label: string; min: number; max: number }[] = [
    { label: '0–50%', min: 0, max: 0.5 },
    { label: '50–60%', min: 0.5, max: 0.6 },
    { label: '60–70%', min: 0.6, max: 0.7 },
    { label: '70–80%', min: 0.7, max: 0.8 },
    { label: '80–100%', min: 0.8, max: 1.01 },
  ];
  const settled = records.filter(
    (r) => r.status === 'settled' && typeof r.actualHomeWin === 'boolean'
  );
  return ranges.map(({ label, min, max }) => {
    const inBucket = settled.filter(
      (r) => r.predictedHomeWinProb >= min && r.predictedHomeWinProb < max
    );
    return {
      label,
      min,
      max,
      count: inBucket.length,
      actualHomeWinRate:
        inBucket.length === 0
          ? null
          : inBucket.filter((r) => r.actualHomeWin).length / inBucket.length,
    };
  });
}

export function historyToJson(records: PredictionRecord[]): string {
  return JSON.stringify(
    {
      version: PREDICTION_HISTORY_VERSION,
      exportedAt: new Date().toISOString(),
      modelVersion: TRAINED_MODEL_TRAINED_AT,
      records,
    },
    null,
    2
  );
}

export function historyToCsv(records: PredictionRecord[]): string {
  const header =
    'date,awayTeam,homeTeam,predictedHomeWinProb,projectedSpread,projectedTotal,actualHomePts,actualAwayPts,actualHomeWin,correct,status,modelVersion,sportslotteryOutcomes';
  const rows = records.map((r) => {
    const outcomes = r.sportslottery?.outcomes
      ?.map((o) => `${o.optionId}:${o.result}`)
      .join(';');
    return [
      r.date,
      r.awayTeamId,
      r.homeTeamId,
      r.predictedHomeWinProb.toFixed(3),
      r.projectedSpread.toFixed(2),
      r.projectedTotal.toFixed(1),
      r.actualHomePts ?? '',
      r.actualAwayPts ?? '',
      r.actualHomeWin === undefined ? '' : r.actualHomeWin ? 1 : 0,
      r.correct === undefined ? '' : r.correct ? 1 : 0,
      r.status,
      r.modelVersion,
      outcomes ?? '',
    ].join(',');
  });
  return [header, ...rows].join('\n');
}

/** 解析匯入的 JSON（匯出格式或純陣列皆可），只收格式正確的紀錄。 */
export function parseImportedHistory(text: string): PredictionRecord[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const list = Array.isArray(parsed)
    ? parsed
    : (parsed as { records?: unknown })?.records;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: PredictionRecord[] = [];
  for (const item of list) {
    const rec = normalizeRecord(item);
    if (rec && !seen.has(rec.id)) {
      seen.add(rec.id);
      out.push(rec);
    }
  }
  return sortNewestFirst(out);
}

export function mergeHistories(
  current: PredictionRecord[],
  imported: PredictionRecord[]
): PredictionRecord[] {
  const byId = new Map(current.map((r) => [r.id, r]));
  for (const rec of imported) {
    const existing = byId.get(rec.id);
    // 已結算的紀錄優先保留；匯入的若已結算、現有的還沒結算，則用匯入的覆蓋。
    if (!existing || (existing.status === 'pending' && rec.status === 'settled')) {
      byId.set(rec.id, rec);
    }
  }
  return sortNewestFirst([...byId.values()]);
}
