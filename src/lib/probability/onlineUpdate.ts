// 線上學習（online learning）：每場比賽結算後，用那場的結果
// 對權重做一次小幅調整；電腦關幾天再開 App，下次打開時把
// 這段時間打完、還沒學過的比賽一場一場按日期順序補學起來。
//
// 權重分成兩段（見重新架構版規劃）：
// - 基礎權重：存在 repo 的權重檔，只有完整重訓會改它。
// - 線上調整量 delta：存在瀏覽器 localStorage，每場結算後變動。
//   預測時用的權重 = 基礎權重 + delta。
//   完整重訓產出新基礎權重後，delta 歸零。
//
// 演算法：probit 模型的隨機梯度下降（一次一場比賽）。
// 模型 p = Φ(z)，z = (w·x) / 11.5，
// x = [1, netDiff, homeB2B, −awayB2B, momentumDiff, efgDiff]
// （前端符號慣例，見 train.py 的 --refit-weights 設計矩陣）。
// 每場的更新量：w ← w + (η_z · 11.5 · g / ||x||²) · x，
// 其中 g 是 probit 對數概似對 z 的梯度純量：
//   y=1（主勝）時 g = φ(z)/Φ(z)，y=0 時 g = −φ(z)/(1−Φ(z))。
// 這個寫法讓每場 z 的變動量就是 η_z · g，與特徵值大小無關。
//
// 四層保護，避免一場爆冷把模型帶偏：
// 1. 學習率小：單場勝率最多變動約 2 個百分點；
// 2. 梯度截斷 |g| ≤ 2：模型很有把握卻猜錯時不放大「驚嚇」；
// 3. 正則化拉回：每次更新後 delta 乘上 (1 − ρ)，慢慢回到基礎權重；
// 4. 硬上限：每項權重的漂移不得超過上限，碰到就凍結。
//
// 注意：線上學習只調整 6 個分數尺度權重，gameStdDev（11.5）不動；
// 前端公式裡的額外項（高原加成、傷兵、四因子 tov／orb／ftr）
// 不在 6 特徵 probit 模型裡，不參與線上學習。
// 預測用的機率仍是前端完整公式算出的；線上更新用的 z 是
// 6 特徵 probit 模型算出的（與 train.py 的重訓設計矩陣一致），
// 兩者只差那些額外項，這是重訓架構本來就有的近似。
import { normalCDF, normalPDF } from './math';
import {
  TRAINED_MODEL_BASE_VERSION,
  TRAINED_MODEL_WEIGHTS,
  type ModelWeights,
} from './trainedWeights';

export type { ModelWeights } from './trainedWeights';

/** 訓練用的 5 個特徵值（預測當下存進預測紀錄，結算時拿來學）。 */
export interface PredictionFeatures {
  /** 主隊 Net Rating 減客隊（已乘節奏係數，單位：分） */
  netDiff: number;
  /** 主隊是否背靠背（1/0） */
  homeB2B: number;
  /** 客隊是否背靠背（1/0） */
  awayB2B: number;
  /** 主隊近 10 場勝率減客隊（-1 ~ 1） */
  momentumDiff: number;
  /** 主隊 eFG% 減客隊（百分點） */
  efgDiff: number;
}

export const ONLINE_WEIGHT_KEYS = [
  'homeCourtAdvantage',
  'netRatingWeight',
  'homeB2BPenalty',
  'awayB2BPenalty',
  'momentumWeight',
  'efgWeight',
] as const;

export type OnlineWeightKey = (typeof ONLINE_WEIGHT_KEYS)[number];

/** 線上調整量：每項權重相對基礎權重的偏移（gameStdDev 不參與）。 */
export type OnlineDelta = Record<OnlineWeightKey, number>;

export const ZERO_DELTA: OnlineDelta = {
  homeCourtAdvantage: 0,
  netRatingWeight: 0,
  homeB2BPenalty: 0,
  awayB2BPenalty: 0,
  momentumWeight: 0,
  efgWeight: 0,
};

export interface OnlineParams {
  /** 學習率（z 尺度）：起步值，最終由階段 0 回測的 grid search 決定。 */
  etaZ: number;
  /** 梯度截斷：|g| 超過就截到這個值。 */
  gradClip: number;
  /** 正則化拉回：每場 delta 乘上 (1 − ρ)。 */
  rho: number;
  /** 每項權重的漂移硬上限（分數尺度）。 */
  caps: OnlineDelta;
  /** 新賽季前幾場 η_z 減半（特徵樣本少、雜訊大，先小步走）。 */
  warmupGames: number;
}

export const DEFAULT_ONLINE_PARAMS: OnlineParams = {
  etaZ: 0.03,
  gradClip: 2,
  rho: 0.002,
  caps: {
    homeCourtAdvantage: 0.5,
    netRatingWeight: 0.2,
    homeB2BPenalty: 1.0,
    awayB2BPenalty: 1.0,
    // 動量權重在重訓時符號翻轉過（共線性），上限收緊。
    momentumWeight: 0.5,
    efgWeight: 0.05,
  },
  warmupGames: 30,
};

/** 線上學習狀態（存 localStorage，見 ONLINE_LEARNING_STORAGE_KEY）。 */
export interface OnlineState {
  /** 這份 delta 是對應哪個版本的基礎權重；基礎一換版就歸零。 */
  baseVersion: string;
  delta: OnlineDelta;
  /** 已經學過的場數（累計）。 */
  updatedGames: number;
  updatedAt: string | null;
  /** 碰到硬上限而凍結的權重項。 */
  frozen: OnlineWeightKey[];
  /** 自動退回次數（滾動指標惡化時丟棄 delta 回到基礎權重）。 */
  rollbackCount: number;
  lastRollbackAt: string | null;
  /** 每個賽季已經學過的場數（新賽季熱身計數要跨次開啟累積）。 */
  seasonGames: Record<string, number>;
}

export const ONLINE_LEARNING_STORAGE_KEY = 'nba-online-weights-v1';

export function emptyOnlineState(baseVersion: string): OnlineState {
  return {
    baseVersion,
    delta: { ...ZERO_DELTA },
    updatedGames: 0,
    updatedAt: null,
    frozen: [],
    rollbackCount: 0,
    lastRollbackAt: null,
    seasonGames: {},
  };
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isValidDelta(v: unknown): v is OnlineDelta {
  if (!v || typeof v !== 'object') return false;
  const d = v as Record<string, unknown>;
  return ONLINE_WEIGHT_KEYS.every((k) => isFiniteNumber(d[k]));
}

function normalizeState(v: unknown, baseVersion: string): OnlineState {
  const empty = emptyOnlineState(baseVersion);
  if (!v || typeof v !== 'object') return empty;
  const s = v as Partial<OnlineState>;
  // 基礎權重換版時，舊 delta 不能再用，直接歸零。
  if (s.baseVersion !== baseVersion) return empty;
  const seasonGames: Record<string, number> = {};
  if (s.seasonGames && typeof s.seasonGames === 'object') {
    for (const [k, val] of Object.entries(s.seasonGames)) {
      if (isFiniteNumber(val)) seasonGames[k] = Math.max(0, Math.floor(val));
    }
  }
  return {
    baseVersion,
    delta: isValidDelta(s.delta) ? { ...s.delta } : { ...ZERO_DELTA },
    updatedGames: isFiniteNumber(s.updatedGames) ? Math.max(0, Math.floor(s.updatedGames)) : 0,
    updatedAt: typeof s.updatedAt === 'string' ? s.updatedAt : null,
    frozen: Array.isArray(s.frozen)
      ? s.frozen.filter((f): f is OnlineWeightKey =>
          (ONLINE_WEIGHT_KEYS as readonly string[]).includes(f as string)
        )
      : [],
    rollbackCount: isFiniteNumber(s.rollbackCount) ? Math.max(0, Math.floor(s.rollbackCount)) : 0,
    lastRollbackAt: typeof s.lastRollbackAt === 'string' ? s.lastRollbackAt : null,
    seasonGames,
  };
}

/** 讀取線上學習狀態；瀏覽器沒有 localStorage 時回傳空狀態。 */
export function loadOnlineState(
  baseVersion: string = TRAINED_MODEL_BASE_VERSION
): OnlineState {
  if (typeof localStorage === 'undefined') return emptyOnlineState(baseVersion);
  try {
    const raw = localStorage.getItem(ONLINE_LEARNING_STORAGE_KEY);
    if (!raw) return emptyOnlineState(baseVersion);
    return normalizeState(JSON.parse(raw) as unknown, baseVersion);
  } catch {
    return emptyOnlineState(baseVersion);
  }
}

export function saveOnlineState(state: OnlineState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(ONLINE_LEARNING_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // localStorage 滿了或被停用時不讓 App 壞掉：這次的調整就只留在記憶體。
  }
}

/** 基礎權重 + delta = 預測時實際用的權重。 */
export function applyDelta(base: ModelWeights, delta: OnlineDelta): ModelWeights {
  return {
    homeCourtAdvantage: base.homeCourtAdvantage + delta.homeCourtAdvantage,
    netRatingWeight: base.netRatingWeight + delta.netRatingWeight,
    homeB2BPenalty: base.homeB2BPenalty + delta.homeB2BPenalty,
    awayB2BPenalty: base.awayB2BPenalty + delta.awayB2BPenalty,
    momentumWeight: base.momentumWeight + delta.momentumWeight,
    efgWeight: base.efgWeight + delta.efgWeight,
    gameStdDev: base.gameStdDev,
  };
}

/** 目前預測用的有效權重（基礎權重 + 線上調整量）。 */
export function getEffectiveWeights(
  base: ModelWeights = TRAINED_MODEL_WEIGHTS
): ModelWeights {
  const state = loadOnlineState();
  return applyDelta(base, state.delta);
}

/** 設計矩陣的一列：[1, netDiff, homeB2B, −awayB2B, momentumDiff, efgDiff]。 */
export function featureVector(f: PredictionFeatures): number[] {
  return [1, f.netDiff, f.homeB2B, -f.awayB2B, f.momentumDiff, f.efgDiff];
}

/** 6 特徵 probit 模型的 z 值（未 clamp 的原始值，供梯度計算用）。 */
export function probitZ(weights: ModelWeights, features: PredictionFeatures): number {
  const x = featureVector(features);
  const w = [
    weights.homeCourtAdvantage,
    weights.netRatingWeight,
    weights.homeB2BPenalty,
    weights.awayB2BPenalty,
    weights.momentumWeight,
    weights.efgWeight,
  ];
  const spread = w.reduce((sum, wi, i) => sum + wi * x[i], 0);
  return spread / weights.gameStdDev;
}

/** 6 特徵 probit 模型的主隊勝率。 */
export function probitProb(weights: ModelWeights, features: PredictionFeatures): number {
  const z = probitZ(weights, features);
  return Math.min(0.995, Math.max(0.005, normalCDF(z)));
}

function clippedGradient(z: number, actualHomeWin: boolean, gradClip: number): number {
  const phi = normalPDF(z);
  const cdf = normalCDF(z);
  let g: number;
  if (actualHomeWin) {
    // Φ(z) 極小時 Mills ratio 會爆炸：直接取截斷值（最大驚嚇）。
    g = cdf > 1e-10 ? phi / cdf : gradClip;
  } else {
    g = 1 - cdf > 1e-10 ? -phi / (1 - cdf) : -gradClip;
  }
  return Math.min(gradClip, Math.max(-gradClip, g));
}

/**
 * 一場比賽的線上更新步長（6 個權重的變化量，分數尺度）。
 * etaScale：新賽季熱身期傳 0.5，其餘傳 1。
 */
export function onlineStep(
  weights: ModelWeights,
  features: PredictionFeatures,
  actualHomeWin: boolean,
  params: OnlineParams = DEFAULT_ONLINE_PARAMS,
  etaScale: number = 1
): OnlineDelta {
  const x = featureVector(features);
  const z = probitZ(weights, features);
  const g = clippedGradient(z, actualHomeWin, params.gradClip);
  const normSq = x.reduce((sum, v) => sum + v * v, 0);
  const scale = (params.etaZ * etaScale * weights.gameStdDev * g) / normSq;
  return {
    homeCourtAdvantage: scale * x[0],
    netRatingWeight: scale * x[1],
    homeB2BPenalty: scale * x[2],
    awayB2BPenalty: scale * x[3],
    momentumWeight: scale * x[4],
    efgWeight: scale * x[5],
  };
}

/**
 * 把一步更新套用到 delta 上：加上步長 → 正則化拉回 → 硬上限凍結。
 * 回傳新的 delta 與目前觸頂（凍結中）的權重項。
 */
export function applyStepToDelta(
  delta: OnlineDelta,
  step: OnlineDelta,
  params: OnlineParams = DEFAULT_ONLINE_PARAMS
): { delta: OnlineDelta; frozen: OnlineWeightKey[] } {
  const next: OnlineDelta = { ...ZERO_DELTA };
  for (const k of ONLINE_WEIGHT_KEYS) {
    // 正則化拉回：delta 乘上 (1 − ρ)，慢慢回到基礎權重。
    let v = (delta[k] + step[k]) * (1 - params.rho);
    const cap = params.caps[k];
    if (v > cap) v = cap;
    else if (v < -cap) v = -cap;
    next[k] = v;
  }
  const frozen = ONLINE_WEIGHT_KEYS.filter(
    (k) => Math.abs(next[k]) >= params.caps[k] - 1e-9
  );
  return { delta: next, frozen };
}

/** NBA 賽季：10–12 月開季是 YYYY-(YY+1)，1–6 月是 (YY-1)-YY。 */
export function seasonOfDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-\d{2}/.exec(date);
  if (!m) return '';
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month >= 10) return `${year}-${String((year + 1) % 100).padStart(2, '0')}`;
  return `${year - 1}-${String(year % 100).padStart(2, '0')}`;
}

/** 線上學習要吃的一筆比賽（預測紀錄的子集，結構相容即可）。 */
export interface LearnableGame {
  id: string;
  date: string;
  season?: string;
  status: 'pending' | 'settled';
  features?: PredictionFeatures;
  actualHomeWin?: boolean;
  /** 是否已經被線上學習學過（補算靠它判斷）。 */
  learned?: boolean;
}

function isLearnable(g: LearnableGame): boolean {
  return (
    g.status === 'settled' &&
    typeof g.actualHomeWin === 'boolean' &&
    !!g.features &&
    !g.learned
  );
}

function sortForLearning(games: LearnableGame[]): LearnableGame[] {
  return [...games].sort((a, b) => {
    const byDate = a.date.localeCompare(b.date);
    if (byDate !== 0) return byDate;
    return a.id.localeCompare(b.id);
  });
}

export interface CatchUpResult {
  state: OnlineState;
  /** 這次學到的比賽 id（呼叫端用來在紀錄上標記 learned）。 */
  learnedIds: string[];
  learnedCount: number;
}

/**
 * 補算：把還沒學過的已結算比賽，按日期順序一場一場學起來。
 * 順序 SGD 的結果只跟順序有關，跟中間隔多久無關——
 * 關機一週後一次補學 80 場，和每天開著一場一場學，算出來的
 * 權重是一樣的；所以補算不需要調學習率，也不需要分批。
 *
 * @param games 全部預測紀錄（只挑已結算、有特徵、還沒學過的）。
 * @param baseWeights 基礎權重。
 * @param params 線上學習參數。
 * @param state 目前的線上狀態（會回傳新狀態，不改傳入的物件）。
 * @param fromEmpty 為 true 時忽略 learned 標記、從空狀態重算
 *   （重播，用來驗證與還原 delta）。
 */
export function catchUpLearning(
  games: LearnableGame[],
  baseWeights: ModelWeights,
  params: OnlineParams = DEFAULT_ONLINE_PARAMS,
  state: OnlineState = emptyOnlineState(TRAINED_MODEL_BASE_VERSION),
  fromEmpty: boolean = false
): CatchUpResult {
  const ordered = sortForLearning(
    games.filter((g) =>
      fromEmpty
        ? g.status === 'settled' &&
          typeof g.actualHomeWin === 'boolean' &&
          !!g.features
        : isLearnable(g)
    )
  );
  // 同一場比賽只學一次：萬一傳入的清單有重複 id，留第一筆。
  const seenIds = new Set<string>();
  const deduped = ordered.filter((g) => {
    if (seenIds.has(g.id)) return false;
    seenIds.add(g.id);
    return true;
  });
  let delta: OnlineDelta = { ...(fromEmpty ? ZERO_DELTA : state.delta) };
  let frozen: OnlineWeightKey[] = fromEmpty ? [] : [...state.frozen];
  let updatedGames = fromEmpty ? 0 : state.updatedGames;
  const learnedIds: string[] = [];
  // 新賽季熱身：同一賽季前 warmupGames 場 η_z 減半；
  // 計數存在 state 裡，跨次開啟也要累積。
  const seasonCounts = new Map<string, number>(
    fromEmpty ? [] : Object.entries(state.seasonGames)
  );
  for (const g of deduped) {
    const season = g.season ?? seasonOfDate(g.date);
    const count = seasonCounts.get(season) ?? 0;
    seasonCounts.set(season, count + 1);
    const etaScale = count < params.warmupGames ? 0.5 : 1;
    const effective = applyDelta(baseWeights, delta);
    const step = onlineStep(
      effective,
      g.features as PredictionFeatures,
      g.actualHomeWin as boolean,
      params,
      etaScale
    );
    const applied = applyStepToDelta(delta, step, params);
    delta = applied.delta;
    frozen = applied.frozen;
    updatedGames += 1;
    learnedIds.push(g.id);
  }
  return {
    state: {
      ...state,
      baseVersion: state.baseVersion,
      delta,
      updatedGames,
      updatedAt: learnedIds.length > 0 ? new Date().toISOString() : state.updatedAt,
      frozen,
      rollbackCount: fromEmpty ? 0 : state.rollbackCount,
      lastRollbackAt: fromEmpty ? null : state.lastRollbackAt,
      seasonGames: fromEmpty
        ? Object.fromEntries(seasonCounts)
        : { ...state.seasonGames, ...Object.fromEntries(seasonCounts) },
    },
    learnedIds,
    learnedCount: learnedIds.length,
  };
}

/** 重播：從空狀態出發，把所有已結算、有特徵的比賽重算一次，還原 delta。 */
export function replayLearning(
  games: LearnableGame[],
  baseWeights: ModelWeights,
  params: OnlineParams = DEFAULT_ONLINE_PARAMS,
  baseVersion: string = TRAINED_MODEL_BASE_VERSION
): OnlineState {
  const { state } = catchUpLearning(games, baseWeights, params, emptyOnlineState(baseVersion), true);
  return state;
}

export interface RollingMetrics {
  n: number;
  accuracy: number | null;
  brierScore: number | null;
  logLoss: number | null;
}

function clampProb(p: number): number {
  return Math.min(0.999, Math.max(0.001, p));
}

function rollingMetrics(
  games: LearnableGame[],
  weights: ModelWeights
): RollingMetrics {
  const settled = games.filter(
    (g) => g.status === 'settled' && typeof g.actualHomeWin === 'boolean' && !!g.features
  );
  if (settled.length === 0) {
    return { n: 0, accuracy: null, brierScore: null, logLoss: null };
  }
  let correct = 0;
  let brierSum = 0;
  let logLossSum = 0;
  for (const g of settled) {
    const p = clampProb(probitProb(weights, g.features as PredictionFeatures));
    const y = (g.actualHomeWin as boolean) ? 1 : 0;
    if ((p >= 0.5) === Boolean(y)) correct += 1;
    brierSum += (p - y) ** 2;
    logLossSum += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
  }
  return {
    n: settled.length,
    accuracy: correct / settled.length,
    brierScore: brierSum / settled.length,
    logLoss: logLossSum / settled.length,
  };
}

/**
 * 自動退回檢查：最近 50 場有特徵的已結算比賽，線上權重
 * Brier 比基礎權重差超過 0.01「且」logLoss 差超過 0.02，
 * 兩項同時成立才退回（丟棄 delta 回到基礎權重）。
 * 場數少於 20 時不觸發（樣本太小，雜訊太大）。
 */
export function checkRollback(
  games: LearnableGame[],
  baseWeights: ModelWeights,
  state: OnlineState
): { shouldRollback: boolean; online: RollingMetrics; base: RollingMetrics } {
  const withFeatures = games.filter(
    (g) => g.status === 'settled' && typeof g.actualHomeWin === 'boolean' && !!g.features
  );
  const recent = sortForLearning(withFeatures).slice(-50);
  const online = rollingMetrics(recent, applyDelta(baseWeights, state.delta));
  const base = rollingMetrics(recent, baseWeights);
  const shouldRollback =
    recent.length >= 20 &&
    online.brierScore !== null &&
    base.brierScore !== null &&
    online.logLoss !== null &&
    base.logLoss !== null &&
    online.brierScore - base.brierScore > 0.01 &&
    online.logLoss - base.logLoss > 0.02;
  return { shouldRollback, online, base };
}

/** 匯出 JSON 用的線上學習狀態（給重訓腳本重播與還原 delta 用）。 */
export function exportOnlineState(state: OnlineState): Record<string, unknown> {
  return {
    baseVersion: state.baseVersion,
    delta: { ...state.delta },
    updatedGames: state.updatedGames,
    updatedAt: state.updatedAt,
    frozen: [...state.frozen],
    rollbackCount: state.rollbackCount,
    lastRollbackAt: state.lastRollbackAt,
    seasonGames: { ...state.seasonGames },
  };
}

/** 從匯入的 JSON 還原線上學習狀態；版本不符或格式不對時回傳 null。 */
export function parseImportedOnlineState(
  v: unknown,
  baseVersion: string = TRAINED_MODEL_BASE_VERSION
): OnlineState | null {
  if (!v || typeof v !== 'object') return null;
  const normalized = normalizeState(v, baseVersion);
  // 匯入的狀態必須是目前基礎版本的（舊版的 delta 不能用）。
  if ((v as { baseVersion?: unknown }).baseVersion !== baseVersion) return null;
  return normalized;
}
