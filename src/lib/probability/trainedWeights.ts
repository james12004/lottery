// 訓練好的模型權重（單一來源：src/data/model_weights.json）。
//
// 這份檔案是 backend/model_weights.json 的前端副本，兩邊內容應保持一致。
// 後端重新訓練後，請把新版 backend/model_weights.json 複製到這裡
//（`cp backend/model_weights.json src/data/model_weights.json`），
// 再跑 `npm run build` / `npm run test` 確認。
// 原始訓練資訊：2026-12-06，2701 場（2160 訓練 / 541 測試），
// 準確率 0.6876，Brier 0.2005，logLoss 0.5857。
import rawWeights from '../../data/model_weights.json';

export interface ModelWeights {
  homeCourtAdvantage: number;
  netRatingWeight: number;
  homeB2BPenalty: number;
  awayB2BPenalty: number;
  momentumWeight: number;
  efgWeight: number;
  gameStdDev: number;
}

/** Platt scaling 校準參數（由 backend/train.py 產出，見 model_weights.json 的 calibration 欄位）。 */
export interface ModelCalibration {
  a: number;
  b: number;
}

export interface BacktestGame {
  date: string;
  awayTeam: string;
  homeTeam: string;
  awayPts: number;
  homePts: number;
  predictedHomeWinProb: number;
  actualHomeWin: boolean;
  correct: boolean;
}

export interface TrainedModelFile {
  trainedAt: string;
  seasons?: string[];
  totalGames?: number;
  trainGames?: number;
  testGames?: number;
  metrics?: { accuracy: number; brierScore: number; logLoss: number };
  weights: ModelWeights;
  calibration?: ModelCalibration;
  recentBacktest?: BacktestGame[];
  /** 重訓時 train.py 寫入的實際訓練場數（例如 2802）；舊權重檔沒有這個欄位。 */
  trainingDataGames?: number;
  /**
   * 訓練模式。持續學習的起始權重由 train.py --refit-weights 寫入
   * "continuous-learning-base-v1"；舊權重檔沒有這個欄位時視為 "legacy-2026-12-06"。
   */
  trainingMode?: string;
  /** 基礎權重版本（例如 "cl-base-2026-12-20"）；線上 delta 會綁定這個版本，換版就歸零。 */
  baseVersion?: string;
}

const parsed = rawWeights as unknown as TrainedModelFile;

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** 沒有訓練權重檔時的舊寫死值（僅作防呆，正常情況下不會用到）。 */
export const FALLBACK_MODEL_WEIGHTS: ModelWeights = {
  homeCourtAdvantage: 2.6,
  netRatingWeight: 1,
  homeB2BPenalty: -1.5,
  awayB2BPenalty: -2.7,
  momentumWeight: 2.5,
  efgWeight: 0.12,
  gameStdDev: 11.5,
};

/** 訓練好的權重；若檔案缺欄位，缺的那項退回舊寫死值，絕不讓 App 壞掉。 */
export const TRAINED_MODEL_WEIGHTS: ModelWeights = {
  homeCourtAdvantage: isFiniteNumber(parsed.weights?.homeCourtAdvantage)
    ? parsed.weights.homeCourtAdvantage
    : FALLBACK_MODEL_WEIGHTS.homeCourtAdvantage,
  netRatingWeight: isFiniteNumber(parsed.weights?.netRatingWeight)
    ? parsed.weights.netRatingWeight
    : FALLBACK_MODEL_WEIGHTS.netRatingWeight,
  homeB2BPenalty: isFiniteNumber(parsed.weights?.homeB2BPenalty)
    ? parsed.weights.homeB2BPenalty
    : FALLBACK_MODEL_WEIGHTS.homeB2BPenalty,
  awayB2BPenalty: isFiniteNumber(parsed.weights?.awayB2BPenalty)
    ? parsed.weights.awayB2BPenalty
    : FALLBACK_MODEL_WEIGHTS.awayB2BPenalty,
  momentumWeight: isFiniteNumber(parsed.weights?.momentumWeight)
    ? parsed.weights.momentumWeight
    : FALLBACK_MODEL_WEIGHTS.momentumWeight,
  efgWeight: isFiniteNumber(parsed.weights?.efgWeight)
    ? parsed.weights.efgWeight
    : FALLBACK_MODEL_WEIGHTS.efgWeight,
  gameStdDev: isFiniteNumber(parsed.weights?.gameStdDev)
    ? parsed.weights.gameStdDev
    : FALLBACK_MODEL_WEIGHTS.gameStdDev,
};

export const TRAINED_MODEL_TRAINED_AT: string =
  typeof parsed.trainedAt === 'string' ? parsed.trainedAt : '未知';

/** 訓練模式：舊權重檔沒有這個欄位時視為 2026-12-06 的固定權重。 */
export const TRAINED_MODEL_TRAINING_MODE: string =
  typeof parsed.trainingMode === 'string' ? parsed.trainingMode : 'legacy-2026-12-06';

/** 基礎權重版本；線上學習的 delta 綁定這個版本。 */
export const TRAINED_MODEL_BASE_VERSION: string =
  typeof parsed.baseVersion === 'string' && parsed.baseVersion.length > 0
    ? parsed.baseVersion
    : 'legacy-2026-12-06';

/**
 * 訓練場數：優先用重訓時 train.py 寫入的 trainingDataGames（實際訓練場數，
 * 例如 2802）；舊權重檔沒有它時退回 totalGames（2701）；都沒有時退回 2701。
 * 注意：train.py 重訓時不會改 totalGames，只寫 trainingDataGames，
 * 所以這裡一定要優先讀 trainingDataGames，否則重訓後場數不會變。
 */
export const TRAINED_MODEL_TOTAL_GAMES: number = isFiniteNumber(parsed.trainingDataGames)
  ? parsed.trainingDataGames
  : isFiniteNumber(parsed.totalGames)
    ? parsed.totalGames
    : 2701;

export const TRAINED_MODEL_METRICS = parsed.metrics ?? null;

export const TRAINED_MODEL_CALIBRATION: ModelCalibration | null =
  parsed.calibration &&
  isFiniteNumber(parsed.calibration.a) &&
  isFiniteNumber(parsed.calibration.b)
    ? { a: parsed.calibration.a, b: parsed.calibration.b }
    : null;

/** 訓練報告裡的 10 場回測（2026-12-02–05），第一次開啟時會當作預測紀錄的種子。 */
export const TRAINED_MODEL_RECENT_BACKTEST: BacktestGame[] = Array.isArray(
  parsed.recentBacktest
)
  ? parsed.recentBacktest.filter(
      (g): g is BacktestGame =>
        typeof g?.date === 'string' &&
        typeof g?.awayTeam === 'string' &&
        typeof g?.homeTeam === 'string' &&
        isFiniteNumber(g?.predictedHomeWinProb) &&
        typeof g?.actualHomeWin === 'boolean'
    )
  : [];
