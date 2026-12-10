// 二元得分模型＋蒙地卡羅引擎（階段二）。
//
// 模型：主隊得分 ~ N(μ_h, σ_h)、客隊得分 ~ N(μ_a, σ_a)，相關係數 ρ。
//   μ_h = (預測總分 + 預測讓分) / 2，μ_a = (預測總分 − 預測讓分) / 2，
//   σ_h = 12.02、σ_a = 12.00、ρ = +0.27（全部三季實測值，見 params.ts）。
// 內部一致性：這組參數推回來的分差標準差是 14.51 分、總分標準差是
// 19.14 分，與直接量到的 14.51 / 19.13 分一致。
//
// 用途：複合玩法（不讓分／大小、讓分／大小）的聯合機率——勝負與總分
// 不是獨立的（例如主隊大勝時總分也容易偏大），不能直接把兩個邊際
// 機率相乘，一定要用聯合分布算。主隊／客隊大小本身是邊際分布，
// 用常態 CDF 直接算（見 markets.ts），不需要蒙地卡羅。
//
// 注意：二元模型的邊際主隊勝率是 Φ(預測讓分 / 14.51)，與訓練權重
// probit 的勝率（分母 11.5）尺度不同，數字會略有差異。複合玩法
// 為了聯合分布內部一致，統一用二元模型；不讓分單獨顯示時用訓練
// 權重勝率。UI 上會註明這一點。
import { normalCDF } from '../probability/math';
import {
  AWAY_SCORE_STD_DEV,
  HOME_SCORE_STD_DEV,
  SCORE_CORRELATION,
  SPREAD_STD_DEV_FROM_BIVARIATE,
  TOTAL_STD_DEV_FROM_BIVARIATE,
} from './params';

export interface BivariateParams {
  muHome: number;
  muAway: number;
  sigmaHome: number;
  sigmaAway: number;
  rho: number;
}

/** 由預測讓分／預測總分建出二元得分模型參數。 */
export function bivariateParamsFromAnalysis(
  projectedSpread: number,
  projectedTotal: number
): BivariateParams {
  return {
    muHome: (projectedTotal + projectedSpread) / 2,
    muAway: (projectedTotal - projectedSpread) / 2,
    sigmaHome: HOME_SCORE_STD_DEV,
    sigmaAway: AWAY_SCORE_STD_DEV,
    rho: SCORE_CORRELATION,
  };
}

/** 二元模型的邊際主隊勝率 = Φ((μ_h − μ_a) / 分差標準差)。 */
export function analyticWinProb(params: BivariateParams): number {
  return normalCDF(
    (params.muHome - params.muAway) / SPREAD_STD_DEV_FROM_BIVARIATE
  );
}

/** 二元模型的總分大分機率 = 1 − Φ((總分線 − (μ_h+μ_a)) / 總分標準差)。 */
export function analyticTotalOverProb(params: BivariateParams, totalLine: number): number {
  return 1 - normalCDF((totalLine - (params.muHome + params.muAway)) / TOTAL_STD_DEV_FROM_BIVARIATE);
}

/** mulberry32：可指定種子的確定性亂數，測試與重現結果用。 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Box-Muller：由均勻亂數產生一對獨立標準常態變數。 */
function standardNormalPair(rng: () => number): [number, number] {
  const u1 = Math.max(rng(), 1e-12);
  const u2 = rng();
  const r = Math.sqrt(-2 * Math.log(u1));
  const theta = 2 * Math.PI * u2;
  return [r * Math.cos(theta), r * Math.sin(theta)];
}

/** 由二元常態抽一場比分（連續值，不四捨五入；機率計算用閾值比較）。 */
export function sampleBivariate(
  params: BivariateParams,
  rng: () => number
): { home: number; away: number } {
  const [z1, z2] = standardNormalPair(rng);
  const home = params.muHome + params.sigmaHome * z1;
  const away =
    params.muAway +
    params.sigmaAway * (params.rho * z1 + Math.sqrt(1 - params.rho * params.rho) * z2);
  return { home, away };
}

export interface MonteCarloOptions {
  /** 讓分線（主隊讓分數），有給才算過盤與讓分複合。 */
  spreadLine?: number;
  /** 總分線，有給才算大小與複合。 */
  totalLine?: number;
  /** 主隊大小線，有給才算主隊大小。 */
  homeTeamTotalLine?: number;
  /** 客隊大小線，有給才算客隊大小。 */
  awayTeamTotalLine?: number;
  /** 抽樣次數，預設 20000。 */
  samples?: number;
  /** 亂數種子，預設固定值，同一場比賽每次算出同一個結果。 */
  seed?: number;
}

export interface MonteCarloResult {
  samples: number;
  /** 主隊贏球機率（二元模型邊際）。 */
  homeWin: number;
  /** 主隊過盤機率（有給讓分線時）。 */
  homeCover: number | null;
  /** 客隊過盤機率（有給讓分線時）。 */
  awayCover: number | null;
  /** 總分大分機率（有給總分線時）。 */
  totalOver: number | null;
  /** 總分小分機率（有給總分線時）。 */
  totalUnder: number | null;
  /** 主隊大小：大分機率（有給主隊大小線時）。 */
  homeTeamOver: number | null;
  /** 客隊大小：大分機率（有給客隊大小線時）。 */
  awayTeamOver: number | null;
  /** 複合：主隊贏 ＋ 總分大（有給總分線時）。 */
  winAndOver: number | null;
  /** 複合：主隊贏 ＋ 總分小（有給總分線時）。 */
  winAndUnder: number | null;
  /** 複合：客隊贏 ＋ 總分大（有給總分線時）。 */
  loseAndOver: number | null;
  /** 複合：客隊贏 ＋ 總分小（有給總分線時）。 */
  loseAndUnder: number | null;
  /** 複合：主隊過盤 ＋ 總分大（有給讓分線與總分線時）。 */
  coverAndOver: number | null;
  /** 複合：主隊過盤 ＋ 總分小（有給讓分線與總分線時）。 */
  coverAndUnder: number | null;
  /** 複合：客隊過盤 ＋ 總分大（有給讓分線與總分線時）。 */
  coverAwayAndOver: number | null;
  /** 複合：客隊過盤 ＋ 總分小（有給讓分線與總分線時）。 */
  coverAwayAndUnder: number | null;
  /** 單次抽樣的標準誤上界（p=0.5 時最大），供 UI 顯示誤差範圍。 */
  maxStdErr: number;
}

/**
 * 蒙地卡羅：一次抽樣同時算出所有市場的機率。
 * 抽樣是連續比分，分差剛好等於整數盤的機率為 0，所以這裡不處理走盤；
 * 走盤機率由 markets.ts 的解析公式另外算。
 */
export function monteCarloMarkets(
  params: BivariateParams,
  options: MonteCarloOptions
): MonteCarloResult {
  const samples = options.samples ?? 20000;
  const rng = mulberry32(options.seed ?? 20261211);
  let homeWin = 0;
  let homeCover = 0;
  let awayCover = 0;
  let totalOver = 0;
  let totalUnder = 0;
  let homeTeamOver = 0;
  let awayTeamOver = 0;
  let winAndOver = 0;
  let winAndUnder = 0;
  let loseAndOver = 0;
  let loseAndUnder = 0;
  let coverAndOver = 0;
  let coverAndUnder = 0;
  let coverAwayAndOver = 0;
  let coverAwayAndUnder = 0;

  const hasSpread = typeof options.spreadLine === 'number';
  const hasTotal = typeof options.totalLine === 'number';
  const hasHomeTeam = typeof options.homeTeamTotalLine === 'number';
  const hasAwayTeam = typeof options.awayTeamTotalLine === 'number';

  for (let i = 0; i < samples; i++) {
    const { home, away } = sampleBivariate(params, rng);
    const margin = home - away;
    const total = home + away;
    const hw = margin > 0;
    if (hw) homeWin++;
    if (hasSpread) {
      const hc = margin > (options.spreadLine as number);
      if (hc) homeCover++;
      else awayCover++;
      if (hasTotal) {
        const ov = total > (options.totalLine as number);
        if (hc && ov) coverAndOver++;
        if (hc && !ov) coverAndUnder++;
        if (!hc && ov) coverAwayAndOver++;
        if (!hc && !ov) coverAwayAndUnder++;
      }
    }
    if (hasTotal) {
      const ov = total > (options.totalLine as number);
      if (ov) totalOver++;
      else totalUnder++;
      if (hw && ov) winAndOver++;
      if (hw && !ov) winAndUnder++;
      if (!hw && ov) loseAndOver++;
      if (!hw && !ov) loseAndUnder++;
    }
    if (hasHomeTeam && home > (options.homeTeamTotalLine as number)) homeTeamOver++;
    if (hasAwayTeam && away > (options.awayTeamTotalLine as number)) awayTeamOver++;
  }

  const div = (n: number) => n / samples;
  return {
    samples,
    homeWin: div(homeWin),
    homeCover: hasSpread ? div(homeCover) : null,
    awayCover: hasSpread ? div(awayCover) : null,
    totalOver: hasTotal ? div(totalOver) : null,
    totalUnder: hasTotal ? div(totalUnder) : null,
    homeTeamOver: hasHomeTeam ? div(homeTeamOver) : null,
    awayTeamOver: hasAwayTeam ? div(awayTeamOver) : null,
    winAndOver: hasTotal ? div(winAndOver) : null,
    winAndUnder: hasTotal ? div(winAndUnder) : null,
    loseAndOver: hasTotal ? div(loseAndOver) : null,
    loseAndUnder: hasTotal ? div(loseAndUnder) : null,
    coverAndOver: hasSpread && hasTotal ? div(coverAndOver) : null,
    coverAndUnder: hasSpread && hasTotal ? div(coverAndUnder) : null,
    coverAwayAndOver: hasSpread && hasTotal ? div(coverAwayAndOver) : null,
    coverAwayAndUnder: hasSpread && hasTotal ? div(coverAwayAndUnder) : null,
    maxStdErr: Math.sqrt(0.25 / samples),
  };
}
